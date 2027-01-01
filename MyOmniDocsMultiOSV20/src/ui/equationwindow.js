// Insert → Equation: an equation editor of its own that stays open beside the document (desktop: an OS
// window; browser: a panel that does not block the page). The equation is typed in one of four ways: the
// visual editor (boxes and slots typed into directly, ui/mathedit.js), TeX, the linear form (UnicodeMath,
// read by docscore's unimath.rs) or the HWP equation script (hwpeq.rs); the equation is kept as TeX. Two
// rows of tabs hold the structure templates and the symbol palettes, written at the cursor; ready-made equations, the user's
// favourites and the recently inserted ones are on the left; the equation is drawn as it is typed
// (docscore's own TeX → MathML). "Insert" puts it at the caret of the main window (or updates the
// equation being edited) and leaves the window open; "Close" closes it. "Write by hand" opens a pad
// (inkmath.js): what is written there is read as TeX into the source (Ink to math opens the window with it).
import { openDialog } from './dialog.js';
import { mathPad } from './inkmath.js';
import { escapeHtml } from './dom.js';
import { mathEditor, SYMBOL_GROUPS } from './mathedit.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import * as native from '../platform/native.js';

export const EQUATION_SIZE = { width: 980, height: 720 };
const MODE_KEY = 'myomnidocs.equationMode';
/** The ways an equation is typed, with their icons. */
export const INPUT_MODES = [['visual', 'woeqVisual'], ['tex', 'woeqTex'], ['linear', 'woeqLinear'], ['script', 'woeqScript']];
const FAVORITES_KEY = 'myomnidocs.equationFavorites';
const RECENT_KEY = 'myomnidocs.equationRecent';
const RECENT_SIZE = 20;

