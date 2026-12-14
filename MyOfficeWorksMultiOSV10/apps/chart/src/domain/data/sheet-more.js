// Still more spreadsheet tools for the data editor (src/sheet.js), as pure functions over the sheet model of ./sheet.js:
// Paste special (what to paste, an operation with the cells underneath, skip blanks, transpose), row / column
// outlines (group, ungroup, hide and show detail), Flash Fill, Go To Special, F4 (cycling $ in a reference) and
// text orientation. No DOM.
//   outline: { rows: [[a, b], …], cols: [[a, b], …] }   grouped sheet rows / columns (inclusive), any nesting
//   formats[key].rot: 45 | 90 | -45 | -90 | 'v'          text orientation (angle up, rotate up / down, stacked)
import { cellText } from './table.js';
import { isFormula, tokenize } from './formula.js';
import { cellKey, cloneSheet, emptySheet, parseInput, pasteBlock, recalcSheet } from './sheet.js';
import { transposeBlock } from './sheet-tools.js';

const empty = (v) => v == null || v === '';

// ───────────────────────── Paste special

export const PASTE_WHAT = ['all', 'formulas', 'values', 'formats', 'allExceptBorders'];
export const PASTE_OPS = ['none', 'add', 'subtract', 'multiply', 'divide'];
const OP_SIGN = { add: '+', subtract: '-', multiply: '*', divide: '/' };
const BORDER_KEYS = ['bd', 'bw', 'bc'];

/**
 * Pastes a copied block (copyBlock / textBlock) at `target` as Paste Special does: `what` to paste,
 * `op` to combine the pasted numbers with the numbers already there (formulas there become "=(old)+n"),
 * `skipBlanks` to leave cells under blank copied cells alone, `transpose` to turn rows into columns.
 * Returns { cells, sheet, box }.
 */
export function pasteSpecial(cells, sheet, block, target, { what = 'all', op = 'none', skipBlanks = false, transpose = false } = {}) {
  const src = transpose ? transposeBlock(block) : block;
  const before = cloneSheet(sheet) ?? emptySheet();
  const mode = what === 'allExceptBorders' ? 'all' : what;
  const combine = op !== 'none' && OP_SIGN[op];
  // With an operation only the formats come from pasteBlock; the values are worked out below.
  const base = pasteBlock(cells, sheet, src, target, combine ? 'formats' : mode);
  const keepFormats = combine && (what === 'values' || what === 'formulas');
  const out = base.cells.map((row) => [...row]);
  const s = base.sheet;
  const { box } = base;
  for (let r = box.r0; r <= box.r1; r++) {
    for (let c = box.c0; c <= box.c1; c++) {
      const sr = (r - box.r0) % src.rows;
      const sc = (c - box.c0) % src.cols;
      const raw = src.values[sr]?.[sc] ?? null;
      const v = typeof raw === 'string' ? parseInput(raw) : raw;
      const key = cellKey(r, c);
      const old = cells[r]?.[c] ?? null;
      const oldFormula = sheet?.formulas?.[key];
      const restore = () => {
        out[r] ??= [];
        out[r][c] = old;
        if (oldFormula) s.formulas[key] = oldFormula; else delete s.formulas[key];
        if (before.formats[key]) s.formats[key] = { ...before.formats[key] }; else delete s.formats[key];
      };
      if (skipBlanks && empty(v) && !src.formulas?.[cellKey(sr, sc)]) { restore(); continue; }
      if (keepFormats) { if (before.formats[key]) s.formats[key] = { ...before.formats[key] }; else delete s.formats[key]; }
      if (what === 'allExceptBorders') {
        const keep = before.formats[key] ?? {};
        const f = { ...(s.formats[key] ?? {}) };
        for (const k of BORDER_KEYS) { if (keep[k] != null) f[k] = keep[k]; else delete f[k]; }
        if (Object.keys(f).length) s.formats[key] = f; else delete s.formats[key];
      }
      if (!combine || r === 0 || what === 'formats') continue;
      const n = typeof v === 'number' ? v : empty(v) ? 0 : null;
      out[r] ??= [];
      if (n == null) { out[r][c] = v; delete s.formulas[key]; continue; } // text pastes as text
      if (oldFormula) { s.formulas[key] = `=(${oldFormula.slice(1)})${OP_SIGN[op]}${n}`; out[r][c] = null; continue; }
      if (typeof old === 'string' && !empty(old)) { out[r][c] = old; continue; } // text underneath stays
      const x = typeof old === 'number' ? old : 0;
      if (op === 'divide' && n === 0) { s.formulas[key] = `=${x}/0`; out[r][c] = null; continue; }
      delete s.formulas[key];
      out[r][c] = op === 'add' ? x + n : op === 'subtract' ? x - n : op === 'multiply' ? x * n : x / n;
    }
  }
  return { cells: recalcSheet(out, s), sheet: s, box };
}

