// The preview in a window of its own (preview.js): it reads the PDF it is handed with an engine of its own, so that
// it can stand on another screen and stays where it was when the document is typeset again. It is built as the guide's
// window is: a title row to drag it by, its tools, the pages, and a status bar with the resize marker.
import { start, call, ask } from './engine.js';
import { PdfView } from './pdfview.js';
import { icon } from './icons.js';
import { t, T, setLanguage } from './i18n.js';
import { escapeHtml as esc, clamp } from './ui/dom.js';
import { applyFont, applyTheme, themeNow } from './themes.js';
import { applyUiZoom } from './uizoom.js';
import { loadSettings, normalizeSettings } from './domain/settings.js';
import { WINDOWS } from './windows.js';
import { PAPERS } from './windows/print.js';
import * as native from './platform/native.js';

const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';

/** The size of a page in words: points → "A4 · 210 × 297 mm". */
export function paperWords([w, h]) {
  const mm = [w, h].map((x) => Math.round(x / 72 * 25.4)); const [small, large] = [...mm].sort((a, b) => a - b);
  const known = Object.entries(PAPERS).find(([, p]) => Math.abs(small - p[0]) < 1.5 && Math.abs(large - p[1]) < 1.5)?.[0];
  return `${known ? `${known} · ` : ''}${mm[0]} × ${mm[1]} mm`;
}

