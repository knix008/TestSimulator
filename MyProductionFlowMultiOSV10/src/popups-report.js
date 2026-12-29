// The report window and the print window (popup kinds 'report' and 'print'), drawn by popup.js's page.
//   report — which sections to include, a live preview, and saving as Markdown / HTML / Word / PDF (+ CSV);
//   print  — its own window: printer, copies, paper, orientation, margins, text size, colour, header / footer,
//            page range and sections on the left, a preview of the exact pages on the right. Print sends the
//            pages straight to the chosen printer (desktop, WebView2, no dialog) or to the browser's print (web).
//            It prints the report, or a help document (parameter `source`: the page's address), which it reads itself —
//            so the user's guide and the tutorial print without the main window.
// The report model (src/report/content.js) comes from the main window, its pictures as a message.
import * as native from './platform/native.js';
import { pickSections } from './report/content.js';
import { documentModel } from './report/fromhtml.js';
import { MARGINS, PAPERS, paginate, paperMm } from './report/paginate.js';
import { toHtml, toPdf } from './report/writers.js';
import { loadSettings, storeSettings } from './domain/settings.js';

const FORMATS = [['md', 'notes', 'Markdown', '.md'], ['html', 'htmlFile', 'HTML', '.html'], ['docx', 'docFile', 'Word', '.docx'], ['pdf', 'pdfFile', 'PDF', '.pdf']];
const SECTION_ICONS = { overview: 'info', layout2d: 'view2d', view3d: 'view3dBox', kpis: 'fChart', diagnosis: 'bottleneck', tables: 'table', charts: 'fChart', sd: 'fStock', experiment: 'experiment' };
const DEFAULT_SETUP = { paper: 'A4', orientation: 'portrait', margin: 'normal', scale: 100, grayscale: false, header: true, footer: true, copies: 1, printer: '', from: 1, to: 0 };

/** The report with its pictures; asks the main window for them the first time (null until they arrive). */
function docOf(api, kind) {
  const p = api.P();
  if (p.source) return fileOf(api);
  if (!p.doc) return null;
  const images = api.state.images;
  if (!images) {
    if (!api.state.askedImages) { api.state.askedImages = true; api.action('report-images', { kind }); }
    return null;
  }
  return { ...p.doc, blocks: p.doc.blocks.map((b) => (b.t === 'image' ? { ...b, src: images[b.src] ?? '' } : b)).filter((b) => b.t !== 'image' || b.src) };
}
/** The help document to print (null until it is read). */
function fileOf(api) {
  const st = api.state;
  if (st.fileAsked) return st.file;
  st.fileAsked = true;
  const { source, version } = api.P();
  const url = new URL(source, location.href).href;
  const current = () => api.P().source === source && st.fileAsked;
  fetch(url).then((r) => { if (!r.ok) throw new Error(`${r.status} ${url}`); return r.text(); }).then((html) => {
    if (!current()) return;
    st.file = { ...documentModel(new DOMParser().parseFromString(html, 'text/html'), url), subtitle: version ?? '' };
    api.render();
  }).catch((error) => { if (!current()) return; st.status = native.errorText(error); st.statusKind = 'error'; api.render(); });
  return null;
}
/** The main window's answer to 'report-images'. */
export function reportHostMessage(kind, message, api) {
  if ((kind !== 'report' && kind !== 'print') || message?.type !== 'report-images') return false;
  api.state.images = message.images ?? {};
  api.state.pagesKey = null;
  api.render();
  return true;
}

const presentSections = (api) => {
  const p = api.P();
  if (p.source) return api.state.file?.sections ?? [];
  const present = new Set((p.doc?.blocks ?? []).map((b) => b.section));
  return (p.sections ?? []).filter((s) => present.has(s));
};
/** The chosen sections; null: all. */
const sectionsOf = (api) => api.state.sections ?? presentSections(api);
const sectionChecks = (api) => {
  const { t, icon, escapeHtml: e } = api;
  const chosen = sectionsOf(api); const present = presentSections(api); const labels = api.state.file?.labels;
  const all = chosen.length === present.length;
  const toggle = present.length > 1 ? `<label class="rp-check rp-all"><input type="checkbox" data-rp-all ${all ? 'checked' : ''}/><span>${e(t('report.allSections'))}</span></label>` : '';
  return `<div class="rp-sections ${labels ? 'rp-chapters' : ''}">${toggle}${present.map((id) => { const label = labels?.[id] ?? t(`report.section.${id}`); return `<label class="rp-check" title="${e(label)}"><input type="checkbox" data-rp-section="${id}" ${chosen.includes(id) ? 'checked' : ''}/>${icon(labels ? 'notes' : SECTION_ICONS[id] ?? 'info')}<span>${e(label)}</span></label>`; }).join('')}</div>`;
};

