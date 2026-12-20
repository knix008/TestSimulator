// Quad remesh along the shape's own directions (after the published field-aligned methods): a smooth field of crosses over the
// surface, a grid of positions that follows it, and quads taken from that grid. The steps:
//   1. the surface as triangles finer than the quads to come, with its sharp and border lines
//   2. the orientation field: at every vertex a cross that agrees with its neighbours', solved coarse to fine
//   3. the position field: at every vertex the nearest point of a grid along its cross, in step with its neighbours'
//   4. vertices at one grid point become one; pairs of triangles become quads; a triangle left over travels to the next one
//   5. the quads are evened out on the original surface
// The surface's topology never changes: closed stays closed, a torus stays a torus.
import { cloneMesh, compact, createMesh, edgeMap, triangulateFace, v3 } from './mesh.js';
import { bisect } from './meshops.js';
import { SurfaceTree } from './nearest.js';

const SHARP = Math.cos((35 * Math.PI) / 180);

function random(seed) {
  let s = (seed | 0) + 0x9e3779b9;
  return () => { s = (s + 0x6d2b79f5) | 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}

// ─────────────── a triangle mesh that can be refined, collapsed and flipped

/** Triangles with the list of triangles at each vertex. Lines: the edges that have to stay (sharp ones and borders). */
class Tris {
  constructor() {
    this.p = []; // positions, three numbers each
    this.t = []; // corners, three each; −1 for a triangle that is gone
    this.at = []; // the triangles at each vertex
    this.line = new Map(); // edge → true
    this.alive = [];
  }

  vertex(x, y, z) { this.p.push(x, y, z); this.at.push([]); this.alive.push(true); return this.at.length - 1; }

  triangle(a, b, c) { const t = this.t.length / 3; this.t.push(a, b, c); this.at[a].push(t); this.at[b].push(t); this.at[c].push(t); return t; }

  key(a, b) { return a < b ? a * 67108864 + b : b * 67108864 + a; }

  has(t, v) { return this.t[t * 3] === v || this.t[t * 3 + 1] === v || this.t[t * 3 + 2] === v; }

  /** The triangles on an edge. */
  sides(a, b) { const out = []; for (const t of this.at[a]) if (this.has(t, b)) out.push(t); return out; }

  around(v) { const s = new Set(); for (const t of this.at[v]) for (let k = 0; k < 3; k++) { const w = this.t[t * 3 + k]; if (w !== v) s.add(w); } return s; }

  remove(t) {
    for (let k = 0; k < 3; k++) { const list = this.at[this.t[t * 3 + k]]; const i = list.indexOf(t); if (i >= 0) { list[i] = list[list.length - 1]; list.pop(); } }
    this.t[t * 3] = this.t[t * 3 + 1] = this.t[t * 3 + 2] = -1;
  }

  length(a, b) { const p = this.p; return Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]); }

  /** Puts a vertex in the middle of an edge. */
  split(a, b) {
    const p = this.p;
    const m = this.vertex((p[a * 3] + p[b * 3]) / 2, (p[a * 3 + 1] + p[b * 3 + 1]) / 2, (p[a * 3 + 2] + p[b * 3 + 2]) / 2);
    for (const t of this.sides(a, b)) {
      const k = [0, 1, 2].find((i) => this.t[t * 3 + i] !== a && this.t[t * 3 + i] !== b);
      const [c, q, r] = [this.t[t * 3 + k], this.t[t * 3 + ((k + 1) % 3)], this.t[t * 3 + ((k + 2) % 3)]];
      this.remove(t);
      this.triangle(c, q, m);
      this.triangle(c, m, r);
    }
    if (this.line.delete(this.key(a, b))) { this.line.set(this.key(a, m), true); this.line.set(this.key(m, b), true); }
    return m;
  }

  /** Whether b can be drawn into a without folding the surface onto itself. */
  canCollapse(a, b) {
    const sides = this.sides(a, b);
    if (!sides.length || sides.length > 2) return false;
    const [A, B] = [this.around(a), this.around(b)];
    let common = 0;
    for (const v of A) if (B.has(v)) common++;
    if (common !== sides.length) return false;
    const [borderA, borderB] = [this.border(a), this.border(b)];
    if (A.size + B.size - 2 - common < (borderA || borderB ? 2 : 3)) return false; // would leave a pillow
    if (sides.length === 2 && borderA && borderB) return false;
    for (const t of sides) { // a side that was a corner's only triangle
      const c = [0, 1, 2].map((k) => this.t[t * 3 + k]).find((v) => v !== a && v !== b);
      if (this.at[c].length < (this.border(c) ? 2 : 4)) return false;
      // Two lines may not fall together.
      if (this.line.has(this.key(a, c)) && this.line.has(this.key(b, c))) return false;
    }
    return true;
  }

  border(v) { const n = this.at[v].length; return this.around(v).size !== n; }

  /** Moves everything b has to a. */
  collapse(a, b) {
    const round = [...this.around(b)];
    for (const t of this.sides(a, b)) this.remove(t);
    for (const t of this.at[b]) { for (let k = 0; k < 3; k++) if (this.t[t * 3 + k] === b) this.t[t * 3 + k] = a; this.at[a].push(t); }
    for (const v of round) if (this.line.delete(this.key(b, v)) && v !== a) this.line.set(this.key(a, v), true);
    this.at[b] = [];
    this.alive[b] = false;
  }

  edges() {
    const out = [];
    const { t } = this;
    const seen = new Set();
    for (let i = 0; i < t.length; i += 3) {
      if (t[i] < 0) continue;
      for (let k = 0; k < 3; k++) {
        const [a, b] = [t[i + k], t[i + ((k + 1) % 3)]];
        const key = this.key(a, b);
        if (!seen.has(key)) { seen.add(key); out.push(a < b ? [a, b] : [b, a]); }
      }
    }
    return out;
  }
}

/** Turns an edge to the other diagonal when that brings the corners nearer to opposite ones' angles (Delaunay), on nearly flat pairs. */
function relax(m) {
  const { p } = m;
  const work = m.edges();
  let guard = work.length * 4;
  while (work.length && guard-- > 0) {
    const [a, b] = work.pop();
    if (!m.alive[a] || !m.alive[b] || m.line.has(m.key(a, b))) continue;
    const s = m.sides(a, b);
    if (s.length !== 2) continue;
    const third = s.map((t) => [0, 1, 2].map((k) => m.t[t * 3 + k]).find((v) => v !== a && v !== b));
    const [c, d] = third;
    if (c === d || m.sides(c, d).length) continue;
    const at = (v) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];
    const [A, B, C, D] = [a, b, c, d].map(at);
    const angle = (x, y, z) => { const [u, v] = [v3.sub(y, x), v3.sub(z, x)]; return Math.atan2(v3.len(v3.cross(u, v)), v3.dot(u, v)); };
    if (angle(C, A, B) + angle(D, A, B) <= Math.PI + 1e-3) continue;
    const n1 = v3.norm(v3.cross(v3.sub(B, A), v3.sub(C, A)));
    const n2 = v3.norm(v3.cross(v3.sub(D, A), v3.sub(B, A)));
    if (v3.dot(n1, n2) < 0.94) continue;
    // Which way round: the first triangle has a → b or b → a.
    const t0 = s[0] * 3;
    const forward = [0, 1, 2].some((k) => m.t[t0 + k] === a && m.t[t0 + ((k + 1) % 3)] === b);
    const [x, y] = forward ? [a, b] : [b, a]; // triangle one is x, y, c; triangle two is y, x, d
    m.remove(s[0]);
    m.remove(s[1]);
    m.triangle(c, x, d);
    m.triangle(d, y, c);
    work.push([x, d], [d, y], [y, c], [c, x]);
  }
}

