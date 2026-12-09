// Document windows: the user's guide and the tutorial document, each in a
// window of its own.
//
// Desktop: an OS window labelled "doc-guide" / "doc-tutorial"
// (lib.rs open_doc_window) with the system title bar; re-selecting a document
// brings its window back. Web: a browser tab at index.html?viewer=<kind>.
// While the tutorial runs, a frame in the main window (so a recording shows it).
//
// Documents: the HTML pages of docs/ in a frame, with a bar for chapters, the
// document language, find in page (Ctrl+F), print and "open in browser", in the
// app's theme colours.
import { getCurrentWindow } from './platform/tauriapi.js';
import { loadSettings, STORAGE_KEY } from './domain/settings.js';
import {
  chapterEntries, currentChapter, DOC_KINDS, docFile, docUrl, docWindowTitle, findOffsets, isDocKind, stepMatch,
} from './domain/helpdocs.js';
import { setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { bindSteppers, stepperHtml } from './stepper.js';
import { languageFlag } from './flags.js';
import * as native from './platform/native.js';
import { PopupHost } from './platform/popups.js';
import { applyFont, applyTheme, resolveTheme } from './themes.js';

const params = new URLSearchParams(location.search);
const desktop = native.isDesktop();
/** An OS window of its own (desktop, label doc-<kind>), not a browser tab or a frame. */
const osWindow = desktop && !params.has('viewer');
const appWindow = osWindow ? getCurrentWindow() : null;
const requested = params.get('viewer') ?? (appWindow?.label ?? '').replace(/^doc-/, '');
const kind = isDocKind(requested) ? requested : 'guide';
const info = DOC_KINDS[kind];
const inFrame = window.parent !== window;
const root = document.querySelector('#app');

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const storageGet = (key) => { try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; } };
const storageSet = (key, value) => { try { globalThis.localStorage?.setItem(key, value); } catch { /* not kept */ } };

// The text size of the documents (− 16px +), kept for every document window.
const FONT_KEY = 'myappdesigner.reader.fontSize';
const FONT_DEFAULT = 16;
const FONT_MIN = 10;
const FONT_MAX = 32;
function clampFont(value) { return Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(value))); }

let settings = loadSettings(globalThis.localStorage);
const state = {
  lang: params.get('lang') === 'en' || params.get('lang') === 'ko' ? params.get('lang') : settings.language === 'en' ? 'en' : 'ko',
  chapters: [],
  find: { query: '', ranges: [], index: -1 },
  fontSize: clampFont(Number(storageGet(FONT_KEY)) || FONT_DEFAULT),
};

document.documentElement.classList.add('is-viewer', `viewer-kind-${kind}`);

function theme() {
  return resolveTheme(settings.theme, prefersDark(), settings.customTheme);
}

function applyLook() {
  setLanguage(settings.language);
  applyTheme(theme());
  applyFont(settings);
  const title = docWindowTitle(t(info.title));
  document.title = osWindow ? `doc-${kind}` : title;
  if (appWindow) {
    appWindow.setTitle(title).catch(() => {});
    appWindow.setTheme(theme().dark ? 'dark' : 'light').catch(() => {});
  }
}

/** Messages to the main window when shown as a frame there (tutorial). */
function toHost(type, data) {
  if (inFrame) globalThis.parent?.postMessage({ myappdesigner: true, kind: `doc-${kind}`, type, data }, location.origin);
}

// ───────────────────────── page

