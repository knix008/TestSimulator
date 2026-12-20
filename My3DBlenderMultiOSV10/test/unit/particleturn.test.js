// Which way particles are turned, how they spin, and what stands for them. Numbers from the reference program.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { addObject, createDocument, defaultMaterial, worldMatrix } from '../../src/core/doc.js';
import { cubeMesh, planeMesh } from '../../src/core/mesh.js';
import { defaultParticles, particlesAt } from '../../src/core/physics.js';
import { particleInstances, particleSize, particleTurns } from '../../src/core/particleinst.js';
import { buildRenderScene } from '../../src/core/pathtracer.js';

function scene(settings = {}, thing = {}) {
  const doc = createDocument();
  doc.objects = [];
  doc.fps = 24;
  const cube = addObject(doc, { type: 'MESH', name: 'Thing', data: cubeMesh(1), location: [5, 1, 0], ...thing });
  const emitter = addObject(doc, { type: 'MESH', name: 'Emitter', data: planeMesh(1), rotation: [28, 11, 5] });
  const system = { ...defaultParticles(), count: 3, frameStart: 1, frameEnd: 1, lifetime: 100, randomVelocity: 0.5, size: 0.1, renderAs: 'OBJECT', instanceObject: cube.id, rotations: true, ...settings };
  emitter.particles = [system];
  return { doc, cube, emitter, system };
}
const rows = (m) => { const e = m.elements; return [0, 1, 2].map((r) => [0, 1, 2].map((c) => e[c * 4 + r])); };
const near = (a, b, e = 2e-3) => a.flat().forEach((x, i) => assert.ok(Math.abs(x - b.flat()[i]) < e, `${JSON.stringify(a)} is not ${JSON.stringify(b)}`));
const first = (s, frame = 2) => rows(particleInstances(s.doc, s.emitter, frame)[0].matrix);

test('particles: an object looks along the axis chosen, with its own scale', () => {
  const scale = { scale: [1, 2, 3] };
  near(first(scene({ rotationAxis: 'NONE' }, scale)), [[0, 0.2, 0], [-0.1, 0, 0], [0, 0, 0.3]]);
  near(first(scene({ rotations: false }, scale)), [[0, 0.2, 0], [-0.1, 0, 0], [0, 0, 0.3]]);
  near(first(scene({ rotationAxis: 'GLOBAL_Y' }, scale)), [[0.1, 0, 0], [0, 0.2, 0], [0, 0, 0.3]]);
  near(first(scene({ rotationAxis: 'GLOBAL_Z' }, scale)), [[0, 0, -0.3], [-0.1, 0, 0], [0, 0.2, 0]]);
  near(first(scene({ rotationAxis: 'GLOBAL_Z', phase: 0.3 }, scale)), [[0.081, 0, -0.176], [-0.059, 0, -0.243], [0, 0.2, 0]]);
  near(first(scene({ rotationAxis: 'GLOBAL_Z', instanceScale: false }, scale)), [[0, 0, -0.1], [-0.1, 0, 0], [0, 0.1, 0]]);
});

test('particles: the rotation of the object itself can be kept', () => {
  const turned = { scale: [1, 2, 3], rotation: [0.3, 0.4, 0.5].map((x) => (x * 180) / Math.PI) };
  near(first(scene({ rotationAxis: 'GLOBAL_Z', instanceRotation: true }, turned)), [[0.039, -0.054, -0.264], [0.044, 0.179, -0.024], [0.081, -0.071, 0.14]]);
  // In a whole collection each keeps how it stands there.
  const s = scene({ renderAs: 'COLLECTION', instanceCollection: 'col_x', wholeCollection: true, rotationAxis: 'GLOBAL_Z' }, turned);
  s.doc.collections.push({ id: 'col_x', name: 'X', parent: 'col_root', hide: false, exclude: false });
  s.cube.collection = 'col_x';
  near(first(s), [[0.039, -0.054, -0.264], [0.044, 0.179, -0.024], [0.081, -0.071, 0.14]]);
});

test('particles: turned along normals and velocities', () => {
  for (const [rotationAxis, key] of [['NORMAL', 'dir'], ['VELOCITY', null]]) {
    const s = scene({ rotationAxis });
    for (const { matrix, particle } of particleInstances(s.doc, s.emitter, 1)) {
      const ahead = new Vector3(0, 1, 0).transformDirection(matrix);
      const along = key ? new Vector3(0, 0, 1).transformDirection(worldMatrix(s.doc, s.emitter)) : new Vector3(...particle.velocity).normalize();
      assert.ok(ahead.dot(along) > 0.999, rotationAxis);
    }
  }
});

