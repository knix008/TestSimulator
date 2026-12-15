// The disc burner: data discs, DVD-Video for players, audio CDs, ISO images, copies and erasing. The
// operating system's own writer does the burning (desktop app); every disc is asked about before it starts.
import { engine, sourceOf } from '../convert/engine.js';
import { cdTrackArgs, DISC_BYTES, dvdArgs, dvdBitrate } from '../convert/disc.js';
import { kindOf } from '../convert/formats.js';
import * as native from '../platform/native.js';
import { formatBytes, t } from '../i18n.js';
import { icon } from '../icons.js';
import { btn, clock, e, emptyState, number, pickFolder, pickSources, resultPath, row, section, seg, select, stem, text, toggle, Tool } from './kit.js';

const KINDS = { data: 'file', video: 'fileVideo', audio: 'fileAudio', image: 'isoFile', copy: 'copy' };
const DEFAULTS = { kind: 'data', target: 'disc', label: '', speed: 0, verify: true, eject: true, pal: null, wide: true, chapters: 10, repeat: false, normalize: true, size: 'dvd5', stills: 5 };
const CD_SECONDS = 79.8 * 60;

/** Sectors a second as the familiar "8x". */
export function speedText(sectors, media = '') {
  const one = media.startsWith('BD') ? 2195 : media.startsWith('DVD') ? 680 : 75;
  return `${Math.round((sectors / one) * 10) / 10}x`;
}

export default class DiscBurner extends Tool {
  id = 'burner';

  constructor(app, host, params) {
    super(app, host, params);
    this.o = { ...DEFAULTS, ...(app.settings().tools.burner ?? {}) };
    // Korea, Japan and America: NTSC; most of the rest: PAL.
    this.o.pal ??= !/^(Asia\/(Seoul|Tokyo|Taipei|Manila)|America|Pacific)/.test(Intl.DateTimeFormat().resolvedOptions().timeZone ?? '');
    this.lists = { data: [], video: [], audio: [], image: [], copy: [] };
    this.drives = [];
    this.drive = '';
    this.state = 'idle';
    this.done = null;
    if (app.desktop) this.on_refresh();
  }

  get busy() { return this.state === 'running'; }
  get items() { return this.lists[this.o.kind]; }
  get disc() { return this.drives.find((d) => d.id === this.drive); }
  get toDisc() { return this.o.target === 'disc' || ['audio', 'image'].includes(this.o.kind); }
  open(params) { if (params.kind) this.o.kind = params.kind; if (params.sources) return this.add(params.sources); return this.render(); }
  drop(sources) { return this.add(sources); }

  async on_refresh() {
    this.looking = true;
    this.render();
    try { this.drives = await native.invoke('disc_drives'); this.driveError = ''; } catch (error) { this.drives = []; this.driveError = native.errorText(error); }
    if (!this.disc) this.drive = this.drives[0]?.id ?? '';
    this.looking = false;
    this.render();
  }

  option(key, value, element, live) {
    if (key === 'drive') this.drive = value;
    else this.o[key] = ['speed', 'chapters', 'stills'].includes(key) ? Number(value) : value === 'true' ? true : value === 'false' ? false : value;
    if (live) return;
    if (key === 'kind') this.done = null;
    this.app.updateSettings({ tools: { ...this.app.settings().tools, burner: { ...this.o, label: '' } } }, { quiet: true });
    this.render();
  }

  async add(sources) {
    const { kind } = this.o;
    if (kind === 'copy') return;
    const is = (...kinds) => (s) => kinds.includes(kindOf(s.name, s.file?.type));
    const fits = { data: () => true, image: (s) => /\.(iso|img)$/i.test(s.name), video: is('video', 'image', 'audio'), audio: is('audio', 'video') }[kind];
    const good = sources.filter((s) => s.path && fits(s)).slice(0, kind === 'image' ? 1 : undefined);
    if (good.length < sources.length) this.app.notify('info', t('burner.notFitting', { count: sources.length - good.length }));
    if (kind === 'image' && good.length) this.lists.image = [];
    const list = this.lists[kind];
    for (const source of good) {
      const item = { id: `d${Math.random().toString(36).slice(2)}`, source, size: 0 };
      list.push(item);
      item.size = await native.invoke('folder_size', { path: source.path }).catch(() => 0);
      if (kind === 'video' || kind === 'audio') {
        item.state = 'reading';
        this.render();
        try { item.facts = await engine.probe(source); item.state = ''; } catch (error) { Object.assign(item, { state: 'failed', error: native.errorText(error) }); }
        if (kind === 'audio' && item.facts && !item.facts.hasAudio) Object.assign(item, { state: 'failed', error: t('burner.noSound') });
      }
    }
    this.render();
  }

