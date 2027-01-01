// The diagram editor's files: what it opens (.mdg, .mdgt, .vsdx, .vstx, .svg, .csv and pictures that carry
// a diagram), what it writes, its pages for the print window, and its pages as slides, a document or a
// table for the other editors.
import { createDocument, dataKeys, foregroundPages, isConnector, isGroup, findShape, statistics } from './core/diagram.js';
import { parseDiagram, serialize, normalizeDocument } from './core/format.js';
import { base64ToBytes, bytesToBase64, exportHtml, exportShapeDataCsv, exportVsdx, importVsdx, orgChartFromData } from './core/interop.js';
import { masterById } from './core/stencils.js';
import { pageColor } from './core/designs.js';
import { renderPageSvg } from './core/svg.js';
import { measure } from './dom.js';
import { canvasBytes, diagramPicture, diagramSvg, pageHasContent, readDiagram, svgCanvas } from './picture.js';
import { toElements } from './exchange.js';
import { escapeHtml } from '../ui/dom.js';
import { t, getLanguage } from '../i18n.js';

export const DIAGRAM_FORMATS = [
  { id: 'mdg', name: 'Diagram (.mdg)', key: 'format.mdg', extensions: ['mdg'] },
  { id: 'vsdx', name: 'Drawing (.vsdx)', key: 'format.vsdx', extensions: ['vsdx'] },
  { id: 'mdgt', name: 'Diagram Template (.mdgt)', key: 'format.mdgt', extensions: ['mdgt'] },
  { id: 'svg', name: 'Vector picture (.svg)', key: 'format.svgPicture', extensions: ['svg'] },
  { id: 'png', name: 'Picture (.png)', key: 'format.pngPicture', extensions: ['png'] },
  { id: 'jpg', name: 'Picture (.jpg)', key: 'format.jpgPicture', extensions: ['jpg'] },
  { id: 'html', name: 'Web page (.html)', key: 'format.html', extensions: ['html'] },
  { id: 'csv', name: 'Shape data (.csv)', key: 'format.shapeCsv', extensions: ['csv'] },
];
/** Formats a drawing keeps being saved in (the others are exports). */
export const OWN_FORMATS = ['mdg', 'vsdx', 'mdgt'];

