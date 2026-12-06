// Draft workbench helpers: polylines with rounded or cut corners, bulge arcs, edge sampling and classification
// (what the 2D exports and the annotations need), working-plane frames and small vector math.
import { codeError } from '../core/document.js';
import { vadd, vsub, vscale, vdot, vcross, vlen, vnorm, placementFromFrame, frameOf, normalizePlacement, applyPoint, inverse } from '../core/placement.js';

export const D2R = Math.PI / 180;
export const dist = (a, b) => vlen(vsub(a, b));
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const p3 = (p) => [Number(p?.[0]) || 0, Number(p?.[1]) || 0, Number(p?.[2]) || 0];
export const vec = (v) => (Array.isArray(v) ? p3(v) : [v.x, v.y, v.z]);

/** Points without consecutive duplicates (and without a repeated first point at the end when closed). */
export function cleanPoints(points, closed = false, tol = 1e-9) {
  const out = [];
  for (const p of points) if (!out.length || dist(out[out.length - 1], p) > tol) out.push(p3(p));
  if (closed && out.length > 2 && dist(out[0], out[out.length - 1]) <= tol) out.pop();
  return out;
}

/** Centre of the circle through three points (3D), or null when they are in a line. */
export function circumcenter(a, b, c) {
  const ab = vsub(b, a); const ac = vsub(c, a);
  const n = vcross(ab, ac); const nn = vdot(n, n);
  if (nn < 1e-24) return null;
  const t1 = vscale(vcross(n, ab), vdot(ac, ac)); const t2 = vscale(vcross(ac, n), vdot(ab, ab));
  return vadd(a, vscale(vadd(t1, t2), 1 / (2 * nn)));
}

/** The middle point of the arc of bulge `b` from a to b (in the XY plane of their own z, positive = counter-clockwise). */
export function bulgeMid(a, b, bulge) {
  const dx = b[0] - a[0]; const dy = b[1] - a[1]; const chord = Math.hypot(dx, dy);
  const s = (bulge * chord) / 2;
  return [(a[0] + b[0]) / 2 + (dy / chord) * s, (a[1] + b[1]) / 2 - (dx / chord) * s, (a[2] + b[2]) / 2];
}

/** The bulge of an arc start → mid → end lying in a plane parallel to XY (positive: counter-clockwise). */
export function bulgeOf(s, m, e) {
  const dx = e[0] - s[0]; const dy = e[1] - s[1]; const chord = Math.hypot(dx, dy);
  if (chord < 1e-12) return 0;
  // Signed sagitta: the distance of the mid point to the right of the chord.
  const sag = ((m[0] - s[0]) * dy - (m[1] - s[1]) * dx) / chord;
  return sag / (chord / 2);
}

/**
 * The kernel edges of a polyline with rounded (fillet) or cut (chamfer) corners and bulge arcs.
 * points: [[x,y,z]], closed, fillet radius, chamfer size, bulges (per point: the arc to the next point),
 * subdivisions (straight segments split into n + 1 edges).
 */
export function polylineEdges(R, points, { closed = false, fillet = 0, chamfer = 0, bulges = [], subdivisions = 0 } = {}) {
  const pts = cleanPoints(points, closed);
  if (pts.length < 2) throw codeError('badValue', 'two points needed');
  const n = pts.length;
  const segs = closed ? n : n - 1;
  const bulgeAt = (i) => Number(bulges?.[i]) || 0;
  // Corner cut-backs: where the segment from point i starts and where the one into point i ends.
  const cutIn = new Array(n).fill(null); const cutOut = new Array(n).fill(null); const corner = new Array(n).fill(null);
  const round = fillet > 1e-9; const cut = !round && chamfer > 1e-9;
  if (round || cut) {
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) continue;
      const prev = pts[(i - 1 + n) % n]; const next = pts[(i + 1) % n]; const P = pts[i];
      if (bulgeAt((i - 1 + n) % n) || bulgeAt(i)) continue;
      const d1 = vsub(prev, P); const d2 = vsub(next, P);
      const l1 = vlen(d1); const l2 = vlen(d2);
      const u1 = vscale(d1, 1 / l1); const u2 = vscale(d2, 1 / l2);
      const cos = Math.max(-1, Math.min(1, vdot(u1, u2)));
      const alpha = Math.acos(cos);
      if (alpha < 1e-6 || Math.PI - alpha < 1e-6) continue; // straight on or folded back
      let t = round ? fillet / Math.tan(alpha / 2) : chamfer;
      t = Math.min(t, l1 / 2 - 1e-9, l2 / 2 - 1e-9);
      if (t <= 1e-9) continue;
      const T1 = vadd(P, vscale(u1, t)); const T2 = vadd(P, vscale(u2, t));
      cutIn[i] = T1; cutOut[i] = T2;
      if (round) {
        const r = t * Math.tan(alpha / 2);
        const b = vnorm(vadd(u1, u2));
        const center = vadd(P, vscale(b, r / Math.sin(alpha / 2)));
        corner[i] = { kind: 'arc', a: T1, m: vsub(center, vscale(b, r)), b: T2 };
      } else corner[i] = { kind: 'line', a: T1, b: T2 };
    }
  }
  const edges = [];
  const line = (a, b) => {
    if (dist(a, b) < 1e-9) return;
    const k = Math.max(1, Math.floor(subdivisions) + 1);
    for (let j = 0; j < k; j++) edges.push(R.makeLine(lerp(a, b, j / k), lerp(a, b, (j + 1) / k)));
  };
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    const a = cutOut[i] ?? pts[i]; const b = cutIn[j] ?? pts[j];
    const bu = bulgeAt(i);
    if (Math.abs(bu) > 1e-12) edges.push(R.makeThreePointArc(pts[i], bulgeMid(pts[i], pts[j], bu), pts[j]));
    else line(a, b);
    const c = corner[j];
    if (c && (closed || j !== n - 1) && (closed || j !== 0)) {
      if (c.kind === 'arc') edges.push(R.makeThreePointArc(c.a, c.m, c.b)); else edges.push(R.makeLine(c.a, c.b));
    }
  }
  return edges;
}

