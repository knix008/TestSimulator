// Formulas of bases: small expressions over a note's properties, evaluated without eval().
//
//   price * quantity                      numbers: + - * / %   text: +   comparisons: == != < <= > >=
//   if(done, "✓", "")                     logic: && || !   and(a, b)  or(a, b)  not(a)
//   round(minutes / 60, 1)                round floor ceil abs min max sum avg
//   concat(file.name, " (", status, ")")  len lower upper trim concat join contains startsWith endsWith replace
//   dateDiff(due, today(), "days")        today now date year month day dateAdd dateDiff format
//   prop("cook time")                     a property whose name has spaces; number() string() list()
//
// A bare name is a note property; file.* are the file columns (file.name, file.mtime …); formula.x is
// another formula of the same base.

const FUNCTIONS = new Set(['if', 'and', 'or', 'not', 'round', 'floor', 'ceil', 'abs', 'min', 'max', 'sum', 'avg', 'len', 'lower', 'upper', 'trim', 'concat', 'join', 'contains', 'startsWith', 'endsWith', 'replace', 'number', 'string', 'list', 'today', 'now', 'date', 'year', 'month', 'day', 'dateAdd', 'dateDiff', 'format', 'prop', 'empty']);
export const FORMULA_FUNCTIONS = [...FUNCTIONS];

class FormulaError extends Error {}

function tokenize(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^\d*\.?\d+(?:e[+-]?\d+)?/i.exec(src.slice(i));
      out.push({ t: 'num', v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== c) { if (src[j] === '\\' && j + 1 < src.length) { j++; s += src[j] === 'n' ? '\n' : src[j]; } else s += src[j]; j++; }
      if (j >= src.length) throw new FormulaError('unclosed text');
      out.push({ t: 'str', v: s });
      i = j + 1;
      continue;
    }
    const id = /^[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_-]*)*/u.exec(src.slice(i));
    if (id) { out.push({ t: 'id', v: id[0] }); i += id[0].length; continue; }
    const op = /^(==|!=|<=|>=|&&|\|\||[-+*/%<>!(),])/.exec(src.slice(i));
    if (op) { out.push({ t: 'op', v: op[0] }); i += op[0].length; continue; }
    throw new FormulaError(`unexpected "${c}"`);
  }
  return out;
}

const PREC = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };

/** The expression as a tree; throws on a mistake. */
export function parseFormula(src) {
  const tokens = tokenize(String(src ?? ''));
  let k = 0;
  const peek = () => tokens[k];
  const take = (v) => { const tok = tokens[k]; if (!tok || (v && tok.v !== v)) throw new FormulaError(v ? `"${v}" expected` : 'unexpected end'); k++; return tok; };
  const primary = () => {
    const tok = take();
    if (tok.t === 'num') return { n: 'lit', v: tok.v };
    if (tok.t === 'str') return { n: 'lit', v: tok.v };
    if (tok.t === 'op' && tok.v === '(') { const e = expr(0); take(')'); return e; }
    if (tok.t === 'op' && (tok.v === '-' || tok.v === '!')) return { n: 'un', op: tok.v, a: primary() };
    if (tok.t === 'id') {
      if (tok.v === 'true' || tok.v === 'false') return { n: 'lit', v: tok.v === 'true' };
      if (tok.v === 'null') return { n: 'lit', v: null };
      if (peek()?.v === '(') {
        if (!FUNCTIONS.has(tok.v)) throw new FormulaError(`unknown function ${tok.v}`);
        take('(');
        const args = [];
        if (peek()?.v !== ')') { args.push(expr(0)); while (peek()?.v === ',') { take(','); args.push(expr(0)); } }
        take(')');
        return { n: 'call', f: tok.v, args };
      }
      return { n: 'ref', v: tok.v };
    }
    throw new FormulaError(`unexpected "${tok.v}"`);
  };
  const expr = (min) => {
    let left = primary();
    for (;;) {
      const tok = peek();
      if (!tok || tok.t !== 'op' || !(tok.v in PREC) || PREC[tok.v] < min) return left;
      k++;
      left = { n: 'bin', op: tok.v, a: left, b: expr(PREC[tok.v] + 1) };
    }
  };
  if (!tokens.length) return { n: 'lit', v: null };
  const tree = expr(0);
  if (k < tokens.length) throw new FormulaError(`unexpected "${tokens[k].v}"`);
  return tree;
}

// ───────────────────────── values