// ─────────────── fields

/** Vertices with neighbours, normals and constraints, and the coarser graphs made from them. */
function pyramid(m, ids, area, normals) {
  const index = new Map(ids.map((v, i) => [v, i]));
  const start = new Int32Array(ids.length + 1);
  const next = [];
  ids.forEach((v, i) => { for (const w of m.around(v)) next.push(index.get(w)); start[i + 1] = next.length; });
  const levels = [{ n: ids.length, v: Float64Array.from(ids.flatMap((v) => [m.p[v * 3], m.p[v * 3 + 1], m.p[v * 3 + 2]])), normal: normals, area, start, next: Int32Array.from(next), weight: new Float64Array(next.length).fill(1), up: null }];
  while (levels.at(-1).n > 32 && levels.length < 24) {
    const fine = levels.at(-1);
    const { n, normal: N } = fine;
    const pairs = [];
    for (let i = 0; i < n; i++) for (let e = fine.start[i]; e < fine.start[i + 1]; e++) {
      const j = fine.next[e];
      if (j <= i) continue;
      const d = N[i * 3] * N[j * 3] + N[i * 3 + 1] * N[j * 3 + 1] + N[i * 3 + 2] * N[j * 3 + 2];
      const ratio = fine.area[i] > fine.area[j] ? fine.area[i] / fine.area[j] : fine.area[j] / fine.area[i];
      pairs.push([d * ratio, i, j]);
    }
    pairs.sort((a, b) => b[0] - a[0] || a[1] - b[1] || a[2] - b[2]);
    const up = new Int32Array(n).fill(-1);
    let count = 0;
    for (const [, i, j] of pairs) if (up[i] < 0 && up[j] < 0) { up[i] = up[j] = count++; }
    if (count < n * 0.1 && count + (n - count * 2) > n * 0.95) break;
    for (let i = 0; i < n; i++) if (up[i] < 0) up[i] = count++;
    const coarse = { n: count, v: new Float64Array(count * 3), normal: new Float64Array(count * 3), area: new Float64Array(count), up: null };
    for (let i = 0; i < n; i++) {
      const u = up[i];
      coarse.area[u] += fine.area[i];
      for (let k = 0; k < 3; k++) { coarse.v[u * 3 + k] += fine.v[i * 3 + k] * fine.area[i]; coarse.normal[u * 3 + k] += N[i * 3 + k] * fine.area[i]; }
    }
    for (let u = 0; u < count; u++) {
      const l = Math.hypot(coarse.normal[u * 3], coarse.normal[u * 3 + 1], coarse.normal[u * 3 + 2]);
      for (let k = 0; k < 3; k++) { coarse.v[u * 3 + k] /= coarse.area[u]; coarse.normal[u * 3 + k] = l > 1e-12 ? coarse.normal[u * 3 + k] / l : k === 2 ? 1 : 0; }
    }
    const links = Array.from({ length: count }, () => new Map());
    for (let i = 0; i < n; i++) for (let e = fine.start[i]; e < fine.start[i + 1]; e++) {
      const [a, b] = [up[i], up[fine.next[e]]];
      if (a !== b) links[a].set(b, (links[a].get(b) ?? 0) + fine.weight[e]);
    }
    coarse.start = new Int32Array(count + 1);
    const [list, weight] = [[], []];
    links.forEach((map, u) => { for (const [b, w] of map) { list.push(b); weight.push(w); } coarse.start[u + 1] = list.length; });
    coarse.next = Int32Array.from(list);
    coarse.weight = Float64Array.from(weight);
    fine.up = up;
    levels.push(coarse);
  }
  return levels;
}

/** Keeps v square to n and of length one. */
function tangent(v, o, n) {
  const d = v[o] * n[o] + v[o + 1] * n[o + 1] + v[o + 2] * n[o + 2];
  v[o] -= n[o] * d; v[o + 1] -= n[o + 1] * d; v[o + 2] -= n[o + 2] * d;
  const l = Math.hypot(v[o], v[o + 1], v[o + 2]);
  if (l > 1e-12) { v[o] /= l; v[o + 1] /= l; v[o + 2] /= l; return; }
  const [x, y, z] = Math.abs(n[o]) < 0.9 ? [0, n[o + 2], -n[o + 1]] : [-n[o + 2], 0, n[o]];
  const s = Math.hypot(x, y, z) || 1;
  v[o] = x / s; v[o + 1] = y / s; v[o + 2] = z / s;
}

/** The orientation field: one arm of each vertex's cross. `fixed` says where `along` already holds the direction. */
function orient(levels, fixed, along, rand) {
  const pins = [[fixed, along]];
  for (let l = 0; l + 1 < levels.length; l++) { // the pins of coarser levels: any pinned child's
    const [f, a] = pins[l];
    const n = levels[l + 1].n;
    const [cf, ca] = [new Uint8Array(n), new Float64Array(n * 3)];
    for (let i = 0; i < levels[l].n; i++) if (f[i] && !cf[levels[l].up[i]]) { const u = levels[l].up[i]; cf[u] = 1; ca.set(a.subarray(i * 3, i * 3 + 3), u * 3); tangent(ca, u * 3, levels[l + 1].normal); }
    pins.push([cf, ca]);
  }
  let q = null;
  for (let l = levels.length - 1; l >= 0; l--) {
    const { n, normal: N, start, next, weight, up } = levels[l];
    const [f, a] = pins[l];
    const was = q;
    q = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) {
      if (f[i]) q.set(a.subarray(i * 3, i * 3 + 3), i * 3);
      else if (was) q.set(was.subarray(up[i] * 3, up[i] * 3 + 3), i * 3);
      else for (let k = 0; k < 3; k++) q[i * 3 + k] = rand() - 0.5;
      tangent(q, i * 3, N);
    }
    for (let pass = 0; pass < 12; pass++) for (let i = 0; i < n; i++) {
      if (f[i]) continue;
      const o = i * 3;
      let x = q[o], y = q[o + 1], z = q[o + 2], sum = 0;
      for (let e = start[i]; e < start[i + 1]; e++) {
        const j = next[e] * 3;
        const w = weight[e];
        // The other cross's arms against this one's: the pair that agrees best.
        const tx = N[o + 1] * z - N[o + 2] * y, ty = N[o + 2] * x - N[o] * z, tz = N[o] * y - N[o + 1] * x;
        const bx = q[j], by = q[j + 1], bz = q[j + 2];
        const cx = N[j + 1] * bz - N[j + 2] * by, cy = N[j + 2] * bx - N[j] * bz, cz = N[j] * by - N[j + 1] * bx;
        const d0 = x * bx + y * by + z * bz, d1 = x * cx + y * cy + z * cz;
        const d2 = tx * bx + ty * by + tz * bz, d3 = tx * cx + ty * cy + tz * cz;
        const m = Math.max(Math.abs(d0), Math.abs(d1), Math.abs(d2), Math.abs(d3));
        // Turned by quarter turns so that this arm is the one that matches.
        let rx, ry, rz;
        if (m === Math.abs(d0) || m === Math.abs(d3)) { const s = (m === Math.abs(d0) ? d0 : d3) < 0 ? -1 : 1; rx = bx * s; ry = by * s; rz = bz * s; } else { const s = m === Math.abs(d1) ? (d1 < 0 ? -1 : 1) : d2 < 0 ? 1 : -1; rx = cx * s; ry = cy * s; rz = cz * s; }
        x = x * sum + rx * w; y = y * sum + ry * w; z = z * sum + rz * w;
        const d = x * N[o] + y * N[o + 1] + z * N[o + 2];
        x -= N[o] * d; y -= N[o + 1] * d; z -= N[o + 2] * d;
        const s = Math.sqrt(x * x + y * y + z * z);
        if (s > 1e-12) { x /= s; y /= s; z /= s; }
        sum += w;
      }
      q[o] = x; q[o + 1] = y; q[o + 2] = z;
    }
  }
  return q;
}

