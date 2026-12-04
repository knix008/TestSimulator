// Application state: the open document, its media, the current slide, the selection and
// undo history. Every change goes through store.change() so it is undoable, marks the
// document dirty and notifies the views.
import { Emitter, uid } from './util.js';
import { History } from './history.js';
import { newDoc, normalizeDoc, findElement, slideIndex } from './model.js';
import { pseudoSlide, syncMasters, linkMasterAlias, getMaster, getLayout } from './masters.js';   // package master

export class Store extends Emitter {
  constructor() {
    super();
    this.doc = null;
    this.media = new Map();        // id → { mime, name, data: Uint8Array, url }
    this.slideId = null;
    this.selection = [];           // element ids on the current slide
    this.slideSelection = [];      // slide ids selected in the thumbnails
    this.history = new History();
    this.dirty = false;
    this.filePath = null;          // desktop path, or null
    this.fileFormat = 'myspeech';
    this.dbRef = null;             // { id, revision, shared, owner } when stored in the DB library
    this.editingMaster = false;
    this.view = 'normal';          // normal | outline | sorter | notes | master
    this.recoveryId = uid('r');
  }

  get slide() {
    if (this.editingMaster) return this.masterSlide();
    return this.doc?.slides.find((s) => s.id === this.slideId) || this.doc?.slides[0] || null;
  }
  get slideIndex() { return this.doc ? slideIndex(this.doc, this.slide?.id) : -1; }

  /** The master shown as a slide (its elements are edited in place). */
  masterSlide() {
    // package master: the selected master or layout of the Slide Master view (store.masterRef)
    const d = this.doc;
    const m = getMaster(d, this.masterRef?.master);
    const ref = { master: m.id, layout: this.masterRef?.layout && getLayout(m, this.masterRef.layout) ? this.masterRef.layout : null };
    const key = `${ref.master}|${ref.layout}`;
    if (!this._master || this._master._key !== key) {
      this._master = pseudoSlide(() => this.doc, ref);
      Object.defineProperty(this._master, '_key', { value: key, enumerable: false });
    }
    this.masterRef = ref;
    return this._master;
  }

  load(doc, { path = null, format = 'myspeech', media = new Map(), dbRef = null } = {}) {
    for (const m of this.media.values()) if (m.url) URL.revokeObjectURL(m.url);
    this.doc = normalizeDoc(doc);
    this.media = media;
    for (const [id, m] of this.media) if (!m.url && typeof URL !== 'undefined' && URL.createObjectURL) m.url = URL.createObjectURL(new Blob([m.data], { type: m.mime }));
    this.slideId = this.doc.slides[0]?.id || null;
    this.selection = [];
    this.slideSelection = this.slideId ? [this.slideId] : [];
    this.filePath = path;
    this.fileFormat = format;
    this.savedFormat = null;       // a format (pptx, ppt …) this document was saved in by Save As: Save writes it again
    this.dbRef = dbRef;
    this.readOnly = false;         // package collab: Mark as Final / read-only (protect.js sets it after 'doc')
    this.dirty = false;
    this.editingMaster = false;
    this.recoveryId = uid('r');
    this.history.reset(this.doc, this._extra());
    this.emit('doc');
    this.emit('slide');
    this.emit('selection');
    this.emit('dirty', false);
  }

  newDocument(opts) { this.load(newDoc(opts)); }

  _extra() { return { slideId: this.slideId, selection: this.selection }; }

  /** Run `fn(doc)` as one undoable step. */
  change(label, fn, { mergeKey = null, silent = false, keepSelection = true, force = false } = {}) {
    if (!this.doc) return;
    // a value typed into the Task Pane is applied while typing: one undo step per field edit (controls.js)
    if (mergeKey == null && this.liveKey) mergeKey = `${this.liveKey}:${label}`;
    if (this.readOnly && !force) { this.emit('readOnlyBlocked', label); return; }
    const before = this._extra();
    const result = fn(this.doc);
    syncMasters(this.doc);   // package master: master / layout changes reach the slides in the same undo step
    // the undo step restores the selection of the time before the change
    if (this.history.last) this.history.last.extra = JSON.stringify(before);
    // the time stamp moves only with a real change: a change that changed nothing (a refit, a re-applied value)
    // must not make a saved document "unsaved" (user report 2026-12-05: asked to save again on exit)
    const changed = this.history.record(this.doc, label, this._extra(), mergeKey);
    if (changed) { this.doc.modified = new Date().toISOString(); this.history.touchMeta(this.doc); }
    if (!keepSelection) this.selection = [];
    if (changed) this.setDirty(true);
    if (!silent) this.emit('change', label);
    return result;
  }

