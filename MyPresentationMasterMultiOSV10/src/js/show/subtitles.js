// Live subtitles during the slide show (PowerPoint "Always Use Subtitles").
// Recognition engines, in this order (Subtitle Settings › engine 'auto'):
//   desktop / Windows → WinRT speech recognition in Rust (src-tauri/src/speech.rs, events
//                       `speech-result` / `speech-error`);
//   browser           → the Web Speech API (SpeechRecognition) where it exists;
//   any               → a Whisper-compatible endpoint (OpenAI-compatible /v1/audio/transcriptions)
//                       fed with 4-second microphone clips (macOS / Linux desktop, other browsers).
// A subtitle language other than the spoken one is translated with the AI provider (ai/ai.js).
// Positions: bottom / top (over the slide), below / above (the slide makes room).
import * as P from '../io/platform.js';

export const SPOKEN_LANGS = ['ko-KR', 'en-US', 'en-GB', 'ja-JP', 'zh-CN', 'zh-TW', 'de-DE', 'fr-FR', 'es-ES', 'it-IT', 'pt-BR', 'ru-RU', 'vi-VN', 'th-TH', 'id-ID', 'ar-SA', 'hi-IN'];
export const SUBTITLE_LANGS = ['same', 'ko', 'en', 'ja', 'zh', 'de', 'fr', 'es', 'it', 'pt', 'ru', 'vi', 'th', 'id', 'ar', 'hi'];
export const SUBTITLE_ENGINES = ['auto', 'system', 'endpoint'];
const LANG_NAMES = { ko: 'Korean', en: 'English', ja: 'Japanese', zh: 'Chinese', de: 'German', fr: 'French', es: 'Spanish', it: 'Italian', pt: 'Portuguese', ru: 'Russian', vi: 'Vietnamese', th: 'Thai', id: 'Indonesian', ar: 'Arabic', hi: 'Hindi' };

export function speechRecognitionAvailable() {
  return typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

/** Send one audio clip to a Whisper-compatible endpoint → text. */
export async function transcribe(blob, { url, key, model, language }) {
  if (P.isDesktop) {
    return P.invokeRaw('speech_transcribe', new Uint8Array(await blob.arrayBuffer()), { url, key: key || '', model: model || '', language: language || '', mime: blob.type || 'audio/webm' });
  }
  const fd = new FormData();
  fd.append('model', model || 'whisper-1');
  if (language) fd.append('language', language.split('-')[0]);
  fd.append('response_format', 'json');
  fd.append('file', blob, 'speech.webm');
  const r = await fetch(url, { method: 'POST', headers: key ? { Authorization: `Bearer ${key}` } : {}, body: fd });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()).text || '';
}

export class Subtitles {
  /** @param opts { spoken, target, position, size, engine, endpoint: { url, key, model }, labels } */
  constructor(engine, opts = {}) {
    this.engine = engine;
    this.opts = { spoken: 'ko-KR', target: 'same', position: 'bottom', size: 30, engine: 'auto', endpoint: null, ...opts };
    this.on = false;
    this.offs = [];
  }
  box() { return this.engine.subBox; }
  layout() {
    const b = this.box();
    const pos = this.opts.position;
    b.style.top = pos === 'top' || pos === 'above' ? '2%' : '';
    b.style.bottom = pos === 'bottom' || pos === 'below' ? (this.engine.navBar ? '48px' : '2%') : '';
    this.engine.setSubtitleLayout(pos === 'below' || pos === 'above' ? pos : null);
  }
  show(text, interim = false) {
    const b = this.box();
    b.style.display = 'block';
    b.innerHTML = '';
    const s = document.createElement('span');
    s.textContent = text;
    s.style.cssText = `display:inline-block;background:#000c;color:${interim ? '#ddd' : '#fff'};font:600 ${this.opts.size}px Segoe UI,Malgun Gothic,sans-serif;padding:4px 14px;border-radius:6px;line-height:1.35;max-width:100%`;
    b.appendChild(s);
    clearTimeout(this.hideT);
    this.hideT = setTimeout(() => { if (b.firstChild === s) b.style.display = 'none'; }, 7000);
    this.engine.emit('subtitle', { text, interim });
  }
  message(text) { this.show(text); this.engine.emit('subtitles-message', text); }
  hasEndpoint() { return !!this.opts.endpoint?.url; }

