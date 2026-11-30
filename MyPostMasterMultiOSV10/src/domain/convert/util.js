// Shared helpers for the importers / exporters: builders and normalisation to the DATA-MODEL (collection v2.1).
import { uid } from './ids.js';
import { parseUrl, buildRaw } from '../url.js';

export { uid };
export const SCHEMA_21 = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';
export const SCHEMA_20 = 'https://schema.getpostman.com/json/collection/v2.0.0/collection.json';
export const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

export const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
export const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Removes undefined keys (so deep equality is stable). */
export function prune(o) {
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o;
}

export function descr(d) {
  if (d == null) return undefined;
  if (typeof d === 'string') return d === '' ? undefined : d;
  if (typeof d === 'object' && typeof d.content === 'string') return d.content === '' ? undefined : d.content;
  return undefined;
}

export function str(v) {
  if (v === undefined || v === null) return '';
  return typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/** KV normaliser. `allowNull` keeps value null (query params without '='). */
export function normKV(kv, allowNull = false) {
  const out = { key: str(kv.key ?? kv.name), value: allowNull && kv.value === null ? null : str(kv.value) };
  if (kv.disabled === true || kv.enabled === false) out.disabled = true;
  const d = descr(kv.description);
  if (d) out.description = d;
  if (kv.type && kv.type !== 'text' && kv.type !== 'string' && kv.type !== 'default') out.type = kv.type;
  return out;
}

export function parseHeaderLines(text) {
  return String(text || '').split(/\r?\n/).filter((l) => l.trim()).map((line) => {
    let disabled = false;
    let l = line.trim();
    if (l.startsWith('//')) { disabled = true; l = l.slice(2).trim(); }
    const i = l.indexOf(':');
    const kv = i < 0 ? { key: l, value: '' } : { key: l.slice(0, i).trim(), value: l.slice(i + 1).trim() };
    if (disabled) kv.disabled = true;
    return kv;
  });
}

export function normHeaders(h) {
  if (!h) return [];
  if (typeof h === 'string') return parseHeaderLines(h);
  if (Array.isArray(h)) return h.filter(Boolean).map((x) => (typeof x === 'string' ? parseHeaderLines(x)[0] : normKV(x))).filter(Boolean).map((kv) => { delete kv.type; return kv; });
  if (isObj(h)) return Object.entries(h).map(([key, value]) => ({ key, value: str(value) }));
  return [];
}

export function normUrl(u) {
  if (u == null) return parseUrl('');
  if (typeof u === 'string') return parseUrl(u);
  const raw = typeof u.raw === 'string' ? u.raw : buildRaw(u);
  const p = parseUrl(raw);
  if (Array.isArray(u.query) && u.query.length) p.query = u.query.map((q) => { const kv = normKV(q, true); delete kv.type; return kv; });
  if (Array.isArray(u.variable) && u.variable.length) {
    const orig = u.variable.map((v) => { const kv = normKV({ ...v, key: v.key ?? v.id }); delete kv.type; return kv; });
    const names = new Set((p.variable || []).map((v) => v.key));
    p.variable = (p.variable || []).map((v) => orig.find((o) => o.key === v.key) || v);
    for (const o of orig) if (!names.has(o.key)) p.variable.push(o);
  }
  return p;
}

export function normAuthType(t) {
  return t === 'edgegrid' ? 'akamai' : t;
}

/** Auth (v2.1 arrays or v2.0 objects) → v2.1 normalised. Returns undefined for undefined. */
export function normAuth(a) {
  if (a === undefined) return undefined;
  if (a === null) return null;
  if (!isObj(a) || !a.type) return undefined;
  const type = normAuthType(a.type);
  const out = { type };
  if (type === 'noauth') return out;
  const src = a[a.type] ?? a[type];
  let params = [];
  if (Array.isArray(src)) params = src.map((p) => prune({ key: str(p.key), value: p.value === undefined ? '' : p.value, type: p.type || 'string' }));
  else if (isObj(src)) params = Object.entries(src).map(([key, value]) => ({ key, value, type: typeof value === 'string' ? 'string' : 'any' }));
  out[type] = params;
  return out;
}

export function authParams(auth) {
  const o = {};
  if (!auth || !auth.type) return o;
  for (const p of auth[auth.type] || []) o[p.key] = p.value;
  return o;
}

export function makeAuth(type, obj = {}) {
  if (type === 'noauth') return { type };
  return { type, [type]: Object.entries(obj).map(([key, value]) => ({ key, value, type: typeof value === 'string' ? 'string' : 'any' })) };
}

export function normBody(b) {
  if (!isObj(b) || !b.mode) return undefined;
  const out = { mode: b.mode };
  switch (b.mode) {
    case 'raw':
      out.raw = str(b.raw);
      if (b.options?.raw?.language) out.options = { raw: { language: b.options.raw.language } };
      break;
    case 'urlencoded':
      out.urlencoded = (b.urlencoded || []).map((kv) => { const k = normKV(kv); delete k.type; return k; });
      break;
    case 'formdata':
      out.formdata = (b.formdata || []).map((f) => {
        const type = f.type === 'file' ? 'file' : 'text';
        const item = { key: str(f.key), type };
        if (type === 'text') item.value = str(f.value);
        else {
          if (f.src !== undefined && f.src !== null) item.src = f.src;
          else if (f.value) item.src = f.value;
        }
        if (f.disabled === true || f.enabled === false) item.disabled = true;
        if (f.contentType) item.contentType = f.contentType;
        const d = descr(f.description);
        if (d) item.description = d;
        return item;
      });
      break;
    case 'file':
      out.file = prune({ src: b.file?.src ?? undefined, content: b.file?.content ?? undefined });
      break;
    case 'graphql': {
      const g = b.graphql || {};
      out.graphql = prune({ query: str(g.query), variables: g.variables === undefined || g.variables === null ? '' : typeof g.variables === 'string' ? g.variables : JSON.stringify(g.variables, null, 2), operationName: g.operationName || undefined });
      break;
    }
    case 'none': break;
    default: break;
  }
  if (b.disabled === true) out.disabled = true;
  return out;
}

export function normEvents(ev) {
  if (!Array.isArray(ev)) return undefined;
  const out = ev.filter((e) => e && e.listen).map((e) => {
    const s = e.script || {};
    const exec = Array.isArray(s.exec) ? s.exec.map(String) : typeof s.exec === 'string' ? s.exec.split(/\r?\n/) : [];
    const o = { listen: e.listen, script: { type: s.type || 'text/javascript', exec } };
    if (e.disabled === true) o.disabled = true;
    return o;
  }).filter((e) => e.script.exec.some((l) => l.trim() !== ''));
  return out.length ? out : undefined;
}

export function scriptEvents(pre, test) {
  const ev = [];
  if (pre && String(pre).trim()) ev.push({ listen: 'prerequest', script: { type: 'text/javascript', exec: String(pre).split(/\r?\n/) } });
  if (test && String(test).trim()) ev.push({ listen: 'test', script: { type: 'text/javascript', exec: String(test).split(/\r?\n/) } });
  return ev.length ? ev : undefined;
}

export function normVariables(v) {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter(Boolean).map((x) => prune({
    key: str(x.key ?? x.id ?? x.name), value: x.value === undefined ? '' : x.value,
    type: x.type && x.type !== 'text' ? x.type : undefined, disabled: x.disabled === true ? true : undefined, description: descr(x.description),
  }));
  return out.length ? out : undefined;
}

export function normRequest(r) {
  if (r == null) return { method: 'GET', url: parseUrl(''), header: [] };
  if (typeof r === 'string') return { method: 'GET', url: parseUrl(r), header: [] };
  const out = { method: String(r.method || 'GET').toUpperCase(), url: normUrl(r.url), header: normHeaders(r.header) };
  const body = normBody(r.body);
  if (body) out.body = body;
  if ('auth' in r) { const a = normAuth(r.auth); if (a !== undefined) out.auth = a; }
  const d = descr(r.description);
  if (d) out.description = d;
  return out;
}

export function normExample(ex, fallbackRequest) {
  const out = {
    id: uid(), name: str(ex.name) || 'Example',
    originalRequest: normRequest(ex.originalRequest ?? fallbackRequest),
    status: str(ex.status), code: Number(ex.code) || 0,
    header: normHeaders(ex.header), cookie: Array.isArray(ex.cookie) ? clone(ex.cookie) : [], body: str(ex.body),
  };
  if (ex._postman_previewlanguage) out._postman_previewlanguage = ex._postman_previewlanguage;
  if (typeof ex.responseTime === 'number') out.responseTime = ex.responseTime;
  return out;
}

export function normItem(it) {
  if (Array.isArray(it.item) || (!it.request && Array.isArray(it.items))) {
    const out = { id: uid(), name: str(it.name) || 'Folder', item: (it.item || it.items || []).filter(Boolean).map(normItem) };
    const d = descr(it.description);
    if (d) out.description = d;
    const a = normAuth(it.auth);
    if (a !== undefined) out.auth = a;
    const ev = normEvents(it.event);
    if (ev) out.event = ev;
    if (isObj(it.protocolProfileBehavior) && Object.keys(it.protocolProfileBehavior).length) out.protocolProfileBehavior = clone(it.protocolProfileBehavior);
    return out;
  }
  const request = normRequest(it.request);
  const out = { id: uid(), name: str(it.name) || request.url.raw || 'New Request', request };
  const d = descr(it.description);
  if (d) out.description = d;
  out.response = (it.response || []).filter(Boolean).map((ex) => normExample(ex, request));
  const ev = normEvents(it.event);
  if (ev) out.event = ev;
  if (isObj(it.protocolProfileBehavior) && Object.keys(it.protocolProfileBehavior).length) out.protocolProfileBehavior = clone(it.protocolProfileBehavior);
  if (isObj(it.mypm)) out.mypm = clone(it.mypm);
  return out;
}

export function normCollection(c) {
  const info = c.info || {};
  const out = { info: { _postman_id: uid(), name: str(info.name || c.name) || 'Imported collection', schema: SCHEMA_21 }, item: (c.item || []).filter(Boolean).map(normItem) };
  const d = descr(info.description ?? c.description);
  if (d) out.info.description = d;
  if (info.version != null) out.info.version = isObj(info.version) ? [info.version.major ?? 0, info.version.minor ?? 0, info.version.patch ?? 0].join('.') : String(info.version);
  const a = normAuth(c.auth);
  if (a !== undefined) out.auth = a;
  const ev = normEvents(c.event);
  if (ev) out.event = ev;
  const v = normVariables(c.variable);
  if (v) out.variable = v;
  if (isObj(c.protocolProfileBehavior) && Object.keys(c.protocolProfileBehavior).length) out.protocolProfileBehavior = clone(c.protocolProfileBehavior);
  if (isObj(c.mypm)) out.mypm = clone(c.mypm);
  return out;
}

// ---- builders used by the other importers (OpenAPI, HAR, cURL …) ----

export function newCollection(name, extra = {}) {
  return prune({ info: prune({ _postman_id: uid(), name: name || 'Imported collection', schema: SCHEMA_21, description: extra.description || undefined, version: extra.version || undefined }), item: [], auth: extra.auth, variable: extra.variable, event: extra.event });
}

export function newFolder(name, items = [], extra = {}) {
  return prune({ id: uid(), name: name || 'Folder', description: extra.description || undefined, item: items, auth: extra.auth });
}

/** Builds a RequestItem from loose parts (url string or object; headers KV[]). */
export function newRequestItem({ name, method = 'GET', url = '', header = [], body, auth, description, response = [], event, protocolProfileBehavior, mypm }) {
  const request = { method: String(method).toUpperCase(), url: typeof url === 'string' ? parseUrl(url) : url, header };
  if (body) request.body = body;
  if (auth !== undefined) request.auth = auth;
  if (description) request.description = description;
  const item = { id: uid(), name: name || request.url.raw || 'New Request', request, response };
  if (event) item.event = event;
  if (protocolProfileBehavior && Object.keys(protocolProfileBehavior).length) item.protocolProfileBehavior = protocolProfileBehavior;
  if (mypm) item.mypm = mypm;
  return item;
}

export function newExample({ name, request, code = 200, status, header = [], body = '', previewLanguage }) {
  const ex = { id: uid(), name: name || String(code), originalRequest: clone(request), status: status || STATUS_TEXT[code] || '', code: Number(code) || 0, header, cookie: [], body: str(body) };
  if (previewLanguage) ex._postman_previewlanguage = previewLanguage;
  return ex;
}

export function languageOf(contentType) {
  const ct = String(contentType || '').toLowerCase();
  if (/json/.test(ct)) return 'json';
  if (/xml/.test(ct)) return 'xml';
  if (/html/.test(ct)) return 'html';
  if (/javascript/.test(ct)) return 'javascript';
  return 'text';
}

export function rawBody(raw, language) {
  const b = { mode: 'raw', raw: str(raw) };
  if (language) b.options = { raw: { language } };
  return b;
}

export function headerValue(headers, name) {
  const h = (headers || []).find((x) => x && !x.disabled && String(x.key).toLowerCase() === name.toLowerCase());
  return h ? h.value : undefined;
}

export function looksJson(s) {
  const t = String(s || '').trim();
  if (!/^[[{]/.test(t)) return false;
  try { JSON.parse(t); return true; } catch { return false; }
}

/** Walks every request item (depth first); cb(item, folders[]). */
export function walkRequests(items, cb, folders = []) {
  for (const it of items || []) {
    if (Array.isArray(it.item)) walkRequests(it.item, cb, [...folders, it]);
    else if (it.request) cb(it, folders);
  }
}

export function mapAuthDeep(node, fn) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map((x) => mapAuthDeep(x, fn));
  const out = {};
  for (const [k, v] of Object.entries(node)) out[k] = k === 'auth' && v && typeof v === 'object' && !Array.isArray(v) && v.type ? fn(v) : mapAuthDeep(v, fn);
  return out;
}

export const STATUS_TEXT = {
  100: 'Continue', 101: 'Switching Protocols', 200: 'OK', 201: 'Created', 202: 'Accepted', 203: 'Non-Authoritative Information', 204: 'No Content', 205: 'Reset Content', 206: 'Partial Content',
  300: 'Multiple Choices', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 307: 'Temporary Redirect', 308: 'Permanent Redirect',
  400: 'Bad Request', 401: 'Unauthorized', 402: 'Payment Required', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 412: 'Precondition Failed', 413: 'Payload Too Large', 415: 'Unsupported Media Type', 422: 'Unprocessable Entity', 429: 'Too Many Requests',
  500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
};
