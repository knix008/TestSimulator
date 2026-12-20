// Particle Edit's selection and tools, copying systems and their settings, what they show and where they fly.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Matrix4 } from 'three';
import { addObject, createDocument, deserialize, selectOnly, serialize } from '../../src/core/doc.js';
import { strandMover } from '../../src/core/hairselect.js';
import { editedStrands, localStrands, storeStrands } from '../../src/core/hairedit.js';
import { createMesh, cubeMesh, v3 } from '../../src/core/mesh.js';
import { run } from '../../src/core/ops.js';
import { defaultParticles } from '../../src/core/physics.js';
import { particleInstances } from '../../src/core/particleinst.js';
import { OWN, SETTING_NAMES } from '../../src/core/particleshare.js';
import { selections, starts, tools } from './particleops.data.js';

const sheet = (size = 2, loc = [0, 0, 0]) => ({ type: 'MESH', name: 'Skin', location: loc, data: createMesh([[-size, -size, 0], [size, -size, 0], [size, size, 0], [-size, size, 0]], [[0, 1, 2, 3]]) });
function scene(strands, loc) {
  const ctx = { doc: createDocument() };
  ctx.doc.objects.length = 0;
  const obj = addObject(ctx.doc, sheet(2, loc));
  const system = { ...defaultParticles(), kind: 'HAIR', name: 'Hair' };
  system.hair = { strands: storeStrands(obj.data, strands.map((pts) => ({ pts, w: pts.map(() => 1), root: null }))) };
  obj.particles = [system];
  selectOnly(ctx.doc, obj);
  ctx.doc.mode = 'PARTICLE_EDIT';
  return { ctx, obj, system, do: (id, p) => run(ctx, `particle.${id}`, p) };
}
const shown = (system) => system.hair.strands.map((s) => s.pts.map((_, k) => (s.sel?.[k] ? '1' : '.')).join('')).join(' ');
const near = (a, b, within, what) => assert.ok(Math.abs(a - b) <= within, `${what}: ${a} is not ${b}`);
const sameStrands = (got, want, within = 3e-5) => {
  assert.equal(got.length, want.length);
  got.forEach((s, i) => { assert.equal(s.length, want[i].length, `points of strand ${i}`); s.forEach((p, k) => p.forEach((x, a) => near(x, want[i][k][a], within, `strand ${i} point ${k} axis ${a}`))); });
};

test('hair points are selected as in the reference: ends, more, less, linked, random with the same seeds, hide and reveal', () => {
  const all = ['select_all', { action: 'SELECT' }];
  const roots = ['select_roots'];
  const dice = (ratio, seed, type, action) => ['select_random', { ratio, seed, type, ...(action ? { action } : {}) }];
  const steps = {
    none: [], all: [all], toggle: [['select_all']], roots: [roots], tips: [['select_tips']], roots_inv: [roots, ['select_all', { action: 'INVERT' }]],
    roots_tog: [all, ['select_roots', { action: 'TOGGLE' }]], roots_des: [all, ['select_roots', { action: 'DESELECT' }]], roots_inv2: [['select_roots', { action: 'INVERT' }]],
    more: [roots, ['select_more']], more2: [roots, ['select_more'], ['select_more']], less: [all, ['select_tips', { action: 'DESELECT' }], ['select_less']], lessall: [all, ['select_less']], linked: [roots, ['select_linked']],
    rand_des: [all, dice(0.5, 3, 'HAIR', 'DESELECT')], hide: [dice(0.5, 1, 'HAIR'), ['hide'], all], hide_un: [dice(0.5, 1, 'HAIR'), ['hide', { unselected: true }], all],
    reveal: [dice(0.5, 1, 'HAIR'), ['hide'], ['select_all', { action: 'DESELECT' }], ['reveal']], hide_pts: [dice(0.3, 1, 'POINTS'), ['hide'], all],
  };
  for (const seed of [0, 1, 5]) for (const type of ['HAIR', 'POINTS']) steps[`rand_${type}_${seed}`] = [dice(0.5, seed, type)];
  for (const [name, list] of Object.entries(steps)) {
    const s = scene(selections[name].split(' ').length === 6 ? starts.n6 : starts.n12);
    for (const [id, p] of list) s.do(id, p);
    assert.equal(shown(s.system), selections[name], name);
  }
});

