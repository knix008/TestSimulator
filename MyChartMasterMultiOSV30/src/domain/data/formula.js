// Spreadsheet formulas for the data window (sheet.js) and the main grid: "=SUM(B2:B9)*2", "=IF(C2>0,"up","down")".
// Pure, no DOM. Cells are addressed as spreadsheets do: A1 is the header row's first cell (row 0 of the sheet model),
// A2 the table's first data row. Ranges (B2:D9, whole columns B:D), absolute parts ($B$2), the usual operators
// (+ − * / ^ & % and comparisons) and about a hundred functions. Errors are values (#DIV/0!, #REF!, #NAME? …)
// that flow through the calculation; a cell that reads itself (directly or around a loop) is #CIRC!.
import { columnLetter, maxOf, minOf, parseDate, parseNumber } from './table.js';
import { install as installMore } from './formula-more.js';
import { install as installExt, isImageValue, imageText } from './formula-ext.js';
import { install as installTypes, isTypedValue, typedText } from './datatypes.js';

export const ERRORS = ['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A', '#CIRC!', '#SPILL!', '#CALC!', '#BUSY!', '#BLOCKED!', '#CONNECT!', '#FIELD!', '#UNKNOWN!', '#PYTHON!'];
export class FormulaError {
  constructor(code) { this.error = code; }
  toString() { return this.error; }
}
const err = (code) => new FormulaError(code);
export const isError = (v) => v instanceof FormulaError;

/** "AB" → 27 (zero-based). */
export function columnIndex(letters) {
  let n = 0;
  for (const ch of String(letters).toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** "B3" → { r: 2, c: 1 } (zero-based), or null. */
export function parseAddress(text) {
  const m = /^\s*\$?([A-Za-z]{1,3})\$?(\d{1,7})\s*$/.exec(String(text ?? ''));
  if (!m) return null;
  return { r: Number(m[2]) - 1, c: columnIndex(m[1]) };
}

export const addressOf = (r, c) => `${columnLetter(c)}${r + 1}`;
/** "B3:D9" (or "B3" for one cell) of a box { r0, c0, r1, c1 }. */
export const rangeAddress = (box) => (box.r0 === box.r1 && box.c0 === box.c1 ? addressOf(box.r0, box.c0) : `${addressOf(box.r0, box.c0)}:${addressOf(box.r1, box.c1)}`);
/** "B3:D9" / "B3" → a box, or null. */
export function parseRange(text) {
  const [a, b] = String(text ?? '').split(':');
  const p = parseAddress(a);
  const q = b == null ? p : parseAddress(b);
  if (!p || !q) return null;
  return { r0: Math.min(p.r, q.r), c0: Math.min(p.c, q.c), r1: Math.max(p.r, q.r), c1: Math.max(p.c, q.c) };
}

export const isFormula = (text) => typeof text === 'string' && text.length > 1 && text[0] === '=';

// ───────────────────────── tokens

const REF_RE = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})/;
// "A:C", and trimmed ("A:.C", "A.:C", "A.:.C": blank rows and columns at that end left out).
const COLS_RE = /^(\$?)([A-Za-z]{1,3})(\.?):(\.?)(\$?)([A-Za-z]{1,3})(?![A-Za-z0-9([])/;
const ROWS_RE = /^(\$?)(\d{1,7})(\.?):(\.?)(\$?)(\d{1,7})(?![0-9])/;
const NUM_RE = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/;
const NAME_RE = /^[A-Za-z_\u00C0-\uFFFF][A-Za-z0-9_.\u00C0-\uFFFF]*/;
// ":" between references (A1:INDEX(\u2026)), "@" the implicit intersection.
const OPS = ['<=', '>=', '<>', '+', '-', '*', '/', '^', '&', '=', '<', '>', '%', ':', '@'];

/**
 * The bracket part of a table reference, from its "[" at `k`: { end (index after the "]"), inner (text inside) },
 * or null. Brackets nest; "'" escapes the next character of a column name.
 */
function readBracket(s, k) {
  if (s[k] !== '[') return null;
  let depth = 0;
  for (let j = k; j < s.length; j++) {
    if (s[j] === "'") { j++; continue; }
    if (s[j] === '[') depth++;
    else if (s[j] === ']' && --depth === 0) return { end: j + 1, inner: s.slice(k + 1, j) };
  }
  return null;
}
const SPECIALS = { '#ALL': 'all', '#DATA': 'data', '#HEADERS': 'headers', '#TOTALS': 'totals', '#THIS ROW': 'row' };
const unescapeColumn = (x) => x.trim().replace(/'(.)/g, '$1');
/**
 * What a table reference's brackets ask for: { parts: Set of all|data|headers|totals|row, cols: [first, last] names
 * or null (every column) }. "[Sales]", "[@Sales]", "[#Totals]", "[[#Headers],[Jan]:[Mar]]", "[@[Unit price]]".
 */
export function tableSpec(inner) {
  const parts = new Set();
  let cols = null;
  const item = (x) => {
    const t = x.trim();
    const sp = SPECIALS[t.toUpperCase()];
    if (sp) { parts.add(sp); return; }
    if (t === '@') { parts.add('row'); return; }
    if (t.startsWith('@')) { parts.add('row'); item(t.slice(1)); return; }
    cols = cols ? cols : [unescapeColumn(t), unescapeColumn(t)];
  };
  const s = inner.trim();
  if (!s.startsWith('[') && !(s.startsWith('@') && s[1] === '[')) { if (s) item(s); return { parts, cols }; }
  let rest = s;
  if (rest.startsWith('@')) { parts.add('row'); rest = rest.slice(1); }
  // Items "[a]" or "[a]:[b]", separated by commas.
  for (let k = 0; k < rest.length;) {
    if (/[\s,]/.test(rest[k])) { k++; continue; }
    const a = readBracket(rest, k);
    if (!a) throw err('#REF!');
    k = a.end;
    while (rest[k] === ' ') k++;
    if (rest[k] === ':') {
      k++;
      while (rest[k] === ' ') k++;
      const b = readBracket(rest, k);
      if (!b) throw err('#REF!');
      k = b.end;
      cols = [unescapeColumn(a.inner), unescapeColumn(b.inner)];
    } else item(a.inner);
  }
  return { parts, cols };
}

/**
 * The formula (without its "=") as tokens: { t: 'num'|'str'|'ref'|'range'|'cols'|'rows'|'func'|'name'|'err'|'op'|'('|')'|','|'ws', s (source), … }.
 * ref: { r, c, ar, ac } (ar / ac: absolute row / column). range: { a: ref, b: ref }.
 */
export function tokenize(text) {
  const out = [];
  let i = 0;
  const s = String(text);
  const refAt = (k) => {
    const m = REF_RE.exec(s.slice(k));
    if (!m) return null;
    const after = s[k + m[0].length];
    if (after && /[A-Za-z0-9_([]/.test(after)) return null; // LOG10( and names like A1B or T1[Sales]
    return { len: m[0].length, ac: m[1] === '$', c: columnIndex(m[2]), ar: m[3] === '$', r: Number(m[4]) - 1 };
  };
  // A sheet name before a reference ("Sheet2!A1", "'My data'!B2:C9"), or sheets from one to another
  // ("Sheet1:Sheet3!B2", a 3-D reference): kept for the next reference token.
  let sheet = null;
  const sheetOf = (name, text) => {
    const parts = name.split(':');
    return parts.length === 2 && parts[0] && parts[1] ? { name: parts[0], end: parts[1], text } : { name, text };
  };
  const push = (tk) => {
    if (sheet && ['ref', 'range', 'cols', 'rows'].includes(tk.t)) { tk.sheet = sheet.name; if (sheet.end) tk.sheetEnd = sheet.end; tk.prefix = sheet.text; tk.s = sheet.text + tk.s; sheet = null; }
    else if (sheet) { out.push({ t: 'bad', s: sheet.text }); sheet = null; }
    out.push(tk);
  };
  while (i < s.length) {
    const ch = s[i];
    const rest = s.slice(i);
    if (ch === "'" && !sheet) {
      const m = /^'((?:[^']|'')+)'!/.exec(rest);
      if (m) { sheet = sheetOf(m[1].replace(/''/g, "'"), m[0]); i += m[0].length; continue; }
    }
    if (!sheet && /[A-Za-z_À-￿]/.test(ch)) {
      const m = /^([A-Za-z_À-￿][A-Za-z0-9_.À-￿]*(?::[A-Za-z_À-￿][A-Za-z0-9_.À-￿]*)?)!/.exec(rest);
      if (m) { sheet = sheetOf(m[1], m[0]); i += m[0].length; continue; }
    }
    // Another file's sheet ("[Budget.xlsx]Sheet1!B2"): read as a sheet of that name (none here: #REF!).
    if (!sheet && ch === '[') {
      const m = /^(\[[^\]]+\][^!'[\]():,;\s]+)!/.exec(rest);
      if (m) { sheet = { name: m[1], text: m[0] }; i += m[0].length; continue; }
      // "[@Sales]", "[Sales]": a column of the table the formula is in.
      const b = readBracket(s, i);
      if (b) { out.push({ t: 'table', s: s.slice(i, b.end), table: null, inner: b.inner }); i = b.end; continue; }
    }
    if (ch === '{' || ch === '}') { push({ t: ch, s: ch }); i++; continue; }
    if (/\s/.test(ch)) { let j = i; while (j < s.length && /\s/.test(s[j])) j++; out.push({ t: 'ws', s: s.slice(i, j) }); i = j; continue; }
    if (ch === '"') {
      let j = i + 1;
      let value = '';
      while (j < s.length) {
        if (s[j] === '"') { if (s[j + 1] === '"') { value += '"'; j += 2; continue; } break; }
        value += s[j++];
      }
      out.push({ t: 'str', s: s.slice(i, j + 1), v: value });
      i = j + 1;
      continue;
    }
    if (ch === '#') {
      const m = /^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|CIRC!|SPILL!|CALC!)/i.exec(rest);
      if (m) { out.push({ t: 'err', s: m[0], v: m[0].toUpperCase() }); i += m[0].length; continue; }
    }
    if (ch === '(' || ch === ')') { out.push({ t: ch, s: ch }); i++; continue; }
    if (ch === ',' || ch === ';') { out.push({ t: ',', s: ch }); i++; continue; }
    const cols = COLS_RE.exec(rest);
    if (cols) {
      push({ t: 'cols', s: cols[0], a: { ac: cols[1] === '$', c: columnIndex(cols[2]) }, b: { ac: cols[5] === '$', c: columnIndex(cols[6]) }, ...trimOf(cols[3], cols[4]) });
      i += cols[0].length;
      continue;
    }
    const a = /[A-Za-z$]/.test(ch) ? refAt(i) : null;
    if (a) {
      // A range: ref ":" ref, trimmed with a dot beside the ":" (A1:.C99 leaves blank rows and columns at the end out).
      const colon = /^(\.?):(\.?)/.exec(s.slice(i + a.len));
      if (colon) {
        const b = refAt(i + a.len + colon[0].length);
        if (b) { const len = a.len + colon[0].length + b.len; push({ t: 'range', s: s.slice(i, i + len), a, b, ...trimOf(colon[1], colon[2]) }); i += len; continue; }
      }
      // "D2#": the whole array that spills from D2.
      const spill = s[i + a.len] === '#' && !/^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|CIRC!|SPILL!|CALC!)/i.test(s.slice(i + a.len));
      const len = a.len + (spill ? 1 : 0);
      push({ t: 'ref', s: s.slice(i, i + len), ...a, ...(spill ? { spill: true } : {}) });
      i += len;
      // A2.Price, A2.[52 week high]: a field of a linked data type.
      for (let f; (f = /^\.(\[[^\]]+\]|[A-Za-z_\u00C0-\uFFFF][A-Za-z0-9_\u00C0-\uFFFF]*)/.exec(s.slice(i)));) { out.push({ t: 'field', s: f[0], v: f[1].replace(/^\[|\]$/g, '') }); i += f[0].length; }
      continue;
    }
    const rows = /\d|\$/.test(ch) ? ROWS_RE.exec(rest) : null;
    if (rows) {
      push({ t: 'rows', s: rows[0], a: { ar: rows[1] === '$', r: Number(rows[2]) - 1 }, b: { ar: rows[5] === '$', r: Number(rows[6]) - 1 }, ...trimOf(rows[3], rows[4]) });
      i += rows[0].length;
      continue;
    }
    const num = NUM_RE.exec(rest);
    if (num) { out.push({ t: 'num', s: num[0], v: Number(num[0]) }); i += num[0].length; continue; }
    const name = NAME_RE.exec(rest);
    if (name) {
      let j = i + name[0].length;
      // "Sales[Amount]", "Sales[#Totals]", "Sales[[#Headers],[Jan]:[Mar]]": a table reference.
      const b = s[j] === '[' ? readBracket(s, j) : null;
      if (b) { out.push({ t: 'table', s: s.slice(i, b.end), table: name[0], inner: b.inner }); i = b.end; continue; }
      while (s[j] === ' ') j++;
      out.push({ t: s[j] === '(' ? 'func' : 'name', s: name[0], v: name[0].toUpperCase() });
      i += name[0].length;
      continue;
    }
    const op = OPS.find((o) => rest.startsWith(o));
    if (op) { out.push({ t: 'op', s: op }); i += op.length; continue; }
    out.push({ t: 'bad', s: ch });
    i++;
  }
  return out;
}

/** The trim marks of a range ("A1.:.C9"): { trimA, trimB } when set. */
function trimOf(a, b) { return { ...(a ? { trimA: true } : {}), ...(b ? { trimB: true } : {}) }; }
const colonOf = (tk) => `${tk.trimA ? '.' : ''}:${tk.trimB ? '.' : ''}`;
const refText = (p) => `${p.ac ? '$' : ''}${columnLetter(p.c)}${p.ar ? '$' : ''}${p.r + 1}`;

/**
 * Rewrites the references of a formula: `map(ref, part)` returns the moved ref ({ r, c, ar, ac }) or null (#REF!).
 * For a whole-column / whole-row range the missing coordinate is left as it is.
 */
function rewrite(formula, map) {
  if (!isFormula(formula)) return formula;
  const tokens = tokenize(formula.slice(1));
  let changed = false;
  const out = tokens.map((tk) => {
    const pre = tk.prefix ?? '';
    if (tk.t === 'ref') { const m = map(tk); changed = true; return m ? `${pre}${refText(m)}${tk.spill ? '#' : ''}` : '#REF!'; }
    if (tk.t === 'range') {
      const a = map(tk.a, 'a', tk);
      const b = map(tk.b, 'b', tk);
      changed = true;
      return a && b ? `${pre}${refText(a)}${colonOf(tk)}${refText(b)}` : '#REF!';
    }
    if (tk.t === 'cols') {
      const a = map({ ...tk.a, r: 0, ar: true }, 'a', tk);
      const b = map({ ...tk.b, r: 0, ar: true }, 'b', tk);
      changed = true;
      return a && b ? `${pre}${a.ac ? '$' : ''}${columnLetter(a.c)}${colonOf(tk)}${b.ac ? '$' : ''}${columnLetter(b.c)}` : '#REF!';
    }
    if (tk.t === 'rows') {
      const a = map({ ...tk.a, c: 0, ac: true }, 'a', tk);
      const b = map({ ...tk.b, c: 0, ac: true }, 'b', tk);
      changed = true;
      return a && b ? `${pre}${a.ar ? '$' : ''}${a.r + 1}${colonOf(tk)}${b.ar ? '$' : ''}${b.r + 1}` : '#REF!';
    }
    return tk.s;
  });
  return changed ? `=${out.join('')}` : formula;
}

/** A formula copied by (dr, dc): relative parts move, $ parts stay (copy, fill, paste). */
export function shiftFormula(formula, dr, dc) {
  if (!dr && !dc) return formula;
  return rewrite(formula, (p) => {
    const r = p.ar ? p.r : p.r + dr;
    const c = p.ac ? p.c : p.c + dc;
    return r < 0 || c < 0 ? null : { ...p, r, c };
  });
}

/**
 * A formula after cells of this sheet moved somewhere else (cells dragged, moved in between others): `place(r, c)`
 * gives a cell's new place, or null when it is gone (written over). A reference follows its cell (gone: #REF!); a
 * range's ends follow theirs (a gone end stays). References to other sheets stay.
 */
export function remapFormula(formula, place) {
  return rewrite(formula, (p, part, range) => {
    if (p.sheet || range?.sheet) return p;
    if (range && range.t !== 'range') return p;
    const to = place(p.r, p.c);
    if (!to) return range ? p : null;
    return to.r === p.r && to.c === p.c ? p : { ...p, r: to.r, c: to.c };
  });
}

/** A formula whose sheet moved by (dr, dc) as a whole: every reference moves, $ or not (a table read from C3). */
export function moveFormula(formula, dr, dc) {
  if (!dr && !dc) return formula;
  return rewrite(formula, (p) => (p.r + dr < 0 || p.c + dc < 0 ? null : { ...p, r: p.r + dr, c: p.c + dc }));
}

/**
 * A formula after rows or columns were inserted or deleted: { axis: 'row' | 'col', at, count } (count < 0 deletes).
 * References past the place move (absolute or not); a lone reference into deleted cells becomes #REF!, a range
 * shrinks.
 */
