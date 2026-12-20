// Bevelled edges and corners. Round each vertex with a bevelled edge stands a ring of points, one between every two bevelled edges; between two
// of them runs a curve, the cross-section of the edge there. Edges become strips from the curve at one end to that at the other, vertices a
// patch inside their ring, and the old faces take the ring's points in place of their corners.
import { assemble } from './assemble.js';
import { edgeKey, edgeMap, faceNormal, splitNormals, v3 } from './mesh.js';

const { add, sub, mul, dot, cross, len, norm, lerp, dist } = v3;
const TINY = 1e-6;
const FLAT = (2 * Math.PI) / 180;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const angleOf = (a, b) => Math.acos(clamp(dot(a, b), -1, 1));
const mean = (list) => mul(list.reduce(add, [0, 0, 0]), 1 / list.length);

// ─────────────── cross-sections
const SQUARE = 1e4;
/** The power of the curve |x|^r + |y|^r = 1 for a shape between 0 (inwards) and 1 (the old edge): 2 a circle, 1 straight. */
export const powerOf = (shape) => (shape >= 0.95 ? SQUARE : shape <= 0 ? 0 : -Math.LN2 / Math.log(Math.sqrt(shape)));
const steps = new Map();
/** n + 1 points on that curve from (1, 0) to (0, 1), equally far from each other. */
export function curveSteps(r, n) {
  const key = `${r}|${n}`;
  if (steps.has(key)) return steps.get(key);
  let out;
  if (Math.abs(r - 1) < 1e-6) out = Array.from({ length: n + 1 }, (_, k) => [1 - k / n, k / n]);
  else if (r >= SQUARE || r < 1e-5) {
    // Two straight sides; an odd number of steps cuts the corner with one.
    const half = Math.floor(n / 2);
    const side = n % 2 ? 1 / (half + Math.SQRT1_2) : 1 / half;
    out = Array.from({ length: n + 1 }, (_, k) => (k <= half ? [1, k * side] : [(n - k) * side, 1]));
    if (r < 1) out = out.map(([x, y]) => [1 - y, 1 - x]);
  } else {
    const at = (t) => { const a = (t * Math.PI) / 2; return t <= 0 ? [1, 0] : t >= 1 ? [0, 1] : [Math.cos(a) ** (2 / r), Math.sin(a) ** (2 / r)]; };
    const far = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const walk = (c) => {
      const list = [0];
      for (let k = 0; k < n; k++) {
        const from = list[k]; const p = at(from);
        if (far(p, [0, 1]) <= c) return { list, over: true, left: far(p, [0, 1]), k };
        let [a, b] = [from, 1];
        for (let i = 0; i < 48; i++) { const m = (a + b) / 2; if (far(p, at(m)) < c) a = m; else b = m; }
        list.push((a + b) / 2);
      }
      return { list, over: false };
    };
    let [a, b] = [0, 2];
    for (let i = 0; i < 48; i++) { const m = (a + b) / 2; if (walk(m).over) b = m; else a = m; }
    const ts = walk(a).list;
    ts[n] = 1; ts[0] = 0;
    if (n % 2 === 0) ts[n / 2] = 0.5;
    out = ts.map(at);
  }
  steps.set(key, out);
  return out;
}

/** Where the lines p + s·d and q + t·e come nearest to each other; null when they run alongside. */
function nearest(p, d, q, e) {
  const n = cross(d, e); const nn = dot(n, n);
  if (nn < 1e-12 * dot(d, d) * dot(e, e)) return null;
  const w = sub(q, p);
  return [add(p, mul(d, dot(cross(w, e), n) / nn)), add(q, mul(e, dot(cross(w, d), n) / nn))];
}

