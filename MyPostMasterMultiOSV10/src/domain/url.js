// URL helpers shared by the whole app (Postman-compatible URL objects — see dev/DATA-MODEL.md "Url").
// `raw` is the truth; the parts (protocol, host[], port, path[], query KV[], variable KV[], hash) are derived from it.
// `{{variables}}` are treated as opaque: separators inside `{{…}}` never split anything.
// Pure ES module — no Node built-ins, no DOM.

/** Index of `ch` in `s` outside `{{…}}`, starting at `from`; -1 when absent. */
function indexOutside(s, ch, from = 0) {
  let depth = 0;
  for (let i = from; i < s.length; i++) {
    if (s[i] === '{' && s[i + 1] === '{') { depth++; i++; continue; }
    if (depth && s[i] === '}' && s[i + 1] === '}') { depth--; i++; continue; }
    if (!depth && s[i] === ch) return i;
  }
  return -1;
}

function lastIndexOutside(s, ch) {
  let last = -1;
  let i = indexOutside(s, ch);
  while (i >= 0) { last = i; i = indexOutside(s, ch, i + 1); }
  return last;
}

function splitOutside(s, ch) {
  const out = [];
  let start = 0;
  let i = indexOutside(s, ch);
  while (i >= 0) { out.push(s.slice(start, i)); start = i + 1; i = indexOutside(s, ch, start); }
  out.push(s.slice(start));
  return out;
}

/** Splits a raw URL into { base, query (string|null), hash (string|null) }. */
function splitRaw(raw) {
  let rest = String(raw ?? '');
  let hash = null;
  let query = null;
  const hi = indexOutside(rest, '#');
  if (hi >= 0) { hash = rest.slice(hi + 1); rest = rest.slice(0, hi); }
  const qi = indexOutside(rest, '?');
  if (qi >= 0) { query = rest.slice(qi + 1); rest = rest.slice(0, qi); }
  return { base: rest, query, hash };
}

function parseQueryString(qs) {
  if (qs == null || qs === '') return [];
  return splitOutside(qs, '&').filter((p) => p !== '').map((p) => {
    const eq = indexOutside(p, '=');
    return eq < 0 ? { key: p, value: null } : { key: p.slice(0, eq), value: p.slice(eq + 1) };
  });
}

function queryPair(kv) {
  const key = kv.key == null ? '' : String(kv.key);
  if (kv.value === null || kv.value === undefined) return key;
  return `${key}=${kv.value}`;
}

/** Parses a raw URL string into a DATA-MODEL Url object. */
export function parseUrl(raw) {
  raw = raw == null ? '' : String(raw);
  const url = { raw };
  const { base, query, hash } = splitRaw(raw.trim());
  let rest = base;
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(rest);
  if (m) { url.protocol = m[1]; rest = rest.slice(m[0].length); }
  const si = indexOutside(rest, '/');
  let hostPart = si >= 0 ? rest.slice(0, si) : rest;
  const pathPart = si >= 0 ? rest.slice(si + 1) : null;
  const pi = lastIndexOutside(hostPart, ':');
  if (pi >= 0 && /^(\d+|\{\{[^{}]*\}\})$/.test(hostPart.slice(pi + 1))) {
    url.port = hostPart.slice(pi + 1);
    hostPart = hostPart.slice(0, pi);
  }
  if (hostPart) url.host = splitOutside(hostPart, '.');
  if (pathPart !== null) url.path = splitOutside(pathPart, '/');
  if (query !== null) {
    const q = parseQueryString(query);
    if (q.length) url.query = q;
  }
  if (hash !== null) url.hash = hash;
  const vars = (url.path || []).filter((seg) => /^:[^:/]+$/.test(seg)).map((seg) => ({ key: seg.slice(1), value: '' }));
  if (vars.length) url.variable = vars;
  return url;
}

/** Builds the raw string from Url parts (enabled query params only). */
export function buildRaw(u) {
  if (u == null) return '';
  if (typeof u === 'string') return u;
  let s = '';
  if (u.protocol) s += `${u.protocol}://`;
  if (u.host != null) s += Array.isArray(u.host) ? u.host.join('.') : String(u.host);
  if (u.port) s += `:${u.port}`;
  if (u.path != null) {
    const p = Array.isArray(u.path) ? u.path.map((x) => (typeof x === 'object' && x ? x.value ?? '' : x)).join('/') : String(u.path).replace(/^\//, '');
    if (p !== '' || (Array.isArray(u.path) && u.path.length)) s += `/${p}`;
  }
  const q = (u.query || []).filter((kv) => kv && !kv.disabled);
  if (q.length) s += `?${q.map(queryPair).join('&')}`;
  if (u.hash) s += `#${u.hash}`;
  return s;
}

/** Query parameters of a raw URL as KV[] (value null = no '=' in the URL). */
export function queryFromRaw(raw) {
  return parseQueryString(splitRaw(raw).query);
}

/** Rewrites the query part of `raw` from KV[]; disabled params are left out of raw. `{{vars}}` are untouched. */
export function setQuery(raw, kvs) {
  const { base, hash } = splitRaw(raw);
  const on = (kvs || []).filter((kv) => kv && !kv.disabled && !(kv.key === '' && (kv.value == null || kv.value === '')));
  let s = base;
  if (on.length) s += `?${on.map(queryPair).join('&')}`;
  if (hash !== null) s += `#${hash}`;
  return s;
}

/** Like setQuery but on a Url object: returns a new Url whose raw excludes disabled params and whose `query` keeps all of them. */
export function syncQuery(url, kvs) {
  const raw = setQuery(typeof url === 'string' ? url : url?.raw ?? buildRaw(url), kvs);
  const next = parseUrl(raw);
  if (kvs && kvs.length) next.query = kvs.map((kv) => ({ ...kv }));
  else delete next.query;
  const prev = typeof url === 'object' && url ? url.variable : null;
  if (next.variable && prev) next.variable = next.variable.map((v) => ({ ...v, ...(prev.find((p) => p.key === v.key) || {}) }));
  return next;
}

/** Names of the `:name` path variables of a raw URL, in order. */
export function pathVariables(raw) {
  return (parseUrl(raw).variable || []).map((v) => v.key);
}

const HEX = '0123456789ABCDEF';
const enc = new TextEncoder();

function encodePart(s, mustEncode) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '{' && s[i + 1] === '{') {
      const end = s.indexOf('}}', i + 2);
      if (end > 0) { out += s.slice(i, end + 2); i = end + 1; continue; }
    }
    if (c === '%') {
      out += /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3)) ? '%' : '%25';
      continue;
    }
    const code = s.codePointAt(i);
    if (code > 0xffff) i++;
    if (code < 0x21 || code > 0x7e || mustEncode.includes(c)) {
      for (const b of enc.encode(String.fromCodePoint(code))) out += `%${HEX[b >> 4]}${HEX[b & 15]}`;
    } else out += c;
  }
  return out;
}

/** Postman-like encoding of a resolved URL: encodes only what must be encoded and keeps valid `%xx` escapes. */
export function encodeUrl(str) {
  const { base, query, hash } = splitRaw(String(str ?? ''));
  const m = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/[^/]*)(.*)$/.exec(base);
  const origin = m ? m[1] : '';
  const path = m ? m[2] : base;
  let out = origin + encodePart(path, ' "<>`{}');
  if (query !== null) out += `?${encodePart(query, ' "\'<>')}`;
  if (hash !== null) out += `#${encodePart(hash, ' "<>`')}`;
  return out;
}
