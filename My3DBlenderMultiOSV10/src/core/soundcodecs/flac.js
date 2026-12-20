// FLAC: every sample is given back exactly. Each block is foretold from the samples before it, and only what was foretold wrongly is kept.
import { BitWriter, breather, crcOf } from './bits.js';

const BLOCK = 4096;
const ORDER = 8;
const PRECISION = 14;
const crc8 = crcOf(8, 0x07);
const crc16 = crcOf(16, 0x8005);

/** Whole numbers of `bits` bits, as the sound is stored. */
export const toWhole = (channel, bits) => { const top = 2 ** (bits - 1); const k = bits === 16 ? 32767 : top; return Int32Array.from(channel, (v) => Math.max(-top, Math.min(top - 1, bits === 16 ? Math.trunc(v * k) : Math.floor(v * k)))); };

const window = Float64Array.from({ length: BLOCK }, (_, i) => Math.min(1, (0.5 - 0.5 * Math.cos((Math.PI * i) / (BLOCK / 4))) * (i < BLOCK / 4 ? 1 : Infinity) || 1));
for (let i = 0; i < BLOCK / 4; i++) window[BLOCK - 1 - i] = window[i];

/** The predictor that fits a block best: { coef (whole numbers), shift }, or null. */
function predictor(x, n, order) {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = x[i] * (n === BLOCK ? window[i] : 1);
  const r = new Float64Array(order + 1);
  for (let k = 0; k <= order; k++) { let sum = 0; for (let i = k; i < n; i++) sum += w[i] * w[i - k]; r[k] = sum; }
  if (!(r[0] > 0)) return null;
  let a = new Float64Array(order);
  let err = r[0] * (1 + 1e-9);
  for (let i = 0; i < order; i++) {
    let k = r[i + 1];
    for (let j = 0; j < i; j++) k -= a[j] * r[i - j];
    k /= err;
    const next = a.slice();
    next[i] = k;
    for (let j = 0; j < i; j++) next[j] = a[j] - k * a[i - 1 - j];
    a = next;
    err *= 1 - k * k;
    if (!(err > 0)) return null;
  }
  const most = Math.max(...a.map(Math.abs));
  if (!(most > 0)) return null;
  const shift = Math.max(0, Math.min(15, PRECISION - 1 - Math.ceil(Math.log2(most) + 1e-9)));
  const top = 2 ** (PRECISION - 1) - 1;
  let carry = 0;
  const coef = Array.from(a, (v) => { const want = v * 2 ** shift + carry; const q = Math.max(-top, Math.min(top, Math.round(want))); carry = want - q; return q; });
  return { coef, shift };
}

/** How the rest is split into parts with a rice parameter each, and how many bits that takes. */
function riceOf(rest, from, n) {
  let best = null;
  const folded = new Float64Array(n);
  for (let i = from; i < n; i++) folded[i] = rest[i] >= 0 ? rest[i] * 2 : -rest[i] * 2 - 1;
  for (let po = 0; po <= 6; po++) {
    const size = n >> po;
    if ((size << po) !== n || size <= from) break;
    let bits = 6;
    const ks = [];
    let wide = false;
    for (let p = 0; p < 1 << po; p++) {
      const [a, b] = [p ? p * size : from, (p + 1) * size];
      let sum = 0;
      for (let i = a; i < b; i++) sum += folded[i];
      const count = b - a;
      const guess = Math.max(0, Math.min(30, Math.floor(Math.log2(Math.max(1, sum / count)))));
      let [k, low] = [guess, Infinity];
      for (let t = Math.max(0, guess - 1); t <= Math.min(30, guess + 1); t++) { let c = count * (t + 1); const d = 2 ** t; for (let i = a; i < b; i++) c += Math.floor(folded[i] / d); if (c < low) { low = c; k = t; } }
      if (k > 14) wide = true;
      ks.push(k);
      bits += low;
    }
    bits += ks.length * (wide ? 5 : 4);
    if (!best || bits < best.bits) best = { po, ks, wide, bits };
  }
  return { ...best, folded };
}

function subframe(x, n, bits) {
  let same = true;
  for (let i = 1; i < n && same; i++) same = x[i] === x[0];
  if (same) return { kind: 'CONSTANT', bits: 8 + bits };
  let best = { kind: 'VERBATIM', bits: 8 + n * bits };
  const consider = (o) => { if (o.bits < best.bits) best = o; };
  // Fixed predictors: differences of differences.
  let rest = Float64Array.from(x.subarray ? x.subarray(0, n) : x);
  let pick = null;
  for (let order = 0; order <= 4 && order < n; order++) {
    if (order) { const d = new Float64Array(n); for (let i = order; i < n; i++) d[i] = rest[i] - rest[i - 1]; rest = d; }
    let sum = 0;
    for (let i = 4; i < n; i++) sum += Math.abs(rest[i]);
    if (!pick || sum < pick.sum) pick = { order, sum, rest };
  }
  { const rice = riceOf(pick.rest, pick.order, n); consider({ kind: 'FIXED', order: pick.order, rice, bits: 8 + pick.order * bits + rice.bits }); }
  if (n > 64) {
    const p = predictor(x, n, ORDER);
    if (p) {
      const out = new Float64Array(n);
      const div = 2 ** p.shift;
      let fits = true;
      for (let i = ORDER; i < n; i++) { let sum = 0; for (let k = 0; k < ORDER; k++) sum += p.coef[k] * x[i - 1 - k]; out[i] = x[i] - Math.floor(sum / div); if (Math.abs(out[i]) > 2 ** 30) { fits = false; break; } }
      if (fits) { const rice = riceOf(out, ORDER, n); consider({ kind: 'LPC', ...p, rice, bits: 8 + ORDER * bits + 9 + ORDER * PRECISION + rice.bits }); }
    }
  }
  return best;
}

