// Nodes of volumes and their grids.
import { attrOf, boundsOf, domainSize, emptySet, joinSets, pointsPart, positions, setOf, volumePart, withAttr } from './geometry.js';
import { bareCtx, constant, ctxOf, evaluate, perElement } from './field.js';
import { ballsBlock, blockFor, distanceBlock, fogOf, Grid, gridSurface, rebuilt, resampled, SAMPLERS, scaled, voxelMatrix } from './volumes.js';
import { deep } from './each.js';
import { coerce, len, matDet, matDir, matInv, matMove, matMul, matPoint, matScale, zeroOf } from './types.js';
import { typeOf } from './sockets.js';

const G = 'GeometryNode';
const HALF = 0.5; // a voxel's value stands in its middle
const volumeOf = (name, grid) => setOf(volumePart([{ name, grid }]));

function volumeCube(n) {
  const res = ['X', 'Y', 'Z'].map((k) => n.s(`Resolution ${k}`)); const [min, max] = [n.s('Min'), n.s('Max')];
  if (res.some((r) => r < 2)) { n.warn('Resolution must be greater than 1'); return { Volume: emptySet() }; }
  if (max.some((x, k) => x === min[k])) { n.warn('Bounding box volume must be greater than 0'); return { Volume: emptySet() }; }
  const block = blockFor([0, 0, 0], res.map((r) => r - 1)); const step = max.map((x, k) => (x - min[k]) / (res[k] - 1));
  const count = block.data.length; const position = new Float64Array(count * 3);
  for (let z = 0, c = 0; z < res[2]; z++) for (let y = 0; y < res[1]; y++) for (let x = 0; x < res[0]; x++) { position[c++] = min[0] + step[0] * x; position[c++] = min[1] + step[1] * y; position[c++] = min[2] + step[2] * z; }
  block.data.set(evaluate(n.f('Density'), Object.assign(bareCtx(count), { position, bare: true })));
  const background = n.s('Background'); const back = Math.fround(background); for (let c = 0; c < count; c++) block.mask[c] = block.data[c] !== back ? 1 : 0;
  return { Volume: volumeOf('density', new Grid('VALUE', matMul(matMul(matMove(min), matScale(step)), voxelMatrix(1, HALF)), background, block)) };
}

/** The size of a voxel, asked for itself or by how many there are along the longest way through. */
function voxelSize(n, points, rim = 0) {
  if (n.p.resolution_mode === 'VOXEL_SIZE') return n.s('Voxel Size');
  const amount = n.s('Voxel Amount'); const box = boundsOf(points); if (!(amount > 0) || !box) return 0;
  return (Math.hypot(...box.max.map((x, k) => x - box.min[k])) + 2 * rim) / Math.max(1, amount);
}
const meshOf = (n, name = 'Mesh') => { const s = n.geo(name); return s.mesh?.topo.nf ? s.mesh : null; };
function meshFog(mesh, size, depth, density) {
  const inn = Math.max(1, depth / size); const b = distanceBlock(mesh, scaled(positions(mesh), size, -HALF), 1, inn);
  return b && new Grid('VALUE', voxelMatrix(size), 0, fogOf(b, inn, density));
}
const meshToVolume = (n) => ({ Volume: deep(n.geo('Mesh'), (set) => {
  const size = set.mesh?.topo.nf ? voxelSize(n, positions(set.mesh)) : 0;
  const grid = size > 1e-5 ? meshFog(set.mesh, size, n.s('Interior Band Width'), n.s('Density')) : null;
  return { name: set.name, ...(grid ? { volume: volumePart([{ name: 'density', grid }]) } : {}) };
}) });
function meshToDensity(n) { const mesh = meshOf(n); const size = n.s('Voxel Size'); return { 'Density Grid': mesh && size > 1e-5 ? meshFog(mesh, size, n.s('Gradient Width'), n.s('Density')) : null }; }
function meshToSDF(n) {
  const mesh = meshOf(n); const size = n.s('Voxel Size'); const band = Math.max(1, n.s('Band Width')); if (!mesh || !(size > 1e-5)) return { 'SDF Grid': null };
  const b = distanceBlock(mesh, scaled(positions(mesh), size, -HALF), band, band);
  for (let c = 0; c < b.data.length; c++) b.data[c] *= size;
  return { 'SDF Grid': new Grid('VALUE', voxelMatrix(size), band * size, b, 'level set') };
}

