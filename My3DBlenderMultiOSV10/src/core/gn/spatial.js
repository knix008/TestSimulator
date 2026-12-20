// Nearness and rays among the points, edges and triangles of parts.
import { cached, faceNormals, pointAt, positions } from './geometry.js';
import { Ctx } from './field.js';
import { pointTree } from '../trimesh.js';
import { add, cross, dot, len, scale, sub, unit } from './types.js';

/** Corner triangles of every face, three corner numbers each, and the face of each triangle. */
export function cornerTris(mesh) {
  return cached(mesh, 'tris', () => {
    const t = mesh.topo; const p = positions(mesh); const tris = []; const face = [];
    for (let f = 0; f < t.nf; f++) {
      const a = t.faceStart[f]; const n = t.faceStart[f + 1] - a;
      if (n === 3) { tris.push(a, a + 1, a + 2); face.push(f); continue; }
      const pts = Array.from({ length: n }, (_, i) => pointAt(p, t.cornerVert[a + i]));
      for (const [x, y, z] of n === 4 ? splitQuad(pts) : earClip(pts, pointAt(faceNormals(mesh), f))) { tris.push(a + x, a + y, a + z); face.push(f); }
    }
    return { tris: Int32Array.from(tris), face: Int32Array.from(face) };
  });
}
/** A four-sided face is cut from its first corner to its third, unless that would fold it. */
function splitQuad([a, b, c, d]) {
  const n1 = cross(sub(b, a), sub(c, a)); const n2 = cross(sub(c, a), sub(d, a));
  return dot(n1, n2) < 0 ? [[0, 1, 3], [1, 2, 3]] : [[0, 1, 2], [0, 2, 3]];
}
/** A flat polygon with any number of corners cut into triangles, ears first. */
export function earClip(pts, normal) {
  const ax = Math.abs(normal[0]); const ay = Math.abs(normal[1]); const az = Math.abs(normal[2]);
  const flat = az >= ax && az >= ay ? (normal[2] > 0 ? (p) => [p[0], p[1]] : (p) => [p[1], p[0]]) : ay >= ax ? (normal[1] > 0 ? (p) => [p[2], p[0]] : (p) => [p[0], p[2]]) : normal[0] > 0 ? (p) => [p[1], p[2]] : (p) => [p[2], p[1]];
  return earClip2(pts.map(flat));
}
export function earClip2(q) {
  const left = q.map((_, i) => i); const out = [];
  const turn = (a, b, c) => (q[b][0] - q[a][0]) * (q[c][1] - q[a][1]) - (q[b][1] - q[a][1]) * (q[c][0] - q[a][0]);
  const same = (a, b) => q[a][0] === q[b][0] && q[a][1] === q[b][1];
  let i = 0; let misses = 0;
  while (left.length > 3) {
    const n = left.length; const [a, b, c] = [left[(i + n - 1) % n], left[i % n], left[(i + 1) % n]];
    const ok = turn(a, b, c) > 0 && !left.some((k) => k !== a && k !== b && k !== c && !same(k, a) && !same(k, b) && !same(k, c) && turn(a, b, k) >= 0 && turn(b, c, k) >= 0 && turn(c, a, k) >= 0);
    // Nothing left that is clearly an ear: take what is there.
    if (ok || misses > n) { out.push([a, b, c]); left.splice(i % n, 1); misses = 0; if (i >= left.length) i = 0; else i = (i + 1) % left.length; } else { i = (i + 1) % n; misses++; }
  }
  out.push([left[0], left[1], left[2]]);
  return out;
}

