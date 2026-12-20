// AC-3: six blocks of 256 pitches a frame. How coarse each may be follows from the loudness that is sent anyway, so both sides work it out alike.
import { BitWriter, breather, crcOf } from './bits.js';
import { mdct } from './mdct.js';

export const AC3_RATES = [48000, 44100, 32000];
const KBITS = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512, 576, 640];
/** For each layout: the number it goes by, and where its channels come from, in the order of the format; the low one last. */
const LAYOUTS = { MONO: [1, [0]], STEREO: [2, [0, 1]], STEREO_LFE: [2, [0, 1], 2], SURROUND4: [6, [0, 1, 2, 3]], SURROUND5: [7, [0, 2, 1, 3, 4]], SURROUND51: [7, [0, 2, 1, 4, 5], 3] };

const STARTS = [...Array(28).keys(), 28, 31, 34, 37, 40, 43, 46, 49, 55, 61, 67, 73, 79, 85, 97, 109, 121, 133, 157, 181, 205, 229, 253];
const BAND = new Uint8Array(256);
STARTS.slice(0, 50).forEach((s, b) => BAND.fill(b, s, STARTS[b + 1]));
// How much louder two sounds are than the louder one of them, by how far they are apart (in pairs of 128ths of 6 dB): 64 once, 63 once and so on down.
const ADDED = Int32Array.from([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 2, 1, 1, 2, 1, 1, 2, 1, 1, 2, 1, 2, 2, 1, 2, 2, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4, 5, 5, 6, 6, 8, 8, 11, 14, 19, 32, 46].flatMap((n, i) => Array(n).fill(64 - i)));
const FINE = [0, 1, 1, 1, 1, 1, 2, 2, 3, 3, 3, 4, 4, 5, 5, 6, 6, 6, 6, 7, 7, 7, 7, 8, 8, 8, 8, 9, 9, 9, 9, 10, 10, 10, 10, 11, 11, 11, 11, 12, 12, 12, 12, 13, 13, 13, 13, 14, 14, 14, 14, 14, 14, 14, 14, 15, 15, 15, 15, 15, 15, 15, 15, 15];
// The quietest that is heard in each band at each rate, in 16ths of the format's steps.
const QUIET = [
  [77, 77, 68, 64, 62, 60, 59, 59, 58, 58, 58, 58, 58, 57, 57, 57, 56, 56, 55, 55, 54, 54, 53, 53, 52, 52, 51, 50, 49, 48, 47, 47, 47, 47, 48, 49, 52, 57, 62, 66, 70, 73, 74, 70, 68, 68, 82, 128, 132, 132],
  [79, 79, 70, 65, 62, 61, 60, 59, 59, 58, 58, 58, 58, 58, 57, 57, 57, 56, 56, 56, 55, 55, 54, 54, 53, 53, 52, 52, 50, 49, 48, 47, 47, 47, 47, 48, 50, 53, 57, 62, 66, 69, 74, 73, 70, 68, 72, 99, 132, 132],
  [88, 88, 75, 69, 66, 63, 62, 61, 60, 59, 59, 59, 58, 58, 58, 58, 58, 58, 58, 58, 57, 57, 57, 57, 56, 56, 56, 55, 54, 53, 52, 51, 50, 49, 48, 47, 47, 47, 48, 49, 51, 53, 60, 65, 71, 74, 70, 68, 69, 78],
];
const [SLOW_DECAY, FAST_DECAY, SLOW_GAIN, KNEE, FLOOR, FAST_GAIN] = [0x13, 0x53, 0x4d8, 0x900, 0xf800 - 0x10000, 0x280];
const CHOICE = { slowDecay: 2, fastDecay: 1, slowGain: 1, knee: 2, floor: 7, fastGain: 4 };
const LEVELS = [0, 3, 5, 7, 11, 15];
const BITS = [0, 0, 0, 3, 0, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16];
// Values that go together in one code: how many, and its bits.
const GROUPS = { 1: [3, 5], 2: [3, 7], 4: [2, 7] };