/** Places and the radius asked for each, out of everything that has points. */
function ballsOf(n, set) {
  const p = []; const r = [];
  for (const part of [set.mesh, set.curves, set.points]) if (part && domainSize(part, 'POINT')) { const at = positions(part); const radius = evaluate(n.f('Radius'), ctxOf(part, 'POINT')); for (let i = 0; i < radius.length; i++) { p.push(at[i * 3], at[i * 3 + 1], at[i * 3 + 2]); r.push(radius[i]); } }
  return { p: Float64Array.from(p), r: Float64Array.from(r) };
}
/** Balls as a grid of distances, counted in voxels. */
const ballGrid = (p, r, size) => { const b = ballsBlock(scaled(p, size, -HALF), r.map((x) => x / size), 1, 1); return b && new Grid('VALUE', voxelMatrix(size), 1, b, 'level set'); };
const pointsToVolume = (n) => ({ Volume: deep(n.geo('Points'), (set) => {
  const { p, r } = ballsOf(n, set); const size = r.length ? voxelSize(n, p, Math.max(...r)) : 0;
  const balls = size > 1e-5 ? ballGrid(p, r, size) : null; if (!balls) return { name: set.name };
  return { name: set.name, volume: volumePart([{ name: 'density', grid: new Grid('VALUE', balls.matrix, 0, fogOf(balls.block, 1, n.s('Density'))) }]) };
}) });
function pointsToSDF(n) { const { p, r } = ballsOf(n, n.geo('Points')); const size = n.s('Voxel Size'); return { 'SDF Grid': size > 1e-5 && r.length ? ballGrid(p, r, size) : null }; }

const same = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 1e-6 * Math.max(1, Math.abs(x)));
const JOIN = { INTERSECT: Math.max, UNION: Math.min, DIFFERENCE: (a, b) => Math.max(a, -b) };
function sdfBoolean(n) {
  const { operation } = n.p; const usable = (g) => g?.gridType === 'VALUE' && g.block;
  const list = (operation === 'DIFFERENCE' ? [n.grid('Grid 1'), ...n.list('Grid 2')] : n.list('Grid')).filter(usable);
  if (!list.length || (operation === 'DIFFERENCE' && !usable(n.grid('Grid 1')))) return { Grid: null };
  const [first, ...rest] = list; if (!rest.length) return { Grid: first };
  const others = rest.map((g) => (same(g.matrix, first.matrix) ? g : rebuilt(g, first)));
  const boxes = [first, ...others].map((g) => g.block).filter(Boolean); const lo = [0, 1, 2].map((k) => Math.min(...boxes.map((b) => b.min[k]))); const hi = [0, 1, 2].map((k) => Math.max(...boxes.map((b) => b.min[k] + b.n[k] - 1)));
  const b = blockFor(lo, hi); const read = [first, ...others].map((g) => g.reader); const back = Math.abs(first.background);
  for (let z = lo[2], c = 0; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++, c++) {
    let v = read[0](x, y, z); for (let i = 1; i < read.length; i++) v = JOIN[operation](v, read[i](x, y, z));
    b.data[c] = v; b.mask[c] = Math.abs(v) < back ? 1 : 0;
  }
  return { Grid: new Grid('VALUE', first.matrix, first.background, b, 'level set') };
}

// ─────────────── out of volumes
/** A surface with its faces shaded flat, as it comes out of a volume. */
const flatShaded = (part) => (part?.topo.nf ? withAttr(part, 'sharp_face', attrOf('FACE', 'BOOLEAN', new Uint8Array(part.topo.nf).fill(1))) : part);
const volumeToMesh = (n) => ({ Mesh: deep(n.geo('Volume'), (set) => {
  const { resolution_mode: mode } = n.p; const [threshold, adaptivity] = [n.s('Threshold'), n.s('Adaptivity')];
  const made = (set.volume?.grids ?? []).map((g) => g.grid).filter((g) => g.gridType === 'VALUE').map((grid) => {
    if (mode === 'GRID') return gridSurface(grid, threshold, adaptivity);
    const a = grid.active; if (!a) return null;
    const old = [0, 1, 2].map((k) => len(grid.matrix.slice(k * 4, k * 4 + 3)));
    const size = mode === 'VOXEL_SIZE' ? n.s('Voxel Size') : n.s('Voxel Amount') > 0 ? Math.max(...old.map((x, k) => x * Math.max(1, a.max[k] - a.min[k]))) / n.s('Voxel Amount') : 0;
    return size > 1e-5 ? gridSurface(resampled(grid, matMul(grid.matrix, matScale(old.map((x) => size / x)))), threshold, adaptivity) : null;
  }).filter(Boolean);
  return { ...joinSets(made.map((m) => setOf({ ...flatShaded(m), materials: set.volume.materials.length ? set.volume.materials : [null] }))), name: set.name };
}) });
function gridToMesh(n) { const grid = n.grid('Grid'); const made = grid ? gridSurface(grid, n.s('Threshold'), n.s('Adaptivity')) : null; return { Mesh: made ? setOf(flatShaded(made)) : emptySet() }; }

