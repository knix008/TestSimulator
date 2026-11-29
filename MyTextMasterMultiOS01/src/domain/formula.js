// Excel-style formulas for the CSV grid: "=A1*2", "=SUM(B2:B10)", "=IF(C2>0,"yes","no")".
// A cell's text is its value; text starting with "=" is a formula (Excel reads such CSV cells the same
// way). Values are numbers, strings, booleans, blanks (null) or errors ({ error: '#DIV/0!' }).
//   createEvaluator(rawAt) → { value(row, col), display(row, col) }   (memoised, cycles give #CIRC!)
//   shiftFormula(text, dRow, dCol)    references move like Excel's fill / copy-paste ($ keeps them)
//   moveReferences(text, axis, at, count)  rows / columns inserted (count > 0) or deleted (count < 0)
import { columnIndex, columnName } from './csv.js';

export const ERRORS = ['#DIV/0!', '#REF!', '#NAME?', '#VALUE!', '#N/A', '#NUM!', '#CIRC!', '#ERROR!'];
const err = (error) => ({ error });
export const isError = (v) => Boolean(v && typeof v === 'object' && 'error' in v);

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/** The value of a plain (non-formula) cell: numbers (also "12%" and "1,234.5"), TRUE / FALSE, blank or text. */
export function literalValue(raw) {
  const s = String(raw ?? '');
  if (s === '') return null;
  const t = s.trim();
  if (NUMBER.test(t)) return Number(t);
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) return Number(t.replace(/,/g, ''));
  if (/^[+-]?(\d+(\.\d*)?|\.\d+)%$/.test(t)) return Number(t.slice(0, -1)) / 100;
  if (/^true$/i.test(t)) return true;
  if (/^false$/i.test(t)) return false;
  return s;
}

export const isFormula = (raw) => typeof raw === 'string' && raw.length > 1 && raw[0] === '=';

// ───────────────────────── tokens

const REF = /^\$?[A-Za-z]{1,3}\$?\d+/;

