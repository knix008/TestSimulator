// A diagram inside another document: a PNG that every program shows, with the diagram itself in a private
// chunk of the file ("mdGm", right after the header, marked safe to copy). Wherever the PNG's bytes go —
// a Word document, a workbook, slides, the clipboard — the diagram goes with it and opens again for editing.
import { crc32 } from './core/zip.js';
import { expandFields, pageNumbers, renderPageSvg, textBoxOf, wrapText } from './core/svg.js';
import { normalizeDocument } from './core/format.js';
import { contentBounds, isConnector, isGroup, layerState } from './core/diagram.js';
import { unionBounds } from './core/geometry.js';
import { resolveConnectorStyle, resolveShapeStyle } from './core/designs.js';
import { masterById } from './core/stencils.js';
import { routePage } from './core/routing.js';
import { measure } from './dom.js';

const CHUNK = 'mdGm';
const PNG_URL = 'data:image/png;base64,';
const MAX_SIDE = 6000;
const MAX_AREA = 24e6;

const toBase64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const fromBase64 = (text) => { const s = atob(text); const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i); return out; };
const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/** The PNG with the text in its private chunk (any it had before goes). */
export async function embed(png, text) {
  const packed = await through(new TextEncoder().encode(text), new CompressionStream('deflate'));
  const chunk = new Uint8Array(12 + packed.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, packed.length);
  for (let i = 0; i < 4; i += 1) chunk[4 + i] = CHUNK.charCodeAt(i);
  chunk.set(packed, 8);
  view.setUint32(8 + packed.length, crc32(chunk.subarray(4, 8 + packed.length)));
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, 33));
  out.set(chunk, 33);
  out.set(png.subarray(33), 33 + chunk.length);
  return out;
}

/** The text of the private chunk of a PNG, or null. */
export async function extract(png) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  if (png.length < 45 || view.getUint32(0) !== 0x89504e47) return null;
  for (let at = 8; at + 12 <= png.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    if (type === CHUNK) return new TextDecoder().decode(await through(png.subarray(at + 8, at + 8 + length), new DecompressionStream('deflate')));
    if (type === 'IDAT' || type === 'IEND') return null;
    at += 12 + length;
  }
  return null;
}

/** Whether a picture address is a diagram (looks at the first bytes only: cheap enough for menus). */
export function isDiagramPicture(src) {
  if (!src?.startsWith?.(PNG_URL)) return false;
  try { return atob(src.slice(PNG_URL.length, PNG_URL.length + 56)).slice(37, 41) === CHUNK; } catch { return false; }
}

const documentOf = (text) => {
  const raw = JSON.parse(text);
  const doc = normalizeDocument(raw);
  if (doc.pages.some((p) => p.id === raw.shown)) doc.shown = raw.shown;
  return doc;
};
/** The diagram in a picture (its document), or null. */
export async function readDiagram(src) {
  if (!isDiagramPicture(src)) return null;
  try { return documentOf(await extract(fromBase64(src.slice(PNG_URL.length)))); } catch { return null; }
}
/** The diagram a PDF keeps with a picture (base64 of the compressed text), or null. */
export async function unpackDiagram(packed) {
  try { return documentOf(new TextDecoder().decode(await through(fromBase64(packed), new DecompressionStream('deflate')))); } catch { return null; }
}

/** The first diagram picture in some HTML: its address, or ''. */
export function diagramIn(html) {
  if (!html || !html.includes(PNG_URL)) return '';
  for (const m of html.matchAll(/<img\b[^>]*?\bsrc=["']?(data:image\/png;base64,[A-Za-z0-9+/=]+)/gi)) if (isDiagramPicture(m[1])) return m[1];
  return '';
}

/** An SVG as a canvas `scale` times its size (no bigger than a picture may be). */
export async function svgCanvas(svg, width, height, scale = 1, background = null) {
  const k = Math.min(scale, MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_AREA / (width * height)));
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * k));
    canvas.height = Math.max(1, Math.round(height * k));
    const g = canvas.getContext('2d');
    if (background) { g.fillStyle = background; g.fillRect(0, 0, canvas.width, canvas.height); }
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally { URL.revokeObjectURL(url); }
}

