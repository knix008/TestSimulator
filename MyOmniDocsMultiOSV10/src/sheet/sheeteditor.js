// The spreadsheet editor: one open workbook. The cells are drawn on a canvas (only what is in
// view), a native scroll box gives the scroll bars, a textarea over the active cell takes the
// typing (also Korean composition), and the formula bar above mirrors it. The workbook itself
// lives in the Rust core (crates/sheetcore): every change is an `ops` list sent to `sheet.apply`,
// whose reply (the changed cells, or whole sheets when the structure changed) is merged here.
import { wheelZoom } from '../uizoom.js';
import { colName, cellName, rangeName, parseRange, norm, inRange, cellKey, formulaRefs, refsR1C1, toR1C1, fromR1C1, canInsertRef, functionAt, MAX_ROWS, MAX_COLS } from './refs.js';
import { RichEdit } from './richedit.js';
import { readyKey, groupedOps, pressTab, onEdge, startMove, fill, offerPaste, withdraw, formulaMatches, tableColumns, completeEntry, matchRow, promptAt, selectRange, insertCopied } from './editing.js';
import { chartSvg } from '../office/chart.js';
import { isChartSheet, chartPlace, chartSheetKey } from './chartsheet.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { paintCellImage } from './cellimage.js';
import { lookOf, paintFill, paintBar, paintBorders, paintCellText } from './celltext.js';
import { drawSparkline, groupLimits } from './spark.js';
import { paintChanges, changeTip, recording } from './changes.js';
import { loadImage, imageCanvas } from '../slide/picture.js';
import { miscObjects, miscList, miscSig, miscObjectBody, paintThreadMarks, threadTip, cameraPictures } from './misc.js';
import { ShapeLayer } from './shapelayer.js';
import { isHidden, macroOf, pressed } from './objectmacros.js';
import { PaneCopies } from './panes.js';
import { paintPhonetics } from './calcx.js';
import { diagramIn } from '../diagram/picture.js';
import { htmlBlocks } from '../diagram/exchange.js';
import { turnedOver, upright } from './mirror.js';
import { cellsHtml, looksOf, picturesOnly } from './htmlio.js';
import { paintTableFills, paintTableLines, tableFilterHit, tableTextAt, slicerBody, slicerClick, slicerPlain } from './tables.js';

const HEADER_W = 46;
const HEADER_H = 24;
const REF_COLORS = ['#2563eb', '#dc2626', '#9333ea', '#16a34a', '#ea580c', '#0891b2', '#c026d3', '#ca8a04'];
const ptToPx = 4 / 3;
/** One outline level's width in the band beside the row headers (and its height above the columns). */
const OUTLINE_STEP = 14;

/** The geometry of one sheet at a zoom: column x and row y by prefix sums, grown on demand. */
class Geometry {
  constructor(sheet, zoom) {
    this.sheet = sheet;
    this.zoom = zoom;
    const hiddenRows = new Set([...(sheet.hiddenRows ?? []), ...(sheet.filteredRows ?? [])]);
    const hiddenCols = new Set(sheet.hiddenCols ?? []);
    this.colW = (c) => (hiddenCols.has(c) ? 0 : Math.round((sheet.colWidths?.[c] ?? sheet.defaultColWidth ?? 72) * zoom));
    this.rowH = (r) => (hiddenRows.has(r) ? 0 : Math.round((sheet.rowHeights?.[r] ?? sheet.defaultRowHeight ?? 22) * zoom));
    this.xs = [0];
    this.ys = [0];
    this.rows = 0;
    this.cols = 0;
    this.ensure(Math.max((sheet.rows ?? 0) + 60, 120), Math.max((sheet.cols ?? 0) + 12, 40));
  }

  ensure(rows, cols) {
    rows = Math.min(MAX_ROWS, rows);
    cols = Math.min(MAX_COLS, cols);
    for (let r = this.rows; r < rows; r += 1) this.ys.push(this.ys[r] + this.rowH(r));
    for (let c = this.cols; c < cols; c += 1) this.xs.push(this.xs[c] + this.colW(c));
    this.rows = Math.max(this.rows, rows);
    this.cols = Math.max(this.cols, cols);
  }

  x(c) { this.ensure(this.rows, c + 1); return this.xs[c]; }
  y(r) { this.ensure(r + 1, this.cols); return this.ys[r]; }
  w(c) { return this.x(c + 1) - this.x(c); }
  h(r) { return this.y(r + 1) - this.y(r); }
  get width() { return this.xs[this.cols]; }
  get height() { return this.ys[this.rows]; }

  /** The column at x (sheet pixels). */
  colAt(x) {
    while (x >= this.width && this.cols < MAX_COLS) this.ensure(this.rows, this.cols + 20);
    return Math.max(0, upper(this.xs, x) - 1);
  }

  rowAt(y) {
    while (y >= this.height && this.rows < MAX_ROWS) this.ensure(this.rows + 100, this.cols);
    return Math.max(0, upper(this.ys, y) - 1);
  }
}

function upper(list, value) {
  let lo = 0; let hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid] <= value) lo = mid + 1; else hi = mid; }
  return lo;
}

