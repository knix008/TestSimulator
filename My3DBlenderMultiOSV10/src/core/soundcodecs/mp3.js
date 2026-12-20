// MPEG audio layer III: 576 pitches twice a frame, each stretch of them as coarse as the ear lets it, and bits saved in quiet frames for loud ones.
import { BitWriter, breather } from './bits.js';
import { between, hiddenBelow, powerAt } from './hearing.js';
import { PAIRS } from './mp3codes.js';
import { splitBands } from './mpegbands.js';

const RATES = [[44100, 48000, 32000], [22050, 24000, 16000]];
const KBITS = [[32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]];
const LOW_EDGES = [0, 6, 12, 18, 24, 30, 36, 44, 54, 66, 80, 96, 116, 140, 168, 200, 238, 284, 336, 396, 464, 522, 576];
const EDGES = {
  44100: [0, 4, 8, 12, 16, 20, 24, 30, 36, 44, 52, 62, 74, 90, 110, 134, 162, 196, 238, 288, 342, 418, 576], 48000: [0, 4, 8, 12, 16, 20, 24, 30, 36, 42, 50, 60, 72, 88, 106, 128, 156, 190, 230, 276, 330, 384, 576],
  32000: [0, 4, 8, 12, 16, 20, 24, 30, 36, 44, 54, 66, 82, 102, 126, 156, 194, 240, 296, 364, 448, 550, 576], 22050: LOW_EDGES, 16000: LOW_EDGES,
  24000: [0, 6, 12, 18, 24, 30, 36, 44, 54, 66, 80, 96, 114, 136, 162, 194, 232, 278, 332, 394, 464, 540, 576],
};
const CODES = Object.fromEntries(Object.entries(PAIRS).map(([k, [lens, codes]]) => [k, { len: Uint8Array.from(lens, (c) => parseInt(c, 36)), code: Uint32Array.from(codes.split(' '), (c) => parseInt(c, 36)), side: Math.sqrt(lens.length) }]));
// Values over 14 are 15 and the rest in plain bits; as many as the table's number says.
const PLAIN = { 16: 1, 17: 2, 18: 3, 19: 4, 20: 6, 21: 8, 22: 10, 23: 13, 24: 4, 25: 5, 26: 6, 27: 7, 28: 8, 29: 9, 30: 11, 31: 13 };
const tableOf = (n) => CODES[n < 16 ? n : n < 24 ? 16 : 24];
/** The tables that can hold values up to `top`. */
const CHOICES = Array.from({ length: 16 }, (_, top) => (top === 0 ? [0] : top === 1 ? [1] : top === 2 ? [2, 3] : top === 3 ? [5, 6] : top < 6 ? [7, 8, 9] : top < 8 ? [10, 11, 12] : [13, 15]));
const choicesFor = (top) => (top < 16 ? CHOICES[top] : [[16, 23], [24, 31]].map(([a, b]) => { let n = a; while (n < b && top - 15 >= 2 ** PLAIN[n]) n++; return n; }));
// Four values of at most one together.
const FOUR = [{ len: [1, 4, 4, 5, 4, 6, 5, 6, 4, 5, 5, 6, 5, 6, 6, 6], code: [1, 5, 4, 5, 6, 5, 4, 4, 7, 3, 6, 0, 7, 2, 3, 1] }, { len: Array(16).fill(4), code: Array.from({ length: 16 }, (_, i) => 15 - i) }];
const WIDTHS = [[0, 0], [0, 1], [0, 2], [0, 3], [3, 0], [1, 1], [1, 2], [1, 3], [2, 1], [2, 2], [2, 3], [3, 1], [3, 2], [3, 3], [4, 2], [4, 3]];

const MDCT = Array.from({ length: 18 }, (_, i) => Float64Array.from({ length: 36 }, (_, k) => (Math.sin((Math.PI / 36) * (k + 0.5)) * Math.cos((Math.PI / 72) * (2 * k + 19) * (2 * i + 1))) / 9));
const TURN = [-0.6, -0.535, -0.33, -0.185, -0.095, -0.041, -0.0142, -0.0037].map((c) => [1 / Math.sqrt(1 + c * c), c / Math.sqrt(1 + c * c)]);

