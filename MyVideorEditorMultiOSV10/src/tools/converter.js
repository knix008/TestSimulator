// The converter: a queue of video, sound and picture files, a preset or a format with its settings,
// and an edit of each file (cut, crop, turn, repair, subtitles, logo). FFmpeg does the work.
import { engine } from '../convert/engine.js';
import { convertSteps, joinArgs, optionsWith, resultSeconds } from '../convert/args.js';
import { AUDIO_CODECS, AUDIO_FORMATS, formatOf, IMAGE_FORMATS, INPUT_EXTENSIONS, kindOf, PRESET_GROUPS, PRESETS, presetOf, VIDEO_CODECS, VIDEO_FORMATS } from '../convert/formats.js';
import * as native from '../platform/native.js';
import { formatBytes, t } from '../i18n.js';
import { icon } from '../icons.js';
import { pointerDrag } from '../ui/dom.js';
import { noiseModel } from '../ai/noise.js';
import { languageName, languageOptions } from '../ai/languages.js';
import { splitOptions, upscaled } from '../convert/upscale.js';
import { languageOfName, trackCodec, utf8Subtitles } from '../convert/subtitles.js';
import { findSubtitles, fromAddress } from '../features/from-web.js';
import { getLanguage } from '../i18n.js';
import { btn, clock, download, dropUrl, e, emptyState, named, number, parseClock, pickFolder, pickSources, readyEngine, resultFolder, resultPath, row, section, seg, select, sendToEditor, slider, stem, text, toggle, Tool, urlOf } from './kit.js';

