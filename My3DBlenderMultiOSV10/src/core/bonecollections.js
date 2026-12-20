// Bone collections: named sets of bones that show, hide and select them together. The armature's data holds them in order, { name, parent, visible,
// solo, expanded }, each below the one its `parent` names, and every bone the names of those it is in. One of them is active (data.activeCollection).
import { activeBone, boneVisible, collectionNamed, collectionsOf, selectOnly, selectBone, selectedBones, syncJoints } from './bonekit.js';
import { choice, freeName, int, text } from './opprops.js';
import { activeObject } from './doc.js';

export const activeCollection = (arm) => collectionNamed(arm, arm.activeCollection);
export function addCollection(arm, name = 'Bones', parent = null) {
  arm.collections ??= [];
  const c = { name: freeName(arm.collections.map((x) => x.name), name || 'Bones'), parent, visible: true, solo: false, expanded: true };
  arm.collections.push(c);
  arm.activeCollection = c.name;
  return c;
}
export const childCollections = (arm, name) => collectionsOf(arm).filter((c) => (c.parent ?? null) === (name ?? null));
/** The collections as a tree, flat: [{ c, depth, index, kids }]. */
export function collectionRows(arm, { all = false } = {}) {
  const out = [];
  const walk = (name, depth) => { for (const c of childCollections(arm, name)) { out.push({ c, depth, index: arm.collections.indexOf(c), kids: childCollections(arm, c.name).length }); if ((all || c.expanded !== false) && depth < 100) walk(c.name, depth + 1); } };
  walk(null, 0);
  return out;
}
export function renameCollection(arm, c, name) {
  const now = freeName(arm.collections.filter((x) => x !== c).map((x) => x.name), name.trim() || c.name);
  const was = c.name;
  for (const x of arm.collections) if (x.parent === was) x.parent = now;
  for (const b of arm.bones) if (b.collections?.includes(was)) b.collections = b.collections.map((n) => (n === was ? now : n));
  if (arm.activeCollection === was) arm.activeCollection = now;
  c.name = now;
}
export function putIn(bone, name) { if (bone.collections?.includes(name)) return false; bone.collections = [...(bone.collections ?? []), name]; return true; }
export function dropFrom(bone, name) {
  if (!bone.collections?.includes(name)) return false;
  bone.collections = bone.collections.filter((n) => n !== name);
  if (!bone.collections.length) delete bone.collections;
  return true;
}
/** Takes a collection away; the ones below it go up one step. */
export function removeCollection(arm, c) {
  for (const x of arm.collections) if (x.parent === c.name) x.parent = c.parent ?? null;
  for (const b of arm.bones) dropFrom(b, c.name);
  const at = arm.collections.indexOf(c);
  arm.collections.splice(at, 1);
  arm.activeCollection = (arm.collections[at] ?? arm.collections[at - 1])?.name ?? null;
  if (!arm.collections.length) { delete arm.collections; delete arm.activeCollection; }
}
export function moveCollection(arm, c, by) {
  const row = childCollections(arm, c.parent);
  const other = row[row.indexOf(c) + by];
  if (!other) return false;
  const [a, b] = [arm.collections.indexOf(c), arm.collections.indexOf(other)];
  [arm.collections[a], arm.collections[b]] = [other, c];
  return true;
}

