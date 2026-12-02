// Equation editor (Insert › Equation, double-click an equation, the Format panel's equation
// section): LaTeX with live MathML preview, structure galleries (Fraction, Script, Radical,
// Integral, Large Operator, Bracket, Function, Accent, Limit and Log, Operator, Matrix),
// built-in equations, a symbol palette and Ink Equation (handwriting → LaTeX through the
// configured AI provider when it can read images).
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { makeElement, findElement } from '../core/model.js';
import { latexToMathML, MATH_SYMBOLS } from '../render/math.js';
import { openDialog, toast, popover } from './dialogs.js';
import { h, numField, seg, ibtn, colorButton, section, row } from './controls.js';
import { icon } from './uiIcons.js';
import * as ops from './ops.js';
import { aiHttp } from '../io/platform.js';
import { unicodeMathToLatex, latexToUnicodeMath } from '../textmore/unicodeMath.js';   // package textmore
import { eqInputSeg, eqFormatSeg } from '../textmore/mathUi.js';   // package textmore

const E = (tpl) => ({ tex: tpl });
export const EQ_GALLERIES = [
  { id: 'frac', icon: 'eqFrac', items: [E('\\frac{}{}'), E('\\tfrac{}{}'), E('{}/{}'), E('\\frac{dy}{dx}'), E('\\frac{\\Delta y}{\\Delta x}'), E('\\frac{\\partial y}{\\partial x}'), E('\\frac{\\delta y}{\\delta x}'), E('\\frac{\\pi}{2}'), E('\\cfrac{1}{1+\\cfrac{1}{x}}')] },
  { id: 'script', icon: 'eqScript', items: [E('{}^{}'), E('{}_{}'), E('{}_{}^{}'), E('{}_{}^{}{}'), E('x_{y^2}'), E('e^{-i\\omega t}'), E('x^2'), E('{}_{1}^{n}Y'), E("f'(x)")] },
  { id: 'radical', icon: 'eqRadical', items: [E('\\sqrt{}'), E('\\sqrt[]{}'), E('\\sqrt[3]{}'), E('\\sqrt[n]{x}'), E('\\sqrt{a^2+b^2}'), E('\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}')] },
  { id: 'integral', icon: 'eqIntegral', items: [E('\\int{}'), E('\\int_{}^{}{}'), E('\\iint{}'), E('\\iint_{}^{}{}'), E('\\iiint{}'), E('\\iiint_{}^{}{}'), E('\\oint{}'), E('\\oint_{}^{}{}'), E('\\oiint{}'), E('dx'), E('dy'), E('d\\theta'), E('\\int_{a}^{b}f(x)\\,dx')] },
  { id: 'largeop', icon: 'eqLargeOp', items: [E('\\sum{}'), E('\\sum_{}^{}{}'), E('\\sum_{}{}'), E('\\prod_{}^{}{}'), E('\\coprod_{}^{}{}'), E('\\bigcup_{}^{}{}'), E('\\bigcap_{}^{}{}'), E('\\bigvee_{}^{}{}'), E('\\bigwedge_{}^{}{}'), E('\\sum_{k}\\binom{n}{k}'), E('\\sum_{i=0}^{n}a_i'), E('\\prod_{k=1}^{n}A_k'), E('\\bigcup_{n=1}^{m}(X_n\\cap Y_n)')] },
  { id: 'bracket', icon: 'eqBracket', items: [E('\\left({}\\right)'), E('\\left[{}\\right]'), E('\\left\\{{}\\right\\}'), E('\\left\\langle{}\\right\\rangle'), E('\\left\\lfloor{}\\right\\rfloor'), E('\\left\\lceil{}\\right\\rceil'), E('\\left|{}\\right|'), E('\\left\\|{}\\right\\|'), E('\\left[{}\\right['), E('\\left({}\\middle|{}\\right)'), E('\\left\\langle{}\\middle|{}\\right\\rangle'), E('\\begin{cases}{}&{}\\\\{}&{}\\end{cases}'), E('\\binom{n}{k}'), E('f(x)=\\begin{cases}-x,&x<0\\\\x,&x\\geq 0\\end{cases}')] },
  { id: 'function', icon: 'eqFunction', items: [E('\\sin{}'), E('\\cos{}'), E('\\tan{}'), E('\\csc{}'), E('\\sec{}'), E('\\cot{}'), E('\\sin^{-1}{}'), E('\\cos^{-1}{}'), E('\\tan^{-1}{}'), E('\\sinh{}'), E('\\cosh{}'), E('\\tanh{}'), E('\\sin\\theta'), E('\\cos 2x'), E('\\tan\\theta=\\frac{\\sin\\theta}{\\cos\\theta}')] },
  { id: 'accent', icon: 'eqAccent', items: [E('\\dot{}'), E('\\ddot{}'), E('\\dddot{}'), E('\\hat{}'), E('\\check{}'), E('\\acute{}'), E('\\grave{}'), E('\\breve{}'), E('\\tilde{}'), E('\\bar{}'), E('\\overline{}'), E('\\underline{}'), E('\\overbrace{}^{}'), E('\\underbrace{}_{}'), E('\\vec{}'), E('\\overrightarrow{}'), E('\\overleftarrow{}'), E('\\overleftrightarrow{}'), E('\\boxed{}'), E('\\overline{AB}')] },
  { id: 'limit', icon: 'eqLimit', items: [E('\\log_{}{}'), E('\\log{}'), E('\\lim_{}{}'), E('\\min_{}{}'), E('\\max_{}{}'), E('\\ln{}'), E('\\lim_{n\\to\\infty}\\left(1+\\frac{1}{n}\\right)^n'), E('\\max_{0\\leq x\\leq 1}xe^{-x^2}')] },
  { id: 'operator', icon: 'eqOperator', items: [E('\\coloneqq'), E('=='), E('+='), E('-='), E('\\triangleq'), E('\\overset{\\text{def}}{=}'), E('\\stackrel{?}{=}'), E('\\xrightarrow{}'), E('\\xleftarrow{}'), E('\\underset{}{\\rightarrow}'), E('\\overset{}{\\leftarrow}'), E('\\overset{}{\\Leftrightarrow}'), E('\\xrightarrow{\\Delta}')] },
  { id: 'matrix', icon: 'eqMatrix', items: [E('\\begin{matrix}{}&{}\\end{matrix}'), E('\\begin{matrix}{}\\\\{}\\end{matrix}'), E('\\begin{matrix}{}&{}&{}\\end{matrix}'), E('\\begin{matrix}{}\\\\{}\\\\{}\\end{matrix}'), E('\\begin{matrix}{}&{}\\\\{}&{}\\end{matrix}'), E('\\begin{matrix}{}&{}&{}\\\\{}&{}&{}\\\\{}&{}&{}\\end{matrix}'), E('\\begin{pmatrix}{}&{}\\\\{}&{}\\end{pmatrix}'), E('\\begin{bmatrix}{}&{}\\\\{}&{}\\end{bmatrix}'), E('\\begin{vmatrix}{}&{}\\\\{}&{}\\end{vmatrix}'), E('\\begin{Vmatrix}{}&{}\\\\{}&{}\\end{Vmatrix}'), E('\\begin{matrix}1&0\\\\0&1\\end{matrix}'), E('\\begin{pmatrix}1&0&0\\\\0&1&0\\\\0&0&1\\end{pmatrix}'), E('\\begin{pmatrix}a_{11}&\\cdots&a_{1n}\\\\\\vdots&\\ddots&\\vdots\\\\a_{m1}&\\cdots&a_{mn}\\end{pmatrix}'), E('\\cdots'), E('\\ldots'), E('\\vdots'), E('\\ddots')] },
];
export const BUILTIN_EQUATIONS = [
  { id: 'circle', tex: 'A=\\pi r^2' },
  { id: 'binomial', tex: '(x+a)^n=\\sum_{k=0}^{n}\\binom{n}{k}x^k a^{n-k}' },
  { id: 'sum', tex: '(1+x)^n=1+\\frac{nx}{1!}+\\frac{n(n-1)x^2}{2!}+\\cdots' },
  { id: 'fourier', tex: 'f(x)=a_0+\\sum_{n=1}^{\\infty}\\left(a_n\\cos\\frac{n\\pi x}{L}+b_n\\sin\\frac{n\\pi x}{L}\\right)' },
  { id: 'pythagoras', tex: 'a^2+b^2=c^2' },
  { id: 'quadratic', tex: 'x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}' },
  { id: 'taylor', tex: 'e^x=1+\\frac{x}{1!}+\\frac{x^2}{2!}+\\frac{x^3}{3!}+\\cdots,\\quad -\\infty<x<\\infty' },
  { id: 'trig1', tex: '\\sin\\alpha\\pm\\sin\\beta=2\\sin\\frac{1}{2}(\\alpha\\pm\\beta)\\cos\\frac{1}{2}(\\alpha\\mp\\beta)' },
  { id: 'trig2', tex: '\\cos\\alpha+\\cos\\beta=2\\cos\\frac{1}{2}(\\alpha+\\beta)\\cos\\frac{1}{2}(\\alpha-\\beta)' },
];
// symbol palette: [group id, entries] — an entry is a LaTeX command or a character
const cmdsOf = (o) => Object.keys(o).map((k) => `\\${k}`);
export const EQ_SYMBOLS = [
  { id: 'basic', list: ['\\pm', '\\infty', '=', '\\neq', '\\sim', '\\times', '\\div', '!', '\\propto', '<', '\\ll', '>', '\\gg', '\\leq', '\\geq', '\\mp', '\\cong', '\\approx', '\\equiv', '\\forall', '\\complement', '\\partial', '\\sqrt{}', '\\sqrt[3]{}', '\\sqrt[4]{}', '\\cup', '\\cap', '\\emptyset', '\\%', '\\degree', '\\Delta', '\\nabla', '\\exists', '\\nexists', '\\in', '\\ni', '\\leftarrow', '\\uparrow', '\\rightarrow', '\\downarrow', '\\leftrightarrow', '\\therefore', '+', '-', '\\neg', '\\alpha', '\\beta', '\\gamma', '\\delta', '\\epsilon', '\\varepsilon', '\\theta', '\\vartheta', '\\mu', '\\pi', '\\rho', '\\sigma', '\\tau', '\\varphi', '\\omega', '\\ast', '\\bullet', '\\vdots', '\\cdots', '\\ddots', '\\aleph', '\\beth', '\\square'] },
  { id: 'greek', list: cmdsOf(MATH_SYMBOLS.GREEK) },
  { id: 'letterlike', list: ['\\mathbb{C}', '\\mathbb{H}', '\\mathbb{N}', '\\mathbb{P}', '\\mathbb{Q}', '\\mathbb{R}', '\\mathbb{Z}', '\\ell', '\\hbar', '\\Im', '\\Re', '\\wp', '\\aleph', '\\mho', '\\imath', '\\jmath', '\\mathcal{L}', '\\mathcal{F}', '\\mathfrak{g}', 'ℯ', '℃', '℉', 'Å'] },
  { id: 'operators', list: cmdsOf(MATH_SYMBOLS.BINOPS).concat(['\\sum', '\\prod', '\\coprod', '\\int', '\\iint', '\\oint', '\\bigcup', '\\bigcap', '\\bigoplus', '\\bigotimes']) },
  { id: 'arrows', list: Object.entries(MATH_SYMBOLS.RELS).filter(([, v]) => /[←-⇿⟵-⟿]/.test(v)).map(([k]) => `\\${k}`) },
  { id: 'relations', list: Object.entries(MATH_SYMBOLS.RELS).filter(([, v]) => !/[←-⇿⟵-⟿]/.test(v)).map(([k]) => `\\${k}`) },
  { id: 'geometry', list: ['\\angle', '\\measuredangle', '∢', '∟', '⊾', '⊿', '\\perp', '\\parallel', '\\nparallel', '\\mid', '\\nmid', '\\triangle', '\\square', '\\Box', '\\Diamond', '\\bigcirc', '\\cong', '\\sim', '\\simeq', '∶', '∷', '\\degree', '′', '″'] },
];

