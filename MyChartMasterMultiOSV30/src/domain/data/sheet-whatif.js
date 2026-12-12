// What-If Analysis and data tools of a spreadsheet for the data editor (src/sheet.js), as pure functions over the sheet
// model of ./sheet.js: data tables (one and two variables), scenarios and their summary, Consolidate, the
// advanced filter and sparklines. No DOM.
//   scenarios: [{ name, box: { r0, c0, r1, c1 }, values: [[…]], comment? }]   kept with the sheet
//   sparks: { "r,c": { src: "B2:M2", type: 'line' | 'column' | 'winloss', color? } }   a small chart in a cell
import { cellText } from './table.js';
import { criterionTest, parseRange, rangeAddress } from './formula.js';
import { cellKey, cloneSheet, emptySheet, recalcSheet, splitKey } from './sheet.js';

const empty = (v) => v == null || v === '';
const copy = (cells) => cells.map((row) => [...(row ?? [])]);
const put = (cells, r, c, v) => { while (cells.length <= r) cells.push([]); cells[r][c] = v; };

/** The cells with `inputs` ([{ r, c, v }]) typed in (formulas there dropped) and everything calculated again. */
function withInputs(cells, sheet, inputs) {
  const out = copy(cells);
  const s = cloneSheet(sheet) ?? emptySheet();
  for (const { r, c, v } of inputs) { put(out, r, c, v); delete s.formulas[cellKey(r, c)]; }
  return recalcSheet(out, s, { force: true });
}

// ───────────────────────── Data table (What-If Analysis › Data Table)

/**
 * Fills a data table as spreadsheets do. The box's first row / column hold the input values and the formulas:
 *   column input only: values down the first column, formulas along the first row (right of the corner);
 *   row input only:    values along the first row, formulas down the first column;
 *   both:              the formula in the corner, row values along the top, column values down the side.
 * `rowInput` / `colInput` are the cells ({ r, c }) the values go into. Returns { cells, sheet, filled } or { error }.
 */
export function dataTable(cells, sheet, box, { rowInput = null, colInput = null } = {}) {
  if (!rowInput && !colInput) return { error: 'noInput' };
  if (box.r1 <= box.r0 && box.c1 <= box.c0) return { error: 'tooSmall' };
  const out = copy(cells);
  const s = cloneSheet(sheet) ?? emptySheet();
  let filled = 0;
  const write = (r, c, v) => { put(out, r, c, v); delete s.formulas[cellKey(r, c)]; filled++; };
  if (rowInput && colInput) {
    if (!sheet?.formulas?.[cellKey(box.r0, box.c0)]) return { error: 'noFormula' };
    for (let r = box.r0 + 1; r <= box.r1; r++) {
      for (let c = box.c0 + 1; c <= box.c1; c++) {
        const calc = withInputs(cells, sheet, [{ ...rowInput, v: cells[box.r0]?.[c] ?? null }, { ...colInput, v: cells[r]?.[box.c0] ?? null }]);
        write(r, c, calc[box.r0]?.[box.c0] ?? null);
      }
    }
  } else if (colInput) {
    const formulaCols = [];
    for (let c = box.c0 + 1; c <= box.c1; c++) if (sheet?.formulas?.[cellKey(box.r0, c)]) formulaCols.push(c);
    if (!formulaCols.length) return { error: 'noFormula' };
    for (let r = box.r0 + 1; r <= box.r1; r++) {
      const calc = withInputs(cells, sheet, [{ ...colInput, v: cells[r]?.[box.c0] ?? null }]);
      for (const c of formulaCols) write(r, c, calc[box.r0]?.[c] ?? null);
    }
  } else {
    const formulaRows = [];
    for (let r = box.r0 + 1; r <= box.r1; r++) if (sheet?.formulas?.[cellKey(r, box.c0)]) formulaRows.push(r);
    if (!formulaRows.length) return { error: 'noFormula' };
    for (let c = box.c0 + 1; c <= box.c1; c++) {
      const calc = withInputs(cells, sheet, [{ ...rowInput, v: cells[box.r0]?.[c] ?? null }]);
      for (const r of formulaRows) write(r, c, calc[r]?.[box.c0] ?? null);
    }
  }
  return { cells: recalcSheet(out, s), sheet: s, filled };
}

