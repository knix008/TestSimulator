// OpenEXR pictures: every part, layer and named channel as numbers, with the header's own notes. Scan lines and tiles, all codecs; the largest size of a picture with several.
import { inflateZlib } from './inflate.js';

// ─────────────── sixteen-bit numbers
const HALF = (() => {
  const t = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) {
    const e = (i >> 10) & 31; const m = i & 1023; const s = i & 0x8000 ? -1 : 1;
    t[i] = e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15);
  }
  return t;
})();
const CODECS = ['NONE', 'RLE', 'ZIPS', 'ZIP', 'PIZ', 'PXR24', 'B44', 'B44A', 'DWAA', 'DWAB'];
const ROWS = [1, 1, 1, 16, 32, 16, 32, 32, 32, 256];
const TYPES = ['UINT', 'HALF', 'FLOAT'];
const SIZES = [4, 2, 4];

// ─────────────── the header
class Reader {
  constructor(bytes, at = 0) { this.b = bytes; this.v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); this.at = at; }
  u8() { return this.b[this.at++]; }
  u16() { this.at += 2; return this.v.getUint16(this.at - 2, true); }
  i32() { this.at += 4; return this.v.getInt32(this.at - 4, true); }
  u32() { this.at += 4; return this.v.getUint32(this.at - 4, true); }
  f32() { this.at += 4; return this.v.getFloat32(this.at - 4, true); }
  f64() { this.at += 8; return this.v.getFloat64(this.at - 8, true); }
  u64() { const low = this.u32(); return low + this.u32() * 2 ** 32; }
  name() { let e = this.at; while (e < this.b.length && this.b[e]) e++; const s = text(this.b.subarray(this.at, e)); this.at = e + 1; return s; }
  take(n) { const s = this.b.subarray(this.at, this.at + n); this.at += n; return s; }
}
const text = (bytes) => new TextDecoder().decode(bytes);
const many = (n, read) => Array.from({ length: n }, read);
const VALUES = {
  string: (r, n) => text(r.take(n)),
  stringvector: (r, n) => { const end = r.at + n; const out = []; while (r.at < end) out.push(text(r.take(r.i32()))); return out; },
  int: (r) => r.i32(), float: (r) => r.f32(), double: (r) => r.f64(),
  box2i: (r) => many(4, () => r.i32()), box2f: (r) => many(4, () => r.f32()),
  v2i: (r) => many(2, () => r.i32()), v2f: (r) => many(2, () => r.f32()), v2d: (r) => many(2, () => r.f64()),
  v3i: (r) => many(3, () => r.i32()), v3f: (r) => many(3, () => r.f32()), v3d: (r) => many(3, () => r.f64()),
  m33f: (r) => many(9, () => r.f32()), m33d: (r) => many(9, () => r.f64()), m44f: (r) => many(16, () => r.f32()), m44d: (r) => many(16, () => r.f64()),
  chromaticities: (r) => many(8, () => r.f32()), rational: (r) => [r.i32(), r.u32()], timecode: (r) => [r.u32(), r.u32()], keycode: (r) => many(7, () => r.i32()),
  compression: (r) => r.u8(), lineOrder: (r) => ['INCREASING', 'DECREASING', 'RANDOM'][r.u8()] ?? 'RANDOM', envmap: (r) => (r.u8() ? 'CUBE' : 'LATLONG'),
  tiledesc: (r) => { const [width, height, mode] = [r.u32(), r.u32(), r.u8()]; return { width, height, levels: ['ONE', 'MIPMAP', 'RIPMAP'][mode & 15] ?? 'ONE', up: mode >> 4 === 1 }; },
  chlist: (r, n) => { const end = r.at + n; const out = []; while (r.at < end - 1) { const name = r.name(); const type = r.i32(); const pLinear = r.u8(); r.at += 3; out.push({ name, type, pLinear: !!pLinear, xs: r.i32(), ys: r.i32() }); } return out; },
};
function header(r) {
  const attributes = {}; const types = {};
  for (let name = r.name(); name; name = r.name()) {
    const type = r.name(); const size = r.u32(); const at = r.at;
    if (at + size > r.b.length) throw new Error('The OpenEXR file ends in its header');
    attributes[name] = VALUES[type] ? VALUES[type](r, size) : r.b.slice(at, at + size); types[name] = type; r.at = at + size;
  }
  return { attributes, types };
}
/** How many lines from `from` on, `n` long, are held of a channel kept for every `step`-th only. */
const held = (from, n, step) => Math.floor((from + n - 1) / step) - Math.floor((from - 1) / step);

