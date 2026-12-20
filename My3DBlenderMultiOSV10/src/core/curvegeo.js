// Curves with everything a curve object can state: NURBS splines, a tilt and a radius at each point, extrusion, round bevels of any fineness, another
// curve as the bevel's shape or as its taper, and 2D curves filled on either side. Plain curves keep the simpler path in doc.js.
// spline: { points: [x, y, z, w?], kind: 'POLY' | 'BEZIER' | 'NURBS', handles, cyclic, radius: [], tilt: [] (radians), tiltMode, radiusMode, resolution,
//   order, endpoint, bezierKnots }
// curve: { splines, resolution, dimensions: '3D' | '2D', extrude, bevelDepth, bevelResolution, offset, fillMode: 'FULL' | 'HALF' | 'FRONT' | 'BACK'
//   ('FULL' is no caps at all in 2D, 'HALF' both), fillCaps, twist: 'MINIMUM' | 'Z_UP' | 'TANGENT', bevelObject, taperObject, taperRadius, bevelStart, bevelEnd }
// Checked against Blender 4.5: points, faces and areas of some fifty curves.
import { ShapeUtils, Vector2 } from 'three';
import { createMesh, v3 } from './mesh.js';

export const CURVE_FILLS = ['FULL', 'HALF', 'FRONT', 'BACK'];
export const CURVE_TWISTS = ['MINIMUM', 'Z_UP', 'TANGENT'];
const CURVE_FIELDS = ['dimensions', 'extrude', 'bevelResolution', 'offset', 'fillMode', 'fillCaps', 'bevelObject', 'taperObject', 'bevelStart', 'bevelEnd', 'twist'];

/** Whether a curve says anything the plain path does not know. */
export const isFullCurve = (curve) => CURVE_FIELDS.some((k) => curve[k] != null) || (curve.splines ?? []).some((s) => s.kind === 'NURBS' || s.radius || s.tilt);

// ─────────────── points along a spline

/** Knots of a NURBS curve: even ones; `endpoint` reaches the end points; `bezier` groups them so that every few points are Bézier handles. */
export function curveKnots(count, order, cyclic, endpoint = false, bezier = false) {
  // A closed curve that reaches its end points is an open one that comes back to its first.
  if (cyclic && endpoint) { const open = curveKnots(count + 1, order, false, true, bezier); return Float64Array.from({ length: count + order * 2 - 1 }, (_, i) => open[Math.min(i, open.length - 1)]); }
  const total = count + order;
  const tail = endpoint ? order : 0;
  const inner = bezier ? order - 1 : 1;
  const knots = new Float64Array(total);
  let left = endpoint ? order : bezier ? Math.min(2, inner) : 1;
  let value = 0;
  for (let i = 0; i < total - tail; i++) {
    knots[i] = value;
    if (--left === 0) { value++; left = inner; }
  }
  for (let i = 0; i < tail; i++) knots[total - tail + i] = value + knots[i] - knots[0];
  if (!cyclic) return knots;
  // Round it goes on with the steps it began with.
  const round = new Float64Array(count + order * 2 - 1);
  round.set(knots);
  for (let a = count + order - 1, b = order; b > 0; a++, b--) round[a] = round[a - 1] + knots[b] - knots[b - 1];
  return round;
}

/** The weights of the control points at a place along a NURBS curve: [first point, weights]. */
function basis(knots, order, u, last) {
  let span = last - 1;
  while (span > order - 1 && (knots[span] > u || knots[span] === knots[span + 1])) span--;
  const N = new Float64Array(order);
  N[0] = 1;
  for (let p = 1; p < order; p++) {
    let saved = 0;
    for (let r = 0; r < p; r++) {
      const [right, left] = [knots[span + r + 1] - u, u - knots[span + 1 - p + r]];
      const t = right + left ? N[r] / (right + left) : 0;
      N[r] = saved + right * t;
      saved = left * t;
    }
    N[p] = saved;
  }
  return [span - order + 1, N];
}

