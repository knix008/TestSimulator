// The preview: the pages of the last typesetting beside the text, or in a window of their own (previewwindow.js). It is
// switched on and off with one key; a click with Ctrl (or a double click) in it goes to the place in the text. There is
// one preview: it moves into the document that is shown. In a browser it shows the document as a page of the web.
import { icon } from '../icons.js';
import { T } from './i18n.js';
import { escapeHtml as esc } from '../ui/dom.js';
import { PdfView } from './pdfview.js';
import { contextMenu } from './contextmenu.js';
import { desktop, emitTo, focusWindow } from './native.js';
import { stepText } from './desk.js';
import { openWindow } from './windows.js';
import { windowCommand } from '../platform/native.js';

export const CHANNEL = 'myomnidocs-latex-preview';

/** Fills the screen with the preview, and back. */
const fullButton = (full) => { const name = full ? T('전체 화면 끝내기 (Esc)', 'Leave the full screen (Esc)') : T('전체 화면으로 보기 (F11)', 'On the full screen (F11)'); return `<button type="button" class="tool-button" data-pv="full" title="${name}" aria-label="${name}" aria-pressed="${full}">${icon('fullscreen')}</button>`; };

/** The buttons of the bar; both previews have them. */
export function barHtml({ view, busy = null, own = false, full = false }) {
  const off = view ? '' : 'disabled'; const at = view ? Math.min(Math.max(view.current || 0, 0), view.sizes.length - 1) : 0;
  const b = (id, glyph, name, more = '') => `<button type="button" class="tool-button" data-pv="${id}" title="${esc(name)}" aria-label="${esc(name)}" ${more}>${icon(glyph)}</button>`; const on = (yes) => `${off} aria-pressed="${Boolean(yes)}"`; const sep = '<span class="tool-sep"></span>';
  return `${busy ? b('stop', 'stop', T('조판 멈추기 (Shift+F5)', 'Stop (Shift+F5)')) : b('build', 'typeset', T('조판하기 (F5)', 'Typeset (F5)'))}${own ? b('print', 'print', T('인쇄 (Ctrl+P)', 'Print (Ctrl+P)'), off) : ''}${sep}${b('prev', 'chevronUp', T('이전 쪽', 'Previous page'), off)}<label class="preview-page-box"><input id="preview-page" type="text" inputmode="numeric" value="${view ? at + 1 : ''}" aria-label="${T('쪽', 'Page')}" ${off}/><span>/ ${view ? view.sizes.length : '—'}</span></label>${b('next', 'chevronDown', T('다음 쪽', 'Next page'), off)}
    <span class="preview-note">${busy ? `${icon('hourglass', 'icon tiny')}<span>${esc(busy)}</span>` : ''}</span>${b('out', 'minus', T('축소', 'Smaller'), off)}<span class="preview-zoom">${view ? `${Math.round(view.zoom * 100)}%` : ''}</span>${b('in', 'plus', T('확대', 'Larger'), off)}${b('width', 'fitWidth', T('폭 맞춤', 'Fit the width'), on(view?.mode === 'width'))}${b('page', 'fitPage', T('쪽 맞춤', 'Fit the page'), on(view?.mode === 'page'))}${b('two', 'woSidePages', T('두 쪽씩', 'Two pages'), on(view?.across === 2))}${sep}${fullButton(full)}${own ? '' : `${b('window', 'mdShow', T('따로 띄우기 (Ctrl+Alt+W)', 'In its own window (Ctrl+Alt+W)'))}${b('close', 'close', T('미리보기 끄기 (Ctrl+Alt+P)', 'Preview off (Ctrl+Alt+P)'))}`}`;
}
/** What a button of the bar does with the pages. → false: it is not about them */
export function barDeed(id, v) {
  const deeds = { prev: () => v.showPage(Math.max(0, v.current - 1)), next: () => v.showPage(Math.min(v.sizes.length - 1, v.current + 1)), in: () => v.stepZoom(1), out: () => v.stepZoom(-1), width: () => v.setZoom('width'), page: () => v.setZoom('page'), two: () => v.setAcross(v.across === 2 ? 1 : 2) };
  if (!deeds[id]) return false;
  if (v) deeds[id]();
  return true;
}

