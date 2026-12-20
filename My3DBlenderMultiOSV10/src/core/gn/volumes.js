// Grids of a volume as nodes see them: numbers at whole places of an index space, and a matrix from there to the object.
// A grid keeps one block { min, n, wide, data, mask } of its cells, x fastest; everywhere else it has its background.
import { Matrix4 } from 'three';
import { activeBox, denseGrid, gridAccessor } from '../vdb.js';
import { surfaceNet } from '../surfacenet.js';
import { fromAppMesh, positions } from './geometry.js';
import { cornerTris } from './spatial.js';
import { det3, len, matDir, matInv, matMul, matPoint } from './types.js';

export const GRID_TYPES = { VALUE: 'FLOAT', INT: 'INT', BOOLEAN: 'BOOLEAN', VECTOR: 'VECTOR_FLOAT' };
const FROM_FILE = { float: 'VALUE', double: 'VALUE', int32: 'INT', int64: 'INT', bool: 'BOOLEAN', mask: 'BOOLEAN', vec3s: 'VECTOR', vec3d: 'VECTOR', vec3i: 'VECTOR' };
const TO_FILE = { VALUE: 'float', INT: 'int32', BOOLEAN: 'bool', VECTOR: 'vec3s' };
const MOST = 48e6; // cells in one block

export class Grid {
  constructor(gridType, matrix, background, block, cls = 'fog volume') { this.gridType = gridType; this.type = GRID_TYPES[gridType]; this.matrix = matrix; this.background = background; this._block = block; this.cls = cls; }
  get block() { if (typeof this._block === 'function') this._block = this._block(); return this._block; }
  moved(m) { return new Grid(this.gridType, matMul(m, this.matrix), this.background, this._block && this.vdb ? () => this.block : this._block, this.cls); }
  /** The k-th number at whole index places. */
  get reader() {
    if (this._reader) return this._reader;
    const b = this.block; const back = [this.background].flat();
    if (!b) return (this._reader = (i, j, l, q = 0) => back[q]);
    const { min: [x0, y0, z0], n: [nx, ny, nz], wide, data } = b;
    return (this._reader = (i, j, l, q = 0) => { const [x, y, z] = [i - x0, j - y0, l - z0]; return x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz ? back[q] : data[(x + nx * (y + ny * z)) * wide + q]; });
  }
  /** Lowest and highest active cell, both ends in; null when there is none. */
  get active() {
    if (this._active !== undefined) return this._active;
    const b = this.block; const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
    if (b) for (let z = 0, c = 0; z < b.n[2]; z++) for (let y = 0; y < b.n[1]; y++) for (let x = 0; x < b.n[0]; x++, c++) if (b.mask[c]) { if (x < lo[0]) lo[0] = x; if (y < lo[1]) lo[1] = y; if (z < lo[2]) lo[2] = z; if (x > hi[0]) hi[0] = x; if (y > hi[1]) hi[1] = y; if (z > hi[2]) hi[2] = z; }
    return (this._active = lo[0] > hi[0] ? null : { min: lo.map((v, k) => v + b.min[k]), max: hi.map((v, k) => v + b.min[k]) });
  }
  /** The eight corners of what is there, in the object's space. */
  corners() { const a = this.active; return a ? [0, 1, 2, 3, 4, 5, 6, 7].map((c) => matPoint(this.matrix, [0, 1, 2].map((k) => ((c >> k) & 1 ? a.max[k] + 1 : a.min[k])))) : []; }
  /** The grid as files and the rest of the program have them. */
  toFile(name) {
    if (this.vdb) return this.vdb.name === name ? this.vdb : { ...this.vdb, name };
    const b = this.block ?? { min: [0, 0, 0], n: [0, 0, 0], data: new Float32Array(0) };
    return denseGrid({ name, type: TO_FILE[this.gridType], data: b.data, n: b.n, origin: b.min, matrix: new Matrix4().fromArray(Array.from(this.matrix)), background: this.background, class: this.cls });
  }
}