const BLEND = {
  LINEAR: (t) => [0, 1 - t, t, 0],
  EASE: (t) => { const e = t * t * (3 - 2 * t); return [0, 1 - e, e, 0]; },
  CARDINAL: (t) => { const [c, t2, t3] = [0.71, t * t, t * t * t]; return [-c * t3 + 2 * c * t2 - c * t, (2 - c) * t3 + (c - 3) * t2 + 1, (c - 2) * t3 + (3 - 2 * c) * t2 + c * t, c * t3 - c * t2]; },
  BSPLINE: (t) => { const [t2, t3] = [t * t, t * t * t]; return [(1 - t) ** 3 / 6, (3 * t3 - 6 * t2 + 4) / 6, (-3 * t3 + 3 * t2 + 3 * t + 1) / 6, t3 / 6]; },
};
/** A value kept at each point, between two of them. */
function between(values, i, t, n, cyclic, mode) {
  const at = (k) => values[cyclic ? (k + n) % n : Math.max(0, Math.min(n - 1, k))];
  const w = (BLEND[mode] ?? BLEND.LINEAR)(t);
  return w[0] * at(i - 1) + w[1] * at(i) + w[2] * at(i + 1) + w[3] * at(i + 2);
}

/** A NURBS curve has this many points at least, or it is drawn as its control polygon. */
const nurbsWorks = (s, n, order) => n >= order && (!s.cyclic || !s.bezierKnots || n % (order - 1) === 0);

/** Where a spline goes: { points, radius, tilt, cyclic }, each point once. `plain` gives the points of the kinds doc.js knows. */
export function walkSpline(spline, resolution, plain) {
  const n = spline.points.length;
  const cyclic = Boolean(spline.cyclic);
  const steps = Math.max(1, spline.resolution || resolution || 12);
  const radii = spline.radius ?? null;
  const tilts = spline.tilt ?? null;
  const out = { points: [], radius: [], tilt: [], cyclic, at: [], segments: Math.max(1, cyclic ? n : n - 1) };
  const add = (p, i, t) => {
    out.points.push([p[0], p[1], p[2] ?? 0]);
    out.radius.push(radii ? between(radii, i, t, n, cyclic, spline.radiusMode) : 1);
    out.tilt.push(tilts ? between(tilts, i, t, n, cyclic, spline.tiltMode) : 0);
    out.at.push((i + t) / Math.max(1, cyclic ? n : n - 1));
  };
  const order = Math.max(2, Math.min(spline.order ?? 4, 6));
  if (spline.kind === 'NURBS' && nurbsWorks(spline, n, order)) {
    const knots = curveKnots(n, order, cyclic, spline.endpoint, spline.bezierKnots);
    const [from, to] = [knots[order - 1], knots[cyclic ? n + order - 1 : n]];
    const total = steps * (cyclic ? n : n - 1);
    for (let k = 0; k < total; k++) {
      const u = from + ((to - from) * k) / (cyclic ? total : total - 1);
      const [first, N] = basis(knots, order, u, cyclic ? n + order - 1 : n);
      let [x, y, z, w, r, a] = [0, 0, 0, 0, 0, 0];
      for (let j = 0; j < order; j++) {
        const i = (first + j) % n;
        const p = spline.points[i];
        const f = N[j] * (p[3] ?? 1);
        x += f * p[0]; y += f * p[1]; z += f * (p[2] ?? 0); w += f; r += f * (radii?.[i] ?? 1); a += f * (tilts?.[i] ?? 0);
      }
      out.points.push([x / w, y / w, z / w]);
      out.radius.push(r / w);
      out.tilt.push(a / w);
      out.at.push(k / total);
    }
  } else if (spline.kind === 'NURBS' || (spline.kind !== 'BEZIER' && !spline.handles)) spline.points.forEach((p, i) => add(p, i, 0));
  else {
    const pts = plain(spline, steps);
    pts.forEach((p, k) => { const i = Math.floor(k / steps); if (pts.length === n) add(p, k, 0); else if (!cyclic && i >= n - 1) { add(p, n - 1, 0); out.radius.splice(-1, 1, radii?.[n - 1] ?? 1); out.tilt.splice(-1, 1, tilts?.[n - 1] ?? 0); } else add(p, i, (k % steps) / steps); });
  }
  // Frames start where a closed curve's last point is, and an open Bézier's ends look along their handles.
  if (cyclic && spline.kind !== 'NURBS') out.first = spline.kind === 'BEZIER' ? (n - 1) * steps : n - 1;
  if (spline.kind === 'BEZIER' && spline.handles?.length === n && n > 1) {
    if (!cyclic) { const away = (a, b) => { const d = v3.sub(b, a); return v3.len(d) > 1e-6 ? v3.norm(d) : null; }; const ends = [away(spline.points[0], spline.handles[0][1]), away(spline.handles[n - 1][0], spline.points[n - 1])]; if (ends[0] && ends[1]) out.ends = ends; }
  }
  // A point on top of the one before says nothing about direction.
  const keep = out.points.map((p, i) => { const q = i ? out.points[i - 1] : cyclic ? out.points.at(-1) : null; return !q || out.points.length < 2 || v3.len(v3.sub(p, q)) > 1e-6 || (i === 0 && out.points.length < 3); });
  if (!keep.every(Boolean)) for (const key of ['points', 'radius', 'tilt', 'at']) out[key] = out[key].filter((_, i) => keep[i]);
  return out;
}

