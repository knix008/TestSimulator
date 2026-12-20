// Laying a piece of surface flat: least squares conformal maps over its triangles, each wanting its own corner angles kept.

/** How a face is cut to be laid flat: anything but a triangle by `clip(face)`, the well shaped triangles of the polygon as seen along its normal. Corner numbers. */
export const cutsOf = (face, clip) => (face.length === 3 ? [[0, 1, 2]] : clip(face));
const cornerAngle = (a, b, c) => { let [x, y, z] = [0, 0, 0]; for (let k = 0; k < 3; k++) { const [p, q] = [b[k] - a[k], c[k] - a[k]]; x += p * q; y += p * p; z += q * q; } return y * z ? Math.acos(Math.max(-1, Math.min(1, x / Math.sqrt(y * z)))) : Math.PI / 3; };
/** The two points that hold a piece: its ends along the axis it is longest in, at their places as seen from one side. */
function holders(position, order = null) {
  const list = order ?? position.map((_, i) => position.length - 1 - i); const low = [list[0], list[0], list[0]]; const high = [...low];
  for (const i of list) for (let k = 0; k < 3; k++) { const x = position[i][k]; if (x < position[low[k]][k]) low[k] = i; if (x > position[high[k]][k]) high[k] = i; }
  let dim = 0; for (let k = 1; k < 3; k++) if (position[high[k]][k] - position[low[k]][k] > position[high[dim]][dim] - position[low[dim]][dim]) dim = k;
  return seen(position, low[dim], high[dim]);
}
/** Two points at their places seen along the axis they lie closest together in. */
function seen(position, a, b) {
  const d = [0, 1, 2].map((k) => Math.abs(position[a][k] - position[b][k]));
  const x = d[0] > d[1] && d[0] > d[2] ? 0 : d[1] > d[2] ? 1 : 2; const y = [0, 1, 2].filter((k) => k !== x).sort((p, q) => d[q] - d[p] || p - q)[0];
  const [u, v] = x === 2 ? [1, 0] : [0, 1]; const at = (i) => { const r = [0, 0]; r[u] = position[i][x]; r[v] = position[i][y]; return r; };
  return new Map([[a, at(a)], [b, at(b)]]);
}
/**
 * triangles: three point numbers each; position: the points in space; angles: three for each triangle (those in space when left out); held: points with a place
 * of their own (two ends of the piece when there are fewer, the first ones in `order` where several lie as far out). Gives [[u, v], …] by point.
 */
export function layFlat(triangles, position, { angles = null, held = null, order = null } = {}) {
  const n = position.length; const pins = held?.size >= 2 ? held : holders(position, order); const index = new Int32Array(n).fill(-1); let free = 0; for (let i = 0; i < n; i++) if (!pins.has(i)) index[i] = free++;
  const angle = (a, b, c) => cornerAngle(position[a], position[b], position[c]);
  const rows = []; const wr = []; const wi = [];
  triangles.forEach((tri, t) => {
    let ids = [...tri]; let a = angles ? Array.from(angles.slice(t * 3, t * 3 + 3)) : [angle(tri[0], tri[1], tri[2]), angle(tri[1], tri[2], tri[0]), angle(tri[2], tri[0], tri[1])]; let s = a.map(Math.sin); const most = Math.max(...s);
    // The corner with the greatest sine comes last.
    while (s[2] !== most) { ids = [ids[2], ids[0], ids[1]]; a = [a[2], a[0], a[1]]; s = [s[2], s[0], s[1]]; }
    const ratio = s[2] ? s[1] / s[2] : 1; const [c, i] = [Math.cos(a[0]) * ratio, s[0] * ratio];
    rows.push(...ids); wr.push(c - 1, -c, 1); wi.push(i, -i, 0);
  });
  // Normal equations, by rows of neighbours.
  const near = Array.from({ length: free }, () => new Map()); const right = new Float64Array(free * 2); const put = (m, j, re, im) => { const was = m.get(j); if (was) { was[0] += re; was[1] += im; } else m.set(j, [re, im]); };
  for (let t = 0; t < rows.length; t += 3) for (let k = 0; k < 3; k++) { const row = index[rows[t + k]]; if (row < 0) continue; for (let l = 0; l < 3; l++) {
    const re = wr[t + k] * wr[t + l] + wi[t + k] * wi[t + l]; const im = wr[t + k] * wi[t + l] - wi[t + k] * wr[t + l]; const col = index[rows[t + l]];
    if (col >= 0) put(near[row], col, re, im); else { const [u, v] = pins.get(rows[t + l]); right[row * 2] -= re * u - im * v; right[row * 2 + 1] -= re * v + im * u; }
  } }
  const x = exactly(near, right, free) ?? nearly(near, right, free); return position.map((_, i) => (index[i] < 0 ? [...pins.get(i)] : [x[index[i] * 2], x[index[i] * 2 + 1]]));
}
/**
 * The answer to a Hermitian, positive system by taking it apart, its points numbered so that neighbours lie close together; null when that would be too much work.
 * Long strips grow and shrink so much along the way that steps towards the answer would not get there.
 */
