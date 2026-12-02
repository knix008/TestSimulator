// File › Export: Movie (MP4 H.264 when the recorder supports it, else WebM) with transitions,
// builds, videos, media sound, recorded narrations / ink / cameo and the soundtrack mixed with
// WebAudio; Animated GIF (own encoder in a worker); Images (Keynote: one picture per slide or
// per build stage).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import * as P from '../io/platform.js';
import { slideToPng } from '../io/rasterize.js';
import { zipStore } from '../io/zip.js';
import { openDialog, progressBox, toast, alertBox } from '../editor/dialogs.js';
import { h, select, numField, check } from '../editor/controls.js';
import { muxWebM, muxMP4, opusHead } from './mux.js';
import { usedMedia } from '../io/document.js';
import { slideAtStep, buildStepCount } from './mediaModel.js';

const safe = (s) => String(s || t('untitled')).replace(/[\\/:*?"<>|]+/g, '_');
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const RESOLUTIONS = { '480p': 480, '720p': 720, '1080p': 1080, '4k': 2160 };
// package tts: a movie of a prepared copy of the deck (narration recordings + their media) instead of store.doc
let exportSource = null;
export async function withExportSource(src, fn) { exportSource = src; try { return await fn(); } finally { exportSource = null; } }

/** Slides of a range choice. */
function pickSlides(st) {
  const d = store.doc;
  let slides = d.slides;
  if (st.range === 'current') slides = [store.slide];
  else if (st.range === 'custom') slides = d.slides.slice(Math.min(st.from, st.to) - 1, Math.max(st.from, st.to));
  if (!st.hidden && st.range !== 'current') slides = slides.filter((s) => !s.hidden);
  return slides;
}
function rangeRows(st) {
  const n = store.doc.slides.length;
  return [
    frow(t('dlg.range'), select([{ value: 'all', label: t('dlg.rangeAll') }, { value: 'current', label: t('dlg.rangeCurrent') }, { value: 'custom', label: t('dlg.rangeCustom') }], st.range, (v) => { st.range = v; })),
    frow(t('dlg.rangeCustom'), numField(1, { min: 1, max: n, onChange: (v) => { st.from = v; st.range = 'custom'; } }), '–', numField(n, { min: 1, max: n, onChange: (v) => { st.to = v; st.range = 'custom'; } })),
    frow('', check(t('dlg.includeHidden'), st.hidden, (v) => { st.hidden = v; })),
  ];
}

// ───────── the show, frame by frame (export.html on a virtual clock) ─────────
/** Document copy for an export: chosen slides, no loop / kiosk, options applied. */
function exportDoc(slides, { anims = true, useRec = true } = {}) {
  const d = JSON.parse(JSON.stringify(exportSource?.doc || store.doc));   // package tts: exportSource
  const ids = new Set(slides.map((s) => s.id));
  d.slides = d.slides.filter((s) => ids.has(s.id));
  for (const s of d.slides) {
    s.hidden = false;
    if (!anims) { s.animations = (s.animations || []).filter((a) => a.kind === 'media'); s.transition = { ...s.transition, effect: 'none' }; }
  }
  d.settings = { ...d.settings, loop: false, kiosk: false, useRecordings: useRec };
  return d;
}
/** Rough upper bound of the show's length (s) — sizes the offline sound mix. */
function estimateSeconds(d, seconds) {
  let t = 10;
  for (const s of d.slides) {
    const own = d.settings.useRecordings !== false && s.recording?.duration ? s.recording.duration : s.transition?.advance?.after;
    t += Math.max(seconds, own || 0) + (s.transition?.duration || 1) + (s.animations || []).reduce((a, x) => a + (x.duration || 0.5) * (x.repeat > 1 ? x.repeat : 1) + (x.delay || 0) + 1.2, 0);
    for (const e of s.elements) if (e.type === 'media' && e.kind !== 'audio') t += 120;
  }
  return Math.min(1800, t * 1.3);
}
async function openFrame(d) {
  const f = document.createElement('iframe');
  f.setAttribute('aria-hidden', 'true');
  f.style.cssText = `position:fixed;left:-${d.size.w + 4000}px;top:0;width:${d.size.w}px;height:${d.size.h}px;border:0;pointer-events:none`;
  f.src = 'export.html';
  document.body.appendChild(f);
  for (let i = 0; i < 300; i++) { await sleep(50); if (f.contentWindow?.__msmExport?.ready) return f; }
  f.remove();
  throw new Error('export page did not start');
}
/** Run the show offscreen: onFrame(canvas, t, changed) per frame. → { duration, audio } */
async function runShow(slides, { width, height, fps, seconds, anims, useRec, audio, signal }, onFrame) {
  const d = exportDoc(slides, { anims, useRec });
  const media = new Map();
  for (const id of usedMedia(d)) { const m = exportSource?.media?.get(id) || store.media.get(id); if (m) media.set(id, { mime: m.mime, data: m.data }); }
  const f = await openFrame(d);
  try {
    return await f.contentWindow.__msmExport.run({ doc: d, media, width, height, fps, seconds, audio, estimate: estimateSeconds(d, seconds), signal, clickGap: 1 }, onFrame);
  } finally { f.remove(); }
}

/** Codecs: MP4 (H.264 + AAC) when WebCodecs can, else WebM (VP9 / VP8 + Opus). */
export async function pickCodecs(W, H, fps, prefer = 'auto') {
  if (typeof VideoEncoder === 'undefined') return null;
  const bitrate = Math.round(Math.min(40e6, W * H * fps * 0.1));
  const ok = async (cfg) => { try { return (await VideoEncoder.isConfigSupported(cfg)).supported ? cfg : null; } catch { return null; } };
  const aok = async (cfg) => { try { return typeof AudioEncoder !== 'undefined' && (await AudioEncoder.isConfigSupported(cfg)).supported ? cfg : null; } catch { return null; } };
  if (prefer !== 'webm') {
    for (const codec of H > 1088 ? ['avc1.640033', 'avc1.640034'] : ['avc1.640028', 'avc1.4d0028', 'avc1.42e028']) {
      const v = await ok({ codec, width: W, height: H, bitrate, framerate: fps, avc: { format: 'avc' } });
      if (v) { const a = await aok({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 }); if (a) return { container: 'mp4', video: v, audio: a, ext: 'mp4', mime: 'video/mp4' }; break; }
    }
  }
  for (const codec of [H > 1088 ? 'vp09.00.51.08' : 'vp09.00.41.08', 'vp8']) {
    const v = await ok({ codec, width: W, height: H, bitrate, framerate: fps });
    if (v) { const a = await aok({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 }); return { container: 'webm', video: v, audio: a, ext: 'webm', mime: 'video/webm', vp8: codec === 'vp8' }; }
  }
  return null;
}

// ───────── Movie ─────────
export async function exportVideo() {
  if (typeof VideoEncoder === 'undefined') { alertBox(t('md.noWebCodecs'), { kind: 'error' }); return; }
  const d = store.doc;
  const st = { range: 'all', from: 1, to: d.slides.length, hidden: false, res: '1080p', seconds: 5, fps: 30, audio: true, anims: true, format: 'auto', useRec: d.settings?.useRecordings !== false };
  const probe = await pickCodecs(1920, 1080, 30, 'auto');
  const form = h('div', { class: 'dlg-form' }, ...rangeRows(st),
    frow(t('md.resolution'), select(Object.keys(RESOLUTIONS).map((k) => ({ value: k, label: t(`md.res.${k}`) })), st.res, (v) => { st.res = v; })),
    frow(t('dlg.secondsPerSlide'), numField(st.seconds, { min: 1, max: 600, step: 0.5, decimals: 1, unit: 's', onChange: (v) => { st.seconds = v; } })),
    frow(t('dlg.fps'), select(['24', '25', '30', '60'].map((v) => ({ value: v, label: v })), String(st.fps), (v) => { st.fps = Number(v); })),
    frow(t('md.format'), select([{ value: 'auto', label: probe?.container === 'mp4' ? 'MP4 (H.264 + AAC)' : 'WebM (VP9 + Opus)' }, { value: 'webm', label: 'WebM (VP9 + Opus)' }], 'auto', (v) => { st.format = v; })),
    frow('', check(t('md.useRecordings'), st.useRec, (v) => { st.useRec = v; })),
    frow('', check(t('md.includeAudio'), st.audio, (v) => { st.audio = v; })),
    frow('', check(t('md.includeAnims'), st.anims, (v) => { st.anims = v; })),
    h('div', { class: 'dlg-hint', text: t('md.movieHint') }));
  const r = await openDialog({ id: 'export-movie', title: t('cmd.exportMovie'), icon: 'movie', size: 'm', body: form,
    buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.export'), primary: true, icon: 'export', action: () => ({ ...st }) }] }).result;
  if (!r) return;
  const slides = pickSlides(r);
  if (!slides.length) return;
  const H = RESOLUTIONS[r.res] || 1080;
  const W = Math.round(H * d.size.w / d.size.h / 2) * 2;
  const codecs = await pickCodecs(W, H, r.fps, r.format);
  if (!codecs) { alertBox(t('md.noWebCodecs'), { kind: 'error' }); return; }
  const target = await P.pickSavePath(`${safe(d.title)}.${codecs.ext}`, [{ name: codecs.ext.toUpperCase(), extensions: [codecs.ext] }]);
  if (!target) return;
  const res = await renderMovie(slides, { ...r, codecs });
  if (!res) return;
  await P.writeFile(target, res.bytes, res.mime);
  toast(t('dlg.exported', { path: typeof target === 'string' ? target : target.download }), { kind: 'ok' });
  return res;
}

/** → { bytes, mime, duration, frames, container } or null (stopped / failed). */
export async function renderMovie(slides, { res = '1080p', seconds = 5, fps = 30, audio = true, anims = true, useRec = true, format = 'auto', codecs = null } = {}) {
  const d = store.doc;
  const H = RESOLUTIONS[res] || 1080;
  const W = Math.round(H * d.size.w / d.size.h / 2) * 2;
  codecs ||= await pickCodecs(W, H, fps, format);
  if (!codecs) { alertBox(t('md.noWebCodecs'), { kind: 'error' }); return null; }
  const pg = progressBox(t('dlg.exporting'));
  const vChunks = [], aChunks = [];
  let vDesc = null, aDesc = null, err = null;
  const descOf = (meta) => { const x = meta?.decoderConfig?.description; return x ? new Uint8Array(x.buffer ? x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength) : x) : null; };
  try {
    const venc = new VideoEncoder({ output: (c, meta) => { const b = new Uint8Array(c.byteLength); c.copyTo(b); vChunks.push({ type: c.type, timestamp: c.timestamp, duration: c.duration || 0, data: b }); vDesc = descOf(meta) || vDesc; }, error: (e) => { err = e; } });
    venc.configure(codecs.video);
    const est = estimateSeconds(exportDoc(slides, { anims, useRec }), seconds);
    let lastEmit = -1, lastKey = -99, frames = 0, lastT = 0;
    pg.set(0, t('md.preparing'));
    const out = await runShow(slides, { width: W, height: H, fps, seconds, anims, useRec, audio, signal: pg.signal }, async (canvas, T, changed) => {
      if (err) throw err;
      lastT = T;
      // variable frame rate: a picture when it changes, and at least every second
      if (changed || T - lastEmit >= 1 - 1e-6) {
        const key = T - lastKey >= 2;
        if (key) lastKey = T;
        while (venc.encodeQueueSize > 3) await sleep(4);
        const vf = new VideoFrame(canvas, { timestamp: Math.round(T * 1e6) });
        venc.encode(vf, { keyFrame: key });
        vf.close();
        frames++;
        lastEmit = T;
      }
      pg.set(Math.min(0.92, (T / est) * 0.92), t('md.recordingMovie', { time: `${Math.floor(T)}s` }));
    });
    if (pg.signal.aborted) return null;
    await venc.flush();
    venc.close();
    if (err) throw err;
    const duration = Math.max(lastT + 1 / fps, out.duration);
    // sound: the offline mix of media, narrations, soundtrack and built-in sounds
    let audioTrack = null;
    if (audio && codecs.audio && out.audio) {
      pg.set(0.94, t('md.decodingAudio'));
      const aenc = new AudioEncoder({ output: (c, meta) => { const b = new Uint8Array(c.byteLength); c.copyTo(b); aChunks.push({ type: c.type, timestamp: c.timestamp, duration: c.duration || 0, data: b }); aDesc = descOf(meta) || aDesc; }, error: (e) => { err = e; } });
      aenc.configure(codecs.audio);
      const buf = out.audio;
      const total = Math.min(buf.length, Math.ceil(duration * 48000));
      const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
      const N = 4800;
      for (let i = 0; i < total; i += N) {
        const n = Math.min(N, total - i);
        const data = new Float32Array(n * 2);
        data.set(L.subarray(i, i + n), 0); data.set(R.subarray(i, i + n), n);
        const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((i / 48000) * 1e6), data });
        aenc.encode(ad); ad.close();
        while (aenc.encodeQueueSize > 8) await sleep(2);
      }
      await aenc.flush(); aenc.close();
      if (err) throw err;
      audioTrack = aChunks.length ? { sampleRate: 48000, channels: 2, chunks: aChunks } : null;
    }
    pg.set(0.98, t('md.muxing'));
    if (vChunks.length) { const l = vChunks.at(-1); l.duration = Math.max(1, Math.round(duration * 1e6 - l.timestamp)); }
    let bytes;
    if (codecs.container === 'mp4') bytes = muxMP4({ video: { width: W, height: H, avcC: vDesc, chunks: vChunks }, audio: audioTrack ? { ...audioTrack, asc: aDesc } : null });
    else bytes = muxWebM({ video: { codec: codecs.vp8 ? 'V_VP8' : 'V_VP9', width: W, height: H, chunks: vChunks }, audio: audioTrack ? { ...audioTrack, codec: 'A_OPUS', codecPrivate: aDesc && aDesc.length >= 19 ? aDesc : opusHead(2, 48000) } : null, durationMs: duration * 1000 });
    pg.set(1, '');
    return { bytes, mime: codecs.mime, duration, frames, container: codecs.container };
  } catch (e) {
    if (!pg.signal.aborted) alertBox(String(e?.message || e), { kind: 'error' });
    return null;
  } finally { pg.close(); }
}

// ───────── Animated GIF ─────────
export const GIF_SIZES = [240, 320, 480, 640, 800, 960, 1280];
export async function exportGif() {
  const d = store.doc;
  const st = { range: 'all', from: 1, to: d.slides.length, hidden: false, width: 640, fps: 10, loop: 'forever', anims: true, seconds: 3, dither: false };
  const form = h('div', { class: 'dlg-form' }, ...rangeRows(st),
    frow(t('md.gifSize'), select(GIF_SIZES.map((w) => ({ value: String(w), label: `${w} × ${Math.round(w * d.size.h / d.size.w)}` })), String(st.width), (v) => { st.width = Number(v); })),
    frow(t('dlg.fps'), select(['5', '8', '10', '12', '15', '20', '25'].map((v) => ({ value: v, label: v })), String(st.fps), (v) => { st.fps = Number(v); })),
    frow(t('md.gifLoop'), select([{ value: 'forever', label: t('md.loopForever') }, { value: 'once', label: t('md.loopOnce') }, { value: '2', label: t('md.loopTimes', { n: 2 }) }, { value: '3', label: t('md.loopTimes', { n: 3 }) }, { value: '5', label: t('md.loopTimes', { n: 5 }) }], st.loop, (v) => { st.loop = v; })),
    frow(t('dlg.secondsPerSlide'), numField(st.seconds, { min: 0.5, max: 60, step: 0.5, decimals: 1, unit: 's', onChange: (v) => { st.seconds = v; } })),
    frow('', check(t('md.includeAnims'), st.anims, (v) => { st.anims = v; })),
    frow('', check(t('md.dither'), st.dither, (v) => { st.dither = v; })));
  const r = await openDialog({ id: 'export-gif', title: t('cmd.exportGif'), icon: 'gif', size: 'm', body: form, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.export'), primary: true, icon: 'export', action: () => ({ ...st }) }] }).result;
  if (!r) return;
  const slides = pickSlides(r);
  if (!slides.length) return;
  const target = await P.pickSavePath(`${safe(d.title)}.gif`, [{ name: 'GIF', extensions: ['gif'] }]);
  if (!target) return;
  const bytes = await renderGif(slides, r);
  if (!bytes) return;
  await P.writeFile(target, bytes, 'image/gif');
  toast(t('dlg.exported', { path: typeof target === 'string' ? target : target.download }), { kind: 'ok' });
  return bytes;
}

export async function renderGif(slides, { width = 640, fps = 10, loop = 'forever', anims = true, seconds = 3, dither = false, useRec = true } = {}) {
  const d = store.doc;
  const W = Math.round(width / 2) * 2, H = Math.round(W * d.size.h / d.size.w / 2) * 2;
  const pg = progressBox(t('dlg.exporting'));
  let worker = null;
  try {
    pg.set(0, t('md.preparing'));
    worker = new Worker(new URL('./gifWorker.js', import.meta.url), { type: 'module' });
    let total = 0;
    const done = new Promise((res, rej) => {
      worker.onmessage = (ev) => {
        const m = ev.data;
        if (m.type === 'progress') pg.set(0.6 + 0.4 * (m.done / Math.max(1, total)), t('md.encodingGif', { n: m.done, total }));
        else if (m.type === 'done') res(new Uint8Array(m.bytes));
        else if (m.type === 'error') rej(new Error(m.message));
      };
      worker.onerror = (e) => rej(new Error(e.message || 'GIF worker failed'));
    });
    const loopVal = loop === 'forever' ? 0 : loop === 'once' ? null : Math.max(1, Number(loop) - 1);
    worker.postMessage({ type: 'start', width: W, height: H, loop: loopVal, dither });
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d', { willReadFrequently: true });
    const cs = 100 / fps;
    let pending = null, acc = 0;
    const send = () => {
      if (!pending) return;
      const delay = Math.round(acc + pending.delay) - Math.round(acc);
      acc += pending.delay;
      worker.postMessage({ type: 'frame', rgba: pending.rgba.buffer, delay }, [pending.rgba.buffer]);
      total++;
      pending = null;
    };
    const est = estimateSeconds(exportDoc(slides, { anims, useRec }), seconds);
    await runShow(slides, { width: W, height: H, fps, seconds, anims, useRec, audio: false, signal: pg.signal }, async (canvas, T, changed) => {
      if (pending && !changed) { pending.delay += cs; return; }
      g.drawImage(canvas, 0, 0, W, H);
      const px = g.getImageData(0, 0, W, H).data;
      const key = frameKey(px);
      if (pending && key === pending.key) { pending.delay += cs; return; }
      send();
      pending = { rgba: new Uint8Array(px.buffer.slice(0)), delay: cs, key };
      pg.set(Math.min(0.6, (T / est) * 0.6), t('dlg.rendering', { n: Math.floor(T * fps) + 1, total: Math.ceil(est * fps) }));
    });
    if (pg.signal.aborted) return null;
    send();
    worker.postMessage({ type: 'finish' });
    const bytes = await done;
    pg.set(1, '');
    return bytes;
  } catch (e) {
    if (!pg.signal.aborted) alertBox(String(e?.message || e), { kind: 'error' });
    return null;
  } finally {
    worker?.terminate();
    pg.close();
  }
}

/** Cheap identity of a frame (sampled FNV hash). */
function frameKey(px) {
  let h1 = 2166136261;
  const step = Math.max(4, ((px.length / 4 / 6000) | 0) * 4);
  for (let i = 0; i < px.length; i += step) { h1 ^= px[i] | (px[i + 1] << 8) | (px[i + 2] << 16); h1 = Math.imul(h1, 16777619); }
  return `${h1}`;
}

// ───────── Images (Keynote: Export › Images) ─────────
export async function exportImageSequence() {
  const d = store.doc;
  const st = { range: 'all', from: 1, to: d.slides.length, hidden: false, format: 'png', scale: 1, builds: false, quality: 90 };
  const form = h('div', { class: 'dlg-form' }, ...rangeRows(st),
    frow(t('md.imageFormat'), select([{ value: 'png', label: 'PNG' }, { value: 'jpeg', label: 'JPEG' }], 'png', (v) => { st.format = v; })),
    frow(t('dlg.scaleFactor'), select([0.5, 1, 1.5, 2, 3].map((v) => ({ value: String(v), label: `${v}× (${Math.round(d.size.w * v)}×${Math.round(d.size.h * v)})` })), '1', (v) => { st.scale = Number(v); })),
    frow(t('dlg.quality'), numField(90, { min: 10, max: 100, unit: '%', onChange: (v) => { st.quality = v; } })),
    frow('', check(t('md.eachBuild'), false, (v) => { st.builds = v; })),
    h('div', { class: 'dlg-hint', text: t('md.imagesHint') }));
  const r = await openDialog({ id: 'export-images', title: t('cmd.exportImageSeq'), icon: 'imageSeq', size: 'm', body: form, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.export'), primary: true, icon: 'export', action: () => ({ ...st }) }] }).result;
  if (!r) return;
  const slides = pickSlides(r);
  if (!slides.length) return;
  let dir = null;
  if (P.isDesktop) { dir = await P.pickFolder(); if (!dir) return; }
  const files = await renderImageSequence(slides, r, dir);
  if (!files) return;
  if (!dir) {
    if (files.length === 1) await P.writeFile({ download: files[0].name }, files[0].data, `image/${r.format}`);
    else await P.writeFile({ download: `${safe(d.title)}-images.zip` }, zipStore(files), 'application/zip');
  }
  toast(t('dlg.exported', { path: dir || `${files.length}` }), { kind: 'ok' });
  return files;
}

export async function renderImageSequence(slides, { format = 'png', scale = 1, builds = false, quality = 90 } = {}, dir = null) {
  const d = store.doc;
  const ext = format === 'png' ? 'png' : 'jpg';
  const mime = format === 'png' ? 'image/png' : 'image/jpeg';
  const jobs = [];
  for (const s of slides) {
    const n = builds ? buildStepCount(s) : 1;
    for (let i = 0; i < n; i++) jobs.push({ slide: s, step: builds ? i : Infinity, stage: builds && n > 1 ? i + 1 : null });
  }
  const pg = progressBox(t('dlg.exporting'));
  const out = [];
  try {
    for (let j = 0; j < jobs.length; j++) {
      if (pg.signal.aborted) return null;
      const { slide, step, stage } = jobs[j];
      pg.set(j / jobs.length, t('dlg.rendering', { n: j + 1, total: jobs.length }));
      const shown = step === Infinity ? slide : slideAtStep(slide, step);
      const bytes = await slideToPng(shown, d, (id) => store.media.get(id), Math.round(d.size.w * scale), mime, quality / 100);
      const num = String(d.slides.indexOf(slide) + 1).padStart(3, '0');
      const name = `${safe(d.title)}.${num}${stage ? `-${String(stage).padStart(2, '0')}` : ''}.${ext}`;
      if (dir) await P.writeFile(P.joinPath(dir, name), bytes);
      else out.push({ name, data: bytes });
    }
    pg.set(1, '');
    return dir ? jobs.map(() => null) : out;
  } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return null; } finally { pg.close(); }
}
