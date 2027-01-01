// A key-value store of this browser (or of the program's web view): recovered documents, file
// handles, the user's own templates. One database a name, as wordtools.js keeps its own.
export function kv(name) {
  let opened = null;
  const db = () => (opened ??= new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('no storage')); return; }
    const req = indexedDB.open(`myomnidocs-${name}`, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('items')) req.result.createObjectStore('items'); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
  const run = async (mode, fn) => {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction('items', mode);
      const req = fn(tx.objectStore('items'));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('storage full'));
    });
  };
  return {
    get: (key) => run('readonly', (s) => s.get(key)),
    set: (key, value) => run('readwrite', (s) => s.put(value, key)),
    remove: (key) => run('readwrite', (s) => s.delete(key)),
    keys: () => run('readonly', (s) => s.getAllKeys()),
    async entries() {
      const out = [];
      for (const key of await this.keys()) { const value = await this.get(key); if (value !== undefined) out.push([key, value]); }
      return out;
    },
  };
}

/** Text kept as JSON in the page's storage (small lists); a broken value is the fallback. */
export function jsonItem(key, fallback) {
  return {
    load() { try { return JSON.parse(globalThis.localStorage?.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; } },
    save(value) { try { globalThis.localStorage?.setItem(key, JSON.stringify(value)); return true; } catch { return false; } },
  };
}

export const when = (at, language) => new Date(at).toLocaleString(language === 'ko' ? 'ko-KR' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' });
