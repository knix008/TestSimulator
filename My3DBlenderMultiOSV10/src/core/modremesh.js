// A surface made anew on a grid, as the Remesh modifier's full settings ask for it: on voxels of a size, or on a cube halved some number of times.
import { boundingBox, createMesh, v3 } from './mesh.js';
import { positions } from './gn/geometry.js';
import { distanceBlock, Grid, gridSurface, scaled, voxelMatrix } from './gn/volumes.js';
import { meshOf, partOf } from './modgen.js';
import { crossingsOf, CUBE_EDGES, SHEETS, symmetricEigen } from './remesh.js';

const BAND = 1;
const MOST = 8e6; // cells looked at in one go
const bare = (mesh) => ({ ...createMesh(), verts: mesh.verts, faces: mesh.faces });

function onVoxels(mesh, mod) {
  const box = boundingBox(mesh.verts); const span = box.max.map((x, k) => x - box.min[k]);
  // A huge object gets larger voxels, or it would not come back at all.
  let size = Math.max(1e-5, mod.voxelSize); while (span.reduce((n, x) => n * (x / size + 8), 1) > MOST) size *= 1.25;
  const part = partOf(bare(mesh)); const block = distanceBlock(part, scaled(positions(part), size, 0), BAND, BAND); if (!block) return null;
  const made = gridSurface(new Grid('VALUE', voxelMatrix(size, 0.5), BAND, block, 'level set'), 0, mod.adaptivity); return made && meshOf(made, createMesh());
}

const LEAST = 0.1;
/** Where planes meet, as near to the middle of their points as they let it: directions they say little about stay in the middle, and so does all that would lie further than `reach` outside the cell. */
function meeting(points, normals, reach) {
  const mid = v3.mul(points.reduce((s, p) => v3.add(s, p), [0, 0, 0]), 1 / points.length); const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; const b = [0, 0, 0];
  points.forEach((p, i) => { const n = normals[i]; const d = v3.dot(n, v3.sub(p, mid)); for (let r = 0; r < 3; r++) { b[r] += n[r] * d; for (let c = 0; c < 3; c++) A[r][c] += n[r] * n[c]; } });
  const { values, vectors } = symmetricEigen(A); const out = [...mid];
  for (let k = 0; k < 3; k++) if (values[k] > LEAST) { const s = v3.dot(vectors[k], b) / values[k]; for (let r = 0; r < 3; r++) out[r] += vectors[k][r] * s; }
  return out.every((x) => x >= -reach && x <= 1 + reach) ? out : mid;
}

