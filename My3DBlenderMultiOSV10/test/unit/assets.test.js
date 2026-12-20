// The asset library: marking, catalogs, details, the user's own library, and what using an asset brings. Names and counts marked "reference" were read from
// the reference program doing the same.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createArmature } from '../../src/core/armature.js';
import { addCatalog, catalogTree, cleanName, ensureCatalog, isCatalogId, moveCatalog, newCatalogId, pathOfCatalog, removeCatalog, renameCatalog } from '../../src/core/assetcatalogs.js';
import { ESSENTIAL_ASSETS, allAssets, applyAsset, assetPreview, fileAssets, findAsset, packAsset, shownAssets, userAssets } from '../../src/core/assets.js';
import { inSlices, lightAsset } from '../../src/core/assetlight.js';
import { activeBrushId } from '../../src/core/brushes.js';
import { activeObject, addObject, createDefaultScene, createDocument, deserialize, evaluatedMesh, getMaterial, selectOnly, serialize } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { createMesh, cubeMesh } from '../../src/core/mesh.js';
import { createNode } from '../../src/core/nodes.js';
import { canRun, getOp, run } from '../../src/core/ops.js';
import { sceneInstances } from '../../src/core/scenes.js';
import { spaceOf } from '../../src/core/treespace.js';
import { createAssetStore } from '../../src/ui/assetstore.js';

/** A library of the user's as the interface has one, kept in text. */
function userLibrary() {
  const kept = { list: '[]', catalogs: '[]' };
  let [list, catalogs, dirty] = [[], [], false];
  return {
    kept, list: () => list, save(next) { list = next; kept.list = JSON.stringify(next); return true; },
    catalogs: () => catalogs, unsaved: () => dirty, changed() { dirty = true; }, saveCatalogs() { kept.catalogs = JSON.stringify(catalogs); dirty = false; return true; },
    reload() { list = JSON.parse(kept.list); catalogs = JSON.parse(kept.catalogs); dirty = false; },
  };
}
/** The browser's small storage, and the program's own database (platform/assetdb.js), kept in memory. */
function textStorage(texts = {}) {
  const held = new Map(Object.entries(texts));
  return { held, getItem: (k) => held.get(k) ?? null, setItem: (k, v) => held.set(k, String(v)), removeItem: (k) => held.delete(k) };
}
function memoryPlace() {
  const place = {
    rows: new Map(), catalogs: null, writes: [], room: Infinity,
    async read() { return { rows: [...place.rows.values()].sort((a, b) => a.n - b.n).map((r) => (place.garbles ? { ...r, text: r.text.slice(0, -1) } : { ...r })), catalogs: place.catalogs }; },
    async write({ put = [], drop = [], catalogs = null }) {
      if (place.broken) throw new Error('disk');
      place.writes.push({ put, drop, catalogs });
      for (const id of drop) place.rows.delete(id);
      for (const r of put) place.rows.set(r.id, r);
      if (catalogs !== null) place.catalogs = catalogs;
    },
    free: async () => place.room,
  };
  return place;
}
function context(doc = createDefaultScene(), library = userLibrary()) {
  const history = new History();
  const ctx = { doc, history, library, undo() { const text = history.undo(); if (text) ctx.doc = deserialize(text); } };
  history.reset(doc);
  return ctx;
}
const paths = (list) => list.map((c) => c.path);
const cube = (doc) => doc.objects.find((o) => o.name === 'Cube');

