// Document windows: the user's guide and the tutorial document, each in a
// window of its own (as in MyUMLMaker).
//
// Desktop: an OS window labelled "doc-guide" / "doc-tutorial" (lib.rs
// open_doc_window) with the system title bar; choosing the document again
// brings its window back. Web: a browser tab at index.html?viewer=<kind>.
//
// The page (doc/*.html with its pictures) is shown in a frame under a bar with
// the chapters, the text size (− 100 % +), the document language (flags), Print
// and "open in browser". Print opens MyCAD's own print window (printer, paper,
// preview) for this document — never the browser's print dialog.
import { getCurrentWindow } from '@tauri-apps/api/window';
import { chapterEntries, currentChapter, DOC_KINDS, docFile, isDocKind, stepZoom } from './domain/helpdocs.js';
import { loadSettings, STORAGE_KEY } from './domain/settings.js';
import { languageFlag } from './flags.js';
import { setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import * as native from './platform/native.js';
import { applyFont, applyTheme, resolveTheme } from './themes.js';

const params = new URLSearchParams(location.search);
const desktop = native.isDesktop();
/** An OS window of its own (desktop, label doc-<kind>), not a browser tab. */
const osWindow = desktop && !params.has('viewer');
const appWindow = osWindow ? getCurrentWindow() : null;
const requested = params.get('viewer') ?? (appWindow?.label ?? '').replace(/^doc-/, '');
const kind = isDocKind(requested) ? requested : 'guide';
const info = DOC_KINDS[kind];
const root = document.querySelector('#app');
const ZOOM_KEY = 'mycad.viewer.zoom';

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const storageGet = (key) => { try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; } };
const storageSet = (key, value) => { try { globalThis.localStorage?.setItem(key, value); } catch { /* not kept */ } };

let settings = loadSettings(globalThis.localStorage);
const state = {
  lang: params.get('lang') === 'en' || params.get('lang') === 'ko' ? params.get('lang') : settings.language === 'en' ? 'en' : 'ko',
  zoom: Number(storageGet(ZOOM_KEY)) || 100,
  chapters: [],
  url: '',
  error: null,
};

document.documentElement.classList.add('is-viewer', `viewer-kind-${kind}`);

const theme = () => resolveTheme(settings.theme, prefersDark(), settings.customTheme);
const windowTitle = () => `${t(info.title)} — MyCAD`;

function applyLook() {
  setLanguage(settings.language);
  applyTheme(theme());
  applyFont(settings);
  document.title = osWindow ? `doc-${kind}` : windowTitle();
  if (appWindow) {
    appWindow.setTitle(windowTitle()).catch(() => {});
    appWindow.setTheme(theme().dark ? 'dark' : 'light').catch(() => {});
  }
}

// ───────────────────────── page

function barHtml() {
  const L = state.lang;
  const languages = `<span class="segmented viewer-langs" role="radiogroup" title="${escapeHtml(t('viewer.language'))}" aria-label="${escapeHtml(t('viewer.language'))}">
      <button class="segment ${L === 'ko' ? 'active' : ''}" data-viewer="lang" data-value="ko" role="radio" aria-checked="${L === 'ko'}" title="한국어">${languageFlag('ko')}<span>한국어</span></button>
      <button class="segment ${L === 'en' ? 'active' : ''}" data-viewer="lang" data-value="en" role="radio" aria-checked="${L === 'en'}" title="English">${languageFlag('en')}<span>English</span></button>
    </span>`;
  const zoom = `<span class="viewer-zoom" title="${escapeHtml(t('viewer.textSize'))}">
      ${icon('text')}
      <button class="icon-button" data-viewer="zoom" data-value="-1" title="${escapeHtml(t('viewer.smaller'))}" aria-label="${escapeHtml(t('viewer.smaller'))}" ${state.zoom <= 70 ? 'disabled' : ''}>${icon('minus')}</button>
      <button class="viewer-zoom-value" data-viewer="zoom-reset" title="${escapeHtml(t('viewer.zoomReset'))}">${state.zoom}%</button>
      <button class="icon-button" data-viewer="zoom" data-value="1" title="${escapeHtml(t('viewer.larger'))}" aria-label="${escapeHtml(t('viewer.larger'))}" ${state.zoom >= 200 ? 'disabled' : ''}>${icon('plus')}</button>
    </span>`;
  const chapters = `<select class="viewer-chapters" data-viewer-chapter title="${escapeHtml(t('viewer.chapters'))}" aria-label="${escapeHtml(t('viewer.chapters'))}"><option value="">${escapeHtml(t('viewer.chapters'))}</option>${state.chapters.map((c) => `<option value="${escapeHtml(c.id)}">${c.level === 3 ? '   ' : ''}${escapeHtml(c.text)}</option>`).join('')}</select>`;
  return `<h1 class="viewer-title">${icon(info.glyph)}<span>${escapeHtml(t(info.title))}</span></h1>
    ${chapters}
    <span class="grow"></span>
    ${zoom}
    ${languages}
    <button class="button" data-viewer="print" title="${escapeHtml(t('viewer.printTip'))}">${icon('print')}<span>${escapeHtml(t('viewer.print'))}</span></button>
    <button class="button" data-viewer="external" title="${escapeHtml(t('viewer.externalTip'))}">${icon('globe')}<span>${escapeHtml(t('viewer.external'))}</span></button>`;
}