/** A grid out of a file. Its cells are laid out when somebody asks for them. */
export function gridOfFile(g) {
  const gridType = FROM_FILE[g.type] ?? 'VALUE'; const { wide } = g.kind;
  const block = () => {
    const box = activeBox(g); if (!box) return null;
    const { min } = box; const n = box.max.map((x, k) => x - min[k] + 1); const cells = n[0] * n[1] * n[2];
    if (cells > MOST) throw new Error('The grid has too many cells for this node');
    const data = new (gridType === 'INT' ? Int32Array : gridType === 'BOOLEAN' ? Uint8Array : Float32Array)(cells * wide); const mask = new Uint8Array(cells);
    const at = gridAccessor(g);
    for (let z = 0, c = 0; z < n[2]; z++) for (let y = 0; y < n[1]; y++) for (let x = 0; x < n[0]; x++) for (let q = 0; q < wide; q++, c++) data[c] = at(x + min[0], y + min[1], z + min[2], q);
    const on = (x, y, z) => { mask[x - min[0] + n[0] * (y - min[1] + n[1] * (z - min[2]))] = 1; };
    for (const { origin: [x, y, z], mask: m } of g.leaves) for (let i = 0; i < 512; i++) if ((m[i >> 3] >> (i & 7)) & 1) on(x + (i >> 6), y + ((i >> 3) & 7), z + (i & 7));
    for (const t of g.tiles) if (t.active) for (let k = 0; k < t.size; k++) for (let j = 0; j < t.size; j++) for (let i = 0; i < t.size; i++) on(t.origin[0] + i, t.origin[1] + j, t.origin[2] + k);
    return { min, n, wide, data, mask };
  };
  const back = Array.from(g.background); const out = new Grid(gridType, g.transform.matrix.elements.slice(), wide === 1 ? back[0] : back, block, g.class);
  out.vdb = g;
  return out;
}

/** A block to fill; null when it has no cell. */
export function blockFor(min, max, wide = 1, Make = Float32Array, fill = 0) {
  const n = max.map((x, k) => x - min[k] + 1); if (n.some((x) => !(x > 0))) return null;
  const cells = n[0] * n[1] * n[2];
  if (cells > MOST) throw new Error('The voxel size is too small: there would be too many voxels');
  const data = new Make(cells * wide); if (fill) data.fill(fill);
  return { min, n, wide, data, mask: new Uint8Array(cells) };
}
/** Index space to object space for cubes of size `s`, moved back by `shift` of one. */
export const voxelMatrix = (s, shift = 0) => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, -s * shift, -s * shift, -s * shift, 1];
/** Places in index space. */
export const scaled = (p, s, shift) => Float64Array.from(p, (x) => Math.fround(x) * (1 / Math.fround(s)) + shift);

