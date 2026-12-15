// This computer's media: microphone, camera, screen; their devices; the camera's look (filters,
// portrait focus, a picture around the person, touching up the face); the microphone's level, a noise
// gate and its volume.
//
// What goes out is always a processed track (canvas for video, Web Audio for sound), so a change of
// device, filter or gate never needs a new connection: the peers keep their senders (rtc.js replaces
// the track when one has to change).

import { FaceFollower, drawAvatar } from './avatar.js';
import { PersonSegmenter, headOf } from './segment.js';
import { drawBackdrop } from './backdrops.js';
import { every } from './tick.js';

export const QUALITIES = { low: [640, 360, 15], normal: [1280, 720, 24], high: [1920, 1080, 30] };
export const FILTERS = ['none', 'warm', 'cool', 'mono', 'sepia', 'bright', 'contrast', 'vivid'];
export const BACKGROUNDS = ['none', 'focus', 'blur', 'dim', 'image', 'video'];
export const NOISE_LEVELS = ['off', 'low', 'high'];
const FILTER_CSS = {
  none: 'none',
  warm: 'sepia(0.18) saturate(1.25) hue-rotate(-8deg)',
  cool: 'saturate(1.05) hue-rotate(12deg) brightness(1.03)',
  mono: 'grayscale(1)',
  sepia: 'sepia(0.75)',
  bright: 'brightness(1.18) contrast(1.04)',
  contrast: 'contrast(1.25)',
  vivid: 'saturate(1.6)',
};

export const mediaSupported = () => Boolean(globalThis.navigator?.mediaDevices?.getUserMedia);
export const screenSupported = () => Boolean(globalThis.navigator?.mediaDevices?.getDisplayMedia);

/** The devices, with labels once a permission was given. */
export async function listDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return { audioinput: [], videoinput: [], audiooutput: [] };
  const all = await navigator.mediaDevices.enumerateDevices();
  const pick = (kind) => all.filter((d) => d.kind === kind).map((d, i) => ({ id: d.deviceId, label: d.label || `${kind} ${i + 1}` }));
  return { audioinput: pick('audioinput'), videoinput: pick('videoinput'), audiooutput: pick('audiooutput') };
}

/** Why a device would not open, as a message key. */
export function mediaError(error) {
  const name = error?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'media.denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'media.notFound';
  if (name === 'NotReadableError' || name === 'AbortError') return 'media.busy';
  if (!globalThis.isSecureContext) return 'media.insecure';
  return 'media.failed';
}

let sharedContext = null;
/** One AudioContext for the window (meter, gate, recording mix, sounds). */
export function audioContext() {
  if (!sharedContext) {
    const Ctx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!Ctx) return null;
    sharedContext = new Ctx();
  }
  if (sharedContext.state === 'suspended') sharedContext.resume().catch(() => {});
  return sharedContext;
}

// ───────────────────────── microphone

/**
 * The microphone through Web Audio: volume, a noise gate (level "high"), a meter. `track` is what
 * goes out; `level()` is 0…1 of what it hears now; onSpeaking(on) tells when speech starts and stops.
 */
export class Microphone {
  constructor() {
    this.raw = null;
    this.track = null;
    this.gain = null;
    this.gate = null;
    this.analyser = null;
    this.data = null;
    this.timer = 0;
    this.speaking = false;
    this.quietSince = 0;
    this.gateOpen = true;
    this.onSpeaking = null;
    this.muted = true;
    this.settings = {};
  }

