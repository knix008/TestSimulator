// Surface reconstruction from point clouds: a k-d tree for neighbour queries, per-point normals (principal
// component analysis of the k nearest neighbours, oriented consistently by a minimum spanning tree over the
// neighbour graph), ball pivoting (a mesh through the points themselves, open where they are sparse), a screened
// Poisson-style implicit surface (an indicator function solved by conjugate gradients on a grid, coarse to fine,
// then contoured by marching tetrahedra — a marching-cubes variant that never leaves cracks, so the mesh is always
// closed), statistical outlier removal and voxel downsampling.
// Flat Float32Array xyz in, typed arrays out; no DOM and no kernel, so the same code runs in a worker
// (workers/reverse-worker.js) and under Node.

// ───────────────────────── k-d tree

/** Puts the k-th smallest (by coordinate d) of idx[lo, hi) at k, smaller ones before it, larger after. */
function select(idx, P, d, lo, hi, k) {
  let l = lo; let r = hi - 1;
  while (r > l) {
    const pv = P[3 * idx[(l + r) >> 1] + d];
    let i = l; let j = r;
    while (i <= j) {
      while (P[3 * idx[i] + d] < pv) i++;
      while (P[3 * idx[j] + d] > pv) j--;
      if (i <= j) { const t = idx[i]; idx[i] = idx[j]; idx[j] = t; i++; j--; }
    }
    if (k <= j) r = j; else if (k >= i) l = i; else break;
  }
}

