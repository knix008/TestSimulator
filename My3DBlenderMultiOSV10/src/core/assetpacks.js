// Assets on their way from one file to another: a thing with everything it uses as plain data, and how that is put into a document.
//
//   pack.blocks        { kind: [block] }        what is in it, by kind (datablocks.js)
//   pack.collections   [collection]             of a collection asset: the collection itself first, then those inside it
//   pack.picked        [[kind, id]]             what the asset is
//   pack.keys          { id: key }              what each block was when it was packed; 'data:<id>' that of an object's data
//   block.assetKey     the key of what it came from, obj.dataKey that of an object's data: by these a second copy finds what the first one brought
import { relinkActions } from './animlink.js';
import { ID_KINDS, packBlocks } from './datablocks.js';
import { addObject, newId } from './doc.js';
import { syncGroupInstances } from './nodes.js';
import { freeName } from './opprops.js';
import { worldsOf } from './scenes.js';
import { settleShared, shareWith } from './sharing.js';
import { collectionTree, findCollection, objectsIn, parentIds, rootCollection } from './viewlayers.js';

/** A short name for what a text says: 53 bits of two runs of FNV. */
export function keyOf(text) {
  let [a, b] = [0x811c9dc5, 0x1000193];
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995); }
  return ((a >>> 0) * 2 ** 21 + ((b >>> 0) >>> 11)).toString(36);
}
/** What belongs to the file a thing was in and not to the thing. */
const OWN = ['asset', 'preview', 'fakeUser', 'assetKey', 'dataKey'];
const bare = (x, more = []) => { const out = { ...x }; for (const k of [...OWN, ...more]) delete out[k]; return out; };
const PLACE = ['parentInverse', 'parentType', 'parentVerts', 'parentBone', 'collection', 'links', 'cache', 'motionPath', 'onion'];

/** A thing with all it uses, or null for a kind that cannot be packed. */
export function packThing(doc, kind, item) {
  const inside = kind === 'COLLECTION' ? [...collectionTree(doc, item.id)].map((id) => findCollection(doc, id)).filter(Boolean) : [];
  const ids = new Set(inside.map((c) => c.id));
  const objects = kind === 'COLLECTION' ? objectsIn(doc, item.id, true) : [];
  const list = kind === 'COLLECTION' ? objects.map((o) => ['OBJECT', o]) : [[kind, kind === 'OBJECT' ? { ...bare(item, PLACE), parent: null } : item]];
  const { blocks } = packBlocks(doc, list) ?? { blocks: {} };
  const keys = {};
  const held = new Map();
  for (const [k, items] of Object.entries(blocks)) {
    const seen = new Set();
    // The object itself comes without its parent; where something in it points to it, it would be there a second time.
    blocks[k] = items.filter((x) => !seen.has(x.id) && seen.add(x.id)).map((x) => {
      if (k !== 'OBJECT') return bare(x);
      const out = bare(x, PLACE);
      if (ids.size) {
        const places = [x.collection, ...(x.links ?? [])].filter((id) => ids.has(id));
        if (places.length) out.places = places;
        if (out.parent) for (const key of ['parentInverse', 'parentType', 'parentVerts', 'parentBone']) if (x[key] !== undefined) out[key] = x[key];
      }
      return out;
    });
    for (const x of blocks[k]) {
      if (k !== 'OBJECT') { keys[x.id] = `${k}:${keyOf(JSON.stringify(x))}`; continue; }
      const { data, share, location, rotation, scale, ...rest } = x;
      void location; void rotation; void scale;
      keys[x.id] = `OBJECT:${keyOf(JSON.stringify(rest))}`;
      if (!data || typeof data !== 'object') continue;
      const name = share?.data;
      if (name && held.has(name)) { x.data = { $shared: name }; keys[`data:${x.id}`] = held.get(name); continue; }
      keys[`data:${x.id}`] = `${x.type}:${keyOf(JSON.stringify(data))}`;
      if (name) held.set(name, keys[`data:${x.id}`]);
    }
  }
  const collections = inside.map((c) => ({ ...bare(c), parent: c === item ? null : parentIds(c).find((id) => ids.has(id)) ?? item.id, parents: undefined }));
  if (!collections.length && !Object.keys(blocks).length) return null;
  return { blocks, ...(collections.length ? { collections } : {}), picked: [[kind, item.id]], keys };
}

/** The list blocks of a kind are in, to put one more into. */
const listOf = (doc, kind) => (kind === 'WORLD' ? worldsOf(doc) : (doc[ID_KINDS[kind].field] ??= []));

/**
 * Puts a pack into a document under new ids and free names. `reuse`: what an earlier asset brought is used again instead of copied once more: materials,
 * worlds, node groups, pictures and the data of objects, even when they were changed or renamed since; objects, collections and actions asked for
 * themselves are always new. Returns the things that were picked.
 */