// The structure templates, by tab: '#' is where the cursor goes (the selection, if any, takes its place).
// Each tab has a glyph of its own beside its name.
const R = String.raw;
export const TOOL_GROUPS = [
  ['fraction', [R`\frac{#}{}`, R`\sfrac{#}{}`, R`{#}/{}`, R`\binom{#}{}`, R`\frac{dy}{dx}`, R`\frac{\partial #}{\partial x}`, R`\frac{\Delta y}{\Delta x}`, R`\frac{\pi}{2}`, R`\frac{1}{#}`]],
  ['script', [R`^{#}`, R`_{#}`, R`_{#}^{}`, R`{}_{#}^{}`, R`x^{2}`, R`x_{n}`, R`e^{-i\omega t}`, R`x_{i}^{2}`, R`{}_{n}C_{r}`]],
  ['radical', [R`\sqrt{#}`, R`\sqrt[]{#}`, R`\sqrt[3]{#}`, R`\sqrt[4]{#}`, R`\sqrt{a^2+b^2}`, R`\frac{-b\pm\sqrt{b^2-4ac}}{2a}`]],
  ['integral', [R`\int #`, R`\int_{}^{} #`, R`\iint #`, R`\iint_{} #`, R`\iiint #`, R`\iiint_{} #`, R`\oint #`, R`\oint_{} #`, R`\oiint_{} #`, R`\oiiint_{} #`, R`\int_{a}^{b} # \,dx`, R`\,d#`]],
  ['largeOp', [R`\sum #`, R`\sum_{#}^{}`, R`\sum_{#}`, R`\prod_{#}^{}`, R`\coprod_{#}^{}`, R`\bigcup_{#}^{}`, R`\bigcap_{#}^{}`, R`\bigvee_{#}`, R`\bigwedge_{#}`, R`\bigoplus_{#}`, R`\bigotimes_{#}`, R`\bigsqcup_{#}`, R`\sum_{i=1}^{n} #`, R`\prod_{k=1}^{n} #`]],
  ['bracket', [R`\left( # \right)`, R`\left[ # \right]`, R`\left\{ # \right\}`, R`\left\langle # \right\rangle`, R`\left| # \right|`, R`\left\| # \right\|`, R`\left\lfloor # \right\rfloor`, R`\left\lceil # \right\rceil`, R`\left[ # \right)`, R`\left( # \right]`, R`\left. # \right|`, R`\left\{ # \right.`, R`\left( \frac{#}{} \right)`]],
  ['function', [R`\sin #`, R`\cos #`, R`\tan #`, R`\cot #`, R`\sec #`, R`\csc #`, R`\arcsin #`, R`\arccos #`, R`\arctan #`, R`\sinh #`, R`\cosh #`, R`\tanh #`, R`\sin^{-1} #`, R`\sin^{2} #`, R`\exp #`, R`\det #`, R`\operatorname{#}`]],
  ['accent', [R`\hat{#}`, R`\check{#}`, R`\tilde{#}`, R`\acute{#}`, R`\grave{#}`, R`\dot{#}`, R`\ddot{#}`, R`\dddot{#}`, R`\bar{#}`, R`\vec{#}`, R`\overleftarrow{#}`, R`\overleftrightarrow{#}`, R`\breve{#}`, R`\mathring{#}`, R`\overline{#}`, R`\underline{#}`, R`\overbrace{#}`, R`\underbrace{#}`]],
  ['limitLog', [R`\lim_{#}`, R`\lim_{x \to \infty} #`, R`\lim_{n \to \infty} #`, R`\lim_{x \to 0} #`, R`\max_{#}`, R`\min_{#}`, R`\sup_{#}`, R`\inf_{#}`, R`\limsup_{#}`, R`\liminf_{#}`, R`\log_{#}`, R`\log #`, R`\ln #`, R`\lg #`]],
  ['operator', [R`\overset{#}{=}`, R`\overset{\text{def}}{=}`, R`\coloneqq`, R`\triangleq`, R`\overset{#}{\to}`, R`\underset{#}{\to}`, R`\xrightarrow{#}`, R`\xleftarrow{#}`, R`\xrightarrow[]{#}`, R`\xRightarrow{#}`, R`\xleftrightarrow{#}`, R`\overset{#}{}`, R`\underset{#}{}`, R`\overset{\Delta}{=}`]],
  ['matrix', [R`\begin{matrix} # & \\ & \end{matrix}`, R`\begin{pmatrix} # & \\ & \end{pmatrix}`, R`\begin{bmatrix} # & \\ & \end{bmatrix}`, R`\begin{vmatrix} # & \\ & \end{vmatrix}`, R`\begin{Vmatrix} # & \\ & \end{Vmatrix}`, R`\begin{Bmatrix} # & \\ & \end{Bmatrix}`,
    R`\begin{pmatrix} # & \end{pmatrix}`, R`\begin{pmatrix} # \\ \end{pmatrix}`, R`\begin{pmatrix} # & & \\ & & \\ & & \end{pmatrix}`, R`\begin{pmatrix} 1 & 0 \\ 0 & 1 \end{pmatrix}`,
    R`\begin{cases} # & \\ & \end{cases}`, R`\begin{aligned} # &= \\ &= \end{aligned}`, R`\cdots`, R`\vdots`, R`\ddots`]],
];
/** The glyph beside each tab's name. */
const TAB_GLYPHS = {
  fraction: '½', script: 'xⁿ', radical: '√', integral: '∫', largeOp: '∑', bracket: '( )', function: 'sin', accent: 'â', limitLog: 'lim', operator: '≝', matrix: '▦',
  greekLower: 'α', greekUpper: 'Ω', operators: '±', relations: '≤', arrows: '→', logic: '∀', sets: '∈', geometry: '∠', misc: '∞',
};
/** A matrix of `rows` × `cols` in an environment (pmatrix …). */
export const matrixTex = (env, rows, cols) => `\\begin{${env}}${Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => (!r && !c ? '#' : '')).join(' & ')).join(' \\\\ ')}\\end{${env}}`;

