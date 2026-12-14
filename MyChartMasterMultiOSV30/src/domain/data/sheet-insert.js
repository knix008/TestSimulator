// Insert tools of the data editor (src/sheet.js), as pure functions: the symbol table and special characters,
// equations (a linear / TeX-like input turned into MathML, with a gallery), check boxes in cells, form controls
// (button, check box, option button, combo box, list box, spin button, scroll bar, group box, label) that write to a
// linked cell, and charts placed on the sheet. No DOM.
import { cellText, parseNumber } from './table.js';
import { parseRange } from './formula.js';
import { cellKey, cloneSheet, emptySheet } from './sheet.js';

// ───────────────────────── symbols

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String.fromCodePoint(a + i));
/** The symbol table by subset (Insert › Symbol). */
export const SYMBOL_SETS = {
  latin: range(0xa1, 0xff).filter((ch) => ch !== '­'),
  greek: [...range(0x391, 0x3a1), ...range(0x3a3, 0x3a9), ...range(0x3b1, 0x3c9)],
  arrows: range(0x2190, 0x21ff),
  math: range(0x2200, 0x22ff),
  currency: ['$', '¢', '£', '¤', '¥', '₩', '€', '₹', '₽', '₺', '₫', '₱', '₦', '₴', '₸', '₿', '฿', '₪', '₡', '₲'],
  letterlike: range(0x2100, 0x214f),
  numbers: [...range(0x2150, 0x218b), ...range(0x2460, 0x24ff)],
  super: ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹', '⁺', '⁻', '⁼', '⁽', '⁾', 'ⁿ', '₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉', '₊', '₋', '₌', '₍', '₎'],
  box: range(0x2500, 0x257f),
  shapes: range(0x25a0, 0x25ff),
  misc: range(0x2600, 0x26ff),
  dingbats: range(0x2700, 0x27bf),
  cjk: range(0x3000, 0x303f),
  hangul: range(0x3131, 0x318e),
  enclosed: range(0x3200, 0x32ff),
};
/** Special characters with their names (the second page of the Symbol window). */
export const SPECIAL_CHARS = [
  ['—', 'emDash'], ['–', 'enDash'], ['‑', 'nonBreakingHyphen'], ['­', 'optionalHyphen'], [' ', 'emSpace'], [' ', 'enSpace'], [' ', 'quarterSpace'], [' ', 'nonBreakingSpace'],
  ['©', 'copyright'], ['®', 'registered'], ['™', 'trademark'], ['§', 'section'], ['¶', 'paragraph'], ['…', 'ellipsis'], ['‘', 'singleOpening'], ['’', 'singleClosing'], ['“', 'doubleOpening'], ['”', 'doubleClosing'],
  ['​', 'noWidthBreak'], ['‍', 'noWidthJoin'],
];

// ───────────────────────── equations

const GREEK = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω' };
const OPS = { times: '×', div: '÷', pm: '±', mp: '∓', cdot: '·', le: '≤', ge: '≥', ne: '≠', approx: '≈', equiv: '≡', infty: '∞', partial: '∂', nabla: '∇', to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', iff: '⇔',
  in: '∈', notin: '∉', subset: '⊂', supset: '⊃', cup: '∪', cap: '∩', forall: '∀', exists: '∃', neg: '¬', wedge: '∧', vee: '∨', angle: '∠', perp: '⊥', parallel: '∥', degree: '°', cdots: '⋯', ldots: '…', propto: '∝' };
const BIG = { sum: '∑', prod: '∏', int: '∫', iint: '∬', oint: '∮', lim: 'lim' };
const FUNCS = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'log', 'ln', 'exp', 'min', 'max', 'det', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh']);
const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

/** The equation gallery (Insert › Equation): name → source. */
export const EQUATIONS = {
  quadratic: 'x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}',
  binomial: '(x+a)^n=\\sum_{k=0}^{n}\\binom{n}{k}x^k a^{n-k}',
  pythagoras: 'a^2+b^2=c^2',
  circle: 'A=\\pi r^2',
  expansion: 'e^x=1+\\frac{x}{1!}+\\frac{x^2}{2!}+\\frac{x^3}{3!}+\\cdots',
  fourier: 'f(x)=a_0+\\sum_{n=1}^{\\infty}(a_n\\cos\\frac{n\\pi x}{L}+b_n\\sin\\frac{n\\pi x}{L})',
  trig: '\\sin^2\\theta+\\cos^2\\theta=1',
  mean: '\\bar{x}=\\frac{1}{n}\\sum_{i=1}^{n}x_i',
  stdev: 's=\\sqrt{\\frac{1}{n-1}\\sum_{i=1}^{n}(x_i-\\bar{x})^2}',
  integral: '\\int_a^b f(x)dx=F(b)-F(a)',
};

