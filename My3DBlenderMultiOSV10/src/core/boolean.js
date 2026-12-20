// Boolean operations on meshes. Both meshes are put on a fine integer grid, so that every question about them (which side of
// a plane, left or right of a line) has an exact answer: a floating point test with a known error bound first, and integers of
// any size when it cannot tell. Points where they meet are kept as exact fractions. The steps:
//   1. the triangles that meet, found with two bounding volume trees
//   2. the points and segments where they meet, shared by everything that touches them
//   3. each cut triangle split along its segments (a constrained triangulation)
//   4. patches between cuts, each inside or outside of the other mesh by its winding number
//   5. the kept pieces of a face joined back into polygons; faces nothing touched stay as they were
import { edgeKey, createMesh, triangulateFace } from './mesh.js';

const BITS = 2 ** 33; // the grid: this many steps from the middle to the farthest point, about 1e-10 of the size
const EPS = 2 ** -53;
const LEAF = 4;

const big = (x) => (x < 0n ? -x : x);
const gcd = (a, b) => { a = big(a); b = big(b); while (b) [a, b] = [b, a % b]; return a; };
const signOf = (x) => (x > 0n ? 1 : x < 0n ? -1 : 0);
/** N / D as a double, whatever their size. */
function ratio(n, d) {
  const [a, b] = [Number(n), Number(d)];
  if (Number.isFinite(a) && Number.isFinite(b)) return a / b;
  const shift = BigInt(Math.max(0, big(d).toString(16).length * 4 - 900, big(n).toString(16).length * 4 - 900));
  return Number(n >> shift) / Number(d >> shift);
}

// ─────────────── points

/** Exact points: grid vertices and fractions, each place once. `x, y, z` are doubles no further than 2⁻¹⁷ of a grid step away. */
class Points {
  constructor(expected) {
    this.x = []; this.y = []; this.z = [];
    this.exact = new Map(); // id → [X, Y, Z, W], for the points that are not on the grid
    this.grid = new Map();
    let size = 1024;
    while (size < expected * 2) size *= 2;
    this.mask = size - 1;
    this.head = new Int32Array(size).fill(-1);
    this.next = [];
  }

  hash(a, b, c) {
    let h = Math.imul(a | 0, 73856093) ^ Math.imul(b | 0, 19349663) ^ Math.imul(c | 0, 83492791);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    return (h ^ (h >>> 13)) & this.mask;
  }

  store(x, y, z, h) {
    const id = this.x.length;
    this.x.push(x); this.y.push(y); this.z.push(z);
    this.next.push(this.head[h]);
    this.head[h] = id;
    return id;
  }

  /** A point on the grid. */
  vertex(x, y, z) {
    const h = this.hash(x, y, z);
    for (let i = this.head[h]; i >= 0; i = this.next[i]) if (this.x[i] === x && this.y[i] === y && this.z[i] === z && !this.exact.has(i)) return i;
    return this.store(x, y, z, h);
  }

  /** A point given as fractions over one denominator. */
  fraction(X, Y, Z, W) {
    if (W < 0n) { X = -X; Y = -Y; Z = -Z; W = -W; }
    const [x, y, z] = [ratio(X, W), ratio(Y, W), ratio(Z, W)];
    const near = (v) => { const r = Math.round(v); const f = v - r; return Math.abs(Math.abs(f) - 0.5) < 1e-3 ? [r, f > 0 ? r + 1 : r - 1] : [r]; };
    for (const a of near(x)) for (const b of near(y)) for (const c of near(z)) {
      for (let i = this.head[this.hash(a, b, c)]; i >= 0; i = this.next[i]) {
        if (Math.abs(this.x[i] - x) > 1e-3 || Math.abs(this.y[i] - y) > 1e-3 || Math.abs(this.z[i] - z) > 1e-3) continue;
        const p = this.of(i);
        if (p[0] * W === X * p[3] && p[1] * W === Y * p[3] && p[2] * W === Z * p[3]) return i;
      }
    }
    const id = this.store(x, y, z, this.hash(Math.round(x), Math.round(y), Math.round(z)));
    if (W > 1n << 400n) { const g = gcd(gcd(X, Y), gcd(Z, W)); if (g > 1n) { X /= g; Y /= g; Z /= g; W /= g; } }
    this.exact.set(id, [X, Y, Z, W]);
    return id;
  }

  /** [X, Y, Z, W] of any point. */
  of(i) {
    const e = this.exact.get(i) ?? this.grid.get(i);
    if (e) return e;
    const made = [BigInt(this.x[i]), BigInt(this.y[i]), BigInt(this.z[i]), 1n];
    this.grid.set(i, made);
    return made;
  }

  coordinate(i, axis) { return axis === 0 ? this.x[i] : axis === 1 ? this.y[i] : this.z[i]; }

  /** Which of two points comes first along an axis: −1, 0 or 1. */
  compare(i, j, axis) {
    const d = this.coordinate(i, axis) - this.coordinate(j, axis);
    if (Math.abs(d) > 1e-3) return Math.sign(d);
    if (i === j) return 0;
    const [p, q] = [this.of(i), this.of(j)];
    return signOf(p[axis] * q[3] - q[axis] * p[3]);
  }

  /** On which side of the plane through grid points a, b, c the grid point d lies: 1 where its normal points. */
  side(a, b, c, d) {
    const { x, y, z } = this;
    const [ux, uy, uz] = [x[b] - x[a], y[b] - y[a], z[b] - z[a]];
    const [vx, vy, vz] = [x[c] - x[a], y[c] - y[a], z[c] - z[a]];
    const [wx, wy, wz] = [x[d] - x[a], y[d] - y[a], z[d] - z[a]];
    const [p1, p2, p3, p4, p5, p6] = [uy * vz, uz * vy, uz * vx, ux * vz, ux * vy, uy * vx];
    const det = (p1 - p2) * wx + (p3 - p4) * wy + (p5 - p6) * wz;
    const size = (Math.abs(p1) + Math.abs(p2)) * Math.abs(wx) + (Math.abs(p3) + Math.abs(p4)) * Math.abs(wy) + (Math.abs(p5) + Math.abs(p6)) * Math.abs(wz);
    if (Math.abs(det) > size * EPS * 12) return det > 0 ? 1 : -1;
    if (size === 0) return 0;
    const B = BigInt;
    return signOf((B(uy) * B(vz) - B(uz) * B(vy)) * B(wx) + (B(uz) * B(vx) - B(ux) * B(vz)) * B(wy) + (B(ux) * B(vy) - B(uy) * B(vx)) * B(wz));
  }

  /** Twice the signed area of i, j, k seen along an axis, as a sign: 1 for counter-clockwise in (p, q). */
  turn(i, j, k, p, q) {
    if (i === j || j === k || k === i) return 0;
    const [P, Q] = [p === 0 ? this.x : p === 1 ? this.y : this.z, q === 0 ? this.x : q === 1 ? this.y : this.z];
    const [ax, ay, bx, by] = [P[j] - P[i], Q[j] - Q[i], P[k] - P[i], Q[k] - Q[i]];
    const [l, r] = [ax * by, ay * bx];
    const off = this.exact.size ? 2 ** -16 : 0;
    const bound = (Math.abs(l) + Math.abs(r)) * EPS * 6 + off * (Math.abs(ax) + Math.abs(ay) + Math.abs(bx) + Math.abs(by) + off * 2);
    if (Math.abs(l - r) > bound) return l > r ? 1 : -1;
    const [a, b, c] = [this.of(i), this.of(j), this.of(k)];
    return signOf(turnOf(a, b, c, p, q));
  }
}

const turnOf = (a, b, c, p, q) => a[p] * (b[q] * c[3] - b[3] * c[q]) - a[q] * (b[p] * c[3] - b[3] * c[p]) + a[3] * (b[p] * c[q] - b[q] * c[p]);

// ─────────────── trees

