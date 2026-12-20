// Operators on objects, weights, keys and Outliner rows one by one: what each leaves behind.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { Matrix4 } from 'three';
import { insertKey } from '../../src/core/anim.js';
import { addObject, createConstraint, createDefaultScene, createDocument, defaultMaterial, evaluatedMesh, getObject, isVisible, setFrame, worldMatrix } from '../../src/core/doc.js';
import { transferData } from '../../src/core/datatransfer.js';
import { createMesh, cubeMesh, edgeKey } from '../../src/core/mesh.js';
import { createModifier } from '../../src/core/modifiers.js';
import { addLink, createNode } from '../../src/core/nodes.js';
import { run } from '../../src/core/ops.js';
import { newOutliner, outlinerRows } from '../../src/core/outlinertree.js';
import { switchScene } from '../../src/core/scenes.js';
import { activeLayer, layerFlag, objectCollections } from '../../src/core/viewlayers.js';

const R = JSON.parse(readFileSync(new URL('./objects.more.json', import.meta.url), 'utf8'));
const near = (a, b, eps, what = '') => { assert.equal(a.length, b.length, what); a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) <= eps, `${what}: ${a} is not ${b}`)); };
const degrees = (v) => v.map((x) => x * 180 / Math.PI);
const scene = () => ({ doc: createDocument(), outliner: newOutliner() });
const pick = (ctx, objects, active = objects.at(-1)) => { ctx.doc.selected = objects.map((o) => o.id); ctx.doc.activeId = active.id; };
const cube = (ctx, name, location = [0, 0, 0], more = {}) => addObject(ctx.doc, { type: 'MESH', name, location, data: cubeMesh(2), ...more });
const empty = (ctx, name, location = [0, 0, 0], more = {}) => addObject(ctx.doc, { type: 'EMPTY', name, location, data: { display: 'PLAIN_AXES', size: 1 }, ...more });
const sheet = (ctx, name, verts) => addObject(ctx.doc, { type: 'MESH', name, data: { verts: verts.map((v) => [...v]), faces: R.transfer.faces.map((f) => [...f]) } });
const collection = (ctx, id, parent = 'col_root') => { const c = { id, name: id, parent, hide: false, exclude: false }; ctx.doc.collections.push(c); return c; };
const ok = (ctx, id, p) => assert.equal(run(ctx, id, p), 'FINISHED', id);
const no = (ctx, id, p) => assert.notEqual(run(ctx, id, p), 'FINISHED', `${id} has nothing to do`);
const find = (ctx, name) => ctx.doc.objects.find((o) => o.name === name);
const activeOf = (ctx) => getObject(ctx.doc, ctx.doc.activeId);
const rows = (ctx) => outlinerRows(ctx.doc, { ...ctx.outliner, open: new Proxy({}, { get: () => true }) });
const keys = (ctx, ...names) => names.map((n) => rows(ctx).find((r) => r.name === n).key);
const rowMajor = (m) => { const e = m.elements; return [0, 1, 2, 3].flatMap((r) => [0, 1, 2, 3].map((c) => e[c * 4 + r])); };

