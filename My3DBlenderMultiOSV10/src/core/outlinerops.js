// Operators of the Outliner. They work on the rows picked there (ctx.outliner, see outlinertree.js), and on those named by `keys` when scripts or
// drag and drop say which.
import { getPath } from './anim.js';
import { actionById, assignSlot, unlinkTarget } from './animlink.js';
import { ID_KINDS, copyBlock, deleteBlock, findBlock, packBlocks, purge, remapBlock, renameBlock, unpackBlocks } from './datablocks.js';
import { CONSTRAINTS, addObject, getObject, isVisible, removeObject, setFrame, uniqueName, worldMatrix } from './doc.js';
import { addToSet, newSet, ownSet } from './keying.js';
import { driverHome } from './keyingops.js';
import { rearranged } from './modops.js';
import { copyObjects, dropParent, hangsOn, setParent, setWorld } from './objectops.js';
import { renameBones, selectBone, syncJoints } from './bonekit.js';
import { bool, choice, freeName, given } from './opprops.js';
import { newOutliner, outlinerRows, rowSelected } from './outlinertree.js';
import { isolateCollection, newCollection } from './sceneops.js';
import { removeScene, switchScene } from './scenes.js';

import { COLOR_TAGS, childCollections, collectionTree, dropCollection, findCollection, isSelectable, linkCollection, linkObject, objectCollections, objectsIn, parentIds, placeObject, rootCollection, setLayerFlag, unlinkCollection, unlinkObject } from './viewlayers.js';

export const outlinerOf = (ctx) => (ctx.outliner ??= newOutliner());
const everythingOpen = new Proxy({}, { get: () => true });
/** Open rows for every way to the rows of these keys. */
const waysTo = (keys) => Object.fromEntries([...keys].flatMap((key) => { const parts = key.split('.'); return parts.slice(1).map((_, i) => [parts.slice(0, i + 1).join('.'), true]); }));
/** The rows an operator means: those of `keys`, or the picked ones. */
export function rowsFor(ctx, keys = null) {
  const state = outlinerOf(ctx);
  const rows = outlinerRows(ctx.doc, state);
  if (!keys) return rows.filter((r) => rowSelected(ctx.doc, state, r));
  const wanted = new Set([keys].flat());
  const found = rows.filter((r) => wanted.has(r.key));
  if (found.length === wanted.size) return found;
  if (state.mode === 'DATA_API') return outlinerRows(ctx.doc, { ...state, search: '', open: waysTo(wanted) }).filter((r) => wanted.has(r.key));
  // What is folded away can be meant as well.
  return outlinerRows(ctx.doc, { ...state, search: '', open: everythingOpen }).filter((r) => wanted.has(r.key));
}
const once = (list) => [...new Set(list)];
const count = (n) => (n ? undefined : 'CANCELLED');

/** Picks one row (and, for what the document has a selection of, that too). */
function pick(ctx, row, on) {
  const { doc } = ctx;
  const state = outlinerOf(ctx);
  const sync = state.filter.syncSelect !== false;
  if (on) state.selected.add(row.key); else state.selected.delete(row.key);
  if (!sync) return;
  if (row.kind === 'object' && doc.mode === 'OBJECT') {
    const has = doc.selected.includes(row.id);
    if (on && !has && isSelectable(doc, row.item)) doc.selected = [...doc.selected, row.id];
    if (!on && has) doc.selected = doc.selected.filter((id) => id !== row.id);
  }
  if (row.kind === 'bone') { const mode = doc.mode === 'EDIT' && row.object.id === doc.activeId ? 'EDIT' : 'POSE'; selectBone(row.object.data.bones[row.index], on, mode); if (mode === 'EDIT') syncJoints(row.object.data); if (on) row.object.data.active = row.index; }
  if (row.kind === 'strip') row.item.sel = on;
}
/** What a click on a row makes active, besides picking it. */
function activate(ctx, row) {
  const { doc } = ctx;
  const own = (o) => { if (doc.mode === 'OBJECT' && getObject(doc, o.id)) doc.activeId = o.id; };
  const blocks = {
    WORLD: () => { if (doc.worlds?.includes(row.item)) doc.world = row.item; }, OBJECT: () => own(row.item), SCENE: () => switchScene(doc, row.id), COLLECTION: () => { if (findCollection(doc, row.id)) doc.activeCollection = row.id; },
    MOVIECLIP: () => { doc.activeClip = row.id; }, MASK: () => { doc.activeMask = row.id; },
  };
  const run = {
    object: () => own(row.item), collection: () => { doc.activeCollection = row.id; }, scene: () => switchScene(doc, row.id), layer: () => { if (row.scene !== doc.activeScene) switchScene(doc, row.scene); doc.activeViewLayer = row.id; },
    data: () => own(row.object), modifier: () => { own(row.object); row.object.activeModifier = row.item.name; }, constraint: () => { own(row.object); row.object.activeConstraint = row.item.name; },
    vgroup: () => { own(row.object); row.object.data.activeGroup = row.index; }, shapekey: () => { own(row.object); row.object.data.activeKey = row.index; }, particles: () => own(row.object),
    bone: () => { own(row.object); row.object.data.active = row.index; }, strip: () => { doc.sequence.active = row.id; },
    id: () => { if (row.object) { own(row.object); ctx.activeSlot = row.slot; } else blocks[row.idKind]?.(); },
  };
  run[row.kind]?.();
}
const clearPicked = (ctx, rows) => { for (const r of rows) if (rowSelected(ctx.doc, outlinerOf(ctx), r)) pick(ctx, r, false); outlinerOf(ctx).selected.clear(); };

