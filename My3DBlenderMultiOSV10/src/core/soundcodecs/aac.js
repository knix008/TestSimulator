// AAC (low complexity): 1024 pitches at a time, a scale for each stretch of them, and the code table that suits it best.
import { BOOKS } from './aaccodes.js';
import { BitWriter, breather } from './bits.js';
import { between, hiddenBelow, powerAt } from './hearing.js';
import { mdct } from './mdct.js';

const TILT = 0.25;
const N = 2048;
const HALF = N / 2;
export const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000];
const E96 = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 64, 72, 80, 88, 96, 108, 120, 132, 144, 156, 172, 188, 212, 240, 276, 320, 384, 448, 512, 576, 640, 704, 768, 832, 896, 960, 1024];
const E64 = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 64, 72, 80, 88, 100, 112, 124, 140, 156, 172, 192, 216, 240, 268, 304, 344, 384, 424, 464, 504, 544, 584, 624, 664, 704, 744, 784, 824, 864, 904, 944, 984, 1024];
const E32 = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 80, 88, 96, 108, 120, 132, 144, 160, 176, 196, 216, 240, 264, 292, 320, 352, 384, 416, 448, 480, 512, 544, 576, 608, 640, 672, 704, 736, 768, 800, 832, 864, 896, 928, 960, 992, 1024];
const E48 = [...E32.slice(0, -3), 1024];
const E24 = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 52, 60, 68, 76, 84, 92, 100, 108, 116, 124, 136, 148, 160, 172, 188, 204, 220, 240, 260, 284, 308, 336, 364, 396, 432, 468, 508, 552, 600, 652, 704, 768, 832, 896, 960, 1024];
const E16 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 100, 112, 124, 136, 148, 160, 172, 184, 196, 212, 228, 244, 260, 280, 300, 320, 344, 368, 396, 424, 456, 492, 532, 572, 616, 664, 716, 772, 832, 896, 960, 1024];
const E8 = [0, 12, 24, 36, 48, 60, 72, 84, 96, 108, 120, 132, 144, 156, 172, 188, 204, 220, 236, 252, 268, 288, 308, 328, 348, 372, 396, 420, 448, 476, 508, 544, 580, 620, 664, 712, 764, 820, 880, 944, 1024];
const EDGES = [E96, E96, E64, E48, E48, E32, E24, E24, E16, E16, E16, E8];
/** What each layout goes by, and its parts: one channel, a pair, or the low one. Number 0 says itself where they stand. */
const LAYOUTS = {
  MONO: [1, [[0]]], STEREO: [2, [[0, 1]]], SURROUND5: [5, [[2], [0, 1], [3, 4]]], SURROUND51: [6, [[2], [0, 1], [4, 5], ['low', 3]]],
  STEREO_LFE: [0, [[0, 1], ['low', 2]], [1, 0, 0]], SURROUND4: [0, [[0, 1], [2, 3]], [1, 0, 1]], SURROUND61: [0, [[2], [0, 1], [5, 6], [4], ['low', 3]], [2, 1, 1]], SURROUND71: [7, [[2], [0, 1], [6, 7], [4, 5], ['low', 3]]],
};
const codes = ([lens, list]) => ({ len: Uint8Array.from(lens, (c) => parseInt(c, 36)), code: Uint32Array.from(list.split(' '), (c) => parseInt(c, 36)) });
const TABLES = [null, ...Array.from({ length: 11 }, (_, i) => codes(BOOKS[i + 1]))];
const SCALE = codes(BOOKS.S);
// The farthest value a table holds, how many go together, and whether signs are in it.
const SHAPE = [null, [1, 4, true], [1, 4, true], [2, 4], [2, 4], [4, 2, true], [4, 2, true], [7, 2], [7, 2], [12, 2], [12, 2], [8191, 2]];

