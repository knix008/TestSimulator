// Volume objects and OpenVDB files. Files written by Blender are read and compared with what its own reader says of them (volumes.data.js); files written here are
// read again. Numbers of meshes ↔ volumes come from Blender 4.5.15's modifiers on the same shapes.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { deflateSync, gunzipSync, inflateSync, zstdCompressSync } from 'node:zlib';
import { Matrix4, Vector3 } from 'three';
import { createDocument, addObject, deserialize, evaluatedMesh, serialize } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { uvSphereMesh } from '../../src/core/mesh.js';
import { MODIFIERS, createModifier } from '../../src/core/modifiers.js';
import { addLink, createNode } from '../../src/core/nodes.js';
import { canRun, run } from '../../src/core/ops.js';
import { blosclzBlock, deflateZlib, lz4Block, lz4Pack } from '../../src/core/packers.js';
import { sceneVolumes, simCache } from '../../src/core/simulation.js';
import { activeBox, activeCount, activeRange, bloscCompress, bloscDecompress, denseGrid, gridAccessor, indexToWorld, readVDB, toHalf, worldToIndex, writeVDB } from '../../src/core/vdb.js';
import {
  blockOfGrids, blockToMesh, displaceBlock, fileVolume, forgetVolumeFiles, gridList, meshToBlock, pathNumber, pathOfFrame, putVolumeFile, sequenceFrame, smokeGrids, volumeBlock, volumeContent, volumeGrids, volumeLines, volumePath, volumePaths, wantedFiles,
} from '../../src/core/volumeobj.js';
import { FILES } from './volumes.data.js';