export function adjustFormula(formula, { axis, at, count }) {
  const key = axis === 'row' ? 'r' : 'c';
  return rewrite(formula, (p, part, range) => {
    // References to other sheets do not move with this sheet's rows and columns.
    if (p.sheet || range?.sheet) return p;
    const v = p[key];
    if (count > 0) return v >= at ? { ...p, [key]: v + count } : p;
    const end = at - count; // first index after the deleted block
    if (v < at) return p;
    if (v >= end) return { ...p, [key]: v + count };
    if (!range) return null;
    // Inside the deleted block: the start of a range moves to the block's place, its end to just before it.
    const other = part === 'a' ? range.b : range.a;
    const ov = other[key] ?? v;
    if (part === 'a') return ov >= end ? { ...p, [key]: at } : null;
    return ov < at ? { ...p, [key]: at - 1 } : null;
  });
}

/** Cells a formula reads (for highlighting): boxes { r0, c0, r1, c1 } of its references and ranges. */
export function formulaRanges(formula, { rows = 1048576, cols = 16384 } = {}) {
  if (!isFormula(formula)) return [];
  const out = [];
  for (const tk of tokenize(formula.slice(1))) {
    if (tk.sheet) continue;
    if (tk.t === 'ref') out.push({ r0: tk.r, c0: tk.c, r1: tk.r, c1: tk.c });
    else if (tk.t === 'range') out.push({ r0: Math.min(tk.a.r, tk.b.r), c0: Math.min(tk.a.c, tk.b.c), r1: Math.max(tk.a.r, tk.b.r), c1: Math.max(tk.a.c, tk.b.c) });
    else if (tk.t === 'cols') out.push({ r0: 0, r1: rows - 1, c0: Math.min(tk.a.c, tk.b.c), c1: Math.max(tk.a.c, tk.b.c) });
    else if (tk.t === 'rows') out.push({ c0: 0, c1: cols - 1, r0: Math.min(tk.a.r, tk.b.r), r1: Math.max(tk.a.r, tk.b.r) });
  }
  return out;
}

// ───────────────────────── defined names

let activeNames = null;
let nameCache = new Map();
/** A name a formula may define: letters, digits, _ and ., not a cell address (B2) or TRUE / FALSE. */
export const isValidName = (name) => typeof name === 'string' && /^[A-Za-z_\u00C0-\uFFFF][A-Za-z0-9_.\u00C0-\uFFFF]*$/.test(name) && !/^[A-Za-z]{1,3}\d{1,7}$/.test(name) && !/^(TRUE|FALSE|R|C)$/i.test(name) && name.length <= 255;
/** The tree a defined name stands for (a range, a cell or a constant), or null. */
function nameNode(name) {
  if (!activeNames) return null;
  const key = Object.keys(activeNames).find((k) => k.toUpperCase() === name);
  if (key == null) return null;
  if (nameCache.has(key)) return nameCache.get(key);
  nameCache.set(key, { k: 'err', v: '#CIRC!' });
  let node;
  try { node = parse(String(activeNames[key]).replace(/^=/, '')); } catch { node = { k: 'err', v: '#NAME?' }; }
  if (node.k === 'range') node = { ...node, named: name };
  nameCache.set(key, node);
  return node;
}
/** Formulas evaluated with the given names (tests, goal seek). */
export function withNames(names, fn) {
  const before = activeNames;
  activeNames = names && Object.keys(names).length ? names : null;
  nameCache = new Map();
  try { return fn(); } finally { activeNames = before; nameCache = new Map(); }
}

// ───────────────────────── parser

/** The formula (with or without "=") as a tree; throws { error } for a formula that cannot be read. */
export function parse(formula) {
  const text = String(formula).replace(/^=/, '');
  const all = tokenize(text);
  // A space between two references is the intersection operator: the tokens after a space say so.
  all.forEach((tk, i) => { if (i && all[i - 1].t === 'ws') tk.ws = true; });
  const tokens = all.filter((tk) => tk.t !== 'ws');
  let k = 0;
  const peek = () => tokens[k];
  const next = () => tokens[k++];
  const fail = () => { throw err('#NAME?'); };
  const expect = (t) => { const tk = next(); if (!tk || tk.t !== t) fail(); return tk; };
  const isOp = (s) => peek()?.t === 'op' && peek().s === s;

  function primary() {
    const tk = next();
    if (!tk) fail();
    switch (tk.t) {
      case 'num': return { k: 'num', v: tk.v };
      case 'str': return { k: 'str', v: tk.v };
      case 'err': return { k: 'err', v: tk.v };
      case 'ref': return { k: 'ref', r: tk.r, c: tk.c, ...extra(tk), ...(tk.spill ? { spill: true } : {}) };
      case 'range': return { k: 'range', r0: Math.min(tk.a.r, tk.b.r), c0: Math.min(tk.a.c, tk.b.c), r1: Math.max(tk.a.r, tk.b.r), c1: Math.max(tk.a.c, tk.b.c), ...extra(tk) };
      case 'cols': return { k: 'range', r0: 0, r1: Infinity, c0: Math.min(tk.a.c, tk.b.c), c1: Math.max(tk.a.c, tk.b.c), ...extra(tk) };
      case 'rows': return { k: 'range', c0: 0, c1: Infinity, r0: Math.min(tk.a.r, tk.b.r), r1: Math.max(tk.a.r, tk.b.r), ...extra(tk) };
      case 'table': return { k: 'table', table: tk.table, spec: tableSpec(tk.inner) };
      case '{': {
        // An array constant: {1,2,3} is a row, {1;2;3} a column, {1,2;3,4} two rows.
        const rows = [[]];
        for (;;) {
          const v = next();
          if (!v) fail();
          if (v.t === 'op' && v.s === '-' && peek()?.t === 'num') rows[rows.length - 1].push(-next().v);
          else if (v.t === 'num' || v.t === 'str') rows[rows.length - 1].push(v.v);
          else if (v.t === 'name' && (v.v === 'TRUE' || v.v === 'FALSE')) rows[rows.length - 1].push(v.v === 'TRUE');
          else if (v.t === 'err') rows[rows.length - 1].push(err(v.v));
          else fail();
          const sep = next();
          if (sep?.t === '}') break;
          if (sep?.t !== ',') fail();
          if (sep.s === ';') rows.push([]);
        }
        if (rows.some((r) => r.length !== rows[0].length)) fail();
        return { k: 'array', values: rows };
      }
      case 'name': {
        if (tk.v === 'TRUE' || tk.v === 'FALSE') return { k: 'bool', v: tk.v === 'TRUE' };
        // A defined name (Formulas › Name manager) stands for its range; else a LET variable (or #NAME?).
        const named = nameNode(tk.v);
        return named ?? { k: 'name', v: tk.v.replace(/^_XLPM\./, '') };
      }
      case 'func': {
        expect('(');
        const args = [];
        if (peek()?.t !== ')') {
          for (;;) {
            if (peek()?.t === ',' || peek()?.t === ')') args.push({ k: 'missing' });
            else args.push(comparison());
            if (peek()?.t === ',') { next(); continue; }
            break;
          }
        }
        expect(')');
        return { k: 'func', name: tk.v.replace(/^_XLFN\.(_XLWS\.)?/, ''), args };
      }
      case '(': {
        // "(A1:B2,D4)": the union of references.
        const e = comparison();
        if (peek()?.t === ',' && peek().s === ',') {
          const areas = [e];
          while (peek()?.t === ',' && peek().s === ',') { next(); areas.push(comparison()); }
          expect(')');
          return { k: 'union', areas };
        }
        expect(')');
        return e;
      }
      case 'op':
        if (tk.s === '-' || tk.s === '+') return { k: 'un', op: tk.s, x: unary() };
        if (tk.s === '@') return { k: 'at', x: unary() };
        return fail();
      default: return fail();
    }
  }
  // The reference operators come first: ":" (A1:INDEX(B:B,9)) and a space (intersection: B2:D9 C1:C20).
  const REFS = new Set(['ref', 'range', 'cols', 'rows', 'table', 'name', 'func', '(']);
  function reference() {
    let e = primary();
    for (;;) {
      if (isOp(':')) { next(); e = { k: 'span', a: e, b: primary() }; continue; }
      if (peek()?.ws && REFS.has(peek().t) && refLike(e)) { e = { k: 'isect', a: e, b: primary() }; continue; }
      return e;
    }
  }
  function postfix() {
    let e = reference();
    for (;;) {
      if (isOp('%')) { next(); e = { k: 'pct', x: e }; continue; }
      if (peek()?.t === 'field') { e = { k: 'func', name: 'FIELDVALUE', args: [e, { k: 'str', v: next().v }] }; continue; }
      // LAMBDA(x, x+1)(5): a call on the value just read.
      if (peek()?.t === '(' && (e.k === 'func' || e.k === 'call')) {
        next();
        const args = [];
        if (peek()?.t !== ')') for (;;) { args.push(peek()?.t === ',' || peek()?.t === ')' ? { k: 'missing' } : comparison()); if (peek()?.t === ',') { next(); continue; } break; }
        expect(')');
        e = { k: 'call', fn: e, args };
        continue;
      }
      return e;
    }
  }
  function unary() {
    if (isOp('-') || isOp('+')) { const op = next().s; return { k: 'un', op, x: unary() }; }
    if (isOp('@')) { next(); return { k: 'at', x: unary() }; }
    return postfix();
  }
  function power() {
    let e = unary();
    while (isOp('^')) { next(); e = { k: 'bin', op: '^', a: e, b: unary() }; }
    return e;
  }
  function product() {
    let e = power();
    while (isOp('*') || isOp('/')) { const op = next().s; e = { k: 'bin', op, a: e, b: power() }; }
    return e;
  }
  function sum() {
    let e = product();
    while (isOp('+') || isOp('-')) { const op = next().s; e = { k: 'bin', op, a: e, b: product() }; }
    return e;
  }
  function concat() {
    let e = sum();
    while (isOp('&')) { next(); e = { k: 'bin', op: '&', a: e, b: sum() }; }
    return e;
  }
  function comparison() {
    let e = concat();
    while (['=', '<>', '<', '>', '<=', '>='].some(isOp)) { const op = next().s; e = { k: 'bin', op, a: e, b: concat() }; }
    return e;
  }
  const tree = comparison();
  if (k < tokens.length) fail();
  return tree;
}

/** The sheet, last sheet (3-D) and trim marks of a reference token, for its tree node. */
function extra(tk) {
  return { ...(tk.sheet ? { sheet: tk.sheet } : {}), ...(tk.sheetEnd ? { sheetEnd: tk.sheetEnd } : {}), ...(tk.trimA ? { trimA: true } : {}), ...(tk.trimB ? { trimB: true } : {}) };
}
/** A tree that can stand for cells (a reference, a name, a function that gives one, a union …). */
const refLike = (e) => ['ref', 'range', 'table', 'name', 'func', 'span', 'isect', 'union'].includes(e.k);

// ───────────────────────── values

const blank = (v) => v == null || v === '';
/** A cell's value as a number (text that reads as one counts), or an error. */
function num(v) {
  if (isError(v)) return v;
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = parseNumber(v);
  if (n != null) return n;
  const d = parseDate(v);
  if (d != null) return d / 86400000 + 25569;
  return err('#VALUE!');
}
const text = (v) => (isError(v) ? v : v == null ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : typeof v === 'number' ? numberText(v) : String(v));
const numberText = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1e10) / 1e10));
function bool(v) {
  if (isError(v)) return v;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (blank(v)) return false;
  const s = String(v).toUpperCase();
  if (s === 'TRUE') return true;
  if (s === 'FALSE') return false;
  const n = parseNumber(v);
  return n != null ? n !== 0 : err('#VALUE!');
}

/** Every value of the arguments (ranges flattened), for SUM / AVERAGE … `numbersOnly`: text in ranges is skipped. */
function flat(args) {
  const out = [];
  for (const a of args) {
    if (a && a.range) { for (const row of a.values) for (const v of row) out.push({ v, fromRange: true }); }
    else out.push({ v: a, fromRange: false });
  }
  return out;
}
/** Numbers of the arguments as the spreadsheet's SUM sees them: numbers in ranges, any number-like direct argument. */
function numbers(args) {
  const out = [];
  for (const { v, fromRange } of flat(args)) {
    if (isError(v)) return v;
    if (fromRange) { if (typeof v === 'number') out.push(v); else if (typeof v === 'string' && v.trim() !== '') { const n = parseNumber(v); if (n != null && /^[\s+\-−(]*[$€£¥₩]?[\d.,\s]+%?[)]?$/.test(v)) out.push(n); } }
    else if (v !== null && v !== undefined && !(v && v.missing)) { const n = num(v); if (isError(n)) return n; out.push(n); }
  }
  return out;
}
const scalar = (v) => (v && v.range ? (v.values[0]?.[0] ?? null) : v);
const firstError = (...vs) => vs.find(isError);

/** "<>5", ">=10", "a*", "=x": a test for COUNTIF and friends. */
function criterion(c) {
  if (typeof c === 'number') return (v) => num(v) === c && !blank(v);
  if (typeof c === 'boolean') return (v) => v === c || String(v).toUpperCase() === (c ? 'TRUE' : 'FALSE');
  const m = /^(<=|>=|<>|<|>|=)?(.*)$/s.exec(String(c ?? ''));
  const op = m[1] ?? '=';
  const rhs = m[2];
  const n = rhs.trim() !== '' ? parseNumber(rhs) : null;
  if (n != null && op !== '=' && op !== '<>') {
    return (v) => { if (blank(v)) return false; const x = typeof v === 'number' ? v : parseNumber(v); if (x == null) return false; return op === '<' ? x < n : op === '>' ? x > n : op === '<=' ? x <= n : x >= n; };
  }
  if (n != null) {
    const eq = (v) => !blank(v) && (typeof v === 'number' ? v === n : parseNumber(v) === n);
    return op === '<>' ? (v) => !eq(v) : eq;
  }
  if (rhs === '') return op === '<>' ? (v) => !blank(v) : (v) => blank(v);
  const pattern = new RegExp(`^${rhs.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/~\*/g, '\u0001').replace(/~\?/g, '\u0002').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\u0001/g, '\\*').replace(/\u0002/g, '\\?')}$`, 'is');
  const test = (v) => pattern.test(text(v));
  if (op === '<>') return (v) => !test(v);
  if (op === '=') return test;
  return (v) => { const a = text(v).toLowerCase(); const b = rhs.toLowerCase(); return op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b; };
}

