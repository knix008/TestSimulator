// A short film made outside a meeting (a clip): the screen, the camera, or the screen with the camera
// over it, and the microphone. Kept in memory until it is sent to the server (clipspage.js).
import { audioContext, Camera, Microphone, openScreen, screenSupported } from './media.js';
import { Share } from './share.js';

const MIMES = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'];
const mimeOf = () => MIMES.find((m) => globalThis.MediaRecorder?.isTypeSupported(m));

export const CLIP_KINDS = ['screen', 'both', 'camera'];
export const clipSupported = () => Boolean(mimeOf() && HTMLCanvasElement.prototype.captureStream);
export const clipKinds = () => (screenSupported() ? CLIP_KINDS : ['camera']);

export class ClipRecorder {
  /** settings: the camera and microphone chosen; onState(): the clock or the state moved on; onEnd(film). */
  constructor({ settings, maxBytes = 300 << 20, onState = () => {}, onEnd = () => {} }) {
    this.settings = settings;
    this.maxBytes = maxBytes;
    this.onState = onState;
    this.onEnd = onEnd;
    this.state = 'off';
    this.bytes = 0;
    this.parts = [];
    this.before = 0;
    this.since = 0;
    this.poster = '';
    this.video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, autoplay: true });
  }

  /** Opens what is filmed; the preview (`video`) shows it. kind: screen, both, camera. */
  async open({ kind, mic = true, sound = false, face = {} }) {
    try {
      let track;
      if (kind === 'camera') {
        this.camera = new Camera();
        track = await this.camera.open(this.settings);
      } else {
        const stream = await openScreen({ audio: sound, fps: 15 });
        // Drawn all the time: a screen nothing moves on still gives a film with pictures to start from.
        this.share = Share.screen(stream, { fps: 15, always: true, onEnd: () => { if (this.state === 'off') this.cancel(); else this.stop(); } });
        track = await this.share.compose();
        if (kind === 'both') track = await this.share.setFace({ ...face, on: true }, this.settings);
      }
      if (mic) {
        this.mic = new Microphone();
        await this.mic.open(this.settings);
        this.mic.setMuted(false);
      }
      if (this.state === 'closed') { this.close(); return false; }
      this.track = track;
      this.video.srcObject = new MediaStream([track]);
      await this.video.play().catch(() => {});
      return true;
    } catch (error) { this.close(); throw error; }
  }

  /** The sounds as one track (a silent one keeps the film's clock even). */
  sound() {
    const ctx = audioContext();
    if (!ctx) return this.mic?.track ?? this.share?.sound ?? null;
    const out = ctx.createMediaStreamDestination();
    const still = ctx.createConstantSource();
    const none = ctx.createGain();
    none.gain.value = 0;
    still.connect(none).connect(out);
    still.start();
    this.still = still;
    this.mixed = [this.mic?.track, this.share?.sound].filter(Boolean).map((x) => { const s = ctx.createMediaStreamSource(new MediaStream([x])); s.connect(out); return s; });
    return out.stream.getAudioTracks()[0];
  }

  start() {
    const audio = this.sound();
    this.recorder = new MediaRecorder(new MediaStream([this.track, audio].filter(Boolean)), { mimeType: mimeOf(), videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 96_000, videoKeyFrameIntervalDuration: 2000 });
    this.recorder.ondataavailable = (e) => {
      if (!e.data?.size) return;
      this.parts.push(e.data);
      this.bytes += e.data.size;
      // The server takes no larger one: it ends here, and nothing is lost.
      if (this.bytes > this.maxBytes * 0.97) { this.full = true; this.stop(); }
    };
    this.recorder.onstop = () => this.done();
    this.recorder.start(1000);
    this.since = Date.now();
    this.state = 'on';
    this.timer = setInterval(() => { if (!this.poster && this.ms > 900) this.poster = this.picture(); this.onState(); }, 250);
    this.onState();
  }

  get ms() { return this.before + (this.state === 'on' ? Date.now() - this.since : 0); }

  pause() {
    if (this.state === 'on') { this.before = this.ms; this.state = 'paused'; this.recorder.pause(); } else if (this.state === 'paused') { this.since = Date.now(); this.state = 'on'; this.recorder.resume(); }
    this.onState();
  }

  stop() {
    if (this.state !== 'on' && this.state !== 'paused') return;
    this.before = this.ms;
    this.state = 'ending';
    this.poster ||= this.picture();
    this.recorder.stop();
  }

  /** The picture of the list: what is filmed now, small. */
  picture() {
    const v = this.video;
    if (!v.videoWidth) return '';
    const w = Math.min(640, v.videoWidth);
    const c = Object.assign(document.createElement('canvas'), { width: w, height: Math.round(w * v.videoHeight / v.videoWidth) });
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8).split(',')[1] ?? '';
  }

  done() {
    const film = { blob: new Blob(this.parts, { type: 'video/webm' }), ms: this.before, poster: this.poster, full: Boolean(this.full) };
    const gone = this.state === 'closed';
    this.close();
    if (!gone) this.onEnd(film);
  }

  /** Nothing is kept. */
  cancel() {
    const was = this.state;
    this.state = 'closed';
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop(); else this.close();
    if (was !== 'closed') this.onEnd(null);
  }

  close() {
    this.state = 'closed';
    clearInterval(this.timer);
    this.mixed?.forEach((s) => s.disconnect());
    this.still?.stop();
    this.still = null;
    this.mixed = null;
    this.mic?.close();
    this.camera?.close();
    this.share?.close();
    this.video.srcObject = null;
  }
}
