// Vorbis: 1024 pitches at a time over a floor that follows what is hidden. The code books are made for each file from a sample of it, so that common values take few bits.
import { LowBitWriter, breather } from './bits.js';
import { between, hiddenBelow, powerAt } from './hearing.js';
import { mdct } from './mdct.js';

const N = 2048;
const HALF = N / 2;
const WINDOW = Float64Array.from({ length: N }, (_, i) => Math.sin((Math.PI / 2) * Math.sin(((i + 0.5) / N) * Math.PI) ** 2));
const STEP = 0.0629609; // between two of the 256 heights of a floor, as powers of e
const HEIGHTS = Float64Array.from({ length: 256 }, (_, i) => Math.exp(STEP * (i - 255)));
/** Order of channels in the format, of those each layout has, and which go in pairs. */
const ORDERS = { MONO: [0], STEREO: [0, 1], STEREO_LFE: [0, 2, 1], SURROUND4: [0, 1, 2, 3], SURROUND5: [0, 2, 1, 3, 4], SURROUND51: [0, 2, 1, 4, 5, 3], SURROUND61: [0, 2, 1, 5, 6, 4, 3], SURROUND71: [0, 2, 1, 6, 7, 4, 5, 3] };
const PAIRED = { STEREO: [[0, 1]], STEREO_LFE: [[0, 2]], SURROUND4: [[0, 1], [2, 3]], SURROUND5: [[0, 2], [3, 4]], SURROUND51: [[0, 2], [3, 4]], SURROUND61: [[0, 2], [3, 4]], SURROUND71: [[0, 2], [3, 4], [5, 6]] };

// ─────────────── the floor: straight lines between posts
const SORTED = [4, 8, 12, 16, 20, 26, 32, 40, 48, 58, 70, 84, 100, 120, 144, 172, 206, 246, 294, 352, 420, 500, 600, 716, 850];
const POSTS = (() => { // the middle ones first, as each is foretold from those before it
  const out = [];
  let parts = [[0, SORTED.length]];
  while (parts.length) { const next = []; for (const [a, b] of parts) { if (a >= b) continue; const m = (a + b) >> 1; out.push(SORTED[m]); next.push([a, m], [m + 1, b]); } parts = next; }
  return [0, HALF, ...out];
})();
const PER_PART = 5;
const PARTS = (POSTS.length - 2) / PER_PART;
const NEAR = POSTS.map((x, i) => { let [lo, hi] = [0, 1]; for (let j = 0; j < i; j++) { if (POSTS[j] < x && POSTS[j] > POSTS[lo]) lo = j; if (POSTS[j] > x && POSTS[j] < POSTS[hi]) hi = j; } return [lo, hi]; });
const IN_ORDER = POSTS.map((_, i) => i).sort((a, b) => POSTS[a] - POSTS[b]);
const RANGE = 128;
const between2 = (x0, y0, x1, y1, x) => { const off = Math.floor((Math.abs(y1 - y0) * (x - x0)) / (x1 - x0)); return y1 < y0 ? y0 - off : y0 + off; };

/** Heights (0–127) at the posts as they are sent, and the height at every pitch that comes of them. */
function floorOf(heights) {
  const sent = [heights[0], heights[1]];
  const used = POSTS.map((_, i) => i < 2);
  for (let i = 2; i < POSTS.length; i++) {
    const [lo, hi] = NEAR[i];
    const guess = between2(POSTS[lo], heights[lo], POSTS[hi], heights[hi], POSTS[i]);
    const d = heights[i] - guess;
    const [above, below] = [RANGE - guess, guess];
    const room = Math.min(above, below);
    sent[i] = !d ? 0 : d > 0 ? (d < room ? 2 * d : d + below) : -d <= room ? -2 * d - 1 : -d + above - 1;
    if (d) used[i] = used[lo] = used[hi] = true;
  }
  const line = new Uint8Array(HALF);
  let [x0, y0] = [0, heights[0] * 2];
  for (const i of IN_ORDER.slice(1)) {
    if (!used[i]) continue;
    const [x1, y1] = [POSTS[i], heights[i] * 2];
    const base = Math.trunc((y1 - y0) / (x1 - x0));
    const ady = Math.abs(y1 - y0) - Math.abs(base) * (x1 - x0);
    const side = y1 < y0 ? base - 1 : base + 1;
    let [y, err] = [y0, 0];
    for (let x = x0; x < x1 && x < HALF; x++) { line[x] = Math.min(255, y); err += ady; if (err >= x1 - x0) { err -= x1 - x0; y += side; } else y += base; }
    [x0, y0] = [x1, y1];
  }
  return { sent, line };
}