// ───────────────────────── report window

export function renderReportWindow(api) {
  const { t, P, frame, button, icon, escapeHtml: e } = api;
  const p = P();
  const full = docOf(api, 'report');
  const doc = full ? pickSections(full, sectionsOf(api)) : null;
  const html = doc ? toHtml(doc, api.L()) : `<p style="font-family:sans-serif;color:#6b7280;padding:24px">${e(t('print.laying'))}</p>`;
  const formats = FORMATS.map(([id, glyph, label, ext]) => `<button class="rp-format" data-action="report-format" data-value="${id}" title="${e(t('report.saveAs', { format: label }))}">${icon(glyph)}<b>${e(label)}</b><small>${e(ext)}</small></button>`).join('');
  api.root.innerHTML = frame({
    glyph: 'report', title: `${t('report.title')} — ${p.name ?? ''}`,
    body: `<div class="rp-layout">
      <aside class="rp-side">
        <h3>${icon('list')}<span>${e(t('report.include'))}</span></h3>${sectionChecks(api)}
        <h3>${icon('save')}<span>${e(t('report.formats'))}</span></h3><div class="rp-formats">${formats}</div>
        <p class="rp-hint">${icon('info')}<span>${e(t('report.imagesHint'))}</span></p>
      </aside>
      <iframe class="rp-preview" title="${e(t('report.preview'))}" srcdoc="${e(html)}"></iframe>
    </div>`,
    foot: `${button('report-csv', t('report.csv'), 'csvFile')}<span class="grow"></span>${button('report-print', t('action.print'), 'print')}${button('close', t('common.done'), 'check', 'primary')}`,
  });
  // The preview is a page of its own: Ctrl+P and the right button there must not reach the browser's print.
  const preview = api.root.querySelector('.rp-preview');
  preview.onload = () => {
    preview.contentDocument?.addEventListener('keydown', (event) => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') { event.preventDefault(); api.action('open-print'); } });
    preview.contentDocument?.addEventListener('contextmenu', (event) => event.preventDefault());
  };
  api.ready();
}

// ───────────────────────── print window

const setupOf = (api) => {
  if (!api.state.setup) {
    const kept = loadSettings(globalThis.localStorage).printSetup ?? {};
    // The page range and the copies belong to one printout; the rest is remembered.
    api.state.setup = { ...DEFAULT_SETUP, ...kept, scale: kept.scale > 3 ? kept.scale : DEFAULT_SETUP.scale, from: 1, to: 0, copies: 1 };
  }
  return api.state.setup;
};
/** Keeps the choices for the next time; the other windows hear of it through the storage event. */
function keepSetup(setup) {
  const { from, to, copies, ...kept } = setup;
  storeSettings(globalThis.localStorage, { ...loadSettings(globalThis.localStorage), printSetup: kept });
}
/** The pages to print, first and last (to = 0: up to the last page, however many there are). */
const rangeOf = (setup, count) => { const from = Math.max(1, Math.min(setup.from || 1, count || 1)); return [from, Math.max(from, Math.min(setup.to || count, count || 1))]; };

const freePages = (pages) => { for (const url of pages ?? []) URL.revokeObjectURL(url); };
const pageUrl = async (canvas) => URL.createObjectURL(await (canvas.convertToBlob ? canvas.convertToBlob({ type: 'image/png' }) : new Promise((done) => { canvas.toBlob(done, 'image/png'); })));

async function layoutPages(api) {
  const st = api.state;
  const full = docOf(api, 'print');
  if (!full) return;
  const setup = setupOf(api);
  const key = JSON.stringify([sectionsOf(api), setup.paper, setup.orientation, setup.margin, setup.scale, setup.grayscale, setup.header, setup.footer]);
  if (st.pagesKey === key) return;
  st.pagesKey = key;
  const gen = (st.gen = (st.gen ?? 0) + 1);
  const made = [];
  try {
    const result = await paginate(pickSections(full, sectionsOf(api)), { ...setup, scale: setup.scale / 100 }, {
      offscreen: true, cancelled: () => gen !== st.gen, page: async (canvas) => { const url = await pageUrl(canvas); made.push(url); return url; },
    });
    if (!result || gen !== st.gen) { freePages(made); return; }
    const old = st.pages;
    st.pages = result.pages;
    st.size = [result.widthMm, result.heightMm];
    api.render();
    freePages(old);
  } catch (error) {
    if (gen !== st.gen) return;
    st.status = `${t(api, 'print.failed')}: ${native.errorText(error)}`; st.statusKind = 'error'; api.render();
  }
}

export function renderPrintWindow(api) {
  const { t, P, frame, button, icon, escapeHtml: e } = api;
  const st = api.state; const p = P();
  const setup = setupOf(api);
  if (!st.printersAsked) {
    st.printersAsked = true;
    native.listPrinters().then((list) => { st.printers = list.printers ?? []; st.filePrinters = list.filePrinters ?? []; st.defaultPrinter = list.defaultPrinter ?? ''; api.render(); }).catch(() => { st.printers = []; api.render(); });
  }
  layoutPages(api);
  const pages = st.pages ?? [];
  const [wMm, hMm] = st.size ?? paperMm(setup);
  const [from, to] = rangeOf(setup, pages.length);
  const printing = pages.length ? (to - from + 1) * Math.max(1, setup.copies) : 0;
  const printers = st.printers ?? null;
  const printerSelect = printers === null
    ? `<select disabled data-icon="print"><option>${e(t('print.finding'))}</option></select>`
    : printers.length
      ? `<select data-ps="printer" data-icon="print"><option value="">${e(st.defaultPrinter ? t('print.defaultPrinter', { name: st.defaultPrinter }) : t('print.defaultPrinterNone'))}</option>${printers.map((n) => `<option value="${e(n)}" ${n === setup.printer ? 'selected' : ''}>${e(n)}</option>`).join('')}</select>`
      : `<select disabled data-icon="print"><option>${e(t(api.desktop ? 'print.systemDialog' : 'print.browserDialog'))}</option></select>`;
  const seg = (key, options) => `<span class="segmented">${options.map(([v, label, glyph]) => `<button class="segment ${String(setup[key]) === String(v) ? 'active' : ''}" data-action="ps-seg" data-ps-seg="${key}" data-value="${v}">${glyph ? icon(glyph) : ''}${e(label)}</button>`).join('')}</span>`;
  const field = (glyph, label, control) => `<div class="ps-field"><span class="ps-label">${icon(glyph)}<span>${e(label)}</span></span>${control}</div>`;
  const preview = pages.length
    ? pages.map((src, i) => `<figure class="ps-page ${i + 1 >= from && i + 1 <= to ? '' : 'skipped'}" style="aspect-ratio:${wMm} / ${hMm}"><img src="${src}" alt="${i + 1}"/><figcaption>${i + 1} / ${pages.length}</figcaption></figure>`).join('')
    : `<div class="ps-wait">${icon('hourglass')}<span>${e(t(p.doc || p.source ? 'print.laying' : 'print.nothing'))}</span></div>`;
  // Drawing again keeps the place in both columns.
  const places = ['.ps-side', '.ps-preview'].map((q) => [q, api.root.querySelector(q)?.scrollTop ?? 0]);
  api.root.innerHTML = frame({
    glyph: 'print', title: `${t('print.title')} — ${p.name ?? ''}`,
    body: `<div class="ps-layout">
      <aside class="ps-side">
        ${field('print', t('print.printer'), printerSelect)}
        <div class="ps-pair">${field('duplicate', t('print.copies'), `<input type="number" data-ps="copies" min="1" max="99" step="1" value="${setup.copies}" data-unit="${e(t('print.copiesUnit'))}"/>`)}${field('textTool', t('print.textSize'), `<input type="number" data-ps="scale" min="60" max="160" step="10" value="${setup.scale}" data-unit="%"/>`)}</div>
        ${field('fileNew', t('print.paper'), `<select data-ps="paper" data-icon="fileNew">${Object.keys(PAPERS).map((k) => `<option value="${k}" ${k === setup.paper ? 'selected' : ''}>${k} (${PAPERS[k][0]} × ${PAPERS[k][1]} mm)</option>`).join('')}</select>`)}
        <div class="ps-pair">${field('rotateRight', t('print.orientation'), seg('orientation', [['portrait', t('print.portrait')], ['landscape', t('print.landscape')]]))}${field('palette', t('print.color'), seg('grayscale', [['false', t('print.colorOn')], ['true', t('print.grayscale')]]))}</div>
        ${field('autoSize', t('print.margins'), seg('margin', Object.keys(MARGINS).map((k) => [k, `${t(`print.margin.${k}`)} ${MARGINS[k]}mm`])))}
        ${field('list', t('print.headerFooter'), `<span class="ps-row"><label class="rp-check"><input type="checkbox" data-ps-check="header" ${setup.header ? 'checked' : ''}/><span>${e(t('print.header'))}</span></label><label class="rp-check"><input type="checkbox" data-ps-check="footer" ${setup.footer ? 'checked' : ''}/><span>${e(t('print.footer'))}</span></label></span>`)}
        ${field('report', t('print.range'), `<span class="ps-row ps-range"><input type="number" data-ps="from" min="1" max="${pages.length || 1}" step="1" value="${from}" data-unit="${e(t('print.pageUnit'))}"/><span>–</span><input type="number" data-ps="to" min="1" max="${pages.length || 1}" step="1" value="${to}" data-unit="${e(t('print.pageUnit'))}"/></span>`)}
        <div class="ps-field ps-sections"><span class="ps-label">${icon('layers')}<span>${e(t('report.include'))}</span></span>${sectionChecks(api)}</div>
        <div class="ps-info">
          <div><span>${e(t('print.sheetSize'))}</span><b>${wMm.toFixed(0)} × ${hMm.toFixed(0)} mm</b></div>
          <div><span>${e(t('print.pageCount'))}</span><b>${pages.length || '…'}</b></div>
          <div><span>${e(t('print.sheets'))}</span><b>${printing || '…'}</b></div>
          <div><span>${e(t('print.target'))}</span><b>${e(setup.printer || st.defaultPrinter || t(api.desktop ? 'print.systemDialog' : 'print.browserDialog'))}</b></div>
        </div>
        ${st.status ? `<p class="ps-status ${st.statusKind ?? ''}">${e(st.status)}</p>` : ''}
      </aside>
      <div class="ps-preview" aria-label="${e(t('report.preview'))}">${preview}</div>
    </div>`,
    foot: `${button('print-pdf', t('print.savePdf'), 'pdfFile', '', '', pages.length && !st.saving ? '' : 'disabled')}<span class="grow"></span>${button('close', t('common.cancel'), 'close')}${button('print-go', t('print.go'), 'print', 'primary', '', pages.length ? '' : 'disabled')}`,
  });
  for (const [q, top] of places) { const el = api.root.querySelector(q); if (el) el.scrollTop = top; }
  api.ready();
}

/** Prints the chosen pages: straight to the printer on the desktop, the browser's print on the web. */
async function printNow(api) {
  const st = api.state; const setup = setupOf(api);
  const pages = st.pages ?? []; if (!pages.length) return;
  const [wMm, hMm] = st.size;
  const [from, to] = rangeOf(setup, pages.length);
  let sheet = document.getElementById('ps-print-sheets');
  if (!sheet) { sheet = document.createElement('div'); sheet.id = 'ps-print-sheets'; document.body.append(sheet); }
  sheet.innerHTML = pages.slice(from - 1, to).map((src) => `<img src="${src}" style="width:${wMm}mm;height:${hMm}mm"/>`).join('');
  await Promise.all([...sheet.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((r) => { img.onload = r; img.onerror = r; }))));
  let style = document.getElementById('ps-page-style');
  if (!style) { style = document.createElement('style'); style.id = 'ps-page-style'; document.head.append(style); }
  style.textContent = `@page { size: ${wMm}mm ${hMm}mm; margin: 0; }`;
  keepSetup(setup);
  const direct = api.desktop && (st.printers?.length ?? 0) > 0 && !(st.filePrinters ?? []).includes(setup.printer);
  st.status = t(api, 'print.sending'); st.statusKind = ''; api.render();
  try {
    if (direct) await native.printDirect({ printer: setup.printer, copies: Math.max(1, setup.copies), widthMm: wMm, heightMm: hMm });
    else if (api.desktop) await native.printWindow();
    else window.print();
    st.status = t(api, 'print.sent', { n: (to - from + 1) * Math.max(1, setup.copies) }); st.statusKind = 'ok';
  } catch (error) {
    st.status = `${t(api, 'print.failed')}: ${native.errorText?.(error) ?? String(error)}`; st.statusKind = 'error';
  }
  api.render();
}
const t = (api, key, params) => api.t(key, params);