// ─────────────── the codecs: the bytes of one block, line by line and channel after channel
const unfold = (d) => {
  for (let i = 1; i < d.length; i++) d[i] = d[i - 1] + d[i] - 128;
  const out = new Uint8Array(d.length); const half = (d.length + 1) >> 1;
  for (let i = 0; i < d.length; i++) out[i] = d[i & 1 ? half + (i >> 1) : i >> 1];
  return out;
};
function runs(src, size) {
  const out = new Uint8Array(size); let o = 0;
  for (let i = 0; i < src.length && o < size;) { const n = (src[i++] << 24) >> 24; if (n < 0) { for (let k = 0; k < -n; k++) out[o++] = src[i++]; } else { out.fill(src[i++], o, o + n + 1); o += n + 1; } }
  return out;
}
/** Sixteen-bit words packed by how often each is used. */
function words(src, count) {
  const r = new Reader(src); const least = r.u32(); const most = r.u32(); r.at += 4; const bits = r.u32(); r.at += 4;
  if (least > 65536 || most > 65536) throw new Error('An OpenEXR block is damaged');
  let hold = 0; let have = 0; let at = r.at;
  const get = (n) => { while (have < n) { hold = ((hold << 8) | (src[at++] ?? 0)) & 0x3fffffff; have += 8; } have -= n; return (hold >> have) & ((1 << n) - 1); };
  const length = new Uint8Array(65537);
  for (let i = least; i <= most; i++) { const l = get(6); if (l === 63) i += get(8) + 5; else if (l >= 59) i += l - 58; else length[i] = l; }
  // Codes of one length follow each other; the longest lengths start at nought.
  const per = new Float64Array(60); for (let i = least; i <= most; i++) per[length[i]]++;
  const first = new Float64Array(60); const start = new Int32Array(60); let code = 0;
  for (let l = 58; l > 0; l--) { first[l] = code; code = Math.floor((code + per[l]) / 2); }
  const order = []; for (let l = 1; l < 59; l++) { start[l] = order.length; if (per[l]) for (let i = least; i <= most; i++) if (length[i] === l) order.push(i); }
  const QUICK = 12; const quick = new Int32Array(1 << QUICK).fill(-1);
  for (let l = 1; l <= QUICK; l++) for (let k = 0; k < per[l]; k++) { const c = (first[l] + k) << (QUICK - l); for (let j = 0; j < 1 << (QUICK - l); j++) quick[c + j] = (start[l] + k) * 64 + l; }
  const out = new Uint16Array(count); let o = 0; let bit = at * 8; const end = bit + bits;
  const peek = (b, n) => { const i = b >> 3; const w = ((src[i] ?? 0) << 16) | ((src[i + 1] ?? 0) << 8) | (src[i + 2] ?? 0); return (w >> (24 - (b & 7) - n)) & ((1 << n) - 1); };
  while (bit < end && o < count) {
    const q = quick[peek(bit, QUICK)]; let word;
    if (q >= 0) { word = order[q >> 6]; bit += q & 63; } else {
      let l = QUICK; let c = peek(bit, QUICK); let k;
      do { c = c * 2 + peek(bit + l, 1); l++; if (l > 58) throw new Error('An OpenEXR block is damaged'); k = c - first[l]; } while (!(k >= 0 && k < per[l]));
      word = order[start[l] + k]; bit += l;
    }
    if (word === most) { const n = peek(bit, 8); bit += 8; const v = out[o - 1]; for (let k = 0; k < n && o < count; k++) out[o++] = v; } else out[o++] = word;
  }
  return out;
}
/** The sums and differences of pairs taken back, from the coarsest to the finest, along both ways. */
function waves(d, from, nx, ox, ny, oy, most) {
  const near = most < 1 << 14;
  const pair = (i, j) => {
    const [l, h] = [d[i], d[j]];
    if (near) { const hi = (h << 16) >> 16; const a = ((l << 16) >> 16) + (hi & 1) + (hi >> 1); d[i] = a; d[j] = a - hi; } else { const b = (l - (h >> 1)) & 65535; d[i] = (h + b - 32768) & 65535; d[j] = b; }
  };
  let step = 1; while (step * 2 <= Math.min(nx, ny)) step *= 2;
  for (let p = step >> 1; p >= 1; p >>= 1) {
    const two = p * 2; let y = 0;
    for (; y + two <= ny; y += two) {
      let x = 0; const at = from + y * oy;
      for (; x + two <= nx; x += two) { const i = at + x * ox; pair(i, i + p * oy); pair(i + p * ox, i + p * ox + p * oy); pair(i, i + p * ox); pair(i + p * oy, i + p * oy + p * ox); }
      if (nx & p) { const i = at + x * ox; pair(i, i + p * oy); }
    }
    if (ny & p) for (let x = 0; x + two <= nx; x += two) { const i = from + y * oy + x * ox; pair(i, i + p * ox); }
  }
}
function piz(src, size, block) {
  const r = new Reader(src); const least = r.u16(); const most = r.u16();
  const table = new Uint16Array(65536); let n = 1;
  if (least <= most) for (let i = least; i <= most; i++) { const b = r.u8(); for (let k = 0; k < 8; k++) if (b & (1 << k) && (i || k)) table[n++] = i * 8 + k; }
  const length = r.i32(); const d = words(r.take(length), size >> 1);
  let at = 0; const starts = [];
  for (const c of block.channels) { const w = SIZES[c.type] >> 1; starts.push(at); for (let k = 0; k < w; k++) waves(d, at + k, c.w, w, c.h, c.w * w, n - 1); at += c.w * c.h * w; }
  for (let i = 0; i < d.length; i++) d[i] = table[d[i]];
  const out = new Uint16Array(size >> 1); let o = 0;
  lines(block, (c, i) => { const len = c.w * (SIZES[c.type] >> 1); out.set(d.subarray(starts[i], starts[i] + len), o); starts[i] += len; o += len; });
  return new Uint8Array(out.buffer);
}
/** Every line of every channel of a block, in the order they are kept in. */
function lines(block, each) { for (let y = 0; y < block.h; y++) block.channels.forEach((c, i) => { if ((block.y + y) % c.ys === 0) each(c, i, (block.y + y) / c.ys - Math.ceil(block.y / c.ys)); }); }
function pxr(src, size, block) {
  const d = inflateZlib(src); const out = new Uint8Array(size); const v = new DataView(out.buffer); let i = 0; let o = 0;
  lines(block, (c) => {
    const n = c.w; let x = 0; const planes = [4, 2, 3][c.type];
    for (let k = 0; k < n; k++, o += SIZES[c.type]) { let w = 0; for (let p = 0; p < planes; p++) w = (w << 8) | d[i + p * n + k]; if (planes === 3) w <<= 8; x = (x + w) | 0; if (c.type === 1) v.setUint16(o, x & 65535, true); else v.setInt32(o, x, true); }
    i += planes * n;
  });
  return out;
}
function b44(src, size, block) {
  const out = new Uint8Array(size); const v = new DataView(out.buffer);
  const row = block.channels.map(() => []); let o = 0; lines(block, (c, i) => { row[i].push(o); o += c.w * SIZES[c.type]; });
  let at = 0; const s = new Uint16Array(16);
  block.channels.forEach((c, i) => {
    if (c.type !== 1) { for (const r of row[i]) { out.set(src.subarray(at, at + c.w * 4), r); at += c.w * 4; } return; }
    for (let y = 0; y < c.h; y += 4) for (let x = 0; x < c.w; x += 4) {
      const b = src.subarray(at, at + 14); s[0] = (b[0] << 8) | b[1];
      if (b[2] >= 13 << 2) { s.fill(s[0]); at += 3; } else {
        const shift = b[2] >> 2; const bias = 32 << shift; at += 14;
        // Twelve more bits follow: steps of six bits, down the first column and then across the rows.
        const step = (k) => { const p = 22 + k * 6; const j = p >> 3; return ((((b[j] << 8) | (b[j + 1] ?? 0)) >> (10 - (p & 7))) & 63) << shift; };
        let k = 0; for (let j = 4; j < 16; j += 4) s[j] = s[j - 4] + step(k++) - bias;
        for (let q = 1; q < 4; q++) for (let j = 0; j < 16; j += 4) s[j + q] = s[j + q - 1] + step(k++) - bias;
      }
      for (let j = 0; j < 4 && y + j < c.h; j++) for (let q = 0; q < 4 && x + q < c.w; q++) { let w = s[j * 4 + q]; w = w & 0x8000 ? w & 0x7fff : ~w & 65535; if (c.pLinear) w = toHalf(w >= 0x8000 ? 0 : 8 * Math.log(HALF[w])); v.setUint16(row[i][y + j] + (x + q) * 2, w, true); }
    }
  });
  return out;
}
function toHalf(x) {
  if (!(x === x)) return 0x7e00; const s = x < 0 ? 0x8000 : 0; const a = Math.abs(x);
  if (a >= 65520) return s | (a === Infinity ? 0x7c00 : 0x7bff);
  if (a < 2 ** -14) return s | Math.round(a * 2 ** 24);
  const e = Math.floor(Math.log2(a)); return s | Math.round((a / 2 ** e + e + 14) * 1024);
}

