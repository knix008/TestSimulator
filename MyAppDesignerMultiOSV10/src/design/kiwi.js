// Reading the binary containers of .fig design files: a ZIP archive (canvas.fig, meta.json, images/…)
// or the bare canvas, which is an 8-byte header, a version and length-prefixed chunks. Chunk 0 is a
// "kiwi" binary schema, chunk 1 the message it describes; each chunk is zstd or raw-deflate
// compressed. The schema is read from the file itself, so the decoder follows whatever fields the
// writer used; unknown fields are kept as they come.
import { decompress as zstdDecompress } from '../vendor/zstd.js';

// ───────────────────────── bytes

class Reader {
  constructor(bytes) { this.bytes = bytes; this.at = 0; }

  byte() {
    if (this.at >= this.bytes.length) throw new Error('Unexpected end of data');
    return this.bytes[this.at++];
  }

  bytesOf(length) {
    if (this.at + length > this.bytes.length) throw new Error('Unexpected end of data');
    const out = this.bytes.subarray(this.at, this.at + length);
    this.at += length;
    return out;
  }

  varUint() {
    let value = 0;
    let shift = 0;
    for (;;) {
      const b = this.byte();
      value |= (b & 127) << shift;
      shift += 7;
      if (!(b & 128) || shift >= 35) break;
    }
    return value >>> 0;
  }

  varInt() {
    const v = this.varUint();
    return v & 1 ? ~(v >>> 1) : v >>> 1;
  }

  /** Floats are stored with the exponent first, so 0 takes one byte. */
  varFloat() {
    const first = this.byte();
    if (first === 0) return 0;
    let bits = first | (this.byte() << 8) | (this.byte() << 16) | (this.byte() << 24);
    bits = (bits << 23) | (bits >>> 9);
    FLOAT_VIEW.setUint32(0, bits >>> 0, true);
    return FLOAT_VIEW.getFloat32(0, true);
  }

  varUint64() {
    let value = 0n;
    let shift = 0n;
    for (let i = 0; i < 9; i++) {
      const b = this.byte();
      if (i === 8) { value |= BigInt(b) << shift; break; }
      value |= BigInt(b & 127) << shift;
      if (!(b & 128)) break;
      shift += 7n;
    }
    return value;
  }

  varInt64() {
    const v = this.varUint64();
    return v & 1n ? ~(v >> 1n) : v >> 1n;
  }

  string() {
    const start = this.at;
    while (this.at < this.bytes.length && this.bytes[this.at] !== 0) this.at++;
    const text = UTF8.decode(this.bytes.subarray(start, this.at));
    this.at++;
    return text;
  }
}

const FLOAT_VIEW = new DataView(new ArrayBuffer(4));
const UTF8 = new TextDecoder();

// ───────────────────────── schema

const PRIMITIVES = ['bool', 'byte', 'int', 'uint', 'float', 'string', 'int64', 'uint64'];
const KINDS = ['ENUM', 'STRUCT', 'MESSAGE'];

/** The schema a binary chunk describes: { definitions: [{ name, kind, fields: [{ name, type, isArray, value }] }] }. */
export function decodeSchema(bytes) {
  const r = new Reader(bytes);
  const definitions = [];
  const count = r.varUint();
  for (let i = 0; i < count; i++) {
    const name = r.string();
    const kind = KINDS[r.byte()];
    if (!kind) throw new Error('Not a binary schema');
    const fieldCount = r.varUint();
    const fields = [];
    for (let j = 0; j < fieldCount; j++) {
      const fieldName = r.string();
      const type = r.varInt();
      const isArray = Boolean(r.byte() & 1);
      const value = r.varUint();
      fields.push({ name: fieldName, type, isArray, value });
    }
    definitions.push({ name, kind, fields });
  }
  for (const def of definitions) {
    for (const f of def.fields) {
      if (f.type < 0) f.type = PRIMITIVES[~f.type];
      else if (definitions[f.type]) f.type = definitions[f.type].name;
      else throw new Error('Broken schema');
    }
  }
  return { definitions };
}

/** A decoder for one root type of a schema: (bytes) → plain object. */
export function compileDecoder(schema, rootName = 'Message') {
  const byName = new Map(schema.definitions.map((d) => [d.name, d]));
  const prepared = new Map();
  for (const def of schema.definitions) {
    if (def.kind === 'ENUM') prepared.set(def.name, { def, names: new Map(def.fields.map((f) => [f.value, f.name])) });
    else if (def.kind === 'MESSAGE') prepared.set(def.name, { def, byValue: new Map(def.fields.map((f) => [f.value, f])) });
    else prepared.set(def.name, { def });
  }
  if (!byName.has(rootName)) throw new Error(`The schema has no ${rootName}`);

  const readValue = (r, type) => {
    switch (type) {
      case 'bool': return r.byte() !== 0;
      case 'byte': return r.byte();
      case 'int': return r.varInt();
      case 'uint': return r.varUint();
      case 'float': return r.varFloat();
      case 'string': return r.string();
      case 'int64': return r.varInt64();
      case 'uint64': return r.varUint64();
      default: return readDef(r, type);
    }
  };
  const readField = (r, f) => {
    if (!f.isArray) return readValue(r, f.type);
    const length = r.varUint();
    if (f.type === 'byte') return r.bytesOf(length).slice();
    const list = new Array(length);
    for (let i = 0; i < length; i++) list[i] = readValue(r, f.type);
    return list;
  };
  const readDef = (r, name) => {
    const p = prepared.get(name);
    const { def } = p;
    if (def.kind === 'ENUM') {
      const v = r.varUint();
      return p.names.get(v) ?? v;
    }
    const out = {};
    if (def.kind === 'STRUCT') {
      for (const f of def.fields) out[f.name] = readField(r, f);
      return out;
    }
    for (;;) {
      const v = r.varUint();
      if (v === 0) return out;
      const f = p.byValue.get(v);
      if (!f) throw new Error(`Unknown field ${v} in ${def.name}`);
      out[f.name] = readField(r, f);
    }
  };
  return (bytes) => readDef(new Reader(bytes), rootName);
}

