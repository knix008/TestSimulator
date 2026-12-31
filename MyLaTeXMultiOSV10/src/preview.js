// The preview: the pages of the last typesetting beside the text, or in a window of their own. It is switched on and
// off with one key; a click with Ctrl (or a double click) in it goes to the place in the text.
import { icon } from './icons.js';
import { T } from './i18n.js';
import { escapeHtml as esc } from './ui/dom.js';
import { PdfView } from './pdfview.js';
import { contextMenu } from './contextmenu.js';
import { desktop, invokeCommand, focusWindow } from './platform/native.js';
import { stepText } from './app.js';

export const CHANNEL = 'mylatex-preview';
export function makePreview(app) {
  let host = null; let page = null; let bar_ = null; let shown = null; let other = null; let away = null; let alive = 0;
  const channel = new BroadcastChannel(CHANNEL);
  const s = () => app.settings;
  const mine = () => Boolean(app.doc?.kind === 'tex' && !app.onStart);
  const P = {
    view: null, active: false,
    /** Is the preview beside the text now? */
    beside: () => mine() && s().previewOn && s().previewPlace === 'beside' && !app.focused,
    mount(el) {
      const old = page; host = el; host.innerHTML = '<div class="preview-bar"></div><div class="preview-pages"></div>'; bar_ = host.firstChild; page = host.lastChild;
      if (P.view) page.append(...old.childNodes);
      host.addEventListener('focusin', () => { if (!P.active) { P.active = true; app.barState(); } }); host.addEventListener('mousedown', () => { P.active = true; }, true);
      bar_.addEventListener('click', (e) => { const x = e.target.closest('[data-pv]'); if (!x || x.disabled) return; const v = P.view; ({ prev: () => v?.showPage(Math.max(0, v.current - 1)), next: () => v?.showPage(Math.min(v.sizes.length - 1, v.current + 1)), in: () => v?.stepZoom(1), out: () => v?.stepZoom(-1), width: () => v?.setZoom('width'), page: () => v?.setZoom('page'), two: () => v?.setAcross(v.across === 2 ? 1 : 2), build: () => app.act('build'), stop: () => app.act('buildStop'), window: () => app.previewWindow(), close: () => app.previewSwitch() })[x.dataset.pv](); P.bar(); });
      bar_.addEventListener('change', (e) => { if (e.target.id === 'preview-page') { const n = Number(e.target.value); if (n && P.view) P.view.showPage(Math.min(P.view.sizes.length, Math.max(1, n)) - 1); P.bar(); } });
      P.bar(); empty();
    },
    /** After another file, another setting: shows what there is to show. */
    apply() {
      if (!host) return; const p = app.project;
      const on = P.beside(); app.root.classList.toggle('with-preview', on);
      if (mine() && s().previewOn && s().previewPlace === 'window') openAway(); else if (away && !(s().previewOn && s().previewPlace === 'window')) closeAway();
      P.show(p); if (on) { P.arrange(); P.bar(); }
    },
    arrange() { if (P.view && P.beside()) { P.view.arrange(); P.view.update(); P.view.overlay(); } },
    show(p) {
      const pdf = mine() ? p?.pdf : null;
      if (!pdf) { if (P.view) { P.view.destroy(); P.view = null; shown = null; } empty(); P.bar(); return; }
      if (!P.view) {
        page.replaceChildren(); P.view = new PdfView(page, pdf.id, pdf.pages, { ...app.pageHooks(), scroll: () => { P.bar(); app.panels.scrolled(); }, menu: (e) => { P.active = true; contextMenu(app, e, true); }, source: (n, x, y) => app.syncBack(n, x, y).catch((error) => app.failed(error)) });
        P.view.mode = s().previewMode || null; if (!P.view.mode) P.view.zoom = s().previewZoom || 1; P.view.arrange(); P.view.update();
      } else if (shown !== pdf.id) P.view.swap(pdf.id, pdf.pages);
      if (shown !== pdf.id) { const another = other !== p; other = p; shown = pdf.id; if (another) P.view.el.scrollTop = 0; send(); app.panels.changed('edit'); }
      P.bar();
    },
    /** Typesetting has begun, goes on or is done. */
    working() { P.bar(); if (!P.view) empty(); if (away) channel.postMessage({ t: 'work', text: app.project?.busy ? stepText(app.project.step) : '' }); },
    page: () => P.view?.current ?? 0,
    point(list) { if (s().previewPlace === 'window') channel.postMessage({ t: 'point', list }); else P.view?.point(list); },
    bar() {
      if (!bar_) return; const v = P.view; const p = app.project; const busy = p?.busy; const off = v ? '' : 'disabled'; const b = (id, glyph, name, more = '') => `<button type="button" class="tool-button" data-pv="${id}" title="${esc(name)}" aria-label="${esc(name)}" ${more}>${icon(glyph)}</button>`;
      if (bar_.contains(document.activeElement) && document.activeElement.id === 'preview-page') return;
      const html = `${busy ? b('stop', 'stop', T('조판 멈추기 (Shift+F5)', 'Stop (Shift+F5)')) : b('build', 'play', T('조판하기 (F5)', 'Typeset (F5)'))}<span class="tool-sep"></span>${b('prev', 'chevronUp', T('이전 쪽', 'Previous page'), off)}<label class="preview-page-box"><input id="preview-page" type="text" inputmode="numeric" value="${v ? v.current + 1 || 1 : ''}" aria-label="${T('쪽', 'Page')}" ${off}/><span>/ ${v ? v.sizes.length : '—'}</span></label>${b('next', 'chevronDown', T('다음 쪽', 'Next page'), off)}
        <span class="preview-note">${busy ? `${icon('hourglass', 'icon tiny')}<span>${esc(stepText(p.step))}</span>` : ''}</span>${b('out', 'minus', T('축소', 'Smaller'), off)}<span class="preview-zoom">${v ? `${Math.round(v.zoom * 100)}%` : ''}</span>${b('in', 'plus', T('확대', 'Larger'), off)}${b('width', 'fitWidth', T('폭 맞춤', 'Fit the width'), `${off} aria-pressed="${v?.mode === 'width'}"`)}${b('page', 'fitPage', T('쪽 맞춤', 'Fit the page'), `${off} aria-pressed="${v?.mode === 'page'}"`)}${b('two', 'woSidePages', T('두 쪽씩', 'Two pages'), `${off} aria-pressed="${v?.across === 2}"`)}<span class="tool-sep"></span>${b('window', 'mdShow', T('따로 띄우기 (Ctrl+Alt+W)', 'In its own window (Ctrl+Alt+W)'))}${b('close', 'close', T('미리보기 끄기 (Ctrl+Alt+P)', 'Preview off (Ctrl+Alt+P)'))}`;
      if (bar_.said !== html) { bar_.said = html; bar_.innerHTML = html; }
    },
  };
  function empty() {
    if (!page || P.view) return; const p = app.project; const failed = p?.report && !p.report.pdf;
    page.innerHTML = `<div class="preview-empty">${icon(p?.busy ? 'hourglass' : failed ? 'warning' : 'pdfFile', 'icon big')}<p>${p?.busy ? esc(stepText(p.step)) : failed ? T('오류가 나서 PDF가 나오지 않았습니다. 아래쪽의 "문제"를 확인하세요', 'No PDF came out: see the problems below') : T('조판하면 여기에 결과가 나옵니다', 'The typeset pages are shown here')}</p>${p?.busy ? '' : `<button type="button" class="button primary" data-command="${failed ? 'showProblems' : 'build'}">${icon(failed ? 'warning' : 'play')}<span>${failed ? T('문제 보기', 'See the problems') : T('조판하기 (F5)', 'Typeset (F5)')}</span></button>`}</div>`;
  }

  // ───────────────────────── a window of its own: it holds an engine itself and is handed the PDF
  function send() { if (away && app.project?.pdf) channel.postMessage({ t: 'pdf', bytes: app.project.pdf.bytes, name: app.project.name, main: app.project.pdf.main }); }
  function openAway() {
    if (away) { if (away.focus && !away.closed) return; if (desktop) return; }
    if (desktop) { away = {}; invokeCommand('open_preview_window', { title: T('미리보기', 'Preview') }).catch((error) => { away = null; app.set({ previewPlace: 'beside' }); app.failed(error); }); return; }
    const u = new URL(location.href); u.search = '?view=preview'; u.hash = ''; away = window.open(u, 'mylatex-preview', 'width=820,height=1000');
    if (!away) { app.set({ previewPlace: 'beside' }); app.notice(T('브라우저가 새 창을 막았습니다. 이 사이트의 팝업을 허용해 주세요', 'The browser blocked the window; allow pop-ups for this site'), 'warning'); }
  }
  function closeAway() { channel.postMessage({ t: 'close' }); away = null; }
  channel.onmessage = ({ data: m }) => {
    if (m.t === 'ready') { away ??= {}; alive = Date.now(); channel.postMessage({ t: 'look', settings: s() }); send(); P.working(); } else if (m.t === 'source') app.syncBack(m.page, m.x, m.y).catch((error) => app.failed(error)); else if (m.t === 'build') app.act('build'); else if (m.t === 'link') app.openLink(m.url); else if (m.t === 'print') { focusWindow('main'); app.print(m.page).catch((error) => app.failed(error)); }
    // The window was closed: the pages come back beside the text.
    else if (m.t === 'closed' && away) { away = null; if (s().previewPlace === 'window') app.set({ previewPlace: 'beside' }); }
  };
  addEventListener('pagehide', () => channel.postMessage({ t: 'close' }));
  void alive;
  return P;
}
