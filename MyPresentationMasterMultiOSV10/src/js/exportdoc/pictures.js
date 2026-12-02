// Package exportdoc — makes the picture files a document export needs (page side, needs the DOM).
//   'media'   a picture shown as stored: the file itself when it is PNG / JPEG / GIF (or SVG for SVG
//             output) and not wider than the limit; otherwise redrawn in the chosen format
//   'element' a chart, diagram, icon, shape, cropped / recoloured picture …: drawn as on the slide (on the
//             slide's background, so light text stays legible) and cut to the object; SVG output uses the
//             vector writer (pictures/vectorSvg.js)
//   'slide'   the whole slide
// fillPictures(pics, opts) sets pic.file = { mime, ext, data, pxW, pxH } on each.
import { slideToCanvas } from '../io/rasterize.js';
import { bytesToBase64 } from '../core/util.js';

const MIME = { png: 'image/png', jpeg: 'image/jpeg', svg: 'image/svg+xml' };
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/svg+xml': 'svg' };
const enc = new TextEncoder();

const toBytes = (cv, mime, q) => new Promise((res, rej) => cv.toBlob((b) => (b ? b.arrayBuffer().then((a) => res(new Uint8Array(a))) : rej(new Error('canvas export blocked'))), mime, q));
const dataUrl = (m) => (m ? `data:${m.mime};base64,${bytesToBase64(m.data)}` : '');

async function loadImage(url) {
  const img = new Image();
  img.decoding = 'sync';
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('picture')); img.src = url; });
  return img;
}

/** Rotated bounds of an element in slide px. */
function boundsOf(e, doc) {
  const r = ((e.rot || 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r));
  const w = (e.w || 1) * c + (e.h || 1) * s, h = (e.w || 1) * s + (e.h || 1) * c;
  const cx = (e.x || 0) + (e.w || 0) / 2, cy = (e.y || 0) + (e.h || 0) / 2;
  const pad = e.shadow || e.glow ? 12 : 2;
  const x0 = Math.max(0, cx - w / 2 - pad), y0 = Math.max(0, cy - h / 2 - pad);
  const x1 = Math.min(doc.size.w, cx + w / 2 + pad), y1 = Math.min(doc.size.h, cy + h / 2 + pad);
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

/** A canvas scaled down to maxWidth (px), encoded. */
async function encodeCanvas(cv, fmt, quality, maxWidth) {
  let src = cv;
  if (maxWidth && cv.width > maxWidth) {
    const k = maxWidth / cv.width;
    src = document.createElement('canvas');
    src.width = Math.round(cv.width * k); src.height = Math.max(1, Math.round(cv.height * k));
    const g = src.getContext('2d');
    g.imageSmoothingQuality = 'high';
    if (fmt === 'jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, src.width, src.height); }
    g.drawImage(cv, 0, 0, src.width, src.height);
  } else if (fmt === 'jpeg') {
    const c2 = document.createElement('canvas');
    c2.width = cv.width; c2.height = cv.height;
    const g = c2.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c2.width, c2.height); g.drawImage(cv, 0, 0);
    src = c2;
  }
  const mime = MIME[fmt] || 'image/png';
  return { mime, ext: EXT[mime], data: await toBytes(src, mime, quality), pxW: src.width, pxH: src.height };
}

/**
 * opts: { doc, getMedia(id), format: 'png'|'jpeg'|'svg', raster: true (no SVG — DOCX), scale (1..3),
 *         maxWidth (px, 0 = none), quality (0..1), onProgress(i, n), signal }
 */
export async function fillPictures(pics, opts) {
  const { doc, getMedia } = opts;
  const fmt = opts.raster && opts.format === 'svg' ? 'png' : (opts.format || 'png');
  const scale = opts.scale || 1.5, maxW = opts.maxWidth || 0, q = opts.quality ?? 0.9;
  const mediaUrl = (id) => { const m = getMedia(id); return m && m.mime?.startsWith('image/') ? dataUrl(m) : ''; };
  for (let i = 0; i < pics.length; i++) {
    if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    opts.onProgress?.(i, pics.length);
    const p = pics[i];
    try {
      if (p.req === 'media') {
        const m = getMedia(p.media);
        if (!m) { p.file = null; continue; }
        if (m.mime === 'image/svg+xml' && fmt === 'svg') { p.file = { mime: m.mime, ext: 'svg', data: m.data, pxW: p.w, pxH: p.h }; continue; }
        const img = await loadImage(dataUrl(m));
        const keep = ['image/png', 'image/jpeg', 'image/gif'].includes(m.mime) && (!maxW || img.naturalWidth <= maxW);
        if (keep) { p.file = { mime: m.mime, ext: EXT[m.mime], data: m.data, pxW: img.naturalWidth, pxH: img.naturalHeight }; continue; }
        const cv = document.createElement('canvas');
        cv.width = img.naturalWidth || Math.round(p.w * scale); cv.height = img.naturalHeight || Math.round(p.h * scale);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        p.file = await encodeCanvas(cv, fmt === 'svg' ? 'png' : fmt, q, maxW);
      } else if (p.req === 'element') {
        const b = boundsOf(p.el, doc);
        if (fmt === 'svg') {
          const { vectorSvg } = await import('../pictures/vectorSvg.js');
          const { svg } = vectorSvg({ doc, slide: p.slide, els: [p.el], mediaUrl, box: b, scale: 1 });
          p.file = { mime: 'image/svg+xml', ext: 'svg', data: enc.encode(`<?xml version="1.0" encoding="UTF-8"?>\n${svg}`), pxW: Math.round(b.w), pxH: Math.round(b.h) };
          continue;
        }
        const solo = { ...p.slide, elements: [p.el], hideMaster: true, animations: [] };
        const k = scale;
        const full = await slideToCanvas(solo, doc, getMedia, Math.round(doc.size.w * k));
        const cut = document.createElement('canvas');
        cut.width = Math.max(1, Math.round(b.w * k)); cut.height = Math.max(1, Math.round(b.h * k));
        cut.getContext('2d').drawImage(full, Math.round(b.x * k), Math.round(b.y * k), cut.width, cut.height, 0, 0, cut.width, cut.height);
        p.file = await encodeCanvas(cut, fmt, q, maxW);
      } else {
        if (fmt === 'svg') {
          const { vectorSvg } = await import('../pictures/vectorSvg.js');
          const { svg } = vectorSvg({ doc, slide: p.slide, mediaUrl, box: { x: 0, y: 0, w: doc.size.w, h: doc.size.h }, scale: 1 });
          p.file = { mime: 'image/svg+xml', ext: 'svg', data: enc.encode(`<?xml version="1.0" encoding="UTF-8"?>\n${svg}`), pxW: doc.size.w, pxH: doc.size.h };
          continue;
        }
        const cv = await slideToCanvas(p.slide, doc, getMedia, Math.round(doc.size.w * scale), { background: '#ffffff' });
        p.file = await encodeCanvas(cv, fmt, q, maxW);
      }
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      p.file = null;   // the writers show the alt text instead
    }
  }
  opts.onProgress?.(pics.length, pics.length);
  return pics;
}
