// Triangles of a trimmed surface (a face of a boundary representation). The boundary loops come as 3D
// points sampled once per edge — two faces sharing an edge get the same points, so the solid stays closed.
// Each loop is carried into the surface's parameter plane (u, v): periodic parameters unwrapped, seams
// (an edge used twice by one face) opened to the next period, singular points (poles, apexes) spread along
// their line, and loops that run once around a periodic direction joined into a band. The polygon with its
// holes is cut into triangles (earcut), then interior edges are split where the surface bows away from the
// chord (sag) and flipped toward Delaunay triangles, so curved faces follow their surface.
import { ShapeUtils, Vector2 } from 'three';
import { curvePeriod, curveRange, dist, evalCurve, evalSurface, invertSurface, metricScale, singularAt, surfaceDomain, surfacePeriods } from './geom.js';

const TAU = 2 * Math.PI;

/** Parameters along a curve from t0 to t1: circles in equal steps of at most maxAngle, others where the chord sags more than tol. */
export function sampleCurve(c, t0, t1, tol, maxAngle) {
  if (c.type === 'line') return [t0, t1];
  if (c.type === 'polyline') {
    const out = [t0];
    const step = t1 > t0 ? 1 : -1;
    for (let k = step > 0 ? Math.floor(t0) + 1 : Math.ceil(t0) - 1; step > 0 ? k < t1 : k > t1; k += step) out.push(k);
    out.push(t1);
    return out;
  }
  if (c.type === 'circle' || c.type === 'ellipse') {
    const r = c.type === 'circle' ? c.r : Math.max(c.r1, c.r2);
    const bySag = r > tol ? 2 * Math.acos(Math.max(-1, 1 - tol / r)) : TAU;
    const n = Math.max(1, Math.ceil(Math.abs(t1 - t0) / Math.min(maxAngle, bySag)));
    return Array.from({ length: n + 1 }, (_, k) => t0 + ((t1 - t0) * k) / n);
  }
  // B-splines: start from the knot spans, split where the chord sags or turns.
  const knots = c.knots ? [...new Set(c.knots)].filter((k) => k > Math.min(t0, t1) && k < Math.max(t0, t1)) : [];
  const base = [t0, ...(t1 > t0 ? knots : knots.reverse()), t1];
  const out = [t0];
  const rec = (a, b, pa, pb, depth) => {
    const m = (a + b) / 2;
    const pm = evalCurve(c, m);
    const q1 = evalCurve(c, a + (b - a) * 0.25); const q3 = evalCurve(c, a + (b - a) * 0.75);
    const mid = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2];
    const lin = (s) => [pa[0] + (pb[0] - pa[0]) * s, pa[1] + (pb[1] - pa[1]) * s, pa[2] + (pb[2] - pa[2]) * s];
    const sag = Math.max(dist(pm, mid), dist(q1, lin(0.25)), dist(q3, lin(0.75)));
    const turn = angleBetween(sub3(pm, pa), sub3(pb, pm));
    if (depth < 14 && (sag > tol || turn > maxAngle)) { rec(a, m, pa, pm, depth + 1); rec(m, b, pm, pb, depth + 1); } else out.push(b);
  };
  for (let k = 0; k + 1 < base.length; k++) {
    // Each span at least in four pieces (a span can bend both ways).
    for (let j = 0; j < 4; j++) {
      const a = base[k] + ((base[k + 1] - base[k]) * j) / 4; const b = base[k] + ((base[k + 1] - base[k]) * (j + 1)) / 4;
      rec(a, b, evalCurve(c, a), evalCurve(c, b), 0);
    }
  }
  return out;
}
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
function angleBetween(a, b) { const la = Math.hypot(...a); const lb = Math.hypot(...b); if (!la || !lb) return 0; return Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb)))); }

