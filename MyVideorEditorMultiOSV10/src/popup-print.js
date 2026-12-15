// The print window (popup kind "print", run by popup.js like popup-video.js): the printer, the copies and
// colour, the paper, orientation, scale and margins, the header and footer and the pages to print on the
// left; the document laid out in pages (print/paginate.js) on the right, with page navigation.
//
// The main window supplies the document and the printers (print-content) and prints (print-run → a render
// window, print/printhost.js). Print sends the job straight to the chosen printer — no system dialog — on
// Windows; Save as PDF writes a file. The page setup is kept between prints (print/printwin.js).
import {
  ALIGNS, FOOTERS, HEADERS, loadPrint, MARGINS, normalizePrint, pageCss, PAPERS, parseRanges, rangesText, sheetOf, storePrint, titleOf,
} from './print/printwin.js';
import { fitPreview, layoutPages, mountDoc, pageAtTop, showPage, standardsFrame } from './print/paginate.js';

/** The print window's state, new for every opening (params.at). */
function pr(h) {
  const at = h.P().at ?? 0;
  if (!h.state.print || h.state.print.at !== at) {
    h.state.print = {
      at, html: null, title: '', printers: null, stamp: 0, mounted: 0, pages: 0, current: 1, busy: false, status: '', laidOut: '', requested: false,
      setup: loadPrint(globalThis.localStorage), lang: null,
    };
  }
  return h.state.print;
}

/** Every choice has its icon (every button of a popup does). */
const MARGIN_ICONS = { normal: 'marginNormal', narrow: 'marginNarrow', wide: 'marginWide', custom: 'ruler' };
const HEADER_ICONS = { none: 'hfNone', title: 'textTitle', titleDate: 'calendar' };
const FOOTER_ICONS = { none: 'hfNone', page: 'pageNumber', pageTotal: 'viewPages' };
const ALIGN_ICONS = { left: 'textAlignLeft', center: 'textAlignCenter', right: 'textAlignRight' };

const isFilePrinter = (P, name) => (P.printers?.filePrinters ?? []).includes(name);
function chosenPrinter(P) {
  const list = P.printers?.printers ?? [];
  return list.includes(P.setup.printer) ? P.setup.printer : P.printers?.defaultPrinter || list[0] || '';
}
const selectedPages = (P) => (P.setup.range === 'range' ? parseRanges(P.setup.rangeText, P.pages) : null);
/** The header's title and date (the document's name, today in the app's language). */
const printMeta = (h, P) => ({
  title: P.title || titleOf(P.html),
  date: new Date().toLocaleDateString(h.L() === 'en' ? 'en-US' : 'ko-KR', { year: 'numeric', month: 'long', day: 'numeric' }),
});
const paperName = (h, id) => (id === 'custom' ? h.t('print.paper.custom') : id);

function update(h, patch) {
  const P = pr(h);
  P.setup = normalizePrint({ ...P.setup, ...patch });
  storePrint(globalThis.localStorage, P.setup);
  h.render();
}