const LEAF = 4;
/** Boxes round items; item k lies between min(k) and max(k), both of three numbers. */
class Boxes {
  constructor(n, low, high) {
    this.order = Int32Array.from({ length: n }, (_, i) => i);
    const mid = new Float64Array(n * 3); for (let i = 0; i < n * 3; i++) mid[i] = (low[i] + high[i]) / 2;
    const box = []; const link = [];
    const build = (from, to) => {
      const id = link.length / 2; link.push(from, to - from); const at = box.length; box.push(Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity);
      for (let i = from; i < to; i++) { const k = this.order[i] * 3; for (let d = 0; d < 3; d++) { if (low[k + d] < box[at + d]) box[at + d] = low[k + d]; if (high[k + d] > box[at + 3 + d]) box[at + 3 + d] = high[k + d]; } }
      if (to - from <= LEAF) return id;
      let axis = 0; for (let d = 1; d < 3; d++) if (box[at + 3 + d] - box[at + d] > box[at + 3 + axis] - box[at + axis]) axis = d;
      this.order.subarray(from, to).sort((a, b) => mid[a * 3 + axis] - mid[b * 3 + axis] || a - b);
      const half = (from + to) >> 1; build(from, half); const r = build(half, to); link[id * 2] = -r; link[id * 2 + 1] = 0;
      return id;
    };
    if (n) build(0, n);
    this.box = Float64Array.from(box); this.link = Int32Array.from(link); this.stack = new Int32Array(128); this.n = n;
  }
  gap(node, p) { const b = this.box; const o = node * 6; let s = 0; for (let k = 0; k < 3; k++) { const d = Math.max(b[o + k] - p[k], 0, p[k] - b[o + 3 + k]); s += d * d; } return s; }
  /** The item with the least distance²; measure(item) gives it. Of equals the lowest item. */
  nearest(p, measure, far = Infinity) {
    let best = far; let found = -1; const { stack, link, order } = this; let top = 0; if (this.n) stack[top++] = 0;
    while (top) {
      const node = stack[--top];
      if (this.gap(node, p) > best) continue;
      if (link[node * 2 + 1]) { for (let i = link[node * 2]; i < link[node * 2] + link[node * 2 + 1]; i++) { const d = measure(order[i]); if (d < best || (d === best && found >= 0 && order[i] < found)) { best = d; found = order[i]; } } continue; }
      const [a, b] = [node + 1, -link[node * 2]];
      if (this.gap(a, p) < this.gap(b, p)) { stack[top++] = b; stack[top++] = a; } else { stack[top++] = a; stack[top++] = b; }
    }
    return { item: found, d2: best };
  }
  ray(o, d, hit, far) {
    let best = far; let found = -1; const { stack, link, order, box } = this; let top = 0; if (this.n) stack[top++] = 0;
    while (top) {
      const node = stack[--top]; let [lo, hi] = [0, best]; let out = false;
      for (let k = 0; k < 3 && !out; k++) { const [a, b] = [box[node * 6 + k] - 1e-9, box[node * 6 + 3 + k] + 1e-9]; if (Math.abs(d[k]) < 1e-30) { if (o[k] < a || o[k] > b) out = true; continue; } const [x, y] = [(a - o[k]) / d[k], (b - o[k]) / d[k]]; lo = Math.max(lo, Math.min(x, y)); hi = Math.min(hi, Math.max(x, y)); if (lo > hi) out = true; }
      if (out) continue;
      if (link[node * 2 + 1]) { for (let i = link[node * 2]; i < link[node * 2] + link[node * 2 + 1]; i++) { const t = hit(order[i]); if (t >= 0 && t <= best) { best = t; found = order[i]; } } continue; }
      stack[top++] = node + 1; stack[top++] = -link[node * 2];
    }
    return { item: found, t: best };
  }
}

export function nearestOnTriangle(p, a, b, c) {
  const ab = sub(b, a); const ac = sub(c, a); const ap = sub(p, a);
  const [d1, d2] = [dot(ab, ap), dot(ac, ap)]; if (d1 <= 0 && d2 <= 0) return [1, 0, 0];
  const bp = sub(p, b); const [d3, d4] = [dot(ab, bp), dot(ac, bp)]; if (d3 >= 0 && d4 <= d3) return [0, 1, 0];
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return [1 - v, v, 0]; }
  const cp = sub(p, c); const [d5, d6] = [dot(ab, cp), dot(ac, cp)]; if (d6 >= 0 && d5 <= d6) return [0, 0, 1];
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return [1 - w, 0, w]; }
  const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); return [0, 1 - w, w]; }
  const k = 1 / (va + vb + vc); return [1 - (vb + vc) * k, vb * k, vc * k];
}
export const blend3 = (a, b, c, w) => [a[0] * w[0] + b[0] * w[1] + c[0] * w[2], a[1] * w[0] + b[1] * w[1] + c[1] * w[2], a[2] * w[0] + b[2] * w[1] + c[2] * w[2]];

