// Operators on whole objects, against numbers taken from the program this one follows.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { addObject, createConstraint, createDocument, deserialize, getObject, serialize, worldMatrix } from '../../src/core/doc.js';
import { cubeMesh } from '../../src/core/mesh.js';
import { createModifier } from '../../src/core/modifiers.js';
import { run } from '../../src/core/ops.js';

const R = JSON.parse(readFileSync(new URL('./objects.reference.json', import.meta.url), 'utf8'));
const deg = (v) => v.map((x) => (x * 180) / Math.PI);
export const near = (a, b, eps, what) => { assert.equal(a.length, b.length, what); a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) <= eps, `${what}: ${a.map((y) => y.toFixed(4))} is not ${b.map((y) => +y.toFixed(4))}`)); };
export const context = (doc = createDocument()) => ({ doc });
export const pick = (ctx, objects, active = objects.at(-1)) => { ctx.doc.selected = objects.map((o) => o.id); ctx.doc.activeId = active.id; };
export const cube = (doc, name, location = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1]) => addObject(doc, { type: 'MESH', name, location, rotation: deg(rotation), scale, data: cubeMesh(2) });
const matrix = (doc, o) => worldMatrix(doc, o).toArray();

function three() {
  const ctx = context();
  const { doc } = ctx;
  const a = cube(doc, 'A', [1, 2, 3]);
  const b = cube(doc, 'B', [4, -1, 0.5], [0.3, 0.4, 0.5], [0.5, 2, 1]);
  const c = cube(doc, 'C', [-2, 0, 1], [0, 0, 0.7], [1.5, 1, 1]);
  for (const v of b.data.verts) if (v[0] > 0) v[0] += 0.5;
  pick(ctx, [a, b, c], c);
  return [ctx, a, b, c];
}

describe('objects: places', () => {
  test('Align puts every side, middle and reference where the reference has them', () => {
    for (const [key, want] of Object.entries(R.places.align)) {
      const [align_mode, relative_to, hq] = key.split(' ');
      const [ctx, ...objects] = three();
      ctx.doc.cursor = [0.7, 0.8, 0.9];
      run(ctx, 'object.align', { align_mode, relative_to, bb_quality: hq === '1', align_axis: ['X', 'Z'] });
      objects.forEach((o, i) => near(o.location, want[i], 2e-5, `${key} ${o.name}`));
    }
  });
  test('Randomize Transform draws the same numbers for the same seed', () => {
    const p = { loc: [1, 2, 3], rot: deg([0.5, 0.2, 0.1]), scale: [1.5, 2, 1] };
    const cases = { a: { random_seed: 0 }, even: { random_seed: 7, scale_even: true }, delta: { random_seed: 3, use_delta: true }, noloc: { random_seed: 3, use_loc: false, use_rot: false } };
    for (const [key, more] of Object.entries(cases)) {
      const [ctx, ...objects] = three();
      run(ctx, 'object.randomize_transform', { ...p, ...more });
      objects.forEach((o, i) => {
        const w = R.places.random[key][i];
        near(o.location, w[1], 2e-5, `${key} location`); near(o.rotation, deg(w[2]), 1e-3, `${key} rotation`); near(o.scale, w[3], 2e-5, `${key} scale`);
        near(o.deltaLocation ?? [0, 0, 0], w[4], 2e-5, `${key} delta location`); near(o.deltaRotation ?? [0, 0, 0], deg(w[5]), 1e-3, `${key} delta rotation`); near(o.deltaScale ?? [1, 1, 1], w[6], 2e-5, `${key} delta scale`);
      });
    }
  });
  test('Transforms to Deltas keeps the object where it was, and deltas survive saving', () => {
    for (const [key, [before, want]] of Object.entries(R.places.deltas)) {
      const [mode, reset] = key.split(' ');
      const ctx = context();
      const a = cube(ctx.doc, 'A', [1, 2, 3], [0.3, 0.4, 0.5], [1, 2, 3]);
      Object.assign(a, { deltaLocation: [0.1, 0.2, 0.3], deltaRotation: deg([0.2, 0, 0.1]), deltaScale: [2, 1, 0.5] });
      near(matrix(ctx.doc, a), before, 2e-5, 'before');
      pick(ctx, [a]);
      run(ctx, 'object.transforms_to_deltas', { mode, reset_values: reset === 'True' });
      near(a.location, want[0], 1e-5, key); near(a.deltaLocation, want[3], 1e-5, key); near(a.deltaRotation, deg(want[4]), 1e-3, key); near(a.deltaScale, want[5], 1e-5, key);
      near(matrix(ctx.doc, a), want[6], 3e-5, `${key} matrix`);
      const back = deserialize(serialize(ctx.doc));
      near(matrix(back, back.objects[0]), want[6], 3e-5, `${key} saved`);
    }
  });
  test('Animated Transforms to Deltas moves the curves over', () => {
    const ctx = context();
    const a = cube(ctx.doc, 'A', [2.5, 3.5, 4.5]);
    a.anim = { fcurves: { 'location.0': [{ f: 1, v: 1 }, { f: 11, v: 4 }] } };
    pick(ctx, [a]);
    run(ctx, 'object.anim_transforms_to_deltas');
    assert.deepEqual([a.location, a.deltaLocation, Object.keys(a.anim.fcurves)], [[0, 0, 0], [2.5, 3.5, 4.5], ['deltaLocation.0']]);
  });
});