/** The 576 pitches of the stretch of sound from `at` on. */
function pitches(x, at) {
  const bands = splitBands(x, at, 36);
  const out = new Float64Array(576);
  for (let sb = 0; sb < 32; sb++) {
    const b = bands[sb];
    if (sb & 1) for (let k = 1; k < 36; k += 2) b[k] = -b[k];
    for (let i = 0; i < 18; i++) { const m = MDCT[i]; let sum = 0; for (let k = 0; k < 36; k++) sum += m[k] * b[k]; out[sb * 18 + i] = sum; }
  }
  for (let sb = 1; sb < 32; sb++) for (let i = 0; i < 8; i++) {
    const [cs, ca] = TURN[i];
    const [u, d] = [out[sb * 18 - 1 - i], out[sb * 18 + i]];
    out[sb * 18 - 1 - i] = u * cs + d * ca;
    out[sb * 18 + i] = d * cs - u * ca;
  }
  return out;
}

export function mp3Bitrate(kbits, rate) { const list = KBITS[RATES[1].includes(rate) ? 1 : 0]; return list.reduce((a, b) => (Math.abs(b - kbits) < Math.abs(a - kbits) ? b : a)); }

/** Where the pairs, the fours and the silence of whole numbers begin. */
function spans(q) {
  let end = 576;
  while (end > 1 && !q[end - 1] && !q[end - 2]) end -= 2;
  let big = end;
  while (big > 3 && q[big - 1] < 2 && q[big - 2] < 2 && q[big - 3] < 2 && q[big - 4] < 2) big -= 4;
  return { end, big };
}
function pairBits(q, from, to, table) {
  if (!table) return 0;
  const { len, side } = tableOf(table);
  const plain = PLAIN[table] ?? 0;
  let bits = 0;
  for (let i = from; i < to; i += 2) { const [x, y] = [q[i], q[i + 1]]; bits += len[(x > 15 ? 15 : x) * side + (y > 15 ? 15 : y)] + (x ? 1 : 0) + (y ? 1 : 0) + (plain ? (x > 14 ? plain : 0) + (y > 14 ? plain : 0) : 0); }
  return bits;
}
function bestTable(q, from, to) {
  let top = 0;
  for (let i = from; i < to; i++) if (q[i] > top) top = q[i];
  let best = null;
  for (const n of choicesFor(top)) { const bits = pairBits(q, from, to, n); if (!best || bits < best.bits) best = { n, bits }; }
  return best;
}
function fourBits(q, big, end) {
  const sums = [0, 0];
  for (let i = big; i < end; i += 4) { const v = q[i] * 8 + (q[i + 1] ?? 0) * 4 + (q[i + 2] ?? 0) * 2 + (q[i + 3] ?? 0); const signs = q[i] + (q[i + 1] ?? 0) + (q[i + 2] ?? 0) + (q[i + 3] ?? 0); sums[0] += FOUR[0].len[v] + signs; sums[1] += 4 + signs; }
  return sums[1] < sums[0] ? { four: 1, bits: sums[1] } : { four: 0, bits: sums[0] };
}
/** The codes for whole numbers: the stretches with a table each, and the bits. `careful` tries every way to split. */
function plan(q, edges, careful) {
  const { end, big } = spans(q);
  const tail = fourBits(q, big, end);
  if (!big) return { end, big, ...tail, r0: 0, r1: 0, tables: [0, 0, 0], bits: tail.bits };
  let last = 0;
  while (edges[last] < big) last++;
  const cut = (k) => Math.min(big, edges[Math.min(22, k)]);
  const cache = new Map();
  const cost = (a, b) => { if (a >= b) return { n: 0, bits: 0 }; const k = a * 600 + b; if (!cache.has(k)) cache.set(k, bestTable(q, a, b)); return cache.get(k); };
  let best = null;
  const attempt = (a, b) => { const list = [cost(0, cut(a)), cost(cut(a), cut(a + b)), cost(cut(a + b), big)]; const bits = list[0].bits + list[1].bits + list[2].bits; if (!best || bits < best.bits) best = { r0: a - 1, r1: b - 1, tables: list.map((x) => x.n), bits }; };
  if (careful) { for (let a = 1; a <= Math.min(16, last); a++) for (let b = 1; b <= 8 && (a + b <= last || b === 1); b++) attempt(a, b); } else { const a = Math.max(1, Math.min(16, Math.round(last / 3))); attempt(a, Math.max(1, Math.min(8, Math.round(last / 3)))); }
  return { end, big, ...tail, ...best, bits: best.bits + tail.bits };
}

