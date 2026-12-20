// Tools of simulations: rigid bodies by the dozen and their world, several caches for one simulation, fluids baked piece by piece, painted surfaces, presets.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addObject, createDefaultScene, createDocument, deserialize, evaluatedMesh, selectOnly, serialize, setFrame } from '../../src/core/doc.js';
import { canvasSurfaces, paintSequence } from '../../src/core/dynpaint.js';
import { bakeJob, partState } from '../../src/core/fluidparts.js';
import { createMesh, cubeMesh } from '../../src/core/mesh.js';
import { run } from '../../src/core/ops.js';
import { defaultParticles, particlesAt } from '../../src/core/physics.js';
import { presetNow, userPresets } from '../../src/core/physicspresets.js';
import { runPython } from '../../src/core/python.js';
import { bakeSmoke, bakeLiquid, clearSimCache, defaultDynamicPaint, defaultLiquidDomain, defaultLiquidFlow, defaultSmokeDomain, defaultSmokeFlow, liquidMeshAt, simCache } from '../../src/core/simulation.js';

function scene(end = 10) {
  const ctx = { doc: createDocument() };
  ctx.doc.objects.length = 0;
  ctx.doc.frameEnd = end;
  const add = (name, data, location = [0, 0, 0], more = {}) => addObject(ctx.doc, { type: 'MESH', name, data, location, ...more });
  const pick = (...list) => { ctx.doc.selected = list.map((o) => o.id); ctx.doc.activeId = list[0].id; };
  return { ctx, add, pick, do: (id, p) => run(ctx, id, p) };
}
const near = (a, b, within, what = '') => assert.ok(Math.abs(a - b) <= within, `${what}: ${a} is not ${b}`);
/** A ball of `seg` by `rings`, as the primitive has it. */
function ball(seg = 32, rings = 16) {
  const verts = [[0, 0, 1]];
  for (let r = 1; r < rings; r++) for (let s = 0; s < seg; s++) { const [a, b] = [(Math.PI * r) / rings, (2 * Math.PI * s) / seg]; verts.push([Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(a)]); }
  verts.push([0, 0, -1]);
  const at = (r, s) => 1 + (r - 1) * seg + (s % seg);
  const faces = [];
  for (let s = 0; s < seg; s++) { faces.push([0, at(1, s), at(1, s + 1)], [verts.length - 1, at(rings - 1, s + 1), at(rings - 1, s)]); for (let r = 1; r < rings - 1; r++) faces.push([at(r, s), at(r + 1, s), at(r + 1, s + 1), at(r, s + 1)]); }
  return createMesh(verts, faces);
}

test('rigid bodies get masses from their shape and material as in the reference', () => {
  const s = scene();
  const cube = s.add('Cube', cubeMesh(2), [0, 0, 0], { scale: [1, 2, 3] });
  const round = s.add('Ball', ball(), [9, 0, 0], { scale: [1, 2, 3] });
  const flat = s.add('Flat', createMesh([[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]], [[0, 1, 2, 3]]), [0, 9, 0], { scale: [1, 2, 3] });
  s.pick(cube, round, flat);
  s.do('rigidbody.objects_add', { type: 'PASSIVE' });
  assert.deepEqual([cube, round, flat].map((o) => [o.rigidBody.type, o.rigidBody.shape]), Array(3).fill(['PASSIVE', 'CONVEX_HULL']));
  const want = { BOX: 48, SPHERE: 113.09734, CAPSULE: 75.39822, CYLINDER: 75.39822, CONE: 25.13274, CONVEX_HULL: 48, MESH: 48 };
  for (const [type, mass] of Object.entries(want)) {
    s.do('rigidbody.shape_change', { type });
    s.do('rigidbody.mass_calculate', { material: 'Custom', density: 1 });
    near(cube.rigidBody.mass, mass, 1e-4, type);
    if (type === 'MESH') near(round.rigidBody.mass, 24.73171, 1e-4, 'ball');
    if (type === 'SPHERE') near(flat.rigidBody.mass, 33.51032, 1e-4, 'flat');
  }
  cube.scale = [0.5, 0.5, 0.5];
  for (const [material, mass] of [['Air', 1], ['Gold', 19282], ['Glass (Solid)', 2190], ['Timber', 610]]) { s.do('rigidbody.mass_calculate', { material }); near(cube.rigidBody.mass, mass, 1e-3, material); }
  Object.assign(cube.rigidBody, { friction: 0.11, kinematic: true, shape: 'SPHERE' });
  const bare = s.add('Bare', cubeMesh(1), [0, 0, 9]);
  s.pick(cube, flat, bare);
  s.do('rigidbody.object_settings_copy');
  assert.deepEqual(flat.rigidBody, cube.rigidBody);
  assert.deepEqual(bare.rigidBody, cube.rigidBody);
  s.do('rigidbody.objects_remove');
  assert.deepEqual([cube.rigidBody, flat.rigidBody, Boolean(round.rigidBody)], [null, null, true]);
});

