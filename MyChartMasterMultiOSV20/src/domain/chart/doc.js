// One open chart (a tab): its data table, its chart description, where it came from, and undo / redo.
// Saved as .mychart (JSON): { format: 'mychart', version: 1, data: table, chart, created, modified }.
// A file can hold several sheets (a workbook): each has its own table, chart, cell extras and undo history. The
// active sheet lives in table / chart / sheet (what the rest of the program reads); the others wait in `pages`.
// Saved with { sheets: [{ name, data, chart, sheet? }], activeSheet } — data / chart at the top are the active sheet's.
import { cloneTable, createTable, inferTypes } from '../data/table.js';
import { CHART_IDS } from './types.js';
import { cloneSheet, hasSheet, normalizeSheet } from '../data/sheet.js';
import { defaultOptions, normalizeChart } from './render.js';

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
  }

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
    this.pages[i] = { name: page.name };
    this.lastMerge = null;
    return true;
  }

  /** A new sheet after the active one (or at `at`), shown at once. */
  addPage({ name, table, chart = {}, sheet = null } = {}, { at = this.activePage + 1, select = true } = {}) {
    const t = table ?? createTable(['Category', 'Value'], []);
    const page = { name: this.uniqueSheetName(name ?? DEFAULT_SHEET), table: t, chart: normalizeChart(chart, t), sheet: normalizeSheet(sheet), undoStack: [], redoStack: [], selection: { row: 0, col: 0, series: null } };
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
    return this.addPage({ name: `${this.pages[i].name} (2)`, table: cloneTable(source.table), chart: JSON.parse(JSON.stringify(source.chart)), sheet: cloneSheet(source.sheet) }, { at: i + 1 });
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

  /** Moves sheet i one place left (-1) or right (+1). */
  movePage(i, direction) {
    const j = i + direction;
    if (!(i >= 0 && i < this.pages.length && j >= 0 && j < this.pages.length)) return false;
    [this.pages[i], this.pages[j]] = [this.pages[j], this.pages[i]];
    if (this.activePage === i) this.activePage = j; else if (this.activePage === j) this.activePage = i;
    this.dirty = true;
    return true;
  }

  /** Every sheet's { name, table, chart, sheet } (the active one as it is now). */
  allPages() {
    return this.pages.map((p, i) => (i === this.activePage ? { name: p.name, table: this.table, chart: this.chart, sheet: this.sheet } : { name: p.name, table: p.table, chart: p.chart, sheet: p.sheet ?? null }));
  }

  snapshot() {
    return { table: cloneTable(this.table), chart: JSON.parse(JSON.stringify(this.chart)), sheet: cloneSheet(this.sheet) };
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
    this.dirty = true;
    this.lastMerge = null;
    return true;
  }

  toJSON() {
    const many = this.pages.length > 1 || this.pages[0].name !== DEFAULT_SHEET;
    const sheets = many ? this.allPages().map((p) => ({ name: p.name, chart: p.chart, data: p.table, ...(hasSheet(p.sheet) ? { sheet: p.sheet } : {}) })) : null;
    return { format: 'mychart', version: 1, app: 'MyChartMaster', created: this.created, modified: new Date().toISOString(), chart: this.chart, data: this.table, ...(hasSheet(this.sheet) ? { sheet: this.sheet } : {}), ...(sheets ? { sheets, activeSheet: this.activePage } : {}) };
  }

  serialize() {
    return `${JSON.stringify(this.toJSON(), null, 1)}\n`;
  }

  static fromJSON(json, { name, path = null, handle = null } = {}) {
    const raw = typeof json === 'string' ? JSON.parse(json) : json;
    if (!raw || raw.format !== 'mychart' || !raw.data) throw new Error('import.notChart');
    const sheets = Array.isArray(raw.sheets) ? raw.sheets.filter((s) => s && s.data) : [];
    if (sheets.length) {
      const doc = ChartDoc.fromSheets(sheets.map((s) => ({ name: s.name, table: savedTable(s.data), chart: s.chart ?? {}, sheet: s.sheet })), { name, path, handle, active: raw.activeSheet });
      if (raw.created) doc.created = raw.created;
      doc.dirty = false;
      return doc;
    }
    const doc = new ChartDoc({ name, path, handle, table: savedTable(raw.data), chart: raw.chart ?? {} });
    if (raw.created) doc.created = raw.created;
    doc.sheet = normalizeSheet(raw.sheet);
    return doc;
  }

  /** A document of several sheets ([{ name, table, chart, sheet }]); `active` is shown first. */
  static fromSheets(list, { name, path = null, handle = null, active = 0, sample = null } = {}) {
    const [first, ...rest] = list;
    const doc = new ChartDoc({ name, path, handle, table: first.table, chart: first.chart ?? {}, sample });
    doc.sheet = normalizeSheet(first.sheet);
    doc.pages[0].name = cleanSheetName(first.name) || DEFAULT_SHEET;
    rest.forEach((s, k) => doc.addPage(s, { at: k + 1, select: false }));
    doc.selectPage(Math.max(0, Math.min(doc.pages.length - 1, Number(active) || 0)));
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
