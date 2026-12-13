// TeX math → MathML (the browser draws MathML itself; no fonts or scripts to ship).
// Covers what notes use: fractions, roots, scripts, big operators with limits, Greek letters,
// relations and arrows, accents, fonts (\mathbf, \mathbb, \mathcal …), \text, \left … \right,
// matrices and environments (matrix, pmatrix, bmatrix, vmatrix, cases, aligned, align, array), \operatorname.

const GREEK = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', omicron: 'ο', pi: 'π', varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ',
  phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ',
  Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};
const OPS = {
  pm: '±', mp: '∓', times: '×', div: '÷', cdot: '⋅', ast: '∗', star: '⋆', circ: '∘', bullet: '∙', cap: '∩', cup: '∪', vee: '∨', wedge: '∧', land: '∧', lor: '∨',
  setminus: '∖', oplus: '⊕', ominus: '⊖', otimes: '⊗', oslash: '⊘', odot: '⊙', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈', equiv: '≡',
  sim: '∼', simeq: '≃', cong: '≅', propto: '∝', ll: '≪', gg: '≫', prec: '≺', succ: '≻', subset: '⊂', supset: '⊃', subseteq: '⊆', supseteq: '⊇', in: '∈',
  notin: '∉', ni: '∋', perp: '⊥', parallel: '∥', mid: '∣', to: '→', rightarrow: '→', leftarrow: '←', gets: '←', leftrightarrow: '↔', Rightarrow: '⇒',
  Leftarrow: '⇐', Leftrightarrow: '⇔', implies: '⟹', iff: '⟺', mapsto: '↦', uparrow: '↑', downarrow: '↓', longrightarrow: '⟶', longleftarrow: '⟵',
  infty: '∞', partial: '∂', nabla: '∇', forall: '∀', exists: '∃', nexists: '∄', emptyset: '∅', varnothing: '∅', neg: '¬', lnot: '¬', angle: '∠',
  triangle: '△', hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ', wp: '℘', prime: '′', dots: '…', ldots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱',
  therefore: '∴', because: '∵', colon: ':', vert: '|', Vert: '‖', lvert: '|', rvert: '|', langle: '⟨', rangle: '⟩', lceil: '⌈', rceil: '⌉', lfloor: '⌊',
  rfloor: '⌋', lbrace: '{', rbrace: '}', backslash: '\\', degree: '°', checkmark: '✓', square: '□', top: '⊤', bot: '⊥', models: '⊨', vdash: '⊢',
  circledast: '⊛', S: '§', P: '¶', dagger: '†', ddagger: '‡', star2: '★',
};
const BIG = { sum: '∑', prod: '∏', coprod: '∐', int: '∫', iint: '∬', iiint: '∭', oint: '∮', bigcup: '⋃', bigcap: '⋂', bigvee: '⋁', bigwedge: '⋀', bigoplus: '⨁', bigotimes: '⨂' };
const LIMIT_OPS = new Set(['sum', 'prod', 'coprod', 'bigcup', 'bigcap', 'bigvee', 'bigwedge', 'bigoplus', 'bigotimes', 'lim', 'max', 'min', 'sup', 'inf', 'limsup', 'liminf', 'det', 'gcd', 'Pr', 'argmax', 'argmin']);
const FUNCS = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'exp', 'lim', 'max', 'min', 'sup', 'inf',
  'det', 'dim', 'ker', 'deg', 'gcd', 'arg', 'Pr', 'limsup', 'liminf', 'hom', 'mod', 'argmax', 'argmin'];