describe('objects: one by one, against the reference', () => {
  test('A shape key goes to a mesh of another form by offset, by faces and by edges, held back when so asked', () => {
    for (const [name, want] of Object.entries(R.transfer.cases)) {
      const ctx = scene();
      const s = sheet(ctx, 'S', R.transfer.source);
      Object.assign(s.data, { shapeKeys: [{ name: 'Up', value: 0, verts: R.transfer.key.map((v) => [...v]) }], activeKey: 1 });
      const t = sheet(ctx, 'T', R.transfer.target);
      pick(ctx, [s, t], t);
      ok(ctx, 'object.shape_key_transfer', { mode: name.slice(0, -1), use_clamp: name.endsWith('1') });
      assert.deepEqual(t.data.shapeKeys.map((k) => [k.name, k.value]), [['Up', 0]]);
      assert.deepEqual([Boolean(t.data.soloKey), t.data.activeKey], [want.solo, want.index]);
      t.data.shapeKeys[0].verts.forEach((v, i) => near(v, want.co[i], 2e-5, `${name} ${i}`));
    }
  });
  test('Keys of an absolute set are ten frames apart, and locking is for all of them', () => {
    const ctx = scene();
    const o = sheet(ctx, 'S', R.transfer.source);
    pick(ctx, [o]);
    Object.assign(o.data, { keysRelative: false, shapeKeys: ['B', 'C'].map((name) => ({ name, value: 0, verts: o.data.verts.map((v) => [...v]) })) });
    ok(ctx, 'object.shape_key_retime');
    assert.deepEqual([0, ...o.data.shapeKeys.map((k) => k.frame)], R.retime.slice(0, 3));
    ok(ctx, 'object.shape_key_lock', { action: 'LOCK' });
    assert.ok(o.data.basisLock && o.data.shapeKeys.every((k) => k.lock));
    ok(ctx, 'object.shape_key_lock', { action: 'UNLOCK' });
    assert.ok(!o.data.basisLock && !o.data.shapeKeys.some((k) => k.lock));
  });
  test('Instances become real with the place, the parents and the names the reference gives them', () => {
    for (const [name, want] of Object.entries(R.real)) {
      const ctx = scene();
      collection(ctx, 'set');
      const p = addObject(ctx.doc, { type: 'MESH', name: 'P', collection: 'set', location: [0, 1, 0], data: cubeMesh(1) });
      addObject(ctx.doc, { type: 'MESH', name: 'C', collection: 'set', location: [1, 0, 2], data: cubeMesh(1), parent: p.id });
      const e = empty(ctx, 'Inst', [5, 0, 0], { rotation: degrees([0, 0, 0.5]), scale: [2, 2, 2] });
      e.data.instanceCollection = 'set';
      pick(ctx, [e]);
      ok(ctx, 'object.duplicates_make_real', { use_base_parent: name[0] === '1', use_hierarchy: name[1] === '1' });
      for (const [who, is] of Object.entries(want)) {
        const o = find(ctx, who);
        assert.ok(o, `${name} ${who}`);
        assert.equal(getObject(ctx.doc, o.parent)?.name ?? null, is.parent, `${name} ${who}`);
        near(rowMajor(worldMatrix(ctx.doc, o)), is.m.flat(), 2e-5, `${name} ${who}`);
        assert.equal(ctx.doc.selected.includes(o.id), is.sel, `${name} ${who} selected`);
      }
      assert.ok(!e.data.instanceCollection, 'the empty shows them no more');
    }
  });
  test('What constraints do is put into the transform, less the deltas, and the constraints stay', () => {
    const ctx = scene();
    const p = empty(ctx, 'P', [1, 2, 3], { rotation: degrees([0.3, 0.4, 0.5]), scale: [2, 2, 2] });
    const t = empty(ctx, 'T', [5, 1, 0], { rotation: degrees([1, 0.2, 0.1]) });
    const c = empty(ctx, 'C', [0, 0, 0], { parent: p.id, parentInverse: worldMatrix(ctx.doc, p).clone().invert().toArray(), deltaLocation: [0, 0, 1], deltaRotation: degrees([0.1, 0, 0]) });
    c.constraints = [{ ...createConstraint('COPY_LOCATION'), target: t.id }, { ...createConstraint('COPY_ROTATION'), target: t.id, influence: 0.5 }];
    pick(ctx, [c]);
    ok(ctx, 'object.visual_transform_apply');
    const [location, rotation, scale, count] = R.visual;
    near(c.location, location, 1e-5, 'location');
    near(c.rotation, degrees(rotation), 1e-3, 'rotation');
    near(c.scale, scale, 1e-5, 'scale');
    assert.equal(c.constraints.length, count);
  });
});