const ZIG = (() => { const out = []; for (let d = 0; d < 15; d++) for (let k = 0; k <= d; k++) { const [a, b] = d & 1 ? [k, d - k] : [d - k, k]; if (a < 8 && b < 8) out.push(a * 8 + b); } return out; })();
// The format is fixed with a π of five places.
const COS = Float64Array.from({ length: 64 }, (_, i) => {
  const [x, u] = [i >> 3, i & 7]; let k = u ? ((2 * x + 1) * u) % 32 : 4; if (k > 16) k = 32 - k;
  return 0.5 * (k > 8 ? -1 : 1) * (k === 8 ? 0 : Math.cos(((k > 8 ? 16 - k : k) * 3.14159) / 16));
});
const between = new Float64Array(64);
function flat(d) {
  for (let r = 0; r < 8; r++) for (let x = 0; x < 8; x++) { let s = 0; for (let u = 0; u < 8; u++) s += d[r * 8 + u] * COS[x * 8 + u]; between[r * 8 + x] = s; }
  for (let c = 0; c < 8; c++) for (let y = 0; y < 8; y++) { let s = 0; for (let u = 0; u < 8; u++) s += between[u * 8 + c] * COS[y * 8 + u]; d[y * 8 + c] = s; }
}
const seen = (x) => { const a = Math.abs(x); return Math.sign(x) * (a <= 1 ? a ** 2.2 : Math.pow(2.7182818, 2.2) ** (a - 1)); };
function dwa(src, size, block) {
  const r = new Reader(src);
  const [version, plainSize, plainPacked, acPacked, dcPacked, rlePacked, rleSize, rleRaw, acCount, dcCount, acCodec] = many(11, () => r.u64());
  let rules;
  if (version >= 2) { const end = r.at + r.u16(); rules = []; while (r.at < end) { const suffix = r.name(); const b = r.u8(); rules.push({ suffix, way: (b >> 2) & 3, part: (b >> 4) - 1, any: !!(b & 2), type: r.u8() }); } } else {
    const dct = (suffix, part) => [1, 2].map((type) => ({ suffix, way: 1, part, type, any: true }));
    rules = [...dct('r', 0), ...dct('red', 0), ...dct('g', 1), ...dct('grn', 1), ...dct('green', 1), ...dct('b', 2), ...dct('blu', 2), ...dct('blue', 2), ...dct('y', -1), ...dct('by', -1), ...dct('ry', -1), ...[0, 1, 2].map((type) => ({ suffix: 'a', way: 2, part: -1, type, any: true }))];
  }
  const plain = plainPacked ? inflateZlib(r.take(plainPacked), plainSize) : null;
  const packed = r.take(acPacked); const ac = !acCount ? new Uint16Array(0) : acCodec ? new Uint16Array(inflateZlib(packed).slice(0, acCount * 2).buffer) : words(packed, acCount);
  const dc = dcCount ? new Uint16Array(unfold(inflateZlib(r.take(dcPacked), dcCount * 2)).buffer) : null;
  const bytes = rleRaw ? runs(inflateZlib(r.take(rlePacked), rleSize), rleRaw) : null;
  const sets = new Map(); const state = block.channels.map((c, i) => {
    const dot = c.name.lastIndexOf('.'); const [prefix, suffix] = [c.name.slice(0, dot + 1), c.name.slice(dot + 1)];
    const rule = rules.find((x) => x.type === c.type && (x.any ? x.suffix.toLowerCase() === suffix.toLowerCase() : x.suffix === suffix));
    if (rule && rule.part >= 0) { if (!sets.has(prefix)) sets.set(prefix, []); sets.get(prefix)[rule.part] = i; }
    return { c, way: rule?.way ?? 0, data: null };
  });
  const groups = []; const used = new Set();
  for (const set of sets.values()) { const [a, b, c] = set; if ([a, b, c].some((x) => x === undefined)) continue; const size3 = (x) => `${state[x].c.w},${state[x].c.h}`; if (size3(a) !== size3(b) || size3(a) !== size3(c)) continue; groups.push([a, b, c]); used.add(a).add(b).add(c); }
  state.forEach((s, i) => { if (s.way === 1 && !used.has(i)) groups.push([i]); });
  let [acAt, dcAt] = [0, 0];
  for (const group of groups) {
    const { w, h } = state[group[0]].c; const [bx, by] = [Math.ceil(w / 8), Math.ceil(h / 8)];
    for (const i of group) state[i].data = new Float32Array(w * h);
    const part = group.map(() => new Float64Array(64)); const start = group.map((_, k) => dcAt + k * bx * by); dcAt += group.length * bx * by;
    for (let y = 0, n = 0; y < by; y++) for (let x = 0; x < bx; x++, n++) {
      group.forEach((_, k) => {
        const d = part[k].fill(0); d[0] = HALF[dc[start[k] + n]];
        for (let j = 1; j < 64;) { const a = ac[acAt++]; if (a === 0xff00 || a === undefined) break; if (a >> 8 === 255) j += a & 255; else d[ZIG[j++]] = HALF[a]; }
        flat(d);
      });
      if (group.length === 3) { const [Y, B, R] = part; for (let j = 0; j < 64; j++) { const [l, b, q] = [Y[j], B[j], R[j]]; Y[j] = l + 1.5747 * q; B[j] = l - 0.1873 * b - 0.4682 * q; R[j] = l + 1.8556 * b; } }
      group.forEach((i, k) => { const { data, c } = state[i]; for (let j = 0; j < 8 && y * 8 + j < h; j++) for (let q = 0; q < 8 && x * 8 + q < w; q++) { const z = part[k][j * 8 + q]; data[(y * 8 + j) * w + x * 8 + q] = HALF[c.pLinear ? toHalf(z) : toHalf(seen(HALF[toHalf(z)]))]; } });
    }
  }
  const out = new Uint8Array(size); const v = new DataView(out.buffer); let o = 0;
  let [rleAt, plainAt] = [0, 0];
  for (const s of state) { const n = s.c.w * s.c.h * SIZES[s.c.type]; if (s.way === 2) { s.at = rleAt; rleAt += n; } else if (s.way === 0) { s.at = plainAt; plainAt += n; } }
  lines(block, (c, i, y) => {
    const s = state[i]; const b = SIZES[c.type]; const n = c.w * b;
    if (s.data) for (let x = 0; x < c.w; x++) { const z = s.data[y * c.w + x]; if (c.type === 1) v.setUint16(o + x * 2, toHalf(z), true); else if (c.type === 2) v.setFloat32(o + x * 4, z, true); else v.setUint32(o + x * 4, z, true); }
    else if (s.way === 2) for (let x = 0; x < c.w; x++) for (let k = 0; k < b; k++) out[o + x * b + k] = bytes[s.at + k * c.w * c.h + y * c.w + x];
    else out.set(plain.subarray(s.at + y * n, s.at + (y + 1) * n), o);
    o += n;
  });
  return out;
}
function unpack(codec, src, size, block) {
  if (codec === 0 || src.length === size) return src;
  if (codec === 1) return unfold(runs(src, size));
  if (codec === 2 || codec === 3) return unfold(inflateZlib(src, size));
  if (codec === 4) return piz(src, size, block);
  if (codec === 5) return pxr(src, size, block);
  if (codec === 6 || codec === 7) return b44(src, size, block);
  if (codec === 8 || codec === 9) return dwa(src, size, block);
  throw new Error(`This OpenEXR file is packed in a way that is not known (${codec})`);
}

