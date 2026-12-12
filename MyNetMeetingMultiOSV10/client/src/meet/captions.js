// Live captions: this computer's speech to text where the page can do it (the Web Speech API), sent
// to the meeting as `caption` lines; the others' lines come back from the server. Where speech
// recognition is missing, the captioner the host named types the captions by hand.

const Recognition = () => globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition ?? null;
export const speechSupported = () => Boolean(Recognition());

export class Captioner {
  /** send({text, final, lang}); onError(code). */
  constructor({ send, onError, onLocal }) {
    this.send = send;
    this.onError = onError;
    this.onLocal = onLocal;
    this.rec = null;
    this.on = false;
    this.lang = 'ko-KR';
    this.lastSent = 0;
  }

  start(lang) {
    const R = Recognition();
    if (!R) { this.onError('captions.unsupported'); return false; }
    this.lang = lang;
    this.on = true;
    this.open();
    return true;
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
    try { this.rec?.stop(); } catch { /* stopped */ }
    this.rec = null;
  }
}
