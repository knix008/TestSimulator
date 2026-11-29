// The objects scripts see: PropertyList (headers, query, cookies …), Url, Request and Response — modelled on
// postman-collection so that real-world Postman scripts work unchanged.
import { parseUrl } from '../../domain/url.js';
import { formEncode, graphqlJson } from '../body.js';

const keyOf = (m) => (m == null ? undefined : m.key ?? m.name);

export class PropertyList {
  constructor(items = [], { caseInsensitive = false, kind = 'item' } = {}) {
    Object.defineProperty(this, '_ci', { value: caseInsensitive });
    Object.defineProperty(this, '_kind', { value: kind });
    this.members = [];
    this.populate(items);
  }
  _match(key) {
    const k = key == null ? key : String(key);
    return this._ci ? (m) => String(keyOf(m) ?? '').toLowerCase() === String(k ?? '').toLowerCase() : (m) => keyOf(m) === k;
  }
  _normalise(item) {
    if (typeof item === 'string') {
      if (this._kind === 'header') {
        const i = item.indexOf(':');
        return i < 0 ? { key: item.trim(), value: '' } : { key: item.slice(0, i).trim(), value: item.slice(i + 1).trim() };
      }
      if (this._kind === 'query') {
        const i = item.indexOf('=');
        return i < 0 ? { key: item, value: null } : { key: item.slice(0, i), value: item.slice(i + 1) };
      }
      return { key: item, value: '' };
    }
    return { ...item };
  }
  populate(items) {
    if (typeof items === 'string') {
      items = this._kind === 'header' ? items.split(/\r?\n/).filter((l) => l.trim()) : items.split('&').filter(Boolean);
    } else if (items && !Array.isArray(items) && typeof items === 'object') {
      items = Object.entries(items).map(([key, value]) => ({ key, value }));
    }
    for (const it of items || []) if (it != null) this.members.push(this._normalise(it));
    return this;
  }
  repopulate(items) { this.clear(); return this.populate(items); }
  assimilate(items) { for (const it of items instanceof PropertyList ? items.members : items || []) this.upsert(it); return this; }
  clear() { this.members.length = 0; return this; }
  add(item) { if (item != null) this.members.push(this._normalise(item)); return this; }
  append(item) { return this.add(item); }
  prepend(item) { if (item != null) this.members.unshift(this._normalise(item)); return this; }
  insert(item, before) {
    const i = before == null ? -1 : this.members.findIndex(this._match(typeof before === 'object' ? keyOf(before) : before));
    if (i < 0) return this.add(item);
    this.members.splice(i, 0, this._normalise(item));
    return this;
  }
  insertAfter(item, after) {
    const i = after == null ? -1 : this.members.findIndex(this._match(typeof after === 'object' ? keyOf(after) : after));
    if (i < 0) return this.add(item);
    this.members.splice(i + 1, 0, this._normalise(item));
    return this;
  }
  /** Updates the first member with the same key, or adds it. Returns true when updated, false when added (as Postman). */
  upsert(item) {
    if (item == null) return null;
    const n = this._normalise(item);
    const m = this.members.find(this._match(keyOf(n)));
    if (m) { const key = m.key; Object.assign(m, n); if (key !== undefined && 'key' in n) m.key = key; return true; }
    this.members.push(n);
    return false;
  }
  remove(predicate, context) {
    let test;
    if (typeof predicate === 'function') test = (m) => predicate.call(context, m);
    else if (predicate && typeof predicate === 'object') test = this._match(keyOf(predicate));
    else test = this._match(predicate);
    for (let i = this.members.length - 1; i >= 0; i--) if (test(this.members[i])) this.members.splice(i, 1);
    return this;
  }
  one(key) {
    const list = this.members.filter(this._match(key));
    return list.find((m) => !m.disabled) ?? list[0];
  }
  get(key) { const m = this.members.filter((x) => !x.disabled).find(this._match(key)); return m ? (m.value ?? (this._kind === 'cookie' ? m.value : m.value)) : undefined; }
  has(key, value) {
    if (key && typeof key === 'object') { value = key.value; key = keyOf(key); }
    const list = this.members.filter((m) => !m.disabled).filter(this._match(key));
    return value === undefined ? list.length > 0 : list.some((m) => m.value === value);
  }
  idx(i) { return this.members[i]; }
  indexOf(item) { return this.members.indexOf(typeof item === 'object' ? item : this.one(item)); }
  count() { return this.members.length; }
  all() { return this.members.slice(); }
  each(fn, context) { this.members.forEach((m, i) => fn.call(context, m, i)); }
  forEach(fn, context) { this.each(fn, context); }
  filter(fn, context) { return this.members.filter((m, i) => fn.call(context, m, i)); }
  find(fn, context) { return this.members.find((m, i) => fn.call(context, m, i)); }
  map(fn, context) { return this.members.map((m, i) => fn.call(context, m, i)); }
  reduce(fn, acc, context) { return this.members.reduce((a, m) => fn.call(context, a, m), acc); }
  eachParent() {}
  /** key → value (enabled members; later duplicates win unless multiValue). */
  toObject(excludeDisabled = true, caseSensitive, multiValue = false) {
    const out = {};
    for (const m of this.members) {
      if (excludeDisabled && m.disabled) continue;
      let k = keyOf(m);
      if (caseSensitive === false && this._ci) k = String(k).toLowerCase();
      if (multiValue && k in out) out[k] = [].concat(out[k], m.value);
      else out[k] = m.value;
    }
    return out;
  }
  toJSON() { return this.members.map((m) => ({ ...m })); }
  toString() {
    const on = this.members.filter((m) => !m.disabled);
    if (this._kind === 'header') return on.map((m) => `${m.key}: ${m.value ?? ''}\n`).join('');
    if (this._kind === 'query') return on.map((m) => (m.value === null || m.value === undefined ? m.key : `${m.key}=${m.value}`)).join('&');
    if (this._kind === 'cookie') return on.map((m) => `${m.name}=${m.value}`).join('; ');
    return on.map((m) => `${keyOf(m)}=${m.value}`).join('&');
  }
  get length() { return this.members.length; }
  [Symbol.iterator]() { return this.members[Symbol.iterator](); }
}