// ───────────────────────── Scenarios (What-If Analysis › Scenario Manager)

/** Adds (or replaces, same name) a scenario: the values of the changing cells to put in. */
export function saveScenario(sheet, { name, box, values, comment = '' }) {
  const s = cloneSheet(sheet) ?? emptySheet();
  const clean = String(name ?? '').trim();
  if (!clean || !box) return null;
  const list = (s.scenarios ?? []).filter((x) => x.name.toLowerCase() !== clean.toLowerCase());
  list.push({ name: clean, box: { ...box }, values: values.map((row) => [...row]), ...(comment ? { comment } : {}) });
  s.scenarios = list;
  return s;
}
export function deleteScenario(sheet, name) {
  const s = cloneSheet(sheet) ?? emptySheet();
  const list = (s.scenarios ?? []).filter((x) => x.name !== name);
  if (list.length) s.scenarios = list; else delete s.scenarios;
  return s;
}
const scenarioInputs = (sc) => { const out = []; for (let r = sc.box.r0; r <= sc.box.r1; r++) for (let c = sc.box.c0; c <= sc.box.c1; c++) out.push({ r, c, v: sc.values[r - sc.box.r0]?.[c - sc.box.c0] ?? null }); return out; };

/** Shows a scenario: its values go into its changing cells (formulas there are replaced) and all is calculated. */
export function showScenario(cells, sheet, name) {
  const sc = (sheet?.scenarios ?? []).find((x) => x.name === name);
  if (!sc) return null;
  const s = cloneSheet(sheet);
  const inputs = scenarioInputs(sc);
  for (const { r, c } of inputs) delete s.formulas[cellKey(r, c)];
  return { cells: withInputs(cells, sheet, inputs), sheet: s };
}

/**
 * The scenario summary: rows of [label, current, …each scenario] for the changing cells and then the result cells
 * ([{ r, c }]), as a scenario summary sheet lists them. Row 0 is the header.
 */
export function scenarioSummary(cells, sheet, results = [], labels = { cell: 'Cell', current: 'Current values', changing: 'Changing cells', result: 'Result cells' }) {
  const list = sheet?.scenarios ?? [];
  const changing = [];
  for (const sc of list) for (const { r, c } of scenarioInputs(sc)) if (!changing.some((x) => x.r === r && x.c === c)) changing.push({ r, c });
  const runs = list.map((sc) => withInputs(cells, sheet, scenarioInputs(sc)));
  const row = (at) => [rangeAddress({ r0: at.r, c0: at.c, r1: at.r, c1: at.c }), cells[at.r]?.[at.c] ?? null, ...runs.map((calc) => calc[at.r]?.[at.c] ?? null)];
  return [
    [labels.cell, labels.current, ...list.map((sc) => sc.name)],
    [labels.changing, ...Array(list.length + 1).fill(null)],
    ...changing.map(row),
    ...(results.length ? [[labels.result, ...Array(list.length + 1).fill(null)], ...results.map(row)] : []),
  ];
}

// ───────────────────────── Consolidate (Data › Consolidate)

export const CONSOLIDATE_FUNCTIONS = ['sum', 'count', 'average', 'max', 'min', 'product', 'stdev', 'stdevp', 'var', 'varp'];
function aggregate(fn, xs) {
  if (fn === 'count') return xs.length;
  if (!xs.length) return null;
  const sum = xs.reduce((a, b) => a + b, 0);
  const mean = sum / xs.length;
  const ss = xs.reduce((a, b) => a + (b - mean) ** 2, 0);
  switch (fn) {
    case 'average': return mean;
    case 'max': return Math.max(...xs);
    case 'min': return Math.min(...xs);
    case 'product': return xs.reduce((a, b) => a * b, 1);
    case 'stdev': return xs.length > 1 ? Math.sqrt(ss / (xs.length - 1)) : null;
    case 'stdevp': return Math.sqrt(ss / xs.length);
    case 'var': return xs.length > 1 ? ss / (xs.length - 1) : null;
    case 'varp': return ss / xs.length;
    default: return sum;
  }
}

