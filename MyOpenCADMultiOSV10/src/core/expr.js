// Expressions bound to properties ("=Box.Length * 2", "Sheet.width + 5 mm", "<<My box>>.Height / 2").
//
// Grammar: numbers with units (10 mm, 2.5in, 45°, 1 ft 3 in is two terms: write 1ft + 3in), + − * / % ^,
// comparisons, && || !, a ? b : c, parentheses, functions, constants pi and e, and references: a path of names
// separated by dots whose first name is an object's name (or <<its label>>), then a property and optionally
// parts of it (Placement.Base.x, Placement.Angle). Spreadsheet cells are Sheet.A1 or Sheet.alias.
// Lengths are in mm and angles in degrees; trigonometric functions take and give degrees.
import { unitOf } from './units.js';

export class ExpressionError extends Error {
  constructor(message, at = -1) { super(message); this.code = 'expr.error'; this.at = at; }
}

const D = Math.PI / 180;
export const FUNCTIONS = {
  sin: (a) => Math.sin(a * D), cos: (a) => Math.cos(a * D), tan: (a) => Math.tan(a * D),
  asin: (a) => Math.asin(a) / D, acos: (a) => Math.acos(a) / D, atan: (a) => Math.atan(a) / D, atan2: (y, x) => Math.atan2(y, x) / D,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, exp: Math.exp, log: Math.log, ln: Math.log, log10: Math.log10, log2: Math.log2,
  floor: Math.floor, ceil: Math.ceil, round: Math.round, trunc: Math.trunc, sign: Math.sign,
  pow: Math.pow, hypot: Math.hypot, mod: (a, b) => a - b * Math.floor(a / b),
  min: (...a) => Math.min(...a.flat()), max: (...a) => Math.max(...a.flat()),
  sum: (...a) => a.flat().reduce((s, v) => s + v, 0), average: (...a) => { const f = a.flat(); return f.reduce((s, v) => s + v, 0) / (f.length || 1); },
  count: (...a) => a.flat().length, stddev: (...a) => { const f = a.flat(); const m = f.reduce((s, v) => s + v, 0) / (f.length || 1); return Math.sqrt(f.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, f.length - 1)); },
  clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)), lerp: (a, b, t) => a + (b - a) * t,
  deg: (rad) => rad / D, rad: (deg) => deg * D,
};
const CONSTANTS = { pi: Math.PI, e: Math.E, PI: Math.PI, E: Math.E, inf: Infinity, true: 1, false: 0 };

// ───────────────────────── tokens

function tokenize(src) {
  const out = []; let i = 0;
  const s = String(src);
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c) && /[0-9.]/.test(s[i + 1] ?? '') || /[0-9]/.test(c)) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(s.slice(i));
      out.push({ t: 'num', v: Number(m[0]), at: i }); i += m[0].length; continue;
    }
    if (s.startsWith('<<', i)) {
      const end = s.indexOf('>>', i + 2);
      if (end < 0) throw new ExpressionError('unclosed <<label>>', i);
      out.push({ t: 'label', v: s.slice(i + 2, end), at: i }); i = end + 2; continue;
    }
    if (/[A-Za-z_µ°′″À-￿]/.test(c)) {
      const m = /^[A-Za-z_µ°′″À-￿][A-Za-z0-9_µÀ-￿]*/.exec(s.slice(i));
      out.push({ t: 'id', v: m[0], at: i }); i += m[0].length; continue;
    }
    if (c === '"' || c === "'") {
      // A string literal unless it is an inch / foot mark right after a number.
      const prev = out[out.length - 1];
      if (prev?.t === 'num') { out.push({ t: 'id', v: c, at: i }); i++; continue; }
      const end = s.indexOf(c, i + 1);
      if (end < 0) throw new ExpressionError('unclosed string', i);
      out.push({ t: 'str', v: s.slice(i + 1, end), at: i }); i = end + 1; continue;
    }
    const two = s.slice(i, i + 2);
    if (['<=', '>=', '==', '!=', '&&', '||', '**'].includes(two)) { out.push({ t: 'op', v: two === '**' ? '^' : two, at: i }); i += 2; continue; }
    if ('+-*/%^()<>!?:,.;[]'.includes(c)) { out.push({ t: 'op', v: c, at: i }); i++; continue; }
    throw new ExpressionError(`unexpected "${c}"`, i);
  }
  out.push({ t: 'end', at: s.length });
  return out;
}

// ───────────────────────── parser (to a small tree)

