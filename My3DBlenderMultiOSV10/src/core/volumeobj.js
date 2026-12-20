// Volume objects: the grids of .vdb files (and of the built-in shapes) as blocks of numbers for drawing, rendering and modifiers; sequences of files;
// and the way from meshes to volumes and back. A grid's cell i fills the space from i to i + 1 of its index space, as in Blender.
//
// A block: { n, min, max (the box, in its own space), matrix (its own space → the object's, or null), fields: { name: Float32Array }, voxel }.
import { Matrix3, Matrix4, Vector3 } from 'three';
import { fromBytes } from './bytes64.js';
import { evaluatedMesh, getObject, worldMatrix } from './doc.js';
import { createMesh, triangulateIndices } from './mesh.js';
import { SurfaceTree } from './nearest.js';
import { fbm } from './noise.js';
import { objectRecord } from './shadepoint.js';
import { simCache, simChanged, simVersion, volumeGrid } from './simulation.js';
import { activeBox, activeCount, activeNodes, activeRange, denseGrid, gridAccessor, indexToWorld, readVDB, worldToIndex } from './vdb.js';
import { mediumFromTree } from './volumes.js';

export const SEQUENCE_MODES = ['CLIP', 'EXTEND', 'REPEAT', 'PING_PONG'];
export const VOLUME_WIREFRAMES = ['NONE', 'BOUNDS', 'BOXES', 'POINTS'];
/** What a volume that shows a file starts with. */
export const fileVolume = (path = '') => ({
  kind: 'FILE', path, packed: null, isSequence: false, frameStart: 1, frameDuration: 1, frameOffset: 0, sequenceMode: 'CLIP', shownGrid: '',
  density: 1, colour: [0.5, 0.5, 0.5], emission: [0, 0, 0], emissionStrength: 1, res: 128, space: 'OBJECT', clipping: 0.001, ...defaultVolumeDisplay(),
});
export const defaultVolumeDisplay = () => ({ displayDensity: 1, wireframe: 'BOXES', wireDetail: 'COARSE', interpolation: 'LINEAR', useSlice: false, sliceAxis: 'AUTO', sliceDepth: 0.5 });

// ─────────────── files

/** Files read so far, by path: { bytes, grids (once asked for), error }. The document holds only where they are, or their text when they are packed. */
const FILES = new Map();
const ROOM = 768 * 1048576;
export const wantedFiles = new Set();
let ask = null;
/** What is called when a file is needed that has not been read. */
export const whenVolumeWanted = (f) => { ask = f; };

export function putVolumeFile(path, bytes, error = null) {
  FILES.delete(path);
  FILES.set(path, { bytes, error });
  wantedFiles.delete(path);
  let total = 0;
  for (const f of FILES.values()) total += f.bytes?.length ?? 0;
  for (const [key, f] of FILES) { if (total <= ROOM || key === path) break; total -= f.bytes?.length ?? 0; FILES.delete(key); }
  simChanged();
}
export function forgetVolumeFiles(path = null) { if (path) FILES.delete(path); else FILES.clear(); CACHE.clear(); simChanged(); }
export const volumeFile = (path) => FILES.get(path) ?? null;

const NUMBER = /(\d+)(\.[^.\\/]*)$/;
/** The number at the end of a file's name, or null. */
export const pathNumber = (path) => { const m = NUMBER.exec(path); return m ? Number(m[1]) : null; };
export const pathOfFrame = (path, frame) => path.replace(NUMBER, (_, digits, end) => String(frame).padStart(digits.length, '0') + end);

/** The number of the file a sequence shows at a frame of the scene; null when it shows none. */
export function sequenceFrame({ frameStart = 1, frameDuration = 1, frameOffset = 0, sequenceMode = 'CLIP' }, frame) {
  const f = frame - frameStart + 1;
  const d = frameDuration;
  if (d < 1) return null;
  const turn = (x, n) => ((x % n) + n) % n;
  switch (sequenceMode) {
    case 'EXTEND': return Math.max(1, Math.min(d, f)) + frameOffset;
    case 'REPEAT': return turn(f - 1, d) + 1 + frameOffset;
    case 'PING_PONG': { if (d < 2) return 1 + frameOffset; const x = turn(f - 1, 2 * d - 2); return (x < d ? x : 2 * d - 2 - x) + 1 + frameOffset; }
    default: return f < 1 || f > d ? null : f + frameOffset;
  }
}
/** The file a volume shows at a frame, or null. */
export function volumePath(data, frame) {
  if (data.kind !== 'FILE' || !data.path) return null;
  if (!data.isSequence) return data.path;
  const number = sequenceFrame(data, Math.round(frame));
  return number == null ? null : pathOfFrame(data.path, number);
}
/** Every file a volume may show: each of its sequence, or the one. */
export const volumePaths = (data) => (!data.path ? [] : !data.isSequence ? [data.path] : Array.from({ length: Math.max(1, data.frameDuration) }, (_, i) => pathOfFrame(data.path, i + 1 + data.frameOffset)));

