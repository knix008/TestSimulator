// What a simulation reckoned, as bytes and back: any tree of plain values, with its long lists of numbers apart from it, so that they pack well.
// Numbers that are no whole ones are kept in single precision, as the caches of simulations are; everything else comes back as it was.
import { fromBytes, toBytes } from './bytes64.js';
import { inflateZlib } from './inflate.js';
import { deflateZlib } from './packers.js';

const ARRAYS = { Float32Array, Float64Array, Int32Array, Uint32Array, Int16Array, Uint16Array, Int8Array, Uint8Array, Uint8ClampedArray };
const SHORT = 8;
const MAGIC = 0x4d495343; // "CSIM"
const isNumber = (x) => typeof x === 'number';
/** The kind of array that holds these numbers. */
function kindOf(list) {
  let [low, high] = [0, 0];
  for (const x of list) { if (!Number.isInteger(x) || Object.is(x, -0)) return 'Float32Array'; if (x < low) low = x; if (x > high) high = x; }
  if (low >= 0) return high < 256 ? 'Uint8Array' : high < 65536 ? 'Uint16Array' : high < 2 ** 32 ? 'Uint32Array' : 'Float64Array';
  return low >= -32768 && high < 32768 ? 'Int16Array' : low >= -(2 ** 31) && high < 2 ** 31 ? 'Int32Array' : 'Float64Array';
}
const named = (list) => Object.keys(list).length > list.length;
const namesOf = (list) => Object.keys(list).slice(list.length);

/** Bytes of one kind beside each other: the first of every number, then the second of every number… */
function spread(bytes, size) { if (size < 2) return bytes; const n = bytes.length / size; const out = new Uint8Array(bytes.length); for (let b = 0, q = 0; b < size; b++) for (let i = 0; i < n; i++) out[q++] = bytes[i * size + b]; return out; }
function gather(bytes, size) { if (size < 2) return bytes.slice(); const n = bytes.length / size; const out = new Uint8Array(bytes.length); for (let b = 0, q = 0; b < size; b++) for (let i = 0; i < n; i++) out[i * size + b] = bytes[q++]; return out; }

export function packValue(value) {
  const blocks = [];
  let size = 0;
  const column = (data) => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const at = size;
    blocks.push([at, spread(bytes, data.BYTES_PER_ELEMENT)]);
    size += bytes.length;
    return [data.constructor.name, at, data.length];
  };
  const numbers = (list) => { const A = ARRAYS[kindOf(list)]; return column(A.from(list)); };
  const write = (x) => {
    if (isNumber(x)) return Number.isFinite(x) && !Object.is(x, -0) ? x : { $n: String(Object.is(x, -0) ? '-0' : x) };
    if (x === undefined) return { $u: 1 };
    if (x === null || typeof x !== 'object') return x;
    if (ARRAYS[x.constructor?.name]) return { $a: column(x) };
    if (x instanceof Map) return { $m: [...x].map(([k, v]) => [write(k), write(v)]) };
    if (!Array.isArray(x)) return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, write(v)]));
    if (named(x)) return { $w: write([...x]), $k: Object.fromEntries(namesOf(x).map((k) => [k, write(x[k])])) };
    if (x.length < SHORT) return Array.from(x, write);
    if (x.every(isNumber)) return { $l: numbers(x) };
    if (x.every((y) => Array.isArray(y) && y.length === x[0].length && y.length && y.length < 17 && y.every(isNumber))) {
      const names = namesOf(x[0]);
      const same = names.join();
      if (x.every((y) => namesOf(y).join() === same)) return { $r: numbers(x.flat()), $s: x[0].length, ...(names.length ? { $k: Object.fromEntries(names.map((k) => [k, write(x.map((y) => y[k]))])) } : {}) };
    }
    return Array.from(x, write);
  };
  const head = new TextEncoder().encode(JSON.stringify(write(value)) ?? 'null');
  const out = new Uint8Array(8 + head.length + size);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true); view.setUint32(4, head.length, true);
  out.set(head, 8);
  for (const [at, bytes] of blocks) out.set(bytes, 8 + head.length + at);
  const small = deflateZlib(out);
  // What does not get smaller stays as it is: such bytes begin with the name above.
  return small.length < out.length ? small : out;
}

export function openValue(input) {
  const named4 = (b) => b.length > 8 && new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0, true) === MAGIC;
  const bytes = named4(input) ? input : inflateZlib(input);
  if (!named4(bytes)) throw new Error('This is not the cache of a simulation');
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true);
  const base = 8 + length;
  const column = ([name, at, n]) => { const A = ARRAYS[name]; const size = A.BYTES_PER_ELEMENT; if (base + at + n * size > bytes.length) throw new Error('The cache of a simulation is cut short'); return new A(gather(bytes.subarray(base + at, base + at + n * size), size).buffer, 0, n); };
  const read = (x) => {
    if (x === null || typeof x !== 'object') return x;
    if (Array.isArray(x)) return x.map(read);
    if (x.$n) return Number(x.$n);
    if (x.$u) return undefined;
    if (x.$a) return column(x.$a);
    if (x.$m) return new Map(x.$m.map(([k, v]) => [read(k), read(v)]));
    if (x.$l) return Array.from(column(x.$l));
    const more = x.$k && Object.entries(x.$k).map(([k, v]) => [k, read(v)]);
    if (x.$w) return Object.assign(read(x.$w), Object.fromEntries(more));
    if (x.$r) {
      const [flat, wide] = [column(x.$r), x.$s];
      const out = new Array(flat.length / wide);
      for (let i = 0; i < out.length; i++) { const row = new Array(wide); for (let k = 0; k < wide; k++) row[k] = flat[i * wide + k]; for (const [k, v] of more ?? []) row[k] = v[i]; out[i] = row; }
      return out;
    }
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, read(v)]));
  };
  return read(JSON.parse(new TextDecoder().decode(bytes.subarray(8, base))));
}
export const packText = (value) => toBytes(packValue(value));
export const openText = (text) => openValue(fromBytes(text));
