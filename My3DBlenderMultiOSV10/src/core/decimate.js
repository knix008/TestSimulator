// Fewer faces: edges closed one after the other where that changes the shape least, flat parts made one face each, or a subdivision taken back.
import { assemble } from './assemble.js';
import { edgeKey, edgeMap, faceNormal, v3 } from './mesh.js';
import { fromAppMesh } from './gn/geometry.js';
import { triangulated } from './gn/nodes-topology.js';
import { angleNormals } from './shrink.js';

/** Numbered things by their cost, the lowest first. Which of equals comes first follows from how the heap is moved: put in at the end, taken out over the top. */
export class Queue {
  constructor() { this.heap = []; this.place = new Map(); this.cost = new Map(); }
  less(a, b) { return this.cost.get(a) < this.cost.get(b); }
  swap(i, j) { const h = this.heap; [h[i], h[j]] = [h[j], h[i]]; this.place.set(h[i], i); this.place.set(h[j], j); }
  up(i) { while (i && this.less(this.heap[i], this.heap[(i - 1) >> 1])) { this.swap(i, (i - 1) >> 1); i = (i - 1) >> 1; } return i; }
  down(i) { for (;;) { const [l, r] = [i * 2 + 1, i * 2 + 2]; let m = i; if (l < this.heap.length && this.less(this.heap[l], this.heap[m])) m = l; if (r < this.heap.length && this.less(this.heap[r], this.heap[m])) m = r; if (m === i) return; this.swap(i, m); i = m; } }
  set(id, price) {
    const cost = Math.fround(price); const was = this.cost.get(id); this.cost.set(id, cost);
    const i = this.place.get(id);
    if (i === undefined) { this.heap.push(id); this.place.set(id, this.heap.length - 1); this.up(this.heap.length - 1); } else if (cost < was) this.up(i); else if (cost > was) this.down(i);
  }
  remove(id) {
    let i = this.place.get(id); if (i === undefined) return;
    while (i > 0) { this.swap(i, (i - 1) >> 1); i = (i - 1) >> 1; }
    const last = this.heap.length - 1; if (last) this.swap(0, last);
    this.heap.pop(); this.place.delete(id); if (last) this.down(0);
  }
  get first() { return this.heap[0]; }
  get size() { return this.heap.length; }
}