  setDirty(v) { if (this.dirty !== v) { this.dirty = v; this.emit('dirty', v); } }

  undo() { if (this.readOnly) { this.emit('readOnlyBlocked', 'undo'); return; } this._apply(this.history.undo()); }
  redo() { if (this.readOnly) { this.emit('readOnlyBlocked', 'redo'); return; } this._apply(this.history.redo()); }
  _apply(r) {
    if (!r) return;
    this.doc = linkMasterAlias(r.doc);   // package master: doc.master alias (not saved)
    this._master = null;
    if (r.extra) {
      if (this.doc.slides.some((s) => s.id === r.extra.slideId)) this.slideId = r.extra.slideId;
      this.selection = (r.extra.selection || []).filter((id) => this.slide && findElement(this.slide, id));
    }
    if (!this.doc.slides.some((s) => s.id === this.slideId)) this.slideId = this.doc.slides[0]?.id;
    this.setDirty(true);
    this.emit('change', 'undo');
    this.emit('slide');
    this.emit('selection');
  }

  goto(slideId, { keepSlideSelection = false } = {}) {
    if (!this.doc || !this.doc.slides.some((s) => s.id === slideId)) return;
    this.editingMaster = false;
    if (this.slideId !== slideId) {
      this.slideId = slideId;
      this.selection = [];
      this.emit('slide');
      this.emit('selection');
    }
    if (!keepSlideSelection) { this.slideSelection = [slideId]; this.emit('slideSelection'); }
  }

  select(ids, { add = false, toggle = false } = {}) {
    ids = Array.isArray(ids) ? ids : ids ? [ids] : [];
    let next;
    if (toggle) {
      next = [...this.selection];
      for (const id of ids) { const i = next.indexOf(id); if (i >= 0) next.splice(i, 1); else next.push(id); }
    } else if (add) next = [...new Set([...this.selection, ...ids])];
    else next = ids;
    if (next.length === this.selection.length && next.every((v, i) => v === this.selection[i])) return;
    this.selection = next;
    this.emit('selection');
  }

  selected() {
    const s = this.slide;
    if (!s) return [];
    return this.selection.map((id) => findElement(s, id)?.el).filter(Boolean);
  }

  addMedia(bytes, mime, name = '') {
    // identical bytes are stored once
    for (const [id, m] of this.media) {
      if (m.data.length === bytes.length && m.mime === mime && m.data.every((b, i) => b === bytes[i])) return id;
    }
    const id = uid('m');
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    this.media.set(id, { mime, name, data: bytes, url });
    this.doc.media[id] = { mime, name };
    return id;
  }
  mediaUrl(id) { return this.media.get(id)?.url || ''; }

  // ── several open documents (core/sessions.js) ──
  // Every own field of the store belongs to the active document, except SHARED_KEYS. A tab
  // switch moves the active document's fields out (takeState) and the next one's in (putState),
  // so code that reads store.doc / store.history / … keeps working unchanged.
  takeState() { const o = {}; for (const k of Object.keys(this)) if (!SHARED_KEYS.has(k)) o[k] = this[k]; return o; }
  putState(st) { for (const k of Object.keys(this)) if (!SHARED_KEYS.has(k)) delete this[k]; Object.assign(this, st); }
  /** The fields of an empty document slot (constructor defaults, including other modules' fields). */
  static freshState() { return new Store().takeState(); }
}

/** Store fields shared by every open document (the event listeners). Add a key here when a
 *  module keeps app-wide state on the store. */
export const SHARED_KEYS = new Set(['_h']);

export const store = new Store();
