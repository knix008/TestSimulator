// Picture jobs that need a canvas (decode / encode) around the pure pipeline of picfx.js.
// Run inside picWorker.js (OffscreenCanvas) or, without workers, in the page itself.
import { processImage, needsAlpha, workSide, makeImage } from './picfx.js';
import { grabCut } from './segment.js';

function canvasOf(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
async function toBlob(cv, type, quality) {
  if (cv.convertToBlob) return cv.convertToBlob({ type, quality });
  return new Promise((res) => cv.toBlob(res, type, quality));
}
/** Pixels of a bitmap scaled so its longest side is ≤ maxSide. */
export function pixelsOf(bitmap, maxSide = 0, exact = null) {
  let w = bitmap.width, h = bitmap.height;
  if (exact) { w = exact.w; h = exact.h; }
  else if (maxSide && Math.max(w, h) > maxSide) { const k = maxSide / Math.max(w, h); w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k)); }
  const cv = canvasOf(w, h);
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, 0, 0, w, h);
  const id = g.getImageData(0, 0, w, h);
  return makeImage(w, h, id.data);
}
function hasAlpha(img) { const d = img.data; for (let j = 3; j < d.length; j += 4 * 7) if (d[j] < 250) return true; return false; }
async function encode(img, alpha, quality = 0.92) {
  const cv = canvasOf(img.width, img.height);
  const g = cv.getContext('2d');
  g.putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  return toBlob(cv, alpha ? 'image/png' : 'image/jpeg', quality);
}
function maskPixels(bitmap) {
  const img = pixelsOf(bitmap);
  const m = new Uint8Array(img.width * img.height);
  for (let i = 0; i < m.length; i++) m[i] = img.data[i * 4];
  return { data: m, width: img.width, height: img.height };
}

export const OPS = {
  /** The derived bitmap of a picture. → { blob, width, height } */
  async process({ bitmap, pic, colors, mask, maxSide }) {
    const img = pixelsOf(bitmap, maxSide || workSide(pic));
    const srcAlpha = hasAlpha(img);
    const out = processImage(img, pic, { colors, bgMask: mask ? maskPixels(mask) : null });
    const blob = await encode(out, needsAlpha(pic, srcAlpha));
    return { blob, width: out.width, height: out.height };
  },
  /** Gallery thumbnails: one small picture per variant. → [Blob] */
  async variants({ bitmap, size, variants, colors, mask }) {
    const base = pixelsOf(bitmap, size || 120);
    const bg = mask ? maskPixels(mask) : null;
    const out = [];
    for (const v of variants) {
      const img = makeImage(base.width, base.height, new Uint8ClampedArray(base.data));
      out.push(await encode(processImage(img, v, { colors, bgMask: v.bg?.mask ? bg : null }), true));
    }
    return out;
  },
  /** Remove Background: GrabCut mask. → { blob (grey PNG), mask, width, height } */
  async segment({ bitmap, rect, keep, remove, maxSide }) {
    const img = pixelsOf(bitmap, maxSide || 320);
    const m = grabCut(img, { rect, keep, remove });
    const rgba = makeImage(img.width, img.height);
    for (let i = 0; i < m.length; i++) { rgba.data[i * 4] = rgba.data[i * 4 + 1] = rgba.data[i * 4 + 2] = m[i]; rgba.data[i * 4 + 3] = 255; }
    const blob = await encode(rgba, true);
    return { blob, mask: m, width: img.width, height: img.height };
  },
  /** Re-encode (Compress Pictures / Change Picture): crop (fractions) and scale. → { blob, width, height } */
  async reencode({ bitmap, crop, width, height, type, quality }) {
    const c = crop || { l: 0, t: 0, r: 0, b: 0 };
    const sx = Math.max(0, c.l) * bitmap.width, sy = Math.max(0, c.t) * bitmap.height;
    const sw = Math.max(1, bitmap.width * (1 - Math.max(0, c.l) - Math.max(0, c.r))), sh = Math.max(1, bitmap.height * (1 - Math.max(0, c.t) - Math.max(0, c.b)));
    const cv = canvasOf(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
    const g = cv.getContext('2d');
    g.imageSmoothingQuality = 'high';
    if (type === 'image/jpeg') { g.fillStyle = '#ffffff'; g.fillRect(0, 0, cv.width, cv.height); }
    g.drawImage(bitmap, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
    return { blob: await toBlob(cv, type, quality), width: cv.width, height: cv.height };
  },
};

export async function runOp(op, args) {
  const fn = OPS[op];
  if (!fn) throw new Error(`unknown picture op ${op}`);
  return fn(args);
}