function exactly(near, right, n) {
  if (!n) return new Float64Array(0); const order = []; const place = new Int32Array(n).fill(-1);
  const breadth = (from, seen) => { const list = [from]; seen[from] = 1; for (let i = 0; i < list.length; i++) for (const j of [...near[list[i]].keys()].filter((k) => !seen[k]).sort((a, b) => near[a].size - near[b].size)) { seen[j] = 1; list.push(j); } return list; };
  const done = new Uint8Array(n); for (let i = 0; i < n; i++) if (!done[i]) { const far = breadth(breadth(i, done.slice()).at(-1), done); order.push(...far); } order.reverse(); order.forEach((i, k) => { place[i] = k; });
  const first = Int32Array.from(order, (i, k) => Math.min(k, ...[...near[i].keys()].map((j) => place[j]))); const start = new Float64Array(n + 1); let work = 0; for (let k = 0; k < n; k++) { const w = k - first[k] + 1; start[k + 1] = start[k] + w; work += w * w; } if (work > 1.5e9 || start[n] > 2e7) return null;
  const re = new Float64Array(start[n]); const im = new Float64Array(start[n]); const x = new Float64Array(n * 2);
  order.forEach((i, k) => { for (const [j, [a, b]] of near[i]) { const l = place[j]; if (l <= k) { re[start[k] + l - first[k]] = a; im[start[k] + l - first[k]] = b; } } });
  for (let k = 0; k < n; k++) {
    const f = first[k]; const row = start[k] - f;
    for (let l = f; l <= k; l++) { const g = Math.max(f, first[l]); const other = start[l] - first[l]; let [a, b] = [re[row + l], im[row + l]]; for (let m = g; m < l; m++) { const [p, q, u, v] = [re[row + m], im[row + m], re[other + m], im[other + m]]; a -= p * u + q * v; b -= q * u - p * v; } if (l < k) { const d = re[other + l]; re[row + l] = a / d; im[row + l] = b / d; } else { if (!(a > 0)) return null; re[row + k] = Math.sqrt(a); im[row + k] = 0; } }
    let [a, b] = [right[order[k] * 2], right[order[k] * 2 + 1]]; for (let m = f; m < k; m++) { const [p, q, u, v] = [re[row + m], im[row + m], x[m * 2], x[m * 2 + 1]]; a -= p * u - q * v; b -= p * v + q * u; } x[k * 2] = a / re[row + k]; x[k * 2 + 1] = b / re[row + k];
  }
  for (let k = n - 1; k >= 0; k--) { const row = start[k] - first[k]; x[k * 2] /= re[row + k]; x[k * 2 + 1] /= re[row + k]; const [u, v] = [x[k * 2], x[k * 2 + 1]]; for (let m = first[k]; m < k; m++) { const [p, q] = [re[row + m], im[row + m]]; x[m * 2] -= p * u + q * v; x[m * 2 + 1] -= p * v - q * u; } }
  const out = new Float64Array(n * 2); order.forEach((i, k) => { out[i * 2] = x[k * 2]; out[i * 2 + 1] = x[k * 2 + 1]; }); return out;
}
/** The same by conjugate gradients, the diagonal divided out. */
function nearly(near, right, n) {
  const start = new Int32Array(n + 1); near.forEach((m, i) => { start[i + 1] = start[i] + m.size; }); const col = new Int32Array(start[n]); const val = new Float64Array(start[n] * 2); const diag = new Float64Array(n).fill(1);
  near.forEach((m, i) => { let k = start[i]; for (const [j, [re, im]] of m) { col[k] = j; val[k * 2] = re; val[k * 2 + 1] = im; if (j === i && re > 0) diag[i] = re; k++; } });
  const apply = (p, q) => { for (let i = 0; i < n; i++) { let [re, im] = [0, 0]; for (let k = start[i]; k < start[i + 1]; k++) { const [a, b, u, v] = [val[k * 2], val[k * 2 + 1], p[col[k] * 2], p[col[k] * 2 + 1]]; re += a * u - b * v; im += a * v + b * u; } q[i * 2] = re; q[i * 2 + 1] = im; } };
  const x = new Float64Array(n * 2); const r = Float64Array.from(right); const z = new Float64Array(n * 2); const q = new Float64Array(n * 2); const ease = () => { for (let i = 0; i < n; i++) { z[i * 2] = r[i * 2] / diag[i]; z[i * 2 + 1] = r[i * 2 + 1] / diag[i]; } }; const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  ease(); const p = z.slice(); let rz = dot(r, z); const enough = rz * 1e-24;
  for (let k = 0; k < Math.min(20000, n * 8 + 100) && rz > enough; k++) { apply(p, q); const down = dot(p, q); if (!(down > 0)) break; const a = rz / down; for (let i = 0; i < x.length; i++) { x[i] += a * p[i]; r[i] -= a * q[i]; } ease(); const now = dot(r, z); const b = now / rz; rz = now; for (let i = 0; i < p.length; i++) p[i] = z[i] + b * p[i]; }
  return x;
}
/** The answer x to a Hermitian, positive system, rows as Maps of column → [re, im]: pairs re, im. */
export const settle = (near, right, n) => exactly(near, right, n) ?? nearly(near, right, n);
const between = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** The rims of a piece, each a ring of points. */
export function rims(triangles) {
  const open = new Map(); for (const [a, b, c] of triangles) for (const [p, q] of [[a, b], [b, c], [c, a]]) { if (open.get(q)?.delete(p)) continue; if (!open.has(p)) open.set(p, new Set()); open.get(p).add(q); }
  const out = []; for (const [first, ways] of open) while (ways.size) { const ring = []; let at = first; for (;;) { const next = open.get(at)?.values().next().value; if (next === undefined) break; open.get(at).delete(next); ring.push(at); at = next; if (at === first) break; } out.push(ring); }
  return out;
}
const rimLength = (ring, points) => ring.reduce((s, p, i) => s + between(points[p], points[ring[(i + 1) % ring.length]]), 0);
/** Triangles for the holes of a piece, all rims but the longest: each time the point with the least room left round it is closed over. */
export function patches(triangles, rings, points) {
  const out = []; if (rings.length < 2) return out; const outer = rings.reduce((a, b) => (rimLength(b, points) > rimLength(a, points) ? b : a));
  const used = new Float64Array(points.length); const count = (tri) => tri.forEach((a, k) => { used[a] += cornerAngle(points[a], points[tri[(k + 1) % 3]], points[tri[(k + 2) % 3]]); }); triangles.forEach(count);
  for (const ring of rings) {
    if (ring === outer) continue; const left = [...ring];
    while (left.length > 2) { let at = 0; let least = Infinity; left.forEach((i, k) => { const room = 2 * Math.PI - used[i]; if (room < least) { least = room; at = k; } }); const n = left.length; const tri = [left[(at + 1) % n], left[at], left[(at + n - 1) % n]]; out.push(tri); count(tri); left.splice(at, 1); }
  }
  return out;
}
/** A flat piece made as large as it is in space, the right way up. */
function evenSize(flat, triangles, points) {
  let [there, here] = [0, 0]; for (const [a, b, c] of triangles) { const [p, q, r] = [points[a], points[b], points[c]]; const [u, v] = [q.map((x, k) => x - p[k]), r.map((x, k) => x - p[k])]; there += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]); const [f, g, h] = [flat[a], flat[b], flat[c]]; here += (g[0] - f[0]) * (h[1] - f[1]) - (g[1] - f[1]) * (h[0] - f[0]); }
  const s = here ? Math.sqrt(there / Math.abs(here)) : 1; for (const p of flat) { p[0] *= s; p[1] *= here < 0 ? -s : s; }
}
const BUCKETS = [1, 3, 5, 11, 17, 37, 67, 131, 257, 521, 1031, 2053, 4099, 8209, 16411, 32771, 65537, 131101, 262147, 524309, 1048583, 2097169, 4194319, 8388617, 16777259, 33554467, 67108879, 134217757, 268435459];
/** Triangles in the order in which a table of buckets, kept by face number and grown when it is three times full, gives them back. It settles which of several equal ends holds a piece. */
export function tabled(keys) {
  const n = keys.length; const next = new Int32Array(n).fill(-1); let step = 0; let size = 1; let bucket = new Int32Array(1).fill(-1); let first = -1; let held = 0;
  const put = (i) => { const h = keys[i] % size; const b = bucket[h]; if (b < 0) { bucket[h] = i; next[i] = first; first = i; } else { next[i] = next[b]; next[b] = i; } held++; };
  for (let i = 0; i < n; i++) { put(i); if (held <= size * 3 || step + 1 >= BUCKETS.length) continue; size = BUCKETS[++step]; bucket = new Int32Array(size).fill(-1); let at = first; first = -1; held = 0; while (at >= 0) { const then = next[at]; put(at); at = then; } }
  const out = new Int32Array(n); let k = 0; for (let i = first; i >= 0; i = next[i]) out[k++] = i; return out;
}
/**
 * A surface laid flat along its seams. t: { nf, nc, faceStart, cornerVert, cornerEdge, cornerFace }; list: the faces; seam(edge): whether it is cut there; position(vert);
 * angle: whether the corner angles of a flat layout are found first (the angle based way). Gives [{ faces, uv: Map(corner → [u, v]) }], without the parts that close up
 * on themselves, which cannot lie flat. Every part is as large as it is in space, but one with two or more points held (`pinned(corner)`: their places) lies between those.
 * fill: holes count as surface. better(flat, part): the layout made better still, part: { triangles, whole, points, verts, held }.
 */