const UNPACKED = new WeakMap();
/** What a volume's file holds at a frame: { path, grids, error, missing }. A file that is not here yet is put on the list of wanted ones. */
export function volumeContent(data, frame) {
  const path = volumePath(data, frame);
  if (!path) return { path: null, grids: [] };
  let held;
  const name = path.split(/[\\/]/).pop();
  const pack = data.packed?.find((p) => p.name === name);
  if (pack) {
    held = UNPACKED.get(pack);
    if (!held || held.text !== pack.dataUrl) { held = { text: pack.dataUrl, bytes: fromBytes(pack.dataUrl) }; UNPACKED.set(pack, held); }
  } else if (data.packed) return { path, grids: [], error: 'missing', missing: true };
  else held = FILES.get(path);
  if (!held) { wantedFiles.add(path); ask?.(); return { path, grids: [], missing: true }; }
  if (!held.grids && !held.error) {
    try { held.grids = readVDB(held.bytes).grids; } catch (error) { held.error = error.message; }
  }
  return { path, grids: held.grids ?? [], error: held.error ?? null, missing: !held.bytes };
}

/** One line about each grid of a volume's file, for the interface. */
export const gridList = (data, frame) => volumeContent(data, frame).grids.map((g) => (g.about ??= { name: g.name, type: g.type, half: g.half, class: g.class, error: g.error ?? null, count: activeCount(g), range: activeRange(g) }));

// ─────────────── grids → blocks of numbers

const boxOf = (g) => { const b = activeBox(g); return b && { min: b.min, max: b.max.map((x) => x + 1) }; };
const cornersOf = ({ min, max }) => [0, 1, 2, 3, 4, 5, 6, 7].map((m) => [m & 1 ? max[0] : min[0], m & 2 ? max[1] : min[1], m & 4 ? max[2] : min[2]]);
function boundsOf(points) {
  const out = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const p of points) for (let k = 0; k < 3; k++) { out.min[k] = Math.min(out.min[k], p[k]); out.max[k] = Math.max(out.max[k], p[k]); }
  return out;
}
const merged = (boxes) => boundsOf(boxes.flatMap((b) => [b.min, b.max]));
const sameMap = (a, b) => !a.transform.frustum && !b.transform.frustum && a.transform.matrix.elements.every((x, i) => Math.abs(x - b.transform.matrix.elements[i]) < 1e-9 * Math.max(1, Math.abs(x)));

/** The value between the cells around an index place, k-th number. Cells have their values in their middles. */
function between(at, p, k, nearest) {
  if (nearest) return at(Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2]), k);
  const [x, y, z] = [p[0] - 0.5, p[1] - 0.5, p[2] - 0.5];
  const [i, j, l] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [u, v, w] = [x - i, y - j, z - l];
  let sum = 0;
  for (let c = 0; c < 8; c++) {
    const g = (c & 1 ? u : 1 - u) * (c & 2 ? v : 1 - v) * (c & 4 ? w : 1 - w);
    if (g > 0) sum += at(i + (c & 1), j + ((c >> 1) & 1), l + (c >> 2), k) * g;
  }
  return sum;
}

/** Adds up a grid's active values in cells of `step` voxels: exact averages, quick because only what is there is visited. */
function averaged(g, box, n, step, out) {
  const { wide } = g.kind;
  const share = 1 / (step * step * step);
  const [nx, ny] = n;
  const put = (x, y, z, values, at, many) => {
    const c = (Math.floor((x - box.min[0]) / step) + Math.floor((y - box.min[1]) / step) * nx + Math.floor((z - box.min[2]) / step) * nx * ny) * wide;
    for (let k = 0; k < wide; k++) out[c + k] += values[at + k] * share * many;
  };
  for (const { origin: [a, b, c], mask, values } of g.leaves) for (let i = 0; i < 512; i++) if ((mask[i >> 3] >> (i & 7)) & 1) put(a + (i >> 6), b + ((i >> 3) & 7), c + (i & 7), values, i * wide, 1);
  for (const t of g.tiles) {
    if (!t.active) continue;
    const lo = t.origin.map((x, k) => Math.max(0, Math.floor((x - box.min[k]) / step)));
    const hi = t.origin.map((x, k) => Math.min(n[k] - 1, Math.floor((x + t.size - 1 - box.min[k]) / step)));
    const part = (i, k) => Math.min(t.origin[k] + t.size, box.min[k] + (i + 1) * step) - Math.max(t.origin[k], box.min[k] + i * step);
    for (let k = lo[2]; k <= hi[2]; k++) for (let j = lo[1]; j <= hi[1]; j++) for (let i = lo[0]; i <= hi[0]; i++) put(box.min[0] + i * step, box.min[1] + j * step, box.min[2] + k * step, t.value, 0, part(i, 0) * part(j, 1) * part(k, 2));
  }
}

