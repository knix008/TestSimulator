// A cell's text while it is typed (in the cell or in the formula bar): parts of it may have a look of their own,
// and its context menu is ours, with the text commands in a strip. The editor calls in at the points marked there.
import { formulaRefs } from './refs.js';

/** What a part of a text may have; the rest of a style belongs to the whole cell. */
const PART_KEYS = ['font', 'size', 'bold', 'italic', 'underline', 'underlineKind', 'strike', 'color', 'vert'];
/** Pixels in a point. */
const PT = 4 / 3;
const ON_OFF = ['bold', 'italic', 'underline', 'strike'];
/** Commands of the strip over a text, and over a formula (looks go on typed text only). */
const TEXT_BAR = ['cut', 'copy', 'paste', 'selectAll', 'sh.fontGrow', 'sh.fontShrink', 'sh.textColor', 'sh.bold', 'sh.italic', 'sh.underline', 'sh.strike', 'sh.superscript', 'sh.subscript', 'hanja'];
const FORMULA_BAR = ['cut', 'copy', 'paste', 'selectAll', 'sh.absoluteRef', 'sh.evaluatePart'];

const same = (a, b) => a === b || JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});

export class RichEdit {
  constructor(editor) {
    this.e = editor;
    this.looks = null; // one entry a UTF-16 unit: null or the properties that differ from the cell's
    this.text = '';
    this.sel = null; // the last selection in the cell input or the formula bar: { field, start, end }
    this.view = document.createElement('div');
    this.view.className = 'sheet-rich-view';
    this.view.hidden = true;
    editor.input.before(this.view);
    for (const field of [editor.input, editor.bar]) {
      field.addEventListener('contextmenu', (event) => this.onMenu(event, field));
      field.addEventListener('select', () => this.remember(field));
      field.addEventListener('blur', () => { this.remember(field); this.drawCaret(); });
      field.addEventListener('focus', () => this.drawCaret());
    }
    this.nodes = [];
    editor.input.addEventListener('mousedown', (event) => this.onPress(event));
    this.onSelect = () => { if (!this.view.hidden) this.drawCaret(); if (this.next && this.editing && this.where().start !== this.next.at) this.next = null; };
    document.addEventListener('selectionchange', this.onSelect);
    editor.input.addEventListener('keyup', this.onSelect);
  }

  get editing() { return this.e.mode !== 'ready'; }
  get formula() { return this.e.input.value.startsWith('='); }

  remember(field) {
    if (this.editing) this.sel = { field, start: field.selectionStart, end: field.selectionEnd };
  }

  /** The field being typed in, and its selection (kept while a menu or a button has the focus). */
  where() {
    const active = document.activeElement;
    if (active === this.e.input || active === this.e.bar) this.remember(active);
    return this.sel ?? { field: this.e.input, start: 0, end: 0 };
  }

  // ───────────────────────── along with the editor

  /** Editing starts with `value`: the looks of the cell's parts come along when its text does. */
  begin(value, cell) {
    this.text = value;
    this.looks = null;
    this.next = null;
    this.sel = null;
    if (cell?.rich?.length && value && value === cell.v && !value.startsWith('=')) {
      this.looks = new Array(value.length).fill(null);
      cell.rich.forEach((run, i) => {
        const { at, ...look } = run;
        this.looks.fill(Object.keys(look).length ? look : null, at, cell.rich[i + 1]?.at ?? value.length);
      });
    }
    this.draw();
  }

  /** The text changed: the looks move with it; what was typed takes the look before it. */
  follow() {
    const now = this.e.input.value;
    const { next } = this;
    if (next && !this.looks && now !== this.text) this.looks = new Array(this.text.length).fill(null);
    if (this.looks && now !== this.text) {
      const old = this.text;
      let a = 0;
      while (a < old.length && a < now.length && old[a] === now[a]) a += 1;
      let b = 0;
      while (b < old.length - a && b < now.length - a && old[old.length - 1 - b] === now[now.length - 1 - b]) b += 1;
      // "aa|" + "a": the caret says where the new text went.
      const caret = (document.activeElement === this.e.bar ? this.e.bar : this.e.input).selectionStart;
      const added = now.length - a - b;
      if (added > 0 && old.length - a - b === 0 && caret - added >= 0 && caret - added < a) a = caret - added;
      const gone = old.length - now.length + added;
      const look = next && a === next.at && added > 0 ? next.look : this.looks[Math.max(0, a - 1)] ?? null;
      this.looks.splice(a, gone, ...new Array(added).fill(a > 0 ? look : this.looks[0] ?? null));
    }
    if (now !== this.text) this.next = null;
    if (this.looks && !this.looks.some(Boolean)) this.looks = null;
    this.text = now;
    this.draw();
  }