/** The ready-made equations (their names are equation.preset.<id>). */
export const PRESETS = [
  ['quadratic', R`x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}`],
  ['pythagoras', R`a^2 + b^2 = c^2`],
  ['euler', R`e^{i\pi} + 1 = 0`],
  ['massEnergy', R`E = mc^2`],
  ['circle', R`A = \pi r^2`],
  ['derivative', R`f'(x) = \lim_{h \to 0} \frac{f(x+h) - f(x)}{h}`],
  ['integral', R`\int_{a}^{b} f(x)\,dx = F(b) - F(a)`],
  ['gaussian', R`\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}`],
  ['sum', R`\sum_{k=1}^{n} k = \frac{n(n+1)}{2}`],
  ['geometric', R`\sum_{k=0}^{\infty} r^k = \frac{1}{1-r}`],
  ['binomial', R`(x+y)^n = \sum_{k=0}^{n} \binom{n}{k} x^{n-k} y^k`],
  ['taylor', R`e^x = \sum_{n=0}^{\infty} \frac{x^n}{n!}`],
  ['trig', R`\sin^2\theta + \cos^2\theta = 1`],
  ['normal', R`f(x) = \frac{1}{\sigma\sqrt{2\pi}} e^{-\frac{(x-\mu)^2}{2\sigma^2}}`],
  ['matrix', R`A = \begin{pmatrix} a & b \\ c & d \end{pmatrix}`],
  ['determinant', R`\det A = \begin{vmatrix} a & b \\ c & d \end{vmatrix} = ad - bc`],
  ['absolute', R`|x| = \begin{cases} x & x \ge 0 \\ -x & x < 0 \end{cases}`],
  ['limit', R`\lim_{x \to 0} \frac{\sin x}{x} = 1`],
  ['newton', R`\vec{F} = m\vec{a}`],
  ['schrodinger', R`i\hbar \frac{\partial}{\partial t} \Psi = \hat{H} \Psi`],
];

const loadList = (key) => {
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(key) ?? '[]');
    return Array.isArray(list) ? list.filter((s) => typeof s === 'string' && s.trim()) : [];
  } catch {
    return [];
  }
};
const saveList = (key, list) => { try { globalThis.localStorage?.setItem(key, JSON.stringify(list)); } catch { /* private mode */ } };
export const loadFavorites = () => loadList(FAVORITES_KEY);
export const loadRecent = () => loadList(RECENT_KEY);
export function pushRecent(tex) {
  const list = [tex, ...loadRecent().filter((s) => s !== tex)].slice(0, RECENT_SIZE);
  saveList(RECENT_KEY, list);
  return list;
}

/** The TeX a toolbar snippet puts in, with `selected` in the cursor's place: { text, caret } (caret: offset in text). */
export function applySnippet(snippet, selected = '') {
  const at = snippet.indexOf('#');
  if (at < 0) {
    // A symbol: a space after a command name so the next letter does not join it.
    const text = /\\[A-Za-z]+$/.test(snippet) ? `${snippet} ` : snippet;
    return { text: selected + text, caret: selected.length + text.length };
  }
  const text = snippet.slice(0, at) + selected + snippet.slice(at + 1);
  return { text, caret: at + selected.length };
}

/** How a toolbar button shows its snippet (an x in the cursor's place, a box in the empty slots). */
const sampleOf = (snippet) => snippet.replace('#', 'x').replace(/\{\}/g, '{\\Box}').replace(/& \\\\ &/g, '& \\Box \\\\ \\Box &');

/** MathML for `tex` (cached: the toolbar draws the same pieces over and over). */
const cache = new Map();
export async function mathml(tex, display = false) {
  const key = `${display ? 'D' : 'I'}${tex}`;
  if (!cache.has(key)) cache.set(key, native.core('texToMathml', { tex, display }).catch(() => ''));
  return cache.get(key);
}

/**
 * Draws the equation window. params: { tex, editing, pad (the handwriting pad open) }; host: { insert(tex) → Promise, listen(load) }
 * — load(tex, editing) when the main window sends another equation to edit. Resolves when closed.
 */