/** Picks rows by their keys: instead of what is picked, as well, or no longer. */
export function selectRows(ctx, rows, keys, mode = 'SET') {
  const wanted = new Set(keys);
  if (mode === 'SET') clearPicked(ctx, rows);
  for (const r of rows) if (wanted.has(r.key)) pick(ctx, r, mode !== 'SUB');
  // The active object is one of those picked.
  const { doc } = ctx;
  if (doc.mode === 'OBJECT' && doc.selected.length && !doc.selected.includes(doc.activeId)) doc.activeId = doc.selected.at(-1);
}
/** Opens or folds a row; with `deep`, everything in it too. */
function fold(ctx, row, open, deep) {
  const state = outlinerOf(ctx);
  state.open[row.key] = open;
  if (!deep) return;
  // The data view is the whole file: only the part meant is looked through there.
  const rows = outlinerRows(ctx.doc, { ...state, open: state.mode === 'DATA_API' ? new Proxy(state.open, { get: (own, k) => k === row.key || String(k).startsWith(`${row.key}.`) || own[k] }) : everythingOpen });
  const at = rows.findIndex((r) => r.key === row.key);
  for (let i = at + 1; i < rows.length && rows[i].depth > rows[at].depth; i++) if (rows[i].twist !== null && !(open && rows[i].long)) state.open[rows[i].key] = open;
}

function registerView(register) {
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `outliner.${id}`, en, ko, icon: 'ed-outliner', undo: false, props, exec, ...more });
  const key = given('key');
  op('item_activate', 'Select', '선택', [key, bool('extend', 'Extend', '추가'), bool('extend_range', 'Extend Range', '범위 추가'), bool('deselect_all', 'Deselect On Nothing', '빈 곳이면 해제'), bool('recurse', 'Recurse', '안에 있는 것까지')], (ctx, p) => {
    const state = outlinerOf(ctx);
    const rows = outlinerRows(ctx.doc, state);
    const row = rows.find((r) => r.key === p.key);
    if (!row) { if (!p.deselect_all) return 'CANCELLED'; clearPicked(ctx, rows); return undefined; }
    const at = rows.findIndex((r) => r.key === p.key);
    const from = rows.findIndex((r) => r.key === state.active);
    if (p.extend_range && from >= 0) {
      selectRows(ctx, rows, rows.slice(Math.min(at, from), Math.max(at, from) + 1).map((r) => r.key), p.extend ? 'ADD' : 'SET');
      return undefined;
    }
    const on = !(p.extend && rowSelected(ctx.doc, state, row));
    if (!p.extend) clearPicked(ctx, rows);
    pick(ctx, row, on);
    if (p.recurse) {
      if (row.kind === 'collection') for (const o of objectsIn(ctx.doc, row.id, true)) { if (isVisible(ctx.doc, o) && isSelectable(ctx.doc, o) && !ctx.doc.selected.includes(o.id)) ctx.doc.selected.push(o.id); }
      else for (let i = at + 1; i < rows.length && rows[i].depth > row.depth; i++) pick(ctx, rows[i], on);
    }
    if (on) { state.active = row.key; activate(ctx, row); }
    return undefined;
  }, { icon: 'select' });
  op('select_all', 'Toggle Selected', '모두 선택 전환', [choice('action', 'Action', '동작', 'TOGGLE', ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT'])], (ctx, p) => {
    const state = outlinerOf(ctx);
    const rows = outlinerRows(ctx.doc, state);
    const was = rows.map((r) => rowSelected(ctx.doc, state, r));
    const all = p.action === 'SELECT' || (p.action === 'TOGGLE' && !was.some(Boolean));
    rows.forEach((r, i) => pick(ctx, r, p.action === 'INVERT' ? !was[i] : all));
  }, { icon: 'select', key: 'A' });
  op('select_walk', 'Walk Select', '한 줄씩 선택', [choice('direction', 'Direction', '방향', 'UP', ['UP', 'DOWN', 'LEFT', 'RIGHT']), bool('extend', 'Extend', '추가'), bool('toggle_all', 'Toggle All', '안까지 모두')], (ctx, p) => {
    const state = outlinerOf(ctx);
    const rows = outlinerRows(ctx.doc, state);
    if (!rows.length) return 'CANCELLED';
    let at = rows.findIndex((r) => r.key === state.active);
    if (at < 0) at = rows.findIndex((r) => rowSelected(ctx.doc, state, r));
    const row = rows[at];
    let to = at < 0 ? 0 : at + { UP: -1, DOWN: 1, LEFT: 0, RIGHT: 0 }[p.direction];
    if (row && (p.direction === 'LEFT' || p.direction === 'RIGHT')) {
      const open = p.direction === 'RIGHT';
      if (row.twist !== null && row.twist !== open) { fold(ctx, row, open, p.toggle_all); return undefined; }
      // A row that is as far as it goes hands on: left to the one it is in, right to the first inside.
      if (open) to = at + (row.twist ? 1 : 0);
      else { while (to > 0 && rows[to].depth >= row.depth) to--; if (rows[to].depth >= row.depth) to = at; }
    }
    const next = rows[Math.max(0, Math.min(rows.length - 1, to))];
    if (next.key === row?.key) return 'CANCELLED';
    if (p.extend && row) { if (rowSelected(ctx.doc, state, next)) pick(ctx, row, false); else pick(ctx, next, true); } else { clearPicked(ctx, rows); pick(ctx, next, true); }
    state.active = next.key;
    activate(ctx, next);
    return undefined;
  }, { icon: 'select' });
  op('item_openclose', 'Open/Close', '펴기·접기', [key, bool('all', 'All', '안까지 모두')], (ctx, p) => {
    const row = outlinerRows(ctx.doc, outlinerOf(ctx)).find((r) => r.key === p.key);
    if (!row || row.twist === null) return 'CANCELLED';
    fold(ctx, row, !row.twist, p.all);
    return undefined;
  });
  op('expanded_toggle', 'Expand/Collapse All', '모두 펴기·접기', [], (ctx) => {
    const rows = outlinerRows(ctx.doc, outlinerOf(ctx)).filter((r) => r.twist !== null && !r.root && !r.long);
    const open = !rows.some((r) => r.twist);
    for (const r of rows) fold(ctx, r, open, true);
    return count(rows.length);
  }, { key: 'Shift+A' });
  op('show_one_level', 'Show/Hide One Level', '한 단계 펴기·접기', [bool('open', 'Open', '펴기', true)], (ctx, p) => {
    const state = outlinerOf(ctx);
    const folding = outlinerRows(ctx.doc, state).filter((r) => r.twist !== null && !r.root && !r.long && r.twist !== p.open);
    if (!folding.length) return 'CANCELLED';
    const level = p.open ? Math.min(...folding.map((r) => r.depth)) : Math.max(...folding.map((r) => r.depth));
    for (const r of folding) if (r.depth === level) state.open[r.key] = p.open;
    return undefined;
  });
  op('show_hierarchy', 'Show Hierarchy', '오브젝트 계층 보기', [], (ctx) => {
    // Rows as they come: every collection open, and of the objects only what hangs on what.
    outlinerOf(ctx).open = {};
  }, { key: 'Home' });
  op('show_active', 'Show Active', '활성 오브젝트 보기', [], (ctx) => {
    const state = outlinerOf(ctx);
    const o = getObject(ctx.doc, ctx.doc.activeId);
    if (!o) return 'CANCELLED';
    // Everything round it opens.
    const around = new Set();
    for (let list = objectCollections(o); list.length; list = list.flatMap((id) => parentIds(findCollection(ctx.doc, id) ?? { parent: null })).filter((id) => id && !around.has(id))) for (const id of list) around.add(id);
    for (let p = getObject(ctx.doc, o.parent); p && !around.has(p.id); p = getObject(ctx.doc, p.parent)) around.add(p.id);
    for (const [k, open] of Object.entries(state.open)) if (!open && around.has(k.replace(/^\w+:/, '').replace(/@.*$/, ''))) delete state.open[k];
    const row = outlinerRows(ctx.doc, state).find((r) => r.kind === 'object' && r.id === o.id);
    if (!row) return 'CANCELLED';
    state.active = row.key;
    ctx.showOutlinerRow?.(row.key);
    return undefined;
  }, { key: 'NumpadDecimal' });
  op('clear_filter', 'Clear Filter', '필터 지우기', [], (ctx) => { const s = outlinerOf(ctx); if (!s.search) return 'CANCELLED'; s.search = ''; return undefined; }, { icon: 'close' });
}

