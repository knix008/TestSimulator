// Shared helpers for the code generators: request preparation, indentation and per-language string escaping.
// Pure ES module (browser + Node), no DOM, no Node built-ins.

const RAW_TYPES = { json: 'application/json', xml: 'application/xml', html: 'text/html', javascript: 'application/javascript', text: 'text/plain' };

/** Common option definitions (postman-code-generators names). */
export function commonOptions(indentCount = 2, extra = [], { timeout = true, redirect = true, trim = true } = {}) {
  const out = [
    { id: 'indentCount', label: 'Set indentation count', type: 'number', default: indentCount },
    { id: 'indentType', label: 'Set indentation type', type: 'enum', values: ['Tab', 'Space'], default: 'Space' },
  ];
  if (timeout) out.push({ id: 'requestTimeout', label: 'Set request timeout (ms, 0 = none)', type: 'number', default: 0 });
  if (redirect) out.push({ id: 'followRedirect', label: 'Follow redirects', type: 'boolean', default: true });
  if (trim) out.push({ id: 'trimRequestBody', label: 'Trim request body fields', type: 'boolean', default: false });
  return out.concat(extra);
}

export function headerValue(headers, name) {
  const n = name.toLowerCase();
  const h = headers.find((x) => x.key.toLowerCase() === n);
  return h ? h.value : undefined;
}

export function baseName(p) {
  const s = String(p ?? '').replace(/[\\/]+$/, '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return i >= 0 ? s.slice(i + 1) : s;
}

/** Split an absolute URL without normalising it (keeps `{{vars}}`, `%xx` and odd characters as they are). */
export function splitUrl(url) {
  let s = String(url ?? '').trim();
  let hash = '';
  const hi = s.indexOf('#');
  if (hi >= 0) { hash = s.slice(hi); s = s.slice(0, hi); }
  let scheme = 'http';
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(s);
  if (m) { scheme = m[1].toLowerCase(); s = s.slice(m[0].length); }
  let i = s.search(/[/?]/);
  let authority = i < 0 ? s : s.slice(0, i);
  let rest = i < 0 ? '' : s.slice(i);
  const at = authority.lastIndexOf('@');
  let userinfo = '';
  if (at >= 0) { userinfo = authority.slice(0, at); authority = authority.slice(at + 1); }
  let hostname = authority, port = '';
  const pm = /^(\[[^\]]*\]|[^:]*)(?::(\d*))?$/.exec(authority);
  if (pm) { hostname = pm[1]; port = pm[2] ?? ''; }
  const qi = rest.indexOf('?');
  const pathname = (qi < 0 ? rest : rest.slice(0, qi)) || '/';
  const search = qi < 0 ? '' : rest.slice(qi);
  const full = `${scheme}://${userinfo ? userinfo + '@' : ''}${authority}${rest || ''}${hash}`;
  return { scheme, userinfo, hostname, port, host: authority, pathname, search, path: pathname + search, hash, url: m ? String(url).trim() : full,
    defaultPort: port ? Number(port) : scheme === 'https' ? 443 : 80 };
}

/**
 * Normalise a Resolved request for the generators:
 *  - GraphQL bodies become raw JSON `{query, variables[, operationName]}`
 *  - trimRequestBody applied
 *  - Content-Type added for raw/graphql/urlencoded bodies when missing; removed for multipart (libraries set the boundary)
 */