// ─────────────── the shape drawn along it

/** The bevel's outline in the plane across the curve, up being +y: { ring: [[x, y]], closed }. */
export function bevelOutline({ extrude = 0, bevelDepth = 0, bevelResolution = 4, fillMode = 'FULL' }) {
  if (bevelDepth <= 0) return extrude > 0 ? { ring: [[0, extrude], [0, -extrude]], closed: false } : null;
  const steps = Math.max(0, Math.round(bevelResolution)) + 1;
  const quarter = (from, up, ends = [0, steps]) => { const out = []; for (let k = ends[0]; k <= ends[1]; k++) { const a = from + ((Math.PI / 2) * k) / steps; out.push([-Math.sin(a) * bevelDepth, Math.cos(a) * bevelDepth + up]); } return out; };
  if (fillMode === 'FULL' && !(extrude > 0)) {
    const n = steps * 2 + 2;
    return { ring: Array.from({ length: n }, (_, k) => { const a = Math.PI * (1 + (2 * (k + 1)) / n); return [Math.cos(a) * bevelDepth, Math.sin(a) * bevelDepth]; }), closed: true };
  }
  // A quarter turn at a time from the top over the left side; without extrusion the quarters share their ends.
  const e = extrude > 0 ? extrude : 0;
  const shared = e > 0 ? 0 : 1;
  const [back, front] = [quarter(0, e), quarter(Math.PI / 2, -e)];
  const ring = [];
  if (fillMode === 'BACK') { ring.push(...back); if (e) ring.push([-bevelDepth, -e]); return { ring, closed: false }; }
  if (fillMode === 'FRONT') { if (e) ring.push([-bevelDepth, e]); ring.push(...front); return { ring, closed: false }; }
  ring.push(...back, ...front.slice(shared));
  if (fillMode === 'HALF') return { ring, closed: false };
  return { ring: [...ring, ...quarter(Math.PI, -e).slice(1), ...quarter(Math.PI * 1.5, e).slice(0, -1)], closed: true };
}

// ─────────────── which way it faces along the curve

const perpendicular = (t) => {
  // Across the curve and as far down as it goes; a curve going straight up has its own y as the world's.
  const flat = Math.hypot(t[0], t[1]);
  if (flat < 1e-6) return t[2] >= 0 ? [0, 1, 0] : [0, -1, 0];
  return v3.norm(v3.sub(v3.mul(t, t[2]), [0, 0, 1]));
};
const turn = (v, axis, angle) => {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return v3.add(v3.add(v3.mul(v, c), v3.mul(v3.cross(axis, v), s)), v3.mul(axis, v3.dot(axis, v) * (1 - c)));
};