const modeOf = (ctx) => (ctx.doc.mode === 'EDIT' ? 'EDIT' : 'POSE');
export function registerCollectionOps(register) {
  const data = (ctx) => { const o = activeObject(ctx.doc); return o?.type === 'ARMATURE' ? o.data : null; };
  const rig = (ctx) => Boolean(data(ctx));
  const some = (ctx) => Boolean(data(ctx)?.collections?.length);
  const chosen = (ctx) => Boolean(data(ctx) && activeCollection(data(ctx)));
  const working = (ctx) => rig(ctx) && ['EDIT', 'POSE'].includes(ctx.doc.mode);
  const bones = (ctx) => selectedBones(data(ctx), modeOf(ctx)).map((i) => data(ctx).bones[i]);
  const op = (id, en, ko, icon, poll, props, fn, more = {}) => register({ id: `armature.${id}`, en, ko, icon, poll, props, ...more, exec: (ctx, p) => { const r = fn(data(ctx), p, ctx); return r === false || r === 0 ? 'CANCELLED' : undefined; } });
  const NAME = text('name', 'Bone Collection', '본 컬렉션');
  const named = (arm, p) => (p.name ? collectionNamed(arm, p.name) : activeCollection(arm));
  const fresh = (arm, name) => addCollection(arm, name || 'Bones', activeCollection(arm)?.parent ?? null);

  op('collection_add', 'Add Bone Collection', '본 컬렉션 추가', 'add', rig, [], (arm) => { fresh(arm); });
  op('collection_remove', 'Remove Bone Collection', '본 컬렉션 제거', 'remove', chosen, [], (arm) => { removeCollection(arm, activeCollection(arm)); });
  op('collection_move', 'Move Bone Collection', '본 컬렉션 이동', 'sort', chosen, [choice('direction', 'Direction', '방향', 'UP', ['UP', 'DOWN'])], (arm, p) => moveCollection(arm, activeCollection(arm), p.direction === 'UP' ? -1 : 1));
  op('collection_create_and_assign', 'Add Selected Bones to New Collection', '선택한 본을 새 컬렉션에 추가', 'collection', working, [NAME], (arm, p, ctx) => { const list = bones(ctx); const c = fresh(arm, p.name); for (const b of list) putIn(b, c.name); });
  op('collection_assign', 'Add Selected Bones to Collection', '선택한 본을 컬렉션에 추가', 'check', (ctx) => working(ctx) && some(ctx), [NAME], (arm, p, ctx) => { const c = named(arm, p); return c ? bones(ctx).filter((b) => putIn(b, c.name)).length : false; });
  op('collection_unassign', 'Remove Selected from Bone Collections', '선택한 본을 컬렉션에서 빼기', 'clear', (ctx) => working(ctx) && some(ctx), [NAME], (arm, p, ctx) => { const c = named(arm, p); return c ? bones(ctx).filter((b) => dropFrom(b, c.name)).length : false; });
  op('collection_unassign_named', 'Remove Bone from Bone Collection', '본을 본 컬렉션에서 빼기', 'close', some, [NAME, text('bone_name', 'Bone Name', '본 이름')], (arm, p) => {
    const c = named(arm, p);
    const b = p.bone_name ? arm.bones.find((x) => x.name === p.bone_name) : arm.bones[activeBone(arm)];
    return Boolean(c && b && dropFrom(b, c.name));
  });
  const pick = (on) => (arm, p, ctx) => {
    const mode = modeOf(ctx);
    const { name } = activeCollection(arm);
    const list = arm.bones.flatMap((b, i) => (b.collections?.includes(name) && boneVisible(arm, i, mode) && !b.hideSelect ? [i] : []));
    if (on) selectOnly(arm, mode, list, true);
    else { for (const i of list) selectBone(arm.bones[i], false, mode); if (mode === 'EDIT') syncJoints(arm); }
    return list.length;
  };
  op('collection_select', 'Select Bones of Bone Collection', '본 컬렉션의 본 선택', 'select', (ctx) => working(ctx) && chosen(ctx), [], pick(true), { undo: false });
  op('collection_deselect', 'Deselect Bone Collection', '본 컬렉션의 본 선택 해제', 'select-none', (ctx) => working(ctx) && chosen(ctx), [], pick(false), { undo: false });
  op('collection_show_all', 'Show All Bone Collections', '모든 본 컬렉션 표시', 'eye', some, [], (arm) => { for (const c of arm.collections) c.visible = true; });
  op('collection_unsolo_all', 'Un-solo All Bone Collections', '모든 본 컬렉션 단독 해제', 'bone-solo', (ctx) => Boolean(data(ctx)?.collections?.some((c) => c.solo)), [], (arm) => { for (const c of arm.collections) c.solo = false; });
  op('collection_remove_unused', 'Remove Unused Bone Collections', '안 쓰는 본 컬렉션 제거', 'delete', some, [], (arm) => {
    let n = 0;
    const used = (c) => arm.bones.some((b) => b.collections?.includes(c.name)) || childCollections(arm, c.name).some(used);
    for (const c of [...arm.collections]) if (!used(c)) { removeCollection(arm, c); n++; }
    return n;
  });
  const INTO = [{ ...int('collection_index', 'Collection Index', '컬렉션 순서', -1, -1), hidden: true }, text('new_collection_name', 'Name', '이름')];
  /** The collection asked for: one that is there, or a new one below it when a name is given. */
  const into = (arm, p) => { const at = arm.collections?.[p.collection_index] ?? null; return p.new_collection_name || !at ? addCollection(arm, p.new_collection_name || 'Bones', at?.name ?? null) : at; };
  op('move_to_collection', 'Move to Bone Collection', '본 컬렉션으로 이동', 'collection', working, INTO, (arm, p, ctx) => { const list = bones(ctx); if (!list.length) return false; const c = into(arm, p); for (const b of list) b.collections = [c.name]; return true; }, { key: 'M' });
  op('assign_to_collection', 'Assign to Bone Collection', '본 컬렉션에 지정', 'collection', working, INTO, (arm, p, ctx) => {
    const list = bones(ctx);
    if (!list.length) return false;
    const c = into(arm, p);
    const active = arm.bones[activeBone(arm)];
    const off = active?.sel && active.collections?.includes(c.name);
    for (const b of list) if (off) dropFrom(b, c.name); else putIn(b, c.name);
    return true;
  }, { key: 'Shift+M' });
}
