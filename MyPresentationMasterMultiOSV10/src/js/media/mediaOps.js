// Editor operations of the media package (all undoable through store.change):
// media preparation (natural size, poster frame), playback options, poster frames,
// captions, bookmarks, camera and 3D model insertion, recordings and the soundtrack.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { uid, bytesToBase64 } from '../core/util.js';
import { makeElement, findElement, walkElements } from '../core/model.js';
import * as ops from '../editor/ops.js';
import * as P from '../io/platform.js';
import { toast, alertBox } from '../editor/dialogs.js';
import { syncMediaSequence, addBookmark, removeBookmark, srtToVtt, modelFormatOf, mediaMimeOfName, applyBackgroundPreset, applyNoStylePreset, soundtrackDefaults, model3dDefaults } from './mediaModel.js';
import { masterElementLists } from '../core/masters.js';   // package master

export const CAPTION_FILTERS = [{ name: 'WebVTT / SRT', extensions: ['vtt', 'srt'] }];
export const MODEL_FILTERS = [{ name: '3D', extensions: ['glb', 'gltf', 'obj', 'stl', 'fbx'] }];
export const ALL_AUDIO = [{ name: 'Audio', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'webm', 'flac'] }];

/** Element anywhere in the document: { el, slide }. */
export function locate(id) {
  for (const s of store.doc?.slides || []) { const f = findElement(s, id); if (f) return { el: f.el, slide: s }; }
  return null;
}
/** Undoable change of one element wherever it is. */
export function changeEl(id, label, fn, mergeKey) {
  store.change(label, (doc) => {
    for (const s of doc.slides) { const f = findElement(s, id); if (f) { fn(f.el, s); return; } }
    for (const elements of masterElementLists(doc)) { const m = findElement({ elements }, id); if (m) { fn(m.el, null); return; } }   // package master
  }, { mergeKey });
}

export function loadMediaEl(url, kind = 'video', doc = document) {
  return new Promise((res, rej) => {
    const v = doc.createElement(kind === 'audio' ? 'audio' : 'video');
    v.preload = 'auto'; v.muted = true; v.playsInline = true;
    v.onloadedmetadata = () => res(v);
    v.onerror = () => rej(new Error('media could not be read'));
    v.src = url;
  });
}
export function seek(v, time) {
  return new Promise((res) => {
    const done = () => { v.removeEventListener('seeked', done); res(v); };
    v.addEventListener('seeked', done);
    try { v.currentTime = Math.max(0, Math.min(time, (v.duration || time) - 0.01)); } catch { res(v); }
    setTimeout(done, 1500);
  });
}
/** PNG bytes of a video frame. */
export async function frameAt(url, time, maxW = 1280) {
  const v = await loadMediaEl(url, 'video');
  await seek(v, time);
  if (v.readyState < 2) await new Promise((r) => { v.addEventListener('loadeddata', r, { once: true }); setTimeout(r, 1500); });
  const k = Math.min(1, maxW / (v.videoWidth || maxW));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round((v.videoWidth || 640) * k)); cv.height = Math.max(1, Math.round((v.videoHeight || 360) * k));
  cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  v.removeAttribute('src'); v.load();
  return { bytes: new Uint8Array(await blob.arrayBuffer()), w: v.videoWidth, h: v.videoHeight };
}

/** After a video / audio insert: frame aspect ratio and the poster frame. */
export async function prepareMedia(id) {
  const hit = locate(id);
  if (!hit || hit.el.type !== 'media' || !hit.el.media) return;
  const e = hit.el;
  const url = store.mediaUrl(e.media);
  if (e.kind === 'audio' || !url) return;
  try {
    const f = await frameAt(url, Math.max(0.1, e.start || 0));
    const pid = store.addMedia(f.bytes, 'image/png', `${store.doc.media[e.media]?.name || 'video'} poster.png`);
    store.change(t('cmd.video'), () => {
      const x = locate(id)?.el;
      if (!x) return;
      if (f.w && f.h) {
        const d = store.doc;
        let w = Math.min(x.w, d.size.w * 0.7), h = w * f.h / f.w;
        if (h > d.size.h * 0.7) { h = d.size.h * 0.7; w = h * f.w / f.h; }
        x.x += (x.w - w) / 2; x.y += (x.h - h) / 2; x.w = Math.round(w); x.h = Math.round(h);
        x.natW = f.w; x.natH = f.h;
      }
      x.poster = pid;
    }, { mergeKey: `prep-${id}` });
  } catch { /* unreadable: no poster */ }
}

export async function insertMediaBytes(bytes, mime, name, kind) {
  const id = store.addMedia(bytes, mime, name);
  return ops.insertMedia(id, kind);
}

