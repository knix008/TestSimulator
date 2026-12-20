// The nearest point of a triangle surface, and where a ray meets it, for many questions: a bounding volume tree in typed arrays.

const LEAF = 6;

export class SurfaceTree {
  /** `pos`: x, y, z of each vertex; `tris`: three vertex numbers per triangle. */
  constructor(pos, tris) {
    this.pos = pos;
    this.tris = tris;
    const n = tris.length / 3;
    this.order = new Int32Array(n);
    this.mid = new Float64Array(n * 3);
    for (let t = 0; t < n; t++) {
      this.order[t] = t;
      for (let k = 0; k < 3; k++) this.mid[t * 3 + k] = (pos[tris[t * 3] * 3 + k] + pos[tris[t * 3 + 1] * 3 + k] + pos[tris[t * 3 + 2] * 3 + k]) / 3;
    }
    const most = Math.max(4, Math.ceil(n / LEAF) * 4 + 4);
    this.box = new Float64Array(most * 6);
    this.start = new Int32Array(most);
    this.end = new Int32Array(most);
    this.left = new Int32Array(most).fill(-1);
    this.right = new Int32Array(most);
    this.nodes = 0;
    if (n) this.build(0, n);
    this.point = [0, 0, 0];
    this.weights = [0, 0, 0];
    this.triangle = -1;
    this.distance = Infinity;
    this.stack = new Int32Array(128);
  }

  build(start, end) {
    const node = this.nodes++;
    const { order, mid, pos, tris, box } = this;
    const o = node * 6;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < 3; k++) { box[o + k] = Infinity; box[o + 3 + k] = -Infinity; }
    for (let i = start; i < end; i++) {
      const t = order[i] * 3;
      for (let k = 0; k < 3; k++) {
        const m = mid[t + k];
        if (m < lo[k]) lo[k] = m;
        if (m > hi[k]) hi[k] = m;
        for (let c = 0; c < 3; c++) { const x = pos[tris[t + c] * 3 + k]; if (x < box[o + k]) box[o + k] = x; if (x > box[o + 3 + k]) box[o + 3 + k] = x; }
      }
    }
    this.start[node] = start;
    this.end[node] = end;
    const axis = hi[0] - lo[0] >= hi[1] - lo[1] && hi[0] - lo[0] >= hi[2] - lo[2] ? 0 : hi[1] - lo[1] >= hi[2] - lo[2] ? 1 : 2;
    if (end - start <= LEAF || !(hi[axis] > lo[axis])) return node;
    const half = (start + end) >> 1;
    let l = start;
    let r = end - 1;
    while (l < r) {
      const pivot = mid[order[(l + r) >> 1] * 3 + axis];
      let i = l;
      let j = r;
      while (i <= j) {
        while (mid[order[i] * 3 + axis] < pivot) i++;
        while (mid[order[j] * 3 + axis] > pivot) j--;
        if (i <= j) { const s = order[i]; order[i] = order[j]; order[j] = s; i++; j--; }
      }
      if (half <= j) r = j; else if (half >= i) l = i; else break;
    }
    this.left[node] = this.build(start, half);
    this.right[node] = this.build(half, end);
    return node;
  }

  gap(node, x, y, z) {
    const o = node * 6;
    const b = this.box;
    const dx = x < b[o] ? b[o] - x : x > b[o + 3] ? x - b[o + 3] : 0;
    const dy = y < b[o + 1] ? b[o + 1] - y : y > b[o + 4] ? y - b[o + 4] : 0;
    const dz = z < b[o + 2] ? b[o + 2] - z : z > b[o + 5] ? z - b[o + 5] : 0;
    return dx * dx + dy * dy + dz * dz;
  }

  /** Finds the nearest point; the answer is in `point`, `weights`, `triangle` and `distance`. `accept(t)` may leave triangles out. */
  nearest(x, y, z, accept = null) {
    const { stack, left, right, start, end, order } = this;
    let best = Infinity;
    this.triangle = -1;
    let top = 0;
    if (this.nodes) stack[top++] = 0;
    while (top) {
      const node = stack[--top];
      if (this.gap(node, x, y, z) >= best) continue;
      if (left[node] < 0) {
        for (let i = start[node]; i < end[node]; i++) if (!accept || accept(order[i])) best = this.closest(order[i], x, y, z, best);
        continue;
      }
      const a = this.gap(left[node], x, y, z);
      const b = this.gap(right[node], x, y, z);
      if (a < b) { stack[top++] = right[node]; stack[top++] = left[node]; } else { stack[top++] = left[node]; stack[top++] = right[node]; }
    }
    this.distance = Math.sqrt(best);
    return this.triangle >= 0;
  }

  /** The nearest point of one triangle by its regions (Ericson, Real-Time Collision Detection), kept when it beats `best`. */
  closest(t, x, y, z, best) {
    const { pos, tris } = this;
    const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3;
    const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
    const ux = pos[b] - ax, uy = pos[b + 1] - ay, uz = pos[b + 2] - az;
    const vx = pos[c] - ax, vy = pos[c + 1] - ay, vz = pos[c + 2] - az;
    const px = x - ax, py = y - ay, pz = z - az;
    const d1 = ux * px + uy * py + uz * pz;
    const d2 = vx * px + vy * py + vz * pz;
    let v = 0;
    let w = 0;
    if (d1 > 0 || d2 > 0) {
      const uu = ux * ux + uy * uy + uz * uz;
      const uv = ux * vx + uy * vy + uz * vz;
      const vv = vx * vx + vy * vy + vz * vz;
      const d3 = d1 - uu, d4 = d2 - uv, d5 = d1 - uv, d6 = d2 - vv;
      const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
      if (d3 >= 0 && d4 <= d3) v = 1;
      else if (vc <= 0 && d1 >= 0 && d3 <= 0) v = d1 / (d1 - d3);
      else if (d6 >= 0 && d5 <= d6) w = 1;
      else if (vb <= 0 && d2 >= 0 && d6 <= 0) w = d2 / (d2 - d6);
      else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { w = (d4 - d3) / (d4 - d3 + d5 - d6); v = 1 - w; } else { const s = 1 / (va + vb + vc); v = vb * s; w = vc * s; }
    }
    const qx = ax + ux * v + vx * w, qy = ay + uy * v + vy * w, qz = az + uz * v + vz * w;
    const d = (qx - x) * (qx - x) + (qy - y) * (qy - y) + (qz - z) * (qz - z);
    if (!(d < best)) return best;
    this.triangle = t;
    this.point[0] = qx; this.point[1] = qy; this.point[2] = qz;
    this.weights[0] = 1 - v - w; this.weights[1] = v; this.weights[2] = w;
    return d;
  }

  normal(t, out = [0, 0, 0]) {
    const { pos, tris } = this;
    const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    out[0] = uy * vz - uz * vy; out[1] = uz * vx - ux * vz; out[2] = ux * vy - uy * vx;
    const l = Math.sqrt(out[0] * out[0] + out[1] * out[1] + out[2] * out[2]) || 1;
    out[0] /= l; out[1] /= l; out[2] /= l;
    return out;
  }
}
