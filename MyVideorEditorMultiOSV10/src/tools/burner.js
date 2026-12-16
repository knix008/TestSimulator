// The disc burner: data discs, DVD and Blu-ray video with menus for players, audio CDs, disc images,
// copies and erasing. The operating system's own writer does the burning (desktop app); every disc is asked about
// before it starts. A browser cannot reach a drive: there the same discs are made as image files.
import { engine, sourceOf } from '../convert/engine.js';
import { bdImage, cdSectors, cueText, dataImage, dvdImage, joinTracks } from '../convert/disc-image.js';
import { discButtons, drawMenu, menuArgs, menuEntries, menuPages, menuSize, MENU_THEMES } from '../convert/disc-menu.js';
import { BD_PICTURES, bdArgs, bdBitrate, bdMenuArgs, bdPictureFor, cdTrackArgs, DISC_BYTES, dvdArgs, dvdBitrate } from '../convert/disc.js';
import { kindOf } from '../convert/formats.js';
import * as native from '../platform/native.js';
import { formatBytes, t } from '../i18n.js';
import { icon } from '../icons.js';
import { btn, clock, download, e, emptyState, loadImage, number, pickFolder, pickSources, readyEngine, resultPath, row, section, seg, select, stem, text, toggle, Tool } from './kit.js';