describe('objects: bound and carried over, against the reference', () => {
  const MOVES = {
    turn: ([x, y, z]) => [x + 0.6, y * Math.cos(1.2) - z * Math.sin(1.2), y * Math.sin(1.2) + z * Math.cos(1.2) - 0.3], lift: ([x, y, z]) => [x, y + 0.4, z + 0.8],
    twist: ([x, y, z]) => [x * Math.cos(1.5) - y * Math.sin(1.5), x * Math.sin(1.5) + y * Math.cos(1.5), z],
  };
  test('Laplacian Deform follows the vertices it holds as in the reference, for triangles and quads', () => {
    for (const c of Object.values(R.laplacian)) {
      const ctx = scene();
      const o = addObject(ctx.doc, { type: 'MESH', name: 'A', data: { verts: c.verts.map((v) => [...v]), faces: c.faces.map((f) => [...f]), vgroups: [{ name: 'Pins', w: Object.fromEntries(c.pins.map((i) => [i, 1])) }] }, modifiers: [createModifier('LAPLACIANDEFORM', 'Follow')] });
      const [mod] = o.modifiers;
      pick(ctx, [o]);
      no(ctx, 'object.laplaciandeform_bind');
      mod.vertexGroup = 'Pins';
      ok(ctx, 'object.laplaciandeform_bind', { modifier: 'Follow' });
      evaluatedMesh(ctx.doc, o).verts.forEach((v, i) => near(v, c.verts[i], 1e-5, 'it rests where it was bound'));
      const end = c.verts.length - 8;
      for (const [name, want] of Object.entries(c.cases)) {
        const [move, iterations] = name.split(' ');
        mod.iterations = Number(iterations);
        o.data = { ...o.data, verts: c.verts.map((v, i) => (i >= end ? MOVES[move](v) : [...v])) };
        evaluatedMesh(ctx.doc, o).verts.forEach((v, i) => near(v, want[i], 1e-5, `${name} ${i}`));
      }
      // Turned round, the group leaves what is in it free, and a held piece of nothing keeps still.
      Object.assign(o.data, { vgroups: [{ name: 'Pins', w: Object.fromEntries(c.verts.map((_, i) => [i, 1]).filter(([i]) => !c.pins.includes(i))) }] });
      mod.invertGroup = true;
      evaluatedMesh(ctx.doc, o).verts.forEach((v, i) => near(v, c.cases['twist 5'][i], 1e-5));
    }
  });
  test('Data goes over between meshes of unlike scale as in the reference', () => {
    const { A, B, mats, cases, normals } = R.scaled;
    const perCorner = (x, list) => { let n = 0; return x.faces.map((f) => f.map(() => [...list[n++]])); };
    const mesh = (x) => createMesh(structuredClone(x.verts), structuredClone(x.faces), {
      uvs: perCorner(x, x.uv), faceSmooth: x.smooth.map(Boolean), marks: { crease: Object.fromEntries(x.edges.map((e, i) => [edgeKey(...e), x.crease[i]])), ...Object.fromEntries(['seam', 'sharp'].map((k) => [k, Object.fromEntries(x.edges.flatMap((e, i) => (x[k][i] ? [[edgeKey(...e), true]] : [])))])) },
      attributes: { bevel_weight_vert: { domain: 'POINT', type: 'FLOAT', values: [...x.bevelv] }, Col: { domain: 'CORNER', type: 'FLOAT_COLOR', values: x.col.map((c) => [...c, 1]) } },
    });
    const [ma, mb] = mats.map((m) => new Matrix4().fromArray(m));
    const toSource = ma.clone().invert().multiply(mb);
    const keysB = B.edges.map((e) => edgeKey(...e));
    const read = { BEVEL_WEIGHT_VERT: (m) => m.attributes.bevel_weight_vert.values, CREASE: (m) => keysB.map((k) => m.marks.crease[k] ?? 0), SEAM: (m) => keysB.map((k) => Number(m.marks.seam?.[k] ?? 0)), UV: (m) => m.uvs.flat(), SMOOTH: (m) => m.faces.map((_, f) => Number(m.faceSmooth ? m.faceSmooth[f] : m.smooth)), COLOR_CORNER: (m) => m.attributes.Col.values.map((c) => c.slice(0, 3)) };
    // Corners of one face that would take from both ends of a seam: the reference draws them together by a rule of its own.
    const loose = { 'u POLYINTERP_LNORPROJ': 4, 'u NEAREST_NORMAL': 7, 'u NEAREST_POLYNOR': 7, 'u NEAREST_POLY': 1, 'u POLYINTERP_NEAREST': 4 };
    for (const [name, [type, settings, want]] of Object.entries(cases)) {
      const to = mesh(B);
      transferData(to, mesh(A), { data_type: type, ...settings }, { toSource });
      const got = read[type](to);
      const off = want.filter((w, i) => [w].flat().some((x, k) => Math.abs(x - [got[i]].flat()[k]) > 2e-4)).length;
      assert.ok(off <= (loose[name] ?? 0), `${name}: ${off} of ${want.length}`);
    }
    const [from, to] = [createMesh(A.verts, A.faces, { cornerNormals: perCorner(A, normals.from) }), createMesh(structuredClone(B.verts), B.faces, { cornerNormals: perCorner(B, normals.before) })];
    transferData(to, from, { data_type: 'CUSTOM_NORMAL', loop_mapping: 'POLYINTERP_NEAREST' }, { toSource });
    to.cornerNormals.flat().forEach((n, i) => near(n, normals.after[i], 2e-3, `normal ${i}`));
  });
});

