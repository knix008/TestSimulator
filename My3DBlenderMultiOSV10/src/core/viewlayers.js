// Which objects belong to which collections, and what a view layer makes of them: left out, hidden, a hole in the picture, or seen only in
// reflections. Also light linking: which objects a light shines on, and which stop it.
//
//   obj.collection, obj.links       the collection an object is in, and the others it is linked to as well
//   col.parent, col.parents         the same for a collection
//   col.hide                        off everywhere; col.hideViewport and col.hideRender only in the views or only in renders
//   layer.flags[collection id]      { exclude, hide, holdout, indirectOnly } of one view layer; they go for the objects right in the collection,
//                                   except `hide`, which is for everything below too
//   doc.lightCollections            [{ id, name, items: [{ object | collection, state: 'INCLUDE' | 'EXCLUDE' }] }]
//   obj.lightLinking                { receivers: id, blockers: id } of those
import { layerWorld } from './layerparts.js';

export const LAYER_FLAGS = ['exclude', 'hide', 'holdout', 'indirectOnly'];
export const COLOR_TAGS = ['NONE', 'COLOR_01', 'COLOR_02', 'COLOR_03', 'COLOR_04', 'COLOR_05', 'COLOR_06', 'COLOR_07', 'COLOR_08'];

export const findCollection = (doc, id) => doc.collections.find((c) => c.id === id) ?? null;
export const rootCollection = (doc) => findCollection(doc, 'col_root') ?? doc.collections.find((c) => !c.parent) ?? doc.collections[0];
export const objectCollections = (obj) => (obj.links?.length ? [obj.collection, ...obj.links] : [obj.collection]);
/** Whether an object is in any of a set of collections. */
export const inCollections = (obj, set) => set.has(obj.collection) || Boolean(obj.links?.some((id) => set.has(id)));
export const parentIds = (col) => (col.parents?.length ? [col.parent, ...col.parents] : [col.parent]);

/** The collections right inside one. One whose parents are all in other scenes hangs on the scene itself. */
export function childCollections(doc, id) {
  const root = rootCollection(doc);
  return doc.collections.filter((c) => c !== root && (parentIds(c).includes(id) || (id === root.id && !parentIds(c).some((p) => findCollection(doc, p)))));
}
/** A collection and everything inside it, as ids. */
export function collectionTree(doc, id, seen = new Set()) {
  if (seen.has(id)) return seen;
  seen.add(id);
  for (const c of doc.collections) if (parentIds(c).includes(id)) collectionTree(doc, c.id, seen);
  return seen;
}
export const objectsIn = (doc, id, deep = false) => { const set = deep ? collectionTree(doc, id) : new Set([id]); return doc.objects.filter((o) => inCollections(o, set)); };

// ─────────────── membership

export function linkObject(obj, id) {
  if (objectCollections(obj).includes(id)) return false;
  if (obj.collection == null) obj.collection = id; else (obj.links ??= []).push(id);
  return true;
}
/** Takes an object out of a collection. One that is in no other is in the file still, but in no view: `collection` is null. */
export function unlinkObject(obj, id) {
  const list = objectCollections(obj);
  if (!list.includes(id)) return false;
  placeObject(obj, list.filter((x) => x !== id));
  return true;
}
export function placeObject(obj, ids) {
  const list = [...new Set(ids)];
  obj.collection = list[0] ?? null;
  if (list.length > 1) obj.links = list.slice(1); else delete obj.links;
}
const placeCollection = (col, ids) => {
  const list = [...new Set(ids)];
  [col.parent] = list;
  if (list.length > 1) col.parents = list.slice(1); else delete col.parents;
};
/** Puts a collection into another: in place of `from` when given, as well as where it is when not. False where it would hold itself. */
export function linkCollection(doc, col, into, from = undefined) {
  if (collectionTree(doc, col.id).has(into)) return false;
  const now = parentIds(col);
  const next = [...new Set(from === undefined ? [...now, into] : now.map((p) => (p === from ? into : p)))];
  if (next.length === now.length && next.every((p, i) => p === now[i])) return false;
  placeCollection(col, next);
  return true;
}
/** Takes a collection out of one parent; false when it has no other. */
export function unlinkCollection(col, parent) {
  const left = parentIds(col).filter((p) => p !== parent);
  if (!left.length) return false;
  placeCollection(col, left);
  return true;
}
/** Removes a collection. What is in it goes to its parent; with `deep`, the collections below go too and the objects left in none are returned. */
export function dropCollection(doc, id, { deep = false } = {}) {
  const col = findCollection(doc, id);
  if (!col || col === rootCollection(doc)) return null;
  const gone = deep ? collectionTree(doc, id) : new Set([id]);
  const parent = findCollection(doc, col.parent)?.id ?? rootCollection(doc).id;
  const homeless = [];
  for (const o of doc.objects) {
    if (!inCollections(o, gone)) continue;
    const left = objectCollections(o).filter((c) => !gone.has(c));
    if (!left.length && deep) homeless.push(o);
    placeObject(o, left.length ? left : [parent]);
  }
  for (const c of doc.collections) {
    if (gone.has(c.id) || !parentIds(c).some((p) => gone.has(p))) continue;
    const left = parentIds(c).filter((p) => !gone.has(p));
    placeCollection(c, left.length ? left : [parent]);
  }
  doc.collections = doc.collections.filter((c) => !gone.has(c.id));
  for (const l of doc.viewLayers ?? []) if (l.flags) for (const x of gone) delete l.flags[x];
  for (const l of doc.lightCollections ?? []) l.items = l.items.filter((i) => !gone.has(i.collection));
  for (const o of doc.objects) if (gone.has(o.data?.instanceCollection)) o.data.instanceCollection = null;
  if (gone.has(doc.activeCollection)) doc.activeCollection = parent;
  return homeless;
}

