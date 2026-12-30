// Copies of documents not saved yet, kept in the browser's own store (IndexedDB) while the program runs.
const open = () => new Promise((done, fail) => { const r = indexedDB.open('myhanguldocs', 1); r.onupgradeneeded = () => r.result.createObjectStore('drafts', { keyPath: 'key' }); r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error); });
let db = null;
async function act(mode, fn) { db ??= open(); const s = (await db).transaction('drafts', mode).objectStore('drafts'); return new Promise((done, fail) => { const r = fn(s); r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error); }); }
const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** Keeps the document as it is now; `bytes()` makes its file. */
export async function keep(doc, bytes) { const b = await bytes(); doc.draft = `${RUN}.${doc.id}`; await act('readwrite', (s) => s.put({ key: doc.draft, name: doc.name, path: doc.path ?? null, format: doc.format, kind: doc.kind, time: Date.now(), bytes: b })); }
export function remove(doc) { if (!doc.draft) return; const key = doc.draft; doc.draft = null; forget(key).catch(() => {}); }
export const forget = (key) => act('readwrite', (s) => s.delete(key));
/** What earlier runs left. */
export const list = async () => (await act('readonly', (s) => s.getAll())).filter((x) => !x.key.startsWith(`${RUN}.`));
