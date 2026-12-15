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
/** Reading text aloud: ten voices in five languages. */
export const VOICE_MODEL = { id: 'onnx-community/Supertonic-TTS-2-ONNX', revision: '68d4d9420d0e0e51d14656e1ec5c9b091490b49e', dtype: 'fp32', bytes: 263_400_000 };
const VOICE_FILES = ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'].map((v) => `voices/${v}.bin`);
/** The photo editor's models: one ONNX file each, downloaded when its feature is first used. */
export const PHOTO_MODELS = {
  upscale: { id: 'Heliosoph/realesrgan-onnx', revision: '488e5dda07333179f229a6205d92135eea4c25e9', file: 'realesr-general-x4v3', bytes: 4_871_181 },
  colorize: { id: 'xrds/deoldify', revision: '8f39d502b3de9653a589b92b21539a4a32f875fb', folder: 'onnx', file: 'model_quantized', bytes: 64_020_138 },
  erase: { id: 'Carve/LaMa-ONNX', revision: 'c3c0c9e468934d62e79c329e35d82dd09ff8c444', file: 'lama_fp32', bytes: 208_044_816 },
  faces: { id: 'opencv/face_detection_yunet', revision: '3cc26e7f1014a5ee5d74a42acee58bafc9d0a310', file: 'face_detection_yunet_2023mar', bytes: 232_589 },
  people: { id: 'opencv/face_recognition_sface', revision: '3d7082438a6e4551e840c9b2bb60b71e8da4b524', file: 'face_recognition_sface_2021dec', bytes: 38_696_353 },
  subject: { id: 'onnx-community/ormbg-ONNX', revision: '034e2d884afbab897e10e78fc5bb566b29533fd6', folder: 'onnx', file: 'model_quantized', bytes: 44_300_000 },
};
export const RUNTIME_BYTES = 588_000 + 26_862_000 + 53_000;

/** `photo` is one of them, or a list. */
const photosOf = (photo) => [photo ?? []].flat();

export const speechModel = (size) => SPEECH_MODELS[size] ?? SPEECH_MODELS.base;

/** Download size of the pack with a speech model size (what is already here not counted). */
export const packBytes = (size = 'base') => RUNTIME_BYTES + (SPEECH_MODELS[size] ?? SPEECH_MODELS.base).bytes + CUTOUT_MODEL.bytes;

const isPackKey = (key) => key.startsWith('https://');
const modelPrefix = (model) => `${MODEL_HOST}${model.id}/resolve/${model.revision}/`;

/** The files each part needs (all must be here for it to work offline). */
export function requiredFiles(part) {
  if (part === 'runtime') return [LIBRARY_URL, WASM_PATHS.mjs, WASM_PATHS.wasm];
  if (part === 'cutout') return [`${modelPrefix(CUTOUT_MODEL)}config.json`, `${modelPrefix(CUTOUT_MODEL)}onnx/model_${CUTOUT_MODEL.dtype}.onnx`];
  if (part === 'voice') {
    return [`${MODEL_HOST}${VOICE_MODEL.id}/resolve/main/config.json`, ...['config.json', 'tokenizer.json', 'tokenizer_config.json',
      ...['text_encoder', 'latent_denoiser', 'voice_decoder'].flatMap((n) => [`onnx/${n}.onnx`, `onnx/${n}.onnx_data`]), ...VOICE_FILES].map((file) => `${modelPrefix(VOICE_MODEL)}${file}`)];
  }
  const photo = PHOTO_MODELS[part];
  if (photo) return [`${modelPrefix(photo)}${photo.folder ? `${photo.folder}/` : ''}${photo.file}.onnx`];
  const model = SPEECH_MODELS[part];
  if (!model) return [];
  // The pipeline reads the configuration once by the model's name alone (no revision) as well.
  return [`${MODEL_HOST}${model.id}/resolve/main/config.json`,
    ...['config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx']
      .map((file) => `${modelPrefix(model)}${file}`)];
}

/**
 * What is on this computer: { runtime, cutout, speech: { base, small }, installed: { base, small } (the
 * whole pack with that speech size), bytes (pack files on disk), maskBytes, speechBytes }.
 */
