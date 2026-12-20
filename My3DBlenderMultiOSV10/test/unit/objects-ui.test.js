// What the Outliner's switches, boxes and drops do, what scripts see of scenes and collections, and how helper objects are drawn.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { addObject, createDocument, deserialize, matrixInParent, serialize, worldMatrix } from '../../src/core/doc.js';
import { cubeMesh } from '../../src/core/mesh.js';
import { run } from '../../src/core/ops.js';
import { ROW_HEIGHT, columnValue, dropAction, setColumn } from '../../src/core/outlineract.js';
import { newOutliner, outlinerRows } from '../../src/core/outlinertree.js';
import { runPython } from '../../src/core/python.js';
import { activeLayer, isSelectable, layerFlag, objectCollections } from '../../src/core/viewlayers.js';
import { boundsLines, coneLines, pictureFrame, pictureShows, singleArrow } from '../../src/ui/helperobjects.js';
import { voxelGrid } from '../../src/ui/voxelsize.js';

const world = () => {
  const doc = createDocument();
  const ctx = { doc, outliner: newOutliner() };
  const col = (name, parent = 'col_root') => { const c = { id: `col_${name}`, name, parent, hide: false, exclude: false }; doc.collections.push(c); return c; };
  const cube = (name, collection, more = {}) => addObject(doc, { type: 'MESH', name, collection, data: cubeMesh(2), ...more });
  const row = (name) => outlinerRows(doc, { ...ctx.outliner, open: new Proxy({}, { get: () => true }) }).find((r) => r.name === name);
  return { doc, ctx, col, cube, row };
};

describe('Outliner by hand', () => {
  test('Switches in the columns set what they show, for one, for what is inside, or for one alone', () => {
    const { doc, col, cube, row } = world();
    const [a, b] = [col('A'), col('B')];
    const c = col('C', a.id);
    const p = cube('P', a.id);
    const kid = cube('K', a.id, { parent: p.id });
    const other = cube('O', b.id);
    doc.selected = [p.id, other.id];
    const all = (column) => ['A', 'B', 'C', 'P', 'K', 'O'].map((n) => columnValue(doc, row(n), column));
    assert.deepEqual(all('hide'), [true, true, true, true, true, true]);
    assert.deepEqual(all('holdout'), [false, false, false, null, null, null]);
    setColumn(doc, row('P'), 'hide', false, { deep: true });
    assert.deepEqual([p.hide, kid.hide, other.hide, doc.selected], [true, true, false, [other.id]], 'what is hidden is no longer selected');
    setColumn(doc, row('P'), 'render', false);
    assert.deepEqual([p.hideRender, Boolean(kid.hideRender)], [true, false]);
    setColumn(doc, row('A'), 'holdout', true, { deep: true });
    assert.deepEqual([a, b, c].map((x) => layerFlag(activeLayer(doc), x.id, 'holdout')), [true, false, true]);
    setColumn(doc, row('C'), 'hide', false, { alone: true });
    assert.deepEqual(all('hide').slice(0, 3), [true, false, true], 'what it is in shows as well');
    setColumn(doc, row('A'), 'exclude', false);
    assert.deepEqual(all('exclude').slice(0, 3), [false, true, false], 'left out with all that is in it');
    setColumn(doc, row('B'), 'viewport', false);
    assert.equal(b.hideViewport, true);
    assert.equal(setColumn(doc, row('P'), 'holdout', true), false);
  });
  test('A collection that cannot be selected keeps what is only in it from being picked', () => {
    const { doc, ctx, col, cube, row } = world();
    const [a, b] = [col('A'), col('B')];
    const [x, y, z] = [cube('X', a.id), cube('Y', b.id), cube('Z', a.id, { links: [b.id] })];
    setColumn(doc, row('A'), 'select', false);
    assert.deepEqual([x, y, z].map((o) => isSelectable(doc, o)), [false, true, true]);
    run(ctx, 'object.select_all');
    assert.deepEqual(doc.selected, [y.id, z.id]);
  });
  test('A box picks the rows it touches, adds them or takes them away', () => {
    const { doc, ctx, cube } = world();
    const objects = ['A', 'B', 'C', 'D'].map((n) => cube(n, 'col_root'));
    const box = (from, to, mode) => run(ctx, 'outliner.select_box', { ymin: from * ROW_HEIGHT + 3, ymax: to * ROW_HEIGHT + 3, mode });
    // The scene collection is the first row.
    box(1, 2, 'SET');
    assert.deepEqual(doc.selected, [objects[0].id, objects[1].id]);
    box(4, 4.5, 'ADD');
    assert.deepEqual(doc.selected, [0, 1, 3].map((i) => objects[i].id));
    box(1, 1.5, 'SUB');
    assert.deepEqual(doc.selected, [1, 3].map((i) => objects[i].id));
  });
  test('A drop does what the row under it and the keys held say, or nothing', () => {
    const { doc, ctx, col, cube, row } = world();
    const [a, b] = [col('A'), col('B')];
    const inner = col('In', a.id);
    const [p, q] = [cube('P', a.id), cube('Q', b.id, { location: [3, 0, 0] })];
    p.location = [1, 0, 0];
    const what = (from, to, how) => dropAction(doc, [row(from)], row(to), how)?.[0].replace('outliner.', '') ?? null;
    assert.equal(what('Q', 'A'), 'collection_drop');
    assert.equal(what('Q', 'P', { shift: true }), 'parent_drop');
    assert.equal(what('Q', 'B', { shift: true }), null, 'nothing to clear');
    assert.equal(what('A', 'In'), null, 'not into what it holds');
    assert.equal(what('A', 'B', { place: 'AFTER' }), 'collection_drop');
    assert.equal(what('In', 'P'), null);
    run(ctx, 'outliner.item_drag_drop', { keys: [row('Q').key], onto: row('P').key, parent: true, keep_transform: true });
    assert.deepEqual([q.parent, worldMatrix(doc, q).elements[12]], [p.id, 3]);
    assert.equal(what('P', 'Q', { shift: true }), null, 'no circles');
    run(ctx, 'outliner.item_drag_drop', { keys: [row('Q').key], onto: row('A').key, link: true });
    assert.deepEqual(objectCollections(q).sort(), [a.id, b.id].sort());
    run(ctx, 'outliner.item_drag_drop', { keys: [row('B').key], onto: row('A').key, place: 'BEFORE' });
    assert.deepEqual(doc.collections.filter((c) => c.parent === 'col_root').map((c) => c.name), ['B', 'A']);
    assert.equal(inner.parent, a.id);
    p.modifiers.push({ type: 'MIRROR', name: 'M' }, { type: 'SUBSURF', name: 'S' }, { type: 'ARRAY', name: 'R' });
    run(ctx, 'outliner.item_drag_drop', { keys: [row('M').key], onto: row('R').key, place: 'AFTER' });
    assert.deepEqual(p.modifiers.map((m) => m.name), ['S', 'R', 'M']);
    run(ctx, 'outliner.item_drag_drop', { keys: [row('M').key], onto: row('S').key, place: 'BEFORE' });
    assert.deepEqual(p.modifiers.map((m) => m.name), ['M', 'S', 'R']);
  });
});