test('the rigid body world has a pace, a collection and weights of its own; without one nothing falls; a compound falls as one', () => {
  const s = scene(12);
  const a = s.add('A', cubeMesh(1), [0, 0, 5]);
  const b = s.add('B', cubeMesh(1), [4, 0, 5]);
  s.pick(a, b);
  s.do('rigidbody.objects_add');
  const fall = (o) => o.cache.transform && 5 - o.cache.transform[12].location[2];
  s.do('ptcache.bake_all');
  const before = fall(a);
  const free = 0.5 * 9.81 * (11 / 24) ** 2;
  near(before, free, free * 0.06, 'free fall');
  s.do('rigidbody.world_add');
  assert.deepEqual([s.ctx.doc.rigidWorld.substeps, s.ctx.doc.rigidWorld.iterations, s.ctx.doc.rigidWorld.timeScale], [10, 10, 1]);
  s.ctx.doc.rigidWorld.timeScale = 0.5;
  s.do('ptcache.bake_all');
  near(fall(a) / before, 0.25, 0.02, 'half the pace');
  s.ctx.doc.rigidWorld.timeScale = 1;
  s.ctx.doc.rigidWorld.fieldWeights = { all: 1, gravity: 0.5 };
  s.do('collection.create', {});
  s.ctx.doc.rigidWorld.collection = b.collection = s.ctx.doc.collections.at(-1).id;
  s.do('ptcache.bake_all');
  assert.equal(a.cache.transform?.[12], undefined);
  near(fall(b) / before, 0.5, 0.03, 'half the gravity');
  s.do('rigidbody.world_remove');
  s.do('ptcache.bake_all');
  assert.equal(b.cache.transform, undefined);
  // Two cubes on one parent: a dumbbell that lands with its low end first and does not fall apart.
  const t = scene(30);
  const whole = t.add('Whole', cubeMesh(0.2), [0, 0, 3]);
  const [p, q] = [t.add('P', cubeMesh(1), [-1, 0, 0]), t.add('Q', cubeMesh(1), [1, 0, 0])];
  p.parent = q.parent = whole.id;
  const floor = t.add('Floor', cubeMesh(1), [-2, 0, 0.5], { scale: [2.4, 4, 1] });
  t.pick(whole, p, q);
  t.do('rigidbody.objects_add');
  whole.rigidBody.shape = 'COMPOUND';
  t.pick(floor);
  t.do('rigidbody.objects_add', { type: 'PASSIVE' });
  t.do('ptcache.bake_all');
  assert.equal(p.cache.transform, undefined);
  const end = whole.cache.transform[30];
  assert.ok(end.location[2] < 1.7, `it fell: ${end.location}`);
  assert.ok(end.rotation[1] > 15, `its free end went down: ${end.rotation}`);
});

