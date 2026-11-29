// Modules available to scripts through require(): the installed libraries and small
// built-in shims of Node modules Postman scripts commonly use (buffer, url, querystring, util, events, xml2js,
// csv-parse/lib/sync, atob, btoa).
import * as lodashNs from 'lodash';
import * as cryptoJsNs from 'crypto-js';
import * as momentNs from 'moment';
import * as uuidNs from 'uuid';
import * as chaiNs from 'chai';
import * as ajvNs from 'ajv';
import * as tv4Ns from 'tv4';
import * as cheerioNs from 'cheerio';
import * as jsonpathNs from 'jsonpath-plus';
import * as fxpNs from 'fast-xml-parser';

// ───────────────────────── Buffer (subset)
const te = new TextEncoder();
const td = new TextDecoder();
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesFromB64(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
  const out = [];
  let buf = 0;
  let bits = 0;
  for (const ch of s) {
    buf = (buf << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 0xff); }
  }
  return out;
}
function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
  }
  return s;
}
const normEnc = (e) => String(e || 'utf8').toLowerCase().replace('-', '');

export class Buffer extends Uint8Array {
  static from(value, encOrOffset, length) {
    if (typeof value === 'string') {
      const enc = normEnc(encOrOffset);
      let bytes;
      if (enc === 'base64' || enc === 'base64url') bytes = bytesFromB64(value);
      else if (enc === 'hex') bytes = (value.match(/[0-9a-f]{2}/gi) || []).map((h) => parseInt(h, 16));
      else if (enc === 'latin1' || enc === 'binary' || enc === 'ascii') bytes = Array.from(value, (c) => c.charCodeAt(0) & 0xff);
      else if (enc === 'utf16le' || enc === 'ucs2') { bytes = []; for (const c of value) { const code = c.charCodeAt(0); bytes.push(code & 0xff, code >> 8); } }
      else bytes = te.encode(value);
      const b = new Buffer(bytes.length);
      b.set(bytes);
      return b;
    }
    if (value instanceof ArrayBuffer) return new Buffer(value, encOrOffset ?? 0, length ?? value.byteLength - (encOrOffset ?? 0));
    if (value && value.type === 'Buffer' && Array.isArray(value.data)) value = value.data;
    const b = new Buffer(value.length ?? 0);
    b.set(Array.from(value, (x) => Number(x) & 0xff));
    return b;
  }
  static alloc(n, fill = 0) { const b = new Buffer(n); b.fill(typeof fill === 'string' ? fill.charCodeAt(0) : fill); return b; }
  static allocUnsafe(n) { return new Buffer(n); }
  static isBuffer(x) { return x instanceof Buffer; }
  static isEncoding(e) { return ['utf8', 'utf-8', 'hex', 'base64', 'base64url', 'latin1', 'binary', 'ascii', 'utf16le', 'ucs2'].includes(String(e).toLowerCase()); }
  static byteLength(s, enc) { return typeof s === 'string' ? Buffer.from(s, enc).length : s.byteLength ?? s.length; }
  static concat(list, total) {
    const len = total ?? list.reduce((n, b) => n + b.length, 0);
    const out = Buffer.alloc(len);
    let o = 0;
    for (const b of list) { if (o >= len) break; out.set(b.subarray(0, len - o), o); o += b.length; }
    return out;
  }
  static compare(a, b) { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return a.length === b.length ? 0 : a.length < b.length ? -1 : 1; }
  toString(enc, start = 0, end = this.length) {
    const bytes = this.subarray(start, end);
    const e = normEnc(enc);
    if (e === 'base64') return bytesToB64(bytes);
    if (e === 'base64url') return bytesToB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (e === 'hex') return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    if (e === 'latin1' || e === 'binary') return Array.from(bytes, (b) => String.fromCharCode(b)).join('');
    if (e === 'ascii') return Array.from(bytes, (b) => String.fromCharCode(b & 0x7f)).join('');
    if (e === 'utf16le' || e === 'ucs2') { let s = ''; for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8)); return s; }
    return td.decode(bytes);
  }
  toJSON() { return { type: 'Buffer', data: Array.from(this) }; }
  equals(o) { return Buffer.compare(this, o) === 0; }
  write(str, offset = 0, enc) { const b = Buffer.from(str, enc); this.set(b.subarray(0, this.length - offset), offset); return Math.min(b.length, this.length - offset); }
  slice(s, e) { const sub = this.subarray(s, e); return Object.setPrototypeOf(sub, Buffer.prototype); }
  readUInt8(o = 0) { return this[o]; }
  readUInt16BE(o = 0) { return (this[o] << 8) | this[o + 1]; }
  readUInt32BE(o = 0) { return ((this[o] << 24) >>> 0) + ((this[o + 1] << 16) | (this[o + 2] << 8) | this[o + 3]); }
}
// subarray of a Buffer stays a Buffer
Object.defineProperty(Buffer, Symbol.species, { get: () => Buffer });

