// One open chart (a tab): its data table, its chart description, where it came from, and undo / redo.
// Saved as .mychart (JSON): { format: 'mychart', version: 1, data: table, chart, created, modified }.
// A file can hold several sheets (a workbook): each has its own table, chart, cell extras and undo history. The
// active sheet lives in table / chart / sheet (what the rest of the program reads); the others wait in `pages`.
// Saved with { sheets: [{ name, data, chart, sheet? }], activeSheet } — data / chart at the top are the active sheet's.
import { cloneTable, createTable, inferTypes } from '../data/table.js';
import { CHART_IDS } from './types.js';
import { cloneSheet, hasFormulas, hasSheet, normalizeSheet, recalcTable, sheetCells } from '../data/sheet.js';
import { defaultOptions, normalizeChart } from './render.js';
import { renameInFormula } from '../data/sheet-tables.js';

let nextId = 1;
const UNDO_MAX = 200;
export const DEFAULT_SHEET = 'Sheet1';

/** A sheet name as spreadsheets allow it: no \\ / ? * [ ] :, at most 31 characters. */
export const cleanSheetName = (name) => String(name ?? '').replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31);

/** A saved table: the types found again, the saved ones winning where they were set (codes kept as text…). */
function savedTable(data) {
  const table = inferTypes(createTable(data.columns ?? [], data.rows ?? []));
  (data.columns ?? []).forEach((c, i) => { if (c?.type && table.columns[i]) table.columns[i].type = c.type; });
  return table;
}

const TAB_COLOR_RE = /^#[0-9a-f]{6}$/i;

const BOOK_KEYS = ['model', 'macros', 'queries', 'protect', 'changes', 'track', 'shared', 'views', 'map3d', 'fileModel', 'theme', 'props', 'links'];
/** Workbook parts cleaned up: known keys only (plain JSON); null when there is nothing. */
export function cleanBook(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const k of BOOK_KEYS) {
    const v = raw[k];
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
    // Each part has one shape: the macro module is text, the queries a list, the rest objects.
    const ok = k === 'macros' ? typeof v === 'string' : k === 'queries' || k === 'links' ? Array.isArray(v) : typeof v === 'object' && !Array.isArray(v);
    if (ok) out[k] = JSON.parse(JSON.stringify(v));
  }
  return Object.keys(out).length ? out : null;
}

export class ChartDoc {
  constructor({ name = 'chart.mychart', path = null, handle = null, table, chart = {}, sample = null } = {}) {
    this.id = `chart-${nextId++}`;
    this.name = name;
    this.path = path;
    this.handle = handle;
    this.sample = sample;
    this.table = table ?? createTable(['Category', 'Value'], []);
    this.chart = normalizeChart(chart, this.table);
    /** Formulas, cell formats and column widths of the data window (domain/data/sheet.js), or null. */
    this.sheet = null;
    this.dirty = false;
    this.undoStack = [];
    this.redoStack = [];
    this.selection = { row: 0, col: 0, series: null };
    this.created = new Date().toISOString();
    /** The sheets: the active one holds only its name (its state is in this object), the others all of theirs. */
    this.pages = [{ name: DEFAULT_SHEET }];
    this.activePage = 0;
    /** The workbook's own parts (not of one sheet): data model, macros, queries, structure protection, change history, sharing — or null. */
    this.book = null;
  }

  /** New workbook parts (one undo step). */
  setBook(book) {
    this.remember();
    this.book = cleanBook(book);
    this.dirty = true;
  }
  /** Structure protection (Review › Protect workbook): no sheet added, removed, renamed, moved, hidden or coloured. */
  structureLocked() { return Boolean(this.book?.protect?.structure); }

  // ── sheets (a workbook in one file)

  sheetNames() { return this.pages.map((p) => p.name); }

  /** A name no other sheet has: the base, else the base with a number. */
  uniqueSheetName(base = 'Sheet') {
    const names = new Set(this.pages.map((p) => p.name.toLowerCase()));
    const clean = cleanSheetName(base) || 'Sheet';
    if (!names.has(clean.toLowerCase())) return clean;
    const stem = clean.replace(/\s*\(?\d+\)?$/, '') || 'Sheet';
    for (let n = 2; ; n++) { const name = `${stem}${/\d$/.test(stem) ? ' ' : ''}${n}`; if (!names.has(name.toLowerCase())) return name; }
  }

