// The print window (popup kind "print"): page setup and the printer on the left, the document laid out
// in pages (paged.js, the same layout as the PDF) on the right, and a Print button that prints at once —
// straight to the chosen printer on Windows (no system dialog), a PDF file for "Microsoft Print to PDF"
// and the like, the system dialog elsewhere. The main window supplies the document (print-content) and
// does the printing (print-run → render window, src/render.js).
import { fillIndexPages, runPaged } from '../lib/paginate.js';

/** Paper sizes in millimetres (portrait). */
export const PAPERS = {
  A3: [297, 420], A4: [210, 297], A5: [148, 210], A6: [105, 148], B4: [250, 353], B5: [176, 250],
  Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8], Executive: [184.2, 266.7], Postcard: [100, 148],
};
/** Margin presets: [top/bottom, left/right] in millimetres ("custom" uses marginTop … marginRight). */
export const MARGINS = { normal: [18, 16], narrow: [10, 10], wide: [25, 25] };
export const HEADERS = ['none', 'title', 'titleDate'];
export const FOOTERS = ['none', 'page', 'pageTotal'];
export const ALIGNS = ['left', 'center', 'right'];
export const DEFAULT_PRINT = {
  printer: '', copies: 1, paper: 'A4', orientation: 'portrait', margins: 'normal', range: 'all', rangeText: '', color: 'color',
  customWidth: 210, customHeight: 297, marginTop: 18, marginBottom: 18, marginLeft: 16, marginRight: 16,
  scale: 100, header: 'none', footer: 'none', hfAlign: 'center', firstPagePlain: false,
};
const clampNum = (v, min, max, fallback) => { const n = Number(v); return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n * 10) / 10)) : fallback; };

export function normalizePrint(raw) {
  const p = { ...DEFAULT_PRINT, ...(raw && typeof raw === 'object' ? raw : {}) };
  p.copies = Math.max(1, Math.min(99, Math.round(Number(p.copies) || 1)));
  if (!PAPERS[p.paper] && p.paper !== 'custom') p.paper = 'A4';
  p.customWidth = clampNum(p.customWidth, 50, 1000, 210);
  p.customHeight = clampNum(p.customHeight, 50, 1000, 297);
  if (!['portrait', 'landscape'].includes(p.orientation)) p.orientation = 'portrait';
  if (!MARGINS[p.margins] && p.margins !== 'custom') p.margins = 'normal';
  if (MARGINS[p.margins]) { const [v, h] = MARGINS[p.margins]; Object.assign(p, { marginTop: v, marginBottom: v, marginLeft: h, marginRight: h }); }
  for (const k of ['marginTop', 'marginBottom', 'marginLeft', 'marginRight']) p[k] = clampNum(p[k], 0, 60, DEFAULT_PRINT[k]);
  p.scale = Math.round(clampNum(p.scale, 25, 200, 100));
  if (!HEADERS.includes(p.header)) p.header = 'none';
  if (!FOOTERS.includes(p.footer)) p.footer = 'none';
  if (!ALIGNS.includes(p.hfAlign)) p.hfAlign = 'center';
  p.firstPagePlain = p.firstPagePlain === true || p.firstPagePlain === 'true';
  if (!['all', 'range'].includes(p.range)) p.range = 'all';
  if (!['color', 'gray'].includes(p.color)) p.color = 'color';
  p.printer = typeof p.printer === 'string' ? p.printer : '';
  p.rangeText = typeof p.rangeText === 'string' ? p.rangeText.slice(0, 80) : '';
  return p;
}

/** The sheet in millimetres, oriented. */
export function sheetOf(p) {
  const [w, h] = p.paper === 'custom' ? [p.customWidth, p.customHeight] : PAPERS[p.paper] ?? PAPERS.A4;
  return p.orientation === 'landscape' ? [h, w] : [w, h];
}

/** "1-3, 5" → sorted page numbers within 1…total (null: not valid). */
export function parseRanges(text, total) {
  const pages = new Set();
  const parts = String(text ?? '').split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return null;
  for (const part of parts) {
    const m = /^(\d+)\s*(?:-\s*(\d*))?$/.exec(part);
    if (!m) return null;
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : m[2] === '' ? total : Number(m[2]);
    if (!from || !to || from > to) return null;
    for (let n = from; n <= Math.min(to, total); n++) pages.add(n);
  }
  return pages.size ? [...pages].sort((a, b) => a - b) : null;
}

/** The pages as the print dialog takes them ("1-3,5"). */
export function rangesText(pages) {
  const out = [];
  for (let i = 0; i < pages.length; i++) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    out.push(i === j ? `${pages[i]}` : `${pages[i]}-${pages[j]}`);
    i = j;
  }
  return out.join(',');
}

/** The document's title (its <title>), for the header. */
export const titleOf = (html) => {
  const m = /<title>([^<]*)<\/title>/i.exec(String(html ?? ''));
  return m ? m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim() : '';
};
const cssString = (text) => `"${String(text).replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\r\n]+/g, ' ')}"`;

/**
 * The page setup as CSS after the document's own (later @page rules win): size, margins, scale, the header
 * and footer in the page's margin boxes (paged.js lays them out in the preview and in the printed pages),
 * and grey printing. `meta`: { title, date } for the header.
 */
