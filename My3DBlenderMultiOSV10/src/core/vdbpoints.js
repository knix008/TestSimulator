// Grids of points in .vdb files: every voxel tells where its points end in the arrays of its leaf, and the arrays (place, velocity, radius …) are packed by codecs.
// Read into one list for the whole grid, and written from one. Used by vdb.js; no DOM.
import { Matrix4 } from 'three';
import { bloscCompress, bloscDecompress, fromHalf, readMeta, toHalf, writeMeta } from './vdb.js';

const LEAF = 512;
const PAGE = 1048576;
const [STRIDED, UNIFORM, PACKED, PAGED] = [1, 2, 4, 8];
const PLAIN = 0xffff;
/** The flag of an array that has as many values for every point. */
const EVEN = 8;

/** Number kinds of the stored values: bytes, reader and writer of a DataView, and the array that holds them here. */
const STORES = {
  f32: [4, (v, at) => v.getFloat32(at, true), (v, at, x) => v.setFloat32(at, x, true), Float32Array], f64: [8, (v, at) => v.getFloat64(at, true), (v, at, x) => v.setFloat64(at, x, true), Float64Array],
  f16: [2, (v, at) => fromHalf(v.getUint16(at, true)), (v, at, x) => v.setUint16(at, toHalf(x), true), Float32Array],
  i8: [1, (v, at) => v.getInt8(at), (v, at, x) => v.setInt8(at, x), Int32Array], i16: [2, (v, at) => v.getInt16(at, true), (v, at, x) => v.setInt16(at, x, true), Int32Array],
  i32: [4, (v, at) => v.getInt32(at, true), (v, at, x) => v.setInt32(at, x, true), Int32Array], i64: [8, (v, at) => Number(v.getBigInt64(at, true)), (v, at, x) => v.setBigInt64(at, BigInt(Math.trunc(x)), true), Float64Array],
  u8: [1, (v, at) => v.getUint8(at), (v, at, x) => v.setUint8(at, x), Uint8Array], u16: [2, (v, at) => v.getUint16(at, true), (v, at, x) => v.setUint16(at, x, true), Uint32Array], u32: [4, (v, at) => v.getUint32(at, true), (v, at, x) => v.setUint32(at, x, true), Uint32Array],
};
const VALUES = { float: ['f32', 1], double: ['f64', 1], half: ['f16', 1], int8: ['i8', 1], int16: ['i16', 1], int32: ['i32', 1], int64: ['i64', 1], uint8: ['u8', 1], uint32: ['u32', 1], bool: ['u8', 1], vec3s: ['f32', 3], vec3d: ['f64', 3], vec3i: ['i32', 3], quats: ['f32', 4], quatd: ['f64', 4], mat3s: ['f32', 9], mat3d: ['f64', 9], mat4s: ['f32', 16], mat4d: ['f64', 16] };

/** Unit vectors in 16 bits: three signs and a place on a triangle of 126 steps. */
function unitOf(bits, out, at) {
  let [x, y] = [(bits >> 7) & 63, bits & 127];
  if (x + y > 126) { x = 127 - x; y = 127 - y; }
  const z = 126 - x - y;
  const l = Math.hypot(x, y, z);
  out[at] = (bits & 0x8000 ? -x : x) / l; out[at + 1] = (bits & 0x4000 ? -y : y) / l; out[at + 2] = (bits & 0x2000 ? -z : z) / l;
}
function unitBits(a, at) {
  const [x, y, z] = [Math.abs(a[at]), Math.abs(a[at + 1]), Math.abs(a[at + 2])];
  const all = x + y + z;
  if (!(all > 0)) return 0;
  let [i, j] = [Math.floor((x * 126) / all), Math.floor((y * 126) / all)];
  if (i > 63) { i = 127 - i; j = 127 - j; }
  return (a[at] < 0 ? 0x8000 : 0) | (a[at + 1] < 0 ? 0x4000 : 0) | (a[at + 2] < 0 ? 0x2000 : 0) | (i << 7) | j;
}