const KINDS = { data: 'file', video: 'fileVideo', bluray: 'blurayDisc', audio: 'fileAudio', image: 'isoFile', copy: 'copy' };
const DEFAULTS = { kind: 'data', target: 'disc', label: '', speed: 0, verify: true, eject: true, pal: null, wide: true, chapters: 10, repeat: false, normalize: true, size: 'dvd5', bdSize: 'bd25', picture: 'auto', sound: 'stereo', stills: 5, menu: false, menuTitle: '', menuTheme: 'night', view: 'list' };
/** The longest music of a menu, in seconds: then it starts over. */
const MENU_MUSIC = 120;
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
    Object.assign(this, { menuPage: 0, menuBack: null, menuMusic: null, thumbs: new Map() });
    if (!app.desktop && !this.kinds.includes(this.o.kind)) this.o.kind = 'data';
    if (app.desktop) this.on_refresh();
  }

  get busy() { return this.state === 'running'; }
  get items() { return this.lists[this.listName]; }
  get film() { return this.o.kind === 'video' || this.o.kind === 'bluray'; }
  get bluray() { return this.o.kind === 'bluray'; }
  get surround() { return this.o.sound === 'surround'; }
  /** The Blu-ray picture: chosen, or after the first video. */
  get picture() { return BD_PICTURES[this.o.picture] ? this.o.picture : bdPictureFor(this.ready.find((i) => i.facts?.hasVideo)?.facts.fps, this.o.pal); }
  get bitrate() { const { seconds, room } = this.load(); return this.bluray ? bdBitrate(seconds, room, this.surround ? 640 : 448) : dvdBitrate(seconds, room); }
  /** The same videos go on a DVD or a Blu-ray disc. */
  get listName() { return this.bluray ? 'video' : this.o.kind; }
  get disc() { return this.drives.find((d) => d.id === this.drive); }
  get kinds() { return Object.keys(KINDS).filter((k) => this.app.desktop || !['image', 'copy'].includes(k)); }
  get toDisc() { return this.app.desktop && (this.o.target === 'disc' || this.o.kind === 'image'); }
  open(params) { if (this.kinds.includes(params.kind)) this.o.kind = params.kind; if (params.sources) return this.add(params.sources); return this.render(); }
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
    if (key === 'menu') this.o.view = value ? 'menu' : 'list';
    this.app.updateSettings({ tools: { ...this.app.settings().tools, burner: { ...this.o, label: '', menuTitle: '', view: 'list' } } }, { quiet: true });
    this.render();
  }

  async add(sources) {
    const { kind } = this.o;
    if (kind === 'copy') return;
    const is = (...kinds) => (s) => kinds.includes(kindOf(s.name, s.file?.type));
    const fits = { data: () => true, image: (s) => /\.(iso|img)$/i.test(s.name), video: is('video', 'image', 'audio'), bluray: is('video', 'image', 'audio'), audio: is('audio', 'video') }[kind];
    const good = sources.filter((s) => (s.path || s.file) && fits(s)).slice(0, kind === 'image' ? 1 : undefined);
    if (good.length < sources.length) this.app.notify('info', t('burner.notFitting', { count: sources.length - good.length }));
    if (kind === 'image' && good.length) this.lists.image = [];
    const list = this.items;
    for (const source of good) {
      const item = { id: `d${Math.random().toString(36).slice(2)}`, source, size: 0 };
      list.push(item);
      item.size = source.path ? await native.invoke('folder_size', { path: source.path }).catch(() => 0) : source.file.size;
      if (this.film || kind === 'audio') {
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
    if (kind === 'data' && !this.app.desktop) return this.add((await native.pickWithInput('', true)).map(sourceOf));
    if (kind === 'data') return this.add((await native.chooseFiles(this.app.settings().lastDirectory, [{ name: t('tools.files'), extensions: ['*'] }], true)).map(sourceOf));
    return this.add(await (kind === 'image' ? pickSources(this.app, [], { multiple: false, extensions: ['iso', 'img'] }) : pickSources(this.app, kind === 'audio' ? ['audio', 'video'] : ['video', 'image', 'audio'])));
  }
  async on_addFolder() {
    // In the browser a folder comes as its files, each with its place in it.
    if (!this.app.desktop) { await this.add((await native.pickWithInput('', true, { folder: true })).map((file) => ({ ...sourceOf(file), place: file.webkitRelativePath || file.name }))); return; }
    const dir = await pickFolder(this.app); if (dir) await this.add([{ name: dir.split(/[\\/]/).pop() || dir, path: dir, folder: true }]); }
  on_remove(id) { this.lists[this.listName] = this.items.filter((i) => i.id !== id); this.render(); }
  on_clear() { this.lists[this.listName] = []; this.render(); }
  on_up(id) { this.move(id, -1); }
  on_down(id) { this.move(id, 1); }
  move(id, by) {
    const list = this.items;
    const i = list.findIndex((x) => x.id === id);
    if (!list[i + by]) return;
    [list[i], list[i + by]] = [list[i + by], list[i]];
    this.render();
  }

  nameOf(item) { return item.title || stem(item.source.name); }
  async on_rename(id) {
    const item = this.items.find((i) => i.id === id);
    const answer = await this.app.popups.open('form', { title: t('burner.rename'), icon: 'edit', ok: t('common.ok'), okIcon: 'check', fields: [{ key: 'name', type: 'text', label: t('burner.itemName'), value: this.nameOf(item), required: true }] });
    if (answer?.name) { item.title = answer.name.trim(); this.render(); }
  }

  // ───────────────────────── the menu of a DVD or Blu-ray disc

  get menuOn() { return this.film && this.o.menu && this.ready.length > 0; }
  get ready() { return this.items.filter((i) => i.state !== 'failed'); }

  menu() {
    const { o, bluray } = this;
    const { width, height } = BD_PICTURES[this.picture];
    const size = bluray ? { width, height } : menuSize(o.pal, o.wide);
    const entries = menuEntries(this.ready.map((i) => ({ name: this.nameOf(i), seconds: this.secondsOf(i) })), { minutes: o.chapters, pal: o.pal, bluray, sceneName: (n) => t('burner.scene', { n }) });
    return { size, entries, pages: menuPages(entries, size) };
  }

  look(list) { return { theme: this.o.menuTheme, title: this.o.menuTitle || this.o.label || stem(list[0]?.source.name ?? ''), background: this.menuBack?.image, words: { all: t('burner.playAll') }, picture: (entry) => this.thumbs.get(this.thumbKey(entry, list)) ?? null }; }
  thumbKey(entry, list = this.ready) { return `${list[entry.video]?.id}@${Math.round(entry.at)}`; }

  /** A small picture for each entry; made once. */
  async picturesFor(entries, signal) {
    const list = this.ready;
    for (const entry of entries) {
      const key = this.thumbKey(entry, list);
      const item = list[entry.video];
      if (!item || this.thumbs.has(key)) continue;
      this.thumbs.set(key, null);
      const kind = kindOf(item.source.name);
      if (kind === 'audio' || (kind === 'video' && item.facts && !item.facts.hasVideo)) continue;
      try {
        if (kind === 'image') { this.thumbs.set(key, await loadImage(item.source)); continue; }
        const result = await engine.run({ inputs: [item.source], target: { ext: 'jpg' }, type: 'image/jpeg', signal, build: ({ inputs, output }) => [['-ss', entry.at.toFixed(2), '-i', inputs[0], '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '3', '-update', '1', output]] });
        this.thumbs.set(key, await createImageBitmap(await engine.blob(result, 'image/jpeg')));
        if (result.path) native.invoke('scratch_remove', { path: result.path }).catch(() => {});
      } catch { /* an entry without a picture shows a sign */ }
    }
  }

  drawPage(number, chosen = -1) {
    const { size, pages } = this.menu();
    const canvas = Object.assign(document.createElement('canvas'), size);
    drawMenu(canvas.getContext('2d'), pages[number], size, { ...this.look(this.ready), chosen });
    return canvas;
  }

  async showMenu() {
    const host = this.$('.bn-menu-view');
    if (!host) return;
    const { pages } = this.menu();
    this.menuPage = Math.min(this.menuPage, pages.length - 1);
    const show = () => { const now = this.$('.bn-menu-view'); if (now) now.replaceChildren(this.drawPage(this.menuPage, 0)); };
    show();
    const turn = this.turn = Symbol('menu');
    if (this.busy) return;
    const missing = pages[this.menuPage].entries.filter((entry) => !this.thumbs.has(this.thumbKey(entry)));
    if (!missing.length) return;
    if (!(await engine.info()).ready) return; // the browser's converter is fetched when the disc is made
    await this.picturesFor(missing);
    if (this.turn === turn) show();
  }

  on_page(by) { const { pages } = this.menu(); this.menuPage = Math.max(0, Math.min(pages.length - 1, this.menuPage + Number(by))); this.render(); }
  async on_menuBack() {
    if (this.menuBack) { this.menuBack = null; this.render(); return; }
    const [source] = await pickSources(this.app, ['image'], { multiple: false });
    if (source) { this.menuBack = { source, image: await loadImage(source) }; this.render(); }
  }
  async on_menuMusic() {
    if (this.menuMusic) { this.menuMusic = null; this.render(); return; }
    const [source] = await pickSources(this.app, ['audio'], { multiple: false });
    if (source) { this.menuMusic = { source, seconds: (await engine.probe(source)).duration }; this.render(); }
  }

  /** The pages as program streams with their buttons. */
  async makeMenu() {
    const { o, bluray, picture: kind } = this;
    const { size, entries, pages } = this.menu();
    this.step(t('burner.menuMaking'), null);
    await this.picturesFor(entries, this.stop.signal);
    const music = this.menuMusic;
    const seconds = music ? Math.min(MENU_MUSIC, Math.max(2, music.seconds)) : 1;
    const out = [];
    for (const [n, page] of pages.entries()) {
      const picture = await new Promise((resolve) => { this.drawPage(n).toBlob(resolve, 'image/png'); });
      const vob = await this.stream({ inputs: [{ name: 'menu.png', file: new File([picture], 'menu.png') }, ...(music ? [music.source] : [])], name: `menu${n}`, ext: bluray ? 'm2ts' : 'vob', seconds, build: ({ inputs, output }) => [bluray ? bdMenuArgs({ input: inputs[0], music: inputs[1], output, picture: kind, surround: this.surround, seconds }) : menuArgs({ picture: inputs[0], music: inputs[1], output, pal: o.pal, wide: o.wide, seconds })] });
      out.push({ vob, buttons: discButtons(page, size, bluray ? size.width : 720) });
    }
    return out;
  }

  /** One file made by FFmpeg for the disc: a path in the scratch folder, or a blob in the browser. */
  async stream({ inputs, name, ext = 'vob', seconds, build, onProgress }) {
    const path = this.app.desktop ? await native.invoke('scratch_path', { name: `${name}.${ext}` }) : undefined;
    if (path) this.scratch.push(path);
    const result = await engine.run({ inputs, target: { ext, name, path }, seconds, signal: this.stop.signal, onProgress, build });
    return path ?? result.blob;
  }

  secondsOf(item) { return kindOf(item.source.name) === 'image' ? this.o.stills : item.facts?.duration ?? 0; }

  /** How much goes on the disc: { used, room } in seconds (audio CD) or bytes. */
  load() {
    const { kind } = this.o;
    const seconds = this.items.reduce((sum, i) => sum + this.secondsOf(i), 0);
    if (kind === 'audio') return { used: seconds, room: CD_SECONDS, text: `${clock(seconds)} / ${clock(CD_SECONDS)}`, seconds };
    const { disc } = this;
    const room = this.o.target === 'disc' && disc?.total ? (disc.rewritable ? Math.max(disc.total, disc.free) : disc.free) : DISC_BYTES[this.bluray ? this.o.bdSize : this.o.size];
    const used = kind === 'bluray' ? ((bdBitrate(seconds, room) + 700) * 1030 * seconds) / 8 : kind === 'video' ? ((dvdBitrate(seconds, room) + 250) * 1000 * seconds) / 8 : this.items.reduce((sum, i) => sum + i.size, 0);
    return { used, room, text: `${formatBytes(used)} / ${formatBytes(room)}`, seconds };
  }

  async on_start() {
    const { o, disc, toDisc } = this;
    const { ready } = this;
    const copy = o.kind === 'copy';
    if (!copy && !ready.length) return;
    if (!this.app.desktop && o.kind !== 'data' && !await readyEngine(this.app)) return;
    if (copy || toDisc) {
      if (!disc) { this.app.notify('error', t('burner.noDrive')); return; }
      if (!copy) {
        if (!disc.media) { this.app.notify('error', t('burner.noDisc')); return; }
        const choice = await this.app.ask({ icon: 'disc', title: t('burner.askTitle'), message: t(disc.blank ? 'burner.askBlank' : 'burner.askUsed', { drive: disc.name, media: disc.media }), buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'burn', label: t('burner.burn'), icon: 'toolBurner', primary: true }] });
        if (choice !== 'burn') return;
      }
    }
    Object.assign(this, { made: null, state: 'running', done: null, stop: new AbortController(), scratch: [] });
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
        if (this.app.desktop) {
          result = await resultPath(this.app, `${label}.iso`, 'video');
          await native.invoke('disc_image', { paths: ready.map((i) => i.source.path), label, video: false, out: result });
        } else result = this.keep(await dataImage({ label, files: ready.map((i) => ({ path: i.source.place ?? i.source.name, blob: i.source.file })) }, { signal: this.stop.signal, onProgress: (p) => this.step(t('burner.making'), p) }), `${label}.iso`);
      } else if (o.kind === 'data' || o.kind === 'image') await burn(o.kind, ready.map((i) => i.source.path));
      else if (o.kind === 'audio') {
        const tracks = await this.convertAll(ready, 'raw', ({ input, output }) => cdTrackArgs({ input, output, normalize: o.normalize }), 1);
        if (toDisc) await burn('audio', tracks); else result = await this.makeCdImage(ready, tracks, label);
      } else {
        const image = await (this.bluray ? this.makeBd(ready, label) : this.makeDvd(ready, label));
        if (toDisc) await burn('image', [image]); else result = image;
      }
      this.done = { path: this.app.desktop ? result : null, again: this.made, text: result ? t('tools.saved', { name: result.split(/[\\/]/).pop() }) : t('burner.burnt') };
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

  /** The browser's results: downloaded now, and once more when asked. Answers the name. */
  keep(blob, name) { (this.made ??= []).push({ blob, name }); download(blob, name); return name; }

  /** An audio CD as an image: the sound (BIN) and the list of its tracks (CUE). */
  async makeCdImage(ready, tracks, label) {
    const sizes = await Promise.all(tracks.map((x) => (typeof x === 'string' ? native.invoke('file_size', { path: x }) : x.size)));
    const list = ready.map((item, i) => ({ name: this.nameOf(item), sectors: cdSectors(sizes[i]) }));
    if (!this.app.desktop) {
      const bin = this.keep(joinTracks(tracks), `${label}.bin`);
      return this.keep(new Blob([cueText(bin, list)], { type: 'text/plain' }), `${label}.cue`);
    }
    const bin = await resultPath(this.app, `${label}.bin`, 'audio');
    await native.invoke('disc_join', { paths: tracks, out: bin });
    const cue = bin.replace(/\.bin$/i, '.cue');
    await native.writeBinaryFile(cue, new TextEncoder().encode(cueText(bin.split(/[\\/]/).pop(), list)));
    return cue;
  }

  /** The image of a DVD for players; in the scratch folder when it only goes on a disc. */
  async makeDvd(ready, label) {
    const { o, toDisc, bitrate } = this;
    const vobs = await this.convertAll(ready, 'vob', ({ input, output, item }) => dvdArgs({ input, output, source: { ...item.facts, kind: kindOf(item.source.name) }, pal: o.pal, wide: o.wide, bitrate, stillSeconds: o.stills }), 0.85);
    const pages = this.menuOn ? await this.makeMenu() : [];
    const job = { vobs, pages, label, pal: o.pal, wide: o.wide, chapters: o.chapters, repeat: o.repeat, plays: Boolean(this.menuMusic) };
    const watch = { signal: this.stop.signal, onProgress: (p) => this.step(t('burner.making'), 0.85 + p * 0.15) };
    if (!this.app.desktop) return this.keep(await dvdImage(job, watch), `${label}.iso`);
    const image = toDisc ? await native.invoke('scratch_path', { name: 'dvd.iso' }) : await resultPath(this.app, `${label}.iso`, 'video');
    if (toDisc) this.scratch.push(image);
    return dvdImage({ ...job, out: image }, watch);
  }

  /** The image of a Blu-ray disc for players. */
  async makeBd(ready, label) {
    const { o, toDisc, bitrate, picture } = this;
    const videos = await this.convertAll(ready, 'm2ts', ({ input, output, item }) => bdArgs({ input, output, source: { ...item.facts, kind: kindOf(item.source.name) }, picture, bitrate, surround: this.surround, stillSeconds: o.stills }), 0.85);
    const pages = this.menuOn ? await this.makeMenu() : [];
    const job = { videos, pages, label, picture: BD_PICTURES[picture], surround: this.surround, chapters: o.chapters, repeat: o.repeat, plays: Boolean(this.menuMusic) };
    const watch = { signal: this.stop.signal, onProgress: (p) => this.step(t('burner.making'), 0.85 + p * 0.15) };
    if (!this.app.desktop) return this.keep(await bdImage(job, watch), `${label}.iso`);
    const image = toDisc ? await native.invoke('scratch_path', { name: 'bluray.iso' }) : await resultPath(this.app, `${label}.iso`, 'video');
    if (toDisc) this.scratch.push(image);
    return bdImage({ ...job, out: image }, watch);
  }

  async convertAll(items, ext, build, share) {
    const out = [];
    const total = items.reduce((sum, i) => sum + this.secondsOf(i), 0) || 1;
    let before = 0;
    for (const [n, item] of items.entries()) {
      const seconds = this.secondsOf(item);
      const label = t('burner.converting', { name: item.source.name });
      out.push(await this.stream({ inputs: [item.source], name: `disc${n}`, ext, seconds, onProgress: (p) => this.step(label, ((before + p.value * seconds) / total) * share), build: ({ inputs, output }) => [build({ input: inputs[0], output, item })] }));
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
  on_again() { for (const { blob, name } of this.done.again) download(blob, name); }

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
    const running = this.busy;
    const list = this.items;
    const load = this.load();
    const full = load.used > load.room;
    const copy = o.kind === 'copy';
    const ordered = this.film || o.kind === 'audio';
    const adders = `${btn('add', 'importFile', t(`burner.add.${o.kind}`), { primary: !list.length })}${o.kind === 'data' ? btn('addFolder', 'folderOpen', t('burner.addFolder')) : ''}`;
    const menuView = this.menuOn && o.view === 'menu';
    const { pages } = menuView ? this.menu() : { pages: [] };
    const stage = menuView ? `<div class="bn-menu"><div class="bn-menu-view"></div><div class="bn-menu-turn">${btn('page', 'chevronLeft', t('burner.pageBack'), { value: -1, small: true, only: true, disabled: this.menuPage <= 0 })}<span>${e(t('burner.pageOf', { n: Math.min(this.menuPage, pages.length - 1) + 1, count: pages.length }))}</span>${btn('page', 'chevronRight', t('burner.pageNext'), { value: 1, small: true, only: true, disabled: this.menuPage >= pages.length - 1 })}</div></div>`
      : copy ? emptyState('copy', t('burner.copyTitle'), t('burner.copyHint'))
      : list.length ? `<div class="tk-list" data-scroll="list">${list.map((i, n) => this.rowHtml(i, n, ordered, running)).join('')}</div>` : emptyState(KINDS[o.kind], t(`burner.empty.${o.kind}`), t(`burner.hint.${o.kind}`), adders);
    const now = running ? `<div class="bn-now"><span>${e(this.now?.label ?? '')}</span><span class="tk-bar ${this.now?.part === null ? 'endless' : ''}"><b style="${this.now?.part ? `width:${this.now.part * 100}%` : ''}"></b></span></div>`
      : this.done ? `<div class="bn-now done">${icon('check')}<span>${e(this.done.text)}</span>${this.done.path ? btn('reveal', 'folder', t('tools.reveal'), { small: true }) : this.done.again ? btn('again', 'download', t('tools.download'), { small: true }) : ''}</div>` : '';
    const usable = list.some((i) => i.state !== 'failed') && !list.some((i) => i.state === 'reading');
    this.frame({
      actions: !copy && list.length ? `${adders}${btn('clear', 'clear', t('burner.clear'), { disabled: running })}` : '',
      stage: `<div class="bn-kinds">${seg('kind', this.kinds.map((k) => [k, t(`burner.kind.${k}`), KINDS[k]]), o.kind)}${this.menuOn ? seg('view', [['list', t('burner.view.list'), 'list'], ['menu', t('burner.view.menu'), 'discMenu']], o.view) : ''}</div>${stage}
        ${list.length && !copy && o.kind !== 'image' ? `<div class="bn-load ${full ? 'full' : ''}"><span class="tk-bar"><b style="width:${Math.min(100, (load.used / load.room) * 100)}%"></b></span><small>${e(load.text)}${full ? ` — ${e(t('burner.full'))}` : ''}</small></div>` : ''}${now}`,
      side: this.targetHtml(running) + this.contentsHtml() + (!copy && toDisc ? section(t('burner.writingSection'), 'toolBurner', `
          ${row(t('burner.speed'), select('speed', [[0, t('burner.fastest')], ...(disc?.speeds ?? []).map((s) => [s, speedText(s, disc.media)])], o.speed, { glyph: 'speed' }))}
          ${o.kind === 'audio' ? '' : row(t('burner.verify'), toggle('verify', o.verify, t('burner.verify')))}${row(t('burner.eject'), toggle('eject', o.eject, t('burner.eject')))}`, { id: 'writing' }) : ''),
      foot: `<span class="grow"></span>${running && ordered ? btn('stopJob', 'stop', t('confirm.cancel')) : ''}${btn('start', copy ? 'copy' : toDisc ? 'toolBurner' : 'isoFile', t(copy ? 'burner.copyStart' : toDisc ? 'burner.burn' : 'burner.makeIso'), { primary: true, disabled: running || (!copy && !usable) || (full && !this.film) })}`,
    });
    if (menuView) this.showMenu();
    this.app.renderStatus();
  }

  rowHtml(i, n, ordered, running) {
    const said = i.state === 'failed' ? `${icon('warning')}${e(i.error)}` : i.state === 'reading' ? e(t('burner.reading')) : `${ordered && this.secondsOf(i) ? `${clock(this.secondsOf(i))} · ` : ''}${formatBytes(i.size)}`;
    const kind = kindOf(i.source.name);
    return `<div class="tk-item state-${i.state || 'ready'}"><span class="tk-thumb">${ordered ? `<b class="bn-number">${n + 1}</b>` : icon(i.source.folder ? 'folder' : { video: 'fileVideo', audio: 'fileAudio', image: 'fileImage' }[kind] ?? 'file')}</span>
      <span class="tk-item-text"><b title="${e(i.source.path ?? i.source.place ?? i.source.name)}">${e(ordered && i.title ? i.title : i.source.place ?? i.source.name)}</b><small>${said}</small></span>
      <span class="tk-item-actions">${ordered ? `${btn('rename', 'edit', t('burner.rename'), { value: i.id, small: true, only: true, disabled: running })}${btn('up', 'arrowUp', t('burner.up'), { value: i.id, small: true, only: true, disabled: running || n === 0 })}${btn('down', 'arrowDown', t('burner.down'), { value: i.id, small: true, only: true, disabled: running || n === this.items.length - 1 })}` : ''}${btn('remove', 'trash', t('action.delete'), { value: i.id, small: true, only: true, disabled: running })}</span></div>`;
  }

  targetHtml(running) {
    const { o, disc } = this;
    const fixed = ['image', 'copy'].includes(o.kind);
    const sizes = o.kind === 'audio' ? '' : this.bluray ? row(t('burner.size'), select('bdSize', [['bd25', 'Blu-ray 25 GB'], ['bd50', 'Blu-ray 50 GB'], ['dvd5', 'DVD 4.7 GB'], ['dvd9', 'DVD DL 8.5 GB']], o.bdSize, { glyph: 'disc' })) : row(t('burner.size'), select('size', [['cd', 'CD 700 MB'], ['dvd5', 'DVD 4.7 GB'], ['dvd9', 'DVD DL 8.5 GB'], ['bd25', 'Blu-ray 25 GB'], ['bd50', 'Blu-ray 50 GB']], o.size, { glyph: 'disc' }));
    if (!this.app.desktop) return section(t('burner.target'), 'disc', `${sizes}<p class="tk-note">${e(t(o.kind === 'audio' ? 'burner.webNoteAudio' : 'burner.webNote'))}</p>`, { id: 'target' });
    const drive = `${row(t('burner.drive'), this.drives.length ? select('drive', this.drives.map((d) => [d.id, d.name]), this.drive, { glyph: 'disc' }) : `<small>${e(t(this.looking ? 'burner.looking' : 'burner.noDrive'))}</small>`)}
      ${disc ? row(t('burner.media'), `<small>${disc.media ? `${e(disc.media)} · ${e(t(disc.blank ? 'burner.blank' : 'burner.used'))}${disc.free ? ` · ${formatBytes(disc.free)}` : ''}` : e(t('burner.noDisc'))}</small>`) : ''}
      <div class="tk-two">${btn('refresh', 'refresh', t('burner.refresh'), { small: true, disabled: running })}${btn('erase', 'discErase', t('burner.eraseQuick'), { small: true, disabled: running || !disc?.rewritable })}</div>${this.driveError ? `<p class="tk-note warn">${e(this.driveError)}</p>` : ''}`;
    return section(t('burner.target'), 'disc', `
      ${fixed ? '' : row(t('burner.writeTo'), select('target', [['disc', t('burner.toDisc')], ['iso', t(o.kind === 'audio' ? 'burner.toCue' : 'burner.toIso')]], o.target, { glyph: 'isoFile' }))}
      ${fixed || o.target === 'disc' ? drive : sizes}`, { id: 'target' });
  }

  contentsHtml() {
    const { o } = this;
    if (o.kind === 'copy' || o.kind === 'image') return '';
    const label = row(t('burner.label'), text('label', o.label, { placeholder: stem(this.items[0]?.source.name ?? 'DISC').slice(0, 16) }));
    const chapters = row(t('burner.chapters'), select('chapters', [[0, t('burner.perVideo')], ...[5, 10, 15, 20, 30].map((n) => [n, t('burner.everyMinutes', { n })])], o.chapters, { glyph: 'list' }));
    const films = `${chapters}${row(t('burner.stills'), `${number('stills', o.stills, { min: 1, max: 120 })}<em>${e(t('burner.seconds'))}</em>`)}${row(t('burner.repeat'), toggle('repeat', o.repeat, t('burner.repeat')))}<p class="tk-note">${this.bluray ? `${BD_PICTURES[this.picture].label} · ` : ''}${e(t('burner.dvdNote', { kbps: this.film ? this.bitrate : 0 }))}</p>`;
    const body = {
      data: label,
      video: `${label}${row(t('burner.system'), select('pal', [['true', 'PAL (25 fps)'], ['false', 'NTSC (29.97 fps)']], String(o.pal), { glyph: 'tv' }))}${row(t('capture.aspect'), select('wide', [['true', '16:9'], ['false', '4:3']], String(o.wide), { glyph: 'aspectWide' }))}${films}`,
      bluray: `${label}${row(t('burner.picture'), select('picture', [['auto', t('burner.pictureAuto')], ...Object.entries(BD_PICTURES).map(([id, p]) => [id, p.label])], o.picture, { glyph: 'tv' }))}${row(t('burner.sound'), select('sound', [['stereo', t('burner.stereo')], ['surround', t('burner.surround')]], o.sound, { glyph: 'volume' }))}${films}`,
      audio: `${row(t('burner.normalize'), toggle('normalize', o.normalize, t('burner.normalize')))}<p class="tk-note">${e(t('burner.cdNote'))}</p>`,
    }[o.kind];
    const menu = !this.film ? '' : section(t('burner.menu'), 'discMenu', `
        ${row(t('burner.menuOn'), toggle('menu', o.menu, t('burner.menuOn')))}
        ${!o.menu ? '' : `${row(t('burner.menuTitle'), text('menuTitle', o.menuTitle, { placeholder: o.label || stem(this.items[0]?.source.name ?? '') }))}
        ${row(t('burner.menuTheme'), select('menuTheme', Object.keys(MENU_THEMES).map((id) => [id, t(`burner.theme.${id}`)]), o.menuTheme, { glyph: 'palette' }))}
        <div class="tk-two">${btn('menuBack', this.menuBack ? 'trash' : 'fileImage', t(this.menuBack ? 'burner.menuBackOff' : 'burner.menuBack'), { small: true })}${btn('menuMusic', this.menuMusic ? 'trash' : 'fileAudio', t(this.menuMusic ? 'burner.menuMusicOff' : 'burner.menuMusic'), { small: true })}</div>`}
        <p class="tk-note">${e(t('burner.menuNote'))}</p>`, { id: 'menu' });
    return section(t('burner.options'), 'adjustSliders', body, { id: 'options' }) + menu;
  }

  destroy() { this.stop?.abort(); this.unlisten?.(); super.destroy(); }
}