// Two grids near an edge: each gives its point nearest to a place between them. The result is left in A and B (points) and
// IA, IB (how many steps along the arms).
const A = new Float64Array(3);
const B = new Float64Array(3);
const IA = new Int32Array(2);
const IB = new Int32Array(2);
function match(v, N, q, o, i, j, s) {
  const ix = i * 3, jx = j * 3;
  const n0 = N[ix], n1 = N[ix + 1], n2 = N[ix + 2], m0 = N[jx], m1 = N[jx + 1], m2 = N[jx + 2];
  const px = v[ix], py = v[ix + 1], pz = v[ix + 2], rx = v[jx], ry = v[jx + 1], rz = v[jx + 2];
  const np = n0 * px + n1 * py + n2 * pz, nr = n0 * rx + n1 * ry + n2 * rz;
  const mp = m0 * px + m1 * py + m2 * pz, mr = m0 * rx + m1 * ry + m2 * rz;
  const nm = n0 * m0 + n1 * m1 + n2 * m2;
  const den = 1 / (1 - nm * nm + 1e-4);
  const l0 = 2 * (nr - np - nm * (mp - mr)) * den, l1 = 2 * (mp - mr - nm * (nr - np)) * den;
  const cx = (px + rx) / 2 - (n0 * l0 + m0 * l1) / 4, cy = (py + ry) / 2 - (n1 * l0 + m1 * l1) / 4, cz = (pz + rz) / 2 - (n2 * l0 + m2 * l1) / 4;
  const ax = q[ix], ay = q[ix + 1], az = q[ix + 2];
  const tx = n1 * az - n2 * ay, ty = n2 * ax - n0 * az, tz = n0 * ay - n1 * ax;
  const bx = q[jx], by = q[jx + 1], bz = q[jx + 2];
  const ux = m1 * bz - m2 * by, uy = m2 * bx - m0 * bz, uz = m0 * by - m1 * bx;
  const ox = o[ix], oy = o[ix + 1], oz = o[ix + 2], wx = o[jx], wy = o[jx + 1], wz = o[jx + 2];
  const fa = Math.floor((ax * (cx - ox) + ay * (cy - oy) + az * (cz - oz)) / s), ga = Math.floor((tx * (cx - ox) + ty * (cy - oy) + tz * (cz - oz)) / s);
  const fb = Math.floor((bx * (cx - wx) + by * (cy - wy) + bz * (cz - wz)) / s), gb = Math.floor((ux * (cx - wx) + uy * (cy - wy) + uz * (cz - wz)) / s);
  let best = Infinity;
  for (let a = 0; a < 4; a++) {
    const p = (fa + (a & 1)) * s, r = (ga + (a >> 1)) * s;
    const x = ox + ax * p + tx * r, y = oy + ay * p + ty * r, z = oz + az * p + tz * r;
    for (let b = 0; b < 4; b++) {
      const g = (fb + (b & 1)) * s, h = (gb + (b >> 1)) * s;
      const X = wx + bx * g + ux * h, Y = wy + by * g + uy * h, Z = wz + bz * g + uz * h;
      const d = (x - X) ** 2 + (y - Y) ** 2 + (z - Z) ** 2;
      if (d < best) { best = d; A[0] = x; A[1] = y; A[2] = z; B[0] = X; B[1] = Y; B[2] = Z; IA[0] = fa + (a & 1); IA[1] = ga + (a >> 1); IB[0] = fb + (b & 1); IB[1] = gb + (b >> 1); }
    }
  }
}

/** The position field: for each vertex a grid point near it. `pin`: 0 free, 1 on a line along the cross, 2 fixed. */
function place(levels, orients, pin, s, rand) {
  const pins = [pin];
  for (let l = 0; l + 1 < levels.length; l++) { const c = new Uint8Array(levels[l + 1].n); for (let i = 0; i < levels[l].n; i++) c[levels[l].up[i]] = Math.max(c[levels[l].up[i]], pins[l][i]); pins.push(c); }
  // The coarser levels' places for pinned vertices are those of the pinned child.
  const spots = [levels[0].v];
  for (let l = 0; l + 1 < levels.length; l++) {
    const c = Float64Array.from(levels[l + 1].v);
    const held = new Uint8Array(levels[l + 1].n);
    for (let i = 0; i < levels[l].n; i++) if (pins[l][i] > held[levels[l].up[i]]) { const u = levels[l].up[i]; held[u] = pins[l][i]; c.set(spots[l].subarray(i * 3, i * 3 + 3), u * 3); }
    spots.push(c);
  }
  let o = null;
  for (let l = levels.length - 1; l >= 0; l--) {
    const { n, normal: N, start, next, weight, up } = levels[l];
    const v = spots[l];
    const q = orients[l];
    const hold = pins[l];
    const was = o;
    o = new Float64Array(n * 3);
    const settle = (i) => { // onto the plane or line it belongs to, and to the grid point nearest to the vertex
      const k = i * 3;
      if (hold[i] === 2) { o[k] = v[k]; o[k + 1] = v[k + 1]; o[k + 2] = v[k + 2]; return; }
      const ax = q[k], ay = q[k + 1], az = q[k + 2];
      const tx = N[k + 1] * az - N[k + 2] * ay, ty = N[k + 2] * ax - N[k] * az, tz = N[k] * ay - N[k + 1] * ax;
      const dx = v[k] - o[k], dy = v[k + 1] - o[k + 1], dz = v[k + 2] - o[k + 2];
      const along = ax * dx + ay * dy + az * dz;
      if (hold[i] === 1) { // on its line
        const r = Math.round(along / s) * s - along;
        o[k] = v[k] + ax * r; o[k + 1] = v[k + 1] + ay * r; o[k + 2] = v[k + 2] + az * r;
        return;
      }
      const a = Math.round(along / s) * s, b = Math.round((tx * dx + ty * dy + tz * dz) / s) * s;
      o[k] += ax * a + tx * b; o[k + 1] += ay * a + ty * b; o[k + 2] += az * a + tz * b;
      const d = (o[k] - v[k]) * N[k] + (o[k + 1] - v[k + 1]) * N[k + 1] + (o[k + 2] - v[k + 2]) * N[k + 2];
      o[k] -= N[k] * d; o[k + 1] -= N[k + 1] * d; o[k + 2] -= N[k + 2] * d;
    };
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) o[i * 3 + k] = was ? was[up[i] * 3 + k] : v[i * 3 + k] + (rand() - 0.5) * s;
      settle(i);
    }
    for (let pass = 0; pass < 12; pass++) for (let i = 0; i < n; i++) {
      if (hold[i] === 2) continue;
      const k = i * 3;
      let sum = 0;
      for (let e = start[i]; e < start[i + 1]; e++) {
        match(v, N, q, o, i, next[e], s);
        const w = weight[e];
        const t = sum + w;
        for (let c = 0; c < 3; c++) o[k + c] = (A[c] * sum + B[c] * w) / t;
        sum = t;
        const d = (o[k] - v[k]) * N[k] + (o[k + 1] - v[k + 1]) * N[k + 1] + (o[k + 2] - v[k + 2]) * N[k + 2];
        o[k] -= N[k] * d; o[k + 1] -= N[k + 1] * d; o[k + 2] -= N[k + 2] * d;
      }
      settle(i);
    }
  }
  return o;
}