/** How an attribute lies in the file: { store, parts (stored numbers to a value), wide (numbers here), make, get(view, at, out, p), put }. */
function layout(type, codec) {
  const value = VALUES[type];
  if (!value) throw new Error(`points have an attribute of the unknown type ${type}`);
  const [plain, wide] = value;
  const [, , , make] = STORES[plain];
  const each = (store, parts, from = (x) => x, to = (x) => x) => {
    const [size, get, put] = STORES[store];
    return { bytes: size * parts, wide, make, get: (v, at, out, p) => { for (let k = 0; k < parts; k++) out[p + k] = from(get(v, at + k * size)); }, put: (v, at, a, p) => { for (let k = 0; k < parts; k++) put(v, at + k * size, to(a[p + k])); } };
  };
  const fixed = /^(u?)fxpt(8|16)$/.exec(codec);
  if (fixed) {
    const top = fixed[2] === '8' ? 255 : 65535;
    const shift = fixed[1] ? 0 : 0.5;
    return each(fixed[2] === '8' ? 'u8' : 'u16', wide, (x) => x / top - shift, (x) => Math.trunc(Math.max(0, Math.min(1, x + shift)) * top));
  }
  switch (codec) {
    case 'null': case 'str': case 'grp': return each(plain, wide);
    case 'trnc': return each(plain === 'f32' ? 'f16' : plain === 'f64' ? 'f32' : plain === 'i32' ? 'i16' : plain === 'i64' ? 'i32' : plain, wide);
    case 'uvec': return { bytes: 2, wide: 3, make, get: (v, at, out, p) => unitOf(v.getUint16(at, true), out, p), put: (v, at, a, p) => v.setUint16(at, unitBits(a, p), true) };
    default: throw new Error(`points have an attribute packed as ${codec}, which is not known`);
  }
}

const size64 = (r) => { const n = r.i64(); if (!(n >= 0 && n < 65536)) throw new Error('the list of point attributes is damaged'); return n; };
function readDescriptor(r) {
  const types = Array.from({ length: size64(r) }, () => [r.text(), r.text()]);
  const names = types.map(() => [r.text(), r.i64()]);
  const groups = Array.from({ length: size64(r) }, () => [r.text(), r.i64()]);
  const meta = readMeta(r);
  const attributes = types.map(([type, codec], i) => ({ name: names.find(([, at]) => at === i)?.[0] ?? `attribute${i}`, type, codec, group: codec === 'grp' }));
  return { attributes, groups, meta };
}

