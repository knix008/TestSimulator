// Motion blur of objects, shapes and the camera: against pictures of Blender 4.5.15 (motionblur.data.js), and what the program promises of its own.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { brotliDecompressSync } from 'node:zlib';
import { BLUR_FILE, CURVES, PROFILES, ROLLING } from './motionblur.data.js';
import { createBone } from '../../src/core/armature.js';
import { addObject, createDocument, defaultMaterial, deserialize, serialize, setFrame } from '../../src/core/doc.js';
import { importBlendScene } from '../../src/core/blendscene.js';
import { createModifier } from '../../src/core/modifiers.js';
import { bakeParticles, defaultParticles } from '../../src/core/physics.js';
import { clearSimCache, defaultLiquidDomain, simCache } from '../../src/core/simulation.js';
import { addMotion, frameAt, movingScene, objectMotion, shutterTable } from '../../src/core/motion.js';
import { buildRenderScene, motionOf, renderImage } from '../../src/core/pathtracer.js';

const near = (a, b, e = 1e-5, text = '') => assert.ok(Math.abs(a - b) <= e, `${text} ${a} should be ${b}`);
const line = (keys) => Object.entries(keys).map(([f, v]) => ({ f: Number(f), v, interp: 'LINEAR' })).sort((a, b) => a.f - b.f);
/** Keys a setting, straight and going on for ever. */
function keyed(o, path, keys) {
  o.anim ??= { fcurves: {} };
  o.anim.fcurves ??= {};
  (o.anim.extrapolation ??= {});
  const put = (p, of) => { o.anim.fcurves[p] = line(Object.fromEntries(Object.entries(keys).map(([f, v]) => [f, of(v)]))); o.anim.extrapolation[p] = 'LINEAR'; };
  if (Array.isArray(Object.values(keys)[0])) [0, 1, 2].forEach((k) => put(`${path}.${k}`, (v) => v[k]));
  else put(path, (v) => v);
}
function stage(kind = 'ORTHO') {
  const doc = createDocument();
  Object.assign(doc, { objects: [], fps: 24, world: { ...doc.world, color: [1, 1, 1], strength: 1, useNodes: false }, materials: [{ ...defaultMaterial('b'), id: 'b', baseColor: [0, 0, 0], specular: 0, roughness: 1 }] });
  Object.assign(doc.render, { width: 64, height: 8, percent: 100, samples: 256, bounces: 2, filmTransparent: false, motionBlur: { enabled: true, shutter: 1, position: 'CENTER' } });
  const camera = addObject(doc, { type: 'CAMERA', name: 'c', location: [0, 0, 10], data: { kind, orthoScale: 8, lens: 45, sensor: 36, dofEnabled: false, fstop: 2.8 } });
  doc.activeCamera = camera.id;
  return { doc, camera };
}
const plate = (doc, hx = 0.5, hy = 0.5, x = 0) => addObject(doc, { type: 'MESH', name: 'p', materials: ['b'], location: [0, 0, 0], data: { verts: [[-hx + x, -hy, 0], [hx + x, -hy, 0], [hx + x, hy, 0], [-hx + x, hy, 0]], faces: [[0, 1, 2, 3]] } });
const empty = (doc, more = {}) => addObject(doc, { type: 'EMPTY', name: 'e', data: {}, location: [0, 0, 0], ...more });
function shoot(doc, frame = 10) {
  setFrame(doc, frame);
  const scene = movingScene(doc);
  scene.images = {};
  const { data } = renderImage(scene);
  return Array.from({ length: 8 }, (_, y) => Array.from({ length: 64 }, (_, x) => data[(y * 64 + x) * 4]));
}
const columns = (rows) => rows[0].map((_, x) => rows.reduce((s, r) => s + r[x], 0) / rows.length);
const middleOf = (row) => { let [s, w] = [0, 0]; row.forEach((v, x) => { s += (1 - v) * (x + 0.5); w += 1 - v; }); return s / w; };
/** The picture's columns are the witness's: each one within `worst`, all of them together within `mean`. */
function same(doc, name, { worst = 0.04, mean = 0.004 } = {}) {
  const want = PROFILES[name].split(' ').map((x) => x / 1000);
  const off = columns(shoot(doc)).map((v, x) => Math.abs(v - want[x]));
  assert.ok(Math.max(...off) <= worst, `${name}: a column is off by ${Math.max(...off)}`);
  near(off.reduce((a, b) => a + b) / 64, 0, mean, name);
}
const slide = { 0: [-10, 0, 0], 20: [10, 0, 0] };
const spin = { 0: [0, 0, -1200], 20: [0, 0, 1200] };