/** The orientation of every level, from the finest: what the position solver needs on its way down. */
function spread(levels, q) {
  const out = [q];
  for (let l = 0; l + 1 < levels.length; l++) {
    const { n, up, area, normal: N } = levels[l];
    const c = new Float64Array(levels[l + 1].n * 3);
    const M = levels[l + 1].normal;
    const some = new Uint8Array(levels[l + 1].n);
    for (let i = 0; i < n; i++) {
      const [k, u] = [i * 3, up[i] * 3];
      const [x, y, z] = [out[l][k], out[l][k + 1], out[l][k + 2]];
      if (!some[up[i]]) { some[up[i]] = 1; c[u] = x * area[i]; c[u + 1] = y * area[i]; c[u + 2] = z * area[i]; continue; }
      const [tx, ty, tz] = [N[k + 1] * z - N[k + 2] * y, N[k + 2] * x - N[k] * z, N[k] * y - N[k + 1] * x];
      const [a, b] = [x * c[u] + y * c[u + 1] + z * c[u + 2], tx * c[u] + ty * c[u + 1] + tz * c[u + 2]];
      const [r, g] = Math.abs(a) >= Math.abs(b) ? [Math.sign(a) || 1, 0] : [0, Math.sign(b) || 1];
      c[u] += (x * r + tx * g) * area[i]; c[u + 1] += (y * r + ty * g) * area[i]; c[u + 2] += (z * r + tz * g) * area[i];
    }
    for (let u = 0; u < levels[l + 1].n; u++) tangent(c, u * 3, M);
    out.push(c);
  }
  return out;
}

// ─────────────── polygons

/** Polygons with edge lookups: what the pairing of triangles works on. */
class Polygons {
  constructor(p, line) {
    this.p = p;
    this.line = line;
    this.f = [];
    this.on = new Map(); // edge → its faces
  }

  key(a, b) { return a < b ? a * 67108864 + b : b * 67108864 + a; }

  add(face) {
    const f = this.f.length;
    this.f.push(face);
    for (let i = 0; i < face.length; i++) { const k = this.key(face[i], face[(i + 1) % face.length]); const l = this.on.get(k); if (l) l.push(f); else this.on.set(k, [f]); }
    return f;
  }

  drop(f) {
    const face = this.f[f];
    for (let i = 0; i < face.length; i++) { const k = this.key(face[i], face[(i + 1) % face.length]); const l = this.on.get(k); const at = l.indexOf(f); if (at >= 0) l.splice(at, 1); if (!l.length) this.on.delete(k); }
    this.f[f] = null;
  }

  across(f, i) { const face = this.f[f]; const l = this.on.get(this.key(face[i], face[(i + 1) % face.length])); return l.length === 2 ? (l[0] === f ? l[1] : l[0]) : -1; }

  /** The outline of two faces joined over the edge a–b (which the first runs from a to b). */
  join(f, g, a, b) {
    const [F, G] = [this.f[f], this.f[g]];
    const i = F.indexOf(b);
    const j = G.indexOf(a);
    const out = [];
    for (let k = 0; k < F.length; k++) out.push(F[(i + k) % F.length]); // b … a
    for (let k = 1; k < G.length - 1; k++) out.push(G[(j + k) % G.length]); // after a … before b
    return out;
  }

  /** How square a quad is: 1 for a square, below 0 when a corner turns inside out. */
  square(q) {
    const { p } = this;
    let worst = 1;
    const P = q.map((v) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]);
    const n = v3.norm(v3.cross(v3.sub(P[2], P[0]), v3.sub(P[3], P[1])));
    let [low, high] = [Infinity, 0];
    for (let k = 0; k < 4; k++) {
      const [a, b] = [v3.sub(P[(k + 1) % 4], P[k]), v3.sub(P[(k + 3) % 4], P[k])];
      const l = v3.len(a);
      low = Math.min(low, l);
      high = Math.max(high, l);
      const s = v3.dot(v3.cross(a, b), n) / (l * v3.len(b) || 1);
      worst = Math.min(worst, s);
    }
    return worst * (worst > 0 ? 0.5 + (0.5 * low) / (high || 1) : 1);
  }
}

/** Triangles into quads, the squarest pairs first. */
function pairUp(polys) {
  const pairs = [];
  for (const [key, l] of polys.on) {
    if (l.length !== 2 || polys.line.has(key)) continue;
    const [f, g] = l;
    if (polys.f[f].length !== 3 || polys.f[g].length !== 3) continue;
    const F = polys.f[f];
    const G = polys.f[g];
    const i = [0, 1, 2].find((k) => !G.includes(F[k]));
    if (i === undefined) continue;
    const quad = polys.join(f, g, F[(i + 1) % 3], F[(i + 2) % 3]);
    if (new Set(quad).size < 4) continue;
    pairs.push([polys.square(quad), f, g, quad]);
  }
  pairs.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [score, f, g, quad] of pairs) {
    if (score < 0.1 || !polys.f[f] || !polys.f[g]) continue;
    polys.drop(f);
    polys.drop(g);
    polys.add(quad);
  }
}

