// Printing: which pages, and how they reach the printer.
//
// Both runtimes print the same thing — the chosen pages rendered by pdf.js —
// because the desktop webview cannot display a PDF itself (loading one paints
// a blank page, which would print as blank paper). Rendering here also means
// the page selection is applied before anything reaches the print dialog.
import { renderPage } from './pdf.js';
import { buildPrintHtml } from './print-html.js';
import {
  SHEET_DPI, normalizePrintSetup, paperMm, sheetMm, sheetLandscape, chunkSheets, layoutSheet,
} from './print-setup.js';

export { buildPrintHtml };
export * from './print-setup.js';

export const PRINT_SCOPES = ['all', 'current', 'custom'];
export const PRINT_DPI = 150;   // good enough for text, small enough to stay responsive
// The preview pane is the wide column of the dialog; the page leaves a margin
// of backdrop around it so only the printed sheet looks like paper.
export const PREVIEW_MAX_WIDTH = 470;
export const PREVIEW_MAX_HEIGHT = 526;

// Which page of the current selection the preview should show.
export function clampPreviewIndex(index, count) {
  if (!count) return 0;
  const n = Number(index);
  const i = Number.isFinite(n) ? Math.trunc(n) : 0;
  return Math.min(Math.max(0, i), count - 1);
}

// Parses "1-5, 8, 11-13" into a sorted, de-duplicated list of page numbers.
// Returns { pages, error }: `error` is a message key when the text is unusable.
export function parsePageList(text, numPages) {
  const raw = String(text || '').trim();
  if (!raw) return { pages: [], error: 'print.rangeEmpty' };

  const pages = new Set();
  for (const part of raw.split(/[,\s]+/).filter(Boolean)) {
    const m = /^(\d+)(?:\s*[-~]\s*(\d+))?$/.exec(part);
    if (!m) return { pages: [], error: 'print.rangeInvalid' };
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : Number(m[2]);
    if (!from || !to) return { pages: [], error: 'print.rangeInvalid' };
    if (from > numPages || to > numPages) return { pages: [], error: 'print.rangeOutside' };
    for (let p = Math.min(from, to); p <= Math.max(from, to); p++) pages.add(p);
  }
  const list = [...pages].sort((a, b) => a - b);
  return list.length ? { pages: list } : { pages: [], error: 'print.rangeEmpty' };
}

// The pages a scope selects, as a sorted list of page numbers.
export function pagesForScope({ scope, custom, pageNumber, numPages }) {
  if (scope === 'current') return { pages: [pageNumber] };
  if (scope === 'custom') return parsePageList(custom, numPages);
  return { pages: Array.from({ length: numPages }, (_, i) => i + 1) };
}

// Collapses [1,2,3,7,8] into [{from:1,to:3},{from:7,to:8}] (1-based, inclusive).
export function toContiguousRanges(pages) {
  const out = [];
  for (const p of pages) {
    const last = out[out.length - 1];
    if (last && p === last.to + 1) last.to = p;
    else out.push({ from: p, to: p });
  }
  return out;
}

// Renders the chosen pages as JPEGs. Each canvas is released as soon as it is
// encoded, so printing a long document does not hold every page in memory.
export async function renderPagesForPrint({ doc, pages, rotation = 0, dpi = PRINT_DPI, onProgress }) {
  const sheets = [];
  for (let i = 0; i < pages.length; i++) {
    onProgress?.({ done: i, total: pages.length });
    const page = await doc.getPage(pages[i]);
    const canvas = document.createElement('canvas');
    const res = await renderPage({ page, canvas, scale: dpi / 72, rotation, dpr: 1 });
    await res.task.promise;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    sheets.push({
      bytes: new Uint8Array(await blob.arrayBuffer()),
      landscape: res.viewport.width > res.viewport.height,
      page: pages[i],
    });
    canvas.width = 0;
    canvas.height = 0;
    page.cleanup();
  }
  onProgress?.({ done: pages.length, total: pages.length });
  return sheets;
}

