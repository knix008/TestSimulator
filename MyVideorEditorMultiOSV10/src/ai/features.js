// The AI features of the editor, wired to the app (app.js creates this with its API):
//
//  - Automatic captions: the selected clip's sound, or the whole mix, through the speech recognition
//    model of the offline AI pack (or a connected server's /v1/audio/transcriptions), turned into
//    caption cues (ai/cues.js) and added as one undo step.
//  - Background removal: masks of a video or picture clip made by the cut-out model, cached by media
//    and range (memory and the AI cache), applied by the compositor (render/mask.js).
//  - With a connected AI server (Settings › AI): translate captions, write a script for the captions
//    from a topic, suggest a title.
//
// The AI pack is downloaded on first use, after the user agrees to its size (ai/pack.js).
import { addCaptions, captionCues } from '../domain/captions.js';
import { clipEnd, mediaOf } from '../domain/project.js';
import { mixProject } from '../media/audio.js';
import { openFrameReader } from '../media/frames.js';
import { encodeWav } from '../export/wav.js';
import { maskKey, masks, maskSize, maskTimes, MASK_FPS, MASK_SIDE, packMasks, unpackMasks } from '../render/mask.js';
import { cuesFromChunks, splitAtSilence } from './cues.js';
import { CUTOUT_MODEL, installPack, missingBytes, packStatus, runTask, speechModel } from './pack.js';
import { chat, PROVIDERS, readScript, readTitles, scriptPrompt, titlePrompt, transcribeOnServer, translateCues } from './providers.js';
import { send } from './transport.js';
import { store } from './store.js';
import { formatBytes } from '../popup-ai.js';

const RATE = 16000;
const aborted = () => Object.assign(new Error('cancelled'), { name: 'AbortError' });
const isAbort = (error) => error?.name === 'AbortError' || /cancelled|aborted/i.test(String(error?.message ?? ''));

/**
 * `app`: the app's API (t, project, apply, notify, showError, popups, library, settings, time, ask,
 * dropPayload, preview, selection). `extra`: { captionsFromScript(script), renderInspector() }.
 */
