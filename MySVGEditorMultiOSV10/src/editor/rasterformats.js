// Picture formats an export can write. The web view's canvas writes PNG, JPEG and WebP (and AVIF in
// Chrome); BMP, GIF, TIFF and ICO are written by the Rust core from the pixels; AVIF falls back to the desktop
// program's encoder (ravif in src-tauri/src/lib.rs) where the web view cannot write it.
import { encodePixels } from './rustcore.js';

/** id → { label, ext, mime, alpha (keeps transparency), quality (lossy setting applies) } in menu order. */
export const RASTER_FORMATS = {
  png: { label: 'PNG', ext: 'png', mime: 'image/png', alpha: true },
  jpeg: { label: 'JPEG', ext: 'jpg', mime: 'image/jpeg', alpha: false, quality: true },
  webp: { label: 'WebP', ext: 'webp', mime: 'image/webp', alpha: true, quality: true },
  avif: { label: 'AVIF', ext: 'avif', mime: 'image/avif', alpha: true, quality: true },
  gif: { label: 'GIF', ext: 'gif', mime: 'image/gif', alpha: true },
  bmp: { label: 'BMP', ext: 'bmp', mime: 'image/bmp', alpha: false },
  tiff: { label: 'TIFF', ext: 'tif', mime: 'image/tiff', alpha: true },
  ico: { label: 'ICO', ext: 'ico', mime: 'image/x-icon', alpha: true },
};

export const AVIF_UNAVAILABLE = 'AVIF_UNAVAILABLE';

const blobOf = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));

/** A copy of the canvas laid on a colour (formats without transparency). */
function flatten(canvas, background = '#ffffff') {
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d');
  ctx.fillStyle = background || '#ffffff';
  ctx.fillRect(0, 0, copy.width, copy.height);
  ctx.drawImage(canvas, 0, 0);
  return copy;
}

const pixels = (canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);

/** A copy of the canvas fitted into at most 256 × 256 (an icon). */
function iconSized(canvas) {
  if (canvas.width <= 256 && canvas.height <= 256) return canvas;
  const k = 256 / Math.max(canvas.width, canvas.height);
  const small = document.createElement('canvas');
  small.width = Math.max(1, Math.round(canvas.width * k));
  small.height = Math.max(1, Math.round(canvas.height * k));
  const ctx = small.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, small.width, small.height);
  return small;
}

/** BMP, GIF, TIFF and ICO: the canvas's pixels written by the Rust core (crates/svgcore/src/raster.rs). */
function encodeWithCore(canvas, format) {
  const image = pixels(format === 'ico' ? iconSized(canvas) : canvas);
  const rgba = new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  const kind = format === 'tiff' ? 'tiff' : format;
  return encodePixels(kind, image.width, image.height, rgba, { transparent: true, alpha: true });
}

// ───────────────────────── AVIF

let canvasAvif = null;
/** Does this web view's canvas write AVIF itself? (Chrome yes; Edge / WebView2 no.) */
export function canvasWritesAvif() {
  if (canvasAvif === null) {
    try {
      const c = document.createElement('canvas');
      c.width = 2; c.height = 2;
      canvasAvif = c.toDataURL('image/avif').startsWith('data:image/avif');
    } catch { canvasAvif = false; }
  }
  return canvasAvif;
}

// ───────────────────────── all formats

/**
 * Encodes a rendered canvas as a picture file: a Blob of the format's type.
 * `background` lays transparent pixels on a colour for formats without transparency (JPEG, BMP).
 * `avifEncoder(width, height, rgba, quality 1..100)` → bytes, for when the canvas cannot write AVIF.
 */
export async function encodeRaster(canvas, format, { quality = 0.92, background = '#ffffff', avifEncoder = null } = {}) {
  const f = RASTER_FORMATS[format] ?? RASTER_FORMATS.png;
  const source = f.alpha ? canvas : flatten(canvas, background);
  if (format === 'png' || format === 'jpeg' || format === 'webp') {
    const blob = await blobOf(source, f.mime, f.quality ? quality : undefined);
    if (!blob || blob.type !== f.mime) throw new Error(`This browser cannot write ${f.label}.`);
    return blob;
  }
  if (format === 'avif') {
    if (canvasWritesAvif()) {
      const blob = await blobOf(source, f.mime, quality);
      if (blob?.type === f.mime) return blob;
    }
    if (!avifEncoder) throw new Error(AVIF_UNAVAILABLE);
    const image = pixels(source);
    const bytes = await avifEncoder(image.width, image.height, new Uint8Array(image.data.buffer), Math.round(quality * 100));
    return new Blob([bytes], { type: f.mime });
  }
  return new Blob([encodeWithCore(source, format)], { type: f.mime });
}