export function renderEquation(params = {}, host = {}, { modeless = true } = {}) {
  let tab = 'fraction';
  let inputMode = (() => { try { return INPUT_MODES.some(([m]) => m === localStorage.getItem(MODE_KEY)) ? localStorage.getItem(MODE_KEY) : 'visual'; } catch { return 'visual'; } })();
  let visual = null;
  let alt;
  // The TeX the linear or script text was made from (it is made again when the TeX changes elsewhere).
  let altTex = null;
  let altTimer = 0;
  let matrixSize = [2, 2];
  let side = 'presets';
  let editing = Boolean(params.editing);
  let favorites = loadFavorites();
  let recent = loadRecent();
  let timer = 0;
  let source;
  let box;
  let pad = null;
  /** The handwriting pad on or off: what it reads replaces the source. */
  const showPad = (on) => {
    if (Boolean(pad) === on) return;
    const button = box.querySelector('[data-eq-action="pad"]');
    button?.classList.toggle('on', on);
    button?.setAttribute('aria-pressed', String(on));
    box.querySelector('.eq-layout').classList.toggle('with-pad', on);
    if (!on) { pad.close(); pad = null; return; }
    pad = mathPad(box.querySelector('.eq-pad'), { onRead: (tex) => { source.value = tex; updateButtons(); preview(true); } });
    box.pad = pad;
  };

  const tabButton = (id) => `<button type="button" class="eq-tab ${id === tab ? 'on' : ''}" data-eq-tab="${id}" role="tab" aria-selected="${id === tab}" title="${escapeHtml(t(`woeq.group.${id}`))}"><span class="eq-tab-glyph" aria-hidden="true">${escapeHtml(TAB_GLYPHS[id] ?? '')}</span><span>${escapeHtml(t(`woeq.group.${id}`))}</span></button>`;
  const tabs = () => `<div class="eq-tab-row">${TOOL_GROUPS.map(([id]) => tabButton(id)).join('')}</div><div class="eq-tab-row">${SYMBOL_GROUPS.map(([id]) => tabButton(id)).join('')}</div>`;
  const symbols = () => SYMBOL_GROUPS.find(([id]) => id === tab)?.[1];
  const tools = () => {
    const list = symbols();
    if (list) return list.map(([tex, glyph], i) => `<button type="button" class="eq-tool eq-sym" data-eq-sym="${i}" title="${escapeHtml(tex)}">${escapeHtml(glyph)}</button>`).join('');
    const buttons = (TOOL_GROUPS.find(([id]) => id === tab)?.[1] ?? []).map((s, i) => `<button type="button" class="eq-tool" data-eq-tool="${i}" title="${escapeHtml(s.replace('#', '').trim())}"><span class="eq-tool-face" data-tex="${escapeHtml(sampleOf(s))}"></span></button>`).join('');
    // Matrices of any size.
    return tab !== 'matrix' ? buttons : `${buttons}<span class="eq-matrix-size">${icon('woeqMatrix')}<span>${escapeHtml(t('woeq.matrixSize'))}</span><input type="number" min="1" max="20" value="${matrixSize[0]}" data-eq-msize="0" aria-label="${escapeHtml(t('woeq.matrixRows'))}"/><span>×</span><input type="number" min="1" max="20" value="${matrixSize[1]}" data-eq-msize="1" aria-label="${escapeHtml(t('woeq.matrixCols'))}"/>${['pmatrix', 'bmatrix', 'vmatrix', 'matrix'].map((env) => `<button type="button" class="small-button" data-eq-matrix="${env}" title="${escapeHtml(t(`woeq.env.${env}`))}">${icon('woeqMatrix')}<span>${escapeHtml(t(`woeq.env.${env}`))}</span></button>`).join('')}</span>`;
  };
  const sideTabs = () => ['presets', 'favorites', 'recent'].map((id) => `<button type="button" class="eq-side-tab ${id === side ? 'on' : ''}" data-eq-side="${id}">${icon({ presets: 'equation', favorites: 'star', recent: 'history' }[id])}<span>${escapeHtml(t(`equation.${id}`))}</span></button>`).join('');
  const items = () => {
    const list = side === 'presets' ? PRESETS.map(([id, tex]) => [t(`equation.preset.${id}`), tex]) : (side === 'favorites' ? favorites : recent).map((tex) => ['', tex]);
    if (!list.length) return `<div class="panel-empty">${icon('info')}<span>${escapeHtml(t(side === 'favorites' ? 'equation.noFavorites' : 'equation.noRecent'))}</span></div>`;
    return list.map(([name, tex], i) => `<div class="eq-item" data-eq-item="${i}" title="${escapeHtml(tex)}" role="button" tabindex="0">
        ${name ? `<span class="eq-item-name">${escapeHtml(name)}</span>` : ''}
        <span class="eq-item-face" data-tex="${escapeHtml(tex)}"></span>
        ${side === 'presets' ? '' : `<button type="button" class="eq-item-remove" data-eq-remove="${i}" title="${escapeHtml(t('equation.remove'))}" aria-label="${escapeHtml(t('equation.remove'))}">${icon('close')}</button>`}
      </div>`).join('');
  };
  const itemTex = (i) => (side === 'presets' ? PRESETS[i]?.[1] : (side === 'favorites' ? favorites : recent)[i]);

  /** Fills every [data-tex] face under `el` with its MathML. */
  const faces = (el) => {
    for (const face of el.querySelectorAll('[data-tex]')) mathml(face.dataset.tex).then((m) => { if (face.isConnected) face.innerHTML = m; });
  };
  const draw = (parts) => {
    if (parts.includes('tabs')) box.querySelector('.eq-tabs').innerHTML = tabs();
    if (parts.includes('tools')) { box.querySelector('.eq-tools').innerHTML = tools(); faces(box.querySelector('.eq-tools')); }
    if (parts.includes('side')) {
      box.querySelector('.eq-side-tabs').innerHTML = sideTabs();
      box.querySelector('.eq-items').innerHTML = items();
      faces(box.querySelector('.eq-items'));
    }
  };
  const status = (kind, text) => {
    const el = box.querySelector('.eq-status');
    el.className = `eq-status ${kind}`;
    el.innerHTML = `${icon(kind === 'error' ? 'warning' : kind === 'done' ? 'check' : 'info')}<span>${escapeHtml(text)}</span>`;
  };
  const mode = () => {
    box.querySelector('.eq-mode').innerHTML = `${icon(editing ? 'edit' : 'plus')}<span>${escapeHtml(t(editing ? 'equation.editing' : 'equation.new'))}</span>`;
    const insert = box.querySelector('[data-dialog-button="insert"] span');
    if (insert) insert.textContent = t(editing ? 'equation.apply' : 'equation.insert');
  };
  /** Draws the equation as it is now (soon after typing stops). */
  const preview = (now = false) => {
    clearTimeout(timer);
    const run = async () => {
      const tex = source.value.trim();
      syncInputs(tex);
      const out = box.querySelector('.eq-preview');
      if (!tex) { out.innerHTML = `<span class="muted">${escapeHtml(t('equation.empty'))}</span>`; status('info', hint()); updateButtons(); return; }
      const m = await mathml(tex, true);
      if (source.value.trim() !== tex) return;
      out.innerHTML = m;
      const error = out.querySelector('.math-error');
      if (error) status('error', t('equation.error', { what: error.textContent }));
      else status('info', hint());
      updateButtons();
    };
    if (now) run(); else timer = setTimeout(run, 60);
  };
  const hint = () => (inputMode === 'tex' ? t('equation.hint') : t(`woeq.hint.${inputMode}`));
  /** The linear or script text of `tex`. */
  const altOf = async (tex) => {
    if (!tex) return '';
    const reply = await native.core(inputMode === 'linear' ? 'equationLinear' : 'equationScript', { tex }).catch(() => null);
    return reply?.[inputMode === 'linear' ? 'linear' : 'script'] ?? '';
  };
  /** The TeX of what is typed in the linear or script box. */
  const texOfAlt = async (text) => {
    if (!text.trim()) return '';
    const reply = await native.core(inputMode === 'linear' ? 'equationLinear' : 'equationScript', inputMode === 'linear' ? { linear: text } : { script: text }).catch(() => null);
    return reply?.tex ?? '';
  };
  /** The visual editor and the linear or script text follow the TeX when it changed elsewhere. */
  const syncInputs = (tex) => {
    if (inputMode === 'visual' && visual && visual.tex() !== tex) visual.set(tex);
    if ((inputMode === 'linear' || inputMode === 'script') && altTex !== tex) {
      altTex = tex;
      altOf(tex).then((text) => { if (altTex === tex && alt) alt.value = text; });
    }
  };
  /** The input box of the mode in use. */
  const focusInput = () => {
    if (inputMode === 'visual') visual?.focus();
    else if (inputMode === 'tex') { source.focus(); source.setSelectionRange(source.value.length, source.value.length); }
    else alt?.focus();
  };
  const setMode = (id) => {
    inputMode = id;
    try { localStorage.setItem(MODE_KEY, id); } catch { /* private mode */ }
    box.querySelector('.eq-layout').dataset.mode = id;
    for (const b of box.querySelectorAll('[data-eq-mode]')) { b.classList.toggle('on', b.dataset.eqMode === id); b.setAttribute('aria-selected', String(b.dataset.eqMode === id)); }
    alt.setAttribute('aria-label', t(`woeq.mode.${id}`));
    alt.placeholder = id === 'script' ? t('woeq.placeholder.script') : t('woeq.placeholder.linear');
    altTex = null;
    if (id === 'linear' || id === 'script') alt.value = '';
    preview(true);
    focusInput();
  };
  /** A template or a symbol (TeX, '#' where the cursor goes) at the cursor of the mode in use. */
  const put = async (snippet, symbol = false) => {
    if (inputMode === 'visual') { visual.insert(snippet); visual.focus(); return; }
    if (inputMode === 'tex') {
      const selected = source.value.slice(source.selectionStart, source.selectionEnd);
      // (A symbol's control word ends with a space, so that the next letter is not read into it.)
      const { text, caret } = applySnippet(symbol && /\\[a-zA-Z]+$/.test(snippet) ? `${snippet} ` : snippet, selected);
      type(text, caret);
      return;
    }
    // Linear and script: the template in that language, at the cursor.
    const piece = (await altOf(snippet.replace('#', symbol ? '' : '\\Box '))) || snippet.replace('#', '');
    const { selectionStart: a, selectionEnd: b, value } = alt;
    alt.value = `${value.slice(0, a)}${piece}${inputMode === 'script' ? ' ' : ''}${value.slice(b)}`;
    alt.focus();
    alt.setSelectionRange(a + piece.length + (inputMode === 'script' ? 1 : 0), a + piece.length + (inputMode === 'script' ? 1 : 0));
    altTyped(true);
  };
  /** The linear or script text typed: its TeX into the source. */
  const altTyped = (now = false) => {
    clearTimeout(altTimer);
    const run = async () => {
      const text = alt.value;
      const tex = await texOfAlt(text);
      if (alt.value !== text) return;
      altTex = tex;
      source.value = tex;
      preview(true);
    };
    if (now) run(); else altTimer = setTimeout(run, 150);
  };
  const updateButtons = () => {
    const empty = !source.value.trim();
    box.querySelector('[data-dialog-button="insert"]').disabled = empty;
    box.querySelector('[data-eq-action="favorite"]').disabled = empty;
    box.querySelector('[data-eq-action="copy"]').disabled = empty;
  };
  /** Puts `text` in place of the selection of the source; the cursor goes to `caret` in it. */
  const type = (text, caret = text.length) => {
    const { selectionStart: a, selectionEnd: b, value } = source;
    source.focus();
    source.value = value.slice(0, a) + text + value.slice(b);
    source.setSelectionRange(a + caret, a + caret);
    preview();
  };
  const load = (tex, isEditing, withPad = false) => {
    source.value = tex ?? '';
    editing = Boolean(isEditing);
    if (withPad) showPad(true);
    mode();
    altTex = null;
    if (visual) visual.set(source.value);
    preview(true);
    focusInput();
  };

  return openDialog({
    id: 'equation', title: t('equation.title'), icon: 'equation', width: EQUATION_SIZE.width, height: EQUATION_SIZE.height, className: 'equation-dialog', modeless,
    body: `<div class="eq-layout">
        <div class="eq-toolbar">
          <div class="eq-tabs" role="tablist">${tabs()}</div>
          <div class="eq-tools">${tools()}</div>
        </div>
        <aside class="eq-side">
          <div class="eq-side-tabs">${sideTabs()}</div>
          <div class="eq-items">${items()}</div>
        </aside>
        <section class="eq-main">
          <div class="eq-source-head"><span class="eq-mode"></span><span class="grow"></span>
            <button type="button" class="small-button" data-eq-action="favorite" title="${escapeHtml(t('equation.addFavorite'))}">${icon('star')}<span>${escapeHtml(t('equation.addFavorite'))}</span></button>
            <button type="button" class="small-button" data-eq-action="copy" title="${escapeHtml(t('equation.copy'))}">${icon('copy')}<span>${escapeHtml(t('equation.copy'))}</span></button>
            <button type="button" class="small-button" data-eq-action="clear" title="${escapeHtml(t('equation.clear'))}">${icon('trash')}<span>${escapeHtml(t('equation.clear'))}</span></button>
            <button type="button" class="small-button" data-eq-action="pad" aria-pressed="false" title="${escapeHtml(t('inkgap.padTip'))}">${icon('inkgapMath')}<span>${escapeHtml(t('inkgap.pad'))}</span></button>
          </div>
          <div class="eq-modes" role="tablist">${INPUT_MODES.map(([id, glyph]) => `<button type="button" data-eq-mode="${id}" role="tab" title="${escapeHtml(t(`woeq.modeTip.${id}`))}">${icon(glyph)}<span>${escapeHtml(t(`woeq.mode.${id}`))}</span></button>`).join('')}</div>
          <div class="eq-visual" data-eq-visual></div>
          <textarea class="eq-source" data-eq-source spellcheck="false" autocomplete="off" aria-label="${escapeHtml(t('form.tex'))}" placeholder="${escapeHtml(t('equation.placeholder'))}"></textarea>
          <textarea class="eq-alt" data-eq-alt spellcheck="false" autocomplete="off" aria-label="${escapeHtml(t('woeq.mode.linear'))}"></textarea>
          <div class="eq-pad"></div>
          <div class="eq-preview-title">${icon('equation')}<span>${escapeHtml(t('equation.preview'))}</span></div>
          <div class="eq-preview" aria-live="polite"></div>
          <p class="eq-status info"></p>
        </section>
      </div>`,
    buttons: [{ id: 'cancel', label: t('action.close'), icon: 'close' }, { id: 'insert', label: t('equation.insert'), icon: 'check', primary: true, tip: t('equation.insertTip') }],
    onMount: (el) => {
      box = el;
      source = box.querySelector('[data-eq-source]');
      source.setAttribute('autofocus', '');
      alt = box.querySelector('[data-eq-alt]');
      visual = mathEditor(box.querySelector('[data-eq-visual]'), { label: t('woeq.mode.visual'), onChange: (tex) => { source.value = tex; preview(); } });
      box.querySelector('.eq-layout').dataset.mode = inputMode;
      for (const b of box.querySelectorAll('[data-eq-mode]')) b.classList.toggle('on', b.dataset.eqMode === inputMode);
      alt.placeholder = inputMode === 'script' ? t('woeq.placeholder.script') : t('woeq.placeholder.linear');
      alt.addEventListener('input', () => altTyped());
      box.addEventListener('input', (event) => {
        const n = event.target.closest('[data-eq-msize]');
        if (n) matrixSize[Number(n.dataset.eqMsize)] = Math.max(1, Math.min(20, Math.round(Number(n.value)) || 1));
      });
      box.editor = { visual, setMode, mode: () => inputMode };
      faces(box.querySelector('.eq-tools'));
      faces(box.querySelector('.eq-items'));
      load(params.tex ?? '', editing, Boolean(params.pad));
      host.listen?.((tex, isEditing, withPad) => load(tex, isEditing, withPad));
      box.addEventListener('click', async (event) => {
        const target = event.target;
        const tabButton = target.closest('[data-eq-tab]');
        if (tabButton) { tab = tabButton.dataset.eqTab; draw(['tabs', 'tools']); return; }
        const tool = target.closest('[data-eq-tool]');
        if (tool) { await put(TOOL_GROUPS.find(([id]) => id === tab)[1][Number(tool.dataset.eqTool)]); return; }
        const symbolButton = target.closest('[data-eq-sym]');
        if (symbolButton) { await put(symbols()[Number(symbolButton.dataset.eqSym)][0], true); return; }
        const matrixButton = target.closest('[data-eq-matrix]');
        if (matrixButton) { await put(matrixTex(matrixButton.dataset.eqMatrix, ...matrixSize)); return; }
        const modeButton = target.closest('[data-eq-mode]');
        if (modeButton) { setMode(modeButton.dataset.eqMode); return; }
        const sideButton = target.closest('[data-eq-side]');
        if (sideButton) { side = sideButton.dataset.eqSide; draw(['side']); return; }
        const remove = target.closest('[data-eq-remove]');
        if (remove) {
          const i = Number(remove.dataset.eqRemove);
          if (side === 'favorites') { favorites.splice(i, 1); saveList(FAVORITES_KEY, favorites); } else { recent.splice(i, 1); saveList(RECENT_KEY, recent); }
          draw(['side']);
          return;
        }
        const item = target.closest('[data-eq-item]');
        if (item) {
          // A ready-made equation replaces what is there; with text selected it goes in its place.
          const tex = itemTex(Number(item.dataset.eqItem));
          if (inputMode === 'tex' && source.selectionStart !== source.selectionEnd) type(tex);
          else { source.value = tex; altTex = null; preview(true); focusInput(); }
          return;
        }
        const action = target.closest('[data-eq-action]')?.dataset.eqAction;
        const tex = source.value.trim();
        if (action === 'pad') showPad(!pad);
        else if (action === 'clear') { source.value = ''; pad?.clear(); altTex = null; preview(true); focusInput(); }
        else if (action === 'favorite' && tex) {
          favorites = [tex, ...favorites.filter((s) => s !== tex)];
          saveList(FAVORITES_KEY, favorites);
          side = 'favorites';
          draw(['side']);
          status('done', t('equation.favoriteAdded'));
        } else if (action === 'copy' && tex) {
          await native.clipboardWrite(tex).catch(() => {});
          status('done', t('equation.copied'));
        }
      });
      box.addEventListener('keydown', (event) => {
        // Ctrl+Enter inserts, from any of the input boxes.
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && event.target.matches('[data-eq-source], [data-eq-alt], .me-input')) { event.preventDefault(); box.querySelector('[data-dialog-button="insert"]').click(); return; }
        if (event.target !== source) return;
        // Tab goes to the next empty {} (as in an equation editor).
        if (event.key === 'Tab' && !event.shiftKey) {
          const next = source.value.indexOf('{}', source.selectionEnd);
          if (next >= 0) { event.preventDefault(); source.setSelectionRange(next + 1, next + 1); }
        }
      });
      source.addEventListener('input', () => preview());
      box.querySelector('.eq-items').addEventListener('keydown', (event) => {
        if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-eq-item]')) { event.preventDefault(); event.target.click(); }
      });
    },
    onButton: async (id) => {
      if (id !== 'insert') return true;
      const tex = source.value.trim();
      if (!tex) return false;
      await host.insert?.(tex, editing);
      recent = pushRecent(tex);
      if (side === 'recent') draw(['side']);
      status('done', t(editing ? 'equation.applied' : 'equation.inserted'));
      return false;
    },
  });
}
