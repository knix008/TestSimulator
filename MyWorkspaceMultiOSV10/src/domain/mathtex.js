// Equations: a TeX subset turned into MathML, which the browser draws itself (no font files, no network).
//   texToMathml('\\frac{a}{b}', { display: true })  →  '<math display="block">…</math>'
// What it reads: letters, numbers, operators, ^ and _, {groups}, \frac \dfrac \tfrac \binom \sqrt[n]{},
// Greek letters and the usual symbols, \sum \prod \int (limits under and over in a display),
// \sin \log \lim…, \text{} \mathrm{} \mathbf{} \mathit{} \mathbb{} \mathcal{} \operatorname{},
// accents (\hat \bar \vec \dot \tilde \overline \underline), \left( … \right), spacing (\, \; \quad),
// and the environments matrix, pmatrix, bmatrix, vmatrix, Bmatrix, cases, aligned.
// Anything it does not know is shown as it was typed, in red, so a typo is easy to see.

const GREEK = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ',
  iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', omicron: 'ο', pi: 'π', varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ',
  sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};

/** Symbols drawn as operators (<mo>). */
const OPERATORS = {
  pm: '±', mp: '∓', times: '×', div: '÷', cdot: '⋅', ast: '∗', star: '⋆', circ: '∘', bullet: '∙', oplus: '⊕', otimes: '⊗',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', equiv: '≡', sim: '∼', simeq: '≃', cong: '≅', propto: '∝',
  ll: '≪', gg: '≫', in: '∈', notin: '∉', ni: '∋', subset: '⊂', supset: '⊃', subseteq: '⊆', supseteq: '⊇', cup: '∪', cap: '∩',
  setminus: '∖', land: '∧', wedge: '∧', lor: '∨', vee: '∨', lnot: '¬', neg: '¬', forall: '∀', exists: '∃', nexists: '∄',
  to: '→', rightarrow: '→', leftarrow: '←', gets: '←', leftrightarrow: '↔', Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔',
  implies: '⟹', iff: '⟺', mapsto: '↦', uparrow: '↑', downarrow: '↓', longrightarrow: '⟶', longleftarrow: '⟵',
  mid: '∣', parallel: '∥', perp: '⊥', angle: '∠', triangle: '△', nabla: '∇', partial: '∂',
  cdots: '⋯', ldots: '…', dots: '…', vdots: '⋮', ddots: '⋱', colon: ':', vert: '|', Vert: '‖',
  langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', lbrace: '{', rbrace: '}',
};

/** Symbols drawn as identifiers (<mi>). */
const SYMBOLS = { infty: '∞', emptyset: '∅', varnothing: '∅', hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ', prime: '′', degree: '°', checkmark: '✓' };

/** Operators that grow and take their limits above and below in a display. */
const BIG = { sum: '∑', prod: '∏', coprod: '∐', int: '∫', iint: '∬', iiint: '∭', oint: '∮', bigcup: '⋃', bigcap: '⋂', bigoplus: '⨁', bigotimes: '⨂' };
const INTEGRALS = new Set(['int', 'iint', 'iiint', 'oint']);

/** Named functions written upright; those in LIMITS take their subscript underneath in a display. */
const FUNCTIONS = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'exp', 'lim', 'liminf', 'limsup', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'deg', 'dim', 'ker', 'arg', 'Pr', 'mod']);
const LIMITS = new Set(['lim', 'liminf', 'limsup', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'Pr']);

