// The player: video and music of nearly every format. What the browser cannot play by itself FFmpeg
// repackages (or converts) into a temporary copy first. A playlist, subtitles, several sound tracks,
// speed, A-B repeat, an equaliser, picture settings, snapshots and full screen.
import { findSubtitles } from '../features/from-web.js';
import { engine, sourceOf } from '../convert/engine.js';
import { INPUTS, kindOf } from '../convert/formats.js';
import { parseCaptions } from '../domain/captions.js';
import { cueAt, EQ_BANDS, EQ_PRESETS, nextIndex, playArgs, playPlan, readM3u, toM3u } from '../domain/playback.js';
import * as native from '../platform/native.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { btn, clock, dropUrl, e, emptyState, loadImage, number, pickFolder, pickSources, row, saveResult, section, select, sendToEditor, slider, stamp, stem, toggle, Tool, urlOf } from './kit.js';

const SUBTITLES = ['srt', 'vtt', 'ass', 'ssa', 'smi', 'sami', 'sub'];
const DEFAULTS = { volume: 100, repeat: 'none', shuffle: false, eq: false, preset: 'flat', bands: EQ_PRESETS.flat, subSize: 42, subColor: '#ffffff', subPlace: 8, remember: true, places: {} };
const PICTURE = { brightness: 100, contrast: 100, saturation: 100, rotate: 0, flip: false, aspect: 'auto', zoom: 100 };
const ASPECTS = { auto: 'auto', '16:9': '16 / 9', '4:3': '4 / 3', '1:1': '1 / 1', '21:9': '21 / 9', '9:16': '9 / 16' };

export default class MediaPlayer extends Tool {
  id = 'player';

  constructor(app, host, params) {
    super(app, host, params);
    this.o = { ...DEFAULTS, ...(app.settings().tools.player ?? {}) };
    this.list = [];
    this.index = -1;
    this.rate = 1;
    this.picture = { ...PICTURE };
    this.subtitles = { cues: [], name: '', on: true, delay: 0 };
    this.loop = { a: null, b: null };
    this.side = true;
    this.video = Object.assign(document.createElement('video'), { playsInline: true, crossOrigin: 'anonymous', preservesPitch: true });
    const on = (name, fn) => this.video.addEventListener(name, fn);
    on('timeupdate', () => this.tick());
    on('play', () => this.paintButtons());
    on('pause', () => this.paintButtons());
    on('ended', () => this.go(0));
    on('loadedmetadata', () => { if (this.current) this.current.seconds = this.video.duration; this.tick(); });
    on('error', () => { if (this.current && this.video.src) this.fallback(); });
    on('dblclick', () => this.on_fullscreen());
    on('click', () => this.on_play());
    this.render();
  }

  get current() { return this.list[this.index] ?? null; }
  get busy() { return false; }
  open(params) { if (params.sources) return this.add(params.sources, { play: true }); return undefined; }
  drop(sources) { return this.add(sources, { play: true }); }
  saveOptions() { this.app.updateSettings({ tools: { ...this.app.settings().tools, player: this.o } }, { quiet: true }); }

  // ───────────────────────── the list

  async add(sources, { play = false } = {}) {
    const subs = sources.filter((s) => SUBTITLES.includes(s.name.split('.').pop().toLowerCase()));
    const lists = sources.filter((s) => /\.m3u8?$/i.test(s.name));
    const media = sources.filter((s) => ['video', 'audio', 'image'].includes(kindOf(s.name, s.file?.type)) && !lists.includes(s));
    for (const source of lists) {
      const text = await (await engine.blobOf(source)).text();
      const found = readM3u(text, source.path?.replace(/[\\/][^\\/]*$/, '') ?? '');
      if (this.app.desktop) media.push(...found.map((f) => ({ ...sourceOf(f.path), seconds: f.seconds })));
    }
    const first = this.list.length;
    this.list.push(...media.map((source) => ({ source, seconds: source.seconds ?? 0, id: `p${Math.random().toString(36).slice(2)}` })));
    this.render();
    if (media.length && (play || this.index < 0)) await this.start(first);
    if (subs[0]) await this.useSubtitles(subs[0]);
    if (!media.length && !subs.length && !lists.length) this.app.notify('info', t('player.nothing'));
  }

