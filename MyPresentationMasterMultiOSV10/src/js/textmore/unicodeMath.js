// Package textmore — UnicodeMath (the "Linear" format of PowerPoint's / Word's equation editor,
// Unicode Technical Note 28) ⇄ LaTeX (the app's equation source). DOM-free.
//   unicodeMathToLatex('(a+b)/c')      → '\frac{a+b}{c}'
//   latexToUnicodeMath('\frac{a+b}{c}') → '(a+b)/c'
// Supported: fractions a/b (operands in parentheses lose them), sub- and superscripts _ ^ (both
// orders, parenthesised arguments), roots √ ∛ ∜ √(n&x), n-ary operators ∑ ∏ ∫ … with limits and
// the ▒ operand mark, brackets ( ) [ ] { } ⟨ ⟩ | |, the invisible group 〖 〗, matrices ■(a&b@c&d),
// functions with ⁡, accents (combining marks and ¯ ▁ ⏞ ⏟), above / below ┴ ┬, "literal text", and
// \control words (\alpha, \le, \infty …) which become their characters.
import { parseLatex, MATH_SYMBOLS } from '../render/math.js';

const { GREEK, LETTERLIKE, BINOPS, RELS, LARGE, FUNCS, LIMFUNCS } = MATH_SYMBOLS;
// character → LaTeX command (first name wins: \le before \leq is avoided by ordering below)
const PREFER = { '≤': 'le', '≥': 'ge', '≠': 'ne', '→': 'to', '←': 'leftarrow', '∅': 'emptyset', '¬': 'neg', '…': 'ldots', '∧': 'wedge', '∨': 'vee', '∣': 'mid', '∋': 'ni', 'ϵ': 'epsilon', 'ϕ': 'phi' };
const REV = {};
for (const tbl of [GREEK, LETTERLIKE, BINOPS, RELS]) for (const [k, v] of Object.entries(tbl)) if (!(v in REV)) REV[v] = k;
for (const [k, v] of Object.entries(LARGE)) if (!(v[0] in REV)) REV[v[0]] = k;
Object.assign(REV, PREFER);
// control word → character (UnicodeMath input)
const CW = { ...GREEK, ...LETTERLIKE, ...BINOPS, ...RELS };
for (const [k, v] of Object.entries(LARGE)) CW[k] = v[0];
Object.assign(CW, { cbrt: '∛', qdrt: '∜', sqrt: '√', matrix: '■', naryand: '▒', of: '▒', above: '┴', below: '┬', funcapply: '⁡', overbar: '¯', underbar: '▁', overbrace: '⏞', underbrace: '⏟', box: '□', rect: '▭', begin: '〖', end: '〗', close: '┤', dots: '…', cdots: '⋯' });
const OPS = new Set('+-−=<>±∓×÷⋅·,;:!≤≥≠≈≡∼→←↔⇒⇔∈∉⊂⊃⊆⊇∪∩∧∨&@|'.split(''));
const NARY = new Set('∑∏∐∫∬∭∮∯∰⋃⋂⋁⋀⨁⨂⨀⨄⨆'.split(''));
const OPEN = { '(': ')', '[': ']', '{': '}', '⟨': '⟩', '〖': '〗', '⌊': '⌋', '⌈': '⌉', '‖': '‖' };
const CLOSE = new Set([')', ']', '}', '⟩', '〗', '⌋', '⌉', '┤']);
// combining accents → LaTeX accent command
const COMB = { '̂': 'hat', '̌': 'check', '̃': 'tilde', '́': 'acute', '̀': 'grave', '̇': 'dot', '̈': 'ddot', '⃛': 'dddot', '̆': 'breve', '̅': 'bar', '⃗': 'vec', '̊': 'mathring' };
const PREFIX_ACC = { '¯': 'overline', '▁': 'underline', '⏞': 'overbrace', '⏟': 'underbrace' };
const FN_NAMES = [...FUNCS, ...LIMFUNCS].sort((a, b) => b.length - a.length);

// ───────────── UnicodeMath → LaTeX ─────────────