/** A wire (or a face when `face` and closed) of edges; a single edge stays an edge when it is open. */
export function edgesShape(R, edges, { closed = false, face = false } = {}) {
  if (!edges.length) throw codeError('noShape');
  const wire = R.assembleWire(edges);
  if (closed && face) {
    try { return R.makeFace(wire); } catch { return wire; }
  }
  return wire;
}

/**
 * Fuses shapes of any kind (solids, faces, wires) with the general boolean, then merges faces lying on one
 * surface. The inputs are consumed.
 */
export function fuseShapes(R, list) {
  if (!list.length) throw codeError('noShape');
  const oc = R.getOC();
  let out = list[0];
  for (const s of list.slice(1)) {
    const op = new oc.BRepAlgoAPI_Fuse(out.wrapped, s.wrapped, new oc.Message_ProgressRange());
    const next = R.cast(op.Shape());
    op.delete();
    out = next;
  }
  try {
    const u = new oc.ShapeUpgrade_UnifySameDomain(out.wrapped, true, true, false);
    u.Build();
    out = R.cast(u.Shape());
    u.delete();
  } catch { /* keep the unrefined result */ }
  return out;
}

// ───────────────────────── edges of built shapes

/** A list of the edges of a shape (copies are not needed: nothing here consumes them). */
export function edgesOf(shape) {
  if (!shape) return [];
  const kind = shape.constructor?.name;
  if (kind === 'Edge') return [shape];
  try { return shape.edges ?? []; } catch { return []; }
}

/** Points along an edge (start to end, `n` pieces). */
export function sampleEdge(edge, n = 48) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push(vec(edge.pointAt(i / n)));
  return out;
}

/**
 * Points along a curved edge, finer where it bends: each piece is split until its middle lies within `tol` of
 * its chord (from 16 even pieces, at most 2^depth more).
 */
export function sampleEdgeAdaptive(edge, tol = 2e-4, depth = 10) {
  const at = (t) => vec(edge.pointAt(t));
  const out = [at(0)];
  const split = (t0, p0, t1, p1, d) => {
    const tm = (t0 + t1) / 2; const pm = at(tm);
    const chord = vsub(p1, p0); const l = vlen(chord);
    const off = l > 1e-15 ? vlen(vcross(vsub(pm, p0), chord)) / l : vlen(vsub(pm, p0));
    if (d < depth && off > tol) { split(t0, p0, tm, pm, d + 1); split(tm, pm, t1, p1, d + 1); } else out.push(p1);
  };
  const n = 16;
  let prev = out[0];
  for (let i = 1; i <= n; i++) { const p = at(i / n); split((i - 1) / n, prev, i / n, p, 0); prev = p; }
  return out;
}

/** How finely to sample an edge of a kind. */
export const samplesFor = (edge) => {
  const t = edge.geomType;
  if (t === 'LINE') return 1;
  if (t === 'CIRCLE' || t === 'ELLIPSE') return 64;
  return 96;
};

/**
 * What an edge is, for the 2D writers: { kind: 'line', a, b } · { kind: 'circle', center, r, normal, full, a, m, b }
 * · { kind: 'ellipse', center, major, ratio, normal, t0, t1, full } · { kind: 'curve', points }.
 */
