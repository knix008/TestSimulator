// The document as a list of data-blocks: what kinds there are, who uses one, and renaming, copying, replacing and removing them. What is used is
// found by looking for the block's id anywhere in the document, so a new kind of reference needs nothing here.
//
//   block.fakeUser       keeps one that nothing uses
//   obj.dataName         the name of an object's data; the object's own while it has none
import { addObject, newId, removeObject } from './doc.js';
import { freeName } from './opprops.js';
import { ensureScenes, newScene, removeScene, worldsOf } from './scenes.js';
import { allObjects, makeOwn, shareWith, usersOf } from './sharing.js';
import { dropCollection, rootCollection } from './viewlayers.js';

export const DATA_KINDS = {
  MESH: ['Mesh', '메쉬', 'mesh'], CURVE: ['Curve', '커브', 'curve'], SURFACE: ['Surface', '서피스', 'curve'], TEXT: ['Text Curve', '텍스트 커브', 'text'], META: ['Metaball', '메타볼', 'meta'], CURVES: ['Hair Curves', '헤어 커브', 'curve'],
  POINTCLOUD: ['Point Cloud', '포인트 클라우드', 'particles'], VOLUME: ['Volume', '볼륨', 'empty'], GPENCIL: ['Grease Pencil', '그리스 펜슬', 'gpencil'], ARMATURE: ['Armature', '아마추어', 'armature'], LATTICE: ['Lattice', '래티스', 'lattice'],
  LIGHT: ['Light', '라이트', 'light'], LIGHT_PROBE: ['Light Probe', '라이트 프로브', 'light'], CAMERA: ['Camera', '카메라', 'camera'], SPEAKER: ['Speaker', '스피커', 'sound'],
};
export const dataNameOf = (obj) => obj.dataName || obj.name;
/** Every distinct data of a type: the first object that holds it stands for it. */
function dataHolders(doc, type) {
  const seen = new Set();
  return allObjects(doc).filter((o) => o.type === type && o.data && !seen.has(o.data) && seen.add(o.data));
}

const listed = (key, en, ko, icon, more = {}) => ({ en, ko, icon, list: (doc) => doc[key] ?? [], remove: (doc, x) => { doc[key] = doc[key].filter((y) => y !== x); }, field: key, ...more });
/** The worlds of a document as they are, without writing them down in it. */
const worldList = (doc) => [...new Set([...(doc.worlds ?? []), doc.world, ...(doc.scenes ?? []).map((s) => s.state?.world)])].filter(Boolean);
/** Kinds of data-blocks: { en, ko, icon, list(doc), remove(doc, item), keep: never thrown away for having no user }. */
export const ID_KINDS = {
  SCENE: { en: 'Scenes', ko: '씬', icon: 'scene', keep: true, list: (doc) => ensureScenes(doc) ?? doc.scenes, remove: (doc, s) => removeScene(doc, s.id) },
  COLLECTION: { en: 'Collections', ko: '컬렉션', icon: 'collection', keep: true, list: (doc) => [...new Set([...doc.collections, ...(doc.scenes ?? []).flatMap((s) => s.state?.collections ?? [])])].filter((c) => c.parent != null), remove: (doc, c) => dropCollection(doc, c.id) },
  OBJECT: { en: 'Objects', ko: '오브젝트', icon: 'object', list: allObjects, remove: (doc, o) => { removeObject(doc, o.id); for (const s of doc.scenes ?? []) if (s.state) { s.state.objects = s.state.objects.filter((x) => x !== o); s.state.selected = (s.state.selected ?? []).filter((id) => id !== o.id); } } },
  ...Object.fromEntries(Object.entries(DATA_KINDS).map(([type, [en, ko, icon]]) => [type, { en, ko, icon, data: type, list: (doc) => dataHolders(doc, type) }])),
  MATERIAL: listed('materials', 'Materials', '머티리얼', 'material', { stem: 'mat' }), TEXTURE: listed('textures', 'Textures', '텍스처', 'texture', { stem: 'tex' }), IMAGE: listed('images', 'Images', '이미지', 'image', { stem: 'img' }),
  NODETREE: listed('nodeGroups', 'Node Groups', '노드 그룹', 'ed-node', { stem: 'grp' }), WORLD: listed('worlds', 'Worlds', '월드', 'world', { stem: 'world', list: worldList }), ACTION: listed('actions', 'Actions', '액션', 'keyframe', { stem: 'act' }),
  TEXT_BLOCK: listed('texts', 'Texts', '텍스트', 'ed-text', { keep: true, stem: 'txt' }), PALETTE: listed('palettes', 'Palettes', '팔레트', 'palette', { keep: true, stem: 'pal' }), MOVIECLIP: listed('clips', 'Movie Clips', '무비 클립', 'ed-clip', { stem: 'clip' }),
  MASK: listed('masks', 'Masks', '마스크', 'mask', { stem: 'mask' }), CACHEFILE: listed('caches', 'Cache Files', '캐시 파일', 'import', { stem: 'cache' }),
};
export const blockId = (kind, item) => (ID_KINDS[kind]?.data ? `data_${item.id}` : item.id ?? item.name ?? kind);
export const findBlock = (doc, kind, id) => ID_KINDS[kind]?.list(doc).find((x) => blockId(kind, x) === id) ?? null;
export const blockName = (kind, item) => (ID_KINDS[kind].data ? dataNameOf(item) : item.name ?? item.id ?? 'World');