function settingsHtml(h, P) {
  const { t, row, segmented, numberField, escapeHtml: esc } = h;
  const p = P.setup;
  const printers = P.printers?.printers ?? [];
  const printer = chosenPrinter(P);
  const pages = selectedPages(P);
  const rangeBad = p.range === 'range' && !pages && P.pages > 0;
  const head = (glyph, text) => `<h3 class="print-head">${h.icon(glyph)}<span>${esc(text)}</span></h3>`;
  const mm = (field, value, min, max, label) => numberField(`print:${field}`, value, min, max, 1, ' mm', label);
  const printerRow = h.desktop && printers.length
    ? row('print', t('print.printer'), `<select data-video-field="printer" data-icon="print" aria-label="${esc(t('print.printer'))}">${printers.map((name) => `<option value="${esc(name)}" data-icon="${isFilePrinter(P, name) ? 'pdfFile' : 'print'}" ${name === printer ? 'selected' : ''}>${esc(name)}${name === P.printers.defaultPrinter ? ` (${esc(t('print.default'))})` : ''}</option>`).join('')}</select>`)
    : row('print', t('print.printer'), `<span class="muted print-printer-note">${esc(h.desktop ? (P.printers ? t('print.systemDialog') : t('print.loadingPrinters')) : t('print.browserDialog'))}</span>`);
  return [
    head('print', t('print.printerSection')),
    printerRow,
    isFilePrinter(P, printer) ? `<div class="print-note">${h.icon('info')}<span>${esc(t('print.fileNote'))}</span></div>` : '',
    row('copy', t('print.copies'), numberField('print:copies', p.copies, 1, 99, 1, '', t('print.copies'))),
    row('palette', t('print.color'), segmented('color', [['color', t('print.colorColor'), 'palette'], ['gray', t('print.colorGray'), 'printGray']], p.color, 'data-video')),
    head('pageSetup', t('print.pageSection')),
    row('pageSetup', t('print.paper'), `<select data-video-field="paper" data-icon="pageSetup" aria-label="${esc(t('print.paper'))}">${[...Object.entries(PAPERS).map(([id, [pw, ph]]) => [id, `${paperName(h, id)} (${pw} × ${ph} mm)`]), ['custom', t('print.paper.custom')]].map(([id, label]) => `<option value="${id}" ${p.paper === id ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`),
    p.paper === 'custom' ? row('ruler', `${t('print.paperWidth')} × ${t('print.paperHeight')}`, `${mm('customWidth', p.customWidth, 50, 1000, t('print.paperWidth'))}${mm('customHeight', p.customHeight, 50, 1000, t('print.paperHeight'))}`, `${t('print.paperWidth')} × ${t('print.paperHeight')}`, 'print-pair') : '',
    row('rotateRight', t('print.orientation'), segmented('orientation', [['portrait', t('print.portrait'), 'pagePortrait'], ['landscape', t('print.landscape'), 'pageLandscape']], p.orientation, 'data-video')),
    row('zoomIn', t('print.scale'), numberField('print:scale', p.scale, 25, 200, 5, '%', t('print.scale'))),
    head('fitPage', t('print.marginSection')),
    row('fitPage', t('print.margins'), segmented('margins', [...Object.keys(MARGINS), 'custom'].map((id) => [id, t(`print.margin.${id}`), MARGIN_ICONS[id]]), p.margins, 'data-video')),
    row('valignTop', `${t('print.marginTop')} · ${t('print.marginBottom')}`, `${mm('marginTop', p.marginTop, 0, 60, t('print.marginTop'))}${mm('marginBottom', p.marginBottom, 0, 60, t('print.marginBottom'))}`, `${t('print.marginTop')} · ${t('print.marginBottom')}`, 'print-pair'),
    row('alignLeft', `${t('print.marginLeft')} · ${t('print.marginRight')}`, `${mm('marginLeft', p.marginLeft, 0, 60, t('print.marginLeft'))}${mm('marginRight', p.marginRight, 0, 60, t('print.marginRight'))}`, `${t('print.marginLeft')} · ${t('print.marginRight')}`, 'print-pair'),
    head('pageHeader', t('print.hfSection')),
    row('pageHeader', t('print.header'), segmented('header', HEADERS.map((id) => [id, t(`print.header.${id}`), HEADER_ICONS[id]]), p.header, 'data-video')),
    row('pageFooter', t('print.footer'), segmented('footer', FOOTERS.map((id) => [id, t(`print.footer.${id}`), FOOTER_ICONS[id]]), p.footer, 'data-video')),
    row('textAlignCenter', t('print.hfAlign'), segmented('hfAlign', ALIGNS.map((id) => [id, t(`print.align.${id}`), ALIGN_ICONS[id]]), p.hfAlign, 'data-video')),
    h.toggle('firstPagePlain', t('print.firstPagePlain'), 'coverPage', p.firstPagePlain, 'data-video-field'),
    head('list', t('print.rangeSection')),
    row('list', t('print.pages'), `${segmented('range', [['all', t('print.all'), 'selectAll'], ['range', t('print.range'), 'list']], p.range, 'data-video')}<input type="text" data-video-field="rangeText" class="print-range ${rangeBad ? 'invalid' : ''}" value="${esc(p.rangeText)}" placeholder="${esc(t('print.rangePh'))}" ${p.range === 'range' ? '' : 'disabled'} aria-label="${esc(t('print.range'))}" title="${esc(t('print.range'))}" />`),
  ].join('');
}

function navHtml(h, P) {
  const { t, escapeHtml: esc } = h;
  const [w, hh] = sheetOf(P.setup);
  return `<div class="print-nav">
      <button class="icon-button" data-video="page" data-value="-1" title="${esc(t('common.prevPage'))}" aria-label="${esc(t('common.prevPage'))}" ${P.current <= 1 ? 'disabled' : ''}>${h.icon('chevronLeft')}</button>
      <span class="print-pageno"><b id="print-current">${P.pages ? P.current : '–'}</b> / <span id="print-total">${P.pages || '–'}</span></span>
      <button class="icon-button" data-video="page" data-value="1" title="${esc(t('common.nextPage'))}" aria-label="${esc(t('common.nextPage'))}" ${P.current >= P.pages ? 'disabled' : ''}>${h.icon('chevronRight')}</button>
      <span class="grow"></span><span class="muted print-paper">${esc(`${paperName(h, P.setup.paper)} · ${t(`print.${P.setup.orientation}`)} · ${Math.round(w)} × ${Math.round(hh)} mm`)}</span></div>`;
}

function render(h) {
  const P = pr(h);
  const { t, root, escapeHtml: esc } = h;
  if (!P.requested) { P.requested = true; h.action('print-content'); }
  const rebuild = !root.querySelector('.print-window') || P.lang !== h.L();
  if (rebuild) {
    P.lang = h.L();
    P.mounted = 0;
    P.laidOut = '';
    root.innerHTML = h.frame({
      glyph: 'print', title: P.title ? `${t('print.title')} — ${P.title}` : t('print.title'),
      body: `<div class="print-window"><aside class="print-settings"></aside><section class="print-preview"><div class="print-nav"></div><div class="print-frame-wrap"><iframe class="print-frame" title="${esc(t('print.preview'))}"></iframe><div class="print-busy">${h.icon('hourglass', 'icon big')}<span class="print-busy-text">${esc(t('print.preparing'))}</span></div></div></section></div>`,
      foot: `<span class="muted print-summary" id="print-summary"></span><span class="grow"></span>${h.desktop ? h.button('print-pdf', t('print.savePdf'), 'pdfFile', '', '', 'data-video="pdf"') : ''}${h.button('close', t('common.cancel'), 'close')}${h.button('print-run', t('print.print'), 'print', 'primary', '', 'data-video="run"')}`,
    });
    const iframe = root.querySelector('.print-frame');
    standardsFrame(iframe);
    iframe.contentWindow?.addEventListener('scroll', () => {
      const n = pageAtTop(iframe);
      if (n !== P.current) { P.current = n; updateNav(h); }
    }, { passive: true });
    new ResizeObserver(() => fitPreview(iframe, P.setup, selectedPages(P))).observe(iframe);
    h.ready();
  }
  const host = root.querySelector('.print-settings');
  const focused = document.activeElement?.dataset?.videoField;
  const scroll = host.scrollTop;
  host.innerHTML = settingsHtml(h, P);
  host.scrollTop = scroll;
  if (focused === 'rangeText') {
    const input = host.querySelector('[data-video-field="rangeText"]');
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
  }
  root.querySelector('.print-nav').outerHTML = navHtml(h, P);
  const pages = selectedPages(P);
  const rangeBad = P.setup.range === 'range' && !pages && P.pages > 0;
  const summary = P.pages ? t('print.summary', { pages: pages ? pages.length : P.pages, sheets: (pages ? pages.length : P.pages) * P.setup.copies }) : t('print.layingOut');
  root.querySelector('#print-summary').textContent = P.status || summary;
  for (const button of root.querySelectorAll('[data-video="run"], [data-video="pdf"]')) button.disabled = P.busy || !P.pages || rangeBad;
  root.querySelector('.print-busy').hidden = !P.busy && Boolean(P.pages);
  relayout(h);
}

function updateNav(h) {
  const P = pr(h);
  const current = h.root.querySelector('#print-current');
  if (current) current.textContent = String(P.current);
  const [prev, next] = h.root.querySelectorAll('[data-video="page"]');
  if (prev) prev.disabled = P.current <= 1;
  if (next) next.disabled = P.current >= P.pages;
}

/** Lays the pages out again when the document or the page setup changed (paper, orientation, margins …). */
let layoutTimer = 0;
function relayout(h) {
  const P = pr(h);
  const iframe = h.root.querySelector('.print-frame');
  if (!iframe || !P.html) return;
  const { printer, copies, range, rangeText, ...layout } = P.setup;
  const key = JSON.stringify([P.stamp, layout, printMeta(h, P)]);
  if (key === P.laidOut) { fitPreview(iframe, P.setup, selectedPages(P)); return; }
  clearTimeout(layoutTimer);
  layoutTimer = setTimeout(async () => {
    P.laidOut = key;
    P.busy = true;
    h.root.querySelector('.print-busy').hidden = false;
    h.root.querySelector('.print-busy-text').textContent = h.t('print.layingOut');
    try {
      const doc = iframe.contentDocument;
      if (P.mounted !== P.stamp) { mountDoc(doc, P.html); P.mounted = P.stamp; }
      P.pages = await layoutPages(doc, P.setup, printMeta(h, P), { preview: true });
      P.current = 1;
      P.status = '';
      P.layouts = (P.layouts ?? 0) + 1;
    } catch (error) {
      P.status = `${h.t('print.failed')}: ${h.native.errorText(error)}`;
    }
    P.busy = false;
    h.render();
    fitPreview(iframe, P.setup, selectedPages(P));
    iframe.contentWindow?.scrollTo(0, 0);
  }, 120);
}

/** What the main window prints: the page setup, its CSS, the printer and the pages. */
function printJob(h, P, mode) {
  const p = P.setup;
  const [widthMm, heightMm] = sheetOf(p);
  const pages = selectedPages(P);
  return {
    mode, css: pageCss(p), setup: p, meta: printMeta(h, P), printer: chosenPrinter(P), copies: p.copies, widthMm, heightMm,
    pageRanges: pages ? rangesText(pages) : '',
  };
}

function start(h, mode) {
  const P = pr(h);
  if (P.busy || !P.pages) return;
  P.busy = true;
  P.status = h.t(mode === 'pdf' ? 'print.savingPdf' : 'print.printing');
  h.render();
  h.action('print-run', printJob(h, P, mode));
}

const printPopup = {
  render,
  click(target, event, h) {
    const P = pr(h);
    const what = target.dataset.video;
    const value = target.dataset.value;
    if (what === 'run') return start(h, 'direct');
    if (what === 'pdf') return start(h, 'pdf');
    if (what === 'page') {
      P.current = Math.max(1, Math.min(P.pages, P.current + Number(value)));
      showPage(h.root.querySelector('.print-frame'), P.current);
      return updateNav(h);
    }
    if (['color', 'orientation', 'margins', 'header', 'footer', 'hfAlign', 'range'].includes(what)) return update(h, { [what]: value });
    return undefined;
  },
  change(target, event, h) {
    const field = target.dataset.videoField;
    if (field === 'firstPagePlain') return update(h, { firstPagePlain: target.checked });
    if (field === 'printer' || field === 'paper' || field === 'rangeText') return update(h, { [field]: target.value });
    return undefined;
  },
  input(target, event, h) {
    if (target.dataset.videoField === 'rangeText') update(h, { rangeText: target.value });
  },
  stepper(scope, field, value, h) {
    if (scope !== 'print') return;
    const margin = /^margin/.test(field);
    update(h, margin ? { margins: 'custom', [field]: value } : { [field]: value });
  },
  message(message, h) {
    const P = pr(h);
    if (message?.type === 'print-content') {
      P.html = message.html;
      P.title = message.title ?? '';
      P.printers = message.printers ?? { printers: [], defaultPrinter: '', filePrinters: [] };
      P.stamp += 1;
      P.status = '';
      P.lang = null; // the title row shows the document's name
      h.render();
      return true;
    }
    if (message?.type === 'print-done') {
      P.busy = false;
      P.status = message.ok ? '' : `${h.t('print.failed')}: ${message.error ?? ''}`;
      if (message.ok && !message.keep) { h.close({ printed: true }); return true; }
      h.render();
      return true;
    }
    return false;
  },
};

export const PRINT_POPUPS = { print: printPopup };
