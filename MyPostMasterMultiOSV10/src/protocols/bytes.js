// Small byte helpers shared by the protocol clients. Pure ES module (browser + Node 22): no Buffer, no Node built-ins.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** @param {string} text @returns {Uint8Array} */
export const utf8 = (text) => encoder.encode(String(text ?? ''));
/** @param {Uint8Array|ArrayBuffer} bytes @returns {string} */
export const fromUtf8 = (bytes) => decoder.decode(toBytes(bytes));

/** Any binary-ish value → Uint8Array (strings are UTF-8 encoded). */
export function toBytes(value) {
  if (value == null) return new Uint8Array(0);
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (typeof value === 'string') return utf8(value);
  if (Array.isArray(value)) return Uint8Array.from(value);
  throw new TypeError('expected bytes');
}

export function concat(...parts) {
  const list = parts.flat().map(toBytes);
  const out = new Uint8Array(list.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of list) { out.set(p, at); at += p.length; }
  return out;
}

/** @param {Uint8Array} bytes @returns {string} standard base64 */
export function toBase64(bytes) {
  const b = toBytes(bytes);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** @param {string} text standard or url-safe base64 @returns {Uint8Array} */
export function fromBase64(text) {
  let t = String(text ?? '').replace(/[\s]/g, '').replace(/-/g, '+').replace(/_/g, '/');
  while (t.length % 4) t += '=';
  const s = atob(t);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export const toHex = (bytes) => Array.from(toBytes(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

/** Bytes are valid UTF-8 text without control characters (other than tab/CR/LF)? */
export function isProbablyText(bytes) {
  const b = toBytes(bytes);
  try { const s = new TextDecoder('utf-8', { fatal: true }).decode(b); return !/[\x00-\x08\x0e-\x1f]/.test(s); } catch { return false; }
}

/**
 * Tiny event emitter. Events emitted while `hold` is on are queued and delivered in order on `release()` — the
 * transports hold until the caller had a chance to attach listeners after `await connect()`.
 */
export class Emitter {
  constructor({ hold = false } = {}) { this._l = new Map(); this._queue = hold ? [] : null; }
  on(type, fn) {
    if (!this._l.has(type)) this._l.set(type, new Set());
    this._l.get(type).add(fn);
    return () => this.off(type, fn);
  }
  once(type, fn) { const off = this.on(type, (...a) => { off(); fn(...a); }); return off; }
  off(type, fn) { this._l.get(type)?.delete(fn); }
  emit(type, ...args) {
    if (this._queue) { this._queue.push([type, args]); return; }
    for (const fn of [...(this._l.get(type) ?? [])]) {
      try { fn(...args); } catch (err) { if (type !== 'error') this.emit('error', err); else setTimeout(() => { throw err; }); }
    }
    for (const fn of [...(this._l.get('*') ?? [])]) { try { fn(type, ...args); } catch { /* ignore */ } }
  }
  release() { const q = this._queue; this._queue = null; for (const [type, args] of q ?? []) this.emit(type, ...args); }
  /** Release on the next macrotask (after `await connect()` continuations attached their listeners). */
  releaseSoon() { setTimeout(() => this.release(), 0); }
}

let counter = 0;
export const nextId = (prefix = 'p') => `${prefix}${Date.now().toString(36)}${(++counter).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/** Engine errors are "CODE: message" strings → Error with .code */
export function toError(err) {
  if (err instanceof Error) return err;
  const text = typeof err === 'string' ? err : (err?.message ?? JSON.stringify(err));
  const e = new Error(text);
  const m = /^([A-Z]+):\s/.exec(text);
  if (m) e.code = m[1];
  return e;
}