const corner = (c) => [c & 1, (c >> 1) & 1, c >> 2];
/** The cube round the mesh, widened by its scale, in 2^depth cells a side; a vertex in every cell the surface passes, a quad over every grid line it cuts. */
function onCube(mesh, mod) {
  const box = boundingBox(mesh.verts); const longest = Math.max(...box.max.map((x, k) => x - box.min[k])); if (!(longest > 0)) return null;
  const side = longest / mod.scale; const size = side / 2 ** mod.octreeDepth; const low = box.min.map((x, k) => (x + box.max[k]) / 2 - side / 2);
  // The cells that the box reaches, with a rim.
  const from = box.min.map((x, k) => Math.floor((x - low[k]) / size) - 1); const n = box.max.map((x, k) => Math.ceil((x - low[k]) / size) + 2 - from[k]); const min = low.map((x, k) => x + from[k] * size);
  const part = partOf(bare(mesh)); const at = positions(part); const block = distanceBlock(part, Float64Array.from(at, (x, i) => (x - min[i % 3]) / size), 1, 1); if (!block) return null;
  const stride = [1, n[0], n[0] * n[1]]; const total = stride[2] * n[2]; const solid = new Uint8Array(total); const b = block;
  for (let z = 0, c = 0; z < b.n[2]; z++) for (let y = 0; y < b.n[1]; y++) for (let x = 0; x < b.n[0]; x++, c++) if (b.data[c] < 0) { const p = [x + b.min[0], y + b.min[1], z + b.min[2]]; if (p.every((q, k) => q >= 0 && q < n[k])) solid[p[0] + p[1] * stride[1] + p[2] * stride[2]] = 1; }
  const hits = mod.mode === 'BLOCKS' ? null : crossingsOf(mesh, { min, n }, size); const first = new Int32Array(total).fill(-1); const sheet = new Uint8Array(total); const verts = []; const faces = [];
  const cut = (id, e) => { const [a] = CUBE_EDGES[e].map(corner); const axis = e >> 2; const p = [...a]; const low2 = id + a[0] + a[1] * stride[1] + a[2] * stride[2]; const way = solid[low2] ? 1 : -1; const list = hits.get(axis * total + low2); const hit = list?.find((h) => h[1][axis] * way > 0) ?? list?.[0]; p[axis] = hit ? hit[0] : 0.5; return [p, hit?.[1]]; };
  for (let k = 0; k + 1 < n[2]; k++) for (let j = 0; j + 1 < n[1]; j++) for (let i = 0; i + 1 < n[0]; i++) {
    const id = i + j * stride[1] + k * stride[2]; let config = 0; for (let c = 0; c < 8; c++) { const [x, y, z] = corner(c); if (solid[id + x + y * stride[1] + z * stride[2]]) config |= 1 << c; }
    if (!config || config === 255) continue;
    first[id] = verts.length; sheet[id] = config; const { count, of } = SHEETS[config];
    for (let s = 0; s < count; s++) {
      let p = [0.5, 0.5, 0.5];
      if (hits) { const cuts = CUBE_EDGES.map((_, e) => e).filter((e) => of[e] === s).map((e) => cut(id, e)); const known = cuts.filter((c) => c[1]); const use = known.length ? known : cuts; p = mod.mode === 'SHARP' && known.length ? meeting(use.map((c) => c[0]), use.map((c) => c[1]), mod.sharpness) : v3.mul(use.reduce((t, c) => v3.add(t, c[0]), [0, 0, 0]), 1 / use.length); }
      verts.push([min[0] + (i + p[0]) * size, min[1] + (j + p[1]) * size, min[2] + (k + p[2]) * size]);
    }
  }
  const vertexAt = (id, axis, e) => first[id] + SHEETS[sheet[id]].of[axis * 4 + e];
  for (let axis = 0; axis < 3; axis++) { const [u, v] = [[1, 2], [0, 2], [0, 1]][axis].map((x) => stride[x]); for (let id = 0; id + stride[axis] < total; id++) { const here = solid[id]; if (here === solid[id + stride[axis]] || first[id] < 0) continue; const ring = [vertexAt(id - u - v, axis, 3), vertexAt(id - v, axis, 2), vertexAt(id, axis, 0), vertexAt(id - u, axis, 1)]; faces.push((axis === 1 ? !here : here) ? ring : ring.reverse()); } }
  return { ...createMesh(), verts, faces };
}

/** Leaves out the pieces with fewer faces than a share of the largest. */
function largeOnes(mesh, share) {
  const up = mesh.verts.map((_, i) => i); const root = (x) => { while (up[x] !== x) x = up[x] = up[up[x]]; return x; };
  for (const f of mesh.faces) for (const v of f) up[root(v)] = root(f[0]);
  const count = new Map(); for (const f of mesh.faces) { const r = root(f[0]); count.set(r, (count.get(r) ?? 0) + 1); }
  if (count.size < 2) return mesh;
  const least = Math.max(...count.values()) * share; const to = new Int32Array(mesh.verts.length).fill(-1); const verts = [];
  const faces = mesh.faces.filter((f) => count.get(root(f[0])) >= least).map((f) => f.map((v) => { if (to[v] < 0) { to[v] = verts.length; verts.push(mesh.verts[v]); } return to[v]; })); return { ...mesh, verts, faces };
}

export function remeshed(mesh, mod) {
  if (!mesh.faces.length) return mesh;
  let out = mod.mode === 'VOXEL' ? onVoxels(mesh, mod) : onCube(mesh, mod); if (!out?.faces.length) return { ...createMesh(), materials: mesh.materials };
  if (mod.mode !== 'VOXEL' && mod.removeDisconnected) out = largeOnes(out, mod.threshold);
  return { ...createMesh(), verts: out.verts, faces: out.faces, smooth: mod.useSmoothShade, ...(mesh.materials ? { materials: mesh.materials } : {}) };
}