/** A balanced k-d tree over flat xyz points: k nearest neighbours and radius queries. */
export class KdTree {
  constructor(P) {
    const n = Math.floor(P.length / 3);
    this.P = P; this.n = n;
    const idx = new Uint32Array(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    const dim = new Uint8Array(n);
    const stack = [0, n];
    while (stack.length) {
      const hi = stack.pop(); const lo = stack.pop();
      if (hi - lo <= 1) continue;
      let x0 = Infinity; let y0 = Infinity; let z0 = Infinity; let x1 = -Infinity; let y1 = -Infinity; let z1 = -Infinity;
      for (let i = lo; i < hi; i++) {
        const o = 3 * idx[i]; const x = P[o]; const y = P[o + 1]; const z = P[o + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      const ex = x1 - x0; const ey = y1 - y0; const ez = z1 - z0;
      const d = ex >= ey && ex >= ez ? 0 : ey >= ez ? 1 : 2;
      const mid = (lo + hi) >> 1;
      select(idx, P, d, lo, hi, mid);
      dim[mid] = d;
      stack.push(lo, mid, mid + 1, hi);
    }
    this.idx = idx; this.dim = dim;
    this.hd = new Float64Array(32); this.hv = new Int32Array(32);
    this.cnt = 0; this.k = 0; this.q = [0, 0, 0]; this.skip = -1; this.r2 = 0; this.out = null;
  }

  _push(d2, p) {
    const hd = this.hd; const hv = this.hv;
    if (this.cnt < this.k) {
      let i = this.cnt++;
      while (i > 0) { const up = (i - 1) >> 1; if (hd[up] >= d2) break; hd[i] = hd[up]; hv[i] = hv[up]; i = up; }
      hd[i] = d2; hv[i] = p;
    } else if (d2 < hd[0]) {
      const n = this.k; let i = 0;
      for (;;) {
        const l = 2 * i + 1; if (l >= n) break;
        const r = l + 1; const c = r < n && hd[r] > hd[l] ? r : l;
        if (hd[c] <= d2) break;
        hd[i] = hd[c]; hv[i] = hv[c]; i = c;
      }
      hd[i] = d2; hv[i] = p;
    }
  }

  _knn(lo, hi) {
    const P = this.P; const q = this.q;
    while (lo < hi) {
      const mid = (lo + hi) >> 1; const p = this.idx[mid]; const o = 3 * p;
      const dx = P[o] - q[0]; const dy = P[o + 1] - q[1]; const dz = P[o + 2] - q[2];
      if (p !== this.skip) this._push(dx * dx + dy * dy + dz * dz, p);
      const d = this.dim[mid]; const diff = q[d] - P[o + d];
      if (diff < 0) {
        this._knn(lo, mid);
        if (this.cnt < this.k || diff * diff < this.hd[0]) { lo = mid + 1; continue; }
        return;
      }
      this._knn(mid + 1, hi);
      if (this.cnt < this.k || diff * diff < this.hd[0]) { hi = mid; continue; }
      return;
    }
  }

  /** The k nearest points to (x, y, z) (skipping index `skip`) into outI / outD (squared distances, unordered); → count. */
  knn(x, y, z, k, outI, outD, skip = -1) {
    if (this.hd.length < k) { this.hd = new Float64Array(k); this.hv = new Int32Array(k); }
    this.k = k; this.cnt = 0; this.q[0] = x; this.q[1] = y; this.q[2] = z; this.skip = skip;
    if (k > 0) this._knn(0, this.n);
    for (let i = 0; i < this.cnt; i++) { outI[i] = this.hv[i]; outD[i] = this.hd[i]; }
    return this.cnt;
  }

  _rad(lo, hi) {
    const P = this.P; const q = this.q; const r2 = this.r2;
    while (lo < hi) {
      const mid = (lo + hi) >> 1; const p = this.idx[mid]; const o = 3 * p;
      const dx = P[o] - q[0]; const dy = P[o + 1] - q[1]; const dz = P[o + 2] - q[2];
      if (dx * dx + dy * dy + dz * dz <= r2) this.out.push(p);
      const d = this.dim[mid]; const diff = q[d] - P[o + d];
      if (diff < 0) { this._rad(lo, mid); if (diff * diff <= r2) { lo = mid + 1; continue; } return; }
      this._rad(mid + 1, hi);
      if (diff * diff <= r2) { hi = mid; continue; }
      return;
    }
  }

  /** Indices of the points within r of (x, y, z), into `out` (cleared first); → out. */
  radius(x, y, z, r, out = []) {
    out.length = 0; this.out = out; this.r2 = r * r; this.q[0] = x; this.q[1] = y; this.q[2] = z;
    this._rad(0, this.n);
    this.out = null;
    return out;
  }
}

/** Mean distance from each point to its nearest neighbour (on at most `sample` points, evenly picked). */
export function meanSpacing(P, tree = new KdTree(P), sample = 5000) {
  const n = P.length / 3;
  if (n < 2) return 0;
  const step = Math.max(1, Math.floor(n / sample));
  const I = new Int32Array(1); const D = new Float64Array(1);
  let s = 0; let c = 0;
  for (let i = 0; i < n; i += step) { if (tree.knn(P[3 * i], P[3 * i + 1], P[3 * i + 2], 1, I, D, i)) { s += Math.sqrt(D[0]); c++; } }
  return c ? s / c : 0;
}

// ───────────────────────── normals

/** Unit eigenvector of the smallest eigenvalue of the symmetric [[a, b, c], [b, d, e], [c, e, f]] into out[o…o+2]. */
function smallestEigenvector(a, b, c, d, e, f, out, o) {
  const p1 = b * b + c * c + e * e;
  const q = (a + d + f) / 3;
  const p2 = (a - q) ** 2 + (d - q) ** 2 + (f - q) ** 2 + 2 * p1;
  if (!(p2 > 1e-300)) { out[o] = 0; out[o + 1] = 0; out[o + 2] = 1; return; }
  const p = Math.sqrt(p2 / 6);
  const B00 = (a - q) / p; const B11 = (d - q) / p; const B22 = (f - q) / p; const B01 = b / p; const B02 = c / p; const B12 = e / p;
  const det = B00 * (B11 * B22 - B12 * B12) - B01 * (B01 * B22 - B12 * B02) + B02 * (B01 * B12 - B11 * B02);
  const phi = Math.acos(Math.max(-1, Math.min(1, det / 2))) / 3;
  const lam = q + 2 * p * Math.cos(phi + (2 * Math.PI) / 3);
  // Rows of A − λI: the eigenvector is square to all of them; the longest cross product of two rows is the best.
  const r0x = a - lam; const r0y = b; const r0z = c;
  const r1x = b; const r1y = d - lam; const r1z = e;
  const r2x = c; const r2y = e; const r2z = f - lam;
  const ax = r0y * r1z - r0z * r1y; const ay = r0z * r1x - r0x * r1z; const az = r0x * r1y - r0y * r1x;
  const bx = r0y * r2z - r0z * r2y; const by = r0z * r2x - r0x * r2z; const bz = r0x * r2y - r0y * r2x;
  const cx = r1y * r2z - r1z * r2y; const cy = r1z * r2x - r1x * r2z; const cz = r1x * r2y - r1y * r2x;
  const la = ax * ax + ay * ay + az * az; const lb = bx * bx + by * by + bz * bz; const lc = cx * cx + cy * cy + cz * cz;
  let x; let y; let z; let l;
  if (la >= lb && la >= lc) { x = ax; y = ay; z = az; l = la; } else if (lb >= lc) { x = bx; y = by; z = bz; l = lb; } else { x = cx; y = cy; z = cz; l = lc; }
  if (!(l > 1e-300)) { out[o] = 0; out[o + 1] = 0; out[o + 2] = 1; return; }
  l = Math.sqrt(l);
  out[o] = x / l; out[o + 1] = y / l; out[o + 2] = z / l;
}

/** A binary min-heap of (key, a, b) triples in typed arrays (grows as needed). */
class Heap {
  constructor(cap = 1024) { this.k = new Float64Array(cap); this.a = new Int32Array(cap); this.b = new Int32Array(cap); this.n = 0; }
  push(key, a, b) {
    if (this.n === this.k.length) {
      const grow = (arr) => { const t = new arr.constructor(arr.length * 2); t.set(arr); return t; };
      this.k = grow(this.k); this.a = grow(this.a); this.b = grow(this.b);
    }
    const K = this.k; const A = this.a; const B = this.b;
    let i = this.n++;
    while (i > 0) { const up = (i - 1) >> 1; if (K[up] <= key) break; K[i] = K[up]; A[i] = A[up]; B[i] = B[up]; i = up; }
    K[i] = key; A[i] = a; B[i] = b;
  }
  /** Removes the smallest; its a and b are left in this.ta / this.tb. */
  pop() {
    const K = this.k; const A = this.a; const B = this.b;
    this.ta = A[0]; this.tb = B[0];
    const n = --this.n;
    const key = K[n]; const a = A[n]; const b = B[n];
    let i = 0;
    for (;;) {
      const l = 2 * i + 1; if (l >= n) break;
      const r = l + 1; const c = r < n && K[r] < K[l] ? r : l;
      if (K[c] >= key) break;
      K[i] = K[c]; A[i] = A[c]; B[i] = B[c]; i = c;
    }
    K[i] = key; A[i] = a; B[i] = b;
  }
}

/**
 * Turns the normals one way: a minimum spanning tree over the neighbour graph (edge cost 1 − |nᵢ·nⱼ|, so the
 * orientation travels across flat parts first) carries the direction of a seed point to the rest. Each connected
 * part starts from its point farthest from the cloud's centre, turned away from the centre (or up, where that is
 * unclear: an open patch seen edge-on). `flip` turns them all the other way afterwards.
 */
export function orientNormals(P, N, nb, k, { flip = false } = {}) {
  const n = P.length / 3;
  // The reverse neighbour lists, so the graph is symmetric.
  const start = new Int32Array(n + 1);
  for (let i = 0; i < n * k; i++) if (nb[i] >= 0) start[nb[i] + 1]++;
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const rev = new Int32Array(start[n]); const fill = start.slice(0, n);
  for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) { const v = nb[i * k + j]; if (v >= 0) rev[fill[v]++] = i; }
  let cx = 0; let cy = 0; let cz = 0;
  for (let i = 0; i < n; i++) { cx += P[3 * i]; cy += P[3 * i + 1]; cz += P[3 * i + 2]; }
  cx /= n; cy /= n; cz /= n;
  const dist = new Float64Array(n);
  for (let i = 0; i < n; i++) dist[i] = (P[3 * i] - cx) ** 2 + (P[3 * i + 1] - cy) ** 2 + (P[3 * i + 2] - cz) ** 2;
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => dist[b] - dist[a]);
  const seen = new Uint8Array(n);
  const heap = new Heap(Math.max(1024, n * 4));
  const visit = (u) => {
    seen[u] = 1;
    const ux = N[3 * u]; const uy = N[3 * u + 1]; const uz = N[3 * u + 2];
    const edge = (v) => { if (!seen[v]) heap.push(1 - Math.abs(ux * N[3 * v] + uy * N[3 * v + 1] + uz * N[3 * v + 2]), v, u); };
    for (let j = 0; j < k; j++) { const v = nb[u * k + j]; if (v >= 0) edge(v); }
    for (let j = start[u]; j < start[u + 1]; j++) edge(rev[j]);
  };
  let parts = 0;
  for (let s = 0; s < n; s++) {
    const seed = order[s];
    if (seen[seed]) continue;
    parts++;
    const o = 3 * seed;
    const dx = P[o] - cx; const dy = P[o + 1] - cy; const dz = P[o + 2] - cz; const dl = Math.hypot(dx, dy, dz) || 1;
    const away = (N[o] * dx + N[o + 1] * dy + N[o + 2] * dz) / dl;
    if (Math.abs(away) > 0.2 ? away < 0 : N[o + 2] < 0) { N[o] = -N[o]; N[o + 1] = -N[o + 1]; N[o + 2] = -N[o + 2]; }
    visit(seed);
    while (heap.n) {
      heap.pop();
      const v = heap.ta; const u = heap.tb;
      if (seen[v]) continue;
      if (N[3 * v] * N[3 * u] + N[3 * v + 1] * N[3 * u + 1] + N[3 * v + 2] * N[3 * u + 2] < 0) { N[3 * v] = -N[3 * v]; N[3 * v + 1] = -N[3 * v + 1]; N[3 * v + 2] = -N[3 * v + 2]; }
      visit(v);
    }
  }
  if (flip) for (let i = 0; i < N.length; i++) N[i] = -N[i];
  return parts;
}

/**
 * Normals of a cloud: for each point the plane of its k nearest neighbours (the smallest principal direction of
 * their spread), oriented consistently (outward by default; `flip` for inward; `orient: false` leaves them as they
 * come). → { normals (Float32Array xyz), spacing (mean nearest-neighbour distance), area (per-point patch area,
 * Float32Array), neighbours (Int32Array n·k, −1 where missing), k, parts (connected pieces), tree }.
 */
export function estimateNormals(P, { k = 12, orient = true, flip = false, tree = null } = {}) {
  const n = Math.floor(P.length / 3);
  if (n < 3) throw new Error('normals: 3 points needed');
  tree ??= new KdTree(P);
  const kk = Math.max(2, Math.min(k, n - 1));
  const nb = new Int32Array(n * kk).fill(-1);
  const N = new Float32Array(3 * n); const area = new Float32Array(n);
  const I = new Int32Array(kk); const D = new Float64Array(kk);
  let spacing = 0;
  for (let i = 0; i < n; i++) {
    const px = P[3 * i]; const py = P[3 * i + 1]; const pz = P[3 * i + 2];
    const c = tree.knn(px, py, pz, kk, I, D, i);
    let mx = px; let my = py; let mz = pz; let near = Infinity; let far = 0;
    for (let j = 0; j < c; j++) { const o = 3 * I[j]; mx += P[o]; my += P[o + 1]; mz += P[o + 2]; nb[i * kk + j] = I[j]; if (D[j] < near) near = D[j]; if (D[j] > far) far = D[j]; }
    mx /= c + 1; my /= c + 1; mz /= c + 1;
    let a = (px - mx) ** 2; let b = (px - mx) * (py - my); let cc = (px - mx) * (pz - mz); let d = (py - my) ** 2; let e = (py - my) * (pz - mz); let f = (pz - mz) ** 2;
    for (let j = 0; j < c; j++) {
      const o = 3 * I[j]; const x = P[o] - mx; const y = P[o + 1] - my; const z = P[o + 2] - mz;
      a += x * x; b += x * y; cc += x * z; d += y * y; e += y * z; f += z * z;
    }
    smallestEigenvector(a, b, cc, d, e, f, N, 3 * i);
    spacing += Math.sqrt(near);
    area[i] = (Math.PI * far) / (c + 1);
  }
  const parts = orient ? orientNormals(P, N, nb, kk, { flip }) : 0;
  if (!orient && flip) for (let i = 0; i < N.length; i++) N[i] = -N[i];
  return { normals: N, spacing: spacing / n, area, neighbours: nb, k: kk, parts, tree };
}

// ───────────────────────── ball pivoting

/**
 * The ball of radius² r2 touching points a, b, c on the side of their normal ((b − a) × (c − a)): its centre into
 * out[0…2] and the unit normal into out[3…5]; false when the points are in a line or their circle is wider.
 */
function ballCentre(P, a, b, c, r2, out) {
  const ax = P[3 * a]; const ay = P[3 * a + 1]; const az = P[3 * a + 2];
  const ux = P[3 * b] - ax; const uy = P[3 * b + 1] - ay; const uz = P[3 * b + 2] - az;
  const vx = P[3 * c] - ax; const vy = P[3 * c + 1] - ay; const vz = P[3 * c + 2] - az;
  const nx = uy * vz - uz * vy; const ny = uz * vx - ux * vz; const nz = ux * vy - uy * vx;
  const nn = nx * nx + ny * ny + nz * nz;
  const uu = ux * ux + uy * uy + uz * uz; const vv = vx * vx + vy * vy + vz * vz;
  if (!(nn > 1e-12 * uu * vv) || !(nn > 0)) return false;
  // Circumcentre (relative to a): (|v|² (n × u) + |u|² (v × n)) / (2 |n|²).
  const qx = (vv * (ny * uz - nz * uy) + uu * (vy * nz - vz * ny)) / (2 * nn);
  const qy = (vv * (nz * ux - nx * uz) + uu * (vz * nx - vx * nz)) / (2 * nn);
  const qz = (vv * (nx * uy - ny * ux) + uu * (vx * ny - vy * nx)) / (2 * nn);
  const rc2 = qx * qx + qy * qy + qz * qz;
  if (rc2 > r2) return false;
  const nl = Math.sqrt(nn); const h = Math.sqrt(r2 - rc2);
  out[3] = nx / nl; out[4] = ny / nl; out[5] = nz / nl;
  out[0] = ax + qx + out[3] * h; out[1] = ay + qy + out[4] * h; out[2] = az + qz + out[5] * h;
  return true;
}

/** Radii for ball pivoting when none are given: from the mean point spacing. */
export const autoRadii = (spacing) => [1.5 * spacing, 2.5 * spacing, 4 * spacing];

/**
 * Ball pivoting: a ball of radius ρ rolls over the points; every three it rests on make a triangle. Starts from a
 * seed triangle, pivots the ball around each open edge until it touches the next point, and seeds again where it
 * cannot go on. Larger radii (ascending) then re-roll the open edges and fill smaller holes. The triangles face
 * the side of the (oriented) normals. Gaps wider than the largest ball stay open.
 * → { vertices (Float32Array), triangles (Uint32Array), radii, openEdges, used (points in the mesh) }.
 */
export function ballPivot(P, N, { radii = null, tree = null, spacing = 0 } = {}) {
  const n = Math.floor(P.length / 3);
  tree ??= new KdTree(P);
  let list = (radii ?? []).filter((r) => r > 0);
  if (!list.length) list = autoRadii(spacing || meanSpacing(P, tree));
  list = [...new Set(list)].sort((a, b) => a - b);
  const used = new Uint8Array(n); const openAt = new Int32Array(n);
  const tris = [];
  const dir = new Set(); // directed edges of triangles: a·n + b
  const open = new Map(); // open directed edges → the third corner of their triangle
  let queue = []; let head = 0;
  const C = new Float64Array(6); const D = new Float64Array(6);
  const addEdge = (x, y, z) => {
    dir.add(x * n + y);
    const back = y * n + x;
    if (open.has(back)) { open.delete(back); openAt[x]--; openAt[y]--; return; }
    const key = x * n + y;
    open.set(key, z); openAt[x]++; openAt[y]++; queue.push(key);
  };
  const addTri = (a, b, c) => {
    tris.push(a, b, c); used[a] = 1; used[b] = 1; used[c] = 1;
    addEdge(a, b, c); addEdge(b, c, a); addEdge(c, a, b);
  };
  const near = [];
  const cand = []; const candT = []; const candC = [];
  let r = 0; let r2 = 0;
  const emptyBall = (cx, cy, cz, pts, a, b, c) => {
    const lim = r2 * (1 - 1e-7);
    for (const q of pts) {
      if (q === a || q === b || q === c) continue;
      const dx = P[3 * q] - cx; const dy = P[3 * q + 1] - cy; const dz = P[3 * q + 2] - cz;
      if (dx * dx + dy * dy + dz * dz < lim) return false;
    }
    return true;
  };
  /** The point the ball meets first when it pivots over the open edge a → b (of triangle a, b, k); −1 if none. */
  const pivot = (a, b, k) => {
    if (!ballCentre(P, a, b, k, r2, C)) return -1;
    const mx = (P[3 * a] + P[3 * b]) / 2; const my = (P[3 * a + 1] + P[3 * b + 1]) / 2; const mz = (P[3 * a + 2] + P[3 * b + 2]) / 2;
    let ex = P[3 * b] - P[3 * a]; let ey = P[3 * b + 1] - P[3 * a + 1]; let ez = P[3 * b + 2] - P[3 * a + 2];
    const el = Math.hypot(ex, ey, ez) || 1; ex /= el; ey /= el; ez /= el;
    const ux = C[0] - mx; const uy = C[1] - my; const uz = C[2] - mz;
    const tnx = C[3]; const tny = C[4]; const tnz = C[5];
    tree.radius(mx, my, mz, 2 * r, near);
    cand.length = 0; candT.length = 0; candC.length = 0;
    for (const m of near) {
      if (m === a || m === b || m === k) continue;
      if (!ballCentre(P, b, a, m, r2, D)) continue;
      const sx = N[3 * a] + N[3 * b] + N[3 * m]; const sy = N[3 * a + 1] + N[3 * b + 1] + N[3 * m + 1]; const sz = N[3 * a + 2] + N[3 * b + 2] + N[3 * m + 2];
      if (D[3] * sx + D[4] * sy + D[5] * sz <= 0) continue;
      // No sharp folds back over the triangle the ball came from.
      if (D[3] * tnx + D[4] * tny + D[5] * tnz < -0.6) continue;
      const wx = D[0] - mx; const wy = D[1] - my; const wz = D[2] - mz;
      const cx = uy * wz - uz * wy; const cy = uz * wx - ux * wz; const cz = ux * wy - uy * wx;
      let t = Math.atan2(ex * cx + ey * cy + ez * cz, ux * wx + uy * wy + uz * wz);
      if (t < 0) t += 2 * Math.PI;
      cand.push(m); candT.push(t); candC.push(D[0], D[1], D[2]);
    }
    if (!cand.length) return -1;
    const order = cand.map((_, i) => i).sort((i, j) => candT[i] - candT[j]);
    for (let s = 0; s < Math.min(order.length, 6); s++) {
      const i = order[s];
      if (emptyBall(candC[3 * i], candC[3 * i + 1], candC[3 * i + 2], near, a, b, cand[i])) return cand[i];
    }
    return -1;
  };
  const grow = () => {
    while (head < queue.length) {
      const key = queue[head++];
      const k = open.get(key);
      if (k === undefined) continue;
      const a = Math.floor(key / n); const b = key - a * n;
      const m = pivot(a, b, k);
      if (m < 0) continue; // stays open: a boundary edge for this radius
      if (used[m] && openAt[m] === 0) continue; // inside the mesh already
      if (dir.has(a * n + m) || dir.has(m * n + b)) continue;
      addTri(b, a, m);
    }
    queue = []; head = 0;
  };
  const seedPts = [];
  let cursor = 0;
  const seed = () => {
    for (; cursor < n; cursor++) {
      const p = cursor;
      if (used[p]) continue;
      const o = 3 * p;
      tree.radius(P[o], P[o + 1], P[o + 2], 2 * r, near);
      seedPts.length = 0;
      for (const q of near) if (q !== p && !used[q]) seedPts.push(q);
      const d2 = (q) => (P[3 * q] - P[o]) ** 2 + (P[3 * q + 1] - P[o + 1]) ** 2 + (P[3 * q + 2] - P[o + 2]) ** 2;
      seedPts.sort((x, y) => d2(x) - d2(y));
      const m = Math.min(seedPts.length, 12);
      for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) {
        let q = seedPts[i]; let s = seedPts[j];
        if (!ballCentre(P, p, q, s, r2, C)) continue;
        if (C[3] * (N[o] + N[3 * q] + N[3 * s]) + C[4] * (N[o + 1] + N[3 * q + 1] + N[3 * s + 1]) + C[5] * (N[o + 2] + N[3 * q + 2] + N[3 * s + 2]) < 0) {
          [q, s] = [s, q];
          if (!ballCentre(P, p, q, s, r2, C)) continue;
        }
        let agree = true;
        for (const x of [p, q, s]) if (C[3] * N[3 * x] + C[4] * N[3 * x + 1] + C[5] * N[3 * x + 2] <= 0) agree = false;
        if (!agree || !emptyBall(C[0], C[1], C[2], near, p, q, s)) continue;
        addTri(p, q, s);
        cursor++;
        return true;
      }
    }
    return false;
  };
  for (const radius of list) {
    r = radius; r2 = r * r;
    queue = [...open.keys()]; head = 0;
    grow();
    cursor = 0;
    while (seed()) grow();
  }
  // Only the points the mesh uses.
  const map = new Int32Array(n).fill(-1); const V = [];
  let count = 0;
  for (let i = 0; i < n; i++) if (used[i]) { map[i] = count++; V.push(P[3 * i], P[3 * i + 1], P[3 * i + 2]); }
  const T = new Uint32Array(tris.length);
  for (let i = 0; i < tris.length; i++) T[i] = map[tris[i]];
  return { vertices: Float32Array.from(V), triangles: T, radii: list, openEdges: open.size, used: count };
}