const ACCENTS = { hat: '^', widehat: '^', bar: '¯', overline: '¯', vec: '→', overrightarrow: '→', dot: '˙', ddot: '¨', tilde: '~', widetilde: '~', acute: '´', grave: '`', check: 'ˇ', breve: '˘' };
const SPACES = { ',': '0.1667em', ':': '0.2222em', '>': '0.2222em', ';': '0.2778em', ' ': '0.25em', quad: '1em', qquad: '2em', '!': '-0.1667em', enspace: '0.5em' };
const FONTS = { mathrm: 'normal', textrm: 'normal', mathbf: 'bold', textbf: 'bold', boldsymbol: 'bold-italic', mathit: 'italic', textit: 'italic', mathbb: 'double-struck', mathcal: 'script', mathscr: 'script', mathfrak: 'fraktur', mathsf: 'sans-serif', mathtt: 'monospace', texttt: 'monospace' };
const DOUBLE_STRUCK = { R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', P: 'ℙ', H: 'ℍ' };
const FENCES = { pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], matrix: ['', ''], cases: ['{', ''], aligned: ['', ''], align: ['', ''], 'align*': ['', ''], array: ['', ''], gathered: ['', ''] };

function esc(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** The TeX as tokens: commands (\name or \ plus one sign), braces, ^ _ & and \\, numbers, letters, signs. */
function tokenize(source) {
  const tokens = [];
  const text = String(source || '');
  let at = 0;
  while (at < text.length) {
    const ch = text[at];
    if (/\s/.test(ch)) { at += 1; continue; }
    if (ch === '\\') {
      const word = /^[A-Za-z]+\*?/.exec(text.slice(at + 1));
      if (word) { tokens.push({ kind: 'cmd', value: word[0] }); at += 1 + word[0].length; continue; }
      const next = text[at + 1] ?? '';
      if (next === '\\') tokens.push({ kind: 'row' });
      else tokens.push({ kind: 'cmd', value: next });
      at += 2;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[at + 1] || ''))) {
      const number = /^[0-9]*\.?[0-9]+/.exec(text.slice(at))[0];
      tokens.push({ kind: 'num', value: number });
      at += number.length;
      continue;
    }
    if (ch === '{' || ch === '}' || ch === '^' || ch === '_' || ch === '&') { tokens.push({ kind: ch }); at += 1; continue; }
    if (ch === "'") { tokens.push({ kind: 'prime' }); at += 1; continue; }
    tokens.push({ kind: /[A-Za-z]/.test(ch) ? 'letter' : 'sign', value: ch });
    at += 1;
  }
  return tokens;
}

