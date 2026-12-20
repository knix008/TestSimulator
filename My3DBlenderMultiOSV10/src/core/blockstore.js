// The long lists of numbers of a document (vertices, faces, UVs, colours, masks, weights …) as the steps of undo keep them: in typed arrays, each version
// of a list as what differs from the next one. Of versions that hang together only one is held whole; going from one to another turns it over in place.

/** Lists shorter than this stay in the text of the document. */
export const LONG = 1024;
/** A list of which more than this share changed is kept whole. */
const SHARE = 0.4;

const number = (x) => typeof x === 'number' || x == null;
const same = (a, b) => a === b || (a !== a && b !== b);
const clean = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : NaN);
const whole = (x) => Number.isInteger(x) && x >= -2147483648 && x <= 2147483647 && !Object.is(x, -0);

/** A map from places to numbers ({ 3: 0.5, 7: 1 }, the weights of a group) as a list with nothing where it has none; null when it is something else. */
export function listOfMap(map, n) {
  const out = new Float64Array(n).fill(NaN);
  for (const key in map) { const i = Number(key); const x = map[key]; if (!(i >= 0 && i < n) || !Number.isInteger(i) || !Number.isFinite(x)) return null; out[i] = x; }
  return out;
}
export const mapOfList = (list) => { const out = {}; for (let i = 0; i < list.length; i++) if (list[i] != null && list[i] === list[i]) out[i] = list[i]; return out; };

/**
 * A list as typed numbers, or null when it holds anything else: { kind, n, size, inner, lens, starts, data }. Kinds: FLAT numbers, BOOL, ROWS of numbers,
 * DEEP (faces of corners of numbers). `size`: how many numbers an item has when all have as many; else `starts` says where each begins. Nothing is NaN.
 */
export function packed(list) {
  const n = list.length;
  if (list instanceof Float64Array) return { kind: 'FLAT', n, size: 1, inner: 1, lens: null, starts: null, data: list.slice() };
  const first = list.find((x) => x != null);
  if (typeof first === 'boolean') {
    const data = new Uint8Array(n);
    for (let i = 0; i < n; i++) { const x = list[i]; if (x === true) data[i] = 1; else if (x !== false) return null; }
    return { kind: 'BOOL', n, size: 1, inner: 1, lens: null, starts: null, data };
  }
  if (number(first)) {
    let ints = true;
    for (let i = 0; i < n; i++) { const x = list[i]; if (!number(x)) return null; if (ints && !whole(x)) ints = false; }
    const data = ints ? new Int32Array(n) : new Float64Array(n);
    for (let i = 0; i < n; i++) data[i] = ints ? list[i] : clean(list[i]);
    return { kind: 'FLAT', n, size: 1, inner: 1, lens: null, starts: null, data };
  }
  if (!Array.isArray(first) || !first.length) return null;
  const deep = Array.isArray(first[0]);
  const inner = deep ? first[0].length : 1;
  if (!inner) return null;
  // How long each item is; −1 for one that is not there.
  const lens = new Int32Array(n);
  let even = true;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const row = list[i];
    if (row == null) { lens[i] = -1; even = false; continue; }
    if (!Array.isArray(row)) return null;
    lens[i] = row.length;
    total += row.length;
    if (row.length !== first.length) even = false;
  }
  let data = deep ? new Float64Array(total * inner) : new Int32Array(total);
  let starts = null;
  if (!even) { starts = new Int32Array(n + 1); for (let i = 0; i < n; i++) starts[i + 1] = starts[i] + Math.max(0, lens[i]) * inner; }
  let ints = !deep;
  let o = 0;
  for (let i = 0; i < n; i++) {
    const row = list[i];
    if (row == null) continue;
    for (let k = 0; k < row.length; k++) {
      const x = row[k];
      if (deep) {
        if (!Array.isArray(x) || x.length !== inner) return null;
        for (let j = 0; j < inner; j++) { if (!number(x[j])) return null; data[o++] = clean(x[j]); }
        continue;
      }
      if (ints && !whole(x)) { data = Float64Array.from(data); ints = false; }
      if (!ints && !number(x)) return null;
      data[o++] = ints ? x : clean(x);
    }
  }
  return { kind: deep ? 'DEEP' : 'ROWS', n, size: even ? first.length * inner : 0, inner, lens: even ? null : lens, starts, data };
}

