// User-defined result expressions: a formula over a result's nodal quantities (and the node
// coordinates), evaluated at every node and shown like any other result. Parsed here into a tree of
// closures — never handed to eval — so a formula can only compute numbers.
//
//   vonMises / 250e6            sqrt(ux^2 + uy^2)            if(temperature > 100, 1, 0)
//   max(abs(principal1), abs(principal3))      atan2(uy, ux) * 180 / pi      x * 1000
//
// Operators: + − * / ^ (power, right to left), % (remainder), unary − and +, comparisons
// < <= > >= == != (1 or 0), ! && || ; parentheses. Constants pi and e. Functions below.

const FUNCS = {
  abs: [1, Math.abs], sqrt: [1, Math.sqrt], cbrt: [1, Math.cbrt], exp: [1, Math.exp], ln: [1, Math.log], log: [1, Math.log], log10: [1, Math.log10], log2: [1, Math.log2],
  sin: [1, Math.sin], cos: [1, Math.cos], tan: [1, Math.tan], asin: [1, Math.asin], acos: [1, Math.acos], atan: [1, Math.atan],
  sinh: [1, Math.sinh], cosh: [1, Math.cosh], tanh: [1, Math.tanh], floor: [1, Math.floor], ceil: [1, Math.ceil], round: [1, Math.round], sign: [1, Math.sign],
  atan2: [2, Math.atan2], pow: [2, Math.pow], hypot: [-2, Math.hypot], min: [-2, Math.min], max: [-2, Math.max],
  if: [3, (c, a, b) => (c ? a : b)],
  clamp: [3, (v, lo, hi) => Math.min(hi, Math.max(lo, v))],
};
export const FUNCTION_NAMES = Object.keys(FUNCS);
const CONSTS = { pi: Math.PI, e: Math.E };

/** An error in a formula: a message key and the character position it refers to. */
export class ExprError extends Error {
  constructor(key, pos, detail = '') { super(`${key}${detail ? `:${detail}` : ''}`); this.key = key; this.pos = pos; this.detail = detail; }
}

function tokenize(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) { out.push({ t: 'num', v: Number(num[0]), pos: i }); i += num[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (id) { out.push({ t: 'id', v: id[0], pos: i }); i += id[0].length; continue; }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '==', '!=', '&&', '||', '**'].includes(two)) { out.push({ t: 'op', v: two === '**' ? '^' : two, pos: i }); i += 2; continue; }
    if ('+-*/^%(),<>!'.includes(c)) { out.push({ t: 'op', v: c, pos: i }); i++; continue; }
    throw new ExprError('expr.badChar', i, c);
  }
  out.push({ t: 'end', v: '', pos: src.length });
  return out;
}

/**
 * Parses a formula. vars: the names it may use. Returns { fn(env) → number, names: [variables used] };
 * throws ExprError (key expr.*, pos) when it is not a formula.
 */
