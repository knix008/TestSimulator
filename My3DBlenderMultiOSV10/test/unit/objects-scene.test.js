// Collections, hiding, light linking, view layers, render views, scenes, worlds, copied materials and the line drawing tools beside them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { addObject, createDocument, defaultLight, defaultMaterial, deserialize, isVisible, serialize, worldPosition } from '../../src/core/doc.js';
import { cubeMesh } from '../../src/core/mesh.js';
import { addLink, createNode } from '../../src/core/nodes.js';
import { run } from '../../src/core/ops.js';
import { switchScene, worldsOf } from '../../src/core/scenes.js';
import { activeLayer, collectionShows, isExcluded, layerFlag, linkTest, objectCollections } from '../../src/core/viewlayers.js';

const R = JSON.parse(readFileSync(new URL('./objects.reference.json', import.meta.url), 'utf8'));
const scene = () => ({ doc: createDocument() });
const pick = (ctx, objects, active = objects.at(-1)) => { ctx.doc.selected = objects.map((o) => o.id); ctx.doc.activeId = active.id; };
const empty = (ctx, name, more = {}) => addObject(ctx.doc, { type: 'EMPTY', name, data: { display: 'PLAIN_AXES', size: 1 }, ...more });
const cube = (ctx, name, more = {}) => addObject(ctx.doc, { type: 'MESH', name, data: cubeMesh(2), ...more });
const ok = (ctx, id, p) => assert.equal(run(ctx, id, p), 'FINISHED', id);
const col = (ctx, name, parent = 'col_root') => { const c = { id: `c_${name}`, name, parent, hide: false, exclude: false }; ctx.doc.collections.push(c); return c; };
const plain = (names) => names.map((n) => (n === 'SceneCollection' ? 'Scene Collection' : n)).sort();

describe('objects: collections', () => {
  test('Objects are put in, taken out and moved as in the reference', () => {
    const want = R.tools.colops;
    const ctx = scene();
    const { doc } = ctx;
    const [a, b, c] = ['A', 'B', 'C'].map((n) => empty(ctx, n));
    col(ctx, 'Q'); col(ctx, 'W');
    const same = (key) => [a, b, c].forEach((o, i) => assert.deepEqual(objectCollections(o).map((id) => doc.collections.find((x) => x.id === id).name).sort(), plain(want[key][i]), `${key} ${o.name}`));
    pick(ctx, [a]);
    ok(ctx, 'object.collection_add'); same('add');
    for (const n of ['Q', 'W']) ok(ctx, 'object.collection_link', { collection: n });
    pick(ctx, [a, b], a);
    ok(ctx, 'collection.objects_add_active', { collection: 'Q' }); same('addactive');
    ok(ctx, 'collection.objects_remove_active', { collection: 'Q' }); same('removeactive');
    pick(ctx, [b]);
    ok(ctx, 'object.link_to_collection', { collection_index: 1 }); same('link');
    ok(ctx, 'object.move_to_collection', { collection_index: 2 }); same('move');
    ok(ctx, 'object.move_to_collection', { collection_index: 0, is_new: true, new_collection_name: 'New' }); same('new');
    pick(ctx, [a, c], c);
    ok(ctx, 'object.collection_link', { collection: 'Q' }); same('olink');
    ok(ctx, 'collection.objects_remove', { collection: 'Q' }); same('oremove');
  });
  test('An object in no collection is in no view, and comes back from a saved file so', () => {
    const ctx = scene();
    const a = empty(ctx, 'A');
    pick(ctx, [a]);
    ok(ctx, 'collection.objects_remove_all');
    assert.deepEqual([a.collection, isVisible(ctx.doc, a), ctx.doc.selected.length, ctx.doc.activeId], [null, false, 0, null]);
    const back = deserialize(serialize(ctx.doc)).objects[0];
    assert.equal(back.collection, null);
  });
});

