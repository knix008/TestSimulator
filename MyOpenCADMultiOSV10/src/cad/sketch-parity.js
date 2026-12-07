// More sketch tools, on the plain sketch data (no DOM, no kernel): B-splines by control points and their
// editing (degree, knots, multiplicity, join, convert), rounded rectangles, arcs of hyperbola, ellipses by their
// axis, polylines with arc segments, external geometry, carbon copy, merge and mirror of whole sketches, block /
// refraction / internal alignment constraints, selection helpers (free elements, conflicting and redundant
// constraints), remove redundant, auto constraints, move / copy / clone / rotate / scale / delete-all, layers.
import {
  addArc, addCircle, addConstraint, addLine, addRectangle, addRelation, analyse, byId, cloneSketch, createSketchGeometry, dimensionFor,
  newSketchId, pointsOf, polyline, removeEntities, solveSketch, splineBeziers, sharedEnd, ORIGIN, POINT_KEYS, DIMENSIONS, curveEnds,
} from './sketch.js';
import { addConic, sketchFillet, addEllipse } from './sketchtools.js';
import { diagnoseSketch } from './sketch-diagnose.js';
import { addTangentArc } from './sketch-draw.js';
import {
  splineOf, toBeziers, insertKnot as bsInsert, elevateDegree, reduceDegree, changeMultiplicity, fromBeziers, domainOf, knotList, evaluate,
  homogeneousOf, fromHomogeneous, weightsOf,
} from './bspline.js';

const pt = (sketch, x, y, extra = {}) => { const p = { id: newSketchId('p'), type: 'point', x, y, ...extra }; sketch.entities.push(p); return p; };
const XY = (sketch, id) => { const p = byId(sketch, id); return [p.x, p.y]; };

// ───────────────────────── B-splines by control points

/**
 * A B-spline through control points [[x, y], …] of `degree` (clamped: it starts and ends on the first and last
 * point). `periodic`: a closed smooth curve over all the points. The inner control points are construction points.
 */
export function addBSpline(sketch, points, { degree = 3, periodic = false, ids = [], construction = false } = {}) {
  if (points.length < 2) throw new Error('a B-spline needs two control points');
  const deg = Math.max(1, Math.min(Math.round(degree), points.length - 1));
  const pts = points.map(([x, y], i) => ids[i] ?? pt(sketch, x, y, periodic || (i > 0 && i < points.length - 1) ? { construction: true } : {}).id);
  if (periodic) pts.push(pts[0]);
  const e = { id: newSketchId('s'), type: 'spline', pts, bspline: { degree: deg, ...(periodic ? { periodic: true } : {}) }, ...(construction ? { construction: true } : {}) };
  sketch.entities.push(e);
  return e;
}

/** The spline { ctrl, knots, degree } of a B-spline entity (an interpolating spline: its exact cubic form). */
export function bsplineOf(sketch, e) {
  if (e.bspline) return splineOf(e.pts.map((id) => XY(sketch, id)), e.bspline);
  return fromBeziers(splineBeziers(sketch, e));
}

/**
 * The spline of an entity in homogeneous form ([x·w, y·w, w] control points): what the editing tools work on, so a
 * weighted B-spline keeps its weights (knot insertion stays exact; degree changes are fitted in this form).
 */
export function hsplineOf(sketch, e) {
  if (e.bspline) return homogeneousOf(e.pts.map((id) => XY(sketch, id)), e.bspline);
  const s = bsplineOf(sketch, e);
  return { ...s, ctrl: s.ctrl.map((q) => [q[0], q[1], 1]) };
}

/** The weights of a B-spline entity's control points (1 for a polynomial one). */
export function poleWeights(sketch, e) {
  if (e?.type !== 'spline') return [];
  const n = e.bspline?.periodic ? e.pts.length - 1 : e.pts.length;
  return e.bspline ? weightsOf(e.bspline, n) : Array(n).fill(1);
}

/**
 * Sets the weight of control point `index` of a B-spline (an interpolating spline is converted first). A weight
 * above 1 pulls the curve towards that point, below 1 pushes it away; it must be positive. Returns the entity.
 */
export function setPoleWeight(sketch, id, index, weight) {
  let e = byId(sketch, id);
  if (e?.type !== 'spline') return null;
  const w = Number(weight);
  if (!(w > 0) || !Number.isFinite(w)) throw Object.assign(new Error('a weight must be positive'), { code: 'bad-weight' });
  if (!e.bspline) [e] = convertToBSpline(sketch, [id]);
  const list = poleWeights(sketch, e);
  if (!(index >= 0 && index < list.length)) return null;
  list[index] = w;
  if (list.every((x) => Math.abs(x - 1) <= 1e-12)) delete e.bspline.weights;
  else e.bspline.weights = list;
  return e;
}

