// The user's own library, kept on this computer by the program itself: its assets, and the catalogs they are in. All of it is held here, so that it is
// read at once; what changes is written behind it (platform/assetdb.js). Assets are kept at once; edits of catalogs wait until they are saved, with the
// project or by themselves. An asset in the list is never changed in place: one that changed is another object, by which it is known what to write.
import { newCatalogId } from '../core/assetcatalogs.js';
import { newId } from '../core/doc.js';
import { assetDatabase } from '../platform/assetdb.js';

// Where earlier versions kept all of it, in one piece with room for about 5 MB.
const LIBRARY_KEY = 'my3d.assetLibrary';
const CATALOGS_KEY = 'my3d.assetCatalogs';
const OLD_ROOM = 5e6;

/** The list a text holds; null when it cannot be read. */
const listIn = (text) => { try { const v = JSON.parse(text ?? '[]'); return Array.isArray(v) ? v : null; } catch { return null; } };
const catalogsIn = (text) => (listIn(text) ?? []).filter((c) => c?.id && typeof c.path === 'string');

/** The old place as a place for a library, for where there is no database. */
export const oldPlace = (storage) => {
  const rows = () => (listIn(storage.getItem(LIBRARY_KEY)) ?? []).map((a, n) => ({ id: a.id, n, text: JSON.stringify(a) }));
  return {
    async read() { return { rows: rows(), catalogs: storage.getItem(CATALOGS_KEY) }; },
    async write({ put = [], drop = [], catalogs = null }) {
      const was = [LIBRARY_KEY, CATALOGS_KEY].map((k) => storage.getItem(k));
      const gone = new Set([...drop, ...put.map((r) => r.id)]);
      try {
        storage.setItem(LIBRARY_KEY, `[${[...rows().filter((r) => !gone.has(r.id)), ...put].sort((a, b) => a.n - b.n).map((r) => r.text).join()}]`);
        if (catalogs !== null) storage.setItem(CATALOGS_KEY, catalogs);
      } catch (error) { [LIBRARY_KEY, CATALOGS_KEY].forEach((k, i) => { if (was[i] === null) storage.removeItem(k); else storage.setItem(k, was[i]); }); throw error; }
    },
    async free() { return OLD_ROOM - [LIBRARY_KEY, CATALOGS_KEY].reduce((n, k) => n + (storage.getItem(k)?.length ?? 0), 0); },
  };
};

/** Puts catalogs among others: one whose path is there already is that one. Returns the ids that became others. */
function joinCatalogs(list, more) {
  const ids = new Map();
  for (const c of more) {
    const there = list.find((x) => x.path === c.path);
    if (there) { if (there.id !== c.id) ids.set(c.id, there.id); continue; }
    const id = list.some((x) => x.id === c.id) ? newCatalogId() : c.id;
    if (id !== c.id) ids.set(c.id, id);
    list.push({ ...c, id });
  }
  return ids;
}

/**
 * Takes what an earlier version kept over into `place`. The old copy goes only after the new one was read back and is the same, word for word; when
 * anything goes wrong it stays where it is, and the new place is as it was. Returns false then.
 */
async function takeOver(storage, place) {
  const texts = [LIBRARY_KEY, CATALOGS_KEY].map((k) => storage.getItem(k));
  if (texts.every((x) => x === null)) return true;
  const old = listIn(texts[0]);
  // What cannot be read is nobody's to throw away.
  if (!old || !listIn(texts[1])) return false;
  const { rows, catalogs } = await place.read();
  const list = catalogsIn(catalogs);
  const ids = joinCatalogs(list, catalogsIn(texts[1]));
  const there = new Map(rows.map((r) => [r.id, r.text]));
  let n = rows.at(-1)?.n ?? -1;
  const put = [];
  for (const a of old) {
    if (!a || typeof a !== 'object') continue;
    const moved = ids.has(a.catalog) ? { ...a, catalog: ids.get(a.catalog) } : a;
    if (a.id && there.get(a.id) === JSON.stringify(moved)) continue;
    const id = a.id && !there.has(a.id) ? a.id : newId('asset');
    const text = JSON.stringify({ ...moved, id });
    there.set(id, text);
    put.push({ id, n: ++n, text });
  }
  const about = JSON.stringify(list);
  await place.write({ put, catalogs: about });
  const back = await place.read();
  const found = new Map(back.rows.map((r) => [r.id, r.text]));
  if (back.catalogs !== about || put.some((r) => found.get(r.id) !== r.text)) { await place.write({ drop: put.map((r) => r.id), catalogs: catalogs ?? '[]' }); return false; }
  storage.removeItem(LIBRARY_KEY);
  storage.removeItem(CATALOGS_KEY);
  return true;
}

