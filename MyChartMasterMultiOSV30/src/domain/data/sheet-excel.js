// More spreadsheet tools for the data editor (src/sheet.js), as pure functions over the sheet model of ./sheet.js:
// merged cells, hidden rows and columns, row heights, notes, links, data validation, sorting by several keys,
// fill series, subtotals, pivot tables, goal seek, inserting / deleting cells with a shift, tracing precedents and
// dependents, cell styles, filter conditions and sheet protection. No DOM.
import { cellText, normalizeCell, parseDate, parseNumber } from './table.js';
import { evaluate, formulaRanges, isFormula, parseRange, shiftFormula, withNames } from './formula.js';
import { cellKey, cloneSheet, emptySheet, recalcSheet, splitKey, usedSize } from './sheet.js';

const empty = (v) => v == null || v === '';
const copyCells = (cells) => cells.map((row) => [...row]);
const inside = (b, r, c) => r >= b.r0 && r <= b.r1 && c >= b.c0 && c <= b.c1;
const overlaps = (a, b) => a.r0 <= b.r1 && b.r0 <= a.r1 && a.c0 <= b.c1 && b.c0 <= a.c1;
const range = (a, b) => { const out = []; for (let i = a; i <= b; i++) out.push(i); return out; };
const sheetOf = (sheet) => cloneSheet(sheet) ?? emptySheet();
const calc = (cells, s) => recalcSheet(cells, s);

// ───────────────────────── merged cells

/** The merged area that holds (r, c), or null. */
export const mergeAt = (sheet, r, c) => (sheet?.merges ?? []).find((m) => inside(m, r, c)) ?? null;

/** A box grown until no merged area sticks out of it (selections snap to whole merged areas, as spreadsheets do). */
export function expandToMerges(sheet, box) {
  const out = { ...box };
  let grown = true;
  while (grown) {
    grown = false;
    for (const m of sheet?.merges ?? []) {
      if (!overlaps(out, m)) continue;
      const next = { r0: Math.min(out.r0, m.r0), c0: Math.min(out.c0, m.c0), r1: Math.max(out.r1, m.r1), c1: Math.max(out.c1, m.c1) };
      if (next.r0 !== out.r0 || next.c0 !== out.c0 || next.r1 !== out.r1 || next.c1 !== out.c1) { Object.assign(out, next); grown = true; }
    }
  }
  return out;
}

/**
 * Merges the box (or, with `across`, each of its rows) into one cell: the top-left value stays, the other values and
 * formulas of the area are cleared (as spreadsheet programs warn). `center` also centres the text. Returns { cells, sheet, lost }.
 */
export function mergeCells(cells, sheet, box, { across = false, center = false } = {}) {
  const s = sheetOf(sheet);
  const out = copyCells(cells);
  const areas = across ? range(box.r0, box.r1).map((r) => ({ r0: r, r1: r, c0: box.c0, c1: box.c1 })) : [{ ...box }];
  s.merges = (s.merges ?? []).filter((m) => !overlaps(m, box));
  let lost = 0;
  for (const a of areas) {
    if (a.r0 === a.r1 && a.c0 === a.c1) continue;
    for (let r = a.r0; r <= a.r1; r++) for (let c = a.c0; c <= a.c1; c++) {
      if (r === a.r0 && c === a.c0) continue;
      if (!empty(out[r]?.[c]) || s.formulas[cellKey(r, c)]) lost++;
      if (out[r]) out[r][c] = null;
      delete s.formulas[cellKey(r, c)];
    }
    s.merges.push(a);
    if (center) s.formats[cellKey(a.r0, a.c0)] = { ...(s.formats[cellKey(a.r0, a.c0)] ?? {}), align: 'center' };
  }
  if (!s.merges.length) delete s.merges;
  return { cells: calc(out, s), sheet: s, lost };
}

/** Splits every merged area that touches the box. */
export function unmergeCells(sheet, box) {
  const s = sheetOf(sheet);
  s.merges = (s.merges ?? []).filter((m) => !overlaps(m, box));
  if (!s.merges.length) delete s.merges;
  return s;
}

// ───────────────────────── rows and columns: hidden, heights

/** Hides (or shows) rows ('hiddenRows') or columns ('hiddenCols') of a list. */
export function setHidden(sheet, key, list, hidden) {
  const s = sheetOf(sheet);
  const map = { ...(s[key] ?? {}) };
  for (const i of list) { if (hidden) map[i] = true; else delete map[i]; }
  if (Object.keys(map).length) s[key] = map; else delete s[key];
  return s;
}