class UM {
  constructor(src) { this.c = [...String(src ?? '')]; this.i = 0; }
  peek(o = 0) { return this.c[this.i + o]; }
  eof() { return this.i >= this.c.length; }
  ws() { while (!this.eof() && this.peek() === ' ') this.i++; }
  /** expression until one of the stop characters (not consumed) */
  expr(stops = '') {
    const out = [];
    for (;;) {
      if (this.eof()) break;
      const ch = this.peek();
      if (stops.includes(ch) || CLOSE.has(ch)) break;
      if (ch === ' ') { this.i++; out.push({ t: 'sp' }); continue; }
      out.push(this.frac(stops));
    }
    return { t: 'seq', items: trimSp(out) };
  }
  frac(stops) {
    let a = this.operand(stops);
    while (this.peek() === '/') {
      this.i++;
      const b = this.operand(stops);
      a = { t: 'frac', num: a, den: b || { t: 'seq', items: [] } };
    }
    return a;
  }
  /** a fraction operand: neighbouring factors with no operator or space between them (2a, f(x)) */
  operand(stops) {
    const items = [this.scripts(stops)];
    if (items[0].t === 'sym' && OPS.has(items[0].v)) return items[0];
    for (;;) {
      const ch = this.peek();
      if (ch === undefined || ch === ' ' || ch === '/' || stops.includes(ch) || CLOSE.has(ch) || OPS.has(ch) || NARY.has(ch)) break;
      if (items.at(-1).t === 'nary' || items.at(-1).t === 'fnapp') break;
      items.push(this.scripts(stops));
    }
    return items.length === 1 ? items[0] : { t: 'seq', items };
  }
  scripts(stops) {
    let base = this.primary(stops);
    for (;;) {
      const ch = this.peek();
      if (ch && COMB[ch]) { this.i++; base = { t: 'acc', name: COMB[ch], body: base }; continue; }
      if (ch === '_' || ch === '^') {
        this.i++;
        const arg = this.arg(stops);
        if (base.t === 'scr') { if (ch === '_' && !base.sub) { base.sub = arg; continue; } if (ch === '^' && !base.sup) { base.sup = arg; continue; } }
        base = { t: 'scr', base, sub: ch === '_' ? arg : null, sup: ch === '^' ? arg : null };
        continue;
      }
      if (ch === '┴' || ch === '┬') { this.i++; const arg = this.arg(stops); base = { t: 'ou', base, over: ch === '┴' ? arg : null, under: ch === '┬' ? arg : null }; continue; }
      break;
    }
    // an n-ary operator takes the operand after ▒ (or the next element)
    const core = base.t === 'scr' ? base.base : base;
    if (core.t === 'sym' && NARY.has(core.v)) {
      this.ws();
      if (this.peek() === '▒') { this.i++; const body = this.peek() === '(' || this.peek() === '〖' ? this.arg(stops) : this.operand(stops); return { t: 'nary', op: base, body }; }
    }
    if (core.t === 'fn') {
      if (this.peek() === '⁡') this.i++;
      this.ws();
      if (!this.eof() && !CLOSE.has(this.peek()) && !stops.includes(this.peek()) && !'/+-=<>,'.includes(this.peek())) { const body = this.scripts(stops); return { t: 'fnapp', fn: base, body }; }
    }
    return base;
  }
  /** a script / root argument: a bracketed group (brackets dropped), a sign + operand, or one primary */
  arg(stops) {
    const ch = this.peek();
    if (ch === '(' || ch === '〖') { const g = this.primary(stops); return g.t === 'grp' ? g.body : g; }
    if (ch === '-' || ch === '+' || ch === '−') { this.i++; const o = this.primary(stops); return { t: 'seq', items: [{ t: 'sym', v: ch === '-' ? '-' : ch }, o] }; }
    return this.primary(stops);
  }
  primary(stops) {
    const ch = this.peek();
    if (ch === undefined) return { t: 'seq', items: [] };
    if (OPEN[ch] && ch !== '‖') {
      this.i++;
      const body = this.expr();
      let close = '';
      if (!this.eof() && CLOSE.has(this.peek())) close = this.c[this.i++];
      return { t: 'grp', open: ch, close: close === '┤' ? '' : close, body };
    }
    if (ch === '√' || ch === '∛' || ch === '∜') {
      this.i++;
      if (ch === '√' && this.peek() === '(') {
        // √(n&x): an n-th root
        const save = this.i;
        this.i++;
        const first = this.expr('&');
        if (this.peek() === '&') { this.i++; const body = this.expr(); if (this.peek() === ')') this.i++; return { t: 'root', index: first, body }; }
        this.i = save;
      }
      const body = this.arg(stops);
      return { t: 'root', index: ch === '∛' ? num('3') : ch === '∜' ? num('4') : null, body };
    }
    if (ch === '■') {
      this.i++;
      if (this.peek() !== '(') return { t: 'sym', v: '■' };
      this.i++;
      const rows = [[]];
      for (;;) {
        rows.at(-1).push(this.expr('&@'));
        const c = this.peek();
        if (c === '&') { this.i++; continue; }
        if (c === '@') { this.i++; rows.push([]); continue; }
        if (c === ')') this.i++;
        break;
      }
      return { t: 'mat', rows };
    }
    if (PREFIX_ACC[ch]) { this.i++; const body = this.arg(stops); return { t: 'acc', name: PREFIX_ACC[ch], body }; }
    if (ch === '"') {
      this.i++;
      let s = '';
      while (!this.eof() && this.peek() !== '"') s += this.c[this.i++];
      this.i++;
      return { t: 'text', v: s };
    }
    if (ch === '\\') {
      this.i++;
      let w = '';
      while (!this.eof() && /[a-zA-Z]/.test(this.peek())) w += this.c[this.i++];
      if (!w) { const x = this.c[this.i++] || '\\'; return { t: 'sym', v: x }; }
      if (this.peek() === ' ' && !CW[w]?.match?.(/[√∛∜■▒┴┬¯▁⏞⏟〖〗]/)) this.i++;   // the space that ends a control word
      if (FUNCS.includes(w) || LIMFUNCS.includes(w)) return { t: 'fn', name: w };
      const v = CW[w];
      if (!v) return { t: 'text', v: `\\${w}` };
      this.c.splice(this.i, 0, ...[...v]);   // re-read as its character (√, ■, ▒ … keep their syntax)
      return this.primary(stops);
    }
    if (/[0-9.]/.test(ch)) {
      let s = '';
      while (!this.eof() && /[0-9.]/.test(this.peek())) s += this.c[this.i++];
      return num(s);
    }
    if (/[a-zA-Z]/.test(ch)) {
      const rest = this.c.slice(this.i, this.i + 8).join('');
      const fn = FN_NAMES.find((f) => rest.startsWith(f) && !/[a-zA-Z]/.test(rest[f.length] || '') );
      if (fn && (rest[fn.length] === '⁡' || rest[fn.length] === ' ' || rest[fn.length] === undefined || /[^a-zA-Z]/.test(rest[fn.length]))) { this.i += fn.length; return { t: 'fn', name: fn }; }
      this.i++;
      return { t: 'id', v: ch };
    }
    this.i++;
    if (ch === '▒' || ch === '⁡') return { t: 'seq', items: [] };
    return { t: 'sym', v: ch };
  }
}
const num = (v) => ({ t: 'num', v });
function trimSp(items) {
  // spaces only separate tokens; keep none at the ends, collapse runs
  const out = [];
  for (const x of items) { if (x.t === 'sp' && (!out.length || out.at(-1).t === 'sp')) continue; out.push(x); }
  while (out.length && out.at(-1).t === 'sp') out.pop();
  return out;
}

