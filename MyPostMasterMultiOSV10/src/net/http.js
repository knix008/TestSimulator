// Sending one HTTP request. Desktop: the Rust engine (`http_send`, dev/ENGINE-API.md) — exact headers, timings,
// redirects, cookies, proxies, certificates. Web: fetch() — the browser decides CORS, cookies, redirects and some
// headers (forbidden header names are dropped and listed as warnings).
//
// Input: a Resolved request (dev/DATA-MODEL.md) plus engine options. Output, for both:
//   { status, statusText, httpVersion, headers: [[k, v]], bytes: Uint8Array, text, size: { body, headers, encoded },
//     time, timings, url, redirects, request: { method, url, headers, bodySize }, tls, remoteAddress, cookies, setCookies,
//     truncated, warnings: [] }
import { uuid } from '../domain/ids.js';
import { readWebFile } from './webfiles.js';

const isDesktop = () => Boolean(globalThis.window?.__TAURI_INTERNALS__);
let tauri = null;
async function core() {
  if (!tauri) tauri = { ...(await import('@tauri-apps/api/core')), ...(await import('@tauri-apps/api/event')) };
  return tauri;
}

export const APP_AGENT = 'MyPostMaster/1.0';
const FORBIDDEN = /^(accept-charset|accept-encoding|access-control-request-headers|access-control-request-method|connection|content-length|cookie|cookie2|date|dnt|expect|host|keep-alive|origin|referer|te|trailer|transfer-encoding|upgrade|via|user-agent|proxy-.*|sec-.*)$/i;

const enc = new TextEncoder();
export const toBase64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
export const fromBase64 = (text) => Uint8Array.from(atob(text ?? ''), (c) => c.charCodeAt(0));
const header = (headers, name) => headers.find((h) => h.key.toLowerCase() === name.toLowerCase());
export const headerValue = (pairs, name) => pairs?.find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];