test('deleting, subdividing and thinning selected hair leaves the same points as the reference', () => {
  const half = (type, ratio) => ['select_random', { ratio, seed: 1, type }];
  const steps = {
    del_key_tip: [['select_tips'], ['delete', { type: 'KEY' }]], del_key_rand: [half('POINTS', 0.4), ['delete', { type: 'KEY' }]], del_key_root: [['select_roots'], ['delete', { type: 'KEY' }]], del_part: [half('POINTS', 0.3), ['delete']],
    subd: [['select_roots'], ['select_more'], ['select_more'], ['subdivide']], subd_rand: [half('POINTS', 0.5), ['subdivide']], subd_all: [['select_all', { action: 'SELECT' }], ['subdivide']],
    doubles: [['select_all', { action: 'SELECT' }], ['remove_doubles', { threshold: 0.5 }]], doubles2: [half('HAIR', 0.5), ['remove_doubles', { threshold: 0.5 }]], doubles_tip: [['select_tips'], ['remove_doubles', { threshold: 0.5 }]],
  };
  for (const [name, list] of Object.entries(steps)) {
    const [from, want, weights] = tools[name];
    const s = scene(starts[from]);
    // There hair starts out weaker towards its tip.
    for (const x of s.system.hair.strands) x.w = x.pts.map((_, k) => 1 - k / (x.pts.length - 1));
    for (const [id, p] of list) s.do(id, p);
    sameStrands(localStrands(s.ctx.doc, s.obj, s.system), want);
    if (weights) assert.deepEqual(s.system.hair.strands.map((x) => x.w), weights, name);
  }
});

test('weights, lengths and a cutting shape work on the selected strands only; brushes keep to the selection', () => {
  const s = scene([[[0, 0, 0], [0, 0, 1]], [[1, 0, 0], [1, 0, 3]], [[-1, 0, 0], [-1, 0, 1], [-1, 0, 2]]]);
  s.system.hair.strands[0].sel = [0, 1]; s.system.hair.strands[1].sel = [1, 0];
  s.do('weight_set', { factor: 0.5, weight: 0.2 });
  assert.deepEqual(s.system.hair.strands.map((x) => x.w), [[1, 0.6], [0.6, 1], [1, 1, 1]]);
  s.do('weight_set');
  assert.equal(s.system.hair.strands[0].w[1], 0.5, 'the brush weight');
  s.do('unify_length');
  assert.deepEqual(localStrands(s.ctx.doc, s.obj, s.system).map((p) => p.at(-1)[2]), [2, 2, 2]);
  assert.throws(() => s.do('shape_cut'), /cannot run/);
  const cube = addObject(s.ctx.doc, { type: 'MESH', name: 'Shape', location: [0, 0, 0.5], data: cubeMesh(2) });
  cube.scale = [0.5, 1, 1];
  s.ctx.doc.particleEdit = { selectMode: 'PATH', shapeObject: cube.id };
  s.do('shape_cut');
  // The first stays inside up to z = 1.5; the second stands outside; the third was not selected.
  assert.deepEqual(localStrands(s.ctx.doc, s.obj, s.system).map((p) => p.at(-1).map((x) => Math.round(x * 1e6) / 1e6)), [[0, 0, 1.5], [-1, 0, 2]]);
  run(s.ctx, 'particle.brush_edit', { tool: 'COMB', center: [-0.5, 0, 1.5], radius: 4, delta: [0, 0.3, 0], strength: 1, deflect: false });
  const [a, b] = localStrands(s.ctx.doc, s.obj, s.system);
  assert.ok(a[1][1] > 0.05, 'the selected strand is combed');
  assert.deepEqual(b.map((p) => p[1]), [0, 0, 0]);
});

test('hair that is disconnected stays in the world while its object moves, and joins the nearest skin again', () => {
  const s = scene([[[0, 0, 0], [0.2, 0, 1]], [[1, 1, 0], [1, 1, 2]]]);
  s.ctx.doc.mode = 'OBJECT';
  const before = editedStrands(s.ctx.doc, s.obj, s.system);
  s.do('disconnect_hair', { all: true });
  s.obj.location = [0.5, 0, 1];
  sameStrands(editedStrands(s.ctx.doc, s.obj, s.system), before, 1e-6);
  s.do('connect_hair');
  sameStrands(editedStrands(s.ctx.doc, s.obj, s.system), before.map((p) => p.map((q) => v3.add(q, [0, 0, 1]))), 1e-6);
  s.obj.location = [0, 0, 0];
  sameStrands(editedStrands(s.ctx.doc, s.obj, s.system), before.map((p) => p.map((q) => v3.add(q, [-0.5, 0, 0]))), 1e-6);
});