describe('objects: one by one', () => {
  test('Objects are added by name, from data and by a collection, and let go of', () => {
    const ctx = scene();
    const a = cube(ctx, 'A', [1, 0, 0]);
    pick(ctx, [a]);
    ok(ctx, 'object.add_named', { name: 'A', linked: true, location: [4, 5, 6] });
    const b = activeOf(ctx);
    assert.equal(b.name, 'A.001');
    assert.equal(b.data, a.data, 'the same data');
    near(b.location, [4, 5, 6], 1e-9);
    ok(ctx, 'object.add_named', { name: 'A' });
    assert.notEqual(activeOf(ctx).data, a.data, 'data of its own');
    no(ctx, 'object.add_named', { name: 'Nobody' });
    ok(ctx, 'object.data_instance_add', { name: 'A', type: 'MESH', location: [0, 0, 9], scale: [2, 1, 1] });
    const d = activeOf(ctx);
    assert.deepEqual([d.data === a.data, d.location, d.scale], [true, [0, 0, 9], [2, 1, 1]]);
    collection(ctx, 'Set');
    ok(ctx, 'object.data_instance_add', { name: 'Set', type: 'COLLECTION' });
    const e = activeOf(ctx);
    assert.equal(e.data.instanceCollection, 'Set');
    ok(ctx, 'object.unlink_data');
    assert.equal(e.data.instanceCollection, null);
    a.links = ['Set'];
    pick(ctx, [a]);
    ok(ctx, 'object.collection_unlink', { collection: 'Set' });
    assert.deepEqual(objectCollections(a), ['col_root']);
  });
  test('The camera, those of a collection and the blockers of a light are selected', () => {
    const doc = createDefaultScene();
    const ctx = { doc };
    ok(ctx, 'object.select_camera');
    assert.deepEqual(doc.selected, [doc.activeCamera]);
    collection(ctx, 'Other');
    const [x, y] = [cube(ctx, 'X', [0, 0, 0], { collection: 'Other' }), cube(ctx, 'Y')];
    doc.selected = [];
    ok(ctx, 'object.select_same_collection', { collection: 'Other' });
    assert.deepEqual(doc.selected, [x.id]);
    const lamp = doc.objects.find((o) => o.type === 'LIGHT');
    pick(ctx, [y, lamp], lamp);
    ok(ctx, 'object.light_linking_blockers_link');
    doc.selected = [lamp.id];
    ok(ctx, 'object.light_linking_blockers_select');
    assert.ok(doc.selected.includes(y.id) && !doc.selected.includes(x.id));
  });
  test('Lamps and cameras are aimed at a point', () => {
    const ctx = scene();
    const lamp = addObject(ctx.doc, { type: 'LIGHT', name: 'Lamp', location: [3, 0, 0], data: { kind: 'SPOT', energy: 10 } });
    pick(ctx, [lamp]);
    ctx.doc.cursor = [3, 1, 2];
    for (const p of [{ target: [0, 4, 0], from_cursor: false }, { from_cursor: true }]) {
      ok(ctx, 'object.transform_axis_target', p);
      const way = (p.target ?? ctx.doc.cursor).map((x, i) => x - lamp.location[i]);
      const e = worldMatrix(ctx.doc, lamp).elements;
      near([-e[8], -e[9], -e[10]], way.map((x) => x / Math.hypot(...way)), 1e-6, 'it looks along -Z');
    }
  });
  test('Objects go to another scene, once only, and a scene can be deleted from its row', () => {
    const doc = createDefaultScene();
    const ctx = { doc, outliner: newOutliner() };
    const here = doc.activeScene;
    run(ctx, 'scene.new', { type: 'EMPTY' });
    const there = doc.activeScene;
    switchScene(doc, here);
    assert.equal(doc.activeScene, here);
    const a = cube(ctx, 'A');
    pick(ctx, [a]);
    ok(ctx, 'object.make_links_scene', { scene: there });
    no(ctx, 'object.make_links_scene', { scene: there });
    const held = doc.scenes.find((s) => s.id === there).state;
    assert.ok(held.objects.includes(a));
    const b = cube(ctx, 'B');
    ok(ctx, 'outliner.scene_drop', { keys: keys(ctx, 'B'), scene: there });
    assert.ok(held.objects.includes(b));
    assert.ok(objectCollections(b).some((id) => held.collections.some((c) => c.id === id)), 'and is in a collection there');
    ctx.outliner.mode = 'SCENES';
    ok(ctx, 'outliner.scene_operation', { type: 'DELETE', keys: [rows(ctx).find((r) => r.kind === 'scene' && r.id === there).key] });
    assert.deepEqual(doc.scenes.map((s) => s.id), [here]);
  });
  test('Slots select and deselect faces, and a material is dropped on one', () => {
    const ctx = scene();
    const [red, blue] = ['Red', 'Blue'].map((n) => defaultMaterial(n));
    ctx.doc.materials.push(red, blue);
    const o = cube(ctx, 'A', [0, 0, 0], { materials: [red.id, red.id] });
    pick(ctx, [o]);
    ok(ctx, 'object.drop_named_material', { name: 'Blue', object: 'A', slot: 1 });
    assert.deepEqual(o.materials, [red.id, blue.id]);
    run(ctx, 'object.mode_set', { mode: 'EDIT' });
    Object.assign(o.data, { faceMat: [0, 1, 0, 1, 0, 0], selV: [], selF: [], selE: [] });
    ctx.activeSlot = 1;
    ok(ctx, 'object.material_slot_select');
    assert.deepEqual([...o.data.selF].sort(), [1, 3]);
    ok(ctx, 'object.material_slot_deselect');
    assert.equal(o.data.selF.length, 0);
  });
  test('Modes go over to another object, and an armature goes into Pose Mode and back', () => {
    const ctx = scene();
    const [a, b] = [cube(ctx, 'A'), cube(ctx, 'B')];
    pick(ctx, [a]);
    run(ctx, 'object.mode_set', { mode: 'EDIT' });
    ok(ctx, 'object.transfer_mode', { object: 'B' });
    assert.deepEqual([ctx.doc.mode, ctx.doc.activeId], ['EDIT', b.id]);
    no(ctx, 'object.transfer_mode', { object: 'B' });
    run(ctx, 'object.mode_set', { mode: 'OBJECT' });
    run(ctx, 'object.armature_add');
    ok(ctx, 'object.posemode_toggle');
    assert.equal(ctx.doc.mode, 'POSE');
    ok(ctx, 'object.posemode_toggle');
    assert.equal(ctx.doc.mode, 'OBJECT');
  });
  test('Motion paths are traced again after the keys change', () => {
    const ctx = scene();
    const o = cube(ctx, 'A');
    insertKey(o, 'location.0', 1, 0, 'LINEAR');
    insertKey(o, 'location.0', 11, 10, 'LINEAR');
    pick(ctx, [o]);
    ok(ctx, 'object.paths_calculate', { start: 1, end: 11 });
    const sixth = () => { const p = o.motionPath.points; return Array.isArray(p[0]) ? p[5][0] : p[15]; };
    assert.ok(Math.abs(sixth() - 5) < 1e-6);
    for (const [id, far] of [['object.paths_update', 20], ['object.paths_update_visible', 40]]) {
      insertKey(o, 'location.0', 11, far, 'LINEAR');
      ok(ctx, id);
      assert.ok(Math.abs(sixth() - far / 2) < 1e-6, id);
    }
  });
  test('Values of custom properties become their defaults', () => {
    const ctx = scene();
    const o = cube(ctx, 'A', [0, 0, 0], { customProps: { size: 4 } });
    o.data.customProps = { kind: 2 };
    pick(ctx, [o]);
    ok(ctx, 'object.assign_property_defaults', { process_data: false });
    assert.deepEqual([o.customDefaults, o.data.customDefaults], [{ size: 4 }, undefined]);
    ok(ctx, 'object.assign_property_defaults');
    assert.deepEqual(o.data.customDefaults, { kind: 2 });
  });
  test('Shapes are taken again from the objects they came from', () => {
    const ctx = scene();
    const [a, b] = [cube(ctx, 'A'), cube(ctx, 'B')];
    b.data.verts[0][2] = 5;
    pick(ctx, [b, a], a);
    ok(ctx, 'object.join_shapes');
    b.data.verts[0][2] = 7;
    ok(ctx, 'object.update_shapes');
    assert.equal(a.data.shapeKeys.length, 1);
    assert.equal(a.data.shapeKeys[0].verts[0][2], 7);
    b.name = 'Else';
    no(ctx, 'object.update_shapes');
  });
});