/** How much of each corner of a polygon a place in its plane has. */
export function cornerShares(points, normal, at) {
  const n = points.length;
  const axis = Math.abs(normal[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
  const x = norm(cross(axis, normal)); const y = cross(normal, x);
  const d = points.map((p) => { const q = sub(p, at); return [dot(q, x), dot(q, y)]; });
  const l = d.map((p) => Math.hypot(p[0], p[1]));
  const near = l.findIndex((q) => q < 1e-7);
  if (near >= 0) return [[near, 1]];
  const half = d.map((p, i) => { const q = d[(i + 1) % n]; const c = p[0] * q[1] - p[1] * q[0]; const s = p[0] * q[0] + p[1] * q[1]; return { c, s, t: Math.abs(c) > 1e-14 ? (l[i] * l[(i + 1) % n] - s) / c : 0 }; });
  const on = half.findIndex((h) => Math.abs(h.c) < 1e-10 && h.s < 0);
  if (on >= 0) { const j = (on + 1) % n; const t = l[on] / (l[on] + l[j]); return [[on, 1 - t], [j, t]]; }
  const w = d.map((_, i) => (half[(i + n - 1) % n].t + half[i].t) / l[i]);
  const sum = w.reduce((a, b) => a + b, 0);
  return Math.abs(sum) < 1e-12 ? [[0, 1]] : w.map((q, i) => [i, q / sum]);
}

// ─────────────── the patch at a vertex
/** What a patch's middle is worth at a vertex with n sides, for a surface without a dent there. */
function middleShare(n) {
  const k = Math.cos(Math.PI / n);
  const c = 4 * k * k - 3;
  let x = 1;
  for (let i = 0; i < 40; i++) x -= (x * x * x + c * x - 2 * k) / (3 * x * x + c);
  return (k * x + 2 * k * k - 1) / (x * x * (k * x + 1));
}
/** A patch of n sides and s steps: point (i, j, k) lies j rows in from side i and k steps along it. */
class Patch {
  constructor(n, s) { this.n = n; this.s = s; this.half = s >> 1; this.w = this.half + 1; this.at = new Array(n * this.w * this.w).fill(null); }

  place(i, j, k) {
    const { n, s, half } = this;
    if (s % 2 === 0) {
      if (j === half && k === half) return half * this.w + half;
      for (;;) { if (k > half) [i, j, k] = [(i + 1) % n, s - k, j]; else if (j > half) [i, j, k] = [(i + n - 1) % n, k, s - j]; else if (j === half) [i, j, k] = [(i + n - 1) % n, k, half]; else break; }
    } else for (;;) { if (k > half) [i, j, k] = [(i + 1) % n, s - k, j]; else if (j > half) [i, j, k] = [(i + n - 1) % n, k, s - j]; else break; }
    return (i * this.w + j) * this.w + k;
  }

  get(i, j, k) { return this.at[this.place(i, j, k)]; }

  set(i, j, k, p) { this.at[this.place(i, j, k)] = p; }
}
/** A patch of twice the steps: smooth inside, and on the curves at its rim. */
function finer(p, rim) {
  const { n, s } = p; const t = 2 * s; const out = new Patch(n, t); const h = p.half;
  const pull = (c, a, b) => add(c, mul(sub(add(a, b), mul(c, 2)), -1 / 6));
  const held = new Patch(n, s); held.at = p.at.slice();
  for (let i = 0; i < n; i++) {
    for (let k = 1; k <= h; k++) held.set(i, 0, k, pull(p.get(i, 0, k), p.get(i, 0, k - 1), p.get(i, 0, k + 1)));
    for (let k = 0; k < s; k++) out.set(i, 0, 2 * k, held.get(i, 0, k));
  }
  for (let i = 0; i < n; i++) for (let k = 1; k < t; k += 2) out.set(i, 0, k, pull(rim(i, k, t), out.get(i, 0, k - 1), out.get(i, 0, k + 1)));
  const g = (i, j, k) => held.get(i, j, k);
  for (let i = 0; i < n; i++) for (let j = 0; j < h; j++) for (let k = 0; k < h; k++) out.set(i, 2 * j + 1, 2 * k + 1, mean([g(i, j, k), g(i, j, k + 1), g(i, j + 1, k), g(i, j + 1, k + 1)]));
  for (let i = 0; i < n; i++) for (let j = 0; j < h; j++) for (let k = 1; k <= h; k++) out.set(i, 2 * j + 1, 2 * k, mean([g(i, j, k), g(i, j + 1, k), out.get(i, 2 * j + 1, 2 * k - 1), out.get(i, 2 * j + 1, 2 * k + 1)]));
  for (let i = 0; i < n; i++) for (let j = 1; j < h; j++) for (let k = 0; k < h; k++) out.set(i, 2 * j, 2 * k + 1, mean([g(i, j, k), g(i, j, k + 1), out.get(i, 2 * j - 1, 2 * k + 1), out.get(i, 2 * j + 1, 2 * k + 1)]));
  for (let i = 0; i < n; i++) for (let j = 1; j < h; j++) for (let k = 1; k <= h; k++) {
    const sides = mean([out.get(i, 2 * j, 2 * k - 1), out.get(i, 2 * j, 2 * k + 1), out.get(i, 2 * j - 1, 2 * k), out.get(i, 2 * j + 1, 2 * k)]);
    const faces = mean([out.get(i, 2 * j - 1, 2 * k - 1), out.get(i, 2 * j - 1, 2 * k + 1), out.get(i, 2 * j + 1, 2 * k - 1), out.get(i, 2 * j + 1, 2 * k + 1)]);
    out.set(i, 2 * j, 2 * k, add(add(sides, mul(faces, -0.25)), mul(g(i, j, k), 0.25)));
  }
  const share = middleShare(n);
  const sides = mean(Array.from({ length: n }, (_, i) => out.get(i, s, s - 1)));
  const faces = mean(Array.from({ length: n }, (_, i) => out.get(i, s - 1, s - 1)));
  out.set(0, s, s, add(add(sides, mul(faces, -share)), mul(g(0, h, h), share)));
  for (let i = 0; i < n; i++) for (let k = 1; k < t; k++) out.set(i, 0, k, rim(i, k, t));
  return out;
}
/** How far along a row each of its points lies, 0 to 1. */
function shares(points) {
  const out = [0];
  for (let i = 1; i < points.length; i++) out.push(out[i - 1] + dist(points[i], points[i - 1]));
  const all = out[out.length - 1];
  return all > 0 ? out.map((x) => x / all) : out.map((_, i) => i / (points.length - 1));
}
const within = (fr, x) => { let i = 0; while (i < fr.length - 2 && fr[i + 1] < x - 1e-9) i++; const d = fr[i + 1] - fr[i]; return [i, d > 0 ? clamp((x - fr[i]) / d, 0, 1) : 0]; };
/** The same patch in another number of steps. */
function resampled(p, s, rim) {
  const { n } = p; const out = new Patch(n, s); const h = s >> 1; const odd = s % 2;
  const old = []; const fresh = [];
  for (let i = 0; i < n; i++) {
    old.push(shares(Array.from({ length: p.s + 1 }, (_, k) => p.get(i, 0, k))));
    fresh.push(shares(Array.from({ length: s + 1 }, (_, k) => rim(i, k, s))));
  }
  for (let i = 0; i < n; i++) {
    const before = (i + n - 1) % n;
    const [oldIn, newIn] = [old[before].map((x) => 1 - x).reverse(), fresh[before].map((x) => 1 - x).reverse()];
    for (let j = 0; j <= h - 1 + odd; j++) for (let k = 0; k <= h; k++) {
      const [b, v] = within(oldIn, newIn[j]); const [a, u] = within(old[i], fresh[i][k]);
      const g = (y, x) => p.get(i, Math.min(y, p.s), Math.min(x, p.s));
      out.set(i, j, k, lerp(lerp(g(b, a), g(b, a + 1), u), lerp(g(b + 1, a), g(b + 1, a + 1), u), v));
    }
  }
  if (!odd) out.set(0, h, h, p.get(0, p.half, p.half));
  return out;
}

/** How far the middle of a patch of so many steps goes from the middle of its ring towards the old corner. */
const ROUND = [0, 0.559, 0.642, 0.551, 0.646, 0.624, 0.646, 0.619, 0.647, 0.639, 0.647];
const fullness = (r, shape, s) => (Math.abs(r - 1) < 1e-4 ? 0 : Math.abs(r - 2) < 1e-4 && s < 12 ? ROUND[s - 1] : s % 2 ? 2.3635 * shape + 0.000152 * s - 0.606 : 2.4506 * shape - 0.000003 * s - 0.6266);
/** The place scaled on to |x|^r + |y|^r + |z|^r = 1. */
function onBall(p, r) {
  const q = p.map((x) => Math.max(0, x));
  if (r >= SQUARE) { const m = Math.max(...q); return m > 0 ? q.map((x) => (x === m ? 1 : Math.min(1, x))) : p; }
  if (r < 1e-5) { const m = Math.max(...q); return q.map((x) => (x === m ? Math.min(1, x) : 0)); }
  const l = (q[0] ** r + q[1] ** r + q[2] ** r) ** (1 / r);
  return l > 0 ? q.map((x) => x / l) : p;
}

// ─────────────── around a vertex
/** The edges round every vertex in `wanted`, counter-clockwise seen from outside; a gap lies between the last and the first. */
function around(mesh, wanted) {
  const turns = new Map();
  for (const v of wanted) turns.set(v, []);
  mesh.faces.forEach((face, f) => face.forEach((v, k) => { turns.get(v)?.push({ f, from: face[(k + 1) % face.length], to: face[(k + face.length - 1) % face.length] }); }));
  const wires = new Map();
  for (const [a, b] of mesh.loose ?? []) for (const [v, u] of [[a, b], [b, a]]) if (wanted.has(v)) { if (!wires.has(v)) wires.set(v, []); wires.get(v).push(u); }
  const out = new Map();
  for (const [v, list] of turns) {
    const left = new Set(list); const rings = [];
    while (left.size) {
      const into = new Set([...left].map((t) => t.to));
      let t = [...left].find((x) => !into.has(x.from)) ?? [...left][0];
      const ring = [];
      const start = t.from;
      while (t) { left.delete(t); ring.push({ u: t.from, f: t.f }); const end = t.to; t = [...left].find((x) => x.from === end); if (!t && end !== start) ring.push({ u: end, f: -1 }); }
      ring.forEach((e, i) => { e.fp = ring[(i + ring.length - 1) % ring.length].f; });
      rings.push(ring);
    }
    const ring = [...rings.flat(), ...(wires.get(v) ?? []).map((u) => ({ u, f: -1, fp: -1 }))];
    ring.forEach((e, i) => { e.dir = norm(sub(mesh.verts[e.u], mesh.verts[v])); e.i = i; });
    out.set(v, { v, co: mesh.verts[v], edges: ring });
  }
  return out;
}

/**
 * A point on an edge sets how wide the bevels on both sides of it are. Along a row of such points the widths depend on each other:
 * they become the nearest to the wanted ones that fit together.
 */
function evened(spots) {
  const next = new Map(); const name = (e, f) => `${e.key}|${f}`; const sides = new Map();
  for (const b of spots.values()) for (const p of b.ring) if (p.on?.from) {
    const [x, y] = [name(p.on.from, p.on.from.f), name(p.on.to, p.on.to.fp)];
    for (const [a, c] of [[x, y], [y, x]]) { if (!next.has(a)) next.set(a, []); next.get(a).push({ to: c, ratio: a === x ? p.on.ratio : 1 / p.on.ratio, b }); }
   
  }
  if (!next.size) return false;
  for (const b of spots.values()) for (const e of b.edges) if (e.bev) for (const [f, k] of [[e.fp, 'l'], [e.f, 'r']]) { const id = name(e, f); if (next.has(id)) { if (!sides.has(id)) sides.set(id, []); sides.get(id).push([e, k]); } }
  const seen = new Set();
  for (const start of [...next.keys()].filter((k) => next.get(k).length === 1).concat([...next.keys()])) {
    if (seen.has(start)) continue;
    const row = [start]; const ratios = []; seen.add(start); let at = start; let came = null; let round = false;
    for (;;) {
      const step = next.get(at).find((x) => x.b !== came);
      if (!step) break;
      ratios.push(step.ratio); came = step.b;
      if (step.to === start) { round = true; break; }
      if (seen.has(step.to)) { ratios.pop(); break; }
      row.push(step.to); seen.add(step.to); at = step.to;
    }
    const want = row.map((id) => sides.get(id)[0][0][sides.get(id)[0][1]]);
    const x = fitted(want, ratios, round);
    row.forEach((id, i) => { for (const [e, k] of sides.get(id)) e[k] = Math.max(0, x[i]); });
  }
  return true;
}
/** x nearest to `want` with x[i + 1] near ratios[i] · x[i]; `round`: the last leads to the first. */
function fitted(want, ratios, round) {
  const n = want.length; const A = Array.from({ length: n }, () => new Float64Array(n)); const y = Float64Array.from(want);
  for (let i = 0; i < n; i++) A[i][i] = 1;
  ratios.forEach((q, i) => { const j = round ? (i + 1) % n : i + 1; const w = 25 / (1 + q * q); A[i][i] += w * q * q; A[j][j] += w; A[i][j] -= w * q; A[j][i] -= w * q; });
  for (let c = 0; c < n; c++) for (let i = c + 1; i < n; i++) { const m = A[i][c] / A[c][c]; if (!m) continue; for (let k = c; k < n; k++) A[i][k] -= m * A[c][k]; y[i] -= m * y[c]; }
  for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) y[i] -= A[i][k] * y[k]; y[i] /= A[i][i]; }
  return y;
}