/** A bounding volume tree over triangles, with what the winding number needs: each node's summed area vector, centre and reach. */
class Tree {
  constructor(points, tris, ids) {
    this.points = points;
    this.tris = tris;
    const n = ids.length;
    this.ids = ids;
    const { x, y, z } = points;
    this.box = new Float64Array(tris.length * 2); // min, max of each triangle (tris.length = 3 × triangles)
    const mid = new Float64Array(tris.length);
    for (const t of ids) {
      const [a, b, c] = [tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]];
      [x, y, z].forEach((v, k) => {
        const [lo, hi] = [Math.min(v[a], v[b], v[c]), Math.max(v[a], v[b], v[c])];
        this.box[t * 6 + k] = lo;
        this.box[t * 6 + 3 + k] = hi;
        mid[t * 3 + k] = (lo + hi) / 2;
      });
    }
    const most = Math.max(1, Math.ceil((n / LEAF) * 4) + 8);
    this.bounds = new Float64Array(most * 6);
    this.start = new Int32Array(most);
    this.end = new Int32Array(most);
    this.left = new Int32Array(most).fill(-1);
    this.dipole = new Float64Array(most * 7);
    this.count = 0;
    if (n) this.build(0, n, mid);
  }

  build(start, end, mid) {
    const node = this.count++;
    const { ids, box, bounds } = this;
    const o = node * 6;
    for (let k = 0; k < 3; k++) { bounds[o + k] = Infinity; bounds[o + 3 + k] = -Infinity; }
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i++) {
      const t = ids[i];
      for (let k = 0; k < 3; k++) {
        if (box[t * 6 + k] < bounds[o + k]) bounds[o + k] = box[t * 6 + k];
        if (box[t * 6 + 3 + k] > bounds[o + 3 + k]) bounds[o + 3 + k] = box[t * 6 + 3 + k];
        const m = mid[t * 3 + k];
        if (m < lo[k]) lo[k] = m;
        if (m > hi[k]) hi[k] = m;
      }
    }
    this.start[node] = start;
    this.end[node] = end;
    const span = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    const axis = span[0] >= span[1] && span[0] >= span[2] ? 0 : span[1] >= span[2] ? 1 : 2;
    if (end - start <= LEAF || !(span[axis] > 0)) { this.sum(node); return node; }
    // The middle by count (quickselect), so the tree is balanced.
    const half = (start + end) >> 1;
    let [l, r] = [start, end - 1];
    while (l < r) {
      const pivot = mid[ids[(l + r) >> 1] * 3 + axis];
      let [i, j] = [l, r];
      while (i <= j) {
        while (mid[ids[i] * 3 + axis] < pivot) i++;
        while (mid[ids[j] * 3 + axis] > pivot) j--;
        if (i <= j) { const s = ids[i]; ids[i] = ids[j]; ids[j] = s; i++; j--; }
      }
      if (half <= j) r = j; else if (half >= i) l = i; else break;
    }
    this.left[node] = this.build(start, half, mid);
    this.right ??= new Int32Array(this.left.length);
    this.right[node] = this.build(half, end, mid);
    this.join(node);
    return node;
  }

  /** A leaf's area vector, centre and area (the area becomes the reach once the parent has used it). */
  sum(node) {
    const { x, y, z } = this.points;
    const { tris, ids, dipole } = this;
    let nx = 0, ny = 0, nz = 0, cx = 0, cy = 0, cz = 0, area = 0;
    for (let i = this.start[node]; i < this.end[node]; i++) {
      const t = ids[i] * 3;
      const a = tris[t], b = tris[t + 1], c = tris[t + 2];
      const ux = x[b] - x[a], uy = y[b] - y[a], uz = z[b] - z[a], vx = x[c] - x[a], vy = y[c] - y[a], vz = z[c] - z[a];
      const px = (uy * vz - uz * vy) / 2, py = (uz * vx - ux * vz) / 2, pz = (ux * vy - uy * vx) / 2;
      const s = Math.sqrt(px * px + py * py + pz * pz);
      nx += px; ny += py; nz += pz;
      cx += (x[a] + x[b] + x[c]) * s; cy += (y[a] + y[b] + y[c]) * s; cz += (z[a] + z[b] + z[c]) * s;
      area += s;
    }
    const o = node * 7;
    dipole[o] = nx; dipole[o + 1] = ny; dipole[o + 2] = nz;
    dipole[o + 3] = cx / 3; dipole[o + 4] = cy / 3; dipole[o + 5] = cz / 3;
    dipole[o + 6] = area;
    if (!node) this.settle(node);
  }

  join(node) {
    const d = this.dipole;
    const o = node * 7, l = this.left[node] * 7, r = this.right[node] * 7;
    for (let k = 0; k < 7; k++) d[o + k] = d[l + k] + d[r + k];
    this.settle(this.left[node]);
    this.settle(this.right[node]);
    if (!node) this.settle(node);
  }

  settle(node) {
    const { dipole, bounds } = this;
    const o = node * 7, b = node * 6;
    const area = dipole[o + 6];
    let reach = 0;
    for (let k = 0; k < 3; k++) {
      const c = area > 0 ? dipole[o + 3 + k] / area : (bounds[b + k] + bounds[b + 3 + k]) / 2;
      dipole[o + 3 + k] = c;
      reach += Math.max(c - bounds[b + k], bounds[b + 3 + k] - c) ** 2;
    }
    dipole[o + 6] = Math.sqrt(reach);
  }

  /** How many times the surface goes round a point. `skip`: triangles the point lies on, which then count half for each side. */
  winding(px, py, pz, skip) {
    if (!this.count) return 0;
    const { x, y, z } = this.points;
    const { tris, ids, dipole, left, right, start, end } = this;
    const stack = [0];
    let total = 0;
    while (stack.length) {
      const node = stack.pop();
      const o = node * 7;
      const [dx, dy, dz] = [dipole[o + 3] - px, dipole[o + 4] - py, dipole[o + 5] - pz];
      const d = Math.hypot(dx, dy, dz);
      // Far enough to be seen as one small patch.
      if (d > dipole[o + 6] * 3) { total += (dipole[o] * dx + dipole[o + 1] * dy + dipole[o + 2] * dz) / (d * d * d); continue; }
      if (left[node] >= 0) { stack.push(left[node], right[node]); continue; }
      for (let i = start[node]; i < end[node]; i++) {
        if (skip && skip.includes(ids[i])) continue;
        const t = ids[i] * 3;
        const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
        const [ax, ay, az, bx, by, bz, cx, cy, cz] = [x[a] - px, y[a] - py, z[a] - pz, x[b] - px, y[b] - py, z[b] - pz, x[c] - px, y[c] - py, z[c] - pz];
        const [la, lb, lc] = [Math.hypot(ax, ay, az), Math.hypot(bx, by, bz), Math.hypot(cx, cy, cz)];
        const det = ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
        const div = la * lb * lc + (ax * bx + ay * by + az * bz) * lc + (bx * cx + by * cy + bz * cz) * la + (cx * ax + cy * ay + cz * az) * lb;
        total += 2 * Math.atan2(det, div);
      }
    }
    return total / (4 * Math.PI);
  }
}

/** Calls `found(t, u)` for each pair of triangles whose boxes touch. With one tree, each pair of its own once. */
function overlaps(a, b, found) {
  if (!a.count || !b.count) return;
  const touch = (p, i, q, j) => p[i] <= q[j + 3] && q[j] <= p[i + 3] && p[i + 1] <= q[j + 4] && q[j + 1] <= p[i + 4] && p[i + 2] <= q[j + 5] && q[j + 2] <= p[i + 5];
  const same = a === b;
  const stack = [0, 0];
  while (stack.length) {
    const [m, n] = [stack.pop(), stack.pop()];
    if (!touch(a.bounds, n * 6, b.bounds, m * 6)) continue;
    const [leafA, leafB] = [a.left[n] < 0, b.left[m] < 0];
    if (leafA && leafB) {
      for (let i = a.start[n]; i < a.end[n]; i++) for (let j = same && m === n ? i + 1 : b.start[m]; j < b.end[m]; j++) {
        if (touch(a.box, a.ids[i] * 6, b.box, b.ids[j] * 6)) found(a.ids[i], b.ids[j]);
      }
    } else if (same && m === n) stack.push(a.left[n], a.left[n], a.left[n], a.right[n], a.right[n], a.right[n]);
    else if (leafB || (!leafA && a.end[n] - a.start[n] >= b.end[m] - b.start[m])) stack.push(a.left[n], m, a.right[n], m);
    else stack.push(n, b.left[m], n, b.right[m]);
  }
}

// ─────────────── one triangle, split

/** A triangulation of one source triangle that takes points and segments, with exact tests. Vertices are point ids. */
class Split {
  constructor(points, corners, axes) {
    this.points = points;
    [this.p, this.q] = axes;
    this.at = new Map(); // point → one triangle that has it
    this.v = [...corners];
    this.n = [-1, -1, -1]; // the neighbour across the edge opposite each corner
    this.kept = new Map(); // edge → the segments that run along it
    for (const c of corners) this.at.set(c, 0);
    this.last = 0;
  }

  turn(i, j, k) { return this.points.turn(i, j, k, this.p, this.q); }

  key(a, b) { return a < b ? a * 67108864 + b : b * 67108864 + a; }

  /** The triangle and corner opposite the edge a–b, or null. */
  edge(a, b) {
    let found = null;
    this.around(a, (t, k) => {
      if (this.v[t * 3 + ((k + 1) % 3)] === b) { found = [t, (k + 2) % 3]; return true; }
      if (this.v[t * 3 + ((k + 2) % 3)] === b) { found = [t, (k + 1) % 3]; return true; }
      return false;
    });
    return found;
  }