export const PRINT_ORIENTATIONS = ['auto', 'portrait', 'landscape'];

// Paper orientation for a direct print: "auto" follows the pages — landscape
// when most of them are wider than tall.
export function resolveLandscape(orientation, sheets) {
  if (orientation === 'landscape') return true;
  if (orientation === 'portrait') return false;
  const list = Array.isArray(sheets) ? sheets : [];
  const wide = list.filter((s) => s?.landscape).length;
  return list.length > 0 && wide * 2 > list.length;
}

// The printer to use: the one picked, if it still exists, else the system
// default, else the first one there is.
export function choosePrinter(picked, { printers = [], default: def } = {}) {
  if (picked && printers.includes(picked)) return picked;
  if (def && printers.includes(def)) return def;
  return printers[0] || def || '';
}

export function clampCopies(n) {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.min(99, Math.max(1, v)) : 1;
}

// One page, scaled to fit the print-dialog preview pane.
export async function renderPreviewPage({
  doc, pageNumber, canvas, rotation = 0,
  maxWidth = PREVIEW_MAX_WIDTH, maxHeight = PREVIEW_MAX_HEIGHT,
}) {
  const page = await doc.getPage(pageNumber);
  const base = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
  const scale = Math.min(maxWidth / Math.max(1, base.width), maxHeight / Math.max(1, base.height), 1);
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  const res = await renderPage({ page, canvas, scale, rotation, dpr });
  await res.task.promise;
  return { page: pageNumber, width: res.viewport.width, height: res.viewport.height };
}

// ── Sheets ─────────────────────────────────────────────────
// A sheet is one side of paper as it will come out of the printer: the paper
// size, the margins, one or more pages scaled and placed (print-setup.js),
// black and white if asked. The preview draws the same sheets smaller.

// Each page's [width, height] in points, as it will be printed (rotated).
export async function pageSizesPt(doc, pages, rotation = 0) {
  const out = [];
  for (const n of pages) {
    const page = await doc.getPage(n);
    const v = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
    out.push([v.width, v.height]);
  }
  return out;
}

function toGray(ctx, w, h) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const y = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    d[i] = y; d[i + 1] = y; d[i + 2] = y;
  }
  ctx.putImageData(img, 0, 0);
}

// Draws one sheet onto `canvas` at `pxPerMm`. `guides` outlines the margins
// (the preview only; never printed).
export async function drawSheet({
  doc, pageNumbers, sizes, rotation = 0, setup, sheet, pxPerMm, canvas, guides = false,
}) {
  const [W, H] = sheet;
  const cw = Math.max(1, Math.round(W * pxPerMm));
  const chh = Math.max(1, Math.round(H * pxPerMm));
  canvas.width = cw;
  canvas.height = chh;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cw, chh);
  const places = layoutSheet({ sheet, setup, pagesPt: sizes });
  for (let i = 0; i < places.length; i++) {
    const at = places[i];
    const page = await doc.getPage(pageNumbers[i]);
    const tmp = document.createElement('canvas');
    // Render the page at exactly the size it takes on the sheet.
    const scale = Math.max(0.05, (at.w * pxPerMm) / Math.max(1, sizes[i][0]));
    const res = await renderPage({ page, canvas: tmp, scale, rotation, dpr: 1 });
    await res.task.promise;
    ctx.save();
    ctx.beginPath();
    ctx.rect(at.cell.x * pxPerMm, at.cell.y * pxPerMm, at.cell.w * pxPerMm, at.cell.h * pxPerMm);
    ctx.clip();
    ctx.drawImage(tmp, at.x * pxPerMm, at.y * pxPerMm, at.w * pxPerMm, at.h * pxPerMm);
    ctx.restore();
    tmp.width = 0;
    tmp.height = 0;
    page.cleanup?.();
  }
  if (normalizePrintSetup(setup).color === 'gray') toGray(ctx, cw, chh);
  if (guides && places.length) {
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(80, 130, 220, 0.55)';
    ctx.lineWidth = 1;
    for (const at of places) {
      ctx.strokeRect(at.cell.x * pxPerMm + 0.5, at.cell.y * pxPerMm + 0.5, at.cell.w * pxPerMm - 1, at.cell.h * pxPerMm - 1);
    }
    ctx.restore();
  }
  return { width: cw, height: chh };
}