/** Grids as one block of at most `most` cells a side: every voxel as it is when it fits, averages of whole voxels when it does not. */
export function blockOfGrids(grids, most = 128) {
  const list = grids.filter((g) => !g.error && g.transform).map((g) => ({ g, box: boxOf(g) })).filter((x) => x.box);
  if (!list.length) return null;
  const main = (list.find((x) => x.g.name === 'density') ?? list.find((x) => x.g.kind.wide === 1) ?? list[0]).g;
  const { frustum } = main.transform;
  // A frustum has no straight cells: its block stands straight in the volume's own space.
  const matrix = frustum ? null : main.transform.matrix;
  const own = matrix ? worldToIndex({ matrix }) : null;
  const box = merged(list.map(({ g, box: b }) => (sameMap(g, main) ? b : boundsOf(cornersOf(b).map((c) => { const p = indexToWorld(g.transform, c); return own ? own(...p, []) : p; })))));
  const size = box.max.map((x, k) => x - box.min[k]);
  let step = Math.max(...size) / most;
  if (matrix) step = Math.max(1, Math.ceil(step - 1e-9));
  if (matrix) box.min = box.min.map((x) => Math.floor(x + 1e-9));
  const n = box.max.map((x, k) => Math.max(1, Math.ceil((x - box.min[k]) / step - 1e-9)));
  box.max = box.min.map((x, k) => x + n[k] * step);
  const cells = n[0] * n[1] * n[2];
  const fields = {};
  for (const { g } of list) {
    if (fields[g.name]) continue;
    const { wide } = g.kind;
    const out = new Float32Array(cells * wide);
    fields[g.name] = out;
    const flat = g.class !== 'level set' && g.background.every((x) => x === 0);
    if (flat && matrix && sameMap(g, main)) { averaged(g, box, n, step, out); continue; }
    const at = gridAccessor(g);
    const back = worldToIndex(g.transform);
    const place = new Vector3();
    const nearest = g.type === 'bool' || g.type === 'mask';
    // Cells larger than the grid's voxels take several samples each.
    const fine = Math.max(1, Math.min(4, matrix ? step : 1));
    const p = [0, 0, 0];
    for (let k = 0, c = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++, c++) {
      for (let s = 0; s < fine ** 3; s++) {
        place.set(box.min[0] + (i + ((s % fine) + 0.5) / fine) * step, box.min[1] + (j + ((Math.floor(s / fine) % fine) + 0.5) / fine) * step, box.min[2] + (k + (Math.floor(s / fine / fine) + 0.5) / fine) * step);
        if (matrix) place.applyMatrix4(matrix);
        back(place.x, place.y, place.z, p);
        for (let q = 0; q < wide; q++) out[c * wide + q] += between(at, p, q, nearest) / fine ** 3;
      }
    }
  }
  // Colours written one grid a channel, as simulations do, are one colour.
  if (!fields.color && fields.color_r && fields.color_g && fields.color_b) { fields.color = new Float32Array(cells * 3); ['color_r', 'color_g', 'color_b'].forEach((name, k) => { for (let c = 0; c < cells; c++) fields.color[c * 3 + k] = fields[name][c]; }); }
  return { n, min: box.min, max: box.max, matrix, fields, voxel: step, levelSets: list.filter((x) => x.g.class === 'level set').map((x) => x.g.name) };
}

/** The grid of a block that is its density: the one by that name, or the first with one number a cell. */
export function densityName(block) {
  const cells = block.n[0] * block.n[1] * block.n[2];
  return block.fields.density ? 'density' : Object.keys(block.fields).find((k) => block.fields[k].length === cells) ?? null;
}

// ─────────────── meshes ↔ volumes

/** A closed mesh as fog: 0 at its surface up to `density` at `band` inside. `size`: the voxel; or `amount`: voxels along the diagonal. */
export function meshToBlock(mesh, { amount = 32, size = null, band = 0.2, density = 1 } = {}) {
  if (!mesh?.faces.length) return null;
  const box = boundsOf(mesh.verts);
  const voxel = Math.max(size ?? Math.hypot(...box.max.map((x, k) => x - box.min[k])) / Math.max(1, amount), 1e-5, Math.max(...box.max.map((x, k) => x - box.min[k])) / 400);
  const min = box.min.map((x) => Math.floor(x / voxel));
  const n = box.max.map((x, k) => Math.max(1, Math.ceil(x / voxel) - min[k]));
  const [nx, ny, nz] = n;
  const tris = triangulateIndices(mesh);
  const tree = new SurfaceTree(Float64Array.from(mesh.verts.flat()), Int32Array.from(tris.flat()));
  // The columns stand a hair beside the cells' middles, off the mesh's own edges, where a crossing could count twice or not at all.
  const at = (i, k) => (min[k] + i + 0.5 + [1.371e-6, 1.733e-6, 0][k]) * voxel;
  const columns = new Map();
  for (const t of tris) {
    const [a, b, c] = t.map((i) => mesh.verts[i]);
    const area = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(area) < 1e-14) continue;
    const range = (k, side) => [Math.max(0, Math.ceil(Math.min(a[k], b[k], c[k]) / voxel - min[k] - 0.51)), Math.min(side - 1, Math.floor(Math.max(a[k], b[k], c[k]) / voxel - min[k] - 0.49))];
    const [[i0, i1], [j0, j1]] = [range(0, nx), range(1, ny)];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const [x, y] = [at(i, 0), at(j, 1)];
      const u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / area;
      const v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / area;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const key = i + j * nx;
      if (!columns.has(key)) columns.set(key, []);
      columns.get(key).push([a[2] * u + b[2] * v + c[2] * (1 - u - v), area > 0 ? 1 : -1]);
    }
  }
  const out = new Float32Array(nx * ny * nz);
  const reach = Math.max(band, voxel * 1e-3);
  for (const [key, list] of columns) {
    list.sort((p, q) => p[0] - q[0]);
    const [x, y] = [(min[0] + (key % nx) + 0.5) * voxel, (min[1] + Math.floor(key / nx) + 0.5) * voxel];
    // Winding, not parity: where shells overlap the inside stays inside.
    for (let s = 0, winding = 0; s + 1 < list.length; s++) {
      winding += list[s][1];
      if (!winding) continue;
      const k0 = Math.max(0, Math.ceil(list[s][0] / voxel - min[2] - 0.5));
      const k1 = Math.min(nz - 1, Math.floor(list[s + 1][0] / voxel - min[2] - 0.5));
      for (let k = k0; k <= k1; k++) { tree.nearest(x, y, (min[2] + k + 0.5) * voxel); out[key + k * nx * ny] = Math.min(1, tree.distance / reach) * density; }
    }
  }
  return { n, min, max: min.map((x, k) => x + n[k]), matrix: new Matrix4().makeScale(voxel, voxel, voxel), fields: { density: out }, voxel: 1, levelSets: [] };
}