  /** Visits the triangles round a point with the point's corner in each, until `visit` returns true. */
  around(a, visit) {
    const first = this.at.get(a);
    const cornerOf = (t) => (this.v[t * 3] === a ? 0 : this.v[t * 3 + 1] === a ? 1 : 2);
    let t = first;
    do {
      const k = cornerOf(t);
      if (visit(t, k)) return;
      t = this.n[t * 3 + ((k + 1) % 3)];
    } while (t >= 0 && t !== first);
    if (t === first) return;
    t = this.n[first * 3 + ((cornerOf(first) + 2) % 3)];
    while (t >= 0) {
      const k = cornerOf(t);
      if (visit(t, k)) return;
      t = this.n[t * 3 + ((k + 2) % 3)];
    }
  }

  link(t, k, other, was) {
    this.n[t * 3 + k] = other;
    if (other >= 0) for (let i = 0; i < 3; i++) if (this.n[other * 3 + i] === was) { this.n[other * 3 + i] = t; return; }
  }

  set(t, a, b, c) {
    this.v[t * 3] = a; this.v[t * 3 + 1] = b; this.v[t * 3 + 2] = c;
    this.at.set(a, t); this.at.set(b, t); this.at.set(c, t);
  }

  /** The triangle with the point in it or on it: [triangle, the corner opposite the edge it is on, or −1]. */
  locate(g) {
    const check = (t) => {
      let on = -1;
      for (let k = 0; k < 3; k++) {
        const s = this.turn(this.v[t * 3 + ((k + 1) % 3)], this.v[t * 3 + ((k + 2) % 3)], g);
        if (s < 0) return [k, -1];
        if (s === 0) on = k;
      }
      return [-1, on];
    };
    let t = this.last;
    const total = this.v.length / 3;
    for (let steps = 0; steps < total + 8; steps++) {
      const [out, on] = check(t);
      if (out < 0) return [t, on];
      const next = this.n[t * 3 + out];
      if (next < 0) break;
      t = next;
    }
    for (t = 0; t < total; t++) { const [out, on] = check(t); if (out < 0) return [t, on]; }
    return null;
  }

  insert(g) {
    if (this.at.has(g)) return true;
    const found = this.locate(g);
    if (!found) return false;
    const [t, on] = found;
    const { v, n } = this;
    const fresh = () => { const i = v.length / 3; v.push(0, 0, 0); n.push(-1, -1, -1); return i; };
    if (on < 0) {
      const [a, b, c, na, nb, nc] = [v[t * 3], v[t * 3 + 1], v[t * 3 + 2], n[t * 3], n[t * 3 + 1], n[t * 3 + 2]];
      const [u, w] = [fresh(), fresh()];
      this.set(t, g, b, c); this.set(u, g, c, a); this.set(w, g, a, b);
      n[t * 3 + 1] = u; n[t * 3 + 2] = w; n[t * 3] = na;
      n[u * 3 + 1] = w; n[u * 3 + 2] = t; this.link(u, 0, nb, t);
      n[w * 3 + 1] = t; n[w * 3 + 2] = u; this.link(w, 0, nc, t);
      this.last = t;
      this.legal([[t, 0], [u, 0], [w, 0]]);
      return true;
    }
    // On an edge: both sides of it are cut in two, and what runs along it runs along both halves.
    const [a, b, c] = [v[t * 3 + on], v[t * 3 + ((on + 1) % 3)], v[t * 3 + ((on + 2) % 3)]];
    const [nb, nc, s] = [n[t * 3 + ((on + 1) % 3)], n[t * 3 + ((on + 2) % 3)], n[t * 3 + on]];
    const runs = this.kept.get(this.key(b, c));
    if (runs) { for (const r of runs) r.on.add(g); this.kept.delete(this.key(b, c)); this.kept.set(this.key(b, g), runs); this.kept.set(this.key(g, c), [...runs]); }
    const u = fresh();
    if (s < 0) {
      this.set(t, a, b, g); this.set(u, a, g, c);
      n[t * 3] = -1; n[t * 3 + 1] = u; n[t * 3 + 2] = nc;
      n[u * 3] = -1; n[u * 3 + 2] = t; this.link(u, 1, nb, t);
      this.last = t;
      this.legal([[t, 2], [u, 1]]);
      return true;
    }
    const k = [0, 1, 2].find((i) => n[s * 3 + i] === t && v[s * 3 + ((i + 1) % 3)] === c);
    const d = v[s * 3 + k];
    const [sb, sc] = [n[s * 3 + ((k + 1) % 3)], n[s * 3 + ((k + 2) % 3)]]; // across b–d, across d–c
    const w = fresh();
    this.set(t, a, b, g); this.set(u, a, g, c); this.set(s, d, g, b); this.set(w, d, c, g);
    n[t * 3] = s; n[t * 3 + 1] = u; n[t * 3 + 2] = nc;
    n[u * 3] = w; n[u * 3 + 2] = t; this.link(u, 1, nb, t);
    n[s * 3] = t; n[s * 3 + 1] = sb; n[s * 3 + 2] = w;
    n[w * 3] = u; n[w * 3 + 1] = s; this.link(w, 2, sc, s);
    this.last = t;
    this.legal([[t, 2], [u, 1], [s, 1], [w, 2]]);
    return true;
  }

  /** Turns the edge opposite corner k of t into the other diagonal. The two triangles must make a convex quad. */
  flip(t, k) {
    const { v, n } = this;
    const s = n[t * 3 + k];
    const [a, b, c] = [v[t * 3 + k], v[t * 3 + ((k + 1) % 3)], v[t * 3 + ((k + 2) % 3)]];
    const j = [0, 1, 2].find((i) => n[s * 3 + i] === t && v[s * 3 + ((i + 1) % 3)] === c);
    const d = v[s * 3 + j];
    const [ca, ab, bd, dc] = [n[t * 3 + ((k + 1) % 3)], n[t * 3 + ((k + 2) % 3)], n[s * 3 + ((j + 1) % 3)], n[s * 3 + ((j + 2) % 3)]];
    this.set(t, a, b, d); this.set(s, a, d, c);
    n[t * 3 + 1] = s; n[t * 3 + 2] = ab; this.link(t, 0, bd, s);
    n[s * 3 + 2] = t; n[s * 3] = dc; this.link(s, 1, ca, t);
    return [t, s, a, d];
  }

  convex(t, k) {
    const { v, n } = this;
    const s = n[t * 3 + k];
    if (s < 0) return false;
    const [a, b, c] = [v[t * 3 + k], v[t * 3 + ((k + 1) % 3)], v[t * 3 + ((k + 2) % 3)]];
    const d = v[s * 3] !== b && v[s * 3] !== c ? v[s * 3] : v[s * 3 + 1] !== b && v[s * 3 + 1] !== c ? v[s * 3 + 1] : v[s * 3 + 2];
    return this.turn(a, b, d) > 0 && this.turn(a, d, c) > 0;
  }

  /** Delaunay by flipping. The circle test only asks for better shapes, so it need not be exact. */
  legal(stack) {
    const { v, n, points: g, p, q } = this;
    const [P, Q] = [p === 0 ? g.x : p === 1 ? g.y : g.z, q === 0 ? g.x : q === 1 ? g.y : g.z];
    let left = 64 + v.length;
    while (stack.length && left-- > 0) {
      const [t, k] = stack.pop();
      const s = n[t * 3 + k];
      if (s < 0) continue;
      const [a, b, c] = [v[t * 3 + k], v[t * 3 + ((k + 1) % 3)], v[t * 3 + ((k + 2) % 3)]];
      if (this.kept.has(this.key(b, c))) continue;
      const d = v[s * 3] !== b && v[s * 3] !== c ? v[s * 3] : v[s * 3 + 1] !== b && v[s * 3 + 1] !== c ? v[s * 3 + 1] : v[s * 3 + 2];
      const [ax, ay, bx, by, cx, cy] = [P[a] - P[d], Q[a] - Q[d], P[b] - P[d], Q[b] - Q[d], P[c] - P[d], Q[c] - Q[d]];
      const [la, lb, lc] = [ax * ax + ay * ay, bx * bx + by * by, cx * cx + cy * cy];
      const det = la * (bx * cy - by * cx) + lb * (cx * ay - cy * ax) + lc * (ax * by - ay * bx);
      if (!(det > (la + lb + lc) ** 2 * 1e-12) || !this.convex(t, k)) continue;
      const [x, y] = this.flip(t, k);
      stack.push([x, 0], [y, 0]);
    }
  }

  mark(a, b, seg) {
    const key = this.key(a, b);
    const runs = this.kept.get(key);
    if (!runs) this.kept.set(key, [seg]);
    else if (!runs.includes(seg)) runs.push(seg);
  }

