// The equation window's visual editor: the equation as boxes and slots that are typed into directly.
// The equation is a tree of rows (lists of items); an item is a symbol or a structure whose slots are
// rows (a fraction's numerator and denominator, a root's index and body …). It is read from TeX and
// written back as TeX (the form equations are kept in), so files and the other editors see no change.
//
// Keys: letters, digits and operators go in at the caret; ← → move through and into structures, ↑ ↓
// between a structure's slots, Tab to the next empty slot; ^ and _ make scripts, / a fraction of what
// stands before the caret, \name a symbol or a structure (\alpha, \frac …); Backspace deletes what
// stands before the caret, and at the start of a slot takes its structure apart; Shift with the arrows
// selects in a row (a template put in then holds the selection).
import { escapeHtml } from './dom.js';
import * as native from '../platform/native.js';

const R = String.raw;

/** An equation's look in the text: built up (MathML), or its linear form when it is shown linear. */
export const isLinear = (el) => { try { return Boolean(JSON.parse(el?.dataset?.ix || '{}').obj?.eq?.linear); } catch { return false; } };
export async function equationLook(el, tex) {
  if (isLinear(el)) {
    const reply = await native.core('equationLinear', { tex }).catch(() => null);
    return `<span class="math-linear">${escapeHtml(reply?.linear || tex)}</span>`;
  }
  const { mathml } = await import('./equationwindow.js');
  return mathml(tex);
}

// ───────────────────────── the palettes: TeX and what it shows

/** Symbols by palette: [tex, glyph]. */
export const SYMBOL_GROUPS = [
  ['greekLower', [
    [R`\alpha`, 'α'], [R`\beta`, 'β'], [R`\gamma`, 'γ'], [R`\delta`, 'δ'], [R`\epsilon`, 'ϵ'], [R`\varepsilon`, 'ε'], [R`\zeta`, 'ζ'], [R`\eta`, 'η'],
    [R`\theta`, 'θ'], [R`\vartheta`, 'ϑ'], [R`\iota`, 'ι'], [R`\kappa`, 'κ'], [R`\lambda`, 'λ'], [R`\mu`, 'μ'], [R`\nu`, 'ν'], [R`\xi`, 'ξ'],
    [R`\pi`, 'π'], [R`\varpi`, 'ϖ'], [R`\rho`, 'ρ'], [R`\varrho`, 'ϱ'], [R`\sigma`, 'σ'], [R`\varsigma`, 'ς'], [R`\tau`, 'τ'], [R`\upsilon`, 'υ'],
    [R`\phi`, 'ϕ'], [R`\varphi`, 'φ'], [R`\chi`, 'χ'], [R`\psi`, 'ψ'], [R`\omega`, 'ω'],
  ]],
  ['greekUpper', [
    [R`\Gamma`, 'Γ'], [R`\Delta`, 'Δ'], [R`\Theta`, 'Θ'], [R`\Lambda`, 'Λ'], [R`\Xi`, 'Ξ'], [R`\Pi`, 'Π'], [R`\Sigma`, 'Σ'], [R`\Upsilon`, 'Υ'],
    [R`\Phi`, 'Φ'], [R`\Psi`, 'Ψ'], [R`\Omega`, 'Ω'], ['A', 'A'], ['B', 'B'], ['E', 'E'], ['Z', 'Z'], ['H', 'H'], ['I', 'I'], ['K', 'K'], ['M', 'M'], ['N', 'N'], ['O', 'O'], ['P', 'P'], ['T', 'T'], ['X', 'X'],
  ]],
  ['operators', [
    ['+', '+'], ['-', '−'], [R`\pm`, '±'], [R`\mp`, '∓'], [R`\times`, '×'], [R`\div`, '÷'], [R`\cdot`, '⋅'], [R`\ast`, '∗'], [R`\star`, '⋆'],
    [R`\circ`, '∘'], [R`\bullet`, '∙'], [R`\oplus`, '⊕'], [R`\ominus`, '⊖'], [R`\otimes`, '⊗'], [R`\odot`, '⊙'], [R`\oslash`, '⊘'], [R`\uplus`, '⊎'],
    [R`\sqcup`, '⊔'], [R`\sqcap`, '⊓'], [R`\wr`, '≀'], [R`\amalg`, '⨿'], [R`\dagger`, '†'], [R`\ddagger`, '‡'], [R`\diamond`, '⋄'], ['!', '!'], ['/', '/'],
  ]],
  ['relations', [
    ['=', '='], [R`\neq`, '≠'], ['<', '<'], ['>', '>'], [R`\le`, '≤'], [R`\ge`, '≥'], [R`\leqq`, '≦'], [R`\geqq`, '≧'], [R`\ll`, '≪'], [R`\gg`, '≫'],
    [R`\approx`, '≈'], [R`\approxeq`, '≊'], [R`\equiv`, '≡'], [R`\nequiv`, '≢'], [R`\sim`, '∼'], [R`\simeq`, '≃'], [R`\cong`, '≅'], [R`\ncong`, '≇'],
    [R`\propto`, '∝'], [R`\asymp`, '≍'], [R`\doteq`, '≐'], [R`\coloneqq`, '≔'], [R`\triangleq`, '≜'], [R`\prec`, '≺'], [R`\succ`, '≻'], [R`\preceq`, '⪯'],
    [R`\succeq`, '⪰'], [R`\lesssim`, '≲'], [R`\gtrsim`, '≳'], [R`\nless`, '≮'], [R`\ngtr`, '≯'], [R`\nleq`, '≰'], [R`\ngeq`, '≱'],
  ]],
  ['arrows', [
    [R`\to`, '→'], [R`\leftarrow`, '←'], [R`\leftrightarrow`, '↔'], [R`\Rightarrow`, '⇒'], [R`\Leftarrow`, '⇐'], [R`\Leftrightarrow`, '⇔'], [R`\uparrow`, '↑'],
    [R`\downarrow`, '↓'], [R`\updownarrow`, '↕'], [R`\Uparrow`, '⇑'], [R`\Downarrow`, '⇓'], [R`\Updownarrow`, '⇕'], [R`\nearrow`, '↗'], [R`\searrow`, '↘'],
    [R`\nwarrow`, '↖'], [R`\swarrow`, '↙'], [R`\mapsto`, '↦'], [R`\longrightarrow`, '⟶'], [R`\longleftarrow`, '⟵'], [R`\Longrightarrow`, '⟹'],
    [R`\Longleftarrow`, '⟸'], [R`\longleftrightarrow`, '⟷'], [R`\hookrightarrow`, '↪'], [R`\hookleftarrow`, '↩'], [R`\rightleftharpoons`, '⇌'],
    [R`\leftharpoonup`, '↼'], [R`\rightharpoonup`, '⇀'], [R`\twoheadrightarrow`, '↠'], [R`\circlearrowleft`, '↺'], [R`\circlearrowright`, '↻'],
  ]],
  ['logic', [
    [R`\neg`, '¬'], [R`\wedge`, '∧'], [R`\vee`, '∨'], [R`\veebar`, '⊻'], [R`\barwedge`, '⊼'], [R`\forall`, '∀'], [R`\exists`, '∃'], [R`\nexists`, '∄'],
    [R`\therefore`, '∴'], [R`\because`, '∵'], [R`\vdash`, '⊢'], [R`\dashv`, '⊣'], [R`\models`, '⊨'], [R`\nvdash`, '⊬'], [R`\top`, '⊤'], [R`\bot`, '⊥'],
    [R`\implies`, '⟹'], [R`\iff`, '⟺'],
  ]],
  ['sets', [
    [R`\in`, '∈'], [R`\notin`, '∉'], [R`\ni`, '∋'], [R`\subset`, '⊂'], [R`\supset`, '⊃'], [R`\subseteq`, '⊆'], [R`\supseteq`, '⊇'], [R`\subsetneq`, '⊊'],
    [R`\supsetneq`, '⊋'], [R`\nsubseteq`, '⊈'], [R`\nsupseteq`, '⊉'], [R`\cup`, '∪'], [R`\cap`, '∩'], [R`\setminus`, '∖'], [R`\emptyset`, '∅'],
    [R`\complement`, '∁'], [R`\sqsubset`, '⊏'], [R`\sqsupset`, '⊐'], [R`\sqsubseteq`, '⊑'], [R`\sqsupseteq`, '⊒'], [R`\aleph`, 'ℵ'], [R`\beth`, 'ℶ'],
    [R`\mathbb{N}`, 'ℕ'], [R`\mathbb{Z}`, 'ℤ'], [R`\mathbb{Q}`, 'ℚ'], [R`\mathbb{R}`, 'ℝ'], [R`\mathbb{C}`, 'ℂ'],
  ]],
  ['geometry', [
    [R`\angle`, '∠'], [R`\measuredangle`, '∡'], [R`\sphericalangle`, '∢'], [R`\perp`, '⊥'], [R`\parallel`, '∥'], [R`\nparallel`, '∦'], [R`\triangle`, '△'],
    [R`\square`, '□'], [R`\blacksquare`, '■'], [R`\lozenge`, '◊'], [R`\degree`, '°'], [R`\mid`, '∣'], [R`\nmid`, '∤'], [R`\bigtriangleup`, '△'],
    [R`\bigtriangledown`, '▽'], [R`\triangleleft`, '◁'], [R`\triangleright`, '▷'], [R`\smile`, '⌣'], [R`\frown`, '⌢'], [R`\overline{AB}`, 'A̅B̅'], [R`\overrightarrow{AB}`, 'AB⃗'],
  ]],
  ['misc', [
    [R`\infty`, '∞'], [R`\partial`, '∂'], [R`\nabla`, '∇'], [R`\hbar`, 'ℏ'], [R`\ell`, 'ℓ'], [R`\wp`, '℘'], [R`\Re`, 'ℜ'], [R`\Im`, 'ℑ'], [R`\prime`, '′'],
    [R`\ldots`, '…'], [R`\cdots`, '⋯'], [R`\vdots`, '⋮'], [R`\ddots`, '⋱'], [R`\checkmark`, '✓'], [R`\S`, '§'], [R`\P`, '¶'], [R`\clubsuit`, '♣'],
    [R`\diamondsuit`, '♢'], [R`\heartsuit`, '♡'], [R`\spadesuit`, '♠'], [R`\flat`, '♭'], [R`\natural`, '♮'], [R`\sharp`, '♯'], [R`\gimel`, 'ℷ'], [R`\mho`, '℧'],
    [R`\imath`, 'ı'], [R`\jmath`, 'ȷ'], [R`\Box`, '□'],
  ]],
];

