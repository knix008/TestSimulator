// Result post-processing on a tetrahedral volume (no kernel, no DOM): cut planes, clips by a plane or a scalar,
// iso-surfaces (marching tetrahedra), values along a line, probes, warping by a vector field, arrow glyphs, a field
// calculator, extremes, and a line chart as SVG.
//
// Volume: { nodes: Float64Array (3 per node), tets: Int32Array (4 linear corners per element) }. Fields are nodal:
// `values` with d numbers per node (a T10 model's mid-edge nodes may be present: they are simply not used).
// Surface (for clips): { nodes, tris } and how its nodes map to the field: `values` (its own, d per surface node),
// or `ids` (surface node → volume node), else its node indices are the volume's.
//
// Results without a volume (beams, shells, 2D faces, imported surfaces) are post-processed on their display mesh
// { nodes, tris, lines (node pairs) }: iso-curves and cuts of the triangles (marching triangles), crossings and clips
// of the line elements, and probes / line samples on the nearest triangle or line within a tolerance.

// ───────────────────────── small vector helpers

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

/** A growing mesh: vertices (3), carried values (d) and triangles. */
function builder(d) {
  const V = [], C = [], T = [];
  return {
    V, C, T, d,
    vertex(p, c) { const i = V.length / 3; V.push(p[0], p[1], p[2]); if (d) for (let k = 0; k < d; k++) C.push(c ? c[k] : 0); return i; },
    done() {
      const vertices = Float64Array.from(V), triangles = Uint32Array.from(T);
      let area = 0;
      for (let t = 0; t < triangles.length; t += 3) {
        const a = 3 * triangles[t], b = 3 * triangles[t + 1], c = 3 * triangles[t + 2];
        const u = [vertices[b] - vertices[a], vertices[b + 1] - vertices[a + 1], vertices[b + 2] - vertices[a + 2]];
        const w = [vertices[c] - vertices[a], vertices[c + 1] - vertices[a + 1], vertices[c + 2] - vertices[a + 2]];
        area += Math.hypot(...cross(u, w)) / 2;
      }
      return { vertices, triangles, values: Float64Array.from(C), area };
    },
  };
}

const nodeOf = (X, n) => [X[3 * n], X[3 * n + 1], X[3 * n + 2]];
const valueOf = (F, d, n) => { const out = new Array(d); for (let k = 0; k < d; k++) out[k] = F[d * n + k]; return out; };
const lerp = (a, b, t) => a.map((x, k) => x + t * (b[k] - x));

// ───────────────────────── marching tetrahedra

const TET_EDGE_PAIRS = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];

/**
 * The surface s = 0 inside a volume (s per node), carrying `carry` (d per node). Triangles face increasing s.
 * Vertices are shared along edges (and at nodes lying on the surface).
 */
function march(vol, s, carry, d) {
  const X = vol.nodes, tets = vol.tets, ne = Math.floor(tets.length / 4);
  const out = builder(carry ? d : 0);
  // Edge keys as numbers (a · n + b): large models make string keys the slow part.
  const cache = new Map(), nnK = X.length / 3 + 1;
  const at = (a, b) => {
    // a negative, b non-negative.
    const t = s[a] / (s[a] - s[b]);
    if (t >= 1 - 1e-12) {
      const key = -1 - b;
      let i = cache.get(key);
      if (i === undefined) { i = out.vertex(nodeOf(X, b), carry ? valueOf(carry, d, b) : null); cache.set(key, i); }
      return i;
    }
    const key = a < b ? a * nnK + b : b * nnK + a;
    let i = cache.get(key);
    if (i === undefined) { i = out.vertex(lerp(nodeOf(X, a), nodeOf(X, b), t), carry ? lerp(valueOf(carry, d, a), valueOf(carry, d, b), t) : null); cache.set(key, i); }
    return i;
  };
  const tri = (i, j, k, dir) => {
    const V = out.V;
    const p = [V[3 * i], V[3 * i + 1], V[3 * i + 2]], q = [V[3 * j], V[3 * j + 1], V[3 * j + 2]], r = [V[3 * k], V[3 * k + 1], V[3 * k + 2]];
    const n = cross([q[0] - p[0], q[1] - p[1], q[2] - p[2]], [r[0] - p[0], r[1] - p[1], r[2] - p[2]]);
    if (i === j || j === k || i === k) return;
    if (dot(n, dir) < 0) out.T.push(i, k, j); else out.T.push(i, j, k);
  };
  const c = [0, 0, 0, 0];
  for (let e = 0; e < ne; e++) {
    for (let k = 0; k < 4; k++) c[k] = tets[4 * e + k];
    const neg = [], pos = [];
    for (let k = 0; k < 4; k++) (s[c[k]] < 0 ? neg : pos).push(c[k]);
    if (!neg.length || !pos.length) continue;
    // Direction of increasing s: from the negative corners' centre to the positive ones'.
    const cn = [0, 0, 0], cp = [0, 0, 0];
    for (const n of neg) for (let k = 0; k < 3; k++) cn[k] += X[3 * n + k] / neg.length;
    for (const n of pos) for (let k = 0; k < 3; k++) cp[k] += X[3 * n + k] / pos.length;
    const dir = [cp[0] - cn[0], cp[1] - cn[1], cp[2] - cn[2]];
    if (neg.length === 1) tri(at(neg[0], pos[0]), at(neg[0], pos[1]), at(neg[0], pos[2]), dir);
    else if (neg.length === 3) tri(at(neg[0], pos[0]), at(neg[1], pos[0]), at(neg[2], pos[0]), dir);
    else {
      // A quad: a0b0, a0b1, a1b1, a1b0 (a around b around).
      const [a0, a1] = neg, [b0, b1] = pos;
      const q0 = at(a0, b0), q1 = at(a0, b1), q2 = at(a1, b1), q3 = at(a1, b0);
      tri(q0, q1, q2, dir); tri(q0, q2, q3, dir);
    }
  }
  return out.done();
}

