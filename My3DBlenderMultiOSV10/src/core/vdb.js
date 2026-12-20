// OpenVDB files (.vdb, versions 222 to 224), read and written here: trees of 5-4-3 (blocks of 4096³ that hold 128³ and 8³ nodes) with only what is there.
// No DOM, no library. readVDB gives plain grids: { name, type, leaves, tiles, transform … }; writeVDB takes the same.
import { Matrix4, Vector3 } from 'three';
import { blosclzBlock, deflateZlib, lz4Block, lz4Pack } from './packers.js';
import { inflateZlib } from './inflate.js';
import { zstdDecompress } from './zstd.js';
import { readPoints, writePoints } from './vdbpoints.js';

const MAGIC = 0x56444220;
const [ZIP, MASKED, BLOSC] = [1, 2, 4];
export const VDB_COMPRESSIONS = ['BLOSC', 'ZIP', 'NONE'];
const LEAF = 512;
const NODES = [{ log: 5, child: 128 }, { log: 4, child: 8 }];

/** The value types: their array, numbers to a value, bytes to a number. Whole numbers of 64 bits are kept as doubles: exact up to 2⁵³. */
const TYPES = {
  float: { make: Float32Array, wide: 1, size: 4, real: true }, double: { make: Float64Array, wide: 1, size: 8, real: true },
  vec3s: { make: Float32Array, wide: 3, size: 4, real: true }, vec3d: { make: Float64Array, wide: 3, size: 8, real: true },
  int32: { make: Int32Array, wide: 1, size: 4 }, int64: { make: Float64Array, wide: 1, size: 8, big: true }, vec3i: { make: Int32Array, wide: 3, size: 4 },
  bool: { make: Uint8Array, wide: 1, size: 1 }, mask: { make: Uint8Array, wide: 1, size: 1 },
  // Where the points of each voxel end in their leaf's arrays (see vdbpoints.js).
  ptdataidx32: { make: Int32Array, wide: 1, size: 4, points: true },
};
export const VDB_TYPES = Object.keys(TYPES);
/** Grids of points hold no field to draw or to render as fog. */
export const isPoints = (g) => Boolean(g.kind?.points ?? TYPES[g.type]?.points);

let HALVES = null;
const halves = () => {
  if (HALVES) return HALVES;
  HALVES = new Float32Array(65536);
  for (let h = 0; h < 65536; h++) { const [e, m] = [(h >> 10) & 31, h & 1023]; HALVES[h] = (h & 0x8000 ? -1 : 1) * (e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15)); }
  return HALVES;
};
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
export const fromHalf = (h) => halves()[h];
/** A number as a half float, to the nearest, ties to even. */
export function toHalf(x) {
  f32[0] = x;
  const b = u32[0];
  const sign = (b >>> 16) & 0x8000;
  const e = (b >>> 23) & 255;
  const m = b & 0x7fffff;
  if (e === 255) return sign | 0x7c00 | (m ? 0x200 : 0);
  const exp = e - 112;
  if (exp >= 31) return sign | 0x7c00;
  if (exp < -10) return sign;
  const [whole, shift] = exp <= 0 ? [m | 0x800000, 14 - exp] : [m | (exp << 23), 13];
  const half = whole >>> shift;
  const rest = whole & ((1 << shift) - 1);
  const mid = 1 << (shift - 1);
  return sign | (half + (rest > mid || (rest === mid && half & 1) ? 1 : 0));
}

// ─────────────── Blosc's container

/** Back from bits gathered by their place in the value. Buffers whose values do not come in eights were left as they are. */
function unshuffleBits(src, size) {
  const n = Math.floor(src.length / size);
  if (n % 8) return src;
  const out = new Uint8Array(src.length);
  const row = n >> 3;
  for (let b = 0; b < size; b++) for (let bit = 0; bit < 8; bit++) for (let i = 0, p = (b * 8 + bit) * row; i < row; i++, p++) { const x = src[p]; if (x) for (let q = 0; q < 8; q++) if ((x >> q) & 1) out[(i * 8 + q) * size + b] |= 1 << bit; }
  out.set(src.subarray(n * size), n * size);
  return out;
}

function shuffle(src, size, back) {
  const out = new Uint8Array(src.length);
  const n = Math.floor(src.length / size);
  for (let b = 0; b < size; b++) for (let i = 0, p = b * n; i < n; i++, p++) if (back) out[i * size + b] = src[p]; else out[p] = src[i * size + b];
  out.set(src.subarray(n * size), n * size);
  return out;
}