/** Replaces a spline entity's curve with `s` (new inner control points; the end points stay when they still fit). */
function setSpline(sketch, e, s) {
  // A homogeneous spline (from hsplineOf): back to points, its weights kept on the entity.
  let weights = null;
  if (s.ctrl[0]?.length === 3) { const h = fromHomogeneous(s); s = h.spline; weights = h.weights; }
  const closed = e.pts.length > 2 && e.pts[0] === e.pts.at(-1);
  const old = [...new Set(e.pts)];
  const keepFirst = e.pts[0]; const keepLast = e.pts.at(-1);
  const ids = s.ctrl.map((q, i) => {
    if (i === 0 && keepFirst) { const p = byId(sketch, keepFirst); p.x = q[0]; p.y = q[1]; return keepFirst; }
    if (i === s.ctrl.length - 1 && keepLast && !closed) { const p = byId(sketch, keepLast); p.x = q[0]; p.y = q[1]; return keepLast; }
    if (i === s.ctrl.length - 1 && closed) return keepFirst;
    return pt(sketch, q[0], q[1], { construction: true }).id;
  });
  e.pts = ids;
  e.bspline = { degree: s.degree, knots: s.knots.slice() };
  if (weights && weights.some((w) => Math.abs(w - 1) > 1e-12)) e.bspline.weights = weights.map((w) => Number(w.toPrecision(15)));
  delete e.style; delete e.handles;
  // Old inner control points no longer used by anything go.
  const used = new Set(sketch.entities.filter((x) => x.type !== 'point').flatMap(pointsOf));
  const unused = old.filter((id) => !used.has(id) && id !== ORIGIN && !byId(sketch, id)?.standalone);
  sketch.entities = sketch.entities.filter((x) => !unused.includes(x.id));
  sketch.constraints = sketch.constraints.filter((c) => ![c.a, c.b, c.c].some((x) => x && unused.includes(x)));
  return e;
}

/** The open (clamped) exact form of a spline: a periodic spline unwrapped to Bézier joints. */
const openForm = (s) => fromBeziers(toBeziers(s)) ?? s;
const isPeriodic = (e) => Boolean(e.bspline?.periodic);

/** Inserts a knot at the parameter fraction `t` (0..1 of the domain): the same curve, one more control point. */
export function insertKnotAt(sketch, id, t = 0.5) {
  const e = byId(sketch, id);
  if (e?.type !== 'spline') return null;
  let s = hsplineOf(sketch, e);
  if (isPeriodic(e)) s = openForm(s);
  const [a, b] = domainOf(s);
  return setSpline(sketch, e, bsInsert(s, a + (b - a) * Math.min(0.999, Math.max(0.001, t))));
}

/** Raises a B-spline's degree by one (exact). */
export function increaseDegree(sketch, id) {
  const e = byId(sketch, id);
  if (e?.type !== 'spline') return null;
  let s = hsplineOf(sketch, e);
  if (isPeriodic(e)) s = openForm(s);
  return setSpline(sketch, e, elevateDegree(s));
}

/** Lowers a B-spline's degree by one (an approximation through the same ends). */
export function decreaseDegree(sketch, id) {
  const e = byId(sketch, id);
  if (e?.type !== 'spline') return null;
  let s = hsplineOf(sketch, e);
  if (s.degree <= 1) return null;
  if (isPeriodic(e)) s = openForm(s);
  return setSpline(sketch, e, reduceDegree(s));
}

/** Raises (+1) or lowers (−1) the multiplicity of the inner knot nearest the fraction `t`. */
export function changeKnotMultiplicity(sketch, id, delta, t = 0.5) {
  const e = byId(sketch, id);
  if (e?.type !== 'spline') return null;
  let s = hsplineOf(sketch, e);
  if (isPeriodic(e)) s = openForm(s);
  const [a, b] = domainOf(s);
  const inner = knotList(s.knots).filter((k) => k.u > a + 1e-9 && k.u < b - 1e-9);
  if (!inner.length) return null;
  const want = a + (b - a) * t;
  const k = inner.reduce((best, x) => (Math.abs(x.u - want) < Math.abs(best.u - want) ? x : best));
  const next = changeMultiplicity(s, k.u, delta);
  if (next === s) return null;
  return setSpline(sketch, e, next);
}

/** The knots of a spline entity with their multiplicities: [{ u, m }] (for the B-spline information display). */
export const knotsOf = (sketch, id) => { const e = byId(sketch, id); return e?.type === 'spline' ? knotList(bsplineOf(sketch, e).knots) : []; };

/** Cubic Bézier pieces of an arc (≤ 90° each). */
function arcBeziers(c, r, a0, a1) {
  const n = Math.max(1, Math.ceil((a1 - a0) / (Math.PI / 2) - 1e-9));
  const out = [];
  for (let i = 0; i < n; i++) {
    const t0 = a0 + ((a1 - a0) * i) / n; const t1 = a0 + ((a1 - a0) * (i + 1)) / n;
    const k = (4 / 3) * Math.tan((t1 - t0) / 4);
    const p0 = [c[0] + r * Math.cos(t0), c[1] + r * Math.sin(t0)]; const p3 = [c[0] + r * Math.cos(t1), c[1] + r * Math.sin(t1)];
    out.push([p0, [p0[0] - k * r * Math.sin(t0), p0[1] + k * r * Math.cos(t0)], [p3[0] + k * r * Math.sin(t1), p3[1] - k * r * Math.cos(t1)], p3]);
  }
  return out;
}