const startOf = (p, i) => (p.starts ? p.starts[i] : i * p.size);
const endOf = (p, i) => (p.starts ? p.starts[i + 1] : (i + 1) * p.size);

/** One item of a packed list as it stands in the document. */
function itemOf(p, i) {
  const { data, kind } = p;
  if (kind === 'FLAT') { const x = data[i]; return x !== x ? null : x; }
  if (kind === 'BOOL') return data[i] === 1;
  if (p.lens && p.lens[i] < 0) return null;
  const [a, b] = [startOf(p, i), endOf(p, i)];
  const out = [];
  if (kind === 'ROWS') for (let o = a; o < b; o++) { const x = data[o]; out.push(x !== x ? null : x); }
  else for (let o = a; o < b; o += p.inner) { const c = []; for (let j = 0; j < p.inner; j++) { const x = data[o + j]; c.push(x !== x ? null : x); } out.push(c); }
  return out;
}
export function unpacked(p) {
  const out = new Array(p.n);
  const { data } = p;
  if (p.kind === 'ROWS' && p.size === 3 && data instanceof Int32Array) { for (let i = 0, o = 0; i < p.n; i++, o += 3) out[i] = [data[o], data[o + 1], data[o + 2]]; return out; }
  for (let i = 0; i < p.n; i++) out[i] = itemOf(p, i);
  return out;
}

/** Whether item `i` of a list is the one that is packed. Null when its form is another, so that its numbers cannot go in that place. */
function holds(p, list, i) {
  const { data, kind } = p;
  const x = list[i];
  if (kind === 'FLAT') { if (x === data[i]) return true; return number(x) ? same(clean(x), data[i]) : null; }
  if (kind === 'BOOL') return typeof x === 'boolean' ? (x ? 1 : 0) === data[i] : null;
  const len = p.lens ? p.lens[i] : p.size / p.inner;
  if (x == null) return len < 0 ? true : null;
  if (len < 0 || x.length !== len) return null;
  let o = startOf(p, i);
  let equal = true;
  if (kind === 'ROWS') {
    for (let k = 0; k < len; k++, o++) { const y = x[k]; if (y !== data[o]) { if (!number(y)) return null; if (!same(clean(y), data[o])) equal = false; } }
    return equal;
  }
  for (let k = 0; k < len; k++) {
    const c = x[k];
    if (c?.length !== p.inner) return null;
    for (let j = 0; j < p.inner; j++, o++) if (c[j] !== data[o]) { if (!number(c[j])) return null; if (!same(clean(c[j]), data[o])) equal = false; }
  }
  return equal;
}
function write(p, list, i) {
  const { data, kind } = p;
  const x = list[i];
  const put = data instanceof Float64Array ? clean : Number;
  if (kind === 'FLAT' || kind === 'BOOL') { data[i] = put(x); return; }
  if (x == null) return;
  let o = startOf(p, i);
  for (const y of x) if (kind === 'ROWS') data[o++] = put(y); else for (const z of y) data[o++] = put(z);
}
/** Whether the numbers of an item fit into the typed array as it is. */
const fits = (p, list, i) => { if (!(p.data instanceof Int32Array)) return true; const x = list[i]; return p.kind === 'FLAT' ? whole(x) : x == null || x.every(whole); };

// ─────────────── pictures: squares of pixels