const none = (type) => constant(type, zeroOf(type));
/** A value of a grid's type out of a reader of its numbers. */
const typed = (type, read) => (type === 'VECTOR' ? (...a) => [read(...a, 0), read(...a, 1), read(...a, 2)] : type === 'INT' ? (...a) => Math.round(read(...a, 0)) : type === 'BOOLEAN' ? (...a) => (read(...a, 0) >= 0.5 ? 1 : 0) : (...a) => read(...a, 0));
function sampleGrid(n) {
  const type = typeOf(n.p.data_type); const grid = n.grid('Grid'); const inv = grid ? matInv(grid.matrix) : null; if (!inv) return { Value: none(type) };
  const how = SAMPLERS[type === 'BOOLEAN' ? 'NEAREST' : n.p.interpolation_mode]; const read = typed(type, (p, q) => how(grid.reader, p, q));
  return { Value: perElement([n.f('Position')], [type], (p) => { const q = matPoint(inv, p); return read(q); })[0] };
}
function sampleIndex(n) { const type = typeOf(n.p.data_type); const grid = n.grid('Grid'); return { Value: grid ? perElement([n.f('X'), n.f('Y'), n.f('Z')], [type], typed(type, grid.reader))[0] : none(type) }; }
function gridInfo(n) { const type = typeOf(n.p.data_type); const grid = n.grid('Grid'); return { Transform: grid ? constant('MATRIX', Array.from(grid.matrix)) : none('MATRIX'), 'Background Value': grid ? constant(type, coerce(type, grid.background)) : none(type) }; }
function getNamed(n) {
  const set = n.geo('Volume'); const name = n.s('Name'); const found = set.volume?.grids.find((g) => g.name === name);
  if (!found) return { Volume: set, Grid: null };
  if (found.grid.gridType !== typeOf(n.p.data_type)) { n.warn(`The grid "${name}" is of another type`); return { Volume: set, Grid: null }; }
  return { Volume: n.s('Remove') ? { ...set, volume: { ...set.volume, grids: set.volume.grids.filter((g) => g !== found) } } : set, Grid: found.grid };
}
function storeNamed(n) {
  const set = n.geo('Volume'); const name = n.s('Name'); const grid = n.grid('Grid');
  if (grid && !name) n.warn('The grid needs a name');
  if (!grid || !name) return { Volume: set };
  return { Volume: { ...set, volume: { ...(set.volume ?? volumePart([])), grids: [...(set.volume?.grids ?? []).filter((g) => g.name !== name), { name, grid }] } } };
}

