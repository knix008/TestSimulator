// Remeshing and implicit surfaces: voxel remesh (from a signed distance grid), the Skin surface around edges, the Ocean
// surface (a Phillips spectrum through an inverse FFT), Multiresolution levels, and dynamic topology for sculpting.
import { boundingBox, cloneMesh, closestOnTriangle, createMesh, edgeKey, edgeMap, triangulateIndices, v3 } from './mesh.js';
import { polygonizeField } from './metaball.js';
import { LiveMesh } from './sculptmesh.js';

// ─────────────── voxel remesh

/** A signed distance grid (negative inside): the sign by winding along Z, the distance near the surface only (or not at all). */
export function signedDistanceGrid(mesh, voxel, band = 2, distances = true) {
  const box = boundingBox(mesh.verts);
  const pad = voxel * (band + 1);
  // The small shift keeps columns off the mesh's own edges, where a crossing could count twice or not at all.
  const min = box.min.map((x, k) => x - pad - voxel * [0.01371, 0.01733, 0.00917][k]);
  const n = [0, 1, 2].map((k) => Math.max(2, Math.ceil((box.max[k] + pad - min[k]) / voxel) + 1));
  const [nx, ny, nz] = n;
  const at = (i, j, k) => i + j * nx + k * nx * ny;
  const sign = new Int8Array(nx * ny * nz).fill(1);
  const dist = new Float32Array(nx * ny * nz).fill(voxel * (band + 2));
  const tris = triangulateIndices(mesh).map((t) => t.map((i) => mesh.verts[i]));

  const crossings = new Map();
  for (const [a, b, c] of tris) {
    const lo = [Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1])];
    const hi = [Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1])];
    const denom = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(denom) < 1e-14) continue;
    const i0 = Math.max(0, Math.ceil((lo[0] - min[0]) / voxel));
    const i1 = Math.min(nx - 1, Math.floor((hi[0] - min[0]) / voxel));
    const j0 = Math.max(0, Math.ceil((lo[1] - min[1]) / voxel));
    const j1 = Math.min(ny - 1, Math.floor((hi[1] - min[1]) / voxel));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const [x, y] = [min[0] + i * voxel, min[1] + j * voxel];
      const l0 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / denom;
      const l1 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / denom;
      const l2 = 1 - l0 - l1;
      if (l0 < 0 || l1 < 0 || l2 < 0) continue;
      const z = a[2] * l0 + b[2] * l1 + c[2] * l2;
      const key = i + j * nx;
      if (!crossings.has(key)) crossings.set(key, []);
      crossings.get(key).push([z, denom > 0 ? 1 : -1]);
    }
  }
  for (const [key, list] of crossings) {
    // Winding, not parity: where two shells overlap the inside stays inside, so overlapping parts melt into one.
    list.sort((p, q) => p[0] - q[0]);
    const i = key % nx;
    const j = (key - i) / nx;
    let winding = 0;
    for (let s = 0; s + 1 < list.length; s++) {
      winding += list[s][1];
      if (winding === 0) continue;
      const k0 = Math.max(0, Math.ceil((list[s][0] - min[2]) / voxel));
      const k1 = Math.min(nz - 1, Math.floor((list[s + 1][0] - min[2]) / voxel));
      for (let k = k0; k <= k1; k++) sign[at(i, j, k)] = -1;
    }
  }
  if (distances) for (const [a, b, c] of tris) {
    const lo = [0, 1, 2].map((q) => Math.max(0, Math.floor((Math.min(a[q], b[q], c[q]) - min[q]) / voxel) - band));
    const hi = [0, 1, 2].map((q) => Math.min(n[q] - 1, Math.ceil((Math.max(a[q], b[q], c[q]) - min[q]) / voxel) + band));
    for (let k = lo[2]; k <= hi[2]; k++) for (let j = lo[1]; j <= hi[1]; j++) for (let i = lo[0]; i <= hi[0]; i++) {
      const p = [min[0] + i * voxel, min[1] + j * voxel, min[2] + k * voxel];
      const d = v3.dist(p, closestOnTriangle(p, a, b, c));
      const id = at(i, j, k);
      if (d < dist[id]) dist[id] = d;
    }
  }
  return { min, n, voxel, value: (i, j, k) => dist[at(i, j, k)] * sign[at(i, j, k)] };
}

