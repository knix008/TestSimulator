// The table as a spreadsheet (the data window, src/sheet.js): rows of cells where row 0 holds the column names
// (the spreadsheet's row 1) and row r + 1 the table's row r. Beside the values a chart keeps its sheet extras in
// `doc.sheet` = { formulas: { "r,c": "=…" }, formats: { "r,c": { b, i, u, s, align, fmt, dec, color, fill } },
// widths: { c: px } } — saved in .mychart and in .xlsx. More spreadsheet tools lives beside them (all optional):
// merges [{ r0, c0, r1, c1 }], heights { r: px }, hiddenRows { r: true }, hiddenCols { c: true }, notes { "r,c": text },
// links { "r,c": url }, valid [{ box, type, op, a, b, list, strict, msg, prompt }] (data validation),
// names { NAME: "A1:B9" | "0.1" } (defined names), freeze { rows, cols } and protect { on, password }.
// Pure functions, no DOM.
import { cellText, columnLetter, createTable, maxOf, normalizeCell, parseNumber, uniqueNames } from './table.js';
import { adjustFormula, isFormula, isValidName, recalc as recalcFormulas, shiftFormula } from './formula.js';

/** Recalculates with the sheet's defined names. */
/**
 * Calculates the sheet's formulas over its cells. Arrays that spill are remembered on the sheet (`spills`) so the
 * next calculation can clear what they wrote; `s` is changed in place (callers pass their own copy).
 */
export function recalcSheet(cells, s, { force = false } = {}) {
  const out = recalcFormulas(cells, s?.formulas ?? {}, s?.names, { spills: s?.spills, iterate: s?.calc?.iterate ? { max: s.calc.max ?? 100, change: s.calc.change ?? 0.001 } : null });
  // Manual calculation (Formulas › Calculation options): formula cells keep what they showed until F9 (force);
  // a formula typed just now (its cell still empty) is worked out at once.
  if (s?.calc?.manual && !force) {
    for (const key of Object.keys(s.formulas ?? {})) {
      const [r, c] = splitKey(key);
      const old = cells[r]?.[c];
      if (old != null && old !== '' && out[r]) out[r][c] = old;
    }
  }
  if (s && out.spills !== undefined) { if (Object.keys(out.spills).length) s.spills = out.spills; else delete s.spills; }
  return out;
}

export const emptySheet = () => ({ formulas: {}, formats: {}, widths: {} });
export const cellKey = (r, c) => `${r},${c}`;
export const splitKey = (key) => key.split(',').map(Number);