/** Turns lines, arcs, circles, conics and interpolating splines into B-splines by control points (cubic). */
export function convertToBSpline(sketch, ids) {
  const made = [];
  for (const id of ids) {
    const e = byId(sketch, id);
    if (!e || e.type === 'point' || e.type === 'text' || e.bspline) continue;
    let pieces = null;
    if (e.type === 'line') { const a = XY(sketch, e.p1); const b = XY(sketch, e.p2); pieces = [[a, [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3], [a[0] + (2 * (b[0] - a[0])) / 3, a[1] + (2 * (b[1] - a[1])) / 3], b]]; }
    else if (e.type === 'arc') { const c = XY(sketch, e.c); const p = XY(sketch, e.p1); const q = XY(sketch, e.p2); const r = Math.hypot(p[0] - c[0], p[1] - c[1]); const a0 = Math.atan2(p[1] - c[1], p[0] - c[0]); let a1 = Math.atan2(q[1] - c[1], q[0] - c[0]); while (a1 <= a0) a1 += 2 * Math.PI; pieces = arcBeziers(c, r, a0, a1); }
    else if (e.type === 'circle') pieces = arcBeziers(XY(sketch, e.c), e.r, 0, 2 * Math.PI);
    else if (e.type === 'spline') pieces = splineBeziers(sketch, e).map((b) => (b.length === 4 ? b : null)).filter(Boolean);
    else {
      // Any other curve: a cubic fitted through points along it.
      const pts = polyline(sketch, e, undefined, 24);
      pieces = [];
      for (let i = 1; i < pts.length; i++) { const a = pts[i - 1]; const b = pts[i]; pieces.push([a, [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3], [a[0] + (2 * (b[0] - a[0])) / 3, a[1] + (2 * (b[1] - a[1])) / 3], b]); }
    }
    if (!pieces?.length) continue;
    const s = fromBeziers(pieces);
    const ends = curveEnds(e);
    const closed = e.type === 'circle' || (e.type === 'spline' && !ends);
    const first = ends ? ends[0] : null; const last = ends ? ends[1] : null;
    const ctrlIds = s.ctrl.map((q, i) => {
      if (i === 0 && first) return first;
      if (i === s.ctrl.length - 1 && last) return last;
      if (i === s.ctrl.length - 1 && closed) return null;
      return pt(sketch, q[0], q[1], { construction: i !== 0 }).id;
    });
    if (closed) ctrlIds[ctrlIds.length - 1] = ctrlIds[0];
    const n = { id: newSketchId('s'), type: 'spline', pts: ctrlIds, bspline: { degree: s.degree, knots: s.knots }, ...(e.construction ? { construction: true } : {}) };
    // The old curve goes; its relations to the ends stay (the ends are the same points).
    sketch.entities = sketch.entities.filter((x) => x.id !== e.id);
    sketch.constraints = sketch.constraints.filter((c) => ![c.a, c.b, c.c].includes(e.id));
    if (e.type === 'circle' || e.type === 'arc') {
      const used = new Set(sketch.entities.filter((x) => x.type !== 'point').flatMap(pointsOf));
      if (!used.has(e.c)) removeEntities(sketch, [e.c]);
    }
    sketch.entities.push(n);
    made.push(n);
  }
  return made;
}

/** Joins two curves meeting end to end into one B-spline (both are converted first). */
export function joinCurves(sketch, idA, idB) {
  let [a, b] = [byId(sketch, idA), byId(sketch, idB)];
  if (!a || !b) return null;
  if (!a.bspline) [a] = convertToBSpline(sketch, [a.id]);
  if (!b.bspline) [b] = convertToBSpline(sketch, [b.id]);
  const shared = sharedEnd(a, b);
  if (!shared) return null;
  let sa = openForm(hsplineOf(sketch, a)); let sb = openForm(hsplineOf(sketch, b));
  // Homogeneous forms join where they meet only with the same weight there: each is scaled to weight 1 at the join.
  const endW = (s, atEnd) => (atEnd ? s.ctrl.at(-1)[2] : s.ctrl[0][2]);
  const scale = (s, k) => ({ ...s, ctrl: s.ctrl.map((q) => q.map((v) => v * k)) });
  sa = scale(sa, 1 / endW(sa, a.pts.at(-1) === shared)); sb = scale(sb, 1 / endW(sb, b.pts[0] === shared));
  while (sa.degree < sb.degree) sa = elevateDegree(sa);
  while (sb.degree < sa.degree) sb = elevateDegree(sb);
  const rev = (s) => ({ ctrl: s.ctrl.slice().reverse(), knots: s.knots.map((k) => -k).reverse(), degree: s.degree });
  if (a.pts.at(-1) !== shared) sa = rev(sa);
  if (b.pts[0] !== shared) sb = rev(sb);
  const pieces = [...toBeziers(sa), ...toBeziers(sb)];
  const s = fromBeziers(pieces);
  const startId = a.pts.at(-1) === shared ? a.pts[0] : a.pts.at(-1);
  const endId = b.pts[0] === shared ? b.pts.at(-1) : b.pts[0];
  const e = { id: newSketchId('s'), type: 'spline', pts: [startId, endId], bspline: { degree: s.degree } };
  sketch.entities = sketch.entities.filter((x) => x.id !== a.id && x.id !== b.id);
  sketch.constraints = sketch.constraints.filter((c) => ![c.a, c.b, c.c].some((x) => x === a.id || x === b.id));
  sketch.entities.push(e);
  setSpline(sketch, e, s);
  return e;
}