// ─────────────── meshes as distances
/** How far a place is from a triangle, squared. `t` holds nine numbers for each triangle, from `o` on. */
function farFrom(t, o, x, y, z) {
  const [ax, ay, az] = [t[o], t[o + 1], t[o + 2]]; const ux = t[o + 3] - ax; const uy = t[o + 4] - ay; const uz = t[o + 5] - az; const vx = t[o + 6] - ax; const vy = t[o + 7] - ay; const vz = t[o + 8] - az;
  const px = x - ax; const py = y - ay; const pz = z - az; let i = 0; let j = 0;
  const d1 = ux * px + uy * py + uz * pz; const d2 = vx * px + vy * py + vz * pz;
  if (d1 > 0 || d2 > 0) {
    const uu = ux * ux + uy * uy + uz * uz; const uv = ux * vx + uy * vy + uz * vz; const vv = vx * vx + vy * vy + vz * vz;
    const [d3, d4, d5, d6] = [d1 - uu, d2 - uv, d1 - uv, d2 - vv];
    const va = d3 * d6 - d5 * d4; const vb = d5 * d2 - d1 * d6; const vc = d1 * d4 - d3 * d2;
    if (d3 >= 0 && d4 <= d3) i = 1;
    else if (d6 >= 0 && d5 <= d6) j = 1;
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) i = d1 / (d1 - d3);
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) j = d2 / (d2 - d6);
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { j = (d4 - d3) / (d4 - d3 + (d5 - d6)); i = 1 - j; } else { const s = 1 / (va + vb + vc); i = vb * s; j = vc * s; }
  }
  const qx = px - ux * i - vx * j; const qy = py - uy * i - vy * j; const qz = pz - uz * i - vz * j; return qx * qx + qy * qy + qz * qz;
}
/** The same for a piece of surface: one triangle, or the two of a four-sided face. */
const farOff = (t, piece, per, x, y, z) => { const d = farFrom(t, piece * per * 9, x, y, z); return per === 1 ? d : Math.min(d, farFrom(t, (piece * 2 + 1) * 9, x, y, z)); };
/** The 26 cells round one, those that share a side first. */
const ROUND = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
for (let z = -1; z < 2; z++) for (let y = -1; y < 2; y++) for (let x = -1; x < 2; x++) if (Math.abs(x) + Math.abs(y) + Math.abs(z) > 1) ROUND.push([x, y, z]);
const NEAR = 0.75; // a triangle goes through a cell when it comes this near to its middle, squared
/** Which cells the surface does not let through: what can be reached from a corner of the block is outside. */
function outsideOf({ n: size, data }, tri) {
  const [nx, ny] = size; const step = [1, nx, nx * ny];
  const wall = new Uint8Array(data.length); // bit k: the surface lies between this cell and the next along axis k
  for (let o = 0; o < tri.length; o += 9) {
    const [A, B, D] = [tri.subarray(o, o + 3), tri.subarray(o + 3, o + 6), tri.subarray(o + 6, o + 9)];
    for (let k = 0; k < 3; k++) {
      const [u, v] = [(k + 1) % 3, (k + 2) % 3];
      const area = (B[u] - A[u]) * (D[v] - A[v]) - (B[v] - A[v]) * (D[u] - A[u]); if (Math.abs(area) < 1e-12) continue;
      const span = (a) => [Math.max(0, Math.ceil(Math.min(A[a], B[a], D[a]) - 1e-6)), Math.min(size[a] - 1, Math.floor(Math.max(A[a], B[a], D[a]) + 1e-6))];
      const [[i0, i1], [j0, j1]] = [span(u), span(v)];
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const wb = ((i - A[u]) * (D[v] - A[v]) - (j - A[v]) * (D[u] - A[u])) / area; const wd = ((B[u] - A[u]) * (j - A[v]) - (B[v] - A[v]) * (i - A[u])) / area;
        if (wb < -1e-7 || wd < -1e-7 || wb + wd > 1 + 1e-7) continue;
        const h = A[k] + (B[k] - A[k]) * wb + (D[k] - A[k]) * wd; const cell = Math.floor(h + 1e-9); if (cell < 0 || cell >= size[k]) continue;
        const c = i * step[u] + j * step[v]; wall[c + cell * step[k]] |= 1 << k;
        // A surface right through a cell's place closes it off on both sides.
        if (Math.abs(h - cell) < 1e-6 && cell > 0) wall[c + (cell - 1) * step[k]] |= 1 << k;
      }
    }
  }
  const outside = new Uint8Array(data.length); const queue = new Int32Array(data.length); let [head, tail] = [0, 1]; outside[0] = 1;
  const reach = (c) => { if (!outside[c]) { outside[c] = 1; queue[tail++] = c; } };
  while (head < tail) {
    const c = queue[head++]; const at = [c % nx, Math.floor(c / nx) % ny, Math.floor(c / step[2])];
    for (let k = 0; k < 3; k++) {
      if (at[k] + 1 < size[k] && !((wall[c] >> k) & 1)) reach(c + step[k]);
      if (at[k] > 0 && !((wall[c - step[k]] >> k) & 1)) reach(c - step[k]);
    }
  }
  return outside;
}
/** The cells each piece of the surface goes through and those round them: the distance to the nearest piece, and which one (−1 where there is none). */
function besideSurface({ n: [nx, ny, nz], data }, tri, per) {
  const near = new Float32Array(data.length).fill(Infinity); const who = new Int32Array(data.length).fill(-1); const seen = new Int32Array(data.length).fill(-1); const todo = [];
  for (let t = 0; t * 9 < tri.length; t++) {
    const o = t * 9;
    const look = (x, y, z) => {
      if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) return; const c = x + nx * (y + ny * z); if (seen[c] === t) return; seen[c] = t;
      const d = Math.fround(farFrom(tri, o, x, y, z)); if (d < near[c]) { near[c] = d; who[c] = Math.floor(t / per); } if (d <= NEAR) todo.push(x, y, z);
    };
    const [x0, y0, z0] = [Math.floor(tri[o]), Math.floor(tri[o + 1]), Math.floor(tri[o + 2])];
    look(x0, y0, z0); for (const [a, b, c] of ROUND) look(x0 + a, y0 + b, z0 + c);
    while (todo.length) { const z = todo.pop(); const y = todo.pop(); const x = todo.pop(); for (const [a, b, c] of ROUND) look(x + a, y + b, z + c); }
  }
  for (let c = 0; c < near.length; c++) if (who[c] >= 0) near[c] = Math.sqrt(near[c]);
  return { near, who };
}
/** Cells inside that only a triangle's start cell reached hold the distance to that triangle, not to the nearest: without a cell at the surface beside them they go, and the spreading finds them again. */
function pruned({ n: [nx, ny, nz] }, near, who, outside) {
  const gone = []; const at = Math.sqrt(NEAR);
  for (let z = 0, c = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, c++) {
    if (who[c] < 0 || outside[c] || near[c] <= at) continue;
    if (!ROUND.some(([i, j, k]) => x + i >= 0 && y + j >= 0 && z + k >= 0 && x + i < nx && y + j < ny && z + k < nz && near[c + i + nx * (j + ny * k)] <= at)) gone.push(c);
  }
  for (const c of gone) { who[c] = -1; near[c] = Infinity; }
}
/**
 * Carries the distances outwards. A new cell only asks the triangles of the cells within five steps, in blocks of eight, and a cell goes on to its
 * neighbours only while a whole voxel of the band is left: how the reference does it, seen in which cells at the rim stay empty.
 */
