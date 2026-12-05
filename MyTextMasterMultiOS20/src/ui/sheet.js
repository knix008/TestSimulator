// The grid view of CSV / TSV documents, like a spreadsheet: column letters and row numbers, a name
// box and formula bar, cell selection with the mouse and keys, editing in the cell (IME friendly),
// formulas (domain/formula.js), copy / cut / paste with Excel, fill down / right and the fill
// handle, AutoSum, inserting and deleting rows and columns, sorting, filters, find, a header row
// that stays on top, column widths (drag or double-click to fit) and the selection's sum / average /
// count. Every change is written back to the document's text (hooks.onChange), so saving, undo and
// the text view all work on the same CSV.
import { cellName, clipboardRows, columnName, parseTable, rowsToClipboard, tableText } from '../domain/csv.js';
import { createEvaluator, displayValue, isError, isFormula, literalValue, moveReferences, shiftFormula, FUNCTION_NAMES } from '../domain/formula.js';
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';

const ROW_H = 24;
const HEAD_W = 52;
const MIN_W = 36;
const DEFAULT_W = 96;
const EXTRA_ROWS = 100;
const EXTRA_COLS = 10;
const MAX_ROWS = 1_048_576;
const MAX_COLS = 16_384;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Buttons of the sheet bar: [id, icon, label key, shortcut]. */
const BAR = [
  ['header', 'headerRow', 'sheet.header'],
  'sep',
  ['sortAsc', 'sortAsc', 'sheet.sortAsc'],
  ['sortDesc', 'sortDesc', 'sheet.sortDesc'],
  ['filter', 'filter', 'sheet.filter', 'Ctrl+Shift+L'],
  'sep',
  ['alignLeft', 'textAlignLeft', 'sheet.alignLeft'],
  ['alignCenter', 'textAlignCenter', 'sheet.alignCenter'],
  ['alignRight', 'textAlignRight', 'sheet.alignRight'],
  'sep',
  ['insertRow', 'rowInsert', 'sheet.insertRowAbove'],
  ['deleteRow', 'rowDelete', 'sheet.deleteRows'],
  ['insertCol', 'colInsert', 'sheet.insertColLeft'],
  ['deleteCol', 'colDelete', 'sheet.deleteCols'],
  'sep',
  ['autoSum', 'autoSum', 'sheet.autoSum', 'Alt+='],
  ['fillDown', 'fillDown', 'sheet.fillDown', 'Ctrl+D'],
  ['fillRight', 'fillRight', 'sheet.fillRight', 'Ctrl+R'],
  ['fit', 'fitWidth', 'sheet.fitColumns'],
  ['freezeCol', 'freezeCol', 'sheet.freezeCol'],
  'sep',
  ['dedupe', 'dedupe', 'sheet.dedupe'],
  ['textToColumns', 'textToColumns', 'sheet.textToColumns'],
  ['toValues', 'toValues', 'sheet.toValues'],
  ['replace', 'replace', 'sheet.replace', 'Ctrl+H'],
];

const DELIMITERS = [[',', 'sheet.delimComma'], ['\t', 'sheet.delimTab'], [';', 'sheet.delimSemicolon'], [' ', 'sheet.delimSpace'], ['|', 'sheet.delimPipe'], ['-', 'sheet.delimDash'], ['/', 'sheet.delimSlash']];

export class SheetView {
  /**
   * hooks: onChange(text), t(key, params), menu(items, at), notify(kind, text), readOnly(),
   * undo(), redo(), copyText(text), readClipboard(), onTextView(), onKey(event) (app shortcuts).
   */
  constructor(host, hooks) {
    this.host = host;
    this.hooks = hooks;
    this.doc = null;
    this.rows = [['']];
    this.raw = new WeakMap();
    this.delimiter = ',';
    this.finalNewline = true;
    this.lastText = null;
    this.views = new WeakMap(); // per document: widths, selection, scroll, header, filters
    this.editing = null; // { row, col, mode: 'enter' | 'edit', original }
    this.clip = null; // the last copy inside the sheet: { text, raws, cut, r0, c0, r1, c1 }
    this.found = null;
    this.drag = null;
    this.frame = 0;
    this.build();
  }

  t(key, params) { return this.hooks.t(key, params); }

  // ───────────────────────── DOM

  build() {
    const t = (key) => escapeHtml(this.t(key));
    this.host.innerHTML = `<div class="sheet" tabindex="-1">
      <div class="sheet-bar" role="toolbar" aria-label="${t('sheet.toolbar')}">
        <span class="sheet-tools">${BAR.map((b) => (b === 'sep' ? '<span class="sheet-sep"></span>' : `<button type="button" class="tool-button" data-sheet="${b[0]}" title="${escapeHtml(this.t(b[2]) + (b[3] ? ` (${b[3]})` : ''))}" aria-label="${t(b[2])}">${icon(b[1])}</button>`)).join('')}</span>
        <span class="grow"></span>
        <span class="sheet-find"><span class="search-box">${icon('search')}<input class="sheet-find-input" placeholder="${t('sheet.find')}" title="${t('sheet.find')}" aria-label="${t('sheet.find')}" spellcheck="false" /></span><span class="sheet-find-count muted"></span></span>
        <button type="button" class="tool-button" data-sheet="textView" title="${t('sheet.textView')}" aria-label="${t('sheet.textView')}">${icon('txtFile')}</button>
      </div>
      <div class="sheet-formula">
        <input class="sheet-name" aria-label="${t('sheet.nameBox')}" title="${t('sheet.nameBoxTip')}" spellcheck="false" />
        <span class="sheet-fx-label" title="${t('sheet.formulaBar')}">${icon('function')}</span>
        <input class="sheet-fx" aria-label="${t('sheet.formulaBar')}" spellcheck="false" list="sheet-functions" />
        <datalist id="sheet-functions">${FUNCTION_NAMES.map((name) => `<option value="=${name}("></option>`).join('')}</datalist>
        <span class="sheet-replace" hidden><span class="search-box">${icon('replace')}<input class="sheet-replace-input" placeholder="${t('sheet.replaceWith')}" aria-label="${t('sheet.replaceWith')}" spellcheck="false" /></span><button type="button" class="sheet-mini" data-sheet="replaceOne" title="${t('sheet.replaceOneTip')}">${t('sheet.replaceOne')}</button><button type="button" class="sheet-mini" data-sheet="replaceAll" title="${t('sheet.replaceAllTip')}">${t('sheet.replaceAll')}</button></span>
      </div>
      <div class="sheet-scroll">
        <div class="sheet-content">
          <table class="sheet-table"><colgroup></colgroup><thead></thead><tbody></tbody></table>
          <div class="sheet-selection" aria-hidden="true"><span class="sheet-fill" title="${t('sheet.fillHandle')}"></span></div>
          <textarea class="sheet-input" rows="1" spellcheck="false" autocomplete="off" aria-label="${t('sheet.cell')}"></textarea>
        </div>
      </div>
      <div class="sheet-status"><span class="sheet-info"></span><span class="grow"></span><span class="sheet-stats"></span></div>
    </div>`;
    const $ = (s) => this.host.querySelector(s);
    this.root = $('.sheet');
    this.scroller = $('.sheet-scroll');
    this.content = $('.sheet-content');
    this.table = $('.sheet-table');
    this.colgroup = $('colgroup');
    this.thead = $('thead');
    this.tbody = $('tbody');
    this.input = $('.sheet-input');
    this.nameBox = $('.sheet-name');
    this.fx = $('.sheet-fx');
    this.selBox = $('.sheet-selection');
    this.findInput = $('.sheet-find-input');
    this.replaceBox = $('.sheet-replace');
    this.replaceInput = $('.sheet-replace-input');
    this.wire();
  }