/**
 * Joins a surface's vertices in blocks of 2, 4 and 8 cells where it is nearly flat (the cosine between its normals stays over 1 − `adaptivity`) and goes through the
 * block only once, so that nothing that was apart is brought together. `ids`: cell → vertex; `inside`: the signs at the cells' corners.
 */
function joinFlat(mesh, ids, inside, [nx, ny, nz], adaptivity) {
  const normals = mesh.verts.map(() => [0, 0, 0]);
  for (const f of mesh.faces) {
    const [a, b, c, d] = f.map((i) => mesh.verts[i]);
    const [u, v] = [[0, 1, 2].map((k) => c[k] - a[k]), [0, 1, 2].map((k) => d[k] - b[k])];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const i of f) for (let k = 0; k < 3; k++) normals[i][k] += n[k];
  }
  const unit = (n) => { const l = Math.hypot(...n) || 1; return n.map((x) => x / l); };
  // Halfway to the mean of a block is half the angle two of its normals may have.
  const least = Math.sqrt((2 - adaptivity) / 2);
  const group = mesh.verts.map((_, i) => i);
  let parts = [...ids].map(([c, i]) => ({ at: [c % nx, Math.floor(c / nx) % ny, Math.floor(c / (nx * ny))], members: [i] }));
  const once = (at, size) => {
    // Along no line of the block does the inside begin or end twice.
    const n = [nx, ny, nz];
    const steps = [1, nx, nx * ny];
    if (at.some((x, k) => x + size >= n[k])) return false;
    const from = at[0] + at[1] * nx + at[2] * nx * ny;
    for (let axis = 0; axis < 3; axis++) for (let i = 0; i <= size; i++) for (let j = 0; j <= size; j++) {
      let c = from + i * steps[(axis + 1) % 3] + j * steps[(axis + 2) % 3];
      for (let s = 0, turns = 0; s < size; s++, c += steps[axis]) if (inside[c] > 0 !== inside[c + steps[axis]] > 0 && ++turns > 1) return false;
    }
    return true;
  };
  for (const size of [2, 4, 8]) {
    const blocks = new Map();
    for (const p of parts) { const at = p.at.map((x) => Math.floor(x / size) * size); const key = at[0] + at[1] * nx + at[2] * nx * ny; if (!blocks.has(key)) blocks.set(key, { at, parts: [] }); blocks.get(key).parts.push(p); }
    parts = [];
    for (const { at, parts: list } of blocks.values()) {
      // Only blocks whose halves were joined whole go on.
      if (list.some((p) => (p.size ?? 1) !== size / 2)) continue;
      const members = list.flatMap((p) => p.members);
      const ns = members.map((i) => unit(normals[i]));
      const mean = unit([0, 1, 2].map((k) => ns.reduce((s, n) => s + n[k], 0)));
      if (ns.some((n) => n[0] * mean[0] + n[1] * mean[1] + n[2] * mean[2] < least) || !once(at, size)) continue;
      for (const i of members) group[i] = members[0];
      parts.push({ at, members, size });
    }
  }
  const sums = new Map();
  mesh.verts.forEach((v, i) => { const s = sums.get(group[i]) ?? { p: [0, 0, 0], n: 0, id: sums.size }; for (let k = 0; k < 3; k++) s.p[k] += v[k]; s.n++; sums.set(group[i], s); });
  mesh.verts = [...sums.values()].map((s) => s.p.map((x) => x / s.n));
  const faces = [];
  for (const f of mesh.faces) {
    const m = f.map((i) => sums.get(group[i]).id);
    const ring = m.filter((i, k) => i !== m[(k + m.length - 1) % m.length]);
    if (ring.length > 2 && new Set(ring).size === ring.length) faces.push(ring);
  }
  mesh.faces = faces;
}

/** Reads a field of a block at a place of its own space, between cells; nothing (or `outside`) beyond its box. */
function blockReader(block, name, outside = 0) {
  const { n: [nx, ny, nz], min, max } = block;
  const f = block.fields[name];
  const wide = f.length / (nx * ny * nz);
  const inv = [0, 1, 2].map((k) => block.n[k] / (max[k] - min[k]));
  const at = (i, j, l, q) => (i < 0 || j < 0 || l < 0 || i >= nx || j >= ny || l >= nz ? outside : f[(i + j * nx + l * nx * ny) * wide + q]);
  const p = [0, 0, 0];
  return (x, y, z, q = 0) => { p[0] = (x - min[0]) * inv[0]; p[1] = (y - min[1]) * inv[1]; p[2] = (z - min[2]) * inv[2]; return between(at, p, q, false); };
}

/**
 * The surface where a field of a block crosses `threshold`, as even quads (one vertex in each cell the surface passes). `size`, or `amount`: voxels along the
 * longest side, take the surface from a grid of another size; `adaptivity` (0…1) joins what lies nearly flat. In the object's space.
 */