/** The triangles of a mesh, of some faces only if a list is given: nearest(p) and ray(o, d, far). */
export class Surface {
  constructor(mesh, only = null) {
    const p = positions(mesh); const { tris, face } = cornerTris(mesh); const cv = mesh.topo.cornerVert;
    const pick = only ? [] : null; if (only) { const has = new Set(only); for (let t = 0; t < face.length; t++) if (has.has(face[t])) pick.push(t); }
    const n = pick ? pick.length : face.length; this.id = pick; this.mesh = mesh; this.tris = tris; this.faceOf = face;
    const [low, high] = [new Float64Array(n * 3), new Float64Array(n * 3)]; this.q = new Float64Array(n * 9);
    for (let i = 0; i < n; i++) { const t = pick ? pick[i] : i; for (let c = 0; c < 3; c++) this.q.set(pointAt(p, cv[tris[t * 3 + c]]), i * 9 + c * 3); for (let k = 0; k < 3; k++) { const [a, b, c] = [this.q[i * 9 + k], this.q[i * 9 + 3 + k], this.q[i * 9 + 6 + k]]; low[i * 3 + k] = Math.min(a, b, c); high[i * 3 + k] = Math.max(a, b, c); } }
    this.tree = new Boxes(n, low, high); this.n = n;
  }
  abc(i) { const q = this.q; const o = i * 9; return [[q[o], q[o + 1], q[o + 2]], [q[o + 3], q[o + 4], q[o + 5]], [q[o + 6], q[o + 7], q[o + 8]]]; }
  found(i, w) { const t = this.id ? this.id[i] : i; return { tri: t, face: this.faceOf[t], corners: [this.tris[t * 3], this.tris[t * 3 + 1], this.tris[t * 3 + 2]], w }; }
  nearest(p) {
    if (!this.n) return null;
    const { item, d2 } = this.tree.nearest(p, (i) => { const [a, b, c] = this.abc(i); const q = blend3(a, b, c, nearestOnTriangle(p, a, b, c)); const d = sub(p, q); return dot(d, d); });
    const [a, b, c] = this.abc(item); const w = nearestOnTriangle(p, a, b, c);
    return { ...this.found(item, w), point: blend3(a, b, c, w), distance: Math.sqrt(d2) };
  }
  ray(o, dir, far) {
    if (!this.n) return null;
    const hit = (i) => { const [a, b, c] = this.abc(i); const e1 = sub(b, a); const e2 = sub(c, a); const h = cross(dir, e2); const det = dot(e1, h); if (Math.abs(det) < 1e-30) return -1; const s = sub(o, a); const u = dot(s, h) / det; if (u < -1e-9 || u > 1 + 1e-9) return -1; const q = cross(s, e1); const v = dot(dir, q) / det; if (v < -1e-9 || u + v > 1 + 1e-9) return -1; this.uv = [u, v]; return dot(e2, q) / det; };
    const { item, t } = this.tree.ray(o, dir, hit, far);
    if (item < 0) return null;
    hit(item); const [u, v] = this.uv; const [a, b, c] = this.abc(item);
    return { ...this.found(item, [1 - u - v, u, v]), t, point: add(o, scale(dir, t)), normal: unit(cross(sub(b, a), sub(c, a))) };
  }
}
export const surfaceOf = (mesh) => cached(mesh, 'surface', () => new Surface(mesh));

/** Segments, for the nearest point on one. ends: pairs of point numbers. */
export class Segments {
  constructor(p, ends) {
    const n = ends.length / 2; const [low, high] = [new Float64Array(n * 3), new Float64Array(n * 3)]; this.p = p; this.ends = ends; this.n = n;
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const [a, b] = [p[ends[i * 2] * 3 + k], p[ends[i * 2 + 1] * 3 + k]]; low[i * 3 + k] = Math.min(a, b); high[i * 3 + k] = Math.max(a, b); }
    this.tree = new Boxes(n, low, high);
  }
  on(i, p) { const a = pointAt(this.p, this.ends[i * 2]); const b = pointAt(this.p, this.ends[i * 2 + 1]); const d = sub(b, a); const l = dot(d, d); const t = l > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), d) / l)) : 0; return add(a, scale(d, t)); }
  nearest(p) { if (!this.n) return null; const { item, d2 } = this.tree.nearest(p, (i) => { const d = sub(p, this.on(i, p)); return dot(d, d); }); return { item, point: this.on(item, p), distance: Math.sqrt(d2) }; }
}
/** Points: the nearest one. */
export class Cloud {
  constructor(p) { this.p = p; this.n = p.length / 3; this.tree = new Boxes(this.n, p, p); }
  nearest(p) { if (!this.n) return null; const { item, d2 } = this.tree.nearest(p, (i) => { const d = sub(p, pointAt(this.p, i)); return dot(d, d); }); return { item, point: pointAt(this.p, item), distance: Math.sqrt(d2) }; }
}
export { pointTree, Boxes, Ctx, len };
