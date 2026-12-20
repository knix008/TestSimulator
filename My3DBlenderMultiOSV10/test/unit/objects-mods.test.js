// Modifiers and constraints as lists, hooks, Subdivision Set, quick effects, and what starts as random.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { insertKey } from '../../src/core/anim.js';
import { addObject, createConstraint, createDocument, evaluatedMesh, setFrame, worldMatrix, worldPosition } from '../../src/core/doc.js';
import { objectSet } from '../../src/core/gn/scene.js';
import { cubeMesh } from '../../src/core/mesh.js';
import { createModifier } from '../../src/core/modifiers.js';
import { run } from '../../src/core/ops.js';

const R = JSON.parse(readFileSync(new URL('./objects.reference.json', import.meta.url), 'utf8'));
const near = (a, b, eps, what = '') => { assert.equal(a.length, b.length, what); a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) <= eps, `${what}: ${a} is not ${b}`)); };
const scene = () => ({ doc: createDocument() });
const pick = (ctx, objects, active = objects.at(-1)) => { ctx.doc.selected = objects.map((o) => o.id); ctx.doc.activeId = active.id; };
const cube = (ctx, name, location = [0, 0, 0], more = {}) => addObject(ctx.doc, { type: 'MESH', name, location, data: cubeMesh(2), ...more });
const empty = (ctx, name, location) => addObject(ctx.doc, { type: 'EMPTY', name, location, data: { display: 'PLAIN_AXES', size: 1 } });
const names = (o) => o.modifiers.map((m) => m.name);
const ok = (ctx, id, p) => assert.equal(run(ctx, id, p), 'FINISHED', id);

