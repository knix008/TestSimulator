// The Image workbench's arithmetic (no DOM, no kernel): the pixel size of a picture read from its bytes (PNG,
// JPEG, BMP, GIF, WEBP, SVG), data URLs, the plane a picture is put on, its corners in the world, the size kept
// in proportion, and the uniform scale from two picked points and the real distance between them.
import { placementFromFrame, normalizePlacement, frameOf } from '../core/placement.js';

/** Picture formats the import accepts: extension → MIME type. */
export const IMAGE_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', bmp: 'image/bmp', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'bmp', 'webp', 'svg', 'gif'];
/** The planes a picture can be put on (Placement turns and moves it further). */
export const IMAGE_PLANES = ['XY', 'XZ', 'YZ'];
/** Millimetres per pixel when a picture comes in (96 pixels to the inch). */
export const MM_PER_PIXEL = 25.4 / 96;

const extOf = (name) => String(name ?? '').toLowerCase().split('.').pop();
export const mimeOfName = (name) => IMAGE_MIME[extOf(name)] ?? null;

const u16be = (b, i) => (b[i] << 8) | b[i + 1];
const u16le = (b, i) => b[i] | (b[i + 1] << 8);
const u24le = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u32be = (b, i) => ((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
const i32le = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24);
const ascii = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n));

/** A length in an SVG attribute ("120", "120px", "30mm", "2in") in pixels; null when there is none. */
function svgLength(text) {
  const m = /^\s*([0-9.]+(?:e[+-]?\d+)?)\s*(px|mm|cm|in|pt|pc)?\s*$/i.exec(String(text ?? ''));
  if (!m) return null;
  const k = { px: 1, mm: 96 / 25.4, cm: 960 / 25.4, in: 96, pt: 96 / 72, pc: 16 }[(m[2] ?? 'px').toLowerCase()];
  const v = Number(m[1]) * k;
  return v > 0 ? v : null;
}

/** The size in pixels of an SVG document (width/height, else the view box); null when it has none. */
export function svgSize(text) {
  const tag = /<svg\b[^>]*>/i.exec(String(text ?? ''))?.[0];
  if (!tag) return null;
  const attr = (name) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1];
  const vb = (attr('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const vw = vb.length === 4 && vb[2] > 0 ? vb[2] : null; const vh = vb.length === 4 && vb[3] > 0 ? vb[3] : null;
  let w = svgLength(attr('width')); let h = svgLength(attr('height'));
  if (w && !h && vw && vh) h = (w * vh) / vw;
  if (h && !w && vw && vh) w = (h * vw) / vh;
  w ??= vw; h ??= vh;
  return w && h ? { width: Math.round(w), height: Math.round(h), format: 'svg' } : null;
}

/** The pixel size and format of a picture from its bytes: { width, height, format } or null. */
export function imageSize(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
  if (b.length < 10) return null;
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG' && b.length >= 24) return { width: u32be(b, 16), height: u32be(b, 20), format: 'png' };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const len = u16be(b, i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: u16be(b, i + 7), height: u16be(b, i + 5), format: 'jpeg' };
      i += 2 + len;
    }
    return null;
  }
  if (b[0] === 0x42 && b[1] === 0x4d && b.length >= 26) return { width: Math.abs(i32le(b, 18)), height: Math.abs(i32le(b, 22)), format: 'bmp' };
  if (ascii(b, 0, 3) === 'GIF') return { width: u16le(b, 6), height: u16le(b, 8), format: 'gif' };
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP' && b.length >= 30) {
    const kind = ascii(b, 12, 4);
    if (kind === 'VP8 ') return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff, format: 'webp' };
    if (kind === 'VP8L') { const v = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24); return { width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1, format: 'webp' }; }
    if (kind === 'VP8X') return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1, format: 'webp' };
    return null;
  }
  const head = new TextDecoder().decode(b.subarray(0, Math.min(b.length, 4096)));
  if (/<svg\b/i.test(head)) return svgSize(new TextDecoder().decode(b));
  return null;
}

/** Bytes → base64 (in chunks, so large pictures do not overflow the call stack). */
export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return globalThis.btoa ? globalThis.btoa(s) : Buffer.from(s, 'binary').toString('base64');
}
/** A data URL of picture bytes (kept inside the document, so files stay self-contained). */
export const dataUrlOf = (bytes, mime) => `data:${mime};base64,${toBase64(bytes)}`;
/** The bytes and MIME type of a data URL. */
export function bytesOfDataUrl(url) {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(String(url ?? ''));
  if (!m) return null;
  const mime = m[1] ?? 'application/octet-stream';
  if (!m[2]) return { mime, bytes: new TextEncoder().encode(decodeURIComponent(m[3])) };
  const bin = globalThis.atob ? globalThis.atob(m[3]) : Buffer.from(m[3], 'base64').toString('binary');
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return { mime, bytes: out };
}