export function blockToMesh(block, { name = 'density', threshold = 0.1, size = null, amount = null, adaptivity = 0, smooth = false } = {}) {
  const cells = block.n[0] * block.n[1] * block.n[2];
  const field = block.fields[name];
  const mesh = createMesh();
  mesh.smooth = smooth;
  if (!field || field.length !== cells) return mesh;
  const level = block.levelSets?.includes(name);
  const matrix = block.matrix ?? new Matrix4();
  let { n, min } = block;
  let cell = [0, 1, 2].map((k) => (block.max[k] - block.min[k]) / n[k]);
  let toObject = matrix;
  let value;
  if (size || amount) {
    const box = boundsOf(cornersOf(block).map((c) => new Vector3(...c).applyMatrix4(matrix).toArray()));
    const extent = box.max.map((x, k) => x - box.min[k]);
    const old = [0, 1, 2].map((k) => new Vector3().setFromMatrixColumn(matrix, k).length() * cell[k]);
    const s = Math.max(size ?? Math.max(...extent.map((x, k) => Math.max(old[k], x - old[k]))) / Math.max(1, amount), Math.max(...extent) / 300);
    const back = new Matrix4().copy(matrix).invert();
    const read = blockReader(block, name, level ? Infinity : 0);
    // Its samples lie on whole steps from the middle of the old grid's first voxel, as Blender has them.
    min = box.min.map((x, k) => Math.floor(x / s) * s + (old[k] - s) / 2);
    n = box.max.map((x, k) => Math.max(1, Math.ceil((x - min[k]) / s)));
    cell = [s, s, s];
    toObject = new Matrix4();
    const samples = new Float32Array(n[0] * n[1] * n[2]);
    const p = new Vector3();
    for (let k = 0, c = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++, c++) { p.set(min[0] + (i + 0.5) * s, min[1] + (j + 0.5) * s, min[2] + (k + 0.5) * s).applyMatrix4(back); samples[c] = read(p.x, p.y, p.z); }
    value = samples;
  } else value = field;
  // The corners are the cells' middles, with a rim of empty ones around; positive is inside.
  const [nx, ny, nz] = n.map((x) => x + 2);
  const inside = new Float32Array(nx * ny * nz).fill(level ? -Math.abs(threshold) - Math.max(...cell) : -threshold);
  for (let k = 0, c = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++, c++) { const v = value[c] - threshold; inside[i + 1 + (j + 1) * nx + (k + 1) * nx * ny] = Number.isFinite(v) ? (level ? -v : v) : -1; }
  const ids = new Map();
  const steps = [1, nx, nx * ny];
  const flip = toObject.determinant() < 0;
  const q = new Vector3();
  const vertexOf = (c) => {
    if (ids.has(c)) return ids.get(c);
    const sum = [0, 0, 0];
    let count = 0;
    for (let axis = 0; axis < 3; axis++) for (let e = 0; e < 4; e++) {
      const [b1, b2] = [(axis + 1) % 3, (axis + 2) % 3];
      const from = c + (e & 1 ? steps[b1] : 0) + (e & 2 ? steps[b2] : 0);
      const [u, v] = [inside[from], inside[from + steps[axis]]];
      if (u > 0 === v > 0) continue;
      sum[axis] += u / (u - v); sum[b1] += e & 1; sum[b2] += e >> 1;
      count++;
    }
    const at = [c % nx, Math.floor(c / nx) % ny, Math.floor(c / (nx * ny))];
    q.set(...[0, 1, 2].map((k) => min[k] + (at[k] - 0.5 + sum[k] / count) * cell[k])).applyMatrix4(toObject);
    ids.set(c, mesh.verts.length);
    mesh.verts.push([q.x, q.y, q.z]);
    return mesh.verts.length - 1;
  };
  for (let k = 0, c = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) {
    const at = [i, j, k];
    for (let axis = 0; axis < 3; axis++) {
      if (at[axis] + 1 >= [nx, ny, nz][axis]) continue;
      const [u, v] = [inside[c] > 0, inside[c + steps[axis]] > 0];
      if (u === v) continue;
      const [b1, b2] = [steps[(axis + 1) % 3], steps[(axis + 2) % 3]];
      const quad = [c - b1 - b2, c - b2, c, c - b1].map(vertexOf);
      mesh.faces.push(u !== flip ? quad : quad.reverse());
    }
  }
  if (adaptivity > 0 && mesh.faces.length) joinFlat(mesh, ids, inside, [nx, ny, nz], Math.min(1, adaptivity));
  return mesh;
}