function barHtml() {
  const L = state.lang;
  const languages = `<span class="segmented" role="radiogroup" title="${escapeHtml(t('reader.language'))}" aria-label="${escapeHtml(t('reader.language'))}">
      <button class="segment ${L === 'ko' ? 'active' : ''}" data-viewer="lang" data-value="ko" role="radio" aria-checked="${L === 'ko'}" title="한국어">${languageFlag('ko')}<span>한국어</span></button>
      <button class="segment ${L === 'en' ? 'active' : ''}" data-viewer="lang" data-value="en" role="radio" aria-checked="${L === 'en'}" title="English">${languageFlag('en')}<span>English</span></button>
    </span>`;
  const close = inFrame ? `<button class="icon-button" data-viewer="close" title="${escapeHtml(t('common.close'))}" aria-label="${escapeHtml(t('common.close'))}">${icon('close')}</button>` : '';
  const title = `<h1 class="viewer-title">${icon(info.glyph)}<span>${escapeHtml(t(info.title))}</span></h1>`;
  const q = state.find.query;
  return `${title}
    <select class="viewer-chapters" data-icon="docText" data-viewer-chapter title="${escapeHtml(t('reader.chapters'))}" aria-label="${escapeHtml(t('reader.chapters'))}">${chapterOptions()}</select>
    <span class="grow"></span>
    <span class="viewer-font" title="${escapeHtml(t('reader.fontSize'))}">${icon('fontUp')}${stepperHtml({ key: 'fontSize', value: state.fontSize, min: FONT_MIN, max: FONT_MAX, step: 1, unit: 'px', label: t('reader.fontSize'), decreaseTip: t('reader.fontSmaller'), increaseTip: t('reader.fontLarger') })}</span>
    <span class="viewer-find" title="${escapeHtml(t('reader.find'))}">${icon('search')}<input type="search" data-viewer-find value="${escapeHtml(q)}" placeholder="${escapeHtml(t('reader.findPlaceholder'))}" aria-label="${escapeHtml(t('reader.find'))}" spellcheck="false" /><output data-find-count>${escapeHtml(findCountText())}</output>
      <button class="icon-button" data-viewer="find-prev" title="${escapeHtml(t('reader.findPrev'))}" aria-label="${escapeHtml(t('reader.findPrev'))}">${icon('chevronUp')}</button>
      <button class="icon-button" data-viewer="find-next" title="${escapeHtml(t('reader.findNext'))}" aria-label="${escapeHtml(t('reader.findNext'))}">${icon('chevronDown')}</button></span>
    ${languages}
    <button class="button" data-viewer="print" title="${escapeHtml(t('reader.printTip'))}">${icon('print')}<span>${escapeHtml(t('reader.print'))}</span></button>
    <button class="button" data-viewer="external" title="${escapeHtml(t('reader.externalTip'))}">${icon('readerExternal')}<span>${escapeHtml(t('reader.external'))}</span></button>
    ${close}`;
}

function chapterOptions() {
  const head = `<option value="">${escapeHtml(t('reader.chapters'))}</option>`;
  return head + state.chapters.map((c) => `<option value="${escapeHtml(c.id)}">${c.level === 3 ? '   ' : ''}${escapeHtml(c.text)}</option>`).join('');
}

function renderBar() {
  const bar = root.querySelector('.viewer-bar');
  if (bar) bar.innerHTML = barHtml();
}

function render() {
  root.innerHTML = `<div class="viewer viewer-${kind}">
    <header class="viewer-bar">${barHtml()}</header>
    <iframe class="viewer-frame" title="${escapeHtml(t(info.title))}"></iframe>
  </div>`;
  loadDoc();
}

// ───────────────────────── documents

const frame = () => root.querySelector('.viewer-frame');
const frameDoc = () => { try { return frame()?.contentDocument ?? null; } catch { return null; } };

function loadDoc() {
  const iframe = frame();
  const url = docUrl(kind, state.lang);
  iframe.dataset.url = url;
  iframe.onload = onDocLoad;
  iframe.src = url;
}

/** The document page in the app's colours (the page's own top bar is replaced by the viewer's). */
function docCss() {
  const css = getComputedStyle(document.documentElement);
  const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const surface = v('--surface', '#ffffff');
  const accent = v('--accent', '#2563eb');
  return `html:root {
  --bg: ${v('--bg', '#f5f6f8')}; --surface: ${surface}; --text: ${v('--text', '#1f2328')}; --muted: ${v('--muted', '#5b6472')};
  --border: ${v('--border', '#d9dde3')}; --accent: ${accent}; --accent-soft: color-mix(in srgb, ${accent} 15%, ${surface});
  --code-bg: ${v('--surface2', '#f0f2f5')}; --row-alt: color-mix(in srgb, ${v('--grid-alt', '#f3f4f6')} 70%, ${surface});
  --shadow: 0 1px 3px ${v('--shadow', 'rgba(0,0,0,.12)')}; color-scheme: ${theme().dark ? 'dark' : 'light'};
}
html:root body { font-family: ${v('--font-family', 'system-ui, sans-serif')}; }
main { zoom: ${(state.fontSize / FONT_DEFAULT).toFixed(4)}; }
.topbar { display: none !important; }
nav.toc { top: 16px !important; max-height: calc(100vh - 32px) !important; }
h1, h2, h3, h4 { scroll-margin-top: 16px !important; }
::highlight(mum-find) { background: #ffe36e; color: #111; }
::highlight(mum-find-current) { background: #ff9632; color: #111; }
@media print { .topbar { display: none !important; } }`;
}

