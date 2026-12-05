// The print window: settings on the left (printer, copies, pages; paper, orientation, margins, scale,
// pages per sheet; colour, two-sided, backgrounds, header and footer — labels and controls in two
// aligned columns), the document on its paper on the right (page breaks marked, the page count below),
// then Cancel / System dialog… / Print.
//
// Print sends the pages straight to the chosen printer (desktop, Windows: WebView2 with the printer's
// name, no second dialog). A printer that writes a file (a PDF or XPS printer) asks
// for the file name and gets a PDF. In the browser, or with "System dialog…", the system's print dialog
// opens with the page size, margins and scale set by CSS.
//
// On the desktop this runs in a window of its own (winbridge.js). To print, that window hides itself,
// puts the document in place of its own page and has WebView2 print that page; then it closes. The
// same path with params.mode === 'pdf' (Export → PDF) never shows the window: it only writes the file.
import { openDialog } from './dialog.js';
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { runInWindow, useWindows } from './winbridge.js';
import * as native from '../platform/native.js';
import { composeHtml, measurePages, alignParts } from './printparts.js';
import { COVER_ALIGNS, HEADER_ALIGNS, NUMBER_FORMATS, NUMBER_POSITIONS, PAGE_FIELDS, numberParts, partsText, slotTexts } from '../domain/printdecor.js';

const FIELD_GLYPHS = { title: 'heading', subtitle: 'textTool', author: 'user', department: 'department', organization: 'home', version: 'tag', date: 'calendar', modified: 'clock', docNumber: 'listOrdered', status: 'flag', keywords: 'tag', description: 'notes' };
import { today as todayText } from '../domain/docmeta.js';

/** The print window's size (the setup column holds the document parts too). */
export const PRINT_SIZE = { width: 1180, height: 860 };

export const PAPERS = {
  A4: [210, 297], A3: [297, 420], A5: [148, 210], A6: [105, 148], B4: [250, 353], B5: [176, 250],
  Letter: [216, 279], Legal: [216, 356], Tabloid: [279, 432],
};
export const MARGINS = { normal: 15, narrow: 6, wide: 25, none: 0, custom: null };
export const PER_SHEET = [1, 2, 4, 6, 9, 16];
const COLORS = ['default', 'color', 'grayscale'];
const DUPLEX = ['default', 'one', 'long', 'short'];
const PX_PER_MM = 96 / 25.4;
const STORE = 'mytextmaster.print';
const clampInt = (v, lo, hi, d) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : d);

/** The print options: the last ones used (a broken or missing value is the default). */
export function loadPrintOptions(storage = globalThis.localStorage) {
  let saved = {};
  try { saved = JSON.parse(storage?.getItem(STORE) ?? '{}') ?? {}; } catch { saved = {}; }
  return {
    printer: typeof saved.printer === 'string' ? saved.printer : '',
    copies: clampInt(saved.copies, 1, 999, 1),
    pageRanges: typeof saved.pageRanges === 'string' ? saved.pageRanges : '',
    collate: saved.collate !== false,
    paper: PAPERS[saved.paper] ? saved.paper : 'A4',
    landscape: saved.landscape === true,
    margin: saved.margin in MARGINS ? saved.margin : 'normal',
    marginMm: clampInt(saved.marginMm, 0, 50, 15),
    scale: Number.isFinite(saved.scale) ? Math.min(200, Math.max(50, saved.scale)) : 100,
    perSheet: PER_SHEET.includes(saved.perSheet) ? saved.perSheet : 1,
    color: COLORS.includes(saved.color) ? saved.color : 'default',
    duplex: DUPLEX.includes(saved.duplex) ? saved.duplex : 'default',
    background: saved.background !== false,
    headerFooter: saved.headerFooter === true,
  };
}

/** The margin in millimetres (a preset, or the user's own). */
export const marginOf = (o) => (o.margin === 'custom' ? o.marginMm : MARGINS[o.margin] ?? 15);

/** The paper's (width, height) in millimetres, turned for landscape. */
export function paperOf(o) {
  const [w, h] = PAPERS[o.paper] ?? PAPERS.A4;
  return o.landscape ? [h, w] : [w, h];
}

