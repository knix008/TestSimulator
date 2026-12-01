// Page side of the picture pipeline: decodes media, runs jobs in the worker (or inline), and
// keeps each adjusted picture's derived bitmap (element.picOut) in step with its `pic`
// settings. The derived bitmap is ordinary media, so the editor, thumbnails, the show,
// export and printing all draw it the same way.
import { store } from '../core/store.js';
import { walkElements } from '../core/model.js';
import { debounce } from '../core/util.js';
import { needsFx, picKey, normPic } from './picfx.js';

let worker = null, workerBroken = false, seq = 0;
const pending = new Map();

function getWorker() {
  if (worker || workerBroken) return worker;
  try {
    worker = new Worker(new URL('./picWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (ev) => {
      const { id, ok, result, error } = ev.data || {};
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      if (ok) p.res(result); else p.rej(new Error(error));
    };
    worker.onerror = (e) => {
      // a worker that cannot start (no module workers): fall back to the page
      console.warn('picture worker failed, running inline', e?.message || e);
      workerBroken = true; worker = null;
      for (const [, p] of pending) p.retry();
      pending.clear();
    };
  } catch { workerBroken = true; worker = null; }
  return worker;
}

/** Run a job: args may hold ImageBitmaps (transferred). */
export function runJob(op, args) {
  const inline = async () => { const m = await import('./picOps.js'); return m.runOp(op, args); };
  const w = getWorker();
  if (!w) return inline();
  return new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej, retry: () => inline().then(res, rej) });
    const transfer = Object.values(args).filter((v) => typeof ImageBitmap !== 'undefined' && v instanceof ImageBitmap);
    try { w.postMessage({ id, op, args }, transfer); } catch (e) { pending.delete(id); inline().then(res, rej); }
  });
}

// ── decoding (caches belong to one document's media map: tabs have their own) ──
const caches = new WeakMap();   // media Map → { bitmaps, registry, inflight }
function cache(media = store.media) {
  let c = caches.get(media);
  if (!c) { c = { bitmaps: new Map(), registry: new Map(), inflight: new Map() }; caches.set(media, c); }
  return c;
}
export function decodeMedia(mediaId, media = store.media) {
  const { bitmaps } = cache(media);
  if (bitmaps.has(mediaId)) return bitmaps.get(mediaId);
  const p = (async () => {
    const m = media.get(mediaId);
    if (!m) throw new Error(`media ${mediaId} missing`);
    const url = m.url || URL.createObjectURL(new Blob([m.data], { type: m.mime }));
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    // SVG without a size: draw it at 1024 px
    const w = img.naturalWidth || 1024, h = img.naturalHeight || 1024;
    return createImageBitmap(img, { resizeWidth: w, resizeHeight: h });
  })();
  bitmaps.set(mediaId, p);
  p.catch(() => bitmaps.delete(mediaId));
  if (bitmaps.size > 24) bitmaps.delete(bitmaps.keys().next().value);
  return p;
}
/** A transferable copy of a media's bitmap. */
export async function bitmapCopy(mediaId, media = store.media) { return createImageBitmap(await decodeMedia(mediaId, media)); }

/** Natural size of a media picture. */
export async function mediaSize(mediaId) { const b = await decodeMedia(mediaId); return { w: b.width, h: b.height }; }

export async function blobToBytes(blob) { return new Uint8Array(await blob.arrayBuffer()); }

/** store.addMedia for a given document (it may no longer be the active tab when a job ends). */
function addMediaTo(doc, media, bytes, mime, name) {
  if (media === store.media) return store.addMedia(bytes, mime, name);
  let id;
  do { id = `m${Math.random().toString(36).slice(2, 10)}`; } while (media.has(id));
  media.set(id, { mime, name, data: bytes, url: URL.createObjectURL(new Blob([bytes], { type: mime })) });
  doc.media[id] = { mime, name };
  return id;
}

