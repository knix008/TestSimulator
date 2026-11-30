// Undo and redo: each step is the whole document as text (documents are small next to memory,
// and a snapshot can never get out of step with the drawing), with a label for the History panel
// and the selection (as index paths) to bring back with it. Pure — no DOM.

let serial = 0;

export class History {
  constructor(limit = 150) {
    this.limit = limit;
    this.steps = []; // [{ label, text, selection, at }]
    this.index = -1; // the step the document is at
  }

  /** The starting state (no undo before it). */
  reset(text, label = 'open', selection = []) {
    this.steps = [{ label, text, selection, at: Date.now(), serial: (serial += 1) }];
    this.index = 0;
  }

  /** A new step after the current one (redo steps are dropped). Same text as now: nothing. */
  push(label, text, selection = []) {
    if (this.steps[this.index]?.text === text) {
      this.steps[this.index].selection = selection;
      return false;
    }
    this.steps.splice(this.index + 1);
    this.steps.push({ label, text, selection, at: Date.now(), serial: (serial += 1) });
    if (this.steps.length > this.limit) this.steps.splice(1, this.steps.length - this.limit);
    this.index = this.steps.length - 1;
    return true;
  }

  /** A number that names the current state (the document is saved when it equals the saved one). */
  get serial() { return this.steps[this.index]?.serial ?? 0; }
  get canUndo() { return this.index > 0; }
  get canRedo() { return this.index < this.steps.length - 1; }
  get current() { return this.steps[this.index] ?? null; }
  get undoLabel() { return this.canUndo ? this.steps[this.index].label : ''; }
  get redoLabel() { return this.canRedo ? this.steps[this.index + 1].label : ''; }

  undo() { if (!this.canUndo) return null; this.index -= 1; return this.steps[this.index]; }
  redo() { if (!this.canRedo) return null; this.index += 1; return this.steps[this.index]; }
  /** Jump to a step (the History panel). */
  goTo(index) {
    if (index < 0 || index >= this.steps.length) return null;
    this.index = index;
    return this.steps[index];
  }
}