describe('catalogs', () => {
  test('a catalog is made with everything above it, under a free name', () => {
    const list = [];
    ensureCatalog(list, 'Furniture/Chairs/Old');
    assert.deepEqual(paths(list), ['Furniture', 'Furniture/Chairs', 'Furniture/Chairs/Old']);
    assert.equal(addCatalog(list).path, 'Catalog');
    assert.equal(addCatalog(list).path, 'Catalog.001');
    assert.equal(addCatalog(list, 'Furniture').path, 'Furniture/Catalog');
    assert.ok(list.every((c) => isCatalogId(c.id)));
    assert.equal(new Set(list.map((c) => c.id)).size, list.length);
    assert.equal(cleanName(' a/b:c\\d '), 'a-b-c-d');
    assert.notEqual(newCatalogId(), newCatalogId());
  });
  test('renaming and moving carry what is inside, and never put a catalog into itself', () => {
    const list = [];
    ensureCatalog(list, 'A/B/C');
    ensureCatalog(list, 'X');
    ensureCatalog(list, 'AB');
    const id = (path) => list.find((c) => c.path === path).id;
    const c = id('A/B/C');
    assert.equal(renameCatalog(list, id('A'), 'Z'), true);
    assert.deepEqual(paths(list), ['AB', 'X', 'Z', 'Z/B', 'Z/B/C']);
    assert.equal(list.find((x) => x.id === c).path, 'Z/B/C');
    assert.equal(moveCatalog(list, id('Z'), id('Z/B')), false);
    assert.equal(moveCatalog(list, id('Z/B'), id('X')), true);
    assert.deepEqual(paths(list), ['AB', 'X', 'X/B', 'X/B/C', 'Z']);
    assert.equal(moveCatalog(list, id('X/B'), null), true);
    assert.deepEqual(paths(list), ['AB', 'B', 'B/C', 'X', 'Z']);
    assert.equal(removeCatalog(list, id('B')), 2);
    assert.deepEqual(catalogTree(['b/y', 'a', 'b/x 10', 'b/x 2']).map((n) => [n.name, n.children.map((k) => k.name)]), [['a', []], ['b', ['x 2', 'x 10', 'y']]]);
  });
  test('the operators edit the catalogs of the file with steps of their own', () => {
    const ctx = context();
    run(ctx, 'asset.catalog_new');
    run(ctx, 'asset.catalog_new', { parent_path: 'Catalog' });
    assert.deepEqual(paths(ctx.doc.assetCatalogs), ['Catalog', 'Catalog/Catalog']);
    assert.equal(ctx.history.canUndo, false, 'no step of the document');
    const top = ctx.doc.assetCatalogs[0].id;
    run(ctx, 'asset.mark', { catalog: 'Catalog/Catalog' });
    const asset = () => fileAssets(ctx.doc).find((a) => a.kind === 'OBJECT');
    assert.equal(asset().catalog, 'Catalog/Catalog');
    run(ctx, 'asset.catalog_rename', { catalog_id: top, name: 'Props' });
    assert.equal(asset().catalog, 'Props/Catalog');
    run(ctx, 'asset.catalog_delete', { catalog_id: top });
    assert.deepEqual(ctx.doc.assetCatalogs, []);
    assert.equal(asset().catalog, '', 'its assets are unassigned, not gone');
    run(ctx, 'asset.catalog_undo');
    assert.equal(asset().catalog, 'Props/Catalog', 'and find their place again');
    run(ctx, 'asset.catalog_undo');
    assert.equal(asset().catalog, 'Catalog/Catalog');
    run(ctx, 'asset.catalog_redo');
    run(ctx, 'asset.catalog_redo');
    assert.equal(asset().catalog, '');
    assert.equal(canRun(ctx, 'asset.catalog_redo'), false);
    run(ctx, 'asset.catalog_undo');
    const again = deserialize(serialize(ctx.doc));
    assert.deepEqual(paths(again.assetCatalogs), ['Props', 'Props/Catalog']);
    assert.equal(run(ctx, 'asset.catalog_move', { catalog_id: top, parent_id: ctx.doc.assetCatalogs[1].id }), 'CANCELLED');
    assert.equal(ctx.problem.code, 'INSIDE');
  });
  test('assets of older files name a catalog in words until catalogs are edited', () => {
    const doc = createDefaultScene();
    cube(doc).asset = { catalog: 'File' };
    const ctx = context(doc);
    assert.equal(fileAssets(doc)[0].catalog, 'File');
    run(ctx, 'asset.catalog_rename', { catalog_id: 'File', name: 'Kept' });
    assert.equal(fileAssets(ctx.doc)[0].catalog, 'Kept');
    assert.ok(isCatalogId(cube(ctx.doc).asset.catalog));
    assert.equal(pathOfCatalog([], newCatalogId()), '', 'an id nobody knows is no catalog');
  });
});

