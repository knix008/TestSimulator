// PNG pictures of up to eight bits a channel as bytes, where no window is there to open them.
import { inflateZlib } from './inflate.js';

const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]; // of an interlaced picture: x, y, step x, step y
const nearest = (a, b, c) => { const p = a + b - c; const [x, y, z] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)]; return x <= y && x <= z ? a : y <= z ? b : c; };

/** { width, height, rgba }, the top line first; null for a file that is no such picture. */
export function readPng8(bytes) {
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[24] > 8) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const [width, height, bits, colour, laced] = [v.getUint32(16), v.getUint32(20), bytes[24], bytes[25], bytes[28]];
  const per = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colour];
  if (!per || !width || !height || width * height > 2 ** 28) return null;
  const parts = [];
  let [palette, clear] = [null, null];
  for (let at = 8; at + 12 <= bytes.length;) {
    const size = v.getUint32(at);
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + size);
    if (name === 'IDAT') parts.push(body); else if (name === 'PLTE') palette = body; else if (name === 'tRNS') clear = body; else if (name === 'IEND') break;
    at += size + 12;
  }
  const packed = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { packed.set(p, o); o += p.length; }
  const step = Math.max(1, (per * bits) >> 3);
  const fields = (laced ? PASSES : [[0, 0, 1, 1]]).map(([x, y, dx, dy]) => [x, y, dx, dy, Math.ceil((width - x) / dx), Math.ceil((height - y) / dy)]).filter((f) => f[4] > 0 && f[5] > 0).map((f) => [...f, Math.ceil((f[4] * per * bits) / 8)]);
  const raw = inflateZlib(packed, fields.reduce((n, f) => n + (f[6] + 1) * f[5], 0));
  const rgba = new Uint8ClampedArray(width * height * 4);
  const full = colour === 3 ? 1 : 255 / (2 ** bits - 1);
  const through = clear && colour !== 3 ? Array.from({ length: clear.length >> 1 }, (_, i) => (clear[i * 2] << 8) | clear[i * 2 + 1]) : null;
  let at = 0;
  for (const [x0, y0, dx, dy, w, h, length] of fields) {
    let above = new Uint8Array(length);
    for (let y = 0; y < h; y++) {
      const how = raw[at];
      const row = raw.subarray(at + 1, at + 1 + length);
      at += length + 1;
      if (how) for (let i = 0; i < length; i++) { const [a, b, c] = [i < step ? 0 : row[i - step], above[i], i < step ? 0 : above[i - step]]; row[i] += how === 1 ? a : how === 2 ? b : how === 3 ? (a + b) >> 1 : nearest(a, b, c); }
      above = row;
      const sample = (k) => (bits === 8 ? row[k] : (row[(k * bits) >> 3] >> (8 - bits - ((k * bits) & 7))) & (2 ** bits - 1));
      for (let x = 0; x < w; x++) {
        const q = ((y0 + y * dy) * width + x0 + x * dx) * 4;
        if (colour === 3) { const i = sample(x); rgba[q] = palette?.[i * 3] ?? 0; rgba[q + 1] = palette?.[i * 3 + 1] ?? 0; rgba[q + 2] = palette?.[i * 3 + 2] ?? 0; rgba[q + 3] = clear?.[i] ?? 255; continue; }
        for (let c = 0; c < 3; c++) rgba[q + c] = sample(x * per + (per < 3 ? 0 : c)) * full;
        rgba[q + 3] = per === 2 || per === 4 ? sample(x * per + per - 1) : through?.every((z, k) => z === sample(x * per + k)) ? 0 : 255;
      }
    }
  }
  return { width, height, rgba };
}
