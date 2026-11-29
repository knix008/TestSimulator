// cURL command(s) → RequestItem(s). Understands bash quoting ('…', "…", $'…', \ continuation), Windows cmd
// (^ escapes and ^ continuation, Chrome "Copy as cURL (cmd)") and PowerShell (` continuation, curl.exe).
import { newRequestItem, rawBody, languageOf, looksJson, makeAuth } from './util.js';
import { parseUrl } from '../url.js';

const SEP = { sep: true };

function tokenizeBash(s) {
  const out = [];
  let cur = null;
  let i = 0;
  const push = () => { if (cur !== null) out.push(cur); cur = null; };
  const add = (t) => { cur = (cur ?? '') + t; };
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && (s[i + 1] === '\n' || (s[i + 1] === '\r' && s[i + 2] === '\n'))) { i += s[i + 1] === '\r' ? 3 : 2; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { push(); i++; continue; }
    if (c === '\n' || c === ';' || c === '|') { push(); out.push(SEP); i++; continue; }
    if (c === '&' && s[i + 1] === '&') { push(); out.push(SEP); i += 2; continue; }
    if (c === '#' && cur === null) { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (c === "'") { let j = s.indexOf("'", i + 1); if (j < 0) j = s.length; add(s.slice(i + 1, j)); i = j + 1; continue; }
    if (c === '$' && s[i + 1] === "'") {
      i += 2;
      let v = '';
      while (i < s.length && s[i] !== "'") {
        if (s[i] === '\\') {
          const n = s[i + 1];
          const simple = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
          if (n in simple) { v += simple[n]; i += 2; continue; }
          let m;
          if ((m = /^x([0-9A-Fa-f]{1,2})/.exec(s.slice(i + 1)))) { v += String.fromCharCode(parseInt(m[1], 16)); i += 1 + m[0].length; continue; }
          if ((m = /^u([0-9A-Fa-f]{1,4})/.exec(s.slice(i + 1)))) { v += String.fromCharCode(parseInt(m[1], 16)); i += 1 + m[0].length; continue; }
          if ((m = /^U([0-9A-Fa-f]{1,8})/.exec(s.slice(i + 1)))) { v += String.fromCodePoint(parseInt(m[1], 16)); i += 1 + m[0].length; continue; }
          if ((m = /^([0-7]{1,3})/.exec(s.slice(i + 1)))) { v += String.fromCharCode(parseInt(m[1], 8)); i += 1 + m[0].length; continue; }
          v += s[i]; i++; continue;
        }
        v += s[i]; i++;
      }
      // $'…' strings are byte strings: re-decode \xHH sequences that form UTF-8
      try { if (/[\x80-\xff]/.test(v) && !/[^\x00-\xff]/.test(v)) v = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(v, (ch) => ch.charCodeAt(0))); } catch { /* keep */ }
      add(v); i++; continue;
    }
    if (c === '"') {
      i++;
      let v = '';
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && '"\\$`\n'.includes(s[i + 1])) { if (s[i + 1] !== '\n') v += s[i + 1]; i += 2; continue; }
        if (s[i] === '\\' && s[i + 1] === '\r' && s[i + 2] === '\n') { i += 3; continue; }
        v += s[i]; i++;
      }
      add(v); i++; continue;
    }
    if (c === '\\') { add(s[i + 1] ?? ''); i += 2; continue; }
    add(c); i++;
  }
  push();
  return out;
}

/** cmd.exe layer: ^ escapes and ^-newline continuation outside quotes; `&` separates commands. */
function cmdUnescape(s) {
  let out = '';
  let inQ = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (!inQ && c === '^') {
      const n = s[i + 1];
      if (n === '\r' && s[i + 2] === '\n') { i += 2; continue; }
      if (n === '\n') { i++; continue; }
      if (n !== undefined) out += n === '\n' ? '' : `\u0000${n}`;
      i++;
      continue;
    }
    if (c === '"') inQ = !inQ;
    out += c;
  }
  return out;
}