describe('motion blur against the witness', () => {
  test('a sliding plate: shutter time, and the shutter at the start, centre and end of the frame', () => {
    const { doc } = stage();
    const p = plate(doc);
    keyed(p, 'location', slide);
    same(doc, 'slide');
    doc.render.motionBlur.shutter = 0.5;
    same(doc, 'slide_half');
    for (const position of ['START', 'END']) { Object.assign(doc.render.motionBlur, { shutter: 1, position }); same(doc, `slide_${position}`); }
    Object.assign(doc.render.motionBlur, { position: 'CENTER' });
    p.motionBlur = { use: false };
    same(doc, 'slide_off');
  });
  test('the shutter curve: smooth and straight handles', () => {
    const { doc } = stage();
    keyed(plate(doc), 'location', slide);
    for (const [name, points] of Object.entries(CURVES)) {
      doc.render.motionBlur.curve = points.map(([x, y, handle]) => `${x},${y}${handle === 'VECTOR' ? 'v' : ''}`).join(' ');
      same(doc, `curve_${name}`);
    }
  });
  test('a rolling shutter: rows further down see the plate later', () => {
    const { doc } = stage();
    keyed(plate(doc), 'location', slide);
    for (const [name, rollingDuration] of [['roll1', 0.1], ['roll5', 0.5]]) {
      Object.assign(doc.render.motionBlur, { rolling: 'TOP', rollingDuration });
      shoot(doc).slice(2, 6).forEach((row, i) => near(middleOf(row), ROLLING[name][i + 2], 0.15, `${name} row ${i + 2}`));
    }
  });
  test('turning, stopping and zigzag ways take as many steps as the object says', () => {
    let { doc } = stage();
    let p = plate(doc, 0.25, 0.25, 2.5);
    keyed(p, 'rotation', spin);
    same(doc, 'spin1');
    p.motionBlur = { steps: 3 };
    same(doc, 'spin3');
    ({ doc } = stage());
    p = plate(doc);
    keyed(p, 'location', { 9: [-4, 0, 0], 10: [0, 0, 0], 11: [0, 0, 0] });
    same(doc, 'kink1');
    ({ doc } = stage());
    p = plate(doc, 0.25, 0.25);
    keyed(p, 'location', { 9.75: [0, 0, 0], 9.875: [3, 0, 0], 10: [0, 0, 0], 10.25: [3, 0, 0] });
    for (const steps of [1, 3]) { p.motionBlur = { steps }; same(doc, `zig${steps}`); }
  });
  test('a shape that changes is blurred, and stands at the middle of the shutter without the deformation', () => {
    const { doc } = stage();
    const p = plate(doc);
    p.data.shapeKeys = [{ name: 'a', value: 0, min: 0, max: 1, verts: p.data.verts.map(([x, y, z]) => [x + 20, y, z]) }];
    p.location = [-10, 0, 0];
    keyed(p, 'data.shapeKeys.0.value', { 0: 0, 20: 1 });
    same(doc, 'shape');
    p.motionBlur = { deform: false };
    same(doc, 'shape_off');
  });
  test('size, parents, and a parent that shears what it carries', () => {
    let { doc } = stage();
    keyed(plate(doc), 'scale', { 9: [1, 1, 1], 10: [3, 1, 1], 11: [5, 1, 1] });
    same(doc, 'scale');
    ({ doc } = stage());
    let e = empty(doc);
    plate(doc).parent = e.id;
    keyed(e, 'location', slide);
    same(doc, 'parent');
    ({ doc } = stage());
    const p = plate(doc, 0.5, 0.5, 1);
    e = empty(doc, { scale: [1.5, 0.5, 1] });
    p.parent = e.id;
    keyed(p, 'rotation', { 0: [0, 0, -400], 20: [0, 0, 400] });
    keyed(e, 'location', slide);
    same(doc, 'shear');
  });
  test('instances of a collection: the more steps of the instancer and the object count, and either can say no', () => {
    const { doc } = stage();
    const p = plate(doc, 0.25, 0.25, 2.5);
    const e = empty(doc);
    doc.collections.push({ id: 'colx', name: 'colx', parent: null, hide: false, exclude: true });
    p.collection = 'colx';
    e.data = { instanceCollection: 'colx' };
    keyed(e, 'rotation', spin);
    same(doc, 'inst1');
    e.motionBlur = { steps: 3 };
    same(doc, 'inst_owner3');
    e.motionBlur = { use: false };
    same(doc, 'inst_owner_off');
    Object.assign(e, { motionBlur: {} });
    p.motionBlur = { use: false };
    same(doc, 'inst_source_off');
  });
  test('the camera: its place and turn, its own blur off, its lens always, and neither orthographic scale nor shift', () => {
    let { doc, camera } = stage();
    plate(doc);
    keyed(camera, 'location', { 0: [-10, 0, 10], 20: [10, 0, 10] });
    same(doc, 'cam');
    camera.motionBlur = { use: false };
    same(doc, 'cam_off');
    ({ doc, camera } = stage());
    plate(doc, 0.25, 0.25, 2.5);
    keyed(camera, 'rotation', spin);
    camera.motionBlur = { steps: 3 };
    same(doc, 'camroll3');
    ({ doc, camera } = stage());
    plate(doc);
    keyed(camera, 'data.orthoScale', { 9: 4, 11: 12 });
    same(doc, 'ortho');
    ({ doc, camera } = stage('PERSP'));
    plate(doc);
    keyed(camera, 'data.lens', { 9: 15, 11: 75 });
    same(doc, 'lens');
    camera.motionBlur = { use: false };
    same(doc, 'lens_off');
    camera.motionBlur = {};
    doc.render.motionBlur.position = 'START';
    same(doc, 'lens_start');
    doc.render.motionBlur.position = 'CENTER';
    camera.data.shiftX = 0.2;
    same(doc, 'lens_shift');
    ({ doc, camera } = stage('PERSP'));
    plate(doc);
    doc.render.motionBlur.position = 'START';
    keyed(camera, 'data.shiftX', { 9: -0.4, 11: 0.4 });
    same(doc, 'shift');
  });
});