function renderBar() {
  const bar = root.querySelector('.viewer-bar');
  if (bar) bar.innerHTML = barHtml();
}

function render() {
  root.innerHTML = `<div class="viewer">
    <header class="viewer-bar">${barHtml()}</header>
    <iframe class="viewer-frame" title="${escapeHtml(t(info.title))}"></iframe>
    <div class="viewer-empty" hidden></div>
  </div>`;
  loadDoc();
}

const frame = () => root.querySelector('.viewer-frame');
const frameDoc = () => { try { return frame()?.contentDocument ?? null; } catch { return null; } };

/**
 * The page's address: doc/ beside the app's own page (the dev server serves the project's doc/,
 * the build copies it into dist/ — so the installed app has it too). Same origin as this window,
 * so the bar can read its chapters and set its colours and text size.
 */
async function docUrl(lang) {
  const url = new URL(`doc/${docFile(kind, lang)}`, document.baseURI).href;
  const response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
  if (!response.ok) throw new Error(`doc/${docFile(kind, lang)}: ${response.status}`);
  return url;
}

async function loadDoc() {
  const iframe = frame();
  const empty = root.querySelector('.viewer-empty');
  try {
    state.url = await docUrl(state.lang);
    state.error = null;
    iframe.hidden = false;
    empty.hidden = true;
    iframe.onload = onDocLoad;
    iframe.src = state.url;
  } catch (error) {
    state.error = String(error?.message ?? error);
    iframe.hidden = true;
    empty.hidden = false;
    empty.innerHTML = `${icon('warning')}<p>${escapeHtml(t('viewer.missing'))}</p><p class="muted">${escapeHtml(state.error)}</p>`;
    ready();
  }
}

/** The page in the app's colours, at the chosen text size; its own side contents bar gives way to the chapter list. */
function docCss() {
  const css = getComputedStyle(document.documentElement);
  const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const dark = theme().dark;
  return `html:root {
  --text: ${v('--text', '#1d2433')}; --muted: ${v('--muted', '#5c667a')}; --accent: ${v('--accent', '#3a6cf0')};
  --bg: ${v('--surface', '#ffffff')}; --panel: ${v('--panel', '#f4f6fb')}; --border: ${v('--border', '#dde2ec')}; color-scheme: ${dark ? 'dark' : 'light'};
}
html:root body { zoom: ${state.zoom / 100}; }
/* The page's own contents on the left: its structure, with the chapter being read marked. */
body > nav { display: block !important; }
body > nav a.active { background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent); font-weight: 600; }
h1, h2, h3 { scroll-margin-top: 12px; }`;
}

function styleDoc() {
  const doc = frameDoc();
  if (!doc?.head) return;
  let style = doc.getElementById('mycad-viewer-style');
  if (!style) {
    style = doc.createElement('style');
    style.id = 'mycad-viewer-style';
    doc.head.append(style);
  }
  style.textContent = docCss();
}

let shown = false;
function ready() {
  if (shown) return;
  shown = true;
  if (osWindow) native.invoke('popup_ready').catch(() => {});
}

function onDocLoad() {
  const doc = frameDoc();
  const win = frame()?.contentWindow;
  if (!doc || !win || win.location.href === 'about:blank') return;
  styleDoc();
  // A link in the page to the other language keeps the switch right.
  const href = String(win.location.href);
  if (/\.en\.html(?:$|[?#])/.test(href)) state.lang = 'en'; else if (/\.html(?:$|[?#])/.test(href)) state.lang = 'ko';
  state.chapters = chapterEntries(doc.querySelectorAll('h2[id], h3[id]'));
  renderBar();
  doc.addEventListener('keydown', onKey);
  doc.addEventListener('click', (event) => {
    const link = event.target.closest?.('a[href]');
    const target = link?.getAttribute('href') ?? '';
    if (/^(?:https?:|mailto:)/i.test(target)) {
      event.preventDefault();
      native.invoke('open_url', { url: target }).catch(() => {});
    }
  });
  let ticking = false;
  win.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; syncChapter(); });
  }, { passive: true });
  syncChapter();
  ready();
}