export async function packStatus() {
  const entries = await store.list().catch(() => []);
  const keys = new Set(entries.map((e) => e.key));
  const has = (part) => requiredFiles(part).every((key) => keys.has(key));
  const runtime = has('runtime');
  const cutout = has('cutout');
  const speech = Object.fromEntries(SPEECH_SIZES.map((size) => [size, has(size)]));
  const voice = has('voice');
  const photo = Object.fromEntries(Object.keys(PHOTO_MODELS).map((id) => [id, has(id)]));
  const installed = Object.fromEntries(SPEECH_SIZES.map((size) => [size, runtime && cutout && speech[size]]));
  const bytes = entries.filter((e) => isPackKey(e.key)).reduce((n, e) => n + e.size, 0);
  const maskBytes = entries.filter((e) => e.key.startsWith('mask:')).reduce((n, e) => n + e.size, 0);
  const speechBytes = Object.fromEntries(SPEECH_SIZES.map((size) => [size, entries.filter((e) => e.key.startsWith(modelPrefix(SPEECH_MODELS[size]))).reduce((n, e) => n + e.size, 0)]));
  return { runtime, cutout, speech, voice, photo, installed, any: Object.values(installed).some(Boolean), bytes, maskBytes, speechBytes, count: entries.length };
}

/** About how many bytes are still to download for these parts ({ speech: size | null, cutout, voice, photo }). */
export function missingBytes(status, { speech = null, cutout = false, voice = false, photo = null } = {}) {
  return (status.runtime ? 0 : RUNTIME_BYTES) + (speech && !status.speech?.[speech] ? speechModel(speech).bytes : 0) + (cutout && !status.cutout ? CUTOUT_MODEL.bytes : 0) + (voice && !status.voice ? VOICE_MODEL.bytes : 0) + photosOf(photo).reduce((sum, id) => sum + (status.photo?.[id] ? 0 : PHOTO_MODELS[id].bytes), 0);
}

/** Removes the downloaded pack (all sizes; masks stay unless `masks`). */
export async function removePack({ masks = false } = {}) {
  closeWorker();
  await store.remove('https://');
  if (masks) await store.remove('mask:');
}

// ───────────────────────── the worker

let worker = null;
let ready = null;
let nextId = 0;
const calls = new Map(); // id → { resolve, reject, onProgress }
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

/** A voice's character, for the model ([1, n, 128] numbers). */
export async function voiceStyle(id) {
  return new Float32Array(await cachedFetch(`${modelPrefix(VOICE_MODEL)}voices/${id}.bin`));
}

function onMessage(event) {
  const message = event.data;
  if (message?.type === 'cache-get') {
    store.get(message.key).catch(() => null).then((bytes) => worker?.postMessage({ type: 'cache-reply', rid: message.rid, bytes }, bytes ? [bytes] : []));
    return;
  }
  if (message?.type === 'cache-put') {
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
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'myvideoeditor-ai' });
  worker.onmessage = onMessage;
  worker.onerror = (event) => { for (const call of calls.values()) call.reject(new Error(event.message || 'AI worker failed')); calls.clear(); };
  ready = (async () => {
    const library = await cachedFetch(LIBRARY_URL, (done, total) => onProgress?.({ stage: 'runtime', file: 'transformers.min.js', loaded: done, total, status: 'progress' }));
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
 * Downloads what is missing of the pack: the runtime, the speech model of `speech` (a size, or null for
 * none), the cut-out model when `cutout` and the voices when `voice`. Files already here are not downloaded again.
 */
export async function installPack({ speech = null, cutout = false, voice = false, photo = null } = {}, { onProgress, signal } = {}) {
  const status = await packStatus();
  const meter = downloadMeter(missingBytes(status, { speech, cutout, voice, photo }));
  const report = (event) => { const m = meter.update(event); if (m) onProgress?.(m); };
  const aborted = () => { if (signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' }); };
  // The runtime's WebAssembly files: loaded through the cache like the models.
  for (const url of [WASM_PATHS.mjs, WASM_PATHS.wasm]) {
    await cachedFetch(url, (done, total) => report({ stage: 'runtime', file: url.split('/').pop(), loaded: done, total }));
    aborted();
  }
  if (speech) await runTask('load', { what: 'speech', model: speechModel(speech) }, { onProgress: report, signal });
  if (cutout) await runTask('load', { what: 'cutout', model: CUTOUT_MODEL }, { onProgress: report, signal });
  if (voice) {
    for (const file of VOICE_FILES) { await cachedFetch(`${modelPrefix(VOICE_MODEL)}${file}`, (done, total) => report({ stage: 'voice', file, loaded: done, total })); aborted(); }
    await runTask('load', { what: 'voice', model: VOICE_MODEL }, { onProgress: report, signal });
  }
  for (const url of photosOf(photo).flatMap(requiredFiles)) { await cachedFetch(url, (done, total) => report({ stage: 'photo', file: url.split('/').pop(), loaded: done, total })); aborted(); }
  // Let the last cache writes land.
  while (puts.size) await Promise.all([...puts]);
  return packStatus();
}