export async function openPreviewWindow() {
  const root = document.querySelector('#app'); const channel = new BroadcastChannel('mylatex-preview'); document.documentElement.classList.add('is-preview');
  const desktop = native.desktop; let settings = loadSettings(localStorage); let view = null; let id = 0; let name = ''; let note = ''; let main = ''; let sizes = []; let printing = false;
  const look = () => { setLanguage(settings.language); applyTheme(themeNow(settings)); applyFont(settings); applyUiZoom(settings.uiZoom); };
  const gone = () => { if (desktop) native.windowCommand('close'); else window.close(); };
  const close = () => { channel.postMessage({ t: 'closed' }); gone(); };
  root.className = 'preview-window'; look();
  root.innerHTML = '<header class="guide-titlebar" data-window-drag></header><div class="preview-bar" role="toolbar"></div><div class="preview-pages"></div><footer class="guide-statusbar"></footer>';
  const [head, bar, pages, foot] = root.children;
  // A row is written again only when it says something else: a button that is being pressed must stay the same button.
  const put = (el, html) => { if (el.said !== html) { el.said = html; el.innerHTML = html; } };
  function draw() {
    const v = view; const off = v ? '' : 'disabled'; const at = v ? clamp(v.current || 0, 0, v.sizes.length - 1) : 0; const title = name ? `${name} — ${main}` : T('미리보기', 'Preview');
    const w = (what, glyph, key) => `<button type="button" class="window-button ${what === 'close' ? 'close' : ''}" data-window="${what}" title="${esc(t(key))}" aria-label="${esc(t(key))}">${icon(glyph)}</button>`;
    put(head, `<img class="app-brand-icon" src="assets/icon-256.png" alt="" data-window-drag draggable="false"/><span class="app-brand-name" data-window-drag>MyLaTeX</span><span class="guide-titlebar-sep" data-window-drag>—</span><span class="guide-titlebar-title preview-title" data-window-drag>${esc(title)}</span><span class="grow" data-window-drag></span>${desktop ? `<div class="window-controls">${w('minimize', 'winMinimize', 'window.minimize')}${w('maximize', 'winMaximize', 'window.maximize')}${w('close', 'winClose', 'window.close')}</div>` : ''}`);
    const b = (what, glyph, label, more = '') => `<button type="button" class="tool-button" data-pv="${what}" title="${esc(label)}" aria-label="${esc(label)}" ${more}>${icon(glyph)}</button>`; const on = (yes) => `${off} aria-pressed="${Boolean(yes)}"`;
    if (document.activeElement?.id !== 'preview-page') put(bar, `${b('build', 'play', T('조판하기 (F5)', 'Typeset (F5)'))}${b('print', 'print', T('인쇄 (Ctrl+P)', 'Print (Ctrl+P)'), off)}<span class="tool-sep"></span>${b('prev', 'chevronUp', T('이전 쪽', 'Previous page'), off)}<label class="preview-page-box"><input id="preview-page" type="text" inputmode="numeric" value="${v ? at + 1 : ''}" aria-label="${T('쪽', 'Page')}" ${off}/><span>/ ${v ? v.sizes.length : '—'}</span></label>${b('next', 'chevronDown', T('다음 쪽', 'Next page'), off)}<span class="tool-sep"></span>${b('out', 'minus', T('축소', 'Smaller'), off)}<span class="preview-zoom">${v ? `${Math.round(v.zoom * 100)}%` : ''}</span>${b('in', 'plus', T('확대', 'Larger'), off)}<span class="tool-sep"></span>${b('width', 'fitWidth', T('폭 맞춤', 'Fit the width'), on(v?.mode === 'width'))}${b('page', 'fitPage', T('쪽 맞춤', 'Fit the page'), on(v?.mode === 'page'))}${b('two', 'woSidePages', T('두 쪽씩', 'Two pages'), on(v?.across === 2))}`);
    const part = (cls, glyph, text) => `<span class="guide-status-text ${cls}">${icon(glyph)}<span>${esc(text)}</span></span>`;
    put(foot, `${note ? part('preview-state', 'hourglass', note) : v ? part('preview-state', 'check', T('조판됨', 'Typeset')) : part('preview-state', 'info', T('조판하면 여기에 결과가 나옵니다', 'The typeset pages are shown here'))}<span class="grow"></span>${v ? part('preview-at', 'pagesPanel', T(`${at + 1} / ${v.sizes.length}쪽`, `Page ${at + 1} of ${v.sizes.length}`)) + part('preview-paper', 'paperSize', paperWords(sizes[at] ?? sizes[0])) + part('preview-scale', 'zoomIn', `${Math.round(v.zoom * 100)}%`) : ''}<div class="resize-grip in-bar ${desktop ? '' : 'static'}" ${desktop ? 'data-resize-grip' : 'aria-hidden="true"'} title="${esc(t('tip.resize'))}">${GRIP}</div>`);
  }
  /** The print window: the desktop's is opened by the main window; a browser shows it here, over the pages. */
  async function print() {
    if (!view || printing) return; const page = view.current || 0;
    if (desktop) { channel.postMessage({ t: 'print', page }); return; }
    printing = true;
    try { await (await WINDOWS.print.load())({ engine: id, name, pages: view.sizes.length, page }, { settings: () => settings, engine: async (method, args = {}, bytes = null) => ask(method, args, bytes), notify: () => {} }, WINDOWS.print); } finally { printing = false; if (later) { const m = later; later = null; take(m); } }
  }
  let later = null;
  /** The document typeset anew. */
  function take(m) {
    if (printing) { later = m; return; } // the sheets being looked at stay
    const { pdf, pages: list } = call('open_pdf', {}, m.bytes); const old = id; id = pdf; name = m.name; main = m.main; sizes = list;
    if (view) view.swap(pdf, list); else { view = new PdfView(pages, pdf, list, { zoom: draw, scroll: draw, menu: () => {}, selected: () => {}, keydown: key, failed: () => {}, openLink: (url) => channel.postMessage({ t: 'link', url }), source: (page, x, y) => channel.postMessage({ t: 'source', page, x, y }) }); view.follow = true; view.setZoom('page'); }
    if (old) call('close_pdf', { pdf: old }); draw(); native.setWindowTitle(`${name} — ${T('미리보기', 'Preview')}`);
  }
  root.addEventListener('click', (e) => {
    const w = e.target.closest('[data-window]')?.dataset.window; if (w) { if (w === 'close') close(); else native.windowCommand(w); return; }
    const x = e.target.closest('[data-pv]'); if (!x || x.disabled) return; const v = view;
    ({ build: () => channel.postMessage({ t: 'build' }), print, prev: () => v.showPage(Math.max(0, v.current - 1)), next: () => v.showPage(Math.min(v.sizes.length - 1, v.current + 1)), in: () => v.stepZoom(1), out: () => v.stepZoom(-1), width: () => v.setZoom('width'), page: () => v.setZoom('page'), two: () => v.setAcross(v.across === 2 ? 1 : 2) })[x.dataset.pv](); draw();
  });
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !desktop) return;
    if (e.target.closest('[data-resize-grip]')) { e.preventDefault(); native.windowDrag('SouthEast'); } else if (e.target.closest('.guide-titlebar') && !e.target.closest('button')) native.windowDrag();
  });
  root.addEventListener('dblclick', (e) => { if (e.target.closest('.guide-titlebar') && !e.target.closest('button')) native.windowCommand('maximize'); });
  bar.addEventListener('change', (e) => { if (e.target.id === 'preview-page' && view) { view.showPage(clamp(Number(e.target.value) || 1, 1, view.sizes.length) - 1); view.focus(); draw(); } });
  const key = (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === 'F5') channel.postMessage({ t: 'build' }); else if (e.key === 'Escape') close(); else if (ctrl && e.key.toLowerCase() === 'p') print(); else if (ctrl && ['=', '+', '-'].includes(e.key)) { view?.stepZoom(e.key === '-' ? -1 : 1); draw(); } else if (ctrl && e.key === '0') { view?.setZoom('page'); draw(); } else return false;
    return true;
  };
  document.addEventListener('keydown', (e) => { if (!e.defaultPrevented && !printing && key(e)) e.preventDefault(); });
  draw(); native.showWindow?.();
  const ready = start();
  channel.onmessage = async ({ data: m }) => {
    if (m.t === 'close') gone(); else if (m.t === 'look') { settings = normalizeSettings(m.settings); look(); draw(); } else if (m.t === 'work') { note = m.text; draw(); } else if (m.t === 'point') view?.point(m.list); else if (m.t === 'pdf') { await ready; take(m); }
  };
  addEventListener('pagehide', () => channel.postMessage({ t: 'closed' }));
  await ready; channel.postMessage({ t: 'ready' });
}
