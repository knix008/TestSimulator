// The chart popups: Export (format, size, scale, background, what to include, with a live preview), Import
// (preview of the table with header, delimiter, encoding, decimal and sheet choices), Print (printer, paper or a
// size of its own, orientation, margins (each side), fit / actual / a scale, centring, page range, header and footer
// (date, page numbers, text size), a watermark, data pages, a page preview; prints at once), Palette (every
// colour set) and Data statistics (one row per column), plus the Settings tabs Layout, Charts and Data.
// popup.js hands its helpers over (installChartPopups) and dispatches renders, clicks, changes and messages here.
//
// Data comes from the main window: a popup asks with an action ('chart-preview', 'import-preview', 'print-request',
// 'stats-request') and gets { type: 'chart-preview' | 'import-preview' | 'print-data' | 'stats-data', … } back.
import { EXPORT_KEY, PANE_LAYOUTS, PAPERS, PRINT_KEY } from './domain/settings.js';
import { PALETTES } from './domain/chart/palettes.js';
import { CHART_FORMATS, TRANSPARENT_FORMATS } from './domain/export/chartexport.js';
import { DOC_KINDS, docUrl } from './domain/helpdocs.js';

const FORMAT_ICONS = { png: 'imageFormat', jpg: 'imageFormat', webp: 'imageFormat', gif: 'imageFormat', avif: 'imageFormat', svg: 'svgFile', pdf: 'pdfFile', html: 'htmlFile', docx: 'reportWord', markdown: 'reportMarkdown' };
const PAPER_MM = { A3: [297, 420], A4: [210, 297], A5: [148, 210], B4: [250, 353], B5: [176, 250], Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8] };
const MARGINS_MM = { none: 0, narrow: 6, normal: 12, wide: 20 };
/** Every print option and its first value (the user's last choices are kept, printer and copies aside). */
export const PRINT_DEFAULTS = {
  printer: '', copies: 1, paper: 'A4', orientation: 'landscape', margin: 'normal', fit: 'page', header: true, footer: true, headerText: '', footerText: '',
  includeData: false, sheetGrid: true, sheetHeadings: false,
  // Finer page settings: a paper of its own size, each margin, a scale, centring, a page range, the header and
  // footer's date, page numbers and text size, and a watermark.
  paperW: 210, paperH: 297, marginTop: 12, marginBottom: 12, marginLeft: 12, marginRight: 12, scale: 100, centerH: true, centerV: true,
  pageFrom: 1, pageTo: 0, headerDate: true, pageNumbers: true, headFontPt: 9, watermark: '',
};
const num = (value, low, high, fallback) => { const n = Number(value); return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : fallback; };

/** The sheet in millimetres: its size (turned for landscape), each margin, and the room inside the margins. */
export function pageGeometry(o) {
  const [pw, ph] = o.paper === 'custom' ? [num(o.paperW, 50, 1200, 210), num(o.paperH, 50, 1200, 297)] : PAPER_MM[o.paper] ?? PAPER_MM.A4;
  const W = o.orientation === 'landscape' ? Math.max(pw, ph) : Math.min(pw, ph);
  const H = o.orientation === 'landscape' ? Math.min(pw, ph) : Math.max(pw, ph);
  const most = Math.min(W, H) / 3;
  const all = MARGINS_MM[o.margin] ?? 12;
  const m = o.margin === 'custom'
    ? { t: num(o.marginTop, 0, most, 12), r: num(o.marginRight, 0, most, 12), b: num(o.marginBottom, 0, most, 12), l: num(o.marginLeft, 0, most, 12) }
    : { t: all, r: all, b: all, l: all };
  return { W, H, m, padding: `${m.t}mm ${m.r}mm ${m.b}mm ${m.l}mm`, innerW: W - m.l - m.r, innerH: H - m.t - m.b };
}

/** The height a header or footer line takes (its text size, rule and gap), in millimetres. */
export const bandMm = (o) => num(o.headFontPt, 6, 18, 9) * 0.3528 * 1.3 + 5;

/** The pages to print: the range asked for, inside the pages there are. */
export function pageRange(o, total) {
  const from = Math.round(num(o.pageFrom, 1, Math.max(1, total), 1));
  const to = Number(o.pageTo) > 0 ? Math.round(num(o.pageTo, from, Math.max(1, total), total)) : total;
  return { from, to };
}
const NUM_FORMATS = new Map();
const fmtNum = (v, lang) => {
  if (v == null || !Number.isFinite(v)) return '';
  const key = `${lang === 'en' ? 'en-US' : 'ko-KR'}|${Math.abs(v) >= 100 ? 2 : 4}`;
  if (!NUM_FORMATS.has(key)) NUM_FORMATS.set(key, new Intl.NumberFormat(key.split('|')[0], { maximumFractionDigits: Number(key.split('|')[1]) }));
  return NUM_FORMATS.get(key).format(v);
};