function spread({ n: [nx, ny, nz], min, data }, tri, per, near, who, outside, out, inn) {
  const step = ROUND.map(([x, y, z]) => x + nx * (y + ny * z)); const layer = nx * ny; const flag = new Int32Array(data.length); let turn = 0;
  const inside = (x, y, z) => x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz;
  let edge = []; for (let c = 0; c < data.length; c++) if (who[c] >= 0) { const x = c % nx; const z = Math.floor(c / layer); const y = Math.floor((c - z * layer) / nx); for (let i = 0; i < 6; i++) { const e = c + step[i]; if (inside(x + ROUND[i][0], y + ROUND[i][1], z + ROUND[i][2]) && who[e] < 0 && !flag[e]) { flag[e] = 1; edge.push(e); } } }
  const [bx, by, bz] = [0, 1, 2].map((k) => ((min[k] % 8) + 8) % 8); const [mx, my] = [((nx + bx) >> 3) + 1, ((ny + by) >> 3) + 1];
  const took = []; // what this round found: cell, triangle, distance
  while (edge.length) {
    const leaves = new Map(); took.length = 0; const next = []; turn += 2;
    for (const c of edge) { const z = Math.floor(c / layer); const y = Math.floor((c - z * layer) / nx); const k = ((c % nx + bx) >> 3) + mx * (((y + by) >> 3) + my * ((z + bz) >> 3)); const l = leaves.get(k); if (l) l.push(c); else leaves.set(k, [c]); }
    const push = (e) => { if (who[e] < 0 && flag[e] < turn) { flag[e] = turn; next.push(e); } };
    for (const cells of leaves.values()) {
      const lo = [nx, ny, nz]; const hi = [-1, -1, -1]; const org = [0, 0, 0];
      for (const c of cells) { const z = Math.floor(c / layer); const p = [c % nx, Math.floor((c - z * layer) / nx), z]; for (let k = 0; k < 3; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; } }
      org[0] = ((lo[0] + bx) & ~7) - bx; org[1] = ((lo[1] + by) & ~7) - by; org[2] = ((lo[2] + bz) & ~7) - bz;
      const known = [];
      for (let z = Math.max(0, lo[2] - 1); z <= Math.min(nz - 1, hi[2] + 1); z++) for (let y = Math.max(0, lo[1] - 1); y <= Math.min(ny - 1, hi[1] + 1); y++) for (let x = Math.max(0, lo[0] - 1), c = x + nx * y + layer * z; x <= Math.min(nx - 1, hi[0] + 1); x++, c++) if (who[c] >= 0) known.push(who[c] * 4096 + (x - org[0] + 1) + 16 * ((y - org[1] + 1) + 16 * (z - org[2] + 1)));
      known.sort((a, b) => a - b); const n = known.length; const id = new Int32Array(n); const at = new Int8Array(n * 3);
      for (let i = 0; i < n; i++) { const w = known[i] % 4096; id[i] = Math.floor(known[i] / 4096); at[i * 3] = (w & 15) - 1; at[i * 3 + 1] = ((w >> 4) & 15) - 1; at[i * 3 + 2] = (w >> 8) - 1; }
      const done = new Set(); const more = [];
      // True where the cell may go on to its neighbours.
      const found = (c, x, y, z, most) => {
        const [u, v, w] = [x - org[0], y - org[1], z - org[2]]; let last = -1; let best = Infinity; let from = -1;
        for (let i = 0; i < n; i++) { if (id[i] === last || Math.abs(at[i * 3] - u) + Math.abs(at[i * 3 + 1] - v) + Math.abs(at[i * 3 + 2] - w) > most) continue; last = id[i]; const d = farOff(tri, last, per, x, y, z); if (d < best) { best = d; from = last; } }
        if (from < 0) return false; const d = Math.sqrt(best); const band = outside[c] ? out : inn; if (!(d < band)) return false;
        took.push(c, from, d); done.add(c); return d < band - 1;
      };
      for (const c of cells) {
        const z = Math.floor(c / layer); const y = Math.floor((c - z * layer) / nx); const x = c % nx; if (!found(c, x, y, z, 5)) continue;
        for (let i = 0; i < 26; i++) { const [a, b, d] = ROUND[i]; if (!inside(x + a, y + b, z + d)) continue; const [u, v, w] = [x + a - org[0], y + b - org[1], z + d - org[2]]; if (u >= 0 && v >= 0 && w >= 0 && u < 8 && v < 8 && w < 8) more.push(c + step[i]); else if (i < 6) push(c + step[i]); }
      }
      const asked = new Set(); for (const c of more) if (who[c] < 0 && !done.has(c) && !asked.has(c)) { asked.add(c); const z = Math.floor(c / layer); const y = Math.floor((c - z * layer) / nx); const x = c % nx; if (found(c, x, y, z, 6)) for (let i = 0; i < 6; i++) if (inside(x + ROUND[i][0], y + ROUND[i][1], z + ROUND[i][2])) push(c + step[i]); }
    }
    for (let i = 0; i < took.length; i += 3) { who[took[i]] = took[i + 1]; near[took[i]] = took[i + 2]; }
    edge = next.filter((c) => who[c] < 0);
  }
}
/** Evens the slope of the distances out, once, where that brings the surface nearer: `data` is signed, `on` the cells that count. */
function evened(data, on, [nx, ny]) {
  const DOWN = 0.8; const a = data.slice(); for (let c = 0; c < a.length; c++) if (on[c]) a[c] -= DOWN;
  for (let c = 0; c < a.length; c++) {
    if (!on[c]) continue; const f = a[c]; let slope = 0;
    for (const s of [1, nx, nx * ny]) { const up = a[c + s] - f; const dn = f - a[c - s]; const p = f > 0 ? Math.max(dn, 0) : Math.min(dn, 0); const q = f > 0 ? Math.min(up, 0) : Math.max(up, 0); slope += Math.max(p * p, q * q); }
    const g = f - f / Math.sqrt(f * f + slope) * (Math.sqrt(slope) - 1); if (g < f) data[c] = g + DOWN;
  }
}
/**
 * Distances from a mesh in voxels, negative inside, over its box and `out` voxels round it. Active are the cells less than `out` away outside and `inn`
 * inside; the others hold out or −inn. `points` are in index space. What can be reached from afar without passing the surface is outside.
 * With `quads` every face has four corners and counts as one piece, cut from its second corner to its fourth.
 */