/** Sets row heights ('heights') or column widths ('widths') of a list (null: back to the default). */
export function setSizes(sheet, key, list, px) {
  const s = sheetOf(sheet);
  const map = { ...(s[key] ?? {}) };
  for (const i of list) { if (px == null) delete map[i]; else map[i] = Math.round(px); }
  if (Object.keys(map).length || key === 'widths') s[key] = map; else delete s[key];
  return s;
}

// ───────────────────────── notes and links

/** Sets (or with an empty value removes) a note ('notes') or a link ('links') on every cell of a box. */
export function setCellText(sheet, key, box, value) {
  const s = sheetOf(sheet);
  const map = { ...(s[key] ?? {}) };
  for (let r = box.r0; r <= box.r1; r++) for (let c = box.c0; c <= box.c1; c++) {
    if (value == null || value === '') delete map[cellKey(r, c)]; else map[cellKey(r, c)] = String(value);
  }
  if (Object.keys(map).length) s[key] = map; else delete s[key];
  return s;
}

/** A link as something that can be opened: web addresses get https://, mail addresses mailto:, cell addresses stay. */
export function linkTarget(text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  if (/^(https?|mailto|ftp|file):/i.test(t)) return { kind: 'url', url: t };
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return { kind: 'url', url: `mailto:${t}` };
  const box = parseRange(t.replace(/^#/, '').replace(/\$/g, ''));
  if (box) return { kind: 'cell', box };
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(t)) return { kind: 'url', url: `https://${t}` };
  return null;
}

// ───────────────────────── data validation

/** The validation rule of a cell (the first rule whose box holds it), or null. */
export const validationAt = (sheet, r, c) => (sheet?.valid ?? []).find((v) => inside(v.box, r, c)) ?? null;

/** Puts a rule on a box (rules inside the box go; it wins over rules it overlaps). `rule` null removes them. */
export function setValidation(sheet, box, rule) {
  const s = sheetOf(sheet);
  const kept = (s.valid ?? []).filter((v) => !(v.box.r0 >= box.r0 && v.box.r1 <= box.r1 && v.box.c0 >= box.c0 && v.box.c1 <= box.c1));
  s.valid = rule ? [{ ...rule, box: { ...box } }, ...kept] : kept.filter((v) => !overlaps(v.box, box));
  if (!s.valid.length) delete s.valid;
  return s;
}

/** The items of a list rule: "a,b,c" (or ; separated), or the values of a range ("=A2:A9", "$A$2:$A$9", a name). */
export function listItems(rule, cells, sheet) {
  const src = String(rule?.list ?? '').trim();
  if (!src) return [];
  const ref = src.replace(/^=/, '').replace(/\$/g, '');
  const named = sheet?.names ? Object.entries(sheet.names).find(([k]) => k.toUpperCase() === ref.toUpperCase())?.[1] : null;
  const box = parseRange(named ? named.replace(/\$/g, '') : ref);
  if (box && (src.startsWith('=') || named || /^\$?[A-Za-z]{1,3}\$?\d+(:\$?[A-Za-z]{1,3}\$?\d+)?$/.test(src))) {
    const out = [];
    for (let r = box.r0; r <= box.r1; r++) for (let c = box.c0; c <= box.c1; c++) { const v = cells[r]?.[c]; if (!empty(v)) out.push(cellText(v)); }
    return [...new Set(out)];
  }
  return src.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
}

const asNumber = (v) => (typeof v === 'number' ? v : parseNumber(String(v ?? '')));
const asDay = (v) => { if (typeof v === 'number') return v; const d = parseDate(String(v ?? '')); return d == null ? null : Math.round(d / 86400000); };
function compareOp(op, x, a, b) {
  switch (op) {
    case 'between': return x >= Math.min(a, b) && x <= Math.max(a, b);
    case 'notBetween': return x < Math.min(a, b) || x > Math.max(a, b);
    case 'eq': return x === a;
    case 'ne': return x !== a;
    case 'gt': return x > a;
    case 'lt': return x < a;
    case 'ge': return x >= a;
    case 'le': return x <= a;
    default: return true;
  }
}

/** Whether a value passes a rule (empty passes unless the rule says `noBlank`). */
export function passesRule(rule, value, { cells = [[]], sheet = null, at = { r: 0, c: 0 } } = {}) {
  if (!rule) return true;
  if (empty(value)) return !rule.noBlank;
  switch (rule.type) {
    case 'list': {
      const items = listItems(rule, cells, sheet).map((x) => x.toLowerCase());
      return items.includes(cellText(value).toLowerCase());
    }
    case 'whole': case 'decimal': {
      const x = asNumber(value);
      if (x == null || (rule.type === 'whole' && !Number.isInteger(x))) return false;
      return compareOp(rule.op ?? 'between', x, asNumber(rule.a) ?? 0, asNumber(rule.b) ?? 0);
    }
    case 'date': {
      const x = asDay(value);
      if (x == null) return false;
      return compareOp(rule.op ?? 'between', x, asDay(rule.a) ?? 0, asDay(rule.b) ?? 0);
    }
    case 'textLength': return compareOp(rule.op ?? 'between', [...cellText(value)].length, asNumber(rule.a) ?? 0, asNumber(rule.b) ?? 0);
    case 'custom': {
      // A formula that must be TRUE, as written for the box's first cell and moved to this one.
      if (!isFormula(rule.formula ?? '')) return true;
      const f = shiftFormula(rule.formula, at.r - (rule.box?.r0 ?? at.r), at.c - (rule.box?.c0 ?? at.c));
      const get = (r, c) => (r === at.r && c === at.c ? value : cells[r]?.[c] ?? null);
      const v = withNames(sheet?.names, () => evaluate(f, { get, at }));
      return v === true || v === 'TRUE' || (typeof v === 'number' && v !== 0);
    }
    default: return true;
  }
}

/** Cells whose value breaks their rule (Data › Circle invalid data). */
export function invalidCells(cells, sheet) {
  const out = [];
  for (const rule of sheet?.valid ?? []) {
    const used = usedSize(cells, sheet);
    for (let r = rule.box.r0; r <= Math.min(rule.box.r1, used.rows - 1); r++) for (let c = rule.box.c0; c <= Math.min(rule.box.c1, used.cols - 1); c++) {
      if (validationAt(sheet, r, c) !== rule) continue;
      if (!passesRule(rule, cells[r]?.[c] ?? null, { cells, sheet, at: { r, c } })) out.push({ r, c });
    }
  }
  return out;
}

// ───────────────────────── sorting by several keys

/**
 * Sorts the rows of a box (never the header row) by keys [{ c, dir: 1 | -1 }] in turn; formulas and formats move
 * with their rows. Empty cells go last whatever the direction.
 */
export function sortByKeys(cells, sheet, box, keys, locale = 'ko') {
  const r0 = Math.max(1, box.r0);
  const out = copyCells(cells);
  const s = sheetOf(sheet);
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const order = range(r0, box.r1).filter((r) => r < out.length);
  const cmp = (x, y, dir) => {
    if (empty(x) && empty(y)) return 0;
    if (empty(x)) return 1;
    if (empty(y)) return -1;
    const nx = typeof x === 'number' ? x : null;
    const ny = typeof y === 'number' ? y : null;
    if (nx != null && ny != null) return dir * (nx - ny);
    if (nx != null) return -dir;
    if (ny != null) return dir;
    return dir * collator.compare(String(x), String(y));
  };
  order.sort((a, b) => { for (const k of keys) { const d = cmp(out[a]?.[k.c] ?? null, out[b]?.[k.c] ?? null, k.dir); if (d) return d; } return a - b; });
  const old = { cells: order.map((r) => (out[r] ?? []).slice()), formulas: {}, formats: {} };
  for (const r of order) for (let c = box.c0; c <= box.c1; c++) { const k = cellKey(r, c); if (s.formulas[k]) old.formulas[k] = s.formulas[k]; if (s.formats[k]) old.formats[k] = s.formats[k]; delete s.formulas[k]; delete s.formats[k]; }
  order.forEach((from, i) => {
    const to = r0 + i;
    while (out.length <= to) out.push([]);
    for (let c = box.c0; c <= box.c1; c++) {
      out[to][c] = old.cells[i][c] ?? null;
      const f = old.formulas[cellKey(from, c)];
      if (f) s.formulas[cellKey(to, c)] = shiftFormula(f, to - from, 0);
      const fm = old.formats[cellKey(from, c)];
      if (fm) s.formats[cellKey(to, c)] = fm;
    }
  });
  return { cells: calc(out, s), sheet: s };
}

// ───────────────────────── fill series

const isoDay = (d) => d.toISOString().slice(0, 10);
/**
 * Home › Fill › Series: from the first cell of each line of the box, values going down the rows ('cols' — one
 * series per column) or across ('rows'): linear (+ step), growth (× step) or dates (step days, weekdays, months or
 * years), stopping at `stop` when given. Returns { cells, sheet }.
 */
export function fillSeries(cells, sheet, box, { direction = 'cols', type = 'linear', step = 1, stop = null, unit = 'day' } = {}) {
  const out = copyCells(cells);
  const s = sheetOf(sheet);
  const lines = direction === 'cols' ? range(box.c0, box.c1) : range(Math.max(1, box.r0), box.r1);
  for (const line of lines) {
    const at = (i) => (direction === 'cols' ? [i, line] : [line, i]);
    const idx = direction === 'cols' ? range(Math.max(1, box.r0), box.r1) : range(box.c0, box.c1);
    const [fr, fc] = at(idx[0]);
    const first = out[fr]?.[fc];
    if (empty(first)) continue;
    if (type === 'date') {
      const d0 = typeof first === 'number' ? new Date(Math.round((first - 25569) * 86400000)) : parseDate(String(first)) != null ? new Date(parseDate(String(first))) : null;
      if (!d0) continue;
      const end = stop != null && parseDate(String(stop)) != null ? parseDate(String(stop)) : null;
      let d = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate()));
      // Months and years count from the first date, the day kept (or the month's last day: Jan 31 → Feb 29 → Mar 31).
      const nthMonth = (months) => { const y = d0.getUTCFullYear(); const m = d0.getUTCMonth() + months; const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m, Math.min(d0.getUTCDate(), last))); };
      for (let k = 1; k < idx.length; k++) {
        if (unit === 'weekday') { let left = Math.abs(step); while (left > 0) { d.setUTCDate(d.getUTCDate() + Math.sign(step || 1)); if (d.getUTCDay() % 6 !== 0) left--; } }
        else if (unit === 'month') d = nthMonth(step * k);
        else if (unit === 'year') d = nthMonth(12 * step * k);
        else d.setUTCDate(d.getUTCDate() + step);
        if (end != null && (step >= 0 ? d.getTime() > end : d.getTime() < end)) break;
        const [r, c] = at(idx[k]);
        while (out.length <= r) out.push([]);
        out[r][c] = isoDay(d);
        delete s.formulas[cellKey(r, c)];
      }
      continue;
    }
    let x = typeof first === 'number' ? first : parseNumber(String(first));
    if (x == null) continue;
    for (let k = 1; k < idx.length; k++) {
      x = type === 'growth' ? x * step : x + step;
      if (stop != null && Number.isFinite(Number(stop)) && (step >= (type === 'growth' ? 1 : 0) ? x > Number(stop) : x < Number(stop))) break;
      const [r, c] = at(idx[k]);
      while (out.length <= r) out.push([]);
      out[r][c] = Math.round(x * 1e10) / 1e10;
      delete s.formulas[cellKey(r, c)];
    }
  }
  return { cells: calc(out, s), sheet: s };
}