describe('objects: modifiers', () => {
  test('Modifiers copy, move and go to others with free names', () => {
    const want = R.more.modes;
    const ctx = scene();
    const a = cube(ctx, 'A', [0, 0, 0], { modifiers: [createModifier('SUBSURF', 'Sub'), createModifier('WAVE', 'Wave')] });
    const b = cube(ctx, 'B', [0, 0, 0], { modifiers: [createModifier('ARRAY', 'Wave')] });
    pick(ctx, [a, b], a);
    ok(ctx, 'object.modifier_copy_to_selected', { modifier: 'Wave' });
    assert.deepEqual(b.modifiers.map((m) => [m.name, m.type]), want['copy one']);
    ok(ctx, 'object.modifiers_copy_to_selected');
    assert.deepEqual(b.modifiers.map((m) => [m.name, m.type]), want['copy all']);
    ok(ctx, 'object.modifier_copy', { modifier: 'Sub' });
    assert.deepEqual(names(a), want.copy);
    assert.equal(a.activeModifier, want.active);
    ok(ctx, 'object.modifier_move_to_index', { modifier: 'Wave', index: 0 });
    assert.deepEqual(names(a), want.move);
    ok(ctx, 'object.modifiers_clear');
    assert.deepEqual([a.modifiers.length, b.modifiers.length], want.clear);
  });
  test('Curves of a modifier go where the modifier goes, and leave with it', () => {
    const ctx = scene();
    const a = cube(ctx, 'A', [0, 0, 0], { modifiers: [createModifier('SUBSURF', 'Sub'), createModifier('BEVEL', 'Bevel')] });
    pick(ctx, [a]);
    insertKey(a, 'modifiers.1.width', 1, 0.2);
    ok(ctx, 'object.modifier_move_up', { modifier: 'Bevel' });
    assert.deepEqual(Object.keys(a.anim.fcurves), ['modifiers.0.width']);
    ok(ctx, 'object.modifier_copy', { modifier: 'Bevel' });
    assert.deepEqual(names(a), ['Bevel', 'Bevel.001', 'Sub']);
    ok(ctx, 'object.modifiers_clear');
    assert.deepEqual(Object.keys(a.anim.fcurves), []);
  });
  test('Apply as Shape Key keeps the mesh and its modifier, and refuses other vertex counts', () => {
    const ctx = scene();
    const a = cube(ctx, 'A', [0, 0, 0], { modifiers: [{ ...createModifier('CAST', 'Cast'), factor: 0.5 }, createModifier('SUBSURF', 'Sub')] });
    pick(ctx, [a]);
    const want = (() => { const only = { ...a, modifiers: [a.modifiers[0]] }; return evaluatedMesh(ctx.doc, only).verts; })();
    ok(ctx, 'object.modifier_apply_as_shapekey', { modifier: 'Cast', keep_modifier: true });
    assert.deepEqual([a.modifiers.length, a.data.shapeKeys[0].name, a.data.shapeKeys[0].value], [2, 'Cast', 0]);
    a.data.shapeKeys[0].verts.forEach((v, i) => near(v, want[i], 1e-9));
    assert.equal(run(ctx, 'object.modifier_apply_as_shapekey', { modifier: 'Sub' }), 'CANCELLED');
    ok(ctx, 'object.modifier_apply_as_shapekey', { modifier: 'Cast' });
    assert.deepEqual(names(a), ['Sub']);
  });
  test('Subdivision Set makes, changes and holds the last subdivision', () => {
    const ctx = scene();
    const a = cube(ctx, 'A');
    pick(ctx, [a]);
    const state = () => a.modifiers.map((m) => [m.type, m.name, m.levels, m.renderLevels ?? 2]);
    const steps = [{ level: 2 }, { level: 1, relative: true }, { level: -1, relative: true }, { level: 5 }].map((p) => { ok(ctx, 'object.subdivision_set', p); return state(); });
    assert.deepEqual(steps, R.mesh.subd);
    ok(ctx, 'object.subdivision_set', { level: -3 });
    assert.equal(a.modifiers[0].levels, 0);
  });
  test('Particles become a mesh of points, hair one of edges', () => {
    const ctx = scene();
    const a = cube(ctx, 'A', [1, 2, 3]);
    pick(ctx, [a]);
    run(ctx, 'object.particle_system_add');
    Object.assign(a.particles[0], { count: 20, frameStart: 1, frameEnd: 1, lifetime: 50 });
    ctx.doc.frame = 5;
    ok(ctx, 'object.modifier_convert', { system: 0 });
    const made = ctx.doc.objects.at(-1);
    assert.deepEqual([made.type, made.data.verts.length, made.data.loose.length], ['MESH', 20, 0]);
    near(worldMatrix(ctx.doc, made).toArray(), worldMatrix(ctx.doc, a).toArray(), 1e-9);
  });
  test('Hooks take the selected vertices, their centre and the object they hang on', () => {
    const want = R.more.hooks;
    const ctx = scene();
    const a = cube(ctx, 'A', [1, 0, 0], { modifiers: [createModifier('SUBSURF', 'Sub')] });
    const e = empty(ctx, 'E', [3, 0, 0]);
    pick(ctx, [e, a], a);
    run(ctx, 'object.mode_set', { mode: 'EDIT' });
    a.data.selV = a.data.verts.map((_, i) => i);
    ok(ctx, 'object.hook_add_selob');
    const [hook] = a.modifiers;
    const [name, , strength, , centre, count] = want.add[0];
    assert.deepEqual([hook.name, hook.object, hook.strength ?? 1, hook.verts.length], [name, e.id, strength, count]);
    near([hook.centerX, hook.centerY, hook.centerZ], centre, 1e-9);
    ctx.doc.cursor = [2, 0, 0];
    ok(ctx, 'object.hook_recenter', { modifier: hook.name });
    near([hook.centerX, hook.centerY, hook.centerZ], want.recenter, 1e-9);
    a.data.selV = [0, 1];
    ok(ctx, 'object.hook_assign');
    assert.deepEqual(hook.verts, [0, 1]);
    a.data.selV = [];
    ok(ctx, 'object.hook_select');
    assert.deepEqual(a.data.selV, [0, 1]);
    ok(ctx, 'object.hook_remove');
    assert.deepEqual(names(a), ['Sub']);
  });
});