/** Sends each triangle left over through the quads to the nearest other one, where the two make a quad; or out over a border. */
function carry(polys, vertexAt) {
  const tri = (f) => polys.f[f]?.length === 3;
  let failed = new Set();
  for (let guard = polys.f.length; guard > 0; guard--) {
    const from = polys.f.findIndex((face, f) => face?.length === 3 && !failed.has(f));
    if (from < 0) break;
    // The shortest way, where a line that has to stay costs more: crossing one puts a vertex on it.
    const cost = new Map([[from, 0]]);
    const back = new Map();
    const buckets = [[from]];
    let goal = -1;
    let out = null;
    for (let d = 0; d < buckets.length && goal < 0 && !out; d++) for (const f of buckets[d] ?? []) {
      if (cost.get(f) !== d) continue;
      if (f !== from && tri(f)) { goal = f; break; }
      const face = polys.f[f];
      for (let i = 0; i < face.length; i++) {
        const g = polys.across(f, i);
        const key = polys.key(face[i], face[(i + 1) % face.length]);
        if (g < 0) { if (polys.on.get(key).length === 1 && d > 0 === f !== from) out ??= [f, i, d]; continue; }
        const next = d + (polys.line.has(key) ? 6 : 1);
        if (next >= (cost.get(g) ?? Infinity)) continue;
        cost.set(g, next);
        back.set(g, f);
        (buckets[next] ??= []).push(g);
      }
    }
    if (goal < 0 && !out) { failed.add(from); continue; }
    const path = [goal >= 0 ? goal : out[0]];
    while (path[0] !== from) path.unshift(back.get(path[0]));
    let at = from;
    let done = false;
    for (let step = 1; step <= path.length; step++) {
      const last = step === path.length;
      if (last && goal >= 0) { done = true; break; }
      const face = polys.f[at];
      if (last) { // at the border: a vertex on it makes the triangle a quad
        const i = face.findIndex((v, k) => polys.across(at, k) < 0);
        if (i < 0) break;
        const m = vertexAt(face[i], face[(i + 1) % 3]);
        const key = polys.key(face[i], face[(i + 1) % 3]);
        if (polys.line.delete(key)) { polys.line.set(polys.key(face[i], m), true); polys.line.set(polys.key(m, face[(i + 1) % 3]), true); }
        polys.drop(at);
        polys.add([...face.slice(0, i + 1), m, ...face.slice(i + 1)]);
        done = true;
        break;
      }
      const g = path[step];
      const i = face.findIndex((v, k) => polys.across(at, k) === g);
      if (i < 0) break;
      const [a, b] = [face[i], face[(i + 1) % face.length]];
      const key = polys.key(a, b);
      let round;
      if (polys.line.has(key)) {
        // Over a line: the triangle takes a vertex on it and is a quad; the quad beyond takes it too and gives a triangle.
        const m = vertexAt(a, b);
        polys.line.delete(key);
        polys.line.set(polys.key(a, m), true);
        polys.line.set(polys.key(m, b), true);
        const G = polys.f[g];
        const j = G.indexOf(b);
        const made = [...face.slice(0, i + 1), m, ...face.slice(i + 1)];
        round = [...G.slice(0, j + 1), m, ...G.slice(j + 1)];
        polys.drop(at);
        polys.drop(g);
        polys.add(made);
        if (round.length === 4) { polys.add(round); done = true; break; } // it was a triangle: both are quads now
      } else {
        round = polys.join(at, g, a, b);
        if (new Set(round).size < round.length) break;
        if (round.length === 4) { polys.drop(at); polys.drop(g); polys.add(round); done = true; break; }
        polys.drop(at);
        polys.drop(g);
      }
      // Five corners: a quad and a triangle, the triangle on the side the way goes on.
      const beyond = path[step + 1];
      const toward = beyond === undefined ? -1 : round.findIndex((v, k) => polys.on.get(polys.key(v, round[(k + 1) % 5]))?.includes(beyond));
      let best = null;
      for (let k = 0; k < 5; k++) {
        const t = [round[k], round[(k + 1) % 5], round[(k + 2) % 5]];
        const quad = [round[(k + 2) % 5], round[(k + 3) % 5], round[(k + 4) % 5], round[k]];
        if (polys.on.has(polys.key(t[0], t[2]))) continue;
        if (beyond !== undefined && k !== toward && (k + 1) % 5 !== toward) continue;
        if (beyond === undefined && !t.slice(0, 2).some((v, z) => !polys.on.has(polys.key(v, t[z + 1])) || polys.on.get(polys.key(v, t[z + 1])).length === 0)) continue;
        const score = polys.square(quad);
        if (!best || score > best[0]) best = [score, t, quad];
      }
      if (!best) { // nothing fits: keep the pieces as they can be, and try again from here another time
        const k = [0, 1, 2, 3, 4].find((z) => !polys.on.has(polys.key(round[z], round[(z + 2) % 5]))) ?? 0;
        const t = polys.add([round[k], round[(k + 1) % 5], round[(k + 2) % 5]]);
        polys.add([round[(k + 2) % 5], round[(k + 3) % 5], round[(k + 4) % 5], round[k]]);
        failed.add(t);
        done = true;
        break;
      }
      polys.add(best[2]);
      at = polys.add(best[1]);
    }
    if (!done) failed.add(at);
    if (failed.size > 200) failed = new Set([...failed].slice(-200));
  }
}

/** A vertex with only two quads round it goes, and they become one. */
function tidy(polys, fixed) {
  const at = new Map();
  polys.f.forEach((face, f) => face?.forEach((v) => { const l = at.get(v); if (l) l.push(f); else at.set(v, [f]); }));
  for (const [v, list] of at) {
    const faces = list.filter((f) => polys.f[f]?.includes(v));
    if (fixed(v) || faces.length !== 2 || faces.some((f) => polys.f[f].length !== 4)) continue;
    const [F, G] = faces.map((f) => polys.f[f]);
    const i = F.indexOf(v);
    const [a, b, c] = [F[(i + 1) % 4], F[(i + 2) % 4], F[(i + 3) % 4]];
    if (polys.on.get(polys.key(v, a))?.length !== 2 || polys.on.get(polys.key(v, c))?.length !== 2) continue;
    const d = G.find((x) => x !== v && x !== a && x !== c);
    if (d === undefined || d === b) continue;
    polys.drop(faces[0]);
    polys.drop(faces[1]);
    const f = polys.add([a, b, c, d]);
    for (const x of [a, b, c, d]) at.get(x)?.push(f);
  }
}

// ─────────────── the remesher

/** Why a mesh cannot be remeshed this way, or null. */
export function quadRemeshProblem(mesh) {
  if (!mesh.faces.length) return 'EMPTY';
  const way = new Map();
  for (const face of mesh.faces) for (let i = 0; i < face.length; i++) {
    const key = `${face[i]}>${face[(i + 1) % face.length]}`;
    if (way.has(key)) return 'NON_MANIFOLD';
    way.set(key, true);
  }
  for (const e of edgeMap(mesh).values()) if (e.faces.length > 2) return 'NON_MANIFOLD';
  return null;
}

const areaOf = (mesh) => mesh.faces.reduce((s, face) => s + triangulateFace(mesh, face).reduce((a, t) => { const [p, q, r] = t.map((k) => mesh.verts[face[k]]); return a + v3.len(v3.cross(v3.sub(q, p), v3.sub(r, p))) / 2; }, 0), 0);

