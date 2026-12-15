// Where the AI pack (runtime and models) and the cut-out masks are kept on this computer: the desktop
// app's data folder (Rust, src-tauri/src/ai.rs), or the browser's Cache Storage on the web. Keys are
// URLs (downloads) or "mask:…" names; values are bytes.
import { invoke, isDesktop } from '../platform/native.js';

const CACHE = 'myvideoeditor-ai-v1';
/** Cache Storage wants URLs: other keys are put under this made-up origin. */
const webUrl = (key) => (/^https?:\/\//.test(key) ? key : `https://myvideoeditor.local/${encodeURIComponent(key)}`);
const webKey = (url) => (url.startsWith('https://myvideoeditor.local/') ? decodeURIComponent(url.slice('https://myvideoeditor.local/'.length)) : url);

const toBytes = async (value) => (value instanceof Uint8Array ? value : value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(await new Response(value).arrayBuffer()));

export const store = {
  /** The bytes of `key` (ArrayBuffer), or null. */
  async get(key) {
    if (isDesktop()) {
      const bytes = await invoke('ai_cache_get', { key });
      const buffer = bytes instanceof ArrayBuffer ? bytes : bytes?.buffer ?? null;
      return buffer && buffer.byteLength ? buffer : null;
    }
    const cache = await caches.open(CACHE);
    const hit = await cache.match(webUrl(key));
    return hit ? hit.arrayBuffer() : null;
  },

  /** Keeps bytes (ArrayBuffer, typed array or Blob) under `key`. */
  async put(key, value) {
    const bytes = await toBytes(value);
    if (isDesktop()) return invoke('ai_cache_put', bytes, { headers: { 'x-key': encodeURIComponent(key) } });
    const cache = await caches.open(CACHE);
    return cache.put(webUrl(key), new Response(bytes, { headers: { 'content-length': String(bytes.byteLength) } }));
  },

  /** Every entry: [{ key, size }]. */
  async list() {
    if (isDesktop()) return invoke('ai_cache_list');
    const cache = await caches.open(CACHE);
    const requests = await cache.keys();
    return Promise.all(requests.map(async (request) => {
      const response = await cache.match(request);
      const size = Number(response?.headers.get('content-length')) || (await response?.clone().arrayBuffer())?.byteLength || 0;
      return { key: webKey(request.url), size };
    }));
  },

  /** Deletes the entries whose key starts with `prefix` ('' = all); returns how many. */
  async remove(prefix = '') {
    if (isDesktop()) return invoke('ai_cache_delete', { prefix });
    const cache = await caches.open(CACHE);
    let count = 0;
    for (const request of await cache.keys()) {
      if (webKey(request.url).startsWith(prefix) && await cache.delete(request)) count += 1;
    }
    return count;
  },
};