/** LaTeX for a preview: empty groups show as dotted boxes. */
export function previewTex(tex) { return String(tex).replace(/\{\}/g, '{⬚}').replace(/\[\]/g, '[⬚]'); }
export function mathPreviewHtml(tex, { display = true, size = 16 } = {}) {
  return `<span class="eq-prev" style="font-size:${size}px;font-family:'Cambria Math','STIX Two Math','Latin Modern Math',math,serif">${latexToMathML(previewTex(tex), { display }).replace('<math ', '<math style="font-family:inherit;margin:0" ')}</span>`;
}

/** Insert a template into a textarea at the caret; the caret goes into the first empty group. */
export function insertTemplate(ta, tex) {
  const s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? s;
  const selected = ta.value.slice(s, e);
  let ins = tex;
  // a selection fills the first placeholder
  if (selected && ins.includes('{}')) ins = ins.replace('{}', `{${selected}}`);
  const needsSpace = /\\[a-zA-Z]+$/.test(ta.value.slice(0, s)) && /^[a-zA-Z]/.test(ins);
  if (needsSpace) ins = ` ${ins}`;
  ta.setRangeText(ins, s, e, 'end');
  const hole = ins.indexOf('{}');
  if (hole >= 0) { const p = s + hole + 1; ta.setSelectionRange(p, p); }
  ta.focus();
  ta.dispatchEvent(new Event('input'));
}

