// Meshes cut finer: every face into a grid, flat or along the smooth surface the mesh stands for, with creases, limits and UV maps.
import { attrOf, mixing, positions, startsOf, Topo } from './geometry.js';
import { column, WIDTH } from './types.js';

// ─────────────── counting
/**
 * The finer mesh and where each of its elements comes from. Every face is seen as one patch per corner, M cells along a side:
 * (0, 0) is the corner, x runs along its edge, y along the one before, (M, M) is the middle.
 */
function cut(t, level) {
  const N = 2 ** level; const M = N / 2; const inner = N - 1; const firstEdge = t.nv; const firstFace = t.nv + t.ne * inner;
  const base = new Int32Array(t.nf + 1); let at = firstFace;
  for (let f = 0; f < t.nf; f++) { base[f] = at; const n = t.faceStart[f + 1] - t.faceStart[f]; at += n === 4 ? inner * inner : 1 + n * (M - 1) * M; } base[t.nf] = at;
  const onEdge = (c, x) => { const e = t.cornerEdge[c]; return firstEdge + e * inner + (t.edges[e * 2] === t.cornerVert[c] ? x - 1 : N - x - 1); };
  /** Number of the point x, y of the patch at the k-th corner of face f. */
  const id = (f, k, x, y) => {
    const a = t.faceStart[f]; const n = t.faceStart[f + 1] - a;
    if (!x && !y) return t.cornerVert[a + k];
    if (!y) return onEdge(a + k, x);
    if (!x) return onEdge(a + ((k + n - 1) % n), N - y);
    if (n === 4) { const [u, v] = k === 0 ? [x, y] : k === 1 ? [N - y, x] : k === 2 ? [N - x, N - y] : [y, N - x]; return base[f] + (v - 1) * inner + u - 1; }
    if (x === M && y === M) return base[f];
    if (y === M) return x === 0 ? onEdge(a + ((k + n - 1) % n), M) : id(f, (k + n - 1) % n, M, x);
    return base[f] + 1 + k * (M - 1) * M + (y - 1) * M + x - 1;
  };
  // Edges: the halves of the old ones, then those inside each face.
  const ends = []; const old = [];
  for (let e = 0; e < t.ne; e++) { let p = t.edges[e * 2]; for (let i = 1; i <= N; i++) { const q = i === N ? t.edges[e * 2 + 1] : firstEdge + e * inner + i - 1; ends.push(p, q); old.push(e); p = q; } }
  const faces = []; const source = []; const spots = []; // corner spots: patch, x, y for each corner
  const edge = (a, b) => { ends.push(a, b); old.push(-1); };
  for (let f = 0; f < t.nf; f++) {
    const a = t.faceStart[f]; const n = t.faceStart[f + 1] - a;
    if (n === 4) {
      const g = (u, v) => (u <= M && v <= M ? id(f, 0, u, v) : u > M && v <= M ? id(f, 1, v, N - u) : u > M ? id(f, 2, N - u, N - v) : id(f, 3, N - v, u));
      const cell = (u, v) => { faces.push([g(u, v), g(u + 1, v), g(u + 1, v + 1), g(u, v + 1)]); source.push(f); spots.push(-1, u, v); };
      for (let v = 1; v < N; v++) { for (let u = 1; u < N - 1; u++) edge(g(u, v), g(u + 1, v)); if (v < N - 1) for (let u = 1; u < N; u++) edge(g(u, v), g(u, v + 1)); }
      for (let u = 1; u < N; u++) edge(g(u, 0), g(u, 1)); for (let v = 1; v < N; v++) edge(g(N, v), g(N - 1, v)); for (let u = N - 1; u > 0; u--) edge(g(u, N), g(u, N - 1)); for (let v = N - 1; v > 0; v--) edge(g(0, v), g(1, v));
      if (N === 2) ends.length -= 0;
      for (let v = 1; v < N - 1; v++) for (let u = 1; u < N - 1; u++) cell(u, v);
      for (let u = 0; u < N - 1; u++) cell(u, 0); for (let v = 0; v < N - 1; v++) cell(N - 1, v); for (let u = N - 1; u > 0; u--) cell(u, N - 1); for (let v = N - 1; v > 0; v--) cell(0, v);
      continue;
    }
    const g = (k, x, y) => id(f, k % n, x, y);
    const cell = (k, x, y) => { faces.push([g(k, x, y), g(k, x + 1, y), g(k, x + 1, y + 1), g(k, x, y + 1)]); source.push(f); spots.push(k % n, x, y); };
    for (let k = 0; k < n; k++) for (let y = 1; y < M; y++) { for (let x = 1; x < M; x++) edge(g(k, x, y), g(k, x + 1, y)); if (y < M - 1) for (let x = 1; x <= M; x++) edge(g(k, x, y), g(k, x, y + 1)); }
    for (let k = 0; k < n; k++) for (let x = 1; x < M; x++) edge(g(k, M, x), g(k + 1, x, M - 1));
    for (let k = 0; k < n; k++) edge(g(k, M, M - 1), base[f]);
    if (M > 1) for (let k = 0; k < n; k++) { for (let x = 1; x <= M; x++) edge(g(k, x, 0), g(k, x, 1)); for (let y = 1; y < M; y++) edge(g(k, 0, y), g(k, 1, y)); }
    if (M > 1) {
      for (let k = 0; k < n; k++) for (let y = 1; y < M - 1; y++) for (let x = 1; x < M; x++) cell(k, x, y);
      for (let k = 0; k < n; k++) for (let x = 1; x < M - 1; x++) cell(k + 1, x, M - 1);
      for (let k = 0; k < n; k++) cell(k, M - 1, M - 1);
    }
    for (let k = 0; k < n; k++) { for (let x = 0; x < M; x++) cell(k, x, 0); for (let y = 1; y < M; y++) cell(k, 0, y); }
  }
  const nv = at; const edges = Int32Array.from(ends); const find = new Map(); for (let e = 0; e < edges.length / 2; e++) find.set(Math.min(edges[e * 2], edges[e * 2 + 1]) * nv + Math.max(edges[e * 2], edges[e * 2 + 1]), e);
  const cv = Int32Array.from(faces.flat()); const ce = new Int32Array(cv.length); for (let c = 0; c < cv.length; c++) { const [p, q] = [cv[c], cv[c % 4 === 3 ? c - 3 : c + 1]]; ce[c] = find.get(Math.min(p, q) * nv + Math.max(p, q)); }
  return { N, M, id, base, topo: new Topo(nv, edges, startsOf(faces.map(() => 4)), cv, ce), oldEdge: Int32Array.from(old), face: Int32Array.from(source), spots };
}
/** How much of each corner of an n-sided face there is at x, y of the patch at corner k. */
function shares(n, k, x, y, M) {
  const w = new Array(n).fill(0);
  if (n === 4) { const [a, b] = [x / (2 * M), y / (2 * M)]; w[k] += (1 - a) * (1 - b); w[(k + 1) % 4] += a * (1 - b); w[(k + 2) % 4] += a * b; w[(k + 3) % 4] += (1 - a) * b; return w; }
  const [a, b] = [x / M, y / M]; w[k] += (1 - a) * (1 - b) + (a * (1 - b)) / 2 + (b * (1 - a)) / 2; w[(k + 1) % n] += (a * (1 - b)) / 2; w[(k + n - 1) % n] += (b * (1 - a)) / 2; for (let i = 0; i < n; i++) w[i] += (a * b) / n;
  return w;
}