  /** The active sheet's state put back into its page (before another sheet is shown or the file is saved). */
  stashPage() {
    const page = this.pages[this.activePage];
    Object.assign(page, { table: this.table, chart: this.chart, sheet: this.sheet, undoStack: this.undoStack, redoStack: this.redoStack, selection: this.selection });
    return page;
  }

  /** Shows sheet i: its table, chart and undo history. */
  selectPage(i) {
    if (!(i >= 0 && i < this.pages.length) || i === this.activePage) return false;
    this.stashPage();
    this.activePage = i;
    const page = this.pages[i];
    this.table = page.table;
    this.chart = normalizeChart(page.chart, this.table);
    this.sheet = page.sheet ?? null;
    this.undoStack = page.undoStack ?? [];
    this.redoStack = page.redoStack ?? [];
    this.selection = page.selection ?? { row: 0, col: 0, series: null };
    this.pages[i] = { name: page.name, ...(page.color ? { color: page.color } : {}), ...(page.hidden ? { hidden: true } : {}) };
    this.lastMerge = null;
    // Formulas reading other sheets ("Sheet2!B3") see what changed there while this sheet waited.
    if (hasFormulas(this.sheet)) this.table = recalcTable(this.table, this.sheet);
    return true;
  }

  /** Sheet `name`'s cells (row 0: the names), as formulas of the other sheets read them; null when there is none. */
  bookRows(name) {
    const key = String(name ?? '').toUpperCase();
    const i = this.pages.findIndex((p) => p.name.toUpperCase() === key);
    if (i < 0) return null;
    const table = i === this.activePage ? this.table : this.pages[i].table;
    return table ? sheetCells(table) : null;
  }
  /** Every sheet's tables (Insert › Table), each with its sheet's name (for table references in formulas). */
  allTables() {
    return this.pages.flatMap((p, i) => ((i === this.activePage ? this.sheet : p.sheet)?.tables ?? []).map((t) => ({ ...t, sheet: p.name })));
  }
  /** The cells of every sheet but the shown one, by upper-case name (for the data window's formulas). */
  otherSheets() {
    const out = {};
    this.pages.forEach((p, i) => { if (i !== this.activePage && p.table) out[p.name.toUpperCase()] = sheetCells(p.table); });
    return out;
  }

  /** A new sheet after the active one (or at `at`), shown at once. */
  addPage({ name, table, chart = {}, sheet = null, color = null, hidden = false } = {}, { at = this.activePage + 1, select = true } = {}) {
    const t = table ?? createTable(['Category', 'Value'], []);
    const page = { name: this.uniqueSheetName(name ?? DEFAULT_SHEET), table: t, chart: normalizeChart(chart, t), sheet: normalizeSheet(sheet), undoStack: [], redoStack: [], selection: { row: 0, col: 0, series: null }, ...(TAB_COLOR_RE.test(color ?? '') ? { color } : {}), ...(hidden ? { hidden: true } : {}) };
    const where = Math.max(0, Math.min(this.pages.length, at));
    this.pages.splice(where, 0, page);
    if (where <= this.activePage) this.activePage += 1;
    if (select) this.selectPage(where);
    this.dirty = true;
    return where;
  }

  /** A copy of sheet i (its table, chart and extras) right after it. */
  duplicatePage(i = this.activePage) {
    const source = i === this.activePage ? { table: this.table, chart: this.chart, sheet: this.sheet } : this.pages[i];
    if (!source) return -1;
    return this.addPage({ name: `${this.pages[i].name} (2)`, table: cloneTable(source.table), chart: JSON.parse(JSON.stringify(source.chart)), sheet: cloneSheet(source.sheet), color: this.pages[i].color ?? null }, { at: i + 1 });
  }

  /** Removes sheet i (never the last one); its neighbour is shown when it was the active one. */
  removePage(i = this.activePage) {
    if (this.pages.length < 2 || !(i >= 0 && i < this.pages.length)) return false;
    if (i === this.activePage) this.selectPage(i > 0 ? i - 1 : 1);
    this.pages.splice(i, 1);
    if (i < this.activePage) this.activePage -= 1;
    this.dirty = true;
    return true;
  }