// ─────────────── collections

/** Copies a collection with what is in it: objects once, however many of its collections they are in. */
function copyTree(doc, col, linked) {
  const made = new Map();
  const copy = (c, parent) => {
    if (made.has(c.id)) { linkCollection(doc, made.get(c.id), parent); return made.get(c.id); }
    const kids = childCollections(doc, c.id);
    const x = newCollection(doc, c.name, parent);
    for (const key of ['hideViewport', 'hideRender', 'colorTag', 'hideSelect']) if (c[key]) x[key] = c[key];
    made.set(c.id, x);
    for (const k of kids) copy(k, x.id);
    return x;
  };
  const objects = objectsIn(doc, col.id, true);
  const top = copy(col, col.parent);
  const copies = copyObjects(doc, objects, linked);
  copies.forEach((o, i) => placeObject(o, objectCollections(objects[i]).filter((id) => made.has(id)).map((id) => made.get(id).id)));
  return top;
}

function registerCollections(register) {
  const op = (id, en, ko, exec, more = {}, props = []) => register({ id: `outliner.${id}`, en, ko, icon: 'collection', props: [...props, given('keys', null, 'any')], exec, ...more });
  const picked = (ctx, p) => once(rowsFor(ctx, p.keys).filter((r) => r.kind === 'collection').map((r) => r.item));
  /** Those picked, or the active one when none is. */
  const meant = (ctx, p) => { const list = picked(ctx, p); return list.length ? list : [findCollection(ctx.doc, ctx.doc.activeCollection)].filter(Boolean); };
  const inner = (ctx, p) => meant(ctx, p).filter((c) => c !== rootCollection(ctx.doc));
  const each = (id, en, ko, fn, more = {}) => op(id, en, ko, (ctx, p) => { const list = inner(ctx, p); for (const c of list) fn(ctx.doc, c); return count(list.length); }, more);
  op('collection_new', 'New Collection', '새 컬렉션', (ctx, p) => {
    const into = p.nested ? findCollection(ctx.doc, picked(ctx, p)[0]?.id ?? ctx.doc.activeCollection) : null;
    ctx.doc.activeCollection = newCollection(ctx.doc, 'Collection', (into ?? rootCollection(ctx.doc)).id).id;
  }, { icon: 'new', key: 'C' }, [bool('nested', 'Nested', '안쪽에', true)]);
  op('collection_color_tag_set', 'Set Color Tag', '색 표시 지정', (ctx, p) => { const list = inner(ctx, p); for (const c of list) if (p.color === 'NONE') delete c.colorTag; else c.colorTag = p.color; return count(list.length); }, { icon: 'palette' }, [choice('color', 'Color Tag', '색 표시', 'NONE', COLOR_TAGS)]);
  const flag = (name, value) => (doc, c) => setLayerFlag(doc, c.id, name, value);
  each('collection_disable', 'Disable Collection', '컬렉션 끄기', (doc, c) => { c.hideViewport = true; });
  each('collection_enable', 'Enable Collection', '컬렉션 켜기', (doc, c) => { delete c.hideViewport; c.hide = false; });
  each('collection_disable_render', 'Disable Collection in Render', '렌더에서 컬렉션 끄기', (doc, c) => { c.hideRender = true; }, { icon: 'camera-render' });
  each('collection_enable_render', 'Enable Collection in Render', '렌더에서 컬렉션 켜기', (doc, c) => { delete c.hideRender; }, { icon: 'camera-render' });
  each('collection_exclude_set', 'Disable from View Layer', '뷰 레이어에서 빼기', flag('exclude', true), { icon: 'view-layer', key: 'E' });
  each('collection_exclude_clear', 'Enable in View Layer', '뷰 레이어에 넣기', flag('exclude', false), { icon: 'view-layer', key: 'Alt+E' });
  each('collection_holdout_set', 'Set Holdout', '홀드아웃 지정', flag('holdout', true));
  each('collection_holdout_clear', 'Clear Holdout', '홀드아웃 해제', flag('holdout', false));
  each('collection_indirect_only_set', 'Set Indirect Only', '간접광에만 보이기', flag('indirectOnly', true));
  each('collection_indirect_only_clear', 'Clear Indirect Only', '간접광에만 보이기 해제', flag('indirectOnly', false));
  each('collection_hide', 'Hide Collection', '컬렉션 숨기기', flag('hide', true), { icon: 'eye-off' });
  const show = (doc, id) => { setLayerFlag(doc, id, 'hide', false, { deep: false }); const c = findCollection(doc, id); if (c) c.hide = false; };
  each('collection_show', 'Show Collection', '컬렉션 보이기', (doc, c) => show(doc, c.id), { icon: 'eye' });
  each('collection_hide_inside', 'Hide Inside Collection', '컬렉션 안까지 숨기기', (doc, c) => { for (const id of collectionTree(doc, c.id)) setLayerFlag(doc, id, 'hide', true, { deep: false }); }, { icon: 'eye-off' });
  each('collection_show_inside', 'Show Inside Collection', '컬렉션 안까지 보이기', (doc, c) => { for (const id of collectionTree(doc, c.id)) show(doc, id); }, { icon: 'eye' });
  op('collection_isolate', 'Isolate Collection', '컬렉션만 보이기', (ctx, p) => {
    const list = inner(ctx, p);
    list.forEach((c, i) => isolateCollection(ctx.doc, c.id, { extend: p.extend || i > 0 }));
    return count(list.length);
  }, {}, [bool('extend', 'Extend', '더하기')]);
  op('collection_objects_select', 'Select Objects', '오브젝트 선택', (ctx, p) => {
    const found = once(meant(ctx, p).flatMap((c) => objectsIn(ctx.doc, c.id, true))).filter((o) => isVisible(ctx.doc, o) && isSelectable(ctx.doc, o));
    ctx.doc.selected = once([...ctx.doc.selected, ...found.map((o) => o.id)]);
    if (found.length && !ctx.doc.selected.includes(ctx.doc.activeId)) ctx.doc.activeId = found[0].id;
    return count(found.length);
  }, { icon: 'select', undo: false });
  op('collection_objects_deselect', 'Deselect Objects', '오브젝트 선택 해제', (ctx, p) => { const gone = new Set(meant(ctx, p).flatMap((c) => objectsIn(ctx.doc, c.id, true)).map((o) => o.id)); ctx.doc.selected = ctx.doc.selected.filter((id) => !gone.has(id)); }, { icon: 'select', undo: false });
  op('collection_instance', 'Instance Collection', '컬렉션 인스턴스', (ctx, p) => {
    const into = rootCollection(ctx.doc).id;
    const made = inner(ctx, p).map((c) => addObject(ctx.doc, { type: 'EMPTY', name: c.name, collection: into, data: { display: 'PLAIN_AXES', size: 1, instanceCollection: c.id } }));
    if (made.length) { ctx.doc.selected = made.map((o) => o.id); ctx.doc.activeId = made.at(-1).id; }
    return count(made.length);
  }, { icon: 'empty' });
  op('collection_link', 'Link Collection', '컬렉션 연결', (ctx, p) => {
    const into = findCollection(ctx.doc, p.into) ?? rootCollection(ctx.doc);
    return count(picked(ctx, p).filter((c) => linkCollection(ctx.doc, c, into.id)).length);
  }, { icon: 'link' }, [given('into')]);
  for (const [id, en, ko, linked] of [['collection_duplicate', 'Duplicate Collection', '컬렉션 복제', false], ['collection_duplicate_linked', 'Duplicate Linked Collection', '데이터를 공유해 컬렉션 복제', true]]) {
    op(id, en, ko, (ctx, p) => { const list = inner(ctx, p); for (const c of list) ctx.doc.activeCollection = copyTree(ctx.doc, c, linked).id; return count(list.length); }, { icon: 'duplicate' });
  }
  const dropAll = (ctx, list, deep) => {
    let n = 0;
    for (const c of list) {
      const left = findCollection(ctx.doc, c.id) && dropCollection(ctx.doc, c.id, { deep });
      if (!left) continue;
      n++;
      for (const o of left) removeObject(ctx.doc, o.id);
    }
    outlinerOf(ctx).selected.clear();
    return n;
  };
  op('collection_hierarchy_delete', 'Delete Hierarchy', '안에 있는 것까지 삭제', (ctx, p) => count(dropAll(ctx, inner(ctx, p), true)), { icon: 'delete' });
  op('delete', 'Delete', '삭제', (ctx, p) => {
    const rows = rowsFor(ctx, p.keys);
    const objects = once(rows.filter((r) => r.kind === 'object').flatMap((r) => (p.hierarchy ? [r.item, ...ctx.doc.objects.filter((o) => hangsOn(ctx.doc, o, r.item))] : [r.item])));
    const n = dropAll(ctx, once(rows.filter((r) => r.kind === 'collection' && !r.root).map((r) => r.item)), p.hierarchy);
    for (const o of objects) removeObject(ctx.doc, o.id);
    return count(n + objects.length);
  }, { icon: 'delete', key: 'X' }, [bool('hierarchy', 'Hierarchy', '안에 있는 것까지')]);
  op('hide', 'Hide', '숨기기', (ctx, p) => {
    const rows = rowsFor(ctx, p.keys).filter((r) => r.kind === 'object' || (r.kind === 'collection' && !r.root));
    for (const r of rows) if (r.kind === 'object') r.item.hide = true; else setLayerFlag(ctx.doc, r.id, 'hide', true);
    ctx.doc.selected = ctx.doc.selected.filter((id) => isVisible(ctx.doc, getObject(ctx.doc, id)));
    return count(rows.length);
  }, { icon: 'eye-off', key: 'H' });
  op('unhide_all', 'Unhide All', '모두 보이기', (ctx) => { for (const o of ctx.doc.objects) o.hide = false; for (const c of ctx.doc.collections) show(ctx.doc, c.id); }, { icon: 'eye', key: 'Alt+H' });
}

