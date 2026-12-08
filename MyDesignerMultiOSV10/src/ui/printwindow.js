// The print window (from MyDocs): the printer and the page setup on the left, the preview of the pages
// on the right, Cancel / Print at the bottom. Print prints at once: on Windows (desktop) straight to the
// chosen printer through WebView2 with no further dialog (src-tauri/src/printing.rs); a printer that
// writes a file (Microsoft Print to PDF …) saves a PDF; elsewhere, or with "System print dialog",
// the system's print dialog opens with the same page setup.
//
// Three kinds of content:
//   pages     { pages: [svg], widthMm, heightMm } — a design: each page on a sheet of its own, fit to
//                                                   the paper, actual size or a custom scale, centred
//   drawing   { svg, widthMm, heightMm }  — one picture, placed the same way
//   document  { html }                     — flowing pages (the user's guide), zoomed by the scale
// On the desktop it is a window of its own (winbridge.js); in the browser a layer over the page.
import { openDialog } from './dialog.js';
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { runInWindow, useWindows } from './winbridge.js';
import * as native from '../platform/native.js';

export const PAPERS = { A3: [297, 420], A4: [210, 297], A5: [148, 210], B4: [250, 353], B5: [176, 250], Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8], custom: null };
export const MARGINS = { normal: [15, 15, 15, 15], narrow: [6, 6, 6, 6], wide: [25, 25, 25, 25], none: [0, 0, 0, 0], custom: null };
export const DIALOG = '__dialog__';
// The print window's fixed size (it cannot be resized): tall enough for every setting without a scroll bar.
const PRINT_HEIGHT = 860;
// Where the page number goes, how it reads, and what the header and footer say.
export const PAGE_NUMBER_PLACES = ['none', 'bottomCenter', 'bottomRight', 'bottomLeft', 'topCenter', 'topRight', 'topLeft'];
export const NUMBER_FORMATS = ['n', 'nOfTotal', 'dash', 'page'];
export const HEADER_TEXTS = ['none', 'title', 'date', 'titleDate', 'custom'];
export const PAGES_PER_SHEET = [1, 2, 4, 6, 9, 16];
export const HF_ALIGNS = ['left', 'center', 'right'];
export const HF_COLORS = ['gray', 'black'];
/** The margin box of a header (top) or footer (bottom) aligned left, center or right. */
const hfPlace = (edge, align) => `${edge}${align[0].toUpperCase()}${align.slice(1)}`;
/** Documents and designs carry page numbers, a header and a footer; a single drawing does not. */
export const numbered = (o) => o.kind === 'document' || o.kind === 'pages';
const hfColorOf = (o) => (o.hfColor === 'black' ? '#111' : '#555');
const PX_PER_MM = 96 / 25.4;
const STORE = 'mydesigner.print';
const clampNum = (value, low, high, fallback) => (Number.isFinite(Number(value)) ? Math.min(high, Math.max(low, Number(value))) : fallback);

/** The print options: the last ones used (a broken or missing value is the default). */
export function loadPrintOptions(storage = globalThis.localStorage) {
  let saved = {};
  try { saved = JSON.parse(storage?.getItem(STORE) ?? '{}') ?? {}; } catch { saved = {}; }
  const m = Array.isArray(saved.customMargins) ? saved.customMargins : [];
  return {
    printer: typeof saved.printer === 'string' ? saved.printer : '',
    copies: clampNum(saved.copies, 1, 99, 1),
    paper: saved.paper in PAPERS ? saved.paper : 'A4',
    customW: clampNum(saved.customW, 20, 2000, 210),
    customH: clampNum(saved.customH, 20, 2000, 297),
    landscape: saved.landscape === true,
    margin: saved.margin in MARGINS ? saved.margin : 'normal',
    customMargins: [0, 1, 2, 3].map((i) => clampNum(m[i], 0, 100, 15)),
    fit: ['fit', 'actual', 'custom'].includes(saved.fit) ? saved.fit : 'fit',
    scale: clampNum(saved.scale, 10, 400, 100),
    center: saved.center !== false,
    background: saved.background !== false,
    color: saved.color === 'gray' ? 'gray' : 'color',
    duplex: ['one', 'long', 'short'].includes(saved.duplex) ? saved.duplex : 'one',
    range: ['all', 'odd', 'even', 'custom'].includes(saved.range) ? saved.range : 'all',
    pages: typeof saved.pages === 'string' ? saved.pages : '',
    // A document's own paper, orientation and margins (from its page setup) instead of the ones here.
    docSetup: saved.docSetup !== false,
    pageNumbers: PAGE_NUMBER_PLACES.includes(saved.pageNumbers) ? saved.pageNumbers : 'bottomCenter',
    numberFormat: NUMBER_FORMATS.includes(saved.numberFormat) ? saved.numberFormat : 'n',
    header: HEADER_TEXTS.includes(saved.header) ? saved.header : 'none',
    footer: HEADER_TEXTS.includes(saved.footer) ? saved.footer : 'none',
    // Text of a custom header or footer, and the size of the header, footer and page number (pt).
    headerCustom: typeof saved.headerCustom === 'string' ? saved.headerCustom.slice(0, 200) : '',
    footerCustom: typeof saved.footerCustom === 'string' ? saved.footerCustom.slice(0, 200) : '',
    hfSize: clampNum(saved.hfSize, 6, 20, 9),
    // Where the header and the footer sit along the edge, and how they and the number look.
    headerAlign: HF_ALIGNS.includes(saved.headerAlign) ? saved.headerAlign : 'left',
    footerAlign: HF_ALIGNS.includes(saved.footerAlign) ? saved.footerAlign : 'left',
    hfColor: HF_COLORS.includes(saved.hfColor) ? saved.hfColor : 'gray',
    hfBold: saved.hfBold === true,
    // No header, footer or page number on the first page (a title page).
    differentFirst: saved.differentFirst === true,
    // Room for binding (mm) on the inside edge; mirrored: the inside is left on odd pages, right on even ones.
    gutter: clampNum(saved.gutter, 0, 50, 0),
    mirror: saved.mirror === true,
    // Copies one whole copy after another; several pages on one sheet.
    collate: saved.collate !== false,
    pagesPerSheet: PAGES_PER_SHEET.includes(Number(saved.pagesPerSheet)) ? Number(saved.pagesPerSheet) : 1,
  };
}

