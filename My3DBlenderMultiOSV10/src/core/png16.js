// PNG pictures with sixteen bits a channel, which a window only shows with eight.
import { inflateZlib } from './inflate.js';

export const isWidePng = (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[24] === 16;
const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]; // of an interlaced picture: x, y, step x, step y
const nearest = (a, b, c) => { const p = a + b - c; const [x, y, z] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)]; return x <= y && x <= z ? a : y <= z ? b : c; };
/** Its numbers from 0 to 1, as the file has them: { width, height, data: float RGBA, kind, space }. */
export function readPng16(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const [width, height, colour, laced] = [v.getUint32(16), v.getUint32(20), bytes[25], bytes[28]];
  const parts = []; let clear = null;
  for (let at = 8; at + 12 <= bytes.length;) {
    const size = v.getUint32(at); const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8)); const body = bytes.subarray(at + 8, at + 8 + size);
    if (name === 'IDAT') parts.push(body); else if (name === 'tRNS') clear = Array.from({ length: size >> 1 }, (_, i) => (body[i * 2] << 8) | body[i * 2 + 1]); else if (name === 'IEND') break;
    at += size + 12;
  }
  const per = { 0: 1, 2: 3, 4: 2, 6: 4 }[colour];
  if (!per || !width || !height || !parts.length) throw new Error('This PNG picture is damaged');
  const packed = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { packed.set(p, o); o += p.length; }
  const step = per * 2;
  const fields = (laced ? PASSES : [[0, 0, 1, 1]]).map(([x, y, dx, dy]) => [x, y, dx, dy, Math.ceil((width - x) / dx), Math.ceil((height - y) / dy)]).filter((f) => f[4] > 0 && f[5] > 0);
  const raw = inflateZlib(packed, fields.reduce((n, f) => n + (f[4] * step + 1) * f[5], 0));
  const data = new Float32Array(width * height * 4); let at = 0;
  for (const [x0, y0, dx, dy, w, h] of fields) {
    let above = new Uint8Array(w * step);
    for (let y = 0; y < h; y++) {
      const how = raw[at]; const row = raw.subarray(at + 1, at + 1 + w * step); at += row.length + 1;
      if (how) for (let i = 0; i < row.length; i++) { const [a, b, c] = [i < step ? 0 : row[i - step], above[i], i < step ? 0 : above[i - step]]; row[i] += how === 1 ? a : how === 2 ? b : how === 3 ? (a + b) >> 1 : nearest(a, b, c); }
      above = row;
      for (let x = 0; x < w; x++) {
        const word = (k) => (row[x * step + k * 2] << 8) | row[x * step + k * 2 + 1];
        const q = ((y0 + y * dy) * width + x0 + x * dx) * 4; const grey = per < 3;
        for (let c = 0; c < 3; c++) data[q + c] = word(grey ? 0 : c) / 65535;
        data[q + 3] = per === 2 || per === 4 ? word(per - 1) / 65535 : clear?.every((z, k) => z === word(k)) ? 0 : 1;
      }
    }
  }
  return { width, height, data, kind: 'PNG', space: 'sRGB' };
}