/** The list new blocks of a kind go into. */
const storeOf = (doc, kind) => (kind === 'WORLD' ? worldsOf(doc) : (doc[ID_KINDS[kind].field] ??= []));

const plainNumbers = (x) => { let y = x; while (Array.isArray(y) && y.length) [y] = y; return typeof y === 'number'; };
/** Calls `visit(holder, key, value)` for every string in a document, or a part of one, that could be an id. Long lists of numbers are passed by. */
export function eachString(root, visit) {
  const seen = new Set();
  const walk = (x) => {
    if (seen.has(x)) return;
    seen.add(x);
    for (const key of Array.isArray(x) ? x.keys() : Object.keys(x)) {
      const v = x[key];
      if (typeof v === 'string') { if (v.length < 64) visit(x, key, v); } else if (v && typeof v === 'object' && !ArrayBuffer.isView(v) && !(v instanceof ArrayBuffer) && key !== '_shared' && !(Array.isArray(v) && plainNumbers(v))) walk(v);
    }
  };
  walk(root);
}
/** Not uses of a thing: what is picked or looked at now. */
const LOOKS = new Set(['activeId', 'selected', 'beforeEdit', 'activeCollection', 'activeViewLayer', 'activeScene', 'activeAction', 'activeClip', 'activeMask', 'activeTexture', 'animActive']);
const partsOf = (doc) => Object.fromEntries(Object.entries(doc).filter(([key]) => !LOOKS.has(key)));

const itemsOf = (doc) => new Set(Object.values(ID_KINDS).flatMap((k) => (k.data ? [] : k.list(doc))));

