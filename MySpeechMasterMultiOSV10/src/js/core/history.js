// Undo / redo by snapshots. A snapshot keeps each slide as its own JSON string; a slide
// that did not change shares the string of the previous snapshot, so memory grows with
// what changed, not with the size of the deck.

export class History {
  constructor(limit = 300) {
    this.limit = limit;
    this.undoStack = [];
    this.redoStack = [];
    this.last = null;       // snapshot of the current state
    this.lastLabel = '';
    this.lastTime = 0;
    this.mergeKey = null;
  }

  snapshot(doc, extra) {
    const prev = this.last;
    const prevById = new Map(prev ? prev.slides.map((s) => [s.id, s.json]) : []);
    const slides = doc.slides.map((s) => {
      const json = JSON.stringify(s);
      const old = prevById.get(s.id);
      return { id: s.id, json: old === json ? old : json };
    });
    const { slides: _omit, ...rest } = doc;
    const meta = JSON.stringify(rest);
    return { meta: prev && prev.meta === meta ? prev.meta : meta, slides, extra: extra ? JSON.stringify(extra) : null };
  }

  static restore(snap) {
    const doc = JSON.parse(snap.meta);
    doc.slides = snap.slides.map((s) => JSON.parse(s.json));
    return { doc, extra: snap.extra ? JSON.parse(snap.extra) : null };
  }

  /** The document's own fields changed after record() (its time stamp): keep the last state equal to it. */
  touchMeta(doc) {
    if (!this.last) return;
    const { slides: _omit, ...rest } = doc;
    this.last.meta = JSON.stringify(rest);
  }

  reset(doc, extra) {
    this.undoStack = [];
    this.redoStack = [];
    this.last = this.snapshot(doc, extra);
    this.mergeKey = null;
  }

  /** Record the state after a change. `mergeKey`: consecutive changes with the same key
   *  within 1.5 s become one undo step (typing, nudging). */
  record(doc, label, extra, mergeKey = null) {
    const snap = this.snapshot(doc, extra);
    if (this.last && snap.meta === this.last.meta && snap.slides.length === this.last.slides.length
      && snap.slides.every((s, i) => s.json === this.last.slides[i].json && s.id === this.last.slides[i].id)) {
      return false;   // nothing changed
    }
    const now = Date.now();
    // a field edited in the Task Pane is one step however slowly it is typed (keys 'live-…', controls.js)
    const merge = mergeKey && mergeKey === this.mergeKey && (now - this.lastTime < 1500 || mergeKey.startsWith('live-')) && this.undoStack.length;
    if (!merge) {
      this.undoStack.push({ snap: this.last, label });
      if (this.undoStack.length > this.limit) this.undoStack.shift();
    }
    this.redoStack = [];
    this.last = snap;
    this.lastLabel = label;
    this.lastTime = now;
    this.mergeKey = mergeKey;
    return true;
  }

  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  undoLabel() { return this.undoStack.at(-1)?.label || ''; }
  redoLabel() { return this.redoStack.at(-1)?.label || ''; }

  undo() {
    const step = this.undoStack.pop();
    if (!step) return null;
    this.redoStack.push({ snap: this.last, label: step.label });
    this.last = step.snap;
    this.mergeKey = null;
    return History.restore(step.snap);
  }

  redo() {
    const step = this.redoStack.pop();
    if (!step) return null;
    this.undoStack.push({ snap: this.last, label: step.label });
    this.last = step.snap;
    this.mergeKey = null;
    return History.restore(step.snap);
  }
}