/** The paper in millimetres, turned for landscape. */
export function paperSize(o) {
  if (o.docPage && o.docSetup) return [o.docPage.width, o.docPage.height];
  const [w, h] = o.paper === 'custom' ? [o.customW, o.customH] : PAPERS[o.paper];
  return o.landscape ? [h, w] : [w, h];
}

/** The margins in millimetres: top, right, bottom, left. */
export const marginsOf = (o) => (o.docPage && o.docSetup ? o.docPage.margins : o.margin === 'custom' ? o.customMargins : MARGINS[o.margin]);

/** A document's gutter (mm); a drawing has none. */
const gutterOf = (o) => (o.kind === 'document' ? Math.max(0, Number(o.gutter) || 0) : 0);

/**
 * The margins of page n (1 = the first, a right-hand page): the gutter goes on the inside edge —
 * always the left one, or with mirrored margins the left on odd pages and the right on even ones.
 */
export function pageMargins(o, n) {
  const [mt, mr, mb, ml] = marginsOf(o);
  const g = gutterOf(o);
  if (o.kind === 'document' && o.mirror && n % 2 === 0) return [mt, ml + g, mb, mr];
  return [mt, mr, mb, ml + g];
}

/** The width (mm) the text has on every page: the paper less both margins and the gutter. */
export const printableWidth = (o) => { const [w] = paperSize(o); const [, mr, , ml] = marginsOf(o); return Math.max(1, w - ml - mr - gutterOf(o)); };

/** "1-3, 5" → a valid page list, or '' (all pages) when it is empty or not a list. */
export function cleanRanges(text) {
  const compact = String(text ?? '').replace(/\s+/g, '');
  return /^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(compact) ? compact : '';
}

/** The page number of page n of `total` as the format asks ("3", "3 / 12", "- 3 -", "Page 3"). */
export function pageNumberText(o, n, total) {
  if (o.numberFormat === 'nOfTotal') return `${n} / ${total}`;
  if (o.numberFormat === 'dash') return `- ${n} -`;
  if (o.numberFormat === 'page') return t('print.pageN', { n });
  return String(n);
}

/** The same as CSS `content` for a page margin box (counter(page) and counter(pages) are the numbers). */
function pageNumberContent(o) {
  const quote = (text) => JSON.stringify(text);
  if (o.numberFormat === 'nOfTotal') return 'counter(page) " / " counter(pages)';
  if (o.numberFormat === 'dash') return '"- " counter(page) " -"';
  if (o.numberFormat === 'page') {
    const [before, after = ''] = t('print.pageN', { n: '\u0000' }).split('\u0000');
    return `${before ? `${quote(before)} ` : ''}counter(page)${after ? ` ${quote(after)}` : ''}`;
  }
  return 'counter(page)';
}

/** What the header or footer says: the title, the date, or both. */
export function headerText(kind, o, custom = '') {
  const date = new Date().toLocaleDateString(getLanguage() === 'ko' ? 'ko-KR' : 'en-US');
  const title = String(o.title ?? '').replace(/\.[^.]+$/, '');
  if (kind === 'custom') return String(custom ?? '').trim();
  if (kind === 'title') return title;
  if (kind === 'date') return date;
  if (kind === 'titleDate') return `${title} · ${date}`;
  return '';
}

/** The CSS page margin boxes of a document job: the page number, the header and the footer. */
export function marginBoxes(o) {
  if (!numbered(o)) return '';
  const box = (place) => ({ bottomCenter: '@bottom-center', bottomRight: '@bottom-right', bottomLeft: '@bottom-left', topCenter: '@top-center', topRight: '@top-right', topLeft: '@top-left' }[place]);
  const font = `font: ${o.hfBold ? '700 ' : ''}${clampNum(o.hfSize, 6, 20, 9)}pt "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; color: ${hfColorOf(o)};`;
  const rules = [];
  if (o.pageNumbers !== 'none') rules.push(`${box(o.pageNumbers)} { content: ${pageNumberContent(o)}; ${font} }`);
  // The header and the footer at their own place; the page number keeps a place it shares.
  const header = headerText(o.header, o, o.headerCustom);
  const headerAt = hfPlace('top', o.headerAlign ?? 'left');
  if (header && o.pageNumbers !== headerAt) rules.push(`${box(headerAt)} { content: ${JSON.stringify(header)}; ${font} }`);
  const footer = headerText(o.footer, o, o.footerCustom);
  const footerAt = hfPlace('bottom', o.footerAlign ?? 'left');
  if (footer && o.pageNumbers !== footerAt) rules.push(`${box(footerAt)} { content: ${JSON.stringify(footer)}; ${font} }`);
  return rules.join(' ');
}

/** The page rule and the colour rule of a job (the first page, and the left-hand pages when mirrored, apart). */
export function printStyle(o) {
  const [w, h] = paperSize(o);
  const [mt, mr, mb, ml] = pageMargins(o, 1);
  const rules = [`@page { size: ${w}mm ${h}mm; margin: ${mt}mm ${mr}mm ${mb}mm ${ml}mm; ${marginBoxes(o)} }`];
  if (o.kind === 'document' && o.mirror) {
    const [, er, , el] = pageMargins(o, 2);
    rules.push(`@page :left { margin-left: ${el}mm; margin-right: ${er}mm; }`);
  }
  if (numbered(o) && o.differentFirst) {
    rules.push(`@page :first { ${['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'].map((b) => `@${b} { content: none; }`).join(' ')} }`);
  }
  return `${rules.join(' ')} ${o.background ? 'html, body, * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }' : ''}`;
}