export function distanceBlock(mesh, points, out, inn, quads = false) {
  const per = quads ? 2 : 1; const tris = quads ? Int32Array.from({ length: mesh.topo.nf * 6 }, (_, i) => Math.floor(i / 6) * 4 + [1, 2, 3, 1, 3, 0][i % 6]) : cornerTris(mesh).tris; const cv = mesh.topo.cornerVert; if (!tris.length) return null;
  const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
  for (const c of cv) for (let k = 0; k < 3; k++) { const x = points[c * 3 + k]; if (x < lo[k]) lo[k] = x; if (x > hi[k]) hi[k] = x; }
  const b = blockFor(lo.map((x) => Math.floor(x - out) - 1), hi.map((x) => Math.ceil(x + out) + 1), 1, Float32Array, 0); const { min, data, mask } = b;
  const tri = new Float64Array(tris.length * 3); for (let i = 0; i < tris.length; i++) for (let k = 0; k < 3; k++) tri[i * 3 + k] = points[cv[tris[i]] * 3 + k] - min[k];
  const outside = outsideOf(b, tri); const { near, who } = besideSurface(b, tri, per);
  pruned(b, near, who, outside);
  if (out > 2 || inn > 2) spread(b, tri, per, near, who, outside, out, inn);
  for (let c = 0; c < data.length; c++) { const on = who[c] >= 0; mask[c] = on ? 1 : 0; const d = on ? near[c] : outside[c] ? out : inn; data[c] = outside[c] ? d : -d; }
  evened(data, mask, b.n);
  for (let c = 0; c < data.length; c++) { const most = outside[c] ? out : inn; if (!mask[c] || Math.abs(data[c]) >= most) { mask[c] = 0; data[c] = outside[c] ? most : -most; } }
  return b;
}
/** A block of distances turned into fog: what is inside, full at `depth` from the surface, or at the deepest place where that is less. */
export function fogOf(block, depth, density) {
  const { data, mask } = block; let deepest = 0; for (let c = 0; c < data.length; c++) if (data[c] < deepest) deepest = data[c];
  const full = Math.min(depth, -deepest) || 1;
  for (let c = 0; c < data.length; c++) { data[c] = data[c] < 0 ? Math.min(1, -data[c] / full) * density : 0; mask[c] = data[c] ? 1 : 0; }
  return block;
}

