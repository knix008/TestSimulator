// The preview in a window of its own (preview.js): it reads the PDF it is handed with an engine of its own, so that it
// can stand on another screen and stays where it was when the document is typeset again.
import { start, call } from './engine.js';
import { PdfView } from './pdfview.js';
import { icon } from '../icons.js';
import { T } from './i18n.js';
import { escapeHtml as esc, clamp } from '../ui/dom.js';
import { openDialog } from '../ui/dialog.js';
import { windowCommand, windowDrag } from '../platform/native.js';
import { t } from '../i18n.js';
import { CHANNEL, barHtml, barDeed } from './preview.js';

const PAPERS = { A3: [297, 420], A4: [210, 297], A5: [148, 210], B4: [257, 364], B5: [182, 257], Letter: [216, 279], Legal: [216, 356] };
/** The size of a page in words: points → "A4 · 210 × 297 mm". */
export function paperWords([w, h]) {
  const mm = [w, h].map((x) => Math.round(x / 72 * 25.4)); const [small, large] = [...mm].sort((a, b) => a - b);
  const known = Object.entries(PAPERS).find(([, p]) => Math.abs(small - p[0]) < 1.5 && Math.abs(large - p[1]) < 1.5)?.[0];
  return `${known ? `${known} · ` : ''}${mm[0]} × ${mm[1]} mm`;
}

const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';

export async function previewWindow(_, host, { width, height }) {
  const channel = new BroadcastChannel(CHANNEL); let view = null; let id = 0; let name = ''; let note = ''; let sizes = []; let box = null; let full = false;
  const say = (t, more = {}) => channel.postMessage({ t, ...more });
  // A row is written again only when it says something else: a button that is being pressed must stay the same button.
  const put = (el, html) => { if (el.said !== html) { el.said = html; el.innerHTML = html; } };
  function draw() {
    if (!box?.isConnected) return; const v = view; const at = v ? clamp(v.current || 0, 0, v.sizes.length - 1) : 0;
    box.querySelector('.popup-head h2 span').textContent = name ? `${name} — ${T('미리보기', 'Preview')}` : T('미리보기', 'Preview');
    if (document.activeElement?.id !== 'preview-page') put(box.querySelector('.preview-bar'), barHtml({ view: v, busy: note, own: true, full }));
    const part = (glyph, text) => `<span class="status-item">${icon(glyph)}<span>${esc(text)}</span></span>`;
    put(box.querySelector('.preview-status'), v ? part('pagesPanel', T(`${at + 1} / ${v.sizes.length}쪽`, `Page ${at + 1} of ${v.sizes.length}`)) + part('paperSize', paperWords(sizes[at] ?? sizes[0])) : part('info', T('조판하면 여기에 결과가 나옵니다', 'The typeset pages are shown here')));
  }
  const fill = (on = !full) => { full = on; windowCommand(on ? 'fullscreen-on' : 'fullscreen-off').catch((error) => host.notify(String(error?.message ?? error), 'error')); draw(); };
  const key = (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === 'F11') fill(); else if (e.key === 'Escape' && full) fill(false); else if (e.key === 'F5') say(e.shiftKey ? 'stop' : 'build'); else if (ctrl && e.key.toLowerCase() === 'p') say('print'); else if (ctrl && ['=', '+', '-'].includes(e.key)) { view?.stepZoom(e.key === '-' ? -1 : 1); draw(); } else if (ctrl && e.key === '0') { view?.setZoom('page'); draw(); } else return false;
    return true;
  };
  /** The document typeset anew. */
  function take(m) {
    const { pdf, pages } = call('open_pdf', {}, m.bytes); const old = id; id = pdf; name = m.name; sizes = pages;
    if (view) view.swap(pdf, pages); else { view = new PdfView(box.querySelector('.preview-pages'), pdf, pages, { zoom: draw, scroll: draw, menu: () => {}, selected: () => {}, keydown: key, failed: (error) => host.notify(String(error?.message ?? error), 'error'), openLink: (url) => say('link', { url }), source: (page, x, y) => say('source', { page, x, y }) }); view.follow = true; view.setZoom('page'); }
    if (old) call('close_pdf', { pdf: old }); draw();
  }
  const ready = start();
  channel.onmessage = async ({ data: m }) => { if (m.t === 'work') { note = m.text; draw(); } else if (m.t === 'point') view?.point(m.list); else if (m.t === 'pdf') { await ready; take(m); } };
  await openDialog({
    id: 'latex-preview', title: T('미리보기', 'Preview'), icon: 'mdShow', width, height, modeless: true, className: 'tex-preview-window',
    body: `<div class="tex-preview"><div class="preview-bar" role="toolbar"></div><div class="preview-pages"></div><div class="preview-foot"><div class="preview-status"></div><div class="resize-grip in-bar" role="separator">${GRIP}</div></div></div>`,
    onMount: (el) => {
      box = el; draw();
      const grip = box.querySelector('.resize-grip'); grip.title = t('tip.resize'); grip.setAttribute('aria-label', grip.title); grip.addEventListener('mousedown', (e) => { e.preventDefault(); if (!full) windowDrag('SouthEast'); });
      const bar = box.querySelector('.preview-bar');
      bar.addEventListener('click', (e) => { const x = e.target.closest('[data-pv]'); if (!x || x.disabled) return; if (x.dataset.pv === 'full') fill(); else if (!barDeed(x.dataset.pv, view)) say(x.dataset.pv); draw(); });
      bar.addEventListener('change', (e) => { if (e.target.id === 'preview-page' && view) { view.showPage(clamp(Number(e.target.value) || 1, 1, view.sizes.length) - 1); e.target.blur(); draw(); } });
      box.addEventListener('keydown', (e) => { if (e.target.id === 'preview-page' && e.key === 'Enter') { e.preventDefault(); e.target.dispatchEvent(new Event('change', { bubbles: true })); return; } if (!e.defaultPrevented && key(e)) e.preventDefault(); });
      new ResizeObserver(() => { if (view) { view.arrange(); view.update(); view.overlay(); } }).observe(box.querySelector('.preview-pages'));
      ready.then(() => say('ready')).catch((error) => host.notify(String(error?.message ?? error), 'error'));
    },
  });
  channel.close(); return null;
}
