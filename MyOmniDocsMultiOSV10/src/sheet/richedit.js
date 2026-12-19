// A cell's text while it is typed (in the cell or in the formula bar): parts of it may have a look of their own,
// and its context menu is ours, with the text commands in a strip. The editor calls in at the points marked there.
import { formulaRefs } from './refs.js';

/** What a part of a text may have; the rest of a style belongs to the whole cell. */
const PART_KEYS = ['font', 'size', 'bold', 'italic', 'underline', 'underlineKind', 'strike', 'color', 'vert'];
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
      field.addEventListener('blur', () => this.remember(field));
    }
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
      const look = this.looks[Math.max(0, a - 1)] ?? null;
      this.looks.splice(a, gone, ...new Array(added).fill(a > 0 ? look : this.looks[0] ?? null));
    }
    this.text = now;
    this.draw();
  }

  end() {
    this.looks = null;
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
    return end > start && Object.keys(patch).some((k) => PART_KEYS.includes(k));
  }

  /** The style of the selected text: the cell's with the part's over it. */
  style(base) {
    if (!this.editing || !this.looks) return base;
    const { start } = this.where();
    return { ...base, ...(this.looks[start] ?? {}) };
  }

  give(patch) {
    const { field, start, end } = this.where();
    const value = this.e.input.value;
    const { r, c } = this.e.editing;
    const base = this.e.style(this.e.cell(r, c, this.e.editSheet));
    if (!this.looks) this.looks = new Array(value.length).fill(null);
    this.text = value;
    for (let i = start; i < end; i += 1) {
      const look = { ...(this.looks[i] ?? {}) };
      for (const [k, v] of Object.entries(patch)) {
        if (!PART_KEYS.includes(k)) continue;
        const own = v ?? (ON_OFF.includes(k) ? false : null);
        // The cell has it already: the part needs no word of its own.
        if (own === (base[k] ?? (ON_OFF.includes(k) ? false : null))) delete look[k];
        else look[k] = k === 'vert' ? own ?? 'none' : k === 'color' ? own ?? '#000000' : own;
        if (look[k] === null) delete look[k];
      }
      this.looks[i] = Object.keys(look).length ? look : null;
    }
    if (!this.looks.some(Boolean)) this.looks = null;
    this.draw();
    field.focus({ preventScroll: true });
    field.setSelectionRange(start, end);
    this.e.ctx.refresh(this.e, 'mode');
  }

  /** Behind the cell input: the same text with its colours, lines and weights (widths stay the input's own). */
  draw() {
    const { input } = this.e;
    const on = Boolean(this.looks?.some(Boolean)) && this.editing && !this.formula;
    this.view.hidden = !on;
    input.classList.toggle('rich', on);
    if (!on) return;
    const base = this.e.style(this.e.cell(this.e.editing.r, this.e.editing.c, this.e.editSheet));
    const box = document.createDocumentFragment();
    const text = input.value;
    for (let i = 0; i < text.length;) {
      let j = i + 1;
      while (j < text.length && same(this.looks[j], this.looks[i])) j += 1;
      const look = { ...base, ...(this.looks[i] ?? {}) };
      const span = document.createElement('span');
      span.textContent = text.slice(i, j);
      const lines = [look.underline && 'underline', look.strike && 'line-through'].filter(Boolean).join(' ');
      span.style.color = look.color || '#111';
      if (lines) span.style.textDecoration = `${lines}${look.underlineKind?.startsWith('double') ? ' double' : ''}`;
      // Bold and slanted without changing how wide the letters are: the caret of the input stays on them.
      if (look.bold && !base.bold) span.style.webkitTextStroke = '0.6px currentColor';
      if (look.italic && !base.italic) span.style.fontStyle = 'oblique 12deg';
      if (look.vert === 'super' || look.vert === 'sub') span.dataset.vert = look.vert;
      box.append(span);
      i = j;
    }
    this.view.replaceChildren(box);
    const s = this.view.style;
    for (const k of ['font', 'left', 'top', 'width', 'minWidth', 'maxWidth', 'height', 'textAlign']) s[k] = input.style[k];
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