// ─────────────── the smooth surface
const FOR_EVER = 1e6;
/** One step finer. mesh: { n, quads (or first: faces), edges }; s: sharpness of edges and vertices. Numbers of the new: vertices, then edges, then faces. */
function finer(values, w, n, faces, edgeSharp, vertSharp, edgeOf) {
  const ne = edgeOf.ends.length / 2; const nf = faces.length; const total = n + ne + nf; const out = new Float64Array(total * w);
  const { ends, sides } = edgeOf; const valence = new Int32Array(n); const faceCount = new Int32Array(n); const eSum = new Float64Array(n * w); const fSum = new Float64Array(n * w); const sharpN = new Int32Array(n); const sharpEnd = new Float64Array(n * w);
  const leftN = new Int32Array(n); const leftEnd = new Float64Array(n * w); const goneN = new Int32Array(n); const goneSum = new Float64Array(n);
  for (let f = 0; f < nf; f++) { const list = faces[f]; const o = (n + ne + f) * w; for (const v of list) for (let k = 0; k < w; k++) out[o + k] += values[v * w + k] / list.length; for (const v of list) { faceCount[v]++; for (let k = 0; k < w; k++) fSum[v * w + k] += out[o + k]; } }
  const childEdge = new Float64Array(ne);
  for (let e = 0; e < ne; e++) {
    const [a, b] = [ends[e * 2], ends[e * 2 + 1]]; const s = edgeSharp[e]; const o = (n + e) * w; const round = sides[e];
    valence[a]++; valence[b]++;
    for (let k = 0; k < w; k++) { const mid = (values[a * w + k] + values[b * w + k]) / 2; eSum[a * w + k] += values[b * w + k]; eSum[b * w + k] += values[a * w + k]; if (s >= 1 || round.length !== 2) out[o + k] = mid; else { const soft = (mid * 2 + out[(n + ne + round[0]) * w + k] + out[(n + ne + round[1]) * w + k]) / 4; out[o + k] = soft + (mid - soft) * Math.max(0, s); } }
    childEdge[e] = s >= FOR_EVER ? s : Math.max(0, s - 1);
    if (s > 0) {
      for (const [p, q] of [[a, b], [b, a]]) {
        sharpN[p]++; for (let k = 0; k < w; k++) sharpEnd[p * w + k] += values[q * w + k];
        if (childEdge[e] > 0) { leftN[p]++; for (let k = 0; k < w; k++) leftEnd[p * w + k] += values[q * w + k]; } else { goneN[p]++; goneSum[p] += s; }
      }
    }
  }
  const childVert = new Float64Array(n);
  for (let v = 0; v < n; v++) {
    const vs = vertSharp[v]; childVert[v] = vs >= FOR_EVER ? vs : Math.max(0, vs - 1); const m = valence[v]; const o = v * w;
    if (!m) { for (let k = 0; k < w; k++) out[o + k] = values[o + k]; continue; }
    const smooth = (k) => { const q = faceCount[v]; return q ? (fSum[o + k] / q + eSum[o + k] / m + (m - 2) * values[o + k]) / m : values[o + k]; };
    // Boundary vertices and loose ones never get here as smooth: their edges are sharp for ever.
    // What the vertex is now and what it will be after the step: its sharp edges and itself may lose their sharpness on the way.
    const kind = (sharp, n) => (sharp > 0 || n > 2 ? 2 : n === 2 ? 1 : 0); const now = kind(vs, sharpN[v]); const then = kind(childVert[v], leftN[v]);
    const at = (rule, k, end) => (rule === 2 ? values[o + k] : rule === 1 ? (end[o + k] + 6 * values[o + k]) / 8 : smooth(k));
    const ending = vs > 0 && childVert[v] <= 0; const t = now === then ? 1 : Math.min(1, (goneSum[v] + (ending ? vs : 0)) / Math.max(1, goneN[v] + (ending ? 1 : 0)));
    for (let k = 0; k < w; k++) out[o + k] = t >= 1 ? at(now, k, sharpEnd) : at(now, k, sharpEnd) * t + at(then, k, leftEnd) * (1 - t);
  }
  return { out, total, childEdge, childVert };
}
/** Edges of faces and the faces at them. `order`: pairs to number first. */
function edgesOf(n, faces, known = null) {
  const map = new Map(); const ends = []; const sides = [];
  const add = (a, b) => { const key = a < b ? a * n + b : b * n + a; let e = map.get(key); if (e === undefined) { e = sides.length; map.set(key, e); ends.push(a, b); sides.push([]); } return e; };
  if (known) for (let i = 0; i < known.length; i += 2) add(known[i], known[i + 1]);
  faces.forEach((list, f) => { for (let i = 0; i < list.length; i++) sides[add(list[i], list[(i + 1) % list.length])].push(f); });
  return { ends, sides, find: (a, b) => map.get(a < b ? a * n + b : b * n + a) };
}
/** Where points come to lie on the surface itself, the subdivision gone on for ever. */
function settled(values, w, n, faces, E, edgeSharp, vertSharp) {
  const ne = E.sides.length; const m = new Int32Array(n); const eSum = new Float64Array(n * w); const fSum = new Float64Array(n * w); const sharpN = new Int32Array(n); const sharpEnd = new Float64Array(n * w); const q = new Int32Array(n);
  for (let e = 0; e < ne; e++) { const [a, b] = [E.ends[e * 2], E.ends[e * 2 + 1]]; m[a]++; m[b]++; for (let k = 0; k < w; k++) { eSum[a * w + k] += values[b * w + k]; eSum[b * w + k] += values[a * w + k]; } if (edgeSharp[e] > 0) { sharpN[a]++; sharpN[b]++; for (let k = 0; k < w; k++) { sharpEnd[a * w + k] += values[b * w + k]; sharpEnd[b * w + k] += values[a * w + k]; } } }
  for (const list of faces) for (let i = 0; i < 4; i++) { const v = list[i]; q[v]++; const far = list[(i + 2) % 4]; for (let k = 0; k < w; k++) fSum[v * w + k] += values[far * w + k]; }
  const out = values.slice();
  for (let v = 0; v < n; v++) {
    if (vertSharp[v] > 0 || sharpN[v] > 2 || !q[v]) continue;
    for (let k = 0; k < w; k++) { const o = v * w + k; out[o] = sharpN[v] === 2 ? (4 * values[o] + sharpEnd[o]) / 6 : (m[v] * m[v] * values[o] + 4 * eSum[o] + fSum[o]) / (m[v] * (m[v] + 5)); }
  }
  // The tip of a lone face is taken as the last step left it.
  for (let v = 0; v < n; v++) if (q[v] === 1 && sharpN[v] === 2) for (let k = v * w; k < v * w + w; k++) out[k] = values[k];
  return out;
}
/** Tips of lone faces, and points where more than two sharp edges meet, or two of which one is half sharp, stay from here on. */
function keepTips(sharpV, n, cells, sharpE, E) {
  const faces = new Int32Array(n); for (const c of cells) for (const i of c) faces[i]++;
  const edges = new Int32Array(n); const half = new Uint8Array(n); for (let e = 0; e < sharpE.length; e++) if (sharpE[e] > 0) for (const i of [E.ends[e * 2], E.ends[e * 2 + 1]]) { edges[i]++; if (sharpE[e] < FOR_EVER) half[i] = 1; }
  for (let i = 0; i < n; i++) if (sharpV[i] > 0 || edges[i] > 2 || (edges[i] === 2 && (faces[i] === 1 || (half[i] && faces[i] !== 4)))) sharpV[i] = FOR_EVER;
}
/**
 * The smooth surface of a mesh at the points of `cut`. faces: lists of points (they may be others than the mesh's: those of its UV map);
 * gives width numbers for each patch spot through put(face, corner, x, y, row). `held`: how often it is cut before what is left is taken for smooth.
 */