/** The section of a volume by the plane through `point` with `normal`, values carried (d per node). */
export function cutPlane(vol, point, normal, values = null, d = 1) {
  const n = unit(normal), nn = vol.nodes.length / 3, s = new Float64Array(nn);
  for (let i = 0; i < nn; i++) s[i] = (vol.nodes[3 * i] - point[0]) * n[0] + (vol.nodes[3 * i + 1] - point[1]) * n[1] + (vol.nodes[3 * i + 2] - point[2]) * n[2];
  return march(vol, s, values, d);
}

/** The iso-surface value = level of a nodal scalar, carrying `carry` (d per node; the scalar itself by default). */
export function isoSurface(vol, values, level, carry = null, d = 1) {
  const nn = vol.nodes.length / 3, s = new Float64Array(nn);
  for (let i = 0; i < nn; i++) s[i] = values[i] - level;
  return march(vol, s, carry ?? values, carry ? d : 1);
}

/** Iso-surfaces at several levels. */
export function contours(vol, values, levels) {
  return levels.map((l) => ({ level: l, ...isoSurface(vol, values, l) }));
}

/** Evenly spaced levels strictly inside a field's range. */
export function contourLevels(values, count = 8) {
  let lo = Infinity, hi = -Infinity;
  for (const v of values) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (!(hi > lo)) return [];
  return Array.from({ length: count }, (_, i) => lo + ((hi - lo) * (i + 1)) / (count + 1));
}

// ───────────────────────── clips

/** The surface's field at its nodes (d each) or null. */
function surfaceValues(surface, values, d) {
  if (surface.values) return surface.values;
  if (!values) return null;
  if (surface.ids) { const out = new Float64Array(d * surface.ids.length); surface.ids.forEach((v, i) => { for (let k = 0; k < d; k++) out[d * i + k] = values[d * v + k]; }); return out; }
  return values;
}

/** Keeps the parts of the surface's triangles where t ≥ 0 (t per surface node), appending to `out`. */
function clipSurface(out, surface, t, F, d) {
  const X = surface.nodes, T = surface.tris;
  const vtx = (n) => ({ p: nodeOf(X, n), c: F ? valueOf(F, d, n) : null, t: t[n] });
  for (let k = 0; k + 2 < T.length; k += 3) {
    const poly = [vtx(T[k]), vtx(T[k + 1]), vtx(T[k + 2])];
    if (poly.every((v) => v.t >= 0)) { const ids = poly.map((v) => out.vertex(v.p, v.c)); out.T.push(...ids); continue; }
    if (poly.every((v) => v.t < 0)) continue;
    const kept = [];
    for (let i = 0; i < 3; i++) {
      const a = poly[i], b = poly[(i + 1) % 3];
      if (a.t >= 0) kept.push(a);
      if ((a.t >= 0) !== (b.t >= 0)) {
        const f = a.t / (a.t - b.t);
        kept.push({ p: lerp(a.p, b.p, f), c: a.c ? lerp(a.c, b.c, f) : null, t: 0 });
      }
    }
    if (kept.length < 3) continue;
    const ids = kept.map((v) => out.vertex(v.p, v.c));
    for (let i = 1; i + 1 < ids.length; i++) out.T.push(ids[0], ids[i], ids[i + 1]);
  }
}

/** Appends a capping surface (from march) to `out`, flipped when asked. */
function appendCap(out, cap, d, flip) {
  const base = out.V.length / 3;
  for (let i = 0; i < cap.vertices.length / 3; i++) out.vertex(nodeOf(cap.vertices, i), d ? valueOf(cap.values, d, i) : null);
  for (let k = 0; k < cap.triangles.length; k += 3) {
    if (flip) out.T.push(base + cap.triangles[k], base + cap.triangles[k + 2], base + cap.triangles[k + 1]);
    else out.T.push(base + cap.triangles[k], base + cap.triangles[k + 1], base + cap.triangles[k + 2]);
  }
}