test('particles: they spin only while turning in flight is on, by radians a second', () => {
  const still = scene({ rotationAxis: 'GLOBAL_X', spin: 'GLOBAL_Z', spinFactor: 2 });
  near(first(still, 1), first(still, 11));
  const s = scene({ rotationAxis: 'GLOBAL_X', spin: 'GLOBAL_Z', spinFactor: 2, spinDynamic: true });
  const ahead = (frame) => new Vector3(0, 1, 0).transformDirection(particleInstances(s.doc, s.emitter, frame)[0].matrix);
  assert.ok(Math.abs(ahead(13).angleTo(ahead(1)) - 1) < 1e-6);
  assert.deepEqual(particleInstances(s.doc, s.emitter, 13)[0].particle.angular, [0, 0, 2]);
});

test('particles: turning in flight follows the path', () => {
  const s = scene({ rotationAxis: 'VELOCITY', spinDynamic: true });
  for (const { matrix, particle } of particleInstances(s.doc, s.emitter, 20)) assert.ok(new Vector3(0, 1, 0).transformDirection(matrix).dot(new Vector3(...particle.velocity).normalize()) > 0.999);
});

test('particles: sizes differ by chance, always the same', () => {
  const s = scene({ sizeRandom: 0.5, count: 50 });
  const sizes = particleInstances(s.doc, s.emitter, 2).map((x) => x.particle.size);
  assert.ok(Math.min(...sizes) >= 0.05 && Math.max(...sizes) <= 0.1 && new Set(sizes).size > 40);
  assert.equal(particleSize(s.system, 7), particleSize(s.system, 7));
});

test('particles: a collection stands as one, or its objects by turns or by chance', () => {
  const s = scene({ renderAs: 'COLLECTION', count: 4 });
  s.doc.collections.push({ id: 'col_x', name: 'X', parent: 'col_root', hide: false, exclude: false });
  s.cube.collection = 'col_x';
  const other = addObject(s.doc, { type: 'MESH', name: 'Other', data: cubeMesh(2), collection: 'col_x' });
  s.system.instanceCollection = 'col_x';
  assert.deepEqual(particleInstances(s.doc, s.emitter, 2).map((x) => x.object.name), ['Thing', 'Other', 'Thing', 'Other']);
  s.system.wholeCollection = true;
  assert.equal(particleInstances(s.doc, s.emitter, 2).length, 8);
  Object.assign(s.system, { wholeCollection: false, pickRandom: true, count: 40 });
  const picked = particleInstances(s.doc, s.emitter, 2).filter((x) => x.object === other).length;
  assert.ok(picked > 8 && picked < 32);
});

test('particles: a system from an older file shows its objects as before', () => {
  const s = scene({}, { scale: [1, 2, 3] });
  for (const k of ['rotations', 'rotationAxis', 'instanceScale', 'spin']) delete s.system[k];
  near(first(s), [[0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]]);
});

test('particles: boids look where they fly and lean into a turn', () => {
  const s = scene({ physics: 'BOIDS', boids: { bank: 1, pitch: 1 } });
  s.emitter.cache ??= {};
  s.emitter.cache.particles = new Map([[s.system, { start: 1, end: 2, ids: [[0], [0]], frames: [[0, 1].slice(0, 1).map(() => Object.assign([0, 0, 0], { index: 0, velocity: [3, 0, 0] })), [Object.assign([0.1, 0, 0], { index: 0, velocity: [3, 0.2, 0] })]] }]]);
  const [p] = particlesAt(s.doc, s.emitter, s.system, 2);
  const { turn, angular } = particleTurns(s.doc, s.emitter, s.system, 2)(p, 0);
  assert.ok(new Vector3(1, 0, 0).applyQuaternion(turn).dot(new Vector3(3, 0.2, 0).normalize()) > 0.9999);
  assert.ok(new Vector3(0, 0, 1).applyQuaternion(turn).y > 0.1, 'its top leans towards the inside of the turn');
  assert.ok(angular[2] > 1);
});

test('particles: rendered objects keep their materials and know their particle', () => {
  const s = scene({ count: 2 });
  s.doc.materials.push(defaultMaterial('Shiny'));
  s.cube.materials = [s.doc.materials.at(-1).id];
  const built = buildRenderScene(s.doc, { width: 8, height: 8 });
  assert.equal(built.triMat.length, 12 + 2 + 24);
  assert.equal(built.triMat.filter((m) => built.materials[m].name === 'Shiny').length, 12 + 24);
  assert.ok(built.triInfo.some((i) => i > 0));
});