const text64 = (text) => bytesToBase64(new TextEncoder().encode(text));
const stemOf = (name) => String(name ?? '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
const lang = () => (getLanguage() === 'en' ? 'en' : 'ko');

/** A file (base64) as a drawing. */
export async function openDiagram(name, data) {
  const ext = (/\.([^.\\/]+)$/.exec(name)?.[1] ?? '').toLowerCase();
  const bytes = base64ToBytes(data);
  if (ext === 'vsdx' || ext === 'vstx') return importVsdx(bytes, { language: lang(), title: stemOf(name) });
  if (ext === 'png') { const doc = await readDiagram(`data:image/png;base64,${data}`); if (doc) return doc; throw new Error(t('diagram.err.noDiagram')); }
  const doc = parseDiagram(new TextDecoder().decode(bytes), lang()).doc;
  doc.title ||= stemOf(name);
  return doc;
}

/** The drawing of an editor in one of the formats, as base64. */
export async function writeDiagram(e, format) {
  const doc = e.drawing;
  const page = e.page();
  switch (format) {
    case 'vsdx': return bytesToBase64(exportVsdx(doc));
    case 'mdgt': return text64(serialize(doc, { template: true }));
    case 'svg': return text64(`<?xml version="1.0" encoding="UTF-8"?>\n${diagramSvg(doc, page, { transparent: false, padding: 16, language: lang() }).svg}`);
    case 'png': return (await diagramPicture(doc, page, { language: lang() })).src.split(',')[1];
    case 'jpg': { const p = diagramSvg(doc, page, { transparent: false, padding: 16, language: lang() }); return bytesToBase64(await canvasBytes(await svgCanvas(p.svg, p.width, p.height, 2, '#ffffff'), 'image/jpeg')); }
    case 'html': return text64(exportHtml(doc, { measure, language: lang() }));
    case 'csv': return text64(exportShapeDataCsv(doc, { language: lang() }));
    default: return text64(serialize(doc));
  }
}

/** The pages that print: with something on them, else the first. */
export const pagesOf = (doc) => { const list = foregroundPages(doc); const full = list.filter((p) => pageHasContent(doc, p)); return full.length ? full : list.slice(0, 1); };

/** The pages for the print window: { html, width, height } in points; each page fills one sheet. */
export function printPlan(e) {
  const doc = e.drawing;
  const pages = pagesOf(doc);
  const first = pages[0];
  const width = Math.round(first.width * 0.75); const height = Math.round(first.height * 0.75);
  const parts = pages.map((page, i) => {
    const { svg } = renderPageSvg(doc, page, { area: 'page', printOnly: true, measure, language: lang(), keyPrefix: `p${i}-` });
    const fit = svg.replace('<svg ', '<svg preserveAspectRatio="xMidYMid meet" ').replace(/ width="[\d.]+" height="[\d.]+"/, ' width="100%" height="100%"');
    return `<div class="sheet" style="background:${escapeHtml(pageColor(doc, page))}">${fit}</div>`;
  });
  return { html: `<!DOCTYPE html><html lang="${lang()}"><head><meta charset="utf-8"><title>${escapeHtml(doc.title ?? '')}</title><style>@page{size:${width}pt ${height}pt;margin:0}html,body{margin:0;padding:0}.sheet{width:${width}pt;height:${height}pt;overflow:hidden;break-after:page;-webkit-print-color-adjust:exact;print-color-adjust:exact}.sheet:last-child{break-after:auto}.sheet svg{display:block;width:100%;height:100%}</style></head><body>${parts.join('')}</body></html>`, width, height };
}

/** The pages as slides of `pres` (an empty presentation of the core): shapes stay shapes. */
export function toSlides(doc, pres) {
  const blank = pres.slides[0] ?? {};
  const m = 30;
  const slides = pagesOf(doc).map((page, i) => {
    const fit = { w: pres.width - m * 2, h: pres.height - m * 2 };
    const elements = toElements(doc, page, { at: { x: m, y: m }, fit, language: lang() });
    const right = Math.max(0, ...elements.map((el) => el.x + el.w)); const bottom = Math.max(0, ...elements.map((el) => el.y + el.h));
    const dx = Math.max(0, (pres.width - m - right) / 2); const dy = Math.max(0, (pres.height - m - bottom) / 2);
    for (const el of elements) { el.x += dx; el.y += dy; }
    const color = pageColor(doc, page);
    return { ...JSON.parse(JSON.stringify(blank)), id: `${blank.id ?? 's'}-${i + 1}`, layout: 'blank', elements, notes: '', ...(/^#fff(fff)?$/i.test(color) ? {} : { background: { type: 'solid', color } }) };
  });
  return { ...pres, slides };
}

/** The drawing as a document: a heading, the picture (a diagram still) and the shapes' data of each page. */
export async function toHtml(doc) {
  const parts = [`<h1>${escapeHtml(doc.title || t('diagram.untitled'))}</h1>`];
  for (const page of pagesOf(doc)) {
    if (foregroundPages(doc).length > 1) parts.push(`<h2>${escapeHtml(page.name)}</h2>`);
    if (pageHasContent(doc, page)) {
      const p = await diagramPicture({ ...doc, shown: page.id }, page, { scale: 2, language: lang() });
      const k = Math.min(1, 600 / p.width);
      parts.push(`<p><img src="${p.src}" width="${Math.round(p.width * k)}" height="${Math.round(p.height * k)}" alt="${escapeHtml(page.name)}"></p>`);
    }
    const rows = shapeRows(doc, [page]).slice(1).filter((r) => r[2]);
    if (rows.some((r) => r.slice(4).some(Boolean))) parts.push(tableHtml(shapeRows(doc, [page])));
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(doc.title ?? '')}</title></head><body>${parts.join('\n')}</body></html>`;
}
const tableHtml = (rows) => `<table border="1">${rows.map((r, i) => `<tr>${r.map((c) => (i ? `<td>${escapeHtml(c)}</td>` : `<th>${escapeHtml(c)}</th>`)).join('')}</tr>`).join('')}</table>`;

/** Every shape as a row: page, kind, text, where a line goes, and its data. The first row names the columns. */
export function shapeRows(doc, pages = foregroundPages(doc)) {
  const keys = dataKeys(pages);
  const label = (page, end) => { const s = end?.id ? findShape(page, end.id) : null; return s ? (s.text || s.name || masterById(s.master).name[lang()]).replace(/\s*\n\s*/g, ' ') : ''; };
  const rows = [[t('diagram.col.page'), t('diagram.col.shape'), t('diagram.col.text'), t('diagram.col.link'), ...keys]];
  for (const page of pages) {
    for (const s of page.shapes) {
      if (isGroup(s)) continue;
      const line = isConnector(s);
      rows.push([page.name, line ? t('diagram.connector') : masterById(s.master).name[lang()], String(s.text ?? '').replace(/\s*\n\s*/g, ' '), line ? `${label(page, s.from)} → ${label(page, s.to)}` : '', ...keys.map((k) => s.data?.find((f) => f.key === k)?.value ?? '')]);
    }
  }
  return rows;
}

/** An org chart from rows of a table (name, manager, title …) as a drawing of its own. */
export function orgFromRows(csv, title = '') {
  const doc = createDocument({ title: title || t('diagram.make.org'), language: lang() });
  orgChartFromData(doc.pages[0], csv);
  return normalizeDocument(doc, lang());
}

export { statistics };