// ───────────────────────── more geometry

/** A rectangle with rounded corners (radius r): four lines and four tangent arcs. */
export function addRoundedRectangle(sketch, x1, y1, x2, y2, r) {
  const lines = addRectangle(sketch, Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2));
  const corners = lines.map((l) => l.p1);
  const arcs = corners.map((id) => sketchFillet(sketch, id, r)).filter(Boolean);
  for (let i = 1; i < arcs.length; i++) addConstraint(sketch, { type: 'equal', a: arcs[0].id, b: arcs[i].id });
  return { lines, arcs };
}

/** A point of a hyperbola (centre c, semi-axes a, b, turned by rot) at parameter t. */
export function hyperbolaPoint(c, a, b, rot, t) {
  const u = a * Math.cosh(t); const v = b * Math.sinh(t);
  return [c[0] + u * Math.cos(rot) - v * Math.sin(rot), c[1] + u * Math.sin(rot) + v * Math.cos(rot)];
}

/**
 * An arc of hyperbola between parameters t0 < t1 (x = a cosh t, y = b sinh t in its own axes): an exact conic piece
 * (rational quadratic, weight > 1). Keeps its centre, axes and range for editing.
 */
export function addHyperbolaArc(sketch, c, a, b, rot, t0, t1, options = {}) {
  if (!(t1 > t0)) [t0, t1] = [t1, t0];
  const p0 = hyperbolaPoint(c, a, b, rot, t0); const p2 = hyperbolaPoint(c, a, b, rot, t1);
  const tan = (t) => { const du = a * Math.sinh(t); const dv = b * Math.cosh(t); return [du * Math.cos(rot) - dv * Math.sin(rot), du * Math.sin(rot) + dv * Math.cos(rot)]; };
  const d0 = tan(t0); const d2 = tan(t1);
  const den = d0[0] * d2[1] - d0[1] * d2[0];
  if (Math.abs(den) < 1e-12) throw new Error('the hyperbola arc is too flat');
  const s = ((p2[0] - p0[0]) * d2[1] - (p2[1] - p0[1]) * d2[0]) / den;
  const pc = [p0[0] + d0[0] * s, p0[1] + d0[1] * s];
  const m = hyperbolaPoint(c, a, b, rot, (t0 + t1) / 2);
  // B(1/2) = (p0 + 2w pc + p2) / (2 + 2w): solve for w along the shoulder direction.
  const q = [(p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2];
  const dir = [pc[0] - q[0], pc[1] - q[1]]; const dd = dir[0] * dir[0] + dir[1] * dir[1];
  const k = ((m[0] - q[0]) * dir[0] + (m[1] - q[1]) * dir[1]) / dd; // m = q + k (pc − q), k = w / (1 + w)
  const e = addConic(sketch, p0, pc, p2, k, options);
  e.rho = k; // may be above the parabola's 0.5: a hyperbola
  e.hyperbola = { c: [...c], a, b, rot, t0, t1 };
  return e;
}

/** An ellipse from the two ends of its major axis and a point on it (its minor radius from that point). */
export function addEllipseByAxis(sketch, p1, p2, q) {
  const c = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
  const rx = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 2;
  const rot = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
  const u = [Math.cos(rot), Math.sin(rot)];
  const d = [q[0] - c[0], q[1] - c[1]];
  const x = d[0] * u[0] + d[1] * u[1]; const y = -d[0] * u[1] + d[1] * u[0];
  const ry = Math.abs(y) / Math.sqrt(Math.max(1e-12, 1 - Math.min(0.999999, (x * x) / (rx * rx))));
  return addEllipse(sketch, c[0], c[1], rx, Math.max(1e-3, Math.min(ry, rx * 50)), rot);
}

/**
 * One polyline segment from point `fromId` to (x, y): 'line', 'tangentArc' (tangent to the curve ending there) or
 * 'perpendicularArc' (starting at right angles to it). Returns { entity, end } (the end point's id).
 */
export function polylineSegment(sketch, fromId, [x, y], mode = 'line') {
  if (mode !== 'line') {
    const prev = sketch.entities.find((e) => e.type !== 'point' && curveEnds(e)?.includes(fromId));
    if (prev) {
      if (mode === 'tangentArc') {
        const made = addTangentArc(sketch, fromId, [x, y], { curve: prev.id });
        if (made) { const arc = made.entity; return { entity: arc, end: [arc.p1, arc.p2].find((p) => p !== fromId) ?? arc.p2 }; }
      } else {
        // Perpendicular: the arc's centre lies on the previous curve's tangent line through the start.
        const s = XY(sketch, fromId);
        const other = prev.type === 'line' ? XY(sketch, prev.p1 === fromId ? prev.p2 : prev.p1) : null;
        const t = other ? [s[0] - other[0], s[1] - other[1]] : [1, 0];
        const lt = Math.hypot(...t) || 1; const u = [t[0] / lt, t[1] / lt];
        const w = [x - s[0], y - s[1]];
        const k = (w[0] * w[0] + w[1] * w[1]) / (2 * (w[0] * u[0] + w[1] * u[1]) || 1e-9);
        const c = [s[0] + u[0] * k, s[1] + u[1] * k];
        const r = Math.abs(k);
        const a0 = Math.atan2(s[1] - c[1], s[0] - c[0]); const a1 = Math.atan2(y - c[1], x - c[0]);
        const ccw = (s[0] - c[0]) * (y - c[1]) - (s[1] - c[1]) * (x - c[0]) > 0;
        const end = pt(sketch, x, y);
        const arc = ccw ? addArc(sketch, c[0], c[1], r, a0, a1, { from: fromId, to: end.id }) : addArc(sketch, c[0], c[1], r, a1, a0, { from: end.id, to: fromId });
        if (prev.type === 'line') addConstraint(sketch, { type: 'perpendicular', a: prev.id, b: arc.id, polylineMark: true });
        return { entity: arc, end: end.id };
      }
    }
  }
  const line = addLine(sketch, 0, 0, x, y, { from: fromId });
  return { entity: line, end: line.p2 };
}

/** The polygon commands' side counts. */
export const POLYGON_SIDES = { triangle: 3, square: 4, pentagon: 5, hexagon: 6, heptagon: 7, octagon: 8 };

// ───────────────────────── external geometry, copies of whole sketches

/**
 * External geometry from a projected outline (sketch coordinates): a line when straight, a circle when it closes
 * round, else a spline through the points. Fixed (it follows the outside object) and drawn as construction.
 */
export function addExternalPolyline(sketch, pts, { closed = false, defining = false } = {}) {
  const tag = { external: true, fixed: true };
  const flag = defining ? {} : { construction: true };
  const a = pts[0]; const b = pts.at(-1);
  const straight = pts.every((p) => Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) <= 1e-6 * Math.max(1, Math.hypot(b[0] - a[0], b[1] - a[1]) ** 2));
  if (!closed && straight && Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-9) {
    const p1 = pt(sketch, a[0], a[1], tag); const p2 = pt(sketch, b[0], b[1], tag);
    const l = { id: newSketchId('l'), type: 'line', p1: p1.id, p2: p2.id, external: true, ...flag };
    sketch.entities.push(l);
    return l;
  }
  if (closed && pts.length >= 3) {
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length; const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const rs = pts.map((p) => Math.hypot(p[0] - cx, p[1] - cy)); const r = rs.reduce((s, v) => s + v, 0) / rs.length;
    if (rs.every((v) => Math.abs(v - r) < 1e-4 * Math.max(1, r))) {
      const c = pt(sketch, cx, cy, tag);
      const circle = { id: newSketchId('c'), type: 'circle', c: c.id, r, external: true, ...flag };
      sketch.entities.push(circle);
      return circle;
    }
  }
  const ids = pts.map((p) => pt(sketch, p[0], p[1], tag).id);
  if (closed) ids.push(ids[0]);
  const s = { id: newSketchId('s'), type: 'spline', pts: ids, external: true, ...flag };
  sketch.entities.push(s);
  return s;
}