const POW43 = Float64Array.from({ length: 8207 }, (_, i) => i ** (4 / 3));
/** Whole numbers for pitches at a loudness step and the scales of the stretches. Null when they get too large. */
function quantize(x34, edges, gain, scales, out) {
  for (let b = 0; b < 22; b++) {
    const k = 2 ** (-0.1875 * (gain - 210) + 0.375 * (scales[b] ?? 0));
    for (let i = edges[b]; i < edges[b + 1]; i++) { const v = Math.floor(x34[i] * k + 0.4054); if (v > 8206) return null; out[i] = v; }
  }
  return out;
}

/** One stretch of pitches within `room` bits. `may`: the fault each of the 22 stretches may have. */
function settle(x, may, edges, room, low) {
  const x34 = Float64Array.from(x, (v) => Math.abs(v) ** 0.75);
  const scales = new Uint8Array(21);
  const q = new Int32Array(576);
  const widths = () => {
    const top = (a, b) => { let t = 0; for (let i = a; i < b; i++) t = Math.max(t, scales[i]); return Math.ceil(Math.log2(t + 1)); };
    if (low) { const w = [top(0, 6), top(6, 11), top(11, 16), top(16, 21)]; return { w, code: ((w[0] * 5 + w[1]) << 4) | (w[2] << 2) | w[3], bits: 6 * w[0] + 5 * (w[1] + w[2] + w[3]) }; }
    const need = [top(0, 11), top(11, 21)];
    let best = null;
    WIDTHS.forEach(([a, b], i) => { if (a >= need[0] && b >= need[1] && (!best || 11 * a + 10 * b < best.bits)) best = { code: i, w: [a, b], bits: 11 * a + 10 * b }; });
    return best;
  };
  const most = (b) => (low ? (b < 11 ? 15 : 7) : b < 11 ? 15 : 7);
  let near = 128;
  const holds = (gain, space) => Boolean(quantize(x34, edges, gain, scales, q)) && plan(q, edges).bits <= space;
  /** The finest step that fits, looked for around the last one. */
  const fit = (space) => {
    let [lo, hi] = [0, 255];
    for (let step = 2, at = near; ; step *= 4) {
      const good = holds(at, space);
      if (good) { hi = at; if (lo > 0 || at === 0) break; at = Math.max(0, at - step); } else { lo = at + 1; if (hi < 255 || at === 255) break; at = Math.min(255, at + step); }
    }
    while (lo < hi) { const mid = (lo + hi) >> 1; if (holds(mid, space)) hi = mid; else lo = mid + 1; }
    near = lo;
    return lo;
  };
  let best = null;
  for (let turn = 0; turn < 24; turn++) {
    const side = widths();
    if (!side || side.bits > room * 0.5) break;
    const gain = fit(room - side.bits);
    if (!quantize(x34, edges, gain, scales, q)) break;
    let [over, worst, n] = [0, 0, 0];
    const bad = [];
    for (let b = 0; b < 22; b++) {
      const k = 2 ** ((gain - 210) / 4 - (scales[b] ?? 0) / 2);
      let fault = 0;
      for (let i = edges[b]; i < edges[b + 1]; i++) { const d = Math.abs(x[i]) - POW43[q[i]] * k; fault += d * d; }
      const share = fault / may[b];
      if (share > 1) { over += Math.log(share); n++; }
      worst = Math.max(worst, share);
      bad.push(share);
    }
    if (!best || over < best.over - 1e-9) best = { over, gain, scales: scales.slice(), side };
    if (!n) break;
    // What stands out gets finer steps; when that is everything, nothing is gained.
    const line = Math.min(1, worst * 0.7);
    let moved = 0;
    for (let b = 0; b < 21; b++) if (bad[b] > line || bad[b] === worst) { if (scales[b] >= most(b)) { moved = -1; break; } scales[b]++; moved++; }
    if (moved <= 0 || scales.every((s) => s > 0)) break;
  }
  if (!best) { scales.fill(0); best = { gain: fit(room), scales: scales.slice(), side: widths() }; }
  quantize(x34, edges, best.gain, best.scales, q);
  let p = plan(q, edges, true);
  // The careful split may leave room for a finer step.
  while (best.gain > 0) { const finer = new Int32Array(576); if (!quantize(x34, edges, best.gain - 1, best.scales, finer)) break; const next = plan(finer, edges, true); if (next.bits + best.side.bits > room) break; best.gain--; q.set(finer); p = next; if (best.over === 0) break; }
  return { q, plan: p, gain: best.gain, scales: best.scales, side: best.side, bits: p.bits + best.side.bits };
}