export function unpackThing(doc, pack, { reuse = false, location = null } = {}) {
  const ids = new Map();
  const fresh = [];
  const asked = new Set(pack.picked.map(([, id]) => id));
  const kept = new Map();
  for (const [kind, items] of Object.entries(pack.blocks)) for (const x of items) {
    const anew = kind === 'OBJECT' ? asked.has(x.id) || x.places : kind === 'ACTION' && asked.has(x.id);
    const key = pack.keys?.[x.id];
    const same = reuse && key && !anew ? ID_KINDS[kind].list(doc).find((y) => y.assetKey === key) : null;
    if (same) { ids.set(x.id, same.id); kept.set(same.id, [kind, same]); continue; }
    ids.set(x.id, newId(kind === 'OBJECT' ? 'ob' : ID_KINDS[kind].stem ?? 'id'));
    fresh.push([kind, x, key, pack.keys?.[`data:${x.id}`]]);
    for (const name of Object.values(x.share ?? {})) if (!ids.has(name)) ids.set(name, newId('sh'));
  }
  for (const c of pack.collections ?? []) ids.set(c.id, newId('col'));
  const renamed = (x) => JSON.parse(JSON.stringify(x).replace(/"([^"\\]{1,64})"/g, (whole, word) => (ids.has(word) ? `"${ids.get(word)}"` : whole)));
  const made = new Map(kept);
  // Collections first: objects go into them.
  const names = new Set(doc.collections.map((c) => c.name));
  for (const c of pack.collections ?? []) {
    const col = renamed(c);
    col.parent ??= doc.activeCollection ?? rootCollection(doc).id;
    col.name = freeName(names, col.name);
    names.add(col.name);
    doc.collections.push(col);
    made.set(col.id, ['COLLECTION', col]);
  }
  const shared = new Map();
  for (const [kind, packed, key, dataKey] of fresh) {
    const x = renamed(packed);
    if (kind === 'OBJECT') {
      const { id, places, ...rest } = x;
      const o = addObject(doc, { ...rest, cache: {}, collection: places?.[0] ?? (pack.collections ? ids.get(pack.collections[0].id) : doc.activeCollection ?? rootCollection(doc).id) });
      o.id = id;
      o.assetKey = key;
      if (places?.length > 1) o.links = places.slice(1);
      const name = o.share?.data;
      const other = name && shared.get(name);
      if (other) o.data = other.data; else if (dataKey) {
        const there = reuse ? doc.objects.find((y) => y !== o && y.dataKey === dataKey && y.type === o.type && y.data) : null;
        if (there) { if (name) shared.set(name, there); delete o.share; shareWith(o, there); } else if (name) shared.set(name, o);
      }
      if (other && other.share?.data !== name) shareWith(o, other);
      if (dataKey) o.dataKey = dataKey;
      if (location && asked.has(packed.id)) o.location = [...location];
      made.set(id, [kind, o]);
      continue;
    }
    const list = listOf(doc, kind);
    x.name = freeName(list.map((y) => y.name), x.name ?? ID_KINDS[kind].en);
    if (key) x.assetKey = key;
    list.push(x);
    made.set(x.id, [kind, x]);
  }
  // Groups inside what came along are as the group of the same id is here.
  for (const [kind, group] of kept.values()) if (kind === 'NODETREE') syncGroupInstances(doc, group);
  relinkActions(doc);
  settleShared(doc);
  return pack.picked.map(([kind, id]) => (kind === 'NODETREE' ? doc.nodeGroups.find((g) => g.id === ids.get(id)) : made.get(ids.get(id))?.[1])).filter(Boolean);
}

/** A brush with the textures it paints with. */
export function packBrush(doc, brush) {
  const textures = (doc.textures ?? []).filter((x) => Object.values(brush.values).includes(x.id));
  const pack = textures.length ? packBlocks(doc, textures.map((x) => ['TEXTURE', x])) : null;
  if (pack) pack.keys = Object.fromEntries(Object.entries(pack.blocks).flatMap(([kind, items]) => items.map((x) => [x.id, `${kind}:${keyOf(JSON.stringify(bare(x)))}`])));
  const { meta, ...rest } = structuredClone(brush);
  void meta;
  return { brush: rest, ...(pack ? { pack } : {}) };
}
/** Puts a brush into the document, or finds the one the same asset brought before. */
export function unpackBrush(doc, asset, { reuse = false } = {}) {
  const key = `BRUSH:${asset.id}`;
  doc.brushes ??= [];
  const there = reuse && doc.brushes.find((b) => b.assetKey === key);
  if (there) return there;
  const brush = structuredClone(asset.brush);
  if (asset.pack) {
    const made = unpackThing(doc, asset.pack, { reuse });
    asset.pack.picked.forEach(([, id], i) => { for (const k of Object.keys(brush.values)) if (brush.values[k] === id) brush.values[k] = made[i]?.id ?? ''; });
  }
  const taken = new Set(doc.brushes.map((b) => b.id));
  let n = 1;
  while (taken.has(`brush_${n}`)) n++;
  Object.assign(brush, { id: `brush_${n}`, name: freeName(doc.brushes.filter((b) => b.mode === brush.mode).map((b) => b.name), brush.name), assetKey: key, meta: { author: asset.author ?? '', description: asset.description ?? '', catalog: '' } });
  doc.brushes.push(brush);
  return brush;
}
