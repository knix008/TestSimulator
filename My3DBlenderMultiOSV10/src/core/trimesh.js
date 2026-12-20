// A mesh's triangles in a tree of boxes, for the questions simulations ask thousands of times: the nearest point of the
// surface, the first thing a ray meets, and whether a place is inside.
import { v3 } from './mesh.js';

const LEAF = 4;

/** From vertices [[x, y, z]…] and faces; null when there is no surface. */
export function triTree(verts, faces) {
  const corners = [];
  const faceOf = [];
  faces.forEach((f, id) => { for (let i = 1; i + 1 < f.length; i++) { corners.push(f[0], f[i], f[i + 1]); faceOf.push(id); } });
  const count = faceOf.length;
  if (!count) return null;
  const P = new Float64Array(count * 9);
  for (let i = 0; i < corners.length; i++) P.set(verts[corners[i]], i * 3);
  const order = new Uint32Array(count).map((_, i) => i);
  const middle = new Float64Array(count * 3);
  for (let t = 0; t < count; t++) for (let k = 0; k < 3; k++) middle[t * 3 + k] = (P[t * 9 + k] + P[t * 9 + 3 + k] + P[t * 9 + 6 + k]) / 3;
  const boxes = [];
  // Nodes: [first, count] of a leaf, or [-right, 0] with the left child following its parent.
  const links = [];
  const build = (from, to) => {
    const id = links.length / 2;
    links.push(from, to - from);
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i++) for (let c = 0; c < 9; c++) { const x = P[order[i] * 9 + c]; const k = c % 3; if (x < box[k]) box[k] = x; if (x > box[k + 3]) box[k + 3] = x; }
    boxes.push(...box);
    if (to - from <= LEAF) return id;
    let axis = 0;
    for (let k = 1; k < 3; k++) if (box[k + 3] - box[k] > box[axis + 3] - box[axis]) axis = k;
    order.subarray(from, to).sort((a, b) => middle[a * 3 + axis] - middle[b * 3 + axis] || a - b);
    const half = (from + to) >> 1;
    build(from, half);
    const right = build(half, to);
    links[id * 2] = -right; links[id * 2 + 1] = 0;
    return id;
  };
  build(0, count);
  const B = Float64Array.from(boxes);
  const L = Int32Array.from(links);
  const stack = new Int32Array(128);
  const gap = (n, x, y, z) => { const b = n * 6; const a = Math.max(B[b] - x, 0, x - B[b + 3]); const c = Math.max(B[b + 1] - y, 0, y - B[b + 4]); const d = Math.max(B[b + 2] - z, 0, z - B[b + 5]); return a * a + c * c + d * d; };
  const near = new Float64Array(6);
  /** The nearest point of one triangle, with its weights, into `near`; returns the squared distance. */
  const onTriangle = (t, x, y, z) => {
    const o = t * 9;
    const [ax, ay, az] = [P[o], P[o + 1], P[o + 2]];
    const [e1x, e1y, e1z] = [P[o + 3] - ax, P[o + 4] - ay, P[o + 5] - az];
    const [e2x, e2y, e2z] = [P[o + 6] - ax, P[o + 7] - ay, P[o + 8] - az];
    const [px, py, pz] = [x - ax, y - ay, z - az];
    const d1 = e1x * px + e1y * py + e1z * pz;
    const d2 = e2x * px + e2y * py + e2z * pz;
    const [g11, g12, g22] = [e1x * e1x + e1y * e1y + e1z * e1z, e1x * e2x + e1y * e2y + e1z * e2z, e2x * e2x + e2y * e2y + e2z * e2z];
    let [s, r] = [0, 0];
    const det = g11 * g22 - g12 * g12;
    if (det > 1e-18) { s = (d1 * g22 - d2 * g12) / det; r = (d2 * g11 - d1 * g12) / det; }
    if (det <= 1e-18 || s < 0 || r < 0 || s + r > 1) {
      // Outside: the nearest of its three edges.
      const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
      const s1 = g11 > 0 ? clamp(d1 / g11) : 0;
      const r2 = g22 > 0 ? clamp(d2 / g22) : 0;
      const g3 = g11 - 2 * g12 + g22;
      const k3 = g3 > 0 ? clamp((g11 - d1 + d2 - g12) / g3) : 0;
      let best = Infinity;
      for (const [a, b] of [[s1, 0], [0, r2], [1 - k3, k3]]) {
        const d = (px - a * e1x - b * e2x) ** 2 + (py - a * e1y - b * e2y) ** 2 + (pz - a * e1z - b * e2z) ** 2;
        if (d < best) { best = d; s = a; r = b; }
      }
    }
    near[0] = ax + s * e1x + r * e2x; near[1] = ay + s * e1y + r * e2y; near[2] = az + s * e1z + r * e2z;
    near[3] = 1 - s - r; near[4] = s; near[5] = r;
    return (x - near[0]) ** 2 + (y - near[1]) ** 2 + (z - near[2]) ** 2;
  };
  const normalOf = (t) => {
    const o = t * 9;
    return v3.norm(v3.cross([P[o + 3] - P[o], P[o + 4] - P[o + 1], P[o + 5] - P[o + 2]], [P[o + 6] - P[o], P[o + 7] - P[o + 1], P[o + 8] - P[o + 2]]));
  };
  const hitTriangle = (t, o, d) => {
    const a = t * 9;
    const [e1x, e1y, e1z, e2x, e2y, e2z] = [P[a + 3] - P[a], P[a + 4] - P[a + 1], P[a + 5] - P[a + 2], P[a + 6] - P[a], P[a + 7] - P[a + 1], P[a + 8] - P[a + 2]];
    const [hx, hy, hz] = [d[1] * e2z - d[2] * e2y, d[2] * e2x - d[0] * e2z, d[0] * e2y - d[1] * e2x];
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (det === 0) return NaN;
    const [sx, sy, sz] = [o[0] - P[a], o[1] - P[a + 1], o[2] - P[a + 2]];
    const u = (sx * hx + sy * hy + sz * hz) / det;
    if (u < 0 || u > 1) return NaN;
    const [cx, cy, cz] = [sy * e1z - sz * e1y, sz * e1x - sx * e1z, sx * e1y - sy * e1x];
    const v = (d[0] * cx + d[1] * cy + d[2] * cz) / det;
    if (v < 0 || u + v > 1) return NaN;
    return (e2x * cx + e2y * cy + e2z * cz) / det;
  };
  const meets = (n, o, d, far) => {
    let [lo, hi] = [0, far];
    for (let k = 0; k < 3; k++) {
      const [a, b] = [B[n * 6 + k], B[n * 6 + 3 + k]];
      if (Math.abs(d[k]) < 1e-300) { if (o[k] < a || o[k] > b) return false; continue; }
      const [x, y] = [(a - o[k]) / d[k], (b - o[k]) / d[k]];
      lo = Math.max(lo, Math.min(x, y)); hi = Math.min(hi, Math.max(x, y));
      if (lo > hi * (1 + 1e-12) + 1e-12) return false;
    }
    return true;
  };
  return {
    count, box: { min: [B[0], B[1], B[2]], max: [B[3], B[4], B[5]] },
    /** The nearest point of the surface no farther than `reach`: { distance, point, normal, face, verts, weights }, or null. */
    closest(p, reach = Infinity) {
      let best = reach === Infinity ? Infinity : reach * reach;
      let found = -1;
      const keep = [0, 0, 0, 0, 0, 0];
      let top = 0;
      stack[top++] = 0;
      while (top) {
        const n = stack[--top];
        if (gap(n, p[0], p[1], p[2]) > best) continue;
        if (L[n * 2 + 1]) {
          for (let i = L[n * 2]; i < L[n * 2] + L[n * 2 + 1]; i++) { const d = onTriangle(order[i], p[0], p[1], p[2]); if (d < best || (d === best && found < 0)) { best = d; found = order[i]; for (let k = 0; k < 6; k++) keep[k] = near[k]; } }
          continue;
        }
        const [a, b] = [n + 1, -L[n * 2]];
        if (gap(a, p[0], p[1], p[2]) < gap(b, p[0], p[1], p[2])) { stack[top++] = b; stack[top++] = a; } else { stack[top++] = a; stack[top++] = b; }
      }
      if (found < 0) return null;
      return { distance: Math.sqrt(best), point: keep.slice(0, 3), weights: keep.slice(3), normal: normalOf(found), face: faceOf[found], verts: [corners[found * 3], corners[found * 3 + 1], corners[found * 3 + 2]] };
    },
    /** The first surface met from `o` along `d`, up to `far` times d: { t, point, normal, face }, or null. */
    ray(o, d, far = Infinity) {
      let best = far;
      let found = -1;
      let top = 0;
      stack[top++] = 0;
      while (top) {
        const n = stack[--top];
        if (!meets(n, o, d, best)) continue;
        if (L[n * 2 + 1]) { for (let i = L[n * 2]; i < L[n * 2] + L[n * 2 + 1]; i++) { const t = hitTriangle(order[i], o, d); if (t >= 0 && t <= best) { best = t; found = order[i]; } } continue; }
        stack[top++] = n + 1; stack[top++] = -L[n * 2];
      }
      return found < 0 ? null : { t: best, point: v3.add(o, v3.mul(d, best)), normal: normalOf(found), face: faceOf[found] };
    },
    /** Inside a closed surface? Counts what a ray passes through, in a direction no mesh is lined up with. */
    inside(p) {
      for (let k = 0; k < 3; k++) if (p[k] < B[k] || p[k] > B[k + 3]) return false;
      const d = [0.0131, 0.0217, 1];
      let crossed = 0;
      let top = 0;
      stack[top++] = 0;
      while (top) {
        const n = stack[--top];
        if (!meets(n, p, d, Infinity)) continue;
        if (L[n * 2 + 1]) { for (let i = L[n * 2]; i < L[n * 2] + L[n * 2 + 1]; i++) if (hitTriangle(order[i], p, d) > 0) crossed++; continue; }
        stack[top++] = n + 1; stack[top++] = -L[n * 2];
      }
      return crossed % 2 === 1;
    },
  };
}

