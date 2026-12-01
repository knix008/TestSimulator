// Storage behind Version History and co-authoring, one API for the desktop (Rust: db.rs /
// collab.rs, Architecture.md §4) and the web build (IndexedDB "myspeechmaster-collab" +
// BroadcastChannel "myspeech-collab" between tabs).
//
//   library (DB) versions:  dbVersions(id) · dbVersionLoad(id, revision) · dbAddVersion (web)
//   local autosaved versions: localVersions(docId) · localVersionSave(docId, bundle, meta) · localVersionLoad · localVersionDelete
//   co-authoring:           head(id) · presence(beat) · users() · announce(msg) / onAnnounce(fn)
import * as P from '../io/platform.js';
import { settings } from '../core/settings.js';

export const LOCAL_KEEP = 30;
export const VERSIONS_KEEP = 100;
export const PRESENCE_ALIVE = 30; // seconds

/**
 * Stored library bytes → bundle. The desktop answers db_load / db_version_load with a bundle
 * ("MSPB"), the web stores the packed .myspeech; either may instead be an encrypted .myspeech
 * (Encrypt with Password): it is decrypted with `password`, else the password is asked for.
 * null = the password question was cancelled.
 */
export async function openStored(bytes, { title = '', password = null, remember = true } = {}) {
  const { isEncrypted, decryptBytes } = await import('./crypto.js');
  if (isEncrypted(bytes)) {
    let plain = null;
    if (password) { try { plain = await decryptBytes(bytes, password); } catch { plain = null; } }
    if (!plain) plain = await (await import('./protect.js')).decryptIfNeeded(bytes, title, { remember });
    if (!plain) return null;
    bytes = plain;
  }
  const isBundle = bytes[0] === 0x4d && bytes[1] === 0x53 && bytes[2] === 0x50 && bytes[3] === 0x42; // MSPB
  return isBundle ? bytes : P.unpackBytes(bytes);
}

export const dbConfig = () => { const c = settings.get('db') || {}; return { ...c, port: c.port ? Number(c.port) : null }; };
const toU8 = (r) => (r instanceof Uint8Array ? r : r instanceof ArrayBuffer ? new Uint8Array(r) : new Uint8Array(r || []));

// ── web: IndexedDB of our own (the shared "myspeechmaster" database belongs to platform.js) ──
let _db = null;
function idb() {
  if (_db) return _db;
  _db = new Promise((resolve, reject) => {
    const req = indexedDB.open('myspeechmaster-collab', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('versions')) db.createObjectStore('versions', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('presence')) db.createObjectStore('presence', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('users')) db.createObjectStore('users', { keyPath: 'name' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return _db;
}
async function all(store) { const db = await idb(); return new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result || []); r.onerror = () => rej(r.error); }); }
async function get(store, key) { const db = await idb(); return new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).get(key); r.onsuccess = () => res(r.result || null); r.onerror = () => rej(r.error); }); }
async function put(store, value) { const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(value); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); }
async function del(store, key) { const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).delete(key); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); }

// ── library (DB) versions ──
export async function dbVersions(id) {
  if (P.isDesktop) return P.invoke('db_versions', { config: dbConfig(), id });
  return (await all('versions')).filter((v) => v.scope === 'db' && v.doc === id).map(({ data, key, scope, doc, ...v }) => v).sort((a, b) => b.revision - a.revision);
}
/** A version as a bundle. */
export async function dbVersionLoad(id, revision, { password = null, title = '' } = {}) {
  let raw;
  if (P.isDesktop) raw = toU8(await P.invoke('db_version_load', { config: dbConfig(), id, revision }));
  else {
    const v = await get('versions', `db:${id}:${revision}`);
    if (!v) throw new Error('version not found');
    raw = v.data;
  }
  const bundle = await openStored(raw, { password, title, remember: false });
  if (!bundle) throw new Error('cancelled');
  return bundle;
}
/** Web: library.js records every library save here (the desktop does it in db.rs). */
export async function dbAddVersion(id, revision, { author, title, packed }) {
  await put('versions', { key: `db:${id}:${revision}`, scope: 'db', doc: id, revision, author, title, saved: Math.floor(Date.now() / 1000), size: packed.length, data: packed });
  const old = (await all('versions')).filter((v) => v.scope === 'db' && v.doc === id && v.revision <= revision - VERSIONS_KEEP);
  for (const v of old) await del('versions', v.key);
}
export async function dbDropVersions(id) {
  if (P.isDesktop) return;
  for (const v of (await all('versions')).filter((x) => x.scope === 'db' && x.doc === id)) await del('versions', v.key);
}

