// The Video view: a video file, a web or stream address, a camera or the screen through the model frame
// after frame, with tracking
// (track numbers and trails), a counting line (in / out) and a zone (how many are inside now).
// While the model works on one frame the video keeps playing; the next frame taken is the newest
// one ("every frame" instead pauses the video for each frame, for exact results on slow machines).
import { escapeHtml } from '../ui/dom.js';
import { later, t } from '../i18n.js';
import { drawResult } from '../yolo/draw.js';
import { LineCounter, Tracker, zoneCounts } from '../yolo/tracker.js';
import { readBlob, refName, sampleVideoRefs } from '../yolo/source.js';
import { mediaUrl } from '../platform/native.js';
import { PLAYABLE_VIDEO } from '../yolo/dataset.js';
import { FeedError, FrameFeed } from '../yolo/feed.js';
import { actButton, emptyState, menuButton, viewBar } from './common.js';
import { PictureCanvas } from './picture.js';


export class VideoView {
  constructor(app) {
    this.app = app;
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.loop = true;
    this.video.crossOrigin = 'anonymous';
    this.url = null;
    this.stream = null;
    /** A web video played by the <video> itself (its address, through the desktop's server when there is one). */
    this.remote = null;
    /** Frames read with fetch (an MJPEG stream, a snapshot camera, the desktop decoder): yolo/feed.js. */
    this.feed = null;
    /** What is playing: file, address, camera, screen ('' for nothing). */
    this.kind = '';
    this.name = '';
    this.output = null;
    /** The model runs on the frames only after Run (opening a source shows it, nothing more). */
    this.detecting = false;
    this.tracks = [];
    this.tracker = new Tracker();
    this.line = null;
    this.zone = null;
    this.counter = null;
    this.zoneNow = null;
    this.running = false;
    this.busy = false;
    this.frames = 0;
    this.times = [];
    this.fps = 0;
    this.cameras = [];
    this.video.addEventListener('loadedmetadata', () => { this.fitCanvas(); this.refreshBar(); });
    // A stream that changes its frame size (a camera, a feed) is fitted again at its new size.
    this.video.addEventListener('resize', () => { if (this.canvas && (this.canvas.width !== this.video.videoWidth || this.canvas.height !== this.video.videoHeight)) this.fitCanvas(); });
    this.video.addEventListener('ended', () => this.refreshBar());
    // Opened (not run, not playing), the video still shows where it stands: its first frame, or the frame a
    // seek or a step lands on. The frame loop stops while paused, and its one drawing may come before the
    // frame is decoded (a file streamed from the disk): drawn again when the frame is there.
    const still = () => { if (this.canvas && this.video.paused && this.video.videoWidth) this.canvas.draw(); };
    for (const type of ['loadeddata', 'canplay', 'seeked']) this.video.addEventListener(type, still);
  }

  mount(host) {
    this.host = host;
    host.innerHTML = `${this.barHtml()}<div class="view-stage" data-stage></div><div class="view-foot" data-foot></div>`;
    this.stage = host.querySelector('[data-stage]');
    this.canvas = new PictureCanvas(this.stage, (ctx) => this.paint(ctx), {
      zoomChanged: (p) => this.app.zoomChanged(p),
      pointer: (p) => this.app.pointerAt(p),
      toolDone: (kind, points) => this.toolDone(kind, points),
    });
    this.fitCanvas();
    this.renderEmpty();
    this.renderFoot();
    if (this.hasSource() && !this.video.paused) this.loop();
  }

  unmount() {
    this.video.pause();
    this.running = false;
    this.canvas?.destroy();
    this.canvas = null;
    this.host = null;
  }

  /** The frame's size and the chosen way of showing it (Settings: videoFit). */
  fitCanvas() {
    if (!this.canvas) return;
    this.canvas.setFit(this.app.settings().videoFit);
    if (this.video.videoWidth) this.canvas.setSize(this.video.videoWidth, this.video.videoHeight);
  }