/**
 * Clips a result by a plane: keeps the side where (x − point)·normal ≤ 0 — the boundary surface cut there and the
 * exact cap of the volume on the plane (facing +normal). values: d per volume node (or see the surface's mapping).
 * Returns { vertices, triangles, values, area }.
 */
export function clipPlane(vol, surface, point, normal, values = null, d = 1) {
  const n = unit(normal), ns = surface.nodes.length / 3, t = new Float64Array(ns);
  for (let i = 0; i < ns; i++) t[i] = -((surface.nodes[3 * i] - point[0]) * n[0] + (surface.nodes[3 * i + 1] - point[1]) * n[1] + (surface.nodes[3 * i + 2] - point[2]) * n[2]);
  const F = surfaceValues(surface, values, d);
  const out = builder(F ? d : 0);
  clipSurface(out, surface, t, F, d);
  appendCap(out, cutPlane(vol, point, n, F ? values : null, d), F ? d : 0, false);
  return out.done();
}

/**
 * Clips a result by a scalar: keeps the region where the value ≥ threshold (above, default) or ≤ it — the boundary
 * surface cut there and the iso-surface at the threshold (facing out of the kept region). Returns { vertices,
 * triangles, values (the scalar), area }.
 */
export function clipScalar(vol, surface, values, threshold, { above = true } = {}) {
  const F = surfaceValues(surface, values, 1);
  const ns = surface.nodes.length / 3, t = new Float64Array(ns);
  for (let i = 0; i < ns; i++) t[i] = above ? F[i] - threshold : threshold - F[i];
  const out = builder(1);
  clipSurface(out, surface, t, F, 1);
  appendCap(out, isoSurface(vol, values, threshold), 1, above);
  return out.done();
}

// ───────────────────────── locating points

/** A uniform grid over the tets' boxes (cached on the volume, not enumerable). */
function locator(vol) {
  if (vol._postLocator) return vol._postLocator;
  const X = vol.nodes, tets = vol.tets, ne = Math.floor(tets.length / 4);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let e = 0; e < ne; e++) for (let k = 0; k < 4; k++) { const n = tets[4 * e + k]; for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], X[3 * n + c]); hi[c] = Math.max(hi[c], X[3 * n + c]); } }
  const span = [0, 1, 2].map((c) => Math.max(1e-12, hi[c] - lo[c]));
  const res = Math.max(1, Math.round(Math.cbrt(Math.max(1, ne) / 2)));
  const dims = span.map((s) => Math.max(1, Math.min(200, Math.round((res * s) / Math.max(...span)) || 1)));
  const cells = new Map();
  const cellOf = (v, c) => Math.max(0, Math.min(dims[c] - 1, Math.floor(((v - lo[c]) / span[c]) * dims[c])));
  for (let e = 0; e < ne; e++) {
    const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < 4; k++) { const n = tets[4 * e + k]; for (let c = 0; c < 3; c++) { a[c] = Math.min(a[c], X[3 * n + c]); b[c] = Math.max(b[c], X[3 * n + c]); } }
    const i0 = a.map((v, c) => cellOf(v, c)), i1 = b.map((v, c) => cellOf(v, c));
    for (let i = i0[0]; i <= i1[0]; i++) for (let j = i0[1]; j <= i1[1]; j++) for (let k = i0[2]; k <= i1[2]; k++) {
      const key = (i * dims[1] + j) * dims[2] + k;
      let list = cells.get(key); if (!list) cells.set(key, (list = [])); list.push(e);
    }
  }
  const loc = { lo, hi, span, dims, cells, cellOf, tol: 1e-9 * Math.max(...span) };
  Object.defineProperty(vol, '_postLocator', { value: loc, enumerable: false, configurable: true, writable: true });
  return loc;
}

/** Barycentric coordinates of p in tet e (or null when degenerate). */
function bary(vol, e, p) {
  const X = vol.nodes, t = vol.tets;
  const P = [0, 1, 2, 3].map((k) => nodeOf(X, t[4 * e + k]));
  const a = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], b = [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]], c = [P[3][0] - P[0][0], P[3][1] - P[0][1], P[3][2] - P[0][2]];
  const det = dot(a, cross(b, c));
  if (Math.abs(det) < 1e-300) return null;
  const r = [p[0] - P[0][0], p[1] - P[0][1], p[2] - P[0][2]];
  const l1 = dot(r, cross(b, c)) / det, l2 = dot(a, cross(r, c)) / det, l3 = dot(a, cross(b, r)) / det;
  return [1 - l1 - l2 - l3, l1, l2, l3];
}

/** The element holding p and its barycentric weights, or null. */
export function locateTet(vol, p) {
  const L = locator(vol);
  for (let c = 0; c < 3; c++) if (p[c] < L.lo[c] - L.tol || p[c] > L.hi[c] + L.tol) return null;
  const key = (L.cellOf(p[0], 0) * L.dims[1] + L.cellOf(p[1], 1)) * L.dims[2] + L.cellOf(p[2], 2);
  let best = null, bestMin = -Infinity;
  for (const e of L.cells.get(key) ?? []) {
    const w = bary(vol, e, p);
    if (!w) continue;
    const m = Math.min(...w);
    if (m >= -1e-9) return { element: e, weights: w };
    if (m > bestMin) { bestMin = m; best = { element: e, weights: w }; }
  }
  // On a face shared by rounding: accept a tiny miss.
  return best && bestMin > -1e-6 ? best : null;
}