const ACCENTS = { hat: '^', widehat: '^', bar: '¯', overline: '¯', vec: '→', overrightarrow: '→', dot: '˙', ddot: '¨', tilde: '~', widetilde: '~', check: 'ˇ', breve: '˘', acute: '´', grave: '`' };
const FONTS = { mathbf: 'bold', mathit: 'italic', mathrm: 'normal', mathsf: 'sans-serif', mathtt: 'monospace', mathbb: 'double-struck', mathcal: 'script', mathscr: 'script', mathfrak: 'fraktur', boldsymbol: 'bold-italic', bm: 'bold-italic', textbf: 'bold', textit: 'italic' };
const SPACES = { ',': '0.1667em', ':': '0.2222em', ';': '0.2778em', '!': '-0.1667em', quad: '1em', qquad: '2em', ' ': '0.25em', enspace: '0.5em', thinspace: '0.1667em' };
const FENCES = { '(': '(', ')': ')', '[': '[', ']': ']', '\\{': '{', '\\}': '}', '|': '|', '\\|': '‖', '.': '', '\\langle': '⟨', '\\rangle': '⟩', '\\lvert': '|', '\\rvert': '|', '\\lfloor': '⌊', '\\rfloor': '⌋', '\\lceil': '⌈', '\\rceil': '⌉', '\\Vert': '‖', '\\vert': '|', '/': '/' };
const ENVS = { matrix: ['', ''], pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], cases: ['{', ''], smallmatrix: ['', ''] };

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function tokenize(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      const m = /^\\([a-zA-Z]+|.)/.exec(src.slice(i));
      out.push({ t: 'cmd', v: m[1] });
      i += m[0].length;
    } else if (/\s/.test(c)) { i++; out.push({ t: 'space' }); }
    else if (/[0-9.]/.test(c)) { const m = /^[0-9]*\.?[0-9]+|^[0-9]+/.exec(src.slice(i)); out.push({ t: 'num', v: m[0] }); i += m[0].length; }
    else { out.push({ t: 'ch', v: c }); i++; }
  }
  return out;
}

class Parser {
  constructor(src) { this.tokens = tokenize(src); this.pos = 0; }
  peek() { while (this.tokens[this.pos]?.t === 'space') this.pos++; return this.tokens[this.pos]; }
  next() { const t = this.peek(); this.pos++; return t; }

  /** Until `stop(token)` or the end; returns MathML of the row. */
  row(stop = () => false) {
    const items = [];
    for (;;) {
      const tok = this.peek();
      if (!tok || stop(tok)) break;
      let atom = this.atom();
      if (atom == null) continue;
      // Scripts.
      let sub = null;
      let sup = null;
      for (;;) {
        const t = this.peek();
        if (t?.t === 'ch' && t.v === '_') { this.next(); sub = this.argument(); }
        else if (t?.t === 'ch' && t.v === '^') { this.next(); sup = this.argument(); }
        else if (t?.t === 'ch' && t.v === "'") { this.next(); sup = `${sup ?? ''}<mo>′</mo>`; }
        else break;
      }
      if (sub != null || sup != null) {
        const under = atom.limits && this.display;
        const base = atom.html;
        if (sub != null && sup != null) atom = { html: under ? `<munderover>${base}<mrow>${sub}</mrow><mrow>${sup}</mrow></munderover>` : `<msubsup>${base}<mrow>${sub}</mrow><mrow>${sup}</mrow></msubsup>` };
        else if (sub != null) atom = { html: under ? `<munder>${base}<mrow>${sub}</mrow></munder>` : `<msub>${base}<mrow>${sub}</mrow></msub>` };
        else atom = { html: under ? `<mover>${base}<mrow>${sup}</mrow></mover>` : `<msup>${base}<mrow>${sup}</mrow></msup>` };
      }
      items.push(atom.html);
    }
    return items.join('');
  }

  /** One argument: {group} or a single token. */
  argument() {
    const tok = this.peek();
    if (!tok) return '';
    if (tok.t === 'ch' && tok.v === '{') { this.next(); const r = this.row((t) => t.t === 'ch' && t.v === '}'); this.next(); return r; }
    if (tok.t === 'num') {
      // x^10 is x to the 1, then 0: only the first digit is the script.
      if (tok.v.length > 1) { const first = tok.v[0]; tok.v = tok.v.slice(1); return `<mn>${first}</mn>`; }
      this.next();
      return `<mn>${tok.v}</mn>`;
    }
    const atom = this.atom();
    return atom ? atom.html : '';
  }

  /** Raw text of a {group} (\text, \operatorname, environment names). */
  rawGroup() {
    const tok = this.peek();
    if (!(tok?.t === 'ch' && tok.v === '{')) return tok ? (this.next(), tok.v ?? '') : '';
    this.next();
    let depth = 1;
    let text = '';
    while (this.pos < this.tokens.length) {
      const t = this.tokens[this.pos++];
      if (t.t === 'ch' && t.v === '{') depth++;
      if (t.t === 'ch' && t.v === '}' && --depth === 0) break;
      text += t.t === 'space' ? ' ' : t.t === 'cmd' ? (t.v.length === 1 ? t.v : `\\${t.v}`) : t.v;
    }
    return text;
  }