  /** Makes the segment from u to v out of edges. Points met on the way go into `seg.on`, and so do crossings with earlier ones. */
  segment(u, v, seg) {
    let guard = 0;
    const work = [[u, v]];
    const axis = this.points.compare(u, v, this.p) !== 0 ? this.p : this.q;
    const way = this.points.compare(v, u, axis);
    while (work.length && guard++ < 1e6) {
      const [from, to] = work.pop();
      if (from === to) continue;
      let hit = null; // the point the first stretch ends at
      let cross = null; // [a, b]: the edge across the way
      let start = -1;
      this.around(from, (t, k) => {
        const [a, b] = [this.v[t * 3 + ((k + 1) % 3)], this.v[t * 3 + ((k + 2) % 3)]];
        if (a === to || b === to) { hit = to; return true; }
        const [sa, sb] = [this.turn(from, to, a), this.turn(from, to, b)];
        if (sa === 0 && this.points.compare(a, from, axis) === way) { hit = a; return true; }
        if (sb === 0 && this.points.compare(b, from, axis) === way) { hit = b; return true; }
        if (sa < 0 && sb > 0) { cross = [a, b]; start = t; return true; }
        return false;
      });
      if (hit !== null) {
        if (hit !== v) seg.on.add(hit);
        this.mark(from, hit, seg);
        if (hit !== to) work.push([hit, to]);
        continue;
      }
      if (!cross) return false;
      // March to the next point on the way, over edges that can be turned; one that has to stay is cut where it is crossed.
      const crossed = [];
      let t = start;
      let stop = null;
      let split = null;
      while (stop === null) {
        const [a, b] = cross;
        const runs = this.kept.get(this.key(a, b));
        if (runs) { split = [a, b, runs]; break; }
        crossed.push([a, b]);
        const k = [0, 1, 2].find((i) => this.v[t * 3 + i] !== a && this.v[t * 3 + i] !== b);
        t = this.n[t * 3 + k];
        if (t < 0) return false;
        const c = [0, 1, 2].map((i) => this.v[t * 3 + i]).find((x) => x !== a && x !== b);
        const s = c === to ? 0 : this.turn(from, to, c);
        if (s === 0) stop = c;
        else if (s < 0) cross = [c, b];
        else cross = [a, c];
      }
      if (split) {
        const [a, b, runs] = split;
        const g = this.meet(from, to, a, b);
        for (const r of runs) r.on.add(g);
        seg.on.add(g);
        if (!this.insert(g)) return false;
        work.push([g, to], [from, g]);
        continue;
      }
      let spin = crossed.length * crossed.length * 4 + 64;
      while (crossed.length && spin-- > 0) {
        const [a, b] = crossed.shift();
        const e = this.edge(a, b);
        if (!e) continue;
        if (!this.convex(e[0], e[1])) { crossed.push([a, b]); continue; }
        const [, , c, d] = this.flip(e[0], e[1]);
        if (c !== from && c !== stop && d !== from && d !== stop && this.turn(from, stop, c) * this.turn(from, stop, d) < 0) crossed.push([c, d]);
      }
      if (stop !== v) seg.on.add(stop);
      this.mark(from, stop, seg);
      if (stop !== to) work.push([stop, to]);
    }
    return true;
  }

  /** The exact point where the lines a–b and c–d cross. */
  meet(a, b, c, d) {
    const [A, B, C, D] = [a, b, c, d].map((i) => this.points.of(i));
    const [s, t] = [big(turnOf(C, D, A, this.p, this.q)), big(turnOf(C, D, B, this.p, this.q))];
    return this.points.fraction(A[0] * t + B[0] * s, A[1] * t + B[1] * s, A[2] * t + B[2] * s, A[3] * t + B[3] * s);
  }
}

// ─────────────── the arrangement

/** Edges of a triangle list: an id for each side of each triangle, and how to reach the triangles at an edge. */
function edgesOf(tris) {
  const sides = tris.length;
  let size = 1024;
  while (size < sides * 1.5) size *= 2;
  const table = new Int32Array(size).fill(-1);
  const edge = new Int32Array(sides); // side k of triangle t runs from corner k to corner k + 1
  const next = new Int32Array(sides).fill(-1);
  const head = new Int32Array(sides).fill(-1);
  const ends = new Int32Array(sides * 2);
  let count = 0;
  for (let s = 0; s < sides; s++) {
    const t = s - (s % 3);
    const [p, q] = [tris[s], tris[t + ((s + 1) % 3)]];
    const [a, b] = p < q ? [p, q] : [q, p];
    let h = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663)) >>> 0;
    h = (h ^ (h >>> 14)) & (size - 1);
    while (table[h] >= 0 && (ends[table[h] * 2] !== a || ends[table[h] * 2 + 1] !== b)) h = (h + 1) & (size - 1);
    if (table[h] < 0) { table[h] = count; ends[count * 2] = a; ends[count * 2 + 1] = b; count++; }
    edge[s] = table[h];
    next[s] = head[table[h]];
    head[table[h]] = s;
  }
  return { edge, next, head, ends, count };
}

/**
 * Boolean of two meshes (vertices already in the same space): 'UNION' | 'DIFFERENCE' | 'INTERSECT'.
 * `self`: overlapping parts within one mesh are resolved too. Materials keep their slot number, unless `slots` (how many the
 * first mesh's object has) says there is no such slot: then the first.
 */
