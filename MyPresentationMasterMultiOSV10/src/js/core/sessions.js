// Open documents (tabs). Each document is a session: its doc, media, undo history, selection,
// current slide, view, file path, DB binding, dirty flag and recovery id. The active session's
// fields live in `store` (so every module keeps using store.doc …); an inactive session keeps
// them in `session.state`. DOM-free (tested in Node): the tab strip is editor/docTabs.js.
import { Emitter, uid } from './util.js';
import { store, Store } from './store.js';

let nextNo = 1;

export class Session {
  constructor(state = null) {
    this.id = uid('tab');
    this.no = nextNo++;          // "Untitled 3" numbering
    this.state = state;          // null while active (the fields are in the store)
    this.origin = 'blank';       // blank | file | built | library | recovery | copy
    this.view = null;            // { zoom, fitMode, scrollLeft, scrollTop } saved by the UI on switch
  }
  get active() { return sessions.active === this; }
  /** A field of this document, whether it is active or not. */
  get(k) { return this.active ? store[k] : this.state?.[k]; }
  get doc() { return this.get('doc'); }
  get dirty() { return !!this.get('dirty'); }
  get filePath() { return this.get('filePath'); }
  get dbRef() { return this.get('dbRef'); }
  get recoveryId() { return this.get('recoveryId'); }
  get media() { return this.get('media'); }
  get history() { return this.get('history'); }
  /** Set fields (works for inactive documents too, e.g. a save that ends after a tab switch). */
  patch(fields) {
    if (this.active) Object.assign(store, fields); else Object.assign(this.state, fields);
    if ('dirty' in fields && this.active) store.emit('dirty', store.dirty);
    sessions.emit('tabs');
  }
}

const baseName = (p) => String(p || '').split(/[\\/]/).pop();
const samePath = (a, b) => !!a && !!b && String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase();

function revokeMedia(media) {
  if (!media || typeof URL === 'undefined' || !URL.revokeObjectURL) return;
  for (const m of media.values()) if (m.url) { try { URL.revokeObjectURL(m.url); } catch { /* */ } }
}

class Sessions extends Emitter {
  constructor() {
    super();
    this.list = [];
    this.active = null;
  }

  get count() { return this.list.length; }
  indexOf(s) { return this.list.indexOf(s); }
  byId(id) { return this.list.find((s) => s.id === id) || null; }
  findByPath(path) { return this.list.find((s) => samePath(s.filePath, path) || samePath(s.get('pptxSource'), path)) || null; }
  findByDb(id) { return this.list.find((s) => s.dbRef && s.dbRef.id === id) || null; }
  dirtyList() { return this.list.filter((s) => s.doc && s.dirty); }

  /** Tab title: document title, else the file name, else "Untitled n". */
  titleOf(s, untitled = 'Untitled') {
    const d = s.doc;
    if (!d) return untitled;
    return d.title || baseName(s.filePath) || `${untitled} ${s.no}`;
  }

  /** An untouched blank document (or an empty slot) — opening a file replaces it. */
  isUntouched(s) {
    if (!s) return false;
    if (!s.doc) return true;
    return s.origin === 'blank' && !s.dirty && !s.filePath && !s.dbRef && !s.history?.canUndo?.() && !s.get('pptxSource');
  }

  /** The store's current document becomes a session (when there is none yet). */
  adopt() {
    if (this.active) return this.active;
    const s = new Session(null);
    this.list.push(s);
    this.active = s;
    this.emit('tabs');
    return s;
  }

  /**
   * The session a document about to be opened goes into: the active one when it is empty or an
   * untouched blank document, else a new tab right of the active one (made active).
   */
  forOpen({ replaceUntouched = true } = {}) {
    if (!this.active) return this.adopt();
    if (!this.active.doc) return this.active;
    if (replaceUntouched && this.isUntouched(this.active)) return this.active;
    return this.create();
  }

  /** A new empty session (store.doc === null until something is loaded), active by default. */
  create({ activate = true, at = null } = {}) {
    const s = new Session(Store.freshState());
    const i = at ?? (this.active ? this.indexOf(this.active) + 1 : this.list.length);
    this.list.splice(Math.max(0, Math.min(this.list.length, i)), 0, s);
    if (activate) this.activate(s); else this.emit('tabs');
    return s;
  }

  /** Make `s` the active document: its fields move into the store and every view re-renders. */
  activate(s, { force = false } = {}) {
    if (!s || (s === this.active && !force)) return false;
    const prev = this.active;
    if (prev && prev !== s) {
      this.emit('beforeSwitch', prev);
      prev.state = store.takeState();
    }
    if (s.state) { store.putState(s.state); s.state = null; }
    this.active = s;
    this.emitStore();
    this.emit('switch', s, prev);
    this.emit('tabs');
    return true;
  }

  /** Tell every view the store now holds another document. */
  emitStore() {
    store.emit('doc');
    store.emit('slide');
    store.emit('selection');
    store.emit('slideSelection');
    store.emit('dirty', store.dirty);
    store.emit('session', this.active);
  }

  /** Remove a session (no questions: files.js asks to save first). Returns the new active one. */
  close(s) {
    const i = this.indexOf(s);
    if (i < 0) return this.active;
    if (s === this.active) {
      const next = this.list[i + 1] || this.list[i - 1] || null;
      if (next) {
        this.activate(next);
        revokeMedia(s.state?.media);
        s.state = null;
      } else {
        revokeMedia(store.media);
        store.putState(Store.freshState());
        this.active = null;
        this.list.splice(i, 1);
        this.emitStore();
        this.emit('closed', s);
        this.emit('tabs');
        return null;
      }
    } else {
      revokeMedia(s.state?.media);
      s.state = null;
    }
    this.list.splice(this.indexOf(s), 1);
    this.emit('closed', s);
    this.emit('tabs');
    return this.active;
  }

  /** Move a tab to index `to` (0-based, in the list after removal). */
  move(s, to) {
    const i = this.indexOf(s);
    if (i < 0) return;
    this.list.splice(i, 1);
    this.list.splice(Math.max(0, Math.min(this.list.length, to)), 0, s);
    this.emit('tabs');
  }

  /** Next / previous tab (wraps). */
  cycle(d) {
    if (this.list.length < 2) return false;
    const i = this.indexOf(this.active);
    return this.activate(this.list[(i + d + this.list.length) % this.list.length]);
  }

  /** Run fn with `s` active, then go back to the tab that was active before. */
  async withActive(s, fn) {
    const prev = this.active;
    this.activate(s);
    try { return await fn(); } finally { if (prev && prev !== s && this.list.includes(prev)) this.activate(prev); }
  }
}

export const sessions = new Sessions();
