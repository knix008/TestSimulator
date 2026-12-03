// Speech: recognisers for Dictation and the Presenter Coach — the Web Speech API
// (SpeechRecognition; WebView2 may not have a speech service) or an OpenAI-compatible
// Whisper endpoint (/audio/transcriptions, set in Settings › Proofing) — and Read Aloud
// (speechSynthesis with word highlighting on the canvas).
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { plainText, isTextEmpty } from '../core/model.js';
import { icon } from '../editor/uiIcons.js';
import { h } from '../editor/controls.js';
import { canvas } from '../editor/canvas.js';
import { toast, alertBox, confirmBox } from '../editor/dialogs.js';
import * as ops from '../editor/ops.js';
import { proofSettings, setProof, speechLang } from './proofSettings.js';
import { langPicker, pbtn, btnGrid, note } from './proofUi.js';
import { LANGUAGES, langInfo } from './languages.js';
import { slideTextBodies, paraText } from './proofCore.js';
import { readingOrderOf } from './a11yCore.js';
import { canvasRange, setHighlight } from './spell.js';
import * as P from '../io/platform.js';
import { neuralReader } from '../tts/readAloudBridge.js';   // package tts: the neural voice model when installed
import { ttsSettings } from '../tts/tts.js';   // package tts

// ── recognisers ──

const SR = () => (typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null);