// ───────────────────────── subtotals

export const SUBTOTAL_FUNCTIONS = { sum: 9, count: 3, average: 1, max: 4, min: 5, product: 6 };
/**
 * Data › Subtotal: the rows of the box (sorted by column `by`) get a subtotal row after each run of equal values
 * and a grand total at the end, with =SUBTOTAL(n, …) formulas under the `cols` columns. The labels read
 * "<value> <label>" / `grand`. Returns { cells, sheet, groups }.
 */
export function subtotals(cells, sheet, box, { by, fn = 'sum', cols = [], label = 'Total', grand = 'Grand Total' }) {
  const n = SUBTOTAL_FUNCTIONS[fn] ?? 9;
  const r0 = Math.max(1, box.r0);
  const body = range(r0, Math.min(box.r1, cells.length - 1));
  const out = cells.slice(0, r0).map((row) => [...row]);
  const s = sheetOf(sheet);
  // Formulas inside the block move with their rows; formats too.
  const oldFormulas = {};
  const oldFormats = {};
  for (const r of body) for (let c = box.c0; c <= box.c1; c++) {
    const k = cellKey(r, c);
    if (s.formulas[k]) { oldFormulas[k] = s.formulas[k]; delete s.formulas[k]; }
    if (s.formats[k]) { oldFormats[k] = s.formats[k]; delete s.formats[k]; }
  }
  const tail = cells.slice(box.r1 + 1).map((row) => [...row]);
  // What is under the block moves down later with its formulas and formats.
  const belowF = {};
  const belowM = {};
  for (const [k, f] of Object.entries(s.formulas)) { const [r] = splitKey(k); if (r > box.r1) { belowF[k] = f; delete s.formulas[k]; } }
  for (const [k, f] of Object.entries(s.formats)) { const [r] = splitKey(k); if (r > box.r1) { belowM[k] = f; delete s.formats[k]; } }
  let groups = 0;
  let start = out.length;
  const addTotal = (r, key, first, last, text) => {
    const row = [];
    row[by] = text;
    out.push(row);
    for (const c of cols) s.formulas[cellKey(r, c)] = `=SUBTOTAL(${n},${colRef(c, first, last)})`;
    s.formats[cellKey(r, by)] = { b: true };
    for (const c of cols) s.formats[cellKey(r, c)] = { b: true };
    void key;
  };
  for (let i = 0; i < body.length; i++) {
    const from = body[i];
    const to = out.length;
    out.push([...(cells[from] ?? [])]);
    for (let c = box.c0; c <= box.c1; c++) {
      const k = cellKey(from, c);
      if (oldFormulas[k]) s.formulas[cellKey(to, c)] = shiftFormula(oldFormulas[k], to - from, 0);
      if (oldFormats[k]) s.formats[cellKey(to, c)] = oldFormats[k];
    }
    const v = cellText(cells[from]?.[by] ?? null);
    const next = i + 1 < body.length ? cellText(cells[body[i + 1]]?.[by] ?? null) : null;
    if (next !== v) { addTotal(out.length, v, start, out.length - 1, `${v} ${label}`.trim()); groups++; start = out.length; }
  }
  const lastData = out.length - 1;
  addTotal(out.length, null, r0, lastData, grand);
  const moved = out.length - (box.r1 + 1);
  for (const [k, f] of Object.entries(belowF)) { const [r, c] = splitKey(k); s.formulas[cellKey(r + moved, c)] = f; }
  for (const [k, f] of Object.entries(belowM)) { const [r, c] = splitKey(k); s.formats[cellKey(r + moved, c)] = f; }
  for (const row of tail) out.push(row);
  return { cells: calc(out, s), sheet: s, groups };
}
const colRef = (c, r0, r1) => { const L = letters(c); return `${L}${r0 + 1}:${L}${r1 + 1}`; };
const letters = (c) => { let n = c + 1; let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

// ───────────────────────── pivot table

export const PIVOT_AGGREGATES = ['sum', 'count', 'average', 'max', 'min'];
/**
 * Insert › Pivot table: the box's rows (row r0 holds the field names) summarized — one row per value of field
 * `rows`, one column per value of field `cols` (or one column), cells = `agg` of field `value`, with totals.
 * Returns { names, rows } (a table for a new sheet).
 */
export function pivotTable(cells, box, { rows: rf, cols: cf = null, value: vf, agg = 'sum', total = 'Total', locale = 'ko' }) {
  const head = cells[box.r0] ?? [];
  const records = range(box.r0 + 1, Math.min(box.r1, cells.length - 1)).map((r) => cells[r] ?? []).filter((row) => row.some((v) => !empty(v)));
  const collator = new Intl.Collator(locale, { numeric: true });
  const keysOf = (c) => [...new Set(records.map((row) => cellText(row[c] ?? null)))].sort((a, b) => collator.compare(a, b));
  const rowKeys = keysOf(rf);
  const colKeys = cf == null ? [null] : keysOf(cf);
  const reduce = (list) => {
    const xs = list.map((v) => (typeof v === 'number' ? v : parseNumber(String(v ?? '')))).filter((x) => x != null);
    switch (agg) {
      case 'count': return list.filter((v) => !empty(v)).length;
      case 'average': return xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 1e10) / 1e10 : null;
      case 'max': return xs.length ? xs.reduce((a, b) => Math.max(a, b)) : null;
      case 'min': return xs.length ? xs.reduce((a, b) => Math.min(a, b)) : null;
      default: return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) * 1e10) / 1e10 : null;
    }
  };
  const pick = (rk, ck) => records.filter((row) => (rk == null || cellText(row[rf] ?? null) === rk) && (ck == null || cellText(row[cf] ?? null) === ck)).map((row) => row[vf] ?? null);
  const fieldName = (c) => cellText(head[c] ?? null) || letters(c);
  const names = [fieldName(rf), ...(cf == null ? [`${fieldName(vf)}`] : colKeys.map((k) => k || '(blank)')), ...(cf == null ? [] : [total])];
  const rows = rowKeys.map((rk) => [rk || '(blank)', ...colKeys.map((ck) => reduce(pick(rk, ck))), ...(cf == null ? [] : [reduce(pick(rk, null))])]);
  rows.push([total, ...colKeys.map((ck) => reduce(pick(null, ck))), ...(cf == null ? [] : [reduce(pick(null, null))])]);
  return { names, rows };
}

