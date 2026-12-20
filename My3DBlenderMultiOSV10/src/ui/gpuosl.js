// Script nodes on the graphics card: the numbers and triples of the language of core/osl.js as a GLSL function. A script that uses more of it than
// that (closures, text, matrices, arrays, structs, functions of its own, derivatives, pictures, attributes, rays) is left to the CPU engine.
import { oslShader } from '../core/osl.js';
import { CONSTANTS, isTriple } from '../core/osllib.js';
import { preprocess } from '../core/osltext.js';
import { NodeUnsupported, GLSL_LIBRARY } from './gpunodes.js';
import { NOISE_LIBRARY, perlinPart } from './gpunoise.js';
import { glsl } from './gpusurface.js';

const fail = (why) => { throw new NodeUnsupported('SCRIPT_OSL', why); };
const WORD = { float: 'float', int: 'int', v: 'vec3' };
const NONE = { float: '0.0', int: '0', v: 'vec3(0)' };
/** A type as it is kept here: all triples are one. */
const kept = (t) => (isTriple(t) ? 'v' : t === 'float' || t === 'int' ? t : fail(t));
const TYPES = new Set(['float', 'int', 'color', 'point', 'vector', 'normal', 'string', 'matrix', 'void', 'closure', 'struct']);
const LEVELS = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
const SETS = { '=': null, '+=': '+', '-=': '-', '*=': '*', '/=': '/', '&=': '&', '|=': '|', '^=': '^', '<<=': '<<', '>>=': '>>' };
const FIELDS = { x: 0, y: 1, z: 2, r: 0, g: 1, b: 2 };
const MAX_STEPS = 200000;

// Functions that take each part of a triple by itself.
const EACH1 = {
  sin: 'sin(A)', cos: 'cos(A)', tan: 'tan(A)', asin: 'asin(clamp(A, -1.0, 1.0))', acos: 'acos(clamp(A, -1.0, 1.0))', atan: 'atan(A)', sinh: 'sinh(A)', cosh: 'cosh(A)', tanh: 'tanh(A)', sqrt: 'sqrt(max(A, 0.0))', exp: 'exp(A)', exp2: 'exp2(A)',
  log: 'log(max(A, 1.2e-38))', log2: 'log2(max(A, 1.2e-38))', log10: '(log(max(A, 1.2e-38)) / 2.302585093)', floor: 'floor(A)', ceil: 'ceil(A)', round: '(sign(A) * floor(abs(A) + 0.5))', trunc: 'trunc(A)', fract: 'fract(A)', sign: 'sign(A)', abs: 'abs(A)', fabs: 'abs(A)', radians: 'radians(A)', degrees: 'degrees(A)',
};
const EACH2 = { atan2: 'oslTurn', pow: 'oslPow', mod: 'oslMod', fmod: 'oslRest', safe_divide: 'oslDiv', step: 'step', min: 'min', max: 'max' };
const NOISE_CALLS = { noise: 'uperlin', snoise: 'perlin', cellnoise: 'cell', hashnoise: 'hash' };
const NOISES = { ...NOISE_CALLS, perlin: 'perlin', uperlin: 'uperlin', cell: 'cell', hash: 'hash' };
/** What a script knows of its place: type, code. */
const sided = (code) => (g) => { if (!g.solid) return ['v', 'vec3(0)']; g.use('along'); return ['v', code]; };
const AT = {
  P: () => ['v', 'c.position'], N: () => ['v', 'c.normal'], Ng: (g) => { if (!g.solid) return ['v', 'c.normal']; g.use('corners'); return ['v', 'flatNormal(c)']; }, I: (g) => ['v', g.mode === 'WORLD' ? 'c.normal' : 'c.view'],
  u: () => ['float', 'c.uv.x'], v: () => ['float', 'c.uv.y'], time: () => ['float', '0.0'], dPdu: sided('oslSide'), dPdv: sided('(cross(c.normal, oslSide) * oslSign)'),
};