/** What a TeX command shows (beyond the palettes). */
const MORE_GLYPHS = {
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', gets: '←', rightarrow: '→', land: '∧', lor: '∨', lnot: '¬', dots: '…', varnothing: '∅', owns: '∋',
  langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', vert: '|', Vert: '‖', lvert: '|', rvert: '|', lVert: '‖', rVert: '‖', '|': '‖',
  '{': '{', '}': '}', '%': '%', '$': '$', '#': '#', '&': '&', _: '_', colon: ':', eqqcolon: '≕', nsim: '≁', perp: '⊥', dagger: '†', vDash: '⊨', bowtie: '⋈',
  ',': '\u2009', ':': '\u205f', ';': '\u2004', '!': '', ' ': '\u2005', quad: '\u2003', qquad: '\u2003\u2003', thinspace: '\u2009',
};
const GLYPHS = Object.fromEntries([...SYMBOL_GROUPS.flatMap(([, list]) => list).filter(([tex]) => /^\\[A-Za-z]+$/.test(tex)).map(([tex, g]) => [tex.slice(1), g]), ...Object.entries(MORE_GLYPHS)]);

const LARGE = { sum: ['∑', true], prod: ['∏', true], coprod: ['∐', true], bigcup: ['⋃', true], bigcap: ['⋂', true], bigoplus: ['⨁', true], bigotimes: ['⨂', true], bigodot: ['⨀', true], bigvee: ['⋁', true], bigwedge: ['⋀', true], bigsqcup: ['⨆', true], biguplus: ['⨄', true], int: ['∫', false], iint: ['∬', false], iiint: ['∭', false], oint: ['∮', false], oiint: ['∯', false], oiiint: ['∰', false] };
const FUNCTIONS = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'coth', 'log', 'ln', 'lg', 'exp', 'deg', 'dim', 'ker', 'arg', 'hom', 'lim', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'Pr', 'limsup', 'liminf', 'argmax', 'argmin']);
const LIMIT_FUNCTIONS = new Set(['lim', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'Pr', 'limsup', 'liminf', 'argmax', 'argmin']);
const ACCENTS = { hat: '^', widehat: '^', check: 'ˇ', tilde: '~', widetilde: '~', acute: '´', grave: '`', dot: '˙', ddot: '¨', dddot: '⃛', bar: '‾', vec: '→', overrightarrow: '→', overleftarrow: '←', overleftrightarrow: '↔', breve: '˘', mathring: '˚', overline: '‾', underline: '_', overbrace: '⏞', underbrace: '⏟' };
const UNDER = new Set(['underline', 'underbrace']);
const FONTS = new Set(['mathbf', 'mathbb', 'mathcal', 'mathscr', 'mathfrak', 'mathrm', 'mathit', 'mathsf', 'mathtt', 'boldsymbol', 'bm']);
const TEXTS = new Set(['text', 'textrm', 'textnormal', 'mbox', 'textit', 'textbf']);
const ARROWS = { xrightarrow: '→', xleftarrow: '←', xRightarrow: '⇒', xLeftarrow: '⇐', xleftrightarrow: '↔', xLeftrightarrow: '⇔', xmapsto: '↦' };
const ENVS = { matrix: ['', ''], pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], cases: ['{', ''], aligned: ['', ''], array: ['', ''] };
const DELIMS = { '(': '(', ')': ')', '[': '[', ']': ']', '\\{': '{', '\\}': '}', '|': '|', '\\|': '‖', '\\langle': '⟨', '\\rangle': '⟩', '\\lfloor': '⌊', '\\rfloor': '⌋', '\\lceil': '⌈', '\\rceil': '⌉', '\\lvert': '|', '\\rvert': '|', '\\lVert': '‖', '\\rVert': '‖', '\\vert': '|', '\\Vert': '‖', '.': '' };