/** The real size of a picture coming in: `width` mm wide (default: 96 pixels to the inch), height in proportion. */
export function initialSize(pixelWidth, pixelHeight, width = null) {
  const pw = Math.max(1, pixelWidth || 1); const ph = Math.max(1, pixelHeight || 1);
  const w = width > 0 ? width : pw * MM_PER_PIXEL;
  return { width: w, height: (w * ph) / pw };
}

/**
 * The size with the proportion kept: when only the height changed the width follows it, else the height follows
 * the width. aspect = pixel height / pixel width; last: the size that was shown before.
 */
export function lockedSize({ width, height, lock = true, aspect, lastWidth = null, lastHeight = null }) {
  if (!lock || !(aspect > 0)) return { width, height };
  const wChanged = lastWidth == null || Math.abs(width - lastWidth) > 1e-9;
  const hChanged = lastHeight == null || Math.abs(height - lastHeight) > 1e-9;
  if (hChanged && !wChanged) return { width: height / aspect, height };
  return { width, height: width * aspect };
}

/** The placement of a picture on a standard plane, `offset` mm along the plane's normal (front faces the viewer). */
export function planePlacement(plane = 'XY', offset = 0, centre = [0, 0]) {
  const frames = {
    XY: { xDir: [1, 0, 0], yDir: [0, 1, 0], normal: [0, 0, 1] },
    XZ: { xDir: [1, 0, 0], yDir: [0, 0, 1], normal: [0, -1, 0] },
    YZ: { xDir: [0, 1, 0], yDir: [0, 0, 1], normal: [1, 0, 0] },
  };
  const f = frames[plane] ?? frames.XY;
  const origin = [0, 1, 2].map((i) => f.normal[i] * offset + f.xDir[i] * centre[0] + f.yDir[i] * centre[1]);
  const p = placementFromFrame({ origin, xDir: f.xDir, normal: f.normal });
  const r = (v) => Math.round(v * 1e9) / 1e9;
  return { base: p.base.map(r), axis: p.axis.map(r), angle: r(p.angle) };
}

/** The world frame of a picture: its centre, the directions of its width and height and its normal. */
export const imageFrame = (placement) => frameOf(normalizePlacement(placement));

/** The four corners of a picture (bottom left, bottom right, top right, top left) in world coordinates. */
export function imageCorners(placement, width, height) {
  const f = imageFrame(placement);
  const at = (u, v) => [0, 1, 2].map((i) => f.origin[i] + f.xDir[i] * u + f.yDir[i] * v);
  return [at(-width / 2, -height / 2), at(width / 2, -height / 2), at(width / 2, height / 2), at(-width / 2, height / 2)];
}

/** A world point on the picture → its pixel (x right, y down from the top-left corner). */
export function pixelAt(point, { placement, width, height, pixelWidth, pixelHeight }) {
  const f = imageFrame(placement);
  const d = [0, 1, 2].map((i) => point[i] - f.origin[i]);
  const u = d[0] * f.xDir[0] + d[1] * f.xDir[1] + d[2] * f.xDir[2];
  const v = d[0] * f.yDir[0] + d[1] * f.yDir[1] + d[2] * f.yDir[2];
  return [(u / width + 0.5) * pixelWidth, (0.5 - v / height) * pixelHeight];
}

/**
 * Scales a picture so that the distance between two points on it becomes `distance` (the first point stays where
 * it is): → { factor, width, height, placement }.
 */
export function scaleByPoints(p1, p2, distance, { placement, width, height }) {
  const measured = Math.hypot(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]);
  if (!(measured > 1e-9)) throw new Error('the two points are the same');
  if (!(distance > 0)) throw new Error('the distance must be more than zero');
  const k = distance / measured;
  const p = normalizePlacement(placement);
  const base = p.base.map((b, i) => p1[i] + (b - p1[i]) * k);
  const r = (v) => Math.round(v * 1e9) / 1e9;
  return { factor: k, width: r(width * k), height: r(height * k), placement: { base: base.map(r), axis: p.axis, angle: p.angle } };
}