test('a simulation has several caches: reckoned to a frame, baked, freed and chosen, and undo brings the right one back', () => {
  const s = scene(8);
  const o = s.add('Cloth', createMesh([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], [[0, 1, 2, 3]]));
  s.pick(o);
  s.do('object.cloth_toggle');
  setFrame(s.ctx.doc, 4);
  s.do('ptcache.bake');
  const [first] = o.cloth.caches;
  assert.deepEqual([first.start, first.end, first.baked, Object.keys(o.cache.cloth).length, s.ctx.doc.frame], [1, 8, false, 4, 4]);
  s.do('ptcache.bake_from_cache');
  assert.equal(first.baked, true);
  o.cloth.gravityScale = 0.5;
  s.do('ptcache.add');
  assert.deepEqual([o.cloth.caches.length, o.cloth.activeCache, o.cache.cloth], [2, 1, undefined]);
  o.cloth.caches[1].start = 2;
  s.do('ptcache.bake', { bake: true });
  assert.deepEqual([Object.keys(o.cache.cloth).map(Number), o.cloth.caches[1].baked], [[2, 3, 4, 5, 6, 7, 8], true]);
  const slow = o.cache.cloth[4][0][2];
  s.do('ptcache.activate', { to: 0 });
  assert.deepEqual([Object.keys(o.cache.cloth).length, o.cache.cloth[4][0][2] < slow], [4, true]);
  // Baked ones stay when a setting changes; one that is not baked is emptied.
  o.cloth.damping = 0.3;
  s.do('ptcache.free_bake');
  assert.equal(o.cache.cloth, undefined);
  const text = serialize(s.ctx.doc);
  s.do('ptcache.activate', { to: 1 });
  o.cloth.damping = 0.4;
  s.do('ptcache.bake_all');
  assert.equal(o.cache.cloth[4][0][2], slow);
  s.do('ptcache.free_bake_all');
  assert.equal(o.cloth.caches[1].baked, false);
  s.do('ptcache.remove');
  assert.equal(s.do('ptcache.remove'), 'CANCELLED');
  s.ctx.doc = deserialize(text);
  s.do('ptcache.activate', { to: 1 });
  assert.equal(s.ctx.doc.objects[0].cache.cloth[4][0][2], slow);
});

test('particles and rigid bodies take turns with their caches too', () => {
  const s = scene(6);
  const o = s.add('Skin', cubeMesh(1), [0, 0, 5]);
  s.pick(o);
  s.do('object.particle_system_add');
  const [p] = o.particles;
  Object.assign(p, { count: 5, frameEnd: 2 });
  s.do('ptcache.bake', { bake: true, kind: 'PARTICLES' });
  const first = particlesAt(s.ctx.doc, o, p, 6).map((x) => x[2]);
  s.do('ptcache.add', { kind: 'PARTICLES' });
  p.gravity = 0;
  s.do('ptcache.bake', { bake: true, kind: 'PARTICLES' });
  const second = particlesAt(s.ctx.doc, o, p, 6).map((x) => x[2]);
  assert.ok(second.every((z, i) => z > first[i]));
  s.do('ptcache.activate', { to: 0, kind: 'PARTICLES' });
  assert.deepEqual(particlesAt(s.ctx.doc, o, p, 6).map((x) => x[2]), first);
  s.do('rigidbody.objects_add');
  s.do('ptcache.bake', { bake: true, kind: 'RIGID_BODY' });
  const z = o.cache.transform[6].location[2];
  assert.equal(s.ctx.doc.rigidWorld.substeps, 20);
  s.do('ptcache.add', { kind: 'RIGID_BODY' });
  assert.equal(o.cache.transform, undefined);
  s.do('ptcache.activate', { to: 0, kind: 'RIGID_BODY' });
  assert.equal(o.cache.transform[6].location[2], z);
});