/** A parser over the tokens; each parse step returns a MathML string. */
function parser(tokens, display) {
  let at = 0;
  const peek = () => tokens[at];
  const take = () => tokens[at++];

  const mrow = (parts) => (parts.length === 1 ? parts[0] : `<mrow>${parts.join('')}</mrow>`);
  const errorText = (text) => `<mtext mathcolor="#d93a3a">${esc(text)}</mtext>`;

  // The raw text of a {group} (for \text{} and \begin{name}).
  const rawGroup = () => {
    if (peek()?.kind !== '{') return '';
    let depth = 0;
    let out = '';
    while (at < tokens.length) {
      const token = take();
      if (token.kind === '{') { depth += 1; if (depth === 1) continue; }
      if (token.kind === '}') { depth -= 1; if (!depth) break; }
      out += token.kind === 'cmd' ? `\\${token.value}${/^[A-Za-z]/.test(token.value) ? ' ' : ''}` : token.kind === 'row' ? '\\\\' : token.value ?? token.kind;
    }
    return out;
  };

  // A list of atoms up to a closing brace, the end, or (in a table) & and \\; \right ends a \left.
  const list = (stopOn = []) => {
    const parts = [];
    while (at < tokens.length) {
      const token = peek();
      if (token.kind === '}' || stopOn.includes(token.kind)) break;
      if (token.kind === 'cmd' && (token.value === 'right' || token.value === 'end') && stopOn.includes(token.value)) break;
      parts.push(withScripts(atom()));
    }
    return parts;
  };

  // One argument: a {group} or a single atom.
  const argument = () => {
    if (peek()?.kind === '{') { take(); const inner = list(); if (peek()?.kind === '}') take(); return mrow(inner.length ? inner : ['<mrow></mrow>']); }
    if (at >= tokens.length) return '<mrow></mrow>';
    return atom().html;
  };

  // Sub- and superscripts after an atom; a big operator in a display takes them under and over.
  const withScripts = (base) => {
    let sub = null;
    let sup = null;
    let primes = '';
    for (;;) {
      const token = peek();
      if (token?.kind === '_' && sub === null) { take(); sub = argument(); continue; }
      if (token?.kind === '^' && sup === null) { take(); sup = argument(); continue; }
      if (token?.kind === 'prime') { take(); primes += '′'; continue; }
      break;
    }
    if (primes) sup = sup ? mrow([`<mo>${primes}</mo>`, sup]) : `<mo>${primes}</mo>`;
    if (sub === null && sup === null) return base.html;
    const under = display && base.limits;
    if (sub !== null && sup !== null) return under ? `<munderover>${base.html}${sub}${sup}</munderover>` : `<msubsup>${base.html}${sub}${sup}</msubsup>`;
    if (sub !== null) return under ? `<munder>${base.html}${sub}</munder>` : `<msub>${base.html}${sub}</msub>`;
    return under ? `<mover>${base.html}${sup}</mover>` : `<msup>${base.html}${sup}</msup>`;
  };

  const fenceMo = (sign) => (sign === '.' || !sign ? '<mo fence="true" stretchy="true"></mo>' : `<mo fence="true" stretchy="true">${esc(sign)}</mo>`);
  // The sign after \left, \right, \big…: a sign, or a command such as \langle or \{.
  const delimiter = () => {
    const token = take();
    if (!token) return '';
    if (token.kind === 'cmd') return OPERATORS[token.value] ?? (token.value === '{' ? '{' : token.value === '}' ? '}' : token.value === '|' ? '‖' : token.value);
    return token.value ?? '';
  };

  const environment = (name) => {
    const rows = [[]];
    for (;;) {
      if (at >= tokens.length) break;
      const token = peek();
      if (token.kind === 'cmd' && token.value === 'end') { take(); rawGroup(); break; }
      if (token.kind === '&') { take(); rows[rows.length - 1].push(''); continue; }
      if (token.kind === 'row') { take(); rows.push([]); continue; }
      if (token.kind === '}') { take(); continue; }
      const cell = list(['&', 'row', 'end']);
      const row = rows[rows.length - 1];
      if (row.length && row[row.length - 1] === '') row[row.length - 1] = mrow(cell);
      else row.push(mrow(cell));
    }
    const filled = rows.filter((row, index) => row.length || index < rows.length - 1);
    const aligned = ['aligned', 'align', 'align*', 'cases'].includes(name);
    const cells = filled.map((row) => `<mtr>${row.map((cell, index) => `<mtd${aligned ? ` columnalign="${index % 2 ? 'left' : (name === 'cases' ? 'left' : 'right')}"` : ''}>${cell || ''}</mtd>`).join('')}</mtr>`).join('');
    const table = `<mtable${aligned ? ' columnspacing="0.2em"' : ''}>${cells}</mtable>`;
    const [open, close] = FENCES[name] || ['', ''];
    if (!open && !close) return table;
    return `<mrow>${open ? fenceMo(open) : ''}${table}${close ? fenceMo(close) : ''}</mrow>`;
  };

  // One atom, as { html, limits }.
  const atom = () => {
    const token = take();
    if (!token) return { html: '' };
    switch (token.kind) {
      case 'num': return { html: `<mn>${esc(token.value)}</mn>` };
      case 'letter': return { html: `<mi>${esc(token.value)}</mi>` };
      case '{': { const inner = list(); if (peek()?.kind === '}') take(); return { html: mrow(inner.length ? inner : ['<mrow></mrow>']) }; }
      case '^': case '_': return { html: '<mrow></mrow>' };
      case '&': return { html: '' };
      case 'row': return { html: '' };
      case 'prime': return { html: '<mo>′</mo>' };
      case 'sign': {
        const sign = token.value;
        if ('([{'.includes(sign) || ')]}'.includes(sign)) return { html: `<mo stretchy="false">${esc(sign)}</mo>` };
        if (sign === '|') return { html: '<mo stretchy="false">|</mo>' };
        if (sign === '-') return { html: '<mo>−</mo>' };
        if (sign === '~') return { html: '<mspace width="0.25em"></mspace>' };
        return { html: `<mo>${esc(sign)}</mo>` };
      }
      default: break;
    }
    const name = token.value;
    if (name in GREEK) return { html: `<mi>${GREEK[name]}</mi>` };
    if (name in SYMBOLS) return { html: `<mi>${SYMBOLS[name]}</mi>` };
    if (name in OPERATORS) return { html: `<mo>${OPERATORS[name]}</mo>` };
    if (name in BIG) return { html: `<mo largeop="true"${INTEGRALS.has(name) ? '' : ' movablelimits="true"'}>${BIG[name]}</mo>`, limits: !INTEGRALS.has(name) };
    if (FUNCTIONS.has(name)) return { html: `<mi mathvariant="normal">${name}</mi>`, limits: LIMITS.has(name) };
    if (name in SPACES) return { html: `<mspace width="${SPACES[name]}"></mspace>` };
    if (name === '{' || name === '}' || name === '%' || name === '$' || name === '#' || name === '&' || name === '_') return { html: `<mo>${esc(name)}</mo>` };
    if (name === '|') return { html: '<mo stretchy="false">‖</mo>' };
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac' || name === 'cfrac') {
      const top = argument();
      const bottom = argument();
      const frac = `<mfrac>${top}${bottom}</mfrac>`;
      if (name === 'dfrac') return { html: `<mstyle displaystyle="true">${frac}</mstyle>` };
      if (name === 'tfrac') return { html: `<mstyle displaystyle="false">${frac}</mstyle>` };
      return { html: frac };
    }
    if (name === 'binom' || name === 'dbinom' || name === 'tbinom') {
      const top = argument();
      const bottom = argument();
      return { html: `<mrow><mo>(</mo><mfrac linethickness="0">${top}${bottom}</mfrac><mo>)</mo></mrow>` };
    }
    if (name === 'sqrt') {
      let index = null;
      if (peek()?.kind === 'sign' && peek().value === '[') {
        take();
        const parts = [];
        while (at < tokens.length && !(peek().kind === 'sign' && peek().value === ']')) parts.push(withScripts(atom()));
        take();
        index = mrow(parts);
      }
      const body = argument();
      return { html: index ? `<mroot>${body}${index}</mroot>` : `<msqrt>${body}</msqrt>` };
    }
    if (name === 'text' || name === 'textnormal' || name === 'mbox') return { html: `<mtext>${esc(rawGroup().replace(/\\([{}%$&_#])/g, '$1'))}</mtext>` };
    if (name === 'operatorname') return { html: `<mi mathvariant="normal">${esc(rawGroup().replace(/\\/g, ''))}</mi>` };
    if (name in FONTS) {
      if (FONTS[name] === 'double-struck' && peek()?.kind === '{') {
        const raw = rawGroup();
        if (/^[A-Z]$/.test(raw) && DOUBLE_STRUCK[raw]) return { html: `<mi>${DOUBLE_STRUCK[raw]}</mi>` };
        return { html: `<mi mathvariant="double-struck">${esc(raw)}</mi>` };
      }
      if (/^text/.test(name)) return { html: `<mtext mathvariant="${FONTS[name]}">${esc(rawGroup())}</mtext>` };
      const body = argument();
      return { html: `<mstyle mathvariant="${FONTS[name]}">${body}</mstyle>`.replace(/<mi>/g, `<mi mathvariant="${FONTS[name]}">`) };
    }
    if (name in ACCENTS) {
      const body = argument();
      return { html: `<mover accent="true">${body}<mo stretchy="${/^(widehat|widetilde|overline|overrightarrow)$/.test(name) || name === 'bar' ? 'true' : 'false'}">${esc(ACCENTS[name])}</mo></mover>` };
    }
    if (name === 'underline') return { html: `<munder accentunder="true">${argument()}<mo stretchy="true">_</mo></munder>` };
    if (name === 'overbrace' || name === 'underbrace') {
      const body = argument();
      return name === 'overbrace' ? { html: `<mover>${body}<mo stretchy="true">⏞</mo></mover>`, limits: true } : { html: `<munder>${body}<mo stretchy="true">⏟</mo></munder>`, limits: true };
    }
    if (name === 'left') {
      const open = delimiter();
      const inner = list(['right']);
      let close = '';
      if (peek()?.kind === 'cmd' && peek().value === 'right') { take(); close = delimiter(); }
      return { html: `<mrow>${fenceMo(open)}${inner.join('')}${fenceMo(close)}</mrow>` };
    }
    if (name === 'right') return { html: '' };
    if (/^(big|Big|bigg|Bigg)[lr]?$/.test(name)) {
      const sign = delimiter();
      const size = { big: '1.2em', Big: '1.6em', bigg: '2.1em', Bigg: '2.6em' }[name.replace(/[lr]$/, '')];
      return { html: `<mo stretchy="true" minsize="${size}" maxsize="${size}">${esc(sign)}</mo>` };
    }
    if (name === 'begin') {
      const env = rawGroup().trim();
      if (env === 'array' && peek()?.kind === '{') rawGroup();
      return { html: environment(env) };
    }
    if (name === 'displaystyle') return { html: '' };
    if (name === 'not') {
      const next = atom();
      return { html: next.html.replace(/<mo>(.*?)<\/mo>/, '<mo>$1&#x0338;</mo>') };
    }
    if (name === 'pmod') return { html: `<mrow><mo>(</mo><mi mathvariant="normal">mod</mi><mspace width="0.3333em"></mspace>${argument()}<mo>)</mo></mrow>` };
    if (name === 'boxed') return { html: `<menclose notation="box">${argument()}</menclose>` };
    if (name === 'color' || name === 'textcolor') {
      const color = rawGroup().replace(/[^#A-Za-z0-9]/g, '');
      return { html: `<mstyle mathcolor="${esc(color)}">${argument()}</mstyle>` };
    }
    if (name === 'stackrel' || name === 'overset') { const over = argument(); const base = argument(); return { html: `<mover>${base}${over}</mover>` }; }
    if (name === 'underset') { const under = argument(); const base = argument(); return { html: `<munder>${base}${under}</munder>` }; }
    return { html: errorText(`\\${name}`) };
  };

  return () => {
    const parts = [];
    while (at < tokens.length) {
      const before = at;
      parts.push(...list());
      if (peek()?.kind === '}') take();
      if (at === before) take();
    }
    return parts.join('');
  };
}

/** TeX → a <math> element. options.display draws it as its own centred line. */
export function texToMathml(tex, options = {}) {
  const display = Boolean(options.display);
  const source = String(tex ?? '').trim();
  let body;
  try {
    body = parser(tokenize(source), display)();
  } catch {
    body = `<mtext mathcolor="#d93a3a">${esc(source)}</mtext>`;
  }
  return `<math xmlns="http://www.w3.org/1998/Math/MathML"${display ? ' display="block"' : ''}><semantics><mrow>${body}</mrow><annotation encoding="application/x-tex">${esc(source)}</annotation></semantics></math>`;
}

/** The inline equations of a line of text: [[start, end, tex]] for each $$…$$ (not empty, on one line). */
export function inlineMath(text) {
  const out = [];
  for (const match of String(text || '').matchAll(/\$\$([^$\n]+?)\$\$/g)) out.push([match.index, match.index + match[0].length, match[1]]);
  return out;
}