function writeGranule(w, x, g, low, edges) {
  if (low) { let b = 0; [6, 5, 5, 5].forEach((n, i) => { for (let k = 0; k < n; k++) w.put(g.scales[b++], g.side.w[i]); }); } else for (let b = 0; b < 21; b++) w.put(g.scales[b], g.side.w[b < 11 ? 0 : 1]);
  const { big, end, r0, r1, tables, four } = g.plan;
  const cuts = [Math.min(big, edges[Math.min(22, r0 + 1)]), Math.min(big, edges[Math.min(22, r0 + r1 + 2)]), big];
  for (let part = 0, i = 0; part < 3; part++) {
    const n = tables[part];
    if (!n) { i = Math.max(i, cuts[part]); continue; }
    const { len, code, side } = tableOf(n);
    const plain = PLAIN[n] ?? 0;
    for (; i < cuts[part]; i += 2) {
      const [a, b] = [g.q[i], g.q[i + 1]];
      const k = Math.min(15, a) * side + Math.min(15, b);
      w.put(code[k], len[k]);
      if (plain && a > 14) w.put(a - 15, plain);
      if (a) w.put(x[i] < 0 ? 1 : 0, 1);
      if (plain && b > 14) w.put(b - 15, plain);
      if (b) w.put(x[i + 1] < 0 ? 1 : 0, 1);
    }
  }
  for (let i = big; i < end; i += 4) {
    const v = [0, 1, 2, 3].reduce((sum, k) => sum * 2 + (g.q[i + k] ?? 0), 0);
    w.put(FOUR[four].code[v], FOUR[four].len[v]);
    for (let k = 0; k < 4; k++) if (g.q[i + k]) w.put(x[i + k] < 0 ? 1 : 0, 1);
  }
}