test('systems are duplicated and copied to other objects; their settings stay shared, through undo too, until one gets its own', () => {
  assert.deepEqual(Object.keys(defaultParticles()).filter((k) => !OWN.has(k) && !SETTING_NAMES.includes(k)), []);
  const s = scene([[[1.5, 0, 0], [1.5, 0, 1]]]);
  s.ctx.doc.mode = 'OBJECT';
  s.do('duplicate_particle_system');
  s.do('duplicate_particle_system', { use_duplicate_settings: true });
  let [a, b, c] = s.obj.particles;
  assert.deepEqual([a.name, b.name, c.name], ['Hair', 'Hair.001', 'Hair.002']);
  b.childRadius = 7; a.useCount = true;
  assert.deepEqual([a.childRadius, b.childRadius, c.childRadius, b.useCount, c.useCount], [7, 7, 0.1, true, undefined]);
  s.ctx.doc = deserialize(serialize(s.ctx.doc));
  [a, b, c] = s.ctx.doc.objects[0].particles;
  a.clump = 0.4; b.name = 'Other';
  assert.deepEqual([b.clump, c.clump, a.name, a.settings], [0.4, 0, 'Hair', undefined]);
  s.do('new', { system: 1 });
  b = s.ctx.doc.objects[0].particles[1];
  b.clump = 0.9;
  assert.equal(a.clump, 0.4);
  assert.equal(s.do('new', { system: 1 }), 'CANCELLED');
  // Onto a cube: each strand at the nearest place, standing on it as it stood.
  const cube = addObject(s.ctx.doc, { type: 'MESH', name: 'Cube', location: [9, 0, 0], data: cubeMesh(2) });
  cube.particles = [{ ...defaultParticles(), name: 'Old' }];
  s.ctx.doc.selected.push(cube.id);
  s.do('copy_particle_systems', { use_active: true });
  assert.deepEqual(cube.particles.map((x) => x.name), ['Hair']);
  sameStrands(localStrands(s.ctx.doc, cube, cube.particles[0]), [[[1, 0, 0], [2, 0, 0]]], 1e-6);
  cube.particles[0].clump = 0.1;
  assert.equal(a.clump, 0.1);
  s.do('copy_particle_systems', { remove_target_particles: false });
  assert.deepEqual(cube.particles.map((x) => x.name), ['Hair', 'Hair.001', 'Other', 'Hair.002']);
});