describe('objects: parents', () => {
  const pair = () => { const ctx = context(); const p = cube(ctx.doc, 'P', [1, 2, 3], [0.3, 0.4, 0.5], [1, 2, 1]); const c = cube(ctx.doc, 'C', [4, 0, 1], [0.1, 0, 0.2], [1, 1, 2]); pick(ctx, [c, p], p); return [ctx, p, c]; };
  const check = (ctx, o, want, what) => { near(o.location, want[0], 2e-5, `${what} location`); near(matrix(ctx.doc, o), want[2], 4e-5, `${what} world`); };
  test('Set Parent to an object, a vertex and three vertices leaves the child where it is', () => {
    for (const type of ['OBJECT', 'VERTEX', 'VERTEX_TRI']) {
      const [ctx, , c] = pair();
      run(ctx, 'object.parent_set', { type });
      check(ctx, c, R.places.parent[type], type);
    }
  });
  test('A child of three vertices turns with them', () => {
    const [ctx, p, c] = pair();
    run(ctx, 'object.parent_set', { type: 'VERTEX_TRI' });
    const was = matrix(ctx.doc, c);
    for (const v of p.data.verts) [v[0], v[1]] = [-v[1], v[0]];
    const is = matrix(ctx.doc, c);
    assert.ok(Math.hypot(was[12] - is[12], was[13] - is[13], was[14] - is[14]) > 1);
  });
  test('Parent without inverse, with and without keeping the transform', () => {
    const [ctx, p, c] = pair();
    run(ctx, 'object.parent_no_inverse_set', {});
    check(ctx, c, R.places.parent.noinverse, 'noinverse');
    pick(ctx, [c]); run(ctx, 'object.parent_clear', { type: 'CLEAR' });
    check(ctx, c, R.places.parent.clear, 'clear');
    pick(ctx, [c, p], p); run(ctx, 'object.parent_no_inverse_set', { keep_transform: true });
    check(ctx, c, R.places.parent.noinversekeep, 'noinversekeep');
    pick(ctx, [c]); run(ctx, 'object.parent_clear', { type: 'CLEAR_KEEP_TRANSFORM' });
    check(ctx, c, R.places.parent.clearkeep, 'clearkeep');
    pick(ctx, [c, p], p); run(ctx, 'object.parent_set', {}); pick(ctx, [c]); run(ctx, 'object.parent_inverse_apply');
    check(ctx, c, R.places.parent.inverseapply, 'inverseapply');
  });
  test('Clear Origin puts the child at its parent', () => {
    const ctx = context(); const p = cube(ctx.doc, 'P'); const c = cube(ctx.doc, 'C', [4, 0, 1]);
    c.parent = p.id; c.parentInverse = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1];
    pick(ctx, [c]); run(ctx, 'object.origin_clear');
    check(ctx, c, R.places.parent.originclear, 'originclear');
  });
  test('Make Vertex Parent in edit mode', () => {
    const [ctx, p, c] = pair();
    ctx.doc.mode = 'EDIT'; p.data.selV = [0]; ctx.doc.beforeEdit = [c.id];
    const was = matrix(ctx.doc, c);
    run(ctx, 'object.vertex_parent_set');
    assert.deepEqual([c.parentType, c.parentVerts], ['VERTEX', [0]]);
    near(matrix(ctx.doc, c), was, 1e-9, 'stays');
  });
  test('Make Track looks along the axis of each kind, and clearing can keep the turn', () => {
    for (const type of ['DAMPTRACK', 'TRACKTO', 'LOCKTRACK']) {
      const ctx = context(); const p = cube(ctx.doc, 'P', [1, 2, 3]); const c = cube(ctx.doc, 'C', [4, 0, 1]);
      pick(ctx, [c, p], p); run(ctx, 'object.track_set', { type });
      near(matrix(ctx.doc, c), R.places.track[type][5], 3e-5, type);
      const cam = addObject(ctx.doc, { type: 'CAMERA', name: 'K', location: [0, 5, 0] });
      pick(ctx, [cam, p], p); run(ctx, 'object.track_set', { type });
      near(matrix(ctx.doc, cam), R.places.track[`${type} cam`][4], 3e-5, `${type} cam`);
      pick(ctx, [cam]); run(ctx, 'object.track_clear', { type: 'CLEAR_KEEP_TRANSFORM' });
      assert.equal(cam.constraints.length, 0);
      near(matrix(ctx.doc, cam), R.places.track[`${type} clear`][1], 3e-5, `${type} clear`);
    }
  });
});