/** The pages to print as a list for the printer ('' = all): a range typed, or the odd or even pages of `total`. */
export function pageRangesOf(o, total = 0) {
  if (o.range === 'custom') return cleanRanges(o.pages);
  if ((o.range === 'odd' || o.range === 'even') && total > 0) {
    const list = [];
    for (let n = o.range === 'odd' ? 1 : 2; n <= total; n += 2) list.push(n);
    return list.join(',');
  }
  return '';
}

/** The page's HTML with the print style added at the end of its head. */
export const withPrintStyle = (html, o) => (/<\/head>/i.test(html) ? html.replace(/<\/head>/i, `<style data-print>${printStyle(o)}</style></head>`) : `<style data-print>${printStyle(o)}</style>${html}`);

/** A drawing placed on the printable area: its <svg> sized in mm and the wrapper that centres it. */
export function drawingHtml({ svg, widthMm, heightMm }, o) {
  const [w, h] = paperSize(o);
  const [mt, mr, mb, ml] = marginsOf(o);
  const areaW = Math.max(1, w - ml - mr);
  // A hair less than the area: a drawing exactly as tall as the page would start a blank second page.
  const areaH = Math.max(1, h - mt - mb - 0.6);
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root.getAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${(widthMm * PX_PER_MM).toFixed(3)} ${(heightMm * PX_PER_MM).toFixed(3)}`);
  let dw;
  let dh;
  if (o.fit === 'fit') {
    const k = Math.min(areaW / widthMm, areaH / heightMm);
    dw = widthMm * k;
    dh = heightMm * k;
  } else {
    const k = o.fit === 'actual' ? 1 : o.scale / 100;
    dw = widthMm * k;
    dh = heightMm * k;
  }
  root.setAttribute('width', `${dw.toFixed(3)}mm`);
  root.setAttribute('height', `${dh.toFixed(3)}mm`);
  root.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const left = o.center && dw < areaW ? (areaW - dw) / 2 : 0;
  const top = o.center && dh < areaH ? (areaH - dh) / 2 : 0;
  const markup = new XMLSerializer().serializeToString(root);
  return `<!doctype html><html><head><meta charset="utf-8"><style>html, body { margin: 0; background: #fff; } .pj-drawing { padding: ${top.toFixed(3)}mm 0 0 ${left.toFixed(3)}mm; line-height: 0; } .pj-drawing > svg { display: block; overflow: hidden; }</style></head><body><div class="pj-drawing">${markup}</div></body></html>`;
}

/** A design or a single picture: placed on the paper (fit, actual size or a scale, centred). */
export const placed = (o) => o.kind === 'drawing' || o.kind === 'pages';

/**
 * A design's pages, one per sheet. Each takes the printable area exactly (a hair less, plus as much
 * space after it), so the preview's slices of the flowing content are the sheets the printer makes.
 */
export function pagesHtml({ pages, widthMm, heightMm }, o) {
  const [w, h] = paperSize(o);
  const [mt, mr, mb, ml] = marginsOf(o);
  const areaW = Math.max(1, w - ml - mr);
  const areaH = Math.max(1, h - mt - mb);
  const room = Math.max(1, areaH - 0.6);
  const k = o.fit === 'fit' ? Math.min(areaW / widthMm, room / heightMm) : o.fit === 'actual' ? 1 : o.scale / 100;
  const dw = widthMm * k;
  const dh = heightMm * k;
  const left = o.center && dw < areaW ? (areaW - dw) / 2 : 0;
  const top = o.center && dh < room ? (room - dh) / 2 : 0;
  const sheets = (pages ?? []).map((svg, i, all) => {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const root = doc.documentElement;
    if (!root.getAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${(widthMm * PX_PER_MM).toFixed(3)} ${(heightMm * PX_PER_MM).toFixed(3)}`);
    root.setAttribute('width', `${dw.toFixed(3)}mm`);
    root.setAttribute('height', `${dh.toFixed(3)}mm`);
    root.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    return `<div class="pj-sheet" style="height:${room.toFixed(3)}mm;margin-bottom:${i === all.length - 1 ? 0 : 0.6}mm;padding:${top.toFixed(3)}mm 0 0 ${left.toFixed(3)}mm">${new XMLSerializer().serializeToString(root)}</div>`;
  }).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>html, body { margin: 0; background: #fff; } .pj-sheet { box-sizing: border-box; overflow: hidden; line-height: 0; break-after: page; } .pj-sheet:last-child { break-after: auto; } .pj-sheet > svg { display: block; overflow: hidden; }</style></head><body>${sheets}</body></html>`;
}

/** The HTML printed for the job (before the page rule). */
export const jobHtml = (content, o) => (content.kind === 'pages' ? pagesHtml(content, o) : content.kind === 'drawing' ? drawingHtml(content, o) : content.html);

export function openPrint(params) {
  return useWindows() ? runInWindow('print', params, { title: t('print.title'), width: 1120, height: PRINT_HEIGHT, resizable: false, fixed: true }) : renderPrint(params);
}

/** What the printer is asked for (sizes in mm, the paper already turned). */
export function jobOf(o, printer) {
  const [w, h] = paperSize(o);
  const [mt, mr, mb, ml] = marginsOf(o);
  return { printer, copies: o.copies, collate: o.collate, pagesPerSheet: o.pagesPerSheet, widthMm: w, heightMm: h, marginTopMm: mt, marginRightMm: mr, marginBottomMm: mb, marginLeftMm: ml, pageRanges: pageRangesOf(o, o.pageCount ?? 0), color: o.color, duplex: o.duplex, background: o.background };
}

// ───────────────────────── the print view (what the printer gets)

/** The job's styles and body in a container the screen never shows; print media shows only it. */
function mountJob(html, o) {
  document.querySelector('#print-job')?.remove();
  document.querySelector('style[data-print-job]')?.remove();
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const css = [...parsed.querySelectorAll('style')].map((s) => s.textContent).join('\n')
    // The job lives in a shadow root: its html and body rules go to the wrappers.
    .replace(/(^|[\s,}>(])html(?=[\s,{.:#[>)])/g, '$1.pj-html').replace(/(^|[\s,}>(])body(?=[\s,{.:#[>)])/g, '$1.pj-body');
  const host = document.createElement('div');
  host.id = 'print-job';
  const shadow = host.attachShadow({ mode: 'open' });
  const zoom = o.kind === 'document' ? o.scale / 100 : 1;
  shadow.innerHTML = `<style>${css} .pj-html { zoom: ${zoom}; } ${o.color === 'gray' ? '.pj-html { filter: grayscale(1); }' : ''}</style><div class="pj-html"><div class="pj-body ${escapeHtml(parsed.body.className)}">${parsed.body.innerHTML}</div></div>`;
  document.body.appendChild(host);
  const style = document.createElement('style');
  style.dataset.printJob = '';
  style.textContent = `#print-job { display: none; }
@media print { html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; height: auto !important; } body > *:not(#print-job) { display: none !important; } #print-job { display: block !important; } }
${printStyle(o)}`;
  document.head.appendChild(style);
  return () => { host.remove(); style.remove(); };
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 60)));

/** Prints the job: straight to the printer, to a PDF for a file printer, or through the system dialog. */
async function runJob(html, o, printers) {
  const unmount = mountJob(html, o);
  await nextFrame();
  try {
    // Tests: the same job, page setup and print view, written to a PDF file instead of paper.
    const testPdf = globalThis.__MYDESIGNER_PRINT_TO__;
    if (native.desktop && typeof testPdf === 'string' && testPdf) {
      await native.invokeCommand('print_pages_to_pdf', { job: jobOf(o, ''), path: testPdf });
      return 'printed';
    }
    const choice = o.printer === DIALOG || !printers.printers.length ? DIALOG : o.printer;
    if (choice === DIALOG) {
      if (native.desktop) await native.invokeCommand('print_window');
      else globalThis.print();
      return 'dialog';
    }
    const name = choice || printers.defaultPrinter;
    const job = jobOf(o, choice);
    if (printers.filePrinters.includes(name)) {
      const path = await native.chooseSavePdf(`${(o.title || 'print').replace(/\.[^.]+$/, '')}.pdf`, 'PDF');
      if (!path) return 'cancel';
      await native.invokeCommand('print_pages_to_pdf', { job, path });
      return 'pdf';
    }
    await native.invokeCommand('print_direct', { job });
    return 'printed';
  } finally {
    setTimeout(unmount, 1500);
  }
}

const printError = (error) => {
  const text = String(error?.message ?? error ?? '');
  return t(`print.error.${text}`) !== `print.error.${text}` ? t(`print.error.${text}`) : t('print.error.other', { message: text });
};

// ───────────────────────── the window

export async function renderPrint(content) {
  const o = loadPrintOptions();
  o.kind = ['drawing', 'pages'].includes(content.kind) ? content.kind : 'document';
  // A design starts on paper turned its own way (a wide slide in landscape); the switch still turns it.
  if (o.kind === 'pages' && content.widthMm && content.heightMm) o.landscape = content.widthMm > content.heightMm;
  // A design is printed bare unless page numbers were chosen for one before (they are kept apart from a document's).
  if (o.kind === 'pages') { let saved = {}; try { saved = JSON.parse(globalThis.localStorage?.getItem(STORE) ?? '{}') ?? {}; } catch { saved = {}; } o.pageNumbers = PAGE_NUMBER_PLACES.includes(saved.designPageNumbers) ? saved.designPageNumbers : 'none'; }
  o.title = content.title ?? '';
  // A document hands its own page setup (mm): width, height and the margins top, right, bottom, left.
  o.docPage = content.page && Number(content.page.width) > 0 ? content.page : null;
  const save = () => {
    try {
      const { kind, title, docPage, pageCount, ...rest } = o;
      const before = JSON.parse(globalThis.localStorage?.getItem(STORE) ?? '{}') ?? {};
      // A design's page-number choice is its own; a document's stays as it was (and the other way round).
      if (kind === 'pages') { rest.designPageNumbers = rest.pageNumbers; rest.pageNumbers = before.pageNumbers ?? 'bottomCenter'; } else rest.designPageNumbers = before.designPageNumbers ?? 'none';
      globalThis.localStorage?.setItem(STORE, JSON.stringify(rest));
    } catch { /* private mode */ }
  };
  let printers = { printers: [], defaultPrinter: '', filePrinters: [] };
  const desktopPrint = native.desktop;

  const row = (glyph, label, control, cls = '') => `<div class="print-row ${cls}"><span class="print-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="print-control">${control}</span></div>`;
  const select = (key, options, value = o[key]) => `<select data-print="${key}" aria-label="${escapeHtml(key)}">${options.map(([v, label]) => `<option value="${escapeHtml(v)}" ${String(value) === String(v) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
  const seg = (key, options) => `<span class="segmented" data-print-seg="${key}">${options.map(([v, label, glyph]) => `<button type="button" class="segment ${String(o[key]) === String(v) ? 'active' : ''}" data-seg="${v}">${glyph ? icon(glyph) : ''}<span>${escapeHtml(label)}</span></button>`).join('')}</span>`;
  const num = (key, value, min, max, step, unit) => `<span class="stepper print-stepper"><button type="button" class="stepper-button" data-print-step="${key}" data-dir="-1" aria-label="−">${icon('minus')}</button><input type="text" inputmode="decimal" class="stepper-value" data-print-num="${key}" data-min="${min}" data-max="${max}" data-stepsize="${step}" value="${value}"/>${unit ? `<span class="stepper-unit">${unit}</span>` : ''}<button type="button" class="stepper-button" data-print-step="${key}" data-dir="1" aria-label="+">${icon('plus')}</button></span>`;
  // The settings run as one list: no group headings (they only repeated the first row's label).
  const section = (glyph, title, body) => body;

  const printerOptions = () => {
    const list = printers.printers.map((name) => [name, `${name}${name === printers.defaultPrinter ? ` (${t('print.default')})` : ''}`]);
    return desktopPrint && list.length ? [['', `${t('print.defaultPrinter')}${printers.defaultPrinter ? ` — ${printers.defaultPrinter}` : ''}`], ...list, [DIALOG, t('print.systemDialog')]] : [[DIALOG, t('print.systemDialog')]];
  };
  const usesDialog = () => o.printer === DIALOG || !printers.printers.length;
  const SIDES = ['top', 'right', 'bottom', 'left'];
  const setupHtml = () => {
    const paper = select('paper', Object.entries(PAPERS).map(([id, size]) => [id, size ? `${id} (${size[0]} × ${size[1]} mm)` : t('print.customPaper')]));
    const m = marginsOf(o);
    const fromDoc = !!(o.docPage && o.docSetup);
    // Left, centre, right as three icon buttons (the names are their tooltips).
    const alignSeg = (key, label) => `<span class="segmented print-align" data-print-seg="${key}" role="group" aria-label="${escapeHtml(label)}">${HF_ALIGNS.map((id) => `<button type="button" class="segment ${o[key] === id ? 'active' : ''}" data-seg="${id}" title="${escapeHtml(`${label}: ${t(`print.align.${id}`)}`)}" aria-label="${escapeHtml(t(`print.align.${id}`))}">${icon(`align${id[0].toUpperCase()}${id.slice(1)}`)}</button>`).join('')}</span>`;
    const toggle = (key) => `<label class="switch-wrap"><input type="checkbox" data-print="${key}" ${o[key] ? 'checked' : ''}/><span class="switch"></span></label>`;
    const docPaper = () => {
      const [w, h] = paperSize(o);
      const [mt, mr, mb, ml] = marginsOf(o);
      const round = (v) => +Number(v).toFixed(1);
      return `<p class="print-note print-doc-setup">${icon('info')}<span>${escapeHtml(t('print.docSetupNote', { w: round(w), h: round(h), t: round(mt), r: round(mr), b: round(mb), l: round(ml) }))}</span></p>`;
    };
    return `${section('print', t('print.printer'), `
        ${row('print', t('print.printer'), select('printer', printerOptions(), usesDialog() ? DIALOG : o.printer))}
        ${usesDialog() ? `<p class="print-note">${icon('info')}<span>${escapeHtml(t(desktopPrint && printers.printers.length ? 'print.dialogNote' : 'print.webNote'))}</span></p>` : `
        ${row('duplicate', t('print.copies'), num('copies', o.copies, 1, 99, 1, ''))}
        ${o.copies > 1 ? row('sort', t('print.collate'), toggle('collate'), 'print-sub') : ''}
        ${row('grid', t('print.pagesPerSheet'), select('pagesPerSheet', PAGES_PER_SHEET.map((n) => [n, t('print.perSheet', { n })])))}
        ${row('pageSetup', t('print.duplex'), select('duplex', [['one', t('print.duplex.one')], ['long', t('print.duplex.long')], ['short', t('print.duplex.short')]]))}
        ${row('palette', t('print.color'), seg('color', [['color', t('print.color.color')], ['gray', t('print.color.gray')]]))}`}`)}
      ${section('pageSetup', t('print.setup'), `
        ${o.docPage ? row('docProps', t('print.docSetup'), toggle('docSetup')) : ''}
        ${fromDoc ? docPaper() : `
        ${row('file', t('print.paper'), paper)}
        ${o.paper === 'custom' ? row('ruler', `${t('print.paperSize')} (mm)`, `${num('customW', o.customW, 20, 2000, 1, '')}<span class="print-x">×</span>${num('customH', o.customH, 20, 2000, 1, '')}`, 'two') : ''}
        ${row('rotateRight', t('print.orientation'), seg('landscape', [['false', t('print.portrait'), 'file'], ['true', t('print.landscape'), 'rotateRight']]))}
        ${row('columns', t('print.margins'), select('margin', Object.entries(MARGINS).map(([id, mm]) => [id, mm ? `${t(`print.margin.${id}`)} (${mm[0]} mm)` : t('print.margin.custom')])))}
        ${o.margin === 'custom' ? [[0, 2, 'chevronUp'], [3, 1, 'chevronLeft']].map(([a, z, glyph]) => row(glyph, `${t(`print.side.${SIDES[a]}`)} · ${t(`print.side.${SIDES[z]}`)} (mm)`, `${num(`m${a}`, m[a], 0, 100, 1, '')}${num(`m${z}`, m[z], 0, 100, 1, '')}`, 'two margin-row')).join('') : ''}`}
        ${o.kind === 'document' ? `${row('pageBreaks', `${t('print.gutter')} (mm)`, num('gutter', o.gutter, 0, 50, 1, ''))}
        ${row('flipH', t('print.mirror'), toggle('mirror'))}` : ''}`)}
      ${numbered(o) ? section('pageNumber', t('print.headerFooter'), `
        ${row('pageNumber', t('print.pageNumbers'), `${select('pageNumbers', PAGE_NUMBER_PLACES.map((id) => [id, t(`print.pn.${id}`)]))}${o.pageNumbers === 'none' ? '' : select('numberFormat', NUMBER_FORMATS.map((id) => [id, pageNumberText({ numberFormat: id }, 3, 12)]))}`, 'two')}
        ${row('header', t('print.header'), `${select('header', HEADER_TEXTS.map((id) => [id, t(`print.hf.${id}`)]))}${o.header === 'none' ? '' : alignSeg('headerAlign', t('print.headerAlign'))}`, 'two')}
        ${o.header === 'custom' ? row('textTool', t('print.headerText'), `<input type="text" data-print-text="headerCustom" value="${escapeHtml(o.headerCustom)}" maxlength="200"/>`, 'print-sub') : ''}
        ${row('footer', t('print.footer'), `${select('footer', HEADER_TEXTS.map((id) => [id, t(`print.hf.${id}`)]))}${o.footer === 'none' ? '' : alignSeg('footerAlign', t('print.footerAlign'))}`, 'two')}
        ${o.footer === 'custom' ? row('textTool', t('print.footerText'), `<input type="text" data-print-text="footerCustom" value="${escapeHtml(o.footerCustom)}" maxlength="200"/>`, 'print-sub') : ''}
        ${o.pageNumbers !== 'none' || o.header !== 'none' || o.footer !== 'none' ? `${row('fontUp', t('print.hfText'), `${num('hfSize', o.hfSize, 6, 20, 1, 'pt')}<label class="print-bold ${o.hfBold ? 'on' : ''}" title="${escapeHtml(t('print.hfBold'))}"><input type="checkbox" data-print="hfBold" ${o.hfBold ? 'checked' : ''}/>${icon('bold')}</label>${select('hfColor', HF_COLORS.map((id) => [id, t(`print.hfColor.${id}`)]))}`, 'two hf-text')}
        ${row('pagePrev', t('print.differentFirst'), toggle('differentFirst'))}` : ''}`) : ''}
      ${section('zoomIn', t('print.layout'), `
        ${placed(o) ? `${row('fitPage', t('print.fit'), select('fit', [['fit', t('print.fit.fit')], ['actual', t('print.fit.actual')], ['custom', t('print.fit.custom')]]))}
        ${o.fit === 'custom' ? row('zoomIn', t('print.scale'), num('scale', o.scale, 10, 400, 5, '%')) : ''}
        ${row('alignCenter', t('print.center'), `<label class="switch-wrap"><input type="checkbox" data-print="center" ${o.center ? 'checked' : ''}/><span class="switch"></span></label>`)}` : row('zoomIn', t('print.scale'), num('scale', o.scale, 10, 400, 5, '%'))}
        ${row('fillColor', t('print.background'), `<label class="switch-wrap"><input type="checkbox" data-print="background" ${o.background ? 'checked' : ''}/><span class="switch"></span></label>`)}
        ${row('reportPages', t('print.range'), select('range', [['all', t('print.range.all')], ['odd', t('print.range.odd')], ['even', t('print.range.even')], ['custom', t('print.range.custom')]]))}
        ${o.range === 'custom' ? row('list', t('print.pageList'), `<input type="text" data-print-text="pages" value="${escapeHtml(o.pages)}" placeholder="1-3, 5"/>`) : ''}`)}`;
  };
  const preview = `<section class="pw-preview" aria-label="${escapeHtml(t('print.preview'))}"><iframe class="pw-measure" aria-hidden="true" tabindex="-1" sandbox="allow-same-origin"></iframe><div class="pw-stage"><div class="pw-pages"></div></div></section>`;
  const nav = `<span class="pw-nav"><button type="button" class="icon-button" data-pw-nav="-1" title="${escapeHtml(t('print.prevSheet'))}" aria-label="${escapeHtml(t('print.prevSheet'))}">${icon('chevronLeft')}</button><span class="pw-pos"></span><button type="button" class="icon-button" data-pw-nav="1" title="${escapeHtml(t('print.nextSheet'))}" aria-label="${escapeHtml(t('print.nextSheet'))}">${icon('chevronRight')}</button></span>`;
  const foot = `<div class="pw-info">${nav}<span class="pw-doc">${icon(o.kind === 'pages' ? 'slideFile' : o.kind === 'drawing' ? 'svgFile' : 'userGuide')}<span>${escapeHtml(content.title ?? '')}</span></span><span class="pw-paper"></span><b class="print-pages"></b><span class="print-status" role="status"></span></div>`;

  // The preview: the content is measured once in a hidden frame as wide as the printable area, then
  // each page is a sheet of paper of its own showing its slice of the content inside the margins.
  let measured = null;
  let token = 0;
  let pageCount = 0;
  // The sheet in view (the preview shows one whole sheet; it never scrolls).
  let current = 0;
  const showSheet = (box, index) => {
    const sheets = [...box.querySelectorAll('.pw-sheet')];
    if (!sheets.length) return;
    current = Math.max(0, Math.min(sheets.length - 1, index));
    sheets.forEach((sheet, i) => sheet.classList.toggle('current', i === current));
    box.querySelector('.pw-pos').textContent = t('print.sheetOf', { n: current + 1, total: pageCount });
    box.querySelector('[data-pw-nav="-1"]').disabled = current === 0;
    box.querySelector('[data-pw-nav="1"]').disabled = current >= sheets.length - 1;
  };
  const MAX_PREVIEW = 80;
  const fitPages = (box) => {
    const pagesEl = box.querySelector('.pw-pages');
    const stage = box.querySelector('.pw-stage');
    const preview = box.querySelector('.pw-preview');
    const [w, h] = paperSize(o);
    // A whole sheet in view: as wide and as tall as the preview allows (never larger than 100 %).
    const fit = Math.min(1, (stage.clientWidth - 40) / (w * PX_PER_MM), (preview.clientHeight - 40) / (h * PX_PER_MM));
    pagesEl.style.zoom = String(Math.max(0.1, fit));
  };
  const info = (box) => {
    const [w, h] = paperSize(o);
    box.querySelector('.pw-paper').textContent = `${o.paper === 'custom' ? t('print.customPaper') : o.paper} · ${+w.toFixed(1)} × ${+h.toFixed(1)} mm${o.landscape ? ` · ${t('print.landscape')}` : ''}`;
    const list = pageRangesOf(o, pageCount);
    const perSheet = !usesDialog() && o.pagesPerSheet > 1 ? ` · ${t('print.perSheet', { n: o.pagesPerSheet })}` : '';
    box.querySelector('.print-pages').textContent = pageCount ? `${t('print.pageCount', { n: pageCount })}${list ? ` · ${t(`print.range.${o.range}`)}: ${list}` : ''}${perSheet}` : '';
  };
  const pageSelected = (n) => {
    if (o.range === 'odd') return n % 2 === 1;
    if (o.range === 'even') return n % 2 === 0;
    const list = o.range === 'custom' ? cleanRanges(o.pages) : '';
    if (!list) return true;
    return list.split(',').some((part) => { const [a, b = a] = part.split('-').map(Number); return n >= a && n <= b; });
  };
  const drawPages = (box) => {
    if (!measured) return;
    const [w, h] = paperSize(o);
    const [mt, , mb] = marginsOf(o);
    const printableW = Math.max(10, printableWidth(o) * PX_PER_MM);
    const printableH = Math.max(10, (h - mt - mb) * PX_PER_MM);
    pageCount = Math.max(1, Math.ceil((measured.height - 1) / printableH));
    const shown = Math.min(pageCount, MAX_PREVIEW);
    const srcdoc = escapeHtml(measured.srcdoc);
    const k = measured.zoom;
    o.pageCount = pageCount;
    // What the page margin boxes print, drawn in the sheet's margins at the same places.
    const marks = (n) => {
      if (!numbered(o) || (o.differentFirst && n === 1)) return '';
      const [, mr, , ml] = pageMargins(o, n);
      const out = [];
      const at = (place, text) => { if (text) out.push(`<span class="pw-mark ${place}" style="${place.startsWith('top') ? `top:0;height:${mt * PX_PER_MM}px` : `bottom:0;height:${mb * PX_PER_MM}px`};left:${ml * PX_PER_MM}px;right:${mr * PX_PER_MM}px;font-size:${clampNum(o.hfSize, 6, 20, 9)}pt;color:${hfColorOf(o)};font-weight:${o.hfBold ? 700 : 400}">${escapeHtml(text)}</span>`); };
      if (o.pageNumbers !== 'none') at(o.pageNumbers, pageNumberText(o, n, pageCount));
      const headerAt = hfPlace('top', o.headerAlign ?? 'left');
      const footerAt = hfPlace('bottom', o.footerAlign ?? 'left');
      if (o.pageNumbers !== headerAt) at(headerAt, headerText(o.header, o, o.headerCustom));
      if (o.pageNumbers !== footerAt) at(footerAt, headerText(o.footer, o, o.footerCustom));
      return out.join('');
    };
    box.querySelector('.pw-pages').innerHTML = Array.from({ length: shown }, (_, i) => `<figure title="${escapeHtml(t('print.sheetOf', { n: i + 1, total: pageCount }))}" class="pw-sheet ${o.background ? '' : 'no-background'} ${o.color === 'gray' && !usesDialog() ? 'gray' : ''} ${pageSelected(i + 1) ? '' : 'skipped'}" style="width:${w * PX_PER_MM}px;height:${h * PX_PER_MM}px">
        <div class="pw-clip" style="left:${pageMargins(o, i + 1)[3] * PX_PER_MM}px;top:${mt * PX_PER_MM}px;width:${printableW}px;height:${printableH}px"><iframe class="pw-page" tabindex="-1" sandbox="allow-same-origin" style="width:${printableW / k}px;height:${measured.raw}px;top:${-i * printableH}px;transform:scale(${k})" srcdoc="${srcdoc}"></iframe></div>
        ${marks(i + 1)}</figure>`).join('');
    fitPages(box);
    info(box);
    showSheet(box, current);
  };
  const loadFrame = (box) => {
    const html = jobHtml(content, o);
    // A document's scale: laid out on a page 1/scale as wide, then drawn scaled (as zoom prints it).
    const zoom = o.kind === 'document' ? o.scale / 100 : 1;
    // The preview frames never scroll: a page shows its slice of the content and nothing else.
    const srcdoc = `${withPrintStyle(html, o)}<style data-preview>html, body { overflow: hidden !important; scrollbar-width: none; } ::-webkit-scrollbar { display: none; }</style>`;
    const frame = box.querySelector('.pw-measure');
    const mine = ++token;
    frame.style.width = `${Math.max(10, printableWidth(o) * PX_PER_MM) / zoom}px`;
    frame.onload = () => {
      if (mine !== token) return;
      const doc = frame.contentDocument;
      if (!doc?.documentElement || doc.URL !== 'about:srcdoc') return;
      // Pictures change the height when they arrive: measure after them.
      const pictures = [...doc.images].filter((img) => !img.complete).map((img) => new Promise((resolve) => { img.onload = resolve; img.onerror = resolve; }));
      Promise.all(pictures).then(() => {
        if (mine !== token) return;
        frame.style.height = '1px';
        const raw = Math.max(20, doc.documentElement.scrollHeight);
        measured = { srcdoc, raw, zoom, height: raw * zoom };
        drawPages(box);
      });
    };
    frame.srcdoc = srcdoc;
    info(box);
  };
  const layout = (box) => fitPages(box);
  const redrawSetup = (box) => {
    const setup = box.querySelector('.print-setup');
    const scroll = setup.scrollTop;
    setup.innerHTML = setupHtml();
    setup.scrollTop = scroll;
    loadFrame(box);
  };
  const status = (box, text, error = false) => {
    const el = box.querySelector('.print-status');
    el.textContent = text;
    el.classList.toggle('error', error);
  };
  const setValue = (box, key, value) => {
    if (key === 'copies') o.copies = clampNum(value, 1, 99, o.copies);
    else if (key === 'scale') o.scale = clampNum(value, 10, 400, o.scale);
    else if (key === 'customW') o.customW = clampNum(value, 20, 2000, o.customW);
    else if (key === 'customH') o.customH = clampNum(value, 20, 2000, o.customH);
    else if (key === 'gutter') o.gutter = clampNum(value, 0, 50, o.gutter);
    else if (key === 'hfSize') o.hfSize = clampNum(value, 6, 20, o.hfSize);
    else if (/^m\d$/.test(key)) o.customMargins[Number(key[1])] = clampNum(value, 0, 100, o.customMargins[Number(key[1])]);
    save();
    const input = box.querySelector(`[data-print-num="${key}"]`);
    if (input) input.value = /^m\d$/.test(key) ? o.customMargins[Number(key[1])] : o[key];
    if (key === 'copies' && Boolean(box.querySelector('[data-print="collate"]')) !== o.copies > 1) { redrawSetup(box); return; }
    loadFrame(box);
  };

  const result = await openDialog({
    id: 'print', title: t('print.title'), icon: 'print', width: 1120, height: PRINT_HEIGHT, className: 'print-dialog',
    body: `<div class="print-layout"><aside class="print-setup">${setupHtml()}</aside>${preview}</div>${foot}`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'print', label: t('print.print'), icon: 'print', primary: true }],
    onMount: (box) => {
      loadFrame(box);
      if (desktopPrint) {
        native.invokeCommand('list_printers').then((list) => {
          printers = { printers: [], defaultPrinter: '', filePrinters: [], ...list };
          if (o.printer && o.printer !== DIALOG && !printers.printers.includes(o.printer)) o.printer = '';
          redrawSetup(box);
        }).catch(() => {});
      }
      new ResizeObserver(() => layout(box)).observe(box.querySelector('.pw-stage'));
      box.querySelector('.pw-preview').addEventListener('wheel', (event) => { event.preventDefault(); if (Math.abs(event.deltaY) > 2) showSheet(box, current + Math.sign(event.deltaY)); }, { passive: false });
      box.addEventListener('keydown', (event) => {
        if (event.target.closest('input, select, textarea')) return;
        const step = { PageDown: 1, PageUp: -1, ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (step) { event.preventDefault(); showSheet(box, current + step); }
      });
      box.addEventListener('change', (event) => {
        const target = event.target;
        const key = target.dataset.print;
        if (key) {
          if (target.type === 'checkbox') o[key] = target.checked;
          else o[key] = target.value;
          if (key === 'margin' && o.margin === 'custom') o.customMargins = [...(MARGINS.normal)];
          save();
          if (key === 'pagesPerSheet') o.pagesPerSheet = Number(o.pagesPerSheet) || 1;
          if (['printer', 'paper', 'margin', 'fit', 'docSetup', 'pageNumbers', 'header', 'footer', 'range'].includes(key)) redrawSetup(box); else loadFrame(box);
          return;
        }
        if (target.dataset.printNum) setValue(box, target.dataset.printNum, target.value);
        if (target.dataset.printText) { o[target.dataset.printText] = target.value; save(); if (target.dataset.printText === 'pages') layout(box); else loadFrame(box); }
      });
      box.addEventListener('input', (event) => {
        if (event.target.dataset.printText) { o[event.target.dataset.printText] = event.target.value; save(); if (event.target.dataset.printText === 'pages') layout(box); else drawPages(box); }
      });
      box.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && event.target.dataset.printNum) { event.preventDefault(); setValue(box, event.target.dataset.printNum, event.target.value); }
      });
      box.addEventListener('click', (event) => {
        const turn = event.target.closest('[data-pw-nav]');
        if (turn) { showSheet(box, current + Number(turn.dataset.pwNav)); return; }
        const step = event.target.closest('[data-print-step]');
        if (step) {
          const key = step.dataset.printStep;
          const input = box.querySelector(`[data-print-num="${key}"]`);
          setValue(box, key, Number(input.value) + Number(step.dataset.dir) * Number(input.dataset.stepsize));
          return;
        }
        const segment = event.target.closest('[data-seg]');
        const group = segment?.closest('[data-print-seg]');
        if (!segment || !group) return;
        const key = group.dataset.printSeg;
        o[key] = key === 'landscape' ? segment.dataset.seg === 'true' : segment.dataset.seg;
        save();
        redrawSetup(box);
      });
    },
    onButton: async (id, box) => {
      if (id !== 'print') return true;
      const button = box.closest('.popup, .dialog, body')?.querySelector('[data-dialog-button="print"]');
      if (button) button.disabled = true;
      status(box, t('print.sending'));
      try {
        const done = await runJob(jobHtml(content, o), o, printers);
        if (done === 'cancel') { status(box, ''); return false; }
        return true;
      } catch (error) {
        status(box, printError(error), true);
        return false;
      } finally {
        if (button) button.disabled = false;
      }
    },
  });
  return result === 'print' ? 'printed' : 'cancel';
}
