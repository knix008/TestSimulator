// Open Shading Language for the script node. A shader's parameters become sockets; its body runs at each shading point. The whole
// language is here: types with overloads, arrays, structs, functions of the shader's own, closures, matrices, strings, the
// preprocessor and derivatives. The source is compiled to nested functions once; nothing is ever handed to the browser as code.
import { coerceValue, CONSTANTS, defaultOf, isTriple, matrixOp, SIGNATURES, zipTriple } from './osllib.js';
import { preprocess, TYPES } from './osltext.js';

const KINDS = new Set(['shader', 'surface', 'displacement', 'volume', 'light', 'generic']);
const MAX_STEPS = 200000;

// A type is a name ('float', 'color', 'closure', a struct's name), or { of, n } for an array (n −1 when its length is open).
const nameOfType = (t) => (typeof t === 'string' ? t : `${nameOfType(t.of)}[${t.n < 0 ? '' : t.n}]`);
const isNumber = (t) => t === 'float' || t === 'int';
/** How far `from` is from `to`: 0 the same, more the worse, Infinity when one cannot stand for the other. */
function distance(from, to) {
  if (to === 'any') return 5;
  if (typeof from === 'object' || typeof to === 'object') return typeof from === 'object' && typeof to === 'object' && distance(from.of, to.of) === 0 && (to.n < 0 || from.n < 0 || to.n === from.n) ? 0 : Infinity;
  if (from === to) return 0;
  if (from === 'int' && to === 'float') return 1;
  if (isTriple(from) && isTriple(to)) return 1;
  if (isNumber(from) && isTriple(to)) return from === 'int' ? 4 : 3;
  if (from === 'float' && to === 'int') return 8;
  if (isNumber(from) && to === 'matrix') return 6;
  if (from === 'int' && to === 'closure') return 7;
  // Not in the language proper: a triple where a number is wanted is its mean. Scripts made here before could.
  if (isTriple(from) && isNumber(to)) return 20;
  return Infinity;
}

const BREAK = 1;
const CONTINUE = 2;
const RETURN = 3;

/** A value of its own, where writing into it later must not show elsewhere. */
const copy = (v) => (Array.isArray(v) ? v.map(copy) : v && typeof v === 'object' && v.struct ? { struct: v.struct, v: v.v.map(copy) } : v);
const cross = (x, y) => [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];

/**
 * Compiles a shader: { name, kind, inputs: [{ name, type, def, meta }], outputs, run(values, globals, more) → outputs }.
 * `def` is null where the default is worked out at the point (such as N). Inputs not given take their default.
 */
