// Insert → Equation: a LaTeX editor of its own that stays open beside the document (desktop: an OS
// window; browser: a panel that does not block the page). A toolbar of structures, Greek letters,
// operators, relations and arrows writes the TeX at the cursor; ready-made equations, the user's
// favourites and the recently inserted ones are on the left; the equation is drawn as it is typed
// (docscore's own TeX → MathML). "Insert" puts it at the caret of the main window (or updates the
// equation being edited) and leaves the window open; "Close" closes it.
import { openDialog } from './dialog.js';
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import * as native from '../platform/native.js';

export const EQUATION_SIZE = { width: 860, height: 620 };
const FAVORITES_KEY = 'myomnidocs.equationFavorites';
const RECENT_KEY = 'myomnidocs.equationRecent';
const RECENT_SIZE = 20;

// '#' is where the cursor goes (the selected text, if any, takes its place).
const R = String.raw;
export const TOOL_GROUPS = [
  ['structures', [
    R`\frac{#}{}`, R`^{#}`, R`_{#}`, R`_{#}^{}`, R`\sqrt{#}`, R`\sqrt[3]{#}`, R`\binom{#}{}`,
    R`\left( # \right)`, R`\left[ # \right]`, R`\left\{ # \right\}`, R`\left| # \right|`, R`\left\| # \right\|`,
    R`\vec{#}`, R`\hat{#}`, R`\bar{#}`, R`\dot{#}`, R`\ddot{#}`, R`\tilde{#}`, R`\overline{#}`, R`\underline{#}`,
    R`\overbrace{#}`, R`\underbrace{#}`, R`\text{#}`, R`\mathbf{#}`, R`\mathbb{#}`, R`\mathcal{#}`,
  ]],
  ['bigOperators', [
    R`\sum_{i=1}^{n} #`, R`\prod_{i=1}^{n} #`, R`\int_{a}^{b} # \,dx`, R`\iint_{D} # \,dA`, R`\oint_{C} #`,
    R`\lim_{x \to 0} #`, R`\max_{x} #`, R`\min_{x} #`, R`\bigcup_{i} #`, R`\bigcap_{i} #`,
    R`\frac{d}{dx} #`, R`\frac{\partial #}{\partial x}`, R`\nabla #`, R`\log_{#}`, R`\ln #`, R`\sin #`, R`\cos #`, R`\tan #`, R`e^{#}`,
  ]],
  ['matrices', [
    R`\begin{pmatrix} # & \\ & \end{pmatrix}`, R`\begin{bmatrix} # & \\ & \end{bmatrix}`, R`\begin{vmatrix} # & \\ & \end{vmatrix}`,
    R`\begin{pmatrix} # & & \\ & & \\ & & \end{pmatrix}`, R`\begin{pmatrix} # \\ \\ \end{pmatrix}`,
    R`\begin{cases} # & \text{if } \\ & \text{otherwise} \end{cases}`, R`\begin{aligned} # &= \\ &= \end{aligned}`,
  ]],
  ['greek', [
    R`\alpha`, R`\beta`, R`\gamma`, R`\delta`, R`\epsilon`, R`\varepsilon`, R`\zeta`, R`\eta`, R`\theta`, R`\vartheta`,
    R`\iota`, R`\kappa`, R`\lambda`, R`\mu`, R`\nu`, R`\xi`, R`\pi`, R`\rho`, R`\sigma`, R`\tau`, R`\upsilon`, R`\phi`,
    R`\varphi`, R`\chi`, R`\psi`, R`\omega`, R`\Gamma`, R`\Delta`, R`\Theta`, R`\Lambda`, R`\Xi`, R`\Pi`, R`\Sigma`,
    R`\Phi`, R`\Psi`, R`\Omega`,
  ]],
  ['operators', [
    R`+`, R`-`, R`\pm`, R`\mp`, R`\times`, R`\div`, R`\cdot`, R`\ast`, R`\circ`, R`\bullet`, R`\oplus`, R`\otimes`,
    R`\cup`, R`\cap`, R`\setminus`, R`\wedge`, R`\vee`, R`\neg`, R`\partial`, R`\nabla`, R`\infty`, R`\emptyset`,
    R`\forall`, R`\exists`, R`\angle`, R`\triangle`, R`\degree`, R`\prime`, R`\ldots`, R`\cdots`, R`\vdots`, R`\ddots`,
    R`\mathbb{R}`, R`\mathbb{N}`, R`\mathbb{Z}`, R`\mathbb{Q}`, R`\mathbb{C}`, R`\hbar`, R`\ell`,
  ]],
  ['relations', [
    R`=`, R`\neq`, R`<`, R`>`, R`\le`, R`\ge`, R`\ll`, R`\gg`, R`\approx`, R`\equiv`, R`\sim`, R`\simeq`, R`\cong`,
    R`\propto`, R`\in`, R`\notin`, R`\ni`, R`\subset`, R`\supset`, R`\subseteq`, R`\supseteq`, R`\parallel`, R`\perp`, R`\mid`,
  ]],
  ['arrows', [
    R`\to`, R`\leftarrow`, R`\leftrightarrow`, R`\Rightarrow`, R`\Leftarrow`, R`\Leftrightarrow`, R`\mapsto`,
    R`\uparrow`, R`\downarrow`, R`\updownarrow`, R`\longrightarrow`, R`\Longrightarrow`, R`\iff`, R`\implies`,
    R`\nearrow`, R`\searrow`, R`\rightleftharpoons`,
  ]],
];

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
 * Draws the equation window. params: { tex, editing }; host: { insert(tex) → Promise, listen(load) }
 * — load(tex, editing) when the main window sends another equation to edit. Resolves when closed.
 */