export function booleanMesh(meshA, meshB, operation = 'DIFFERENCE', { self = false, slots = 0 } = {}) {
  const meshes = [meshA, meshB];
  let reach = 0;
  for (const m of meshes) for (const v of m.verts) reach = Math.max(reach, Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2]));
  if (!(reach > 0)) reach = 1;
  const scale = 2 ** Math.floor(Math.log2(BITS / reach));
  const points = new Points(meshA.verts.length + meshB.verts.length);
  const ids = meshes.map((m) => Int32Array.from(m.verts, (v) => points.vertex(Math.round(v[0] * scale) + 0, Math.round(v[1] * scale) + 0, Math.round(v[2] * scale) + 0)));
  const gridCount = points.x.length;
  // The vertex each point came from, the first mesh's before the second's.
  const origin = new Int32Array(gridCount).fill(-1);
  ids.forEach((list, m) => list.forEach((g, i) => { if (origin[g] < 0) origin[g] = m ? meshA.verts.length + i : i; }));

  // An edge shorter than the grid can show is no edge: its ends become one vertex. Other vertices in one place stay apart.
  const alias = new Map();
  const lead = (i) => { while (alias.has(i)) i = alias.get(i); return i; };
  meshes.forEach((mesh, m) => {
    const base = m ? meshA.verts.length : 0;
    for (const face of mesh.faces) for (let k = 0; k < face.length; k++) {
      const [a, b] = [face[k], face[(k + 1) % face.length]];
      if (a === b || ids[m][a] !== ids[m][b]) continue;
      const [p, q] = [lead(a + base), lead(b + base)];
      if (p !== q) alias.set(Math.max(p, q), Math.min(p, q));
    }
  });

  // ── Triangles of both
  const tris = [];
  const triFace = []; // face number, the second mesh's after the first's
  const triCorner = []; // which corners of the face
  const faceTris = [];
  const facesA = meshA.faces.length;
  meshes.forEach((mesh, m) => {
    const base = m ? facesA : 0;
    mesh.faces.forEach((face, f) => {
      faceTris.push([]);
      if (face.length < 3) return;
      for (const c of triangulateFace(mesh, face)) {
        faceTris[base + f].push(triFace.length);
        triFace.push(base + f);
        triCorner.push(c);
        tris.push(ids[m][face[c[0]]], ids[m][face[c[1]]], ids[m][face[c[2]]]);
      }
    });
  });
  const total = triFace.length;
  const second = triFace.findIndex((f) => f >= facesA);
  const split = second < 0 ? total : second;
  let edges = edgesOf(tris);
  /** Closed: every edge is gone along once each way. */
  const closed = [true, true];
  for (let e = 0; e < edges.count; e++) {
    if (edges.ends[e * 2] === edges.ends[e * 2 + 1]) continue;
    const sum = [0, 0];
    for (let i = edges.head[e]; i >= 0; i = edges.next[i]) sum[i < split * 3 ? 0 : 1] += tris[i] === edges.ends[e * 2] ? 1 : -1;
    if (sum[0]) closed[0] = false;
    if (sum[1]) closed[1] = false;
  }
  // A mirrored object comes inside out: it is turned for the work, or its inside would be outside.
  const turned = [0, 1].map((m) => {
    let volume = 0;
    const { x, y, z } = points;
    for (let t = m ? split : 0; t < (m ? total : split); t++) {
      const [a, b, c] = [tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]];
      volume += x[a] * (y[b] * z[c] - z[b] * y[c]) + y[a] * (z[b] * x[c] - x[b] * z[c]) + z[a] * (x[b] * y[c] - y[b] * x[c]);
    }
    if (!(volume < 0) || !closed[m]) return false; // open: which side is out is the normals' word
    for (let t = m ? split : 0; t < (m ? total : split); t++) { const s = tris[t * 3 + 1]; tris[t * 3 + 1] = tris[t * 3 + 2]; tris[t * 3 + 2] = s; const c = triCorner[t]; triCorner[t] = [c[0], c[2], c[1]]; }
    return true;
  });
  const axesOf = new Array(total); // the two axes a triangle is looked at along, counter-clockwise; null when it has no area
  const planes = new Map();
  const planeOf = (t) => {
    let n = planes.get(t);
    if (!n) {
      const [A, B, C] = [0, 1, 2].map((k) => points.of(tris[t * 3 + k]));
      const [u, v] = [[B[0] - A[0], B[1] - A[1], B[2] - A[2]], [C[0] - A[0], C[1] - A[1], C[2] - A[2]]];
      n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0], A];
      planes.set(t, n);
    }
    return n;
  };
  const viewOf = (t) => {
    if (axesOf[t] !== undefined) return axesOf[t];
    const { x, y, z } = points;
    const [a, b, c] = [tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]];
    const [ux, uy, uz, vx, vy, vz] = [x[b] - x[a], y[b] - y[a], z[b] - z[a], x[c] - x[a], y[c] - y[a], z[c] - z[a]];
    const size = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx].map(Math.abs);
    for (const k of [0, 1, 2].sort((i, j) => size[j] - size[i])) {
      const s = points.turn(a, b, c, (k + 1) % 3, (k + 2) % 3);
      if (s) return (axesOf[t] = s > 0 ? [(k + 1) % 3, (k + 2) % 3] : [(k + 2) % 3, (k + 1) % 3]);
    }
    return (axesOf[t] = null);
  };
  if (turned[0] || turned[1]) edges = edgesOf(tris);
  const { edge, next, head, ends } = edges;

  // ── Where they meet. A segment knows the points on it and the triangles it lies in, so that all of them are split alike.
  const segs = new Map();
  const segOf = (u, v) => {
    const key = u < v ? u * 67108864 + v : v * 67108864 + u;
    let s = segs.get(key);
    if (!s) { s = { u: Math.min(u, v), v: Math.max(u, v), on: new Set(), in: new Set() }; segs.set(key, s); }
    return s;
  };
  const borderSeg = (e) => {
    const s = segOf(ends[e * 2], ends[e * 2 + 1]);
    if (!s.border) { s.border = true; for (let i = head[e]; i >= 0; i = next[i]) s.in.add((i / 3) | 0); }
    return s;
  };
  const inside = new Map(); // triangle → the segments across it
  const spots = new Map(); // triangle → lone points in it
  const flats = new Map(); // triangle → triangles of the other mesh in its plane that overlap it
  const cuts = new Map();
  const isCorner = (t, g) => tris[t * 3] === g || tris[t * 3 + 1] === g || tris[t * 3 + 2] === g;
  const push = (map, key, value) => { const list = map.get(key); if (!list) map.set(key, [value]); else if (!list.includes(value)) list.push(value); };

  /** Is a grid point of the plane in the closed triangle? When it is on a side, that side learns of it. */
  const holds = (t, g) => {
    if (isCorner(t, g)) return true;
    const [p, q] = viewOf(t);
    const on = [];
    for (let k = 0; k < 3; k++) {
      const s = points.turn(tris[t * 3 + k], tris[t * 3 + ((k + 1) % 3)], g, p, q);
      if (s < 0) return false;
      if (s === 0) on.push(k);
    }
    for (const k of on) borderSeg(edge[t * 3 + k]).on.add(g);
    return true;
  };
  /** Side k of triangle t against the plane of u, which it crosses: the point, when it is in u. */
  const pierce = (t, k, u) => {
    const key = edge[t * 3 + k] * total + u;
    let g = cuts.get(key);
    if (g !== undefined) return g;
    const e = edge[t * 3 + k];
    const [a, b] = [ends[e * 2], ends[e * 2 + 1]];
    const s = [0, 1, 2].map((i) => points.side(a, b, tris[u * 3 + i], tris[u * 3 + ((i + 1) % 3)]));
    g = -1;
    if (!(s.includes(1) && s.includes(-1))) {
      const n = planeOf(u);
      const [A, B] = [points.of(a), points.of(b)];
      const height = (P) => big(n[0] * (P[0] - n[3][0]) + n[1] * (P[1] - n[3][1]) + n[2] * (P[2] - n[3][2]));
      const [da, db] = [height(A), height(B)];
      g = points.fraction(A[0] * db + B[0] * da, A[1] * db + B[1] * da, A[2] * db + B[2] * da, da + db);
      borderSeg(e).on.add(g);
      s.forEach((x, i) => { if (x === 0 && !isCorner(u, g)) borderSeg(edge[u * 3 + i]).on.add(g); });
    }
    cuts.set(key, g);
    return g;
  };
  const record = (t, found) => {
    if (found.length === 1) { if (!isCorner(t, found[0])) push(spots, t, found[0]); return; }
    const [g, h] = found;
    if (isCorner(t, g) && isCorner(t, h)) return; // one of its own sides
    const s = segOf(g, h);
    s.in.add(t);
    push(inside, t, s);
  };
  const flat = (t, u) => {
    const [p, q] = viewOf(t);
    const way = viewOf(u)[0] === p ? 1 : -1; // the same way up?
    const T = [0, 1, 2].map((k) => tris[t * 3 + k]);
    const U = [0, 1, 2].map((k) => tris[u * 3 + k]);
    const area = new Set();
    const along = (M, N, n, host) => { // each side of M, as far as it runs in N
      for (let k = 0; k < 3; k++) {
        const [a, b] = [M[k], M[(k + 1) % 3]];
        const found = new Set();
        for (const g of [a, b]) if (holds(n, g)) found.add(g);
        for (let j = 0; j < 3; j++) {
          const [c, d] = [N[j], N[(j + 1) % 3]];
          const [sc, sd] = [points.turn(a, b, c, p, q), points.turn(a, b, d, p, q)];
          if (sc === 0 && c !== a && c !== b && points.compare(c, a, points.compare(a, b, p) ? p : q) * points.compare(c, b, points.compare(a, b, p) ? p : q) < 0) { found.add(c); borderSeg(edge[host * 3 + k]).on.add(c); }
          if (sc * sd >= 0) continue;
          const [sa, sb] = [points.turn(c, d, a, p, q), points.turn(c, d, b, p, q)];
          if (sa * sb >= 0) continue;
          const [A, B, C, D] = [a, b, c, d].map((i) => points.of(i));
          const [s, r] = [big(turnOf(C, D, A, p, q)), big(turnOf(C, D, B, p, q))];
          const g = points.fraction(A[0] * r + B[0] * s, A[1] * r + B[1] * s, A[2] * r + B[2] * s, A[3] * r + B[3] * s);
          found.add(g);
          borderSeg(edge[host * 3 + k]).on.add(g);
          borderSeg(edge[n * 3 + j]).on.add(g);
        }
        for (const g of found) area.add(g);
        if (found.size) record(n, [...found].slice(0, 2));
      }
    };
    along(U, T, t, u);
    along(T, U, u, t);
    if (area.size > 2) { push(flats, t, [u, way]); push(flats, u, [t, way]); }
  };
  /** Two triangles of one mesh that only touch as neighbours do, at a corner or a side they share. */
  const neighbours = (t, u, st) => {
    const mine = [0, 1, 2].filter((k) => isCorner(u, tris[t * 3 + k]));
    if (mine.length === 1) return st.reduce((s, v) => s + v, 0) ** 2 === 4;
    if (mine.length !== 2) return false;
    const k = 3 - mine[0] - mine[1];
    if (st[k]) return true;
    const [a, b] = mine.map((i) => tris[t * 3 + i]);
    const other = [0, 1, 2].map((i) => tris[u * 3 + i]).find((g) => g !== a && g !== b);
    const [p, q] = viewOf(t);
    return points.turn(a, b, tris[t * 3 + k], p, q) !== points.turn(a, b, other, p, q);
  };
  const meet = (t, u) => {
    if (!viewOf(t) || !viewOf(u)) return;
    const st = [0, 1, 2].map((k) => points.side(tris[u * 3], tris[u * 3 + 1], tris[u * 3 + 2], tris[t * 3 + k]));
    if (Math.abs(st[0] + st[1] + st[2]) === 3) return;
    if ((t < split) === (u < split) && neighbours(t, u, st)) return;
    if (!st[0] && !st[1] && !st[2]) { flat(t, u); return; }
    const su = [0, 1, 2].map((k) => points.side(tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2], tris[u * 3 + k]));
    if (Math.abs(su[0] + su[1] + su[2]) === 3) return;
    const found = [];
    const add = (g) => { if (g >= 0 && !found.includes(g)) found.push(g); };
    for (const [m, s, n] of [[t, st, u], [u, su, t]]) for (let k = 0; k < 3; k++) {
      if (s[k] === 0) { if (holds(n, tris[m * 3 + k])) add(tris[m * 3 + k]); } else if (s[k] * s[(k + 1) % 3] < 0) add(pierce(m, k, n));
    }
    if (found.length) { record(t, found); record(u, found); }
  };
  const list = (from, to) => Int32Array.from({ length: to - from }, (_, i) => from + i);
  const trees = [new Tree(points, tris, list(0, split)), new Tree(points, tris, list(split, total))];
  overlaps(trees[0], trees[1], meet);
  if (self) [0, 1].forEach((m) => { if (closed[m]) overlaps(trees[m], trees[m], meet); });

  // ── Split what is cut, until no segment has a point that one of its triangles does not
  const parts = new Map(); // triangle → its pieces, three point ids each
  const dirty = new Set([...inside.keys(), ...spots.keys()]);
  for (const s of segs.values()) if (s.on.size) for (const t of s.in) dirty.add(t);
  // A triangle without area folds away when its face is cut, and its long side takes the point between.
  for (const t of dirty) {
    dirty.delete(t);
    if (!parts.has(t)) for (const o of faceTris[triFace[t]]) if (o !== t && !viewOf(o) && !parts.has(o)) dirty.add(o);
    const corners = [tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]];
    const border = [0, 1, 2].map((k) => borderSeg(edge[t * 3 + k]));
    const all = [...border, ...(inside.get(t) ?? [])];
    const before = all.map((s) => s.on.size);
    const view = viewOf(t);
    if (!view) {
      const line = [...new Set([...corners, ...border.flatMap((s) => [...s.on])])];
      for (const s of border) {
        const axis = [0, 1, 2].find((k) => points.compare(s.u, s.v, k));
        if (axis === undefined) continue;
        for (const g of line) if (points.compare(g, s.u, axis) * points.compare(g, s.v, axis) < 0) s.on.add(g);
      }
      parts.set(t, []);
      for (const o of faceTris[triFace[t]]) if (o !== t && !parts.has(o)) dirty.add(o);
    } else {
      const made = new Split(points, corners, view);
      border.forEach((s, k) => made.mark(corners[k], corners[(k + 1) % 3], s));
      for (const s of all) for (const g of s.on) made.insert(g);
      for (const g of spots.get(t) ?? []) made.insert(g);
      for (const s of inside.get(t) ?? []) if (made.insert(s.u) && made.insert(s.v)) made.segment(s.u, s.v, s);
      parts.set(t, made.v);
    }
    all.forEach((s, i) => { if (s.on.size > before[i]) for (const o of s.in) if (o !== t) dirty.add(o); });
  }

  // ── All pieces, and patches of them that no cut divides
  const piece = [];
  const source = [];
  for (let t = 0; t < total; t++) {
    const own = parts.get(t);
    if (own) for (let i = 0; i < own.length; i += 3) { piece.push(own[i], own[i + 1], own[i + 2]); source.push(t); }
    else { piece.push(tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]); source.push(t); }
  }
  const pieces = source.length;
  const links = edgesOf(piece);
  const { x, y, z } = points;
  const meshOf = (t) => (t < split ? 0 : 1);
  /** The source triangles of the same plane that a piece lies in, with which way up they are: [[triangle, ±1], …]. */
  const covers = (i) => {
    const near = flats.get(source[i]);
    if (!near) return null;
    const [A, B, C] = [0, 1, 2].map((k) => points.of(piece[i * 3 + k]));
    const [wa, wb, wc] = [B[3] * C[3], A[3] * C[3], A[3] * B[3]];
    const mid = [0, 1, 2].map((k) => A[k] * wa + B[k] * wb + C[k] * wc);
    mid.push(3n * A[3] * B[3] * C[3]);
    return near.filter(([u]) => {
      const [p, q] = viewOf(u);
      return [0, 1, 2].every((k) => turnOf(points.of(tris[u * 3 + k]), points.of(tris[u * 3 + ((k + 1) % 3)]), mid, p, q) > 0n);
    });
  };
  /**
   * The winding number of a closed mesh at a piece, exactly: what a ray from a point of it crosses. As with the tree's, the
   * triangles in `skip` count half for each side. Null when every ray tried ran into an edge.
   */
  const count = (m, i, skip) => {
    const tree = trees[m];
    if (!tree.count) return 0;
    if (!viewOf(source[i])) return null;
    const [p, q] = viewOf(source[i]);
    const axis = 3 - p - q;
    const up = (p + 1) % 3 === q ? 1 : -1; // the ray goes where the piece faces
    const [P, Q] = [[x, y, z][p], [x, y, z][q]];
    const ids3 = [piece[i * 3], piece[i * 3 + 1], piece[i * 3 + 2]];
    const exact = ids3.map((g) => points.of(g));
    const off = points.exact.size ? 2 ** -16 : 2 ** -18;
    for (const share of [[1, 1, 1], [5, 7, 11], [13, 4, 3], [2, 17, 9], [3, 8, 23], [19, 21, 2], [29, 6, 31]]) {
      const whole = share[0] + share[1] + share[2];
      const [px, py] = [P, Q].map((v) => ids3.reduce((r, g, k) => r + (v[g] * share[k]) / whole, 0));
      let mid = null;
      const middle = () => {
        if (!mid) {
          const [A, B, C] = exact;
          const w = [BigInt(share[0]) * B[3] * C[3], BigInt(share[1]) * A[3] * C[3], BigInt(share[2]) * A[3] * B[3]];
          mid = [0, 1, 2].map((k) => A[k] * w[0] + B[k] * w[1] + C[k] * w[2]);
          mid.push(BigInt(whole) * A[3] * B[3] * C[3]);
        }
        return mid;
      };
      const start = Math.min(...ids3.map((g) => points.coordinate(g, axis) * up)) - 1;
      let sum = 0;
      let clear = true;
      const stack = [0];
      while (clear && stack.length) {
        const node = stack.pop();
        const o = node * 6;
        const b = tree.bounds;
        if (b[o + p] > px + 1 || b[o + 3 + p] < px - 1 || b[o + q] > py + 1 || b[o + 3 + q] < py - 1 || (up > 0 ? b[o + 3 + axis] : -b[o + axis]) < start) continue;
        if (tree.left[node] >= 0) { stack.push(tree.left[node], tree.right[node]); continue; }
        for (let j = tree.start[node]; j < tree.end[node] && clear; j++) {
          const u = tree.ids[j];
          const s = [0, 0, 0];
          for (let k = 0; k < 3; k++) {
            const [c, d] = [tris[u * 3 + k], tris[u * 3 + ((k + 1) % 3)]];
            const [ax, ay, bx, by] = [P[c] - px, Q[c] - py, P[d] - px, Q[d] - py];
            const [l, r] = [ax * by, ay * bx];
            const bound = (Math.abs(l) + Math.abs(r)) * EPS * 8 + off * (Math.abs(ax) + Math.abs(ay) + Math.abs(bx) + Math.abs(by) + off * 2);
            s[k] = Math.abs(l - r) > bound ? (l > r ? 1 : -1) : signOf(turnOf(points.of(c), points.of(d), middle(), p, q));
          }
          if (s.includes(1) && s.includes(-1)) continue;
          if (s.includes(0)) { clear = false; break; }
          if (skip.includes(u)) { sum += s[0] / 2; continue; }
          const n = planeOf(u);
          const M = middle();
          const height = signOf(n[0] * (M[0] - n[3][0] * M[3]) + n[1] * (M[1] - n[3][1] * M[3]) + n[2] * (M[2] - n[3][2] * M[3]));
          if (height === -s[0]) sum += s[0];
        }
      }
      if (clear) return sum;
    }
    return null;
  };
  const solid = (a, b) => (operation === 'UNION' ? a || b : operation === 'INTERSECT' ? a && b : a && !b);
  /** 1: keep, −1: keep turned round, 0: drop. */
  const verdict = (i) => {
    const t = source[i];
    const own = meshOf(t);
    const same = covers(i) ?? [];
    // Of several faces in one place the first speaks for all.
    if (same.some(([u]) => u < t)) return 0;
    const [a, b, c] = [piece[i * 3], piece[i * 3 + 1], piece[i * 3 + 2]];
    const at = [(x[a] + x[b] + x[c]) / 3, (y[a] + y[b] + y[c]) / 3, (z[a] + z[b] + z[c]) / 3];
    const skip = [t, ...same.map(([u]) => u)];
    const front = [false, false];
    const back = [false, false];
    for (const m of [0, 1]) {
      // An open mesh has no inside of its own to be resolved against.
      if (m === own && !(self && closed[m])) { front[m] = false; back[m] = true; continue; }
      const half = (m === own ? 0.5 : 0) + same.filter(([u]) => meshOf(u) === m).reduce((s, [, w]) => s + w / 2, 0);
      const w = (closed[m] ? count(m, i, skip) : null) ?? trees[m].winding(at[0], at[1], at[2], skip);
      front[m] = w - half > 0.5;
      back[m] = w + half > 0.5;
    }
    const [f, g] = [solid(front[0], front[1]), solid(back[0], back[1])];
    return f === g ? 0 : g ? 1 : -1;
  };
  const answer = new Int8Array(pieces).fill(2);
  const areaOf = (i) => {
    const [a, b, c] = [piece[i * 3], piece[i * 3 + 1], piece[i * 3 + 2]];
    const [ux, uy, uz, vx, vy, vz] = [x[b] - x[a], y[b] - y[a], z[b] - z[a], x[c] - x[a], y[c] - y[a], z[c] - z[a]];
    return (uy * vz - uz * vy) ** 2 + (uz * vx - ux * vz) ** 2 + (ux * vy - uy * vx) ** 2;
  };
  const queue = new Int32Array(pieces);
  for (let i = 0; i < pieces; i++) {
    if (answer[i] !== 2) continue;
    if (flats.has(source[i])) { answer[i] = verdict(i); continue; }
    let [from, to, best, size] = [0, 1, i, areaOf(i)];
    queue[0] = i;
    answer[i] = 3;
    while (from < to) {
      const j = queue[from++];
      for (let k = 0; k < 3; k++) {
        const first = links.head[links.edge[j * 3 + k]];
        const then = links.next[first];
        if (then < 0 || links.next[then] >= 0) continue;
        const o = ((first === j * 3 + k ? then : first) / 3) | 0;
        if (answer[o] !== 2 || meshOf(source[o]) !== meshOf(source[j]) || flats.has(source[o])) continue;
        answer[o] = 3;
        queue[to++] = o;
        const s = areaOf(o);
        if (s > size) { size = s; best = o; }
      }
    }
    const value = verdict(best);
    for (let k = 0; k < to; k++) answer[queue[k]] = value;
  }

  // Closed meshes have to give a closed one. When they do not, one of them runs through itself: then that is resolved as well.
  if (!self && closed[0] && closed[1]) for (let e = 0; e < links.count; e++) {
    let sum = 0;
    for (let i = links.head[e]; i >= 0; i = links.next[i]) sum += piece[i] === links.ends[e * 2] ? answer[(i / 3) | 0] : -answer[(i / 3) | 0];
    if (sum && links.ends[e * 2] !== links.ends[e * 2 + 1]) return booleanMesh(meshA, meshB, operation, { self: true, slots });
  }

  // ── Faces: whole ones as they were, pieces joined
  const cutFace = new Set();
  for (const t of parts.keys()) cutFace.add(triFace[t]);
  // A face can lie on another without being cut, and go in part.
  const speaks = new Int8Array(faceTris.length).fill(2);
  for (let i = 0; i < pieces; i++) {
    if (!viewOf(source[i])) continue;
    const f = triFace[source[i]];
    if (speaks[f] === 2) speaks[f] = answer[i];
    else if (speaks[f] !== answer[i]) cutFace.add(f);
  }
  const out = createMesh([], []);
  const uvs = meshes.some((m) => m.uvs) ? [] : null;
  const mats = meshes.some((m) => m.faceMat) ? [] : null;
  const normals = meshes.some((m) => m.cornerNormals) ? [] : null;
  const made = new Map(); // point, or −1 − original vertex → output vertex
  const from = []; // output vertex → where its other values come from
  /** The vertex a corner is, or −1 for a new one. A corner stays its mesh's own, even when another vertex is in the same place. */
  const ownVertex = (g, t, corner) => {
    const mesh = meshOf(t);
    const face = triFace[t] - (mesh ? facesA : 0);
    const kept = corner >= 0 ? meshes[mesh].faces[face][corner] + (mesh ? meshA.verts.length : 0) : g < gridCount ? origin[g] : -1;
    const shared = g < gridCount && mesh === 1 && origin[g] < meshA.verts.length ? origin[g] : kept;
    return shared;
  };
  const vertexOf = (g, t, corner) => {
    const mesh = meshOf(t);
    const shared = ownVertex(g, t, corner);
    const key = shared >= 0 ? -1 - lead(shared) : g;
    let i = made.get(key);
    if (i === undefined) {
      i = out.verts.length;
      made.set(key, i);
      if (shared >= 0) {
        const m = shared < meshA.verts.length ? 0 : 1;
        const v = shared - (m ? meshA.verts.length : 0);
        out.verts.push([...meshes[m].verts[v]]);
        from.push([m, v]);
      } else { out.verts.push([x[g] / scale, y[g] / scale, z[g] / scale]); from.push([mesh, t, g]); }
    }
    return i;
  };
  /** How much of each corner of triangle t there is at a point of it. */
  const weights = (t, g) => {
    const [a, b, c] = [tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]];
    if (g === a) return [1, 0, 0];
    if (g === b) return [0, 1, 0];
    if (g === c) return [0, 0, 1];
    const [p, q] = viewOf(t);
    const [P, Q] = [[x, y, z][p], [x, y, z][q]];
    const area = (i, j, k) => (P[j] - P[i]) * (Q[k] - Q[i]) - (Q[j] - Q[i]) * (P[k] - P[i]);
    const s = area(a, b, c);
    const [u, v] = [Math.max(0, Math.min(1, area(b, c, g) / s)), Math.max(0, Math.min(1, area(c, a, g) / s))];
    return [u, v, Math.max(0, 1 - u - v)];
  };
  const emit = (f, loop, reversed) => { // loop: [point, triangle, corner of the face or −1]
    const m = f < facesA ? 0 : 1;
    const mesh = meshes[m];
    const at = f - (m ? facesA : 0);
    let order = reversed ? [...loop].reverse() : loop;
    let face = order.map(([g, t, corner]) => vertexOf(g, t, corner));
    if (alias.size) { const real = face.map((v, k) => v !== face[(k + 1) % face.length]); order = order.filter((_, k) => real[k]); face = face.filter((_, k) => real[k]); }
    if (new Set(face).size < 3) return;
    out.faces.push(face);
    if (mats) { const slot = mesh.faceMat?.[at] ?? 0; mats.push(m && slots && slot >= slots ? 0 : slot); }
    const blend = (values, size) => (values ? order.map(([g, t, corner]) => {
      if (corner >= 0) return [...values[corner]];
      const w = weights(t, g);
      return Array.from({ length: size }, (_, k) => triCorner[t].reduce((s, c, j) => s + values[c][k] * w[j], 0));
    }) : null);
    if (uvs) uvs.push(blend(mesh.uvs?.[at], 2));
    if (normals) normals.push(blend(mesh.cornerNormals?.[at], 3)?.map((n) => { const l = Math.hypot(...n) || 1; return n.map((c) => (reversed !== turned[m] ? -c / l : c / l)); }) ?? null);
  };
  const partsOf = new Map(); // cut face → its kept pieces
  for (let i = 0; i < pieces; i++) {
    const f = triFace[source[i]];
    if (cutFace.has(f)) { if (answer[i]) { const l = partsOf.get(f); if (l) l.push(i); else partsOf.set(f, [i]); } continue; }
  }
  const uses = new Map(); // edge → how many kept pieces
  const pairKey = (a, b) => (a < b ? a * 67108864 + b : b * 67108864 + a);
  for (const own of partsOf.values()) for (const i of own) for (let k = 0; k < 3; k++) { const key = pairKey(piece[i * 3 + k], piece[i * 3 + ((k + 1) % 3)]); uses.set(key, (uses.get(key) ?? 0) + 1); }
  let i = 0;
  const loops = [];
  for (let f = 0; f < faceTris.length; f++) {
    if (cutFace.has(f)) {
      if (partsOf.has(f)) for (const loop of joinPieces(partsOf.get(f), piece, source, answer, points, uses, pairKey)) loops.push([f, loop.map(([g, j]) => { const c = [0, 1, 2].find((k) => tris[source[j] * 3 + k] === g); return [g, source[j], c === undefined ? -1 : triCorner[source[j]][c]]; }), loop.reversed]);
      while (i < pieces && triFace[source[i]] === f) i++;
      continue;
    }
    const first = i;
    while (i < pieces && triFace[source[i]] === f) i++;
    if (i === first) continue;
    const value = speaks[f] === 2 ? answer[first] : speaks[f];
    if (!value) continue;
    const m = f < facesA ? 0 : 1;
    const face = meshes[m].faces[f - (m ? facesA : 0)];
    const loop = face.map((v, c) => [ids[m][v], source[first], c]);
    if (turned[m]) loop.reverse();
    loops.push([f, loop, value < 0]);
  }
  dissolve(loops, gridCount, points);
  if (closed[0] && closed[1] && gridCount < meshA.verts.length + meshB.verts.length) {
    // Shells of one mesh that touch have vertices of their own there. Where a face between them went, what is left needs the same ones.
    const open = new Map();
    const places = loops.map(([, loop, reversed]) => { const l = loop.map(([g, t, corner]) => { const v = ownVertex(g, t, corner); return [g, v >= 0 ? -1 - lead(v) : g]; }); return reversed ? l.reverse() : l; });
    for (const loop of places) loop.forEach((a, k) => { const b = loop[(k + 1) % loop.length]; if (a[1] === b[1]) return; const [p, q, way] = a[1] < b[1] ? [a, b, 1] : [b, a, -1]; const key = `${p[1]}_${q[1]}`; const held = open.get(key); if (held) held[2] += way; else open.set(key, [p, q, way]); });
    const first = new Map();
    for (const [p, q, sum] of open.values()) if (sum) for (const [g, key] of [p, q]) {
      if (key >= 0) continue;
      const v = lead(-1 - key);
      const w = lead(first.get(g) ?? v);
      if (v !== w) alias.set(Math.max(v, w), Math.min(v, w));
      first.set(g, Math.min(v, w));
    }
  }
  for (const [f, loop, reversed] of loops) emit(f, loop, reversed);
  out.uvs = uvs;
  out.faceMat = mats?.some((s) => s) ? mats : meshA.faceMat ? mats : null;
  if (normals) out.cornerNormals = normals;
  out.smooth = Boolean(meshA.smooth);

  // ── What vertices and edges carry
  if (meshes.some((m) => m.colors) || meshes.some((m) => m.vgroups?.length)) {
    const share = from.map((s) => (s.length === 2 ? [[s[1], 1]] : weights(s[1], s[2]).map((w, k) => [meshes[s[0]].faces[triFace[s[1]] - (s[0] ? facesA : 0)][triCorner[s[1]][k]], w])));
    if (meshes.some((m) => m.colors)) out.colors = from.map(([m], v) => share[v].reduce((c, [j, w]) => { const value = meshes[m].colors?.[j] ?? [1, 1, 1]; return c.map((q, k) => q + value[k] * w); }, [0, 0, 0]));
    const groups = new Map();
    meshes.forEach((mesh, m) => (mesh.vgroups ?? []).forEach((group) => {
      if (!groups.has(group.name)) groups.set(group.name, { ...group, w: {} });
      const into = groups.get(group.name).w;
      from.forEach(([o], v) => { if (o !== m) return; const w = share[v].reduce((s, [j, k]) => s + (group.w[j] ?? 0) * k, 0); if (w > 0) into[v] = w; });
    }));
    out.vgroups = [...groups.values()];
  }
  meshes.forEach((mesh, m) => {
    for (const [kind, marks] of Object.entries(mesh.marks ?? {})) for (const [key, value] of Object.entries(marks)) {
      const [a, b] = key.split('_').map((v) => ids[m][Number(v)]);
      // A marked edge keeps its mark on each stretch of it that is left.
      const chain = [a, ...(segs.get(pairKey(a, b))?.on ?? []), b].filter((g) => g !== undefined);
      const axis = [0, 1, 2].reduce((best, k) => (Math.abs(points.coordinate(a, k) - points.coordinate(b, k)) > Math.abs(points.coordinate(a, best) - points.coordinate(b, best)) ? k : best), 0);
      chain.sort((g, h) => points.compare(g, h, axis));
      const vert = (g) => made.get(g < gridCount ? -1 - lead(origin[g]) : g);
      const alive = chain.map(vert).filter((v) => v !== undefined);
      for (let k = 0; k + 1 < alive.length; k++) ((out.marks ??= {})[kind] ??= {})[edgeKey(alive[k], alive[k + 1])] = value;
    }
  });
  if (out.marks) {
    const real = new Set();
    for (const face of out.faces) face.forEach((a, k) => real.add(edgeKey(a, face[(k + 1) % face.length])));
    for (const marks of Object.values(out.marks)) for (const key of Object.keys(marks)) if (!real.has(key)) delete marks[key];
  }
  return out;
}