// ───────────────────────── Outline (Data › Group)

const AXES = { row: 'rows', col: 'cols' };
export const MAX_OUTLINE_LEVEL = 7;

/** The level (1 = outermost) of each group, and whether its detail is hidden. */
export function outlineGroups(sheet, axis) {
  const list = sheet?.outline?.[AXES[axis]] ?? [];
  const hidden = axis === 'row' ? sheet?.hiddenRows ?? {} : sheet?.hiddenCols ?? {};
  return list.map(([a, b]) => {
    const level = list.filter(([x, y]) => x <= a && y >= b).length;
    let collapsed = true;
    for (let i = a; i <= b; i++) if (!hidden[i]) { collapsed = false; break; }
    return { a, b, level, collapsed };
  });
}

/** Groups rows / columns a…b (one more level). Null when it would pass the seven levels the file format allows. */
export function groupLines(sheet, axis, a, b) {
  const s = cloneSheet(sheet) ?? emptySheet();
  const key = AXES[axis];
  const list = (s.outline?.[key] ?? []).map((g) => [...g]);
  if (list.some(([x, y]) => x === a && y === b)) {
    // The same lines again: a level deeper only for a nested copy; here it is already grouped.
    return s;
  }
  const deepest = Math.max(0, ...Array.from({ length: b - a + 1 }, (_, i) => list.filter(([x, y]) => x <= a + i && y >= a + i).length));
  if (deepest >= MAX_OUTLINE_LEVEL) return null;
  list.push([a, b]);
  list.sort((p, q) => p[0] - q[0] || q[1] - p[1]);
  s.outline = { ...(s.outline ?? {}), [key]: list };
  return s;
}

/** Ungroups a…b: the groups inside it go, or else the innermost one around it. Shows any detail they hid. */
export function ungroupLines(sheet, axis, a, b) {
  const s = cloneSheet(sheet) ?? emptySheet();
  const key = AXES[axis];
  const list = (s.outline?.[key] ?? []).map((g) => [...g]);
  let gone = list.filter(([x, y]) => x >= a && y <= b);
  if (!gone.length) {
    const around = list.filter(([x, y]) => x <= a && y >= b || (x <= b && y >= a)).sort((p, q) => (p[1] - p[0]) - (q[1] - q[0]));
    gone = around.slice(0, 1);
  }
  if (!gone.length) return null;
  const left = list.filter((g) => !gone.includes(g));
  const hiddenKey = axis === 'row' ? 'hiddenRows' : 'hiddenCols';
  if (s[hiddenKey]) { for (const [x, y] of gone) for (let i = x; i <= y; i++) delete s[hiddenKey][i]; if (!Object.keys(s[hiddenKey]).length) delete s[hiddenKey]; }
  const outline = { ...(s.outline ?? {}) };
  if (left.length) outline[key] = left; else delete outline[key];
  if (Object.keys(outline).length) s.outline = outline; else delete s.outline;
  return s;
}