/** Reads what follows the topology of a tree of points: the masks of `g.leaves`, the ends of their voxels, and g.points. */
export function readPoints(r, g) {
  const passes = r.u16();
  const { leaves } = g;
  for (let i = 0; i < leaves.length; i++) r.u16();
  let descriptor = null;
  let shared = null;
  const heads = [];
  for (let i = 0; i < leaves.length; i++) {
    if (!shared) {
      const header = r.u8();
      if (header > 3) throw new Error('the points were written by a newer version');
      const own = readDescriptor(r);
      if (header & 1) shared = own;
      if (header & 2) r.raw(r.i64());
      descriptor ??= own;
      if (own.attributes.length !== descriptor.attributes.length || own.attributes.some((a, k) => a.name !== descriptor.attributes[k].name || a.type !== descriptor.attributes[k].type || a.codec !== descriptor.attributes[k].codec)) throw new Error('the leaves have different point attributes');
    }
    heads.push(descriptor.attributes.map(() => {
      const bytes = r.i64() - 6;
      const even = r.u8() & EVEN;
      const how = r.u8();
      const count = r.u32();
      if (!even) throw new Error('a point attribute holds a different number of values for each point');
      return { bytes, count, stride: how & STRIDED ? r.u32() : 1, uniform: Boolean(how & UNIFORM), paged: Boolean(how & PAGED), packed: Boolean(how & PACKED) };
    }));
  }
  const attributes = descriptor?.attributes ?? [];
  if (leaves.length && passes !== attributes.length * 2 + 4) throw new Error('the points have passes that are not known');
  // The sizes of the pages of every attribute, then the voxels, then the pages themselves.
  const pages = attributes.map((_, a) => {
    const list = [];
    let [at, full] = [0, 0];
    for (const h of heads) {
      const x = h[a];
      if (!x.paged) continue;
      if (at === full) { const packed = r.i32(); full = packed < 0 ? -packed : r.i32(); list.push({ packed, full }); at = 0; }
      x.page = list.length - 1;
      x.at = at;
      at += x.bytes;
    }
    return list;
  });
  const counts = [];
  for (const leaf of leaves) {
    leaf.mask = r.raw(64).slice();
    const n = r.u16();
    const raw = n === PLAIN ? r.raw(LEAF * 4) : bloscDecompress(r.raw(n));
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    leaf.values = Int32Array.from({ length: LEAF }, (_, i) => view.getInt32(i * 4, true));
    counts.push(leaf.values[LEAF - 1]);
  }
  const total = counts.reduce((a, b) => a + b, 0);
  const points = { count: total, position: new Float32Array(total * 3), attributes: [], groups: {}, meta: descriptor?.meta ?? {} };
  const groupBits = [];
  attributes.forEach((about, a) => {
    const kind = layout(about.type, about.codec);
    const stride = heads[0][a].stride;
    const wide = kind.wide * stride;
    const out = new kind.make(total * wide);
    let [held, loaded] = [-1, null];
    let p = 0;
    leaves.forEach((_, i) => {
      const h = heads[i][a];
      if (h.stride !== stride) throw new Error(`the point attribute ${about.name} changes its width`);
      if (h.count !== counts[i]) throw new Error(`the point attribute ${about.name} has ${h.count} values for ${counts[i]} points`);
      let raw;
      if (h.paged) {
        if (h.page !== held) { const { packed, full } = pages[a][h.page]; loaded = packed < 0 ? r.raw(full) : bloscDecompress(r.raw(packed)); held = h.page; }
        raw = loaded.subarray(h.at, h.at + h.bytes);
      } else {
        const blosc = h.uniform ? 0 : r.u8();
        raw = r.raw(h.bytes);
        if (blosc) raw = bloscDecompress(raw);
      }
      const values = h.uniform ? 1 : h.count * stride;
      if (raw.length < values * kind.bytes) throw new Error(`the point attribute ${about.name} is cut short`);
      const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      for (let q = 0; q < h.count * stride; q++, p += kind.wide) kind.get(view, h.uniform ? 0 : q * kind.bytes, out, p);
    });
    if (about.group) { groupBits.push(out); return; }
    points.attributes.push({ name: about.name, type: about.type, codec: about.codec, stride, wide, data: out });
  });
  for (const [name, offset] of descriptor?.groups ?? []) { const bits = groupBits[offset >> 3]; if (bits) points.groups[name] = Uint8Array.from(bits, (x) => (x >> (offset & 7)) & 1); }
  // Places are kept in their voxels; here they become places of the grid's index space.
  const p = points.attributes.find((x) => x.name === 'P');
  if (leaves.length && p?.wide !== 3) throw new Error('the points have no places');
  let i = 0;
  let base = 0;
  for (const { origin, values } of leaves) {
    for (let v = 0; v < LEAF; v++) for (; i < base + values[v]; i++) {
      points.position[i * 3] = origin[0] + (v >> 6) + p.data[i * 3]; points.position[i * 3 + 1] = origin[1] + ((v >> 3) & 7) + p.data[i * 3 + 1]; points.position[i * 3 + 2] = origin[2] + (v & 7) + p.data[i * 3 + 2];
    }
    base += values[LEAF - 1];
  }
  points.codec = p?.codec ?? 'null';
  points.attributes = points.attributes.filter((x) => x !== p);
  g.points = points;
}