// ───────────────────────── querystring / url
const qsEscape = (s) => encodeURIComponent(s);
const qsUnescape = (s) => { try { return decodeURIComponent(String(s).replace(/\+/g, ' ')); } catch { return String(s); } };
export const querystring = {
  escape: qsEscape,
  unescape: qsUnescape,
  parse(str, sep = '&', eq = '=') {
    const out = {};
    for (const part of String(str ?? '').split(sep)) {
      if (!part) continue;
      const i = part.indexOf(eq);
      const k = qsUnescape(i < 0 ? part : part.slice(0, i));
      const v = i < 0 ? '' : qsUnescape(part.slice(i + eq.length));
      if (k in out) out[k] = [].concat(out[k], v); else out[k] = v;
    }
    return out;
  },
  stringify(obj, sep = '&', eq = '=') {
    return Object.entries(obj || {}).flatMap(([k, v]) => [].concat(v).map((x) => `${qsEscape(k)}${eq}${qsEscape(x ?? '')}`)).join(sep);
  },
};
querystring.decode = querystring.parse;
querystring.encode = querystring.stringify;

export const url = {
  URL: globalThis.URL,
  URLSearchParams: globalThis.URLSearchParams,
  parse(str, parseQuery = false) {
    let u;
    try { u = new URL(str); } catch { try { u = new URL(str, 'http://relative.invalid'); } catch { return null; } }
    const rel = u.host === 'relative.invalid';
    const search = u.search || null;
    return {
      protocol: rel ? null : u.protocol, slashes: !rel, auth: u.username ? `${decodeURIComponent(u.username)}${u.password ? `:${decodeURIComponent(u.password)}` : ''}` : null,
      host: rel ? null : u.host, port: u.port || null, hostname: rel ? null : u.hostname, hash: u.hash || null, search,
      query: parseQuery ? querystring.parse((search || '').slice(1)) : search ? search.slice(1) : null,
      pathname: u.pathname, path: u.pathname + (search || ''), href: rel ? String(str) : u.href,
    };
  },
  format(o) {
    if (typeof o === 'string') return o;
    if (o instanceof URL) return o.toString();
    let s = '';
    if (o.protocol) s += o.protocol.endsWith(':') ? o.protocol : `${o.protocol}:`;
    if (o.slashes || o.host || o.hostname) s += '//';
    if (o.auth) s += `${o.auth}@`;
    s += o.host || `${o.hostname || ''}${o.port ? `:${o.port}` : ''}`;
    s += o.pathname || '';
    if (o.search) s += o.search.startsWith('?') ? o.search : `?${o.search}`;
    else if (o.query && typeof o.query === 'object') { const q = querystring.stringify(o.query); if (q) s += `?${q}`; }
    if (o.hash) s += o.hash.startsWith('#') ? o.hash : `#${o.hash}`;
    return s;
  },
  resolve(from, to) { return new URL(to, new URL(from, 'resolve://')).toString().replace(/^resolve:\/\/\/?/, ''); },
};