const SIDE = 64;
const tilesOf = (width, height) => Math.ceil(width / SIDE) * Math.ceil(height / SIDE);
/** Calls `fn(from, to)` for each run of bytes of a square. */
function runs(p, i, fn) {
  const across = Math.ceil(p.width / SIDE);
  const [x, y] = [(i % across) * SIDE, Math.floor(i / across) * SIDE];
  const end = Math.min(p.width, x + SIDE);
  for (let row = y; row < Math.min(p.height, y + SIDE); row++) fn((row * p.width + x) * 4, (row * p.width + end) * 4);
}
/** The squares some boxes touch. */
export function squares(width, height, boxes) {
  const across = Math.ceil(width / SIDE);
  const out = new Set();
  for (const { x0, y0, x1, y1 } of boxes) for (let y = Math.max(0, y0 >> 6); y <= Math.min(height - 1, y1) >> 6; y++) for (let x = Math.max(0, x0 >> 6); x <= Math.min(width - 1, x1) >> 6; x++) out.add(y * across + x);
  return out;
}

export class BlockStore {
  constructor() { this.next = 1; this.nodes = new Map(); }

  clear() { this.nodes.clear(); }

  /** A version of its own, held whole. */
  add(p) {
    const id = this.next++;
    this.nodes.set(id, { id, body: { at: id, p }, steps: new Map() });
    return id;
  }

  /** The version a list is: `was` when nothing differs from it, else a new one; null when the list cannot be packed. `where`: the only places that may differ. */
  put(list, was = null, where = null) {
    const p = was != null && this.nodes.has(was) ? this.turn(was) : null;
    if (p && p.n === list.length) {
      const changed = [];
      const most = p.n * SHARE;
      let other = false;
      const look = (i) => { const is = holds(p, list, i); if (is === null || (!is && !fits(p, list, i))) other = true; else if (!is) changed.push(i); };
      if (where) { for (const i of where) { look(i); if (other || changed.length > most) break; } } else for (let i = 0; i < p.n && !other && changed.length <= most; i++) look(i);
      if (!other && changed.length <= most) {
        if (!changed.length) return was;
        const index = Int32Array.from(changed).sort();
        const before = this.cut(p, index);
        for (const i of index) write(p, list, i);
        const after = this.cut(p, index);
        return this.follow(was, index, before, after);
      }
    }
    const made = packed(list);
    return made && this.add(made);
  }

