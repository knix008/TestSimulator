// More spreadsheet tools for the data editor (src/sheet.js): cell borders, conditional formatting (data bars, colour scales,
// highlight rules), table styles, remove duplicates, text tools (trim, case), text to columns and transposed paste.
// Pure functions over the sheet model of ./sheet.js — rows of cells (row 0 = column names) and the sheet extras
// { formulas, formats, widths }. New format keys (kept in .mychart and, for borders, in .xlsx):
//   bd: 'tblr'                          the drawn sides of a cell (top, bottom, left, right)
//   cf: { k, g, color? }                a conditional format; cells with the same g form one rule's range
import { cellText, parseNumber } from './table.js';
import { evaluate, shiftFormula } from './formula.js';
import { cellKey, cloneSheet, emptySheet, parseInput, recalcSheet } from './sheet.js';

const SIDES = 'tblr';
const sortSides = (text) => [...new Set(String(text ?? ''))].filter((s) => SIDES.includes(s)).sort((a, b) => SIDES.indexOf(a) - SIDES.indexOf(b)).join('');
const empty = (v) => v == null || v === '';

/** Border kinds of the toolbar's border menu. */
export const BORDER_KINDS = ['all', 'outline', 'top', 'bottom', 'left', 'right', 'thickBottom', 'none'];

/**
 * Draws (or removes) borders on a box. 'all': every side of every cell; 'outline': the box's edge; 'top' …
 * 'right': one edge of the box; 'thickBottom': a 2px bottom edge; 'none': no borders in the box.
 */
export function borderBox(sheet, box, kind) {
  const s = cloneSheet(sheet) ?? emptySheet();
  for (let r = box.r0; r <= box.r1; r++) {
    for (let c = box.c0; c <= box.c1; c++) {
      const key = cellKey(r, c);
      const f = { ...(s.formats[key] ?? {}) };
      let sides = f.bd ?? '';
      if (kind === 'none') { sides = ''; delete f.bw; }
      else if (kind === 'all') sides = SIDES;
      else {
        const edge = { t: r === box.r0, b: r === box.r1, l: c === box.c0, r: c === box.c1 };
        const add = kind === 'outline' ? Object.keys(edge).filter((k) => edge[k]).join('') : kind === 'thickBottom' ? (edge.b ? 'b' : '') : { top: 't', bottom: 'b', left: 'l', right: 'r' }[kind] ?? '';
        const keep = kind === 'outline' || kind === 'thickBottom' ? add : edge[{ top: 't', bottom: 'b', left: 'l', right: 'r' }[kind]] ? add : '';
        sides += keep;
        if (kind === 'thickBottom' && edge.b) f.bw = 2;
      }
      sides = sortSides(sides);
      if (sides) f.bd = sides; else { delete f.bd; delete f.bw; }
      if (Object.keys(f).length) s.formats[key] = f; else delete s.formats[key];
    }
  }
  return s;
}

/** The box-shadow that draws a cell's borders (inside the cell, over its grid lines). */
export function borderShadow(f, color = '#1f2328') {
  if (!f?.bd) return '';
  const w = f.bw === 2 ? 2 : 1;
  if (f.bc) color = f.bc;
  const parts = [];
  if (f.bd.includes('t')) parts.push(`inset 0 ${f.bd.includes('b') ? 1 : w}px 0 ${color}`);
  if (f.bd.includes('b')) parts.push(`inset 0 -${w}px 0 ${color}`);
  if (f.bd.includes('l')) parts.push(`inset 1px 0 0 ${color}`);
  if (f.bd.includes('r')) parts.push(`inset -1px 0 0 ${color}`);
  return parts.join(',');
}

// ───────────────────────── conditional formatting