/**
 * Consolidates several blocks of values (each rows of values): by position, or by the labels in their top row
 * and / or left column (rows and columns with the same label are put together, in the order first seen).
 */
export function consolidate(blocks, fn = 'sum', { topRow = false, leftCol = false } = {}) {
  const groups = new Map();
  const rowKeys = [];
  const colKeys = [];
  const remember = (list, k) => { if (!list.includes(k)) list.push(k); };
  for (const b of blocks) {
    const heads = topRow ? b[0] ?? [] : null;
    for (let i = topRow ? 1 : 0; i < b.length; i++) {
      const row = b[i] ?? [];
      const rk = leftCol ? cellText(row[0] ?? '') : String(i - (topRow ? 1 : 0));
      if (leftCol && rk === '') continue;
      remember(rowKeys, rk);
      for (let j = leftCol ? 1 : 0; j < row.length; j++) {
        const ck = topRow ? cellText(heads[j] ?? '') : String(j - (leftCol ? 1 : 0));
        if (topRow && ck === '') continue;
        remember(colKeys, ck);
        const v = row[j];
        const key = `${rk}\u0000${ck}`;
        if (!groups.has(key)) groups.set(key, []);
        if (typeof v === 'number') groups.get(key).push(v);
        else if (fn === 'count' && !empty(v)) groups.get(key).push(0);
      }
    }
  }
  const body = rowKeys.map((rk) => [...(leftCol ? [rk] : []), ...colKeys.map((ck) => aggregate(fn, groups.get(`${rk}\u0000${ck}`) ?? []))]);
  return topRow ? [[...(leftCol ? [''] : []), ...colKeys], ...body] : body;
}

// ───────────────────────── Advanced filter (Data › Advanced)

/**
 * The rows of a list (box with its header row) that meet a criteria range (header row of column names, then
 * rows OR-ed, cells in a row AND-ed; COUNTIF-style tests). `unique`: only the first of identical rows.
 * Returns the sheet rows that pass (header excluded).
 */
export function advancedFilter(cells, list, criteria, { unique = false } = {}) {
  const heads = [];
  for (let c = list.c0; c <= list.c1; c++) heads.push(cellText(cells[list.r0]?.[c] ?? '').trim().toLowerCase());
  const tests = [];
  for (let r = criteria.r0 + 1; r <= criteria.r1; r++) {
    const and = [];
    for (let c = criteria.c0; c <= criteria.c1; c++) {
      const v = cells[r]?.[c];
      if (empty(v)) continue;
      const at = heads.indexOf(cellText(cells[criteria.r0]?.[c] ?? '').trim().toLowerCase());
      if (at < 0) { and.push(() => false); continue; }
      const pass = criterionTest(v);
      and.push((row) => pass(cells[row]?.[list.c0 + at] ?? null));
    }
    if (and.length) tests.push(and);
  }
  const seen = new Set();
  const out = [];
  for (let r = list.r0 + 1; r <= list.r1; r++) {
    if (tests.length && !tests.some((and) => and.every((tst) => tst(r)))) continue;
    if (unique) {
      const key = JSON.stringify(Array.from({ length: list.c1 - list.c0 + 1 }, (_, j) => cellText(cells[r]?.[list.c0 + j] ?? '').toLowerCase()));
      if (seen.has(key)) continue;
      seen.add(key);
    }
    out.push(r);
  }
  return out;
}

/** The advanced filter's "Copy to another location": the header and the rows that pass, written at `to`. */
export function copyFiltered(cells, sheet, list, rows, to) {
  const out = copy(cells);
  const s = cloneSheet(sheet) ?? emptySheet();
  const src = [list.r0, ...rows];
  src.forEach((r, i) => {
    for (let c = list.c0; c <= list.c1; c++) {
      const tr = to.r + i;
      const tc = to.c + (c - list.c0);
      put(out, tr, tc, cells[r]?.[c] ?? null);
      delete s.formulas[cellKey(tr, tc)];
    }
  });
  return { cells: recalcSheet(out, s), sheet: s, box: { r0: to.r, c0: to.c, r1: to.r + src.length - 1, c1: to.c + list.c1 - list.c0 } };
}

// ───────────────────────── Sparklines (Insert › Sparklines)

