// What the window last showed — the programs, the repositories and the icons — kept on this computer
// (IndexedDB: the icons are too much for localStorage). The next start paints it at once; the service's
// answer replaces it when it is there. Nothing is decided from it: every action asks the service.
const open = () => new Promise((resolve, reject) => {
  const r = indexedDB.open('mylauncher', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('start');
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
const REV = 1;

async function run(mode, work) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('start', mode);
      const r = work(tx.objectStore('start'));
      tx.oncomplete = () => resolve(r.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

/** { apps, sources, icons: [[key, data URL]] } or null. */
export async function readStart() {
  try { const c = await run('readonly', (s) => s.get('last')); return c && c.rev === REV ? c : null; } catch { return null; }
}

let timer = 0;
/** Soon, once for many changes. A running job is of its moment: it is not kept. */
export function keepStart(make, wait = 1500) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const { apps, sources, icons } = make();
    run('readwrite', (s) => s.put({ rev: REV, apps: apps.map((a) => ({ ...a, job: null })), sources, icons }, 'last')).catch(() => {});
  }, wait);
}