/** The parameters of an edge between two vertex points along its curve (sense: along the curve or against it). */
export function edgeParams(c, pa, pb, sense, invert) {
  let t0 = invert(c, pa); let t1 = invert(c, pb);
  const period = curvePeriod(c);
  if (period) {
    const closed = dist(pa, pb) < 1e-9 * (1 + Math.hypot(...pa));
    if (sense) { while (t1 <= t0 + (closed ? 1e-9 : -1e-12)) t1 += period; if (t1 - t0 > period + 1e-9) t1 -= period; if (closed && t1 - t0 < 1e-9) t1 = t0 + period; } else { while (t1 >= t0 - (closed ? 1e-9 : -1e-12)) t1 -= period; if (t0 - t1 > period + 1e-9) t1 += period; if (closed && t0 - t1 < 1e-9) t1 = t0 - period; }
  } else {
    const [r0, r1] = curveRange(c);
    // A closed B-spline whose two vertices are the same point: the whole curve.
    if (Math.abs(t1 - t0) < 1e-12 * (1 + Math.abs(r1 - r0)) && dist(pa, pb) < 1e-9 * (1 + Math.hypot(...pa)) && dist(evalCurve(c, r0), evalCurve(c, r1)) < 1e-6 * (1 + Math.hypot(...pa))) { t0 = sense ? r0 : r1; t1 = sense ? r1 : r0; }
  }
  return [t0, t1];
}

/**
 * Triangles of one face.
 * face: { surface, sense (face normal along σu × σv), loops: [{ segs: [{ edge, points: [[x,y,z]…] }], vertex?: [x,y,z] }] }
 * opts: { tol (sag), maxLen }. Returns { positions: number[] (xyz per corner, 3 corners a triangle) } or null.
 */
