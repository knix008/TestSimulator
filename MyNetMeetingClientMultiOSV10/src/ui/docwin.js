// The user's guide and the tutorial, each in a window of its own (helpwin.js): under the title row a tool
// row with the font size, the document's language and printing; on the left the document's structure (its
// headings as a tree that folds; the section being read is marked), on the right the document.
//
// The documents are the Markdown files of doc/ (UsersGuide[.en].md, Tutorial[.en].md). The window's own
// labels follow the language chosen for the document. Font size and language are remembered (mymeet.doc).
import { getLanguage, setLanguage, t } from '../i18n.js';
import { icon } from '../icons.js';
import { renderMarkdown } from '../markdown.js';
import { bindSteppers, stepperHtml } from '../stepper.js';
import { languageFlag } from '../flags.js';
import { escapeHtml as h } from './dom.js';
import { applyLook, bindTitleRow, desktop, onRefresh, openWindow, ready, titleRowHtml } from '../helpwin.js';
import { invoke } from '../platform/tauriapi.js';

export const DOCS = { guide: 'UsersGuide', tutorial: 'Tutorial' };
export const DOC_FONT = { min: 11, max: 24, def: 15 };
const VIEW_KEY = 'mymeet.doc';

export function loadView() {
  let view = {};
  try { view = JSON.parse(globalThis.localStorage?.getItem(VIEW_KEY) ?? '{}') ?? {}; } catch { view = {}; }
  const fontSize = Math.min(DOC_FONT.max, Math.max(DOC_FONT.min, Math.round(Number(view.fontSize) || DOC_FONT.def)));
  return { fontSize, lang: view.lang === 'ko' || view.lang === 'en' ? view.lang : null };
}

function storeView(view) {
  try { globalThis.localStorage?.setItem(VIEW_KEY, JSON.stringify(view)); } catch { /* not kept */ }
}

/** A document of doc/ as HTML: { html, ok }. Pictures and links are resolved against doc/. */
export async function loadDocument(name, lang) {
  const docs = new URL('../../doc/', import.meta.url);
  const base = docs.href;
  try {
    const response = await fetch(new URL(`${name}${lang === 'en' ? '.en' : ''}.md`, docs));
    if (!response.ok) return { html: '', ok: false };
    return { html: renderMarkdown(await response.text(), base), ok: true };
  } catch {
    return { html: '', ok: false };
  }
}

/** The headings of a rendered document as a tree: [{ id, text, level, children }] (h1 … h3). */
export function outline(article) {
  const roots = [];
  const stack = [];
  for (const heading of article.querySelectorAll('h1, h2, h3')) {
    const level = Number(heading.tagName[1]);
    const node = { id: heading.id, text: heading.textContent.trim(), level, children: [] };
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    if (stack.length) stack[stack.length - 1].children.push(node); else roots.push(node);
    stack.push(node);
  }
  return roots;
}

function treeHtml(nodes, depth = 0) {
  return `<ul class="dw-tree" role="${depth ? 'group' : 'tree'}">${nodes.map((node) => `<li class="dw-node lvl-${node.level}" role="treeitem" aria-expanded="${node.children.length ? 'true' : 'false'}">
    <div class="dw-row" data-target="${h(node.id)}" style="--depth:${depth}" title="${h(node.text)}">
      ${node.children.length ? `<button class="dw-fold" data-fold title="${h(t('doc.fold'))}" aria-label="${h(t('doc.fold'))}">${icon('caretDown')}</button>` : '<span class="dw-fold-space"></span>'}
      <span class="dw-label">${h(node.text)}</span></div>
    ${node.children.length ? treeHtml(node.children, depth + 1) : ''}</li>`).join('')}</ul>`;
}