// ─────────────── the whole file
export const isExr = (b) => b[0] === 0x76 && b[1] === 0x2f && b[2] === 0x31 && b[3] === 1;
const levels = (n, up) => { const l = Math.log2(n); return (up ? Math.ceil(l) : Math.floor(l)) + 1; };
const atLevel = (n, l, up) => Math.max(1, up ? Math.ceil(n / 2 ** l) : Math.floor(n / 2 ** l));
function tileCount({ width, height, tiles }) {
  const at = (x, y) => Math.ceil(atLevel(width, x, tiles.up) / tiles.width) * Math.ceil(atLevel(height, y, tiles.up) / tiles.height); let n = 0;
  if (tiles.levels === 'ONE') return at(0, 0);
  if (tiles.levels === 'MIPMAP') { for (let l = 0; l < levels(Math.max(width, height), tiles.up); l++) n += at(l, l); return n; }
  for (let y = 0; y < levels(height, tiles.up); y++) for (let x = 0; x < levels(width, tiles.up); x++) n += at(x, y);
  return n;
}
/**
 * An OpenEXR file: { parts, layers, views, attributes }.
 * A part: { name, view, codec, width, height, dataWindow, displayWindow, attributes, channels: [{ name, type, data }] }; `data` holds a number for each pixel, the top line first.
 * A layer (one pass of a view layer): { layer, pass, view, part, width, height, channels: { R, G, B, A | X, Y, Z | V … } }. Plain RGBA has the names ''.
 * Samples of more than one depth (deep pictures) are not read: such a part has `deep: true` and no channels.
 */
