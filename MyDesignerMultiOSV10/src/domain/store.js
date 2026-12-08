// What the user keeps between designs: uploaded pictures (IndexedDB: pictures are too large for
// localStorage) and the brand kit (colours, fonts, logos — small, in localStorage). Without
// IndexedDB (a test page) uploads live in memory for the run.

const DB_NAME = 'mydesigner';
const STORE = 'uploads';
const BRAND_KEY = 'mydesigner.brand';
const memory = new Map();
let dbPromise = null;

function db() {
  if (!globalThis.indexedDB) return Promise.resolve(null);
  dbPromise ??= new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  return dbPromise;
}

const run = async (mode, fn) => {
  const base = await db();
  if (!base) return fn(null);
  return new Promise((resolve, reject) => {
    const tx = base.transaction(STORE, mode);
    const result = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(result?.result ?? result);
    tx.onerror = () => reject(tx.error);
  });
};

/** Every upload, newest first: [{ id, name, src, natW, natH, at, kind }]. */
export async function listUploads() {
  const base = await db();
  if (!base) return [...memory.values()].sort((a, b) => b.at - a.at);
  const all = await run('readonly', (s) => s.getAll());
  return (all ?? []).sort((a, b) => b.at - a.at);
}

export async function addUpload(item) {
  const entry = { id: `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: Date.now(), kind: 'image', ...item };
  const base = await db();
  if (!base) memory.set(entry.id, entry); else await run('readwrite', (s) => s.put(entry));
  return entry;
}

export async function removeUpload(id) {
  const base = await db();
  if (!base) memory.delete(id); else await run('readwrite', (s) => s.delete(id));
}

export const BRAND_DEFAULT = { name: '', colors: [], headingFont: '', bodyFont: '', logos: [] };

export function loadBrand(storage = globalThis.localStorage) {
  try {
    const raw = JSON.parse(storage?.getItem(BRAND_KEY) ?? 'null') ?? {};
    return {
      name: typeof raw.name === 'string' ? raw.name : '',
      colors: Array.isArray(raw.colors) ? raw.colors.filter((c) => /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c)).slice(0, 40) : [],
      headingFont: typeof raw.headingFont === 'string' ? raw.headingFont : '',
      bodyFont: typeof raw.bodyFont === 'string' ? raw.bodyFont : '',
      logos: Array.isArray(raw.logos) ? raw.logos.filter((l) => l && typeof l.src === 'string').slice(0, 12) : [],
    };
  } catch {
    return { ...BRAND_DEFAULT };
  }
}

export function storeBrand(brand, storage = globalThis.localStorage) {
  try { storage?.setItem(BRAND_KEY, JSON.stringify(brand)); return true; } catch { return false; }
}
