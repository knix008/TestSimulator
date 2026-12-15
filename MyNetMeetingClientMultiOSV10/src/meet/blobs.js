// Files this window keeps for itself between visits (a video background), in the browser's own
// database: too large for the settings in localStorage.

const NAME = 'mynetmeeting.files';

function open() {
  return new Promise((resolve, reject) => {
    const db = globalThis.indexedDB?.open(NAME, 1);
    if (!db) { reject(new Error('files.noStore')); return; }
    db.onupgradeneeded = () => db.result.createObjectStore('files');
    db.onsuccess = () => resolve(db.result);
    db.onerror = () => reject(db.error);
  });
}

async function ask(mode, run) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('files', mode);
      const request = run(tx.objectStore('files'));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export const putFile = (key, blob) => ask('readwrite', (s) => s.put(blob, key));
export const getFile = (key) => ask('readonly', (s) => s.get(key)).then((v) => v ?? null, () => null);
export const dropFile = (key) => ask('readwrite', (s) => s.delete(key)).catch(() => {});