const isDate = (v) => v instanceof Date;
function toDate(v) {
  if (isDate(v)) return v;
  if (typeof v === 'number') return new Date(v);
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) { const d = new Date(v.length === 10 ? `${v}T00:00:00` : v); return Number.isNaN(d.getTime()) ? null : d; }
  return null;
}
function toNumber(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (isDate(v)) return v.getTime();
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  // A number with a unit after it ("30분", "25 min", "1,200원") counts as the number; a date does not.
  if (typeof v === 'string' && !/^\d{4}-\d{2}-\d{2}/.test(v)) {
    const m = /^\s*(-?\d[\d,]*(?:\.\d+)?)(?=\s*[^\d\s.,]|\s*$)/.exec(v);
    if (m) { const n = Number(m[1].replace(/,/g, '')); if (Number.isFinite(n)) return n; }
  }
  return null;
}
const toText = (v) => (v == null ? '' : isDate(v) ? fmtDate(v, 'YYYY-MM-DD') : Array.isArray(v) ? v.map(toText).join(', ') : String(v));
const truthy = (v) => !(v == null || v === false || v === 0 || v === '' || (Array.isArray(v) && !v.length));
const pad = (n, w = 2) => String(n).padStart(w, '0');

function fmtDate(d, f = 'YYYY-MM-DD') {
  return String(f).replace(/YYYY|MM|DD|HH|mm|ss/g, (t) => ({ YYYY: d.getFullYear(), MM: pad(d.getMonth() + 1), DD: pad(d.getDate()), HH: pad(d.getHours()), mm: pad(d.getMinutes()), ss: pad(d.getSeconds()) }[t]));
}

const UNIT_MS = { seconds: 1000, minutes: 60000, hours: 3600000, days: 86400000, weeks: 604800000 };
const unitOf = (u) => { const s = String(u ?? 'days').toLowerCase(); return s.endsWith('s') ? s : `${s}s`; };

function addTo(d, n, unit) {
  const r = new Date(d.getTime());
  const u = unitOf(unit);
  if (u === 'months') r.setMonth(r.getMonth() + n);
  else if (u === 'years') r.setFullYear(r.getFullYear() + n);
  else r.setTime(r.getTime() + n * (UNIT_MS[u] ?? UNIT_MS.days));
  return r;
}

function compare(a, b) {
  const asDate = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? toDate(v) ?? v : v);
  const na = toNumber(asDate(a));
  const nb = toNumber(asDate(b));
  if (na != null && nb != null) return na - nb;
  return toText(a).localeCompare(toText(b), undefined, { numeric: true });
}

/**
 * The value of a formula for a note. `lookup(name)`: a property or file.* value; `formula(name)`:
 * another formula's value. Returns { value } or { error }.
 */