  async open(settings) {
    this.settings = settings;
    // Original sound (music): nothing cleans, levels or gates it, and both channels when asked.
    const music = Boolean(settings.originalSound);
    const noise = music ? 'off' : settings.noise ?? 'low';
    this.noise = noise;
    const constraints = {
      audio: {
        deviceId: settings.mic ? { exact: settings.mic } : undefined,
        noiseSuppression: noise !== 'off',
        echoCancellation: !music && settings.echoCancel !== false,
        autoGainControl: !music && settings.autoGain !== false,
        channelCount: music && settings.stereo ? 2 : 1,
      },
    };
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia(constraints); } catch (error) {
      if (settings.mic && error?.name === 'OverconstrainedError') stream = await navigator.mediaDevices.getUserMedia({ audio: { ...constraints.audio, deviceId: undefined } });
      else throw error;
    }
    this.closeRaw();
    this.raw = stream;
    const ctx = audioContext();
    if (!ctx) { this.track = stream.getAudioTracks()[0]; return this.track; }
    const source = ctx.createMediaStreamSource(stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.data = new Float32Array(this.analyser.fftSize);
    this.gain = ctx.createGain();
    this.gain.gain.value = (settings.micVolume ?? 100) / 100;
    this.gate = ctx.createGain();
    const out = ctx.createMediaStreamDestination();
    source.connect(this.analyser);
    source.connect(this.gain).connect(this.gate).connect(out);
    const previous = this.track;
    this.track = out.stream.getAudioTracks()[0];
    this.track.enabled = !this.muted;
    if (previous && previous !== this.track) previous.stop();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 50);
    return this.track;
  }

  setVolume(percent) { if (this.gain) this.gain.gain.value = percent / 100; }

  setMuted(muted) {
    this.muted = muted;
    if (this.track) this.track.enabled = !muted;
    if (this.raw) for (const t of this.raw.getAudioTracks()) t.enabled = true;
  }

  /** 0…1, from the loudness of the last 20 ms (what the meter shows). */
  level() {
    if (!this.analyser) return 0;
    this.analyser.getFloatTimeDomainData(this.data);
    let sum = 0;
    for (const v of this.data) sum += v * v;
    const rms = Math.sqrt(sum / this.data.length);
    const db = 20 * Math.log10(rms + 1e-8);
    return Math.max(0, Math.min(1, (db + 60) / 50));
  }

  tick() {
    const level = this.level();
    const now = performance.now();
    const loud = level > 0.32;
    // The gate: closes after half a second below the threshold, opens at once on speech.
    if (this.gate && this.noise === 'high') {
      if (loud) { this.gateOpen = true; this.quietSince = 0; } else if (!this.quietSince) this.quietSince = now;
      if (this.quietSince && now - this.quietSince > 500) this.gateOpen = false;
      this.gate.gain.setTargetAtTime(this.gateOpen ? 1 : 0.02, audioContext().currentTime, 0.03);
    } else if (this.gate) {
      this.gate.gain.value = 1;
    }
    const speaking = !this.muted && (loud || (this.speaking && now - (this.lastLoud ?? 0) < 700));
    if (loud) this.lastLoud = now;
    if (speaking !== this.speaking) {
      this.speaking = speaking;
      this.onSpeaking?.(speaking, level);
    }
  }

  closeRaw() {
    if (this.raw) for (const t of this.raw.getTracks()) t.stop();
    this.raw = null;
  }

  close() {
    clearInterval(this.timer);
    this.closeRaw();
    this.track?.stop();
    this.track = null;
    this.analyser = null;
    if (this.speaking) { this.speaking = false; this.onSpeaking?.(false, 0); }
  }
}

// ───────────────────────── camera

/** A picture behind the portrait (background "image"): kept as a data URL in the settings. */
let backgroundPicture = null;
let backgroundSource = '';
function pictureOf(url) {
  if (!url) return null;
  if (url !== backgroundSource) {
    backgroundSource = url;
    backgroundPicture = new Image();
    backgroundPicture.src = url;
  }
  return backgroundPicture.complete ? backgroundPicture : null;
}

/**
 * The camera through a canvas: the filter, the background effect, the light; `track` is what goes out
 * (the canvas at the camera's rate). Without effects the camera's own track goes out.
 */
export class Camera {
  constructor() {
    /** The microphone's loudness 0…1 (the avatar's mouth); set by the session. */
    this.levelOf = () => 0;
    this.follower = new FaceFollower();
    this.mouth = 0;
    this.raw = null;
    this.video = null;
    this.canvas = null;
    this.track = null;
    this.stopTimer = null;
    this.settings = {};
  }