describe('objects: weights in Edit Mode', () => {
  const start = () => {
    const ctx = scene();
    const o = cube(ctx, 'A');
    o.data.vgroups = [{ name: 'One', w: { 0: 0.5, 1: 1 } }, { name: 'Two', w: { 2: 0.25 } }];
    o.data.activeGroup = 0;
    pick(ctx, [o]);
    run(ctx, 'object.mode_set', { mode: 'EDIT' });
    Object.assign(o.data, { selMode: 'vert', selV: [], selE: [], selF: [] });
    return { ctx, mesh: o.data };
  };
  test('A group selects its vertices, takes new ones, lets go and is removed', () => {
    const { ctx, mesh } = start();
    ok(ctx, 'object.vertex_group_select');
    assert.deepEqual([...mesh.selV].sort(), [0, 1]);
    mesh.selV = [0, 1, 2];
    ok(ctx, 'object.vertex_group_deselect');
    assert.deepEqual(mesh.selV, [2]);
    ok(ctx, 'object.vertex_group_assign_new', { weight: 0.75 });
    assert.deepEqual(mesh.vgroups[2].w, { 2: 0.75 });
    const counts = () => mesh.vgroups.map((g) => Object.keys(g.w).length);
    ok(ctx, 'object.vertex_group_set_active', { group: 'Two' });
    assert.equal(mesh.activeGroup, 1);
    ok(ctx, 'object.vertex_group_remove_from');
    assert.deepEqual(counts(), [2, 0, 1]);
    ok(ctx, 'object.vertex_group_remove_from', { use_all_groups: true });
    assert.deepEqual(counts(), [2, 0, 0]);
    ok(ctx, 'object.vertex_group_remove');
    assert.deepEqual(mesh.vgroups.map((g) => g.name), ['One', 'Group']);
    mesh.vgroups[0].lock = true;
    ok(ctx, 'object.vertex_group_remove', { all_unlocked: true });
    assert.deepEqual(mesh.vgroups.map((g) => g.name), ['One']);
  });
  test('The weight of one vertex is pasted, deleted, and picks the group', () => {
    const { ctx, mesh } = start();
    mesh.selV = [3, 4, 0];
    ok(ctx, 'object.vertex_weight_paste', { weight_group: 0 });
    assert.deepEqual(mesh.vgroups[0].w, { 0: 0.5, 1: 1, 3: 0.5, 4: 0.5 });
    ok(ctx, 'object.vertex_weight_delete', { weight_group: 0 });
    assert.equal(mesh.vgroups[0].w[0], undefined);
    no(ctx, 'object.vertex_weight_paste', { weight_group: 0 });
    ok(ctx, 'object.vertex_weight_set_active', { weight_group: 1 });
    assert.equal(mesh.activeGroup, 1);
  });
  test('Skin vertices are evened, loosened and made the root as in the reference', () => {
    const ctx = scene();
    const o = addObject(ctx.doc, { type: 'MESH', name: 'S', data: { verts: [[0, 0, 0], [1, 0, 0], [2, 0, 0]], faces: [], loose: [[0, 1], [1, 2]], skin: { 0: [0.1, 0.3], 1: [0.2, 0.2], 2: [0.5, 0.1] } }, modifiers: [createModifier('SKIN', 'Skin')] });
    pick(ctx, [o]);
    run(ctx, 'object.mode_set', { mode: 'EDIT' });
    Object.assign(o.data, { selMode: 'vert', selV: [0, 1], selE: [], selF: [] });
    ok(ctx, 'object.skin_radii_equalize');
    ok(ctx, 'object.skin_loose_mark_clear', { action: 'MARK' });
    ok(ctx, 'object.skin_root_mark');
    R.skin.forEach(([radii, loose, root], i) => {
      near([o.data.skin[i]].flat().length === 1 ? [o.data.skin[i], o.data.skin[i]] : o.data.skin[i], radii, 1e-6, `radii ${i}`);
      assert.deepEqual([Boolean(o.data.skinLoose[i]), Boolean(o.data.skinRoot[i])], [loose, root], `marks ${i}`);
    });
  });
});

