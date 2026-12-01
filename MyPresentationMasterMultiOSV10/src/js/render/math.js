// LaTeX (the subset PowerPoint's / Word's equation editor understands, plus the usual AMS
// environments) → AST → MathML Core (rendered by WebView2 / WebKit) and OMML (Office Math, for
// PPTX). DOM-free, so the parser is unit-tested in Node.
//
//   latexToMathML(latex, { display = true }) → '<math …>…</math>'
//   latexToOmml(latex)                       → '<m:oMathPara xmlns:m="…"><m:oMath>…</m:oMath></m:oMathPara>'
//   parseLatex(latex)                        → AST (row node)

const XMLNS_M = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ── symbol tables ──
const GREEK = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ',
  iota: 'ι', kappa: 'κ', varkappa: 'ϰ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', omicron: 'ο', pi: 'π', varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ',
  sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', digamma: 'ϝ',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};
// identifiers (letter-like)
const LETTERLIKE = {
  infty: '∞', partial: '∂', nabla: '∇', hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ', beth: 'ℶ', wp: '℘', emptyset: '∅', varnothing: '∅',
  imath: 'ı', jmath: 'ȷ', mho: '℧', complement: '∁', angle: '∠', measuredangle: '∡', triangle: '△', square: '□', Box: '□', blacksquare: '■',
  top: '⊤', bot: '⊥', prime: '′', degree: '°', clubsuit: '♣', diamondsuit: '♢', heartsuit: '♡', spadesuit: '♠', flat: '♭', natural: '♮', sharp: '♯',
  forall: '∀', exists: '∃', nexists: '∄', neg: '¬', lnot: '¬', surd: '√', therefore: '∴', because: '∵', dagger: '†', ddagger: '‡', star: '⋆',
  ldots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱', dots: '…', dotsb: '⋯', dotsc: '…', Diamond: '◇', checkmark: '✓', circledR: '®', yen: '¥', euro: '€',
};
// binary operators
const BINOPS = {
  pm: '±', mp: '∓', times: '×', div: '÷', cdot: '⋅', ast: '∗', circ: '∘', bullet: '∙', oplus: '⊕', ominus: '⊖', otimes: '⊗', oslash: '⊘', odot: '⊙',
  cap: '∩', cup: '∪', sqcap: '⊓', sqcup: '⊔', vee: '∨', lor: '∨', wedge: '∧', land: '∧', setminus: '∖', wr: '≀', amalg: '⨿', uplus: '⊎',
  bigcirc: '◯', triangleleft: '◁', triangleright: '▷', diamond: '⋄', ltimes: '⋉', rtimes: '⋊', dotplus: '∔', boxplus: '⊞', boxminus: '⊟', boxtimes: '⊠',
};
// relations
const RELS = {
  leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', equiv: '≡', approx: '≈', cong: '≅', sim: '∼', simeq: '≃', propto: '∝',
  ll: '≪', gg: '≫', subset: '⊂', supset: '⊃', subseteq: '⊆', supseteq: '⊇', subsetneq: '⊊', supsetneq: '⊋', sqsubset: '⊏', sqsupset: '⊐', sqsubseteq: '⊑', sqsupseteq: '⊒',
  in: '∈', notin: '∉', ni: '∋', owns: '∋', perp: '⊥', parallel: '∥', nparallel: '∦', mid: '∣', nmid: '∤', models: '⊨', vdash: '⊢', dashv: '⊣',
  prec: '≺', succ: '≻', preceq: '⪯', succeq: '⪰', asymp: '≍', doteq: '≐', bowtie: '⋈', approxeq: '≊', lesssim: '≲', gtrsim: '≳', leqslant: '⩽', geqslant: '⩾',
  coloneqq: '≔', triangleq: '≜', nless: '≮', ngtr: '≯', nleq: '≰', ngeq: '≱', nsim: '≁', ncong: '≇', nsubseteq: '⊈', nsupseteq: '⊉', lessgtr: '≶', gtrless: '≷',
  leftarrow: '←', gets: '←', rightarrow: '→', to: '→', leftrightarrow: '↔', Leftarrow: '⇐', Rightarrow: '⇒', Leftrightarrow: '⇔', iff: '⟺', implies: '⟹', impliedby: '⟸',
  longleftarrow: '⟵', longrightarrow: '⟶', longleftrightarrow: '⟷', Longleftarrow: '⟸', Longrightarrow: '⟹', Longleftrightarrow: '⟺', mapsto: '↦', longmapsto: '⟼',
  uparrow: '↑', downarrow: '↓', updownarrow: '↕', Uparrow: '⇑', Downarrow: '⇓', Updownarrow: '⇕', nearrow: '↗', searrow: '↘', swarrow: '↙', nwarrow: '↖',
  hookleftarrow: '↩', hookrightarrow: '↪', leftharpoonup: '↼', leftharpoondown: '↽', rightharpoonup: '⇀', rightharpoondown: '⇁', rightleftharpoons: '⇌', leftrightharpoons: '⇋',
  rightrightarrows: '⇉', leftleftarrows: '⇇', twoheadrightarrow: '↠', circlearrowleft: '↺', circlearrowright: '↻', curvearrowleft: '↶', curvearrowright: '↷', leadsto: '⇝',
  nrightarrow: '↛', nleftarrow: '↚', nRightarrow: '⇏', nLeftarrow: '⇍', nleftrightarrow: '↮', nLeftrightarrow: '⇎',
};
const DELIMS = {
  '(': '(', ')': ')', '[': '[', ']': ']', '|': '|', '.': '', '/': '/', '<': '⟨', '>': '⟩',
  lbrace: '{', rbrace: '}', '{': '{', '}': '}', langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', vert: '|', Vert: '‖', '\\|': '‖',
  lvert: '|', rvert: '|', lVert: '‖', rVert: '‖', backslash: '\\', uparrow: '↑', downarrow: '↓', updownarrow: '↕', Uparrow: '⇑', Downarrow: '⇓', lbrack: '[', rbrack: ']',
  lgroup: '⟮', rgroup: '⟯', ulcorner: '⌜', urcorner: '⌝', llcorner: '⌞', lrcorner: '⌟', llbracket: '⟦', rrbracket: '⟧',
};
// large operators: [char, limits by default in display style]
const LARGE = {
  sum: ['∑', true], prod: ['∏', true], coprod: ['∐', true], bigcup: ['⋃', true], bigcap: ['⋂', true], bigvee: ['⋁', true], bigwedge: ['⋀', true],
  bigoplus: ['⨁', true], bigotimes: ['⨂', true], bigodot: ['⨀', true], biguplus: ['⨄', true], bigsqcup: ['⨆', true],
  int: ['∫', false], iint: ['∬', false], iiint: ['∭', false], iiiint: ['⨌', false], oint: ['∮', false], oiint: ['∯', false], oiiint: ['∰', false],
  intop: ['∫', true], smallint: ['∫', false],
};
const FUNCS = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'arccot', 'arcsec', 'arccsc', 'sinh', 'cosh', 'tanh', 'coth', 'sech', 'csch',
  'log', 'ln', 'lg', 'exp', 'arg', 'deg', 'dim', 'hom', 'ker', 'mod', 'sgn', 'tr', 'rank', 'erf'];
