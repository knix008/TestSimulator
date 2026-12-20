// What meshes carry: vertex groups, shape keys and material slots, through their operators and against reference numbers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { addObject, createDocument, defaultMaterial } from '../../src/core/doc.js';
import { createMesh } from '../../src/core/mesh.js';
import { run } from '../../src/core/ops.js';

const R = JSON.parse(readFileSync(new URL('./objects.reference.json', import.meta.url), 'utf8')).mesh;
const all = R.verts.map((_, i) => i);
const copy = (x) => structuredClone(x);
const grid = (more = {}) => createMesh(copy(R.verts), copy(R.faces), more);
const weights = (mesh) => Object.fromEntries(mesh.vgroups.map((g) => [g.name, g.w]));
const scene = (...meshes) => {
  const doc = createDocument();
  const list = meshes.map((data, i) => addObject(doc, { type: 'MESH', name: 'GHI'[i], data }));
  doc.selected = list.map((o) => o.id);
  doc.activeId = list[0].id;
  return [{ doc }, ...list];
};
const grouped = () => grid({ vgroups: Object.entries(R.weights).map(([name, w]) => ({ name, w: { ...w } })), activeGroup: 0 });
const sameWeights = (a, b, what, eps = 2e-6) => {
  assert.deepEqual(Object.keys(a), Object.keys(b), what);
  for (const n of Object.keys(b)) {
    assert.deepEqual(Object.keys(a[n]).sort(), Object.keys(b[n]).sort(), `${what} ${n}: who is in`);
    for (const i of Object.keys(b[n])) assert.ok(Math.abs(a[n][i] - b[n][i]) < eps, `${what} ${n} ${i}: ${a[n][i]} is not ${b[n][i]}`);
  }
};
const samePoints = (a, b, what, eps = 1e-5) => { assert.equal(a.length, b.length, what); a.forEach((v, i) => v.forEach((x, k) => assert.ok(Math.abs(x - b[i][k]) < eps, `${what} ${i}: ${v} is not ${b[i]}`))); };

describe('objects: vertex groups', () => {
  const CASES = {
    smooth1: ['smooth', { factor: 0.5, repeat: 1 }, all], smooth2: ['smooth', { factor: 0.7, repeat: 3, expand: 0.4 }, all], smooth3: ['smooth', { factor: 0.7, repeat: 2, expand: -0.6 }, all],
    smoothall: ['smooth', { group_select_mode: 'ALL', factor: 1, repeat: 1 }, all], smoothsel: ['smooth', { factor: 0.5, repeat: 2 }, [0, 1, 4, 5, 6]],
    levels: ['levels', { group_select_mode: 'ALL', offset: 0.1, gain: 1.5 }], quant: ['quantize', { group_select_mode: 'ALL', steps: 3 }], invert: ['invert', { group_select_mode: 'ALL' }],
    invert2: ['invert', { group_select_mode: 'ALL', auto_assign: false, auto_remove: false }], clean: ['clean', { group_select_mode: 'ALL', limit: 0.25 }], cleankeep: ['clean', { group_select_mode: 'ALL', limit: 0.9, keep_single: true }],
    limit: ['limit_total', { group_select_mode: 'ALL', limit: 1 }], norm: ['normalize', {}, null, 1], normall: ['normalize_all', { group_select_mode: 'ALL', lock_active: false }], normalllock: ['normalize_all', { group_select_mode: 'ALL', lock_active: true }],
    mirror: ['mirror', { flip_group_names: false }], mirrorflip: ['mirror', {}], mirrorall: ['mirror', { all_groups: true }], copy: ['copy', {}], movedown: ['move', { direction: 'DOWN' }],
    remove_from: ['remove_from', {}, [1, 2, 3]], remove_fromall: ['remove_from', { use_all_groups: true }, [1, 2, 3]], remove_fromverts: ['remove_from', { use_all_verts: true }, [1, 2, 3]], assign_new: ['assign_new', {}, [1, 2, 3]],
  };
  for (const [name, [op, props, picked, active = 0]] of Object.entries(CASES)) test(`Vertex groups: ${name} gives the reference's weights`, () => {
    const [ctx, o] = scene(grouped());
    if (picked) { ctx.doc.mode = 'EDIT'; o.data.selV = [...picked]; }
    o.data.activeGroup = active;
    assert.equal(run(ctx, `object.vertex_group_${op}`, props), 'FINISHED');
    sameWeights(weights(o.data), R.vg[name], name);
  });
  test('Locks change for all, the active and the others, and locked groups stay as they are', () => {
    for (const [key, want] of Object.entries(R.locks)) {
      const [action, mask] = key.split(' ');
      const [ctx, o] = scene(grouped());
      o.data.vgroups[1].lock = true;
      run(ctx, 'object.vertex_group_lock', { action, mask });
      assert.deepEqual(o.data.vgroups.map((g) => (g.lock ? 1 : 0)), want, key);
    }
    const [ctx, o] = scene(grouped());
    o.data.vgroups[0].lock = true;
    const before = copy(o.data.vgroups[0].w);
    run(ctx, 'object.vertex_group_invert', { group_select_mode: 'ALL' });
    assert.deepEqual(o.data.vgroups[0].w, before);
  });
  test('Groups go to another mesh with as many vertices, and one vertex has tools of its own', () => {
    const [ctx, a, b] = scene(grouped(), grid());
    run(ctx, 'object.vertex_group_copy_to_selected');
    sameWeights(weights(b.data), R.copysel, 'copied');
    ctx.doc.mode = 'EDIT';
    a.data.selV = [3, 5, 7];
    run(ctx, 'object.vertex_weight_copy');
    sameWeights(weights(a.data), R.vw.copy, 'vertex copy');
    run(ctx, 'object.vertex_weight_normalize_active_vertex');
    sameWeights(weights(a.data), R.vw.norm, 'vertex normalized');
  });
});

