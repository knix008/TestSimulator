// Points in OpenVDB files, the motion blur of volumes, and the render settings of .blend files: against what Blender 4.5.15 wrote and rendered
// (volumemotion.data.js).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { Matrix4 } from 'three';
import { importBlendScene } from '../../src/core/blendscene.js';
import { addObject, createDocument, defaultCamera, defaultMaterial, deserialize, serialize } from '../../src/core/doc.js';
import { uvSphereMesh } from '../../src/core/mesh.js';
import { buildRenderScene, motionOf, renderImage } from '../../src/core/pathtracer.js';
import { CLOUD_FORMATS, cloudSequence, particleSequence } from '../../src/core/simexport.js';
import { sceneVolumes, simCache } from '../../src/core/simulation.js';
import { denseGrid, indexToWorld, isPoints, readVDB, writeVDB } from '../../src/core/vdb.js';
import { pointGrid } from '../../src/core/vdbpoints.js';
import { blockToMesh, blockOfGrids, fileVolume, forgetVolumeFiles, gridList, putVolumeFile, velocityField, volumeBlock, volumeGrids, volumeLines } from '../../src/core/volumeobj.js';
import { ballFor, particleGrid, pointAttributes, volumePoints } from '../../src/core/volumepoints.js';
import { BLURRED, RENDER_LOOK, SPRAY } from './volumemotion.data.js';

const near = (a, b, e = 1e-5, text = '') => assert.ok(Math.abs(a - b) <= e, `${text} ${a} should be ${b}`);
const sprayFile = () => new Uint8Array(gunzipSync(Buffer.from(SPRAY.file, 'base64')));
function scene(files, change = {}, place = {}) {
  const doc = createDocument();
  forgetVolumeFiles();
  for (const [path, grids] of Object.entries(files)) putVolumeFile(path, grids instanceof Uint8Array ? grids : writeVDB(grids));
  const obj = addObject(doc, { type: 'VOLUME', name: 'V', data: { ...fileVolume(Object.keys(files)[0]), ...change }, ...place });
  return { doc, obj };
}
const cloudOf = (n, more = {}) => ({ position: Float32Array.from({ length: n * 3 }, (_, i) => Math.sin(i * 12.9898) * 2), ...more });