function styleDoc() {
  const doc = frameDoc();
  if (!doc?.head) return;
  let style = doc.getElementById('myappdesigner-viewer-style');
  if (!style) {
    style = doc.createElement('style');
    style.id = 'myappdesigner-viewer-style';
    doc.head.append(style);
  }
  style.textContent = docCss();
}

function onDocLoad() {
  const doc = frameDoc();
  const win = frame()?.contentWindow;
  if (!doc || !win) return;
  styleDoc();
  // A link inside the page to the other language version keeps the switch right.
  const href = String(win.location.href);
  if (/\.en\.html(?:$|[?#])/.test(href)) state.lang = 'en'; else if (/\.html(?:$|[?#])/.test(href)) state.lang = 'ko';
  state.chapters = chapterEntries(doc.querySelectorAll('h2[id], h3[id]'));
  state.find = { ...state.find, ranges: [], index: -1 };
  renderBar();
  if (state.find.query) runFind(state.find.query, false);
  doc.addEventListener('keydown', onKey);
  doc.addEventListener('click', (event) => {
    const link = event.target.closest?.('a[href]');
    const target = link?.getAttribute('href') ?? '';
    if (/^(?:https?:|mailto:)/i.test(target)) {
      event.preventDefault();
      native.openExternal(target).catch(() => {});
    }
  });
  let ticking = false;
  win.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; syncChapter(); });
  }, { passive: true });
  syncChapter();
}

/** The chapter list shows the chapter being read. */
function syncChapter() {
  const doc = frameDoc();
  const select = root.querySelector('[data-viewer-chapter]');
  if (!doc || !select || document.activeElement === select) return;
  const tops = state.chapters.map((c) => doc.getElementById(c.id)?.getBoundingClientRect().top ?? null);
  select.value = currentChapter(state.chapters, tops, 40) ?? '';
}

function goChapter(id) {
  const target = frameDoc()?.getElementById(id);
  if (target) target.scrollIntoView({ block: 'start', behavior: 'instant' });
}

function switchLanguage(lang) {
  if (lang === state.lang) return;
  state.lang = lang === 'en' ? 'en' : 'ko';
  renderBar();
  loadDoc();
}

// find in page: every match highlighted (CSS Custom Highlight API), the current one in orange and scrolled to

function textRanges(doc, query) {
  const ranges = [];
  if (!doc?.body || !query) return ranges;
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement?.closest('script, style, .topbar, nav.toc') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const at of findOffsets(node.data, query)) {
      const range = doc.createRange();
      range.setStart(node, at);
      range.setEnd(node, Math.min(node.data.length, at + query.length));
      ranges.push(range);
    }
  }
  return ranges;
}

function paintFind() {
  const win = frame()?.contentWindow;
  const highlights = win?.CSS?.highlights;
  if (!highlights || !win.Highlight) return;
  highlights.delete('mum-find');
  highlights.delete('mum-find-current');
  const { ranges, index } = state.find;
  if (ranges.length) highlights.set('mum-find', new win.Highlight(...ranges));
  if (ranges[index]) highlights.set('mum-find-current', new win.Highlight(ranges[index]));
}

function findCountText() {
  const { query, ranges, index } = state.find;
  if (!query) return '';
  return ranges.length ? `${index + 1}/${ranges.length}` : t('reader.noMatch');
}

function runFind(query, step = true, back = false) {
  const changed = query !== state.find.query || !state.find.ranges.length;
  state.find.query = query;
  if (changed) {
    state.find.ranges = textRanges(frameDoc(), query);
    state.find.index = -1;
  }
  if (step || changed) state.find.index = stepMatch(state.find.ranges.length, state.find.index, back);
  paintFind();
  const range = state.find.ranges[state.find.index];
  const win = frame()?.contentWindow;
  if (range && win) {
    const box = range.getBoundingClientRect();
    if (box.top < 60 || box.bottom > win.innerHeight - 20) win.scrollTo({ top: win.scrollY + box.top - win.innerHeight / 3, behavior: 'instant' });
  }
  const out = root.querySelector('[data-find-count]');
  if (out) {
    out.textContent = findCountText();
    out.title = state.find.ranges.length ? t('reader.matches', { n: state.find.ranges.length }) : '';
  }
}

