// Copies of unsaved work, kept in the browser's own store while one works, so that nothing is lost
// when the program ends unexpectedly; the latest drawings of a browser; the parts of the user.
import { text } from './engine.js';

const open = () => new Promise((yes, no) => {
  const r = indexedDB.open('mydraftcad', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('work');
  r.onsuccess = () => yes(r.result);
  r.onerror = () => no(r.error);
});
const use = async (mode, fn) => {
  const db = await open();
  try { return await new Promise((yes, no) => { const t = db.transaction('work', mode); const r = fn(t.objectStore('work')); t.oncomplete = () => yes(r.result); t.onerror = t.onabort = () => no(t.error); }); } finally { db.close(); }
};
/** { time, list: [{ text, name, path }] } of the drawings that were not saved, or nothing. */
export const last = () => use('readonly', (s) => s.get('last')).catch(() => undefined);
export const put = (w) => use('readwrite', (s) => s.put(w, 'last')).catch((e) => console.warn('no recovery copy:', e));
export const drop = () => use('readwrite', (s) => s.delete('last')).catch(() => {});
/** A browser opens no file again by its place: the latest drawings are kept here themselves. */
const MOST = 8;
export const recents = () => use('readonly', (s) => s.get('recent')).then((l) => l ?? [], () => []);
const list = (change) => recents().then((l) => use('readwrite', (s) => s.put(change(l).slice(0, MOST), 'recent'))).catch((e) => console.warn('not remembered:', e));
export const remember = (name, words, data = null) => list((l) => [{ name, text: words, data, time: Date.now() }, ...l.filter((x) => x.name !== name)]);
export const unremember = (name) => list((l) => l.filter((x) => x.name !== name));
export const parts = () => use('readonly', (s) => s.get('parts')).then((l) => l ?? [], () => []);
export const keepParts = (l) => use('readwrite', (s) => s.put(l, 'parts')).catch((e) => console.warn('parts not kept:', e));

/** Keeps the drawings with changes every so many minutes, and once more when one is saved. */
export class Keepsake {
  constructor(app) { this.app = app; this.from = performance.now(); setInterval(() => this.tick(), 10000); }
  tick() {
    const a = this.app;
    if (!a.s.keepEvery || a.view === 'start' || a.tutorial.running || performance.now() - this.from < a.s.keepEvery * 60000) return;
    this.now();
  }
  now() {
    this.from = performance.now();
    const { state, paths } = this.app;
    const work = state.tabs.filter((t) => t.changed && !t.block).map((t) => ({ text: text('save', { id: t.id }), name: t.name, path: paths.get(t.id) }));
    work.push(...this.app.solid.copies());
    return work.length ? put({ time: Date.now(), list: work }) : drop();
  }
}
