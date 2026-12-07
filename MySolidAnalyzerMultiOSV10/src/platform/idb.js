// Tiny IndexedDB key/value store for the web build: file handles of recently
// used plans and the background image (any size — too big for localStorage).
const DB = 'mysolidanalyzer';
/** The database of an earlier version of the program; its entries move here when this one is made. */
const LEGACY_DB = ['my', '3d', 'maker'].join('');
const STORE = 'kv';

/** Copies every entry of the earlier version's store (if there is one) into `db`, then deletes it. */
async function adoptLegacy(db) {
  const names = await globalThis.indexedDB.databases?.().catch(() => null);
  if (names && !names.some((x) => x.name === LEGACY_DB)) return;
  const old = await new Promise((resolve) => {
    const request = indexedDB.open(LEGACY_DB);
    // Not there (it is being made now): give it up.
    request.onupgradeneeded = () => request.transaction.abort();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
  if (!old) { indexedDB.deleteDatabase(LEGACY_DB); return; }
  try {
    if (!old.objectStoreNames.contains(STORE)) return;
    const entries = await new Promise((resolve, reject) => {
      const store = old.transaction(STORE, 'readonly').objectStore(STORE);
      const keys = store.getAllKeys();
      const values = store.getAll();
      values.onsuccess = () => resolve(keys.result.map((k, i) => [k, values.result[i]]));
      values.onerror = () => reject(values.error);
    });
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      for (const [k, v] of entries) transaction.objectStore(STORE).put(v, k);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    old.close();
  }
  indexedDB.deleteDatabase(LEGACY_DB);
}

function open() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) return reject(new Error('IndexedDB is not available'));
    const request = indexedDB.open(DB, 1);
    let made = false;
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE); made = true; };
    request.onsuccess = () => {
      const db = request.result;
      if (!made) return resolve(db);
      // The first time: what an earlier version stored comes along.
      return adoptLegacy(db).catch(() => {}).then(() => resolve(db));
    };
    request.onerror = () => reject(request.error);
    return undefined;
  });
}

async function run(mode, action) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export const idbGet = (key) => run('readonly', (store) => store.get(key));
export const idbSet = (key, value) => run('readwrite', (store) => store.put(value, key));
export const idbDelete = (key) => run('readwrite', (store) => store.delete(key));
