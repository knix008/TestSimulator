// package tables: spreadsheet-style formulas and number formats (DOM-free, unit-tested).
//   =SUM(A1:A5)  =AVERAGE(B2:B9)  =MIN(…) =MAX(…) =COUNT(…) =A1*2+B3/4  =(A1+A2)^2  =10%  =IF(A1>5,"big","small")
// References: column letters + row number (A1 = top-left cell), ranges A1:C3, absolute $A$1 accepted.
// Values: numbers, strings, booleans; errors are strings starting with '#' (#DIV/0!, #REF!, #NAME?, #VALUE!, #CYCLE!).

export const colName = (i) => { let n = i + 1, s = ''; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
export const refName = (r, c) => `${colName(c)}${r + 1}`;
export function parseRef(s) {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,6})$/i.exec(String(s).trim());
  if (!m) return null;
  let c = 0;
  for (const ch of m[1].toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64);
  return { r: Number(m[2]) - 1, c: c - 1 };
}
export function parseRange(s) {
  const [a, b] = String(s).split(':');
  const p = parseRef(a), q = b ? parseRef(b) : p;
  if (!p || !q) return null;
  return { r0: Math.min(p.r, q.r), c0: Math.min(p.c, q.c), r1: Math.max(p.r, q.r), c1: Math.max(p.c, q.c) };
}

const isErr = (v) => typeof v === 'string' && /^#[A-Z/0!?]+[!?]?$/.test(v);
class FErr extends Error { constructor(code) { super(code); this.code = code; } }

// ── tokenizer ──
function tokenize(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '"') { let j = i + 1, s = ''; while (j < src.length) { if (src[j] === '"' && src[j + 1] === '"') { s += '"'; j += 2; continue; } if (src[j] === '"') break; s += src[j++]; } out.push({ t: 'str', v: s }); i = j + 1; continue; }
    let m = /^\d+(\.\d+)?([eE][+-]?\d+)?|^\.\d+/.exec(src.slice(i));
    if (m) { out.push({ t: 'num', v: Number(m[0]) }); i += m[0].length; continue; }
    m = /^\$?[A-Za-z]{1,3}\$?\d{1,6}(:\$?[A-Za-z]{1,3}\$?\d{1,6})?(?![A-Za-z0-9_(])/.exec(src.slice(i));
    if (m) { out.push({ t: m[1] ? 'range' : 'ref', v: m[0] }); i += m[0].length; continue; }
    m = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i));
    if (m) { const name = m[0].toUpperCase(); out.push(name === 'TRUE' || name === 'FALSE' ? { t: 'bool', v: name === 'TRUE' } : { t: 'name', v: name }); i += m[0].length; continue; }
    m = /^(<>|<=|>=|[-+*/^&%(),:;=<>])/.exec(src.slice(i));
    if (m) { out.push({ t: 'op', v: m[0] === ';' ? ',' : m[0] }); i += m[0].length; continue; }
    throw new FErr('#NAME?');
  }
  return out;
}

