// Equations: a TeX subset turned into MathML, which Chromium (WebView2), WebKit (macOS, Linux)
// and Firefox draw natively — no font files or libraries needed.
//
// Covers what notes usually hold: fractions, roots, sub/superscripts, Greek letters, operators and
// relations, arrows, big operators with limits (sum, int, prod, lim), \left( \right), matrices
// (matrix, pmatrix, bmatrix, vmatrix, cases, aligned), accents (hat, bar, vec, dot), \text, \mathbf,
// \mathbb, \mathcal, spacing, and \operatorname.

const GREEK = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', omicron: 'ο', pi: 'π', varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ',
  phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ',
  Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};

const OPERATORS = {
  pm: '±', mp: '∓', times: '×', div: '÷', cdot: '⋅', ast: '∗', star: '⋆', circ: '∘', bullet: '∙', oplus: '⊕', ominus: '⊖', otimes: '⊗', odot: '⊙',
  cap: '∩', cup: '∪', wedge: '∧', land: '∧', vee: '∨', lor: '∨', setminus: '∖', neg: '¬', lnot: '¬',
  leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈', equiv: '≡', sim: '∼', simeq: '≃', cong: '≅', propto: '∝', ll: '≪', gg: '≫',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', supset: '⊃', subseteq: '⊆', supseteq: '⊇', perp: '⊥', parallel: '∥', mid: '∣',
  to: '→', rightarrow: '→', leftarrow: '←', gets: '←', leftrightarrow: '↔', Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', implies: '⟹', iff: '⟺',
  mapsto: '↦', uparrow: '↑', downarrow: '↓', longrightarrow: '⟶', longleftarrow: '⟵',
  infty: '∞', partial: '∂', nabla: '∇', forall: '∀', exists: '∃', nexists: '∄', emptyset: '∅', varnothing: '∅', aleph: 'ℵ', hbar: 'ℏ', ell: 'ℓ',
  Re: 'ℜ', Im: 'ℑ', angle: '∠', triangle: '△', degree: '°', prime: '′', cdots: '⋯', ldots: '…', dots: '…', vdots: '⋮', ddots: '⋱',
  therefore: '∴', because: '∵', top: '⊤', bot: '⊥', vdash: '⊢', models: '⊨', langle: '⟨', rangle: '⟩', lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋',
  '|': '‖', '{': '{', '}': '}', '%': '%', '$': '$', '#': '#', '&': '&', _: '_',
};

const BIG = { sum: '∑', prod: '∏', coprod: '∐', int: '∫', iint: '∬', iiint: '∭', oint: '∮', bigcup: '⋃', bigcap: '⋂', bigoplus: '⨁', bigotimes: '⨂' };
const FUNCTIONS = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'exp', 'lim', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'deg', 'dim', 'ker', 'arg', 'Pr', 'limsup', 'liminf'];
const LIMIT_FUNCTIONS = new Set(['lim', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'Pr', 'limsup', 'liminf']);
const ACCENTS = { hat: '^', widehat: '^', bar: '¯', overline: '¯', vec: '→', dot: '˙', ddot: '¨', tilde: '~', widetilde: '~', check: 'ˇ', breve: '˘' };
const SPACES = { ',': '0.1667em', ':': '0.2222em', ';': '0.2778em', '!': '-0.1667em', quad: '1em', qquad: '2em', ' ': '0.25em', enspace: '0.5em' };
const FONTS = { mathbf: 'bold', mathit: 'italic', mathrm: 'normal', mathsf: 'sans-serif', mathtt: 'monospace', mathbb: 'double-struck', mathcal: 'script', mathfrak: 'fraktur', boldsymbol: 'bold-italic', textbf: 'bold', textit: 'italic' };
const DOUBLE_STRUCK = { R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', P: 'ℙ', H: 'ℍ' };

const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function tokenize(source) {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '\\') {
      const match = /^\\([a-zA-Z]+|.)/.exec(source.slice(i));
      tokens.push({ t: 'cmd', v: match[1] });
      i += match[0].length;
      if (/^[a-zA-Z]/.test(match[1])) while (source[i] === ' ') i++;
      continue;
    }
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const match = /^[0-9]*\.?[0-9]+|^[0-9]+/.exec(source.slice(i));
      tokens.push({ t: 'num', v: match[0] });
      i += match[0].length;
      continue;
    }
    tokens.push({ t: 'ch', v: c });
    i++;
  }
  return tokens;
}

class Parser {
  constructor(tokens) { this.tokens = tokens; this.pos = 0; }
  peek() { return this.tokens[this.pos]; }
  next() { return this.tokens[this.pos++]; }
  done() { return this.pos >= this.tokens.length; }

