// Read aloud with a neural voice (package tts): settings, the synthesizer and the clip cache.
// Engines: 'supertonic' (Supertonic 2 / 3 INT8 in onnxruntime-web, in a worker, offline once
// the model is downloaded) and 'system' (the OS voices through speechSynthesis — the fallback
// when no model is installed). Tests inject a stub synthesizer (window.__msmTtsStub).
import { settings } from '../core/settings.js';
import { DEFAULT_MODEL, modelById } from './catalog.js';
import { findModel, isInstalled, readModelFiles, onModelDeleted } from './modelStore.js';
import { clipKey } from './text.js';
import { tonePcm } from './wav.js';

export const TTS_DEFAULTS = {
  on: false,                 // narrate the slide show (also toggled in the show: T)
  engine: 'supertonic',      // 'supertonic' | 'system'
  model: DEFAULT_MODEL,
  lang: 'auto',              // 'auto' (per sentence: Hangul → ko, …) or a language code
  fallbackLang: '',          // language of Latin-script text in 'auto' ('' = the UI language)
  voice: 5,                  // Supertonic speaker id (0–9: F1–F5, M1–M5)
  sysVoice: '',              // system voice name ('' = the default for the language)
  speed: 1,                  // 0.5 – 2
  pitch: 1,                  // system voices only
  volume: 1,                 // 0 – 1
  quality: 5,                // Supertonic denoising steps (3 fast … 10 best)
  gap: 0.5,                  // s between paragraphs
  source: 'notes',           // 'notes' | 'notesSlide' | 'slide'
  noNotesWait: 3,            // s a slide without anything to read stays (0 = wait for a click)
  splitBuilds: true,         // with builds: one notes paragraph per click
  autoDownload: true,        // ask to download the model when narration is turned on without it
  baseUrl: 'https://huggingface.co',
  highlight: true,           // highlight the sentence being read (presenter view, notes)
};

export function ttsSettings() {
  const s = { ...TTS_DEFAULTS, ...(settings.get('tts') || {}) };
  if (!s.fallbackLang) s.fallbackLang = (typeof document !== 'undefined' && document.documentElement.lang === 'en') ? 'en' : (settings.get('lang') === 'en' ? 'en' : 'ko');
  return s;
}
export function setTts(patch) { settings.set('tts', { ...(settings.get('tts') || {}), ...patch }); }

const stub = () => (typeof window !== 'undefined' ? window.__msmTtsStub : null);

/** The engine that will speak now: 'stub' | 'supertonic' | 'system' (+ why, when it fell back). */
export async function resolveEngine(s = ttsSettings()) {
  if (stub()) return { engine: 'stub' };
  if (s.engine === 'system') return { engine: 'system' };
  const m = findModel(s.model) || modelById(DEFAULT_MODEL);
  if (await isInstalled(m.id)) return { engine: 'supertonic', model: m.id };
  return { engine: hasSystemVoices() ? 'system' : 'none', fallback: true, model: m.id };
}
export const hasSystemVoices = () => typeof window !== 'undefined' && !!window.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined';

/** The language the model gets for `lang` (a model without it gets a neighbour). */
export function modelLang(modelId, lang) {
  const m = findModel(modelId);
  const l = String(lang || 'en').split('-')[0].toLowerCase();
  if (!m || m.langs.includes(l)) return l;
  return m.langs.includes('na') ? 'na' : 'en';
}

// ── Supertonic in a worker, one request at a time (priority first) ──
let worker = null, workerModel = null, workerLoading = null, seq = 0;
const pending = new Map();
const queue = [];   // [{ prio, run, resolve, reject }]
let busy = false;

function startWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./ttsWorker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => { const p = pending.get(e.data?.id); if (!p) return; pending.delete(e.data.id); if (e.data.ok) p.resolve(e.data); else p.reject(new Error(e.data.error)); };
  worker.onerror = (e) => { for (const p of pending.values()) p.reject(new Error(e.message || 'TTS worker failed')); pending.clear(); worker = null; workerModel = null; };
  return worker;
}
function call(msg, transfer = []) {
  const w = startWorker();
  const id = ++seq;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); w.postMessage({ ...msg, id }, transfer); });
}
async function loadModel(id) {
  if (workerModel === id && worker) return;
  if (workerLoading?.id === id) return workerLoading.p;
  const p = (async () => {
    const files = await readModelFiles(id);
    const buf = (u8) => (u8.byteOffset === 0 && u8.byteLength === u8.buffer.byteLength ? u8.buffer : u8.slice().buffer);
    const payload = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, buf(v)]));
    await call({ type: 'load', model: id, files: payload }, Object.values(payload));
    workerModel = id;
  })();
  workerLoading = { id, p };
  try { await p; } finally { if (workerLoading?.p === p) workerLoading = null; }
}
onModelDeleted((id) => { if (workerModel === id) { call({ type: 'unload' }).catch(() => {}); workerModel = null; } clearCache(); });

function pump() {
  if (busy || !queue.length) return;
  queue.sort((a, b) => b.prio - a.prio);
  const job = queue.shift();
  busy = true;
  job.run().then(job.resolve, job.reject).finally(() => { busy = false; pump(); });
}
function enqueue(prio, run) { return new Promise((resolve, reject) => { queue.push({ prio, run, resolve, reject }); pump(); }); }

/** Warm the model up (loads it into the worker). */
export async function warmUp(s = ttsSettings()) {
  const e = await resolveEngine(s);
  if (e.engine === 'supertonic') await enqueue(100, () => loadModel(e.model));
  return e;
}

// ── clips ──
const cache = new Map();   // key → Promise<clip>
const MAX_CACHE = 240;
export function clearCache() { cache.clear(); }

/**
 * One sentence → clip { kind: 'pcm', pcm, sampleRate, duration } or { kind: 'system', text, lang, duration (estimate) }.
 * prio: higher first (the sentence being read > the rest of the slide > the next slide).
 */
export function synthClip(text, lang, s = ttsSettings(), prio = 0, engine = null) {
  const o = { engine: engine?.engine || s.engine, model: engine?.model || s.model, lang, voice: s.voice, speed: s.speed, steps: s.quality, sysVoice: s.sysVoice };
  const k = clipKey(text, o);
  const hit = cache.get(k);
  if (hit) { cache.delete(k); cache.set(k, hit); hit.bump?.(prio); return hit; }
  let p;
  const eng = engine?.engine || (stub() ? 'stub' : s.engine);
  if (eng === 'stub') p = Promise.resolve(stub().synth(text, { lang, voice: s.voice, speed: s.speed })).then((r) => ({ kind: 'pcm', ...r, duration: r.pcm.length / r.sampleRate }));
  else if (eng === 'supertonic') {
    const modelId = o.model;
    p = enqueue(prio, async () => {
      await loadModel(modelId);
      const r = await call({ type: 'synth', text, opts: { lang: modelLang(modelId, lang), sid: s.voice, speed: Math.max(0.5, Math.min(2, s.speed || 1)) * 1.05, steps: s.quality || 5, seed: 7 } });
      return { kind: 'pcm', pcm: r.pcm, sampleRate: r.sampleRate, duration: r.pcm.length / r.sampleRate };
    });
  } else p = Promise.resolve({ kind: 'system', text, lang, duration: estimateSeconds(text, lang, s.speed) });
  p.catch(() => cache.delete(k));
  cache.set(k, p);
  while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
  return p;
}

/** Speaking time of text read by a system voice (rough: syllables / words per second). */
export function estimateSeconds(text, lang, speed = 1) {
  const s = String(text || '');
  const ko = (s.match(/[가-힣]/g) || []).length;
  const words = s.replace(/[가-힣]/g, ' ').split(/\s+/).filter(Boolean).length;
  return Math.max(0.4, (ko / 6.5 + words / 2.6) / Math.max(0.5, speed || 1));
}

/** A stub synthesizer for tests: a tone, `secondsPerChar` long per character. */
export function makeStubSynth(secondsPerChar = 0.04, sampleRate = 22050) {
  const calls = [];
  return { calls, synth(text, o) { calls.push({ text, ...o }); return { pcm: tonePcm(Math.max(0.2, String(text).length * secondsPerChar), sampleRate), sampleRate }; } };
}