/** Balls as distances in voxels, all in index space. */
export function ballsBlock(p, radius, band, fill) {
  const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity]; const used = [];
  for (let i = 0; i < radius.length; i++) { if (!(radius[i] > 0)) continue; used.push(i); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[i * 3 + k] - radius[i] - band); hi[k] = Math.max(hi[k], p[i * 3 + k] + radius[i] + band); } }
  if (!used.length) return null;
  const b = blockFor(lo.map((x) => Math.floor(x)), hi.map((x) => Math.ceil(x)), 1, Float32Array, fill); const { min, n: [nx, ny], data, mask } = b;
  for (const i of used) {
    const at = [0, 1, 2].map((k) => p[i * 3 + k] - min[k]); const reach = radius[i] + band;
    for (let z = Math.ceil(at[2] - reach); z <= at[2] + reach; z++) for (let y = Math.ceil(at[1] - reach); y <= at[1] + reach; y++) for (let x = Math.ceil(at[0] - reach); x <= at[0] + reach; x++) {
      const d = Math.hypot(x - at[0], y - at[1], z - at[2]) - radius[i]; if (d >= band) continue;
      const c = x + nx * (y + ny * z); if (d < data[c]) data[c] = Math.max(d, -band);
      mask[c] = data[c] > -band ? 1 : 0;
    }
  }
  return b;
}