export function tessellateFace(face, opts) {
  const S = face.surface;
  const [pu, pv] = surfacePeriods(S);
  const singTol = Math.max(opts.tol * 1e-3, 1e-9);
  const [su, sv] = metricScale(S);
  const verts = []; // { u, v, p }
  const vid = (u, v, p) => { verts.push({ u, v, p }); return verts.length - 1; };
  const uses = new Map(); // edge → loops using it (seams)
  for (const loop of face.loops) for (const s of loop.segs ?? []) uses.set(s.edge, (uses.get(s.edge) ?? 0) + 1);

  const rings = []; // closed loops in uv: [{ idx: [vertex ids], band: 0 | ±1 }]
  const poleVertices = face.loops.filter((l) => l.vertex).map((l) => l.vertex);
  for (const loop of face.loops) {
    if (!loop.segs?.length) continue;
    // 3D points in order (the joints once).
    const pts = [];
    loop.segs.forEach((s, si) => {
      s.points.forEach((p, k) => { if (k === 0 && pts.length && dist(pts.at(-1).p, p) < 1e-12) return; pts.push({ p, edge: s.edge, seg: si }); });
    });
    if (pts.length < 2) continue;
    for (const q of pts) { const [u, v] = invertSurface(S, q.p); q.u = u; q.v = v; q.sing = singularAt(S, u, v, singTol); }
    // Unwrap the periodic parameters along the loop.
    const unwrap = (key, period) => {
      if (!period) return;
      let prev = null;
      for (const q of pts) {
        if (q.sing && key === 'u') continue;
        if (prev !== null) q[key] = prev + wrapPi(q[key] - prev, period);
        prev = q[key];
      }
      // A seam (an edge the face uses twice, constant in this parameter): its second pass lies one period
      // away from its first — shift that pass and the rest of the loop when unwrapping left them together.
      const runs = new Map();
      pts.forEach((q, k) => { if (!runs.has(q.seg)) runs.set(q.seg, { edge: q.edge, from: k, to: k }); runs.get(q.seg).to = k; });
      const seen = new Map();
      for (const r of [...runs.values()].sort((x, y) => x.from - y.from)) {
        const vals = pts.slice(r.from, r.to + 1).filter((q) => !(q.sing && key === 'u')).map((q) => q[key]);
        if (!vals.length) continue;
        const mean = vals.reduce((x, y) => x + y, 0) / vals.length;
        const constant = Math.max(...vals) - Math.min(...vals) < period * 0.01;
        const before = seen.get(r.edge);
        if (before && constant && before.constant && Math.abs(mean - before.mean) < period / 2) {
          // The direction that brings the loop back to its start.
          const live = pts.filter((q) => !(q.sing && key === 'u'));
          const start = live[0][key]; const end = live.at(-1)[key];
          const d = Math.abs(end - period - start) < Math.abs(end + period - start) ? -period : period;
          for (let k = r.from; k < pts.length; k++) if (!(pts[k].sing && key === 'u')) pts[k][key] += d;
        }
        if (!before) seen.set(r.edge, { mean, constant });
      }
    };
    unwrap('u', pu);
    unwrap('v', pv);
    // Singular points: their u from the neighbours (two points when the neighbours differ).
    const flat = [];
    for (let k = 0; k < pts.length; k++) {
      const q = pts[k];
      if (!q.sing) { flat.push(q); continue; }
      const before = findNeighbour(pts, k, -1); const after = findNeighbour(pts, k, 1);
      const ub = before?.u ?? after?.u ?? 0; const ua = after?.u ?? ub;
      // Along the singular line in steps like the boundary's (so the edges to it follow the surface's lines).
      const n = Math.max(1, Math.ceil(Math.abs(ua - ub) / (opts.maxAngle ?? 0.13)));
      flat.push({ ...q, u: ub });
      if (Math.abs(ua - ub) > 1e-9) for (let j = 1; j <= n; j++) flat.push({ ...q, u: ub + ((ua - ub) * j) / n });
    }
    // Closure: the last point is the first again.
    const first = flat[0]; const last = flat.at(-1);
    let band = 0;
    if (flat.length > 1 && dist(first.p, last.p) < 1e-9 * (1 + Math.hypot(...first.p))) {
      const du = last.u - first.u;
      if (pu && Math.abs(Math.abs(du) - pu) < pu * 0.25 && !first.sing) band = Math.sign(du);
      // The same point at another u closes the loop along a singular line (a pole or an apex): keep it.
      else if (!(first.sing && Math.abs(du) > 1e-9)) flat.pop();
      else {
        // Closing along the singular line: its points in between (back toward the first).
        const n = Math.max(1, Math.ceil(Math.abs(du) / (opts.maxAngle ?? 0.13)));
        for (let j = 1; j < n; j++) flat.push({ ...last, u: last.u - (du * j) / n });
      }
    }
    const idx = flat.map((q) => vid(q.u, q.v, q.p));
    rings.push({ idx, band });
  }
  if (!rings.length) {
    // A closed surface without edges (a whole sphere or torus): its parameter box, the seam's two sides
    // with the same points, a pole row as one point.
    const box = S.type === 'sphere' ? [[0, TAU], [-Math.PI / 2, Math.PI / 2]] : S.type === 'torus' ? [[0, TAU], [0, TAU]] : null;
    if (!box) return null;
    const step = opts.maxAngle ?? 0.13;
    const nu = Math.max(8, Math.ceil(TAU / step)); const nv = Math.max(4, Math.ceil((box[1][1] - box[1][0]) / step));
    const left = []; // u = u0 side, bottom to top
    for (let j = 0; j <= nv; j++) left.push(evalSurface(S, box[0][0], box[1][0] + ((box[1][1] - box[1][0]) * j) / nv));
    const bottom = []; const top = [];
    for (let i = 0; i <= nu; i++) { const u = box[0][0] + ((box[0][1] - box[0][0]) * i) / nu; bottom.push(i === 0 || i === nu ? left[0] : S.type === 'sphere' ? left[0] : evalSurface(S, u, box[1][0])); top.push(i === 0 || i === nu ? left[nv] : S.type === 'sphere' ? left[nv] : evalSurface(S, u, box[1][1])); }
    // Torus: the v seam's two sides share points too.
    if (S.type === 'torus') for (let i = 0; i <= nu; i++) top[i] = bottom[i];
    const idx = [];
    for (let i = 0; i < nu; i++) idx.push(vid(box[0][0] + ((box[0][1] - box[0][0]) * i) / nu, box[1][0], bottom[i]));
    for (let j = 0; j < nv; j++) idx.push(vid(box[0][1], box[1][0] + ((box[1][1] - box[1][0]) * j) / nv, left[j]));
    for (let i = nu; i > 0; i--) idx.push(vid(box[0][0] + ((box[0][1] - box[0][0]) * i) / nu, box[1][1], top[i]));
    for (let j = nv; j > 0; j--) idx.push(vid(box[0][0], box[1][0] + ((box[1][1] - box[1][0]) * j) / nv, left[j]));
    rings.push({ idx, band: 0 });
  }

  // Bands: loops running once around u (no seam edge) joined into one polygon.
  const bands = rings.filter((r) => r.band);
  let outer;
  const holes = [];
  if (bands.length >= 2) {
    const [A, B] = bands.slice(0, 2);
    outer = { idx: joinBands(A, B, verts, pu) };
    for (const r of rings) if (!r.band) holes.push(r);
  } else if (bands.length === 1) {
    const A = bands[0];
    const vc = closingV(S, A, verts, face.sense, poleVertices);
    if (vc === null) return null;
    const a = A.idx;
    const u0 = verts[a[0]].u; const u1 = verts[a.at(-1)].u;
    const p0 = evalSurface(S, u0, vc);
    outer = { idx: [...a, vid(u1, vc, evalSurface(S, u1, vc)), vid(u0, vc, p0)] };
    for (const r of rings) if (!r.band) holes.push(r);
  } else {
    // The loop with the largest area is the outer one.
    let best = -1; let bi = 0;
    rings.forEach((r, i) => { const a = Math.abs(area(r.idx, verts, su, sv)); if (a > best) { best = a; bi = i; } });
    outer = rings[bi];
    rings.forEach((r, i) => { if (i !== bi) holes.push(r); });
  }
  // Holes into the outer's period window.
  if (pu || pv) {
    const ou = outer.idx.map((i) => verts[i].u); const ov = outer.idx.map((i) => verts[i].v);
    for (const h of holes) {
      for (const [key, period, range] of [['u', pu, [Math.min(...ou), Math.max(...ou)]], ['v', pv, [Math.min(...ov), Math.max(...ov)]]]) {
        if (!period) continue;
        const c = h.idx.reduce((s, i) => s + verts[i][key], 0) / h.idx.length;
        const mid = (range[0] + range[1]) / 2;
        const k = Math.round((mid - c) / period);
        if (k) {
          // New vertices (a hole point may be an outer point too).
          h.idx = h.idx.map((i) => vid(key === 'u' ? verts[i].u + k * period : verts[i].u, key === 'v' ? verts[i].v + k * period : verts[i].v, verts[i].p));
        }
      }
    }
  }
  // Rounding noise off the parameters (points on one parameter line exactly in line: no sliver ears).
  {
    let span = 0;
    for (const i of outer.idx) span = Math.max(span, Math.abs(verts[i].u * su), Math.abs(verts[i].v * sv));
    const q = Math.max(span, 1e-9) * 1e-10;
    for (const v of verts) { v.u = Math.round((v.u * su) / q) * q / su; v.v = Math.round((v.v * sv) / q) * q / sv; }
  }
  // Earcut in the scaled parameter plane.
  const v2 = (i) => { const w = new Vector2(verts[i].u * su, verts[i].v * sv); w.k = i; return w; };
  const contour = outer.idx.map(v2);
  const holeList = holes.filter((h) => h.idx.length >= 3).map((h) => h.idx.map(v2));
  if (contour.length < 3) return null;
  let faces;
  try { faces = ShapeUtils.triangulateShape(contour, holeList); } catch { return null; }
  const all = contour.concat(...holeList);
  let tris = faces.map((f) => [all[f[0]].k, all[f[1]].k, all[f[2]].k]);
  // Counter-clockwise in (u, v).
  tris = tris.map((t) => (orient(t, verts, su, sv) < 0 ? [t[0], t[2], t[1]] : t)).filter((t) => Math.abs(orient(t, verts, su, sv)) > 0);
  // Boundary edges stay as sampled (the neighbour face has the same points).
  const boundary = new Set();
  for (const r of [outer, ...holes]) for (let k = 0; k < r.idx.length; k++) boundary.add(ekey(r.idx[k], r.idx[(k + 1) % r.idx.length]));
  const P = (i) => verts[i].p ?? (verts[i].p = evalSurface(S, verts[i].u, verts[i].v));
  if (S.type !== 'plane') tris = refine(tris, verts, boundary, P, S, su, sv, opts);
  const positions = [];
  for (const t of tris) {
    const [a, b, c] = face.sense ? t : [t[0], t[2], t[1]];
    const pa = P(a); const pb = P(b); const pc = P(c);
    // Triangles along a pole or apex line have no area.
    if ((pa[0] === pb[0] && pa[1] === pb[1] && pa[2] === pb[2]) || (pb[0] === pc[0] && pb[1] === pc[1] && pb[2] === pc[2]) || (pa[0] === pc[0] && pa[1] === pc[1] && pa[2] === pc[2])) continue;
    positions.push(...pa, ...pb, ...pc);
  }
  return { positions };
}