const bytesOf = (name) => new Uint8Array(gunzipSync(Buffer.from(FILES[name].data, 'base64')));
const near = (a, b, e = 1e-6, text = '') => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${text} ${a} should be ${b}`);

function compare(file, name) {
  for (const g of file.grids) {
    const w = FILES[name].grids[g.name];
    assert.equal(g.error, undefined, g.error);
    assert.equal(g.class, w.cls);
    assert.equal(activeCount(g), w.count, `${g.name}: active voxels`);
    const box = activeBox(g);
    if (box) assert.deepEqual([box.min, box.max], w.box);
    const at = gridAccessor(g);
    for (const [c, value] of w.pts) [value].flat().forEach((v, k) => near(at(...c, k), v, 1e-7, `${g.name} at ${c}`));
    const back = worldToIndex(g.transform);
    for (const [p, q] of w.world) { const r = indexToWorld(g.transform, p); const o = back(...r, []); for (let k = 0; k < 3; k++) { near(r[k], q[k], 1e-9); near(o[k], p[k], 1e-9); } }
  }
  return file;
}

// A blob of numbers for files of our own.
const N = [20, 13, 9];
const blob = Float32Array.from({ length: N[0] * N[1] * N[2] }, (_, c) => { const [i, j, k] = [c % N[0], Math.floor(c / N[0]) % N[1], Math.floor(c / (N[0] * N[1]))]; return Math.max(0, 1 - Math.hypot(i - 9, j - 6, k - 4) / 6); });

describe('OpenVDB files', () => {
  test('files written by Blender are read value for value: float, half, vector, whole number, switch, level set, tiles and a frustum', () => {
    const { grids, version, meta } = compare(readVDB(bytesOf('types')), 'types');
    assert.equal(version, 224);
    assert.equal(meta.by, 'witness');
    assert.deepEqual(grids.map((g) => [g.name, g.type, g.half]), [['density', 'float', false], ['halfs', 'float', true], ['vel', 'vec3s', true], ['count', 'int32', false], ['flag', 'bool', false]]);
    const [ls] = compare(readVDB(bytesOf('levelset')), 'levelset').grids;
    assert.ok(gridAccessor(ls)(0, 0, 0) < 0 && gridAccessor(ls)(50, 0, 0) > 0);
    const [tiles] = compare(readVDB(bytesOf('tiles')), 'tiles').grids;
    assert.ok(tiles.tiles.length && tiles.transform.frustum);
  });
  test('zip-compressed files of the fluid cache are read', () => {
    const { grids } = compare(readVDB(bytesOf('zip')), 'zip');
    assert.deepEqual(grids.map((g) => g.flags), [3, 2, 2, 2, 2]);
    assert.ok(grids.some((g) => g.name === 'density' && activeRange(g)[1] > 0));
  });
  test('files of versions 222 and 223 are read, and others refused by number', () => {
    const bytes = bytesOf('types');
    for (const v of [222, 223]) { bytes[8] = v; compare(readVDB(bytes), 'types'); }
    bytes[8] = 221;
    assert.throws(() => readVDB(bytes), /221/);
    assert.throws(() => readVDB(new Uint8Array(40)), /not an OpenVDB/);
    assert.throws(() => readVDB(bytesOf('types').subarray(0, 300)), /cut short|type/);
  });
  test('what is written comes back the same in every compression, exactly or as half floats', () => {
    for (const name of ['types', 'levelset', 'tiles']) for (const compression of ['BLOSC', 'ZIP', 'NONE']) compare(readVDB(writeVDB(readVDB(bytesOf(name)).grids, { compression })), name);
    const grid = denseGrid({ name: 'density', data: blob, n: N, origin: [-5, 8, -100] });
    const [half] = readVDB(writeVDB([grid], { half: true })).grids;
    assert.equal(half.half, true);
    const [a, b] = [gridAccessor(grid), gridAccessor(half)];
    for (let x = -5; x < 15; x++) near(b(x, 14, -96), a(x, 14, -96), 5e-4);
    assert.deepEqual(writeVDB([grid]), writeVDB([grid]), 'the same grids give the same bytes');
  });
  test('every type of grid is written and read: numbers, vectors, whole numbers, switches and masks', () => {
    const whole = blob.map((x) => Math.round(x * 100));
    const three = Float32Array.from({ length: blob.length * 3 }, (_, i) => blob[Math.floor(i / 3)] * ((i % 3) - 1));
    const grids = [['float', blob], ['double', blob], ['int32', whole], ['int64', whole.map((x) => x * 4096)], ['bool', whole.map((x) => (x > 30 ? 1 : 0))], ['mask', whole.map((x) => (x > 30 ? 1 : 0))], ['vec3s', three], ['vec3d', three], ['vec3i', three.map((x) => Math.round(x * 50))]]
      .map(([type, data]) => denseGrid({ name: type, type, data, n: N, matrix: new Matrix4().makeRotationX(0.4).setPosition(1, 2, 3) }));
    const file = readVDB(writeVDB([...grids, { ...grids[0] }], { compression: 'ZIP' }));
    assert.equal(file.grids.length, 10, 'two grids may have one name');
    grids.forEach((g, i) => {
      const [a, b] = [gridAccessor(g), gridAccessor(file.grids[i])];
      assert.equal(file.grids[i].type, g.type);
      assert.equal(activeCount(file.grids[i]), activeCount(g));
      for (let x = 0; x < 20; x++) for (let k = 0; k < g.kind.wide; k++) assert.equal(b(x, 6, 4, k), a(x, 6, 4, k));
    });
  });
  test('Blosc buffers: LZ4, zlib, Zstandard and BloscLZ, shuffled, split and whole', () => {
    const plain = new Uint8Array(Float32Array.from({ length: 2048 }, (_, i) => Math.sin(i / 50)).buffer);
    assert.deepEqual(bloscDecompress(bloscCompress(plain, 4)), plain);
    const shuffled = new Uint8Array(plain.length);
    for (let i = 0; i < plain.length; i++) shuffled[(i % 4) * 2048 + (i >> 2)] = plain[i];
    const make = (codec, streams, flags) => {
      const out = Buffer.alloc(20 + streams.reduce((n, s) => n + 4 + s.length, 0));
      out.set([2, 1, (codec << 5) | flags, 4]);
      [plain.length, plain.length, out.length, 20].forEach((x, i) => out.writeUInt32LE(x, 4 + i * 4));
      let at = 20;
      for (const s of streams) { out.writeUInt32LE(s.length, at); out.set(s, at + 4); at += 4 + s.length; }
      return new Uint8Array(out);
    };
    const parts = [0, 1, 2, 3].map((k) => shuffled.subarray(k * 2048, (k + 1) * 2048));
    assert.deepEqual(bloscDecompress(make(3, parts.map((p) => deflateSync(p)), 1)), plain);
    assert.deepEqual(bloscDecompress(make(1, parts.map(lz4Pack), 1)), plain);
    if (zstdCompressSync) assert.deepEqual(bloscDecompress(make(4, [zstdCompressSync(shuffled)], 1 | 16)), plain);
    // "abcd" twice over, then a long run: 4 literals, a match of 4 from 4 back, one of 20 from 1 back.
    const lz = Uint8Array.from([3, 97, 98, 99, 100, (2 << 5) | 0, 3, (7 << 5) | 0, 11, 0]);
    assert.equal(Buffer.from(blosclzBlock(lz, 28)).toString(), `abcdabcd${'d'.repeat(20)}`);
    // Shuffled by bits: the first bit of every number, then the second; what is no multiple of eight numbers stays as it was.
    const bits = new Uint8Array(plain.length);
    for (let i = 0; i < 2048; i++) for (let b = 0; b < 32; b++) if ((plain[i * 4 + (b >> 3)] >> (b & 7)) & 1) bits[b * 256 + (i >> 3)] |= 1 << (i & 7);
    assert.deepEqual(bloscDecompress(make(1, [lz4Pack(bits)], 4 | 16)), plain);
    const odd = plain.slice(0, 2044 * 4);
    const whole = make(1, [lz4Pack(odd)], 4 | 16);
    new DataView(whole.buffer).setUint32(4, odd.length, true);
    new DataView(whole.buffer).setUint32(8, odd.length, true);
    assert.deepEqual(bloscDecompress(whole), odd);
  });
  test('the compressors: LZ4 and zlib streams unpack to what went in, damaged ones are refused', () => {
    for (const data of [new Uint8Array(0), Uint8Array.of(1, 2, 3), new Uint8Array(70000), Uint8Array.from({ length: 5000 }, (_, i) => (i * i * 31) >> 3)]) {
      assert.deepEqual(new Uint8Array(inflateSync(deflateZlib(data))), data);
      assert.deepEqual(lz4Block(lz4Pack(data), data.length), data);
    }
    assert.ok(deflateZlib(new Uint8Array(70000)).length < 700);
    assert.throws(() => lz4Block(Uint8Array.of(0x10, 1, 9, 9), 40), /damaged/);
  });
  test('half floats round to the nearest, ties to even', () => {
    assert.deepEqual([0, 1, -2, 65504, 1e9, 2 ** -24, 1 + 2 ** -11, 1 + 3 * 2 ** -11, 6.1e-5].map(toHalf), [0, 0x3c00, 0xc000, 0x7bff, 0x7c00, 1, 0x3c00, 0x3c02, 0x3ff]);
  });
});

const box = (name = 'density', type = 'float', value = 1, matrix = new Matrix4(), n = 4) => denseGrid({ name, type, data: new Float32Array(n ** 3).fill(value), n: [n, n, n], matrix });
function fileDoc(files, change = {}) {
  const doc = createDocument();
  doc.objects = [];
  forgetVolumeFiles();
  for (const [path, grids] of Object.entries(files)) putVolumeFile(path, writeVDB(grids));
  const obj = addObject(doc, { type: 'VOLUME', name: 'V', data: { ...fileVolume(Object.keys(files)[0]), ...change } });
  return { doc, obj };
}

describe('volume objects', () => {
  test('a sequence shows the same file as in Blender at each frame, in all four modes', () => {
    // [mode, start, duration, offset, what frames -4 … 15 show], from volume.grids.frame.
    const n = null;
    for (const [sequenceMode, frameStart, frameDuration, frameOffset, shown] of [
      ['CLIP', 3, 4, 1, [n, n, n, n, n, n, n, 2, 3, 4, 5, n, n, n, n, n, n, n, n, n]], ['EXTEND', -2, 3, 2, [3, 3, 3, 4, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5]],
      ['REPEAT', 3, 4, 1, [3, 4, 5, 2, 3, 4, 5, 2, 3, 4, 5, 2, 3, 4, 5, 2, 3, 4, 5, 2]], ['PING_PONG', 1, 5, 0, [4, 5, 4, 3, 2, 1, 2, 3, 4, 5, 4, 3, 2, 1, 2, 3, 4, 5, 4, 3]], ['PING_PONG', 3, 4, 1, [3, 2, 3, 4, 5, 4, 3, 2, 3, 4, 5, 4, 3, 2, 3, 4, 5, 4, 3, 2]],
    ]) assert.deepEqual(shown.map((_, i) => sequenceFrame({ sequenceMode, frameStart, frameDuration, frameOffset }, i - 4)), shown, sequenceMode);
    assert.equal(pathOfFrame('C:\\a12\\s_0007.vdb', 123), 'C:\\a12\\s_0123.vdb');
    assert.equal(pathNumber('/x9/smoke.vdb'), null);
    const data = { ...fileVolume('s_0004.vdb'), isSequence: true, frameDuration: 3, frameOffset: 3 };
    assert.deepEqual(volumePaths(data), ['s_0004.vdb', 's_0005.vdb', 's_0006.vdb']);
    assert.equal(volumePath(data, 2), 's_0005.vdb');
    assert.equal(volumePath(data, 9), null);
  });
  test('a file that is not here yet is asked for, and shown once it is', () => {
    const { doc, obj } = fileDoc({});
    obj.data.path = '/far/a.vdb';
    assert.equal(sceneVolumes(doc).length, 0);
    assert.ok(wantedFiles.has('/far/a.vdb'));
    putVolumeFile('/far/a.vdb', writeVDB([box()]));
    assert.equal(sceneVolumes(doc).length, 1);
    putVolumeFile('/far/a.vdb', null, 'gone');
    assert.equal(volumeContent(obj.data, 1).error, 'gone');
    assert.equal(sceneVolumes(doc).length, 0);
  });
  test('voxels fill the space from their index to the next, as in Blender, under turned and scaled objects too', () => {
    const { doc, obj } = fileDoc({ 'a.vdb': [box('density', 'float', 2, new Matrix4().makeScale(0.5, 0.5, 0.5).setPosition(1, 0, 0))] });
    const [v] = sceneVolumes(doc);
    assert.deepEqual([v.min, v.max], [[1, 0, 0], [3, 2, 2]]);
    near(v.sigma * (v.density[0] / 255), 2);
    assert.equal(v.inverse, undefined);
    obj.rotation = [0, 0, Math.PI / 4];
    obj.scale = [2, 2, 2];
    const [turned] = sceneVolumes(doc);
    assert.ok(turned.inverse);
    near(turned.max[2], 4);
    near(turned.sigma, 1, 1e-6, 'twice as large is half as dense');
    obj.data.space = 'WORLD';
    near(sceneVolumes(doc)[0].sigma, 2);
  });
  test('a material reads every grid of the file by its name', () => {
    const { doc, obj } = fileDoc({ 'a.vdb': [box('density', 'float', 3), box('temperature', 'float', 900), denseGrid({ name: 'tint', type: 'vec3s', data: Float32Array.from({ length: 192 }, (_, i) => [0.1, 0.2, 0.7][i % 3]), n: [4, 4, 4] })] });
    const node = createNode('VOLUME_PRINCIPLED', 0, 0, { color_attribute: 'tint', Color: [1, 1, 1], Density: 2 });
    const out = createNode('OUTPUT_MATERIAL');
    doc.materials.push({ id: 'm', name: 'Fog', useNodes: true, nodes: addLink({ kind: 'SHADER', nodes: [node, out], links: [] }, node.id, 'Volume', out.id, 'Volume') });
    obj.materials = ['m'];
    const [v] = sceneVolumes(doc);
    near(v.sigma, 6);
    [0.1, 0.2, 0.7].forEach((x, k) => near(v.albedo[k], x, 1e-5));
  });
  test('large grids come as averages of whole voxels, small ones voxel by voxel', () => {
    const data = Float32Array.from({ length: 32 ** 3 }, (_, i) => (i % 2 ? 1 : 0));
    const g = denseGrid({ name: 'density', data, n: [32, 32, 32], origin: [-16, 0, 0] });
    const small = blockOfGrids([g], 64);
    assert.deepEqual([small.n, small.voxel], [[31, 32, 32], 1]);
    assert.equal(small.fields.density[0], 1);
    const large = blockOfGrids([g], 16);
    assert.equal(large.voxel, 2);
    near(large.fields.density[5 + 5 * large.n[0]], 0.5);
    const sum = (b) => b.fields.density.reduce((a, x) => a + x, 0) * b.voxel ** 3;
    near(sum(large), sum(small));
    const tiles = readVDB(bytesOf('tiles')).grids;
    assert.ok(blockOfGrids(tiles, 40), 'a frustum stands in a block of its own');
  });
  test('packed files live in the project: saved, opened, undone without copies', () => {
    const { doc, obj } = fileDoc({ 's_0001.vdb': [box()] });
    const text = Buffer.from(writeVDB([box('density', 'float', 5)])).toString('base64');
    obj.data.packed = [{ name: 's_0001.vdb', dataUrl: text }];
    forgetVolumeFiles();
    const again = deserialize(serialize(doc));
    near(sceneVolumes(again)[0].sigma, 5);
    assert.deepEqual(gridList(again.objects[0].data, 1).map((g) => [g.name, g.count, g.range]), [['density', 64, [5, 5]]]);
    const history = new History();
    history.reset(doc);
    obj.data.density = 2;
    history.push(doc, 'Density');
    assert.ok(history.current.text.length < text.length, 'the steps of undo share the file');
  });
  test('the lines in the view: bounds, the blocks of the file, its voxels, or nothing', () => {
    const { doc, obj } = fileDoc({ 'a.vdb': [box()] });
    const lines = (change) => { Object.assign(obj.data, change); return volumeLines(doc, obj).length; };
    assert.equal(lines({ wireframe: 'BOUNDS' }), 24);
    assert.equal(lines({ wireframe: 'BOXES' }), 24);
    assert.equal(lines({ wireDetail: 'FINE' }), 64 * 24);
    assert.equal(lines({ wireframe: 'POINTS' }), 64 * 6);
    assert.equal(lines({ wireframe: 'NONE' }), 0);
  });
  test('built-in shapes and old projects stay as they were', () => {
    const doc = createDocument();
    doc.objects = [];
    const obj = addObject(doc, { type: 'VOLUME', name: 'Old', data: { kind: 'SPHERE', density: 6, res: 16, scale: 4, threshold: 0.45, colour: [0.9, 0.8, 0.7], emission: [0, 0, 0], emissionStrength: 1 } });
    obj.location = [1, 0, 0];
    obj.scale = [2, 1, 1];
    const [v] = sceneVolumes(doc);
    assert.deepEqual([v.min, v.max, v.n, v.sigma, v.albedo, v.inverse], [[-1, -1, -1], [3, 1, 1], [16, 16, 16], 6, [0.9, 0.8, 0.7], undefined]);
    assert.equal(volumeLines(doc, obj).length, 24);
  });
});

// Blender's own shapes: a UV sphere of 32 × 16.
const sphere = () => uvSphereMesh(32, 16, 1);
function measure(mesh) {
  let [volume, area] = [0, 0];
  const at = (i) => new Vector3(...mesh.verts[i]);
  for (const f of mesh.faces) for (let i = 1; i < f.length - 1; i++) { const [a, b, c] = [at(f[0]), at(f[i]), at(f[i + 1])]; volume += a.dot(b.clone().cross(c)) / 6; area += b.sub(a).cross(c.sub(a)).length() / 2; }
  return { volume, area };
}
const edgesOf = (mesh) => { const m = new Map(); for (const f of mesh.faces) f.forEach((a, i) => { const b = f[(i + 1) % f.length]; const k = a < b ? `${a}_${b}` : `${b}_${a}`; m.set(k, (m.get(k) ?? 0) + 1); }); return m; };

describe('meshes and volumes', () => {
  test('Mesh to Volume fills the voxels Blender fills, with its fog', () => {
    const block = meshToBlock(sphere(), { amount: 48, band: 0.4, density: 1 });
    near(block.matrix.elements[0], 0.0721687600016594, 1e-6);
    assert.equal(block.fields.density.filter((x) => x > 0).length, 11088);
    near(block.fields.density.reduce((a, x) => a + x, 0), 5938.43, 2e-3);
  });
  test('Volume to Mesh gives Blender\'s surface: the same vertices, faces, volume and area', () => {
    const block = meshToBlock(sphere(), { amount: 48, band: 0.4, density: 1 });
    for (const [options, verts, faces, volume, area] of [[{}, 3258, 3256, 3.62253, 11.42001], [{ threshold: 0.5 }, 2274, 2272, 2.07663, 7.88155], [{ threshold: 0.5, amount: 20 }, 1262, 1260, 2.05374, 7.83178], [{ threshold: 0.5, size: 0.15 }, 528, 526, 2.00036, 7.71845]]) {
      const mesh = blockToMesh(block, options);
      const got = measure(mesh);
      assert.deepEqual([mesh.verts.length, mesh.faces.length], [verts, faces]);
      near(got.volume, volume, 6e-3);
      near(got.area, area, 4e-3);
      assert.ok([...edgesOf(mesh).values()].every((n) => n === 2), 'closed');
    }
  });
  test('adaptivity joins flat parts and keeps the surface closed', () => {
    const block = meshToBlock(sphere(), { amount: 48, band: 0.4, density: 1 });
    const [even, joined] = [0, 0.3].map((adaptivity) => blockToMesh(block, { threshold: 0.5, adaptivity }));
    assert.ok(joined.faces.length < even.faces.length / 5);
    near(measure(joined).volume, measure(even).volume, 0.08);
    assert.ok([...edgesOf(joined).values()].every((n) => n % 2 === 0));
  });
  test('a level set becomes the surface it stands for', () => {
    const mesh = blockToMesh(blockOfGrids(readVDB(bytesOf('levelset')).grids), { name: 'ls', threshold: 0 });
    // A voxel reaches from its index to the next one, so the file's sphere lies half a voxel on, as it does in Blender.
    assert.equal(mesh.verts.length, 272);
    for (const k of [0, 1, 2]) { near(Math.min(...mesh.verts.map((v) => v[k])), -0.8426, 1e-4); near(Math.max(...mesh.verts.map((v) => v[k])), 1.0926, 1e-4); }
    near(measure(mesh).volume, (4 / 3) * Math.PI, 0.08);
  });
  test('Volume Displace takes each voxel from where it came', () => {
    const block = meshToBlock(sphere(), { amount: 24, band: 0.4, density: 1 });
    const moved = displaceBlock(block, () => [block.matrix.elements[0] * 2, 0, 0], 0.3);
    const middle = (b) => { let [s, m] = [0, 0]; b.fields.density.forEach((x, c) => { s += x; m += x * (b.min[0] + (c % b.n[0])); }); return m / s; };
    near(middle(moved) - middle(block), 2, 1e-5);
    near(moved.fields.density.reduce((a, x) => a + x, 0), block.fields.density.reduce((a, x) => a + x, 0), 1e-4);
  });
  test('the three modifiers work on objects, each on its own kind, and follow what they depend on', () => {
    const doc = createDocument();
    doc.objects = [];
    const ball = addObject(doc, { type: 'MESH', name: 'Ball', data: sphere() });
    const volume = addObject(doc, { type: 'VOLUME', name: 'V', data: { ...fileVolume(''), kind: 'SPHERE', res: 16 } });
    const skin = addObject(doc, { type: 'MESH', name: 'Skin', data: sphere() });
    const ctx = { doc };
    doc.activeId = volume.id; doc.selected = [volume.id];
    assert.ok(canRun(ctx, 'object.modifier_add'));
    run(ctx, 'object.modifier_add', { type: 'SUBSURF' });
    assert.equal(volume.modifiers.length, 0, 'a mesh modifier does not go on a volume');
    run(ctx, 'object.modifier_add', { type: 'MESH_TO_VOLUME' });
    Object.assign(volume.modifiers[0], { object: ball.id, interiorBand: 0.4, voxelAmount: 48 });
    skin.modifiers.push({ ...createModifier('VOLUME_TO_MESH'), object: volume.id, threshold: 0.5 });
    ball.location = [3, 0, 0];
    volume.location = [0, 5, 0];
    const mesh = evaluatedMesh(doc, skin);
    near(mesh.verts.length, 2274, 0.005);
    near(Math.max(...mesh.verts.map((v) => v[0])), 3.79, 0.01);
    near(Math.max(...mesh.verts.map((v) => v[1])), 0.79, 0.02);
    const before = volumeBlock(doc, volume).n;
    volume.modifiers.push({ ...createModifier('VOLUME_DISPLACE'), strength: 0.5 });
    assert.ok(volumeBlock(doc, volume).n[0] > before[0]);
    skin.modifiers[0].gridName = 'nothing';
    assert.equal(evaluatedMesh(doc, skin).verts.length, 0);
    // A volume made of a mesh that is made of the volume: no end is reached, and nothing hangs.
    skin.modifiers[0].gridName = 'density';
    volume.modifiers[0].object = skin.id;
    evaluatedMesh(doc, skin);
    assert.equal(MODIFIERS.VOLUME_DISPLACE.on, 'VOLUME');
  });
});

describe('volumes out to files', () => {
  test('baked smoke is written where it is in the world, with its flame and the speed of the air', () => {
    const obj = { id: 'smoke-test', name: 'Domain', smoke: {} };
    const n = [8, 6, 4];
    const density = new Uint8Array(192).fill(51);
    const velocity = new Float32Array(192 * 3).fill(0.25);
    simCache.set(obj.id, { kind: 'SMOKE', min: [1, 2, 3], max: [5, 5, 5], n, start: 1, end: 1, frames: { 1: { density, flame: new Uint8Array(192), n, min: [1, 2, 3], max: [5, 5, 5], air: { n, min: [1, 2, 3], cell: [0.5, 0.5, 0.5], velocity } } } });
    try {
      const { grids } = readVDB(writeVDB(smokeGrids(obj, 1), { half: true }));
      assert.deepEqual(grids.map((g) => g.name), ['density', 'velocity']);
      const block = blockOfGrids(grids);
      const corner = new Vector3(...block.max).applyMatrix4(block.matrix).toArray();
      [5, 5, 5].forEach((x, k) => near(corner[k], x));
      near(block.fields.density[0], 0.2, 1e-3);
      near(block.fields.velocity[4], 0.25);
    } finally { simCache.delete(obj.id); }
  });
  test('a built-in shape and a changed file are written as they show; an unchanged file keeps its grids', () => {
    const { doc, obj } = fileDoc({ 'a.vdb': [box('density', 'double', 2), box('count', 'int32', 3)] });
    assert.deepEqual(readVDB(writeVDB(volumeGrids(doc, obj))).grids.map((g) => [g.name, g.type]), [['density', 'double'], ['count', 'int32']]);
    obj.data = { kind: 'CONSTANT', density: 1, res: 8 };
    const [g] = readVDB(writeVDB(volumeGrids(doc, obj))).grids;
    assert.equal(activeCount(g), 512);
    indexToWorld(g.transform, activeBox(g).min).forEach((x) => near(x, -1));
  });
});
