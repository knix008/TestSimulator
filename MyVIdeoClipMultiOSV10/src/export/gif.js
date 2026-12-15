// Animated GIF89a encoder: one local color table per frame from a fast
// histogram median-cut quantizer (exact palette when a frame has few colors),
// optional Floyd-Steinberg dithering, and variable-width LZW compression.

import { ByteWriter, concat, write } from './bytes.js';

const HIST_SIZE = 1 << 16; // 5-6-5 bins
const key565 = (r, g, b) => ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);

/** Smallest bit count (1..8) whose table holds `count` colors. */
function paletteBits(count) {
  let bits = 1;
  while ((1 << bits) < count) bits++;
  return bits;
}

function padPalette(colors, count) {
  const palette = new Uint8Array(3 * (1 << paletteBits(count)));
  palette.set(colors.subarray(0, count * 3));
  return palette;
}

/** Exact palette when the image has at most `maxColors` distinct colors, else null. */
function exactPalette(rgba, maxColors) {
  const map = new Map();
  const pixels = rgba.length >> 2;
  const indices = new Uint8Array(pixels);
  const colors = new Uint8Array(maxColors * 3);
  for (let i = 0, p = 0; i < pixels; i++, p += 4) {
    const rgb = (rgba[p] << 16) | (rgba[p + 1] << 8) | rgba[p + 2];
    let index = map.get(rgb);
    if (index === undefined) {
      index = map.size;
      if (index >= maxColors) return null;
      map.set(rgb, index);
      colors[index * 3] = rgba[p];
      colors[index * 3 + 1] = rgba[p + 1];
      colors[index * 3 + 2] = rgba[p + 2];
    }
    indices[i] = index;
  }
  return { palette: padPalette(colors, Math.max(map.size, 2)), indices };
}

/** Median cut over the occupied 5-6-5 histogram bins, weighted by pixel count. */
function medianCut(rgba, maxColors) {
  const count = new Uint32Array(HIST_SIZE);
  const sums = new Float64Array(HIST_SIZE * 3);
  for (let p = 0; p < rgba.length; p += 4) {
    const k = key565(rgba[p], rgba[p + 1], rgba[p + 2]);
    count[k]++;
    sums[k * 3] += rgba[p];
    sums[k * 3 + 1] += rgba[p + 1];
    sums[k * 3 + 2] += rgba[p + 2];
  }
  const bins = [];
  for (let k = 0; k < HIST_SIZE; k++) if (count[k]) bins.push(k);
  const channel = [(k) => (k >> 11) << 3, (k) => ((k >> 5) & 63) << 2, (k) => (k & 31) << 3];

  const describe = (list) => {
    let total = 0;
    const lo = [255, 255, 255];
    const hi = [0, 0, 0];
    for (const k of list) {
      total += count[k];
      for (let c = 0; c < 3; c++) {
        const v = channel[c](k);
        if (v < lo[c]) lo[c] = v;
        if (v > hi[c]) hi[c] = v;
      }
    }
    const ranges = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    const axis = ranges.indexOf(Math.max(...ranges));
    return { list, total, axis, range: ranges[axis] };
  };

  const boxes = [describe(bins)];
  while (boxes.length < maxColors) {
    let best = -1;
    let bestScore = 0;
    boxes.forEach((b, i) => {
      const score = b.list.length > 1 ? b.total * (b.range + 1) : 0;
      if (score > bestScore) { bestScore = score; best = i; }
    });
    if (best < 0) break;
    const { list, total, axis } = boxes[best];
    const value = channel[axis];
    list.sort((a, b) => value(a) - value(b));
    let acc = 0;
    let cut = 1;
    for (; cut < list.length - 1; cut++) {
      acc += count[list[cut - 1]];
      if (acc * 2 >= total) break;
    }
    boxes.splice(best, 1, describe(list.slice(0, cut)), describe(list.slice(cut)));
  }

  const colors = new Uint8Array(Math.max(boxes.length, 2) * 3);
  boxes.forEach((b, i) => {
    let r = 0; let g = 0; let bl = 0;
    for (const k of b.list) { r += sums[k * 3]; g += sums[k * 3 + 1]; bl += sums[k * 3 + 2]; }
    colors[i * 3] = Math.round(r / b.total);
    colors[i * 3 + 1] = Math.round(g / b.total);
    colors[i * 3 + 2] = Math.round(bl / b.total);
  });
  return { colors, size: Math.max(boxes.length, 2) };
}

function nearest(colors, size, r, g, b) {
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < size; i++) {
    const dr = colors[i * 3] - r;
    const dg = colors[i * 3 + 1] - g;
    const db = colors[i * 3 + 2] - b;
    const distance = dr * dr * 2 + dg * dg * 4 + db * db * 3;
    if (distance < bestDistance) { bestDistance = distance; best = i; }
  }
  return best;
}

/**
 * Reduces an RGBA image (alpha ignored) to at most `maxColors` colors.
 * Options: `dither` (Floyd-Steinberg; needs `width`).
 */