/** What a symbol item shows. */
export function glyphOf(tex) {
  if (!tex.startsWith('\\')) return { '-': '−', '*': '∗', "'": '′', '~': '\u2005' }[tex] ?? tex;
  const name = tex.slice(1);
  if (GLYPHS[name] !== undefined) return GLYPHS[name];
  if (LARGE[name]) return LARGE[name][0];
  return name;
}

// ───────────────────────── TeX → tree

function tokens(tex) {
  const out = [];
  let i = 0;
  while (i < tex.length) {
    const c = tex[i];
    if (c === '\\') {
      let j = i + 1;
      while (j < tex.length && /[A-Za-z]/.test(tex[j])) j += 1;
      if (j === i + 1 && j < tex.length) j += 1;
      const name = tex.slice(i + 1, j);
      if (name === '\\') out.push({ t: 'nl' });
      else out.push({ t: 'cmd', v: name });
      i = j;
      // A text's group as it is typed, spaces and all.
      if (TEXTS.has(name) || name === 'operatorname') {
        let k = i;
        while (/\s/.test(tex[k] ?? '')) k += 1;
        if (tex[k] === '{') {
          let depth = 0;
          let e = k;
          for (; e < tex.length; e += 1) { if (tex[e] === '{') depth += 1; if (tex[e] === '}') { depth -= 1; if (!depth) break; } }
          out.push({ t: 'raw', v: tex.slice(k + 1, e) });
          i = e + 1;
        }
      }
      continue;
    }
    if (/\s/.test(c)) { i += 1; continue; }
    if (c === '{' || c === '}' || c === '^' || c === '_' || c === '&') out.push({ t: c });
    else out.push({ t: 'ch', v: [...tex.slice(i, i + 2)][0] });
    i += [...tex.slice(i, i + 2)][0].length;
  }
  return out;
}

const sym = (tex) => ({ k: 'sym', tex });

class Reader {
  constructor(tex) { this.toks = tokens(tex); this.at = 0; this.depth = 0; }
  peek() { return this.toks[this.at]; }
  next() { return this.toks[this.at++]; }
  isCmd(name) { const t = this.peek(); return t?.t === 'cmd' && t.v === name; }

  row() {
    const items = [];
    this.depth += 1;
    if (this.depth > 80) { this.at = this.toks.length; this.depth -= 1; return items; }
    for (;;) {
      const tok = this.peek();
      if (!tok || tok.t === '}' || tok.t === '&' || tok.t === 'nl' || (tok.t === 'cmd' && (tok.v === 'right' || tok.v === 'end' || tok.v === 'middle'))) break;
      if (tok.t === '^' || tok.t === '_') { this.next(); this.script(items, tok.t === '^' ? 'sup' : 'sub'); continue; }
      if (tok.t === 'ch' && tok.v === "'") { this.next(); items.push(sym("'")); continue; }
      const item = this.atom(items);
      if (item) items.push(item);
    }
    this.depth -= 1;
    return items;
  }

  /** A script after the last item: into it when it takes limits, else a script item. */
  script(items, part) {
    const arg = this.arg();
    const last = items[items.length - 1];
    if (last && (last.k === 'op' || (last.k === 'fn' && LIMIT_FUNCTIONS.has(last.name)) || last.k === 'scr' || last.k === 'pre') && !last[part]) { last[part] = arg; return; }
    items.push({ k: 'scr', sub: part === 'sub' ? arg : null, sup: part === 'sup' ? arg : null });
  }

  /** One argument: a {group}'s items or one atom. */
  arg() {
    const tok = this.peek();
    if (!tok) return [];
    if (tok.t === '{') { this.next(); const r = this.row(); if (this.peek()?.t === '}') this.next(); return r; }
    if (tok.t === '}' || tok.t === '&' || tok.t === 'nl') return [];
    const item = this.atom([]);
    return item ? [item] : [];
  }

  /** `[…]` after \sqrt or an arrow: its items (null when there is none). */
  optional() {
    const tok = this.peek();
    if (!(tok?.t === 'ch' && tok.v === '[')) return null;
    this.next();
    const start = this.at;
    let depth = 0;
    while (this.at < this.toks.length) {
      const t = this.toks[this.at];
      if (t.t === '{') depth += 1;
      if (t.t === '}') depth -= 1;
      if (t.t === 'ch' && t.v === ']' && depth <= 0) break;
      this.at += 1;
    }
    const inner = new Reader('');
    inner.toks = this.toks.slice(start, this.at);
    this.at += 1;
    return inner.row();
  }

  /** The raw text of a {group} (for \text, \begin, \operatorname). */
  raw() {
    if (this.peek()?.t === 'raw') return this.next().v;
    const tok = this.peek();
    if (tok?.t !== '{') { this.next(); return tok?.v ?? ''; }
    this.next();
    let depth = 1;
    let out = '';
    while (this.at < this.toks.length) {
      const t = this.next();
      if (t.t === '{') depth += 1;
      if (t.t === '}') { depth -= 1; if (!depth) break; }
      out += t.t === 'cmd' ? `\\${t.v}${/[A-Za-z]$/.test(t.v) ? ' ' : ''}` : t.t === 'ch' ? t.v : t.t === 'nl' ? '\\\\' : t.t;
    }
    return out;
  }