/** Copies all geometry and constraints of `source` into `target` (new ids; the origin is shared). Returns the id map. */
export function carbonCopy(target, source, { transform = null } = {}) {
  const map = new Map([[ORIGIN, ORIGIN]]);
  const fn = transform ?? ((p) => p);
  for (const e of source.entities) {
    if (e.id === ORIGIN) continue;
    const n = JSON.parse(JSON.stringify(e));
    n.id = newSketchId(e.type[0]);
    map.set(e.id, n.id);
    if (n.type === 'point') { [n.x, n.y] = fn([e.x, e.y]); delete n.fixed; if (e.external) n.fixed = true; }
    if (n.type === 'text') [n.x, n.y] = fn([e.x, e.y]);
    target.entities.push(n);
  }
  for (const n of target.entities) {
    if (!map.has(n.id) && ![...map.values()].includes(n.id)) continue;
    for (const k of POINT_KEYS) if (n[k] && map.has(n[k])) n[k] = map.get(n[k]);
    if (n.pts) n.pts = n.pts.map((id) => map.get(id) ?? id);
  }
  for (const c of source.constraints) {
    const n = JSON.parse(JSON.stringify(c));
    n.id = newSketchId('k');
    for (const k of ['a', 'b', 'c']) if (n[k]) n[k] = map.get(n[k]) ?? n[k];
    if (n.pts) n.pts = Object.fromEntries(Object.entries(n.pts).map(([id, q]) => [map.get(id) ?? id, fn(q)]));
    if (n.type === 'fix') [n.x, n.y] = fn([c.x, c.y]);
    target.constraints.push(n);
  }
  return map;
}

/** One sketch geometry made of several (their geometry and constraints side by side). */
export function mergeGeometries(list) {
  const out = createSketchGeometry();
  for (const g of list) carbonCopy(out, g);
  return out;
}

