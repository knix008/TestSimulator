// Picture formats an export can write. The web view's canvas writes PNG, JPEG and WebP (and AVIF in
// Chrome); BMP, GIF, TIFF and ICO are written here from the pixels; AVIF falls back to the desktop
// program's encoder (ravif in src-tauri/src/lib.rs) where the web view cannot write it.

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

function concat(chunks) {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

const u16 = (out, at, v) => { out[at] = v & 255; out[at + 1] = (v >> 8) & 255; };
const u32 = (out, at, v) => { out[at] = v & 255; out[at + 1] = (v >> 8) & 255; out[at + 2] = (v >> 16) & 255; out[at + 3] = (v >>> 24) & 255; };

// ───────────────────────── BMP

/** 24-bit BMP: bottom row first, rows padded to four bytes. */
export function encodeBmp({ width, height, data }) {
  const row = Math.ceil((width * 3) / 4) * 4;
  const size = 54 + row * height;
  const file = new Uint8Array(size);
  file[0] = 0x42; file[1] = 0x4d;
  u32(file, 2, size); u32(file, 10, 54); u32(file, 14, 40); u32(file, 18, width); u32(file, 22, height);
  u16(file, 26, 1); u16(file, 28, 24); u32(file, 34, row * height); u32(file, 38, 3780); u32(file, 42, 3780);
  for (let y = 0; y < height; y += 1) {
    const src = (height - 1 - y) * width * 4;
    const dst = 54 + y * row;
    for (let x = 0; x < width; x += 1) {
      file[dst + x * 3] = data[src + x * 4 + 2];
      file[dst + x * 3 + 1] = data[src + x * 4 + 1];
      file[dst + x * 3 + 2] = data[src + x * 4];
    }
  }
  return file;
}

// ───────────────────────── GIF (median-cut palette, LZW)

function span(box) {
  const lo = [255, 255, 255];
  const hi = [0, 0, 0];
  for (const p of box) for (let c = 0; c < 3; c += 1) { if (p[c] < lo[c]) lo[c] = p[c]; if (p[c] > hi[c]) hi[c] = p[c]; }
  const r = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  const channel = r[1] > r[0] ? (r[2] > r[1] ? 2 : 1) : (r[2] > r[0] ? 2 : 0);
  return { range: r[channel], channel };
}

function average(box) {
  let r = 0; let g = 0; let b = 0;
  for (const p of box) { r += p[0]; g += p[1]; b += p[2]; }
  const n = box.length || 1;
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
}

function quantize(data, count, skipClear) {
  // At most ~250 000 sample pixels: big exports stay quick, the palette barely changes.
  const total = data.length / 4;
  const stride = Math.max(1, Math.floor(total / 250000));
  const points = [];
  for (let i = 0; i < total; i += stride) {
    const o = i * 4;
    if (skipClear && data[o + 3] < 128) continue;
    points.push([data[o], data[o + 1], data[o + 2]]);
  }
  if (!points.length) return [[0, 0, 0]];
  const boxes = [points];
  while (boxes.length < count) {
    let index = -1;
    let best = 0;
    for (let i = 0; i < boxes.length; i += 1) {
      if (boxes[i].length < 2) continue;
      const s = span(boxes[i]);
      if (s.range > best) { best = s.range; index = i; }
    }
    if (index < 0) break;
    const box = boxes[index];
    const { channel } = span(box);
    box.sort((a, b) => a[channel] - b[channel]);
    const mid = box.length >> 1;
    boxes.splice(index, 1, box.slice(0, mid), box.slice(mid));
  }
  return boxes.map(average);
}

function nearest(palette, start, r, g, b, cache) {
  const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
  if (cache[key] !== undefined) return cache[key];
  let best = start;
  let score = Infinity;
  for (let i = start; i < palette.length; i += 1) {
    const c = palette[i];
    const d = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
    if (d < score) { score = d; best = i; if (!d) break; }
  }
  cache[key] = best;
  return best;
}

function lzw(indexes, minCodeSize) {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let codeSize = minCodeSize + 1;
  let next = eoi + 1;
  const dict = new Map();
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  const write = (code) => {
    buffer |= code << bits;
    bits += codeSize;
    while (bits >= 8) { bytes.push(buffer & 255); buffer >>= 8; bits -= 8; }
  };
  write(clear);
  let prefix = indexes[0];
  for (let i = 1; i < indexes.length; i += 1) {
    const key = prefix * 256 + indexes[i];
    const known = dict.get(key);
    if (known !== undefined) { prefix = known; continue; }
    write(prefix);
    if (next < 4096) {
      dict.set(key, next);
      next += 1;
      // The reader adds each entry one code later than the writer, so the width grows one code later too.
      if (codeSize < 12 && next === (1 << codeSize) + 1) codeSize += 1;
    } else {
      write(clear);
      dict.clear();
      codeSize = minCodeSize + 1;
      next = eoi + 1;
    }
    prefix = indexes[i];
  }
  write(prefix);
  write(eoi);
  if (bits) bytes.push(buffer & 255);
  return new Uint8Array(bytes);
}

/** GIF89a, 256 colours; with `transparent`, index 0 is see-through (pixels under half alpha). */
export function encodeGif({ width, height, data }, transparent = true) {
  const clear = transparent && data.some((_, i) => i % 4 === 3 && data[i] < 128);
  const colors = quantize(data, clear ? 255 : 256, clear);
  const palette = clear ? [[0, 0, 0], ...colors] : colors.slice();
  while (palette.length < 256) palette.push([0, 0, 0]);
  const cache = [];
  const indexes = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    indexes[p] = clear && data[i + 3] < 128 ? 0 : nearest(palette, clear ? 1 : 0, data[i], data[i + 1], data[i + 2], cache);
  }
  const packed = lzw(indexes, 8);
  const blocks = [];
  for (let i = 0; i < packed.length; i += 255) {
    const chunk = packed.subarray(i, Math.min(packed.length, i + 255));
    blocks.push(new Uint8Array([chunk.length]), chunk);
  }
  blocks.push(new Uint8Array([0]));
  const header = new Uint8Array(13 + 256 * 3);
  header.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, width & 255, width >> 8, height & 255, height >> 8, 0xf7, 0, 0]);
  for (let i = 0; i < 256; i += 1) header.set(palette[i], 13 + i * 3);
  const control = clear ? new Uint8Array([0x21, 0xf9, 0x04, 0x01, 0, 0, 0, 0]) : new Uint8Array(0);
  const descriptor = new Uint8Array([0x2c, 0, 0, 0, 0, width & 255, width >> 8, height & 255, height >> 8, 0, 8]);
  return concat([header, control, descriptor, ...blocks, new Uint8Array([0x3b])]);
}

