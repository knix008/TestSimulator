// What several objects share: one mesh on many objects, one animation, one object in many scenes. While the document is open they hold the very
// same thing, so a change to one is a change to all. JSON has no such thing, so on paper each shared thing is written once and the other holders
// point to it: { $shared: id } for an object's data and animation, { $same: id } for an object, a collection or a world that another scene has too.
//
//   obj.share   { data: 'sh…', anim: 'sh…' }: the name of what it shares; absent when nothing is
const KEYS = ['data', 'anim'];
let count = 0;
const newShare = () => `sh${Date.now().toString(36)}${(count++).toString(36)}`;

/** Every object of every scene, each once. */
export function allObjects(doc) {
  const out = new Set(doc.objects);
  for (const s of doc.scenes ?? []) for (const o of s.state?.objects ?? []) out.add(o);
  return [...out];
}

/** The objects that hold the same thing as this one, itself too. */
export function usersOf(doc, obj, key = 'data') {
  const own = obj[key];
  if (own == null) return [obj];
  const id = obj.share?.[key];
  return allObjects(doc).filter((o) => o === obj || o[key] === own || (id && o.share?.[key] === id));
}

/** Gives `obj` the data (or animation) of `source`, the same one. */
export function shareWith(obj, source, key = 'data') {
  if (obj === source || source[key] == null) return false;
  source.share = { ...source.share, [key]: source.share?.[key] ?? newShare() };
  obj.share = { ...obj.share, [key]: source.share[key] };
  obj[key] = source[key];
  return true;
}

function forget(obj, key) {
  if (!obj.share?.[key]) return;
  const { [key]: _, ...rest } = obj.share;
  if (Object.keys(rest).length) obj.share = rest; else delete obj.share;
}

/** A copy of its own for one object. True when it did share. */
export function makeOwn(doc, obj, key = 'data') {
  const shared = usersOf(doc, obj, key).length > 1;
  if (shared) obj[key] = structuredClone(obj[key]);
  forget(obj, key);
  return shared;
}

/**
 * After an edit: where one holder got a new thing in place of the shared one, the others get it too. One that changed its kind, or let its
 * animation go, shares no more.
 */
export function settleShared(doc) {
  const groups = new Map();
  for (const o of allObjects(doc)) for (const key of KEYS) {
    const id = o.share?.[key];
    if (!id) continue;
    if (!groups.has(id)) groups.set(id, { key, list: [] });
    groups.get(id).list.push(o);
  }
  if (!groups.size) { delete doc._shared; return; }
  const before = doc._shared;
  const now = doc._shared = new Map();
  for (const [id, { key, list }] of groups) {
    const was = before?.get(id);
    const type = key === 'data' ? was?.type ?? list[0].type : null;
    const held = list.filter((o) => {
      const stays = o[key] != null && (type == null || o.type === type);
      if (!stays) forget(o, key);
      return stays;
    });
    if (held.length < 2) { for (const o of held) forget(o, key); continue; }
    const fresh = was ? held.find((o) => o[key] !== was.thing) : null;
    const thing = (fresh ?? held[0])[key];
    for (const o of held) o[key] = thing;
    now.set(id, { thing, type });
  }
}

/** A writer for one document: what to put in place of a value of this key. */
export function sharedWriter() {
  const seen = new Set();
  const first = (id) => { if (seen.has(id)) return false; seen.add(id); return true; };
  return (holder, key, value) => {
    if (key === 'objects' || key === 'collections') {
      if (!Array.isArray(value) || !value.length || !value.every((x) => x && typeof x.id === 'string')) return value;
      // The scene's own collection goes by the same name in every scene and is each scene's own.
      return value.map((x) => (x.id === 'col_root' || first(`${key}:${x.id}`) ? x : { $same: x.id }));
    }
    if (key === 'world' || key === 'worlds') {
      const once = (w) => (!w?.id || first(`world:${w.id}`) ? w : { $same: w.id });
      return Array.isArray(value) ? value.map(once) : once(value);
    }
    const id = holder.share?.[key];
    return id && value && typeof value === 'object' && !first(id) ? { $shared: id } : value;
  };
}
export const SHARED_KEYS = new Set([...KEYS, 'objects', 'collections', 'world', 'worlds']);

/** Puts back together what sharedWriter took apart: for a document just read, or one scene's state. */
export function joinShared(doc) {
  const states = [doc, ...(doc.scenes ?? []).map((s) => s.state).filter(Boolean)];
  for (const key of ['objects', 'collections']) {
    const whole = new Map();
    for (const s of states) for (const x of s[key] ?? []) if (x.$same === undefined && x.id !== 'col_root' && !whole.has(x.id)) whole.set(x.id, x);
    for (const s of states) if (s[key]) s[key] = s[key].map((x) => (x.$same === undefined ? x : whole.get(x.$same))).filter(Boolean);
  }
  const worlds = new Map();
  for (const w of [...states.map((s) => s.world), ...(doc.worlds ?? [])]) if (w?.id && !worlds.has(w.id)) worlds.set(w.id, w);
  const held = (w) => worlds.get(w?.$same ?? w?.id) ?? w;
  for (const s of states) if (s.world) s.world = held(s.world);
  if (doc.worlds) doc.worlds = doc.worlds.map(held);
  const things = new Map();
  const objects = allObjects(doc);
  for (const o of objects) for (const key of KEYS) {
    const id = o.share?.[key];
    if (id && o[key] && o[key].$shared === undefined && !things.has(id)) things.set(id, o[key]);
  }
  for (const o of objects) for (const key of KEYS) {
    const id = o.share?.[key];
    if (!id) continue;
    if (things.has(id)) o[key] = things.get(id); else { o[key] = null; forget(o, key); }
  }
  settleShared(doc);
  return doc;
}

/** New names for everything shared inside a copied scene, so that the copy shares within itself only. */
export function renameShares(state) {
  const names = new Map();
  for (const o of state.objects) for (const [key, id] of Object.entries(o.share ?? {})) {
    if (!names.has(id)) names.set(id, newShare());
    o.share[key] = names.get(id);
  }
  return state;
}
