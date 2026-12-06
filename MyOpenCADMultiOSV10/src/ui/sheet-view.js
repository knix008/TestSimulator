// The spreadsheet grid: column letters and row numbers, a formula bar with the current cell's address and alias,
// cell editing (typing or double-click starts it; Enter / Tab / arrows move; Escape cancels), range selection with
// the mouse and Shift + arrows, copy / cut / paste as tab-separated text, Delete clears, column and row resizing by
// dragging the header edges. Values come from the sheet's computed results; every edit is one undo step through
// app.transact and is followed by app.recompute(). Styles: src/styles-sheet.css (class names start with "sheet-").
import {
  SHEET_TYPE, evaluateSheet, setCell, setCells, setAlias, setColumnWidth, setRowHeight, cellDisplay, cellName, splitCell,
  parseDelimited, toDelimited, usedSize, setSheetFocus, sheetFocus, asCell,
} from '../wb/spreadsheet.js';
import { coveredCells, sheetZoom } from '../wb/sheet-more.js';

const TEXT = {
  alias: { ko: '별칭', en: 'Alias' },
  aliasTip: { ko: '현재 셀의 별칭 (Enter 로 지정, 수식에서 시트이름.별칭)', en: 'Alias of the current cell (Enter sets it; use Sheet.alias in expressions)' },
  address: { ko: '셀 주소 (입력하고 Enter 로 이동)', en: 'Cell address (type one and press Enter to go there)' },
  formula: { ko: '내용 또는 =수식', en: 'Content or =formula' },
  editCell: { ko: '셀 편집', en: 'Edit cell' },
  clear: { ko: '셀 지우기', en: 'Clear cells' },
  paste: { ko: '붙여넣기', en: 'Paste' },
  cut: { ko: '잘라내기', en: 'Cut' },
  setAlias: { ko: '별칭 지정', en: 'Set alias' },
  resizeColumn: { ko: '열 너비', en: 'Column width' },
  resizeRow: { ko: '행 높이', en: 'Row height' },
  missing: { ko: '스프레드시트가 문서에 없습니다.', en: 'The spreadsheet is no longer in the document.' },
  circular: { ko: '#순환', en: '#CIRCULAR' },
  error: { ko: '#오류', en: '#ERROR' },
};

const DEFAULT_WIDTH = 96;
const DEFAULT_HEIGHT = 24;
const MIN_COLS = 26;
const MIN_ROWS = 100;

const el = (tag, cls, attrs = {}) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const [k, v] of Object.entries(attrs)) { if (k === 'text') e.textContent = v; else e.setAttribute(k, v); }
  return e;
};

export class SheetView {
  constructor(host, { app, name }) {
    this.host = host;
    this.app = app;
    this.name = name;
    this.anchor = { col: 0, row: 1 };
    this.cursor = { col: 0, row: 1 };
    this.cols = MIN_COLS;
    this.rows = MIN_ROWS;
    this.editing = null;          // { cell, full (caret keys stay in the editor), source: 'cell' | 'bar' }
    this.dragging = false;
    this.pending = 0;
    this.disposers = [];
    this.build();
    const doc = this.doc();
    if (doc?.on) this.disposers.push(doc.on((type, detail) => this.onDocEvent(type, detail)));
    this.render();
    this.focusGrid();
  }

  t(key) { return TEXT[key]?.[this.app.lang?.() === 'ko' ? 'ko' : 'en'] ?? key; }
  doc() { return this.app.doc?.() ?? null; }
  obj() { const o = this.doc()?.get(this.name); return o?.type === SHEET_TYPE ? o : null; }

  // ───────────────────────── DOM

