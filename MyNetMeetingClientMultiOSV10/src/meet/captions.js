// Live captions: this computer's speech to text where the page can do it (the Web Speech API), sent
// to the meeting as `caption` lines; the others' lines come back from the server. Where speech
// recognition is missing (or chosen so), the server makes them: a few seconds of the microphone at a
// time go to the server, whose AI service writes them out. Without either, the captioner the host
// named types the captions by hand.

const Recognition = () => globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition ?? null;
export const speechSupported = () => Boolean(Recognition());
/** How long each piece of sound the server writes out is. */
export const PIECE_MS = 4000;

const toBase64 = (buffer) => {
  const bytes = new Uint8Array(buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export class Captioner {
  /** send({text, final, lang}); sendAudio({audio, mime, lang}); onError(code); stream() the microphone;
   *  active() whether the microphone is on. */
  constructor({ send, sendAudio, onError, onLocal, stream, active }) {
    this.send = send;
    this.sendAudio = sendAudio;
    this.onError = onError;
    this.onLocal = onLocal;
    this.stream = stream;
    this.active = active;
    this.rec = null;
    this.recorder = null;
    this.on = false;
    this.engine = '';
    this.lang = 'ko-KR';
    this.lastSent = 0;
  }

  /** engine: 'browser', 'server', or 'auto' (the browser's own where it has one); `server` whether
   *  the server can write speech out. */
  start(lang, engine = 'auto', server = false) {
    this.lang = lang;
    const useServer = engine === 'server' || (engine === 'auto' && !Recognition());
    if (useServer) {
      if (!server) { this.onError(Recognition() ? 'captions.noServer' : 'captions.unsupported'); return false; }
      if (!globalThis.MediaRecorder) { this.onError('captions.unsupported'); return false; }
      this.engine = 'server';
      this.on = true;
      this.piece();
      return true;
    }
    if (!Recognition()) { this.onError('captions.unsupported'); return false; }
    this.engine = 'browser';
    this.on = true;
    this.open();
    return true;
  }

  /** One piece of the microphone (a whole file each time, so each can be read on its own). */
  piece() {
    if (!this.on || this.engine !== 'server') return;
    const track = this.stream()?.getAudioTracks().find((x) => x.readyState === 'live');
    if (!track || !this.active()) { this.timer = setTimeout(() => this.piece(), 500); return; }
    const mime = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
    let rec;
    try { rec = new MediaRecorder(new MediaStream([track]), mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : {}); } catch { this.onError('captions.failed'); this.on = false; return; }
    const parts = [];
    rec.ondataavailable = (event) => { if (event.data.size) parts.push(event.data); };
    rec.onstop = async () => {
      if (this.on) this.piece();
      const blob = new Blob(parts, { type: rec.mimeType || mime || 'audio/webm' });
      if (blob.size < 1200) return;
      this.sendAudio({ audio: toBase64(await blob.arrayBuffer()), mime: blob.type.split(';')[0], lang: this.lang });
    };
    this.recorder = rec;
    rec.start();
    this.timer = setTimeout(() => { try { rec.stop(); } catch { /* stopped */ } }, PIECE_MS);
  }

  open() {
    const R = Recognition();
    const rec = new R();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result[0].transcript.trim();
        if (!text) continue;
        const now = performance.now();
        // Partial lines at most four times a second; final lines always.
        if (result.isFinal || now - this.lastSent > 250) {
          this.lastSent = now;
          this.send({ text, final: result.isFinal, lang: this.lang });
          this.onLocal?.(text, result.isFinal);
        }
      }
    };
    rec.onerror = (event) => {
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      this.on = false;
      this.onError(event.error === 'not-allowed' ? 'captions.denied' : event.error === 'network' ? 'captions.network' : 'captions.failed');
    };
    // Recognition stops by itself after a while; it starts again while captions are on.
    rec.onend = () => { if (this.on) setTimeout(() => { if (this.on) this.open(); }, 300); };
    try { rec.start(); } catch { /* already started */ }
    this.rec = rec;
  }

  stop() {
    this.on = false;
    clearTimeout(this.timer);
    try { this.rec?.stop(); } catch { /* stopped */ }
    try { if (this.recorder?.state === 'recording') this.recorder.stop(); } catch { /* stopped */ }
    this.rec = null;
    this.recorder = null;
  }
}