/**
 * Rebuilds a surface as quads that follow its shape.
 * `mode`: 'FACES' (about `faces` of them), 'RATIO' (`ratio` × the present count) or 'EDGE' (edges of `edge`).
 * `preserveSharp`, `preserveBoundary`: those lines stay lines of the new mesh. `symmetry`: [x, y, z], halves that mirror exactly.
 * `attributes`: colours, vertex groups, mask and materials are taken over from the nearest place. Returns a new mesh, or null
 * when the surface is not one (see quadRemeshProblem).
 */
export function fieldQuadRemesh(mesh, { mode = 'FACES', faces = 4000, ratio = 1, edge = 0.1, preserveSharp = false, preserveBoundary = false, symmetry = [false, false, false], attributes = false, smoothNormals = false, seed = 0 } = {}) {
  if (quadRemeshProblem(mesh)) return null;
  const area = areaOf(mesh);
  if (!(area > 0)) return null;
  const wanted = mode === 'RATIO' ? Math.max(4, mesh.faces.length * ratio) : mode === 'EDGE' ? Math.max(4, area / (edge * edge)) : Math.max(4, faces);
  let half = cloneMesh(mesh);
  half.shapeKeys = [];
  let parts = 1;
  const cuts = [];
  symmetry.forEach((on, axis) => {
    if (!on) return;
    const normal = [0, 0, 0];
    normal[axis] = 1;
    const before = half.faces.length;
    bisect(half, [0, 0, 0], normal, { clear: 'INNER' });
    if (!half.faces.length) return;
    if (half.faces.length < before || half.verts.some((v) => Math.abs(v[axis]) < 1e-6)) { parts *= 2; cuts.push(axis); }
  });
  if (!half.faces.length) return null;
  let out = quadsOf(half, { wanted: wanted / parts, scaleArea: area / parts, preserveSharp, preserveBoundary, cuts, seed });
  if (!out) return null;
  for (const axis of cuts) {
    const twin = out.verts.map((v, i) => { if (v[axis] === 0) return i; const m = [...v]; m[axis] = -m[axis]; out.verts.push(m); return out.verts.length - 1; });
    out.faces = out.faces.concat(out.faces.map((f) => f.map((i) => twin[i]).reverse()));
  }
  if (cuts.length) joinPairs(out);
  if (attributes) takeOver(mesh, out);
  out.smooth = smoothNormals || Boolean(mesh.smooth);
  return out;
}

/** On a mirror plane: a vertex with only a quad and its mirror image round it goes, and the two become one. */
function joinPairs(mesh) {
  const at = mesh.verts.map(() => []);
  mesh.faces.forEach((face, f) => { for (const v of face) at[v].push(f); });
  const gone = new Set();
  at.forEach((list, v) => {
    if (list.length !== 2 || list.some((f) => gone.has(f) || mesh.faces[f].length !== 4)) return;
    const [F, G] = list.map((f) => mesh.faces[f]);
    const i = F.indexOf(v);
    const [a, b, c] = [F[(i + 1) % 4], F[(i + 2) % 4], F[(i + 3) % 4]];
    const d = G.find((x) => x !== v && x !== a && x !== c);
    if (!G.includes(a) || !G.includes(c) || d === undefined || d === b) return;
    mesh.faces[list[0]] = [a, b, c, d];
    gone.add(list[0]).add(list[1]);
    mesh.faces[list[1]] = null;
  });
  if (!gone.size) return;
  mesh.faces = mesh.faces.filter(Boolean);
  compact(mesh);
}

function quadsOf(mesh, { wanted, scaleArea, preserveSharp, preserveBoundary, cuts, seed }) {
  let s = Math.sqrt(scaleArea / wanted);
  let best = null;
  // The count follows from the size of the grid, but not exactly: try once or twice more with what came out.
  for (let pass = 0; pass < 3; pass++) {
    const out = once(mesh, s, { preserveSharp, preserveBoundary, cuts, seed });
    if (!out) return best;
    const off = out.faces.length / wanted;
    if (!best || Math.abs(Math.log(off)) < Math.abs(Math.log(best.faces.length / wanted))) best = out;
    if (Math.abs(off - 1) < 0.08) break;
    s *= Math.sqrt(Math.min(4, Math.max(0.25, off)));
  }
  return best;
}