export const headerList = (items) => new PropertyList(items, { caseInsensitive: true, kind: 'header' });

// ───────────────────────── Url
export class Url {
  constructor(input) { this.update(input); }
  update(input) {
    let u = input;
    if (u == null) u = '';
    if (typeof u === 'string') u = parseUrl(u);
    else if (u instanceof Url) u = u.toJSON();
    else if (u.raw != null && (u.host == null && u.path == null)) u = { ...parseUrl(u.raw), ...u };
    this.protocol = u.protocol;
    this.host = Array.isArray(u.host) ? u.host.slice() : u.host != null ? String(u.host).split('.') : undefined;
    this.port = u.port;
    this.path = Array.isArray(u.path) ? u.path.slice() : u.path != null ? String(u.path).replace(/^\//, '').split('/') : undefined;
    this.query = new PropertyList(u.query || [], { kind: 'query' });
    this.variables = new PropertyList(u.variable || [], { kind: 'variable' });
    this.hash = u.hash;
    return this;
  }
  getHost() { return Array.isArray(this.host) ? this.host.join('.') : this.host ?? ''; }
  getRemote(forcePort) {
    const port = this.port || (forcePort ? (this.protocol === 'https' ? '443' : '80') : '');
    return this.getHost() + (port ? `:${port}` : '');
  }
  getPath(unresolved) {
    if (!this.path) return '/';
    const segs = this.path.map((seg) => {
      if (!unresolved && typeof seg === 'string' && seg.startsWith(':')) {
        const v = this.variables.get(seg.slice(1));
        if (v !== undefined && v !== '') return v;
      }
      return seg;
    });
    return `/${segs.join('/')}`;
  }
  getQueryString() { return this.query.toString(); }
  getPathWithQuery(unresolved) {
    const q = this.getQueryString();
    return this.getPath(unresolved) + (q ? `?${q}` : '');
  }
  getRaw() { return this.toString(); }
  addQueryParams(params) {
    if (typeof params === 'string') params = params.split('&').filter(Boolean);
    for (const p of params || []) this.query.add(p);
  }
  removeQueryParams(params) {
    for (const p of [].concat(params || [])) this.query.remove(typeof p === 'object' ? p.key : p);
  }
  toString(forceProtocol) {
    let s = '';
    if (this.protocol) s += `${this.protocol}://`;
    else if (forceProtocol) s += 'http://';
    s += this.getHost();
    if (this.port) s += `:${this.port}`;
    if (this.path) s += `/${this.path.join('/')}`;
    const q = this.getQueryString();
    if (q) s += `?${q}`;
    if (this.hash) s += `#${this.hash}`;
    return s;
  }
  toJSON() {
    const out = { raw: this.toString() };
    if (this.protocol) out.protocol = this.protocol;
    if (this.host) out.host = this.host.slice();
    if (this.port) out.port = this.port;
    if (this.path) out.path = this.path.slice();
    if (this.query.count()) out.query = this.query.toJSON();
    if (this.variables.count()) out.variable = this.variables.toJSON();
    if (this.hash) out.hash = this.hash;
    return out;
  }
  static parse(s) { return parseUrl(s); }
}

// ───────────────────────── Request
export class RequestBody {
  constructor(b) { this.update(b); }
  update(b) {
    if (typeof b === 'string') b = { mode: 'raw', raw: b };
    b = b || {};
    for (const k of Object.keys(this)) delete this[k];
    this.mode = b.mode ?? (b.raw != null ? 'raw' : undefined);
    if (b.raw !== undefined) this.raw = b.raw;
    if (b.urlencoded !== undefined || this.mode === 'urlencoded') this.urlencoded = new PropertyList(b.urlencoded || [], { kind: 'query' });
    if (b.formdata !== undefined || this.mode === 'formdata') this.formdata = new PropertyList(b.formdata || [], { kind: 'form' });
    if (b.file !== undefined) this.file = { ...b.file };
    if (b.graphql !== undefined) this.graphql = { ...b.graphql };
    if (b.options !== undefined) this.options = JSON.parse(JSON.stringify(b.options));
    if (b.disabled !== undefined) this.disabled = b.disabled;
    if (b.language && !this.options) this.options = { raw: { language: b.language } };
    return this;
  }
  isEmpty() {
    switch (this.mode) {
      case 'raw': return !this.raw;
      case 'urlencoded': return !this.urlencoded?.count();
      case 'formdata': return !this.formdata?.count();
      case 'file': return !this.file?.src && !this.file?.content;
      case 'graphql': return !this.graphql?.query;
      default: return true;
    }
  }
  toString() {
    switch (this.mode) {
      case 'raw': return this.raw ?? '';
      case 'urlencoded': return formEncode(this.urlencoded.filter((m) => !m.disabled));
      case 'graphql': return graphqlJson(this.graphql);
      case 'file': return this.file?.content ?? '';
      default: return '';
    }
  }
  toJSON() {
    if (!this.mode) return null;
    const out = { mode: this.mode };
    if (this.raw !== undefined) out.raw = this.raw;
    if (this.urlencoded) out.urlencoded = this.urlencoded.toJSON();
    if (this.formdata) out.formdata = this.formdata.toJSON();
    if (this.file) out.file = { ...this.file };
    if (this.graphql) out.graphql = { ...this.graphql };
    if (this.options) out.options = JSON.parse(JSON.stringify(this.options));
    if (this.disabled !== undefined) out.disabled = this.disabled;
    return out;
  }
}

/**
 * pm.request. Built from a v2.1 Request ({ url: Url|string, header: KV[] }) or a Resolved request ({ url: string,
 * headers: {key,value}[] }); toJSON(shape) gives the same shape back.
 */
export class Request {
  constructor(r = {}, meta = {}) {
    Object.defineProperty(this, '__pmRequest', { value: true });
    Object.defineProperty(this, '_resolvedShape', { value: typeof r.url === 'string' && Array.isArray(r.headers), writable: true });
    this.id = meta.id ?? r.id;
    this.name = meta.name ?? r.name;
    this.method = String(r.method || 'GET').toUpperCase();
    this.url = new Url(r.url ?? '');
    this.headers = headerList(r.header ?? r.headers ?? []);
    this.body = r.body ? new RequestBody(r.body) : new RequestBody(null);
    this.auth = r.auth ? JSON.parse(JSON.stringify(r.auth)) : r.auth;
    this.description = r.description;
    if (r.options) Object.defineProperty(this, '_options', { value: r.options, writable: true });
  }
  addHeader(h) { this.headers.add(h); }
  removeHeader(h, opts) {
    const key = typeof h === 'object' ? h.key : h;
    if (opts && opts.ignoreCase === false) this.headers.remove((m) => m.key === key);
    else this.headers.remove(key);
  }
  upsertHeader(h) { this.headers.upsert(h); }
  getHeaders({ enabled = false, ignoreCase = false } = {}) {
    const out = {};
    for (const m of this.headers.members) {
      if (enabled && m.disabled) continue;
      const k = ignoreCase ? m.key.toLowerCase() : m.key;
      out[k] = k in out ? [].concat(out[k], m.value) : m.value;
    }
    return out;
  }
  forEachHeader(fn) { this.headers.each(fn); }
  addQueryParams(p) { this.url.addQueryParams(p); }
  removeQueryParams(p) { this.url.removeQueryParams(p); }
  authorizeUsing(type, options) {
    if (typeof type === 'object' && type) { this.auth = JSON.parse(JSON.stringify(type)); return; }
    if (type === null) { this.auth = undefined; return; }
    this.auth = { type, [type]: Object.entries(options || {}).map(([key, value]) => ({ key, value, type: 'string' })) };
  }
  size() { const body = this.body.toString(); return { body: body.length, header: this.headers.toString().length, total: body.length + this.headers.toString().length }; }
  /** v2.1 Request, or the Resolved shape when built from one (or `shape === 'resolved'`). */
  toJSON(shape) {
    const resolved = shape ? shape === 'resolved' : this._resolvedShape;
    const body = this.body.toJSON();
    if (resolved) {
      let b = null;
      if (body && !body.disabled) {
        if (body.mode === 'raw') b = { mode: 'raw', raw: body.raw ?? '', ...(body.options?.raw?.language ? { language: body.options.raw.language } : {}) };
        else if (body.mode === 'urlencoded') b = { mode: 'urlencoded', urlencoded: body.urlencoded.filter((m) => !m.disabled).map(({ key, value }) => ({ key, value: value ?? '' })) };
        else if (body.mode === 'formdata') b = { mode: 'formdata', formdata: body.formdata.filter((m) => !m.disabled).map(({ disabled, description, ...rest }) => rest) };
        else if (body.mode === 'file') b = { mode: 'file', file: body.file };
        else if (body.mode === 'graphql') b = { mode: 'graphql', graphql: { query: body.graphql.query ?? '', variables: body.graphql.variables ?? '', ...(body.graphql.operationName ? { operationName: body.graphql.operationName } : {}) } };
      }
      const out = { method: this.method, url: this.url.toString(), headers: this.headers.members.filter((m) => !m.disabled).map(({ key, value }) => ({ key, value: value ?? '' })), body: b };
      if (this._options) out.options = this._options;
      if (this.name) out.name = this.name;
      if (this.description != null) out.description = this.description;
      return out;
    }
    const out = { method: this.method, url: this.url.toJSON(), header: this.headers.toJSON() };
    if (body) out.body = body;
    if (this.auth !== undefined) out.auth = this.auth;
    if (this.description != null) out.description = this.description;
    return out;
  }
}

// ───────────────────────── Response
export const STATUS_TEXT = {
  100: 'Continue', 101: 'Switching Protocols', 102: 'Processing', 103: 'Early Hints',
  200: 'OK', 201: 'Created', 202: 'Accepted', 203: 'Non-Authoritative Information', 204: 'No Content', 205: 'Reset Content', 206: 'Partial Content', 207: 'Multi-Status',
  300: 'Multiple Choices', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 307: 'Temporary Redirect', 308: 'Permanent Redirect',
  400: 'Bad Request', 401: 'Unauthorized', 402: 'Payment Required', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable', 407: 'Proxy Authentication Required',
  408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 411: 'Length Required', 412: 'Precondition Failed', 413: 'Payload Too Large', 414: 'URI Too Long', 415: 'Unsupported Media Type',
  416: 'Range Not Satisfiable', 417: 'Expectation Failed', 418: "I'm a teapot", 422: 'Unprocessable Entity', 423: 'Locked', 425: 'Too Early', 426: 'Upgrade Required', 428: 'Precondition Required', 429: 'Too Many Requests', 431: 'Request Header Fields Too Large', 451: 'Unavailable For Legal Reasons',
  500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout', 505: 'HTTP Version Not Supported', 507: 'Insufficient Storage', 511: 'Network Authentication Required',
};

/** Parses one Set-Cookie header value → Cookie. */
export function parseSetCookie(text) {
  const parts = String(text).split(';');
  const [nv, ...attrs] = parts;
  const i = nv.indexOf('=');
  const c = { name: (i < 0 ? nv : nv.slice(0, i)).trim(), value: i < 0 ? '' : nv.slice(i + 1).trim() };
  for (const a of attrs) {
    const j = a.indexOf('=');
    const k = (j < 0 ? a : a.slice(0, j)).trim().toLowerCase();
    const v = j < 0 ? '' : a.slice(j + 1).trim();
    if (k === 'domain') c.domain = v.replace(/^\./, '');
    else if (k === 'path') c.path = v;
    else if (k === 'expires') c.expires = v;
    else if (k === 'max-age') c.maxAge = Number(v);
    else if (k === 'httponly') c.httpOnly = true;
    else if (k === 'secure') c.secure = true;
    else if (k === 'samesite') c.sameSite = v;
  }
  return c;
}

const b64ToText = (b64) => { try { const s = atob(b64); const bytes = Uint8Array.from(s, (ch) => ch.charCodeAt(0)); return new TextDecoder().decode(bytes); } catch { return ''; } };

/**
 * pm.response from the transport's response:
 * { code, status?, headers: {key,value}[] | object, body?: string, text?: string, bodyBase64?: string, responseTime?, responseSize?, cookies?: Cookie[] }
 */
export class Response {
  constructor(r = {}) {
    Object.defineProperty(this, '__pmResponse', { value: true });
    this.id = r.id;
    this.code = Number(r.code ?? r.status ?? 0);
    this.status = typeof r.status === 'string' ? r.status : r.statusText ?? r.reason ?? STATUS_TEXT[this.code] ?? '';
    this.headers = headerList(Array.isArray(r.headers) ? r.headers : r.headers ? Object.entries(r.headers).flatMap(([key, v]) => [].concat(v).map((value) => ({ key, value: String(value) }))) : []);
    const body = r.body ?? r.text ?? (r.bodyBase64 ? b64ToText(r.bodyBase64) : '');
    Object.defineProperty(this, '_body', { value: typeof body === 'string' ? body : body == null ? '' : JSON.stringify(body), writable: true });
    this.responseTime = Number(r.responseTime ?? r.time ?? 0);
    this.responseSize = Number(r.responseSize ?? r.size ?? new TextEncoder().encode(this._body).length);
    const cookies = r.cookies ?? this.headers.filter((h) => h.key.toLowerCase() === 'set-cookie').map((h) => parseSetCookie(h.value));
    this.cookies = new PropertyList(cookies, { kind: 'cookie' });
  }
  text() { return this._body; }
  json(reviver) {
    try {
      return JSON.parse(this._body, reviver);
    } catch (e) {
      const err = new SyntaxError(`JSONError: ${e.message.replace(/^JSON\.parse: /, '')} — the response body is not valid JSON${this._body.trim() ? ` (it starts with ${JSON.stringify(this._body.trim().slice(0, 40))})` : ' (it is empty)'}`);
      err.name = 'JSONError';
      throw err;
    }
  }
  jsonp(reviver) {
    const m = /^[^(]*\(([\s\S]*)\)\s*;?\s*$/.exec(this._body.trim());
    return JSON.parse(m ? m[1] : this._body, reviver);
  }
  reason() { return this.status; }
  get stream() { return new TextEncoder().encode(this._body); }
  size() { const header = this.headers.toString().length; return { body: this.responseSize, header, total: this.responseSize + header }; }
  contentInfo() {
    const ct = this.headers.get('Content-Type') || '';
    const [mimeType, ...params] = ct.split(';').map((s) => s.trim());
    const charset = params.find((p) => /^charset=/i.test(p))?.split('=')[1];
    const cd = this.headers.get('Content-Disposition') || '';
    const fileName = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd)?.[1];
    return { contentType: ct, mimeType: mimeType || 'text/plain', mimeFormat: (mimeType || '').split('/')[1] || 'plain', charset: charset || 'utf8', ...(fileName ? { fileName } : {}) };
  }
  dataURI() { return `data:${this.contentInfo().mimeType};base64,${btoa(unescape(encodeURIComponent(this._body)))}`; }
  toJSON() { return { code: this.code, status: this.status, headers: this.headers.toJSON(), body: this._body, responseTime: this.responseTime, responseSize: this.responseSize, cookies: this.cookies.toJSON() }; }
}