test('a liquid is baked piece by piece: pausing and going on give the same as all at once, and each piece is freed alone', () => {
  const make = () => {
    const s = scene(8);
    const o = s.add('Tank', cubeMesh(2));
    o.fluid = { ...defaultLiquidDomain(), res: 12, foam: true, foamThreshold: 0.5, foamRate: 400 };
    const drop = s.add('Drop', cubeMesh(0.9), [0.2, 0, 0.3]);
    drop.fluidFlow = defaultLiquidFlow();
    s.pick(o);
    return { ...s, o };
  };
  clearSimCache();
  const whole = make();
  bakeLiquid(whole.ctx.doc, whole.o);
  const want = simCache.get(whole.o.id);
  // Baked again, the tank is as large as it was: what stands there now is the liquid.
  bakeLiquid(whole.ctx.doc, whole.o);
  assert.deepEqual([simCache.get(whole.o.id).min, simCache.get(whole.o.id).frames[8].particles.length], [[-1, -1, -1], want.frames[8].particles.length]);
  const s = make();
  const { o } = s;
  assert.throws(() => s.do('fluid.bake_mesh'), /cannot run/);
  const job = bakeJob(s.ctx.doc, o, ['data']);
  for (let i = 0; i < 3; i++) job.next();
  job.pause();
  assert.deepEqual([partState(o, 'data'), simCache.get(o.id).end, s.ctx.doc.frame], ['PAUSED', 3, 1]);
  s.do('fluid.bake_data');
  const got = simCache.get(o.id);
  assert.deepEqual([partState(o, 'data'), got.end, o.fluid.cacheType], ['DONE', 8, 'MODULAR']);
  assert.deepEqual(got.frames[8].particles, want.frames[8].particles);
  assert.deepEqual([got.frames[8].foam.length, liquidMeshAt(s.ctx.doc, o, 8)], [0, null]);
  s.do('fluid.bake_particles');
  assert.ok(want.frames[8].foam.length > 10);
  near(got.frames[8].foam.length, want.frames[8].foam.length, 0, 'foam');
  s.do('fluid.bake_mesh');
  assert.deepEqual(liquidMeshAt(s.ctx.doc, o, 8).verts.length, liquidMeshAt(whole.ctx.doc, whole.o, 8).verts.length);
  s.do('fluid.free_mesh');
  s.do('fluid.free_particles');
  assert.deepEqual([liquidMeshAt(s.ctx.doc, o, 8), got.frames[8].foam.length, partState(o, 'data')], [null, 0, 'DONE']);
  o.fluid.meshDetail = 1.5;
  s.do('fluid.bake_mesh');
  assert.ok(liquidMeshAt(s.ctx.doc, o, 8).verts.length < liquidMeshAt(whole.ctx.doc, whole.o, 8).verts.length / 2);
  s.do('fluid.free_data');
  assert.equal(simCache.has(o.id), false);
  Object.assign(o.fluid, { cacheStart: 2, cacheEnd: 4 });
  s.do('fluid.bake_all');
  assert.deepEqual([simCache.get(o.id).start, simCache.get(o.id).end, partState(o, 'mesh'), o.fluid.cacheType], [2, 4, 'DONE', 'ALL']);
  s.do('fluid.free_all');
  assert.equal(simCache.has(o.id), false);
});

test('the noise of smoke and its guides are baked by themselves with the same result as together', () => {
  const make = () => {
    const s = scene(6);
    const o = s.add('Room', cubeMesh(4));
    o.smoke = { ...defaultSmokeDomain(), res: 14, noise: true, guiding: true };
    const fire = s.add('Fire', cubeMesh(1), [0, 0, -1]);
    fire.smokeFlow = defaultSmokeFlow();
    const fan = s.add('Fan', cubeMesh(2), [0, 0, 0]);
    fan.fluidGuide = { factor: 1, mode: 'OVERRIDE' };
    fan.anim = { fcurves: { 'location.0': [{ f: 1, v: -1, interp: 'LINEAR' }, { f: 6, v: 1, interp: 'LINEAR' }] } };
    s.pick(o);
    return { ...s, o };
  };
  clearSimCache();
  const whole = make();
  bakeSmoke(whole.ctx.doc, whole.o);
  const want = simCache.get(whole.o.id);
  const s = make();
  s.do('fluid.bake_guides');
  assert.equal(partState(s.o, 'guides'), 'DONE');
  s.do('fluid.bake_data');
  const coarse = simCache.get(s.o.id).frames[6];
  assert.deepEqual(coarse.n, [14, 14, 14]);
  s.do('fluid.bake_noise');
  assert.deepEqual(simCache.get(s.o.id).frames[6].n, [28, 28, 28]);
  assert.deepEqual(simCache.get(s.o.id).frames[6].density, want.frames[6].density);
  s.do('fluid.free_noise');
  assert.equal(simCache.get(s.o.id).frames[6], coarse);
  // The guides stay while the smoke goes.
  s.do('fluid.free_data');
  assert.equal(partState(s.o, 'guides'), 'DONE');
  s.do('fluid.free_guides');
  assert.equal(partState(s.o, 'guides'), 'NONE');
});