/** Unpacks a Blosc (version 1) buffer: LZ4, BloscLZ, Zstandard or zlib inside, plain, or with its bytes or bits shuffled. */
export function bloscDecompress(src) {
  if (src.length < 16) throw new Error('Blosc: the buffer is cut short');
  const view = new DataView(src.buffer, src.byteOffset, src.byteLength);
  const [flags, size] = [src[2], src[3]];
  const [total, block, packed] = [view.getUint32(4, true), view.getUint32(8, true), view.getUint32(12, true)];
  if (packed > src.length) throw new Error('Blosc: the buffer is cut short');
  if (flags & 2) return src.slice(16, 16 + total);
  const unpack = [blosclzBlock, lz4Block, null, (b, n) => inflateZlib(b, n), (b) => zstdDecompress(b)][flags >> 5];
  if (!unpack) throw new Error(`Blosc: the compressor ${flags >> 5} is not supported`);
  const out = new Uint8Array(total);
  for (let i = 0, start = 0; start < total; i++, start += block) {
    const length = Math.min(block, total - start);
    // Whole blocks are cut into one stream per byte of the type, unless the header says not to.
    const parts = !(flags & 16) && length === block && size <= 16 && block / size >= 128 ? size : 1;
    const each = Math.floor(length / parts);
    const whole = new Uint8Array(length);
    for (let k = 0, at = view.getInt32(16 + i * 4, true); k < parts; k++) {
      const n = view.getInt32(at, true);
      at += 4;
      if (n < 0 || at + n > src.length) throw new Error('Blosc: a stream lies outside the buffer');
      const bytes = src.subarray(at, at + n);
      const plain = n === each ? bytes : unpack(bytes, each);
      if (plain.length !== each) throw new Error('Blosc: a stream has the wrong length');
      whole.set(plain, k * each);
      at += n;
    }
    out.set(flags & 4 && length >= size ? unshuffleBits(whole, size) : flags & 1 && size > 1 ? shuffle(whole, size, true) : whole, start);
  }
  return out;
}

/** Packs bytes in Blosc's container with LZ4 and the byte shuffle; null when that saves nothing. */
export function bloscCompress(src, size) {
  const packed = lz4Pack(size > 1 ? shuffle(src, size, false) : src);
  if (packed.length + 24 >= src.length) return null;
  const out = new Uint8Array(24 + packed.length);
  const view = new DataView(out.buffer);
  // Format 2 with LZ4 1, shuffled, one block in one stream.
  out.set([2, 1, (1 << 5) | 16 | (size > 1 ? 1 : 0), size]);
  [src.length, src.length, out.length, 20, packed.length].forEach((x, i) => view.setUint32(4 + i * 4, x, true));
  out.set(packed, 24);
  return out;
}

// ─────────────── masks

const isOn = (mask, i) => (mask[i >> 3] >> (i & 7)) & 1;
const turnOn = (mask, i) => { mask[i >> 3] |= 1 << (i & 7); };
const BITS = Uint8Array.from({ length: 256 }, (_, i) => { let n = 0; for (let b = i; b; b >>= 1) n += b & 1; return n; });
const countOn = (mask) => { let n = 0; for (let i = 0; i < mask.length; i++) n += BITS[mask[i]]; return n; };
const same = (a, at, b) => { for (let k = 0; k < b.length; k++) if (a[at + k] !== b[k]) return false; return true; };

// ─────────────── reading

class Reader {
  constructor(bytes) { this.bytes = bytes; this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); this.at = 0; }

  take(n) { if (!(n >= 0) || this.at + n > this.bytes.length) throw new Error('The .vdb file is cut short'); const at = this.at; this.at += n; return at; }

  u8() { return this.bytes[this.take(1)]; }

  u16() { return this.view.getUint16(this.take(2), true); }

  i32() { return this.view.getInt32(this.take(4), true); }

  u32() { return this.view.getUint32(this.take(4), true); }

  i64() { return Number(this.view.getBigInt64(this.take(8), true)); }

  f32() { return this.view.getFloat32(this.take(4), true); }

  f64() { return this.view.getFloat64(this.take(8), true); }

  raw(n) { const at = this.take(n); return this.bytes.subarray(at, at + n); }

  text() { return new TextDecoder().decode(this.raw(this.u32())); }

  list(n, one) { return Array.from({ length: n }, () => this[one]()); }
}

const META = { bool: (r) => Boolean(r.u8()), int32: (r) => r.i32(), int64: (r) => r.i64(), float: (r) => r.f32(), double: (r) => r.f64() };
for (const [name, one] of [['i', 'i32'], ['s', 'f32'], ['d', 'f64']]) for (const n of [2, 3, 4]) META[`vec${n}${name}`] = (r) => r.list(n, one);
META.mat4s = (r) => r.list(16, 'f32');
META.mat4d = (r) => r.list(16, 'f64');
export function readMeta(r) {
  const out = {};
  for (let n = r.u32(); n > 0; n--) {
    const name = r.text();
    const type = r.text();
    const size = r.u32();
    const end = r.take(size) + size;
    r.at = end - size;
    // Kinds not known here (an index for reading later, for one) are passed over.
    if (type === 'string') out[name] = new TextDecoder().decode(r.raw(size)); else if (META[type]) out[name] = META[type](r);
    r.at = end;
  }
  return out;
}

