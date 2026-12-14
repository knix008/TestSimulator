// Animated GIF encoder (GIF89a): median-cut colour quantisation over a 15-bit histogram
// (optional Floyd–Steinberg dithering), variable-length LZW, local colour table per frame,
// NETSCAPE2.0 looping. DOM-free (runs in a worker and in Node tests).

/** RGBA pixels → { palette (Uint8Array, n × 3), indices (Uint8Array, one per pixel), size }. */
export function quantize(rgba, maxColors = 256, { dither = false, width = 0 } = {}) {
  const n = rgba.length >> 2;
  const hist = new Uint32Array(32768);
  for (let i = 0; i < n; i++) {
    const p = i << 2;
    hist[((rgba[p] >> 3) << 10) | ((rgba[p + 1] >> 3) << 5) | (rgba[p + 2] >> 3)]++;
  }
  const colors = [];
  for (let c = 0; c < 32768; c++) if (hist[c]) colors.push(c);
  const boxes = [makeBox(colors, hist)];
  // split the box with the widest range (weighted by population) until we have enough
  while (boxes.length < maxColors) {
    let best = -1, score = 0;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (b.colors.length < 2) continue;
      const s = b.range * Math.log2(1 + b.count);
      if (s > score) { score = s; best = i; }
    }
    if (best < 0) break;
    const b = boxes[best];
    const ch = b.channel;
    const shift = ch === 0 ? 10 : ch === 1 ? 5 : 0;
    b.colors.sort((x, y) => ((x >> shift) & 31) - ((y >> shift) & 31));
    // median by population
    let acc = 0, cut = 0;
    const half = b.count / 2;
    for (; cut < b.colors.length - 1; cut++) { acc += hist[b.colors[cut]]; if (acc >= half) break; }
    const left = b.colors.slice(0, cut + 1), right = b.colors.slice(cut + 1);
    if (!right.length) break;
    boxes.splice(best, 1, makeBox(left, hist), makeBox(right, hist));
  }
  const size = boxes.length;
  const palette = new Uint8Array(Math.max(2, size) * 3);
  const map = new Int16Array(32768).fill(-1);
  boxes.forEach((b, i) => {
    let r = 0, g = 0, bl = 0, w = 0;
    for (const c of b.colors) { const k = hist[c]; r += ((c >> 10) & 31) * k; g += ((c >> 5) & 31) * k; bl += (c & 31) * k; w += k; map[c] = i; }
    palette[i * 3] = Math.round((r / w) * 255 / 31);
    palette[i * 3 + 1] = Math.round((g / w) * 255 / 31);
    palette[i * 3 + 2] = Math.round((bl / w) * 255 / 31);
  });
  const indices = new Uint8Array(n);
  if (!dither || !width) {
    for (let i = 0; i < n; i++) { const p = i << 2; indices[i] = map[((rgba[p] >> 3) << 10) | ((rgba[p + 1] >> 3) << 5) | (rgba[p + 2] >> 3)]; }
    return { palette, indices, size: Math.max(2, size) };
  }
  // Floyd–Steinberg: errors make colours the histogram never saw → nearest lookup (cached)
  const near = new Int16Array(32768).fill(-1);
  const nearest = (r, g, b) => {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let v = near[key];
    if (v >= 0) return v;
    let bd = Infinity;
    for (let i = 0; i < size; i++) {
      const dr = palette[i * 3] - r, dg = palette[i * 3 + 1] - g, db = palette[i * 3 + 2] - b;
      const d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
      if (d < bd) { bd = d; v = i; }
    }
    near[key] = v;
    return v;
  };
  const height = Math.ceil(n / width);
  const err = new Float32Array((width + 2) * 3 * 2);
  for (let y = 0; y < height; y++) {
    const cur = (y & 1) * (width + 2) * 3, nxt = ((y + 1) & 1) * (width + 2) * 3;
    err.fill(0, nxt, nxt + (width + 2) * 3);
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (i >= n) break;
      const p = i << 2, e = cur + (x + 1) * 3;
      const r = clamp(rgba[p] + err[e]), g = clamp(rgba[p + 1] + err[e + 1]), b = clamp(rgba[p + 2] + err[e + 2]);
      const idx = nearest(r, g, b);
      indices[i] = idx;
      const er = r - palette[idx * 3], eg = g - palette[idx * 3 + 1], eb = b - palette[idx * 3 + 2];
      const spread = (o, k) => { err[o] += er * k; err[o + 1] += eg * k; err[o + 2] += eb * k; };
      spread(e + 3, 7 / 16);
      spread(nxt + x * 3, 3 / 16); spread(nxt + (x + 1) * 3, 5 / 16); spread(nxt + (x + 2) * 3, 1 / 16);
    }
  }
  return { palette, indices, size: Math.max(2, size) };
}
const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

function makeBox(colors, hist) {
  let rmin = 31, rmax = 0, gmin = 31, gmax = 0, bmin = 31, bmax = 0, count = 0;
  for (const c of colors) {
    const r = (c >> 10) & 31, g = (c >> 5) & 31, b = c & 31;
    if (r < rmin) rmin = r; if (r > rmax) rmax = r;
    if (g < gmin) gmin = g; if (g > gmax) gmax = g;
    if (b < bmin) bmin = b; if (b > bmax) bmax = b;
    count += hist[c];
  }
  const rr = (rmax - rmin) * 1.0, gr = (gmax - gmin) * 1.2, br = (bmax - bmin) * 0.9;
  const range = Math.max(rr, gr, br);
  return { colors, count, range, channel: range === gr ? 1 : range === rr ? 0 : 2 };
}