/** Rebuilds a closed mesh as an even surface with cells of `voxel`. Grids are capped, so a huge object gets larger voxels. */
export function voxelRemesh(mesh, { voxel = 0.1, smooth = true, maxCells = 200 } = {}) {
  if (!mesh.faces.length) return cloneMesh(mesh);
  const box = boundingBox(mesh.verts);
  const longest = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) || 1;
  const size = Math.max(voxel, longest / maxCells);
  const grid = signedDistanceGrid(mesh, size);
  const { min, n } = grid;
  const field = (x, y, z) => -grid.value(Math.round((x - min[0]) / size), Math.round((y - min[1]) / size), Math.round((z - min[2]) / size));
  const out = polygonizeField(field, min, [0, 1, 2].map((k) => min[k] + (n[k] - 1) * size), size, 0);
  out.smooth = smooth;
  return out;
}

// Which of a cell's twelve edges belong together, for each of the 256 ways its corners can be inside: the surface may pass a cell in
// several sheets, and each gets a vertex of its own, or thin places would be pinched together.
export const CUBE_EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
const CUBE_FACES = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]];
const edgeBetween = (a, b) => CUBE_EDGES.findIndex(([p, q]) => (p === a && q === b) || (p === b && q === a));
export const SHEETS = Array.from({ length: 256 }, (_, config) => {
  const inside = (c) => (config >> c) & 1;
  const of = CUBE_EDGES.map(([a, b], e) => (inside(a) !== inside(b) ? e : -1));
  const join = (a, b) => { const [p, q] = [of[a], of[b]]; for (let e = 0; e < 12; e++) if (of[e] === q) of[e] = p; };
  for (const face of CUBE_FACES) {
    const cut = [0, 1, 2, 3].filter((k) => inside(face[k]) !== inside(face[(k + 1) % 4])).map((k) => edgeBetween(face[k], face[(k + 1) % 4]));
    if (cut.length === 2) join(cut[0], cut[1]);
    // Two corners across from each other: each is cut off by itself, the same seen from the cell on the other side.
    else if (cut.length === 4) for (let k = 0; k < 4; k++) if (inside(face[k])) join(edgeBetween(face[(k + 3) % 4], face[k]), edgeBetween(face[k], face[(k + 1) % 4]));
  }
  const ids = [...new Set(of.filter((e) => e >= 0))];
  return { count: ids.length, of: of.map((e) => (e < 0 ? -1 : ids.indexOf(e))) };
});

/** Where the surface crosses the grid's lines, and which way it faces there: edge (axis and lower end) → [how far along, normal]. */
export function crossingsOf(mesh, { min, n }, size) {
  const found = new Map();
  const total = n[0] * n[1] * n[2];
  const stride = [1, n[0], n[0] * n[1]];
  for (const t of triangulateIndices(mesh)) {
    const p = t.map((i) => mesh.verts[i].map((x, k) => (x - min[k]) / size));
    const normal = v3.norm(v3.cross(v3.sub(p[1], p[0]), v3.sub(p[2], p[0])));
    for (let axis = 0; axis < 3; axis++) {
      const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
      const [a, b, c] = p;
      const den = (b[u] - a[u]) * (c[v] - a[v]) - (b[v] - a[v]) * (c[u] - a[u]);
      if (Math.abs(den) < 1e-14) continue;
      const [u0, u1] = [Math.max(0, Math.ceil(Math.min(a[u], b[u], c[u]) - 1e-9)), Math.min(n[u] - 1, Math.floor(Math.max(a[u], b[u], c[u]) + 1e-9))];
      const [w0, w1] = [Math.max(0, Math.ceil(Math.min(a[v], b[v], c[v]) - 1e-9)), Math.min(n[v] - 1, Math.floor(Math.max(a[v], b[v], c[v]) + 1e-9))];
      for (let j = w0; j <= w1; j++) for (let i = u0; i <= u1; i++) {
        const l1 = ((i - a[u]) * (c[v] - a[v]) - (j - a[v]) * (c[u] - a[u])) / den;
        const l2 = ((b[u] - a[u]) * (j - a[v]) - (b[v] - a[v]) * (i - a[u])) / den;
        if (l1 < -1e-9 || l2 < -1e-9 || l1 + l2 > 1 + 1e-9) continue;
        const x = a[axis] + (b[axis] - a[axis]) * l1 + (c[axis] - a[axis]) * l2;
        const k = Math.floor(x);
        if (k < 0 || k + 1 >= n[axis]) continue;
        const key = axis * total + k * stride[axis] + i * stride[u] + j * stride[v];
        const list = found.get(key);
        if (list) list.push([x - k, normal]); else found.set(key, [[x - k, normal]]);
      }
    }
  }
  return found;
}