test('instance objects have counts and an order; targets, boid rules and states move up and down', () => {
  const s = scene([[[0, 0, 0], [0, 0, 1]]]);
  const { ctx, obj } = s;
  ctx.doc.mode = 'OBJECT';
  run(ctx, 'collection.create', {});
  const group = ctx.doc.collections.at(-1).id;
  const things = ['a', 'b', 'c'].map((name) => addObject(ctx.doc, { type: 'MESH', name, data: cubeMesh(1), collection: group }));
  const p = obj.particles[0] = { ...defaultParticles(), count: 12, frameStart: 1, frameEnd: 1, renderAs: 'COLLECTION', instanceCollection: group, useCount: true };
  selectOnly(ctx.doc, obj);
  const list = () => p.instanceCounts.map((x) => `${things.find((o) => o.id === x.object).name}${x.count}`).join(' ') + ` @${p.activeInstance}`;
  s.do('dupliob_refresh');
  assert.equal(list(), 'a1 b1 c1 @0');
  p.instanceCounts[1].count = 4; p.activeInstance = 1;
  const steps = [['copy', 'b4 a1 b4 c1 @0'], ['move_up', null], ['move_down', 'a1 b4 b4 c1 @1'], ['remove', 'a1 b4 c1 @2'], ['refresh', 'a1 b4 c1 @2'], ['remove', 'a1 b4 @1'], ['refresh', 'a1 b4 c1 @1']];
  for (const [id, want] of steps) { const got = s.do(`dupliob_${id}`); if (want) assert.equal(list(), want); else assert.equal(got, 'CANCELLED'); }
  const names = particleInstances(ctx.doc, obj, 1).sort((x, y) => x.particle.index - y.particle.index).map((x) => x.object.name).join('');
  assert.equal(names, 'abbbbcabbbbc');
  p.physics = 'KEYED'; p.keys = [];
  for (let i = 0; i < 3; i++) { s.do('new_target'); p.keys[i] = things[i].id; }
  const keys = () => p.keys.map((id) => things.find((o) => o.id === id).name).join('') + p.activeTarget;
  for (const [id, want] of [['move_up', 'acb1'], ['move_up', 'cab0'], ['move_down', 'acb1'], ['remove', 'ab1'], ['remove', 'a0']]) { s.do(`target_${id}`); assert.equal(keys(), want); }
  run(ctx, 'boid.rules_toggle');
  const b = p.boids;
  b.states[0].rules.length = 0;
  for (const type of ['SEPARATE', 'FLOCK', 'GOAL']) run(ctx, 'boid.rule_add', { type });
  b.states[0].activeRule = 2;
  const mind = () => b.states[0].rules.map((r) => r.type[0]).join('') + b.states[0].activeRule;
  run(ctx, 'boid.rule_move_up'); assert.equal(mind(), 'SGF1');
  run(ctx, 'boid.rule_move_up'); assert.equal(mind(), 'GSF0');
  run(ctx, 'boid.rule_move_down'); assert.equal(mind(), 'SGF1');
  run(ctx, 'boid.state_add');
  run(ctx, 'boid.state_move_up', { state: 1 });
  assert.equal(b.activeState, 0);
  assert.equal(b.states[1].rules.length, 3);
});

test('selected points of hair are moved: roots and lengths are kept when asked, others follow nearby, and a cancelled move leaves nothing', () => {
  const s = scene([[[0, 0, 0], [0, 0, 1], [0, 0, 2]], [[0.5, 0, 0], [0.5, 0, 1], [0.5, 0, 2]]]);
  const { doc } = s.ctx;
  s.system.hair.strands[0] = { ...s.system.hair.strands[0], sel: [1, 0, 1] };
  const before = s.system.hair;
  const by = (x, y, z) => (w) => new Matrix4().makeTranslation(x * w, y * w, z * w);
  const rounded = () => localStrands(doc, s.obj, s.system).map((p) => p.map((q) => q.map((x) => Math.round(x * 1e4) / 1e4 + 0)));
  let mover = strandMover(doc, s.obj, s.system, { keepLengths: false });
  assert.equal(mover.count, 1, 'the root does not go along');
  assert.deepEqual(mover.middle(), [0, 0, 2]);
  mover.apply(by(1, 0, 0));
  mover.apply(by(2, 0, 0));
  assert.deepEqual(rounded()[0], [[0, 0, 0], [0, 0, 1], [2, 0, 2]], 'from where it began, not from the last move');
  assert.deepEqual(s.system.hair.strands[0].sel, [1, 0, 1]);
  mover.cancel();
  assert.equal(s.system.hair, before);
  mover = strandMover(doc, s.obj, s.system);
  mover.apply(by(1, 0, -1));
  assert.deepEqual(rounded()[0], [[0, 0, 0], [0, 0, 1], [1, 0, 1]], 'no longer than it was');
  mover.cancel();
  mover = strandMover(doc, s.obj, s.system, { keepRoots: false, keepLengths: false });
  assert.equal(mover.count, 2);
  mover.apply(by(0.25, 0, 0));
  assert.deepEqual(rounded()[0], [[0.25, 0, 0], [0, 0, 1], [0.25, 0, 2]]);
  mover.cancel();
  mover = strandMover(doc, s.obj, s.system, { keepLengths: false, proportional: { enabled: true, size: 1, falloff: 'LINEAR' } });
  mover.apply(by(0, 1, 0));
  assert.deepEqual(rounded()[1], [[0.5, 0, 0], [0.5, 0, 1], [0.5, 0.5, 2]], 'half way out, half as far');
  mover.refresh({ enabled: false });
  assert.equal(s.system.hair, before);
});