/** `storage`: where earlier versions kept it. `place`: where it is kept now, or null to leave it there. */
export function createAssetStore(storage, place = null) {
  let disk = place ?? oldPlace(storage);
  let list = [];
  let catalogs = [];
  let saved = '[]';
  // What is written: the list, the rows its assets are in, and the catalogs.
  let kept = { list, rows: new Map(), catalogs: '[]' };
  let wanted = null;
  let room = Infinity;
  let open = false;
  let working = null;
  let rev = 0;
  // The texts of assets on their way to the disk.
  const texts = new Map();
  const textOf = (a) => { let s = texts.get(a); if (s === undefined) texts.set(a, (s = JSON.stringify(a))); return s; };
  const isKept = (a) => kept.rows.get(a.id)?.asset === a;
  const changed = () => { rev++; store.onChange?.(); };

  const take = ({ rows, catalogs: text }) => {
    const held = new Map();
    // What did not change stays the object it is.
    for (const r of rows) { const was = kept.rows.get(r.id); held.set(r.id, { n: r.n, size: r.text.length, asset: was && was.size === r.text.length && JSON.stringify(was.asset) === r.text ? was.asset : JSON.parse(r.text) }); }
    kept = { list: [...held.values()].map((x) => x.asset), rows: held, catalogs: JSON.stringify(catalogsIn(text)) };
  };
  async function begin() {
    if (place) {
      let ok = false;
      let read = null;
      try { ok = await takeOver(storage, place); } catch { /* it stays in the old place */ }
      try { read = await place.read(); } catch { /* no database here */ }
      // Without a database, or with no room in it for what is in the old place, all stays as it was.
      const behind = !ok && listIn(storage.getItem(LIBRARY_KEY))?.length > 0;
      if (!read || (behind && !read.rows.length)) disk = oldPlace(storage); else { take(read); store.leftBehind = behind; }
    }
    if (disk !== place) take(await disk.read());
    room = await disk.free();
    // What was added while this was being read is behind it.
    const early = list;
    const ids = new Map();
    if (catalogs.length) { const all = JSON.parse(kept.catalogs); for (const [a, b] of joinCatalogs(all, catalogs)) ids.set(a, b); catalogs = all; } else catalogs = JSON.parse(kept.catalogs);
    saved = kept.catalogs;
    if (wanted !== null) wanted = saved = JSON.stringify(catalogs);
    list = early.length ? [...kept.list, ...early.filter((a) => !kept.rows.has(a.id)).map((a) => (ids.has(a.catalog) ? { ...a, catalog: ids.get(a.catalog) } : a))] : kept.list;
    open = true;
    changed();
  }
  async function write() {
    if (!open) await store.ready;
    while (list !== kept.list || wanted !== null) {
      const [next, about] = [list, wanted];
      wanted = null;
      const rows = new Map();
      const put = [];
      let n = -1;
      for (const a of next) {
        const was = kept.rows.get(a.id);
        n = was && was.n > n ? was.n : n + 1;
        if (was?.asset === a && was.n === n) { rows.set(a.id, was); continue; }
        const text = textOf(a);
        rows.set(a.id, { n, size: text.length, asset: a });
        put.push({ id: a.id, n, text });
      }
      const drop = [...kept.rows.keys()].filter((id) => !rows.has(id));
      try {
        if (put.length || drop.length || about !== null) await disk.write({ put, drop, catalogs: about });
        kept = { list: next, rows, catalogs: about ?? kept.catalogs };
        for (const a of [...texts.keys()]) if (isKept(a) || !list.includes(a)) texts.delete(a);
        if (put.length) disk.lasting?.();
        room = await disk.free();
      } catch (error) {
        // What is shown is what is kept; catalogs stay as they are, not saved.
        list = kept.list;
        saved = kept.catalogs;
        wanted = null;
        texts.clear();
        changed();
        store.onTrouble?.(error);
      }
    }
  }
  const behind = () => (working ??= Promise.resolve().then(write).finally(() => { working = null; }));
  const store = {
    /** Changes with everything that is kept here: what is drawn from it can tell whether it is still right. */
    get rev() { return rev; },
    list: () => list,
    /** False when there is no room; nothing has changed then. Should the disk refuse it later, `onTrouble(error)` is told and the list is as it was. */
    save(next) {
      const more = next.reduce((n, a) => n + (isKept(a) ? 0 : textOf(a).length - (kept.rows.get(a.id)?.size ?? 0)), 0);
      if (more > 0 && more > room) { for (const a of [...texts.keys()]) if (!list.includes(a)) texts.delete(a); return false; }
      list = next;
      rev++;
      behind();
      return true;
    },
    catalogs: () => catalogs,
    unsaved: () => JSON.stringify(catalogs) !== saved,
    changed() { rev++; },
    saveCatalogs() { const text = JSON.stringify(catalogs); if (text.length > room) return false; if (text === saved) return true; wanted = saved = text; rev++; behind(); return true; },
    /** Reads what another window kept. Edits of catalogs that are not saved stay. */
    async reload() {
      await store.settled();
      let read;
      try { read = await disk.read(); } catch (error) { store.onTrouble?.(error); return; }
      // Something was kept in the meantime: that is newer than what was read.
      if (working || list !== kept.list) return;
      const edited = store.unsaved();
      const was = kept.catalogs;
      take(read);
      list = kept.list;
      if (!edited) { if (was !== kept.catalogs) catalogs = JSON.parse(kept.catalogs); saved = kept.catalogs; }
      changed();
    },
    /** When everything is on the disk. */
    async settled() { await store.ready; while (working) await working; },
    /** Whether assets of an earlier version could not be taken over: they are still in the old place. */
    leftBehind: false,
    onChange: null,
    onTrouble: null,
  };
  store.ready = begin();
  return store;
}

const browser = { getItem: (k) => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v), removeItem: (k) => localStorage.removeItem(k) };
const nothing = { getItem: () => null, setItem() {}, removeItem() {} };
export const userStore = createAssetStore(typeof localStorage === 'undefined' ? nothing : browser, typeof indexedDB === 'undefined' ? null : assetDatabase());
export const userLibrary = () => userStore.list();