  wire() {
    this.scroller.addEventListener('scroll', () => this.renderSoon());
    new ResizeObserver(() => this.renderSoon()).observe(this.scroller);
    this.content.addEventListener('mousedown', (e) => this.onMouseDown(e));
    this.content.addEventListener('dblclick', (e) => this.onDoubleClick(e));
    this.content.addEventListener('contextmenu', (e) => this.onContextMenu(e));
    this.root.addEventListener('click', (e) => {
      const b = e.target.closest('.sheet-bar [data-sheet], .sheet-formula [data-sheet]');
      if (b) this.command(b.dataset.sheet);
    });
    // The cell input: typing starts editing (also an IME composition), keys move the selection.
    this.input.addEventListener('keydown', (e) => this.onKey(e));
    this.input.addEventListener('compositionstart', () => { if (!this.editing) this.beginEdit('enter', true); });
    this.input.addEventListener('input', () => {
      if (!this.editing) this.beginEdit('enter', true);
      this.fx.value = this.input.value;
      this.fitInput();
    });
    this.input.addEventListener('copy', (e) => { if (!this.editing) { e.preventDefault(); this.copy(e.clipboardData, false); } });
    this.input.addEventListener('cut', (e) => { if (!this.editing) { e.preventDefault(); this.copy(e.clipboardData, true); } });
    this.input.addEventListener('paste', (e) => {
      if (this.editing) return;
      e.preventDefault();
      const mode = this.pasteMode;
      this.pasteMode = null;
      this.paste(e.clipboardData?.getData('text/plain') ?? '', mode);
    });
    this.input.addEventListener('blur', () => {
      if (!this.editing || this.keepEditing) return;
      // Kept for a palette button that took the focus (typeText goes on at the same place).
      const { row, col } = this.editing;
      this.lastCaret = { row, col, from: this.input.selectionStart, to: this.input.selectionEnd, at: Date.now() };
      this.commit();
      this.lastCaret.value = this.raw0(row, col);
    });
    // The formula bar edits the active cell's text.
    this.fx.addEventListener('focus', () => { if (!this.editing && !this.readOnly()) this.beginEdit('edit', false, { fromBar: true }); });
    this.fx.addEventListener('input', () => { if (this.editing) { this.input.value = this.fx.value; this.fitInput(); } });
    this.fx.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); this.input.value = this.fx.value; this.commit(); this.move(e.shiftKey ? -1 : 1, 0); this.focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.cancel(); this.focus(); }
      else if (e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); this.input.value = this.fx.value; this.commit(); this.move(0, e.shiftKey ? -1 : 1); this.focus(); }
      else e.stopPropagation();
    });
    this.fx.addEventListener('blur', () => { if (this.editing?.fromBar) { this.input.value = this.fx.value; this.commit(); } });
    // The name box: type A1 or B2:C5 and Enter to go there.
    this.nameBox.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); this.goToName(this.nameBox.value); this.focus(); }
      if (e.key === 'Escape') { e.preventDefault(); this.renderBar(); this.focus(); }
    });
    this.nameBox.addEventListener('focus', () => this.nameBox.select());
    // Find: Enter for the next match, Shift+Enter for the previous one.
    this.findInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); this.findNext(e.shiftKey ? -1 : 1); }
      if (e.key === 'Escape') { e.preventDefault(); this.findInput.value = ''; this.found = null; this.render(); this.focus(); }
    });
    this.findInput.addEventListener('input', () => { this.found = null; this.updateFindCount(); this.render(); });
    this.replaceInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); this.command(e.ctrlKey || e.metaKey ? 'replaceAll' : 'replaceOne'); this.replaceInput.focus(); }
      if (e.key === 'Escape') { e.preventDefault(); this.replaceBox.hidden = true; this.renderBar(); this.focus(); }
    });
    // Filter inputs live in the header.
    this.thead.addEventListener('input', (e) => {
      const f = e.target.closest('[data-filter]');
      if (!f) return;
      this.view.filters[Number(f.dataset.filter)] = f.value;
      this.rebuildOrder();
      this.render({ keepFilterFocus: f.dataset.filter });
    });
    this.thead.addEventListener('keydown', (e) => { if (e.target.closest('[data-filter]')) { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); this.focus(); } } });
  }

  readOnly() { return Boolean(this.hooks.readOnly?.()); }

  // ───────────────────────── documents

  /** Shows a document's text; the same text as last time keeps everything (selection, scroll). */
  show(doc, text, { force = false } = {}) {
    const sameDoc = doc === this.doc;
    if (sameDoc && !force && text === this.lastText) { this.renderSoon(); return; }
    if (!sameDoc) this.saveView();
    if (this.editing && sameDoc) this.cancel();
    this.doc = doc;
    this.load(text, doc?.name ?? '');
    this.view = this.views.get(doc) ?? this.newView();
    if (!this.view.align) this.view.align = loadAlign(doc);
    this.views.set(doc, this.view);
    this.clampSelection();
    this.rebuildOrder();
    this.render();
    if (!sameDoc) {
      requestAnimationFrame(() => { this.scroller.scrollTop = this.view.scrollTop ?? 0; this.scroller.scrollLeft = this.view.scrollLeft ?? 0; this.render(); });
    }
  }

  saveView() {
    if (!this.doc || !this.view) return;
    this.view.scrollTop = this.scroller.scrollTop;
    this.view.scrollLeft = this.scroller.scrollLeft;
  }

  clear() { this.doc = null; this.lastText = null; }

  load(text, name) {
    const table = parseTable(text, name);
    this.rows = table.rows.length ? table.rows : [['']];
    this.delimiter = table.delimiter;
    this.finalNewline = table.finalNewline;
    this.raw = new WeakMap();
    table.rows.forEach((row, i) => this.raw.set(row, { key: row.join('\u0000'), text: table.raws[i] }));
    this.lastText = text;
    this.evaluator = null;
  }

  newView() {
    const first = this.rows[0] ?? [];
    // A first row of names over rows with numbers is a header (it stays on top and is not sorted).
    const header = this.rows.length > 1 && first.some((v) => v.trim()) && first.every((v) => typeof literalValue(v) !== 'number' || v === '');
    return { header, widths: this.guessWidths(), sel: { r0: header ? 1 : 0, c0: 0, r1: header ? 1 : 0, c1: 0 }, filters: {}, filterOn: false, hiddenRows: [], hiddenCols: [], freezeCol: false };
  }

  /** Column widths from the text of the first rows. */
  guessWidths() {
    const cols = this.width();
    const widths = [];
    for (let c = 0; c < cols; c += 1) {
      let chars = 3;
      for (let r = 0; r < Math.min(this.rows.length, 200); r += 1) {
        const v = this.rows[r][c] ?? '';
        const len = [...String(isFormula(v) ? '00000000' : v)].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);
        chars = Math.max(chars, Math.min(len, 40));
      }
      widths.push(clamp(chars * 7.4 + 18, 56, 320));
    }
    return widths;
  }

  width() { return Math.max(1, ...this.rows.map((row) => row.length)); }
  /**
   * The grid has no end of its own (Excel's limits: 1 048 576 rows, 16 384 columns): it is a little
   * bigger than the data, the window and the selection, and grows as you scroll to its edge.
   */
  colCount() {
    const sel = this.view?.sel;
    const fit = Math.ceil((this.scroller?.clientWidth || 1200) / MIN_W);
    return Math.min(MAX_COLS, Math.max(this.width() + EXTRA_COLS, fit, this.view?.minCols ?? 0, sel ? Math.max(sel.c0, sel.c1) + 2 : 0));
  }

  rowCount() {
    const sel = this.view?.sel;
    const fit = Math.ceil((this.scroller?.clientHeight || 800) / ROW_H) * 2;
    return Math.min(MAX_ROWS, Math.max(this.rows.length + EXTRA_ROWS, fit, this.view?.minRows ?? 0, sel ? Math.max(sel.r0, sel.r1) + 2 : 0));
  }

  /** Scrolled near the bottom or the right edge: more empty rows or columns to go on to. */
  growToScroll() {
    const s = this.scroller;
    let grown = false;
    if (s.scrollTop + s.clientHeight > s.scrollHeight - ROW_H * 20 && this.rowCount() < MAX_ROWS) {
      this.view.minRows = Math.min(MAX_ROWS, this.rowCount() + 500);
      grown = true;
    }
    if (s.scrollLeft + s.clientWidth > s.scrollWidth - DEFAULT_W * 4 && this.colCount() < MAX_COLS) {
      this.view.minCols = Math.min(MAX_COLS, this.colCount() + 26);
      grown = true;
    }
    return grown;
  }
  colWidth(c) { return this.view.hiddenCols?.includes(c) ? 0 : (this.view.widths[c] ?? DEFAULT_W); }
  colHidden(c) { return Boolean(this.view.hiddenCols?.includes(c)); }
  /** The first column at or past c (going in `step`) that is not hidden. */
  shownCol(c, step = 1) {
    let x = c;
    while (this.colHidden(x) && x + step >= 0 && x + step < MAX_COLS) x += step;
    if (this.colHidden(x)) { x = c; while (this.colHidden(x) && x - step >= 0) x -= step; }
    return Math.max(0, x);
  }
  frozen() { return Boolean(this.view.freezeCol) && !this.colHidden(0); }

  raw0(r, c) { return this.rows[r]?.[c] ?? ''; }

  get ev() {
    if (!this.evaluator) {
      this.evaluator = createEvaluator((r, c) => this.raw0(r, c), () => ({ rows: this.rows.length, cols: this.width() }));
    }
    return this.evaluator;
  }

  // ───────────────────────── rows shown (header, filters)

  rebuildOrder() {
    const filters = Object.entries(this.view.filters).filter(([, v]) => v && v.trim());
    const tests = filters.map(([c, v]) => [Number(c), filterTest(v)]);
    const total = filters.length ? this.rows.length : this.rowCount();
    const order = [];
    const hidden = new Set(this.view.hiddenRows ?? []);
    for (let r = this.view.header ? 1 : 0; r < total; r += 1) {
      if (hidden.has(r)) continue;
      if (tests.length && r < this.rows.length && !tests.every(([c, test]) => test(this.ev.value(r, c), this.raw0(r, c)))) continue;
      order.push(r);
    }
    this.order = order;
    this.position = new Map(order.map((r, i) => [r, i]));
    this.allRows = this.view.header ? [0, ...order] : order;
    this.hiddenCount = filters.length ? (this.rows.length - (this.view.header ? 1 : 0)) - order.length - hidden.size : 0;
    this.hiddenRowCount = hidden.size;
  }

  /** The row `steps` shown rows away from r (header row included at the top). */
  stepRow(r, steps) {
    const all = this.allRows;
    // The position of r among the rows shown (a map, so a Ctrl+arrow jump over 100 000 rows stays quick).
    let i = this.view.header ? (r === 0 ? 0 : (this.position.has(r) ? this.position.get(r) + 1 : -1)) : (this.position.get(r) ?? -1);
    if (i < 0) i = all.findIndex((x) => x > r);
    if (i < 0) i = all.length - 1;
    const next = clamp(i + steps, 0, all.length - 1);
    let row = all[next];
    // Past the last row shown: more empty rows (the grid has no end).
    if (i + steps > all.length - 1 && !Object.values(this.view.filters).some((v) => v && v.trim())) row = all[all.length - 1] + (i + steps - (all.length - 1));
    return row ?? 0;
  }

  // ───────────────────────── rendering

  renderSoon() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.render(); });
  }

  render({ keepFilterFocus = null } = {}) {
    if (!this.view || !this.host.isConnected || this.host.offsetParent === null) return;
    const { sel, header, filterOn } = this.view;
    const filtered = Object.values(this.view.filters).some((v) => v && v.trim());
    if (this.growToScroll() || (!filtered && this.order.length && this.order[this.order.length - 1] < this.rowCount() - 1)) {
      if (!filtered) this.rebuildOrder();
    }
    const cols = this.colCount();
    // Column positions; only the columns in view (plus a margin) are drawn, between two spacer columns.
    const colX = new Float64Array(cols + 1);
    for (let c = 0; c < cols; c += 1) colX[c + 1] = colX[c] + this.colWidth(c);
    this.colX = colX;
    const left = this.scroller.scrollLeft;
    const right = left + (this.scroller.clientWidth || 1200);
    let c0 = 0;
    while (c0 < cols - 1 && colX[c0 + 1] < left) c0 += 1;
    let c1 = c0;
    while (c1 < cols - 1 && colX[c1] < right) c1 += 1;
    c0 = Math.max(0, c0 - 2);
    c1 = Math.min(cols - 1, c1 + 2);
    // The frozen first column is drawn on its own (it stays at the left while the others scroll).
    const freeze = this.frozen();
    if (freeze) { c0 = Math.max(c0, 1); c1 = Math.max(c1, c0); }
    this.colRange = [c0, c1];
    const padL = colX[c0] - (freeze ? colX[1] : 0);
    const padR = colX[cols] - colX[c1 + 1];
    const t = (key) => escapeHtml(this.t(key));
    let cg = `<col style="width:${HEAD_W}px">${freeze ? `<col style="width:${this.colWidth(0)}px">` : ''}<col style="width:${padL}px">`;
    for (let c = c0; c <= c1; c += 1) if (!this.colHidden(c)) cg += `<col style="width:${this.colWidth(c)}px">`;
    this.colgroup.innerHTML = `${cg}<col style="width:${padR}px">`;
    this.table.style.width = `${HEAD_W + colX[cols]}px`;
    const [cMin, cMax] = [Math.min(sel.c0, sel.c1), Math.max(sel.c0, sel.c1)];
    const [rMin, rMax] = [Math.min(sel.r0, sel.r1), Math.max(sel.r0, sel.r1)];
    const everything = rMin === 0 && cMin === 0 && rMax >= this.rows.length - 1 && cMax >= this.width() - 1;
    const pad = (tag, top = null) => `<${tag} class="pad"${top !== null ? ` style="top:${top}px"` : ''}></${tag}>`;
    const letter = (c, extra = '') => {
      const on = c >= cMin && c <= cMax;
      const filter = this.view.filters[c]?.trim();
      const afterHidden = c > 0 && this.colHidden(c - 1);
      return `<th class="col-head ${on ? 'on' : ''} ${filter ? 'filtered' : ''} ${afterHidden ? 'after-hidden' : ''} ${extra}" style="top:0px" data-col="${c}" scope="col"${afterHidden ? ` title="${t('sheet.hiddenColsHere')}"` : ''}>${columnName(c)}${filter ? icon('filter', 'icon tiny') : ''}<span class="col-resize" data-resize="${c}" title="${t('sheet.resizeTip')}"></span></th>`;
    };
    let letters = '';
    for (let c = c0; c <= c1; c += 1) if (!this.colHidden(c)) letters += letter(c);
    let html = `<tr class="letters"><th class="corner ${everything ? 'on' : ''}" title="${t('sheet.selectAll')}" style="top:0px"></th>${freeze ? letter(0, 'frozen') : ''}${pad('th', 0)}${letters}${pad('th', 0)}</tr>`;
    let top = ROW_H;
    if (header) {
      html += `<tr class="header-row">${this.rowHead(0, top)}${freeze ? this.cellsHtml(0, 0, 0, top, 'frozen') : ''}${pad('td', top)}${this.cellsHtml(0, c0, c1, top)}${pad('td', top)}</tr>`;
      top += ROW_H;
    }
    if (filterOn) {
      let inputs = '';
      const filterCell = (c, extra = '') => `<th class="${extra}" style="top:${top}px"><input data-filter="${c}" value="${escapeHtml(this.view.filters[c] ?? '')}" placeholder="${t('sheet.filterPlaceholder')}" spellcheck="false" /></th>`;
      for (let c = c0; c <= c1; c += 1) if (!this.colHidden(c)) inputs += filterCell(c);
      html += `<tr class="filter-row"><th class="row-head" style="top:${top}px">${icon('filter', 'icon tiny')}</th>${freeze ? filterCell(0, 'frozen') : ''}${pad('th', top)}${inputs}${pad('th', top)}</tr>`;
      top += ROW_H + 4;
    }
    this.thead.innerHTML = html;
    this.headHeight = top;
    // Body rows: only those in view (plus a margin) are in the DOM.
    const viewTop = Math.max(0, this.scroller.scrollTop - this.headHeight);
    const first = Math.max(0, Math.floor(viewTop / ROW_H) - 8);
    const count = Math.ceil((this.scroller.clientHeight || 600) / ROW_H) + 16;
    const last = Math.min(this.order.length, first + count);
    const span = c1 - c0 + 4 + (freeze ? 1 : 0);
    let body = `<tr class="spacer" style="height:${first * ROW_H}px"><td colspan="${span}"></td></tr>`;
    for (let i = first; i < last; i += 1) {
      const r = this.order[i];
      body += `<tr data-row="${r}">${this.rowHead(r)}${freeze ? this.cellsHtml(r, 0, 0, null, 'frozen') : ''}${pad('td')}${this.cellsHtml(r, c0, c1)}${pad('td')}</tr>`;
    }
    body += `<tr class="spacer" style="height:${Math.max(0, this.order.length - last) * ROW_H}px"><td colspan="${span}"></td></tr>`;
    this.tbody.innerHTML = body;
    if (keepFilterFocus !== null) {
      const f = this.thead.querySelector(`[data-filter="${keepFilterFocus}"]`);
      if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
    }
    this.placeSelection();
    this.renderBar();
    this.renderStatus();
  }

  rowHead(r, top = null) {
    const { sel } = this.view;
    const on = r >= Math.min(sel.r0, sel.r1) && r <= Math.max(sel.r0, sel.r1);
    const afterHidden = r > 0 && this.view.hiddenRows?.includes(r - 1);
    return `<th class="row-head ${on ? 'on' : ''} ${afterHidden ? 'after-hidden' : ''}" data-row-head="${r}" scope="row"${top !== null ? ` style="top:${top}px"` : ''}${afterHidden ? ` title="${escapeHtml(this.t('sheet.hiddenRowsHere'))}"` : ''}>${r + 1}</th>`;
  }

  cellsHtml(r, from, to, top = null, extra = '') {
    const { sel } = this.view;
    const [cMin, cMax] = [Math.min(sel.c0, sel.c1), Math.max(sel.c0, sel.c1)];
    const [rMin, rMax] = [Math.min(sel.r0, sel.r1), Math.max(sel.r0, sel.r1)];
    const query = this.findInput?.value.trim().toLowerCase();
    let html = '';
    for (let c = from; c <= to; c += 1) {
      if (this.colHidden(c)) continue;
      const raw = this.raw0(r, c);
      let cls = extra;
      let text = '';
      if (raw !== '') {
        const v = this.ev.value(r, c);
        text = displayValue(v);
        if (isError(v)) cls = 'err';
        else if (typeof v === 'number') cls = 'num';
        else if (typeof v === 'boolean') cls = 'bool';
        if (isFormula(raw)) cls += ' formula';
        if (query && (text.toLowerCase().includes(query) || raw.toLowerCase().includes(query))) cls += ' match';
      }
      const align = this.alignOf(r, c);
      if (align) cls += ` al-${align}`;
      if (r >= rMin && r <= rMax && c >= cMin && c <= cMax) cls += ' sel';
      if (r === sel.r0 && c === sel.c0) cls += ' active';
      if (this.clip?.cut && r >= this.clip.r0 && r <= this.clip.r1 && c >= this.clip.c0 && c <= this.clip.c1) cls += ' cut';
      html += `<td data-c="${c}" class="${cls.trim()}"${top !== null ? ` style="top:${top}px"` : ''}${text.length > 12 ? ` title="${escapeHtml(text.slice(0, 500))}"` : ''}>${escapeHtml(text)}</td>`;
    }
    return html;
  }

  cellEl(r, c) {
    const row = r === 0 && this.view.header ? this.thead.querySelector('.header-row') : this.tbody.querySelector(`tr[data-row="${r}"]`);
    return row?.querySelector(`td[data-c="${c}"]`) ?? null;
  }

  /** The selection frame and the cell input over the active cell. */
  /**
   * The selection frame and the cell input over the active cell, placed from the column positions and
   * the row order (not from drawn cells), so a selection reaching past the drawn part keeps its frame.
   */
  placeSelection() {
    const { sel, header } = this.view;
    const freeze = this.frozen();
    const x = (c) => (freeze && c === 0 ? HEAD_W + this.scroller.scrollLeft : HEAD_W + (this.colX && c < this.colX.length ? this.colX[c] : c * DEFAULT_W));
    const stickyTop = this.scroller.scrollTop + ROW_H; // the header row stays under the letters
    const rowTop = (i) => this.headHeight + i * ROW_H;
    // Top of the first shown row at or after r, bottom of the last shown row at or before r.
    const topOf = (r) => (header && r === 0 ? stickyTop : rowTop(this.indexFrom(r)));
    const bottomOf = (r) => (header && r === 0 ? stickyTop + ROW_H : rowTop(this.indexUpTo(r)) + ROW_H);
    // While typing the input grows with its text; otherwise it is exactly the cell.
    const w = this.colWidth(sel.c0);
    Object.assign(this.input.style, { left: `${x(sel.c0)}px`, top: `${topOf(sel.r0)}px`, minWidth: `${w}px`, width: this.editing ? 'auto' : `${w}px`, display: '' });
    if (!this.editing) this.input.style.height = `${ROW_H}px`;
    this.input.classList.toggle('editing', Boolean(this.editing));
    const [rMin, rMax] = [Math.min(sel.r0, sel.r1), Math.max(sel.r0, sel.r1)];
    const [cMin, cMax] = [Math.min(sel.c0, sel.c1), Math.max(sel.c0, sel.c1)];
    const top = topOf(rMin);
    const bottom = Math.max(top + ROW_H, bottomOf(rMax));
    const right = freeze && cMax === 0 ? x(0) + this.colWidth(0) : x(cMax + 1);
    Object.assign(this.selBox.style, { display: '', left: `${x(cMin) - 1}px`, top: `${top - 1}px`, width: `${Math.max(2, right - x(cMin) + 1)}px`, height: `${bottom - top + 1}px` });
    this.selBox.querySelector('.sheet-fill').hidden = Boolean(this.editing) || this.readOnly();
  }

  /** The place in the body of the first row shown at or after r (binary search: filters leave gaps). */
  indexFrom(r) {
    const o = this.order;
    if (this.position.has(r)) return this.position.get(r);
    let lo = 0;
    let hi = o.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (o[mid] < r) lo = mid + 1; else hi = mid; }
    return lo;
  }

  /** The place in the body of the last row shown at or before r. */
  indexUpTo(r) {
    if (this.position.has(r)) return this.position.get(r);
    return Math.max(0, this.indexFrom(r) - 1);
  }

  renderBar() {
    const { sel } = this.view;
    const single = sel.r0 === sel.r1 && sel.c0 === sel.c1;
    if (document.activeElement !== this.nameBox) this.nameBox.value = single ? cellName(sel.r0, sel.c0) : `${cellName(Math.min(sel.r0, sel.r1), Math.min(sel.c0, sel.c1))}:${cellName(Math.max(sel.r0, sel.r1), Math.max(sel.c0, sel.c1))}`;
    if (!this.editing && document.activeElement !== this.fx) this.fx.value = this.raw0(sel.r0, sel.c0);
    const ro = this.readOnly();
    this.fx.readOnly = ro;
    for (const b of this.root.querySelectorAll('.sheet-bar [data-sheet]')) {
      const id = b.dataset.sheet;
      if (id === 'header') b.classList.toggle('active', this.view.header);
      if (id === 'filter') b.classList.toggle('active', this.view.filterOn);
      if (id === 'freezeCol') b.classList.toggle('active', Boolean(this.view.freezeCol));
      if (id === 'replace') b.classList.toggle('active', !this.replaceBox.hidden);
      if (id.startsWith('align')) b.classList.toggle('active', this.alignOf(sel.r0, sel.c0) === id.slice(5).toLowerCase());
      b.disabled = ro && !['filter', 'textView', 'fit', 'header', 'freezeCol', 'alignLeft', 'alignCenter', 'alignRight'].includes(id);
    }
  }

  renderStatus() {
    const delim = { ',': 'sheet.delimComma', '\t': 'sheet.delimTab', ';': 'sheet.delimSemicolon', '|': 'sheet.delimPipe' }[this.delimiter] ?? 'sheet.delimComma';
    let info = `${this.t(delim)} · ${this.t('sheet.size', { rows: this.rows.length, cols: this.width() })}`;
    if (this.hiddenCount) info += ` · ${this.t('sheet.hidden', { n: this.hiddenCount })}`;
    if (this.hiddenRowCount) info += ` · ${this.t('sheet.hiddenRows', { n: this.hiddenRowCount })}`;
    if (this.view.hiddenCols?.length) info += ` · ${this.t('sheet.hiddenCols', { n: this.view.hiddenCols.length })}`;
    this.root.querySelector('.sheet-info').textContent = info;
    const stats = this.selectionStats();
    // Like Excel's status bar: at most 10 significant digits (95.24166667, not 95.2416666666667).
    const num = (v) => escapeHtml(displayValue(Number.isFinite(v) ? Number(v.toPrecision(10)) : v));
    this.root.querySelector('.sheet-stats').innerHTML = stats.count > 1
      ? [stats.numbers ? `${escapeHtml(this.t('sheet.average'))}: <b>${num(stats.sum / stats.numbers)}</b>` : '',
        `${escapeHtml(this.t('sheet.count'))}: <b>${stats.count}</b>`,
        stats.numbers ? `${escapeHtml(this.t('sheet.min'))}: <b>${num(stats.min)}</b>` : '',
        stats.numbers ? `${escapeHtml(this.t('sheet.max'))}: <b>${num(stats.max)}</b>` : '',
        stats.numbers ? `${escapeHtml(this.t('sheet.sum'))}: <b>${num(stats.sum)}</b>` : ''].filter(Boolean).join('<span class="sep"></span>')
      : '';
  }

  /** Sum, count of values and count of numbers in the selection (what Excel's status bar shows). */
  selectionStats() {
    const { sel } = this.view;
    let sum = 0;
    let count = 0;
    let numbers = 0;
    let min = Infinity;
    let max = -Infinity;
    const r1 = Math.min(Math.max(sel.r0, sel.r1), this.rows.length - 1);
    const c1 = Math.min(Math.max(sel.c0, sel.c1), this.width() - 1);
    for (let r = Math.min(sel.r0, sel.r1); r <= r1; r += 1) {
      if (!this.isShown(r)) continue;
      for (let c = Math.min(sel.c0, sel.c1); c <= c1; c += 1) {
        if (this.raw0(r, c) === '') continue;
        const v = this.ev.value(r, c);
        count += 1;
        if (typeof v === 'number') { sum += v; numbers += 1; if (v < min) min = v; if (v > max) max = v; }
      }
    }
    return { sum, count, numbers, min, max };
  }

  isShown(r) { return (this.view.header && r === 0) || this.position.has(r) || r >= this.rows.length; }

  // ───────────────────────── selection

  get sel() { return this.view.sel; }

  select(r0, c0, r1 = r0, c1 = c0, { scroll = true } = {}) {
    this.view.sel = { r0: clamp(r0, 0, MAX_ROWS - 1), c0: clamp(c0, 0, MAX_COLS - 1), r1: clamp(r1, 0, MAX_ROWS - 1), c1: clamp(c1, 0, MAX_COLS - 1) };
    // Drawn first: a selection past the grid's end grows it, so there is room to scroll to.
    this.render();
    if (scroll) {
      const { scrollTop, scrollLeft } = this.scroller;
      this.scrollToCell(this.view.sel.r1, this.view.sel.c1);
      if (scrollTop !== this.scroller.scrollTop || scrollLeft !== this.scroller.scrollLeft) this.render();
    }
  }

  clampSelection() {
    const s = this.view.sel;
    this.view.sel = { r0: Math.max(0, s.r0), c0: Math.max(0, s.c0), r1: Math.max(0, s.r1), c1: Math.max(0, s.c1) };
  }

  scrollToCell(r, c) {
    const s = this.scroller;
    // Columns
    const x = HEAD_W + (this.colX && c < this.colX.length ? this.colX[c] : Array.from({ length: c }, (_, i) => this.colWidth(i)).reduce((a, b) => a + b, 0));
    const w = this.colWidth(c);
    const lead = this.frozen() ? this.colWidth(0) : 0;
    if (this.frozen() && c === 0) { /* the frozen column is always in view */ } else if (x - HEAD_W - lead < s.scrollLeft) s.scrollLeft = x - HEAD_W - lead;
    else if (x + w > s.scrollLeft + s.clientWidth) s.scrollLeft = x + w - s.clientWidth;
    // Rows (the header row never scrolls)
    if (this.view.header && r === 0) return;
    const i = this.indexFrom(r);
    const y = i * ROW_H;
    const head = this.headHeight ?? ROW_H;
    if (y < s.scrollTop) s.scrollTop = y;
    else if (y + ROW_H > s.scrollTop + s.clientHeight - head) s.scrollTop = y + ROW_H - s.clientHeight + head;
  }

  /** Arrow keys: one cell, or with Ctrl to the edge of the data (like Excel). */
  move(dr, dc, { extend = false, jump = false } = {}) {
    const s = this.view.sel;
    let r = extend ? s.r1 : s.r0;
    let c = extend ? s.c1 : s.c0;
    if (jump) [r, c] = this.jumpFrom(r, c, dr, dc);
    else { if (dr) r = this.stepRow(r, dr); if (dc) c = this.shownCol(Math.max(0, c + dc), Math.sign(dc)); }
    if (extend) this.select(s.r0, s.c0, r, c);
    else this.select(r, c);
  }

  jumpFrom(r, c, dr, dc) {
    const filled = (rr, cc) => this.raw0(rr, cc) !== '';
    if (dc) {
      const last = this.colCount() - 1;
      let x = c;
      const step = Math.sign(dc);
      if (filled(r, x) && filled(r, x + step)) { while (x + step >= 0 && x + step <= last && filled(r, x + step)) x += step; }
      else { x += step; while (x >= 0 && x <= last && !filled(r, x)) x += step; if (x < 0 || x > last) x = step > 0 ? Math.max(this.width() - 1, c) : 0; }
      return [r, clamp(x, 0, last)];
    }
    const step = Math.sign(dr);
    let y = r;
    const next = (row) => this.stepRow(row, step);
    if (filled(y, c) && filled(next(y), c) && next(y) !== y) { while (next(y) !== y && filled(next(y), c) && next(y) < this.rows.length) y = next(y); }
    else {
      let guard = 0;
      y = next(y);
      while (!filled(y, c) && y > 0 && y < this.rows.length - 1 && guard < 1e6) { y = next(y); guard += 1; }
      if (!filled(y, c)) y = step > 0 ? Math.max(this.rows.length - 1, 0) : (this.view.header ? 0 : 0);
    }
    return [y, c];
  }

  selectAll() { this.select(0, 0, Math.max(this.rows.length - 1, 0), Math.max(this.width() - 1, 0), { scroll: false }); }

  goToName(text) {
    const m = /^\s*([A-Za-z]{1,3})(\d+)(?::([A-Za-z]{1,3})(\d+))?\s*$/.exec(text);
    if (!m) { this.hooks.notify?.('error', this.t('sheet.badName', { name: text })); this.renderBar(); return; }
    const col = (s) => [...s.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    const r0 = Number(m[2]) - 1;
    const c0 = col(m[1]);
    if (m[3]) this.select(r0, c0, Number(m[4]) - 1, col(m[3])); else this.select(r0, c0);
  }

  // ───────────────────────── mouse

  cellAt(e) {
    // The (invisible) cell input lies over the active cell: a press on it is a press on that cell.
    if (e.target === this.input && !this.editing && this.view) return { r: this.view.sel.r0, c: this.view.sel.c0 };
    const td = e.target.closest?.('td[data-c]');
    if (!td) return null;
    const tr = td.parentElement;
    const r = tr.classList.contains('header-row') ? 0 : Number(tr.dataset.row);
    return Number.isFinite(r) ? { r, c: Number(td.dataset.c) } : null;
  }

  onMouseDown(e) {
    if (e.button !== 0 && e.button !== 2) return;
    if (e.target.closest('[data-filter]')) return;
    const resize = e.target.closest('[data-resize]');
    if (resize && e.button === 0) { e.preventDefault(); this.startResize(e, Number(resize.dataset.resize)); return; }
    if (e.target.closest('.sheet-fill') && e.button === 0) { e.preventDefault(); this.startFill(e); return; }
    if (this.editing && e.target === this.input) return;
    const s = this.view.sel;
    const head = e.target.closest('th.col-head');
    const rowHead = e.target.closest('th[data-row-head]');
    const corner = e.target.closest('th.corner');
    const cell = this.cellAt(e);
    if (!head && !rowHead && !corner && !cell) return;
    e.preventDefault();
    if (this.editing) {
      // Excel: clicking a cell while typing a formula puts its reference in the formula.
      if (cell && this.input.value.startsWith('=') && this.editing.mode === 'enter') { this.insertReference(cellName(cell.r, cell.c)); return; }
      this.commit();
    }
    if (e.button === 2) {
      // A right click inside the selection keeps it (for the context menu).
      const inside = cell && cell.r >= Math.min(s.r0, s.r1) && cell.r <= Math.max(s.r0, s.r1) && cell.c >= Math.min(s.c0, s.c1) && cell.c <= Math.max(s.c0, s.c1);
      if (cell && !inside) this.select(cell.r, cell.c, cell.r, cell.c, { scroll: false });
      return;
    }
    const lastRow = Math.max(this.rows.length - 1, 0);
    let kind = 'cell';
    if (corner) { this.selectAll(); this.focus(); return; }
    if (head) {
      const c = Number(head.dataset.col);
      kind = 'col';
      if (e.shiftKey) this.select(0, s.c0, lastRow, c, { scroll: false }); else this.select(0, c, lastRow, c, { scroll: false });
    } else if (rowHead) {
      const r = Number(rowHead.dataset.rowHead);
      kind = 'row';
      const lastCol = Math.max(this.width() - 1, 0);
      if (e.shiftKey) this.select(s.r0, 0, r, lastCol, { scroll: false }); else this.select(r, 0, r, lastCol, { scroll: false });
    } else if (e.shiftKey) this.select(s.r0, s.c0, cell.r, cell.c, { scroll: false });
    else {
      // The cell is drawn again on every press, so the browser's dblclick never reaches it: the second
      // press of a double click starts editing here, the cursor where the cell was clicked.
      const td = e.target.closest('td[data-c]') ?? this.cellEl(cell.r, cell.c);
      const offset = td ? e.clientX - td.getBoundingClientRect().left : null;
      const alignedLeft = td ? getComputedStyle(td).textAlign !== 'right' && getComputedStyle(td).textAlign !== 'center' : false;
      this.select(cell.r, cell.c, cell.r, cell.c, { scroll: false });
      if (e.detail >= 2 && !this.readOnly()) {
        this.beginEdit('edit');
        if (offset !== null && alignedLeft) {
          const at = this.caretIndexAt(this.input.value, offset);
          this.input.setSelectionRange(at, at);
        }
        return;
      }
    }
    this.focus();
    const anchor = { ...this.view.sel };
    const onMove = (ev) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      if (!el || !this.content.contains(el)) return;
      if (kind === 'col') { const h = el.closest('[data-col]') ?? el.closest('td[data-c]'); if (h) { const c = Number(h.dataset.col ?? h.dataset.c); this.select(anchor.r0, anchor.c0, anchor.r1, c, { scroll: false }); } return; }
      if (kind === 'row') { const tr = el.closest('tr[data-row], tr.header-row'); if (tr) { const r = tr.classList.contains('header-row') ? 0 : Number(tr.dataset.row); this.select(anchor.r0, anchor.c0, r, anchor.c1, { scroll: false }); } return; }
      const td = el.closest('td[data-c]');
      if (!td) return;
      const tr = td.parentElement;
      const r = tr.classList.contains('header-row') ? 0 : Number(tr.dataset.row);
      const c = Number(td.dataset.c);
      if (r !== this.view.sel.r1 || c !== this.view.sel.c1) this.select(anchor.r0, anchor.c0, r, c, { scroll: false });
    };
    const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  onDoubleClick(e) {
    const resize = e.target.closest('[data-resize]');
    if (resize) { this.autofit([Number(resize.dataset.resize)]); return; }
    const cell = this.cellAt(e);
    if (!cell || this.readOnly() || this.editing) return;
    this.select(cell.r, cell.c, cell.r, cell.c, { scroll: false });
    this.beginEdit('edit');
  }

  /** The place in `text` nearest to `px` pixels from the cell's left edge (the cell has 6 px padding). */
  caretIndexAt(text, px) {
    if (!text || text.includes('\n')) return text.length;
    const ctx = (this.measureCtx ??= document.createElement('canvas').getContext('2d'));
    const style = getComputedStyle(this.input);
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const target = px - 6;
    const chars = [...text];
    let pos = 0;
    let prev = 0;
    for (let i = 0; i < chars.length; i += 1) {
      const w = ctx.measureText(chars.slice(0, i + 1).join('')).width;
      if (w >= target) return (target - prev < w - target ? pos : pos + chars[i].length);
      pos += chars[i].length;
      prev = w;
    }
    return text.length;
  }

  startResize(e, col) {
    const startX = e.clientX;
    const startW = this.colWidth(col);
    const cols = this.selectedColumns(col);
    document.body.classList.add('splitting');
    const onMove = (ev) => {
      const w = Math.max(MIN_W, Math.round(startW + ev.clientX - startX));
      for (const c of cols) this.view.widths[c] = w;
      this.renderSoon();
    };
    const onUp = () => { document.body.classList.remove('splitting'); window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  /** The columns a header action applies to: the selected whole columns when `col` is one of them. */
  selectedColumns(col) {
    const s = this.view.sel;
    const [c0, c1] = [Math.min(s.c0, s.c1), Math.max(s.c0, s.c1)];
    if (col === undefined || (col >= c0 && col <= c1)) return Array.from({ length: c1 - c0 + 1 }, (_, i) => c0 + i);
    return [col];
  }

  autofit(cols) {
    const probe = document.createElement('span');
    probe.className = 'sheet-probe';
    this.content.appendChild(probe);
    for (const c of cols) {
      let w = 30;
      for (let r = 0; r < Math.min(this.rows.length, 2000); r += 1) {
        const raw = this.raw0(r, c);
        if (!raw) continue;
        probe.textContent = displayValue(this.ev.value(r, c));
        w = Math.max(w, probe.offsetWidth);
      }
      this.view.widths[c] = clamp(Math.ceil(w + 14), MIN_W, 600);
    }
    probe.remove();
    this.render();
  }

  /** The fill handle: drag down or right to copy the selection on (formulas follow, numbers continue a series). */
  startFill(e) {
    if (this.readOnly()) return;
    const s = this.view.sel;
    const box = { r0: Math.min(s.r0, s.r1), r1: Math.max(s.r0, s.r1), c0: Math.min(s.c0, s.c1), c1: Math.max(s.c0, s.c1) };
    let target = null;
    const onMove = (ev) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const td = el?.closest?.('td[data-c]');
      if (!td) return;
      const tr = td.parentElement;
      const r = tr.classList.contains('header-row') ? 0 : Number(tr.dataset.row);
      const c = Number(td.dataset.c);
      // Down / up or right / left, whichever the pointer went further.
      const down = r - box.r1;
      const right = c - box.c1;
      if (down > 0 && down >= right) target = { dir: 'down', to: r };
      else if (right > 0) target = { dir: 'right', to: c };
      else target = null;
      const end = target ? (target.dir === 'down' ? [target.to, box.c1] : [box.r1, target.to]) : [box.r1, box.c1];
      this.view.sel = { r0: box.r0, c0: box.c0, r1: end[0], c1: end[1] };
      this.render();
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (target) this.fillFrom(box, target.dir, target.to);
      else { this.view.sel = { r0: box.r0, c0: box.c0, r1: box.r1, c1: box.c1 }; this.render(); }
      this.focus();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  onContextMenu(e) {
    const inSheet = this.cellAt(e) || e.target.closest('th.col-head, th[data-row-head]');
    if (!inSheet) return;
    e.preventDefault();
    e.stopPropagation();
    const ro = this.readOnly();
    const s = this.view.sel;
    const value = this.raw0(s.r0, s.c0);
    const item = (id, glyph, key, extra = {}) => ({ label: this.t(key), icon: glyph, run: () => this.command(id), ...extra });
    this.hooks.menu([
      item('cut', 'cut', 'action.cut', { disabled: ro, key: 'Ctrl+X' }),
      item('copy', 'copy', 'action.copy', { key: 'Ctrl+C' }),
      item('paste', 'paste', 'action.paste', { disabled: ro, key: 'Ctrl+V' }),
      item('clear', 'trash', 'sheet.clear', { disabled: ro, key: 'Delete' }),
      'sep',
      item('insertRow', 'rowInsert', 'sheet.insertRowAbove', { disabled: ro }),
      item('insertRowBelow', 'rowInsert', 'sheet.insertRowBelow', { disabled: ro }),
      item('deleteRow', 'rowDelete', 'sheet.deleteRows', { disabled: ro }),
      item('insertCol', 'colInsert', 'sheet.insertColLeft', { disabled: ro }),
      item('insertColRight', 'colInsert', 'sheet.insertColRight', { disabled: ro }),
      item('deleteCol', 'colDelete', 'sheet.deleteCols', { disabled: ro }),
      'sep',
      item('sortAsc', 'sortAsc', 'sheet.sortAsc', { disabled: ro }),
      item('sortDesc', 'sortDesc', 'sheet.sortDesc', { disabled: ro }),
      { label: this.t('sheet.filterByValue', { value: displayValue(this.ev.value(s.r0, s.c0)).slice(0, 30) || '∅' }), icon: 'filter', run: () => this.filterByValue(), disabled: value === '' },
      item('clearFilters', 'filterClear', 'sheet.clearFilters', { disabled: !Object.values(this.view.filters).some((v) => v && v.trim()) }),
      'sep',
      item('alignLeft', 'textAlignLeft', 'sheet.alignLeft', { checked: this.alignOf(s.r0, s.c0) === 'left' }),
      item('alignCenter', 'textAlignCenter', 'sheet.alignCenter', { checked: this.alignOf(s.r0, s.c0) === 'center' }),
      item('alignRight', 'textAlignRight', 'sheet.alignRight', { checked: this.alignOf(s.r0, s.c0) === 'right' }),
      'sep',
      item('fillDown', 'fillDown', 'sheet.fillDown', { disabled: ro, key: 'Ctrl+D' }),
      item('fillRight', 'fillRight', 'sheet.fillRight', { disabled: ro, key: 'Ctrl+R' }),
      item('autoSum', 'autoSum', 'sheet.autoSum', { disabled: ro, key: 'Alt+=' }),
      item('fit', 'fitWidth', 'sheet.fitColumns'),
      'sep',
      item('pasteValues', 'pasteValues', 'sheet.pasteValues', { disabled: ro, key: 'Ctrl+Shift+V' }),
      item('pasteTranspose', 'transpose', 'sheet.pasteTranspose', { disabled: ro }),
      item('toValues', 'toValues', 'sheet.toValues', { disabled: ro }),
      'sep',
      item('hideRows', 'eyeOff', 'sheet.hideRows', { key: 'Ctrl+9' }),
      item('hideCols', 'eyeOff', 'sheet.hideCols', { key: 'Ctrl+0' }),
      item('unhide', 'eye', 'sheet.unhide', { disabled: !this.view.hiddenRows?.length && !this.view.hiddenCols?.length }),
      item('freezeCol', 'freezeCol', 'sheet.freezeCol', { checked: Boolean(this.view.freezeCol) }),
      'sep',
      item('dedupe', 'dedupe', 'sheet.dedupe', { disabled: ro }),
      { label: this.t('sheet.textToColumns'), icon: 'textToColumns', disabled: ro, items: this.delimiterItems() },
    ], { left: e.clientX, top: e.clientY });
  }

  // ───────────────────────── keys

  focus() {
    if (!this.host.isConnected) return;
    this.input.focus({ preventScroll: true });
  }

  focusFind() {
    this.findInput.focus();
    this.findInput.select();
  }

  onKey(e) {
    if (e.isComposing || e.keyCode === 229) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const own = () => { e.preventDefault(); e.stopPropagation(); };
    if (this.editing) {
      if (e.key === 'Enter' && e.altKey) { own(); this.insertText('\n'); return; }
      if (e.key === 'Enter') { own(); this.commit(); if (ctrl) return; this.move(e.shiftKey ? -1 : 1, 0); return; }
      if (e.key === 'Tab') { own(); this.commit(); this.move(0, e.shiftKey ? -1 : 1); return; }
      if (e.key === 'Escape') { own(); this.cancel(); return; }
      if (this.editing.mode === 'enter' && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && !e.shiftKey) {
        own();
        this.commit();
        this.move(e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0, e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0);
        return;
      }
      if (e.key === 'F2') { own(); this.editing.mode = this.editing.mode === 'edit' ? 'enter' : 'edit'; return; }
      if (ctrl && !e.altKey && (e.key === ';' || e.key === ':' || e.code === 'Semicolon')) { own(); this.insertText(e.shiftKey ? nowTime() : today()); return; }
      // Ctrl+S / W / N / O / P / Tab while typing: the cell is kept, then the app does the rest (save, close …).
      if (ctrl && !e.altKey && ['s', 'w', 'n', 'o', 'p', 'tab'].includes(e.key.toLowerCase())) { this.commit(); return; }
      // Ctrl+Z / Ctrl+Y with nothing typed in the cell yet: the document's undo / redo (the cell's own otherwise).
      const lower = e.key.toLowerCase();
      if (ctrl && !e.altKey && (lower === 'z' || lower === 'y') && this.input.value === this.editing.start) {
        own();
        this.cancel();
        this.history(lower === 'y' || e.shiftKey);
        return;
      }
      // Ctrl+Z inside the cell: the cell's own undo; other shortcuts stay with the input.
      e.stopPropagation();
      return;
    }
    const k = e.key;
    const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (arrows[k]) { own(); this.move(...arrows[k], { extend: e.shiftKey, jump: ctrl }); return; }
    if (k === 'Enter') { own(); this.move(e.shiftKey ? -1 : 1, 0); return; }
    if (k === 'Tab') { own(); this.move(0, e.shiftKey ? -1 : 1); return; }
    if (k === 'PageDown' || k === 'PageUp') { own(); const n = Math.max(1, Math.floor(this.scroller.clientHeight / ROW_H) - 2); this.move(k === 'PageDown' ? n : -n, 0, { extend: e.shiftKey }); return; }
    if (k === 'Home') { own(); const s = this.view.sel; if (ctrl) this.select(this.view.header ? 0 : 0, 0); else if (e.shiftKey) this.select(s.r0, s.c0, s.r1, 0); else this.select(s.r0, 0); return; }
    if (k === 'End' && ctrl) { own(); this.select(Math.max(this.rows.length - 1, 0), Math.max(this.width() - 1, 0)); return; }
    if (k === 'F2') { own(); if (!this.readOnly()) this.beginEdit('edit'); return; }
    if (k === 'Delete' || k === 'Backspace') { own(); if (!this.readOnly()) { this.clearSelection(); if (k === 'Backspace') this.beginEdit('enter', false); } return; }
    if (k === 'Escape') { if (this.clip?.cut) { own(); this.clip = null; this.render(); } return; }
    if (k === ' ' && e.shiftKey && !ctrl) { own(); const s = this.view.sel; this.select(s.r0, 0, s.r1, Math.max(this.width() - 1, 0), { scroll: false }); return; }
    if (k === ' ' && ctrl && !e.shiftKey) { own(); const s = this.view.sel; this.select(0, s.c0, Math.max(this.rows.length - 1, 0), s.c1, { scroll: false }); return; }
    if (e.altKey && (k === '=' || e.code === 'Equal') && !ctrl) { own(); this.command('autoSum'); return; }
    if (ctrl && !e.altKey) {
      const key = k.length === 1 ? k.toLowerCase() : k;
      if (key === 'a') { own(); this.selectAll(); return; }
      if (key === 'z' && !e.shiftKey) { own(); this.history(false); return; }
      if (key === 'y' || (key === 'z' && e.shiftKey)) { own(); this.history(true); return; }      if (key === 'd') { own(); this.command('fillDown'); return; }
      if (key === 'r') { own(); this.command('fillRight'); return; }
      if (key === 'h') { own(); this.command('replace'); return; }
      if (key === 'f') { own(); this.findInput.focus(); this.findInput.select(); return; }
      if (key === ';' || key === ':' || e.code === 'Semicolon') { own(); if (!this.readOnly()) { this.beginEdit('enter', false); this.insertText(e.shiftKey ? nowTime() : today()); } return; }
      if (key === '9' && !e.shiftKey) { own(); this.command('hideRows'); return; }
      if (key === '0' && !e.shiftKey) { own(); this.command('hideCols'); return; }
      if (key === 'v' && e.shiftKey) { this.pasteMode = 'values'; e.stopPropagation(); return; }
      if (key === 'g') { own(); this.nameBox.focus(); return; }
      if (key === 'l' && e.shiftKey) { own(); this.command('filter'); return; }
      if ((key === '+' || key === '=') && e.shiftKey) { own(); this.command(this.isWholeColumns() ? 'insertCol' : 'insertRow'); return; }
      if (key === '-') { own(); this.command(this.isWholeColumns() ? 'deleteCol' : 'deleteRow'); return; }
      // Ctrl+C / X / V: the input's copy / cut / paste events do the work; the app must not.
      if (key === 'c' || key === 'x' || key === 'v') { e.stopPropagation(); return; }
    }
    // Other keys: app shortcuts (Ctrl+S, Ctrl+N …) go on to the document; printable keys type into the cell.
  }

  isWholeColumns() {
    const s = this.view.sel;
    return Math.min(s.r0, s.r1) === 0 && Math.max(s.r0, s.r1) >= this.rows.length - 1 && this.rows.length > 1 && Math.max(s.c0, s.c1) - Math.min(s.c0, s.c1) < this.width() - 1;
  }

  // ───────────────────────── editing

  beginEdit(mode, keepTyped = false, { fromBar = false } = {}) {
    if (this.readOnly()) { if (keepTyped) this.input.value = ''; return; }
    const { r0, c0 } = this.view.sel;
    const original = this.raw0(r0, c0);
    this.editing = { row: r0, col: c0, mode, original, fromBar };
    if (!keepTyped) this.input.value = mode === 'edit' ? original : '';
    // What the cell started with: Ctrl+Z before anything is typed goes to the document's undo.
    this.editing.start = keepTyped ? null : this.input.value;
    this.fx.value = this.input.value;
    this.scrollToCell(r0, c0);
    this.placeSelection();
    this.input.classList.add('editing');
    this.fitInput();
    if (!fromBar) {
      this.input.focus({ preventScroll: true });
      const end = this.input.value.length;
      this.input.setSelectionRange(end, end);
    }
  }

  fitInput() {
    const lines = this.input.value.split('\n').length;
    this.input.style.height = `${Math.max(ROW_H, lines * 18 + 6)}px`;
  }

  insertText(text) {
    const { selectionStart: a, selectionEnd: b, value } = this.input;
    this.input.value = value.slice(0, a) + text + value.slice(b);
    this.input.setSelectionRange(a + text.length, a + text.length);
    this.fx.value = this.input.value;
    this.fitInput();
  }

  /**
   * Text from outside the cell (the emoji and symbol palettes, the clipboard history, the date): typed
   * into the active cell at its cursor — the cell being edited, or the selected one (its text kept).
   */
  typeText(text) {
    if (this.readOnly() || !this.view) return;
    if (!this.editing) {
      const { r0, c0 } = this.view.sel;
      const last = this.lastCaret;
      this.beginEdit('edit');
      // A palette button took the focus (the cell was kept on blur): go on where the cursor was.
      if (last && last.row === r0 && last.col === c0 && last.value === this.input.value && Date.now() - last.at < 60_000) this.input.setSelectionRange(last.from, last.to);
    }
    this.insertText(text);
    this.input.focus({ preventScroll: true });
  }

  /** Undo / redo of the document; the selection goes to the cell that changed (as in Excel). */
  history(redo) {
    if (this.editing) this.commit();
    const before = this.rows;
    if (redo) this.hooks.redo?.(); else this.hooks.undo?.();
    if (this.rows === before) { this.focus(); return; }
    const after = this.rows;
    let hit = null;
    const height = Math.max(before.length, after.length);
    for (let r = 0; r < height && !hit; r += 1) {
      const a = before[r] ?? [];
      const b = after[r] ?? [];
      const width = Math.max(a.length, b.length);
      for (let c = 0; c < width; c += 1) if ((a[c] ?? '') !== (b[c] ?? '')) { hit = [r, c]; break; }
    }
    if (hit) this.select(hit[0], hit[1]);
    this.focus();
  }

  insertReference(ref) {
    this.keepEditing = true;
    const before = this.input.value;
    const tail = /[A-Za-z]{1,3}\d+$/.exec(before);
    // Replace a reference just typed by clicking, else add one after an operator.
    this.input.value = tail && /[=(,;+\-*/^&<>:]$/.test(before.slice(0, tail.index)) ? before.slice(0, tail.index) + ref : before + ref;
    this.fx.value = this.input.value;
    this.input.focus();
    this.input.setSelectionRange(this.input.value.length, this.input.value.length);
    this.keepEditing = false;
  }

  commit() {
    if (!this.editing) return;
    const { row, col, original } = this.editing;
    let value = this.input.value;
    // "=sum(a1:a3)" is written as Excel would: function names and references in capitals.
    if (isFormula(value)) {
      value = value.replace(/("[^"]*")|\b([a-z]{1,3}\$?\d+|[a-z_][a-z0-9_.]*(?=\())/gi, (m, str) => (str ? m : m.toUpperCase()));
      // Like Excel, parentheses left open are closed ("=SUM(A1:A3" → "=SUM(A1:A3)").
      const bare = value.replace(/"[^"]*"/g, '');
      const open = (bare.match(/\(/g) ?? []).length - (bare.match(/\)/g) ?? []).length;
      if (open > 0 && open < 10) value += ')'.repeat(open);
    }
    this.editing = null;
    this.input.value = '';
    this.input.classList.remove('editing');
    if (value !== original) this.setCells([[row, col, value]]);
    else this.render();
  }

  cancel() {
    if (!this.editing) return;
    this.editing = null;
    this.input.value = '';
    this.input.classList.remove('editing');
    this.render();
  }

  // ───────────────────────── changes

  /** Cells [row, col, text] written into the table and the document. */
  setCells(cells, { select = null } = {}) {
    if (this.readOnly()) return;
    for (const [r, c, value] of cells) {
      while (this.rows.length <= r) this.rows.push([]);
      const row = this.rows[r];
      if ((row[c] ?? '') === value) continue;
      while (row.length < c) row.push('');
      row[c] = value;
    }
    this.changed(select);
  }

  /** The table changed: values computed again, the text written to the document. */
  changed(select = null) {
    this.evaluator = null;
    const text = tableText(this.rows, this.delimiter, this.finalNewline, (row) => {
      const raw = this.raw.get(row);
      return raw && raw.key === row.join('\u0000') ? raw.text : null;
    });
    // Rows dropped at the end are not part of the table any more.
    this.lastText = text;
    if (select) this.view.sel = select;
    this.rebuildOrder();
    this.render();
    this.hooks.onChange?.(text);
  }

  clearSelection() {
    const s = this.view.sel;
    const cells = [];
    for (let r = Math.min(s.r0, s.r1); r <= Math.min(Math.max(s.r0, s.r1), this.rows.length - 1); r += 1) {
      if (!this.isShown(r)) continue;
      for (let c = Math.min(s.c0, s.c1); c <= Math.max(s.c0, s.c1); c += 1) if (this.raw0(r, c) !== '') cells.push([r, c, '']);
    }
    if (cells.length) this.setCells(cells);
  }

  copy(clipboardData, cut) {
    const s = this.view.sel;
    const r0 = Math.min(s.r0, s.r1);
    const c0 = Math.min(s.c0, s.c1);
    const r1 = Math.min(Math.max(s.r0, s.r1), Math.max(this.rows.length - 1, r0));
    const c1 = Math.min(Math.max(s.c0, s.c1), Math.max(this.width() - 1, c0));
    const shown = [];
    const raws = [];
    for (let r = r0; r <= r1; r += 1) {
      if (!this.isShown(r)) continue;
      const vals = [];
      const rr = [];
      for (let c = c0; c <= c1; c += 1) { vals.push(this.raw0(r, c) === '' ? '' : displayValue(this.ev.value(r, c))); rr.push(this.raw0(r, c)); }
      shown.push(vals);
      raws.push(rr);
    }
    const text = rowsToClipboard(shown);
    this.clip = { text, raws, cut: cut && !this.readOnly(), r0, c0, r1, c1 };
    if (clipboardData) clipboardData.setData('text/plain', text);
    else this.hooks.copyText?.(text);
    this.hooks.notify?.('info', this.t(cut ? 'sheet.cutDone' : 'sheet.copied', { n: shown.length * (c1 - c0 + 1) }));
    this.render();
  }

  /** Pasted text from Excel or another sheet (tab-separated), from inside this sheet (formulas move), or one value for every selected cell. */
  /** mode: null (as copied), 'values' (what the cells show) or 'transpose' (rows become columns). */
  paste(text, mode = null) {
    if (this.readOnly()) return;
    const s = this.view.sel;
    const r0 = Math.min(s.r0, s.r1);
    const c0 = Math.min(s.c0, s.c1);
    let own = this.clip && this.clip.text.replace(/\r\n/g, '\n') === String(text).replace(/\r\n/g, '\n').replace(/\n$/, '');
    let rows = own ? this.clip.raws : clipboardRows(text);
    // Paste values: what the cells show (formulas become their results); a cut source is still emptied.
    if (mode === 'values') { rows = clipboardRows(own ? this.clip.text : text); own = own && this.clip.cut; }
    if (mode === 'transpose') {
      const w = Math.max(...rows.map((r) => r.length));
      rows = Array.from({ length: w }, (_, j) => rows.map((r) => r[j] ?? ''));
    }
    const cells = [];
    if (own && this.clip.cut) {
      for (let r = this.clip.r0; r <= this.clip.r1; r += 1) for (let c = this.clip.c0; c <= this.clip.c1; c += 1) if (this.raw0(r, c) !== '') cells.push([r, c, '']);
    }
    const one = rows.length === 1 && rows[0].length === 1;
    const [h, w] = one ? [Math.max(s.r0, s.r1) - r0 + 1, Math.max(s.c0, s.c1) - c0 + 1] : [rows.length, Math.max(...rows.map((r) => r.length))];
    let rr = r0;
    for (let i = 0; i < h; i += 1) {
      while (rr < this.rows.length && !this.isShown(rr)) rr += 1;
      for (let j = 0; j < w; j += 1) {
        const src = one ? rows[0][0] : rows[i][j] ?? '';
        const flip = mode === 'transpose';
        const fromR = this.clip ? this.clip.r0 + (one ? 0 : flip ? j : i) : 0;
        const fromC = this.clip ? this.clip.c0 + (one ? 0 : flip ? i : j) : 0;
        const value = own && !this.clip.cut && isFormula(src) ? shiftFormula(src, rr - fromR, c0 + j - fromC) : src;
        cells.push([rr, c0 + j, value]);
      }
      rr += 1;
    }
    if (own && this.clip.cut) this.clip = null;
    this.setCells(cells, { select: { r0, c0, r1: rr - 1, c1: c0 + w - 1 } });
  }

  /** Fill down / right: the first row (column) of the selection copied over the rest, formulas following. */
  fill(dir) {
    const s = this.view.sel;
    const box = { r0: Math.min(s.r0, s.r1), r1: Math.max(s.r0, s.r1), c0: Math.min(s.c0, s.c1), c1: Math.max(s.c0, s.c1) };
    const cells = [];
    if (dir === 'down') {
      const src = box.r0 === box.r1 ? this.stepRow(box.r0, -1) : box.r0;
      if (src === box.r0 && box.r0 === box.r1) return;
      for (let r = box.r0; r <= box.r1; r += 1) {
        if (r === src || !this.isShown(r)) continue;
        for (let c = box.c0; c <= box.c1; c += 1) { const raw = this.raw0(src, c); cells.push([r, c, isFormula(raw) ? shiftFormula(raw, r - src, 0) : raw]); }
      }
    } else {
      const src = box.c0 === box.c1 ? box.c0 - 1 : box.c0;
      if (src < 0) return;
      for (let c = box.c0; c <= box.c1; c += 1) {
        if (c === src) continue;
        for (let r = box.r0; r <= box.r1; r += 1) { if (!this.isShown(r)) continue; const raw = this.raw0(r, src); cells.push([r, c, isFormula(raw) ? shiftFormula(raw, 0, c - src) : raw]); }
      }
    }
    this.setCells(cells);
  }

  /** The fill handle: numbers in a row continue their step, everything else repeats (formulas follow). */
  fillFrom(box, dir, to) {
    const cells = [];
    if (dir === 'down') {
      const n = box.r1 - box.r0 + 1;
      for (let c = box.c0; c <= box.c1; c += 1) {
        const src = Array.from({ length: n }, (_, i) => this.raw0(box.r0 + i, c));
        const series = numericSeries(src);
        for (let r = box.r1 + 1, k = 0; r <= to; r += 1, k += 1) {
          const from = box.r0 + (k % n);
          const raw = src[k % n];
          cells.push([r, c, series ? formatSeries(series.next(k)) : isFormula(raw) ? shiftFormula(raw, r - from, 0) : raw]);
        }
      }
      this.setCells(cells, { select: { r0: box.r0, c0: box.c0, r1: to, c1: box.c1 } });
    } else {
      const n = box.c1 - box.c0 + 1;
      for (let r = box.r0; r <= box.r1; r += 1) {
        const src = Array.from({ length: n }, (_, i) => this.raw0(r, box.c0 + i));
        const series = numericSeries(src);
        for (let c = box.c1 + 1, k = 0; c <= to; c += 1, k += 1) {
          const from = box.c0 + (k % n);
          const raw = src[k % n];
          cells.push([r, c, series ? formatSeries(series.next(k)) : isFormula(raw) ? shiftFormula(raw, 0, c - from) : raw]);
        }
      }
      this.setCells(cells, { select: { r0: box.r0, c0: box.c0, r1: box.r1, c1: to } });
    }
  }

  /** AutoSum: =SUM over the numbers above (or to the left of) the active cell, or below a selected column of numbers. */
  autoSum() {
    const s = this.view.sel;
    const box = { r0: Math.min(s.r0, s.r1), r1: Math.max(s.r0, s.r1), c0: Math.min(s.c0, s.c1), c1: Math.max(s.c0, s.c1) };
    const isNum = (r, c) => typeof this.ev.value(r, c) === 'number' && !isFormula(this.raw0(r, c)) || (isFormula(this.raw0(r, c)) && typeof this.ev.value(r, c) === 'number');
    if (box.r1 > box.r0) {
      // A block: one total under each column.
      const cells = [];
      for (let c = box.c0; c <= box.c1; c += 1) cells.push([box.r1 + 1, c, `=SUM(${cellName(box.r0, c)}:${cellName(box.r1, c)})`]);
      this.setCells(cells, { select: { r0: box.r1 + 1, c0: box.c0, r1: box.r1 + 1, c1: box.c1 } });
      return;
    }
    const { r0, c0 } = s;
    let r = r0 - 1;
    while (r >= 0 && !isNum(r, c0) && this.raw0(r, c0) === '') r -= 1;
    let top = r;
    while (top - 1 >= 0 && isNum(top - 1, c0)) top -= 1;
    let formula = null;
    if (r >= 0 && isNum(r, c0)) formula = `=SUM(${cellName(top, c0)}:${cellName(r, c0)})`;
    else {
      let c = c0 - 1;
      while (c >= 0 && isNum(r0, c)) c -= 1;
      if (c < c0 - 1) formula = `=SUM(${cellName(r0, c + 1)}:${cellName(r0, c0 - 1)})`;
    }
    if (!formula) formula = '=SUM()';
    this.setCells([[r0, c0, formula]]);
  }

  insertRows(at, count) {
    if (this.readOnly()) return;
    const empty = Array.from({ length: count }, () => []);
    this.rows.splice(Math.min(at, this.rows.length), 0, ...empty);
    this.view.hiddenRows = shiftIndices(this.view.hiddenRows, at, count);
    this.shiftAlign('row', at, count);
    this.mapFormulas((f) => moveReferences(f, 'row', at, count));
    this.changed({ r0: at, c0: this.view.sel.c0, r1: at + count - 1, c1: this.view.sel.c1 });
  }

  deleteRows(at, count) {
    if (this.readOnly() || at >= this.rows.length) return;
    this.rows.splice(at, count);
    if (!this.rows.length) this.rows.push([]);
    this.view.hiddenRows = shiftIndices(this.view.hiddenRows, at, -count);
    this.shiftAlign('row', at, -count);
    this.mapFormulas((f) => moveReferences(f, 'row', at, -count));
    this.changed({ r0: at, c0: this.view.sel.c0, r1: at, c1: this.view.sel.c0 });
  }

  insertCols(at, count) {
    if (this.readOnly()) return;
    for (const row of this.rows) if (row.length > at) row.splice(at, 0, ...Array(count).fill(''));
    this.view.widths.splice(at, 0, ...Array(count).fill(DEFAULT_W));
    this.view.hiddenCols = shiftIndices(this.view.hiddenCols, at, count);
    this.shiftAlign('col', at, count);
    this.shiftFilters(at, count);
    this.mapFormulas((f) => moveReferences(f, 'col', at, count));
    this.changed({ r0: this.view.sel.r0, c0: at, r1: this.view.sel.r1, c1: at + count - 1 });
  }

  deleteCols(at, count) {
    if (this.readOnly()) return;
    for (const row of this.rows) row.splice(at, count);
    this.view.widths.splice(at, count);
    this.view.hiddenCols = shiftIndices(this.view.hiddenCols, at, -count);
    this.shiftAlign('col', at, -count);
    this.shiftFilters(at, -count);
    this.mapFormulas((f) => moveReferences(f, 'col', at, -count));
    this.changed({ r0: this.view.sel.r0, c0: at, r1: this.view.sel.r0, c1: at });
  }

  shiftFilters(at, count) {
    const next = {};
    for (const [c, v] of Object.entries(this.view.filters)) {
      const i = Number(c);
      if (i < at) next[i] = v;
      else if (count > 0) next[i + count] = v;
      else if (i >= at - count) next[i + count] = v;
    }
    this.view.filters = next;
  }

  mapFormulas(fn) {
    for (const row of this.rows) for (let c = 0; c < row.length; c += 1) if (isFormula(row[c])) row[c] = fn(row[c]);
  }

  /**
   * Sorts the rows (not the header) by a column; Excel's order: numbers, text, TRUE/FALSE, blanks last.
   * With several rows selected (not whole columns) only those rows are sorted, as Excel does with a
   * selected range; whole rows move, so every row keeps its own values together.
   */
  sort(col, dir, box = null) {
    if (this.readOnly()) return;
    const first = this.view.header ? 1 : 0;
    const last = this.rows.length - 1;
    let start = first;
    let end = last;
    if (box && box.r1 > box.r0 && !(box.r0 <= first && box.r1 >= last)) {
      start = Math.max(first, box.r0);
      end = Math.min(last, box.r1);
      if (end <= start) { this.hooks.notify?.('info', this.t('sheet.nothingToSort')); return; }
    }
    const body = this.rows.slice(start, end + 1).map((row, i) => ({ row, from: start + i, v: this.ev.value(start + i, col) }));
    const rank = (v) => (v === null || v === '' ? 3 : typeof v === 'number' ? 0 : typeof v === 'boolean' ? 2 : 1);
    body.sort((a, b) => {
      const ra = rank(a.v);
      const rb = rank(b.v);
      if (ra === 3 || rb === 3) return ra - rb; // blanks always last
      if (ra !== rb) return (ra - rb) * dir;
      if (ra === 0) return (a.v - b.v) * dir;
      return String(displayValue(a.v)).localeCompare(String(displayValue(b.v)), undefined, { numeric: true, sensitivity: 'base' }) * dir;
    });
    // Formulas move with their row, references to the same row following them.
    const moved = body.map(({ row, from }, i) => {
      const to = start + i;
      if (to === from || !row.some(isFormula)) return row;
      const next = row.map((v) => (isFormula(v) ? shiftFormula(v, to - from, 0) : v));
      return next;
    });
    this.rows.splice(start, moved.length, ...moved);
    this.remapAlignRows(new Map(body.map(({ from }, i) => [from, start + i])));
    const range = start === first && end === last ? null : { r0: start, c0: box.c0, r1: end, c1: box.c1 };
    this.changed(range);
    this.hooks.notify?.('info', this.t('sheet.sorted', { n: moved.length, col: columnName(col) }));
  }

  // ───────────────────────── alignment (how cells look: kept beside the CSV, which has no place for it)

  /** 'left' | 'center' | 'right' | '' (general: numbers right, text left): the cell's, else its row's, else its column's. */
  alignOf(r, c) {
    const a = this.view?.align;
    if (!a) return '';
    return a.cells[`${r},${c}`] ?? a.rows[r] ?? a.cols[c] ?? '';
  }

  /**
   * Aligns the selection: whole columns (a column letter was picked), whole rows (a row number) or the
   * cells. The same alignment once more takes it off again (back to general).
   */
  align(how) {
    const s = this.view.sel;
    const box = { r0: Math.min(s.r0, s.r1), r1: Math.max(s.r0, s.r1), c0: Math.min(s.c0, s.c1), c1: Math.max(s.c0, s.c1) };
    const a = this.view.align;
    const lastRow = Math.max(this.rows.length - 1, 0);
    const lastCol = Math.max(this.width() - 1, 0);
    const wholeCols = box.r0 === 0 && box.r1 >= lastRow && this.rows.length > 1;
    const wholeRows = box.c0 === 0 && box.c1 >= lastCol && this.width() > 1;
    const same = this.alignOf(box.r0, box.c0) === how;
    const value = same ? undefined : how;
    const put = (map, key) => { if (value) map[key] = value; else delete map[key]; };
    // A row or column setting also takes the cells' own settings off inside it.
    const dropCells = (test) => { for (const key of Object.keys(a.cells)) { const [r, c] = key.split(',').map(Number); if (test(r, c)) delete a.cells[key]; } };
    if (wholeCols) {
      for (let c = box.c0; c <= box.c1; c += 1) put(a.cols, c);
      dropCells((r, c) => c >= box.c0 && c <= box.c1);
    } else if (wholeRows) {
      for (let r = box.r0; r <= box.r1; r += 1) put(a.rows, r);
      dropCells((r) => r >= box.r0 && r <= box.r1);
    } else {
      const r1 = Math.min(box.r1, box.r0 + 5000);
      const c1 = Math.min(box.c1, box.c0 + 500);
      for (let r = box.r0; r <= r1; r += 1) for (let c = box.c0; c <= c1; c += 1) put(a.cells, `${r},${c}`);
      // "General" on a cell inside an aligned row or column needs its own setting to win over them.
      if (!value) for (let r = box.r0; r <= r1; r += 1) for (let c = box.c0; c <= c1; c += 1) if ((a.rows[r] ?? a.cols[c]) && (a.rows[r] ?? a.cols[c]) === how) a.cells[`${r},${c}`] = 'general';
    }
    saveAlign(this.doc, a);
    this.render();
  }

  /** Rows or columns inserted (count > 0) or deleted (count < 0) at `at`: alignments move with them. */
  shiftAlign(kind, at, count) {
    const a = this.view.align;
    if (!a) return;
    const move = (i) => (i < at ? i : count > 0 ? i + count : i >= at - count ? i + count : null);
    const lines = kind === 'row' ? 'rows' : 'cols';
    const next = {};
    for (const [k, v] of Object.entries(a[lines])) { const i = move(Number(k)); if (i !== null) next[i] = v; }
    a[lines] = next;
    const cells = {};
    for (const [key, v] of Object.entries(a.cells)) {
      const [r, c] = key.split(',').map(Number);
      const i = move(kind === 'row' ? r : c);
      if (i !== null) cells[kind === 'row' ? `${i},${c}` : `${r},${i}`] = v;
    }
    a.cells = cells;
    saveAlign(this.doc, a);
  }

  /** Rows reordered (sort): `to[from]` is each moved row's new place; row and cell alignments follow. */
  remapAlignRows(map) {
    const a = this.view.align;
    if (!a) return;
    const at = (r) => (map.has(r) ? map.get(r) : r);
    const rows = {};
    for (const [k, v] of Object.entries(a.rows)) rows[at(Number(k))] = v;
    const cells = {};
    for (const [key, v] of Object.entries(a.cells)) { const [r, c] = key.split(',').map(Number); cells[`${at(r)},${c}`] = v; }
    a.rows = rows;
    a.cells = cells;
    saveAlign(this.doc, a);
  }

  filterByValue() {
    const s = this.view.sel;
    const text = displayValue(this.ev.value(s.r0, s.c0));
    this.view.filterOn = true;
    this.view.filters[s.c0] = `=${text}`;
    this.rebuildOrder();
    this.render();
  }

  // ───────────────────────── data tools (values only: everything here is saved in the CSV)

  /** Formulas in the selection replaced by what they show. */
  toValues(box) {
    const cells = [];
    for (let r = box.r0; r <= Math.min(box.r1, this.rows.length - 1); r += 1) {
      if (!this.isShown(r)) continue;
      for (let c = box.c0; c <= Math.min(box.c1, this.width() - 1); c += 1) {
        const raw = this.raw0(r, c);
        if (isFormula(raw)) cells.push([r, c, displayValue(this.ev.value(r, c))]);
      }
    }
    if (cells.length) this.setCells(cells);
    this.hooks.notify?.('info', this.t('sheet.toValuesDone', { n: cells.length }));
  }

  hideRows(box) {
    const hidden = new Set(this.view.hiddenRows ?? []);
    const last = Math.min(box.r1, Math.max(this.rows.length - 1, box.r0));
    for (let r = box.r0; r <= last; r += 1) if (!(this.view.header && r === 0)) hidden.add(r);
    this.view.hiddenRows = [...hidden].sort((a, b) => a - b);
    this.rebuildOrder();
    const next = this.stepRow(last, 1);
    this.view.sel = { r0: next, c0: box.c0, r1: next, c1: box.c0 };
    this.render();
  }

  hideCols(box) {
    const hidden = new Set(this.view.hiddenCols ?? []);
    const last = Math.min(box.c1, Math.max(this.width() - 1, box.c0));
    for (let c = box.c0; c <= last; c += 1) hidden.add(c);
    if (hidden.size >= this.colCount()) return; // at least one column stays
    this.view.hiddenCols = [...hidden].sort((a, b) => a - b);
    const c = this.shownCol(last + 1);
    this.view.sel = { r0: box.r0, c0: c, r1: box.r0, c1: c };
    this.render();
  }

  /** Unhide the hidden rows and columns in (or next to) the selection; all of them when there are none there. */
  unhide(box) {
    const rows = this.view.hiddenRows ?? [];
    const cols = this.view.hiddenCols ?? [];
    const rowsIn = rows.filter((r) => r >= box.r0 - 1 && r <= box.r1 + 1);
    const colsIn = cols.filter((c) => c >= box.c0 - 1 && c <= box.c1 + 1);
    const any = rowsIn.length || colsIn.length;
    this.view.hiddenRows = any ? rows.filter((r) => !rowsIn.includes(r)) : [];
    this.view.hiddenCols = any ? cols.filter((c) => !colsIn.includes(c)) : [];
    this.rebuildOrder();
    this.render();
  }

  /** Remove duplicates: rows whose values in the chosen columns (the selected ones, or all) repeat an earlier row. */
  dedupe(box) {
    const start = this.view.header ? 1 : 0;
    const width = this.width();
    const whole = box.c0 === box.c1 || (box.c0 === 0 && box.c1 >= width - 1);
    const cols = whole ? Array.from({ length: width }, (_, i) => i) : Array.from({ length: Math.min(box.c1, width - 1) - box.c0 + 1 }, (_, i) => box.c0 + i);
    const seen = new Set();
    const keep = this.rows.slice(0, start);
    let removed = 0;
    for (let r = start; r < this.rows.length; r += 1) {
      const key = cols.map((c) => displayValue(this.ev.value(r, c))).join('\u0000');
      if (seen.has(key)) { removed += 1; continue; }
      seen.add(key);
      keep.push(this.rows[r]);
    }
    if (removed) {
      this.rows = keep;
      this.view.hiddenRows = [];
      this.changed({ r0: start, c0: box.c0, r1: start, c1: box.c0 });
    }
    this.hooks.notify?.('info', this.t('sheet.dedupeDone', { n: removed, left: this.rows.length - start }));
  }

  delimiterItems() {
    return DELIMITERS.map(([d, key]) => ({ label: this.t(key), run: () => this.textToColumns(d) }));
  }

  anchorOf(id) {
    const r = this.root.querySelector(`.sheet-bar [data-sheet="${id}"]`)?.getBoundingClientRect();
    return r ? { left: r.left, top: r.bottom + 2 } : { left: 100, top: 100 };
  }

  /** Text to columns: the active column split at a delimiter; new columns are inserted to its right, nothing is overwritten. */
  textToColumns(delimiter) {
    if (this.readOnly()) return;
    const col = this.view.sel.c0;
    const parts = this.rows.map((row) => String(row[col] ?? '').split(delimiter));
    const extra = Math.max(...parts.map((p) => p.length)) - 1;
    if (extra < 1) { this.hooks.notify?.('info', this.t('sheet.nothingToSplit')); return; }
    this.mapFormulas((f) => moveReferences(f, 'col', col + 1, extra));
    for (const [i, row] of this.rows.entries()) {
      while (row.length < col) row.push('');
      const p = parts[i];
      row.splice(col, row.length > col ? 1 : 0, ...p.map((v) => v.trim()), ...Array(extra + 1 - p.length).fill(''));
    }
    this.view.widths.splice(col + 1, 0, ...Array(extra).fill(DEFAULT_W));
    this.view.hiddenCols = shiftIndices(this.view.hiddenCols, col + 1, extra);
    this.shiftFilters(col + 1, extra);
    this.changed({ r0: this.view.sel.r0, c0: col, r1: this.view.sel.r0, c1: col + extra });
    this.hooks.notify?.('info', this.t('sheet.splitDone', { n: extra + 1 }));
  }

  // ───────────────────────── replace

  replaceIn(raw) {
    const q = this.findInput.value.trim();
    if (!q) return raw;
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    return raw.replace(re, () => this.replaceInput.value);
  }

  replaceOne() {
    const { r0, c0 } = this.view.sel;
    const here = this.matches().some(([r, c]) => r === r0 && c === c0);
    if (here) {
      const raw = this.raw0(r0, c0);
      const next = this.replaceIn(raw);
      if (next !== raw) this.setCells([[r0, c0, next]]);
    }
    if (this.matches().length) this.findNext(1);
    else { this.updateFindCount(); this.hooks.notify?.('info', this.t('sheet.notFound')); }
  }

  replaceAll() {
    const cells = [];
    for (const [r, c] of this.matches()) {
      const raw = this.raw0(r, c);
      const next = this.replaceIn(raw);
      if (next !== raw) cells.push([r, c, next]);
    }
    if (cells.length) this.setCells(cells);
    this.updateFindCount();
    this.hooks.notify?.('info', this.t('sheet.replacedAll', { n: cells.length }));
  }

  // ───────────────────────── find

  matches() {
    const q = this.findInput.value.trim().toLowerCase();
    if (!q) return [];
    const out = [];
    const all = this.view.header ? [0, ...this.order] : this.order;
    for (const r of all) {
      if (r >= this.rows.length) break;
      const row = this.rows[r];
      for (let c = 0; c < row.length; c += 1) {
        const raw = row[c];
        if (!raw) continue;
        if (raw.toLowerCase().includes(q) || displayValue(this.ev.value(r, c)).toLowerCase().includes(q)) out.push([r, c]);
      }
    }
    return out;
  }

  findNext(step) {
    const list = this.matches();
    this.updateFindCount(list);
    if (!list.length) { this.hooks.notify?.('info', this.t('sheet.notFound')); return; }
    const { r0, c0 } = this.view.sel;
    const all = this.view.header ? [0, ...this.order] : this.order;
    const pos = (r, c) => (all.indexOf(r) * 16384) + c;
    const here = pos(r0, c0);
    let next = step > 0 ? list.find(([r, c]) => pos(r, c) > here) ?? list[0] : [...list].reverse().find(([r, c]) => pos(r, c) < here) ?? list[list.length - 1];
    this.select(next[0], next[1]);
    this.updateFindCount(list, next);
  }

  updateFindCount(list = this.matches(), current = null) {
    const el = this.root.querySelector('.sheet-find-count');
    if (!this.findInput.value.trim()) { el.textContent = ''; return; }
    const i = current ? list.findIndex(([r, c]) => r === current[0] && c === current[1]) + 1 : 0;
    el.textContent = i ? `${i}/${list.length}` : String(list.length);
  }

  // ───────────────────────── commands (bar, menu, keys)

  command(id) {
    if (this.editing) this.commit();
    const s = this.view.sel;
    const box = { r0: Math.min(s.r0, s.r1), r1: Math.max(s.r0, s.r1), c0: Math.min(s.c0, s.c1), c1: Math.max(s.c0, s.c1) };
    const rowsSel = Math.min(box.r1, Math.max(this.rows.length - 1, box.r0)) - box.r0 + 1;
    switch (id) {
      case 'header': this.view.header = !this.view.header; this.rebuildOrder(); this.render(); break;
      case 'filter': this.view.filterOn = !this.view.filterOn; if (!this.view.filterOn) this.view.filters = {}; this.rebuildOrder(); this.render(); break;
      case 'clearFilters': this.view.filters = {}; this.rebuildOrder(); this.render(); break;
      case 'sortAsc': this.sort(s.c0, 1, box); break;
      case 'sortDesc': this.sort(s.c0, -1, box); break;
      case 'alignLeft': this.align('left'); break;
      case 'alignCenter': this.align('center'); break;
      case 'alignRight': this.align('right'); break;
      case 'insertRow': this.insertRows(box.r0, box.r1 - box.r0 + 1 > 200 ? 1 : box.r1 - box.r0 + 1); break;
      case 'insertRowBelow': this.insertRows(box.r1 + 1, 1); break;
      case 'deleteRow': this.deleteRows(box.r0, Math.max(1, rowsSel)); break;
      case 'insertCol': this.insertCols(box.c0, box.c1 - box.c0 + 1); break;
      case 'insertColRight': this.insertCols(box.c1 + 1, 1); break;
      case 'deleteCol': this.deleteCols(box.c0, box.c1 - box.c0 + 1); break;
      case 'autoSum': if (!this.readOnly()) this.autoSum(); break;
      case 'fillDown': if (!this.readOnly()) this.fill('down'); break;
      case 'fillRight': if (!this.readOnly()) this.fill('right'); break;
      case 'fit': this.autofit(box.c1 - box.c0 > 0 ? this.selectedColumns() : Array.from({ length: this.width() }, (_, i) => i)); break;
      case 'clear': if (!this.readOnly()) this.clearSelection(); break;
      case 'copy': this.copy(null, false); break;
      case 'cut': this.copy(null, true); break;
      case 'paste': Promise.resolve(this.hooks.readClipboard?.()).then((text) => { if (text != null) this.paste(text); }); break;
      case 'textView': this.hooks.onTextView?.(); return;
      case 'pasteValues': Promise.resolve(this.hooks.readClipboard?.()).then((text) => { if (text != null) this.paste(text, 'values'); }); break;
      case 'pasteTranspose': Promise.resolve(this.hooks.readClipboard?.()).then((text) => { if (text != null) this.paste(text, 'transpose'); }); break;
      case 'toValues': if (!this.readOnly()) this.toValues(box); break;
      case 'hideRows': this.hideRows(box); break;
      case 'hideCols': this.hideCols(box); break;
      case 'unhide': this.unhide(box); break;
      case 'freezeCol': this.view.freezeCol = !this.view.freezeCol; this.render(); break;
      case 'dedupe': if (!this.readOnly()) this.dedupe(box); break;
      case 'textToColumns': if (!this.readOnly()) this.hooks.menu(this.delimiterItems(), this.anchorOf('textToColumns')); return;
      case 'replace':
        this.replaceBox.hidden = false;
        if (!this.findInput.value && this.raw0(s.r0, s.c0)) this.findInput.value = displayValue(this.ev.value(s.r0, s.c0));
        this.updateFindCount();
        this.render();
        (this.findInput.value ? this.replaceInput : this.findInput).focus();
        return;
      case 'replaceOne': if (!this.readOnly()) this.replaceOne(); return;
      case 'replaceAll': if (!this.readOnly()) this.replaceAll(); return;
      default: break;
    }
    this.focus();
  }
}

// ───────────────────────── helpers

const pad2 = (n) => String(n).padStart(2, '0');
/** Ctrl+; and Ctrl+Shift+; (as in Excel): today's date and the time now. */
function today() { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function nowTime() { const d = new Date(); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }

/** A filter: "abc" contains, "=abc" equals, ">10", "<=5", "<>x". */
export function filterTest(text) {
  const s = String(text).trim();
  const m = /^(<>|<=|>=|=|<|>)(.*)$/.exec(s);
  if (!m) { const q = s.toLowerCase(); return (v, raw) => displayValue(v).toLowerCase().includes(q) || String(raw).toLowerCase().includes(q); }
  const [, op, rhsText] = m;
  const rhs = literalValue(rhsText.trim());
  return (v) => {
    if (typeof rhs === 'number' && typeof v === 'number') {
      return { '=': v === rhs, '<>': v !== rhs, '<': v < rhs, '>': v > rhs, '<=': v <= rhs, '>=': v >= rhs }[op];
    }
    const a = displayValue(v).toLowerCase();
    const b = rhsText.trim().toLowerCase();
    if (op === '=') return a === b;
    if (op === '<>') return a !== b;
    if (typeof rhs === 'number') return false;
    return { '<': a < b, '>': a > b, '<=': a <= b, '>=': a >= b }[op];
  };
}

/** Two or more plain numbers with a constant step continue that step; one number or anything else repeats. */
export function numericSeries(raws) {
  if (raws.length < 2) return null;
  const nums = raws.map((raw) => (isFormula(raw) ? NaN : literalValue(raw)));
  if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  const step = nums[1] - nums[0];
  for (let i = 2; i < nums.length; i += 1) if (Math.abs(nums[i] - nums[i - 1] - step) > 1e-9) return null;
  const last = nums[nums.length - 1];
  return { next: (k) => last + step * (k + 1) };
}

const formatSeries = (n) => String(Number(n.toPrecision(15)));

// Cell alignment is not part of CSV: it is kept in the browser's storage per file (by its path).
const ALIGN_KEY = 'mytextmaster.csvAlign';
const emptyAlign = () => ({ cols: {}, rows: {}, cells: {} });

function alignStore() {
  try { return JSON.parse(globalThis.localStorage?.getItem(ALIGN_KEY) ?? '{}') ?? {}; } catch { return {}; }
}

export function loadAlign(doc) {
  const saved = doc?.path ? alignStore()[doc.path] : null;
  return saved ? { ...emptyAlign(), ...saved } : emptyAlign();
}

export function saveAlign(doc, align) {
  if (!doc?.path) return;
  try {
    const all = alignStore();
    const empty = !Object.keys(align.cols).length && !Object.keys(align.rows).length && !Object.keys(align.cells).length;
    if (empty) delete all[doc.path]; else all[doc.path] = align;
    // At most 200 files are remembered (the oldest go first).
    const keys = Object.keys(all);
    for (const key of keys.slice(0, Math.max(0, keys.length - 200))) delete all[key];
    globalThis.localStorage?.setItem(ALIGN_KEY, JSON.stringify(all));
  } catch { /* storage full or off: the alignment lasts this session */ }
}

/** Hidden row / column numbers after `count` were inserted (> 0) or deleted (< 0) at `at`. */
function shiftIndices(list = [], at, count) {
  const out = [];
  for (const i of list ?? []) {
    if (i < at) out.push(i);
    else if (count > 0) out.push(i + count);
    else if (i >= at - count) out.push(i + count);
  }
  return out;
}
