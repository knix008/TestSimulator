// Libraries: objects linked from other files follow them, cannot be changed here, and can be overridden or made local.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { addObject, createDocument, defaultMaterial, deserialize, serialize } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { blockHash, documentFrom, keepLinked, keepSource, linkDocument, linkState, overriddenKeys, syncLibrary } from '../../src/core/libraries.js';
import { cubeMesh } from '../../src/core/mesh.js';
import { run } from '../../src/core/ops.js';
import { newOutliner, outlinerRows } from '../../src/core/outlinertree.js';

/** A source file: a red cube parented to an empty, and a cone. */
function source({ x = 0, color = [1, 0, 0], cone = true } = {}) {
  const doc = createDocument();
  const red = { ...defaultMaterial('Red'), baseColor: color };
  doc.materials.push(red);
  const rig = addObject(doc, { type: 'EMPTY', name: 'Rig', data: { display: 'PLAIN_AXES', size: 1 } });
  addObject(doc, { type: 'MESH', name: 'Cube', data: cubeMesh(2), materials: [red.id], location: [x, 0, 0], parent: rig.id });
  if (cone) addObject(doc, { type: 'MESH', name: 'Cone', data: cubeMesh(1) });
  return serialize(doc);
}
const linked = (text = source(), only = null) => {
  const doc = createDocument();
  addObject(doc, { type: 'MESH', name: 'Cube', data: cubeMesh(1) });
  const { library, objects } = linkDocument(doc, deserialize(text), { name: 'props.my3d', path: 'C:/props.my3d', only, bytes: text });
  return { doc, library, objects, ctx: { doc, outliner: newOutliner() }, named: (n) => doc.objects.find((o) => o.libName === n || o.override?.name === n) };
};

