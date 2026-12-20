// The operators of assets: marking, catalogs, what an asset says about itself, the user's own library, and using them.
//
// ctx.library         { list(), save(list), catalogs(), unsaved(), changed(), saveCatalogs(), reload() }: the user's own library (ui/assetstore.js); what is
//                     in the list is never changed in place
// ctx.activeAsset     the id of the one chosen in the asset browser
// ctx.assetSource     the library shown there: 'all', 'builtin', 'file' or 'user'
import { addCatalog, catalogById, catalogByPath, catalogSteps, cleanPath, ensureCatalog, isCatalogId, isInside, moveCatalog, parentOf, pushCatalogs, removeCatalog, renameCatalog, stepCatalogs } from './assetcatalogs.js';
import { ESSENTIAL_ASSETS, MARKABLE, META_TEXTS, applyAsset, bringAsset, findAsset, metaOf, packAsset } from './assets.js';
import { blockName, findBlock, renameBlock } from './datablocks.js';
import { activeObject, getObject, selectedObjects } from './doc.js';
import { syncGroupInstances } from './nodes.js';
import { bool, choice, freeName, given, text } from './opprops.js';
import { rowsFor } from './outlinerops.js';
import { playAsAction } from './poselibops.js';
import { worldsOf } from './scenes.js';
import { spaceOf } from './treespace.js';
import { TREE_TAKES, refusal } from './treedrop.js';
import { groupKind, groupsFor } from './treegroups.js';

const WHY = {
  MARKED: ['These are assets already', '이미 애셋입니다'], KIND: ['Nothing here can be an asset', '애셋이 될 수 있는 것이 없습니다'], NONE: ['Choose an asset first', '먼저 애셋을 고르세요'],
  READ_ONLY: ['What comes with the program cannot be changed', '프로그램에 들어 있는 것은 바꿀 수 없습니다'], FULL: ['My Library is full', '내 라이브러리가 가득 찼습니다'],
  TARGET: ['Select an object to give this material to', '이 재질을 줄 오브젝트를 선택하세요'], RIG: ['Make an armature active to put a pose on it', '포즈를 적용할 아마추어를 활성으로 만드세요'],
  ACTION: ['Nothing on the active object can play this action', '활성 오브젝트에 이 액션을 재생할 것이 없습니다'], CATALOG: ['There is no such catalog', '그런 카탈로그가 없습니다'], INSIDE: ['A catalog cannot go into itself', '카탈로그를 자기 안으로 옮길 수 없습니다'],
  WITH_FILE: ['The catalogs of this file are saved with the file', '이 파일의 카탈로그는 파일과 함께 저장됩니다'],
};
const no = (ctx, code) => { const [en, ko] = WHY[code]; ctx.problem = { code, en, ko }; return 'CANCELLED'; };

// ─────────────── marking

/** Makes a thing an asset; it stays in the file even when nothing uses it. False when it is one. */
export function markAsset(doc, kind, block, catalog = '') {
  if (!MARKABLE.includes(kind) || block.asset) return false;
  if (kind === 'WORLD') worldsOf(doc);
  const path = cleanPath(catalog);
  block.asset = { catalog: path ? ensureCatalog((doc.assetCatalogs ??= []), path).id : '' };
  block.fakeUser = true;
  if (kind === 'NODETREE') syncGroupInstances(doc, block);
  return true;
}
/** Takes everything an asset said about itself away. */
export function clearAsset(doc, kind, block, keep = false) {
  if (!MARKABLE.includes(kind) || !block.asset) return false;
  delete block.asset;
  if (keep) block.fakeUser = true; else delete block.fakeUser;
  if (kind === 'NODETREE') syncGroupInstances(doc, block);
  return true;
}
/** The thing a row of the outliner stands for: [kind, block], or null. */
export function blockOfRow(row) {
  const kind = { object: 'OBJECT', collection: 'COLLECTION' }[row.kind] ?? (row.kind === 'id' ? row.idKind : null);
  return MARKABLE.includes(kind) && !row.root && row.item ? [kind, row.item] : null;
}
const blocksFor = (ctx, p) => {
  const { doc } = ctx;
  if (p.id_type) { if (p.id_type === 'WORLD') worldsOf(doc); const block = findBlock(doc, p.id_type, p.id_name) ?? (p.id_type === 'WORLD' && !p.id_name ? doc.world : null); return block ? [[p.id_type, block]] : []; }
  if (p.assets) return p.assets.map((id) => findAsset(ctx, id)).filter((a) => a?.block && MARKABLE.includes(a.kind)).map((a) => [a.kind, a.block]);
  if (p.keys) return rowsFor(ctx, p.keys).map(blockOfRow).filter(Boolean);
  const objects = selectedObjects(doc);
  return (objects.length ? objects : [activeObject(doc)].filter(Boolean)).map((o) => ['OBJECT', o]);
};
const oneBlock = (ctx, p) => (p.id_type ? blocksFor(ctx, p)[0] : ctx.blockAt?.() ?? (activeObject(ctx.doc) && ['OBJECT', activeObject(ctx.doc)])) ?? null;