describe('objects: hiding', () => {
  test('Hide Objects hides the selected or the rest, and Show Hidden brings them back selected', () => {
    const ctx = scene();
    const [a, b, c] = ['A', 'B', 'C'].map((n) => empty(ctx, n));
    const state = () => [a, b, c].map((o) => Boolean(o.hide));
    pick(ctx, [a]);
    ok(ctx, 'object.hide_view_set', { unselected: true });
    assert.deepEqual([state(), ctx.doc.selected], [[false, true, true], [a.id]]);
    ok(ctx, 'object.hide_view_clear');
    assert.deepEqual([state(), [...ctx.doc.selected].sort()], [[false, false, false], [b.id, c.id].sort()]);
    ok(ctx, 'object.hide_view_set');
    assert.deepEqual([state(), ctx.doc.selected.length], [[false, true, true], 0]);
  });
  test('Restrict Render Unselected goes for the kind of the active object only', () => {
    const ctx = scene();
    const list = [cube(ctx, 'A'), cube(ctx, 'B'), empty(ctx, 'C')];
    pick(ctx, [list[0]]);
    ok(ctx, 'object.isolate_type_render');
    assert.deepEqual(list.map((o) => Boolean(o.hideRender)), R.more.misc.iso);
    ok(ctx, 'object.hide_render_clear_all');
    assert.deepEqual(list.map((o) => Boolean(o.hideRender)), R.more.misc.clear);
  });
  test('Hide Other Collections leaves one with what it is in and holds', () => {
    const ctx = scene();
    const [p, q] = [col(ctx, 'P'), col(ctx, 'Q')];
    const k = col(ctx, 'K', p.id);
    const shows = () => [p, q, k].map((c) => collectionShows(ctx.doc, c.id));
    // Counted level by level: P, Q, then K in P.
    ok(ctx, 'object.hide_collection', { collection_index: 3 });
    assert.deepEqual(shows(), [true, false, true]);
    ok(ctx, 'object.hide_collection', { collection_index: 2, extend: true });
    assert.deepEqual(shows(), [true, true, true]);
    ok(ctx, 'object.hide_collection', { collection_index: 1, extend: true });
    assert.deepEqual(shows(), [false, true, false]);
    ok(ctx, 'object.hide_collection', { collection_index: 0 });
    assert.deepEqual(shows(), [true, true, true]);
  });
});

describe('objects: light linking', () => {
  test('Receivers and blockers are linked, named and selected as in the reference', () => {
    const want = R.more.ll;
    const ctx = scene();
    const [a, b] = [cube(ctx, 'A'), cube(ctx, 'B')];
    const l = addObject(ctx.doc, { type: 'LIGHT', name: 'L', data: defaultLight('POINT') });
    const list = (i) => { const c = ctx.doc.lightCollections[i]; return [c.name, c.items.map((x) => [ctx.doc.objects.find((o) => o.id === x.object).name, x.state])]; };
    pick(ctx, [a, b, l], l);
    ok(ctx, 'object.light_linking_receiver_collection_new');
    assert.deepEqual([ctx.doc.lightCollections[0].name, ctx.doc.lightCollections[0].items.length], want[0]);
    pick(ctx, [a, l], l);
    ok(ctx, 'object.light_linking_receivers_link', { link_state: 'EXCLUDE' });
    assert.deepEqual(list(0), want[1]);
    pick(ctx, [b, l], l);
    ok(ctx, 'object.light_linking_blockers_link', { link_state: 'INCLUDE' });
    assert.deepEqual(list(1), want[2]);
    pick(ctx, [l]);
    ok(ctx, 'object.light_linking_receivers_select');
    assert.deepEqual(ctx.doc.selected.map((id) => ctx.doc.objects.find((o) => o.id === id).name).sort(), [...want[3]].sort());
    const [lit, stops] = ['receivers', 'blockers'].map((k) => linkTest(ctx.doc, l.lightLinking[k]));
    assert.deepEqual([lit(a.id), lit(b.id), stops(a.id), stops(b.id)], [false, true, false, true]);
    ok(ctx, 'object.light_linking_unlink_from_collection', { kind: 'receivers', index: 0 });
    assert.equal(ctx.doc.lightCollections[0].items.length, 0);
  });
});