export function makePreview(app) {
  const host = Object.assign(document.createElement('section'), { className: 'tex-preview' }); host.setAttribute('aria-label', T('미리보기', 'Preview'));
  host.innerHTML = '<div class="preview-bar" role="toolbar"></div><div class="preview-pages"></div>'; const [bar, page] = host.children;
  let shown = null; let other = null; let away = null; let web = null; let full = null;
  const channel = new BroadcastChannel(CHANNEL); const s = () => app.settings; const failed = (error) => app.failed(error);
  const P = {
    view: null, active: false, host,
    /** Is the preview beside the text now? */
    beside: () => Boolean(app.doc) && s().previewOn && (s().previewPlace === 'beside' || !desktop),
    /** After another file, another setting: shows what there is to show. */
    apply() {
      const doc = app.doc; if (!doc) return;
      const on = P.beside(); const pane = doc.pane; const back = on && host.parentElement !== pane; const top = back ? page.firstElementChild?.scrollTop ?? 0 : 0;
      if (back) pane.append(host);
      doc.box.classList.toggle('with-preview', on); doc.box.style.setProperty('--preview-share', `${s().previewShare}%`);
      if (s().previewOn && s().previewPlace === 'window' && desktop) openAway(); else if (away) closeAway();
      P.show(app.project); if (on) P.arrange(); if (back && top && page.firstElementChild) page.firstElementChild.scrollTop = top;
    },
    get isFull() { return Boolean(full); },
    /** The preview over the whole screen, a page at a time; Esc, F11 or the button goes back to how it was. */
    full(on = !full) {
      if (on === Boolean(full) || (on && !app.doc)) return;
      if (on) {
        if (!P.beside()) app.set({ previewOn: true, previewPlace: 'beside' });
        full = { box: app.doc.box, pane: app.doc.pane, zoom: P.view ? P.view.mode || P.view.zoom : null, focus: document.activeElement }; full.box.classList.add('preview-full'); P.active = true;
        document.addEventListener('keydown', fullKey, true); if (desktop) windowCommand('fullscreen-on').catch(failed); else document.documentElement.requestFullscreen?.().then(() => document.addEventListener('fullscreenchange', fullEnd)).catch(() => {});
        P.view?.setZoom('page'); P.bar(); bar.querySelector('[data-pv="full"]')?.focus();
      } else {
        const was = full; full = null; was.box.classList.remove('preview-full'); P.active = false;
        document.removeEventListener('keydown', fullKey, true); document.removeEventListener('fullscreenchange', fullEnd); if (desktop) windowCommand('fullscreen-off').catch(failed); else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        if (was.zoom) P.view?.setZoom(was.zoom); P.bar(); if (was.focus?.isConnected) was.focus.focus();
      }
      P.arrange(); app.barState();
    },
    /** The pane is not seen any more: another tab, the start page, a closed document. */
    leave(pane) { if (full?.pane === pane) P.full(false); },
    arrange() { if (P.view && P.beside()) { P.view.arrange(); P.view.update(); P.view.overlay(); } },
    show(p) {
      if (!desktop) { page_(p); return; }
      const pdf = app.doc ? p?.pdf : null;
      if (!pdf) { if (P.view) { P.view.destroy(); P.view = null; shown = null; } empty(); P.bar(); return; }
      if (!P.view) {
        page.replaceChildren(); P.view = new PdfView(page, pdf.id, pdf.pages, { ...app.pageHooks(), scroll: () => { P.bar(); app.panels.scrolled(); }, menu: (e) => { P.active = true; contextMenu(app, e, true); }, source: (n, x, y) => app.syncBack(n, x, y).catch(failed) });
        P.view.mode = s().previewMode || null; if (!P.view.mode) P.view.zoom = s().previewZoom || 1; P.view.arrange(); P.view.update();
      } else if (shown !== pdf.id) P.view.swap(pdf.id, pdf.pages);
      if (shown !== pdf.id) { const another = other !== p; other = p; shown = pdf.id; if (another) P.view.el.scrollTop = 0; send(); app.panels.changed('edit'); }
      P.bar();
    },
    /** Typesetting has begun, goes on or is done. */
    working() { P.bar(); if (!P.view) empty(); if (away) channel.postMessage({ t: 'work', text: app.project?.busy ? stepText(app.project.step) : '' }); },
    page: () => P.view?.current ?? 0,
    point(list) { if (away) channel.postMessage({ t: 'point', list }); else P.view?.point(list); },
    bar() {
      if (bar.contains(document.activeElement) && document.activeElement.id === 'preview-page') return;
      const html = desktop ? barHtml({ view: P.view, busy: app.project?.busy ? stepText(app.project.step) : '', full: Boolean(full) }) : `<button type="button" class="tool-button" data-pv="build" title="${T('다시 그리기 (F5)', 'Draw again (F5)')}" aria-label="${T('다시 그리기', 'Draw again')}">${icon('refresh')}</button><span class="preview-note">${icon('info', 'icon tiny')}<span>${T('브라우저에서는 웹 문서로 보여 줍니다', 'Shown as a web page in a browser')}</span></span>${fullButton(Boolean(full))}<button type="button" class="tool-button" data-pv="close" title="${T('미리보기 끄기 (Ctrl+Alt+P)', 'Preview off (Ctrl+Alt+P)')}" aria-label="${T('미리보기 끄기', 'Preview off')}">${icon('close')}</button>`;
      if (bar.said !== html) { bar.said = html; bar.innerHTML = html; }
    },
  };
  host.addEventListener('focusin', () => { if (!P.active) { P.active = true; app.barState(); } }); host.addEventListener('mousedown', () => { P.active = true; }, true);
  bar.addEventListener('click', (e) => { const x = e.target.closest('[data-pv]'); if (!x || x.disabled) return; if (!barDeed(x.dataset.pv, P.view)) ({ build: () => app.act('build'), stop: () => app.act('buildStop'), full: () => P.full(), window: () => app.previewWindow(), close: () => app.previewSwitch() })[x.dataset.pv](); P.bar(); });
  bar.addEventListener('change', (e) => { if (e.target.id === 'preview-page') { const n = Number(e.target.value); if (n && P.view) P.view.showPage(Math.min(P.view.sizes.length, Math.max(1, n)) - 1); e.target.blur(); P.bar(); } });
  bar.addEventListener('keydown', (e) => { if (e.target.id === 'preview-page' && e.key === 'Enter') { e.preventDefault(); e.target.dispatchEvent(new Event('change', { bubbles: true })); } });

  const fullKey = (e) => { if (e.key !== 'Escape' || document.querySelector('.popup-menu, .dialog-overlay, .progress-layer')) return; e.preventDefault(); e.stopPropagation(); P.full(false); };
  const fullEnd = () => { if (!document.fullscreenElement) P.full(false); };

  function empty() {
    if (P.view) return; const p = app.project; const failed_ = p?.report && !p.report.pdf;
    page.innerHTML = `<div class="preview-empty">${icon(p?.busy ? 'hourglass' : failed_ ? 'warning' : 'pdfFile', 'icon big')}<p>${p?.busy ? esc(stepText(p.step)) : failed_ ? T('오류가 나서 PDF가 나오지 않았습니다. 아래쪽의 "문제"를 확인하세요', 'No PDF came out: see the problems below') : T('조판하면 여기에 결과가 나옵니다', 'The typeset pages are shown here')}</p>${p?.busy ? '' : failed_ ? `<button type="button" class="button primary" data-panel-problems>${icon('warning')}<span>${T('문제 보기', 'See the problems')}</span></button>` : `<button type="button" class="button primary" data-command="tex.build">${icon('typeset')}<span>${T('조판하기 (F5)', 'Typeset (F5)')}</span></button>`}</div>`;
  }
  page.addEventListener('click', (e) => { if (e.target.closest('[data-panel-problems]')) app.panel('bottom', 'problems'); });
  /** The document as a page of the web, in a frame that runs nothing. */
  function page_(p) {
    P.bar(); if (!p?.html) { web = null; empty(); return; } if (web === p.html && page.querySelector('iframe')) return; web = p.html;
    const frame = Object.assign(document.createElement('iframe'), { className: 'preview-web', title: T('미리보기', 'Preview') }); frame.setAttribute('sandbox', ''); frame.srcdoc = p.html; page.replaceChildren(frame);
  }

  // ───────────────────────── a window of its own: it holds an engine itself and is handed the PDF
  function send() { const pdf = app.project?.pdf; if (away && pdf) channel.postMessage({ t: 'pdf', bytes: pdf.bytes, name: app.exportName(), main: pdf.main }); }
  function openAway() {
    if (away) { send(); return; }
    const mine = { label: '' }; away = mine;
    openWindow('preview', {}, { onOpen: (label) => { mine.label = label; if (away !== mine) shut(mine); } }).catch(failed).then(() => { if (away !== mine) return; away = null; if (s().previewPlace === 'window') app.set({ previewPlace: 'beside' }); });
  }
  const shut = (w) => { if (w.label) emitTo(w.label, 'dialog-close', {}).catch(() => {}); };
  function closeAway() { const w = away; away = null; shut(w); }
  channel.onmessage = ({ data: m }) => {
    if (m.t === 'ready') { send(); P.working(); } else if (m.t === 'source') app.syncBack(m.page, m.x, m.y).catch(failed); else if (m.t === 'build') app.act('build'); else if (m.t === 'stop') app.act('buildStop'); else if (m.t === 'link') app.openLink(m.url); else if (m.t === 'print') { focusWindow('main'); app.office.run('print'); }
  };
  return P;
}