/** A COUNTIF-style criterion (">=10", "a*", 5) as a test of one value (advanced filter, database functions). */
export const criterionTest = (c) => criterion(c);
const cells = (a) => (a && a.range ? a.values.flat() : [a]);
function compare(a, b) {
  // Numbers < text < booleans, as spreadsheets do; text without case.
  const rank = (v) => (typeof v === 'number' || blank(v) ? 0 : typeof v === 'boolean' ? 2 : 1);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (rank(a) === 0) return (Number(a) || 0) - (Number(b) || 0);
  if (rank(a) === 2) return Number(a) - Number(b);
  return String(a).localeCompare(String(b), undefined, { sensitivity: 'accent' });
}
const toDate = (v) => {
  if (typeof v === 'number') return new Date(Math.round((v - 25569) * 86400000));
  const d = parseDate(v);
  return d == null ? null : new Date(d);
};
const isoDate = (d) => d.toISOString().slice(0, 10);
const roundTo = (x, digits, fn = Math.round) => { const f = 10 ** digits; return fn(x * f + (fn === Math.round ? Math.sign(x) * 1e-9 : 0)) / f; };
const stdev = (xs, sample) => { const n = xs.length; if (n < (sample ? 2 : 1)) return err('#DIV/0!'); const m = xs.reduce((a, b) => a + b, 0) / n; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (n - (sample ? 1 : 0))); };
const variance = (xs, sample) => { const s = stdev(xs, sample); return isError(s) ? s : s * s; };
const sorted = (xs) => [...xs].sort((a, b) => a - b);
const median = (xs) => { if (!xs.length) return err('#NUM!'); const s = sorted(xs); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Pairs of (range, criterion) → indices of cells that pass all. */
function matchAll(pairs) {
  const size = pairs[0][0] && pairs[0][0].range ? pairs[0][0].values.flat().length : 1;
  const ok = Array(size).fill(true);
  for (const [range, crit] of pairs) {
    const values = cells(range);
    const test = criterion(scalar(crit));
    for (let i = 0; i < size; i++) if (!test(values[i] ?? null)) ok[i] = false;
  }
  return ok;
}

function lookupIndex(needle, list, mode = 0) {
  // mode 0 exact (wildcards for text), 1 largest ≤ needle in ascending data, −1 smallest ≥ in descending.
  if (mode === 0) {
    const test = typeof needle === 'string' && /[*?]/.test(needle) ? criterion(needle) : null;
    const same = (v) => { if (blank(v)) return false; if (typeof needle === 'number') return (typeof v === 'number' ? v : parseNumber(v)) === needle; if (typeof needle === 'boolean') return v === needle; return String(v).toLowerCase() === String(needle ?? '').toLowerCase(); };
    return list.findIndex((v) => (test ? test(v) : same(v)));
  }
  let found = -1;
  for (let i = 0; i < list.length; i++) {
    if (blank(list[i])) continue;
    const d = compare(list[i], needle);
    if (mode === 1 ? d <= 0 : d >= 0) found = i; else break;
  }
  return found;
}

/** An optional argument as a number (missing → the default). */
const opt = (a, fallback) => (a == null || a.missing ? fallback : num(scalar(a)));
const fvOf = (r, k, p, v, t) => (r === 0 ? -(v + p * k) : -(v * (1 + r) ** k + p * (1 + r * t) * (((1 + r) ** k - 1) / r)));
/** Pairs of numbers of two equal-sized ranges → the statistic `pick({ n, r, slope, intercept, cov })`. */
function pairStats(a, b, pick) {
  const xs = cells(a);
  const ys = cells(b);
  if (xs.length !== ys.length) return err('#N/A');
  const pts = [];
  for (let i = 0; i < xs.length; i++) if (typeof xs[i] === 'number' && typeof ys[i] === 'number') pts.push([xs[i], ys[i]]);
  const n = pts.length;
  if (n < 2) return err('#DIV/0!');
  const mx = pts.reduce((s, p) => s + p[0], 0) / n;
  const my = pts.reduce((s, p) => s + p[1], 0) / n;
  let sxy = 0; let sxx = 0; let syy = 0;
  for (const [x, y] of pts) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
  if (sxx === 0) return err('#DIV/0!');
  const slope = sxy / sxx;
  const out = pick({ n, r: syy === 0 ? 0 : sxy / Math.sqrt(sxx * syy), slope, intercept: my - slope * mx, cov: sxy });
  return Number.isFinite(out) ? out : err('#DIV/0!');
}
/** The standard normal distribution (Abramowitz–Stegun 7.1.26 erf) and its inverse (Acklam). */
function normCdf(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return 0.5 * (1 + (z < 0 ? -y : y));
}
function normInv(p) {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - lo) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  const q = p - 0.5; const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
/** Seconds of a time: "13:45", "13:45:10", "2024-03-01 13:45" or a day fraction (0.5 = noon). */
function secondsOf(v) {
  if (typeof v === 'number') return Math.round((((v % 1) + 1) % 1) * 86400);
  const m = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM|오전|오후)?/i.exec(String(v ?? ''));
  if (!m) return null;
  let h = Number(m[1]);
  if (/PM|오후/i.test(m[4] ?? '') && h < 12) h += 12;
  if (/AM|오전/i.test(m[4] ?? '') && h === 12) h = 0;
  return h * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
}
const timeText = (sec) => { const p = (n) => String(n).padStart(2, '0'); const h = Math.floor(sec / 3600); const m = Math.floor((sec % 3600) / 60); const s = Math.round(sec % 60); return s ? `${p(h)}:${p(m)}:${p(s)}` : `${p(h)}:${p(m)}`; };
const holidaySet = (h) => new Set(h == null || h.missing ? [] : cells(h).map((v) => toDate(v)).filter(Boolean).map(isoDate));
/** A box of the sheet as a range value (INDIRECT, OFFSET). */
function rangeValue(box, ctx, sheet = null) {
  const src = sheet ? ctx.book?.(sheet) : null;
  if (sheet && !src) return err('#REF!');
  const read = src ? (r, c) => src.get(r, c) : (r, c) => ctx.get?.(r, c);
  const values = [];
  for (let r = box.r0; r <= box.r1; r++) { const row = []; for (let c = box.c0; c <= box.c1; c++) row.push(read(r, c) ?? null); values.push(row); }
  return { range: true, values, r0: box.r0, c0: box.c0, ...(sheet ? { sheet } : {}) };
}
/** "R3C2", "R[1]C[-1]", "R2C1:R4C3" (relative parts from the formula's cell) → a box, or null. */
function r1c1Box(text, ctx) {
  const part = (s) => {
    const m = /^R(\[-?\d+\]|\d+)?C(\[-?\d+\]|\d+)?$/i.exec(s.trim());
    if (!m) return null;
    const one = (x, here) => (x == null ? here : x[0] === '[' ? here + Number(x.slice(1, -1)) : Number(x) - 1);
    const r = one(m[1], ctx.r ?? 0);
    const c = one(m[2], ctx.c ?? 0);
    return r < 0 || c < 0 ? null : { r, c };
  };
  const [a, b] = String(text).split(':');
  const p = part(a);
  const q = b == null ? p : part(b);
  if (!p || !q) return null;
  return { r0: Math.min(p.r, q.r), c0: Math.min(p.c, q.c), r1: Math.max(p.r, q.r), c1: Math.max(p.c, q.c) };
}

/** An argument as rows of values (a single value is a 1×1 array). */
function grid(a) {
  if (isError(a)) return a;
  if (a && a.range) return a.values.length && a.values[0].length ? a.values : [[null]];
  return [[a && a.missing ? null : a]];
}
const arrayOf = (values) => ({ range: true, values });
const transpose = (m) => (m[0] ?? []).map((_, j) => m.map((row) => row[j]));
const optBool = (a) => (a == null || a.missing ? false : bool(scalar(a)) === true);
/** Sort order of SORT / SORTBY: numbers, then text (case ignored), then TRUE / FALSE, errors and blanks last. */
function sortCompare(a, b) {
  const rank = (v) => (v == null || v === '' ? 4 : isError(v) ? 3 : typeof v === 'number' ? 0 : typeof v === 'boolean' ? 2 : 1);
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0) return a - b;
  if (ra === 1) return String(a).toLowerCase().localeCompare(String(b).toLowerCase());
  if (ra === 2) return Number(a) - Number(b);
  return 0;
}
/** TOCOL / TOROW: 1 skips blanks, 2 errors, 3 both. */
const keepFor = (list, ignore) => list.filter((v) => !((ignore === 1 || ignore === 3) && (v == null || v === '')) && !((ignore === 2 || ignore === 3) && isError(v)));
function wrapList(a, count, pad, cols) {
  const m = grid(a);
  if (isError(m)) return m;
  if (m.length > 1 && m[0].length > 1) return err('#VALUE!');
  const list = m.flat();
  const n = Math.trunc(opt(count, 1));
  if (isError(n) || n < 1) return err('#NUM!');
  const fill = pad && !pad.missing ? scalar(pad) : err('#N/A');
  const lines = [];
  for (let i = 0; i < list.length; i += n) lines.push(Array.from({ length: n }, (_, k) => (i + k < list.length ? list[i + k] : fill)));
  return arrayOf(cols ? transpose(lines) : lines);
}

