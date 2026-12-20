// Light as an OpenEXR file of 32-bit numbers, made at once: what the document keeps of a picture that was made or painted in floating point.
import { zlibSync } from 'three/examples/jsm/libs/fflate.module.js';

const ROWS = 16;
const made = new WeakMap(); // the numbers of a picture → its squeezed rows
/**
 * { width, height, data }: linear colours, not times alpha, top row first → the bytes of a file. Files hold colours times alpha. `was`, `rows`:
 * the numbers of an earlier state and the first and last row that differ from it, so that the others need not be squeezed again.
 */
export function exrOf({ width, height, data }, { was = null, rows = null } = {}) {
  const before = rows ? made.get(was) : null;
  const parts = [];
  let size = 0;
  const raw = (bytes) => { parts.push(bytes); size += bytes.length; };
  const ints = (...list) => raw(new Uint8Array(Int32Array.from(list).buffer));
  const reals = (...list) => raw(new Uint8Array(Float32Array.from(list).buffer));
  const text = (s) => raw(Uint8Array.from(s, (c) => c.charCodeAt(0)));
  const field = (name, type, bytes, write) => { text(`${name}\0${type}\0`); ints(bytes); write(); };
  text('\x76\x2f\x31\x01'); ints(2);
  field('channels', 'chlist', 73, () => { for (const c of 'ABGR') { text(`${c}\0`); ints(2, 0, 1, 1); } text('\0'); });
  field('compression', 'compression', 1, () => text('\x03'));
  for (const name of ['dataWindow', 'displayWindow']) field(name, 'box2i', 16, () => ints(0, 0, width - 1, height - 1));
  field('lineOrder', 'lineOrder', 1, () => text('\0'));
  field('pixelAspectRatio', 'float', 4, () => reals(1));
  field('screenWindowCenter', 'v2f', 8, () => reals(0, 0));
  field('screenWindowWidth', 'float', 4, () => reals(1));
  text('\0');
  const blocks = [];
  for (let y0 = 0; y0 < height; y0 += ROWS) {
    if (before && (y0 + ROWS <= rows[0] || y0 > rows[1])) { blocks.push(before[y0 / ROWS]); continue; }
    const count = Math.min(ROWS, height - y0);
    const numbers = new Float32Array(count * width * 4);
    let o = 0;
    for (let y = y0; y < y0 + count; y++) for (let c = 3; c >= 0; c--) for (let x = 0, i = y * width * 4; x < width; x++, i += 4) numbers[o++] = c === 3 ? data[i + 3] : data[i + c] * (data[i + 3] || 1);
    // Odd and even bytes apart, each as the step from the one before.
    const plain = new Uint8Array(numbers.buffer);
    const apart = new Uint8Array(plain.length);
    const middle = plain.length >> 1;
    for (let i = 0; i < plain.length; i++) apart[(i & 1 ? middle : 0) + (i >> 1)] = plain[i];
    for (let i = apart.length - 1; i > 0; i--) apart[i] = (apart[i] - apart[i - 1] + 384) & 255;
    const small = zlibSync(apart, { level: 1 });
    blocks.push(small.length < plain.length ? small : plain);
  }
  made.set(data, blocks);
  let at = size + blocks.length * 8;
  for (const b of blocks) { raw(new Uint8Array(new BigUint64Array([BigInt(at)]).buffer)); at += 8 + b.length; }
  blocks.forEach((b, i) => { ints(i * ROWS, b.length); raw(b); });
  const out = new Uint8Array(size);
  let to = 0;
  for (const p of parts) { out.set(p, to); to += p.length; }
  return out;
}