/** A mirrored copy of a sketch's geometry: about its 'x' axis, 'y' axis or the 'origin'. */
export function mirrorGeometry(g, about = 'x') {
  const fn = about === 'x' ? ([x, y]) => [x, -y] : about === 'y' ? ([x, y]) => [-x, y] : ([x, y]) => [-x, -y];
  const out = createSketchGeometry();
  carbonCopy(out, g, { transform: fn });
  const flips = about !== 'origin';
  for (const e of out.entities) {
    if (flips && (e.type === 'arc' || e.type === 'ellipseArc')) [e.p1, e.p2] = [e.p2, e.p1];
    if (e.type === 'ellipse' || e.type === 'ellipseArc') { const d = fn([Math.cos(e.rot ?? 0), Math.sin(e.rot ?? 0)]); e.rot = Math.atan2(d[1], d[0]); }
  }
  // Signed dimensions flip with a reflection.
  if (flips) for (const c of out.constraints) if ((c.type === 'angle' || c.type === 'hdistance' || c.type === 'vdistance') && c.sign) { if (c.type === 'angle' || (about === 'x' ? c.type === 'vdistance' : c.type === 'hdistance')) c.sign = -c.sign; }
  return out;
}

// ───────────────────────── constraints

/** Blocks an element where it is (all its points, and a circle's radius). */
export function addBlock(sketch, id) {
  const e = byId(sketch, id);
  if (!e || e.id === ORIGIN) return null;
  const ids = e.type === 'point' ? [e.id] : [...new Set(pointsOf(e))];
  const pts = Object.fromEntries(ids.map((p) => [p, XY(sketch, p)]));
  return addConstraint(sketch, { type: 'block', a: e.id, pts, ...(e.type === 'circle' ? { r: e.r } : {}) });
}

/** Refraction between ray a and ray b at boundary c (they meet at a point on it): sin θ1 = ratio · sin θ2. */
export function addRefraction(sketch, rayA, rayB, boundary, ratio) {
  const a = byId(sketch, rayA); const b = byId(sketch, rayB);
  const shared = sharedEnd(a, b);
  if (!shared) throw new Error('the rays must meet end to end');
  const bound = byId(sketch, boundary);
  addConstraint(sketch, { type: bound.type === 'line' ? 'pointOnLine' : 'pointOnCircle', a: shared, b: boundary });
  return addConstraint(sketch, { type: 'snell', a: rayA, b: rayB, c: boundary, value: Number(ratio) || 1 });
}

/** The helper geometry of an ellipse (major and minor axis lines, both foci), aligned by internal-alignment constraints. */
export function addInternalAlignment(sketch, ellipseId) {
  const e = byId(sketch, ellipseId);
  if (!e || !['ellipse', 'ellipseArc'].includes(e.type)) return null;
  const c = XY(sketch, e.c); const u = [Math.cos(e.rot ?? 0), Math.sin(e.rot ?? 0)]; const w = [-u[1], u[0]];
  const at = (d, k) => [c[0] + d[0] * k, c[1] + d[1] * k];
  const major = addLine(sketch, ...at(u, e.rx), ...at(u, -e.rx), { construction: true });
  const minor = addLine(sketch, ...at(w, e.ry), ...at(w, -e.ry), { construction: true });
  const f = Math.sqrt(Math.max(0, e.rx * e.rx - e.ry * e.ry));
  const f1 = pt(sketch, ...at(u, f), { construction: true, standalone: true }); const f2 = pt(sketch, ...at(u, -f), { construction: true, standalone: true });
  const cs = [
    addConstraint(sketch, { type: 'internalAlignment', a: major.id, b: e.id, role: 'major' }),
    addConstraint(sketch, { type: 'internalAlignment', a: minor.id, b: e.id, role: 'minor' }),
    addConstraint(sketch, { type: 'internalAlignment', a: f1.id, b: e.id, role: 'focus1' }),
    addConstraint(sketch, { type: 'internalAlignment', a: f2.id, b: e.id, role: 'focus2' }),
  ];
  return { major, minor, foci: [f1, f2], constraints: cs };
}

/** Radius for arcs, diameter for full circles (the radius-or-diameter dimension). */
export function radiamDimension(sketch, id) {
  const e = byId(sketch, id);
  if (!e || !['circle', 'arc'].includes(e.type)) return null;
  const c = dimensionFor(sketch, [id], e.type === 'circle' ? 'diameter' : 'radius');
  return c ? addConstraint(sketch, c) : null;
}

/** Horizontal or vertical, whichever the line is closer to (the horizontal/vertical constraint). */
export function horizontalOrVertical(sketch, id) {
  const e = byId(sketch, id);
  if (e?.type !== 'line') return null;
  const a = XY(sketch, e.p1); const b = XY(sketch, e.p2);
  return addConstraint(sketch, { type: Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? 'horizontal' : 'vertical', a: id });
}

/** Turns a constraint off (it is kept but imposes nothing) or on again. Returns the new state (true = active). */
export function toggleActive(sketch, id) {
  const c = sketch.constraints.find((k) => k.id === id);
  if (!c) return null;
  if (c.suppressed) delete c.suppressed; else c.suppressed = true;
  return !c.suppressed;
}