function galleryPopover(anchor, items, onPick, cols = 4) {
  const grid = h('div', { class: 'eq-gallery', style: `grid-template-columns:repeat(${cols}, 1fr)` });
  for (const it of items) {
    const b = h('button', { type: 'button', class: 'eq-cell', title: it.tex, html: mathPreviewHtml(it.tex, { size: 15 }) });
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => { pop.close(); onPick(it.tex); });
    grid.appendChild(b);
  }
  const pop = popover(anchor, h('div', { style: 'padding:6px;max-width:460px;max-height:420px;overflow:auto' }, grid));
  return pop;
}

/** The row of structure buttons (dialog and inspector). onPick(tex). */
export function structureBar(onPick, { compact = false } = {}) {
  const bar = h('div', { class: `eq-structs${compact ? ' compact' : ''}` });
  for (const g of EQ_GALLERIES) {
    const b = h('button', { type: 'button', class: 'eq-struct', title: t(`eq.g.${g.id}`), html: `${icon(g.icon)}${compact ? '' : `<span>${t(`eq.g.${g.id}`)}</span>`}` });
    b.dataset.gallery = g.id;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => galleryPopover(b, g.items, onPick, g.id === 'matrix' || g.id === 'bracket' ? 4 : 4));
    bar.appendChild(b);
  }
  const bi = h('button', { type: 'button', class: 'eq-struct', title: t('eq.g.builtin'), html: `${icon('eqBuiltin')}${compact ? '' : `<span>${t('eq.g.builtin')}</span>`}` });
  bi.dataset.gallery = 'builtin';
  bi.addEventListener('mousedown', (e) => e.preventDefault());
  bi.addEventListener('click', () => {
    const list = h('div', { class: 'eq-builtin-list' });
    for (const b of BUILTIN_EQUATIONS) {
      const it = h('button', { type: 'button', class: 'eq-builtin', html: `<span class="eq-bi-name">${t(`eq.b.${b.id}`)}</span>${mathPreviewHtml(b.tex, { size: 15 })}` });
      it.dataset.builtin = b.id;
      it.addEventListener('click', () => { pop.close(); onPick(b.tex, true); });
      list.appendChild(it);
    }
    const pop = popover(bi, h('div', { style: 'padding:6px;width:440px;max-height:460px;overflow:auto' }, list));
  });
  bar.appendChild(bi);
  return bar;
}