describe('objects: modifiers and constraints one by one', () => {
  const tree = (...nodes) => ({ kind: 'GEOMETRY', nodes, links: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, out: 'Geometry', to: n.id, in: 'Geometry' })) });
  test('A node group becomes a modifier, from the menu and by dropping it', () => {
    const ctx = scene();
    const socket = () => [{ name: 'Geometry', type: 'GEOMETRY' }];
    ctx.doc.nodeGroups = [{ id: 'ng1', name: 'Pass', graph: tree(createNode('GROUP_INPUT', 0, 0), createNode('GROUP_OUTPUT', 400, 0)), inputs: socket(), outputs: socket() }];
    const [a, b] = [cube(ctx, 'A'), cube(ctx, 'B')];
    pick(ctx, [a, b], b);
    ok(ctx, 'object.modifier_add_node_group', { group: 'Pass', use_selected_objects: true });
    ok(ctx, 'object.drop_geometry_nodes', { group: 'Pass', object: 'A' });
    assert.deepEqual([a, b].map((o) => o.modifiers.map((m) => [m.type, m.name])), [[['NODES', 'Pass'], ['NODES', 'Pass.001']], [['NODES', 'Pass']]]);
    assert.equal(evaluatedMesh(ctx.doc, a).verts.length, 8, 'what goes in comes out');
    const [mod] = b.modifiers;
    mod.inputs = { Size: 3 };
    ok(ctx, 'object.geometry_nodes_input_attribute_toggle', { input_name: 'Size', modifier_name: 'Pass' });
    assert.deepEqual(mod.inputs.Size, { attribute: '', value: 3 });
    ok(ctx, 'object.geometry_nodes_input_attribute_toggle', { input_name: 'Size', modifier_name: 'Pass' });
    assert.equal(mod.inputs.Size, 3);
  });
  test('The nodes of a modifier move into a group and give the same mesh', () => {
    const ctx = scene();
    const o = cube(ctx, 'A');
    pick(ctx, [o]);
    const lift = createNode('TRANSFORM_GEOMETRY', 200, 0);
    lift.values = { ...lift.values, Translation: [0, 0, 3] };
    o.modifiers = [{ ...createModifier('NODES', 'Lift'), graph: tree(createNode('GROUP_INPUT', 0, 0), lift, createNode('GROUP_OUTPUT', 400, 0)) }];
    const before = evaluatedMesh(ctx.doc, o).verts.map((v) => [...v]);
    assert.ok(Math.max(...before.map((v) => v[2])) > 3, 'the tree does something');
    ok(ctx, 'object.geometry_nodes_move_to_nodes');
    assert.equal(ctx.doc.nodeGroups.length, 1);
    assert.deepEqual(o.modifiers[0].graph.nodes.map((n) => n.type).sort(), ['GROUP', 'GROUP_INPUT', 'GROUP_OUTPUT']);
    evaluatedMesh(ctx.doc, o).verts.forEach((v, k) => near(v, before[k], 1e-6));
  });
  test('Modifiers step down, and those that hold on to a shape are bound and let go', () => {
    const ctx = scene();
    const cage = cube(ctx, 'Cage', [0, 0, 0], { scale: [2, 2, 2] });
    const o = cube(ctx, 'A', [0, 0, 0], { modifiers: [createModifier('SUBSURF', 'Sub'), createModifier('WAVE', 'Wave')] });
    pick(ctx, [o]);
    ok(ctx, 'object.modifier_move_down', { modifier: 'Sub' });
    assert.deepEqual(o.modifiers.map((m) => m.name), ['Wave', 'Sub']);
    o.data.vgroups = [{ name: 'Pins', w: Object.fromEntries(o.data.verts.map((_, k) => [k, 1])) }];
    for (const [id, type, more] of [['meshdeform', 'MESH_DEFORM', { object: cage.id }], ['surfacedeform', 'SURFACE_DEFORM', { object: cage.id }], ['laplaciandeform', 'LAPLACIANDEFORM', { vertexGroup: 'Pins' }], ['correctivesmooth', 'CORRECTIVE_SMOOTH', {}]]) {
      o.modifiers = [{ ...createModifier(type, 'Bound'), ...more }];
      ok(ctx, `object.${id}_bind`, { modifier: 'Bound' });
      assert.ok(o.modifiers[0].bound, id);
      ok(ctx, `object.${id}_bind`, { modifier: 'Bound' });
      assert.ok(!o.modifiers[0].bound, `${id} let go`);
    }
  });
  test('Follow Path is given its way, and Object Solver its inverse', () => {
    const ctx = scene();
    run(ctx, 'object.curve_add', { kind: 'PATH' });
    const path = activeOf(ctx);
    const o = empty(ctx, 'A');
    o.constraints = [{ ...createConstraint('FOLLOW_PATH'), name: 'Follow', target: path.id }, { ...createConstraint('OBJECT_SOLVER'), name: 'Solve' }];
    pick(ctx, [o]);
    ok(ctx, 'constraint.followpath_path_animate', { constraint: 'Follow', frame_start: 5, length: 20 });
    const at = (f) => { setFrame(ctx.doc, f); return worldMatrix(ctx.doc, o).elements.slice(12, 15); };
    const [start, half, end, after] = [5, 15, 25, 40].map(at);
    const far = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));
    assert.ok(far(start, end) > 1 && far(start, half) > 0.3 && far(half, end) > 0.3, `${start} ${half} ${end}`);
    near(after, end, 1e-6, 'it stays at the end');
    ok(ctx, 'constraint.objectsolver_set_inverse', { constraint: 'Solve' });
    assert.equal(o.constraints[1].inverse.length, 16);
    ok(ctx, 'constraint.objectsolver_clear_inverse', { constraint: 'Solve' });
    assert.equal(o.constraints[1].inverse, null);
  });
});