/**
 * The point that lies best on all the planes (points with normals): least squares about the middle of the points. Directions the
 * planes say little about (a flat place, or along an edge) stay at the middle; `sharpness` sets how little that is.
 */
function onPlanes(points, normals, sharpness) {
  const mid = v3.mul(points.reduce((s, p) => v3.add(s, p), [0, 0, 0]), 1 / points.length);
  if (!(sharpness > 0)) return mid;
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const b = [0, 0, 0];
  points.forEach((p, i) => {
    const n = normals[i];
    const d = v3.dot(n, v3.sub(p, mid));
    for (let r = 0; r < 3; r++) { b[r] += n[r] * d; for (let c = 0; c < 3; c++) A[r][c] += n[r] * n[c]; }
  });
  const { values, vectors } = symmetricEigen(A);
  const least = Math.max(...values) * Math.min(0.9, 0.02 / sharpness);
  const solve = (count) => {
    const out = [...mid];
    for (let k = 0; k < count; k++) { if (values[k] <= least) break; const s = v3.dot(vectors[k], b) / values[k]; for (let r = 0; r < 3; r++) out[r] += vectors[k][r] * s; }
    return out;
  };
  // Far outside of the cell the planes are nearly parallel and their common point means nothing: one direction less, then.
  for (let count = 3; count > 0; count--) { const p = solve(count); if (p.every((x) => x > -0.5 && x < 1.5)) return p; }
  return mid;
}

/** Eigenvalues (largest first) and vectors of a symmetric 3 × 3 matrix, by Jacobi rotations. */
export function symmetricEigen(input) {
  const a = input.map((r) => [...r]);
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 24; sweep++) {
    if (Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]) < 1e-15) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-18) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = (theta < 0 ? -1 : 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      for (let k = 0; k < 3; k++) { const [x, y] = [a[k][p], a[k][q]]; a[k][p] = c * x - s * y; a[k][q] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const [x, y] = [a[p][k], a[q][k]]; a[p][k] = c * x - s * y; a[q][k] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const [x, y] = [v[k][p], v[k][q]]; v[k][p] = c * x - s * y; v[k][q] = s * x + c * y; }
    }
  }
  const order = [0, 1, 2].sort((x, y) => a[y][y] - a[x][x]);
  return { values: order.map((i) => a[i][i]), vectors: order.map((i) => [v[0][i], v[1][i], v[2][i]]) };
}

/**
 * The same grid, as quads. BLOCKS is the grid's own faces between inside and outside cells. The others put a vertex in each cell the surface passes
 * through and a quad across each crossed grid edge: SMOOTH at the mean of where it crosses the cell's edges; SHARP (dual contouring) where the
 * surface's own planes at those crossings meet, which puts corners and edges exactly where they were. Closed input gives closed, all-quad output.
 */