  fence() {
    const t = this.next();
    if (!t) return '';
    const key = t.t === 'cmd' ? `\\${t.v}` : t.v;
    return FENCES[key] ?? key;
  }

  atom() {
    const tok = this.next();
    if (!tok) return null;
    if (tok.t === 'num') return { html: `<mn>${tok.v}</mn>` };
    if (tok.t === 'ch') {
      const v = tok.v;
      if (v === '{') { const r = this.row((t) => t.t === 'ch' && t.v === '}'); this.next(); return { html: `<mrow>${r}</mrow>` }; }
      if (v === '}') return null;
      if (/[a-zA-Z]/.test(v)) return { html: `<mi>${v}</mi>` };
      if (v === '&') return { html: '<mo>&amp;</mo>' };
      if (v === '~') return { html: '<mspace width="0.25em"/>' };
      return { html: `<mo>${esc(v === '-' ? '−' : v === '*' ? '∗' : v)}</mo>` };
    }
    if (tok.t !== 'cmd') return null;
    const c = tok.v;
    if (GREEK[c]) return { html: /^[A-Z]/.test(c) ? `<mi mathvariant="normal">${GREEK[c]}</mi>` : `<mi>${GREEK[c]}</mi>` };
    if (OPS[c]) return { html: `<mo>${esc(OPS[c])}</mo>` };
    if (BIG[c]) return { html: `<mo largeop="true" movablelimits="${!this.display}">${BIG[c]}</mo>`, limits: LIMIT_OPS.has(c) };
    if (FUNCS.includes(c)) return { html: `<mi>${c === 'argmax' ? 'arg max' : c === 'argmin' ? 'arg min' : c}</mi><mo>&#x2061;</mo>`, limits: LIMIT_OPS.has(c) };
    if (SPACES[c]) return { html: `<mspace width="${SPACES[c]}"/>` };
    if (c === '\\') return { html: '<mspace linebreak="newline"/>' };
    if (c === '{' || c === '}' || c === '%' || c === '$' || c === '#' || c === '_' || c === '&') return { html: `<mo>${esc(c)}</mo>` };
    if (c === 'frac' || c === 'dfrac' || c === 'tfrac' || c === 'cfrac') return { html: `<mfrac><mrow>${this.argument()}</mrow><mrow>${this.argument()}</mrow></mfrac>` };
    if (c === 'binom' || c === 'dbinom') return { html: `<mrow><mo>(</mo><mfrac linethickness="0"><mrow>${this.argument()}</mrow><mrow>${this.argument()}</mrow></mfrac><mo>)</mo></mrow>` };
    if (c === 'sqrt') {
      const t = this.peek();
      if (t?.t === 'ch' && t.v === '[') {
        this.next();
        const index = this.row((x) => x.t === 'ch' && x.v === ']');
        this.next();
        return { html: `<mroot><mrow>${this.argument()}</mrow><mrow>${index}</mrow></mroot>` };
      }
      return { html: `<msqrt>${this.argument()}</msqrt>` };
    }
    if (ACCENTS[c]) return { html: `<mover accent="true"><mrow>${this.argument()}</mrow><mo>${esc(ACCENTS[c])}</mo></mover>` };
    if (c === 'underline') return { html: `<munder><mrow>${this.argument()}</mrow><mo>_</mo></munder>` };
    if (c === 'overbrace') return { html: `<mover><mrow>${this.argument()}</mrow><mo>⏞</mo></mover>`, limits: true };
    if (c === 'underbrace') return { html: `<munder><mrow>${this.argument()}</mrow><mo>⏟</mo></munder>`, limits: true };
    if (FONTS[c]) return { html: `<mstyle mathvariant="${FONTS[c]}">${this.argument()}</mstyle>` };
    if (c === 'text' || c === 'textrm' || c === 'mbox' || c === 'textsf' || c === 'texttt') return { html: `<mtext>${esc(this.rawGroup())}</mtext>` };
    if (c === 'operatorname') return { html: `<mi>${esc(this.rawGroup())}</mi><mo>&#x2061;</mo>` };
    if (c === 'color' || c === 'textcolor') { const color = this.rawGroup(); return { html: `<mstyle mathcolor="${esc(color)}">${this.argument()}</mstyle>` }; }
    if (c === 'boxed') return { html: `<menclose notation="box">${this.argument()}</menclose>` };
    if (c === 'cancel') return { html: `<menclose notation="updiagonalstrike">${this.argument()}</menclose>` };
    if (c === 'left') {
      const open = this.fence();
      const inner = this.row((t) => t.t === 'cmd' && t.v === 'right');
      this.next();
      const close = this.fence();
      return { html: `<mrow><mo fence="true" stretchy="true">${esc(open)}</mo>${inner}<mo fence="true" stretchy="true">${esc(close)}</mo></mrow>` };
    }
    if (c === 'right') return null;
    if (/^(big|Big|bigg|Bigg)[lrm]?$/.test(c)) { const f = this.fence(); return { html: `<mo stretchy="false" minsize="${{ big: 1.2, Big: 1.6, bigg: 2.0, Bigg: 2.4 }[c.replace(/[lrm]$/, '')]}em">${esc(f)}</mo>` }; }
    if (c === 'begin') return this.environment(this.rawGroup());
    if (c === 'end') { this.rawGroup(); return null; }
    if (c === 'not') { const next = this.atom(); return { html: `<menclose notation="updiagonalstrike">${next?.html ?? ''}</menclose>` }; }
    if (c === 'limits' || c === 'nolimits' || c === 'displaystyle' || c === 'textstyle') return { html: '' };
    if (c === 'stackrel' || c === 'overset') { const over = this.argument(); return { html: `<mover><mrow>${this.argument()}</mrow><mrow>${over}</mrow></mover>` }; }
    if (c === 'underset') { const under = this.argument(); return { html: `<munder><mrow>${this.argument()}</mrow><mrow>${under}</mrow></munder>` }; }
    if (c === 'pmod') return { html: `<mo>(</mo><mi>mod</mi><mspace width="0.25em"/>${this.argument()}<mo>)</mo>` };
    if (c === 'tag') return { html: `<mspace width="2em"/><mtext>(${esc(this.rawGroup())})</mtext>` };
    return { html: `<mtext mathcolor="#c33">\\${esc(c)}</mtext>` };
  }