/** Three unlike gradient noises from the bytes of one hash, and values that are even over a cell. */
function noisePart(n) {
  const T = ['', 'float', 'vec2', 'vec3', 'vec4'][n];
  const name = `oslNoise${n}`;
  const whole = (x) => (n === 1 ? `uint(int(${x}))` : `uvec${n}(ivec${n}(${x}))`);
  const each = (make) => Array.from({ length: n }, (_, k) => make(k));
  NOISE_LIBRARY[name] ??= { needs: [perlinPart(n)], code: `
vec3 perlin3(${T} p) {
  ${T} cell = floor(p), q = p - cell, u = q * q * q * (q * (q * 6.0 - 15.0) + 10.0);
  vec3 sum = vec3(0);
  for (int i = 0; i < ${1 << n}; i++) {
    ${T} at = ${n === 1 ? 'float(i)' : `${T}(${each((k) => `(i >> ${k}) & 1`).join(', ')})`}, w = mix(1.0 - u, u, at);
    uint h = hash(${whole('cell + at')});
    sum += vec3(gradAt(h & 255u, q - at), gradAt((h >> 8u) & 255u, q - at), gradAt((h >> 16u) & 255u, q - at)) * ${n === 1 ? 'w' : each((k) => `w.${'xyzw'[k]}`).join(' * ')};
  }
  return sum * ${['', '0.25', '0.6616', '0.982', '0.8344'][n]};
}
float cellAt(${T} p) { return float(hash(${whole('floor(p)')})) / 4294967295.0; }
vec3 cellAt3(${T} p) { ${n === 1 ? 'uint' : `uvec${n}`} q = ${whole('floor(p)')}; vec3 o; for (int k = 0; k < 3; k++) o[k] = float(hash(${n < 4 ? `uvec${n + 1}(q, k)` : 'uvec4(q.xyz, hash(uvec2(q.w, k)))'})) / 4294967295.0; return o; }` };
  return name;
}

/** One script read from its words and written as GLSL on the way, as osl.js compiles it. An expression is { t: type, c: code, put: whether it can be set }. */
class Script {
  constructor(g, source) { Object.assign(this, { g, w: preprocess(source), p: 0, scopes: [new Map()], count: 0, head: [], globals: new Map(), turned: false }); }

  is(t) { return this.w[this.p].t === t; }

  take(t) { return this.is(t) ? this.w[this.p++] : null; }

  need(t) { return this.take(t) ?? fail(`at '${this.w[this.p].v ?? this.w[this.p].t}'`); }

  declare(name, t) { const c = `o${this.count++}_${name.replaceAll('__', '_')}`; this.scopes.at(-1).set(name, { t, c }); return c; }

  inner(fn) { this.scopes.push(new Map()); const r = fn(); this.scopes.pop(); return r; }

  fit(x, t) {
    if (x.t === t) return x.c;
    if (x.t === 'text') return fail('text');
    if (t === 'v') return `vec3(${x.c})`;
    const c = x.t === 'v' ? `oslMean(${x.c})` : x.c;
    return t === 'int' ? `int(${c})` : x.t === 'int' ? `float(${c})` : c;
  }

  truth(x) { return x.t === 'text' ? fail('text') : x.t === 'v' ? `any(notEqual(${x.c}, vec3(0)))` : x.t === 'int' ? `(${x.c} != 0)` : `(${x.c} != 0.0)`; }

  isType() { return TYPES.has(this.w[this.p].t); }

  readType() { return kept(this.w[this.p++].t); }

  name() {
    const { v: name } = this.need('NAME');
    for (let i = this.scopes.length - 1; i >= 0; i--) { const held = this.scopes[i].get(name); if (held) return { t: held.t, c: held.c, put: true }; }
    if (name in CONSTANTS) return { t: 'float', c: glsl(CONSTANTS[name]) };
    if (!AT[name]) return fail(name);
    if (!this.globals.has(name)) {
      const [t, code] = AT[name](this.g);
      if (code.includes('oslSide') && !this.turned) { this.turned = true; this.head.push('vec3 oslSide; float oslSign; sideways(c, -1, oslSide, oslSign);'); }
      const c = `o${this.count++}_${name}`;
      this.head.push(`${WORD[t]} ${c} = ${code};`);
      this.globals.set(name, { t, c });
    }
    return { ...this.globals.get(name), put: true };
  }