/** Points in a tree: who is near whom. `points` is a Float64Array of x, y, z. */
export function pointTree(points) {
  const count = points.length / 3;
  const order = new Uint32Array(count).map((_, i) => i);
  const axes = new Uint8Array(count);
  const build = (from, to) => {
    if (to - from <= 0) return;
    let axis = 0;
    let wide = -1;
    for (let k = 0; k < 3; k++) { let [lo, hi] = [Infinity, -Infinity]; for (let i = from; i < to; i++) { const x = points[order[i] * 3 + k]; if (x < lo) lo = x; if (x > hi) hi = x; } if (hi - lo > wide) { wide = hi - lo; axis = k; } }
    const mid = (from + to) >> 1;
    order.subarray(from, to).sort((a, b) => points[a * 3 + axis] - points[b * 3 + axis] || a - b);
    axes[mid] = axis;
    build(from, mid); build(mid + 1, to);
  };
  build(0, count);
  return {
    /** The `most` nearest within `reach` that `takes(index)` accepts, the nearest first: [{ i, d }]. */
    nearest(x, y, z, reach, most, takes = null) {
      const out = [];
      let limit = reach * reach;
      const p = [x, y, z];
      const visit = (from, to) => {
        if (to <= from) return;
        const mid = (from + to) >> 1;
        const i = order[mid];
        const d = (points[i * 3] - x) ** 2 + (points[i * 3 + 1] - y) ** 2 + (points[i * 3 + 2] - z) ** 2;
        if (d <= limit && (!takes || takes(i))) {
          let at = out.length;
          while (at > 0 && out[at - 1].d > d) at--;
          out.splice(at, 0, { i, d });
          if (out.length > most) out.pop();
          if (out.length === most) limit = Math.min(limit, out[most - 1].d);
        }
        const off = p[axes[mid]] - points[i * 3 + axes[mid]];
        if (off < 0) { visit(from, mid); if (off * off <= limit) visit(mid + 1, to); } else { visit(mid + 1, to); if (off * off <= limit) visit(from, mid); }
      };
      visit(0, count);
      for (const q of out) q.d = Math.sqrt(q.d);
      return out;
    },
  };
}