/** The text of a body by its charset (UTF-8 by default; a BOM wins). */
export function decodeBody(bytes, contentType = '') {
  if (!bytes?.length) return '';
  let charset = /charset=["']?([^;"'\s]+)/i.exec(contentType)?.[1] ?? 'utf-8';
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) charset = 'utf-8';
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) charset = 'utf-16le';
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) charset = 'utf-16be';
  try { return new TextDecoder(charset).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

/** Is the body something to show as text? */
export function isTextual(contentType = '', bytes = null) {
  const ct = String(contentType).toLowerCase();
  if (/^(text\/|application\/(json|xml|javascript|x-www-form-urlencoded|graphql|ld\+json|problem\+json|x-ndjson|yaml|x-yaml|soap\+xml|xhtml\+xml|rss\+xml|atom\+xml))|\+json|\+xml|event-stream/.test(ct)) return true;
  if (/^(image|audio|video|font)\/|octet-stream|pdf|zip|protobuf|grpc|msgpack/.test(ct)) return false;
  if (!bytes) return true;
  const n = Math.min(bytes.length, 1024);
  for (let i = 0; i < n; i += 1) if (bytes[i] === 0) return false;
  return true;
}

/**
 * The headers the app adds itself (Postman's "hidden" headers), each one can be switched off per request through
 * protocolProfileBehavior.disabledSystemHeaders.
 */
export function systemHeaders(resolved, settings, disabled = {}) {
  const out = [];
  const add = (key, value, why) => { if (!header(resolved.headers, key) && !disabled[key.toLowerCase()]) out.push({ key, value, why }); };
  if (settings.sendNoCacheHeader !== false) add('Cache-Control', 'no-cache', 'cache');
  if (settings.sendPostmanToken !== false) add('Postman-Token', uuid(), 'token');
  const ct = bodyContentType(resolved);
  if (ct) add('Content-Type', ct, 'body');
  add('User-Agent', settings.userAgent || APP_AGENT, 'agent');
  add('Accept', '*/*', 'accept');
  add('Accept-Encoding', 'gzip, deflate, br', 'encoding');
  add('Connection', 'keep-alive', 'connection');
  return out;
}

export function bodyContentType(resolved) {
  const b = resolved.body;
  if (!b) return null;
  if (b.mode === 'raw') return { json: 'application/json', javascript: 'application/javascript', html: 'text/html', xml: 'application/xml', text: 'text/plain' }[b.language ?? 'text'] ?? 'text/plain';
  if (b.mode === 'urlencoded') return 'application/x-www-form-urlencoded';
  if (b.mode === 'graphql') return 'application/json';
  return null; // multipart: the engine writes it with the boundary; file: none unless the user sets one
}

export const formEncode = (rows) => rows.map((r) => `${encodeURIComponent(r.key).replace(/%20/g, '+')}=${encodeURIComponent(r.value ?? '').replace(/%20/g, '+')}`).join('&');

/** The body as text, for code, the console and size estimates (files as "<file name>"). */
export function bodyText(resolved) {
  const b = resolved.body;
  if (!b) return '';
  if (b.mode === 'raw') return b.raw ?? '';
  if (b.mode === 'urlencoded') return formEncode(b.urlencoded ?? []);
  if (b.mode === 'graphql') return graphqlPayload(b.graphql);
  if (b.mode === 'formdata') return (b.formdata ?? []).map((p) => `${p.key}=${p.type === 'file' ? `@${p.src}` : p.value}`).join('\n');
  if (b.mode === 'file') return `<${b.file?.src ?? ''}>`;
  return '';
}

export function graphqlPayload(g) {
  let variables = null;
  try { variables = g?.variables?.trim() ? JSON.parse(g.variables) : null; } catch { variables = g?.variables; }
  const body = { query: g?.query ?? '' };
  if (variables != null) body.variables = variables;
  if (g?.operationName) body.operationName = g.operationName;
  return JSON.stringify(body);
}

function engineBody(resolved) {
  const b = resolved.body;
  if (!b) return null;
  switch (b.mode) {
    case 'raw': return { kind: 'text', text: b.raw ?? '' };
    case 'urlencoded': return { kind: 'text', text: formEncode(b.urlencoded ?? []) };
    case 'graphql': return { kind: 'text', text: graphqlPayload(b.graphql) };
    case 'file': return b.file?.src ? { kind: 'file', path: b.file.src } : b.file?.content != null ? { kind: 'text', text: b.file.content } : null;
    case 'formdata': return { kind: 'multipart', parts: (b.formdata ?? []).flatMap((p) => (p.type === 'file' ? [].concat(p.src ?? []).filter(Boolean).map((src) => ({ name: p.key, file: src, contentType: p.contentType || undefined })) : [{ name: p.key, value: p.value ?? '', contentType: p.contentType || undefined }])) };
    default: return null;
  }
}

/**
 * Sends. `extra` = { id, settings, cookies (jar or null), proxy, certificates, ntlm, stream, onChunk }.
 * Throws an Error with `code` (ENOTFOUND, ECONNREFUSED, ETIMEDOUT, ECERT, ECANCELLED, …).
 */
export async function send(resolved, extra = {}) {
  const id = extra.id ?? uuid();
  if (localHandler) {
    const started = performance.now();
    const local = await localHandler(resolved);
    if (local) return localResponse(local, resolved, performance.now() - started);
  }
  return isDesktop() ? sendDesktop(resolved, { ...extra, id }) : sendWeb(resolved, { ...extra, id });
}

let localHandler = null;
/** A handler that may answer a request inside the app (the web build's mock servers): (resolved) → { status, statusText, headers, body } | null. */
export function setLocalHandler(fn) { localHandler = fn; }

function localResponse(local, resolved, time) {
  const bytes = typeof local.body === 'string' ? enc.encode(local.body) : (local.body ?? new Uint8Array());
  const ct = headerValue(local.headers, 'content-type') ?? '';
  return {
    status: local.status, statusText: local.statusText ?? '', httpVersion: 'HTTP/1.1', headers: local.headers, bytes, text: isTextual(ct, bytes) ? decodeBody(bytes, ct) : null,
    size: { body: bytes.length, headers: local.headers.reduce((n, [k, v]) => n + k.length + v.length + 4, 0), encoded: bytes.length }, time,
    timings: { start: Date.now(), dns: 0, tcp: 0, tls: 0, request: 0, firstByte: time, download: 0, total: time }, url: resolved.url, redirects: [],
    request: { method: resolved.method, url: resolved.url, httpVersion: 'HTTP/1.1', headers: resolved.headers.map((h) => [h.key, h.value]), bodySize: enc.encode(bodyText(resolved)).length, bodyText: bodyText(resolved) },
    tls: null, remoteAddress: 'mock (in app)', cookies: null, setCookies: [], truncated: false, warnings: [],
  };
}

const controllers = new Map();
export async function cancel(id) {
  if (isDesktop()) { const { invoke } = await core(); await invoke('http_cancel', { id }).catch(() => {}); }
  controllers.get(id)?.abort();
}

function engineError(error) {
  const text = String(error?.message ?? error);
  const m = /^([A-Z]+):\s*(.*)$/s.exec(text);
  const e = new Error(m ? m[2] : text);
  e.code = m ? m[1] : 'EUNKNOWN';
  return e;
}

async function sendDesktop(resolved, extra) {
  const { invoke, listen } = await core();
  const s = extra.settings ?? {};
  const o = resolved.options ?? {};
  const options = {
    timeoutMs: o.timeoutMs ?? s.requestTimeout ?? 0,
    followRedirects: o.followRedirects ?? s.followRedirects ?? true,
    maxRedirects: o.maxRedirects ?? s.maxRedirects ?? 10,
    followOriginalMethod: o.followOriginalHttpMethod ?? false,
    followAuthHeader: o.followAuthorizationHeader ?? false,
    removeRefererOnRedirect: o.removeRefererHeaderOnRedirect ?? false,
    httpVersion: o.protocolVersion ?? s.httpVersion ?? 'auto',
    verifyTls: o.strictSSL ?? s.sslVerification ?? true,
    tlsMinVersion: o.tlsMinVersion ?? undefined,
    decompress: true,
    maxResponseBytes: (s.maxResponseSizeMb ?? 50) * 1024 * 1024,
    cookieJar: o.disableCookies || extra.cookies == null ? null : extra.cookies,
    stream: Boolean(extra.stream),
    keepAlive: true,
    ...(extra.tls ?? {}),
    clientCert: (() => { const c = extra.pickClientCert?.(resolved.url); return c ? { certPath: c.certPath || undefined, keyPath: c.keyPath || undefined, pfxPath: c.pfxPath || undefined, passphrase: c.passphrase || undefined } : null; })(),
    proxy: extra.proxy ?? null,
    useSystemProxy: Boolean(extra.useSystemProxy),
    ntlm: extra.ntlm ?? null,
  };
  const req = { id: extra.id, method: resolved.method, url: resolved.url, headers: resolved.headers.map((h) => [h.key, h.value]), body: engineBody(resolved), options };
  let unlisten = null;
  if (extra.onChunk) unlisten = await listen('http-chunk', (e) => { if (e.payload?.id === extra.id) extra.onChunk(fromBase64(e.payload.data), e.payload.received); });
  try {
    const r = await invoke('http_send', { req });
    const bytes = fromBase64(r.body);
    const ct = headerValue(r.headers, 'content-type') ?? '';
    return {
      status: r.status, statusText: r.statusText, httpVersion: r.httpVersion, headers: r.headers, bytes, text: isTextual(ct, bytes) ? decodeBody(bytes, ct) : null,
      size: { body: r.bodySize, headers: r.headersSize, encoded: r.encodedSize }, time: r.timings?.total ?? 0, timings: r.timings, url: r.url,
      redirects: r.redirects ?? [], request: { ...r.request, bodyText: bodyText(resolved) }, tls: r.tls, remoteAddress: r.remoteAddress, cookies: r.cookies, setCookies: r.setCookies ?? [],
      truncated: r.truncated, warnings: [],
    };
  } catch (error) { throw engineError(error); } finally { unlisten?.(); }
}

async function webBody(resolved) {
  const b = resolved.body;
  if (!b) return undefined;
  switch (b.mode) {
    case 'raw': return b.raw ?? '';
    case 'urlencoded': return formEncode(b.urlencoded ?? []);
    case 'graphql': return graphqlPayload(b.graphql);
    case 'file': return b.file?.src ? await readWebFile(b.file.src) : (b.file?.content ?? '');
    case 'formdata': {
      const fd = new FormData();
      for (const p of b.formdata ?? []) {
        if (p.type === 'file') { for (const src of [].concat(p.src ?? []).filter(Boolean)) { const blob = await readWebFile(src); fd.append(p.key, blob, blob?.name ?? 'file'); } }
        else fd.append(p.key, p.contentType ? new Blob([p.value ?? ''], { type: p.contentType }) : (p.value ?? ''));
      }
      return fd;
    }
    default: return undefined;
  }
}

async function sendWeb(resolved, extra) {
  const warnings = [];
  const headers = new Headers();
  for (const h of resolved.headers) {
    if (FORBIDDEN.test(h.key)) { warnings.push(`header "${h.key}" is set by the browser`); continue; }
    if (resolved.body?.mode === 'formdata' && /^content-type$/i.test(h.key) && /multipart/i.test(h.value)) continue;
    try { headers.append(h.key, h.value); } catch { warnings.push(`header "${h.key}" is not allowed`); }
  }
  const controller = new AbortController();
  controllers.set(extra.id, controller);
  const timeout = resolved.options?.timeoutMs ?? extra.settings?.requestTimeout ?? 0;
  const timer = timeout ? setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), timeout) : null;
  const start = performance.now();
  const startedAt = Date.now();
  try {
    const method = resolved.method.toUpperCase();
    const body = ['GET', 'HEAD'].includes(method) ? undefined : await webBody(resolved);
    const response = await fetch(resolved.url, { method, headers, body, redirect: resolved.options?.followRedirects === false ? 'manual' : 'follow', signal: controller.signal, credentials: 'same-origin', cache: 'no-store' });
    const firstByte = performance.now();
    let bytes;
    if (extra.onChunk && response.body) {
      const reader = response.body.getReader();
      const chunks = [];
      let received = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        extra.onChunk(value, received);
      }
      bytes = new Uint8Array(received);
      let at = 0;
      for (const c of chunks) { bytes.set(c, at); at += c.length; }
    } else bytes = new Uint8Array(await response.arrayBuffer());
    const end = performance.now();
    const pairs = [...response.headers.entries()];
    const ct = response.headers.get('content-type') ?? '';
    if (response.type === 'opaqueredirect') warnings.push('redirect not followed (the browser hides its target)');
    const sent = resolved.headers.filter((h) => !FORBIDDEN.test(h.key)).map((h) => [h.key, h.value]);
    return {
      status: response.status, statusText: response.statusText, httpVersion: 'HTTP/1.1', headers: pairs, bytes, text: isTextual(ct, bytes) ? decodeBody(bytes, ct) : null,
      size: { body: bytes.length, headers: pairs.reduce((n, [k, v]) => n + k.length + v.length + 4, 0), encoded: Number(response.headers.get('content-length')) || bytes.length },
      time: end - start, timings: { start: startedAt, dns: 0, tcp: 0, tls: 0, request: 0, firstByte: firstByte - start, download: end - firstByte, total: end - start },
      url: response.url || resolved.url, redirects: response.redirected ? [{ url: resolved.url, method, status: 0, headers: [], requestHeaders: [] }] : [],
      request: { method, url: resolved.url, httpVersion: 'HTTP/1.1', headers: sent, bodySize: enc.encode(bodyText(resolved)).length, bodyText: bodyText(resolved) },
      tls: null, remoteAddress: '', cookies: null, setCookies: [], truncated: false, warnings,
    };
  } catch (error) {
    const e = new Error(error?.name === 'TimeoutError' || controller.signal.reason?.name === 'TimeoutError' ? `timeout after ${timeout} ms` : error?.name === 'AbortError' ? 'cancelled' : `${error?.message ?? error} — the server did not answer or the browser blocked the request (CORS). The desktop app has no such limits.`);
    e.code = error?.name === 'TimeoutError' || controller.signal.reason?.name === 'TimeoutError' ? 'ETIMEDOUT' : error?.name === 'AbortError' ? 'ECANCELLED' : 'ENETWORK';
    throw e;
  } finally {
    clearTimeout(timer);
    controllers.delete(extra.id);
  }
}