/** Direction and up at each point. */
function frames(walk, twist) {
  const { points, cyclic } = walk;
  const n = points.length;
  const dir = points.map((p, i) => {
    if (walk.ends && !cyclic && (i === 0 || i === n - 1)) return walk.ends[i ? 1 : 0];
    const before = i > 0 || cyclic ? v3.norm(v3.sub(p, points[(i + n - 1) % n])) : null;
    const after = i < n - 1 || cyclic ? v3.norm(v3.sub(points[(i + 1) % n], p)) : null;
    if (!before || !after) return before ?? after;
    const sum = v3.add(before, after);
    return v3.len(sum) > 1e-6 ? v3.norm(sum) : before;
  });
  let up = dir.map(perpendicular);
  if (twist === 'TANGENT') {
    // Down is where the curve bends to, held where it is straight.
    const bend = dir.map((t, i) => { const [a, b] = [dir[cyclic ? (i + n - 1) % n : Math.max(0, i - 1)], dir[cyclic ? (i + 1) % n : Math.min(n - 1, i + 1)]]; const c = v3.sub(b, a); const across = v3.sub(c, v3.mul(t, v3.dot(c, t))); return v3.len(across) > 1e-7 ? v3.norm(across) : null; });
    let held = bend.find(Boolean) ?? null;
    if (held) up = dir.map((t, i) => { held = bend[i] ?? held; return v3.norm(v3.sub(v3.mul(t, v3.dot(held, t)), held)); });
  } else if (twist !== 'Z_UP') {
    // Carried along with the least turning; a closed curve spreads what is left over evenly.
    const carry = (u, a, b) => { const axis = v3.cross(a, b); const s = v3.len(axis); if (s < 1e-9) return u; return turn(u, v3.mul(axis, 1 / s), Math.atan2(s, v3.dot(a, b))); };
    const at = (i) => (i + (walk.first ?? 0)) % n;
    for (let i = 1; i < n; i++) up[at(i)] = carry(up[at(i - 1)], dir[at(i - 1)], dir[at(i)]);
    if (cyclic && n > 2) {
      const [a, b] = [at(n - 1), at(0)];
      const back = carry(up[a], dir[a], dir[b]);
      const angle = Math.atan2(v3.dot(v3.cross(back, up[b]), dir[b]), v3.dot(back, up[b]));
      for (let i = 1; i < n; i++) up[at(i)] = turn(up[at(i)], dir[at(i)], (angle * i) / n);
    }
  }
  return dir.map((t, i) => { const u = walk.tilt[i] ? turn(up[i], t, walk.tilt[i]) : up[i]; return { t, up: u, side: v3.cross(u, t) }; });
}

// ─────────────── filling flat curves

const area2 = (ring) => { let s = 0; for (let i = 0; i < ring.length; i++) { const [a, b] = [ring[i], ring[(i + 1) % ring.length]]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
function insideRing(pt, ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[i], ring[j]];
    if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}
/** How deep each ring lies within the others: even is an outline, odd a hole. */
const depths = (rings) => { const size = rings.map((r) => Math.abs(area2(r))); return rings.map((r, i) => rings.reduce((s, o, j) => s + (j !== i && size[j] > size[i] && insideRing(r[0], o) ? 1 : 0), 0)); };

/** Triangles between outlines and their holes: [[ring, point] × 3]. */
function fillRings(rings) {
  const depth = depths(rings);
  const out = [];
  rings.forEach((ring, i) => {
    if (depth[i] % 2) return;
    const holes = rings.map((_, j) => j).filter((j) => depth[j] === depth[i] + 1 && insideRing(rings[j][0], ring));
    const names = [i, ...holes].flatMap((j) => rings[j].map((_, k) => [j, k]));
    const flat = (j) => rings[j].map((q) => new Vector2(q[0], q[1]));
    for (const t of ShapeUtils.triangulateShape(flat(i), holes.map(flat))) out.push(t.map((k) => names[k]));
  });
  return out;
}

// ─────────────── the whole surface

/** The part of a walk between two places, 0…1 along its points, its ends cut where they fall. */
function cut(walk, start, end, startBy, endBy) {
  if (start <= 0 && end >= 1) return walk;
  if (start >= end) return null;
  const n = walk.points.length;
  const last = walk.cyclic ? n : n - 1;
  const at = (i) => walk.points[i % n];
  const reach = [0];
  for (let i = 0; i < last; i++) reach.push(reach[i] + v3.len(v3.sub(at(i + 1), at(i))));
  const place = (f, by) => {
    if (f <= 0) return 0;
    if (f >= 1) return last;
    if (by !== 'SPLINE') { if (by !== 'SEGMENTS') return f * last; }
    let goal = f * reach[last];
    let i = 0;
    if (by === 'SEGMENTS') {
      // So many segments, and the rest of the next one by its length.
      const pieces = walk.segments;
      const k = Math.min(pieces - 1, Math.floor(f * pieces));
      const first = (x) => { const j = walk.at.findIndex((a) => a * pieces >= x - 1e-6); return j < 0 ? last : j; };
      const [p, q] = [first(k), first(k + 1)];
      goal = reach[p] + (reach[q] - reach[p]) * (f * pieces - k);
    }
    while (i < last - 1 && reach[i + 1] <= goal) i++;
    return i + (goal - reach[i]) / Math.max(1e-9, reach[i + 1] - reach[i]);
  };
  const [a, b] = [place(start, startBy), place(end, endBy)];
  const mix = (list, f) => { const i = Math.min(last - 1, Math.floor(f)); const t = f - i; const [p, q] = [list[i % n], list[(i + 1) % n]]; return Array.isArray(p) ? v3.lerp(p, q, t) : p + (q - p) * t; };
  const stops = [a];
  for (let i = Math.floor(a) + 1; i < b; i++) stops.push(i);
  stops.push(b);
  return { points: stops.map((f) => mix(walk.points, f)), radius: stops.map((f) => mix(walk.radius, f)), tilt: stops.map((f) => mix(walk.tilt, f)), at: stops.map((f) => f / last), cyclic: false, stops };
}

/** A taper curve's height over its length from left to right, as a factor. */
function taperAt(taper, plain) {
  const walk = taper && walkSpline(taper.splines[0], taper.resolution, plain);
  if (!walk?.points.length) return () => 1;
  const pts = walk.points;
  const [x0, x1] = [pts[0][0], pts.at(-1)[0]];
  return (f) => {
    const x = x0 + (x1 - x0) * f;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      if ((a[0] <= x && x <= b[0]) || (b[0] <= x && x <= a[0])) return b[0] === a[0] ? a[1] : a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
    }
    return f < 0.5 ? pts[0][1] : pts.at(-1)[1];
  };
}