export function parseExpression(src, vars) {
  const text = String(src ?? '').trim();
  if (!text) throw new ExprError('expr.empty', 0);
  const toks = tokenize(text);
  const known = new Set(vars);
  const used = new Set();
  let k = 0;
  const peek = () => toks[k];
  const take = (v) => { if (peek().t === 'op' && peek().v === v) { k++; return true; } return false; };
  const expect = (v) => { if (!take(v)) throw new ExprError('expr.expected', peek().pos, v); };

  // Precedence climbing: || < && < comparisons < + − < * / % < unary < ^.
  function orExpr() { let a = andExpr(); while (take('||')) { const l = a; const r = andExpr(); a = (env) => (l(env) || r(env) ? 1 : 0); } return a; }
  function andExpr() { let a = cmpExpr(); while (take('&&')) { const l = a; const r = cmpExpr(); a = (env) => (l(env) && r(env) ? 1 : 0); } return a; }
  function cmpExpr() {
    let a = addExpr();
    for (;;) {
      const op = peek().t === 'op' && ['<', '<=', '>', '>=', '==', '!='].includes(peek().v) ? peek().v : null;
      if (!op) return a;
      k++;
      const l = a; const r = addExpr();
      a = { '<': (env) => +(l(env) < r(env)), '<=': (env) => +(l(env) <= r(env)), '>': (env) => +(l(env) > r(env)), '>=': (env) => +(l(env) >= r(env)), '==': (env) => +(l(env) === r(env)), '!=': (env) => +(l(env) !== r(env)) }[op];
    }
  }
  function addExpr() {
    let a = mulExpr();
    for (;;) {
      if (take('+')) { const l = a; const r = mulExpr(); a = (env) => l(env) + r(env); } else if (take('-')) { const l = a; const r = mulExpr(); a = (env) => l(env) - r(env); } else return a;
    }
  }
  function mulExpr() {
    let a = unary();
    for (;;) {
      if (take('*')) { const l = a; const r = unary(); a = (env) => l(env) * r(env); } else if (take('/')) { const l = a; const r = unary(); a = (env) => l(env) / r(env); } else if (take('%')) { const l = a; const r = unary(); a = (env) => l(env) % r(env); } else return a;
    }
  }
  function unary() {
    if (take('-')) { const a = unary(); return (env) => -a(env); }
    if (take('+')) return unary();
    if (take('!')) { const a = unary(); return (env) => (a(env) ? 0 : 1); }
    return power();
  }
  function power() {
    const base = primary();
    if (take('^')) { const ex = unary(); return (env) => base(env) ** ex(env); }
    return base;
  }
  function primary() {
    const tk = peek();
    if (tk.t === 'num') { k++; const v = tk.v; return () => v; }
    if (tk.t === 'op' && tk.v === '(') { k++; const a = orExpr(); expect(')'); return a; }
    if (tk.t === 'id') {
      k++;
      if (peek().t === 'op' && peek().v === '(') {
        const f = Object.hasOwn(FUNCS, tk.v) ? FUNCS[tk.v] : null;
        if (!f) throw new ExprError('expr.unknownFunction', tk.pos, tk.v);
        k++;
        const args = [];
        if (!take(')')) { do args.push(orExpr()); while (take(',')); expect(')'); }
        const [arity, impl] = f;
        if ((arity >= 0 && args.length !== arity) || (arity < 0 && args.length < -arity)) throw new ExprError('expr.arguments', tk.pos, tk.v);
        if (args.length === 1) { const [a] = args; return (env) => impl(a(env)); }
        if (args.length === 2) { const [a, b] = args; return (env) => impl(a(env), b(env)); }
        if (args.length === 3) { const [a, b, c] = args; return (env) => impl(a(env), b(env), c(env)); }
        return (env) => impl(...args.map((x) => x(env)));
      }
      if (known.has(tk.v)) { used.add(tk.v); const name = tk.v; return (env) => env[name]; }
      if (Object.hasOwn(CONSTS, tk.v)) { const v = CONSTS[tk.v]; return () => v; }
      throw new ExprError('expr.unknownName', tk.pos, tk.v);
    }
    if (tk.t === 'end') throw new ExprError('expr.unexpectedEnd', tk.pos);
    throw new ExprError('expr.unexpected', tk.pos, tk.v);
  }
  const fn = orExpr();
  if (peek().t !== 'end') throw new ExprError('expr.unexpected', peek().pos, peek().v);
  return { fn, names: [...used] };
}

/**
 * The variables a result offers at its nodes: every scalar nodal field of length n, and the node
 * coordinates x, y, z in metres. Returns { names, get(name) → array }.
 */
export function expressionVariables(fields, positions, unit) {
  const n = positions.length / 3;
  const names = [];
  const arrays = {};
  for (const [k, v] of Object.entries(fields ?? {})) {
    if (v && typeof v.length === 'number' && v.length === n && !/^[xyz]$/.test(k)) { names.push(k); arrays[k] = v; }
  }
  names.sort();
  for (const [i, c] of ['x', 'y', 'z'].entries()) {
    names.push(c);
    let a = null;
    Object.defineProperty(arrays, c, { get: () => { if (!a) { a = new Float64Array(n); for (let j = 0; j < n; j++) a[j] = positions[3 * j + i] * unit; } return a; } });
  }
  return { names, arrays, n };
}

/** A formula's values at every node (NaN where it is undefined). Throws ExprError like parseExpression. */
export function evaluateExpression(src, fields, positions, unit) {
  const vars = expressionVariables(fields, positions, unit);
  const { fn, names } = parseExpression(src, vars.names);
  const cols = names.map((name) => [name, vars.arrays[name]]);
  const out = new Float32Array(vars.n);
  const env = {};
  for (let i = 0; i < vars.n; i++) {
    for (const [name, col] of cols) env[name] = col[i];
    const v = fn(env);
    out[i] = Number.isFinite(v) ? v : NaN;
  }
  return out;
}