/**
 * options: width, offsetType 'OFFSET' | 'WIDTH' | 'DEPTH' | 'PERCENT' | 'ABSOLUTE', segments, shape 0…1, curve(n) own cross-section, vertices: corners instead of edges,
 * edgeWeight(key, edge) and vertWeight(i): 0 leaves it alone, anything else scales the width.
 */
export function bevelled(mesh, options) {
  const { clamped = true, offsetType = 'OFFSET', segments: s = 1, shape = 0.5, vertices = false, edgeWeight = () => 1, vertWeight = () => 1, loopSlide = true, outer = 'SHARP', inner = 'SHARP', spread = 0.1 } = options;
  let { width } = options;
  const edges = edgeMap(mesh);
  const normals = mesh.faces.map((f) => faceNormal(mesh, f));
  const chosen = new Map();
  if (!vertices) for (const [key, e] of edges) { if (e.faces.length !== 2) continue; const w = edgeWeight(key, e); if (w > 0) chosen.set(key, w); }
  const wanted = new Set(); const heavy = new Map();
  if (vertices) mesh.verts.forEach((_, i) => { const w = vertWeight(i); if (w > 0) { wanted.add(i); heavy.set(i, w); } });
  else for (const key of chosen.keys()) for (const v of key.split('_')) wanted.add(Number(v));
  if (!wanted.size || width <= 0) return mesh;
  const spots = around(mesh, wanted);
  for (const [v, b] of spots) if (b.edges.length < 2) spots.delete(v);
  const r = powerOf(shape);
  const share = offsetType === 'PERCENT' || offsetType === 'ABSOLUTE';
  const flat = Math.abs(r - 1) < 1e-4;
  const own = options.curve;
  const stepsOf = (n) => curveSteps(r, n);
  /** The steps of an edge's cross-section: the drawn one, or the curve of the shape; arcs of miters always take the curve. */
  const sectionOf = (n, arc, turned) => {
    if (!own || arc) return stepsOf(n);
    // A drawn shape runs from one side of its edge to the other the same way at both ends.
    const list = own(n);
    return turned ? list : list.map((_, k) => [list[n - k][1], list[n - k][0]]);
  };

  /** How much of the wanted width fits: until a side between two others has no length left. */
  const room = () => {
    let k = 1;
    const side = new Map();
    for (const b of spots.values()) for (const e of b.edges) if (e.bev) { side.set(`${b.v}|${e.u}|${e.f}`, e.r); side.set(`${e.u}|${b.v}|${e.f}`, e.r); side.set(`${b.v}|${e.u}|${e.fp}`, e.l); side.set(`${e.u}|${b.v}|${e.fp}`, e.l); }
    if (vertices) {
      for (const b of spots.values()) for (const e of b.edges) k = Math.min(k, e.len / (e.far + (spots.get(e.u)?.edges.find((x) => x.u === b.v)?.far ?? 0)));
      return k;
    }
    if (share) {
      // Only what the sides run along counts: the edges next to them, from both their ends.
      const slid = new Map();
      for (const b of spots.values()) { const n = b.edges.length; for (const e of b.edges) if (e.bev) for (const [o, w] of [[b.edges[(e.i + n - 1) % n], e.l], [b.edges[(e.i + 1) % n], e.r]]) { const ends = slid.get(o.key) ?? { len: o.len }; ends[b.v] = Math.max(ends[b.v] ?? 0, w); slid.set(o.key, ends); } }
      for (const { len: l, ...ends } of slid.values()) if (Object.keys(ends).length > 1) k = Math.min(k, l / Object.values(ends).reduce((x, y) => x + y, 0));
      return k;
    }
    mesh.faces.forEach((face, f) => {
      const m = face.length; const w = face.map((v, i) => side.get(`${v}|${face[(i + 1) % m]}|${f}`) ?? 0);
      if (!w.some(Boolean)) return;
      const P = face.map((v) => mesh.verts[v]); const d = P.map((p, i) => sub(P[(i + 1) % m], p));
      const turn = d.map((x, i) => { const y = mul(d[(i + m - 1) % m], -1); const c = cross(x, y); return [len(c) * (dot(c, normals[f]) < 0 ? -1 : 1), dot(x, y)]; });
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m; let less = 0;
        for (const [[sn, cs], o] of [[turn[i], w[(i + m - 1) % m]], [turn[j], w[j]]]) { const l = Math.hypot(sn, cs); if (Math.abs(sn) > 1e-6 * l) less += (o * l + w[i] * cs) / sn; }
        if (less > 0) k = Math.min(k, len(d[i]) / less);
      }
    });
    return k;
  };
  // How far each side of a bevelled edge moves.
  for (const b of spots.values()) for (const e of b.edges) {
    e.len = dist(b.co, mesh.verts[e.u]);
  }
  for (const b of spots.values()) for (const e of b.edges) {
    e.key = edgeKey(b.v, e.u); e.bev = !vertices && chosen.has(e.key); e.l = 0; e.r = 0;
    if (!e.bev) continue;
    const turn = angleOf(normals[e.fp], normals[e.f]);
    const z = offsetType === 'WIDTH' ? 2 * Math.cos(turn / 2) : offsetType === 'DEPTH' ? Math.sin(turn / 2) : 1;
    const own = chosen.get(e.key);
    e.l = e.r = (z < 1e-6 ? 0.01 * width : width / z) * own;
    if (share) {
      const n = b.edges.length;
      for (const [side, o] of [['l', b.edges[(e.i + n - 1) % n]], ['r', b.edges[(e.i + 1) % n]]]) e[side] = (offsetType === 'PERCENT' ? (o.len * width) / 100 : width) * own;
    }
  }
  if (vertices) for (const b of spots.values()) {
    const axis = norm(b.edges.reduce((x, e) => add(x, e.dir), [0, 0, 0]));
    for (const e of b.edges) {
      const c = Math.abs(dot(e.dir, axis));
      const z = offsetType === 'WIDTH' ? 2 * Math.sqrt(Math.max(0, 1 - c * c)) : offsetType === 'DEPTH' ? c : 1;
      e.far = (offsetType === 'PERCENT' ? (e.len * width) / 100 : z < 1e-6 ? 0.01 * width : width / z) * heavy.get(b.v);
    }
  }
  if (clamped) {
    const k = room();
    if (k < 1) { width *= k; for (const b of spots.values()) for (const e of b.edges) { e.l *= k; e.r *= k; e.far *= k; } }
  }
  for (const b of spots.values()) for (const e of b.edges) e.asked = e.l;
  const between = (b, a, c) => { const n = b.edges.length; const out = []; for (let i = (a.i + 1) % n; i !== c.i; i = (i + 1) % n) out.push(b.edges[i]); return out; };
  /** A corner of a face: its place, the one before and the one after it. */
  const cornerAt = (f, v) => { const face = mesh.faces[f]; const k = face.indexOf(v); const m = face.length; return { before: face[(k + m - 1) % m], after: face[(k + 1) % m] }; };
  const part = (a, c) => (offsetType === 'PERCENT' ? width / 100 : width / (dist(mesh.verts[a], mesh.verts[c]) || 1));
  /** The same for widths measured along the edges next to a side: the side runs between the places reached at its two ends. */
  const acrossMeet = (b, e1, e2) => {
    const f = e1.f; const P = (i) => mesh.verts[i]; const on = (a, c, k = 1) => lerp(P(a), P(c), part(a, c) * k);
    const bent = (v) => { const c = cornerAt(f, v); return dot(cross(sub(P(c.after), P(v)), sub(P(c.before), P(v))), normals[f]) < 1e-6; };
    if ([b.v, e1.u, e2.u].some(bent)) return b.co;
    const [w1, w2] = [chosen.get(e1.key) ?? 0, chosen.get(e2.key) ?? 0];
    const l1 = [on(b.v, e2.u, w1), on(e1.u, cornerAt(f, e1.u).after, w1)];
    const l2 = [on(b.v, e1.u, w2), on(e2.u, cornerAt(f, e2.u).before, w2)];
    const hit = nearest(l1[0], sub(l1[1], l1[0]), l2[0], sub(l2[1], l2[0]));
    return hit ? lerp(hit[0], hit[1], 0.5) : b.co;
  };
  /** Where the sides of two edges meet that bound one face; `apart`: edges between them, so each side lies in the face next to it. */
  const meet = (b, e1, e2, apart) => {
    const n = b.edges.length;
    const up = (a, c, f) => { const x = cross(a.dir, c.dir); const m = f >= 0 ? normals[f] : null; return m && dot(x, m) < 0 ? mul(x, -1) : x; };
    const ang = angleOf(e1.dir, e2.dir);
    if (share && !apart && e1.f >= 0 && Math.abs(ang - Math.PI) >= FLAT) return acrossMeet(b, e1, e2);
    const fn = e1.f >= 0 ? normals[e1.f] : e2.fp >= 0 ? normals[e2.fp] : [0, 0, 1];
    if (ang < FLAT && !apart) return add(b.co, mul(e1.dir, 0));
    if (Math.abs(ang - Math.PI) < FLAT && !apart) return add(b.co, mul(norm(cross(fn, e1.dir)), Math.max(e1.r, e2.l)));
    const n1 = apart ? up(e1, b.edges[(e1.i + 1) % n], e1.f) : up(e1, e2, e1.f);
    const n2 = apart ? up(b.edges[(e2.i + n - 1) % n], e2, e2.fp) : n1;
    const p = add(b.co, mul(norm(cross(n1, e1.dir)), e1.r));
    const q = add(b.co, mul(norm(cross(e2.dir, n2)), e2.l));
    const hit = nearest(p, e1.dir, q, e2.dir);
    const at = hit ? lerp(hit[0], hit[1], 0.5) : lerp(p, q, 0.5);
    if (!apart) return at;
    // Down on to the face it stands over.
    const off = sub(at, b.co); let best = 0.115; let down = off;
    for (let i = e1.i; i !== e2.i; i = (i + 1) % n) {
      const [x, y] = [b.edges[i], b.edges[(i + 1) % n]];
      if (x.f < 0) continue;
      const up1 = normals[x.f]; const on = sub(off, mul(up1, dot(off, up1))); const w = norm(on);
      const past = angleOf(x.dir, w) + angleOf(w, y.dir) - angleOf(x.dir, y.dir);
      if (past < best - 1e-9) { best = past; down = on; }
    }
    return add(b.co, down);
  };
  const planar = (e) => e.f >= 0 && e.fp >= 0 && Math.abs(dot(normals[e.f], normals[e.fp])) > 1 - 1e-6;
  /** On the one edge between two bevelled ones, where both sides cross it. */
  const onEdge = (b, e1, m, e2) => {
    const [a1, a2] = [angleOf(e1.dir, m.dir), angleOf(m.dir, e2.dir)];
    if (share) return { co: lerp(b.co, mesh.verts[m.u], (part(b.v, m.u) * (chosen.get(e1.key) + chosen.get(e2.key))) / 2) };
    const least = 1e-4;
    if (a1 < least || a2 < least || a1 > Math.PI - least || a2 > Math.PI - least) return null;
    const less = (x, y, f) => f < 0 || dot(cross(x.dir, y.dir), normals[f]) > 0;
    if (!less(e1, m, e1.f) || !less(m, e2, m.f)) return null;
    const [s1, s2] = [Math.sin(a1), Math.sin(a2)];
    return { co: add(b.co, mul(m.dir, (e1.r * s1 + e2.l * s2) / (s1 * s1 + s2 * s2))), ratio: s2 / s1, from: e1, to: e2 };
  };
  /** Whether a corner is near enough to that of a cube to be a piece of a ball. */
  const ball = (b) => {
    const list = b.edges.filter((e) => e.bev);
    if (list.length !== 3 || b.ring.length !== 3 || options.curve || list.some((e) => Math.max(Math.abs(e.l - list[0].l), Math.abs(e.r - list[0].l)) > 1e-4)) return false;
    let all = 0; let level = 0;
    for (const e of b.edges) {
      if (e.f < 0 || e.fp < 0) return false;
      const a = angleOf(normals[e.fp], normals[e.f]);
      if (a <= Math.PI / 4) level++; else if (a >= (3 * Math.PI) / 4) return false;
      all += dot(cross(normals[e.fp], normals[e.f]), e.dir) < 0 ? a : -a;
    }
    return level === b.edges.length - 3 && Math.abs(Math.abs(all) - 1.5 * Math.PI) <= (r >= SQUARE ? Math.PI / 16 : Math.PI / 4);
  };
  /** Whether the corner from one bevelled edge to the next gets more than one point: 'INNER' below a half turn, 'OUTER' above one. */
  const miterOf = (b, e1, e2, count) => {
    const a = angleOf(e1.dir, e2.dir);
    if (Math.abs(a - Math.PI) < 1e-2) return null;
    const up = add(e1.f >= 0 ? normals[e1.f] : [0, 0, 0], e2.fp >= 0 ? normals[e2.fp] : [0, 0, 0]);
    const reflex = dot(cross(e1.dir, e2.dir), up) < -1e-9;
    if (reflex) return count > 2 && outer !== 'SHARP' ? 'OUTER' : null;
    return inner === 'ARC' ? 'INNER' : null;
  };
  const ringOf = (b) => {
    const list = b.edges.filter((e) => e.bev); const n = b.edges.length; const ring = [];
    const put = (co, more) => { ring.push({ co, ...more }); return ring.length - 1; };
    b.kind = 'NONE'; b.ring = ring;
    if (vertices) {
      for (const e of b.edges) e.at = put(add(b.co, mul(e.dir, e.far)), {});
      b.round = true;
    } else if (list.length === 1) {
      const [e] = list; const [p, q] = [b.edges[(e.i + n - 1) % n], b.edges[(e.i + 1) % n]];
      // Not past the end of the edge it slides along.
      const held = (co, o) => (dist(co, b.co) > o.len && dot(norm(sub(co, b.co)), o.dir) > 0.9999 ? mesh.verts[o.u] : co);
      e.left = put(held(meet(b, p, e, false), p), { ebev: e }); e.right = put(held(meet(b, e, q, false), q), {});
      p.at = e.left; q.at = e.right;
      if (n === 2) { p.at = put(add(b.co, mul(p.dir, e.l)), {}); b.kind = s > 1 ? 'FAN' : 'POLY'; }
      const d = e.asked * (shape < 0.25 || options.curve ? Math.SQRT2 : 1);
      for (let i = 2; i < n - 1; i++) { const o = b.edges[(e.i + i) % n]; o.at = put(add(b.co, mul(o.dir, Math.min(d, o.len))), {}); }
      if (n === 4) b.kind = 'FAN'; else if (n > 4) b.kind = 'POLY';
      b.end = true;
    } else {
      const gaps = list.map((e, i) => {
        const e2 = list[(i + 1) % list.length]; const mids = between(b, e, e2);
        let hit = null;
        if (loopSlide && mids.length) { const rough = mids.filter((m) => !planar(m)); const one = rough.length === 1 ? rough[0] : !rough.length && mids.length === 1 ? mids[0] : null; if (one) { hit = onEdge(b, e, one, e2); if (hit) hit.eon = one; } }
        const co = hit?.co ?? meet(b, e, e2, mids.length > 0 && mids.some((m) => !planar(m)));
        return { e, e2, mids, hit, co, miter: miterOf(b, e, e2, list.length) };
      });
      // Where the corner between two bevelled edges is cut by more than one point: those come first, along the edges.
      const level = (g, e, other) => { const o = other.miter === 'INNER' ? add(other.co, mul(e.dir, spread)) : other.co; return add(g.co, mul(e.dir, dot(sub(o, g.co), e.dir))); };
      for (const [i, g] of gaps.entries()) {
        const [before, after] = [gaps[(i + gaps.length - 1) % gaps.length], gaps[(i + 1) % gaps.length]];
        if (g.miter === 'INNER') g.ends = [add(g.co, mul(g.e.dir, spread)), add(g.co, mul(g.e2.dir, spread))];
        else if (g.miter === 'OUTER') g.ends = [level(g, g.e, before), level(g, g.e2, after)];
      }
      for (const g of gaps) {
        const { e, e2, mids, hit, co } = g;
        if (!g.ends) { const at = put(co, { ebev: e2, on: hit }); e.right = at; e2.left = at; for (const m of mids) m.at = at; continue; }
        const kind = g.miter === 'INNER' ? 'ARC' : outer;
        const first = put(g.ends[0], { arc: kind === 'ARC' ? co : null, on: hit, face: e.f });
        e.right = first;
        if (kind === 'PATCH') { const middle = put(co, { face: e.f }); for (const m of mids) m.at = middle; }
        else for (const m of mids) { m.at = first; m.step = s >> 1; }
        e2.left = put(g.ends[1], { ebev: e2 });
      }
      if (ring.length > 2) b.kind = s > 1 ? 'GRID' : 'POLY';
    }
    if (vertices && ring.length > 2) b.kind = s > 1 ? 'GRID' : 'POLY';
    if (b.kind === 'GRID' && r < 1e-5 && ball(b)) b.kind = 'STAR';
    b.ring = ring;
    // The cross-section from each point to the next.
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]; const e = p.ebev;
      let middle = p.arc ?? b.co;
      if (e && !b.end && ring.length > 2) { const hit = nearest(b.co, e.dir, p.co, sub(q.co, p.co)); if (hit) middle = hit[0]; }
      const [x, y] = [sub(middle, q.co), sub(middle, p.co)];
      p.straight = !(e || b.round || p.arc) || len(cross(norm(x), norm(y))) < 1e-4;
      const o = sub(add(p.co, q.co), middle);
      p.cut = new Map();
      p.points = (m) => {
        if (!p.cut.has(m)) p.cut.set(m, p.straight || (flat && !own) ? Array.from({ length: m + 1 }, (_, k) => lerp(p.co, q.co, k / m)) : sectionOf(m, p.arc, e && b.v > e.u).map(([c, d], k) => (k === 0 ? p.co : k === m ? q.co : add(o, add(mul(x, c), mul(y, d))))));
        return p.cut.get(m);
      };
    });
  };
  for (const b of spots.values()) ringOf(b);
  if (evened(spots)) for (const b of spots.values()) ringOf(b);

  // ─────────────── patches
  /** Where one bevelled edge runs straight on through a corner, others end on it: what brings a place on to its round side, or null. */
  const tubeOf = (b) => {
    const { ring } = b; const n = ring.length;
    if (n < 3 || n > 4 || options.curve || vertices) return null;
    const at = ring.findIndex((p) => p.ebev && ring.some((q) => q.ebev && q.ebev !== p.ebev && dot(p.ebev.dir, q.ebev.dir) < -0.99) && Math.abs(dot(normals[p.ebev.fp], p.ebev.dir)) < 1e-4 && Math.abs(dot(normals[p.ebev.f], p.ebev.dir)) < 1e-4);
    if (at < 0) return null;
    const { dir } = ring[at].ebev; const [a, c] = [ring[at].co, ring[(at + 1) % n].co];
    const level = (p, q) => add(p, mul(dir, dot(sub(q, p), dir)));
    const run = (q, middle) => {
      const [x0, y0, m] = [level(a, q), level(c, q), level(b.co, q)];
      const [x, y] = [sub(m, y0), sub(m, x0)]; const o = sub(add(x0, y0), m); const w = sub(q, o);
      const [xx, yy, xy, wx, wy] = [dot(x, x), dot(y, y), dot(x, y), dot(w, x), dot(w, y)]; const det = xx * yy - xy * xy;
      if (Math.abs(det) < 1e-14) return q;
      const [s1, s2] = middle && r < 1e-5 ? [0, 0] : onBall([(wx * yy - wy * xy) / det, (wy * xx - wx * xy) / det, 0], r);
      return add(o, add(mul(x, s1), mul(y, s2)));
    };
    run.sides = ring.flatMap((p, i) => (p.ebev && Math.abs(dot(p.ebev.dir, dir)) > 0.99 ? [i] : []));
    return run;
  };
  const patchOf = (b) => {
    const { ring } = b; const n = ring.length;
    const rim = (i, k, m) => ring[i].points(m)[k];
    let top = 2; while (top < s) top *= 2;
    const first = (rimAt, middle) => { const p = new Patch(n, 2); for (let i = 0; i < n; i++) { p.set(i, 0, 0, rimAt(i, 0, 2)); p.set(i, 0, 1, rimAt(i, 1, 2)); } p.set(0, 1, 1, middle); return p; };
    if (r >= SQUARE && s % 2 === 0) {
      // Out to the old corner: flat pieces.
      const p = new Patch(n, s); const h = s / 2;
      // On each edge where the side of the first of the two edges next to it meets it.
      const mid = ring.map((q, i) => {
        const { dir } = q.ebev; const next = ring[(i + 1) % n];
        const along = (c, o) => { const t = dot(sub(c, b.co), dir); const x = len(sub(sub(c, b.co), mul(dir, t))); const a = angleOf(dir, o); return Math.abs(t - x / Math.tan(a)); };
        return add(b.co, mul(dir, Math.min(along(q.co, ring[(i + n - 1) % n].ebev.dir), along(next.co, next.ebev.dir))));
      });
      for (let i = 0; i < n; i++) {
        const [a, d, e] = [mid[i], mid[(i + n - 1) % n], ring[i].co];
        for (let j = 0; j <= h; j++) for (let k = 0; k <= h; k++) p.set(i, j, k, lerp(lerp(e, a, k / h), lerp(d, b.co, k / h), j / h));
      }
      return p;
    }
    if (ball(b)) {
      const unit = (i, k, m) => { const c = stepsOf(m)[k]; const p = [0, 0, 0]; p[i] = c[0]; p[(i + 1) % 3] = c[1]; return p; };
      let p = first(unit, [1, 1, 1].map(() => (r < 0.75 ? 0.6 : r < 1.5 ? 1 : 1.4) / Math.sqrt(3)));
      do p = finer(p, unit); while (p.s < top);
      if (p.s !== s) p = resampled(p, s, unit);
      if (r >= SQUARE) for (let i = 0; i < 3; i++) for (let j = 0; j <= s >> 1; j++) for (let k = 0; k <= s >> 1; k++) { const q = [0, 0, 0]; q[i] = 1; q[(i + 1) % 3] = (2 * k) / s; q[(i + 2) % 3] = (2 * j) / s; p.set(i, j, k, q); }
      p.at = p.at.map((x) => x && onBall(x, r));
      // The corner of the unit cube laid on this one.
      const o = mul(sub(add(add(ring[0].co, ring[1].co), ring[2].co), b.co), 0.5);
      const axes = ring.map((q) => sub(q.co, o));
      p.at = p.at.map((x) => x && axes.reduce((a, d, i) => add(a, mul(d, x[i])), o));
      return p;
    }
    const c = mean(ring.map((q) => q.co));
    let p = first(rim, add(c, mul(sub(b.co, c), fullness(r, shape, s))));
    do p = finer(p, rim); while (p.s < top);
    if (p.s !== s) p = resampled(p, s, rim);
    const tube = tubeOf(b);
    if (tube) for (let i = 0; i < n; i++) for (let j = 1; j <= p.half; j++) for (let k = r < 1e-5 ? 1 : 0; k <= p.half; k++) p.set(i, j, k, tube(p.get(i, j, k), s % 2 === 0 && k === p.half && (j === p.half || tube.sides.includes(i))));
    return p;
  };

  // ─────────────── the new mesh
  const verts = []; const from = []; const kept = new Map();
  mesh.verts.forEach((p, i) => { if (!spots.has(i)) { kept.set(i, verts.length); verts.push([...p]); from.push(i); } });
  const make = (p, v) => { verts.push([...p]); from.push(v); return verts.length - 1; };
  for (const b of spots.values()) {
    const { ring } = b; const n = ring.length;
    if (b.kind === 'GRID') {
      const p = patchOf(b); b.ids = new Patch(n, s);
      p.at.forEach((x, i) => { if (x) b.ids.at[i] = make(x, b.v); });
      b.rim = (i) => Array.from({ length: s + 1 }, (_, k) => b.ids.get(i, 0, k));
    } else if (b.kind === 'STAR') {
      // Inwards to one point: three spokes, with a small face between them when no step ends there.
      const half = s >> 1; const c = curveSteps(0, s); const o = mul(sub(add(add(ring[0].co, ring[1].co), ring[2].co), b.co), 0.5);
      const middle = s % 2 ? null : make(o, b.v);
      b.spokes = ring.map((p) => Array.from({ length: half + 1 }, (_, k) => (k === half && middle !== null ? middle : make(lerp(o, p.co, c[k][0]), b.v))));
      b.rim = (i) => { const [x, y] = [b.spokes[i], b.spokes[(i + 1) % 3]]; return Array.from({ length: s + 1 }, (_, k) => (k <= half ? x[k] : y[s - k])); };
    } else {
      const ids = ring.map((p) => make(p.co, b.v));
      const inner = ring.map((p, i) => (p.ebev || b.round || p.arc ? (n === 2 && i === 1 ? null : p.points(s).slice(1, -1).map((x) => make(x, b.v))) : []));
      if (n === 2) {
        if (ring[0].ebev && ring[1].ebev && s > 1) inner[0].forEach((id, k) => { const o = ring[1].points(s)[s - 1 - k]; verts[id] = own ? [...o] : lerp(verts[id], o, 0.5); });
        inner[1] = [...inner[0]].reverse();
      }
      b.rim = (i) => [ids[i], ...inner[i], ids[(i + 1) % n]];
    }
    b.point = (i) => b.rim(i)[0];
  }
  // ─────────────── faces, and what they take after
  const faces = [];
  /** `kind`: 'old', 'strip' or 'patch'; `at`: for each corner the place in the source face whose UVs and corner values it takes. */
  const put = (v, f, kind, at) => { if (v.length > 2) faces.push({ v, f, kind, at }); };
  const either = (A, B) => (A < 0 ? B : B < 0 ? A : Math.max(A, B));
  /** The face a piece k of a cross-section takes after: that of its own side, the higher numbered where it lies half on each. */
  const partOf = (k, A, B) => (2 * k + 1 < s ? A : 2 * k + 1 > s ? B : either(A, B));
  const shareOf = (A, B) => (s >> 1) + (s % 2 && either(A, B) === A ? 1 : 0);
  const onLine = (o, dir, p) => add(o, mul(dir, dot(sub(p, o), dir)));
  const onPlane = (f, o, p) => sub(p, mul(normals[f], dot(sub(p, o), normals[f])));
  /** A cross-section seen from one of its two faces: its own part spreads from the side out to the old edge, the rest lies on that edge. */
  const across = (F, A, B, rim, k, o, dir) => {
    const m = shareOf(A, B); const P = (k2) => verts[rim[k2]];
    if (F === A) return lerp(P(0), onLine(o, dir, P(0)), m ? Math.min(1, k / m) : 1);
    if (F === B) return lerp(P(s), onLine(o, dir, P(s)), s - m ? Math.min(1, (s - k) / (s - m)) : 1);
    return null;
  };
  const rimEdge = new Map(); const rimOf = new Map();
  // Corner patches.
  for (const b of spots.values()) {
    const n = b.ring.length;
    const home = (i) => { if (b.ring[i].face != null) return b.ring[i].face; const e = b.ring[i].ebev ?? b.edges[i % b.edges.length]; return e.fp >= 0 ? e.fp : e.f; };
    const sides = b.ring.map((p, i) => { const e = !vertices && p.ebev && p.face == null ? p.ebev : null; return e ? { e, A: e.fp >= 0 ? e.fp : e.f, B: e.f >= 0 ? e.f : e.fp } : { A: home(i), B: home(i) }; });
    for (let i = 0; i < n; i++) b.rim(i).forEach((id, k) => { if (!rimOf.has(id)) rimOf.set(id, []); rimOf.get(id).push({ b, i, k }); });
    const around = [...new Set(b.edges.flatMap((e) => [e.f, e.fp]).filter((f) => f >= 0))];
    b.sides = sides; b.around = around;
    const all = around.reduce(either, -1);
    /** Where a corner of a patch face lies, seen from the face it takes after. */
    const seen = (F, id, i) => {
      for (const { b: c, i: r, k } of rimOf.get(id) ?? []) {
        if (c !== b) continue;
        const { e, A, B } = sides[r];
        if (e && (F === A || F === B)) return across(F, A, B, b.rim(r), k, b.co, e.dir);
      }
      const p = verts[id];
      if ((rimOf.get(id) ?? []).some((x) => x.b === b) || F < 0) return F < 0 ? p : onPlane(F, b.co, p);
      const far = around.map((g) => [g, Math.abs(dot(sub(p, b.co), normals[g]))]).sort((x, y) => x[1] - y[1]);
      const tie = far.length > 1 && far[1][1] - far[0][1] < 1e-6 * (1 + far[0][1]);
      const G = tie ? null : far[0][0];
      if (G === F) return onPlane(F, b.co, p);
      const by = G === null ? sides[i]?.e : b.edges.find((e) => (e.f === F && e.fp === G) || (e.f === G && e.fp === F));
      return by && (by.f === F || by.fp === F) ? onLine(b.co, by.dir, p) : onPlane(F, b.co, p);
    };
    const face = (v, F, i) => put(v, F, 'patch', v.map((id) => seen(F, id, i)));
    if (b.kind === 'POLY') face(b.ring.flatMap((_, i) => b.rim(i).slice(0, -1)), all, 0);
    else if (b.kind === 'STAR') { if (s % 2) face(b.spokes.map((x) => x[s >> 1]), all, 0); }
    else if (b.kind === 'FAN') { const v = b.rim(0); const tip = b.point(2); for (let k = 0; k < v.length - 1; k++) face([v[k], v[k + 1], tip], partOf(k, sides[0].A, sides[0].B), 0); }
    else if (b.kind === 'GRID') {
      const half = s >> 1; const odd = s % 2; const g = b.ids;
      for (let i = 0; i < n; i++) for (let j = 0; j < half; j++) for (let k = 0; k < half + odd; k++) face([g.get(i, j, k), g.get(i, j, k + 1), g.get(i, j + 1, k + 1), g.get(i, j + 1, k)], partOf(k, sides[i].A, sides[i].B), i);
      if (odd) face(b.ring.map((_, i) => g.get(i, half, half)), all, 0);
    }
    if (vertices) for (let i = 0; i < n; i++) { const list = b.rim(i); const e = b.edges[i]; for (let k = 1; k < list.length; k++) rimEdge.set(edgeKey(list[k - 1], list[k]), [b.v, e.u]); }
  }
  // Strips: only their two outer rails keep the marks of the old edge.
  const rails = [];
  for (const key of chosen.keys()) {
    const e = edges.get(key); const [a, c] = [spots.get(e.a), spots.get(e.b)];
    const [x, y] = [a.edges.find((q) => q.u === e.b), c.edges.find((q) => q.u === e.a)];
    const [p, q] = [a.rim(x.left), c.rim(y.left)];
    const [A, B] = [y.fp >= 0 ? y.fp : y.f, y.f >= 0 ? y.f : y.fp];
    const o = mesh.verts[e.b]; const dir = norm(sub(mesh.verts[e.a], o)); const back = [...p].reverse();
    for (let k = 1; k < s; k++) rimEdge.set(edgeKey(q[k], p[s - k]), null);
    rails.push({ ends: [q[0], p[s]], f: A }, { ends: [q[s], p[0]], f: B });
    for (let k = 0; k < s; k++) {
      const F = partOf(k, A, B);
      put([q[k], p[s - k], p[s - k - 1], q[k + 1]], F, 'strip', [[q, k], [back, k], [back, k + 1], [q, k + 1]].map(([rim, j]) => across(F, A, B, rim, j, o, dir)));
    }
  }
  // The old faces.
  const touched = new Set();
  mesh.faces.forEach((face, f) => {
    const v = [];
    const m = face.length;
    face.forEach((i, k) => {
      const b = spots.get(i);
      if (!b) { v.push(kept.get(i)); return; }
      touched.add(f);
      const [next, before] = [b.edges.find((e) => e.f === f && e.u === face[(k + 1) % m]), b.edges.find((e) => e.fp === f && e.u === face[(k + m - 1) % m])];
      const loop = b.loop ??= b.ring.flatMap((_, i) => b.rim(i).slice(0, -1));
      const starts = b.starts ??= b.ring.reduce((list, _, i) => [...list, list[i] + b.rim(i).length - 1], [0]);
      const place = (e, side) => (e.bev ? starts[e[side]] : starts[e.at] + (e.step ?? 0));
      let at = place(before, 'left'); const to = place(next, 'right');
      v.push(loop[at]);
      while (at !== to) { at = (at + loop.length - 1) % loop.length; v.push(loop[at]); }
    });
    put(v, f, 'old', v.map((id) => verts[id]));
  });
  const loose = (mesh.loose ?? []).map(([a, c]) => [a, c].map((i, k) => { const b = spots.get(i); if (!b) return kept.get(i); const other = [c, a][k]; const e = b.edges.find((q) => q.u === other); return b.point(e?.at ?? 0); }));
  if (vertices) for (const b of spots.values()) if (b.edges.length === 2 && b.edges.every((e) => e.f < 0)) b.rim(0).forEach((x, k, list) => { if (k) loose.push([list[k - 1], x]); });

  const { material = -1, seam = false, sharp = false, harden = false, strength = 'NONE' } = options;
  const corners = (f, list) => { if (f < 0) return null; const at = mesh.faces[f].map((i) => mesh.verts[i]); return list.map((p) => { const w = cornerShares(at, normals[f], p); return w.length === 1 ? w[0][0] : { mix: w.map(([k, x]) => [f, k, x]) }; }); };
  const made = assemble(mesh, verts, from, faces.map((x) => ({ v: x.v, f: x.f, c: corners(x.f, x.at), ...(x.kind !== 'old' && material >= 0 ? { mat: material } : {}) })), loose, {
    edgeFrom: (a, c) => { const k = edgeKey(a, c); if (rimEdge.has(k)) return rimEdge.get(k); return from[a] === from[c] ? null : [from[a], from[c]]; },
  });
  // A corner of a vertex keeps every mark of the edge it starts from but the seam.
  if (vertices && made.marks?.seam) for (const k of rimEdge.keys()) delete made.marks.seam[k];
  for (const [kind, wanted] of [['seam', seam], ['sharp', sharp]]) if (wanted && !vertices) for (const b of spots.values()) carryOn(mesh, b, kind, made);
  const smooth = (f) => mesh.faceSmooth?.[f] ?? Boolean(mesh.smooth);
  if (harden) {
    made.marks ??= {}; made.marks.sharp ??= {};
    for (const { ends, f } of rails) if (f >= 0 && smooth(f)) made.marks.sharp[edgeKey(...ends)] = true;
    hardened(made, faces);
  }
  if (strength !== 'NONE') {
    const old = mesh.faceStrength;
    made.faceStrength = faces.map((x) => (x.kind === 'patch' ? -16384 : x.kind === 'strip' ? 0 : strength === 'ALL' || (strength === 'AFFECTED' && touched.has(x.f)) ? 16384 : old?.[x.f] ?? 0));
  }
  return made;
}