/** id → how many places name it. Worlds count the scenes that show them, data the objects that hold it. */
export function countUsers(doc) {
  const out = new Map();
  const add = (id, n = 1) => out.set(id, (out.get(id) ?? 0) + n);
  const skip = new Set();
  for (const s of doc.scenes ?? []) if (s.state) for (const key of ['selected', 'beforeEdit']) if (s.state[key]) skip.add(s.state[key]);
  // A node holds its group whole, by the group's id.
  const own = itemsOf(doc);
  eachString(partsOf(doc), (holder, key, v) => { if (!LOOKS.has(key) && !skip.has(holder) && !(key === 'id' && own.has(holder))) add(v); });
  for (const s of [doc, ...(doc.scenes ?? []).map((x) => x.state).filter(Boolean)]) {
    for (const o of s.objects) if (o.collection != null) add(`object:${o.id}`);
  }
  return out;
}
export function usersIn(counts, doc, kind, item) {
  if (ID_KINDS[kind].data) return usersOf(doc, item).filter((o) => o.data).length;
  if (kind === 'SCENE' || kind === 'COLLECTION') return 1;
  if (kind === 'WORLD') return [doc, ...(doc.scenes ?? []).map((s) => s.state)].filter((s) => s?.world === item).length;
  // An object belongs to the file by the collections it is in; what others say of it counts as well.
  return (kind === 'OBJECT' ? counts.get(`object:${item.id}`) ?? 0 : 0) + (counts.get(item.id) ?? 0);
}
/** Blocks nothing uses: [[kind, item]]. */
export function orphans(doc) {
  const counts = countUsers(doc);
  return Object.entries(ID_KINDS).flatMap(([kind, k]) => (k.keep || k.data ? [] : k.list(doc).filter((x) => !x.fakeUser && !usersIn(counts, doc, kind, x)).map((x) => [kind, x])));
}
/** Throws away what nothing uses; `deep`: and what only that used. Returns how many went. */
export function purge(doc, { deep = true } = {}) {
  let n = 0;
  for (let gone = orphans(doc); gone.length; gone = deep ? orphans(doc) : []) { for (const [kind, x] of gone) ID_KINDS[kind].remove(doc, x); n += gone.length; }
  return n;
}

/** Everywhere one id is named, another is; null leaves nothing there. */
export function remapId(doc, from, to) {
  const spots = [];
  const own = itemsOf(doc);
  eachString(doc, (holder, key, v) => { if (v === from && !(key === 'id' && own.has(holder))) spots.push([holder, key]); });
  const lists = new Map();
  for (const [holder, key] of spots) {
    if (to != null) { holder[key] = to; continue; }
    if (!Array.isArray(holder)) { holder[key] = null; continue; }
    if (!lists.has(holder)) lists.set(holder, new Set());
    lists.get(holder).add(key);
  }
  // Slots keep their number: the faces go by it.
  const slots = new Set(allObjects(doc).map((o) => o.materials));
  for (const [list, at] of lists) if (slots.has(list)) for (const i of at) list[i] = null; else for (const i of [...at].sort((a, b) => b - a)) list.splice(i, 1);
  return spots.length;
}
/** Node groups are held whole by the nodes that use them: another in its place, or none. */
function swapGroup(doc, from, to) {
  let n = 0;
  const seen = new Set();
  const walk = (x) => {
    if (!x || typeof x !== 'object' || ArrayBuffer.isView(x) || seen.has(x) || (Array.isArray(x) && plainNumbers(x))) return;
    seen.add(x);
    if (x.group?.id === from.id && x.type) { x.group = to && structuredClone(to); n++; }
    for (const v of Object.values(x)) walk(v);
  };
  walk(Object.fromEntries(Object.entries(doc).filter(([key]) => key !== '_shared')));
  return n;
}
/** Puts one block where another of its kind is used. Returns how many places changed. */
export function remapBlock(doc, kind, from, to) {
  if (from === to) return 0;
  if (ID_KINDS[kind].data) { const users = usersOf(doc, from); for (const o of users) { delete o.share; shareWith(o, to); o.dataName = to.dataName; } return users.length; }
  if (kind === 'WORLD') { let n = 0; for (const s of [doc, ...(doc.scenes ?? []).map((x) => x.state).filter(Boolean)]) if (s.world === from) { s.world = to; n++; } return n; }
  if (kind === 'NODETREE') return swapGroup(doc, from, to);
  return remapId(doc, from.id, to.id);
}
/** Removes a block and every mention of it. False for what has to stay. */
export function deleteBlock(doc, kind, item) {
  if (ID_KINDS[kind].data) { for (const o of usersOf(doc, item)) ID_KINDS.OBJECT.remove(doc, o); return true; }
  if (kind === 'SCENE') return removeScene(doc, item.id);
  if (kind === 'COLLECTION') return dropCollection(doc, item.id) !== null;
  if (kind === 'WORLD') {
    const other = worldsOf(doc).find((w) => w !== item);
    if (!other) return false;
    remapBlock(doc, kind, item, other);
  } else if (kind === 'NODETREE') swapGroup(doc, item, null); else if (kind !== 'OBJECT') remapId(doc, item.id, null);
  ID_KINDS[kind].remove(doc, item);
  if (kind === 'OBJECT') remapId(doc, item.id, null);
  return true;
}
export function renameBlock(doc, kind, item, name) {
  if (!name) return false;
  if (kind === 'WORLD') worldsOf(doc);
  if (ID_KINDS[kind].data) { for (const o of usersOf(doc, item)) o.dataName = name; return true; }
  item.name = freeName(ID_KINDS[kind].list(doc).filter((x) => x !== item).map((x) => x.name), name);
  return true;
}
/** A copy of a block under a name of its own. Objects and scenes are copied by their own tools. */
export function copyBlock(doc, kind, item) {
  const k = ID_KINDS[kind];
  if (k.data) { makeOwn(doc, item); return item; }
  if (kind === 'WORLD') worldsOf(doc);
  if (kind === 'SCENE') return doc.scenes.find((s) => s.id === newScene(doc, { type: 'FULL_COPY' }));
  if (kind === 'OBJECT') { const { id, share, ...rest } = item; return addObject(doc, structuredClone(rest)); }
  const copy = { ...structuredClone(item), id: newId(k.stem ?? 'id'), name: freeName(k.list(doc).map((x) => x.name), item.name) };
  storeOf(doc, kind).push(copy);
  return copy;
}