/** The chapter list shows the chapter being read. */
function syncChapter() {
  const doc = frameDoc();
  const select = root.querySelector('[data-viewer-chapter]');
  if (!doc || !select || document.activeElement === select) return;
  const tops = state.chapters.map((c) => doc.getElementById(c.id)?.getBoundingClientRect().top ?? null);
  const current = currentChapter(state.chapters, tops, 40) ?? '';
  select.value = current;
  // The left contents (the page's nav) marks the chapter (h2) being read.
  const index = state.chapters.findIndex((c) => c.id === current);
  const chapter = state.chapters.slice(0, index + 1).reverse().find((c) => c.level === 2)?.id;
  for (const link of doc.querySelectorAll('body > nav a[href^="#"]')) {
    const on = link.getAttribute('href') === `#${chapter}`;
    if (link.classList.contains('active') !== on) link.classList.toggle('active', on);
    if (on) link.scrollIntoView({ block: 'nearest' });
  }
}

function goChapter(id) {
  frameDoc()?.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'instant' });
}

function switchLanguage(lang) {
  const next = lang === 'en' ? 'en' : 'ko';
  if (next === state.lang) return;
  state.lang = next;
  renderBar();
  loadDoc();
}

function setZoom(zoom) {
  state.zoom = zoom;
  storageSet(ZOOM_KEY, String(zoom));
  styleDoc();
  renderBar();
  syncChapter();
}

/**
 * Print (button, Ctrl+P): MyCAD's own print window — printer, copies, paper, orientation,
 * margins and a page preview — for this document in its current language. The main window
 * opens it; a browser tab without the main window falls back to the page's printing.
 */
function printDoc() {
  const request = { action: 'doc-print', doc: kind, lang: state.lang };
  if (osWindow) { native.emitTo('main', 'popup-message', { kind: `doc-${kind}`, type: 'action', data: request }).catch(() => {}); return; }
  if (window.opener && !window.opener.closed) { window.opener.postMessage({ mycad: true, kind: `doc-${kind}`, type: 'action', data: request }, location.origin); return; }
  frame()?.contentWindow?.print();
}

async function openExternal() {
  const name = docFile(kind, state.lang);
  if (desktop) await native.invoke('open_document', { name }).catch(() => {});
  else globalThis.open(new URL(`doc/${name}`, document.baseURI).href, '_blank', 'noopener');
}

// ───────────────────────── input

function onKey(event) {
  const key = event.key.toLowerCase();
  const ctrl = event.ctrlKey || event.metaKey;
  if (ctrl && key === 'p') { event.preventDefault(); printDoc(); }
  else if (ctrl && (key === '+' || key === '=')) { event.preventDefault(); setZoom(stepZoom(state.zoom, 1)); }
  else if (ctrl && key === '-') { event.preventDefault(); setZoom(stepZoom(state.zoom, -1)); }
  else if (ctrl && key === '0') { event.preventDefault(); setZoom(100); }
}

root.addEventListener('click', (event) => {
  const button = event.target.closest('[data-viewer]');
  if (!button || button.disabled) return;
  switch (button.dataset.viewer) {
    case 'lang': switchLanguage(button.dataset.value); break;
    case 'zoom': setZoom(stepZoom(state.zoom, Number(button.dataset.value))); break;
    case 'zoom-reset': setZoom(100); break;
    case 'print': printDoc(); break;
    case 'external': openExternal(); break;
    default: break;
  }
});

root.addEventListener('change', (event) => {
  if ('viewerChapter' in event.target.dataset && event.target.value) goChapter(event.target.value);
});

window.addEventListener('keydown', onKey);

// Settings changed in another window: theme, font and interface language follow.
window.addEventListener('storage', (event) => {
  if (event.key !== STORAGE_KEY) return;
  settings = loadSettings(globalThis.localStorage);
  applyLook();
  renderBar();
  styleDoc();
});

globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { applyLook(); styleDoc(); });

/** Test hook. */
window.__mycadViewer = { kind, state, goChapter, switchLanguage, setZoom, printDoc };

applyLook();
render();
// Shown even if the page never loads (the message is drawn instead).
setTimeout(ready, 3000);