export function quantize(rgba, maxColors = 256, { dither = false, width = 0 } = {}) {
  const limit = Math.max(2, Math.min(256, maxColors | 0));
  const exact = exactPalette(rgba, limit);
  if (exact) return exact;

  const { colors, size } = medianCut(rgba, limit);
  const cache = new Int16Array(HIST_SIZE).fill(-1);
  const lookup = (r, g, b) => {
    const k = key565(r, g, b);
    let index = cache[k];
    if (index < 0) {
      index = nearest(colors, size, ((k >> 11) << 3) | 4, (((k >> 5) & 63) << 2) | 2, ((k & 31) << 3) | 4);
      cache[k] = index;
    }
    return index;
  };

  const pixels = rgba.length >> 2;
  const indices = new Uint8Array(pixels);
  if (!dither || !width) {
    for (let i = 0, p = 0; i < pixels; i++, p += 4) indices[i] = lookup(rgba[p], rgba[p + 1], rgba[p + 2]);
  } else {
    const height = Math.floor(pixels / width);
    let current = new Float32Array((width + 2) * 3);
    let next = new Float32Array((width + 2) * 3);
    const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
    for (let y = 0; y < height; y++) {
      next.fill(0);
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const p = i * 4;
        const e = (x + 1) * 3;
        const r = clamp(rgba[p] + current[e]);
        const g = clamp(rgba[p + 1] + current[e + 1]);
        const b = clamp(rgba[p + 2] + current[e + 2]);
        const index = lookup(r, g, b);
        indices[i] = index;
        for (let c = 0; c < 3; c++) {
          const err = (c === 0 ? r : c === 1 ? g : b) - colors[index * 3 + c];
          current[e + 3 + c] += (err * 7) / 16;
          next[e - 3 + c] += (err * 3) / 16;
          next[e + c] += (err * 5) / 16;
          next[e + 3 + c] += err / 16;
        }
      }
      [current, next] = [next, current];
    }
  }
  return { palette: padPalette(colors, size), indices };
}

// LZW dictionary: (prefix code << 8 | next index) → code, stamped with a
// generation number so a table reset is a counter increment, not a clear.
let lzwTable = null;
let lzwGeneration = 0;

/** GIF LZW code stream (before splitting into sub-blocks). */
export function lzwEncode(indices, minCodeSize) {
  if (!lzwTable) lzwTable = new Int32Array(4096 * 256);
  const out = new ByteWriter(Math.max(256, indices.length >> 1));
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = endCode + 1;
  let bitBuffer = 0;
  let bitCount = 0;
  const emit = (code) => {
    bitBuffer |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      out.u8(bitBuffer & 0xff);
      bitBuffer >>>= 8;
      bitCount -= 8;
    }
  };
  const reset = () => {
    lzwGeneration++;
    if (lzwGeneration >= 1 << 19) { lzwTable.fill(0); lzwGeneration = 1; }
  };

  reset();
  emit(clearCode);
  if (indices.length) {
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      const entry = lzwTable[key];
      if (entry >>> 12 === lzwGeneration) {
        prefix = entry & 0xfff;
        continue;
      }
      emit(prefix);
      if (nextCode === 4096) {
        emit(clearCode);
        reset();
        codeSize = minCodeSize + 1;
        nextCode = endCode + 1;
      } else {
        if (nextCode >= 1 << codeSize) codeSize++;
        lzwTable[key] = (lzwGeneration << 12) | nextCode++;
      }
      prefix = k;
    }
    emit(prefix);
  }
  emit(endCode);
  if (bitCount > 0) out.u8(bitBuffer & 0xff);
  return out.toBytes();
}

export class GifEncoder {
  constructor({ width, height, loop = 0, colors = 256, dither = false }) {
    Object.assign(this, { width, height, loop, colors, dither });
    this.parts = [write((w) => {
      w.ascii('GIF89a').u16le(width).u16le(height).u8(0x70).u8(0).u8(0);
      if (loop >= 0) w.u8(0x21).u8(0xff).u8(11).ascii('NETSCAPE2.0').u8(3).u8(1).u16le(loop).u8(0);
    })];
  }

  addFrame(rgba, delayMs) {
    const { palette, indices } = quantize(rgba, this.colors, { dither: this.dither, width: this.width });
    const bits = paletteBits(palette.length / 3);
    const minCodeSize = Math.max(2, bits);
    const data = lzwEncode(indices, minCodeSize);
    const delay = Math.max(2, Math.round((delayMs ?? 100) / 10));
    const head = write((w) => {
      w.u8(0x21).u8(0xf9).u8(4).u8(1 << 2).u16le(delay).u8(0).u8(0);
      w.u8(0x2c).u16le(0).u16le(0).u16le(this.width).u16le(this.height).u8(0x80 | (bits - 1));
      w.bytes(palette).u8(minCodeSize);
    });
    const blocks = new Uint8Array(data.length + Math.ceil(data.length / 255) + 1);
    let at = 0;
    for (let i = 0; i < data.length; i += 255) {
      const n = Math.min(255, data.length - i);
      blocks[at++] = n;
      blocks.set(data.subarray(i, i + n), at);
      at += n;
    }
    blocks[at] = 0;
    this.parts.push(head, blocks);
  }

  finish() {
    return concat([this.parts, new Uint8Array([0x3b])]);
  }
}