function symbolPalette(onPick) {
  const wrap = h('div', { class: 'eq-symbols' });
  const tabs = h('div', { class: 'eq-sym-tabs' });
  const grid = h('div', { class: 'eq-sym-grid' });
  const show = (g) => {
    tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.g === g.id));
    grid.innerHTML = '';
    for (const s of g.list) {
      const b = h('button', { type: 'button', class: 'eq-sym', title: s, html: mathPreviewHtml(s, { display: false, size: 15 }) });
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => onPick(s));
      grid.appendChild(b);
    }
  };
  for (const g of EQ_SYMBOLS) {
    const b = h('button', { type: 'button', class: 'ibtn', html: `${icon('symbol')}<span>${t(`eq.s.${g.id}`)}</span>` });
    b.dataset.g = g.id;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => show(g));
    tabs.appendChild(b);
  }
  wrap.append(tabs, grid);
  show(EQ_SYMBOLS[0]);
  return wrap;
}

/** Size of an equation's MathML at a font size (px), measured off-screen. */
export function measureEquation(latex, fontSize = 28, display = true) {
  const box = document.createElement('div');
  box.style.cssText = `position:absolute;left:-10000px;top:0;visibility:hidden;white-space:nowrap;font-size:${fontSize}pt;line-height:1.2;font-family:'Cambria Math','STIX Two Math','Latin Modern Math',math,serif`;
  box.innerHTML = latexToMathML(latex, { display }).replace('<math ', '<math style="font-family:inherit;margin:0;display:inline-block" ');
  document.body.appendChild(box);
  const r = box.getBoundingClientRect();
  box.remove();
  return { w: Math.ceil(r.width), h: Math.ceil(r.height) };
}
function fitBox(el) {
  const m = measureEquation(el.latex, el.fontSize, el.display !== false);
  const w = Math.max(60, m.w + 24), hh = Math.max(30, m.h + 16);
  const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
  el.w = w; el.h = hh; el.x = Math.round(cx - w / 2); el.y = Math.round(cy - hh / 2);
}

