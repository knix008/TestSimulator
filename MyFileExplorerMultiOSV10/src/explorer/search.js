// One search at a time per window. Rust keeps answering until told to stop, so the list
// follows the disk: what the index found replaces its earlier list, what a walk finds is added.
import { invoke, on } from "../core/api.js";
import { compare } from "../core/format.js";

// The index answers faster than anyone types; this only joins the letters of one key press.
const TYPING_PAUSE = 15;

export class Search {
  /** @param show called with { entries, first } whenever there is something new to draw */
  constructor(show) {
    this.show = show;
    this.id = 0;
    this.query = "";
    this.reset();
    on("search", (part) => this.receive(part));
  }

  get active() {
    return Boolean(this.query);
  }

  reset() {
    Object.assign(this, { index: [], walk: [], total: 0, waiting: new Set(), order: null, drawn: false });
  }

  /** `folder` null means all disks. */
  set(query, folder, hidden, { now = false } = {}) {
    clearTimeout(this.timer);
    this.query = query.trim();
    if (!this.query) return this.stop();
    this.timer = setTimeout(() => {
      const order = this.order;
      this.reset();
      this.order = order;
      this.id += 1;
      this.waiting.add("any");
      invoke("start_search", { id: this.id, folder, query: this.query, hidden });
    }, now ? 0 : TYPING_PAUSE);
  }

  stop() {
    clearTimeout(this.timer);
    this.query = "";
    this.id += 1;
    this.reset();
    invoke("stop_search");
  }

  receive({ id, from, entries, total, done, full }) {
    if (id !== this.id || !this.active) return;
    this.waiting.delete("any");
    done ? this.waiting.delete(from) : this.waiting.add(from);
    if (from === "index") {
      this.total = total;
      if (entries) this.index = entries;
    } else {
      this.walk.push(...entries);
      this.walkFull = full;
    }
    this.draw(entries !== null);
  }

  draw(fresh = true) {
    const first = !this.drawn;
    this.drawn = true;
    this.show({ entries: fresh || first ? this.sorted() : null, first });
  }

  sorted() {
    const all = this.walk.length ? [...this.index, ...this.walk] : this.index;
    return this.order ? [...all].sort(compare(this.order)) : all;
  }

  get busy() {
    return this.waiting.size > 0;
  }

  get shown() {
    return this.index.length + this.walk.length;
  }

  /** How many there are, which can be more than are sent. */
  get found() {
    return this.total + this.walk.length;
  }

  /** Lists that came from walking folders do not follow the disk by themselves. */
  get isStill() {
    return this.walk.length > 0;
  }
}