describe('marking and details', () => {
  test('every kind is marked, kept without a user as in the reference, and let go again', () => {
    const ctx = context();
    const { doc } = ctx;
    doc.actions.push({ id: 'act_0', name: 'Wave', slots: [{ handle: 1, name: 'S', idType: 'OBJECT', fcurves: {} }] });
    doc.nodeGroups = [{ id: 'grp_a', name: 'Grow', inputs: [], outputs: [], graph: { kind: 'GEOMETRY', engine: 2, nodes: [], links: [] } }];
    run(ctx, 'object.move_to_collection', { is_new: true, new_collection_name: 'Set' });
    const col = ctx.doc.collections.at(-1);
    for (const [id_type, id_name] of [['OBJECT', cube(ctx.doc).id], ['COLLECTION', col.id], ['MATERIAL', ctx.doc.materials[0].id], ['NODETREE', 'grp_a'], ['ACTION', 'act_0']]) assert.equal(run(ctx, 'asset.mark_single', { id_type, id_name }), 'FINISHED', id_type);
    run(ctx, 'world.new');
    const world = ctx.doc.world;
    run(ctx, 'asset.mark_single', { id_type: 'WORLD', id_name: world.id });
    assert.deepEqual(fileAssets(ctx.doc).map((a) => a.kind), ['OBJECT', 'COLLECTION', 'MATERIAL', 'NODETREE', 'WORLD', 'ACTION']);
    const mat = ctx.doc.materials[0];
    assert.equal(mat.fakeUser, true);
    assert.equal(run(ctx, 'asset.mark_single', { id_type: 'MATERIAL', id_name: mat.id }), 'CANCELLED');
    run(ctx, 'asset.clear_single', { id_type: 'MATERIAL', id_name: mat.id, set_fake_user: true });
    assert.deepEqual([ctx.doc.materials[0].asset, ctx.doc.materials[0].fakeUser], [undefined, true]);
    run(ctx, 'asset.mark_single', { id_type: 'MATERIAL', id_name: mat.id });
    run(ctx, 'asset.clear_single', { id_type: 'MATERIAL', id_name: mat.id });
    assert.equal(ctx.doc.materials[0].fakeUser, undefined);
    ctx.undo();
    assert.equal(fileAssets(ctx.doc).some((a) => a.kind === 'MATERIAL'), true, 'an undo brings it back');
  });
  test('tags get free names and the one before a removed tag becomes active, as in the reference', () => {
    const ctx = context();
    run(ctx, 'asset.mark');
    ctx.activeAsset = cube(ctx.doc).id;
    for (const name of ['Tag', 'Tag', 'Tag', 'metal']) run(ctx, 'asset.tag_add', { name });
    const meta = () => cube(ctx.doc).asset;
    assert.deepEqual(meta().tags, ['Tag', 'Tag.001', 'Tag.002', 'metal']);
    meta().activeTag = 1;
    run(ctx, 'asset.tag_remove');
    assert.deepEqual([meta().tags, meta().activeTag], [['Tag', 'Tag.002', 'metal'], 0]);
    run(ctx, 'asset.tag_rename', { index: 2, name: 'Tag' });
    assert.deepEqual(meta().tags, ['Tag', 'Tag.002', 'Tag.001']);
    for (const [field, value] of Object.entries({ description: 'A box', author: 'Me', license: 'CC0', copyright: '2026', name: 'Crate' })) run(ctx, 'asset.metadata_edit', { field, value });
    const back = fileAssets(deserialize(serialize(ctx.doc)))[0];
    assert.deepEqual([back.name, back.description, back.author, back.license, back.copyright], ['Crate', 'A box', 'Me', 'CC0', '2026']);
    ctx.activeAsset = 'lib_gold';
    assert.equal(canRun(ctx, 'asset.tag_add'), false, 'what comes with the program is not edited');
  });
  test('searching looks at names and tags, a catalog shows what is inside it, and lists are sorted', () => {
    const list = [
      { id: 'a', name: 'Chair 10', kind: 'OBJECT', catalog: 'Home/Seats', tags: ['wood'] }, { id: 'b', name: 'Chair 2', kind: 'OBJECT', catalog: 'Home', tags: [] },
      { id: 'c', name: 'Oak', kind: 'MATERIAL', catalog: '', tags: ['Wood', 'brown'] }, { id: 'd', name: 'Sofa', kind: 'OBJECT', catalog: 'Homes', tags: [] },
    ];
    const ids = (how) => shownAssets(list, how).map((a) => a.id).join('');
    assert.equal(ids({ search: 'WOOD' }), 'ac');
    assert.equal(ids({ search: 'chair wood' }), 'a');
    assert.equal(ids({ catalog: 'Home' }), 'ab');
    assert.equal(ids({ catalog: '' }), 'c');
    assert.equal(ids({ kinds: new Set(['MATERIAL']) }), 'c');
    assert.equal(ids({ sort: 'NAME' }), 'bacd');
    assert.equal(ids({ sort: 'CATALOG' }), 'badc');
    assert.equal(ids({ sort: 'KIND' }), 'badc');
  });
  test('all brushes that come with the program are assets in the catalogs of the reference', () => {
    const brushes = ESSENTIAL_ASSETS.filter((a) => a.kind === 'BRUSH');
    const at = (id) => brushes.find((b) => b.brushId === id).catalog;
    assert.equal(at('clay'), 'Brushes/Mesh Sculpt/General/Add & Subtract');
    assert.equal(at('trim'), 'Brushes/Mesh Sculpt/General/Contrast');
    assert.equal(at('cloth_drag'), 'Brushes/Mesh Sculpt/Simulation');
    assert.equal(at('vertex_blur'), 'Brushes/Mesh Vertex Paint');
    assert.equal(brushes.some((b) => b.catalog === 'Brushes/Mesh Sculpt/General'), false, 'every sculpt brush has its place');
    assert.equal(new Set(ESSENTIAL_ASSETS.map((a) => a.id)).size, ESSENTIAL_ASSETS.length);
    const ctx = context();
    run(ctx, 'object.mode_set', { mode: 'SCULPT' });
    run(ctx, 'asset.use', { asset: 'brush:clay' });
    assert.equal(activeBrushId(ctx.doc, 'SCULPT'), 'clay');
  });
});

