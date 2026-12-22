// Libraries: other files whose objects are linked into this one (File › Link). A linked block is a copy that follows its source:
// whenever the source file changes it is read again (syncLibrary), and in between it cannot be changed here (keepLinked).
//
//   doc.libraries   [{ id, name, path, kind: 'my3d' | 'blend', only: null | [object names], collection, map: { 'objects:Cube': local id }, stamp, missing }]
//   block.lib       the library it is linked from; block.libName its name there; block.libHash what it was when it came, to see a change
//   block.override  { lib, name, reference: { key: hash } }: a library override. What was changed here stays, the rest follows the source.
//
// Making a block local takes the marks away: it is then the file's own and the source leaves it alone.
import { appendDocument, createDocument, deserialize, newId, removeObject } from './doc.js';
import { eachString } from './datablocks.js';
import { importBlendScene } from './blendscene.js';

/** The lists linked blocks are in, with the id prefix new ones get and the kind of block the Outliner calls them. */
export const LINKED_LISTS = { objects: ['ob', 'OBJECT'], materials: ['mat', 'MATERIAL'], images: ['img', 'IMAGE'], textures: ['tex', 'TEXTURE'] };
/** What a linked object may have of its own: whether it is shown. */
const OWN = new Set(['id', 'lib', 'libName', 'libHash', 'override', 'hide', 'cache']);

export const isLinked = (x) => Boolean(x?.lib);
export const isOverridden = (x) => Boolean(x?.override);
/** 'LINKED', 'OVERRIDE' or null. */
export const linkState = (x) => (x?.lib ? 'LINKED' : x?.override ? 'OVERRIDE' : null);
export const libraryOf = (doc, x) => (doc.libraries ?? []).find((l) => l.id === (x?.lib ?? x?.override?.lib)) ?? null;
/** Every block that comes from a library, as [list, block]. */
export function linkedBlocks(doc, lib = null) {
  const out = [];
  for (const field of Object.keys(LINKED_LISTS)) for (const x of doc[field] ?? []) if ((x.lib || x.override) && (!lib || (x.lib ?? x.override.lib) === lib.id)) out.push([field, x]);
  return out;
}

// ─────────────── hashes: whether a block is still what came

const text = (value, top = true) => JSON.stringify(value, function kept(key, v) { return key.startsWith('_') || (top && this === value && OWN.has(key)) ? undefined : v; });
/** A 53-bit hash of a text (cyrb53). */
function hashText(s) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
export const blockHash = (x) => hashText(text(x));
const valueHash = (v) => hashText(JSON.stringify(v === undefined ? null : v, (key, y) => (key.startsWith('_') ? undefined : y)) ?? 'null');
const ownKeys = (x) => Object.keys(x).filter((k) => !k.startsWith('_') && !OWN.has(k));
const hashesOf = (x) => Object.fromEntries(ownKeys(x).map((k) => [k, valueHash(x[k])]));

// ─────────────── reading a source

const sources = new Map();
/** Keeps what a library's file holds, so that it can be read again without the file: reset, and taking back what was changed by mistake. */
export function keepSource(lib, bytes) { sources.set(lib.id, bytes); }
export const sourceOf = (lib) => sources.get(lib.id) ?? null;
export const forgetSource = (lib) => sources.delete(lib.id);

/** A document of what a file holds: a project file, or a .blend file read into an empty scene. */
export function documentFrom(kind, bytes) {
  if (kind === 'blend') {
    const doc = createDocument();
    importBlendScene(doc, bytes);
    return doc;
  }
  return deserialize(typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes));
}
export const kindOfPath = (name) => (/\.blend\d*$/i.test(name) ? 'blend' : 'my3d');

// ─────────────── linking and following

/** A new library of a file. The objects come with syncLibrary. */
export function addLibrary(doc, { name, path = null, kind = kindOfPath(name ?? ''), only = null }) {
  const stem = (name ?? 'Library').replace(/\.[^.]+$/, '');
  const taken = new Set((doc.libraries ?? []).map((l) => l.name));
  let label = name ?? 'Library';
  for (let i = 1; taken.has(label); i++) label = `${name}.${String(i).padStart(3, '0')}`;
  const lib = { id: newId('lib'), name: label, path, kind, only: only?.length ? [...only] : null, collection: newId('col'), map: {}, stamp: null, missing: false };
  (doc.libraries ??= []).push(lib);
  doc.collections.push({ id: lib.collection, name: stem, parent: 'col_root', hide: false, exclude: false, lib: lib.id, libName: stem });
  return lib;
}