export function installChartPopups(c) {
  const { kind, root, s, P, L, t, icon, escapeHtml, native, action, close, ready, update, frame, button, row, toggle, segmented, select, numberField, fitHeight } = c;
  const render = () => c.render();
  const ch = { draft: null, preview: null, data: null, printers: null, page: 0, requested: false, sort: null };

  const loadJson = (key) => { try { return JSON.parse(globalThis.localStorage?.getItem(key) ?? '{}') ?? {}; } catch { return {}; } };
  const saveJson = (key, value) => { try { globalThis.localStorage?.setItem(key, JSON.stringify(value)); } catch { /* full */ } };
  const loading = () => `<div class="net-loading">${icon('hourglass')}<span>${escapeHtml(t('stats.loading'))}</span></div>`;
  const check = (attr, key, value, label, glyph) => row(glyph, label, `<label class="switch-wrap" title="${escapeHtml(label)}"><input type="checkbox" ${attr}="${key}" ${value ? 'checked' : ''} aria-label="${escapeHtml(label)}" /><span class="switch" aria-hidden="true"></span></label>`);
  const section = (glyph, title, rows) => `<section class="print-section"><h3>${icon(glyph)}<span>${escapeHtml(title)}</span></h3>${rows.filter(Boolean).join('')}</section>`;
  // The header, footer and watermark of every printed sheet (chart, data, document).
  const bandStyle = (o) => `font-size:${num(o.headFontPt, 6, 18, 9)}pt`;
  const pageHead = (o, title, extra = '') => (o.header ? `<div class="pc-head" style="${bandStyle(o)}"><span>${escapeHtml(o.headerText || title || '')}</span><span>${escapeHtml([extra, o.headerDate ? new Date().toLocaleDateString() : ''].filter(Boolean).join(' · '))}</span></div>` : '');
  const pageFoot = (o, n, total) => (o.footer ? `<div class="pc-foot" style="${bandStyle(o)}"><span>${escapeHtml(o.footerText || 'MyChartMaster')}</span><span>${o.pageNumbers ? `${n} / ${total}` : ''}</span></div>` : '');
  const watermark = (o) => (o.watermark ? `<div class="pc-watermark" aria-hidden="true"><span>${escapeHtml(o.watermark)}</span></div>` : '');
  const bands = (o) => (o.header ? bandMm(o) : 0) + (o.footer ? bandMm(o) : 0);

  // ───────────────────────── export

  function exportDraft() {
    if (!ch.draft) {
      const p = P();
      const saved = loadJson(EXPORT_KEY);
      const format = p.format ?? saved.format ?? s().exportFormat ?? 'png';
      ch.draft = { format, width: p.width, height: p.height, scale: saved.scale ?? s().exportScale ?? 2, background: saved.background === 'transparent' && !TRANSPARENT_FORMATS.has(format) ? 'white' : saved.background ?? 'chart', includeData: saved.includeData ?? true, paper: saved.paper ?? s().defaultPaper, orientation: saved.orientation ?? 'auto', quality: saved.quality ?? 92 };
    }
    return ch.draft;
  }

  function requestPreview() {
    const d = exportDraft();
    ch.preview = null;
    action('chart-preview', { width: d.width, height: d.height, background: d.background });
  }

  function renderExport() {
    const p = P();
    const d = exportDraft();
    if (!ch.requested) { ch.requested = true; requestPreview(); }
    const kindOf = CHART_FORMATS[d.format]?.[2];
    const raster = kindOf === 'image';
    const pixels = `${Math.round(d.width * d.scale)} × ${Math.round(d.height * d.scale)} px`;
    const formatTile = (id) => `<button type="button" class="ex-format ${d.format === id ? 'active' : ''}" data-ex-format="${id}" aria-pressed="${d.format === id}" title="${escapeHtml(t(`format.${id}Tip`))}">${icon(FORMAT_ICONS[id])}<b>${escapeHtml(t(`format.${id}`))}</b><small>.${escapeHtml(CHART_FORMATS[id][0])}${TRANSPARENT_FORMATS.has(id) ? `<i class="ex-alpha" title="${escapeHtml(t('export.alphaTip'))}"></i>` : ''}</small></button>`;
    const sizes = [[800, 500], [1024, 640], [1280, 720], [1600, 900], [1920, 1080], [1080, 1080], [1200, 630], [600, 400]];
    root.innerHTML = frame({
      glyph: 'exportChart', title: `${t('export.title')}${p.name ? ` — ${p.name}` : ''}`,
      body: `<div class="ex-view">
        <div class="ex-options">
          ${section('imageFormat', t('export.format'), [`<div class="ex-formats">${Object.keys(CHART_FORMATS).map(formatTile).join('')}</div>`])}
          ${section('chartSize', t('export.size'), [
            row('chartSize', t('export.width'), numberField('ex:width', d.width, 100, 8000, 10, 'px', t('export.width'))),
            row('chartSize', t('export.height'), numberField('ex:height', d.height, 100, 8000, 10, 'px', t('export.height'))),
            `<div class="ex-sizes">${sizes.map(([w, h]) => `<button type="button" class="small-button ${d.width === w && d.height === h ? 'on' : ''}" data-ex-size="${w}x${h}">${w}×${h}</button>`).join('')}</div>`,
            kindOf !== 'vector' && d.format !== 'html' ? row('zoomIn', t('export.scale'), segmented('scale', [[1, '1×'], [2, '2×'], [3, '3×'], [4, '4×']], d.scale, 'data-ex-seg')) : '',
            kindOf !== 'vector' && d.format !== 'html' ? row('info', t('export.pixels'), `<span class="muted">${escapeHtml(pixels)}</span>`) : '',
          ])}
          ${section('fillColor', t('export.look'), [
            // A transparent background is offered only by the formats that keep it (PNG, WebP, GIF, AVIF, SVG, HTML).
            row('fillColor', t('export.background'), select('data-ex', 'background', [['chart', t('export.bgChart'), 'palette'], ['theme', t('bg.theme'), 'palette'], ['white', t('bg.white'), 'whiteBg'], ...(TRANSPARENT_FORMATS.has(d.format) ? [['transparent', t('bg.transparent'), 'transparentBg']] : [])], d.background, t('export.background'))),
            `<p class="muted ex-note" data-ex-alpha="${TRANSPARENT_FORMATS.has(d.format) ? 'yes' : 'no'}">${icon(TRANSPARENT_FORMATS.has(d.format) ? 'transparentBg' : 'info')}${escapeHtml(t(TRANSPARENT_FORMATS.has(d.format) ? 'export.alphaYes' : 'export.alphaNo', { format: t(`format.${d.format}`) }))}</p>`,
            raster && ['jpg', 'webp', 'avif'].includes(d.format) ? row('quality', t('export.quality'), numberField('ex:quality', d.quality, 30, 100, 5, '%', t('export.quality'))) : '',
            ['pdf', 'html', 'docx', 'markdown'].includes(d.format) ? check('data-ex-toggle', 'includeData', d.includeData, t('export.includeData'), 'dataGrid') : '',
            d.format === 'pdf' ? row('file', t('print.paper'), select('data-ex', 'paper', PAPERS.map((x) => [x, x]), d.paper, t('print.paper'))) : '',
            d.format === 'pdf' ? row('pageSetup', t('print.orientation'), segmented('orientation', [['auto', t('print.auto'), 'fitPage'], ['portrait', t('print.portrait'), 'file'], ['landscape', t('print.landscape'), 'pageSetup']], d.orientation, 'data-ex-seg')) : '',
          ])}
        </div>
        <div class="ex-preview ${d.background === 'transparent' ? 'checker' : ''}">${ch.preview ? ch.preview : loading()}</div>
      </div>`,
      foot: `<span class="muted">${escapeHtml(t(`format.${d.format}Tip`))}</span><span class="grow"></span>${button('copy-image', t('stage.copy'), 'copyImage')}${button('close', t('common.cancel'), 'close')}${button('export-ok', t('export.save'), 'save', 'primary')}`,
    });
    ready();
  }

  function finishExport() {
    const d = exportDraft();
    saveJson(EXPORT_KEY, { format: d.format, scale: d.scale, background: d.background, includeData: d.includeData, paper: d.paper, orientation: d.orientation, quality: d.quality });
    update({ exportFormat: d.format, exportScale: d.scale });
    return close({ ...d, orientation: d.orientation === 'auto' ? undefined : d.orientation, quality: d.quality / 100 });
  }

  // ───────────────────────── import

  function importDraft() {
    if (!ch.draft) {
      const p = P();
      ch.draft = { header: p.header ?? s().importHeader, delimiter: p.delimiter ?? s().importDelimiter, encoding: s().importEncoding, decimal: s().importDecimal, sheet: p.sheet ?? 0, mode: p.mode ?? 'new' };
    }
    return ch.draft;
  }

  function requestImport() {
    ch.data = null;
    action('import-preview', { ...importDraft() });
  }

  function renderImport() {
    const p = P();
    const d = importDraft();
    if (!ch.requested) { ch.requested = true; requestImport(); }
    const r = ch.data;
    const text = ['csv', 'tsv', 'text'].includes(r?.format ?? p.format);
    const sheets = r?.sheets ?? p.sheets ?? [];
    const table = r?.table;
    const preview = !r ? loading() : r.error ? `<div class="net-loading error">${icon('error')}<span>${escapeHtml(r.error)}</span></div>` : `<div class="net-table-wrap"><table class="net-table im-table"><thead><tr><th>#</th>${table.columns.map((col) => `<th class="${col.type === 'number' ? 'num' : ''}">${icon(col.type === 'number' ? 'typeNumber' : col.type === 'date' ? 'typeDate' : 'typeText')} ${escapeHtml(col.name)}</th>`).join('')}</tr></thead><tbody>${table.rows.slice(0, 200).map((row, i) => `<tr><td class="muted">${i + 1}</td>${row.map((v, k) => `<td class="${table.columns[k]?.type === 'number' ? 'num' : ''}">${escapeHtml(v == null ? '' : String(v))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    root.innerHTML = frame({
      glyph: 'importData', title: `${t('import.title')}${p.name ? ` — ${p.name}` : ''}`,
      body: `<div class="im-view">
        <div class="im-options">
          ${row('fileData', t('import.format'), `<span class="badge">${escapeHtml(t(`importFormat.${r?.format ?? p.format ?? 'csv'}`, null, (r?.format ?? p.format ?? 'csv').toUpperCase()))}</span>`)}
          ${sheets.length > 1 ? row('dataGrid', t('import.sheet'), select('data-im', 'sheet', sheets.map((name, i) => [String(i), name, 'dataGrid']), String(d.sheet), t('import.sheet'))) : ''}
          ${row('list', t('import.header'), segmented('header', [['auto', t('import.auto')], ['yes', t('import.firstRow')], ['no', t('import.noHeader')]], d.header, 'data-im-seg'))}
          ${text ? row('csvFile', t('import.delimiter'), select('data-im', 'delimiter', [['auto', t('import.auto')], [',', t('import.comma')], [';', t('import.semicolon')], ['\t', t('import.tab')], ['|', t('import.pipe')], [' ', t('import.space')]], d.delimiter, t('import.delimiter'))) : ''}
          ${text ? row('font', t('import.encoding'), select('data-im', 'encoding', [['auto', t('import.auto')], ['utf-8', 'UTF-8'], ['euc-kr', 'EUC-KR (CP949)'], ['utf-16le', 'UTF-16 LE'], ['windows-1252', 'Windows-1252']], d.encoding, t('import.encoding'))) : ''}
          ${row('typeNumber', t('import.decimal'), segmented('decimal', [['auto', t('import.auto')], ['.', '1,234.5'], [',', '1.234,5']], d.decimal, 'data-im-seg'))}
          ${p.canReplace ? row('swapAxes', t('import.into'), segmented('mode', [['new', t('import.newChart'), 'newChart'], ['replace', t('import.replace'), 'refresh']], d.mode, 'data-im-seg')) : ''}
          ${r && !r.error ? row('info', t('import.summary'), `<span class="muted">${escapeHtml(t('import.counts', { rows: r.total ?? table.rows.length, cols: table.columns.length, numbers: table.columns.filter((x) => x.type === 'number').length }))}</span>`) : ''}
        </div>
        <div class="im-preview">${preview}</div>
      </div>`,
      foot: `<span class="grow"></span>${button('close', t('common.cancel'), 'close')}${button('import-ok', t('import.ok'), 'importData', 'primary', '', r && !r.error ? '' : 'disabled')}`,
    });
    ready();
  }

  // ───────────────────────── print

  function printOptions() {
    if (!ch.draft) {
      const saved = loadJson(PRINT_KEY);
      ch.draft = { ...PRINT_DEFAULTS, paper: s().defaultPaper, orientation: s().defaultOrientation, ...saved, printer: '', copies: 1 };
    }
    return ch.draft;
  }

  function changePrint(patch) {
    ch.draft = { ...printOptions(), ...patch };
    const { printer, copies, hf, ...kept } = ch.draft;
    void printer; void copies; void hf;
    saveJson(PRINT_KEY, kept);
    render();
  }

  // ── documents (P().doc = { kind, lang }): the page is loaded here and laid out on sheets of the chosen paper.
  const MM = 96 / 25.4;
  const docKey = (o) => JSON.stringify([pageGeometry(o), o.header, o.footer, o.headFontPt]);

  /** The document's <main>: its HTML with image addresses made absolute, without the heading anchors. */
  async function loadDocument(doc) {
    const url = new URL(docUrl(doc.kind, doc.lang) ?? 'docs/UserGuide.html', location.href);
    const html = await (await fetch(url)).text();
    const page = new DOMParser().parseFromString(html, 'text/html');
    const main = page.querySelector('main') ?? page.body;
    for (const img of main.querySelectorAll('img')) { img.setAttribute('src', new URL(img.getAttribute('src'), url).href); img.removeAttribute('loading'); }
    for (const a of main.querySelectorAll('.anchor')) a.remove();
    return { title: main.querySelector('h1')?.textContent.trim() || page.title, html: main.innerHTML };
  }

  /**
   * The document on sheets: its blocks are laid out at the sheet's text width, then put on pages by their measured
   * heights. A heading stays with what follows it; a table or list taller than a page is split (a table repeats its
   * head); an image is never taller than a page.
   */
  async function paginateDocument(content, o) {
    const g = pageGeometry(o);
    const { W, H } = g;
    const pageHeight = (g.innerH - bands(o)) * MM - 4;
    const measure = document.createElement('div');
    measure.className = 'docp docp-measure';
    measure.style.width = `${g.innerW * MM}px`;
    measure.style.setProperty('--docp-max-image', `${Math.floor(pageHeight * 0.85)}px`);
    measure.innerHTML = content.html;
    document.body.append(measure);
    await Promise.all([...measure.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((done) => { img.onload = done; img.onerror = done; }))));
    const heightOf = (el) => { const style = getComputedStyle(el); return el.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom); };
    const pieces = [];
    for (const block of [...measure.children]) {
      const h = heightOf(block);
      const table = block.matches('table') ? block : block.querySelector(':scope > table');
      if (h > pageHeight && table && table.tBodies[0]) {
        // A long table: chunks of rows that fit, each with the table's head.
        const head = table.tHead ? table.tHead.outerHTML : '';
        const headH = table.tHead ? table.tHead.getBoundingClientRect().height : 0;
        let rows = [];
        let used = headH;
        for (const tr of [...table.tBodies[0].rows]) {
          const rh = tr.getBoundingClientRect().height;
          if (rows.length && used + rh > pageHeight - 8) { pieces.push({ html: `<table>${head}<tbody>${rows.join('')}</tbody></table>`, h: used + 8 }); rows = []; used = headH; }
          rows.push(tr.outerHTML);
          used += rh;
        }
        if (rows.length) pieces.push({ html: `<table>${head}<tbody>${rows.join('')}</tbody></table>`, h: used + 8 });
      } else if (h > pageHeight && block.matches('ul, ol')) {
        // A long list: chunks of items that fit.
        let items = [];
        let used = 0;
        const tag = block.tagName.toLowerCase();
        for (const li of [...block.children]) {
          const lh = heightOf(li);
          if (items.length && used + lh > pageHeight - 8) { pieces.push({ html: `<${tag}>${items.join('')}</${tag}>`, h: used + 8 }); items = []; used = 0; }
          items.push(li.outerHTML);
          used += lh;
        }
        if (items.length) pieces.push({ html: `<${tag}>${items.join('')}</${tag}>`, h: used + 8 });
      } else {
        pieces.push({ html: block.outerHTML, h, heading: /^H[1-4]$/.test(block.tagName) });
      }
    }
    measure.remove();
    const pages = [];
    let page = [];
    let used = 0;
    pieces.forEach((piece, i) => {
      const next = pieces[i + 1];
      // A heading moves to the next page when the block after it would not fit beside it.
      const need = piece.heading && next ? piece.h + Math.min(next.h, pageHeight / 3) : piece.h;
      if (page.length && used + need > pageHeight) { pages.push(page.join('')); page = []; used = 0; }
      page.push(piece.html);
      used += piece.h;
    });
    if (page.length) pages.push(page.join(''));
    return { pages, W, H, padding: g.padding };
  }

  /** The document's sheets for the current options (laid out again when paper, orientation, margin or header change). */
  function documentPages(o) {
    const p = P();
    // The window is reused: another document or language starts over.
    const which = `${p.doc.kind}|${p.doc.lang}`;
    if (ch.docFor !== which) { ch.docFor = which; ch.doc = null; ch.docLoading = false; ch.docLayout = null; ch.docLaying = null; ch.docError = null; ch.page = 0; }
    if (!ch.doc) {
      if (!ch.docLoading) {
        ch.docLoading = true;
        loadDocument(p.doc).then((doc) => { ch.doc = doc; render(); }).catch((error) => { ch.docError = String(error?.message ?? error); render(); });
      }
      return null;
    }
    const key = docKey(o);
    if (ch.docLayout?.key !== key) {
      if (ch.docLaying !== key) {
        ch.docLaying = key;
        paginateDocument(ch.doc, o).then((layout) => { ch.docLayout = { key, ...layout }; render(); }).catch((error) => { ch.docError = String(error?.message ?? error); render(); });
      }
      if (!ch.docLayout) return null;
    }
    const { pages: contents, W, H, padding } = ch.docLayout;
    const head = pageHead(o, ch.doc.title);
    const style = `width:${W}mm;height:${H}mm;padding:${padding}`;
    const pages = contents.map((html, k) => `<div class="pp-sheet pc-sheet doc-sheet" style="${style}">${watermark(o)}${head}<div class="docp docp-page">${html}</div>${pageFoot(o, k + 1, contents.length)}</div>`);
    return { pages, W, H };
  }

  /**
   * The data window's cells (P().sheet): rows split over pages with the names row repeated on each; columns
   * shrink to the page width ("fit") or go on pages of their own ("actual"). Gridlines and row / column headings
   * are choices.
   */
  function sheetPages(o) {
    const m = ch.data?.sheet;
    if (!m || !Array.isArray(m.rows)) return null;
    const g = pageGeometry(o);
    const { W, H } = g;
    const head = pageHead(o, m.title || '', m.range ?? '');
    const availW = g.innerW * MM - 2;
    const availH = (g.innerH - bands(o)) * MM - 6;
    const headW = o.sheetHeadings ? 34 : 0;
    const widths = (m.widths ?? []).map((w) => Math.max(24, Number(w) || 80));
    const total = widths.reduce((a, b) => a + b, 0);
    let scale = 1;
    let groups = [];
    // Print titles: the first `titleCols` columns go on every page, at the left.
    const tc = Math.max(0, Math.min(widths.length, Number(m.titleCols) || 0));
    const titleIdx = widths.slice(0, tc).map((_, i) => i);
    const titleW = widths.slice(0, tc).reduce((a, b) => a + b, 0);
    if (o.fit === 'page') { scale = Math.min(1, availW / (total + headW)); groups = [widths.map((_, i) => i)]; }
    else {
      // Actual size, or the scale asked for: the columns that do not fit go on pages of their own.
      if (o.fit === 'scale') scale = num(o.scale, 10, 400, 100) / 100;
      let group = [];
      let used = (headW + titleW) * scale;
      const colBreaks = new Set(m.colBreaks ?? []);
      widths.forEach((w, i) => { if (i < tc) return; if (group.length && (used + w * scale > availW || colBreaks.has(i))) { groups.push([...titleIdx, ...group]); group = []; used = (headW + titleW) * scale; } group.push(i); used += w * scale; });
      if (group.length || !groups.length) groups.push([...titleIdx, ...group]);
    }
    const rowH = 20 * scale;
    // The title rows (the header row, or the print titles) at the top of every page.
    const titles = [];
    for (const row of m.rows) { if (!row.head) break; titles.push(row); }
    const body = m.rows.slice(titles.length);
    const fixed = (o.sheetHeadings ? rowH : 0) + titles.length * rowH;
    const perPage = Math.max(1, Math.floor((availH - fixed) / rowH));
    // Pages of rows: as many as fit, and a new page at each page break put in by hand.
    const chunks = [];
    let chunk = [];
    for (const row of body) { if (chunk.length && (chunk.length >= perPage || row.brk)) { chunks.push(chunk); chunk = []; } chunk.push(row); }
    if (chunk.length || !chunks.length) chunks.push(chunk);
    const cellHtml = (row, i, tag = 'td') => {
      const st = row.styles?.[i];
      const css = [st?.b ? 'font-weight:700' : '', st?.i ? 'font-style:italic' : '', st?.u || st?.s ? `text-decoration:${[st.u ? 'underline' : '', st.s ? 'line-through' : ''].join(' ').trim()}` : '', st?.color ? `color:${st.color}` : '', st?.fill ? `background:${st.fill}` : '', st?.align ? `text-align:${st.align}` : row.numbers?.[i] ? 'text-align:right' : ''].filter(Boolean).join(';');
      return `<${tag}${css ? ` style="${escapeHtml(css)}"` : ''}>${escapeHtml(row.cells?.[i] ?? '')}</${tag}>`;
    };
    const tables = [];
    for (const rows of chunks) {
      for (const cols of groups) {
        const colgroup = `<colgroup>${o.sheetHeadings ? `<col style="width:${headW * scale}px">` : ''}${cols.map((i) => `<col style="width:${widths[i] * scale}px">`).join('')}</colgroup>`;
        const letters = o.sheetHeadings ? `<tr class="ps-letters"><th></th>${cols.map((i) => `<th>${escapeHtml(m.letters?.[i] ?? '')}</th>`).join('')}</tr>` : '';
        const nameRow = titles.map((names) => `<tr class="ps-names">${o.sheetHeadings ? `<th class="ps-n">${names.n}</th>` : ''}${cols.map((i) => cellHtml(names, i, 'th')).join('')}</tr>`).join('');
        const bodyRows = rows.map((row) => `<tr>${o.sheetHeadings ? `<th class="ps-n">${row.n}</th>` : ''}${cols.map((i) => cellHtml(row, i)).join('')}</tr>`).join('');
        tables.push(`<table class="ps-table ${o.sheetGrid ? 'grid' : ''} ${o.centerH ? 'centered' : ''}" style="font-size:${(12 * scale).toFixed(2)}px;--ps-row:${rowH.toFixed(2)}px">${colgroup}<thead>${letters}${nameRow}</thead><tbody>${bodyRows}</tbody></table>`);
      }
    }
    const style = `width:${W}mm;height:${H}mm;padding:${g.padding}`;
    // The sheet's header and footer (left, centre, right with &P &N &D &T &F &A) when it has its own.
    const hfText = (code, n) => String(code ?? '').replace(/&&|&[PNDTFA]/g, (x) => ({ '&&': '&', '&P': String(n + (o.hf.first ?? 1) - 1), '&N': String(tables.length), '&D': new Date().toLocaleDateString(), '&T': new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), '&F': o.hf.file ?? '', '&A': o.hf.sheet ?? '' })[x]);
    const band = (cls, spec, n) => `<div class="${cls} pc-hf" style="${bandStyle(o)}">${['left', 'center', 'right'].map((k) => `<span class="${k}">${escapeHtml(hfText(spec?.[k], n))}</span>`).join('')}</div>`;
    const pages = tables.map((html, k) => (o.hf
      ? `<div class="pp-sheet pc-sheet" style="${style}">${watermark(o)}${band('pc-head', o.hf.header, k + 1)}<div class="ps-body">${html}</div>${band('pc-foot', o.hf.footer, k + 1)}</div>`
      : `<div class="pp-sheet pc-sheet" style="${style}">${watermark(o)}${head}<div class="ps-body">${html}</div>${pageFoot(o, k + 1, tables.length)}</div>`));
    return { pages, W, H };
  }

  /** The sheets to print: the pages there are, cut to the page range (the preview shows the same). */
  function printPages() {
    const o = printOptions();
    const layout = allPages(o);
    if (!layout) return null;
    const total = layout.pages.length;
    const { from, to } = pageRange(o, total);
    return { ...layout, pages: layout.pages.slice(from - 1, to), from, to, total };
  }

  /** All the sheets: page 1 the chart, then the data table split over pages (or the data window's cells, or a document). */
  function allPages(o) {
    if (P().doc) return documentPages(o);
    if (P().sheet) return sheetPages(o);
    const m = ch.data;
    if (!m) return null;
    const g = pageGeometry(o);
    const { W, H } = g;
    const head = pageHead(o, m.title);
    const foot = (n, total) => pageFoot(o, n, total);
    // Fit: the chart fills the room inside the margins; it sits in the middle or at the top left (centring).
    const align = `${o.centerH ? 'xMid' : 'xMin'}${o.centerV ? 'YMid' : 'YMin'}`;
    const svg = m.svg.replace(/<svg /, `<svg preserveAspectRatio="${align} meet" `);
    const pages = [];
    const rowsPerPage = Math.max(5, Math.floor((g.innerH - bands(o) - 2) / 6.2));
    const dataPages = [];
    if (o.includeData && m.table) {
      for (let i = 0; i < m.table.rows.length; i += rowsPerPage) dataPages.push(m.table.rows.slice(i, i + rowsPerPage));
    }
    const total = 1 + dataPages.length;
    const style = `width:${W}mm;height:${H}mm;padding:${g.padding}`;
    const size = o.fit === 'actual' ? 'actual' : o.fit === 'scale' ? 'actual scaled' : '';
    const place = `${o.centerH ? 'ch' : 'lh'} ${o.centerV ? 'cv' : 'tv'}`;
    pages.push(`<div class="pp-sheet pc-sheet" style="${style}">${watermark(o)}${head}<div class="pc-chart ${size} ${place}" style="--w:${m.width};--h:${m.height};--s:${num(o.scale, 10, 400, 100) / 100}">${svg}</div>${foot(1, total)}</div>`);
    dataPages.forEach((rows, k) => {
      pages.push(`<div class="pp-sheet pc-sheet" style="${style}">${watermark(o)}${head}<table class="pc-table"><thead><tr>${m.table.columns.map((col) => `<th class="${col.num ? 'num' : ''}">${escapeHtml(col.label)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.cells.map((v, i) => `<td class="${m.table.columns[i].num ? 'num' : ''}">${escapeHtml(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>${foot(k + 2, total)}</div>`);
    });
    return { pages, W, H };
  }

  function renderPrint() {
    const p = P();
    const o = printOptions();
    const isDoc = Boolean(p.doc);
    const isSheet = Boolean(p.sheet);
    if (!ch.requested && !isDoc) { ch.requested = true; action('print-request', { sheet: isSheet }); }
    if (!ch.printers) {
      ch.printers = { printers: [], defaultPrinter: '' };
      native.listPrinters().then((list) => { ch.printers = list; if (list.printers.length) render(); }).catch(() => {});
    }
    const { printers, defaultPrinter } = ch.printers;
    const layout = printPages();
    const count = layout?.pages.length ?? 0;
    ch.page = Math.max(0, Math.min(ch.page, count - 1));
    const sel = (key, values, label) => select('data-print', key, values, o[key], label);
    // Several millimetre numbers in one row: the paper's width and height, the four margins (2 × 2).
    const grid = (cells, vars = {}) => `<div class="print-grid">${cells.map(([key, label, short, min = 0, max = 100]) => `<div class="print-cell" title="${escapeHtml(t(label, vars))}"><span>${escapeHtml(t(short))}</span>${numberField(`print:${key}`, o[key], min, max, 1, '', t(label, vars))}</div>`).join('')}</div>`;
    // On / off choices that belong together, as small toggle chips in one row (centring; date and page numbers).
    const chips = (glyph, label, items) => `<div class="row print-chips"><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><div class="print-chip-set">${items.map(([key, text, glyph]) => `<label class="print-chip" title="${escapeHtml(t(text))}"><input type="checkbox" data-print-toggle="${key}" ${o[key] ? 'checked' : ''} />${icon(glyph)}<span>${escapeHtml(t(`${text}.short`))}</span></label>`).join('')}</div></div>`;
    root.innerHTML = frame({
      glyph: 'print', title: `${t('print.title')}${p.name ? ` — ${p.name}` : isDoc && DOC_KINDS[p.doc.kind] ? ` — ${t(DOC_KINDS[p.doc.kind].title)}` : ''}${isSheet ? ` · ${t('sheet.title')}` : ''}`,
      body: `<div class="print-view">
        <div class="print-options">
          <div class="print-column">
          ${section('print', t('print.printer'), [
            printers.length ? row('print', t('print.printer'), select('data-print', 'printer', [['', t('print.defaultPrinter', { name: defaultPrinter || '-' }), 'print'], ...printers.map((name) => [name, name, 'print'])], printers.includes(o.printer) ? o.printer : '', t('print.printer'))) : row('info', '', `<span class="muted">${escapeHtml(t('print.systemDialog'))}</span>`),
            printers.length ? row('copy', t('print.copies'), numberField('print:copies', o.copies, 1, 99, 1, '', t('print.copies'))) : '',
          ])}
          ${section('pageSetup', t('print.tabPage'), [
            row('file', t('print.paper'), sel('paper', [...PAPERS.map((x) => [x, x]), ['custom', t('print.paperCustom')]], t('print.paper'))),
            o.paper === 'custom' ? grid([['paperW', 'print.paperWidth', 'print.short.width', 50, 1200], ['paperH', 'print.paperHeight', 'print.short.height', 50, 1200]]) : '',
            row('pageSetup', t('print.orientation'), segmented('orientation', [['portrait', t('print.portrait'), 'file'], ['landscape', t('print.landscape'), 'pageSetup']], o.orientation, 'data-print-seg')),
            row('fitPage', t('print.margin'), sel('margin', [...Object.keys(MARGINS_MM).map((x) => [x, t(`print.margin.${x}`)]), ['custom', t('print.margin.custom')]], t('print.margin'))),
            o.margin === 'custom' ? grid([['marginTop', 'print.marginTop', 'print.short.top'], ['marginBottom', 'print.marginBottom', 'print.short.bottom'], ['marginLeft', 'print.marginLeft', 'print.short.left'], ['marginRight', 'print.marginRight', 'print.short.right']]) : '',
            isDoc ? '' : row('fitView', t('print.fit'), sel('fit', [['page', t('print.fitPage'), 'fitPage'], ['actual', t('print.actual'), 'chartSize'], ['scale', t('print.scale'), 'zoomIn']], t('print.fit'))),
            !isDoc && o.fit === 'scale' ? row('zoomIn', t('print.scalePercent'), numberField('print:scale', o.scale, 10, 400, 5, '%', t('print.scalePercent'))) : '',
            isDoc ? '' : chips('alignCenter', t('print.center'), [['centerH', 'print.centerH', 'alignCenter'], ...(isSheet ? [] : [['centerV', 'print.centerV', 'alignMiddle']])]),
            isSheet ? check('data-print-toggle', 'sheetGrid', o.sheetGrid, t('print.gridlines'), 'grid') : '',
            isSheet ? check('data-print-toggle', 'sheetHeadings', o.sheetHeadings, t('print.headings'), 'sheetWindow') : '',
          ])}
          ${section('list', t('print.range'), [
            grid([['pageFrom', 'print.pageFrom', 'print.short.from', 1, 999], ['pageTo', 'print.rangeNote', 'print.short.to', 0, 999]], { total: layout?.total ?? 0 }),
          ])}
          </div>
          <div class="print-column">
          ${section('notes', t('print.tabHeader'), [
            check('data-print-toggle', 'header', o.header, t('print.header'), 'notes'),
            row('edit', t('print.headerText'), `<input type="text" data-print-text="headerText" value="${escapeHtml(o.headerText)}" placeholder="${escapeHtml((isDoc ? ch.doc?.title : ch.data?.title) ?? '')}" />`),
            check('data-print-toggle', 'footer', o.footer, t('print.footer'), 'pageSetup'),
            row('edit', t('print.footerText'), `<input type="text" data-print-text="footerText" value="${escapeHtml(o.footerText)}" placeholder="MyChartMaster" />`),
            chips('calendar', t('print.show'), [['headerDate', 'print.headerDate', 'calendar'], ['pageNumbers', 'print.pageNumbers', 'list']]),
            row('font', t('print.headSize'), numberField('print:headFontPt', o.headFontPt, 6, 18, 1, 'pt', t('print.headSize'))),
            row('notes', t('print.watermark'), `<input type="text" data-print-text="watermark" value="${escapeHtml(o.watermark)}" placeholder="${escapeHtml(t('print.watermarkHint'))}" />`),
            isDoc || isSheet ? '' : check('data-print-toggle', 'includeData', o.includeData, t('print.includeData'), 'dataGrid'),
          ])}
          </div>
        </div>
        <div class="print-preview" id="print-preview">
          ${layout ? `<div class="preview-stage pp-stage" data-w="${layout.W}" data-h="${layout.H}">${layout.pages[ch.page]}</div>` : ch.docError ? `<div class="preview-empty">${icon('error')}<span>${escapeHtml(ch.docError)}</span></div>` : `<div class="preview-empty">${icon('hourglass')}<span>${escapeHtml(t('stats.loading'))}</span></div>`}
        </div>
      </div>
      <div class="print-sheet" aria-hidden="true">${(layout?.pages ?? []).map((html) => `<div class="print-page">${html}</div>`).join('')}</div>`,
      foot: `<button class="icon-button" data-action="print-page" data-value="-1" title="${escapeHtml(t('print.prev'))}" aria-label="${escapeHtml(t('print.prev'))}" ${ch.page <= 0 ? 'disabled' : ''}>${icon('chevronLeft')}</button>
        <span class="page-number" id="page-number">${escapeHtml(t('print.page', { n: count ? (layout.from ?? 1) + ch.page : 0, total: layout?.total ?? count }))}</span>
        <button class="icon-button" data-action="print-page" data-value="1" title="${escapeHtml(t('print.next'))}" aria-label="${escapeHtml(t('print.next'))}" ${ch.page >= count - 1 ? 'disabled' : ''}>${icon('chevronRight')}</button>
        <span class="grow"></span>
        <button class="button primary" data-action="print-now" title="${escapeHtml(t('print.print'))}" ${count ? '' : 'disabled'}>${icon('print')}<span>${escapeHtml(t('print.print'))}</span></button>
        ${button('close', t('common.close'), 'close')}`,
    });
    let style = document.querySelector('#page-style');
    if (!style) { style = document.createElement('style'); style.id = 'page-style'; document.head.append(style); }
    if (layout) {
      style.textContent = `@page { size: ${layout.W}mm ${layout.H}mm; margin: 0; }
@media print { .print-sheet .print-page { width: ${layout.W}mm; height: ${layout.H - 0.5}mm; } .print-sheet .pp-sheet { width: ${layout.W}mm !important; height: ${layout.H - 0.5}mm !important; } }`;
    }
    fitPrintPreview();
    ready();
  }

  function fitPrintPreview() {
    const area = root.querySelector('#print-preview');
    const stage = area?.querySelector('.pp-stage');
    if (!stage) return;
    const box = area.getBoundingClientRect();
    const mm = 96 / 25.4;
    const w = Number(stage.dataset.w) * mm;
    const h = Number(stage.dataset.h) * mm;
    const scale = Math.min((box.width - 24) / w, (box.height - 24) / h);
    Object.assign(stage.style, { transform: `scale(${scale})`, width: `${w}px`, height: `${h}px`, left: `${(box.width - w * scale) / 2}px`, top: `${(box.height - h * scale) / 2}px` });
  }

  async function printNow() {
    const layout = printPages();
    if (!layout) return;
    const o = printOptions();
    const job = { printer: ch.printers?.printers.includes(o.printer) ? o.printer : '', copies: o.copies ?? 1, widthMm: layout.W, heightMm: layout.H };
    try {
      const hook = window.__mychartmasterPrintHook ?? (() => { try { return window.parent?.__mychartmasterPrintHook; } catch { return null; } })();
      if (hook) hook(layout, job);
      else if (ch.printers?.printers.length) await native.printDirect(job);
      else await native.printWindow();
      action('printed', { sheets: layout.pages.length });
    } catch (error) {
      action('report-error', { titleKey: 'error.print', message: native.errorText(error), context: 'print' });
    }
  }

  // ───────────────────────── palette

  function renderPalette() {
    const current = P().current ?? 'vivid';
    root.innerHTML = frame({
      glyph: 'palette', title: t('palette.title'),
      body: `<div class="pal-grid" role="radiogroup">${PALETTES.map((pal) => `<button type="button" class="pal-tile ${pal.id === current ? 'active' : ''}" data-pick-palette="${pal.id}" role="radio" aria-checked="${pal.id === current}" title="${escapeHtml(pal[L()])}">
        <span class="pal-swatches">${pal.colors.map((col) => `<i style="background:${col}"></i>`).join('')}</span>
        <span class="pal-bars">${pal.colors.slice(0, 6).map((col, i) => `<i style="background:${col};height:${[60, 85, 45, 100, 70, 55][i]}%"></i>`).join('')}</span>
        <b>${escapeHtml(pal[L()])}</b></button>`).join('')}</div>`,
      foot: `<span class="muted">${escapeHtml(t('palette.hint'))}</span><span class="grow"></span>${button('close', t('common.cancel'), 'close')}`,
    });
    ready();
  }

  // ───────────────────────── data statistics

  function renderDataStats() {
    if (!ch.requested) { ch.requested = true; action('stats-request', {}); }
    const r = ch.data;
    const lang = L();
    const cols = [['name', t('stats.column'), false], ['type', t('stats.type'), false], ['count', t('stats.count'), true], ['empty', t('stats.empty'), true], ['distinct', t('stats.distinct'), true], ['sum', t('stats.sum'), true], ['mean', t('stats.mean'), true], ['median', t('stats.median'), true], ['min', t('stats.min'), true], ['max', t('stats.max'), true], ['stdev', t('stats.stdev'), true]];
    let rows = r?.columns ?? [];
    if (ch.sort) { const [key, dir] = ch.sort; rows = [...rows].sort((a, b) => dir * (typeof a[key] === 'number' && typeof b[key] === 'number' ? a[key] - b[key] : String(a[key] ?? '').localeCompare(String(b[key] ?? '')))); }
    root.innerHTML = frame({
      glyph: 'dataStats', title: `${t('stats.title')}${P().name ? ` — ${P().name}` : ''}`,
      body: r ? `<div class="net-stats"><div class="net-table-wrap"><table class="net-table"><thead><tr>${cols.map(([key, label, num]) => `<th class="${num ? 'num' : ''} ${ch.sort?.[0] === key ? (ch.sort[1] > 0 ? 'asc' : 'desc') : ''}" data-stats-sort="${key}">${escapeHtml(label)}</th>`).join('')}</tr></thead><tbody>${rows.map((x) => `<tr>${cols.map(([key, , num]) => `<td class="${num ? 'num' : ''}">${key === 'type' ? `${icon(x.type === 'number' ? 'typeNumber' : x.type === 'date' ? 'typeDate' : 'typeText')} ${escapeHtml(t(`type.${x.type}`))}` : escapeHtml(num ? fmtNum(x[key], lang) : x[key] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="muted">${escapeHtml(t('stats.rows', { rows: r.rows }))}</p></div>` : loading(),
      foot: `<span class="grow"></span>${button('copy-stats', t('stats.copy'), 'copy', '', '', r ? '' : 'disabled')}${button('close', t('common.close'), 'close', 'primary')}`,
    });
    ready();
  }

  // ───────────────────────── settings tabs

  const settingsTabs = {
    layout: () => [
      row('paneList', t('settings.paneLayout'), segmented('paneLayout', PANE_LAYOUTS.map((id) => [id, t(`layout.${id}`), { 'grid-bottom': 'panelBottom', 'grid-right': 'panelRight', 'chart-only': 'chartColumn' }[id]]), s().paneLayout)),
      toggle('showLeftPanel', t('action.leftPanel'), 'panelLeft'),
      toggle('showRightPanel', t('action.rightPanel'), 'panelRight'),
      toggle('showBottomPanel', t('action.bottomPanel'), 'panelBottom'),
      row('dataGrid', t('settings.rowHeight'), numberField('rowHeight', s().rowHeight, 20, 44, 1, 'px', t('settings.rowHeight'))),
      toggle('showTooltips', t('settings.showTooltips'), 'info'),
      toggle('animateCharts', t('settings.animateCharts'), 'sparkles'),
    ].join(''),
    charts: () => [
      row('palette', t('settings.chartPalette'), select('data-select', 'chartPalette', PALETTES.map((pal) => [pal.id, pal[L()], 'palette']), s().chartPalette, t('settings.chartPalette'))),
      row('fillColor', t('settings.chartBackground'), select('data-select', 'chartBackground', [['white', t('bg.white'), 'whiteBg'], ['theme', t('bg.theme'), 'palette'], ['transparent', t('bg.transparent'), 'transparentBg']], s().chartBackground, t('settings.chartBackground'))),
      row('legendIcon', t('settings.chartLegend'), select('data-select', 'chartLegend', ['top', 'bottom', 'left', 'right', 'none'].map((x) => [x, t(`pos.${x}`)]), s().chartLegend, t('settings.chartLegend'))),
      toggle('chartDataLabels', t('settings.chartDataLabels'), 'labelsIcon'),
      row('chartColumn', t('settings.chartRounded'), numberField('chartRounded', s().chartRounded, 0, 20, 1, 'px', t('settings.chartRounded'))),
      row('chartSize', t('settings.chartWidth'), numberField('chartWidth', s().chartWidth, 200, 8000, 10, 'px', t('settings.chartWidth'))),
      row('chartSize', t('settings.chartHeight'), numberField('chartHeight', s().chartHeight, 150, 8000, 10, 'px', t('settings.chartHeight'))),
      row('font', t('settings.chartFont'), `<input type="text" data-setting-text="chartFont" value="${escapeHtml(s().chartFont)}" placeholder="${escapeHtml(t('inspector.fontDefault'))}" />`),
      `<p class="muted">${escapeHtml(t('settings.chartsHint'))}</p>`,
    ].join(''),
    data: () => [
      row('list', t('import.header'), select('data-select', 'importHeader', [['auto', t('import.auto')], ['yes', t('import.firstRow')], ['no', t('import.noHeader')]], s().importHeader, t('import.header'))),
      row('csvFile', t('import.delimiter'), select('data-select', 'importDelimiter', [['auto', t('import.auto')], [',', t('import.comma')], [';', t('import.semicolon')], ['\t', t('import.tab')], ['|', t('import.pipe')], [' ', t('import.space')]], s().importDelimiter, t('import.delimiter'))),
      row('font', t('import.encoding'), select('data-select', 'importEncoding', [['auto', t('import.auto')], ['utf-8', 'UTF-8'], ['euc-kr', 'EUC-KR (CP949)'], ['utf-16le', 'UTF-16 LE'], ['windows-1252', 'Windows-1252']], s().importEncoding, t('import.encoding'))),
      row('typeNumber', t('import.decimal'), select('data-select', 'importDecimal', [['auto', t('import.auto')], ['.', '1,234.5'], [',', '1.234,5']], s().importDecimal, t('import.decimal'))),
    ].join(''),
  };

  // ───────────────────────── events

  function click(target) {
    const d = ch.draft;
    if (target.dataset.exFormat) {
      // Leaving a format that keeps transparency for one that does not: white instead, and back to transparent later.
      const d = exportDraft();
      d.format = target.dataset.exFormat;
      if (!TRANSPARENT_FORMATS.has(d.format) && d.background === 'transparent') { d.background = 'white'; d.wantTransparent = true; requestPreview(); }
      else if (TRANSPARENT_FORMATS.has(d.format) && d.wantTransparent) { d.background = 'transparent'; d.wantTransparent = false; requestPreview(); }
      return render();
    }
    if (target.dataset.exSize) { const [w, h] = target.dataset.exSize.split('x').map(Number); Object.assign(exportDraft(), { width: w, height: h }); requestPreview(); return render(); }
    if (target.dataset.exSeg) {
      const key = target.dataset.exSeg;
      exportDraft()[key] = key === 'scale' ? Number(target.dataset.value) : target.dataset.value;
      return render();
    }
    if (target.dataset.imSeg) { importDraft()[target.dataset.imSeg] = target.dataset.value; if (target.dataset.imSeg !== 'mode') requestImport(); return render(); }
    if (target.dataset.printSeg) return changePrint({ [target.dataset.printSeg]: target.dataset.value });
    if (target.dataset.pickPalette) return close({ palette: target.dataset.pickPalette });
    if (target.dataset.statsSort) { const key = target.dataset.statsSort; ch.sort = [key, ch.sort?.[0] === key ? -ch.sort[1] : 1]; return render(); }
    switch (target.dataset.action) {
      case 'export-ok': return finishExport();
      case 'copy-image': return action('copy-image', { ...exportDraft() });
      case 'import-ok': return close({ ...importDraft() });
      case 'print-page': ch.page += Number(target.dataset.value); return render();
      case 'print-now': return printNow();
      case 'copy-stats': {
        const r = ch.data;
        if (!r) return undefined;
        const keys = ['name', 'type', 'count', 'empty', 'distinct', 'sum', 'mean', 'median', 'min', 'max', 'stdev'];
        return action('copy-text', { text: [keys.join('\t'), ...r.columns.map((x) => keys.map((k) => x[k] ?? '').join('\t'))].join('\n'), what: t('stats.title') });
      }
      default: void d; return undefined;
    }
  }

  function change(target) {
    if (target.dataset.ex) { exportDraft()[target.dataset.ex] = target.value; if (target.dataset.ex === 'background') { exportDraft().wantTransparent = false; requestPreview(); } return render(); }
    if (target.dataset.exToggle) { exportDraft()[target.dataset.exToggle] = target.checked; return render(); }
    if (target.dataset.im) { importDraft()[target.dataset.im] = target.dataset.im === 'sheet' ? Number(target.value) : target.value; requestImport(); return render(); }
    if (target.dataset.print) return changePrint({ [target.dataset.print]: target.value });
    if (target.dataset.printToggle) return changePrint({ [target.dataset.printToggle]: target.checked });
    if (target.dataset.printText) return changePrint({ [target.dataset.printText]: target.value });
    return undefined;
  }

  function input() {}

  function stepper(scope, field, value) {
    if (scope === 'ex') {
      exportDraft()[field] = value;
      if (field === 'width' || field === 'height') { clearTimeout(ch.timer); ch.timer = setTimeout(requestPreview, 250); }
      return render();
    }
    if (scope === 'print') return changePrint({ [field]: value });
    return undefined;
  }

  function message(m) {
    if (m?.type === 'chart-preview' && kind === 'export') { ch.preview = m.svg; render(); return true; }
    if (m?.type === 'import-preview' && kind === 'import') { ch.data = m; render(); return true; }
    if (m?.type === 'print-data' && kind === 'print') {
      ch.data = m;
      // The sheet's own page setup (Page Layout › Page Setup) starts the print settings.
      if (m.sheet?.setup) ch.draft = { ...printOptions(), ...m.sheet.setup };
      render();
      return true;
    }
    if (m?.type === 'stats-data' && kind === 'datastats') { ch.data = m; render(); return true; }
    return false;
  }

  return {
    renderers: { export: renderExport, import: renderImport, print: renderPrint, palette: renderPalette, datastats: renderDataStats },
    settingsTabs,
    enterActions: {},
    click, change, input, message, stepper, keydown: () => {},
    refresh: () => { ch.draft = null; ch.preview = null; ch.data = null; ch.requested = false; ch.page = 0; ch.sort = null; ch.docFor = null; ch.doc = null; ch.docLayout = null; ch.docLaying = null; ch.docLoading = false; ch.docError = null; },
    resize: () => { if (kind === 'print') fitPrintPreview(); },
    state: ch,
    fitHeight,
  };
}