const wrapPi = (d, period) => d - period * Math.round(d / period);
const ekey = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);

function findNeighbour(pts, k, step) {
  for (let j = k + step; j >= 0 && j < pts.length; j += step) if (!pts[j].sing) return pts[j];
  return null;
}

function area(idx, verts, su, sv) {
  let a = 0;
  for (let k = 0; k < idx.length; k++) { const p = verts[idx[k]]; const q = verts[idx[(k + 1) % idx.length]]; a += (p.u * su) * (q.v * sv) - (q.u * su) * (p.v * sv); }
  return a / 2;
}
function orient(t, verts, su, sv) {
  const a = verts[t[0]]; const b = verts[t[1]]; const c = verts[t[2]];
  return ((b.u - a.u) * su) * ((c.v - a.v) * sv) - ((c.u - a.u) * su) * ((b.v - a.v) * sv);
}

/** Two loops around the period joined by a seam: A forward, B backward, both starting at the same u. */
function joinBands(A, B, verts, period) {
  const a = A.band > 0 ? A.idx : [...A.idx].reverse();
  let b = B.band < 0 ? B.idx : [...B.idx].reverse();
  // a runs u0 → u0 + period; b must run u0 + period → u0: start b at its point nearest u0 (mod period).
  const u0 = verts[a[0]].u;
  const open = b.slice(0, -1); // b's last point repeats its first
  let k0 = 0; let bestD = Infinity;
  open.forEach((i, k) => { const d = Math.abs(wrapPi(verts[i].u - u0, period)); if (d < bestD) { bestD = d; k0 = k; } });
  const rot = [...open.slice(k0), ...open.slice(0, k0)];
  const out = [...a];
  // b from u0 + period down to u0: unwrap continuously from the start.
  let prev = u0 + period + wrapPi(verts[rot[0]].u - u0, period);
  const fresh = [];
  for (const i of [...rot, rot[0]]) {
    const u = prev + wrapPi(verts[i].u - prev, period);
    verts.push({ u, v: verts[i].v, p: verts[i].p });
    fresh.push(verts.length - 1);
    prev = u;
  }
  return [...out, ...fresh];
}