function once(mesh, s, { preserveSharp, preserveBoundary, cuts, seed }) {
  const rand = random(seed);
  const m = new Tris();
  // ── The surface, fine enough for the grid
  const used = new Map();
  const vert = (i) => { let v = used.get(i); if (v === undefined) { v = m.vertex(...mesh.verts[i]); used.set(i, v); } return v; };
  for (const face of mesh.faces) for (const t of triangulateFace(mesh, face)) m.triangle(vert(face[t[0]]), vert(face[t[1]]), vert(face[t[2]]));
  const normalOf = (t) => { const [a, b, c] = [0, 1, 2].map((k) => { const v = m.t[t * 3 + k] * 3; return [m.p[v], m.p[v + 1], m.p[v + 2]]; }); return v3.cross(v3.sub(b, a), v3.sub(c, a)); };
  const tree = new SurfaceTree(Float64Array.from(m.p), Int32Array.from(m.t));
  const flat = [];
  const onCut = (v) => cuts.some((k) => Math.abs(m.p[v * 3 + k]) < 1e-6);
  for (const [a, b] of m.edges()) {
    const sides = m.sides(a, b);
    const border = sides.length === 1;
    let sharp = false;
    if (!border && preserveSharp) sharp = v3.dot(v3.norm(normalOf(sides[0])), v3.norm(normalOf(sides[1]))) < SHARP;
    if (border || sharp) { m.line.set(m.key(a, b), true); flat.push([a, b, border && !preserveBoundary && !(onCut(a) && onCut(b))]); }
  }
  if (preserveSharp) for (const key of Object.keys(mesh.marks?.sharp ?? {})) { const [a, b] = key.split('_').map((i) => used.get(Number(i))); if (a !== undefined && b !== undefined && m.sides(a, b).length && !m.line.has(m.key(a, b))) { m.line.set(m.key(a, b), true); flat.push([a, b, false]); } }
  // The lines as they are now: what their vertices slide along later.
  const loose = new Set(flat.filter((l) => l[2]).map(([a, b]) => m.key(a, b)));
  const rails = flat.map(([a, b]) => [m.p[a * 3], m.p[a * 3 + 1], m.p[a * 3 + 2], m.p[b * 3], m.p[b * 3 + 1], m.p[b * 3 + 2]]);
  const railTree = rails.length ? new SurfaceTree(Float64Array.from(rails.flat()), Int32Array.from(rails.flatMap((_, i) => [i * 2, i * 2 + 1, i * 2 + 1]))) : null;
  const most = s * 0.55;
  relax(m);
  for (let round = 0; round < 40; round++) {
    const long = m.edges().map(([a, b]) => [m.length(a, b), a, b]).filter((e) => e[0] > most).sort((p, q) => q[0] - p[0] || p[1] - q[1]);
    if (!long.length) break;
    const busy = new Set();
    for (const [, a, b] of long) {
      const round2 = m.sides(a, b).flatMap((t) => [m.t[t * 3], m.t[t * 3 + 1], m.t[t * 3 + 2]]);
      if (round2.some((v) => busy.has(v))) continue;
      round2.forEach((v) => busy.add(v));
      const key = m.key(a, b);
      const c = m.split(a, b);
      if (loose.delete(key)) { loose.add(m.key(a, c)); loose.add(m.key(c, b)); }
    }
    if (m.alive.length > 4e6) return null;
    relax(m);
  }
  // Much finer than the grid only costs time.
  const fine = m.edges().map(([a, b]) => [m.length(a, b), a, b]).filter((e) => e[0] < s * 0.12).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const lineCount = (v) => { let n = 0; for (const w of m.around(v)) if (m.line.has(m.key(v, w))) n++; return n; };
  for (const [, a, b] of fine) {
    if (!m.alive[a] || !m.alive[b]) continue;
    const [x, y] = lineCount(a) ? [a, b] : [b, a];
    if (lineCount(y) || m.length(a, b) > s * 0.2 || !m.canCollapse(x, y) || folds(m, x, y)) continue;
    m.collapse(x, y);
  }
  relax(m);

  // ── What each vertex is: free, on a line, or a corner
  const ids = [];
  for (let v = 0; v < m.alive.length; v++) if (m.alive[v] && m.at[v].length) ids.push(v);
  const count = ids.length;
  const normals = new Float64Array(count * 3);
  const area = new Float64Array(count);
  const along = new Float64Array(count * 3);
  const fixed = new Uint8Array(count); // direction given
  const kind = new Uint8Array(m.alive.length); // 0 free, 1 line, 2 corner
  ids.forEach((v, i) => {
    let n = [0, 0, 0];
    for (const t of m.at[v]) {
      // By angle, so that a corner of a box looks outward evenly.
      const k = m.t[t * 3] === v ? 0 : m.t[t * 3 + 1] === v ? 1 : 2;
      const [P, Q, R] = [0, 1, 2].map((c) => { const w = m.t[t * 3 + ((k + c) % 3)] * 3; return [m.p[w], m.p[w + 1], m.p[w + 2]]; });
      const [d, e] = [v3.sub(Q, P), v3.sub(R, P)];
      const c = v3.cross(d, e);
      const l = v3.len(c);
      area[i] += l / 6;
      n = v3.add(n, v3.mul(v3.norm(c), Math.atan2(l, v3.dot(d, e))));
    }
    n = v3.norm(n);
    normals.set(v3.len(n) ? n : [0, 0, 1], i * 3);
    area[i] = Math.max(area[i], 1e-12);
    const ends = [...m.around(v)].filter((w) => m.line.has(m.key(v, w)));
    if (!ends.length) return;
    kind[v] = 1;
    const dirs = ends.map((w) => v3.norm([m.p[w * 3] - m.p[v * 3], m.p[w * 3 + 1] - m.p[v * 3 + 1], m.p[w * 3 + 2] - m.p[v * 3 + 2]]));
    const free = ends.every((w) => loose.has(m.key(v, w)));
    if (ends.length !== 2 || (!free && v3.dot(dirs[0], dirs[1]) > -0.766)) { kind[v] = 2; } // more than 40° of a turn
    if (free) return;
    const d = ends.length === 2 && kind[v] === 1 ? v3.sub(dirs[1], dirs[0]) : dirs[0];
    if (v3.len(d) < 1e-6) return;
    along.set(d, i * 3);
    tangent(along, i * 3, normals);
    fixed[i] = 1;
  });

  // ── Fields
  const levels = pyramid(m, ids, area, normals);
  const q = orient(levels, fixed, along, rand);
  const pin = Uint8Array.from(ids, (v, i) => (kind[v] === 2 ? 2 : fixed[i] ? 1 : 0));
  const o = place(levels, spread(levels, q), pin, s, rand);

  // ── One vertex for each grid point
  const index = new Int32Array(m.alive.length).fill(-1);
  ids.forEach((v, i) => { index[v] = i; });
  const steps = (i, j) => { // how far apart the grid points of two neighbours are, in steps
    match(levels[0].v, normals, q, o, i, j, s);
    const [x, y] = [i * 3, j * 3];
    const N = normals;
    const t = [N[y + 1] * q[y + 2] - N[y + 2] * q[y + 1], N[y + 2] * q[y] - N[y] * q[y + 2], N[y] * q[y + 1] - N[y + 1] * q[y]];
    const u = [N[x + 1] * q[x + 2] - N[x + 2] * q[x + 1], N[x + 2] * q[x] - N[x] * q[x + 2], N[x] * q[x + 1] - N[x + 1] * q[x]];
    const g = [q[y] * IB[0] + t[0] * IB[1], q[y + 1] * IB[0] + t[1] * IB[1], q[y + 2] * IB[0] + t[2] * IB[1]];
    const a = q[x] * g[0] + q[x + 1] * g[1] + q[x + 2] * g[2];
    const b = u[0] * g[0] + u[1] * g[1] + u[2] * g[2];
    return Math.hypot(IA[0] - Math.round(a), IA[1] - Math.round(b));
  };
  const spot = new Float64Array(m.alive.length * 3);
  const mass = new Float64Array(m.alive.length);
  ids.forEach((v, i) => { spot.set(o.subarray(i * 3, i * 3 + 3), v * 3); mass[v] = kind[v] ? 1e3 : 1; });
  const gapOf = (a, b) => Math.hypot(spot[a * 3] - spot[b * 3], spot[a * 3 + 1] - spot[b * 3 + 1], spot[a * 3 + 2] - spot[b * 3 + 2]);
  const draw = (a, b) => { // a keeps the higher place
    const [x, y] = kind[a] >= kind[b] ? [a, b] : [b, a];
    if (kind[y] === 2 || (kind[y] === 1 && !m.line.has(m.key(x, y)))) return false;
    if (!m.canCollapse(x, y)) return false;
    if (kind[x] !== 2) { const w = mass[x] + mass[y]; for (let k = 0; k < 3; k++) spot[x * 3 + k] = (spot[x * 3 + k] * mass[x] + spot[y * 3 + k] * mass[y]) / w; mass[x] = w; }
    m.collapse(x, y);
    return true;
  };
  const same = new Set();
  for (const [a, b] of m.edges()) if (steps(index[a], index[b]) < 0.5) same.add(a * 67108864 + b);
  for (let round = 0; round < 30; round++) {
    let changed = 0;
    const list = [...same].map((key) => [Math.floor(key / 67108864), key % 67108864]).filter(([a, b]) => m.alive[a] && m.alive[b]).map(([a, b]) => [gapOf(a, b), a, b]).sort((p, r) => p[0] - r[0] || p[1] - r[1] || p[2] - r[2]);
    same.clear();
    for (const [, a, b] of list) if (m.alive[a] && m.alive[b]) { if (m.sides(a, b).length && draw(a, b)) changed++; else same.add(a * 67108864 + b); }
    // Edges the drawing together has made short.
    for (const [a, b] of m.edges()) if (gapOf(a, b) < s * (round < 4 ? 0.25 : 0.5)) same.add(a * 67108864 + b);
    if (!changed && round > 4) break;
  }
  // Still long ones would leave holes in the grid.
  for (let round = 0; round < 4; round++) {
    const long = m.edges().map(([a, b]) => [gapOf(a, b), a, b]).filter((e) => e[0] > s * 1.75).sort((p, r) => r[0] - p[0] || p[1] - r[1]);
    if (!long.length) break;
    for (const [, a, b] of long) {
      if (!m.sides(a, b).length) continue;
      const on = m.line.has(m.key(a, b));
      const c = m.split(a, b);
      kind[c] = on ? 1 : 0;
      for (let k = 0; k < 3; k++) spot[c * 3 + k] = (spot[a * 3 + k] + spot[b * 3 + k]) / 2;
    }
  }
  m.p = Array.from({ length: m.alive.length * 3 }, (_, i) => spot[i] ?? 0);
  relax(m);

  // ── Quads
  const polys = new Polygons(m.p, m.line);
  for (let t = 0; t < m.t.length; t += 3) if (m.t[t] >= 0) polys.add([m.t[t], m.t[t + 1], m.t[t + 2]]);
  const kinds = Array.from({ length: m.alive.length }, (_, v) => kind[v] ?? 0);
  pairUp(polys);
  carry(polys, (a, b) => { const v = m.p.length / 3; for (let k = 0; k < 3; k++) m.p.push((m.p[a * 3 + k] + m.p[b * 3 + k]) / 2); kinds[v] = 1; return v; });
  for (let i = 0; i < 3; i++) tidy(polys, (v) => kinds[v] > 0);
  settle(polys, kinds, tree, railTree, s);

  const out = createMesh();
  const number = new Map();
  for (const face of polys.f) {
    if (!face) continue;
    out.faces.push(face.map((v) => { let i = number.get(v); if (i === undefined) { i = out.verts.length; number.set(v, i); out.verts.push([m.p[v * 3], m.p[v * 3 + 1], m.p[v * 3 + 2]]); } return i; }));
  }
  // What lies on a mirror plane lies on it exactly, so that the halves meet.
  if (cuts.length) {
    const rim = new Set();
    for (const e of edgeMap(out).values()) if (e.faces.length === 1) { rim.add(e.a); rim.add(e.b); }
    for (const i of rim) for (const k of cuts) if (Math.abs(out.verts[i][k]) < s * 1e-3) out.verts[i][k] = 0;
  }
  return out;
}