/** The name being typed before `pos` of a formula: { start, prefix } or null. */
function typedWord(text, pos) {
  if (!text.startsWith('=')) return null;
  const m = /([A-Za-z_\u00c0-\uffff][\w.\u00c0-\uffff]*)$/.exec(text.slice(0, pos));
  if (!m) return null;
  const start = pos - m[1].length;
  // Inside a text, or the rest of a reference or a sheet's name.
  if (/[\w$:!"'\]]/.test(text[start - 1] ?? '') || (text.slice(0, start).split('"').length - 1) % 2) return null;
  return { start, prefix: m[1] };
}

/** A1 → $A$1 → A$1 → $A1 → A1, in each end of a reference. */
function nextAbsolute(text) {
  const local = text.slice(text.lastIndexOf('!') + 1);
  return text.slice(0, text.length - local.length) + local.split(':').map((part) => {
    const m = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(part);
    if (!m) return part.startsWith('$') ? part.slice(1) : `$${part}`;
    const n = { 0: [true, true], 3: [false, true], 1: [true, false], 2: [false, false] }[(m[1] ? 2 : 0) + (m[3] ? 1 : 0)];
    return `${n[0] ? '$' : ''}${m[2]}${n[1] ? '$' : ''}${m[4]}`;
  }).join(':');
}

/** A function's syntax with the argument being typed in bold. */
function argumentMarked(syntax, arg) {
  const m = /^([^(]*\()(.*)(\))$/.exec(syntax);
  if (!m) return escapeHtml(syntax);
  const parts = m[2].split(',');
  const at = Math.min(arg, parts.length - 1);
  return escapeHtml(m[1]) + parts.map((x, i) => (i === at ? `<b>${escapeHtml(x)}</b>` : escapeHtml(x))).join(',') + escapeHtml(m[3]);
}

const isNumberCell = (cell) => cell?.k === 'n' || typeof cell?.v === 'number';
/** Every open view of a workbook (core id → editors): a second window of the same workbook stays in step. */
const VIEWS = new Map();

export class SheetEditor {
  /** Extension points of other modules (auditing, page layout, split panes, pivot tables): painters, pointer
      handlers, double clicks on a cell, and room left free before a cell's text. */
  static hooks = { cells: [], over: [], down: [], wheel: [], hover: [], dbl: [], pad: [] };

  /** Opens a workbook from the core's `Book` (from sheet.new / sheet.open). */
  constructor(host, ctx, book) {
    this.type = 'sheet';
    this.ctx = ctx;
    this.el = document.createElement('div');
    this.el.className = 'sheet-editor office-editor';
    host.append(this.el);
    this.zoom = 1;
    this.mode = 'ready'; // ready | enter (typing replaced the cell) | edit (F2 / double-click / formula bar)
    this.sels = [];
    this.scrolls = [];
    this.clip = null; // the internal clipboard: { sheet, range, cut, text }
    this.dirty = false;
    this.functions = [];
    this.selectedObject = null; // { kind: 'chart'|'image', id }
    this.load(book);
    this.build();
    ctx.core('sheet.functions', { lang: ctx.lang() }).then((list) => { this.functions = list ?? []; this.ctx.refresh?.(this, 'functions'); }).catch(() => {});
  }

  load(book) {
    if (this.id !== undefined) VIEWS.get(this.id)?.delete(this);
    this.id = book.id;
    if (!VIEWS.has(this.id)) VIEWS.set(this.id, new Set());
    VIEWS.get(this.id).add(this);
    this.book = book;
    this.cells = book.sheets.map((sheet) => this.indexCells(sheet.cells));
    this.sheetIndex = Math.min(book.active ?? 0, book.sheets.length - 1);
    this.geos = [];
    this.undoState = { canUndo: book.canUndo, canRedo: book.canRedo, undoLabel: book.undoLabel, redoLabel: book.redoLabel };
  }

  indexCells(list) {
    const map = new Map();
    for (const cell of list ?? []) map.set(cellKey(cell.r, cell.c), cell);
    return map;
  }

  get sheet() { return this.book.sheets[this.sheetIndex]; }
  get geo() {
    const g = this.geos[this.sheetIndex];
    if (g && g.zoom === this.zoom) return g;
    this.geos[this.sheetIndex] = new Geometry(this.sheet, this.zoom);
    return this.geos[this.sheetIndex];
  }
  get sel() {
    if (!this.sels[this.sheetIndex]) this.sels[this.sheetIndex] = { ranges: [{ r1: 0, c1: 0, r2: 0, c2: 0 }], active: { r: 0, c: 0 } };
    return this.sels[this.sheetIndex];
  }
  cell(r, c, sheet = this.sheetIndex) { return this.cells[sheet]?.get(cellKey(r, c)) ?? this.lineCell(r, c, this.book.sheets[sheet]); }
  /** A cell that is not there in a row or column with a look of its own: only that look. */
  lineCell(r, c, sheet) {
    if (!sheet?.rowStyles && !sheet?.colStyles) return null;
    const of = (runs, at) => runs?.find((x) => x[0] <= at && at <= x[1])?.[2];
    const s = of(sheet.rowStyles, r) ?? of(sheet.colStyles, c) ?? 0;
    return s ? ((this.lineCells ??= new Map()).get(s) ?? this.lineCells.set(s, Object.freeze({ s })).get(s)) : null;
  }
  style(cell) { return (cell && this.book.styles[cell.s ?? 0]) || this.book.styles[0] || {}; }
  mergeAt(r, c) { return (this.sheet.merges ?? []).find((m) => inRange(m, r, c)) ?? null; }

  /** The outline bands: their size grows with the deepest level of grouped rows / columns. */
  get band() {
    const sheet = this.sheet;
    if (this.bandCache?.sheet !== sheet) {
      const deepest = (levels) => Math.max(0, ...Object.values(levels ?? {}).map(Number));
      const rows = deepest(sheet.rowLevels); const cols = deepest(sheet.colLevels);
      this.bandCache = { sheet, rows, cols, w: rows ? (rows + 1) * OUTLINE_STEP + 4 : 0, h: cols ? (cols + 1) * OUTLINE_STEP + 4 : 0 };
    }
    return this.bandCache;
  }
  /** The sheet is one chart and has no cells (chartsheet.js). */
  get chartSheet() { return isChartSheet(this.sheet); }
  get headings() { return !this.chartSheet && this.sheet.view?.headings !== false; }
  /** The sheet runs from right to left: its first column is at the right (mirror.js). */
  get rtl() { return Boolean(this.sheet.view?.rtl) && !this.chartSheet; }
  /** How far the cells are scrolled along the columns, from the side the sheet begins at. */
  get scrollX() { return Math.abs(this.scroller.scrollLeft); }
  set scrollX(v) { this.scroller.scrollLeft = this.rtl ? -v : v; }
  /** Where a box that is `w` wide and begins at x stands, from the left of the view. */
  fromLeft(x, w = 0) { return this.rtl ? this.viewW - x - w : x; }
  get hw() { return (this.headings ? HEADER_W : 0) + this.band.w; }
  get hh() { return (this.headings ? HEADER_H : 0) + this.band.h; }
  /** Whether references are shown and typed as R1C1. */
  get r1c1() { return Boolean(this.book.sheets[0]?.bookMisc?.r1c1); }
  /** The references in a formula as it is typed here. */
  refs(text) { const { r, c } = this.editing ?? this.sel.active; return this.r1c1 ? refsR1C1(text, r, c) : formulaRefs(text); }
  refBefore(text, pos) { return this.refs(text).find((ref) => ref.end === pos) ?? null; }
  /** Whether a cell may not be changed (a protected sheet and a locked cell, or a data table result). */
  lockedAt(r, c) {
    const cell = this.cell(r, c);
    if (cell?.table) return 'dataTable';
    if (!this.sheet.protection) return null;
    if (this.style(cell).locked === false) return null;
    const open = (this.sheet.view?.openRanges ?? []).filter((x) => x.ranges.some((q) => inRange(q, r, c)));
    return !open.length ? 'cell' : open.some((x) => x.open || !(x.password?.hash || x.password?.hashValue)) ? null : 'range';
  }

  // ───────────────────────── the DOM

  build() {
    this.el.innerHTML = `
      <div class="sheet-formula" role="group">
        <input class="sheet-namebox" spellcheck="false" title="${escapeHtml(t('sheet.nameBox'))}" aria-label="${escapeHtml(t('sheet.nameBox'))}" />
        <button class="tool-button sheet-fx-cancel" data-sheet-act="cancel" title="${escapeHtml(t('action.cancel'))}" aria-label="${escapeHtml(t('action.cancel'))}">${icon('close')}</button>
        <button class="tool-button sheet-fx-ok" data-sheet-act="commit" title="${escapeHtml(t('sheet.enter'))}" aria-label="${escapeHtml(t('sheet.enter'))}">${icon('check')}</button>
        <button class="tool-button sheet-fx" data-sheet-act="function" title="${escapeHtml(t('sheet.insertFunction'))}" aria-label="${escapeHtml(t('sheet.insertFunction'))}">${icon('shFunction')}</button>
        <textarea class="sheet-formula-input" rows="1" spellcheck="false" aria-label="${escapeHtml(t('sheet.formulaBar'))}"></textarea>
      </div>
      <div class="sheet-body">
        <canvas class="sheet-canvas"></canvas>
        <div class="sheet-objects"><div class="sheet-objects-inner"></div></div>
        <div class="sheet-scroll" tabindex="-1"><div class="sheet-spacer"></div></div>
        <textarea class="sheet-cell-input" spellcheck="false" autocomplete="off" aria-label="${escapeHtml(t('sheet.cell'))}"></textarea>
        <div class="sheet-complete" hidden></div>
        <div class="sheet-tip" hidden></div>
      </div>
      <div class="sheet-tabs">
        <div class="sheet-tab-nav">
          <button class="tool-button" data-sheet-act="tabFirst" title="${escapeHtml(t('sheet.firstSheet'))}" aria-label="${escapeHtml(t('sheet.firstSheet'))}">${icon('pagePrev')}</button>
          <button class="tool-button" data-sheet-act="tabLast" title="${escapeHtml(t('sheet.lastSheet'))}" aria-label="${escapeHtml(t('sheet.lastSheet'))}">${icon('pageNext')}</button>
        </div>
        <div class="sheet-tab-strip" role="tablist"></div>
        <button class="tool-button sheet-tab-add" data-sheet-act="addSheet" title="${escapeHtml(t('sheet.addSheet'))}" aria-label="${escapeHtml(t('sheet.addSheet'))}">${icon('plus')}</button>
      </div>`;
    this.canvas = this.el.querySelector('.sheet-canvas');
    this.scroller = this.el.querySelector('.sheet-scroll');
    this.spacer = this.el.querySelector('.sheet-spacer');
    this.input = this.el.querySelector('.sheet-cell-input');
    this.bar = this.el.querySelector('.sheet-formula-input');
    this.nameBox = this.el.querySelector('.sheet-namebox');
    this.objects = this.el.querySelector('.sheet-objects-inner');
    this.complete = this.el.querySelector('.sheet-complete');
    this.tip = this.el.querySelector('.sheet-tip');
    this.body = this.el.querySelector('.sheet-body');
    this.rich = new RichEdit(this);
    this.wire();
    // Shapes and pictures: their own layer over the cells.
    this.shapes = new ShapeLayer(this, this.ctx.shapeHooks?.(this));
    this.renderTabs();
    this.refreshSize();
    this.syncBar();
  }

  wire() {
    this.scroller.addEventListener('scroll', () => {
      this.scrolls[this.sheetIndex] = { left: this.scrollX, top: this.scroller.scrollTop };
      this.growIfNeeded();
      this.draw();
      this.placeInput();
      this.placeObjects();
    }, { passive: true });
    this.scroller.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    // The wheel over a chart or a shape scrolls the cells under it.
    this.objects.parentElement.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); this.setZoom(wheelZoom(this.zoom, e.deltaY < 0 ? 1 : -1)); return; }
      const k = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? this.viewH : 1;
      this.scroller.scrollBy((e.shiftKey ? e.deltaY : e.deltaX) * k, e.shiftKey ? 0 : e.deltaY * k);
    }, { passive: false });
    this.scroller.addEventListener('pointermove', (e) => this.onHover(e));
    this.scroller.addEventListener('dblclick', (e) => this.onDoubleClick(e));
    this.scroller.addEventListener('contextmenu', (e) => this.onContextMenu(e));
    this.scroller.addEventListener('wheel', (e) => {
      if (SheetEditor.hooks.wheel.some((fn) => fn(this, e))) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      this.setZoom(wheelZoom(this.zoom, e.deltaY < 0 ? 1 : -1));
    }, { passive: false });
    this.input.addEventListener('keydown', (e) => this.onKey(e));
    this.input.addEventListener('input', (e) => this.onInput(e));
    this.input.addEventListener('compositionstart', () => { if (this.mode === 'ready') this.beginEdit('enter', ''); });
    this.input.addEventListener('copy', (e) => this.onCopy(e, false));
    this.input.addEventListener('cut', (e) => this.onCopy(e, true));
    this.input.addEventListener('paste', (e) => this.onPaste(e));
    this.input.addEventListener('blur', () => { this.hideComplete(); });
    this.input.addEventListener('click', () => this.updateEditAids());
    this.input.addEventListener('keyup', (e) => { if (!['Enter', 'Escape', 'Tab'].includes(e.key)) this.updateEditAids(); });
    this.bar.addEventListener('focus', () => { if (this.mode === 'ready') this.beginEdit('edit', this.cellInput(this.sel.active.r, this.sel.active.c), { focusBar: true }); });
    this.bar.addEventListener('input', () => { this.input.value = this.bar.value; this.rich.follow(); this.placeInput(); this.updateEditAids(this.bar); this.draw(); });
    this.bar.addEventListener('keydown', (e) => this.onKey(e, true));
    this.bar.addEventListener('keyup', () => this.updateEditAids(this.bar));
    this.nameBox.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.goTo(this.nameBox.value); }
      if (e.key === 'Escape') { e.preventDefault(); this.syncBar(); this.focus(); }
    });
    this.el.addEventListener('click', (e) => {
      const act = e.target.closest('[data-sheet-act]');
      if (act) { this.action(act.dataset.sheetAct, act); return; }
      const tab = e.target.closest('[data-sheet-tab]');
      if (tab) pressTab(this, Number(tab.dataset.sheetTab), e);
      const item = e.target.closest('[data-complete]');
      if (item) this.acceptCompletion(Number(item.dataset.complete));
    });
    this.el.addEventListener('dblclick', (e) => {
      const tab = e.target.closest('[data-sheet-tab]');
      if (tab) this.ctx.run('sh.renameSheet');
    });
    this.el.addEventListener('contextmenu', (e) => {
      const tab = e.target.closest('[data-sheet-tab]');
      if (!tab) return;
      e.preventDefault();
      const at = Number(tab.dataset.sheetTab);
      this.showSheet(at, { group: this.group?.has(at) ? this.group : null });
      this.ctx.sheetTabMenu(this, e);
    });
    this.resizeObserver = new ResizeObserver(() => requestAnimationFrame(() => this.refreshSize()));
    this.resizeObserver.observe(this.body);
  }

  action(id) {
    if (id === 'cancel') { this.cancelEdit(); return; }
    if (id === 'commit') { this.commitEdit(0, 0); return; }
    if (id === 'function') { this.ctx.run('sh.insertFunction'); return; }
    if (id === 'addSheet') { this.apply('addSheet', [{ op: 'addSheet', at: this.book.sheets.length }]).then(() => this.showSheet(this.book.sheets.length - 1)); return; }
    if (id === 'tabFirst') { this.el.querySelector('.sheet-tab-strip').scrollLeft = 0; this.showSheet(0); return; }
    if (id === 'tabLast') { const strip = this.el.querySelector('.sheet-tab-strip'); strip.scrollLeft = strip.scrollWidth; this.showSheet(this.book.sheets.length - 1); }
  }

  renderTabs() {
    const strip = this.el.querySelector('.sheet-tab-strip');
    strip.innerHTML = this.book.sheets.map((sheet, i) => (sheet.hidden ? '' : `<button class="sheet-tab ${i === this.sheetIndex ? 'active' : ''} ${this.group?.has(i) ? 'grouped' : ''} ${isChartSheet(sheet) ? 'of-chart' : ''}" data-sheet-tab="${i}" role="tab" aria-selected="${i === this.sheetIndex}" title="${escapeHtml(sheet.name)}" ${sheet.color ? `style="--tab-color:${escapeHtml(sheet.color)}"` : ''}>${escapeHtml(sheet.name)}</button>`)).join('');
    strip.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  refreshSize() {
    const rect = this.body.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.viewW = rect.width;
    this.viewH = rect.height;
    const dpr = globalThis.devicePixelRatio || 1;
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.canvas.style.width = `${rect.width}px`;
    this.canvas.style.height = `${rect.height}px`;
    this.dpr = dpr;
    this.updateSpacer();
    this.draw();
    this.placeInput();
    this.placeObjects();
  }

  updateSpacer() {
    const g = this.geo;
    // Right to left: the scroll box counts from the right by itself, its bar moves to the left.
    const way = this.rtl ? 'rtl' : 'ltr';
    if (this.scroller.style.direction !== way) { const x = this.scrollX; this.scroller.style.direction = way; this.el.classList.toggle('sheet-rtl', this.rtl); this.scrollX = x; }
    this.el.classList.toggle('sheet-of-chart', this.chartSheet);
    if (this.chartSheet) {
      const box = chartPlace(this, this.sheet.charts?.[0]);
      this.spacer.style.width = `${box.w + 24}px`; this.spacer.style.height = `${box.h + 24}px`;
      return;
    }
    this.spacer.style.width = `${this.hw + g.width + 200}px`;
    this.spacer.style.height = `${this.hh + g.height + 200}px`;
  }

  /** Near the end of the grid, more rows and columns. */
  growIfNeeded() {
    if (this.chartSheet) return;
    const g = this.geo;
    const { scrollTop } = this.scroller; const scrollLeft = this.scrollX;
    let grew = false;
    if (scrollTop + this.viewH > g.height - 200 && g.rows < MAX_ROWS) { g.ensure(g.rows + 200, g.cols); grew = true; }
    if (scrollLeft + this.viewW > g.width - 200 && g.cols < MAX_COLS) { g.ensure(g.rows, g.cols + 20); grew = true; }
    if (grew) this.updateSpacer();
  }

  // ───────────────────────── coordinates

  frozen() {
    const f = this.sheet.freeze ?? { rows: 0, cols: 0 };
    const g = this.geo;
    return { rows: f.rows || 0, cols: f.cols || 0, w: g.x(f.cols || 0), h: g.y(f.rows || 0) };
  }

  /**
   * The panes along each axis: the first band is `fx` / `fy` view pixels wide / high and shows the sheet from
   * `tx` / `ty`; the main band after it shows the sheet from `mx` / `my`. Frozen panes: the first band is the
   * frozen rows / columns (from 0). A split window: both bands scroll, the first by its own offsets.
   */
  axes() {
    const f = this.frozen();
    const sl = this.scrollX; const st = this.scroller.scrollTop;
    const s = this.split;
    if (s && !f.rows && !f.cols) return { fx: s.x, tx: s.sx ?? 0, mx: sl, fy: s.y, ty: s.sy ?? 0, my: st, split: true, f };
    return { fx: f.w, tx: 0, mx: sl + f.w, fy: f.h, ty: 0, my: st + f.h, split: false, f };
  }

  /** The viewport point of a sheet pixel position (frozen panes do not scroll; a split window: the main pane). */
  toView(x, y, r = null, c = null) {
    const a = this.axes();
    const left = !a.split && c !== null && c < a.f.cols;
    const top = !a.split && r !== null && r < a.f.rows;
    return { x: left ? this.hw + x - a.tx : this.hw + a.fx + x - a.mx, y: top ? this.hh + y - a.ty : this.hh + a.fy + y - a.my };
  }

  /** The cell under a viewport point. */
  hit(vx, vy) {
    const a = this.axes();
    const g = this.geo;
    const x = vx - this.hw;
    const y = vy - this.hh;
    const sx = x < a.fx ? x + a.tx : x - a.fx + a.mx;
    const sy = y < a.fy ? y + a.ty : y - a.fy + a.my;
    return { r: g.rowAt(Math.max(0, sy)), c: g.colAt(Math.max(0, sx)), header: vx < this.hw ? (vy < this.hh ? 'corner' : 'row') : vy < this.hh ? 'col' : null };
  }

  /** A cell's box in viewport pixels (merged cells: the whole merge). */
  cellRect(r, c) {
    const g = this.geo;
    const m = this.mergeAt(r, c);
    const r1 = m ? m.r1 : r; const c1 = m ? m.c1 : c; const r2 = m ? m.r2 : r; const c2 = m ? m.c2 : c;
    const p = this.toView(g.x(c1), g.y(r1), r1, c1);
    return { x: p.x, y: p.y, w: g.x(c2 + 1) - g.x(c1), h: g.y(r2 + 1) - g.y(r1) };
  }

  // ───────────────────────── drawing

  draw() {
    if (!this.viewW || this.el.hidden) return;
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.paint());
  }

  paint() {
    const ctx = this.canvas.getContext('2d');
    const css = getComputedStyle(this.el);
    const colors = {
      zeros: this.sheet.view?.zeros !== false,
      paper: css.getPropertyValue('--sheet-paper').trim() || '#ffffff',
      grid: css.getPropertyValue('--sheet-grid').trim() || '#e1e4e8',
      header: css.getPropertyValue('--sheet-header').trim() || '#f3f4f6',
      headerText: css.getPropertyValue('--sheet-header-text').trim() || '#555',
      headerSel: css.getPropertyValue('--sheet-header-sel').trim() || '#d7e3fb',
      accent: css.getPropertyValue('--accent').trim() || '#2563eb',
      text: '#1f1f1f',
    };
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = colors.paper;
    ctx.fillRect(0, 0, this.viewW, this.viewH);
    if (this.chartSheet) { ctx.fillStyle = colors.header; ctx.fillRect(0, 0, this.viewW, this.viewH); return; }
    this.paintBackground(ctx);
    if (this.rtl) turnedOver(ctx, this.viewW, () => this.paintSheet(ctx, colors)); else this.paintSheet(ctx, colors);
  }

  paintSheet(ctx, colors) {
    const f = this.frozen();
    const g = this.geo;
    const a = this.axes();
    // Four panes: (first rows × first cols), (first rows × main), (main × first cols), (main × main).
    const mainX = this.hw + a.fx; const mainY = this.hh + a.fy;
    const panes = [
      { x: mainX, y: mainY, w: this.viewW - mainX, h: this.viewH - mainY, ox: a.mx, oy: a.my },
      { x: mainX, y: this.hh, w: this.viewW - mainX, h: a.fy, ox: a.mx, oy: a.ty, rmax: a.split ? undefined : f.rows },
      { x: this.hw, y: mainY, w: a.fx, h: this.viewH - mainY, ox: a.tx, oy: a.my, cmax: a.split ? undefined : f.cols },
      { x: this.hw, y: this.hh, w: a.fx, h: a.fy, ox: a.tx, oy: a.ty, rmax: a.split ? undefined : f.rows, cmax: a.split ? undefined : f.cols },
    ];
    this.panes = panes;
    for (const pane of panes) {
      const { w, h } = pane;
      if (w <= 0 || h <= 0) continue;
      const first = { r: g.rowAt(pane.oy), c: g.colAt(pane.ox) };
      const last = { r: pane.rmax !== undefined ? pane.rmax - 1 : g.rowAt(pane.oy + h), c: pane.cmax !== undefined ? pane.cmax - 1 : g.colAt(pane.ox + w) };
      if (last.r < first.r || last.c < first.c) continue;
      ctx.save();
      ctx.beginPath();
      ctx.rect(pane.x, pane.y, w, h);
      ctx.clip();
      this.paintCells(ctx, colors, first, last, (x, y) => ({ x: pane.x + x - pane.ox, y: pane.y + y - pane.oy }));
      ctx.restore();
    }
    this.paintSelection(ctx, colors);
    this.paintHeaders(ctx, colors);
    for (const fn of SheetEditor.hooks.over) fn(this, ctx, colors);
    if (f.rows || f.cols) {
      ctx.strokeStyle = '#9aa3af';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (f.rows) { ctx.moveTo(0, this.hh + f.h + 0.5); ctx.lineTo(this.viewW, this.hh + f.h + 0.5); }
      if (f.cols) { ctx.moveTo(this.hw + f.w + 0.5, 0); ctx.lineTo(this.hw + f.w + 0.5, this.viewH); }
      ctx.stroke();
    }
  }

  /** The sheet's background picture, tiled under the cells (it is not printed). */
  paintBackground(ctx) {
    const src = this.sheet.view?.background;
    if (!src) { this.backdrop = null; return; }
    if (this.backdrop?.src !== src) {
      const img = new Image();
      this.backdrop = { src, img };
      img.onload = () => this.draw();
      img.src = src;
    }
    const { img } = this.backdrop;
    if (!img.complete || !img.naturalWidth) return;
    const z = this.zoom;
    const pattern = ctx.createPattern(img, 'repeat');
    const a = this.axes();
    pattern.setTransform(new DOMMatrix([z, 0, 0, z, this.fromLeft(this.hw + a.fx - a.mx), this.hh + a.fy - a.my]));
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, this.viewW, this.viewH);
  }

  paintCells(ctx, colors, first, last, at) {
    const g = this.geo;
    const sheet = this.sheet;
    const showGrid = sheet.gridlines !== false;
    // Fills (and conditional fills, data bars).
    const merges = (sheet.merges ?? []).filter((m) => m.r2 >= first.r && m.r1 <= last.r && m.c2 >= first.c && m.c1 <= last.c);
    const covered = (r, c) => merges.some((m) => inRange(m, r, c) && !(m.r1 === r && m.c1 === c));
    paintTableFills(this, ctx, first, last, at);
    for (let r = first.r; r <= last.r; r += 1) {
      const rh = g.h(r);
      if (!rh) continue;
      for (let c = first.c; c <= last.c; c += 1) {
        const cell = this.cell(r, c);
        if (!cell) continue;
        const look = lookOf(this.book, cell, this.style(cell));
        const fill = cell.cfFill ?? look.fill;
        if (!fill && !look.gradient && !look.pattern && !cell.bar) continue;
        if (covered(r, c)) continue;
        const m = merges.find((mm) => mm.r1 === r && mm.c1 === c);
        const p = at(g.x(c), g.y(r));
        const w = m ? g.x(m.c2 + 1) - g.x(c) : g.w(c);
        const h = m ? g.y(m.r2 + 1) - g.y(r) : rh;
        paintFill(ctx, look, p.x, p.y, w, h, fill);
        if (cell.bar) paintBar(ctx, cell.bar, p.x, p.y, w, h);
      }
    }
    // Grid lines.
    if (showGrid) {
      ctx.strokeStyle = colors.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let c = first.c; c <= last.c + 1; c += 1) { const x = Math.round(at(g.x(c), 0).x) - 0.5; const y1 = at(0, g.y(first.r)).y; const y2 = at(0, g.y(last.r + 1)).y; ctx.moveTo(x, y1); ctx.lineTo(x, y2); }
      for (let r = first.r; r <= last.r + 1; r += 1) { const y = Math.round(at(0, g.y(r)).y) - 0.5; const x1 = at(g.x(first.c), 0).x; const x2 = at(g.x(last.c + 1), 0).x; ctx.moveTo(x1, y); ctx.lineTo(x2, y); }
      ctx.stroke();
      // Merged cells hide the lines inside them.
      for (const m of merges) {
        const p = at(g.x(m.c1), g.y(m.r1));
        const cell = this.cell(m.r1, m.c1);
        const mw = g.x(m.c2 + 1) - g.x(m.c1) - 1; const mh = g.y(m.r2 + 1) - g.y(m.r1) - 1;
        const look = cell ? lookOf(this.book, cell, this.style(cell)) : {};
        ctx.fillStyle = colors.paper;
        if (!paintFill(ctx, look, p.x, p.y, mw, mh, cell?.cfFill ?? look.fill)) ctx.fillRect(p.x, p.y, mw, mh);
        if (cell?.bar) paintBar(ctx, cell.bar, p.x, p.y, mw, mh);
      }
    }
    // Text.
    for (let r = first.r; r <= last.r; r += 1) {
      const rh = g.h(r);
      if (!rh) continue;
      // Text that runs in from a cell left of the pane.
      let from = first.c;
      for (let c = first.c; c >= Math.max(0, first.c - 40); c -= 1) if (this.cell(r, c)?.d) { from = c; break; }
      for (let c = from; c <= last.c; c += 1) {
        const cell = this.cell(r, c);
        if (!cell || covered(r, c)) continue;
        if (this.mode !== 'ready' && this.editing && this.editing.r === r && this.editing.c === c) continue;
        const m = merges.find((mm) => mm.r1 === r && mm.c1 === c);
        const w = m ? g.x(m.c2 + 1) - g.x(c) : g.w(c);
        const h = m ? g.y(m.r2 + 1) - g.y(r) : rh;
        if (!w) continue;
        const p = at(g.x(c), g.y(r));
        this.paintText(ctx, cell, p.x, p.y, w, h, r, c, last.c);
        if (cell.note && !this.printing) {
          ctx.fillStyle = '#dc2626';
          ctx.beginPath(); ctx.moveTo(p.x + w - 7, p.y); ctx.lineTo(p.x + w, p.y); ctx.lineTo(p.x + w, p.y + 7); ctx.fill();
        }
      }
    }
    this.paintSparklines(ctx, first, last, at);
    paintPhonetics(this, ctx, first, last, at);
    if (!this.printing) { paintChanges(this, ctx, first, last, at); paintThreadMarks(this, ctx, first, last, at); }
    // Borders.
    for (let r = first.r; r <= last.r; r += 1) {
      for (let c = first.c; c <= last.c; c += 1) {
        const cell = this.cell(r, c);
        const b = cell && lookOf(this.book, cell, this.style(cell)).border;
        if (!b) continue;
        const m = merges.find((mm) => mm.r1 === r && mm.c1 === c);
        const p = at(g.x(c), g.y(r));
        paintBorders(ctx, b, p.x, p.y, m ? g.x(m.c2 + 1) - g.x(c) : g.w(c), m ? g.y(m.r2 + 1) - g.y(r) : g.h(r));
      }
    }
    paintTableLines(this, ctx, colors, first, last, at);
    if (this.printing) return;
    for (const fn of SheetEditor.hooks.cells) fn(this, ctx, first, last, at);
    // The filter's drop-down buttons.
    const filter = sheet.filter;
    if (filter?.range) {
      const r = filter.range.r1;
      if (r >= first.r && r <= last.r) {
        for (let c = Math.max(first.c, filter.range.c1); c <= Math.min(last.c, filter.range.c2); c += 1) {
          const p = at(g.x(c), g.y(r));
          const w = g.w(c); const h = g.h(r);
          const s = Math.min(16, h - 4);
          const active = filter.columns?.[c] || filter.columns?.[String(c)];
          ctx.fillStyle = active ? colors.accent : '#f3f4f6';
          ctx.strokeStyle = '#9aa3af';
          ctx.fillRect(p.x + w - s - 2, p.y + (h - s) / 2, s, s);
          ctx.strokeRect(p.x + w - s - 2 + 0.5, p.y + (h - s) / 2 + 0.5, s - 1, s - 1);
          ctx.fillStyle = active ? '#fff' : '#444';
          ctx.beginPath();
          const cx = p.x + w - s / 2 - 2; const cy = p.y + h / 2;
          ctx.moveTo(cx - 4, cy - 2); ctx.lineTo(cx + 4, cy - 2); ctx.lineTo(cx, cy + 3); ctx.fill();
        }
      }
    }
  }

  /** Sparklines: a small line, column or win/loss chart inside a cell. */
  paintSparklines(ctx, first, last, at) {
    const sheet = this.sheet;
    const g = this.geo;
    (sheet.sparklines ?? []).forEach((group, gi) => {
      const limits = groupLimits(group, sheet.sparkValues?.[gi]);
      group.items.forEach((item, ii) => {
        if (item.r < first.r || item.r > last.r || item.c < first.c || item.c > last.c) return;
        const w = g.w(item.c); const h = g.h(item.r);
        if (w < 6 || h < 6) return;
        const values = sheet.sparkValues?.[gi]?.[ii] ?? [];
        const p = at(g.x(item.c), g.y(item.r));
        upright(ctx, p.x, w, () => drawSparkline(ctx, group, values, p.x + 3, p.y + 3, w - 6, h - 6, limits));
      });
    });
  }

  paintText(ctx, cell, x, y, w, h, r, c) {
    if (cell.img && paintCellImage(ctx, cell.img, x, y, w, h, this.zoom, () => this.draw())) return;
    const formula = this.sheet.showFormulas && typeof cell.i === 'string' && cell.i.startsWith('=') ? this.cellInput(r, c) : null;
    let pad = 0;
    for (const fn of SheetEditor.hooks.pad) pad += fn(this, r, c, h);
    const g = this.geo;
    const free = (cc) => cc >= 0 && cc < MAX_COLS && !this.cell(r, cc)?.d && !this.mergeAt(r, cc);
    const { rtl } = this;
    upright(ctx, x, w, () => paintCellText(ctx, this.book, cell, r, c, x, y, w, h, {
      zoom: this.zoom, sheet: this.sheet, style: this.style(cell), formula, pad, rtl, hideZeros: this.sheet.view?.zeros === false,
      next: (side, need) => { const dir = rtl ? -side : side; let got = 0; for (let cc = c + dir; got < need && free(cc) && Math.abs(cc - c) < 80; cc += dir) got += g.w(cc); return got; },
      across: () => { let got = w; for (let cc = c + 1; free(cc) && this.style(this.cell(r, cc)).hAlign === 'centerAcross'; cc += 1) got += g.w(cc); return got; },
    }));
  }

  /** A block's box in viewport pixels. */
  boxOf(range) {
    const g = this.geo;
    const a = this.toView(g.x(range.c1), g.y(range.r1), range.r1, range.c1);
    const b = this.toView(g.x(range.c2 + 1), g.y(range.r2 + 1), range.r2, range.c2);
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  }

  paintSelection(ctx, colors) {
    const sel = this.sel;
    ctx.save();
    ctx.beginPath();
    const ax = this.axes();
    if (ax.split) ctx.rect(this.hw + ax.fx, this.hh + ax.fy, this.viewW - this.hw - ax.fx, this.viewH - this.hh - ax.fy);
    else ctx.rect(this.hw, this.hh, this.viewW - this.hw, this.viewH - this.hh);
    ctx.clip();
    const boxOf = (range) => this.boxOf(range);
    this.smart?.place();
    // The references of the formula being edited, each in its colour.
    if (this.mode !== 'ready') {
      const text = this.input.value;
      (text.startsWith('=') ? this.refs(text) : []).forEach((ref, i) => {
        if (ref.sheet && ref.sheet !== this.sheet.name) return;
        if (this.editSheet !== undefined && this.editSheet !== this.sheetIndex && !ref.sheet) return;
        const box = boxOf(ref.range);
        const color = REF_COLORS[i % REF_COLORS.length];
        ctx.fillStyle = `${color}18`;
        ctx.fillRect(box.x, box.y, box.w, box.h);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([]);
        ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
      });
    }
    const editingElsewhere = this.mode !== 'ready' && this.editSheet !== undefined && this.editSheet !== this.sheetIndex;
    if (!editingElsewhere) {
      ctx.fillStyle = `${colors.accent}1f`;
      for (const range of sel.ranges) {
        const box = boxOf(range);
        ctx.fillRect(box.x, box.y, box.w, box.h);
      }
      for (const range of sel.ranges) {
        const box = boxOf(range);
        ctx.strokeStyle = colors.accent;
        ctx.lineWidth = sel.ranges.length > 1 ? 1 : 2;
        ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
      }
      // The active cell: white inside, thick border.
      const a = this.cellRect(sel.active.r, sel.active.c);
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 2;
      ctx.strokeRect(a.x + 1, a.y + 1, a.w - 2, a.h - 2);
      // Rings around values their validation would refuse.
      for (const x of this.invalid ?? []) {
        if (x.sheet !== this.sheetIndex) continue;
        const b = boxOf({ r1: x.r, c1: x.c, r2: x.r, c2: x.c });
        ctx.strokeStyle = '#d64545'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2 + 3, b.h / 2 + 2, 0, 0, Math.PI * 2); ctx.stroke();
      }
      this.paintListButton(ctx, a, colors);
      // The fill handle.
      if (this.mode === 'ready' && sel.ranges.length === 1) {
        const box = boxOf(sel.ranges[0]);
        ctx.fillStyle = colors.accent;
        ctx.fillRect(box.x + box.w - 4, box.y + box.h - 4, 7, 7);
        ctx.strokeStyle = colors.paper;
        ctx.lineWidth = 1;
        ctx.strokeRect(box.x + box.w - 4.5, box.y + box.h - 4.5, 8, 8);
      }
    }
    // The fill drag's outline.
    if (this.fillPreview) {
      const box = boxOf(this.fillPreview);
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = '#555';
      ctx.lineWidth = 1;
      ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
      ctx.setLineDash([]);
    }
    // The copied range's moving outline.
    if (this.clip && this.clip.sheet === this.sheetIndex && !this.clip.done) {
      ctx.setLineDash([5, 4]);
      ctx.lineDashOffset = -((performance.now() / 60) % 9);
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 2;
      for (const range of this.clip.ranges ?? [this.clip.range]) { const box = boxOf(range); ctx.strokeRect(box.x + 1, box.y + 1, box.w - 2, box.h - 2); }
      ctx.setLineDash([]);
      clearTimeout(this.antsTimer);
      this.antsTimer = setTimeout(() => this.draw(), 90);
    }
    ctx.restore();
  }

  /** The button beside a cell whose values come from a list. */
  paintListButton(ctx, box, colors) {
    this.listButton = null;
    const { r, c } = this.sel.active;
    const rule = this.mode === 'ready' && (this.sheet.validation ?? []).find((v) => v.type === 'list' && !v.noDropdown && v.range && inRange(v.range, r, c));
    if (!rule) return;
    const s = Math.min(20, Math.max(12, box.h));
    const x = box.x + box.w + 2; const y = box.y + box.h - s;
    ctx.fillStyle = colors.header;
    ctx.fillRect(x, y, s, s);
    ctx.strokeStyle = '#9aa3af';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, s - 1, s - 1);
    ctx.fillStyle = colors.headerText;
    ctx.beginPath(); ctx.moveTo(x + s / 2 - 4, y + s / 2 - 2); ctx.lineTo(x + s / 2 + 4, y + s / 2 - 2); ctx.lineTo(x + s / 2, y + s / 2 + 3); ctx.fill();
    this.listButton = { x, y, s };
  }

  /** The message a validated cell shows while it is selected. */
  showPrompt() {
    const rule = this.mode === 'ready' ? promptAt(this) : null;
    if (!rule) { if (this.prompted) { this.prompted = false; this.tip.hidden = true; this.tip.classList.remove('note'); } return; }
    this.prompted = true;
    const { r, c } = this.sel.active;
    const box = this.cellRect(r, c);
    this.tip.innerHTML = `${rule.promptTitle ? `<b>${escapeHtml(rule.promptTitle)}</b>` : ''}<span>${escapeHtml(rule.prompt ?? '')}</span>`;
    this.tip.classList.add('note');
    this.tip.hidden = false;
    this.tip.style.left = `${this.fromLeft(box.x + 12, this.tip.offsetWidth)}px`;
    this.tip.style.top = `${box.y + box.h + 6}px`;
  }

  paintHeaders(ctx, colors) {
    if (!this.headings) { this.paintOutline(ctx, colors); return; }
    const g = this.geo;
    const f = this.frozen();
    const sel = this.sel;
    const selectedCols = new Set();
    const selectedRows = new Set();
    for (const range of sel.ranges) {
      for (let c = range.c1; c <= Math.min(range.c2, range.c1 + 400); c += 1) selectedCols.add(c);
      for (let r = range.r1; r <= Math.min(range.r2, range.r1 + 2000); r += 1) selectedRows.add(r);
    }
    ctx.fillStyle = colors.header;
    ctx.fillRect(0, 0, this.viewW, this.hh);
    ctx.fillRect(0, 0, this.hw, this.viewH);
    ctx.font = `${Math.max(9, 11 * Math.min(1.3, this.zoom)).toFixed(1)}px "Segoe UI", "Malgun Gothic", sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = colors.grid;
    ctx.lineWidth = 1;
    // Column headers.
    const colsOf = (from, to, sx) => {
      for (let c = from; c <= to; c += 1) {
        const w = g.w(c);
        if (!w) continue;
        const x = this.hw + g.x(c) - sx;
        if (x > this.viewW) break;
        if (x + w < this.hw) continue;
        if (selectedCols.has(c)) { ctx.fillStyle = colors.headerSel; ctx.fillRect(x, this.band.h, w, HEADER_H); }
        ctx.beginPath(); ctx.moveTo(Math.round(x + w) - 0.5, this.band.h); ctx.lineTo(Math.round(x + w) - 0.5, this.hh); ctx.stroke();
        ctx.fillStyle = selectedCols.has(c) ? colors.accent : colors.headerText;
        const name = this.r1c1 ? String(c + 1) : colName(c);
        ctx.fillText(name, x + (w - ctx.measureText(name).width) / 2, this.band.h + HEADER_H / 2 + 1);
      }
    };
    const a = this.axes();
    ctx.save(); ctx.beginPath(); ctx.rect(this.hw + a.fx, 0, this.viewW, this.hh); ctx.clip();
    colsOf(g.colAt(a.mx), g.colAt(a.mx + this.viewW), a.mx - a.fx);
    ctx.restore();
    if (a.fx > 0) { ctx.save(); ctx.beginPath(); ctx.rect(this.hw, 0, a.fx, this.hh); ctx.clip(); colsOf(g.colAt(a.tx), g.colAt(a.tx + a.fx), a.tx); ctx.restore(); }
    // Row headers.
    const rowsOf = (from, to, sy) => {
      for (let r = from; r <= to; r += 1) {
        const h = g.h(r);
        if (!h) continue;
        const y = this.hh + g.y(r) - sy;
        if (y > this.viewH) break;
        if (y + h < this.hh) continue;
        if (selectedRows.has(r)) { ctx.fillStyle = colors.headerSel; ctx.fillRect(this.band.w, y, HEADER_W, h); }
        ctx.beginPath(); ctx.moveTo(this.band.w, Math.round(y + h) - 0.5); ctx.lineTo(this.hw, Math.round(y + h) - 0.5); ctx.stroke();
        ctx.fillStyle = selectedRows.has(r) ? colors.accent : colors.headerText;
        const name = String(r + 1);
        ctx.fillText(name, this.hw - 6 - ctx.measureText(name).width, y + h / 2 + 1);
      }
    };
    ctx.save(); ctx.beginPath(); ctx.rect(0, this.hh + a.fy, this.hw, this.viewH); ctx.clip();
    rowsOf(g.rowAt(a.my), g.rowAt(a.my + this.viewH), a.my - a.fy);
    ctx.restore();
    if (a.fy > 0) { ctx.save(); ctx.beginPath(); ctx.rect(0, this.hh, this.hw, a.fy); ctx.clip(); rowsOf(g.rowAt(a.ty), g.rowAt(a.ty + a.fy), a.ty); ctx.restore(); }
    ctx.textBaseline = 'alphabetic';
    // The corner (select all).
    ctx.fillStyle = colors.header;
    ctx.fillRect(0, 0, this.hw, this.hh);
    ctx.fillStyle = colors.headerText;
    ctx.beginPath(); ctx.moveTo(this.hw - 4, this.band.h + 6); ctx.lineTo(this.hw - 4, this.hh - 4); ctx.lineTo(this.hw - 16, this.hh - 4); ctx.fill();
    ctx.strokeStyle = colors.grid;
    ctx.beginPath(); ctx.moveTo(0, this.hh - 0.5); ctx.lineTo(this.viewW, this.hh - 0.5); ctx.moveTo(this.hw - 0.5, 0); ctx.lineTo(this.hw - 0.5, this.viewH); ctx.stroke();
    this.paintOutline(ctx, colors);
  }

  /** Runs of grouped lines per level: [{ level, a, b }] (a..b have that level or deeper). */
  outlineRuns(rows) {
    const levels = rows ? this.sheet.rowLevels : this.sheet.colLevels;
    const keys = Object.keys(levels ?? {}).map(Number).sort((x, y) => x - y);
    const runs = [];
    const deepest = rows ? this.band.rows : this.band.cols;
    for (let level = 1; level <= deepest; level += 1) {
      let a = null; let prev = null;
      for (const k of keys) {
        if (levels[k] < level) continue;
        if (a !== null && k === prev + 1) { prev = k; continue; }
        if (a !== null) runs.push({ level, a, b: prev });
        a = k; prev = k;
      }
      if (a !== null) runs.push({ level, a, b: prev });
    }
    return runs;
  }

  /** The outline bands: level buttons, a bracket per group and its show / hide button. */
  paintOutline(ctx, colors) {
    const band = this.band;
    this.outlineHits = [];
    if (!band.w && !band.h) return;
    const g = this.geo;
    const f = this.frozen();
    const btn = (x, y, label, hit) => {
      const s = 11;
      ctx.fillStyle = colors.paper;
      ctx.fillRect(x, y, s, s);
      ctx.strokeStyle = colors.headerText;
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, s - 1, s - 1);
      ctx.fillStyle = colors.headerText;
      if (label === '+' || label === '-') {
        ctx.fillRect(x + 3, y + 5, s - 6, 1);
        if (label === '+') ctx.fillRect(x + 5, y + 3, 1, s - 6);
      } else {
        ctx.font = '9px "Segoe UI", sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x + (s - ctx.measureText(label).width) / 2, y + s / 2 + 0.5);
        ctx.textBaseline = 'alphabetic';
      }
      this.outlineHits.push({ x: x - 1, y: y - 1, w: s + 2, h: s + 2, ...hit });
    };
    ctx.fillStyle = colors.header;
    if (band.w) ctx.fillRect(0, 0, band.w, this.viewH);
    if (band.h) ctx.fillRect(0, 0, this.viewW, band.h);
    ctx.strokeStyle = colors.grid;
    ctx.beginPath();
    if (band.w) { ctx.moveTo(band.w - 0.5, 0); ctx.lineTo(band.w - 0.5, this.viewH); }
    if (band.h) { ctx.moveTo(0, band.h - 0.5); ctx.lineTo(this.viewW, band.h - 0.5); }
    ctx.stroke();
    const sheet = this.sheet;
    const step = OUTLINE_STEP;
    // Rows.
    if (band.w) {
      const collapsed = new Set(sheet.collapsedRows ?? []);
      const below = sheet.summaryBelow !== false;
      ctx.save(); ctx.beginPath(); ctx.rect(0, this.hh, band.w, this.viewH); ctx.clip();
      const top = (r) => this.toView(0, g.y(r), r, null).y;
      for (const run of this.outlineRuns(true)) {
        const x = 4 + (run.level - 1) * step + 5;
        const y1 = top(run.a); const y2 = top(run.b + 1);
        const s = below ? run.b + 1 : run.a - 1;
        if (y2 > y1) {
          ctx.strokeStyle = colors.headerText; ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x + 0.5, below ? y1 + 2 : y2 - 2); ctx.lineTo(x + 0.5, below ? y2 : y1); ctx.lineTo(x + 4.5, below ? y1 + 2 : y2 - 2);
          ctx.moveTo(x + 0.5, below ? y1 + 2 : y2 - 2); ctx.lineTo(x + 4.5, below ? y1 + 2 : y2 - 2);
          ctx.stroke();
        }
        if (s >= 0 && g.h(s) > 0) {
          const sy = top(s) + (g.h(s) - 11) / 2;
          if (sy > this.hh - 11 && sy < this.viewH) btn(x - 5, sy, collapsed.has(s) ? '+' : '-', { axis: 'rows', at: s, collapsed: !collapsed.has(s) });
        }
      }
      ctx.restore();
      for (let level = 1; level <= band.rows + 1; level += 1) btn(4 + (level - 1) * step, this.hh - 16, String(level), { axis: 'rows', level });
    }
    // Columns.
    if (band.h) {
      const collapsed = new Set(sheet.collapsedCols ?? []);
      const right = sheet.summaryRight !== false;
      ctx.save(); ctx.beginPath(); ctx.rect(this.hw, 0, this.viewW, band.h); ctx.clip();
      const left = (c) => this.toView(g.x(c), 0, null, c).x;
      for (const run of this.outlineRuns(false)) {
        const y = 4 + (run.level - 1) * step + 5;
        const x1 = left(run.a); const x2 = left(run.b + 1);
        const s = right ? run.b + 1 : run.a - 1;
        if (x2 > x1) {
          ctx.strokeStyle = colors.headerText; ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(right ? x1 + 2 : x2 - 2, y + 4.5); ctx.lineTo(right ? x1 + 2 : x2 - 2, y + 0.5); ctx.lineTo(right ? x2 : x1, y + 0.5);
          ctx.stroke();
        }
        if (s >= 0 && g.w(s) > 0) {
          const sx = left(s) + (g.w(s) - 11) / 2;
          if (sx > this.hw - 11 && sx < this.viewW) btn(sx, y - 5, collapsed.has(s) ? '+' : '-', { axis: 'cols', at: s, collapsed: !collapsed.has(s) });
        }
      }
      ctx.restore();
      for (let level = 1; level <= band.cols + 1; level += 1) btn(this.hw - 16, 4 + (level - 1) * step, String(level), { axis: 'cols', level });
    }
    void f;
  }

  /** A click on an outline button: show or hide a group, or show a level. */
  outlineClick(p) {
    const hit = (this.outlineHits ?? []).find((b) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);
    if (!hit) return false;
    if (hit.level) this.apply('outlineLevel', [{ op: 'outlineLevel', sheet: this.sheetIndex, axis: hit.axis, level: hit.level }]);
    else this.apply(hit.collapsed ? 'hideDetail' : 'showDetail', [{ op: 'outlineCollapse', sheet: this.sheetIndex, axis: hit.axis, at: hit.at, collapsed: hit.collapsed }]);
    return true;
  }

  // ───────────────────────── charts and pictures over the cells

  placeObjects() {
    const host = this.objects;
    const sheet = this.sheet;
    const items = [...(sheet.charts ?? []).map((c) => ({ kind: 'chart', obj: c })), ...(sheet.slicers ?? []).map((s) => ({ kind: 'slicer', obj: s })), ...miscObjects(sheet)].filter((it) => !isHidden(it.obj) || (this.designMode && it.kind === 'control'));
    const ids = new Set(items.map((it) => `${it.kind}:${it.obj.id}`));
    for (const el of [...host.children]) if (!ids.has(el.dataset.obj) && el !== this.shapes?.el) el.remove();
    for (const { kind, obj } of items) {
      const key = `${kind}:${obj.id}`;
      let el = host.querySelector(`[data-obj="${CSS.escape(key)}"]`);
      const fit = this.chartSheet && kind === 'chart' ? chartPlace(this, obj) : null;
      const z = fit?.scale ?? this.zoom;
      const sig = JSON.stringify([obj, z]) + (kind === 'control' || kind === 'camera' ? miscSig(this, kind, obj) : '');
      if (!el) {
        el = document.createElement('div');
        el.className = `sheet-object sheet-${kind}`;
        el.dataset.obj = key;
        el.innerHTML = '<div class="sheet-object-body"></div>' + ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((h) => `<span class="obj-handle" data-handle="${h}"></span>`).join('');
        el.addEventListener('pointerdown', (e) => this.onObjectDown(e, kind, obj.id));
        el.addEventListener('dblclick', () => { if (kind === 'chart') this.ctx.run('sh.editChart'); });
        el.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); this.selectObject({ kind, id: obj.id }); this.ctx.sheetObjectMenu(this, e); });
        host.append(el);
      }
      if (fit) Object.assign(el.style, { left: `${fit.left}px`, top: `${fit.top}px`, width: `${fit.w}px`, height: `${fit.h}px` });
      else this.placeObject(el, obj);
      el.classList.toggle('has-macro', kind === 'chart' && Boolean(macroOf(obj)));
      el.classList.toggle('selected', this.selectedObject?.kind === kind && this.selectedObject?.id === obj.id);
      if (el.dataset.sig !== sig) {
        el.dataset.sig = sig;
        const body = el.querySelector('.sheet-object-body');
        if (kind === 'chart') body.innerHTML = chartSvg({ ...obj, kind: obj.type ?? obj.kind }, obj.w * z, obj.h * z, { background: '#ffffff' });
        else if (kind === 'slicer') slicerBody(body, obj);
        else if (kind === 'control' || kind === 'camera') miscObjectBody(this, kind, obj, body);
      }
    }
    this.shapes?.sync();
    (this.paneCopies ??= new PaneCopies(this)).place();
  }

  /** An object's box in the layer; right to left, the layer's zero is at its right edge and the places are below it. */
  placeObject(el, box) {
    const z = this.zoom;
    el.style.left = `${(this.rtl ? -box.x - box.w : box.x) * z}px`;
    el.style.top = `${box.y * z}px`;
    el.style.width = `${box.w * z}px`;
    el.style.height = `${box.h * z}px`;
  }

  /** Whether the keyboard and the format commands are the selected shapes'. */
  get onShapes() { return Boolean(this.shapes?.active) && ['shape', 'image'].includes(this.selectedObject?.kind); }

  selectObject(obj) {
    if (obj?.kind === 'shape' || obj?.kind === 'image') { this.shapes.select(obj.id); this.placeObjects(); return; }
    this.shapes?.drop();
    this.selectedObject = obj;
    this.placeObjects();
    this.ctx.refresh(this, 'object');
  }

  onObjectDown(event, kind, id) {
    if (event.button !== 0) return;
    if (kind === 'slicer') { const sl = (this.sheet.slicers ?? []).find((o) => o.id === id); if (sl && slicerClick(this, sl, event)) return; }
    if (['chart', 'control'].includes(kind) && this.selectedObject?.id !== id && !this.designMode) { const c = (this.sheet[`${kind}s`] ?? []).find((o) => o.id === id); if (c && !(kind === 'control' && !['label', 'group'].includes(c.kind)) && pressed(this, event, c)) { event.stopPropagation(); return; } }
    event.preventDefault();
    event.stopPropagation();
    this.commitEdit(0, 0, { stay: true });
    this.selectObject({ kind, id });
    if (this.chartSheet) { this.focus(); return; }
    const list = miscList(this.sheet, kind) ?? (kind === 'chart' ? this.sheet.charts : this.sheet.slicers);
    const obj = list.find((o) => o.id === id);
    if (!obj) return;
    const pulled = event.target.dataset.handle ?? null;
    const handle = pulled && this.rtl ? pulled.replace(/[ew]/, (x) => (x === 'e' ? 'w' : 'e')) : pulled;
    const startObj = { x: obj.x, y: obj.y, w: obj.w, h: obj.h };
    const px = event.clientX; const py = event.clientY;
    const el = event.currentTarget;
    const z = this.zoom;
    let moved = false;
    const move = (e) => {
      const dx = ((e.clientX - px) / z) * (this.rtl ? -1 : 1); const dy = (e.clientY - py) / z;
      if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
      const box = { ...startObj };
      if (!handle) { box.x = Math.max(0, startObj.x + dx); box.y = Math.max(0, startObj.y + dy); } else {
        if (handle.includes('e')) box.w = Math.max(30, startObj.w + dx);
        if (handle.includes('s')) box.h = Math.max(30, startObj.h + dy);
        if (handle.includes('w')) { box.w = Math.max(30, startObj.w - dx); box.x = startObj.x + startObj.w - box.w; }
        if (handle.includes('n')) { box.h = Math.max(30, startObj.h - dy); box.y = startObj.y + startObj.h - box.h; }
      }
      this.placeObject(el, box);
      el._box = box;
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      if (!moved || !el._box) return;
      const box = el._box;
      delete el._box;
      const next = { ...obj, x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) };
      this.apply(handle ? 'resizeObject' : 'moveObject', [{ op: kind, sheet: this.sheetIndex, id, [kind]: kind === 'slicer' ? slicerPlain(next) : stripComputed(next) }]);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  }

  // ───────────────────────── the cell input (the textarea over the active cell)

  cellInput(r, c) {
    const cell = this.cell(r, c);
    if (!cell || cell.spill) return cell?.spill ? '' : '';
    if (cell.img?.cell) return cell.img.alt ?? ''; // a picture in the cell: its description
    if (cell.i !== undefined) return this.r1c1 && String(cell.i).startsWith('=') ? toR1C1(cell.i, r, c) : cell.i;
    if (cell.v === null || cell.v === undefined) return '';
    return typeof cell.v === 'object' ? cell.v.e : String(cell.v);
  }

  placeInput() {
    const { r, c } = this.editing ?? this.sel.active;
    const box = this.cellRect(r, c);
    const s = this.input.style;
    const cell = this.cell(r, c);
    const st = this.style(cell);
    if (this.mode === 'ready') {
      // Invisible, but at the cell: the IME's candidate window opens there.
      s.left = `${this.fromLeft(box.x, 2)}px`; s.top = `${box.y}px`; s.width = '2px'; s.height = `${box.h}px`;
      this.input.classList.remove('editing');
      return;
    }
    const size = (st.size ?? 11) * ptToPx * this.zoom;
    s.font = `${st.italic ? 'italic ' : ''}${st.bold ? '700 ' : ''}${size}px "${st.font || 'Malgun Gothic'}", "Segoe UI", sans-serif`;
    const most = Math.max(box.w, this.viewW - box.x - 4);
    const wide = Math.min(most, Math.max(box.w, this.measure(this.input.value, s.font) + 16));
    s.left = `${this.fromLeft(Math.max(this.hw, box.x), wide)}px`;
    s.top = `${Math.max(this.hh, box.y)}px`;
    s.minWidth = `${box.w}px`;
    s.width = `${wide}px`;
    s.maxWidth = `${most}px`;
    // From nothing: 'auto' would be two lines high at least.
    s.height = '0';
    s.height = `${Math.max(box.h, this.input.scrollHeight)}px`;
    s.textAlign = st.hAlign === 'center' ? 'center' : st.hAlign === 'right' ? 'right' : 'left';
    this.input.classList.add('editing');
    this.rich.draw();
  }

  measure(text, font) {
    const ctx = this.canvas.getContext('2d');
    ctx.font = font;
    return Math.max(...String(text).split('\n').map((line) => ctx.measureText(line).width));
  }

  beginEdit(mode, value, { focusBar = false } = {}) {
    if (this.chartSheet || this.picker) return false;
    const { r, c } = this.sel.active;
    const cell = this.cell(r, c);
    value ??= this.cellInput(r, c);
    if (cell?.spill) { this.ctx.notify('warning', t('sheet.spillEdit')); return false; }
    const locked = this.lockedAt(r, c);
    if (locked === 'range') { this.ctx.askRange?.(this, r, c); return false; }
    if (locked) { this.ctx.notify('warning', t(`sheet.protected.${locked}`)); return false; }
    withdraw(this);
    this.mode = mode;
    this.editing = { r, c };
    this.editSheet = this.sheetIndex;
    this.input.value = value;
    this.bar.value = value;
    this.rich.begin(value, mode === 'edit' ? cell : null);
    this.placeInput();
    if (focusBar) this.bar.focus(); else { this.input.focus({ preventScroll: true }); const end = value.length; this.input.setSelectionRange(end, end); }
    this.draw();
    this.updateEditAids();
    this.ctx.refresh(this, 'mode');
    return true;
  }

  onInput(event) {
    if (this.mode === 'ready') {
      // A key typed on a cell starts a new entry.
      const value = this.input.value;
      if (!this.beginEdit('enter', '')) { this.input.value = ''; return; }
      this.input.value = value;
    }
    completeEntry(this, event);
    this.bar.value = this.input.value;
    this.rich.follow();
    this.placeInput();
    this.updateEditAids();
    this.draw();
  }

  cancelEdit() {
    if (this.mode === 'ready') return;
    const back = this.editSheet;
    this.mode = 'ready';
    this.editing = null;
    this.editSheet = undefined;
    this.input.value = '';
    this.rich.end();
    this.hideComplete();
    if (back !== undefined && back !== this.sheetIndex) this.showSheet(back);
    this.syncBar();
    this.placeInput();
    this.draw();
    this.focus();
    this.ctx.refresh(this, 'mode');
  }

  /** Stores the typed value and moves the active cell by (dr, dc). */
  async commitEdit(dr, dc, { stay = false, array = false, together = false } = {}) {
    if (this.mode === 'ready') { if (!stay) this.move(dr, dc); return true; }
    const target = this.editing;
    const sheet = this.editSheet ?? this.sheetIndex;
    let value = this.input.value;
    // An unclosed formula gets its brackets (as spreadsheets do).
    if (value.startsWith('=')) {
      let open = 0; let inString = false;
      for (const ch of value) { if (ch === '"') inString = !inString; else if (!inString && ch === '(') open += 1; else if (!inString && ch === ')') open -= 1; }
      if (open > 0) value += ')'.repeat(open);
      if (this.r1c1) value = fromR1C1(value, target.r, target.c);
    }
    const rich = this.rich.op(sheet, target.r, target.c, value, this.cell(target.r, target.c, sheet));
    this.rich.end();
    this.mode = 'ready';
    this.editing = null;
    this.editSheet = undefined;
    this.input.value = '';
    this.hideComplete();
    if (sheet !== this.sheetIndex) this.showSheet(sheet);
    const sel = this.sel;
    const ops = [];
    if (together && value.startsWith('=')) {
      // Ctrl+Shift+Enter: one formula whose results fill the selected block.
      ops.push({ op: 'set', sheet, r: target.r, c: target.c, input: value });
    } else if (array && sel.ranges.length > 1) {
      for (const range of this.usedRanges()) ops.push({ op: 'setMany', sheet, r: range.r1, c: range.c1, rows: Array.from({ length: range.r2 - range.r1 + 1 }, () => new Array(range.c2 - range.c1 + 1).fill(value)) });
    } else if (array && sel.ranges.length === 1) {
      // Ctrl+Enter: the same entry in every selected cell.
      const range = sel.ranges[0];
      const rows = [];
      for (let r = range.r1; r <= range.r2; r += 1) rows.push(new Array(range.c2 - range.c1 + 1).fill(value));
      ops.push({ op: 'setMany', sheet, r: range.r1, c: range.c1, rows });
    } else {
      // A picture in the cell stays when its description is left as it was; a new one describes it.
      const img = this.cell(target.r, target.c, sheet)?.img;
      if (img?.cell && value && !value.startsWith('=')) ops.push({ op: 'cellImage', sheet, r: target.r, c: target.c, src: img.src, alt: value, sizing: img.sizing, h: img.h, w: img.w });
      else if (!(img?.cell && value === (img.alt ?? ''))) { ops.push({ op: 'set', sheet, r: target.r, c: target.c, input: value }); if (rich) ops.push(rich); }
    }
    const ok = !ops.length || await this.apply('typing', ops);
    if (!ok) { if (!this.refused) this.beginEdit('edit', this.r1c1 && value.startsWith('=') ? toR1C1(value, target.r, target.c) : value); this.refused = false; return false; }
    if (!array) this.ctx.afterTyping?.(this, target.r, target.c, value);
    if (!stay) this.move(dr, dc, { withinSelection: sel.ranges.length === 1 && (sel.ranges[0].r1 !== sel.ranges[0].r2 || sel.ranges[0].c1 !== sel.ranges[0].c2) });
    this.syncBar();
    this.placeInput();
    this.focus();
    this.ctx.refresh(this, 'mode');
    return true;
  }

  syncBar() {
    const { r, c } = this.sel.active;
    const range = this.sel.ranges[this.sel.ranges.length - 1];
    const name = (this.book.names ?? []).find((n) => {
      const ref = parseRange(String(n.ref).split('!').pop());
      return ref && range && ref.r1 === range.r1 && ref.c1 === range.c1 && ref.r2 === range.r2 && ref.c2 === range.c2;
    });
    if (document.activeElement !== this.nameBox) this.nameBox.value = name ? name.name : range && (range.r1 !== range.r2 || range.c1 !== range.c2) && this.dragging ? rangeName(range) : this.r1c1 ? `R${r + 1}C${c + 1}` : cellName(r, c);
    if (this.mode === 'ready' && document.activeElement !== this.bar) this.bar.value = this.cellInput(r, c);
  }

  // ───────────────────────── completion and the function tip

  updateEditAids(field = this.input) {
    if (this.mode === 'ready') { this.hideComplete(); return; }
    const text = field.value;
    const pos = field.selectionStart ?? text.length;
    const columns = text.startsWith('=') ? tableColumns(this, text, pos) : null;
    const word = columns ? null : typedWord(text, pos);
    const matches = columns?.items ?? (word ? formulaMatches(this, word.prefix) : []);
    if (matches.length) {
      this.completion = { field, start: columns?.start ?? word.start, end: pos, items: matches, index: 0 };
      this.complete.innerHTML = matches.map(matchRow).join('');
      this.complete.hidden = false;
      this.placePopup(this.complete);
    } else this.hideComplete(true);
    const inside = functionAt(text, pos);
    const info = inside && this.functions.find((f) => f.name === inside.name);
    if (info && this.complete.hidden) {
      this.tip.innerHTML = `<code>${argumentMarked(info.syntax ?? info.name, inside.arg)}</code>${info.description ? `<span>${escapeHtml(info.description)}</span>` : ''}`;
      this.tip.hidden = false;
      this.placePopup(this.tip);
    } else this.tip.hidden = true;
  }

  placePopup(el) {
    const box = this.cellRect(this.editing?.r ?? this.sel.active.r, this.editing?.c ?? this.sel.active.c);
    el.style.left = `${this.fromLeft(Math.max(this.hw, box.x), el.offsetWidth)}px`;
    el.style.top = `${Math.max(this.hh, box.y) + Math.max(box.h, this.input.offsetHeight) + 2}px`;
  }

  hideComplete(keepTip = false) {
    this.completion = null;
    this.complete.hidden = true;
    if (!keepTip) this.tip.hidden = true;
  }

  acceptCompletion(index) {
    const c = this.completion;
    if (!c?.items[index]) return;
    const field = c.field;
    const text = field.value;
    const { insert } = c.items[index];
    // What stands there already is not written twice.
    const rest = text.slice(c.end);
    const next = text.slice(0, c.start) + insert + (/[(\]]$/.test(insert) && rest.startsWith(insert.at(-1)) ? rest.slice(1) : rest);
    field.value = next;
    const pos = c.start + insert.length;
    if (field === this.bar) this.input.value = next; else this.bar.value = next;
    field.focus();
    field.setSelectionRange(pos, pos);
    this.hideComplete();
    this.placeInput();
    this.updateEditAids(field);
    this.draw();
  }

  // ───────────────────────── keys

  onKey(event, fromBar = false) {
    if (this.chartSheet && this.mode === 'ready' && chartSheetKey(this, event)) return;
    // Right to left: the arrows go where they point.
    const key = this.rtl && (this.mode === 'ready' || (this.mode === 'enter' && !fromBar)) ? { ArrowLeft: 'ArrowRight', ArrowRight: 'ArrowLeft' }[event.key] ?? event.key : event.key;
    const ctrl = event.ctrlKey || event.metaKey;
    if (event.isComposing || key === 'Process') return;
    // Completion list.
    if (this.completion && !this.complete.hidden) {
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        event.preventDefault();
        const c = this.completion;
        c.index = (c.index + (key === 'ArrowDown' ? 1 : -1) + c.items.length) % c.items.length;
        this.complete.querySelectorAll('.sheet-complete-item').forEach((el, i) => el.classList.toggle('active', i === c.index));
        return;
      }
      if (key === 'Tab' || (key === 'Enter' && !ctrl)) { event.preventDefault(); this.acceptCompletion(this.completion.index); return; }
      if (key === 'Escape') { event.preventDefault(); this.hideComplete(); return; }
    }
    if (this.mode !== 'ready') {
      if (key === 'Enter' && event.altKey) {
        event.preventDefault();
        const field = fromBar ? this.bar : this.input;
        const pos = field.selectionStart;
        field.setRangeText('\n', pos, field.selectionEnd, 'end');
        (fromBar ? this.input : this.bar).value = field.value;
        this.placeInput();
        return;
      }
      if (key === 'Enter') { event.preventDefault(); this.commitEdit(event.shiftKey && !ctrl ? -1 : 1, 0, ctrl ? { array: !event.shiftKey, together: event.shiftKey, stay: true } : {}); return; }
      if (key === 'Tab') { event.preventDefault(); this.commitEdit(0, event.shiftKey ? -1 : 1); return; }
      if (key === 'Escape') { event.preventDefault(); this.cancelEdit(); return; }
      if (key === 'F2') { event.preventDefault(); this.mode = this.mode === 'enter' ? 'edit' : 'enter'; this.ctx.refresh(this, 'mode'); return; }
      if (key === 'F9' && this.input.value.startsWith('=')) { event.preventDefault(); event.stopPropagation(); this.ctx.run('sh.evaluatePart'); return; }
      if (key === 'F3') { event.preventDefault(); event.stopPropagation(); this.ctx.run(event.shiftKey ? 'sh.insertFunction' : 'sh.pasteName'); return; }
      if (ctrl && !event.altKey && ['b', 'i', 'u', '5'].includes(key.toLowerCase()) && this.rich.takes({ bold: true })) { event.preventDefault(); event.stopPropagation(); this.ctx.run({ b: 'sh.bold', i: 'sh.italic', u: 'sh.underline', 5: 'sh.strike' }[key.toLowerCase()]); return; }
      if (key === 'F4' && this.input.value.startsWith('=')) { event.preventDefault(); this.cycleAbsolute(fromBar ? this.bar : this.input); return; }
      if (key.startsWith('Arrow') && this.mode === 'enter' && !fromBar) {
        // Pointing: an arrow at a place a reference may go picks a cell; otherwise it stores and moves.
        const text = this.input.value;
        const pos = this.input.selectionStart;
        if (text.startsWith('=') && (canInsertRef(text, pos) || (this.pointing && this.refBefore(text, pos)))) {
          event.preventDefault();
          this.pointKey(key, event.shiftKey);
          return;
        }
        event.preventDefault();
        const [dr, dc] = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[key];
        this.commitEdit(dr, dc);
        return;
      }
      this.pointing = null;
      return;
    }
    // Ready: the keys move and select.
    if (readyKey(this, event)) { event.preventDefault(); event.stopPropagation(); return; }
    const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (moves[key]) {
      event.preventDefault();
      const [dr, dc] = moves[key];
      if (ctrl) this.jump(dr, dc, event.shiftKey || this.extending === 'extend'); else if (event.shiftKey || this.extending === 'extend') this.extend(dr, dc); else this.move(dr, dc);
      return;
    }
    if (key === 'Enter') { event.preventDefault(); this.move(event.shiftKey ? -1 : 1, 0, { withinSelection: true }); return; }
    if (key === 'Tab') { event.preventDefault(); this.move(0, event.shiftKey ? -1 : 1, { withinSelection: true }); return; }
    if (key === 'PageDown' || key === 'PageUp') {
      event.preventDefault();
      const rows = Math.max(1, Math.floor((this.viewH - this.hh) / (22 * this.zoom)) - 1);
      if (event.altKey) this.move(0, key === 'PageDown' ? 10 : -10); else this.move(key === 'PageDown' ? rows : -rows, 0);
      return;
    }
    if (key === 'Home') { event.preventDefault(); if (ctrl) this.select(0, 0); else this.select(this.sel.active.r, 0); return; }
    if (key === 'End' && ctrl) { event.preventDefault(); this.select(Math.max(0, this.sheet.rows - 1), Math.max(0, this.sheet.cols - 1)); return; }
    if (key === 'F2') { event.preventDefault(); this.beginEdit('edit', this.cellInput(this.sel.active.r, this.sel.active.c)); return; }
    if (key === 'Delete') { event.preventDefault(); if (this.selectedObject) this.deleteObject(); else this.clearSelection('contents'); return; }
    if (key === 'Backspace') { event.preventDefault(); this.beginEdit('enter', ''); return; }
    if (key === 'Escape') { if (this.clip) { this.clip = null; this.draw(); } if (this.selectedObject) this.selectObject(null); return; }
    if (ctrl && event.code === 'Space') { event.preventDefault(); this.selectColumns(); return; }
    if (event.shiftKey && event.code === 'Space') { event.preventDefault(); this.selectRows(); return; }
    if (ctrl && !event.shiftKey && !event.altKey) {
      const k = key.toLowerCase();
      if (k === 'z') { event.preventDefault(); event.stopPropagation(); this.undo(); return; }
      if (k === 'y') { event.preventDefault(); event.stopPropagation(); this.redo(); return; }
      if (k === 'a') { event.preventDefault(); event.stopPropagation(); this.selectAll(); return; }
      if (k === 'd') { event.preventDefault(); event.stopPropagation(); this.fillDirection('down'); return; }
      if (k === 'r') { event.preventDefault(); event.stopPropagation(); this.fillDirection('right'); return; }
    }
  }

  /** F4: A1 → $A$1 → A$1 → $A1 → A1 for the reference at the caret. */
  cycleAbsolute(field) {
    const text = field.value;
    const pos = field.selectionStart;
    if (this.r1c1) {
      // By way of the A1 form: the next of its four ways, written as R1C1 again.
      const { r, c } = this.editing;
      const x = refsR1C1(text, r, c).find((q) => pos >= q.start && pos <= q.end);
      if (!x) return;
      const next = toR1C1(`=${nextAbsolute(x.a1)}`, r, c).slice(1);
      field.value = text.slice(0, x.start) + next + text.slice(x.end);
      field.setSelectionRange(x.start + next.length, x.start + next.length);
      (field === this.bar ? this.input : this.bar).value = field.value;
      this.draw();
      return;
    }
    const ref = formulaRefs(text).find((x) => pos >= x.start && pos <= x.end);
    if (!ref) return;
    const next = nextAbsolute(ref.text);
    field.value = text.slice(0, ref.start) + next + text.slice(ref.end);
    const end = ref.start + next.length;
    field.setSelectionRange(end, end);
    (field === this.bar ? this.input : this.bar).value = field.value;
    this.draw();
  }

  pointKey(key, extend) {
    const [dr, dc] = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[key];
    if (!this.pointing) this.pointing = { r: this.editing.r, c: this.editing.c, anchor: null };
    const p = this.pointing;
    if (extend) { p.anchor ??= { r: p.r, c: p.c }; } else p.anchor = null;
    p.r = Math.max(0, p.r + dr);
    p.c = Math.max(0, p.c + dc);
    const range = p.anchor ? norm({ r1: p.anchor.r, c1: p.anchor.c, r2: p.r, c2: p.c }) : { r1: p.r, c1: p.c, r2: p.r, c2: p.c };
    this.insertRef(range, true);
    this.scrollIntoView(p.r, p.c);
  }

  /** Puts a reference into the formula at the caret (or replaces the one just put there). */
  insertRef(range, replaceLast) {
    const field = document.activeElement === this.bar ? this.bar : this.input;
    const text = field.value;
    let pos = field.selectionStart;
    let start = pos;
    const prev = this.refBefore(text, pos);
    if (replaceLast && prev) start = prev.start;
    let name = rangeName(range);
    if (this.r1c1) name = toR1C1(`=${name}`, this.editing.r, this.editing.c).slice(1);
    if (this.editSheet !== undefined && this.editSheet !== this.sheetIndex) {
      const sheetName = this.sheet.name;
      name = `${/^[A-Za-z_][\w.]*$/.test(sheetName) ? sheetName : `'${sheetName.replace(/'/g, "''")}'`}!${name}`;
    }
    field.value = text.slice(0, start) + name + text.slice(pos);
    pos = start + name.length;
    field.setSelectionRange(pos, pos);
    (field === this.bar ? this.input : this.bar).value = field.value;
    this.placeInput();
    this.draw();
  }

  // ───────────────────────── selection

  select(r, c, { keepRanges = false } = {}) {
    r = Math.max(0, Math.min(MAX_ROWS - 1, r));
    c = Math.max(0, Math.min(MAX_COLS - 1, c));
    const m = this.mergeAt(r, c);
    const range = m ? { ...m } : { r1: r, c1: c, r2: r, c2: c };
    const sel = this.sel;
    sel.active = { r: m ? m.r1 : r, c: m ? m.c1 : c };
    sel.anchor = { ...sel.active };
    sel.ranges = keepRanges ? [...sel.ranges, range] : [range];
    this.afterSelect();
  }

  afterSelect() {
    this.shapes?.drop();
    if (this.selectedObject) { this.selectedObject = null; this.placeObjects(); }
    this.scrollIntoView(this.sel.active.r, this.sel.active.c);
    this.syncBar();
    this.placeInput();
    this.showPrompt();
    this.draw();
    clearTimeout(this.selTimer);
    this.selTimer = setTimeout(() => this.ctx.refresh(this, 'selection'), 60);
  }

  move(dr, dc, { withinSelection = false } = {}) {
    const sel = this.sel;
    const range = sel.ranges[0];
    if (withinSelection && sel.ranges.length === 1 && (range.r1 !== range.r2 || range.c1 !== range.c2)) {
      // Enter / Tab walk through the selected block.
      let { r, c } = sel.active;
      if (dc) { c += dc; if (c > range.c2) { c = range.c1; r = r + 1 > range.r2 ? range.r1 : r + 1; } if (c < range.c1) { c = range.c2; r = r - 1 < range.r1 ? range.r2 : r - 1; } }
      if (dr) { r += dr; if (r > range.r2) { r = range.r1; c = c + 1 > range.c2 ? range.c1 : c + 1; } if (r < range.r1) { r = range.r2; c = c - 1 < range.c1 ? range.c2 : c - 1; } }
      sel.active = { r, c };
      this.afterSelect();
      return;
    }
    let { r, c } = sel.active;
    const m = this.mergeAt(r, c);
    if (m && dr > 0) r = m.r2; if (m && dc > 0) c = m.c2;
    r += dr; c += dc;
    // Hidden rows and columns are stepped over.
    const g = this.geo;
    while (dr && r > 0 && r < MAX_ROWS - 1 && g.h(r) === 0) r += Math.sign(dr);
    while (dc && c > 0 && c < MAX_COLS - 1 && g.w(c) === 0) c += Math.sign(dc);
    this.select(r, c);
  }

  extend(dr, dc) {
    const sel = this.sel;
    const anchor = sel.anchor ?? sel.active;
    const last = sel.ranges[sel.ranges.length - 1];
    let edge = { r: last.r1 === anchor.r ? last.r2 : last.r1, c: last.c1 === anchor.c ? last.c2 : last.c1 };
    edge = { r: Math.max(0, edge.r + dr), c: Math.max(0, edge.c + dc) };
    sel.ranges[sel.ranges.length - 1] = this.expandMerges(norm({ r1: anchor.r, c1: anchor.c, r2: edge.r, c2: edge.c }));
    this.scrollIntoView(edge.r, edge.c);
    this.syncBar();
    this.draw();
    this.ctx.refresh(this, 'selection');
  }

  /** Ctrl+arrow: to the edge of the data block (or the next data). */
  jump(dr, dc, extend) {
    const sel = this.sel;
    const anchor = sel.anchor ?? sel.active;
    const last = sel.ranges[sel.ranges.length - 1];
    let { r, c } = extend ? { r: last.r1 === anchor.r ? last.r2 : last.r1, c: last.c1 === anchor.c ? last.c2 : last.c1 } : sel.active;
    const filled = (rr, cc) => Boolean(this.cell(rr, cc)?.d);
    const limitR = Math.max(this.sheet.rows, r + 1);
    const limitC = Math.max(this.sheet.cols, c + 1);
    const step = () => { r += dr; c += dc; };
    const inside = () => r >= 0 && c >= 0 && r < limitR && c < limitC;
    if (filled(r, c) && filled(r + dr, c + dc)) {
      while (inside() && filled(r + dr, c + dc)) step();
    } else {
      step();
      while (inside() && !filled(r, c)) step();
      if (!inside()) { r = dr > 0 ? limitR - 1 : dr < 0 ? 0 : r; c = dc > 0 ? limitC - 1 : dc < 0 ? 0 : c; }
    }
    r = Math.max(0, r); c = Math.max(0, c);
    if (extend) {
      sel.ranges[sel.ranges.length - 1] = norm({ r1: anchor.r, c1: anchor.c, r2: r, c2: c });
      this.scrollIntoView(r, c);
      this.syncBar();
      this.draw();
    } else this.select(r, c);
  }

  expandMerges(range) {
    let out = { ...range };
    let changed = true;
    while (changed) {
      changed = false;
      for (const m of this.sheet.merges ?? []) {
        const overlaps = m.r1 <= out.r2 && m.r2 >= out.r1 && m.c1 <= out.c2 && m.c2 >= out.c1;
        if (overlaps && (m.r1 < out.r1 || m.r2 > out.r2 || m.c1 < out.c1 || m.c2 > out.c2)) {
          out = { r1: Math.min(out.r1, m.r1), c1: Math.min(out.c1, m.c1), r2: Math.max(out.r2, m.r2), c2: Math.max(out.c2, m.c2) };
          changed = true;
        }
      }
    }
    return out;
  }

  selectAll() {
    if (this.mode !== 'ready') { this.rich.selectAll(); return; }
    if (this.onShapes || this.shapes?.editing) { this.shapes.selectAll(); return; }
    const sel = this.sel;
    sel.ranges = [{ r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 }];
    this.syncBar();
    this.draw();
    this.ctx.refresh(this, 'selection');
  }

  selectRows() { const sel = this.sel; sel.ranges = sel.ranges.map((r) => ({ r1: r.r1, r2: r.r2, c1: 0, c2: MAX_COLS - 1 })); this.draw(); this.ctx.refresh(this, 'selection'); }
  selectColumns() { const sel = this.sel; sel.ranges = sel.ranges.map((r) => ({ r1: 0, r2: MAX_ROWS - 1, c1: r.c1, c2: r.c2 })); this.draw(); this.ctx.refresh(this, 'selection'); }

  /** The selection limited to the used area (whole rows / columns would be millions of cells). */
  usedRanges() {
    const rows = Math.max(1, this.sheet.rows); const cols = Math.max(1, this.sheet.cols);
    return this.sel.ranges.map((range) => ({ r1: range.r1, c1: range.c1, r2: range.r2 >= MAX_ROWS - 1 ? Math.max(range.r1, rows - 1) : range.r2, c2: range.c2 >= MAX_COLS - 1 ? Math.max(range.c1, cols - 1) : range.c2 }));
  }
  get range() { return this.usedRanges()[0]; }

  goTo(text) {
    const value = String(text).trim();
    const named = (this.book.names ?? []).find((n) => n.name.toLowerCase() === value.toLowerCase());
    let target = this.r1c1 ? fromR1C1(value, this.sel.active.r, this.sel.active.c) : value;
    let sheet = this.sheetIndex;
    if (named) target = named.ref;
    if (target.includes('!')) {
      const [sheetName, ref] = target.split('!');
      const index = this.book.sheets.findIndex((s) => s.name === sheetName.replace(/^'|'$/g, ''));
      if (index >= 0) sheet = index;
      target = ref;
    }
    const range = parseRange(target);
    if (!range) {
      // A name for the selection.
      if (/^[A-Za-z_가-힣][\w.가-힣]*$/.test(value)) {
        const ref = `${this.quotedSheet()}!${rangeName(this.sel.ranges[0]).replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}`;
        this.apply('name', [{ op: 'name', name: value, ref }]).then(() => this.ctx.notify('success', t('sheet.nameDefined', { name: value })));
        this.focus();
        return;
      }
      this.ctx.notify('warning', t('sheet.badReference', { ref: value }));
      return;
    }
    if (sheet !== this.sheetIndex) this.showSheet(sheet);
    this.select(range.r1, range.c1);
    this.sel.ranges = [range];
    this.syncBar();
    this.draw();
    this.focus();
  }

  quotedSheet(name = this.sheet.name) { return /^[A-Za-z_][\w.]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`; }

  scrollIntoView(r, c) {
    const g = this.geo;
    const ax = this.axes();
    // A split window: the main pane scrolls like a sheet without frozen panes, in the room right of / below the split.
    const f = ax.split ? { rows: 0, cols: 0, w: 0, h: 0 } : this.frozen();
    const x = g.x(c); const y = g.y(r);
    const w = g.w(c); const h = g.h(r);
    if (ax.split) { const v = this.viewW - this.hw - ax.fx - 18; const vh = this.viewH - this.hh - ax.fy - 18; if (x < this.scrollX) this.scrollX = x; else if (x + w > this.scrollX + v) this.scrollX = x + w - v; if (y < this.scroller.scrollTop) this.scroller.scrollTop = y; else if (y + h > this.scroller.scrollTop + vh) { g.ensure(r + 60, g.cols); this.updateSpacer(); this.scroller.scrollTop = y + h - vh; } return; }
    const viewW = this.viewW - this.hw - f.w - 18;
    const viewH = this.viewH - this.hh - f.h - 18;
    if (c >= f.cols) {
      if (x - f.w < this.scrollX) this.scrollX = x - f.w;
      else if (x + w - f.w > this.scrollX + viewW) this.scrollX = x + w - f.w - viewW;
    }
    if (r >= f.rows) {
      if (y - f.h < this.scroller.scrollTop) this.scroller.scrollTop = y - f.h;
      else if (y + h - f.h > this.scroller.scrollTop + viewH) { g.ensure(r + 60, g.cols); this.updateSpacer(); this.scroller.scrollTop = y + h - f.h - viewH; }
    }
  }

  // ───────────────────────── the mouse

  onPointerDown(event) {
    if (this.chartSheet) { if (event.button === 0) this.selectObject(null); return; }
    if (event.button === 2) {
      const p = this.viewPoint(event);
      // The fill handle with the right button: how to fill is asked at the end.
      if (this.mode === 'ready' && this.onFillHandle(p)) { this.noMenu = true; this.startFill(event, true); return; }
      const h = this.hit(p.x, p.y);
      if (h.header === 'col') { if (!this.sel.ranges.some((r) => r.r1 === 0 && r.r2 >= MAX_ROWS - 1 && h.c >= r.c1 && h.c <= r.c2)) { this.select(0, h.c); this.sel.ranges = [{ r1: 0, c1: h.c, r2: MAX_ROWS - 1, c2: h.c }]; this.draw(); } return; }
      if (h.header === 'row') { if (!this.sel.ranges.some((r) => r.c1 === 0 && r.c2 >= MAX_COLS - 1 && h.r >= r.r1 && h.r <= r.r2)) { this.select(h.r, 0); this.sel.ranges = [{ r1: h.r, c1: 0, r2: h.r, c2: MAX_COLS - 1 }]; this.draw(); } return; }
      if (!this.sel.ranges.some((r) => inRange(r, h.r, h.c))) this.select(h.r, h.c);
      return;
    }
    if (event.button !== 0) return;
    const p = this.viewPoint(event);
    // The scroll bars are the scroll box's own.
    if (p.x > this.scroller.clientWidth || p.y > this.scroller.clientHeight) return;
    this.shapes?.drop();
    event.preventDefault();
    // A window asks for cells (cellpick.js): the pointer is its.
    if (this.picker) { this.picker.down(event, p); return; }
    if (SheetEditor.hooks.down.some((fn) => fn(this, event, p))) return;
    if (this.outlineClick(p)) return;
    if ((p.x < this.band.w && p.y >= this.hh) || (p.y < this.band.h && p.x >= this.hw) || (p.x < this.hw && p.y < this.hh && (p.x < this.band.w || p.y < this.band.h))) return;
    withdraw(this);
    const h = this.hit(p.x, p.y);
    const g = this.geo;
    // Column / row borders in the headers: resize.
    const border = this.headerBorder(p);
    if (border) { this.startResize(event, border); return; }
    // The fill handle.
    if (this.mode === 'ready' && this.onFillHandle(p)) { this.startFill(event); return; }
    // The button of a list, and the edge of the selection.
    if (this.listButton && p.x >= this.listButton.x && p.x <= this.listButton.x + this.listButton.s && p.y >= this.listButton.y && p.y <= this.listButton.y + this.listButton.s) { this.ctx.run('sh.pickList'); return; }
    if (onEdge(this, p)) { startMove(this, event, p); return; }
    // The filter buttons.
    const filter = this.sheet.filter;
    if (filter?.range && !h.header && h.r === filter.range.r1 && h.c >= filter.range.c1 && h.c <= filter.range.c2) {
      const box = this.cellRect(h.r, h.c);
      const s = Math.min(16, box.h - 4);
      if (p.x >= box.x + box.w - s - 2) { this.ctx.filterMenu(this, h.c, this.below(box, box.x + box.w - s)); return; }
    }
    const tableName = tableFilterHit(this, h, p);
    if (tableName) {
      const box = this.cellRect(h.r, h.c);
      const s = Math.min(16, box.h - 4);
      this.ctx.filterMenu(this, h.c, this.below(box, box.x + box.w - s), tableName);
      return;
    }
    // Pointing at cells while a formula is edited.
    if (this.mode !== 'ready' && !h.header) {
      const field = document.activeElement === this.bar ? this.bar : this.input;
      const text = field.value;
      const pos = field.selectionStart;
      if (text.startsWith('=') && (canInsertRef(text, pos) || this.refBefore(text, pos))) {
        const anchor = { r: h.r, c: h.c };
        const replaceLast = !canInsertRef(text, pos) && Boolean(this.refBefore(text, pos));
        this.insertRef({ r1: h.r, c1: h.c, r2: h.r, c2: h.c }, replaceLast);
        field.focus();
        const move = (e) => {
          const q = this.viewPoint(e);
          const hh = this.hit(q.x, q.y);
          this.insertRef(norm({ r1: anchor.r, c1: anchor.c, r2: hh.r, c2: hh.c }), true);
        };
        const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); field.focus(); };
        addEventListener('pointermove', move);
        addEventListener('pointerup', up);
        return;
      }
      this.commitEdit(0, 0, { stay: true });
    }
    const sel = this.sel;
    const add = event.ctrlKey || event.metaKey || this.extending === 'add';
    let anchor;
    if (h.header === 'corner') { this.selectAll(); this.focus(); return; }
    if (h.header === 'col') {
      anchor = { r: 0, c: h.c };
      if (event.shiftKey && sel.anchor) { sel.ranges[sel.ranges.length - 1] = { r1: 0, r2: MAX_ROWS - 1, ...ordered(sel.anchor.c, h.c, 'c') }; } else {
        const range = { r1: 0, c1: h.c, r2: MAX_ROWS - 1, c2: h.c };
        sel.ranges = add ? [...sel.ranges, range] : [range];
        sel.active = { r: Math.max(0, g.rowAt(this.scroller.scrollTop + this.frozen().h)), c: h.c };
        sel.anchor = { r: 0, c: h.c };
      }
    } else if (h.header === 'row') {
      anchor = { r: h.r, c: 0 };
      if (event.shiftKey && sel.anchor) { sel.ranges[sel.ranges.length - 1] = { c1: 0, c2: MAX_COLS - 1, ...ordered(sel.anchor.r, h.r, 'r') }; } else {
        const range = { r1: h.r, c1: 0, r2: h.r, c2: MAX_COLS - 1 };
        sel.ranges = add ? [...sel.ranges, range] : [range];
        sel.active = { r: h.r, c: Math.max(0, g.colAt(this.scrollX + this.frozen().w)) };
        sel.anchor = { r: h.r, c: 0 };
      }
    } else if (event.shiftKey || this.extending === 'extend') {
      anchor = sel.anchor ?? sel.active;
      sel.ranges[sel.ranges.length - 1] = this.expandMerges(norm({ r1: anchor.r, c1: anchor.c, r2: h.r, c2: h.c }));
    } else {
      this.select(h.r, h.c, { keepRanges: add });
      anchor = { ...sel.active };
      // A link in the cell opens with Ctrl+click.
      const cell = this.cell(h.r, h.c);
      if (cell?.link && (event.ctrlKey || event.metaKey)) this.ctx.openCellLink?.(this, cell.link);
    }
    this.syncBar();
    this.draw();
    this.focus();
    this.dragging = true;
    const header = h.header;
    let lastHit = h;
    const move = (e) => {
      const q = this.viewPoint(e);
      // Dragging past the edge scrolls.
      if (q.y > this.viewH - 10) this.scroller.scrollTop += 20; else if (q.y < this.hh && header !== 'col') this.scroller.scrollTop -= 20;
      if (q.x > this.viewW - 10) this.scrollX += 20; else if (q.x < this.hw && header !== 'row') this.scrollX -= 20;
      const hh = this.hit(Math.max(this.hw + 1, q.x), Math.max(this.hh + 1, q.y));
      if (hh.r === lastHit.r && hh.c === lastHit.c) return;
      lastHit = hh;
      const a = anchor;
      let range;
      if (header === 'col') range = { r1: 0, r2: MAX_ROWS - 1, ...ordered(a.c, hh.c, 'c') };
      else if (header === 'row') range = { c1: 0, c2: MAX_COLS - 1, ...ordered(a.r, hh.r, 'r') };
      else range = this.expandMerges(norm({ r1: a.r, c1: a.c, r2: hh.r, c2: hh.c }));
      sel.ranges[sel.ranges.length - 1] = range;
      this.syncBar();
      this.draw();
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      this.dragging = false;
      this.syncBar();
      this.ctx.refresh(this, 'selection');
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  }

  viewPoint(event) {
    const rect = this.body.getBoundingClientRect();
    return { x: this.fromLeft(event.clientX - rect.left), y: event.clientY - rect.top };
  }

  /** The place under a box of the view, for a menu. */
  below(box, x = box.x) {
    const rect = this.body.getBoundingClientRect();
    return { left: rect.left + this.fromLeft(x), top: rect.top + box.y + box.h, bottom: rect.top + box.y + box.h };
  }

  headerBorder(p) {
    const g = this.geo;
    if (p.y < this.hh && p.x > this.hw) {
      const h = this.hit(p.x, p.y);
      for (const c of [h.c - 1, h.c]) {
        if (c < 0) continue;
        const edge = this.toView(g.x(c + 1), 0, null, c).x;
        if (Math.abs(p.x - edge) <= 4) return { kind: 'col', index: c, edge };
      }
    }
    if (p.x < this.hw && p.y > this.hh) {
      const h = this.hit(p.x, p.y);
      for (const r of [h.r - 1, h.r]) {
        if (r < 0) continue;
        const edge = this.toView(0, g.y(r + 1), r, null).y;
        if (Math.abs(p.y - edge) <= 3) return { kind: 'row', index: r, edge };
      }
    }
    return null;
  }

  onFillHandle(p) {
    if (this.sel.ranges.length !== 1) return false;
    const range = this.sel.ranges[0];
    const g = this.geo;
    const b = this.toView(g.x(range.c2 + 1), g.y(range.r2 + 1), range.r2, range.c2);
    return Math.abs(p.x - b.x) <= 5 && Math.abs(p.y - b.y) <= 5;
  }

  onHover(event) {
    if (event.buttons) return;
    const p = this.viewPoint(event);
    const border = this.headerBorder(p);
    let cursor = '';
    if (border) cursor = border.kind === 'col' ? 'col-resize' : 'row-resize';
    else if (this.mode === 'ready' && this.onFillHandle(p)) cursor = 'crosshair';
    else if (onEdge(this, p)) cursor = 'move';
    else if (SheetEditor.hooks.hover.some((fn) => (cursor = fn(this, p) || ''))) { /* a hook's cursor */ }
    else if (p.y < this.hh && p.x > this.hw) cursor = 's-resize';
    else if (p.x < this.hw && p.y > this.hh) cursor = 'e-resize';
    else cursor = 'cell';
    this.scroller.style.cursor = cursor;
    // A cell's note shows while the pointer is on it.
    const h = this.hit(p.x, p.y);
    const cell = !h.header && this.cell(h.r, h.c);
    const note = cell?.note;
    const thread = h.header ? '' : ((this.sheet.threads ?? []).length ? threadTip(this, h.r, h.c) : '') + changeTip(this, h.r, h.c);
    const link = cell?.link && !note && !thread ? cell.linkTip || cell.link : '';
    const box = note || thread || link ? this.cellRect(h.r, h.c) : null;
    if (note || thread || link) {
      if (this.noteShown !== `${h.r},${h.c}`) {
        this.noteShown = `${h.r},${h.c}`;
        this.tip.innerHTML = (note ? `<b>${escapeHtml(note.author ?? '')}</b><span>${escapeHtml(note.text ?? '')}</span>` : '') + (link ? `<b>${escapeHtml(link)}</b><span>${escapeHtml(t('sheet.linkOpenTip'))}</span>` : '') + thread;
        this.tip.classList.add('note');
        this.tip.hidden = false;
        this.tip.style.left = `${this.fromLeft(box.x + box.w + 4, this.tip.offsetWidth)}px`;
        this.tip.style.top = `${box.y}px`;
      }
    } else if (this.noteShown) { this.noteShown = null; this.tip.hidden = true; this.tip.classList.remove('note'); this.showPrompt(); }
  }

  startResize(event, border) {
    const g = this.geo;
    const start = border.kind === 'col' ? event.clientX : event.clientY;
    const base = border.kind === 'col' ? g.w(border.index) : g.h(border.index);
    const guide = document.createElement('div');
    guide.className = `sheet-resize-guide ${border.kind}`;
    this.body.append(guide);
    let size = base;
    const place = () => {
      const edge = border.edge + (size - base);
      if (border.kind === 'col') { guide.style.left = `${this.fromLeft(edge)}px`; } else { guide.style.top = `${edge}px`; }
    };
    place();
    const move = (e) => { size = Math.max(0, base + ((border.kind === 'col' ? e.clientX : e.clientY) - start) * (border.kind === 'col' && this.rtl ? -1 : 1)); place(); };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      guide.remove();
      if (Math.abs(size - base) < 1) return;
      const unzoomed = Math.round(size / this.zoom);
      // The width goes to every selected whole column (or row) when the dragged one is among them.
      const whole = this.sel.ranges.filter((r) => (border.kind === 'col' ? r.r1 === 0 && r.r2 >= MAX_ROWS - 1 && border.index >= r.c1 && border.index <= r.c2 : r.c1 === 0 && r.c2 >= MAX_COLS - 1 && border.index >= r.r1 && border.index <= r.r2));
      const list = [];
      if (whole.length) for (const r of this.sel.ranges) for (let i = border.kind === 'col' ? r.c1 : r.r1; i <= (border.kind === 'col' ? r.c2 : r.r2) && list.length < 2000; i += 1) list.push(i);
      else list.push(border.index);
      if (border.kind === 'col') this.apply('colWidth', [unzoomed ? { op: 'colWidth', sheet: this.sheetIndex, cols: list, width: unzoomed } : { op: 'hide', sheet: this.sheetIndex, cols: list, hidden: true }]);
      else this.apply('rowHeight', [unzoomed ? { op: 'rowHeight', sheet: this.sheetIndex, rows: list, height: unzoomed } : { op: 'hide', sheet: this.sheetIndex, rows: list, hidden: true }]);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  }

  startFill(event, ask = false) {
    const from = { ...this.sel.ranges[0] };
    let last = event;
    const move = (e) => {
      last = e;
      const q = this.viewPoint(e);
      if (q.y > this.viewH - 10) this.scroller.scrollTop += 20;
      if (q.x > this.viewW - 10) this.scrollX += 20;
      const h = this.hit(Math.max(this.hw + 1, q.x), Math.max(this.hh + 1, q.y));
      // Down / up or right / left: whichever the pointer went further.
      const down = h.r > from.r2 ? h.r - from.r2 : h.r < from.r1 ? h.r - from.r1 : 0;
      const right = h.c > from.c2 ? h.c - from.c2 : h.c < from.c1 ? h.c - from.c1 : 0;
      if (!down && !right) this.fillPreview = null;
      else if (Math.abs(down) >= Math.abs(right)) this.fillPreview = down > 0 ? { ...from, r2: h.r } : { ...from, r1: h.r };
      else this.fillPreview = right > 0 ? { ...from, c2: h.c } : { ...from, c1: h.c };
      this.draw();
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      const to = this.fillPreview;
      this.fillPreview = null;
      if (!to) { this.draw(); return; }
      fill(this, from, to, { ask, point: { left: last.clientX, top: last.clientY } });
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  }

  onDoubleClick(event) {
    const p = this.viewPoint(event);
    const border = this.headerBorder(p);
    if (border) {
      // Double-click on a border: fit to the contents.
      this.apply('autoFit', [border.kind === 'col' ? { op: 'autoFit', sheet: this.sheetIndex, cols: [border.index] } : { op: 'autoFit', sheet: this.sheetIndex, rows: [border.index] }]);
      return;
    }
    if (this.onFillHandle(p)) {
      // Double-click on the fill handle: down as far as the column on the left has data.
      const range = this.sel.ranges[0];
      let r = range.r2;
      const side = range.c1 > 0 ? range.c1 - 1 : range.c2 + 1;
      while (this.cell(r + 1, side)?.d) r += 1;
      if (r > range.r2) fill(this, { ...range }, { ...range, r2: r });
      return;
    }
    const h = this.hit(p.x, p.y);
    if (h.header) return;
    if (SheetEditor.hooks.dbl.some((fn) => fn(this, event, h))) return;
    this.select(h.r, h.c);
    this.beginEdit('edit', this.cellInput(h.r, h.c));
  }

  onContextMenu(event) {
    event.preventDefault();
    if (this.noMenu) { this.noMenu = false; return; }
    if (this.chartSheet) { const c = this.sheet.charts?.[0]; if (c) { this.selectObject({ kind: 'chart', id: c.id }); this.ctx.sheetObjectMenu(this, event); } return; }
    this.ctx.cellMenu(this, event);
  }

  // ───────────────────────── changes (through the core)

  /** Sends ops to the core as one undo step; merges the reply. Returns false when the core refused. */
  async apply(label, ops, sure = false) {
    if (this.shapes?.waiting) await this.shapes.flush();
    // One change at a time: the desktop core answers calls side by side, and an older answer (the shapes
    // before the last one went in) merged after a newer one would take the newer change away here.
    const turn = (this.applying ?? Promise.resolve()).then(() => this.applyNow(label, ops, sure));
    this.applying = turn.catch(() => false);
    return turn;
  }

  async applyNow(label, ops, sure = false) {
    try {
      const now = Date.now();
      if (this.group && !sure) ops = groupedOps(this, ops);
      const delta = await this.ctx.core('sheet.apply', { id: this.id, label, ops, now, tz: -new Date().getTimezoneOffset(), ...(recording(this) ? { author: this.ctx.author?.() ?? '' } : {}) });
      this.merge(delta);
      this.dirty = true;
      this.ctx.changed(this);
      this.tellViews(delta);
      return true;
    } catch (error) {
      const message = String(error?.message ?? error);
      if (message.startsWith('validation\u001f')) {
        // A rule of data validation: refused, or asked whether the value is wanted all the same.
        const [, style, title, text] = message.split('\u001f');
        const answer = await this.ctx.askInvalid?.({ style, title, text });
        if (answer === 'yes') return this.applyNow(label, ops.map((op) => ({ ...op, sure: true })), true);
        this.refused = answer === 'cancel';
      } else if (message.startsWith('invalid:')) this.ctx.invalidInput(message.slice(8).trim());
      else if (message.startsWith('protected:')) this.ctx.notify('warning', t(`sheet.protected.${message.slice(10).trim()}`));
      else this.ctx.showError(error);
      return false;
    }
  }

  /** The workbook's file (`path`, or only its name; neither before the first save): CELL("filename") tells it. */
  async fileIs(path, name) {
    const key = path || name || '';
    if (key === (this.filePath ?? '')) return;
    this.filePath = key;
    const delta = await this.ctx.core('sheet.file', { id: this.id, path: key }).catch(() => null);
    if (delta) this.merge(delta);
  }

  async undo() {
    await this.shapes?.settled();
    if (this.mode !== 'ready') { this.cancelEdit(); return; }
    if (!this.undoState.canUndo) return;
    const delta = await this.ctx.core('sheet.undo', { id: this.id });
    this.merge(delta);
    this.dirty = true;
    this.ctx.changed(this);
    this.tellViews(delta);
  }

  async redo() {
    await this.shapes?.settled();
    if (!this.undoState.canRedo) return;
    const delta = await this.ctx.core('sheet.redo', { id: this.id });
    this.merge(delta);
    this.dirty = true;
    this.ctx.changed(this);
    this.tellViews(delta);
  }

  /** The other views of this workbook take the same change (each keeps its own sheet and selection). */
  tellViews(delta) {
    for (const other of VIEWS.get(this.id) ?? []) {
      if (other === this || !delta) continue;
      const { active: _active, ...rest } = delta;
      other.merge(rest.sheets ? { ...rest, sheets: structuredClone(rest.sheets) } : rest);
      other.dirty = true;
      other.ctx.changed(other);
    }
  }

  /** The other open views of this workbook. */
  views() { return [...(VIEWS.get(this.id) ?? [])].filter((v) => v !== this); }

  canUndo() { return this.mode !== 'ready' || Boolean(this.undoState.canUndo); }
  canRedo() { return Boolean(this.undoState.canRedo); }

  merge(delta) {
    if (!delta) return;
    this.version = (this.version ?? 0) + 1;
    if (this.smart && this.smart.version !== this.version) withdraw(this);
    if (delta.styles) this.book.styles = delta.styles;
    if (delta.names) this.book.names = delta.names;
    if (delta.props) this.book.props = delta.props;
    let structure = false;
    if (delta.sheets) {
      const before = this.book.sheets.length;
      this.book.sheets = delta.sheets;
      this.cells = delta.sheets.map((sheet) => this.indexCells(sheet.cells));
      this.geos = [];
      structure = true;
      if (delta.sheets.length !== before) { this.sels.length = Math.min(this.sels.length, delta.sheets.length); }
    }
    for (const cell of delta.cells ?? []) {
      const sheet = cell.sheet ?? this.sheetIndex;
      const map = this.cells[sheet];
      if (!map) continue;
      const { sheet: _ignored, ...rest } = cell;
      map.set(cellKey(cell.r, cell.c), rest);
      const s = this.book.sheets[sheet];
      if (s) { s.rows = Math.max(s.rows ?? 0, cell.r + 1); s.cols = Math.max(s.cols ?? 0, cell.c + 1); }
    }
    for (const cell of delta.cleared ?? []) this.cells[cell.sheet ?? this.sheetIndex]?.delete(cellKey(cell.r, cell.c));
    // Each sheet's used extent (it may also shrink) and charts whose data changed.
    for (const [i, extent] of (delta.extents ?? []).entries()) {
      const sheet = this.book.sheets[i];
      if (sheet && (sheet.rows !== extent.rows || sheet.cols !== extent.cols)) { sheet.rows = extent.rows; sheet.cols = extent.cols; if (i === this.sheetIndex) structure = true; }
    }
    for (const { sheet, charts } of delta.charts ?? []) if (this.book.sheets[sheet]) this.book.sheets[sheet].charts = charts;
    for (const { sheet, images, shapes } of delta.objects ?? []) {
      const s = this.book.sheets[sheet];
      if (s && images) s.images = images;
      if (s && shapes) s.shapes = shapes;
    }
    for (const { sheet, values } of delta.sparkValues ?? []) if (this.book.sheets[sheet]) this.book.sheets[sheet].sparkValues = values;
    if ('outside' in delta) this.ctx.outside?.(this, delta.outside);
    this.stale = Boolean(delta.stale);
    if ('protection' in delta) this.book.protection = delta.protection;
    if (delta.active !== undefined && delta.active !== null && delta.active !== this.sheetIndex) this.sheetIndex = Math.min(delta.active, this.book.sheets.length - 1);
    if (this.sheetIndex >= this.book.sheets.length) this.sheetIndex = this.book.sheets.length - 1;
    for (const key of ['canUndo', 'canRedo', 'undoLabel', 'redoLabel']) if (key in delta) this.undoState[key] = delta[key];
    if (structure || delta.sheets) { this.renderTabs(); this.updateSpacer(); }
    this.syncBar();
    this.draw();
    this.placeInput();
    this.placeObjects();
  }

  // ───────────────────────── commands used by the menus

  showSheet(index, { group = null } = {}) {
    const grouped = group?.size > 1 ? group : null;
    if (grouped || this.group) { this.group = grouped; if (index === this.sheetIndex) { this.renderTabs(); this.ctx.refresh(this, 'mode'); } }
    if (index < 0 || index >= this.book.sheets.length || index === this.sheetIndex) return;
    withdraw(this);
    // While a formula is typed, another sheet may be shown to point at its cells.
    const pointing = this.mode !== 'ready' && this.input.value.startsWith('=');
    if (this.mode !== 'ready' && !pointing) this.commitEdit(0, 0, { stay: true });
    this.scrolls[this.sheetIndex] = { left: this.scrollX, top: this.scroller.scrollTop };
    this.sheetIndex = index;
    this.selectedObject = null;
    if (!pointing) this.ctx.core('sheet.apply', { id: this.id, label: 'activeSheet', ops: [{ op: 'activeSheet', sheet: index }] }).catch(() => {});
    this.renderTabs();
    this.updateSpacer();
    const back = this.scrolls[index] ?? { left: 0, top: 0 };
    this.scrollX = back.left;
    this.scroller.scrollTop = back.top;
    this.syncBar();
    this.draw();
    this.placeInput();
    this.placeObjects();
    if (pointing) this.input.focus({ preventScroll: true });
    this.ctx.refresh(this, 'sheet');
  }

  clearSelection(what) {
    return this.apply(what === 'all' ? 'clearAll' : what === 'formats' ? 'clearFormats' : 'clear', [{ op: 'clear', sheet: this.sheetIndex, ranges: this.usedRanges(), what }]);
  }

  styleSelection(label, patch) {
    // Text selected inside the cell being typed: the look goes on that part.
    if (this.rich.takes(patch)) { this.rich.give(patch); return Promise.resolve(true); }
    return this.apply(label, [{ op: 'style', sheet: this.sheetIndex, ranges: this.usedRanges(), patch }]);
  }

  /** The style of the active cell (what the format bar shows). */
  activeStyle() { return this.rich.style(this.style(this.cell(this.sel.active.r, this.sel.active.c))); }

  fillDirection(dir) {
    const range = this.range;
    if (!range) return;
    if (dir === 'down' && range.r2 > range.r1) this.apply('fill', [{ op: 'fill', sheet: this.sheetIndex, from: { ...range, r2: range.r1 }, to: range }]);
    if (dir === 'up' && range.r2 > range.r1) this.apply('fill', [{ op: 'fill', sheet: this.sheetIndex, from: { ...range, r1: range.r2 }, to: range, as: 'copy' }]);
    if (dir === 'left' && range.c2 > range.c1) this.apply('fill', [{ op: 'fill', sheet: this.sheetIndex, from: { ...range, c1: range.c2 }, to: range, as: 'copy' }]);
    if (dir === 'right' && range.c2 > range.c1) this.apply('fill', [{ op: 'fill', sheet: this.sheetIndex, from: { ...range, c2: range.c1 }, to: range }]);
    if (dir === 'down' && range.r1 === range.r2 && range.r1 > 0) this.apply('fill', [{ op: 'copy', sheet: this.sheetIndex, from: { ...range, r1: range.r1 - 1, r2: range.r1 - 1 }, toSheet: this.sheetIndex, to: { r: range.r1, c: range.c1 }, what: 'all' }]);
  }

  deleteObject() {
    const obj = this.selectedObject;
    if (!obj) return;
    if (this.onShapes) { this.shapes.deleteSelected(); return; }
    // A chart sheet is its chart: both go.
    if (this.chartSheet) { this.ctx.run('sh.deleteSheet'); return; }
    this.selectedObject = null;
    this.apply(obj.kind === 'chart' ? 'deleteChart' : obj.kind === 'slicer' ? 'slicerDelete' : 'deletePicture', [{ op: obj.kind, sheet: this.sheetIndex, id: obj.id, [obj.kind]: null }]);
  }

  // ───────────────────────── clipboard

  async onCopy(event, cut) {
    if (this.mode !== 'ready') return; // text inside the cell editor: the textarea's own
    event.preventDefault();
    const range = this.range;
    if (!range) return;
    const ranges = this.usedRanges();
    // Several areas go together when they have the same rows or the same columns.
    const oneWay = (a, b) => ranges.every((r) => r[a] === ranges[0][a] && r[b] === ranges[0][b]);
    const below = oneWay('c1', 'c2'); const beside = oneWay('r1', 'r2');
    if (ranges.length > 1 && (cut || (!below && !beside))) { this.ctx.notify('warning', t('sheet.multiCopy')); return; }
    ranges.sort((a, b) => a.r1 - b.r1 || a.c1 - b.c1);
    if (event.clipboardData && ranges.length === 1) {
      const r = ranges[0];
      const r2 = Math.min(r.r2, r.r1 + 4999, (this.sheet.rows || 1) - 1); const c2 = Math.min(r.c2, r.c1 + 199, (this.sheet.cols || 1) - 1);
      const now = Array.from({ length: Math.max(1, r2 - r.r1 + 1) }, (_, i) => Array.from({ length: Math.max(1, c2 - r.c1 + 1) }, (_, j) => this.cell(r.r1 + i, r.c1 + j)?.d ?? '').join('\t')).join('\n');
      event.clipboardData.setData('text/plain', now);
      event.clipboardData.setData('text/html', cellsHtml(this, r) ?? tableHtml(now));
    }
    const texts = await Promise.all(ranges.map((r) => this.ctx.core('sheet.text', { id: this.id, sheet: this.sheetIndex, range: r }).catch(() => '')));
    const text = texts.length === 1 || below ? texts.join('\n') : texts.map((x) => x.split('\n')).reduce((all, x) => all.map((line, i) => `${line}\t${x[i] ?? ''}`)).join('\n');
    this.clip = { sheet: this.sheetIndex, range, cut, text, ...(ranges.length > 1 ? { ranges } : {}) };
    this.draw();
    // The event's own clipboard is closed by now (the text came later): the app writes it, over what went there at once.
    await Promise.resolve(this.ctx.writeText(text, (ranges.length === 1 && cellsHtml(this, ranges[0])) || tableHtml(text))).catch(() => {});
  }

  copy(cut = false) {
    if (this.onShapes || this.shapes?.editing) { this.shapes.copy(cut); return; }
    if (this.mode !== 'ready') { this.rich.clipboard(cut ? 'cut' : 'copy'); return; }
    this.focus();
    this.input.value = '';
    return this.onCopy({ preventDefault() {}, clipboardData: null }, cut);
  }

  async onPaste(event) {
    if (this.mode !== 'ready') return;
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain') ?? '';
    const html = event.clipboardData?.getData('text/html') ?? '';
    const files = [...(event.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (files.length && !text && !diagramIn(html)) { this.ctx.insertPictureFile(files[0]); return; }
    await this.pasteText(text, html);
  }

  async pasteText(text, html = '', what = 'all', transpose = false) {
    if (html.includes('<!--myomnidocs-slide:') && await this.shapes.paste({ text, html })) return;
    if (this.mode !== 'ready') { this.rich.insert(text.replace(/\r?\n$/, '')); return; }
    const range = this.range;
    const at = { r: range.r1, c: range.c1 };
    // Our own copy: formulas and formats come along (cut: they move).
    const plain = (s) => s.replace(/\r\n/g, '\n').replace(/\n$/, '');
    if (this.clip && (plain(text) === plain(this.clip.text) || (!text && !html))) {
      const clip = this.clip;
      const go = async (how) => {
        const ok = await this.apply(clip.cut ? 'cut' : 'paste', [{ op: 'copy', sheet: clip.sheet, from: clip.ranges ?? clip.range, toSheet: this.sheetIndex, to: { ...at, r2: range.r2, c2: range.c2 }, what: how, transpose, cut: clip.cut }]);
        if (ok) { this.sel.ranges = [this.pastedRange(clip, range, transpose)]; if (clip.cut) this.clip = null; this.draw(); this.ctx.refresh(this, 'selection'); }
        return ok;
      };
      if (await go(what) && !clip.cut && what === 'all') offerPaste(this, this.sel.ranges[0], go);
      return;
    }
    if (!text && !html) return;
    // Pictures and diagrams of the other editors stand over the cells.
    const pictures = picturesOnly(html);
    if (pictures.length) { await this.ctx.insertPictures?.(this, pictures); return; }
    const rows = await this.ctx.core('sheet.parseClipboard', { text: html && !text ? html : text, html }).catch(() => text.split(/\r?\n/).filter((l, i, a) => l || i < a.length - 1).map((l) => l.split('\t')));
    if (!rows?.length) return;
    const grid = transpose ? rows[0].map((_, c) => rows.map((row) => row[c] ?? '')) : rows;
    const ok = await this.apply('paste', [{ op: 'setMany', sheet: this.sheetIndex, r: at.r, c: at.c, rows: grid }, ...(html && !transpose ? looksOf(html, this.sheetIndex, at) : [])]);
    if (ok) {
      const inside = html ? htmlBlocks(html).filter((b) => b.type === 'image' && b.src.startsWith('data:')) : [];
      if (inside.length) await this.ctx.insertPictures?.(this, inside, { r: at.r + grid.length, c: at.c });
      this.clip = null;
      this.sel.ranges = [{ r1: at.r, c1: at.c, r2: at.r + grid.length - 1, c2: at.c + Math.max(...grid.map((r) => r.length)) - 1 }];
      this.draw();
      this.ctx.refresh(this, 'selection');
    }
  }

  // ───────────────────────── the rest of the editor interface

  /** Where a copy lands: the selected block when it holds the copied one several times, else once. */
  pastedRange(clip, to, transpose = false) {
    const list = clip.ranges ?? [clip.range];
    const one = (a, b) => [...new Set(list.map((r) => `${r[a]}:${r[b]}`))].reduce((n, x) => { const [p, q] = x.split(':').map(Number); return n + q - p + 1; }, 0);
    let [h, w] = [one('r1', 'r2'), one('c1', 'c2')];
    if (transpose) [h, w] = [w, h];
    const rows = to.r2 - to.r1 + 1; const cols = to.c2 - to.c1 + 1;
    const times = !clip.cut && rows % h === 0 && cols % w === 0;
    return { r1: to.r1, c1: to.c1, r2: to.r1 + (times ? rows : h) - 1, c2: to.c1 + (times ? cols : w) - 1 };
  }

  /** Makes room for the copied cells at the selection and puts them there. */
  insertCopied(way = null) { return this.clip && !this.clip.ranges ? insertCopied(this, this.clip, this.range, way) : Promise.resolve(false); }
  selectRange(range) { selectRange(this, range); }

  setZoom(zoom) {
    this.zoom = Math.max(0.12, Math.min(5, zoom));
    this.geos = [];
    this.updateSpacer();
    this.draw();
    this.placeInput();
    this.placeObjects();
    this.ctx.refresh(this, 'zoom');
  }

  focus() {
    if (this.el.hidden) return;
    if (this.mode === 'ready') this.input.value = '';
    this.input.focus({ preventScroll: true });
  }

  layout() { this.refreshSize(); }

  async bytes(format) {
    // Saving by itself (`quiet`) leaves the cell being typed in alone: it goes in with the next one.
    if (this.mode !== 'ready' && !this.quiet) await this.commitEdit(0, 0, { stay: true });
    await this.shapes?.settled();
    // Base64, like the other editors' bytes(): the app writes it with native.writeBase64.
    // The .xls format has no form for the newer chart kinds: the page draws the pictures that stand for them.
    const chartPictures = format === 'xls' ? await this.chartPictures() : undefined;
    const pictures = format === 'xls' ? await this.plainPictures() : undefined;
    // Linked pictures go into the file as pictures of their ranges, for other programs.
    const cameras = ['xlsx', 'xlsm', 'xlsb', 'ods', 'xls'].includes(format) ? cameraPictures(this) : {};
    return this.ctx.core('sheet.save', { id: this.id, format, ...(chartPictures?.length ? { chartPictures } : {}), ...(pictures?.length ? { pictures } : {}), ...cameras });
  }

  /** PNG versions of the pictures the .xls format has no form for (GIF, SVG, WebP, AVIF): [{ sheet, id, src }]. */
  async plainPictures() {
    const out = [];
    for (const [sheet, s] of (this.book?.sheets ?? []).entries()) {
      for (const p of s.images ?? []) {
        const kind = /^data:image\/(svg|gif|webp|avif)/.exec(p.src ?? '')?.[1];
        const img = kind && p.id ? await loadImage(p.src) : null;
        if (!img) continue;
        const [w, h] = [img.naturalWidth || p.w || 1, img.naturalHeight || p.h || 1];
        const k = Math.min(kind === 'svg' ? 3 : 1, 1600 / Math.max(w, h));
        out.push({ sheet, id: p.id, src: imageCanvas(img, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), null).toDataURL('image/png') });
      }
    }
    return out;
  }

  /** Every chart of the workbook as a PNG picture: [{ sheet, id, src }]. A chart that cannot be drawn is left out. */
  async chartPictures() {
    const out = [];
    const sheets = this.book?.sheets ?? [];
    for (let sheet = 0; sheet < sheets.length; sheet += 1) {
      for (const chart of sheets[sheet].charts ?? []) {
        try {
          const scale = 2;
          const w = Math.max(60, Math.round(chart.w || 0)); const h = Math.max(40, Math.round(chart.h || 0));
          const svg = chartSvg({ ...chart, kind: chart.type ?? chart.kind }, w, h, { background: '#ffffff' });
          const text = svg.includes('xmlns=') ? svg : svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
          const img = new Image();
          img.decoding = 'sync';
          const loaded = new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; });
          img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
          await loaded;
          const canvas = document.createElement('canvas');
          canvas.width = w * scale; canvas.height = h * scale;
          const g = canvas.getContext('2d');
          g.fillStyle = '#ffffff';
          g.fillRect(0, 0, canvas.width, canvas.height);
          g.drawImage(img, 0, 0, canvas.width, canvas.height);
          out.push({ sheet, id: chart.id, src: canvas.toDataURL('image/png') });
        } catch { /* this chart is skipped */ }
      }
    }
    return out;
  }

  destroy() {
    this.resizeObserver?.disconnect();
    this.shapes?.destroy();
    this.paneCopies?.destroy();
    this.onClose?.();
    this.rich.destroy();
    clearTimeout(this.antsTimer);
    const views = VIEWS.get(this.id);
    views?.delete(this);
    // The workbook closes with its last view.
    if (!views?.size) { VIEWS.delete(this.id); this.ctx.core('sheet.close', { id: this.id }).catch(() => {}); }
    this.el.remove();
  }

  /** Text of the whole sheet (search in the start page's recent list, word counts …). */
  selectionInfo() {
    const range = this.sel.ranges[this.sel.ranges.length - 1];
    return { name: rangeName(range), cells: (range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1) };
  }
}

function ordered(a, b, axis) {
  return axis === 'c' ? { c1: Math.min(a, b), c2: Math.max(a, b) } : { r1: Math.min(a, b), r2: Math.max(a, b) };
}

/** A chart or picture without what the core computes (it recomputes them). */
export function stripComputed(obj) {
  const { categories, series, computed, ...rest } = obj;
  void categories; void series; void computed;
  return rest;
}

function tableHtml(tsv) {
  const rows = String(tsv).replace(/\r?\n$/, '').split(/\r?\n/).map((line) => line.split('\t'));
  return `<table>${rows.map((row) => `<tr>${row.map((v) => `<td>${escapeHtml(v)}</td>`).join('')}</tr>`).join('')}</table>`;
}