/** Rule kinds: data bars, two colour scales, and highlight rules. */
export const COND_KINDS = ['bar', 'scale', 'scale2', 'above', 'below', 'top', 'bottom', 'dup', 'unique', 'neg', 'arrows', 'traffic', 'signs', 'rule'];
/** Operators of a value rule ({ k: 'rule', op, a, b, style }) and its looks. 'formula': a = a formula for the rule's first cell. */
export const RULE_OPS = ['gt', 'lt', 'ge', 'le', 'between', 'notBetween', 'eq', 'ne', 'contains', 'notContains', 'begins', 'ends', 'blank', 'notBlank', 'formula'];
export const RULE_STYLES = ['bad', 'good', 'warn', 'redText', 'blue'];
export const BAR_COLORS = ['#5b9bd5', '#63be7b', '#f8696b', '#ffb628', '#9b6fd8'];

let ruleSeq = 0;
/** A new rule id (the cells of one rule share it). */
export const newRuleId = () => `${Date.now().toString(36)}${(ruleSeq++).toString(36)}`;

/** Puts one conditional format on every cell of a box (a new rule, replacing the cells' old ones). */
export function condBox(sheet, box, kind, { color = null, id = newRuleId(), extra = null } = {}) {
  const s = cloneSheet(sheet) ?? emptySheet();
  for (let r = Math.max(1, box.r0); r <= box.r1; r++) {
    for (let c = box.c0; c <= box.c1; c++) {
      const key = cellKey(r, c);
      const rule = { k: kind, g: id, ...(extra ?? {}) };
      if (kind === 'rule' && extra?.op === 'formula') rule.o = { r: Math.max(1, box.r0), c: box.c0 };
      if (color) rule.color = color;
      s.formats[key] = { ...(s.formats[key] ?? {}), cf: rule };
    }
  }
  return s;
}

/** Removes conditional formats: from a box, or (box null) from the whole sheet. */
export function clearCond(sheet, box = null) {
  const s = cloneSheet(sheet) ?? emptySheet();
  for (const [key, f] of Object.entries(s.formats)) {
    if (!f.cf) continue;
    const [r, c] = key.split(',').map(Number);
    if (box && !(r >= box.r0 && r <= box.r1 && c >= box.c0 && c <= box.c1)) continue;
    const next = { ...f };
    delete next.cf;
    if (Object.keys(next).length) s.formats[key] = next; else delete s.formats[key];
  }
  return s;
}

export const hasCond = (sheet) => Object.values(sheet?.formats ?? {}).some((f) => f?.cf);

/**
 * What each rule needs to colour its cells: { [g]: { min, max, avg, top, bottom, counts } } over the numbers
 * (and, for duplicates, the texts) of the rule's cells. `top` / `bottom` are the 10th largest / smallest values.
 */
export function condStats(cells, sheet) {
  const groups = {};
  for (const [key, f] of Object.entries(sheet?.formats ?? {})) {
    if (!f?.cf?.g) continue;
    const [r, c] = key.split(',').map(Number);
    const v = cells[r]?.[c];
    const g = (groups[f.cf.g] ??= { nums: [], counts: new Map(), hits: new Set() });
    if (f.cf.k === 'rule' && f.cf.op === 'formula' && f.cf.a) {
      const o = f.cf.o ?? { r, c };
      const rows = cells.length;
      const cols = Math.max(0, ...cells.map((row) => row?.length ?? 0));
      const out = evaluate(shiftFormula(String(f.cf.a).startsWith('=') ? f.cf.a : `=${f.cf.a}`, r - o.r, c - o.c), { get: (rr, cc) => cells[rr]?.[cc] ?? null, bounds: () => ({ rows, cols }), at: { r, c } });
      if (out === true || (typeof out === 'number' && out !== 0)) g.hits.add(key);
    }
    if (typeof v === 'number') g.nums.push(v);
    if (!empty(v)) { const k = cellText(v).toLowerCase(); g.counts.set(k, (g.counts.get(k) ?? 0) + 1); }
  }
  const out = {};
  for (const [id, g] of Object.entries(groups)) {
    const sorted = [...g.nums].sort((a, b) => a - b);
    const n = sorted.length;
    out[id] = {
      min: n ? sorted[0] : 0, max: n ? sorted[n - 1] : 0, avg: n ? sorted.reduce((a, b) => a + b, 0) / n : 0,
      top: n ? sorted[Math.max(0, n - 10)] : Infinity, bottom: n ? sorted[Math.min(n - 1, 9)] : -Infinity, counts: g.counts, hits: g.hits,
    };
  }
  return out;
}