/** The frames of a sound: [{ bytes, samples }], or null when stopped. */
export async function encodeMP3({ rate, channels }, { bitrate = 192, ...how } = {}) {
  const low = RATES[1].includes(rate);
  const edges = EDGES[rate];
  const n = channels.length;
  const kbits = mp3Bitrate(bitrate, rate);
  const granules = low ? 1 : 2;
  const samples = granules * 576;
  const count = channels[0].length;
  const breathe = breather(how);
  const exact = ((low ? 72 : 144) * kbits * 1000) / rate;
  const sideBytes = low ? (n === 1 ? 9 : 17) : n === 1 ? 17 : 32;
  const reach = low ? 255 : 511;
  const heads = []; // { bytes, size } of each frame: header and side, and how much sound data fits in
  const data = new BitWriter(1 << 16); // the sound data of all frames, one after the other
  let offered = 0; // how much sound data fits in all frames before this one
  let owed = 0;
  for (let at = 0; at < count + 481 + 576; at += samples) {
    if (!(await breathe(at / count))) return null;
    owed += exact % 1;
    const pad = owed >= 1 ? 1 : 0;
    if (pad) owed--;
    const size = Math.floor(exact) + pad - 4 - sideBytes;
    // Data may begin in the frames before, but only so far back.
    while (data.at < offered - reach) data.put(0, 8);
    const begin = offered - data.at;
    const parts = [];
    for (let g = 0; g < granules; g++) {
      const from = at + g * 576;
      parts.push(channels.map((x) => {
        const hidden = hiddenBelow(powerAt(x, from + 336), rate);
        const may = edges.slice(0, 22).map((e, b) => Math.max(1e-13, 2 * between(hidden, rate, (e * rate) / 1152, (edges[b + 1] * rate) / 1152)));
        return { x: pitches(x, from), may };
      }));
    }
    const effort = ({ x, may }) => may.reduce((sum, m, b) => { let e = 0; for (let i = edges[b]; i < edges[b + 1]; i++) e += x[i] * x[i]; return sum + (edges[b + 1] - edges[b]) * Math.log2(1 + Math.sqrt(e / m)); }, 0);
    let together = false;
    if (n === 2) {
      const pairs = parts.map(([l, r]) => { const may = l.may.map((v, b) => Math.min(v, r.may[b])); const h = Math.SQRT1_2; return [{ x: l.x.map((v, i) => (v + r.x[i]) * h), may }, { x: l.x.map((v, i) => (v - r.x[i]) * h), may }]; });
      const sum = (list) => list.flat().reduce((a, p) => a + effort(p), 0);
      if (sum(pairs) < sum(parts)) { together = true; pairs.forEach((p, i) => { parts[i] = p; }); }
    }
    const work = parts.map((list) => list.map(effort));
    const all = work.flat().reduce((a, b) => a + b, 0) || 1;
    // Half of what was saved may be used where there is more to say than usual.
    const held = (offered + size - data.at) * 8;
    const usual = size * 8;
    const want = Math.min(held, Math.max(usual * 0.7, Math.min(usual + (held - usual) * 0.6, all * 1.25 + 100)), usual + (held - usual));
    const use = held - want > reach * 8 ? held - reach * 8 : want;
    const side = new BitWriter(sideBytes + 8);
    side.put(0xfff, 12); side.put(low ? 0 : 1, 1); side.put(1, 2); side.put(1, 1);
    side.put(KBITS[low ? 1 : 0].indexOf(kbits) + 1, 4); side.put(RATES[low ? 1 : 0].indexOf(rate), 2); side.put(pad, 1); side.put(0, 1);
    side.put(n === 1 ? 3 : 1, 2); side.put(together ? 2 : 0, 2); side.put(0, 4);
    side.put(begin, low ? 8 : 9); side.put(0, low ? n : n === 1 ? 5 : 3);
    if (!low) side.put(0, 4 * n);
    let left = use - 7;
    let more = all;
    parts.forEach((list, g) => list.forEach((p, c) => {
      const share = Math.min(4095, Math.max(0, Math.floor((left * work[g][c]) / (more || 1))));
      const got = settle(p.x, p.may, edges, Math.max(0, share), low);
      left -= got.bits;
      more -= work[g][c];
      writeGranule(data, p.x, got, low, edges);
      side.put(got.bits, 12); side.put(got.plan.big / 2, 9); side.put(got.gain, 8); side.put(got.side.code, low ? 9 : 4); side.put(0, 1);
      for (const t of got.plan.tables) side.put(t, 5);
      side.put(Math.max(0, got.plan.r0), 4); side.put(Math.max(0, got.plan.r1), 3);
      if (!low) side.put(0, 1);
      side.put(0, 1); side.put(got.plan.four, 1);
    }));
    data.align();
    heads.push({ bytes: side.done(), size });
    offered += size;
  }
  while (data.at < offered) data.put(0, 8);
  let at = 0;
  return heads.map(({ bytes, size }) => { const out = new Uint8Array(bytes.length + size); out.set(bytes); out.set(data.bytes.subarray(at, at + size), bytes.length); at += size; return { bytes: out, samples }; });
}