/** Equation source (TeX-like: \frac{a}{b}, \sqrt{x}, x^2, x_i, \sum_{i=1}^{n}, \alpha …; a/b also makes a fraction) → MathML. */
export function equationToMathML(src, { display = true } = {}) {
  const s = String(src ?? '');
  let i = 0;
  const peek = () => s[i];
  const skip = () => { while (s[i] === ' ') i++; };
  function group() {
    skip();
    if (s[i] === '{') { i++; const out = row('}'); i++; return out; }
    return atom();
  }
  function command() {
    const m = /^\\([A-Za-z]+|.)/.exec(s.slice(i));
    i += m[0].length;
    const name = m[1];
    if (name === 'frac' || name === 'dfrac') { const a = group(); const b = group(); return `<mfrac><mrow>${a}</mrow><mrow>${b}</mrow></mfrac>`; }
    if (name === 'binom') { const a = group(); const b = group(); return `<mrow><mo>(</mo><mfrac linethickness="0"><mrow>${a}</mrow><mrow>${b}</mrow></mfrac><mo>)</mo></mrow>`; }
    if (name === 'sqrt') {
      skip();
      if (s[i] === '[') { i++; const n = row(']'); i++; const x = group(); return `<mroot><mrow>${x}</mrow><mrow>${n}</mrow></mroot>`; }
      return `<msqrt><mrow>${group()}</mrow></msqrt>`;
    }
    if (name === 'bar' || name === 'overline') return `<mover><mrow>${group()}</mrow><mo>¯</mo></mover>`;
    if (name === 'hat') return `<mover><mrow>${group()}</mrow><mo>^</mo></mover>`;
    if (name === 'vec') return `<mover><mrow>${group()}</mrow><mo>→</mo></mover>`;
    if (name === 'dot') return `<mover><mrow>${group()}</mrow><mo>˙</mo></mover>`;
    if (name === 'text' || name === 'mathrm') { skip(); if (s[i] === '{') { const j = s.indexOf('}', i); const t = s.slice(i + 1, j < 0 ? s.length : j); i = j < 0 ? s.length : j + 1; return `<mtext>${esc(t)}</mtext>`; } return ''; }
    if (name === 'left' || name === 'right') { skip(); const ch = s[i] === '\\' ? (i++, s[i++]) : s[i++]; return ch === '.' ? '' : `<mo>${esc(ch)}</mo>`; }
    if (name === '\\') return '<mspace linebreak="newline"/>';
    if (name === ',' || name === ';' || name === ' ' || name === 'quad') return '<mspace width="0.3em"/>';
    if (GREEK[name]) return `<mi>${GREEK[name]}</mi>`;
    if (OPS[name]) return `<mo>${OPS[name]}</mo>`;
    if (BIG[name]) return name === 'lim' ? '<mo movablelimits="true">lim</mo>' : `<mo largeop="true" movablelimits="${display ? 'false' : 'true'}">${BIG[name]}</mo>`;
    if (FUNCS.has(name)) return `<mi mathvariant="normal">${name}</mi><mo>&#x2061;</mo>`;
    if ('{}'.includes(name)) return `<mo>${name}</mo>`;
    return `<mi>${esc(name)}</mi>`;
  }
  function atom() {
    skip();
    const ch = peek();
    if (ch == null) return '';
    if (ch === '\\') return command();
    if (ch === '(' || ch === '[') { i++; const close = ch === '(' ? ')' : ']'; const inner = row(close); if (s[i] === close) i++; return `<mrow><mo>${ch}</mo>${inner}<mo>${close}</mo></mrow>`; }
    const num = /^\d+(\.\d+)?/.exec(s.slice(i));
    if (num) { i += num[0].length; return `<mn>${num[0]}</mn>`; }
    const word = /^[A-Za-z]+/.exec(s.slice(i));
    if (word) {
      if (FUNCS.has(word[0])) { i += word[0].length; return `<mi mathvariant="normal">${word[0]}</mi><mo>&#x2061;</mo>`; }
      // The linear form's words: sqrt(x), sum_(i=1)^n, int_0^1, prod …, without a backslash.
      if (word[0] === 'sqrt') { i += 4; return `<msqrt><mrow>${bare(group())}</mrow></msqrt>`; }
      if (BIG[word[0]] && word[0] !== 'lim') { i += word[0].length; return `<mo largeop="true" movablelimits="${display ? 'false' : 'true'}">${BIG[word[0]]}</mo>`; }
      i++; return `<mi>${esc(ch)}</mi>`;
    }
    i++;
    if (/[+\-=<>±×÷*·,!|']/.test(ch)) return `<mo>${esc(ch === '*' ? '·' : ch === '-' ? '−' : ch)}</mo>`;
    return `<mi>${esc(ch)}</mi>`;
  }
  /** A run of atoms with scripts (^ _) and linear fractions (a/b) until `end`. */
  function row(end) {
    const parts = [];
    while (i < s.length && s[i] !== end) {
      skip();
      if (s[i] === end || i >= s.length) break;
      let base = atom();
      for (;;) {
        skip();
        if (s[i] === '^' || s[i] === '_') {
          const first = s[i]; i++;
          const a = bare(group());
          skip();
          if ((s[i] === '^' || s[i] === '_') && s[i] !== first) { i++; const b = bare(group()); const [sub, sup] = first === '_' ? [a, b] : [b, a]; base = /largeop|lim</.test(base) && display ? `<munderover>${base}<mrow>${sub}</mrow><mrow>${sup}</mrow></munderover>` : `<msubsup><mrow>${base}</mrow><mrow>${sub}</mrow><mrow>${sup}</mrow></msubsup>`; }
          else if (first === '^') base = `<msup><mrow>${base}</mrow><mrow>${a}</mrow></msup>`;
          else base = /largeop|lim</.test(base) && display ? `<munder>${base}<mrow>${a}</mrow></munder>` : `<msub><mrow>${base}</mrow><mrow>${a}</mrow></msub>`;
          continue;
        }
        break;
      }
      skip();
      if (s[i] === '/' ) { i++; const den = atomWithScripts(); parts.push(`<mfrac><mrow>${bare(base)}</mrow><mrow>${bare(den)}</mrow></mfrac>`); continue; }
      parts.push(base);
    }
    return parts.join('');
  }
  /** A bracketed group around a linear fraction's part only groups it: (a+b)/(c) shows a+b over c. */
  function bare(x) { const open = '<mrow><mo>(</mo>'; const close = '<mo>)</mo></mrow>'; return x.startsWith(open) && x.endsWith(close) && balanced(x.slice(open.length, -close.length)) ? x.slice(open.length, -close.length) : x; }
  function balanced(x) { let d = 0; for (const m of x.matchAll(/<mo>([()])<\/mo>/g)) { d += m[1] === '(' ? 1 : -1; if (d < 0) return false; } return d === 0; }
  function atomWithScripts() { let b = atom(); skip(); while (s[i] === '^' || s[i] === '_') { const k = s[i]; i++; const g = group(); b = k === '^' ? `<msup><mrow>${b}</mrow><mrow>${g}</mrow></msup>` : `<msub><mrow>${b}</mrow><mrow>${g}</mrow></msub>`; skip(); } return b; }
  let body = '';
  try { body = row('\u0000'); } catch { body = `<mtext>${esc(s)}</mtext>`; }
  return `<math xmlns="http://www.w3.org/1998/Math/MathML"${display ? ' display="block"' : ''}><mrow>${body}</mrow></math>`;
}

// ───────────────────────── check boxes in cells

/** Insert › Checkbox: the cells show check boxes (format `check`); empty cells start FALSE. */
export function setCheckboxes(cells, sheet, box, on = true) {
  const out = cells.map((row) => [...(row ?? [])]);
  const s = cloneSheet(sheet) ?? emptySheet();
  for (let r = box.r0; r <= box.r1; r++) for (let c = box.c0; c <= box.c1; c++) {
    const key = cellKey(r, c);
    if (on) {
      s.formats[key] = { ...(s.formats[key] ?? {}), check: true };
      const v = out[r]?.[c];
      while (out.length <= r) out.push([]);
      // Logical values are kept as the sheet keeps them everywhere: the text TRUE / FALSE (as formulas give them).
      out[r][c] = v == null || v === '' ? 'FALSE' : v === true || /^(true|1|yes|y|예|참)$/i.test(String(v).trim()) ? 'TRUE' : 'FALSE';
    } else if (s.formats[key]) { const f = { ...s.formats[key] }; delete f.check; if (Object.keys(f).length) s.formats[key] = f; else delete s.formats[key]; }
  }
  return { cells: out, sheet: s };
}
/** A check box's cell value as on / off: TRUE or FALSE (text, a logical, or 1 / 0); null when it is neither. */
export function checkState(v) {
  if (v === true || v === 1) return true;
  if (v === false || v === 0) return false;
  const s = String(v ?? '').trim().toUpperCase();
  return s === 'TRUE' ? true : s === 'FALSE' ? false : null;
}
/** A click on a check box cell: TRUE ↔ FALSE. */
export function toggleCheckbox(cells, r, c) {
  const out = cells.map((row) => [...(row ?? [])]);
  while (out.length <= r) out.push([]);
  out[r][c] = checkState(out[r][c]) === true ? 'FALSE' : 'TRUE';
  return out;
}

// ───────────────────────── form controls

export const CONTROL_KINDS = ['button', 'checkbox', 'option', 'combo', 'list', 'spin', 'scroll', 'group', 'label'];
const refCell = (text) => { const b = parseRange(String(text ?? '').replace(/\$/g, '').trim()); return b && Number.isFinite(b.r1) ? { r: b.r0, c: b.c0 } : null; };
/** The items of a combo / list box: the values of its input range. */
export function controlItems(cells, ctl) {
  const b = parseRange(String(ctl.range ?? '').replace(/\$/g, '').trim());
  if (!b || !Number.isFinite(b.r1)) return [];
  const out = [];
  for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) out.push(cellText(cells[r]?.[c] ?? null));
  return out;
}
/** The value a control shows, read from its linked cell. */
export function controlValue(cells, ctl) {
  const at = refCell(ctl.link);
  const v = at ? cells[at.r]?.[at.c] : ctl.value;
  if (ctl.kind === 'checkbox') return checkState(v);
  const n = typeof v === 'number' ? v : parseNumber(String(v ?? ''));
  return n ?? (ctl.kind === 'spin' || ctl.kind === 'scroll' ? Number(ctl.min ?? 0) : null);
}
/**
 * The user works a control: checkbox → toggles, option → picks its number within its group, combo / list → picks
 * an item (1-based), spin / scroll → steps (`delta` ±1, a page with `page`). Writes the linked cell: returns new cells
 * (and the value), or null when the control has no linked cell.
 */
export function operateControl(cells, objects, ctl, { pick = null, delta = 0, page = false } = {}) {
  const at = refCell(ctl.link);
  let value;
  if (ctl.kind === 'checkbox') value = controlValue(cells, ctl) === true ? 'FALSE' : 'TRUE';
  else if (ctl.kind === 'option') {
    // Option buttons with the same linked cell form a group, numbered in reading order.
    const group = objects.filter((o) => o.kind === 'option' && (o.link ?? '') === (ctl.link ?? '')).sort((a, b) => a.r - b.r || a.c - b.c || a.dy - b.dy || a.dx - b.dx);
    value = group.findIndex((o) => o.id === ctl.id) + 1;
  } else if (ctl.kind === 'combo' || ctl.kind === 'list') value = pick;
  else if (ctl.kind === 'spin' || ctl.kind === 'scroll') {
    const min = Number(ctl.min ?? 0); const max = Number(ctl.max ?? 100); const step = Number(page ? (ctl.page ?? 10) : (ctl.step ?? 1));
    const cur = controlValue(cells, ctl) ?? min;
    value = Math.max(min, Math.min(max, Math.round((cur + delta * step) * 1e9) / 1e9));
  } else return null;
  if (!at) return { cells, value };
  const out = cells.map((row) => [...(row ?? [])]);
  while (out.length <= at.r) out.push([]);
  out[at.r][at.c] = value;
  return { cells: out, value, at };
}

// ───────────────────────── charts on the sheet

/** A chart object's data as a table ({ columns, rows }) from its source range (first row: the names). */
export function chartObjectTable(cells, src) {
  const b = parseRange(String(src ?? '').replace(/\$/g, '').trim());
  if (!b || !Number.isFinite(b.r1) || !Number.isFinite(b.c1)) return null;
  const columns = [];
  for (let c = b.c0; c <= b.c1; c++) columns.push({ name: cellText(cells[b.r0]?.[c] ?? null) || `C${c - b.c0 + 1}` });
  const rows = [];
  for (let r = b.r0 + 1; r <= b.r1; r++) { const row = []; for (let c = b.c0; c <= b.c1; c++) row.push(cells[r]?.[c] ?? null); if (row.some((v) => v != null && v !== '')) rows.push(row); }
  return { columns, rows };
}