// ─────────────── the rest: whole multiples of the floor, 32 at a time
const SIZE = 32;
/** The code books of values: how many at once, how far they go each way, and how far apart they are. */
const BOOKS = [{ dim: 4, reach: 1 }, { dim: 4, reach: 2 }, { dim: 2, reach: 4 }, { dim: 2, reach: 7 }, { dim: 2, reach: 15 }, { dim: 1, reach: 15, step: 31 }, { dim: 1, reach: 15, step: 961 }, { dim: 8, reach: 1 }];
/** The classes a part can be in: the books that make it up, one on top of the other, and the farthest value they hold. */
const CLASSES = [{ books: [], top: 0 }, { books: [7], top: 1, few: 5 }, { books: [0], top: 1 }, { books: [1], top: 2 }, { books: [2], top: 4 }, { books: [3], top: 7 }, { books: [4], top: 15 }, { books: [5, 4], top: 480 }, { books: [6, 5, 4], top: 14895 }];
const entriesOf = (b) => (2 * b.reach + 1) ** b.dim;

function classOf(v, from) {
  let [top, sum] = [0, 0];
  for (let i = from; i < from + SIZE; i++) { const a = v[i] < 0 ? -v[i] : v[i]; if (a > top) top = a; sum += a; }
  return CLASSES.findIndex((c) => c.top >= top && (!c.few || sum <= c.few));
}
/** Every code a part is made of, book by book: use(stage, book, entry). */
function codesOf(v, from, kind, use) {
  const rest = v.slice(from, from + SIZE);
  CLASSES[kind].books.forEach((k, stage) => {
    const { dim, reach, step = 1 } = BOOKS[k];
    const n = 2 * reach + 1;
    for (let i = 0; i < SIZE; i += dim) {
      let entry = 0;
      for (let j = dim - 1; j >= 0; j--) { const q = Math.max(-reach, Math.min(reach, Math.round(rest[i + j] / step))); rest[i + j] -= q * step; entry = entry * n + q + reach; }
      use(stage, k, entry);
    }
  });
}

// ─────────────── code books made to measure
/** How many bits each entry gets, from how often it came up; at most `limit`. */
function lengths(counts, limit = 24) {
  const n = counts.length;
  if (n === 1) return [1];
  for (let weigh = Float64Array.from(counts, (c) => c + 0.05); ; weigh = weigh.map((w) => w ** 0.8 + 0.01)) {
    const heap = [...weigh.keys()].sort((a, b) => weigh[a] - weigh[b]).map((i) => ({ w: weigh[i], i }));
    const joined = [];
    let [p, q] = [0, 0];
    const least = () => (q >= joined.length || (p < heap.length && heap[p].w <= joined[q].w) ? heap[p++] : joined[q++]);
    for (let k = 1; k < n; k++) { const [a, b] = [least(), least()]; joined.push({ w: a.w + b.w, a, b }); }
    const out = new Array(n);
    const walk = [[joined.at(-1), 0]];
    let most = 0;
    while (walk.length) { const [node, depth] = walk.pop(); if (node.a) walk.push([node.a, depth + 1], [node.b, depth + 1]); else { out[node.i] = depth; most = Math.max(most, depth); } }
    if (most <= limit) return out;
  }
}
/** The codes that go with the lengths, the first bit lowest: each entry in turn takes the first that is free. */
function codeWords(lens) {
  const marker = new Float64Array(33);
  return Uint32Array.from(lens, (len) => {
    let entry = marker[len];
    const code = entry;
    for (let j = len; j > 0; j--) { if (marker[j] % 2) { marker[j] = j === 1 ? marker[1] + 1 : marker[j - 1] * 2; break; } marker[j]++; }
    for (let j = len + 1; j < 33; j++) { if (Math.floor(marker[j] / 2) === entry) { entry = marker[j]; marker[j] = marker[j - 1] * 2; } else break; }
    let back = 0;
    for (let b = 0; b < len; b++) back = (back << 1) | (Math.floor(code / 2 ** b) & 1);
    return back >>> 0;
  });
}
const float32 = (v) => { if (!v) return 0; let m = Math.abs(v); let e = 788; while (m !== Math.floor(m)) { m *= 2; e--; } while (m >= 2 ** 21) { m /= 2; e++; } return (v < 0 ? 2 ** 31 : 0) + e * 2 ** 21 + m; };

