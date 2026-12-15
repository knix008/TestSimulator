// Device capture: the picture and sound of a USB grabber, a camcorder or a capture card become files.
// The end can be set beforehand; the saved video can be deinterlaced and split where the scene changes.
import { engine } from '../convert/engine.js';
import { convertSteps, optionsWith } from '../convert/args.js';
import { recordingExt, recordingType } from '../media/recorder.js';
import { sceneChanges, sceneRanges } from '../domain/scenes.js';
import * as native from '../platform/native.js';
import { formatBytes, t } from '../i18n.js';
import { icon } from '../icons.js';
import { btn, clock, download, e, emptyState, number, resultPath, row, saveResult, section, select, sendToEditor, slider, stamp, toggle, Tool } from './kit.js';

const DEFAULTS = { videoId: '', audioId: '', size: '1280x720', fps: 30, aspect: 'same', monitor: false, deinterlace: false, denoise: 0, split: false, sensitivity: 60, minutes: 0, format: 'mp4' };
const ASPECTS = { same: 0, '4:3': 4 / 3, '16:9': 16 / 9 };

export default class DeviceCapture extends Tool {
  id = 'capture';

  constructor(app, host, params) {
    super(app, host, params);
    this.o = { ...DEFAULTS, ...(app.settings().tools.capture ?? {}) };
    this.devices = { video: [], audio: [] };
    this.phase = 'idle';
    this.results = [];
    this.on_refresh();
  }

  get busy() { return this.phase === 'recording' || this.phase === 'saving'; }
  key(event) { if (event.key !== 'F9') return false; if (this.phase === 'ready') this.on_start(); else if (this.phase === 'recording') this.on_stop(); return true; }

  async on_refresh() {
    const list = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) ?? [];
    this.devices = { video: list.filter((d) => d.kind === 'videoinput'), audio: list.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications') };
    this.render();
  }

  option(key, value, element, live) {
    this.o[key] = ['fps', 'minutes'].includes(key) ? Number(value) : value;
    if (live) return;
    this.app.updateSettings({ tools: { ...this.app.settings().tools, capture: this.o } }, { quiet: true });
    if (key === 'monitor' && this.video) this.video.muted = !value;
    if (['videoId', 'audioId', 'size', 'fps'].includes(key) && this.phase === 'ready') { this.on_prepare(); return; }
    this.render();
  }