function readMap(r) {
  const type = r.text();
  const vec = () => r.list(3, 'f64');
  switch (type) {
    case 'UniformScaleMap': case 'ScaleMap': { const s = vec(); r.take(96); return { type, matrix: new Matrix4().makeScale(...s) }; }
    case 'UniformScaleTranslateMap': case 'ScaleTranslateMap': { const p = vec(); const s = vec(); r.take(96); return { type, matrix: new Matrix4().makeScale(...s).setPosition(...p) }; }
    case 'TranslationMap': return { type, matrix: new Matrix4().makeTranslation(...vec()) };
    // Points are rows there and columns here: the numbers come in the same order.
    case 'AffineMap': case 'UnitaryMap': return { type, matrix: new Matrix4().fromArray(r.list(16, 'f64')) };
    case 'NonlinearFrustumMap': {
      const frustum = { min: vec(), max: vec(), taper: r.f64(), depth: r.f64() };
      const inner = readMap(r);
      if (inner.frustum) throw new Error('a frustum within a frustum');
      return { type, matrix: inner.matrix, frustum };
    }
    default: throw new Error(`the transform ${type} is not known`);
  }
}

/** A place in a grid's index space → where it is in the volume's own space. */
export function indexToWorld({ matrix, frustum }, p) {
  const v = new Vector3(...p);
  if (frustum) {
    // The box becomes a cut pyramid `depth` deep: one wide at the near end, 1 / taper at the far one.
    const { min, max, taper, depth } = frustum;
    const t = (p[2] - min[2]) / (max[2] - min[2]);
    const scale = (1 + (1 / taper - 1) * t) / (max[0] - min[0]);
    v.set((p[0] - (min[0] + max[0]) / 2) * scale, (p[1] - (min[1] + max[1]) / 2) * scale, t * depth);
  }
  v.applyMatrix4(matrix);
  return [v.x, v.y, v.z];
}
/** The way back, set up once for many points: (x, y, z, out) → out. */
export function worldToIndex({ matrix, frustum }) {
  const m = matrix.clone().invert().elements;
  return (x, y, z, out) => {
    let a = m[0] * x + m[4] * y + m[8] * z + m[12];
    let b = m[1] * x + m[5] * y + m[9] * z + m[13];
    let c = m[2] * x + m[6] * y + m[10] * z + m[14];
    if (frustum) {
      const { min, max, taper, depth } = frustum;
      const t = c / depth;
      const scale = (max[0] - min[0]) / (1 + (1 / taper - 1) * t);
      a = a * scale + (min[0] + max[0]) / 2;
      b = b * scale + (min[1] + max[1]) / 2;
      c = t * (max[2] - min[2]) + min[2];
    }
    out[0] = a; out[1] = b; out[2] = c;
    return out;
  };
}