describe('Libraries', () => {
  test('Linking brings the objects with what they use, marked with their library, in a collection of their own', () => {
    const { doc, library, objects, named } = linked();
    assert.equal(objects.length, 3);
    assert.ok(objects.every((o) => o.lib === library.id && o.collection === library.collection));
    assert.equal(named('Cube').name, 'Cube.001', 'a name taken here gets a number');
    assert.equal(named('Cube').parent, named('Rig').id, 'parents point at the linked ones');
    const mat = doc.materials.find((m) => m.id === named('Cube').materials[0]);
    assert.equal(mat.lib, library.id);
    assert.deepEqual(mat.baseColor, [1, 0, 0]);
    assert.equal(linkState(named('Cube')), 'LINKED');
    const only = linked(source(), ['Cone']);
    assert.deepEqual(only.objects.map((o) => o.libName), ['Cone']);
  });

  test('Reading the source again follows it: changed, new and gone things, under the ids they had', () => {
    const { doc, library, named } = linked();
    const cube = named('Cube');
    const [id, mat] = [cube.id, cube.materials[0]];
    syncLibrary(doc, library, deserialize(source({ x: 5, color: [0, 0, 1], cone: false })));
    assert.equal(named('Cube'), cube, 'the same object, changed in place');
    assert.equal(cube.id, id);
    assert.deepEqual(cube.location, [5, 0, 0]);
    assert.deepEqual(doc.materials.find((m) => m.id === mat).baseColor, [0, 0, 1]);
    assert.equal(named('Cone'), undefined, 'what the source no longer has goes');
    syncLibrary(doc, library, deserialize(source()));
    assert.ok(named('Cone'), 'and comes back when it has it again');
  });

  test('A change to a linked object is taken back when the step is kept; hiding it is allowed', () => {
    const { doc, named } = linked();
    const history = new History();
    history.reset?.(doc);
    history.push(doc, 'start');
    const cube = named('Cube');
    cube.location = [9, 9, 9];
    cube.hide = true;
    history.push(doc, 'Move');
    assert.deepEqual(cube.location, [0, 0, 0]);
    assert.equal(cube.hide, true);
    assert.equal(blockHash(cube), cube.libHash);
    // Without what was before, the kept source of the file puts it back.
    cube.scale = [3, 3, 3];
    assert.ok(keepLinked(doc, null) > 0);
    assert.deepEqual(named('Cube').scale, [1, 1, 1]);
  });

  test('Linked objects have no edit or paint modes', () => {
    const { ctx, named } = linked();
    ctx.doc.activeId = named('Cube').id;
    ctx.doc.selected = [ctx.doc.activeId];
    assert.equal(run(ctx, 'object.mode_set', { mode: 'EDIT' }), 'CANCELLED');
    assert.equal(run(ctx, 'object.mode_set', { mode: 'SCULPT' }), 'CANCELLED');
    assert.equal(ctx.doc.mode, 'OBJECT');
  });

  test('An override keeps what was changed here and follows the source in the rest', () => {
    const { doc, library, ctx, named } = linked();
    const cube = named('Cube');
    doc.selected = [named('Rig').id];
    run(ctx, 'object.make_override_library', { hierarchy: true });
    assert.equal(linkState(cube), 'OVERRIDE', 'the child of the rig is overridden with it');
    cube.scale = [2, 2, 2];
    assert.deepEqual(overriddenKeys(cube), ['scale']);
    syncLibrary(doc, library, deserialize(source({ x: 4 })));
    assert.deepEqual(cube.scale, [2, 2, 2], 'changed here: stays');
    assert.deepEqual(cube.location, [4, 0, 0], 'not changed here: follows');
    const kept = deserialize(serialize(doc));
    assert.ok(kept.objects.find((o) => o.id === cube.id).override, 'an override is kept in the file');
    // Reset takes back what was changed, from the kept source.
    keepSource(library, source({ x: 4 }));
    ctx.outliner.mode = 'VIEW_LAYER';
    run(ctx, 'outliner.liboverride_operation', { type: 'OVERRIDE_LIBRARY_RESET', keys: [`object:${cube.id}@${library.collection}`] });
    assert.deepEqual(cube.scale, [1, 1, 1]);
    assert.equal(linkState(cube), 'OVERRIDE');
    run(ctx, 'outliner.liboverride_operation', { type: 'OVERRIDE_LIBRARY_CLEAR_SINGLE', keys: [`object:${cube.id}@${library.collection}`] });
    assert.equal(linkState(cube), 'LINKED');
  });

  test('Made local, a block is the file\'s own and the source leaves it alone', () => {
    const { doc, library, ctx, named } = linked();
    const cube = named('Cube');
    doc.selected = [cube.id];
    run(ctx, 'object.make_local', { type: 'SELECT_OBDATA_MATERIAL' });
    assert.equal(linkState(cube), null);
    assert.equal(linkState(doc.materials.find((m) => m.id === cube.materials[0])), null, 'with its material');
    cube.location = [7, 0, 0];
    const history = new History();
    history.push(doc, 'Move');
    assert.deepEqual(cube.location, [7, 0, 0]);
    syncLibrary(doc, library, deserialize(source({ x: 1 })));
    assert.deepEqual(cube.location, [7, 0, 0]);
    assert.equal(doc.objects.filter((o) => o.name.startsWith('Cube')).length, 2, 'no second copy comes');
    run(ctx, 'object.make_local', { type: 'ALL' });
    assert.ok(doc.objects.every((o) => !linkState(o)));
  });

  test('The Outliner lists each library with what comes from it, and marks linked and overridden rows', () => {
    const { ctx, library, named } = linked();
    ctx.outliner.mode = 'LIBRARIES';
    const rows = outlinerRows(ctx.doc, ctx.outliner);
    const lib = rows.find((r) => r.kind === 'library');
    assert.equal(lib.name, 'props.my3d');
    assert.equal(lib.path, 'C:/props.my3d');
    const under = rows.slice(rows.indexOf(lib) + 1).filter((r) => r.depth > 0).map((r) => r.name);
    assert.ok(['Objects', 'Cube.001', 'Rig', 'Cone', 'Materials', 'Red'].every((n) => under.includes(n)), under.join());
    ctx.outliner.mode = 'VIEW_LAYER';
    ctx.outliner.open[`collection:${library.collection}`] = true;
    const cubeRow = outlinerRows(ctx.doc, ctx.outliner).find((r) => r.id === named('Cube').id);
    assert.equal(cubeRow.linked, 'LINKED');
  });

  test('Deleting a library takes its linked blocks; overrides stay as the file\'s own', () => {
    const { doc, ctx, named } = linked();
    doc.selected = [named('Cone').id];
    run(ctx, 'object.make_override_library');
    const cone = named('Cone');
    ctx.outliner.mode = 'LIBRARIES';
    run(ctx, 'outliner.lib_operation', { type: 'DELETE', keys: [`library:${doc.libraries[0].id}`] });
    assert.equal(doc.libraries.length, 0);
    assert.deepEqual(doc.objects.map((o) => o.name).sort(), ['Cone', 'Cube']);
    assert.equal(linkState(cone), null);
  });

  test('Reload reads the kept file again; a .blend source is read into a scene first', () => {
    const { doc, ctx, library, named } = linked();
    keepSource(library, source({ x: 3 }));
    run(ctx, 'wm.lib_reload', { library: library.name });
    assert.deepEqual(named('Cube').location, [3, 0, 0]);
    assert.equal(documentFrom('my3d', source()).objects.length, 3);
  });
});