/** Draws the window of `kind` (guide | tutorial) in `root`. */
export function mountDocWindow(root, kind) {
  const name = DOCS[kind];
  let view = loadView();
  let first = true;
  const docLang = () => view.lang ?? getLanguage();

  const draw = async () => {
    applyLook();
    const lang = docLang();
    setLanguage(lang);
    const title = t(`doc.${name}`);
    document.title = title;
    const scroll = root.querySelector('.dw-article')?.scrollTop ?? 0;
    const doc = await loadDocument(name, lang);
    root.innerHTML = `<div class="hw-frame hw-doc">
      ${titleRowHtml(title, kind === 'tutorial' ? 'tutorialDoc' : 'userGuide', { minimize: true, maximize: true })}
      <div class="dw-tools" role="toolbar">
        <button class="dw-tool" data-doc="toc" aria-pressed="true" title="${h(t('doc.contentsTip'))}">${icon('list')}<span>${h(t('doc.contents'))}</span></button>
        <span class="grow" aria-hidden="true"></span>
        <label class="dw-field" title="${h(t('doc.fontSizeTip'))}">${icon('font')}<span>${h(t('doc.fontSize'))}</span>
          ${stepperHtml({ key: 'fontSize', value: view.fontSize, min: DOC_FONT.min, max: DOC_FONT.max, unit: 'px', label: t('doc.fontSize') })}</label>
        <span class="tool-sep" aria-hidden="true"></span>
        <div class="dw-field" title="${h(t('doc.languageTip'))}">${icon('globe')}<span>${h(t('doc.language'))}</span>
          <div class="segmented" role="radiogroup">${['ko', 'en'].map((l) => `<button class="segment ${l === lang ? 'active' : ''}" data-doc-lang="${l}" role="radio" aria-checked="${l === lang}">${languageFlag(l)}<span>${l === 'ko' ? '한국어' : 'English'}</span></button>`).join('')}</div></div>
        <span class="tool-sep" aria-hidden="true"></span>
        <button class="dw-tool primary" data-doc="print" title="${h(t('doc.printTip'))}">${icon('print')}<span>${h(t('doc.print'))}</span></button>
      </div>
      <div class="dw-body">
        <nav class="dw-toc" aria-label="${h(t('doc.contents'))}"><div class="dw-toc-head">${icon('list')}<span>${h(t('doc.contents'))}</span></div><div class="dw-toc-tree"></div></nav>
        <div class="dw-split" aria-hidden="true"></div>
        <div class="dw-article"><article class="doc-view markdown" style="font-size:${view.fontSize}px">${doc.ok ? doc.html : `<p>${h(t('doc.missing'))}</p>`}</article></div>
      </div></div>`;
    const article = root.querySelector('.doc-view');
    root.querySelector('.dw-toc-tree').innerHTML = treeHtml(outline(article));
    root.querySelector('.dw-article').scrollTop = scroll;
    markCurrent();
    // On a phone the contents and the text take turns: the text first.
    if (narrow()) showContents(false);
    if (first) { first = false; requestAnimationFrame(() => ready()); }
  };

  const narrow = () => Boolean(globalThis.matchMedia?.('(max-width: 820px)').matches);
  const showContents = (shown) => {
    root.querySelector('[data-doc="toc"]')?.setAttribute('aria-pressed', String(shown));
    root.querySelector('.hw-doc')?.classList.toggle('no-toc', !shown);
  };

  const goTo = (id) => {
    const target = id && root.querySelector(`.doc-view [id="${CSS.escape(id)}"]`);
    if (!target) return;
    const scroller = root.querySelector('.dw-article');
    scroller.scrollTo({ top: target.offsetTop - 8, behavior: 'smooth' });
  };

  // The section being read: the last heading above the top third of the view.
  function markCurrent() {
    const scroller = root.querySelector('.dw-article');
    if (!scroller) return;
    const line = scroller.scrollTop + scroller.clientHeight / 3;
    let current = null;
    for (const heading of root.querySelectorAll('.doc-view h1, .doc-view h2, .doc-view h3')) {
      if (heading.offsetTop <= line) current = heading.id; else break;
    }
    for (const row of root.querySelectorAll('.dw-row')) row.classList.toggle('current', row.dataset.target === current);
    root.querySelector('.dw-row.current')?.scrollIntoView({ block: 'nearest' });
  }

  root.addEventListener('scroll', (event) => { if (event.target.classList?.contains('dw-article')) markCurrent(); }, true);
  root.addEventListener('click', (event) => {
    const fold = event.target.closest('[data-fold]');
    if (fold) {
      const node = fold.closest('.dw-node');
      const open = node.getAttribute('aria-expanded') !== 'true';
      node.setAttribute('aria-expanded', String(open));
      fold.innerHTML = icon(open ? 'caretDown' : 'caretRight');
      return;
    }
    const row = event.target.closest('.dw-row');
    if (row) { if (narrow()) showContents(false); goTo(row.dataset.target); return; }
    const lang = event.target.closest('[data-doc-lang]');
    if (lang && lang.dataset.docLang !== docLang()) {
      view = { ...view, lang: lang.dataset.docLang };
      storeView(view);
      root.querySelector('.dw-article').scrollTop = 0;
      draw();
      return;
    }
    const tool = event.target.closest('[data-doc]');
    if (tool?.dataset.doc === 'toc') {
      showContents(tool.getAttribute('aria-pressed') !== 'true');
      return;
    }
    if (tool?.dataset.doc === 'print') {
      openWindow('print', { doc: kind, lang: docLang(), fontSize: view.fontSize }, { title: `${t('print.title')} — ${t(`doc.${name}`)}`, owner: `win-${kind}` })
        .catch((error) => console.error(error));
      return;
    }
    const anchor = event.target.closest('a[data-anchor]');
    if (anchor) { event.preventDefault(); goTo(anchor.dataset.anchor); return; }
    const link = event.target.closest('a[href^="http"]');
    if (link && desktop()) { event.preventDefault(); invoke('open_url', { url: link.href }).catch(() => {}); }
  });
  bindSteppers(root, (key, value) => {
    if (key !== 'fontSize') return;
    view = { ...view, fontSize: value };
    storeView(view);
    const article = root.querySelector('.doc-view');
    article.style.fontSize = `${value}px`;
    markCurrent();
  });
  addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && (event.key === '+' || event.key === '=' || event.key === '-')) {
      event.preventDefault();
      root.querySelector(`.dw-tools .stepper-button[data-step-dir="${event.key === '-' ? -1 : 1}"]`)?.click();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
      event.preventDefault();
      root.querySelector('[data-doc="print"]')?.click();
    }
  });
  bindTitleRow(root, { maximize: true });
  onRefresh(kind, () => { view = loadView(); draw(); });
  draw();
}