  async open(settings) {
    this.settings = settings;
    const [width, height, fps] = QUALITIES[settings.quality] ?? QUALITIES.normal;
    const constraints = { video: { deviceId: settings.camera ? { exact: settings.camera } : undefined, width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: fps } } };
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia(constraints); } catch (error) {
      if (settings.camera && error?.name === 'OverconstrainedError') stream = await navigator.mediaDevices.getUserMedia({ video: { ...constraints.video, deviceId: undefined } });
      else throw error;
    }
    this.stopLoop();
    if (this.raw) for (const t of this.raw.getTracks()) t.stop();
    this.raw = stream;
    const rawTrack = stream.getVideoTracks()[0];
    rawTrack.contentHint = 'motion';
    if (!this.needsCanvas(settings)) {
      this.track = rawTrack;
      this.canvas = null;
      return this.track;
    }
    return this.startCanvas(rawTrack, fps);
  }

  needsCanvas(s) {
    return (s.avatar && s.avatar !== 'none') || (s.filter && s.filter !== 'none') || (s.background && s.background !== 'none') || (s.light ?? 0) > 0 || (s.touchUp ?? 0) > 0;
  }

  /**
   * Touching up the face: a softened copy of the picture laid over the middle (where the face is),
   * faded out towards the edges, a little lighter and warmer; `amount` 0…100.
   */
  touchUp(ctx, v, w, h, look, amount) {
    if (amount <= 0) return;
    const k = Math.min(1, amount / 100);
    const soft = this.soft ?? (this.soft = document.createElement('canvas'));
    if (soft.width !== w || soft.height !== h) { soft.width = w; soft.height = h; }
    const o = soft.getContext('2d');
    o.globalCompositeOperation = 'source-over';
    o.clearRect(0, 0, w, h);
    o.filter = `${look === 'none' ? '' : look} blur(${(1.2 + 3.2 * k) * (w / 1280)}px) brightness(${1 + 0.05 * k}) saturate(${1 + 0.06 * k})`.trim();
    o.drawImage(v, 0, 0, w, h);
    o.filter = 'none';
    // Only the middle (the face): an oval that fades out.
    o.globalCompositeOperation = 'destination-in';
    const r = Math.min(w, h) * 0.55;
    const g = o.createRadialGradient(w / 2, h * 0.45, r * 0.35, w / 2, h * 0.45, r);
    g.addColorStop(0, 'rgba(0,0,0,1)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    o.fillStyle = g;
    o.fillRect(0, 0, w, h);
    ctx.save();
    ctx.globalAlpha = 0.35 + 0.5 * k;
    ctx.drawImage(soft, 0, 0);
    ctx.restore();
  }

  async startCanvas(rawTrack, fps) {
    const settings = rawTrack.getSettings();
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.srcObject = new MediaStream([rawTrack]);
    await this.video.play().catch(() => {});
    this.canvas = document.createElement('canvas');
    this.canvas.width = settings.width || 1280;
    this.canvas.height = settings.height || 720;
    const ctx = this.canvas.getContext('2d');
    const draw = () => this.drawFrame(ctx);
    // A timer that a hidden window does not slow down: it still sends its camera.
    this.stopTimer = every(1000 / (fps || 24), draw);
    this.track = this.canvas.captureStream(fps || 24).getVideoTracks()[0];
    this.track.contentHint = 'motion';
    return this.track;
  }

  /** Effects change without reopening the camera when the canvas is already there. */
  async apply(settings) {
    const had = Boolean(this.canvas);
    const needs = this.needsCanvas(settings);
    this.settings = settings;
    if (had === needs || !this.raw) return null;
    return this.open(settings);
  }

  drawFrame(ctx) {
    const v = this.video;
    if (!v || v.readyState < 2) return;
    const { width: w, height: h } = this.canvas;
    const s = this.settings;
    if (s.avatar && s.avatar !== 'none') {
      // The avatar instead of the picture: the camera only tells where the face is.
      const level = this.levelOf();
      this.mouth += ((level > 0.12 ? Math.min(1, (level - 0.12) * 2.2) : 0) - this.mouth) * 0.5;
      // Where the head is: the skin colour's middle, steadied by the top of the person's outline.
      this.personMask(v);
      const head = headOf(this.segmenter.mask, this.segmenter.W, this.segmenter.H);
      const pose = this.follower;
      if (head) { pose.x += (head.x - pose.x) * 0.5; pose.y += (head.y - pose.y) * 0.5; }
      drawAvatar(ctx, w, h, s.avatar, pose, this.mouth);
      return;
    }
    const filter = FILTER_CSS[s.filter] ?? 'none';
    const light = (s.light ?? 0) > 0 ? ` brightness(${1 + s.light / 200}) contrast(${1 - s.light / 800})` : '';
    const look = `${filter === 'none' ? '' : filter}${light}`.trim() || 'none';
    const bg = s.background ?? 'none';
    ctx.save();
    if (bg === 'none') {
      ctx.filter = look;
      ctx.drawImage(v, 0, 0, w, h);
      ctx.restore();
      this.touchUp(ctx, v, w, h, look, s.touchUp ?? 0);
      return;
    }
    // Background effects: everything but the person (segment.js finds them pixel by pixel).
    const picture = bg === 'image' ? pictureOf(s.backgroundImage) : null;
    if (bg === 'video' && drawBackdrop(ctx, w, h, s)) {
      // A moving background: drawn.
    } else if (bg === 'image' && picture) {
      const scale = Math.max(w / picture.width, h / picture.height);
      ctx.drawImage(picture, (w - picture.width * scale) / 2, (h - picture.height * scale) / 2, picture.width * scale, picture.height * scale);
    } else {
      ctx.filter = `${look === 'none' ? '' : look} blur(${bg === 'focus' ? 6 : 14}px)${bg === 'dim' ? ' brightness(0.45)' : ''}`.trim();
      ctx.drawImage(v, 0, 0, w, h);
    }
    ctx.restore();
    ctx.save();
    // The person: drawn sharp through their mask (scaled up with soft edges) on a second canvas.
    const person = this.personMask(v);
    const off = this.mask ?? (this.mask = document.createElement('canvas'));
    if (off.width !== w || off.height !== h) { off.width = w; off.height = h; }
    const o = off.getContext('2d');
    o.globalCompositeOperation = 'source-over';
    o.clearRect(0, 0, w, h);
    o.filter = look;
    o.drawImage(v, 0, 0, w, h);
    o.globalCompositeOperation = 'destination-in';
    o.filter = `blur(${Math.max(1, w / 420).toFixed(1)}px)`;
    o.imageSmoothingEnabled = true;
    o.imageSmoothingQuality = 'high';
    o.drawImage(person, 0, 0, w, h);
    o.filter = 'none';
    ctx.drawImage(off, 0, 0);
    ctx.restore();
    this.touchUp(ctx, v, w, h, look, s.touchUp ?? 0);
  }

  /** The person's mask for this frame, as a small canvas (alpha: the person). */
  personMask(v) {
    const W = 128;
    const H = Math.max(36, Math.round(W * (v.videoHeight || 720) / (v.videoWidth || 1280)));
    if (this.segmenter?.H !== H) {
      this.segmenter = new PersonSegmenter(W, H);
      this.small = Object.assign(document.createElement('canvas'), { width: W, height: H });
      this.maskSmall = Object.assign(document.createElement('canvas'), { width: W, height: H });
      this.maskData = null;
    }
    const g = this.small.getContext('2d', { willReadFrequently: true });
    g.drawImage(v, 0, 0, W, H);
    const m = this.segmenter.step(g.getImageData(0, 0, W, H).data, this.follower.update(v));
    const mg = this.maskSmall.getContext('2d');
    const md = this.maskData ?? (this.maskData = mg.createImageData(W, H));
    for (let i = 0; i < m.length; i += 1) md.data[i * 4 + 3] = Math.round(m[i] * 255);
    mg.putImageData(md, 0, 0);
    this.personShare = m.reduce((s, x) => s + (x > 0.5 ? 1 : 0), 0) / m.length;
    return this.maskSmall;
  }

  stopLoop() {
    this.stopTimer?.();
    this.stopTimer = null;
    if (this.video) { this.video.srcObject = null; this.video = null; }
  }

  close() {
    this.stopLoop();
    if (this.raw) for (const t of this.raw.getTracks()) t.stop();
    this.raw = null;
    this.track?.stop();
    this.track = null;
    this.canvas = null;
  }
}

