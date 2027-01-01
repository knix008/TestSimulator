// The editor for files of any size (desktop; src-tauri/src/large.rs). The file stays on the disk:
// this view holds a window of its rows, which grows while scrolling and is trimmed again behind,
// so the memory used does not depend on the file. The bar on the right stands for the whole file
// (by bytes). Every edit goes to the app process as row / column; undo, search, replace and save
// happen there. All calls for a document run one after another (its queue), in the order of the edits.
import { Annotation, Compartment, EditorSelection, EditorState, Prec, StateEffect, StateField, Text } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, drawSelection, dropCursor, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { indentUnit } from '@codemirror/language';
import { splitOptions } from '../editor/cm.js';
import { escapeHtml } from './dom.js';

/** Files above this size open here: the ordinary editor keeps the whole text (and slows down with it). */
export const LARGE_FILE = 10 * 1024 * 1024;
/** The window is trimmed when it holds more characters than this, to KEEP on both sides of the view. */
const TRIM_ABOVE = 1_200_000;
const KEEP = 350_000;

/** Changes of the window itself (rows loaded or dropped): not edits. */
const windowChange = Annotation.define();

// ───────── rows that go on in the next one (a long line shown in parts)

class SoftBreak extends WidgetType {
  eq() { return true; }
  toDOM() { const el = document.createElement('span'); el.className = 'large-soft'; el.textContent = '↩'; el.setAttribute('aria-hidden', 'true'); return el; }
}
const softMark = Decoration.widget({ widget: new SoftBreak(), side: 1 });
const addSoft = StateEffect.define();
const softRows = StateField.define({
  create: () => Decoration.none,
  update(marks, tr) {
    if (tr.docChanged) marks = marks.map(tr.changes);
    for (const effect of tr.effects) if (effect.is(addSoft)) marks = marks.update({ add: effect.value.map((at) => softMark.range(at)) });
    const { doc } = tr.state ?? {};
    // A mark only means something at the end of a row, and never on the last one.
    if (tr.docChanged && doc) marks = marks.update({ filter: (from) => from < doc.length && doc.lineAt(from).to === from });
    return marks;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** For each row of a state: the line breaks before it in the window, and whether it continues the row above. */
const countCache = new WeakMap();
function rowCounts(state) {
  let counts = countCache.get(state.doc);
  if (!counts) {
    const soft = new Set();
    state.field(softRows).between(0, state.doc.length, (from) => { soft.add(state.doc.lineAt(from).number); });
    counts = { before: new Uint32Array(state.doc.lines + 1), soft };
    for (let n = 2; n <= state.doc.lines; n += 1) counts.before[n] = counts.before[n - 1] + (soft.has(n - 1) ? 0 : 1);
    countCache.set(state.doc, counts);
  }
  return counts;
}

export class LargeEditor {
  /**
   * host: the element to fill. hooks: call(command, args), settings(), dark(), t(key, params), icon(name),
   * onChange(doc), onCursor(doc), onKey(event), notify(kind, text), onError(error), onBusy().
   */
  constructor(host, hooks) {
    this.host = host;
    this.hooks = hooks;
    this.doc = null;
    this.c = { options: new Compartment(), numbers: new Compartment(), readOnly: new Compartment() };
    host.innerHTML = '<div class="large-find cm-panel cm-search" hidden></div><div class="large-body"><div class="large-view"></div><div class="large-bar" role="scrollbar" aria-orientation="vertical"><i></i></div></div>';
    this.bar = host.querySelector('.large-bar');
    this.thumb = this.bar.firstElementChild;
    this.view = new EditorView({ parent: host.querySelector('.large-view'), state: EditorState.create({}) });
    this.view.scrollDOM.addEventListener('scroll', () => this.onScroll(), { passive: true });
    this.bar.addEventListener('pointerdown', (event) => this.dragBar(event));
    new ResizeObserver(() => this.onScroll()).observe(host);
    this.buildFind();
  }

  get large() { return this.doc?.large ?? null; }

  /** The app calls this with the answer of large_open: what a document needs here. */
  static attach(doc, opened) {
    doc.large = { id: opened.id, status: opened.reply.status, page: opened.reply.page, queue: Promise.resolve(), pending: 0, group: 1, typedAt: 0, locked: false, hit: null, loading: false, busy: null, state: null, scroll: null };
  }

  // ───────── calls

  /** Runs a job after the earlier ones; its answer's status is kept. */
  enqueue(doc, job) {
    const L = doc.large;
    L.pending += 1;
    const run = L.queue.then(async () => { if (!L.closed) return job(L); return null; });
    L.queue = run.catch(() => {}).then(() => { L.pending -= 1; });
    return run;
  }

  async call(L, command, args = {}) {
    const reply = await this.hooks.call(`large_${command}`, { id: L.id, ...args });
    if (reply?.status) {
      const counted = L.status.lines !== null;
      L.status = reply.status;
      if (!counted && reply.status.lines !== null) this.hooks.onBusy?.();
    }
    return reply;
  }

  /** A job that may take long or replaces the window: no typing meanwhile, progress in the status bar, Esc stops it. */
  async exclusive(doc, label, job) {
    const L = doc.large;
    // One after another: a save pressed while something else runs is made right after it.
    while (L.locked) await new Promise((resolve) => setTimeout(resolve, 20));
    if (L.closed) return null;
    L.locked = true;
    const started = Date.now();
    const timer = setInterval(async () => {
      if (Date.now() - started < 300) return;
      const reply = await this.hooks.call('large_status', { id: L.id }).catch(() => null);
      if (L.locked && reply) { L.busy = { label, permille: reply.status.permille }; this.hooks.onBusy?.(); }
    }, 300);
    try {
      return await this.enqueue(doc, job);
    } catch (error) {
      if (String(error?.message ?? error) === 'cancelled') this.hooks.notify('info', this.hooks.t('large.cancelled'));
      else this.hooks.onError(error);
      return null;
    } finally {
      clearInterval(timer);
      L.locked = false;
      L.busy = null;
      this.hooks.onBusy?.();
    }
  }

  cancel() {
    const L = this.large;
    if (!L?.busy) return false;
    this.hooks.call('large_cancel', { id: L.id }).catch(() => {});
    return true;
  }

  close(doc) {
    const L = doc.large;
    if (!L || L.closed) return;
    L.closed = true;
    clearTimeout(L.poll);
    if (this.doc === doc) { this.doc = null; this.view.setState(EditorState.create({})); }
    this.hooks.call('large_close', { id: L.id }).catch(() => {});
  }

  // ───────── the window

  extensions(doc) {
    const L = doc.large;
    return [
      softRows,
      this.c.options.of(this.options()),
      this.c.numbers.of(this.numbers(L)),
      this.c.readOnly.of(EditorState.readOnly.of(Boolean(doc.readOnly))),
      drawSelection(), dropCursor(), highlightSpecialChars(),
      EditorState.allowMultipleSelections.of(true),
      EditorState.changeFilter.of(() => !L.locked),
      EditorView.clipboardOutputFilter.of(() => this.selectedText()),
      Prec.highest(EditorView.domEventHandlers({ keydown: (event) => this.onKey(event) })),
      keymap.of([...defaultKeymap, indentWithTab]),
      EditorView.updateListener.of((update) => this.onUpdate(update)),
    ];
  }

  options() {
    const s = this.hooks.settings();
    return [
      splitOptions(s),
      EditorView.darkTheme.of(this.hooks.dark()),
      s.highlightActiveLine ? [highlightActiveLine(), highlightActiveLineGutter()] : [],
      EditorState.tabSize.of(s.tabSize),
      indentUnit.of(s.insertSpaces ? ' '.repeat(s.tabSize) : '\t'),
    ];
  }

  /** Line numbers of the file: nothing on the later rows of a long line, … while the lines are still counted. */
  numbers(L) {
    if (!this.hooks.settings().lineNumbers) return [];
    return lineNumbers({ formatNumber: (n, state) => {
      if (n > state.doc.lines) return String(Math.max(L.status.lines ?? 0, 9999));
      const counts = rowCounts(state);
      if (counts.soft.has(n - 1)) return '';
      return L.firstLine ? String(L.firstLine + counts.before[n]) : '…';
    } });
  }

  apply() {
    const L = this.large;
    if (!L?.state) return;
    this.view.dispatch({ effects: [this.c.options.reconfigure(this.options()), this.c.numbers.reconfigure(this.numbers(L)), this.c.readOnly.reconfigure(EditorState.readOnly.of(Boolean(this.doc.readOnly)))] });
    L.state = this.view.state;
  }

  show(doc) {
    if (this.doc && this.doc !== doc && this.large?.state) { this.large.state = this.view.state; this.large.scroll = this.view.scrollSnapshot(); }
    this.doc = doc;
    const L = doc.large;
    if (!L.state) this.reset(doc, L.page, null);
    else {
      this.view.setState(L.state);
      this.apply();
      if (L.scroll) this.view.dispatch({ effects: L.scroll });
    }
    delete L.page;
    this.updateFind();
    requestAnimationFrame(() => this.onScroll());
    this.watchCount(doc);
  }

  /** Until all lines are counted: asks now and then. */
  watchCount(doc) {
    const L = doc.large;
    clearTimeout(L.poll);
    if (L.closed || (L.status.lines !== null && L.firstLine)) return;
    L.poll = setTimeout(async () => {
      if (!L.locked) await this.enqueue(doc, () => this.call(L, 'status')).catch(() => {});
      this.takeFirstLine(doc);
      this.hooks.onCursor?.(doc);
      this.watchCount(doc);
    }, 300);
  }

  takeFirstLine(doc) {
    const L = doc.large;
    if (L.firstLine || !L.status.firstLine || L.pending) return;
    L.firstLine = L.status.firstLine;
    this.dispatch(doc, { effects: this.c.numbers.reconfigure(this.numbers(L)) });
  }

  dispatch(doc, spec) {
    const L = doc.large;
    if (this.doc === doc) { this.view.dispatch(spec); L.state = this.view.state; } else L.state = L.state.update(spec).state;
  }

  /** A whole new window. place: what to select and show (centred), or null for the top. */
  reset(doc, page, place, { y = 'center', select = true } = {}) {
    const L = doc.large;
    const lines = Text.of(page.text.split('\n'));
    L.base = page.base;
    L.atStart = page.atStart;
    L.atEnd = page.atEnd;
    L.firstLine = L.status.firstLine;
    L.tailSoft = page.soft.at(-1) === lines.lines - 1;
    const marks = page.soft.filter((i) => i < lines.lines - 1).map((i) => softMark.range(lines.line(i + 1).to));
    let state = EditorState.create({ doc: lines, extensions: [softRows.init(() => Decoration.set(marks)), this.extensions(doc)] });
    const range = place ? this.rangeOf(L, state, place) : EditorSelection.cursor(0);
    state = state.update({ selection: select ? range : EditorSelection.cursor(range.from) }).state;
    L.state = state;
    if (this.doc !== doc) { L.scroll = null; return; }
    this.view.setState(state);
    this.view.dispatch({ effects: EditorView.scrollIntoView(place ? range.head : 0, { y: place ? y : 'start', x: 'nearest' }) });
    L.state = this.view.state;
    this.watchCount(doc);
    requestAnimationFrame(() => this.onScroll());
  }

  rangeOf(L, state, place) {
    const at = (row, column) => { const line = state.doc.line(Math.max(1, Math.min(state.doc.lines, row - L.base + 1))); return Math.min(line.to, line.from + column); };
    return EditorSelection.range(at(place.fromRow, place.fromColumn), at(place.toRow, place.toColumn));
  }

  /** The answer of a command that moves somewhere. */
  go(doc, reply, options) {
    if (!reply) return false;
    const L = doc.large;
    if (reply.page) this.reset(doc, reply.page, reply.place, options);
    else if (reply.place) {
      const range = this.rangeOf(L, L.state, reply.place);
      this.dispatch(doc, { selection: range, effects: EditorView.scrollIntoView(range.head, { y: 'center' }) });
    }
    return Boolean(reply.place);
  }

  onScroll() {
    const L = this.large;
    if (!L?.state) return;
    this.drawBar();
    const s = this.view.scrollDOM;
    if (L.loading || L.locked || !s.clientHeight) return;
    const margin = Math.max(600, s.clientHeight * 1.5);
    const up = !L.atStart && s.scrollTop < margin;
    const down = !L.atEnd && s.scrollHeight - s.scrollTop - s.clientHeight < margin;
    if (up || down) this.more(this.doc, up);
  }

  async more(doc, up) {
    const L = doc.large;
    L.loading = true;
    try {
      await this.enqueue(doc, async () => {
        if (up ? L.atStart : L.atEnd) return;
        const { page } = await this.call(L, 'more', { up });
        if (up) this.prepend(doc, page); else this.append(doc, page);
        await this.trim(doc);
      });
    } catch (error) { L.atStart ||= up; L.atEnd ||= !up; this.hooks.onError(error); } finally { L.loading = false; }
    if (this.doc === doc) requestAnimationFrame(() => this.onScroll());
  }

  append(doc, page) {
    const L = doc.large;
    const end = L.state.doc.length;
    const lines = page.text.split('\n');
    const insert = Text.of(['', ...lines]);
    const marks = L.tailSoft ? [end] : [];
    const added = Text.of(lines);
    for (const i of page.soft) if (i < lines.length - 1) marks.push(end + 1 + added.line(i + 1).to);
    L.tailSoft = page.soft.at(-1) === lines.length - 1;
    L.atEnd = page.atEnd;
    this.dispatch(doc, { changes: { from: end, insert }, effects: addSoft.of(marks), selection: L.state.selection, annotations: windowChange.of(true), filter: false });
  }

  prepend(doc, page) {
    const L = doc.large;
    const lines = page.text.split('\n');
    const insert = Text.of([...lines, '']);
    const by = insert.length;
    const added = Text.of(lines);
    L.base = page.base;
    L.atStart = page.atStart;
    if (L.firstLine) L.firstLine -= lines.length - page.soft.length;
    const old = L.state.selection;
    const selection = EditorSelection.create(old.ranges.map((r) => EditorSelection.range(r.anchor + by, r.head + by)), old.mainIndex);
    const effects = [addSoft.of(page.soft.map((i) => added.line(i + 1).to))];
    // What is on the screen stays there. (Also the very first row: it moves behind the new ones.)
    if (this.doc === doc) effects.push(this.view.scrollSnapshot().map({ empty: false, mapPos: (at) => at + by }));
    this.dispatch(doc, { changes: { from: 0, insert }, selection, effects, annotations: windowChange.of(true), filter: false });
  }

  /** Drops the rows far from the view (never a selection). */
  async trim(doc) {
    const L = doc.large;
    const text = L.state.doc;
    if (text.length < TRIM_ABOVE || this.doc !== doc) return;
    const { from: seenFrom, to: seenTo } = this.view.viewport;
    const sel = L.state.selection;
    const marked = sel.ranges.some((r) => !r.empty);
    const low = Math.min(...sel.ranges.map((r) => r.from));
    const high = Math.max(...sel.ranges.map((r) => r.to));
    let first = text.lineAt(Math.max(0, Math.min(seenFrom - KEEP, marked ? low : Infinity))).number;
    let last = text.lineAt(Math.min(text.length, Math.max(seenTo + KEEP, marked ? high : 0))).number;
    if (first === 1 && last === text.lines) return;
    const counts = rowCounts(L.state);
    const changes = [];
    if (last < text.lines) {
      changes.push({ from: text.line(last).to, to: text.length });
      L.tailSoft = counts.soft.has(last);
      L.atEnd = false;
    }
    if (first > 1) {
      changes.push({ from: 0, to: text.line(first).from });
      if (L.firstLine) L.firstLine += counts.before[first];
      L.atStart = false;
    }
    const base = L.base;
    L.base += first - 1;
    // A cursor left behind comes along to the visible text: typing happens where one looks.
    const away = !marked && (low < text.line(first).from || high > text.line(last).to);
    const set = L.state.changes(changes);
    const selection = away ? EditorSelection.cursor(set.mapPos(text.lineAt(this.view.lineBlockAtHeight(this.view.scrollDOM.scrollTop).from).from, 1)) : sel.map(set);
    this.dispatch(doc, { changes: set, selection, effects: this.view.scrollSnapshot().map(set), annotations: windowChange.of(true), filter: false });
    await this.call(L, 'trim', { first: base + first - 1, last: base + last - 1 });
  }

  // ───────── edits

  onUpdate(update) {
    const doc = this.doc;
    const L = doc?.large;
    if (!L || !L.state) return;
    L.state = update.state;
    for (const tr of update.transactions) {
      if (!tr.docChanged || tr.annotation(windowChange)) continue;
      const typing = tr.isUserEvent('input.type') ? 'type' : tr.isUserEvent('delete.backward') || tr.isUserEvent('delete.forward') ? 'delete' : null;
      const now = Date.now();
      if (!typing || typing !== L.typing || now - L.typedAt > 800) L.group += 1;
      L.typing = typing;
      L.typedAt = now;
      L.hit = null;
      const text = tr.startState.doc;
      const edits = [];
      // (The last change first: the earlier places stay right.)
      tr.changes.iterChanges((from, to, _a, _b, insert) => {
        const [a, b] = [text.lineAt(from), text.lineAt(to)];
        edits.unshift({ fromRow: L.base + a.number - 1, fromColumn: from - a.from, toRow: L.base + b.number - 1, toColumn: to - b.from, text: insert.sliceString(0), group: L.group });
      });
      L.status = { ...L.status, dirty: true, canUndo: true, canRedo: false };
      const epoch = L.epoch ?? 0;
      this.enqueue(doc, async () => { if (epoch === (L.epoch ?? 0)) await this.call(L, 'edit', { edits }); }).catch((error) => this.failed(doc, error));
      this.hooks.onChange?.(doc);
    }
    if (update.selectionSet || update.docChanged) this.hooks.onCursor?.(doc);
  }

  /** An edit that could not be made (a character the file's character set does not have): the window shows the file again. */
  failed(doc, error) {
    const L = doc.large;
    if (L.closed) return;
    L.epoch = (L.epoch ?? 0) + 1;
    const at = L.status.start + Math.round((L.status.end - L.status.start) / 2);
    this.hooks.onError(error);
    this.exclusive(doc, '', async () => { this.go(doc, await this.call(L, 'load', { at })); this.hooks.onChange?.(doc); });
  }

  onKey(event) {
    if (event.key === 'Escape') {
      if (this.cancel()) { event.preventDefault(); return true; }
      if (!this.findHost.hidden) { this.closeFind(); event.preventDefault(); return true; }
    }
    const ctrl = (event.ctrlKey || event.metaKey) && !event.altKey;
    if (ctrl && !event.shiftKey && (event.key === 'Home' || event.key === 'End')) { event.preventDefault(); this.jump(event.key === 'Home' ? 0 : Infinity); return true; }
    if (this.hooks.onKey?.(event)) return true;
    // (The app leaves these keys to the editor; the history of this one is in the app process.)
    const key = event.key.toLowerCase();
    if (ctrl && (key === 'z' || (key === 'y' && !event.shiftKey))) {
      event.preventDefault();
      const redo = key === 'y' || event.shiftKey;
      if (this.canUndo(redo)) this.undo(redo);
      return true;
    }
    return false;
  }

  /** The selected text; the parts of a long line are one line again. */
  selectedText() {
    const state = this.view.state;
    const { soft } = rowCounts(state);
    return state.selection.ranges.filter((r) => !r.empty).map((r) => {
      let out = '';
      const last = state.doc.lineAt(r.to).number;
      for (let n = state.doc.lineAt(r.from).number; n <= last; n += 1) {
        const line = state.doc.line(n);
        out += state.doc.sliceString(Math.max(r.from, line.from), Math.min(r.to, line.to));
        if (n < last && !soft.has(n)) out += '\n';
      }
      return out;
    }).join('\n');
  }

  insert(text) {
    this.view.dispatch(this.view.state.replaceSelection(this.view.state.toText(text)), { userEvent: 'input.paste', scrollIntoView: true });
    this.focus();
  }

  deleteSelection() { this.view.dispatch(this.view.state.replaceSelection(''), { userEvent: 'delete.cut' }); this.focus(); }
  focus() { this.view.focus(); }

  canUndo(redo = false) { const s = this.large?.status; return Boolean(redo ? s?.canRedo : s?.canUndo); }

  undo(redo = false) {
    const doc = this.doc;
    const L = doc.large;
    L.group += 1;
    L.hit = null;
    return this.exclusive(doc, '', async () => { this.go(doc, await this.call(L, 'undo', { redo }), { select: false }); this.hooks.onChange?.(doc); });
  }

  // ───────── moving

  /** To a byte offset (0 … the size). */
  jump(at, { y = 'start' } = {}) {
    const doc = this.doc;
    const L = doc.large;
    const target = Math.min(Math.max(0, Math.floor(at)), L.status.size);
    return this.exclusive(doc, '', async () => this.go(doc, await this.call(L, 'load', { at: target }), { y: target >= L.status.size ? 'end' : y }));
  }

  /** To a line (1-based). Waits while the lines are still being counted. */
  goToLine(line) {
    const doc = this.doc;
    const L = doc.large;
    return this.exclusive(doc, this.hooks.t('large.counting'), async () => {
      for (;;) {
        const reply = await this.call(L, 'load_line', { line });
        if (reply) { this.go(doc, reply, { y: 'center' }); break; }
        if (L.closed) break;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      this.focus();
    });
  }

  cursorInfo() {
    const L = this.large;
    const state = this.view.state;
    const main = state.selection.main;
    const line = state.doc.lineAt(main.head);
    const counts = rowCounts(state);
    // In a later part of a long line the column counts from the line's start, as far as it is loaded.
    let from = line.number;
    let col = main.head - line.from + 1;
    while (counts.soft.has(from - 1)) { from -= 1; col += state.doc.line(from).length; }
    return { line: L.firstLine ? L.firstLine + counts.before[line.number] : null, lines: L.status.lines, col, selected: state.selection.ranges.reduce((sum, r) => sum + r.to - r.from, 0) };
  }

  /** The byte offset of a place in the window (near enough for the bar and for "replace all"). */
  byteAt(pos) {
    const { status, state } = this.large;
    return status.start + Math.round((status.end - status.start) * (pos / Math.max(1, state.doc.length)));
  }

  drawBar() {
    const L = this.large;
    if (!L || this.dragging) return;
    const s = this.view.scrollDOM;
    const top = this.byteAt(this.view.lineBlockAtHeight(s.scrollTop).from);
    const bottom = this.byteAt(this.view.lineBlockAtHeight(s.scrollTop + s.clientHeight).to);
    const size = Math.max(1, L.status.size);
    const track = this.bar.clientHeight;
    const height = Math.max(28, Math.min(track, track * (bottom - top) / size));
    const atTop = L.atStart && s.scrollTop <= 1;
    const atBottom = L.atEnd && s.scrollTop + s.clientHeight >= s.scrollHeight - 1;
    const ratio = atTop ? 0 : atBottom ? 1 : Math.min(1, top / Math.max(1, size - (bottom - top)));
    this.thumb.style.height = `${height}px`;
    this.thumb.style.top = `${ratio * (track - height)}px`;
  }

  dragBar(event) {
    if (event.button !== 0 || !this.large) return;
    event.preventDefault();
    const box = this.bar.getBoundingClientRect();
    const height = this.thumb.offsetHeight;
    const hold = event.target === this.thumb ? event.clientY - this.thumb.getBoundingClientRect().top : height / 2;
    this.dragging = true;
    this.bar.classList.add('dragging');
    let wanted = null;
    let working = false;
    const work = async () => {
      if (working) return;
      working = true;
      while (wanted !== null) { const ratio = wanted; wanted = null; await this.jump(ratio >= 1 ? Infinity : this.large.status.size * ratio); }
      working = false;
      if (!this.dragging) this.onScroll();
    };
    const move = (e) => {
      const top = Math.max(0, Math.min(box.height - height, e.clientY - box.top - hold));
      this.thumb.style.top = `${top}px`;
      wanted = top / Math.max(1, box.height - height);
      work();
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      this.dragging = false;
      this.bar.classList.remove('dragging');
      this.focus();
      if (!working) this.onScroll();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    move(event);
  }

  // ───────── find and replace

  buildFind() {
    this.findHost = this.host.querySelector('.large-find');
    this.query = { text: '', caseSensitive: false, regex: false };
    this.findHost.addEventListener('click', (event) => {
      const what = event.target.closest('[data-large-find]')?.dataset.largeFind;
      if (what === 'next') this.find(false);
      else if (what === 'previous') this.find(true);
      else if (what === 'replace') this.replace();
      else if (what === 'replaceAll') this.replaceAll();
      else if (what === 'close') this.closeFind();
    });
    this.findHost.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!this.cancel()) this.closeFind(); }
      else if (event.key === 'Enter' && event.target.matches('input[name="find"]')) { event.preventDefault(); this.find(event.shiftKey); }
      else if (event.key === 'Enter' && event.target.matches('input[name="with"]')) { event.preventDefault(); this.replace(); }
    });
  }

  drawFind() {
    const { t } = this.hooks;
    const values = { find: this.findHost.querySelector('[name="find"]')?.value ?? '', with: this.findHost.querySelector('[name="with"]')?.value ?? '', case: this.findHost.querySelector('[name="case"]')?.checked, regex: this.findHost.querySelector('[name="regex"]')?.checked };
    const button = (id) => `<button type="button" class="cm-button" data-large-find="${id}">${escapeHtml(t(`large.${id}`))}</button>`;
    const check = (id, disabled) => `<label><input type="checkbox" name="${id}" ${values[id] ? 'checked' : ''} ${disabled ? 'disabled' : ''}>${escapeHtml(t(`large.${id}`))}</label>`;
    this.findHost.innerHTML = `<input class="cm-textfield" name="find" placeholder="${escapeHtml(t('action.find'))}" aria-label="${escapeHtml(t('action.find'))}" value="${escapeHtml(values.find)}">
      ${button('next')}${button('previous')}${check('case')}${check('regex', !this.doc?.encoding?.startsWith('utf-8'))}<br>
      <input class="cm-textfield" name="with" placeholder="${escapeHtml(t('action.replace'))}" aria-label="${escapeHtml(t('action.replace'))}" value="${escapeHtml(values.with)}" ${this.doc?.readOnly ? 'disabled' : ''}>
      ${this.doc?.readOnly ? '' : button('replace') + button('replaceAll')}
      <button type="button" class="large-find-close" data-large-find="close" title="${escapeHtml(t('action.close'))}" aria-label="${escapeHtml(t('action.close'))}">×</button>`;
  }

  updateFind() { if (!this.findHost.hidden) this.drawFind(); }

  openFind(replace = false) {
    this.findHost.hidden = false;
    this.drawFind();
    const input = this.findHost.querySelector('[name="find"]');
    const main = this.view.state.selection.main;
    const selected = this.view.state.sliceDoc(main.from, Math.min(main.to, main.from + 200));
    if (selected && !selected.includes('\n')) input.value = selected;
    const focus = replace && input.value ? this.findHost.querySelector('[name="with"]') : input;
    focus.focus();
    focus.select();
  }

  closeFind() { this.findHost.hidden = true; this.focus(); }

  readQuery() {
    const field = (name) => this.findHost.querySelector(`[name="${name}"]`);
    return { text: field('find').value, caseSensitive: field('case').checked, regex: field('regex').checked && !field('regex').disabled };
  }

  async find(backward, from = null) {
    const doc = this.doc;
    const L = doc.large;
    if (this.findHost.hidden) this.openFind();
    const query = this.readQuery();
    if (!query.text) return false;
    const main = this.view.state.selection.main;
    const pos = backward ? main.from : main.to;
    const line = this.view.state.doc.lineAt(pos);
    const found = await this.exclusive(doc, this.hooks.t('large.searching'), async () => {
      const reply = await this.call(L, 'find', { query, at: from ?? [L.base + line.number - 1, pos - line.from], backward });
      const hit = this.go(doc, reply);
      L.hit = hit ? { from: reply.place.from, to: reply.place.to, key: JSON.stringify(query) } : null;
      return hit;
    });
    if (found === false) this.hooks.notify('info', this.hooks.t('hex.notFound'));
    return Boolean(found);
  }

  async replace() {
    const doc = this.doc;
    const L = doc.large;
    const query = this.readQuery();
    const hit = L.hit;
    const main = this.view.state.selection.main;
    if (!hit || main.empty || hit.key !== JSON.stringify(query)) { await this.find(false); return; }
    L.group += 1;
    const after = await this.exclusive(doc, '', async () => {
      const reply = await this.call(L, 'replace', { query, with: this.replacement(), from: hit.from, to: hit.to, group: L.group });
      this.go(doc, reply);
      this.hooks.onChange?.(doc);
      return reply.place?.to ?? null;
    });
    await this.find(false, after);
  }

  replacement() { return this.findHost.querySelector('[name="with"]').value; }

  async replaceAll() {
    const doc = this.doc;
    const L = doc.large;
    const query = this.readQuery();
    if (!query.text || doc.readOnly) return;
    L.group += 1;
    L.hit = null;
    const at = this.byteAt(this.view.state.selection.main.head);
    const count = await this.exclusive(doc, this.hooks.t('large.replacing'), async () => {
      const reply = await this.call(L, 'replace_all', { query, with: this.replacement(), at, group: L.group });
      this.go(doc, reply, { select: false });
      this.hooks.onChange?.(doc);
      return reply.count;
    });
    if (count !== null) this.hooks.notify(count ? 'success' : 'info', count ? this.hooks.t('large.replaced', { n: count.toLocaleString() }) : this.hooks.t('hex.notFound'));
  }

  /** Writes the document to a path; the answer is { mtime, size }, or null when it failed or was stopped. */
  save(doc, path) {
    const L = doc.large;
    return this.exclusive(doc, this.hooks.t('large.saving'), async () => {
      L.group += 1;
      L.typing = null;
      const stat = await this.hooks.call('large_save', { id: L.id, path });
      await this.call(L, 'status');
      return stat;
    });
  }
}