/** Insert a new equation element. */
export function insertEquation(latex, opts = {}) {
  const d = store.doc;
  const el = makeElement('equation', { latex, fontSize: opts.fontSize || 28, color: opts.color || 'theme:text', display: opts.display !== false, align: opts.align || 'center', name: t('cmd.equation'), x: d.size.w / 2 - 210, y: d.size.h / 2 - 45, ...(opts.format === 'linear' ? { format: 'linear' } : {}) });   // format: package textmore
  try { fitBox(el); } catch { /* no layout */ }
  return ops.insertElement(el, { label: t('cmd.equation') });
}
export function updateEquation(id, patch, label = t('cmd.equation'), mergeKey) {
  ops.updateEl(id, label, (x) => { Object.assign(x, patch); if (patch.latex !== undefined || patch.fontSize !== undefined || patch.display !== undefined) { try { fitBox(x); } catch { /* */ } } }, mergeKey);
}

/** The equation editor dialog. el: an equation element to edit (else a new one is inserted). */
export function openEquationEditor(el = null, initial = null, xopts = {}) {   // xopts.onDone(latex): package textmore (inline equations in text)
  const st = { latex: el ? el.latex : (initial ?? ''), fontSize: el?.fontSize || 28, color: el?.color || 'theme:text', display: el ? el.display !== false : true, align: el?.align || 'center', input: settings.get('eqInput') === 'unicode' ? 'unicode' : 'latex', format: el?.format === 'linear' ? 'linear' : 'professional' };   // input / format: package textmore
  const ta = h('textarea', { class: 'dlg-text eq-input', spellcheck: 'false', placeholder: 'x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}' });
  ta.value = st.input === 'unicode' ? latexToUnicodeMath(st.latex) : st.latex;   // package textmore
  const preview = h('div', { class: 'eq-preview' });
  const err = h('div', { class: 'dlg-hint eq-status' });
  const draw = () => {
    st.latex = st.input === 'unicode' ? unicodeMathToLatex(ta.value) : ta.value;   // package textmore: UnicodeMath (Linear) input
    const color = st.color.startsWith('theme:') ? store.doc.theme.colors[st.color.slice(6)] : st.color;
    preview.style.color = color;
    // the preview sits on the slide's own background colour, so theme text colours stay readable
    // (a white box made light text on dark themes invisible)
    const bg = store.doc?.theme?.colors?.bg;
    preview.style.background = /^#[0-9a-f]{6}/i.test(bg || '') ? bg : '#fff';
    preview.innerHTML = st.latex.trim() ? mathPreviewHtml(st.latex, { display: st.display, size: Math.min(40, st.fontSize * 1.1) }) : `<span class="dlg-hint">${t('eq.empty')}</span>`;
    const unknown = preview.querySelectorAll('mtext[mathcolor]').length;
    err.textContent = unknown ? t('eq.unknownCmd', { n: unknown }) : '';
  };
  ta.addEventListener('input', draw);
  ta.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ctx.q('.dialog-footer button.primary')?.click(); } });
  const pick = (tex, replace) => { if (replace) { ta.value = tex; ta.dispatchEvent(new Event('input')); ta.focus(); } else insertTemplate(ta, tex); };
  const opts = h('div', { class: 'eq-opts' },
    h('label', { class: 'dlg-label', text: t('i.size') }), numField(st.fontSize, { min: 8, max: 200, unit: 'pt', width: 120, onChange: (v) => { st.fontSize = v; draw(); } }),
    h('label', { class: 'dlg-label', text: t('i.color') }), h('div', { style: 'width:130px' }, colorButton(st.color, (v) => { st.color = v || 'theme:text'; draw(); }, { allowNone: false })),
    seg([{ value: true, label: t('eq.display'), title: t('eq.displayHint') }, { value: false, label: t('eq.inline'), title: t('eq.inlineHint') }], st.display, (v) => { st.display = v; draw(); }),
    seg([{ value: 'left', icon: 'tAlignL', title: t('cmd.alignTextL') }, { value: 'center', icon: 'tAlignC', title: t('cmd.alignTextC') }, { value: 'right', icon: 'tAlignR', title: t('cmd.alignTextR') }], st.align, (v) => { st.align = v; }),
    // package textmore: the input format (LaTeX / UnicodeMath) and Professional / Linear display
    eqInputSeg(st, ta, draw), xopts.onDone ? null : eqFormatSeg(st));
  const body = h('div', { class: 'eq-editor' },
    structureBar(pick),
    h('div', { class: 'eq-label', text: t('eq.latex') }), ta,
    h('div', { class: 'eq-label', text: t('eq.preview') }), preview, err,
    opts,
    h('div', { class: 'eq-label', text: t('eq.symbols') }), symbolPalette((s) => insertTemplate(ta, s)));
  draw();
  const ctx = openDialog({ id: 'equation', title: t(el ? 'eq.editTitle' : 'eq.title'), icon: 'equation', size: 'l', body, focus: '.eq-input', buttons: [
    { label: t('eq.ink'), icon: 'inkEq', left: true, action: () => { ctx.close(); openInkEquation((tex) => openEquationEditor(el, tex)); return false; } },
    { label: t('btn.cancel'), value: null },
    { label: t(el ? 'btn.ok' : 'btn.insert'), primary: true, icon: 'equation', action: () => {
      if (!st.latex.trim()) { toast(t('eq.empty')); return false; }
      if (xopts.onDone) { xopts.onDone(st.latex); return true; }   // package textmore: an inline equation run
      if (el) updateEquation(el.id, { latex: st.latex, fontSize: st.fontSize, color: st.color, display: st.display, align: st.align, format: st.format });
      else insertEquation(st.latex, st);
      return true;
    } },
  ] });
  setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 80);
  return ctx;
}