// ─────────────── reading between cells
const quadratic = (a, b, c, t) => ((0.5 * (a + c) - b) * t + 0.5 * (c - a)) * t + b;
export const SAMPLERS = {
  NEAREST: (at, [x, y, z], q) => at(Math.floor(x + 0.5), Math.floor(y + 0.5), Math.floor(z + 0.5), q),
  TRILINEAR(at, [x, y, z], q) {
    const [i, j, l] = [Math.floor(x), Math.floor(y), Math.floor(z)]; const [u, v, w] = [x - i, y - j, z - l]; let s = 0;
    for (let c = 0; c < 8; c++) { const k = (c & 1 ? u : 1 - u) * (c & 2 ? v : 1 - v) * (c & 4 ? w : 1 - w); if (k) s += k * at(i + (c & 1), j + ((c >> 1) & 1), l + (c >> 2), q); }
    return s;
  },
  TRIQUADRATIC(at, [x, y, z], q) {
    const [i, j, l] = [Math.floor(x), Math.floor(y), Math.floor(z)]; const [u, v, w] = [x - i, y - j, z - l];
    const line = (f, t) => quadratic(f(-1), f(0), f(1), t);
    return line((a) => line((b) => line((c) => at(i + a, j + b, l + c, q), w), v), u);
  },
};
/** A grid's numbers on another lattice. */
export function resampled(grid, matrix, how = 'TRILINEAR') {
  const a = grid.active; if (!a) return new Grid(grid.gridType, matrix, grid.background, null, grid.cls);
  const toNew = matMul(matInv(matrix), grid.matrix); const toOld = matInv(toNew); const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
  for (let c = 0; c < 8; c++) { const q = matPoint(toNew, [0, 1, 2].map((k) => ((c >> k) & 1 ? a.max[k] + 1 : a.min[k] - 1))); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); } }
  const { wide, data } = grid.block; const b = blockFor(lo.map((x) => Math.floor(x + 1e-6)), hi.map((x) => Math.ceil(x - 1e-6)), wide, data.constructor);
  const read = SAMPLERS[how]; const at = grid.reader; const back = [grid.background].flat();
  for (let z = 0, c = 0, e = 0; z < b.n[2]; z++) for (let y = 0; y < b.n[1]; y++) for (let x = 0; x < b.n[0]; x++, e++) { const p = matPoint(toOld, [x + b.min[0], y + b.min[1], z + b.min[2]]); for (let q = 0; q < wide; q++, c++) { b.data[c] = read(at, p, q); if (Math.abs(b.data[c] - back[q]) > 1e-12) b.mask[e] = 1; } }
  return new Grid(grid.gridType, matrix, grid.background, b, grid.cls);
}

/** The surface where a grid crosses a threshold, with a vertex in each cell it goes through. A voxel's value stands in its middle. */
export function gridSurface(grid, threshold, adaptivity) {
  const b = grid.block; if (!b) return null;
  const sign = grid.cls === 'level set' ? -1 : 1;
  const [nx, ny, nz] = b.n.map((x) => x + 2);
  const inside = new Float32Array(nx * ny * nz).fill(sign * (grid.background - threshold));
  for (let z = 0, c = 0; z < b.n[2]; z++) for (let y = 0; y < b.n[1]; y++) for (let x = 0; x < b.n[0]; x++, c++) inside[x + 1 + nx * (y + 1 + ny * (z + 1))] = sign * (b.data[c] - threshold);
  // Fog as thick as the threshold belongs to the body; a distance of just the threshold does not.
  if (sign > 0) for (let c = 0; c < inside.length; c++) if (inside[c] === 0) inside[c] = 1e-30;
  const net = surfaceNet(inside, [nx, ny, nz], { adaptivity: Math.min(1, Math.max(0, adaptivity)), origin: b.min.map((x) => x - 1) });
  if (!net.faces.length) return null;
  const verts = net.verts.map((v) => matPoint(grid.matrix, [0, 1, 2].map((k) => v[k] + b.min[k] - 0.5)));
  return fromAppMesh({ verts, faces: det3(grid.matrix) < 0 ? net.faces.map((f) => [...f].reverse()) : net.faces, loose: [], smooth: true }, [null]);
}
/** A grid of distances on another one's lattice, measured anew from its surface. */
export function rebuilt(grid, like) {
  const mesh = gridSurface(grid, 0, 0); const size = len(like.matrix.slice(0, 3)); const band = like.background / size;
  const back = matInv(like.matrix); const p = mesh && positions(mesh); const points = p && new Float64Array(p.length); if (!p) return new Grid('VALUE', like.matrix, like.background, null, 'level set');
  // Between the two lattices the corners of the voxels are kept, not their middles.
  const half = matDir(grid.matrix, [0.5, 0.5, 0.5]);
  for (let i = 0; i < p.length; i += 3) points.set(matPoint(back, [p[i] - half[0], p[i + 1] - half[1], p[i + 2] - half[2]]), i);
  const b = distanceBlock(mesh, points, band, band, true); for (let c = 0; c < b.data.length; c++) b.data[c] *= size;
  return new Grid('VALUE', like.matrix, like.background, b, 'level set');
}
