// package dnd: any picture file → something every webview draws. Formats the webview shows (PNG, APNG,
// JPEG, GIF, WebP, AVIF, BMP, ICO, SVG) keep their bytes; the others are decoded here (TIFF: UTIF2,
// HEIC/HEIF: libheif wasm, JPEG XL: libjxl wasm, TGA / PCX / PNM / DDS / PSD / RAW: decoders.js,
// EMF / WMF: the desktop renders them with GDI) and get a PNG / JPEG display copy; the original bytes
// are kept beside it (image element field `original`, Architecture.md › Extension: dnd).
import { sniff, extOf, stemOf, NATIVE_IMAGE, IMAGE_MIME, FORMAT_NAMES, looksLikeSvg } from './detect.js';
import * as D from './decoders.js';
import * as P from '../io/platform.js';
import { t } from '../core/i18n.js';

const VENDOR = new URL('../../vendor/dnd/', import.meta.url);
const scripts = new Map();
function loadScript(rel) {
  if (!scripts.has(rel)) {
    scripts.set(rel, new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = new URL(rel, VENDOR).href;
      s.onload = () => res(); s.onerror = () => rej(new Error(`${rel} failed to load`));
      document.head.appendChild(s);
    }));
  }
  return scripts.get(rel);
}

export class PictureError extends Error {
  constructor(fmt, detail = '') { super(t('dnd.formatFailed', { fmt: FORMAT_NAMES[fmt] || String(fmt || '?').toUpperCase(), msg: detail })); this.fmt = fmt; this.detail = detail; }
}

/** Natural size of an image URL / blob (rejects when the webview cannot decode it). */
export function measure(url) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight });
    im.onerror = () => rej(new Error('decode failed'));
    im.src = url;
  });
}
async function measureBytes(bytes, mime) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  try { return await measure(url); } finally { URL.revokeObjectURL(url); }
}
/** SVG natural size: width/height attributes, else the viewBox, else 640 × 480. */
export function svgSize(text) {
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0] || '';
  const num = (n) => { const m = new RegExp(`\\b${n}\\s*=\\s*["']\\s*([\\d.]+)\\s*(px|pt|mm|cm|in)?`, 'i').exec(tag); if (!m) return null; const k = { pt: 96 / 72, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 }[(m[2] || '').toLowerCase()] || 1; return +m[1] * k; };
  const vb = /viewBox\s*=\s*["']\s*([-\d.e]+)[\s,]+([-\d.e]+)[\s,]+([\d.e]+)[\s,]+([\d.e]+)/i.exec(tag);
  let w = num('width'), h = num('height');
  if (vb && (!w || !h)) { const vw = +vb[3], vh = +vb[4]; if (w && !h) h = w * vh / vw; else if (h && !w) w = h * vw / vh; else { w = vw; h = vh; } }
  return { w: Math.round(w || 640), h: Math.round(h || 480) };
}

