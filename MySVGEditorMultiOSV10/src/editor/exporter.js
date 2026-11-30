// Export: the document as plain or optimized SVG text, as pictures (PNG, JPEG, WebP, AVIF where the
// browser can write it) of the page, the drawing or the selection at any size, and as PDF (the
// picture at print resolution, losslessly compressed, with its transparency).
import { serializeSvg, stripEditorData, docSize } from './svgdoc.js';
import { call } from './rustcore.js';
import { fmt } from './geom.js';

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
  if (!optimize) return serializeSvg(copy, { pretty: !minify, declaration: !minify });
  // The Rust core cleans (and indents) the text.
  const { text } = optimizeText(new XMLSerializer().serializeToString(copy), precision, !minify);
  return `${minify ? '' : '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n'}${text}${minify ? '' : '\n'}`;
}

/** The safe cleaning SVG optimizers do (the Rust core's svgtext::optimize): { text, report }. */
export const optimizeText = (text, precision = 3, indent = true) => call('optimize', { text, precision, indent });

// ───────────────────────── pictures

/**
 * A canvas of an area of the document (doc coordinates) at `width` × `height` pixels, on a
 * background colour ('' = transparent). Pictures in the document must be embedded (data: URLs).
 */
/** The drawing cut to an area (doc coordinates) and sized `width` × `height`, as SVG text (for the
 *  canvas here, or for the Rust side's renderer on the desktop). */
export function areaSvgText(svg, area, width, height) {
  const copy = svg.cloneNode(true);
  stripEditorData(copy);
  copy.setAttribute('viewBox', `${area.x} ${area.y} ${area.width} ${area.height}`);
  copy.setAttribute('width', String(width));
  copy.setAttribute('height', String(height));
  copy.setAttribute('preserveAspectRatio', 'none');
  copy.removeAttribute('style');
  return new XMLSerializer().serializeToString(copy);
}

export async function renderArea(svg, area, width, height, background = '') {
  const text = areaSvgText(svg, area, width, height);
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