// ─────────────── drag and drop

function registerDrops(register) {
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `outliner.${id}`, en, ko, icon: 'drag', props: [given('keys', null, 'any'), ...props], exec, ...more });
  const objects = (ctx, p) => once(rowsFor(ctx, p.keys).filter((r) => r.kind === 'object').map((r) => r.item));
  op('parent_drop', 'Drop to Set Parent', '떨어뜨려 부모 지정', [given('parent'), bool('keep_transform', 'Keep Transform', '트랜스폼 유지')], (ctx, p) => {
    const parent = getObject(ctx.doc, p.parent);
    return parent ? count(setParent(ctx.doc, parent, objects(ctx, p), { keep: p.keep_transform })) : 'CANCELLED';
  }, { icon: 'parent' });
  op('parent_clear', 'Drop to Clear Parent', '떨어뜨려 부모 해제', [bool('keep_transform', 'Keep Transform', '트랜스폼 유지')], (ctx, p) => {
    const list = objects(ctx, p).filter((o) => o.parent);
    for (const o of list) { const at = p.keep_transform ? worldMatrix(ctx.doc, o).clone() : null; dropParent(o); if (at) setWorld(ctx.doc, o, at); }
    return count(list.length);
  }, { icon: 'parent' });
  op('collection_drop', 'Move to Collection', '컬렉션으로 옮기기', [given('collection'), bool('link', 'Link', '연결로'), given('from'), { ...choice('place', 'Place', '자리', 'INTO', ['INTO', 'BEFORE', 'AFTER']), hidden: true }], (ctx, p) => {
    const { doc } = ctx;
    const to = findCollection(doc, p.collection);
    if (!to) return 'CANCELLED';
    const into = p.place === 'INTO' ? to : findCollection(doc, to.parent) ?? rootCollection(doc);
    let n = 0;
    const move = (o, from) => {
      const had = objectCollections(o).filter((id) => id !== null);
      const left = p.link ? had : had.filter((id) => id !== from);
      const next = once([...left, into.id]);
      if (next.length === had.length && next.every((id) => had.includes(id))) return;
      placeObject(o, next);
      n++;
    };
    for (const row of rowsFor(ctx, p.keys)) {
      const from = p.from || row.place || row.parent;
      if (row.kind === 'object') {
        // Children go along where their parent does.
        for (const o of [row.item, ...doc.objects.filter((x) => hangsOn(doc, x, row.item) && objectCollections(x).includes(from))]) move(o, from);
      } else if (row.kind === 'collection' && !row.root && row.item !== to) {
        if (!parentIds(row.item).includes(into.id)) { if (linkCollection(doc, row.item, into.id, p.link ? undefined : from ?? undefined)) n++; else continue; }
        if (p.place !== 'INTO') {
          const list = doc.collections.filter((c) => c !== row.item);
          list.splice(list.indexOf(to) + Number(p.place === 'AFTER'), 0, row.item);
          if (list.some((c, i) => c !== doc.collections[i])) { doc.collections = list; n++; }
        }
      }
    }
    return count(n);
  }, { icon: 'collection' });
  op('scene_drop', 'Drop Object to Scene', '씬에 떨어뜨리기', [given('scene')], (ctx, p) => {
    const scene = ctx.doc.scenes?.find((s) => s.id === p.scene && s.state);
    if (!scene) return 'CANCELLED';
    const list = objects(ctx, p).filter((o) => !scene.state.objects.includes(o));
    const held = new Set(scene.state.collections.map((c) => c.id));
    for (const o of list) { scene.state.objects.push(o); if (!objectCollections(o).some((id) => held.has(id))) linkObject(o, scene.state.collections[0].id); }
    return count(list.length);
  }, { icon: 'scene' });
  op('material_drop', 'Drop Material on Object', '머티리얼을 오브젝트에 떨어뜨리기', [given('object'), given('material')], (ctx, p) => {
    const o = getObject(ctx.doc, p.object);
    const id = p.material || rowsFor(ctx, p.keys).find((r) => r.idKind === 'MATERIAL')?.id;
    if (!o || !ctx.doc.materials.some((m) => m.id === id)) return 'CANCELLED';
    const slot = o.id === ctx.doc.activeId ? Math.max(0, Math.min(ctx.activeSlot ?? 0, o.materials.length - 1)) : 0;
    o.materials = o.materials.length ? o.materials.map((x, i) => (i === slot ? id : x)) : [id];
    return undefined;
  }, { icon: 'material' });
  op('datastack_drop', 'Data Stack Drop', '모디파이어·컨스트레인트 떨어뜨리기', [given('object'), given('index', -1)], (ctx, p) => {
    const to = getObject(ctx.doc, p.object);
    let n = 0;
    for (const r of rowsFor(ctx, p.keys)) {
      const key = { modifier: 'modifiers', constraint: 'constraints' }[r.kind];
      if (!key || !to) continue;
      if (r.object === to) {
        const at = p.index < 0 ? to[key].length - 1 : Math.min(p.index, to[key].length - 1);
        if (at === r.index) continue;
        rearranged(to, key, () => { const [x] = to[key].splice(r.index, 1); to[key].splice(at, 0, x); });
      } else {
        if (key === 'modifiers' && to.type !== r.object.type && !['MESH', 'CURVE', 'SURFACE', 'TEXT'].includes(to.type)) continue;
        const copy = { ...structuredClone(r.item), name: freeName(to[key].map((x) => x.name), r.item.name ?? CONSTRAINTS[r.item.type]?.en ?? r.item.type) };
        delete copy.bound;
        rearranged(to, key, () => to[key].splice(p.index < 0 ? to[key].length : p.index, 0, copy));
      }
      n++;
    }
    return count(n);
  }, { icon: 'modifier' });
}