export function prepare(resolved, options = {}) {
  const method = String(resolved?.method || 'GET').toUpperCase();
  const url = String(resolved?.url || '');
  const u = splitUrl(url);
  let headers = (resolved?.headers || []).filter((h) => h && h.key && !h.disabled).map((h) => ({ key: String(h.key), value: String(h.value ?? '') }));
  const trim = !!options.trimRequestBody;
  const t = (s) => (trim ? String(s ?? '').trim() : String(s ?? ''));
  let body = null;
  const b = resolved?.body;
  if (b && b.mode && !b.disabled) {
    if (b.mode === 'raw' && b.raw != null && b.raw !== '') body = { mode: 'raw', raw: t(b.raw), language: b.language || b.options?.raw?.language || 'text' };
    else if (b.mode === 'graphql' && b.graphql) {
      let vars = {};
      const vt = b.graphql.variables;
      if (vt && typeof vt === 'object') vars = vt;
      else if (vt && String(vt).trim()) { try { vars = JSON.parse(vt); } catch { vars = {}; } }
      const obj = { query: t(b.graphql.query), variables: vars };
      if (b.graphql.operationName) obj.operationName = b.graphql.operationName;
      body = { mode: 'raw', raw: JSON.stringify(obj), language: 'json', graphql: true };
    } else if (b.mode === 'urlencoded' && b.urlencoded?.length) {
      const list = b.urlencoded.filter((p) => p && !p.disabled && p.key != null).map((p) => ({ key: t(p.key), value: t(p.value) }));
      if (list.length) body = { mode: 'urlencoded', urlencoded: list };
    } else if (b.mode === 'formdata' && b.formdata?.length) {
      const list = [];
      for (const p of b.formdata) {
        if (!p || p.disabled || p.key == null) continue;
        if (p.type === 'file') {
          const srcs = Array.isArray(p.src) ? p.src : [p.src];
          for (const s of srcs) list.push({ key: t(p.key), type: 'file', src: String(s ?? ''), contentType: p.contentType || '' });
        } else list.push({ key: t(p.key), type: 'text', value: t(p.value), contentType: p.contentType || '' });
      }
      if (list.length) body = { mode: 'formdata', formdata: list };
    } else if (b.mode === 'file' && b.file && (b.file.src || b.file.content != null)) {
      body = b.file.src ? { mode: 'file', file: { src: String(b.file.src) } } : { mode: 'raw', raw: String(b.file.content), language: 'text' };
    }
  }
  const hasCT = headerValue(headers, 'content-type') !== undefined;
  if (body?.mode === 'formdata') headers = headers.filter((h) => h.key.toLowerCase() !== 'content-type');
  else if (body && !hasCT) {
    if (body.mode === 'raw') headers.push({ key: 'Content-Type', value: RAW_TYPES[body.language] || 'text/plain' });
    else if (body.mode === 'urlencoded') headers.push({ key: 'Content-Type', value: 'application/x-www-form-urlencoded' });
  }
  const opt = resolved?.options || {};
  return {
    method, url: u.url, u, headers, body,
    contentType: headerValue(headers, 'content-type'),
    name: resolved?.name, description: resolved?.description,
    followRedirect: options.followRedirect ?? opt.followRedirects ?? true,
    timeout: Number(options.requestTimeout ?? opt.timeoutMs ?? 0) || 0,
    followOriginalHttpMethod: options.followOriginalHttpMethod ?? opt.followOriginalHttpMethod ?? false,
  };
}

export function indenter(o) {
  const n = Number(o.indentCount ?? 2);
  return o.indentType === 'Tab' ? '\t'.repeat(n) : ' '.repeat(n);
}

/** Indent every line of `text` by `level` units. */
export function indentLines(text, unit, level = 1) {
  const pad = unit.repeat(level);
  return text.split('\n').map((l) => (l ? pad + l : l)).join('\n');
}

// ---------- urlencoded / multipart helpers ----------

/** application/x-www-form-urlencoded encoding (spaces as %20, like Postman). */
export function formEncode(s) {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}
export function urlencodedString(list) {
  return list.map((p) => `${formEncode(p.key)}=${formEncode(p.value)}`).join('&');
}

export const BOUNDARY = '----WebKitFormBoundary7MA4YWxkTrZu0gW';

// ---------- string escaping ----------

const hex = (c, w) => c.toString(16).toUpperCase().padStart(w, '0');

/** Generic C-like double-quoted escaper. `ctrl(code)` renders other control characters. */
function cEscape(s, { map = {}, ctrl, nonAscii } = {}) {
  let out = '';
  for (const ch of String(s)) {
    const code = ch.codePointAt(0);
    if (map[ch] !== undefined) out += map[ch];
    else if (code < 0x20 || code === 0x7f) out += ctrl(code);
    else if (code > 0x7e && nonAscii) out += nonAscii(code, ch);
    else out += ch;
  }
  return out;
}

const BASIC = { '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r', '\t': '\\t' };

