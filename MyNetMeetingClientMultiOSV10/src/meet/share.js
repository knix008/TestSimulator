// What goes out as "my shared screen" when it is more than the screen as it is: a part of it, a video
// file played into the meeting, and the presenter's own camera laid over the material. The picture is
// composed on a canvas; a whole screen without the camera goes out as it came, with nothing between.
import { audioContext, Camera } from './media.js';
import { every } from './tick.js';

export const SHAPES = ['circle', 'rect', 'cutout'];
export const CORNERS = ['tl', 'tr', 'bl', 'br'];
export const FACE = { min: 10, max: 50, def: 22 };
const MAX_SIDE = 2560;

/** A region as 0…1 of the picture, kept inside it and no smaller than 5 %. */
export function tidyRegion(r) {
  if (!r) return null;
  const n = (v) => (Number.isFinite(v) ? v : 0);
  const w = Math.min(1, Math.max(0.05, n(r.w)));
  const h = Math.min(1, Math.max(0.05, n(r.h)));
  const x = Math.min(1 - w, Math.max(0, n(r.x)));
  const y = Math.min(1 - h, Math.max(0, n(r.y)));
  return w > 0.995 && h > 0.995 ? null : { x, y, w, h };
}

/** The size of the picture that goes out: even numbers, no longer side above 2560. */
export function outSize(width, height, region) {
  const w = width * (region?.w ?? 1);
  const h = height * (region?.h ?? 1);
  const k = Math.min(1, MAX_SIDE / Math.max(w, h, 1));
  const even = (v) => Math.max(2, Math.round((v * k) / 2) * 2);
  return [even(w), even(h)];
}

/** Where the presenter is in a W × H picture: a share of its width, at a corner. */
export function faceBox(W, H, { corner = 'br', size = FACE.def, shape = 'circle' }, aspect = 16 / 9) {
  let w = W * Math.min(FACE.max, Math.max(FACE.min, size)) / 100;
  let h = shape === 'circle' ? w : w / aspect;
  if (h > H * 0.9) { w *= (H * 0.9) / h; h = H * 0.9; }
  // The cut-out person stands on the lower edge; the others keep a margin.
  const gap = shape === 'cutout' ? 0 : Math.round(W * 0.015);
  return { x: corner.endsWith('l') ? gap : W - w - gap, y: corner.startsWith('t') && shape !== 'cutout' ? gap : H - h - gap, w, h };
}

const videoOf = async (track) => {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.srcObject = new MediaStream([track]);
  await v.play().catch(() => {});
  return v;
};

export class Share {
  /** onEnd: the source is gone (the browser's own "stop sharing"); onState: the film's clock moved on. */
  constructor({ fps = 15, always = false, onEnd = null, onState = null } = {}) {
    this.fps = fps;
    /** Drawn at its pace even when nothing is changed in it (a film of it: clips). */
    this.always = always;
    this.onEnd = onEnd;
    this.onState = onState;
    this.kind = 'screen';
    this.raw = null;
    this.video = null;
    this.film = null;
    this.name = '';
    this.region = null;
    this.face = { on: false, corner: 'br', size: FACE.def, shape: 'circle' };
    this.camera = null;
    this.canvas = null;
    this.track = null;
    this.sound = null;
    this.stopTimer = null;
  }

  /** A captured screen, window, tab or second camera. */
  static screen(stream, options) {
    const s = new Share(options);
    s.raw = stream;
    s.track = stream.getVideoTracks()[0];
    s.sound = stream.getAudioTracks()[0] ?? null;
    s.track.onended = () => s.onEnd?.();
    return s;
  }