describe('objects: selecting and links', () => {
  const tree = () => {
    const ctx = context(); const { doc } = ctx;
    const a = cube(doc, 'A'); const e = (name, type, parent) => Object.assign(type === 'MESH' ? cube(doc, name) : addObject(doc, { type, name }), { parent: parent?.id ?? null });
    const b = e('B', 'MESH', a); const c = e('C', 'EMPTY', b); const d = e('D', 'LIGHT', a); const f = [e('E', 'EMPTY'), e('F.L', 'EMPTY'), e('F.R', 'MESH')];
    return [ctx, a, b, c, d, ...f];
  };
  const names = (ctx) => ctx.doc.objects.filter((o) => ctx.doc.selected.includes(o.id)).map((o) => o.name);
  const active = (ctx) => getObject(ctx.doc, ctx.doc.activeId).name;
  const same = (ctx, want, what) => assert.deepEqual([...names(ctx), active(ctx)], want, what);
  test('Select Grouped, Hierarchy, More, Less, Mirror, Pattern and by Type pick what the reference picks', () => {
    const S = R.more.select;
    const tryRun = (ctx, id, p) => { run(ctx, id, p); };
    for (const type of ['CHILDREN_RECURSIVE', 'CHILDREN', 'PARENT', 'SIBLINGS', 'TYPE', 'PASS', 'COLOR']) for (const extend of [false, true]) {
      const [ctx, ...o] = tree(); o[3].passIndex = 2; o[4].passIndex = 2;
      pick(ctx, [type.startsWith('CHILD') ? o[0] : type === 'PASS' ? o[3] : o[1]]);
      tryRun(ctx, 'object.select_grouped', { type, extend });
      same(ctx, S[`${type} ${extend ? 'True' : 'False'}`], type);
    }
    for (const direction of ['PARENT', 'CHILD']) for (const extend of [false, true]) { const [ctx, ...o] = tree(); pick(ctx, [o[1]]); run(ctx, 'object.select_hierarchy', { direction, extend }); same(ctx, S[`hier ${direction} ${extend ? 'True' : 'False'}`], direction); }
    for (const op of ['select_more', 'select_less']) { const [ctx, ...o] = tree(); pick(ctx, [o[0], o[1]]); run(ctx, `object.${op}`); assert.deepEqual(names(ctx), S[op]); }
    { const [ctx, ...o] = tree(); pick(ctx, [o[1]]); run(ctx, 'object.select_more'); assert.deepEqual(names(ctx), S.more1); }
    { const [ctx, ...o] = tree(); pick(ctx, o, o[1]); run(ctx, 'object.select_less'); assert.deepEqual(names(ctx), S.lessall); }
    for (const extend of [false, true]) { const [ctx, ...o] = tree(); pick(ctx, [o[5], o[0]]); run(ctx, 'object.select_mirror', { extend }); same(ctx, S[`mirror ${extend ? 'True' : 'False'}`], 'mirror'); }
    for (const [pattern, cs] of [['f*', false], ['f*', true], ['?', false], ['[A-C]', false]]) { const [ctx, ...o] = tree(); pick(ctx, [o[4]]); run(ctx, 'object.select_pattern', { pattern, case_sensitive: cs, extend: false }); same(ctx, S[`pat ${pattern} ${cs ? 'True' : 'False'}`], pattern); }
    { const [ctx, ...o] = tree(); pick(ctx, [o[0]]); run(ctx, 'object.select_by_type', { type: 'EMPTY' }); same(ctx, S.type, 'type'); }
  });
  test('Select Random is the same for a seed and keeps to the ratio', () => {
    const ctx = context(); for (let i = 0; i < 400; i++) addObject(ctx.doc, { type: 'EMPTY', name: `E${i}` });
    ctx.doc.selected = []; run(ctx, 'object.select_random', { ratio: 0.3, seed: 4 });
    const first = [...ctx.doc.selected]; ctx.doc.selected = []; run(ctx, 'object.select_random', { ratio: 0.3, seed: 4 });
    assert.deepEqual(ctx.doc.selected, first); assert.ok(first.length > 90 && first.length < 150, first.length);
  });
  test('Linked data stays one after saving and opening, and Make Single User parts it', () => {
    const ctx = context(); const a = cube(ctx.doc, 'A'); const b = cube(ctx.doc, 'B'); a.modifiers.push(createModifier('SUBSURF'));
    pick(ctx, [a, b], a); run(ctx, 'object.make_links_data', { type: 'OBDATA' });
    assert.equal(a.data, b.data);
    const back = deserialize(serialize(ctx.doc)); assert.equal(back.objects[0].data, back.objects[1].data);
    back.objects[0].data.verts[0][0] = 9; assert.equal(back.objects[1].data.verts[0][0], 9);
    run(ctx, 'object.make_links_data', { type: 'MODIFIERS' }); assert.deepEqual(b.modifiers.map((m) => m.type), ['SUBSURF']); assert.notEqual(a.modifiers[0], b.modifiers[0]);
    pick(ctx, [b]); run(ctx, 'object.make_single_user', { obdata: true }); assert.notEqual(a.data, b.data); assert.deepEqual(a.data.verts, b.data.verts);
  });
  test('Duplicate Linked points copies at each other', () => {
    const ctx = context(); const a = cube(ctx.doc, 'A'); const b = cube(ctx.doc, 'B'); b.parent = a.id; b.constraints.push({ ...createConstraint('COPY_LOCATION'), target: a.id });
    pick(ctx, [a, b], a); run(ctx, 'object.duplicate_move_linked', { value: [1, 0, 0] });
    const [a2, b2] = ctx.doc.objects.slice(2);
    assert.equal(b2.parent, a2.id); assert.equal(b2.constraints[0].target, a2.id); assert.equal(a2.data, a.data); assert.deepEqual(a2.location, [1, 0, 0]); assert.equal(ctx.doc.activeId, a2.id);
  });
});