/** Links what `other` holds (or the objects named in `only`) into the document; `bytes` is kept to read it again. Returns { library, objects }. */
export function linkDocument(doc, other, { name, path = null, kind, only = null, bytes = null } = {}) {
  const library = addLibrary(doc, { name, path, kind, only });
  if (bytes) keepSource(library, bytes);
  const objects = syncLibrary(doc, library, other);
  return { library, objects };
}

const uniqueIn = (list, name, self) => {
  const taken = new Set(list.filter((x) => x !== self).map((x) => x.name));
  if (!taken.has(name)) return name;
  const stem = name.replace(/\.\d{3}$/, '');
  for (let i = 1; ; i++) { const c = `${stem}.${String(i).padStart(3, '0')}`; if (!taken.has(c)) return c; }
};

/** Puts a block's new state into the one there is, in place, so that whoever holds it keeps it. */
function replaceIn(old, next) {
  for (const k of Object.keys(old)) if (!(k in next) && !k.startsWith('_')) delete old[k];
  for (const k of Object.keys(old)) if (k.startsWith('_')) delete old[k];
  Object.assign(old, next);
}

/**
 * Reads a library again from `other`, a document of its file: linked blocks become what the source has now, overridden ones keep
 * what was changed here, new ones come and those the source no longer has go. Ids stay as they were, so everything that names them still does.
 * Returns the library's objects.
 */
export function syncLibrary(doc, lib, other) {
  const scratch = createDocument();
  scratch.collections = [scratch.collections[0]];
  appendDocument(scratch, other, { name: lib.name, only: lib.only });
  const made = scratch.collections.find((c) => c.id !== 'col_root');
  // Ids by name in the source, kept from one reading to the next.
  const ids = new Map([[made.id, lib.collection]]);
  const names = new Map();
  for (const [field, [prefix]] of Object.entries(LINKED_LISTS)) {
    for (const x of scratch[field] ?? []) {
      const key = `${field}:${x.name}`;
      lib.map[key] ??= newId(prefix);
      ids.set(x.id, lib.map[key]);
      names.set(x, x.name);
    }
  }
  for (const field of Object.keys(LINKED_LISTS)) for (const x of scratch[field] ?? []) { eachString(x, (holder, key, v) => { if (ids.has(v)) holder[key] = ids.get(v); }); x.id = ids.get(x.id) ?? x.id; }
  const fresh = new Set();
  for (const field of Object.keys(LINKED_LISTS)) {
    const list = (doc[field] ??= []);
    for (const x of scratch[field] ?? []) {
      fresh.add(x.id);
      const libName = names.get(x);
      const old = list.find((y) => y.id === x.id);
      if (old && !old.lib && !old.override) continue; // made local: the file's own now
      if (old?.override) {
        const next = followOverride(old, x);
        replaceIn(old, { ...next, id: old.id, override: { lib: lib.id, name: libName, reference: hashesOf(x) } });
        continue;
      }
      const next = { ...x, id: x.id, lib: lib.id, libName, name: old?.name ?? uniqueIn(list, libName) };
      if (old) { next.hide = old.hide; if (old.cache) next.cache = old.cache; }
      next.libHash = blockHash(next);
      if (old) replaceIn(old, next); else list.push(next);
    }
  }
  // What the source no longer has.
  for (const [field, x] of linkedBlocks(doc, lib)) {
    if (fresh.has(x.id) || x.override) continue;
    if (field === 'objects') removeObject(doc, x.id); else doc[field] = doc[field].filter((y) => y !== x);
  }
  const col = doc.collections.find((c) => c.id === lib.collection);
  if (col) col.libName = made.name;
  lib.missing = false;
  return doc.objects.filter((o) => (o.lib ?? o.override?.lib) === lib.id);
}