// ── playback options ──
export function setStartMode(id, mode) {
  changeEl(id, t('md.start'), (e, slide) => {
    e.startMode = mode; e.autoplay = mode === 'auto';
    if (slide) syncMediaSequence(slide, () => uid('a'));
  });
}
export function playInBackground(id, on = true) {
  changeEl(id, t('md.playBackground'), (e, slide) => { if (on) applyBackgroundPreset(e); else applyNoStylePreset(e); if (slide) syncMediaSequence(slide, () => uid('a')); });
}
export function setTrim(id, start, end) {
  changeEl(id, t('md.trim'), (e) => { e.start = Math.max(0, Math.round(start * 100) / 100); e.end = end == null ? null : Math.max(e.start + 0.05, Math.round(end * 100) / 100); });
}
export function bookmarkAt(id, time) {
  let added = null;
  changeEl(id, t('md.addBookmark'), (e) => { added = addBookmark(e, time); });
  if (!added) toast(t('md.bookmarkExists'));
  return added;
}
export function dropBookmark(id, bmId) { changeEl(id, t('md.removeBookmark'), (e) => { removeBookmark(e, bmId); }); }

// ── poster frame ──
export async function posterFromFrame(id, time) {
  const e = locate(id)?.el;
  if (!e?.media) return;
  const f = await frameAt(store.mediaUrl(e.media), time);
  const pid = store.addMedia(f.bytes, 'image/png', 'poster.png');
  changeEl(id, t('md.posterFrame'), (x) => { x.poster = pid; x.posterAuto = false; });
}
export async function posterFromImage(id) {
  const [f] = await P.pickFiles({ filters: P.FILTERS.image });
  if (!f) return;
  const mime = f.name.toLowerCase().endsWith('.png') ? 'image/png' : f.name.toLowerCase().match(/\.jpe?g$/) ? 'image/jpeg' : 'image/png';
  const pid = store.addMedia(f.bytes, mime, f.name);
  changeEl(id, t('md.posterFrame'), (x) => { x.poster = pid; x.posterAuto = false; });
}
export async function posterReset(id) {
  const e = locate(id)?.el;
  if (!e) return;
  if (e.type === 'media' && e.kind !== 'audio' && e.media) {
    try {
      const f = await frameAt(store.mediaUrl(e.media), Math.max(0.1, e.start || 0));
      const pid = store.addMedia(f.bytes, 'image/png', 'poster.png');
      changeEl(id, t('md.posterReset'), (x) => { x.poster = pid; x.posterAuto = true; });
      return;
    } catch { /* fall through */ }
  }
  changeEl(id, t('md.posterReset'), (x) => { x.poster = null; });
}

// ── captions ──
export async function insertCaptions(id) {
  const [f] = await P.pickFiles({ filters: CAPTION_FILTERS });
  if (!f) return;
  let text = new TextDecoder().decode(f.bytes);
  if (/\.srt$/i.test(f.name) || !/^﻿?WEBVTT/.test(text)) text = srtToVtt(text.replace(/^﻿?WEBVTT[^\n]*\n/, ''));
  const cid = store.addMedia(new TextEncoder().encode(text), 'text/vtt', f.name.replace(/\.srt$/i, '.vtt'));
  changeEl(id, t('md.insertCaptions'), (x) => { x.captions = cid; });
  toast(t('md.captionsAdded'), { kind: 'ok' });
}
export function removeCaptions(id) { changeEl(id, t('md.removeCaptions'), (x) => { x.captions = null; }); }

// ── camera (Cameo / Live Video) ──
export function insertCamera(deviceId = '', opts = {}) {
  const d = store.doc;
  const w = Math.round(d.size.w * 0.25), h = Math.round(w * 0.75);
  const el = makeElement('camera', { x: d.size.w - w - 40, y: d.size.h - h - 40, w, h, deviceId, name: t('md.camera'), ...opts });
  return ops.insertElement(el, { label: t('cmd.cameraInsert') });
}

// ── 3D models ──
/** .gltf with outside files: ask for them and embed as data: URIs. */
export async function embedGltf(text) {
  const j = JSON.parse(text);
  const refs = [...(j.buffers || []), ...(j.images || [])].filter((b) => b.uri && !/^data:/.test(b.uri));
  if (!refs.length) return text;
  toast(t('md.gltfNeedsFiles', { n: refs.length }));
  const files = await P.pickFiles({ multiple: true, filters: [{ name: 'glTF', extensions: ['bin', 'png', 'jpg', 'jpeg', 'webp', 'ktx2'] }] });
  const byName = new Map(files.map((f) => [f.name.toLowerCase(), f]));
  for (const r of refs) {
    const name = decodeURIComponent(r.uri.split(/[\\/]/).pop()).toLowerCase();
    const f = byName.get(name);
    if (!f) throw new Error(t('md.gltfMissing', { name }));
    const mime = /\.png$/.test(name) ? 'image/png' : /\.jpe?g$/.test(name) ? 'image/jpeg' : /\.webp$/.test(name) ? 'image/webp' : 'application/octet-stream';
    r.uri = `data:${mime};base64,${bytesToBase64(f.bytes)}`;
  }
  return JSON.stringify(j);
}