export function unfold(t, list, seam, position, { angle = true, clip = null, pinned = null, fill = true, better = null }) {
  const on = new Uint8Array(t.nf); for (const f of list) on[f] = 1; const to = Int32Array.from({ length: t.nc }, (_, i) => i); const root = (c) => { while (to[c] !== c) { to[c] = to[to[c]]; c = to[c]; } return c; };
  const part = Int32Array.from({ length: t.nf }, (_, i) => i); const rootF = (f) => { while (part[f] !== f) { part[f] = part[part[f]]; f = part[f]; } return f; };
  const next = (c) => { const f = t.cornerFace[c]; return c + 1 === t.faceStart[f + 1] ? t.faceStart[f] : c + 1; };
  const sides = new Map(); for (const f of list) for (let c = t.faceStart[f]; c < t.faceStart[f + 1]; c++) { const e = t.cornerEdge[c]; if (sides.has(e)) sides.get(e).push(c); else sides.set(e, [c]); }
  const open = new Set(); const join = (a, b) => { const [p, q] = [root(a), root(b)]; if (p !== q) to[Math.max(p, q)] = Math.min(p, q); };
  for (const [e, at] of sides) {
    if (at.length !== 2 || seam(e)) { for (const c of at) open.add(t.cornerFace[c]); continue; }
    const [a, b] = at; const flip = t.cornerVert[a] !== t.cornerVert[b]; join(a, flip ? next(b) : b); join(next(a), flip ? b : next(b)); const [p, q] = [rootF(t.cornerFace[a]), rootF(t.cornerFace[b])]; if (p !== q) part[Math.max(p, q)] = Math.min(p, q);
  }
  const parts = new Map(); for (const f of list) { const r = rootF(f); if (parts.has(r)) parts.get(r).push(f); else parts.set(r, [f]); }
  // A cut of a single edge: both sides have the same two points.
  const slit = (c) => { const at = sides.get(t.cornerEdge[c]); if (at.length !== 2 || !seam(t.cornerEdge[c])) return false; const [a, b] = at; const flip = t.cornerVert[a] !== t.cornerVert[b]; return root(a) === root(flip ? next(b) : b) && root(next(a)) === root(flip ? b : next(b)); };
  // Without a way to cut them, polygons are fans round the corner that gives the shortest lines.
  const fan = (f) => { const a = t.faceStart[f]; const n = t.faceStart[f + 1] - a; const at = Array.from({ length: n }, (_, i) => position(t.cornerVert[a + i])); let [best, least] = [0, Infinity]; for (let i = 0; i < n; i++) { let s = 0; for (let k = 2; k < n - 1; k++) s += between(at[i], at[(i + k) % n]); if (s < least - 1e-9) { least = s; best = i; } } return Array.from({ length: n - 2 }, (_, k) => [best, (best + k + 1) % n, (best + k + 2) % n]); };
  const cuts = new Map(); for (const f of list) cuts.set(f, cutsOf({ length: t.faceStart[f + 1] - t.faceStart[f] }, () => (clip ?? fan)(f)));
  const all = list.flatMap((f) => cuts.get(f).map((tri) => tri.map((k) => t.faceStart[f] + k))); const turn = Array.from(tabled(list.flatMap((f) => cuts.get(f).map(() => f))), (i) => all[i]);
  const out = [];
  for (const faces of parts.values()) {
    if (!faces.some((f) => open.has(f))) continue;
    const ids = new Map(); const points = []; const verts = [];
    const of = (c) => { const r = root(c); let i = ids.get(r); if (i === undefined) { i = points.length; ids.set(r, i); points.push(position(t.cornerVert[c])); verts.push(t.cornerVert[c]); } return i; };
    const triangles = []; for (const f of faces) { const corners = Array.from({ length: t.faceStart[f + 1] - t.faceStart[f] }, (_, k) => of(t.faceStart[f] + k)); for (const tri of cuts.get(f)) triangles.push(tri.map((k) => corners[k])); }
    const rings = rims(triangles); const whole = fill ? [...triangles, ...patches(triangles, rings, points)] : triangles;
    const held = new Map(); if (pinned) for (const f of faces) for (let c = t.faceStart[f]; c < t.faceStart[f + 1]; c++) { const at = pinned(c); if (at && !held.has(of(c))) held.set(of(c), at); }

    const rim = new Set(rings.reduce((a, b) => (rimLength(b, points) > rimLength(a, points) ? b : a), rings[0] ?? [])); for (const f of faces) for (let c = t.faceStart[f]; c < t.faceStart[f + 1]; c++) if (slit(c)) { rim.add(of(c)); rim.add(of(next(c))); }
    if (!fill) for (const ring of rings) for (const p of ring) rim.add(p);
    const order = []; if (held.size < 2) { const seen = new Uint8Array(points.length); const here = rootF(faces[0]); for (const tri of turn) if (rootF(t.cornerFace[tri[0]]) === here) for (const c of tri) { const i = of(c); if (!seen[i]) { seen[i] = 1; order.push(i); } } order.reverse(); }
    let flat = layFlat(whole, points, { angles: angle ? flatCorners(whole, points, rim) : null, held, order: order.length ? order : null }); if (held.size < 2) evenSize(flat, triangles, points); if (better) { flat = better(flat, { triangles, whole, points, verts, held }); if (held.size < 2) evenSize(flat, triangles, points); }
     const uv = new Map(); for (const f of faces) for (let c = t.faceStart[f]; c < t.faceStart[f + 1]; c++) uv.set(c, [...flat[of(c)]]);
    out.push({ faces, uv, held: held.size });
  }
  return out;
}
/**
 * Angles for a flat layout as near as may be to those in space: each triangle's make half a turn, those round an inner point a whole one, and the sines round it
 * come out the same both ways, so that its spokes meet. Steps until little is left; null when they do not settle, and the angles in space have to do.
 * `open`: the points on a rim.
 */