// ───────────────────────── TIFF

/** Uncompressed baseline TIFF, RGB or RGBA (unassociated alpha), one strip. */
export function encodeTiff({ width, height, data }, alpha = true) {
  const samples = alpha ? 4 : 3;
  const strip = new Uint8Array(width * height * samples);
  for (let i = 0, p = 0; i < data.length; i += 4) {
    strip[p++] = data[i]; strip[p++] = data[i + 1]; strip[p++] = data[i + 2];
    if (alpha) strip[p++] = data[i + 3];
  }
  const dataAt = 8;
  const bitsAt = dataAt + strip.length + (strip.length % 2);
  const ratAt = bitsAt + samples * 2;
  const ifdAt = ratAt + 16;
  const tags = [[256, 4, 1, width], [257, 4, 1, height], [258, 3, samples, bitsAt], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, 1, dataAt], [277, 3, 1, samples], [278, 4, 1, height], [279, 4, 1, strip.length], [282, 5, 1, ratAt], [283, 5, 1, ratAt + 8], [296, 3, 1, 2]];
  if (alpha) tags.push([338, 3, 1, 2]);
  tags.sort((a, b) => a[0] - b[0]);
  const file = new Uint8Array(ifdAt + 2 + tags.length * 12 + 4);
  file[0] = 0x49; file[1] = 0x49; u16(file, 2, 42); u32(file, 4, ifdAt);
  file.set(strip, dataAt);
  for (let i = 0; i < samples; i += 1) u16(file, bitsAt + i * 2, 8);
  u32(file, ratAt, 96); u32(file, ratAt + 4, 1); u32(file, ratAt + 8, 96); u32(file, ratAt + 12, 1);
  u16(file, ifdAt, tags.length);
  let at = ifdAt + 2;
  for (const [tag, type, count, value] of tags) {
    u16(file, at, tag); u16(file, at + 2, type); u32(file, at + 4, count);
    if (type === 3 && count === 1) u16(file, at + 8, value); else u32(file, at + 8, value);
    at += 12;
  }
  return file;
}

// ───────────────────────── ICO

/** A Windows icon holding the picture (fitted into at most 256 × 256) as PNG. */
async function encodeIco(canvas) {
  let source = canvas;
  if (canvas.width > 256 || canvas.height > 256) {
    const k = 256 / Math.max(canvas.width, canvas.height);
    source = document.createElement('canvas');
    source.width = Math.max(1, Math.round(canvas.width * k));
    source.height = Math.max(1, Math.round(canvas.height * k));
    const ctx = source.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, source.width, source.height);
  }
  const png = new Uint8Array(await (await blobOf(source, 'image/png')).arrayBuffer());
  const head = new Uint8Array(22);
  u16(head, 2, 1); u16(head, 4, 1);
  head[6] = source.width >= 256 ? 0 : source.width;
  head[7] = source.height >= 256 ? 0 : source.height;
  u16(head, 10, 1); u16(head, 12, 32); u32(head, 14, png.length); u32(head, 18, 22);
  return concat([head, png]);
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
  if (format === 'ico') return new Blob([await encodeIco(source)], { type: f.mime });
  const image = pixels(source);
  const bytes = format === 'bmp' ? encodeBmp(image) : format === 'gif' ? encodeGif(image) : encodeTiff(image);
  return new Blob([bytes], { type: f.mime });
}