// ───────────────────────── util
export function inspect(v, opts = {}, seen = new Set(), depth = 0) {
  const maxDepth = opts.depth ?? 4;
  if (v === null) return 'null';
  if (v === undefined) return 'undefined';
  if (typeof v === 'string') return depth ? `'${v.replace(/'/g, "\\'")}'` : v;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  if (typeof v === 'symbol') return v.toString();
  if (typeof v === 'function') return `[Function: ${v.name || 'anonymous'}]`;
  if (v instanceof Error) return v.stack || `${v.name}: ${v.message}`;
  if (v instanceof Date) return v.toISOString();
  if (v instanceof RegExp) return String(v);
  if (seen.has(v)) return '[Circular]';
  if (depth > maxDepth) return Array.isArray(v) ? '[Array]' : '[Object]';
  seen.add(v);
  try {
    if (typeof v.toJSON === 'function' && !(v instanceof Uint8Array)) { const j = v.toJSON(); if (j !== v) return inspect(j, opts, seen, depth); }
    if (Array.isArray(v) || v instanceof Uint8Array) return `[ ${Array.from(v, (x) => inspect(x, opts, seen, depth + 1)).join(', ')} ]`;
    if (v instanceof Map) return `Map(${v.size}) { ${[...v].map(([k, x]) => `${inspect(k, opts, seen, depth + 1)} => ${inspect(x, opts, seen, depth + 1)}`).join(', ')} }`;
    if (v instanceof Set) return `Set(${v.size}) { ${[...v].map((x) => inspect(x, opts, seen, depth + 1)).join(', ')} }`;
    const entries = Object.keys(v).map((k) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : `'${k}'`}: ${inspect(v[k], opts, seen, depth + 1)}`);
    return entries.length ? `{ ${entries.join(', ')} }` : '{}';
  } finally { seen.delete(v); }
}

export function format(...args) {
  if (typeof args[0] !== 'string') return args.map((a) => inspect(a)).join(' ');
  let i = 1;
  const fmt = args[0].replace(/%[sdifjoOc%]/g, (m) => {
    if (m === '%%') return '%';
    if (i >= args.length) return m;
    const a = args[i++];
    switch (m) {
      case '%s': return typeof a === 'string' ? a : inspect(a, {}, new Set(), 1);
      case '%d': case '%i': return String(m === '%i' ? parseInt(a, 10) : Number(a));
      case '%f': return String(parseFloat(a));
      case '%j': try { return JSON.stringify(a); } catch { return '[Circular]'; }
      case '%c': return '';
      default: return inspect(a, {}, new Set(), 1);
    }
  });
  return [fmt, ...args.slice(i).map((a) => inspect(a))].join(' ');
}

export const util = {
  format, inspect,
  isArray: Array.isArray,
  isString: (x) => typeof x === 'string', isNumber: (x) => typeof x === 'number', isBoolean: (x) => typeof x === 'boolean',
  isFunction: (x) => typeof x === 'function', isObject: (x) => x !== null && typeof x === 'object', isUndefined: (x) => x === undefined,
  isNull: (x) => x === null, isNullOrUndefined: (x) => x == null, isRegExp: (x) => x instanceof RegExp, isDate: (x) => x instanceof Date,
  isError: (x) => x instanceof Error, isPrimitive: (x) => x === null || (typeof x !== 'object' && typeof x !== 'function'),
  inherits(ctor, superCtor) { Object.setPrototypeOf(ctor.prototype, superCtor.prototype); ctor.super_ = superCtor; },
  promisify(fn) { return (...args) => new Promise((res, rej) => fn(...args, (err, v) => (err ? rej(err) : res(v)))); },
  deprecate: (fn) => fn,
  TextEncoder: globalThis.TextEncoder, TextDecoder: globalThis.TextDecoder,
  types: { isPromise: (x) => x instanceof Promise, isDate: (x) => x instanceof Date, isRegExp: (x) => x instanceof RegExp },
};

// ───────────────────────── events
export class EventEmitter {
  constructor() { Object.defineProperty(this, '_events', { value: new Map(), writable: true }); }
  on(name, fn) { if (!this._events) this._events = new Map(); (this._events.get(name) || this._events.set(name, []).get(name)).push(fn); return this; }
  addListener(name, fn) { return this.on(name, fn); }
  prependListener(name, fn) { this.on(name, fn); const l = this._events.get(name); l.unshift(l.pop()); return this; }
  once(name, fn) { const w = (...a) => { this.off(name, w); fn.apply(this, a); }; w.listener = fn; return this.on(name, w); }
  off(name, fn) { const l = this._events?.get(name); if (l) { const i = l.findIndex((x) => x === fn || x.listener === fn); if (i >= 0) l.splice(i, 1); } return this; }
  removeListener(name, fn) { return this.off(name, fn); }
  removeAllListeners(name) { if (name === undefined) this._events = new Map(); else this._events?.delete(name); return this; }
  emit(name, ...args) {
    const l = this._events?.get(name);
    if (!l || !l.length) { if (name === 'error') throw args[0] instanceof Error ? args[0] : new Error(String(args[0])); return false; }
    for (const fn of l.slice()) fn.apply(this, args);
    return true;
  }
  listeners(name) { return (this._events?.get(name) || []).map((x) => x.listener || x); }
  listenerCount(name) { return this._events?.get(name)?.length ?? 0; }
  eventNames() { return [...(this._events?.keys() || [])]; }
  setMaxListeners() { return this; }
}
export const events = Object.assign(EventEmitter, { EventEmitter, once: (em, name) => new Promise((res) => em.once(name, (...a) => res(a))) });

// ───────────────────────── csv-parse/lib/sync
export function csvParse(input, opts = {}) {
  const text = String(input ?? '');
  const delimiter = opts.delimiter ?? ',';
  const quote = opts.quote ?? '"';
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let wasQuoted = false;
  const pushField = () => { row.push(opts.trim || opts.ltrim || opts.rtrim ? (wasQuoted ? field : opts.trim ? field.trim() : opts.ltrim ? field.replace(/^\s+/, '') : field.replace(/\s+$/, '')) : field); field = ''; wasQuoted = false; };
  const pushRow = () => { pushField(); rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === quote) { if (text[i + 1] === quote) { field += quote; i++; } else quoted = false; }
      else field += c;
      continue;
    }
    if (c === quote && field.trim() === '') { quoted = true; wasQuoted = true; field = ''; continue; }
    if (text.startsWith(delimiter, i)) { pushField(); i += delimiter.length - 1; continue; }
    if (c === '\r' && text[i + 1] === '\n') { pushRow(); i++; continue; }
    if (c === '\n' || c === '\r') { pushRow(); continue; }
    field += c;
  }
  if (field !== '' || row.length || wasQuoted) pushRow();
  let out = rows;
  if (opts.skip_empty_lines || opts.skipEmptyLines) out = out.filter((r) => !(r.length === 1 && r[0] === ''));
  const from = opts.from_line ?? opts.fromLine;
  if (from) out = out.slice(from - 1);
  if (opts.columns) {
    const header = typeof opts.columns === 'function' ? opts.columns(out[0]) : Array.isArray(opts.columns) ? opts.columns : out[0];
    const body = Array.isArray(opts.columns) ? out : out.slice(1);
    out = body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]]).filter(([h]) => h !== undefined && h !== null && h !== false)));
  }
  if (opts.cast) out = out.map((r) => (Array.isArray(r) ? r.map(castValue) : Object.fromEntries(Object.entries(r).map(([k, v]) => [k, castValue(v)]))));
  return out;
}
const castValue = (v) => (v === '' ? v : /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);

// ───────────────────────── xml2js over fast-xml-parser
export function makeXml2js(XMLParser) {
  const defaults = { explicitArray: true, explicitRoot: true, ignoreAttrs: false, mergeAttrs: false, attrkey: '$', charkey: '_', trim: false, normalize: false, explicitCharkey: false };
  function convert(xml, o) {
    const parser = new XMLParser({
      ignoreAttributes: o.ignoreAttrs, attributeNamePrefix: '', attributesGroupName: o.mergeAttrs ? false : o.attrkey, textNodeName: o.charkey,
      parseTagValue: false, parseAttributeValue: false, trimValues: o.trim !== false, ignoreDeclaration: true, ignorePiTags: true,
      isArray: (name, jpath, isLeaf, isAttribute) => !isAttribute && o.explicitArray && String(jpath).includes('.') && !String(jpath).split('.').pop().startsWith(o.attrkey),
    });
    let out = parser.parse(String(xml), true);
    if (o.normalize) {
      const norm = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : Array.isArray(v) ? v.map(norm) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, norm(x)])) : v);
      out = norm(out);
    }
    if (!o.explicitRoot) { const keys = Object.keys(out); if (keys.length === 1) out = out[keys[0]]; }
    return out;
  }
  const validate = (xml) => { const t = String(xml ?? '').trim(); if (!t.startsWith('<')) throw new Error('Non-whitespace before first tag.'); };
  class Parser extends EventEmitter {
    constructor(opts = {}) { super(); this.options = { ...defaults, ...opts }; }
    parseString(xml, cb) {
      let result;
      try { validate(xml); result = convert(xml, this.options); } catch (e) { if (cb) cb(e); this.emit('error', e); return; }
      if (cb) cb(null, result);
      if (this.listenerCount('end')) this.emit('end', result);
    }
    parseStringPromise(xml) { return new Promise((res, rej) => this.parseString(xml, (e, r) => (e ? rej(e) : res(r)))); }
  }
  class Builder {
    constructor(opts = {}) { this.options = { attrkey: '$', charkey: '_', headless: false, rootName: 'root', ...opts }; }
    buildObject(obj) {
      const { attrkey, charkey } = this.options;
      const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const el = (name, v) => {
        if (Array.isArray(v)) return v.map((x) => el(name, x)).join('');
        if (v === null || v === undefined) return `<${name}/>`;
        if (typeof v !== 'object') return `<${name}>${esc(v)}</${name}>`;
        const attrs = v[attrkey] ? Object.entries(v[attrkey]).map(([k, x]) => ` ${k}="${esc(x)}"`).join('') : '';
        const kids = Object.entries(v).filter(([k]) => k !== attrkey && k !== charkey).map(([k, x]) => el(k, x)).join('');
        const text = v[charkey] !== undefined ? esc(v[charkey]) : '';
        return `<${name}${attrs}>${text}${kids}</${name}>`;
      };
      const keys = Object.keys(obj || {});
      const body = keys.length === 1 ? el(keys[0], obj[keys[0]]) : el(this.options.rootName, obj);
      return (this.options.headless ? '' : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n') + body;
    }
  }
  const parseString = (xml, opts, cb) => { if (typeof opts === 'function') { cb = opts; opts = {}; } new Parser(opts).parseString(xml, cb); };
  const parseStringPromise = (xml, opts) => new Parser(opts).parseStringPromise(xml);
  return { Parser, Builder, parseString, parseStringPromise, defaults: { '0.2': defaults }, convert: (xml, opts) => convert(xml, { ...defaults, ...opts }) };
}

// ───────────────────────── library modules
// Static imports on purpose: the app's Vite config builds workers as IIFE, which cannot code-split, so the
// worker bundle must not contain dynamic import() of these packages.
const pick = (m) => (m && m.default !== undefined ? m.default : m);
const LOADERS = {
  lodash: () => pick(lodashNs),
  'crypto-js': () => pick(cryptoJsNs),
  moment: () => pick(momentNs),
  uuid: () => Object.assign((...a) => uuidNs.v4(...a), uuidNs),
  chai: () => pick(chaiNs),
  ajv: () => ajvNs.default?.default ?? ajvNs.default ?? ajvNs.Ajv,
  tv4: () => pick(tv4Ns),
  cheerio: () => ({ ...cheerioNs }),
  'jsonpath-plus': () => ({ ...jsonpathNs }),
  xml2js: () => makeXml2js(fxpNs.XMLParser),
};
const BUILTINS = {
  buffer: () => ({ Buffer }),
  url: () => url,
  querystring: () => querystring,
  util: () => util,
  events: () => events,
  'csv-parse/lib/sync': () => Object.assign((input, opts) => csvParse(input, opts), { parse: csvParse }),
  'csv-parse/sync': () => ({ parse: csvParse }),
  atob: () => (s) => globalThis.atob(s),
  btoa: () => (s) => globalThis.btoa(s),
  timers: () => null, // filled in by the sandbox (its counted timers)
  assert: () => null, // filled in by the sandbox (chai.assert)
};
const ALIASES = { 'csv-parse/lib/sync.js': 'csv-parse/lib/sync', 'node:buffer': 'buffer', 'node:url': 'url', 'node:querystring': 'querystring', 'node:util': 'util', 'node:events': 'events', 'node:assert': 'assert', 'node:timers': 'timers', 'crypto-js/crypto-js': 'crypto-js' };

export const MODULE_NAMES = [...Object.keys(LOADERS), ...Object.keys(BUILTINS)];
const cache = new Map();

export const canonicalModule = (name) => ALIASES[name] ?? name;

/** Loads a library module (cached). */
export async function loadModule(name) {
  const n = canonicalModule(name);
  if (cache.has(n)) return cache.get(n);
  let mod;
  if (BUILTINS[n]) mod = BUILTINS[n]();
  else if (LOADERS[n]) mod = LOADERS[n]();
  else throw new Error(`Cannot find module '${name}'`);
  cache.set(n, mod);
  return mod;
}

export const isKnownModule = (name) => Boolean(BUILTINS[canonicalModule(name)] || LOADERS[canonicalModule(name)]);

/** Module names a script requires with a literal string (require('x')). */
export function requiredModules(code) {
  const out = new Set();
  const re = /\brequire\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g;
  let m;
  while ((m = re.exec(code))) out.add(canonicalModule(m[2]));
  return [...out];
}