// ───────────────────────── screen

/** A second camera (a document camera, a camera on a whiteboard) sent as a shared screen. */
export async function openCameraShare(deviceId) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { deviceId: deviceId ? { exact: deviceId } : undefined, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  const video = stream.getVideoTracks()[0];
  if (video) video.contentHint = 'detail';
  return stream;
}

/** A screen, a window or a tab; with its sound when asked and possible. */
export async function openScreen({ audio = false, fps = 15, detail = true } = {}) {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: fps, max: 30 } }, audio });
  const video = stream.getVideoTracks()[0];
  if (video) video.contentHint = detail ? 'detail' : 'motion';
  return stream;
}

// ───────────────────────── speakers

/** Plays a short chime on the chosen speaker (the device test). */
export async function testSpeaker(deviceId = '') {
  const ctx = audioContext();
  if (!ctx) return;
  const out = ctx.createMediaStreamDestination();
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const at = ctx.currentTime + i * 0.18;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.25, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.5);
    osc.connect(gain).connect(out);
    osc.start(at);
    osc.stop(at + 0.55);
  });
  const audio = new Audio();
  audio.srcObject = out.stream;
  if (deviceId && audio.setSinkId) await audio.setSinkId(deviceId).catch(() => {});
  await audio.play().catch(() => {});
  setTimeout(() => { audio.srcObject = null; }, 1400);
}

/** Every <audio>/<video> that plays the others goes to the chosen speaker. */
export function applySpeaker(root, deviceId) {
  for (const el of root.querySelectorAll('audio, video')) {
    if (el.setSinkId && el.dataset.sink !== deviceId) {
      el.dataset.sink = deviceId;
      el.setSinkId(deviceId || '').catch(() => {});
    }
  }
}