  /** The toolbar's fit button: the frame shown the chosen way again, the bar's list showing it. */
  get fitKey() { return 'videoFit'; }
  applyFit() {
    this.fitCanvas();
    const select = this.host?.querySelector('[data-video-fit]');
    if (select) select.value = this.app.settings().videoFit;
  }

  change(target) {
    if (!('videoFit' in target.dataset)) return false;
    this.app.update({ videoFit: target.value }, { quiet: true });
    this.fitCanvas();
    this.app.fitChanged?.();
    return true;
  }

  hasSource() { return Boolean(this.url || this.streamedUrl || this.stream || this.remote); }

  barHtml() {
    const playing = this.hasSource() && !this.video.paused;
    const s = this.app.settings();
    // Opening (file, address, camera, screen), Run, Stop, Before the run and the fit are on the toolbar;
    // the bar keeps the player and the counting.
    return viewBar([
      actButton(playing ? 'pause' : 'play', playing ? 'pause' : 'play', playing ? t('video.pause') : t('video.play'), { disabled: !this.hasSource(), labeled: false })
        + actButton('step', 'stepForward', t('video.step'), { disabled: !this.hasSource() || playing, labeled: false }),
      actButton('tracking', 'tracks', t('video.tracking'), { pressed: s.tracking, tip: t('video.trackingTip') })
        + menuButton('countMenu', this.zone && !this.line ? 'countZone' : 'countLine', t('video.countMenu'), { pressed: Boolean(this.line || this.zone), tip: t('video.countMenuTip') }),
      actButton('snapshot', 'exportImage', t('video.snapshot'), { disabled: !this.hasSource(), labeled: false }),
    ], `<span class="view-note">${escapeHtml(this.name)}</span>`);
  }

  refreshBar() {
    const bar = this.host?.querySelector('.view-bar');
    if (bar) bar.outerHTML = this.barHtml();
  }

  renderEmpty() {
    this.stage.querySelector('.empty-state')?.remove();
    if (this.hasSource()) return;
    this.stage.insertAdjacentHTML('beforeend', emptyState('video', t('video.emptyTitle'), t('video.emptyText'), actButton('open', 'folderOpen', t('video.open'), { primary: true }) + actButton('address', 'globe', t('video.address')) + actButton('camera', 'camera', t('video.camera')) + actButton('screen', 'desktopApp', t('video.screen'))
      // The sample videos (only where they are: not in an installed program).
      + (sampleVideoRefs().length ? `<div class="empty-samples"><span class="muted">${escapeHtml(t('video.samples'))}</span>${sampleVideoRefs().map((r) => actButton('sample', 'video', t(`video.sample.${r.id}`), { value: r.id })).join('')}</div>` : '')));
  }

  renderFoot() {
    const foot = this.host?.querySelector('[data-foot]');
    if (!foot) return;
    const parts = [
      `<span title="${escapeHtml(t('video.fpsTip'))}"><b>${this.fps.toFixed(1)}</b> FPS</span>`,
      `<span>${escapeHtml(t('video.frames'))} <b>${this.frames}</b></span>`,
      `<span>${escapeHtml(t('video.objects'))} <b>${this.output?.result?.detections?.length ?? 0}</b></span>`,
    ];
    if (this.app.settings().tracking) parts.push(`<span>${escapeHtml(t('video.tracks'))} <b>${this.tracks.length}</b> · ${escapeHtml(t('video.ids'))} <b>${this.tracker.nextId - 1}</b></span>`);
    if (this.counter) parts.push(`<span class="count-line">${escapeHtml(t('video.in'))} <b>${this.counter.in}</b> · ${escapeHtml(t('video.out'))} <b>${this.counter.out}</b></span>`);
    if (this.zoneNow) parts.push(`<span class="count-zone">${escapeHtml(t('video.inZone'))} <b>${this.zoneNow.total}</b>${Object.entries(this.zoneNow.byClass).map(([k, v]) => ` · ${escapeHtml(k)} ${v}`).join('')}</span>`);
    if (this.video.duration && Number.isFinite(this.video.duration)) parts.push(`<span class="grow"></span><span>${this.video.currentTime.toFixed(1)} / ${this.video.duration.toFixed(1)} s</span>`);
    foot.innerHTML = parts.join('');
  }