/** A sheet description cleaned up (unknown keys dropped, bad entries gone); null when there is nothing in it. */
export function normalizeSheet(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = emptySheet();
  const valid = (key) => /^\d+,\d+$/.test(key);
  for (const [k, v] of Object.entries(raw.formulas ?? {})) if (valid(k) && isFormula(v)) out.formulas[k] = v;
  for (const [k, v] of Object.entries(raw.formats ?? {})) if (valid(k) && v && typeof v === 'object' && Object.keys(v).length) out.formats[k] = { ...v };
  for (const [k, v] of Object.entries(raw.widths ?? {})) if (/^\d+$/.test(k) && Number(v) >= 24 && Number(v) <= 1200) out.widths[k] = Math.round(Number(v));
  const box = (b) => b && [b.r0, b.c0, b.r1, b.c1].every((n) => Number.isInteger(n) && n >= 0) && b.r1 >= b.r0 && b.c1 >= b.c0;
  const merges = (Array.isArray(raw.merges) ? raw.merges : []).filter(box).filter((b) => b.r1 > b.r0 || b.c1 > b.c0).map(({ r0, c0, r1, c1 }) => ({ r0, c0, r1, c1 }));
  if (merges.length) out.merges = merges;
  const heights = Object.fromEntries(Object.entries(raw.heights ?? {}).filter(([k, v]) => /^\d+$/.test(k) && Number(v) >= 8 && Number(v) <= 600).map(([k, v]) => [k, Math.round(Number(v))]));
  if (Object.keys(heights).length) out.heights = heights;
  for (const key of ['hiddenRows', 'hiddenCols']) {
    const set = Object.fromEntries(Object.entries(raw[key] ?? {}).filter(([k, v]) => /^\d+$/.test(k) && v).map(([k]) => [k, true]));
    if (Object.keys(set).length) out[key] = set;
  }
  for (const key of ['notes', 'links']) {
    const map = Object.fromEntries(Object.entries(raw[key] ?? {}).filter(([k, v]) => valid(k) && typeof v === 'string' && v !== ''));
    if (Object.keys(map).length) out[key] = map;
  }
  const rules = (Array.isArray(raw.valid) ? raw.valid : []).filter((v) => v && box(v.box) && VALID_TYPES.includes(v.type)).map((v) => ({ ...v, box: { ...v.box } }));
  if (rules.length) out.valid = rules;
  const names = Object.fromEntries(Object.entries(raw.names ?? {}).filter(([k, v]) => isValidName(k) && typeof v === 'string' && v.trim() !== ''));
  if (Object.keys(names).length) out.names = names;
  if (raw.freeze && (Number(raw.freeze.rows) > 0 || Number(raw.freeze.cols) > 0)) out.freeze = { rows: Math.max(0, Math.trunc(Number(raw.freeze.rows) || 0)), cols: Math.max(0, Math.trunc(Number(raw.freeze.cols) || 0)) };
  else if (raw.freeze && raw.freeze.none) out.freeze = { rows: 0, cols: 0, none: true };
  // Arrays that spilled last time: { "r,c": { h, w, v } }.
  const spills = Object.fromEntries(Object.entries(raw.spills ?? {}).filter(([k, v]) => valid(k) && v && Number.isInteger(v.h) && Number.isInteger(v.w) && v.h > 0 && v.w > 0 && Array.isArray(v.v)).map(([k, v]) => [k, { h: v.h, w: v.w, v: v.v.map((row) => (Array.isArray(row) ? [...row] : [])) }]));
  if (Object.keys(spills).length) out.spills = spills;
  // Outline groups (Data › Group): { rows: [[a, b]], cols: [[a, b]] }.
  const outline = {};
  for (const key of ['rows', 'cols']) {
    const list = (Array.isArray(raw.outline?.[key]) ? raw.outline[key] : []).filter((g) => Array.isArray(g) && Number.isInteger(g[0]) && Number.isInteger(g[1]) && g[0] >= 0 && g[1] >= g[0]).map((g) => [g[0], g[1]]);
    if (list.length) outline[key] = list;
  }
  if (Object.keys(outline).length) out.outline = outline;
  // Calculation options: manual, and iterative calculation (loops worked out up to `max` times, until `change`).
  if (raw.calc?.manual || raw.calc?.iterate) {
    out.calc = { ...(raw.calc.manual ? { manual: true } : {}), ...(raw.calc.iterate ? { iterate: true, max: Math.max(1, Math.min(32767, Math.trunc(Number(raw.calc.max) || 100))), change: Math.max(0, Number(raw.calc.change) || 0.001) } : {}) };
  }
  // What-If scenarios, sparklines, pictures and shapes, the print area and the rows printed on every page.
  const scenarios = (Array.isArray(raw.scenarios) ? raw.scenarios : []).filter((x) => x && typeof x.name === 'string' && x.name.trim() && box(x.box) && Array.isArray(x.values)).map((x) => ({ name: x.name.trim(), box: { r0: x.box.r0, c0: x.box.c0, r1: x.box.r1, c1: x.box.c1 }, values: x.values.map((row) => (Array.isArray(row) ? [...row] : [])), ...(x.comment ? { comment: String(x.comment) } : {}) }));
  if (scenarios.length) out.scenarios = scenarios;
  const sparks = Object.fromEntries(Object.entries(raw.sparks ?? {}).filter(([k, v]) => valid(k) && v && typeof v.src === 'string' && ['line', 'column', 'winloss'].includes(v.type)).map(([k, v]) => [k, { src: v.src, type: v.type, ...(v.color ? { color: String(v.color) } : {}) }]));
  if (Object.keys(sparks).length) out.sparks = sparks;
  // Form controls and charts keep their settings (linked cell, input range, limits, macro, chart type and source);
  // Diagram graphics, art text, ink, signature lines, embedded files and 3D models theirs (OBJECT_PROPS).
  const CONTROL_KEYS = ['link', 'range', 'min', 'max', 'step', 'page', 'value', 'macro', 'chart', 'src2', 'checked', 'title', ...OBJECT_PROPS];
  const objects = (Array.isArray(raw.objects) ? raw.objects : []).filter((o) => o && OBJECT_KINDS.includes(o.kind) && [o.r, o.c].every((n) => Number.isInteger(n) && n >= 0) && Number(o.w) > 0 && Number(o.h) > 0)
    .map((o) => ({ id: String(o.id ?? Math.random().toString(36).slice(2)), kind: o.kind, r: o.r, c: o.c, dx: Number(o.dx) || 0, dy: Number(o.dy) || 0, w: Number(o.w), h: Number(o.h), ...(o.src ? { src: String(o.src) } : {}), ...(o.text ? { text: String(o.text) } : {}), ...(o.fill ? { fill: String(o.fill) } : {}), ...(o.stroke ? { stroke: String(o.stroke) } : {}), ...(o.alt ? { alt: String(o.alt) } : {}),
      ...Object.fromEntries(CONTROL_KEYS.filter((k) => o[k] != null && o[k] !== '').map((k) => [k, typeof o[k] === 'object' ? JSON.parse(JSON.stringify(o[k])) : o[k]])) }));
  if (objects.length) out.objects = objects;
  // Review › Allow Edit Ranges ({ title, box, password }) and Page Layout › Background (a picture's data URL).
  const editRanges = (Array.isArray(raw.editRanges) ? raw.editRanges : []).filter((x) => x && typeof x.title === 'string' && x.title.trim() && box(x.box)).map((x) => ({ title: x.title.trim(), box: { r0: x.box.r0, c0: x.box.c0, r1: x.box.r1, c1: x.box.c1 }, ...(x.password ? { password: String(x.password) } : {}) }));
  if (editRanges.length) out.editRanges = editRanges;
  if (typeof raw.background === 'string' && /^data:image\//.test(raw.background)) out.background = raw.background;
  if (box(raw.printArea)) out.printArea = { r0: raw.printArea.r0, c0: raw.printArea.c0, r1: raw.printArea.r1, c1: raw.printArea.c1 };
  // Print titles: rows repeated at the top of each page, columns at the left ({ rows: [a, b] | null, cols: … }).
  if (raw.printTitles && typeof raw.printTitles === 'object') {
    const span = (x) => (Array.isArray(x) && Number.isInteger(x[0]) && Number.isInteger(x[1]) && x[0] >= 0 && x[1] >= x[0] ? [x[0], x[1]] : null);
    const rows = span(raw.printTitles.rows);
    const cols = span(raw.printTitles.cols);
    if (rows || cols) out.printTitles = { rows, cols };
  }
  if (raw.protect?.on) out.protect = { on: true, ...(raw.protect.password ? { password: String(raw.protect.password) } : {}) };
  // Page setup, manual page breaks, custom views, comment threads, slicers, linked data types and a split window.
  if (raw.pageSetup && typeof raw.pageSetup === 'object') out.pageSetup = JSON.parse(JSON.stringify(raw.pageSetup));
  if (raw.pageBreaks && typeof raw.pageBreaks === 'object') {
    const list = (x) => [...new Set((Array.isArray(x) ? x : []).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
    const pb = { rows: list(raw.pageBreaks.rows), cols: list(raw.pageBreaks.cols) };
    if (pb.rows.length || pb.cols.length) out.pageBreaks = pb;
  }
  const views = (Array.isArray(raw.views) ? raw.views : []).filter((v) => v && typeof v.name === 'string' && v.name.trim()).map((v) => JSON.parse(JSON.stringify(v)));
  if (views.length) out.views = views;
  const threads = Object.fromEntries(Object.entries(raw.threads ?? {}).filter(([k, v]) => valid(k) && Array.isArray(v) && v.length).map(([k, v]) => [k, v.filter((m) => m && typeof m.text === 'string').map((m) => ({ ...m }))]).filter(([, v]) => v.length));
  if (Object.keys(threads).length) out.threads = threads;
  const slicers = (Array.isArray(raw.slicers) ? raw.slicers : []).filter((x) => x && box(x.box) && Number.isInteger(x.col) && ['slicer', 'timeline'].includes(x.kind)).map((x) => JSON.parse(JSON.stringify(x)));
  if (slicers.length) out.slicers = slicers;
  const types = Object.fromEntries(Object.entries(raw.types ?? {}).filter(([k, v]) => valid(k) && v && typeof v.kind === 'string').map(([k, v]) => [k, JSON.parse(JSON.stringify(v))]));
  if (Object.keys(types).length) out.types = types;
  // Tables (Insert › Table): a name, a box whose first row holds the column names, and its options.
  const seenTables = new Set();
  const tables = (Array.isArray(raw.tables) ? raw.tables : []).filter((t) => t && typeof t.name === 'string' && isValidName(t.name) && box(t) && (t.r1 > t.r0 || t.header === false) && !seenTables.has(t.name.toUpperCase()) && seenTables.add(t.name.toUpperCase()))
    .map((t) => ({ name: t.name, r0: t.r0, c0: t.c0, r1: t.r1, c1: t.c1, style: typeof t.style === 'string' ? t.style : 'blue', totals: Boolean(t.totals), banded: t.banded !== false, filter: t.filter !== false,
      ...(t.bandedCols ? { bandedCols: true } : {}), ...(t.firstCol ? { firstCol: true } : {}), ...(t.lastCol ? { lastCol: true } : {}), ...(t.totalFns && typeof t.totalFns === 'object' ? { totalFns: { ...t.totalFns } } : {}), ...(t.header === false ? { header: false, columns: (Array.isArray(t.columns) ? t.columns : []).map(String) } : {}) }));
  if (tables.length) out.tables = tables;
  if (raw.split && (Number(raw.split.rows) > 0 || Number(raw.split.cols) > 0)) out.split = { rows: Math.max(0, Math.trunc(Number(raw.split.rows) || 0)), cols: Math.max(0, Math.trunc(Number(raw.split.cols) || 0)), top: Math.max(0, Math.trunc(Number(raw.split.top) || 0)), left: Math.max(0, Math.trunc(Number(raw.split.left) || 0)) };
  return hasSheet(out) ? out : null;
}

/** Data validation kinds (Data › Data validation). */
export const VALID_TYPES = ['list', 'whole', 'decimal', 'date', 'textLength', 'custom'];
export const VALID_OPS = ['between', 'notBetween', 'eq', 'ne', 'gt', 'lt', 'ge', 'le'];
/** The parts of a sheet beyond formulas, formats and widths. */
/** Every kind of floating object, and what the newer kinds keep besides the common fields. */
export const OBJECT_KINDS = ['image', 'rect', 'roundRect', 'ellipse', 'arrow', 'line', 'text', 'equation', 'chart', 'button', 'checkbox', 'option', 'combo', 'list', 'spin', 'scroll', 'group', 'label', 'diagram', 'arttext', 'signature', 'file', 'ink', 'model3d'];
export const OBJECT_PROPS = ['layout', 'items', 'style', 'name', 'hidden', 'rot', 'flipH', 'flipV', 'grp', 'strokes', 'signer', 'signTitle', 'signed', 'signedAt', 'sigImg', 'fileName', 'mime', 'data', 'yaw', 'pitch', 'mesh', 'font', 'color', 'vb'];
export const EXTRA_KEYS = ['merges', 'heights', 'hiddenRows', 'hiddenCols', 'notes', 'links', 'valid', 'names', 'freeze', 'protect', 'spills', 'outline', 'calc', 'scenarios', 'sparks', 'objects', 'printArea', 'printTitles', 'pageSetup', 'pageBreaks', 'views', 'threads', 'slicers', 'types', 'split', 'tables', 'editRanges', 'background'];

export const hasSheet = (sheet) => Boolean(sheet) && (Object.keys(sheet.formulas ?? {}).length > 0 || Object.keys(sheet.formats ?? {}).length > 0 || Object.keys(sheet.widths ?? {}).length > 0
  || EXTRA_KEYS.some((k) => sheet[k] != null && (Array.isArray(sheet[k]) ? sheet[k].length > 0 : Object.keys(sheet[k]).length > 0)));
export const hasFormulas = (sheet) => Boolean(sheet) && Object.keys(sheet.formulas ?? {}).length > 0;
export const cloneSheet = (sheet) => {
  if (!sheet) return null;
  const out = { formulas: { ...sheet.formulas }, formats: Object.fromEntries(Object.entries(sheet.formats ?? {}).map(([k, v]) => [k, { ...v }])), widths: { ...sheet.widths } };
  for (const k of EXTRA_KEYS) {
    if (sheet[k] == null) continue;
    out[k] = Array.isArray(sheet[k]) ? sheet[k].map((x) => (x.box ? { ...x, box: { ...x.box } } : { ...x })) : { ...sheet[k] };
  }
  return out;
};

/** The table as sheet rows: the names, then the data rows (copies). */
export function sheetCells(table) {
  return [table.columns.map((c) => c.name), ...table.rows.map((r) => [...r])];
}

const empty = (v) => v == null || v === '';

/**
 * Sheet rows back to a table: row 0 names the columns (empty names become letters, repeats get "(2)"), empty rows
 * and columns at the end are dropped (but never a column or row that still holds a formula), column types are
 * read from the values.
 */
export function tableFromCells(cells, sheet = null) {
  const keyed = Object.keys(sheet?.formulas ?? {}).map(splitKey);
  let width = 1;
  let height = 1;
  cells.forEach((row, r) => row.forEach((v, c) => { if (!empty(v)) { width = Math.max(width, c + 1); if (r > 0) height = Math.max(height, r + 1); } }));
  for (const [r, c] of keyed) { width = Math.max(width, c + 1); if (r > 0) height = Math.max(height, r + 1); }
  const names = uniqueNames(Array.from({ length: width }, (_, c) => (empty(cells[0]?.[c]) ? columnLetter(c) : String(cells[0][c]).trim() || columnLetter(c))));
  const rows = [];
  for (let r = 1; r < height; r++) rows.push(Array.from({ length: width }, (_, c) => normalizeCell(cells[r]?.[c] ?? null)));
  return createTable(names, rows);
}

/** The table with the sheet's formulas calculated again (the main grid's edits, an undo). */
export function recalcTable(table, sheet) {
  if (!hasFormulas(sheet) && !sheet?.spills) return table;
  const t = tableFromCells(recalcSheet(sheetCells(table), sheet), sheet);
  // Keep the column types the user chose where a column is still there.
  t.columns.forEach((c, i) => { const old = table.columns[i]; if (old && old.name === c.name && old.type !== c.type && old.forced) c.type = old.type; });
  return t;
}

/** What someone typed into a cell: a number when it reads as one ("1,234", "12%", "₩3,000"), else text; '' is empty. */
export function parseInput(text) {
  if (text == null) return null;
  if (typeof text !== 'string') return normalizeCell(text);
  if (text === '') return null;
  const n = parseNumber(text);
  if (n != null && /^[\s+\-−(]*[$€£¥₩]?[\d.,\s]+(e[+-]?\d+)?%?[)]?$/i.test(text.trim())) return n;
  if (/^(true|false)$/i.test(text.trim())) return text.trim().toUpperCase();
  return text;
}

/** What a cell shows in the editor: its formula, or its value as text. */
export const inputText = (cells, sheet, r, c) => sheet?.formulas?.[cellKey(r, c)] ?? cellText(cells[r]?.[c] ?? null);

/**
 * Writes typed text into a cell (r, c): a formula ("=…") is kept in the sheet and calculated, anything else
 * replaces the value and drops a formula that was there. Returns { cells, sheet } (new objects).
 */
export function setInput(cells, sheet, r, c, text) {
  const out = cells.map((row) => [...row]);
  const s = cloneSheet(sheet) ?? emptySheet();
  while (out.length <= r) out.push([]);
  const key = cellKey(r, c);
  if (r > 0 && isFormula(text)) {
    s.formulas[key] = text.trim().replace(/^=\s*/, '=');
    out[r][c] = null;
  } else {
    delete s.formulas[key];
    out[r][c] = r === 0 ? (text === '' ? null : String(text)) : parseInput(text);
  }
  return { cells: recalcSheet(out, s), sheet: s };
}

/** Moves the sheet's keys, formulas and column widths after rows or columns were inserted (count > 0) or deleted. */
export function shiftSheet(sheet, { axis, at, count }) {
  if (!sheet) return null;
  const s = emptySheet();
  const move = (key) => {
    const [r, c] = splitKey(key);
    const v = axis === 'row' ? r : c;
    if (count < 0 && v >= at && v < at - count) return null;
    const nv = v >= at ? v + count : v;
    return axis === 'row' ? cellKey(nv, c) : cellKey(r, nv);
  };
  for (const [k, f] of Object.entries(sheet.formulas ?? {})) { const nk = move(k); if (nk) s.formulas[nk] = adjustFormula(f, { axis, at, count }); }
  for (const [k, f] of Object.entries(sheet.formats ?? {})) { const nk = move(k); if (nk) s.formats[nk] = { ...f }; }
  for (const [k, w] of Object.entries(sheet.widths ?? {})) {
    const c = Number(k);
    if (axis !== 'col') { s.widths[k] = w; continue; }
    if (count < 0 && c >= at && c < at - count) continue;
    s.widths[c >= at ? c + count : c] = w;
  }
  // Keyed maps of cells, one-axis maps of rows / columns, boxes.
  for (const key of ['notes', 'links', 'sparks', 'threads', 'types']) {
    if (!sheet[key]) continue;
    s[key] = {};
    for (const [k, v] of Object.entries(sheet[key])) { const nk = move(k); if (nk) s[key][nk] = v; }
  }
  const line = (map, own) => {
    const out = {};
    for (const [k, v] of Object.entries(map)) {
      const n = Number(k);
      if (axis !== own) { out[k] = v; continue; }
      if (count < 0 && n >= at && n < at - count) continue;
      out[n >= at ? n + count : n] = v;
    }
    return out;
  };
  if (sheet.heights) s.heights = line(sheet.heights, 'row');
  if (sheet.hiddenRows) s.hiddenRows = line(sheet.hiddenRows, 'row');
  if (sheet.hiddenCols) s.hiddenCols = line(sheet.hiddenCols, 'col');
  const moveBox = (b) => shiftBox(b, { axis, at, count });
  if (sheet.merges) s.merges = sheet.merges.map(moveBox).filter((b) => b && (b.r1 > b.r0 || b.c1 > b.c0));
  if (sheet.valid) s.valid = sheet.valid.map((v) => ({ ...v, box: moveBox(v.box) })).filter((v) => v.box);
  if (sheet.names) s.names = Object.fromEntries(Object.entries(sheet.names).map(([k, v]) => [k, /^[$A-Za-z]/.test(v) && !/^[A-Za-z_]+$/.test(v) ? adjustFormula(`=${v}`, { axis, at, count }).slice(1) : v]));
  if (sheet.freeze) s.freeze = { ...sheet.freeze };
  if (sheet.outline) { const o = shiftOutline(sheet.outline, { axis, at, count }); if (o) s.outline = o; }
  if (sheet.calc) s.calc = { ...sheet.calc };
  if (sheet.scenarios) { const list = sheet.scenarios.map((x) => ({ ...x, box: moveBox(x.box) })).filter((x) => x.box); if (list.length) s.scenarios = list; }
  if (sheet.printArea) { const b = moveBox(sheet.printArea); if (b) s.printArea = b; }
  // A table follows its cells; it goes when its header row or all its data rows go.
  if (sheet.tables) {
    const list = sheet.tables.map((t) => {
      if (axis === 'row' && count < 0 && t.r0 >= at && t.r0 < at - count) return null;
      const b = moveBox(t);
      return b && b.r1 > b.r0 ? { ...t, r0: b.r0, c0: b.c0, r1: b.r1, c1: b.c1 } : null;
    }).filter(Boolean);
    if (list.length) s.tables = list;
  }
  if (sheet.printTitles) {
    const key = axis === 'row' ? 'rows' : 'cols';
    const span = sheet.printTitles[key];
    const b = span ? moveBox(axis === 'row' ? { r0: span[0], r1: span[1], c0: 0, c1: 0 } : { r0: 0, r1: 0, c0: span[0], c1: span[1] }) : null;
    const moved = b ? (axis === 'row' ? [b.r0, b.r1] : [b.c0, b.c1]) : null;
    const next = { ...sheet.printTitles, [key]: moved };
    if (next.rows || next.cols) s.printTitles = next;
  }
  if (sheet.objects) {
    // A picture or shape stays on its cell; when that row / column goes it moves to the first one after.
    const fix = (v) => (count > 0 ? (v >= at ? v + count : v) : v < at ? v : v >= at - count ? v + count : at);
    s.objects = sheet.objects.map((o) => ({ ...o, ...(axis === 'row' ? { r: fix(o.r) } : { c: fix(o.c) }) }));
  }
  if (sheet.protect) s.protect = { ...sheet.protect };
  if (sheet.pageSetup) s.pageSetup = JSON.parse(JSON.stringify(sheet.pageSetup));
  if (sheet.views) s.views = sheet.views.map((v) => JSON.parse(JSON.stringify(v)));
  if (sheet.split) s.split = { ...sheet.split };
  if (sheet.pageBreaks) {
    // A break sits before a row (column): it moves with that row; breaks inside a deleted block go.
    const key = axis === 'row' ? 'rows' : 'cols';
    const moved = (sheet.pageBreaks[key] ?? []).map((n) => (count < 0 && n >= at && n < at - count ? null : n >= at ? n + count : n)).filter((n) => n != null && n > 0);
    const pb = { ...sheet.pageBreaks, [key]: [...new Set(moved)].sort((a, b) => a - b) };
    if (pb.rows?.length || pb.cols?.length) s.pageBreaks = pb;
  }
  if (sheet.slicers) { const list = sheet.slicers.map((x) => { const b = moveBox(x.box); if (!b) return null; const col = axis === 'col' ? (x.col >= at ? x.col + count : x.col) : x.col; return col < b.c0 || col > b.c1 ? null : { ...x, box: b, col }; }).filter(Boolean); if (list.length) s.slicers = list; }
  // Spilled arrays: the anchor moves; rows / columns put in or taken out of the area are blank / gone in the record.
  if (sheet.spills) {
    s.spills = {};
    const mapIndex = (p) => (count < 0 && p >= at && p < at - count ? null : p >= at ? p + count : p);
    for (const [k, rec] of Object.entries(sheet.spills)) {
      const [r0, c0] = splitKey(k);
      const start = axis === 'row' ? r0 : c0;
      const size = axis === 'row' ? rec.h : rec.w;
      const first = mapIndex(start);
      if (first == null) continue;
      const mapped = Array.from({ length: size }, (_, i) => mapIndex(start + i));
      const span = Math.max(...mapped.filter((x) => x != null)) - first + 1;
      let v;
      if (axis === 'row') {
        v = Array.from({ length: span }, () => Array(rec.w).fill(null));
        mapped.forEach((np, i) => { if (np != null) v[np - first] = [...(rec.v[i] ?? [])]; });
        s.spills[cellKey(first, c0)] = { h: span, w: rec.w, v };
      } else {
        v = rec.v.map((row) => { const out = Array(span).fill(null); mapped.forEach((np, j) => { if (np != null) out[np - first] = row[j] ?? null; }); return out; });
        s.spills[cellKey(r0, first)] = { h: rec.h, w: span, v };
      }
    }
  }
  return s;
}

/** Outline ranges after rows / columns were inserted (count > 0) or deleted at `at`. */
export function shiftOutline(outline, { axis, at, count }) {
  if (!outline) return null;
  const out = {};
  for (const [key, list] of Object.entries(outline)) {
    if (key !== (axis === 'row' ? 'rows' : 'cols')) { out[key] = list.map((g) => [...g]); continue; }
    const moved = [];
    for (const [a, b] of list) {
      let x = a; let y = b;
      if (count > 0) { if (a >= at) x += count; if (b >= at) y += count; }
      else {
        const n = -count; const end = at + n - 1;
        if (a >= at && b <= end) continue;
        x = a < at ? a : a > end ? a - n : at;
        y = b > end ? b - n : b >= at ? at - 1 : b;
        if (y < x) continue;
      }
      moved.push([x, y]);
    }
    if (moved.length) out[key] = moved;
  }
  return Object.keys(out).length ? out : null;
}

/** A box after rows / columns were inserted (count > 0) or deleted: grown, shrunk, moved, or null when it is gone. */
export function shiftBox(b, { axis, at, count }) {
  if (!b) return null;
  const [lo, hi] = axis === 'row' ? [b.r0, b.r1] : [b.c0, b.c1];
  let a = lo;
  let z = hi;
  if (count > 0) {
    if (lo >= at) a += count;
    if (hi >= at) z += count;
  } else {
    const n = -count;
    const end = at + n - 1;
    const fix = (v) => (v < at ? v : v > end ? v - n : at);
    if (lo >= at && hi <= end) return null;
    a = fix(lo);
    z = hi > end ? hi - n : hi >= at ? at - 1 : hi;
    if (z < a) return null;
  }
  return axis === 'row' ? { ...b, r0: a, r1: z } : { ...b, c0: a, c1: z };
}

/** Inserts `count` empty rows (axis 'row') or columns ('col') at sheet index `at`. Returns { cells, sheet }. */
export function insertCells(cells, sheet, axis, at, count = 1) {
  let out = cells.map((row) => [...row]);
  if (axis === 'row') { while (out.length < at) out.push([]); out.splice(at, 0, ...Array.from({ length: count }, () => [])); }
  else out = out.map((row) => { const r = [...row]; while (r.length < at) r.push(null); r.splice(at, 0, ...Array(count).fill(null)); return r; });
  const s = shiftSheet(sheet ?? emptySheet(), { axis, at, count });
  if (axis === 'col') for (let k = 0; k < count; k++) out[0][at + k] = null;
  return { cells: recalcSheet(out, s), sheet: s };
}

/** Deletes `count` rows or columns from sheet index `at`. Returns { cells, sheet }. */
export function deleteCells(cells, sheet, axis, at, count = 1) {
  let out = cells.map((row) => [...row]);
  if (axis === 'row') out.splice(at, count);
  else out = out.map((row) => { const r = [...row]; r.splice(at, count); return r; });
  if (!out.length) out.push([]);
  const s = shiftSheet(sheet ?? emptySheet(), { axis, at, count: -count });
  return { cells: recalcSheet(out, s), sheet: s };
}

/**
 * A block of cells for the clipboard: values (as shown), formulas and formats of the box, relative to its corner.
 * { rows, cols, values: [][], formulas: { "dr,dc": "=…" }, formats: { "dr,dc": {…} }, origin: { r, c } }
 */
export function copyBlock(cells, sheet, box) {
  const values = [];
  const formulas = {};
  const formats = {};
  for (let r = box.r0; r <= box.r1; r++) {
    const row = [];
    for (let c = box.c0; c <= box.c1; c++) {
      row.push(cells[r]?.[c] ?? null);
      const key = cellKey(r, c);
      if (sheet?.formulas?.[key]) formulas[cellKey(r - box.r0, c - box.c0)] = sheet.formulas[key];
      if (sheet?.formats?.[key]) formats[cellKey(r - box.r0, c - box.c0)] = { ...sheet.formats[key] };
    }
    values.push(row);
  }
  return { rows: box.r1 - box.r0 + 1, cols: box.c1 - box.c0 + 1, values, formulas, formats, origin: { r: box.r0, c: box.c0 } };
}

/** The block as tab-separated text (what other spreadsheet programs paste). */
export const blockText = (block) => block.values.map((row) => row.map((v) => cellText(v).replace(/\t/g, ' ').replace(/\r?\n/g, ' ')).join('\t')).join('\r\n');

/**
 * Pastes a block at (r, c). `mode`: 'all' (values, formulas moved like spreadsheets, formats), 'values', 'formats', or
 * 'formulas'. When the target box is a multiple of the block's size the block repeats over it. Header-row cells
 * take text only. Returns { cells, sheet, box }.
 */
export function pasteBlock(cells, sheet, block, target, mode = 'all') {
  const out = cells.map((row) => [...row]);
  const s = cloneSheet(sheet) ?? emptySheet();
  const tr = target.r1 != null && (target.r1 - target.r0 + 1) % block.rows === 0 ? target.r1 - target.r0 + 1 : block.rows;
  const tc = target.c1 != null && (target.c1 - target.c0 + 1) % block.cols === 0 ? target.c1 - target.c0 + 1 : block.cols;
  for (let dr = 0; dr < tr; dr++) {
    for (let dc = 0; dc < tc; dc++) {
      const r = target.r0 + dr;
      const c = target.c0 + dc;
      const sk = cellKey(dr % block.rows, dc % block.cols);
      const key = cellKey(r, c);
      while (out.length <= r) out.push([]);
      if (mode !== 'formats') {
        const formula = block.formulas?.[sk];
        if (formula && mode !== 'values' && r > 0) {
          const origin = block.origin ?? { r: target.r0, c: target.c0 };
          s.formulas[key] = shiftFormula(formula, r - (origin.r + dr % block.rows), c - (origin.c + dc % block.cols));
          out[r][c] = null;
        } else if (mode !== 'formulas' || !formula) {
          delete s.formulas[key];
          const v = block.values[dr % block.rows]?.[dc % block.cols] ?? null;
          out[r][c] = r === 0 ? (v == null ? null : cellText(v)) : typeof v === 'string' ? parseInput(v) : normalizeCell(v);
        }
      }
      if (mode === 'all' || mode === 'formats') {
        const f = block.formats?.[sk];
        if (f) s.formats[key] = { ...f }; else delete s.formats[key];
      }
    }
  }
  return { cells: recalcSheet(out, s), sheet: s, box: { r0: target.r0, c0: target.c0, r1: target.r0 + tr - 1, c1: target.c0 + tc - 1 } };
}

/** A block from tab-separated (or comma-separated) text, quoted cells allowed. */
export function textBlock(text, split) {
  const raw = String(text ?? '').replace(/\r?\n$/, '');
  const rows = split(raw, raw.includes('\t') ? '\t' : ',');
  const cols = maxOf(rows.map((r) => r.length), 1);
  return { rows: rows.length || 1, cols, values: rows.map((r) => Array.from({ length: cols }, (_, i) => (r[i] == null || r[i] === '' ? null : r[i]))), formulas: {}, formats: {} };
}

/** Clears values and formulas (and formats with `formats`) of a box. Header names stay unless `header`. */
export function clearBox(cells, sheet, box, { values = true, formats = false } = {}) {
  const out = cells.map((row) => [...row]);
  const s = cloneSheet(sheet) ?? emptySheet();
  for (let r = box.r0; r <= box.r1 && r < Math.max(out.length, box.r1 + 1); r++) {
    for (let c = box.c0; c <= box.c1; c++) {
      const key = cellKey(r, c);
      if (values) { if (out[r]) out[r][c] = null; delete s.formulas[key]; }
      if (formats) delete s.formats[key];
    }
  }
  return { cells: recalcSheet(out, s), sheet: s };
}

/** Sets format properties on every cell of a box (null removes a property). */
export function formatBox(sheet, box, patch) {
  const s = cloneSheet(sheet) ?? emptySheet();
  for (let r = box.r0; r <= box.r1; r++) {
    for (let c = box.c0; c <= box.c1; c++) {
      const key = cellKey(r, c);
      const next = { ...(s.formats[key] ?? {}) };
      for (const [k, v] of Object.entries(patch)) { if (v == null || v === false || v === '') delete next[k]; else next[k] = v; }
      if (Object.keys(next).length) s.formats[key] = next; else delete s.formats[key];
    }
  }
  return s;
}

/**
 * Fills from the source box over the target box (the fill handle, Ctrl+D, Ctrl+R): numbers continue their step
 * (one number repeats, 1 2 → 3 4 5), text ending in a number counts on ("Q1" → "Q2"), formulas move like a copy,
 * formats are copied. The target contains the source and extends it down, up, right or left.
 */
export function fillBox(cells, sheet, source, target) {
  let out = cells.map((row) => [...row]);
  const s = cloneSheet(sheet) ?? emptySheet();
  const down = target.r1 > source.r1 || target.r0 < source.r0;
  const lines = down ? [source.c0, source.c1] : [source.r0, source.r1];
  for (let line = lines[0]; line <= lines[1]; line++) {
    const srcIdx = down ? range(source.r0, source.r1) : range(source.c0, source.c1);
    const at = (i) => (down ? [i, line] : [line, i]);
    const seq = srcIdx.map((i) => { const [r, c] = at(i); return out[r]?.[c] ?? null; });
    const nums = seq.every((v) => typeof v === 'number');
    const step = nums && seq.length > 1 ? (seq[seq.length - 1] - seq[0]) / (seq.length - 1) : nums ? 0 : null;
    const tail = seq.length === 1 && typeof seq[0] === 'string' ? /^(.*?)(\d+)$/.exec(seq[0]) : null;
    const forward = down ? target.r1 > source.r1 : target.c1 > source.c1;
    const tIdx = down ? (forward ? range(source.r1 + 1, target.r1) : range(target.r0, source.r0 - 1).reverse()) : forward ? range(source.c1 + 1, target.c1) : range(target.c0, source.c0 - 1).reverse();
    tIdx.forEach((i, k) => {
      const n = k + 1;
      const from = forward ? srcIdx[k % srcIdx.length] : srcIdx[srcIdx.length - 1 - (k % srcIdx.length)];
      const [fr, fc] = at(from);
      const [r, c] = at(i);
      while (out.length <= r) out.push([]);
      const key = cellKey(r, c);
      const formula = s.formulas[cellKey(fr, fc)];
      if (formula && r > 0) { s.formulas[key] = shiftFormula(formula, r - fr, c - fc); out[r][c] = null; }
      else {
        delete s.formulas[key];
        if (step != null && r > 0) out[r][c] = forward ? seq[seq.length - 1] + step * n : seq[0] - step * n;
        else if (tail && r > 0) out[r][c] = `${tail[1]}${Math.max(0, Number(tail[2]) + (forward ? n : -n))}`.replace(/^(.*?)(\d+)$/, (m, a, b) => a + b.padStart(tail[2].length, '0'));
        else out[r][c] = out[fr]?.[fc] ?? null;
      }
      const f = s.formats[cellKey(fr, fc)];
      if (f) s.formats[key] = { ...f }; else delete s.formats[key];
    });
  }
  out = recalcSheet(out, s);
  return { cells: out, sheet: s };
}

const range = (a, b) => { const out = []; for (let i = a; i <= b; i++) out.push(i); return out; };

/**
 * Sorts the rows r0..r1 (sheet rows, never the header row) of columns c0..c1 by column `c`. Formulas move with
 * their rows (their relative references shift like a copy) and so do formats; empty cells go last.
 */
export function sortBox(cells, sheet, box, c, direction = 1, locale = 'ko') {
  const r0 = Math.max(1, box.r0);
  const out = cells.map((row) => [...row]);
  const s = cloneSheet(sheet) ?? emptySheet();
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const order = range(r0, box.r1).filter((r) => r < out.length);
  const key = (r) => out[r]?.[c] ?? null;
  order.sort((a, b) => {
    const x = key(a);
    const y = key(b);
    if (empty(x) && empty(y)) return a - b;
    if (empty(x)) return 1;
    if (empty(y)) return -1;
    const nx = typeof x === 'number' ? x : null;
    const ny = typeof y === 'number' ? y : null;
    if (nx != null && ny != null) return direction * (nx - ny) || a - b;
    if (nx != null) return -direction;
    if (ny != null) return direction;
    return direction * collator.compare(String(x), String(y)) || a - b;
  });
  const old = { cells: order.map((r) => (out[r] ?? []).slice()), formulas: {}, formats: {} };
  for (const r of order) for (let cc = box.c0; cc <= box.c1; cc++) { const k = cellKey(r, cc); if (s.formulas[k]) old.formulas[k] = s.formulas[k]; if (s.formats[k]) old.formats[k] = s.formats[k]; delete s.formulas[k]; delete s.formats[k]; }
  order.forEach((from, i) => {
    const to = r0 + i;
    while (out.length <= to) out.push([]);
    for (let cc = box.c0; cc <= box.c1; cc++) {
      out[to][cc] = old.cells[i][cc] ?? null;
      const f = old.formulas[cellKey(from, cc)];
      if (f) s.formulas[cellKey(to, cc)] = shiftFormula(f, to - from, 0);
      const fm = old.formats[cellKey(from, cc)];
      if (fm) s.formats[cellKey(to, cc)] = fm;
    }
  });
  return { cells: recalcSheet(out, s), sheet: s };
}

/** Cells whose text (or formula) matches; `whole` matches the whole cell, `formulas` searches formulas. */
export function findCells(cells, sheet, query, { matchCase = false, whole = false, formulas = true } = {}) {
  if (!query) return [];
  const q = matchCase ? query : query.toLowerCase();
  const hits = [];
  cells.forEach((row, r) => row.forEach((v, c) => {
    const f = formulas ? sheet?.formulas?.[cellKey(r, c)] : null;
    for (const text of [cellText(v), f].filter(Boolean)) {
      const t = matchCase ? text : text.toLowerCase();
      if (whole ? t === q : t.includes(q)) { hits.push({ r, c }); break; }
    }
  }));
  for (const key of Object.keys(sheet?.formulas ?? {})) {
    const [r, c] = splitKey(key);
    if (cells[r]?.[c] == null && !hits.some((h) => h.r === r && h.c === c)) {
      const t = matchCase ? sheet.formulas[key] : sheet.formulas[key].toLowerCase();
      if (whole ? t === q : t.includes(q)) hits.push({ r, c });
    }
  }
  return hits.sort((a, b) => a.r - b.r || a.c - b.c);
}

/** Replaces text in one cell's value or formula. Returns the new input text, or null when nothing matched. */
export function replaceIn(input, query, replacement, { matchCase = false, whole = false } = {}) {
  if (!query) return null;
  if (whole) return (matchCase ? input === query : input.toLowerCase() === query.toLowerCase()) ? replacement : null;
  const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), matchCase ? 'g' : 'gi');
  return re.test(input) ? input.replace(re, () => replacement) : null;
}

/** Statistics of the selected cells for the status bar: count of filled cells, numbers, sum, average, min, max. */
export function boxStats(cells, box) {
  let count = 0;
  let numbers = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let r = box.r0; r <= box.r1 && r < cells.length; r++) {
    const row = cells[r];
    if (!row) continue;
    for (let c = box.c0; c <= box.c1 && c < row.length; c++) {
      const v = row[c];
      if (empty(v)) continue;
      count++;
      if (typeof v === 'number' && r > 0) { numbers++; sum += v; min = Math.min(min, v); max = Math.max(max, v); }
    }
  }
  return { count, numbers, sum, average: numbers ? sum / numbers : null, min: numbers ? min : null, max: numbers ? max : null };
}