/** Values of fields { name: { values, d } } at p: { element, values: { name: number | number[] } } or null. */
export function probePoint(vol, p, fields = {}) {
  const hit = locateTet(vol, p);
  if (!hit) return null;
  const corners = [0, 1, 2, 3].map((k) => vol.tets[4 * hit.element + k]);
  const values = {};
  for (const [name, f] of Object.entries(fields)) {
    const d = f.d ?? 1, v = new Array(d).fill(0);
    corners.forEach((n, k) => { for (let c = 0; c < d; c++) v[c] += hit.weights[k] * f.values[d * n + c]; });
    values[name] = d === 1 ? v[0] : v;
  }
  return { element: hit.element, weights: hit.weights, values };
}

/** Values along the segment a → b at `samples` points: { s, points, values: { name: [value | null] } }. */
export function sampleLine(vol, a, b, samples = 41, fields = {}) {
  const n = Math.max(2, Math.round(samples)), L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const s = new Float64Array(n), points = new Float64Array(3 * n), values = Object.fromEntries(Object.keys(fields).map((k) => [k, []]));
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])];
    s[i] = t * L; points.set(p, 3 * i);
    const r = probePoint(vol, p, fields);
    for (const k of Object.keys(fields)) values[k].push(r ? r.values[k] : null);
  }
  return { s, points, values };
}

// ───────────────────────── warp, glyphs, extremes

/** Node positions moved by scale × the displacement (3 per node). */
export function warp(nodes, disp, scale = 1) {
  const out = Float64Array.from(nodes);
  for (let i = 0; i < out.length && i < disp.length; i++) out[i] += scale * disp[i];
  return out;
}

/**
 * Arrows of vectors at points (3 each): line segments (6 numbers each: shaft, then two head strokes), the longest
 * arrow `length` long (default a tenth of the points' extent), at most `max` arrows (evenly picked).
 */
export function glyphs(points, vectors, { max = 1500, length = null } = {}) {
  const n = Math.min(points.length, vectors.length) / 3;
  let vmax = 0; for (let i = 0; i < n; i++) vmax = Math.max(vmax, Math.hypot(vectors[3 * i], vectors[3 * i + 1], vectors[3 * i + 2]));
  if (!(vmax > 0)) return new Float64Array(0);
  let len = length;
  if (!(len > 0)) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], points[3 * i + c]); hi[c] = Math.max(hi[c], points[3 * i + c]); }
    len = 0.1 * (Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1);
  }
  const step = Math.max(1, Math.ceil(n / Math.max(1, max)));
  const out = [];
  for (let i = 0; i < n; i += step) {
    const v = [vectors[3 * i], vectors[3 * i + 1], vectors[3 * i + 2]], m = Math.hypot(...v);
    if (!(m > 1e-12 * vmax)) continue;
    const l = (len * m) / vmax, d = [v[0] / m, v[1] / m, v[2] / m];
    const p = [points[3 * i], points[3 * i + 1], points[3 * i + 2]], q = [p[0] + l * d[0], p[1] + l * d[1], p[2] + l * d[2]];
    const side = unit(Math.abs(d[0]) < 0.9 ? cross(d, [1, 0, 0]) : cross(d, [0, 1, 0]));
    out.push(...p, ...q);
    for (const sg of [1, -1]) out.push(...q, q[0] - 0.25 * l * d[0] + sg * 0.1 * l * side[0], q[1] - 0.25 * l * d[1] + sg * 0.1 * l * side[1], q[2] - 0.25 * l * d[2] + sg * 0.1 * l * side[2]);
  }
  return Float64Array.from(out);
}

/** The smallest and largest value and where they are (non-finite values skipped). */
export function extremes(values, nodes = null) {
  let min = Infinity, max = -Infinity, iMin = -1, iMax = -1;
  for (let i = 0; i < values.length; i++) { const v = values[i]; if (!Number.isFinite(v)) continue; if (v < min) { min = v; iMin = i; } if (v > max) { max = v; iMax = i; } }
  const at = (i) => (nodes && i >= 0 ? [nodes[3 * i], nodes[3 * i + 1], nodes[3 * i + 2]] : null);
  return { min: iMin < 0 ? 0 : min, max: iMax < 0 ? 0 : max, minAt: at(iMin), maxAt: at(iMax), iMin, iMax };
}

// ───────────────────────── field calculator