test('a canvas has several surfaces with outputs of their own, and can be a brush as well', () => {
  clearSimCache();
  const s = scene(3);
  const sheet = createMesh([[-1, -1, 0], [0, -1, 0], [1, -1, 0], [-1, 1, 0], [0, 1, 0], [1, 1, 0]], [[0, 1, 4, 3], [1, 2, 5, 4]]);
  sheet.uvs = sheet.faces.map((f) => f.map((v) => [(sheet.verts[v][0] + 1) / 2, (sheet.verts[v][1] + 1) / 2]));
  const o = s.add('Sheet', sheet);
  s.add('Pen', cubeMesh(1), [-1, -1, 0], { dynamicPaint: { ...defaultDynamicPaint('BRUSH'), source: 'VOLUME' } });
  s.pick(o);
  s.do('dpaint.type_toggle', { type: 'BRUSH' });
  s.do('dpaint.type_toggle', { type: 'CANVAS' });
  assert.deepEqual([o.dynamicPaint.role, o.dynamicPaint.brush.role], ['CANVAS', 'BRUSH']);
  s.do('dpaint.surface_slot_add');
  s.do('dpaint.surface_slot_add');
  assert.deepEqual(canvasSurfaces(o).map((x) => x.name), ['Surface', 'Surface.001', 'Surface.002']);
  o.dynamicPaint.more[0].surface = 'WEIGHT';
  Object.assign(o.dynamicPaint.more[1], { base: [0, 0, 1], imageSize: 16 });
  o.dynamicPaint.imageSize = 16;
  s.do('dpaint.output_toggle', { output: 'A' });
  s.do('dpaint.output_toggle', { output: 'B', index: 0 });
  s.do('dpaint.output_toggle', { output: 'A', index: 1 });
  assert.deepEqual(Object.keys(o.data.attributes), ['dp_paintmap.002', 'dp_wetmap']);
  assert.deepEqual(o.data.vgroups.map((g) => g.name), ['dp_weight.001']);
  s.do('dpaint.bake', { index: 0 });
  assert.deepEqual([...simCache.keys()], [o.id]);
  s.do('ptcache.bake_all');
  setFrame(s.ctx.doc, 2);
  const mesh = evaluatedMesh(s.ctx.doc, o);
  assert.deepEqual(mesh.colors[0].map((x) => Math.round(x * 100) / 100), [1, 0.1, 0.1]);
  assert.deepEqual(mesh.colors[2], [1, 1, 1]);
  assert.deepEqual(mesh.attributes['dp_paintmap.002'].values[5], [0, 0, 1, 1]);
  assert.deepEqual(mesh.attributes.dp_wetmap.values.map((v) => v[0]), [1, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(mesh.vgroups.find((g) => g.name === 'dp_weight.001').w[0], 1);
  assert.deepEqual([...new Set(paintSequence(o).map((f) => f.name.replace(/\d{4}\.png$/, '')))], ['paintmap', 'wetmap', 'paintmap_Surface-001_', 'wetmap_Surface-001_', 'paintmap_Surface-002_', 'wetmap_Surface-002_']);
  const third = simCache.get(`${o.id}/2`);
  s.do('dpaint.surface_slot_remove', { index: 0 });
  assert.equal(simCache.get(`${o.id}/1`), third);
  s.do('dpaint.output_toggle', { output: 'A', index: 1 });
  assert.deepEqual(Object.keys(o.data.attributes), ['dp_wetmap']);
  s.do('dpaint.surface_slot_remove');
  s.do('dpaint.surface_slot_remove');
  assert.deepEqual([canvasSurfaces(o).length, o.dynamicPaint.role], [0, 'CANVAS']);
  s.do('dpaint.surface_slot_add');
  assert.deepEqual(canvasSurfaces(o).map((x) => x.name), ['Surface']);
  s.do('dpaint.type_toggle', { type: 'CANVAS' });
  assert.equal(o.dynamicPaint.role, 'BRUSH');
  s.do('dpaint.type_toggle', { type: 'BRUSH' });
  assert.equal(o.dynamicPaint, null);
});

test('cloth, liquid and hair settings are named, used again and taken away; those of the program stay', () => {
  const s = scene();
  const o = s.add('Thing', cubeMesh(1));
  s.pick(o);
  s.do('object.cloth_toggle');
  s.do('object.fluid_domain_toggle');
  s.do('object.particle_system_add', { kind: 'HAIR' });
  s.do('cloth.preset_apply', { name: 'Denim' });
  assert.deepEqual([o.cloth.quality, o.cloth.tension, presetNow('cloth', o.cloth)], [12, 40, 'Denim']);
  for (const name of ['Honey', 'Oil', 'Water']) { s.do('fluid.preset_apply', { name }); assert.equal(presetNow('fluid', o.fluid), name); }
  let saved = 0;
  userPresets.save = () => saved++;
  o.cloth.bending = 0.07;
  s.do('cloth.preset_add', { name: 'Mine' });
  o.particles[0].hairStiffness = 0.8;
  s.do('particle.hair_dynamics_preset_add', { name: 'Stiff' });
  s.do('particle.hair_dynamics_preset_apply', { name: 'Default' });
  assert.equal(o.particles[0].hairStiffness, 0.2);
  s.do('particle.hair_dynamics_preset_apply', { name: 'Stiff' });
  assert.equal(o.particles[0].hairStiffness, 0.8);
  s.do('cloth.preset_apply', { name: 'Silk' });
  assert.equal(s.do('cloth.preset_add', { remove_active: true }), 'CANCELLED');
  s.do('cloth.preset_apply', { name: 'Mine' });
  assert.equal(o.cloth.bending, 0.07);
  s.do('cloth.preset_add', { remove_active: true });
  assert.deepEqual([Object.keys(userPresets.cloth), saved], [[], 3]);
  userPresets.save = null;
  selectOnly(s.ctx.doc, o);
});

test('scripts choose the active particle system, set the rigid body world and the way hair is selected', () => {
  const doc = createDefaultScene();
  const cube = doc.objects.find((o) => o.name === 'Cube');
  cube.particles = [{ ...defaultParticles(), name: 'A' }, { ...defaultParticles(), name: 'B' }];
  const r = runPython({ doc }, `import bpy
ps = bpy.data.objects["Cube"].particle_systems
ps.active_index = 1
ps.active.name = "Second"
ps.active.settings.count = 12
bpy.ops.rigidbody.world_add()
w = bpy.context.scene.rigidbody_world
w.time_scale = 2
w.substeps_per_frame = 7
w.use_split_impulse = True
pe = bpy.context.scene.tool_settings.particle_edit
pe.select_mode = 'TIP'
print(ps.active_index, [p.name for p in ps], w.solver_iterations, pe.select_mode, pe.shape_object)`);
  assert.ok(r.ok, r.error);
  assert.deepEqual(r.output, ["1 ['A', 'Second'] 10 TIP None"]);
  assert.equal(cube.particles[1].count, 12);
  assert.deepEqual([doc.rigidWorld.timeScale, doc.rigidWorld.substeps, doc.rigidWorld.splitImpulse, doc.particleEdit.selectMode], [2, 7, true, 'TIP']);
});