const brace = (s) => `{${s}}`;
const ENV = { '(': 'pmatrix', '[': 'bmatrix', '{': 'Bmatrix', '|': 'vmatrix', '‖': 'Vmatrix' };
function symTex(v) {
  if (v === '-' || v === '−') return '-';
  if (REV[v]) return `\\${REV[v]} `;
  if (v === '{' || v === '}') return `\\${v}`;
  if (v === '#' || v === '%' || v === '$' || v === '&' || v === '_') return `\\${v}`;
  return v;
}
function tex(n) {
  if (!n) return '';
  switch (n.t) {
    case 'seq': {
      let s = '';
      for (const x of n.items) {
        const part = x.t === 'sp' ? ' ' : tex(x);
        // a command followed by a letter needs its space; otherwise drop the trailing blank
        s += part;
      }
      return s.replace(/ +/g, ' ').replace(/\\([a-zA-Z]+) (?=[^a-zA-Z ]|$)/g, '\\$1').trim();
    }
    case 'num': case 'id': return n.v;
    case 'sym': return symTex(n.v);
    case 'text': return `\\text{${n.v}}`;
    case 'frac': return `\\frac${brace(tex(strip(n.num)))}${brace(tex(strip(n.den)))}`;
    case 'scr': {
      const b = n.base.t === 'scr' || n.base.t === 'frac' ? brace(tex(n.base)) : tex(n.base);
      return `${b}${n.sub ? `_${brace(tex(n.sub))}` : ''}${n.sup ? `^${brace(tex(n.sup))}` : ''}`;
    }
    case 'ou': return n.over ? `\\overset${brace(tex(n.over))}${brace(tex(n.base))}` : `\\underset${brace(tex(n.under))}${brace(tex(n.base))}`;
    case 'root': return n.index ? `\\sqrt[${tex(n.index)}]${brace(tex(n.body))}` : `\\sqrt${brace(tex(n.body))}`;
    case 'nary': return `${tex(n.op)}${brace(tex(n.body))}`;
    case 'fn': return `\\${n.name} `;
    case 'fnapp': { const f = n.fn.t === 'fn' ? `\\${n.fn.name}` : tex(n.fn).trim(); const b = tex(n.body); return `${f}${/^[a-zA-Z]/.test(b) ? ' ' : ''}${b}`; }
    case 'acc': return `\\${n.name}${brace(tex(n.body))}`;
    case 'grp': {
      if (n.open === '〖') return brace(tex(n.body));
      // a bracket around a matrix is the matrix's own delimiter
      if (n.open === '{' && !n.close && n.body.items.length === 1 && n.body.items[0].t === 'mat') return matTex(n.body.items[0], 'cases');
      if (n.body.items.length === 1 && n.body.items[0].t === 'mat' && ENV[n.open]) return matTex(n.body.items[0], ENV[n.open]);
      const o = n.open === '{' ? '\\{' : n.open === '⟨' ? '\\langle ' : n.open, c = n.close === '}' ? '\\}' : n.close === '⟩' ? '\\rangle ' : n.close;
      return `\\left${o || '.'}${tex(n.body)}\\right${c || '.'}`;
    }
    case 'mat': return matTex(n, 'matrix');
    default: return '';
  }
}
function needsSpace(body) { const s = tex(body); return /^[a-zA-Z]/.test(s); }
function matTex(m, env) { return `\\begin{${env}}${m.rows.map((r) => r.map((c) => tex(c)).join('&')).join('\\\\')}\\end{${env}}`; }
/** a fraction / script operand in parentheses loses them */
function strip(n) {
  if (n?.t === 'grp' && n.open === '(' && n.close === ')') return n.body;
  if (n?.t === 'seq' && n.items.length === 1) return strip(n.items[0]);
  return n;
}