/** Saves the chosen pages as a PDF file, asked for from this window. */
async function savePdf(api) {
  const st = api.state; const setup = setupOf(api); const p = api.P();
  const full = docOf(api, 'print'); if (!full || !st.pages?.length || st.saving) return;
  const name = `${p.file || 'MyProductionFlow'}.pdf`;
  keepSetup(setup);
  try {
    let path = null;
    if (api.desktop) { path = await native.chooseSavePath(p.dir ? `${p.dir}/${name}` : name, ['pdf']); if (!path) return; if (!/\.pdf$/i.test(path)) path += '.pdf'; }
    st.saving = true; st.status = t(api, 'print.savingPdf'); st.statusKind = ''; api.render();
    const [from, to] = rangeOf(setup, st.pages.length);
    const bytes = await toPdf(pickSections(full, sectionsOf(api)), { ...setup, scale: setup.scale / 100 }, { from, to });
    let saved = name;
    if (api.desktop) { let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); await native.writeBase64File(path, btoa(bin), 'export'); saved = path.split(/[\\/]/).pop(); }
    else if (!await native.saveFileWeb(new Blob([bytes], { type: 'application/pdf' }), { name, saveAs: true, mime: 'application/pdf' })) saved = null;
    st.status = saved ? t(api, 'print.savedPdf', { name: saved }) : ''; st.statusKind = 'ok';
  } catch (error) { st.status = `${t(api, 'print.pdfFailed')}: ${native.errorText(error)}`; st.statusKind = 'error'; }
  st.saving = false;
  api.render();
}