  /** A video file, played here: its picture and its sound go out (and are heard here too). */
  static async file(file, options) {
    const s = new Share({ ...options, fps: 30 });
    s.kind = 'file';
    s.name = file.name ?? '';
    const v = document.createElement('video');
    v.playsInline = true;
    v.preload = 'auto';
    v.src = URL.createObjectURL(file);
    s.film = v;
    s.video = v;
    try {
      await new Promise((resolve, reject) => {
        v.onloadeddata = resolve;
        v.onerror = () => reject(new Error('share.badVideo'));
        setTimeout(() => reject(new Error('share.badVideo')), 15000);
      });
      if (!v.videoWidth) throw new Error('share.badVideo');
      // A recording made by a browser does not say how long it is: going far past the end finds it.
      if (!Number.isFinite(v.duration)) {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 5000);
          v.ondurationchange = () => { if (Number.isFinite(v.duration)) { clearTimeout(timer); resolve(); } };
          v.currentTime = 1e7;
        });
        v.ondurationchange = null;
        await new Promise((resolve) => { v.onseeked = resolve; setTimeout(resolve, 2000); v.currentTime = 0; });
        v.onseeked = null;
      }
    } catch (error) { s.close(); throw error; }
    const ctx = audioContext();
    if (ctx) {
      const source = ctx.createMediaElementSource(v);
      const out = ctx.createMediaStreamDestination();
      s.monitor = ctx.createGain();
      source.connect(out);
      source.connect(s.monitor).connect(ctx.destination);
      s.sound = out.stream.getAudioTracks()[0];
    }
    for (const e of ['play', 'pause', 'ended', 'seeked', 'timeupdate']) v.addEventListener(e, () => s.onState?.());
    await s.compose();
    await v.play().catch(() => {});
    return s;
  }

  /** Nothing to change in the picture: the source's own track is the one that goes out. */
  get plain() { return !this.always && this.kind === 'screen' && !this.region && !this.face.on; }

  /** The picture of the source before any part of it is taken (for the window that picks the part). */
  async preview() { return this.video ?? videoOf(this.raw.getVideoTracks()[0]); }

  /** A part of the picture, or null for all of it; resolves with the track that goes out now. */
  setRegion(region) { this.region = tidyRegion(region); return this.compose(); }

  /** The presenter over the material; `camera`: this computer's open camera track, if there is one. */
  async setFace(face, settings = {}, camera = null) {
    this.face = { ...this.face, ...face };
    this.face.size = Math.min(FACE.max, Math.max(FACE.min, Math.round(Number(this.face.size) || FACE.def)));
    if (this.face.on && !this.camera) {
      // Its own copy of the camera: it goes on when the presenter's tile is turned off.
      const cam = new Camera();
      try {
        const track = camera?.readyState === 'live' ? camera.clone() : (await navigator.mediaDevices.getUserMedia({ video: { deviceId: settings.camera ? { exact: settings.camera } : undefined, width: { ideal: 1280 }, height: { ideal: 720 } } })).getVideoTracks()[0];
        this.camera = { cam, track, video: await videoOf(track) };
      } catch (error) { this.face.on = false; throw error; }
    } else if (!this.face.on) this.closeFace();
    return this.compose();
  }

  closeFace() {
    if (!this.camera) return;
    this.camera.track.stop();
    this.camera.video.srcObject = null;
    this.camera = null;
  }

  /** Starts or ends the composing as it is needed now. */
  async compose() {
    if (this.plain) {
      this.stopTimer?.();
      this.stopTimer = null;
      if (this.canvas) this.track.stop();
      this.canvas = null;
      this.track = this.raw.getVideoTracks()[0];
      return this.track;
    }
    this.video ??= await videoOf(this.raw.getVideoTracks()[0]);
    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
      this.draw();
      this.track = this.canvas.captureStream(this.fps).getVideoTracks()[0];
      this.track.contentHint = this.kind === 'file' ? 'motion' : 'detail';
      this.stopTimer = every(1000 / this.fps, () => this.draw());
    }
    return this.track;
  }

  draw() {
    const v = this.video;
    if (!this.canvas || !v?.videoWidth) return;
    const r = this.region ?? { x: 0, y: 0, w: 1, h: 1 };
    const [W, H] = outSize(v.videoWidth, v.videoHeight, this.region);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    // Nothing shows through it: a film of it has pictures only, without a layer of how clear they are.
    const g = this.canvas.getContext('2d', { alpha: false });
    g.drawImage(v, r.x * v.videoWidth, r.y * v.videoHeight, r.w * v.videoWidth, r.h * v.videoHeight, 0, 0, W, H);
    if (this.face.on && this.camera?.video.videoWidth) this.drawFace(g, W, H);
  }

  drawFace(g, W, H) {
    const { cam, video: v } = this.camera;
    const aspect = v.videoWidth / v.videoHeight;
    const b = faceBox(W, H, this.face, aspect);
    g.save();
    if (this.face.shape === 'cutout') {
      // Only the person: the camera picture through their mask.
      const off = this.person ?? (this.person = document.createElement('canvas'));
      const w = Math.round(b.w);
      const h = Math.round(b.h);
      if (off.width !== w || off.height !== h) { off.width = w; off.height = h; }
      const o = off.getContext('2d');
      o.globalCompositeOperation = 'source-over';
      o.clearRect(0, 0, w, h);
      o.drawImage(v, 0, 0, w, h);
      o.globalCompositeOperation = 'destination-in';
      o.filter = `blur(${Math.max(1, w / 320).toFixed(1)}px)`;
      o.drawImage(cam.personMask(v), 0, 0, w, h);
      o.filter = 'none';
      g.drawImage(off, b.x, b.y);
    } else {
      g.beginPath();
      if (this.face.shape === 'circle') g.arc(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, 0, Math.PI * 2);
      else g.roundRect(b.x, b.y, b.w, b.h, b.w * 0.05);
      g.save();
      g.clip();
      const s = Math.min(v.videoWidth / b.w, v.videoHeight / b.h);
      g.drawImage(v, (v.videoWidth - b.w * s) / 2, (v.videoHeight - b.h * s) / 2, b.w * s, b.h * s, b.x, b.y, b.w, b.h);
      g.restore();
      g.lineWidth = Math.max(2, W / 400);
      g.strokeStyle = 'rgba(255,255,255,0.9)';
      g.stroke();
    }
    g.restore();
  }

  // ───────── the film's controls
  get clock() { const f = this.film; return f ? { playing: !f.paused && !f.ended, at: f.currentTime, length: Number.isFinite(f.duration) ? f.duration : 0, volume: Math.round((this.monitor?.gain.value ?? 1) * 100) } : null; }
  toggle() { const f = this.film; if (!f) return; if (f.paused || f.ended) f.play().catch(() => {}); else f.pause(); }
  seek(seconds) { if (this.film) this.film.currentTime = Math.max(0, Math.min(this.film.duration || 0, seconds)); }
  /** How loud it is here (the others always hear it in full). */
  setVolume(percent) { if (this.monitor) this.monitor.gain.value = percent / 100; }

  close() {
    this.stopTimer?.();
    this.stopTimer = null;
    this.closeFace();
    for (const t of this.raw?.getTracks() ?? []) { t.onended = null; t.stop(); }
    if (this.film) { this.film.pause(); URL.revokeObjectURL(this.film.src); this.film.removeAttribute('src'); this.film.load(); }
    else if (this.video) this.video.srcObject = null;
    this.track?.stop();
    this.sound?.stop();
    this.video = null;
    this.film = null;
    this.canvas = null;
  }
}