// ── parser → AST ──
function parse(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const eat = (v) => { if (toks[p]?.t === 'op' && toks[p].v === v) { p++; return true; } return false; };
  const need = (v) => { if (!eat(v)) throw new FErr('#VALUE!'); };
  function cmp() { let a = cat(); for (;;) { const t = peek(); if (t?.t === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(t.v)) { p++; a = { k: 'bin', op: t.v, a, b: cat() }; } else return a; } }
  function cat() { let a = add(); while (eat('&')) a = { k: 'bin', op: '&', a, b: add() }; return a; }
  function add() { let a = mul(); for (;;) { if (eat('+')) a = { k: 'bin', op: '+', a, b: mul() }; else if (eat('-')) a = { k: 'bin', op: '-', a, b: mul() }; else return a; } }
  function mul() { let a = pow(); for (;;) { if (eat('*')) a = { k: 'bin', op: '*', a, b: pow() }; else if (eat('/')) a = { k: 'bin', op: '/', a, b: pow() }; else return a; } }
  function pow() { let a = unary(); while (eat('^')) a = { k: 'bin', op: '^', a, b: unary() }; return a; }
  function unary() { if (eat('-')) return { k: 'neg', a: unary() }; if (eat('+')) return unary(); return postfix(); }
  function postfix() { let a = prim(); while (eat('%')) a = { k: 'pct', a }; return a; }
  function prim() {
    const t = toks[p++];
    if (!t) throw new FErr('#VALUE!');
    if (t.t === 'num') return { k: 'num', v: t.v };
    if (t.t === 'str') return { k: 'str', v: t.v };
    if (t.t === 'bool') return { k: 'bool', v: t.v };
    if (t.t === 'ref') return { k: 'ref', ref: parseRef(t.v) };
    if (t.t === 'range') return { k: 'range', rg: parseRange(t.v) };
    if (t.t === 'name') {
      if (!eat('(')) throw new FErr('#NAME?');
      const args = [];
      if (!eat(')')) { do args.push(cmp()); while (eat(',')); need(')'); }
      return { k: 'fn', name: t.v, args };
    }
    if (t.t === 'op' && t.v === '(') { const e = cmp(); need(')'); return e; }
    throw new FErr('#VALUE!');
  }
  const ast = cmp();
  if (p < toks.length) throw new FErr('#VALUE!');
  return ast;
}