/** MSVCRT argv rules (backslashes before quotes, "" inside quotes). \u0000x marks a cmd-escaped char (never a separator). */
function tokenizeWindows(s0) {
  const s = cmdUnescape(s0);
  const out = [];
  let cur = null;
  let inQ = false;
  const add = (t) => { cur = (cur ?? '') + t; };
  for (let i = 0; i < s.length; i++) {
    let c = s[i];
    let escaped = false;
    if (c === '\u0000') { c = s[++i]; escaped = true; }
    if (!inQ && !escaped && (c === ' ' || c === '\t' || c === '\r')) { if (cur !== null) out.push(cur); cur = null; continue; }
    if (!inQ && !escaped && (c === '\n' || c === '&')) { if (cur !== null) out.push(cur); cur = null; out.push(SEP); continue; }
    if (c === '\\') {
      let n = 0;
      let j = i;
      while (true) {
        if (s[j] === '\\') { n++; j++; continue; }
        if (s[j] === '\u0000' && s[j + 1] === '\\') { n++; j += 2; continue; }
        break;
      }
      const next = s[j] === '\u0000' ? s[j + 1] : s[j];
      if (next === '"') {
        add('\\'.repeat(Math.floor(n / 2)));
        if (n % 2) { add('"'); i = s[j] === '\u0000' ? j + 1 : j; } else i = j - 1;
      } else { add('\\'.repeat(n)); i = j - 1; }
      continue;
    }
    if (c === '"') {
      if (inQ && (s[i + 1] === '"' || (s[i + 1] === '\u0000' && s[i + 2] === '"'))) { add('"'); i += s[i + 1] === '"' ? 1 : 2; continue; }
      inQ = !inQ;
      if (cur === null) cur = '';
      continue;
    }
    add(c);
  }
  if (cur !== null) out.push(cur);
  return out;
}

