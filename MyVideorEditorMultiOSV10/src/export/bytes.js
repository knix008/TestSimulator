// Byte helpers shared by the export muxers and encoders: a growable writer with
// big- and little-endian integers, plus helpers that join byte arrays once.

const TWO_32 = 2 ** 32;
const textEncoder = new TextEncoder();

/** Growable byte buffer. Every write method returns `this` so calls chain. */
export class ByteWriter {
  constructor(capacity = 256) {
    this.buffer = new Uint8Array(Math.max(16, capacity));
    this.view = new DataView(this.buffer.buffer);
    this.length = 0;
  }

  reserve(count) {
    const needed = this.length + count;
    if (needed <= this.buffer.length) return;
    let size = this.buffer.length * 2;
    while (size < needed) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buffer.subarray(0, this.length));
    this.buffer = next;
    this.view = new DataView(next.buffer);
  }

  #put(count, fn) {
    this.reserve(count);
    fn(this.view, this.length);
    this.length += count;
    return this;
  }

  u8(v) { return this.#put(1, (d, p) => d.setUint8(p, v & 0xff)); }
  u16(v) { return this.#put(2, (d, p) => d.setUint16(p, v & 0xffff)); }
  u16le(v) { return this.#put(2, (d, p) => d.setUint16(p, v & 0xffff, true)); }
  i16(v) { return this.#put(2, (d, p) => d.setInt16(p, v)); }
  i16le(v) { return this.#put(2, (d, p) => d.setInt16(p, v, true)); }
  u24(v) { return this.u8(v >>> 16).u8(v >>> 8).u8(v); }
  u24le(v) { return this.u8(v).u8(v >>> 8).u8(v >>> 16); }
  u32(v) { return this.#put(4, (d, p) => d.setUint32(p, v >>> 0)); }
  u32le(v) { return this.#put(4, (d, p) => d.setUint32(p, v >>> 0, true)); }
  i32(v) { return this.#put(4, (d, p) => d.setInt32(p, v)); }
  i32le(v) { return this.#put(4, (d, p) => d.setInt32(p, v, true)); }
  f32le(v) { return this.#put(4, (d, p) => d.setFloat32(p, v, true)); }
  f64(v) { return this.#put(8, (d, p) => d.setFloat64(p, v)); }

  /** Unsigned 64-bit integer from a non-negative JS number (exact up to 2^53). */
  u64(v) {
    const hi = Math.floor(v / TWO_32);
    return this.u32(hi).u32(v - hi * TWO_32);
  }

  u64le(v) {
    const hi = Math.floor(v / TWO_32);
    return this.u32le(v - hi * TWO_32).u32le(hi);
  }

  ascii(text) {
    this.reserve(text.length);
    for (let i = 0; i < text.length; i++) this.buffer[this.length++] = text.charCodeAt(i) & 0xff;
    return this;
  }

  utf8(text) { return this.bytes(textEncoder.encode(text)); }

  bytes(data) {
    const u8 = toU8(data);
    this.reserve(u8.length);
    this.buffer.set(u8, this.length);
    this.length += u8.length;
    return this;
  }

  zeros(count) {
    this.reserve(count);
    this.buffer.fill(0, this.length, this.length + count);
    this.length += count;
    return this;
  }

  setU32(position, v) { this.view.setUint32(position, v >>> 0); return this; }
  setU32le(position, v) { this.view.setUint32(position, v >>> 0, true); return this; }

  /** A copy of the written bytes. */
  toBytes() { return this.buffer.slice(0, this.length); }
}

/** Runs `fn` on a fresh writer and returns the bytes it wrote. */
export function write(fn, capacity) {
  const writer = new ByteWriter(capacity);
  fn(writer);
  return writer.toBytes();
}

/** View any ArrayBuffer / typed array / DataView as a Uint8Array (no copy). */
export function toU8(data) {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && data instanceof SharedArrayBuffer)) {
    return new Uint8Array(data);
  }
  if (Array.isArray(data)) return Uint8Array.from(data);
  throw new TypeError('Expected bytes');
}

/** Flattens nested arrays of byte arrays, dropping null / undefined. */
export function flatten(parts, out = []) {
  for (const part of parts) {
    if (part == null) continue;
    if (Array.isArray(part)) flatten(part, out);
    else out.push(toU8(part));
  }
  return out;
}

export function byteLength(parts) {
  let total = 0;
  for (const part of flatten(parts)) total += part.length;
  return total;
}

/** Joins (nested) parts into one new Uint8Array with a single allocation. */
export function concat(parts) {
  const flat = flatten(parts);
  let total = 0;
  for (const part of flat) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of flat) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** ISO-BMFF box: 32-bit size (or 64-bit large size) + four-character type + payload. */
export function box(type, ...parts) {
  const flat = flatten(parts);
  let size = 8;
  for (const part of flat) size += part.length;
  const large = size > 0xffffffff;
  const header = write((w) => {
    if (large) w.u32(1).ascii(type).u64(size + 8);
    else w.u32(size).ascii(type);
  });
  return concat([header, flat]);
}

/** ISO-BMFF full box: box with a version byte and 24-bit flags. */
export function fullBox(type, version, flags, ...parts) {
  return box(type, write((w) => w.u8(version).u24(flags)), ...parts);
}

/** Owned copy of an encoded chunk's bytes (`{ data }` or `{ byteLength, copyTo }`). */
export function encodedChunkBytes(chunk) {
  if (chunk.data != null) return toU8(chunk.data).slice();
  const out = new Uint8Array(chunk.byteLength);
  chunk.copyTo(out);
  return out;
}