/** The extent that holds data: { rows, cols } of the sheet (header row included), formulas counted. */
export function usedSize(cells, sheet) {
  let rows = cells.length;
  let cols = maxOf(cells.map((r) => r.length), 1);
  for (const key of Object.keys(sheet?.formulas ?? {})) { const [r, c] = splitKey(key); rows = Math.max(rows, r + 1); cols = Math.max(cols, c + 1); }
  return { rows, cols };
}

/**
 * Ctrl+arrow: from (r, c) to the edge of the data block in a direction, as spreadsheets do — along filled cells to the
 * last filled one, or across empty cells to the next filled one (or the sheet's end).
 */
export function jumpEdge(cells, r, c, dr, dc, limits) {
  const filled = (rr, cc) => !empty(cells[rr]?.[cc]);
  const inside = (rr, cc) => rr >= 0 && cc >= 0 && rr < limits.rows && cc < limits.cols;
  let rr = r;
  let cc = c;
  if (!inside(rr + dr, cc + dc)) return { r: rr, c: cc };
  if (filled(rr, cc) && filled(rr + dr, cc + dc)) {
    while (inside(rr + dr, cc + dc) && filled(rr + dr, cc + dc)) { rr += dr; cc += dc; }
    return { r: rr, c: cc };
  }
  rr += dr; cc += dc;
  while (inside(rr, cc) && !filled(rr, cc)) {
    if (!inside(rr + dr, cc + dc)) return { r: rr, c: cc };
    rr += dr; cc += dc;
  }
  return { r: rr, c: cc };
}

