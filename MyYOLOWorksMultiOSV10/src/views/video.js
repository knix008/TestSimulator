// The Video view: a video file or a camera through the model frame after frame, with tracking
// (track numbers and trails), a counting line (in / out) and a zone (how many are inside now).
// While the model works on one frame the video keeps playing; the next frame taken is the newest
// one ("every frame" instead pauses the video for each frame, for exact results on slow machines).
import { escapeHtml } from '../ui/dom.js';
import { later, t } from '../i18n.js';
import { drawResult } from '../yolo/draw.js';
import { LineCounter, Tracker, zoneCounts } from '../yolo/tracker.js';
import { readBlob, refName } from '../yolo/source.js';
import { actButton, emptyState, viewBar } from './common.js';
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
    this.name = '';
    this.output = null;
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
    this.video.addEventListener('loadedmetadata', () => { this.canvas?.setSize(this.video.videoWidth, this.video.videoHeight); this.refreshBar(); });
    this.video.addEventListener('ended', () => this.refreshBar());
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
    if (this.video.videoWidth) this.canvas.setSize(this.video.videoWidth, this.video.videoHeight);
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

  hasSource() { return Boolean(this.url || this.stream); }

  barHtml() {
    const playing = this.hasSource() && !this.video.paused;
    const s = this.app.settings();
    return viewBar([
      actButton('open', 'folderOpen', t('video.open'), { tip: t('video.openTip') }) + actButton('camera', 'camera', t('video.camera'), { tip: t('video.cameraTip'), pressed: Boolean(this.stream) }),
      actButton(playing ? 'pause' : 'play', playing ? 'pause' : 'play', playing ? t('video.pause') : t('video.play'), { primary: !playing, disabled: !this.hasSource() })
        + actButton('step', 'stepForward', t('video.step'), { disabled: !this.hasSource() || playing, labeled: false })
        + actButton('stop', 'stop', t('video.stop'), { disabled: !this.hasSource(), labeled: false }),
      actButton('tracking', 'tracks', t('video.tracking'), { pressed: s.tracking, tip: t('video.trackingTip') })
        + actButton('line', 'countLine', t('video.line'), { pressed: Boolean(this.line), tip: t('video.lineTip') })
        + actButton('zone', 'countZone', t('video.zone'), { pressed: Boolean(this.zone), tip: t('video.zoneTip') })
        + actButton('resetCounts', 'refresh', t('video.reset'), { labeled: false, disabled: !this.line && !this.zone }),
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
    this.stage.insertAdjacentHTML('beforeend', emptyState('video', t('video.emptyTitle'), t('video.emptyText'), actButton('open', 'folderOpen', t('video.open'), { primary: true }) + actButton('camera', 'camera', t('video.camera'))));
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
    const blob = await readBlob(ref);
    this.url = URL.createObjectURL(blob);
    this.video.srcObject = null;
    this.video.src = this.url;
    this.name = refName(ref);
    this.resetRun();
    await this.video.play().catch(() => {});
    this.app.log(later('log.video', { name: this.name }));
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
    this.resetRun();
    await this.video.play().catch(() => {});
    this.app.log(later('log.camera', { name: this.name }));
    this.afterSource();
  }

  afterSource() {
    this.renderEmpty();
    this.refreshBar();
    this.loop();
  }

  closeSource() {
    this.running = false;
    this.video.pause();
    if (this.stream) for (const tr of this.stream.getTracks()) tr.stop();
    this.stream = null;
    this.video.srcObject = null;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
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
      if (!this.busy && this.video.readyState >= 2 && !this.video.paused) this.process();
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
    const everyFrame = this.app.settings().videoEveryFrame && !this.stream;
    if (everyFrame) this.video.pause();
    try {
      const w = this.video.videoWidth;
      const h = this.video.videoHeight;
      const next = document.createElement('canvas');
      next.width = w;
      next.height = h;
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
  modelChanged() { this.resetRun(); }

  async act(act) {
    if (act === 'open') {
      const ref = await this.app.pickVideo();
      if (ref) await this.openRef(ref);
    } else if (act === 'camera') {
      if (this.stream) { this.closeSource(); this.name = ''; this.renderEmpty(); this.refreshBar(); return; }
      await this.chooseCamera();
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
}