  async on_add() { await this.add(await pickSources(this.app, ['video', 'audio', 'image']), { play: this.index < 0 }); }
  async on_addFolder() {
    const dir = await pickFolder(this.app);
    if (!dir) return;
    const files = await native.invoke('scan_media', { dirs: [dir], extensions: [...INPUTS.video, ...INPUTS.audio], recursive: true });
    await this.add(files.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true })).map((f) => sourceOf(f.path)), { play: this.index < 0 });
  }
  on_pick(index) { return this.start(Number(index)); }
  on_remove(index) {
    const i = Number(index);
    const [gone] = this.list.splice(i, 1);
    dropUrl(gone.source);
    if (i === this.index) { this.stopMedia(); this.index = -1; if (this.list.length) this.start(Math.min(i, this.list.length - 1)); } else if (i < this.index) this.index -= 1;
    this.render();
  }
  on_clear() { this.stopMedia(); this.list = []; this.index = -1; this.render(); }
  async on_saveList() {
    const items = this.list.map((i) => ({ path: i.source.path ?? i.source.name, name: stem(i.source.name), seconds: i.seconds }));
    const where = await saveResult(this.app, new Blob([toM3u(items)], { type: 'audio/x-mpegurl' }), `${t('player.list')}-${stamp()}.m3u8`, 'video');
    this.app.notify('success', t('tools.saved', { name: where.split(/[\\/]/).pop() }));
  }

  stopMedia() {
    this.keepPlace();
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    this.still = null;
    this.preparing = null;
    this.stop?.abort();
    if (this.copy) { if (this.copy.path) native.invoke('scratch_remove', { path: this.copy.path }).catch(() => {}); else URL.revokeObjectURL(this.copy.url); this.copy = null; }
  }

  async start(index, { audioTrack = 0, at = null } = {}) {
    this.stopMedia();
    this.index = index;
    const item = this.current;
    if (!item) return;
    if (audioTrack === 0 && at === null) { this.subtitles = { cues: [], name: '', on: true, delay: 0 }; this.loop = { a: null, b: null }; this.picture = { ...PICTURE }; }
    this.audioTrack = audioTrack;
    this.render();
    if (kindOf(item.source.name, item.source.file?.type) === 'image') {
      this.still = await loadImage(item.source);
      if (this.current === item) this.render();
      return;
    }
    this.connect();
    const resume = at ?? (this.o.remember ? this.o.places[this.keyOf(item)] : 0) ?? 0;
    // With the installed FFmpeg the file is looked at first: a browser plays some files without their sound.
    if (this.app.desktop && (await engine.info()).kind === 'native') {
      item.facts ??= await engine.probe(item.source).catch(() => null);
      if (this.current !== item) return;
      if (item.facts && (audioTrack > 0 || playPlan(item.facts, item.source.name, (type) => this.video.canPlayType(type)) !== 'direct')) { await this.convert(item, resume); this.render(); return; }
      this.render();
    }
    await this.load(await urlOf(item.source), resume);
    this.findSubtitles(item);
  }

  async load(url, at = 0) {
    this.video.src = url;
    this.video.playbackRate = this.rate;
    if (at > 1) this.video.addEventListener('loadedmetadata', () => { if (at < this.video.duration - 3) this.video.currentTime = at; }, { once: true });
    await this.video.play().catch(() => {});
    this.paintButtons();
  }

  /** The browser refused the file: FFmpeg makes a copy it plays. */
  async fallback() {
    const item = this.current;
    if (this.copy || this.preparing) { this.app.notify('error', t('engine.unreadable', { name: item.source.name })); return; }
    try { item.facts ??= await engine.probe(item.source); await this.convert(item, 0); } catch (error) { this.preparing = null; this.render(); if (error.name !== 'AbortError') this.app.notify('error', native.errorText(error)); }
  }

  async convert(item, at) {
    const { facts } = item;
    const plan = playPlan(facts, item.source.name, (type) => this.video.canPlayType(type));
    this.stop = new AbortController();
    this.preparing = { part: 0 };
    this.render();
    const info = await engine.ensure();
    const encoder = ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox'].find((x) => this.app.settings().hardware && info.encoders?.includes(x)) ?? 'libx264';
    const result = await engine.run({
      inputs: [item.source], target: { ext: 'mp4', name: 'play' }, type: 'video/mp4', seconds: facts.duration, signal: this.stop.signal,
      onProgress: (p) => { if (this.preparing) { this.preparing.part = p.value; const bar = this.$('.pl-cover b'); if (bar) bar.style.width = `${p.value * 100}%`; } },
      build: ({ inputs, output }) => [playArgs({ input: inputs[0], output, facts, plan: plan === 'direct' ? 'remux' : plan, audioTrack: this.audioTrack, encoder })],
    });
    if (this.current !== item) { if (result.path) native.invoke('scratch_remove', { path: result.path }).catch(() => {}); return; }
    this.preparing = null;
    if (result.path) { await native.allowMedia([result.path]); this.copy = { path: result.path, url: native.mediaUrl(result.path) }; } else this.copy = { url: URL.createObjectURL(result.blob) };
    this.render();
    await this.load(this.copy.url, at);
    this.findSubtitles(item);
  }

  keyOf(item) { return item.source.path ?? `${item.source.name}:${item.source.size}`; }
  keepPlace() {
    const { current, video } = this;
    if (!current || !this.o.remember || !(video.duration > 60)) return;
    const places = { ...this.o.places };
    delete places[this.keyOf(current)];
    if (video.currentTime > 5 && video.currentTime < video.duration - 10) places[this.keyOf(current)] = Math.round(video.currentTime);
    this.o.places = Object.fromEntries(Object.entries(places).slice(-100));
    this.saveOptions();
  }

  // ───────────────────────── playing

  async go(by) {
    const next = nextIndex(this.list.length, this.index, { repeat: this.o.repeat, shuffle: this.o.shuffle, by });
    if (next === null) { this.paintButtons(); return; }
    if (next === this.index && by === 0) { this.video.currentTime = 0; await this.video.play().catch(() => {}); return; }
    await this.start(next);
  }
  on_prev() { if (this.video.currentTime > 3) { this.video.currentTime = 0; return undefined; } return this.go(-1); }
  on_next() { return this.go(1); }
  async on_play() { if (!this.current) { if (this.list.length) await this.start(0); return; } if (this.video.paused) await this.video.play().catch(() => {}); else this.video.pause(); }
  on_stopPlay() { this.video.pause(); this.video.currentTime = 0; }
  on_back() { this.video.currentTime = Math.max(0, this.video.currentTime - 10); }
  on_forward() { this.video.currentTime += 10; }
  on_frame(by) { this.video.pause(); this.video.currentTime += Number(by) / (this.current?.facts?.fps || 30); }
  on_repeat() { this.o.repeat = { none: 'all', all: 'one', one: 'none' }[this.o.repeat]; this.saveOptions(); this.render(); }
  on_shuffle() { this.o.shuffle = !this.o.shuffle; this.saveOptions(); this.render(); }
  on_mute() { this.video.muted = !this.video.muted; this.paintButtons(); }
  on_side() { this.side = !this.side; this.render(); }
  on_loop() {
    const now = this.video.currentTime;
    if (this.loop.a === null) this.loop.a = now; else if (this.loop.b === null && now > this.loop.a + 0.1) this.loop.b = now; else this.loop = { a: null, b: null };
    this.render();
  }
  async on_fullscreen() {
    const stage = this.$('.pl-view');
    if (document.fullscreenElement) await document.exitFullscreen(); else await stage?.requestFullscreen?.();
  }
  async on_pip() { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await this.video.requestPictureInPicture(); }

  async on_snapshot() {
    const { video, still } = this;
    const canvas = Object.assign(document.createElement('canvas'), { width: video.videoWidth || still?.naturalWidth || 0, height: video.videoHeight || still?.naturalHeight || 0 });
    if (!canvas.width) return;
    canvas.getContext('2d').drawImage(still ?? video, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const where = await saveResult(this.app, blob, `${stem(this.current.source.name)}-${clock(video.currentTime).replace(/:/g, '-')}.png`, 'image');
    this.app.notify('success', t('tools.saved', { name: where.split(/[\\/]/).pop() }));
  }
  on_editor() { this.video.pause(); return sendToEditor(this.app, [this.current.source]); }
  on_convert() { this.video.pause(); return this.app.openTool('converter', { sources: [this.current.source] }); }

  // ───────────────────────── sound

  /** The element's sound goes through the equaliser and a gain that can pass 100 %. */
  connect() {
    if (this.audio) { this.audio.resume().catch(() => {}); return; }
    this.audio = new AudioContext();
    let node = this.audio.createMediaElementSource(this.video);
    this.bands = EQ_BANDS.map((frequency, i) => {
      const f = this.audio.createBiquadFilter();
      Object.assign(f, { type: i === 0 ? 'lowshelf' : i === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking' });
      f.frequency.value = frequency;
      f.Q.value = 1.1;
      node = node.connect(f);
      return f;
    });
    this.gain = this.audio.createGain();
    this.analyser = this.audio.createAnalyser();
    this.analyser.fftSize = 256;
    node.connect(this.gain).connect(this.analyser).connect(this.audio.destination);
    this.applySound();
  }
  applySound() {
    if (!this.audio) return;
    this.bands.forEach((f, i) => { f.gain.value = this.o.eq ? this.o.bands[i] : 0; });
    this.gain.gain.value = (this.o.volume / 100) ** 1.6;
  }

  // ───────────────────────── subtitles

  async on_subFile() { const [source] = await pickSources(this.app, [], { multiple: false, extensions: SUBTITLES }); if (source) await this.useSubtitles(source); }
  async on_subSearch() { const found = await findSubtitles(this.app, this.current?.source); if (found) await this.useSubtitles(found.source); }
  async useSubtitles(source) {
    const ext = source.name.split('.').pop().toLowerCase();
    let text = decode(await (await engine.blobOf(source)).arrayBuffer());
    if (!['srt', 'vtt'].includes(ext)) {
      const result = await engine.run({ inputs: [{ name: source.name, file: new Blob([text]) }], target: { ext: 'srt' }, type: 'text/plain', build: ({ inputs, output }) => [['-i', inputs[0], output]] });
      text = await (await engine.blob(result)).text();
    }
    this.subtitles = { cues: parseCaptions(text), name: source.name, on: true, delay: 0 };
    this.render();
  }
  /** A subtitle file with the same name beside the video is used by itself. */
  async findSubtitles(item) {
    if (!item.source.path || this.subtitles.cues.length) return;
    const base = stem(item.source.path);
    const paths = ['srt', 'vtt', 'smi', 'ass'].map((x) => `${base}.${x}`);
    const there = await native.pathsExist(paths).catch(() => []);
    const found = paths.find((p, i) => there[i]);
    if (found && this.current === item) await this.useSubtitles(sourceOf(found)).catch(() => {});
  }
  async on_subTrack(track) {
    const item = this.current;
    const result = await engine.run({ inputs: [item.source], target: { ext: 'srt' }, type: 'text/plain', build: ({ inputs, output }) => [['-i', inputs[0], '-map', `0:s:${track}`, output]] });
    this.subtitles = { cues: parseCaptions(await (await engine.blob(result)).text()), name: t('player.track', { n: Number(track) + 1 }), on: true, delay: 0 };
    this.render();
  }
  on_subOff() { this.subtitles.on = !this.subtitles.on; this.render(); }

  // ───────────────────────── options

  option(key, value, element, live) {
    if (key === 'seek') { this.video.currentTime = (value / 1000) * (this.video.duration || 0); this.tick(); return; }
    if (key === 'volume') { this.o.volume = value; this.video.muted = false; this.applySound(); if (!live) { this.saveOptions(); this.paintButtons(); } return; }
    if (key === 'rate') { this.rate = Number(value); this.video.playbackRate = this.rate; return; }
    if (key === 'audioTrack') { this.start(this.index, { audioTrack: Number(value), at: this.video.currentTime }); return; }
    if (key === 'subDelay') { this.subtitles.delay = Number(value); this.tick(); return; }
    if (key.startsWith('p.')) { this.picture[key.slice(2)] = key === 'p.rotate' ? Number(value) : value; this.paintPicture(); if (!live && element.type !== 'range') this.render(); return; }
    if (key.startsWith('band.')) { this.o.bands = this.o.bands.map((v, i) => (i === Number(key.slice(5)) ? Number(value) : v)); this.o.preset = 'custom'; this.o.eq = true; this.applySound(); if (!live) { this.saveOptions(); this.render(); } return; }
    if (key === 'preset') { this.o.preset = value; if (EQ_PRESETS[value]) this.o.bands = [...EQ_PRESETS[value]]; this.o.eq = true; } else this.o[key] = value;
    this.applySound();
    this.tick();
    if (live) return;
    this.saveOptions();
    this.render();
  }
  on_resetPicture() { this.picture = { ...PICTURE }; this.paintPicture(); this.render(); }

  key(event) {
    if (event.ctrlKey || event.metaKey || event.altKey || !this.current) return false;
    const { video } = this;
    const run = {
      ' ': () => this.on_play(), k: () => this.on_play(), arrowleft: () => { video.currentTime -= 5; }, arrowright: () => { video.currentTime += 5; }, j: () => this.on_back(), l: () => this.on_forward(),
      arrowup: () => this.changeVolume(5), arrowdown: () => this.changeVolume(-5), m: () => this.on_mute(), f: () => this.on_fullscreen(), n: () => this.on_next(), p: () => this.on_prev(),
      s: () => this.on_snapshot(), a: () => this.on_loop(), c: () => this.on_subOff(), ',': () => this.on_frame(-1), '.': () => this.on_frame(1), home: () => { video.currentTime = 0; }, '[': () => this.changeRate(-0.25), ']': () => this.changeRate(0.25),
    }[event.key.toLowerCase()];
    if (!run) return false;
    run();
    return true;
  }
  changeVolume(by) { this.o.volume = Math.min(200, Math.max(0, this.o.volume + by)); this.applySound(); this.saveOptions(); this.paintButtons(); }
  changeRate(by) { this.rate = Math.min(4, Math.max(0.25, this.rate + by)); this.video.playbackRate = this.rate; this.render(); }

  // ───────────────────────── painting

  tick() {
    const { video, loop } = this;
    if (loop.b !== null && video.currentTime >= loop.b) video.currentTime = loop.a;
    if (this.host.hidden) return;
    const seek = this.$('[data-opt="seek"]');
    if (seek && document.activeElement !== seek) seek.value = video.duration ? (video.currentTime / video.duration) * 1000 : 0;
    const time = this.$('.pl-time');
    if (time) time.textContent = `${clock(video.currentTime)} / ${clock(video.duration || this.current?.seconds || 0)}`;
    const box = this.$('.pl-sub');
    if (box) {
      const text = this.subtitles.on ? cueAt(this.subtitles.cues, video.currentTime, this.subtitles.delay) : '';
      if (box.dataset.text !== text) { box.dataset.text = text; box.innerHTML = text ? `<span>${e(text).replace(/\n/g, '<br />')}</span>` : ''; }
      Object.assign(box.style, { fontSize: `${this.o.subSize / 10}cqh`, color: this.o.subColor, bottom: `${this.o.subPlace}%` });
    }
  }

  paintButtons() {
    const { video } = this;
    const play = this.$('.pl-play');
    if (play) { const on = !video.paused; if (play.dataset.on !== String(on)) { play.dataset.on = String(on); play.innerHTML = icon(on ? 'pause' : 'play'); play.title = t(on ? 'player.pause' : 'player.play'); } }
    const mute = this.$('[data-act="mute"]');
    if (mute) mute.innerHTML = icon(video.muted || !this.o.volume ? 'volumeMute' : 'volumeUp');
    const volume = this.$('[data-opt="volume"]');
    if (volume) { volume.value = this.o.volume; volume.nextElementSibling.textContent = `${this.o.volume}%`; }
    this.wave();
  }

  paintPicture() {
    const { picture: p } = this;
    const el = this.still ?? this.video;
    el.style.filter = `brightness(${p.brightness}%) contrast(${p.contrast}%) saturate(${p.saturation}%)`;
    el.style.transform = `rotate(${p.rotate}deg) scale(${(p.zoom / 100) * (p.flip ? -1 : 1)}, ${p.zoom / 100})`;
    el.style.aspectRatio = ASPECTS[p.aspect];
    el.style.objectFit = p.aspect === 'auto' ? 'contain' : 'fill';
  }

  /** Music has no picture: its spectrum is drawn instead. */
  wave() {
    const canvas = this.$('.pl-wave');
    if (!canvas || this.waving) return;
    const data = new Uint8Array(this.analyser?.frequencyBinCount ?? 0);
    const ctx = canvas.getContext('2d');
    this.waving = true;
    const draw = () => {
      if (!canvas.isConnected || this.video.paused) { this.waving = false; return; }
      this.analyser.getByteFrequencyData(data);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const n = 64;
      for (let i = 0; i < n; i += 1) {
        const h = (data[Math.floor((i / n) ** 1.5 * data.length * 0.8)] / 255) * canvas.height;
        ctx.fillStyle = `hsl(${200 + i * 2}, 80%, 60%)`;
        ctx.beginPath();
        ctx.roundRect(i * (canvas.width / n) + 2, canvas.height - h - 2, canvas.width / n - 4, h + 2, 4);
        ctx.fill();
      }
      requestAnimationFrame(draw);
    };
    draw();
  }

  render() {
    const { o, current, video } = this;
    const music = current && !this.still && kindOf(current.source.name, current.source.file?.type) === 'audio';
    const view = !current ? emptyState('toolPlayer', t('player.emptyTitle'), t('player.emptyHint'), `${btn('add', 'importFile', t('player.add'), { primary: true })}${this.app.desktop ? btn('addFolder', 'folderOpen', t('player.addFolder')) : ''}`)
      : `<div class="pl-view">${music ? `<div class="pl-music">${icon('music')}<b>${e(stem(current.source.name))}</b><canvas class="pl-wave" width="960" height="220"></canvas></div>` : ''}<div class="pl-sub"></div>
        ${this.preparing ? `<div class="rc-cover pl-cover"><p>${e(t('player.preparing'))}</p><span class="tk-bar rc-saving"><b style="width:${this.preparing.part * 100}%"></b></span></div>` : ''}</div>`;
    const loopLabel = this.loop.a === null ? t('player.loopA') : this.loop.b === null ? t('player.loopB', { from: clock(this.loop.a) }) : `${clock(this.loop.a)} – ${clock(this.loop.b)}`;
    const controls = !current ? '' : `<div class="pl-bar"><input type="range" data-opt="seek" min="0" max="1000" step="1" value="0" aria-label="${e(t('player.seek'))}" /><div class="pl-buttons">
        ${btn('prev', 'skipStart', t('player.prev'), { only: true })}${btn('back', 'frameBack', t('player.back'), { only: true })}<button type="button" class="button primary pl-play" data-act="play" title="${e(t('player.play'))}">${icon(video.paused ? 'play' : 'pause')}</button>${btn('forward', 'frameForward', t('player.forward'), { only: true })}${btn('next', 'skipEnd', t('player.next'), { only: true })}
        <span class="pl-time">0:00</span><span class="grow"></span>
        ${btn('repeat', o.repeat === 'one' ? 'freezeFrame' : 'loopPlay', t(`player.repeat.${o.repeat}`), { only: true, active: o.repeat !== 'none' })}${btn('shuffle', 'dice', t('player.shuffle'), { only: true, active: o.shuffle })}${btn('loop', 'abLoop', loopLabel, { only: true, active: this.loop.a !== null })}
        ${select('rate', [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4].map((r) => [r, `${r}x`]), this.rate)}${btn('mute', video.muted ? 'volumeMute' : 'volumeUp', t('player.mute'), { only: true })}<span class="tk-slider pl-volume"><input type="range" data-opt="volume" data-unit="%" min="0" max="200" value="${o.volume}" aria-label="${e(t('player.volume'))}" /><output>${o.volume}%</output></span>
        ${btn('snapshot', 'snapshot', t('player.snapshot'), { only: true })}${music ? '' : btn('pip', 'pip', t('player.pip'), { only: true })}${btn('fullscreen', 'fullscreen', t('player.fullscreen'), { only: true })}</div></div>`;
    this.frame({
      actions: `${current ? `${btn('editor', 'clapper', t('tools.toEditor'))}${btn('convert', 'toolConverter', t('recorder.toConverter'))}` : ''}${btn('side', 'panelRight', t('player.side'), { only: true, active: this.side })}`,
      stage: `<div class="pl-stage">${view}</div>${controls}`,
      side: this.side ? this.sideHtml(music) : '',
    });
    const box = this.$('.pl-view');
    if (box && !music) box.prepend(this.still ?? video);
    if (box && music) box.append(video); // kept in the page, not shown
    video.classList.toggle('hidden-video', Boolean(music));
    this.paintPicture();
    this.tick();
    this.paintButtons();
    this.app.renderStatus();
  }

  sideHtml(music) {
    const { o, current, subtitles: s, picture: p } = this;
    const facts = current?.facts;
    const items = this.list.map((i, n) => `<div class="pl-item ${n === this.index ? 'active' : ''}"><button type="button" data-act="pick" data-value="${n}" title="${e(i.source.path ?? i.source.name)}">${icon(n === this.index ? 'play' : { video: 'fileVideo', audio: 'fileAudio', image: 'fileImage' }[kindOf(i.source.name, i.source.file?.type)] ?? 'file')}<span>${e(i.source.name)}</span><small>${i.seconds ? clock(i.seconds) : ''}</small></button>${btn('remove', 'close', t('action.delete'), { value: n, small: true, only: true })}</div>`).join('');
    return section(t('player.list'), 'playlist', `<div class="pl-list">${items || `<p class="tk-note">${e(t('player.listEmpty'))}</p>`}</div><div class="tk-two">${btn('add', 'importFile', t('player.add'), { small: true })}${this.app.desktop ? btn('addFolder', 'folderOpen', t('player.addFolder'), { small: true }) : ''}${btn('saveList', 'save', t('player.saveList'), { small: true, disabled: !this.list.length })}${btn('clear', 'clear', t('burner.clear'), { small: true, disabled: !this.list.length })}</div>`, { id: 'list' })
      + (music || !current ? '' : section(t('player.subtitles'), 'subtitleTrack', `
        <div class="tk-two">${btn('subFile', 'captionImport', t('player.subFile'), { small: true })}${btn('subOff', 'captions', t(s.on ? 'player.subHide' : 'player.subShow'), { small: true, disabled: !s.cues.length })}${btn('subSearch', 'subtitleSearch', t('subs.title'), { small: true })}</div>
        ${s.name ? `<p class="tk-note">${e(s.name)} (${s.cues.length})</p>` : ''}${facts?.subtitles ? `<div class="tk-two">${Array.from({ length: facts.subtitles }, (x, i) => btn('subTrack', 'subtitleTrack', t('player.track', { n: i + 1 }), { value: i, small: true })).join('')}</div>` : ''}
        ${row(t('player.subSize'), slider('subSize', o.subSize, 20, 100))}${row(t('player.subPlace'), slider('subPlace', o.subPlace, 0, 85, { unit: '%' }))}${row(t('recorder.penColor'), `<input type="color" data-opt="subColor" value="${o.subColor}" />`)}${row(t('player.subDelay'), `${number('subDelay', s.delay, { min: -600, max: 600, step: 0.1 })}<em>${e(t('burner.seconds'))}</em>`)}`, { id: 'subs' }))
      + section(t('player.sound'), 'eqSliders', `${facts?.audioTracks > 1 ? row(t('player.audioTrack'), select('audioTrack', Array.from({ length: facts.audioTracks }, (x, i) => [i, t('player.track', { n: i + 1 })]), this.audioTrack, { glyph: 'trackAudio' })) : ''}
        ${row(t('player.eq'), toggle('eq', o.eq, t('player.eq')))}${row(t('player.preset'), select('preset', [...Object.keys(EQ_PRESETS), 'custom'].map((k) => [k, t(`player.preset.${k}`)]), o.preset, { glyph: 'eqSliders' }))}
        <div class="pl-eq ${o.eq ? '' : 'off'}">${EQ_BANDS.map((f, i) => `<label title="${f} Hz"><input type="range" data-opt="band.${i}" min="-12" max="12" step="1" value="${o.bands[i]}" aria-label="${f} Hz" /><small>${f >= 1000 ? `${f / 1000}k` : f}</small></label>`).join('')}</div>`, { id: 'sound', open: Boolean(music) })
      + (music || !current ? '' : section(t('player.picture'), 'adjustSliders', `${row(t('converter.brightness'), slider('p.brightness', p.brightness, 0, 200, { unit: '%' }))}${row(t('converter.contrast'), slider('p.contrast', p.contrast, 0, 200, { unit: '%' }))}${row(t('converter.saturation'), slider('p.saturation', p.saturation, 0, 200, { unit: '%' }))}${row(t('player.zoom'), slider('p.zoom', p.zoom, 50, 300, { unit: '%' }))}
        ${row(t('capture.aspect'), select('p.aspect', Object.keys(ASPECTS).map((a) => [a, a === 'auto' ? t('capture.aspect.same') : a]), p.aspect, { glyph: 'aspectWide' }))}${row(t('player.rotate'), select('p.rotate', [0, 90, 180, 270].map((a) => [a, `${a}°`]), p.rotate, { glyph: 'rotateCw' }))}${row(t('player.flip'), toggle('p.flip', p.flip, t('player.flip')))}<div class="tk-two">${btn('resetPicture', 'undo', t('player.reset'), { small: true })}</div>`, { id: 'picture', open: false }))
      + section(t('player.options'), 'gear', `${row(t('player.remember'), toggle('remember', o.remember, t('player.remember')))}<p class="tk-note">${e(t('player.keys'))}</p>`, { id: 'options', open: false });
  }

  destroy() { this.stopMedia(); this.audio?.close().catch(() => {}); for (const item of this.list) dropUrl(item.source); super.destroy(); }
}

/** A subtitle file's text: UTF-8 or UTF-16 when it says so, else the Korean code page. */
function decode(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); } catch { return new TextDecoder('euc-kr').decode(buffer); }
}
