// The optional AI pack: a machine-learning runtime for the browser and two small models, downloaded
// once from public servers when the user first asks for an AI feature (after saying yes to the size),
// then kept on this computer (ai/store.js) so they work offline. Nothing of it is in the installer.
//
// Everything is pinned: the library version, its WebAssembly runtime, and each model's revision.
import { store } from './store.js';

export const LIBRARY_VERSION = '4.3.2';
export const LIBRARY_URL = `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${LIBRARY_VERSION}/dist/transformers.min.js`;
/** The WebAssembly runtime the library's ONNX backend loads (the version that library build expects). */
export const RUNTIME_VERSION = '1.31.0-dev.20260914-8d85527a0';
const RUNTIME_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${RUNTIME_VERSION}/dist/`;
export const WASM_PATHS = { mjs: `${RUNTIME_BASE}ort-wasm-simd-threaded.asyncify.mjs`, wasm: `${RUNTIME_BASE}ort-wasm-simd-threaded.asyncify.wasm` };
const MODEL_HOST = 'https://huggingface.co/';

/** Speech recognition: two sizes of a multilingual model (8-bit), with timestamps. Sizes are the download. */
export const SPEECH_MODELS = {
  base: { id: 'onnx-community/whisper-base', revision: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }, bytes: 80_000_000 },
  small: { id: 'onnx-community/whisper-small', revision: '36050c46d777d46dc4b5f43f6d90574fc38f8732', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }, bytes: 252_000_000 },
};
export const SPEECH_SIZES = Object.keys(SPEECH_MODELS);
/** Person / background segmentation (portrait matting), 16-bit floats: the 8-bit model leaves holes. */
export const CUTOUT_MODEL = { id: 'Xenova/modnet', revision: 'fa2fa546052fba4c08921230a26cc69a333fca12', dtype: 'fp16', bytes: 13_000_000 };
export const RUNTIME_BYTES = 588_000 + 26_862_000 + 53_000;

/** Download size of the pack with a speech model size (what is already here not counted). */
export const packBytes = (size = 'base') => RUNTIME_BYTES + (SPEECH_MODELS[size] ?? SPEECH_MODELS.base).bytes + CUTOUT_MODEL.bytes;

const manifestKey = (size) => `pack:v1:${LIBRARY_VERSION}:${size}`;
const isPackKey = (key) => key.startsWith('https://') || key.startsWith('pack:');
const modelPrefix = (model) => `${MODEL_HOST}${model.id}/resolve/${model.revision}/`;

/**
 * What is installed: { installed: { base, small }, bytes (pack files on disk), maskBytes, entries }.
 * A size is installed when its manifest is there and every file it lists is.
 */
export async function packStatus() {
  const entries = await store.list().catch(() => []);
  const keys = new Map(entries.map((e) => [e.key, e.size]));
  const installed = {};
  for (const size of SPEECH_SIZES) {
    let ok = keys.has(manifestKey(size));
    if (ok) {
      try {
        const list = JSON.parse(new TextDecoder().decode(await store.get(manifestKey(size))));
        ok = Array.isArray(list) && list.length > 0 && list.every((key) => keys.has(key));
      } catch { ok = false; }
    }
    installed[size] = ok;
  }
  const bytes = entries.filter((e) => isPackKey(e.key)).reduce((n, e) => n + e.size, 0);
  const maskBytes = entries.filter((e) => e.key.startsWith('mask:')).reduce((n, e) => n + e.size, 0);
  const speechBytes = Object.fromEntries(SPEECH_SIZES.map((size) => [size, entries.filter((e) => e.key.startsWith(modelPrefix(SPEECH_MODELS[size]))).reduce((n, e) => n + e.size, 0)]));
  return { installed, any: Object.values(installed).some(Boolean), bytes, maskBytes, speechBytes, count: entries.length };
}

/** Removes the downloaded pack (all sizes; masks stay unless `masks`). */
export async function removePack({ masks = false } = {}) {
  closeWorker();
  await store.remove('https://');
  await store.remove('pack:');
  if (masks) await store.remove('mask:');
}

// ───────────────────────── the worker

let worker = null;
let ready = null;
let nextId = 0;
const calls = new Map(); // id → { resolve, reject, onProgress }
let used = new Set(); // cache keys the worker read or wrote since it started (for the manifest)
let queue = Promise.resolve();
const puts = new Set(); // cache writes still running

export function closeWorker() {
  worker?.terminate();
  worker = null;
  ready = null;
  for (const call of calls.values()) call.reject(Object.assign(new Error('cancelled'), { name: 'AbortError' }));
  calls.clear();
}

/** Downloads (or reads from the cache) one pack file: the library itself is fetched by the page. */
async function cachedFetch(url, onBytes) {
  const hit = await store.get(url);
  if (hit) return hit;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const total = Number(response.headers.get('content-length')) || 0;
  const reader = response.body.getReader();
  const parts = [];
  let done = 0;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    parts.push(value);
    done += value.length;
    onBytes?.(done, total);
  }
  const bytes = await new Blob(parts).arrayBuffer();
  await store.put(url, bytes);
  return bytes;
}

function onMessage(event) {
  const message = event.data;
  if (message?.type === 'cache-get') {
    used.add(message.key);
    store.get(message.key).catch(() => null).then((bytes) => worker?.postMessage({ type: 'cache-reply', rid: message.rid, bytes }, bytes ? [bytes] : []));
    return;
  }
  if (message?.type === 'cache-put') {
    used.add(message.key);
    const put = store.put(message.key, message.bytes).catch((error) => console.warn('AI cache', error));
    puts.add(put);
    put.finally(() => puts.delete(put));
    return;
  }
  const call = calls.get(message?.id);
  if (!call) return;
  if (message.type === 'progress') { call.onProgress?.(message.data); return; }
  calls.delete(message.id);
  if (message.type === 'result') call.resolve(message.data);
  else call.reject(Object.assign(new Error(message.message), { stack: message.stack }));
}

function post(type, payload = {}, { onProgress, transfer = [] } = {}) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    calls.set(id, { resolve, reject, onProgress });
    worker.postMessage({ id, type, ...payload }, transfer);
  });
}

async function start(onProgress) {
  if (ready) return ready;
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'myvideoclip-ai' });
  worker.onmessage = onMessage;
  worker.onerror = (event) => { for (const call of calls.values()) call.reject(new Error(event.message || 'AI worker failed')); calls.clear(); };
  ready = (async () => {
    const library = await cachedFetch(LIBRARY_URL, (done, total) => onProgress?.({ stage: 'runtime', file: 'transformers.min.js', loaded: done, total, status: 'progress' }));
    used.add(LIBRARY_URL);
    const threads = globalThis.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    await post('init', { library, wasmPaths: WASM_PATHS, threads });
    return true;
  })();
  ready.catch(() => { ready = null; });
  return ready;
}

/**
 * Runs a worker task, one at a time. `signal` cancels it (the worker is stopped; the next task starts
 * a fresh one). `onProgress(data)` gets the worker's progress messages.
 */
export function runTask(type, payload, { onProgress, signal, transfer } = {}) {
  const run = async () => {
    if (signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
    const stop = () => closeWorker();
    signal?.addEventListener('abort', stop, { once: true });
    try {
      await start(onProgress);
      return await post(type, payload, { onProgress, transfer });
    } finally {
      signal?.removeEventListener('abort', stop);
    }
  };
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

/** Sums the library's per-file progress into one { done, total } over everything downloaded. */
export function downloadMeter(expected = 0) {
  const files = new Map();
  return {
    update(event) {
      if (!event?.file || !(event.total > 0)) return null;
      // A compressed download may count more bytes than its length says: never past a file's total.
      files.set(`${event.stage}:${event.file}`, { loaded: Math.min(event.loaded, event.total), total: event.total });
      let done = 0;
      let total = 0;
      for (const f of files.values()) { done += f.loaded; total += f.total; }
      return { done, total: Math.max(total, expected), file: event.file };
    },
  };
}

/**
 * Downloads the whole pack (runtime, the speech model of `size`, the cut-out model) and records its
 * manifest. Files already here are not downloaded again.
 */
export async function installPack(size = 'base', { onProgress, signal } = {}) {
  const speech = SPEECH_MODELS[size] ?? SPEECH_MODELS.base;
  used = new Set();
  const status = await packStatus();
  const meter = downloadMeter(Math.max(0, packBytes(size) - status.bytes));
  const report = (event) => { const m = meter.update(event); if (m) onProgress?.(m); };
  // The runtime's WebAssembly files: loaded through the cache like the models.
  for (const url of [WASM_PATHS.mjs, WASM_PATHS.wasm]) {
    await cachedFetch(url, (done, total) => report({ stage: 'runtime', file: url.split('/').pop(), loaded: done, total }));
    used.add(url);
    if (signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
  }
  await runTask('load', { what: 'speech', model: speech }, { onProgress: report, signal });
  await runTask('load', { what: 'cutout', model: CUTOUT_MODEL }, { onProgress: report, signal });
  // Let the last cache writes land before the manifest lists them.
  while (puts.size) await Promise.all([...puts]);
  const entries = new Set((await store.list()).map((e) => e.key));
  const keys = [...used].filter((key) => entries.has(key) && key.startsWith('https://'));
  await store.put(manifestKey(size), new TextEncoder().encode(JSON.stringify(keys)));
  return packStatus();
}

export const speechModel = (size) => SPEECH_MODELS[size] ?? SPEECH_MODELS.base;