/** The mesh of a curve. `plain` is doc.js's sampleSpline; `bevel` and `taper` are the data of the curves it names. */
export function fullCurveMesh(curve, plain, { bevel = null, taper = null } = {}) {
  const mesh = createMesh();
  const flat = curve.dimensions === '2D';
  const fill = curve.fillMode ?? (curve.fill ? 'HALF' : 'FULL');
  const offset = curve.offset ?? 0;
  const walks = (curve.splines ?? []).filter((s) => s.points.length).map((s) => walkSpline(s, curve.resolution, plain)).filter((w) => w.points.length);
  const outlines = bevel ? bevel.splines.map((s) => { const w = walkSpline(s, bevel.resolution, plain); return { ring: w.points.map((p) => [p[0], p[1]]), closed: w.cyclic }; }).filter((o) => o.ring.length > 1) : [bevelOutline({ ...curve, fillMode: fill })].filter(Boolean);
  const filled = flat && fill !== 'FULL';
  if (!outlines.length && !filled) {
    // Nothing to sweep: the line itself.
    for (const w of walks) {
      const base = mesh.verts.length;
      const n = w.points.length;
      mesh.verts.push(...w.points.map((p) => (flat ? [p[0], p[1], 0] : p)));
      for (let i = 0; i + 1 < n; i++) mesh.loose.push([base + i, base + i + 1]);
      if (w.cyclic && n > 2) mesh.loose.push([base + n - 1, base]);
    }
    return mesh;
  }
  const taperOf = taperAt(taper, plain);
  const closed = filled ? walks.filter((w) => w.cyclic && w.points.length > 2) : [];
  const depth = new Map();
  depths(closed.map((w) => w.points)).forEach((d, i) => depth.set(closed[i], d));
  const rims = [];

  for (const whole of walks) {
    const w = cut(whole, curve.bevelStart ?? 0, curve.bevelEnd ?? 1, curve.bevelStartBy, curve.bevelEndBy);
    if (!w) continue;
    const n = w.points.length;
    const size = w.radius.map((r, i) => { const f = taper ? taperOf(curve.taperRange === 'PART' || !w.stops ? i / Math.max(1, w.cyclic ? n : n - 1) : w.stops[i] / Math.max(1, whole.points.length - 1)) : 1; return taper && curve.taperRadius === 'OVERRIDE' ? f : taper && curve.taperRadius === 'ADD' ? r + f : r * f; });
    let place;
    if (flat) {
      // Outwards in the plane, longer at a corner so that the sides keep their distance. An outline goes one way round, a hole the other.
      const around = depth.has(whole) ? (area2(whole.points) > 0 ? 1 : -1) * (depth.get(whole) % 2 ? -1 : 1) : 1;
      const side = w.points.map((p, i) => {
        const step = (a, b) => { const d = [b[0] - a[0], b[1] - a[1]]; const l = Math.hypot(...d) || 1; return [d[1] / l, -d[0] / l]; };
        const before = i > 0 || w.cyclic ? step(w.points[(i + n - 1) % n], p) : null;
        const after = i < n - 1 || w.cyclic ? step(p, w.points[(i + 1) % n]) : null;
        if (!before || !after) return before ?? after ?? [0, 0];
        const m = [before[0] + after[0], before[1] + after[1]];
        const l2 = m[0] * m[0] + m[1] * m[1];
        // The far end of a very sharp corner is held back.
        return l2 < 1e-4 ? before : [(m[0] * 2) / l2, (m[1] * 2) / l2];
      });
      place = (i, [x, y]) => { const d = (-x + offset) * size[i] * around; return [w.points[i][0] + side[i][0] * d, w.points[i][1] + side[i][1] * d, -y * size[i]]; };
      if (depth.has(whole)) rims.push(w.points.map((_, i) => place(i, [0, 0])));
    } else {
      const all = frames(whole, curve.twist);
      const at = w.stops ? w.stops.map((f) => { const i = Math.min(whole.points.length - 2, Math.floor(f)); const [a, b] = [all[i], all[(i + 1) % all.length]]; return { up: v3.norm(v3.lerp(a.up, b.up, f - i)), side: v3.norm(v3.lerp(a.side, b.side, f - i)) }; }) : all;
      place = (i, [x, y]) => { const { up, side } = at[i]; return v3.add(w.points[i], v3.add(v3.mul(side, (x - offset) * size[i]), v3.mul(up, y * size[i]))); };
    }
    for (const { ring, closed: round } of outlines) {
      const m = ring.length;
      const base = mesh.verts.length;
      for (let i = 0; i < n; i++) for (const q of ring) mesh.verts.push(place(i, q));
      // A flat curve's sides look away from what it encloses.
      const mirrored = flat && !(depth.has(whole) && area2(whole.points) * (depth.get(whole) % 2 ? -1 : 1) < 0);
      const quad = (a, b, c, d) => mesh.faces.push(mirrored ? [d, c, b, a] : [a, b, c, d]);
      for (let i = 0; i < (w.cyclic ? n : n - 1); i++) {
        const j = (i + 1) % n;
        if (j === i) continue;
        for (let k = 0; k < (round ? m : m - 1); k++) { const l = (k + 1) % m; quad(base + i * m + k, base + i * m + l, base + j * m + l, base + j * m + k); }
      }
      if (curve.fillCaps && round && !w.cyclic && n > 1) {
        const tris = ShapeUtils.triangulateShape(ring.map((q) => new Vector2(q[0], q[1])), []);
        for (const [row, back] of [[0, false], [n - 1, true]]) {
          const cap = mesh.verts.length;
          for (const q of ring) mesh.verts.push(place(row, q));
          for (const t of tris) mesh.faces.push((back ? [t[0], t[1], t[2]] : [t[2], t[1], t[0]]).map((k) => cap + k));
        }
      }
    }
  }
  if (rims.length) {
    const tris = fillRings(rims);
    const high = (bevel ? 0 : (curve.extrude ?? 0) + (curve.bevelDepth ?? 0));
    const both = fill === 'HALF' && high > 0;
    for (const [z, down, on] of [[high, false, fill !== 'BACK'], [-high, true, both || fill === 'BACK']]) {
      if (!on) continue;
      const base = [];
      for (const r of rims) { base.push(mesh.verts.length); mesh.verts.push(...r.map((p) => [p[0], p[1], z])); }
      for (const t of tris) mesh.faces.push((down ? [t[2], t[1], t[0]] : t).map(([r, k]) => base[r] + k));
    }
  }
  mesh.smooth = Boolean(curve.smooth);
  return mesh;
}