/** "1-3, 5" as the print settings take it; null when it is not a list of pages and ranges. */
export function normalizeRanges(text) {
  const parts = String(text ?? '').split(/[,;\s]+/).filter(Boolean);
  const out = [];
  for (const part of parts) {
    const m = /^(\d+)(?:-(\d*))?$/.exec(part);
    if (!m || Number(m[1]) < 1 || (m[2] && Number(m[2]) < Number(m[1]))) return null;
    out.push(m[2] !== undefined ? `${m[1]}-${m[2]}` : m[1]);
  }
  return out.join(', ');
}

/** The style that makes the page print with these options. */
export function printStyle(o) {
  const [w, h] = paperOf(o);
  return `@page { size: ${w}mm ${h}mm; margin: ${marginOf(o)}mm; } html { zoom: ${o.scale / 100}; } ${o.background ? 'html, body, * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }' : ''}`;
}

/** The page's HTML with the print style added at the end of its head. */
export const withPrintStyle = (html, o) => (/<\/head>/i.test(html) ? html.replace(/<\/head>/i, `<style data-print>${printStyle(o)}</style></head>`) : `<style data-print>${printStyle(o)}</style>${html}`);

/** What WebView2 is told (printing.rs PrintJob). */
export function printJob(o, printer = o.printer) {
  const [widthMm, heightMm] = paperOf(o);
  return {
    printer, copies: o.copies, widthMm, heightMm, marginMm: marginOf(o), pageRanges: normalizeRanges(o.pageRanges) ?? '',
    backgrounds: o.background, headerFooter: o.headerFooter, color: o.color === 'default' ? '' : o.color,
    duplex: o.duplex === 'default' ? '' : o.duplex, pagesPerSide: o.perSheet, collate: o.collate,
  };
}

const isFilePrinter = (list, name) => (list.filePrinters ?? []).includes(name) || /\b(pdf|xps)\b/i.test(name) || /onenote/i.test(name);

export function openPrint(params) {
  return useWindows() ? runInWindow('print', params, { title: t('print.title'), ...PRINT_SIZE, resizable: true, fixed: true }) : renderPrint(params);
}

/** Export → PDF: the same pages written to `path`, through a print window that never shows. */
export function exportPdf({ html, title, path, decor }) {
  return runInWindow('print', { html, title, mode: 'pdf', path, decor }, { title: t('print.title'), width: 400, height: 300, fixed: true });
}

/**
 * This window's page becomes the document, then WebView2 prints it (or writes the PDF).
 * Only in a print window of its own: the window hides first, and closes afterwards.
 */
async function printThisWindow(html, job, path) {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().hide().catch(() => {});
  document.open();
  document.write(html);
  document.close();
  // The page and its pictures and fonts loaded (a hidden window gets no animation frames: timers only).
  const until = Date.now() + 8000;
  while (Date.now() < until && (document.readyState !== 'complete' || [...document.images].some((img) => !img.complete))) await new Promise((resolve) => setTimeout(resolve, 50));
  await Promise.race([document.fonts?.ready, new Promise((resolve) => setTimeout(resolve, 2000))]);
  await new Promise((resolve) => setTimeout(resolve, 120));
  if (path) await native.printToPdf(job, path);
  else await native.printDirect(job);
}

const errorText = (error) => {
  const text = String(error?.message ?? error ?? '');
  return { 'printer-unavailable': t('print.unavailable'), 'print-failed': t('print.failed'), 'pdf-failed': t('print.failed'), 'no-answer': t('print.noAnswer') }[text] ?? text;
};

/** The page through the system's print dialog, from a frame of its own (the browser, or "System dialog…"). */
async function printWithDialog(html, o) {
  const job = document.createElement('iframe');
  job.className = 'print-frame';
  job.setAttribute('sandbox', 'allow-same-origin allow-modals');
  document.body.appendChild(job);
  await new Promise((resolve) => { job.addEventListener('load', resolve, { once: true }); job.srcdoc = withPrintStyle(html, o); });
  await new Promise((resolve) => setTimeout(resolve, 150));
  try { job.contentWindow.focus(); job.contentWindow.print(); } finally { setTimeout(() => job.remove(), 1000); }
}

const MAX_PREVIEW_PAGES = 60;

/**
 * The page as it prints: the document with the chosen parts (cover, contents, figures), the header,
 * footer and page numbers, and the contents' page numbers measured for this paper, margin and scale.
 * Without `d` (a picture) it is the page as given. → { page, pages }
 */