export function evalFormula(src, { lookup, formula = () => null, now = new Date() }) {
  let tree;
  try { tree = typeof src === 'object' && src?.n ? src : parseFormula(src); } catch (error) { return { error: error.message }; }
  const ev = (node) => {
    switch (node.n) {
      case 'lit': return node.v;
      case 'ref': return node.v.startsWith('formula.') ? formula(node.v.slice(8)) : lookup(node.v.startsWith('note.') ? node.v.slice(5) : node.v);
      case 'un': { const v = ev(node.a); return node.op === '-' ? -(toNumber(v) ?? 0) : !truthy(v); }
      case 'bin': {
        if (node.op === '&&') return truthy(ev(node.a)) && truthy(ev(node.b));
        if (node.op === '||') return truthy(ev(node.a)) || truthy(ev(node.b));
        const a = ev(node.a);
        const b = ev(node.b);
        switch (node.op) {
          case '+': {
            const na = toNumber(a);
            const nb = toNumber(b);
            if (isDate(a) && nb != null) return new Date(a.getTime() + nb * UNIT_MS.days);
            return typeof a !== 'string' && typeof b !== 'string' && !Array.isArray(a) && !Array.isArray(b) ? (na ?? 0) + (nb ?? 0) : toText(a) + toText(b);
          }
          case '-': { if (isDate(a) && isDate(b)) return (a - b) / UNIT_MS.days; if (isDate(a)) return new Date(a.getTime() - (toNumber(b) ?? 0) * UNIT_MS.days); return (toNumber(a) ?? 0) - (toNumber(b) ?? 0); }
          case '*': return (toNumber(a) ?? 0) * (toNumber(b) ?? 0);
          case '/': { const d = toNumber(b); return d ? (toNumber(a) ?? 0) / d : null; }
          case '%': { const d = toNumber(b); return d ? (toNumber(a) ?? 0) % d : null; }
          case '==': return compare(a, b) === 0;
          case '!=': return compare(a, b) !== 0;
          case '<': return compare(a, b) < 0;
          case '<=': return compare(a, b) <= 0;
          case '>': return compare(a, b) > 0;
          case '>=': return compare(a, b) >= 0;
          default: return null;
        }
      }
      case 'call': return call(node);
      default: return null;
    }
  };
  const nums = (args) => args.flatMap((a) => (Array.isArray(a) ? a : [a])).map(toNumber).filter((n) => n != null);
  const call = (node) => {
    if (node.f === 'if') return truthy(ev(node.args[0])) ? (node.args[1] ? ev(node.args[1]) : true) : (node.args[2] ? ev(node.args[2]) : null);
    const args = node.args.map(ev);
    const [a, b, c] = args;
    switch (node.f) {
      case 'and': return args.every(truthy);
      case 'or': return args.some(truthy);
      case 'not': return !truthy(a);
      case 'round': { const n = toNumber(a); if (n == null) return null; const p = 10 ** (toNumber(b) ?? 0); return Math.round(n * p) / p; }
      case 'floor': { const n = toNumber(a); return n == null ? null : Math.floor(n); }
      case 'ceil': { const n = toNumber(a); return n == null ? null : Math.ceil(n); }
      case 'abs': { const n = toNumber(a); return n == null ? null : Math.abs(n); }
      case 'min': { const n = nums(args); return n.length ? Math.min(...n) : null; }
      case 'max': { const n = nums(args); return n.length ? Math.max(...n) : null; }
      case 'sum': return nums(args).reduce((x, y) => x + y, 0);
      case 'avg': { const n = nums(args); return n.length ? n.reduce((x, y) => x + y, 0) / n.length : null; }
      case 'len': return Array.isArray(a) ? a.length : toText(a).length;
      case 'lower': return toText(a).toLowerCase();
      case 'upper': return toText(a).toUpperCase();
      case 'trim': return toText(a).trim();
      case 'concat': return args.map(toText).join('');
      case 'join': return (Array.isArray(a) ? a : [a]).map(toText).join(b == null ? ', ' : toText(b));
      case 'contains': return Array.isArray(a) ? a.some((x) => toText(x).toLowerCase() === toText(b).toLowerCase()) : toText(a).toLowerCase().includes(toText(b).toLowerCase());
      case 'startsWith': return toText(a).startsWith(toText(b));
      case 'endsWith': return toText(a).endsWith(toText(b));
      case 'replace': return toText(a).split(toText(b)).join(toText(c));
      case 'number': return toNumber(a);
      case 'string': return toText(a);
      case 'list': return args.flatMap((x) => (Array.isArray(x) ? x : x == null ? [] : [x]));
      case 'empty': return !truthy(a);
      case 'today': { const d = new Date(now.getTime()); d.setHours(0, 0, 0, 0); return d; }
      case 'now': return new Date(now.getTime());
      case 'date': return toDate(a);
      case 'year': return toDate(a)?.getFullYear() ?? null;
      case 'month': { const d = toDate(a); return d ? d.getMonth() + 1 : null; }
      case 'day': return toDate(a)?.getDate() ?? null;
      case 'dateAdd': { const d = toDate(a); return d ? addTo(d, toNumber(b) ?? 0, c) : null; }
      case 'dateDiff': {
        const x = toDate(a);
        const y = toDate(b);
        if (!x || !y) return null;
        const u = unitOf(c);
        if (u === 'months') return (x.getFullYear() - y.getFullYear()) * 12 + x.getMonth() - y.getMonth();
        if (u === 'years') return x.getFullYear() - y.getFullYear();
        return Math.round(((x - y) / (UNIT_MS[u] ?? UNIT_MS.days)) * 100) / 100;
      }
      case 'format': { const d = toDate(a); return d ? fmtDate(d, b ?? 'YYYY-MM-DD') : toText(a); }
      case 'prop': return lookup(toText(a));
      default: return null;
    }
  };
  try { return { value: ev(tree) }; } catch (error) { return { error: error.message }; }
}

// ───────────────────────── summaries (the row under a table)

export const SUMMARIES = ['count', 'filled', 'empty', 'unique', 'sum', 'average', 'median', 'min', 'max', 'range', 'earliest', 'latest', 'checked', 'unchecked'];

/** One summary of a column's values. */
export function summarize(kind, values) {
  const filled = values.filter((v) => !(v == null || v === '' || (Array.isArray(v) && !v.length)));
  const numbers = filled.map(toNumber).filter((n) => n != null && !Number.isNaN(n));
  const dates = filled.map(toDate).filter(Boolean);
  const r2 = (n) => Math.round(n * 100) / 100;
  switch (kind) {
    case 'count': return values.length;
    case 'filled': return filled.length;
    case 'empty': return values.length - filled.length;
    case 'unique': return new Set(filled.map((v) => toText(v).toLowerCase())).size;
    case 'sum': return r2(numbers.reduce((a, b) => a + b, 0));
    case 'average': return numbers.length ? r2(numbers.reduce((a, b) => a + b, 0) / numbers.length) : null;
    case 'median': {
      if (!numbers.length) return null;
      const s = [...numbers].sort((a, b) => a - b);
      const m = Math.floor(s.length / 2);
      return r2(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
    }
    case 'min': return numbers.length ? Math.min(...numbers) : null;
    case 'max': return numbers.length ? Math.max(...numbers) : null;
    case 'range': return numbers.length ? r2(Math.max(...numbers) - Math.min(...numbers)) : null;
    case 'earliest': return dates.length ? fmtDate(new Date(Math.min(...dates.map((d) => d.getTime())))) : null;
    case 'latest': return dates.length ? fmtDate(new Date(Math.max(...dates.map((d) => d.getTime())))) : null;
    case 'checked': return values.filter((v) => v === true || v === 'true').length;
    case 'unchecked': return values.filter((v) => !(v === true || v === 'true')).length;
    default: return null;
  }
}