/** What is written for a grid's points: their places within the voxels, the attributes, and the groups eight to a byte. */
function outgoing(g, half) {
  const { points } = g;
  const local = new Float32Array(points.count * 3);
  let [i, base] = [0, 0];
  for (const { origin, values } of g.leaves) {
    for (let v = 0; v < LEAF; v++) for (; i < base + values[v]; i++) { local[i * 3] = points.position[i * 3] - origin[0] - (v >> 6); local[i * 3 + 1] = points.position[i * 3 + 1] - origin[1] - ((v >> 3) & 7); local[i * 3 + 2] = points.position[i * 3 + 2] - origin[2] - (v & 7); }
    base += values[LEAF - 1];
  }
  const truncates = { float: 1, double: 1, vec3s: 1, vec3d: 1 };
  const list = [{ name: 'P', type: 'vec3s', codec: points.codec ?? 'fxpt16', stride: 1, data: local }, ...points.attributes.map((a) => ({ ...a, codec: a.codec ?? (half && truncates[a.type] ? 'trnc' : 'null'), stride: a.stride ?? 1 }))];
  const groups = Object.entries(points.groups ?? {});
  for (let at = 0; at < groups.length; at += 8) { const bits = new Uint8Array(points.count); groups.slice(at, at + 8).forEach(([, on], k) => { for (let q = 0; q < bits.length; q++) if (on[q]) bits[q] |= 1 << k; }); list.push({ name: `__group${at / 8}`, type: 'uint8', codec: 'grp', stride: 1, data: bits }); }
  return { list: list.map((a) => ({ ...a, kind: layout(a.type, a.codec) })), groups: groups.map(([name], k) => [name, k]), meta: points.meta ?? {} };
}

/** Writes what follows the topology of a tree of points (see readPoints). `blosc`: whether the arrays are packed. */
export function writePoints(w, g, leaves, { blosc = true, half = false } = {}) {
  const { list, groups, meta } = outgoing(g, half);
  w.u16(list.length * 2 + 4);
  const voxels = leaves.map((l) => { const raw = new Uint8Array(LEAF * 4); const view = new DataView(raw.buffer); for (let i = 0; i < LEAF; i++) view.setInt32(i * 4, l.values[i], true); const packed = bloscCompress(raw, 4); return packed && packed.length < PLAIN ? { n: packed.length, raw: packed } : { n: PLAIN, raw }; });
  for (const v of voxels) w.u16(v.n);
  let base = 0;
  const parts = leaves.map((l) => {
    const count = l.values[LEAF - 1];
    const from = base;
    base += count;
    return list.map(({ kind, stride, data }) => {
      const wide = kind.wide * stride;
      const raw = new Uint8Array(count * stride * kind.bytes);
      const view = new DataView(raw.buffer);
      for (let q = 0; q < count * stride; q++) kind.put(view, q * kind.bytes, data, from * wide + q * kind.wide);
      const uniform = stride === 1 && count > 1 && raw.every((x, i) => x === raw[i % kind.bytes]);
      return { count, uniform, raw: uniform ? raw.slice(0, kind.bytes) : raw };
    });
  });
  leaves.forEach((_, i) => {
    if (i === 0) {
      w.u8(1);
      w.i64(list.length);
      for (const a of list) { w.text(a.type); w.text(a.codec); }
      for (const [k, a] of [...list.entries()].sort((x, y) => (x[1].name < y[1].name ? -1 : 1))) { w.text(a.name); w.i64(k); }
      w.i64(groups.length);
      for (const [name, offset] of [...groups].sort((x, y) => (x[0] < y[0] ? -1 : 1))) { w.text(name); w.i64(offset); }
      writeMeta(w, meta);
    }
    parts[i].forEach((x, k) => { const { stride } = list[k]; w.i64(x.raw.length + 6); w.u8(EVEN); w.u8((stride > 1 ? STRIDED : 0) | (x.uniform ? UNIFORM : 0) | (blosc ? PAGED : 0)); w.u32(x.count); if (stride > 1) w.u32(stride); });
  });
  const pages = list.map((_, k) => {
    if (!blosc) return [];
    const out = [];
    let [held, n] = [[], 0];
    const close = () => { if (!n) return; const raw = new Uint8Array(n); let at = 0; for (const b of held) { raw.set(b, at); at += b.length; } const packed = bloscCompress(raw, 4); out.push({ raw: packed ?? raw, packed: packed ? packed.length : -n, full: n }); [held, n] = [[], 0]; };
    for (const p of parts) { if (n + p[k].raw.length > PAGE) close(); held.push(p[k].raw); n += p[k].raw.length; }
    close();
    for (const p of out) { w.i32(p.packed); if (p.packed > 0) w.i32(p.full); }
    return out;
  });
  leaves.forEach((l, i) => { w.raw(l.mask); w.u16(voxels[i].n); w.raw(voxels[i].raw); });
  list.forEach((_, k) => { if (blosc) for (const p of pages[k]) w.raw(p.raw); else for (const p of parts) { if (!p[k].uniform) w.u8(0); w.raw(p[k].raw); } });
}

