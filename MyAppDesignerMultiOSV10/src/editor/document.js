// One open design file: the document, its undo history, where it is saved and how it is viewed
// (current page, zoom and scroll of each page). Every change goes through apply(), which records
// the state before it as one undo step and keeps auto layout and groups up to date.
import { History } from '../domain/history.js';
import { fitAllGroups, newId, pageById } from '../design/model.js';
import { layoutAll } from '../design/layout.js';
import { restoreSnapshot, serialize, snapshot } from '../design/format.js';
import { pruneLinks } from '../design/prototype.js';

export class DesignDocument {
  constructor(doc, { path = null, name = null, handle = null, template = false, measure } = {}) {
    this.id = newId('t');
    this.doc = doc;
    this.path = path;
    this.name = name;
    this.handle = handle;
    this.template = template;
    this.measure = measure;
    this.history = new History(300);
    this.view = { pageId: doc.pages[0]?.id ?? null, zoom: {}, scroll: {} };
    this.revision = 0;
    // Auto layout and groups as they are drawn, before the opened state counts as saved.
    try { this.settle(); } catch { /* a damaged file still opens; the next change settles it */ }
    this.saved = template ? null : this.state();
    this.autoSavedAt = 0;
  }

  state() { return snapshot(this.doc); }

  /** The state text of the current revision, computed once per revision (dirty checks run on every redraw). */
  currentState() {
    if (this._cache?.rev !== this.revision) this._cache = { rev: this.revision, text: this.state() };
    return this._cache.text;
  }

  get page() { return pageById(this.doc, this.view.pageId) ?? this.doc.pages[0]; }

  get dirty() { return this.saved === null || this.saved === '' || this.currentState() !== this.saved; }

  markSaved(path) {
    if (path !== undefined) this.path = path;
    this.saved = this.currentState();
  }

  /** Runs mutate(doc, page) as one undo step labelled `label`. Returns what mutate returned. */
  apply(label, mutate) {
    const before = this.state();
    let result;
    try {
      result = mutate(this.doc, this.page);
    } catch (error) {
      restoreSnapshot(this.doc, before);
      throw error;
    }
    this.settle();
    this.revision += 1;
    if (this.currentState() !== before) {
      this.history.record(before, label);
    }
    return result;
  }

  /**
   * Live changes (dragging, typing): the canvas changes the document directly between begin() and
   * commit(), so the drag is fast; the whole gesture becomes one undo step.
   */
  begin() { return this.state(); }

  commit(label, before) {
    this.settle();
    this.revision += 1;
    if (this.currentState() !== before) this.history.record(before, label);
  }

  /** Marks the document changed without an undo step (live preview during a gesture). */
  touch() { this.revision += 1; }

  /** After a change: auto layout, groups fitted to their children, dead prototype links removed. */
  settle() {
    for (const page of this.doc.pages) {
      layoutAll(page, this.measure);
      fitAllGroups(page);
    }
    pruneLinks(this.doc);
  }

  undo() {
    const entry = this.history.undo(this.state());
    if (!entry) return null;
    restoreSnapshot(this.doc, entry.snapshot);
    this.afterRestore();
    return entry.label;
  }

  redo() {
    const entry = this.history.redo(this.state());
    if (!entry) return null;
    restoreSnapshot(this.doc, entry.snapshot);
    this.afterRestore();
    return entry.label;
  }

  afterRestore() {
    this.revision += 1;
    if (!pageById(this.doc, this.view.pageId)) this.view.pageId = this.doc.pages[0]?.id ?? null;
  }

  text({ template = false } = {}) { return serialize(this.doc, { template }); }
}