// ───────────────────────── Poisson-style implicit surface

const TETS = [[0, 1, 3, 7], [0, 1, 5, 7], [0, 2, 3, 7], [0, 2, 6, 7], [0, 4, 5, 7], [0, 4, 6, 7]];

/** A grid over a box: origin, step, node counts. */
function gridOf(origin, h, size) {
  const M = size.map((s) => Math.max(2, Math.ceil(s / h) + 1));
  return { o: origin, h, mx: M[0], my: M[1], mz: M[2], count: M[0] * M[1] * M[2] };
}

/** The cell and trilinear weights of a point in a grid: the 8 node indices into I[o…], weights into W[o…]. */
function cellWeights(g, x, y, z, I, W, o) {
  const gx = (x - g.o[0]) / g.h; const gy = (y - g.o[1]) / g.h; const gz = (z - g.o[2]) / g.h;
  const i = Math.max(0, Math.min(g.mx - 2, Math.floor(gx))); const j = Math.max(0, Math.min(g.my - 2, Math.floor(gy))); const k = Math.max(0, Math.min(g.mz - 2, Math.floor(gz)));
  const fx = Math.max(0, Math.min(1, gx - i)); const fy = Math.max(0, Math.min(1, gy - j)); const fz = Math.max(0, Math.min(1, gz - k));
  const base = i + g.mx * (j + g.my * k); const sy = g.mx; const sz = g.mx * g.my;
  for (let c = 0; c < 8; c++) {
    const bx = c & 1; const by = (c >> 1) & 1; const bz = (c >> 2) & 1;
    I[o + c] = base + bx + by * sy + bz * sz;
    W[o + c] = (bx ? fx : 1 - fx) * (by ? fy : 1 - fy) * (bz ? fz : 1 - fz);
  }
}

