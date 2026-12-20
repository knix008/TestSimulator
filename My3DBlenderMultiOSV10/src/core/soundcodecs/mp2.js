// MPEG audio layer II: 32 bands, each given the bits that keep its faults out of hearing.
import { BitWriter, breather } from './bits.js';
import { between, hiddenBelow, powerAt } from './hearing.js';
import { splitBands } from './mpegbands.js';

export const MPEG_RATES = [[44100, 48000, 32000], [22050, 24000, 16000]];
const KBITS = [[32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384], [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]];
const STEPS = [3, 5, 7, 9, 15, 31, 63, 127, 255, 511, 1023, 2047, 4095, 8191, 16383, 32767, 65535];
const BITS = [-5, -7, 3, -10, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]; // below zero: for three samples together
// Which of those a band can have: the bits that say so, then the choices.
const [A0, A1, A2, A3] = [[4, 0, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], [4, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 16], [3, 0, 1, 2, 3, 4, 5, 16], [2, 0, 1, 16]];
const C0 = [4, 0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const C1 = [3, 0, 1, 3, 4, 5, 6, 7];
const L0 = [4, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const rows = (...list) => list.flatMap(([n, row]) => Array(n).fill(row));
const WIDE = rows([3, A0], [8, A1], [12, A2], [7, A3]);
const NARROW = rows([2, C0], [10, C1]);
const LOW = rows([4, L0], [7, C1], [19, [2, 0, 1, 3]]);

/** The bitrate (kbit/s) nearest to the one asked for that there is. */
export function mp2Bitrate(kbits, rate, channels) {
  const low = MPEG_RATES[1].includes(rate);
  const list = KBITS[low ? 1 : 0].filter((b) => low || (channels === 1 ? b <= 192 : ![32, 48, 56, 80].includes(b)));
  return list.reduce((a, b) => (Math.abs(b - kbits) < Math.abs(a - kbits) ? b : a));
}
const tableOf = (rate, each) => {
  if (MPEG_RATES[1].includes(rate)) return LOW;
  if ((rate === 48000 && each >= 56) || (each >= 56 && each <= 80)) return WIDE.slice(0, 27);
  if (rate !== 48000 && each >= 96) return WIDE;
  return NARROW.slice(0, rate !== 32000 && each <= 48 ? 8 : 12);
};
const SCALES = Float64Array.from({ length: 63 }, (_, i) => 2 ** (1 - i / 3));
const scaleOf = (top) => { let i = Math.min(62, Math.max(0, Math.floor(3 * (1 - Math.log2(Math.max(top, 1e-12)))))); while (i && SCALES[i] < top) i--; return i; };

/** The frames of a sound: [{ bytes, samples }], or null when stopped. */
export async function encodeMP2({ rate, channels }, { bitrate = 192, ...how } = {}) {
  const low = MPEG_RATES[1].includes(rate);
  const n = channels.length;
  const kbits = mp2Bitrate(bitrate, rate, n);
  const table = tableOf(rate, kbits / n);
  const count = channels[0].length;
  const breathe = breather(how);
  const frames = [];
  const exact = (144 * kbits * 1000) / rate;
  let owed = 0;
  for (let at = 0; at < count + 480; at += 1152) {
    if (!(await breathe(at / count))) return null;
    owed += exact % 1;
    const pad = owed >= 1 ? 1 : 0;
    if (pad) owed--;
    const size = Math.floor(exact) + pad;
    const w = new BitWriter(size + 16);
    w.put(0xfff, 12); w.put(low ? 0 : 1, 1); w.put(2, 2); w.put(1, 1);
    w.put(KBITS[low ? 1 : 0].indexOf(kbits) + 1, 4); w.put(MPEG_RATES[low ? 1 : 0].indexOf(rate), 2); w.put(pad, 1); w.put(0, 1);
    w.put(n === 1 ? 3 : 0, 2); w.put(0, 6);
    const parts = channels.map((x) => {
      const bands = splitBands(x, at, 36);
      // Bands are a little behind the sound they are of.
      const hidden = hiddenBelow(powerAt(x, at + 336), rate);
      return table.map((_, sb) => {
        const tops = [0, 1, 2].map((p) => { let top = 0; for (let i = p * 12; i < p * 12 + 12; i++) top = Math.max(top, Math.abs(bands[sb][i])); return scaleOf(top); });
        // Scales a step or so apart are sent as one.
        const s = [...tops];
        if (Math.abs(s[0] - s[1]) < 2) s[0] = s[1] = Math.min(s[0], s[1]);
        if (Math.abs(s[1] - s[2]) < 2) { const m = Math.min(s[1], s[2]); if (s[0] === s[1]) s[0] = m; s[1] = s[2] = m; }
        const same = s[0] === s[1] ? (s[1] === s[2] ? 2 : 1) : s[1] === s[2] ? 3 : 0;
        const width = rate / 64;
        return { x: bands[sb], s, same, sent: { 0: s, 1: [s[0], s[2]], 2: [s[0]], 3: [s[0], s[1]] }[same], loud: s.reduce((sum, i) => sum + SCALES[i] ** 2, 0) / 3, may: Math.max(1e-14, 2 * between(hidden, rate, sb * width, (sb + 1) * width)), pick: 0 };
      });
    });
    // Bits go one step at a time to where the fault stands out most.
    let room = size * 8 - 32 - table.reduce((sum, row) => sum + row[0], 0) * n;
    const need = (row, pick) => { if (!pick) return 0; const b = BITS[row[pick]]; return b < 0 ? 12 * -b : 36 * b; };
    const heap = [];
    // Loud bands go a little before quiet ones, for when there are too few bits for all.
    const fault = (b, row) => (b.pick ? (b.loud * (2 / STEPS[row[b.pick]]) ** 2) / 12 : b.loud * 0.4) * b.loud ** 0.35 / b.may;
    parts.forEach((list) => list.forEach((b, sb) => { if (b.loud > 1e-11) heap.push({ b, row: table[sb], worst: fault(b, table[sb]) }); }));
    while (heap.length) {
      let k = 0;
      for (let i = 1; i < heap.length; i++) if (heap[i].worst > heap[k].worst) k = i;
      const { b, row } = heap[k];
      const cost = need(row, b.pick + 1) - need(row, b.pick) + (b.pick ? 0 : 2 + 6 * b.sent.length);
      if (b.pick + 1 >= row.length || cost > room) { heap.splice(k, 1); continue; }
      room -= cost;
      b.pick++;
      heap[k].worst = fault(b, row);
    }
    table.forEach((row, sb) => parts.forEach((list) => w.put(list[sb].pick, row[0])));
    table.forEach((_, sb) => parts.forEach((list) => { if (list[sb].pick) w.put(list[sb].same, 2); }));
    table.forEach((_, sb) => parts.forEach((list) => { if (list[sb].pick) for (const s of list[sb].sent) w.put(s, 6); }));
    for (let g = 0; g < 12; g++) table.forEach((row, sb) => parts.forEach((list) => {
      const { x, s, pick } = list[sb];
      if (!pick) return;
      const kind = row[pick];
      const [steps, bits] = [STEPS[kind], BITS[kind]];
      const scale = SCALES[s[g >> 2]];
      const q = [0, 1, 2].map((i) => Math.max(0, Math.min(steps - 1, Math.round(((x[g * 3 + i] / scale) * steps + steps - 1) / 2))));
      if (bits < 0) w.put(q[0] + steps * (q[1] + steps * q[2]), -bits); else for (const v of q) w.put(v, bits);
    }));
    w.align();
    const bytes = new Uint8Array(size);
    bytes.set(w.bytes.subarray(0, Math.min(size, w.at)));
    frames.push({ bytes, samples: 1152 });
  }
  return frames;
}