// ── derived bitmaps ──
const colors = (doc = store.doc) => doc?.theme?.colors || {};

/** The derived media id for an element (computed when needed). */
export function derive(e, doc = store.doc, media = store.media) {
  const key = picKey(e, colors(doc));
  if (!key) return Promise.resolve(null);
  const { registry, inflight } = cache(media);
  if (registry.has(key) && media.has(registry.get(key))) return Promise.resolve(registry.get(key));
  if (inflight.has(key)) return inflight.get(key);
  const pic = normPic(e.pic);
  const src = e.media;
  const job = (async () => {
    const bitmap = await bitmapCopy(src, media);
    const mask = pic.bg?.mask && media.has(pic.bg.mask) ? await bitmapCopy(pic.bg.mask, media) : null;
    const r = await runJob('process', { bitmap, mask, pic, colors: colors(doc) });
    const bytes = await blobToBytes(r.blob);
    const name = `${doc.media[src]?.name || 'picture'} (adjusted)`;
    const id = addMediaTo(doc, media, bytes, r.blob.type || 'image/png', name);
    registry.set(key, id);
    return id;
  })();
  inflight.set(key, job);
  job.finally(() => inflight.delete(key));
  return job;
}

function allPictures(doc) {
  const out = [];
  const visit = (e) => { if (e.type === 'image') out.push(e); };
  for (const s of doc.slides) walkElements(s.elements, visit);
  walkElements(doc.master?.elements || [], visit);
  return out;
}

/** Patch the current undo snapshot so derived data does not count as an edit. */
function absorb() {
  const h = store.history;
  if (!h.last) return;
  let extra = null;
  try { extra = h.last.extra ? JSON.parse(h.last.extra) : null; } catch { /* */ }
  h.last = h.snapshot(store.doc, extra);
}

let waiters = [];
let running = 0;
/** Bring every picture's derived bitmap up to date (debounced on edits). */
export async function reconcile() {
  const doc = store.doc;
  if (!doc) return;
  const cols = colors();
  const jobs = [];
  let cleared = false;
  for (const e of allPictures(doc)) {
    const key = picKey(e, cols);
    if (!key) { if (e.picOut) { e.picOut = null; cleared = true; } continue; }
    if (e.picOut?.key === key && store.media.has(e.picOut.media)) continue;
    running++;
    jobs.push(derive(e).then((id) => {
      if (store.doc !== doc || !id) return false;
      // still the same settings? (the user may have moved on)
      if (picKey(e, colors()) !== key) return false;
      e.picOut = { media: id, key };
      return true;
    }).catch((err) => { console.warn('picture adjustment failed', err); return false; }).finally(() => { running--; }));
  }
  if (cleared) absorb();
  if (!jobs.length) { flushWaiters(); return; }
  const done = await Promise.all(jobs);
  if (done.some(Boolean) && store.doc === doc) {
    absorb();
    store.setDirty(true);
    store.emit('change', 'picfx');
  }
  flushWaiters();
}
function flushWaiters() { if (running > 0) return; const w = waiters; waiters = []; for (const f of w) f(); }

/** Resolves when every derived bitmap is ready (export, print, show call this). */
export async function picturesReady(timeout = 20000) {
  await reconcile();
  if (!running) return;
  await Promise.race([new Promise((r) => waiters.push(r)), new Promise((r) => setTimeout(r, timeout))]);
}

const later = debounce(() => { reconcile(); }, 60);
let wired = false;
export function initPicEngine() {
  if (wired) return;
  wired = true;
  store.on('change', (label) => { if (label !== 'picfx') later(); });
  store.on('doc', () => later());
  later();
}

/** For tests: how many pictures still wait for their bitmap. */
export function pendingCount() {
  if (!store.doc) return 0;
  const cols = colors();
  return allPictures(store.doc).filter((e) => { const k = picKey(e, cols); return k && e.picOut?.key !== k; }).length;
}
export { needsFx };