/** A block whose values are moved: what shows at p came from p − move(p), both in the object's space. `reach`: how far that can be. */
export function displaceBlock(block, move, reach) {
  const matrix = block.matrix ?? new Matrix4();
  const cell = [0, 1, 2].map((k) => (block.max[k] - block.min[k]) / block.n[k]);
  const size = [0, 1, 2].map((k) => new Vector3().setFromMatrixColumn(matrix, k).length() * cell[k]);
  const pad = size.map((s) => Math.max(0, Math.min(64, Math.ceil(reach / Math.max(1e-9, s)))));
  const min = block.min.map((x, k) => x - pad[k] * cell[k]);
  const n = block.n.map((x, k) => x + 2 * pad[k]);
  const back = new Matrix4().copy(matrix).invert();
  const p = new Vector3();
  const cells = n[0] * n[1] * n[2];
  const from = new Float32Array(cells * 3);
  for (let k = 0, c = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++, c += 3) {
    p.set(min[0] + (i + 0.5) * cell[0], min[1] + (j + 0.5) * cell[1], min[2] + (k + 0.5) * cell[2]).applyMatrix4(matrix);
    const m = move(p.x, p.y, p.z);
    p.set(p.x - m[0], p.y - m[1], p.z - m[2]).applyMatrix4(back);
    from[c] = p.x; from[c + 1] = p.y; from[c + 2] = p.z;
  }
  const fields = {};
  for (const [name, f] of Object.entries(block.fields)) {
    const wide = f.length / (block.n[0] * block.n[1] * block.n[2]);
    const read = blockReader(block, name);
    const out = new Float32Array(cells * wide);
    for (let c = 0; c < cells; c++) for (let q = 0; q < wide; q++) out[c * wide + q] = read(from[c * 3], from[c * 3 + 1], from[c * 3 + 2], q);
    fields[name] = out;
  }
  return { ...block, n, min, max: min.map((x, k) => x + n[k] * cell[k]), fields };
}

/** How far the values of a volume are moved at a place: three layers of the noise that Displace uses, one for each way. */
const noiseMove = (mod) => (x, y, z) => {
  const s = mod.scale;
  return [0, 1, 2].map((k) => (fbm(x * s + k * 31.7, y * s - k * 17.3, z * s + k * 7.9) - mod.midlevel) * mod.strength);
};

// ─────────────── what an object shows

const CACHE = new Map();
/** A volume's settings as text, its packed files by their length alone. */
export const volumeText = (key, x) => (key === 'dataUrl' && typeof x === 'string' ? x.length : x);

/**
 * The block an object shows at a frame, its modifiers applied; { error, missing } when its file cannot be read or is still on its way; null when there is nothing. Held
 * until something it depends on changes.
 */
export function volumeBlock(doc, obj, frame = doc.frame, { render = false, seen = new Set() } = {}) {
  const { data } = obj;
  const mods = (obj.modifiers ?? []).filter((m) => (m.type === 'MESH_TO_VOLUME' || m.type === 'VOLUME_DISPLACE') && (render ? m.showRender !== false : m.show !== false));
  const own = data.kind === 'FILE' ? [volumePath(data, frame), data.res, simVersion(), data.packed?.length] : [data.kind, data.res, data.scale, data.threshold];
  const key = JSON.stringify([own, mods, mods.some((m) => m.object) ? [doc._rev ?? 0, frame] : 0]);
  const slot = `${obj.id}${render ? '|render' : ''}`;
  const held = CACHE.get(slot);
  if (held?.key === key && (held.data === data || !mods.some((m) => m.object)) && !mods.some((m) => m.object && doc._rev == null)) return held.block;
  if (seen.has(obj.id)) return null;
  seen = new Set([...seen, obj.id]);
  let block = null;
  if (data.kind === 'FILE') {
    const { grids, error, missing } = volumeContent(data, frame);
    block = blockOfGrids(grids, Math.max(8, Math.min(512, data.res ?? 128)));
    if (!block && (error || missing)) block = { error, missing };
  } else {
    const { n, density } = volumeGrid(data);
    block = { n, min: [-1, -1, -1], max: [1, 1, 1], matrix: null, bytes: density, voxel: 2 / n[0], levelSets: [] };
    if (mods.length) block.fields = { density: Float32Array.from(density, (x) => x / 255) };
  }
  for (const mod of mods) {
    if (mod.type === 'MESH_TO_VOLUME') {
      const source = mod.object ? getObject(doc, mod.object) : null;
      const mesh = source?.type === 'MESH' && !seen.has(source.id) ? evaluatedMesh(doc, source, { frame, render, seen: new Set([...seen, source.id]) }) : null;
      const toLocal = mesh ? new Matrix4().copy(worldMatrix(doc, obj)).invert().multiply(worldMatrix(doc, source)) : null;
      const p = new Vector3();
      const moved = mesh && { ...mesh, verts: mesh.verts.map((v) => p.set(v[0], v[1], v[2]).applyMatrix4(toLocal).toArray()), faces: toLocal.determinant() < 0 ? mesh.faces.map((f) => [...f].reverse()) : mesh.faces };
      block = moved ? meshToBlock(moved, { amount: mod.voxelAmount, size: mod.resolutionMode === 'VOXEL_SIZE' ? mod.voxelSize : null, band: mod.interiorBand, density: mod.density }) : block;
    } else if (block?.fields && mod.strength) {
      let move = noiseMove(mod);
      if (mod.mapMode !== 'LOCAL') {
        const other = mod.mapMode === 'OBJECT' ? getObject(doc, mod.object) : null;
        const toMap = other ? new Matrix4().copy(worldMatrix(doc, other)).invert().multiply(worldMatrix(doc, obj)) : mod.mapMode === 'GLOBAL' ? worldMatrix(doc, obj) : null;
        if (toMap) { const local = move; const p = new Vector3(); move = (x, y, z) => { p.set(x, y, z).applyMatrix4(toMap); return local(p.x, p.y, p.z); }; }
      }
      block = displaceBlock(block, move, (Math.abs(mod.strength) * mod.sampleRadius) / 2);
    }
  }
  CACHE.set(slot, { key, data, block });
  while (CACHE.size > 24) CACHE.delete(CACHE.keys().next().value);
  return block;
}