  destroy() { document.removeEventListener('selectionchange', this.onSelect); }

  end() {
    this.looks = null;
    this.next = null;
    this.text = '';
    this.sel = null;
    this.view.hidden = true;
    this.e.input.classList.remove('rich');
  }

  /** The op that keeps the looks with the cell's new text (nothing when there are none and were none). */
  op(sheet, r, c, value, cell) {
    const has = this.looks?.some(Boolean) && value === this.text && !value.startsWith('=');
    if (!has && !cell?.rich?.length) return null;
    const runs = [];
    if (has) this.looks.forEach((look, at) => { if (!at || !same(look, this.looks[at - 1])) runs.push({ at, ...(look ?? {}) }); });
    return { op: 'rich', sheet, r, c, runs };
  }

  // ───────────────────────── looks of a selected part

  /** Whether a look given now goes on the selected part of the text being typed (else on the cells). */
  takes(patch) {
    if (!this.editing || this.formula) return false;
    const { start, end } = this.where();
    // With only a caret in the text, the look is for what is typed next.
    return (end > start || start > 0) && Object.keys(patch).some((k) => PART_KEYS.includes(k));
  }

  /** The style of the selected text: the cell's with the part's over it. */
  style(base) {
    if (!this.editing || (!this.looks && !this.next)) return base;
    const { start, end } = this.where();
    if (this.next && start === end && this.next.at === start) return { ...base, ...this.next.look };
    return { ...base, ...(this.looks?.[start === end ? start - 1 : start] ?? {}) };
  }

  give(patch) {
    const { field, start, end } = this.where();
    const value = this.e.input.value;
    const { r, c } = this.e.editing;
    const base = this.e.style(this.e.cell(r, c, this.e.editSheet));
    this.text = value;
    const patched = (from) => {
      const look = { ...(from ?? {}) };
      for (const [k, v] of Object.entries(patch)) {
        if (!PART_KEYS.includes(k)) continue;
        const own = v ?? (ON_OFF.includes(k) ? false : null);
        // The cell has it already: the part needs no word of its own.
        if (own === (base[k] ?? (ON_OFF.includes(k) ? false : null))) delete look[k];
        else look[k] = k === 'vert' ? own ?? 'none' : k === 'color' ? own ?? '#000000' : own;
        if (look[k] === null) delete look[k];
      }
      return Object.keys(look).length ? look : null;
    };
    if (start === end) this.next = { at: start, look: patched(this.next?.at === start ? this.next.look : this.looks?.[start - 1]) };
    else {
      this.looks ??= new Array(value.length).fill(null);
      for (let i = start; i < end; i += 1) this.looks[i] = patched(this.looks[i]);
      if (!this.looks.some(Boolean)) this.looks = null;
    }
    this.draw();
    field.focus({ preventScroll: true });
    field.setSelectionRange(start, end);
    this.e.ctx.refresh(this.e, 'mode');
  }