/** Hides (collapse) or shows the detail of the innermost group that holds index i (or of the group a…b). */
export function toggleDetail(sheet, axis, i, collapse, box = null) {
  const groups = outlineGroups(sheet, axis);
  const g = box ? groups.find((x) => x.a === box.a && x.b === box.b) : groups.filter((x) => x.a <= i && x.b >= i || x.b + 1 === i).sort((p, q) => q.level - p.level)[0];
  if (!g) return null;
  const s = cloneSheet(sheet) ?? emptySheet();
  const hiddenKey = axis === 'row' ? 'hiddenRows' : 'hiddenCols';
  const hidden = { ...(s[hiddenKey] ?? {}) };
  for (let k = g.a; k <= g.b; k++) { if (collapse) hidden[k] = true; else delete hidden[k]; }
  if (!collapse) {
    // Showing a group shows it as it was: inner groups that are collapsed stay hidden.
    for (const inner of groups) if (inner !== g && inner.a >= g.a && inner.b <= g.b && inner.collapsed && inner.level > g.level) for (let k = inner.a; k <= inner.b; k++) hidden[k] = true;
  }
  if (Object.keys(hidden).length) s[hiddenKey] = hidden; else delete s[hiddenKey];
  return { sheet: s, group: g };
}

/** Removes every group (Data › Ungroup › Clear outline); hidden detail comes back. */
export function clearOutline(sheet) {
  const s = cloneSheet(sheet) ?? emptySheet();
  for (const axis of ['row', 'col']) for (const g of outlineGroups(sheet, axis)) {
    const hiddenKey = axis === 'row' ? 'hiddenRows' : 'hiddenCols';
    if (s[hiddenKey]) for (let i = g.a; i <= g.b; i++) delete s[hiddenKey][i];
    if (s[hiddenKey] && !Object.keys(s[hiddenKey]).length) delete s[hiddenKey];
  }
  delete s.outline;
  return s;
}

export { shiftOutline } from './sheet.js';

// ───────────────────────── Flash Fill (Data › Flash Fill, Ctrl+E)

