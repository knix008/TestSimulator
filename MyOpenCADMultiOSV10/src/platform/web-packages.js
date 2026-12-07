// Settings › Packages in the web version: the Python packages (the wheels of the built-in Python's release)
// are kept in the browser's Cache Storage, so a script's numpy or sympy loads without the internet once
// installed, and the settings can install and delete them like the desktop program's package folder.
// Solver programs cannot run in a browser: their cards say so (reason "web").
//
// The cache is keyed by each wheel's address on the CDN of the release; servePackagesFromCache() makes the
// Python's fetch of such an address answer from the cache when the wheel is there.
import { PYODIDE_CDN, PYODIDE_VERSION, SOLVER_PACKAGES, wheelNameOk } from '../domain/packages.js';

export const WEB_PACKAGE_CACHE = `myopencad-python-${PYODIDE_VERSION}`;

/** Can this browser keep packages (Cache Storage needs a secure page: https or localhost)? */
export const webCacheAvailable = () => typeof globalThis.caches?.open === 'function' && globalThis.isSecureContext !== false;

const listeners = new Set();
const busy = new Set();
/** Progress of installs started in this page: { id, phase: download|done|error, done, total }. */
export function listenWebPackages(handler) {
  listeners.add(handler);
  return () => listeners.delete(handler);
}
const emit = (event) => { for (const handler of listeners) { try { handler(event); } catch { /* a closed view */ } } };

const urlOf = (file) => `${PYODIDE_CDN}${file}`;

/** What the browser keeps, in the shape of the desktop's packages status. */
export async function webPackagesStatus() {
  const python = [];
  if (webCacheAvailable()) {
    const cache = await caches.open(WEB_PACKAGE_CACHE);
    for (const request of await cache.keys()) {
      if (!request.url.startsWith(PYODIDE_CDN)) continue;
      const file = request.url.slice(PYODIDE_CDN.length);
      if (!wheelNameOk(file)) continue;
      const response = await cache.match(request);
      const bytes = Number(response?.headers.get('content-length')) || 0;
      python.push({ file, bytes });
    }
    python.sort((a, b) => a.file.localeCompare(b.file));
  }
  return {
    web: true,
    dir: '',
    auto: true,
    storage: webCacheAvailable(),
    pyodide: PYODIDE_VERSION,
    os: 'web',
    busy: [...busy],
    solvers: SOLVER_PACKAGES.map((p) => ({ id: p.id, format: p.format, available: false, reason: 'web', installed: false, version: '', latest: '', bytes: 0, download: 0, path: '' })),
    python,
  };
}

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Downloads one wheel into the cache, checked against the SHA-256 of the release's lock file. */
export async function webInstallWheel(file, sha256) {
  if (!wheelNameOk(file) || !/^[0-9a-f]{64}$/i.test(String(sha256))) throw new Error(`Not a package file: ${file}`);
  if (!webCacheAvailable()) throw new Error('This browser cannot keep packages (Cache Storage).');
  if (busy.has(file)) throw new Error(`Already downloading: ${file}`);
  busy.add(file);
  try {
    emit({ id: file, phase: 'download', done: 0, total: 0 });
    const response = await fetch(urlOf(file), { cache: 'no-store' });
    if (!response.ok) throw new Error(`Download failed: ${response.status}`);
    const total = Number(response.headers.get('content-length')) || 0;
    const reader = response.body?.getReader();
    const chunks = [];
    let done = 0;
    if (reader) {
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        chunks.push(value);
        done += value.byteLength;
        emit({ id: file, phase: 'download', done, total });
      }
    } else {
      const all = new Uint8Array(await response.arrayBuffer());
      chunks.push(all);
      done = all.byteLength;
    }
    const blob = new Blob(chunks);
    const actual = hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
    if (actual !== String(sha256).toLowerCase()) throw new Error(`The downloaded file is damaged or has changed (SHA-256 ${actual})`);
    const cache = await caches.open(WEB_PACKAGE_CACHE);
    await cache.put(urlOf(file), new Response(blob, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(blob.size) } }));
    emit({ id: file, phase: 'done', done, total: done });
  } catch (error) {
    emit({ id: file, phase: 'error', done: 0, total: 0 });
    throw error;
  } finally {
    busy.delete(file);
  }
}

/** Deletes one wheel (its file name) or every wheel ("python"). */
export async function webRemovePackage(id) {
  if (!webCacheAvailable()) return;
  if (id === 'python') { await caches.delete(WEB_PACKAGE_CACHE); return; }
  if (!wheelNameOk(id)) throw new Error(`Unknown package: ${id}`);
  if (busy.has(id)) throw new Error(`Still downloading, cannot delete: ${id}`);
  const cache = await caches.open(WEB_PACKAGE_CACHE);
  await cache.delete(urlOf(id));
}

let serving = false;
/**
 * In the page or worker that runs Python: a fetch of a wheel of the release answers from the cache when the
 * wheel is kept there (the network otherwise). Nothing happens where there is no Cache Storage (Node).
 */
export function servePackagesFromCache() {
  if (serving || !webCacheAvailable() || typeof globalThis.fetch !== 'function') return;
  serving = true;
  const network = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
    if (url && url.startsWith(PYODIDE_CDN)) {
      try {
        const kept = await (await caches.open(WEB_PACKAGE_CACHE)).match(url);
        if (kept) return kept;
      } catch { /* the cache is unavailable: use the network */ }
    }
    return network(input, init);
  };
}