describe('objects: constraints', () => {
  const pair = () => { const ctx = scene(); const t = empty(ctx, 'T', [4, 0, 2]); const c = empty(ctx, 'C', [1, 2, 3]); pick(ctx, [c]); return [ctx, t, c]; };
  const put = (o, type, target, more = {}) => { const c = { ...createConstraint(type), target: target.id, ...more }; o.constraints.push(c); return c; };
  test('Constraints copy, move and go to others with free names', () => {
    const want = R.more.cons;
    const ctx = scene();
    const [a, b] = ['A', 'B'].map((n) => empty(ctx, n, [0, 0, 0]));
    const listed = (o) => o.constraints.map((x) => x.name);
    pick(ctx, [a]);
    for (let i = 0; i < 2; i++) ok(ctx, 'object.constraint_add', { type: 'COPY_LOCATION' });
    pick(ctx, [b]);
    ok(ctx, 'object.constraint_add', { type: 'COPY_LOCATION' });
    const [one, two] = listed(a);
    assert.equal(two, `${one}.001`);
    pick(ctx, [a, b], a);
    ok(ctx, 'constraint.copy_to_selected', { constraint: one });
    assert.deepEqual(listed(b), [one, two]);
    ok(ctx, 'object.constraints_copy');
    assert.equal(b.constraints.length, want['copy all'].length);
    ok(ctx, 'constraint.move_to_index', { constraint: two, index: 0 });
    assert.deepEqual(listed(a), [two, one]);
    pick(ctx, [a]);
    ok(ctx, 'object.constraint_add_with_targets', { type: 'TRACK_TO' });
    assert.deepEqual([a.constraints.at(-1).type, ctx.doc.objects.find((o) => o.id === a.constraints.at(-1).target)?.name, ctx.doc.objects.filter((o) => o.type === 'EMPTY').length], want.withno);
    pick(ctx, [b, a], a);
    ok(ctx, 'object.constraint_add_with_targets', { type: 'TRACK_TO' });
    assert.equal(a.constraints.at(-1).target, b.id);
    ok(ctx, 'object.constraints_clear');
    assert.deepEqual([a.constraints.length, b.constraints.length], [0, 0]);
  });
  test('Apply leaves the object where the constraint had it, and so does turning it off', () => {
    const [ctx, t, c] = pair();
    put(c, 'COPY_LOCATION', t, { influence: 0.5 });
    const at = worldPosition(ctx.doc, c);
    ok(ctx, 'constraint.copy');
    near(at, [2.5, 1, 2.5], 1e-9);
    ok(ctx, 'constraint.apply', { index: 0 });
    near(c.location, [2.5, 1, 2.5], 1e-9);
    const now = worldPosition(ctx.doc, c);
    ok(ctx, 'constraint.disable_keep_transform', { index: 0 });
    assert.equal(c.constraints[0].influence, 0);
    near(worldPosition(ctx.doc, c), now, 1e-9);
  });
  test('Limit Distance and Stretch To are reset to how far the target is', () => {
    const [ctx, t, c] = pair();
    const far = Math.hypot(3, 2, 1);
    for (const [type, key, op] of [['LIMIT_DISTANCE', 'distance', 'limitdistance_reset'], ['STRETCH_TO', 'rest', 'stretchto_reset']]) {
      const x = put(c, type, t, { [key]: 9 });
      ok(ctx, `constraint.${op}`, { constraint: x.name });
      near([x[key]], [far], 1e-9, type);
    }
  });
  test('Weights of the targets of an Armature constraint add up to one', () => {
    const [ctx, , c] = pair();
    c.constraints.push(createConstraint('ARMATURE'));
    for (let i = 0; i < 3; i++) ok(ctx, 'constraint.add_target');
    c.constraints[0].targets.forEach((x, i) => { x.weight = i + 1; });
    ok(ctx, 'constraint.normalize_target_weights');
    near(c.constraints[0].targets.map((x) => x.weight), [1 / 6, 2 / 6, 3 / 6], 1e-12);
    ok(ctx, 'constraint.remove_target', { index: 0 });
    assert.equal(c.constraints[0].targets.length, 2);
  });
});