function tokenizePowerShell(s) {
  const out = [];
  let cur = null;
  let i = 0;
  const push = () => { if (cur !== null) out.push(cur); cur = null; };
  const add = (t) => { cur = (cur ?? '') + t; };
  const bt = { n: '\n', t: '\t', r: '\r', 0: '\0', a: '\x07', b: '\b', f: '\f', v: '\v', e: '\x1b' };
  while (i < s.length) {
    const c = s[i];
    if (c === '`' && (s[i + 1] === '\n' || (s[i + 1] === '\r' && s[i + 2] === '\n'))) { i += s[i + 1] === '\r' ? 3 : 2; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { push(); i++; continue; }
    if (c === '\n' || c === ';' || c === '|') { push(); out.push(SEP); i++; continue; }
    if (c === "'") {
      i++;
      let v = '';
      while (i < s.length) { if (s[i] === "'" && s[i + 1] === "'") { v += "'"; i += 2; continue; } if (s[i] === "'") break; v += s[i]; i++; }
      add(v); i++; continue;
    }
    if (c === '"') {
      i++;
      let v = '';
      while (i < s.length) {
        if (s[i] === '`' && i + 1 < s.length) { const n = s[i + 1]; v += bt[n] ?? n; i += 2; continue; }
        if (s[i] === '"' && s[i + 1] === '"') { v += '"'; i += 2; continue; }
        if (s[i] === '"') break;
        v += s[i]; i++;
      }
      add(v); i++; continue;
    }
    if (c === '`') { add(s[i + 1] ?? ''); i += 2; continue; }
    add(c); i++;
  }
  push();
  return out;
}

export function curlStyle(text) {
  if (/\^\s*\r?\n/.test(text) || /\^"/.test(text)) return 'cmd';
  if (/`\s*\r?\n/.test(text) || (/(^|\s)curl\.exe\s/i.test(text) && !/\\\r?\n/.test(text))) return 'powershell';
  return 'bash';
}

function splitCommands(tokens) {
  const groups = [];
  let g = [];
  for (const t of tokens) {
    if (t === SEP) { if (g.length) groups.push(g); g = []; } else g.push(t);
  }
  if (g.length) groups.push(g);
  const out = [];
  for (const grp of groups) {
    const k = grp.findIndex((t) => /^curl(\.exe)?$/i.test(t));
    if (k >= 0) out.push(grp.slice(k + 1));
  }
  return out;
}

const LONG_WITH_ARG = new Set(['request', 'header', 'data', 'data-raw', 'data-ascii', 'data-binary', 'data-urlencode', 'json', 'form', 'form-string', 'user', 'cookie', 'user-agent', 'referer', 'url', 'upload-file',
  'max-time', 'connect-timeout', 'output', 'proxy', 'proxy-user', 'cert', 'key', 'cacert', 'capath', 'oauth2-bearer', 'max-redirs', 'cookie-jar', 'write-out', 'resolve', 'interface', 'retry', 'retry-delay', 'retry-max-time',
  'limit-rate', 'range', 'cert-type', 'key-type', 'pass', 'config', 'dump-header', 'trace', 'trace-ascii', 'connect-to', 'aws-sigv4', 'request-target', 'unix-socket', 'local-port', 'header-file', 'ciphers', 'tls-max', 'variable', 'expand-data', 'url-query']);
const SHORT_WITH_ARG = new Set(['X', 'H', 'd', 'F', 'u', 'b', 'A', 'e', 'T', 'm', 'o', 'x', 'E', 'w', 'c', 'r', 'K', 'U', 'D', 'C', 'Y', 'y', 'z', 'Q', 't', 'P']);
const SHORT_LONG = { X: 'request', H: 'header', d: 'data', F: 'form', u: 'user', b: 'cookie', A: 'user-agent', e: 'referer', T: 'upload-file', m: 'max-time', o: 'output', x: 'proxy', E: 'cert', G: 'get', I: 'head', k: 'insecure', L: 'location', s: 'silent', S: 'show-error', v: 'verbose', i: 'include', f: 'fail', w: 'write-out', c: 'cookie-jar', r: 'range', '0': 'http1.0' };

function parseArgs(args, warnings) {
  const opts = [];
  const urls = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--') && a.length > 2) {
      let name = a.slice(2);
      let val;
      const eq = name.indexOf('=');
      if (eq > 0 && LONG_WITH_ARG.has(name.slice(0, eq))) { val = name.slice(eq + 1); name = name.slice(0, eq); }
      if (LONG_WITH_ARG.has(name) && val === undefined) val = args[++i] ?? '';
      opts.push([name, val]);
    } else if (a.startsWith('-') && a.length > 1 && !/^-\d/.test(a) || a === '-0') {
      for (let j = 1; j < a.length; j++) {
        const ch = a[j];
        if (SHORT_WITH_ARG.has(ch)) {
          const rest = a.slice(j + 1);
          const val = rest !== '' ? rest : args[++i] ?? '';
          opts.push([SHORT_LONG[ch] || ch, val]);
          break;
        }
        opts.push([SHORT_LONG[ch] || ch, undefined]);
      }
    } else urls.push(a);
  }
  if (urls.length > 1) warnings.push(`cURL: extra URL(s) ignored: ${urls.slice(1).join(' ')}`);
  return { opts, urls };
}

function decodeForm(s) {
  try { return decodeURIComponent(String(s).replace(/\+/g, ' ')); } catch { return s; }
}

function encodeForm(s) {
  return encodeURIComponent(s).replace(/%20/g, '+').replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** --data-urlencode argument → { key, value (decoded), text (encoded "k=v" or "v") } */
function urlencodePart(arg) {
  const at = /^([^=@]*)@(.*)$/.exec(arg);
  if (at && !arg.includes('=')) return { key: at[1], value: '', file: at[2], text: at[1] ? `${at[1]}=` : '' };
  const eq = arg.indexOf('=');
  if (eq < 0) return { key: null, value: arg, text: encodeForm(arg) };
  const key = arg.slice(0, eq);
  const value = arg.slice(eq + 1);
  if (key === '') return { key: null, value, text: encodeForm(value) };
  return { key, value, text: `${key}=${encodeForm(value)}` };
}

function buildItem(args, warnings) {
  const { opts, urls } = parseArgs(args, warnings);
  let method = null;
  let url = urls[0] ?? '';
  const headers = [];
  const data = [];
  const form = [];
  let user = null;
  let authKind = 'basic';
  const cookies = [];
  let get = false;
  let head = false;
  let upload = null;
  let bearer = null;
  let json = false;
  const ppb = {};
  for (const [name, val] of opts) {
    switch (name) {
      case 'request': method = val; break;
      case 'url': url = val; break;
      case 'header': {
        const idx = val.indexOf(':');
        if (idx < 0) { if (val.endsWith(';')) headers.push({ key: val.slice(0, -1).trim(), value: '' }); break; }
        const key = val.slice(0, idx).trim();
        const value = val.slice(idx + 1).replace(/^\s+/, '');
        if (value === '' && !val.endsWith(';')) break;
        headers.push({ key, value });
        break;
      }
      case 'data': case 'data-ascii':
        if (val.startsWith('@')) data.push({ kind: 'file', file: val.slice(1) }); else data.push({ kind: 'raw', text: val.replace(/[\r\n]/g, '') });
        break;
      case 'data-raw': data.push({ kind: 'raw', text: val }); break;
      case 'data-binary':
        if (val.startsWith('@')) data.push({ kind: 'file', file: val.slice(1) }); else data.push({ kind: 'raw', text: val });
        break;
      case 'json': json = true; if (val.startsWith('@')) data.push({ kind: 'file', file: val.slice(1) }); else data.push({ kind: 'raw', text: val }); break;
      case 'data-urlencode': data.push({ kind: 'urlencode', ...urlencodePart(val) }); break;
      case 'form': case 'form-string': {
        const eq = val.indexOf('=');
        const key = eq < 0 ? val : val.slice(0, eq);
        let v = eq < 0 ? '' : val.slice(eq + 1);
        if (name === 'form' && (v.startsWith('@') || v.startsWith('<'))) {
          const isContent = v.startsWith('<');
          const parts = v.slice(1).split(';');
          let src = parts[0];
          if (/^".*"$/.test(src)) src = src.slice(1, -1);
          const f = { key, type: 'file', src };
          for (const p of parts.slice(1)) { const m = /^\s*type=(.*)$/.exec(p); if (m) f.contentType = m[1]; }
          if (isContent) warnings.push(`cURL: form field "${key}" reads its value from ${src}; imported as a file`);
          form.push(f);
        } else {
          const f = { key, type: 'text', value: v };
          if (name === 'form') {
            const m = /^(.*?);type=([^;]+)$/.exec(v);
            if (m) { f.value = m[1]; f.contentType = m[2]; }
          }
          form.push(f);
        }
        break;
      }
      case 'user': user = val; break;
      case 'digest': authKind = 'digest'; break;
      case 'ntlm': authKind = 'ntlm'; break;
      case 'basic': authKind = 'basic'; break;
      case 'oauth2-bearer': bearer = val; break;
      case 'cookie': if (val.includes('=')) cookies.push(val); else warnings.push(`cURL: cookie file "${val}" ignored`); break;
      case 'user-agent': headers.push({ key: 'User-Agent', value: val }); break;
      case 'referer': headers.push({ key: 'Referer', value: val }); break;
      case 'get': get = true; break;
      case 'head': head = true; break;
      case 'upload-file': upload = val; break;
      case 'insecure': ppb.strictSSL = false; break;
      case 'location': case 'location-trusted': ppb.followRedirects = true; break;
      case 'max-redirs': ppb.maxRedirects = Number(val); break;
      case 'max-time': ppb.requestTimeout = Math.round(Number(val) * 1000); break;
      case 'http1.0': case 'http1.1': ppb.protocolVersion = 'http1'; break;
      case 'http2': case 'http2-prior-knowledge': ppb.protocolVersion = 'http2'; break;
      case 'url-query': {
        const sep = url.includes('?') ? '&' : '?';
        const p = urlencodePart(val.replace(/^\+/, ''));
        url += sep + (val.startsWith('+') ? val.slice(1) : p.text);
        break;
      }
      default: break;
    }
  }
  if (json) {
    if (!headers.some((h) => h.key.toLowerCase() === 'content-type')) headers.push({ key: 'Content-Type', value: 'application/json' });
    if (!headers.some((h) => h.key.toLowerCase() === 'accept')) headers.push({ key: 'Accept', value: 'application/json' });
  }
  if (cookies.length) headers.push({ key: 'Cookie', value: cookies.join('; ') });
  const hasBody = data.length || form.length;
  if (get && data.length) {
    const qs = data.map((d) => (d.kind === 'urlencode' ? d.text : d.text ?? '')).filter(Boolean).join('&');
    if (qs) url += (url.includes('?') ? '&' : '?') + qs;
  }
  if (!method) method = head ? 'HEAD' : upload ? 'PUT' : hasBody && !get ? 'POST' : 'GET';
  let body;
  const ctHeader = headers.find((h) => h.key.toLowerCase() === 'content-type');
  const ct = (ctHeader?.value || '').toLowerCase();
  if (form.length) body = { mode: 'formdata', formdata: form };
  else if (data.length && !get) {
    const files = data.filter((d) => d.kind === 'file');
    if (files.length === 1 && data.length === 1) body = { mode: 'file', file: { src: files[0].file } };
    else {
      if (files.length) warnings.push('cURL: @file data mixed with inline data; file parts were dropped');
      const parts = data.filter((d) => d.kind !== 'file');
      const text = parts.map((d) => d.text).join('&');
      const isUrlenc = ct.includes('application/x-www-form-urlencoded') || (!ct && !looksJson(text) && !/^\s*</.test(text));
      const pairs = [];
      let allPairs = true;
      if (isUrlenc) {
        for (const d of parts) {
          if (d.kind === 'urlencode') { if (d.key === null) { allPairs = false; break; } pairs.push({ key: d.key, value: d.value }); continue; }
          for (const piece of d.text.split('&')) {
            if (piece === '') continue;
            const eq = piece.indexOf('=');
            if (eq < 0) { allPairs = false; break; }
            pairs.push({ key: decodeForm(piece.slice(0, eq)), value: decodeForm(piece.slice(eq + 1)) });
          }
        }
      }
      if (isUrlenc && allPairs && pairs.length) {
        body = { mode: 'urlencoded', urlencoded: pairs };
        if (!ctHeader) headers.push({ key: 'Content-Type', value: 'application/x-www-form-urlencoded' });
      } else {
        const lang = ct ? languageOf(ct) : looksJson(text) ? 'json' : /^\s*</.test(text) ? 'xml' : 'text';
        body = rawBody(text, lang);
      }
    }
  } else if (upload) body = { mode: 'file', file: { src: upload } };
  let auth;
  if (bearer !== null) auth = makeAuth('bearer', { token: bearer });
  else if (user !== null) {
    const i = user.indexOf(':');
    const username = i < 0 ? user : user.slice(0, i);
    const password = i < 0 ? '' : user.slice(i + 1);
    auth = makeAuth(authKind, { username, password });
  }
  if (!url) throw new Error('cURL: no URL in command');
  const item = newRequestItem({ name: url, method, url: parseUrl(url), header: headers, body, auth, protocolProfileBehavior: ppb });
  return item;
}

/** All cURL commands in a text → RequestItem[]. */
export function parseCurlCommands(text, warnings = []) {
  const style = curlStyle(text);
  const tokens = style === 'cmd' ? tokenizeWindows(text) : style === 'powershell' ? tokenizePowerShell(text) : tokenizeBash(text);
  const cmds = splitCommands(tokens);
  const items = [];
  for (const args of cmds) {
    try { items.push(buildItem(args, warnings)); } catch (e) { warnings.push(e.message); }
  }
  return items;
}

/** One cURL command → RequestItem (the first command when there are several). */
export function parseCurl(command) {
  const warnings = [];
  const items = parseCurlCommands(String(command || ''), warnings);
  if (!items.length) throw new Error(warnings[0] || 'Not a cURL command');
  return items[0];
}

export function isCurl(text) {
  return /^\s*(\$\s*)?(sudo\s+)?curl(\.exe)?\s/im.test(String(text || ''));
}