/** GIF LZW: indices → data sub-blocks (each ≤ 255 bytes) followed by the terminator. */
export function lzwEncode(indices, minCodeSize = 8) {
  const clear = 1 << minCodeSize, eoi = clear + 1;
  const out = [];
  let block = [];
  let cur = 0, bits = 0;
  let codeSize = minCodeSize + 1;
  const emit = (code) => {
    cur |= code << bits; bits += codeSize;
    while (bits >= 8) { block.push(cur & 255); cur >>>= 8; bits -= 8; if (block.length === 255) { out.push(255, ...block); block = []; } }
  };
  let dict = new Map();
  let next = eoi + 1;
  emit(clear);
  let prefix = indices.length ? indices[0] : 0;
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = prefix * 4096 + k;
    const hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > (1 << codeSize) && codeSize < 12) codeSize++;
    } else {
      emit(clear);
      dict = new Map(); next = eoi + 1; codeSize = minCodeSize + 1;
    }
    prefix = k;
  }
  if (indices.length) emit(prefix);
  emit(eoi);
  if (bits > 0) { block.push(cur & 255); if (block.length === 255) { out.push(255, ...block); block = []; } }
  if (block.length) out.push(block.length, ...block);
  out.push(0);
  return Uint8Array.from(out);
}

/** Decode helper for tests: GIF LZW sub-blocks → indices. */
export function lzwDecode(data, minCodeSize, count) {
  const bytes = [];
  for (let p = 0; p < data.length && data[p];) { const n = data[p]; for (let i = 1; i <= n; i++) bytes.push(data[p + i]); p += n + 1; }
  const clear = 1 << minCodeSize, eoi = clear + 1;
  let codeSize = minCodeSize + 1, dict = [], prev = null, bitPos = 0;
  const reset = () => { dict = []; for (let i = 0; i < clear; i++) dict[i] = [i]; dict[clear] = []; dict[eoi] = []; codeSize = minCodeSize + 1; prev = null; };
  reset();
  const out = [];
  for (;;) {
    let code = 0;
    for (let i = 0; i < codeSize; i++) { const b = bytes[(bitPos >> 3)]; if (b === undefined) return Uint8Array.from(out.slice(0, count)); code |= ((b >> (bitPos & 7)) & 1) << i; bitPos++; }
    if (code === clear) { reset(); continue; }
    if (code === eoi) break;
    let entry;
    if (code < dict.length) entry = dict[code];
    else if (prev) entry = [...prev, prev[0]];
    else break;
    out.push(...entry);
    if (prev) { dict.push([...prev, entry[0]]); if (dict.length === (1 << codeSize) && codeSize < 12) codeSize++; }
    prev = entry;
  }
  return Uint8Array.from(out.slice(0, count));
}

export class GifWriter {
  /** loop: 0 = forever, n = play n + 1 times, null = once (no loop block). */
  constructor(width, height, { loop = 0 } = {}) {
    this.w = width; this.h = height;
    this.parts = [];
    const head = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, width & 255, width >> 8, height & 255, height >> 8, 0x70, 0, 0];
    this.parts.push(Uint8Array.from(head));
    if (loop != null) this.parts.push(Uint8Array.from([0x21, 0xff, 0x0b, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 0x03, 0x01, loop & 255, (loop >> 8) & 255, 0x00]));
    this.frames = 0;
  }
  /** rgba: Uint8ClampedArray / Uint8Array (w × h × 4); delay in 1/100 s. */
  addFrame(rgba, delay = 10, { dither = false } = {}) {
    const q = quantize(rgba, 256, { dither, width: this.w });
    let bitsPer = 1;
    while ((1 << bitsPer) < q.size) bitsPer++;
    const tableSize = 1 << bitsPer;
    const table = new Uint8Array(tableSize * 3);
    table.set(q.palette.subarray(0, Math.min(q.palette.length, tableSize * 3)));
    const d = Math.max(2, Math.round(delay));
    this.parts.push(Uint8Array.from([0x21, 0xf9, 0x04, 0x04, d & 255, d >> 8, 0x00, 0x00]));
    this.parts.push(Uint8Array.from([0x2c, 0, 0, 0, 0, this.w & 255, this.w >> 8, this.h & 255, this.h >> 8, 0x80 | (bitsPer - 1)]));
    this.parts.push(table);
    const minCode = Math.max(2, bitsPer);
    this.parts.push(Uint8Array.from([minCode]));
    this.parts.push(lzwEncode(q.indices, minCode));
    this.frames++;
  }
  finish() {
    this.parts.push(Uint8Array.from([0x3b]));
    const n = this.parts.reduce((a, p) => a + p.length, 0);
    const out = new Uint8Array(n);
    let o = 0;
    for (const p of this.parts) { out.set(p, o); o += p.length; }
    return out;
  }
}