describe('the user\'s own library and what using an asset brings', () => {
  /** A library with one of each kind, made in another file. */
  function filled() {
    const ctx = context();
    const { doc } = ctx;
    cube(doc).location = [5, 0, 0];
    getMaterial(doc, cube(doc).materials[0]).baseColor = [0, 1, 0];
    doc.collections.push({ id: 'col_set', name: 'Set', parent: 'col_root', hide: false, exclude: false }, { id: 'col_in', name: 'Inner', parent: 'col_set', hide: false, exclude: false });
    const child = addObject(doc, { type: 'MESH', name: 'Child', data: cubeMesh(1), materials: [doc.materials[0].id], location: [0, 0, 2] });
    cube(doc).collection = 'col_set';
    child.collection = 'col_in';
    child.parent = cube(doc).id;
    const input = [{ name: 'Geometry', type: 'GEOMETRY' }];
    doc.nodeGroups = [{ id: 'grp_a', name: 'Pass', inputs: input, outputs: input, graph: { kind: 'GEOMETRY', engine: 2, nodes: [{ id: 'i', type: 'NG_INPUT', x: 0, y: 0, values: {}, sockets: input }, { id: 'o', type: 'NG_OUTPUT', x: 200, y: 0, values: {}, sockets: input }], links: [{ from: 'i', out: 'Geometry', to: 'o', in: 'Geometry' }] } }];
    doc.actions.push({ id: 'act_0', name: 'Slide', slots: [{ handle: 1, name: 'S', idType: 'OBJECT', fcurves: { 'location.0': [{ f: 1, v: 0, interp: 'LINEAR' }, { f: 10, v: 4, interp: 'LINEAR' }] } }] });
    run(ctx, 'world.new');
    const named = { OBJECT: cube(doc).id, MATERIAL: doc.materials[0].id, COLLECTION: 'col_set', NODETREE: 'grp_a', ACTION: 'act_0', WORLD: doc.world.id };
    for (const [id_type, id_name] of Object.entries(named)) assert.equal(run(ctx, 'asset.library_add', { id_type, id_name }), 'FINISHED', id_type);
    return ctx.library;
  }
  const empty = (library) => { const doc = createDocument(); const ctx = context(doc, library); return ctx; };
  const use = (ctx, kind, more = {}) => run(ctx, 'asset.use', { asset: userAssets(ctx.library).find((a) => a.kind === kind).id, ...more });

  test('used twice, an asset copies or shares as the reference does', () => {
    const library = filled();
    // kind, method → objects, meshes, materials, worlds, actions, groups, as bpy counts them after two appends
    const counts = (doc) => [doc.objects.length, new Set(doc.objects.map((o) => o.data)).size, doc.materials.length];
    const cases = [['OBJECT', 'APPEND', [2, 2, 2]], ['OBJECT', 'APPEND_REUSE', [2, 1, 1]], ['COLLECTION', 'APPEND', [4, 4, 2]], ['COLLECTION', 'APPEND_REUSE', [4, 2, 1]]];
    for (const [kind, import_method, want] of cases) {
      const ctx = empty(library);
      use(ctx, kind, { import_method });
      use(ctx, kind, { import_method });
      assert.deepEqual(counts(ctx.doc), want, `${kind} ${import_method}`);
      ctx.doc = deserialize(serialize(ctx.doc));
      assert.deepEqual(counts(ctx.doc), want, `${kind} ${import_method}, saved and opened`);
    }
    for (const [kind, field, copies, shared] of [['MATERIAL', 'materials', 2, 1], ['NODETREE', 'nodeGroups', 2, 1], ['ACTION', 'actions', 2, 2]]) for (const [import_method, want] of [['APPEND', copies], ['APPEND_REUSE', shared]]) {
      const ctx = empty(library);
      selectOnly(ctx.doc, addObject(ctx.doc, { type: 'MESH', name: 'Box', data: cubeMesh(2) }));
      use(ctx, kind, { import_method });
      use(ctx, kind, { import_method });
      assert.equal(ctx.doc[field].length, want, `${kind} ${import_method}`);
    }
    const ctx = empty(library);
    use(ctx, 'WORLD'); use(ctx, 'WORLD');
    assert.equal(ctx.doc.worlds.filter((w) => w.assetKey).length, 1);
    use(ctx, 'WORLD', { import_method: 'APPEND' });
    assert.equal(ctx.doc.worlds.filter((w) => w.assetKey).length, 2);
  });
  test('what was brought is found again after it was changed and renamed, as in the reference', () => {
    const ctx = empty(filled());
    use(ctx, 'OBJECT');
    const m = ctx.doc.materials[0];
    assert.deepEqual(m.baseColor, [0, 1, 0]);
    Object.assign(m, { name: 'Other', roughness: 0.9 });
    use(ctx, 'MATERIAL');
    use(ctx, 'OBJECT');
    assert.deepEqual(ctx.doc.materials.map((x) => x.name), ['Other']);
    assert.equal(ctx.doc.objects[1].materials[0], m.id);
    assert.deepEqual(ctx.doc.objects.map((o) => o.name), ['Cube', 'Cube.001']);
  });
  test('an object lands at the cursor, a collection as objects or as an instance, with what hangs in it', () => {
    const ctx = empty(filled());
    ctx.doc.cursor = [1, 2, 3];
    use(ctx, 'OBJECT');
    assert.deepEqual(activeObject(ctx.doc).location, [1, 2, 3]);
    assert.equal(activeObject(ctx.doc).parent, null);
    use(ctx, 'COLLECTION');
    const set = ctx.doc.collections.find((c) => c.name === 'Set');
    const inner = ctx.doc.collections.find((c) => c.name === 'Inner');
    assert.equal(inner.parent, set.id);
    const box = ctx.doc.objects.find((o) => o.collection === set.id);
    const child = ctx.doc.objects.find((o) => o.collection === inner.id);
    assert.deepEqual(box.location, [6, 2, 3]);
    assert.deepEqual([child.parent, child.location], [box.id, [0, 0, 2]]);
    const other = empty(ctx.library);
    use(other, 'COLLECTION', { instance: true });
    const made = activeObject(other.doc);
    assert.equal(made.type, 'EMPTY');
    assert.equal(made.data.instanceCollection, other.doc.collections.find((c) => c.name === 'Set').id);
    assert.equal(sceneInstances(other.doc).length, 2);
  });
  test('a geometry node group becomes a modifier, an action plays, a brush is taken up', () => {
    const ctx = empty(filled());
    const box = addObject(ctx.doc, { type: 'MESH', name: 'Box', data: cubeMesh(2) });
    selectOnly(ctx.doc, box);
    use(ctx, 'NODETREE');
    assert.deepEqual(box.modifiers.map((m) => m.name), ['Pass']);
    assert.equal(box.modifiers[0].graph.nodes.find((n) => n.type === 'GROUP').group.id, ctx.doc.nodeGroups[0].id);
    use(ctx, 'ACTION');
    assert.equal(box.anim.fcurves['location.0'].length, 2);
    assert.equal(run(ctx, 'asset.assign_action', { asset: 'lib_gold' }), 'CANCELLED');
    run(ctx, 'object.mode_set', { mode: 'SCULPT' });
    run(ctx, 'brush.asset_save_as', { name: 'Mine' });
    const mine = fileAssets(ctx.doc).find((a) => a.kind === 'BRUSH');
    run(ctx, 'asset.library_add', { assets: [mine.id] });
    const other = empty(ctx.library);
    use(other, 'BRUSH'); use(other, 'BRUSH');
    assert.deepEqual(other.doc.brushes.map((b) => b.name), ['Mine']);
    assert.equal(activeBrushId(other.doc, 'SCULPT'), other.doc.brushes[0].id);
  });
  test('a pose is assigned as an action of its own', () => {
    const doc = createDocument();
    const rig = addObject(doc, { type: 'ARMATURE', name: 'Rig', data: createArmature() });
    selectOnly(doc, rig);
    const ctx = context(doc);
    run(ctx, 'object.mode_set', { mode: 'POSE' });
    run(ctx, 'pose.select_all', { action: 'SELECT' });
    rig.data.bones[0].pose.rotation = [0, 40, 0];
    run(ctx, 'poselib.create_pose_asset', { pose_name: 'Bow' });
    ctx.activeAsset = ctx.doc.poseAssets[0].id;
    rig.data.bones[0].pose.rotation = [0, 0, 0];
    assert.equal(run(ctx, 'asset.assign_action'), 'FINISHED');
    assert.equal(ctx.doc.actions.at(-1).name, 'Bow');
    const key = activeObject(ctx.doc).data.anim.fcurves['bones.0.pose.rotation.1'];
    assert.ok(Math.abs(key[0].v - 40) < 1e-6);
  });
  test('its catalogs wait until they are saved; a drop into a catalog keeps them at once', () => {
    const library = filled();
    const ctx = empty(library);
    ctx.assetSource = 'user';
    assert.equal(canRun(ctx, 'asset.catalogs_save'), false);
    run(ctx, 'asset.catalog_new', { name: 'Trees' });
    assert.equal(library.kept.catalogs, '[]');
    assert.equal(run(ctx, 'asset.catalogs_save'), 'FINISHED');
    assert.equal(JSON.parse(library.kept.catalogs)[0].path, 'Trees');
    run(ctx, 'asset.catalog_new', { name: 'Rocks' });
    const ids = userAssets(library).slice(0, 2).map((a) => a.id);
    run(ctx, 'asset.catalog_assign', { assets: ids, catalog_id: 'Rocks' });
    library.reload();
    assert.deepEqual(userAssets(library).filter((a) => a.catalog === 'Rocks').map((a) => a.id), ids);
    run(ctx, 'asset.catalog_assign', { assets: ids.slice(0, 1) });
    assert.equal(userAssets(library)[0].catalog, '');
    run(ctx, 'asset.tag_add', { asset: ids[1], name: 'grey' });
    library.reload();
    assert.deepEqual(findAsset(ctx, ids[1]).tags, ['grey']);
    run(ctx, 'asset.library_remove', { assets: ids });
    assert.equal(library.list().length, 4);
    run(ctx, 'asset.library_refresh');
  });
  test('the store keeps assets at once and catalogs when saved, and says when there is no room', async () => {
    const place = memoryPlace();
    const ctx = context(createDefaultScene(), createAssetStore(textStorage(), place));
    ctx.assetSource = 'user';
    await ctx.library.ready;
    run(ctx, 'asset.library_add', { id_type: 'OBJECT', id_name: cube(ctx.doc).id });
    run(ctx, 'asset.catalog_new', { name: 'Trees' });
    const opened = async () => { const other = createAssetStore(textStorage(), place); await other.ready; return other; };
    await ctx.library.settled();
    assert.equal((await opened()).catalogs().length, 0);
    await ctx.library.reload();
    assert.deepEqual(paths(ctx.library.catalogs()), ['Trees'], 'reading anew keeps what is not saved');
    run(ctx, 'asset.catalogs_save');
    await ctx.library.settled();
    const other = await opened();
    assert.deepEqual([paths(other.catalogs()), other.list().length, other.unsaved()], [['Trees'], 1, false]);
    place.room = 100;
    await ctx.library.reload();
    run(ctx, 'asset.metadata_edit', { asset: ctx.library.list()[0].id, field: 'author', value: 'Me' });
    await ctx.library.settled();
    assert.equal(run(ctx, 'asset.library_add', { id_type: 'OBJECT', id_name: cube(ctx.doc).id }), 'CANCELLED');
    assert.equal(ctx.problem.code, 'FULL');
    assert.equal(ctx.library.list().length, 1);
  });
  test('only what changed is written; what the disk refuses is taken back and told', async () => {
    const place = memoryPlace();
    const library = createAssetStore(textStorage(), place);
    const told = [];
    library.onTrouble = (error) => told.push(error.message);
    await library.ready;
    const ctx = context(createDefaultScene(), library);
    for (let i = 0; i < 3; i++) run(ctx, 'asset.library_add', { id_type: 'OBJECT', id_name: cube(ctx.doc).id });
    await library.settled();
    const ids = library.list().map((a) => a.id);
    place.writes.length = 0;
    run(ctx, 'asset.tag_add', { name: 'grey', asset: ids[1] });
    run(ctx, 'asset.library_remove', { assets: [ids[0]] });
    await library.settled();
    assert.deepEqual(place.writes.map((w) => [w.put.map((r) => r.id), w.drop]), [[[ids[1]], [ids[0]]]], 'in one piece');
    place.broken = true;
    run(ctx, 'asset.library_remove', { assets: [ids[2]] });
    assert.equal(library.list().length, 1);
    await library.settled();
    assert.deepEqual([library.list().map((a) => a.id), told], [[ids[1], ids[2]], ['disk']]);
  });
  test('a library of an earlier version is taken over; its old copy goes only after the new one was read back', async () => {
    const old = [{ id: 'a1', name: 'Box', kind: 'MATERIAL', material: {}, catalog: 'c1' }, { name: 'No id', kind: 'MATERIAL', material: {} }];
    const texts = () => textStorage({ 'my3d.assetLibrary': JSON.stringify(old), 'my3d.assetCatalogs': JSON.stringify([{ id: 'c1', path: 'Wood' }]) });
    const open = async (storage, place) => { const s = createAssetStore(storage, place); await s.ready; return s; };
    let storage = texts();
    const place = memoryPlace();
    let library = await open(storage, place);
    assert.deepEqual([library.list().map((a) => a.name), paths(library.catalogs()), storage.held.size], [['Box', 'No id'], ['Wood'], 0]);
    assert.ok(library.list()[1].id);
    assert.deepEqual((await open(storage, place)).list(), library.list(), 'the next time');
    // Once more beside what is there: the same asset is not doubled, another one of the same id is kept beside it, the catalog is the one that is there.
    storage = textStorage({ 'my3d.assetLibrary': JSON.stringify([old[0], { ...old[0], id: 'a2', catalog: 'c9' }]), 'my3d.assetCatalogs': JSON.stringify([{ id: 'c1', path: 'Wood' }, { id: 'c9', path: 'Wood' }]) });
    library = await open(storage, place);
    assert.deepEqual([library.list().map((a) => a.catalog), library.catalogs().length], [['c1', undefined, 'c1'], 1]);
    // Read back wrong, or refused: the old copy stays and is what is shown; nothing half is left in the new place.
    for (const fault of ['garbles', 'broken']) {
      storage = texts();
      const bad = memoryPlace();
      bad[fault] = true;
      library = await open(storage, bad);
      assert.deepEqual([library.list().map((a) => a.name), storage.held.size, bad.rows.size], [['Box', 'No id'], 2, 0], fault);
    }
    // What cannot be read is left alone.
    storage = textStorage({ 'my3d.assetLibrary': '[{"id":' });
    library = await open(storage, memoryPlace());
    assert.deepEqual([library.list(), storage.held.size], [[], 1]);
    // Where there is no database, the old place goes on.
    storage = texts();
    library = await open(storage, null);
    library.save(library.list().slice(0, 1));
    await library.settled();
    assert.equal(JSON.parse(storage.getItem('my3d.assetLibrary')).length, 1);
  });
  test('what is added while the library is still being read is kept with the rest', async () => {
    const place = memoryPlace();
    const first = createAssetStore(textStorage(), place);
    await first.ready;
    first.save([{ id: 'a1', name: 'One', kind: 'MATERIAL', material: {} }]);
    await first.settled();
    const library = createAssetStore(textStorage(), place);
    library.save([...library.list(), { id: 'a2', name: 'Two', kind: 'MATERIAL', material: {} }]);
    await library.settled();
    assert.deepEqual([library.list().map((a) => a.id), [...place.rows.keys()]], [['a1', 'a2'], ['a1', 'a2']]);
  });
  test('in a node editor an asset becomes the node for it, or is refused with a reason', () => {
    const ctx = context();
    const { doc } = ctx;
    run(ctx, 'object.material_slot_add');
    const box = cube(doc);
    const other = addObject(doc, { type: 'MESH', name: 'Other', data: cubeMesh(1) });
    run(ctx, 'asset.mark', { id_type: 'OBJECT', id_name: other.id });
    run(ctx, 'asset.mark', { id_type: 'COLLECTION', id_name: (() => { const c = { id: 'col_9', name: 'Trees', parent: 'col_root' }; doc.collections.push(c); addObject(doc, { type: 'MESH', name: 'Tree', data: cubeMesh(1), collection: c.id }); return c.id; })() });
    const red = { ...getMaterial(doc, box.materials[0]), id: 'mat_red', name: 'Red' };
    doc.materials.push(red);
    run(ctx, 'asset.mark', { id_type: 'MATERIAL', id_name: 'mat_red' });
    selectOnly(doc, box);
    run(ctx, 'node.new_geometry_nodes_modifier');
    ctx.nodeSpace = { state: { tree: 'GEOMETRY', groupPath: [] } };
    const nodes = () => box.modifiers.at(-1).nodes?.nodes ?? spaceOf(ctx).graph.nodes;
    const drop = (asset) => run(ctx, 'asset.use', { asset, in_tree: true, x: 40, y: 50 });
    const last = () => nodes().at(-1);
    drop(other.id); assert.deepEqual([last().type, last().values.Object, last().x, last().y], ['GN_OBJECT_INFO', other.id, 40, 50]);
    drop('col_9'); assert.deepEqual([last().type, last().values.Collection], ['COLLECTION_INFO', 'col_9']);
    drop('mat_red'); assert.deepEqual([last().type, last().values.material], ['INPUT_MATERIAL', 'mat_red']);
    // From My Library they are brought into the file first; a collection only to be used.
    for (const [id_type, id_name] of [['OBJECT', other.id], ['COLLECTION', 'col_9']]) run(ctx, 'asset.library_add', { id_type, id_name });
    const [mine, trees] = ctx.library.list().map((a) => a.id);
    drop(mine); assert.notEqual(last().values.Object, other.id); assert.ok(doc.objects.some((o) => o.id === last().values.Object));
    drop(trees);
    const brought = doc.collections.find((c) => c.id === last().values.Collection);
    assert.deepEqual([brought.id !== 'col_9', brought.exclude], [true, true]);
    // It is not shown by itself, and comes out of the node all the same.
    const tree = spaceOf(ctx).graph;
    const info = last();
    const real = createNode('REALIZE_INSTANCES', 0, 0);
    const out = tree.nodes.find((x) => x.type === 'GROUP_OUTPUT');
    tree.nodes.push(real);
    tree.links = [{ from: info.id, out: 'Instances', to: real.id, in: 'Geometry' }, { from: real.id, out: 'Geometry', to: out.id, in: 'Geometry' }];
    assert.equal(evaluatedMesh(doc, box).verts.length, 8);
    doc.objects = doc.objects.filter((o) => o.collection !== brought.id);
    assert.equal(evaluatedMesh(doc, box).verts.length, 0);
    const mat = getMaterial(doc, box.materials[0]);
    Object.assign(mat, { useNodes: true, nodes: { nodes: [], links: [] } });
    ctx.nodeSpace = { state: { tree: 'SHADER', groupPath: [] } };
    assert.equal(drop(other.id), 'CANCELLED');
    assert.match(ctx.problem.en, /takes images, node groups, materials/);
    drop('mat_red');
    assert.equal(box.materials[0], 'mat_red', 'a material becomes that of the object');
  });
  test('very large things are drawn from light meshes, in slices', async () => {
    const n = 400;
    const verts = [];
    const faces = [];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) verts.push([(x / n) * 2 - 1, (y / n) * 2 - 1, Math.sin(x / 30) * 0.2]);
    for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) faces.push([y * n + x, y * n + x + 1, (y + 1) * n + x + 1, (y + 1) * n + x]);
    const ctx = context();
    const { doc } = ctx;
    const big = addObject(doc, { type: 'MESH', name: 'Land', data: createMesh(verts, faces, { faceMat: faces.map((_, i) => (i < faces.length / 2 ? 0 : 1)) }), modifiers: [{ type: 'SUBSURF', levels: 2 }, { type: 'MIRROR' }] });
    run(ctx, 'asset.mark', { id_type: 'OBJECT', id_name: big.id });
    const asset = findAsset(ctx, big.id);
    let steps = 0;
    const work = lightAsset(asset, doc);
    const light = await inSlices((function* () { for (let s = work.next(); ; s = work.next()) { if (s.done) return s.value; steps++; yield; } })());
    const o = light.pack.blocks.OBJECT.find((x) => x.name === 'Land');
    assert.ok(steps > 30 && o.data.verts.length > 1000 && o.data.verts.length < 13000, `${steps} ${o.data.verts.length}`);
    assert.deepEqual([o.modifiers.map((m) => m.type), [...new Set(o.data.faceMat)], big.data.verts.length], [['MIRROR'], [0, 1], n * n]);
    const span = (list, k) => Math.max(...list.map((v) => v[k])) - Math.min(...list.map((v) => v[k]));
    assert.ok(Math.abs(span(o.data.verts, 0) - 2) < 0.06);
    const shot = assetPreview(light, 24, 2);
    assert.ok(new Set(shot.rgba).size > 8);
    assert.equal(assetPreview({ kind: 'OBJECT', object: { type: 'MESH', name: 'Land', data: big.data, modifiers: [], materials: [] } }, 24, 2).rgba.length, 24 * 24 * 4);
    assert.equal(await inSlices(lightAsset(asset, doc), () => false, 0), null, 'left when it is not wanted any more');
  });
  test('an asset put into a catalog of the program gets that catalog in its own library', () => {
    const ctx = context();
    run(ctx, 'asset.mark', { id_type: 'OBJECT', id_name: cube(ctx.doc).id });
    run(ctx, 'asset.catalog_assign', { assets: [cube(ctx.doc).id], catalog_id: 'Shapes' });
    assert.deepEqual(paths(ctx.doc.assetCatalogs), ['Shapes']);
    assert.equal(fileAssets(ctx.doc)[0].catalog, 'Shapes');
    assert.equal(run(ctx, 'asset.catalog_assign', { assets: [cube(ctx.doc).id], catalog_id: 'Nowhere' }), 'CANCELLED');
    // The world of an older file has no id of its own yet.
    delete ctx.doc.world.id; delete ctx.doc.worlds;
    run(ctx, 'asset.mark', { id_type: 'WORLD', catalog: 'Skies' });
    assert.equal(fileAssets(ctx.doc).find((x) => x.kind === 'WORLD').catalog, 'Skies');
  });
  test('libraries of earlier versions still work', () => {
    const ctx = empty(userLibrary());
    ctx.library.save([
      { id: 'asset1', name: 'Old Box', kind: 'OBJECT', catalog: 'My Library', object: { type: 'MESH', name: 'Old Box', data: cubeMesh(2), modifiers: [], materials: [{ name: 'Red', baseColor: [1, 0, 0] }] } },
      { id: 'asset2', name: 'Old Red', kind: 'MATERIAL', catalog: 'My Library', material: { baseColor: [1, 0, 0] } },
    ]);
    assert.deepEqual(userAssets(ctx.library).map((a) => a.catalog), ['My Library', 'My Library']);
    run(ctx, 'asset.use', { asset: 'asset1' });
    assert.equal(activeObject(ctx.doc).data.verts.length, 8);
    assert.deepEqual(ctx.doc.materials[0].baseColor, [1, 0, 0]);
    run(ctx, 'asset.use', { asset: 'asset2' });
    assert.equal(ctx.doc.materials.length, 2);
    run(ctx, 'asset.use', { asset: 'asset2' });
    assert.equal(ctx.doc.materials.length, 2, 'shared the second time');
  });
  test('pictures are drawn of objects of any size, collections and worlds', () => {
    const library = filled();
    const list = userAssets(library);
    const spread = (p) => { const seen = new Set(); for (let i = 0; i < p.rgba.length; i += 4) seen.add(`${p.rgba[i] >> 4},${p.rgba[i + 1] >> 4},${p.rgba[i + 2] >> 4}`); return seen.size; };
    for (const kind of ['OBJECT', 'COLLECTION', 'WORLD', 'MATERIAL']) { const p = assetPreview(list.find((a) => a.kind === kind), 24, 2); assert.equal(p.rgba.length, 24 * 24 * 4); assert.ok(kind === 'WORLD' || spread(p) > 4, kind); }
    const green = (p) => { let n = 0; for (let i = 0; i < p.rgba.length; i += 4) if (p.rgba[i + 1] > p.rgba[i] + 20) n++; return n; };
    const doc = createDefaultScene();
    getMaterial(doc, cube(doc).materials[0]).baseColor = [0, 1, 0];
    const small = green(assetPreview(packAsset(doc, cube(doc)), 24, 2));
    cube(doc).data = cubeMesh(200);
    const big = green(assetPreview(packAsset(doc, cube(doc)), 24, 2));
    assert.ok(small > 60 && Math.abs(small - big) < 30, `${small} and ${big}`);
    assert.equal(assetPreview({ kind: 'ACTION' }), null);
  });
  test('every operator has names in both languages', () => {
    for (const id of ['mark', 'clear', 'mark_single', 'clear_single', 'catalog_new', 'catalog_delete', 'catalog_undo', 'catalog_redo', 'catalogs_save', 'tag_add', 'tag_remove', 'assign_action', 'library_refresh', 'use', 'catalog_rename', 'catalog_move', 'catalog_assign', 'library_add', 'library_remove', 'metadata_edit', 'tag_rename']) { const op = getOp(`asset.${id}`); assert.ok(op?.en && op.ko && op.icon, id); }
    assert.ok(allAssets(context()).length > 80);
    void applyAsset;
  });
});