  delim() {
    const tok = this.next();
    if (!tok) return '.';
    if (tok.t === 'ch') return tok.v;
    if (tok.t === 'cmd') return `\\${tok.v}`;
    return '.';
  }

  atom(items) {
    const tok = this.next();
    if (!tok) return null;
    if (tok.t === '{') {
      const inner = this.row();
      if (this.peek()?.t === '}') this.next();
      const after = this.peek();
      // An empty group before scripts: scripts on the left of what follows.
      if (!inner.length && (after?.t === '^' || after?.t === '_')) return { k: 'pre', sub: null, sup: null };
      if (after?.t === '^' || after?.t === '_' || inner.length !== 1) {
        if (!inner.length) return null;
        return { k: 'grp', a: inner };
      }
      return inner[0];
    }
    if (tok.t === 'ch') return sym(tok.v);
    if (tok.t !== 'cmd') return null;
    const name = tok.v;
    if (name === 'mark') return { k: 'mark' };
    if (['frac', 'dfrac', 'tfrac', 'cfrac'].includes(name)) return { k: 'frac', v: 'stack', a: this.arg(), b: this.arg() };
    if (name === 'sfrac') return { k: 'frac', v: 'skew', a: this.arg(), b: this.arg() };
    if (['binom', 'dbinom', 'tbinom'].includes(name)) return { k: 'frac', v: 'binom', a: this.arg(), b: this.arg() };
    if (name === 'sqrt') { const n = this.optional(); return { k: 'sqrt', n, a: this.arg() }; }
    if (name === 'left') {
      const o = this.delim();
      const a = this.row();
      let c = '.';
      if (this.isCmd('right')) { this.next(); c = this.delim(); }
      return { k: 'fence', o, c, a };
    }
    if (name === 'begin') {
      const env = this.raw().trim();
      if (env === 'array') this.raw();
      const cells = [[]];
      for (;;) {
        cells[cells.length - 1].push(this.row());
        const t = this.peek();
        if (!t) break;
        if (t.t === '&') { this.next(); continue; }
        if (t.t === 'nl') { this.next(); cells.push([]); continue; }
        if (t.t === 'cmd' && t.v === 'end') { this.next(); this.raw(); break; }
        this.next();
      }
      if (cells.length > 1 && cells[cells.length - 1].every((c) => !c.length)) cells.pop();
      return { k: 'mat', env: ENVS[env] ? env : 'matrix', cells };
    }
    if (ACCENTS[name]) return { k: 'acc', tex: `\\${name}`, a: this.arg() };
    if (name === 'overset' || name === 'underset' || name === 'stackrel') { const a = this.arg(); return { k: 'stk', tex: `\\${name === 'stackrel' ? 'overset' : name}`, a, b: this.arg() }; }
    if (ARROWS[name]) { const b = this.optional(); return { k: 'stk', tex: `\\${name}`, a: this.arg(), b }; }
    if (TEXTS.has(name)) return { k: 'text', a: [...this.raw()].map((c) => sym(c)) };
    if (name === 'operatorname') return { k: 'fn', name: this.raw().trim(), sub: null, sup: null };
    if (FONTS.has(name)) return { k: 'font', tex: `\\${name}`, a: this.arg() };
    if (LARGE[name]) return { k: 'op', tex: `\\${name}`, sub: null, sup: null };
    if (FUNCTIONS.has(name)) return { k: 'fn', name, sub: null, sup: null };
    if (['limits', 'nolimits', 'displaystyle', 'textstyle', 'right', 'end'].includes(name)) return null;
    void items;
    return sym(`\\${name}`);
  }
}

/** The tree of a TeX equation: a row of items. */
export function parseTex(tex) {
  const r = new Reader(String(tex ?? ''));
  const out = [];
  while (r.at < r.toks.length) {
    out.push(...r.row());
    const t = r.peek();
    if (t) { r.next(); if (t.t === '&') out.push(sym('&')); }
  }
  return out;
}

// ───────────────────────── tree → TeX

const isCommandEnd = (s) => /\\[A-Za-z]+$/.test(s);

/** A row as TeX. */
export function rowTex(row) {
  let out = '';
  for (const item of row ?? []) {
    const piece = itemTex(item);
    if (!piece) continue;
    if (isCommandEnd(out) && /^[A-Za-z0-9]/.test(piece)) out += ' ';
    out += piece;
  }
  return out;
}
const g = (row) => `{${rowTex(row)}}`;
const scripts = (item) => `${item.sub ? `_${g(item.sub)}` : ''}${item.sup ? `^${g(item.sup)}` : ''}`;

function itemTex(item) {
  switch (item.k) {
    case 'sym': return item.tex;
    case 'mark': return '';
    case 'frac': return item.v === 'skew' ? `\\sfrac${g(item.a)}${g(item.b)}` : item.v === 'lin' ? `${g(item.a)}/${g(item.b)}` : item.v === 'binom' ? `\\binom${g(item.a)}${g(item.b)}` : `\\frac${g(item.a)}${g(item.b)}`;
    case 'scr': return scripts(item) || '{}';
    case 'pre': return `{}${scripts(item)}`;
    case 'sqrt': return item.n ? `\\sqrt[${rowTex(item.n)}]${g(item.a)}` : `\\sqrt${g(item.a)}`;
    case 'op': return `${item.tex}${scripts(item)}`;
    case 'fn': return `${FUNCTIONS.has(item.name) ? `\\${item.name}` : `\\operatorname{${item.name}}`}${scripts(item)}`;
    case 'fence': return `\\left${item.o} ${rowTex(item.a)}\\right${item.c}`.replace(/\\left([A-Za-z\\]+) /, '\\left$1 ');
    case 'acc': return `${item.tex}${g(item.a)}`;
    case 'stk': return ARROWS[item.tex.slice(1)] ? `${item.tex}${item.b ? `[${rowTex(item.b)}]` : ''}${g(item.a)}` : `${item.tex}${g(item.a)}${g(item.b ?? [])}`;
    case 'mat': return `\\begin{${item.env}}${item.cells.map((r) => r.map((c) => rowTex(c)).join(' & ')).join(' \\\\ ')}\\end{${item.env}}`;
    case 'text': return `\\text{${item.a.map((s) => s.tex.replace(/[{}\\]/g, '')).join('')}}`;
    case 'font': return `${item.tex}${g(item.a)}`;
    case 'grp': return g(item.a);
    default: return '';
  }
}