const WINDOW = (() => { // of Kaiser, Bessel and Derived, as steep as 5
  const bessel = (x) => { let [sum, term] = [1, 1]; for (let i = 1; i < 50; i++) { term *= (x / (2 * i)) ** 2; sum += term; } return sum; };
  const k = Float64Array.from({ length: 257 }, (_, i) => bessel(5 * Math.PI * Math.sqrt(1 - ((i - 128) / 128) ** 2)));
  const all = k.reduce((a, b) => a + b, 0);
  const half = new Float64Array(256);
  let sum = 0;
  for (let i = 0; i < 256; i++) { sum += k[i]; half[i] = Math.sqrt(sum / all); }
  return Float64Array.from({ length: 512 }, (_, i) => half[i < 256 ? i : 511 - i]);
})();

const turn = mdct(512);
/** The 256 pitches of 512 samples from `at` on. */
function pitches(x, at) {
  const w = new Float64Array(512);
  for (let i = 0; i < 512; i++) { const j = at + i; if (j >= 0 && j < x.length) w[i] = x[j] * WINDOW[i]; }
  return turn(w).map((v) => v / -256);
}

const loudStep = (v) => { const a = Math.abs(v); return a < 2 ** -24 ? 24 : Math.max(0, Math.min(24, Math.ceil(-Math.log2(a)) - 1 + (a >= 1 ? 1 : 0))); };
/** The steps as they can be sent: `every` pitches share one, and neighbours differ by two at most. */
function evened(steps, end, every) {
  const out = Uint8Array.from(steps);
  if (every > 1) for (let i = 1; i < end; i += every) { let low = 24; for (let k = i; k < i + every; k++) if (k < end) low = Math.min(low, out[k]); for (let k = i; k < i + every && k < 256; k++) out[k] = low; }
  out[0] = Math.min(out[0], 15);
  const at = [0];
  for (let i = 1; i < end; i += every) at.push(i);
  for (let i = 1; i < at.length; i++) out[at[i]] = Math.min(out[at[i]], out[at[i - 1]] + 2);
  for (let i = at.length - 2; i >= 0; i--) out[at[i]] = Math.min(out[at[i]], out[at[i + 1]] + 2);
  for (let i = 1; i < at.length; i++) for (let k = at[i]; k < at[i] + every && k < 256; k++) out[k] = out[at[i]];
  return out;
}

/** How loud each band is, and what it hides, before the one number that sets how fine everything is. */
function hiddenIn(steps, end, quiet) {
  const power = Int32Array.from({ length: end }, (_, i) => 3072 - (steps[i] << 7));
  const bands = BAND[end - 1] + 1;
  const loud = new Int32Array(bands + 1);
  for (let b = 0; b < bands; b++) {
    let v = power[STARTS[b]];
    for (let i = STARTS[b] + 1; i < Math.min(end, STARTS[b + 1]); i++) { const d = v - power[i]; v = Math.max(v, power[i]) + ADDED[Math.min(255, Math.abs(d) >> 1)]; }
    loud[b] = v;
  }
  const mask = new Int32Array(bands);
  let low = 0;
  const lower = (b) => { const [p, q] = [loud[b], loud[b + 1]]; if (b < 7) low = p + 256 === q ? 384 : p > q ? Math.max(0, low - 64) : low; else if (b < 20) low = p + 256 === q ? 320 : p > q ? Math.max(0, low - 64) : low; else low = Math.max(0, low - 128); };
  const short = bands === 7;
  lower(0); mask[0] = loud[0] - FAST_GAIN - low;
  lower(1); mask[1] = loud[1] - FAST_GAIN - low;
  let [fast, slow, begin] = [0, 0, 7];
  for (let b = 2; b < 7; b++) {
    if (!short || b !== 6) lower(b);
    fast = loud[b] - FAST_GAIN; slow = loud[b] - SLOW_GAIN;
    mask[b] = fast - low;
    if ((!short || b !== 6) && loud[b] <= loud[b + 1]) { begin = b + 1; break; }
  }
  for (let b = begin; b < bands; b++) {
    if (b < 22 && (!short || b !== 6)) lower(b);
    fast = Math.max(fast - FAST_DECAY, loud[b] - FAST_GAIN);
    slow = Math.max(slow - SLOW_DECAY, loud[b] - SLOW_GAIN);
    mask[b] = Math.max(b < 22 ? fast - low : fast, slow);
  }
  for (let b = 0; b < bands; b++) { if (loud[b] < KNEE) mask[b] += (KNEE - loud[b]) >> 2; mask[b] = Math.max(mask[b], quiet[b] << 4); }
  return { power, mask, bands };
}
function fineness({ power, mask, bands }, end, offset, out) {
  for (let b = 0; b < bands; b++) {
    const m = (Math.max(0, mask[b] - offset - FLOOR) & 0x1fe0) + FLOOR;
    for (let i = STARTS[b]; i < Math.min(end, STARTS[b + 1]); i++) out[i] = FINE[Math.max(0, Math.min(63, (power[i] - m) >> 5))];
  }
}