const mix = (a, b, t) => {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
};
const HIGHLIGHT = { bad: { fill: '#ffc7ce', color: '#9c0006' }, good: { fill: '#c6efce', color: '#006100' }, warn: { fill: '#ffeb9c', color: '#9c5700' } };

/**
 * The look a conditional format gives one cell value: { fill?, color?, bar? (0…1 of the cell's width, with
 * barColor) }, or null when the rule does not apply to it.
 */
export function condStyle(rule, v, stats, at = null) {
  if (!rule || !stats) return null;
  const num = typeof v === 'number';
  const span = stats.max - stats.min;
  const t = num ? (span ? (v - stats.min) / span : 1) : 0;
  switch (rule.k) {
    case 'bar': return num ? { bar: Math.max(0.03, stats.min < 0 ? t : stats.max ? Math.max(0, v) / stats.max : 0), barColor: rule.color ?? BAR_COLORS[0] } : null;
    case 'scale': return num ? { fill: t < 0.5 ? mix('#f8696b', '#ffeb84', t * 2) : mix('#ffeb84', '#63be7b', (t - 0.5) * 2), color: '#1f2328' } : null;
    case 'scale2': return num ? { fill: mix('#ffffff', '#5a8ac6', t), color: t > 0.65 ? '#ffffff' : '#1f2328' } : null;
    case 'above': return num && v > stats.avg ? HIGHLIGHT.bad : null;
    case 'below': return num && v < stats.avg ? HIGHLIGHT.warn : null;
    case 'top': return num && v >= stats.top ? HIGHLIGHT.good : null;
    case 'bottom': return num && v <= stats.bottom ? HIGHLIGHT.bad : null;
    case 'neg': return num && v < 0 ? { color: '#c00000' } : null;
    case 'dup': return !empty(v) && (stats.counts.get(cellText(v).toLowerCase()) ?? 0) > 1 ? HIGHLIGHT.bad : null;
    case 'unique': return !empty(v) && (stats.counts.get(cellText(v).toLowerCase()) ?? 0) === 1 ? HIGHLIGHT.good : null;
    case 'arrows': case 'traffic': case 'signs': {
      if (!num) return null;
      const level = t >= 2 / 3 ? 2 : t >= 1 / 3 ? 1 : 0;
      return { icon: ICON_SETS[rule.k][level], iconColor: ICON_COLORS[level] };
    }
    case 'rule': return rulePasses(rule, v, stats, at) ? RULE_LOOKS[rule.style] ?? HIGHLIGHT.bad : null;
    default: return null;
  }
}

export const ICON_SETS = { arrows: ['▼', '►', '▲'], traffic: ['●', '●', '●'], signs: ['✖', '!', '✔'] };
const ICON_COLORS = ['#d23b3b', '#e0a100', '#2e9e4f'];
const RULE_LOOKS = { ...HIGHLIGHT, redText: { color: '#c00000' }, blue: { fill: '#ddebf7', color: '#1f4e78' } };