export function renderEquation(params = {}, host = {}, { modeless = true } = {}) {
  let tab = 'structures';
  let side = 'presets';
  let editing = Boolean(params.editing);
  let favorites = loadFavorites();
  let recent = loadRecent();
  let timer = 0;
  let source;
  let box;

  const tabs = () => TOOL_GROUPS.map(([id]) => `<button type="button" class="eq-tab ${id === tab ? 'on' : ''}" data-eq-tab="${id}" role="tab" aria-selected="${id === tab}">${escapeHtml(t(`equation.group.${id}`))}</button>`).join('');
  const tools = () => (TOOL_GROUPS.find(([id]) => id === tab)?.[1] ?? []).map((s, i) => `<button type="button" class="eq-tool" data-eq-tool="${i}" title="${escapeHtml(s.replace('#', '').trim())}"><span class="eq-tool-face" data-tex="${escapeHtml(sampleOf(s))}"></span></button>`).join('');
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
      const out = box.querySelector('.eq-preview');
      if (!tex) { out.innerHTML = `<span class="muted">${escapeHtml(t('equation.empty'))}</span>`; status('info', t('equation.hint')); updateButtons(); return; }
      const m = await mathml(tex, true);
      if (source.value.trim() !== tex) return;
      out.innerHTML = m;
      const error = out.querySelector('.math-error');
      if (error) status('error', t('equation.error', { what: error.textContent }));
      else status('info', t('equation.hint'));
      updateButtons();
    };
    if (now) run(); else timer = setTimeout(run, 60);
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
  const load = (tex, isEditing) => {
    source.value = tex ?? '';
    editing = Boolean(isEditing);
    mode();
    source.focus();
    source.setSelectionRange(source.value.length, source.value.length);
    preview(true);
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
          </div>
          <textarea class="eq-source" data-eq-source spellcheck="false" autocomplete="off" aria-label="${escapeHtml(t('form.tex'))}" placeholder="${escapeHtml(t('equation.placeholder'))}"></textarea>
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
      faces(box.querySelector('.eq-tools'));
      faces(box.querySelector('.eq-items'));
      load(params.tex ?? '', editing);
      host.listen?.((tex, isEditing) => load(tex, isEditing));
      box.addEventListener('click', async (event) => {
        const target = event.target;
        const tabButton = target.closest('[data-eq-tab]');
        if (tabButton) { tab = tabButton.dataset.eqTab; draw(['tabs', 'tools']); return; }
        const tool = target.closest('[data-eq-tool]');
        if (tool) {
          const snippet = TOOL_GROUPS.find(([id]) => id === tab)[1][Number(tool.dataset.eqTool)];
          const selected = source.value.slice(source.selectionStart, source.selectionEnd);
          const { text, caret } = applySnippet(snippet, selected);
          type(text, caret);
          return;
        }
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
          if (source.selectionStart !== source.selectionEnd) type(tex);
          else { source.value = tex; source.focus(); source.setSelectionRange(tex.length, tex.length); preview(true); }
          return;
        }
        const action = target.closest('[data-eq-action]')?.dataset.eqAction;
        const tex = source.value.trim();
        if (action === 'clear') { source.value = ''; source.focus(); preview(true); }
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
        if (event.target !== source) return;
        // Ctrl+Enter inserts; Tab goes to the next empty {} (as in an equation editor).
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); box.querySelector('[data-dialog-button="insert"]').click(); }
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