export async function composeForPrint(html, d, o) {
  const [w, h] = paperOf(o);
  const m = marginOf(o);
  const s = o.scale / 100;
  const innerW = Math.max(10, w - 2 * m) * PX_PER_MM / s;
  const innerH = Math.max(10, h - 2 * m) * PX_PER_MM / s;
  let page = d ? composeHtml(html, d) : html;
  const { pageMap, pages } = await measurePages(page, innerW, innerH);
  if (d && (d.toc || d.figures) && d.tocNumbers) page = composeHtml(html, d, { pageMap });
  return { page, pages };
}

/** The document-part switches of the print window (a copy of the settings: only this print changes). */
const DECOR_TOGGLES = [['cover', 'printCover', 'coverPage'], ['toc', 'printToc', 'toc'], ['figures', 'printFigures', 'figureList']];

/**
 * The print window. Answers 'printed', 'cancel', 'pdf:<path>' (a file printer or Export → PDF) or
 * 'error:<message>'. `decor` (domain/printdecor.js decorFromSettings + labels) adds the cover, contents,
 * list of figures, header, footer and page numbers; the window can turn each on or off for this print.
 */
export async function renderPrint({ html, title, mode, path, decor }) {
  const o = loadPrintOptions();
  const d = decor ? JSON.parse(JSON.stringify(decor)) : null;
  if (mode === 'pdf') {
    try {
      const { page } = await composeForPrint(html, d, o);
      await printThisWindow(withPrintStyle(page, o), printJob(o, ''), path);
      return `pdf:${path}`;
    } catch (error) { return `error:${errorText(error)}`; }
  }
  const direct = useWindows();
  const printers = direct ? await native.listPrinters().catch(() => ({ printers: [], defaultPrinter: '', filePrinters: [] })) : { printers: [], defaultPrinter: '', filePrinters: [] };
  if (!printers.printers.includes(o.printer)) o.printer = printers.defaultPrinter || printers.printers[0] || '';
  const canDirect = direct && printers.printers.length > 0;
  const save = () => { try { globalThis.localStorage?.setItem(STORE, JSON.stringify(o)); } catch { /* private mode */ } };
  const row = (glyph, label, control, extra = '') => `<div class="print-row" ${extra}><span class="print-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="print-control">${control}</span></div>`;
  const select = (key, options) => `<select data-print="${key}">${options.map(([value, label]) => `<option value="${escapeHtml(value)}" ${String(o[key]) === String(value) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
  const toggle = (key) => `<label class="switch-wrap"><input type="checkbox" data-print="${key}" ${o[key] ? 'checked' : ''}/><span class="switch"></span></label>`;
  const decorToggle = (key, on) => `<label class="switch-wrap"><input type="checkbox" data-decor="${key}" ${on ? 'checked' : ''}/><span class="switch"></span></label>`;
  const decorSelect = (key, value, options) => `<select data-decor="${key}">${options.map(([v, label]) => `<option value="${escapeHtml(v)}" ${String(v) === String(value) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
  const section = (glyph, label) => `<h3 class="print-setup-title">${icon(glyph)}<span>${escapeHtml(label)}</span></h3>`;
  const printerControl = canDirect
    ? select('printer', printers.printers.map((name) => [name, name === printers.defaultPrinter ? `${name} (${t('print.default')})` : name]))
    : `<span class="muted print-system">${escapeHtml(t('print.systemOnly'))}</span>`;
  const alignOptions = HEADER_ALIGNS.map((a) => [a, t(`align.${a}`)]);
  // One row per field this document has: where it goes on each page (or nowhere).
  const placeOptions = [['', t('pos.none')], ...NUMBER_POSITIONS.map((p) => [p, t(`pos.${p}`)])];
  const fieldRows = (dd) => {
    const have = PAGE_FIELDS.filter((f) => dd.meta?.[f]);
    if (!have.length) return `<p class="muted print-note">${icon('info')}<span>${escapeHtml(t('print.noFields'))}</span></p>`;
    const coverAligns = [['', t('align.inherit')], ...COVER_ALIGNS.map((a) => [a, t(`align.${a}`)])];
    return have.map((f) => row(FIELD_GLYPHS[f] ?? 'tag', t(`meta.${f}`), `<span class="pw-field-ctl">${f === 'title' ? '' : decorSelect(`coverFieldAlign.${f}`, dd.coverFieldAlign?.[f] ?? '', coverAligns).replace('<select ', `<select title="${escapeHtml(t('settings.fieldCoverAlign'))}" `)}${decorSelect(`fieldPos.${f}`, dd.fieldPos?.[f] ?? '', placeOptions).replace('<select ', `<select title="${escapeHtml(t('settings.fieldPage'))}" `)}</span>`, `data-field-row="${f}" title="${escapeHtml(String(dd.meta[f]))}"`)).join('');
  };
  const decorRows = d ? `
      ${section('docInfo', t('print.sectionDocument'))}
      ${DECOR_TOGGLES.map(([key, , glyph]) => row(glyph, t(`print.part.${key}`), decorToggle(key, d[key]))).join('')}
      ${row('pageHeader', t('print.header'), `${decorToggle('header.on', d.header.on)}${decorSelect('header.align', d.header.align, alignOptions)}`)}
      ${row('pageFooter', t('print.footer'), `${decorToggle('footer.on', d.footer.on)}${decorSelect('footer.align', d.footer.align, alignOptions)}`)}
      ${row('pageNumber', t('print.pageNumber'), `${decorToggle('number.on', d.number.on)}${decorSelect('number.format', d.number.format, NUMBER_FORMATS.filter((f) => f !== 'custom' || d.number.format === 'custom').map((f) => [f, numberFormatLabel(f, d)]))}`)}
      ${row('pageSetup', t('print.pageNumberPos'), decorSelect('number.pos', d.number.pos, NUMBER_POSITIONS.map((p) => [p, t(`pos.${p}`)])))}
      ${section('tag', t('print.sectionFields'))}
      ${row('alignCenter', t('settings.printCoverAlign'), decorSelect('coverAlign', d.coverAlign, COVER_ALIGNS.map((a) => [a, t(`align.${a}`)])))}
      ${row('tag', t('print.fieldLabels'), decorToggle('fieldLabels', d.fieldLabels))}
      ${fieldRows(d)}` : '';
  const setup = `<aside class="print-setup">
      ${section('print', t('print.sectionPrinter'))}
      ${row('print', t('print.printer'), printerControl)}
      ${row('copy', t('print.copies'), `<input type="number" min="1" max="999" step="1" value="${o.copies}" data-print="copies" class="print-number"/>`)}
      ${row('reportPages', t('print.pageRange'), `<input type="text" value="${escapeHtml(o.pageRanges)}" data-print="pageRanges" placeholder="${escapeHtml(t('print.pageRangeHint'))}" spellcheck="false"/>`)}
      ${row('list', t('print.collate'), toggle('collate'))}
      ${section('pageSetup', t('print.setup'))}
      ${row('file', t('print.paper'), select('paper', Object.entries(PAPERS).map(([id, [w, h]]) => [id, `${id} (${w} × ${h} mm)`])))}
      ${row('rotateRight', t('print.orientation'), `<span class="segmented"><button type="button" class="segment ${o.landscape ? '' : 'active'}" data-print-orientation="portrait">${icon('file')}<span>${escapeHtml(t('print.portrait'))}</span></button><button type="button" class="segment ${o.landscape ? 'active' : ''}" data-print-orientation="landscape">${icon('rotateRight')}<span>${escapeHtml(t('print.landscape'))}</span></button></span>`)}
      ${row('columns', t('print.margins'), `${select('margin', Object.entries(MARGINS).map(([id, mm]) => [id, mm === null ? t('print.margin.custom') : `${t(`print.margin.${id}`)} (${mm} mm)`]))}<input type="number" min="0" max="50" step="1" value="${o.marginMm}" data-print="marginMm" class="print-number print-margin-mm" ${o.margin === 'custom' ? '' : 'hidden'}/>`)}
      ${row('zoomIn', t('print.scale'), `<input type="range" min="50" max="200" step="5" value="${o.scale}" data-print="scale"/><output>${o.scale}%</output>`)}
      ${row('viewSplit', t('print.perSheet'), select('perSheet', PER_SHEET.map((n) => [n, String(n)])))}
      ${decorRows}
      ${section('gear', t('print.sectionOptions'))}
      ${row('palette', t('print.color'), select('color', COLORS.map((id) => [id, t(`print.color.${id}`)])))}
      ${row('copy', t('print.duplex'), select('duplex', DUPLEX.map((id) => [id, t(`print.duplex.${id}`)])))}
      ${row('palette', t('print.background'), toggle('background'))}
      ${row('file', t('print.headerFooter'), `${toggle('headerFooter')}<span class="muted print-hint">${escapeHtml(t('print.headerFooterHint'))}</span>`)}
      ${row('reportPages', t('print.pages'), '<b class="print-pages">—</b>')}
      <p class="muted print-note">${icon('info')}<span>${escapeHtml(t(canDirect ? 'print.noteDirect' : 'print.note'))}</span></p>
    </aside>`;
  const preview = `<section class="pw-preview" aria-label="${escapeHtml(t('print.preview'))}"><div class="pw-stage"><div class="pw-pages"></div></div></section>`;

  // The page as it prints now (composed for the current paper and parts), and its page count.
  let current = html;
  let pageCount = 1;
  let drawing = Promise.resolve();
  let token = 0;
  const today = todayText();
  /** One paper per page: header / footer / number texts in its margins, the page's slice of the document in its printable area. */
  const draw = async (box) => {
    const mine = ++token;
    const { page, pages } = await composeForPrint(html, d, o);
    if (mine !== token || !box.isConnected) return;
    current = page;
    pageCount = pages;
    const [w, h] = paperOf(o);
    const m = marginOf(o);
    const s = o.scale / 100;
    const W = w * PX_PER_MM;
    const H = h * PX_PER_MM;
    const M = m * PX_PER_MM;
    const innerW = (W - 2 * M) / s;
    const innerH = (H - 2 * M) / s;
    const shown = Math.min(pages, MAX_PREVIEW_PAGES);
    const frameHtml = /<\/head>/i.test(page) ? page.replace(/<\/head>/i, '<style>html,body{overflow:hidden!important;scrollbar-width:none}</style></head>') : page;
    const slotHtml = (i) => (d ? Object.entries(slotTexts(d, i + 1, pages, today)).map(([slot, text]) => `<div class="pw-slot ${slot}" style="${slot.startsWith('top') ? `top:0;height:${M}px` : `bottom:0;height:${M}px`};left:${M}px;right:${M}px">${escapeHtml(text)}</div>`).join('') : '');
    const host = box.querySelector('.pw-pages');
    host.innerHTML = Array.from({ length: shown }, (_, i) => `<div class="pw-sheet ${o.background ? '' : 'no-background'}" style="width:${W}px;height:${H}px" data-page="${i + 1}">
        <div class="pw-clip" style="left:${M}px;top:${M}px;width:${W - 2 * M}px;height:${H - 2 * M}px;${o.color === 'grayscale' ? 'filter:grayscale(1)' : ''}"><iframe class="pw-page" title="${escapeHtml(title)} — ${i + 1}" sandbox="allow-same-origin" ${i > 2 ? 'loading="lazy"' : ''} style="width:${innerW}px;height:${innerH}px;transform:scale(${s})"></iframe></div>
        ${slotHtml(i)}<span class="pw-no">${i + 1} / ${pages}</span></div>`).join('') + (pages > shown ? `<p class="pw-more">${escapeHtml(t('print.previewMore', { n: shown, total: pages }))}</p>` : '');
    const frames = [...host.querySelectorAll('.pw-page')];
    const loads = frames.map((frame, i) => new Promise((resolve) => {
      frame.addEventListener('load', () => {
        const doc = frame.contentDocument;
        if (doc?.documentElement) { alignParts(doc, innerH); doc.defaultView.scrollTo(0, i * innerH); }
        resolve();
      }, { once: true });
      frame.srcdoc = frameHtml;
    }));
    fit(box);
    await loads[0];
    if (mine !== token) return;
    const sheets = Math.ceil(pages / o.perSheet);
    box.querySelector('.print-pages').textContent = t('print.pageCount', { n: pages }) + (o.perSheet > 1 ? ` · ${t('print.sheetCount', { n: sheets })}` : '');
    // Tests (and nothing else) wait for this: the preview shows the current options.
    host.dataset.state = 'ready';
  };
  /** The papers fit the preview's width. */
  const fit = (box) => {
    const host = box.querySelector('.pw-pages');
    const stage = box.querySelector('.pw-stage');
    const W = paperOf(o)[0] * PX_PER_MM;
    const scale = Math.min(1, (stage.clientWidth - 40) / W);
    host.style.transform = `scale(${scale})`;
    host.style.width = `${W}px`;
    host.style.marginBottom = `${-(1 - scale) * host.scrollHeight}px`;
  };
  let redrawTimer = 0;
  const redraw = (box) => { box.querySelector('.pw-pages').dataset.state = 'busy'; clearTimeout(redrawTimer); redrawTimer = setTimeout(() => { drawing = draw(box); }, 60); };
  const read = (el) => {
    const key = el.dataset.print;
    if (el.type === 'checkbox') return el.checked;
    if (key === 'scale' || key === 'perSheet') return Number(el.value);
    if (key === 'copies') return clampInt(el.value, 1, 999, 1);
    if (key === 'marginMm') return clampInt(el.value, 0, 50, 15);
    return el.value;
  };
  const setDecor = (path, value) => {
    const [a, b] = path.split('.');
    if (b) (d[a] ||= {})[b] = value; else d[a] = value;
  };
  let answer = 'printed';

  const buttons = [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }];
  if (canDirect) buttons.push({ id: 'dialog', label: t('print.systemDialog'), icon: 'pageSetup', tip: t('print.systemDialogTip') });
  buttons.push({ id: 'print', label: t(canDirect ? 'print.printNow' : 'print.print'), icon: 'print', primary: true });

  const result = await openDialog({
    id: 'print', title: t('print.title'), icon: 'print', width: PRINT_SIZE.width, height: PRINT_SIZE.height, className: 'print-dialog',
    body: `<div class="print-layout">${setup}${preview}</div>`,
    buttons,
    onMount: (box) => {
      drawing = draw(box);
      new ResizeObserver(() => fit(box)).observe(box.querySelector('.pw-stage'));
      box.addEventListener('change', (event) => {
        const decorKey = event.target.dataset.decor;
        if (decorKey && d) {
          setDecor(decorKey, event.target.type === 'checkbox' ? event.target.checked : event.target.value);
          redraw(box);
          return;
        }
        const key = event.target.dataset.print;
        if (!key) return;
        o[key] = read(event.target);
        if (key === 'copies' || key === 'marginMm') event.target.value = String(o[key]);
        if (key === 'pageRanges') event.target.classList.toggle('invalid', normalizeRanges(o.pageRanges) === null);
        if (key === 'margin') box.querySelector('.print-margin-mm').hidden = o.margin !== 'custom';
        save();
        if (!['copies', 'pageRanges', 'collate', 'printer', 'duplex', 'headerFooter'].includes(key)) redraw(box);
      });
      box.addEventListener('input', (event) => {
        const key = event.target.dataset.print;
        if (key === 'scale') { o.scale = Number(event.target.value); event.target.nextElementSibling.textContent = `${o.scale}%`; redraw(box); }
        if (key === 'pageRanges') event.target.classList.toggle('invalid', normalizeRanges(event.target.value) === null);
      });
      box.addEventListener('click', (event) => {
        const orientation = event.target.closest('[data-print-orientation]')?.dataset.printOrientation;
        if (!orientation) return;
        o.landscape = orientation === 'landscape';
        save();
        for (const b of box.querySelectorAll('[data-print-orientation]')) b.classList.toggle('active', b.dataset.printOrientation === orientation);
        redraw(box);
      });
    },
    onButton: async (id, box) => {
      if (id !== 'print' && id !== 'dialog') return true;
      clearTimeout(redrawTimer);
      drawing = draw(box);
      await drawing;
      if (normalizeRanges(o.pageRanges) === null) { box.querySelector('[data-print="pageRanges"]')?.focus(); return false; }
      save();
      if (id === 'dialog' || !canDirect) { await printWithDialog(current, o); return true; }
      const page = withPrintStyle(current, o);
      try {
        if (isFilePrinter(printers, o.printer)) {
          // A printer that writes a file: the file name is asked here, and the pages become a PDF.
          const target = await native.chooseSaveAs(`${String(title || 'document').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '_')}.pdf`, 'PDF', ['pdf']);
          if (!target) return false;
          await printThisWindow(page, printJob(o, ''), target);
          answer = `pdf:${target}`;
        } else {
          await printThisWindow(page, printJob(o));
          answer = 'printed';
        }
      } catch (error) {
        answer = `error:${errorText(error)}`;
      }
      return true;
    },
  });
  return result === 'print' || result === 'dialog' ? answer : 'cancel';
}

/** The label of a page number format, with its look ("- 1 -  (대시)"). */
function numberFormatLabel(format, d) {
  const sample = partsText(numberParts(format, { lang: d.lang, template: d.number.template }), 4, 12);
  return `${sample}  ·  ${t(`pnum.${format}`)}`;
}