  /** In place of the cell input's own text: the same text with the fonts, sizes, colours and lines of its parts. The
      input under it keeps taking the keys; its caret and its selection are drawn here, where the letters are. */
  draw() {
    const { input } = this.e;
    const on = Boolean(this.looks?.some(Boolean)) && this.editing && !this.formula;
    const was = !this.view.hidden;
    this.view.hidden = !on;
    input.classList.toggle('rich', on);
    if (!on) { if (was && this.editing) this.e.placeInput(); return; }
    const base = this.e.style(this.e.cell(this.e.editing.r, this.e.editing.c, this.e.editSheet));
    const box = document.createDocumentFragment();
    const text = input.value;
    this.nodes = [];
    const add = (letters, at, look) => {
      const span = document.createElement('span');
      const node = document.createTextNode(letters);
      span.append(node);
      this.nodes.push({ node, at });
      const small = look.vert === 'super' || look.vert === 'sub';
      const px = (look.size ?? 11) * PT * this.e.zoom * (small ? 0.66 : 1);
      span.style.font = `${look.italic ? 'italic ' : ''}${look.bold ? '700 ' : '400 '}${px}px/1.25 "${look.font || 'Malgun Gothic'}", "Segoe UI", sans-serif`;
      const lines = [look.underline && 'underline', look.strike && 'line-through'].filter(Boolean).join(' ');
      span.style.color = look.color || '#111';
      if (lines) span.style.textDecoration = `${lines}${look.underlineKind?.startsWith('double') ? ' double' : ''}`;
      if (small) { span.dataset.vert = look.vert; span.style.verticalAlign = look.vert; }
      box.append(span);
    };
    for (let i = 0; i < text.length;) {
      let j = i + 1;
      while (j < text.length && same(this.looks[j], this.looks[i])) j += 1;
      add(text.slice(i, j), i, { ...base, ...(this.looks[i] ?? {}) });
      i = j;
    }
    // A letter without width at the end: an empty last line has its height and the caret a place.
    add('\u200b', text.length, { ...base, ...(this.looks[text.length - 1] ?? {}), vert: undefined });
    this.view.replaceChildren(box);
    const s = this.view.style;
    for (const k of ['font', 'left', 'top', 'minWidth', 'maxWidth', 'textAlign']) s[k] = input.style[k];
    s.width = 'max-content';
    s.height = 'auto';
    // The input is as large as the text with its own sizes.
    const w = this.view.offsetWidth; const h = Math.max(this.view.offsetHeight, this.e.cellRect(this.e.editing.r, this.e.editing.c).h);
    if (this.e.rtl) s.left = input.style.left = `${parseFloat(input.style.left) + parseFloat(input.style.width) - w}px`;
    s.width = input.style.width = `${w}px`;
    s.height = input.style.height = `${h}px`;
    this.drawCaret();
  }

  /** Where the caret stands before the letter at `offset`, from the view's corner. */
  caretAt(offset) {
    const home = this.view.getBoundingClientRect();
    const entry = this.nodes.findLast((n) => n.at < offset && offset <= n.at + n.node.length) ?? this.nodes[0];
    const range = document.createRange();
    const k = Math.min(entry.node.length, offset - entry.at);
    range.setStart(entry.node, Math.max(0, k)); range.collapse(true);
    let r = [...range.getClientRects()].at(-1);
    if (!r?.height || this.e.input.value[offset - 1] === '\n') {
      // After a line end: the next letter's left edge.
      const next = this.nodes.find((n) => n.at <= offset && offset < n.at + n.node.length) ?? this.nodes.at(-1);
      range.setStart(next.node, Math.max(0, Math.min(next.node.length - 1, offset - next.at))); range.setEnd(next.node, Math.min(next.node.length, offset - next.at + 1));
      r = range.getClientRects()[0] ?? r;
    }
    return r ? { x: r.left - home.left, y: r.top - home.top, h: r.height } : { x: 3, y: 1, h: 16 };
  }