/** A sound as Vorbis: { headers: [3 packets], packets: [{ bytes, granule, samples }], bitrate }, or null when stopped. */
export async function encodeVorbis({ rate, channels, layout = channels.length === 1 ? 'MONO' : 'STEREO' }, { bitrate = 192, ...how } = {}) {
  const list = (ORDERS[layout] ?? channels.map((_, i) => i)).map((i) => channels[i]);
  const pairs = PAIRED[layout] ?? [];
  const n = list.length;
  const count = channels[0].length;
  const breathe = breather(how);
  const turn = mdct(N);
  const many = Math.ceil(count / HALF) + 1;

  /** Pitches and what is hidden at the posts, of a channel in packet `k`. */
  const look = (x, k) => {
    const at = (k - 1) * HALF;
    const w = new Float64Array(N);
    let loud = 0;
    for (let i = 0; i < N; i++) { const j = at + i; if (j >= 0 && j < count) { w[i] = x[j] * WINDOW[i]; loud = Math.max(loud, Math.abs(x[j])); } }
    if (loud < 1e-6) return null;
    const p = turn(w);
    for (let i = 0; i < HALF; i++) p[i] *= 4 / N;
    const power = powerAt(x, at + HALF);
    const hidden = hiddenBelow(power, rate);
    // At each post the mean of what is hidden around it.
    const around = (i) => { const k_ = IN_ORDER.indexOf(i); const [a, b] = [k_ ? (POSTS[IN_ORDER[k_ - 1]] + POSTS[i]) / 2 : 0, k_ + 1 < IN_ORDER.length ? (POSTS[i] + POSTS[IN_ORDER[k_ + 1]]) / 2 : HALF]; const hz = rate / N; return Math.max(1e-14, between(hidden, rate, a * hz, Math.max(b, a + 1) * hz) / Math.max(1, b - a)); };
    return { p, may: POSTS.map((_, i) => around(i)) };
  };
  /** The floors and whole numbers of a packet at a quality: how far above what is hidden the faults may be. */
  const coarse = (seen, g) => {
    const floors = seen.map((c) => c && floorOf(c.may.map((m) => Math.max(0, Math.min(127, Math.round((Math.log(Math.sqrt(m * 12) * g) / STEP + 255) / 2))))));
    const v = seen.map((c, i) => { const out = new Int32Array(HALF); if (c) for (let k = 0; k < HALF; k++) { const r = c.p[k] / HEIGHTS[floors[i].line[k]]; const q = Math.round(r); out[k] = Math.abs(r) < 0.6 ? 0 : Math.max(-7000, Math.min(7000, q)); } return out; });
    for (const [a, b] of pairs) {
      // With one of a pair silent both floors are needed, as the two are mixed.
      for (let k = 0; k < HALF; k++) { const [l, r] = [v[a][k], v[b][k]]; if (Math.abs(l) > Math.abs(r)) { v[a][k] = l; v[b][k] = l > 0 ? l - r : r - l; } else { v[a][k] = r; v[b][k] = r > 0 ? l - r : r - l; } }
    }
    const mixed = new Int32Array(HALF * n);
    for (let c = 0; c < n; c++) for (let k = 0; k < HALF; k++) mixed[k * n + c] = v[c][k];
    const kinds = new Uint8Array((HALF * n) / SIZE);
    for (let p = 0; p < kinds.length; p++) kinds[p] = classOf(mixed, p * SIZE);
    return { floors, mixed, kinds, any: seen.some(Boolean) };
  };
  // Books: those of the floor's parts, the one of the classes, then those of the values.
  const K = CLASSES.length;
  const CLASS_BOOK = PARTS;
  const sizes = [...Array(PARTS).fill(RANGE), K * K, ...BOOKS.map(entriesOf)];
  const tell = ({ floors, mixed, kinds, any }, use, raw) => {
    for (const f of floors) { raw(f ? 1 : 0, 1); if (!f) continue; raw(f.sent[0], 7); raw(f.sent[1], 7); for (let p = 0; p < PARTS; p++) for (let i = 0; i < PER_PART; i++) use(p, f.sent[2 + p * PER_PART + i]); }
    if (!any) return;
    for (let stage = 0; stage < 3; stage++) for (let p = 0; p < kinds.length; p += 2) {
      if (!stage) use(CLASS_BOOK, kinds[p] * K + (kinds[p + 1] ?? 0));
      for (let q = p; q < Math.min(kinds.length, p + 2); q++) if (CLASSES[kinds[q]].books.length > stage) codesOf(mixed, q * SIZE, kinds[q], (s, k, entry) => { if (s === stage) use(CLASS_BOOK + 1 + k, entry); });
    }
  };

  // The quality that comes out at the bitrate asked for, and the books for it, from parts all over the sound.
  const sample = [];
  const steps = Math.min(many, 160);
  for (let i = 0; i < steps; i++) { if (!(await breathe((0.15 * i) / steps))) return null; const k = Math.floor(((i + 0.5) * many) / steps); sample.push(list.map((x) => look(x, k))); }
  const tryOut = (g) => {
    const counts = sizes.map((s) => new Float64Array(s));
    let plain = 0;
    for (const seen of sample) tell(coarse(seen, g), (b, e) => { counts[b][e]++; }, (_, bits) => { plain += bits; });
    const lens = counts.map((c) => lengths(c));
    const bits = counts.reduce((sum, c, b) => sum + c.reduce((a, x, e) => a + x * lens[b][e], 0), plain + 16 * sample.length) / sample.length;
    return { lens, bits };
  };
  const want = (bitrate * 1000 * HALF) / rate;
  let [lo, hi] = [-5, 7]; // powers of two
  let books = null;
  for (let i = 0; i < 9; i++) { const g = (lo + hi) / 2; const got = tryOut(2 ** g); if (!(await breathe(0.15 + 0.015 * i))) return null; if (got.bits > want) lo = g; else { hi = g; books = got; } }
  const quality = 2 ** hi;
  books ??= tryOut(quality);
  const words = books.lens.map(codeWords);

  const head = (type) => { const w = new LowBitWriter(1 << 14); w.put(type, 8); w.text('vorbis'); return w; };
  const first = head(1);
  first.put(0, 32); first.put(n, 8); first.put(rate, 32); first.put(0, 32); first.put(Math.round(bitrate * 1000), 32); first.put(0, 32); first.put(8, 4); first.put(11, 4); first.put(1, 8);
  const second = head(3);
  second.put(0, 32); second.put(0, 32); second.put(1, 8);
  const setup = head(5);
  setup.put(sizes.length - 1, 8);
  sizes.forEach((size, b) => {
    const values = BOOKS[b - CLASS_BOOK - 1];
    setup.put(0x564342, 24); setup.put(values?.dim ?? (b === CLASS_BOOK ? 2 : 1), 16); setup.put(size, 24); setup.put(0, 2);
    for (const len of books.lens[b]) setup.put(len - 1, 5);
    setup.put(values ? 1 : 0, 4);
    if (values) { const { reach, step = 1 } = values; const bits = Math.ceil(Math.log2(2 * reach + 1)); setup.put(float32(-reach * step), 32); setup.put(float32(step), 32); setup.put(bits - 1, 4); setup.put(0, 1); for (let i = 0; i <= 2 * reach; i++) setup.put(i, bits); }
  });
  setup.put(0, 6); setup.put(0, 16);
  setup.put(0, 6); setup.put(1, 16); setup.put(PARTS, 5);
  for (let p = 0; p < PARTS; p++) setup.put(p, 4);
  for (let p = 0; p < PARTS; p++) { setup.put(PER_PART - 1, 3); setup.put(0, 2); setup.put(p + 1, 8); }
  setup.put(1, 2); setup.put(10, 4);
  for (const x of POSTS.slice(2)) setup.put(x, 10);
  setup.put(0, 6); setup.put(2, 16); setup.put(0, 24); setup.put(HALF * n, 24); setup.put(SIZE - 1, 24); setup.put(K - 1, 6); setup.put(CLASS_BOOK, 8);
  for (const c of CLASSES) { setup.put((1 << c.books.length) - 1, 3); setup.put(0, 1); }
  for (const c of CLASSES) for (const k of c.books) setup.put(CLASS_BOOK + 1 + k, 8);
  setup.put(0, 6); setup.put(0, 16); setup.put(0, 1);
  setup.put(pairs.length ? 1 : 0, 1);
  if (pairs.length) { const bits = Math.ceil(Math.log2(n)); setup.put(pairs.length - 1, 8); for (const [a, b] of pairs) { setup.put(a, bits); setup.put(b, bits); } }
  setup.put(0, 2); setup.put(0, 24);
  setup.put(0, 6); setup.put(1, 1); setup.put(0, 16); setup.put(0, 16); setup.put(0, 8);
  setup.put(1, 1);

  const packets = [];
  for (let k = 0; k < many; k++) {
    if (!(await breathe(0.3 + (0.7 * k) / many))) return null;
    const w = new LowBitWriter(2048);
    w.put(0, 1); w.put(3, 2);
    tell(coarse(list.map((x) => look(x, k)), quality), (b, e) => w.put(words[b][e], books.lens[b][e]), (v, bits) => w.put(v, bits));
    packets.push({ bytes: w.done(), granule: Math.min(count, k * HALF), samples: k ? HALF : 0 });
  }
  return { headers: [first, second, setup].map((w) => w.done()), packets };
}