/** Whether a value rule holds for one cell's value. */
export function rulePasses(rule, v, stats = null, at = null) {
  if (rule.op === 'formula') return Boolean(at && stats?.hits?.has(`${at.r},${at.c}`));
  if (rule.op === 'blank') return empty(v);
  if (rule.op === 'notBlank') return !empty(v);
  if (empty(v)) return false;
  const textOf = (x) => cellText(x).toLowerCase();
  const n = typeof v === 'number' ? v : parseNumber(v);
  const a = parseNumber(rule.a);
  const b = parseNumber(rule.b);
  const numeric = n != null && a != null;
  const cmp = numeric ? n - a : textOf(v).localeCompare(String(rule.a ?? '').toLowerCase());
  switch (rule.op) {
    case 'gt': return cmp > 0;
    case 'lt': return cmp < 0;
    case 'ge': return cmp >= 0;
    case 'le': return cmp <= 0;
    case 'eq': return cmp === 0;
    case 'ne': return cmp !== 0;
    case 'between': return n != null && a != null && b != null && n >= Math.min(a, b) && n <= Math.max(a, b);
    case 'notBetween': return n != null && a != null && b != null && (n < Math.min(a, b) || n > Math.max(a, b));
    case 'contains': return textOf(v).includes(String(rule.a ?? '').toLowerCase());
    case 'notContains': return !textOf(v).includes(String(rule.a ?? '').toLowerCase());
    case 'begins': return textOf(v).startsWith(String(rule.a ?? '').toLowerCase());
    case 'ends': return textOf(v).endsWith(String(rule.a ?? '').toLowerCase());
    default: return false;
  }
}

// ───────────────────────── table styles

export const TABLE_STYLES = { blue: ['#4472c4', '#d9e1f2'], green: ['#548235', '#e2efda'], orange: ['#c65911', '#fce4d6'], gray: ['#595959', '#ededed'] };

/** "Format as table": a coloured header row (bold, white text), banded rows and thin borders over the box. */
export function tableStyleBox(sheet, box, style = 'blue') {
  const [dark, light] = TABLE_STYLES[style] ?? TABLE_STYLES.blue;
  const s = cloneSheet(sheet) ?? emptySheet();
  for (let r = box.r0; r <= box.r1; r++) {
    for (let c = box.c0; c <= box.c1; c++) {
      const key = cellKey(r, c);
      const f = { ...(s.formats[key] ?? {}) };
      delete f.fill; delete f.color; delete f.b;
      if (r === box.r0) { f.fill = dark; f.color = '#ffffff'; f.b = true; }
      else if ((r - box.r0) % 2 === 0) f.fill = light;
      f.bd = 'tblr';
      s.formats[key] = f;
    }
  }
  return s;
}

// ───────────────────────── data tools

/**
 * Removes rows of a box whose values repeat an earlier row of it (compared on columns `cols`, all of the box by
 * default; text without regard to case). The rows that stay move up; the box's last rows empty. A box that
 * starts at row 0 keeps the header row. Formulas inside the box become their values. Returns { cells, sheet, removed }.
 */
export function removeDuplicates(cells, sheet, box, cols = null) {
  const out = cells.map((row) => [...row]);
  const s = cloneSheet(sheet) ?? emptySheet();
  const r0 = Math.max(1, box.r0);
  const by = cols ?? Array.from({ length: box.c1 - box.c0 + 1 }, (_, i) => box.c0 + i);
  const seen = new Set();
  const keep = [];
  let rows = 0;
  for (let r = r0; r <= box.r1 && r < out.length; r++) {
    const row = out[r] ?? [];
    const values = by.map((c) => row[c]);
    const slice = Array.from({ length: box.c1 - box.c0 + 1 }, (_, i) => row[box.c0 + i] ?? null);
    // Rows empty in the compared columns are not compared (and stay, unless wholly empty).
    if (values.every(empty)) { if (!slice.every(empty)) keep.push(slice); continue; }
    rows++;
    const key = JSON.stringify(values.map((v) => (typeof v === 'string' ? v.trim().toLowerCase() : v ?? null)));
    if (seen.has(key)) continue;
    seen.add(key);
    keep.push(slice);
  }
  for (let r = r0; r <= box.r1 && r < out.length; r++) {
    const values = keep[r - r0];
    for (let c = box.c0; c <= box.c1; c++) { delete s.formulas[cellKey(r, c)]; while (out[r].length <= c) out[r].push(null); out[r][c] = values ? values[c - box.c0] : null; }
  }
  return { cells: recalcSheet(out, s), sheet: s, removed: rows - keep.length };
}