export function unicodeMathToLatex(src) {
  const p = new UM(String(src ?? '').replace(/⁢/g, '').replace(/ /g, ' '));
  const ast = p.expr();
  // anything left (unbalanced closing brackets) is kept as text
  let s = tex(ast);
  while (!p.eof()) { s += symTex(p.c[p.i++]); }
  return s.trim();
}

// ───────────── LaTeX → UnicodeMath ─────────────

const ACC_COMB = { hat: '̂', widehat: '̂', check: '̌', tilde: '̃', widetilde: '̃', acute: '́', grave: '̀', dot: '̇', ddot: '̈', dddot: '⃛', breve: '̆', bar: '̅', vec: '⃗', mathring: '̊' };
const ACC_PREFIX = { overline: '¯', underline: '▁', overbrace: '⏞', underbrace: '⏟' };
const MATRIX_FENCE = { pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], cases: ['{', '┤'] };

function umItems(items) {
  let s = '';
  for (let i = 0; i < items.length; i++) {
    const n = items[i];
    const base = n.t === 'scripts' ? n.base : n;
    if (base?.t === 'op' && items[i + 1]) {
      // the operand of a large operator follows ▒
      s += um(n);
      s += `▒${umArg(items[i + 1])}`;
      i++;
      continue;
    }
    s += um(n);
  }
  return s;
}
/** an argument: one token stays bare, anything longer goes in parentheses */
function umArg(n) {
  const s = um(n);
  if ([...s].length <= 1) return s;
  if (n.t === 'mn' || n.t === 'mi') return s;
  if (n.t === 'row' && n.items.length === 1) return umArg(n.items[0]);
  if (n.t === 'group' && n.body.items.length === 1) return umArg(n.body.items[0]);
  if (/^[0-9.]+$/.test(s) || /^[\p{L}]$/u.test(s)) return s;
  if (n.t === 'fenced' && n.open === '(' && n.close === ')') return `(${s})`;   // (…) as an argument keeps its brackets: ((a+b))
  if (n.t === 'fenced' && n.open && n.open !== '(') return s;
  return `(${s})`;
}
function um(n) {
  if (!n) return '';
  switch (n.t) {
    case 'row': return umItems(n.items);
    case 'group': return umItems(n.body.items);
    case 'mi': return n.unknown ? `\\${n.v}` : n.v;
    case 'mn': return n.v;
    case 'mo': return n.v === '−' ? '-' : n.v;
    case 'space': return ' ';
    case 'text': return `"${n.v}"`;
    case 'variant': case 'style': case 'color': case 'phantom': return um(n.body);
    case 'boxed': return `▭(${um(n.body)})`;
    case 'fn': return `${n.name}⁡`;
    case 'op': return n.v;
    case 'frac': return n.binom ? `(${um(n.num)}¦${um(n.den)})` : `${umArg(n.num)}/${umArg(n.den)}`;
    case 'sqrt': return n.index ? `√(${um(n.index)}&${um(n.body)})` : `√${umArg(n.body)}`;
    case 'scripts': {
      const base = n.base.t === 'fn' ? n.base.name : n.base.t === 'op' ? n.base.v : n.base.t === 'fenced' ? um(n.base) : umArg(n.base);
      return `${base}${n.sub ? `_${umArg(n.sub)}` : ''}${n.sup ? `^${umArg(n.sup)}` : ''}${n.base.t === 'fn' ? '⁡' : ''}`;
    }
    case 'overunder': return `${umArg(n.base)}${n.over ? `┴${umArg(n.over)}` : ''}${n.under ? `┬${umArg(n.under)}` : ''}`;
    case 'accent': {
      if (ACC_COMB[n.name]) { const b = umArg(n.body); return `${b}${ACC_COMB[n.name]}`; }
      return `${ACC_PREFIX[n.name] || ''}${umArg(n.body).replace(/^(?!\()(.*)$/, '($1)')}`;
    }
    case 'fenced': return `${n.open === '' ? '〖' : n.open}${n.parts.map((p, i) => umItems(p.items) + (n.seps[i] ? n.seps[i] : '')).join('')}${n.close === '' ? (n.open === '' ? '〗' : '┤') : n.close}`;
    case 'matrix': {
      const body = `■(${n.rows.map((r) => r.map((c) => umItems(c.items)).join('&')).join('@')})`;
      const f = MATRIX_FENCE[n.env];
      return f ? `${f[0]}${body}${f[1]}` : body;
    }
    default: return '';
  }
}

export function latexToUnicodeMath(latex) {
  let ast;
  try { ast = parseLatex(String(latex ?? '')); } catch { return String(latex ?? ''); }
  return um(ast).replace(/\s+/g, ' ').trim();
}

/** Linear-format text shown for an equation (Linear mode, fallback text of inline math runs). */
export function linearText(latex) { return latexToUnicodeMath(latex); }
