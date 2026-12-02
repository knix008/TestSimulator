// Main-window side of read aloud (package tts): turning narration on (the model is downloaded
// automatically when missing, with a progress popup), the download popup, Play Notes in the
// notes pane, previews, narration recordings for the slides and the movie with narration.
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { openDialog, confirmBox, alertBox, toast, progressBox } from '../editor/dialogs.js';
import { h, select, numField, check } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import * as P from '../io/platform.js';
import { ttsSettings, setTts, resolveEngine, synthClip, hasSystemVoices } from './tts.js';
import { findModel, download as downloadModelFiles } from './modelStore.js';
import { fmtSize, modelBytes, speakerLabel, DEFAULT_MODEL } from './catalog.js';
import { planSlide, narrationTiming } from './text.js';
import { mixTimeline, encodeWav, normalize } from './wav.js';
import { ClipPlayer } from './player.js';
import { highlightNotes } from './highlight.js';

// ── downloads ──
const running = new Map();   // model id → Promise

/** "1:05" */
const mmss = (s) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** Download a model with the progress popup (percentage, size, speed, time left, Cancel). → true when installed. */
export function downloadWithProgress(id) {
  if (running.has(id)) return running.get(id);
  const m = findModel(id);
  const ctl = new AbortController();
  const body = h('div', { class: 'tts-dl' },
    h('div', { class: 'dlg-msg tts-dl-name', text: t('tts.downloading', { name: m.label }) }),
    h('div', { class: 'dlg-hint tts-dl-file', text: '…' }),
    h('div', { class: 'progress-track', style: 'margin-top:8px' }, h('div', { class: 'progress-fill tts-dl-fill', style: 'width:0%' })),
    h('div', { class: 'tts-dl-row', style: 'display:flex;justify-content:space-between;margin-top:6px;gap:8px' },
      h('span', { class: 'dlg-hint tts-dl-bytes', text: `0 / ${fmtSize(modelBytes(m))}` }),
      h('span', { class: 'dlg-hint tts-dl-speed', text: '' }),
      h('span', { class: 'tts-dl-pct', style: 'font-weight:700', text: '0%' })));
  const ctx = openDialog({ id: 'tts-download', title: t('tts.downloadTitle'), icon: 'ttsDownload', size: 's', body, closeValue: 'cancel',
    buttons: [{ label: t('btn.cancel'), icon: 'stop', value: 'cancel' }] });
  ctx.result.then((v) => { if (v === 'cancel') ctl.abort(); });
  const q = (sel) => body.querySelector(sel);
  const p = (async () => {
    try {
      await downloadModelFiles(id, {
        signal: ctl.signal,
        onProgress: (e) => {
          const frac = e.total ? e.received / e.total : 0;
          q('.tts-dl-fill').style.width = `${(frac * 100).toFixed(1)}%`;
          q('.tts-dl-pct').textContent = `${Math.floor(frac * 100)}%`;
          q('.tts-dl-bytes').textContent = `${fmtSize(e.received)} / ${fmtSize(e.total)}`;
          q('.tts-dl-file').textContent = e.phase === 'verify' ? t('tts.verifying', { file: e.file }) : e.phase === 'done' ? t('tts.downloaded') : `${e.file} (${e.fileIndex + 1}/${e.fileCount})`;
          q('.tts-dl-speed').textContent = e.speed > 0 ? `${fmtSize(e.speed)}/s · ${t('tts.left', { time: mmss((e.total - e.received) / e.speed) })}` : '';
          body.dataset.pct = String(Math.floor(frac * 100));
        },
      });
      ctx.close('done');
      toast(t('tts.installed', { name: m.label }), { kind: 'ok' });
      return true;
    } catch (e) {
      ctx.close('error');
      if (e?.canceled) toast(t('tts.downloadCanceled'));
      else alertBox(t('tts.downloadFailed'), { kind: 'error', detail: String(e?.message || e) });
      return false;
    } finally { running.delete(id); }
  })();
  running.set(id, p);
  return p;
}