describe('Scripts and scenes', () => {
  const ran = (doc, code) => { const ctx = { doc }; const out = runPython(ctx, code); return out.output ?? out; };
  test('Scripts put objects into several collections, switch them on view layers and read scenes', () => {
    const doc = createDocument();
    const lines = ran(doc, `import bpy
root = bpy.context.scene.collection
a = bpy.data.collections.new("A"); root.children.link(a)
b = bpy.data.collections.new("B"); a.children.link(b)
o = bpy.data.objects.new("E", None); a.objects.link(o); b.objects.link(o)
print(sorted(c.name for c in o.users_collection))
a.objects.unlink(o)
print([c.name for c in o.users_collection], [c.name for c in a.children], len(a.all_objects))
vl = bpy.context.view_layer
lc = vl.layer_collection.children['A']
lc.holdout = True
lc.children['B'].exclude = True
print(lc.holdout, lc.exclude, lc.children['B'].exclude)
two = bpy.context.scene.view_layers.new("Two")
print([l.name for l in bpy.context.scene.view_layers], two.layer_collection.children['A'].holdout)
o.delta_location = (0, 0, 2)
o.location = (1, 0, 0)
o.delta_rotation_euler[2] = 1.5707963
bpy.context.view_layer.update()
print([round(x, 3) for x in o.matrix_world.translation], round(o.delta_rotation_euler[2], 3))
o.hide_viewport = True
print(o.hide_get(), o.visible_get())
w = bpy.data.worlds.new("Night"); bpy.context.scene.world = w
print(sorted(x.name for x in bpy.data.worlds), bpy.context.scene.world.name)
s = bpy.data.scenes.new("Other")
print(len(bpy.data.scenes), bpy.context.scene.name, len(s.objects))
bpy.context.scene.render.use_multiview = True
print([v.name for v in bpy.context.scene.render.views])
`);
    assert.deepEqual(lines, ["['A', 'B']", "['B'] ['B'] 1", 'True False True', `['${doc.viewLayers[0].name}', 'Two'] False`, '[1.0, 0.0, 2.0] 1.571', 'False False', "['Night', 'World'] Night", '2 Scene 0', "['left', 'right']"]);
    assert.equal(doc.render.multiview.enabled, true);
  });
  test('Data keeps the name a script gives it, and an inverse of the parent stays one', () => {
    const doc = createDocument();
    const lines = ran(doc, `import bpy, mathutils
me = bpy.data.meshes.new("Body")
o = bpy.data.objects.new("Man", me); bpy.context.collection.objects.link(o)
e = bpy.data.objects.new("E", None); bpy.context.collection.objects.link(e)
e.location = (2, 0, 0)
o.parent = e
o.matrix_parent_inverse = mathutils.Matrix.Translation((-2, 0, 1))
bpy.context.view_layer.update()
print(o.data.name, [round(x, 3) for x in o.matrix_world.translation], [round(x, 3) for x in o.location])
`);
    assert.deepEqual(lines, ['Body [0.0, 0.0, 1.0] [0.0, 0.0, 0.0]']);
    const again = deserialize(serialize(doc));
    assert.equal(again.objects.find((x) => x.name === 'Man').dataName, 'Body');
    const man = again.objects.find((x) => x.name === 'Man');
    assert.deepEqual(matrixInParent(again, man).elements.slice(12, 15), [-2, 0, 1]);
  });
  test('Voxel Remesh uses the size kept on the mesh, unless another is given, and keeps it', () => {
    const { doc, ctx, cube } = world();
    const o = cube('C', 'col_root');
    doc.activeId = o.id; doc.selected = [o.id];
    run(ctx, 'object.voxel_size_edit', { size: 0.5 });
    const counted = (props) => { o.data = { ...cubeMesh(2), remeshVoxelSize: 0.5 }; run(ctx, 'object.voxel_remesh', props); return [o.data.verts.length, o.data.remeshVoxelSize]; };
    const [own, given, coarse] = [counted({}), counted({ voxelSize: 0.5 }), counted({ voxelSize: 0.25 })];
    assert.deepEqual(own, given);
    assert.ok(coarse[0] > own[0] * 2);
    assert.equal(coarse[1], 0.5);
  });
});