/** `count` values of a grid from packed bytes. */
function readValues(r, count, g) {
  const { make, wide, size, big } = g.kind;
  const numbers = count * wide;
  // Half floats are passed on only when there are some; the other kinds leave an empty block.
  if (g.half && !count) return new make(0);
  const bytes = numbers * (g.half ? 2 : size);
  let raw;
  if (g.flags & (ZIP | BLOSC)) {
    const n = r.i64();
    raw = n <= 0 ? r.raw(-n) : g.flags & BLOSC ? bloscDecompress(r.raw(n)) : inflateZlib(r.raw(n), bytes);
  } else raw = r.raw(bytes);
  if (raw.length !== bytes) throw new Error(`${raw.length} bytes where ${bytes} should be`);
  if (make === Uint8Array) return raw.slice();
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const out = new make(numbers);
  if (g.half) { const table = halves(); for (let i = 0; i < numbers; i++) out[i] = table[view.getUint16(i * 2, true)]; }
  else if (big) for (let i = 0; i < numbers; i++) out[i] = Number(view.getBigInt64(i * 8, true));
  else if (size === 8) for (let i = 0; i < numbers; i++) out[i] = view.getFloat64(i * 8, true);
  else if (make === Int32Array) for (let i = 0; i < numbers; i++) out[i] = view.getInt32(i * 4, true);
  else for (let i = 0; i < numbers; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

const readOne = (r, { kind: { make, wide, size, big } }) => make.from(r.list(wide, big ? 'i64' : size === 8 ? 'f64' : size === 1 ? 'u8' : make === Int32Array ? 'i32' : 'f32'));

/** The values of a node: only the active ones may be in the file, with what the others are told by one byte and what follows it. */
function readNode(r, count, mask, g) {
  const { make, wide } = g.kind;
  const how = r.u8();
  let off = how === 0 ? g.background : g.background.map((x) => (make === Uint8Array ? 1 - x : -x));
  let on = g.background;
  if (how === 2 || how === 4 || how === 5) off = readOne(r, g);
  if (how === 5) on = readOne(r, g);
  const choose = how >= 3 && how <= 5 ? r.raw(count >> 3) : null;
  if (!(g.flags & MASKED) || how === 6) return readValues(r, count, g);
  const some = readValues(r, countOn(mask), g);
  const out = new make(count * wide);
  for (let i = 0, p = 0; i < count; i++) {
    if (isOn(mask, i)) { for (let k = 0; k < wide; k++) out[i * wide + k] = some[p++]; continue; }
    const from = choose && isOn(choose, i) ? on : off;
    for (let k = 0; k < wide; k++) out[i * wide + k] = from[k];
  }
  return out;
}

function readInner(r, origin, level, g) {
  const { log, child } = NODES[level];
  const count = 1 << (3 * log);
  const side = (1 << log) - 1;
  const children = r.raw(count >> 3);
  const values = r.raw(count >> 3);
  const { wide } = g.kind;
  const data = readNode(r, count, values, g);
  for (let i = 0; i < count; i++) {
    const inside = isOn(children, i);
    const active = Boolean(isOn(values, i));
    // What is off and equal to the background needs no tile.
    if (!inside && !active && same(data, i * wide, g.background)) continue;
    const at = [origin[0] + (i >> (2 * log)) * child, origin[1] + ((i >> log) & side) * child, origin[2] + (i & side) * child];
    if (!inside) g.tiles.push({ origin: at, size: child, value: data.slice(i * wide, (i + 1) * wide), active });
    else if (level === 0) readInner(r, at, 1, g);
    else g.leaves.push({ origin: at, mask: r.raw(64), values: null });
  }
}

function readTree(r, g) {
  const buffers = r.i32();
  if (buffers !== 1) throw new Error(`${buffers} buffers where one should be`);
  g.background = readOne(r, g);
  const [tiles, children] = [r.u32(), r.u32()];
  for (let i = 0; i < tiles; i++) { const origin = r.list(3, 'i32'); const value = readOne(r, g); g.tiles.push({ origin, size: 4096, value, active: Boolean(r.u8()) }); }
  for (let i = 0; i < children; i++) readInner(r, r.list(3, 'i32'), 0, g);
  if (g.kind.points) { readPoints(r, g); return; }
  for (const leaf of g.leaves) {
    leaf.mask = r.raw(64).slice();
    if (g.kind.make !== Uint8Array) { leaf.values = readNode(r, LEAF, leaf.mask, g); continue; }
    r.take(12);
    const bits = g.type === 'bool' ? r.raw(64) : leaf.mask;
    leaf.values = Uint8Array.from({ length: LEAF }, (_, i) => isOn(bits, i));
  }
}

export const isVDB = (bytes) => bytes.length > 12 && new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(0, true) === MAGIC;

/**
 * Reads a .vdb file: { version, library, meta, grids }. Each grid: { name, type (one of VDB_TYPES), half, class, meta, background, transform: { type, matrix (index →
 * volume), frustum? }, leaves: [{ origin, mask (512 bits), values (512 of them, x slowest) }], tiles: [{ origin, size, value, active }] }, or { name, error } for one
 * that cannot be read. `only`: the names to read in full; the others come with their header alone (`skipped`).
 */
export function readVDB(bytes, { only = null } = {}) {
  if (!isVDB(bytes)) throw new Error('This is not an OpenVDB file');
  const r = new Reader(bytes);
  r.at = 8;
  const version = r.u32();
  if (version < 222 || version > 224) throw new Error(`OpenVDB file version ${version} is not supported (222 to 224 are)`);
  const library = [r.u32(), r.u32()];
  const offsets = Boolean(r.u8());
  r.take(36);
  const meta = readMeta(r);
  const grids = [];
  const shared = new Map();
  for (let i = r.i32(); i > 0; i--) {
    const unique = r.text();
    const tree = r.text();
    const instance = r.text();
    const [start, , end] = r.list(3, 'i64');
    const half = tree.endsWith('_HalfFloat');
    const type = /^Tree_(\w+?)_5_4_3(_HalfFloat)?$/.exec(tree)?.[1] ?? tree;
    const g = { name: unique.split('\x1e')[0], type, kind: TYPES[type], half: half && !TYPES[type]?.points, class: 'unknown', meta: {}, tiles: [], leaves: [] };
    if (offsets) r.at = start;
    try {
      if (!g.kind) throw new Error(`the grid type ${tree} is not known`);
      g.flags = r.u32();
      g.meta = readMeta(r);
      g.class = g.meta.class ?? 'unknown';
      g.transform = readMap(r);
      if (instance) {
        const source = shared.get(instance);
        if (!source) throw new Error(`the grid ${instance} that it shares is not there`);
        Object.assign(g, { background: source.background, leaves: source.leaves, tiles: source.tiles, skipped: source.skipped });
      } else if (!offsets || !only || only.includes(g.name)) readTree(r, g); else g.skipped = true;
    } catch (error) {
      if (!offsets) throw error;
      Object.assign(g, { error: error.message, leaves: [], tiles: [] });
    }
    shared.set(unique, g);
    grids.push(g);
    if (offsets) r.at = end;
  }
  return { version, library, meta, grids };
}

// ─────────────── what a grid holds

const keyOf = (x, y, z) => (x + 65536) * 17179869184 + (y + 65536) * 131072 + z + 65536;
const CELLS = new WeakMap();
/** A reader of single values: (x, y, z, k) → the k-th number of the value at whole index coordinates. */
export function gridAccessor(g) {
  if (!CELLS.has(g)) {
    const leaves = new Map(g.leaves.map((l) => [keyOf(l.origin[0] >> 3, l.origin[1] >> 3, l.origin[2] >> 3), l.values]));
    const tiles = [3, 7, 12].map((s) => [s, new Map(g.tiles.filter((t) => t.size === 1 << s).map((t) => [keyOf(t.origin[0] >> s, t.origin[1] >> s, t.origin[2] >> s), t.value]))]).filter(([, m]) => m.size);
    CELLS.set(g, { leaves, tiles });
  }
  const { leaves, tiles } = CELLS.get(g);
  const { wide } = g.kind;
  let [cx, cy, cz, held, flat] = [NaN, NaN, NaN, null, null];
  return (x, y, z, k = 0) => {
    if (x >> 3 !== cx || y >> 3 !== cy || z >> 3 !== cz) {
      cx = x >> 3; cy = y >> 3; cz = z >> 3;
      held = leaves.get(keyOf(cx, cy, cz)) ?? null;
      flat = g.background;
      if (!held) for (const [s, map] of tiles) { const t = map.get(keyOf(x >> s, y >> s, z >> s)); if (t) { flat = t; break; } }
    }
    return held ? held[(((x & 7) << 6) | ((y & 7) << 3) | (z & 7)) * wide + k] : flat[k];
  };
}

/** The box of the active voxels in index space, both ends included: { min, max }; null when there are none. */
export function activeBox(g) {
  const [min, max] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  const take = (p, k) => { if (p < min[k]) min[k] = p; if (p > max[k]) max[k] = p; };
  for (const t of g.tiles) if (t.active) for (let k = 0; k < 3; k++) { take(t.origin[k], k); take(t.origin[k] + t.size - 1, k); }
  for (const { origin: o, mask } of g.leaves) {
    // A leaf that lies inside the box already changes nothing.
    if (o[0] >= min[0] && o[0] + 7 <= max[0] && o[1] >= min[1] && o[1] + 7 <= max[1] && o[2] >= min[2] && o[2] + 7 <= max[2]) continue;
    for (let i = 0; i < LEAF; i++) if (isOn(mask, i)) { take(o[0] + (i >> 6), 0); take(o[1] + ((i >> 3) & 7), 1); take(o[2] + (i & 7), 2); }
  }
  return min[0] <= max[0] ? { min, max } : null;
}
export const activeCount = (g) => g.leaves.reduce((n, l) => n + countOn(l.mask), 0) + g.tiles.reduce((n, t) => n + (t.active ? t.size ** 3 : 0), 0);
/** The least and the greatest active value (of a vector, its length). */
export function activeRange(g) {
  let [lo, hi] = [Infinity, -Infinity];
  const { wide } = g.kind;
  const take = (a, p) => { const v = wide === 3 ? Math.hypot(a[p], a[p + 1], a[p + 2]) : a[p]; if (v < lo) lo = v; if (v > hi) hi = v; };
  for (const t of g.tiles) if (t.active) take(t.value, 0);
  for (const l of g.leaves) for (let i = 0; i < LEAF; i++) if (isOn(l.mask, i)) take(l.values, i * wide);
  return lo <= hi ? [lo, hi] : [0, 0];
}
/** The active pieces of a grid, for drawing: whole leaves and tiles as { min, size }, or with `fine` every voxel. */
export function activeNodes(g, fine = false, most = Infinity) {
  const out = [];
  for (const t of g.tiles) if (t.active && out.length < most) out.push({ min: t.origin, size: t.size });
  for (const l of g.leaves) {
    if (out.length >= most) break;
    if (!fine) { if (countOn(l.mask)) out.push({ min: l.origin, size: 8 }); continue; }
    for (let i = 0; i < LEAF; i++) if (isOn(l.mask, i)) out.push({ min: [l.origin[0] + (i >> 6), l.origin[1] + ((i >> 3) & 7), l.origin[2] + (i & 7)], size: 1 });
  }
  return out;
}

// ─────────────── writing

class Writer {
  constructor() { this.bytes = new Uint8Array(65536); this.view = new DataView(this.bytes.buffer); this.at = 0; }

  room(n) {
    if (this.at + n > this.bytes.length) { const next = new Uint8Array(Math.max(this.bytes.length * 2, this.at + n)); next.set(this.bytes); this.bytes = next; this.view = new DataView(next.buffer); }
    const at = this.at;
    this.at += n;
    return at;
  }

  u8(x) { const at = this.room(1); this.bytes[at] = x; }

  u16(x) { const at = this.room(2); this.view.setUint16(at, x, true); }

  i32(x) { const at = this.room(4); this.view.setInt32(at, x, true); }

  u32(x) { const at = this.room(4); this.view.setUint32(at, x, true); }

  i64(x) { const at = this.room(8); this.view.setBigInt64(at, BigInt(Math.trunc(x)), true); }

  f32(x) { const at = this.room(4); this.view.setFloat32(at, x, true); }

  f64(x) { const at = this.room(8); this.view.setFloat64(at, x, true); }

  raw(b) { const at = this.room(b.length); this.bytes.set(b, at); }

  text(s) { const b = new TextEncoder().encode(s); this.u32(b.length); this.raw(b); }

  list(a, one) { for (const x of a) this[one](x); }
}

export function writeMeta(w, meta) {
  const entries = Object.entries(meta).filter(([, v]) => v != null);
  w.u32(entries.length);
  for (const [name, v] of entries) {
    w.text(name);
    const list = [v].flat();
    const whole = list.every(Number.isInteger);
    if (typeof v === 'string') { w.text('string'); w.text(v); continue; }
    if (typeof v === 'boolean') { w.text('bool'); w.u32(1); w.u8(v ? 1 : 0); continue; }
    if (!Array.isArray(v)) { w.text(whole ? 'int64' : 'double'); w.u32(8); w[whole ? 'i64' : 'f64'](v); continue; }
    if (list.length === 16) { w.text('mat4d'); w.u32(128); w.list(v, 'f64'); continue; }
    w.text(`vec${list.length}${whole ? 'i' : 'd'}`);
    w.u32(list.length * (whole ? 4 : 8));
    w.list(v, whole ? 'i32' : 'f64');
  }
}

function writeMap(w, { matrix, frustum }) {
  const e = matrix.elements;
  const straight = [1, 2, 4, 6, 8, 9].every((i) => Math.abs(e[i]) < 1e-12) && [0, 5, 10].every((i) => e[i] > 0);
  if (frustum || !straight) {
    if (frustum) { w.text('NonlinearFrustumMap'); w.list([...frustum.min, ...frustum.max, frustum.taper, frustum.depth], 'f64'); }
    w.text('AffineMap');
    w.list(e, 'f64');
    return;
  }
  const s = [e[0], e[5], e[10]];
  const moved = [e[12], e[13], e[14]];
  const even = s.every((x) => Math.abs(x - s[0]) < 1e-12 * s[0]);
  const shifted = moved.some((x) => x !== 0);
  w.text(`${even ? 'Uniform' : ''}Scale${shifted ? 'Translate' : ''}Map`);
  if (shifted) w.list(moved, 'f64');
  for (const f of [(x) => x, (x) => x, (x) => 1 / x, (x) => 1 / (x * x), (x) => 0.5 / x]) w.list(s.map(f), 'f64');
}

function writeValues(w, values, g) {
  const { size, big, wide, make } = g.kind;
  if (g.half && !values.length) return;
  const step = g.half ? 2 : size;
  const raw = new Uint8Array(values.length * step);
  const view = new DataView(raw.buffer);
  for (let i = 0; i < values.length; i++) {
    if (g.half) view.setUint16(i * 2, toHalf(values[i]), true);
    else if (big) view.setBigInt64(i * 8, BigInt(Math.trunc(values[i])), true);
    else if (size === 8) view.setFloat64(i * 8, values[i], true);
    else if (size === 1) raw[i] = values[i];
    else if (make === Int32Array) view.setInt32(i * 4, values[i], true);
    else view.setFloat32(i * 4, values[i], true);
  }
  if (!(g.flags & (ZIP | BLOSC))) { w.raw(raw); return; }
  const packed = raw.length < 48 ? null : g.flags & BLOSC ? bloscCompress(raw, step * wide) : deflateZlib(raw);
  if (packed && packed.length < raw.length) { w.i64(packed.length); w.raw(packed); } else { w.i64(-raw.length); w.raw(raw); }
}

const writeOne = (w, v, { half, kind: { make, size, big } }) => w.list(half ? [...v].map((x) => halves()[toHalf(x)]) : v, big ? 'i64' : size === 8 ? 'f64' : size === 1 ? 'u8' : make === Int32Array ? 'i32' : 'f32');

/** The values of a node, active ones only. What is off must be the background, one other value, or two values; else all are written. */
function writeNode(w, values, count, mask, g, children = null) {
  const { wide, make } = g.kind;
  const empty = (i) => !isOn(mask, i) && !(children && isOn(children, i));
  const off = [];
  for (let i = 0; i < count && off.length < 3; i++) if (empty(i) && !off.some((v) => same(values, i * wide, v))) off.push(values.slice(i * wide, (i + 1) * wide));
  if (off.length > 2) { w.u8(6); writeValues(w, values, g); return; }
  const at = off.findIndex((v) => same(v, 0, g.background));
  // With two values a mask tells where the second one is; the background comes second when it is one of them.
  if (at === 0) off.push(off.shift());
  if (off.length < 2) { w.u8(!off.length || at >= 0 ? 0 : 2); if (off.length && at < 0) writeOne(w, off[0], g); } else {
    w.u8(at >= 0 ? 4 : 5);
    for (const v of at >= 0 ? off.slice(0, 1) : off) writeOne(w, v, g);
    const choose = new Uint8Array(count >> 3);
    for (let i = 0; i < count; i++) if (empty(i) && same(values, i * wide, off[1])) turnOn(choose, i);
    w.raw(choose);
  }
  const some = new make(countOn(mask) * wide);
  for (let i = 0, p = 0; i < count; i++) if (isOn(mask, i)) for (let k = 0; k < wide; k++) some[p++] = values[i * wide + k];
  writeValues(w, some, g);
}

const inOrder = (a, b) => a.origin[0] - b.origin[0] || a.origin[1] - b.origin[1] || a.origin[2] - b.origin[2];
/** The inner nodes over a grid's leaves and tiles: [{ origin, level, children, tiles }] with slots as keys. Readers take the blocks in the order of their places. */
function treeOf(g) {
  const root = new Map();
  const node = (map, key, at, size, level) => { if (!map.has(key)) map.set(key, { origin: at.map((x) => Math.floor(x / size) * size), level, children: new Map(), tiles: new Map() }); return map.get(key); };
  const slot = (n, at) => { const { log, child } = NODES[n.level]; const [x, y, z] = at.map((v, k) => Math.floor((v - n.origin[k]) / child)); return (((x << log) | y) << log) | z; };
  const over = (at, size) => {
    const top = node(root, keyOf(at[0] >> 12, at[1] >> 12, at[2] >> 12), at, 4096, 0);
    return size === 128 ? top : node(top.children, slot(top, at), at, 128, 1);
  };
  for (const t of g.tiles) if (t.size !== 4096) { const n = over(t.origin, t.size); n.tiles.set(slot(n, t.origin), t); }
  for (const l of g.leaves) { const n = over(l.origin, 8); n.children.set(slot(n, l.origin), l); }
  return [...root.values()].sort(inOrder);
}

/** Writes a tree; gives back where its voxels begin. */
function writeTree(w, g) {
  const { wide, make } = g.kind;
  w.i32(1);
  writeOne(w, g.background, g);
  const tops = treeOf(g);
  const large = g.tiles.filter((t) => t.size === 4096);
  w.u32(large.length);
  w.u32(tops.length);
  for (const t of large) { w.list(t.origin, 'i32'); writeOne(w, t.value, g); w.u8(t.active ? 1 : 0); }
  const leaves = [];
  const inner = (node) => {
    const count = 1 << (3 * NODES[node.level].log);
    const [children, mask, values] = [new Uint8Array(count >> 3), new Uint8Array(count >> 3), new make(count * wide)];
    if (g.background.some((x) => x !== 0)) for (let i = 0; i < values.length; i++) values[i] = g.background[i % wide];
    const order = [...node.children.keys()].sort((a, b) => a - b);
    for (const i of order) turnOn(children, i);
    for (const [i, t] of node.tiles) if (!node.children.has(i)) { values.set(t.value, i * wide); if (t.active) turnOn(mask, i); }
    w.raw(children);
    w.raw(mask);
    writeNode(w, values, count, mask, g, children);
    for (const i of order) { const c = node.children.get(i); if (node.level === 0) inner(c); else { w.raw(c.mask); leaves.push(c); } }
  };
  for (const top of tops) { w.list(top.origin, 'i32'); inner(top); }
  const at = w.at;
  if (g.points) { writePoints(w, g, leaves, { blosc: Boolean(g.flags & BLOSC), half: g.halves }); return at; }
  for (const l of leaves) {
    w.raw(l.mask);
    if (make !== Uint8Array) { writeNode(w, l.values, LEAF, l.mask, g); continue; }
    w.list(l.origin, 'i32');
    if (g.type === 'bool') { const bits = new Uint8Array(64); for (let i = 0; i < LEAF; i++) if (l.values[i]) turnOn(bits, i); w.raw(bits); }
  }
  return at;
}

/**
 * Writes a .vdb file (version 224). `grids` as readVDB gives them, or from denseGrid. `compression`: 'BLOSC' (LZ4), 'ZIP' or 'NONE', always with only the active values
 * kept. `half`: whether real numbers are stored as half floats; as each grid says when it is null. The same grids give the same bytes.
 */
export function writeVDB(grids, { compression = 'BLOSC', half = null, meta = { creator: 'My3DBlender' } } = {}) {
  const w = new Writer();
  for (const x of [MAGIC, 0, 224, 12, 0]) w.u32(x);
  w.u8(1);
  const idAt = w.room(36);
  writeMeta(w, meta);
  w.i32(grids.length);
  const used = new Map();
  for (const source of grids) {
    const kind = TYPES[source.type];
    const g = { ...source, kind, half: Boolean((half ?? source.half) && kind.real), halves: Boolean(half ?? source.half), flags: MASKED | { BLOSC, ZIP, NONE: 0 }[compression] };
    const n = used.get(g.name) ?? 0;
    used.set(g.name, n + 1);
    w.text(n ? `${g.name}\x1e${n}` : g.name);
    w.text(`Tree_${g.type}_5_4_3${g.half ? '_HalfFloat' : ''}`);
    w.text('');
    const places = w.room(24);
    const start = w.at;
    w.u32(g.flags);
    const box = activeBox(g) ?? { min: [0, 0, 0], max: [0, 0, 0] };
    const { name: _, ...own } = g.meta ?? {};
    writeMeta(w, { ...own, class: g.class, file_bbox_max: box.max, file_bbox_min: box.min, file_compression: `${{ BLOSC: 'blosc + ', ZIP: 'zip + ', NONE: '' }[compression]}active values`, file_voxel_count: activeCount(g), is_saved_as_half_float: g.half, name: g.name });
    writeMap(w, g.transform);
    const voxels = writeTree(w, g);
    [start, voxels, w.at].forEach((x, i) => w.view.setBigInt64(places + i * 8, BigInt(x), true));
  }
  const out = w.bytes.slice(0, w.at);
  const hash = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  for (let i = 0; i < out.length; i++) { const k = i & 3; hash[k] = Math.imul(hash[k] ^ out[i], 0x01000193) ^ (hash[(k + 1) & 3] >>> 15); }
  const hex = hash.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  out.set(new TextEncoder().encode(`${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`), idAt);
  return out;
}

/**
 * A grid from a full block of cells `n`: `data` with x fastest, as simulations have it. Cells within `tolerance` of the background stay out of it. `origin`: the index of
 * the first cell; `matrix`: index → volume.
 */
export function denseGrid({ name, type = 'float', data, n, origin = [0, 0, 0], matrix = new Matrix4(), background = 0, tolerance = 0, half = false, class: cls = 'fog volume' }) {
  const kind = TYPES[type];
  const { wide, make } = kind;
  const back = make.from({ length: wide }, (_, k) => [background].flat()[k] ?? [background].flat()[0]);
  const leaves = new Map();
  const [nx, ny, nz] = n;
  for (let k = 0, c = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, c += wide) {
    let on = false;
    for (let q = 0; q < wide; q++) if (Math.abs(data[c + q] - back[q]) > tolerance) on = true;
    if (!on) continue;
    const [x, y, z] = [i + origin[0], j + origin[1], k + origin[2]];
    const key = keyOf(x >> 3, y >> 3, z >> 3);
    let leaf = leaves.get(key);
    if (!leaf) {
      leaf = { origin: [x & ~7, y & ~7, z & ~7], mask: new Uint8Array(64), values: new make(LEAF * wide) };
      for (let q = 0; q < leaf.values.length; q++) leaf.values[q] = back[q % wide];
      leaves.set(key, leaf);
    }
    const at = ((x & 7) << 6) | ((y & 7) << 3) | (z & 7);
    turnOn(leaf.mask, at);
    for (let q = 0; q < wide; q++) leaf.values[at * wide + q] = data[c + q];
  }
  return { name, type, kind, half, class: cls, meta: {}, background: back, transform: { type: 'AffineMap', matrix }, leaves: [...leaves.values()].sort(inOrder), tiles: [] };
}