function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if (ch === '"') {
      let j = i + 1;
      let text = '';
      while (j < src.length) {
        if (src[j] === '"') { if (src[j + 1] === '"') { text += '"'; j += 2; continue; } break; }
        text += src[j];
        j += 1;
      }
      if (j >= src.length) throw err('#ERROR!');
      tokens.push({ type: 'str', value: text, start: i, end: j + 1 });
      i = j + 1;
      continue;
    }
    const rest = src.slice(i);
    const num = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(rest);
    // A number unless it is the row part of a whole-row range ("1:3").
    if (num && !/^\d+:\d+/.test(rest)) { tokens.push({ type: 'num', value: Number(num[0]), start: i, end: i + num[0].length }); i += num[0].length; continue; }
    const ref = REF.exec(rest);
    if (ref && !/^[A-Za-z_(]/.test(rest.slice(ref[0].length)) ) { tokens.push({ type: 'ref', value: ref[0], start: i, end: i + ref[0].length }); i += ref[0].length; continue; }
    const col = /^\$?[A-Za-z]{1,3}(?=:\$?[A-Za-z]{1,3}(?![A-Za-z\d(]))/.exec(rest) ?? (tokens.at(-1)?.type === 'colon' && tokens.at(-2)?.type === 'col' ? /^\$?[A-Za-z]{1,3}(?![A-Za-z\d(])/.exec(rest) : null);
    if (col) { tokens.push({ type: 'col', value: col[0], start: i, end: i + col[0].length }); i += col[0].length; continue; }
    const rowRef = /^\$?\d+(?=:\$?\d+)/.exec(rest) ?? (tokens.at(-1)?.type === 'colon' && tokens.at(-2)?.type === 'rowref' ? /^\$?\d+/.exec(rest) : null);
    if (rowRef) { tokens.push({ type: 'rowref', value: rowRef[0], start: i, end: i + rowRef[0].length }); i += rowRef[0].length; continue; }
    const name = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(rest);
    if (name) { tokens.push({ type: 'name', value: name[0].toUpperCase(), start: i, end: i + name[0].length }); i += name[0].length; continue; }
    const op = /^(<>|<=|>=|[-+*/^&=<>%(),;:])/.exec(rest);
    if (op) {
      const v = op[0];
      const type = v === '(' ? 'lp' : v === ')' ? 'rp' : v === ',' || v === ';' ? 'comma' : v === ':' ? 'colon' : 'op';
      tokens.push({ type, value: v, start: i, end: i + 1 + (v.length - 1) });
      i += v.length;
      continue;
    }
    throw err('#ERROR!');
  }
  return tokens;
}

function parseRef(text) {
  const m = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(text);
  if (!m) return null;
  return { col: columnIndex(m[2]), row: Number(m[4]) - 1, absCol: m[1] === '$', absRow: m[3] === '$' };
}

const refText = (r) => `${r.absCol ? '$' : ''}${columnName(r.col)}${r.absRow ? '$' : ''}${r.row + 1}`;

// ───────────────────────── parser (Excel precedence: comparison < & < + - < * / < ^ < unary - < %)

function parse(tokens) {
  let p = 0;
  const peek = () => tokens[p];
  const take = () => tokens[p++];
  const expectType = (type) => { const tok = take(); if (!tok || tok.type !== type) throw err('#ERROR!'); return tok; };
  const binary = (next, ops) => () => {
    let left = next();
    while (peek()?.type === 'op' && ops.includes(peek().value)) {
      const op = take().value;
      left = { k: 'bin', op, left, right: next() };
    }
    return left;
  };
  const primary = () => {
    const tok = take();
    if (!tok) throw err('#ERROR!');
    if (tok.type === 'num') return { k: 'lit', v: tok.value };
    if (tok.type === 'str') return { k: 'lit', v: tok.value };
    if (tok.type === 'ref') {
      if (peek()?.type === 'colon') {
        take();
        const end = expectType('ref');
        return { k: 'range', a: parseRef(tok.value), b: parseRef(end.value) };
      }
      return { k: 'ref', r: parseRef(tok.value) };
    }
    if (tok.type === 'col') {
      expectType('colon');
      const end = expectType('col');
      const a = columnIndex(tok.value.replace('$', ''));
      const b = columnIndex(end.value.replace('$', ''));
      return { k: 'cols', a: Math.min(a, b), b: Math.max(a, b) };
    }
    if (tok.type === 'rowref') {
      expectType('colon');
      const end = expectType('rowref');
      const a = Number(tok.value.replace('$', '')) - 1;
      const b = Number(end.value.replace('$', '')) - 1;
      return { k: 'rows', a: Math.min(a, b), b: Math.max(a, b) };
    }
    if (tok.type === 'name') {
      if (peek()?.type === 'lp') {
        take();
        const args = [];
        if (peek()?.type !== 'rp') {
          for (;;) {
            args.push(peek()?.type === 'comma' || peek()?.type === 'rp' ? { k: 'lit', v: null } : comparison());
            if (peek()?.type === 'comma') { take(); continue; }
            break;
          }
        }
        expectType('rp');
        return { k: 'call', name: tok.value, args };
      }
      if (tok.value === 'TRUE') return { k: 'lit', v: true };
      if (tok.value === 'FALSE') return { k: 'lit', v: false };
      return { k: 'lit', v: err('#NAME?') };
    }
    if (tok.type === 'lp') { const inner = comparison(); expectType('rp'); return inner; }
    if (tok.type === 'op' && (tok.value === '-' || tok.value === '+')) {
      const operand = unary();
      return tok.value === '-' ? { k: 'neg', x: operand } : operand;
    }
    throw err('#ERROR!');
  };
  const percent = () => {
    let x = primary();
    while (peek()?.type === 'op' && peek().value === '%') { take(); x = { k: 'pct', x }; }
    return x;
  };
  const unary = () => percent();
  const power = binary(unary, ['^']);
  const product = binary(power, ['*', '/']);
  const sum = binary(product, ['+', '-']);
  const concat = binary(sum, ['&']);
  const comparison = binary(concat, ['=', '<>', '<', '>', '<=', '>=']);
  const tree = comparison();
  if (p !== tokens.length) throw err('#ERROR!');
  return tree;
}

const cache = new Map();
function compile(formula) {
  if (cache.has(formula)) return cache.get(formula);
  let tree;
  try { tree = parse(tokenize(formula.slice(1))); } catch (e) { tree = { k: 'lit', v: isError(e) ? e : err('#ERROR!') }; }
  if (cache.size > 5000) cache.clear();
  cache.set(formula, tree);
  return tree;
}

// ───────────────────────── values

const toNumber = (v) => {
  if (isError(v)) return v;
  if (v === null || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const lit = literalValue(String(v));
  return typeof lit === 'number' ? lit : err('#VALUE!');
};
const toText = (v) => {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return formatNumber(v);
  return String(v);
};
const toBool = (v) => {
  if (isError(v)) return v;
  if (typeof v === 'boolean') return v;
  if (v === null || v === '') return false;
  if (typeof v === 'number') return v !== 0;
  if (/^true$/i.test(v)) return true;
  if (/^false$/i.test(v)) return false;
  return err('#VALUE!');
};

/** Numbers as Excel shows them in a general cell: up to 15 significant digits, no float noise. */
export function formatNumber(n) {
  if (!Number.isFinite(n)) return '#NUM!';
  if (Object.is(n, -0)) return '0';
  const rounded = Number(n.toPrecision(15));
  if (Math.abs(rounded) >= 1e15 || (Math.abs(rounded) < 1e-9 && rounded !== 0)) return rounded.toExponential(6).replace(/\.?0+e/, 'E').replace('e', 'E');
  return String(rounded);
}

const flat = (args) => args.flatMap((a) => (Array.isArray(a) ? a.flat() : [a]));

function compare(a, b, op) {
  if (isError(a)) return a;
  if (isError(b)) return b;
  const norm = (v) => (v === null ? (typeof (v === a ? b : a) === 'number' ? 0 : '') : v);
  let x = norm(a);
  let y = norm(b);
  let c;
  if (typeof x === 'number' && typeof y === 'number') c = x - y;
  else if (typeof x === 'boolean' && typeof y === 'boolean') c = Number(x) - Number(y);
  else if (typeof x === 'number') c = -1; // Excel: numbers sort before text
  else if (typeof y === 'number') c = 1;
  else { x = toText(x).toLowerCase(); y = toText(y).toLowerCase(); c = x < y ? -1 : x > y ? 1 : 0; }
  return { '=': c === 0, '<>': c !== 0, '<': c < 0, '>': c > 0, '<=': c <= 0, '>=': c >= 0 }[op];
}

/** COUNTIF-style criteria: 5, ">5", "<>x", "=x", "ab*", "?b". */
function criterion(crit) {
  if (typeof crit === 'number' || typeof crit === 'boolean') return (v) => compare(v, crit, '=') === true;
  const s = toText(crit);
  const m = /^(<>|<=|>=|=|<|>)?(.*)$/s.exec(s);
  const op = m[1] ?? '=';
  const rhsText = m[2];
  const rhs = literalValue(rhsText);
  if (typeof rhs === 'string' && (op === '=' || op === '<>') && /[*?]/.test(rhsText)) {
    const re = new RegExp(`^${rhsText.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
    return (v) => (re.test(toText(v)) === (op === '='));
  }
  if (rhsText === '' && op === '=') return (v) => v === null || v === '';
  if (rhsText === '' && op === '<>') return (v) => !(v === null || v === '');
  return (v) => {
    if (v === null && typeof rhs === 'number') return false;
    if (typeof rhs === 'number' && typeof v !== 'number') return op === '<>';
    return compare(v, rhs, op) === true;
  };
}

const numbersOf = (args) => flat(args).filter((v) => typeof v === 'number');
const firstError = (list) => list.find(isError);

function roundTo(n, digits, mode) {
  const f = 10 ** digits;
  const x = n * f;
  const r = mode === 'up' ? Math.sign(x) * Math.ceil(Math.abs(x) - 1e-9) : mode === 'down' ? Math.trunc(x + Math.sign(x) * 1e-9) : Math.sign(x) * Math.round(Math.abs(x) + 1e-9);
  return r / f;
}

/** TEXT(value, format) for the common formats: 0, 0.00, #,##0, #,##0.00, 0%, 0.0%. */
function textFormat(n, format) {
  const f = String(format);
  const pct = f.endsWith('%');
  const body = pct ? f.slice(0, -1) : f;
  const decimals = (body.split('.')[1] ?? '').replace(/[^0#]/g, '').length;
  const grouped = body.includes(',');
  const v = pct ? n * 100 : n;
  let s = roundTo(v, decimals).toFixed(decimals);
  if (grouped) { const [i, d] = s.split('.'); s = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (d ? `.${d}` : ''); }
  return pct ? `${s}%` : s;
}

const DAY_MS = 86400000;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const serialOf = (date) => (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - EXCEL_EPOCH) / DAY_MS;

const FUNCTIONS = {
  SUM: (args) => firstError(flat(args)) ?? numbersOf(args).reduce((a, b) => a + b, 0),
  PRODUCT: (args) => firstError(flat(args)) ?? numbersOf(args).reduce((a, b) => a * b, 1),
  AVERAGE: (args) => { const e = firstError(flat(args)); if (e) return e; const n = numbersOf(args); return n.length ? n.reduce((a, b) => a + b, 0) / n.length : err('#DIV/0!'); },
  MIN: (args) => firstError(flat(args)) ?? (numbersOf(args).length ? Math.min(...numbersOf(args)) : 0),
  MAX: (args) => firstError(flat(args)) ?? (numbersOf(args).length ? Math.max(...numbersOf(args)) : 0),
  MEDIAN: (args) => { const n = numbersOf(args).sort((a, b) => a - b); if (!n.length) return err('#NUM!'); const m = Math.floor(n.length / 2); return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2; },
  STDEV: (args) => { const n = numbersOf(args); if (n.length < 2) return err('#DIV/0!'); const mean = n.reduce((a, b) => a + b, 0) / n.length; return Math.sqrt(n.reduce((a, b) => a + (b - mean) ** 2, 0) / (n.length - 1)); },
  VAR: (args) => { const n = numbersOf(args); if (n.length < 2) return err('#DIV/0!'); const mean = n.reduce((a, b) => a + b, 0) / n.length; return n.reduce((a, b) => a + (b - mean) ** 2, 0) / (n.length - 1); },
  COUNT: (args) => numbersOf(args).length,
  COUNTA: (args) => flat(args).filter((v) => v !== null && v !== '').length,
  COUNTBLANK: (args) => flat(args).filter((v) => v === null || v === '').length,
  COUNTIF: ([range, crit]) => { const test = criterion(crit); return flat([range]).filter((v) => test(v)).length; },
  SUMIF: ([range, crit, sumRange]) => {
    const test = criterion(crit);
    const keys = flat([range]);
    const values = sumRange === undefined ? keys : flat([sumRange]);
    return keys.reduce((total, v, i) => (test(v) && typeof values[i] === 'number' ? total + values[i] : total), 0);
  },
  AVERAGEIF: ([range, crit, avgRange]) => {
    const test = criterion(crit);
    const keys = flat([range]);
    const values = avgRange === undefined ? keys : flat([avgRange]);
    const picked = keys.map((v, i) => (test(v) ? values[i] : undefined)).filter((v) => typeof v === 'number');
    return picked.length ? picked.reduce((a, b) => a + b, 0) / picked.length : err('#DIV/0!');
  },
  ABS: ([x]) => num1(x, Math.abs),
  SQRT: ([x]) => num1(x, (n) => (n < 0 ? err('#NUM!') : Math.sqrt(n))),
  INT: ([x]) => num1(x, Math.floor),
  POWER: ([a, b]) => num2(a, b, (x, y) => x ** y),
  MOD: ([a, b]) => num2(a, b, (x, y) => (y === 0 ? err('#DIV/0!') : x - y * Math.floor(x / y))),
  ROUND: ([x, d]) => num2(x, d ?? 0, (n, k) => roundTo(n, Math.trunc(k))),
  ROUNDUP: ([x, d]) => num2(x, d ?? 0, (n, k) => roundTo(n, Math.trunc(k), 'up')),
  ROUNDDOWN: ([x, d]) => num2(x, d ?? 0, (n, k) => roundTo(n, Math.trunc(k), 'down')),
  PI: () => Math.PI,
  IF: () => null, // lazy: see call()
  IFERROR: () => null, // lazy
  AND: (args) => { const list = flat(args).filter((v) => v !== null).map(toBool); return firstError(list) ?? list.every(Boolean); },
  OR: (args) => { const list = flat(args).filter((v) => v !== null).map(toBool); return firstError(list) ?? list.some(Boolean); },
  NOT: ([x]) => { const b = toBool(x); return isError(b) ? b : !b; },
  ISBLANK: ([x]) => x === null || x === '',
  ISNUMBER: ([x]) => typeof x === 'number',
  ISTEXT: ([x]) => typeof x === 'string' && x !== '',
  ISERROR: ([x]) => isError(x),
  LEN: ([x]) => txt1(x, (s) => s.length),
  UPPER: ([x]) => txt1(x, (s) => s.toUpperCase()),
  LOWER: ([x]) => txt1(x, (s) => s.toLowerCase()),
  PROPER: ([x]) => txt1(x, (s) => s.toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (m, a, b) => a + b.toUpperCase())),
  TRIM: ([x]) => txt1(x, (s) => s.trim().replace(/ +/g, ' ')),
  LEFT: ([x, n]) => txtN(x, n ?? 1, (s, k) => s.slice(0, k)),
  RIGHT: ([x, n]) => txtN(x, n ?? 1, (s, k) => (k ? s.slice(-k) : '')),
  MID: ([x, start, n]) => { const a = toNumber(start); const b = toNumber(n); if (isError(a)) return a; if (isError(b)) return b; return txt1(x, (s) => s.substr(Math.max(0, a - 1), Math.max(0, b))); },
  REPT: ([x, n]) => txtN(x, n, (s, k) => s.repeat(Math.max(0, k))),
  CONCAT: (args) => firstError(flat(args)) ?? flat(args).map(toText).join(''),
  CONCATENATE: (args) => firstError(flat(args)) ?? flat(args).map(toText).join(''),
  TEXTJOIN: ([sep, skipEmpty, ...rest]) => { const list = flat(rest); const e = firstError(list); if (e) return e; return list.filter((v) => !(toBool(skipEmpty) === true && (v === null || v === ''))).map(toText).join(toText(sep)); },
  SUBSTITUTE: ([x, from, to]) => txt1(x, (s) => (toText(from) ? s.split(toText(from)).join(toText(to)) : s)),
  FIND: ([needle, hay, start]) => { const s = toText(hay); const i = s.indexOf(toText(needle), (start === undefined ? 1 : toNumber(start)) - 1); return i < 0 ? err('#VALUE!') : i + 1; },
  SEARCH: ([needle, hay, start]) => { const s = toText(hay).toLowerCase(); const i = s.indexOf(toText(needle).toLowerCase(), (start === undefined ? 1 : toNumber(start)) - 1); return i < 0 ? err('#VALUE!') : i + 1; },
  VALUE: ([x]) => { const n = toNumber(x); return n; },
  TEXT: ([x, format]) => { const n = toNumber(x); return isError(n) ? n : textFormat(n, toText(format)); },
  TODAY: () => serialOf(new Date()),
  NOW: () => (Date.now() - EXCEL_EPOCH - new Date().getTimezoneOffset() * 60000) / DAY_MS,
  DATE: ([y, m, d]) => { const [a, b, c] = [y, m, d].map(toNumber); if ([a, b, c].some(isError)) return err('#VALUE!'); return (Date.UTC(a, b - 1, c) - EXCEL_EPOCH) / DAY_MS; },
  YEAR: ([x]) => num1(x, (n) => new Date(EXCEL_EPOCH + n * DAY_MS).getUTCFullYear()),
  MONTH: ([x]) => num1(x, (n) => new Date(EXCEL_EPOCH + n * DAY_MS).getUTCMonth() + 1),
  DAY: ([x]) => num1(x, (n) => new Date(EXCEL_EPOCH + n * DAY_MS).getUTCDate()),
  ROWS: ([range]) => (Array.isArray(range) ? range.length : 1),
  COLUMNS: ([range]) => (Array.isArray(range) ? (range[0]?.length ?? 0) : 1),
  INDEX: ([range, r, c]) => {
    const rows = Array.isArray(range) ? range : [[range]];
    const i = toNumber(r ?? 1);
    const j = toNumber(c ?? 1);
    if (isError(i) || isError(j)) return err('#VALUE!');
    const row = rows.length === 1 && c === undefined ? rows[0] : rows[(i || 1) - 1];
    const value = rows.length === 1 && c === undefined ? row?.[(i || 1) - 1] : row?.[(j || 1) - 1];
    return value === undefined ? err('#REF!') : value;
  },
  MATCH: ([needle, range, type]) => {
    const list = flat([range]);
    const mode = type === undefined ? 1 : toNumber(type);
    if (mode === 0) { const test = criterion(typeof needle === 'string' ? needle : needle); const i = list.findIndex((v) => test(v)); return i < 0 ? err('#N/A') : i + 1; }
    let found = -1;
    for (let i = 0; i < list.length; i += 1) { if (list[i] === null) continue; const ok = mode > 0 ? compare(list[i], needle, '<=') : compare(list[i], needle, '>='); if (ok === true) found = i; else break; }
    return found < 0 ? err('#N/A') : found + 1;
  },
  VLOOKUP: ([needle, range, colNo, approx]) => {
    if (!Array.isArray(range)) return err('#REF!');
    const c = toNumber(colNo);
    if (isError(c) || c < 1 || c > (range[0]?.length ?? 0)) return err('#REF!');
    const exact = approx !== undefined && toBool(approx) === false;
    if (exact) {
      const test = criterion(typeof needle === 'string' ? needle : needle);
      const row = range.find((r) => test(r[0]));
      return row ? row[c - 1] : err('#N/A');
    }
    let found = null;
    for (const row of range) { if (row[0] === null) continue; if (compare(row[0], needle, '<=') === true) found = row; else break; }
    return found ? found[c - 1] : err('#N/A');
  },
  HLOOKUP: ([needle, range, rowNo, approx]) => {
    if (!Array.isArray(range)) return err('#REF!');
    const transposed = (range[0] ?? []).map((_, j) => range.map((row) => row[j]));
    return FUNCTIONS.VLOOKUP([needle, transposed, rowNo, approx]);
  },
};

function num1(x, fn) { const n = toNumber(x); return isError(n) ? n : fn(n); }
function num2(a, b, fn) { const x = toNumber(a); if (isError(x)) return x; const y = toNumber(b); if (isError(y)) return y; return fn(x, y); }
function txt1(x, fn) { if (isError(x)) return x; return fn(toText(x)); }
function txtN(x, n, fn) { if (isError(x)) return x; const k = toNumber(n); if (isError(k)) return k; return fn(toText(x), Math.trunc(k)); }

export const FUNCTION_NAMES = Object.keys(FUNCTIONS).sort();

// ───────────────────────── evaluation

/**
 * Values of a table whose raw cell texts come from rawAt(row, col) ('' past the edges).
 * size() gives { rows, cols } so whole-column ranges stop at the data.
 */
export function createEvaluator(rawAt, size) {
  const memo = new Map();
  const busy = new Set();

  const value = (row, col) => {
    const key = row * 16384 + col;
    if (memo.has(key)) return memo.get(key);
    const raw = rawAt(row, col);
    if (!isFormula(raw)) { const v = literalValue(raw); memo.set(key, v); return v; }
    if (busy.has(key)) return err('#CIRC!');
    busy.add(key);
    let v;
    try {
      v = evaluate(compile(raw));
      if (Array.isArray(v)) v = v[0]?.[0] ?? null; // a range on its own shows its first cell
      if (typeof v === 'number' && !Number.isFinite(v)) v = err('#NUM!');
    } catch (e) {
      v = isError(e) ? e : err('#ERROR!');
    }
    busy.delete(key);
    memo.set(key, v);
    return v;
  };

  const rangeValues = (r0, c0, r1, c1) => {
    const out = [];
    for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r += 1) {
      const row = [];
      for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c += 1) row.push(value(r, c));
      out.push(row);
    }
    return out;
  };

  function evaluate(node) {
    switch (node.k) {
      case 'lit': return node.v;
      case 'ref': {
        if (!node.r || node.r.row < 0 || node.r.col < 0) return err('#REF!');
        const v = value(node.r.row, node.r.col);
        return v;
      }
      case 'range': {
        if (!node.a || !node.b) return err('#REF!');
        return rangeValues(node.a.row, node.a.col, node.b.row, node.b.col);
      }
      case 'cols': { const { rows } = size(); return rangeValues(0, node.a, Math.max(0, rows - 1), node.b); }
      case 'rows': { const { cols } = size(); return rangeValues(node.a, 0, node.b, Math.max(0, cols - 1)); }
      case 'neg': { const n = toNumber(scalar(evaluate(node.x))); return isError(n) ? n : -n; }
      case 'pct': { const n = toNumber(scalar(evaluate(node.x))); return isError(n) ? n : n / 100; }
      case 'bin': return binaryOp(node.op, scalar(evaluate(node.left)), scalar(evaluate(node.right)));
      case 'call': return call(node);
      default: return err('#ERROR!');
    }
  }

  const scalar = (v) => (Array.isArray(v) ? (v[0]?.[0] ?? null) : v);

  function binaryOp(op, a, b) {
    if (['=', '<>', '<', '>', '<=', '>='].includes(op)) return compare(a, b, op);
    if (op === '&') { if (isError(a)) return a; if (isError(b)) return b; return toText(a) + toText(b); }
    const x = toNumber(a);
    if (isError(x)) return x;
    const y = toNumber(b);
    if (isError(y)) return y;
    switch (op) {
      case '+': return x + y;
      case '-': return x - y;
      case '*': return x * y;
      case '/': return y === 0 ? err('#DIV/0!') : x / y;
      case '^': return x ** y;
      default: return err('#ERROR!');
    }
  }

  function call(node) {
    const { name, args } = node;
    if (name === 'IF') {
      const test = toBool(scalar(evaluate(args[0] ?? { k: 'lit', v: false })));
      if (isError(test)) return test;
      const branch = test ? args[1] : args[2];
      if (!branch) return test ? 0 : false;
      return scalar(evaluate(branch));
    }
    if (name === 'IFERROR') {
      const v = scalar(evaluate(args[0] ?? { k: 'lit', v: null }));
      return isError(v) ? scalar(evaluate(args[1] ?? { k: 'lit', v: '' })) : v;
    }
    const fn = FUNCTIONS[name];
    if (!fn) return err('#NAME?');
    const values = args.map((a) => {
      const v = evaluate(a);
      return a.k === 'range' || a.k === 'cols' || a.k === 'rows' ? v : scalar(v);
    });
    // Direct (non-range) arguments that are errors stop most functions, like Excel.
    return fn(values);
  }

  return {
    value,
    display: (row, col) => displayValue(value(row, col)),
    clear: () => memo.clear(),
  };
}

/** What a cell shows for a value. */
export function displayValue(v) {
  if (v === null || v === undefined) return '';
  if (isError(v)) return v.error;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return formatNumber(v);
  return String(v);
}

// ───────────────────────── moving references

/** Each reference in a formula through fn(ref) → ref | null (null: #REF!). Strings are left alone. */
function mapReferences(formula, fn, fnCol = null, fnRow = null) {
  if (!isFormula(formula)) return formula;
  let tokens;
  try { tokens = tokenize(formula.slice(1)); } catch { return formula; }
  const body = formula.slice(1);
  let out = '';
  let at = 0;
  for (const tok of tokens) {
    let replacement = null;
    if (tok.type === 'ref') {
      const r = parseRef(tok.value);
      const moved = r ? fn(r) : null;
      replacement = moved && moved.row >= 0 && moved.col >= 0 ? refText(moved) : '#REF!';
    } else if (tok.type === 'col' && fnCol) {
      const abs = tok.value.startsWith('$');
      const c = fnCol(columnIndex(tok.value.replace('$', '')), abs);
      replacement = c === null || c < 0 ? '#REF!' : `${abs ? '$' : ''}${columnName(c)}`;
    } else if (tok.type === 'rowref' && fnRow) {
      const abs = tok.value.startsWith('$');
      const r = fnRow(Number(tok.value.replace('$', '')) - 1, abs);
      replacement = r === null || r < 0 ? '#REF!' : `${abs ? '$' : ''}${r + 1}`;
    }
    if (replacement === null) continue;
    out += body.slice(at, tok.start) + replacement;
    at = tok.end;
  }
  return `=${out}${body.slice(at)}`;
}

/** A formula copied dRow rows down and dCol columns right: relative references follow, $ ones stay. */
export function shiftFormula(formula, dRow, dCol) {
  return mapReferences(
    formula,
    (r) => ({ ...r, row: r.absRow ? r.row : r.row + dRow, col: r.absCol ? r.col : r.col + dCol }),
    (c, abs) => (abs ? c : c + dCol),
    (r, abs) => (abs ? r : r + dRow),
  );
}

/**
 * References after rows (axis 'row') or columns (axis 'col') were inserted at `at` (count > 0) or
 * deleted from `at` (count < 0): those past the change move, those inside a deleted block become #REF!.
 */
export function moveReferences(formula, axis, at, count) {
  const move = (i) => {
    if (i < at) return i;
    if (count > 0) return i + count;
    return i < at - count ? null : i + count;
  };
  return mapReferences(
    formula,
    (r) => {
      const i = axis === 'row' ? r.row : r.col;
      const m = move(i);
      if (m === null) return null;
      return axis === 'row' ? { ...r, row: m } : { ...r, col: m };
    },
    axis === 'col' ? (c) => move(c) : null,
    axis === 'row' ? (r) => move(r) : null,
  );
}