const CASES = ['same', 'upper', 'lower', 'proper', 'initial', 'initialUpper', 'initialLower'];
function cased(s, how) {
  switch (how) {
    case 'upper': return s.toUpperCase();
    case 'lower': return s.toLowerCase();
    case 'proper': return s.toLowerCase().replace(/(^|[^\p{L}\p{N}])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
    case 'initial': return s.slice(0, 1);
    case 'initialUpper': return s.slice(0, 1).toUpperCase();
    case 'initialLower': return s.slice(0, 1).toLowerCase();
    default: return s;
  }
}
/** The words / numbers of a text, each with where it is. */
const tokensOf = (s) => [...String(s).matchAll(/[\p{L}\p{N}]+/gu)].map((m) => m[0]);

/** A piece's text for one row of source texts, or null when the row has no such piece. */
function pieceText(p, srcs) {
  if (p.lit != null) return p.lit;
  const text = srcs[p.col];
  if (empty(text)) return null;
  if (p.whole) return cased(text, p.how);
  const toks = tokensOf(text);
  const tok = p.k >= 0 ? toks[p.k] : toks[toks.length + p.k];
  return tok == null ? null : cased(tok, p.how);
}
const runProgram = (prog, srcs) => { let s = ''; for (const p of prog) { const t = pieceText(p, srcs); if (t == null) return null; s += t; } return s; };

/** Programs (lists of pieces) that turn the source texts of one example row into its result. */
function programsFor(srcs, want, limit = 4000) {
  const options = [];
  srcs.forEach((text, col) => {
    if (empty(text)) return;
    for (const how of ['same', 'upper', 'lower', 'proper']) options.push({ col, whole: true, how });
    const toks = tokensOf(text);
    toks.forEach((_, k) => { for (const how of CASES) { options.push({ col, k, how }); options.push({ col, k: k - toks.length, how }); } });
  });
  const found = [];
  const walk = (pos, prog) => {
    if (found.length >= limit) return;
    if (pos === want.length) { found.push(prog); return; }
    for (const o of options) {
      const t = pieceText(o, srcs);
      if (t && want.startsWith(t, pos)) walk(pos + t.length, [...prog, o]);
    }
    // A literal character (a separator); several literals in a row join into one.
    const last = prog[prog.length - 1];
    const ch = want[pos];
    if (/[\p{L}\p{N}]/u.test(ch) && prog.length && last.lit == null) return; // letters come from the source, not typed in
    walk(pos + 1, last && last.lit != null ? [...prog.slice(0, -1), { lit: last.lit + ch }] : [...prog, { lit: ch }]);
  };
  walk(0, []);
  return found;
}

/**
 * Flash Fill for column `col` over data rows r0…r1: the filled-in cells of the column are examples, the other
 * columns of each row its sources. Fills the blank cells (whose row has a source) with the first program that
 * explains every example. Returns { cells, filled, box } or null when there is no example or no pattern.
 */
export function flashFill(cells, col, r0, r1) {
  const width = Math.max(0, ...cells.slice(r0, r1 + 1).map((row) => row?.length ?? 0), col + 1);
  const srcOf = (r) => Array.from({ length: width }, (_, c) => (c === col ? null : empty(cells[r]?.[c]) ? null : cellText(cells[r][c])));
  const examples = [];
  const blanks = [];
  for (let r = r0; r <= r1; r++) {
    const srcs = srcOf(r);
    if (srcs.every(empty)) continue;
    if (empty(cells[r]?.[col])) blanks.push(r); else examples.push({ r, srcs, want: cellText(cells[r][col]) });
  }
  if (!examples.length || !blanks.length) return null;
  const score = (prog) => prog.reduce((s, p) => s + (p.lit != null ? 3 * p.lit.length : p.whole ? 1 : 2) + (p.how === 'same' ? 0 : 0.5) + (p.k < 0 ? 0.1 : 0), 0);
  const candidates = programsFor(examples[0].srcs, examples[0].want).sort((a, b) => score(a) - score(b));
  // The first program (simplest first) that explains every example and fills some blank; rows it cannot read
  // (their sources lack the pieces) stay blank.
  let prog = null;
  let rows = [];
  for (const p of candidates) {
    if (!examples.every((e) => runProgram(p, e.srcs) === e.want)) continue;
    rows = blanks.filter((r) => runProgram(p, srcOf(r)) != null);
    if (rows.length) { prog = p; break; }
  }
  if (!prog) return null;
  const out = cells.map((row) => [...(row ?? [])]);
  for (const r of rows) { out[r] ??= []; out[r][col] = runProgram(prog, srcOf(r)); }
  return { cells: out, filled: rows.length, box: { r0: Math.min(...rows), r1: Math.max(...rows), c0: col, c1: col } };
}

// ───────────────────────── Go To Special

export const SPECIAL_KINDS = ['blanks', 'constants', 'numbers', 'text', 'formulas', 'errors', 'notes', 'validation', 'conditional', 'merged'];

/** The cells of a box (rows, then columns) that are of the given kind (Home › Find & Select › Go To Special). */
export function specialCells(cells, sheet, box, kind) {
  const out = [];
  const isErr = (v) => v && typeof v === 'object' && 'error' in v;
  for (let r = box.r0; r <= box.r1; r++) {
    for (let c = box.c0; c <= box.c1; c++) {
      const key = cellKey(r, c);
      const v = cells[r]?.[c] ?? null;
      const formula = sheet?.formulas?.[key];
      let hit;
      switch (kind) {
        case 'blanks': hit = empty(v) && !formula; break;
        case 'constants': hit = !empty(v) && !formula; break;
        case 'numbers': hit = typeof v === 'number' && !formula; break;
        case 'text': hit = typeof v === 'string' && v !== '' && !formula; break;
        case 'formulas': hit = Boolean(formula); break;
        case 'errors': hit = isErr(v) || (typeof v === 'string' && /^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|CIRC!|SPILL!|CALC!)$/.test(v)); break;
        case 'notes': hit = Boolean(sheet?.notes?.[key]); break;
        case 'validation': hit = (sheet?.valid ?? []).some((rule) => r >= rule.box.r0 && r <= rule.box.r1 && c >= rule.box.c0 && c <= rule.box.c1); break;
        case 'conditional': hit = Boolean(sheet?.formats?.[key]?.cf); break;
        case 'merged': hit = (sheet?.merges ?? []).some((m) => m.r0 === r && m.c0 === c); break;
        default: hit = false;
      }
      if (hit) out.push({ r, c });
    }
  }
  return out;
}