const FUNCTIONS = {
  // ── math
  SUM: (a) => { const xs = numbers(a); return isError(xs) ? xs : xs.reduce((x, y) => x + y, 0); },
  PRODUCT: (a) => { const xs = numbers(a); return isError(xs) ? xs : xs.reduce((x, y) => x * y, 1); },
  AVERAGE: (a) => { const xs = numbers(a); return isError(xs) ? xs : xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : err('#DIV/0!'); },
  MIN: (a) => { const xs = numbers(a); return isError(xs) ? xs : xs.length ? minOf(xs) : 0; },
  MAX: (a) => { const xs = numbers(a); return isError(xs) ? xs : xs.length ? maxOf(xs) : 0; },
  COUNT: (a) => flat(a).filter(({ v, fromRange }) => (fromRange ? typeof v === 'number' : !isError(num(v)) && !blank(v))).length,
  COUNTA: (a) => flat(a).filter(({ v }) => !blank(v) && !(v && v.missing)).length,
  COUNTBLANK: (a) => flat(a).filter(({ v }) => blank(v)).length,
  MEDIAN: (a) => { const xs = numbers(a); return isError(xs) ? xs : median(xs); },
  MODE: (a) => { const xs = numbers(a); if (isError(xs)) return xs; const counts = new Map(); let best = null; let most = 1; for (const x of xs) { const n = (counts.get(x) ?? 0) + 1; counts.set(x, n); if (n > most) { most = n; best = x; } } return best ?? err('#N/A'); },
  STDEV: (a) => { const xs = numbers(a); return isError(xs) ? xs : stdev(xs, true); },
  'STDEV.S': (a) => FUNCTIONS.STDEV(a),
  STDEVP: (a) => { const xs = numbers(a); return isError(xs) ? xs : stdev(xs, false); },
  'STDEV.P': (a) => FUNCTIONS.STDEVP(a),
  VAR: (a) => { const xs = numbers(a); return isError(xs) ? xs : variance(xs, true); },
  'VAR.S': (a) => FUNCTIONS.VAR(a),
  VARP: (a) => { const xs = numbers(a); return isError(xs) ? xs : variance(xs, false); },
  'VAR.P': (a) => FUNCTIONS.VARP(a),
  LARGE: ([r, k]) => { const xs = numbers([r]); const n = num(scalar(k)); if (isError(xs)) return xs; if (isError(n)) return n; const s = sorted(xs).reverse(); return s[Math.trunc(n) - 1] ?? err('#NUM!'); },
  SMALL: ([r, k]) => { const xs = numbers([r]); const n = num(scalar(k)); if (isError(xs)) return xs; if (isError(n)) return n; return sorted(xs)[Math.trunc(n) - 1] ?? err('#NUM!'); },
  RANK: ([x, r, order]) => { const v = num(scalar(x)); const xs = numbers([r]); if (isError(v)) return v; if (isError(xs)) return xs; if (!xs.includes(v)) return err('#N/A'); const asc = order != null && !order.missing && num(scalar(order)) !== 0; return 1 + xs.filter((y) => (asc ? y < v : y > v)).length; },
  'RANK.EQ': (a) => FUNCTIONS.RANK(a),
  PERCENTILE: ([r, p]) => { const xs = sorted(numbers([r])); const q = num(scalar(p)); if (isError(q)) return q; if (!xs.length || q < 0 || q > 1) return err('#NUM!'); const at = (xs.length - 1) * q; const lo = Math.floor(at); return xs[lo] + (xs[Math.ceil(at)] - xs[lo]) * (at - lo); },
  'PERCENTILE.INC': (a) => FUNCTIONS.PERCENTILE(a),
  QUARTILE: ([r, q]) => { const n = num(scalar(q)); return isError(n) ? n : FUNCTIONS.PERCENTILE([r, n / 4]); },
  'QUARTILE.INC': (a) => FUNCTIONS.QUARTILE(a),
  SUMPRODUCT: (a) => { const lists = a.map(cells); const n = lists[0].length; if (lists.some((l) => l.length !== n)) return err('#VALUE!'); let s = 0; for (let i = 0; i < n; i++) s += lists.reduce((p, l) => p * (typeof l[i] === 'number' ? l[i] : 0), 1); return s; },
  SUMSQ: (a) => { const xs = numbers(a); return isError(xs) ? xs : xs.reduce((s, x) => s + x * x, 0); },
  ABS: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : Math.abs(n); },
  SIGN: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : Math.sign(n); },
  SQRT: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : n < 0 ? err('#NUM!') : Math.sqrt(n); },
  POWER: ([x, y]) => { const a = num(scalar(x)); const b = num(scalar(y)); return firstError(a, b) ?? (Number.isFinite(a ** b) ? a ** b : err('#NUM!')); },
  EXP: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : Math.exp(n); },
  LN: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : n <= 0 ? err('#NUM!') : Math.log(n); },
  LOG: ([x, b]) => { const n = num(scalar(x)); const base = b == null || b.missing ? 10 : num(scalar(b)); return firstError(n, base) ?? (n <= 0 || base <= 0 || base === 1 ? err('#NUM!') : Math.log(n) / Math.log(base)); },
  LOG10: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : n <= 0 ? err('#NUM!') : Math.log10(n); },
  PI: () => Math.PI,
  INT: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : Math.floor(n); },
  TRUNC: ([x, d]) => { const n = num(scalar(x)); const k = d == null || d.missing ? 0 : num(scalar(d)); return firstError(n, k) ?? roundTo(n, Math.trunc(k), Math.trunc); },
  ROUND: ([x, d]) => { const n = num(scalar(x)); const k = d == null || d.missing ? 0 : num(scalar(d)); return firstError(n, k) ?? roundTo(n, Math.trunc(k)); },
  ROUNDUP: ([x, d]) => { const n = num(scalar(x)); const k = d == null || d.missing ? 0 : num(scalar(d)); return firstError(n, k) ?? Math.sign(n) * roundTo(Math.abs(n), Math.trunc(k), (v) => Math.ceil(v - 1e-9)); },
  ROUNDDOWN: ([x, d]) => { const n = num(scalar(x)); const k = d == null || d.missing ? 0 : num(scalar(d)); return firstError(n, k) ?? Math.sign(n) * roundTo(Math.abs(n), Math.trunc(k), (v) => Math.floor(v + 1e-9)); },
  CEILING: ([x, s]) => { const n = num(scalar(x)); const step = s == null || s.missing ? 1 : num(scalar(s)); return firstError(n, step) ?? (step === 0 ? 0 : Math.ceil(n / step - 1e-9) * step); },
  FLOOR: ([x, s]) => { const n = num(scalar(x)); const step = s == null || s.missing ? 1 : num(scalar(s)); return firstError(n, step) ?? (step === 0 ? err('#DIV/0!') : Math.floor(n / step + 1e-9) * step); },
  MOD: ([x, y]) => { const a = num(scalar(x)); const b = num(scalar(y)); return firstError(a, b) ?? (b === 0 ? err('#DIV/0!') : a - b * Math.floor(a / b)); },
  QUOTIENT: ([x, y]) => { const a = num(scalar(x)); const b = num(scalar(y)); return firstError(a, b) ?? (b === 0 ? err('#DIV/0!') : Math.trunc(a / b)); },
  RAND: () => Math.random(),
  RANDBETWEEN: ([x, y]) => { const a = num(scalar(x)); const b = num(scalar(y)); return firstError(a, b) ?? Math.floor(Math.ceil(a) + Math.random() * (Math.floor(b) - Math.ceil(a) + 1)); },
  // ── logic
  IF: ([c, a, b]) => { const t = bool(scalar(c)); if (isError(t)) return t; return t ? (a == null || a.missing ? 0 : a) : b == null ? false : b.missing ? 0 : b; },
  IFS: (a) => { for (let i = 0; i + 1 < a.length; i += 2) { const t = bool(scalar(a[i])); if (isError(t)) return t; if (t) return a[i + 1]; } return err('#N/A'); },
  IFERROR: ([v, alt]) => (isError(scalar(v)) ? alt : v),
  IFNA: ([v, alt]) => (isError(scalar(v)) && scalar(v).error === '#N/A' ? alt : v),
  AND: (a) => { const vs = flat(a).map(({ v }) => v).filter((v) => !blank(v)).map(bool); return vs.find(isError) ?? (vs.length ? vs.every(Boolean) : err('#VALUE!')); },
  OR: (a) => { const vs = flat(a).map(({ v }) => v).filter((v) => !blank(v)).map(bool); return vs.find(isError) ?? (vs.length ? vs.some(Boolean) : err('#VALUE!')); },
  XOR: (a) => { const vs = flat(a).map(({ v }) => v).filter((v) => !blank(v)).map(bool); return vs.find(isError) ?? vs.filter(Boolean).length % 2 === 1; },
  NOT: ([x]) => { const b = bool(scalar(x)); return isError(b) ? b : !b; },
  TRUE: () => true,
  FALSE: () => false,
  CHOOSE: ([i, ...options]) => { const n = num(scalar(i)); if (isError(n)) return n; return options[Math.trunc(n) - 1] ?? err('#VALUE!'); },
  SWITCH: ([x, ...rest]) => { const v = scalar(x); for (let i = 0; i + 1 < rest.length; i += 2) if (compare(scalar(rest[i]), v) === 0) return rest[i + 1]; return rest.length % 2 ? rest[rest.length - 1] : err('#N/A'); },
  // ── conditional
  SUMIF: ([range, crit, sumRange]) => { const ok = matchAll([[range, crit]]); const vs = cells(sumRange && !sumRange.missing ? sumRange : range); return ok.reduce((s, yes, i) => s + (yes && typeof vs[i] === 'number' ? vs[i] : 0), 0); },
  SUMIFS: ([sumRange, ...rest]) => { const pairs = []; for (let i = 0; i + 1 < rest.length; i += 2) pairs.push([rest[i], rest[i + 1]]); const ok = matchAll(pairs); const vs = cells(sumRange); return ok.reduce((s, yes, i) => s + (yes && typeof vs[i] === 'number' ? vs[i] : 0), 0); },
  COUNTIF: ([range, crit]) => matchAll([[range, crit]]).filter(Boolean).length,
  COUNTIFS: (rest) => { const pairs = []; for (let i = 0; i + 1 < rest.length; i += 2) pairs.push([rest[i], rest[i + 1]]); return matchAll(pairs).filter(Boolean).length; },
  AVERAGEIF: ([range, crit, avgRange]) => { const ok = matchAll([[range, crit]]); const vs = cells(avgRange && !avgRange.missing ? avgRange : range); const xs = vs.filter((v, i) => ok[i] && typeof v === 'number'); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : err('#DIV/0!'); },
  AVERAGEIFS: ([avgRange, ...rest]) => { const pairs = []; for (let i = 0; i + 1 < rest.length; i += 2) pairs.push([rest[i], rest[i + 1]]); const ok = matchAll(pairs); const xs = cells(avgRange).filter((v, i) => ok[i] && typeof v === 'number'); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : err('#DIV/0!'); },
  MAXIFS: ([r, ...rest]) => { const pairs = []; for (let i = 0; i + 1 < rest.length; i += 2) pairs.push([rest[i], rest[i + 1]]); const ok = matchAll(pairs); const xs = cells(r).filter((v, i) => ok[i] && typeof v === 'number'); return xs.length ? maxOf(xs) : 0; },
  MINIFS: ([r, ...rest]) => { const pairs = []; for (let i = 0; i + 1 < rest.length; i += 2) pairs.push([rest[i], rest[i + 1]]); const ok = matchAll(pairs); const xs = cells(r).filter((v, i) => ok[i] && typeof v === 'number'); return xs.length ? minOf(xs) : 0; },
  // ── lookup
  VLOOKUP: ([needle, table, col, approx]) => {
    if (!table?.range) return err('#REF!');
    const n = num(scalar(col)); if (isError(n)) return n;
    const exact = approx != null && !approx.missing && !bool(scalar(approx));
    const i = lookupIndex(scalar(needle), table.values.map((r) => r[0]), exact ? 0 : 1);
    if (i < 0) return err('#N/A');
    const row = table.values[i];
    return n < 1 || n > row.length ? err('#REF!') : row[n - 1] ?? null;
  },
  HLOOKUP: ([needle, table, row, approx]) => {
    if (!table?.range) return err('#REF!');
    const n = num(scalar(row)); if (isError(n)) return n;
    const exact = approx != null && !approx.missing && !bool(scalar(approx));
    const i = lookupIndex(scalar(needle), table.values[0] ?? [], exact ? 0 : 1);
    if (i < 0) return err('#N/A');
    return n < 1 || n > table.values.length ? err('#REF!') : table.values[n - 1][i] ?? null;
  },
  XLOOKUP: ([needle, lookIn, returnIn, notFound]) => {
    const i = lookupIndex(scalar(needle), cells(lookIn), 0);
    if (i < 0) return notFound != null && !notFound.missing ? notFound : err('#N/A');
    return cells(returnIn)[i] ?? null;
  },
  MATCH: ([needle, list, mode]) => { const m = mode == null || mode.missing ? 1 : num(scalar(mode)); if (isError(m)) return m; const i = lookupIndex(scalar(needle), cells(list), Math.sign(m)); return i < 0 ? err('#N/A') : i + 1; },
  // INDEX(B2:D9, 3, 2): a cell; 0 for the row (or column) gives the whole column (or row). The result is a
  // reference (A1:INDEX(…), ROW(INDEX(…))). A union picks its area with the fourth argument.
  INDEX: ([table, row, col, area]) => {
    if (table && table.union) {
      const n = area == null || area.missing ? 1 : num(scalar(area));
      if (isError(n)) return n;
      table = table.areas[Math.trunc(n) - 1];
      if (!table) return err('#REF!');
    }
    if (isError(table)) return table;
    if (!table?.range) return (row == null || row.missing || [0, 1].includes(num(scalar(row)))) && (col == null || col.missing || [0, 1].includes(num(scalar(col)))) ? table : err('#REF!');
    let r = row == null || row.missing ? 0 : num(scalar(row));
    let c = col == null || col.missing ? 0 : num(scalar(col));
    if (isError(r)) return r; if (isError(c)) return c;
    r = Math.trunc(r); c = Math.trunc(c);
    const h = table.values.length;
    const w = table.values[0]?.length ?? 0;
    // One row or one column: the single number is the place along it.
    if (h === 1 && (col == null || col.missing) && w > 1) { c = r; r = 1; }
    if (w === 1 && (col == null || col.missing)) c = 1;
    if (r < 0 || c < 0 || r > h || c > w) return err('#REF!');
    const rows = r ? [r - 1] : Array.from({ length: h }, (_, i) => i);
    const cols = c ? [c - 1] : Array.from({ length: w }, (_, j) => j);
    const values = rows.map((i) => cols.map((j) => table.values[i][j] ?? null));
    if (values.length === 1 && values[0].length === 1 && table.r0 == null) return values[0][0];
    return { range: true, values, ...(table.r0 != null ? { r0: table.r0 + rows[0], c0: table.c0 + cols[0] } : {}), ...(table.sheet ? { sheet: table.sheet } : {}) };
  },
  ROWS: ([r]) => (r?.range ? r.values.length : 1),
  COLUMNS: ([r]) => (r?.range ? r.values[0]?.length ?? 0 : 1),
  ROW: ([r], ctx) => (r?.range ? r.r0 + 1 : r?.ref ? r.ref.r + 1 : ctx.r + 1),
  COLUMN: ([r], ctx) => (r?.range ? r.c0 + 1 : r?.ref ? r.ref.c + 1 : ctx.c + 1),
  // ── text
  LEN: ([x]) => { const s = text(scalar(x)); return isError(s) ? s : [...s].length; },
  LEFT: ([x, n]) => { const s = text(scalar(x)); const k = n == null || n.missing ? 1 : num(scalar(n)); return firstError(s, k) ?? [...s].slice(0, Math.max(0, k)).join(''); },
  RIGHT: ([x, n]) => { const s = text(scalar(x)); const k = n == null || n.missing ? 1 : num(scalar(n)); return firstError(s, k) ?? (k <= 0 ? '' : [...s].slice(-k).join('')); },
  MID: ([x, start, n]) => { const s = text(scalar(x)); const a = num(scalar(start)); const k = num(scalar(n)); return firstError(s, a, k) ?? [...s].slice(a - 1, a - 1 + k).join(''); },
  UPPER: ([x]) => { const s = text(scalar(x)); return isError(s) ? s : s.toUpperCase(); },
  LOWER: ([x]) => { const s = text(scalar(x)); return isError(s) ? s : s.toLowerCase(); },
  PROPER: ([x]) => { const s = text(scalar(x)); return isError(s) ? s : s.toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()); },
  TRIM: ([x]) => { const s = text(scalar(x)); return isError(s) ? s : s.trim().replace(/ {2,}/g, ' '); },
  CONCAT: (a) => { const parts = flat(a).map(({ v }) => text(v)); return parts.find(isError) ?? parts.join(''); },
  CONCATENATE: (a) => FUNCTIONS.CONCAT(a),
  TEXTJOIN: ([sep, skip, ...a]) => { const d = text(scalar(sep)); const s = bool(scalar(skip)); const parts = flat(a).map(({ v }) => v).filter((v) => !(s && blank(v))).map(text); return parts.find(isError) ?? parts.join(d); },
  SUBSTITUTE: ([x, from, to, which]) => {
    const s = text(scalar(x)); const f = text(scalar(from)); const r = text(scalar(to));
    const e = firstError(s, f, r); if (e) return e;
    if (!f) return s;
    if (which == null || which.missing) return s.split(f).join(r);
    const n = num(scalar(which)); let k = 0;
    return s.replace(new RegExp(f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), (m) => (++k === n ? r : m));
  },
  REPLACE: ([x, start, n, to]) => { const s = [...text(scalar(x))]; const a = num(scalar(start)); const k = num(scalar(n)); const r = text(scalar(to)); return firstError(a, k, r) ?? [...s.slice(0, a - 1), r, ...s.slice(a - 1 + k)].join(''); },
  FIND: ([needle, hay, start]) => { const s = text(scalar(hay)); const f = text(scalar(needle)); const a = start == null || start.missing ? 1 : num(scalar(start)); const i = s.indexOf(f, a - 1); return i < 0 ? err('#VALUE!') : i + 1; },
  SEARCH: ([needle, hay, start]) => { const s = text(scalar(hay)).toLowerCase(); const a = start == null || start.missing ? 1 : num(scalar(start)); const test = criterion(`${text(scalar(needle))}*`); for (let i = a - 1; i < s.length; i++) if (test(s.slice(i))) return i + 1; return err('#VALUE!'); },
  REPT: ([x, n]) => { const s = text(scalar(x)); const k = num(scalar(n)); return firstError(s, k) ?? s.repeat(Math.max(0, Math.trunc(k))); },
  EXACT: ([a, b]) => text(scalar(a)) === text(scalar(b)),
  VALUE: ([x]) => num(scalar(x)),
  TEXT: ([x, fmt]) => {
    const v = scalar(x); const f = text(scalar(fmt));
    const n = num(v);
    if (isError(n)) return text(v);
    if (/[ymd]/i.test(f)) { const d = toDate(v); if (!d) return text(v); const p = (k) => String(k).padStart(2, '0'); return f.replace(/yyyy/gi, d.getUTCFullYear()).replace(/yy/gi, String(d.getUTCFullYear()).slice(2)).replace(/mm/gi, p(d.getUTCMonth() + 1)).replace(/dd/gi, p(d.getUTCDate())); }
    const percent = f.includes('%');
    const decimals = (/\.(0+)/.exec(f)?.[1].length) ?? 0;
    const grouped = f.includes(',');
    const value = percent ? n * 100 : n;
    const body = value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouped });
    return `${f.match(/^[^#0.,%]*/)[0]}${body}${percent ? '%' : ''}`;
  },
  CHAR: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : String.fromCharCode(n); },
  CODE: ([x]) => { const s = text(scalar(x)); return isError(s) ? s : s ? s.charCodeAt(0) : err('#VALUE!'); },
  // ── information
  ISNUMBER: ([x]) => typeof scalar(x) === 'number',
  ISTEXT: ([x]) => typeof scalar(x) === 'string' && scalar(x) !== '',
  ISBLANK: ([x]) => blank(scalar(x)),
  ISERROR: ([x]) => isError(scalar(x)),
  ISERR: ([x]) => isError(scalar(x)) && scalar(x).error !== '#N/A',
  ISNA: ([x]) => isError(scalar(x)) && scalar(x).error === '#N/A',
  ISEVEN: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : Math.trunc(n) % 2 === 0; },
  ISODD: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : Math.abs(Math.trunc(n) % 2) === 1; },
  NA: () => err('#N/A'),
  // ── dates (dates are "2024-03-01" text in this program's tables; numbers are spreadsheet serial days)
  TODAY: () => isoDate(new Date()),
  NOW: () => { const d = new Date(); return `${isoDate(new Date(d.getTime() - d.getTimezoneOffset() * 60000))} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; },
  DATE: ([y, m, d]) => { const a = num(scalar(y)); const b = num(scalar(m)); const c = num(scalar(d)); return firstError(a, b, c) ?? isoDate(new Date(Date.UTC(a, b - 1, c))); },
  YEAR: ([x]) => { const d = toDate(scalar(x)); return d ? d.getUTCFullYear() : err('#VALUE!'); },
  MONTH: ([x]) => { const d = toDate(scalar(x)); return d ? d.getUTCMonth() + 1 : err('#VALUE!'); },
  DAY: ([x]) => { const d = toDate(scalar(x)); return d ? d.getUTCDate() : err('#VALUE!'); },
  WEEKDAY: ([x]) => { const d = toDate(scalar(x)); return d ? d.getUTCDay() + 1 : err('#VALUE!'); },
  DAYS: ([a, b]) => { const x = toDate(scalar(a)); const y = toDate(scalar(b)); return x && y ? Math.round((x - y) / 86400000) : err('#VALUE!'); },
  EDATE: ([x, n]) => { const d = toDate(scalar(x)); const k = num(scalar(n)); if (!d || isError(k)) return err('#VALUE!'); d.setUTCMonth(d.getUTCMonth() + k); return isoDate(d); },
  // ── more math and trigonometry
  SIN: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : Math.sin(n); },
  COS: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : Math.cos(n); },
  TAN: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : Math.tan(n); },
  ASIN: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : Math.abs(n) > 1 ? err('#NUM!') : Math.asin(n); },
  ACOS: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : Math.abs(n) > 1 ? err('#NUM!') : Math.acos(n); },
  ATAN: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : Math.atan(n); },
  ATAN2: ([x, y]) => { const a = num(scalar(x)); const b = num(scalar(y)); return firstError(a, b) ?? (a === 0 && b === 0 ? err('#DIV/0!') : Math.atan2(b, a)); },
  SINH: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : Math.sinh(n); },
  COSH: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : Math.cosh(n); },
  TANH: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : Math.tanh(n); },
  RADIANS: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : (n * Math.PI) / 180; },
  DEGREES: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : (n * 180) / Math.PI; },
  FACT: ([x]) => { const n = num(scalar(x)); if (isError(n)) return n; if (n < 0) return err('#NUM!'); let f = 1; for (let i = 2; i <= Math.trunc(n); i++) f *= i; return f; },
  COMBIN: ([x, y]) => { const n = Math.trunc(num(scalar(x))); const k = Math.trunc(num(scalar(y))); if (Number.isNaN(n) || Number.isNaN(k)) return err('#VALUE!'); if (k < 0 || n < k) return err('#NUM!'); let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return Math.round(r); },
  PERMUT: ([x, y]) => { const n = Math.trunc(num(scalar(x))); const k = Math.trunc(num(scalar(y))); if (Number.isNaN(n) || Number.isNaN(k)) return err('#VALUE!'); if (k < 0 || n < k) return err('#NUM!'); let r = 1; for (let i = 0; i < k; i++) r *= n - i; return r; },
  GCD: (a) => { const xs = numbers(a); if (isError(xs)) return xs; const g = (p, q) => (q ? g(q, p % q) : p); return xs.map((x) => Math.trunc(Math.abs(x))).reduce((p, q) => g(p, q), 0); },
  LCM: (a) => { const xs = numbers(a); if (isError(xs)) return xs; const g = (p, q) => (q ? g(q, p % q) : p); return xs.map((x) => Math.trunc(Math.abs(x))).reduce((p, q) => (p && q ? (p * q) / g(p, q) : 0), 1); },
  EVEN: ([x]) => { const n = num(scalar(x)); if (isError(n)) return n; const m = Math.ceil(Math.abs(n) / 2) * 2; return n < 0 ? -m : m; },
  ODD: ([x]) => { const n = num(scalar(x)); if (isError(n)) return n; let m = Math.ceil(Math.abs(n)); if (m % 2 === 0) m += 1; return n < 0 ? -m : m; },
  MROUND: ([x, m]) => { const n = num(scalar(x)); const k = num(scalar(m)); return firstError(n, k) ?? (k === 0 ? 0 : Math.sign(n) !== Math.sign(k) && n !== 0 ? err('#NUM!') : Math.round(n / k + 1e-12) * k); },
  'CEILING.MATH': ([x, s]) => FUNCTIONS.CEILING([x, s ?? 1]),
  'FLOOR.MATH': ([x, s]) => FUNCTIONS.FLOOR([x, s ?? 1]),
  SUMX2PY2: ([a, b]) => { const x = cells(a); const y = cells(b); if (x.length !== y.length) return err('#N/A'); let s = 0; for (let i = 0; i < x.length; i++) if (typeof x[i] === 'number' && typeof y[i] === 'number') s += x[i] ** 2 + y[i] ** 2; return s; },
  SUBTOTAL: ([which, ...refs], ctx) => {
    const k = num(scalar(which)); if (isError(k)) return k;
    const id = Math.trunc(k) % 100;
    const fn = { 1: 'AVERAGE', 2: 'COUNT', 3: 'COUNTA', 4: 'MAX', 5: 'MIN', 6: 'PRODUCT', 7: 'STDEV', 8: 'STDEVP', 9: 'SUM', 10: 'VAR', 11: 'VARP' }[id];
    if (!fn) return err('#VALUE!');
    // Cells that are themselves SUBTOTALs are left out (nested subtotals are not counted twice).
    const own = (r, c) => /^=\s*SUBTOTAL\s*\(/i.test(ctx.formulaAt?.(r, c) ?? '');
    const kept = refs.map((a) => (a && a.range ? { ...a, values: a.values.map((row, i) => row.map((v, j) => (own(a.r0 + i, a.c0 + j) ? null : v))) } : a));
    return FUNCTIONS[fn](kept);
  },
  // ── more statistics
  AVERAGEA: (a) => { const xs = flat(a).filter(({ v }) => !blank(v)).map(({ v }) => (typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : String(v).toUpperCase() === 'TRUE' ? 1 : 0)); return xs.length ? xs.reduce((p, q) => p + q, 0) / xs.length : err('#DIV/0!'); },
  MAXA: (a) => { const xs = flat(a).filter(({ v }) => !blank(v)).map(({ v }) => (typeof v === 'number' ? v : String(v).toUpperCase() === 'TRUE' ? 1 : 0)); return xs.length ? maxOf(xs) : 0; },
  MINA: (a) => { const xs = flat(a).filter(({ v }) => !blank(v)).map(({ v }) => (typeof v === 'number' ? v : String(v).toUpperCase() === 'TRUE' ? 1 : 0)); return xs.length ? minOf(xs) : 0; },
  GEOMEAN: (a) => { const xs = numbers(a); if (isError(xs)) return xs; if (!xs.length || xs.some((x) => x <= 0)) return err('#NUM!'); return Math.exp(xs.reduce((s, x) => s + Math.log(x), 0) / xs.length); },
  HARMEAN: (a) => { const xs = numbers(a); if (isError(xs)) return xs; if (!xs.length || xs.some((x) => x <= 0)) return err('#NUM!'); return xs.length / xs.reduce((s, x) => s + 1 / x, 0); },
  AVEDEV: (a) => { const xs = numbers(a); if (isError(xs)) return xs; if (!xs.length) return err('#NUM!'); const m = xs.reduce((p, q) => p + q, 0) / xs.length; return xs.reduce((s, x) => s + Math.abs(x - m), 0) / xs.length; },
  DEVSQ: (a) => { const xs = numbers(a); if (isError(xs)) return xs; if (!xs.length) return err('#NUM!'); const m = xs.reduce((p, q) => p + q, 0) / xs.length; return xs.reduce((s, x) => s + (x - m) ** 2, 0); },
  TRIMMEAN: ([r, p]) => { const xs = sorted(numbers([r])); const q = num(scalar(p)); if (isError(q)) return q; if (!xs.length || q < 0 || q >= 1) return err('#NUM!'); const cut = Math.floor((xs.length * q) / 2); const kept = xs.slice(cut, xs.length - cut); return kept.reduce((s, x) => s + x, 0) / kept.length; },
  'MODE.SNGL': (a) => FUNCTIONS.MODE(a),
  'RANK.AVG': ([x, r, order]) => { const v = num(scalar(x)); const xs = numbers([r]); if (isError(v)) return v; if (isError(xs)) return xs; const same = xs.filter((y) => y === v).length; if (!same) return err('#N/A'); const asc = order != null && !order.missing && num(scalar(order)) !== 0; const before = xs.filter((y) => (asc ? y < v : y > v)).length; return before + (same + 1) / 2; },
  'PERCENTRANK.INC': ([r, x]) => { const xs = sorted(numbers([r])); const v = num(scalar(x)); if (isError(v)) return v; if (!xs.length || v < xs[0] || v > xs[xs.length - 1]) return err('#N/A'); if (xs.length === 1) return 1; let i = 0; while (i < xs.length - 1 && xs[i + 1] <= v) i++; const frac = xs[i + 1] != null && xs[i + 1] !== xs[i] ? (v - xs[i]) / (xs[i + 1] - xs[i]) : 0; return Math.floor(((i + frac) / (xs.length - 1)) * 1000) / 1000; },
  PERCENTRANK: (a) => FUNCTIONS['PERCENTRANK.INC'](a),
  STANDARDIZE: ([x, m, s]) => { const a = num(scalar(x)); const b = num(scalar(m)); const c = num(scalar(s)); return firstError(a, b, c) ?? (c <= 0 ? err('#NUM!') : (a - b) / c); },
  CORREL: ([a, b]) => pairStats(a, b, (p) => p.r),
  PEARSON: ([a, b]) => pairStats(a, b, (p) => p.r),
  RSQ: ([a, b]) => pairStats(a, b, (p) => p.r * p.r),
  SLOPE: ([y, x]) => pairStats(x, y, (p) => p.slope),
  INTERCEPT: ([y, x]) => pairStats(x, y, (p) => p.intercept),
  FORECAST: ([x, y, xs]) => { const v = num(scalar(x)); if (isError(v)) return v; return pairStats(xs, y, (p) => p.intercept + p.slope * v); },
  'FORECAST.LINEAR': (a) => FUNCTIONS.FORECAST(a),
  'COVARIANCE.P': ([a, b]) => pairStats(a, b, (p) => p.cov / p.n),
  'COVARIANCE.S': ([a, b]) => pairStats(a, b, (p) => (p.n < 2 ? err('#DIV/0!') : p.cov / (p.n - 1))),
  COVAR: ([a, b]) => pairStats(a, b, (p) => p.cov / p.n),
  'NORM.S.DIST': ([z, cum]) => { const v = num(scalar(z)); if (isError(v)) return v; return bool(scalar(cum ?? true)) ? normCdf(v) : Math.exp(-v * v / 2) / Math.sqrt(2 * Math.PI); },
  'NORM.DIST': ([x, m, s, cum]) => { const a = num(scalar(x)); const b = num(scalar(m)); const c = num(scalar(s)); const e = firstError(a, b, c); if (e) return e; if (c <= 0) return err('#NUM!'); const z = (a - b) / c; return bool(scalar(cum ?? true)) ? normCdf(z) : Math.exp(-z * z / 2) / (c * Math.sqrt(2 * Math.PI)); },
  'NORM.S.INV': ([p]) => { const q = num(scalar(p)); if (isError(q)) return q; return q <= 0 || q >= 1 ? err('#NUM!') : normInv(q); },
  'NORM.INV': ([p, m, s]) => { const q = num(scalar(p)); const b = num(scalar(m)); const c = num(scalar(s)); const e = firstError(q, b, c); if (e) return e; return q <= 0 || q >= 1 || c <= 0 ? err('#NUM!') : b + c * normInv(q); },
  NORMDIST: (a) => FUNCTIONS['NORM.DIST'](a),
  NORMINV: (a) => FUNCTIONS['NORM.INV'](a),
  // ── financial
  PMT: ([rate, n, pv, fv, type]) => { const r = num(scalar(rate)); const k = num(scalar(n)); const p = num(scalar(pv)); const f = opt(fv, 0); const t = opt(type, 0); const e = firstError(r, k, p, f, t); if (e) return e; if (k === 0) return err('#NUM!'); if (r === 0) return -(p + f) / k; const g = (1 + r) ** k; return -(r * (p * g + f)) / ((1 + r * t) * (g - 1)); },
  IPMT: ([rate, per, n, pv, fv, type]) => { const r = num(scalar(rate)); const i = num(scalar(per)); const k = num(scalar(n)); const p = num(scalar(pv)); const f = opt(fv, 0); const t = opt(type, 0); const e = firstError(r, i, k, p, f, t); if (e) return e; if (i < 1 || i > k) return err('#NUM!'); const pmt = FUNCTIONS.PMT([r, k, p, f, t]); if (t === 1) return i === 1 ? 0 : (fvOf(r, i - 2, pmt, p, 1) - pmt) * r; return fvOf(r, i - 1, pmt, p, 0) * r; },
  PPMT: ([rate, per, n, pv, fv, type]) => { const pmt = FUNCTIONS.PMT([rate, n, pv, fv, type]); const ip = FUNCTIONS.IPMT([rate, per, n, pv, fv, type]); return firstError(pmt, ip) ?? pmt - ip; },
  PV: ([rate, n, pmt, fv, type]) => { const r = num(scalar(rate)); const k = num(scalar(n)); const p = opt(pmt, 0); const f = opt(fv, 0); const t = opt(type, 0); const e = firstError(r, k, p, f, t); if (e) return e; if (r === 0) return -(f + p * k); const g = (1 + r) ** k; return -(f + p * (1 + r * t) * ((g - 1) / r)) / g; },
  FV: ([rate, n, pmt, pv, type]) => { const r = num(scalar(rate)); const k = num(scalar(n)); const p = opt(pmt, 0); const v = opt(pv, 0); const t = opt(type, 0); const e = firstError(r, k, p, v, t); if (e) return e; return fvOf(r, k, p, v, t); },
  NPER: ([rate, pmt, pv, fv, type]) => { const r = num(scalar(rate)); const p = num(scalar(pmt)); const v = num(scalar(pv)); const f = opt(fv, 0); const t = opt(type, 0); const e = firstError(r, p, v, f, t); if (e) return e; if (r === 0) return p === 0 ? err('#NUM!') : -(v + f) / p; const a = p * (1 + r * t) / r; const x = (a - f) / (a + v); return x <= 0 ? err('#NUM!') : Math.log(x) / Math.log(1 + r); },
  RATE: ([n, pmt, pv, fv, type, guess]) => { const k = num(scalar(n)); const p = num(scalar(pmt)); const v = num(scalar(pv)); const f = opt(fv, 0); const t = opt(type, 0); let r = opt(guess, 0.1); const e = firstError(k, p, v, f, t, r); if (e) return e; const h = (q) => fvOf(q, k, p, v, t) - f; for (let i = 0; i < 100; i++) { const y = h(r); const d = (h(r + 1e-7) - y) / 1e-7; if (!d) break; const next = r - y / d; if (!Number.isFinite(next)) break; if (Math.abs(next - r) < 1e-12) return next; r = next; } return Math.abs(h(r)) < 1e-6 ? r : err('#NUM!'); },
  NPV: ([rate, ...flows]) => { const r = num(scalar(rate)); if (isError(r)) return r; const xs = numbers(flows); if (isError(xs)) return xs; return xs.reduce((s, x, i) => s + x / (1 + r) ** (i + 1), 0); },
  IRR: ([flows, guess]) => { const xs = numbers([flows]); if (isError(xs)) return xs; let r = opt(guess, 0.1); if (isError(r)) return r; const npv = (q) => xs.reduce((s, x, i) => s + x / (1 + q) ** i, 0); for (let i = 0; i < 200; i++) { const y = npv(r); const d = (npv(r + 1e-7) - y) / 1e-7; if (!d) break; const next = r - y / d; if (!Number.isFinite(next)) break; if (Math.abs(next - r) < 1e-12) return next; r = next; } return Math.abs(npv(r)) < 1e-6 ? r : err('#NUM!'); },
  SLN: ([cost, salvage, life]) => { const a = num(scalar(cost)); const b = num(scalar(salvage)); const c = num(scalar(life)); return firstError(a, b, c) ?? (c === 0 ? err('#DIV/0!') : (a - b) / c); },
  SYD: ([cost, salvage, life, per]) => { const a = num(scalar(cost)); const b = num(scalar(salvage)); const c = num(scalar(life)); const p = num(scalar(per)); return firstError(a, b, c, p) ?? (c <= 0 || p <= 0 || p > c ? err('#NUM!') : ((a - b) * (c - p + 1) * 2) / (c * (c + 1))); },
  // ── more dates and times
  TIME: ([h, m, sec]) => { const a = num(scalar(h)); const b = num(scalar(m)); const c = num(scalar(sec)); const e = firstError(a, b, c); if (e) return e; return timeText(((a * 3600 + b * 60 + c) % 86400 + 86400) % 86400); },
  HOUR: ([x]) => { const t = secondsOf(scalar(x)); return t == null ? err('#VALUE!') : Math.floor(t / 3600) % 24; },
  MINUTE: ([x]) => { const t = secondsOf(scalar(x)); return t == null ? err('#VALUE!') : Math.floor(t / 60) % 60; },
  SECOND: ([x]) => { const t = secondsOf(scalar(x)); return t == null ? err('#VALUE!') : Math.round(t) % 60; },
  TIMEVALUE: ([x]) => { const t = secondsOf(scalar(x)); return t == null ? err('#VALUE!') : t / 86400; },
  DATEVALUE: ([x]) => { const d = toDate(scalar(x)); return d ? Math.round(d.getTime() / 86400000) + 25569 : err('#VALUE!'); },
  EOMONTH: ([x, n]) => { const d = toDate(scalar(x)); const k = num(scalar(n)); if (!d || isError(k)) return err('#VALUE!'); return isoDate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + Math.trunc(k) + 1, 0))); },
  WEEKNUM: ([x, type]) => { const d = toDate(scalar(x)); if (!d) return err('#VALUE!'); const start = opt(type, 1) === 2 ? 1 : 0; const jan1 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1)); const offset = (jan1.getUTCDay() - start + 7) % 7; return Math.floor((Math.round((d - jan1) / 86400000) + offset) / 7) + 1; },
  ISOWEEKNUM: ([x]) => { const d = toDate(scalar(x)); if (!d) return err('#VALUE!'); const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y0) / 86400000 + 1) / 7); },
  NETWORKDAYS: ([a, b, holidays]) => { const x = toDate(scalar(a)); const y = toDate(scalar(b)); if (!x || !y) return err('#VALUE!'); const off = holidaySet(holidays); const step = x <= y ? 1 : -1; let n = 0; for (let t = x.getTime(); step > 0 ? t <= y.getTime() : t >= y.getTime(); t += step * 86400000) { const d = new Date(t); if (d.getUTCDay() % 6 !== 0 && !off.has(isoDate(d))) n++; } return n * step; },
  WORKDAY: ([a, n, holidays]) => { const x = toDate(scalar(a)); const k = num(scalar(n)); if (!x || isError(k)) return err('#VALUE!'); const off = holidaySet(holidays); const step = k >= 0 ? 1 : -1; let left = Math.abs(Math.trunc(k)); const d = new Date(x.getTime()); while (left > 0) { d.setUTCDate(d.getUTCDate() + step); if (d.getUTCDay() % 6 !== 0 && !off.has(isoDate(d))) left--; } return isoDate(d); },
  DATEDIF: ([a, b, unit]) => { const x = toDate(scalar(a)); const y = toDate(scalar(b)); const u = text(scalar(unit)).toUpperCase(); if (!x || !y) return err('#VALUE!'); if (x > y) return err('#NUM!'); const months = (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + y.getUTCMonth() - x.getUTCMonth() - (y.getUTCDate() < x.getUTCDate() ? 1 : 0); if (u === 'D') return Math.round((y - x) / 86400000); if (u === 'M') return months; if (u === 'Y') return Math.floor(months / 12); if (u === 'YM') return months % 12; if (u === 'MD') { let dd = y.getUTCDate() - x.getUTCDate(); if (dd < 0) dd += new Date(Date.UTC(y.getUTCFullYear(), y.getUTCMonth(), 0)).getUTCDate(); return dd; } if (u === 'YD') { const z = new Date(Date.UTC(y.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate())); if (z > y) z.setUTCFullYear(z.getUTCFullYear() - 1); return Math.round((y - z) / 86400000); } return err('#NUM!'); },
  YEARFRAC: ([a, b]) => { const x = toDate(scalar(a)); const y = toDate(scalar(b)); if (!x || !y) return err('#VALUE!'); return Math.abs(y - x) / 86400000 / 365.25; },
  // ── more text
  CLEAN: ([x]) => { const s = text(scalar(x)); return isError(s) ? s : s.replace(/[\u0000-\u001f]/g, ''); },
  T: ([x]) => { const v = scalar(x); return typeof v === 'string' ? v : ''; },
  N: ([x]) => { const v = scalar(x); return typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : isError(v) ? v : 0; },
  FIXED: ([x, d, noCommas]) => { const n = num(scalar(x)); const k = opt(d, 2); if (isError(n) || isError(k)) return firstError(n, k); const v = roundTo(n, Math.trunc(k)); return v.toLocaleString('en-US', { minimumFractionDigits: Math.max(0, k), maximumFractionDigits: Math.max(0, k), useGrouping: !(noCommas && !noCommas.missing && bool(scalar(noCommas))) }); },
  DOLLAR: ([x, d]) => { const n = num(scalar(x)); const k = opt(d, 2); if (isError(n) || isError(k)) return firstError(n, k); const body = Math.abs(roundTo(n, Math.trunc(k))).toLocaleString('en-US', { minimumFractionDigits: Math.max(0, k), maximumFractionDigits: Math.max(0, k) }); return n < 0 ? '($' + body + ')' : '$' + body; },
  NUMBERVALUE: ([x]) => { const s = text(scalar(x)); if (isError(s)) return s; const n = parseNumber(s); return n == null ? err('#VALUE!') : n; },
  UNICHAR: ([x]) => { const n = num(scalar(x)); return isError(n) ? n : n < 1 ? err('#VALUE!') : String.fromCodePoint(Math.trunc(n)); },
  UNICODE: ([x]) => { const s = text(scalar(x)); return isError(s) ? s : s ? s.codePointAt(0) : err('#VALUE!'); },
  TEXTBEFORE: ([x, d, k]) => { const s = text(scalar(x)); const sep = text(scalar(d)); const n = opt(k, 1); const e = firstError(s, sep, n); if (e) return e; const parts = s.split(sep); if (parts.length - 1 < Math.abs(n)) return err('#N/A'); return n > 0 ? parts.slice(0, n).join(sep) : parts.slice(0, parts.length + n).join(sep); },
  TEXTAFTER: ([x, d, k]) => { const s = text(scalar(x)); const sep = text(scalar(d)); const n = opt(k, 1); const e = firstError(s, sep, n); if (e) return e; const parts = s.split(sep); if (parts.length - 1 < Math.abs(n)) return err('#N/A'); return n > 0 ? parts.slice(n).join(sep) : parts.slice(parts.length + n).join(sep); },
  // ── more information
  ISLOGICAL: ([x]) => { const v = scalar(x); return typeof v === 'boolean' || (typeof v === 'string' && /^(TRUE|FALSE)$/.test(v)); },
  ISNONTEXT: ([x]) => typeof scalar(x) !== 'string' || scalar(x) === '',
  ISFORMULA: ([r], ctx) => Boolean(r?.range && ctx.formulaAt?.(r.r0, r.c0)),
  TYPE: ([x]) => { if (x && x.range && (x.values.length > 1 || x.values[0]?.length > 1)) return 64; const v = scalar(x); return isError(v) ? 16 : typeof v === 'number' || blank(v) ? 1 : typeof v === 'boolean' || /^(TRUE|FALSE)$/.test(String(v)) ? 4 : 2; },
  'ERROR.TYPE': ([x]) => { const v = scalar(x); return isError(v) ? ERRORS.indexOf(v.error) + 1 || err('#N/A') : err('#N/A'); },
  // ── more lookup and reference
  LOOKUP: ([needle, list, result]) => { const i = lookupIndex(scalar(needle), cells(list), 1); if (i < 0) return err('#N/A'); return cells(result && !result.missing ? result : list)[i] ?? null; },
  XMATCH: ([needle, list, mode]) => { const m = opt(mode, 0); if (isError(m)) return m; const i = lookupIndex(scalar(needle), cells(list), 0); if (i >= 0 || m === 0) return i < 0 ? err('#N/A') : i + 1; const xs = cells(list); let best = -1; xs.forEach((v, k) => { if (blank(v)) return; const d = compare(v, scalar(needle)); if (m < 0 ? d < 0 && (best < 0 || compare(v, xs[best]) > 0) : d > 0 && (best < 0 || compare(v, xs[best]) < 0)) best = k; }); return best < 0 ? err('#N/A') : best + 1; },
  ADDRESS: ([row, col, abs]) => { const r = num(scalar(row)); const c = num(scalar(col)); const a = opt(abs, 1); const e = firstError(r, c, a); if (e) return e; if (r < 1 || c < 1) return err('#VALUE!'); const L = columnLetter(c - 1); return a === 4 ? L + r : a === 2 ? L + '$' + r : a === 3 ? '$' + L + r : '$' + L + '$' + r; },
  INDIRECT: ([ref, a1], ctx) => {
    const t = text(scalar(ref)); if (isError(t)) return t;
    // "Sheet2!B3", "'My data'!A1:C9"; R1C1 text ("R3C2") when the second argument is FALSE.
    const m = /^\s*(?:'((?:[^']|'')+)'|([^!'"]+))!(.+)$/.exec(t);
    const sheet = m ? (m[1] ?? m[2]).replace(/''/g, "'") : null;
    const addr = (m ? m[3] : t).replace(/\$/g, '').trim();
    let box = a1 != null && !a1.missing && bool(scalar(a1)) === false ? r1c1Box(addr, ctx) : parseRange(addr);
    if (!box && !sheet) { const n = nameNode(addr.toUpperCase()); if (n?.k === 'range') { box = n; if (n.sheet) return rangeValue(n, ctx, n.sheet); } }
    if (!box) return err('#REF!');
    return rangeValue(box, ctx, sheet);
  },
  OFFSET: ([ref, rows, cols, h, w], ctx) => { if (!ref?.range) return err('#VALUE!'); const dr = num(scalar(rows)); const dc = num(scalar(cols)); const e = firstError(dr, dc); if (e) return e; const height = opt(h, ref.values.length); const width = opt(w, ref.values[0]?.length ?? 1); const r0 = ref.r0 + Math.trunc(dr); const c0 = ref.c0 + Math.trunc(dc); if (r0 < 0 || c0 < 0 || height < 1 || width < 1) return err('#REF!'); return rangeValue({ r0, c0, r1: r0 + height - 1, c1: c0 + width - 1 }, ctx, ref.sheet); },
  TRANSPOSE: ([r]) => { if (!r?.range) return r; const v = r.values; return { range: true, values: (v[0] ?? []).map((_, j) => v.map((row) => row[j])), r0: r.r0, c0: r.c0 }; },
  HYPERLINK: ([link, label]) => (label != null && !label.missing ? scalar(label) : scalar(link)),
  CHOOSEROWS: ([r, ...ks]) => { if (!r?.range) return err('#VALUE!'); const rows = ks.map((k) => r.values[Math.trunc(num(scalar(k))) - 1]); return rows.some((x) => !x) ? err('#VALUE!') : { range: true, values: rows, r0: r.r0, c0: r.c0 }; },
  // ── dynamic arrays (the result spills over the cells beside and below)
  FILTER: ([a, include, ifEmpty]) => {
    const m = grid(a);
    const inc = grid(include);
    if (isError(m) || isError(inc)) return isError(m) ? m : inc;
    const byRow = inc.length === m.length && inc[0].length === 1;
    const byCol = inc.length === 1 && inc[0].length === m[0].length;
    if (!byRow && !byCol) return err('#VALUE!');
    const keep = (byRow ? inc.map((r) => r[0]) : inc[0]).map((v) => (isError(v) ? v : bool(v)));
    const bad = keep.find(isError);
    if (bad) return bad;
    const out = byRow ? m.filter((_, i) => keep[i] === true) : m.map((row) => row.filter((_, j) => keep[j] === true));
    if (!out.length || !out[0].length) return ifEmpty && !ifEmpty.missing ? ifEmpty : err('#CALC!');
    return arrayOf(out);
  },
  UNIQUE: ([a, byCol, once]) => {
    const m = grid(a);
    if (isError(m)) return m;
    const cols = optBool(byCol);
    const exactlyOnce = optBool(once);
    const lines = cols ? transpose(m) : m;
    const keyOf = (line) => JSON.stringify(line.map((v) => (typeof v === 'string' ? v.toLowerCase() : isError(v) ? v.error : v)));
    const counts = new Map();
    for (const line of lines) counts.set(keyOf(line), (counts.get(keyOf(line)) ?? 0) + 1);
    const seen = new Set();
    const out = [];
    for (const line of lines) { const k = keyOf(line); if (seen.has(k) || (exactlyOnce && counts.get(k) > 1)) continue; seen.add(k); out.push(line); }
    if (!out.length) return err('#CALC!');
    return arrayOf(cols ? transpose(out) : out);
  },
  SORT: ([a, index, order, byCol]) => {
    const m = grid(a);
    if (isError(m)) return m;
    const cols = optBool(byCol);
    const lines = cols ? transpose(m) : m;
    const k = opt(index, 1);
    const dir = opt(order, 1);
    const e = firstError(k, dir);
    if (e) return e;
    if (k < 1 || k > (lines[0]?.length ?? 0) || ![1, -1].includes(dir)) return err('#VALUE!');
    const sorted = lines.map((line, i) => ({ line, i })).sort((x, y) => dir * sortCompare(x.line[k - 1], y.line[k - 1]) || x.i - y.i).map((x) => x.line);
    return arrayOf(cols ? transpose(sorted) : sorted);
  },
  SORTBY: ([a, ...pairs]) => {
    const m = grid(a);
    if (isError(m)) return m;
    const keys = [];
    for (let i = 0; i < pairs.length; i += 2) {
      const by = grid(pairs[i]);
      if (isError(by)) return by;
      const dir = opt(pairs[i + 1], 1);
      if (isError(dir) || ![1, -1].includes(dir)) return err('#VALUE!');
      const list = by.length === m.length && by[0].length === 1 ? by.map((r) => r[0]) : by.length === 1 && by[0].length === m.length ? by[0] : null;
      if (!list) return err('#VALUE!');
      keys.push({ list, dir });
    }
    if (!keys.length) return err('#VALUE!');
    const order = m.map((_, i) => i).sort((x, y) => { for (const { list, dir } of keys) { const d = sortCompare(list[x], list[y]); if (d) return dir * d; } return x - y; });
    return arrayOf(order.map((i) => m[i]));
  },
  SEQUENCE: ([rows, cols, start, step]) => {
    const h = opt(rows, 1);
    const w = opt(cols, 1);
    const s = opt(start, 1);
    const d = opt(step, 1);
    const e = firstError(h, w, s, d);
    if (e) return e;
    if (h < 1 || w < 1) return err('#CALC!');
    if (h * w > 1048576) return err('#NUM!');
    return arrayOf(Array.from({ length: Math.trunc(h) }, (_, i) => Array.from({ length: Math.trunc(w) }, (_, j) => s + (i * Math.trunc(w) + j) * d)));
  },
  RANDARRAY: ([rows, cols, lo, hi, whole]) => {
    const h = opt(rows, 1);
    const w = opt(cols, 1);
    const a = opt(lo, 0);
    const b = opt(hi, 1);
    const e = firstError(h, w, a, b);
    if (e) return e;
    if (h < 1 || w < 1 || b < a) return err('#VALUE!');
    const int = optBool(whole);
    return arrayOf(Array.from({ length: Math.trunc(h) }, () => Array.from({ length: Math.trunc(w) }, () => (int ? Math.floor(a + Math.random() * (Math.floor(b) - Math.ceil(a) + 1)) : a + Math.random() * (b - a)))));
  },
  VSTACK: (args) => {
    const ms = args.filter((a) => !a?.missing).map(grid);
    const bad = ms.find(isError);
    if (bad) return bad;
    const w = maxOf(ms.map((m) => m[0].length), 1);
    return arrayOf(ms.flatMap((m) => m.map((row) => Array.from({ length: w }, (_, j) => (j < row.length ? row[j] : err('#N/A'))))));
  },
  HSTACK: (args) => {
    const ms = args.filter((a) => !a?.missing).map(grid);
    const bad = ms.find(isError);
    if (bad) return bad;
    const h = maxOf(ms.map((m) => m.length), 1);
    return arrayOf(Array.from({ length: h }, (_, i) => ms.flatMap((m) => (i < m.length ? m[i] : m[0].map(() => err('#N/A'))))));
  },
  TAKE: ([a, rows, cols]) => {
    const m = grid(a);
    if (isError(m)) return m;
    const r = opt(rows, m.length);
    const c = opt(cols, m[0].length);
    const e = firstError(r, c);
    if (e) return e;
    if (!r || !c) return err('#CALC!');
    const pick = (list, n) => (n >= 0 ? list.slice(0, n) : list.slice(Math.max(0, list.length + n)));
    return arrayOf(pick(m, Math.trunc(r)).map((row) => pick(row, Math.trunc(c))));
  },
  DROP: ([a, rows, cols]) => {
    const m = grid(a);
    if (isError(m)) return m;
    const r = opt(rows, 0);
    const c = opt(cols, 0);
    const e = firstError(r, c);
    if (e) return e;
    const cut = (list, n) => (n >= 0 ? list.slice(Math.trunc(n)) : list.slice(0, Math.max(0, list.length + Math.trunc(n))));
    const out = cut(m, r).map((row) => cut(row, c));
    return out.length && out[0].length ? arrayOf(out) : err('#CALC!');
  },
  CHOOSECOLS: ([a, ...ks]) => {
    const m = grid(a);
    if (isError(m)) return m;
    const idx = ks.map((k) => { const n = Math.trunc(num(scalar(k))); return n < 0 ? m[0].length + n : n - 1; });
    if (!idx.length || idx.some((j) => !(j >= 0 && j < m[0].length))) return err('#VALUE!');
    return arrayOf(m.map((row) => idx.map((j) => row[j])));
  },
  TOCOL: ([a, ignore, byCol]) => {
    const m = grid(a);
    if (isError(m)) return m;
    const list = keepFor(optBool(byCol) ? transpose(m).flat() : m.flat(), opt(ignore, 0));
    return list.length ? arrayOf(list.map((v) => [v])) : err('#CALC!');
  },
  TOROW: ([a, ignore, byCol]) => {
    const m = grid(a);
    if (isError(m)) return m;
    const list = keepFor(optBool(byCol) ? transpose(m).flat() : m.flat(), opt(ignore, 0));
    return list.length ? arrayOf([list]) : err('#CALC!');
  },
  WRAPROWS: ([a, count, pad]) => wrapList(a, count, pad, false),
  WRAPCOLS: ([a, count, pad]) => wrapList(a, count, pad, true),
  EXPAND: ([a, rows, cols, pad]) => {
    const m = grid(a);
    if (isError(m)) return m;
    const h = opt(rows, m.length);
    const w = opt(cols, m[0].length);
    const e = firstError(h, w);
    if (e) return e;
    if (h < m.length || w < m[0].length) return err('#VALUE!');
    const fill = pad && !pad.missing ? scalar(pad) : err('#N/A');
    return arrayOf(Array.from({ length: Math.trunc(h) }, (_, i) => Array.from({ length: Math.trunc(w) }, (_, j) => (i < m.length && j < m[0].length ? m[i][j] : fill))));
  },
  ARRAYTOTEXT: ([a, format]) => {
    const m = grid(a);
    if (isError(m)) return m;
    const strict = opt(format, 0) === 1;
    const show = (v) => (strict && typeof v === 'string' ? `"${v}"` : text(v));
    return strict ? `{${m.map((row) => row.map(show).join(',')).join(';')}}` : m.flat().map(show).join(', ');
  },
  // ── LAMBDA helpers
  MAP: (args, ctx) => {
    const fn = args[args.length - 1];
    const ms = args.slice(0, -1).map(grid);
    const bad = ms.find(isError);
    if (bad) return bad;
    if (!fn?.lambda || !ms.length) return err('#VALUE!');
    const h = ms[0].length;
    const w = ms[0][0].length;
    return arrayOf(Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => scalar(ctx.call(fn, ms.map((m) => m[i]?.[j] ?? err('#N/A')))))));
  },
  REDUCE: ([init, a, fn], ctx) => {
    const m = grid(a);
    if (isError(m)) return m;
    if (!fn?.lambda) return err('#VALUE!');
    let acc = init && !init.missing ? init : 0;
    for (const v of m.flat()) acc = ctx.call(fn, [acc, v]);
    return acc;
  },
  SCAN: ([init, a, fn], ctx) => {
    const m = grid(a);
    if (isError(m)) return m;
    if (!fn?.lambda) return err('#VALUE!');
    let acc = init && !init.missing ? init : 0;
    return arrayOf(m.map((row) => row.map((v) => { acc = scalar(ctx.call(fn, [acc, v])); return acc; })));
  },
  BYROW: ([a, fn], ctx) => {
    const m = grid(a);
    if (isError(m)) return m;
    if (!fn?.lambda) return err('#VALUE!');
    return arrayOf(m.map((row) => [scalar(ctx.call(fn, [arrayOf([row])]))]));
  },
  BYCOL: ([a, fn], ctx) => {
    const m = grid(a);
    if (isError(m)) return m;
    if (!fn?.lambda) return err('#VALUE!');
    return arrayOf([transpose(m).map((col) => scalar(ctx.call(fn, [arrayOf(col.map((v) => [v]))])))]);
  },
  MAKEARRAY: ([rows, cols, fn], ctx) => {
    const h = opt(rows, 1);
    const w = opt(cols, 1);
    const e = firstError(h, w);
    if (e) return e;
    if (!fn?.lambda || h < 1 || w < 1) return err('#VALUE!');
    return arrayOf(Array.from({ length: Math.trunc(h) }, (_, i) => Array.from({ length: Math.trunc(w) }, (_, j) => scalar(ctx.call(fn, [i + 1, j + 1])))));
  },
};
// The rest of the spreadsheet library (formula-more.js): matrices, engineering, distributions, database, regex, GROUPBY ….
const MORE = installMore(FUNCTIONS, { num, text, bool, scalar, numbers, cells, grid, arrayOf, opt, firstError, err, isError, blank, criterion, toDate, isoDate, holidaySet, transpose });
// The last part (formula-ext.js): bonds, complex numbers, Bessel, double-byte text, ETS forecasts, CUBE, outside data ….
const EXT = installExt(FUNCTIONS, {
  num, text, bool, scalar, cells, grid, arrayOf, err, isError, blank,
  bookInfo: () => (activeInfo ? activeInfo() ?? {} : {}),
  external: (kind, key) => (activeExternal ? activeExternal(kind, key) : err('#CONNECT!')),
  evaluateRaw: (formula, ctx, at) => evaluate(formula, { get: ctx.get, bounds: ctx.bounds, formulaAt: ctx.formulaAt, at, cubeRaw: true }),
  evaluateArray: (formula, ctx, at) => evaluate(formula, { get: ctx.get, bounds: ctx.bounds, formulaAt: ctx.formulaAt, at, array: true }),
});

/** Function names, for the formula bar's list and the "Insert function" menu. */
export const FUNCTION_NAMES = [...Object.keys(FUNCTIONS), 'LET', 'LAMBDA', 'ISOMITTED'].filter((n) => !['TRUE', 'FALSE'].includes(n)).sort();
/** The function library by category (every function in exactly one; a unit test checks). */
export const FUNCTION_CATEGORIES = {
  math: ['ABS', 'CEILING', 'CEILING.MATH', 'COMBIN', 'DEGREES', 'EVEN', 'EXP', 'FACT', 'FLOOR', 'FLOOR.MATH', 'GCD', 'INT', 'LCM', 'LN', 'LOG', 'LOG10', 'MOD', 'MROUND', 'ODD', 'PERMUT', 'PI', 'POWER', 'PRODUCT', 'QUOTIENT', 'RADIANS', 'RAND', 'RANDBETWEEN', 'ROUND', 'ROUNDDOWN', 'ROUNDUP', 'SIGN', 'SQRT', 'SUBTOTAL', 'SUM', 'SUMIF', 'SUMIFS', 'SUMPRODUCT', 'SUMSQ', 'SUMX2PY2', 'TRUNC',
    'SIN', 'COS', 'TAN', 'ASIN', 'ACOS', 'ATAN', 'ATAN2', 'SINH', 'COSH', 'TANH'],
  statistical: ['AVEDEV', 'AVERAGE', 'AVERAGEA', 'AVERAGEIF', 'AVERAGEIFS', 'CORREL', 'COUNT', 'COUNTA', 'COUNTBLANK', 'COUNTIF', 'COUNTIFS', 'COVAR', 'COVARIANCE.P', 'COVARIANCE.S', 'DEVSQ', 'FORECAST', 'FORECAST.LINEAR', 'GEOMEAN', 'HARMEAN', 'INTERCEPT', 'LARGE', 'MAX', 'MAXA', 'MAXIFS', 'MEDIAN', 'MIN', 'MINA', 'MINIFS', 'MODE', 'MODE.SNGL',
    'NORM.DIST', 'NORM.INV', 'NORM.S.DIST', 'NORM.S.INV', 'NORMDIST', 'NORMINV', 'PEARSON', 'PERCENTILE', 'PERCENTILE.INC', 'PERCENTRANK', 'PERCENTRANK.INC', 'QUARTILE', 'QUARTILE.INC', 'RANK', 'RANK.AVG', 'RANK.EQ', 'RSQ', 'SLOPE', 'SMALL', 'STANDARDIZE', 'STDEV', 'STDEV.P', 'STDEV.S', 'STDEVP', 'TRIMMEAN', 'VAR', 'VAR.P', 'VAR.S', 'VARP'],
  logical: ['AND', 'IF', 'IFERROR', 'IFNA', 'IFS', 'LET', 'NOT', 'OR', 'SWITCH', 'XOR'],
  text: ['CHAR', 'CLEAN', 'CODE', 'CONCAT', 'CONCATENATE', 'DOLLAR', 'EXACT', 'FIND', 'FIXED', 'LEFT', 'LEN', 'LOWER', 'MID', 'NUMBERVALUE', 'PROPER', 'REPLACE', 'REPT', 'RIGHT', 'SEARCH', 'SUBSTITUTE', 'T', 'TEXT', 'TEXTAFTER', 'TEXTBEFORE', 'TEXTJOIN', 'TRIM', 'UNICHAR', 'UNICODE', 'UPPER', 'VALUE'],
  date: ['DATE', 'DATEDIF', 'DATEVALUE', 'DAY', 'DAYS', 'EDATE', 'EOMONTH', 'HOUR', 'ISOWEEKNUM', 'MINUTE', 'MONTH', 'NETWORKDAYS', 'NOW', 'SECOND', 'TIME', 'TIMEVALUE', 'TODAY', 'WEEKDAY', 'WEEKNUM', 'WORKDAY', 'YEAR', 'YEARFRAC'],
  lookup: ['ADDRESS', 'CHOOSE', 'CHOOSEROWS', 'COLUMN', 'COLUMNS', 'HLOOKUP', 'HYPERLINK', 'INDEX', 'INDIRECT', 'LOOKUP', 'MATCH', 'OFFSET', 'ROW', 'ROWS', 'TRANSPOSE', 'VLOOKUP', 'XLOOKUP', 'XMATCH'],
  financial: ['FV', 'IPMT', 'IRR', 'NPER', 'NPV', 'PMT', 'PPMT', 'PV', 'RATE', 'SLN', 'SYD'],
  array: ['ARRAYTOTEXT', 'BYCOL', 'BYROW', 'CHOOSECOLS', 'DROP', 'EXPAND', 'FILTER', 'HSTACK', 'ISOMITTED', 'LAMBDA', 'MAKEARRAY', 'MAP', 'RANDARRAY', 'REDUCE', 'SCAN', 'SEQUENCE', 'SORT', 'SORTBY', 'TAKE', 'TOCOL', 'TOROW', 'UNIQUE', 'VSTACK', 'WRAPCOLS', 'WRAPROWS'],
  information: ['ERROR.TYPE', 'ISBLANK', 'ISERR', 'ISERROR', 'ISEVEN', 'ISFORMULA', 'ISLOGICAL', 'ISNA', 'ISNONTEXT', 'ISNUMBER', 'ISODD', 'ISTEXT', 'N', 'NA', 'TYPE'],
};
const TYPES = installTypes(FUNCTIONS, { text, err, scalar });
for (const [cat, names] of [...Object.entries(MORE.categories), ...Object.entries(EXT.categories), ...Object.entries(TYPES.categories)]) FUNCTION_CATEGORIES[cat] = [...(FUNCTION_CATEGORIES[cat] ?? []), ...names];
/** The functions people use most (the AutoSum button's list). */
export const COMMON_FUNCTIONS = ['SUM', 'AVERAGE', 'COUNT', 'MAX', 'MIN', 'IF', 'ROUND', 'SUMIF', 'COUNTIF', 'VLOOKUP', 'CONCAT', 'TODAY'];

// ───────────────────────── evaluation

/**
 * Evaluates one formula. `get(r, c)` gives a cell's value (formula cells calculated); `bounds()` the used size
 * ({ rows, cols }) for whole-column ranges; `at` the formula's own cell { r, c }. With `array` the result may be
 * an array ({ range: true, values }) that spills over the cells beside and below; else it is one value.
 * `book(name)` gives another sheet ({ get(r, c), rows, cols }) and `spillRange(r, c)` the box an array spills over.
 */
export function evaluate(formula, { get, bounds = () => ({ rows: 0, cols: 0 }), at = { r: 0, c: 0 }, formulaAt = () => null, array = false, book = defaultBook(), spillRange = () => null, cubeRaw = false }) {
  let tree;
  let scope = [];
  const ctx = { ...at, get, bounds, formulaAt, book: (name) => book(name), cubeRaw };
  ctx.evalName = (name) => { const node = nameNode(String(name).toUpperCase()); if (!node) return null; try { return ev(node); } catch (e) { return isError(e) ? e : null; } };
  try { tree = typeof formula === 'string' ? parse(formula) : formula; } catch (e) { return isError(e) ? e : err('#NAME?'); }
  const sheetOf = (name) => { const s = book(name); if (!s) throw err('#REF!'); return s; };
  const rangeOf = (node) => {
    const src = node.sheet ? sheetOf(node.sheet) : null;
    const read = src ? (r, c) => src.get(r, c) : get;
    const b = src ? { rows: src.rows, cols: src.cols } : bounds();
    const r1 = Math.min(node.r1, node.r1 === Infinity ? b.rows - 1 : node.r1);
    const c1 = Math.min(node.c1, node.c1 === Infinity ? b.cols - 1 : node.c1);
    let values = [];
    for (let r = node.r0; r <= r1; r++) { const row = []; for (let c = node.c0; c <= c1; c++) row.push(read(r, c) ?? null); values.push(row); }
    let r0 = node.r0;
    let c0 = node.c0;
    // A trimmed range ("A1:.C99"): blank rows and columns at the marked ends are left out.
    if (node.trimA || node.trimB) {
      const blankRow = (row) => row.every((v) => v == null || v === '');
      const blankCol = (j) => values.every((row) => row[j] == null || row[j] === '');
      if (node.trimB) { while (values.length && blankRow(values[values.length - 1])) values.pop(); while (values[0]?.length && blankCol(values[0].length - 1)) values.forEach((row) => row.pop()); }
      if (node.trimA) { while (values.length && blankRow(values[0])) { values.shift(); r0++; } while (values[0]?.length && blankCol(0)) { values.forEach((row) => row.shift()); c0++; } }
      if (!values.length || !values[0].length) { values = [[null]]; r0 = node.r0; c0 = node.c0; }
    }
    return { range: true, values, r0, c0, ...(src ? { sheet: node.sheet } : {}) };
  };
  // "Sheet1:Sheet3!B2": the same cells on each sheet from the first to the last, as a union.
  const sheets3d = (node) => {
    const names = (activeInfo?.() ?? {}).names ?? [];
    const find = (n) => names.findIndex((x) => String(x).toUpperCase() === String(n).toUpperCase());
    const i0 = find(node.sheet);
    const i1 = find(node.sheetEnd);
    if (i0 < 0 || i1 < 0) return err('#REF!');
    const box = node.k === 'ref' ? { r0: node.r, c0: node.c, r1: node.r, c1: node.c } : { r0: node.r0, c0: node.c0, r1: node.r1, c1: node.c1 };
    return { union: true, areas: names.slice(Math.min(i0, i1), Math.max(i0, i1) + 1).map((n) => rangeOf({ k: 'range', ...box, sheet: n })) };
  };
  // A reference as cells: a range value with its place (r0, c0, sheet), a union, or an error.
  const refOf = (node) => {
    if (node.k === 'ref' && !node.spill && !node.sheetEnd) return rangeOf({ k: 'range', r0: node.r, c0: node.c, r1: node.r, c1: node.c, ...(node.sheet ? { sheet: node.sheet } : {}) });
    const v = ev(node, true);
    if (isError(v) || (v && v.union) || (v && v.range && v.r0 != null)) return v;
    return err('#VALUE!');
  };
  const boxOf = (v) => ({ r0: v.r0, c0: v.c0, r1: v.r0 + Math.max(1, v.values.length) - 1, c1: v.c0 + Math.max(1, v.values[0]?.length ?? 0) - 1, sheet: v.sheet ?? null });
  // A table reference ("Sales[Amount]", "[@Price]"): the cells of the named table (or the one the formula is in).
  const tableRef = (node) => {
    const info = activeInfo?.() ?? {};
    const tables = info.tables ?? [];
    const current = String(info.names?.[info.current ?? 0] ?? '').toUpperCase();
    const here = (t) => !t.sheet || String(t.sheet).toUpperCase() === current;
    const t = node.table
      ? tables.find((x) => String(x.name).toUpperCase() === node.table.toUpperCase())
      : tables.find((x) => here(x) && ctx.r >= x.r0 && ctx.r <= x.r1 && ctx.c >= x.c0 && ctx.c <= x.c1);
    if (!t) return err(node.table ? '#NAME?' : '#REF!');
    const sheet = here(t) ? null : t.sheet;
    const read = sheet ? (r, c) => sheetOf(sheet).get(r, c) : get;
    const header = t.header !== false;
    const names = t.columns ?? Array.from({ length: t.c1 - t.c0 + 1 }, (_, j) => (header ? text(read(t.r0, t.c0 + j) ?? '') : `Column${j + 1}`));
    const colAt = (name) => names.findIndex((x) => String(x).trim().toUpperCase() === name.toUpperCase());
    let c0 = t.c0;
    let c1 = t.c1;
    if (node.spec.cols) {
      const a = colAt(node.spec.cols[0]);
      const b = colAt(node.spec.cols[1]);
      if (a < 0 || b < 0) return err('#REF!');
      c0 = t.c0 + Math.min(a, b); c1 = t.c0 + Math.max(a, b);
    }
    const first = header ? t.r0 + 1 : t.r0;
    const last = t.totals ? t.r1 - 1 : t.r1;
    const parts = node.spec.parts.size ? node.spec.parts : new Set(['data']);
    const spans = [];
    for (const p of parts) {
      if (p === 'all') spans.push([t.r0, t.r1]);
      else if (p === 'data') spans.push([first, last]);
      else if (p === 'headers') { if (!header) return err('#REF!'); spans.push([t.r0, t.r0]); }
      else if (p === 'totals') { if (!t.totals) return err('#REF!'); spans.push([t.r1, t.r1]); }
      else if (p === 'row') { if (sheet || ctx.r < first || ctx.r > last) return err('#VALUE!'); spans.push([ctx.r, ctx.r]); }
    }
    const r0 = Math.min(...spans.map((x) => x[0]));
    const r1 = Math.max(...spans.map((x) => x[1]));
    if (r1 < r0) return err('#REF!');
    return rangeOf({ k: 'range', r0, c0, r1, c1, ...(sheet ? { sheet } : {}) });
  };
  // Calls a LAMBDA with values for its parameters (missing ones are "omitted").
  const callLambda = (fn, values) => {
    if (!fn || !fn.lambda) return err('#VALUE!');
    if (fn.native) { const out = FUNCTIONS[fn.native](values, ctx); return out && out.range && out.values.length === 1 && out.values[0].length === 1 ? out.values[0][0] : out; }
    if (values.length > fn.params.length) return err('#VALUE!');
    const frame = new Map(fn.params.map((p, i) => [p, i < values.length ? values[i] : { missing: true }]));
    const saved = scope;
    scope = [...fn.scope, frame];
    try { return ev(fn.body); } finally { scope = saved; }
  };
  ctx.call = callLambda;
  const lookupName = (name) => { for (let i = scope.length - 1; i >= 0; i--) if (scope[i].has(name)) return { found: true, value: scope[i].get(name) }; return { found: false }; };
  function ev(node, keep = false) {
    switch (node.k) {
      case 'num': case 'str': case 'bool': return node.v;
      case 'err': return err(node.v);
      case 'missing': return { missing: true };
      case 'array': return { range: true, values: node.values.map((row) => [...row]) };
      case 'name': {
        const n = lookupName(node.v);
        if (n.found) return n.value;
        // A bare function name (=GROUPBY(A2:A9, B2:B9, SUM)) is a function value, as LAMBDA(x, SUM(x)).
        if (FUNCTIONS[node.v]) return { lambda: true, native: node.v, params: [], scope: [] };
        // A table's name alone is its data rows (=ROWS(Sales)).
        if ((activeInfo?.() ?? {}).tables?.some((x) => String(x.name).toUpperCase() === node.v)) return tableRef({ table: node.v, spec: { parts: new Set(), cols: null } });
        return err('#NAME?');
      }
      case 'ref': {
        if (node.sheetEnd) return sheets3d(node);
        if (node.spill) {
          if (node.sheet) return err('#REF!');
          const box = spillRange(node.r, node.c);
          if (!box) { const v = get(node.r, node.c); return isError(v) ? v : err('#REF!'); }
          return rangeOf({ k: 'range', ...box });
        }
        if (node.sheet) { const v = sheetOf(node.sheet).get(node.r, node.c); return v === undefined ? null : v; }
        const v = get(node.r, node.c);
        return v === undefined ? null : v;
      }
      case 'range': return node.sheetEnd ? sheets3d(node) : rangeOf(node);
      case 'table': return tableRef(node);
      case 'span': case 'isect': {
        // A1:INDEX(B:B,9) — the box around both; B2:D9 C1:C20 — the cells in both (#NULL! when they do not meet).
        const a = refOf(node.a);
        if (isError(a)) return a;
        const b = refOf(node.b);
        if (isError(b)) return b;
        const boxes = [...(a.union ? a.areas : [a]), ...(b.union ? b.areas : [b])].map(boxOf);
        if (boxes.some((x) => (x.sheet ?? '').toUpperCase() !== (boxes[0].sheet ?? '').toUpperCase())) return err('#VALUE!');
        const sheet = boxes[0].sheet ? { sheet: boxes[0].sheet } : {};
        if (node.k === 'span') return rangeOf({ k: 'range', r0: Math.min(...boxes.map((x) => x.r0)), c0: Math.min(...boxes.map((x) => x.c0)), r1: Math.max(...boxes.map((x) => x.r1)), c1: Math.max(...boxes.map((x) => x.c1)), ...sheet });
        if (a.union || b.union) return err('#VALUE!');
        const [p, q] = boxes;
        const box = { r0: Math.max(p.r0, q.r0), c0: Math.max(p.c0, q.c0), r1: Math.min(p.r1, q.r1), c1: Math.min(p.c1, q.c1) };
        return box.r0 > box.r1 || box.c0 > box.c1 ? err('#NULL!') : rangeOf({ k: 'range', ...box, ...sheet });
      }
      case 'union': {
        const areas = [];
        for (const x of node.areas) { const v = refOf(x); if (isError(v)) return v; areas.push(...(v.union ? v.areas : [v])); }
        return { union: true, areas };
      }
      case 'at': {
        // "@B2:B9": the cell of the range in the formula's row (or column); one value of an array.
        const v = ev(node.x, true);
        if (!v || !v.range) return v && v.union ? err('#VALUE!') : v;
        const h = v.values.length;
        const w = v.values[0]?.length ?? 0;
        if (h === 1 && w === 1) return v.values[0][0];
        if (v.r0 == null) return v.values[0]?.[0] ?? null;
        if (w === 1 && ctx.r >= v.r0 && ctx.r < v.r0 + h) return v.values[ctx.r - v.r0][0];
        if (h === 1 && ctx.c >= v.c0 && ctx.c < v.c0 + w) return v.values[0][ctx.c - v.c0];
        return err('#VALUE!');
      }
      case 'un': return lift1(ev(node.x), (v) => { const x = num(v); return isError(x) ? x : node.op === '-' ? -x : x; });
      case 'pct': return lift1(ev(node.x), (v) => { const x = num(v); return isError(x) ? x : x / 100; });
      case 'bin': return lift2(ev(node.a), ev(node.b), (a, b) => binary(node.op, a, b));
      case 'call': {
        const fn = ev(node.fn);
        if (isError(fn)) return fn;
        return callLambda(fn, node.args.map((a) => ev(a)));
      }
      case 'func': {
        if (node.name === 'LET') {
          // LET(name, value, …, result): each name is bound in order and the last argument is the result.
          const frame = new Map();
          scope.push(frame);
          try {
            for (let i = 0; i + 1 < node.args.length; i += 2) {
              const n = node.args[i];
              if (n.k !== 'name' && !(n.k === 'range' && n.named)) return err('#NAME?');
              frame.set(n.k === 'name' ? n.v : n.named, ev(node.args[i + 1]));
            }
            return node.args.length % 2 ? ev(node.args[node.args.length - 1]) : err('#VALUE!');
          } finally { scope.pop(); }
        }
        if (node.name === 'LAMBDA') {
          // LAMBDA(x, y, body): a function value; it remembers the names around it.
          if (!node.args.length) return err('#VALUE!');
          const params = node.args.slice(0, -1).map((a) => (a.k === 'name' ? a.v.replace(/^_XLPM\./, '') : a.k === 'range' && a.named ? a.named : null));
          if (params.some((p) => !p)) return err('#VALUE!');
          return { lambda: true, params, body: node.args[node.args.length - 1], scope: [...scope] };
        }
        if (node.name === 'ISOMITTED') { const v = node.args[0] ? ev(node.args[0]) : null; return Boolean(v && v.missing); }
        const fn = FUNCTIONS[node.name];
        if (!fn) {
          // A LAMBDA kept in a LET name or a defined name, called by its name.
          const bound = lookupName(node.name);
          const named = bound.found ? bound.value : nameNode(node.name) ? ev(nameNode(node.name)) : null;
          if (named && named.lambda) return callLambda(named, node.args.map((a) => ev(a)));
          // A Function of the workbook's macro module (=MYFUNC(A1)).
          const user = userFns[node.name];
          if (user) {
            const vals = node.args.map((a) => ev(a)).map((v) => (v && v.range ? v.values[0]?.[0] ?? null : v));
            const bad = vals.find(isError);
            if (bad) return bad;
            try { const v = user(vals); return v == null ? '' : v; } catch { return err('#VALUE!'); }
          }
          return err('#NAME?');
        }
        // A CUBE function inside another one hands over its member expression, not its caption.
        const inCube = node.name.startsWith('CUBE');
        const evArg = (a) => { if (!inCube || a.k !== 'func' || !a.name.startsWith('CUBE')) return ev(a); const was = ctx.cubeRaw; ctx.cubeRaw = true; try { return ev(a); } finally { ctx.cubeRaw = was; } };
        const wantsRef = REF_ARGS.has(node.name);
        const args = node.args.map((a) => {
          if (a.k === 'ref' && !a.spill && !a.sheetEnd) return withRef(ev(a), a);
          // ROW(INDEX(B:B,3)), OFFSET(A1:INDEX(…)…): these read the reference a function gives, not only its value.
          const v = wantsRef && a.k !== 'ref' ? ev(a, true) : evArg(a);
          // A union ((B2:B4,D2:D4)) or 3-D reference: INDEX and AREAS take it as it is, other functions its values.
          return v && v.union && !UNION_ARGS.has(node.name) ? { range: true, values: [v.areas.flatMap((x) => x.values.flat())] } : v;
        });
        const out = LIFTED.has(node.name) ? liftCall(fn, args, ctx) : fn(args, ctx);
        return !keep && out && out.range && out.values.length === 1 && out.values[0].length === 1 ? out.values[0][0] : out;
      }
      default: return err('#VALUE!');
    }
  }
  // ROW(B3) / COLUMN(B3) need the reference, not just its value: a one-cell range carries both.
  const withRef = (value, node) => ({ range: true, values: [[value]], r0: node.r, c0: node.c, ref: node, ...(node.sheet ? { sheet: node.sheet } : {}) });
  try {
    const result = ev(tree);
    if (array && result && result.range && (result.values.length > 1 || (result.values[0]?.length ?? 0) > 1)) {
      if (!result.values.length || !result.values[0].length) return err('#CALC!');
      return { range: true, values: result.values.map((row) => row.map(cleanValue)) };
    }
    if (result && result.lambda) return err('#CALC!');
    const out = scalar(result);
    if (out && typeof out === 'object' && !isError(out)) return out.missing ? 0 : err('#VALUE!');
    return cleanValue(out);
  } catch (e) {
    return isError(e) ? e : err('#VALUE!');
  }
}
/** Functions that read the reference an argument gives (its place), not only its values. */
const REF_ARGS = new Set(['ROW', 'COLUMN', 'ROWS', 'COLUMNS', 'ISREF', 'CELL', 'OFFSET', 'INDEX', 'FORMULATEXT', 'ISFORMULA', 'SHEET', 'AREAS']);
/** Functions that take a union of references as it is. */
const UNION_ARGS = new Set(['INDEX', 'AREAS']);
const cleanValue = (v) => (typeof v === 'number' && !Number.isFinite(v) ? err('#NUM!') : v && typeof v === 'object' && !isError(v) ? (v.missing ? 0 : err('#VALUE!')) : v);

/** One operator on two values. */
function binary(op, a, b) {
  if (isError(a)) return a;
  if (isError(b)) return b;
  if (a && a.missing) a = null;
  if (b && b.missing) b = null;
  if (op === '&') return text(a) + text(b);
  if (['=', '<>', '<', '>', '<=', '>='].includes(op)) {
    // Text that reads as a number compares as text unless both sides are numbers.
    const d = typeof a === 'string' && typeof b === 'string' ? a.toLowerCase().localeCompare(b.toLowerCase()) : compare(a ?? 0, b ?? 0);
    return { '=': d === 0, '<>': d !== 0, '<': d < 0, '>': d > 0, '<=': d <= 0, '>=': d >= 0 }[op];
  }
  const x = num(a);
  const y = num(b);
  if (isError(x)) return x;
  if (isError(y)) return y;
  switch (op) {
    case '+': return x + y;
    case '-': return x - y;
    case '*': return x * y;
    case '/': return y === 0 ? err('#DIV/0!') : x / y;
    case '^': { const p = x ** y; return Number.isFinite(p) ? p : err('#NUM!'); }
    default: return err('#VALUE!');
  }
}

const isArray = (v) => Boolean(v && v.range && (v.values.length > 1 || (v.values[0]?.length ?? 0) > 1));
/** The value of an array at (i, j), a single row or column repeated as spreadsheet programs do; #N/A past its end. */
function at2(v, i, j) {
  if (!v || !v.range) return v;
  const h = v.values.length;
  const w = v.values[0]?.length ?? 0;
  const r = h === 1 ? 0 : i;
  const c = w === 1 ? 0 : j;
  return r < h && c < w ? v.values[r][c] : err('#N/A');
}
function lift1(x, fn) {
  if (!isArray(x)) return fn(scalar(x));
  return { range: true, values: x.values.map((row) => row.map((v) => fn(v))) };
}
function lift2(a, b, fn) {
  if (!isArray(a) && !isArray(b)) return fn(scalar(a), scalar(b));
  const h = Math.max(isArray(a) ? a.values.length : 1, isArray(b) ? b.values.length : 1);
  const w = Math.max(isArray(a) ? a.values[0].length : 1, isArray(b) ? b.values[0].length : 1);
  return { range: true, values: Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => fn(at2(isArray(a) ? a : scalar(a), i, j), at2(isArray(b) ? b : scalar(b), i, j)))) };
}
/** Functions of single values work on each value of an array argument (=UPPER(A2:A9), =IF(B2:B9>5,"y","n")). */
const LIFTED = new Set(['ABS', 'ACOS', 'ASIN', 'ATAN', 'ATAN2', 'CEILING', 'CHAR', 'CLEAN', 'CODE', 'COS', 'COSH', 'DATE', 'DAY', 'DEGREES', 'EVEN', 'EXACT', 'EXP', 'FACT', 'FIND', 'FIXED', 'FLOOR', 'HOUR',
  'IF', 'IFERROR', 'IFNA', 'INT', 'ISBLANK', 'ISERR', 'ISERROR', 'ISEVEN', 'ISLOGICAL', 'ISNA', 'ISNONTEXT', 'ISNUMBER', 'ISODD', 'ISTEXT', 'LEFT', 'LEN', 'LN', 'LOG', 'LOG10', 'LOWER', 'MID', 'MINUTE', 'MOD',
  'MONTH', 'MROUND', 'N', 'NOT', 'ODD', 'POWER', 'PROPER', 'QUOTIENT', 'RADIANS', 'REPLACE', 'REPT', 'RIGHT', 'ROUND', 'ROUNDDOWN', 'ROUNDUP', 'SEARCH', 'SECOND', 'SIGN', 'SIN', 'SINH', 'SQRT', 'SUBSTITUTE',
  'TAN', 'TANH', 'TEXT', 'TRIM', 'TRUNC', 'UNICHAR', 'UNICODE', 'UPPER', 'VALUE', 'WEEKDAY', 'YEAR', 'EDATE', 'EOMONTH', 'NUMBERVALUE', 'TEXTBEFORE', 'TEXTAFTER']);
for (const name of [...MORE.lifted, ...EXT.lifted]) LIFTED.add(name);
function liftCall(fn, args, ctx) {
  const arrays = args.filter(isArray);
  if (!arrays.length) return fn(args, ctx);
  const h = maxOf(arrays.map((a) => a.values.length), 1);
  const w = maxOf(arrays.map((a) => a.values[0].length), 1);
  return {
    range: true,
    values: Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => {
      const v = fn(args.map((a) => (isArray(a) ? at2(a, i, j) : a)), ctx);
      return v && v.range ? scalar(v) : v;
    })),
  };
}

// ───────────────────────── other sheets

let activeBook = null;
/**
 * Where formulas read other sheets of the file ("Sheet2!B3"): `fn(name)` gives that sheet's rows (row 0: the
 * names; formula cells already calculated) or null. Set by the window that calculates (main window, data window).
 */
export function setWorkbook(fn, info) { activeBook = typeof fn === 'function' ? fn : null; if (info !== undefined) activeInfo = typeof info === 'function' ? info : null; }
/** The reader `setWorkbook` set (a macro run puts its own in place for a while and then this one back). */
export const currentWorkbook = () => activeBook;
let activeInfo = null;
/** Facts about the file for SHEET / SHEETS / CUBE…: `fn()` → { names: [sheet names], current, language, model }. */
export function setWorkbookInfo(fn) { activeInfo = typeof fn === 'function' ? fn : null; }
let activeExternal = null;
/**
 * Where WEBSERVICE / STOCKHISTORY / TRANSLATE / RTD quotes get outside data: `fn(kind, key)` returns the value,
 * undefined while it is being fetched (the formula shows #BUSY! until the host recalculates), or an error.
 */
export function setExternal(fn) { activeExternal = typeof fn === 'function' ? fn : null; }
let userFns = {};
/** The workbook's own functions (its macro module's Functions): NAME → (values) → value. */
export function addUserFunctions(map) { userFns = Object.fromEntries(Object.entries(map ?? {}).filter(([k]) => !FUNCTIONS[k]).map(([k, f]) => [k.toUpperCase(), f])); }
export { isImageValue, imageText, isTypedValue, typedText };
/** A book reader with each sheet read once per calculation. */
function defaultBook() {
  const cache = new Map();
  return (name) => {
    const key = String(name).toUpperCase();
    if (cache.has(key)) return cache.get(key);
    let rows = activeBook ? activeBook(key) : null;
    // Another workbook's sheet ("[Book.xlsx]Sheet1"): the values kept for the link (Data › Edit Links).
    if (rows == null && key.startsWith('[')) { try { rows = activeInfo?.()?.links?.[key] ?? null; } catch { rows = null; } }
    const sheet = Array.isArray(rows) ? { get: (r, c) => rows[r]?.[c] ?? null, rows: rows.length, cols: maxOf(rows.map((r) => r?.length ?? 0), 0) } : null;
    cache.set(key, sheet);
    return sheet;
  };
}

/**
 * Calculates every formula of a sheet. `cells` is the sheet as rows of values (row 0: the header names);
 * `formulas` { "r,c": "=…" }. Returns new rows with the formula cells' results written in (numbers, text,
 * TRUE/FALSE, or the error's text); the input is not changed. A formula whose result is an array spills it over
 * the empty cells beside and below (#SPILL! when something is in the way). `spills` are the arrays written last
 * time ({ "r,c": { h, w, v } }): values still as they were written are cleared first, values typed over them stay
 * and block. The arrays written now come back as the result's `spills` property.
 */
export function recalc(cells, formulas, names = null, { spills = null, iterate = null } = {}) {
  const keys = Object.keys(formulas ?? {});
  if (!keys.length) {
    if (!spills || !Object.keys(spills).length) return cells;
    const out = cells.map((row) => [...row]);
    clearSpills(out, spills, {});
    Object.defineProperty(out, 'spills', { value: {}, enumerable: false });
    return out;
  }
  const before = activeNames;
  activeNames = names && Object.keys(names).length ? names : null;
  nameCache = new Map();
  try { return recalcWith(cells, formulas, keys, spills ?? {}, iterate); } finally { activeNames = before; nameCache = new Map(); }
}

const sameValue = (a, b) => (a == null || a === '' ? b == null || b === '' : a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-12));
const outValue = (v) => (isError(v) ? v.error : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : v === '' ? null : v);
/** Clears the cells an earlier array wrote that still hold what it wrote. */
function clearSpills(out, spills, formulas) {
  for (const [key, s] of Object.entries(spills)) {
    const [r0, c0] = key.split(',').map(Number);
    for (let i = 0; i < s.h; i++) for (let j = 0; j < s.w; j++) {
      if (!i && !j) continue;
      const r = r0 + i;
      const c = c0 + j;
      if (formulas[`${r},${c}`] != null || !out[r]) continue;
      if (sameValue(out[r][c], s.v?.[i]?.[j])) out[r][c] = null;
    }
  }
}

/**
 * `iterate` ({ max, change }, File › Options › Iterative calculation): a cell that reads itself around a loop takes
 * its value of the round before (at first the one it showed, or 0) instead of #CIRC!, and the sheet is worked out
 * again until no value moves more than `change`, at most `max` times.
 */
function recalcWith(cells, formulas, keys, prevSpills, iterate = null) {
  const base = cells.map((row) => [...row]);
  clearSpills(base, prevSpills, formulas);
  const keyed = keys.map((k) => k.split(',').map(Number));
  const maxRow = maxOf(keyed.map(([r]) => r + 1), base.length);
  const maxCol = maxOf(keyed.map(([, c]) => c + 1), maxOf(base.map((r) => r.length), 0));
  const trees = new Map();
  const book = defaultBook();
  // Where arrays spilled last time (or in the pass before): a cell asked for first calculates its array.
  let hint = new Map();
  const hintFrom = (spills) => {
    const m = new Map();
    for (const [key, s] of Object.entries(spills)) {
      const [r0, c0] = key.split(',').map(Number);
      for (let i = 0; i < s.h; i++) for (let j = 0; j < s.w; j++) if (i || j) m.set(`${r0 + i},${c0 + j}`, key);
    }
    return m;
  };
  hint = hintFrom(prevSpills);
  let looped = false;
  const pass = (prev = null) => {
    const values = new Map();
    const busy = new Set();
    const spilled = new Map(); // cell → value written by an array
    const spills = {};
    const calc = (key) => {
      if (values.has(key)) return values.get(key);
      if (busy.has(key)) {
        if (!iterate) return err('#CIRC!');
        looped = true;
        if (prev?.has(key)) return prev.get(key);
        const [r0, c0] = key.split(',').map(Number);
        const old = base[r0]?.[c0];
        return typeof old === 'number' ? old : 0;
      }
      busy.add(key);
      const [r, c] = key.split(',').map(Number);
      if (!trees.has(key)) { try { trees.set(key, parse(formulas[key])); } catch (e) { trees.set(key, { k: 'err', v: isError(e) ? e.error : '#NAME?' }); } }
      let v = evaluate(trees.get(key), {
        get, at: { r, c }, array: true, book,
        bounds: () => ({ rows: maxRow, cols: maxCol }),
        formulaAt: (rr, cc) => formulas[`${rr},${cc}`] ?? null,
        spillRange: (rr, cc) => { const k = `${rr},${cc}`; if (formulas[k] == null) return null; calc(k); const s = spills[k]; return s ? { r0: rr, c0: cc, r1: rr + s.h - 1, c1: cc + s.w - 1 } : { r0: rr, c0: cc, r1: rr, c1: cc }; },
      });
      if (v && v.range) {
        const h = v.values.length;
        const w = v.values[0].length;
        let blocked = false;
        for (let i = 0; i < h && !blocked; i++) for (let j = 0; j < w; j++) {
          if (!i && !j) continue;
          const k = `${r + i},${c + j}`;
          if (formulas[k] != null || spilled.has(k) || !sameValue(base[r + i]?.[c + j], null)) { blocked = true; break; }
        }
        if (blocked) v = err('#SPILL!');
        else {
          const written = v.values.map((row) => row.map(outValue));
          for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) if (i || j) spilled.set(`${r + i},${c + j}`, v.values[i][j]);
          spills[key] = { h, w, v: written };
          v = v.values[0][0];
        }
      }
      busy.delete(key);
      values.set(key, v);
      return v;
    };
    function get(r, c) {
      const key = `${r},${c}`;
      if (formulas[key] != null) return calc(key);
      const v = base[r]?.[c] ?? null;
      if (v != null && v !== '') return v;
      if (!spilled.has(key) && hint.has(key) && formulas[hint.get(key)] != null) calc(hint.get(key));
      return spilled.has(key) ? spilled.get(key) : v;
    }
    for (const key of keys) calc(key);
    return { values, spills, spilled };
  };
  let result = pass();
  // An array that appeared, moved or changed size: once more, now knowing where every array goes.
  for (let round = 0; round < 3; round++) {
    const next = hintFrom(result.spills);
    if (next.size === hint.size && [...next].every(([k, v]) => hint.get(k) === v)) break;
    hint = next;
    result = pass();
  }
  if (iterate && looped) {
    const max = Math.max(1, Math.min(32767, Math.trunc(Number(iterate.max) || 100)));
    const change = Math.max(0, Number(iterate.change) || 0.001);
    for (let i = 1; i < max; i++) {
      const prev = result.values;
      result = pass(prev);
      let moved = 0;
      for (const [k, v] of result.values) { const p = prev.get(k); if (typeof v === 'number' && typeof p === 'number') moved = Math.max(moved, Math.abs(v - p)); else if (v !== p && !(isError(v) && isError(p) && v.error === p.error)) moved = Infinity; }
      if (moved <= change) break;
    }
  }
  const out = base;
  const put = (r, c, v) => { while (out.length <= r) out.push([]); out[r][c] = v; };
  for (const key of keys) {
    const [r, c] = key.split(',').map(Number);
    put(r, c, outValue(result.values.get(key)));
  }
  for (const [key, v] of result.spilled) { const [r, c] = key.split(',').map(Number); put(r, c, outValue(v)); }
  Object.defineProperty(out, 'spills', { value: result.spills, enumerable: false });
  return out;
}

// ───────────────────────── number formats

/**
 * A value as the sheet shows it in a format { type: 'general' | 'number' | 'thousands' | 'currency' | 'percent' |
 * 'scientific' | 'date' | 'text', decimals, symbol }.
 */
export function formatValue(value, fmt, language = 'ko') {
  if (value == null || value === '') return '';
  if (isImageValue(value)) return imageText(value);
  if (isTypedValue(value)) return typedText(value);
  if (!fmt || !fmt.type || fmt.type === 'general' || fmt.type === 'text') {
    if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(Math.round(value * 1e10) / 1e10);
    return String(value);
  }
  const n = typeof value === 'number' ? value : parseNumber(value);
  if (fmt.type === 'date') {
    const d = typeof value === 'number' ? toDate(value) : parseDate(value) != null ? new Date(parseDate(value)) : null;
    return d ? isoDate(d) : String(value);
  }
  if (n == null) return String(value);
  const decimals = fmt.decimals ?? (fmt.type === 'percent' ? 0 : 2);
  const locale = language === 'en' ? 'en-US' : 'ko-KR';
  switch (fmt.type) {
    case 'number': return n.toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: false });
    case 'thousands': return n.toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    case 'currency': {
      const symbol = fmt.symbol ?? (language === 'en' ? '$' : '₩');
      const body = Math.abs(n).toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
      return `${n < 0 ? '-' : ''}${symbol}${body}`;
    }
    case 'percent': return `${(n * 100).toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}%`;
    case 'scientific': return n.toExponential(decimals).replace('e+', 'E+').replace('e-', 'E-');
    default: return String(value);
  }
}