  /** A list of atoms until `}` / end / an end token. */
  parseRow(stop = () => false) {
    const items = [];
    while (!this.done()) {
      const token = this.peek();
      if (token.t === 'ch' && token.v === '}') break;
      if (stop(token)) break;
      items.push(this.parseScripted());
    }
    return items.length === 1 ? items[0] : `<mrow>${items.join('')}</mrow>`;
  }

  parseGroup() {
    const token = this.peek();
    if (token?.t === 'ch' && token.v === '{') {
      this.next();
      const row = this.parseRow();
      if (this.peek()?.v === '}') this.next();
      return row;
    }
    return this.parseAtom();
  }

  parseScripted() {
    const start = this.peek();
    const isBig = start?.t === 'cmd' && (BIG[start.v] || LIMIT_FUNCTIONS.has(start.v));
    let base = this.parseAtom();
    let sub = null;
    let sup = null;
    for (;;) {
      const token = this.peek();
      if (token?.t === 'ch' && token.v === '_') { this.next(); sub = this.parseGroup(); continue; }
      if (token?.t === 'ch' && token.v === '^') { this.next(); sup = this.parseGroup(); continue; }
      if (token?.t === 'ch' && token.v === "'") { this.next(); sup = sup ? `<mrow>${sup}<mo>′</mo></mrow>` : '<mo>′</mo>'; continue; }
      break;
    }
    const under = isBig && start.v !== 'int' && start.v !== 'iint' && start.v !== 'iiint' && start.v !== 'oint';
    if (sub && sup) return under ? `<munderover>${base}${sub}${sup}</munderover>` : `<msubsup>${base}${sub}${sup}</msubsup>`;
    if (sub) return under ? `<munder>${base}${sub}</munder>` : `<msub>${base}${sub}</msub>`;
    if (sup) return under ? `<mover>${base}${sup}</mover>` : `<msup>${base}${sup}</msup>`;
    return base;
  }

  parseAtom() {
    const token = this.next();
    if (!token) return '<mrow></mrow>';
    if (token.t === 'num') return `<mn>${esc(token.v)}</mn>`;
    if (token.t === 'ch') {
      if (token.v === '{') { const row = this.parseRow(); if (this.peek()?.v === '}') this.next(); return row; }
      if (/[a-zA-Z]/.test(token.v)) return `<mi>${esc(token.v)}</mi>`;
      if ('+-=<>*/!|,;:()[]'.includes(token.v)) {
        const fence = '()[]|'.includes(token.v) ? ' stretchy="false"' : '';
        return `<mo${fence}>${esc(token.v === '-' ? '−' : token.v === '*' ? '∗' : token.v)}</mo>`;
      }
      if (token.v === '~') return '<mspace width="0.25em"/>';
      if (token.v === '&') return '<mo>&amp;</mo>';
      return `<mi>${esc(token.v)}</mi>`;
    }
    const name = token.v;
    if (GREEK[name]) return `<mi${/^[A-Z]/.test(name) ? ' mathvariant="normal"' : ''}>${GREEK[name]}</mi>`;
    if (BIG[name]) return `<mo largeop="true" movablelimits="false">${BIG[name]}</mo>`;
    if (FUNCTIONS.includes(name)) return `<mi>${name}</mi><mo>&#x2061;</mo>`.replace(/^/, LIMIT_FUNCTIONS.has(name) ? '' : '');
    if (OPERATORS[name]) return `<mo>${esc(OPERATORS[name])}</mo>`;
    if (SPACES[name]) return `<mspace width="${SPACES[name]}"/>`;
    if (name === '\\') return '<mspace linebreak="newline"/>';
    switch (name) {
      case 'frac': case 'dfrac': case 'tfrac': { const a = this.parseGroup(); const b = this.parseGroup(); return `<mfrac>${a}${b}</mfrac>`; }
      case 'binom': { const a = this.parseGroup(); const b = this.parseGroup(); return `<mrow><mo>(</mo><mfrac linethickness="0">${a}${b}</mfrac><mo>)</mo></mrow>`; }
      case 'sqrt': {
        if (this.peek()?.v === '[') {
          this.next();
          const index = this.parseRow((t) => t.t === 'ch' && t.v === ']');
          if (this.peek()?.v === ']') this.next();
          return `<mroot>${this.parseGroup()}${index}</mroot>`;
        }
        return `<msqrt>${this.parseGroup()}</msqrt>`;
      }
      case 'left': case 'right': case 'big': case 'Big': case 'bigg': case 'Bigg': case 'bigl': case 'bigr': case 'Bigl': case 'Bigr': {
        const fence = this.next();
        const value = fence?.t === 'cmd' ? OPERATORS[fence.v] ?? (fence.v === '{' || fence.v === '}' ? fence.v : '') : fence?.v === '.' ? '' : fence?.v ?? '';
        return `<mo stretchy="true">${esc(value)}</mo>`;
      }
      case 'text': case 'textrm': case 'mbox': case 'operatorname': {
        const group = this.rawGroup();
        return name === 'operatorname' ? `<mi>${esc(group)}</mi><mo>&#x2061;</mo>` : `<mtext>${esc(group)}</mtext>`;
      }
      case 'begin': return this.parseEnvironment(this.rawGroup());
      case 'end': this.rawGroup(); return '';
      case 'not': { const next = this.parseAtom(); return next.replace(/<mo>(.)<\/mo>/, (m, c) => `<mo>${c}̸</mo>`); }
      case 'overbrace': case 'underbrace': { const body = this.parseGroup(); return name === 'overbrace' ? `<mover>${body}<mo>⏞</mo></mover>` : `<munder>${body}<mo>⏟</mo></munder>`; }
      case 'color': case 'textcolor': { const color = this.rawGroup(); const body = this.parseGroup(); return `<mstyle mathcolor="${esc(color)}">${body}</mstyle>`; }
      case 'displaystyle': return '';
      default:
        if (ACCENTS[name]) return `<mover accent="true">${this.parseGroup()}<mo>${ACCENTS[name]}</mo></mover>`;
        if (FONTS[name]) {
          if (name === 'mathbb') {
            const raw = this.rawGroup();
            return `<mi>${[...raw].map((c) => DOUBLE_STRUCK[c] ?? c).join('')}</mi>`;
          }
          if (name === 'textbf' || name === 'textit') return `<mtext mathvariant="${FONTS[name]}">${esc(this.rawGroup())}</mtext>`;
          return `<mstyle mathvariant="${FONTS[name]}">${this.parseGroup()}</mstyle>`.replace(/<mi>/g, `<mi mathvariant="${FONTS[name]}">`);
        }
        return `<mi mathcolor="#d44c47">\\${esc(name)}</mi>`;
    }
  }