  async on_prepare() {
    this.release();
    const [width, height] = this.o.size.split('x').map(Number);
    const plain = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    const ask = { video: { ...(this.o.videoId ? { deviceId: { exact: this.o.videoId } } : {}), width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: this.o.fps } }, audio: this.o.audioId === 'none' ? false : { ...plain, ...(this.o.audioId ? { deviceId: { exact: this.o.audioId } } : {}) } };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia(ask).catch((error) => { if (ask.audio && error.name === 'NotFoundError') return navigator.mediaDevices.getUserMedia({ ...ask, audio: false }); throw error; });
    } catch (error) {
      if (error.name === 'NotFoundError') { this.app.notify('error', t('capture.noDevice')); return; }
      if (error.name === 'NotAllowedError') { this.app.notify('info', t('record.denied')); return; }
      throw error;
    }
    this.video = Object.assign(document.createElement('video'), { autoplay: true, playsInline: true, muted: !this.o.monitor, srcObject: this.stream });
    this.phase = 'ready';
    await this.on_refresh();
  }

  release() {
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    clearInterval(this.timer);
    Object.assign(this, { stream: null, video: null, phase: 'idle' });
  }
  on_release() { this.release(); this.render(); }

  on_start() {
    this.chunks = [];
    this.recorder = new MediaRecorder(this.stream, { mimeType: recordingType(true), videoBitsPerSecond: 16e6, audioBitsPerSecond: 256_000 });
    this.recorder.ondataavailable = (event) => { if (event.data.size) this.chunks.push(event.data); };
    this.recorder.start(1000);
    this.startedAt = performance.now();
    this.phase = 'recording';
    this.render();
    this.timer = setInterval(() => {
      const s = (performance.now() - this.startedAt) / 1000;
      const el = this.$('.rc-time');
      if (el) el.textContent = clock(s);
      if (this.o.minutes && s >= this.o.minutes * 60) this.on_stop();
    }, 250);
  }

  async on_stop() {
    if (this.phase !== 'recording') return;
    clearInterval(this.timer);
    const seconds = (performance.now() - this.startedAt) / 1000;
    const settings = this.stream.getVideoTracks()[0].getSettings();
    const hasAudio = this.stream.getAudioTracks().length > 0;
    const stopped = new Promise((resolve) => { this.recorder.onstop = resolve; });
    this.recorder.stop();
    this.phase = 'saving';
    this.render();
    await stopped;
    const blob = new Blob(this.chunks, { type: this.recorder.mimeType });
    this.chunks = [];
    try { await this.save(blob, { kind: 'video', width: settings.width, height: settings.height, fps: settings.frameRate ?? this.o.fps, duration: seconds, hasVideo: true, hasAudio }); } finally { this.phase = this.stream ? 'ready' : 'idle'; this.render(); }
  }

  async save(blob, facts) {
    const { o } = this;
    const ext = recordingExt(blob.type);
    const name = `${t('capture.name')}-${stamp()}`;
    try {
      const info = await engine.ensure();
      const source = { name: `capture.${ext}`, file: blob };
      const ranges = o.split ? await this.scenes(source, facts.duration) : [{ from: 0, to: 0 }];
      const shape = ASPECTS[o.aspect];
      for (const [i, range] of ranges.entries()) {
        const file = `${name}${ranges.length > 1 ? `-${String(i + 1).padStart(2, '0')}` : ''}.${o.format}`;
        const path = await resultPath(this.app, file, 'video');
        const options = optionsWith({ ...range, deinterlace: o.deinterlace, denoise: o.denoise, quality: 85, hardware: this.app.settings().hardware, ...(shape ? { width: Math.round(facts.height * shape), height: facts.height, fit: 'stretch' } : {}) });
        const result = await engine.run({ inputs: [source], target: { ext: o.format, path }, type: `video/${o.format}`, seconds: facts.duration, onProgress: (p) => { const bar = this.$('.rc-saving b'); if (bar) bar.style.width = `${((i + p.value) / ranges.length) * 100}%`; }, build: ({ inputs, output }) => convertSteps({ input: inputs[0], output, format: o.format, source: facts, options, encoders: info.encoders }).map((s) => s.args) });
        if (!result.path) download(result.blob, file);
        await this.remember(result.path ? { name: result.path.split(/[\\/]/).pop(), path: result.path } : { name: file, file: new File([result.blob], file, { type: result.blob.type }) });
      }
      if (ranges.length > 1) this.app.notify('success', t('capture.scenes', { count: ranges.length }));
    } catch (error) {
      const where = await saveResult(this.app, blob, `${name}.${ext}`, 'video');
      await this.remember(this.app.desktop ? { name: where.split(/[\\/]/).pop(), path: where } : { name: where, file: new File([blob], where, { type: blob.type }) });
      throw error;
    }
  }

  /** The parts between scene changes, found by FFmpeg's scene score. */
  async scenes(source, duration) {
    const times = await sceneChanges(source, this.o.sensitivity);
    return sceneRanges(times, duration);
  }

  async remember(source) {
    if (source.path) { await native.allowMedia([source.path]); source.size = await native.invoke('file_size', { path: source.path }).catch(() => 0); } else source.size = source.file.size;
    this.results.unshift(source);
    this.app.notify('success', t('tools.saved', { name: source.name }));
  }
  on_play(i) { return this.app.openTool('player', { sources: [this.results[i]] }); }
  on_editor(i) { return sendToEditor(this.app, i === 'all' ? [...this.results].reverse() : [this.results[i]]); }
  on_reveal(i) { return native.invoke('reveal_path', { path: this.results[i].path }); }

  render() {
    const { o, phase } = this;
    const live = phase !== 'idle';
    const names = (list, extra = []) => [['', t('recorder.defaultDevice')], ...list.map((d, i) => [d.deviceId, d.label || `${i + 1}`]).filter(([id]) => id), ...extra];
    const going = phase === 'recording';
    this.frame({
      actions: btn('refresh', 'refresh', t('capture.refresh'), { disabled: this.busy }),
      stage: `${live ? `<div class="rc-stage"><div class="rc-view cp-view" style="${ASPECTS[o.aspect] ? `aspect-ratio:${ASPECTS[o.aspect]}` : ''}">${phase === 'saving' ? `<div class="rc-cover"><p>${e(t('recorder.saving'))}</p><span class="tk-bar rc-saving"><b></b></span></div>` : ''}</div></div>` : emptyState('toolCapture', t('capture.emptyTitle'), t('capture.emptyHint'), btn('prepare', 'toolCapture', t('capture.prepare'), { primary: true }))}
        ${this.results.length ? `<div class="rc-results" data-scroll="results"><h3>${icon('recent')}<span>${e(t('recorder.results'))}</span><span class="grow"></span>${btn('editor', 'clapper', t('tools.toEditor'), { value: 'all', small: true })}</h3>${this.results.map((s, i) => `<div class="rc-result">${icon('fileVideo')}<b title="${e(s.path ?? s.name)}">${e(s.name)}</b><small>${e(formatBytes(s.size))}</small><span class="tk-item-actions">${btn('play', 'play', t('converter.play'), { value: i, small: true, only: true })}${btn('editor', 'clapper', t('tools.toEditor'), { value: i, small: true, only: true })}${s.path ? btn('reveal', 'folder', t('tools.reveal'), { value: i, small: true, only: true }) : ''}</span></div>`).join('')}</div>` : ''}`,
      side: section(t('recorder.device'), 'toolCapture', `
          ${row(t('capture.device'), select('videoId', names(this.devices.video), o.videoId, { glyph: 'recordCamera', disabled: going }))}
          ${row(t('capture.audioDevice'), select('audioId', names(this.devices.audio, [['none', t('converter.noAudio')]]), o.audioId, { glyph: 'recordMic', disabled: going }))}
          ${row(t('capture.size'), select('size', ['640x480', '720x480', '720x576', '1280x720', '1920x1080', '2560x1440', '3840x2160'].map((s) => [s, s.replace('x', '×')]), o.size, { glyph: 'aspectWide', disabled: going }))}
          ${row(t('converter.fps'), select('fps', [24, 25, 30, 50, 60].map((f) => [f, `${f} fps`]), o.fps, { glyph: 'speed', disabled: going }))}
          ${row(t('capture.monitor'), toggle('monitor', o.monitor, t('capture.monitor')))}
          ${row(t('capture.stopAfter'), `${number('minutes', o.minutes, { max: 1440 })}<em>${e(t('recorder.min'))}</em>`)}`, { id: 'device' })
        + section(t('capture.after'), 'save', `
          ${row(t('converter.container'), select('format', [['mp4', 'MP4'], ['mkv', 'MKV'], ['mov', 'MOV'], ['mpg', 'MPEG-2'], ['webm', 'WebM']], o.format, { glyph: 'file' }))}
          ${row(t('capture.aspect'), select('aspect', Object.keys(ASPECTS).map((a) => [a, a === 'same' ? t('capture.aspect.same') : a]), o.aspect, { glyph: 'aspectClassic' }))}
          ${row(t('capture.deinterlace'), toggle('deinterlace', o.deinterlace, t('capture.deinterlace')))}
          ${row(t('capture.denoise'), slider('denoise', o.denoise, 0, 100))}
          ${row(t('capture.split'), toggle('split', o.split, t('capture.split')))}
          ${o.split ? row(t('capture.sensitivity'), slider('sensitivity', o.sensitivity, 1, 100)) : ''}`, { id: 'after' }),
      foot: `<span class="rc-time ${going ? 'on' : ''}">0:00</span><span class="grow"></span>${phase === 'ready' ? btn('release', 'close', t('recorder.release')) : ''}${going ? btn('stop', 'stop', t('capture.stop'), { danger: true }) : live ? btn('start', 'recordDot', t('capture.start'), { primary: true, disabled: phase === 'saving' }) : btn('prepare', 'toolCapture', t('capture.prepare'), { primary: true })}`,
    });
    if (this.video) { this.$('.rc-view')?.prepend(this.video); this.video.play().catch(() => {}); }
    this.app.renderStatus();
  }

  destroy() { this.release(); super.destroy(); }
}