const LIMFUNCS = ['lim', 'liminf', 'limsup', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'lcm', 'Pr', 'argmax', 'argmin', 'injlim', 'projlim'];
const FUNC_TEXT = { liminf: 'lim inf', limsup: 'lim sup', argmax: 'arg max', argmin: 'arg min', injlim: 'inj lim', projlim: 'proj lim' };
// accents: [mathml char, stretchy, omml combining char | 'bar' | 'group', under?]
const ACCENTS = {
  hat: ['^', false, '̂'], widehat: ['^', true, '̂'], check: ['ˇ', false, '̌'], widecheck: ['ˇ', true, '̌'], tilde: ['~', false, '̃'], widetilde: ['~', true, '̃'],
  acute: ['´', false, '́'], grave: ['`', false, '̀'], dot: ['˙', false, '̇'], ddot: ['¨', false, '̈'], dddot: ['⃛', false, '⃛'], breve: ['˘', false, '̆'],
  bar: ['¯', false, '̅'], vec: ['→', false, '⃗'], mathring: ['˚', false, '̊'],
  overline: ['‾', true, 'bar'], underline: ['_', true, 'bar', true],
  overrightarrow: ['→', true, 'group'], overleftarrow: ['←', true, 'group'], overleftrightarrow: ['↔', true, 'group'],
  underrightarrow: ['→', true, 'group', true], underleftarrow: ['←', true, 'group', true],
  overbrace: ['⏞', true, 'group'], underbrace: ['⏟', true, 'group', true], overparen: ['⏜', true, 'group'], underparen: ['⏝', true, 'group', true],
};
const SPACES = { ',': 0.1667, ':': 0.2222, '>': 0.2222, ';': 0.2778, '!': -0.1667, ' ': 0.25, quad: 1, qquad: 2, enspace: 0.5, thinspace: 0.1667, medspace: 0.2222, thickspace: 0.2778, negthinspace: -0.1667 };
const NEGATE = { '=': '≠', '<': '≮', '>': '≯', '≤': '≰', '≥': '≱', '∈': '∉', '∋': '∌', '⊂': '⊄', '⊃': '⊅', '⊆': '⊈', '⊇': '⊉', '∼': '≁', '≅': '≇', '≡': '≢', '≈': '≉', '∣': '∤', '∥': '∦', '→': '↛', '←': '↚', '⇒': '⇏', '⇐': '⇍', '⇔': '⇎', '↔': '↮', '∃': '∄', '≃': '≄', '⊢': '⊬', '⊨': '⊭' };
const RELCHARS = new Set('=<>≤≥≠≡≈≅∼≃∝≪≫⊂⊃⊆⊇∈∉∋⊥∥∣⊨⊢≺≻→←↔⇒⇐⇔⟹⟸⟺↦'.split(''));
const SIMPLE_OPS = { '+': '+', '-': '−', '*': '∗', '=': '=', '<': '<', '>': '>', ',': ',', ';': ';', ':': ':', '!': '!', '/': '/', '(': '(', ')': ')', '[': '[', ']': ']', '|': '|', '?': '?', '.': '.', "'": '′' };

// Unicode mathematical alphanumerics for \mathbb, \mathcal …
const ALNUM_BASE = { bold: [0x1D400, 0x1D41A, 0x1D7CE], italic: [0x1D434, 0x1D44E, null], 'bold-italic': [0x1D468, 0x1D482, 0x1D7CE], script: [0x1D49C, 0x1D4B6, null],
  'bold-script': [0x1D4D0, 0x1D4EA, 0x1D7CE], fraktur: [0x1D504, 0x1D51E, null], 'double-struck': [0x1D538, 0x1D552, 0x1D7D8], 'bold-fraktur': [0x1D56C, 0x1D586, 0x1D7CE],
  'sans-serif': [0x1D5A0, 0x1D5BA, 0x1D7E2], 'sans-serif-bold': [0x1D5D4, 0x1D5EE, 0x1D7EC], monospace: [0x1D670, 0x1D68A, 0x1D7F6] };