function focusFind() {
  const input = root.querySelector('[data-viewer-find]');
  if (!input) return;
  window.focus();
  input.focus();
  input.select();
}

// Print: the program's print window (paper, margins, header and footer, preview, printers), owned by this
// window so that the main window stays where it is; on the web a frame in this tab.
const popups = new PopupHost({ kinds: ['docprint', 'error'] });
let popupsReady = null;

async function printDoc() {
  popupsReady ??= popups.init().then(() => {
    popups.on('report-error', (data) => popups.open('error', { title: t(data.titleKey ?? 'error.print'), message: data.message ?? '', detail: data.detail ?? '', context: data.context ?? 'print', time: new Date().toLocaleString() }));
  });
  await popupsReady;
  popups.open('docprint', { doc: { url: docUrl(kind, state.lang), title: docWindowTitle(t(info.title)) } });
}

async function openExternal() {
  if (desktop) await native.openDocument(docFile(kind, state.lang)).catch(() => {});
  else globalThis.open(docUrl(kind, state.lang), '_blank', 'noopener');
}

// ───────────────────────── input

/** Sets the documents' text size (px of the body text), redraws the page and the stepper, remembers it. */
function setFontSize(value) {
  const size = clampFont(value);
  state.fontSize = size;
  storageSet(FONT_KEY, String(size));
  styleDoc();
  const stepper = root.querySelector('[data-stepper="fontSize"]');
  if (stepper) {
    stepper.querySelector('.stepper-value').value = `${size}px`;
    const [down, up] = stepper.querySelectorAll('.stepper-button');
    down.toggleAttribute('data-at-limit', size <= FONT_MIN);
    up.toggleAttribute('data-at-limit', size >= FONT_MAX);
  }
}

bindSteppers(root, (key, value) => { if (key === 'fontSize') setFontSize(value); });

function onKey(event) {
  const key = event.key;
  const ctrl = event.ctrlKey || event.metaKey;
  if (ctrl && key.toLowerCase() === 'f') { event.preventDefault(); focusFind(); return; }
  if (ctrl && key.toLowerCase() === 'p') { event.preventDefault(); printDoc(); return; }
  if (key === 'F3') { event.preventDefault(); runFind(state.find.query, true, event.shiftKey); return; }
  if (ctrl && (key === '=' || key === '+')) { event.preventDefault(); setFontSize(state.fontSize + 1); return; }
  if (ctrl && key === '-') { event.preventDefault(); setFontSize(state.fontSize - 1); return; }
  if (ctrl && key === '0') { event.preventDefault(); setFontSize(FONT_DEFAULT); }
}

root.addEventListener('click', (event) => {
  const button = event.target.closest('[data-viewer]');
  if (!button) return;
  switch (button.dataset.viewer) {
    case 'lang': switchLanguage(button.dataset.value); break;
    case 'find-next': runFind(root.querySelector('[data-viewer-find]')?.value ?? '', true, false); break;
    case 'find-prev': runFind(root.querySelector('[data-viewer-find]')?.value ?? '', true, true); break;
    case 'print': printDoc(); break;
    case 'external': openExternal(); break;
    case 'close': toHost('close'); break;
    default: break;
  }
});

root.addEventListener('change', (event) => {
  const target = event.target;
  if ('viewerChapter' in target.dataset && target.value) goChapter(target.value);
});

root.addEventListener('input', (event) => {
  if ('viewerFind' in event.target.dataset) runFind(event.target.value, false);
});

root.addEventListener('keydown', (event) => {
  if (!('viewerFind' in (event.target.dataset ?? {}))) return;
  if (event.key === 'Enter') { event.preventDefault(); runFind(event.target.value, true, event.shiftKey); }
  else if (event.key === 'Escape') { event.preventDefault(); event.target.value = ''; runFind('', false); }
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

window.__myappdesignerViewer = { kind, state, runFind, goChapter, switchLanguage, setFontSize, printDoc, chapters: () => state.chapters };

applyLook();
render();
toHost('ready');
if (osWindow) native.invoke('popup_ready').catch(() => {});
