// Export: the document as plain or optimized SVG text, as pictures (PNG, JPEG, WebP, AVIF where the
// browser can write it) of the page, the drawing or the selection at any size, and as PDF (the
// picture at print resolution, losslessly compressed, with its transparency).
import { serializeSvg, stripEditorData, docSize, NON_RENDERED } from './svgdoc.js';
import { removeUnusedDefs } from './style.js';
import { fmt } from './geom.js';

const NUMERIC_ATTRS = new Set(['x', 'y', 'width', 'height', 'rx', 'ry', 'r', 'cx', 'cy', 'x1', 'y1', 'x2', 'y2', 'dx', 'dy', 'stroke-width', 'font-size', 'offset', 'opacity', 'fill-opacity', 'stroke-opacity', 'stop-opacity', 'stdDeviation', 'refX', 'refY']);

const roundNumbers = (text, precision) => String(text).replace(/[-+]?(?:\d+\.\d+|\.\d+|\d+)(?:[eE][-+]?\d+)?/g, (m) => fmt(Number(m), precision));

/**
 * The document as text for saving or exporting.
 *   plain     no Inkscape / Sodipodi data (guides, layer names, locks) and no editor data attributes
 *   optimize  plain + unused defs, empty groups, comments and metadata gone, numbers rounded
 *   minify    no indentation or line breaks
 */
export function exportSvgText(svg, { plain = false, optimize = false, minify = false, precision = 3 } = {}) {
  const copy = svg.cloneNode(true);
  if (plain || optimize) {
    stripEditorData(copy);
    for (const el of [copy, ...copy.querySelectorAll('*')]) {
      for (const attr of [...el.attributes]) if (attr.name.startsWith('data-msv-')) el.removeAttributeNode(attr);
    }
  }
  if (optimize) optimizeTree(copy, precision);
  return serializeSvg(copy, { pretty: !minify, declaration: !minify });
}

/** The cleaning SVG optimizers do, the safe part of it. Returns what it removed. */
export function optimizeTree(svg, precision = 3) {
  const report = { comments: 0, metadata: 0, emptyGroups: 0, unusedDefs: 0, emptyAttributes: 0 };
  // Comments.
  const walker = document.createTreeWalker(svg, NodeFilter.SHOW_COMMENT);
  const comments = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  for (const c of comments) { c.remove(); report.comments += 1; }
  for (const el of [...svg.querySelectorAll('metadata')]) { el.remove(); report.metadata += 1; }
  report.unusedDefs = removeUnusedDefs(svg);
  // Empty groups and defs (several passes: a group of empty groups is empty too).
  for (let pass = 0; pass < 6; pass += 1) {
    let any = false;
    for (const el of [...svg.querySelectorAll('g, defs')]) {
      if (!el.children.length && !el.textContent.trim() && !el.id?.startsWith('layer')) { el.remove(); report.emptyGroups += 1; any = true; }
    }
    if (!any) break;
  }
  for (const el of [svg, ...svg.querySelectorAll('*')]) {
    for (const attr of [...el.attributes]) {
      if (attr.value.trim() === '' && attr.name !== 'id') { el.removeAttributeNode(attr); report.emptyAttributes += 1; continue; }
      if (attr.name === 'd' || attr.name === 'points' || attr.name === 'transform' || attr.name === 'viewBox' || NUMERIC_ATTRS.has(attr.name)) attr.value = roundNumbers(attr.value, precision);
    }
    if (el.getAttribute('style')) el.setAttribute('style', roundNumbers(el.getAttribute('style'), precision).replace(/;\s*$/, ''));
  }
  // Whitespace-only text between elements outside text content.
  const tw = document.createTreeWalker(svg, NodeFilter.SHOW_TEXT);
  const blanks = [];
  while (tw.nextNode()) { const n = tw.currentNode; if (!n.textContent.trim() && !n.parentElement.closest('text, style')) blanks.push(n); }
  for (const n of blanks) n.remove();
  return report;
}

// ───────────────────────── pictures

/**
 * A canvas of an area of the document (doc coordinates) at `width` × `height` pixels, on a
 * background colour ('' = transparent). Pictures in the document must be embedded (data: URLs).
 */
