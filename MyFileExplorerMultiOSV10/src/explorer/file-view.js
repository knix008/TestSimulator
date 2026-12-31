// The file area: a list or a grid that only draws what is in sight, with selection,
// renaming in place, and dragging. It knows nothing about tabs or commands.
import { date, folderOf, size, stem } from "../core/format.js";
import { t } from "../core/i18n.js";
import { el, onceAFrame } from "../ui/dom.js";
import { color, line } from "../ui/icons.js";

const DRAG_START = 5;
const COLUMNS = ["name", "folder", "modified", "kind", "size"];
const SPARE_ROWS = 4;

export class FileView {
  /**
   * @param on { open(entries), select(), menu(entry|null, x, y), sort(key), rename(entry, name),
   *   dragOver(x, y), drop(x, y, paths, event), dragLeft(paths), dragEnd(), thumbnail(entry, edge) }
   */
  constructor(root, on) {
    this.on = on;
    this.entries = [];
    this.index = new Map();
    this.selected = new Set();
    this.focus = -1;
    this.anchor = -1;
    this.mode = "list";
    this.settings = {};
    this.order = { sort: "name", descending: false };
    this.cut = new Set();
    this.nodes = new Map();
    this.typed = { text: "", at: 0 };
    this.head = el("div.head", { role: "row" });
    this.rows = el("div.rows");
    this.note = el("div.note");
    this.pane = el("div.pane", { tabIndex: 0, role: "listbox", "aria-multiselectable": "true" }, this.rows);
    root.append(this.head, this.pane, this.note);
    this.draw = onceAFrame(() => this.render());
    this.pane.addEventListener("scroll", this.draw, { passive: true });
    new ResizeObserver(() => this.render()).observe(this.pane);
    this.pane.addEventListener("pointerdown", (event) => this.press(event));
    this.pane.addEventListener("dblclick", (event) => {
      if (this.entryAt(event.target) && !this.settings.singleClick && !event.ctrlKey && !event.shiftKey) this.on.open(this.chosen());
    });
    this.pane.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      const entry = this.entryAt(event.target);
      if (!entry) this.clear();
      else if (!this.selected.has(entry.path)) this.pick(this.index.get(entry.path));
      this.on.menu(entry, event.clientX, event.clientY);
    });
    this.head.addEventListener("click", (event) => {
      const key = event.target.closest("[data-sort]")?.dataset.sort;
      if (key) this.on.sort(key);
    });
    this.layout();
  }

  // ---- What is shown

  /** `keep` leaves the scroll position and whatever is still there selected. */
  setEntries(entries, { keep = false, located = false } = {}) {
    const focused = this.entries[this.focus]?.path;
    this.entries = entries;
    this.index = new Map(entries.map((entry, i) => [entry.path, i]));
    if (this.located !== located) {
      this.located = located;
      this.layout();
    }
    if (keep) {
      this.selected = new Set([...this.selected].filter((path) => this.index.has(path)));
      this.focus = this.index.get(focused) ?? Math.min(this.focus, entries.length - 1);
      this.anchor = this.focus;
    } else {
      this.selected.clear();
      this.focus = this.anchor = -1;
    }
    this.nodes.forEach((node) => node.key = "");
    this.render();
    if (!keep) this.pane.scrollTop = 0;
    this.on.select();
  }

  setNote(text) {
    this.note.textContent = text;
    this.note.hidden = !text;
  }

  configure({ mode = this.mode, settings = this.settings, order = this.order }) {
    Object.assign(this, { mode, settings, order });
    this.layout();
  }

  setCut(paths) {
    this.cut = new Set(paths);
    this.repaint();
  }

  layout() {
    this.finishRename?.(false);
    this.pane.dataset.mode = this.mode;
    this.head.replaceChildren(
      ...COLUMNS.filter((key) => key !== "folder" || this.located).map((key) =>
        el(
          `button.col.col-${key}`,
          { type: "button", data: { sort: key }, title: t(key), "aria-sort": this.order.sort === key ? (this.order.descending ? "descending" : "ascending") : "none" },
          el("span", {}, t(key)),
          this.order.sort === key && el("span.arrow", { html: line(this.order.descending ? "sortDown" : "sortUp") }),
        ),
      ),
    );
    this.head.classList.toggle("located", Boolean(this.located));
    this.rows.classList.toggle("located", Boolean(this.located));
    this.nodes.forEach((node) => node.remove());
    this.nodes.clear();
    this.render();
  }

  repaint() {
    this.nodes.forEach((node) => node.key = "");
    this.render();
  }

  measure() {
    const font = this.settings.fontSize || 13;
    const width = this.pane.clientWidth - 12;
    if (this.mode === "list") return { width, columns: 1, w: width, h: font + 15 };
    const tile = 78 + font * 2.6;
    const columns = Math.max(1, Math.floor(width / tile));
    return { width, columns, w: Math.floor(width / columns), h: Math.round(80 + font * 2.7) };
  }

  render() {
    const box = this.measure();
    this.box = box;
    const lines = Math.ceil(this.entries.length / box.columns);
    this.rows.style.height = `${lines * box.h}px`;
    const top = Math.max(0, Math.floor(this.pane.scrollTop / box.h) - SPARE_ROWS);
    const bottom = Math.min(lines, Math.ceil((this.pane.scrollTop + this.pane.clientHeight) / box.h) + SPARE_ROWS);
    const from = top * box.columns;
    const to = Math.min(this.entries.length, bottom * box.columns);
    for (const [i, node] of this.nodes) {
      if (i < from || i >= to) {
        if (node.contains(document.activeElement)) continue; // being renamed
        node.remove();
        this.nodes.delete(i);
      }
    }
    for (let i = from; i < to; i += 1) {
      let node = this.nodes.get(i);
      if (!node) {
        node = el(`div.item`, { role: "option" });
        this.nodes.set(i, node);
        this.rows.append(node);
      }
      node.style.transform = `translate(${(i % box.columns) * box.w}px, ${Math.floor(i / box.columns) * box.h}px)`;
      node.style.width = `${box.w}px`;
      node.style.height = `${box.h}px`;
      this.fill(node, i);
    }
  }

  fill(node, i) {
    const entry = this.entries[i];
    const chosen = this.selected.has(entry.path);
    node.classList.toggle("chosen", chosen);
    node.classList.toggle("focused", i === this.focus);
    node.classList.toggle("faint", entry.hidden || this.cut.has(entry.path));
    node.setAttribute("aria-selected", chosen);
    const key = `${entry.path}|${entry.modified}|${entry.size}|${this.mode}`;
    if (node.key === key || node.editing) return;
    node.key = key;
    node.dataset.path = entry.path;
    const art = el("span.icon", { html: color(entry.kind) });
    if (entry.link && entry.kind !== "shortcut") art.classList.add("linked");
    const name = el("span.name", { title: entry.name }, this.label(entry));
    if (this.mode === "grid") {
      node.replaceChildren(art, name);
      if (entry.kind === "image") this.picture(node, art, entry, key);
      return;
    }
    const kind = entry.ext && entry.kind !== "folder" ? `${entry.ext.toUpperCase()} · ${t(`kind-${entry.kind}`)}` : t(`kind-${entry.kind}`);
    node.replaceChildren(
      el("span.col-name", {}, art, name),
      ...(this.located ? [el("span.col-folder", { title: folderOf(entry.path) }, folderOf(entry.path))] : []),
      el("span.col-modified", {}, date(entry.modified)),
      el("span.col-kind", {}, kind),
      el("span.col-size", {}, entry.dir ? "" : size(entry.size)),
    );
  }

  label(entry) {
    return this.settings.showExtensions === false ? stem(entry.name, entry.dir) : entry.name;
  }

  async picture(node, art, entry, key) {
    const url = await this.on.thumbnail(entry, () => node.key === key && node.isConnected);
    if (url && node.key === key) art.replaceChildren(el("img", { src: url, alt: "", draggable: false }));
  }

  // ---- Selection

  entryAt(target) {
    const node = target.closest?.(".item");
    return node ? this.entries[this.index.get(node.dataset.path)] : null;
  }

  chosen() {
    return this.entries.filter((entry) => this.selected.has(entry.path));
  }

  clear() {
    this.selected.clear();
    this.changed();
  }

  selectAll() {
    this.selected = new Set(this.index.keys());
    this.changed();
  }

  pick(i, { toggle = false, range = false } = {}) {
    if (i < 0 || i >= this.entries.length) return;
    const path = this.entries[i].path;
    if (range && this.anchor >= 0) {
      if (!toggle) this.selected.clear();
      for (let at = Math.min(i, this.anchor); at <= Math.max(i, this.anchor); at += 1) this.selected.add(this.entries[at].path);
    } else {
      if (toggle) this.selected.has(path) ? this.selected.delete(path) : this.selected.add(path);
      else this.selected = new Set([path]);
      this.anchor = i;
    }
    this.focus = i;
    this.changed();
  }

  /** Selects these and brings the first into sight. */
  reveal(paths) {
    const found = paths.filter((path) => this.index.has(path));
    if (!found.length) return false;
    this.selected = new Set(found);
    this.focus = this.anchor = this.index.get(found[0]);
    this.scrollTo(this.focus);
    this.changed();
    return true;
  }

  changed() {
    this.render();
    this.on.select();
  }

  scrollTo(i) {
    const { h, columns } = this.box;
    const top = Math.floor(i / columns) * h;
    if (top < this.pane.scrollTop) this.pane.scrollTop = top;
    else if (top + h > this.pane.scrollTop + this.pane.clientHeight) this.pane.scrollTop = top + h - this.pane.clientHeight;
  }

  /** Moving about with the keyboard. True when the key was used. */
  key(event) {
    const { columns, h } = this.box;
    const last = this.entries.length - 1;
    const page = Math.max(1, Math.floor(this.pane.clientHeight / h) - 1) * columns;
    const steps = { ArrowDown: columns, ArrowUp: -columns, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity };
    if (this.mode === "grid") Object.assign(steps, { ArrowRight: 1, ArrowLeft: -1 });
    if (event.key in steps && last >= 0 && !event.altKey) {
      const start = this.focus < 0 ? (steps[event.key] > 0 ? -columns : 0) : this.focus;
      const next = Math.min(last, Math.max(0, start + steps[event.key]));
      if (event.ctrlKey && !event.shiftKey) this.focus = next;
      else this.pick(next, { range: event.shiftKey });
      this.scrollTo(next);
      this.render();
      return true;
    }
    if (event.key === " " && !this.typed.text && this.focus >= 0) {
      this.pick(this.focus, { toggle: true });
      return true;
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      this.typeAhead(event.key);
      return true;
    }
    return false;
  }

  typeAhead(letter) {
    const now = Date.now();
    const text = (now - this.typed.at > 900 ? "" : this.typed.text) + letter.toLowerCase();
    this.typed = { text, at: now };
    // One letter pressed again and again steps through the names that start with it.
    const repeated = [...text].every((c) => c === text[0]);
    const wanted = repeated ? text[0] : text;
    const start = repeated ? this.focus + 1 : Math.max(0, this.focus);
    for (let step = 0; step < this.entries.length; step += 1) {
      const i = (start + step) % this.entries.length;
      if (this.entries[i].name.toLowerCase().startsWith(wanted)) {
        this.pick(i);
        this.scrollTo(i);
        return;
      }
    }
  }

  // ---- Pointer

  press(event) {
    if (event.target.closest("input")) return;
    if (event.offsetX >= this.pane.clientWidth && event.target === this.pane) return; // the scroll bar
    this.finishRename?.(true);
    if (event.button !== 0) return;
    const entry = this.entryAt(event.target);
    const toggle = event.ctrlKey || event.metaKey;
    if (!entry) return this.band(event, toggle);
    const i = this.index.get(entry.path);
    const held = this.selected.has(entry.path);
    // Pressing one of several chosen items may be the start of dragging them all.
    if (!held || toggle || event.shiftKey) this.pick(i, { toggle, range: event.shiftKey });
    this.track(event, {
      start: () => this.selected.size > 0,
      move: (next) => this.drag(next),
      end: (next) => this.dropped(next),
      still: () => {
        if (toggle || event.shiftKey) return;
        if (held) this.pick(i);
        if (this.settings.singleClick) this.on.open([entry]);
      },
    });
  }

  /** Follows the pointer from a press; `still` when it never really moved. */
  track(event, { start, move, end, still }) {
    const { clientX, clientY, pointerId } = event;
    let moving = false;
    const stop = () => {
      this.pane.removeEventListener("pointermove", onMove);
      this.pane.removeEventListener("pointerup", onUp);
      this.pane.removeEventListener("pointercancel", onCancel);
      if (this.pane.hasPointerCapture(pointerId)) this.pane.releasePointerCapture(pointerId);
      this.stopTracking = null;
    };
    const onMove = (next) => {
      if (!moving && Math.hypot(next.clientX - clientX, next.clientY - clientY) < DRAG_START) return;
      if (!moving && !start()) return stop();
      if (!moving) this.pane.setPointerCapture(pointerId);
      moving = true;
      move(next, clientX, clientY);
    };
    const onUp = (next) => {
      stop();
      moving ? end(next) : still?.();
    };
    const onCancel = () => {
      stop();
      if (moving) this.endDrag();
    };
    this.stopTracking = onCancel;
    this.pane.addEventListener("pointermove", onMove);
    this.pane.addEventListener("pointerup", onUp);
    this.pane.addEventListener("pointercancel", onCancel);
  }

  drag(event) {
    const { clientX: x, clientY: y } = event;
    const paths = this.chosen().map((entry) => entry.path);
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) {
      // Beyond the window only the system can carry files.
      this.stopTracking();
      this.on.dragLeft(paths);
      return;
    }
    if (!this.ghost) {
      const first = this.chosen()[0];
      this.ghost = el("div.ghost", {}, el("span.icon", { html: color(first.kind) }), paths.length > 1 ? t("dragging", { n: paths.length }) : first.name);
      document.body.append(this.ghost);
      document.body.classList.add("dragging");
    }
    this.ghost.style.transform = `translate(${Math.min(x + 14, innerWidth - this.ghost.offsetWidth - 4)}px, ${Math.min(y + 12, innerHeight - this.ghost.offsetHeight - 4)}px)`;
    this.on.dragOver(x, y);
  }

  dropped(event) {
    const paths = this.chosen().map((entry) => entry.path);
    this.endDrag();
    this.on.drop(event.clientX, event.clientY, paths, event);
  }

  endDrag() {
    this.ghost?.remove();
    this.ghost = null;
    document.body.classList.remove("dragging");
    this.on.dragEnd();
  }

  /** A rectangle drawn over empty space selects what it touches. */
  band(event, toggle) {
    const before = toggle ? new Set(this.selected) : new Set();
    if (!toggle && this.selected.size) this.clear();
    const frame = this.pane.getBoundingClientRect();
    const originX = event.clientX - frame.left;
    const originY = event.clientY - frame.top + this.pane.scrollTop;
    const mark = el("div.band");
    this.track(event, {
      start: () => {
        this.rows.append(mark);
        return true;
      },
      move: (next) => {
        if (next.clientY > frame.bottom - 12) this.pane.scrollTop += 12;
        if (next.clientY < frame.top + 12) this.pane.scrollTop -= 12;
        const x = Math.min(Math.max(0, next.clientX - frame.left), this.pane.clientWidth);
        const y = Math.max(0, next.clientY - frame.top + this.pane.scrollTop);
        const [left, right, top, bottom] = [Math.min(x, originX), Math.max(x, originX), Math.min(y, originY), Math.max(y, originY)];
        mark.style.cssText = `left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px`;
        const { w, h, columns } = this.box;
        this.selected = new Set(before);
        for (let row = Math.floor(top / h); row <= Math.floor(bottom / h); row += 1) {
          for (let column = Math.floor(left / w); column <= Math.min(columns - 1, Math.floor(right / w)); column += 1) {
            const hit = this.entries[row * columns + column];
            if (hit) this.selected.add(hit.path);
          }
        }
        this.changed();
      },
      end: () => mark.remove(),
    });
  }

  // ---- Renaming in place

  rename(entry) {
    const i = this.index.get(entry.path);
    if (i === undefined) return;
    this.scrollTo(i);
    this.render();
    const node = this.nodes.get(i);
    const name = node?.querySelector(".name");
    if (!name) return;
    this.finishRename?.(true);
    const input = el("input.rename", { value: entry.name, spellcheck: false, "aria-label": t("rename") });
    node.editing = true;
    name.replaceWith(input);
    input.focus();
    input.setSelectionRange(0, stem(entry.name, entry.dir).length);
    const finish = (save) => {
      if (this.finishRename !== finish) return;
      this.finishRename = null;
      node.editing = false;
      node.key = "";
      const wanted = input.value;
      input.replaceWith(name);
      this.pane.focus({ preventScroll: true });
      this.render();
      if (save && wanted.trim() && wanted !== entry.name) this.on.rename(entry, wanted);
    };
    this.finishRename = finish;
    input.addEventListener("blur", () => finish(true));
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === "Enter") finish(true);
      if (event.key === "Escape") finish(false);
    });
  }
}