  args() { const list = []; while (!this.is(')')) { list.push(this.is('STR') ? { t: 'text', c: this.w[this.p++].v } : this.expression()); if (!this.take(',')) break; } this.need(')'); return list; }

  primary(want) {
    const w = this.w[this.p];
    if (this.take('NUM')) { if (w.int && w.v > 2147483647) fail('large numbers'); return w.int ? { t: 'int', c: String(w.v) } : { t: 'float', c: glsl(w.v) }; }
    if (this.take('(')) {
      if (this.isType() && this.w[this.p + 1].t === ')') { const t = this.readType(); this.p++; return { t, c: this.fit(this.unary(t), t) }; }
      const e = this.expression(want);
      this.need(')');
      return { ...e, c: `(${e.c})` };
    }
    if (this.isType()) {
      const t = this.readType();
      this.need('(');
      const list = this.args();
      if (list.length === 1) return { t, c: this.fit(list[0], t) };
      if (t !== 'v' || list.length !== 3) fail(w.t);
      return { t, c: `vec3(${list.map((x) => this.fit(x, 'float')).join(', ')})` };
    }
    if (w.t !== 'NAME') return fail(w.t === 'STR' ? 'text' : `'${w.v ?? w.t}'`);
    if (this.w[this.p + 1].t !== '(') return this.name();
    this.p += 2;
    return this.call(w.v, this.args(), want);
  }

  postfix(want) {
    let e = this.primary(want);
    for (;;) {
      if (this.take('[')) { const i = this.fit(this.expression(), 'int'); this.need(']'); e = this.item(e, i); } else if (this.take('.')) { const k = FIELDS[this.need('NAME').v]; e = this.item(e, k === undefined ? fail('structs') : String(k)); } else if (this.is('++') || this.is('--')) e = this.counted(e, (c, op) => `(${c}${op})`); else return e;
    }
  }

  item(e, i) {
    if (e.t !== 'v') fail('[ ]');
    // A place that changes something itself would be worked out twice.
    return { t: 'float', c: `${e.c}[${/^\d+$/.test(i) ? Math.min(2, Number(i)) : `clamp(${i}, 0, 2)`}]`, put: e.put, busy: e.busy || /[^=!<>]=[^=]|\+\+|--/.test(i) };
  }

  counted(e, make) { const op = this.w[this.p++].t; if (!e.put || e.t === 'v') fail(op); return { t: e.t, c: make(e.c, op) }; }

  unary(want) {
    if (this.take('-')) { const e = this.unary(want); return { t: e.t === 'text' ? fail('text') : e.t, c: `(-${e.c})` }; }
    if (this.take('!')) return { t: 'int', c: `(${this.truth(this.unary())} ? 0 : 1)` };
    if (this.take('~')) return { t: 'int', c: `(~${this.fit(this.unary(), 'int')})` };
    if (this.take('+')) return this.unary(want);
    if (this.is('++') || this.is('--')) { const op = this.w[this.p++].t; const e = this.unary(); if (!e.put || e.t === 'v') fail(op); return { t: e.t, c: `(${op}${e.c})` }; }
    return this.postfix(want);
  }

