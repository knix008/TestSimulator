// Sending requests to AI servers: the page's own fetch, except plain http:// from the desktop app,
// which goes through Rust (a local server may refuse the app's origin by CORS). See ai/providers.js.
import { invoke, isDesktop } from '../platform/native.js';

const toBase64 = (bytes) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

/** send({ method, url, headers, body }) → { status, body } — `body` is a string or bytes. */
export async function send({ method = 'GET', url, headers = {}, body = null }, { signal, timeout = 300 } = {}) {
  if (isDesktop() && /^http:\/\//i.test(url)) {
    const args = { method, url, headers: Object.entries(headers), body: null, bodyBase64: null, timeoutSecs: timeout };
    if (body instanceof Uint8Array) args.bodyBase64 = toBase64(body); else if (body != null) args.body = String(body);
    const call = invoke('ai_http', args);
    if (!signal) return call;
    return Promise.race([call, new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })), { once: true }))]);
  }
  const response = await fetch(url, { method, headers, body: body ?? undefined, signal });
  return { status: response.status, body: await response.text() };
}