/** Separable [1 2 1] / 4 smoothing of a grid field, in place. */
function blur(g, F, tmp) {
  const strides = [1, g.mx, g.mx * g.my]; const sizes = [g.mx, g.my, g.mz];
  for (let ax = 0; ax < 3; ax++) {
    const s = strides[ax]; const m = sizes[ax];
    tmp.set(F);
    for (let i = 0; i < g.count; i++) {
      const c = Math.floor(i / s) % m;
      const l = c > 0 ? tmp[i - s] : tmp[i]; const r = c < m - 1 ? tmp[i + s] : tmp[i];
      F[i] = 0.25 * l + 0.5 * tmp[i] + 0.25 * r;
    }
  }
}

/** Trilinear value of a grid field at a point. */
function sample(g, F, x, y, z, I, W) {
  cellWeights(g, x, y, z, I, W, 0);
  let s = 0; for (let c = 0; c < 8; c++) s += W[c] * F[I[c]];
  return s;
}

/**
 * The indicator function on one grid: the normals splatted into a vector field V (each weighted by its patch
 * area), then χ minimising Σ edges (Δχ − h·V)² + screening · Σ points (area / h²) · χ(p)², by conjugate gradients
 * (Jacobi preconditioned) from the starting guess.
 */
function solveIndicator(g, P, N, area, { screening, smooth, x0, iterations, tol }) {
  const n = P.length / 3; const M = g.count; const h = g.h;
  const sx = 1; const sy = g.mx; const sz = g.mx * g.my;
  const Vx = new Float64Array(M); const Vy = new Float64Array(M); const Vz = new Float64Array(M);
  const PI = new Int32Array(8 * n); const PW = new Float64Array(8 * n); const gam = new Float64Array(n);
  const h3 = h * h * h;
  for (let p = 0; p < n; p++) {
    cellWeights(g, P[3 * p], P[3 * p + 1], P[3 * p + 2], PI, PW, 8 * p);
    const s = area[p] / h3;
    for (let c = 0; c < 8; c++) { const w = PW[8 * p + c] * s; const at = PI[8 * p + c]; Vx[at] += w * N[3 * p]; Vy[at] += w * N[3 * p + 1]; Vz[at] += w * N[3 * p + 2]; }
    gam[p] = (screening * area[p]) / (h * h);
  }
  const tmp = new Float64Array(M);
  for (let s = 0; s < smooth; s++) { blur(g, Vx, tmp); blur(g, Vy, tmp); blur(g, Vz, tmp); }
  // Right-hand side and diagonal.
  const b = new Float64Array(M); const diag = new Float64Array(M);
  for (let k = 0; k < g.mz; k++) for (let j = 0; j < g.my; j++) for (let i = 0; i < g.mx; i++) {
    const at = i + sy * j + sz * k;
    if (i + 1 < g.mx) { const e = (h * (Vx[at] + Vx[at + sx])) / 2; b[at + sx] += e; b[at] -= e; diag[at]++; diag[at + sx]++; }
    if (j + 1 < g.my) { const e = (h * (Vy[at] + Vy[at + sy])) / 2; b[at + sy] += e; b[at] -= e; diag[at]++; diag[at + sy]++; }
    if (k + 1 < g.mz) { const e = (h * (Vz[at] + Vz[at + sz])) / 2; b[at + sz] += e; b[at] -= e; diag[at]++; diag[at + sz]++; }
  }
  for (let p = 0; p < n; p++) for (let c = 0; c < 8; c++) diag[PI[8 * p + c]] += gam[p] * PW[8 * p + c] ** 2;
  const apply = (X, out) => {
    for (let k = 0; k < g.mz; k++) for (let j = 0; j < g.my; j++) {
      const row = sy * j + sz * k;
      for (let i = 0; i < g.mx; i++) {
        const at = row + i; const x = X[at];
        let v = 0;
        if (i > 0) v += x - X[at - 1];
        if (i + 1 < g.mx) v += x - X[at + 1];
        if (j > 0) v += x - X[at - sy];
        if (j + 1 < g.my) v += x - X[at + sy];
        if (k > 0) v += x - X[at - sz];
        if (k + 1 < g.mz) v += x - X[at + sz];
        out[at] = v;
      }
    }
    for (let p = 0; p < n; p++) {
      const o = 8 * p; let s = 0;
      for (let c = 0; c < 8; c++) s += PW[o + c] * X[PI[o + c]];
      s *= gam[p];
      for (let c = 0; c < 8; c++) out[PI[o + c]] += PW[o + c] * s;
    }
  };
  const x = x0 ?? new Float64Array(M);
  const r = new Float64Array(M); const z = new Float64Array(M); const d = new Float64Array(M); const q = new Float64Array(M);
  apply(x, q);
  let bn = 0;
  for (let i = 0; i < M; i++) { r[i] = b[i] - q[i]; bn += b[i] * b[i]; }
  bn = Math.sqrt(bn) || 1;
  let rz = 0;
  for (let i = 0; i < M; i++) { z[i] = r[i] / (diag[i] || 1); d[i] = z[i]; rz += r[i] * z[i]; }
  let it = 0; let rel = 1;
  for (; it < iterations; it++) {
    apply(d, q);
    let dq = 0; for (let i = 0; i < M; i++) dq += d[i] * q[i];
    if (!(dq > 0)) break;
    const alpha = rz / dq;
    let rn = 0;
    for (let i = 0; i < M; i++) { x[i] += alpha * d[i]; r[i] -= alpha * q[i]; rn += r[i] * r[i]; }
    rel = Math.sqrt(rn) / bn;
    if (rel < tol) { it++; break; }
    let rz2 = 0;
    for (let i = 0; i < M; i++) { z[i] = r[i] / (diag[i] || 1); rz2 += r[i] * z[i]; }
    const beta = rz2 / rz; rz = rz2;
    for (let i = 0; i < M; i++) d[i] = z[i] + beta * d[i];
  }
  return { x, iterations: it, residual: rel };
}