/**
 * The pieces of one face, joined across the edges that only divide it, into polygons without holes: a ring keeps the edges
 * that open it. Loops are [[point, piece], …] with `reversed`.
 */
function joinPieces(own, piece, source, answer, points, uses, pairKey) {
  const loops = new Map();
  const leader = new Map();
  const find = (i) => { let r = i; while (leader.get(r) !== r) r = leader.get(r); while (leader.get(i) !== r) { const n = leader.get(i); leader.set(i, r); i = n; } return r; };
  const edges = new Map();
  const { x, y, z } = points;
  const normal = (t) => {
    const [a, b, c] = [piece[t * 3], piece[t * 3 + 1], piece[t * 3 + 2]];
    const n = [(y[b] - y[a]) * (z[c] - z[a]) - (z[b] - z[a]) * (y[c] - y[a]), (z[b] - z[a]) * (x[c] - x[a]) - (x[b] - x[a]) * (z[c] - z[a]), (x[b] - x[a]) * (y[c] - y[a]) - (y[b] - y[a]) * (x[c] - x[a])];
    return [n, Math.hypot(...n)];
  };
  // The bend is measured between source triangles by their largest pieces: a sliver's normal says little.
  const facing = new Map();
  for (const i of own) {
    leader.set(i, i);
    loops.set(i, [0, 1, 2].map((k) => [piece[i * 3 + k], i]));
    const n = normal(i);
    if (!facing.has(source[i]) || facing.get(source[i])[1] < n[1]) facing.set(source[i], n);
    for (let k = 0; k < 3; k++) {
      const [a, b] = [piece[i * 3 + k], piece[i * 3 + ((k + 1) % 3)]];
      const key = pairKey(a, b);
      if (!edges.has(key)) edges.set(key, [a, b, i]);
      else edges.get(key).push(i);
    }
  }
  const inner = [];
  for (const [key, [a, b, i, j, more]] of edges) {
    if (j === undefined || more !== undefined || answer[i] !== answer[j] || uses.get(key) !== 2) continue;
    if (source[i] !== source[j]) {
      const [[m, lm], [n, ln]] = [facing.get(source[i]), facing.get(source[j])];
      if (!(m[0] * n[0] + m[1] * n[1] + m[2] * n[2] > lm * ln * (1 - 1e-10))) continue;
    }
    inner.push([(x[a] - x[b]) ** 2 + (y[a] - y[b]) ** 2 + (z[a] - z[b]) ** 2, a, b, i, j]);
  }
  inner.sort((p, q) => q[0] - p[0]);
  for (const [, a, b, i, j] of inner) {
    const [r, s] = [find(i), find(j)];
    if (r === s) continue;
    let [P, Q] = [loops.get(r), loops.get(s)];
    if (Q.length > P.length) [P, Q] = [Q, P];
    const inQ = new Set(Q.map((c) => c[0]));
    // The points both have must be one unbroken chain along both, or the joined polygon would touch itself.
    const n = P.length;
    const shared = P.map((c) => inQ.has(c[0]));
    const count = shared.reduce((m, v) => m + (v ? 1 : 0), 0);
    if (count === n) continue;
    const start = P.findIndex((_, k) => shared[k] && !shared[(k + n - 1) % n]);
    let length = 0;
    while (shared[(start + length) % n]) length++;
    if (length !== count || length < 2) continue;
    const chain = Array.from({ length }, (_, k) => P[(start + k) % n][0]);
    const at = Q.findIndex((c) => c[0] === chain[length - 1]);
    if (chain.some((g, k) => Q[(at + length - 1 - k) % Q.length][0] !== g) || n - length + 2 + Q.length - length < 3) continue;
    void a; void b;
    const joined = [];
    for (let k = length - 1; k <= n; k++) joined.push(P[(start + k) % n]);
    for (let k = length; k < Q.length; k++) joined.push(Q[(at + k) % Q.length]);
    leader.set(s, r);
    loops.delete(s);
    loops.set(r, joined);
  }
  return [...loops].map(([i, loop]) => Object.assign(loop, { reversed: answer[i] < 0 }));
}