/**
 * Make sure the chosen engine can speak: Supertonic without its model downloads it now
 * (Settings › Read Aloud › download automatically) or asks. → 'supertonic' | 'system' | 'stub' | 'none'.
 */
export async function ensureVoice({ interactive = true } = {}) {
  const s = ttsSettings();
  const e = await resolveEngine(s);
  if (!e.fallback) return e.engine;
  if (!interactive) return e.engine;
  const m = findModel(s.model) || findModel(DEFAULT_MODEL);
  let go = s.autoDownload;
  if (!go) {
    go = await confirmBox(t('tts.needModel', { name: m.label, size: fmtSize(modelBytes(m)) }), { kind: 'info', title: t('tts.title'),
      buttons: [{ label: t('tts.useSystem'), value: false, icon: 'proofRead' }, { label: t('tts.download'), primary: true, value: true, icon: 'ttsDownload' }] });
  }
  if (go && await downloadWithProgress(m.id)) return 'supertonic';
  if (hasSystemVoices()) { toast(t('tts.usingSystem'), { kind: 'warn', ms: 5000 }); return 'system'; }
  toast(t('tts.noVoice'), { kind: 'error', ms: 5000 });
  return 'none';
}

/** Slide Show › Narrate with TTS (on / off). */
export async function toggleNarration(on = !ttsSettings().on) {
  setTts({ on });
  if (on) await ensureVoice();
  // a running show follows
  const { sendShowCommand } = await import('../show/launch.js');
  sendShowCommand({ cmd: 'tts', on });
  toast(t(on ? 'tts.narrationOn' : 'tts.narrationOff'));
}

/** From Beginning / Current Slide with narration. */
export async function playWithNarration(fromCurrent = false) {
  setTts({ on: true });
  await ensureVoice();
  const { startShow } = await import('../show/launch.js');
  startShow({ from: fromCurrent ? store.slideIndex : 0 });
}

/**
 * Slide Show › Record Slide Show with Narration (live): the show starts with narration and is
 * recorded with the narration track. Web: this tab is captured first (the click's permission),
 * desktop: the audience window asks for the screen to record.
 */
export async function recordLiveShow() {
  if (!store.doc) return;
  let video = null;
  if (!P.isDesktop) {
    try {
      video = typeof window.__msmTtsCaptureStream === 'function' ? await window.__msmTtsCaptureStream()
        : await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30, displaySurface: 'browser' }, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include' });
    } catch (e) { alertBox(t('tts.recordFailed'), { kind: 'error', detail: String(e?.message || e) }); return; }
  }
  setTts({ on: true });
  await ensureVoice();
  const launch = await import('../show/launch.js');
  await launch.startShow({ from: 0 });
  if (video) {
    const eng = launch.activeEngine();
    const { startLiveRecording } = await import('./liveRecord.js');
    if (eng) await startLiveRecording(eng, { video });
    else video.getTracks().forEach((x) => x.stop());
  } else setTimeout(() => launch.sendShowCommand({ cmd: 'ttsRecord', on: true }), 1500);
}

// ── Play Notes (notes pane / Notes Page) ──
let notesPlay = null;   // { token, player, btn }

export const notesPlaying = () => !!notesPlay;
export function stopNotes() {
  const n = notesPlay;
  notesPlay = null;
  if (!n) return;
  n.player.destroy();
  highlightNotes(n.root, null);
  n.onState?.(false);
}