// ── local autosaved versions (files / unsaved documents) ──
export async function localVersions(docId) {
  if (P.isDesktop) return P.invoke('local_version_list', { doc: docId });
  return (await all('versions')).filter((v) => v.scope === 'local' && v.doc === docId).map(({ data, key, scope, doc, ...v }) => v).sort((a, b) => b.time - a.time);
}
export async function localVersionSave(docId, bundle, { title = '', author = '', reason = 'autosave' } = {}) {
  if (P.isDesktop) return P.invokeRaw('local_version_save', bundle, { doc: docId, title, author, reason });
  const list = await localVersions(docId);
  let time = Date.now();
  while (list.some((v) => v.time === time)) time++;
  const packed = await P.packBundle(bundle);
  const v = { id: String(time), time, title, author, reason, size: packed.length };
  await put('versions', { key: `local:${docId}:${time}`, scope: 'local', doc: docId, ...v, data: packed });
  for (const o of [v, ...list].slice(LOCAL_KEEP)) await del('versions', `local:${docId}:${o.id}`);
  return v;
}
export async function localVersionLoad(docId, id) {
  if (P.isDesktop) return toU8(await P.invoke('local_version_load', { doc: docId, id }));
  const v = await get('versions', `local:${docId}:${id}`);
  if (!v) throw new Error('version not found');
  return P.unpackBytes(v.data);
}
export async function localVersionDelete(docId, id) {
  if (P.isDesktop) return P.invoke('local_version_delete', { doc: docId, id });
  return del('versions', `local:${docId}:${id}`);
}

// ── co-authoring ──
/** { revision, updated, editor, deleted } of a library deck. */
export async function head(id) {
  if (P.isDesktop) return P.invoke('db_head', { config: dbConfig(), id });
  const r = await P.idbGet('library', id);
  if (!r) throw new Error('not found');
  return { revision: r.revision, updated: Math.floor(r.updated), editor: r.editor || r.owner || '', deleted: !!r.deleted };
}
/** Heartbeat (beat = { deck, session, name, color, slide, leave }) → the other people present. */
export async function presence(beat) {
  if (P.isDesktop) return P.invoke('db_presence', { config: dbConfig(), beat });
  const now = Math.floor(Date.now() / 1000);
  const key = `${beat.deck}:${beat.session}`;
  if (beat.leave) await del('presence', key);
  else await put('presence', { key, deck: beat.deck, session: beat.session, name: beat.name, color: beat.color, slide: beat.slide, beat: now });
  const rows = await all('presence');
  for (const r of rows) if (r.beat < now - 3600) await del('presence', r.key);
  return rows.filter((r) => r.deck === beat.deck && r.session !== beat.session && r.beat >= now - PRESENCE_ALIVE && r.key !== key).map(({ key: _k, deck: _d, ...r }) => r).sort((a, b) => a.name.localeCompare(b.name));
}
export async function users() {
  if (P.isDesktop) return P.invoke('db_users', { config: dbConfig() });
  return (await all('users')).sort((a, b) => a.name.localeCompare(b.name));
}
export async function touchUser(name) {
  if (P.isDesktop || !name) return;
  const u = await get('users', name);
  await put('users', { name, color: u?.color || '', seen: Math.floor(Date.now() / 1000) });
}

// ── tabs of the web build tell each other at once (the desktop polls the database) ──
let _bc = null;
export function announce(msg) {
  try { if (!_bc) _bc = new BroadcastChannel('myspeech-collab'); _bc.postMessage(msg); } catch { /* no channel */ }
}
export function onAnnounce(fn) {
  try {
    const ch = new BroadcastChannel('myspeech-collab');
    ch.addEventListener('message', (e) => fn(e.data));
    return () => ch.close();
  } catch { return () => {}; }
}