  /** The same for a picture: `rgba` as bytes. `where`: the squares that may differ, or null for all. */
  putPixels({ width, height, rgba }, was = null, where = null) {
    const p = was != null && this.nodes.has(was) ? this.turn(was) : null;
    if (p?.kind === 'PIXELS' && p.width === width && p.height === height) {
      const bytes = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.length);
      const changed = [];
      for (const i of where ?? Array(p.n).keys()) { let equal = true; runs(p, i, (a, b) => { for (let o = a; equal && o < b; o++) if (bytes[o] !== p.data[o]) equal = false; }); if (!equal) changed.push(i); }
      if (!changed.length) return was;
      const index = Int32Array.from(changed).sort();
      const before = this.cut(p, index);
      for (const i of index) runs(p, i, (a, b) => p.data.set(bytes.subarray(a, b), a));
      return this.follow(was, index, before, this.cut(p, index));
    }
    return this.add({ kind: 'PIXELS', n: tilesOf(width, height), width, height, data: Uint8Array.from(rgba), lens: null, starts: null });
  }

  /** A new version made from `was` by what is in `after`. */
  follow(was, index, before, after) {
    const id = this.next++;
    const node = this.nodes.get(was);
    const step = { a: was, b: id, index, before, after };
    node.steps.set(id, step);
    this.nodes.set(id, { id, body: node.body, steps: new Map([[was, step]]) });
    node.body.at = id;
    return id;
  }

  /** Puts a version of a picture into bytes: only the squares that differ from `from`, the version they are, when the two hang together. Returns the squares, or null for all. */
  layPixels(rgba, id, from = null) {
    const way = from == null ? null : this.way(from, id);
    const p = this.turn(id);
    if (!way) { rgba.set(p.data); return null; }
    const places = new Set(way.flatMap(({ step }) => [...step.index]));
    for (const i of places) runs(p, i, (a, b) => rgba.set(p.data.subarray(a, b), a));
    return places;
  }

  cut(p, index) {
    if (p.kind === 'PIXELS') { const parts = []; let o = 0; for (const i of index) runs(p, i, (a, b) => { parts.push([a, b]); o += b - a; }); const out = new Uint8Array(o); o = 0; for (const [a, b] of parts) { out.set(p.data.subarray(a, b), o); o += b - a; } return out; }
    let size = 0;
    for (const i of index) size += endOf(p, i) - startOf(p, i);
    const out = new p.data.constructor(size);
    let o = 0;
    for (const i of index) for (let k = startOf(p, i); k < endOf(p, i); k++) out[o++] = p.data[k];
    return out;
  }

  /** The steps between two versions, each with the version it leads to; null when they have nothing to do with each other. */
  way(from, to) {
    const [a, b] = [this.nodes.get(from), this.nodes.get(to)];
    if (!a || !b || a.body !== b.body) return null;
    const back = new Map([[from, null]]);
    const queue = [from];
    for (let i = 0; i < queue.length && !back.has(to); i++) for (const [next, step] of this.nodes.get(queue[i]).steps) if (!back.has(next)) { back.set(next, { prev: queue[i], step }); queue.push(next); }
    const out = [];
    for (let at = to; at !== from; at = back.get(at).prev) out.unshift({ step: back.get(at).step, to: at });
    return out;
  }

  /** Holds a version whole and gives its numbers. */
  turn(id) {
    const { body } = this.nodes.get(id);
    if (body.at === id) return body.p;
    for (const { step, to } of this.way(body.at, id)) {
      const values = to === step.b ? step.after : step.before;
      const { p } = body;
      let o = 0;
      if (p.kind === 'PIXELS') for (const i of step.index) runs(p, i, (a, b) => { p.data.set(values.subarray(o, o + b - a), a); o += b - a; });
      else for (const i of step.index) for (let k = startOf(p, i); k < endOf(p, i); k++) p.data[k] = values[o++];
      body.at = to;
    }
    return body.p;
  }

  /** Whether a list is this version. */
  is(list, id) { const p = this.nodes.has(id) ? this.turn(id) : null; if (!p || p.n !== list.length) return false; for (let i = 0; i < p.n; i++) if (!holds(p, list, i)) return false; return true; }

  /** The list of a version, made anew. */
  read(id) { return unpacked(this.turn(id)); }

  /** The list of a version made from that of another, with what did not change shared: { list, index }, or null when they have nothing to do with each other. */
  readFrom(list, from, to) {
    const way = this.way(from, to);
    if (!way) return null;
    const p = this.turn(to);
    const places = new Set();
    for (const { step } of way) for (const i of step.index) places.add(i);
    const out = list.slice();
    for (const i of places) out[i] = itemOf(p, i);
    return { list: out, index: Int32Array.from(places) };
  }

  /** Lets go of every version that is not in `used` and that nothing in use hangs on. */
  prune(used) {
    const queue = [...this.nodes.keys()].filter((id) => !used.has(id));
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i];
      const node = this.nodes.get(id);
      if (!node || node.steps.size > 1) continue;
      for (const next of node.steps.keys()) {
        if (node.body.at === id) this.turn(next);
        this.nodes.get(next).steps.delete(id);
        if (!used.has(next)) queue.push(next);
      }
      this.nodes.delete(id);
    }
  }

  /** How many bytes all of it takes. */
  get bytes() {
    let sum = 0;
    const seen = new Set();
    for (const { body, steps, id } of this.nodes.values()) {
      if (!seen.has(body)) { seen.add(body); const { data, lens, starts } = body.p; sum += data.byteLength + (lens?.byteLength ?? 0) + (starts?.byteLength ?? 0); }
      for (const s of steps.values()) if (s.b === id) sum += s.index.byteLength + s.before.byteLength + s.after.byteLength;
    }
    return sum;
  }
}