export function classifyEdge(R, edge) {
  const type = edge.geomType;
  const a = vec(edge.pointAt(0)); const b = vec(edge.pointAt(1)); const m = vec(edge.pointAt(0.5));
  if (type === 'LINE') return { kind: 'line', a, b };
  if (type === 'CIRCLE') {
    const full = dist(a, b) < 1e-7;
    const q1 = vec(edge.pointAt(0.25)); const q3 = vec(edge.pointAt(0.75));
    const center = circumcenter(a, q1, q3) ?? circumcenter(a, m, b);
    if (center) {
      const r = dist(a, center);
      // The normal turns start → quarter counter-clockwise.
      const normal = vnorm(vcross(vsub(a, center), vsub(q1, center)));
      return { kind: 'circle', center, r, normal, full, a, m, b };
    }
  }
  if (type === 'ELLIPSE') {
    try {
      const oc = R.getOC();
      const ad = new oc.BRepAdaptor_Curve(edge.wrapped);
      const g = ad.Ellipse();
      const loc = g.Location(); const xd = g.XAxis().Direction(); const ax = g.Axis().Direction();
      const out = {
        kind: 'ellipse', center: [loc.X(), loc.Y(), loc.Z()], major: vscale([xd.X(), xd.Y(), xd.Z()], g.MajorRadius()), ratio: g.MinorRadius() / g.MajorRadius(),
        normal: [ax.X(), ax.Y(), ax.Z()], t0: ad.FirstParameter(), t1: ad.LastParameter(), full: dist(a, b) < 1e-7, reversed: false,
      };
      // A reversed edge runs the other way: the curve's parameters stay, only the drawn direction changes.
      ad.delete?.();
      return out;
    } catch { /* fall through to sampling */ }
  }
  return { kind: 'curve', points: sampleEdgeAdaptive(edge) };
}

/** Polylines (world points) of a shape's edges, for the 3D view and hatching. */
export function shapePolylines(shape) {
  return edgesOf(shape).map((e) => sampleEdge(e, samplesFor(e)));
}

/** Total length of a polyline. */
export const polylineLength = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]); return s; };

/** A point and tangent at arc length `s` along a polyline. */
export function alongPolyline(pts, s) {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = dist(pts[i - 1], pts[i]);
    if (acc + l >= s - 1e-12 || i === pts.length - 1) {
      const t = l > 0 ? Math.max(0, Math.min(1, (s - acc) / l)) : 0;
      return { point: lerp(pts[i - 1], pts[i], t), tangent: vnorm(vsub(pts[i], pts[i - 1])) };
    }
    acc += l;
  }
  return { point: pts[0], tangent: [1, 0, 0] };
}

/** Joins polylines whose ends meet into longer ones (reversing as needed). */
export function chainPolylines(list, tol = 1e-6) {
  const rest = list.map((p) => p.slice());
  const out = [];
  while (rest.length) {
    let cur = rest.shift();
    let grown = true;
    while (grown) {
      grown = false;
      for (let i = 0; i < rest.length; i++) {
        const p = rest[i]; const head = cur[0]; const tail = cur[cur.length - 1];
        if (dist(tail, p[0]) < tol) cur = cur.concat(p.slice(1));
        else if (dist(tail, p[p.length - 1]) < tol) cur = cur.concat(p.slice(0, -1).reverse());
        else if (dist(head, p[p.length - 1]) < tol) cur = p.slice(0, -1).concat(cur);
        else if (dist(head, p[0]) < tol) cur = p.slice(1).reverse().concat(cur);
        else continue;
        rest.splice(i, 1); grown = true; break;
      }
    }
    out.push(cur);
  }
  return out;
}

// ───────────────────────── frames and working plane

export const WORKING_PLANES = {
  XY: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] },
  XZ: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, -1, 0] },
  YZ: { origin: [0, 0, 0], xDir: [0, 1, 0], normal: [1, 0, 0] },
};

/** The document's working plane (XY when none is set). */
export function workingPlane(doc) {
  const wp = doc?.meta?.workingPlane;
  if (wp?.normal) return { origin: p3(wp.origin), xDir: p3(wp.xDir ?? [1, 0, 0]), normal: p3(wp.normal) };
  return { ...WORKING_PLANES.XY };
}

/** The placement of new 2D objects: on the working plane. */
export const workingPlacement = (doc) => placementFromFrame(workingPlane(doc));

/** A placement's frame, plus helpers to go between world and local coordinates. */
export function localFrame(placement) {
  const p = normalizePlacement(placement);
  const inv = inverse(p);
  return { ...frameOf(p), toWorld: (q) => applyPoint(p, q), toLocal: (q) => applyPoint(inv, q) };
}

/** A best-fit plane of points: { origin, normal } (Newell's method; Z when they are in a line). */
export function planeOfPoints(pts) {
  let n = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]; const b = pts[(i + 1) % pts.length];
    n = vadd(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]);
  }
  if (vlen(n) < 1e-12) {
    // Points in a line (or two): any plane through them; prefer one holding Z up.
    const d = pts.length > 1 ? vnorm(vsub(pts[pts.length - 1], pts[0])) : [1, 0, 0];
    n = Math.abs(d[2]) > 0.9 ? vcross(d, [1, 0, 0]) : vcross(d, vcross([0, 0, 1], d));
    if (vlen(n) < 1e-12) n = [0, 0, 1];
  }
  const c = vscale(pts.reduce((s, p) => vadd(s, p), [0, 0, 0]), 1 / Math.max(1, pts.length));
  return { origin: c, normal: vnorm(n) };
}

export { vadd, vsub, vscale, vdot, vcross, vlen, vnorm };