/** Read the current slide's notes aloud with the sentence highlighted in `root` (the notes editor). */
export async function playNotes({ root = document.getElementById('notes-editor'), onState } = {}) {
  if (notesPlay) { stopNotes(); return false; }
  const slide = store.slide;
  if (!slide) return false;
  const s = ttsSettings();
  const plan = planSlide(slide, { source: 'notes', steps: 1, lang: s.lang, fallbackLang: s.fallbackLang });
  if (plan.empty) { toast(t('tts.noNotes')); return false; }
  const engine = await ensureVoice();
  const info = await resolveEngine(s);
  const player = new ClipPlayer({ volume: s.volume, pitch: s.pitch, rate: s.speed, sysVoice: s.sysVoice });
  const me = { player, root, onState };
  notesPlay = me;
  onState?.(true);
  try {
    const items = plan.groups[0].items;
    items.forEach((it, i) => synthClip(it.speak, it.lang, s, 60 - i, info).catch(() => {}));
    for (let i = 0; i < items.length && notesPlay === me; i++) {
      const it = items[i];
      const clip = await synthClip(it.speak, it.lang, s, 90, info);
      if (notesPlay !== me) break;
      if (root) highlightNotes(root, it);
      const ok = await player.play(clip);
      if (!ok) break;
      await new Promise((r) => setTimeout(r, (items[i + 1]?.para !== it.para ? s.gap : 0.15) * 1000));
    }
  } catch (e) { toast(`${t('tts.failed')} ${e?.message || e}`, { kind: 'error' }); }
  finally { if (notesPlay === me) stopNotes(); }
  return engine;
}

/** The Play Notes button for a notes bar (textmore/notesUi.js). */
export function notesPlayButton() {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'tm-nb-btn tts-notes-play';
  const paint = (on) => { b.innerHTML = icon(on ? 'stop' : 'ttsPlayNotes'); b.title = t(on ? 'tts.stopNotes' : 'cmd.ttsPlayNotes'); b.classList.toggle('on', !!on); };
  paint(false);
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', () => { const root = b.closest('.tm-notes-bar')?.nextElementSibling || document.getElementById('notes-editor'); playNotes({ root, onState: paint }); });
  return b;
}

/** A short sample in the chosen voice (Settings › Preview). */
export async function previewVoice(text) {
  stopNotes();
  const s = ttsSettings();
  const info = await resolveEngine(s);
  if (info.fallback && s.engine === 'supertonic') { const ok = await ensureVoice(); if (ok !== 'supertonic') return; }
  const lang = s.lang === 'auto' ? (getLang() === 'en' ? 'en' : 'ko') : s.lang;
  const sample = text || (lang === 'ko' ? '안녕하세요. 발표자 노트를 이 목소리로 읽어 드립니다.' : 'Hello. Your speaker notes will be read in this voice.');
  const player = new ClipPlayer({ volume: s.volume, pitch: s.pitch, rate: s.speed, sysVoice: s.sysVoice });
  try { await player.play(await synthClip(sample, lang, s, 100, await resolveEngine(s))); } catch (e) { toast(`${t('tts.failed')} ${e?.message || e}`, { kind: 'error' }); }
  finally { setTimeout(() => player.destroy(), 300); }
}

// ── narration recordings (Save Narration to Slides, Movie with Narration) ──

/**
 * Synthesize the narration of `slides` → Map(slideId → { wav, duration, steps }) (slides with
 * nothing to read are left out). onProgress(done, total, slideNo). Needs a PCM engine.
 */
export async function buildNarration(slides, { onProgress = () => {}, signal } = {}) {
  const s = ttsSettings();
  const info = await resolveEngine(s);
  if (info.engine === 'system' || info.engine === 'none') throw new Error(t('tts.needNeural'));
  const { buildStepCount } = await import('../media/mediaModel.js');
  const out = new Map();
  const plans = slides.map((sl) => ({ sl, plan: planSlide(sl, { source: s.source, steps: s.splitBuilds ? buildStepCount(sl) : 1, lang: s.lang, fallbackLang: s.fallbackLang }) }));
  const total = plans.reduce((a, p) => a + p.plan.groups.reduce((b, g) => b + g.items.length, 0), 0) || 1;
  let done = 0;
  for (const [n, { sl, plan }] of plans.entries()) {
    if (plan.empty) continue;
    const clips = [];
    for (const g of plan.groups) {
      const row = [];
      for (const it of g.items) {
        if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
        row.push(await synthClip(it.speak, it.lang, s, 50, info));
        onProgress(++done, total, n + 1);
      }
      clips.push(row);
    }
    const tm = narrationTiming(plan, clips.map((r) => r.map((c) => c.duration)), { gap: s.gap });
    const placed = [];
    clips.forEach((row, gi) => row.forEach((c, i) => placed.push({ pcm: c.pcm, sampleRate: c.sampleRate, at: tm.itemStarts[gi][i] })));
    const rate = placed[0]?.sampleRate || 44100;
    const pcm = normalize(mixTimeline(placed, tm.duration, rate));
    const vol = Math.max(0, Math.min(1, s.volume ?? 1));
    if (vol !== 1) for (let i = 0; i < pcm.length; i++) pcm[i] *= vol;
    out.set(sl.id, { wav: encodeWav(pcm, rate), duration: tm.duration, steps: tm.steps });
  }
  return out;
}