/** The code of the values from `i` on in a table, with its bits: calls put(code, bits) when given. */
function coded(q, i, table, put) {
  const [top, many, signed] = SHAPE[table];
  const side = signed ? 2 * top + 1 : table === 11 ? 17 : top + 1;
  let entry = 0;
  let signs = 0;
  let extra = 0;
  for (let k = 0; k < many; k++) { const v = q[i + k]; const a = v < 0 ? -v : v; entry = entry * side + (signed ? v + top : a > 16 ? 16 : a); if (!signed && v) signs++; if (table === 11 && a > 15) extra += 2 * Math.floor(Math.log2(a)) - 3; }
  const { len, code } = TABLES[table];
  if (put) {
    put(code[entry], len[entry]);
    if (!signed) for (let k = 0; k < many; k++) if (q[i + k]) put(q[i + k] < 0 ? 1 : 0, 1);
    if (table === 11) for (let k = 0; k < many; k++) { const a = Math.abs(q[i + k]); if (a < 16) continue; const n = Math.floor(Math.log2(a)); put(2 ** (n - 3) - 2, n - 3); put(a - 2 ** n, n); }
  }
  return len[entry] + signs + extra;
}

const POW43 = Float64Array.from({ length: 8192 }, (_, i) => i ** (4 / 3));
function quantizeBand(x, x34, from, to, scale, q) {
  const k = 2 ** (-0.1875 * (scale - 100));
  const back = 2 ** (0.25 * (scale - 100));
  let fault = 0;
  let top = 0;
  for (let i = from; i < to; i++) { const v = Math.min(8191, Math.floor(x34[i] * k + 0.4054)); const d = Math.abs(x[i]) - POW43[v] * back; fault += d * d; if (v > top) top = v; q[i] = x[i] < 0 ? -v : v; }
  return { fault, top };
}

/** Which table each stretch uses: changing it costs bits, so neighbours share one when it pays. */
function tablesFor(q, edges, bands, tops) {
  const limit = 31;
  let row = null;
  for (let b = 0; b < bands; b++) {
    const next = Array(12).fill(null);
    let cheapest = 0;
    if (row) for (let t = 1; t < 12; t++) if (row[t] && (!row[cheapest] || row[t].cost < row[cheapest].cost)) cheapest = t;
    for (let t = 0; t < 12; t++) {
      if (t ? SHAPE[t][0] < tops[b] : tops[b] > 0) continue;
      let bits = 0;
      if (t) for (let i = edges[b]; i < edges[b + 1]; i += SHAPE[t][1]) bits += coded(q, i, t);
      const stay = row?.[t] ? { cost: row[t].cost + bits + ((row[t].run + 1) % limit === 0 ? 5 : 0), run: row[t].run + 1, path: row[t] } : null;
      const turn = row ? { cost: row[cheapest].cost + bits + 9, run: 1, path: row[cheapest] } : { cost: bits + 9, run: 1, path: null };
      next[t] = { ...(stay && stay.cost <= turn.cost ? stay : turn), t };
    }
    row = next;
  }
  if (!row) return { tables: [], bits: 0 };
  let end = row.filter(Boolean).reduce((a, b) => (b.cost < a.cost ? b : a));
  const bits = end.cost;
  const tables = [];
  for (; end; end = end.path) tables.unshift(end.t);
  return { tables, bits };
}

/** One channel: scales and whole numbers with the fault of each stretch at `loose` times (in steps of the scale) what is hidden. */
function shape(c, edges, bands, loose) {
  const scales = c.fine.map((s) => Math.max(0, Math.min(255, s + loose)));
  const q = new Int32Array(HALF);
  const tops = [];
  for (let b = 0; b < bands; b++) {
    let { top } = quantizeBand(c.x, c.x34, edges[b], edges[b + 1], scales[b], q);
    while (top > 8190 && scales[b] < 255) { scales[b]++; ({ top } = quantizeBand(c.x, c.x34, edges[b], edges[b + 1], scales[b], q)); }
    tops.push(top);
  }
  const { tables, bits } = tablesFor(q, edges, bands, tops);
  let last = null;
  let total = bits;
  for (let b = 0; b < bands; b++) { if (!tables[b]) continue; if (last !== null) scales[b] = Math.max(last - 60, Math.min(last + 60, scales[b])); total += SCALE.len[scales[b] - (last ?? scales[b]) + 60]; last = scales[b]; }
  return { scales, q, tables, bits: total + 8 + 3, first: scales[tables.findIndex(Boolean)] ?? 100 };
}