/** Format panel section for a selected equation (the Equation ribbon). */
export function equationSection(e) {
  const ta = h('textarea', { class: 'dlg-text eq-input small', spellcheck: 'false' });
  ta.value = e.latex || '';
  let timer = null;
  ta.addEventListener('keydown', (ev) => ev.stopPropagation());
  ta.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => updateEquation(e.id, { latex: ta.value }, t('cmd.equation'), `eq-${e.id}`), 350); });
  const pick = (tex, replace) => { if (replace) { ta.value = tex; ta.dispatchEvent(new Event('input')); } else insertTemplate(ta, tex); };
  return section(t('cmd.equation'), 'equation',
    structureBar(pick, { compact: true }),
    ta,
    row(t('i.size'), numField(e.fontSize || 28, { min: 8, max: 200, unit: 'pt', onChange: (v) => updateEquation(e.id, { fontSize: v }) })),
    row(t('i.color'), colorButton(e.color || 'theme:text', (v) => updateEquation(e.id, { color: v || 'theme:text' }), { allowNone: false })),
    row(t('eq.style'), seg([{ value: true, label: t('eq.display') }, { value: false, label: t('eq.inline') }], e.display !== false, (v) => updateEquation(e.id, { display: v }))),
    row(t('cmd.textAlign'), seg([{ value: 'left', icon: 'tAlignL' }, { value: 'center', icon: 'tAlignC' }, { value: 'right', icon: 'tAlignR' }], e.align || 'center', (v) => updateEquation(e.id, { align: v }))),
    h('div', { class: 'ibtn-row', style: 'margin-top:6px' },
      ibtn('equation', t('eq.openEditor'), () => openEquationEditor(findElement(store.slide, e.id)?.el || e)),
      ibtn('inkEq', t('eq.ink'), () => openInkEquation((tex) => updateEquation(e.id, { latex: tex })))),
  );
}