export const SPARK_TYPES = ['line', 'column', 'winloss'];

/** Puts a sparkline of `src` (a range text) in each cell of a box (one row / column of the source per cell). */
export function addSparklines(sheet, box, src, type = 'line', color = null) {
  const range = parseRange(src);
  if (!range || !SPARK_TYPES.includes(type)) return null;
  const s = cloneSheet(sheet) ?? emptySheet();
  const sparks = { ...(s.sparks ?? {}) };
  const cellsIn = [];
  for (let r = box.r0; r <= box.r1; r++) for (let c = box.c0; c <= box.c1; c++) cellsIn.push({ r, c });
  const byRow = range.r1 - range.r0 + 1 === cellsIn.length && cellsIn.length > 1;
  const byCol = !byRow && range.c1 - range.c0 + 1 === cellsIn.length && cellsIn.length > 1;
  cellsIn.forEach(({ r, c }, i) => {
    const part = byRow ? { ...range, r0: range.r0 + i, r1: range.r0 + i } : byCol ? { ...range, c0: range.c0 + i, c1: range.c0 + i } : range;
    sparks[cellKey(r, c)] = { src: rangeAddress(part), type, ...(color ? { color } : {}) };
  });
  s.sparks = sparks;
  return s;
}
export function clearSparklines(sheet, box) {
  const s = cloneSheet(sheet) ?? emptySheet();
  if (!s.sparks) return s;
  for (const key of Object.keys(s.sparks)) { const [r, c] = splitKey(key); if (r >= box.r0 && r <= box.r1 && c >= box.c0 && c <= box.c1) delete s.sparks[key]; }
  if (!Object.keys(s.sparks).length) delete s.sparks;
  return s;
}

/** The SVG of a sparkline over the numbers of its source (gaps for anything else), w × h pixels. */
export function sparkSvg(values, type = 'line', w = 80, h = 18, color = '#4472c4') {
  const xs = values.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null));
  const nums = xs.filter((v) => v != null);
  if (!nums.length) return '';
  const pad = 2;
  const min = Math.min(...nums, type === 'column' ? 0 : Infinity);
  const max = Math.max(...nums, type === 'column' ? 0 : -Infinity);
  const span = max - min || 1;
  const step = (w - pad * 2) / Math.max(1, xs.length - (type === 'line' ? 1 : 0));
  const y = (v) => pad + (h - pad * 2) * (1 - (v - min) / span);
  let body = '';
  if (type === 'line') {
    const parts = [];
    let run = [];
    xs.forEach((v, i) => { if (v == null) { if (run.length) parts.push(run); run = []; } else run.push(`${(pad + i * step).toFixed(1)},${y(v).toFixed(1)}`); });
    if (run.length) parts.push(run);
    body = parts.map((p) => (p.length > 1 ? `<polyline points="${p.join(' ')}" fill="none" stroke="${color}" stroke-width="1.4" stroke-linejoin="round"/>` : `<circle cx="${p[0].split(',')[0]}" cy="${p[0].split(',')[1]}" r="1.4" fill="${color}"/>`)).join('');
    const hi = xs.indexOf(Math.max(...nums));
    const lo = xs.indexOf(Math.min(...nums));
    body += `<circle cx="${(pad + hi * step).toFixed(1)}" cy="${y(xs[hi]).toFixed(1)}" r="1.8" fill="${color}"/><circle cx="${(pad + lo * step).toFixed(1)}" cy="${y(xs[lo]).toFixed(1)}" r="1.8" fill="#d23b3b"/>`;
  } else {
    const bw = Math.max(1, step * 0.7);
    xs.forEach((v, i) => {
      if (v == null || (type === 'winloss' && v === 0)) return;
      const x = pad + i * step + (step - bw) / 2;
      if (type === 'winloss') { const mid = h / 2; body += `<rect x="${x.toFixed(1)}" y="${v > 0 ? pad : mid}" width="${bw.toFixed(1)}" height="${(mid - pad).toFixed(1)}" fill="${v > 0 ? color : '#d23b3b'}"/>`; return; }
      const top = y(Math.max(v, 0));
      const bottom = y(Math.min(v, 0));
      body += `<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0.8, bottom - top).toFixed(1)}" fill="${v < 0 ? '#d23b3b' : color}"/>`;
    });
  }
  return `<svg class="sx-spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="none" data-spark="${type}">${body}</svg>`;
}

