// Web services and addresses: the desktop app asks through Rust (net.rs), so a service need not allow
// the app's origin; the browser uses fetch, and tells the user when a site refuses web pages.
import { t } from '../i18n.js';
import * as native from './native.js';

/** Endings for addresses without one (as in net.rs). */
const EXTENSION = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/ogg': 'ogg', 'audio/flac': 'flac', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const aborted = () => Object.assign(new Error('cancelled'), { name: 'AbortError' });
let jobs = 0;

const toBase64 = (bytes) => { let text = ''; for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(text); };
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const readable = ({ status, headers, bytes }) => ({ status, ok: status >= 200 && status < 300, headers, bytes, text: () => new TextDecoder().decode(bytes), json: () => { try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; } } });
const fromRust = (a) => readable({ status: a.status, headers: a.headers, bytes: fromBase64(a.bodyBase64) });

/** Runs a command of net.rs as a job: progress through events, stopped by the signal. */
async function job(command, args, { signal, onProgress } = {}) {
  const op = `net${jobs += 1}`;
  const unlisten = await native.listen('io-progress', (p) => { if (p.op === op) onProgress?.(p.done, p.total); });
  const stop = () => native.invoke('net_stop', { op });
  signal?.addEventListener('abort', stop, { once: true });
  try { return await native.invoke(command, { ...args, op }); } catch (error) { throw signal?.aborted ? aborted() : new Error(native.errorText(error)); } finally { signal?.removeEventListener('abort', stop); unlisten?.(); }
}

const refused = (url, error) => (error?.name === 'AbortError' ? error : Object.assign(new Error(t('net.refused', { host: new URL(url).host })), { code: 'net.refused' }));

/** request({ method, url, headers, body }) → { status, ok, headers, bytes, text(), json() }. `body`: text, bytes or an object (JSON). */
export async function request({ method = 'GET', url, headers = {}, body = null }, { signal, timeout = 60 } = {}) {
  const all = { ...headers };
  let data = body;
  if (body && typeof body === 'object' && !(body instanceof Uint8Array)) { data = JSON.stringify(body); all['Content-Type'] ??= 'application/json'; }
  if (signal?.aborted) throw aborted();
  if (native.isDesktop()) {
    const bytes = data == null ? null : data instanceof Uint8Array ? data : new TextEncoder().encode(data);
    const call = native.invoke('net_request', { method, url, headers: Object.entries(all), bodyBase64: bytes && toBase64(bytes), timeoutSecs: timeout }).then(fromRust, (error) => { throw new Error(native.errorText(error)); });
    if (!signal) return call;
    return Promise.race([call, new Promise((_, reject) => { signal.addEventListener('abort', () => reject(aborted()), { once: true }); })]);
  }
  const response = await fetch(url, { method, headers: all, body: data ?? undefined, signal }).catch((error) => { throw refused(url, error); });
  return readable({ status: response.status, headers: Object.fromEntries(response.headers), bytes: new Uint8Array(await response.arrayBuffer()) });
}

/** The file name of an answer in the browser (net.rs does the same for the desktop). */
export function nameOf(url, disposition = '') {
  const star = /filename\*=(?:UTF-8)?''([^;]+)/i.exec(disposition);
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  const safe = (text) => { try { return decodeURIComponent(text); } catch { return text; } };
  const name = star ? safe(star[1]) : plain?.[1] ?? safe(new URL(url).pathname.split('/').pop());
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[ .]+|[ .]+$/g, '') || 'download';
}

/** Fetches a file: { name, path } in `dir` (desktop) or { name, file }, with its type and size. */
export async function fetchFile(url, { headers = {}, dir = '', signal, onProgress } = {}) {
  if (native.isDesktop()) {
    const got = await job('net_download', { url, headers: Object.entries(headers), dir }, { signal, onProgress });
    await native.allowMedia([got.path]);
    return { name: got.name, path: got.path, size: got.size, type: got.kind };
  }
  const response = await fetch(url, { headers, signal }).catch((error) => { throw refused(url, error); });
  if (!response.ok) throw new Error(t('net.status', { status: response.status }));
  if (/^text\/html/i.test(response.headers.get('content-type') ?? '')) throw new Error(t('net.page'));
  const total = Number(response.headers.get('content-length')) || 0;
  const parts = [];
  let done = 0;
  for (const reader = response.body.getReader(); ;) {
    const { done: ended, value } = await reader.read();
    if (ended) break;
    parts.push(value);
    done += value.length;
    onProgress?.(done, total);
  }
  const type = (response.headers.get('content-type') ?? '').split(';')[0];
  let name = nameOf(response.url || url, response.headers.get('content-disposition') ?? '');
  if (!name.includes('.') && EXTENSION[type]) name += `.${EXTENSION[type]}`;
  return { name, file: new File(parts, name, { type }), size: done, type };
}

/** Sends a file (or `length` bytes of it from `from`) as the body of a request; `source`: { path } or { file }. */
export async function sendFile({ method = 'PUT', url, headers = {}, source, from = 0, length = 0 }, { signal, onProgress } = {}) {
  if (source.path && native.isDesktop()) return fromRust(await job('net_upload', { method, url, headers: Object.entries(headers), path: source.path, from, length }, { signal, onProgress }));
  const { file } = source;
  const part = from || length ? file.slice(from, length ? from + length : undefined) : file;
  return new Promise((resolve, reject) => {
    // fetch tells nothing about what has been sent.
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    xhr.responseType = 'arraybuffer';
    for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
    xhr.upload.onprogress = (event) => onProgress?.(from + event.loaded, file.size);
    xhr.onload = () => resolve(readable({ status: xhr.status, headers: Object.fromEntries(xhr.getAllResponseHeaders().trim().split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf(':')).toLowerCase(), l.slice(l.indexOf(':') + 1).trim()])), bytes: new Uint8Array(xhr.response ?? new ArrayBuffer(0)) }));
    xhr.onerror = () => reject(refused(url));
    xhr.onabort = () => reject(aborted());
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(part);
  });
}

/**
 * The address of the file itself for a shared page of a cloud drive or code host; other addresses stay.
 * Returns null when the text is no web address.
 */
export function directAddress(text) {
  let url;
  try { url = new URL(String(text).trim()); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.replace(/^www\./, '');
  if (host === 'dropbox.com') { url.hostname = 'dl.dropboxusercontent.com'; url.searchParams.set('dl', '1'); return url.href; }
  if (host === 'drive.google.com') {
    const id = /\/d\/([\w-]+)/.exec(url.pathname)?.[1] ?? url.searchParams.get('id');
    if (id) return `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
  }
  if (host === 'github.com' && /^\/[^/]+\/[^/]+\/blob\//.test(url.pathname)) return `https://raw.githubusercontent.com${url.pathname.replace('/blob/', '/')}`;
  return url.href;
}