  renamePage(i, name) {
    const page = this.pages[i];
    const clean = cleanSheetName(name);
    if (!page || !clean || clean === page.name) return false;
    if (this.pages.some((p, k) => k !== i && p.name.toLowerCase() === clean.toLowerCase())) return false;
    page.name = clean;
    this.dirty = true;
    return true;
  }

  /** A table renamed on the shown sheet: the other sheets' formulas that read it take the new name. */
  renameTableElsewhere(from, to) {
    let n = 0;
    this.pages.forEach((page, i) => {
      if (i === this.activePage || !page.sheet?.formulas) return;
      for (const [k, f] of Object.entries(page.sheet.formulas)) { const g = renameInFormula(f, from, to); if (g !== f) { page.sheet.formulas[k] = g; n++; } }
    });
    if (n) this.dirty = true;
    return n;
  }

  /** Moves sheet i one place left (-1) or right (+1). */
  movePage(i, direction) {
    const j = i + direction;
    if (!(i >= 0 && i < this.pages.length && j >= 0 && j < this.pages.length)) return false;
    [this.pages[i], this.pages[j]] = [this.pages[j], this.pages[i]];
    if (this.activePage === i) this.activePage = j; else if (this.activePage === j) this.activePage = i;
    this.dirty = true;
    return true;
  }

  /** Every sheet's { name, table, chart, sheet, color?, hidden? } (the active one as it is now). */
  allPages() {
    const meta = (p) => ({ ...(p.color ? { color: p.color } : {}), ...(p.hidden ? { hidden: true } : {}) });
    return this.pages.map((p, i) => (i === this.activePage ? { name: p.name, table: this.table, chart: this.chart, sheet: this.sheet, ...meta(p) } : { name: p.name, table: p.table, chart: p.chart, sheet: p.sheet ?? null, ...meta(p) }));
  }

  /**
   * Every sheet at once, as a macro left them (one undo step on the shown sheet): `list` = [{ name, from, table, sheet,
   * color?, hidden? }] in their new order, `from` the index the sheet had (null: a new sheet, which gets a column
   * chart); a sheet not in the list is gone. `active`: the sheet shown after.
   */
  setPages(list, active = 0) {
    if (!Array.isArray(list) || !list.length) return false;
    this.remember();
    this.stashPage();
    const old = this.pages;
    this.pages = list.map((p) => {
      const base = p.from != null && old[p.from] ? { ...old[p.from] } : { undoStack: [], redoStack: [], selection: { row: 0, col: 0, series: null }, chart: { type: 'column', title: p.name } };
      delete base.color; delete base.hidden;
      const table = p.table ?? base.table ?? createTable(['Category', 'Value'], []);
      return { ...base, name: cleanSheetName(p.name) || DEFAULT_SHEET, table, chart: normalizeChart(base.chart, table), sheet: p.sheet !== undefined ? normalizeSheet(p.sheet) : base.sheet ?? null, ...(TAB_COLOR_RE.test(p.color ?? '') ? { color: p.color } : {}), ...(p.hidden ? { hidden: true } : {}) };
    });
    let i = Math.max(0, Math.min(this.pages.length - 1, Number(active) || 0));
    if (this.pages[i].hidden) i = Math.max(0, this.pages.findIndex((p) => !p.hidden));
    if (this.pages[i].hidden) delete this.pages[i].hidden;
    const page = this.pages[i];
    this.activePage = i;
    this.table = page.table;
    this.chart = page.chart;
    this.sheet = page.sheet ?? null;
    // The shown sheet keeps its history (the step just remembered is in the one of the sheet that was shown).
    this.undoStack = page.undoStack ?? [];
    this.redoStack = [];
    this.selection = page.selection ?? { row: 0, col: 0, series: null };
    this.pages[i] = { name: page.name, ...(page.color ? { color: page.color } : {}) };
    this.lastMerge = null;
    this.dirty = true;
    return true;
  }