export function readExr(bytes, { only = null } = {}) {
  const r = new Reader(bytes); if (!isExr(bytes)) throw new Error('This is not an OpenEXR file');
  r.at = 4; const flags = r.u32(); const several = !!(flags & 0x1000);
  const heads = []; if (several) while (bytes[r.at]) heads.push(header(r)); else heads.push(header(r));
  if (several) r.at++;
  const parts = heads.map(({ attributes: a }, number) => {
    const [x0, y0, x1, y1] = a.dataWindow; const deep = (a.type ?? '').startsWith('deep') || (!several && !!(flags & 0x800));
    const tiles = a.type ? (a.type === 'tiledimage' ? a.tiles : null) : flags & 0x200 ? a.tiles : null;
    const part = { number, name: a.name ?? '', view: a.view ?? '', codec: CODECS[a.compression] ?? `${a.compression}`, width: x1 - x0 + 1, height: y1 - y0 + 1, dataWindow: a.dataWindow, displayWindow: a.displayWindow, attributes: a, tiles, deep, channels: [] };
    if (!deep) part.channels = a.channels.map((c) => ({ name: c.name, type: TYPES[c.type], data: !only || only(c.name) ? new Float32Array(part.width * part.height) : null, c }));
    part.rows = ROWS[a.compression]; part.chunks = a.chunkCount ?? (tiles ? tileCount(part) : Math.ceil(part.height / part.rows)); part.codecNumber = a.compression;
    return part;
  });
  const places = parts.map((p) => many(p.chunks, () => r.u64()));
  parts.forEach((part, n) => {
    if (part.deep) return;
    if (part.channels.every((c) => !c.data)) { part.channels.forEach((c) => { delete c.c; }); return; }
    const [x0, y0] = part.dataWindow; const list = part.channels.map((c) => c.c);
    let next = null;
    for (const place of places[n]) {
      // A file that was cut off in the writing has no places; its blocks still follow each other.
      r.at = place || next || 0; if (!r.at || r.at + 8 > bytes.length) continue;
      if (several) r.at += 4;
      let x = 0; let y; let w = part.width; let h;
      if (part.tiles) { const [tx, ty, lx, ly] = many(4, () => r.i32()); if (lx || ly) continue; x = tx * part.tiles.width; y = ty * part.tiles.height; w = Math.min(part.tiles.width, part.width - x); h = Math.min(part.tiles.height, part.height - y); } else { y = r.i32() - y0; h = Math.min(part.rows, part.height - y); }
      const src = r.take(r.i32()); next = r.at; if (y < 0 || h <= 0 || w <= 0) continue;
      const block = { y: y + y0, h, channels: list.map((c) => ({ ...c, w: held(x + x0, w, c.xs), h: held(y + y0, h, c.ys) })) };
      const size = block.channels.reduce((s, c) => s + c.w * c.h * SIZES[c.type], 0);
      const plain = unpack(part.codecNumber, src, size, block); const v = new DataView(plain.buffer, plain.byteOffset, plain.byteLength); let o = 0;
      for (let row = 0; row < h; row++) block.channels.forEach((c, i) => {
        if ((block.y + row) % c.ys !== 0) return;
        const to = part.channels[i].data; const b = SIZES[c.type]; if (!to) { o += c.w * b; return; }
        const first = Math.ceil((x + x0) / c.xs) * c.xs - x0;
        for (let k = 0; k < c.w; k++, o += b) {
          const z = c.type === 1 ? HALF[v.getUint16(o, true)] : c.type === 2 ? v.getFloat32(o, true) : v.getUint32(o, true);
          if (c.xs === 1 && c.ys === 1) to[(y + row) * part.width + first + k] = z;
          else for (let q = 0; q < c.ys && y + row + q < part.height; q++) for (let j = 0; j < c.xs && first + k * c.xs + j < part.width; j++) to[(y + row + q) * part.width + first + k * c.xs + j] = z;
        }
      });
    }
    part.channels.forEach((c) => { delete c.c; });
  });
  const views = parts.flatMap((p) => p.attributes.multiView ?? (p.view ? [p.view] : [])).filter((v, i, l) => l.indexOf(v) === i);
  return { parts, views, attributes: parts[0].attributes, layers: layersOf(parts, views) };
}
/** "View layer.Pass.view.R" → its names. */
export function channelNames(name, views = []) {
  const bits = name.split('.'); const channel = bits.pop(); let view = '';
  if (bits.length && views.includes(bits.at(-1))) view = bits.pop();
  const pass = bits.pop() ?? ''; return { layer: bits.join('.'), pass, view, channel };
}
function layersOf(parts, views) {
  const out = new Map();
  for (const part of parts) for (const c of part.channels) {
    const n = channelNames(c.name, views); const view = n.view || part.view || (views.length && !part.view ? views[0] : '');
    const key = [part.number, n.layer, n.pass, view].join('\0');
    if (!out.has(key)) out.set(key, { layer: n.layer, pass: n.pass, view, part: part.number, width: part.width, height: part.height, channels: {} });
    out.get(key).channels[n.channel] = c.data;
  }
  return [...out.values()];
}
const SETS = [['R', 'G', 'B', 'A'], ['r', 'g', 'b', 'a'], ['X', 'Y', 'Z', 'W'], ['x', 'y', 'z', 'w'], ['U', 'V', 'A']];
/** One layer as a picture of four numbers a pixel. A channel alone is grey; a missing alpha is 1. */
export function layerPicture(entry) {
  const { width, height, channels } = entry; const data = new Float32Array(width * height * 4); const names = Object.keys(channels);
  const set = SETS.find((s) => names.includes(s[0]) && names.includes(s[1])); const luma = channels.Y && channels.RY && channels.BY;
  const from = set ? set.map((k) => channels[k]) : names.length === 1 || channels.Y || channels.V || channels.Z ? Array(3).fill(channels.Y ?? channels.V ?? channels.Z ?? channels[names[0]]).concat(channels.A) : [...Array(4)].map((_, i) => channels[names[i]]);
  for (let i = 0, o = 0; i < width * height; i++, o += 4) { for (let k = 0; k < 3; k++) data[o + k] = from[k]?.[i] ?? 0; data[o + 3] = from[3]?.[i] ?? 1; }
  if (luma) for (let i = 0, o = 0; i < width * height; i++, o += 4) { const y = channels.Y[i]; const [r, b] = [(channels.RY[i] + 1) * y, (channels.BY[i] + 1) * y]; data[o] = r; data[o + 1] = (y - r * 0.2126 - b * 0.0722) / 0.7152; data[o + 2] = b; }
  return { width, height, data };
}
/** The layer a plain picture is made of: unnamed RGBA, else the pass called Combined, else the first in colours. */
export function mainLayer(file, { layer = null, pass = null, view = null } = {}) {
  const l = file.layers.filter((x) => (view === null || x.view === view) && (layer === null || x.layer === layer) && (pass === null || x.pass === pass));
  return l.find((x) => !x.layer && !x.pass) ?? l.find((x) => x.pass === 'Combined') ?? l.find((x) => x.channels.R) ?? l[0] ?? null;
}
/** The identity mattes a file names in its header: [{ id, name, hash, conversion, manifest: { name: 'hash in hex' } }…]; the picture layers of one are called name00, name01 … */
export function cryptomattes(file) {
  const out = new Map();
  for (const p of file.parts) for (const [key, value] of Object.entries(p.attributes)) {
    const m = /^cryptomatte\/([^/]+)\/(.+)$/.exec(key); if (!m) continue;
    if (!out.has(m[1])) out.set(m[1], { id: m[1], name: '', hash: '', conversion: '', manifest: {} });
    const e = out.get(m[1]); if (m[2] === 'manifest') { try { e.manifest = JSON.parse(value); } catch { e.manifest = {}; } } else e[m[2]] = value;
  }
  return [...out.values()];
}