  paint(ctx) {
    if (!this.hasSource() || !this.video.videoWidth) return;
    ctx.drawImage(this.frameCanvas ?? this.video, 0, 0);
    const extra = { tracks: this.app.settings().tracking && this.app.settings().showTrails ? this.tracks : null, line: this.line, zone: this.zone, counts: this.counter ? { in: this.counter.in, out: this.counter.out } : null };
    if (this.output) drawResult(ctx, this.output.result, this.output.geometry, this.app.drawOptions(), extra);
    else drawResult(ctx, { detections: [] }, { srcW: this.video.videoWidth, srcH: this.video.videoHeight }, this.app.drawOptions(), extra);
  }

  async openRef(ref) {
    this.closeSource();
    const name = refName(ref);
    const extension = String(name).split('.').pop().toLowerCase();
    // AVI, WMV, FLV, MPEG-TS … : the page's player cannot, the desktop decoder can (without reading the whole file first).
    // A sample is in the program (read whole, it is small); a path is a file on the computer.
    const onDisk = ref.kind === 'path';
    if (this.app.desktop && onDisk && !PLAYABLE_VIDEO.includes(extension)) return this.openDecoded(ref.path, name);
    // A file on the computer is streamed from the disk (a long video never sits in memory whole);
    // otherwise (the web, a dropped file) the page's own copy is played.
    const streamed = this.app.desktop && onDisk ? await mediaUrl(ref.path) : null;
    if (streamed) this.streamedUrl = streamed;
    else this.url = URL.createObjectURL(await readBlob(ref));
    this.video.srcObject = null;
    this.video.src = streamed ?? this.url;
    if (!await this.whenReady()) {
      this.closeSource();
      if (this.app.desktop && onDisk) return this.openDecoded(ref.path, name);
      this.app.error('error.videoOpen', new Error(t('video.unsupported')));
      this.renderEmpty();
      this.refreshBar();
      return undefined;
    }
    this.name = name;
    this.kind = 'file';
    this.resetRun();
    this.app.log(later('log.video', { name: this.name }));
    this.afterSource();
    return undefined;
  }

  /** Resolves true once the <video> has a frame, false on an error or after `timeout` ms without one. */
  whenReady(timeout = 20000) {
    return new Promise((resolve) => {
      if (this.video.readyState >= 2) { resolve(true); return; }
      let timer = 0;
      const done = (ok) => {
        clearTimeout(timer);
        this.video.removeEventListener('loadeddata', onData);
        this.video.removeEventListener('error', onError);
        resolve(ok);
      };
      const onData = () => done(true);
      const onError = () => done(false);
      timer = setTimeout(() => done(this.video.readyState >= 2), timeout);
      this.video.addEventListener('loadeddata', onData);
      this.video.addEventListener('error', onError);
    });
  }

  /** The desktop's local video server: http://127.0.0.1:port and its token. */
  async server() {
    const info = await this.app.streamServer();
    if (!info?.port) throw new FeedError('NEEDS_DESKTOP', '');
    return { base: `http://127.0.0.1:${info.port}`, token: info.token };
  }

  /** A file or address through the desktop decoder (python/yoloworks_decode.py), as an MJPEG stream. */
  async openDecoded(source, name) {
    this.connecting(name);
    try {
      const { base, token } = await this.server();
      await this.openFeed(`${base}/decode?t=${token}&src=${encodeURIComponent(source)}&loop=1`, name, 'file');
      this.app.log(later('log.videoDecoded', { name }));
    } catch (error) {
      this.failed(error);
    }
  }

  /** Asks for an address (the last ones are offered) and opens it. */
  async askAddress() {
    const recent = this.app.settings().videoAddresses ?? [];
    const value = await this.app.askText({ title: t('video.addressTitle'), label: t('video.addressLabel'), icon: 'globe', value: recent[0] ?? '', suggestions: recent, placeholder: 'https://… · rtsp://… · …/stream.m3u8' });
    if (value?.trim()) await this.openAddress(value);
  }

