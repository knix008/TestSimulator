// Variable scopes, {{variable}} resolution and request resolution (dev/DATA-MODEL.md "Variable resolution",
// "Resolved request"). Pure ES module — Node 22 and the browser.
import { parseUrl, encodeUrl } from '../domain/url.js';
import { dynamicValue, isDynamicVariable } from './dynamic.js';
import { RAW_CONTENT_TYPES } from './body.js';

/** Nearest first. */
export const SCOPE_ORDER = ['local', 'data', 'environment', 'collection', 'globals'];
export const SCOPE_NAMES = [...SCOPE_ORDER, 'vault'];
const MAX_DEPTH = 10;

function normaliseEntries(input) {
  if (input == null) return { entries: [], name: undefined };
  let name;
  let list = input;
  if (!Array.isArray(input) && typeof input === 'object' && Array.isArray(input.values)) { name = input.name; list = input.values; }
  if (Array.isArray(list)) {
    return {
      name,
      entries: list.filter((v) => v && v.key != null).map((v) => ({
        key: String(v.key), value: v.value, enabled: v.enabled !== false && v.disabled !== true,
        ...(v.type !== undefined ? { type: v.type } : {}),
        ...(v.allowedDomains ? { allowedDomains: v.allowedDomains } : {}),
      })),
    };
  }
  if (typeof list === 'object') return { name, entries: Object.entries(list).map(([key, value]) => ({ key, value, enabled: true })) };
  return { entries: [], name };
}

/**
 * Creates the variable scopes. Each scope is a `{ key, value, enabled?, disabled?, type? }[]` list, a plain object,
 * or an Environment-like `{ name, values: [...] }`.
 * `names` optionally gives display names ({ environment: 'Dev', collection: 'My API' }) — pm.environment.name.
 */
export function createScopes(init = {}, { names = {} } = {}) {
  const store = {};
  const scopeNames = { globals: 'globals', ...names };
  for (const scope of SCOPE_NAMES) {
    const { entries, name } = normaliseEntries(init[scope]);
    store[scope] = entries;
    if (name && !names[scope]) scopeNames[scope] = name;
  }
  const changeLog = {};
  const check = (scope) => { if (!store[scope]) throw new Error(`Unknown variable scope "${scope}"`); };
  const note = (scope, key, op, value) => {
    const c = (changeLog[scope] ||= { set: {}, unset: [] });
    if (op === 'set') { c.set[key] = value; c.unset = c.unset.filter((k) => k !== key); }
    else { delete c.set[key]; if (!c.unset.includes(key)) c.unset.push(key); }
  };
  const find = (scope, key) => store[scope].find((e) => e.key === key && e.enabled);

  const api = {
    scopes: SCOPE_NAMES,
    names: scopeNames,
    /** Value of `name` from the nearest scope (or only from `scope`); undefined when absent. */
    get(name, scope) {
      if (scope) { check(scope); return find(scope, String(name))?.value; }
      for (const s of SCOPE_ORDER) { const e = find(s, String(name)); if (e) return e.value; }
      return undefined;
    },
    has(name, scope) {
      if (scope) { check(scope); return Boolean(find(scope, String(name))); }
      return SCOPE_ORDER.some((s) => find(s, String(name)));
    },
    /** Which scope `name` comes from (nearest), or null. */
    scopeOf(name) { return SCOPE_ORDER.find((s) => find(s, String(name))) ?? null; },
    vault(key) { return find('vault', String(key))?.value; },
    vaultEntry(key) { return find('vault', String(key)) ?? null; },
    set(scope, key, value) {
      check(scope);
      key = String(key);
      const existing = store[scope].find((e) => e.key === key);
      if (existing) { existing.value = value; existing.enabled = true; }
      else store[scope].push({ key, value, enabled: true });
      note(scope, key, 'set', value);
    },
    unset(scope, key) {
      check(scope);
      key = String(key);
      const before = store[scope].length;
      store[scope] = store[scope].filter((e) => e.key !== key);
      if (store[scope].length !== before) note(scope, key, 'unset');
    },
    clear(scope) {
      check(scope);
      for (const e of store[scope]) note(scope, e.key, 'unset');
      store[scope] = [];
    },
    /** key → value of the enabled variables of `scope`; without a scope, all of them merged (nearest wins). */
    toObject(scope) {
      if (scope) {
        check(scope);
        const out = {};
        for (const e of store[scope]) if (e.enabled) out[e.key] = e.value;
        return out;
      }
      const out = {};
      for (const s of [...SCOPE_ORDER].reverse()) Object.assign(out, api.toObject(s));
      return out;
    },
    /** Copy of the scope's entries `{ key, value, enabled, type? }[]`. */
    list(scope) { check(scope); return store[scope].map((e) => ({ ...e })); },
    /** What changed since creation: `{ [scope]: { set: { key: value }, unset: [key] } }` (only changed scopes). */
    changes() {
      const out = {};
      for (const [scope, c] of Object.entries(changeLog)) {
        if (Object.keys(c.set).length || c.unset.length) out[scope] = { set: { ...c.set }, unset: [...c.unset] };
      }
      return out;
    },
    /** Applies a changes() object (e.g. coming back from the sandbox worker). */
    applyChanges(changes) {
      for (const [scope, c] of Object.entries(changes || {})) {
        if (!store[scope]) continue;
        for (const key of c.unset || []) api.unset(scope, key);
        for (const [key, value] of Object.entries(c.set || {})) api.set(scope, key, value);
      }
    },
    /** Plain data to rebuild the scopes elsewhere: createScopes(s.serialize().scopes, { names: s.serialize().names }). */
    serialize() {
      const scopes = {};
      for (const s of SCOPE_NAMES) scopes[s] = api.list(s);
      return { scopes, names: { ...scopeNames } };
    },
  };
  return api;
}

