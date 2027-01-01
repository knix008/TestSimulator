// Buffer as the tests use it: bytes with text encodings (utf8, utf16le, base64, latin1, hex, ascii), searching,
// comparing and reading / writing integers. A Uint8Array underneath.
import { fromBase64, toBase64 } from '../host.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const norm = (encoding) => String(encoding ?? 'utf8').toLowerCase().replace('-', '');

function bytesOf(text, encoding) {
  switch (norm(encoding)) {
    case 'base64':
    case 'base64url':
      return fromBase64(String(text).replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, ''));
    case 'hex': {
      const out = new Uint8Array(Math.floor(text.length / 2));
      for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(text.slice(i * 2, i * 2 + 2), 16);
      return out;
    }
    case 'utf16le':
    case 'ucs2': {
      const value = String(text);
      const out = new Uint8Array(value.length * 2);
      for (let i = 0; i < value.length; i++) { const c = value.charCodeAt(i); out[i * 2] = c & 0xff; out[i * 2 + 1] = c >> 8; }
      return out;
    }
    case 'latin1':
    case 'binary':
    case 'ascii': {
      const out = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
      return out;
    }
    default:
      return encoder.encode(String(text));
  }
}

export class Buffer extends Uint8Array {
  static from(value, encodingOrOffset, length) {
    if (typeof value === 'string') return Buffer.wrap(bytesOf(value, encodingOrOffset));
    if (value instanceof ArrayBuffer) return new Buffer(value, encodingOrOffset ?? 0, length ?? value.byteLength - (encodingOrOffset ?? 0));
    if (ArrayBuffer.isView(value)) return Buffer.wrap(new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice());
    if (Array.isArray(value)) return Buffer.wrap(Uint8Array.from(value));
    if (value?.type === 'Buffer' && Array.isArray(value.data)) return Buffer.wrap(Uint8Array.from(value.data));
    throw new TypeError('Buffer.from: unsupported value');
  }

  /** The same bytes seen as a Buffer (no copy). */
  static wrap(bytes) {
    return new Buffer(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  static alloc(size, fill = 0) {
    const b = new Buffer(size);
    if (fill) b.fill(typeof fill === 'string' ? fill.charCodeAt(0) : fill);
    return b;
  }

  static allocUnsafe(size) {
    return new Buffer(size);
  }

  static concat(list, total) {
    const length = total ?? list.reduce((sum, part) => sum + part.length, 0);
    const out = new Buffer(length);
    let at = 0;
    for (const part of list) {
      out.set(part.subarray(0, Math.min(part.length, length - at)), at);
      at += part.length;
      if (at >= length) break;
    }
    return out;
  }

  static byteLength(value, encoding) {
    return typeof value === 'string' ? bytesOf(value, encoding).length : value.byteLength;
  }

  static isBuffer(value) {
    return value instanceof Buffer;
  }

  static compare(a, b) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    return Math.sign(a.length - b.length);
  }

  toString(encoding, start = 0, end = this.length) {
    const part = this.subarray(start, end);
    switch (norm(encoding)) {
      case 'base64':
        return toBase64(part);
      case 'base64url':
        return toBase64(part).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      case 'hex':
        return Array.from(part, (b) => b.toString(16).padStart(2, '0')).join('');
      case 'latin1':
      case 'binary':
        return Array.from(part, (b) => String.fromCharCode(b)).join('');
      case 'ascii':
        return Array.from(part, (b) => String.fromCharCode(b & 0x7f)).join('');
      case 'utf16le':
      case 'ucs2': {
        let text = '';
        for (let i = 0; i + 1 < part.length; i += 2) text += String.fromCharCode(part[i] | (part[i + 1] << 8));
        return text;
      }
      default:
        return decoder.decode(part);
    }
  }

  toJSON() {
    return { type: 'Buffer', data: Array.from(this) };
  }

  equals(other) {
    return Buffer.compare(this, other) === 0;
  }

  /** Node's slice is a view, like subarray. */
  slice(start, end) {
    return this.subarray(start, end);
  }

  indexOf(value, from = 0, encoding) {
    if (typeof value === 'number') return super.indexOf(value, from);
    const needle = typeof value === 'string' ? bytesOf(value, encoding) : value;
    if (!needle.length) return Math.min(from, this.length);
    const first = needle[0];
    for (let i = Math.max(0, from); i <= this.length - needle.length; i++) {
      if (this[i] !== first) continue;
      let j = 1;
      while (j < needle.length && this[i + j] === needle[j]) j++;
      if (j === needle.length) return i;
    }
    return -1;
  }

  includes(value, from = 0, encoding) {
    return this.indexOf(value, from, encoding) !== -1;
  }

  write(text, offset = 0, length, encoding) {
    const bytes = bytesOf(text, typeof length === 'string' ? length : encoding).subarray(0, typeof length === 'number' ? length : undefined);
    this.set(bytes.subarray(0, this.length - offset), offset);
    return Math.min(bytes.length, this.length - offset);
  }

  copy(target, targetStart = 0, sourceStart = 0, sourceEnd = this.length) {
    const part = this.subarray(sourceStart, sourceEnd);
    target.set(part.subarray(0, target.length - targetStart), targetStart);
    return Math.min(part.length, target.length - targetStart);
  }

  view() {
    return new DataView(this.buffer, this.byteOffset, this.byteLength);
  }

  readUInt8(at = 0) { return this[at]; }
  readUInt16LE(at = 0) { return this.view().getUint16(at, true); }
  readUInt16BE(at = 0) { return this.view().getUint16(at, false); }
  readUInt32LE(at = 0) { return this.view().getUint32(at, true); }
  readUInt32BE(at = 0) { return this.view().getUint32(at, false); }
  readUIntLE(at, size) { let v = 0; for (let i = size - 1; i >= 0; i--) v = v * 256 + this[at + i]; return v; }
  readInt16LE(at = 0) { return this.view().getInt16(at, true); }
  readInt32LE(at = 0) { return this.view().getInt32(at, true); }
  readInt32BE(at = 0) { return this.view().getInt32(at, false); }
  writeUInt8(v, at = 0) { this[at] = v; return at + 1; }
  writeUInt16LE(v, at = 0) { this.view().setUint16(at, v, true); return at + 2; }
  writeUInt16BE(v, at = 0) { this.view().setUint16(at, v, false); return at + 2; }
  writeUInt32LE(v, at = 0) { this.view().setUint32(at, v, true); return at + 4; }
  writeUInt32BE(v, at = 0) { this.view().setUint32(at, v, false); return at + 4; }
  writeInt16LE(v, at = 0) { this.view().setInt16(at, v, true); return at + 2; }
  writeInt32LE(v, at = 0) { this.view().setInt32(at, v, true); return at + 4; }
  writeInt32BE(v, at = 0) { this.view().setInt32(at, v, false); return at + 4; }
}

export default { Buffer };