function smoothAt(values, w, n, faces, known, edgeSharp, vertSharp, level, limit, put, held = null) {
  const steps = held ?? level;
  let E = edgesOf(n, faces, known); let sharpE = edgeSharp(E); let sharpV = vertSharp(E, sharpE);
  let step = finer(values, w, n, faces, sharpE, sharpV, E);
  // After the first step each corner has its patch.
  let patches = []; const ne = E.sides.length;
  faces.forEach((list, f) => { const m = list.length; for (let k = 0; k < m; k++) patches.push({ f, k, g: [[list[k], n + E.find(list[k], list[(k + 1) % m])], [n + E.find(list[(k + m - 1) % m], list[k]), n + ne + f]] }); });
  let v = step.out; let size = step.total; let cells = patches.map((p) => [p.g[0][0], p.g[0][1], p.g[1][1], p.g[1][0]]);
  const next = (was, wasE, nOld) => { const T = edgesOf(size, cells); const s = new Float64Array(T.sides.length); for (let e = 0; e < wasE.sides.length; e++) { const mid = nOld + e; for (let k = 0; k < 2; k++) { const id = T.find(wasE.ends[e * 2 + k], mid); if (id !== undefined) s[id] = was.childEdge[e]; } } const vs = new Float64Array(size); vs.set(was.childVert); return [T, s, vs]; };
  let nOld = n; let sizeNow = level;
  const half = (x) => x > 0 && x < FOR_EVER;
  // Steps past the level are only worth it where sharpness, or the tip of a lone face, makes a difference.
  const tips = () => { const c = new Int32Array(n); for (const f of faces) for (const i of f) c[i]++; return c.some((x, i) => x === 1 && !(sharpV[i] > 0)); };
  const last = limit && steps > level && (sharpE.some(half) || sharpV.some(half) || tips()) ? steps : level; const letGo = Math.min(steps, last);
  for (let l = 1; ; l++) {
    const [T, s, vs] = next(step, E, nOld); E = T; sharpE = s; sharpV = vs;
    // Half sharp edges have done their work in the steps; from there on the surface is smooth.
    if (limit && l === letGo) { if (held !== null) keepTips(sharpV, size, cells, sharpE, E); for (const list of [sharpE, sharpV]) for (let i = 0; i < list.length; i++) if (half(list[i])) list[i] = 0; }
    if (l === last) break;
    const before = size; step = finer(v, w, size, cells, sharpE, sharpV, E); const nE = E.sides.length; const M = 2 ** (l - 1); let cell = 0;
    patches = patches.map((p) => { const g = Array.from({ length: 2 * M + 1 }, () => new Int32Array(2 * M + 1)); for (let y = 0; y <= M; y++) for (let x = 0; x <= M; x++) { g[y * 2][x * 2] = p.g[y][x]; if (x < M) g[y * 2][x * 2 + 1] = before + E.find(p.g[y][x], p.g[y][x + 1]); if (y < M) g[y * 2 + 1][x * 2] = before + E.find(p.g[y][x], p.g[y + 1][x]); } for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) g[y * 2 + 1][x * 2 + 1] = before + nE + cell++; return { ...p, g }; });
    v = step.out; size = step.total; nOld = before; cells = []; for (const p of patches) for (let y = 0; y < 2 * M; y++) for (let x = 0; x < 2 * M; x++) cells.push([p.g[y][x], p.g[y][x + 1], p.g[y + 1][x + 1], p.g[y + 1][x]]);
    sizeNow = l + 1;
  }
  if (limit) v = settled(v, w, size, cells, E, sharpE, sharpV);
  const M = 2 ** (level - 1); const skip = 2 ** (last - level);
  for (const p of patches) for (let y = 0; y <= M; y++) for (let x = 0; x <= M; x++) put(p.f, p.k, x, y, v, p.g[y * skip][x * skip] * w);
  return sizeNow;
}

