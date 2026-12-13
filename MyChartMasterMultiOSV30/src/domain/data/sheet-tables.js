// Tables of a sheet (Insert › Table, Ctrl+T): a named box whose first row holds the column names, with a style,
// banded rows, an optional total row, rows and columns added as cells are typed beside it, calculated columns
// (a formula typed in an empty column fills it), and table references in formulas ("Sales[Amount]", "[@Price]").
// Kept on the sheet as sheet.tables = [{ name, r0, c0, r1, c1, style, totals, banded, bandedCols, firstCol, lastCol,
// filter, totalFns: { column name: function } }]. Pure functions, no DOM.
import { cellKey, cloneSheet, emptySheet, insertCells, recalcSheet, splitKey } from './sheet.js';
import { addressOf, isFormula, shiftFormula, tableSpec, tokenize } from './formula.js';
import { TABLE_STYLES } from './sheet-tools.js';

/** Total row functions and the SUBTOTAL numbers they use (hidden rows left out, as filtered tables need). */
export const TOTAL_FUNCTIONS = { none: null, average: 101, count: 103, countNums: 102, max: 104, min: 105, sum: 109, stdDev: 107, var: 110 };
/** The style names other spreadsheet programs give the colours (medium strength). */
export const FILE_STYLES = { blue: 'TableStyleMedium2', orange: 'TableStyleMedium3', gray: 'TableStyleMedium4', green: 'TableStyleMedium7' };
const blank = (v) => v == null || v === '';
const U = (s) => String(s ?? '').toUpperCase();