/**
 * A grid of points for writeVDB. `position`: places (x, y, z …) in the volume's space; `attributes`: [{ name, type, data, codec? }] with a value per point;
 * `groups`: { name: 0/1 per point }. `voxel`: the side of a voxel; without it, one that holds about eight points. `codec`: how the places are packed.
 */
export function pointGrid({ name = 'points', position, attributes = [], groups = {}, voxel = null, codec = 'fxpt16', meta = {} }) {
  const count = position.length / 3;
  if (!voxel) {
    const size = [0, 1, 2].map((k) => { let [lo, hi] = [Infinity, -Infinity]; for (let i = k; i < position.length; i += 3) { if (position[i] < lo) lo = position[i]; if (position[i] > hi) hi = position[i]; } return count ? hi - lo : 0; });
    const most = Math.max(...size);
    voxel = most > 0 ? Math.max(most / 4096, Math.cbrt((size.reduce((a, s) => a * Math.max(s, most * 0.01), 1) * 8) / count)) : 0.1;
  }
  const cells = new Map();
  const index = new Float64Array(position.length);
  for (let i = 0; i < count; i++) {
    const c = [0, 1, 2].map((k) => { index[i * 3 + k] = position[i * 3 + k] / voxel; return Math.round(index[i * 3 + k]); });
    const origin = c.map((x) => Math.floor(x / 8) * 8);
    const key = origin.join();
    if (!cells.has(key)) cells.set(key, { origin, points: [] });
    cells.get(key).points.push([((c[0] - origin[0]) << 6) | ((c[1] - origin[1]) << 3) | (c[2] - origin[2]), i]);
  }
  const order = [];
  const leaves = leafOrder([...cells.values()]).map(({ origin, points }) => {
    points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const leaf = { origin, mask: new Uint8Array(64), values: new Int32Array(LEAF) };
    for (const [v, i] of points) { leaf.mask[v >> 3] |= 1 << (v & 7); leaf.values[v]++; order.push(i); }
    for (let v = 1; v < LEAF; v++) leaf.values[v] += leaf.values[v - 1];
    return leaf;
  });
  const sorted = (a, wide) => { const out = new a.constructor(a.length); order.forEach((i, q) => { for (let k = 0; k < wide; k++) out[q * wide + k] = a[i * wide + k]; }); return out; };
  return {
    name, type: 'ptdataidx32', class: 'unknown', half: false, meta, background: new Int32Array(1), tiles: [], leaves, transform: { type: 'UniformScaleMap', matrix: new Matrix4().makeScale(voxel, voxel, voxel) },
    points: { count, codec, position: Float32Array.from(sorted(index, 3)), attributes: attributes.map((a) => ({ ...a, stride: 1, wide: a.data.length / Math.max(1, count), data: sorted(a.data, a.data.length / Math.max(1, count)) })), groups: Object.fromEntries(Object.entries(groups).map(([k, on]) => [k, sorted(on, 1)])), meta: {} },
  };
}

/** Leaves in the order a tree has them: by blocks of 4096, then of 128, then of 8, each x before y before z. */
export function leafOrder(leaves) {
  const key = ({ origin }) => [4096, 128, 8].flatMap((s) => origin.map((x) => Math.floor(x / s)));
  return leaves.map((l) => ({ l, k: key(l) })).sort((a, b) => { for (let i = 0; i < 9; i++) if (a.k[i] !== b.k[i]) return a.k[i] - b.k[i]; return 0; }).map((x) => x.l);
}