describe('objects: shape keys and slots', () => {
  const k = R.keys;
  const keyed = () => { const basis = k.start[0][0]; return createMesh(copy(k.start[0][3]), copy(R.faces), { basisName: basis, shapeKeys: k.start.slice(1).map(([name, value, rel, verts]) => ({ name, value, verts: copy(verts), ...(rel !== basis ? { relative: rel } : {}) })) }); };
  const names = (mesh) => [mesh.basisName, ...mesh.shapeKeys.map((x) => x.name)];
  test('Shape keys move, copy, mirror and go as in the reference', () => {
    for (const type of ['TOP', 'UP', 'DOWN', 'BOTTOM']) { const [ctx, o] = scene(keyed()); o.data.activeKey = 1; run(ctx, 'object.shape_key_move', { type }); assert.deepEqual(names(o.data), k[`move ${type}`]); }
    let [ctx, o] = scene(keyed());
    o.data.activeKey = 1;
    run(ctx, 'object.shape_key_copy');
    assert.deepEqual(names(o.data), k.copy.map((x) => x[0]));
    [ctx, o] = scene(keyed());
    o.data.activeKey = 1;
    run(ctx, 'object.shape_key_mirror');
    samePoints(o.data.shapeKeys[0].verts, k.mirror[3], 'mirror');
    for (const [apply_mix, want] of [[false, 'removeall'], [true, 'removemix']]) { [ctx, o] = scene(keyed()); run(ctx, 'object.shape_key_remove', { all: true, apply_mix }); assert.equal(o.data.shapeKeys.length, 0); samePoints(o.data.verts, k[want], want); }
    [ctx, o] = scene(keyed());
    run(ctx, 'object.shape_key_clear');
    assert.deepEqual([0, ...o.data.shapeKeys.map((x) => x.value)], k.clear);
  });
  test('Material slots move, lose the unused and go to other objects', () => {
    const [ctx, a, b] = scene(grid(), grid());
    ctx.doc.selected = [a.id];
    const mats = ['P', 'Q', 'R'].map((n) => { const m = defaultMaterial(n); ctx.doc.materials.push(m); return m; });
    a.materials = mats.map((m) => m.id);
    a.data.faceMat = [...R.slots.start[1]];
    const state = () => [a.materials.map((id) => mats.find((m) => m.id === id).name), a.data.faceMat];
    ctx.activeSlot = 0;
    run(ctx, 'object.material_slot_move', { direction: 'DOWN' });
    assert.deepEqual(state(), R.slots.down);
    run(ctx, 'object.material_slot_remove_unused');
    assert.deepEqual(state(), R.slots.unused);
    ctx.doc.selected = [a.id, b.id];
    run(ctx, 'object.material_slot_copy');
    assert.deepEqual(b.materials, a.materials);
    ctx.doc.selected = [a.id];
    run(ctx, 'object.material_slot_remove_all');
    assert.deepEqual(state(), R.slots.all);
  });
});