/** A fine grid's starting values interpolated from a coarse grid's solution. */
function prolong(coarse, X, fine) {
  const out = new Float64Array(fine.count);
  const I = new Int32Array(8); const W = new Float64Array(8);
  for (let k = 0; k < fine.mz; k++) for (let j = 0; j < fine.my; j++) for (let i = 0; i < fine.mx; i++) {
    out[i + fine.mx * (j + fine.my * k)] = sample(coarse, X, fine.o[0] + i * fine.h, fine.o[1] + j * fine.h, fine.o[2] + k * fine.h, I, W);
  }
  return out;
}

/**
 * Marching tetrahedra (each grid cell split into six tetrahedra along its main diagonal, the same split in every
 * cell, so neighbouring cells always agree and the surface has no cracks) on F at level 0. Triangles face the
 * side where F is positive. → { vertices: number[], triangles: number[], edges: [node a, node b, t] per vertex }.
 */
function marchingTetrahedra(g, F) {
  const sy = g.mx; const sz = g.mx * g.my;
  const offs = Array.from({ length: 8 }, (_, c) => (c & 1) + ((c >> 1) & 1) * sy + ((c >> 2) & 1) * sz);
  const ids = new Map(); const V = []; const T = []; const E = [];
  const corner = new Int32Array(8); const val = new Float64Array(8);
  const vertexOn = (na, nb) => {
    const lo = Math.min(na, nb); const hi = Math.max(na, nb);
    const key = lo * 8 + (hi - lo === 1 ? 1 : hi - lo === sy ? 2 : hi - lo === sz ? 4 : hi - lo === 1 + sy ? 3 : hi - lo === 1 + sz ? 5 : hi - lo === sy + sz ? 6 : 7);
    let id = ids.get(key);
    if (id !== undefined) return id;
    const fa = F[lo]; const fb = F[hi]; const t = fa / (fa - fb);
    const xyz = (node) => { const i = node % g.mx; const j = Math.floor(node / sy) % g.my; const k = Math.floor(node / sz); return [g.o[0] + i * g.h, g.o[1] + j * g.h, g.o[2] + k * g.h]; };
    const A = xyz(lo); const B = xyz(hi);
    id = V.length / 3;
    V.push(A[0] + t * (B[0] - A[0]), A[1] + t * (B[1] - A[1]), A[2] + t * (B[2] - A[2]));
    E.push(lo, hi, t);
    ids.set(key, id);
    return id;
  };
  const pos = (node) => { const i = node % g.mx; const j = Math.floor(node / sy) % g.my; const k = Math.floor(node / sz); return [i, j, k]; };
  const emit = (a, b, c, from, to) => {
    // Facing from the negative corner(s) `from` toward the positive `to` (grid-node sums, for the direction only).
    const pa = [V[3 * a], V[3 * a + 1], V[3 * a + 2]]; const pb = [V[3 * b], V[3 * b + 1], V[3 * b + 2]]; const pc = [V[3 * c], V[3 * c + 1], V[3 * c + 2]];
    const ux = pb[0] - pa[0]; const uy = pb[1] - pa[1]; const uz = pb[2] - pa[2]; const vx = pc[0] - pa[0]; const vy = pc[1] - pa[1]; const vz = pc[2] - pa[2];
    const nx = uy * vz - uz * vy; const ny = uz * vx - ux * vz; const nz = ux * vy - uy * vx;
    if (nx * (to[0] - from[0]) + ny * (to[1] - from[1]) + nz * (to[2] - from[2]) >= 0) T.push(a, b, c); else T.push(a, c, b);
  };
  const centre = (nodes) => { const s = [0, 0, 0]; for (const nd of nodes) { const p = pos(nd); s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; } return s.map((v) => v / nodes.length); };
  for (let k = 0; k < g.mz - 1; k++) for (let j = 0; j < g.my - 1; j++) for (let i = 0; i < g.mx - 1; i++) {
    const base = i + sy * j + sz * k;
    let neg = 0;
    for (let c = 0; c < 8; c++) { corner[c] = base + offs[c]; val[c] = F[corner[c]]; if (val[c] < 0) neg++; }
    if (neg === 0 || neg === 8) continue;
    for (const tet of TETS) {
      const inn = []; const out = [];
      for (const c of tet) (val[c] < 0 ? inn : out).push(corner[c]);
      if (!inn.length || !out.length) continue;
      const from = centre(inn); const to = centre(out);
      if (inn.length === 1 || out.length === 1) {
        const one = inn.length === 1 ? inn[0] : out[0]; const rest = inn.length === 1 ? out : inn;
        emit(vertexOn(one, rest[0]), vertexOn(one, rest[1]), vertexOn(one, rest[2]), from, to);
      } else {
        const [a, b] = inn; const [c, d] = out;
        const v1 = vertexOn(a, c); const v2 = vertexOn(a, d); const v3 = vertexOn(b, d); const v4 = vertexOn(b, c);
        emit(v1, v2, v3, from, to); emit(v1, v3, v4, from, to);
      }
    }
  }
  return { vertices: V, triangles: T, edges: E };
}