  async on_add() {
    const { kind } = this.o;
    if (kind === 'data') return this.add((await native.chooseFiles(this.app.settings().lastDirectory, [{ name: t('tools.files'), extensions: ['*'] }], true)).map(sourceOf));
    return this.add(await (kind === 'image' ? pickSources(this.app, [], { multiple: false, extensions: ['iso', 'img'] }) : pickSources(this.app, kind === 'audio' ? ['audio', 'video'] : ['video', 'image', 'audio'])));
  }
  async on_addFolder() { const dir = await pickFolder(this.app); if (dir) await this.add([{ name: dir.split(/[\\/]/).pop() || dir, path: dir, folder: true }]); }
  on_remove(id) { this.lists[this.o.kind] = this.items.filter((i) => i.id !== id); this.render(); }
  on_clear() { this.lists[this.o.kind] = []; this.render(); }
  on_up(id) { this.move(id, -1); }
  on_down(id) { this.move(id, 1); }
  move(id, by) {
    const list = this.items;
    const i = list.findIndex((x) => x.id === id);
    if (!list[i + by]) return;
    [list[i], list[i + by]] = [list[i + by], list[i]];
    this.render();
  }

  secondsOf(item) { return kindOf(item.source.name) === 'image' ? this.o.stills : item.facts?.duration ?? 0; }

  /** How much goes on the disc: { used, room } in seconds (audio CD) or bytes. */
  load() {
    const { kind } = this.o;
    const seconds = this.items.reduce((sum, i) => sum + this.secondsOf(i), 0);
    if (kind === 'audio') return { used: seconds, room: CD_SECONDS, text: `${clock(seconds)} / ${clock(CD_SECONDS)}`, seconds };
    const { disc } = this;
    const room = this.o.target === 'disc' && disc?.total ? (disc.rewritable ? Math.max(disc.total, disc.free) : disc.free) : DISC_BYTES[this.o.size];
    const used = kind === 'video' ? ((dvdBitrate(seconds, room) + 250) * 1000 * seconds) / 8 : this.items.reduce((sum, i) => sum + i.size, 0);
    return { used, room, text: `${formatBytes(used)} / ${formatBytes(room)}`, seconds };
  }