// ───────────────────────── goal seek

/**
 * Data › What-if › Goal seek: the value of the (plain) cell `changing` that makes the formula cell `target` equal
 * `goal` — secant steps, then bisection over a bracket. Returns { ok, value, result, cells, sheet }.
 */
export function goalSeek(cells, sheet, target, goal, changing) {
  const key = cellKey(target.r, target.c);
  if (!sheet?.formulas?.[key]) return { ok: false, reason: 'notFormula' };
  if (sheet.formulas[cellKey(changing.r, changing.c)]) return { ok: false, reason: 'changingFormula' };
  const at = (x) => {
    const out = copyCells(cells);
    while (out.length <= changing.r) out.push([]);
    out[changing.r][changing.c] = x;
    const v = calc(out, sheet)[target.r]?.[target.c];
    return typeof v === 'number' ? v - goal : NaN;
  };
  let x0 = typeof cells[changing.r]?.[changing.c] === 'number' ? cells[changing.r][changing.c] : 0;
  let x1 = x0 === 0 ? 1 : x0 * 1.1;
  let f0 = at(x0);
  let f1 = at(x1);
  let best = Math.abs(f0) < Math.abs(f1) ? x0 : x1;
  for (let i = 0; i < 100 && Number.isFinite(f1) && Number.isFinite(f0); i++) {
    if (Math.abs(f1) < 1e-9) { best = x1; break; }
    const d = f1 - f0;
    if (d === 0) break;
    const x2 = x1 - (f1 * (x1 - x0)) / d;
    x0 = x1; f0 = f1; x1 = x2; f1 = at(x1);
    if (Math.abs(f1) < Math.abs(at(best))) best = x1;
  }
  if (!(Math.abs(at(best)) < 1e-6)) {
    // Bisection over a widening bracket around the start.
    let lo = -1; let hi = 1;
    for (let k = 0; k < 60 && Math.sign(at(lo)) === Math.sign(at(hi)); k++) { lo *= 2; hi *= 2; }
    if (Math.sign(at(lo)) !== Math.sign(at(hi))) {
      for (let k = 0; k < 200; k++) { const mid = (lo + hi) / 2; if (Math.sign(at(mid)) === Math.sign(at(lo))) lo = mid; else hi = mid; }
      best = (lo + hi) / 2;
    }
  }
  const ok = Math.abs(at(best)) < 1e-6 * Math.max(1, Math.abs(goal));
  const value = Math.round(best * 1e10) / 1e10;
  const out = copyCells(cells);
  while (out.length <= changing.r) out.push([]);
  out[changing.r][changing.c] = value;
  const done = calc(out, sheet);
  return { ok, value, result: done[target.r]?.[target.c], cells: done, sheet: cloneSheet(sheet) };
}