/** Whether drawing y into x would turn a triangle over. */
function folds(m, x, y) {
  const P = (v) => [m.p[v * 3], m.p[v * 3 + 1], m.p[v * 3 + 2]];
  for (const t of m.at[y]) {
    if (m.has(t, x)) continue;
    const old = [0, 1, 2].map((k) => m.t[t * 3 + k]);
    const n = (c) => v3.norm(v3.cross(v3.sub(c[1], c[0]), v3.sub(c[2], c[0])));
    if (v3.dot(n(old.map(P)), n(old.map((v) => P(v === y ? x : v)))) < 0.7) return true;
  }
  return false;
}

/** Evens the quads out: each vertex toward its faces' middle, back onto the surface; those on lines along their line. */
function settle(polys, kinds, tree, rails, s) {
  const { p } = polys;
  const near = new Map();
  const rail = new Map();
  for (const face of polys.f) face?.forEach((v, i) => {
    const l = near.get(v);
    if (l) l.push(face); else near.set(v, [face]);
    const w = face[(i + 1) % face.length];
    if (polys.line.has(polys.key(v, w))) for (const [a, b] of [[v, w], [w, v]]) { const r = rail.get(a); if (!r) rail.set(a, new Set([b])); else r.add(b); }
  });
  const onto = (v, t) => { if (t.nearest(p[v * 3], p[v * 3 + 1], p[v * 3 + 2])) for (let k = 0; k < 3; k++) p[v * 3 + k] = t.point[k]; };
  for (const v of near.keys()) if (kinds[v] === 0) onto(v, tree); else if (kinds[v] === 1 && rails) onto(v, rails);
  for (let round = 0; round < 10; round++) {
    const next = new Map();
    for (const [v, faces] of near) {
      if (kinds[v] === 2) continue;
      const c = [0, 0, 0];
      let w = 0;
      if (kinds[v] === 1) { const r = rail.get(v); if (r?.size !== 2) continue; for (const u of r) { for (let k = 0; k < 3; k++) c[k] += p[u * 3 + k]; w++; } } else {
        for (const face of faces) {
          const m = [0, 0, 0];
          for (const u of face) for (let k = 0; k < 3; k++) m[k] += p[u * 3 + k] / face.length;
          const size = v3.len(v3.cross(v3.sub([p[face[2] * 3], p[face[2] * 3 + 1], p[face[2] * 3 + 2]], [p[face[0] * 3], p[face[0] * 3 + 1], p[face[0] * 3 + 2]]), v3.sub([p[face[face.length - 1] * 3], p[face[face.length - 1] * 3 + 1], p[face[face.length - 1] * 3 + 2]], [p[face[1] * 3], p[face[1] * 3 + 1], p[face[1] * 3 + 2]]))) + s * s * 0.05;
          for (let k = 0; k < 3; k++) c[k] += m[k] * size;
          w += size;
        }
      }
      next.set(v, [0, 1, 2].map((k) => p[v * 3 + k] * 0.5 + (c[k] / w) * 0.5));
    }
    for (const [v, c] of next) { for (let k = 0; k < 3; k++) p[v * 3 + k] = c[k]; onto(v, kinds[v] === 1 && rails ? rails : tree); }
  }
}

/** Colours, vertex groups, the mask and materials from the nearest place of the old surface. */
function takeOver(mesh, out) {
  const tris = [];
  const of = [];
  mesh.faces.forEach((face, f) => { for (const t of triangulateFace(mesh, face)) { tris.push(face[t[0]], face[t[1]], face[t[2]]); of.push(f); } });
  const tree = new SurfaceTree(Float64Array.from(mesh.verts.flat()), Int32Array.from(tris));
  if (mesh.colors) out.colors = [];
  if (mesh.mask) out.mask = [];
  out.vgroups = (mesh.vgroups ?? []).map((g) => ({ ...g, w: {} }));
  out.verts.forEach((v, i) => {
    tree.nearest(v[0], v[1], v[2]);
    const t = tree.triangle * 3;
    const blend = (get) => [0, 1, 2].reduce((sum, k) => sum + get(tris[t + k]) * tree.weights[k], 0);
    if (mesh.colors) out.colors.push([0, 1, 2].map((k) => blend((j) => mesh.colors[j]?.[k] ?? 1)));
    if (mesh.mask) out.mask[i] = blend((j) => mesh.mask[j] ?? 0);
    (mesh.vgroups ?? []).forEach((g, n) => { const w = blend((j) => g.w[j] ?? 0); if (w > 1e-4) out.vgroups[n].w[i] = w; });
  });
  if (mesh.faceMat) out.faceMat = out.faces.map((face) => { const c = face.reduce((m, i) => v3.add(m, v3.mul(out.verts[i], 1 / face.length)), [0, 0, 0]); tree.nearest(...c); return mesh.faceMat[of[tree.triangle]] ?? 0; });
}