const EDITS = { from: 0, to: 0, crop: null, rotate: 0, flipH: false, flipV: false, speed: 1, volume: 1, normalize: false, audioDenoise: false, aiNoise: '', keepSubtitles: true, noAudio: false, stabilize: 0, denoise: 0, sharpen: 0, deinterlace: false, brightness: 0, contrast: 0, saturation: 0, grey: false, audioTrack: 0 };
const SUBTITLE_FILES = ['srt', 'ass', 'ssa', 'vtt', 'smi', 'sub'];
const SIZES = [0, 2160, 1440, 1080, 720, 576, 480, 360, 240];
const RATES = [0, 12, 15, 23.976, 24, 25, 29.97, 30, 50, 59.94, 60];
const CROPS = { free: 0, '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5, '4:3': 4 / 3 };
let seq = 0;

export default class Converter extends Tool {
  id = 'converter';

  constructor(app, host, params) {
    super(app, host, params);
    this.items = [];
    const saved = app.settings().tools.converter ?? {};
    this.preset = presetOf(saved.preset) ? saved.preset : 'mp4-1080';
    this.group = presetOf(this.preset).group;
    this.format = formatOf(presetOf(this.preset).format).id;
    this.options = { ...(presetOf(this.preset).options) };
    this.rateMode = this.modeOf(this.options);
    this.tab = 'format';
    this.join = false;
    this.selected = null;
    this.ratio = 'free';
    this.running = null;
  }

  open(params) { if (params.sources) return this.add(params.sources); if (params.preset) this.on_preset(params.preset); return undefined; }
  get busy() { return Boolean(this.running); }
  status() { return this.items.length ? [['listTool', t('converter.count', { count: this.items.length })]] : []; }
  item(id = this.selected) { return this.items.find((x) => x.id === id) ?? null; }
  modeOf(options) { return options.targetMb ? 'size' : options.bitrate ? 'bitrate' : 'quality'; }

  // ───────────────────────── files

  drop(sources) { return this.add(sources); }
  async on_add() { return this.add(await pickSources(this.app)); }
  async on_addLink() { const source = await fromAddress(this.app); return source ? this.add([source]) : undefined; }
  async on_addFolder() {
    const dir = await pickFolder(this.app, this.app.settings().lastDirectory ?? '');
    if (!dir) return undefined;
    const found = await native.invoke('scan_media', { dirs: [dir], extensions: INPUT_EXTENSIONS, recursive: true });
    return this.add(found.map((f) => ({ name: f.name, path: f.path, size: f.size })));
  }

  async add(sources) {
    const known = sources.filter((s) => kindOf(s.name, s.file?.type));
    if (sources.length > known.length) this.app.notify('error', t('notice.unsupportedFile', { name: sources.find((s) => !known.includes(s)).name }));
    if (!known.length) return;
    const info = await readyEngine(this.app, (value) => this.loading(value)).finally(() => { this.loadingValue = null; });
    if (!info) { this.render(); return; }
    this.encoders = info.encoders;
    const items = known.map((source) => ({ id: `c${seq += 1}`, source, facts: null, edit: { ...EDITS }, state: 'reading', value: 0, result: null, error: '', subtitles: null, tracks: [], logo: null, logoPlace: 'br' }));
    this.items.push(...items);
    this.selected ??= items[0].id;
    this.render();
    for (const item of items) {
      try {
        item.facts = await engine.probe(item.source);
        item.state = 'ready';
        await this.thumb(item);
      } catch (error) { item.state = 'failed'; item.error = native.errorText(error); }
      if (item.id === this.selected) this.render(); else this.drawRow(item);
    }
    this.$('[data-act="start"]')?.removeAttribute('disabled');
  }

  loading(value) { this.loadingValue = value; const bar = this.$('.tk-loading b'); if (bar) bar.style.width = `${value * 100}%`; else this.render(); }

  /** A small picture for the list: the file itself, or a frame FFmpeg takes from it. */
  async thumb(item) {
    if (item.facts.kind === 'audio') return;
    try {
      const { source } = item;
      if (/\.(jpe?g|png|webp|gif|bmp|avif|svg)$/i.test(source.name)) item.picture = await urlOf(source);
      else {
        const at = Math.min(item.facts.duration * 0.1 || 0, 5);
        const result = await engine.run({ inputs: [source], target: { ext: 'jpg' }, type: 'image/jpeg', build: ({ inputs, output }) => [[...(at ? ['-ss', String(at)] : []), '-i', inputs[0], '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', '-update', '1', output]] });
        item.picture = URL.createObjectURL(await engine.blob(result, 'image/jpeg'));
      }
    } catch { /* no picture: the icon stays */ }
  }

  on_select(id) { if (this.selected === id) return; this.selected = id; this.render(); }
  on_edit(id) { this.selected = id; this.tab = 'edit'; this.render(); }
  on_remove(id) { const item = this.item(id); if (!item || item.state === 'running') return; dropUrl(item.source); this.items = this.items.filter((x) => x !== item); if (this.selected === id) this.selected = this.items[0]?.id ?? null; this.render(); }
  on_clear() { this.items = this.items.filter((x) => x.state === 'running'); this.joined = null; this.selected = this.items[0]?.id ?? null; this.render(); }

  // ───────────────────────── settings

  on_preset(id) {
    const preset = presetOf(id);
    if (!preset) return;
    this.preset = id;
    this.group = preset.group;
    this.format = formatOf(preset.format).id;
    this.options = { ...preset.options };
    this.rateMode = this.modeOf(this.options);
    this.app.updateSettings({ tools: { ...this.app.settings().tools, converter: { preset: id } } }, { quiet: true });
    this.render();
  }

  option(key, value, element, live = false) {
    if (key === 'tab') { this.tab = value; this.render(); return; }
    if (key === 'group') { this.on_preset(PRESETS.find((p) => p.group === value).id); return; }
    if (key === 'format') { this.format = value; this.options = { ...this.options, vcodec: '', acodec: '', copy: false }; this.render(); return; }
    if (key === 'rateMode') { this.rateMode = value; this.options = { ...this.options, bitrate: value === 'bitrate' ? 4000 : 0, targetMb: value === 'size' ? 25 : 0 }; this.render(); return; }
    if (key === 'join') { this.join = value; this.render(); return; }
    if (key === 'hardware') { this.app.updateSettings({ hardware: value }, { quiet: true }); return; }
    if (key.startsWith('edit.')) { this.editOption(key.slice(5), value, live); return; }
    const plain = typeof value === 'string' && value !== '' && key !== 'title' && !Number.isNaN(Number(value)) ? Number(value) : value;
    this.options = { ...this.options, [key]: plain, ...(key === 'height' ? { width: 0 } : {}) };
    if (!live && ['vcodec', 'copy', 'noAudio', 'height', 'aiScale'].includes(key)) this.render();
  }

  editOption(key, value, live) {
    const item = this.item();
    if (!item) return;
    if (key === 'from' || key === 'to') {
      const s = parseClock(value);
      if (s !== null) item.edit[key] = Math.min(s, item.facts.duration || s);
      if (item.edit.to && (item.edit.to <= item.edit.from || item.edit.to >= item.facts.duration - 0.05)) item.edit.to = 0;
      this.$(`[data-opt="edit.${key}"]`).value = clock(item.edit[key] || (key === 'to' ? item.facts.duration : 0), true);
      return;
    }
    if (key === 'ratio') { this.ratio = value; this.setRatio(); return; }
    if (key === 'logoPlace') { item.logoPlace = value; return; }
    if (key.startsWith('track.')) { item.tracks[Number(key.slice(6))].language = value; return; }
    item.edit[key] = typeof value === 'string' && !Number.isNaN(Number(value)) ? Number(value) : value;
    if (!live) this.drawRow(item);
    this.look(item);
  }

  on_turn(value) { const item = this.item(); item.edit.rotate = (item.edit.rotate + Number(value) + 360) % 360; this.look(item); }
  on_flip(value, button) { const item = this.item(); item.edit[value] = !item.edit[value]; button.classList.toggle('active', item.edit[value]); this.look(item); }
  on_resetEdit() { const item = this.item(); Object.assign(item, { edit: { ...EDITS }, subtitles: null, tracks: [], logo: null }); this.ratio = 'free'; this.render(); }
  on_editAll() {
    const from = this.item();
    for (const item of this.items) if (item !== from) Object.assign(item, { edit: { ...from.edit, from: 0, to: 0, crop: from.edit.crop ? { ...from.edit.crop } : null }, subtitles: from.subtitles, logo: from.logo, logoPlace: from.logoPlace });
    this.app.notify('success', t('converter.appliedAll'));
  }
  on_markFrom() { const v = this.$('.tk-edit video, .tk-edit audio'); if (v) this.editOption('from', v.currentTime.toFixed(2)); }
  on_markTo() { const v = this.$('.tk-edit video, .tk-edit audio'); if (v) this.editOption('to', v.currentTime.toFixed(2)); }
  async on_subtitles() { const [source] = await pickSources(this.app, [], { multiple: false, extensions: SUBTITLE_FILES }); if (source) { this.item().subtitles = source; this.render(); } }
  /** Subtitle files that become tracks of the video. */
  async on_track() { this.addTracks(await pickSources(this.app, [], { extensions: SUBTITLE_FILES })); }
  addTracks(sources, language = '') { this.item().tracks.push(...sources.map((source) => ({ source, language: language || languageOfName(source.name) || getLanguage() }))); this.render(); }
  on_noTrack(n) { this.item().tracks.splice(Number(n), 1); this.render(); }
  async on_findTrack() { const item = this.item(); const found = await findSubtitles(this.app, item.source); if (found) { item.tracks.push(found); this.render(); } }
  async on_logo() { const [source] = await pickSources(this.app, ['image'], { multiple: false }); if (source) { this.item().logo = source; this.render(); } }
  on_noSubtitles() { this.item().subtitles = null; this.render(); }
  on_noLogo() { this.item().logo = null; this.render(); }

  // ───────────────────────── converting

  optionsFor(item) {
    const changed = Object.fromEntries(Object.entries(item.edit).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(EDITS[k])));
    return { ...optionsWith({ ...this.options, keepSubtitles: true, ...changed }), hardware: Boolean(this.app.settings().hardware), logoPlace: item.logoPlace };
  }

  on_start() {
    const list = this.items.filter((x) => x.facts && x.state !== 'running');
    return this.join && list.length > 1 ? this.joinAll(list) : this.convert(list);
  }
  on_stop() { this.running?.abort(); }

  async convert(list) {
    if (this.running || !list.length) return;
    const info = await readyEngine(this.app);
    if (!info) return;
    if (this.scale && !await this.app.ai.ensurePack({ photo: 'upscale' }, t('converter.aiScale'))) return;
    this.running = new AbortController();
    const { signal } = this.running;
    for (const item of list) Object.assign(item, { state: 'waiting', value: 0, error: '' });
    this.render();
    const queue = [...list];
    const work = async () => {
      while (queue.length && !signal.aborted) {
        const item = queue.shift();
        item.state = 'running';
        this.drawRow(item);
        try {
          item.result = await this.one(item, info, signal, (p) => { item.value = p.value; item.speed = p.speed; item.left = p.left; this.progress(item); });
          item.state = 'done';
        } catch (error) {
          item.state = error?.name === 'AbortError' ? 'ready' : 'failed';
          item.error = item.state === 'failed' ? native.errorText(error) : '';
          if (item.error) console.warn('convert', item.source.name, item.error);
        }
        this.drawRow(item);
      }
    };
    await Promise.all(Array.from({ length: info.kind === 'native' && !this.scale ? 2 : 1 }, work));
    for (const item of queue) item.state = 'ready';
    this.running = null;
    this.render();
    const done = list.filter((x) => x.state === 'done').length;
    const failed = list.filter((x) => x.state === 'failed').length;
    if (done || failed) this.app.notify(failed ? 'error' : 'success', failed ? t('converter.someFailed', { done, failed }) : t('converter.allDone', { done }));
  }

  /** How many times larger the AI makes pictures and videos (0: not). */
  get scale() { return formatOf(this.format).kind === 'audio' || this.options.copy ? 0 : Number(this.options.aiScale) || 0; }

  /** One FFmpeg run over `source` with the files its options need. */
  async pass({ source, facts, format, options, item, path = null, tracks = [], overlay = true, info, signal, onProgress }) {
    const o = { ...options };
    const burned = overlay && item.subtitles ? await utf8Subtitles(item.subtitles, engine.blobOf.bind(engine), LEGACY()) : null;
    const model = o.aiNoise && facts.hasAudio && !o.noAudio ? await noiseModel(o.aiNoise) : null;
    const files = await Promise.all(tracks.map((x) => utf8Subtitles(x.source, engine.blobOf.bind(engine), LEGACY())));
    const extra = [['subtitles', burned], ['logo', overlay ? item.logo : null], ['noiseModel', model]].filter(([, file]) => file);
    return engine.run({
      inputs: [source, ...extra.map(([, file]) => file), ...files], target: { ext: format.ext, path }, type: mimeOf(format), seconds: resultSeconds(facts, o), signal, onProgress, needsFont: Boolean(burned),
      build: ({ inputs, output, passlog, fonts }) => {
        extra.forEach(([key], i) => { o[key] = inputs[1 + i]; });
        o.tracks = tracks.map((x, i) => ({ path: inputs[1 + extra.length + i], language: x.language, title: languageName(x.language, x.language), ass: /\.(ass|ssa)$/i.test(x.source.name) }));
        o.fontsDir = fonts ?? '';
        return convertSteps({ input: inputs[0], output, format: format.id, source: facts, options: o, encoders: info.encoders, passlog }).map((s) => s.args);
      },
    });
  }

  async one(item, info, signal, onProgress) {
    const format = formatOf(this.format);
    const options = this.optionsFor(item);
    const base = stem(item.source.name);
    const name = `${base}${this.scale && item.facts.kind !== 'audio' ? `-${this.scale}x` : ''}.${format.ext}`;
    const path = await resultPath(this.app, name, format.kind);
    const shared = { item, info, signal };
    if (!this.scale || item.facts.kind === 'audio') return this.keep(await this.pass({ ...shared, source: item.source, facts: item.facts, format, options, path, tracks: item.tracks, onProgress }), name);
    const { edit, result } = splitOptions(options);
    const still = item.facts.kind === 'image' || format.kind === 'image';
    const large = await upscaled({
      kind: still ? 'image' : 'video', name: base, scale: this.scale,
      run: async (id, more) => { const f = formatOf(id); return engine.blob(await this.pass({ ...shared, source: item.source, facts: item.facts, format: f, options: optionsWith({ ...edit, aiNoise: options.aiNoise, ...more }), onProgress: (p) => onProgress({ value: p.value * 0.03 }) }), mimeOf(f)); },
    }, { signal, onProgress: (value, left) => onProgress({ value: 0.03 + value * 0.92, left }) });
    // Cut, colours and burned-in things are in the picture now; tracks of the source are gone with the first step.
    const facts = await engine.probe(large);
    return this.keep(await this.pass({ ...shared, source: large, facts, format, options: optionsWith({ ...result, aiNoise: '', enlarge: true }), path, tracks: [], overlay: false, onProgress: (p) => onProgress({ value: 0.95 + p.value * 0.05 }) }), name);
  }

  async joinAll(list) {
    const info = await readyEngine(this.app);
    if (!info) return;
    this.running = new AbortController();
    const format = formatOf(this.format);
    const name = `${stem(list[0].source.name)}-${t('converter.joinedName')}.${format.ext}`;
    this.joined = { name, value: 0 };
    this.render();
    try {
      const path = await resultPath(this.app, name, format.kind);
      const result = await engine.run({
        inputs: list.map((x) => x.source), target: { ext: format.ext, path }, type: mimeOf(format), seconds: list.reduce((n, x) => n + (x.facts.kind === 'image' ? 5 : x.facts.duration), 0), signal: this.running.signal,
        onProgress: (p) => { this.joined.value = p.value; this.progress(this.joined); },
        build: ({ inputs, output }) => [joinArgs({ inputs: inputs.map((p, i) => ({ path: p, source: list[i].facts })), output, format: format.id, options: { ...this.options, hardware: this.app.settings().hardware }, encoders: info.encoders })],
      });
      this.joined = { ...this.joined, value: 1, result: await this.keep(result, name) };
      this.app.notify('success', t('converter.joined', { name: this.joined.result.name }));
    } catch (error) { this.joined = null; if (error?.name !== 'AbortError') throw error; } finally { this.running = null; this.render(); }
  }

  /** The finished file: a path on the desktop, a download (kept for the list's buttons) in the browser. */
  async keep(result, name) {
    if (result.path) { await native.allowMedia([result.path]); return { name: result.path.split(/[\\/]/).pop(), path: result.path, size: await native.invoke('file_size', { path: result.path }).catch(() => 0) }; }
    const file = new File([result.blob], name, { type: result.blob.type });
    download(file, name);
    return { name, file, size: file.size };
  }

  resultOf(id) { return id === 'joined' ? this.joined?.result : this.item(id)?.result; }
  on_play(id) { return this.app.openTool('player', { sources: [this.resultOf(id)] }); }
  on_reveal(id) { return native.invoke('reveal_path', { path: this.resultOf(id).path }); }
  on_again(id) { const r = this.resultOf(id); return download(r.file, r.name); }
  on_editor(id) { return sendToEditor(this.app, [this.resultOf(id)]); }
  async on_folder() { const dir = await pickFolder(this.app, this.app.settings().resultFolder); if (dir) { this.app.updateSettings({ resultFolder: dir }, { quiet: true }); this.render(); } }
  async on_openFolder() { return native.openExternal(await resultFolder(this.app, formatOf(this.format).kind)); }

  // ───────────────────────── drawing

  progress(item) {
    const el = this.$(`[data-row="${item.id ?? 'joined'}"]`);
    if (!el?.querySelector('.tk-bar')) return;
    el.querySelector('.tk-bar b').style.width = `${(item.value * 100).toFixed(1)}%`;
    el.querySelector('.tk-percent').textContent = `${Math.round(item.value * 100)}%${item.speed ? ` · ${item.speed.toFixed(1)}×` : ''}${item.left > 1 ? ` · ${t('converter.left', { time: clock(item.left) })}` : ''}`;
  }

  drawRow(item) {
    const el = this.$(`[data-row="${item.id}"]`);
    if (el) el.outerHTML = this.rowHtml(item); else this.render();
  }

  resultButtons(id, result) {
    return `${btn('play', 'play', t('converter.play'), { value: id, small: true, only: true })}${btn('editor', 'clapper', t('tools.toEditor'), { value: id, small: true, only: true })}${result.path ? btn('reveal', 'folder', t('tools.reveal'), { value: id, small: true, only: true }) : btn('again', 'download', t('tools.download'), { value: id, small: true, only: true })}`;
  }

  rowHtml(item) {
    const f = item.facts;
    const size = f?.size || item.source.size;
    const facts = f ? [f.width ? `${f.width}×${f.height}` : '', f.duration && f.kind !== 'image' ? clock(f.duration) : '', [f.vcodec, f.acodec].filter(Boolean).join(' + '), size ? formatBytes(size) : ''].filter(Boolean).join(' · ') : '';
    const state = {
      reading: t('converter.reading'), ready: facts, waiting: t('converter.waiting'), failed: item.error.split('\n').filter(Boolean).pop() ?? t('converter.failed'),
      done: item.result ? t('converter.doneSize', { name: item.result.name, size: formatBytes(item.result.size) }) : '', running: '',
    }[item.state];
    return `<div class="tk-item ${item.id === this.selected ? 'selected' : ''} state-${item.state}" data-row="${item.id}" data-act="select" data-value="${item.id}">
      <span class="tk-thumb">${item.picture ? `<img src="${e(item.picture)}" alt="" />` : icon({ audio: 'music', image: 'imageBg' }[f?.kind ?? kindOf(item.source.name)] ?? 'fileVideo')}</span>
      <span class="tk-item-text"><b title="${e(item.source.path ?? item.source.name)}">${e(item.source.name)}</b>${item.state === 'running' ? `<span class="tk-bar"><b style="width:${item.value * 100}%"></b></span><small class="tk-percent">${Math.round(item.value * 100)}%</small>` : `<small title="${e(item.error || state)}">${icon({ done: 'check', failed: 'error', waiting: 'hourglass', reading: 'hourglass' }[item.state] ?? 'info')}<span>${e(state)}</span></small>`}</span>
      <span class="tk-item-actions">${item.state === 'done' ? this.resultButtons(item.id, item.result) : ''}${btn('edit', 'adjustSliders', t('converter.edit'), { value: item.id, small: true, only: true, disabled: !f })}${btn('remove', 'close', t('converter.remove'), { value: item.id, small: true, only: true, disabled: item.state === 'running' })}</span>
    </div>`;
  }

  joinedHtml() {
    const j = this.joined;
    return `<div class="tk-item joined" data-row="joined"><span class="tk-thumb">${icon('link')}</span><span class="tk-item-text"><b>${e(j.result?.name ?? j.name)}</b>${j.result ? `<small>${icon('check')}<span>${e(formatBytes(j.result.size))}</span></small>` : `<span class="tk-bar"><b style="width:${j.value * 100}%"></b></span><small class="tk-percent">0%</small>`}</span><span class="tk-item-actions">${j.result ? this.resultButtons('joined', j.result) : ''}</span></div>`;
  }

  render() {
    const many = this.items.length;
    const folder = `${this.app.desktop ? btn('addFolder', 'folderOpen', t('converter.addFolder')) : ''}${btn('addLink', 'fromLink', t('net.title'))}`;
    const list = many ? `<div class="tk-list" data-scroll="list">${this.items.map((x) => this.rowHtml(x)).join('')}${this.joined ? this.joinedHtml() : ''}</div>`
      : this.loadingValue != null ? emptyState('download', t('engine.loading'), t('engine.loadingHint'), `<span class="tk-bar tk-loading"><b style="width:${this.loadingValue * 100}%"></b></span>`)
        : emptyState('toolConverter', t('converter.emptyTitle'), t('converter.emptyHint'), `${btn('add', 'plus', t('converter.add'), { primary: true })}${folder}`);
    const editing = this.tab === 'edit' && this.item()?.facts;
    this.frame({
      actions: many ? `${btn('add', 'plus', t('converter.add'))}${folder}${btn('clear', 'clear', t('converter.clear'))}` : '',
      stage: (editing ? this.editStage(this.item()) : '') + list,
      side: `<div class="tk-tabs">${seg('tab', [['format', t('converter.format'), 'imageFormat'], ['edit', t('converter.edit'), 'adjustSliders']], this.tab)}</div>${this.tab === 'edit' ? this.editSide() : this.formatSide()}`,
      foot: this.foot(),
    });
    if (editing) this.bindEdit();
    this.app.renderStatus();
  }

  foot() {
    const folder = this.app.settings().resultFolder;
    const ready = this.items.some((x) => x.facts);
    return `${this.app.desktop ? `<span class="tk-folder" title="${e(folder || t('tools.defaultFolder'))}">${icon('folder')}<span>${e(folder || t('tools.defaultFolder'))}</span></span>${btn('folder', 'folderOpen', t('tools.changeFolder'), { small: true })}${btn('openFolder', 'readerExternal', t('tools.openFolder'), { small: true })}` : `<span class="tk-folder">${icon('download')}<span>${e(t('tools.downloadsNote'))}</span></span>`}<span class="grow"></span>
      <label class="tk-check">${toggle('join', this.join, t('converter.join'), { disabled: this.items.length < 2 })}<span>${e(t('converter.join'))}</span></label>
      ${this.running ? btn('stop', 'stop', t('converter.stop'), { danger: true }) : btn('start', 'toolConverter', t(this.join ? 'converter.startJoin' : 'converter.start'), { primary: true, disabled: !ready })}`;
  }

  /** Whether this FFmpeg has an encoder for a codec, and some for a format (the browser's lacks a few). */
  writes(codec) { return !this.encoders?.length || [].concat(codec.encoder).some((name) => this.encoders.includes(name)); }
  usable(format) { return (!format.video.length || format.video.some((id) => this.writes(VIDEO_CODECS[id]))) && (!format.audio.length || format.video.length > 0 || format.audio.some((id) => this.writes(AUDIO_CODECS[id]))); }

  formatSide() {
    const format = formatOf(this.format);
    const o = optionsWith(this.options);
    const isVideo = format.kind === 'video';
    const codecs = [['', t('converter.auto')], ...format.video.filter((id) => this.writes(VIDEO_CODECS[id])).map((id) => [id, VIDEO_CODECS[id].name])];
    const sounds = [['', t('converter.auto')], ...format.audio.filter((id) => this.writes(AUDIO_CODECS[id])).map((id) => [id, AUDIO_CODECS[id].name])];
    const formats = [[t('file.video'), VIDEO_FORMATS], [t('file.audio'), AUDIO_FORMATS], [t('file.image'), IMAGE_FORMATS]].map(([label, items]) => ({ group: label, items: items.filter((f) => this.usable(f)).map((f) => [f.id, f.name]) }));
    const both = o.width && o.height;
    const size = both ? 'both' : o.width ? 'wide' : o.height;
    const extra = both ? [['both', `${o.width}×${o.height}`]] : o.width ? [['wide', `≤ ${o.width} px`]] : [];
    const rates = isVideo && !o.copy && !['gif', 'apng', 'raw'].includes(format.video[0]);
    const quality = row(t('converter.quality'), slider('quality', o.quality, 1, 100));
    return section(t('converter.preset'), 'star', `
        ${row(t('converter.group'), select('group', PRESET_GROUPS.map((g) => [g.id, named(g)]), this.group, { glyph: PRESET_GROUPS.find((g) => g.id === this.group).icon }))}
        <div class="tk-presets" data-scroll="presets">${PRESETS.filter((p) => p.group === this.group && this.usable(formatOf(p.format))).map((p) => `<button type="button" class="tk-preset ${p.id === this.preset ? 'active' : ''}" data-act="preset" data-value="${p.id}" title="${e(named(p))}"><span>${e(named(p))}</span><em>${e(formatOf(p.format).ext.toUpperCase())}</em></button>`).join('')}</div>`, { id: 'preset' })
      + section(t('converter.format'), 'imageFormat', `
        ${row(t('converter.container'), select('format', formats, this.format, { glyph: 'file' }))}
        ${isVideo ? row(t('converter.copy'), toggle('copy', o.copy, t('converter.copyTip'))) : ''}
        ${!o.copy && format.video.length > 1 ? row(t('converter.vcodec'), select('vcodec', codecs, o.vcodec, { glyph: 'filmStrip' })) : ''}
        ${!o.copy && format.kind !== 'audio' ? row(t('converter.size'), select('height', [...SIZES.map((h) => [h, h ? `${h}p` : t('converter.same')]), ...extra], size, { glyph: 'aspectWide' })) : ''}
        ${format.kind !== 'audio' && !o.copy && !['gif', 'apng', 'webp'].includes(format.video[0]) ? row(t('converter.aiScale'), select('aiScale', [[0, t('converter.aiScaleOff')], [2, '2×'], [4, '4×'], [8, '8×']], this.options.aiScale ?? 0, { glyph: 'aiUpscale' })) : ''}${this.scale ? `<p class="tk-note">${e(t('converter.aiScaleNote'))}</p>` : ''}
        ${isVideo && !o.copy ? row(t('converter.fps'), select('fps', RATES.map((r) => [r, r ? `${r} fps` : t('converter.same')]), o.fps, { glyph: 'speed' })) : ''}
        ${format.kind === 'image' && format.quality ? quality : ''}
        ${rates ? `<div class="tk-row stack">${seg('rateMode', [['quality', t('converter.byQuality')], ['bitrate', t('converter.byBitrate')], ['size', t('converter.bySize')]], this.rateMode)}</div>
          ${this.rateMode === 'quality' ? quality : this.rateMode === 'bitrate' ? row(t('converter.bitrate'), `${number('bitrate', o.bitrate || 4000, { min: 50, max: 200000, step: 100, width: 92 })}<em>kbps</em>`) : row(t('converter.target'), `${number('targetMb', o.targetMb || 25, { min: 1, max: 100000, width: 92 })}<em>MB</em>`)}` : ''}
        ${format.audio.length && !o.copy ? `${isVideo ? row(t('converter.noAudio'), toggle('noAudio', o.noAudio, t('converter.noAudio'))) : ''}${o.noAudio ? '' : `${format.audio.length > 1 ? row(t('converter.acodec'), select('acodec', sounds, o.acodec, { glyph: 'music' })) : ''}${row(t('converter.audioBitrate'), select('audioBitrate', [32, 64, 96, 128, 160, 192, 224, 256, 320, 448].map((b) => [b, `${b} kbps`]), o.audioBitrate, { glyph: 'waveform' }))}${row(t('converter.channels'), select('channels', [[0, t('converter.same')], [1, t('converter.mono')], [2, t('converter.stereo')], [6, '5.1']], o.channels, { glyph: 'volume' }))}`}` : ''}`, { id: 'format' })
      + section(t('converter.more'), 'gear', `
        ${row(t('converter.hardware'), toggle('hardware', this.app.settings().hardware, t('converter.hardware')))}
        ${row(t('converter.fit'), select('fit', ['pad', 'crop', 'stretch'].map((f) => [f, t(`converter.fit.${f}`)]), o.fit, { glyph: 'fitFill' }))}
        ${row(t('converter.metaTitle'), text('title', o.title))}
        ${row(t('converter.strip'), toggle('stripMetadata', o.stripMetadata, t('converter.strip')))}`, { open: false, id: 'more' });
  }

  editSide() {
    const item = this.item();
    if (!item?.facts) return `<p class="tk-note">${e(t('converter.pickOne'))}</p>`;
    const { edit, facts } = item;
    const isVideo = facts.kind === 'video';
    const slide = (key, low = 0) => row(t(`converter.${key}`), slider(`edit.${key}`, edit[key], low, 100));
    const check = (key) => row(t(`converter.${key}`), toggle(`edit.${key}`, edit[key], t(`converter.${key}`)));
    const file = (key, glyph, source) => `<div class="tk-file">${btn(key, glyph, source?.name ?? t(`converter.${key}`), { small: true })}${source ? btn(`no${key[0].toUpperCase()}${key.slice(1)}`, 'close', t('converter.remove'), { small: true, only: true }) : ''}</div>`;
    return [
      `<div class="tk-two">${btn('editAll', 'copy', t('converter.applyAll'), { small: true, disabled: this.items.length < 2 })}${btn('resetEdit', 'refresh', t('converter.reset'), { small: true })}</div>`,
      facts.kind === 'image' ? '' : section(t('converter.cut'), 'cut', `
        ${row(t('converter.from'), `${text('edit.from', clock(edit.from, true))}${btn('markFrom', 'trimStart', t('converter.markFrom'), { small: true, only: true })}`)}
        ${row(t('converter.to'), `${text('edit.to', clock(edit.to || facts.duration, true))}${btn('markTo', 'trimEnd', t('converter.markTo'), { small: true, only: true })}`)}
        ${row(t('converter.speed'), select('edit.speed', [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4, 8, 16].map((s) => [s, `${s}×`]), edit.speed, { glyph: 'speedClip' }))}`, { id: 'cut' }),
      facts.kind === 'audio' ? '' : section(t('converter.shape'), 'cropClip', `
        ${row(t('converter.crop'), select('edit.ratio', [['none', t('converter.cropNone')], ...Object.keys(CROPS).map((r) => [r, r === 'free' ? t('converter.cropFree') : r])], edit.crop ? this.ratio : 'none', { glyph: 'cropClip' }))}
        <div class="tk-four">${btn('turn', 'rotateCcw', t('converter.turnLeft'), { value: -90, small: true, only: true })}${btn('turn', 'rotateCw', t('converter.turnRight'), { value: 90, small: true, only: true })}${btn('flip', 'flipH', t('inspector.flipH'), { value: 'flipH', small: true, only: true, active: edit.flipH })}${btn('flip', 'flipV', t('inspector.flipV'), { value: 'flipV', small: true, only: true, active: edit.flipV })}</div>`, { id: 'shape' }),
      facts.kind === 'audio' ? '' : section(t('converter.repair'), 'sparkles', `${isVideo ? slide('stabilize') + check('deinterlace') : ''}${slide('denoise')}${slide('sharpen')}${slide('brightness', -100)}${slide('contrast', -100)}${slide('saturation', -100)}${check('grey')}`, { id: 'repair' }),
      facts.hasAudio ? section(t('converter.sound'), 'volumeUp', `
        ${row(t('converter.volume'), select('edit.volume', [0, 0.25, 0.5, 1, 1.5, 2, 3, 4].map((v) => [v, `${v * 100}%`]), edit.volume, { glyph: 'volume' }))}${check('normalize')}${check('audioDenoise')}${row(t('more.noise'), select('edit.aiNoise', [['', t('converter.aiScaleOff')], ...['std', 'cb', 'mp'].map((k) => [k, t(`more.noise.${k}`)])], edit.aiNoise, { glyph: 'aiNoise' }))}
        ${facts.audioTracks > 1 ? row(t('converter.audioTrack'), select('edit.audioTrack', Array.from({ length: facts.audioTracks }, (_, i) => [i, `${i + 1}`]), edit.audioTrack, { glyph: 'trackAudio' })) : ''}`, { id: 'sound' }) : '',
      isVideo ? section(t('converter.overlay'), 'layers', `${file('subtitles', 'captionImport', item.subtitles)}${file('logo', 'logo', item.logo)}
        ${item.logo ? row(t('converter.logoPlace'), select('edit.logoPlace', ['tl', 'tr', 'bl', 'br', 'center'].map((p) => [p, t(`converter.place.${p}`)]), item.logoPlace, { glyph: 'position' })) : ''}`, { id: 'overlay' }) : '',
      isVideo ? section(t('converter.tracks'), 'softSubtitles', this.tracksHtml(item), { id: 'tracks' }) : '',
    ].join('');
  }

  tracksHtml(item) {
    const holds = Boolean(trackCodec(formatOf(this.format).muxer)) && !this.scale;
    const list = item.tracks.map((x, i) => `<div class="tk-track"><span title="${e(x.source.name)}">${icon('captions')}<span>${e(x.source.name)}</span></span>${select(`track.${i}`, languageOptions(getLanguage()), x.language, { glyph: 'globe' })}${btn('noTrack', 'close', t('converter.remove'), { value: i, small: true, only: true })}</div>`).join('');
    return `${holds ? '' : `<p class="tk-note">${e(t('converter.noTracks', { name: formatOf(this.format).name }))}</p>`}
      ${item.facts.subtitles ? row(t('converter.keepSubtitles', { count: item.facts.subtitles }), toggle('edit.keepSubtitles', item.edit.keepSubtitles, t('converter.keepSubtitles', { count: item.facts.subtitles }), { disabled: !holds })) : ''}${list}
      <div class="tk-two">${btn('track', 'captionImport', t('converter.addTrack'), { small: true, disabled: !holds })}${btn('findTrack', 'subtitleSearch', t('subs.title'), { small: true, disabled: !holds })}</div>`;
  }

  editStage(item) {
    const { crop } = item.edit;
    const { kind } = item.facts;
    const media = kind === 'video' ? `<video controls preload="metadata" ${item.picture ? `poster="${e(item.picture)}"` : ''}></video>` : kind === 'image' ? `<img src="${e(item.picture ?? '')}" alt="" />` : '<audio controls></audio>';
    return `<div class="tk-edit ${kind}"><div class="tk-edit-box">${media}${crop ? `<div class="tk-crop" style="left:${crop.x * 100}%;top:${crop.y * 100}%;width:${crop.w * 100}%;height:${crop.h * 100}%">${['nw', 'ne', 'sw', 'se'].map((c) => `<i data-corner="${c}"></i>`).join('')}</div>` : ''}</div></div>`;
  }

  look(item) {
    const el = this.$('.tk-edit-box > video, .tk-edit-box > img');
    if (!el) return;
    const { edit } = item;
    const turned = edit.rotate % 180 ? Math.min(el.offsetHeight / el.offsetWidth, 1) || 1 : 1;
    el.style.transform = `rotate(${edit.rotate}deg) scale(${edit.flipH ? -turned : turned}, ${edit.flipV ? -turned : turned})`;
    el.style.filter = `brightness(${1 + edit.brightness / 100}) contrast(${1 + edit.contrast / 100}) saturate(${edit.grey ? 0 : 1 + edit.saturation / 100})`;
    if (el.tagName === 'VIDEO') el.playbackRate = Math.min(16, Math.max(0.1, edit.speed));
  }

  setRatio() {
    const item = this.item();
    if (this.ratio === 'none') item.edit.crop = null;
    else {
      const want = CROPS[this.ratio];
      const have = item.facts.width / item.facts.height;
      const w = !want ? 0.8 : want > have ? 1 : want / have;
      const h = !want ? 0.8 : want > have ? have / want : 1;
      item.edit.crop = { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
    }
    this.render();
  }

  bindEdit() {
    const item = this.item();
    const media = this.$('.tk-edit-box video, .tk-edit-box audio');
    if (media) urlOf(item.source).then((url) => { media.src = url; });
    this.look(item);
    this.$('.tk-crop')?.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      const { corner } = event.target.dataset;
      const box = this.$('.tk-edit-box').getBoundingClientRect();
      const start = { ...item.edit.crop };
      const want = CROPS[this.ratio] ? CROPS[this.ratio] / (item.facts.width / item.facts.height) : 0;
      const el = event.currentTarget;
      pointerDrag(event, {
        threshold: 0,
        move: (dx, dy) => {
          const c = dragCrop(start, corner, dx / box.width, dy / box.height, want);
          item.edit.crop = c;
          Object.assign(el.style, { left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.w * 100}%`, height: `${c.h * 100}%` });
        },
      });
    });
  }

  destroy() { this.running?.abort(); for (const item of this.items) dropUrl(item.source); super.destroy(); }
}

/** A crop box (fractions) moved, or pulled at a corner; `ratio`: width / height to keep, in fractions (0 = free). */
export function dragCrop(start, corner, fx, fy, ratio = 0) {
  const c = { ...start };
  if (!corner) {
    c.x = Math.min(1 - c.w, Math.max(0, start.x + fx));
    c.y = Math.min(1 - c.h, Math.max(0, start.y + fy));
    return c;
  }
  const right = corner.includes('e');
  const bottom = corner.includes('s');
  const mostW = right ? 1 - start.x : start.x + start.w;
  const mostH = bottom ? 1 - start.y : start.y + start.h;
  c.w = Math.min(mostW, Math.max(0.05, start.w + (right ? fx : -fx)));
  c.h = ratio ? c.w / ratio : Math.min(mostH, Math.max(0.05, start.h + (bottom ? fy : -fy)));
  if (ratio && c.h > mostH) { c.h = mostH; c.w = mostH * ratio; }
  if (!right) c.x = start.x + start.w - c.w;
  if (!bottom) c.y = start.y + start.h - c.h;
  return c;
}

/** The encoding of subtitle files that do not say and are no UTF-8. */
const LEGACY = () => (getLanguage() === 'ko' ? 'euc-kr' : 'windows-1252');
const MIME = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', mov: 'video/quicktime', avi: 'video/x-msvideo', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' };
export const mimeOf = (format) => MIME[format.ext] ?? `${format.kind}/${format.ext}`;