const TEXT_TOOLS = {
  trim: (v) => v.replace(/\s+/g, ' ').trim(),
  upper: (v) => v.toUpperCase(),
  lower: (v) => v.toLowerCase(),
  proper: (v) => v.toLowerCase().replace(/(^|[^\p{L}\p{N}'])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()),
};
export const TEXT_TOOL_IDS = Object.keys(TEXT_TOOLS);

/**
 * Trims spaces or changes the case of the text cells of a box (numbers and formulas stay). After trimming, text
 * that reads as a number becomes one ("  12 " → 12). Returns { cells, sheet, changed }.
 */
export function transformText(cells, sheet, box, tool) {
  const fn = TEXT_TOOLS[tool];
  const out = cells.map((row) => [...row]);
  const s = cloneSheet(sheet) ?? emptySheet();
  let changed = 0;
  if (!fn) return { cells: out, sheet: s, changed };
  for (let r = box.r0; r <= box.r1 && r < out.length; r++) {
    for (let c = box.c0; c <= box.c1; c++) {
      const v = out[r]?.[c];
      if (typeof v !== 'string' || s.formulas[cellKey(r, c)]) continue;
      const next = fn(v);
      const value = r === 0 ? (next === '' ? null : next) : parseInput(next);
      if (value !== v) { out[r][c] = value; changed++; }
    }
  }
  return { cells: recalcSheet(out, s), sheet: s, changed };
}

/** Delimiters of "text to columns". */
export const SPLIT_DELIMITERS = { comma: ',', tab: '\t', semicolon: ';', space: ' ', pipe: '|', slash: '/', dash: '-' };

/**
 * Text to columns: each text cell of column `c` (rows r0…r1) is split at `delimiter` into the cells to its right
 * (overwriting them). Header cells split as names. Returns { cells, sheet, cols } (cols: the most parts).
 */
export function textToColumns(cells, sheet, box, delimiter, { merge = true } = {}) {
  const out = cells.map((row) => [...row]);
  const s = cloneSheet(sheet) ?? emptySheet();
  const c = box.c0;
  let cols = 1;
  if (!delimiter) return { cells: out, sheet: s, cols };
  for (let r = box.r0; r <= box.r1 && r < out.length; r++) {
    const v = out[r]?.[c];
    if (typeof v !== 'string' || s.formulas[cellKey(r, c)]) continue;
    let parts = v.split(delimiter);
    if (merge && delimiter === ' ') parts = parts.filter((p) => p !== '');
    parts = parts.map((p) => p.trim());
    if (parts.length < 2) continue;
    cols = Math.max(cols, parts.length);
    parts.forEach((p, i) => {
      while (out[r].length <= c + i) out[r].push(null);
      delete s.formulas[cellKey(r, c + i)];
      out[r][c + i] = r === 0 ? (p === '' ? null : p) : parseInput(p);
    });
  }
  return { cells: recalcSheet(out, s), sheet: s, cols };
}

/** A clipboard block (./sheet.js copyBlock / textBlock) turned on its side: rows become columns. */
export function transposeBlock(block) {
  const values = Array.from({ length: block.cols }, (_, c) => Array.from({ length: block.rows }, (_, r) => block.values[r]?.[c] ?? null));
  const swap = (map) => Object.fromEntries(Object.entries(map ?? {}).map(([k, v]) => { const [r, c] = k.split(',').map(Number); return [cellKey(c, r), v]; }));
  // Formulas would point elsewhere after turning: they are pasted as their values.
  return { rows: block.cols, cols: block.rows, values, formulas: {}, formats: swap(block.formats), origin: null };
}