export function quadRemesh(mesh, { voxel = 0.1, mode = 'SMOOTH', sharpness = 1, maxCells = 200 } = {}) {
  if (!mesh.faces.length) return cloneMesh(mesh);
  const box = boundingBox(mesh.verts);
  const longest = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) || 1;
  const size = Math.max(voxel, longest / maxCells);
  const sharp = mode === 'SHARP';
  const grid = signedDistanceGrid(mesh, size, 2, mode === 'SMOOTH');
  const { min, n, value } = grid;
  const out = createMesh();
  const pointAt = (i, j, k) => [min[0] + i * size, min[1] + j * size, min[2] + k * size];
  const inside = (i, j, k) => value(i, j, k) < 0;
  if (mode === 'BLOCKS') {
    // A cell here is a grid point, reaching half a voxel each way.
    const corners = new Map();
    const corner = (i, j, k) => {
      const key = `${i},${j},${k}`;
      if (!corners.has(key)) { corners.set(key, out.verts.length); out.verts.push(pointAt(i - 0.5, j - 0.5, k - 0.5)); }
      return corners.get(key);
    };
    const open = (i, j, k) => i < 0 || j < 0 || k < 0 || i >= n[0] || j >= n[1] || k >= n[2] || !inside(i, j, k);
    for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
      if (!inside(i, j, k)) continue;
      if (open(i + 1, j, k)) out.faces.push([corner(i + 1, j, k), corner(i + 1, j + 1, k), corner(i + 1, j + 1, k + 1), corner(i + 1, j, k + 1)]);
      if (open(i - 1, j, k)) out.faces.push([corner(i, j, k), corner(i, j, k + 1), corner(i, j + 1, k + 1), corner(i, j + 1, k)]);
      if (open(i, j + 1, k)) out.faces.push([corner(i, j + 1, k), corner(i, j + 1, k + 1), corner(i + 1, j + 1, k + 1), corner(i + 1, j + 1, k)]);
      if (open(i, j - 1, k)) out.faces.push([corner(i, j, k), corner(i + 1, j, k), corner(i + 1, j, k + 1), corner(i, j, k + 1)]);
      if (open(i, j, k + 1)) out.faces.push([corner(i, j, k + 1), corner(i + 1, j, k + 1), corner(i + 1, j + 1, k + 1), corner(i, j + 1, k + 1)]);
      if (open(i, j, k - 1)) out.faces.push([corner(i, j, k), corner(i, j + 1, k), corner(i + 1, j + 1, k), corner(i + 1, j, k)]);
    }
    return out;
  }
  // A cell is the cube between eight grid points.
  const total = n[0] * n[1] * n[2];
  const stride = [1, n[0], n[0] * n[1]];
  const at = (i, j, k) => i + j * stride[1] + k * stride[2];
  const solid = new Uint8Array(total);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) if (inside(i, j, k)) solid[at(i, j, k)] = 1;
  const first = new Int32Array(total).fill(-1); // a cell's first vertex
  const sheet = new Uint8Array(total); // how its corners lie
  const crossings = sharp ? crossingsOf(mesh, grid, size) : null;
  const corner = (c) => [c & 1, (c >> 1) & 1, (c >> 2) & 1];
  for (let k = 0; k + 1 < n[2]; k++) for (let j = 0; j + 1 < n[1]; j++) for (let i = 0; i + 1 < n[0]; i++) {
    const id = at(i, j, k);
    let config = 0;
    for (let c = 0; c < 8; c++) if (solid[id + (c & 1) + ((c >> 1) & 1) * stride[1] + (c >> 2) * stride[2]]) config |= 1 << c;
    if (config === 0 || config === 255) continue;
    const { count, of } = SHEETS[config];
    const points = Array.from({ length: count }, () => []);
    const normals = Array.from({ length: count }, () => []);
    for (let e = 0; e < 12; e++) {
      if (of[e] < 0) continue;
      const [a, b] = CUBE_EDGES[e].map(corner);
      const axis = e >> 2;
      const p = [...a];
      if (sharp) {
        const list = crossings.get(axis * total + at(i + a[0], j + a[1], k + a[2]));
        const out = solid[at(i + a[0], j + a[1], k + a[2])] ? 1 : -1; // the way the surface has to face here
        const hit = list?.find((h) => h[1][axis] * out > 0) ?? list?.[0];
        p[axis] = hit ? hit[0] : 0.5;
        if (hit) { points[of[e]].push(p); normals[of[e]].push(hit[1]); } else points[of[e]].unshift(p);
      } else {
        const [x, y] = [value(i + a[0], j + a[1], k + a[2]), value(i + b[0], j + b[1], k + b[2])];
        p[axis] = x / (x - y);
        points[of[e]].push(p);
      }
    }
    first[id] = out.verts.length;
    sheet[id] = config;
    for (let c = 0; c < count; c++) {
      const known = normals[c].length;
      const p = known ? onPlanes(points[c].slice(points[c].length - known), normals[c], sharpness) : v3.mul(points[c].reduce((s, q) => v3.add(s, q), [0, 0, 0]), 1 / points[c].length);
      out.verts.push(pointAt(i + p[0], j + p[1], k + p[2]));
    }
  }
  const vertexAt = (id, axis, side) => first[id] + SHEETS[sheet[id]].of[axis * 4 + side];
  for (let axis = 0; axis < 3; axis++) {
    // The four cells round a grid edge, and which of their edges it is to each: bit one for the first other axis, bit two for the next.
    const [u, v] = [[1, 2], [0, 2], [0, 1]][axis].map((x) => stride[x]);
    for (let id = 0; id + stride[axis] < total; id++) {
      const here = solid[id];
      if (here === solid[id + stride[axis]] || first[id] < 0) continue;
      const round = [vertexAt(id - u - v, axis, 3), vertexAt(id - v, axis, 2), vertexAt(id, axis, 0), vertexAt(id - u, axis, 1)];
      out.faces.push((axis === 1 ? !here : here) ? round : round.reverse());
    }
  }
  out.smooth = mode === 'SMOOTH';
  return out;
}