describe('objects: view layers, scenes and worlds', () => {
  test('View layers are added as new, copied and empty, and have their own named passes', () => {
    const ctx = scene();
    const { doc } = ctx;
    const a = col(ctx, 'A');
    Object.assign(doc.viewLayers[0], { samples: 7, usePass: { combined: true, mist: true } });
    activeLayer(doc).flags = { [a.id]: { holdout: true } };
    for (const type of ['NEW', 'COPY', 'EMPTY']) {
      doc.activeViewLayer = doc.viewLayers[0].id;
      ok(ctx, 'scene.view_layer_add', { type });
      const l = activeLayer(doc);
      assert.deepEqual([l.name, isExcluded(doc, a.id), doc.viewLayers.map((x) => x.name)], [R.tools[`layer ${type}`][0], R.tools[`layer ${type}`][3], R.tools[`layer ${type}`][5]], type);
      assert.deepEqual([Boolean(l.usePass.mist), layerFlag(l, a.id, 'holdout'), l.samples], type === 'COPY' ? [true, true, 7] : [false, false, 0], type);
    }
    ok(ctx, 'scene.view_layer_add_aov'); ok(ctx, 'scene.view_layer_add_aov');
    assert.deepEqual([...activeLayer(doc).aovs.map((x) => [x.name, x.type, true]), activeLayer(doc).activeAov], R.tools.aov);
    ok(ctx, 'scene.view_layer_remove_aov');
    assert.deepEqual([activeLayer(doc).aovs.map((x) => x.name), activeLayer(doc).activeAov], R.tools.aov2);
    ok(ctx, 'scene.view_layer_remove');
    assert.equal(activeLayer(doc).name, 'ViewLayer_002');
    assert.equal(activeLayer(deserialize(serialize(doc))).name, 'ViewLayer_002');
  });
  test('Render views start as left and right, which stay', () => {
    const ctx = scene();
    ok(ctx, 'scene.render_view_add'); ok(ctx, 'scene.render_view_add');
    const names = () => ctx.doc.render.multiview.views.map((v) => v.name);
    assert.deepEqual(names(), R.tools.views2);
    ok(ctx, 'scene.render_view_remove');
    assert.deepEqual(names(), R.tools.views3);
    assert.equal(run(ctx, 'scene.render_view_remove', { index: 0 }), 'CANCELLED');
  });
  const filled = () => {
    const ctx = scene();
    const { doc } = ctx;
    const a = cube(ctx, 'Cube');
    const c = col(ctx, 'C');
    const b = cube(ctx, 'In C', { collection: c.id });
    doc.render.width = 333;
    doc.world.name = 'W';
    doc.activeCamera = addObject(doc, { type: 'CAMERA', name: 'Camera', data: {} }).id;
    return [ctx, a, b, c];
  };
  test('A new scene is bare, has the settings, the same objects or copies of them', () => {
    const made = (type) => { const [ctx, a, b, c] = filled(); ok(ctx, 'scene.new', { type }); return [ctx.doc, a, b, c]; };
    for (const type of ['NEW', 'EMPTY']) { const [doc] = made(type); assert.deepEqual([doc.scenes[1].name, doc.render.width, doc.objects.length, doc.collections.length], [R.tools[`scene ${type}`][0], R.tools[`scene ${type}`][1], 0, 1]); }
    const [linked, a] = made('LINK_COPY');
    assert.ok(linked.objects[0] === a && linked.render.width === 333 && linked.collections.length === 2 && linked.world.name === 'W');
    const [copied, old] = made('FULL_COPY');
    assert.ok(copied.objects[0] !== old && copied.objects[0].id !== old.id && copied.objects[0].data !== old.data);
    assert.deepEqual([copied.world.name, worldsOf(copied).length, copied.objects.length], ['W.001', 2, 3]);
    assert.ok(copied.collections[1].id !== 'c_C' && copied.objects.some((o) => o.collection === copied.collections[1].id));
  });
  test('Scenes with the same objects stay so when one changes, switches and is saved', () => {
    let [{ doc }, a, b, c] = filled();
    const ctx = { doc };
    const first = doc.activeScene ?? doc.scenes[0].id;
    ok(ctx, 'scene.new', { type: 'LINK_COPY' });
    a.location = [1, 2, 3];
    const late = cube(ctx, 'Late', { collection: c.id });
    const own = cube(ctx, 'Own', { collection: 'col_root' });
    ctx.doc = doc = deserialize(serialize(doc));
    switchScene(doc, first);
    const find = (id) => doc.objects.find((o) => o.id === id);
    assert.deepEqual([worldPosition(doc, find(a.id)), Boolean(find(late.id)), Boolean(find(own.id)), Boolean(find(b.id))], [[1, 2, 3], true, false, true]);
    doc.world.strength = 5;
    switchScene(doc, doc.scenes[1].id);
    assert.equal(doc.world.strength, 5);
  });
  test('New World copies the one in use, and the old one can be picked again', () => {
    const ctx = scene();
    ctx.doc.world.strength = 3;
    ok(ctx, 'world.new');
    assert.deepEqual([worldsOf(ctx.doc).map((w) => w.name), ctx.doc.world.name, ctx.doc.world.useNodes], [R.tools.world2, 'World.001', true]);
    ctx.doc.world.strength = 4;
    ctx.doc = deserialize(serialize(ctx.doc));
    ok(ctx, 'world.set', { world: 'World' });
    assert.equal(ctx.doc.world.strength, 3);
    ok(ctx, 'world.delete');
    assert.deepEqual([ctx.doc.worlds.length, ctx.doc.world.strength], [1, 4]);
  });
  test('Convert Volume moves the volume of the world into a mesh round everything', () => {
    const ctx = scene();
    run(ctx, 'world.use_nodes');
    const { nodes } = ctx.doc.world;
    const v = createNode('VOLUME_PRINCIPLED', 0, 0);
    nodes.nodes.push(v);
    addLink(nodes, v.id, 'Volume', nodes.nodes.find((n) => n.type === 'OUTPUT_WORLD').id, 'Volume');
    ok(ctx, 'world.convert_volume_to_mesh');
    const o = ctx.doc.objects[0];
    const [, want] = R.tools.volworld;
    assert.deepEqual([o.name, o.data.verts.length, nodes.links.some((l) => l.in === 'Volume')], [want[0], want[7], false]);
    const size = [0, 1, 2].map((k) => Math.max(...o.data.verts.map((q) => q[k])) - Math.min(...o.data.verts.map((q) => q[k])));
    assert.ok(size.every((x) => x > 1.7e5 && x <= 2e5), `${size} is not ${want[5]}`);
    assert.deepEqual(ctx.doc.materials[0].nodes.nodes.map((n) => n.type).sort(), ['OUTPUT_MATERIAL', 'VOLUME_PRINCIPLED']);
  });
  test('A material is pasted into another, which keeps its name', () => {
    const ctx = scene();
    const [m, n] = ['M', 'N'].map((name) => { const x = defaultMaterial(name); ctx.doc.materials.push(x); return x; });
    m.roughness = 0.123;
    const [a, b] = [cube(ctx, 'A', { materials: [m.id] }), cube(ctx, 'B', { materials: [n.id] })];
    pick(ctx, [a]);
    run(ctx, 'material.copy');
    pick(ctx, [b]);
    ok(ctx, 'material.paste');
    assert.deepEqual([n.name, n.roughness, n.id !== m.id], ['N', 0.123, true]);
  });
});