// ─────────────── copies that go into another document

/** Blocks with everything they use, as plain data: { blocks: { kind: [item] }, picked: [[kind, id]] }. */
export function packBlocks(doc, list) {
  const index = new Map();
  for (const [kind, k] of Object.entries(ID_KINDS)) if (!k.data && kind !== 'SCENE' && kind !== 'COLLECTION') for (const x of k.list(doc)) index.set(x.id, [kind, x]);
  const taken = new Map();
  const take = (kind, item) => {
    if (taken.has(item)) return;
    taken.set(item, kind);
    eachString(item, (holder, key, v) => { const hit = key === 'id' && holder === item ? null : index.get(v); if (hit) take(...hit); });
  };
  for (const [kind, item] of list) if (ID_KINDS[kind].data) take('OBJECT', item); else if (kind !== 'SCENE' && kind !== 'COLLECTION') take(kind, item);
  const blocks = {};
  for (const [item, kind] of taken) (blocks[kind] ??= []).push(structuredClone(item));
  return blocks.OBJECT || Object.keys(blocks).length ? { blocks, picked: list.map(([kind, x]) => [ID_KINDS[kind].data ? 'OBJECT' : kind, x.id]) } : null;
}
/** Puts packed blocks into a document under new ids and free names. Returns [[kind, item]] of those that were picked. */
export function unpackBlocks(doc, pack) {
  let text = JSON.stringify(pack.blocks);
  const ids = new Map();
  for (const [kind, items] of Object.entries(pack.blocks)) for (const x of items) if (x.id) { const id = newId(kind === 'OBJECT' ? 'ob' : ID_KINDS[kind].stem ?? 'id'); ids.set(x.id, id); text = text.split(JSON.stringify(x.id)).join(JSON.stringify(id)); }
  const made = new Map();
  for (const [kind, items] of Object.entries(JSON.parse(text))) for (const x of items) {
    if (kind === 'OBJECT') {
      x.collection = doc.activeCollection ?? rootCollection(doc).id;
      delete x.links; delete x.share;
      const { id, ...rest } = x;
      const o = addObject(doc, rest);
      o.id = id;
      made.set(id, [kind, o]);
      continue;
    }
    const list = storeOf(doc, kind);
    x.name = freeName(list.map((y) => y.name), x.name ?? kind);
    list.push(x);
    made.set(x.id, [kind, x]);
  }
  for (const [kind, o] of made.values()) if (kind === 'OBJECT' && o.parent && !made.has(o.parent)) o.parent = null;
  return pack.picked.map(([, id]) => made.get(ids.get(id))).filter(Boolean);
}