export async function renderArea(svg, area, width, height, background = '') {
  const copy = svg.cloneNode(true);
  stripEditorData(copy);
  copy.setAttribute('viewBox', `${area.x} ${area.y} ${area.width} ${area.height}`);
  copy.setAttribute('width', String(width));
  copy.setAttribute('height', String(height));
  copy.setAttribute('preserveAspectRatio', 'none');
  copy.removeAttribute('style');
  const text = new XMLSerializer().serializeToString(copy);
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    const loaded = new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('The drawing could not be rendered (a broken picture or font in it?).')); });
    img.src = url;
    await loaded;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    const ctx = canvas.getContext('2d');
    if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const RASTER_TYPES = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };

/** Can this browser write the format? (WebView2 / Chrome: PNG, JPEG, WebP; AVIF rarely.) */
export async function canWrite(format) {
  const canvas = document.createElement('canvas');
  canvas.width = 2; canvas.height = 2;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, RASTER_TYPES[format]));
  return Boolean(blob && blob.type === RASTER_TYPES[format]);
}

export async function canvasBlob(canvas, format, quality = 0.92) {
  const type = RASTER_TYPES[format] ?? 'image/png';
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  if (!blob) throw new Error(`This browser cannot write ${format.toUpperCase()}.`);
  return blob;
}

/** The area an export covers: the page, the drawing's bounds or the selection's bounds. */
export function pageArea(svg) {
  const s = docSize(svg);
  return { ...s.viewBox };
}

// ───────────────────────── PDF

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * A one-page PDF of a canvas: page width × height in points, the picture losslessly compressed
 * (Flate) with its alpha as a soft mask. Returns the bytes.
 */
export async function canvasToPdf(canvas, pageWidthPt, pageHeightPt, { title = 'Drawing', author = '' } = {}) {
  const w = canvas.width;
  const h = canvas.height;
  const data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const rgb = new Uint8Array(w * h * 3);
  const alpha = new Uint8Array(w * h);
  let opaque = true;
  for (let i = 0, j = 0, k = 0; i < data.length; i += 4, j += 3, k += 1) {
    rgb[j] = data[i]; rgb[j + 1] = data[i + 1]; rgb[j + 2] = data[i + 2];
    alpha[k] = data[i + 3];
    if (data[i + 3] !== 255) opaque = false;
  }
  const [rgbZ, alphaZ] = await Promise.all([deflate(rgb), opaque ? null : deflate(alpha)]);
  const enc = new TextEncoder();
  const chunks = [];
  let length = 0;
  const offsets = [];
  const push = (part) => { const bytes = typeof part === 'string' ? enc.encode(part) : part; chunks.push(bytes); length += bytes.length; };
  const object = (n, dict, stream) => {
    offsets[n] = length;
    push(`${n} 0 obj\n${dict}\n`);
    if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); }
    push('endobj\n');
  };
  const pw = fmt(pageWidthPt, 3);
  const ph = fmt(pageHeightPt, 3);
  const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
  const esc = (s) => String(s).replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, '?');
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`);
  object(4, `<< /Length ${content.length} >>`, enc.encode(content));
  object(5, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${rgbZ.length}${alphaZ ? ' /SMask 6 0 R' : ''} >>`, rgbZ);
  if (alphaZ) object(6, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${alphaZ.length} >>`, alphaZ);
  const infoN = alphaZ ? 7 : 6;
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const date = `D:${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  object(infoN, `<< /Title (${esc(title)}) /Author (${esc(author)}) /Producer (MySVGEditor) /CreationDate (${date}) >>`);
  const xref = length;
  const count = infoN + 1;
  let table = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let n = 1; n < count; n += 1) table += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${count} /Root 1 0 R /Info ${infoN} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** Is the subtree free of anything that will not render in an <img> (external pictures)? */
export function externalImages(svg) {
  return [...svg.querySelectorAll('image')].filter((img) => {
    const href = img.getAttribute('href') ?? img.getAttribute('xlink:href') ?? '';
    return href && !href.startsWith('data:') && !NON_RENDERED.has(img.parentElement?.localName);
  }).length;
}