  /**
   * A web or stream address. On the desktop a web address goes through the local server (so any site
   * or camera can be read): frames (MJPEG, a still picture) or a video the player plays; anything else —
   * RTSP, RTMP, UDP, SRT, HLS, DASH, other formats — through the decoder. On the web: frames or a video the
   * browser plays, when the site allows other pages to read it.
   */
  async openAddress(raw) {
    let address = String(raw ?? '').trim();
    if (!address) return;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(address)) address = `https://${address}`;
    const recent = [address, ...(this.app.settings().videoAddresses ?? []).filter((a) => a !== address)].slice(0, 10);
    this.app.update({ videoAddresses: recent }, { quiet: true });
    this.closeSource();
    this.connecting(address);
    const web = /^https?:\/\//i.test(address);
    const manifest = /\.(m3u8|mpd)(\?|#|$)/i.test(address);
    try {
      if (this.app.desktop) {
        const { base, token } = await this.server();
        if (web && !manifest) {
          const proxied = `${base}/proxy?t=${token}&url=${encodeURIComponent(address)}`;
          if (await this.tryFeed(proxied, address)) return;
          if (await this.playUrl(proxied, address)) return;
        }
        await this.openFeed(`${base}/decode?t=${token}&src=${encodeURIComponent(address)}&loop=1`, address, 'address');
        this.app.log(later('log.videoDecoded', { name: address }));
        return;
      }
      if (!web) throw new FeedError('NEEDS_DESKTOP', address);
      if (!manifest && await this.tryFeed(address, address)) return;
      if (await this.playUrl(address, address)) return;
      throw new FeedError('UNSUPPORTED', address);
    } catch (error) {
      this.failed(error);
    }
  }

  /** Frames from `url` if it gives frames; false if it is a video file instead (NOT_FRAMES). */
  async tryFeed(url, name) {
    try {
      await this.openFeed(url, name, 'address');
      this.app.log(later('log.videoAddress', { name }));
      return true;
    } catch (error) {
      if (error instanceof FeedError && error.code === 'NOT_FRAMES') return false;
      throw error;
    }
  }

  /** A video the <video> plays from `src` (it must allow being read: crossOrigin). */
  async playUrl(src, name) {
    this.video.srcObject = null;
    this.video.src = src;
    if (!await this.whenReady()) {
      this.video.removeAttribute('src');
      this.video.load();
      return false;
    }
    this.remote = src;
    this.name = name;
    this.kind = 'address';
    this.resetRun();
    this.app.log(later('log.videoAddress', { name }));
    this.afterSource();
    return true;
  }

  async openFeed(url, name, kind) {
    const feed = new FrameFeed(url, { onEnd: () => this.feedEnded(feed) });
    await feed.start();
    this.feed = feed;
    this.stream = feed.stream;
    this.video.srcObject = feed.stream;
    this.name = name;
    this.kind = kind;
    this.resetRun();
    await this.video.play().catch(() => {});
    this.afterSource();
  }

  feedEnded(feed) {
    if (this.feed !== feed) return;
    this.app.log(later('log.videoEnded', { name: this.name }));
    this.video.pause();
    this.refreshBar();
    this.renderFoot();
  }

  /** "Connecting: …" in the status bar while an address or the decoder starts. */
  connecting(name) {
    this.name = name;
    this.app.progressStatus(t('video.connecting', { name }));
    this.app.busy(true);
    this.refreshBar();
  }

  /** The reason an address or file did not open, in words. */
  explain(error) {
    if (error instanceof FeedError) {
      const words = {
        NO_PYTHON: t('video.needPackages'), NO_OPENCV: t('video.needPackages'), NEEDS_DESKTOP: t('video.needsDesktop'),
        OPEN_FAILED: t('video.openFailed', { detail: error.message === 'OPEN_FAILED' ? this.name : error.message }), NO_FRAMES: t('video.noFrames'),
        TIMEOUT: t('video.timeout'), UNSUPPORTED: t('video.unsupported'), NOT_FRAMES: t('video.unsupported'),
      };
      return new Error(words[error.code] ?? error.message);
    }
    // fetch() refused by the site (no Access-Control-Allow-Origin) or no network.
    if (error instanceof TypeError && !this.app.desktop) return new Error(t('video.cors'));
    return error;
  }