/** The table at a cell, or null. */
export const tableAt = (sheet, r, c) => (sheet?.tables ?? []).find((t) => r >= t.r0 && r <= t.r1 && c >= t.c0 && c <= t.c1) ?? null;
/** The table of that name (any case), or null. */
export const tableNamed = (sheet, name) => (sheet?.tables ?? []).find((t) => U(t.name) === U(name)) ?? null;
/** First and last data rows (the header row and the total row left out). */
export const dataRows = (t) => [t.header === false ? t.r0 : t.r0 + 1, t.totals ? t.r1 - 1 : t.r1];
/** The column names, read from the header row (kept with the table while its header row is off). */
export const columnNames = (cells, t) => Array.from({ length: t.c1 - t.c0 + 1 }, (_, j) => (t.header === false ? String(t.columns?.[j] ?? `Column${j + 1}`) : String(cells[t.r0]?.[t.c0 + j] ?? '').trim()));
/** A column name as a table reference writes it ([, ], # and ' escaped with '). */
export const columnRef = (name) => String(name).replace(/([[\]#'])/g, "'$1");

/** A name no table of the workbook has: Table1, Table2 … (`taken`: names in use). */
export function uniqueTableName(taken, base = 'Table') {
  const used = new Set([...taken].map(U));
  for (let n = 1; ; n++) if (!used.has(U(`${base}${n}`))) return `${base}${n}`;
}
/** Is this a name a table may have (letters, digits, _ and ., not a cell address, no spaces)? */
export const isTableName = (name) => /^[A-Za-z_À-￿][A-Za-z0-9_.À-￿]*$/.test(String(name)) && !/^[A-Za-z]{1,3}\d{1,7}$/.test(name) && !/^(R|C|TRUE|FALSE)$/i.test(name) && String(name).length <= 255;

/** The colours of a table over its cells: header row, bands, first / last column, total row, thin borders. */
export function paintTable(sheet, t, clear = null) {
  const s = cloneSheet(sheet) ?? emptySheet();
  const [dark, light] = TABLE_STYLES[t.style] ?? TABLE_STYLES.blue;
  // The old place's colours go first (resized, removed or restyled tables).
  for (const box of [clear, t].filter(Boolean)) {
    for (let r = box.r0; r <= box.r1; r++) for (let c = box.c0; c <= box.c1; c++) {
      const key = cellKey(r, c);
      const f = { ...(s.formats[key] ?? {}) };
      delete f.fill; delete f.color; delete f.b; delete f.bd;
      if (Object.keys(f).length) s.formats[key] = f; else delete s.formats[key];
    }
  }
  const [first, last] = dataRows(t);
  for (let r = t.r0; r <= t.r1; r++) {
    for (let c = t.c0; c <= t.c1; c++) {
      const key = cellKey(r, c);
      const f = { ...(s.formats[key] ?? {}) };
      if (r === t.r0 && t.header !== false) { f.fill = dark; f.color = '#ffffff'; f.b = true; }
      else if (t.totals && r === t.r1) { f.fill = light; f.b = true; }
      else {
        const band = (t.banded !== false && (r - first) % 2 === 1) || (t.bandedCols && (c - t.c0) % 2 === 1);
        if (band) f.fill = light;
        if ((t.firstCol && c === t.c0) || (t.lastCol && c === t.c1)) f.b = true;
      }
      if (r >= first && r <= last && ((t.firstCol && c === t.c0) || (t.lastCol && c === t.c1))) f.b = true;
      f.bd = 'tblr';
      s.formats[key] = f;
    }
  }
  return s;
}

/** The sheet with the table put in place of the one of the same name (or added). */
function withTable(sheet, t) {
  const s = cloneSheet(sheet) ?? emptySheet();
  s.tables = [...(s.tables ?? []).filter((x) => U(x.name) !== U(t.name)), t];
  return s;
}

/**
 * A new table over a box: the first row's texts become the column names (blank or repeated ones get Column1,
 * Column2 …). `taken`: names of the workbook's tables. Returns { cells, sheet, table } or { error }.
 */
export function createTable(cells, sheet, box, { style = 'blue', name = null, taken = [] } = {}) {
  if (box.r1 <= box.r0) return { error: 'rows' };
  if ((sheet?.tables ?? []).some((t) => t.r0 <= box.r1 && box.r0 <= t.r1 && t.c0 <= box.c1 && box.c0 <= t.c1)) return { error: 'overlap' };
  if ((sheet?.merges ?? []).some((m) => m.r0 <= box.r1 && box.r0 <= m.r1 && m.c0 <= box.c1 && box.c0 <= m.c1)) return { error: 'merged' };
  const out = cells.map((row) => [...row]);
  while (out.length <= box.r1) out.push([]);
  const s0 = cloneSheet(sheet) ?? emptySheet();
  const seen = new Set();
  for (let c = box.c0; c <= box.c1; c++) {
    const key = cellKey(box.r0, c);
    let label = s0.formulas[key] ? String(out[box.r0][c] ?? '') : String(out[box.r0]?.[c] ?? '').trim();
    if (!label) label = `Column${c - box.c0 + 1}`;
    const stem = label;
    for (let n = 2; seen.has(U(label)); n++) label = `${stem}${n}`;
    seen.add(U(label));
    // The header row holds text (a formula there becomes its value, as a table's names do).
    delete s0.formulas[key];
    out[box.r0][c] = label;
  }
  const allNames = [...taken, ...(sheet?.tables ?? []).map((t) => t.name)];
  const t = { name: name && isTableName(name) && !allNames.some((n) => U(n) === U(name)) ? name : uniqueTableName(allNames), r0: box.r0, c0: box.c0, r1: box.r1, c1: box.c1, style, totals: false, banded: true, filter: true };
  const s = paintTable(withTable(s0, t), t);
  return { cells: recalcSheet(out, s), sheet: s, table: t };
}

/**
 * Table Design › Header Row off: the names are kept with the table, the header row emptied and left out; on: the
 * names written back in the row above (a row is inserted when that row is used or the table is at the top).
 */
export function setHeaderRow(cells, sheet, name, on) {
  let t = tableNamed(sheet, name);
  if (!t || (t.header !== false) === Boolean(on)) return null;
  let out = cells.map((row) => [...row]);
  let s = cloneSheet(sheet);
  if (!on) {
    if (dataRows(t)[1] < t.r0 + 1) return { error: 'rows' };
    const columns = columnNames(out, t);
    for (let c = t.c0; c <= t.c1; c++) { if (out[t.r0]) out[t.r0][c] = null; delete s.formulas[cellKey(t.r0, c)]; }
    const next = { ...t, header: false, columns, r0: t.r0 + 1 };
    s = paintTable(withTable(s, next), next, t);
    return { cells: recalcSheet(out, s), sheet: s, table: next };
  }
  const r = t.r0 - 1;
  const used = r < 0 || Array.from({ length: t.c1 - t.c0 + 1 }, (_, j) => !blank(out[r]?.[t.c0 + j]) || s.formulas[cellKey(r, t.c0 + j)]).some(Boolean);
  if (used) { const moved = insertCells(out, s, 'row', t.r0, 1); out = moved.cells; s = moved.sheet; t = tableNamed(s, name); }
  const top = t.r0 - 1;
  while (out.length <= top) out.push([]);
  (t.columns ?? []).forEach((n, j) => { out[top][t.c0 + j] = n; delete s.formulas[cellKey(top, t.c0 + j)]; });
  const next = { ...t, r0: top };
  delete next.header; delete next.columns;
  s = paintTable(withTable(s, next), next);
  return { cells: recalcSheet(out, s), sheet: s, table: next };
}

/** Table Design options: { style, banded, bandedCols, firstCol, lastCol, filter } changed and the colours again. */
export function setTableOptions(cells, sheet, name, patch) {
  const t = tableNamed(sheet, name);
  if (!t) return null;
  const next = { ...t, ...patch };
  const s = paintTable(withTable(sheet, next), next);
  return { cells: recalcSheet(cells.map((row) => [...row]), s), sheet: s, table: next };
}

/** The total row's formula for a column: =SUBTOTAL(109,Sales[Amount]). */
const totalFormula = (t, column, fn) => (TOTAL_FUNCTIONS[fn] ? `=SUBTOTAL(${TOTAL_FUNCTIONS[fn]},${t.name}[${columnRef(column)}])` : null);

/**
 * The total row on or off. On: a row under the table (a row is inserted when cells are there), "Total" in the
 * first column and a sum (or count, for text) under the last one. Off: that row emptied and left out.
 */
export function setTotals(cells, sheet, name, on) {
  let t = tableNamed(sheet, name);
  if (!t || Boolean(t.totals) === Boolean(on)) return null;
  let out = cells.map((row) => [...row]);
  let s = cloneSheet(sheet);
  const names = columnNames(out, t);
  if (on) {
    const r = t.r1 + 1;
    const used = Array.from({ length: t.c1 - t.c0 + 1 }, (_, j) => !blank(out[r]?.[t.c0 + j]) || s.formulas[cellKey(r, t.c0 + j)]).some(Boolean);
    if (used) { const moved = insertCells(out, s, 'row', r, 1); out = moved.cells; s = moved.sheet; t = tableNamed(s, name); }
    while (out.length <= r) out.push([]);
    const [first, last] = dataRows(t);
    const lastNumeric = (() => { for (let i = first; i <= last; i++) if (typeof out[i]?.[t.c1] === 'number') return true; return false; })();
    const fns = { ...(t.totalFns ?? {}) };
    if (!Object.keys(fns).length) fns[names[names.length - 1]] = lastNumeric ? 'sum' : 'count';
    t = { ...t, r1: r, totals: true, totalFns: fns };
    if (!fns[names[0]]) out[r][t.c0] = 'Total';
    names.forEach((col, j) => { const f = totalFormula(t, col, fns[col]); if (f) { s.formulas[cellKey(r, t.c0 + j)] = f; out[r][t.c0 + j] = null; } });
    const painted = paintTable(withTable(s, t), t);
    return { cells: recalcSheet(out, painted), sheet: painted, table: t };
  }
  const r = t.r1;
  for (let c = t.c0; c <= t.c1; c++) { delete s.formulas[cellKey(r, c)]; if (out[r]) out[r][c] = null; }
  const old = { ...t };
  t = { ...t, r1: r - 1, totals: false };
  const painted = paintTable(withTable(s, t), t, old);
  return { cells: recalcSheet(out, painted), sheet: painted, table: t };
}

/** A column's function in the total row (Table Design › total row drop-down): none, sum, average, count … */
export function setTotalFunction(cells, sheet, name, column, fn) {
  const t = tableNamed(sheet, name);
  if (!t?.totals || !(fn in TOTAL_FUNCTIONS)) return null;
  const names = columnNames(cells, t);
  const j = names.findIndex((x) => U(x) === U(column));
  if (j < 0) return null;
  const out = cells.map((row) => [...row]);
  const s = cloneSheet(sheet);
  const next = { ...t, totalFns: { ...(t.totalFns ?? {}), [names[j]]: fn } };
  if (fn === 'none') delete next.totalFns[names[j]];
  const key = cellKey(t.r1, t.c0 + j);
  const f = totalFormula(next, names[j], fn);
  if (f) { s.formulas[key] = f; out[t.r1][t.c0 + j] = null; } else { delete s.formulas[key]; out[t.r1][t.c0 + j] = j === 0 ? 'Total' : null; }
  const painted = withTable(s, next);
  return { cells: recalcSheet(out, painted), sheet: painted, table: next };
}

/** Table references in a formula rewritten by `fn(token)` (text, or undefined to keep it). */
export function rewriteTableRefs(formula, fn) {
  if (!isFormula(formula)) return formula;
  let changed = false;
  const text = tokenize(formula.slice(1)).map((tk) => {
    if (tk.t !== 'table' && !(tk.t === 'name')) return tk.s;
    const v = fn(tk);
    if (v === undefined) return tk.s;
    changed = true;
    return v;
  }).join('');
  return changed ? `=${text}` : formula;
}

/** Table Design › Table name: the table and every formula of the sheet that names it. */
export function renameTable(cells, sheet, name, to, taken = []) {
  const t = tableNamed(sheet, name);
  if (!t || !isTableName(to)) return { error: 'name' };
  if ([...taken, ...(sheet.tables ?? []).filter((x) => x !== t).map((x) => x.name)].some((n) => U(n) === U(to))) return { error: 'taken' };
  const s = cloneSheet(sheet);
  s.tables = s.tables.map((x) => (x.name === t.name ? { ...x, name: to } : x));
  for (const [k, f] of Object.entries(s.formulas)) s.formulas[k] = renameInFormula(f, t.name, to);
  return { cells: recalcSheet(cells.map((row) => [...row]), s), sheet: s };
}
/** One formula with a table's name changed ("Sales[Amount]" → "Revenue[Amount]", "=ROWS(Sales)"). */
export const renameInFormula = (formula, from, to) => rewriteTableRefs(formula, (tk) => {
  if (tk.t === 'table' && tk.table && U(tk.table) === U(from)) return `${to}${tk.s.slice(tk.table.length)}`;
  if (tk.t === 'name' && U(tk.s) === U(from)) return to;
  return undefined;
});

/** Table Design › Resize table: the same header row, another box. */
export function resizeTable(cells, sheet, name, box) {
  const t = tableNamed(sheet, name);
  if (!t) return { error: 'name' };
  if (box.r0 !== t.r0 || box.r1 <= box.r0) return { error: 'header' };
  if ((sheet.tables ?? []).some((x) => x !== t && x.r0 <= box.r1 && box.r0 <= x.r1 && x.c0 <= box.c1 && box.c0 <= x.c1)) return { error: 'overlap' };
  const out = cells.map((row) => [...row]);
  for (let c = box.c0; c <= box.c1; c++) if (blank(out[box.r0]?.[c])) { while (out.length <= box.r0) out.push([]); out[box.r0][c] = `Column${c - box.c0 + 1}`; }
  const next = { ...t, r0: box.r0, c0: box.c0, r1: box.r1, c1: box.c1 };
  const s = paintTable(withTable(sheet, next), next, t);
  return { cells: recalcSheet(out, s), sheet: s, table: next };
}

/**
 * The box a table reference stands for, from the formula's cell ({ r, c }), or null: the same rules as the
 * formulas use (data rows by default, [#All], [#Headers], [#Totals], [@…] the formula's row).
 */
export function tableRefBox(cells, sheet, tk, at) {
  const t = tk.table ? tableNamed(sheet, tk.table) : tableAt(sheet, at.r, at.c);
  if (!t) return null;
  const spec = tk.spec ?? (tk.t === 'name' ? { parts: new Set(), cols: null } : tableSpec(tk.inner));
  const names = columnNames(cells, t);
  let c0 = t.c0;
  let c1 = t.c1;
  if (spec.cols) {
    const a = names.findIndex((x) => U(x) === U(spec.cols[0]));
    const b = names.findIndex((x) => U(x) === U(spec.cols[1]));
    if (a < 0 || b < 0) return null;
    c0 = t.c0 + Math.min(a, b); c1 = t.c0 + Math.max(a, b);
  }
  const [first, last] = dataRows(t);
  const parts = spec.parts.size ? spec.parts : new Set(['data']);
  const spans = [...parts].map((p) => (p === 'all' ? [t.r0, t.r1] : p === 'headers' ? (t.header === false ? null : [t.r0, t.r0]) : p === 'totals' ? (t.totals ? [t.r1, t.r1] : null) : p === 'row' ? [at.r, at.r] : [first, last]));
  if (spans.some((x) => !x)) return null;
  return { r0: Math.min(...spans.map((x) => x[0])), r1: Math.max(...spans.map((x) => x[1])), c0, c1, row: parts.has('row') };
}

/** Table Design › Convert to range: the table goes, its colours stay, its references in formulas become addresses. */
export function convertToRange(cells, sheet, name) {
  const t = tableNamed(sheet, name);
  if (!t) return null;
  const s = cloneSheet(sheet);
  const abs = (r, c, rowRel) => `$${addressOf(r, c).replace(/(\d+)$/, rowRel ? '$1' : '$$$1')}`;
  for (const [k, f] of Object.entries(s.formulas)) {
    const [r, c] = splitKey(k);
    s.formulas[k] = rewriteTableRefs(f, (tk) => {
      const named = tk.t === 'table' ? (tk.table ? U(tk.table) === U(t.name) : tableAt(sheet, r, c) === t) : U(tk.s) === U(t.name);
      if (!named) return undefined;
      const box = tableRefBox(cells, sheet, tk, { r, c });
      if (!box) return '#REF!';
      const a = abs(box.r0, box.c0, box.row);
      const b = abs(box.r1, box.c1, box.row);
      return a === b ? a : `${a}:${b}`;
    });
  }
  s.tables = s.tables.filter((x) => x.name !== t.name);
  if (!s.tables.length) delete s.tables;
  return { cells: recalcSheet(cells.map((row) => [...row]), s), sheet: s };
}

/**
 * After a cell was typed: a value just under a table (no total row) or just right of it makes the table take that
 * row or column in (its calculated columns fill the new row); a formula typed in an empty column of a table fills
 * the whole column (a calculated column). Returns the change ({ cells, sheet }) unchanged when nothing applies.
 */
export function afterTableEntry({ cells, sheet }, r, c, input) {
  const tables = sheet?.tables ?? [];
  if (!tables.length || blank(input)) return { cells, sheet };
  let out = cells;
  let s = sheet;
  let changed = false;
  const own = () => { if (!changed) { out = cells.map((row) => [...row]); s = cloneSheet(sheet); changed = true; } };
  let t = tables.find((x) => !x.totals && r === x.r1 + 1 && c >= x.c0 && c <= x.c1 && r > x.r0);
  if (t) {
    own();
    const old = t;
    t = { ...t, r1: r };
    // Calculated columns: a column whose data rows hold the same formula (moved by row) gets it in the new row.
    for (let j = t.c0; j <= t.c1; j++) {
      if (j === c) continue;
      const firstF = s.formulas[cellKey(t.r0 + 1, j)];
      if (!firstF || s.formulas[cellKey(r, j)] != null || !blank(out[r]?.[j])) continue;
      let same = true;
      for (let i = t.r0 + 2; i < r && same; i++) same = s.formulas[cellKey(i, j)] === shiftFormula(firstF, i - t.r0 - 1, 0);
      if (same) s.formulas[cellKey(r, j)] = shiftFormula(firstF, r - t.r0 - 1, 0);
    }
    s = paintTable(withTable(s, t), t, old);
  } else if ((t = tables.find((x) => c === x.c1 + 1 && r >= x.r0 && r <= x.r1))) {
    own();
    const old = t;
    t = { ...t, c1: c };
    while (out.length <= t.r0) out.push([]);
    if (blank(out[t.r0][c])) {
      const names = new Set(columnNames(out, old).map(U));
      let n = c - t.c0 + 1;
      while (names.has(U(`Column${n}`))) n++;
      out[t.r0][c] = `Column${n}`;
    }
    s = paintTable(withTable(s, t), t, old);
  }
  // A formula typed in a table column whose other data cells are empty fills the column.
  const home = (s?.tables ?? []).find((x) => r > x.r0 && r <= (x.totals ? x.r1 - 1 : x.r1) && c >= x.c0 && c <= x.c1);
  if (home && isFormula(input)) {
    const [first, last] = dataRows(home);
    let empty = true;
    for (let i = first; i <= last && empty; i++) if (i !== r && (!blank(out[i]?.[c]) || s.formulas[cellKey(i, c)])) empty = false;
    if (empty && last > first) {
      own();
      const f = s.formulas[cellKey(r, c)] ?? input;
      for (let i = first; i <= last; i++) if (i !== r) s.formulas[cellKey(i, c)] = shiftFormula(f, i - r, 0);
    }
  }
  return changed ? { cells: recalcSheet(out, s), sheet: s } : { cells, sheet };
}

/** The tables formulas read (the calculation's workbook facts): this sheet's (sheet null) and others' by name. */
export function formulaTables(sheet, others = []) {
  return [...(sheet?.tables ?? []).map((t) => ({ ...t, sheet: null })), ...others];
}

// ───────────────────────── file form

const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** A formula in the file's form: "[@Price]" is written "Sales[[#This Row],[Price]]" (the table named). */
export function tableFormulaForFile(formula, sheet, r, c) {
  return rewriteTableRefs(formula, (tk) => {
    if (tk.t !== 'table') return undefined;
    const t = tk.table ? tableNamed(sheet, tk.table) : tableAt(sheet, r, c);
    if (!t) return undefined;
    let spec;
    try { spec = tableSpec(tk.inner); } catch { return undefined; }
    const items = [...spec.parts].map((p) => ({ all: '[#All]', data: '[#Data]', headers: '[#Headers]', totals: '[#Totals]', row: '[#This Row]' })[p]);
    const cols = spec.cols ? (spec.cols[0] === spec.cols[1] ? `[${columnRef(spec.cols[0])}]` : `[${columnRef(spec.cols[0])}]:[${columnRef(spec.cols[1])}]`) : null;
    const all = [...items, ...(cols ? [cols] : [])];
    const name = tk.table ?? t.name;
    if (!all.length) return `${name}[]`;
    if (all.length === 1 && cols && !cols.includes(':')) return `${name}${cols}`;
    return `${name}[${all.join(',')}]`;
  });
}

/** A table part of the file: { xml } for table `id` (its column names from the header row). */
export function tableXml(t, cells, id, formulas = {}) {
  const names = columnNames(cells, t);
  const ref = `${addressOf(t.r0, t.c0)}:${addressOf(t.r1, t.c1)}`;
  const filterRef = `${addressOf(t.r0, t.c0)}:${addressOf(t.totals ? t.r1 - 1 : t.r1, t.c1)}`;
  const fileFn = { average: 'average', count: 'count', countNums: 'countNums', max: 'max', min: 'min', sum: 'sum', stdDev: 'stdDev', var: 'var' };
  const cols = names.map((n, j) => {
    const fn = t.totals ? t.totalFns?.[n] : null;
    const label = t.totals && j === 0 && !fn ? ' totalsRowLabel="Total"' : '';
    const calc = formulas[cellKey(dataRows(t)[0], t.c0 + j)];
    const calcXml = calc ? `<calculatedColumnFormula>${xmlEsc(calc.slice(1))}</calculatedColumnFormula>` : '';
    return `<tableColumn id="${j + 1}" name="${xmlEsc(n)}"${fn && fileFn[fn] ? ` totalsRowFunction="${fileFn[fn]}"` : ''}${label}>${calcXml}</tableColumn>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="${id}" name="${xmlEsc(t.name)}" displayName="${xmlEsc(t.name)}" ref="${ref}"${t.header === false ? ' headerRowCount="0"' : ''}${t.totals ? ' totalsRowCount="1"' : ' totalsRowShown="0"'}>${t.filter !== false && t.header !== false ? `<autoFilter ref="${filterRef}"/>` : ''}<tableColumns count="${names.length}">${cols}</tableColumns><tableStyleInfo name="${FILE_STYLES[t.style] ?? FILE_STYLES.blue}" showFirstColumn="${t.firstCol ? 1 : 0}" showLastColumn="${t.lastCol ? 1 : 0}" showRowStripes="${t.banded !== false ? 1 : 0}" showColumnStripes="${t.bandedCols ? 1 : 0}"/></table>`;
}

/** A table part read from a file → a table of the sheet (rows moved by `dr`, as the sheet was read), or null. */
export function tableFromXml(xml, dr = 0) {
  const attr = (name, src = xml) => new RegExp(`<table\\b[^>]*\\s${name}="([^"]*)"`).exec(src)?.[1];
  const dec = (s) => String(s ?? '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const ref = attr('ref');
  const name = dec(attr('displayName') ?? attr('name'));
  const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i.exec(ref ?? '');
  if (!m || !name) return null;
  const col = (L) => { let n = 0; for (const ch of L.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  const style = /<tableStyleInfo\b[^>]*\bname="([^"]*)"/.exec(xml)?.[1] ?? '';
  const flag = (k, d) => { const v = new RegExp(`<tableStyleInfo\\b[^>]*\\b${k}="([^"]*)"`).exec(xml)?.[1]; return v == null ? d : v === '1' || v === 'true'; };
  const kind = Object.entries(FILE_STYLES).find(([, v]) => v === style)?.[0]
    ?? (/Medium(9|16|23)|Light(9|16)|Dark(2|9)/.test(style) ? 'blue' : /(Medium|Light)(7|14|21|28)/.test(style) ? 'green' : /(Medium|Light)(3|10|17|24)/.test(style) ? 'orange' : /(Medium|Light)(1|4|8|15|22)\b/.test(style) ? 'gray' : 'blue');
  const totals = Number(/<table\b[^>]*\stotalsRowCount="(\d+)"/.exec(xml)?.[1] ?? 0) > 0;
  const fileFn = { average: 'average', count: 'count', countNums: 'countNums', max: 'max', min: 'min', sum: 'sum', stdDev: 'stdDev', var: 'var' };
  const totalFns = {};
  for (const c of xml.matchAll(/<tableColumn\b([^>]*?)\/?>/g)) {
    const n = dec(/\bname="([^"]*)"/.exec(c[1])?.[1]);
    const fn = /\btotalsRowFunction="([^"]*)"/.exec(c[1])?.[1];
    if (n && fn && fileFn[fn]) totalFns[n] = fileFn[fn];
  }
  return {
    name, r0: Number(m[2]) - 1 + dr, c0: col(m[1]), r1: Number(m[4]) - 1 + dr, c1: col(m[3]), style: kind, totals,
    banded: flag('showRowStripes', true), ...(flag('showColumnStripes', false) ? { bandedCols: true } : {}), ...(flag('showFirstColumn', false) ? { firstCol: true } : {}), ...(flag('showLastColumn', false) ? { lastCol: true } : {}),
    filter: /<autoFilter\b/.test(xml), ...(Object.keys(totalFns).length ? { totalFns } : {}),
    ...(/<table\b[^>]*\sheaderRowCount="0"/.test(xml) ? { header: false, columns: [...xml.matchAll(/<tableColumn\b[^>]*?\bname="([^"]*)"/g)].map((c) => dec(c[1])) } : {}),
  };
}