function writeChannel(w, c, bands, edges, alone) {
  const put = (v, n) => w.put(v, n);
  put(c.first, 8);
  if (alone) { put(0, 4); put(bands, 6); put(0, 1); }
  for (let b = 0; b < bands;) { let e = b + 1; while (e < bands && c.tables[e] === c.tables[b]) e++; put(c.tables[b], 4); let n = e - b; for (; n >= 31; n -= 31) put(31, 5); put(n, 5); b = e; }
  let last = c.first;
  for (let b = 0; b < bands; b++) if (c.tables[b]) { const d = c.scales[b] - last + 60; put(SCALE.code[d], SCALE.len[d]); last = c.scales[b]; }
  put(0, 3);
  for (let b = 0; b < bands; b++) if (c.tables[b]) for (let i = edges[b]; i < edges[b + 1]; i += SHAPE[c.tables[b]][1]) coded(c.q, i, c.tables[b], put);
}

/** The frames of a sound: { setup (what a file around them says of them), frames: [{ bytes, samples }], head(frame) → its ADTS header }, or null when stopped. */
export async function encodeAAC({ rate, channels, layout = channels.length === 1 ? 'MONO' : 'STEREO' }, { bitrate = 192, ...how } = {}) {
  const which = AAC_RATES.indexOf(rate);
  const edges = EDGES[which];
  const [number, parts, places] = LAYOUTS[layout];
  const full = parts.reduce((n, p) => n + (p[0] === 'low' ? 0 : p.length), 0);
  const count = channels[0].length;
  const breathe = breather(how);
  const turn = mdct(N);
  const window = Float64Array.from({ length: N }, (_, i) => Math.sin((Math.PI * (i + 0.5)) / N));
  const kbits = Math.min(bitrate, (rate * 6 * full) / 1000 * 0.95);
  const each = kbits / full;
  const reach = Math.min(rate / 2, 20000, 5000 + each * 170);
  const wide = Math.max(1, edges.findIndex((e) => (e * rate) / N >= reach));
  const mean = (kbits * 1000 * HALF) / rate;
  let saved = 0;
  const frames = [];
  const describe = (w) => {
    // Where the channels stand, for layouts that have no number.
    const [front, side, back] = places;
    const normal = parts.filter((p) => p[0] !== 'low');
    w.put(0, 4); w.put(1, 2); w.put(which, 4); w.put(front, 4); w.put(side, 4); w.put(back, 4); w.put(parts.length - normal.length, 2); w.put(0, 3 + 4 + 3);
    const tags = { 1: 0, 2: 0 };
    for (const p of normal) { w.put(p.length - 1, 1); w.put(tags[p.length]++, 4); }
    if (normal.length < parts.length) w.put(0, 4);
    w.align(); w.put(0, 8);
  };
  for (let at = -HALF; at < count; at += HALF) {
    if (!(await breathe(at / count))) return null;
    const look = (x, low) => {
      const w = new Float64Array(N);
      for (let i = 0; i < N; i++) { const j = at + i; if (j >= 0 && j < count) w[i] = x[j] * window[i]; }
      const p = turn(w);
      for (let i = 0; i < HALF; i++) p[i] *= 65536;
      const hidden = hiddenBelow(powerAt(x, at + HALF), rate);
      const bands = low ? Math.max(1, edges.findIndex((e) => (e * rate) / N >= 120)) : wide;
      const may = []; const loud = [];
      for (let b = 0; b < bands; b++) { may.push(Math.max(1e-3, between(hidden, rate, (edges[b] * rate) / N, (edges[b + 1] * rate) / N) * 512 * 1024 * 65536 ** 2)); let e = 0; for (let i = edges[b]; i < edges[b + 1]; i++) e += p[i] * p[i]; loud.push(e); }
      // Loud stretches go a little before quiet ones, for when there are too few bits for all.
      const all = loud.reduce((a, e) => a + e, 1) / edges[bands];
      for (let b = 0; b < bands; b++) may[b] *= Math.min(8, Math.max(1 / 8, (all / Math.max(1, loud[b] / (edges[b + 1] - edges[b]))) ** TILT));
      return { x: p, may, loud, bands };
    };
    const ready = (c) => {
      c.x34 = Float64Array.from(c.x, (v) => Math.abs(v) ** 0.75);
      const q = new Int32Array(HALF);
      // The coarsest scale whose fault stays hidden, for each stretch.
      c.fine = c.may.map((m, b) => {
        if (c.loud[b] <= m) return 200;
        let [lo, hi] = [20, 200];
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (quantizeBand(c.x, c.x34, edges[b], edges[b + 1], mid, q).fault <= m) lo = mid; else hi = mid - 1; }
        return lo;
      });
      // A stretch that needs nothing follows its neighbours, so that it costs little should it be sent after all.
      for (let b = 0; b < c.fine.length; b++) if (c.fine[b] === 200) { const near = c.fine.slice(0, b).reverse().find((s) => s < 200) ?? c.fine.find((s) => s < 200) ?? 140; c.fine[b] = Math.max(near, Math.round(100 + 4 * Math.log2(Math.max(1, Math.sqrt(c.loud[b] / (edges[b + 1] - edges[b])))))); }
      return c;
    };
    const work = parts.map((p) => {
      const low = p[0] === 'low';
      const list = (low ? [p[1]] : p).map((i) => look(channels[i], low));
      if (list.length < 2) return { low, list: list.map(ready), mixed: null };
      const [l, r] = list;
      const mixed = l.may.map((m, b) => {
        const may = Math.min(m, r.may[b]);
        let [em, es] = [0, 0];
        for (let i = edges[b]; i < edges[b + 1]; i++) { em += ((l.x[i] + r.x[i]) / 2) ** 2; es += ((l.x[i] - r.x[i]) / 2) ** 2; }
        const bits = (e, h) => Math.log2(1 + e / h);
        if (bits(em, may / 2) + bits(es, may / 2) >= bits(l.loud[b], m) + bits(r.loud[b], r.may[b])) return false;
        for (let i = edges[b]; i < edges[b + 1]; i++) { const [a, c] = [l.x[i], r.x[i]]; l.x[i] = (a + c) / 2; r.x[i] = (a - c) / 2; }
        l.may[b] = r.may[b] = may / 2; l.loud[b] = em; r.loud[b] = es;
        return true;
      });
      return { low: false, list: list.map(ready), mixed };
    });
    // Bits left over are kept for frames with more to say, within what players hold.
    const fixed = 56 + 3 + 7 + (number ? 0 : 90) + work.reduce((s, p) => s + 7 + (p.mixed ? 14 + wide : 11 * p.list.length), 0);
    const need = (loose) => { let bits = fixed; for (const p of work) { p.out = p.list.map((c) => shape(c, edges, c.bands, loose)); for (const c of p.out) bits += c.bits; } return bits; };
    const most = Math.min(6144 * full - 100, mean + Math.max(0, saved) * 0.5);
    let [lo, hi] = [-60, 120];
    while (lo < hi) { const mid = (lo + hi) >> 1; if (need(mid) <= most) hi = mid; else lo = mid + 1; }
    need(lo);
    const w = new BitWriter(2048);
    if (!number) { w.put(5, 3); describe(w); }
    const tags = {};
    for (const p of work) {
      const id = p.low ? 3 : p.list.length - 1;
      tags[id] ??= 0;
      w.put(id, 3); w.put(tags[id]++, 4);
      if (p.mixed) { w.put(1, 1); w.put(0, 4); w.put(wide, 6); w.put(0, 1); const any = p.mixed.some(Boolean); w.put(any ? 1 : 0, 2); if (any) for (const m of p.mixed) w.put(m ? 1 : 0, 1); }
      p.out.forEach((c, i) => writeChannel(w, c, p.list[i].bands, edges, !p.mixed));
    }
    w.put(7, 3);
    const bytes = w.done();
    saved = Math.min(6144 * full * 0.7, saved + mean - bytes.length * 8 - 56);
    frames.push({ bytes, samples: HALF });
  }
  const setup = new BitWriter(64);
  setup.put(2, 5); setup.put(which, 4); setup.put(number, 4); setup.put(0, 3);
  if (!number) describe(setup);
  const head = ({ bytes }) => { const w = new BitWriter(16); w.put(0xfff1, 16); w.put(1, 2); w.put(which, 4); w.put(0, 1); w.put(number, 3); w.put(0, 4); w.put(bytes.length + 7, 13); w.put(0x7ff, 11); w.put(0, 2); return w.done(); };
  return { setup: setup.done(), frames, head };
}