export function compileOSL(source) {
  const toks = preprocess(source);
  let p = 0;
  const is = (t) => toks[p].t === t;
  const accept = (t) => (toks[p].t === t ? toks[p++] : null);
  const fail = (m, line = toks[p].line) => { throw new Error(`Line ${line}: ${m}`); };
  const expect = (t) => (toks[p].t === t ? toks[p++] : fail(`expected '${t === 'NAME' ? 'a name' : t}', found '${toks[p].v ?? toks[p].t}'`));

  const structs = new Map();
  const functions = new Map(); // name → [{ params, type, body, size }]
  let scopes = [new Map()];
  let size = 1; // slot 0 is the run itself
  let returns = null; // the type the function being read returns
  let sites = 0; // places that ask for a derivative
  const declare = (name, type) => { const slot = size++; scopes.at(-1).set(name, { slot, type }); return slot; };
  const find = (name) => { for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].has(name)) return scopes[i].get(name); return null; };
  const isType = (k = p) => TYPES.has(toks[k].t) || toks[k].t === 'closure' || toks[k].t === 'struct' || (toks[k].t === 'NAME' && structs.has(toks[k].v) && toks[k + 1]?.t !== '(');

  const readType = () => {
    if (accept('closure')) { expect('color'); return 'closure'; }
    accept('struct');
    const tok = toks[p++];
    if (TYPES.has(tok.t)) return tok.t;
    if (tok.t === 'NAME' && structs.has(tok.v)) return tok.v;
    return fail('expected a type', tok.line);
  };
  const readArray = (type) => {
    if (!accept('[')) return type;
    if (accept(']')) return { of: type, n: -1 };
    const e = expression();
    expect(']');
    return { of: type, n: e.k === undefined ? fail('the length of an array is a whole number that does not change') : e.k };
  };

  // Expressions: { type, f(frame) → value, k: its value when it never changes, fresh: made anew each time, put: writes it, where it can be }
  const konst = (type, v) => ({ type, f: () => v, k: v });
  const defaultValue = (type) => (typeof type === 'object' ? Array.from({ length: Math.max(0, type.n) }, () => defaultValue(type.of)) : structs.has(type) ? { struct: type, v: structs.get(type).map((x) => defaultValue(x.type)) } : defaultOf(type));
  const cast = (e, type, line) => {
    if (e.type === type) return e;
    if (e.list) return fromList(e, type, line);
    const d = distance(e.type, type);
    if (d === Infinity) fail(`a ${nameOfType(e.type)} cannot be used as a ${nameOfType(type)}`, line);
    if (d === 0 || (isTriple(e.type) && isTriple(type)) || typeof type === 'object') return { ...e, type: typeof type === 'object' && type.n < 0 ? e.type : type };
    if (e.k !== undefined) return konst(type, coerceValue(e.k, type));
    const { f } = e;
    if (isTriple(type)) return { type, fresh: true, f: (F) => { const x = f(F); return [x, x, x]; } };
    if (type === 'float' && e.type === 'int') return { type, f };
    return { type, fresh: true, f: (F) => coerceValue(f(F), type) };
  };
  const fromList = (e, type, line) => {
    const items = e.list;
    if (typeof type === 'object') {
      if (type.n >= 0 && items.length > type.n) fail(`too many values for ${nameOfType(type)}`, line);
      const n = type.n < 0 ? items.length : type.n;
      const parts = Array.from({ length: n }, (_, i) => (items[i] ? cast(items[i], type.of, line) : konst(type.of, defaultValue(type.of))));
      return { type: { of: type.of, n }, fresh: true, f: (F) => parts.map((x) => copy(x.f(F))) };
    }
    const fields = structs.get(type);
    if (fields) {
      if (items.length > fields.length) fail(`too many values for ${type}`, line);
      const parts = fields.map((x, i) => (items[i] ? cast(items[i], x.type, line) : konst(x.type, defaultValue(x.type))));
      return { type, fresh: true, f: (F) => ({ struct: type, v: parts.map((x) => copy(x.f(F))) }) };
    }
    if (isTriple(type) && items.length === 3) { const parts = items.map((x) => cast(x, 'float', line)); return { type, fresh: true, f: (F) => parts.map((x) => x.f(F)) }; }
    if (items.length === 1) return cast(items[0], type, line);
    return fail(`{…} cannot be used as a ${nameOfType(type)}`, line);
  };

  /** How an expression changes from here to the next pixel along each of `axes`, handed to `combine`. */
  const derivative = (e, axes, combine, type) => {
    const site = sites++;
    const triple = isTriple(e.type);
    if (!triple && !isNumber(e.type)) fail('only numbers and triples have derivatives');
    const none = () => (triple ? [0, 0, 0] : 0);
    return { type, fresh: true, f: (F) => {
      const run = F[0];
      const here = e.f(F);
      // The run a step aside only leaves behind what it found at this place, each time it came by.
      if (run.shadow) { (run.shadow[site] ??= []).push(here); return combine(axes.map(none)); }
      const turn = run.seen[site] = (run.seen[site] ?? 0) + 1;
      return combine(axes.map((axis) => {
        const there = run.shifted(axis)?.[site]?.[turn - 1];
        return there === undefined ? none() : triple ? there.map((x, c) => (x - here[c]) / run.step) : (there - here) / run.step;
      }), run);
    } };
  };
  const slope = (axis) => (e) => derivative(e, [axis], ([d]) => d, isTriple(e.type) ? 'vector' : 'float');
  const DERIVED = {
    Dx: slope('x'), Dy: slope('y'), Dz: slope('z'),
    filterwidth: (e) => derivative(e, ['x', 'y'], ([x, y]) => (Array.isArray(x) ? x.map((v, c) => Math.hypot(v, y[c])) : Math.hypot(x, y)), isTriple(e.type) ? 'vector' : 'float'),
    area: (e) => derivative(cast(e, 'point'), ['x', 'y'], ([x, y]) => Math.hypot(...cross(x, y)), 'float'),
    calculatenormal: (e) => derivative(cast(e, 'point'), ['x', 'y'], ([x, y]) => cross(x, y), 'vector'),
  };

  const tell = (args) => args.map((a) => (a.list ? '{…}' : nameOfType(a.type))).join(', ');
  const call = (name, args, line, want) => {
    if (functions.has(name)) return callOwn(name, args, line);
    if (DERIVED[name]) { if (args.length !== 1) fail(`${name} takes one value`, line); return DERIVED[name](args[0].list ? cast(args[0], 'vector', line) : args[0]); }
    if (name === 'arraylength') { const t = args[0]?.type; if (!t?.of) fail('arraylength takes an array', line); return t.n >= 0 ? konst('int', t.n) : { type: 'int', f: (F) => args[0].f(F).length }; }
    if (name === 'isconnected') { const param = args[0]?.param; return { type: 'int', f: (F) => (param && F[0].connected?.(param) ? 1 : 0) }; }
    if (name === 'aastep' && args.length === 2) { const [edge, s] = args.map((a) => cast(a, 'float', line)); const w = DERIVED.filterwidth(s); return { type: 'float', f: (F) => { const x = s.f(F); const half = w.f(F) / 2; const e = edge.f(F); return half > 0 ? Math.max(0, Math.min(1, (x - e + half) / (2 * half))) : x < e ? 0 : 1; } }; }
    const forms = SIGNATURES.get(name);
    if (!forms) fail(`Unknown function '${name}'`, line);
    let best = null;
    for (const s of forms) {
      if (args.length < s.least || (!s.rest && args.length > s.params.length)) continue;
      let cost = 0;
      for (let i = 0; i < args.length && cost < Infinity; i++) {
        const takes = s.params[i] ?? 'any';
        if (s.out?.has(i)) cost += args[i].put ? distance(takes, args[i].type) * 0.1 : Infinity;
        else cost += args[i].list ? (takes === 'any' || isNumber(takes) ? Infinity : 2) : distance(args[i].type, takes);
      }
      // Functions that differ only by what they answer are told apart by what is wanted.
      if (want && cost < Infinity) cost += Math.min(2, distance(s.type, want)) * 0.01;
      if (cost < Infinity && (!best || cost < best.cost)) best = { s, cost };
    }
    if (!best) fail(`${name}(${tell(args)}): no such form`, line);
    const { run, out, pure, params, type } = best.s;
    const given = args.map((a, i) => (params[i] && params[i] !== 'any' && !out?.has(i) ? cast(a, params[i], line) : a));
    const fs = given.map((a) => a.f);
    if (pure) {
      if (type !== 'closure' && given.every((a) => a.k !== undefined)) return konst(type, pure(...given.map((a) => a.k)));
      const [a, b, c] = fs;
      return { type, fresh: true, f: fs.length === 1 ? (F) => pure(a(F)) : fs.length === 2 ? (F) => pure(a(F), b(F)) : fs.length === 3 ? (F) => pure(a(F), b(F), c(F)) : (F) => pure(...fs.map((f) => f(F))) };
    }
    if (!out) return { type, fresh: true, f: (F) => run(F[0], fs.map((f) => f(F))) };
    // What is written comes back in `back` by the place of the argument; `types` says what is wanted there.
    const types = given.map((a) => a.type);
    return { type, fresh: true, f: (F) => {
      const back = [];
      const r = run(F[0], fs.map((f, i) => (out.has(i) ? undefined : f(F))), back, types);
      for (const i of out) if (back[i] !== undefined) given[i].put(F, typeof types[i] === 'string' ? coerceValue(back[i], types[i]) : back[i]);
      return r;
    } };
  };
  const callOwn = (name, args, line) => {
    let best = null;
    for (const fn of functions.get(name)) {
      if (fn.params.length !== args.length) continue;
      const cost = args.reduce((sum, a, i) => sum + (fn.params[i].out && !a.put ? Infinity : a.list ? 2 : distance(a.type, fn.params[i].type)), 0);
      if (cost < Infinity && (!best || cost < best.cost)) best = { fn, cost };
    }
    if (!best) fail(`${name}(${tell(args)}): no such form`, line);
    const { fn } = best;
    if (fn.open) fail(`'${name}' calls itself, which a shader may not`, line);
    const given = args.map((a, i) => cast(a, fn.params[i].type, line));
    const back = args.map((a) => a.put);
    return { type: fn.type, fresh: true, f: (F) => {
      const G = new Array(fn.size);
      G[0] = F[0];
      // A function inside the shader sees, and may write, the names around it.
      for (let i = 1; i < fn.from; i++) G[i] = F[i];
      fn.params.forEach((q, i) => { const v = given[i].f(F); G[q.slot] = given[i].fresh ? v : copy(v); });
      fn.body(G);
      for (let i = 1; i < fn.from; i++) F[i] = G[i];
      fn.params.forEach((q, i) => { if (q.out) back[i](F, typeof args[i].type === 'string' && !structs.has(args[i].type) ? coerceValue(G[q.slot], args[i].type) : G[q.slot]); });
      return G.answer ?? (fn.type === 'void' ? undefined : defaultValue(fn.type));
    } };
  };

  const readArgs = () => { const list = []; while (!is(')')) { list.push(expression()); if (!accept(',')) break; } expect(')'); return list; };
  const primary = (want) => {
    const tok = toks[p];
    if (accept('NUM')) return konst(tok.int ? 'int' : 'float', tok.v);
    if (accept('STR')) return konst('string', tok.v);
    if (accept('{')) { const list = []; while (!is('}')) { list.push(expression()); if (!accept(',')) break; } expect('}'); return { type: 'list', list }; }
    if (accept('(')) {
      if (TYPES.has(toks[p].t) && toks[p + 1].t === ')') { const type = toks[p].t; p += 2; return cast(unary(type), type, tok.line); }
      const e = expression(want);
      expect(')');
      return e;
    }
    if (TYPES.has(tok.t)) {
      p++;
      expect('(');
      const list = readArgs();
      if (list.length === 1 && tok.t !== 'string') return cast(list[0], tok.t, tok.line);
      if (tok.t === 'string' && list.length === 1) { const { f } = list[0]; return { type: 'string', f: (F) => String(f(F)) }; }
      return call(tok.t, list, tok.line, tok.t);
    }
    if (tok.t === 'NAME') {
      p++;
      if (structs.has(tok.v) && accept('(')) return fromList({ list: readArgs() }, tok.v, tok.line);
      if (accept('(')) return call(tok.v, readArgs(), tok.line, want);
      const v = find(tok.v);
      if (v) { const { slot } = v; return { type: v.type, f: (F) => F[slot], put: (F, x) => { F[slot] = x; }, param: v.param }; }
      if (tok.v in CONSTANTS) return konst('float', CONSTANTS[tok.v]);
      const type = GLOBALS[tok.v];
      if (type) { const key = tok.v; return { type, f: (F) => F[0].globals[key], put: (F, x) => { F[0].globals[key] = x; } }; }
      return fail(`Unknown name '${tok.v}'`, tok.line);
    }
    return fail(`unexpected '${tok.v ?? tok.t}'`);
  };
  const FIELDS = { x: 0, y: 1, z: 2, r: 0, g: 1, b: 2 };
  const item = (e, i, line) => {
    const within = (n, count) => (n < 0 ? 0 : n >= count ? count - 1 : n);
    if (e.type === 'matrix') {
      const r = cast(i, 'int', line).f;
      expect('[');
      const c = cast(expression(), 'int', line).f;
      expect(']');
      const at = (F) => within(r(F), 4) * 4 + within(c(F), 4);
      return { type: 'float', f: (F) => e.f(F)[at(F)], put: e.put && ((F, x) => { const m = [...e.f(F)]; m[at(F)] = x; e.put(F, m); }) };
    }
    const array = typeof e.type === 'object';
    if (!array && !isTriple(e.type)) fail(`a ${nameOfType(e.type)} has no parts`, line);
    const k = cast(i, 'int', line).f;
    return {
      type: array ? e.type.of : 'float', f: (F) => { const v = e.f(F); return v[within(k(F), v.length)]; },
      // An array is written where it is; a triple may be shared, so it is written anew.
      put: e.put && (array ? (F, x) => { const v = e.f(F); v[within(k(F), v.length)] = x; } : (F, x) => { const v = [...e.f(F)]; v[within(k(F), 3)] = x; e.put(F, v); }),
    };
  };
  const step = (e, by, after, line) => {
    if (!e.put || !isNumber(e.type)) fail('only a variable that holds a number can be counted up', line);
    return { type: e.type, f: (F) => { const v = e.f(F); e.put(F, v + by); return after ? v : v + by; } };
  };
  const postfix = (want) => {
    let e = primary(want);
    for (;;) {
      const { line } = toks[p];
      if (accept('[')) { const i = expression(); expect(']'); e = item(e, i, line); } else if (accept('.')) {
        const name = expect('NAME').v;
        const fields = structs.get(e.type);
        if (fields) {
          const n = fields.findIndex((x) => x.name === name);
          if (n < 0) fail(`${e.type} has no '${name}'`, line);
          const of = e;
          e = { type: fields[n].type, f: (F) => of.f(F).v[n], put: of.put && ((F, x) => { of.f(F).v[n] = x; }) };
        } else if (isTriple(e.type) && name in FIELDS) e = item(e, konst('int', FIELDS[name]), line);
        else fail(`no component '${name}'`, line);
      } else if (accept('++')) e = step(e, 1, true, line); else if (accept('--')) e = step(e, -1, true, line); else return e;
    }
  };
  const unary = (want) => {
    const tok = toks[p];
    if (accept('-')) {
      const e = unary(want);
      if (!isNumber(e.type) && !isTriple(e.type) && e.type !== 'matrix') fail(`a ${nameOfType(e.type)} has no negative`, tok.line);
      if (e.k !== undefined) return konst(e.type, Array.isArray(e.k) ? e.k.map((x) => -x) : -e.k);
      const { f } = e;
      return { type: e.type, fresh: true, f: isNumber(e.type) ? (F) => -f(F) : (F) => f(F).map((x) => -x) };
    }
    if (accept('!')) { const e = truthy(unary(), tok.line); return { type: 'int', f: (F) => (e(F) ? 0 : 1) }; }
    if (accept('~')) { const e = cast(unary(), 'int', tok.line); return { type: 'int', f: (F) => ~e.f(F) }; }
    if (accept('+')) return unary(want);
    if (accept('++')) return step(unary(), 1, false, tok.line);
    if (accept('--')) return step(unary(), -1, false, tok.line);
    return postfix(want);
  };
  const truthy = (e, line) => {
    const { f, type } = e;
    if (isNumber(type)) return f;
    if (isTriple(type)) return (F) => f(F).some((x) => x !== 0);
    if (type === 'string' || type === 'closure') return (F) => f(F).length > 0;
    return fail(`a ${nameOfType(type)} is neither true nor false`, line);
  };
  const ARITH = { '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => (b === 0 ? 0 : a / b) };
  const operate = (op, l, r, line) => {
    if (l.list || r.list) fail('{…} cannot be reckoned with', line);
    const [a, b] = [l.type, r.type];
    const still = l.k !== undefined && r.k !== undefined;
    const made = (type, f) => (still ? konst(type, f(null)) : { type, f, fresh: true });
    const no = () => fail(`'${op}' does not go with a ${nameOfType(a)} and a ${nameOfType(b)}`, line);
    if (op === '&&' || op === '||') { const [x, y] = [truthy(l, line), truthy(r, line)]; return made('int', op === '&&' ? (F) => (x(F) && y(F) ? 1 : 0) : (F) => (x(F) || y(F) ? 1 : 0)); }
    const [f, g] = [l.f, r.f];
    if (a === 'closure' || b === 'closure') {
      if (op === '+' && (a === 'closure' || l.k === 0) && (b === 'closure' || r.k === 0)) { const [x, y] = [cast(l, 'closure', line).f, cast(r, 'closure', line).f]; return { type: 'closure', fresh: true, f: (F) => [...x(F), ...y(F)] }; }
      if ((op === '*' && a !== b) || (op === '/' && a === 'closure' && b !== 'closure')) {
        const c = a === 'closure' ? f : g;
        const w = cast(a === 'closure' ? r : l, 'color', line).f;
        return { type: 'closure', fresh: true, f: (F) => { let k = w(F); if (op === '/') k = k.map((x) => (x ? 1 / x : 0)); return k.some(Boolean) ? c(F).map((x) => ({ ...x, w: x.w.map((v, i) => v * k[i]) })) : []; } };
      }
      no();
    }
    if (op === '==' || op === '!=') {
      if (Math.min(distance(a, b), distance(b, a)) === Infinity || typeof a === 'object' || structs.has(a)) no();
      const wide = a === 'matrix' || b === 'matrix' ? 'matrix' : isTriple(a) ? a : isTriple(b) ? b : null;
      const [x, y] = wide ? [cast(l, wide, line).f, cast(r, wide, line).f] : [f, g];
      const same = wide ? (F) => { const [v, w] = [x(F), y(F)]; return v.every((q, i) => q === w[i]); } : (F) => x(F) === y(F);
      return made('int', op === '==' ? (F) => (same(F) ? 1 : 0) : (F) => (same(F) ? 0 : 1));
    }
    const plain = (t) => isNumber(t) || isTriple(t) || t === 'matrix';
    if (!plain(a) || !plain(b)) no();
    if (op === '<' || op === '>' || op === '<=' || op === '>=') {
      if (!isNumber(a) || !isNumber(b)) no();
      return made('int', { '<': (F) => (f(F) < g(F) ? 1 : 0), '>': (F) => (f(F) > g(F) ? 1 : 0), '<=': (F) => (f(F) <= g(F) ? 1 : 0), '>=': (F) => (f(F) >= g(F) ? 1 : 0) }[op]);
    }
    if (['&', '|', '^', '<<', '>>', '%'].includes(op)) {
      if (!isNumber(a) || !isNumber(b)) no();
      const [x, y] = [cast(l, 'int', line).f, cast(r, 'int', line).f];
      return made('int', { '&': (F) => x(F) & y(F), '|': (F) => x(F) | y(F), '^': (F) => x(F) ^ y(F), '<<': (F) => x(F) << y(F), '>>': (F) => x(F) >> y(F), '%': (F) => { const d = y(F); return d ? x(F) % d : 0; } }[op]);
    }
    if (a === 'matrix' || b === 'matrix') {
      if ((op !== '*' && op !== '/') || isTriple(a) || isTriple(b)) no();
      const fn = matrixOp(op, a === 'matrix', b === 'matrix');
      return made('matrix', (F) => fn(f(F), g(F)));
    }
    if (a === 'int' && b === 'int') return made('int', op === '/' ? (F) => { const d = g(F); return d ? Math.trunc(f(F) / d) : 0; } : op === '*' ? (F) => Math.imul(f(F), g(F)) : op === '+' ? (F) => (f(F) + g(F)) | 0 : (F) => (f(F) - g(F)) | 0);
    const fn = ARITH[op];
    if (isNumber(a) && isNumber(b)) return made('float', op === '+' ? (F) => f(F) + g(F) : op === '-' ? (F) => f(F) - g(F) : op === '*' ? (F) => f(F) * g(F) : (F) => fn(f(F), g(F)));
    const type = isTriple(a) && isTriple(b) ? (op === '-' && a === 'point' && b === 'point' ? 'vector' : a === b ? a : a === 'color' || b === 'color' ? 'color' : a === 'point' || b === 'point' ? 'point' : 'vector') : isTriple(a) ? a : b;
    return made(type, (F) => zipTriple(f(F), g(F), fn));
  };
  const LEVELS = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
  const binary = (n, want) => {
    if (n === LEVELS.length) return unary(want);
    let l = binary(n + 1, want);
    while (LEVELS[n].includes(toks[p].t)) { const { t: op, line } = toks[p++]; l = operate(op, l, binary(n + 1, want), line); }
    return l;
  };
  const SETS = { '=': null, '+=': '+', '-=': '-', '*=': '*', '/=': '/', '&=': '&', '|=': '|', '^=': '^', '<<=': '<<', '>>=': '>>' };
  const expression = (want) => {
    const { line } = toks[p];
    const e = binary(0, want);
    if (accept('?')) {
      const c = truthy(e, line);
      const a = expression(want);
      expect(':');
      const b = expression(want);
      const type = distance(a.type, b.type) <= distance(b.type, a.type) ? b.type : a.type;
      const [x, y] = [cast(a, type, line).f, cast(b, type, line).f];
      return { type, f: (F) => (c(F) ? x(F) : y(F)) };
    }
    const op = SETS[toks[p].t];
    if (op === undefined) return e;
    if (!e.put) fail('only a variable can be set', line);
    p++;
    const right = expression(e.type);
    const v = cast(op ? operate(op, e, right, line) : right, e.type, line);
    const own = v.fresh || isNumber(e.type) || isTriple(e.type) || e.type === 'string';
    return { type: e.type, f: (F) => { const x = own ? v.f(F) : copy(v.f(F)); e.put(F, x); return x; } };
  };

  const inner = (fn) => { scopes.push(new Map()); const r = fn(); scopes.pop(); return r; };
  const block = (list) => { const n = list.length; return n === 1 ? list[0] : (F) => { for (let i = 0; i < n; i++) { const r = list[i](F); if (r) return r; } return 0; }; };
  const tick = (F) => { if (++F[0].steps > MAX_STEPS) throw new Error('A loop ran too long'); };
  const declaration = () => {
    const type = readType();
    const list = [];
    do {
      const name = expect('NAME').v;
      const { line } = toks[p];
      let full = readArray(type);
      const init = accept('=') ? cast(expression(full), full, line) : null;
      if (typeof full === 'object' && full.n < 0) { if (!init) fail(`how long is '${name}'?`, line); full = init.type; }
      const slot = declare(name, full);
      list.push(init ? (init.fresh || (typeof full === 'string' && !structs.has(full)) ? (F) => { F[slot] = init.f(F); return 0; } : (F) => { F[slot] = copy(init.f(F)); return 0; }) : (F) => { F[slot] = defaultValue(full); return 0; });
    } while (accept(','));
    return block(list);
  };
  const expressions = () => { const list = []; do { const { f } = expression(); list.push((F) => { f(F); return 0; }); } while (accept(',')); return block(list); };
  const statement = () => {
    const { line } = toks[p];
    if (accept('{')) return inner(() => { const list = []; while (!is('}')) { if (is('EOF')) fail("a '}' is missing"); list.push(statement()); } expect('}'); return list.length ? block(list) : () => 0; });
    if (accept(';')) return () => 0;
    const test = () => { expect('('); const c = truthy(expression(), line); expect(')'); return c; };
    if (accept('if')) { const c = test(); const a = inner(statement); const b = accept('else') ? inner(statement) : null; return b ? (F) => (c(F) ? a(F) : b(F)) : (F) => (c(F) ? a(F) : 0); }
    if (accept('while')) { const c = test(); const body = inner(statement); return (F) => { while (c(F)) { tick(F); const r = body(F); if (r === BREAK) break; if (r === RETURN) return r; } return 0; }; }
    if (accept('do')) { const body = inner(statement); expect('while'); const c = test(); expect(';'); return (F) => { do { tick(F); const r = body(F); if (r === BREAK) break; if (r === RETURN) return r; } while (c(F)); return 0; }; }
    if (accept('for')) {
      return inner(() => {
        expect('(');
        const init = is(';') ? () => 0 : isType() && toks[p + 1].t !== '(' ? declaration() : expressions();
        expect(';');
        const c = is(';') ? () => 1 : truthy(expression(), line);
        expect(';');
        const next = is(')') ? () => 0 : expressions();
        expect(')');
        const body = inner(statement);
        return (F) => { for (init(F); c(F); next(F)) { tick(F); const r = body(F); if (r === BREAK) break; if (r === RETURN) return r; } return 0; };
      });
    }
    if (accept('break')) { expect(';'); return () => BREAK; }
    if (accept('continue')) { expect(';'); return () => CONTINUE; }
    if (accept('return')) {
      if (accept(';')) return () => RETURN;
      if (!returns || returns === 'void') fail('nothing is returned from here', line);
      const e = cast(expression(returns), returns, line);
      expect(';');
      return (F) => { F.answer = e.f(F); return RETURN; };
    }
    if (is('struct') && toks[p + 2].t === '{') { struct(); return () => 0; }
    if (isType() && toks[p + 1].t === 'NAME' && toks[p + 2].t === '(') { func(true); return () => 0; }
    if (isType() && toks[p + 1].t !== '(') { const d = declaration(); expect(';'); return d; }
    const e = expressions();
    expect(';');
    return e;
  };

  const metadata = () => {
    const meta = {};
    if (!accept('[[')) return meta;
    while (!is(']]')) { readType(); const name = expect('NAME').v; readArray('float'); expect('='); meta[name] = expression().k; if (!accept(',')) break; }
    expect(']]');
    return meta;
  };
  const struct = () => {
    expect('struct');
    const name = expect('NAME').v;
    expect('{');
    const fields = [];
    while (!accept('}')) { const type = readType(); do { const field = expect('NAME').v; fields.push({ name: field, type: readArray(type) }); } while (accept(',')); expect(';'); }
    accept(';');
    structs.set(name, fields);
  };
  const func = (inside = false) => {
    const kept = [scopes, size, returns];
    const type = readArray(readType());
    const name = expect('NAME').v;
    scopes = inside ? [...scopes, new Map()] : [new Map()];
    if (!inside) size = 1;
    const from = size;
    returns = type;
    expect('(');
    const params = [];
    while (!is(')')) {
      const out = Boolean(accept('output'));
      const t = readType();
      const param = expect('NAME').v;
      const full = readArray(t);
      params.push({ out, type: full, slot: declare(param, full) });
      if (!accept(',')) break;
    }
    expect(')');
    metadata();
    // Open while it is read, so that a call to itself is found.
    const fn = { params, type, body: null, size: 0, from, open: true };
    const same = (x) => x.params.length === params.length && x.params.every((q, i) => nameOfType(q.type) === nameOfType(params[i].type));
    functions.set(name, [...(functions.get(name) ?? []).filter((x) => !same(x)), fn]);
    if (!accept(';')) {
      if (!is('{')) fail(`expected '{', found '${toks[p].v ?? toks[p].t}'`);
      fn.body = statement();
      fn.size = size;
      fn.open = false;
    }
    [scopes, size, returns] = kept;
  };

  // The file: structs and functions, then one shader.
  let shader = null;
  while (!is('EOF')) {
    if (is('struct') && toks[p + 2]?.t === '{') { struct(); continue; }
    const tok = toks[p];
    if (!(tok.t === 'NAME' && KINDS.has(tok.v))) { accept('public'); if (!isType()) fail(shader ? 'unexpected text after the shader' : "a shader starts with 'shader name(...)'"); func(); continue; }
    if (shader) fail('a script node holds one shader');
    p++;
    const name = expect('NAME').v;
    metadata();
    expect('(');
    scopes = [new Map()];
    size = 1;
    const params = [];
    while (!is(')')) {
      const out = Boolean(accept('output'));
      if (!isType()) fail('expected a type');
      const type = readType();
      const param = expect('NAME').v;
      const { line } = toks[p];
      let full = readArray(type);
      const init = accept('=') ? cast(expression(full), full, line) : null;
      if (init && typeof full === 'object' && full.n < 0) full = init.type;
      const slot = declare(param, full);
      scopes[0].get(param).param = param;
      params.push({ name: param, out, type: full, slot, init, meta: metadata() });
      if (!accept(',')) break;
    }
    expect(')');
    metadata();
    if (!is('{')) fail(`expected '{', found '${toks[p].v ?? toks[p].t}'`);
    returns = 'void';
    shader = { name, kind: tok.v, params, body: statement(), size };
  }
  if (!shader) fail("a shader starts with 'shader name(...)'");

  const start = (values, globals, more) => {
    const F = new Array(shader.size);
    F[0] = { globals: globalsOf(globals), steps: 0, seen: [], host: {}, ...more };
    for (const x of shader.params) {
      const v = x.out ? null : values?.[x.name];
      F[x.slot] = v !== undefined && v !== null && typeof x.type === 'string' ? coerceValue(v, x.type) : x.init ? copy(x.init.f(F)) : defaultValue(x.type);
    }
    return F;
  };
  /** A default that is the same everywhere, or null. */
  const constant = (x) => {
    if (!x.init) return defaultValue(x.type);
    if (x.init.k !== undefined) return x.init.k;
    const at = (n) => JSON.stringify(x.init.f(start({}, { P: [n, 2 * n, 3 * n], N: n ? [0, 1, 0] : [0, 0, 1], I: [n, 0, 1], u: n, v: n + 0.5 }, { shadow: [] })));
    try { const a = at(0); return a !== undefined && a === at(0.37) ? JSON.parse(a) : null; } catch { return null; }
  };
  const simple = (x) => typeof x.type === 'string' && !structs.has(x.type) && x.type !== 'matrix';
  const face = (x) => ({ name: x.name, type: x.type, def: x.type === 'closure' ? null : constant(x), meta: x.meta });
  return {
    name: shader.name,
    kind: shader.kind,
    inputs: shader.params.filter((x) => !x.out && simple(x)).map(face),
    outputs: shader.params.filter((x) => x.out && simple(x)).map(face),
    /** `more`: shifted(axis) → { values, globals } a step aside along 'x' or 'y', step: how much of a pixel that is, connected(name), host: what the renderer answers. */
    run(values, globals = {}, { shifted, step: far = 1, connected, host = {} } = {}) {
      const aside = {};
      const F = start(values, globals, {
        host, connected, step: far,
        shifted: (axis) => {
          if (!(axis in aside)) {
            const there = shifted?.(axis);
            aside[axis] = null;
            if (there) { const G = start(there.values, there.globals, { host, connected, shadow: [] }); shader.body(G); aside[axis] = G[0].shadow; }
          }
          return aside[axis];
        },
      });
      shader.body(F);
      return Object.fromEntries(shader.params.filter((x) => x.out).map((x) => [x.name, F[x.slot]]));
    },
  };
}