// ───────────────────────── F4: $ in a reference

/**
 * Cycles the reference at (or just before) the caret of a formula being typed: A1 → $A$1 → A$1 → $A1 → A1, both
 * ends of a range together. Returns { text, caret } (unchanged when the caret is not on a reference).
 */
export function cycleReference(text, caret) {
  if (!isFormula(text) && !String(text).startsWith('=')) return { text, caret };
  const body = String(text).slice(1);
  const tokens = tokenize(body);
  let pos = 1;
  for (const tk of tokens) {
    const start = pos;
    const end = pos + tk.s.length;
    pos = end;
    if (!['ref', 'range', 'cols', 'rows'].includes(tk.t)) continue;
    if (caret < start || caret > end) continue;
    const prefix = tk.prefix ?? '';
    const refPart = tk.s.slice(prefix.length);
    const next = (ac, ar) => (ac && ar ? [false, true] : !ac && ar ? [true, false] : ac && !ar ? [false, false] : [true, true]);
    let out;
    if (tk.t === 'ref' || tk.t === 'range') {
      const parts = refPart.split(':').map((p) => /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)(#?)$/.exec(p));
      if (parts.some((m) => !m)) continue;
      const [ac, ar] = next(parts[0][1] === '$', parts[0][3] === '$');
      out = parts.map((m) => `${ac ? '$' : ''}${m[2]}${ar ? '$' : ''}${m[4]}${m[5]}`).join(':');
    } else {
      // Whole columns / rows: just on and off.
      const on = refPart.includes('$');
      out = refPart.replace(/\$/g, '').split(':').map((p) => (on ? p : `$${p}`)).join(':');
    }
    const replaced = `${text.slice(0, start)}${prefix}${out}${text.slice(end)}`;
    return { text: replaced, caret: start + prefix.length + out.length };
  }
  return { text, caret };
}

// ───────────────────────── Text orientation (Home › Orientation)

export const ORIENTATIONS = { angleCCW: 45, angleCW: -45, rotateUp: 90, rotateDown: -90, verticalText: 'v', rotateNone: null };

/** Sets (or clears, rot null) the text orientation of the cells of a box. */
export function orientBox(sheet, box, rot) {
  const s = cloneSheet(sheet) ?? emptySheet();
  for (let r = box.r0; r <= box.r1; r++) {
    for (let c = box.c0; c <= box.c1; c++) {
      const key = cellKey(r, c);
      const f = { ...(s.formats[key] ?? {}) };
      if (rot == null) delete f.rot; else f.rot = rot;
      if (Object.keys(f).length) s.formats[key] = f; else delete s.formats[key];
    }
  }
  return s;
}
/** The CSS of a cell's text for its orientation. */
export function orientationStyle(rot) {
  if (rot === 'v') return 'writing-mode:vertical-rl;text-orientation:upright;';
  if (typeof rot !== 'number' || !rot) return '';
  return `display:inline-block;transform:rotate(${-rot}deg);transform-origin:center;white-space:nowrap;`;
}