// ───────────────────────── compression

const isZstd = (b) => b.length > 3 && b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd;

async function streamThrough(bytes, format, kind = 'decompress') {
  const Stream = kind === 'decompress' ? globalThis.DecompressionStream : globalThis.CompressionStream;
  if (!Stream) throw new Error('This browser cannot decompress data');
  const stream = new Blob([bytes]).stream().pipeThrough(new Stream(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Raw deflate (or a zlib stream), zstd, or the bytes themselves when they are not compressed. */
export async function inflateChunk(bytes) {
  if (isZstd(bytes)) return zstdDecompress(bytes);
  if (bytes.length > 1 && (bytes[0] & 0x0f) === 8 && ((bytes[0] << 8) | bytes[1]) % 31 === 0) {
    try { return await streamThrough(bytes, 'deflate'); } catch { /* not a zlib stream after all */ }
  }
  return streamThrough(bytes, 'deflate-raw');
}

export const deflateRaw = (bytes) => streamThrough(bytes, 'deflate-raw', 'compress');

// ───────────────────────── ZIP

const u16 = (b, at) => b[at] | (b[at + 1] << 8);
const u32 = (b, at) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

export const isZip = (b) => b.length > 3 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4;

/** The entries of a ZIP archive: Map(name → { method, size, read() → Promise<Uint8Array> }), from the central directory. */
export function readZip(bytes) {
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 5 && bytes[i + 3] === 6) { end = i; break; }
  }
  if (end < 0) throw new Error('Not a ZIP archive');
  let count = u16(bytes, end + 10);
  let at = u32(bytes, end + 16);
  const entries = new Map();
  while (count-- > 0 && u32(bytes, at) === 0x02014b50) {
    const method = u16(bytes, at + 10);
    const compressedSize = u32(bytes, at + 20);
    const size = u32(bytes, at + 24);
    const nameLength = u16(bytes, at + 28);
    const extraLength = u16(bytes, at + 30);
    const commentLength = u16(bytes, at + 32);
    const local = u32(bytes, at + 42);
    const name = UTF8.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extraLength + commentLength;
    const dataAt = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
    const raw = bytes.subarray(dataAt, dataAt + compressedSize);
    entries.set(name, {
      method, size,
      read: async () => {
        if (method === 0) return raw.slice();
        if (method === 8) return streamThrough(raw, 'deflate-raw');
        throw new Error(`Unsupported ZIP compression (${method}) for ${name}`);
      },
    });
  }
  return entries;
}

// ───────────────────────── the canvas container

const HEADERS = { 'fig-kiwi': 'design', 'fig-jam.': 'board', 'fig-deck': 'slides' };

/** What kind of canvas bytes are ('design', 'board', 'slides') or null. */
export function canvasKind(bytes) {
  if (!bytes || bytes.length < 12) return null;
  return HEADERS[String.fromCharCode(...bytes.subarray(0, 8))] ?? null;
}

/** The decoded message of a canvas: { kind, version, schema, message }. */
export async function readCanvas(bytes) {
  const kind = canvasKind(bytes);
  if (!kind) throw new Error('Not a design canvas');
  const version = u32(bytes, 8);
  const chunks = [];
  let at = 12;
  while (at + 4 <= bytes.length) {
    const length = u32(bytes, at);
    at += 4;
    chunks.push(bytes.subarray(at, at + length));
    at += length;
  }
  if (chunks.length < 2) throw new Error('The design file has no content');
  const schema = decodeSchema(await inflateChunk(chunks[0]));
  const message = compileDecoder(schema)(await inflateChunk(chunks[1]));
  return { kind, version, schema, message };
}

/**
 * Opens a .fig file (archive or bare canvas): { kind, version, message, images: Map(hash → bytes), meta }.
 * Images are read lazily by hash through `image(hash)`.
 */
export async function readDesignArchive(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (isZip(bytes)) {
    const entries = readZip(bytes);
    const canvasEntry = entries.get('canvas.fig') ?? [...entries.entries()].find(([name]) => /\.fig$/i.test(name))?.[1];
    if (!canvasEntry) throw new Error('The archive holds no design canvas');
    const canvas = await readCanvas(await canvasEntry.read());
    let meta = null;
    const metaEntry = entries.get('meta.json');
    if (metaEntry) { try { meta = JSON.parse(UTF8.decode(await metaEntry.read())); } catch { meta = null; } }
    const image = async (hash) => {
      const entry = entries.get(`images/${hash}`);
      return entry ? entry.read() : null;
    };
    return { ...canvas, meta, image };
  }
  const canvas = await readCanvas(bytes);
  return { ...canvas, meta: null, image: async () => null };
}

/** Whether the bytes look like a .fig design file. */
export function isDesignArchive(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (canvasKind(b)) return true;
  if (!isZip(b)) return false;
  try { return [...readZip(b).keys()].some((name) => name === 'canvas.fig' || /\.fig$/i.test(name)); } catch { return false; }
}
