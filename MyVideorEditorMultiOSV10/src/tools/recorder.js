// The screen recorder: the whole screen, a window or an area of it, with the camera, the microphone and
// the computer's sound; drawings, the pointer, clicks and keys shown in the picture; a schedule; and
// screenshots, also of a page that scrolls. A picture that needs nothing added is recorded as it comes;
// otherwise every frame is put together on a canvas by a clock that also runs while the window is covered.
import { engine } from '../convert/engine.js';
import { convertSteps, optionsWith } from '../convert/args.js';
import { canRecord, canRecordScreen, recordingExt, recordingType } from '../media/recorder.js';
import { hideKey, liveAddress, liveFor, LIVE_HEIGHTS, LIVE_KBPS, liveOutput, liveService, liveServices } from '../media/live.js';
import { nextStart, REPEATS } from '../domain/schedule.js';
import { stitchPlan } from '../domain/stitch.js';
import { holdShortcuts, SHORTCUT_KEYS } from '../platform/shortcuts.js';
import * as native from '../platform/native.js';
import { getCurrentWindow } from '../platform/tauriapi.js';
import { formatBytes, t } from '../i18n.js';
import { icon } from '../icons.js';
import { pointerDrag } from '../ui/dom.js';
import { btn, clock, download, e, emptyState, number, resultPath, row, saveResult, section, seg, select, sendToEditor, slider, stamp, text, toggle, Tool } from './kit.js';

const DEFAULTS = {
  what: 'screen', system: true, mic: true, micId: '', camera: false, cameraId: '', cameraShape: 'circle', cameraSize: 24, cameraPlace: 'br', fps: 30, quality: 'high', format: 'webm',
  pointer: false, clicks: false, keys: false, pointerColor: '#facc15', noise: true, separate: false, countdown: 3, timed: false, startAt: '', minutes: 0, maxMb: 0, screen: 0,
  repeat: 'once', days: [1, 2, 3, 4, 5], game: false, before: null, hide: false, hot: true, hotRecord: 'F9', hotPause: 'F10', hotShot: 'F8',
  live: false, liveService: 'youtube', liveServer: '', liveKbps: 4500, liveHeight: 720, liveSave: true,
};
const BITS = { low: 2.5, medium: 5, high: 10, top: 24 };
const PLACES = { tl: [0, 0], tr: [1, 0], bl: [0, 1], br: [1, 1] };
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

export default class ScreenRecorder extends Tool {
  id = 'recorder';

  constructor(app, host, params) {
    super(app, host, params);
    this.o = { ...DEFAULTS, ...(app.settings().tools.recorder ?? {}), timed: false };
    if (!canRecordScreen() && this.o.what === 'screen') this.o.what = app.desktop ? 'grab' : 'camera';
    if (!liveServices(app.desktop).some((s) => s.id === this.o.liveService)) this.o.liveService = liveServices(app.desktop)[0].id;
    this.devices = { audio: [], video: [] };
    this.streams = [];
    this.crop = null;
    this.phase = 'idle'; // idle · ready · waiting · counting · recording · paused · saving
    this.strokes = [];
    this.pen = { on: false, kind: 'pen', color: '#ef4444', width: 5 };
    this.results = [];
    this.input = null;
    this.trail = [];
    this.listDevices();
  }