  /** The text of a {…} group as written (for \text, \begin). */
  rawGroup() {
    if (this.peek()?.v !== '{') return this.next()?.v ?? '';
    this.next();
    let depth = 1;
    let text = '';
    while (!this.done()) {
      const token = this.next();
      if (token.t === 'ch' && token.v === '{') depth++;
      if (token.t === 'ch' && token.v === '}' && --depth === 0) break;
      text += token.t === 'cmd' ? `\\${token.v}${/^[a-zA-Z]/.test(token.v) ? ' ' : ''}` : token.v;
    }
    return text.replace(/\s+$/, '');
  }

  parseEnvironment(name) {
    const env = name.replace(/\*$/, '');
    const rows = [[]];
    let cell = [];
    const flushCell = () => { rows[rows.length - 1].push(cell.length === 1 ? cell[0] : `<mrow>${cell.join('')}</mrow>`); cell = []; };
    while (!this.done()) {
      const token = this.peek();
      if (token.t === 'cmd' && token.v === 'end') { this.next(); this.rawGroup(); break; }
      if (token.t === 'ch' && token.v === '&') { this.next(); flushCell(); continue; }
      if (token.t === 'cmd' && token.v === '\\') { this.next(); flushCell(); rows.push([]); continue; }
      cell.push(this.parseScripted());
    }
    flushCell();
    const filled = rows.filter((r) => r.some((c) => c !== '<mrow></mrow>'));
    const align = env === 'aligned' || env === 'align' || env === 'cases' ? ' columnalign="right left"' : '';
    const table = `<mtable${align}${env === 'cases' ? ' columnalign="left left"' : ''}>${filled.map((r) => `<mtr>${r.map((c) => `<mtd>${c}</mtd>`).join('')}</mtr>`).join('')}</mtable>`;
    const fences = { pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], cases: ['{', ''] }[env];
    return fences ? `<mrow><mo stretchy="true">${esc(fences[0])}</mo>${table}<mo stretchy="true">${esc(fences[1])}</mo></mrow>` : table;
  }
}

/** MathML for TeX. `block`: display style (block equation) or inline. Errors show the TeX in red. */
export function texToMathml(tex, block = false) {
  const source = String(tex ?? '').trim();
  if (!source) return '';
  try {
    const parser = new Parser(tokenize(source));
    let body = '';
    while (!parser.done()) {
      body += parser.parseRow();
      if (parser.peek()?.v === '}') parser.next();
    }
    return `<math xmlns="http://www.w3.org/1998/Math/MathML"${block ? ' display="block"' : ''}><semantics><mrow>${body}</mrow><annotation encoding="application/x-tex">${esc(source)}</annotation></semantics></math>`;
  } catch {
    return `<code class="eq-error">${esc(source)}</code>`;
  }
}