/** Parses an expression into a tree; throws ExpressionError. A leading "=" is allowed. */
export function parseExpression(src) {
  const text = String(src ?? '').trim().replace(/^=/, '');
  if (!text) throw new ExpressionError('empty expression', 0);
  const tokens = tokenize(text);
  let p = 0;
  const peek = () => tokens[p];
  const isOp = (v) => tokens[p].t === 'op' && tokens[p].v === v;
  const expect = (v) => { if (!isOp(v)) throw new ExpressionError(`expected "${v}"`, tokens[p].at); p++; };

  const cond = () => {
    const c = or();
    if (isOp('?')) { p++; const a = cond(); expect(':'); const b = cond(); return { k: 'cond', c, a, b }; }
    return c;
  };
  const binary = (next, ops) => () => {
    let left = next();
    while (tokens[p].t === 'op' && ops.includes(tokens[p].v)) { const op = tokens[p++].v; left = { k: 'bin', op, a: left, b: next() }; }
    return left;
  };
  const unary = () => {
    if (isOp('-')) { p++; return { k: 'neg', a: unary() }; }
    if (isOp('+')) { p++; return unary(); }
    if (isOp('!')) { p++; return { k: 'not', a: unary() }; }
    return power();
  };
  const power = () => {
    const base = primary();
    if (isOp('^')) { p++; return { k: 'bin', op: '^', a: base, b: unary() }; }
    return base;
  };
  const mul = binary(unary, ['*', '/', '%']);
  const add = binary(mul, ['+', '-']);
  const cmp = binary(add, ['<', '>', '<=', '>=', '==', '!=']);
  const and = binary(cmp, ['&&']);
  const or = binary(and, ['||']);

  const path = (first) => {
    const parts = [first];
    while (isOp('.') || isOp('[')) {
      if (isOp('.')) { p++; const t = peek(); if (t.t !== 'id' && t.t !== 'num') throw new ExpressionError('expected a name after "."', t.at); p++; parts.push(String(t.v)); }
      else { p++; const index = cond(); expect(']'); parts.push({ index }); }
    }
    return parts;
  };

  function primary() {
    const t = peek();
    if (t.t === 'num') {
      p++;
      let node = { k: 'num', v: t.v };
      // A unit right after the number: 10 mm, 2in, 45°.
      const u = peek();
      if (u.t === 'id' && unitOf(u.v) && !isCall(p)) { p++; node = { k: 'num', v: t.v * unitOf(u.v).k, unit: u.v }; }
      return node;
    }
    if (t.t === 'str') { p++; return { k: 'str', v: t.v }; }
    if (t.t === 'label') { p++; return { k: 'ref', label: true, parts: path(t.v) }; }
    if (t.t === 'op' && t.v === '(') { p++; const e = cond(); expect(')'); return e; }
    if (t.t === 'op' && t.v === '[') {
      p++; const items = [];
      if (!isOp(']')) { items.push(cond()); while (isOp(',')) { p++; items.push(cond()); } }
      expect(']');
      return { k: 'list', items };
    }
    if (t.t === 'id') {
      p++;
      if (isOp('(')) {
        p++;
        const args = [];
        if (!isOp(')')) { args.push(rangeOrExpr()); while (isOp(',') || isOp(';')) { p++; args.push(rangeOrExpr()); } }
        expect(')');
        const name = t.v.toLowerCase();
        if (!Object.hasOwn(FUNCTIONS, name)) throw new ExpressionError(`unknown function ${t.v}`, t.at);
        return { k: 'call', f: name, args };
      }
      if (Object.hasOwn(CONSTANTS, t.v) && !isOp('.')) return { k: 'num', v: CONSTANTS[t.v] };
      return { k: 'ref', parts: path(t.v) };
    }
    throw new ExpressionError(t.t === 'end' ? 'unexpected end' : `unexpected "${t.v}"`, t.at);
  }
  /** Function arguments may be cell ranges: Sheet.A1:B3 (the colon after a reference). */
  function rangeOrExpr() {
    const start = p;
    const e = cond();
    if (isOp(':') && e.k === 'ref') {
      p++;
      const t = peek();
      if (t.t !== 'id') throw new ExpressionError('expected a cell after ":"', t.at);
      p++;
      return { k: 'range', from: e, to: t.v };
    }
    void start;
    return e;
  }
  function isCall(at) { return tokens[at + 1]?.t === 'op' && tokens[at + 1].v === '('; }

  const tree = cond();
  if (peek().t !== 'end') throw new ExpressionError(`unexpected "${peek().v}"`, peek().at);
  return tree;
}

// ───────────────────────── evaluation