  open(params) { if (params.what) { this.o.what = params.what; this.render(); } }
  get busy() { return ['recording', 'paused', 'saving', 'waiting'].includes(this.phase); }
  get repeats() { return this.o.timed && this.o.startAt && this.o.repeat !== 'once'; }
  status() { return this.phase === 'recording' ? [['recordDot', t('status.recording')]] : []; }
  key(event) {
    // Held by the system: they arrive from there (holdKeys).
    if (this.held && !this.held.failed.length && [this.o.hotRecord, this.o.hotPause, this.o.hotShot].includes(event.key)) return true;
    if (event.key === 'F9') { if (this.phase === 'ready') this.on_start(); else if (this.busy) this.on_stop(); return true; }
    if (event.key === 'F10' && ['recording', 'paused'].includes(this.phase)) { this.on_pause(); return true; }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && this.strokes.length) { this.strokes.pop(); return true; }
    return false;
  }

  async listDevices() {
    const list = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) ?? [];
    this.devices = { audio: list.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications'), video: list.filter((d) => d.kind === 'videoinput') };
    if (this.app.desktop) this.screens = await native.invoke('screens').catch(() => []);
    if (this.phase === 'idle') this.render();
  }

  option(key, value, element, live = false) {
    if (key.startsWith('pen.')) { this.pen[key.slice(4)] = value; return; }
    if (key === 'what' && this.phase !== 'idle') this.release();
    if (key === 'game') this.gameMode(value);
    else if (key.startsWith('day.')) { const day = Number(key.slice(4)); this.o.days = value ? [...new Set([...this.o.days, day])].sort() : this.o.days.filter((d) => d !== day); }
    else if (key === 'liveKey') { const { services } = this.app.settings(); this.app.updateSettings({ services: { ...services, liveKeys: { ...services.liveKeys, [this.o.liveService]: String(value).trim() } } }, { quiet: true }); return; }
    else this.o[key] = ['fps', 'cameraSize', 'countdown', 'minutes', 'maxMb', 'screen', 'liveKbps', 'liveHeight'].includes(key) ? Number(value) : value;
    if (live) return;
    this.app.updateSettings({ tools: { ...this.app.settings().tools, recorder: { ...this.o, timed: false } } }, { quiet: true });
    // What is shown changes with these: the devices are asked again.
    if (['camera', 'cameraId', 'micId', 'mic', 'system', 'noise', 'fps', 'game'].includes(key) && this.phase === 'ready' && this.o.what !== 'grab') this.changed = true;
    if (['pointer', 'clicks', 'keys', 'game'].includes(key)) this.watchInput();
    if (key.startsWith('hot')) this.holdKeys();
    this.render();
  }

  /** For games: every frame, the best quality, nothing drawn over the picture and the app out of the way. */
  gameMode(on) {
    const { o } = this;
    if (on) {
      const before = Object.fromEntries(['fps', 'quality', 'pointer', 'clicks', 'keys', 'hide', 'hot'].map((k) => [k, o[k]]));
      Object.assign(o, { before, game: true, fps: 60, quality: 'top', pointer: false, clicks: false, keys: false, hide: true, hot: true });
      this.pen.on = false;
    } else Object.assign(o, o.before ?? {}, { before: null, game: false });
  }

  /** The shortcuts work in every program while the recorder is ready or records. */
  async holdKeys() {
    const wanted = this.app.desktop && this.o.hot && this.phase !== 'idle';
    const turn = this.holding = (this.holding ?? Promise.resolve()).then(async () => {
      await this.held?.release();
      this.held = null;
      if (!wanted || this.gone) return;
      const { hotRecord: record, hotPause: pause, hotShot: shot } = this.o;
      const held = await holdShortcuts({ record, pause, shot }, (name) => this.pressed(name));
      this.held = held;
      if (held.failed.length) this.app.notify('error', t('recorder.hotTaken', { keys: held.failed.map((name) => ({ record, pause, shot })[name]).join(', ') }));
    }).catch(() => {});
    await turn;
  }

  pressed(name) {
    if (name === 'record') return this.phase === 'ready' ? this.run('start') : this.run('stop');
    if (name === 'pause' && ['recording', 'paused'].includes(this.phase) && !this.grabbing) return this.run('pause');
    if (name === 'shot' && this.canvas && ['ready', 'recording', 'paused'].includes(this.phase)) return this.run('shot');
    return undefined;
  }

  // ───────────────────────── the sources

  async on_prepare() {
    this.release();
    const { o } = this;
    const md = navigator.mediaDevices;
    const micAsk = { ...(o.micId ? { deviceId: { exact: o.micId } } : {}), noiseSuppression: o.noise, echoCancellation: o.noise, autoGainControl: o.noise };
    const camAsk = { ...(o.cameraId ? { deviceId: { exact: o.cameraId } } : {}), width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: o.fps } };
    try {
      if (o.what === 'screen') {
        this.screen = this.keep(await md.getDisplayMedia({ video: { frameRate: { ideal: o.fps }, cursor: 'always' }, audio: o.system ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false }));
        if (o.game) this.screen.getVideoTracks()[0].contentHint = 'motion';
        this.screen.getVideoTracks()[0].addEventListener('ended', () => { if (this.busy) this.on_stop(); else this.release(); });
      }
      if (o.what === 'camera' || (o.what === 'screen' && o.camera)) this.camera = this.keep(await md.getUserMedia({ video: camAsk }));
      if (o.mic && o.what !== 'grab') this.mic = this.keep(await md.getUserMedia({ audio: micAsk }));
    } catch (error) {
      this.release();
      if (['NotAllowedError', 'AbortError'].includes(error?.name)) { this.app.notify('info', t('record.denied')); return; }
      throw error;
    }
    if (o.what === 'grab') await this.grabPreview();
    this.changed = false;
    this.phase = 'ready';
    this.listDevices();
    this.render();
    await this.startStage();
    await this.holdKeys();
  }

  keep(stream) { this.streams.push(stream); return stream; }

  release() {
    clearInterval(this.watch);
    clearInterval(this.alarm);
    this.ticker?.terminate();
    this.ticker = null;
    for (const s of this.streams) for (const track of s.getTracks()) track.stop();
    this.streams = [];
    this.audio?.close().catch(() => {});
    Object.assign(this, { audio: null, screen: null, camera: null, mic: null, screenVideo: null, cameraVideo: null, crop: null, phase: 'idle', strokes: [], input: null, shots: null });
    this.holdKeys();
    this.render();
  }

  videoOf(stream) {
    const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, autoplay: true, srcObject: stream });
    return video.play().catch(() => {}).then(() => new Promise((resolve) => { if (video.videoWidth) resolve(video); else video.onloadedmetadata = () => resolve(video); }));
  }

  /** The live picture: a canvas with the screen (or the camera) and everything put on it. */
  async startStage() {
    if (this.screen) this.screenVideo = await this.videoOf(this.screen);
    if (this.camera) this.cameraVideo = await this.videoOf(this.camera);
    const base = this.base();
    this.canvas = Object.assign(document.createElement('canvas'), { width: even(base?.videoWidth ?? base?.naturalWidth ?? 1280), height: even(base?.videoHeight ?? base?.naturalHeight ?? 360) });
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.ticker?.terminate();
    this.ticker = new Worker(new URL('../media/ticker-worker.js', import.meta.url));
    this.ticker.onmessage = () => this.draw();
    this.ticker.postMessage(this.o.fps);
    this.watchInput();
    this.meter();
    this.draw();
    this.render();
  }

  base() { return this.screenVideo ?? (this.o.what === 'camera' ? this.cameraVideo : null) ?? this.grabImage ?? null; }

  /** The microphone's level, so the user sees that it hears something. */
  meter() {
    this.audio ??= new AudioContext();
    const list = [this.screen, this.mic].filter((s) => s?.getAudioTracks().length);
    this.analyser = null;
    if (!list.length) return;
    this.analyser = this.audio.createAnalyser();
    this.analyser.fftSize = 512;
    for (const s of list) this.audio.createMediaStreamSource(s).connect(this.analyser);
    this.levels = new Uint8Array(512);
  }

  watchInput() {
    clearInterval(this.watch);
    this.input = null;
    const wanted = this.app.desktop && this.o.what === 'screen' && (this.o.pointer || this.o.clicks || this.o.keys);
    if (!wanted || this.phase === 'idle') return;
    let asking = false;
    this.watch = setInterval(async () => {
      if (asking) return;
      asking = true;
      const s = await native.invoke('input_state', { keys: this.o.keys }).catch(() => null);
      asking = false;
      if (!s) return;
      if (s.buttons && !this.input?.buttons) this.trail.push({ x: s.x, y: s.y, at: performance.now(), button: s.buttons });
      if (s.keys.length) this.keyShown = { text: s.keys.join(' + '), at: performance.now() };
      this.input = s;
    }, 16);
  }

  /** Screen pixels → picture pixels (only a whole screen has a known place). */
  toPicture(x, y) {
    if (this.screen?.getVideoTracks()[0].getSettings().displaySurface !== 'monitor' || !this.screens?.length) return null;
    const { videoWidth: w, videoHeight: h } = this.screenVideo;
    const s = this.screens[this.o.screen] && this.screens.length > 1 ? this.screens[this.o.screen] : this.screens.find((m) => m.primary) ?? this.screens[0];
    if (x < s.x || y < s.y || x >= s.x + s.width || y >= s.y + s.height) return null;
    return { x: ((x - s.x) / s.width) * w, y: ((y - s.y) / s.height) * h };
  }

  // ───────────────────────── one frame

  draw() {
    const { ctx, canvas, o } = this;
    const base = this.base();
    if (!ctx) return;
    const c = this.crop ?? { x: 0, y: 0, w: 1, h: 1 };
    const bw = base?.videoWidth ?? base?.naturalWidth ?? canvas.width;
    const bh = base?.videoHeight ?? base?.naturalHeight ?? canvas.height;
    // While choosing the area the whole screen shows; a recording has the area alone.
    const whole = !this.busy;
    const area = whole ? { x: 0, y: 0, w: 1, h: 1 } : c;
    const W = even(bw * area.w);
    const H = even(bh * area.h);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    if (base) ctx.drawImage(base, bw * area.x, bh * area.y, bw * area.w, bh * area.h, 0, 0, W, H);
    else this.drawWave(W, H);
    const unit = Math.max(1, Math.min(W, H) / 1080);
    ctx.save();
    ctx.translate(-bw * area.x, -bh * area.y);
    this.drawPointer(unit);
    this.drawStrokes(bw, bh, unit);
    ctx.restore();
    if (this.cameraVideo && o.what === 'screen') this.drawCamera(W, H);
    if (o.keys && this.keyShown && performance.now() - this.keyShown.at < 1300) this.drawKeys(W, H, unit);
    this.view(whole);
  }

  /** Sound only: its wave instead of a picture. */
  drawWave(W, H) {
    const { ctx } = this;
    ctx.fillStyle = '#15171c';
    ctx.fillRect(0, 0, W, H);
    if (!this.analyser) return;
    this.analyser.getByteTimeDomainData(this.levels);
    ctx.strokeStyle = '#2dd4bf';
    ctx.lineWidth = 3;
    ctx.beginPath();
    this.levels.forEach((v, i) => ctx.lineTo((i / this.levels.length) * W, H / 2 + ((v - 128) / 128) * H * 0.45));
    ctx.stroke();
  }

  drawPointer(unit) {
    const { ctx, o } = this;
    const at = this.input && this.toPicture(this.input.x, this.input.y);
    if (at && o.pointer) {
      ctx.globalAlpha = 0.4;
      ctx.fillStyle = o.pointerColor;
      ctx.beginPath();
      ctx.arc(at.x, at.y, 34 * unit, 0, 7);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (!o.clicks) return;
    const now = performance.now();
    this.trail = this.trail.filter((x) => now - x.at < 450);
    for (const click of this.trail) {
      const p = this.toPicture(click.x, click.y);
      if (!p) continue;
      const k = (now - click.at) / 450;
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = click.button === 2 ? '#3b82f6' : '#ef4444';
      ctx.lineWidth = 5 * unit;
      ctx.beginPath();
      ctx.arc(p.x, p.y, (12 + 42 * k) * unit, 0, 7);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  drawStrokes(bw, bh, unit) {
    const { ctx } = this;
    for (const s of this.strokes) {
      const px = s.points.map(([x, y]) => [x * bw, y * bh]);
      const [a, b] = [px[0], px[px.length - 1]];
      Object.assign(ctx, { strokeStyle: s.color, fillStyle: s.color, lineWidth: s.width * unit, lineCap: 'round', lineJoin: 'round', globalAlpha: s.kind === 'marker' ? 0.4 : 1 });
      if (s.kind === 'marker') ctx.lineWidth = s.width * unit * 5;
      ctx.beginPath();
      if (s.kind === 'rect') ctx.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
      else if (s.kind === 'ellipse') ctx.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2, 0, 0, 7);
      else if (s.kind === 'line' || s.kind === 'arrow') { ctx.moveTo(...a); ctx.lineTo(...b); } else for (const p of px) ctx.lineTo(...p);
      ctx.stroke();
      if (s.kind === 'arrow') {
        const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
        const size = s.width * unit * 4;
        ctx.beginPath();
        for (const turn of [0, 2.6, -2.6]) ctx.lineTo(b[0] + Math.cos(angle + turn) * size, b[1] + Math.sin(angle + turn) * size);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  drawCamera(W, H) {
    const { ctx, cameraVideo: v, o } = this;
    if (!v.videoWidth) return;
    const round = o.cameraShape !== 'rect';
    const h = (Math.min(W, H) * o.cameraSize) / 100;
    const w = round ? h : (h * v.videoWidth) / v.videoHeight;
    const gap = Math.min(W, H) * 0.025;
    const [px, py] = PLACES[o.cameraPlace];
    const x = px ? W - w - gap : gap;
    const y = py ? H - h - gap : gap;
    const side = Math.min(v.videoWidth, v.videoHeight);
    ctx.save();
    ctx.beginPath();
    if (o.cameraShape === 'circle') ctx.arc(x + w / 2, y + h / 2, h / 2, 0, 7); else ctx.roundRect(x, y, w, h, o.cameraShape === 'rounded' ? h * 0.16 : 0);
    ctx.clip();
    ctx.translate(x + w, y);
    ctx.scale(-1, 1); // as in a mirror
    if (round) ctx.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, w, h); else ctx.drawImage(v, 0, 0, w, h);
    ctx.restore();
  }

  drawKeys(W, H, unit) {
    const { ctx } = this;
    ctx.font = `600 ${34 * unit}px "Segoe UI", "Malgun Gothic", sans-serif`;
    const w = ctx.measureText(this.keyShown.text).width + 48 * unit;
    ctx.globalAlpha = 0.82;
    ctx.fillStyle = '#111827';
    ctx.beginPath();
    ctx.roundRect((W - w) / 2, H - 110 * unit, w, 64 * unit, 14 * unit);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(this.keyShown.text, W / 2, H - 66 * unit);
    ctx.textAlign = 'left';
  }

  /** The canvas on the page, the area's frame and the time. */
  view(whole) {
    if (this.host.hidden) return;
    const box = this.$('.rc-view');
    if (box && this.canvas.parentElement !== box) box.prepend(this.canvas);
    const frame = this.$('.rc-area');
    if (frame) {
      frame.hidden = !whole || !this.crop;
      if (this.crop) Object.assign(frame.style, { left: `${this.crop.x * 100}%`, top: `${this.crop.y * 100}%`, width: `${this.crop.w * 100}%`, height: `${this.crop.h * 100}%` });
    }
    const meter = this.$('.rc-meter b');
    if (meter && this.analyser) { this.analyser.getByteTimeDomainData(this.levels); meter.style.width = `${Math.min(100, (Math.max(...this.levels) - 128) * 1.6)}%`; }
    const time = this.$('.rc-time');
    if (time && this.busy) time.textContent = clock(this.elapsed());
    const line = this.$('.rc-live span');
    if (line) line.textContent = this.liveText();
  }

  bindStage() {
    const box = this.$('.rc-view');
    if (!box || this.o.what === 'audio') return;
    if (this.canvas) box.prepend(this.canvas);
    box.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || this.phase === 'idle') return;
      const r = this.canvas.getBoundingClientRect();
      const area = this.busy ? this.crop ?? { x: 0, y: 0, w: 1, h: 1 } : { x: 0, y: 0, w: 1, h: 1 };
      const at = (x, y) => [area.x + Math.min(1, Math.max(0, (x - r.left) / r.width)) * area.w, area.y + Math.min(1, Math.max(0, (y - r.top) / r.height)) * area.h];
      const first = at(event.clientX, event.clientY);
      event.preventDefault();
      if (this.pen.on) {
        const stroke = { ...this.pen, points: [first] };
        this.strokes.push(stroke);
        pointerDrag(event, { threshold: 0, move: (dx, dy, ev) => { const p = at(ev.clientX, ev.clientY); if (['pen', 'marker'].includes(stroke.kind)) stroke.points.push(p); else stroke.points[1] = p; } });
      } else if (!this.busy && this.o.what !== 'camera') {
        const before = this.crop;
        this.crop = null;
        pointerDrag(event, {
          threshold: 6,
          move: (dx, dy, ev) => { const [x, y] = at(ev.clientX, ev.clientY); this.crop = { x: Math.min(x, first[0]), y: Math.min(y, first[1]), w: Math.max(0.01, Math.abs(x - first[0])), h: Math.max(0.01, Math.abs(y - first[1])) }; },
          end: (ev, moved) => { if (!moved && before) this.crop = null; this.render(); },
        });
      }
    });
  }

  on_whole() { this.crop = null; this.render(); }
  on_pen(kind) { if (this.pen.on && this.pen.kind === kind) this.pen.on = false; else Object.assign(this.pen, { on: true, kind }); this.render(); }
  on_undoStroke() { this.strokes.pop(); }
  on_clearStrokes() { this.strokes = []; }

  // ───────────────────────── recording

  /** Does the picture need the canvas, or can the stream be recorded as it is? */
  needsCanvas() { return Boolean(this.crop || this.cameraVideo || this.strokes.length || this.pen.on || this.o.pointer || this.o.clicks || this.o.keys); }
  elapsed() { return this.startedAt ? (this.pausedAt || performance.now()) / 1000 - this.startedAt / 1000 - (this.pausedFor ?? 0) / 1000 : 0; }

  async on_start() {
    if (this.changed) await this.on_prepare();
    if (this.phase !== 'ready') return;
    if (this.o.live) this.checkLive();
    if (this.o.timed && this.o.startAt) { this.arm(); return; }
    for (let n = this.o.countdown; n > 0; n -= 1) {
      this.phase = 'counting';
      this.count = n;
      this.render();
      await new Promise((r) => setTimeout(r, 1000));
      if (this.phase !== 'counting') return;
    }
    await this.begin();
  }

  /** Waits for the next start. The clock is read again and again: a computer that slept starts late, not never. */
  arm() {
    this.startsAt = nextStart({ at: this.o.startAt, repeat: this.o.repeat, days: this.o.days });
    if (!this.startsAt) return;
    this.phase = 'waiting';
    this.render();
    clearInterval(this.alarm);
    this.alarm = setInterval(() => {
      if (Date.now() < this.startsAt) return;
      clearInterval(this.alarm);
      if (this.phase === 'waiting') this.begin().catch((error) => { this.release(); this.app.showError('error.command', error, this.title()); });
    }, 500);
  }

  async begin() {
    if (this.o.hide && this.app.desktop) await getCurrentWindow().minimize().catch(() => {});
    if (this.o.what === 'grab') { await this.grabStart(); return; }
    const { o } = this;
    this.phase = 'recording';
    this.draw();
    const audio = this.audioTracks();
    const picture = o.what === 'audio' ? [] : this.needsCanvas() || !this.base()?.srcObject ? this.canvas.captureStream(o.fps).getVideoTracks() : this.base().srcObject.getVideoTracks();
    const stream = new MediaStream([...picture, ...audio]);
    this.mimeType = recordingType(picture.length > 0);
    const keep = !o.live || o.liveSave || !picture.length;
    this.main = !keep ? null : this.recorderOf(stream, { mimeType: this.mimeType, videoBitsPerSecond: BITS[o.quality] * 1e6, audioBitsPerSecond: 192_000 });
    this.voice = o.separate && this.mic && picture.length ? this.recorderOf(new MediaStream(this.mic.getAudioTracks().map((x) => x.clone())), { mimeType: recordingType(false), audioBitsPerSecond: 192_000 }) : null;
    Object.assign(this, { startedAt: performance.now(), pausedAt: 0, pausedFor: 0 });
    this.limit = setInterval(() => {
      if (this.phase !== 'recording') return;
      if ((o.timed && o.minutes && this.elapsed() >= o.minutes * 60) || (o.timed && o.maxMb && (this.main?.size ?? 0) >= o.maxMb * 1e6)) this.run('stop');
    }, 250);
    this.render();
    if (o.live && picture.length) await this.goLive(stream);
  }

  // ───────────────────────── live

  liveOptions() {
    const { o } = this;
    const service = liveService(o.liveService);
    return { service, server: service.server || o.liveServer, key: this.app.settings().services.liveKeys[service.id] ?? '', kbps: o.liveKbps, height: o.liveHeight, fps: o.fps };
  }

  /** What is missing is said before the recording starts. */
  checkLive() {
    const { service, server, key } = this.liveOptions();
    if (!server.trim()) throw new Error(t('live.noServer'));
    if (service.server && !key) throw new Error(t('live.noKey'));
    if (this.o.what === 'grab' && service.kind !== 'rtmp') throw new Error(t('live.grabRtmp'));
    if (service.kind === 'rtmp') liveAddress(server, key);
  }

  async goLive(stream) {
    const { service, ...options } = this.liveOptions();
    this.onAir = liveFor(service.kind, { ...options, stream, custom: this.app.settings().ffmpegPath, onState: (state, detail) => this.liveState(state, detail) });
    try { await this.onAir.start(); } catch (error) { this.onAir = null; this.liveState('failed', { message: hideKey(error.message, options.key) }); }
  }

  liveState(state, { message = '', kbps = 0 } = {}) {
    const changed = this.air?.state !== state;
    this.air = { state, kbps, message };
    if (state === 'failed') {
      this.app.notify('error', t('live.failed', { message: message || '—' }));
      // Nothing is recorded either: there is no point in going on.
      if (!this.main && this.phase === 'recording' && !this.grabbing) { this.onAir = null; this.run('stop'); return; }
    }
    if (changed && this.phase !== 'idle') this.render();
  }

  liveText() { return this.air ? `${t(`live.state.${this.air.state}`)}${this.air.state === 'live' && this.air.kbps ? ` · ${(this.air.kbps / 1000).toFixed(1)} Mbps` : ''}` : ''; }

  recorderOf(stream, options) {
    const recorder = new MediaRecorder(stream, options);
    const entry = { recorder, chunks: [], size: 0 };
    recorder.ondataavailable = (ev) => { if (ev.data.size) { entry.chunks.push(ev.data); entry.size += ev.data.size; } };
    entry.done = new Promise((resolve) => { recorder.onstop = () => resolve(new Blob(entry.chunks, { type: recorder.mimeType })); });
    recorder.start(1000);
    return entry;
  }

  /** The computer's sound and the microphone, mixed into one track. Also a single one goes through the
   *  mixer: a computer that plays nothing sends nothing, and the recorder would wait for it in vain. */
  audioTracks() {
    const list = [this.screen, this.mic].filter((s) => s?.getAudioTracks().length);
    if (!list.length) return [];
    this.audio.resume().catch(() => {});
    const out = this.audio.createMediaStreamDestination();
    for (const s of list) this.audio.createMediaStreamSource(s).connect(out);
    return out.stream.getAudioTracks();
  }

  on_pause() {
    if (!this.main) return;
    const all = [this.main, this.voice].filter(Boolean);
    if (this.phase === 'recording') { for (const x of all) x.recorder.pause(); this.pausedAt = performance.now(); this.phase = 'paused'; } else {
      for (const x of all) x.recorder.resume();
      this.pausedFor += performance.now() - this.pausedAt;
      this.pausedAt = 0;
      this.phase = 'recording';
    }
    this.render();
  }

  async on_stop() {
    if (this.phase === 'counting' || this.phase === 'waiting') { clearInterval(this.alarm); this.phase = 'ready'; this.render(); return; }
    if (this.grabbing) { await native.invoke('ffmpeg_stop', { job: this.grabbing, finish: true }); return; }
    if (!['recording', 'paused'].includes(this.phase)) return;
    clearInterval(this.limit);
    const seconds = this.elapsed();
    const { main, voice } = this;
    const wasHidden = this.o.hide && this.app.desktop;
    this.phase = 'saving';
    this.render();
    const live = this.onAir?.stop().catch(() => {});
    this.onAir = null;
    for (const x of [main, voice].filter(Boolean)) if (x.recorder.state !== 'inactive') x.recorder.stop();
    this.main = null;
    this.voice = null;
    this.startedAt = 0;
    try {
      if (main) await this.save(await main.done, seconds);
      if (voice) await this.saveAs(await voice.done, `${t('recorder.voiceName')}-${stamp()}.weba`, 'audio', seconds);
      await live;
    } finally {
      this.after(wasHidden);
    }
  }

  /** The recording is over: a repeated one waits for its next time, otherwise everything is let go. */
  after(wasHidden) {
    this.air = null;
    if (this.repeats && !this.gone && (this.grabImage || this.streams.every((s) => s.getTracks().every((x) => x.readyState === 'live')))) { this.phase = 'ready'; this.arm(); return; }
    this.release();
    if (wasHidden) getCurrentWindow().unminimize().catch(() => {});
  }

  /** Writes the recording: as recorded, or turned into the wanted format by FFmpeg. */
  async save(blob, seconds) {
    const { o } = this;
    const name = `${t(o.what === 'audio' ? 'recorder.soundName' : o.what === 'camera' ? 'recorder.cameraName' : 'recorder.screenName')}-${stamp()}`;
    const ext = recordingExt(blob.type);
    const want = o.what === 'audio' ? { webm: ext, mp4: 'm4a', mkv: 'flac', gif: 'mp3' }[o.format] : o.format;
    const info = await engine.info();
    if (want === ext && info.kind !== 'native') { await this.saveAs(blob, `${name}.${ext}`, o.what === 'audio' ? 'audio' : 'video', seconds); return; }
    if (want !== ext && !info.ready) this.app.notify('info', t('engine.loading'));
    try {
      const ready = await engine.ensure();
      const source = { name: `record.${ext}`, file: blob };
      const kind = o.what === 'audio' ? 'audio' : 'video';
      const path = await resultPath(this.app, `${name}.${want}`, kind);
      const facts = { kind, hasVideo: kind === 'video', hasAudio: true, width: this.canvas?.width ?? 0, height: this.canvas?.height ?? 0, duration: seconds, fps: o.fps };
      const result = await engine.run({
        inputs: [source], target: { ext: want, path }, type: kind === 'audio' ? `audio/${want}` : `video/${want}`, seconds,
        onProgress: (p) => { const bar = this.$('.rc-saving b'); if (bar) bar.style.width = `${p.value * 100}%`; },
        // The same format: only a time index is written, nothing is compressed again.
        build: ({ inputs, output }) => convertSteps({ input: inputs[0], output, format: want, source: facts, encoders: ready.encoders, options: optionsWith({ copy: want === ext || want === 'mkv' && kind === 'video', hardware: this.app.settings().hardware, quality: 85, fps: want === 'gif' ? 12 : o.fps, width: want === 'gif' ? 720 : 0 }) }).map((s) => s.args),
      });
      await this.remember(result.path ? { name: result.path.split(/[\\/]/).pop(), path: result.path } : { name: `${name}.${want}`, file: new File([result.blob], `${name}.${want}`, { type: result.blob.type }) }, kind, seconds);
      if (!result.path) download(result.blob, `${name}.${want}`);
    } catch (error) {
      // The recording is never lost: it is kept as it came.
      await this.saveAs(blob, `${name}.${ext}`, o.what === 'audio' ? 'audio' : 'video', seconds);
      throw error;
    }
  }

  async saveAs(blob, name, kind, seconds = 0) {
    const where = await saveResult(this.app, blob, name, kind);
    await this.remember(this.app.desktop ? { name: where.split(/[\\/]/).pop(), path: where, size: blob.size } : { name, file: new File([blob], name, { type: blob.type }), size: blob.size }, kind, seconds);
  }

  async remember(source, kind, seconds = 0) {
    if (source.path) { await native.allowMedia([source.path]); source.size = await native.invoke('file_size', { path: source.path }).catch(() => 0); } else source.size = source.file.size;
    this.results.unshift({ source, kind, seconds, id: `r${Date.now()}${this.results.length}` });
    this.app.notify('success', t('tools.saved', { name: source.name }));
    this.render();
  }

  result(id) { return this.results.find((r) => r.id === id)?.source; }
  on_play(id) { return this.app.openTool('player', { sources: [this.result(id)] }); }
  on_photo(id) { return this.app.openTool('photo', { sources: [this.result(id)] }); }
  on_editor(id) { return sendToEditor(this.app, [this.result(id)]); }
  on_convert(id) { return this.app.openTool('converter', { sources: [this.result(id)] }); }
  on_reveal(id) { return native.invoke('reveal_path', { path: this.result(id).path }); }
  on_again(id) { const s = this.result(id); return download(s.file, s.name); }

  // ───────────────────────── the system's own way (FFmpeg), where the page cannot capture the screen

  /** FFmpeg's input for the screen: Windows gdigrab, macOS avfoundation, Linux x11grab. */
  grabInput() {
    const { o } = this;
    const s = this.screens?.[o.screen] ?? this.screens?.[0] ?? { x: 0, y: 0, width: 1920, height: 1080 };
    const c = this.crop ?? { x: 0, y: 0, w: 1, h: 1 };
    return grabInputArgs(this.platform(), { x: Math.round(s.x + s.width * c.x), y: Math.round(s.y + s.height * c.y), width: even(s.width * c.w), height: even(s.height * c.h), screen: o.screen, crop: this.crop }, o.fps);
  }

  platform() { const p = navigator.platform; return /Win/i.test(p) ? 'windows' : /Mac/i.test(p) ? 'macos' : 'linux'; }

  async grabPreview() {
    const keep = this.crop;
    this.crop = null;
    const { args, filter } = this.grabInput();
    this.crop = keep;
    const result = await engine.run({ inputs: [], target: { ext: 'png' }, type: 'image/png', build: ({ output }) => [[...args, '-frames:v', '1', ...(filter ? ['-vf', filter] : []), '-update', '1', output]] });
    const image = new Image();
    image.src = URL.createObjectURL(await engine.blob(result, 'image/png'));
    await image.decode();
    this.grabImage = image;
  }

  async grabStart() {
    const { o } = this;
    const { args, filter } = this.grabInput();
    const mics = o.mic ? (await native.invoke('ffmpeg_devices', { custom: this.app.settings().ffmpegPath })).filter((d) => d.kind === 'audio') : [];
    const mic = mics[0];
    const sound = !mic ? [] : { windows: ['-f', 'dshow', '-i', `audio=${mic.id}`], macos: ['-f', 'avfoundation', '-i', `:${mic.id}`], linux: ['-f', 'pulse', '-i', mic.id] }[this.platform()];
    const path = await resultPath(this.app, `${t('recorder.screenName')}-${stamp()}.mkv`, 'video');
    const air = o.live ? this.liveOptions() : null;
    if (air) this.air = { state: 'live', kbps: 0 };
    this.grabbing = `grab${Date.now()}`;
    Object.assign(this, { phase: 'recording', startedAt: performance.now(), pausedAt: 0, pausedFor: 0 });
    this.render();
    try {
      await native.invoke('ffmpeg_run', {
        job: this.grabbing, custom: this.app.settings().ffmpegPath,
        args: [...args, ...sound, ...(air && !sound.length ? ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo'] : []), ...(air ? ['-map', '0:v', ...(sound.length ? ['-map', '1:a'] : [])] : []), ...(filter ? ['-vf', filter] : []), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', ...(sound.length ? ['-c:a', 'aac', '-b:a', '192k'] : []), ...(o.timed && o.minutes ? ['-t', String(o.minutes * 60)] : []), ...(o.timed && o.maxMb ? ['-fs', String(o.maxMb * 1e6)] : []), '-f', 'matroska', path,
          ...(air ? ['-map', '0:v', '-map', '1:a', ...(o.timed && o.minutes ? ['-t', String(o.minutes * 60)] : []), ...liveOutput({ ...air, filter }, liveAddress(air.server, air.key))] : [])],
      });
      await this.remember({ name: path.split(/[\\/]/).pop(), path }, 'video', this.elapsed());
    } catch (error) { throw air ? new Error(hideKey(native.errorText(error), air.key), { cause: error }) : error; } finally { this.grabbing = null; this.startedAt = 0; if (!this.repeats) this.grabImage = null; this.after(o.hide && this.app.desktop); }
  }

  // ───────────────────────── screenshots

  /** The picture now (the area alone, with the drawings). */
  picture() {
    const was = this.phase;
    this.phase = 'recording'; // the area only, as in a recording
    this.draw();
    const copy = Object.assign(document.createElement('canvas'), { width: this.canvas.width, height: this.canvas.height });
    copy.getContext('2d').drawImage(this.canvas, 0, 0);
    this.phase = was;
    return copy;
  }

  async on_shot() {
    const blob = await new Promise((resolve) => this.picture().toBlob(resolve, 'image/png'));
    await this.saveAs(blob, `${t('recorder.shotName')}-${stamp()}.png`, 'image');
  }

  async on_copyShot() {
    const blob = await new Promise((resolve) => this.picture().toBlob(resolve, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    this.app.notify('success', t('recorder.copied'));
  }

  /** A long screenshot: pictures are taken while the user scrolls the shared window, then joined. */
  on_long() {
    if (!this.shots) {
      this.shots = [];
      let last = null;
      const take = () => {
        const canvas = this.picture();
        const ctx = canvas.getContext('2d');
        const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const same = last && image.data.length === last.length && equal(image.data, last);
        if (!same) { this.shots.push({ canvas, image }); last = image.data; }
        const out = this.$('.rc-shots');
        if (out) out.textContent = t('recorder.longCount', { count: this.shots.length });
        if (this.shots.length >= 120) this.on_long();
      };
      take();
      this.longTimer = setInterval(take, 300);
      this.render();
      return undefined;
    }
    clearInterval(this.longTimer);
    const { shots } = this;
    this.shots = null;
    this.render();
    const { parts, height } = stitchPlan(shots.map((s) => s.image));
    const width = shots[0].canvas.width;
    const out = Object.assign(document.createElement('canvas'), { width, height: Math.min(height, 32000) });
    const ctx = out.getContext('2d');
    for (const p of parts) ctx.drawImage(shots[p.index].canvas, 0, p.from, width, p.rows, 0, p.at, width, p.rows);
    return new Promise((resolve) => out.toBlob(resolve, 'image/png')).then((blob) => this.saveAs(blob, `${t('recorder.longName')}-${stamp()}.png`, 'image'));
  }

  // ───────────────────────── drawing the page

  render() {
    const { o, phase } = this;
    const live = phase !== 'idle';
    const going = ['recording', 'paused'].includes(phase);
    const what = [['screen', t('recorder.screen'), 'recordScreen'], ['camera', t('recorder.camera'), 'recordCamera'], ['audio', t('recorder.sound'), 'recordMic'], ...(this.app.desktop ? [['grab', t('recorder.grab'), 'engine']] : [])];
    const pens = [['pen', 'penDraw'], ['marker', 'formatPainter'], ['line', 'lineTool'], ['arrow', 'arrowEnd'], ['rect', 'rectTool'], ['ellipse', 'ellipseTool']];
    const picture = o.what !== 'audio';
    const stage = live ? `<div class="rc-stage"><div class="rc-view ${this.pen.on ? 'drawing' : ''}"><div class="rc-area" hidden></div>${phase === 'counting' ? `<div class="rc-count">${this.count}</div>` : ''}${phase === 'saving' ? `<div class="rc-cover"><p>${e(t('recorder.saving'))}</p><span class="tk-bar rc-saving"><b></b></span></div>` : ''}${phase === 'waiting' ? `<div class="rc-cover"><p>${e(t('recorder.waitingFor', { time: this.startsAt.toLocaleString() }))}</p></div>` : ''}</div></div>
        ${picture ? `<div class="rc-tools">${o.what === 'grab' ? '' : pens.map(([id, glyph]) => btn('pen', glyph, t(`recorder.pen.${id}`), { value: id, small: true, only: true, active: this.pen.on && this.pen.kind === id })).join('')}${o.what === 'grab' ? '' : `<input type="color" data-opt="pen.color" value="${this.pen.color}" title="${e(t('recorder.penColor'))}" />${select('pen.width', [3, 5, 8, 12].map((n) => [n, `${n} px`]), this.pen.width, { glyph: 'lineWeight' })}${btn('undoStroke', 'undo', t('action.undo'), { small: true, only: true })}${btn('clearStrokes', 'eraser', t('recorder.clearDrawing'), { small: true, only: true })}`}<span class="grow"></span>
          ${going || o.what === 'camera' ? '' : `<span class="rc-size">${this.crop && this.canvas ? `${even(this.canvas.width * this.crop.w)}×${even(this.canvas.height * this.crop.h)}` : e(t('recorder.dragArea'))}</span>${btn('whole', 'fullscreen', t('recorder.whole'), { small: true, disabled: !this.crop })}`}</div>` : ''}`
      : emptyState('toolRecorder', t('recorder.emptyTitle'), t('recorder.emptyHint'), btn('prepare', { screen: 'recordScreen', camera: 'recordCamera', audio: 'recordMic', grab: 'engine' }[o.what], t(`recorder.prepare.${o.what}`), { primary: true, disabled: o.what !== 'grab' && !canRecord() }));
    this.frame({
      actions: live && picture ? `${btn('shot', 'snapshot', t('recorder.shot'), { disabled: phase === 'saving' })}${btn('copyShot', 'copy', t('recorder.copyShot'), { disabled: phase === 'saving' })}${o.what === 'screen' ? btn('long', 'longShot', t(this.shots ? 'recorder.longStop' : 'recorder.long'), { active: Boolean(this.shots), disabled: going }) : ''}` : '',
      stage: stage + this.resultsHtml(),
      side: `<div class="tk-tabs rc-what">${seg('what', what, o.what)}</div>${this.sideHtml()}`,
      foot: `<span class="rc-time ${going ? 'on' : ''}">${clock(this.elapsed())}</span><span class="rc-meter" title="${e(t('recorder.level'))}">${icon('recordMic')}<i><b></b></i></span>${this.air ? `<span class="rc-live ${this.air.state}">${icon('liveStream')}<span>${e(this.liveText())}</span></span>` : ''}${this.shots ? `<span class="rc-shots">${e(t('recorder.longCount', { count: this.shots.length }))}</span>` : ''}<span class="grow"></span>
        ${live && !this.busy ? btn('release', 'close', t('recorder.release')) : ''}${going && this.main ? btn('pause', phase === 'paused' ? 'play' : 'pause', t(phase === 'paused' ? 'recorder.resume' : 'recorder.pause')) : ''}
        ${going || phase === 'counting' || phase === 'waiting' ? btn('stop', 'stop', t(going ? 'recorder.stop' : 'confirm.cancel'), { danger: true }) : live ? btn('start', 'recordDot', t(this.o.timed && this.o.startAt ? 'recorder.arm' : o.live ? 'live.start' : 'recorder.start'), { primary: true, disabled: phase === 'saving' }) : btn('prepare', 'recordScreen', t(`recorder.prepare.${o.what}`), { primary: true })}`,
    });
    if (live) this.bindStage();
    this.app.renderStatus();
  }

  on_release() { this.release(); }

  sideHtml() {
    const { o } = this;
    const grab = o.what === 'grab';
    const names = (list) => [['', t('recorder.defaultDevice')], ...list.map((d, i) => [d.deviceId, d.label || `${i + 1}`]).filter(([id]) => id)];
    const screens = (this.screens ?? []).map((s, i) => [i, `${i + 1} — ${s.width}×${s.height}${s.primary ? ' ★' : ''}`]);
    const sound = section(t('recorder.sound'), 'volumeUp', `
        ${o.what === 'screen' ? row(t('recorder.system'), toggle('system', o.system, t('recorder.system'))) : ''}
        ${o.what === 'audio' ? '' : row(t('recorder.mic'), toggle('mic', o.mic, t('recorder.mic')))}
        ${(o.mic || o.what === 'audio') && !grab ? `${row(t('recorder.device'), select('micId', names(this.devices.audio), o.micId, { glyph: 'recordMic' }))}${row(t('recorder.noise'), toggle('noise', o.noise, t('recorder.noise')))}${o.what === 'audio' ? '' : row(t('recorder.separate'), toggle('separate', o.separate, t('recorder.separateTip')))}` : ''}`, { id: 'sound' });
    const camera = grab || o.what === 'audio' ? '' : section(t('recorder.camera'), 'recordCamera', `
        ${o.what === 'screen' ? row(t('recorder.overlay'), toggle('camera', o.camera, t('recorder.overlay'))) : ''}
        ${o.what === 'camera' || o.camera ? row(t('recorder.device'), select('cameraId', names(this.devices.video), o.cameraId, { glyph: 'recordCamera' })) : ''}
        ${o.what === 'screen' && o.camera ? `${row(t('recorder.shape'), select('cameraShape', ['circle', 'rounded', 'rect'].map((x) => [x, t(`recorder.shape.${x}`)]), o.cameraShape, { glyph: 'shapes' }))}${row(t('recorder.place'), select('cameraPlace', Object.keys(PLACES).map((p) => [p, t(`converter.place.${p}`)]), o.cameraPlace, { glyph: 'position' }))}${row(t('recorder.size'), slider('cameraSize', o.cameraSize, 10, 60, { unit: '%' }))}` : ''}`, { id: 'camera' });
    const show = o.what !== 'screen' ? '' : section(t('recorder.show'), 'mouseClick', this.app.desktop ? `
        ${row(t('recorder.pointer'), toggle('pointer', o.pointer, t('recorder.pointer')))}${o.pointer ? row(t('recorder.penColor'), `<input type="color" data-opt="pointerColor" value="${o.pointerColor}" />`) : ''}
        ${row(t('recorder.clicks'), toggle('clicks', o.clicks, t('recorder.clicks')))}${row(t('recorder.keys'), toggle('keys', o.keys, t('recorder.keys')))}
        ${screens.length > 1 ? row(t('recorder.which'), select('screen', screens, o.screen, { glyph: 'tv' })) : ''}<p class="tk-note">${e(t('recorder.showNote'))}</p>` : `<p class="tk-note">${e(t('recorder.desktopOnly'))}</p>`, { id: 'show', open: this.app.desktop });
    const game = o.what !== 'screen' ? '' : section(t('recorder.game'), 'gameMode', `
        ${row(t('recorder.gameOn'), toggle('game', o.game, t('recorder.gameOn')))}<p class="tk-note">${e(t('recorder.gameNote'))}</p>`, { id: 'game' });
    const shortcuts = !this.app.desktop ? '' : section(t('recorder.hot'), 'keyboard', `
        ${row(t('recorder.hotOn'), toggle('hot', o.hot, t('recorder.hotOn')))}${row(t('recorder.hide'), toggle('hide', o.hide, t('recorder.hide')))}
        ${o.hot ? [['hotRecord', 'recordDot'], ['hotPause', 'pause'], ['hotShot', 'snapshot']].map(([key, glyph]) => row(t(`recorder.${key}`), select(key, SHORTCUT_KEYS.map((k) => [k, k]), o[key], { glyph }))).join('') : ''}<p class="tk-note">${e(t('recorder.hotNote'))}</p>`, { id: 'hot', open: false });
    const service = liveService(o.liveService);
    const live = o.what === 'audio' ? '' : section(t('live.title'), 'liveStream', `
        ${row(t('live.on'), toggle('live', o.live, t('live.on')))}
        ${!o.live ? '' : `${row(t('live.service'), select('liveService', liveServices(this.app.desktop).map((s) => [s.id, s.server ? s.name : t(`live.own.${s.id}`)]), o.liveService, { glyph: 'liveStream' }))}
        ${service.server ? '' : row(t('live.server'), text('liveServer', o.liveServer, { placeholder: service.kind === 'rtmp' ? 'rtmp://…' : 'https://…' }))}
        ${row(t('live.key'), text('liveKey', this.app.settings().services.liveKeys[service.id] ?? '', { type: 'password' }))}
        ${row(t('live.height'), select('liveHeight', LIVE_HEIGHTS.map((h) => [h, `${h}p`]), o.liveHeight, { glyph: 'tv' }))}
        ${row(t('live.kbps'), select('liveKbps', LIVE_KBPS.map((k) => [k, `${k / 1000} Mbps`]), o.liveKbps, { glyph: 'speed' }))}
        ${grab ? '' : row(t('live.save'), toggle('liveSave', o.liveSave, t('live.save')))}`}<p class="tk-note">${e(t(this.app.desktop ? 'live.note' : 'live.noteWeb'))}</p>`, { id: 'live', open: o.live });
    return (grab ? section(t('recorder.grab'), 'engine', `${screens.length ? row(t('recorder.which'), select('screen', screens, o.screen, { glyph: 'tv' })) : ''}<p class="tk-note">${e(t('recorder.grabNote'))}</p>`, { id: 'grab' }) : '') + game + sound + camera + show + live
      + section(t('recorder.quality'), 'sparkles', `
        ${grab ? '' : row(t('converter.container'), select('format', (o.what === 'audio' ? [['webm', t('recorder.asRecorded')], ['mp4', 'M4A'], ['gif', 'MP3'], ['mkv', 'FLAC']] : [['webm', 'WebM'], ['mp4', 'MP4'], ['mkv', 'MKV'], ['gif', 'GIF']]), o.format, { glyph: 'file' }))}
        ${o.what === 'audio' ? '' : `${row(t('converter.fps'), select('fps', [5, 10, 15, 24, 30, 50, 60].map((f) => [f, `${f} fps`]), o.fps, { glyph: 'speed' }))}${grab ? '' : row(t('converter.quality'), select('quality', Object.keys(BITS).map((q) => [q, `${t(`recorder.quality.${q}`)} (${BITS[q]} Mbps)`]), o.quality, { glyph: 'sparkles' }))}`}
        ${row(t('recorder.countdown'), select('countdown', [0, 3, 5, 10].map((n) => [n, n ? t('video.seconds', { n }) : t('video.off')]), o.countdown, { glyph: 'clock' }))}`, { id: 'quality' })
      + section(t('recorder.schedule'), 'schedule', `
        ${row(t('recorder.timed'), toggle('timed', o.timed, t('recorder.timed')))}
        ${o.timed ? `${row(t('recorder.startAt'), text('startAt', o.startAt, { type: 'time' }))}${row(t('recorder.repeat'), select('repeat', REPEATS.map((r) => [r, t(`recorder.repeat.${r}`)]), o.repeat, { glyph: 'repeatWeekly' }))}
        ${o.repeat === 'weekly' ? `<div class="rc-days">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<label class="rc-day"><input type="checkbox" data-opt="day.${d}" ${o.days.includes(d) ? 'checked' : ''} /><span>${e(t(`recorder.day.${d}`))}</span></label>`).join('')}</div>` : ''}${row(t('recorder.minutes'), `${number('minutes', o.minutes, { max: 1440 })}<em>${e(t('recorder.min'))}</em>`)}${row(t('recorder.maxMb'), `${number('maxMb', o.maxMb, { max: 100000 })}<em>MB</em>`)}<p class="tk-note">${e(t('recorder.timedNote'))}</p>` : ''}`, { id: 'schedule', open: false }) + shortcuts;
  }

  resultsHtml() {
    if (!this.results.length) return '';
    return `<div class="rc-results" data-scroll="results"><h3>${icon('recent')}<span>${e(t('recorder.results'))}</span></h3>${this.results.map((r) => `<div class="rc-result">${icon({ video: 'fileVideo', audio: 'fileAudio', image: 'fileImage' }[r.kind])}<b title="${e(r.source.path ?? r.source.name)}">${e(r.source.name)}</b><small>${r.seconds ? `${clock(r.seconds)} · ` : ''}${e(formatBytes(r.source.size))}</small><span class="tk-item-actions">
      ${r.kind === 'image' ? btn('photo', 'toolPhoto', t('recorder.toPhoto'), { value: r.id, small: true, only: true }) : btn('play', 'play', t('converter.play'), { value: r.id, small: true, only: true })}${btn('editor', 'clapper', t('tools.toEditor'), { value: r.id, small: true, only: true })}${btn('convert', 'toolConverter', t('recorder.toConverter'), { value: r.id, small: true, only: true })}${r.source.path ? btn('reveal', 'folder', t('tools.reveal'), { value: r.id, small: true, only: true }) : btn('again', 'download', t('tools.download'), { value: r.id, small: true, only: true })}</span></div>`).join('')}</div>`;
  }

  drop(sources) { return this.app.openTool('converter', { sources }); }
  destroy() { this.gone = true; this.onAir?.stop().catch(() => {}); clearInterval(this.limit); clearInterval(this.longTimer); if (this.grabbing) native.invoke('ffmpeg_stop', { job: this.grabbing, finish: true }); this.release(); super.destroy(); }
}

const equal = (a, b) => { for (let i = 0; i < a.length; i += 64) if (a[i] !== b[i]) return false; return true; };

/** FFmpeg's screen input: { args, filter }. */
export function grabInputArgs(platform, { x, y, width, height, screen = 0, crop = null }, fps) {
  const size = `${width}x${height}`;
  if (platform === 'windows') return { args: ['-f', 'gdigrab', '-framerate', String(fps), '-offset_x', String(x), '-offset_y', String(y), '-video_size', size, '-i', 'desktop'], filter: '' };
  if (platform === 'macos') return { args: ['-f', 'avfoundation', '-capture_cursor', '1', '-framerate', String(fps), '-i', `Capture screen ${screen}:none`], filter: crop ? `crop=iw*${crop.w.toFixed(4)}:ih*${crop.h.toFixed(4)}:iw*${crop.x.toFixed(4)}:ih*${crop.y.toFixed(4)}` : '' };
  return { args: ['-f', 'x11grab', '-framerate', String(fps), '-video_size', size, '-i', `:0.0+${Math.max(0, x)},${Math.max(0, y)}`], filter: '' };
}