// Everything a print needs to know before drawing: the sheets (page numbers
// per sheet, in order), the paper and the orientation.
export async function planSheets({ doc, pages, rotation = 0, setup, printerPaper = null, orientation = 'auto' }) {
  const s = normalizePrintSetup(setup);
  const sizes = await pageSizesPt(doc, pages, rotation);
  const sizeOf = new Map(pages.map((n, i) => [n, sizes[i]]));
  const landscape = sheetLandscape(orientation, sizes, s.perSheet);
  const sheet = sheetMm(paperMm(s, printerPaper), landscape);
  const groups = chunkSheets(pages, s.perSheet, s.reverse);
  return { setup: s, sheet, landscape, groups, sizesOf: (g) => g.map((n) => sizeOf.get(n)) };
}

// The sheets as JPEGs at `dpi`, ready for the printer.
export async function renderSheetsForPrint({
  doc, pages, rotation = 0, setup, printerPaper = null, orientation = 'auto', dpi = SHEET_DPI, onProgress,
}) {
  const plan = await planSheets({ doc, pages, rotation, setup, printerPaper, orientation });
  const sheets = [];
  const canvas = document.createElement('canvas');
  for (let i = 0; i < plan.groups.length; i++) {
    onProgress?.({ done: i, total: plan.groups.length });
    const g = plan.groups[i];
    await drawSheet({
      doc, pageNumbers: g, sizes: plan.sizesOf(g), rotation, setup: plan.setup, sheet: plan.sheet, pxPerMm: dpi / 25.4, canvas,
    });
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    sheets.push({ bytes: new Uint8Array(await blob.arrayBuffer()), pages: g });
  }
  canvas.width = 0;
  canvas.height = 0;
  onProgress?.({ done: plan.groups.length, total: plan.groups.length });
  return { sheets, landscape: plan.landscape, sheet: plan.sheet, dpi };
}

// One sheet of the plan, scaled to fit the print window's preview pane.
export async function renderPreviewSheet({
  doc, plan, index, rotation = 0, canvas,
  maxWidth = PREVIEW_MAX_WIDTH, maxHeight = PREVIEW_MAX_HEIGHT,
}) {
  const g = plan.groups[index];
  if (!g) return null;
  const [W, H] = plan.sheet;
  const fit = Math.min(maxWidth / W, maxHeight / H);
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  await drawSheet({
    doc, pageNumbers: g, sizes: plan.sizesOf(g), rotation, setup: plan.setup, sheet: plan.sheet,
    pxPerMm: fit * dpr, canvas, guides: true,
  });
  canvas.style.width = `${Math.round(W * fit)}px`;
  canvas.style.height = `${Math.round(H * fit)}px`;
  return { pages: g };
}

// Web: print from a new window, since a browser gives no other handle on the
// printer. The page selection and page setup are already baked into the sheets.
export async function printViaBrowser({
  doc, pages, rotation = 0, title, setup, orientation = 'auto', onProgress,
}) {
  const { sheets, sheet } = await renderSheetsForPrint({ doc, pages, rotation, setup, orientation, onProgress });
  const sources = sheets.map((s) => ({ src: bytesToDataUrl(s.bytes) }));
  const html = buildPrintHtml(sources, title, { paperMm: sheet });

  const win = window.open('', '_blank');
  if (!win) throw new Error('The print window was blocked by the browser. Allow pop-ups for this page and try again.');
  win.document.open();
  win.document.write(html);
  win.document.close();
  const start = () => { try { win.focus(); win.print(); } catch { /* the user can print manually */ } };
  win.onload = start;
  setTimeout(start, 800);
  return sheets.length;
}

export function bytesToDataUrl(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return `data:image/jpeg;base64,${btoa(binary)}`;
}