// ─────────────── view layers

export const activeLayer = (doc) => doc.viewLayers?.find((l) => l.id === doc.activeViewLayer) ?? doc.viewLayers?.[0] ?? null;
export const layerFlag = (layer, id, flag) => Boolean(layer?.flags?.[id]?.[flag]);

/** Sets a flag of a collection on a view layer. Leaving one out takes every collection below along. */
export function setLayerFlag(doc, id, flag, value, { layer = activeLayer(doc), deep = flag === 'exclude' } = {}) {
  let changed = false;
  const mark = (l, x, on) => {
    if (layerFlag(l, x, flag) === on) return false;
    const own = ((l.flags ??= {})[x] ??= {});
    if (on) own[flag] = true; else delete own[flag];
    if (!Object.keys(own).length) delete l.flags[x];
    return true;
  };
  for (const x of deep ? collectionTree(doc, id) : [id]) {
    const col = findCollection(doc, x);
    if (!col) continue;
    // A file from before view layers had flags has the collection itself left out, in all of them.
    if (flag === 'exclude' && col.exclude) { col.exclude = false; for (const l of doc.viewLayers) mark(l, x, true); }
    changed = mark(layer, x, Boolean(value)) || changed;
  }
  return changed;
}
export const isExcluded = (doc, id, layer = activeLayer(doc)) => Boolean(findCollection(doc, id)?.exclude) || layerFlag(layer, id, 'exclude');

/** Whether what is in a collection shows, by the collection and everything it is inside. */
function shows(doc, id, layer, rendering, seen = new Set()) {
  const col = findCollection(doc, id);
  if (!col || seen.has(id)) return true;
  if (col.hide || col.exclude) return false;
  if (rendering ? col.hideRender : col.hideViewport || layerFlag(layer, id, 'hide')) return false;
  if (col.parent == null) return true;
  return parentIds(col).some((p) => shows(doc, p, layer, rendering, new Set(seen).add(id)));
}
export function collectionShows(doc, id, rendering = Boolean(doc._rendering)) {
  const layer = activeLayer(doc);
  return !layerFlag(layer, id, 'exclude') && shows(doc, id, layer, rendering);
}
/** Whether an object can be picked: neither it nor every collection it is in is kept from that. */
export function isSelectable(doc, obj) {
  if (obj.hideSelect) return false;
  if (!doc.collections.some((c) => c.hideSelect)) return true;
  const free = (id, seen) => { const c = findCollection(doc, id); return !c || seen.has(id) || (!c.hideSelect && (c.parent == null || parentIds(c).some((p) => free(p, new Set(seen).add(id))))); };
  return objectCollections(obj).some((id) => free(id, new Set()));
}
/** Whether a collection an object is in shows it: one is enough. `doc._rendering` says that a render asks. */
export const placeShows = (doc, obj) => obj.collection !== null && objectCollections(obj).some((id) => collectionShows(doc, id));

/** What the view layer makes of an object in the picture: { holdout, indirectOnly }. */
export function layerLook(doc, obj, layer = activeLayer(doc)) {
  const any = (flag) => objectCollections(obj).some((id) => layerFlag(layer, id, flag));
  return { holdout: Boolean(obj.holdout) || any('holdout'), indirectOnly: any('indirectOnly') };
}

/** The document as a render of one view layer sees it: that layer alone. */
export const layerDocument = (doc, layer) => ({ ...doc, viewLayers: [layer], activeViewLayer: layer.id, _rendering: true, world: layerWorld(layer, (layer.worldOverride && doc.worlds?.find((w) => w.id === layer.worldOverride)) || doc.world), render: layer.samples > 0 || layer.without?.motionBlur ? { ...doc.render, ...(layer.samples > 0 ? { samples: layer.samples } : {}), ...(layer.without?.motionBlur ? { motionBlur: { ...doc.render.motionBlur, enabled: false } } : {}) } : doc.render });
/** The view layers a render draws: the active one alone when so asked, else every one in use. */
export function renderedLayers(doc) {
  if (doc.render?.singleLayer) return [activeLayer(doc)];
  const used = (doc.viewLayers ?? []).filter((l) => l.use !== false);
  return used.length ? used : [activeLayer(doc)];
}

// ─────────────── light linking

/** The objects of a light linking collection: id → true (taken in) or false (kept out), and whether any is taken in. */
export function linkStates(doc, id) {
  const list = (doc.lightCollections ?? []).find((c) => c.id === id);
  if (!list) return null;
  const states = new Map();
  let includes = false;
  for (const item of list.items) {
    const include = item.state !== 'EXCLUDE';
    if (include) includes = true;
    // One kept out anywhere is out.
    for (const o of item.collection ? objectsIn(doc, item.collection, true) : [{ id: item.object }]) if (states.get(o.id) !== false) states.set(o.id, include);
  }
  return { states, includes, size: list.items.length };
}
/** For each object id whether a light's link takes it: null when it takes them all. */
export function linkTest(doc, id) {
  const links = id ? linkStates(doc, id) : null;
  if (!links?.size) return null;
  return (objectId) => links.states.get(objectId) ?? !links.includes;
}