describe('what is blurred and what it costs', () => {
  test('off, or with nothing that moves, the scene is the one it always was', () => {
    const { doc } = stage();
    const p = plate(doc);
    assert.equal(movingScene(doc).shutter, undefined);
    doc.render.motionBlur.enabled = false;
    keyed(p, 'location', slide);
    setFrame(doc, 10);
    const [a, b] = [movingScene(doc), buildRenderScene(doc)];
    assert.equal(a.shutter, undefined);
    assert.deepEqual(a.positions, b.positions);
    assert.deepEqual(a.camera, b.camera);
  });
  test('an armature bends a mesh while the shutter is open: the tables hold the pose of each moment', () => {
    const { doc } = stage();
    const p = plate(doc);
    const rig = addObject(doc, { type: 'ARMATURE', name: 'rig', location: [0, 0, 0], data: { bones: [createBone('B', [0, 0, 0], [0, 1, 0])] } });
    p.data.vgroups = [{ name: 'B', w: Object.fromEntries(p.data.verts.map((_, i) => [i, 1])) }];
    p.modifiers = [Object.assign(createModifier('ARMATURE'), { object: rig.id })];
    keyed(rig, 'data.bones.0.pose.location', slide);
    setFrame(doc, 10);
    const { shutter, positions } = movingScene(doc);
    assert.ok(shutter, 'the rig moves the mesh');
    const x = (s) => shutter.positions[s * 9];
    near(x(shutter.samples - 1) - x(0), 1, 1e-4, 'one unit a frame');
    near((x(0) + x(shutter.samples - 1)) / 2, positions[0], 1e-4);
  });
  test('baked cloth goes between its frames', () => {
    const { doc } = stage();
    const p = plate(doc);
    const at = (dx) => p.data.verts.map(([x, y, z]) => [x + dx, y, z]);
    p.cloth = {};
    p.cache = { cloth: { 9: at(-1), 10: at(0), 11: at(1) } };
    setFrame(doc, 10);
    const { shutter } = movingScene(doc);
    assert.ok(shutter);
    near(shutter.positions[(shutter.samples - 1) * 9] - shutter.positions[0], 1, 1e-4);
  });
  test('particles that stand as objects fly along their way, each by its own speed', () => {
    const { doc } = stage();
    const shape = plate(doc, 0.05, 0.05);
    const from = plate(doc);
    const system = { ...defaultParticles(), id: 's', name: 'S', kind: 'EMITTER', count: 5, frameStart: 1, frameEnd: 1, lifetime: 100, randomVelocity: 0.5, size: 1, renderAs: 'OBJECT', instanceObject: shape.id };
    from.particles = [system];
    bakeParticles(doc, from, system, { start: 1, end: 20 });
    setFrame(doc, 10);
    const { shutter, places } = movingScene(doc);
    assert.ok(shutter && places.length);
    const rows = shutter.row.reduce((n, r) => Math.max(n, r + 1), 0);
    assert.equal(rows, 10, 'two triangles for each of five');
    const baked = (doc.objects.find((o) => o === from).cache.particles).get(system);
    const step = (i) => { const a = baked.frames[9 - baked.start + 0], b = baked.frames[11 - baked.start]; return [0, 1, 2].map((k) => (b[i].p?.[k] ?? b[i].position?.[k] ?? b[i][k]) - (a[i].p?.[k] ?? a[i].position?.[k] ?? a[i][k])); };
    const way = (r) => [0, 1, 2].map((k) => shutter.positions[(r * shutter.samples + shutter.samples - 1) * 9 + k] - shutter.positions[r * shutter.samples * 9 + k]);
    for (let i = 0; i < 5; i++) way(i * 2).forEach((x, k) => near(x, step(i)[k] / 2, 5e-3, `particle ${i}`));
  });
  test('a baked liquid is another surface every frame: it is blurred by its speed vectors, and only when they are asked for', () => {
    const { doc } = stage();
    const box = plate(doc, 1, 1);
    box.fluid = { ...defaultLiquidDomain(), type: 'DOMAIN', kind: 'LIQUID' };
    const particles = [];
    for (let x = -4; x <= 4; x++) for (let y = -4; y <= 4; y++) for (let z = -4; z <= 4; z++) particles.push([x * 0.1, y * 0.1, z * 0.1]);
    const frame = { particles, speeds: Float32Array.from({ length: particles.length * 3 }, (_, i) => (i % 3 === 0 ? 12 : 0)), foam: [] };
    simCache.set(box.id, { kind: 'LIQUID', start: 9, end: 11, h: 0.2, min: [-1, -1, -1], max: [1, 1, 1], frames: { 9: frame, 10: frame, 11: frame }, meshes: new Map() });
    setFrame(doc, 10);
    assert.equal(movingScene(doc).shutter, undefined);
    box.fluid.speedVectors = true;
    const { shutter, positions } = movingScene(doc);
    clearSimCache();
    assert.ok(positions.length > 900);
    for (let s = 0; s < shutter.samples; s++) near(shutter.positions[s * 9] - positions[0], (s / (shutter.samples - 1) - 0.5) * 0.5, 1e-4, 'half a unit a frame');
  });
  test('the settings of a .blend file: shutter, curve, rolling, and each object\'s own', () => {
    const doc = createDocument();
    doc.objects = [];
    importBlendScene(doc, new Uint8Array(brotliDecompressSync(Buffer.from(BLUR_FILE, 'base64'))));
    assert.deepEqual(doc.render.motionBlur, { enabled: true, shutter: 0.8, position: 'END', curve: '0,0v 0.5,1v 1,0v', rolling: 'TOP', rollingDuration: 0.3 });
    const [camera, cube] = ['CAMERA', 'MESH'].map((type) => doc.objects.find((o) => o.type === type));
    assert.equal(camera.motionBlur.use, false);
    assert.deepEqual(cube.motionBlur, { use: true, deform: false, steps: 3 });
    assert.equal(cube.fluid.speedVectors, true);
  });
  test('an object of two frames a turn keeps its size on the way', () => {
    const { doc } = stage();
    const p = plate(doc, 0.25, 0.25, 2.5);
    keyed(p, 'rotation', { 0: [0, 0, -900], 20: [0, 0, 900] });
    setFrame(doc, 10);
    const { shutter } = movingScene(doc);
    assert.ok(shutter.samples >= 17, `${shutter.samples} moments for a quarter turn`);
    for (let s = 0; s < shutter.samples; s++) near(Math.hypot(...shutter.positions.slice(s * 9, s * 9 + 2)), Math.hypot(2.25, 0.25), 1e-4, 'the arm');
  });
  test('the Vector pass has nothing to say in a picture with motion blur', () => {
    const { doc } = stage();
    keyed(plate(doc), 'location', slide);
    setFrame(doc, 10);
    assert.equal(addMotion(doc, buildRenderScene(doc)).motion, undefined);
    doc.render.motionBlur.enabled = false;
    assert.ok(addMotion(doc, buildRenderScene(doc)).motion);
  });
  test('what an object says of its blur is kept in the file, and old files say nothing', () => {
    const { doc } = stage();
    const p = plate(doc);
    assert.deepEqual(objectMotion(p), { use: true, deform: true, steps: 1 });
    p.motionBlur = { use: false, deform: false, steps: 4 };
    Object.assign(doc.render.motionBlur, { curve: '0,0v 0.5,1v 1,0v', rolling: 'TOP', rollingDuration: 0.3, steps: 12 });
    const back = deserialize(serialize(doc));
    assert.deepEqual(back.objects.find((o) => o.name === 'p').motionBlur, p.motionBlur);
    assert.deepEqual(back.render.motionBlur, doc.render.motionBlur);
    assert.equal(motionOf(back).rolling, 0.3);
  });
  test('the moments of a shutter curve split its light evenly', () => {
    assert.equal(shutterTable(() => 1), null);
    const table = shutterTable((x) => x);
    for (const k of [64, 128, 200]) near(table[k], Math.sqrt(k / 255), 2e-3);
    near(frameAt({ frame: 10 }, { shutter: 0.5, position: 'END' }, 0), 9.5);
  });
});