  build() {
    this.root = el('div', 'sheet-view');
    const bar = el('div', 'sheet-bar');
    this.address = el('input', 'sheet-address', { spellcheck: 'false', title: this.t('address') });
    this.aliasBox = el('input', 'sheet-alias', { spellcheck: 'false', placeholder: this.t('alias'), title: this.t('aliasTip') });
    this.fx = el('span', 'sheet-fx', { text: 'fx' });
    this.formula = el('input', 'sheet-formula', { spellcheck: 'false', placeholder: this.t('formula') });
    bar.append(this.address, this.aliasBox, this.fx, this.formula);
    this.scroll = el('div', 'sheet-scroll');
    this.table = el('table', 'sheet-grid');
    this.editor = el('textarea', 'sheet-editor', { spellcheck: 'false', rows: '1', wrap: 'off', 'aria-label': this.t('editCell') });
    // The zoom box scales the grid and the editor together (offsets stay in one coordinate system).
    this.zoomBox = el('div', 'sheet-zoom');
    this.zoomBox.style.position = 'relative';
    this.zoomBox.style.width = 'max-content';
    this.zoomBox.append(this.table, this.editor);
    this.scroll.append(this.zoomBox);
    this.applyZoom();
    this.message = el('div', 'sheet-message');
    this.root.append(bar, this.scroll, this.message);
    this.host.append(this.root);

    const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); this.disposers.push(() => target.removeEventListener(type, fn, opts)); };
    on(this.table, 'mousedown', (e) => this.onMouseDown(e));
    on(this.table, 'dblclick', (e) => { const c = this.cellAt(e.target); if (c) { this.setCursor(c, false); this.startEdit({ full: true }); } });
    on(window, 'mousemove', (e) => this.onMouseMove(e));
    on(window, 'mouseup', () => { this.dragging = false; });
    on(this.editor, 'keydown', (e) => this.onKey(e));
    on(this.editor, 'input', () => this.onEditorInput());
    on(this.editor, 'compositionstart', () => { if (!this.editing) this.startEdit({ full: false, keep: true }); });
    on(this.editor, 'copy', (e) => this.onCopy(e, false));
    on(this.editor, 'cut', (e) => this.onCopy(e, true));
    on(this.editor, 'paste', (e) => this.onPaste(e));
    on(this.editor, 'focus', () => this.publishFocus());
    on(this.formula, 'focus', () => { if (!this.editing) this.startEdit({ full: true, source: 'bar' }); });
    on(this.formula, 'input', () => { if (this.editing) this.editor.value = this.formula.value; });
    on(this.formula, 'keydown', (e) => this.onBarKey(e));
    on(this.aliasBox, 'keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.commitAlias(); this.focusGrid(); }
      else if (e.key === 'Escape') { e.preventDefault(); this.updateBar(); this.focusGrid(); }
    });
    on(this.address, 'keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); const c = splitCell(asCell(this.address.value) ?? ''); if (c) this.setCursor(c, false); else this.updateBar(); this.focusGrid(); }
      else if (e.key === 'Escape') { e.preventDefault(); this.updateBar(); this.focusGrid(); }
    });
    on(this.scroll, 'scroll', () => { if (!this.editing) this.placeEditor(); });
    const zoomed = () => { this.applyZoom(); this.placeEditor(); };
    sheetZoom.listeners.add(zoomed);
    this.disposers.push(() => sheetZoom.listeners.delete(zoomed));
  }

  applyZoom() {
    this.zoom = sheetZoom.value;
    this.zoomBox.style.zoom = String(this.zoom);
    this.root.dataset.zoom = String(this.zoom);
  }

  destroy() {
    for (const d of this.disposers.splice(0)) { try { d(); } catch { /* gone */ } }
    if (this.pending) cancelAnimationFrame(this.pending);
    if (sheetFocus.name === this.name) setSheetFocus(null, null, []);
    this.root.remove();
  }

  onDocEvent(type, detail) {
    if (type === 'remove' && Array.isArray(detail) && detail.includes(this.name)) { this.schedule(); return; }
    if (['recomputed', 'changed', 'touch', 'add', 'label', 'remove'].includes(type)) this.schedule();
  }

  schedule() {
    if (this.pending) return;
    this.pending = requestAnimationFrame(() => { this.pending = 0; this.render(); });
  }

  /** The values to show: the sheet's results, evaluated now when it changed since the last recompute. */
  values() {
    const doc = this.doc(); const obj = this.obj();
    if (!doc || !obj) return { values: {}, errors: {} };
    const r = doc.results.get(this.name);
    if (r?.values && doc.state?.get(this.name) !== 'touched') return { values: r.values, errors: r.errors ?? {} };
    try { return evaluateSheet(doc, obj); } catch { return { values: r?.values ?? {}, errors: r?.errors ?? {} }; }
  }

  render() {
    const obj = this.obj();
    this.message.textContent = obj ? '' : this.t('missing');
    this.message.hidden = Boolean(obj);
    if (!obj) { this.table.replaceChildren(); return; }
    const cells = obj.props.Cells ?? {};
    const used = usedSize(cells);
    for (const k of Object.keys(cells)) { const p = splitCell(k); if (p) { used.cols = Math.max(used.cols, p.col + 1); used.rows = Math.max(used.rows, p.row); } }
    this.cols = Math.max(this.cols, MIN_COLS, used.cols + 5, this.cursor.col + 6);
    this.rows = Math.max(this.rows, MIN_ROWS, used.rows + 20, this.cursor.row + 20);
    const widths = obj.props.ColumnWidths ?? {};
    const heights = obj.props.RowHeights ?? {};
    const { values, errors } = this.values();
    const covered = coveredCells(cells);

    const colgroup = el('colgroup');
    colgroup.append(el('col', 'sheet-col-head'));
    for (let c = 0; c < this.cols; c++) { const col = el('col'); col.style.width = `${widths[colLetters(c)] ?? DEFAULT_WIDTH}px`; colgroup.append(col); }
    const thead = el('thead');
    const hr = el('tr');
    hr.append(el('th', 'sheet-corner'));
    for (let c = 0; c < this.cols; c++) {
      const th = el('th', 'sheet-colhead', { 'data-col': String(c) });
      th.append(document.createTextNode(colLetters(c)), el('div', 'sheet-col-resize', { 'data-col': String(c), title: this.t('resizeColumn') }));
      hr.append(th);
    }
    thead.append(hr);
    const tbody = el('tbody');
    for (let r = 1; r <= this.rows; r++) {
      const tr = el('tr');
      if (heights[r]) tr.style.height = `${heights[r]}px`;
      const th = el('th', 'sheet-rowhead', { 'data-row': String(r) });
      th.append(document.createTextNode(String(r)), el('div', 'sheet-row-resize', { 'data-row': String(r), title: this.t('resizeRow') }));
      tr.append(th);
      for (let c = 0; c < this.cols; c++) {
        const name = cellName(c, r);
        const td = el('td', 'sheet-cell', { 'data-cell': name });
        const cell = cells[name];
        if (covered.has(name)) td.style.display = 'none';
        if (cell?.style?.colspan > 1) td.colSpan = cell.style.colspan;
        if (cell?.style?.rowspan > 1) td.rowSpan = cell.style.rowspan;
        if (cell) this.fillCell(td, cell, values[name], errors[name]);
        tr.append(td);
      }
      tbody.append(tr);
    }
    this.table.replaceChildren(colgroup, thead, tbody);
    this.paintSelection();
    this.updateBar();
    if (!this.editing) this.placeEditor();
  }

  fillCell(td, cell, value, error) {
    const style = cell.style ?? {};
    if (error) {
      td.textContent = /circular/.test(error) ? this.t('circular') : this.t('error');
      td.title = error;
      td.classList.add('sheet-error');
    } else {
      const shown = value === undefined ? (cell.content?.startsWith('=') ? '' : cell.content ?? '') : cellDisplay(value, style);
      td.textContent = shown;
      if (typeof value === 'number') td.classList.add('sheet-num');
      if (cell.alias) td.title = cell.alias;
    }
    if (cell.alias) td.classList.add('sheet-aliased');
    if (style.bold) td.style.fontWeight = '700';
    if (style.italic) td.style.fontStyle = 'italic';
    if (style.underline) td.style.textDecoration = 'underline';
    if (style.align) td.style.textAlign = style.align;
    if (style.color && !error) td.style.color = style.color;
    if (style.background) td.style.background = style.background;
    if (style.valign) td.style.verticalAlign = style.valign;
    if (style.border) {
      const line = '1px solid var(--text)';
      if (style.border.includes('t')) td.style.borderTop = line;
      if (style.border.includes('b')) td.style.borderBottom = line;
      if (style.border.includes('l')) td.style.borderLeft = line;
      if (style.border.includes('r')) td.style.borderRight = line;
    }
  }

  // ───────────────────────── selection

  selectionRect() {
    return {
      c0: Math.min(this.anchor.col, this.cursor.col), c1: Math.max(this.anchor.col, this.cursor.col),
      r0: Math.min(this.anchor.row, this.cursor.row), r1: Math.max(this.anchor.row, this.cursor.row),
    };
  }

  selectedCells() {
    const { c0, c1, r0, r1 } = this.selectionRect();
    const out = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push(cellName(c, r));
    return out;
  }

  current() { return cellName(this.cursor.col, this.cursor.row); }

  selectAll() {
    this.anchor = { col: this.cols - 1, row: this.rows };
    this.setCursor({ col: 0, row: 1 }, true);
  }

  setCursor(pos, extend) {
    const col = Math.max(0, pos.col); const row = Math.max(1, pos.row);
    this.cursor = { col, row };
    if (!extend) this.anchor = { col, row };
    if ((col >= this.cols - 2 && this.anchor.col < this.cols - 1) || (row >= this.rows - 5 && this.anchor.row < this.rows)) { this.render(); }
    this.paintSelection();
    this.updateBar();
    this.placeEditor();
    this.scrollIntoView();
    this.publishFocus();
  }

  publishFocus() { setSheetFocus(this.name, this.current(), this.selectedCells()); }

  paintSelection() {
    for (const td of this.table.querySelectorAll('.sheet-selected, .sheet-current')) td.classList.remove('sheet-selected', 'sheet-current');
    for (const th of this.table.querySelectorAll('.sheet-head-on')) th.classList.remove('sheet-head-on');
    const { c0, c1, r0, r1 } = this.selectionRect();
    const body = this.table.tBodies[0];
    if (!body) return;
    for (let r = r0; r <= Math.min(r1, this.rows); r++) {
      const tr = body.rows[r - 1];
      if (!tr) continue;
      tr.cells[0]?.classList.add('sheet-head-on');
      for (let c = c0; c <= Math.min(c1, this.cols - 1); c++) tr.cells[c + 1]?.classList.add('sheet-selected');
    }
    const head = this.table.tHead?.rows[0];
    for (let c = c0; c <= Math.min(c1, this.cols - 1); c++) head?.cells[c + 1]?.classList.add('sheet-head-on');
    this.tdOf(this.cursor)?.classList.add('sheet-current');
  }

  tdOf({ col, row }) { return this.table.tBodies[0]?.rows[row - 1]?.cells[col + 1] ?? null; }

  cellAt(target) {
    const td = target?.closest?.('td.sheet-cell');
    return td ? splitCell(td.dataset.cell) : null;
  }

  scrollIntoView() {
    const td = this.tdOf(this.cursor);
    if (!td) return;
    const head = this.table.tHead?.offsetHeight ?? 0;
    const rowHead = this.table.tBodies[0]?.rows[0]?.cells[0]?.offsetWidth ?? 0;
    const s = this.scroll;
    const z = this.zoom || 1;
    const left = td.offsetLeft * z; const top = td.offsetTop * z;
    if (left - rowHead < s.scrollLeft) s.scrollLeft = left - rowHead;
    else if (left + td.offsetWidth * z > s.scrollLeft + s.clientWidth) s.scrollLeft = left + td.offsetWidth * z - s.clientWidth;
    if (top - head < s.scrollTop) s.scrollTop = top - head;
    else if (top + td.offsetHeight * z > s.scrollTop + s.clientHeight) s.scrollTop = top + td.offsetHeight * z - s.clientHeight;
  }

  // ───────────────────────── mouse

  onMouseDown(e) {
    if (e.button !== 0) return;
    const colResize = e.target.closest?.('.sheet-col-resize');
    const rowResize = e.target.closest?.('.sheet-row-resize');
    if (colResize || rowResize) { e.preventDefault(); this.startResize(e, colResize, rowResize); return; }
    if (this.editing) this.commitEdit();
    const colHead = e.target.closest?.('th.sheet-colhead');
    const rowHead = e.target.closest?.('th.sheet-rowhead');
    if (colHead) {
      e.preventDefault();
      // A whole column: the cursor stays at the top (the anchor at the bottom), so nothing scrolls away.
      const c = Number(colHead.dataset.col);
      if (!e.shiftKey) this.anchor = { col: c, row: this.rows };
      this.setCursor({ col: c, row: 1 }, true);
      this.focusGrid();
      return;
    }
    if (rowHead) {
      e.preventDefault();
      const r = Number(rowHead.dataset.row);
      if (!e.shiftKey) this.anchor = { col: this.cols - 1, row: r };
      this.setCursor({ col: 0, row: r }, true);
      this.focusGrid();
      return;
    }
    if (e.target.closest?.('th.sheet-corner')) {
      e.preventDefault();
      this.selectAll();
      this.focusGrid();
      return;
    }
    const c = this.cellAt(e.target);
    if (!c) return;
    e.preventDefault();
    this.setCursor(c, e.shiftKey);
    this.dragging = true;
    this.focusGrid();
  }

  onMouseMove(e) {
    if (this.resizing) { this.moveResize(e); return; }
    if (!this.dragging || !(e.buttons & 1)) { this.dragging = false; return; }
    const target = document.elementFromPoint(e.clientX, e.clientY);
    const c = this.cellAt(target);
    if (c && (c.col !== this.cursor.col || c.row !== this.cursor.row)) this.setCursor(c, true);
  }

  startResize(e, colHandle, rowHandle) {
    if (colHandle) {
      const c = Number(colHandle.dataset.col);
      const col = this.table.querySelector('colgroup')?.children[c + 1];
      this.resizing = { kind: 'col', index: c, start: e.clientX, size: col?.getBoundingClientRect().width || parseFloat(col?.style.width) || DEFAULT_WIDTH, el: col };
    } else {
      const r = Number(rowHandle.dataset.row);
      const tr = this.table.tBodies[0]?.rows[r - 1];
      this.resizing = { kind: 'row', index: r, start: e.clientY, size: tr?.offsetHeight || DEFAULT_HEIGHT, el: tr };
    }
    const up = () => {
      window.removeEventListener('mouseup', up);
      const z = this.resizing; this.resizing = null;
      if (!z || z.value == null) return;
      this.edit(this.t(z.kind === 'col' ? 'resizeColumn' : 'resizeRow'), (doc) => {
        if (z.kind === 'col') setColumnWidth(doc, this.name, z.index, z.value); else setRowHeight(doc, this.name, z.index, z.value);
      }, false);
    };
    window.addEventListener('mouseup', up);
  }

  moveResize(e) {
    const z = this.resizing;
    if (z.kind === 'col') { z.value = Math.max(16, z.size + e.clientX - z.start); if (z.el) z.el.style.width = `${z.value}px`; }
    else { z.value = Math.max(12, z.size + e.clientY - z.start); if (z.el) z.el.style.height = `${z.value}px`; }
  }

  // ───────────────────────── editing

  focusGrid() {
    if (!this.root.isConnected) return;
    this.editor.focus({ preventScroll: true });
  }

  /** The editor sits over the current cell: invisible while navigating (it takes the keys and the clipboard). */
  placeEditor() {
    const td = this.tdOf(this.cursor);
    if (!td) return;
    const left = td.offsetLeft + this.table.offsetLeft; const top = td.offsetTop + this.table.offsetTop;
    Object.assign(this.editor.style, { left: `${left}px`, top: `${top}px`, width: `${Math.max(td.offsetWidth, 40)}px`, height: `${td.offsetHeight}px` });
    if (!this.editing) { this.editor.classList.remove('sheet-editing'); this.editor.value = ''; }
  }

  contentOf(cell) { return this.obj()?.props.Cells?.[cell]?.content ?? ''; }

  startEdit({ full = false, initial = null, keep = false, source = 'cell' } = {}) {
    if (!this.obj()) return;
    const cell = this.current();
    this.editing = { cell, full, source };
    this.placeEditor();
    if (!keep) this.editor.value = initial ?? this.contentOf(cell);
    this.editor.classList.add('sheet-editing');
    const td = this.tdOf(this.cursor);
    if (td) { const cs = getComputedStyle(td); this.editor.style.textAlign = cs.textAlign; this.editor.style.fontWeight = cs.fontWeight; this.editor.style.fontStyle = cs.fontStyle; }
    this.formula.value = this.editor.value;
    if (source === 'cell') {
      this.editor.focus({ preventScroll: true });
      const end = this.editor.value.length;
      try { this.editor.setSelectionRange(end, end); } catch { /* not a text field */ }
    }
  }

  onEditorInput() {
    if (!this.editing) {
      // Typing over the current cell starts a quick edit with what was typed.
      this.startEdit({ full: false, keep: true });
    }
    this.formula.value = this.editor.value;
  }

  cancelEdit() {
    this.editing = null;
    this.editor.classList.remove('sheet-editing');
    this.editor.value = '';
    this.updateBar();
    this.placeEditor();
    this.focusGrid();
  }

  commitEdit() {
    const ed = this.editing;
    if (!ed) return;
    const text = ed.source === 'bar' ? this.formula.value : this.editor.value;
    this.editing = null;
    this.editor.classList.remove('sheet-editing');
    this.editor.value = '';
    if (text !== this.contentOf(ed.cell)) this.edit(this.t('editCell'), (doc) => setCell(doc, this.name, ed.cell, text));
    this.updateBar();
  }

  /** One undo step, then a recompute (errors become a notice). */
  async edit(label, fn, recompute = true) {
    try {
      this.app.transact(label, () => fn(this.doc()));
      if (recompute) await this.app.recompute();
    } catch (error) {
      this.app.notify?.('error', error?.message ?? String(error));
    }
    this.render();
  }

  commitAlias() {
    const cell = this.current();
    const alias = this.aliasBox.value.trim();
    if (alias === (this.obj()?.props.Cells?.[cell]?.alias ?? '')) return;
    this.edit(this.t('setAlias'), (doc) => setAlias(doc, this.name, cell, alias));
  }

  updateBar() {
    const cell = this.current();
    const c = this.obj()?.props.Cells?.[cell];
    this.address.value = cell;
    if (document.activeElement !== this.aliasBox) this.aliasBox.value = c?.alias ?? '';
    if (!this.editing) this.formula.value = c?.content ?? '';
  }

  // ───────────────────────── keys

  move(dc, dr, extend = false) {
    this.setCursor({ col: Math.max(0, this.cursor.col + dc), row: Math.max(1, this.cursor.row + dr) }, extend);
  }

  onKey(e) {
    if (e.isComposing || e.keyCode === 229) return;
    const k = e.key;
    if (this.editing) {
      if (k === 'Escape') { e.preventDefault(); this.cancelEdit(); return; }
      if (k === 'Enter' && !e.altKey) { e.preventDefault(); this.commitEdit(); this.move(0, e.shiftKey ? -1 : 1); return; }
      if (k === 'Tab') { e.preventDefault(); this.commitEdit(); this.move(e.shiftKey ? -1 : 1, 0); return; }
      if (!this.editing.full && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) {
        e.preventDefault(); this.commitEdit();
        this.move(k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0, k === 'ArrowUp' ? -1 : k === 'ArrowDown' ? 1 : 0);
      }
      return;
    }
    const ctrl = e.ctrlKey || e.metaKey;
    const step = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[k];
    if (step) {
      e.preventDefault();
      if (ctrl) { const far = step[0] ? (step[0] < 0 ? -this.cursor.col : this.cols - 1 - this.cursor.col) : (step[1] < 0 ? 1 - this.cursor.row : this.rows - this.cursor.row); this.move(step[0] ? far : 0, step[1] ? far : 0, e.shiftKey); }
      else this.move(step[0], step[1], e.shiftKey);
      return;
    }
    if (k === 'Enter') { e.preventDefault(); this.move(0, e.shiftKey ? -1 : 1); return; }
    if (k === 'Tab') { e.preventDefault(); this.move(e.shiftKey ? -1 : 1, 0); return; }
    if (k === 'F2') { e.preventDefault(); this.startEdit({ full: true }); return; }
    if (k === 'Home') { e.preventDefault(); this.setCursor({ col: 0, row: ctrl ? 1 : this.cursor.row }, e.shiftKey); return; }
    if (k === 'PageDown' || k === 'PageUp') { e.preventDefault(); const n = Math.max(1, Math.floor(this.scroll.clientHeight / DEFAULT_HEIGHT) - 1); this.move(0, k === 'PageDown' ? n : -n, e.shiftKey); return; }
    if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); this.clearSelection(); return; }
    if (k === 'Escape') { e.preventDefault(); this.anchor = { ...this.cursor }; this.paintSelection(); this.publishFocus(); return; }
    if (ctrl && (k === 'a' || k === 'A')) { e.preventDefault(); this.selectAll(); return; }
    // Printable keys reach the editor's input event (quick edit); copy, cut and paste reach the clipboard events.
  }

  onBarKey(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') { e.preventDefault(); this.commitEdit(); this.move(0, 1); this.focusGrid(); }
    else if (e.key === 'Tab') { e.preventDefault(); this.commitEdit(); this.move(e.shiftKey ? -1 : 1, 0); this.focusGrid(); }
    else if (e.key === 'Escape') { e.preventDefault(); this.cancelEdit(); }
  }

  clearSelection() {
    const cells = this.obj()?.props.Cells ?? {};
    const map = {};
    for (const c of this.selectedCells()) if ((cells[c]?.content ?? '') !== '') map[c] = '';
    if (Object.keys(map).length) this.edit(this.t('clear'), (doc) => setCells(doc, this.name, map));
  }

  // ───────────────────────── clipboard (tab-separated cell contents)

  onCopy(e, cut) {
    if (this.editing) return; // text inside the editor
    e.preventDefault();
    e.clipboardData?.setData('text/plain', this.selectionText());
    if (cut) this.clearSelection();
  }

  /** The selection's contents, tab-separated (the clipboard form). */
  selectionText() {
    const { c0, c1, r0, r1 } = this.selectionRect();
    const cells = this.obj()?.props.Cells ?? {};
    const rows = [];
    for (let r = r0; r <= Math.min(r1, this.rows); r++) {
      const line = [];
      for (let c = c0; c <= Math.min(c1, this.cols - 1); c++) line.push(cells[cellName(c, r)]?.content ?? '');
      rows.push(line);
    }
    // Trailing empty rows and columns of a whole-row / whole-column selection are left out.
    while (rows.length > 1 && rows[rows.length - 1].every((v) => v === '')) rows.pop();
    const width = Math.max(1, ...rows.map((r) => { let n = r.length; while (n > 1 && r[n - 1] === '') n--; return n; }));
    return toDelimited(rows.map((r) => r.slice(0, width)), '\t');
  }

  onPaste(e) {
    if (this.editing) return;
    const text = e.clipboardData?.getData('text/plain');
    if (text == null) return;
    e.preventDefault();
    this.pasteText(text);
  }

  /** Pastes tab-separated text at the selection (one value fills the whole selection). */
  pasteText(text) {
    if (text == null || text === '') return;
    const rows = parseDelimited(text.replace(/\r?\n$/, ''), '\t');
    if (!rows.length) return;
    const { c0, c1, r0, r1 } = this.selectionRect();
    const map = {};
    if (rows.length === 1 && rows[0].length === 1) {
      // One value fills the whole selection.
      for (let r = r0; r <= Math.min(r1, this.rows); r++) for (let c = c0; c <= Math.min(c1, this.cols - 1); c++) map[cellName(c, r)] = rows[0][0];
    } else rows.forEach((row, i) => row.forEach((v, j) => { map[cellName(c0 + j, r0 + i)] = v; }));
    this.anchor = { col: c0, row: r0 };
    this.cursor = { col: c0 + Math.max(...rows.map((r) => r.length)) - 1, row: r0 + rows.length - 1 };
    if (rows.length === 1 && rows[0].length === 1) this.cursor = { col: Math.max(c0, c1), row: Math.max(r0, r1) };
    this.edit(this.t('paste'), (doc) => setCells(doc, this.name, map));
  }

  /** The context menu: a right click outside the selection selects that cell first. */
  contextEntries(target, ctx) {
    const pos = this.cellAt(target);
    if (pos) {
      const { c0, c1, r0, r1 } = this.selectionRect();
      if (pos.col < c0 || pos.col > c1 || pos.row < r0 || pos.row > r1) this.setCursor(pos, false);
    }
    return [
      { x: 'text.cut', run: async () => { await ctx.copyText(this.selectionText()); this.clearSelection(); } },
      { x: 'text.copy', run: () => ctx.copyText(this.selectionText()) },
      { x: 'text.paste', run: async () => this.pasteText(await ctx.readText()) },
      { x: 'sheet.clearCells', run: () => this.clearSelection() },
      '-', 'sheet.insertRows', 'sheet.removeRows', 'sheet.insertColumns', 'sheet.removeColumns',
      '-', 'sheet.mergeCells', 'sheet.splitCells', 'sheet.fillDown', 'sheet.fillRight',
      '-', { sub: { ko: '서식', en: 'Format', icon: 'sheetBold', items: ['sheet.bold', 'sheet.italic', 'sheet.underline', '-', 'sheet.alignLeft', 'sheet.alignCenter', 'sheet.alignRight', '-', 'sheet.alignTop', 'sheet.alignMiddle', 'sheet.alignBottom', '-', 'sheet.textColor', 'sheet.backgroundColor', 'sheet.borders'] } },
      'sheet.setAlias', 'sheet.units', 'sheet.bindProperty',
      '-', { x: 'text.selectAll', run: () => this.selectAll() }, 'sheet.exportCsv', 'sheet.exportXlsx',
    ];
  }
}

const colLetters = (index) => { let s = ''; let n = index + 1; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