// ─────────────── catalogs

/** The catalogs of a library as they are edited: the file's or the user's. */
export const catalogsOf = (ctx, source) => (source === 'user' ? ctx.library?.catalogs?.() ?? [] : (ctx.doc.assetCatalogs ??= []));
const sourceFor = (ctx, p) => (p.library === 'USER' || (!p.library && ctx.assetSource === 'user') ? 'user' : 'file');
/** Where a catalog is, by id or path: { source, list, catalog }. One only named by assets is made a real one. */
function findCatalog(ctx, p, id = p.catalog_id) {
  for (const source of p.library ? [sourceFor(ctx, p)] : [...new Set([sourceFor(ctx, p), 'file', 'user'])]) {
    const list = catalogsOf(ctx, source);
    const there = catalogById(list, id) ?? catalogByPath(list, id);
    if (there) return { source, list, catalog: there };
    if (!isCatalogId(id) && namedPaths(ctx, source).some((path) => path === id || path.startsWith(`${id}/`))) { settle(ctx, source); return { source, list, catalog: ensureCatalog(list, id) }; }
  }
  return null;
}
const holders = (ctx, source) => (source === 'user' ? ctx.library?.list() ?? [] : [...MARKABLE.flatMap((kind) => (kind === 'COLLECTION' ? ctx.doc.collections : blocksOf(ctx.doc, kind)).map((x) => x.asset).filter(Boolean)), ...(ctx.doc.poseAssets ?? []), ...(ctx.doc.brushes ?? []).map((b) => (b.meta ??= {}))]);
const FIELD = { OBJECT: 'objects', MATERIAL: 'materials', NODETREE: 'nodeGroups', WORLD: 'worlds', ACTION: 'actions' };
const blocksOf = (doc, kind) => doc[FIELD[kind]] ?? [];
const namedPaths = (ctx, source) => holders(ctx, source).map((h) => h.catalog).filter((c) => c && !isCatalogId(c)).map(cleanPath);
/** Assets of older files name catalogs in words: from the first edit on they go by the id. */
function settle(ctx, source) {
  const list = catalogsOf(ctx, source);
  const named = (h) => h.catalog && !isCatalogId(h.catalog);
  const idOf = (h) => ensureCatalog(list, h.catalog)?.id ?? '';
  const items = holders(ctx, source);
  if (!items.some(named)) return;
  if (source !== 'user') { for (const h of items) if (named(h)) h.catalog = idOf(h); return; }
  ctx.library.save(items.map((h) => (named(h) ? { ...h, catalog: idOf(h) } : h)));
  ctx.library.saveCatalogs();
}
function editCatalogs(ctx, source, edit) {
  settle(ctx, source);
  const list = catalogsOf(ctx, source);
  const steps = catalogSteps(ctx, source, list);
  const redo = steps.redo;
  pushCatalogs(ctx, source, list);
  const made = edit(list);
  if (!made) { steps.undo.pop(); steps.redo = redo; return null; }
  if (source === 'user') ctx.library.changed?.();
  return made;
}
/** Puts assets into a catalog (or into none). Returns how many moved. */
function assignCatalog(ctx, ids, where) {
  let n = 0;
  for (const id of ids) {
    const asset = findAsset(ctx, id);
    if (!asset || asset.source === 'builtin') continue;
    // Every library has catalogs of its own: the same place is made in the one the asset is in.
    let to = '';
    if (where) {
      const list = catalogsOf(ctx, asset.source);
      to = where.source === asset.source ? where.catalog.id : ensureCatalog(list, where.catalog.path).id;
    }
    if (changeAsset(ctx, asset, (meta) => { if (meta.catalog === to) return false; meta.catalog = to; return true; })) { n++; if (asset.source === 'user') ctx.library.saveCatalogs(); }
  }
  return n;
}