/** Which engine will be used, and whether it can work here. */
export function speechSupport() {
  const p = proofSettings();
  if (typeof window !== 'undefined' && window.__msmSpeechMock) return { engine: 'mock', ok: true };
  if (p.dictationEngine === 'whisper') return { engine: 'whisper', ok: !!(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'), url: whisperUrl() };
  // desktop: WebView2 has no Web Speech recognition — Windows (WinRT) speech in Rust (speech.rs, shared with live subtitles)
  if (P.isDesktop && /Windows/i.test(navigator.userAgent)) return { engine: 'windows', ok: true };
  return { engine: 'browser', ok: !!SR() };
}

function whisperUrl() {
  const p = proofSettings();
  const ai = settings.get('ai') || {};
  return (p.whisperUrl || ai.openaiUrl || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
}

/**
 * createRecognizer({ lang, onText(text, final), onError(message), onState(listening) }) → { start(), stop(), engine }
 */
export function createRecognizer({ lang, onText, onError, onState }) {
  const sup = speechSupport();
  if (sup.engine === 'mock') return window.__msmSpeechMock.create({ lang, onText, onError, onState });
  if (sup.engine === 'whisper') return whisperRecognizer({ lang, onText, onError, onState });
  if (sup.engine === 'windows') return windowsRecognizer({ lang, onText, onError, onState });
  const Ctor = SR();
  if (!Ctor) return null;
  let active = false;
  const rec = new Ctor();
  rec.lang = lang;
  rec.continuous = true;
  rec.interimResults = true;
  rec.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      onText?.(r[0].transcript, r.isFinal);
    }
  };
  rec.onerror = (e) => {
    if (e.error === 'no-speech' || e.error === 'aborted') return;
    active = false;
    onError?.(e.error === 'not-allowed' || e.error === 'service-not-allowed' ? t('speech.notAllowed') : e.error === 'network' ? t('speech.noService') : `${t('speech.error')} (${e.error})`);
  };
  rec.onend = () => { if (active) { try { rec.start(); } catch { /* */ } } else onState?.(false); };
  return {
    engine: 'browser',
    start() { active = true; try { rec.start(); onState?.(true); } catch (e) { onError?.(String(e.message || e)); } },
    stop() { active = false; try { rec.stop(); } catch { /* */ } onState?.(false); },
  };
}

/** Windows speech recognition through the desktop shell: speech_start / speech_stop, events speech-result / speech-error / speech-end. */
function windowsRecognizer({ lang, onText, onError, onState }) {
  let unsub = [];
  let active = false;
  return {
    engine: 'windows',
    async start() {
      active = true;
      unsub = await Promise.all([
        P.listenEvent('speech-result', (r) => { if (active && r?.text) onText?.(r.text, !!r.final); }),
        P.listenEvent('speech-error', (r) => { if (active) onError?.(r?.message || t('speech.error')); }),
        P.listenEvent('speech-end', () => { if (active) onState?.(false); }),
      ]);
      // a missing Windows speech language pack (e.g. ko-KR) is reported before the microphone opens
      try { const chk = await P.invoke('speech_check', { lang }); if (chk && chk.ok === false) { active = false; onError?.(chk.message || t('speech.unavailable')); return; } } catch { /* older shell: just try */ }
      try { await P.invoke('speech_start', { lang, interim: true }); onState?.(true); } catch (e) { active = false; onError?.(String(e?.message || e)); }
    },
    stop() {
      active = false;
      P.invoke('speech_stop').catch(() => {});
      for (const u of unsub) { try { u?.(); } catch { /* */ } }
      unsub = [];
      onState?.(false);
    },
  };
}

function whisperRecognizer({ lang, onText, onError, onState }) {
  const p = proofSettings();
  const ai = settings.get('ai') || {};
  const key = p.whisperKey || ai.openaiKey || '';
  let stream = null, rec = null, timer = null, active = false;
  const send = async (blob) => {
    if (!blob.size) return;
    const fd = new FormData();
    fd.append('file', blob, 'speech.webm');
    fd.append('model', p.whisperModel || 'whisper-1');
    fd.append('language', String(lang || 'en').split('-')[0]);
    fd.append('response_format', 'json');
    try {
      if (P.isDesktop) {
        const txt = String(await P.invokeRaw('speech_transcribe', new Uint8Array(await blob.arrayBuffer()), { url: `${whisperUrl()}/audio/transcriptions`, key, model: p.whisperModel || 'whisper-1', language: String(lang || 'en'), mime: blob.type || 'audio/webm' }) || '').trim();   // (invokeRaw URI-encodes the headers)
        if (txt) onText?.(txt, true);
        return;
      }
      const res = await fetch(`${whisperUrl()}/audio/transcriptions`, { method: 'POST', headers: key ? { authorization: `Bearer ${key}` } : {}, body: fd });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`);
      const j = await res.json();
      const txt = String(j.text || '').trim();
      if (txt) onText?.(txt, true);
    } catch (e) { onError?.(`${t('speech.whisperFailed')} ${e.message || e}`); }
  };
  const cycle = () => {
    if (!active || !stream) return;
    const chunks = [];
    rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => { send(new Blob(chunks, { type: rec.mimeType || 'audio/webm' })); if (active) cycle(); };
    rec.start();
    timer = setTimeout(() => { try { rec.state !== 'inactive' && rec.stop(); } catch { /* */ } }, 6000);
  };
  return {
    engine: 'whisper',
    async start() {
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { onError?.(`${t('speech.notAllowed')} (${e.message || e})`); return; }
      active = true; onState?.(true); cycle();
    },
    stop() {
      active = false; clearTimeout(timer);
      try { rec && rec.state !== 'inactive' && rec.stop(); } catch { /* */ }
      stream?.getTracks().forEach((tr) => tr.stop()); stream = null;
      onState?.(false);
    },
  };
}

/** Explain why speech recognition cannot run and offer the settings. */
export async function speechUnavailable() {
  const sup = speechSupport();
  const msg = sup.engine === 'whisper' ? t('speech.noMic') : t('speech.unavailable');
  const go = await confirmBox(msg, { kind: 'info', title: t('cmd.dictate'), detail: t('speech.unavailableDetail'), buttons: [{ label: t('btn.close'), value: false }, { label: t('set.proofing'), primary: true, value: true }] });
  if (go) (await import('../editor/settingsDialog.js')).openSettings('dictation');
}

// ── Dictation ──

let dict = null;   // { rec, bar, interim }

const VOICE_CMDS = [
  [/^(new line|newline|줄 ?바꿈|다음 ?줄)$/i, { para: true }],
  [/^(period|full stop|마침표)$/i, { text: '.' }], [/^(comma|쉼표)$/i, { text: ',' }],
  [/^(question mark|물음표)$/i, { text: '?' }], [/^(exclamation (mark|point)|느낌표)$/i, { text: '!' }],
  [/^(colon|콜론)$/i, { text: ':' }],
];
/** Spoken text → { text } or { para } (spoken punctuation commands). */
export function dictationCommand(spoken) {
  const s = spoken.trim();
  for (const [re, v] of VOICE_CMDS) if (re.test(s)) return v;
  return { text: s };
}

export const dictating = () => !!dict;

export async function toggleDictation() {
  if (dict) { stopDictation(); return; }
  if (!store.doc) return;
  if (!speechSupport().ok) { speechUnavailable(); return; }
  // a text box to type into: the one being edited, the selected one, or a new one
  if (!canvas.editing) {
    let el = store.selected().find((e) => e.text);
    if (!el) { ops.insertText(''); el = store.selected().find((e) => e.text); }
    if (!el) return;
    canvas.beginEdit(el.id);
    const s = canvas.editing?.el.ownerDocument.getSelection();
    if (s && canvas.editing) { const r = canvas.editing.el.ownerDocument.createRange(); r.selectNodeContents(canvas.editing.el); r.collapse(false); s.removeAllRanges(); s.addRange(r); }
  }
  startDictation(speechLang('dictation'));
}

function startDictation(lang) {
  const bar = h('div', { class: 'dictation-bar', role: 'status' });
  const interim = h('span', { class: 'db-interim', text: t('speech.listening') });
  const picker = langPicker(lang, (v) => { setProof({ dictationLang: v }); stopDictation(true); startDictation(v); }, { title: t('speech.dictLang') });
  const stop = h('button', { type: 'button', class: 'ibtn danger db-stop', html: `${icon('stop')}<span>${escapeHtml(t('speech.stop'))}</span>` });
  stop.addEventListener('mousedown', (e) => e.preventDefault());
  stop.addEventListener('click', () => stopDictation());
  bar.append(h('span', { class: 'db-mic', html: icon('proofMic') }), picker, interim, stop);
  document.body.appendChild(bar);
  const rec = createRecognizer({
    lang,
    onText: (text, final) => {
      if (!final) { interim.textContent = text; return; }
      interim.textContent = t('speech.listening');
      insertDictated(text);
    },
    onError: (m) => { toast(m, { kind: 'error', ms: 5000 }); stopDictation(); },
    onState: (on) => bar.classList.toggle('on', on),
  });
  if (!rec) { bar.remove(); speechUnavailable(); return; }
  dict = { rec, bar, interim };
  rec.start();
}

function insertDictated(text) {
  const ed = canvas.editing;
  if (!ed) return;
  const doc = ed.el.ownerDocument;
  if (!ed.el.contains(doc.getSelection().anchorNode)) {
    ed.el.focus();
    const r = doc.createRange(); r.selectNodeContents(ed.el); r.collapse(false);
    const s = doc.getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  const cmd = dictationCommand(text);
  if (cmd.para) doc.execCommand('insertParagraph');
  else {
    const before = (() => { const s = doc.getSelection(); const n = s.anchorNode; return n?.nodeType === 3 ? n.nodeValue.slice(0, s.anchorOffset) : ''; })();
    const glue = /^[.,!?:]$/.test(cmd.text) || !before || /\s$/.test(before) ? '' : ' ';
    doc.execCommand('insertText', false, glue + cmd.text);
  }
  // (the model is updated when dictation stops or editing ends: committing here would move the caret)
}

export function stopDictation(silent = false) {
  if (!dict) return;
  const d = dict;
  dict = null;
  try { d.rec.stop(); } catch { /* */ }
  if (canvas.editing) canvas.commitEdit(false);
  d.bar.remove();
  if (!silent) toast(t('speech.stopped'));
}

// ── Read Aloud ──

const synth = () => (typeof window !== 'undefined' ? window.speechSynthesis : null);
let reading = null;   // { queue: [segment], i, paused }

/** Text segments to read: [{ slideId, elId, cell, para, text, lang }] */
export function readSegments(scope = 'slide') {
  const out = [];
  const docLang = store.doc.proofLang || proofSettings().docLang || 'en-US';
  const fromSlide = (s, onlyIds = null) => {
    const order = readingOrderOf(s);
    const bodies = slideTextBodies(s).filter((b) => !b.el.hidden && !b.el.alt?.decorative && (!onlyIds || onlyIds.has(b.el.id)));
    const top = (b) => { const i = order.indexOf(b.el.id); return i < 0 ? 999 : i; };
    bodies.sort((a, b) => top(a) - top(b));
    for (const { el, cell, tb } of bodies) tb.paragraphs.forEach((p, para) => {
      const text = paraText(p);
      if (!text.trim()) return;
      const run = p.runs.find((r) => r.text.trim()) || {};
      const lang = run.lang && run.lang !== 'zxx' ? run.lang : /[가-힣]/.test(text) ? 'ko-KR' : docLang;
      out.push({ slideId: s.id, elId: el.id, cell, para, text, lang });
    });
  };
  if (scope === 'selection') fromSlide(store.slide, new Set(store.selection));
  else if (scope === 'deck') store.doc.slides.slice(store.slideIndex).filter((s) => !s.hidden).forEach((s) => fromSlide(s));
  else fromSlide(store.slide);
  return out;
}

export function voicesFor(lang) {
  const all = synth()?.getVoices() || [];
  const primary = String(lang || '').split('-')[0].toLowerCase();
  return all.filter((v) => v.lang.toLowerCase().startsWith(primary));
}

export function readAloud(scope = null) {
  const sy = synth();
  if ((!sy || typeof SpeechSynthesisUtterance === 'undefined') && ttsSettings().engine === 'system') { alertBox(t('speech.noSynth'), { kind: 'warn' }); return false; }   // package tts: the neural voice model needs no system voice
  if (reading) { stopReading(); return false; }
  if (canvas.editing) canvas.endEdit();
  const sc = scope || (store.selection.length ? 'selection' : 'slide');
  let queue = readSegments(sc);
  if (!queue.length && sc === 'selection') queue = readSegments('slide');
  if (!queue.length) { toast(t('speech.nothing')); return false; }
  reading = { queue, i: 0, paused: false };
  speakNext();
  emitRead();
  return true;
}

function speakNext() {
  const R = reading;
  if (!R) return;
  if (R.i >= R.queue.length) { stopReading(); return; }
  // package tts: Settings › Read Aloud decides the voice (the neural voice model when installed, else the system voices below)
  if (R.neural === undefined) { neuralReader().then((n) => { if (reading !== R) { n?.destroy(); return; } if (!n && !synth()) { alertBox(t('speech.noSynth'), { kind: 'warn' }); stopReading(); return; } R.neural = n; speakNext(); }).catch(() => { R.neural = null; speakNext(); }); return; }
  const seg = R.queue[R.i];
  if (store.slide?.id !== seg.slideId) store.goto(seg.slideId);
  store.select([seg.elId]);
  if (R.neural) {
    const markN = (start, len) => { const r = canvasRange(seg.elId, seg.cell, seg.para, start, start + len); setHighlight('msm-read', r ? [r] : []); R.word = { start, len }; };
    R.utter = R.neural.speak(seg, { onWord: markN, onEnd: () => { if (reading !== R) return; R.i++; speakNext(); emitRead(); }, onError: (m) => { toast(`${t('speech.error')} (${m})`, { kind: 'error' }); stopReading(); } });
    return;
  }
  const p = proofSettings();
  const u = new SpeechSynthesisUtterance(seg.text);
  u.lang = seg.lang;
  u.rate = Number(p.readRate) || 1;
  const vs = voicesFor(seg.lang);
  const v = vs.find((x) => x.name === p.readVoice) || vs.find((x) => x.default) || vs[0];
  try { if (v) u.voice = v; } catch { /* not a SpeechSynthesisVoice */ }
  const mark = (start, len) => {
    const r = canvasRange(seg.elId, seg.cell, seg.para, start, start + len);
    setHighlight('msm-read', r ? [r] : []);
  };
  u.onboundary = (e) => {
    if (e.name && e.name !== 'word') return;
    const len = e.charLength || (/^\S+/.exec(seg.text.slice(e.charIndex))?.[0].length ?? 1);
    mark(e.charIndex, len);
    R.word = { start: e.charIndex, len };
  };
  u.onstart = () => mark(0, Math.max(1, (/^\S+/.exec(seg.text)?.[0].length) || 1));
  u.onend = () => { if (reading !== R || R.paused) return; R.i++; speakNext(); emitRead(); };
  u.onerror = (e) => { if (e.error === 'interrupted' || e.error === 'canceled') return; toast(`${t('speech.error')} (${e.error})`, { kind: 'error' }); stopReading(); };
  R.utter = u;
  synth().speak(u);
}

export function pauseReading() {
  const R = reading;
  if (!R) return;
  if (R.neural) { R.paused = !R.paused; if (R.paused) R.utter?.pause(); else R.utter?.resume(); emitRead(); return; }   // package tts
  if (R.paused) { R.paused = false; synth().resume(); if (!synth().speaking) speakNext(); }
  else { R.paused = true; synth().pause(); }
  emitRead();
}
export function skipReading(dir) {
  const R = reading;
  if (!R) return;
  R.i = Math.max(0, Math.min(R.queue.length - 1, R.i + dir));
  R.paused = false;
  if (R.neural) R.utter?.stop(); else synth().cancel();   // package tts
  setTimeout(() => { if (reading === R) { speakNext(); emitRead(); } }, 30);
}
export function stopReading() {
  const was = reading;
  reading = null;
  if (was?.neural) { try { was.utter?.stop(); was.neural.destroy(); } catch { /* */ } }   // package tts
  try { synth()?.cancel(); } catch { /* */ }
  setHighlight('msm-read', []);
  if (was) emitRead();
}
export const readingState = () => (reading ? { index: reading.i, total: reading.queue.length, paused: reading.paused, word: reading.word || null } : null);

const readListeners = new Set();
function emitRead() { for (const fn of [...readListeners]) fn(readingState()); }   // (a copy: a listener re-registers itself)

/** Review › Read Aloud pane: voice, speed, scope, play / pause / stop. */
export function renderReadAloud(el) {
  const sy = synth();
  if (!sy) { el.replaceChildren(note(t('speech.noSynth'), 'warn')); return; }
  const p = proofSettings();
  const lang = p.readLang || (getLang() === 'ko' ? 'ko-KR' : 'en-US');
  const voiceSel = h('select', { class: 'proof-select' });
  const fillVoices = () => {
    const vs = voicesFor(lang);
    voiceSel.innerHTML = '';
    voiceSel.appendChild(h('option', { value: '', text: t('speech.defaultVoice') }));
    for (const v of vs) voiceSel.appendChild(h('option', { value: v.name, text: `${v.name}${v.localService ? '' : ' ☁'}` }));
    voiceSel.value = vs.some((v) => v.name === p.readVoice) ? p.readVoice : '';
    voiceHint.textContent = vs.length ? t('speech.voices', { n: vs.length }) : t('speech.noVoice');
  };
  const voiceHint = h('div', { class: 'dlg-hint' });
  voiceSel.addEventListener('change', () => setProof({ readVoice: voiceSel.value }));
  voiceSel.addEventListener('keydown', (e) => e.stopPropagation());
  if (sy.onvoiceschanged === null || sy.onvoiceschanged === undefined) sy.onvoiceschanged = () => { if (el.isConnected) fillVoices(); };
  const rate = h('input', { type: 'range', min: '0.5', max: '2', step: '0.1', value: String(p.readRate || 1), class: 'proof-range' });
  const rateVal = h('span', { class: 'pr-val', text: `${Number(p.readRate || 1).toFixed(1)}×` });
  rate.addEventListener('input', () => { rateVal.textContent = `${Number(rate.value).toFixed(1)}×`; });
  rate.addEventListener('change', () => setProof({ readRate: Number(rate.value) }));
  const st = readingState();
  const status = h('div', { class: 'proof-count', text: st ? t('speech.readingN', { i: st.index + 1, n: st.total }) + (st.paused ? ` · ${t('speech.paused')}` : '') : t('speech.readIdle') });
  const row = (label, ...c) => h('div', { class: 'proof-form-row' }, h('label', { text: label }), h('div', {}, ...c));
  el.replaceChildren(
    row(t('proof.language'), langPicker(lang, (v) => { setProof({ readLang: v, readVoice: '' }); renderReadAloud(el); }, { list: LANGUAGES.map((l) => l.code) })),
    row(t('speech.voice'), voiceSel), voiceHint,
    row(t('speech.rate'), h('div', { class: 'proof-row' }, rate, rateVal)),
    status,
    btnGrid(2,
      pbtn('proofRead', st ? t('speech.stop') : t('speech.readSel'), () => { if (readingState()) stopReading(); else readAloud(store.selection.length ? 'selection' : 'slide'); renderReadAloud(el); }, { primary: true }),
      pbtn('play', t('speech.readDeck'), () => { stopReading(); readAloud('deck'); renderReadAloud(el); }),
      pbtn('pause', st?.paused ? t('speech.resume') : t('speech.pause'), () => { pauseReading(); renderReadAloud(el); }),
      pbtn('stop', t('speech.stop'), () => { stopReading(); renderReadAloud(el); }),
      pbtn('proofPrev', t('speech.prevPara'), () => skipReading(-1)),
      pbtn('proofNext', t('speech.nextPara'), () => skipReading(1)),
    ),
    note(t('speech.readHint')),
  );
  fillVoices();
  readListeners.clear();
  readListeners.add(() => { if (el.isConnected && !el.contains(document.activeElement)) renderReadAloud(el); });
}

export { langInfo, plainText, isTextEmpty };