  async on_start() {
    const { o, disc, toDisc } = this;
    const ready = this.items.filter((i) => i.state !== 'failed');
    const copy = o.kind === 'copy';
    if (!copy && !ready.length) return;
    if (copy || toDisc) {
      if (!disc) { this.app.notify('error', t('burner.noDrive')); return; }
      if (!copy) {
        if (!disc.media) { this.app.notify('error', t('burner.noDisc')); return; }
        const choice = await this.app.ask({ icon: 'disc', title: t('burner.askTitle'), message: t(disc.blank ? 'burner.askBlank' : 'burner.askUsed', { drive: disc.name, media: disc.media }), buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'burn', label: t('burner.burn'), icon: 'toolBurner', primary: true }] });
        if (choice !== 'burn') return;
      }
    }
    Object.assign(this, { state: 'running', done: null, stop: new AbortController(), scratch: [] });
    this.step(t('burner.preparing'), 0);
    const label = (o.label || stem(ready[0]?.source.name ?? 'DISC')).slice(0, 16);
    const how = { label, drive: this.drive, speed: o.speed, verify: o.verify, eject: o.eject };
    const burn = (kind, paths) => { this.step(t('burner.writing'), null); return native.invoke('disc_burn', { job: { kind, paths, ...how } }); };
    try {
      let result = null;
      if (copy) {
        result = await resultPath(this.app, `${disc.media || 'disc'}.iso`, 'video');
        await this.listen('copy', (p) => this.step(t('burner.readingSize', { size: formatBytes(p.size) }), null));
        this.step(t('burner.reading'), null);
        await native.invoke('disc_read', { drive: this.drive, name: disc.name, out: result });
      } else if (o.kind === 'data' && !toDisc) {
        this.step(t('burner.making'), null);
        result = await resultPath(this.app, `${label}.iso`, 'video');
        await native.invoke('disc_image', { paths: ready.map((i) => i.source.path), label, video: false, out: result });
      } else if (o.kind === 'data' || o.kind === 'image') await burn(o.kind, ready.map((i) => i.source.path));
      else if (o.kind === 'audio') await burn('audio', await this.convertAll(ready, 'raw', ({ input, output }) => cdTrackArgs({ input, output, normalize: o.normalize }), 1));
      else {
        const image = await this.makeDvd(ready, label);
        if (toDisc) await burn('image', [image]); else result = image;
      }
      this.done = { path: result, text: result ? t('tools.saved', { name: result.split(/[\\/]/).pop() }) : t('burner.burnt') };
      this.app.notify('success', this.done.text);
    } finally {
      for (const path of this.scratch) native.invoke('scratch_remove', { path }).catch(() => {});
      this.unlisten?.();
      this.unlisten = null;
      this.state = 'idle';
      this.render();
      if (toDisc) this.on_refresh();
    }
  }

  /** The image of a DVD for players; in the scratch folder when it only goes on a disc. */
  async makeDvd(ready, label) {
    const { o, toDisc } = this;
    const { seconds, room } = this.load();
    const bitrate = dvdBitrate(seconds, room);
    const vobs = await this.convertAll(ready, 'vob', ({ input, output, item }) => dvdArgs({ input, output, source: { ...item.facts, kind: kindOf(item.source.name) }, pal: o.pal, wide: o.wide, bitrate, stillSeconds: o.stills }), 0.85);
    const image = toDisc ? await native.invoke('scratch_path', { name: 'dvd.iso' }) : await resultPath(this.app, `${label}.iso`, 'video');
    if (toDisc) this.scratch.push(image);
    await this.listen('dvd', (p) => this.step(t('burner.making'), 0.85 + p.seconds * 0.15));
    await native.invoke('dvd_image', { job: { vobs, label, pal: o.pal, wide: o.wide, chapterMinutes: o.chapters, repeat: o.repeat, out: image } });
    return image;
  }

  async convertAll(items, ext, build, share) {
    const out = [];
    const total = items.reduce((sum, i) => sum + this.secondsOf(i), 0) || 1;
    let before = 0;
    for (const [n, item] of items.entries()) {
      const seconds = this.secondsOf(item);
      const label = t('burner.converting', { name: item.source.name });
      const result = await engine.run({ inputs: [item.source], target: { ext, name: `disc${n}` }, seconds, signal: this.stop.signal, onProgress: (p) => this.step(label, ((before + p.value * seconds) / total) * share), build: ({ inputs, output }) => [build({ input: inputs[0], output, item })] });
      out.push(result.path);
      this.scratch.push(result.path);
      before += seconds;
    }
    return out;
  }

  async listen(job, handler) { this.unlisten?.(); this.unlisten = await native.listen('ffmpeg-progress', (p) => { if (p.job === job) handler(p); }); }

  /** What is being done and how far (null = the system does not say). */
  step(label, part) {
    this.now = { label, part };
    const el = this.$('.bn-now:not(.done)');
    if (!el) { this.render(); return; }
    el.querySelector('span').textContent = label;
    const bar = el.querySelector('.tk-bar');
    bar.classList.toggle('endless', part === null);
    bar.firstElementChild.style.width = part === null ? '' : `${Math.round(part * 100)}%`;
  }

  on_stopJob() { this.stop?.abort(); }
  on_reveal() { return native.invoke('reveal_path', { path: this.done.path }); }
  on_converter() { return this.app.openTool('converter'); }

  async on_erase() {
    const { disc } = this;
    if (!disc?.rewritable) { this.app.notify('info', t('burner.notErasable')); return; }
    const choice = await this.app.ask({ icon: 'warning', title: t('burner.eraseTitle'), message: t('burner.eraseAsk', { drive: disc.name, media: disc.media }), buttons: [{ id: 'cancel', label: t('confirm.cancel'), primary: true }, { id: 'erase', label: t('burner.erase'), icon: 'discErase', danger: true }] });
    if (choice !== 'erase') return;
    this.state = 'running';
    this.step(t('burner.erasing'), null);
    try { await native.invoke('disc_erase', { drive: this.drive, quick: true }); this.app.notify('success', t('burner.erased')); } finally { this.state = 'idle'; this.on_refresh(); }
  }

  // ───────────────────────── the page

  render() {
    const { o, disc, toDisc } = this;
    if (!this.app.desktop) {
      this.frame({ stage: emptyState('toolBurner', t('burner.webTitle'), t('burner.webHint'), btn('converter', 'toolConverter', t('tool.converter'), { primary: true })) });
      return;
    }
    const running = this.busy;
    const list = this.items;
    const load = this.load();
    const full = load.used > load.room;
    const copy = o.kind === 'copy';
    const ordered = o.kind === 'video' || o.kind === 'audio';
    const adders = `${btn('add', 'importFile', t(`burner.add.${o.kind}`), { primary: !list.length })}${o.kind === 'data' ? btn('addFolder', 'folderOpen', t('burner.addFolder')) : ''}`;
    const stage = copy ? emptyState('copy', t('burner.copyTitle'), t('burner.copyHint'))
      : list.length ? `<div class="tk-list" data-scroll="list">${list.map((i, n) => this.rowHtml(i, n, ordered, running)).join('')}</div>` : emptyState(KINDS[o.kind], t(`burner.empty.${o.kind}`), t(`burner.hint.${o.kind}`), adders);
    const now = running ? `<div class="bn-now"><span>${e(this.now?.label ?? '')}</span><span class="tk-bar ${this.now?.part === null ? 'endless' : ''}"><b style="${this.now?.part ? `width:${this.now.part * 100}%` : ''}"></b></span></div>`
      : this.done ? `<div class="bn-now done">${icon('check')}<span>${e(this.done.text)}</span>${this.done.path ? btn('reveal', 'folder', t('tools.reveal'), { small: true }) : ''}</div>` : '';
    const usable = list.some((i) => i.state !== 'failed') && !list.some((i) => i.state === 'reading');
    this.frame({
      actions: !copy && list.length ? `${adders}${btn('clear', 'clear', t('burner.clear'), { disabled: running })}` : '',
      stage: `<div class="bn-kinds">${seg('kind', Object.entries(KINDS).map(([k, glyph]) => [k, t(`burner.kind.${k}`), glyph]), o.kind)}</div>${stage}
        ${list.length && !copy && o.kind !== 'image' ? `<div class="bn-load ${full ? 'full' : ''}"><span class="tk-bar"><b style="width:${Math.min(100, (load.used / load.room) * 100)}%"></b></span><small>${e(load.text)}${full ? ` — ${e(t('burner.full'))}` : ''}</small></div>` : ''}${now}`,
      side: this.targetHtml(running) + this.contentsHtml(load) + (!copy && toDisc ? section(t('burner.writingSection'), 'toolBurner', `
          ${row(t('burner.speed'), select('speed', [[0, t('burner.fastest')], ...(disc?.speeds ?? []).map((s) => [s, speedText(s, disc.media)])], o.speed, { glyph: 'speed' }))}
          ${o.kind === 'audio' ? '' : row(t('burner.verify'), toggle('verify', o.verify, t('burner.verify')))}${row(t('burner.eject'), toggle('eject', o.eject, t('burner.eject')))}`, { id: 'writing' }) : ''),
      foot: `<span class="grow"></span>${running && ordered ? btn('stopJob', 'stop', t('confirm.cancel')) : ''}${btn('start', copy ? 'copy' : toDisc ? 'toolBurner' : 'isoFile', t(copy ? 'burner.copyStart' : toDisc ? 'burner.burn' : 'burner.makeIso'), { primary: true, disabled: running || (!copy && !usable) || (full && o.kind !== 'video') })}`,
    });
    this.app.renderStatus();
  }

  rowHtml(i, n, ordered, running) {
    const said = i.state === 'failed' ? `${icon('warning')}${e(i.error)}` : i.state === 'reading' ? e(t('burner.reading')) : `${ordered && this.secondsOf(i) ? `${clock(this.secondsOf(i))} · ` : ''}${formatBytes(i.size)}`;
    const kind = kindOf(i.source.name);
    return `<div class="tk-item state-${i.state || 'ready'}"><span class="tk-thumb">${ordered ? `<b class="bn-number">${n + 1}</b>` : icon(i.source.folder ? 'folder' : { video: 'fileVideo', audio: 'fileAudio', image: 'fileImage' }[kind] ?? 'file')}</span>
      <span class="tk-item-text"><b title="${e(i.source.path)}">${e(i.source.name)}</b><small>${said}</small></span>
      <span class="tk-item-actions">${ordered ? `${btn('up', 'arrowUp', t('burner.up'), { value: i.id, small: true, only: true, disabled: running || n === 0 })}${btn('down', 'arrowDown', t('burner.down'), { value: i.id, small: true, only: true, disabled: running || n === this.items.length - 1 })}` : ''}${btn('remove', 'trash', t('action.delete'), { value: i.id, small: true, only: true, disabled: running })}</span></div>`;
  }

  targetHtml(running) {
    const { o, disc } = this;
    const fixed = ['audio', 'image', 'copy'].includes(o.kind);
    const drive = `${row(t('burner.drive'), this.drives.length ? select('drive', this.drives.map((d) => [d.id, d.name]), this.drive, { glyph: 'disc' }) : `<small>${e(t(this.looking ? 'burner.looking' : 'burner.noDrive'))}</small>`)}
      ${disc ? row(t('burner.media'), `<small>${disc.media ? `${e(disc.media)} · ${e(t(disc.blank ? 'burner.blank' : 'burner.used'))}${disc.free ? ` · ${formatBytes(disc.free)}` : ''}` : e(t('burner.noDisc'))}</small>`) : ''}
      <div class="tk-two">${btn('refresh', 'refresh', t('burner.refresh'), { small: true, disabled: running })}${btn('erase', 'discErase', t('burner.eraseQuick'), { small: true, disabled: running || !disc?.rewritable })}</div>${this.driveError ? `<p class="tk-note warn">${e(this.driveError)}</p>` : ''}`;
    return section(t('burner.target'), 'disc', `
      ${fixed ? '' : row(t('burner.writeTo'), select('target', [['disc', t('burner.toDisc')], ['iso', t('burner.toIso')]], o.target, { glyph: 'isoFile' }))}
      ${fixed || o.target === 'disc' ? drive : row(t('burner.size'), select('size', [['cd', 'CD 700 MB'], ['dvd5', 'DVD 4.7 GB'], ['dvd9', 'DVD DL 8.5 GB'], ['bd25', 'Blu-ray 25 GB'], ['bd50', 'Blu-ray 50 GB']], o.size, { glyph: 'disc' }))}`, { id: 'target' });
  }

  contentsHtml(load) {
    const { o } = this;
    if (o.kind === 'copy' || o.kind === 'image') return '';
    const label = row(t('burner.label'), text('label', o.label, { placeholder: stem(this.items[0]?.source.name ?? 'DISC').slice(0, 16) }));
    const body = {
      data: label,
      video: `${label}${row(t('burner.system'), select('pal', [['true', 'PAL (25 fps)'], ['false', 'NTSC (29.97 fps)']], String(o.pal), { glyph: 'tv' }))}${row(t('capture.aspect'), select('wide', [['true', '16:9'], ['false', '4:3']], String(o.wide), { glyph: 'aspectWide' }))}${row(t('burner.chapters'), select('chapters', [[0, t('burner.perVideo')], ...[5, 10, 15, 20, 30].map((n) => [n, t('burner.everyMinutes', { n })])], o.chapters, { glyph: 'list' }))}${row(t('burner.stills'), `${number('stills', o.stills, { min: 1, max: 120 })}<em>${e(t('burner.seconds'))}</em>`)}${row(t('burner.repeat'), toggle('repeat', o.repeat, t('burner.repeat')))}<p class="tk-note">${e(t('burner.dvdNote', { kbps: dvdBitrate(load.seconds, load.room) }))}</p>`,
      audio: `${row(t('burner.normalize'), toggle('normalize', o.normalize, t('burner.normalize')))}<p class="tk-note">${e(t('burner.cdNote'))}</p>`,
    }[o.kind];
    return section(t('burner.options'), 'adjustSliders', body, { id: 'options' });
  }

  destroy() { this.stop?.abort(); this.unlisten?.(); super.destroy(); }
}