/** Where exactly two bevelled edges with a mark meet at a corner, the mark goes on round the patch from the side of one to that of the other. */
function carryOn(mesh, b, kind, made) {
  const marked = b.edges.filter((e) => e.bev && mesh.marks?.[kind]?.[e.key]);
  if (marked.length !== 2 || b.ring.length < 3) return;
  const n = b.ring.length; const ends = marked.map((e) => [e.left, e.right]);
  const own = new Set(marked.map((e) => e.left));
  let best = null;
  for (const u of ends[0]) for (const v of ends[1]) {
    if (u === v) continue;
    for (const step of [1, -1]) {
      const path = []; let at = u; let ok = true;
      while (at !== v) { const rim = step > 0 ? at : (at + n - 1) % n; if (own.has(rim)) { ok = false; break; } path.push(rim); at = (at + step + n) % n; if (at !== v && (ends[0].includes(at) || ends[1].includes(at))) { ok = false; break; } }
      if (ok && (!best || path.length < best.length)) best = path;
    }
  }
  if (!best) return;
  made.marks ??= {}; made.marks[kind] ??= {};
  for (const i of best) { const list = b.rim(i); for (let k = 1; k < list.length; k++) made.marks[kind][edgeKey(list[k - 1], list[k])] = true; }
}

/** Hardened normals: the new faces' corners on an old face take its normal, the rest the mean of the new faces round them. */
function hardened(mesh, faces) {
  mesh.faceSmooth ??= mesh.faces.map(() => Boolean(mesh.smooth));
  const base = splitNormals(mesh);
  const fn = mesh.faces.map((f) => faceNormal(mesh, f));
  const isNew = faces.map((x) => x.kind !== 'old');
  const onOld = new Map(); const sum = new Map();
  mesh.faces.forEach((face, f) => face.forEach((v, k) => {
    if (!isNew[f]) { if (!onOld.has(v)) onOld.set(v, add(onOld.get(v) ?? [0, 0, 0], fn[f])); else onOld.set(v, add(onOld.get(v), fn[f])); return; }
    const m = face.length; const [a, c] = [mesh.verts[face[(k + m - 1) % m]], mesh.verts[face[(k + 1) % m]]]; const o = mesh.verts[v];
    const w = angleOf(norm(sub(a, o)), norm(sub(c, o)));
    sum.set(v, add(sum.get(v) ?? [0, 0, 0], mul(fn[f], w)));
  }));
  mesh.cornerNormals = mesh.faces.map((face, f) => face.map((v, k) => (isNew[f] ? norm(onOld.get(v) ?? sum.get(v)) : base[f][k])));
}