/** Slide Show › Save Narration to Slides (TTS): every slide gets a narration recording. */
export async function saveNarrationToSlides({ slides = null, ask = true } = {}) {
  if (!store.doc) return 0;
  const list = slides || store.doc.slides.filter((x) => !x.hidden);
  if (ask && list.some((x) => x.recording?.media)) {
    const ok = await confirmBox(t('tts.replaceRecordings'), { kind: 'warn', buttons: [{ label: t('btn.cancel'), value: false }, { label: t('tts.replace'), primary: true, value: true, icon: 'ttsSaveNarration' }] });
    if (!ok) return 0;
  }
  if ((await ensureVoice()) === 'system' || !(await isNeuralReady())) { alertBox(t('tts.needNeural'), { kind: 'warn' }); return 0; }
  const pg = progressBox(t('cmd.ttsSaveNarration'));
  try {
    const made = await buildNarration(list, { signal: pg.signal, onProgress: (d, n, no) => pg.set(d / n, t('tts.synthSlide', { n: no, total: list.length })) });
    if (!made.size) { toast(t('tts.nothingToRead')); return 0; }
    const ids = new Map();
    for (const [sid, r] of made) ids.set(sid, { media: store.addMedia(r.wav, 'audio/wav', `tts-narration-${sid}.wav`), duration: r.duration, steps: r.steps });
    const { normalizeRecording } = await import('../media/mediaModel.js');
    store.change(t('cmd.ttsSaveNarration'), (d) => {
      for (const [sid, r] of ids) { const sl = d.slides.find((x) => x.id === sid); if (sl) sl.recording = normalizeRecording({ ...(sl.recording || {}), media: r.media, duration: r.duration, steps: r.steps }); }
      d.settings.useRecordings = true;
    });
    toast(t('tts.savedNarration', { n: made.size }), { kind: 'ok' });
    return made.size;
  } catch (e) {
    if (e?.name !== 'AbortError') alertBox(String(e?.message || e), { kind: 'error' });
    return 0;
  } finally { pg.close(); }
}
async function isNeuralReady() { const e = await resolveEngine(); return e.engine === 'supertonic' || e.engine === 'stub'; }

