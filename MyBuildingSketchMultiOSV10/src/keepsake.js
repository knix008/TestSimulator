// A copy of unsaved work, kept in the browser's own store while one works, so that nothing is lost
// when the program ends unexpectedly.
const open = () => new Promise((yes, no) => {
  const r = indexedDB.open('mybuildingsketch', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('work');
  r.onsuccess = () => yes(r.result);
  r.onerror = () => no(r.error);
});
const use = async (mode, fn) => {
  const db = await open();
  try { return await new Promise((yes, no) => { const t = db.transaction('work', mode); const r = fn(t.objectStore('work')); t.oncomplete = () => yes(r.result); t.onerror = t.onabort = () => no(t.error); }); } finally { db.close(); }
};
/** { text, name, time, path, saved } of the last work, or nothing. */
export const last = () => use('readonly', (s) => s.get('last')).catch(() => undefined);
export const put = (w) => use('readwrite', (s) => s.put(w, 'last')).catch((e) => console.warn('no recovery copy:', e));
/** A browser opens no file again by its place: the latest buildings are kept here themselves. */
const MOST = 8;
export const recents = () => use('readonly', (s) => s.get('recent')).then((l) => l ?? [], () => []);
const list = (change) => recents().then((l) => use('readwrite', (s) => s.put(change(l).slice(0, MOST), 'recent'))).catch((e) => console.warn('not remembered:', e));
export const remember = (name, text) => list((l) => [{ name, text, time: Date.now() }, ...l.filter((x) => x.name !== name)]);
export const unremember = (name) => list((l) => l.filter((x) => x.name !== name));
export const drop = () => use('readwrite', (s) => s.delete('last')).catch(() => {});

/** Keeps the work of the program every so many minutes, and once more when it is saved. */
export class Keepsake {
  constructor(app) { this.app = app; this.from = performance.now(); setInterval(() => this.tick(), 10000); }
  tick() {
    const a = this.app;
    if (!a.s.keepEvery || a.saved || a.view === 'start' || a.tutorial.running) return;
    if (performance.now() - this.from < a.s.keepEvery * 60000) return;
    this.now();
  }
  now(saved = false) {
    this.from = performance.now();
    return put({ text: this.app.textOf(), name: this.app.state.name, time: Date.now(), path: this.app.path, saved });
  }
}