const FUNCS = {
  sqrt: [1, Math.sqrt], abs: [1, Math.abs], sin: [1, Math.sin], cos: [1, Math.cos], tan: [1, Math.tan], asin: [1, Math.asin], acos: [1, Math.acos],
  atan: [1, Math.atan], exp: [1, Math.exp], log: [1, Math.log], log10: [1, Math.log10], pow: [2, Math.pow], atan2: [2, Math.atan2],
  min: [-1, Math.min], max: [-1, Math.max], hypot: [-1, Math.hypot],
};
const CONSTS = { pi: Math.PI, e: Math.E };

function tokenize(expr) {
  const out = [];
  const s = String(expr);
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i));
    if (m) { out.push({ k: 'num', v: Number(m[0]), at: i }); i += m[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
    if (id) { out.push({ k: 'name', v: id[0], at: i }); i += id[0].length; continue; }
    if (ch === '*' && s[i + 1] === '*') { out.push({ k: '^', at: i }); i += 2; continue; }
    if ('+-*/^(),'.includes(ch)) { out.push({ k: ch, at: i }); i++; continue; }
    throw new Error(`unexpected character "${ch}" at ${i + 1}`);
  }
  return out;
}

/** Parses to a function (i) → number over the variables (arrays). */
function compile(expr, vars) {
  const tok = tokenize(expr);
  let p = 0;
  const peek = () => tok[p], take = (k) => { const t = tok[p]; if (!t || (k && t.k !== k)) throw new Error(t ? `expected "${k}" at ${t.at + 1}` : `expected "${k}" at the end`); p++; return t; };
  const used = new Set();
  const primary = () => {
    const t = peek();
    if (!t) throw new Error('unexpected end of the expression');
    if (t.k === 'num') { p++; const v = t.v; return () => v; }
    if (t.k === '(') { p++; const f = sum(); take(')'); return f; }
    if (t.k === 'name') {
      p++;
      if (peek()?.k === '(') {
        const fn = FUNCS[t.v.toLowerCase()];
        if (!fn) throw new Error(`unknown function: ${t.v}`);
        p++;
        const args = [];
        if (peek()?.k !== ')') { args.push(sum()); while (peek()?.k === ',') { p++; args.push(sum()); } }
        take(')');
        if (fn[0] >= 0 && args.length !== fn[0]) throw new Error(`${t.v} takes ${fn[0]} argument${fn[0] > 1 ? 's' : ''}`);
        if (!args.length) throw new Error(`${t.v} needs arguments`);
        const f = fn[1];
        if (args.length === 1) { const a = args[0]; return (i) => f(a(i)); }
        if (args.length === 2) { const a = args[0], b = args[1]; return (i) => f(a(i), b(i)); }
        return (i) => f(...args.map((a) => a(i)));
      }
      if (Object.hasOwn(vars, t.v)) { const arr = vars[t.v]; used.add(t.v); return (i) => arr[i]; }
      if (Object.hasOwn(CONSTS, t.v.toLowerCase())) { const v = CONSTS[t.v.toLowerCase()]; return () => v; }
      throw new Error(`unknown name: ${t.v}`);
    }
    throw new Error(`unexpected "${t.k}" at ${t.at + 1}`);
  };
  const unary = () => {
    if (peek()?.k === '-') { p++; const f = unary(); return (i) => -f(i); }
    if (peek()?.k === '+') { p++; return unary(); }
    return power();
  };
  const power = () => {
    const base = primary();
    if (peek()?.k === '^') { p++; const ex = unary(); return (i) => base(i) ** ex(i); }
    return base;
  };
  const product = () => {
    let f = unary();
    while (peek()?.k === '*' || peek()?.k === '/') {
      const op = tok[p++].k, a = f, b = unary();
      f = op === '*' ? (i) => a(i) * b(i) : (i) => a(i) / b(i);
    }
    return f;
  };
  const sum = () => {
    let f = product();
    while (peek()?.k === '+' || peek()?.k === '-') {
      const op = tok[p++].k, a = f, b = product();
      f = op === '+' ? (i) => a(i) + b(i) : (i) => a(i) - b(i);
    }
    return f;
  };
  if (!tok.length) throw new Error('empty expression');
  const f = sum();
  if (p < tok.length) throw new Error(`unexpected "${tok[p].k === 'name' || tok[p].k === 'num' ? tok[p].v : tok[p].k}" at ${tok[p].at + 1}`);
  return { f, used };
}

/** Evaluates an expression over equal-length field arrays: fieldCalc('sqrt(ux^2 + uy^2)', { ux, uy }). */
export function fieldCalc(expr, vars = {}) {
  const { f, used } = compile(expr, vars);
  const names = [...used];
  const n = names.length ? vars[names[0]].length : (Object.values(vars)[0]?.length ?? 1);
  for (const k of names) if (vars[k].length !== n) throw new Error(`${k} has ${vars[k].length} values, not ${n}`);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = f(i);
  return out;
}

/** Checks an expression without evaluating it: null when fine, else the message. */
export function checkExpression(expr, names = []) {
  try { compile(expr, Object.fromEntries(names.map((k) => [k, [0]]))); return null; } catch (e) { return e.message; }
}

