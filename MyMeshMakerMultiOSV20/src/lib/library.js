// The library: every model made or opened, kept across restarts in the
// browser's own database (IndexedDB — the desktop app's web view has it
// too). Items: { id, name, kind, format, bytes, thumb, modelName, elapsed,
// device, fromImage, task, prompt, star, at }.
const DB = 'mymeshmaker-library';
const STORE = 'items';
export const MAX_ITEMS = 300;

let opening = null;
const memory = new Map();          // without IndexedDB (private windows, tests)

function open() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  opening ||= new Promise((resolve) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  return opening;
}

async function run(mode, fn) {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function loadLibrary() {
  const list = (await run('readonly', (s) => s.getAll())) || [...memory.values()];
  return list.sort((a, b) => b.at - a.at);
}

export async function putItem(item) {
  if (!(await open())) memory.set(item.id, item);
  else await run('readwrite', (s) => s.put(item));
  return item;
}

export async function removeItems(ids) {
  for (const id of ids) memory.delete(id);
  await run('readwrite', (s) => { for (const id of ids) s.delete(id); });
}

// The oldest items beyond the limit; starred ones always stay.
export function overLimit(list, max = MAX_ITEMS) {
  const extra = list.length - max;
  if (extra <= 0) return [];
  return [...list].filter((x) => !x.star).sort((a, b) => a.at - b.at).slice(0, extra).map((x) => x.id);
}

export function searchItems(list, { text = '', filter = 'all' } = {}) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((h) => {
    if (filter === 'star' && !h.star) return false;
    if (filter === 'made' && h.kind === 'model') return false;
    if (filter === 'opened' && h.kind !== 'model') return false;
    const hay = `${h.name} ${h.prompt || ''} ${h.modelName || ''} ${h.fromImage || ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