// ───────────────────────── insert / delete cells with a shift

/**
 * Inserts empty cells over the box, pushing the cells below down ('down') or the cells on the right to the right
 * ('right'), or deletes the box's cells, pulling the cells below up ('up') or from the right left ('left'). Values,
 * formulas (moved like a cut) and formats move. Returns { cells, sheet }.
 */
export function shiftCells(cells, sheet, box, dir) {
  const out = copyCells(cells);
  const s = sheetOf(sheet);
  const used = usedSize(cells, sheet);
  const h = box.r1 - box.r0 + 1;
  const w = box.c1 - box.c0 + 1;
  const vertical = dir === 'down' || dir === 'up';
  const lines = vertical ? range(box.c0, box.c1) : range(Math.max(1, box.r0), box.r1);
  const far = vertical ? used.rows + h : used.cols + w;
  for (const line of lines) {
    const get = (i) => (vertical ? [i, line] : [line, i]);
    const start = vertical ? Math.max(1, box.r0) : box.c0;
    const n = vertical ? h : w;
    const snapshot = [];
    for (let i = start; i < far; i++) { const [r, c] = get(i); const k = cellKey(r, c); snapshot.push({ v: out[r]?.[c] ?? null, f: s.formulas[k], m: s.formats[k] }); delete s.formulas[k]; delete s.formats[k]; if (out[r]) out[r][c] = null; }
    snapshot.forEach((cell, k) => {
      const from = start + k;
      const to = dir === 'down' || dir === 'right' ? from + n : from - n;
      if (dir === 'up' || dir === 'left') { if (from < start + n) return; }
      const [r, c] = get(to);
      const [fr, fc] = get(from);
      while (out.length <= r) out.push([]);
      out[r][c] = cell.v;
      if (cell.f) s.formulas[cellKey(r, c)] = shiftFormula(cell.f, r - fr, c - fc);
      if (cell.m) s.formats[cellKey(r, c)] = cell.m;
    });
  }
  return { cells: calc(out, s), sheet: s };
}