const GLOBALS = { P: 'point', I: 'vector', N: 'normal', Ng: 'normal', dPdu: 'vector', dPdv: 'vector', Ps: 'point', u: 'float', v: 'float', time: 'float', dtime: 'float', dPdtime: 'vector', Ci: 'closure' };
const ZERO = [0, 0, 0];
const globalsOf = (g = {}) => ({ P: ZERO, I: ZERO, N: [0, 0, 1], dPdu: ZERO, dPdv: ZERO, Ps: ZERO, u: 0, v: 0, time: 0, dtime: 0, dPdtime: ZERO, ...g, Ng: g.Ng ?? g.N ?? [0, 0, 1], Ci: [] });

const compiled = new Map();
/** Compiled once for each source text: { shader } or { error }. */
export function oslShader(source) {
  if (!compiled.has(source)) {
    if (compiled.size > 64) compiled.clear();
    try { compiled.set(source, { shader: compileOSL(source) }); } catch (error) { compiled.set(source, { error: error.message }); }
  }
  return compiled.get(source);
}

export const DEFAULT_OSL = `shader Checker(float Scale = 5, color Dark = color(0.05, 0.05, 0.07), color Light = color(0.9, 0.85, 0.7), output color Color = 0, output float Fac = 0)
{
    point p = P * Scale;
    float check = mod(floor(p[0]) + floor(p[1]) + floor(p[2]), 2);
    Fac = check;
    Color = mix(Dark, Light, check);
}
`;