/**
 * A closed surface from oriented points (screened Poisson-style): the points' normals are the gradient of an
 * indicator function (0 outside, 1 inside, smoothed); χ is solved on a grid of 2^depth cells along the longest
 * side, coarse to fine (each level starts from the one before), the iso-level is the mean of χ at the points, and
 * marching tetrahedra contour it. The grid's border is kept outside, so the mesh is always closed; `trim` (0…1)
 * cuts away the parts far from any point (density below trim × the median), which opens it again.
 * `screening` pulls the surface through the points (0 = plain Poisson, smoother).
 * → { vertices (Float32Array), triangles (Uint32Array), depth, cells, iterations, residual, iso, trimmed }.
 */
export function poissonReconstruct(P, N, { depth = 6, screening = 4, area = null, spacing = 0, trim = 0, smooth = -1 } = {}) {
  const n = Math.floor(P.length / 3);
  if (n < 4) throw new Error('poisson: 4 points needed');
  depth = Math.max(3, Math.min(7, Math.round(depth)));
  let x0 = Infinity; let y0 = Infinity; let z0 = Infinity; let x1 = -Infinity; let y1 = -Infinity; let z1 = -Infinity;
  for (let i = 0; i < n; i++) { const x = P[3 * i]; const y = P[3 * i + 1]; const z = P[3 * i + 2]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const ext = Math.max(x1 - x0, y1 - y0, z1 - z0) || 1;
  // 2^depth cells along the longest side, a margin included (the coarsest level keeps a cell or two outside).
  const margin = 0.12 * ext;
  const hFine = (ext + 2 * margin) / (1 << depth);
  if (!area) {
    // Every point the same share of an area estimated from the spacing.
    const s = spacing || meanSpacing(P);
    area = new Float32Array(n).fill(Math.max(1e-12, 1.5 * s * s));
  }
  const coarsest = Math.min(depth, 4);
  const origin = [x0 - margin, y0 - margin, z0 - margin];
  const size = [x1 - x0 + 2 * margin, y1 - y0 + 2 * margin, z1 - z0 + 2 * margin];
  let prev = null; let X = null; let total = 0; let residual = 0; let g = null;
  for (let d = coarsest; d <= depth; d++) {
    g = gridOf(origin, hFine * 2 ** (depth - d), size);
    const start = prev ? prolong(prev, X, g) : null;
    const smoothPasses = smooth >= 0 ? smooth : 1 + Math.min(3, Math.floor((spacing || 0) / g.h));
    const res = solveIndicator(g, P, N, area, { screening, smooth: smoothPasses, x0: start, iterations: d === coarsest ? 300 : d === depth ? 80 : 120, tol: d === depth ? 1e-5 : 1e-6 });
    X = res.x; total += res.iterations; residual = res.residual; prev = g;
  }
  // The iso-level: χ at the points, weighted by their areas.
  const I = new Int32Array(8); const W = new Float64Array(8);
  let sw = 0; let sv = 0;
  for (let p = 0; p < n; p++) { sv += area[p] * sample(g, X, P[3 * p], P[3 * p + 1], P[3 * p + 2], I, W); sw += area[p]; }
  const iso = sv / sw;
  const F = new Float64Array(g.count);
  for (let i = 0; i < g.count; i++) { const v = X[i] - iso; F[i] = v === 0 ? 1e-12 : v; }
  // The outside is the side the grid's border is mostly on; the border is then kept wholly outside (closed mesh).
  const sy = g.mx; const sz = g.mx * g.my;
  const onBorder = (i, j, k) => i === 0 || j === 0 || k === 0 || i === g.mx - 1 || j === g.my - 1 || k === g.mz - 1;
  let bs = 0;
  for (let k = 0; k < g.mz; k++) for (let j = 0; j < g.my; j++) for (let i = 0; i < g.mx; i++) if (onBorder(i, j, k)) bs += Math.sign(F[i + sy * j + sz * k]);
  const outside = bs >= 0 ? 1 : -1;
  let spread = 0; for (let i = 0; i < g.count; i++) spread = Math.max(spread, Math.abs(F[i]));
  const eps = 1e-6 * (spread || 1);
  for (let k = 0; k < g.mz; k++) for (let j = 0; j < g.my; j++) for (let i = 0; i < g.mx; i++) {
    const at = i + sy * j + sz * k;
    if (onBorder(i, j, k) && Math.sign(F[at]) !== outside) F[at] = outside * eps;
  }
  const mt = marchingTetrahedra(g, F);
  let V = mt.vertices; let T = mt.triangles; let trimmed = 0;
  if (trim > 0 && T.length) {
    // Point density on the grid (splatted areas, smoothed); triangles at thin spots are dropped.
    const dens = new Float64Array(g.count); const tmp = new Float64Array(g.count);
    for (let p = 0; p < n; p++) { cellWeights(g, P[3 * p], P[3 * p + 1], P[3 * p + 2], I, W, 0); for (let c = 0; c < 8; c++) dens[I[c]] += W[c] * area[p]; }
    blur(g, dens, tmp); blur(g, dens, tmp);
    const vd = new Float64Array(V.length / 3);
    for (let v = 0; v < vd.length; v++) { const a = mt.edges[3 * v]; const b = mt.edges[3 * v + 1]; const t = mt.edges[3 * v + 2]; vd[v] = dens[a] + t * (dens[b] - dens[a]); }
    const median = Float64Array.from(vd).sort()[vd.length >> 1];
    const limit = trim * median;
    const keep = [];
    for (let t = 0; t < T.length; t += 3) { if (Math.min(vd[T[t]], vd[T[t + 1]], vd[T[t + 2]]) >= limit) keep.push(T[t], T[t + 1], T[t + 2]); else trimmed++; }
    const map = new Int32Array(vd.length).fill(-1); const V2 = [];
    for (const v of keep) if (map[v] < 0) { map[v] = V2.length / 3; V2.push(V[3 * v], V[3 * v + 1], V[3 * v + 2]); }
    T = keep.map((v) => map[v]); V = V2;
  }
  return { vertices: Float32Array.from(V), triangles: Uint32Array.from(T), depth, cells: [g.mx - 1, g.my - 1, g.mz - 1], cell: g.h, iterations: total, residual, iso, outside, trimmed };
}

// ───────────────────────── cleanup

/**
 * Statistical outlier removal: each point's mean distance to its k nearest neighbours; points whose mean is more
 * than `ratio` standard deviations above the average are dropped.
 * → { keep (Uint8Array, 1 = kept), points (Float32Array), removed, mean, std, limit }.
 */
export function removeOutliers(P, { k = 16, ratio = 2, tree = null } = {}) {
  const n = Math.floor(P.length / 3);
  const keep = new Uint8Array(n).fill(1);
  if (n < 3) return { keep, points: Float32Array.from(P), removed: 0, mean: 0, std: 0, limit: Infinity };
  tree ??= new KdTree(P);
  const kk = Math.max(1, Math.min(k, n - 1));
  const I = new Int32Array(kk); const D = new Float64Array(kk); const md = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const c = tree.knn(P[3 * i], P[3 * i + 1], P[3 * i + 2], kk, I, D, i);
    let s = 0; for (let j = 0; j < c; j++) s += Math.sqrt(D[j]);
    md[i] = c ? s / c : 0;
  }
  let mean = 0; for (let i = 0; i < n; i++) mean += md[i];
  mean /= n;
  let v = 0; for (let i = 0; i < n; i++) v += (md[i] - mean) ** 2;
  const std = Math.sqrt(v / n);
  const limit = mean + ratio * std;
  let removed = 0;
  for (let i = 0; i < n; i++) if (md[i] > limit) { keep[i] = 0; removed++; }
  const out = new Float32Array(3 * (n - removed));
  for (let i = 0, o = 0; i < n; i++) if (keep[i]) { out[o++] = P[3 * i]; out[o++] = P[3 * i + 1]; out[o++] = P[3 * i + 2]; }
  return { keep, points: out, removed, mean, std, limit };
}