// ─────────────── what is inside objects, and data-blocks

function registerBlocks(register, getOp) {
  const keys = given('keys', null, 'any');
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `outliner.${id}`, en, ko, icon: 'data', props: [...props, keys], exec, ...more });
  const of = (ctx, p, ...kinds) => rowsFor(ctx, p.keys).filter((r) => kinds.includes(r.kind));
  const blocks = (ctx, p) => {
    const out = new Map();
    for (const r of rowsFor(ctx, p.keys)) {
      if (r.idKind && r.item) out.set(r.item, [r.idKind, r.item]);
      else if (r.kind === 'object') out.set(r.item, ['OBJECT', r.item]);
      else if (r.kind === 'collection' && !r.root) out.set(r.item, ['COLLECTION', r.item]);
      else if (r.kind === 'scene') out.set(r.item, ['SCENE', r.item]);
      else if (r.kind === 'action') { const a = actionById(ctx.doc, r.owner.anim?.action); if (a) out.set(a, ['ACTION', a]); }
    }
    return [...out.values()];
  };

  op('modifier_operation', 'Modifier Operation', '모디파이어 작업', [choice('type', 'Operation', '작업', 'APPLY', ['APPLY', 'DELETE', 'TOGVIS', 'TOGREN'])], (ctx, p) => {
    let n = 0;
    for (const { object, item } of of(ctx, p, 'modifier')) {
      const at = object.modifiers.indexOf(item);
      if (p.type === 'TOGVIS') item.show = item.show === false;
      else if (p.type === 'TOGREN') item.showRender = item.showRender === false;
      else if (p.type === 'DELETE') rearranged(object, 'modifiers', () => object.modifiers.splice(at, 1));
      else {
        const { activeId } = ctx.doc;
        ctx.doc.activeId = object.id;
        const apply = getOp('object.modifier_apply');
        const done = apply.poll(ctx) && apply.exec(ctx, { index: at }) !== 'CANCELLED';
        ctx.doc.activeId = activeId;
        if (!done) continue;
      }
      n++;
    }
    return count(n);
  }, { icon: 'modifier' });
  op('constraint_operation', 'Constraint Operation', '컨스트레인트 작업', [choice('type', 'Operation', '작업', 'ENABLE', ['ENABLE', 'DISABLE', 'DELETE'])], (ctx, p) => {
    const rows = of(ctx, p, 'constraint');
    for (const { object, item } of rows) if (p.type === 'DELETE') rearranged(object, 'constraints', () => object.constraints.splice(object.constraints.indexOf(item), 1)); else item.enabled = p.type === 'ENABLE';
    return count(rows.length);
  }, { icon: 'constraint' });
  op('data_operation', 'Data Operation', '데이터 작업', [choice('type', 'Operation', '작업', 'SELECT', ['SELECT', 'DESELECT', 'HIDE', 'UNHIDE'])], (ctx, p) => {
    const rows = of(ctx, p, 'bone', 'strip');
    for (const r of rows) {
      const x = r.kind === 'bone' ? r.object.data.bones[r.index] : r.item;
      if (r.kind === 'bone') {
        const mode = ctx.doc.mode === 'EDIT' && r.object.id === ctx.doc.activeId ? 'EDIT' : 'POSE';
        if (p.type === 'SELECT' || p.type === 'DESELECT') selectBone(x, p.type === 'SELECT', mode); else x[mode === 'EDIT' ? 'hideEdit' : 'hide'] = p.type === 'HIDE';
        if (mode === 'EDIT') syncJoints(r.object.data);
      } else if (p.type === 'SELECT' || p.type === 'DESELECT') x.sel = p.type === 'SELECT'; else x.mute = p.type === 'HIDE';
    }
    return count(rows.length);
  });
  op('object_operation', 'Object Operation', '오브젝트 작업', [choice('type', 'Operation', '작업', 'SELECT', ['SELECT', 'DESELECT', 'SELECT_HIERARCHY', 'REMAP', 'RENAME']), given('name')], (ctx, p) => {
    const { doc } = ctx;
    const list = once(of(ctx, p, 'object').map((r) => r.item));
    if (!list.length) return 'CANCELLED';
    if (p.type === 'RENAME') { if (!p.name) return 'CANCELLED'; list[0].name = ''; list[0].name = uniqueName(doc, p.name); return undefined; }
    if (p.type === 'REMAP') { const to = getObject(doc, p.name) ?? doc.objects.find((o) => o.name === p.name); return to ? count(list.reduce((n, o) => n + remapBlock(doc, 'OBJECT', o, to), 0)) : 'CANCELLED'; }
    const all = p.type === 'SELECT_HIERARCHY' ? once(list.flatMap((o) => [o, ...doc.objects.filter((x) => hangsOn(doc, x, o))])) : list;
    const ids = new Set(all.map((o) => o.id));
    doc.selected = p.type === 'DESELECT' ? doc.selected.filter((id) => !ids.has(id)) : once([...doc.selected, ...all.filter((o) => isVisible(doc, o) && isSelectable(doc, o)).map((o) => o.id)]);
    if (p.type !== 'DESELECT' && !doc.selected.includes(doc.activeId)) doc.activeId = doc.selected[0] ?? doc.activeId;
    return undefined;
  }, { icon: 'object' });
  op('scene_operation', 'Scene Operation', '씬 작업', [choice('type', 'Operation', '작업', 'DELETE', ['DELETE'])], (ctx, p) => count(of(ctx, p, 'scene').filter((r) => removeScene(ctx.doc, r.id)).length), { icon: 'scene' });

  const owners = (ctx, p) => once(rowsFor(ctx, p.keys).map((r) => r.owner ?? (r.kind === 'object' ? r.item : r.kind === 'data' ? r.object.data : r.idKind === 'MATERIAL' || r.idKind === 'WORLD' ? r.item : null)).filter((x) => x && typeof x === 'object'));
  const giveAction = (ctx, p, id) => {
    const action = actionById(ctx.doc, id) ?? ctx.doc.actions?.find((x) => x.name === id);
    if (!action) return 'CANCELLED';
    const list = owners(ctx, p);
    for (const t of list) assignSlot(ctx.doc, t, action, action.slots?.[0]?.handle ?? null);
    setFrame(ctx.doc, ctx.doc.frame);
    return count(list.length);
  };
  op('animdata_operation', 'Animation Data Operation', '애니메이션 데이터 작업', [choice('type', 'Animation Operation', '작업', 'CLEAR_ANIMDATA', ['CLEAR_ANIMDATA', 'SET_ACT', 'CLEAR_ACT', 'REFRESH_DRIVERS', 'CLEAR_DRIVERS']), given('action')], (ctx, p) => {
    if (p.type === 'SET_ACT') return giveAction(ctx, p, p.action);
    let n = 0;
    for (const t of owners(ctx, p)) {
      // Drivers of an object's data are with the object.
      const holder = ctx.doc.objects.find((o) => o.data === t);
      const own = (d) => !holder || d.path?.startsWith('data.');
      const home = holder ?? t;
      const drivers = (home.drivers ?? []).filter(own);
      const dropDrivers = () => { if (drivers.length) home.drivers = home.drivers.filter((d) => !own(d)); return drivers.length; };
      if (p.type === 'CLEAR_DRIVERS') n += dropDrivers();
      else if (p.type === 'REFRESH_DRIVERS') { for (const d of drivers) delete d._error; n += drivers.length; } else if (p.type === 'CLEAR_ACT') {
        if (!Object.keys(t.anim?.fcurves ?? {}).length) continue;
        unlinkTarget(t);
        if (t.anim?.nla?.length) t.anim.fcurves = {}; else t.anim = null;
        n++;
      } else { if (t.anim) { t.anim = null; n++; } n += dropDrivers(); }
    }
    setFrame(ctx.doc, ctx.doc.frame);
    return count(n);
  }, { icon: 'ed-dopesheet' });
  op('action_set', 'Set Action', '액션 지정', [given('action')], (ctx, p) => giveAction(ctx, p, p.action || ctx.doc.actions?.[0]?.id), { icon: 'keyframe', poll: (ctx) => Boolean(ctx.doc.actions?.length) });

  /** Cuts what a row shows off what it is in. */
  const unlink = (doc, r) => {
    if (r.object && r.slot !== undefined) { r.object.materials = r.object.materials.map((id, i) => (i === r.slot ? null : id)); return true; }
    if (r.kind === 'action') { unlinkTarget(r.owner); r.owner.anim = r.owner.anim?.nla?.length ? { ...r.owner.anim, fcurves: {} } : null; return true; }
    if (r.kind === 'object') return unlinkObject(r.item, r.place);
    if (r.kind === 'collection' && !r.root) return unlinkCollection(r.item, r.parent) || dropCollection(doc, r.id) !== null;
    return false;
  };
  /** Gives a row a copy of its own of what others use too. */
  const single = (doc, r) => {
    if (r.object && r.slot !== undefined) { const { id } = copyBlock(doc, 'MATERIAL', r.item); r.object.materials = r.object.materials.map((x, i) => (i === r.slot ? id : x)); return true; }
    if (r.kind === 'data') { copyBlock(doc, r.idKind, r.object); return true; }
    if (r.idKind === 'WORLD' && doc.world === r.item) { doc.world = copyBlock(doc, 'WORLD', r.item); return true; }
    const action = r.kind === 'action' && actionById(doc, r.owner.anim?.action);
    if (!action) return false;
    assignSlot(doc, r.owner, copyBlock(doc, 'ACTION', action), r.owner.anim.slot ?? null);
    return true;
  };
  op('id_operation', 'Data-Block Operation', '데이터 블록 작업', [choice('type', 'Operation', '작업', 'UNLINK', ['UNLINK', 'SINGLE', 'DELETE', 'REMAP', 'COPY', 'PASTE', 'ADD_FAKE', 'CLEAR_FAKE', 'RENAME', 'SELECT_LINKED']), given('name')], (ctx, p) => {
    const { doc } = ctx;
    const other = { DELETE: 'id_delete', COPY: 'id_copy', PASTE: 'id_paste', RENAME: 'item_rename' }[p.type];
    if (other) { const o = getOp(`outliner.${other}`); return o.poll && !o.poll(ctx) ? 'CANCELLED' : o.exec(ctx, { keys: p.keys, name: p.name }); }
    const list = blocks(ctx, p);
    if (p.type === 'REMAP') {
      const to = list.length && ID_KINDS[list[0][0]].list(doc).find((x) => x.name === p.name || x.id === p.name);
      return to ? count(list.reduce((n, [kind, x]) => n + remapBlock(doc, kind, x, to), 0)) : 'CANCELLED';
    }
    if (p.type === 'ADD_FAKE' || p.type === 'CLEAR_FAKE') {
      const kept = list.filter(([kind]) => !['SCENE', 'COLLECTION', 'OBJECT'].includes(kind) && !ID_KINDS[kind].data);
      for (const [, x] of kept) if (p.type === 'ADD_FAKE') x.fakeUser = true; else delete x.fakeUser;
      return count(kept.length);
    }
    if (p.type === 'SELECT_LINKED') {
      const uses = (o, kind, x) => (ID_KINDS[kind].data ? o.data === x.data : kind === 'MATERIAL' ? o.materials.includes(x.id) : kind === 'COLLECTION' ? objectCollections(o).includes(x.id) : o.anim?.action === x.id);
      const found = doc.objects.filter((o) => isVisible(doc, o) && isSelectable(doc, o) && list.some(([kind, x]) => uses(o, kind, x)));
      doc.selected = once([...doc.selected, ...found.map((o) => o.id)]);
      return count(found.length);
    }
    return count(rowsFor(ctx, p.keys).filter((r) => (p.type === 'SINGLE' ? single(doc, r) : unlink(doc, r))).length);
  });
  op('id_delete', 'Delete Data-Block', '데이터 블록 삭제', [], (ctx, p) => { const n = blocks(ctx, p).filter(([kind, x]) => deleteBlock(ctx.doc, kind, x)).length; outlinerOf(ctx).selected.clear(); return count(n); }, { icon: 'delete' });
  op('id_copy', 'Copy Data-Blocks', '데이터 블록 복사', [], (ctx, p) => { const pack = packBlocks(ctx.doc, blocks(ctx, p)); if (!pack) return 'CANCELLED'; ctx.idClipboard = pack; return undefined; }, { icon: 'copy', undo: false, key: 'Ctrl+C' });
  op('id_paste', 'Paste Data-Blocks', '데이터 블록 붙여넣기', [], (ctx) => {
    const made = unpackBlocks(ctx.doc, ctx.idClipboard).filter(([kind]) => kind === 'OBJECT').map((x) => x[1]);
    if (made.length) { ctx.doc.selected = made.map((o) => o.id); ctx.doc.activeId = made.at(-1).id; }
  }, { icon: 'paste', key: 'Ctrl+V', poll: (ctx) => Boolean(ctx.idClipboard) });
  op('id_remap', 'Remap Data-Block', '데이터 블록 바꿔 쓰기', [choice('id_type', 'Type', '종류', 'OBJECT', Object.keys(ID_KINDS).filter((k) => k !== 'SCENE' && k !== 'COLLECTION')), given('old_id'), given('new_id')], (ctx, p) => {
    const [from, to] = [p.old_id, p.new_id].map((id) => findBlock(ctx.doc, p.id_type, id) ?? ID_KINDS[p.id_type].list(ctx.doc).find((x) => x.id === id || x.name === id));
    return from && to ? count(remapBlock(ctx.doc, p.id_type, from, to)) : 'CANCELLED';
  }, { icon: 'refresh' });
  op('orphans_purge', 'Purge All', '안 쓰는 데이터 모두 지우기', [bool('do_local_ids', 'Local Data-blocks', '이 파일의 데이터', true), given('do_linked_ids', true), bool('do_recursive', 'Recursive Delete', '이어서 지우기', true)], (ctx, p) => {
    ctx.purged = p.do_local_ids ? purge(ctx.doc, { deep: p.do_recursive }) : 0;
    return count(ctx.purged);
  }, { icon: 'delete' });
  op('item_rename', 'Rename', '이름 바꾸기', [given('key'), bool('use_active', 'Use Active', '활성 항목'), given('name')], (ctx, p) => {
    const state = outlinerOf(ctx);
    const picked = rowsFor(ctx);
    const row = p.key || p.keys?.length ? rowsFor(ctx, p.key || p.keys)[0] : (p.use_active && rowsFor(ctx, state.active)[0]) || (picked.find((r) => r.key === state.active) ?? picked[0]);
    if (!row || row.root) return 'CANCELLED';
    if (p.name) return renameRow(ctx.doc, row, p.name) ? undefined : 'CANCELLED';
    ctx.renameRow?.(row.key);
    return 'CANCELLED';
  }, { icon: 'rename', key: 'F2' });

  const properties = (ctx, p) => of(ctx, p, 'property').filter((r) => r.owner && r.path && ['number', 'boolean'].includes(typeof getPath(r.owner, r.path)));
  op('drivers_add_selected', 'Add Drivers for Selected', '선택한 속성에 드라이버 추가', [], (ctx, p) => {
    let n = 0;
    for (const r of properties(ctx, p)) {
      const { home, path } = driverHome(ctx.doc, r.owner, r.path);
      if ((home.drivers ??= []).some((d) => d.path === path)) continue;
      home.drivers.push({ type: 'SCRIPTED', path, expression: String(Math.round(Number(getPath(r.owner, r.path)) * 1e4) / 1e4), variables: [] });
      n++;
    }
    setFrame(ctx.doc, ctx.doc.frame);
    return count(n);
  }, { icon: 'drivers' });
  op('drivers_delete_selected', 'Delete Drivers for Selected', '선택한 속성의 드라이버 삭제', [], (ctx, p) => {
    let n = 0;
    for (const r of properties(ctx, p)) { const { home, path } = driverHome(ctx.doc, r.owner, r.path); const left = (home.drivers ?? []).filter((d) => d.path !== path); n += (home.drivers?.length ?? 0) - left.length; home.drivers = left; }
    return count(n);
  }, { icon: 'drivers' });
  op('keyingset_add_selected', 'Keying Set Add Selected', '선택한 속성을 키잉 세트에 추가', [], (ctx, p) => {
    const list = properties(ctx, p);
    if (!list.length) return 'CANCELLED';
    const set = ownSet(ctx.doc) ?? newSet(ctx.doc);
    return count(list.filter((r) => addToSet(ctx.doc, set, r.owner, r.path)).length);
  }, { icon: 'keyframe', key: 'K' });
  op('keyingset_remove_selected', 'Keying Set Remove Selected', '선택한 속성을 키잉 세트에서 빼기', [], (ctx, p) => {
    const set = ownSet(ctx.doc);
    if (!set) return 'CANCELLED';
    const gone = { paths: [], active: -1 };
    for (const r of properties(ctx, p)) addToSet(ctx.doc, gone, r.owner, r.path);
    const left = set.paths.filter((x) => !gone.paths.some((g) => g.ref === x.ref && g.path === x.path && (x.whole !== false || g.index === x.index)));
    const n = set.paths.length - left.length;
    Object.assign(set, { paths: left, active: Math.min(set.active, left.length - 1) });
    return count(n);
  }, { icon: 'keyframe', key: 'Alt+K' });
}