export function flatCorners(triangles, points, open) {
  const T = triangles.length; const n = T * 3; const [least, most] = [Math.PI / 180, (179 * Math.PI) / 180]; const want = new Float64Array(n); const round = points.map(() => []);
  triangles.forEach((tri, t) => tri.forEach((p, k) => { want[t * 3 + k] = Math.max(least, Math.min(most, cornerAngle(points[p], points[tri[(k + 1) % 3]], points[tri[(k + 2) % 3]]))); round[p].push(t * 3 + k); }));
  const ease = want.map((b) => (b * b) / 2); const inner = round.filter((list, p) => list.length && !open.has(p)); for (const list of inner) { const s = (2 * Math.PI) / list.reduce((a, c) => a + want[c], 0); for (const c of list) want[c] *= s; }
  const after = (c) => (c % 3 === 2 ? c - 2 : c + 1); const before = (c) => (c % 3 ? c - 1 : c + 2); const x = want.slice(); const I = inner.length; const C = T + I * 2; const held = new Float64Array(C);
  // The sines' part of each inner point: what moving an angle does to the difference of the two products.
  const pull = inner.map((list) => ({ list, a: new Float64Array(list.length), b: new Float64Array(list.length) })); const sines = new Float64Array(I);
  const ready = () => pull.forEach((q, i) => {
    const [s1, s2] = [q.list.map((c) => Math.sin(x[after(c)])), q.list.map((c) => Math.sin(x[before(c)]))]; const rest = (s, k) => s.reduce((p, v, j) => (j === k ? p : p * v), 1);
    q.list.forEach((c, k) => { q.a[k] = rest(s1, k) * Math.cos(x[after(c)]); q.b[k] = -rest(s2, k) * Math.cos(x[before(c)]); }); sines[i] = rest(s1, -1) - rest(s2, -1);
  });
  const down = (v, out) => { for (let t = 0; t < T; t++) out[t] = v[t * 3] + v[t * 3 + 1] + v[t * 3 + 2]; pull.forEach((q, i) => { let [a, b] = [0, 0]; q.list.forEach((c, k) => { a += v[c]; b += q.a[k] * v[after(c)] + q.b[k] * v[before(c)]; }); out[T + i] = a; out[T + I + i] = b; }); };
  const up = (v, out) => { for (let t = 0; t < T; t++) out[t * 3] = out[t * 3 + 1] = out[t * 3 + 2] = v[t]; pull.forEach((q, i) => q.list.forEach((c, k) => { out[c] += v[T + i]; out[after(c)] += v[T + I + i] * q.a[k]; out[before(c)] += v[T + I + i] * q.b[k]; })); };
  const g = new Float64Array(n); const off = new Float64Array(C); const tmp = new Float64Array(n); const [r, p, q, z] = Array.from({ length: 4 }, () => new Float64Array(C)); const diag = new Float64Array(C); const enough = 1e-3;
  for (let step = 0; step < 20; step++) {
    ready(); up(held, g); for (let c = 0; c < n; c++) g[c] += (x[c] - want[c]) / ease[c];
    for (let t = 0; t < T; t++) off[t] = x[t * 3] + x[t * 3 + 1] + x[t * 3 + 2] - Math.PI; pull.forEach((o, i) => { off[T + i] = o.list.reduce((a, c) => a + x[c], -2 * Math.PI); off[T + I + i] = sines[i]; });
    let left = 0; for (const v of g) left += v * v; for (const v of off) left += v * v; if (!Number.isFinite(left)) return null; if (step && left < enough) return x;
    // What the conditions need (d), then what that does to the angles.
    for (let t = 0; t < T; t++) diag[t] = ease[t * 3] + ease[t * 3 + 1] + ease[t * 3 + 2]; pull.forEach((o, i) => { let [a, b] = [0, 0]; o.list.forEach((c, k) => { a += ease[c]; b += o.a[k] ** 2 * ease[after(c)] + o.b[k] ** 2 * ease[before(c)]; }); diag[T + i] = a; diag[T + I + i] = b || 1; });
    for (let c = 0; c < n; c++) tmp[c] = g[c] * ease[c]; down(tmp, r); for (let c = 0; c < C; c++) r[c] = off[c] - r[c]; const d = new Float64Array(C); let rz = 0; for (let c = 0; c < C; c++) { z[c] = r[c] / diag[c]; p[c] = z[c]; rz += r[c] * z[c]; } const stop = rz * 1e-26;
    for (let k = 0; k < C * 6 + 50 && rz > stop; k++) { up(p, tmp); for (let c = 0; c < n; c++) tmp[c] *= ease[c]; down(tmp, q); let pq = 0; for (let c = 0; c < C; c++) pq += p[c] * q[c]; if (!(pq > 0)) break; const a = rz / pq; let next = 0; for (let c = 0; c < C; c++) { d[c] += a * p[c]; r[c] -= a * q[c]; z[c] = r[c] / diag[c]; next += r[c] * z[c]; } const b = next / rz; rz = next; for (let c = 0; c < C; c++) p[c] = z[c] + b * p[c]; }
    up(d, tmp); for (let c = 0; c < n; c++) x[c] = Math.max(0, Math.min(Math.PI, x[c] - (g[c] + tmp[c]) * ease[c])); for (let c = 0; c < C; c++) held[c] += d[c];
  }
  return null;
}