/**
 * Voxel downsampling: the space cut into cubes of `size`; the points in each cube become their average (colours,
 * 0…255 per channel, averaged too). → { points (Float32Array), colors (Uint8Array | null), count }.
 */
export function voxelDownsample(P, size, colors = null) {
  const n = Math.floor(P.length / 3);
  if (!(size > 0) || !n) return { points: Float32Array.from(P), colors: colors ? Uint8Array.from(colors) : null, count: n };
  let x0 = Infinity; let y0 = Infinity; let z0 = Infinity; let x1 = -Infinity; let y1 = -Infinity; let z1 = -Infinity;
  for (let i = 0; i < n; i++) { x0 = Math.min(x0, P[3 * i]); x1 = Math.max(x1, P[3 * i]); y0 = Math.min(y0, P[3 * i + 1]); y1 = Math.max(y1, P[3 * i + 1]); z0 = Math.min(z0, P[3 * i + 2]); z1 = Math.max(z1, P[3 * i + 2]); }
  // Cubes on a fixed grid (multiples of the size), so the same cloud moved by whole cubes keeps its cells.
  const ax = Math.floor(x0 / size); const ay = Math.floor(y0 / size); const az = Math.floor(z0 / size);
  const nx = Math.floor(x1 / size) - ax + 1; const ny = Math.floor(y1 / size) - ay + 1; const nz = Math.floor(z1 / size) - az + 1;
  const numeric = nx * ny * nz < 2 ** 52;
  const cells = new Map(); const sums = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor(P[3 * i] / size) - ax; const b = Math.floor(P[3 * i + 1] / size) - ay; const c = Math.floor(P[3 * i + 2] / size) - az;
    const key = numeric ? a + nx * (b + ny * c) : `${a},${b},${c}`;
    let at = cells.get(key);
    if (at === undefined) { at = sums.length; cells.set(key, at); sums.push(0, 0, 0, 0, 0, 0, 0); }
    sums[at] += P[3 * i]; sums[at + 1] += P[3 * i + 1]; sums[at + 2] += P[3 * i + 2]; sums[at + 6]++;
    if (colors) { sums[at + 3] += colors[3 * i]; sums[at + 4] += colors[3 * i + 1]; sums[at + 5] += colors[3 * i + 2]; }
  }
  const count = sums.length / 7;
  const out = new Float32Array(3 * count); const col = colors ? new Uint8Array(3 * count) : null;
  for (let v = 0; v < count; v++) {
    const s = sums.slice(7 * v, 7 * v + 7); const w = s[6];
    out[3 * v] = s[0] / w; out[3 * v + 1] = s[1] / w; out[3 * v + 2] = s[2] / w;
    if (col) { col[3 * v] = Math.round(s[3] / w); col[3 * v + 1] = Math.round(s[4] / w); col[3 * v + 2] = Math.round(s[5] / w); }
  }
  return { points: out, colors: col, count };
}