export const canvasBytes = (canvas, type = 'image/png', quality = 0.92) => new Promise((resolve, reject) => {
  canvas.toBlob((blob) => (blob ? blob.arrayBuffer().then((b) => resolve(new Uint8Array(b))) : reject(new Error('picture'))), type, quality);
});

/** Whether a page has anything to show. */
export const pageHasContent = (doc, page) => Boolean(page.shapes.length || (page.backgroundId && doc.pages.find((p) => p.id === page.backgroundId)?.shapes.length));

/** What is drawn on a page with the words that stand outside their shapes (labels under icons, on lines). */
export function inkBounds(doc, page, ids = null, routes = routePage(doc, page)) {
  const wanted = ids ? new Set(ids) : null;
  const boxes = [contentBounds(page, ids, (s) => routes.get(s.id) ?? { points: [] })];
  const numbers = pageNumbers(doc, page);
  const ctx = { doc, page, fieldPage: page, pageNumber: numbers.n, pageCount: numbers.total, language: doc.language, locale: 'en-US', now: null };
  for (const shape of page.shapes) {
    if (!shape.text || isGroup(shape) || !layerState(page, shape).visible || (wanted && !wanted.has(shape.id) && !wanted.has(shape.groupId))) continue;
    const text = expandFields(shape.text, ctx, shape);
    if (isConnector(shape)) {
      const at = routes.get(shape.id)?.label;
      if (!at) continue;
      const style = resolveConnectorStyle(doc, shape);
      const w = Math.min(260, measure(text, style) + 12); const h = text.split('\n').length * (style.fontSize ?? 12) * 1.3;
      boxes.push({ x: at.x - w / 2, y: at.y - h / 2, w, h });
      continue;
    }
    const master = masterById(shape.master);
    const [l, t0, r, b] = master.text ?? [0, 0, 1, 1];
    if (l >= 0 && t0 >= 0 && r <= 1 && b <= 1) continue;
    const box = textBoxOf(master, shape);
    const style = resolveShapeStyle(doc, shape);
    const lines = wrapText(text, Math.max(4, box.w - (style.margin ?? 4) * 2), style, measure);
    const h = Math.min(box.h, lines.length * (style.fontSize ?? 13) * (style.lineSpacing ?? 1.2) + (style.margin ?? 4) * 2);
    const w = Math.max(4, ...lines.map((line) => measure(line, style))) + 8;
    const y = style.valign === 'top' ? box.y : style.valign === 'bottom' ? box.y + box.h - h : box.y + (box.h - h) / 2;
    boxes.push({ x: shape.x + box.x + box.w / 2 - Math.max(w, Math.min(box.w, shape.w)) / 2, y: shape.y + y, w: Math.max(w, Math.min(box.w, shape.w)), h });
  }
  return unionBounds(boxes);
}

/** A page (or some of its shapes) as SVG, cut to what is drawn: { svg, width, height }. */
export function diagramSvg(doc, page, { ids = null, transparent = true, padding = 8, area = null, language = 'ko' } = {}) {
  const routes = routePage(doc, page);
  const ink = area === 'page' ? null : inkBounds(doc, page, ids, routes);
  // Lines are thick and shadows fall outside: a little room around.
  const box = ink && { x: ink.x - padding, y: ink.y - padding, w: ink.w + padding * 2, h: ink.h + padding * 2 };
  return renderPageSvg(doc, page, { area: box ? 'box' : 'page', box, ids, transparent, measure, routes, language });
}

/**
 * A diagram as a picture for another document: { src, width, height } (px at 96 dpi), three times as
 * fine as it is large. `ids`: only those shapes.
 */
export async function diagramPicture(doc, page = doc.pages[0], { ids = null, scale = 3, language = doc.language ?? 'ko' } = {}) {
  const { svg, width, height } = diagramSvg(doc, page, { ids, language });
  const png = await canvasBytes(await svgCanvas(svg, width, height, scale));
  // The page shown comes first when the diagram opens again.
  const kept = { ...doc, shown: page.id };
  const bytes = await embed(png, JSON.stringify(kept));
  return { src: PNG_URL + toBase64(bytes), width, height, svg };
}