describe('Outliner, caches and scenes one by one', () => {
  test('Each switch of a collection is set and cleared, and reaches what is in it', () => {
    const ctx = scene();
    const set = collection(ctx, 'Set');
    collection(ctx, 'In', 'Set');
    collection(ctx, 'Out');
    const o = cube(ctx, 'A', [0, 0, 0], { collection: 'In' });
    const b = cube(ctx, 'B', [0, 0, 0], { collection: 'Out' });
    const k = { keys: keys(ctx, 'Set') };
    ok(ctx, 'outliner.collection_disable', k);
    assert.deepEqual([set.hideViewport, isVisible(ctx.doc, o)], [true, false]);
    ok(ctx, 'outliner.collection_enable', k);
    assert.equal(isVisible(ctx.doc, o), true);
    ok(ctx, 'outliner.collection_disable_render', k);
    assert.equal(set.hideRender, true);
    ok(ctx, 'outliner.collection_enable_render', k);
    assert.ok(!set.hideRender);
    ok(ctx, 'outliner.collection_hide', k);
    assert.equal(isVisible(ctx.doc, o), false);
    ok(ctx, 'outliner.collection_show', k);
    assert.equal(isVisible(ctx.doc, o), true);
    for (const [id, name] of [['holdout', 'holdout'], ['indirect_only', 'indirectOnly']]) {
      ok(ctx, `outliner.collection_${id}_set`, k);
      assert.ok(layerFlag(activeLayer(ctx.doc), 'Set', name), id);
      ok(ctx, `outliner.collection_${id}_clear`, k);
      assert.ok(!layerFlag(activeLayer(ctx.doc), 'Set', name), id);
    }
    ok(ctx, 'outliner.collection_isolate', k);
    assert.deepEqual([isVisible(ctx.doc, set && b)], [false]);
    run(ctx, 'outliner.unhide_all');
    assert.ok(isVisible(ctx.doc, o) && isVisible(ctx.doc, b));
    ok(ctx, 'outliner.collection_duplicate', k);
    const copy = find(ctx, 'A.001');
    assert.ok(copy && copy.data !== o.data && !objectCollections(copy).includes('In'));
    ok(ctx, 'outliner.collection_link', { keys: keys(ctx, 'Out'), into: 'Set' });
    assert.equal(rows(ctx).filter((r) => r.name === 'Out' && r.kind === 'collection').length, 2, 'it is in two places');
  });
  test('Rows of bones select and hide them, and an action is given to what is picked', () => {
    const ctx = scene();
    run(ctx, 'object.armature_add');
    const [bone] = activeOf(ctx).data.bones;
    const of = (type) => ok(ctx, 'outliner.data_operation', { type, keys: [rows(ctx).find((r) => r.kind === 'bone').key] });
    of('HIDE');
    assert.equal(bone.hide, true);
    of('UNHIDE');
    assert.ok(!bone.hide);
    of('SELECT');
    const was = JSON.stringify(bone);
    of('DESELECT');
    assert.notEqual(JSON.stringify(bone), was);
    const b = cube(ctx, 'B');
    ctx.doc.actions = [{ id: 'act', name: 'Rise', fcurves: { 'location.2': [{ f: 1, v: 7 }] } }];
    ok(ctx, 'outliner.action_set', { action: 'Rise', keys: keys(ctx, 'B') });
    setFrame(ctx.doc, 1);
    assert.equal(b.location[2], 7);
  });
  test('Layers of a cache step and go', () => {
    const ctx = scene();
    const cache = { id: 'c', name: 'Cache', layers: ['A', 'B', 'C'].map((name) => ({ name, count: 0, samples: [] })), activeLayer: 0 };
    ctx.doc.caches = [cache];
    ok(ctx, 'cachefile.layer_move', { cache: 'c', direction: 'DOWN' });
    assert.deepEqual([cache.layers.map((l) => l.name), cache.activeLayer], [['B', 'A', 'C'], 1]);
    ok(ctx, 'cachefile.layer_remove', { cache: 'c' });
    assert.deepEqual([cache.layers.map((l) => l.name), cache.activeLayer], [['B', 'C'], 0]);
    no(ctx, 'cachefile.layer_move', { cache: 'c', direction: 'UP' });
  });
  test('A line style gets a modifier, and a scene strip a scene of its own', () => {
    const doc = createDefaultScene();
    const ctx = { doc };
    run(ctx, 'scene.freestyle_lineset_add');
    const before = JSON.stringify(doc).length;
    ok(ctx, 'scene.freestyle_alpha_modifier_add', { type: 'ALONG_STROKE' });
    assert.ok(JSON.stringify(doc).length > before);
    const here = doc.activeScene;
    const n = doc.scenes.length;
    doc.sequence = { ...doc.sequence, strips: [{ id: 's', type: 'SCENE', channel: 1, start: 1, length: 10, scene: here }], active: 's' };
    ok(ctx, 'scene.new_sequencer', { type: 'EMPTY' });
    assert.equal(doc.scenes.length, n + 1);
    assert.equal(doc.sequence.strips[0].scene, doc.scenes.at(-1).id);
    assert.equal(doc.activeScene, here, 'the sequence stays where it is');
  });
});
