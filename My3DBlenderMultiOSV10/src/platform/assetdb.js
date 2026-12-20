// Where the user's own library lies: in the program's own database, which on the desktop is in the program's own data folder. An asset is kept as its
// text, so that a library with large pictures in it is as large as the disk allows and one asset is written without the others.
//
// A place for a library is { read(), write({ put, drop, catalogs }), free() }: rows { id, n, text } in the order of n, the catalogs as text. What one
// write() gets is kept whole or not at all.
const NAME = 'my3d-assets';
const done = (ask) => new Promise((resolve, reject) => { ask.onsuccess = () => resolve(ask.result); ask.onerror = () => reject(ask.error); });

export function assetDatabase(factory = globalThis.indexedDB, name = NAME) {
  let opened = null;
  const database = () => (opened ??= new Promise((resolve, reject) => {
    const ask = factory.open(name, 1);
    ask.onupgradeneeded = () => { ask.result.createObjectStore('assets', { keyPath: 'id' }); ask.result.createObjectStore('about'); };
    ask.onsuccess = () => { const db = ask.result; const forget = () => { opened = null; }; db.onclose = forget; db.onversionchange = () => { db.close(); forget(); }; resolve(db); };
    ask.onerror = () => { opened = null; reject(ask.error); };
    ask.onblocked = () => { opened = null; reject(new Error('blocked')); };
  }));
  return {
    async read() {
      const work = (await database()).transaction(['assets', 'about']);
      const [rows, catalogs] = await Promise.all([done(work.objectStore('assets').getAll()), done(work.objectStore('about').get('catalogs'))]);
      return { rows: rows.sort((a, b) => a.n - b.n), catalogs: catalogs ?? null };
    },
    async write({ put = [], drop = [], catalogs = null }) {
      const work = (await database()).transaction(['assets', 'about'], 'readwrite', { durability: 'strict' });
      const end = new Promise((resolve, reject) => { work.oncomplete = resolve; work.onabort = () => reject(work.error ?? new Error('aborted')); });
      const assets = work.objectStore('assets');
      try {
        for (const id of drop) assets.delete(id);
        for (const row of put) assets.put(row);
        if (catalogs !== null) work.objectStore('about').put(catalogs, 'catalogs');
      } catch (error) { end.catch(() => {}); work.abort(); throw error; }
      await end;
    },
    /** About how many more bytes there is room for. */
    async free() { try { const { quota, usage } = await navigator.storage.estimate(); return quota - usage; } catch { return Infinity; } },
    /** Asks that the library is not thrown away when the disk gets full. */
    lasting() { try { navigator.storage.persist?.().catch(() => {}); } catch { /* not everywhere */ } },
  };
}