/** Replaces horizontal / vertical constraints on the lines with parallel / perpendicular ones between them. */
export function removeAxesAlignment(sketch, ids) {
  const lines = new Set(ids.filter((id) => byId(sketch, id)?.type === 'line'));
  const hv = sketch.constraints.filter((c) => (c.type === 'horizontal' || c.type === 'vertical') && !c.b && (lines.size === 0 || lines.has(c.a)));
  if (!hv.length) return 0;
  const hs = hv.filter((c) => c.type === 'horizontal').map((c) => c.a);
  const vs = hv.filter((c) => c.type === 'vertical').map((c) => c.a);
  sketch.constraints = sketch.constraints.filter((c) => !hv.includes(c));
  const ref = hs[0] ?? vs[0];
  for (const l of hs.slice(hs[0] === ref ? 1 : 0)) addConstraint(sketch, { type: 'parallel', a: ref, b: l });
  for (const l of vs) if (l !== ref) addConstraint(sketch, { type: hs.length ? 'perpendicular' : 'parallel', a: ref, b: l });
  return hv.length;
}

// ───────────────────────── selection helpers

/** Elements that can still move (blue): what "select unconstrained / degrees of freedom" picks. */
export const freeElements = (sketch) => { const st = analyse(sketch).status; return sketch.entities.filter((e) => st[e.id] === 'under' && !e.origin).map((e) => e.id); };
/** Conflicting constraints (the sketch solves without any one of them). */
export const conflictingConstraints = (sketch) => diagnoseSketch(sketch).conflicts;
/** Redundant constraints (they add nothing the others do not already say). */
export const redundantConstraints = (sketch) => diagnoseSketch(sketch).redundant;
/** The constraints that touch the elements. */
export const constraintsOf = (sketch, ids) => sketch.constraints.filter((c) => [c.a, c.b, c.c].some((x) => x && ids.includes(x))).map((c) => c.id);
/** The elements the constraints are on. */
export const elementsOf = (sketch, ids) => [...new Set(sketch.constraints.filter((c) => ids.includes(c.id)).flatMap((c) => [c.a, c.b, c.c].filter(Boolean)))];

/** Removes redundant constraints one at a time until none is left. Returns how many went. */
export function removeRedundant(sketch) {
  let n = 0;
  for (let guard = 0; guard < 200; guard++) {
    const red = redundantConstraints(sketch);
    if (!red.length) break;
    sketch.constraints = sketch.constraints.filter((c) => c.id !== red.at(-1));
    n++;
  }
  return n;
}

/**
 * Auto constraints: end points closer than `tol` become one point (coincident), lines within `angleTol` degrees of
 * level or upright get horizontal / vertical. Returns { merged, relations }.
 */
export function autoConstrain(sketch, { tol = 1e-3, angleTol = 1 } = {}) {
  let merged = 0; let relations = 0;
  const pts = sketch.entities.filter((e) => e.type === 'point' && !e.external);
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const a = pts[i]; const b = pts[j];
      if (!sketch.entities.includes(a) || !sketch.entities.includes(b)) continue;
      if (Math.hypot(a.x - b.x, a.y - b.y) > tol) continue;
      if (sketch.constraints.some((c) => c.type === 'coincident' && ((c.a === a.id && c.b === b.id) || (c.a === b.id && c.b === a.id)))) continue;
      addConstraint(sketch, { type: 'coincident', a: a.id, b: b.id }); merged++;
    }
  }
  for (const l of sketch.entities.filter((e) => e.type === 'line' && !e.external)) {
    if (sketch.constraints.some((c) => (c.type === 'horizontal' || c.type === 'vertical') && c.a === l.id && !c.b)) continue;
    const a = XY(sketch, l.p1); const b = XY(sketch, l.p2);
    const ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    const off = (t) => Math.abs(((ang - t + 540) % 360) - 180);
    if (off(0) < angleTol || off(180) < angleTol) { addConstraint(sketch, { type: 'horizontal', a: l.id }); relations++; }
    else if (off(90) < angleTol || off(-90) < angleTol) { addConstraint(sketch, { type: 'vertical', a: l.id }); relations++; }
  }
  return { merged, relations };
}

// ───────────────────────── moving, copying, deleting

/** Points of the elements (the ids themselves for points). */
const pointSet = (sketch, ids) => new Set(ids.flatMap((id) => { const e = byId(sketch, id); return !e ? [] : e.type === 'point' ? [id] : pointsOf(e); }));

/**
 * Copies the elements through fn([x, y]) → [x, y] (circles' radii times `scale`). `clone`: equal constraints tie
 * each copy to its original (a clone keeps the same sizes). Returns the new ids.
 */