/** JavaScript / JSON / Python / Go / C# / Java / R double-quoted string literal. */
export const jsStr = (s) => JSON.stringify(String(s));
export const jsSingle = (s) => "'" + JSON.stringify(String(s)).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'") + "'";
export const pyStr = (s) => JSON.stringify(String(s));
export const goStr = (s) => JSON.stringify(String(s));
export const csStr = (s) => JSON.stringify(String(s));
const LS_PS = new RegExp('[' + String.fromCharCode(0x2028, 0x2029) + ']', 'g');
export const javaStr = (s) => JSON.stringify(String(s)).replace(LS_PS, (c) => '\\u' + c.charCodeAt(0).toString(16));
export const rStr = (s) => JSON.stringify(String(s));
/** Kotlin: like Java plus `\$`; no `\f`. */
export const ktStr = (s) => '"' + cEscape(s, { map: { ...BASIC, $: '\\$' }, ctrl: (c) => '\\u' + hex(c, 4) }) + '"';
/** Dart: `\$` escaped. */
export const dartStr = (s) => '"' + cEscape(s, { map: { ...BASIC, $: '\\$' }, ctrl: (c) => '\\u' + hex(c, 4) }) + '"';
/** Swift: \u{..} for controls. */
export const swiftStr = (s) => '"' + cEscape(s, { map: { ...BASIC, '\0': '\\0' }, ctrl: (c) => `\\u{${hex(c, 1)}}` }) + '"';
/** Rust: \u{..} for controls. */
export const rustStr = (s) => '"' + cEscape(s, { map: { ...BASIC, '\0': '\\0' }, ctrl: (c) => `\\u{${hex(c, 1)}}` }) + '"';
/** C / Objective-C: octal escapes for controls (hex escapes are greedy), UTF-8 kept literally, trigraphs broken. */
export const cStr = (s) => '"' + cEscape(s, { map: { ...BASIC, '?': '?' }, ctrl: (c) => '\\' + c.toString(8).padStart(3, '0') }).replace(/\?\?/g, '?\\?') + '"';
/** OCaml: decimal \ddd for controls. */
export const ocamlStr = (s) => '"' + cEscape(s, { map: BASIC, ctrl: (c) => '\\' + String(c).padStart(3, '0') }) + '"';
/** PHP double-quoted: `$` escaped, controls as \u{..}. */
export const phpStr = (s) => '"' + cEscape(s, { map: { ...BASIC, $: '\\$', '\x1b': '\\e', '\v': '\\v', '\f': '\\f' }, ctrl: (c) => `\\u{${hex(c, 1)}}` }) + '"';
/** PHP single-quoted (for keys / simple values). */
export const phpSingle = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
/** Ruby double-quoted: `#{`, `#$`, `#@` escaped. */
export const rbStr = (s) => '"' + cEscape(s, { map: BASIC, ctrl: (c) => `\\u{${hex(c, 1)}}` }).replace(/#(?=[{$@])/g, '\\#') + '"';
// Control characters other than tab and newline (CR above all) do not survive copy/paste or Git Bash's CR stripping
// inside plain quotes, so such strings use bash ANSI-C quoting $'...'.
const SH_CTRL = /[\x00-\x08\x0b-\x1f\x7f]/;
const ansiC = (s) => "$'" + cEscape(s, { map: { '\\': '\\\\', "'": "\\'", '\n': '\\n', '\r': '\\r', '\t': '\\t' }, ctrl: (c) => '\\x' + hex(c, 2) }) + "'";
/** POSIX shell single-quoted. */
export const shSingle = (s) => (SH_CTRL.test(String(s)) ? ansiC(s) : "'" + String(s).replace(/'/g, "'\\''") + "'");
/** POSIX shell double-quoted. */
export const shDouble = (s) => (SH_CTRL.test(String(s)) ? ansiC(s) : '"' + String(s).replace(/[\\"$`]/g, (c) => '\\' + c) + '"');
/** PowerShell double-quoted string ("smart" quotes are quote characters too; $ and ` escaped). */
export const psStr = (s) => '"' + cEscape(s, {
  map: { '`': '``', '"': '`"', '\u201c': '`\u201c', '\u201d': '`\u201d', '\u201e': '`\u201e', $: '`$', '\n': '`n', '\r': '`r', '\t': '`t', '\0': '`0' },
  ctrl: (c) => `$([char]0x${hex(c, 2)})`,
}) + '"';
/** PowerShell single-quoted (no expansion). */
export const psSingle = (s) => "'" + String(s).replace(/['\u2018\u2019\u201a\u201b]/g, (c) => c + c) + "'";

export function guessMime(path) {
  const ext = (baseName(path).split('.').pop() || '').toLowerCase();
  return ({ txt: 'text/plain', json: 'application/json', xml: 'application/xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    gif: 'image/gif', pdf: 'application/pdf', csv: 'text/csv', html: 'text/html', zip: 'application/zip' })[ext] || 'application/octet-stream';
}

export const STANDARD_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