  failed(error) {
    this.closeSource();
    this.name = '';
    this.app.busy(false);
    this.app.progressStatus('');
    this.renderEmpty();
    this.refreshBar();
    this.app.error('error.videoOpen', this.explain(error));
  }

  /** The screen or a window (the system asks which). */
  async openScreen() {
    if (!navigator.mediaDevices?.getDisplayMedia) { this.app.error('error.screen', new Error(t('video.screenUnsupported'))); return; }
    this.closeSource();
    try {
      this.stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 } }, audio: false });
    } catch (error) {
      this.stream = null;
      this.renderEmpty();
      this.refreshBar();
      if (error?.name !== 'NotAllowedError' && error?.name !== 'AbortError') this.app.error('error.screen', error);
      return;
    }
    const track = this.stream.getVideoTracks()[0];
    // Ended from the system's own "stop sharing" bar.
    track?.addEventListener('ended', () => { if (this.kind === 'screen') this.act('stop'); });
    this.video.srcObject = this.stream;
    this.name = track?.label || t('video.screen');
    this.kind = 'screen';
    this.resetRun();
    await this.video.play().catch(() => {});
    this.app.log(later('log.screen', { name: this.name }));
    this.afterSource();
  }

  async openCamera(deviceId = this.app.settings().cameraId) {
    this.closeSource();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: deviceId ? { deviceId: { exact: deviceId } } : { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    } catch (error) {
      this.stream = null;
      this.app.error('error.camera', error);
      return;
    }
    this.video.srcObject = this.stream;
    const track = this.stream.getVideoTracks()[0];
    this.name = track?.label || t('video.camera');
    this.kind = 'camera';
    this.resetRun();
    await this.video.play().catch(() => {});
    this.app.log(later('log.camera', { name: this.name }));
    this.afterSource();
  }

  afterSource() {
    this.app.busy(false);
    this.app.progressStatus('');
    this.renderEmpty();
    this.refreshBar();
    this.loop();
    this.showFirstFrame();
  }

  /** A paused file shows its first frame once the player has put it on the screen. */
  showFirstFrame() {
    const v = this.video;
    if (!this.canvas || !v.paused || v.srcObject) return;
    v.requestVideoFrameCallback?.(() => this.canvas?.draw());
    for (const wait of [50, 250, 800]) setTimeout(() => { if (v.paused && v.videoWidth) this.canvas?.draw(); }, wait);
  }

  closeSource() {
    this.running = false;
    this.detecting = false;
    this.video.pause();
    this.feed?.stop();
    this.feed = null;
    if (this.stream) for (const tr of this.stream.getTracks()) tr.stop();
    this.stream = null;
    this.remote = null;
    this.kind = '';
    this.video.srcObject = null;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    this.streamedUrl = null;
    this.video.removeAttribute('src');
    this.video.load();
    this.output = null;
    this.frameCanvas = null;
  }

  resetRun() {
    this.tracker = new Tracker({ high: this.app.settings().trackHigh, low: this.app.settings().trackLow, buffer: this.app.settings().trackBuffer });
    this.tracks = [];
    this.counter?.reset();
    this.frames = 0;
    this.times = [];
    this.output = null;
  }

  /** The frame loop: one inference at a time, drawing every screen frame. */
  loop() {
    if (this.running || !this.canvas) return;
    this.running = true;
    const tick = async () => {
      if (!this.running || !this.canvas) return;
      // After each frame the model rests a quarter of the time that frame took: a video never keeps
      // the processor fully busy (other programs stay quick, the computer stays cool).
      if (this.detecting && !this.busy && this.video.readyState >= 2 && !this.video.paused && performance.now() >= (this.restUntil ?? 0)) this.process();
      this.canvas.draw();
      if (this.frames % 5 === 0) this.renderFoot();
      if (this.video.paused) { this.running = false; this.renderFoot(); return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** One frame through the model (the frame is copied, so the drawing matches the result). */
  async process() {
    const engine = await this.app.ensureModel({ quiet: true });
    if (!engine || this.busy) return;
    this.busy = true;
    const started = performance.now();
    const everyFrame = this.app.settings().videoEveryFrame && !this.stream;
    if (everyFrame) this.video.pause();
    try {
      const w = this.video.videoWidth;
      const h = this.video.videoHeight;
      // Two canvases take turns (one is on screen while the other gets the next frame), instead of
      // a new full-size canvas for every frame.
      this.framePool ??= [document.createElement('canvas'), document.createElement('canvas')];
      const next = this.framePool[0] === this.frameCanvas ? this.framePool[1] : this.framePool[0];
      if (next.width !== w || next.height !== h) { next.width = w; next.height = h; }
      next.getContext('2d').drawImage(this.video, 0, 0, w, h);
      const output = await engine.predict(next, this.app.predictOptions());
      this.frameCanvas = next;
      this.output = output;
      this.frames += 1;
      const now = performance.now();
      this.times.push(now);
      while (this.times.length > 1 && now - this.times[0] > 2000) this.times.shift();
      this.fps = this.times.length > 1 ? ((this.times.length - 1) * 1000) / (now - this.times[0]) : 0;
      const s = this.app.settings();
      if (s.tracking && output.result.detections) {
        this.tracker.o = { ...this.tracker.o, high: s.trackHigh, low: s.trackLow, buffer: s.trackBuffer };
        this.tracks = this.tracker.step(output.result.detections);
        if (this.counter) {
          for (const ev of this.counter.step(this.tracks)) this.app.log(later('log.crossing', { id: ev.id, name: ev.name, dir: () => t(`video.${ev.dir}`) }));
        }
      } else this.tracks = [];
      this.zoneNow = this.zone && output.result.detections ? zoneCounts(output.result.detections, this.zone) : null;
      this.app.setCurrent({ name: this.name, ...output, size: [w, h], model: engine.model, engineName: engine.name, backend: engine.backend, fps: this.fps, video: true }, { quiet: this.frames % 6 !== 0 });
    } catch (error) {
      this.closeSource();
      this.refreshBar();
      this.app.error('error.inference', error);
    } finally {
      this.busy = false;
      this.restUntil = performance.now() + (performance.now() - started) * 0.25;
      if (everyFrame && this.hasSource() && this.running) {
        this.video.currentTime = Math.min(this.video.duration || 0, this.video.currentTime + 1 / 30);
        this.video.play().catch(() => {});
      }
    }
  }

  toolDone(kind, points) {
    if (kind === 'line') {
      this.line = [points[0][0], points[0][1], points[1][0], points[1][1]];
      this.counter = new LineCounter(this.line);
      this.app.notify('info', t('video.lineSet'));
    } else {
      this.zone = points;
      this.app.notify('info', t('video.zoneSet'));
    }
    this.refreshBar();
    this.renderFoot();
  }

  settingsChanged() { this.canvas?.redraw(); this.refreshBar(); }
  /** A new model never runs by itself: what the old one found goes, Run starts the new one. */
  modelChanged() { this.clearResult(); }

  hasResult() { return this.detecting || Boolean(this.output); }

  /** Run: the model reads the frames from now on (a file plays). */
  async start() {
    if (!this.hasSource()) return;
    this.detecting = true;
    await this.video.play().catch(() => {});
    this.refreshBar();
    this.loop();
  }

  /** Back to before the run: no more detection, nothing drawn on the frames; a file stops where it is. */
  clearResult() {
    if (!this.hasResult()) return;
    this.detecting = false;
    if (this.kind === 'file' || (this.kind === 'address' && this.remote)) this.video.pause();
    this.resetRun();
    this.app.setCurrent(null);
    this.canvas?.redraw();
    this.refreshBar();
    this.renderFoot();
  }

  async act(act, el) {
    if (act === 'open') {
      const ref = await this.app.pickVideo();
      if (ref) await this.openRef(ref);
    } else if (act === 'address') {
      await this.askAddress();
    } else if (act === 'camera') {
      if (this.kind === 'camera') { this.closeSource(); this.name = ''; this.renderEmpty(); this.refreshBar(); return; }
      await this.chooseCamera();
    } else if (act === 'screen') {
      if (this.kind === 'screen') { this.closeSource(); this.name = ''; this.renderEmpty(); this.refreshBar(); return; }
      await this.openScreen();
    } else if (act === 'sample') {
      const ref = sampleVideoRefs().find((r) => r.id === el?.dataset.value);
      if (ref) await this.openRef(ref);
    } else if (act === 'run') {
      await this.start();
    } else if (act === 'play') {
      await this.video.play().catch(() => {});
      this.refreshBar();
      this.loop();
    } else if (act === 'pause') {
      this.video.pause();
      this.refreshBar();
    } else if (act === 'step') {
      this.video.currentTime = Math.min(this.video.duration || 0, this.video.currentTime + 1 / 30);
      await new Promise((resolve) => this.video.addEventListener('seeked', resolve, { once: true }));
      this.busy = false;
      await this.process();
      this.canvas?.draw();
      this.renderFoot();
    } else if (act === 'stop') {
      this.closeSource();
      this.name = '';
      this.renderEmpty();
      this.refreshBar();
      this.canvas?.redraw();
    } else if (act === 'countMenu') {
      this.app.dropMenu(el, { icon: 'countLine', title: t('video.countMenu') }, [
        { id: 'line', label: t('video.line'), icon: 'countLine', checked: Boolean(this.line), run: () => this.act('line') },
        { id: 'zone', label: t('video.zone'), icon: 'countZone', checked: Boolean(this.zone), run: () => this.act('zone') },
        '-',
        { id: 'reset', label: t('video.reset'), icon: 'refresh', disabled: !this.line && !this.zone, run: () => this.act('resetCounts') },
      ]);
    } else if (act === 'tracking') {
      this.app.update({ tracking: !this.app.settings().tracking });
      this.resetRun();
    } else if (act === 'line') {
      if (this.line) { this.line = null; this.counter = null; this.refreshBar(); this.canvas?.redraw(); return; }
      this.canvas?.startTool('line');
      this.app.notify('info', t('video.lineHow'));
    } else if (act === 'zone') {
      if (this.zone) { this.zone = null; this.zoneNow = null; this.refreshBar(); this.canvas?.redraw(); return; }
      this.canvas?.startTool('zone');
      this.app.notify('info', t('video.zoneHow'));
    } else if (act === 'resetCounts') {
      this.counter?.reset();
      this.tracker.reset();
      this.renderFoot();
    } else if (act === 'snapshot') {
      this.app.saveCanvas(`${(this.name || 'video').replace(/\.[^.]+$/, '')}-${Math.round(this.video.currentTime * 1000)}.png`, this.canvas.snapshot());
    }
  }

  /** The camera list: one camera starts at once, several ask which. */
  async chooseCamera() {
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      this.cameras = devices;
      if (devices.length > 1 && devices[0].label) {
        const choice = await this.app.chooseFrom(t('video.chooseCamera'), devices.map((d, i) => ({ id: d.deviceId, label: d.label || `${t('video.camera')} ${i + 1}`, icon: 'camera' })));
        if (!choice) return;
        this.app.update({ cameraId: choice }, { quiet: true });
        await this.openCamera(choice);
      } else await this.openCamera();
    } catch (error) {
      this.app.error('error.camera', error);
    }
  }

  zoom(percent) { this.canvas?.setZoom(percent); }
  zoomPercent() { return this.canvas?.percent() ?? 100; }
  keyDown(key) {
    if (key === 'escape' && this.canvas?.tool) { this.canvas.cancelTool(); return true; }
    if (key === 'enter' && this.canvas?.tool) { this.canvas.finishTool(); return true; }
    if (key === ' ' && this.hasSource()) { this.act(this.video.paused ? 'play' : 'pause'); return true; }
    return false;
  }

  // The toolbar's Stop (closes the video) and Export (the frame as a picture) act here.
  canStop() { return this.hasSource(); }
  exportable() { return this.hasSource(); }
  exportFrom() { return this.act('snapshot'); }
}
