// Undo and redo: a snapshot of the whole design per step. Snapshots copy the object tree but share
// the strings (pictures are long data: URLs), so a step costs little memory however many pictures
// the design holds.

/** A deep copy of plain JSON data that shares string values. */
export function snapshot(value) {
  if (Array.isArray(value)) return value.map(snapshot);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value)) out[key] = snapshot(value[key]);
    return out;
  }
  return value;
}

const LIMIT = 200;

export class History {
  constructor(design, selection = []) {
    this.steps = [{ design: snapshot(design), label: 'open', selection, page: 0, at: Date.now() }];
    this.index = 0;
    this.serial = 0;
    this.serials = [0];
  }

  get at() { return this.serials[this.index]; }
  get canUndo() { return this.index > 0; }
  get canRedo() { return this.index < this.steps.length - 1; }

  /** Records the design after a change. merge: folds into the last step when it has the same label (typing, nudging). */
  push(design, label = 'edit', { merge = false, selection = [], page = 0 } = {}) {
    const step = { design: snapshot(design), label, selection: [...selection], page, at: Date.now() };
    const last = this.steps[this.index];
    this.steps.length = this.index + 1;
    this.serials.length = this.index + 1;
    if (merge && this.index > 0 && last.label === label && step.at - last.at < 1500) {
      this.steps[this.index] = step;
      this.serial += 1;
      this.serials[this.index] = this.serial;
      return;
    }
    this.steps.push(step);
    this.serial += 1;
    this.serials.push(this.serial);
    if (this.steps.length > LIMIT) { this.steps.shift(); this.serials.shift(); }
    this.index = this.steps.length - 1;
  }

  undo() {
    if (!this.canUndo) return null;
    const from = this.steps[this.index];
    this.index -= 1;
    return { ...this.steps[this.index], design: snapshot(this.steps[this.index].design), page: from.page, selection: from.selection };
  }

  redo() {
    if (!this.canRedo) return null;
    this.index += 1;
    const step = this.steps[this.index];
    return { ...step, design: snapshot(step.design) };
  }

  /** Back or forward to step `i` (the History list). */
  go(i) {
    if (i < 0 || i >= this.steps.length || i === this.index) return null;
    this.index = i;
    return { ...this.steps[i], design: snapshot(this.steps[i].design) };
  }

  list() { return this.steps.map((s, i) => ({ label: s.label, at: s.at, current: i === this.index })); }
}