function writeSubframe(w, x, n, bits, s) {
  const order = s.kind === 'LPC' ? ORDER : s.order ?? 0;
  w.put({ CONSTANT: 0, VERBATIM: 1, FIXED: 8 + order, LPC: 32 + ORDER - 1 }[s.kind] << 1, 8);
  if (s.kind === 'CONSTANT') { w.put(x[0] < 0 ? x[0] + 2 ** bits : x[0], bits); return; }
  const raw = (v) => w.put(v < 0 ? v + 2 ** bits : v, bits);
  if (s.kind === 'VERBATIM') { for (let i = 0; i < n; i++) raw(x[i]); return; }
  for (let i = 0; i < order; i++) raw(x[i]);
  if (s.kind === 'LPC') { w.put(PRECISION - 1, 4); w.put(s.shift, 5); for (const c of s.coef) w.put(c < 0 ? c + 2 ** PRECISION : c, PRECISION); }
  const { po, ks, wide, folded } = s.rice;
  w.put(wide ? 1 : 0, 2);
  w.put(po, 4);
  const size = n >> po;
  ks.forEach((k, p) => {
    w.put(k, wide ? 5 : 4);
    const d = 2 ** k;
    for (let i = p ? p * size : order; i < (p + 1) * size; i++) { const q = Math.floor(folded[i] / d); w.zeros(q); w.put(1, 1); if (k) w.put(folded[i] % d, k); }
  });
}

const utf8 = (n) => { if (n < 128) return [n]; const out = []; let lead = 0x3f; while (n > lead) { out.unshift(128 | (n & 63)); n = Math.floor(n / 64); lead >>= 1; } return [((0xfe << Math.log2(lead + 1)) & 255) | n, ...out]; };

/** The sound in FLAC frames: { info (the 34 bytes that describe the stream), frames: [{ bytes, samples }] }, or null when stopped. */
export async function encodeFLAC({ rate, channels }, { bits = 16, ...how } = {}) {
  const whole = channels.map((c) => toWhole(c, bits));
  const count = whole[0].length;
  const breathe = breather(how);
  const frames = [];
  const sizes = [Infinity, 0];
  for (let at = 0, number = 0; at < count; at += BLOCK, number++) {
    if (!(await breathe(at / count))) return null;
    const n = Math.min(BLOCK, count - at);
    let parts = whole.map((c) => ({ x: c.subarray(at, at + n), bits }));
    for (const p of parts) p.s = subframe(p.x, n, p.bits);
    let how_ = parts.length - 1;
    if (parts.length === 2) {
      // Left and right are often alike: their mean and difference may take less.
      const [l, r] = parts;
      const mid = { x: Int32Array.from(l.x, (v, i) => (v + r.x[i]) >> 1), bits };
      const side = { x: Int32Array.from(l.x, (v, i) => v - r.x[i]), bits: bits + 1 };
      mid.s = subframe(mid.x, n, mid.bits);
      side.s = subframe(side.x, n, side.bits);
      const ways = [[1, [l, r]], [8, [l, side]], [9, [side, r]], [10, [mid, side]]];
      [how_, parts] = ways.reduce((a, b) => (b[1][0].s.bits + b[1][1].s.bits < a[1][0].s.bits + a[1][1].s.bits ? b : a));
    }
    const w = new BitWriter(n * parts.length * 4 + 64);
    w.put(0xfff8, 16);
    w.put(n === BLOCK ? 12 : 7, 4);
    w.put(0, 4);
    w.put(how_, 4);
    w.put({ 8: 1, 16: 4, 24: 6 }[bits] ?? 0, 3);
    w.put(0, 1);
    for (const b of utf8(number)) w.put(b, 8);
    if (n !== BLOCK) w.put(n - 1, 16);
    w.put(crc8(w.bytes, 0, w.at), 8);
    for (const p of parts) writeSubframe(w, p.x, n, p.bits, p.s);
    w.align();
    w.put(crc16(w.bytes, 0, w.at), 16);
    const bytes = w.done();
    sizes[0] = Math.min(sizes[0], bytes.length);
    sizes[1] = Math.max(sizes[1], bytes.length);
    frames.push({ bytes, samples: n });
  }
  const w = new BitWriter(64);
  w.put(BLOCK, 16); w.put(BLOCK, 16);
  w.put(count ? sizes[0] : 0, 24); w.put(sizes[1], 24);
  w.put(rate, 20); w.put(channels.length - 1, 3); w.put(bits - 1, 5);
  w.put(Math.floor(count / 2 ** 32), 4); w.put(count % 2 ** 32, 32);
  for (let i = 0; i < 4; i++) w.put(0, 32); // the checksum of the samples may be left out
  return { info: w.done(), frames };
}