// ─────────────── skin

const segmentDistance = (p, a, b) => {
  const ab = v3.sub(b, a);
  const t = Math.max(0, Math.min(1, v3.dot(v3.sub(p, a), ab) / (v3.dot(ab, ab) || 1)));
  return { d: v3.dist(p, v3.add(a, v3.mul(ab, t))), t };
};

/**
 * A surface around the edges of a mesh, like skin around a skeleton: capsules whose radius goes from one vertex's value to
 * the next (`mesh.skin[i]`, or `radius`; of two radii the mean), joined with a smooth blend. Returns a closed mesh.
 */
export function skinMesh(mesh, { radius = 0.25, resolution = 0.08, blend = 0.1 } = {}) {
  const edges = [...edgeMap(mesh).values()];
  if (!edges.length) return createMesh();
  const rad = (i) => { const r = mesh.skin?.[i] ?? radius; return Array.isArray(r) ? (r[0] + r[1]) / 2 : r; };
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const e of edges) for (const i of [e.a, e.b]) for (let k = 0; k < 3; k++) {
    min[k] = Math.min(min[k], mesh.verts[i][k] - rad(i) - blend - resolution);
    max[k] = Math.max(max[k], mesh.verts[i][k] + rad(i) + blend + resolution);
  }
  const field = (x, y, z) => {
    const p = [x, y, z];
    // A polynomial smooth maximum, so that branches flow into each other.
    let best = -Infinity;
    for (const e of edges) {
      const { d, t } = segmentDistance(p, mesh.verts[e.a], mesh.verts[e.b]);
      const value = rad(e.a) + (rad(e.b) - rad(e.a)) * t - d;
      const h = blend > 0 ? Math.max(0, Math.min(1, 0.5 + (value - best) / (2 * blend))) : value > best ? 1 : 0;
      best = best === -Infinity ? value : best + (value - best) * h + blend * h * (1 - h);
    }
    return best;
  };
  const out = polygonizeField(field, min, max, resolution, 0);
  out.smooth = true;
  return out;
}

export { skinHull } from './skin.js';

// ─────────────── ocean