/** A volume object's surface for a mesh that has the Volume to Mesh modifier, in the space `space` stands for. */
export function volumeSurface(doc, id, space, frame, mod, render = false) {
  const other = id ? getObject(doc, id) : null;
  if (other?.type !== 'VOLUME' || BUSY.has(id)) return null;
  BUSY.add(id);
  try {
    let block = volumeBlock(doc, other, frame, { render });
    if (block?.bytes && !block.fields) block = { ...block, fields: { density: Float32Array.from(block.bytes, (x) => x / 255) } };
    if (!block?.fields) return null;
    const name = block.fields[mod.gridName] ? mod.gridName : null;
    if (!name) return null;
    const mesh = blockToMesh(block, { name, threshold: mod.threshold, amount: mod.resolutionMode === 'VOXEL_AMOUNT' ? mod.voxelAmount : null, size: mod.resolutionMode === 'VOXEL_SIZE' ? mod.voxelSize : null, adaptivity: mod.adaptivity, smooth: mod.smoothShade });
    const toLocal = new Matrix4().copy(space).invert().multiply(worldMatrix(doc, other));
    const p = new Vector3();
    mesh.verts = mesh.verts.map((v) => p.set(v[0], v[1], v[2]).applyMatrix4(toLocal).toArray());
    if (toLocal.determinant() < 0) mesh.faces = mesh.faces.map((f) => [...f].reverse());
    return mesh;
  } finally { BUSY.delete(id); }
}
const BUSY = new Set();

/** The peak of a field, at least a little. */
const peakOf = (f) => { let top = 0; for (let i = 0; i < f.length; i++) if (f[i] > top) top = f[i]; return top; };
const upright = (m) => [1, 2, 4, 6, 8, 9].every((i) => Math.abs(m.elements[i]) < 1e-9) && [0, 5, 10].every((i) => m.elements[i] > 0);

/** A volume object as the renderers want it (see sceneVolumes), or null. `tree`: the volume tree of its material, if it has one. */
export function volumeRecord(doc, obj, { frame = doc.frame, tree = null, images = null, render = true } = {}) {
  const block = volumeBlock(doc, obj, frame, { render });
  if (!block || block.error || block.missing) return null;
  const { data } = obj;
  const { n, min, max } = block;
  const world = worldMatrix(doc, obj);
  const place = block.matrix ? new Matrix4().copy(world).multiply(block.matrix) : world;
  // In its object's space a volume that is made larger is as much thinner.
  const thin = data.space === 'OBJECT' ? 1 / Math.max(1e-9, new Vector3(1, 1, 1).normalize().applyMatrix3(new Matrix3().setFromMatrix4(world)).length()) : 1;
  const cells = n[0] * n[1] * n[2];
  const least = data.kind === 'FILE' ? data.clipping ?? 0 : 0;
  if (tree) {
    const fields = block.fields ?? { density: block.bytes };
    const scale = block.fields ? 1 : 1 / 255;
    const names = Object.entries(fields).map(([name, f]) => [name, f, f.length / cells]);
    const main = block.fields ? densityName(block) : 'density';
    const read = (c) => {
      const v = {};
      let any = false;
      for (const [name, f, wide] of names) {
        if (wide > 1) { v[name] = [f[c * wide], f[c * wide + 1], f[c * wide + 2]]; any ||= v[name].some((x) => x !== 0); continue; }
        const x = f[c] * scale;
        v[name] = name === main && x < least ? 0 : x;
        any ||= v[name] !== 0;
      }
      v.empty = !any;
      return v;
    };
    const own = block.matrix ? boundsOf(cornersOf({ min, max }).map((c) => new Vector3(...c).applyMatrix4(block.matrix).toArray())) : { min, max };
    const made = mediumFromTree(tree, { id: obj.id, grid: { min, max, n, cell: n.map((x, k) => (max[k] - min[k]) / x) }, read, object: objectRecord(obj, world, own), place, images });
    if (made && thin !== 1) { made.sigma *= thin; if (made.medium) for (let i = 0; i < made.medium.length; i++) if (i % 10 < 9) made.medium[i] *= thin; }
    return made;
  }
  let { bytes } = block;
  let sigma = (data.density ?? 4) * thin;
  if (block.fields) {
    const name = densityName(block);
    if (!name) return null;
    const f = block.fields[name];
    const top = peakOf(f);
    if (top <= 0) return null;
    bytes = new Uint8Array(cells);
    for (let c = 0; c < cells; c++) bytes[c] = f[c] < least || f[c] <= 0 ? 0 : Math.round((f[c] / top) * 255);
    sigma *= top;
  }
  const bounds = boundsOf(cornersOf({ min, max }).map((c) => new Vector3(...c).applyMatrix4(place).toArray()));
  const out = { id: obj.id, ...bounds, n, density: bytes, flame: null, sigma, albedo: data.colour ?? [0.8, 0.8, 0.8], emission: (data.emission ?? [0, 0, 0]).map((e) => e * (data.emissionStrength ?? 1)), flameColor: [12, 5.4, 1.2] };
  // Standing straight in the world its box is enough; turned, it needs the way from the world into it.
  if (!upright(place)) { const e = new Matrix4().copy(place).invert().elements; out.inverse = [0, 1, 2].flatMap((r) => [e[r], e[r + 4], e[r + 8], e[r + 12]]); out.box = { min, max }; }
  return out;
}