  operate(op, a, b) {
    if (a.t === 'text' || b.t === 'text') fail('text');
    if (op === '&&' || op === '||') return { t: 'int', c: `int(${this.truth(a)} ${op} ${this.truth(b)})` };
    const wide = a.t === 'v' || b.t === 'v';
    if (['&', '|', '^', '<<', '>>', '%'].includes(op)) { if (wide) fail(op); const [x, y] = [this.fit(a, 'int'), this.fit(b, 'int')]; return { t: 'int', c: op === '%' ? `oslRest(${x}, ${y})` : `(${x} ${op} ${y})` }; }
    const t = wide ? 'v' : a.t === 'int' && b.t === 'int' ? 'int' : 'float';
    const [x, y] = [this.fit(a, t), this.fit(b, t)];
    if (['<', '>', '<=', '>='].includes(op) && wide) fail(op);
    if (['==', '!=', '<', '>', '<=', '>='].includes(op)) return { t: 'int', c: `int(${x} ${op} ${y})` };
    return { t, c: op === '/' ? `oslDiv(${x}, ${y})` : `(${x} ${op} ${y})` };
  }

  binary(n, want) {
    if (n === LEVELS.length) return this.unary(want);
    let l = this.binary(n + 1, want);
    while (LEVELS[n].includes(this.w[this.p].t)) { const op = this.w[this.p++].t; l = this.operate(op, l, this.binary(n + 1, want)); }
    return l;
  }

  expression(want) {
    const e = this.binary(0, want);
    if (this.take('?')) {
      const a = this.expression(want);
      this.need(':');
      const b = this.expression(want);
      const t = a.t === 'v' || b.t === 'v' ? 'v' : a.t === b.t ? a.t : 'float';
      return { t, c: `(${this.truth(e)} ? ${this.fit(a, t)} : ${this.fit(b, t)})` };
    }
    const op = SETS[this.w[this.p].t];
    if (op === undefined) return e;
    if (!e.put || e.busy) fail('=');
    this.p++;
    const right = this.expression(e.t);
    return { t: e.t, c: `(${e.c} = ${this.fit(op ? this.operate(op, e, right) : right, e.t)})` };
  }

  call(name, x, want) {
    if (NOISE_CALLS[name]) return this.noise(name, x, want);
    if (x.some((a) => a.t === 'text')) return fail('text');
    const wide = x.some((a) => a.t === 'v');
    const whole = x.every((a) => a.t === 'int');
    const t = wide ? 'v' : 'float';
    const n = x.length;
    const c = (i, as = t) => this.fit(x[i], as);
    const all = (fn, as = t) => ({ t: as, c: `${fn}(${x.map((_, i) => c(i, as)).join(', ')})` });
    const one = (as, code) => ({ t: as, c: code });
    if (n === 0) return name === 'backfacing' ? one('int', 'int(c.backfacing)') : fail(name);
    if (EACH1[name] && n === 1) return whole && /abs$/.test(name) ? one('int', `abs(${c(0, 'int')})`) : one(t, EACH1[name].replaceAll('A', c(0)));
    if ((name === 'min' || name === 'max') && n === 2 && whole) return all(name, 'int');
    if (EACH2[name] && n === 2) return all(EACH2[name]);
    if (name === 'clamp' && n === 3) { const as = whole ? 'int' : t; return one(as, `min(max(${c(0, as)}, ${c(1, as)}), ${c(2, as)})`); }
    if (n === 3 && { mix: 1, smoothstep: 1, linearstep: 1 }[name]) return all({ mix: 'mix', smoothstep: 'oslStep', linearstep: 'oslRamp' }[name]);
    if (name === 'select' && n === 3 && x[2].t === 'int') { const as = x[0].t === 'v' || x[1].t === 'v' ? 'v' : 'float'; return one(as, `(${c(2, 'int')} != 0 ? ${c(1, as)} : ${c(0, as)})`); }
    if (name === 'inversesqrt' && n === 1 && !wide) return all('oslRoot');
    if (name === 'hypot' && !wide && (n === 2 || n === 3)) return one('float', `length(vec${n}(${x.map((_, i) => c(i)).join(', ')}))`);
    if (name === 'length' && n === 1) return one('float', `length(${c(0, 'v')})`);
    if ((name === 'dot' || name === 'distance') && n === 2) return one('float', `${name}(${c(0, 'v')}, ${c(1, 'v')})`);
    if ((name === 'cross' || name === 'reflect') && n === 2) return all(name, 'v');
    if (name === 'normalize' && n === 1) return all('oslUnit', 'v');
    if (name === 'refract' && n === 3) return one('v', `refract(${c(0, 'v')}, ${c(1, 'v')}, ${c(2, 'float')})`);
    if (name === 'faceforward' && n === 3) return all('oslFace', 'v');
    if (name === 'rotate' && n === 3) { this.g.use('turns'); return one('v', `aboutAxis(${c(0, 'v')}, oslUnit(${c(2, 'v')}), ${c(1, 'float')})`); }
    if (name === 'luminance' && n === 1) return one('float', `lum(${c(0, 'v')})`);
    return fail(name);
  }