// ─────────────── what an asset says about itself

/** Changes what is written about an asset of the file or of the user's library. `change(meta, item)` says whether it did. */
export function changeAsset(ctx, asset, change) {
  if (asset.source === 'file') {
    if (!change(metaOf(asset.kind, asset.block), asset.block)) return false;
    if (asset.kind === 'NODETREE') syncGroupInstances(ctx.doc, asset.block);
    return true;
  }
  if (asset.source !== 'user') return false;
  // Only the one that changes is another object: by that the library knows what to write.
  const list = ctx.library.list().map((a) => (a.id === asset.id ? structuredClone(a) : a));
  const item = list.find((a) => a.id === asset.id);
  return Boolean(item && change(item, item) && ctx.library.save(list));
}
const chosen = (ctx, p) => findAsset(ctx, p.asset || ctx.activeAsset);
/** With nothing chosen, a script may say which one is meant. */
const editable = (ctx) => chosen(ctx, {})?.source !== 'builtin';

export function registerAssetOps(register, getOp) {
  const op = (id, en, ko, icon, props, exec, more = {}) => register({ id: `asset.${id}`, en, ko, icon, category: 'asset', props, exec, ...more });
  const hiddenList = (name) => ({ name, type: 'any', def: null, hidden: true });
  const NAMED = [given('id_type'), given('id_name')];
  const fake = bool('set_fake_user', 'Set Fake User', '안 써도 남기기');
  const library = given('library');
  const asset = given('asset');
  const catalog = given('catalog_id');

  op('mark', 'Mark as Asset', '애셋으로 표시', 'bookmark', [text('catalog', 'Catalog', '카탈로그'), hiddenList('keys'), ...NAMED], (ctx, p) => {
    const list = blocksFor(ctx, p);
    if (!list.length) return no(ctx, 'KIND');
    let n = 0;
    for (const [kind, block] of list) if (markAsset(ctx.doc, kind, block, p.catalog)) n++;
    return n ? undefined : no(ctx, 'MARKED');
  }, { poll: () => true });
  op('clear', 'Clear Asset', '애셋 표시 해제', 'bookmark', [fake, hiddenList('keys'), hiddenList('assets'), ...NAMED], (ctx, p) => {
    let n = 0;
    for (const [kind, block] of blocksFor(ctx, p)) if (clearAsset(ctx.doc, kind, block, p.set_fake_user)) n++;
    return n ? undefined : 'CANCELLED';
  }, { poll: () => true });
  op('mark_single', 'Mark as Single Asset', '이것만 애셋으로 표시', 'bookmark', [text('catalog', 'Catalog', '카탈로그'), ...NAMED], (ctx, p) => {
    const at = oneBlock(ctx, p);
    if (!at || !MARKABLE.includes(at[0])) return no(ctx, 'KIND');
    return markAsset(ctx.doc, ...at, p.catalog) ? undefined : no(ctx, 'MARKED');
  });
  op('clear_single', 'Clear Single Asset', '이것만 애셋 표시 해제', 'bookmark', [fake, ...NAMED], (ctx, p) => { const at = oneBlock(ctx, p); return at && clearAsset(ctx.doc, ...at, p.set_fake_user) ? undefined : 'CANCELLED'; });

  // catalogs
  const catalogOp = (id, en, ko, icon, props, exec, more = {}) => op(id, en, ko, icon, [...props, library], exec, { undo: false, ...more });
  catalogOp('catalog_new', 'New Asset Catalog', '새 카탈로그', 'collection', [given('parent_path'), given('name', 'Catalog')], (ctx, p) => {
    const above = p.parent_path ? findCatalog(ctx, p, p.parent_path) : null;
    const source = above?.source ?? sourceFor(ctx, p);
    const made = editCatalogs(ctx, source, (list) => addCatalog(list, p.parent_path, p.name));
    ctx.newCatalog = made && { source, id: made.id, path: made.path };
    return made ? undefined : 'CANCELLED';
  });
  catalogOp('catalog_delete', 'Delete Asset Catalog', '카탈로그 삭제', 'delete', [catalog], (ctx, p) => {
    const at = findCatalog(ctx, p);
    return at && editCatalogs(ctx, at.source, (list) => removeCatalog(list, at.catalog.id)) ? undefined : no(ctx, 'CATALOG');
  });
  catalogOp('catalog_rename', 'Rename Asset Catalog', '카탈로그 이름 바꾸기', 'rename', [catalog, text('name', 'Name', '이름')], (ctx, p) => {
    const at = findCatalog(ctx, p);
    if (!at) return no(ctx, 'CATALOG');
    return editCatalogs(ctx, at.source, (list) => renameCatalog(list, at.catalog.id, p.name)) ? undefined : 'CANCELLED';
  });
  catalogOp('catalog_move', 'Move Asset Catalog', '카탈로그 옮기기', 'collection', [catalog, given('parent_id')], (ctx, p) => {
    const at = findCatalog(ctx, p);
    if (!at) return no(ctx, 'CATALOG');
    const into = p.parent_id ? findCatalog(ctx, { library: at.source === 'user' ? 'USER' : 'LOCAL' }, p.parent_id) : null;
    if (p.parent_id && !into) return no(ctx, 'CATALOG');
    if (into && (into.catalog === at.catalog || into.catalog.path.startsWith(`${at.catalog.path}/`))) return no(ctx, 'INSIDE');
    return parentOf(at.catalog.path) !== (into?.catalog.path ?? '') && editCatalogs(ctx, at.source, (list) => moveCatalog(list, at.catalog.id, into?.catalog.id)) ? undefined : 'CANCELLED';
  });
  for (const [id, en, ko, redo] of [['catalog_undo', 'Undo Catalog Edits', '카탈로그 편집 취소', false], ['catalog_redo', 'Redo Catalog Edits', '카탈로그 편집 다시 실행', true]]) {
    const held = (ctx, source) => catalogSteps(ctx, source, catalogsOf(ctx, source))[redo ? 'redo' : 'undo'].length > 0;
    // With both libraries shown, the one that has something to take back is meant.
    const meant = (ctx, p) => { const first = sourceFor(ctx, p); return p.library || held(ctx, first) ? first : first === 'user' ? 'file' : 'user'; };
    catalogOp(id, en, ko, redo ? 'redo' : 'undo', [], (ctx, p) => {
      const source = meant(ctx, p);
      if (!stepCatalogs(ctx, source, catalogsOf(ctx, source), redo)) return 'CANCELLED';
      if (source === 'user') ctx.library.changed?.();
      return undefined;
    }, { poll: (ctx) => held(ctx, 'file') || (Boolean(ctx.library) && held(ctx, 'user')) });
  }
  op('catalogs_save', 'Save Asset Catalogs', '카탈로그 저장', 'save', [], (ctx) => { if (!ctx.library?.unsaved?.()) return no(ctx, 'WITH_FILE'); return ctx.library.saveCatalogs() ? undefined : no(ctx, 'FULL'); }, { undo: false, poll: (ctx) => Boolean(ctx.library?.unsaved?.()) });
  op('catalog_assign', 'Assign to Catalog', '카탈로그에 넣기', 'collection', [hiddenList('assets'), catalog, library], (ctx, p) => {
    const ids = p.assets ?? [ctx.activeAsset].filter(Boolean);
    if (!ids.length) return no(ctx, 'NONE');
    // A catalog that comes with the program is made in the library of what goes into it.
    const where = p.catalog_id ? findCatalog(ctx, p) ?? (ESSENTIAL_ASSETS.some((a) => isInside(a.catalog, p.catalog_id)) ? { catalog: { path: p.catalog_id } } : null) : null;
    if (p.catalog_id && !where) return no(ctx, 'CATALOG');
    return assignCatalog(ctx, ids, where) ? undefined : 'CANCELLED';
  });
  op('library_refresh', 'Refresh Asset Library', '애셋 라이브러리 새로 읽기', 'refresh', [], (ctx) => { ctx.library?.reload?.(); ctx.refreshAssets?.(); }, { undo: false });

  // texts and tags
  op('metadata_edit', 'Edit Asset Details', '애셋 정보 편집', 'edit', [asset, choice('field', 'Field', '항목', 'description', ['name', ...META_TEXTS]), text('value', 'Value', '값')], (ctx, p) => {
    const a = chosen(ctx, p);
    if (!a) return no(ctx, 'NONE');
    if (a.source === 'builtin') return no(ctx, 'READ_ONLY');
    const done = changeAsset(ctx, a, (meta, item) => {
      if (p.field !== 'name') { if ((meta[p.field] ?? '') === p.value) return false; meta[p.field] = p.value; return true; }
      const name = p.value.trim();
      if (!name || name === item.name) return false;
      if (a.block && MARKABLE.includes(a.kind)) return renameBlock(ctx.doc, a.kind, a.block, name);
      item.name = freeName((a.source === 'user' ? ctx.library.list() : a.kind === 'POSE' ? ctx.doc.poseAssets : ctx.doc.brushes).filter((x) => x.id !== item.id && x.kind === item.kind && x.mode === item.mode).map((x) => x.name), name);
      return true;
    });
    return done ? undefined : 'CANCELLED';
  }, { hidden: true });
  op('tag_add', 'Add Asset Tag', '태그 추가', 'add', [text('name', 'Name', '이름', 'Tag'), asset], (ctx, p) => {
    const a = chosen(ctx, p);
    if (!a) return no(ctx, 'NONE');
    return changeAsset(ctx, a, (meta) => { const tags = [...(meta.tags ?? [])]; tags.push(freeName(tags, p.name)); meta.tags = tags; meta.activeTag = tags.length - 1; return true; }) ? undefined : no(ctx, 'READ_ONLY');
  }, { poll: editable });
  op('tag_remove', 'Remove Asset Tag', '태그 제거', 'remove', [given('index', -1), asset], (ctx, p) => {
    const a = chosen(ctx, p);
    if (!a) return no(ctx, 'NONE');
    return changeAsset(ctx, a, (meta) => {
      const at = p.index >= 0 ? p.index : meta.activeTag ?? 0;
      if (at >= (meta.tags ?? []).length) return false;
      meta.tags = meta.tags.filter((_, i) => i !== at);
      meta.activeTag = Math.max(0, Math.min(meta.activeTag ?? 0, meta.tags.length) - 1);
      return true;
    }) ? undefined : 'CANCELLED';
  }, { poll: (ctx) => editable(ctx) && chosen(ctx, {})?.tags.length !== 0 });
  op('tag_rename', 'Rename Asset Tag', '태그 이름 바꾸기', 'rename', [given('index', 0), text('name', 'Name', '이름'), asset], (ctx, p) => {
    const a = chosen(ctx, p);
    const name = p.name.trim();
    if (!a) return no(ctx, 'NONE');
    return changeAsset(ctx, a, (meta) => {
      if (!name || !(p.index in (meta.tags ?? [])) || meta.tags[p.index] === name) return false;
      const others = meta.tags.filter((_, i) => i !== p.index);
      meta.tags = meta.tags.map((x, i) => (i === p.index ? freeName(others, name) : x));
      return true;
    }) ? undefined : 'CANCELLED';
  }, { hidden: true, poll: editable });

  // the user's own library
  op('library_add', 'Save to My Library', '내 라이브러리에 저장', 'save', [hiddenList('assets'), ...NAMED], (ctx, p) => {
    const { doc } = ctx;
    const things = p.assets ? p.assets.map((id) => findAsset(ctx, id)).filter((a) => a?.block).map((a) => [a.kind, a.block]) : [p.id_type ? blocksFor(ctx, p)[0] : activeObject(doc) && ['OBJECT', activeObject(doc)]].filter(Boolean);
    if (!things.length) return no(ctx, 'NONE');
    const list = [...ctx.library.list()];
    const catalogs = catalogsOf(ctx, 'user');
    for (const [kind, block] of things) {
      const made = packAsset(doc, block, kind);
      made.name = freeName(list.filter((a) => a.kind === kind).map((a) => a.name), blockName(MARKABLE.includes(kind) ? kind : 'TEXTURE', block));
      made.catalog = made.catalog ? ensureCatalog(catalogs, made.catalog).id : '';
      list.push(made);
    }
    if (!ctx.library.save(list)) return no(ctx, 'FULL');
    ctx.library.saveCatalogs?.();
    ctx.activeAsset = list.at(-1).id;
    return undefined;
  }, { undo: false, poll: (ctx) => Boolean(ctx.library) });
  op('library_remove', 'Remove from My Library', '내 라이브러리에서 제거', 'delete', [hiddenList('assets')], (ctx, p) => {
    const gone = new Set(p.assets ?? [ctx.activeAsset]);
    const list = ctx.library.list();
    const left = list.filter((a) => !gone.has(a.id));
    if (left.length === list.length) return 'CANCELLED';
    return ctx.library.save(left) ? undefined : no(ctx, 'FULL');
  }, { undo: false, poll: (ctx) => Boolean(ctx.library) });

  // using them
  op('use', 'Use Asset', '애셋 사용', 'check', [
    asset, choice('import_method', 'Import Method', '가져오기 방법', 'APPEND_REUSE', ['APPEND', 'APPEND_REUSE']), bool('instance', 'Instance Collections', '컬렉션을 인스턴스로'),
    hiddenList('location'), given('object'), given('x', null, 'number'), given('y', null, 'number'), given('in_tree', false),
  ], (ctx, p) => {
    const { doc } = ctx;
    const a = chosen(ctx, p);
    if (!a) return no(ctx, 'NONE');
    const reuse = p.import_method !== 'APPEND';
    const language = ctx.korean?.() ? 'ko' : 'en';
    const call = (id, props) => { const o = getOp(id); return (!o.poll || o.poll(ctx)) && o.exec(ctx, { ...Object.fromEntries((o.props ?? []).map((x) => [x.name, x.def])), ...props }) !== 'CANCELLED'; };
    const s = p.in_tree ? spaceOf(ctx) : null;
    const taker = s && TREE_TAKES[s.kind]?.[a.kind];
    if (p.in_tree && !s && !['MATERIAL', 'WORLD', 'NODETREE'].includes(a.kind)) { ctx.problem = refusal(null); return 'CANCELLED'; }
    if (s && !taker) { ctx.problem = refusal(s.kind); return 'CANCELLED'; }
    // Before anything is brought: a material needs something to go on, a group a tree of its own kind.
    if (taker === 'object.drop_named_material' && !Array.isArray(activeObject(doc)?.materials)) return no(ctx, 'TARGET');
    if (taker === 'node.add_group' && groupKind((a.block ?? a.pack.blocks.NODETREE.find((g) => g.id === a.pack.picked[0][1])).graph?.kind ?? 'SHADER') !== groupKind(s.kind)) { ctx.problem = { code: 'TREE', en: 'This group is for another kind of node tree', ko: '다른 종류의 노드 트리에 쓰는 그룹입니다' }; return 'CANCELLED'; }
    if (taker && taker !== 'asset.use') {
      // An object of the library comes into the scene, where it was made; a collection is brought only to be used by the node.
      const made = a.block ?? bringAsset(doc, a, { reuse, language });
      if (a.kind === 'COLLECTION' && !a.block) made.exclude = true;
      if (a.kind === 'NODETREE' && !groupsFor(s).some((g) => g.id === made.id)) return 'CANCELLED';
      return call(taker, { name: made.id, x: p.x, y: p.y }) ? undefined : 'CANCELLED';
    }
    if (a.kind === 'NODETREE') {
      const group = bringAsset(doc, a, { reuse, language });
      const into = p.object ? getObject(doc, p.object) : activeObject(doc);
      // What gives geometry can be a modifier; any other group waits in the file for a node editor.
      if (group.graph?.kind === 'GEOMETRY' && (p.object || doc.mode === 'OBJECT') && Array.isArray(into?.modifiers)) call('object.drop_geometry_nodes', { group: group.id, object: into.id });
      return a.block && !into ? 'CANCELLED' : undefined;
    }
    const made = applyAsset(doc, a, language, { reuse, instance: p.instance, location: p.location ?? doc.cursor, target: p.object || null });
    return made ? undefined : no(ctx, { MATERIAL: 'TARGET', POSE: 'RIG', ACTION: 'ACTION' }[a.kind] ?? 'NONE');
  });
  op('assign_action', 'Assign Action', '액션 지정', 'keyframe', [asset], (ctx, p) => {
    const a = chosen(ctx, p);
    const obj = activeObject(ctx.doc);
    if (a?.kind === 'POSE') { if (obj?.type !== 'ARMATURE') return no(ctx, 'RIG'); playAsAction(ctx.doc, obj, a); return undefined; }
    if (a?.kind !== 'ACTION') return no(ctx, 'NONE');
    return applyAsset(ctx.doc, a, 'en', { reuse: true }) ? undefined : no(ctx, 'ACTION');
  }, { poll: (ctx) => Boolean(activeObject(ctx.doc)) && ['ACTION', 'POSE'].includes(chosen(ctx, {})?.kind ?? 'ACTION') });
}