// ───────────────────────── Pictures and shapes (Insert › Pictures / Shapes / Text box)

export const OBJECT_KINDS = ['image', 'rect', 'roundRect', 'ellipse', 'arrow', 'line', 'text', 'equation', 'chart', 'button', 'checkbox', 'option', 'combo', 'list', 'spin', 'scroll', 'group', 'label'];
/** What equations, charts and form controls keep besides the common fields (domain/data/sheet-insert.js). */
const EXTRA_PROPS = ['link', 'range', 'min', 'max', 'step', 'page', 'value', 'macro', 'chart', 'title', 'checked'];
let objectSeq = 0;
/** Adds a picture or shape anchored to cell (r, c); returns { sheet, id }. */
export function addObject(sheet, { kind, r, c, dx = 4, dy = 4, w = 160, h = 90, src = null, text = null, fill = null, stroke = null, alt = null, ...more }) {
  if (!OBJECT_KINDS.includes(kind)) return null;
  const s = cloneSheet(sheet) ?? emptySheet();
  const id = `o${Date.now().toString(36)}${(objectSeq++).toString(36)}`;
  const o = { id, kind, r, c, dx, dy, w, h, ...(src ? { src } : {}), ...(text ? { text } : {}), ...(fill ? { fill } : {}), ...(stroke ? { stroke } : {}), ...(alt ? { alt } : {}), ...Object.fromEntries(EXTRA_PROPS.filter((k) => more[k] != null && more[k] !== '').map((k) => [k, more[k]])) };
  s.objects = [...(s.objects ?? []), o];
  return { sheet: s, id };
}
/** Changes one object (move: r, c, dx, dy; size: w, h; text, fill, stroke). */
export function updateObject(sheet, id, patch) {
  const s = cloneSheet(sheet) ?? emptySheet();
  const list = s.objects ?? [];
  const i = list.findIndex((o) => o.id === id);
  if (i < 0) return null;
  const next = { ...list[i], ...patch };
  next.w = Math.max(8, Number(next.w) || 8);
  next.h = Math.max(8, Number(next.h) || 8);
  s.objects = list.map((o, k) => (k === i ? next : o));
  return s;
}
export function removeObject(sheet, id) {
  const s = cloneSheet(sheet) ?? emptySheet();
  const list = (s.objects ?? []).filter((o) => o.id !== id);
  if (list.length) s.objects = list; else delete s.objects;
  return s;
}
/** Brings an object to the front (last drawn) or sends it to the back. */
export function orderObject(sheet, id, front = true) {
  const s = cloneSheet(sheet) ?? emptySheet();
  const list = s.objects ?? [];
  const o = list.find((x) => x.id === id);
  if (!o) return null;
  const rest = list.filter((x) => x.id !== id);
  s.objects = front ? [...rest, o] : [o, ...rest];
  return s;
}
/** The SVG of a shape w × h (pictures are drawn as <img>). */
export function shapeSvg(o) {
  const fill = o.fill ?? (o.kind === 'line' || o.kind === 'arrow' ? 'none' : '#dae3f3');
  const stroke = o.stroke ?? '#2f5597';
  const { w, h } = o;
  const body = {
    rect: `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
    roundRect: `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="${Math.min(w, h) / 6}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
    ellipse: `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2 - 1}" ry="${h / 2 - 1}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
    line: `<line x1="1" y1="${h - 1}" x2="${w - 1}" y2="1" stroke="${stroke}" stroke-width="2"/>`,
    arrow: `<defs><marker id="ah-${o.id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="${stroke}"/></marker></defs><line x1="2" y1="${h / 2}" x2="${w - 3}" y2="${h / 2}" stroke="${stroke}" stroke-width="2" marker-end="url(#ah-${o.id})"/>`,
    text: `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" fill="${o.fill ?? '#ffffff'}" stroke="${o.stroke ?? '#a6a6a6'}" stroke-width="1"/>`,
  }[o.kind] ?? '';
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="none">${body}</svg>`;
}