  noise(name, x, want) {
    let kind = name;
    if (x[0]?.t === 'text') kind = name === 'noise' ? x.shift().c : fail('text');
    kind = NOISES[kind] ?? fail(`${kind} noise`);
    if (!x.length || x.length > 2 || x.some((a) => a.t === 'text') || (x.length === 2 && x[1].t === 'v')) return fail('noise');
    const n = (x[0].t === 'v' ? 3 : 1) + x.length - 1;
    const first = x[0].t === 'v' ? x[0].c : this.fit(x[0], 'float');
    const p = n === 1 || n === 3 ? first : `vec${n}(${first}, ${this.fit(x[1], 'float')})`;
    const bring = (part) => { GLSL_LIBRARY[part] ??= NOISE_LIBRARY[part]; for (const q of GLSL_LIBRARY[part].needs ?? []) bring(q); this.g.use(part); };
    bring(noisePart(n));
    const triple = want === 'v';
    const t = triple ? 'v' : 'float';
    if (kind === 'cell') return { t, c: `cellAt${triple ? '3' : ''}(${p})` };
    if (kind === 'hash') { this.g.bag.dice = true; return { t, c: `${triple ? 'randColor' : 'rand'}(${p})` }; }
    const c = `perlin${triple ? '3' : ''}(${p})`;
    return { t, c: kind === 'perlin' ? c : `(0.5 + 0.5 * ${c})` };
  }

  declaration() {
    const t = this.readType();
    const out = [];
    do {
      const name = this.need('NAME').v;
      if (this.is('[')) fail('arrays');
      const init = this.take('=') ? this.fit(this.expression(t), t) : NONE[t];
      out.push(`${WORD[t]} ${this.declare(name, t)} = ${init};`);
    } while (this.take(','));
    return out.join(' ');
  }

  expressions() { const list = []; do { const e = this.expression(); if (e.t === 'text') fail('text'); list.push(e.c); } while (this.take(',')); return list; }

  test() { this.need('('); const c = this.truth(this.expression()); this.need(')'); return c; }

  body() { return this.inner(() => this.statement()); }

  statement() {
    if (this.take('{')) return this.inner(() => { const list = []; while (!this.take('}')) list.push(this.statement()); return `{ ${list.join('\n  ')} }`; });
    if (this.take(';')) return ';';
    if (this.take('if')) { const c = this.test(); const a = this.body(); return `if (${c}) { ${a} }${this.take('else') ? ` else { ${this.body()} }` : ''}`; }
    const tick = `if (++steps > ${MAX_STEPS}) return;`;
    if (this.take('while')) { const c = this.test(); return `while (${c}) { ${tick} ${this.body()} }`; }
    if (this.take('do')) { const body = this.body(); this.need('while'); const c = this.test(); this.need(';'); return `do { ${tick} ${body} } while (${c});`; }
    if (this.take('for')) {
      return this.inner(() => {
        this.need('(');
        const init = this.is(';') ? '' : this.isType() && this.w[this.p + 1].t !== '(' ? this.declaration() : `${this.expressions().join('; ')};`;
        this.need(';');
        const c = this.is(';') ? 'true' : this.truth(this.expression());
        this.need(';');
        const next = this.is(')') ? '' : this.expressions().join(', ');
        this.need(')');
        return `{ ${init} for (; ${c}; ${next}) { ${tick} ${this.body()} } }`;
      });
    }
    for (const word of ['break', 'continue', 'return']) if (this.take(word)) { this.need(';'); return `${word};`; }
    if (this.isType() && this.w[this.p + 1].t !== '(') {
      if (this.w[this.p + 2]?.t === '(') fail('functions');
      const d = this.declaration();
      this.need(';');
      return d;
    }
    const e = this.expressions();
    this.need(';');
    return `${e.join('; ')};`;
  }