async function gunzip(u8) {
  return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

/** RGBA pixels → PNG bytes (or JPEG when `jpeg`). */
export async function encodeRgba({ w, h, data }, { jpeg = false } = {}) {
  const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  c.getContext('2d').putImageData(new ImageData(data instanceof Uint8ClampedArray ? data : new Uint8ClampedArray(data.buffer || data), w, h), 0, 0);
  const type = jpeg ? 'image/jpeg' : 'image/png';
  const blob = c.convertToBlob ? await c.convertToBlob({ type, quality: 0.92 }) : await new Promise((r) => c.toBlob(r, type, 0.92));
  return new Uint8Array(await blob.arrayBuffer());
}
/** An image URL drawn into a PNG of w × h (SVG → raster copy). */
export async function rasterUrl(url, w, h) {
  const im = new Image();
  im.src = url;
  await im.decode();
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

let heif = null;
async function decodeHeic(u8) {
  if (!heif) { const { default: factory } = await import('../../vendor/dnd/libheif/libheif-bundle.mjs'); heif = await factory(); }
  const dec = new heif.HeifDecoder();
  const imgs = dec.decode(u8);
  try {
    if (!imgs.length) throw new Error('no picture inside');
    const im = imgs[0], w = im.get_width(), h = im.get_height();
    const out = await new Promise((res, rej) => im.display({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }, (r) => (r ? res(r) : rej(new Error('HEIF processing error')))));
    return { w, h, data: out.data };
  } finally { for (const im of imgs) im.free?.(); dec.decoder?.delete?.(); }
}
async function decodeJxl(u8) {
  const { default: decode } = await import('../../vendor/dnd/jxl/decode.js');
  const img = await decode(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
  return { w: img.width, h: img.height, data: img.data };
}
/** TIFF pages via UTIF2: [{ w, h }] and a decoder per page. */
export async function tiffPages(u8) {
  await loadScript('pako/pako.min.js');
  await loadScript('utif/UTIF.js');
  const UTIF = window.UTIF;
  const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  const ifds = UTIF.decode(buf).filter((f) => f.t256 && f.t257 && !(f.t254 && (f.t254[0] & 1)));   // skip reduced-resolution thumbnails
  return ifds.map((ifd) => ({ w: ifd.t256[0], h: ifd.t257[0], decode: () => { UTIF.decodeImage(buf, ifd); return { w: ifd.width, h: ifd.height, data: new Uint8ClampedArray(UTIF.toRGBA8(ifd).buffer) }; } }));
}
/** Logical size (px at 96 dpi) and the extents to render an EMF / WMF with, from its header. */
export function metafileInfo(u8, fmt) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (fmt === 'emf') {
    const b = [8, 12, 16, 20].map((o) => dv.getInt32(o, true)), f = [24, 28, 32, 36].map((o) => dv.getInt32(o, true));
    const bw = Math.max(1, b[2] - b[0] + 1), bh = Math.max(1, b[3] - b[1] + 1);
    let w = Math.round((f[2] - f[0]) / 2540 * 96), h = Math.round((f[3] - f[1]) / 2540 * 96);
    if (!(w > 0 && h > 0)) { w = bw; h = bh; }
    return { w, h, xExt: bw, yExt: bh };
  }
  if (dv.getUint32(0, true) !== 0x9ac6cdd7) return null;   // a WMF without a placeable header has no size
  const xe = Math.abs(dv.getInt16(10, true) - dv.getInt16(6, true)), ye = Math.abs(dv.getInt16(12, true) - dv.getInt16(8, true));
  const inch = dv.getUint16(14, true) || 1440;
  return { w: Math.max(1, Math.round(xe / inch * 96)), h: Math.max(1, Math.round(ye / inch * 96)), xExt: xe, yExt: ye };
}
/** EMF / WMF drawn in the page with rtf.js's EMFJS / WMFJS (MIT, src/vendor/dnd/rtfjs) → RGBA. */
async function metafileJs(u8, fmt) {
  const info = metafileInfo(u8, fmt);
  if (!info) throw new PictureError(fmt, t('dnd.wmfNoSize'));
  await loadScript(fmt === 'emf' ? 'rtfjs/EMFJS.bundle.js' : 'rtfjs/WMFJS.bundle.min.js');
  const lib = fmt === 'emf' ? window.EMFJS : window.WMFJS;
  lib.loggingEnabled?.(false);
  const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  const k = Math.min(2, 4000 / Math.max(info.w, info.h));
  const pw = Math.max(1, Math.round(info.w * k)), ph = Math.max(1, Math.round(info.h * k));
  const svg = new lib.Renderer(buf).render({ width: `${pw}px`, height: `${ph}px`, wExt: info.xExt, hExt: info.yExt, xExt: info.xExt, yExt: info.yExt, mapMode: 8 });
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
  try {
    const im = new Image(); im.src = url; await im.decode();
    const c = document.createElement('canvas'); c.width = pw; c.height = ph;
    const g = c.getContext('2d'); g.drawImage(im, 0, 0, pw, ph);
    return { w: pw, h: ph, lw: info.w, lh: info.h, data: g.getImageData(0, 0, pw, ph).data };
  } finally { URL.revokeObjectURL(url); }
}
async function metafile(u8, fmt) {
  if (!P.isDesktop) return metafileJs(u8, fmt);
  let r;
  try { r = new Uint8Array(await P.invokeRaw('dnd_metafile', u8, { kind: fmt })); } catch { return metafileJs(u8, fmt); }   // other OS: no GDI
  const dv = new DataView(r.buffer, r.byteOffset);
  const w = dv.getUint32(0, true), h = dv.getUint32(4, true);   // rendered pixels (sharper than 96 dpi)
  return { w, h, lw: dv.getUint32(8, true), lh: dv.getUint32(12, true), data: new Uint8ClampedArray(r.buffer.slice(r.byteOffset + 16, r.byteOffset + 16 + w * h * 4)) };
}

/**
 * Any picture → { bytes, mime, w, h, name, fmt, original: { bytes, mime } | null, raster: PNG bytes | null }.
 * `bytes` is what the slide shows; `original` the dropped file when it had to be converted; `raster`
 * a PNG copy of an SVG (PPTX needs one). `page`: TIFF page index; `pickPage(count)` → index | 'all'.
 * Several pictures come back as an array when a multi-page TIFF is taken with 'all'.
 */
export async function importPicture(bytes, name, { page = null, pickPage = null } = {}) {
  let u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let fmt = sniff(u8, name) || (/^svgz?$/.test(extOf(name)) ? 'svg' : '');
  if (!fmt && looksLikeSvg(u8)) fmt = 'svg';
  if (!fmt) throw new PictureError(extOf(name) || '?', t('dnd.unknownPicture'));
  const base = { name, fmt, original: null, raster: null };
  try {
    if (fmt === 'svgz') { u8 = await gunzip(u8); fmt = 'svg'; base.name = `${stemOf(name)}.svg`; }
    if (fmt === 'svg') {
      const text = new TextDecoder().decode(u8);
      const { w, h } = svgSize(text);
      const url = URL.createObjectURL(new Blob([u8], { type: 'image/svg+xml' }));
      let raster = null;
      try { await measure(url); raster = await rasterUrl(url, Math.min(w, 2000), Math.min(h, 2000) * (Math.min(w, 2000) / w)); } catch { throw new Error(t('dnd.badSvg')); } finally { URL.revokeObjectURL(url); }
      return { ...base, fmt: 'svg', bytes: u8, mime: 'image/svg+xml', w, h, raster };
    }
    if (fmt === 'cur') { const ico = D.curToIco(u8); const s = await measureBytes(ico, 'image/x-icon'); return { ...base, bytes: ico, mime: 'image/x-icon', ...s, original: { bytes: u8, mime: 'image/x-icon' } }; }
    if (NATIVE_IMAGE.has(fmt)) {
      try { const s = await measureBytes(u8, IMAGE_MIME[fmt]); return { ...base, bytes: u8, mime: IMAGE_MIME[fmt], ...s }; }
      catch (e) { if (fmt !== 'avif') throw e; }   // an engine without AVIF: libheif reads it too
    }
    let px, jpeg = false, pages = null;
    switch (fmt) {
      case 'heic': case 'avif': px = await decodeHeic(u8); jpeg = true; break;
      case 'jxl': px = await decodeJxl(u8); break;
      case 'tiff': {
        const list = await tiffPages(u8);
        if (!list.length) throw new Error('no page');
        let idx = page;
        if (idx == null && list.length > 1 && pickPage) idx = await pickPage(list.length);
        if (idx === null && list.length > 1 && pickPage) return [];   // cancelled
        if (idx === 'all') pages = list;
        else px = list[Math.max(0, Math.min(list.length - 1, +idx || 0))].decode();
        break;
      }
      case 'tga': px = D.decodeTga(u8); break;
      case 'pcx': px = D.decodePcx(u8); break;
      case 'pnm': px = D.decodePnm(u8); break;
      case 'dds': px = D.decodeDds(u8); break;
      case 'psd': px = D.decodePsd(u8); break;
      case 'raw': {
        const jp = D.embeddedJpeg(u8);
        if (!jp) throw new Error(t('dnd.rawNoPreview'));
        const s = await measureBytes(jp, 'image/jpeg');
        return { ...base, bytes: jp.slice(), mime: 'image/jpeg', ...s, original: { bytes: u8, mime: IMAGE_MIME.raw } };
      }
      case 'emf': case 'wmf': {
        if (u8[0] === 0x1f && u8[1] === 0x8b) u8 = await gunzip(u8);
        px = await metafile(u8, fmt);
        break;
      }
      default: throw new Error(t('dnd.unknownPicture'));
    }
    const original = { bytes: u8, mime: IMAGE_MIME[fmt] || 'application/octet-stream' };
    if (pages) {
      const out = [];
      for (const pg of pages) { const p = pg.decode(); out.push({ ...base, bytes: await encodeRgba(p), mime: 'image/png', w: p.w, h: p.h, original }); }
      return out;
    }
    const enc = await encodeRgba(px, { jpeg: jpeg && !hasAlpha(px) });
    return { ...base, bytes: enc, mime: jpeg && !hasAlpha(px) ? 'image/jpeg' : 'image/png', w: px.lw || px.w, h: px.lh || px.h, original };
  } catch (e) {
    if (e instanceof PictureError) throw e;
    throw new PictureError(fmt, String(e?.message || e));
  }
}
function hasAlpha({ data }) { for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true; return false; }