export async function insertModelBytes(bytes, name, at = null) {
  const format = modelFormatOf(name);
  if (!format) { alertBox(t('md.modelUnsupported'), { kind: 'error' }); return null; }
  if (format === 'gltf') bytes = new TextEncoder().encode(await embedGltf(new TextDecoder().decode(bytes)));
  const { parseModel, snapshotPng } = await import('./three3d.js');
  let model;
  try { model = await parseModel(bytes, format); } catch (e) { alertBox(t('md.modelFailed'), { kind: 'error', detail: String(e?.message || e) }); return null; }
  const def = model3dDefaults();
  const mid = store.addMedia(bytes, mediaMimeOfName(name) || 'application/octet-stream', name);
  let poster = null;
  try { poster = store.addMedia(await snapshotPng(model, { rot: def.orbit, zoom: 1, pan: { x: 0, y: 0 } }, 600, 600), 'image/png', `${name}.png`); } catch { /* no WebGL */ }
  const d = store.doc;
  const s = Math.round(Math.min(d.size.w, d.size.h) * 0.55);
  const el = makeElement('model3d', { x: at ? at.x - s / 2 : (d.size.w - s) / 2, y: at ? at.y - s / 2 : (d.size.h - s) / 2, w: s, h: s, media: mid, format, poster, name: name.replace(/\.[^.]+$/, '') });
  return ops.insertElement(el, { label: t('cmd.model3d') });
}
export async function insertModelDialog() {
  const [f] = await P.pickFiles({ filters: MODEL_FILTERS });
  if (!f) return null;
  return insertModelBytes(f.bytes, f.name);
}
export async function replaceModel(id) {
  const [f] = await P.pickFiles({ filters: MODEL_FILTERS });
  if (!f) return;
  const format = modelFormatOf(f.name);
  if (!format) return;
  let bytes = f.bytes;
  if (format === 'gltf') bytes = new TextEncoder().encode(await embedGltf(new TextDecoder().decode(bytes)));
  const mid = store.addMedia(bytes, mediaMimeOfName(f.name) || 'application/octet-stream', f.name);
  changeEl(id, t('md.replaceModel'), (x) => { x.media = mid; x.format = format; });
  refreshModelPoster(id);
}

let posterT = new Map();
/** Re-take the 3D snapshot (thumbnails / export / print) after the view changed. */
export function refreshModelPoster(id, delay = 350) {
  clearTimeout(posterT.get(id));
  posterT.set(id, setTimeout(async () => {
    // not while a 3D handle is being dragged: the re-render would drop the drag
    const { hasOverrides } = await import('./live.js');
    if (hasOverrides()) { refreshModelPoster(id, 400); return; }
    const e = locate(id)?.el;
    if (!e || e.type !== 'model3d' || !e.media) return;
    try {
      const { loadModelUrl, snapshotPng } = await import('./three3d.js');
      const model = await loadModelUrl(store.mediaUrl(e.media), e.format, { color: e.color });
      const k = 600 / Math.max(e.w, e.h);
      const png = await snapshotPng(model, { rot: e.orbit, zoom: e.zoom, pan: e.pan }, e.w * k, e.h * k);
      const pid = store.addMedia(png, 'image/png', `${e.name || 'model'}.png`);
      if (locate(id)?.el.poster !== pid) store.change(t('md.model3d'), () => { const x = locate(id)?.el; if (x) x.poster = pid; }, { mergeKey: `m3d-${id}`, silent: false });
    } catch { /* keep the old snapshot */ }
  }, delay));
}
export function setModelView(id, patch, label = t('md.model3d'), mergeKey = null) {
  changeEl(id, label, (e) => { Object.assign(e, patch); }, mergeKey);
  refreshModelPoster(id);
}

// ── recordings ──
export function clearRecordings(slideIds) {
  store.change(t('md.clearRecording'), (doc) => { for (const s of doc.slides) if (slideIds.includes(s.id)) delete s.recording; });
}
export const hasRecording = (s) => !!(s?.recording && (s.recording.media || s.recording.video || s.recording.ink?.length || s.recording.duration));

// ── soundtrack ──
export function soundtrackChange(label, fn) {
  store.change(label, (doc) => { doc.soundtrack = { ...soundtrackDefaults(), ...(doc.soundtrack || {}) }; fn(doc.soundtrack, doc); });
}
export async function soundtrackAdd() {
  const files = await P.pickFiles({ filters: ALL_AUDIO, multiple: true });
  if (!files.length) return;
  const ids = files.map((f) => store.addMedia(f.bytes, audioMime(f.name), f.name));
  soundtrackChange(t('md.soundtrack'), (st) => { st.items.push(...ids); if (st.mode === 'off') st.mode = 'once'; });
}
export function audioMime(name) {
  const ext = name.toLowerCase().split('.').pop();
  return ({ mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', webm: 'audio/webm', flac: 'audio/flac' })[ext] || 'audio/mpeg';
}

/** Selected element of a media-package type (single selection). */
export function selectedOf(...types) {
  const s = store.selected();
  return s.length === 1 && types.includes(s[0].type) ? s[0] : null;
}
export function allMediaEls(doc = store.doc) {
  const out = [];
  for (const s of doc?.slides || []) walkElements(s.elements, (e) => { if (e.type === 'media' || e.type === 'camera' || e.type === 'model3d') out.push({ e, s }); });
  return out;
}