describe('objects: lines', () => {
  test('Line sets are pasted, styles are made new, and a range is filled from the selection', () => {
    const ctx = scene();
    const a = cube(ctx, 'A', { location: [0, 3, 4] });
    const b = cube(ctx, 'B', { location: [0, 6, 8] });
    ctx.doc.activeCamera = addObject(ctx.doc, { type: 'CAMERA', name: 'Camera', data: {} }).id;
    pick(ctx, [a, b]);
    run(ctx, 'scene.freestyle_lineset_add');
    const f = ctx.doc.render.freestyle;
    f.sets[0].style.thickness = 9;
    run(ctx, 'scene.freestyle_lineset_copy');
    run(ctx, 'scene.freestyle_lineset_add', { name: 'Other' });
    ok(ctx, 'scene.freestyle_lineset_paste');
    assert.deepEqual([f.sets[2].name, f.sets[2].style.thickness], ['Other', 9]);
    ok(ctx, 'scene.freestyle_linestyle_new');
    assert.equal(f.sets[2].style.name, 'LineSet Style.001');
    run(ctx, 'scene.freestyle_color_modifier_add', { type: 'DISTANCE_FROM_CAMERA' });
    ok(ctx, 'scene.freestyle_fill_range_by_selection', { type: 'COLOR' });
    assert.deepEqual([f.sets[2].style.colorModifiers[0].rangeMin, f.sets[2].style.colorModifiers[0].rangeMax], [5, 10]);
    ok(ctx, 'scene.freestyle_stroke_material_create');
    assert.equal(ctx.doc.materials.at(-1).name, 'freestyle_stroke_material');
  });
  test('Marks of edges and faces go into a keying set and take keys', () => {
    const ctx = scene();
    const a = cube(ctx, 'A');
    pick(ctx, [a]);
    run(ctx, 'object.mode_set', { mode: 'EDIT' });
    run(ctx, 'mesh.select_all', { action: 'SELECT' });
    ok(ctx, 'scene.freestyle_add_edge_marks_to_keying_set');
    ok(ctx, 'scene.freestyle_add_face_marks_to_keying_set');
    assert.deepEqual([ctx.doc.keyingSets.length, ctx.doc.keyingSets[0].paths.length], [1, 12 + 6]);
    run(ctx, 'object.mode_set', { mode: 'OBJECT' });
    ok(ctx, 'anim.keyframe_insert');
    assert.equal(Object.keys(a.data.anim.fcurves).length, 18);
  });
});