/** File › Export › Movie with Narration (TTS)…: the show rendered offline, slide time = speech length. */
export async function exportNarratedMovie(preset = null) {
  if (!store.doc) return null;
  if (typeof VideoEncoder === 'undefined') { alertBox(t('md.noWebCodecs'), { kind: 'error' }); return null; }
  const d = store.doc;
  const mm = await import('../media/exportMedia.js');
  const probe = await mm.pickCodecs(1920, 1080, 30, 'auto');
  const st = { range: 'all', res: '1080p', fps: 30, format: 'auto', seconds: 3, anims: true, saveToSlides: false, ...(preset || {}) };
  if (!preset) {
    const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
    const s = ttsSettings();
    const form = h('div', { class: 'dlg-form' },
      frow(t('dlg.range'), select([{ value: 'all', label: t('dlg.rangeAll') }, { value: 'current', label: t('dlg.rangeCurrent') }], st.range, (v) => { st.range = v; })),
      frow(t('md.resolution'), select(Object.keys(mm.RESOLUTIONS).map((k) => ({ value: k, label: t(`md.res.${k}`) })), st.res, (v) => { st.res = v; })),
      frow(t('dlg.fps'), select(['24', '25', '30', '60'].map((v) => ({ value: v, label: v })), String(st.fps), (v) => { st.fps = Number(v); })),
      frow(t('md.format'), select([{ value: 'auto', label: probe?.container === 'mp4' ? 'MP4 (H.264 + AAC)' : 'WebM (VP9 + Opus)' }, { value: 'webm', label: 'WebM (VP9 + Opus)' }], 'auto', (v) => { st.format = v; })),
      frow(t('tts.noNotesSeconds'), numField(st.seconds, { min: 1, max: 60, step: 0.5, decimals: 1, unit: 's', onChange: (v) => { st.seconds = v; } })),
      frow(t('tts.voice'), h('span', { class: 'dlg-hint', text: s.engine === 'system' ? t('tts.engineSystem') : `${findModel(s.model)?.label || ''} · ${speakerLabel(s.voice, getLang())}` })),
      frow('', check(t('md.includeAnims'), st.anims, (v) => { st.anims = v; })),
      frow('', check(t('tts.alsoSaveToSlides'), st.saveToSlides, (v) => { st.saveToSlides = v; })));
    const r = await openDialog({ id: 'tts-export-movie', title: t('cmd.ttsExportMovie'), icon: 'ttsMovie', size: 'm', body: form,
      buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.export'), primary: true, icon: 'export', action: () => ({ ...st }) }] }).result;
    if (!r) return null;
    Object.assign(st, r);
  }
  if ((await ensureVoice()) === 'none' || !(await isNeuralReady())) { alertBox(t('tts.needNeural'), { kind: 'warn' }); return null; }
  const slides = st.range === 'current' ? [store.slide] : d.slides.filter((x) => !x.hidden);
  // 1) narration per slide
  const pg = progressBox(t('cmd.ttsExportMovie'));
  let made;
  try { made = await buildNarration(slides, { signal: pg.signal, onProgress: (n, total, no) => pg.set(n / total, t('tts.synthSlide', { n: no, total: slides.length })) }); }
  catch (e) { pg.close(); if (e?.name !== 'AbortError') alertBox(String(e?.message || e), { kind: 'error' }); return null; }
  pg.close();
  // 2) a copy of the deck with the narration as slide recordings
  const doc = JSON.parse(JSON.stringify(d));
  const media = new Map();
  for (const sl of doc.slides) {
    const r = made.get(sl.id);
    if (r) { const id = `tts-${sl.id}`; media.set(id, { mime: 'audio/wav', data: r.wav }); sl.recording = { media: id, video: null, duration: r.duration, steps: r.steps, ink: [], cameo: { x: 0.76, y: 0.72, w: 0.2, shape: 'ellipse' } }; }
    else if (sl.recording) sl.recording = null;
    if (!r && sl.transition?.advance?.after == null) sl.transition = { ...sl.transition, advance: { ...(sl.transition?.advance || {}), after: st.seconds } };
  }
  doc.settings = { ...doc.settings, useRecordings: true };
  // 3) the movie
  const H = mm.RESOLUTIONS[st.res] || 1080;
  const W = Math.round(H * d.size.w / d.size.h / 2) * 2;
  const codecs = await mm.pickCodecs(W, H, st.fps, st.format);
  if (!codecs) { alertBox(t('md.noWebCodecs'), { kind: 'error' }); return null; }
  const target = preset?.target !== undefined ? preset.target : await P.pickSavePath(`${String(d.title || t('untitled')).replace(/[\\/:*?"<>|]+/g, '_')}-narrated.${codecs.ext}`, [{ name: codecs.ext.toUpperCase(), extensions: [codecs.ext] }]);
  if (target === null || target === undefined || target === false) return null;
  const copySlides = doc.slides.filter((x) => slides.some((y) => y.id === x.id));
  const res = await mm.withExportSource({ doc, media }, () => mm.renderMovie(copySlides, { res: st.res, fps: st.fps, seconds: st.seconds, audio: true, anims: st.anims, useRec: true, codecs }));
  if (!res) return null;
  if (target !== '') await P.writeFile(target, res.bytes, res.mime);
  if (st.saveToSlides) await saveNarrationToSlides({ slides, ask: false });
  if (target !== '') toast(t('dlg.exported', { path: typeof target === 'string' ? target : target.download }), { kind: 'ok' });
  return { ...res, narration: made };
}

