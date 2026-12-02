// Where downloaded TTS models live (package tts).
// Desktop: <app data>/tts-models/<model id>/ — Rust downloads (tts.rs: Range resume, cancel,
//   progress events 'tts-download'); the page checks each file's SHA-256 and reads the files with
//   file_read. MYSPEECH_DATA_DIR moves the app data folder (tests).
// Web: IndexedDB 'msm-tts' — the download runs in the page (download.js) with fetch + Range,
//   so it also resumes; files are kept as Blobs.
import * as P from '../io/platform.js';
import { settings } from '../core/settings.js';
import { modelById, fileUrl, MODELS } from './catalog.js';
import { downloadModel, DownloadError, sha256Hex, speedMeter } from './download.js';

/** Every model, plus the extra ones a test adds (window.__msmTtsExtraModels). */
export function allModels() { return [...MODELS, ...((typeof window !== 'undefined' && window.__msmTtsExtraModels) || [])]; }
export const findModel = (id) => allModels().find((m) => m.id === id) || modelById(id);
const baseUrl = () => (settings.get('tts') || {}).baseUrl || 'https://huggingface.co';

// ── web: IndexedDB ──
let _db = null;
function idb() {
  if (_db) return _db;
  _db = new Promise((resolve, reject) => {
    const r = indexedDB.open('msm-tts', 1);
    r.onupgradeneeded = () => { const d = r.result; for (const s of ['parts', 'files', 'meta']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => { _db = null; reject(r.error); };
  });
  return _db;
}
async function tx(store, mode, fn) {
  const d = await idb();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then((v) => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const req = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const key = (m, f) => `${m}/${f}`;
async function partKeys(m, f) {
  const d = await idb();
  const range = IDBKeyRange.bound(`${key(m, f)}#`, `${key(m, f)}#￿`);
  return req(d.transaction('parts').objectStore('parts').getAllKeys(range));
}
async function partBlobs(m, f) {
  const d = await idb();
  const range = IDBKeyRange.bound(`${key(m, f)}#`, `${key(m, f)}#￿`);
  return req(d.transaction('parts').objectStore('parts').getAll(range));
}
export const webStorage = {
  async has(m, f) { const d = await idb(); return !!(await req(d.transaction('files').objectStore('files').getKey(key(m, f)))); },
  async partSize(m, f) { return (await partBlobs(m, f)).reduce((a, b) => a + b.size, 0); },
  async appendPart(m, f, u8) {
    const n = (await partKeys(m, f)).length;
    await tx('parts', 'readwrite', (s) => s.put(new Blob([u8]), `${key(m, f)}#${String(n).padStart(6, '0')}`));
  },
  async resetParts(m, f) { const ks = await partKeys(m, f); await tx('parts', 'readwrite', (s) => { for (const k of ks) s.delete(k); }); },
  async finish(m, f) {
    const blob = new Blob(await partBlobs(m, f));
    const ks = await partKeys(m, f);
    await tx('files', 'readwrite', (s) => s.put(blob, key(m, f)));
    await tx('parts', 'readwrite', (s) => { for (const k of ks) s.delete(k); });
    return new Uint8Array(await blob.arrayBuffer());
  },
  async drop(m, f) { await tx('files', 'readwrite', (s) => s.delete(key(m, f))); await this.resetParts(m, f); },
  async setInstalled(m, man) { await tx('meta', 'readwrite', (s) => s.put(man, m)); },
};
async function webRemove(m) {
  const d = await idb();
  const range = IDBKeyRange.bound(`${m}/`, `${m}/￿`);
  for (const st of ['parts', 'files']) {
    const ks = await req(d.transaction(st).objectStore(st).getAllKeys(range));
    await tx(st, 'readwrite', (s) => { for (const k of ks) s.delete(k); });
  }
  await tx('meta', 'readwrite', (s) => s.delete(m));
}

// ── desktop ──
async function desktopInfo(id) { return P.invoke('tts_model_info', { model: id }); }

/** { installed, partial (bytes already downloaded), dir (desktop) } */
export async function modelStatus(id) {
  const m = findModel(id);
  if (!m) return { installed: false, partial: 0 };
  if (P.isDesktop) {
    try { const r = await desktopInfo(id); return { installed: !!r.installed, partial: r.partial || 0, dir: r.dir }; } catch { return { installed: false, partial: 0 }; }
  }
  try {
    const d = await idb();
    const man = await req(d.transaction('meta').objectStore('meta').get(id));
    let partial = 0;
    if (!man) for (const f of m.files) partial += (await webStorage.has(id, f.name)) ? f.size : await webStorage.partSize(id, f.name);
    return { installed: !!man, partial };
  } catch { return { installed: false, partial: 0 }; }
}
export async function isInstalled(id) { return (await modelStatus(id)).installed; }

/**
 * Download a model: { onProgress, signal } → manifest. Throws DownloadError (canceled: true when stopped).
 */
export async function download(id, { onProgress = () => {}, signal } = {}) {
  const m = findModel(id);
  if (!m) throw new DownloadError(`unknown model ${id}`);
  if (!P.isDesktop) return downloadModel(m, { storage: webStorage, base: baseUrl(), signal, onProgress });
  // desktop: Rust downloads, the page verifies
  const total = m.files.reduce((a, f) => a + f.size, 0);
  const meter = speedMeter();
  let fail = null, finished = false;
  let wake = () => {};
  const unlisten = await P.listenEvent('tts-download', (e) => {
    if (!e || e.model !== id) return;
    if (e.error) { fail = new DownloadError(e.error, { canceled: !!e.canceled }); wake(); return; }
    if (e.done) { finished = true; wake(); return; }
    onProgress({ model: id, file: e.file, fileIndex: e.index, fileCount: m.files.length, received: e.received, total, speed: meter(e.received), phase: 'download' });
  });
  const onAbort = () => P.invoke('tts_download_cancel', { model: id }).catch(() => {});
  signal?.addEventListener('abort', onAbort);
  try {
    const files = m.files.map((f) => ({ name: f.name, url: fileUrl(m, f, baseUrl()), size: f.size }));
    const run = P.invoke('tts_download', { model: id, files }).catch((e) => { fail ||= new DownloadError(String(e?.message || e), { canceled: signal?.aborted }); });
    await new Promise((r) => { wake = r; run.then(() => r()); });
    await run;
    if (signal?.aborted) throw new DownloadError('canceled', { canceled: true });
    if (fail) throw fail;
    if (!finished) throw new DownloadError('download stopped');
    // check every file's checksum
    const info = await desktopInfo(id);
    for (let i = 0; i < m.files.length; i++) {
      const f = m.files[i];
      onProgress({ model: id, file: f.name, fileIndex: i, fileCount: m.files.length, received: total, total, speed: 0, phase: 'verify' });
      if (!f.sha256) continue;
      const bytes = await P.readFile(P.joinPath(info.dir, f.name));
      if ((await sha256Hex(bytes)) !== f.sha256) { await P.invoke('tts_delete_file', { model: id, name: f.name }).catch(() => {}); throw new DownloadError(`checksum mismatch — ${f.name}`); }
    }
    const manifest = { model: id, repo: m.repo, files: m.files.map((f) => ({ name: f.name, size: f.size })), at: new Date().toISOString() };
    await P.invoke('tts_mark_installed', { model: id, manifest: JSON.stringify(manifest) });
    onProgress({ model: id, file: '', fileIndex: m.files.length, fileCount: m.files.length, received: total, total, speed: 0, phase: 'done' });
    return manifest;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    unlisten?.();
  }
}

export async function deleteModel(id) {
  dropLoaded(id);
  if (P.isDesktop) { await P.invoke('tts_delete', { model: id }); return; }
  await webRemove(id);
}

/** The model files as bytes: { dp, te, ve, voc, ttsJson, indexer, voices }. */
export async function readModelFiles(id) {
  const m = findModel(id);
  const read = async (name) => {
    if (P.isDesktop) { const info = await desktopInfo(id); return P.readFile(P.joinPath(info.dir, name)); }
    const d = await idb();
    const blob = await req(d.transaction('files').objectStore('files').get(key(id, name)));
    if (!blob) throw new Error(`missing ${name}`);
    return new Uint8Array(await blob.arrayBuffer());
  };
  const pick = (re) => m.files.find((f) => re.test(f.name))?.name;
  const [dp, te, ve, voc, ttsJson, indexer, voices] = await Promise.all([/^duration/, /^text_encoder/, /^vector/, /^vocoder/, /^tts\.json$/, /^unicode_indexer/, /^voice/].map((re) => read(pick(re))));
  return { dp, te, ve, voc, ttsJson, indexer, voices };
}

/** Desktop: show the model folder in Explorer / Finder. */
export async function openFolder(id) {
  if (!P.isDesktop) return false;
  const info = id ? await desktopInfo(id) : null;
  const dir = info && (info.installed || info.partial) ? info.dir : await P.invoke('tts_models_dir');   // (a model not downloaded yet: the models folder)
  await P.invoke('plugin:opener|reveal_item_in_dir', { paths: [dir] }).catch(async () => P.invoke('plugin:opener|reveal_item_in_dir', { path: dir }));
  return true;
}

// models a synthesizer has loaded (dropped when a model is deleted)
const loadedDrops = new Set();
export function onModelDeleted(fn) { loadedDrops.add(fn); return () => loadedDrops.delete(fn); }
function dropLoaded(id) { for (const fn of loadedDrops) { try { fn(id); } catch { /* */ } } }