const CELL = /^([A-Z]{1,3})(\d{1,5})$/;
/** Column letters → 0-based index (A → 0, Z → 25, AA → 26). */
export const colIndex = (letters) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
export const colName = (index) => { let s = ''; let n = index + 1; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };

/**
 * Evaluates a tree (or text). `resolve(parts, { label })` gives the value of a reference path (objects are
 * indexed further by the evaluator when it returns an object for a longer path).
 */
export function evaluate(expr, resolve = () => { throw new ExpressionError('no references here'); }) {
  const tree = typeof expr === 'string' ? parseExpression(expr) : expr;
  const num = (v) => {
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v && typeof v === 'object' && typeof v.value === 'number') return v.value;
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
    throw new ExpressionError(`not a number: ${JSON.stringify(v)?.slice(0, 40)}`);
  };
  const ev = (n) => {
    switch (n.k) {
      case 'num': return n.v;
      case 'str': return n.v;
      case 'list': return n.items.map(ev);
      case 'neg': return -num(ev(n.a));
      case 'not': return num(ev(n.a)) ? 0 : 1;
      case 'cond': return num(ev(n.c)) ? ev(n.a) : ev(n.b);
      case 'call': return FUNCTIONS[n.f](...n.args.map((a) => (a.k === 'range' ? rangeValues(a) : (() => { const v = ev(a); return Array.isArray(v) ? v.map(num) : num(v); })())));
      case 'ref': {
        const parts = n.parts.map((part) => (typeof part === 'string' ? part : { index: num(ev(part.index)) }));
        return resolve(parts, { label: Boolean(n.label) });
      }
      case 'range': return rangeValues(n);
      case 'bin': {
        const a = ev(n.a); const b = ev(n.b);
        if (n.op === '+' && (typeof a === 'string' || typeof b === 'string')) return `${a}${b}`;
        const x = num(a); const y = num(b);
        switch (n.op) {
          case '+': return x + y; case '-': return x - y; case '*': return x * y;
          case '/': if (y === 0) throw new ExpressionError('division by zero'); return x / y;
          case '%': return x % y; case '^': return x ** y;
          case '<': return +(x < y); case '>': return +(x > y); case '<=': return +(x <= y); case '>=': return +(x >= y);
          case '==': return +(Math.abs(x - y) < 1e-12); case '!=': return +(Math.abs(x - y) >= 1e-12);
          case '&&': return +(x && y); case '||': return +(x || y);
          default: throw new ExpressionError(`operator ${n.op}`);
        }
      }
      default: throw new ExpressionError(`node ${n.k}`);
    }
  };
  /** Sheet.A1:B3 → the values of the cells in the rectangle (empty cells left out). */
  const rangeValues = (n) => {
    const parts = n.from.parts;
    const first = parts[parts.length - 1];
    const a = CELL.exec(first); const b = CELL.exec(n.to);
    if (!a || !b) throw new ExpressionError('a range needs cells like A1:B3');
    const [c0, c1] = [colIndex(a[1]), colIndex(b[1])].sort((x, y) => x - y);
    const [r0, r1] = [Number(a[2]), Number(b[2])].sort((x, y) => x - y);
    const out = [];
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        let v;
        try { v = resolve([...parts.slice(0, -1), `${colName(c)}${r}`], { label: Boolean(n.from.label) }); } catch { continue; }
        if (v === '' || v == null) continue;
        try { out.push(num(v)); } catch { /* text cell */ }
      }
    }
    return out;
  };
  return ev(tree);
}

/** The objects an expression refers to: [{ name } | { label }] (first part of each path), each once. */
export function references(expr) {
  let tree;
  try { tree = typeof expr === 'string' ? parseExpression(expr) : expr; } catch { return []; }
  const out = new Map();
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (n.k === 'ref' && n.parts.length) {
      const first = n.parts[0];
      const key = `${n.label ? 'L' : 'N'}:${first}`;
      if (!out.has(key)) out.set(key, n.label ? { label: first } : { name: first });
      for (const p of n.parts) if (p && typeof p === 'object' && p.index) walk(p.index);
      return;
    }
    if (n.k === 'range') { walk(n.from); return; }
    for (const v of Object.values(n)) { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') walk(v); }
  };
  walk(tree);
  return [...out.values()];
}

/** Replaces references to an object name (renames). Text in, text out; untouched when it cannot be parsed. */
export function renameReferences(text, from, to) {
  const re = new RegExp(`(^|[^A-Za-z0-9_.])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\.)`, 'g');
  return String(text).replace(re, `$1${to}`);
}

/** True when the text is an expression (starts with "=") rather than a plain value. */
export const isExpressionText = (text) => typeof text === 'string' && text.trim().startsWith('=');