// ───────────────────────── line chart

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = (x) => { if (x === 0) return '0'; const a = Math.abs(x); return a >= 1e5 || a < 1e-3 ? x.toExponential(2) : String(Number(x.toPrecision(4))); };

/** Round tick values covering [lo, hi]. */
export function niceTicks(lo, hi, count = 6) {
  if (!(hi > lo)) { const d = Math.abs(lo) || 1; lo -= d / 2; hi += d / 2; }
  const raw = (hi - lo) / Math.max(1, count), mag = 10 ** Math.floor(Math.log10(raw)), r = raw / mag;
  const step = (r <= 1 ? 1 : r <= 2 ? 2 : r <= 2.5 ? 2.5 : r <= 5 ? 5 : 10) * mag;
  const start = Math.floor(lo / step + 1e-9) * step, end = Math.ceil(hi / step - 1e-9) * step;
  const out = [];
  for (let v = start; v <= end + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(12)));
  return out;
}

const PALETTE = ['#2f6fdf', '#d9534f', '#2a9d8f', '#e8a317', '#7b5ea7', '#5f6b7a'];

/** A line chart as a standalone SVG: series [{ name, x, y (null = gap) }]. */
export function lineChartSvg({ title = '', xLabel = '', yLabel = '', series = [], width = 640, height = 400 } = {}) {
  const W = width, H = height, m = { l: 70, r: 20, t: title ? 40 : 18, b: 50 + (series.length > 1 ? 22 : 0) };
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const s of series) for (let i = 0; i < s.x.length; i++) {
    const x = s.x[i], y = s.y[i];
    if (y == null || !Number.isFinite(y) || !Number.isFinite(x)) continue;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (!Number.isFinite(x0)) { x0 = 0; x1 = 1; y0 = 0; y1 = 1; }
  const xt = niceTicks(x0, x1), yt = niceTicks(y0, y1);
  const xa = xt[0], xb = xt[xt.length - 1], ya = yt[0], yb = yt[yt.length - 1];
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const X = (x) => m.l + ((x - xa) / ((xb - xa) || 1)) * pw, Y = (y) => m.t + ph - ((y - ya) / ((yb - ya) || 1)) * ph;
  const o = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="sans-serif" font-size="12">`];
  o.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="none"/>`);
  if (title) o.push(`<text x="${W / 2}" y="22" text-anchor="middle" font-size="14" font-weight="bold" fill="currentColor">${esc(title)}</text>`);
  for (const v of xt) o.push(`<line x1="${X(v).toFixed(1)}" y1="${m.t}" x2="${X(v).toFixed(1)}" y2="${m.t + ph}" stroke="currentColor" stroke-opacity="0.15"/>`, `<text x="${X(v).toFixed(1)}" y="${m.t + ph + 16}" text-anchor="middle" fill="currentColor">${esc(fmt(v))}</text>`);
  for (const v of yt) o.push(`<line x1="${m.l}" y1="${Y(v).toFixed(1)}" x2="${m.l + pw}" y2="${Y(v).toFixed(1)}" stroke="currentColor" stroke-opacity="0.15"/>`, `<text x="${m.l - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" fill="currentColor">${esc(fmt(v))}</text>`);
  o.push(`<rect x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="none" stroke="currentColor" stroke-opacity="0.6"/>`);
  if (xLabel) o.push(`<text x="${m.l + pw / 2}" y="${m.t + ph + 36}" text-anchor="middle" fill="currentColor">${esc(xLabel)}</text>`);
  if (yLabel) o.push(`<text x="16" y="${m.t + ph / 2}" text-anchor="middle" fill="currentColor" transform="rotate(-90 16 ${m.t + ph / 2})">${esc(yLabel)}</text>`);
  series.forEach((s, k) => {
    const color = PALETTE[k % PALETTE.length];
    let d = '', pen = false;
    for (let i = 0; i < s.x.length; i++) {
      const y = s.y[i];
      if (y == null || !Number.isFinite(y)) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${X(s.x[i]).toFixed(2)} ${Y(y).toFixed(2)} `;
      pen = true;
    }
    if (d) o.push(`<path d="${d.trim()}" fill="none" stroke="${color}" stroke-width="2"/>`);
  });
  if (series.length > 1) {
    let x = m.l;
    series.forEach((s, k) => {
      const color = PALETTE[k % PALETTE.length], y = H - 14;
      o.push(`<line x1="${x}" y1="${y - 4}" x2="${x + 18}" y2="${y - 4}" stroke="${color}" stroke-width="3"/>`, `<text x="${x + 22}" y="${y}" fill="currentColor">${esc(s.name)}</text>`);
      x += 40 + 7 * String(s.name ?? '').length;
    });
  }
  o.push('</svg>');
  return o.join('');
}

// ───────────────────────── surface and line meshes (beams, shells, 2D faces)

/**
 * The curve s = 0 over triangles (marching triangles), carrying values (d per node): { segments (6 numbers each),
 * values (2·d each: both ends), length }.
 */
export function isoCurve(nodes, tris, s, carry = null, d = 1) {
  const seg = [], val = [];
  let length = 0;
  const X = nodes;
  const cross = (a, b) => {
    const t = s[a] / (s[a] - s[b]);
    seg.push(X[3 * a] + t * (X[3 * b] - X[3 * a]), X[3 * a + 1] + t * (X[3 * b + 1] - X[3 * a + 1]), X[3 * a + 2] + t * (X[3 * b + 2] - X[3 * a + 2]));
    if (carry) for (let k = 0; k < d; k++) val.push(carry[d * a + k] + t * (carry[d * b + k] - carry[d * a + k]));
  };
  for (let k = 0; k + 2 < tris.length; k += 3) {
    const c = [tris[k], tris[k + 1], tris[k + 2]];
    const neg = c.filter((n) => s[n] < 0), pos = c.filter((n) => s[n] >= 0);
    if (!neg.length || !pos.length) continue;
    // The odd corner out: the curve crosses its two sides.
    const [o, others] = neg.length === 1 ? [neg[0], pos] : [pos[0], neg];
    cross(o, others[0]); cross(o, others[1]);
    const q = seg.length - 6;
    length += Math.hypot(seg[q + 3] - seg[q], seg[q + 4] - seg[q + 1], seg[q + 5] - seg[q + 2]);
  }
  return { segments: Float64Array.from(seg), values: Float64Array.from(val), length };
}

/** Where line elements (node pairs) cross s = 0: { points (3 each), values (d each) }. */
export function lineCrossings(nodes, lines, s, carry = null, d = 1) {
  const pts = [], val = [];
  for (let k = 0; k + 1 < lines.length; k += 2) {
    const a = lines[k], b = lines[k + 1];
    if ((s[a] < 0) === (s[b] < 0)) continue;
    const t = s[a] / (s[a] - s[b]);
    for (let c = 0; c < 3; c++) pts.push(nodes[3 * a + c] + t * (nodes[3 * b + c] - nodes[3 * a + c]));
    if (carry) for (let c = 0; c < d; c++) val.push(carry[d * a + c] + t * (carry[d * b + c] - carry[d * a + c]));
  }
  return { points: Float64Array.from(pts), values: Float64Array.from(val) };
}

/** The parts of line elements where t ≥ 0, carrying values (1 per node): { segments (6 each), values (2 each) }. */
export function clipLineElements(nodes, lines, t, F = null) {
  const seg = [], val = [];
  const at = (a, b, f) => [0, 1, 2].map((c) => nodes[3 * a + c] + f * (nodes[3 * b + c] - nodes[3 * a + c]));
  for (let k = 0; k + 1 < lines.length; k += 2) {
    const a = lines[k], b = lines[k + 1];
    if (t[a] < 0 && t[b] < 0) continue;
    let fa = 0, fb = 1;
    if (t[a] < 0) fa = t[a] / (t[a] - t[b]);
    if (t[b] < 0) fb = t[a] / (t[a] - t[b]);
    seg.push(...at(a, b, fa), ...at(a, b, fb));
    if (F) val.push(F[a] + fa * (F[b] - F[a]), F[a] + fb * (F[b] - F[a]));
  }
  return { segments: Float64Array.from(seg), values: Float64Array.from(val) };
}

/** Closest point of triangle abc to p: { d (distance), w (barycentric weights of a, b, c) } (Ericson). */
function closestOnTriangle(p, a, b, c) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  let w;
  if (d1 <= 0 && d2 <= 0) w = [1, 0, 0];
  else {
    const bp = [p[0] - b[0], p[1] - b[1], p[2] - b[2]], d3 = dot(ab, bp), d4 = dot(ac, bp);
    const cp = [p[0] - c[0], p[1] - c[1], p[2] - c[2]], d5 = dot(ab, cp), d6 = dot(ac, cp);
    const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
    if (d3 >= 0 && d4 <= d3) w = [0, 1, 0];
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); w = [1 - v, v, 0]; }
    else if (d6 >= 0 && d5 <= d6) w = [0, 0, 1];
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) { const v = d2 / (d2 - d6); w = [1 - v, 0, v]; }
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const v = (d4 - d3) / ((d4 - d3) + (d5 - d6)); w = [0, 1 - v, v]; }
    else { const den = 1 / (va + vb + vc), v = vb * den, x = vc * den; w = [1 - v - x, v, x]; }
  }
  const q = [0, 1, 2].map((k) => w[0] * a[k] + w[1] * b[k] + w[2] * c[k]);
  return { d: Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]), w };
}

/** A uniform grid over a surface / line mesh's elements (cached on the mesh, not enumerable). */
function meshLocator(mesh) {
  if (mesh._postMeshLocator) return mesh._postMeshLocator;
  const X = mesh.nodes, tris = mesh.tris ?? [], lines = mesh.lines ?? [];
  const els = [];
  for (let k = 0; k + 2 < tris.length; k += 3) els.push([tris[k], tris[k + 1], tris[k + 2]]);
  for (let k = 0; k + 1 < lines.length; k += 2) els.push([lines[k], lines[k + 1]]);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < X.length; i += 3) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], X[i + c]); hi[c] = Math.max(hi[c], X[i + c]); }
  const span = [0, 1, 2].map((c) => Math.max(1e-12, hi[c] - lo[c])), D = Math.hypot(...span);
  const res = Math.max(1, Math.round(Math.sqrt(Math.max(1, els.length) / 2)));
  const dims = span.map((sp) => Math.max(1, Math.min(256, Math.round((res * sp) / Math.max(...span)) || 1)));
  const cellOf = (v, c) => Math.max(0, Math.min(dims[c] - 1, Math.floor(((v - lo[c]) / span[c]) * dims[c])));
  const cells = new Map();
  els.forEach((el, e) => {
    const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
    for (const n of el) for (let c = 0; c < 3; c++) { a[c] = Math.min(a[c], X[3 * n + c]); b[c] = Math.max(b[c], X[3 * n + c]); }
    const i0 = a.map(cellOf), i1 = b.map(cellOf);
    for (let i = i0[0]; i <= i1[0]; i++) for (let j = i0[1]; j <= i1[1]; j++) for (let k = i0[2]; k <= i1[2]; k++) {
      const key = (i * dims[1] + j) * dims[2] + k;
      let list = cells.get(key); if (!list) cells.set(key, (list = [])); list.push(e);
    }
  });
  const loc = { els, lo, hi, span, dims, cells, cellOf, D, cell: span.map((sp, c) => sp / dims[c]) };
  Object.defineProperty(mesh, '_postMeshLocator', { value: loc, enumerable: false, configurable: true, writable: true });
  return loc;
}

/**
 * The point of a surface / line mesh nearest to p within `tol` (default 2 % of the mesh's size): { ids (the
 * element's nodes), weights, distance } or null.
 */
export function locateOnMesh(mesh, p, tol = null) {
  const L = meshLocator(mesh), X = mesh.nodes;
  const r = tol ?? 0.02 * L.D;
  for (let c = 0; c < 3; c++) if (p[c] < L.lo[c] - r || p[c] > L.hi[c] + r) return null;
  const i0 = [0, 1, 2].map((c) => L.cellOf(p[c] - r, c)), i1 = [0, 1, 2].map((c) => L.cellOf(p[c] + r, c));
  let best = null;
  const seen = new Set();
  const P = (n) => [X[3 * n], X[3 * n + 1], X[3 * n + 2]];
  for (let i = i0[0]; i <= i1[0]; i++) for (let j = i0[1]; j <= i1[1]; j++) for (let k = i0[2]; k <= i1[2]; k++) {
    for (const e of L.cells.get((i * L.dims[1] + j) * L.dims[2] + k) ?? []) {
      if (seen.has(e)) continue;
      seen.add(e);
      const el = L.els[e];
      let hit;
      if (el.length === 3) hit = closestOnTriangle(p, P(el[0]), P(el[1]), P(el[2]));
      else {
        const a = P(el[0]), b = P(el[1]), ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L2 = dot(ab, ab) || 1e-300;
        const t = Math.max(0, Math.min(1, dot([p[0] - a[0], p[1] - a[1], p[2] - a[2]], ab) / L2));
        hit = { d: Math.hypot(a[0] + t * ab[0] - p[0], a[1] + t * ab[1] - p[1], a[2] + t * ab[2] - p[2]), w: [1 - t, t] };
      }
      if (hit.d <= r && (!best || hit.d < best.distance)) best = { ids: el, weights: hit.w, distance: hit.d };
    }
  }
  return best;
}

/** Values of nodal fields { name: { values, d } } at the mesh point nearest p: { values, distance } or null. */
export function probeMesh(mesh, p, fields = {}, tol = null) {
  const hit = locateOnMesh(mesh, p, tol);
  if (!hit) return null;
  const values = {};
  for (const [name, f] of Object.entries(fields)) {
    const d = f.d ?? 1, v = new Array(d).fill(0);
    hit.ids.forEach((n, k) => { for (let c = 0; c < d; c++) v[c] += hit.weights[k] * f.values[d * n + c]; });
    values[name] = d === 1 ? v[0] : v;
  }
  return { values, distance: hit.distance, ids: hit.ids, weights: hit.weights };
}

/** Values along a → b on a surface / line mesh (points farther than `tol` from it give null). */
export function sampleLineOnMesh(mesh, a, b, samples = 41, fields = {}, tol = null) {
  const n = Math.max(2, Math.round(samples)), L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const s = new Float64Array(n), points = new Float64Array(3 * n), values = Object.fromEntries(Object.keys(fields).map((k) => [k, []]));
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])];
    s[i] = t * L; points.set(p, 3 * i);
    const r = probeMesh(mesh, p, fields, tol);
    for (const k of Object.keys(fields)) values[k].push(r ? r.values[k] : null);
  }
  return { s, points, values };
}
