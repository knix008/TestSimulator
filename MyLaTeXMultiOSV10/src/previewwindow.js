// The preview in a window of its own (preview.js): it reads the PDF it is handed with an engine of its own, so that
// it can stand on another screen and stays where it was when the document is typeset again.
import { start, call } from './engine.js';
import { PdfView } from './pdfview.js';
import { icon } from './icons.js';
import { T, setLanguage } from './i18n.js';
import { escapeHtml as esc, clamp } from './ui/dom.js';
import { applyFont, applyTheme, themeNow } from './themes.js';
import { loadSettings, normalizeSettings } from './domain/settings.js';
import * as native from './platform/native.js';

export async function openPreviewWindow() {
  const root = document.querySelector('#app'); const channel = new BroadcastChannel('mylatex-preview'); document.documentElement.classList.add('is-preview');
  let settings = loadSettings(localStorage); let view = null; let id = 0; let name = ''; let note = ''; let main = '';
  const look = () => { setLanguage(settings.language); applyTheme(themeNow(settings)); applyFont(settings); };
  const close = async () => { channel.postMessage({ t: 'closed' }); if (native.desktop) native.windowCommand('close'); else window.close(); };
  root.className = 'preview-window'; look();
  function draw() {
    const v = view; const off = v ? '' : 'disabled'; const b = (what, glyph, label, more = '') => `<button type="button" class="tool-button" data-pv="${what}" title="${esc(label)}" aria-label="${esc(label)}" ${more}>${icon(glyph)}</button>`; const w = (what, glyph, label, cls = '') => `<button class="window-button ${cls}" data-window="${what}" title="${esc(label)}" aria-label="${esc(label)}">${icon(glyph)}</button>`;
    root.querySelector('.preview-bar').innerHTML = `<span class="app-brand" data-window-drag><img class="app-brand-icon" src="assets/icon-256.png" alt="" data-window-drag/><span class="preview-title" data-window-drag>${esc(name ? `${name} — ${main}` : T('미리보기', 'Preview'))}</span></span>${b('build', 'play', T('조판하기 (F5)', 'Typeset (F5)'))}<span class="tool-sep"></span>${b('prev', 'chevronUp', T('이전 쪽', 'Previous page'), off)}<label class="preview-page-box"><input id="preview-page" type="text" inputmode="numeric" value="${v ? (v.current || 0) + 1 : ''}" aria-label="${T('쪽', 'Page')}" ${off}/><span>/ ${v ? v.sizes.length : '—'}</span></label>${b('next', 'chevronDown', T('다음 쪽', 'Next page'), off)}<span class="tool-sep"></span>${b('out', 'minus', T('축소', 'Smaller'), off)}<span class="preview-zoom">${v ? `${Math.round(v.zoom * 100)}%` : ''}</span>${b('in', 'plus', T('확대', 'Larger'), off)}${b('width', 'fitWidth', T('폭 맞춤', 'Fit the width'), off)}${b('page', 'fitPage', T('쪽 맞춤', 'Fit the page'), off)}${b('two', 'woSidePages', T('두 쪽씩', 'Two pages'), off)}<span class="preview-note" data-window-drag>${note ? `${icon('hourglass', 'icon tiny')}<span>${esc(note)}</span>` : ''}</span>${native.desktop ? `<span class="window-controls">${w('minimize', 'winMinimize', T('최소화', 'Minimize'))}${w('maximize', 'winMaximize', T('최대화', 'Maximize'))}${w('close', 'winClose', T('닫기', 'Close'), 'close')}</span>` : ''}`;
  }
  root.innerHTML = '<div class="preview-bar"></div><div class="preview-pages"></div>'; draw(); native.showWindow?.();
  const bar = root.querySelector('.preview-bar'); const pages = root.querySelector('.preview-pages');
  bar.addEventListener('click', (e) => { const x = e.target.closest('[data-pv], [data-window]'); if (!x) return; if (x.dataset.window) { if (x.dataset.window === 'close') close(); else native.windowCommand(x.dataset.window); return; } const v = view; ({ build: () => channel.postMessage({ t: 'build' }), prev: () => v.showPage(Math.max(0, v.current - 1)), next: () => v.showPage(Math.min(v.sizes.length - 1, v.current + 1)), in: () => v.stepZoom(1), out: () => v.stepZoom(-1), width: () => v.setZoom('width'), page: () => v.setZoom('page'), two: () => v.setAcross(v.across === 2 ? 1 : 2) })[x.dataset.pv](); draw(); });
  bar.addEventListener('change', (e) => { if (e.target.id === 'preview-page' && view) { view.showPage(clamp(Number(e.target.value) || 1, 1, view.sizes.length) - 1); draw(); } });
  bar.addEventListener('mousedown', (e) => { if (e.target.dataset.windowDrag !== undefined && e.button === 0 && e.detail === 1 && native.desktop) native.windowDrag(); }); bar.addEventListener('dblclick', (e) => { if (e.target.dataset.windowDrag !== undefined && native.desktop) native.windowCommand('maximize'); });
  const key = (e) => { if (e.key === 'F5') { channel.postMessage({ t: 'build' }); return true; } if (e.key === 'Escape') { close(); return true; } if (e.ctrlKey && ['=', '+', '-'].includes(e.key)) { view?.stepZoom(e.key === '-' ? -1 : 1); draw(); return true; } return false; };
  document.addEventListener('keydown', (e) => { if (!e.defaultPrevented && key(e)) e.preventDefault(); });
  const ready = start();
  channel.onmessage = async ({ data: m }) => {
    if (m.t === 'close') { if (native.desktop) native.windowCommand('close'); else window.close(); } else if (m.t === 'look') { settings = normalizeSettings(m.settings); look(); draw(); } else if (m.t === 'work') { note = m.text; draw(); } else if (m.t === 'point') view?.point(m.list);
    else if (m.t === 'pdf') {
      await ready; const { pdf, pages: sizes } = call('open_pdf', {}, m.bytes); const old = id; id = pdf; name = m.name; main = m.main;
      if (view) view.swap(pdf, sizes); else { view = new PdfView(pages, pdf, sizes, { zoom: draw, scroll: draw, menu: () => {}, selected: () => {}, keydown: key, failed: () => {}, openLink: (url) => channel.postMessage({ t: 'link', url }), source: (page, x, y) => channel.postMessage({ t: 'source', page, x, y }) }); view.setZoom('page'); }
      if (old) call('close_pdf', { pdf: old }); draw(); native.setWindowTitle(`${name} — ${T('미리보기', 'Preview')}`);
    }
  };
  addEventListener('pagehide', () => channel.postMessage({ t: 'closed' }));
  await ready; channel.postMessage({ t: 'ready' });
}