/** Names of the {{variables}} used in `text` (in order, unique; `$dynamic` and `vault:` names included). */
export function variablesIn(text) {
  const out = [];
  if (text == null) return out;
  const re = /\{\{([^{}]+?)\}\}/g;
  let m;
  while ((m = re.exec(String(text)))) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

export function stringifyValue(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'object') { try { return JSON.stringify(v); } catch { return String(v); } }
  return String(v);
}

/**
 * Replaces {{name}} with variable values (nearest scope first), {{$dynamic}} with a new value per occurrence and
 * {{vault:key}} from the vault; recursive (≤ 10 levels). Unknown names stay as they are and go into `unresolved`.
 * `scopes` is a createScopes() object or anything with get(name) (and optionally vault(key)).
 */
export function resolve(text, scopes, { unresolved, dynamic = true } = {}) {
  if (text === undefined || text === null) return text;
  let s = String(text);
  if (!s.includes('{{')) return s;
  const re = /\{\{([^{}]+?)\}\}/g;
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    let changed = false;
    s = s.replace(re, (whole, name) => {
      if (name.startsWith('vault:')) {
        const v = scopes?.vault ? scopes.vault(name.slice(6)) : undefined;
        if (v === undefined) return whole;
        changed = true;
        return stringifyValue(v);
      }
      if (scopes?.has ? scopes.has(name) : scopes?.get?.(name) !== undefined) {
        changed = true;
        return stringifyValue(scopes.get(name));
      }
      if (name.startsWith('$') && dynamic && isDynamicVariable(name)) {
        changed = true;
        return dynamicValue(name);
      }
      return whole;
    });
    if (!changed || !s.includes('{{')) break;
  }
  if (unresolved) {
    for (const name of variablesIn(s)) {
      if (!dynamic && name.startsWith('$') && isDynamicVariable(name)) continue;
      unresolved.add(name);
    }
  }
  return s;
}

const PRUNED_BODY_METHODS = new Set(['GET', 'COPY', 'HEAD', 'PURGE', 'UNLOCK']);