  async start() {
    this.layout();
    this.on = true;
    const eng = this.opts.engine || 'auto';
    if (eng !== 'endpoint' && P.isDesktop) {
      try {
        this.offs.push(await P.listenEvent('speech-result', (r) => { if (!this.on || !r) return; if (r.final) this.final(r.text); else if (this.opts.target === 'same') this.show(r.text, true); }));
        this.offs.push(await P.listenEvent('speech-error', (e) => { if (this.on && e?.message) this.message(e.message); }));
        await P.invoke('speech_start', { lang: this.opts.spoken });
        this.mode = 'system';
        return true;
      } catch (e) {
        this.unlisten();
        const msg = String(e?.message || e);
        if (msg !== 'unsupported' && (eng === 'system' || !this.hasEndpoint())) { this.on = false; this.message(msg); return false; }
      }
    } else if (eng !== 'endpoint' && speechRecognitionAvailable()) {
      return this.startWeb();
    }
    if (this.hasEndpoint()) return this.startEndpoint();
    this.on = false;
    this.message(this.opts.labels?.unavailable || 'Live subtitles need speech recognition: set a Whisper-compatible transcription endpoint in Subtitle Settings.');
    this.engine.emit('subtitles-unavailable');
    return false;
  }
  startWeb() {
    const C = window.SpeechRecognition || window.webkitSpeechRecognition;
    const r = new C();
    r.lang = this.opts.spoken;
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (ev) => {
      let interim = '', final = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) { const t = ev.results[i][0].transcript; if (ev.results[i].isFinal) final += t; else interim += t; }
      if (final) this.final(final.trim());
      else if (interim && this.opts.target === 'same') this.show(interim, true);
    };
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { this.message(this.opts.labels?.denied || 'Microphone access was refused.'); this.on = false; }
      else if ((e.error === 'network' || e.error === 'language-not-supported') && this.hasEndpoint()) { try { r.abort(); } catch { /* */ } this.rec = null; this.startEndpoint(); }
    };
    r.onend = () => { if (this.on && this.rec === r) { try { r.start(); } catch { /* */ } } };
    try { r.start(); } catch (e) { this.message(String(e.message || e)); this.on = false; return false; }
    this.rec = r;
    this.mode = 'web';
    return true;
  }
  /** Whisper-compatible endpoint: record 4-second clips one after the other and transcribe each. */
  async startEndpoint() {
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { this.on = false; this.message(this.opts.labels?.denied || 'Microphone access was refused.'); return false; }
    this.stream = stream;
    this.mode = 'endpoint';
    const loop = () => {
      if (!this.on) return;
      const chunks = [];
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = async () => {
        loop();
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        if (blob.size < 2000) return;
        try { const text = (await transcribe(blob, { ...this.opts.endpoint, language: this.opts.spoken })).trim(); if (text && this.on) this.final(text); }
        catch (e) { if (this.on) this.message(String(e.message || e)); }
      };
      rec.start();
      this.mrec = rec;
      setTimeout(() => { if (rec.state !== 'inactive') rec.stop(); }, 4000);
    };
    loop();
    return true;
  }
  async final(text) {
    const target = this.opts.target;
    if (!target || target === 'same' || this.opts.spoken.toLowerCase().startsWith(target)) { this.show(text); return; }
    this.show(text, true);
    try {
      const { chat } = await import('../ai/ai.js');
      const out = await chat([{ role: 'user', content: text }], { system: `Translate the user's spoken sentence into ${LANG_NAMES[target] || target}. Reply with the translation only.`, maxTokens: 400 });
      if (out?.trim()) this.show(out.trim());
    } catch { /* keep the original line */ }
  }
  unlisten() { for (const off of this.offs) { try { off?.(); } catch { /* */ } } this.offs = []; }
  stop() {
    this.on = false;
    try { this.rec?.stop(); } catch { /* */ }
    this.rec = null;
    try { if (this.mrec?.state !== 'inactive') this.mrec?.stop(); } catch { /* */ }
    for (const tr of this.stream?.getTracks() || []) tr.stop();
    this.stream = null;
    if (this.mode === 'system') P.invoke('speech_stop').catch(() => {});
    this.unlisten();
    this.mode = null;
    const b = this.box();
    if (b) { b.style.display = 'none'; b.innerHTML = ''; }
    this.engine.setSubtitleLayout(null);
  }
}