/** Gives what a row stands for another name. */
export function renameRow(doc, row, name) {
  const to = name.trim();
  if (!to) return false;
  const inList = (list) => { row.item.name = freeName(list.filter((x) => x !== row.item).map((x) => x.name), to); return true; };
  switch (row.kind) {
    case 'object': row.item.name = ''; row.item.name = uniqueName(doc, to); return true;
    case 'data': return renameBlock(doc, row.idKind, row.object, to);
    case 'id': return renameBlock(doc, row.idKind, row.item, to);
    case 'collection': case 'scene': return renameBlock(doc, row.kind.toUpperCase(), row.item, to);
    case 'layer': return inList(row.scene === doc.activeScene ? doc.viewLayers : doc.scenes.find((s) => s.id === row.scene)?.state?.viewLayers ?? []);
    case 'modifier': case 'constraint': {
      const mark = row.kind === 'modifier' ? 'activeModifier' : 'activeConstraint';
      const active = row.object[mark] === row.item.name;
      inList(row.object[`${row.kind}s`]);
      if (active) row.object[mark] = row.item.name;
      return true;
    }
    case 'bone': { const arm = row.object.data; if (arm.bones[row.index].name !== to) renameBones(doc, arm, new Map([[row.index, to]])); return true; }
    case 'shapekey': { const list = row.object.data.shapeKeys; list[row.index].name = freeName(list.filter((_, i) => i !== row.index).map((k) => k.name), to); return true; }
    case 'vgroup': return inList(row.object.data.vgroups);
    case 'particles': return inList(row.object.particles);
    case 'strip': row.item.name = to; return true;
    case 'track': row.owner.anim.nla[row.index].name = to; return true;
    default: return false;
  }
}

export function registerOutlinerOps(register, getOp) {
  registerView(register);
  registerCollections(register);
  registerDrops(register);
  registerBlocks(register, getOp);
}