/** In-place radix-2 FFT of one row; `inverse` without the 1/n, as the spectrum already has its scale. */
function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / len;
    const [wr, wi] = [Math.cos(angle), Math.sin(angle)];
    for (let i = 0; i < n; i += len) {
      let [cr, ci] = [1, 0];
      for (let k = 0; k < len / 2; k++) {
        const [a, b] = [i + k, i + k + len / 2];
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
}

function fft2(re, im, n) {
  const [rr, ri] = [new Float64Array(n), new Float64Array(n)];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) { rr[x] = re[y * n + x]; ri[x] = im[y * n + x]; }
    fft(rr, ri, true);
    for (let x = 0; x < n; x++) { re[y * n + x] = rr[x]; im[y * n + x] = ri[x]; }
  }
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) { rr[y] = re[y * n + x]; ri[y] = im[y * n + x]; }
    fft(rr, ri, true);
    for (let y = 0; y < n; y++) { re[y * n + x] = rr[y]; im[y * n + x] = ri[y]; }
  }
}

/** A seeded Gaussian generator, so that the same settings give the same sea. */
function gaussian(seed) {
  let s = seed >>> 0 || 1;
  const random = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(Math.max(1e-9, random()))) * Math.cos(2 * Math.PI * random());
}

/**
 * The heights and horizontal displacements of a square ocean tile at a time (Tessendorf's method). The tile repeats, so
 * `size` tiles fit edge to edge. Returns { n, height, dx, dy } with n × n values.
 */
/**
 * Blender's four spectra as frequency spectra S(ω) of a wind of speed U: Pierson–Moskowitz for a sea fully grown, JONSWAP for one
 * still growing over a fetch (its peak sharpened by γ), and TMA, JONSWAP in water of a finite depth (Kitaigorodskii's factor).
 */
export function oceanSpectrum(kind, omega, { windSpeed = 12, fetch = 120, sharpenPeak = 3.3, depth = 200 } = {}) {
  const g = 9.81;
  if (omega <= 0) return 0;
  if (kind === 'PIERSON_MOSKOWITZ') {
    const peak = (0.877 * g) / windSpeed;
    return ((0.0081 * g * g) / omega ** 5) * Math.exp(-1.25 * (peak / omega) ** 4);
  }
  // JONSWAP: the fetch in kilometres, as Blender gives it.
  const F = Math.max(1, fetch * 1000);
  const peak = 22 * ((g * g) / (windSpeed * F)) ** (1 / 3);
  const alpha = 0.076 * ((windSpeed * windSpeed) / (F * g)) ** 0.22;
  const sigma = omega <= peak ? 0.07 : 0.09;
  const r = Math.exp(-((omega - peak) ** 2) / (2 * sigma * sigma * peak * peak));
  let s = ((alpha * g * g) / omega ** 5) * Math.exp(-1.25 * (peak / omega) ** 4) * sharpenPeak ** r;
  if (kind === 'TEXEL_MARSEN_ARSLOE') {
    const wh = omega * Math.sqrt(depth / g);
    s *= wh <= 1 ? 0.5 * wh * wh : wh < 2 ? 1 - 0.5 * (2 - wh) ** 2 : 1;
  }
  return s;
}