  /** The tab bar's view of the sheets: { names, active, colors, hidden }. */
  sheetTabs() {
    return { names: this.sheetNames(), active: this.activePage, colors: this.pages.map((p) => p.color ?? null), hidden: this.pages.map((p) => Boolean(p.hidden)) };
  }

  /** A sheet tab's colour ('#rrggbb', or null for none). */
  setPageColor(i, color) {
    const page = this.pages[i];
    if (!page) return false;
    if (color && TAB_COLOR_RE.test(color)) page.color = color; else delete page.color;
    this.dirty = true;
    return true;
  }

  /** Hides (or shows) sheet i. The last visible sheet cannot be hidden; hiding the shown sheet shows a neighbour. */
  setPageHidden(i, hidden) {
    const page = this.pages[i];
    if (!page) return false;
    if (hidden) {
      const visible = this.pages.filter((p) => !p.hidden).length;
      if (page.hidden || visible < 2) return false;
      if (i === this.activePage) {
        const order = [...this.pages.keys()].filter((k) => k !== i && !this.pages[k].hidden);
        const next = order.find((k) => k > i) ?? order[order.length - 1];
        this.selectPage(next);
      }
      this.pages[i].hidden = true;
    } else {
      if (!page.hidden) return false;
      delete page.hidden;
    }
    this.dirty = true;
    return true;
  }

  /** The sheets that are hidden (their indices). */
  hiddenPages() { return this.pages.map((p, i) => (p.hidden ? i : -1)).filter((i) => i >= 0); }

  snapshot() {
    return { table: cloneTable(this.table), chart: JSON.parse(JSON.stringify(this.chart)), sheet: cloneSheet(this.sheet), book: this.book ? JSON.parse(JSON.stringify(this.book)) : null };
  }