/** The v where a face bounded by one band closes: a pole / apex, or the end of the parameter range on the face's side. */
function closingV(S, A, verts, sense, poles) {
  const vs = A.idx.map((i) => verts[i].v);
  const vm = vs.reduce((s, v) => s + v, 0) / vs.length;
  if (poles.length) { const [, v] = invertSurface(S, poles[0]); return v; }
  // The face lies left of its outer loop (seen along the face normal): left of +u travel is +v.
  const up = (A.band > 0) === Boolean(sense);
  switch (S.type) {
    case 'sphere': return up ? Math.PI / 2 : -Math.PI / 2;
    case 'cone': { const apex = -S.r / Math.tan(S.a); return (apex > vm) === up ? apex : null; }
    case 'revolution': case 'bspline': case 'extrusion': { const [, [v0, v1]] = surfaceDomain(S); return up ? v1 : v0; }
    default: return null;
  }
}

/**
 * Interior edges split until the triangles follow the surface (the sag at their centre and edge middles within
 * tol, no edge longer than maxLen): the longest interior edge of a bad triangle in two. Between passes the
 * edges are flipped toward Delaunay triangles measured in 3D (opposite angles), which on curved and ruled
 * surfaces keeps the edges along the directions that do not sag.
 */
function refine(tris, verts, boundary, P, S, su, sv, opts) {
  const T = tris.map((t) => [...t]);
  const edges = new Map();
  const addE = (a, b, t) => { const k = ekey(a, b); let l = edges.get(k); if (!l) edges.set(k, (l = [])); l.push(t); };
  const delE = (a, b, t) => { const k = ekey(a, b); const l = edges.get(k); if (!l) return; const i = l.indexOf(t); if (i >= 0) l.splice(i, 1); if (!l.length) edges.delete(k); };
  const link = (t) => { for (let m = 0; m < 3; m++) addE(T[t][m], T[t][(m + 1) % 3], t); };
  const unlink = (t) => { for (let m = 0; m < 3; m++) delE(T[t][m], T[t][(m + 1) % 3], t); };
  T.forEach((t, i) => link(i));
  const maxVerts = verts.length + (opts.maxFaceVerts ?? 40000);
  const angleAt = (c, a, b) => { const pc = P(c); const u = sub3(P(a), pc); const w = sub3(P(b), pc); return angleBetween(u, w); };
  const third = (t, a, b) => T[t].find((x) => x !== a && x !== b);
  // How far a point of a chord or triangle is from the surface (the nearest surface point: poles and
  // apexes, whose u means nothing, are measured right).
  const off = (q) => { const [u, v] = invertSurface(S, q); return dist(evalSurface(S, u, v), q); };
  const midSag = new Map();
  const sagOf = (a, b) => {
    const k = ekey(a, b);
    let s = midSag.get(k);
    if (s === undefined) {
      const pa = P(a); const pb = P(b);
      s = off([(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2]);
      midSag.set(k, s);
    }
    return s;
  };
  const flipPass = () => {
    let flips = 0;
    for (const [k, l] of [...edges]) {
      if (l.length !== 2 || boundary.has(k)) continue;
      const [a, b] = k.split(',').map(Number);
      const [t1, t2] = l;
      const c = third(t1, a, b); const d = third(t2, a, b);
      if (c === undefined || d === undefined || c === d) continue;
      // The diagonal that bows less wins; between two that both follow the surface, the Delaunay one.
      const o1 = Math.abs(orient(T[t1], verts, su, sv)); const o2 = Math.abs(orient(T[t2], verts, su, sv));
      // A triangle with no area in (u, v) (three points of a seam in a line) always goes.
      const sliver = Math.min(o1, o2) <= Math.max(o1, o2) * 1e-9;
      const now = sagOf(a, b); const then = sagOf(c, d);
      const better = sliver || then < now - 0.1 * opts.tol;
      if (!better && !(now <= opts.tol && then <= opts.tol && angleAt(c, a, b) + angleAt(d, a, b) > Math.PI * (1 + 1e-9))) continue;
      // (x, y, c) counter-clockwise in (u, v) — read from the triangle with area (a sliver along a seam has none).
      const flat1 = o1 < o2 * 1e-9;
      const o = flat1 ? !orientIdx(T[t2], a, b) : orientIdx(T[t1], a, b);
      const [x, y] = o ? [a, b] : [b, a];
      const n1 = [c, d, y]; const n2 = [d, c, x];
      if (orient(n1, verts, su, sv) <= 0 || orient(n2, verts, su, sv) <= 0) continue;
      if (edges.has(ekey(c, d))) continue;
      unlink(t1); unlink(t2);
      T[t1] = n1; T[t2] = n2;
      link(t1); link(t2);
      flips++;
    }
    return flips;
  };
  const split = (k) => {
    const [a, b] = k.split(',').map(Number);
    const A = verts[a]; const B = verts[b];
    const um = (A.u + B.u) / 2; const vm = (A.v + B.v) / 2;
    verts.push({ u: um, v: vm, p: evalSurface(S, um, vm) });
    const m = verts.length - 1;
    for (const t of [...edges.get(k)]) {
      const tri = T[t];
      const j = [0, 1, 2].find((q) => ekey(tri[q], tri[(q + 1) % 3]) === k);
      const p = tri[j]; const q = tri[(j + 1) % 3]; const r = tri[(j + 2) % 3];
      unlink(t);
      T[t] = [p, m, r];
      T.push([m, q, r]);
      link(t); link(T.length - 1);
    }
  };
  const splitPass = () => {
    let splits = 0;
    const n = T.length;
    for (let t = 0; t < n; t++) {
      if (verts.length > maxVerts) break;
      const [a, b, c] = T[t];
      const pa = P(a); const pb = P(b); const pc = P(c);
      const cu = (verts[a].u + verts[b].u + verts[c].u) / 3; const cv = (verts[a].v + verts[b].v + verts[c].v) / 3;
      // Lengths in the scaled parameter plane (an edge across a whole period is short in 3D but long here).
      const plen = (x, y) => Math.hypot((verts[x].u - verts[y].u) * su, (verts[x].v - verts[y].v) * sv);
      const sides = [[a, b], [b, c], [c, a]].map(([x, y]) => ({ k: ekey(x, y), len: plen(x, y), len3: dist(P(x), P(y)), inner: !boundary.has(ekey(x, y)), x, y }));
      const inner = sides.filter((e) => e.inner).sort((x, y) => y.len - x.len);
      if (!inner.length) continue;
      // The centre may sit off the surface by the boundary chords' own sag (up to tol): allow twice tol there.
      const centre = off([(pa[0] + pb[0] + pc[0]) / 3, (pa[1] + pb[1] + pc[1]) / 3, (pa[2] + pb[2] + pc[2]) / 3]);
      let sag = 0;
      for (const e of inner) sag = Math.max(sag, sagOf(e.x, e.y));
      if (sag <= opts.tol && centre <= 2 * opts.tol && Math.max(...inner.map((e) => e.len3)) <= opts.maxLen) continue;
      if (inner[0].len < 2 * opts.tol || !edges.has(inner[0].k)) continue;
      split(inner[0].k);
      splits++;
    }
    return splits;
  };
  for (let round = 0; round < 60; round++) {
    for (let f = 0; f < 6 && flipPass(); f++);
    if (!splitPass()) break;
  }
  for (let f = 0; f < 6 && flipPass(); f++);
  return T;
}

function orientIdx(t, a, b) {
  for (let k = 0; k < 3; k++) if (t[k] === a && t[(k + 1) % 3] === b) return true;
  return false;
}