  /** What stands in [[ ]] is for the interface. */
  metadata() { if (this.take('[[')) while (!this.take(']]')) { if (this.is('EOF')) fail('[['); this.p++; } }

  /** The whole shader: its parameters and the code of its body. */
  shader() {
    if (!['shader', 'surface', 'generic', 'volume', 'displacement', 'light'].includes(this.w[this.p++].v)) fail('functions');
    this.need('NAME');
    this.metadata();
    this.need('(');
    const params = [];
    while (!this.is(')')) {
      const out = Boolean(this.take('output'));
      const t = this.isType() ? this.readType() : fail('structs');
      const name = this.need('NAME').v;
      if (this.is('[')) fail('arrays');
      const init = this.take('=') ? this.fit(this.expression(t), t) : NONE[t];
      params.push({ name, t, out, init, c: this.declare(name, t) });
      this.metadata();
      if (!this.take(',')) break;
    }
    this.need(')');
    this.metadata();
    const code = this.statement();
    if (!this.is('EOF')) fail('functions');
    return { params, code };
  }
}

/** An input's value where the node gives one: { t, code } for the function's parameter, or null when the script works it out itself. */
function given(g, name) {
  if (g.linked(name)) {
    const x = g.input(name);
    if (!x) return null;
    if (x.t !== 'f' && x.t !== 'v') return fail(name);
    return { t: x.t === 'f' ? 'float' : 'v', code: g.keep(x).c };
  }
  const x = g.node.values?.[name];
  if (x === undefined || x === null) return null;
  if (Array.isArray(x)) return { t: 'v', code: g.vec(x) };
  return typeof x === 'number' || typeof x === 'boolean' ? { t: 'float', code: g.num(Number(x)) } : fail('text');
}

/** An output of a script node. */
export function translateOSL(g, out) {
  const source = g.val('source', '');
  if (!oslShader(source).shader) return fail('it does not compile');
  const places = g.once('call', () => {
    g.use('osl');
    const script = new Script(g, source);
    const { params, code } = script.shader();
    const taken = [];
    const start = params.map((p) => {
      const x = p.out ? null : given(g, p.name);
      if (x) taken.push({ ...x, c: `i_${p.c}` });
      return `${p.out ? '' : `${WORD[p.t]} `}${p.c} = ${x ? script.fit({ t: x.t, c: `i_${p.c}` }, p.t) : p.init};`;
    });
    const name = g.bag.name('osl');
    const outs = params.filter((p) => p.out);
    g.bag.functions.push(`void ${name}(Ctx c${taken.map((p) => `, ${WORD[p.t]} ${p.c}`).join('')}${outs.map((p) => `, out ${WORD[p.t]} ${p.c}`).join('')}) {
  int steps = 0; ${script.head.join(' ')} ${start.join(' ')}
  ${code}
}`);
    const made = Object.fromEntries(outs.map((p) => { const at = g.bag.name('o'); g.line(`${WORD[p.t]} ${at};`); return [p.name, { t: p.t, c: at }]; }));
    g.line(`${name}(c${taken.map((p) => `, ${p.code}`).join('')}${outs.map((p) => `, ${made[p.name].c}`).join('')});`);
    return made;
  });
  const x = places[out] ?? fail(out);
  return x.t === 'v' ? { t: 'v', c: x.c } : { t: 'f', c: x.t === 'int' ? `float(${x.c})` : x.c };
}