// ─────────────── drawing

const EDGES = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
const LINES_MOST = 60000;
/** The lines that show a volume in the view, in the object's space: pairs of points. Boxes are the pieces the file holds; Fine shows each voxel. */
export function volumeLines(doc, obj, frame = doc.frame) {
  const { data } = obj;
  const how = data.wireframe ?? 'BOUNDS';
  const pairs = [];
  const box = (b, place) => { const c = cornersOf(b).map(place); for (const [i, j] of EDGES) pairs.push(c[i], c[j]); };
  const block = volumeBlock(doc, obj, frame);
  const matrix = block?.matrix;
  const inObject = (p) => (matrix ? new Vector3(...p).applyMatrix4(matrix).toArray() : p);
  if (!block || block.error || block.missing) { box({ min: [-1, -1, -1], max: [1, 1, 1] }, (p) => p); return pairs; }
  if (how === 'NONE') return pairs;
  const made = obj.modifiers?.some((m) => (m.type === 'MESH_TO_VOLUME' || m.type === 'VOLUME_DISPLACE') && m.show !== false);
  if (how === 'BOUNDS' || data.kind !== 'FILE') { box(block, inObject); return pairs; }
  const { grids } = made ? { grids: [blockGrid(block, densityName(block))] } : volumeContent(data, frame);
  const grid = grids.find((g) => g.name === data.shownGrid && !g.error) ?? grids.find((g) => g.name === 'density' && !g.error) ?? grids.find((g) => !g.error);
  if (!grid) return pairs;
  let nodes = activeNodes(grid, data.wireDetail === 'FINE', LINES_MOST);
  // More voxels than lines can show: the blocks that hold them.
  if (nodes.length >= LINES_MOST) nodes = activeNodes(grid, false, LINES_MOST);
  const place = (p) => indexToWorld(grid.transform, p);
  for (const { min, size } of nodes) {
    if (how === 'BOXES') { box({ min, max: min.map((x) => x + size) }, place); continue; }
    // A point is a small cross.
    const mid = min.map((x) => x + size / 2);
    for (let k = 0; k < 3; k++) pairs.push(place(mid.map((x, q) => (q === k ? x - size * 0.08 : x))), place(mid.map((x, q) => (q === k ? x + size * 0.08 : x))));
  }
  return pairs;
}

// ─────────────── out to files

/** A field of a block as a grid for writeVDB. */
export function blockGrid(block, name, { half = false, tolerance = 0 } = {}) {
  const cell = [0, 1, 2].map((k) => (block.max[k] - block.min[k]) / block.n[k]);
  const origin = [0, 1, 2].map((k) => Math.round(block.min[k] / cell[k]));
  const matrix = new Matrix4().copy(block.matrix ?? new Matrix4()).multiply(new Matrix4().makeScale(...cell).setPosition(...block.min.map((x, k) => x - origin[k] * cell[k])));
  const data = block.fields[name];
  return denseGrid({ name, type: data.length > block.n[0] * block.n[1] * block.n[2] ? 'vec3s' : 'float', data, n: block.n, origin, matrix, half, tolerance, class: block.levelSets?.includes(name) ? 'level set' : 'fog volume' });
}

/** The grids a volume object has at a frame, for a file. A file without modifiers gives its grids as they are. */
export function volumeGrids(doc, obj, frame = doc.frame, { half = false } = {}) {
  const changed = obj.modifiers?.some((m) => (m.type === 'MESH_TO_VOLUME' || m.type === 'VOLUME_DISPLACE') && m.showRender !== false);
  if (obj.data.kind === 'FILE' && !changed) return volumeContent(obj.data, frame).grids.filter((g) => !g.error);
  let block = volumeBlock(doc, obj, frame, { render: true });
  if (!block || block.error || block.missing) return [];
  block = block.fields ? block : { ...block, fields: { density: Float32Array.from(block.bytes, (x) => x / 255) } };
  return Object.keys(block.fields).map((name) => blockGrid(block, name, { half }));
}

/** The grids of baked smoke at a frame, in world space: density and flame, the colour of the smoke, and the air's speed if it was kept. */
export function smokeGrids(obj, frame, { half = true } = {}) {
  const cache = simCache.get(obj.id);
  if (cache?.kind !== 'SMOKE') return [];
  const data = cache.frames[Math.max(cache.start, Math.min(cache.end, Math.round(frame)))];
  if (!data) return [];
  const [min, max, n] = [data.min ?? cache.min, data.max ?? cache.max, data.n ?? cache.n];
  const cells = n[0] * n[1] * n[2];
  const fields = {};
  const real = (f) => Float32Array.from(f, f instanceof Uint8Array ? (x) => x / 255 : (x) => x);
  for (const [name, f] of [['density', data.density], ['flame', data.flame], ['temperature', data.temperature ?? data.heat], ['color', data.color]]) if (f && f.length % cells === 0) fields[name] = real(f);
  const out = Object.keys(fields).map((name) => blockGrid({ n, min, max, matrix: null, fields }, name, { half }));
  if (data.air) { const { air } = data; out.push(blockGrid({ n: air.n, min: air.min, max: air.min.map((x, k) => x + air.n[k] * air.cell[k]), matrix: null, fields: { velocity: air.velocity } }, 'velocity', { half })); }
  return out.filter((g) => g.name === 'density' || g.leaves.length);
}