/** An overridden block's next state: each property changed here since the source last came stays; the rest is the source's. */
function followOverride(old, source) {
  const reference = old.override.reset ? {} : old.override.reference ?? {};
  const out = {};
  for (const k of new Set([...ownKeys(old), ...ownKeys(source)])) {
    const changedHere = !old.override.reset && valueHash(old[k]) !== (reference[k] ?? valueHash(undefined));
    const v = changedHere ? old[k] : source[k];
    if (v !== undefined) out[k] = v;
  }
  if (old.hide !== undefined) out.hide = old.hide;
  if (old.cache) out.cache = old.cache;
  return out;
}

/** What of an overridden block was changed here: the names of its properties. */
export function overriddenKeys(x) {
  if (!x?.override) return [];
  const reference = x.override.reference ?? {};
  return ownKeys(x).filter((k) => valueHash(x[k]) !== (reference[k] ?? valueHash(undefined)));
}

// ─────────────── what the user does with them

/** Lets a linked block be changed here (a library override). Returns whether it was linked. */
export function makeOverride(x) {
  if (!x?.lib) return false;
  const { lib, libName } = x;
  x.override = { lib, name: libName, reference: hashesOf(x) };
  delete x.lib; delete x.libName; delete x.libHash;
  return true;
}
/** Takes back what was changed in an override, at the next reading of its library. */
export function resetOverride(x) {
  if (!x?.override) return false;
  x.override.reset = true;
  return true;
}
/** An override becomes a plain linked block again; what was changed here is let go at the next reading. */
export function clearOverride(x) {
  if (!x?.override) return false;
  const { lib, name } = x.override;
  delete x.override;
  Object.assign(x, { lib, libName: name });
  x.libHash = 'cleared';
  return true;
}
/** The block is the file's own from now on. */
export function makeLocal(x) {
  if (!x?.lib && !x?.override) return false;
  delete x.lib; delete x.libName; delete x.libHash; delete x.override;
  return true;
}

/** Removes a library with everything linked from it; overridden and local blocks stay as the file's own. */
export function removeLibrary(doc, lib) {
  for (const [field, x] of linkedBlocks(doc, lib)) {
    if (x.override) { makeLocal(x); continue; }
    if (field === 'objects') removeObject(doc, x.id); else doc[field] = doc[field].filter((y) => y !== x);
  }
  const col = doc.collections.find((c) => c.id === lib.collection);
  if (col) {
    const kept = doc.objects.some((o) => o.collection === col.id || o.collections?.includes(col.id));
    if (kept) { delete col.lib; delete col.libName; } else doc.collections = doc.collections.filter((c) => c !== col);
  }
  doc.libraries = doc.libraries.filter((l) => l !== lib);
  forgetSource(lib);
}

/** A library's file is somewhere else now. */
export function relocateLibrary(lib, { path, name, kind }) {
  if (path !== undefined) lib.path = path;
  if (name) lib.name = name;
  if (kind) lib.kind = kind;
  lib.stamp = null;
}

// ─────────────── linked blocks stay as they came

let refused = () => {};
/** `fn(count)` is told when changes to linked blocks were taken back. */
export function onLinkedRefused(fn) { refused = fn ?? (() => {}); }

/**
 * Takes back any change to a linked block, from `previous()` (the document as it was before) or else from the library's kept source.
 * Called before each undo step is kept. Returns how many blocks were put back.
 */
export function keepLinked(doc, previous = null) {
  if (!doc.libraries?.length) return 0;
  const changed = [];
  for (const [field, x] of linkedBlocks(doc)) if (x.lib && x.libHash !== 'cleared' && blockHash(x) !== x.libHash) changed.push([field, x]);
  if (!changed.length) return 0;
  let before = null;
  let n = 0;
  const again = new Set();
  for (const [field, x] of changed) {
    before ??= previous?.() ?? { objects: [] };
    const was = (before[field] ?? []).find((y) => y.id === x.id && y.lib);
    if (was && blockHash(was) === x.libHash) { const { hide } = x; replaceIn(x, { ...was, hide }); n++; continue; }
    const lib = libraryOf(doc, x);
    if (lib && sourceOf(lib)) again.add(lib); else { x.libHash = blockHash(x); }
  }
  for (const lib of again) { syncLibrary(doc, lib, documentFrom(lib.kind, sourceOf(lib))); n++; }
  if (n) refused(n);
  return n;
}