  /** Records the state before a change (call before changing). `merge`: a run of the same edit is one undo step. */
  remember(merge = null) {
    const now = Date.now();
    if (merge && this.lastMerge === merge && now - this.lastAt < 1200) { this.lastAt = now; return; }
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > UNDO_MAX) this.undoStack.shift();
    this.redoStack = [];
    this.lastMerge = merge;
    this.lastAt = now;
  }

  /** `sheet`: the new sheet extras (formulas, formats, widths); left out, they stay as they were. */
  setTable(table, { merge = null, sheet } = {}) {
    this.remember(merge);
    this.table = table;
    if (sheet !== undefined) this.sheet = normalizeSheet(sheet);
    // The mapping stays where it still fits the new columns.
    this.chart = normalizeChart(this.chart, this.table);
    this.dirty = true;
  }

  setChart(patch, { merge = null } = {}) {
    this.remember(merge);
    const options = patch.options ? { ...this.chart.options, ...patch.options } : this.chart.options;
    const mapping = patch.mapping ? { ...this.chart.mapping, ...patch.mapping } : this.chart.mapping;
    this.chart = normalizeChart({ ...this.chart, ...patch, options, mapping }, this.table);
    this.dirty = true;
  }

  /**
   * Which part of the table the chart reads (`dataRange`: { r0, r1, c0, c1 } or null) and how (`seriesIn`: 'columns'
   * or 'rows'). The column roles are found again for the new view; hidden series and mixed kinds start over.
   */
  setDataView(patch) {
    this.remember();
    const options = { ...this.chart.options, hidden: [], seriesTypes: {}, seriesAxis: {} };
    this.chart = normalizeChart({ ...this.chart, ...patch, mapping: null, options }, this.table);
    this.dirty = true;
  }

  /** Another chart type: the mapping is made again from the data (keeping what fits). */
  setType(type) {
    if (!CHART_IDS.includes(type) || type === this.chart.type) return false;
    this.remember();
    const keep = { category: this.chart.mapping.category, values: this.chart.mapping.values };
    this.chart = normalizeChart({ ...this.chart, type, mapping: keep, options: { ...this.chart.options, hidden: [] } }, this.table);
    this.dirty = true;
    return true;
  }

  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }

  undo() {
    const state = this.undoStack.pop();
    if (!state) return false;
    this.redoStack.push(this.snapshot());
    this.table = state.table;
    this.chart = state.chart;
    this.sheet = state.sheet ?? null;
    if (state.book !== undefined) this.book = state.book;
    this.dirty = true;
    this.lastMerge = null;
    return true;
  }

  redo() {
    const state = this.redoStack.pop();
    if (!state) return false;
    this.undoStack.push(this.snapshot());
    this.table = state.table;
    this.chart = state.chart;
    this.sheet = state.sheet ?? null;
    if (state.book !== undefined) this.book = state.book;
    this.dirty = true;
    this.lastMerge = null;
    return true;
  }

  toJSON() {
    const many = this.pages.length > 1 || this.pages[0].name !== DEFAULT_SHEET;
    const sheets = many || this.pages.some((p) => p.color || p.hidden) ? this.allPages().map((p) => ({ name: p.name, chart: p.chart, data: p.table, ...(hasSheet(p.sheet) ? { sheet: p.sheet } : {}), ...(p.color ? { color: p.color } : {}), ...(p.hidden ? { hidden: true } : {}) })) : null;
    return { format: 'mychart', version: 1, app: 'MyOfficeWorks', created: this.created, modified: new Date().toISOString(), chart: this.chart, data: this.table, ...(hasSheet(this.sheet) ? { sheet: this.sheet } : {}), ...(sheets ? { sheets, activeSheet: this.activePage } : {}), ...(this.book ? { book: this.book } : {}) };
  }

  serialize() {
    return `${JSON.stringify(this.toJSON(), null, 1)}\n`;
  }

  static fromJSON(json, { name, path = null, handle = null } = {}) {
    const raw = typeof json === 'string' ? JSON.parse(json) : json;
    if (!raw || raw.format !== 'mychart' || !raw.data) throw new Error('import.notChart');
    const sheets = Array.isArray(raw.sheets) ? raw.sheets.filter((s) => s && s.data) : [];
    if (sheets.length) {
      const doc = ChartDoc.fromSheets(sheets.map((s) => ({ name: s.name, table: savedTable(s.data), chart: s.chart ?? {}, sheet: s.sheet, color: s.color ?? null, hidden: Boolean(s.hidden) })), { name, path, handle, active: raw.activeSheet });
      if (raw.created) doc.created = raw.created;
      doc.book = cleanBook(raw.book);
      doc.dirty = false;
      return doc;
    }
    const doc = new ChartDoc({ name, path, handle, table: savedTable(raw.data), chart: raw.chart ?? {} });
    if (raw.created) doc.created = raw.created;
    doc.sheet = normalizeSheet(raw.sheet);
    doc.book = cleanBook(raw.book);
    return doc;
  }

  /** A document of several sheets ([{ name, table, chart, sheet }]); `active` is shown first. */
  static fromSheets(list, { name, path = null, handle = null, active = 0, sample = null } = {}) {
    const [first, ...rest] = list;
    const doc = new ChartDoc({ name, path, handle, table: first.table, chart: first.chart ?? {}, sample });
    doc.sheet = normalizeSheet(first.sheet);
    doc.pages[0].name = cleanSheetName(first.name) || DEFAULT_SHEET;
    if (TAB_COLOR_RE.test(first.color ?? '')) doc.pages[0].color = first.color;
    if (first.hidden && list.some((s, k) => k > 0 && !s.hidden)) doc.pages[0].hidden = true;
    rest.forEach((s, k) => doc.addPage(s, { at: k + 1, select: false }));
    let show = Math.max(0, Math.min(doc.pages.length - 1, Number(active) || 0));
    if (doc.pages[show]?.hidden) show = Math.max(0, doc.pages.findIndex((pg) => !pg.hidden));
    doc.selectPage(show);
    return doc;
  }
}

/** Options a chart gets when it is made new (Settings › Charts). */
export function newChartOptions(settings = {}) {
  return {
    ...defaultOptions(),
    chartTheme: settings.chartTheme ?? 'classic',
    palette: settings.chartPalette ?? 'vivid',
    background: settings.chartBackground ?? 'theme',
    legend: settings.chartLegend ?? 'bottom',
    dataLabels: Boolean(settings.chartDataLabels),
    barRadius: settings.chartRounded ?? 4,
    fontFamily: settings.chartFont ?? '',
    width: settings.chartWidth ?? 1024,
    height: settings.chartHeight ?? 640,
  };
}