describe('objects: quick effects', () => {
  const want = R.mesh.quick;
  test('Quick Explode gives each object its particles, pieces and fade', () => {
    const ctx = scene();
    const [a, b] = [cube(ctx, 'A'), cube(ctx, 'B', [3, 0, 0])];
    pick(ctx, [a, b], a);
    ok(ctx, 'object.quick_explode', { amount: 10, frame_duration: 20, frame_start: 10, frame_end: 60 });
    for (const o of [a, b]) {
      assert.deepEqual([o.particles[0].count, o.particles[0].frameStart, o.particles[0].frameEnd, o.particles[0].lifetime], [10, 10, 40, 20]);
      assert.deepEqual([o.modifiers[0].type, o.modifiers[0].particleUv, o.modifiers[0].showUnborn, o.modifiers[0].showDead, o.materials.length], ['EXPLODE', 'Explode fade', true, false, 1]);
    }
    ctx.doc.frame = 9;
    assert.equal(evaluatedMesh(ctx.doc, a).faces.length, 6);
    ctx.doc.frame = 100;
    assert.equal(evaluatedMesh(ctx.doc, a).faces.length, 0);
    ok(ctx, 'object.quick_explode', { style: 'BLEND' });
    assert.deepEqual([a, b].map((o) => [o.particles[1].physics, o.modifiers[1].showUnborn, o.modifiers[1].showDead]), [['KEYED', false, true], ['KEYED', true, false]]);
  });
  test('Quick Smoke and Quick Liquid put a domain round what is selected', () => {
    for (const [id, key] of [['smoke', 'smoke'], ['liquid', 'liquid']]) {
      const ctx = scene();
      const a = cube(ctx, 'A', [1, 0, 0], { scale: [1, 0.5, 2] });
      pick(ctx, [a]);
      ok(ctx, `object.quick_${id}`);
      const d = ctx.doc.objects.at(-1);
      assert.equal(d.name, want[key]?.[0] ?? d.name);
      near(d.location, [1, 0, id === 'smoke' ? 1 : -1], 1e-9, id);
      near(d.scale, [2, 1.5, 4], 1e-9, id);
      assert.equal(a.displayType, 'WIRE');
      assert.equal(d.materials.length, 1);
    }
  });
  test('Quick Fur grows as many strands as the reference, which stand on the mesh and follow it', () => {
    for (const [density, count] of [['LOW', 1144], ['MEDIUM', 10300]]) {
      const ctx = scene();
      run(ctx, 'mesh.primitive_uv_sphere_add');
      const o = ctx.doc.objects.at(-1);
      ok(ctx, 'object.quick_fur', { density });
      const hair = ctx.doc.objects.at(-1);
      assert.ok(Math.abs(hair.data.sizes.length - count) < count * 0.03, `${hair.data.sizes.length} strands`);
      const p = hair.data.attributes.position.values;
      for (let c = 0; c < hair.data.sizes.length; c += 97) { const root = p[c * 8]; assert.ok(Math.hypot(...root) > 0.98 && Math.hypot(...root) < 1.0001); near([Math.hypot(...p[c * 8 + 7].map((x, k) => x - root[k]))], [0.1], 0.02); }
      if (density !== 'LOW') continue;
      const spot = () => Array.from(objectSet(ctx.doc, hair).curves.attrs.get('position').data.slice(0, 3));
      const before = spot();
      near(before, p[0], 1e-6, 'at rest');
      o.data.shapeKeys = [{ name: 'Up', value: 1, verts: o.data.verts.map((v) => [v[0], v[1], v[2] + 2]) }];
      ctx.doc._rev++;
      near(spot(), [before[0], before[1], before[2] + 2], 1e-6, 'with the mesh');
    }
  });
  test('Random hair and points come out in the reference\'s sizes', () => {
    const ctx = scene();
    ok(ctx, 'object.curves_random_add');
    const hair = ctx.doc.objects.at(-1);
    assert.deepEqual([hair.name, hair.type, hair.data.sizes.length, hair.data.attributes.position.values.length], ['Curves', 'CURVES', 500, 4000]);
    ok(ctx, 'object.pointcloud_random_add');
    const points = ctx.doc.objects.at(-1);
    assert.deepEqual([points.name, points.type, points.data.attributes.position.values.length], ['PointCloud', 'POINTCLOUD', 400]);
    assert.ok(points.data.attributes.position.values.flat().every((x) => Math.abs(x) <= 1) && points.data.attributes.radius.values.every((x) => x >= 0 && x <= 0.05));
  });
});

test('A baked ocean keeps its frames and settings, and foam gathers and fades over them', () => {
  const ctx = { doc: createDocument() };
  const o = addObject(ctx.doc, { type: 'MESH', name: 'Sea', data: cubeMesh(2) });
  ctx.doc.selected = [o.id]; ctx.doc.activeId = o.id;
  const mod = { ...createModifier('OCEAN'), resolution: 16, size: 20, waveScale: 4, useFoam: true, foamCoverage: 0.1, frameStart: 3, frameEnd: 6, foamFade: 0.5 };
  o.modifiers.push(mod);
  const at = (frame) => { setFrame(ctx.doc, frame); return evaluatedMesh(ctx.doc, o); };
  const live = Object.fromEntries([1, 3, 4, 5, 6, 8].map((f) => [f, at(f)]));
  run(ctx, 'object.ocean_bake', { modifier: mod.name });
  // Out of order, as someone scrubs.
  const got = Object.fromEntries([6, 1, 4, 3, 5, 8].map((f) => [f, at(f)]));
  for (const [f, like] of [[1, 3], [3, 3], [4, 4], [6, 6], [8, 6]]) assert.deepEqual(got[f].verts, live[like].verts, `frame ${f}`);
  let left = live[3].foam;
  // The square of what was there stays, times the fade, three quarters of it at least (the exact rule: objects-ocean.test.js).
  for (const f of [4, 5, 6]) {
    const [most, least] = [0.5, 0.375].map((part) => live[f].foam.map((x, i) => Math.min(1, x + part * left[i] ** 2)));
    left = got[f].foam;
    left.forEach((x, i) => assert.ok(x < most[i] + 1e-5 && x > least[i] - 1e-5));
  }
  assert.ok(got[6].foam.reduce((a, b) => a + b) > live[6].foam.reduce((a, b) => a + b));
  mod.waveScale = 9;
  assert.deepEqual(at(5).verts, live[5].verts);
  mod.waveScale = 4;
  run(ctx, 'object.ocean_bake', { modifier: mod.name, free: true });
  assert.equal(mod.baked, undefined);
  assert.deepEqual(at(8).verts, live[8].verts);
});