// ─────────────── closing edges
/** How far a place is from a set of planes, squared and summed: the ten numbers of a symmetric matrix. */
const plane = (n, p, w = 1) => { const d = -v3.dot(n, p); return [n[0] * n[0], n[0] * n[1], n[0] * n[2], n[0] * d, n[1] * n[1], n[1] * n[2], n[1] * d, n[2] * n[2], n[2] * d, d * d].map((x) => x * w); };
const gather = (a, b) => { for (let i = 0; i < 10; i++) a[i] += b[i]; };
const error = (q, [x, y, z]) => q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9];
function lowest(q) {
  const [a, b, c, e, f, i] = [q[0], q[1], q[2], q[4], q[5], q[7]];
  const det = a * (e * i - f * f) - b * (b * i - f * c) + c * (b * f - e * c);
  if (Math.abs(det) <= 1e-8) return null;
  const inv = [[e * i - f * f, c * f - b * i, b * f - c * e], [c * f - b * i, a * i - c * c, b * c - a * f], [b * f - c * e, b * c - a * f, a * e - b * b]];
  return inv.map((r) => -(r[0] * q[3] + r[1] * q[6] + r[2] * q[8]) / det);
}
const mixed = (a, b, t) => { const out = new Map(); const add = (l, k) => { for (const [i, w] of l) out.set(i, (out.get(i) ?? 0) + w * k); }; add(a, 1 - t); add(b, t); return [...out]; };
export function collapse(mesh, mod, weights) {
  const n = mesh.verts.length;
  const { tris, corner, face, seam } = cutUp(mesh);
  const target = Math.floor(tris.length * mod.ratio);
  if (mod.ratio >= 1 || tris.length <= 3) return mesh;
  const at = mesh.verts.map((v) => [...v]);
  const normals = angleNormals(mesh);
  const around = at.map(() => new Set());
  tris.forEach((t, i) => t.forEach((v) => around[v].add(i)));
  const quadric = at.map(() => new Array(10).fill(0));
  const normalOf = (t) => v3.norm(v3.cross(v3.sub(at[t[1]], at[t[0]]), v3.sub(at[t[2]], at[t[0]])));
  const open = new Map();
  // One half of a four-sided face is still seen the way the whole face looks.
  tris.forEach((t, i) => {
    const f = mesh.faces[face[i]]; const no = f.length === 4 && t.includes(f[0]) && t.includes(f[3]) ? faceNormal(mesh, f) : normalOf(t); const q = plane(no, v3.mul(v3.add(v3.add(at[t[0]], at[t[1]]), at[t[2]]), 1 / 3));
    for (const v of t) gather(quadric[v], q);
    t.forEach((a, k) => { const b = t[(k + 1) % 3]; const key = edgeKey(a, b); const e = open.get(key); if (e) e.n++; else open.set(key, { a, b, n: 1, no }); });
  });
  for (const { a, b, n: count, no } of open.values()) {
    if (count !== 1) continue;
    const way = v3.cross(v3.sub(at[b], at[a]), no); if (v3.len(way) < 1e-12) continue;
    const q = plane(v3.norm(way), v3.lerp(at[a], at[b], 0.5), 100); gather(quadric[a], q); gather(quadric[b], q);
  }
  const ids = new Map(); const keys = [];
  const idOf = (a, b) => { const k = edgeKey(a, b); let i = ids.get(k); if (i === undefined) { i = keys.length; ids.set(k, i); keys.push([a, b]); } return i; };
  const queue = new Queue();
  const place = (a, b) => { const q = quadric[a].slice(); gather(q, quadric[b]); return lowest(q) ?? v3.lerp(at[a], at[b], 0.5); };
  const shared = (a, b) => { const out = []; for (const i of around[a]) if (around[b].has(i)) out.push(i); return out; };
  const price = (a, b) => {
    if (weights && !(weights[a] > 0 && weights[b] > 0)) return Infinity;
    const p = place(a, b);
    let cost = Math.abs(error(quadric[a], p) + error(quadric[b], p));
    if (weights) cost += v3.dist(at[a], at[b]) * (2 - (weights[a] + weights[b])) * (mod.groupFactor ?? 1);
    else if (cost < 1e-12) { const d = v3.sub(at[a], at[b]); cost = Math.abs(v3.dot(normals[a], normals[b])) / Math.min(-v3.dot(d, d), -1.1920929e-7); }
    return cost;
  };
  const renew = (a, b) => queue.set(idOf(a, b), price(a, b));
  const whole = new Set(); mesh.faces.forEach((f) => f.forEach((a, i) => whole.add(edgeKey(a, f[(i + 1) % f.length]))));
  for (const inside of [false, true]) for (const [k, { a, b }] of open) if (whole.has(k) !== inside) renew(a, b);
  const links = (v) => { const out = new Set(); for (const i of around[v]) for (const u of tris[i]) if (u !== v) out.add(u); return out; };
  const border = (v) => { const count = new Map(); for (const i of around[v]) for (const u of tris[i]) if (u !== v) count.set(u, (count.get(u) ?? 0) + 1); return [...count.values()].some((c) => c !== 2); };
  /** Whether closing the edge would fold the surface or pinch it. */
  const pinches = (a, b, both) => {
    const near = links(b); let common = 0; for (const u of links(a)) if (near.has(u)) common++;
    return common !== both.length || (both.length !== 1 && border(a) && border(b));
  };
  const folds = (a, b, p) => {
    for (const [v, other] of [[a, b], [b, a]]) for (const i of around[v]) {
      const t = tris[i]; if (t.includes(other)) continue;
      const k = t.indexOf(v); const [u, w] = [at[t[(k + 1) % 3]], at[t[(k + 2) % 3]]]; const side = v3.sub(w, u);
      const [was, is] = [v3.cross(side, v3.sub(u, at[v])), v3.cross(side, v3.sub(u, p))];
      if (v3.dot(was, is) <= (v3.dot(was, was) + v3.dot(is, is)) * 0.01) return true;
    }
    return false;
  };
  const from = at.map((_, i) => [[i, 1]]);
  const same = (x, y) => x === y || seam.same(x, y);
  let left = tris.length;
  const axis = { X: 0, Y: 1, Z: 2 }[mod.symmetryAxis] ?? 0;
  const twin = mod.symmetry ? mirrored(at, axis) : null;
  const close = (a, b, p, both) => { // b goes into a
    const way = v3.sub(at[b], at[a]); const len = v3.dot(way, way); const t = len ? Math.max(0, Math.min(1, v3.dot(v3.sub(p, at[a]), way) / len)) : 0;
    const sides = both.map((i) => [corner[i][tris[i].indexOf(a)], corner[i][tris[i].indexOf(b)]]);
    for (const i of both) { for (const v of tris[i]) around[v].delete(i); for (const [x, y] of [[0, 1], [1, 2], [2, 0]]) { const [p1, p2] = [tris[i][x], tris[i][y]]; if (p1 === b || p2 === b) queue.remove(idOf(p1, p2)); } tris[i] = null; left--; }
    for (const v of [a, b]) for (const i of around[v]) { const k = tris[i].indexOf(v); const s = sides.find(([x, y]) => same(corner[i][k], v === a ? x : y)); if (s) corner[i][k] = seam.mix(s[0], s[1], t); }
    for (const u of links(b)) queue.remove(idOf(b, u));
    for (const i of around[b]) { tris[i][tris[i].indexOf(b)] = a; around[a].add(i); }
    around[b].clear();
    from[a] = mixed(from[a], from[b], t); if (weights) { const u = len ? v3.dot(v3.sub(p, at[a]), way) / len : 0.5; weights[a] = weights[a] * u + weights[b] * (1 - u); }
    at[a] = p; gather(quadric[a], quadric[b]);
    const sum = [0, 0, 0]; for (const i of around[a]) { const no = normalOf(tris[i]); for (let k = 0; k < 3; k++) sum[k] += no[k]; } normals[a] = v3.norm(sum);
    for (const u of links(a)) renew(a, u);
    for (const i of around[a]) { const [u, w] = tris[i].filter((v) => v !== a); renew(u, w); }
  };
  while (left > target && queue.size) {
    const id = queue.first; if (queue.cost.get(id) === Infinity) break;
    const [a, b] = keys[id]; const both = shared(a, b);
    if (!both.length) { queue.remove(id); continue; }
    const p = place(a, b); if (twin && ((twin[a] === a && twin[b] === b) || (twin[a] === b && twin[b] === a))) p[axis] = 0;
    const bad = () => queue.set(id, Infinity);
    queue.remove(id);
    if (pinches(a, b, both) || folds(a, b, p)) { bad(); continue; }
    let pair = null;
    if (twin && twin[a] >= 0 && twin[b] >= 0) { const [c, d] = [twin[a], twin[b]]; if (!((c === a && d === b) || (c === b && d === a))) pair = [c, d]; if (pair && [c, d].some((v) => v === a || v === b)) { bad(); continue; } }
    close(a, b, p, both);
    if (pair && around[pair[0]].size && around[pair[1]].size) {
      const [c, d] = pair; const other = shared(c, d);
      if (other.length && !pinches(c, d, other)) { const q = p.map((x, k) => (k === axis ? -x : x)); if (!folds(c, d, q)) close(c, d, q, other); }
    }
  }
  // The halves of a four-sided face that are still side by side become one again.
  const faces = []; const done = new Set();
  const halves = new Map();
  if (!mod.triangulate) tris.forEach((t, i) => { if (!t || seam.half[i] < 0) return; const l = halves.get(seam.half[i]); if (l) l.push(i); else halves.set(seam.half[i], [i]); });
  const put = (v, c, f) => faces.push({ v, f, c });
  for (const [i, j] of halves.values()) {
    if (j === undefined) continue;
    const k = seam.side[i]; const m = seam.side[j];
    if (tris[i][k] !== tris[j][(m + 1) % 3] || tris[i][(k + 1) % 3] !== tris[j][m]) continue;
    const order = [[i, (k + 1) % 3], [i, (k + 2) % 3], [i, k], [j, (m + 2) % 3]];
    const ring = order.map(([x, y]) => tris[x][y]); if (new Set(ring).size < 4 || !convex(ring.map((v) => at[v]))) continue;
    done.add(i); done.add(j); put(ring, order.map(([x, y]) => corner[x][y]), face[i]);
  }
  tris.forEach((t, i) => { if (t && !done.has(i)) put(t, corner[i], face[i]); });
  const number = new Int32Array(n).fill(-1); const verts = []; const source = [];
  for (let v = 0; v < n; v++) if (around[v].size || (from[v].length === 1 && !open.size)) { number[v] = verts.length; verts.push(at[v]); source.push(from[v].length === 1 ? from[v][0][0] : { mix: from[v] }); }
  const kept = new Set(mesh.faces.flat());
  for (const [a, b] of mesh.loose ?? []) for (const v of [a, b]) if (number[v] < 0 && !kept.has(v)) { number[v] = verts.length; verts.push(at[v]); source.push(v); }
  return assemble(mesh, verts, source, faces.map((x) => ({ v: x.v.map((v) => number[v]), f: x.f, c: x.c.map((s) => seam.source(s)) })), (mesh.loose ?? []).filter(([a, b]) => number[a] >= 0 && number[b] >= 0).map(([a, b]) => [number[a], number[b]]));
}
/** Whether a four-sided ring turns the same way at each corner, seen against its own normal. */
function convex(p) {
  const n = v3.cross(v3.sub(p[2], p[0]), v3.sub(p[3], p[1]));
  return p.every((x, i) => v3.dot(v3.cross(v3.sub(x, p[(i + 3) % 4]), v3.sub(p[(i + 1) % 4], x)), n) > 0);
}
/** Every face as triangles; corners as shares in corners of the mesh; which triangles are the two halves of a four-sided face. */
function cutUp(mesh) {
  const part = fromAppMesh({ verts: mesh.verts, faces: mesh.faces, loose: [], uvs: null, vgroups: [] });
  const big = []; mesh.faces.forEach((f, i) => { if (f.length > 3) big.push(i); });
  const t = part.topo; const cut = big.length ? triangulated({ ...part, attrs: new Map([...part.attrs, ['.f', { domain: 'FACE', type: 'VALUE', data: Float64Array.from({ length: t.nf }, (_, i) => i) }], ['.c', { domain: 'CORNER', type: 'VALUE', data: Float64Array.from({ length: t.nc }, (_, i) => i) }]]) }, big, 'BEAUTY', 'BEAUTY', 'DECIMATE') : null;
  const tris = []; const corner = []; const face = [];
  if (!cut) mesh.faces.forEach((f, i) => { tris.push([...f]); face.push(i); corner.push(f.map((_, k) => [[t.faceStart[i] + k, 1]])); });
  else for (let f = 0; f < cut.topo.nf; f++) { const s = cut.topo.faceStart[f]; tris.push([0, 1, 2].map((k) => cut.topo.cornerVert[s + k])); face.push(Math.round(cut.attrs.get('.f').data[f])); corner.push([0, 1, 2].map((k) => [[Math.round(cut.attrs.get('.c').data[s + k]), 1]])); }
  const half = new Int32Array(tris.length).fill(-1); const side = new Int32Array(tris.length);
  tris.forEach((x, i) => {
    const f = mesh.faces[face[i]]; if (f.length !== 4) return; half[i] = face[i];
    for (let k = 0; k < 3; k++) { const [a, b] = [f.indexOf(x[k]), f.indexOf(x[(k + 1) % 3])]; if ((a + 2) % 4 === b) side[i] = k; }
  });
  const map = mesh.uvs ?? mesh.uvLayers?.[0]?.uvs;
  const ofCorner = []; mesh.faces.forEach((f, i) => f.forEach((_, k) => ofCorner.push([i, k])));
  const value = (s) => { const out = [0, 0]; for (const [c, w] of s) { const [f, k] = ofCorner[c]; const u = map[f]?.[k]; if (u) { out[0] += u[0] * w; out[1] += u[1] * w; } } return out; };
  return {
    tris, corner, face,
    seam: {
      half, side,
      same: (x, y) => { if (!map) return false; const [p, q] = [value(x), value(y)]; return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) < 1e-6; },
      mix: (x, y, w) => mixed(x, y, w),
      source: (s) => ({ mix: s.map(([c, w]) => [...ofCorner[c], w]) }),
    },
  };
}
/** The vertex on the other side of a plane through the middle for each, or −1. */
function mirrored(verts, axis) {
  const key = (v, side) => v.map((x, k) => Math.round((k === axis ? x * side : x) * 1e4)).join();
  const there = new Map(verts.map((v, i) => [key(v, 1), i]));
  return verts.map((v) => there.get(key(v, -1)) ?? -1);
}