export function oceanField({ resolution = 64, size = 50, waveScale = 1, windSpeed = 12, windAngle = 0, choppiness = 1, depthLimit = 200, seed = 1, time = 0, spectrum = 'PHILLIPS', fetch = 120, sharpenPeak = 3.3, depth = null, jacobian = false } = {}) {
  const water = depth ?? depthLimit;
  const n = 2 ** Math.round(Math.log2(Math.max(4, resolution)));
  const g = 9.81;
  const L = (windSpeed * windSpeed) / g;
  const wind = [Math.cos((windAngle * Math.PI) / 180), Math.sin((windAngle * Math.PI) / 180)];
  const random = gaussian(seed);
  const [h0r, h0i] = [new Float64Array(n * n), new Float64Array(n * n)];
  const kx = (i) => ((i <= n / 2 ? i : i - n) * 2 * Math.PI) / size;
  const phillips = (x, y) => {
    const k2 = x * x + y * y;
    if (k2 < 1e-10) return 0;
    const k = Math.sqrt(k2);
    const align = (x * wind[0] + y * wind[1]) / k;
    const small = L / 1000;
    return (Math.exp(-1 / (k2 * L * L)) / (k2 * k2)) * align * align * Math.exp(-k2 * small * small);
  };
  // Normalized by the spectrum's own integral, so the height does not depend on the tile: the significant wave height comes to
  // 0.21 v²/g, the usual figure for a fully developed sea.
  const dk = (2 * Math.PI) / size;
  const amplitude = 0.000877 * dk * dk * waveScale;
  // The other spectra by their own energy: S(ω) turned into wavenumbers (dω/dk = g / 2ω in deep water) and spread about the wind
  // as cos², so that the variance of the heights is the spectrum's.
  const modeOf = (x, y) => {
    if (spectrum === 'PHILLIPS') return Math.sqrt((amplitude * phillips(x, y)) / 2);
    const k = Math.hypot(x, y);
    if (k < 1e-10) return 0;
    const omega = Math.sqrt(g * k * Math.tanh(k * water));
    const s1 = oceanSpectrum(spectrum, omega, { windSpeed, fetch, sharpenPeak, depth: water }) * (g / (2 * omega));
    const align = (x * wind[0] + y * wind[1]) / k;
    const s2 = (s1 / k) * ((align * align) / Math.PI);
    return Math.sqrt((s2 * dk * dk * waveScale) / 4);
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const p = modeOf(kx(i), kx(j));
    h0r[j * n + i] = random() * p;
    h0i[j * n + i] = random() * p;
  }
  const [hr, hi, xr, xi, yr, yi] = Array.from({ length: 6 }, () => new Float64Array(n * n));
  // The Jacobian's terms, from the spectrum as Blender takes them: ∂Dx/∂x ↔ kx²/|k|·h, ∂Dx/∂y ↔ kx·ky/|k|·h, ∂Dy/∂y ↔ ky²/|k|·h.
  const J = jacobian ? Array.from({ length: 6 }, () => new Float64Array(n * n)) : null;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const [x, y] = [kx(i), kx(j)];
    const k = Math.hypot(x, y);
    // Deep water, slowed by a finite depth.
    const w = Math.sqrt(g * k * Math.tanh(k * water)) * time;
    const [c, s] = [Math.cos(w), Math.sin(w)];
    const m = ((n - j) % n) * n + ((n - i) % n);
    const [ar, ai] = [h0r[j * n + i], h0i[j * n + i]];
    const [br, bi] = [h0r[m], -h0i[m]];
    const re = ar * c - ai * s + br * c + bi * s;
    const im = ar * s + ai * c - br * s + bi * c;
    const id = j * n + i;
    hr[id] = re;
    hi[id] = im;
    if (k > 1e-8) {
      // Horizontal movement: −i·k/|k|·h.
      xr[id] = (x / k) * im;
      xi[id] = -(x / k) * re;
      yr[id] = (y / k) * im;
      yi[id] = -(y / k) * re;
      if (J) {
        for (const [q, w2] of [[0, (x * x) / k], [2, (x * y) / k], [4, (y * y) / k]]) { J[q][id] = w2 * re; J[q + 1][id] = w2 * im; }
      }
    }
  }
  fft2(hr, hi, n);
  fft2(xr, xi, n);
  fft2(yr, yi, n);
  const out = { n, height: hr, dx: xr.map((v) => v * -choppiness), dy: yr.map((v) => v * -choppiness), size };
  if (J) {
    for (const q of [0, 2, 4]) fft2(J[q], J[q + 1], n);
    out.jxx = J[0].map((v) => 1 - choppiness * v);
    out.jxy = J[2].map((v) => -choppiness * v);
    out.jyy = J[4].map((v) => 1 - choppiness * v);
  }
  return out;
}