/** The slots of a structure, in the order the caret goes through them. */
export function slotsOf(item) {
  switch (item.k) {
    case 'frac': return [item.a, item.b];
    case 'scr': case 'pre': case 'op': case 'fn': return [item.sub, item.sup].filter(Boolean);
    case 'sqrt': return [item.n, item.a].filter(Boolean);
    case 'fence': case 'acc': case 'text': case 'font': case 'grp': return [item.a];
    case 'stk': return ARROWS[item.tex.slice(1)] ? [item.a, item.b].filter(Boolean) : [item.a, item.b ?? (item.b = [])];
    case 'mat': return item.cells.flat();
    default: return [];
  }
}

// ───────────────────────── the editor

const isLetter = (tex) => /^[A-Za-z]$/.test(tex) || /^\\(alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|varpi|rho|varrho|sigma|varsigma|tau|upsilon|phi|varphi|chi|psi|omega)$/.test(tex);
const OPERATOR_TEX = /^(\+|-|=|<|>|,|;|:|!|\\(pm|mp|times|div|cdot|ast|circ|bullet|oplus|otimes|cup|cap|setminus|wedge|vee|le|ge|leq|geq|neq|ne|approx|equiv|sim|simeq|cong|propto|in|notin|ni|subset|supset|subseteq|supseteq|to|rightarrow|leftarrow|leftrightarrow|Rightarrow|Leftarrow|Leftrightarrow|mapsto|ll|gg|coloneqq|triangleq|mid|parallel|perp|iff|implies))$/;

/**
 * Makes `host` an equation editor. opts: { onChange(tex), fontSize }. Returns { set(tex), tex(), focus(),
 * insert(snippet) (a palette's TeX, '#' where the caret or the selection goes), element }.
 */