// ───────────────────────── jobs (the worker and the workbench share these)

/**
 * One reconstruction job: { kind: 'normals' | 'ballPivot' | 'poisson', points (Float32Array), normals?, options }.
 * Normals are estimated first when a job needs them and none are given. Results hold typed arrays only.
 */
export function reconJob({ kind, points, normals = null, options = {} }) {
  const P = points instanceof Float32Array ? points : Float32Array.from(points);
  const n = P.length / 3;
  const t0 = Date.now();
  const tree = new KdTree(P);
  let est = null;
  const needNormals = kind === 'normals' || !normals || normals.length !== P.length;
  if (needNormals) est = estimateNormals(P, { k: options.k ?? 12, flip: Boolean(options.flip), tree });
  const N = kind === 'normals' || !normals || normals.length !== P.length ? est.normals : (normals instanceof Float32Array ? normals : Float32Array.from(normals));
  if (kind === 'normals') return { normals: N, spacing: est.spacing, parts: est.parts, count: n, ms: Date.now() - t0 };
  if (kind === 'ballPivot') {
    const spacing = est?.spacing ?? meanSpacing(P, tree);
    const m = ballPivot(P, N, { radii: options.radii, tree, spacing });
    return { vertices: m.vertices, triangles: m.triangles, radii: m.radii, openEdges: m.openEdges, used: m.used, count: n, spacing, ms: Date.now() - t0 };
  }
  if (kind === 'poisson') {
    let area = est?.area ?? null;
    let spacing = est?.spacing ?? 0;
    if (!area) {
      // Patch areas from the neighbours (the normals came with the input).
      const kk = Math.min(10, n - 1); const I = new Int32Array(kk); const D = new Float64Array(kk);
      area = new Float32Array(n); let s = 0;
      for (let i = 0; i < n; i++) {
        const c = tree.knn(P[3 * i], P[3 * i + 1], P[3 * i + 2], kk, I, D, i);
        let far = 0; let nearest = Infinity; for (let j = 0; j < c; j++) { far = Math.max(far, D[j]); nearest = Math.min(nearest, D[j]); }
        area[i] = (Math.PI * far) / (c + 1); s += Math.sqrt(nearest);
      }
      spacing = s / n;
    }
    const m = poissonReconstruct(P, N, { depth: options.depth ?? 6, screening: options.screening ?? 4, trim: options.trim ?? 0, area, spacing });
    return { vertices: m.vertices, triangles: m.triangles, depth: m.depth, cells: m.cells, cell: m.cell, iterations: m.iterations, residual: m.residual, trimmed: m.trimmed, count: n, spacing, ms: Date.now() - t0 };
  }
  throw new Error(`unknown reconstruction ${kind}`);
}