describe('Helpers in the view', () => {
  test('An image empty is as wide as its size on the longer side, from its offset', () => {
    assert.deepEqual(pictureFrame({ size: 4, offset: [-0.5, -0.5] }, { width: 200, height: 100 }), [-2, -1, 2, 1]);
    assert.deepEqual(pictureFrame({ size: 4, offset: [0, 0] }, { width: 100, height: 200 }), [0, 0, 2, 4]);
  });
  test('It shows by side, by the kind of view, and only looked at straight when so asked', () => {
    const shows = (data, forward, ortho = true) => pictureShows(data, forward, ortho, [0, 0, 1], [-forward[0] * 5, -forward[1] * 5, -forward[2] * 5], [0, 0, 0]);
    const [front, back] = [[0, 0, -1], [0, 0, 1]];
    assert.deepEqual([shows({ side: 'FRONT' }, front), shows({ side: 'FRONT' }, back), shows({ side: 'BACK' }, back), shows({ side: 'DOUBLE_SIDED' }, back)], [true, false, true, true]);
    assert.deepEqual([shows({ inOrtho: false }, front), shows({ inOrtho: false }, front, false), shows({ inPersp: false }, front, false)], [false, true, false]);
    assert.deepEqual([shows({ alongAxis: true }, front), shows({ alongAxis: true }, [0, 0.1, -0.995])], [true, false]);
  });
  test('Bounds are a box of twelve edges, and arrows and cones are as long as asked', () => {
    const box = boundsLines(cubeMesh(2));
    assert.equal(box.length, 24);
    assert.deepEqual([0, 1, 2].map((k) => [Math.min(...box.map((p) => p[k])), Math.max(...box.map((p) => p[k]))]), [[-1, 1], [-1, 1], [-1, 1]]);
    assert.equal(Math.max(...singleArrow(3).map((p) => p[2])), 3);
    assert.equal(Math.max(...coneLines(2).map((p) => p[1])), 4);
    assert.deepEqual(boundsLines({ verts: [] }), []);
  });
  test('The voxel grid lies on the side towards the eye and has as many lines as voxels', () => {
    const grid = voxelGrid([-1, -1, -1], [1, 1, 1], [0, 0, 9], 0.5);
    const z = new Set(grid.filter((_, i) => i % 3 === 2));
    assert.deepEqual([...z], [1]);
    assert.equal(grid.length / 6, 10, 'five lines each way');
  });
});