export function createAi(app, extra = {}) {
  const t = app.t;
  let abort = null;
  let run = 0;
  /** Mask work by key: { done, total } while it runs. */
  const working = new Map();
  /** Media whose masks were looked for in the cache this session (found or not). */
  const looked = new Set();
  const failed = new Set();

  app.popups.on('ai-cancel', () => abort?.abort());
  app.popups.on('ai-download', (data) => downloadFromSettings(data?.size));
  app.popups.on('ai-remove', () => removeFromSettings());
  masks.onChange(() => app.preview?.refresh());

  const ai = () => app.settings().ai;
  const connection = () => { const s = ai(); return { id: s.provider, config: s.providers[s.provider] }; };
  const serverLabel = () => { const { id, config } = connection(); return `${t(`ai.provider.${id}`)} — ${config.url}`; };
  const lang = () => (app.language?.() === 'en' ? 'en' : 'ko');

  // ───────────────────────── progress popup with cancel

  async function withProgress({ title, icon = 'sparkles', text = '' }, task) {
    abort?.abort();
    const controller = new AbortController();
    abort = controller;
    const id = ++run;
    app.popups.open('ai', { mode: 'progress', title, icon, text, run: id }).then((result) => { if (result?.cancelled) controller.abort(); });
    const post = (message) => app.popups.post('ai', { type: 'ai-progress', run: id, ...message });
    try {
      return await task({ signal: controller.signal, post });
    } finally {
      if (abort === controller) abort = null;
      app.popups.close('ai');
    }
  }

  /** Makes sure the pack parts are here: asks (with the size) and downloads. false when the user says no. */
  async function ensurePack(parts, purpose) {
    const status = await packStatus();
    const missing = missingBytes(status, parts);
    if (!missing) return true;
    const choice = await app.ask({
      icon: 'download', title: t('ai.downloadTitle'), message: t('ai.downloadMessage', { purpose, size: formatBytes(missing) }),
      buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'download', label: t('ai.download'), icon: 'download', primary: true }],
    });
    if (choice !== 'download') return false;
    await download(parts);
    return true;
  }

  async function download(parts) {
    const t0 = performance.now();
    await withProgress({ title: t('ai.downloading'), icon: 'download', text: t('ai.downloadingStart') }, ({ signal, post }) => installPack(parts, {
      signal, onProgress: (m) => post({ text: t('ai.downloadingFile', { file: m.file }), done: m.done, total: m.total, bytes: true }),
    }));
    const status = await packStatus();
    app.notify('success', t('ai.downloaded', { size: formatBytes(status.bytes), seconds: Math.round((performance.now() - t0) / 1000) }));
    app.popups.post('settings', { type: 'ai-status', status });
    return status;
  }

  async function downloadFromSettings(size) {
    try {
      await download({ speech: size ?? ai().speechSize, cutout: true });
    } catch (error) {
      app.popups.post('settings', { type: 'ai-status', status: null });
      if (!isAbort(error)) app.showError('ai.error', error);
    }
  }

  async function removeFromSettings() {
    const status = await packStatus();
    const choice = await app.ask({
      icon: 'trash', title: t('ai.removeTitle'), message: t('ai.removeMessage', { size: formatBytes(status.bytes) }),
      buttons: [{ id: 'cancel', label: t('confirm.cancel'), primary: true }, { id: 'remove', label: t('ai.remove'), icon: 'trash', danger: true }],
    });
    if (choice === 'remove') {
      const { removePack } = await import('./pack.js');
      await removePack();
      app.notify('info', t('ai.removed'));
    }
    app.popups.post('settings', { type: 'ai-status', status: await packStatus() });
  }

  // ───────────────────────── automatic captions

  /** The clip whose sound can be transcribed (the selected video or audio clip). */
  function soundClip() {
    const p = app.project();
    if (!p) return null;
    const clip = [...app.selection].map((id) => p.clips.find((c) => c.id === id)).find((c) => c && (c.type === 'audio' || c.type === 'video'));
    return clip && mediaOf(p, clip)?.hasAudio !== false ? clip : null;
  }

  /** 16 kHz mono sound of a clip (alone, at its speed) or the whole mix; { audio, from, duration }. */
  async function soundOf(source, clip, { signal, post }) {
    const p = app.project();
    let project = p;
    let range = null;
    if (source === 'clip' && clip) {
      project = { ...p, tracks: p.tracks.map((tr) => ({ ...tr, muted: false })), clips: [{ ...clip, muted: false, volume: 1, audioFadeIn: 0, audioFadeOut: 0 }] };
      range = { from: clip.start, to: clipEnd(clip) };
    }
    post({ text: t('ai.stageSound'), done: 0, total: 0 });
    const buffer = await mixProject(project, app.library, { rate: RATE, range, signal });
    if (!buffer) throw Object.assign(new Error(t('ai.noSound')), { code: 'ai.noSound' });
    const left = buffer.getChannelData(0);
    const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
    const audio = new Float32Array(left.length);
    for (let i = 0; i < audio.length; i += 1) audio[i] = (left[i] + right[i]) / 2;
    return { audio, buffer, from: range?.from ?? 0, duration: buffer.duration };
  }

  async function captions() {
    const p = app.project();
    if (!p) return;
    const clip = soundClip();
    const s = ai();
    const engine = s.speechEngine === 'server' && s.provider === 'compatible' ? 'server' : 'local';
    const status = await packStatus();
    const choice = await app.popups.open('ai', {
      mode: 'captions', clip: clip ? (clip.name || mediaOf(p, clip)?.name || t(`clip.${clip.type}`)) : '', language: 'auto', engine,
      size: s.speechSize, installed: status.runtime && status.speech[s.speechSize], download: missingBytes(status, { speech: s.speechSize }), serverModel: s.serverSpeechModel,
    });
    if (!choice?.source) return;
    if (engine === 'local' && !await ensurePack({ speech: s.speechSize, cutout: false }, t('ai.purposeCaptions'))) return;
    const language = choice.language === 'auto' ? '' : choice.language;
    try {
      const t0 = performance.now();
      const cues = await withProgress({ title: t('ai.captionsTitle'), icon: 'aiCaptions' }, async ({ signal, post }) => {
        const sound = await soundOf(choice.source, clip, { signal, post });
        if (signal.aborted) throw aborted();
        let chunks;
        if (engine === 'server') {
          post({ text: t('ai.stageServer'), done: 0, total: 0 });
          const wav = encodeWav([sound.audio], RATE);
          chunks = await transcribeOnServer(s.providers.compatible, wav, { language, duration: sound.duration, model: s.serverSpeechModel }, (request) => send(request, { signal, timeout: 1800 }));
        } else {
          const pieces = splitAtSilence(sound.audio, RATE);
          post({ text: t('ai.stageListen'), done: 0, total: pieces.length });
          const result = await runTask('transcribe', { audio: sound.audio, rate: RATE, language, model: speechModel(s.speechSize), pieces }, {
            signal,
            onProgress: (m) => { if (m.stage === 'transcribe') post({ text: t('ai.stageListen'), done: m.done, total: m.total }); else if (m.total) post({ text: t('ai.stageLoad'), done: 0, total: 0 }); },
          });
          chunks = result.chunks;
        }
        return cuesFromChunks(chunks, { offset: sound.from, end: sound.duration });
      });
      if (!cues.length) { app.notify('info', t('ai.noSpeech')); return; }
      app.apply('op.autoCaptions', (proj) => addCaptions(proj, cues, { name: t('ai.captionsTrack') }));
      app.notify('success', t('ai.captionsDone', { count: cues.length, seconds: Math.round((performance.now() - t0) / 1000) }));
      lastRun.captions = { cues: cues.length, ms: Math.round(performance.now() - t0) };
    } catch (error) {
      if (isAbort(error)) app.notify('info', t('ai.cancelled'));
      else app.showError('ai.error', error);
    }
  }

  // ───────────────────────── AI server features

  function needConnection() {
    const { id, config } = connection();
    if (PROVIDERS[id].key === 'required' && !config.key) return t('ai.needKey');
    if (!config.model) return t('ai.needModel');
    return '';
  }

  /** Points to Settings › AI when the connection is not set up; true when it is. */
  async function connectionReady() {
    const missing = needConnection();
    if (!missing) return true;
    const choice = await app.ask({ icon: 'server', title: t('ai.connectTitle'), message: missing, buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'settings', label: t('ai.openSettings'), icon: 'gear', primary: true }] });
    if (choice === 'settings') app.popups.open('settings', { tab: 'ai' });
    return false;
  }

  const askServer = (signal) => (request) => { const { id, config } = connection(); return chat(id, config, request, (r) => send(r, { signal, timeout: 600 })); };

  async function translate() {
    const p = app.project();
    const cues = p ? captionCues(p) : [];
    if (!cues.length) { app.notify('info', t('ai.noCaptions')); return; }
    if (!await connectionReady()) return;
    const choice = await app.popups.open('ai', { mode: 'translate', count: cues.length, target: /[가-힣]/.test(cues.map((c) => c.text).join(' ')) ? 'en' : 'ko', server: serverLabel(), model: connection().config.model });
    if (!choice?.target) return;
    try {
      const done = await withProgress({ title: t('ai.translateTitle'), icon: 'aiTranslate' }, ({ signal, post }) => {
        post({ text: t('ai.stageServer'), done: 0, total: cues.length });
        return translateCues(cues.map((c) => ({ start: c.start, end: c.end, text: c.text, id: c.clip.id })), choice.target, askServer(signal), {
          signal, onProgress: (n, total) => post({ text: t('ai.stageServer'), done: n, total }),
        });
      });
      if (choice.mode === 'replace') {
        app.apply('op.translateCaptions', (proj) => { for (const cue of done) { const c = proj.clips.find((x) => x.id === cue.id); if (c?.text) { c.text.content = cue.text; c.name = cue.text.split('\n')[0].slice(0, 40); } } });
      } else {
        app.apply('op.translateCaptions', (proj) => addCaptions(proj, done.map(({ start, end, text }) => ({ start, end, text })), { name: `${t('captions.track')} (${t(`ai.lang.${choice.target}`)})` }));
      }
      app.notify('success', t('ai.translated', { count: done.length }));
    } catch (error) {
      if (isAbort(error)) app.notify('info', t('ai.cancelled'));
      else app.showError('ai.error', error);
    }
  }

  async function script() {
    if (!await connectionReady()) return;
    const choice = await app.popups.open('ai', { mode: 'script', language: lang(), server: serverLabel(), model: connection().config.model });
    if (!choice?.topic?.trim()) return;
    try {
      const text = await withProgress({ title: t('ai.scriptTitle'), icon: 'aiScript', text: t('ai.stageServer') }, ({ signal }) => askServer(signal)(scriptPrompt(choice.topic.trim(), { language: choice.language, length: choice.length })).then(readScript));
      if (!text) { app.notify('error', t('ai.emptyAnswer')); return; }
      // The script goes into "Captions from script" (where the user checks it and places the captions).
      await extra.captionsFromScript?.(text);
    } catch (error) {
      if (isAbort(error)) app.notify('info', t('ai.cancelled'));
      else app.showError('ai.error', error);
    }
  }

  async function title() {
    if (!await connectionReady()) return;
    const choice = await app.popups.open('ai', { mode: 'title', language: lang(), server: serverLabel(), model: connection().config.model });
    if (!choice?.language) return;
    const p = app.project();
    try {
      const said = p ? captionCues(p).map((c) => c.text.replace(/\n/g, ' ')).join(' ') : '';
      const titles = await withProgress({ title: t('ai.titleTitle'), icon: 'aiTitle', text: t('ai.stageServer') }, ({ signal }) => askServer(signal)(titlePrompt({ name: p?.name ?? '', captions: said, topic: choice.topic?.trim() ?? '' }, choice.language)).then(readTitles));
      if (!titles.length) { app.notify('error', t('ai.emptyAnswer')); return; }
      const pick = await app.popups.open('ai', { mode: 'titles', titles });
      if (!pick?.title) return;
      app.dropPayload({ kind: 'text', id: 'plain', content: pick.title }, { at: app.time() });
    } catch (error) {
      if (isAbort(error)) app.notify('info', t('ai.cancelled'));
      else app.showError('ai.error', error);
    }
  }

  // ───────────────────────── background removal

  /** The range of a clip's source to analyse: [in, out] of a video, 0 for a picture. */
  const rangeOf = (clip) => (clip.type === 'image' ? { from: 0, to: 0 } : { from: Math.max(0, Math.min(clip.in, clip.out)), to: Math.max(clip.in, clip.out) });
  const keyOf = (clip) => { const r = rangeOf(clip); return maskKey(clip.mediaId, r.from, r.to); };

  /** A cached set for the media that covers the clip's range (made for this or a longer range). */
  async function cachedMasks(clip) {
    const want = rangeOf(clip);
    const prefix = `mask:v1:${clip.mediaId}:`;
    const entries = (await store.list().catch(() => [])).filter((e) => e.key.startsWith(prefix));
    const fits = entries.map((e) => {
      const [, , , span, fps, side] = e.key.split(':');
      const [from, to] = span.split('-').map(Number);
      return { key: e.key, from, to, fps: Number(fps), side: Number(side) };
    }).filter((e) => e.from <= want.from + 0.05 && e.to >= want.to - 0.05).sort((a, b) => (a.to - a.from) - (b.to - b.from));
    for (const fit of fits) {
      const bytes = await store.get(fit.key);
      const set = bytes && unpackMasks(bytes);
      if (set) return { key: fit.key, set: { ...set, mediaId: clip.mediaId } };
    }
    return null;
  }

  /** Picture of a media item at source time `seconds` drawn into `ctx` (width × height). */
  async function framePainter(media, url) {
    if (media.kind === 'image') {
      const bitmap = await createImageBitmap(await (await fetch(url)).blob());
      return { width: bitmap.width, height: bitmap.height, draw: async (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h), close: () => bitmap.close() };
    }
    const reader = await openFrameReader(url).catch(() => null);
    if (reader) {
      const first = await reader.frameAt(0);
      return {
        width: first.displayWidth, height: first.displayHeight,
        draw: async (ctx, w, h, seconds) => ctx.drawImage(await reader.frameAt(seconds), 0, 0, w, h),
        close: () => reader.close(),
      };
    }
    // No demuxer for it: a video element, seeked.
    const video = Object.assign(document.createElement('video'), { muted: true, preload: 'auto', crossOrigin: 'anonymous', src: url });
    await new Promise((resolve, reject) => { video.onloadeddata = resolve; video.onerror = () => reject(new Error(t('ai.cannotRead'))); });
    const seek = (s) => new Promise((resolve) => { video.onseeked = resolve; video.currentTime = s; });
    return { width: video.videoWidth, height: video.videoHeight, draw: async (ctx, w, h, seconds) => { await seek(seconds); ctx.drawImage(video, 0, 0, w, h); }, close: () => video.removeAttribute('src') };
  }

  /** Makes the masks of a clip's media over its range, with progress; stores them. */
  async function analyse(clip, { signal, post }) {
    const p = app.project();
    const media = mediaOf(p, clip);
    const url = media && await app.library.url(media);
    if (!url) throw new Error(t('ai.cannotRead'));
    const key = keyOf(clip);
    const range = rangeOf(clip);
    post({ text: t('ai.stageLoad'), done: 0, total: 0 });
    const painter = await framePainter(media, url);
    try {
      const size = maskSize(painter.width, painter.height, MASK_SIDE);
      const canvas = new OffscreenCanvas(size.width, size.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const times = media.kind === 'image' ? [0] : maskTimes(range.from, Math.min(range.to, media.duration || range.to), MASK_FPS);
      const frames = [];
      working.set(key, { done: 0, total: times.length });
      extra.renderInspector?.();
      for (let i = 0; i < times.length; i += 1) {
        if (signal.aborted) throw aborted();
        await painter.draw(ctx, size.width, size.height, times[i]);
        const rgba = ctx.getImageData(0, 0, size.width, size.height).data;
        const out = await runTask('segment', { rgba, width: size.width, height: size.height, model: CUTOUT_MODEL }, { signal, transfer: [rgba.buffer] });
        frames.push(out.alpha);
        working.set(key, { done: i + 1, total: times.length });
        post({ text: t('ai.stageCutout'), done: i + 1, total: times.length });
      }
      const set = { mediaId: clip.mediaId, kind: media.kind === 'image' ? 'image' : 'video', width: size.width, height: size.height, fps: media.kind === 'image' ? 0 : MASK_FPS, start: times[0], end: times[times.length - 1], frames };
      await store.put(key, packMasks(set));
      masks.add(key, set);
      return set;
    } finally {
      working.delete(key);
      painter.close?.();
      extra.renderInspector?.();
    }
  }

  /** The masks of a clip: in memory, from the cache, or made now (with progress). */
  async function ensureMasks(clip, { make = true } = {}) {
    const key = keyOf(clip);
    if (masks.has(key)) return true;
    const cached = await cachedMasks(clip);
    if (cached) { masks.add(cached.key, cached.set); return true; }
    if (!make) return false;
    if (!await ensurePack({ speech: null, cutout: true }, t('ai.purposeCutout'))) return false;
    const t0 = performance.now();
    const set = await withProgress({ title: t('ai.cutoutTitle'), icon: 'aiCutout' }, (progress) => analyse(clip, progress));
    lastRun.cutout = { frames: set.frames.length, ms: Math.round(performance.now() - t0), width: set.width, height: set.height };
    app.notify('success', t('ai.cutoutDone', { frames: set.frames.length, seconds: Math.round((performance.now() - t0) / 1000) }));
    return true;
  }

  /** The inspector's toggle: turning it on analyses first (cancel leaves the clip as it was). */
  async function toggleRemoveBg(on, clips = null) {
    const p = app.project();
    const list = (clips ?? [...app.selection].map((id) => p?.clips.find((c) => c.id === id))).filter((c) => c && (c.type === 'video' || c.type === 'image'));
    if (!list.length) return;
    if (on) {
      try {
        for (const clip of list) if (!await ensureMasks(clip)) { extra.renderInspector?.(); return; }
      } catch (error) {
        extra.renderInspector?.();
        if (isAbort(error)) { app.notify('info', t('ai.cancelled')); return; }
        app.showError('ai.error', error);
        return;
      }
    }
    const ids = new Set(list.map((c) => c.id));
    app.apply('op.removeBg', (proj) => { for (const c of proj.clips) if (ids.has(c.id)) c.removeBg = on; });
  }

  /**
   * After a project opens or changes: the masks of clips that remove their background are loaded from
   * the cache, or made again when they are missing (when the AI pack is here; else the user is told).
   */
  let syncing = false;
  async function syncMasks() {
    const p = app.project();
    if (!p || syncing) return;
    const todo = p.clips.filter((c) => c.removeBg && c.mediaId && !masks.has(keyOf(c)) && !working.has(keyOf(c)) && !looked.has(keyOf(c)) && !failed.has(keyOf(c)));
    if (!todo.length) return;
    syncing = true;
    try {
      const missing = [];
      for (const clip of todo) {
        looked.add(keyOf(clip));
        if (!await ensureMasks(clip, { make: false })) missing.push(clip);
      }
      if (!missing.length) return;
      const status = await packStatus();
      if (!status.runtime || !status.cutout) { app.notify('info', t('ai.masksMissing', { count: missing.length })); return; }
      for (const clip of missing) {
        try { await ensureMasks(clip); } catch (error) { failed.add(keyOf(clip)); if (!isAbort(error)) app.showError('ai.error', error); else break; }
      }
    } finally {
      syncing = false;
    }
  }

  /** What the inspector shows for a clip: 'ready', 'working' (with done/total), 'missing'. */
  function maskStatus(clip) {
    const key = keyOf(clip);
    if (working.has(key)) return { state: 'working', ...working.get(key) };
    if (masks.has(key) || masks.find(clip.mediaId, rangeOf(clip).from)) return { state: 'ready' };
    return { state: 'missing' };
  }

  /** Makes the masks of the selected clip again (after a trim past the analysed part). */
  async function reanalyse(clip) {
    looked.delete(keyOf(clip));
    failed.delete(keyOf(clip));
    try { await ensureMasks(clip); } catch (error) { if (!isAbort(error)) app.showError('ai.error', error); else app.notify('info', t('ai.cancelled')); }
  }

  const lastRun = {};
  /** One question to the connected AI with a progress popup; null when it was stopped or there is no connection. */
  async function answer(prompt, { title, icon = 'sparkles', read = (x) => x }) {
    if (!await connectionReady()) return null;
    try { return await withProgress({ title, icon, text: t('ai.stageServer') }, ({ signal }) => askServer(signal)(prompt).then(read)); } catch (error) {
      if (isAbort(error)) app.notify('info', t('ai.cancelled')); else app.showError('ai.error', error);
      return null;
    }
  }

  return { answer, captions, translate, script, title, toggleRemoveBg, syncMasks, maskStatus, reanalyse, ensurePack, withProgress, framePainter, soundClip, lastRun, packStatus };
}