/** Clicks, changes and inputs of the report and print windows; true when handled. */
export function reportPopupAction(kind, target, api, type = 'click') {
  if (kind !== 'report' && kind !== 'print') return false;
  const action = target.dataset?.action;
  if (type === 'change' && target.dataset?.rpAll != null) { api.state.sections = target.checked ? null : []; api.render(); return true; }
  if (type === 'change' && target.dataset?.rpSection) {
    const id = target.dataset.rpSection; const cur = sectionsOf(api);
    api.state.sections = target.checked ? presentSections(api).filter((s) => s === id || cur.includes(s)) : cur.filter((s) => s !== id);
    api.render(); return true;
  }
  if (kind === 'report') {
    if (type === 'click' && action === 'report-format') { api.action('report-save', { format: target.dataset.value, sections: sectionsOf(api) }); return true; }
    if (type === 'click' && action === 'report-print') { api.action('open-print'); return true; }
    if (type === 'click' && action === 'report-csv') { api.action('report-save-csv'); return true; }
    return false;
  }
  const setup = setupOf(api);
  if (type === 'click' && target.dataset?.psSeg) { const k = target.dataset.psSeg; setup[k] = k === 'grayscale' ? target.dataset.value === 'true' : target.dataset.value; api.render(); return true; }
  if ((type === 'change') && target.dataset?.psCheck) { setup[target.dataset.psCheck] = target.checked; api.render(); return true; }
  if ((type === 'change' || type === 'input') && target.dataset?.ps) {
    const k = target.dataset.ps;
    const v = ['copies', 'scale', 'from', 'to'].includes(k) ? Number(target.value) || DEFAULT_SETUP[k] : target.value;
    setup[k] = k === 'copies' ? Math.max(1, Math.min(99, v)) : k === 'scale' ? Math.max(60, Math.min(160, v)) : v;
    if (k === 'to' && v >= (api.state.pages?.length ?? 0)) setup.to = 0;
    if (type === 'change') api.render();
    return true;
  }
  if (type === 'click' && action === 'print-go') { printNow(api); return true; }
  if (type === 'click' && action === 'print-pdf') { savePdf(api); return true; }
  return false;
}