export function mathEditor(host, opts = {}) {
  let root = [];
  let caret = { row: root, i: 0 };
  let anchor = null; // the other end of a selection in caret.row
  let parents = new Map(); // row → { item, row (the row holding the item) }
  let rowIds = new Map();
  let rowsById = [];
  let command = null; // a \name being typed: { row, i, text }
  const undo = [];
  const redo = [];

  host.classList.add('me-editor');
  host.innerHTML = `<div class="me-view" aria-hidden="true"></div><textarea class="me-input" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="${escapeHtml(opts.label ?? '')}"></textarea>`;
  const view = host.querySelector('.me-view');
  const input = host.querySelector('.me-input');

  function index() {
    parents = new Map();
    rowIds = new Map();
    rowsById = [];
    const walk = (row) => {
      rowIds.set(row, rowsById.length);
      rowsById.push(row);
      for (const item of row) for (const slot of slotsOf(item)) { parents.set(slot, { item, row }); walk(slot); }
    };
    walk(root);
  }

  // ── drawing

  const selected = (row, i) => anchor !== null && caret.row === row && i >= Math.min(anchor, caret.i) && i < Math.max(anchor, caret.i);
  function drawRow(row, cls = '') {
    const id = rowIds.get(row);
    const parts = [];
    row.forEach((item, i) => {
      if (caret.row === row && caret.i === i) parts.push(caretHtml());
      parts.push(drawItem(item, i, selected(row, i)));
    });
    if (caret.row === row && caret.i === row.length) parts.push(caretHtml());
    return `<span class="me-row${row.length ? '' : ' me-empty'}${cls ? ` ${cls}` : ''}" data-row="${id}">${parts.join('')}</span>`;
  }
  const caretHtml = () => (command ? `<span class="me-command">${escapeHtml(command.text)}</span>` : '') + '<span class="me-caret"></span>';
  function drawItem(item, i, sel) {
    const at = `data-i="${i}" class="me-item me-${item.k}${sel ? ' me-sel' : ''}`;
    const sub = (row) => (row ? drawRow(row, 'me-small') : '');
    switch (item.k) {
      case 'sym': {
        const glyph = glyphOf(item.tex);
        const kind = isLetter(item.tex) && !/^[A-Z]$/.test(item.tex) && /^[a-z]$|^\\/.test(item.tex) ? ' me-it' : OPERATOR_TEX.test(item.tex) ? ' me-bin' : /^\\[A-Za-z]+$/.test(item.tex) && glyph === item.tex.slice(1) ? ' me-raw' : '';
        return `<span ${at}${kind}">${escapeHtml(glyph)}</span>`;
      }
      case 'frac':
        if (item.v === 'skew') return `<span ${at} me-skew"><span class="me-up">${drawRow(item.a, 'me-small')}</span><span class="me-slash">⁄</span><span class="me-down">${drawRow(item.b, 'me-small')}</span></span>`;
        if (item.v === 'lin') return `<span ${at} me-lin">${drawRow(item.a)}<span class="me-bin">/</span>${drawRow(item.b)}</span>`;
        return `<span ${at}${item.v === 'binom' ? ' me-binom' : ''}">${item.v === 'binom' ? '<span class="me-delim">(</span>' : ''}<span class="me-stack${item.v === 'binom' ? ' me-nobar' : ''}"><span class="me-num">${drawRow(item.a)}</span><span class="me-den">${drawRow(item.b)}</span></span>${item.v === 'binom' ? '<span class="me-delim">)</span>' : ''}</span>`;
      case 'scr': case 'pre':
        return `<span ${at}"><span class="me-sup">${sub(item.sup)}</span><span class="me-sub">${sub(item.sub)}</span></span>`;
      case 'sqrt':
        return `<span ${at}">${item.n ? `<span class="me-index">${drawRow(item.n, 'me-small')}</span>` : ''}<span class="me-radix">√</span><span class="me-radicand">${drawRow(item.a)}</span></span>`;
      case 'op': {
        const [glyph, limits] = LARGE[item.tex.slice(1)] ?? ['∑', true];
        if (limits) return `<span ${at} me-limits"><span class="me-over">${sub(item.sup)}</span><span class="me-bigsym">${glyph}</span><span class="me-under">${sub(item.sub)}</span></span>`;
        return `<span ${at}"><span class="me-bigsym me-int">${glyph}</span><span class="me-scripts"><span class="me-sup">${sub(item.sup)}</span><span class="me-sub">${sub(item.sub)}</span></span></span>`;
      }
      case 'fn':
        if (LIMIT_FUNCTIONS.has(item.name) && item.sub) return `<span ${at} me-limits"><span class="me-over">${sub(item.sup)}</span><span class="me-fname">${escapeHtml(item.name)}</span><span class="me-under">${sub(item.sub)}</span></span>`;
        return `<span ${at}"><span class="me-fname">${escapeHtml(item.name)}</span>${item.sub || item.sup ? `<span class="me-scripts"><span class="me-sup">${sub(item.sup)}</span><span class="me-sub">${sub(item.sub)}</span></span>` : ''}</span>`;
      case 'fence':
        return `<span ${at}"><span class="me-delim">${escapeHtml(DELIMS[item.o] ?? item.o)}</span>${drawRow(item.a)}<span class="me-delim">${escapeHtml(DELIMS[item.c] ?? item.c)}</span></span>`;
      case 'acc': {
        const name = item.tex.slice(1);
        const under = UNDER.has(name);
        const mark = `<span class="me-mark${['overline', 'bar', 'underline'].includes(name) ? ' me-line' : ''}">${['overline', 'bar', 'underline'].includes(name) ? '' : escapeHtml(ACCENTS[name] ?? '^')}</span>`;
        return `<span ${at}${under ? ' me-under-acc' : ''}">${under ? '' : mark}${drawRow(item.a)}${under ? mark : ''}</span>`;
      }
      case 'stk': {
        const arrow = ARROWS[item.tex.slice(1)];
        if (arrow) return `<span ${at} me-limits"><span class="me-over">${drawRow(item.a, 'me-small')}</span><span class="me-arrow">${arrow}</span><span class="me-under">${item.b ? drawRow(item.b, 'me-small') : ''}</span></span>`;
        const over = item.tex === '\\overset';
        return `<span ${at} me-limits"><span class="me-over">${over ? drawRow(item.a, 'me-small') : ''}</span><span class="me-base">${drawRow(item.b ?? [])}</span><span class="me-under">${over ? '' : drawRow(item.a, 'me-small')}</span></span>`;
      }
      case 'mat': {
        const [o, c] = ENVS[item.env] ?? ['', ''];
        const cols = Math.max(1, ...item.cells.map((r) => r.length));
        return `<span ${at}">${o ? `<span class="me-delim">${escapeHtml(o)}</span>` : ''}<span class="me-grid${item.env === 'cases' || item.env === 'aligned' ? ' me-left' : ''}" style="grid-template-columns:repeat(${cols},auto)">${item.cells.map((r) => r.map((cell) => `<span class="me-cell">${drawRow(cell)}</span>`).join('') + '<span class="me-cell"></span>'.repeat(cols - r.length)).join('')}</span>${c ? `<span class="me-delim">${escapeHtml(c)}</span>` : ''}</span>`;
      }
      case 'text': return `<span ${at}">${drawRow(item.a)}</span>`;
      case 'font': return `<span ${at}" data-font="${escapeHtml(item.tex.slice(1))}">${drawRow(item.a)}</span>`;
      case 'grp': return `<span ${at}">${drawRow(item.a)}</span>`;
      default: return '';
    }
  }

  function draw() {
    index();
    view.innerHTML = drawRow(root, 'me-top');
    // Brackets as tall as what they hold.
    for (const el of view.querySelectorAll('.me-fence, .me-mat, .me-binom')) {
      const inside = [...el.children].filter((c) => !c.classList.contains('me-delim'));
      const h = Math.max(...inside.map((c) => c.getBoundingClientRect().height), 0);
      for (const d of el.querySelectorAll(':scope > .me-delim')) {
        const own = d.getBoundingClientRect().height || 1;
        const k = Math.max(1, h / own);
        d.style.transform = k > 1.15 ? `scaleY(${k.toFixed(2)})` : '';
      }
    }
    for (const el of view.querySelectorAll('.me-sqrt')) {
      const body = el.querySelector(':scope > .me-radicand');
      const radix = el.querySelector(':scope > .me-radix');
      const k = Math.max(1, (body?.getBoundingClientRect().height ?? 0) / (radix?.getBoundingClientRect().height || 1));
      if (radix) radix.style.transform = k > 1.15 ? `scaleY(${k.toFixed(2)})` : '';
    }
    view.querySelector('.me-caret')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  function changed() {
    draw();
    opts.onChange?.(rowTex(root));
  }
  function remember() {
    undo.push(rowTex(root));
    if (undo.length > 200) undo.shift();
    redo.length = 0;
  }

  // ── caret moves

  const parentOf = (row) => parents.get(row);
  const slotIndex = (row) => { const p = parentOf(row); return p ? slotsOf(p.item).indexOf(row) : -1; };
  const place = (row, i) => { caret = { row, i: Math.max(0, Math.min(i, row.length)) }; };

  function left() {
    const { row, i } = caret;
    if (i > 0) {
      const slots = slotsOf(row[i - 1]);
      if (slots.length && row[i - 1].k !== 'text') { const s = slots[slots.length - 1]; place(s, s.length); } else place(row, i - 1);
      return;
    }
    const p = parentOf(row);
    if (!p) return;
    const slots = slotsOf(p.item);
    const k = slots.indexOf(row);
    if (k > 0) place(slots[k - 1], slots[k - 1].length);
    else place(p.row, p.row.indexOf(p.item));
  }
  function right() {
    const { row, i } = caret;
    if (i < row.length) {
      const slots = slotsOf(row[i]);
      if (slots.length && row[i].k !== 'text') place(slots[0], 0); else place(row, i + 1);
      return;
    }
    const p = parentOf(row);
    if (!p) return;
    const slots = slotsOf(p.item);
    const k = slots.indexOf(row);
    if (k < slots.length - 1) place(slots[k + 1], 0);
    else place(p.row, p.row.indexOf(p.item) + 1);
  }
  /** ↑ (-1) or ↓ (1): to the slot above or below in the structure around the caret. */
  function vertical(dir) {
    let row = caret.row;
    while (row) {
      const p = parentOf(row);
      if (!p) return;
      const { item } = p;
      let to = null;
      if (item.k === 'frac' && item.v !== 'lin') to = dir > 0 && row === item.a ? item.b : dir < 0 && row === item.b ? item.a : null;
      else if (['scr', 'pre', 'op', 'fn'].includes(item.k)) to = dir < 0 && row === item.sub ? item.sup : dir > 0 && row === item.sup ? item.sub : null;
      else if (item.k === 'mat') {
        const r = item.cells.findIndex((cells) => cells.includes(row));
        const c = item.cells[r].indexOf(row);
        to = item.cells[r + dir]?.[c] ?? null;
      } else if (item.k === 'stk') to = dir > 0 && row === item.a && item.tex !== '\\underset' ? item.b : dir < 0 && row === item.b ? item.a : null;
      if (to) { place(to, Math.min(caret.i, to.length)); return; }
      row = p.row;
    }
  }
  /** Every slot in order, with its depth. */
  function allRows() {
    const out = [];
    const walk = (row) => { out.push(row); for (const item of row) for (const s of slotsOf(item)) walk(s); };
    walk(root);
    return out;
  }
  function tab(dir) {
    const rows = allRows();
    const at = rows.indexOf(caret.row);
    for (let k = 1; k <= rows.length; k += 1) {
      const r = rows[(at + dir * k + rows.length * 2) % rows.length];
      if (!r.length && r !== root) { place(r, 0); return; }
    }
    // No empty slot: to the end of the next slot.
    const r = rows[(at + dir + rows.length) % rows.length];
    place(r, r.length);
  }

  // ── changes

  function takeSelection() {
    if (anchor === null || anchor === caret.i) { anchor = null; return []; }
    const [a, b] = [Math.min(anchor, caret.i), Math.max(anchor, caret.i)];
    const out = caret.row.splice(a, b - a);
    caret.i = a;
    anchor = null;
    return out;
  }
  function put(items) {
    caret.row.splice(caret.i, 0, ...items);
    caret.i += items.length;
  }

  /** A palette's TeX at the caret: '#' takes the selection (or the caret). */
  function insert(snippet) {
    remember();
    const picked = takeSelection();
    const tree = parseTex(String(snippet).replace('#', '\\mark '));
    put(tree);
    index();
    // The selection where the mark is; the caret there, or (with a selection) in the first empty slot after it.
    const rows = allRows();
    let markRow = null;
    let markAt = -1;
    for (const r of rows) { const k = r.findIndex((it) => it.k === 'mark'); if (k >= 0) { markRow = r; markAt = k; break; } }
    if (markRow) {
      markRow.splice(markAt, 1, ...picked);
      index();
      if (picked.length) {
        const after = allRows();
        const empty = after.slice(after.indexOf(markRow) + 1).find((r) => !r.length && r !== root);
        if (empty) place(empty, 0); else place(markRow, markAt + picked.length);
      } else place(markRow, markAt);
    } else {
      // A symbol: the caret after it; a structure without a mark: in its first empty slot.
      index();
      const last = caret.row[caret.i - 1];
      const empty = last ? slotsOf(last).find((r) => !r.length) : null;
      if (empty) place(empty, 0);
    }
    changed();
  }

  /** Letters typed before the caret that name a function (sin, log, lim …) become that function. */
  function autoFunction() {
    const { row, i } = caret;
    let a = i;
    while (a > 0 && row[a - 1].k === 'sym' && /^[A-Za-z]$/.test(row[a - 1].tex)) a -= 1;
    const word = row.slice(a, i).map((it) => it.tex).join('');
    if (word.length < 2 || !FUNCTIONS.has(word)) return;
    row.splice(a, i - a, { k: 'fn', name: word, sub: null, sup: null });
    caret.i = a + 1;
  }

  function typeChar(ch) {
    // In a text: as it is.
    const p = parentOf(caret.row);
    if (p?.item.k === 'text') { remember(); takeSelection(); put([sym(ch)]); changed(); return; }
    if (command) {
      if (/[A-Za-z]/.test(ch)) { command.text += ch; draw(); return; }
      finishCommand();
      if (ch === ' ') return;
    }
    if (!/[A-Za-z]/.test(ch)) autoFunction();
    if (ch === ' ') { draw(); return; }
    if (ch === '\\') { remember(); takeSelection(); command = { text: '\\' }; draw(); return; }
    if (ch === '^' || ch === '_') { remember(); script(ch === '^' ? 'sup' : 'sub'); changed(); return; }
    if (ch === '/') {
      remember();
      const picked = anchor !== null ? takeSelection() : takeOperand();
      const frac = { k: 'frac', v: 'stack', a: picked, b: [] };
      put([frac]);
      index();
      place(picked.length ? frac.b : frac.a, 0);
      changed();
      return;
    }
    remember();
    takeSelection();
    const tex = { '{': '\\{', '}': '\\}', '#': '\\#', '%': '\\%', '&': '\\&', '$': '\\$', '~': '\\sim', '*': '\\ast' }[ch] ?? ch;
    put([sym(tex)]);
    changed();
  }
  /** The operand before the caret, taken out of its row. */
  function takeOperand() {
    const { row, i } = caret;
    let a = i;
    if (a > 0 && row[a - 1].k === 'scr') a -= 1;
    if (a > 0 && row[a - 1].k !== 'sym') a -= 1;
    else while (a > 0 && row[a - 1].k === 'sym' && /^([A-Za-z0-9.]|\\[A-Za-z]+)$/.test(row[a - 1].tex) && !OPERATOR_TEX.test(row[a - 1].tex)) a -= 1;
    const out = row.splice(a, i - a);
    caret.i = a;
    return out;
  }

  function script(part) {
    const { row, i } = caret;
    const prev = row[i - 1];
    let target = null;
    if (prev && (prev.k === 'op' || prev.k === 'fn' || prev.k === 'scr' || prev.k === 'pre')) target = prev;
    if (target && !target[part]) { target[part] = []; index(); place(target[part], 0); return; }
    if (target && target[part]) { index(); place(target[part], target[part].length); return; }
    const item = { k: 'scr', sub: part === 'sub' ? [] : null, sup: part === 'sup' ? [] : null };
    put([item]);
    index();
    place(item[part], 0);
  }

  function finishCommand() {
    const name = command.text.slice(1);
    command = null;
    if (!name) { put([sym('\\backslash')]); changed(); return; }
    const tree = parseTex(`\\${name}${['frac', 'sfrac', 'binom', 'overset', 'underset'].includes(name) ? '{\\mark }{}' : ACCENTS[name] || FONTS.has(name) || TEXTS.has(name) || ARROWS[name] ? '{\\mark }' : name === 'sqrt' ? '{\\mark }' : ''}`);
    if (tree.length === 1 && tree[0].k === 'sym' && GLYPHS[name] === undefined && !LARGE[name]) {
      // Not known: kept as typed (a TeX command the core may know).
      put(tree);
      changed();
      return;
    }
    put(tree.map((it) => it));
    index();
    for (const r of allRows()) { const k = r.findIndex((it) => it.k === 'mark'); if (k >= 0) { r.splice(k, 1); index(); place(r, k); break; } }
    changed();
  }

  /** Takes a structure apart: its slots' items in its place; the caret where `from` (one of them) was. */
  function dissolve(item, holder, from) {
    const slots = slotsOf(item);
    const at = holder.indexOf(item);
    let offset = 0;
    for (const s of slots) { if (s === from) break; offset += s.length; }
    holder.splice(at, 1, ...slots.flat());
    index();
    place(holder, at + offset);
  }

  function backspace() {
    remember();
    if (anchor !== null && anchor !== caret.i) { takeSelection(); changed(); return; }
    anchor = null;
    const { row, i } = caret;
    if (i > 0) {
      const prev = row[i - 1];
      const slots = slotsOf(prev);
      if (!slots.length || slots.every((s) => !s.length)) { row.splice(i - 1, 1); caret.i = i - 1; } else {
        // Into the structure's last slot, taking its last plain item at once (x² ⌫ → x□).
        const s = slots[slots.length - 1];
        const last = s[s.length - 1];
        if (last !== undefined && !slotsOf(last).length) s.pop();
        place(s, s.length);
      }
      changed();
      return;
    }
    const p = parentOf(row);
    if (!p) { undo.pop(); return; }
    dissolve(p.item, p.row, row);
    changed();
  }
  function del() {
    remember();
    if (anchor !== null && anchor !== caret.i) { takeSelection(); changed(); return; }
    anchor = null;
    const { row, i } = caret;
    if (i < row.length) {
      const next = row[i];
      const slots = slotsOf(next);
      if (!slots.length || slots.every((s) => !s.length)) row.splice(i, 1); else place(slots[0], 0);
      changed();
      return;
    }
    const p = parentOf(row);
    if (!p) { undo.pop(); return; }
    dissolve(p.item, p.row, row);
    changed();
  }

  // ── input

  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    const shift = event.shiftKey;
    const move = (fn) => {
      event.preventDefault();
      if (command) finishCommand();
      if (shift && (fn === left || fn === right)) {
        // A selection stays in the caret's row.
        const row = caret.row;
        if (anchor === null) anchor = caret.i;
        const i = Math.max(0, Math.min(row.length, caret.i + (fn === left ? -1 : 1)));
        caret = { row, i };
      } else { anchor = null; fn(); }
      draw();
    };
    const key = event.key;
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const k = key.toLowerCase();
      if (k === 'z') { event.preventDefault(); if (undo.length) { redo.push(rowTex(root)); set(undo.pop(), true); } return; }
      if (k === 'y') { event.preventDefault(); if (redo.length) { undo.push(rowTex(root)); set(redo.pop(), true); } return; }
      if (k === 'a') { event.preventDefault(); caret = { row: root, i: root.length }; anchor = 0; draw(); return; }
      return;
    }
    if (key === 'ArrowLeft') return move(left);
    if (key === 'ArrowRight') return move(right);
    if (key === 'ArrowUp') return move(() => vertical(-1));
    if (key === 'ArrowDown') return move(() => vertical(1));
    if (key === 'Home') return move(() => place(caret.row, 0));
    if (key === 'End') return move(() => place(caret.row, caret.row.length));
    if (key === 'Tab') return move(() => tab(shift ? -1 : 1));
    if (key === 'Backspace') {
      event.preventDefault();
      if (command) { command.text = command.text.slice(0, -1); if (!command.text) command = null; draw(); return; }
      backspace();
      return;
    }
    if (key === 'Delete') { event.preventDefault(); del(); return; }
    if (key === 'Enter' && command) { event.preventDefault(); finishCommand(); return; }
    if (key === 'Escape' && command) { event.preventDefault(); command = null; draw(); }
  });
  const take = (text) => { for (const ch of text) typeChar(ch); input.value = ''; };
  input.addEventListener('input', (event) => { if (!event.isComposing) take(input.value); });
  input.addEventListener('compositionend', () => take(input.value));
  input.addEventListener('copy', (event) => {
    const [a, b] = anchor === null ? [0, 0] : [Math.min(anchor, caret.i), Math.max(anchor, caret.i)];
    if (a === b) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', rowTex(caret.row.slice(a, b)));
  });
  input.addEventListener('cut', (event) => {
    const [a, b] = anchor === null ? [0, 0] : [Math.min(anchor, caret.i), Math.max(anchor, caret.i)];
    if (a === b) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', rowTex(caret.row.slice(a, b)));
    remember();
    takeSelection();
    changed();
  });
  input.addEventListener('paste', (event) => {
    const text = event.clipboardData?.getData('text/plain');
    if (!text) return;
    event.preventDefault();
    remember();
    takeSelection();
    put(parseTex(text));
    changed();
  });
  host.addEventListener('mousedown', (event) => {
    event.preventDefault();
    if (command) finishCommand();
    const itemEl = event.target.closest('.me-item');
    const rowEl = event.target.closest('.me-row');
    let row;
    let i;
    if (itemEl && rowEl?.contains(itemEl)) {
      const holder = itemEl.parentElement.closest('.me-row');
      row = rowsById[Number(holder?.dataset.row)];
      const r = itemEl.getBoundingClientRect();
      i = Number(itemEl.dataset.i) + (event.clientX > (r.left + r.right) / 2 ? 1 : 0);
      // A press inside a structure, not on one of its slots: beside it.
    } else if (rowEl) {
      row = rowsById[Number(rowEl.dataset.row)];
      const items = [...rowEl.children].filter((c) => c.classList.contains('me-item'));
      i = items.filter((c) => c.getBoundingClientRect().right <= event.clientX).length;
    } else { row = root; i = event.clientX < view.getBoundingClientRect().left + 4 ? 0 : root.length; }
    if (!row) { row = root; i = root.length; }
    if (event.shiftKey && row === caret.row) { if (anchor === null) anchor = caret.i; } else anchor = null;
    caret = { row, i: Math.max(0, Math.min(i, row.length)) };
    draw();
    input.focus({ preventScroll: true });
  });
  input.addEventListener('focus', () => host.classList.add('focused'));
  input.addEventListener('blur', () => host.classList.remove('focused'));

  /** Shows `tex` (the caret at the end). */
  function set(tex, notify = false) {
    root = parseTex(tex);
    caret = { row: root, i: root.length };
    anchor = null;
    command = null;
    if (notify) changed(); else draw();
  }

  set('');
  return {
    element: host,
    set: (tex) => { if (String(tex ?? '') !== rowTex(root)) { undo.length = 0; set(tex); } },
    tex: () => rowTex(root),
    focus: () => input.focus({ preventScroll: true }),
    insert,
    /** For checks: the keys as typed. */
    type: (text) => take(text),
    key: (key, shiftKey = false) => input.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })),
    caretPath: () => ({ depth: (() => { let d = 0; let r = caret.row; while (parentOf(r)) { d += 1; r = parentOf(r).row; } return d; })(), slot: slotIndex(caret.row), i: caret.i }),
  };
}