// ─────────────── points in volumes
/** Mersenne's twister, which the scattering of points goes by: numbers from 0 to 1. */
function twister(seed) {
  const s = new Uint32Array(624); s[0] = seed >>> 0; for (let i = 1; i < 624; i++) s[i] = Math.imul(1812433253, s[i - 1] ^ (s[i - 1] >>> 30)) + i;
  let at = 624;
  const next = () => {
    if (at >= 624) { for (let i = 0; i < 624; i++) { const y = (s[i] & 0x80000000) | (s[(i + 1) % 624] & 0x7fffffff); s[i] = s[(i + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0); } at = 0; }
    let y = s[at++]; y ^= y >>> 11; y ^= (y << 7) & 0x9d2c5680; y ^= (y << 15) & 0xefc60000; return (y ^ (y >>> 18)) >>> 0;
  };
  return () => { const a = next(); const b = next(); return (a + b * 4294967296) / 18446744073709551616; };
}
/** Active cells in the order a sparse tree has them: leaves of eight cells a side, sixteen of those in a node, thirty-two of them in the next. fn(x, y, z, value). */
function eachActive(grid, fn) {
  const b = grid.block; if (!b) return;
  const lo = b.min.map((x) => x >> 3); const hi = b.min.map((x, k) => (x + b.n[k] - 1) >> 3); const list = [];
  for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) list.push({ at: [x, y, z], key: [x >> 9, y >> 9, z >> 9, (x >> 4) & 31, (y >> 4) & 31, (z >> 4) & 31, x & 15, y & 15, z & 15] });
  list.sort((p, q) => { for (let k = 0; k < 9; k++) if (p.key[k] !== q.key[k]) return p.key[k] - q.key[k]; return 0; });
  const [nx, ny, nz] = b.n;
  for (const { at: [lx, ly, lz] } of list) for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) for (let k = 0; k < 8; k++) {
    const [x, y, z] = [lx * 8 + i - b.min[0], ly * 8 + j - b.min[1], lz * 8 + k - b.min[2]]; if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue;
    const c = x + nx * (y + ny * z); if (b.mask[c]) fn(x + b.min[0], y + b.min[1], z + b.min[2], b.data[c]);
  }
}
function scatter(n, grid, out) {
  if (n.p.mode === 'DENSITY_RANDOM') {
    const rand = twister(n.s('Seed')); const per = n.s('Density') * Math.abs(matDet(grid.matrix)); if (!(per > 0)) return;
    eachActive(grid, (x, y, z, v) => {
      const d = v * per; const whole = Math.max(0, Math.trunc(d)); const add = () => { const [a, b, c] = [rand(), rand(), rand()]; out.push(...matPoint(grid.matrix, [x + c, y + b, z + a])); };
      for (let i = 0; i < whole; i++) add();
      if (rand() < d - whole) add();
    });
    return;
  }
  const gap = n.s('Spacing'); const least = n.s('Threshold'); if (gap.some((x) => !(x > 1e-4))) return;
  // The lattice goes through the middle of the first voxel.
  const from = matPoint(grid.matrix, [HALF, HALF, HALF]);
  eachActive(grid, (x, y, z, v) => {
    if (v < least) return;
    const [a, b] = [matDir(grid.matrix, [x - HALF, y - HALF, z - HALF]), matDir(grid.matrix, [x + HALF, y + HALF, z + HALF])]; const lo = a.map((q, k) => Math.ceil(Math.min(q, b[k]) / gap[k]) * gap[k]); const hi = a.map((q, k) => Math.max(q, b[k]));
    for (let p = lo[0]; p < hi[0]; p += gap[0]) for (let q = lo[1]; q < hi[1]; q += gap[1]) for (let r = lo[2]; r < hi[2]; r += gap[2]) out.push(p + from[0], q + from[1], r + from[2]);
  });
}
function cloudOf(out, name = '', radius = true) {
  if (!out.length) return { name };
  const count = out.length / 3;
  return setOf(pointsPart(count, new Map([['position', attrOf('POINT', 'VECTOR', Float64Array.from(out))], ...(radius ? [['radius', attrOf('POINT', 'VALUE', new Float64Array(count).fill(0.05))]] : [])])), name);
}
const inVolume = (n) => ({ Points: deep(n.geo('Volume'), (set) => { const out = []; for (const { grid } of set.volume?.grids ?? []) if (grid.gridType === 'VALUE') scatter(n, grid, out); return cloudOf(out, set.name); }) });
const inGrid = (n) => { const out = []; const grid = n.grid('Grid'); if (grid) scatter(n, grid, out); return { Points: cloudOf(out, '', false) }; };

export const volumeNodes = {
  [`${G}VolumeCube`]: volumeCube, [`${G}MeshToVolume`]: meshToVolume, [`${G}MeshToDensityGrid`]: meshToDensity, [`${G}MeshToSDFGrid`]: meshToSDF, [`${G}PointsToVolume`]: pointsToVolume, [`${G}PointsToSDFGrid`]: pointsToSDF,
  [`${G}SDFGridBoolean`]: sdfBoolean, [`${G}VolumeToMesh`]: volumeToMesh, [`${G}GridToMesh`]: gridToMesh, [`${G}SampleGrid`]: sampleGrid, [`${G}SampleGridIndex`]: sampleIndex, [`${G}GridInfo`]: gridInfo,
  [`${G}GetNamedGrid`]: getNamed, [`${G}StoreNamedGrid`]: storeNamed, [`${G}DistributePointsInVolume`]: inVolume, [`${G}DistributePointsInGrid`]: inGrid,
};