export function pageCss(p, meta = {}) {
  const [w, h] = sheetOf(p);
  const boxes = [];
  const box = (where, content) => boxes.push(`@${where}-${p.hfAlign}{content:${content};font:9pt/1.2 system-ui,sans-serif;color:#666}`);
  if (p.header === 'title' || p.header === 'titleDate') box('top', cssString(p.header === 'titleDate' && meta.date ? `${meta.title ?? ''}  ·  ${meta.date}` : meta.title ?? ''));
  if (p.footer === 'page') box('bottom', 'counter(page)');
  if (p.footer === 'pageTotal') box('bottom', 'counter(page) " / " counter(pages)');
  const first = p.firstPagePlain && boxes.length ? `@page:first{@top-${p.hfAlign}{content:none}@bottom-${p.hfAlign}{content:none}}` : '';
  const scale = p.scale !== 100 ? `.markdown-rendered,.layout>main{zoom:${p.scale / 100}}` : '';
  return `<style data-print-setup>@page{size:${w}mm ${h}mm;margin:${p.marginTop}mm ${p.marginRight}mm ${p.marginBottom}mm ${p.marginLeft}mm;${boxes.join('')}}${first}${scale}${p.color === 'gray' ? 'html{filter:grayscale(1)}' : ''}</style>`;
}

export const withPageCss = (html, p, meta) => (html.includes('</head>') ? html.replace('</head>', `${pageCss(p, meta)}</head>`) : pageCss(p, meta) + html);

const PREVIEW_CSS = `<style data-print-preview>
  html,body{background:#d9dce2 !important;margin:0 !important;padding:0 !important}
  .pagedjs_pages{display:flex !important;flex-direction:column !important;align-items:center !important;gap:20px !important;padding:24px 0 40px !important}
  .pagedjs_page{background:#fff !important;box-shadow:0 1px 2px rgba(0,0,0,.18),0 10px 26px -8px rgba(0,0,0,.35) !important;margin:0 !important;transition:opacity .15s}
  .pagedjs_page.out-of-range{opacity:.28}
</style>`;

/** Lays the document out in `frame` and returns the number of pages. */
/**
 * About how many pages the document will take, before paged.js lays it out: its height at the page's text
 * width over the text height of a page (a little more for page breaks). Only for the progress display.
 */
export function estimatePages(doc, p) {
  const MM = 96 / 25.4;
  const [w, h] = sheetOf(p);
  const width = Math.max(50, (w - p.marginLeft - p.marginRight) * MM);
  const height = Math.max(50, (h - p.marginTop - p.marginBottom) * MM);
  const body = doc.body;
  if (!body) return 1;
  const before = body.getAttribute('style');
  body.style.cssText += `;width:${width}px;margin:0;padding:0;box-sizing:border-box`;
  const total = body.scrollHeight * (p.scale / 100);
  if (before == null) body.removeAttribute('style'); else body.setAttribute('style', before);
  return Math.max(1, Math.ceil((total / height) * 1.08));
}

/** Lays the document out in `frame`; `onProgress(pages, estimate)` after each page. Returns the number of pages. */
export async function layoutPreview(frame, html, p, meta, onProgress = null) {
  const doc = frame.contentDocument;
  doc.open();
  doc.write(withPageCss(html, p, meta));
  doc.close();
  const estimate = estimatePages(doc, p);
  onProgress?.(0, estimate);
  await runPaged(frame.contentWindow, { onPage: (n) => onProgress?.(n, Math.max(estimate, n + 1)) });
  fillIndexPages(doc);
  doc.head.insertAdjacentHTML('beforeend', PREVIEW_CSS);
  return doc.querySelectorAll('.pagedjs_page').length;
}

/** Fits the pages to the frame's width and greys out the pages that will not print. */
export function fitPreview(frame, p, pages) {
  const doc = frame.contentDocument;
  if (!doc?.documentElement) return;
  const [w] = sheetOf(p);
  const px = (w * 96) / 25.4;
  const scale = Math.max(0.2, Math.min(1.2, (frame.clientWidth - 56) / px));
  doc.documentElement.style.zoom = String(scale);
  const keep = new Set(pages ?? []);
  doc.querySelectorAll('.pagedjs_page').forEach((page, i) => page.classList.toggle('out-of-range', pages != null && !keep.has(i + 1)));
}

/** Scrolls the preview to page n (1-based) and returns the page shown at the top. */
export function showPage(frame, n) {
  const page = frame.contentDocument?.querySelectorAll('.pagedjs_page')[n - 1];
  page?.scrollIntoView({ block: 'start' });
}

export function pageAtTop(frame) {
  const doc = frame.contentDocument;
  if (!doc) return 1;
  const pages = [...doc.querySelectorAll('.pagedjs_page')];
  const zoom = Number(doc.documentElement.style.zoom) || 1;
  const top = (doc.scrollingElement?.scrollTop ?? 0) / zoom + 40;
  let current = 1;
  pages.forEach((page, i) => { if (page.offsetTop <= top) current = i + 1; });
  return current;
}