const toNum = (v) => {
  if (isErr(v)) throw new FErr(v);
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === '' || v == null) return 0;
  const n = parseNumber(v);
  if (n === null) throw new FErr('#VALUE!');
  return n;
};
const flat = (args) => args.flatMap((a) => (Array.isArray(a) ? a : [a]));
const nums = (args) => flat(args).filter((v) => { if (isErr(v)) throw new FErr(v); return typeof v === 'number'; });
const FN = {
  SUM: (a) => nums(a).reduce((s, x) => s + x, 0),
  AVERAGE: (a) => { const n = nums(a); if (!n.length) throw new FErr('#DIV/0!'); return n.reduce((s, x) => s + x, 0) / n.length; },
  AVG: (a) => FN.AVERAGE(a),
  MIN: (a) => { const n = nums(a); return n.length ? Math.min(...n) : 0; },
  MAX: (a) => { const n = nums(a); return n.length ? Math.max(...n) : 0; },
  COUNT: (a) => nums(a).length,
  COUNTA: (a) => flat(a).filter((v) => v !== '' && v != null).length,
  PRODUCT: (a) => nums(a).reduce((s, x) => s * x, 1),
  MEDIAN: (a) => { const n = nums(a).sort((x, y) => x - y); if (!n.length) throw new FErr('#VALUE!'); const m = n.length >> 1; return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2; },
  ROUND: (a) => { const v = toNum(a[0]), d = a[1] === undefined ? 0 : toNum(a[1]); const k = 10 ** d; return Math.round(v * k) / k; },
  ROUNDUP: (a) => { const v = toNum(a[0]), k = 10 ** (a[1] === undefined ? 0 : toNum(a[1])); return Math.sign(v) * Math.ceil(Math.abs(v) * k) / k; },
  ROUNDDOWN: (a) => { const v = toNum(a[0]), k = 10 ** (a[1] === undefined ? 0 : toNum(a[1])); return Math.sign(v) * Math.floor(Math.abs(v) * k) / k; },
  INT: (a) => Math.floor(toNum(a[0])),
  ABS: (a) => Math.abs(toNum(a[0])),
  SQRT: (a) => { const v = toNum(a[0]); if (v < 0) throw new FErr('#NUM!'); return Math.sqrt(v); },
  POWER: (a) => toNum(a[0]) ** toNum(a[1]),
  MOD: (a) => { const d = toNum(a[1]); if (!d) throw new FErr('#DIV/0!'); const v = toNum(a[0]); return v - d * Math.floor(v / d); },
  IF: (a) => (truthy(a[0]) ? a[1] ?? true : a[2] ?? false),
  AND: (a) => flat(a).every(truthy),
  OR: (a) => flat(a).some(truthy),
  NOT: (a) => !truthy(a[0]),
  CONCAT: (a) => flat(a).map(str).join(''),
  CONCATENATE: (a) => FN.CONCAT(a),
  LEN: (a) => str(a[0]).length,
  UPPER: (a) => str(a[0]).toUpperCase(),
  LOWER: (a) => str(a[0]).toLowerCase(),
  PI: () => Math.PI,
};
export const FUNCTIONS = Object.keys(FN);
const truthy = (v) => { if (isErr(v)) throw new FErr(v); return typeof v === 'string' ? v !== '' && v.toUpperCase() !== 'FALSE' : !!v; };
const str = (v) => { if (isErr(v)) throw new FErr(v); if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'; if (typeof v === 'number') return String(+v.toPrecision(12)); return String(v ?? ''); };

function evalNode(n, get) {
  switch (n.k) {
    case 'num': case 'str': case 'bool': return n.v;
    case 'ref': return get(n.ref.r, n.ref.c);
    case 'range': { const out = []; for (let r = n.rg.r0; r <= n.rg.r1; r++) for (let c = n.rg.c0; c <= n.rg.c1; c++) out.push(get(r, c)); return out; }
    case 'neg': return -toNum(evalNode(n.a, get));
    case 'pct': return toNum(evalNode(n.a, get)) / 100;
    case 'fn': {
      const f = FN[n.name];
      if (!f) throw new FErr('#NAME?');
      if (n.name === 'IF') { const c = evalNode(n.args[0], get); return truthy(c) ? (n.args[1] ? evalNode(n.args[1], get) : true) : (n.args[2] ? evalNode(n.args[2], get) : false); }
      return f(n.args.map((a) => evalNode(a, get)));
    }
    case 'bin': {
      const a = evalNode(n.a, get), b = evalNode(n.b, get);
      if (Array.isArray(a) || Array.isArray(b)) throw new FErr('#VALUE!');
      switch (n.op) {
        case '+': return toNum(a) + toNum(b);
        case '-': return toNum(a) - toNum(b);
        case '*': return toNum(a) * toNum(b);
        case '/': { const d = toNum(b); if (d === 0) throw new FErr('#DIV/0!'); return toNum(a) / d; }
        case '^': return toNum(a) ** toNum(b);
        case '&': return str(a) + str(b);
        default: {
          if (isErr(a)) throw new FErr(a); if (isErr(b)) throw new FErr(b);
          const na = typeof a === 'number' ? a : parseNumber(a), nb = typeof b === 'number' ? b : parseNumber(b);
          const x = na !== null && nb !== null ? na : String(a).toLowerCase(), y = na !== null && nb !== null ? nb : String(b).toLowerCase();
          return { '=': x === y, '<>': x !== y, '<': x < y, '>': x > y, '<=': x <= y, '>=': x >= y }[n.op];
        }
      }
    }
    default: throw new FErr('#VALUE!');
  }
}

/** Parses a number typed into a cell: 1,234.5  $12  ₩1,000  45%  (3.5)  → number | null. */
export function parseNumber(s) {
  if (typeof s === 'number') return s;
  let t = String(s ?? '').trim();
  if (!t) return null;
  let neg = false;
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
  const pct = /%$/.test(t);
  t = t.replace(/%$/, '').replace(/^[-+]?[$€£¥₩]|[$€£¥₩]$/g, (m) => m.replace(/[$€£¥₩]/, '')).replace(/[$€£¥₩]/g, '').replace(/,(?=\d{3}(\D|$))/g, '').trim();
  if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t)) return null;
  let v = Number(t);
  if (pct) v /= 100;
  return neg ? -v : v;
}
/** Dates typed into a cell (2026-12-02, 2026/12/2, 12/2/2026) → spreadsheet serial day number | null. */
export function parseDate(s) {
  const t = String(s ?? '').trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
  let y, mo, d;
  if (m) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t))) [mo, d, y] = [+m[1], +m[2], +m[3]];
  else return null;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return Math.round((Date.UTC(y, mo - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
}
export const serialToDate = (n) => new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);

/** A typed value: number | date serial | boolean | string. */
export function literal(raw) {
  const s = String(raw ?? '');
  if (s.trim() === '') return '';
  const n = parseNumber(s);
  if (n !== null) return n;
  const d = parseDate(s);
  if (d !== null) return d;
  if (/^(true|false)$/i.test(s.trim())) return /^true$/i.test(s.trim());
  return s;
}

/** Evaluates one formula string (with or without '=') against get(r, c). */
export function evaluate(src, get = () => '') {
  try {
    const ast = parse(String(src).replace(/^=/, ''));
    const v = evalNode(ast, get);
    if (Array.isArray(v)) return v[0] ?? '';
    if (typeof v === 'number' && !Number.isFinite(v)) return '#NUM!';
    return v;
  } catch (e) { return e instanceof FErr ? e.code : '#VALUE!'; }
}

/**
 * Evaluates a whole grid. raw(r, c) → the typed string ('=…' for formulas). Returns values[r][c].
 * Cycles give #CYCLE!, references outside the grid #REF!.
 */
export function evaluateGrid(raw, nRows, nCols) {
  const vals = Array.from({ length: nRows }, () => Array(nCols).fill(undefined));
  const state = Array.from({ length: nRows }, () => Array(nCols).fill(0));   // 0 new, 1 visiting, 2 done
  const get = (r, c) => {
    if (r < 0 || c < 0 || r >= nRows || c >= nCols) throw new FErr('#REF!');
    if (state[r][c] === 2) return vals[r][c];
    if (state[r][c] === 1) throw new FErr('#CYCLE!');
    state[r][c] = 1;
    const s = raw(r, c);
    let v;
    if (typeof s === 'string' && s.startsWith('=') && s.length > 1) {
      try { const ast = parse(s.slice(1)); v = evalNode(ast, get); if (Array.isArray(v)) v = v[0] ?? ''; if (typeof v === 'number' && !Number.isFinite(v)) v = '#NUM!'; } catch (e) { v = e instanceof FErr ? e.code : '#VALUE!'; }
    } else v = literal(s);
    vals[r][c] = v;
    state[r][c] = 2;
    return v;
  };
  for (let r = 0; r < nRows; r++) for (let c = 0; c < nCols; c++) { try { get(r, c); } catch (e) { vals[r][c] = e.code || '#VALUE!'; state[r][c] = 2; } }
  return vals;
}

// ── number formats ──
// fmt = { kind: 'auto'|'number'|'currency'|'percent'|'date'|'text', decimals: 2, sep: true, symbol: '$', date: 'iso'|'short'|'long' }
export const NUMBER_FORMATS = ['auto', 'number', 'currency', 'percent', 'date', 'text'];
export const CURRENCIES = ['$', '₩', '€', '£', '¥'];
export function formatValue(v, fmt, lang = 'en') {
  if (v === '' || v == null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (isErr(v)) return v;
  const kind = fmt?.kind || 'auto';
  if (typeof v !== 'number' || kind === 'text') return String(v);
  const dec = fmt?.decimals ?? (kind === 'currency' ? (fmt?.symbol === '₩' || fmt?.symbol === '¥' ? 0 : 2) : kind === 'percent' ? 0 : 2);
  const grp = (x, d) => x.toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-US', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: fmt?.sep !== false });
  switch (kind) {
    case 'number': return grp(v, dec);
    case 'currency': { const s = fmt?.symbol || '$'; return v < 0 ? `-${s}${grp(-v, dec)}` : `${s}${grp(v, dec)}`; }
    case 'percent': return `${grp(v * 100, dec)}%`;
    case 'date': {
      const d = serialToDate(v);
      const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, day = d.getUTCDate();
      if (fmt?.date === 'long') return d.toLocaleDateString(lang === 'ko' ? 'ko-KR' : 'en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
      if (fmt?.date === 'short') return lang === 'ko' ? `${y}. ${m}. ${day}.` : `${m}/${day}/${y}`;
      return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    default: return String(+v.toPrecision(12));
  }
}