// ───────────────────────── tracing

/** The boxes a cell's formula reads (Formulas › Trace precedents). */
export function precedents(sheet, r, c) {
  const f = sheet?.formulas?.[cellKey(r, c)];
  if (!f) return [];
  const boxes = formulaRanges(f, { rows: 1048576, cols: 16384 });
  // Defined names in the formula read their ranges too.
  for (const [name, def] of Object.entries(sheet.names ?? {})) {
    if (new RegExp(`(^|[^A-Za-z0-9_.])${name.replace(/[.]/g, '\\.')}([^A-Za-z0-9_.(]|$)`, 'i').test(f.slice(1))) { const b = parseRange(def.replace(/\$/g, '')); if (b) boxes.push(b); }
  }
  // A range used twice (=B2*B2) is one precedent.
  const seen = new Set();
  return boxes.filter((b) => { const k = `${b.r0},${b.c0},${b.r1},${b.c1}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

/** The formula cells that read a cell (Formulas › Trace dependents). */
export function dependents(sheet, r, c) {
  const out = [];
  for (const key of Object.keys(sheet?.formulas ?? {})) {
    const [fr, fc] = splitKey(key);
    if (precedents(sheet, fr, fc).some((b) => inside(b, r, c))) out.push({ r: fr, c: fc });
  }
  return out;
}

// ───────────────────────── cell styles

/** Home › Cell styles: a format each (the colours of the spreadsheet's built-in styles). */
export const CELL_STYLES = {
  normal: null,
  good: { fill: '#c6efce', color: '#006100' },
  bad: { fill: '#ffc7ce', color: '#9c0006' },
  neutral: { fill: '#ffeb9c', color: '#9c5700' },
  title: { b: true, fs: 18, color: '#44546a' },
  heading1: { b: true, fs: 15, color: '#44546a', bd: 'b', bw: 2, bc: '#4472c4' },
  heading2: { b: true, fs: 13, color: '#44546a', bd: 'b', bw: 2, bc: '#a2b8e1' },
  heading3: { b: true, fs: 11, color: '#44546a', bd: 'b', bc: '#8ea9db' },
  total: { b: true, bd: 'tb', bw: 2 },
  input: { fill: '#ffcc99', color: '#3f3f76', bd: 'tblr', bc: '#7f7f7f' },
  output: { b: true, fill: '#f2f2f2', color: '#3f3f3f', bd: 'tblr', bc: '#3f3f3f' },
  calculation: { b: true, fill: '#f2f2f2', color: '#fa7d00', bd: 'tblr', bc: '#7f7f7f' },
  check: { b: true, fill: '#a5a5a5', color: '#ffffff', bd: 'tblr', bw: 2, bc: '#3f3f3f' },
  note: { fill: '#ffffcc', bd: 'tblr', bc: '#b2b2b2' },
  warning: { color: '#ff0000' },
  explanatory: { i: true, color: '#7f7f7f' },
  accent1: { fill: '#4472c4', color: '#ffffff' },
  accent2: { fill: '#ed7d31', color: '#ffffff' },
  accent3: { fill: '#a5a5a5', color: '#ffffff' },
  accent4: { fill: '#ffc000', color: '#000000' },
};
/** The keys a cell style sets (applying another style clears them first). */
export const STYLE_KEYS = ['fill', 'color', 'b', 'i', 'fs', 'bd', 'bw', 'bc'];

// ───────────────────────── filter conditions

export const FILTER_OPS = ['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'between', 'contains', 'notContains', 'begins', 'ends', 'top', 'bottom', 'aboveAverage', 'belowAverage', 'blank', 'notBlank'];
/** Statistics a column's condition needs (top / bottom N, average). */
export function filterStats(values) {
  const xs = values.map((v) => (typeof v === 'number' ? v : null)).filter((x) => x != null).sort((a, b) => a - b);
  return { xs, average: xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null };
}
/** Whether a cell (its value and what it shows) passes a column's condition { op, a, b }. */
export function passesFilter(cond, value, shown, stats) {
  if (!cond?.op) return true;
  const n = typeof value === 'number' ? value : parseNumber(String(value ?? ''));
  const a = cond.a ?? '';
  const na = parseNumber(String(a));
  const text = String(shown ?? '').toLowerCase();
  const q = String(a).toLowerCase();
  switch (cond.op) {
    case 'eq': return na != null && n != null ? n === na : text === q;
    case 'ne': return na != null && n != null ? n !== na : text !== q;
    case 'gt': return n != null && na != null && n > na;
    case 'ge': return n != null && na != null && n >= na;
    case 'lt': return n != null && na != null && n < na;
    case 'le': return n != null && na != null && n <= na;
    case 'between': { const nb = parseNumber(String(cond.b ?? '')); return n != null && na != null && nb != null && n >= Math.min(na, nb) && n <= Math.max(na, nb); }
    case 'contains': return text.includes(q);
    case 'notContains': return !text.includes(q);
    case 'begins': return text.startsWith(q);
    case 'ends': return text.endsWith(q);
    case 'top': case 'bottom': {
      if (n == null || !stats?.xs.length) return false;
      const k = Math.max(1, Math.trunc(na ?? 10));
      const xs = stats.xs;
      return cond.op === 'top' ? n >= xs[Math.max(0, xs.length - k)] : n <= xs[Math.min(xs.length - 1, k - 1)];
    }
    case 'aboveAverage': return n != null && stats?.average != null && n > stats.average;
    case 'belowAverage': return n != null && stats?.average != null && n < stats.average;
    case 'blank': return empty(value);
    case 'notBlank': return !empty(value);
    default: return true;
  }
}

// ───────────────────────── protection

/** Whether a cell is locked: on a protected sheet every cell is, unless its format says `unlocked`. */
export const lockedAt = (sheet, r, c) => Boolean(sheet?.protect?.on) && !sheet?.formats?.[cellKey(r, c)]?.unlocked && !editRangeOpen(sheet, r, c);
/** Review › Allow Edit Ranges: ranges of a protected sheet that can be changed, freely or after their password. */
const openRanges = new Set();
const inBox = (b, r, c) => b && r >= b.r0 && r <= b.r1 && c >= b.c0 && c <= b.c1;
/** The edit range a cell is in ({ title, box, password }), or null. */
export const editRangeAt = (sheet, r, c) => (sheet?.editRanges ?? []).find((x) => inBox(x.box, r, c)) ?? null;
/** Whether a cell of a protected sheet can be changed through an edit range (no password, or its password given). */
export function editRangeOpen(sheet, r, c) {
  const x = editRangeAt(sheet, r, c);
  return Boolean(x) && (!x.password || openRanges.has(x.title));
}
/** Opens a range with its password (true when it matched); the range stays open while the program runs. */
export function unlockEditRange(sheet, title, password) {
  const x = (sheet?.editRanges ?? []).find((e) => e.title === title);
  if (!x || (x.password && x.password !== password)) return false;
  openRanges.add(title);
  return true;
}
/** Whether any cell of a box is locked. */
export function boxLocked(sheet, box) {
  if (!sheet?.protect?.on) return false;
  for (let r = box.r0; r <= box.r1; r++) for (let c = box.c0; c <= box.c1; c++) if (lockedAt(sheet, r, c)) return true;
  return false;
}

/** A table value typed for a cell (used by the panels' number inputs). */
export const typedValue = (text) => normalizeCell(text);
