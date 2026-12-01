// Export: the document as plain or optimized SVG text, as pictures (PNG, JPEG, WebP, AVIF where the
// browser can write it) of the page, the drawing or the selection at any size, and as PDF (the
// picture at print resolution, losslessly compressed, with its transparency).
import { serializeSvg, stripEditorData, docSize } from './svgdoc.js';
import { call, encodePixels } from './rustcore.js';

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

/**
 * A one-page PDF of a canvas: page width × height in points, the picture losslessly compressed
 * (Flate) with its alpha as a soft mask — written by the Rust core. Returns the bytes.
 */
export async function canvasToPdf(canvas, pageWidthPt, pageHeightPt, { title = 'Drawing', author = '' } = {}) {
  const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const date = `D:${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return encodePixels('pdf', image.width, image.height, new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength), { pageWidth: pageWidthPt, pageHeight: pageHeightPt, title, author, date });
}