const ALNUM_HOLES = {
  italic: { h: 'ℎ' }, script: { B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ', M: 'ℳ', R: 'ℛ', e: 'ℯ', g: 'ℊ', o: 'ℴ' },
  fraktur: { C: 'ℭ', H: 'ℌ', I: 'ℑ', R: 'ℜ', Z: 'ℨ' }, 'double-struck': { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' },
};
export function mathAlnum(ch, variant) {
  const base = ALNUM_BASE[variant];
  if (!base) return ch;
  if (ALNUM_HOLES[variant]?.[ch]) return ALNUM_HOLES[variant][ch];
  const c = ch.charCodeAt(0);
  if (c >= 65 && c <= 90) return String.fromCodePoint(base[0] + c - 65);
  if (c >= 97 && c <= 122) return String.fromCodePoint(base[1] + c - 97);
  if (c >= 48 && c <= 57 && base[2]) return String.fromCodePoint(base[2] + c - 48);
  return ch;
}
const STYLE_CMDS = { mathbb: 'double-struck', mathbf: 'bold', boldsymbol: 'bold-italic', bm: 'bold-italic', mathcal: 'script', mathscr: 'script', mathfrak: 'fraktur', mathsf: 'sans-serif', mathtt: 'monospace', mathit: 'italic', mathrm: 'normal', mathup: 'normal', textbf: 'bold', textit: 'italic', textrm: 'normal', textsf: 'sans-serif', texttt: 'monospace' };
const TEXT_CMDS = new Set(['text', 'textrm', 'textbf', 'textit', 'textsf', 'texttt', 'mbox', 'textnormal', 'hbox']);
const ENV_FENCES = { matrix: ['', ''], pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], smallmatrix: ['', ''], cases: ['{', ''], rcases: ['', '}'], dcases: ['{', ''] };

// ── parser ──
class Parser {
  constructor(src) { this.s = String(src ?? ''); this.i = 0; }
  peek() { return this.s[this.i]; }
  ws() { while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++; }
  eof() { return this.i >= this.s.length; }
  // a command name at i (after '\')
  cmdAt(i = this.i) {
    if (this.s[i] !== '\\') return null;
    let j = i + 1;
    if (/[a-zA-Z]/.test(this.s[j] || '')) { while (j < this.s.length && /[a-zA-Z]/.test(this.s[j])) j++; return { name: this.s.slice(i + 1, j), end: j }; }
    return { name: this.s[j] ?? '', end: j + 1 };
  }
  /** Raw text inside {…} (balanced). */
  rawGroup() {
    this.ws();
    if (this.peek() !== '{') { const c = this.s[this.i] ?? ''; this.i++; return c; }
    let depth = 0; const start = this.i + 1;
    for (; this.i < this.s.length; this.i++) {
      const c = this.s[this.i];
      if (c === '\\') { this.i++; continue; }
      if (c === '{') depth++;
      else if (c === '}' && --depth === 0) { const out = this.s.slice(start, this.i); this.i++; return out; }
    }
    return this.s.slice(start);
  }
  optional() {
    this.ws();
    if (this.peek() !== '[') return null;
    let depth = 0; const start = this.i + 1;
    for (; this.i < this.s.length; this.i++) {
      const c = this.s[this.i];
      if (c === '{') depth++; else if (c === '}') depth--;
      else if (c === ']' && depth === 0) { const out = this.s.slice(start, this.i); this.i++; return parseLatex(out); }
    }
    return null;
  }
  /** One argument: {group} or a single token. */
  arg() {
    this.ws();
    if (this.peek() === '{') { this.i++; const r = this.row(['}']); if (this.peek() === '}') this.i++; return r; }
    const a = this.atom();
    return a || { t: 'row', items: [] };
  }
  /** Items until a stop: '}' / '&' / '\\' / \right / \end / \middle / EOF. */
  row(stops = []) {
    const items = [];
    for (;;) {
      this.ws();
      if (this.eof()) break;
      const c = this.peek();
      if (stops.includes(c)) break;
      const cmd = c === '\\' ? this.cmdAt() : null;
      if (cmd && stops.includes(`\\${cmd.name}`)) break;
      if (cmd && (cmd.name === 'right' || cmd.name === 'end' || cmd.name === 'middle') && !stops.includes('*')) {
        if (stops.length) break;
        // stray \right / \end at the top: skip it
        this.i = cmd.end; if (cmd.name !== 'middle') this.rawGroup(); else this.delim(); continue;
      }
      if (cmd && (cmd.name === 'displaystyle' || cmd.name === 'textstyle' || cmd.name === 'scriptstyle')) {
        this.i = cmd.end;
        const rest = this.row(stops);
        items.push({ t: 'style', display: cmd.name === 'displaystyle', script: cmd.name === 'scriptstyle', body: rest });
        break;
      }
      if (cmd && cmd.name === 'color') {
        this.i = cmd.end;
        const col = this.rawGroup().trim();
        const rest = this.row(stops);
        items.push({ t: 'color', color: col, body: rest });
        break;
      }
      if (c === '&' || (cmd && cmd.name === '\\')) { if (stops.length) break; this.i = cmd ? cmd.end : this.i + 1; continue; }
      if (c === '^' || c === '_') {
        // a script without a base
        const node = this.scripts({ t: 'row', items: [] });
        items.push(node);
        continue;
      }
      const a = this.atom();
      if (!a) continue;
      items.push(this.scripts(a));
    }
    return { t: 'row', items };
  }
  /** Attach ^ _ ' and \limits to a base. */
  scripts(base) {
    let sub = null, sup = null;
    for (;;) {
      this.ws();
      const c = this.peek();
      const cmd = c === '\\' ? this.cmdAt() : null;
      if (cmd && (cmd.name === 'limits' || cmd.name === 'nolimits')) { this.i = cmd.end; base = { ...base, limits: cmd.name === 'limits', forced: cmd.name === 'limits' }; continue; }
      if (c === '^' && !sup) { this.i++; sup = this.arg(); continue; }
      if (c === '_' && !sub) { this.i++; sub = this.arg(); continue; }
      if (c === "'") {
        let n = 0;
        while (this.peek() === "'") { this.i++; n++; }
        const p = { t: 'mo', v: ['′', '″', '‴', '⁗'][Math.min(n, 4) - 1] };
        sup = sup ? { t: 'row', items: [p, ...(sup.items || [sup])] } : p;
        continue;
      }
      break;
    }
    if (!sub && !sup) return base;
    return { t: 'scripts', base, sub, sup };
  }
  delim() {
    this.ws();
    const c = this.peek();
    if (c === '\\') {
      const cmd = this.cmdAt();
      this.i = cmd.end;
      if (cmd.name === '{' || cmd.name === '}') return cmd.name;
      if (cmd.name === '|') return '‖';
      return DELIMS[cmd.name] ?? '';
    }
    this.i++;
    return DELIMS[c] ?? c ?? '';
  }
  atom() {
    this.ws();
    const c = this.peek();
    if (c === undefined) return null;
    if (c === '{') { this.i++; const r = this.row(['}']); if (this.peek() === '}') this.i++; return { t: 'group', body: r }; }
    if (c === '}') { this.i++; return null; }
    if (/[0-9]/.test(c)) {
      let j = this.i;
      while (j < this.s.length && (/[0-9]/.test(this.s[j]) || (this.s[j] === '.' && /[0-9]/.test(this.s[j + 1] || '')))) j++;
      const v = this.s.slice(this.i, j); this.i = j;
      return { t: 'mn', v };
    }
    if (/[a-zA-Z]/.test(c)) { this.i++; return { t: 'mi', v: c }; }
    if (c === '~') { this.i++; return { t: 'space', w: 0.25 }; }
    if (c === '\\') return this.command();
    this.i++;
    // plain ( ) [ ] | do not stretch in LaTeX (only \left … \right ones do)
    if (SIMPLE_OPS[c] !== undefined) return { t: 'mo', v: SIMPLE_OPS[c], rel: RELCHARS.has(SIMPLE_OPS[c]), fixed: '()[]|'.includes(c) };
    // any other character (Unicode symbols typed directly, CJK …)
    const cp = this.s.codePointAt(this.i - 1);
    if (cp > 0xffff) this.i++;
    const ch = String.fromCodePoint(cp);
    if (/\p{L}/u.test(ch)) return { t: 'mi', v: ch };
    if (/\p{N}/u.test(ch)) return { t: 'mn', v: ch };
    return { t: 'mo', v: ch, rel: RELCHARS.has(ch) };
  }
  command() {
    const cmd = this.cmdAt();
    this.i = cmd.end;
    const n = cmd.name;
    if (n in SPACES) return { t: 'space', w: SPACES[n] };
    if (n === 'hspace' || n === 'kern' || n === 'mkern') { const g = this.rawGroup(); const m = /(-?[\d.]+)\s*(em|ex|pt|mu|px)?/.exec(g); const v = m ? Number(m[1]) : 0; const u = m?.[2] || 'em'; return { t: 'space', w: u === 'pt' ? v / 10 : u === 'mu' ? v / 18 : u === 'ex' ? v * 0.43 : u === 'px' ? v / 16 : v }; }
    if (n === '{' || n === '}' || n === '|' || n === '#' || n === '%' || n === '$' || n === '&' || n === '_') return { t: 'mo', v: n === '|' ? '‖' : n, fixed: '{}|'.includes(n) };
    if (DELIMS[n] && /^(langle|rangle|lfloor|rfloor|lceil|rceil|lvert|rvert|lVert|rVert|vert|Vert|lbrace|rbrace|lbrack|rbrack)$/.test(n)) return { t: 'mo', v: DELIMS[n], fixed: true };
    if (n === '\\') return null;
    if (GREEK[n]) return { t: 'mi', v: GREEK[n], greek: true, upright: /^[A-Z]/.test(n) };
    if (LETTERLIKE[n]) return { t: n === 'ldots' || n === 'cdots' || n === 'vdots' || n === 'ddots' || n === 'dots' || n === 'dotsb' || n === 'dotsc' || n === 'therefore' || n === 'because' || n === 'neg' || n === 'lnot' || n === 'forall' || n === 'exists' || n === 'nexists' ? 'mo' : 'mi', v: LETTERLIKE[n], upright: true };
    if (BINOPS[n]) return { t: 'mo', v: BINOPS[n] };
    if (RELS[n]) return { t: 'mo', v: RELS[n], rel: true };
    if (LARGE[n]) return { t: 'op', v: LARGE[n][0], limits: LARGE[n][1] ? 'auto' : false, integral: !LARGE[n][1] };
    if (FUNCS.includes(n)) return { t: 'fn', name: n };
    if (LIMFUNCS.includes(n)) return { t: 'fn', name: FUNC_TEXT[n] || n, limits: true };
    if (n === 'operatorname' || n === 'operatorname*' || n === 'mathop') {
      let star = false;
      if (this.peek() === '*') { this.i++; star = true; }
      return { t: 'fn', name: this.rawGroup().replace(/\\,|\\ /g, ' ').trim(), limits: star || n === 'mathop' };
    }
    if (n === 'frac' || n === 'dfrac' || n === 'tfrac' || n === 'cfrac') { const num = this.arg(); const den = this.arg(); return { t: 'frac', num, den, style: n }; }
    if (n === 'binom' || n === 'dbinom' || n === 'tbinom') { const num = this.arg(); const den = this.arg(); return { t: 'frac', num, den, style: n, binom: true }; }
    if (n === 'sqrt') { const index = this.optional(); const body = this.arg(); return { t: 'sqrt', body, index }; }
    if (n === 'left') {
      const open = this.delim();
      const parts = [];
      const seps = [];
      let body = this.row(['\\right', '\\middle']);
      for (;;) {
        const c2 = this.cmdAt();
        if (c2 && c2.name === 'middle') { this.i = c2.end; parts.push(body); seps.push(this.delim()); body = this.row(['\\right', '\\middle']); continue; }
        break;
      }
      parts.push(body);
      let close = '';
      const c3 = this.cmdAt();
      if (c3 && c3.name === 'right') { this.i = c3.end; close = this.delim(); }
      return { t: 'fenced', open, close, parts, seps };
    }
    if (/^(big|Big|bigg|Bigg)(l|r|m)?$/.test(n)) {
      const size = { big: 1.2, Big: 1.8, bigg: 2.4, Bigg: 3 }[n.replace(/[lrm]$/, '')];
      return { t: 'mo', v: this.delim(), size, fence: true };
    }
    if (ACCENTS[n]) { const body = this.arg(); return { t: 'accent', name: n, body }; }
    if (n === 'stackrel' || n === 'overset') { const over = this.arg(); const base = this.arg(); return { t: 'overunder', base, over, under: null }; }
    if (n === 'underset') { const under = this.arg(); const base = this.arg(); return { t: 'overunder', base, under, over: null }; }
    if (n === 'xrightarrow' || n === 'xleftarrow') { const under = this.optional(); const over = this.arg(); return { t: 'overunder', base: { t: 'mo', v: n === 'xrightarrow' ? '→' : '←', stretchy: true, rel: true }, over, under }; }
    if (TEXT_CMDS.has(n)) return { t: 'text', v: this.rawGroup(), variant: STYLE_CMDS[n] || 'normal' };
    if (STYLE_CMDS[n]) { const body = this.arg(); return { t: 'variant', variant: STYLE_CMDS[n], body }; }
    if (n === 'textcolor' || n === 'colorbox') { const col = this.rawGroup().trim(); const body = this.arg(); return { t: 'color', color: col, body, box: n === 'colorbox' }; }
    if (n === 'boxed' || n === 'fbox') { const body = this.arg(); return { t: 'boxed', body }; }
    if (n === 'phantom') { const body = this.arg(); return { t: 'phantom', body }; }
    if (n === 'not') {
      const next = this.atom();
      if (next && next.t === 'mo') return { ...next, v: NEGATE[next.v] || `${next.v}̸`, rel: true };
      if (next && next.t === 'mi') return { ...next, v: `${next.v}̸` };
      return next;
    }
    if (n === 'pmod') { const body = this.arg(); return { t: 'fenced', open: '(', close: ')', parts: [{ t: 'row', items: [{ t: 'fn', name: 'mod' }, { t: 'space', w: 0.333 }, body] }], seps: [], small: true }; }
    if (n === 'bmod') return { t: 'fn', name: 'mod', binop: true };
    if (n === 'begin') {
      const env = this.rawGroup().trim();
      let spec = null;
      if (env === 'array' || env === 'subarray' || env === 'alignedat') spec = this.rawGroup().replace(/[|\s]/g, '');
      const rows = [];
      let row = [];
      for (;;) {
        row.push(this.row(['&', '\\\\', '\\end', '\\cr']));
        if (this.eof()) break;
        const c = this.peek();
        if (c === '&') { this.i++; continue; }
        const cm = this.cmdAt();
        if (cm && (cm.name === '\\' || cm.name === 'cr')) { this.i = cm.end; this.optional(); rows.push(row); row = []; this.ws(); const nx = this.cmdAt(); if (nx && nx.name === 'hline') this.i = nx.end; continue; }
        if (cm && cm.name === 'end') { this.i = cm.end; this.rawGroup(); break; }
        this.i++;
      }
      if (row.length && !(row.length === 1 && !row[0].items.length && rows.length)) rows.push(row);
      for (const r of rows) for (const cell of r) { cell.items = cell.items.filter((x) => !(x.t === 'mo' && x.v === '' )); }
      return { t: 'matrix', env: env.replace(/\*$/, ''), rows, spec };
    }
    if (n === 'hline' || n === 'nonumber' || n === 'notag' || n === 'label' || n === 'tag') { if (n === 'label' || n === 'tag') this.rawGroup(); return null; }
    if (n === 'mathstrut' || n === 'strut') return { t: 'space', w: 0 };
    // an unknown command: show its name
    return { t: 'mi', v: n, unknown: true, upright: true };
  }
}

export function parseLatex(latex) {
  const p = new Parser(latex);
  const out = p.row([]);
  return out;
}

// ── MathML ──
const MO_ATTR = (n) => (n.size ? ` minsize="${n.size}em" maxsize="${n.size}em" stretchy="true" symmetric="true"` : n.stretchy ? ' stretchy="true"' : n.fixed ? ' stretchy="false"' : '');

function mmlRow(items, ctx) {
  const parts = [];
  for (let i = 0; i < items.length; i++) parts.push(mml(items[i], ctx));
  return parts.join('');
}
function wrapRow(html) { return `<mrow>${html}</mrow>`; }

function isLimitsBase(n, ctx) {
  if (!n) return false;
  // 'auto' (sums, products …): above / below in display style only; \limits forces it
  if (n.t === 'op') return n.limits === true || (n.limits === 'auto' && !!ctx.display);
  if (n.t === 'fn') return n.limits === true ? !!ctx.display || n.forced : !!n.limits && !!ctx.display;
  if (n.t === 'accent' && ACCENTS[n.name]?.[2] === 'group') return true;
  return false;
}

function mml(n, ctx) {
  if (!n) return '';
  switch (n.t) {
    case 'row': return n.items.length === 1 ? mml(n.items[0], ctx) : wrapRow(mmlRow(n.items, ctx));
    case 'group': return wrapRow(mmlRow(n.body.items, ctx));
    case 'mi': {
      if (n.unknown) return `<mtext mathcolor="#c0392b">\\${esc(n.v)}</mtext>`;
      const v = ctx.variant ? mathAlnum(n.v, ctx.variant === 'normal' ? '' : ctx.variant) : n.v;
      const upright = n.upright || ctx.variant === 'normal' || (ctx.variant && v !== n.v);
      return `<mi${upright && [...v].length === 1 ? ' mathvariant="normal"' : ''}>${esc(v)}</mi>`;
    }
    case 'mn': return `<mn>${esc(ctx.variant && ctx.variant !== 'normal' ? [...n.v].map((c) => mathAlnum(c, ctx.variant)).join('') : n.v)}</mn>`;
    case 'mo': {
      if (n.v === '') return '';
      const fence = n.fence ? ' fence="true"' : '';
      return `<mo${MO_ATTR(n)}${fence}>${esc(n.v)}</mo>`;
    }
    case 'space': return `<mspace width="${n.w}em"/>`;
    case 'text': {
      const v = n.variant && n.variant !== 'normal' ? [...n.v].map((c) => mathAlnum(c, n.variant)).join('') : n.v;
      return `<mtext>${esc(v.replace(/ /g, ' '))}</mtext>`;
    }
    case 'variant': return mml(n.body, { ...ctx, variant: n.variant });
    case 'style': return `<mstyle displaystyle="${n.display}"${n.script ? ' scriptlevel="1"' : ''}>${mml(n.body, { ...ctx, display: n.display })}</mstyle>`;
    case 'color': return n.box
      ? `<mpadded lspace="0.2em" width="+0.4em" mathbackground="${esc(n.color)}">${mml(n.body, ctx)}</mpadded>`
      : `<mstyle mathcolor="${esc(n.color)}">${mml(n.body, ctx)}</mstyle>`;
    case 'boxed': return `<mrow style="border:1px solid currentColor;padding:0.15em 0.25em">${mml(n.body, ctx)}</mrow>`;
    case 'phantom': return `<mphantom>${mml(n.body, ctx)}</mphantom>`;
    case 'fn': {
      const name = `<mi${[...n.name].length === 1 ? ' mathvariant="normal"' : ''}>${esc(n.name)}</mi>`;
      return n.binop ? `<mo lspace="0.2222em" rspace="0.2222em">${esc(n.name)}</mo>` : `${name}<mo>⁡</mo>`;
    }
    case 'op': return `<mo largeop="true"${n.integral ? '' : ' movablelimits="true"'}>${esc(n.v)}</mo>`;
    case 'frac': {
      let inner = `<mfrac${n.binom ? ' linethickness="0"' : ''}>${wrapRow(mml(n.num, ctx))}${wrapRow(mml(n.den, ctx))}</mfrac>`;
      if (n.style === 'dfrac' || n.style === 'cfrac' || n.style === 'dbinom') inner = `<mstyle displaystyle="true">${inner}</mstyle>`;
      if (n.style === 'tfrac' || n.style === 'tbinom') inner = `<mstyle displaystyle="false">${inner}</mstyle>`;
      if (n.binom) inner = `<mrow><mo fence="true" stretchy="true">(</mo>${inner}<mo fence="true" stretchy="true">)</mo></mrow>`;
      return inner;
    }
    case 'sqrt': return n.index ? `<mroot>${wrapRow(mml(n.body, ctx))}${wrapRow(mml(n.index, ctx))}</mroot>` : `<msqrt>${mml(n.body, ctx)}</msqrt>`;
    case 'scripts': {
      const base = n.base;
      const b = base.t === 'fn' && !base.binop ? `<mi${[...base.name].length === 1 ? ' mathvariant="normal"' : ''}>${esc(base.name)}</mi>` : wrapRow(mml(base, ctx));
      const after = base.t === 'fn' && !base.binop ? '<mo>⁡</mo>' : '';
      const sub = n.sub ? wrapRow(mml(n.sub, ctx)) : '', sup = n.sup ? wrapRow(mml(n.sup, ctx)) : '';
      if (isLimitsBase(base, ctx)) {
        if (n.sub && n.sup) return `<munderover>${b}${sub}${sup}</munderover>${after}`;
        if (n.sub) return `<munder>${b}${sub}</munder>${after}`;
        return `<mover>${b}${sup}</mover>${after}`;
      }
      if (n.sub && n.sup) return `<msubsup>${b}${sub}${sup}</msubsup>${after}`;
      if (n.sub) return `<msub>${b}${sub}</msub>${after}`;
      return `<msup>${b}${sup}</msup>${after}`;
    }
    case 'overunder': {
      const b = wrapRow(mml(n.base, ctx));
      if (n.over && n.under) return `<munderover>${b}${wrapRow(mml(n.under, ctx))}${wrapRow(mml(n.over, ctx))}</munderover>`;
      if (n.over) return `<mover>${b}${wrapRow(mml(n.over, ctx))}</mover>`;
      return `<munder>${b}${wrapRow(mml(n.under, ctx))}</munder>`;
    }
    case 'accent': {
      const [ch, stretchy, , under] = ACCENTS[n.name];
      const mo = `<mo${stretchy ? ' stretchy="true"' : ' stretchy="false"'}>${esc(ch)}</mo>`;
      return under ? `<munder accentunder="true">${wrapRow(mml(n.body, ctx))}${mo}</munder>` : `<mover accent="true">${wrapRow(mml(n.body, ctx))}${mo}</mover>`;
    }
    case 'fenced': {
      const open = n.open ? `<mo fence="true" form="prefix"${n.small ? ' stretchy="false"' : ' stretchy="true" symmetric="true"'}>${esc(n.open)}</mo>` : '';
      const close = n.close ? `<mo fence="true" form="postfix"${n.small ? ' stretchy="false"' : ' stretchy="true" symmetric="true"'}>${esc(n.close)}</mo>` : '';
      const body = n.parts.map((p, i) => mmlRow(p.items, ctx) + (i < n.seps.length && n.seps[i] ? `<mo fence="true" stretchy="true" symmetric="true">${esc(n.seps[i])}</mo>` : '')).join('');
      return `<mrow>${open}${body}${close}</mrow>`;
    }
    case 'matrix': {
      const env = n.env;
      const align = colAlign(env, n.spec, Math.max(...n.rows.map((r) => r.length)));
      const small = env === 'smallmatrix' || env === 'subarray';
      const cellCtx = env === 'cases' || env === 'aligned' || env === 'align' || env === 'gathered' || env === 'split' || env === 'equation' ? { ...ctx, display: env !== 'cases' || ctx.display } : ctx;
      const rows = n.rows.map((r) => `<mtr>${r.map((cell, ci) => `<mtd style="text-align:${align[ci] || 'center'};padding:${small ? '0.1em 0.2em' : env === 'aligned' || env === 'align' || env === 'split' ? '0.2em 0' : '0.2em 0.4em'}">${mmlRow(cell.items, cellCtx)}</mtd>`).join('')}</mtr>`).join('');
      let table = `<mtable${env === 'cases' || env === 'aligned' || env === 'align' || env === 'split' || env === 'gathered' ? ' displaystyle="true"' : ''}>${rows}</mtable>`;
      if (small) table = `<mstyle scriptlevel="1">${table}</mstyle>`;
      const f = ENV_FENCES[env];
      if (f && (f[0] || f[1])) table = `<mrow>${f[0] ? `<mo fence="true" form="prefix" stretchy="true" symmetric="true">${esc(f[0])}</mo>` : ''}${table}${f[1] ? `<mo fence="true" form="postfix" stretchy="true" symmetric="true">${esc(f[1])}</mo>` : ''}</mrow>`;
      return table;
    }
    default: return '';
  }
}
function colAlign(env, spec, n) {
  if (spec) return [...spec].filter((c) => /[lcr]/.test(c)).map((c) => ({ l: 'left', c: 'center', r: 'right' }[c]));
  if (env === 'cases' || env === 'dcases' || env === 'rcases') return ['left', 'left'];
  if (env === 'aligned' || env === 'align' || env === 'split' || env === 'alignedat') return Array.from({ length: n }, (_, i) => (i % 2 ? 'left' : 'right'));
  return [];
}

/** MathML for a LaTeX string. Errors never throw: the source is shown as text instead. */
export function latexToMathML(latex, { display = true } = {}) {
  let body;
  try { body = mml(parseLatex(latex), { display }); } catch (e) { body = `<mtext>${esc(latex)}</mtext>`; }
  return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="${display ? 'block' : 'inline'}"${display ? ' displaystyle="true"' : ''}>${body || '<mrow></mrow>'}</math>`;
}

// ── OMML ──
const T = (s) => `<m:t xml:space="preserve">${esc(s)}</m:t>`;
function run(text, { plain = false, sty = null, scr = null, nor = false } = {}) {
  const pr = [scr ? `<m:scr m:val="${scr}"/>` : '', sty ? `<m:sty m:val="${sty}"/>` : plain ? '<m:sty m:val="p"/>' : '', nor ? '<m:nor/>' : ''].join('');
  return `<m:r>${pr ? `<m:rPr>${pr}</m:rPr>` : ''}${T(text)}</m:r>`;
}
const OMML_SCR = { 'double-struck': ['double-struck', 'p'], script: ['script', 'p'], fraktur: ['fraktur', 'p'], 'sans-serif': ['sans-serif', 'p'], monospace: ['monospace', 'p'], bold: [null, 'b'], 'bold-italic': [null, 'bi'], italic: [null, 'i'], normal: [null, 'p'] };

const isRelOrBin = (n) => n && n.t === 'mo' && (n.rel || ['+', '−', '±', '∓', '=', ',', ';'].includes(n.v));

function ommlItems(items, ctx) {
  let out = '';
  for (let i = 0; i < items.length; i++) {
    const n = items[i];
    const naryBase = n.t === 'op' ? n : n.t === 'scripts' && n.base.t === 'op' ? n.base : null;
    const fnBase = n.t === 'fn' && !n.binop ? n : n.t === 'scripts' && n.base.t === 'fn' && !n.base.binop ? n.base : null;
    if (naryBase || fnBase) {
      // the operand: following items up to a relation / + − at this level
      const operand = [];
      let j = i + 1;
      if (fnBase) { if (j < items.length) operand.push(items[j++]); }
      else { while (j < items.length && !isRelOrBin(items[j])) operand.push(items[j++]); }
      out += naryBase ? ommlNary(n, naryBase, operand, ctx) : ommlFunc(n, fnBase, operand, ctx);
      i = j - 1;
      continue;
    }
    out += omml(n, ctx);
  }
  return out;
}
function ommlNary(n, op, operand, ctx) {
  const sub = n.t === 'scripts' ? n.sub : null, sup = n.t === 'scripts' ? n.sup : null;
  const limLoc = op.integral && op.limits !== true ? 'subSup' : 'undOvr';
  const pr = `${op.v === '∫' ? '' : `<m:chr m:val="${esc(op.v)}"/>`}<m:limLoc m:val="${limLoc}"/>${sub ? '' : '<m:subHide m:val="1"/>'}${sup ? '' : '<m:supHide m:val="1"/>'}`;
  return `<m:nary><m:naryPr>${pr}</m:naryPr><m:sub>${sub ? omml(sub, ctx) : ''}</m:sub><m:sup>${sup ? omml(sup, ctx) : ''}</m:sup><m:e>${ommlItems(operand, ctx)}</m:e></m:nary>`;
}
function ommlFunc(n, fn, operand, ctx) {
  let name = run(fn.name, { plain: true });
  if (n.t === 'scripts') {
    if (fn.limits && n.sub && !n.sup) name = `<m:limLow><m:e>${name}</m:e><m:lim>${omml(n.sub, ctx)}</m:lim></m:limLow>`;
    else if (fn.limits && n.sup && !n.sub) name = `<m:limUpp><m:e>${name}</m:e><m:lim>${omml(n.sup, ctx)}</m:lim></m:limUpp>`;
    else if (n.sub && n.sup) name = `<m:sSubSup><m:e>${name}</m:e><m:sub>${omml(n.sub, ctx)}</m:sub><m:sup>${omml(n.sup, ctx)}</m:sup></m:sSubSup>`;
    else if (n.sub) name = `<m:sSub><m:e>${name}</m:e><m:sub>${omml(n.sub, ctx)}</m:sub></m:sSub>`;
    else name = `<m:sSup><m:e>${name}</m:e><m:sup>${omml(n.sup, ctx)}</m:sup></m:sSup>`;
  }
  return `<m:func><m:fName>${name}</m:fName><m:e>${ommlItems(operand, ctx)}</m:e></m:func>`;
}

function omml(n, ctx) {
  if (!n) return '';
  switch (n.t) {
    case 'row': return ommlItems(n.items, ctx);
    case 'group': return ommlItems(n.body.items, ctx);
    case 'mi': {
      if (ctx.variant) { const [scr, sty] = OMML_SCR[ctx.variant] || [null, null]; return run(n.v, { scr, sty }); }
      return run(n.v, { plain: n.upright && !n.greek });
    }
    case 'mn': return ctx.variant ? run(n.v, { sty: OMML_SCR[ctx.variant]?.[1] || null, scr: OMML_SCR[ctx.variant]?.[0] || null }) : run(n.v);
    case 'mo': return n.v ? run(n.v) : '';
    case 'space': return n.w > 0 ? run(n.w >= 1 ? ' '.repeat(Math.round(n.w)) : n.w >= 0.25 ? ' ' : ' ') : '';
    case 'text': return run(n.v, { nor: true, sty: OMML_SCR[n.variant]?.[1] || 'p' });
    case 'variant': return omml(n.body, { ...ctx, variant: n.variant });
    case 'style': case 'color': case 'phantom': return omml(n.body, ctx);
    case 'boxed': return `<m:borderBox><m:e>${omml(n.body, ctx)}</m:e></m:borderBox>`;
    case 'fn': return n.binop ? run(n.name, { plain: true }) : ommlFunc(n, n, [], ctx);
    case 'op': return ommlNary(n, n, [], ctx);
    case 'frac': {
      const f = `<m:f>${n.binom ? '<m:fPr><m:type m:val="noBar"/></m:fPr>' : n.style === 'tfrac' ? '<m:fPr><m:type m:val="lin"/></m:fPr>' : ''}<m:num>${omml(n.num, ctx)}</m:num><m:den>${omml(n.den, ctx)}</m:den></m:f>`;
      return n.binom ? `<m:d><m:e>${f}</m:e></m:d>` : f;
    }
    case 'sqrt': return n.index
      ? `<m:rad><m:deg>${omml(n.index, ctx)}</m:deg><m:e>${omml(n.body, ctx)}</m:e></m:rad>`
      : `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${omml(n.body, ctx)}</m:e></m:rad>`;
    case 'scripts': {
      const b = n.base;
      if (b.t === 'op') return ommlNary(n, b, [], ctx);
      if (b.t === 'fn' && !b.binop) return ommlFunc(n, b, [], ctx);
      if (b.t === 'accent' && ACCENTS[b.name][2] === 'group') {
        const inner = omml(b, ctx);
        if (n.sup) return `<m:limUpp><m:e>${inner}</m:e><m:lim>${omml(n.sup, ctx)}</m:lim></m:limUpp>`;
        if (n.sub) return `<m:limLow><m:e>${inner}</m:e><m:lim>${omml(n.sub, ctx)}</m:lim></m:limLow>`;
      }
      const base = omml(b, ctx);
      if (n.sub && n.sup) return `<m:sSubSup><m:e>${base}</m:e><m:sub>${omml(n.sub, ctx)}</m:sub><m:sup>${omml(n.sup, ctx)}</m:sup></m:sSubSup>`;
      if (n.sub) return `<m:sSub><m:e>${base}</m:e><m:sub>${omml(n.sub, ctx)}</m:sub></m:sSub>`;
      return `<m:sSup><m:e>${base}</m:e><m:sup>${omml(n.sup, ctx)}</m:sup></m:sSup>`;
    }
    case 'overunder': {
      let out = omml(n.base, ctx);
      if (n.under) out = `<m:limLow><m:e>${out}</m:e><m:lim>${omml(n.under, ctx)}</m:lim></m:limLow>`;
      if (n.over) out = `<m:limUpp><m:e>${out}</m:e><m:lim>${omml(n.over, ctx)}</m:lim></m:limUpp>`;
      return out;
    }
    case 'accent': {
      const [ch, , kind, under] = ACCENTS[n.name];
      if (kind === 'bar') return `<m:bar><m:barPr><m:pos m:val="${under ? 'bot' : 'top'}"/></m:barPr><m:e>${omml(n.body, ctx)}</m:e></m:bar>`;
      if (kind === 'group') return `<m:groupChr><m:groupChrPr><m:chr m:val="${esc(ch)}"/><m:pos m:val="${under ? 'bot' : 'top'}"/><m:vertJc m:val="${under ? 'top' : 'bot'}"/></m:groupChrPr><m:e>${omml(n.body, ctx)}</m:e></m:groupChr>`;
      return `<m:acc><m:accPr><m:chr m:val="${esc(kind)}"/></m:accPr><m:e>${omml(n.body, ctx)}</m:e></m:acc>`;
    }
    case 'fenced': {
      const pr = `<m:dPr><m:begChr m:val="${esc(n.open)}"/>${n.seps.length ? `<m:sepChr m:val="${esc(n.seps[0])}"/>` : ''}<m:endChr m:val="${esc(n.close)}"/>${n.small ? '<m:grow m:val="0"/>' : ''}</m:dPr>`;
      return `<m:d>${pr}${n.parts.map((p) => `<m:e>${ommlItems(p.items, ctx)}</m:e>`).join('')}</m:d>`;
    }
    case 'matrix': {
      const env = n.env;
      const cols = Math.max(1, ...n.rows.map((r) => r.length));
      if (env === 'aligned' || env === 'align' || env === 'split' || env === 'gathered' || env === 'equation') {
        // an equation array: cells joined with the alignment point
        return `<m:eqArr>${n.rows.map((r) => `<m:e>${r.map((c, i) => (i ? '<m:r><m:rPr><m:aln/></m:rPr><m:t></m:t></m:r>' : '') + ommlItems(c.items, ctx)).join('')}</m:e>`).join('')}</m:eqArr>`;
      }
      const align = colAlign(env, n.spec, cols);
      const mcs = `<m:mPr><m:mcs>${Array.from({ length: cols }, (_, i) => `<m:mc><m:mcPr><m:count m:val="1"/><m:mcJc m:val="${align[i] === 'left' ? 'left' : align[i] === 'right' ? 'right' : 'center'}"/></m:mcPr></m:mc>`).join('')}</m:mcs></m:mPr>`;
      const m = `<m:m>${mcs}${n.rows.map((r) => `<m:mr>${Array.from({ length: cols }, (_, i) => `<m:e>${r[i] ? ommlItems(r[i].items, ctx) : ''}</m:e>`).join('')}</m:mr>`).join('')}</m:m>`;
      const f = ENV_FENCES[env];
      if (f && (f[0] || f[1])) return `<m:d><m:dPr><m:begChr m:val="${esc(f[0])}"/><m:endChr m:val="${esc(f[1])}"/></m:dPr><m:e>${m}</m:e></m:d>`;
      return m;
    }
    default: return '';
  }
}

/** Office Math (OMML) for a LaTeX string: an m:oMathPara element with its namespace. */
export function latexToOmml(latex) {
  let body;
  try { body = omml(parseLatex(latex), {}); } catch { body = run(String(latex ?? ''), { nor: true }); }
  return `<m:oMathPara xmlns:m="${XMLNS_M}"><m:oMath>${body}</m:oMath></m:oMathPara>`;
}

/** For exporters (PPTX): set `el.omml` on every equation element of a document (mutates; give it a copy). */
export function attachOmml(doc) {
  const walk = (list) => { for (const e of list || []) { if (e.type === 'equation') e.omml = latexToOmml(e.latex || ''); if (e.type === 'group') walk(e.children); } };
  for (const s of doc?.slides || []) walk(s.elements);
  walk(doc?.master?.elements);
  return doc;
}

/** Plain-text linear form (fallback text, accessibility, thumbnails without MathML). */
export function latexToText(latex) {
  return String(latex ?? '')
    .replace(/\\(frac|dfrac|tfrac)\{([^{}]*)\}\{([^{}]*)\}/g, '($2)/($3)')
    .replace(/\\sqrt\{([^{}]*)\}/g, '√($1)')
    .replace(/\\([a-zA-Z]+)/g, (m, n) => GREEK[n] || LETTERLIKE[n] || BINOPS[n] || RELS[n] || LARGE[n]?.[0] || (FUNCS.includes(n) || LIMFUNCS.includes(n) ? n : ''))
    .replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}

export const MATH_SYMBOLS = { GREEK, LETTERLIKE, BINOPS, RELS, LARGE, DELIMS, ACCENTS, FUNCS, LIMFUNCS };