// ── Ink Equation ──
const VISION_NAMES = /llava|bakllava|vision|moondream|minicpm-v|qwen2(\.5)?-?vl|gemma3|llama4|granite3\.2-vision|mistral-small3\.1|pixtral|cogvlm|internvl/i;
async function localAiInfo(url, model) {
  let buf = '';
  try {
    await aiHttp({ url: `${url}/api/show`, method: 'POST', headers: [['content-type', 'application/json']], body: JSON.stringify({ model, name: model }), onLine: (l) => { buf += `${l}\n`; } });
    return JSON.parse(buf);
  } catch { return null; }
}
async function localAiIsVision(url, model) {
  const info = await localAiInfo(url, model);
  if (info) {
    if (Array.isArray(info.capabilities)) return info.capabilities.includes('vision');
    if (info.projector_info || (info.details?.families || []).some((f) => /clip|mllama/i.test(f))) return true;
    if (Object.keys(info.model_info || {}).some((k) => /vision/.test(k))) return true;
    return false;
  }
  return VISION_NAMES.test(model);
}
/** Which model would read the picture: { provider, model } or throws a clear message. */
export async function inkModel() {
  const ai = settings.get('ai') || {};
  const provider = ai.provider || 'localAi';
  if (provider === 'claude') { if (!ai.claudeKey) throw new Error(t('eq.inkNoKey')); return { provider, model: ai.claudeModel || 'claude-opus-5-5' }; }
  if (provider === 'openai') return { provider, model: ai.openaiModel || 'gpt-4o-mini' };
  const url = String(ai.localAiUrl || 'http://localhost:11434').replace(/\/+$/, '');
  let models = [];
  let buf = '';
  try { await aiHttp({ url: `${url}/api/tags`, method: 'GET', onLine: (l) => { buf += `${l}\n`; } }); models = (JSON.parse(buf).models || []).map((m) => m.name); } catch (e) { throw new Error(t('eq.inkNoServer', { url, msg: String(e.message || e) })); }
  const chosen = ai.localAiModel || models[0];
  if (!chosen) throw new Error(t('eq.inkNoModel'));
  if (await localAiIsVision(url, chosen)) return { provider, model: chosen, url };
  // another installed model that can see
  for (const m of models) if (m !== chosen && await localAiIsVision(url, m)) return { provider, model: m, url, substituted: chosen };
  throw new Error(t('eq.inkNoVision', { model: chosen }));
}
const INK_PROMPT = 'This image is a handwritten mathematical expression. Transcribe it to LaTeX. Reply with the LaTeX only — no $ signs, no code fences, no explanation.';
export function cleanLatexAnswer(s) {
  let x = String(s || '').trim();
  x = x.replace(/^```(?:latex|tex)?\s*/i, '').replace(/```$/, '').trim();
  x = x.replace(/^\$\$?|\$\$?$/g, '').replace(/^\\\[|\\\]$/g, '').replace(/^\\\(|\\\)$/g, '').trim();
  const lines = x.split(/\r?\n/).filter((l) => l.trim());
  return (lines.length > 1 && lines.some((l) => /\\|[=^_]/.test(l)) ? lines.find((l) => /\\|[=^_]/.test(l)) : lines.join(' ')).trim();
}
/** Recognise a PNG (base64, no data: prefix) as LaTeX with the configured AI provider. */
export async function recognizeInk(b64, { signal, prompt = INK_PROMPT, clean = cleanLatexAnswer } = {}) {   // prompt / clean: package draw (Ink to Text)
  const m = await inkModel();
  const ai = settings.get('ai') || {};
  if (m.provider === 'localAi') {
    let text = '';
    const status = await aiHttp({ url: `${m.url}/api/chat`, method: 'POST', signal, headers: [['content-type', 'application/json']],
      body: JSON.stringify({ model: m.model, stream: true, options: { temperature: 0 }, messages: [{ role: 'user', content: prompt, images: [b64] }] }),
      onLine: (line) => { if (!line.trim()) return; try { const ev = JSON.parse(line); if (ev.error) throw new Error(ev.error); text += ev.message?.content || ''; } catch (e) { if (e.message && !/JSON/.test(e.message)) throw e; } } });
    if (status >= 400) throw new Error(`HTTP ${status}`);
    return { latex: clean(text), text, model: m.model, substituted: m.substituted };
  }
  const { chat } = await import('../ai/ai.js');
  const content = m.provider === 'claude'
    ? [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: b64 } }, { type: 'text', text: prompt }]
    : [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:image/png;base64,${b64}` } }];
  try {
    const text = await chat([{ role: 'user', content }], { signal, maxTokens: 1500 });
    return { latex: clean(text), text, model: m.model };
  } catch (e) {
    const msg = String(e.message || e);
    if (/image|vision|multimodal|content type|400/i.test(msg)) throw new Error(t('eq.inkModelRefused', { model: m.model || ai.openaiModel || '', msg }));
    throw e;
  }
}

/** The Ink Equation pad. onDone(latex). */
export function openInkEquation(onDone) {
  const W = 640, H = 260;
  const cv = h('canvas', { class: 'ink-pad', width: W, height: H });
  const g = cv.getContext('2d');
  const strokes = [];
  let cur = null;
  const paint = () => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#e5e7eb'; g.lineWidth = 1;
    for (let y = 40; y < H; y += 40) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(W, y + 0.5); g.stroke(); }
    g.strokeStyle = '#111827'; g.lineWidth = 3.2; g.lineCap = 'round'; g.lineJoin = 'round';
    for (const s of [...strokes, ...(cur ? [cur] : [])]) {
      g.beginPath();
      s.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      if (s.length === 1) g.lineTo(s[0][0] + 0.1, s[0][1]);
      g.stroke();
    }
  };
  const at = (e) => { const r = cv.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H]; };
  cv.addEventListener('pointerdown', (e) => { e.preventDefault(); cv.setPointerCapture(e.pointerId); cur = [at(e)]; paint(); });
  cv.addEventListener('pointermove', (e) => { if (!cur) return; cur.push(at(e)); paint(); });
  const end = () => { if (cur) { strokes.push(cur); cur = null; paint(); } };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  const out = h('textarea', { class: 'dlg-text eq-input small', spellcheck: 'false', placeholder: t('eq.inkResult') });
  out.addEventListener('keydown', (e) => e.stopPropagation());
  const prev = h('div', { class: 'eq-preview small' });
  const status = h('div', { class: 'dlg-hint ink-status', text: t('eq.inkHint') });
  const drawPrev = () => { prev.innerHTML = out.value.trim() ? mathPreviewHtml(out.value, { size: 22 }) : ''; };
  out.addEventListener('input', drawPrev);
  let busy = null;
  const recognize = async () => {
    if (!strokes.length) { status.textContent = t('eq.inkEmpty'); return; }
    busy?.abort();
    busy = new AbortController();
    status.textContent = t('eq.inkWorking');
    status.classList.remove('err');
    try {
      const b64 = cv.toDataURL('image/png').split(',')[1];
      const r = await recognizeInk(b64, { signal: busy.signal });
      out.value = r.latex;
      drawPrev();
      status.textContent = r.substituted ? t('eq.inkDoneOther', { model: r.model, other: r.substituted }) : t('eq.inkDone', { model: r.model });
    } catch (e) {
      if (busy?.signal.aborted) return;
      status.textContent = String(e.message || e);
      status.classList.add('err');
    }
  };
  const tools = h('div', { class: 'ibtn-row', style: 'margin:6px 0' },
    ibtn('undo', t('cmd.undo'), () => { strokes.pop(); paint(); }),
    ibtn('eraser', t('eq.inkClear'), () => { strokes.length = 0; paint(); out.value = ''; drawPrev(); }),
    ibtn('magic', t('eq.inkRecognize'), () => recognize(), { cls: 'primary' }));
  paint();
  const ctx = openDialog({ id: 'inkequation', title: t('eq.inkTitle'), icon: 'inkEq', size: 'l', body: h('div', { class: 'ink-body' }, cv, tools, status, h('div', { class: 'eq-label', text: t('eq.latex') }), out, prev), onClose: () => busy?.abort(), buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.insert'), primary: true, icon: 'equation', action: () => { const tex = out.value.trim(); if (!tex) { status.textContent = t('eq.inkEmpty'); return false; } onDone(tex); return true; } },
  ] });
  return ctx;
}