// ─────────────── a mesh made finer
/**
 * smooth: null for flat, or { edgeCrease, vertCrease (0 to 1 each, by element), corners: keep the corners of open edges, limit, uv: how UV maps go }.
 */
export function subdivide(mesh, level, smooth = null) {
  if (level < 1 || (!mesh.topo.ne && !mesh.topo.nf)) return mesh;
  const t = mesh.topo; const C = cut(t, level); const { topo, M, N } = C; const p = positions(mesh); const inner = N - 1;
  const size = (f) => t.faceStart[f + 1] - t.faceStart[f]; const known = new Map();
  const share = (n, k, x, y) => { const key = ((n * 64 + k) * 1100 + x) * 1100 + y; let s = known.get(key); if (!s) { s = shares(n, k, x, y, M); known.set(key, s); } return s; };
  const total = topo.nv; const at = new Float64Array(total * 3); at.set(p);
  const along = (data, w, out) => { for (let e = 0; e < t.ne; e++) for (let i = 1; i < N; i++) for (let k = 0; k < w; k++) out[(t.nv + e * inner + i - 1) * w + k] = data[t.edges[e * 2] * w + k] * (1 - i / N) + (data[t.edges[e * 2 + 1] * w + k] * i) / N; };
  const patchPoints = (f, k, n, fn) => { for (let y = 1; y <= M; y++) for (let x = 1; x <= M; x++) if (!(y === M && x < M) || n === 4) fn(C.id(f, k, x, y), x, y); };
  const points = (data, w, out) => { along(data, w, out); for (let f = 0; f < t.nf; f++) { const n = size(f); const a = t.faceStart[f]; for (let k = 0; k < n; k++) patchPoints(f, k, n, (id, x, y) => { const s = share(n, k, x, y); for (let q = 0; q < w; q++) { let sum = 0; for (let i = 0; i < n; i++) sum += s[i] * data[t.cornerVert[a + i] * w + q]; out[id * w + q] = sum; } }); } };
  points(p, 3, at);
  /** Whole numbers on faces that are no quads: middles first, made whole, then what lies between those. */
  const stepped = (n, of, w, snap) => {
    const mids = Array.from({ length: n }, (_, k) => snap(Array.from({ length: w }, (_, q) => (of(k, q) + of((k + 1) % n, q)) / 2))); const middle = snap(Array.from({ length: w }, (_, q) => { let s = 0; for (let k = 0; k < n; k++) s += of(k, q); return s / n; }));
    return (k, x, y, q) => { const [a, b] = [x / M, y / M]; return (1 - a) * (1 - b) * of(k, q) + a * (1 - b) * mids[k][q] + a * b * middle[q] + (1 - a) * b * mids[(k + n - 1) % n][q]; };
  };
  const inSteps = (data, w, out, snap) => {
    for (let f = 0; f < t.nf; f++) {
      const n = size(f); if (n === 4) continue; const a = t.faceStart[f]; const at = stepped(n, (k, q) => data[t.cornerVert[a + k] * w + q], w, snap);
      const write = (k, x, y) => { const id = C.id(f, k, x, y); for (let q = 0; q < w; q++) out[id * w + q] = at(k, x, y, q); };
      for (let k = 0; k < n; k++) { patchPoints(f, k, n, (_, x, y) => write(k, x, y)); const e = t.cornerEdge[a + k]; if (t.cornerFace[t.edgeCorners.items[t.edgeCorners.start[e]]] === f) for (let x = 1; x <= M; x++) { write(k, x, 0); if (x < M) write((k + 1) % n, 0, x); } }
    }
  };
  if (smooth) {
    const faces = Array.from({ length: t.nf }, (_, f) => Array.from(t.cornerVert.subarray(t.faceStart[f], t.faceStart[f + 1]))); const used = new Int32Array(t.nv); for (const l of faces) for (const v of l) used[v]++;
    const held = new Uint8Array(t.nv); for (let e = 0; e < t.ne; e++) if (t.edgeCorners.start[e + 1] === t.edgeCorners.start[e]) held[t.edges[e * 2]] = held[t.edges[e * 2 + 1]] = 1;
    const sharp = (c) => (c >= 1 ? FOR_EVER : c * c * 10); const together = (a, b) => (a + b >= 10 ? FOR_EVER : a + b); const faceEdges = []; const which = []; for (let e = 0; e < t.ne; e++) if (t.edgeCorners.start[e + 1] > t.edgeCorners.start[e]) { faceEdges.push(t.edges[e * 2], t.edges[e * 2 + 1]); which.push(e); }
    // A point with two edges is as sharp as the softer of them.
    const least = new Float64Array(t.nv).fill(9); const at2 = new Int32Array(t.nv); for (let e = 0; e < which.length; e++) for (const v of [faceEdges[e * 2], faceEdges[e * 2 + 1]]) { at2[v]++; least[v] = Math.min(least[v], smooth.edgeCrease?.[which[e]] ?? 0); } for (let v = 0; v < t.nv; v++) if (at2[v] !== 2 || least[v] === 9) least[v] = 0;
    const edgeSharp = Float64Array.from(which, (e) => sharp(smooth.edgeCrease?.[e] ?? 0)); const vertSharp = Float64Array.from({ length: t.nv }, (_, v) => (held[v] || (smooth.corners && used[v] === 1) ? FOR_EVER : together(sharp(smooth.vertCrease?.[v] ?? 0), sharp(least[v]))));
    const known = new Map(which.map((e, i) => [pairKey(t, t.edges[e * 2], t.edges[e * 2 + 1]), edgeSharp[i]])); smooth = { ...smooth, sharp: { vert: (v) => vertSharp[v], edge: (a, b) => known.get(pairKey(t, a, b)) ?? 0 } };
    smoothAt(p, 3, t.nv, faces, faceEdges, (E) => Float64Array.from(E.sides, (s, i) => (s.length === 2 ? edgeSharp[i] : FOR_EVER)), () => vertSharp.slice(), level, smooth.limit, (f, k, x, y, v, o) => { const id = C.id(f, k, x, y) * 3; at[id] = v[o]; at[id + 1] = v[o + 1]; at[id + 2] = v[o + 2]; }, smooth.steps);
    looseEdges(t, p, at, N);
  }
  const attrs = new Map([['position', attrOf('POINT', 'VECTOR', at)]]);
  for (const [name, a] of mesh.attrs) {
    if (name === 'position' || name === 'custom_normal') continue; const mix = a.domain === 'POINT' || a.domain === 'CORNER' ? mixing(a) : null; const w = mix ? mix.w : WIDTH[a.type]; const from = mix?.data;
    if (a.domain === 'POINT') { const out = new Float64Array(total * w); out.set(from); points(from, w, out); if (mix.snap) inSteps(from, w, out, mix.snap); attrs.set(name, { ...a, data: mix.back(out) }); continue; }
    if (a.domain === 'EDGE') { const out = column(a.type, topo.ne); for (let e = 0; e < topo.ne; e++) if (C.oldEdge[e] >= 0) for (let k = 0; k < w; k++) out[e * w + k] = a.data[C.oldEdge[e] * w + k]; attrs.set(name, { ...a, data: out }); continue; }
    if (a.domain === 'FACE') { const out = column(a.type, topo.nf); for (let f = 0; f < topo.nf; f++) for (let k = 0; k < w; k++) out[f * w + k] = a.data[C.face[f] * w + k]; attrs.set(name, { ...a, data: out }); continue; }
    const out = new Float64Array(topo.nc * w); const round = smooth && a.as === 'FLOAT2' && smooth.uv !== 'NONE' ? smoothCorners(t, from, w, level, smooth) : null;
    let at = null; let atOf = -1;
    for (let f = 0; f < topo.nf; f++) {
      const g = C.face[f]; const n = size(g); const b = t.faceStart[g]; const [k0, x0, y0] = [C.spots[f * 3], C.spots[f * 3 + 1], C.spots[f * 3 + 2]];
      for (let c = 0; c < 4; c++) {
        let [k, x, y] = [k0, x0 + (c === 1 || c === 2 ? 1 : 0), y0 + (c > 1 ? 1 : 0)];
        if (k < 0) [k, x, y] = x0 < M && y0 < M ? [0, x, y] : y0 < M ? [1, y, N - x] : x0 >= M ? [2, N - x, N - y] : [3, N - y, x];
        if (round) { const r = round(g, k, x, y); for (let q = 0; q < w; q++) out[(f * 4 + c) * w + q] = r[q]; continue; }
        if (mix.snap && n !== 4) { if (atOf !== g) { atOf = g; at = stepped(n, (i, q) => from[(b + i) * w + q], w, mix.snap); } for (let q = 0; q < w; q++) out[(f * 4 + c) * w + q] = at(k, x, y, q); continue; }
        const s = share(n, k, x, y); for (let q = 0; q < w; q++) { let sum = 0; for (let i = 0; i < n; i++) sum += s[i] * from[(b + i) * w + q]; out[(f * 4 + c) * w + q] = sum; }
      }
    }
    attrs.set(name, { ...a, data: mix.back(out) });
  }
  return { kind: 'mesh', topo, attrs, materials: mesh.materials, extra: null };
}
/** Edges without faces bend through the ones beside them. */
function looseEdges(t, p, at, N) {
  const ec = t.edgeCorners; const loose = (e) => ec.start[e] === ec.start[e + 1]; const ve = t.vertEdges;
  const beyond = (e, v) => { let found = -1; let n = 0; for (let k = ve.start[v]; k < ve.start[v + 1]; k++) { const o = ve.items[k]; if (o === e) continue; n++; found = o; } return n === 1 ? (t.edges[found * 2] === v ? t.edges[found * 2 + 1] : t.edges[found * 2]) : -1; };
  const P = (v) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];
  const spline = (a, b, c, d, u) => { const w = [(1 - u) ** 3 / 6, (3 * u ** 3 - 6 * u * u + 4) / 6, (-3 * u ** 3 + 3 * u * u + 3 * u + 1) / 6, u ** 3 / 6]; return [0, 1, 2].map((k) => a[k] * w[0] + b[k] * w[1] + c[k] * w[2] + d[k] * w[3]); };
  const ends = new Map();
  for (let e = 0; e < t.ne; e++) {
    if (!loose(e)) continue; const [a, b] = [t.edges[e * 2], t.edges[e * 2 + 1]]; const [B, D] = [P(a), P(b)]; const [x, y] = [beyond(e, a), beyond(e, b)];
    const A = x < 0 ? B.map((v, k) => 2 * v - D[k]) : P(x); const F = y < 0 ? D.map((v, k) => 2 * v - B[k]) : P(y);
    for (let i = 1; i < N; i++) at.set(spline(A, B, D, F, i / N), (t.nv + e * (N - 1) + i - 1) * 3);
    ends.set(a, spline(A, B, D, F, 0)); ends.set(b, spline(A, B, D, F, 1));
  }
  for (const [v, q] of ends) at.set(q, v * 3);
}
const pairKey = (t, a, b) => (a < b ? a * t.nv + b : b * t.nv + a);
/** A map over the faces' corners, smoothed as a flat mesh of its own. */
function smoothCorners(t, data, w, level, smooth) {
  // Corners at one vertex with the same values are one point of it.
  const ids = new Int32Array(t.nc); const points = []; const vc = t.vertCorners; const pieces = new Int32Array(t.nv);
  for (let v = 0; v < t.nv; v++) { const here = []; for (let i = vc.start[v]; i < vc.start[v + 1]; i++) { const c = vc.items[i]; let hit = here.find((h) => { for (let k = 0; k < w; k++) if (data[h.c * w + k] !== data[c * w + k]) return false; return true; }); if (!hit) { hit = { c, id: points.length }; points.push(c); here.push(hit); } ids[c] = hit.id; } pieces[v] = here.length; }
  const n = points.length; const values = new Float64Array(n * w); points.forEach((c, i) => { for (let k = 0; k < w; k++) values[i * w + k] = data[c * w + k]; });
  const faces = Array.from({ length: t.nf }, (_, f) => Array.from(ids.subarray(t.faceStart[f], t.faceStart[f + 1]))); const used = new Int32Array(n); for (const l of faces) for (const v of l) used[v]++;
  const keep = smooth.uv; const seen = new Map();
  const sharpV = (E) => Float64Array.from({ length: n }, (_, i) => {
    const v = t.cornerVert[points[i]]; const open = isOpen(E, i); const soft = smooth.sharp.vert(v); if (!open) return soft;
    if (keep === 'PRESERVE_BOUNDARIES') return FOR_EVER; if (keep === 'SMOOTH_ALL') return soft;
    if (used[i] === 1) return FOR_EVER; if (keep === 'PRESERVE_CORNERS') return soft;
    if (pieces[v] > 2) return FOR_EVER; return keep === 'PRESERVE_CORNERS_JUNCTIONS_AND_CONCAVE' && pieces[v] === 2 && vc.start[v + 1] - vc.start[v] - used[i] === 1 ? FOR_EVER : soft;
  });
  let open = null; const isOpen = (E, i) => { if (!open) { open = new Uint8Array(n); E.sides.forEach((s, e) => { if (s.length !== 2) { open[E.ends[e * 2]] = 1; open[E.ends[e * 2 + 1]] = 1; } }); } return open[i]; };
  const M = 2 ** (level - 1); smoothAt(values, w, n, faces, null, (E) => Float64Array.from(E.sides, (s, e) => (s.length === 2 ? smooth.sharp.edge(t.cornerVert[points[E.ends[e * 2]]], t.cornerVert[points[E.ends[e * 2 + 1]]]) : FOR_EVER)), sharpV, level, smooth.limit, (f, k, x, y, v, o) => { seen.set(((t.faceStart[f] + k) * (M + 1) + x) * (M + 1) + y, v.slice(o, o + w)); }, smooth.steps);
  return (f, k, x, y) => seen.get(((t.faceStart[f] + k) * (M + 1) + x) * (M + 1) + y);
}