const crc = crcOf(16, 0x8005);
const solved = new Map();
/** The two bytes that make the checksum over themselves and what follows come out as nothing. */
function leadingCheck(bytes, to) {
  if (!solved.has(to)) solved.set(to, Array.from({ length: 16 }, (_, i) => { const b = new Uint8Array(to - 2); b[0] = (1 << i) >> 8; b[1] = (1 << i) & 255; return [crc(b), 1 << i]; }));
  const rows = solved.get(to).map((r) => [...r]);
  let want = crc(bytes, 2, to);
  let out = 0;
  for (let bit = 15; bit >= 0; bit--) {
    const k = rows.findIndex(([v]) => v & (1 << bit) && v < 1 << (bit + 1));
    const [v, from] = rows.splice(k, 1)[0];
    for (const r of rows) if (r[0] & (1 << bit)) { r[0] ^= v; r[1] ^= from; }
    if (want & (1 << bit)) { want ^= v; out ^= from; }
  }
  return out;
}

export const ac3Bitrate = (kbits) => KBITS.reduce((a, b) => (Math.abs(b - kbits) < Math.abs(a - kbits) ? b : a));

/** The frames of a sound: [{ bytes, samples }], or null when stopped. */
export async function encodeAC3({ rate, channels, layout = channels.length === 1 ? 'MONO' : 'STEREO' }, { bitrate = 192, ...how } = {}) {
  const [mode, order, lowAt = null] = LAYOUTS[layout];
  const full = order.map((i) => channels[i]);
  const list = lowAt === null ? full : [...full, channels[lowAt]];
  const which = AC3_RATES.indexOf(rate);
  const kbits = ac3Bitrate(bitrate);
  const each = kbits / full.length;
  const reach = Math.min(20000, each >= 96 ? 20000 : 4000 + each * 190);
  const wide = Math.max(0, Math.min(60, Math.round(((reach * 512) / rate - 73) / 3)));
  const end = 73 + 3 * wide;
  const quiet = QUIET[which];
  const count = channels[0].length;
  const breathe = breather(how);
  const exact = (kbits * 1000 * 96) / rate; // 16-bit words a frame
  let owed = 0;
  const frames = [];
  for (let at = -256; at < count; at += 1536) {
    if (!(await breathe(at / count))) return null;
    owed += exact % 1;
    const pad = owed > 1 - 1e-9 ? 1 : 0;
    if (pad) owed--;
    const size = (Math.floor(exact + 1e-9) + pad) * 2;
    const data = list.map((x) => Array.from({ length: 6 }, (_, b) => pitches(x, at + b * 256)));
    // Left and right that are alike go as their mean and difference.
    let paired = null;
    if (mode === 2) {
      paired = [[13, 25], [25, 37], [37, 61], [61, 253]].map(([a, z]) => { const e = [0, 0, 0, 0]; for (let b = 0; b < 6; b++) for (let i = a; i < z; i++) { const [l, r] = [data[0][b][i], data[1][b][i]]; e[0] += l * l; e[1] += r * r; e[2] += ((l + r) / 2) ** 2; e[3] += ((l - r) / 2) ** 2; } const yes = Math.min(e[2], e[3]) < Math.min(e[0], e[1]); if (yes) for (let b = 0; b < 6; b++) for (let i = a; i < z; i++) { const [l, r] = [data[0][b][i], data[1][b][i]]; data[0][b][i] = (l + r) / 2; data[1][b][i] = (l - r) / 2; } return yes; });
    }
    // Blocks that are about as loud as the ones before share their steps.
    const sets = data.map((blocks, c) => {
      const lfe = c >= full.length;
      const stop = lfe ? 7 : end;
      const steps = blocks.map((x) => Uint8Array.from(x, loudStep));
      const runs = [];
      steps.forEach((s, b) => { const last = runs.at(-1); let d = 0; if (last) for (let i = 0; i < stop; i++) d += Math.abs(s[i] - steps[last.from][i]); if (last && d < (lfe ? 14 : stop * 1.2)) last.to = b; else runs.push({ from: b, to: b }); });
      return runs.map(({ from, to }) => {
        const low = steps[from].slice();
        for (let b = from + 1; b <= to; b++) for (let i = 0; i < stop; i++) if (steps[b][i] < low[i]) low[i] = steps[b][i];
        const way = lfe || to - from > 2 ? 1 : to - from > 0 ? 2 : 3;
        const sent = evened(low, stop, [0, 1, 2, 4][way]);
        return { from, to, way, stop, sent, hidden: hiddenIn(sent, stop, quiet), fine: new Uint8Array(256) };
      });
    });
    const setAt = (c, b) => sets[c].find((s) => b >= s.from && b <= s.to);
    const groupsIn = (s) => (s.stop === 7 ? 2 : [0, Math.floor((s.stop - 1) / 3), Math.floor((s.stop + 2) / 6), Math.floor((s.stop + 8) / 12)][s.way]);
    const w = new BitWriter(size + 2048);
    w.put(0x0b77, 16); w.put(0, 16); w.put(which, 2); w.put(KBITS.indexOf(kbits) * 2 + pad, 6);
    w.put(8, 5); w.put(0, 3); w.put(mode, 3);
    if (mode & 1 && mode !== 1) w.put(0, 2);
    if (mode & 4) w.put(0, 2);
    if (mode === 2) w.put(0, 2);
    w.put(lowAt === null ? 0 : 1, 1); w.put(31, 5); w.put(0, 3); w.put(0, 1); w.put(1, 1); w.put(0, 3);
    // The bits for everything but the pitches themselves.
    let fixed = w.bits;
    for (let b = 0; b < 6; b++) {
      fixed += full.length * 2 + 1 + (b ? 1 : 2) + (mode === 2 ? (b ? 1 : 5) : 0) + full.length * 2 + (lowAt === null ? 0 : 1) + (b ? 2 : 1 + 11 + 1 + 6 + list.length * 7) + 2;
      list.forEach((_, c) => { const s = setAt(c, b); if (s.from === b) fixed += 4 + 7 * groupsIn(s) + (c < full.length ? 8 : 0); });
    }
    const room = size * 8 - fixed - 18;
    const spent = (offset) => {
      for (const s of sets.flat()) fineness(s.hidden, s.stop, offset, s.fine);
      let bits = 0;
      for (let b = 0; b < 6; b++) {
        const held = [0, 0, 0, 0, 0];
        for (let c = 0; c < list.length; c++) { const { fine, stop } = setAt(c, b); for (let i = 0; i < stop; i++) { const f = fine[i]; bits += BITS[f]; if (f && f < 5) held[f]++; } }
        for (const f of [1, 2, 4]) bits += Math.ceil(held[f] / GROUPS[f][0]) * GROUPS[f][1];
      }
      return bits;
    };
    let [lo, hi] = [0, 1023];
    const offsetOf = (n) => (n - 240) * 4;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (spent(offsetOf(mid)) <= room) lo = mid; else hi = mid - 1; }
    spent(offsetOf(lo));
    for (let b = 0; b < 6; b++) {
      w.zeros(full.length);
      for (let c = 0; c < full.length; c++) w.put(1, 1);
      w.put(0, 1);
      if (b) w.put(0, 1); else w.put(2, 2);
      if (mode === 2) { w.put(b ? 0 : 1, 1); if (!b) for (const p of paired) w.put(p ? 1 : 0, 1); }
      list.forEach((_, c) => { const s = setAt(c, b); if (c < full.length) w.put(s.from === b ? s.way : 0, 2); else w.put(s.from === b ? 1 : 0, 1); });
      full.forEach((_, c) => { if (setAt(c, b).from === b) w.put(wide, 6); });
      list.forEach((_, c) => {
        const s = setAt(c, b);
        if (s.from !== b) return;
        const every = [0, 1, 2, 4][s.way];
        w.put(s.sent[0], 4);
        let last = s.sent[0];
        for (let g = 0, i = 1; g < groupsIn(s); g++) { let code = 0; for (let k = 0; k < 3; k++, i += every) { const v = i < s.stop ? s.sent[i] : last; code = code * 5 + v - last + 2; last = v; } w.put(code, 7); }
        if (c < full.length) w.put(0, 2);
      });
      if (b) w.put(0, 2); else {
        w.put(1, 1); w.put(CHOICE.slowDecay, 2); w.put(CHOICE.fastDecay, 2); w.put(CHOICE.slowGain, 2); w.put(CHOICE.knee, 2); w.put(CHOICE.floor, 3);
        w.put(1, 1); w.put(lo >> 4, 6);
        list.forEach(() => { w.put(lo & 15, 4); w.put(CHOICE.fastGain, 3); });
      }
      w.put(0, 2);
      // Values that share a code are written where the first of them stands.
      const out = [];
      const open = {};
      list.forEach((_, c) => {
        const { fine, sent, stop } = setAt(c, b);
        const x = data[c][b];
        for (let i = 0; i < stop; i++) {
          const f = fine[i];
          if (!f) continue;
          const v = x[i] * 2 ** sent[i];
          if (f < 6) {
            const n = LEVELS[f];
            const q = Math.max(0, Math.min(n - 1, Math.round((v * n + n - 1) / 2)));
            if (GROUPS[f]) { const [many, bits] = GROUPS[f]; if (!open[f]) { open[f] = { code: 0, left: many, bits, n }; out.push(open[f]); } const g = open[f]; g.code = g.code * n + q; if (!--g.left) open[f] = null; } else out.push({ code: q, bits: BITS[f] });
          } else { const top = 2 ** (BITS[f] - 1); const q = Math.max(-top, Math.min(top - 1, Math.round(v * top))); out.push({ code: q < 0 ? q + 2 * top : q, bits: BITS[f] }); }
        }
      });
      for (const g of out) { for (let k = g.left ?? 0; k > 0; k--) g.code = g.code * g.n + (g.n - 1) / 2; w.put(g.code, g.bits); }
    }
    w.align();
    const bytes = new Uint8Array(size);
    bytes.set(w.bytes.subarray(0, Math.min(size, w.at)));
    const part = ((size >> 2) + (size >> 4)) << 1;
    const first = leadingCheck(bytes, part);
    bytes[2] = first >> 8; bytes[3] = first & 255;
    const second = crc(bytes, part, size - 2);
    bytes[size - 2] = second >> 8; bytes[size - 1] = second & 255;
    frames.push({ bytes, samples: 1536 });
  }
  return frames;
}