/** The tile as a grid mesh in the XY plane, with UVs. */
export function oceanMesh(options = {}) {
  const f = oceanField({ ...options, jacobian: Boolean(options.useFoam) });
  const { n, size } = f;
  const verts = [];
  const faces = [];
  const uvs = [];
  const at = (x, y) => y * (n + 1) + x;
  // Foam where the horizontal movement squeezes the surface: the Jacobian of (x + Dx, y + Dy) falls below one, and folds below zero.
  const cell = size / n;
  const wrap = (i) => ((i % n) + n) % n;
  void cell;
  const foamAt = (x, y) => {
    const id = wrap(y) * n + wrap(x);
    const jacobian = f.jxx[id] * f.jyy[id] - f.jxy[id] * f.jxy[id];
    const v = Math.max(0, Math.min(1, (options.foamCoverage ?? 0) + (1 - jacobian)));
    return v * v;
  };
  const foam = options.useFoam ? [] : null;
  // Spray: where the surface folds, the way it is squeezed, the eigenvector of the Jacobian's smaller eigenvalue (as Blender's
  // spray map), its length the foam there. Inverted, the other eigenvector.
  const spray = options.useFoam && options.useSpray ? [] : null;
  const sprayAt = (x, y, amount) => {
    const id = wrap(y) * n + wrap(x);
    const [a, b, c, e] = [f.jxx[id], f.jxy[id], f.jxy[id], f.jyy[id]];
    const mean = (a + e) / 2;
    const root = Math.sqrt(Math.max(0, ((a - e) / 2) ** 2 + b * c));
    const lambda = options.invertSpray ? mean + root : mean - root;
    // (J − λI) v = 0: v = (b, λ − a), or (λ − e, c) when that one is too short.
    let v = [b, lambda - a];
    if (Math.hypot(v[0], v[1]) < 1e-9) v = [lambda - e, c];
    const len = Math.hypot(v[0], v[1]) || 1;
    return [(v[0] / len) * amount, (v[1] / len) * amount, 0];
  };
  const lasts = foam && options.lasting ? [] : null;
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) {
    const id = (y % n) * n + (x % n);
    if (lasts) {
      // How much of the foam of the moment before stays: less where the way the surface is squeezed least runs across against y.
      const [a, b, c] = [f.jxx[id], f.jyy[id], f.jxy[id]];
      const least = c ? ((b - a + Math.sqrt((a - b) ** 2 + 4 * c * c)) / 2) / c : 0;
      lasts.push(1 + Math.min(0, least / Math.hypot(1, least)) / 4);
    }
    verts.push([(x / n - 0.5) * size + f.dx[id], (y / n - 0.5) * size + f.dy[id], f.height[id]]);
    const amount = foam ? foamAt(x, y) : 0;
    foam?.push(amount);
    spray?.push(sprayAt(x, y, amount));
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    faces.push([at(x, y), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1)]);
    uvs.push([[x / n, y / n], [(x + 1) / n, y / n], [(x + 1) / n, (y + 1) / n], [x / n, (y + 1) / n]]);
  }
  const mesh = createMesh(verts, faces, { uvs, smooth: true });
  if (foam) {
    // `foam` whitens the material where it lies in a render; the colours show it in the solid view, on a sea blue.
    mesh.foam = foam;
    if (lasts) mesh.foamLasts = lasts;
    mesh.colors = foam.map((v) => [0.2 + 0.8 * v, 0.4 + 0.6 * v, 0.55 + 0.45 * v]);
    mesh.attributes = { foam, ...(spray ? { spray } : {}) };
  }
  return mesh;
}

// Multiresolution has a file of its own; it was here once.
export { multiresAddLevel, multiresEvaluate, multiresLevels, multiresSculpt, vertexOneLevelUp } from './multires.js';

// ─────────────── dynamic topology

/**
 * Re-tessellates a mesh near a point: edges longer than `detail` are split, edges much shorter are collapsed, so a brush stroke
 * always has enough triangles of about one size. Returns { split, collapsed }. A stroke keeps a LiveMesh of its own instead.
 */
export function dyntopoRefine(mesh, center, radius, detail, options = {}) {
  const live = new LiveMesh(mesh);
  const out = live.refine(center, radius, detail, options);
  live.begin();
  live.store();
  return out;
}