export function copyThrough(sketch, ids, fn, { scale = 1, clone = false, reverse = false } = {}) {
  const src = ids.map((id) => byId(sketch, id)).filter((e) => e && e.id !== ORIGIN);
  const map = new Map();
  for (const id of pointSet(sketch, ids)) {
    if (id === ORIGIN) continue;
    const p = byId(sketch, id);
    const [x, y] = fn([p.x, p.y]);
    map.set(id, pt(sketch, x, y, { ...(p.construction ? { construction: true } : {}), ...(p.standalone ? { standalone: true } : {}) }).id);
  }
  const made = [];
  for (const e of src.filter((x) => x.type !== 'point')) {
    const n = { ...JSON.parse(JSON.stringify(e)), id: newSketchId(e.type[0]) };
    delete n.external;
    for (const k of POINT_KEYS) if (n[k]) n[k] = map.get(n[k]) ?? n[k];
    if (n.pts) n.pts = n.pts.map((id) => map.get(id) ?? id);
    if (n.r) n.r *= scale;
    if (n.rx) { n.rx *= scale; n.ry *= scale; }
    if (reverse && (n.type === 'arc' || n.type === 'ellipseArc')) [n.p1, n.p2] = [n.p2, n.p1];
    if ((n.type === 'ellipse' || n.type === 'ellipseArc')) { const c = byId(sketch, e.c); const q = fn([c.x + Math.cos(e.rot ?? 0), c.y + Math.sin(e.rot ?? 0)]); const nc = byId(sketch, n.c); n.rot = Math.atan2(q[1] - nc.y, q[0] - nc.x); }
    sketch.entities.push(n);
    made.push(n.id);
    if (clone && ['line', 'circle', 'arc'].includes(e.type)) addConstraint(sketch, { type: 'equal', a: e.id, b: n.id });
  }
  for (const e of src.filter((x) => x.type === 'point')) if (map.has(e.id)) made.push(map.get(e.id));
  return made;
}

/** Moves the elements by (dx, dy) (their relations are kept; solve afterwards). */
export function moveEntities(sketch, ids, dx, dy) {
  for (const id of pointSet(sketch, ids)) { const p = byId(sketch, id); if (p && !p.fixed) { p.x += dx; p.y += dy; } }
  for (const c of sketch.constraints) if (c.type === 'fix' && ids.includes(c.a)) { c.x += dx; c.y += dy; }
}

/** Rotated copies about (cx, cy): `copies` of them `angle` degrees apart (copies 0: the elements themselves turn). */
export function rotateEntities(sketch, ids, cx, cy, angle, copies = 0) {
  const at = (k) => { const a = (angle * k * Math.PI) / 180; const c = Math.cos(a); const s = Math.sin(a); return ([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]; };
  if (!copies) {
    const fn = at(1);
    for (const id of pointSet(sketch, ids)) { const p = byId(sketch, id); if (p && !p.fixed) [p.x, p.y] = fn([p.x, p.y]); }
    for (const id of ids) { const e = byId(sketch, id); if (e && (e.type === 'ellipse' || e.type === 'ellipseArc')) e.rot = (e.rot ?? 0) + (angle * Math.PI) / 180; }
    // Horizontal / vertical relations no longer hold on turned lines.
    if (Math.abs(angle % 90) > 1e-9) sketch.constraints = sketch.constraints.filter((c) => !((c.type === 'horizontal' || c.type === 'vertical') && ids.includes(c.a)));
    return ids;
  }
  const made = [];
  for (let k = 1; k <= copies; k++) made.push(...copyThrough(sketch, ids, at(k)));
  return made;
}

/** Scales the elements about (cx, cy) by `factor` (copy: a scaled copy). */
export function scaleEntities(sketch, ids, cx, cy, factor, { copy = false } = {}) {
  const fn = ([x, y]) => [cx + (x - cx) * factor, cy + (y - cy) * factor];
  if (copy) return copyThrough(sketch, ids, fn, { scale: factor });
  for (const id of pointSet(sketch, ids)) { const p = byId(sketch, id); if (p && !p.fixed) [p.x, p.y] = fn([p.x, p.y]); }
  for (const id of ids) {
    const e = byId(sketch, id);
    if (!e) continue;
    if (e.r) e.r *= factor;
    if (e.rx) { e.rx *= factor; e.ry *= factor; }
  }
  // Size dimensions on them scale too, so the solver keeps the new size.
  for (const c of sketch.constraints) if (['distance', 'radius', 'diameter', 'arcLength'].includes(c.type) && ids.includes(c.a) && (!c.b || ids.includes(c.b))) c.value *= factor;
  return ids;
}

/** Deletes all geometry (the origin stays) and with it every constraint. */
export function deleteAllGeometry(sketch) {
  const n = sketch.entities.filter((e) => !e.origin).length;
  sketch.entities = sketch.entities.filter((e) => e.origin);
  sketch.constraints = [];
  return n;
}

/** Deletes every constraint (the geometry stays where it is). */
export function deleteAllConstraints(sketch) { const n = sketch.constraints.length; sketch.constraints = []; return n; }

// ───────────────────────── layers

/** Puts elements on a layer (0 is the default one). */
export function setLayer(sketch, ids, layer) {
  let n = 0;
  for (const id of ids) { const e = byId(sketch, id); if (e && !e.origin) { if (layer) e.layer = layer; else delete e.layer; n++; } }
  return n;
}

/** Shows or hides a layer (hidden layers are kept in sketch.hiddenLayers). Returns true when it is now visible. */
export function toggleLayer(sketch, layer) {
  const hidden = new Set(sketch.hiddenLayers ?? []);
  if (hidden.has(layer)) hidden.delete(layer); else hidden.add(layer);
  sketch.hiddenLayers = [...hidden];
  if (!sketch.hiddenLayers.length) delete sketch.hiddenLayers;
  return !hidden.has(layer);
}

/** Whether an element is drawn (its layer is not hidden). */
export const layerVisible = (sketch, e) => !(sketch.hiddenLayers ?? []).includes(e.layer ?? 0);

export { evaluate as evaluateSpline, addRelation, solveSketch, cloneSketch, DIMENSIONS };