const hasHeader = (headers, key) => headers.some((h) => h.key.toLowerCase() === key.toLowerCase());
// What a KV value must not contain once inside the query string.
const encQueryKey = (s) => String(s).replace(/%(?![0-9A-Fa-f]{2})/g, '%25').replace(/&/g, '%26').replace(/#/g, '%23').replace(/=/g, '%3D').replace(/\+/g, '%2B');
const encQueryValue = (s) => String(s).replace(/%(?![0-9A-Fa-f]{2})/g, '%25').replace(/&/g, '%26').replace(/#/g, '%23').replace(/\+/g, '%2B');
const encPathVar = (s) => String(s).replace(/%(?![0-9A-Fa-f]{2})/g, '%25').replace(/[/?#]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

function rawOf(url) {
  if (url == null) return '';
  if (typeof url === 'string') return url;
  if (url.raw != null) return url.raw;
  let s = url.protocol ? `${url.protocol}://` : '';
  s += Array.isArray(url.host) ? url.host.join('.') : url.host ?? '';
  if (url.port) s += `:${url.port}`;
  if (url.path) s += `/${Array.isArray(url.path) ? url.path.join('/') : String(url.path).replace(/^\//, '')}`;
  return s;
}

/** Splits off ?query and #hash outside {{…}}. */
function splitQuery(raw) {
  let depth = 0;
  let q = -1;
  let h = -1;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '{' && raw[i + 1] === '{') { depth++; i++; continue; }
    if (depth && raw[i] === '}' && raw[i + 1] === '}') { depth--; i++; continue; }
    if (depth) continue;
    if (raw[i] === '#' && h < 0) { h = i; break; }
    if (raw[i] === '?' && q < 0) q = i;
  }
  const end = h >= 0 ? h : raw.length;
  return {
    base: raw.slice(0, q >= 0 ? q : end),
    query: q >= 0 ? raw.slice(q + 1, end) : null,
    hash: h >= 0 ? raw.slice(h + 1) : null,
  };
}

/**
 * Resolves a v2.1 Request into the Resolved form (DATA-MODEL). Auth is not applied here (see auth/index.js applyAuth).
 * `protocolProfileBehavior` — the merged item/folder/collection settings; `settings` — app settings
 * ({ followRedirects, maxRedirects, sslVerification|strictSSL, requestTimeout|timeoutMs, protocolVersion, disableCookies }).
 * The returned object also carries `unresolved: string[]` (variable names left unresolved).
 */
export function resolveRequest(request, scopes, { protocolProfileBehavior = {}, settings = {}, unresolved = new Set(), dynamic = true } = {}) {
  const ppb = protocolProfileBehavior || {};
  const r = (s) => resolve(s, scopes, { unresolved, dynamic });
  const req = request || {};
  const method = String(r(req.method || 'GET')).toUpperCase();

  // ── URL
  const urlObj = typeof req.url === 'string' ? parseUrl(req.url) : (req.url || {});
  const raw = rawOf(req.url);
  const parts = splitQuery(raw);
  let base = r(parts.base).trim();
  const pathVars = Array.isArray(urlObj.variable) ? urlObj.variable : [];
  if (pathVars.length) {
    const m = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/[^/]*)?(.*)$/.exec(base);
    const origin = m[1] || '';
    const path = m[2].split('/').map((seg) => {
      if (!seg.startsWith(':')) return seg;
      const v = pathVars.find((pv) => pv && pv.key === seg.slice(1) && !pv.disabled);
      return v && v.value != null && v.value !== '' ? encPathVar(r(String(v.value))) : seg;
    });
    base = origin + path.join('/');
  }
  if (base && !/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(base)) base = `http://${base}`;
  let query = null;
  if (Array.isArray(urlObj.query) && typeof req.url !== 'string') {
    const on = urlObj.query.filter((kv) => kv && !kv.disabled && !(kv.key === '' && (kv.value == null || kv.value === '')));
    if (on.length) query = on.map((kv) => (kv.value === null || kv.value === undefined ? encQueryKey(r(kv.key ?? '')) : `${encQueryKey(r(kv.key ?? ''))}=${encQueryValue(r(String(kv.value)))}`)).join('&');
  } else if (parts.query !== null) query = r(parts.query);
  let url = base + (query !== null && query !== '' ? `?${query}` : '') + (parts.hash !== null ? `#${r(parts.hash)}` : '');
  if (!ppb.disableUrlEncoding) url = encodeUrl(url);

  // ── headers
  const headers = [];
  for (const h of req.header || []) {
    if (!h || h.disabled || h.key == null || String(h.key).trim() === '') continue;
    headers.push({ key: r(String(h.key)), value: r(h.value == null ? '' : String(h.value)) });
  }

  // ── body
  let body = null;
  const b = req.body;
  if (b && !b.disabled && b.mode && b.mode !== 'none' && !(PRUNED_BODY_METHODS.has(method) && !ppb.disableBodyPruning)) {
    switch (b.mode) {
      case 'raw': {
        const language = b.options?.raw?.language;
        body = { mode: 'raw', raw: r(b.raw ?? ''), ...(language ? { language } : {}) };
        if (language && RAW_CONTENT_TYPES[language] && !hasHeader(headers, 'content-type')) headers.push({ key: 'Content-Type', value: RAW_CONTENT_TYPES[language] });
        break;
      }
      case 'urlencoded':
        body = { mode: 'urlencoded', urlencoded: (b.urlencoded || []).filter((kv) => kv && !kv.disabled && kv.key != null).map((kv) => ({ key: r(String(kv.key)), value: r(kv.value == null ? '' : String(kv.value)) })) };
        if (!hasHeader(headers, 'content-type')) headers.push({ key: 'Content-Type', value: 'application/x-www-form-urlencoded' });
        break;
      case 'formdata':
        body = {
          mode: 'formdata',
          formdata: (b.formdata || []).filter((p) => p && !p.disabled && p.key != null).flatMap((p) => {
            const ct = p.contentType ? { contentType: r(p.contentType) } : {};
            if (p.type === 'file') {
              const srcs = Array.isArray(p.src) ? p.src : p.src != null ? [p.src] : [];
              return srcs.map((src) => ({ key: r(String(p.key)), type: 'file', src: String(src), ...ct }));
            }
            return [{ key: r(String(p.key)), type: 'text', value: r(p.value == null ? '' : String(p.value)), ...ct }];
          }),
        };
        break;
      case 'file':
        body = { mode: 'file', file: { src: b.file?.src ?? '', ...(b.file?.content != null ? { content: b.file.content } : {}) } };
        break;
      case 'graphql': {
        const g = b.graphql || {};
        body = { mode: 'graphql', graphql: { query: r(g.query ?? ''), variables: r(g.variables ?? ''), ...(g.operationName ? { operationName: r(g.operationName) } : {}) } };
        if (!hasHeader(headers, 'content-type')) headers.push({ key: 'Content-Type', value: 'application/json' });
        break;
      }
      default: body = null;
    }
  }

  const pick = (a, b, d) => (a !== undefined && a !== null ? a : b !== undefined && b !== null ? b : d);
  const options = {
    followRedirects: pick(ppb.followRedirects, settings.followRedirects, true),
    maxRedirects: pick(ppb.maxRedirects, settings.maxRedirects, 10),
    followOriginalHttpMethod: pick(ppb.followOriginalHttpMethod, settings.followOriginalHttpMethod, false),
    followAuthorizationHeader: pick(ppb.followAuthorizationHeader, settings.followAuthorizationHeader, false),
    strictSSL: pick(ppb.strictSSL, pick(settings.strictSSL, settings.sslVerification, true), true),
    timeoutMs: pick(ppb.requestTimeout, pick(settings.timeoutMs, settings.requestTimeout, 0), 0),
    protocolVersion: pick(ppb.protocolVersion, settings.protocolVersion, 'auto'),
    disableCookies: pick(ppb.disableCookies, settings.disableCookies, false),
  };
  if (ppb.removeRefererHeaderOnRedirect !== undefined) options.removeRefererHeaderOnRedirect = ppb.removeRefererHeaderOnRedirect;
  if (ppb.insecureHTTPParser !== undefined) options.insecureHTTPParser = ppb.insecureHTTPParser;
  if (ppb.tlsDisabledProtocols) options.tlsDisabledProtocols = ppb.tlsDisabledProtocols;
  if (ppb.tlsCipherSelection) options.tlsCipherSelection = ppb.tlsCipherSelection;

  const out = { method, url, headers, body, options, unresolved: [...unresolved] };
  if (req.description != null) out.description = typeof req.description === 'string' ? req.description : req.description?.content;
  if (req.name != null) out.name = req.name;
  return out;
}