  environment(name) {
    const base = name.replace(/\*$/, '');
    if (base === 'array') this.rawGroup();
    const rows = [[]];
    for (;;) {
      const cell = this.row((t) => (t.t === 'ch' && t.v === '&') || (t.t === 'cmd' && (t.v === '\\' || t.v === 'end')));
      rows[rows.length - 1].push(cell);
      const t = this.next();
      if (!t) break;
      if (t.t === 'ch' && t.v === '&') continue;
      if (t.t === 'cmd' && t.v === '\\') { rows.push([]); continue; }
      if (t.t === 'cmd' && t.v === 'end') { this.rawGroup(); break; }
    }
    if (rows.length > 1 && rows[rows.length - 1].every((c) => !c)) rows.pop();
    const aligned = ['aligned', 'align', 'alignat', 'split', 'gathered', 'gather', 'eqnarray'].includes(base);
    const cases = base === 'cases';
    const table = `<mtable${aligned ? ' columnalign="right left" columnspacing="0"' : cases ? ' columnalign="left left"' : ''}>${rows.map((r) => `<mtr>${r.map((cell) => `<mtd>${cell}</mtd>`).join('')}</mtr>`).join('')}</mtable>`;
    const [open, close] = ENVS[base] ?? ['', ''];
    if (!open && !close) return { html: table };
    return { html: `<mrow><mo fence="true" stretchy="true">${esc(open)}</mo>${table}<mo fence="true" stretchy="true">${esc(close)}</mo></mrow>` };
  }
}

/** TeX → a <math> element (display: a block of its own). Never throws: bad input shows as red text. */
export function texToMathml(tex, display = false) {
  try {
    const parser = new Parser(String(tex ?? ''));
    parser.display = display;
    const body = parser.row();
    return `<math xmlns="http://www.w3.org/1998/Math/MathML"${display ? ' display="block"' : ''}><mrow>${body}</mrow></math>`;
  } catch (error) {
    return `<span class="math-error" title="${esc(error?.message ?? error)}">${esc(tex)}</span>`;
  }
}