/** Takes out points the cutting made that only lie along one straight edge: every polygon there loses them together. */
function dissolve(loops, gridCount, points) {
  const near = new Map();
  for (const [, loop] of loops) loop.forEach(([g], k) => {
    if (g < gridCount) return;
    let s = near.get(g);
    if (!s) near.set(g, (s = new Set()));
    s.add(loop[(k + 1) % loop.length][0]);
    s.add(loop[(k + loop.length - 1) % loop.length][0]);
  });
  const { x, y, z } = points;
  const gone = new Set();
  for (const [g, s] of near) {
    if (s.size !== 2) continue;
    const [a, b] = s;
    const [ux, uy, uz, vx, vy, vz] = [x[g] - x[a], y[g] - y[a], z[g] - z[a], x[b] - x[g], y[b] - y[g], z[b] - z[g]];
    const cross = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    // Straight as far as the grid can tell: a flat face whose corners were put on it bends by a step or so.
    const straight = Math.max(1e-9 * Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz), 4 * Math.hypot(ux + vx, uy + vy, uz + vz));
    if (cross <= straight && ux * vx + uy * vy + uz * vz > 0) gone.add(g);
  }
  if (!gone.size) return;
  // Not when a polygon would be left with fewer than three corners.
  for (const [, loop] of loops) if (loop.filter(([g]) => !gone.has(g)).length < 3) for (const [g] of loop) gone.delete(g);
  for (const entry of loops) if (entry[1].some(([g]) => gone.has(g))) entry[1] = entry[1].filter(([g]) => !gone.has(g));
}