describe('points in OpenVDB files', () => {
  test('a liquid bake of the witness: every point, its velocity and life, where the program itself has them', () => {
    const [grid] = readVDB(sprayFile()).grids;
    assert.ok(isPoints(grid));
    assert.equal(grid.points.count, SPRAY.count);
    const speed = grid.points.attributes.find((a) => a.name === 'particles_velocity_secondary');
    const at = (i) => indexToWorld(grid.transform, [0, 1, 2].map((k) => grid.points.position[i * 3 + k]));
    // The file counts from the domain's corner, two units below its middle; the program keeps speeds a frame, half as many as the file's grid units.
    for (const [i, place] of SPRAY.some) at(i).forEach((x, k) => near(x - 2, place[k], 1e-6, `point ${i}`));
    const share = SPRAY.some[0][2][2] / speed.data[2];
    for (const [i, , v] of SPRAY.some) for (let k = 0; k < 3; k++) near(speed.data[i * 3 + k] * share, v[k], 1e-5, `speed ${i}`);
  });
  test('points are written and read again in every compression, with their attributes and groups', () => {
    const n = 3000;
    const set = pointGrid({ ...cloudOf(n), attributes: [{ name: 'id', type: 'int32', data: Int32Array.from({ length: n }, (_, i) => i) }, { name: 'Cd', type: 'vec3s', data: Float32Array.from({ length: n * 3 }, (_, i) => (i % 7) / 7) }], groups: { odd: Uint8Array.from({ length: n }, (_, i) => i % 2) } });
    const voxel = set.transform.matrix.elements[0];
    for (const compression of ['BLOSC', 'ZIP', 'NONE']) {
      const [g] = readVDB(writeVDB([set], { compression })).grids;
      assert.equal(g.error, undefined);
      assert.equal(g.points.count, n);
      const id = g.points.attributes.find((a) => a.name === 'id').data;
      const color = g.points.attributes.find((a) => a.name === 'Cd').data;
      assert.equal(new Set(id).size, n);
      for (let q = 0; q < n; q += 7) {
        for (let k = 0; k < 3; k++) { near(g.points.position[q * 3 + k] * voxel, cloudOf(n).position[id[q] * 3 + k], voxel / 60000, 'place'); near(color[q * 3 + k], ((id[q] * 3 + k) % 7) / 7, 1e-6); }
        assert.equal(g.points.groups.odd[q], id[q] % 2);
      }
    }
  });
  test('a volume shows its points: count, box, radius and colour from the file or from the settings, an even share above the most', () => {
    const n = 500;
    const grid = pointGrid({ ...cloudOf(n), voxel: 0.5, attributes: [{ name: 'pscale', type: 'float', data: new Float32Array(n).fill(0.07) }, { name: 'heat', type: 'float', data: new Float32Array(n).fill(0.2) }, { name: 'Cd', type: 'vec3s', data: new Float32Array(n * 3).fill(0.25) }] });
    const { doc, obj } = scene({ 'p.vdb': [grid] });
    const [line] = gridList(obj.data, 1);
    assert.deepEqual([line.points, line.count, line.range], [true, n, null]);
    assert.deepEqual(pointAttributes(obj.data, 1, 1), ['pscale', 'heat']);
    const cloud = volumePoints(obj, 1);
    assert.equal(cloud.count, n);
    near(cloud.radius[3], 0.07);
    near(cloud.colour[5], 0.25);
    Object.assign(obj.data, { pointSize: 'heat', pointScale: 2, pointColour: 'NONE' });
    near(volumePoints(obj, 1).radius[0], 0.4);
    assert.equal(volumePoints(obj, 1).colour, null);
    obj.data.pointSize = 'NONE';
    near(volumePoints(obj, 1).radius[0], 0.25, 1e-6, 'a quarter of a voxel, twice');
    obj.data.pointRadius = 0.3;
    near(volumePoints(obj, 1).radius[0], 0.6);
    obj.data.pointsMost = 100;
    assert.deepEqual([volumePoints(obj, 1).count, volumePoints(obj, 1).total], [100, n]);
    assert.equal(volumeBlock(doc, obj), null, 'points are no fog');
    assert.equal(sceneVolumes(doc).length, 0);
    const lines = volumeLines(doc, obj);
    assert.equal(lines.length, 24);
    assert.ok(Math.max(...lines.map((p) => p[0])) > 2, 'their box');
    obj.data.pointsShown = false;
    assert.equal(volumePoints(obj, 1), null);
    assert.equal(volumePoints(deserialize(serialize({ ...doc, objects: [{ ...obj, data: { kind: 'FILE', path: 'p.vdb' } }] })).objects[0], 1).count, n, 'a volume from before these settings');
  });
  test('points are rendered as balls of the right size, place and colour', () => {
    for (const n of [12, 4001, 20001]) { const { verts, faces } = ballFor(n); let v = 0; for (const [a, b, c] of faces) { const [p, q, r] = [verts[a], verts[b], verts[c]]; v += (p[0] * (q[1] * r[2] - q[2] * r[1]) + p[1] * (q[2] * r[0] - q[0] * r[2]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6; } near(v, (4 / 3) * Math.PI, 1e-6); }
    const grid = pointGrid({ position: Float32Array.of(-1, 0, 0, 1, 0, 0), voxel: 0.1, attributes: [{ name: 'radius', type: 'float', data: Float32Array.of(0.5, 0.25) }, { name: 'Cd', type: 'vec3s', data: Float32Array.of(1, 0, 0, 0, 1, 0) }] });
    const { doc, obj } = scene({ 'p.vdb': [grid] }, {}, { scale: [2, 2, 2] });
    const mat = { ...defaultMaterial(), baseColor: [1, 1, 1] };
    doc.materials.push(mat);
    obj.materials = [mat.id];
    const made = buildRenderScene(doc);
    assert.equal(made.triMat.length, 640);
    const xs = Array.from(made.positions).filter((_, i) => i % 3 === 0);
    near(Math.min(...xs), -3, 0.03);
    near(Math.max(...xs), 2.5, 0.03);
    assert.deepEqual([...made.vertexColors.slice(0, 3), ...made.vertexColors.slice(-3)], [1, 0, 0, 0, 1, 0]);
    Object.assign(doc.render, { width: 40, height: 10, percent: 100, samples: 8, bounces: 2 });
    doc.world = { ...doc.world, color: [1, 1, 1], strength: 1 };
    doc.activeCamera = addObject(doc, { type: 'CAMERA', name: 'C', location: [0, 0, 10], data: { ...defaultCamera(), kind: 'ORTHO', orthoScale: 8 } }).id;
    const image = renderImage(buildRenderScene(doc), { samples: 8 });
    const at = (x) => [...image.data.slice((5 * 40 + x) * 4, (5 * 40 + x) * 4 + 3)];
    assert.ok(at(10)[0] > 0.2 && at(10)[0] > 4 * at(10)[1], `red on the left: ${at(10)}`);
    assert.ok(at(30)[1] > 0.2 && at(30)[1] > 4 * at(30)[0], `green on the right: ${at(30)}`);
  });
  test('particle systems and liquids are written as points, and a volume without changes gives its points on', () => {
    assert.deepEqual(CLOUD_FORMATS, ['PLY', 'VDB']);
    const doc = createDocument();
    const emitter = addObject(doc, { type: 'MESH', name: 'E', data: uvSphereMesh(1, 8, 6) });
    emitter.particles = [{ id: 'p', name: 'Dust', kind: 'EMITTER', count: 40, frameStart: 1, frameEnd: 5, lifetime: 30, size: 0.06, seed: 3, velocityNormal: 1, physics: 'NEWTON' }];
    const files = particleSequence(doc, emitter, 0, { start: 8, end: 9, format: 'VDB' });
    assert.match(files[0].name, /_0008\.vdb$/);
    const [g] = readVDB(files[1].bytes).grids;
    assert.equal(g.name, 'Dust');
    assert.equal(g.points.count, 40);
    const of = (name) => g.points.attributes.find((a) => a.name === name)?.data;
    near(of('pscale')[0], 0.06);
    assert.equal(new Set(of('id')).size, 40);
    assert.ok(of('velocity').length === 120 && of('age').every((x) => x >= 4 - 1e-4 && x <= 8 + 1e-4));
    assert.match(particleSequence(doc, emitter, 0, { start: 8, end: 8 })[0].name, /\.ply$/, 'as before without a format');
    const domain = { id: 'liq', name: 'L', fluid: {} };
    simCache.set('liq', { kind: 'LIQUID', start: 1, end: 1, frames: { 1: { particles: [[0, 0, 0], [1, 0, 0]], speeds: Float32Array.of(0, 0, 1, 0, 0, 2), foam: [[0, 1, 0, 1]] } } });
    const [liquid] = readVDB(cloudSequence(domain, { format: 'VDB' })[0].bytes).grids;
    simCache.delete('liq');
    assert.equal(liquid.points.count, 3);
    assert.equal(liquid.points.groups.foam.reduce((a, b) => a + b), 1);
    const back = scene({ 'p.vdb': [particleGrid([[0, 0, 0], [1, 2, 3]])] });
    assert.equal(volumeGrids(back.doc, back.obj)[0].points.count, 2);
  });
});

describe('motion blur of volumes', () => {
  const N = [64, 16, 16];
  const cells = N[0] * N[1] * N[2];
  const matrix = new Matrix4().makeScale(0.125, 0.125, 0.125);
  const fog = Float32Array.from({ length: cells }, (_, c) => Number(c % 64 >= 24 && c % 64 < 40));
  const flow = (f) => { const out = new Float32Array(cells * 3); for (let c = 0; c < cells; c++) out[c * 3] = f(c % 64); return out; };
  const file = (f) => [denseGrid({ name: 'density', data: fog, n: N, origin: [-32, -8, -8], matrix }), denseGrid({ name: 'velocity', type: 'vec3s', data: flow(f), n: N, origin: [-32, -8, -8], matrix })];
  const set = (blur, data = {}, f = () => 2, place = {}) => {
    const s = scene({ 'm.vdb': file(f) }, { colour: [0, 0, 0], ...data }, place);
    s.doc.fps = 24;
    Object.assign(s.doc.render, { width: 64, height: 2, percent: 100, samples: 200, bounces: 0 });
    s.doc.world = { ...s.doc.world, color: [1, 1, 1], strength: 1 };
    if (blur) s.doc.render.motionBlur = { enabled: true, shutter: 0.5, position: 'CENTER', ...blur };
    s.doc.activeCamera = addObject(s.doc, { type: 'CAMERA', name: 'C', location: [0, 0, 10], data: { ...defaultCamera(), kind: 'ORTHO', orthoScale: 8 } }).id;
    return s;
  };
  const shades = ({ doc }) => {
    const { data } = renderImage(buildRenderScene(doc, { motion: motionOf(doc) }), { samples: doc.render.samples });
    return Array.from({ length: 16 }, (_, i) => { let sum = 0; for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) sum += data[(y * 64 + i * 4 + x) * 4]; return sum / 8; });
  };
  const like = (made, name) => made.forEach((x, i) => near(x, BLURRED[name][i], 0.05, `${name}, column ${i}:`));
  test('a box of fog that moves is blurred as in the witness, for every shutter position, unit and scale', () => {
    const second = { velocityUnit: 'SECOND', velocityScale: 24 };
    for (const [name, blur, data] of [['still', null], ['center', {}], ['start', { position: 'START' }], ['end', { position: 'END' }], ['s1', { shutter: 1 }], ['end25', { shutter: 0.25, position: 'END' }], ['scale2', {}, { velocityScale: 2 }], ['second', {}, second], ['second2', { shutter: 2 }, second], ['secend', { position: 'END' }, second]]) like(shades(set(blur, data)), name);
  });
  test('a flow that changes from place to place, and a volume that is made smaller', () => {
    const shear = (i) => (i - 31.5) / 16;
    like(shades(set({ shutter: 1 }, {}, shear)), 'shear');
    like(shades(set({}, { velocityScale: 2 }, shear)), 'shear2');
    like(shades(set({}, {}, undefined, { scale: [0.5, 0.5, 0.5] })), 'obj2');
  });
  test('the velocity grid is chosen by name, found by its usual names, or put together from one grid for each way', () => {
    const n = [2, 2, 2];
    const block = (fields) => ({ n, fields });
    const three = new Float32Array(24).fill(1);
    const one = (x) => new Float32Array(8).fill(x);
    assert.equal(velocityField(block({ vel: three })), three);
    assert.equal(velocityField(block({ flow: three })), null);
    assert.equal(velocityField(block({ flow: three }), 'flow'), three);
    assert.deepEqual([...velocityField(block({ v_x: one(1), v_y: one(2), v_z: one(3) })).slice(0, 6)], [1, 2, 3, 1, 2, 3]);
    assert.deepEqual([...velocityField(block({ velocityx: one(1), velocityy: one(2), velocityz: one(3) })).slice(0, 3)], [1, 2, 3]);
  });
  test('without motion blur, or a velocity, nothing about a render changes', () => {
    const { doc } = set(null);
    assert.deepEqual(createDocument().render.motionBlur, { enabled: false, shutter: 0.5, position: 'CENTER' });
    assert.equal(motionOf(doc), null);
    const still = set({}, {}, () => 0).doc;
    still.render.samples = 4;
    const plain = renderImage(buildRenderScene(still), { samples: 4 }).data;
    assert.equal(buildRenderScene(still, { motion: motionOf(still) }).moving, false);
    assert.deepEqual(renderImage(buildRenderScene(still, { motion: motionOf(still) }), { samples: 4 }).data, plain, 'the very same numbers');
    const moving = set({}).doc;
    assert.equal(buildRenderScene(moving, { motion: motionOf(moving) }).moving, true);
    assert.equal(buildRenderScene(moving).moving, false, 'the view does not blur');
    delete moving.render.motionBlur;
    assert.equal(motionOf(moving), null, 'a document from before');
  });
  test('baked smoke is blurred by its own air, in units a second', () => {
    const doc = createDocument();
    const obj = addObject(doc, { type: 'MESH', name: 'S', data: uvSphereMesh(1, 8, 6) });
    obj.smoke = { density: 1 };
    doc.render.motionBlur = { enabled: true, shutter: 0.5, position: 'START' };
    const air = { n: [2, 2, 2], min: [-1, -1, -1], cell: [1, 1, 1], velocity: new Float32Array(24).fill(48) };
    simCache.set(obj.id, { kind: 'SMOKE', start: 1, end: 1, min: [-1, -1, -1], max: [1, 1, 1], n: [4, 4, 4], frames: { 1: { density: new Uint8Array(64).fill(200), air } } });
    const [v] = sceneVolumes(doc, { motion: motionOf(doc) });
    simCache.delete(obj.id);
    near(v.blur.field[0], (48 * 0.5) / doc.fps);
    assert.equal(v.blur.offset, 0);
  });
});

describe('render settings of a .blend file', () => {
  const open = (doc) => importBlendScene(doc, new Uint8Array(brotliDecompressSync(Buffer.from(RENDER_LOOK, 'base64'))));
  test('the denoiser of render and view, the shutter, and a volume\'s velocity settings come along', () => {
    const doc = createDocument();
    const [volume] = open(doc);
    assert.equal(doc.render.denoise, true);
    assert.deepEqual(doc.render.denoising, { method: 'NEURAL', passes: 'ALBEDO', prefilter: 'FAST', quality: 'BALANCED', device: 'GPU', viewport: { enabled: true, method: 'NEURAL', passes: 'NONE', prefilter: 'NONE', quality: 'HIGH', startSample: 7 } });
    assert.deepEqual(doc.render.motionBlur, { enabled: true, shutter: 1.25, position: 'END' });
    assert.deepEqual([volume.data.velocityGrid, volume.data.velocityUnit, volume.data.velocityScale], ['velocity', 'SECOND', 3]);
  });
  test('settings that were already changed in the document stay as they are', () => {
    const doc = createDocument();
    doc.render.denoising.quality = 'FAST';
    doc.render.motionBlur.shutter = 0.2;
    open(doc);
    assert.equal(doc.render.denoising.quality, 'FAST');
    assert.equal(doc.render.denoising.passes, 'ALBEDO_NORMAL');
    assert.deepEqual(doc.render.motionBlur, { enabled: false, shutter: 0.2, position: 'CENTER' });
  });
});

describe('volume to mesh, as the witness makes it', () => {
  /** Fog that fades from the middle of a ball of 10 voxels. */
  const ball = () => { const n = 24; const f = Float32Array.from({ length: n ** 3 }, (_, c) => Math.max(0, 1 - Math.hypot((c % n) - 11.5, (Math.floor(c / n) % n) - 11.5, Math.floor(c / n / n) - 11.5) / 10)); return blockOfGrids([denseGrid({ name: 'density', data: f, n: [n, n, n], matrix: new Matrix4().makeScale(0.1, 0.1, 0.1) })]); };
  const edges = (mesh) => { const held = new Map(); for (const f of mesh.faces) f.forEach((a, i) => { const b = f[(i + 1) % f.length]; const key = a < b ? `${a},${b}` : `${b},${a}`; held.set(key, (held.get(key) ?? 0) + 1); }); return [...held.values()]; };
  test('adaptivity joins what is nearly flat and leaves no hole or pinched edge', () => {
    const counts = [0, 0.1, 0.3, 0.8].map((adaptivity) => { const mesh = blockToMesh(ball(), { threshold: 0.3, adaptivity }); assert.ok(edges(mesh).every((n) => n === 2), `adaptivity ${adaptivity}: two faces at every edge`); return mesh.faces.length; });
    assert.ok(counts[0] > counts[1] && counts[1] > counts[2] && counts[2] >= counts[3], counts.join());
  });
  test('a voxel size of its own moves the surface by half of what the voxels differ', () => {
    const middle = (mesh) => { const x = mesh.verts.map((v) => v[0]); return (Math.min(...x) + Math.max(...x)) / 2; };
    const plain = middle(blockToMesh(ball(), { threshold: 0.3 }));
    near(middle(blockToMesh(ball(), { threshold: 0.3, size: 0.1 })) - plain, 0, 0.01);
    near(middle(blockToMesh(ball(), { threshold: 0.3, size: 0.2 })) - plain, 0.05, 0.03);
  });
});
