// The open video project: the project data, where it is saved, its undo history and whether it has
// unsaved changes. Every edit is one undoable step: `apply(label, fn)` for a change made at once,
// `begin(label)` … `commit()` for a change made live while dragging (slider, timeline, preview).
import { History } from './history.js';
import { serializeProject } from './project.js';

const snapshot = (project) => JSON.stringify(project);

export class VideoDocument {
  #project;
  #json = null;
  #dirty = null;
  #pending = null;

  constructor(project, { path = null, handle = null, name = null, template = false } = {}) {
    this.#project = project;
    this.path = path;
    /** Web: the FileSystemFileHandle it was opened from or saved to. */
    this.handle = handle;
    this.name = name;
    /** Opened from a template or a sample: Save asks for a new file. */
    this.fromTemplate = template;
    this.history = new History(150);
    this.saved = snapshot(project);
  }

  get project() { return this.#project; }
  set project(value) { this.#project = value; this.touch(); }

  /** Something changed the project in place (a live drag): forget what is known about it. */
  touch() { this.#json = null; this.#dirty = null; }

  get dirty() {
    this.#dirty ??= this.json() !== this.saved;
    return this.#dirty;
  }

  json() {
    this.#json ??= snapshot(this.#project);
    return this.#json;
  }

  /** Runs `fn(project)` as one undoable step labelled `label`; returns what `fn` returned. */
  apply(label, fn) {
    this.commit();
    const before = this.json();
    const result = fn(this.#project);
    this.touch();
    if (this.json() !== before) this.history.record(before, label);
    return result;
  }

  /** Starts a live change (the state before it is kept until `commit`). */
  begin(label) {
    if (this.#pending && this.#pending.label === label) return;
    this.commit();
    this.#pending = { label, before: this.json() };
  }

  /** Ends a live change: one undo step when anything changed. */
  commit() {
    const pending = this.#pending;
    if (!pending) return false;
    this.#pending = null;
    this.touch();
    if (this.json() === pending.before) return false;
    this.history.record(pending.before, pending.label);
    return true;
  }

  /** Throws a live change away (Escape while dragging). */
  cancel() {
    const pending = this.#pending;
    if (!pending) return;
    this.#pending = null;
    this.#project = JSON.parse(pending.before);
    this.touch();
  }

  undo() {
    this.commit();
    const entry = this.history.undo(this.json());
    if (!entry) return null;
    this.#project = JSON.parse(entry.snapshot);
    this.touch();
    return entry.label;
  }

  redo() {
    this.commit();
    const entry = this.history.redo(this.json());
    if (!entry) return null;
    this.#project = JSON.parse(entry.snapshot);
    this.touch();
    return entry.label;
  }

  /** The file text (.myvideo, or .myvideot for a template). */
  text(kind = 'project') { this.commit(); return serializeProject(this.#project, { kind }); }

  markSaved(path = this.path) {
    this.path = path;
    this.fromTemplate = false;
    this.saved = this.json();
    this.#dirty = false;
  }
}