  drawCaret() {
    for (const el of this.view.querySelectorAll('i')) el.remove();
    const { input } = this.e;
    if (this.view.hidden || document.activeElement !== input) return;
    const { selectionStart: start, selectionEnd: end } = input;
    const put = (className, css) => { const el = document.createElement('i'); el.className = className; Object.assign(el.style, css); this.view.append(el); };
    if (start === end) {
      const c = this.caretAt(start);
      put('rich-caret', { left: `${c.x}px`, top: `${c.y}px`, height: `${c.h}px` });
      return;
    }
    const home = this.view.getBoundingClientRect();
    for (const { node, at } of this.nodes) {
      const a = Math.max(0, start - at); const b = Math.min(node.length, end - at);
      if (b <= a) continue;
      const range = document.createRange();
      range.setStart(node, a); range.setEnd(node, b);
      for (const r of range.getClientRects()) if (r.width) put('rich-sel', { left: `${r.left - home.left}px`, top: `${r.top - home.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    }
  }

  /** The place in the text under a point of the window. */
  offsetAt(x, y) {
    const { input } = this.e;
    this.view.style.pointerEvents = 'auto'; input.style.pointerEvents = 'none';
    const box = this.view.getBoundingClientRect();
    const range = document.caretRangeFromPoint?.(Math.max(box.left + 1, Math.min(box.right - 2, x)), Math.max(box.top + 2, Math.min(box.bottom - 3, y)));
    this.view.style.pointerEvents = ''; input.style.pointerEvents = '';
    const entry = range && this.nodes.find((n) => n.node === range.startContainer);
    return entry ? Math.min(input.value.length, entry.at + range.startOffset) : input.value.length;
  }

  /** The pointer on a text with looks: the letters are where the view shows them, not where the input has them. */
  onPress(event) {
    if (this.view.hidden || event.button !== 0) return;
    event.preventDefault();
    const { input } = this.e;
    input.focus({ preventScroll: true });
    const at = this.offsetAt(event.clientX, event.clientY);
    const word = (i) => { const t = input.value; let a = i; let b = i; while (a > 0 && /[\p{L}\p{N}_]/u.test(t[a - 1])) a -= 1; while (b < t.length && /[\p{L}\p{N}_]/u.test(t[b])) b += 1; return a === b ? [i, Math.min(t.length, i + 1)] : [a, b]; };
    const from = event.shiftKey ? (input.selectionStart === at ? input.selectionEnd : input.selectionStart) : at;
    let [a, b] = event.detail >= 3 ? [0, input.value.length] : event.detail === 2 ? word(at) : [from, at];
    const set = () => { input.setSelectionRange(Math.min(a, b), Math.max(a, b), b < a ? 'backward' : 'forward'); this.remember(input); this.drawCaret(); this.e.ctx.refresh(this.e, 'mode'); };
    set();
    if (event.detail > 1) return;
    const move = (e) => { [a, b] = [from, this.offsetAt(e.clientX, e.clientY)]; set(); };
    const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); };
    addEventListener('mousemove', move);
    addEventListener('mouseup', up);
  }

  // ───────────────────────── cut, copy, paste inside the text

  clipboard(what) {
    const { field, start, end } = this.where();
    field.focus({ preventScroll: true });
    field.setSelectionRange(start, end);
    if (end <= start || document.execCommand(what)) return;
    this.e.ctx.writeText(field.value.slice(start, end));
    if (what === 'cut') this.insert('');
  }

  /** Puts `text` in place of the selection. */
  insert(text) {
    const { field, start, end } = this.where();
    field.focus({ preventScroll: true });
    field.setSelectionRange(start, end);
    // As typing would (so that undo in the field works); else by hand.
    if (text ? document.execCommand('insertText', false, text) : document.execCommand('delete')) return;
    field.setRangeText(text, start, end, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  selectAll() {
    const { field } = this.where();
    field.focus({ preventScroll: true });
    field.select();
    this.remember(field);
  }

  // ───────────────────────── the context menu

  onMenu(event, field) {
    // The formula bar of a cell that is not edited yet: pressing in it began the editing.
    if (!this.editing) return;
    event.preventDefault();
    event.stopPropagation();
    this.remember(field);
    const { start, end } = this.sel;
    const value = field.value;
    const formula = value.startsWith('=');
    const ref = formula && formulaRefs(value).some((x) => end >= x.start && start <= x.end);
    this.e.ctx.editMenu?.(this.e, { left: event.clientX, top: event.clientY }, {
      selected: end > start,
      formula,
      bar: (formula ? FORMULA_BAR : TEXT_BAR).filter((id) => id !== 'sh.absoluteRef' || ref),
      plain: formula ? ['cut', 'copy', 'paste', 'selectAll', 'sep', 'sh.insertFunction', 'sh.functionArgs', 'sh.pasteName', ...(ref ? ['sh.absoluteRef'] : [])] : ['cut', 'copy', 'paste', 'selectAll', 'sep', 'sh.textColor'],
    });
  }
}
