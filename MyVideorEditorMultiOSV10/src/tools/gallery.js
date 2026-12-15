// The gallery: the photos and videos of the user's folders by date, with favourites, albums, search,
// duplicates, a viewer and slideshows. Files are only read; albums and favourites are kept in the settings.
import { engine, sourceOf } from '../convert/engine.js';
import { INPUTS, kindOf } from '../convert/formats.js';
import * as native from '../platform/native.js';
import { formatBytes, getLanguage, t } from '../i18n.js';
import { icon } from '../icons.js';
import { btn, dropUrl, e, emptyState, loadImage, pickFolder, pickSources, row, section, select, sendToEditor, slider, text, Tool, urlOf } from './kit.js';

const DEFAULTS = { folders: [], favourites: [], albums: [], sort: 'newest', size: 150 };
const THUMB = 360;

export default class Gallery extends Tool {
  id = 'gallery';

  constructor(app, host, params) {
    super(app, host, params);
    this.o = { ...DEFAULTS, ...(app.settings().tools.gallery ?? {}) };
    this.items = [];
    this.show = 'all';
    this.query = '';
    this.chosen = new Set();
    this.thumbs = new Map();
    this.waiting = [];
    this.working = 0;
    this.viewing = null;
    this.watcher = new IntersectionObserver((list) => { for (const x of list) if (x.isIntersecting) { this.watcher.unobserve(x.target); this.wantThumb(x.target); } }, { rootMargin: '400px' });
    this.stops.push(() => this.watcher.disconnect());
    host.addEventListener('dblclick', (event) => { const cell = event.target.closest('.gl-cell'); if (cell) this.on_view(cell.dataset.value); });
    if (this.o.folders.length && app.desktop) this.on_refresh(); else this.render();
  }

  open(params) { if (params.sources) return this.drop(params.sources); return undefined; }
  save() { this.app.updateSettings({ tools: { ...this.app.settings().tools, gallery: { ...this.o } } }, { quiet: true }); }

  // ───────────────────────── what is shown

  itemOf(source, extra = {}) { return { key: source.path ?? `${source.name}:${source.size}`, source, name: source.name, kind: kindOf(source.name, source.file?.type), size: source.size ?? 0, modified: source.file?.lastModified ?? 0, ...extra }; }

  async on_refresh() {
    const loose = this.items.filter((i) => i.loose);
    this.reading = true;
    this.render();
    try {
      const found = this.o.folders.length ? await native.invoke('scan_media', { dirs: this.o.folders, extensions: [...INPUTS.video, ...INPUTS.image], recursive: true }) : [];
      const seen = new Set(loose.map((i) => i.key));
      this.items = [...loose, ...found.filter((f) => !seen.has(f.path) && seen.add(f.path)).map((f) => this.itemOf(sourceOf(f.path), { size: f.size, modified: f.modified }))];
    } finally { this.reading = false; }
    this.render();
  }

  async on_addFolder() {
    if (!this.app.desktop) { await this.drop((await pickDirectoryWeb()).map(sourceOf)); return; }
    const dir = await pickFolder(this.app);
    if (!dir || this.o.folders.includes(dir)) return;
    this.o.folders = [...this.o.folders, dir];
    this.save();
    await this.on_refresh();
  }
  async on_addFiles() { await this.drop(await pickSources(this.app, ['image', 'video'])); }
  drop(sources) {
    const seen = new Set(this.items.map((i) => i.key));
    for (const source of sources) { const item = this.itemOf(source, { loose: true }); if (['image', 'video'].includes(item.kind) && !seen.has(item.key)) { seen.add(item.key); this.items.push(item); } }
    this.render();
  }
  on_removeFolder(dir) { this.o.folders = this.o.folders.filter((f) => f !== dir); this.save(); return this.on_refresh(); }

  shown() {
    const words = this.query.toLowerCase().split(/\s+/).filter(Boolean);
    const album = this.o.albums.find((a) => a.id === this.show);
    const fits = { all: () => true, image: (i) => i.kind === 'image', video: (i) => i.kind === 'video', favourites: (i) => this.o.favourites.includes(i.key), duplicates: (i) => this.same?.has(i.key) }[this.show] ?? ((i) => album?.items.includes(i.key));
    const list = this.items.filter((i) => fits(i) && words.every((w) => i.key.toLowerCase().includes(w)));
    const by = { newest: (a, b) => b.modified - a.modified, oldest: (a, b) => a.modified - b.modified, name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }), size: (a, b) => b.size - a.size }[this.o.sort];
    return this.show === 'duplicates' ? list.sort((a, b) => this.same.get(a.key).localeCompare(this.same.get(b.key))) : list.sort(by);
  }
  get picked() { return this.shown().filter((i) => this.chosen.has(i.key)); }

  option(key, value, element, live) {
    if (key === 'query') { this.query = value; this.render(); return; }
    if (key === 'size') { this.o.size = value; this.$('.gl-grid')?.style.setProperty('--gl-size', `${value}px`); if (!live) this.save(); return; }
    if (key.startsWith('album.')) { const a = this.o.albums.find((x) => x.id === key.slice(6)); if (a && value.trim()) a.name = value.trim(); } else this.o[key] = value;
    this.save();
    this.render();
  }

  on_show(what) { this.show = what; this.chosen.clear(); this.viewing = null; this.render(); }
  on_choose(key, element, event) {
    const list = this.shown();
    if (event.shiftKey && this.last) {
      const [a, b] = [list.findIndex((i) => i.key === this.last), list.findIndex((i) => i.key === key)].sort((x, y) => x - y);
      for (const i of list.slice(Math.max(0, a), b + 1)) this.chosen.add(i.key);
    } else if (event.ctrlKey || event.metaKey || event.target.closest('.gl-tick')) { if (!this.chosen.delete(key)) this.chosen.add(key); } else { const only = this.chosen.size === 1 && this.chosen.has(key); this.chosen.clear(); if (!only) this.chosen.add(key); }
    this.last = key;
    this.paintChosen();
  }
  on_selectAll() { const list = this.shown(); if (list.every((i) => this.chosen.has(i.key))) this.chosen.clear(); else for (const i of list) this.chosen.add(i.key); this.paintChosen(); }
  paintChosen() {
    for (const cell of this.host.querySelectorAll('.gl-cell')) cell.classList.toggle('chosen', this.chosen.has(cell.dataset.value));
    const foot = this.$('.gl-foot');
    if (foot) foot.innerHTML = this.footHtml();
    const tools = this.$('.gl-tools');
    if (tools) tools.innerHTML = this.toolsHtml();
  }

  on_heart(key) {
    const keys = key ? [key] : this.picked.map((i) => i.key);
    const add = !keys.every((k) => this.o.favourites.includes(k));
    this.o.favourites = add ? [...new Set([...this.o.favourites, ...keys])] : this.o.favourites.filter((k) => !keys.includes(k));
    this.save();
    this.render();
  }
  on_newAlbum() {
    const id = `a${Date.now()}`;
    this.o.albums = [...this.o.albums, { id, name: t('gallery.albumName', { n: this.o.albums.length + 1 }), items: this.picked.map((i) => i.key) }];
    this.save();
    this.on_show(id);
  }
  on_toAlbum(id) { const a = this.o.albums.find((x) => x.id === id); if (a) a.items = [...new Set([...a.items, ...this.picked.map((i) => i.key)])]; this.save(); this.render(); }
  on_fromAlbum() { const a = this.o.albums.find((x) => x.id === this.show); if (a) a.items = a.items.filter((k) => !this.chosen.has(k)); this.save(); this.chosen.clear(); this.render(); }
  on_deleteAlbum(id) { this.o.albums = this.o.albums.filter((a) => a.id !== id); this.save(); if (this.show === id) this.show = 'all'; this.render(); }

  /** Files with the same size are compared by their contents. */
  async on_duplicates() {
    const sizes = Map.groupBy ? Map.groupBy(this.items, (i) => i.size) : this.items.reduce((m, i) => m.set(i.size, [...(m.get(i.size) ?? []), i]), new Map());
    const same = new Map();
    for (const group of sizes.values()) {
      if (group.length < 2 || !group[0].size) continue;
      const prints = new Map();
      for (const item of group) {
        const blob = await engine.blobOf(item.source).catch(() => null);
        if (!blob) continue;
        // The ends and the middle tell photos and videos apart; whole videos are not read.
        const part = blob.size > 12e6 ? new Blob([blob.slice(0, 2e6), blob.slice(blob.size / 2, blob.size / 2 + 2e6), blob.slice(-2e6)]) : blob;
        const print = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await part.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');
        prints.set(print, [...(prints.get(print) ?? []), item]);
      }
      for (const [print, list] of prints) if (list.length > 1) for (const item of list) same.set(item.key, print);
    }
    if (!same.size) { this.app.notify('info', t('gallery.noDuplicates')); return; }
    this.same = same;
    this.app.notify('info', t('gallery.duplicatesFound', { count: same.size }));
    this.on_show('duplicates');
  }

  // ───────────────────────── what to do with the chosen

  get targets() { const list = this.viewing ? this.items.filter((i) => i.key === this.viewing) : this.picked; return list.length ? list : this.shown(); }
  on_editor() { return sendToEditor(this.app, this.targets.map((i) => i.source)); }
  async on_movie() { await sendToEditor(this.app, this.targets.map((i) => i.source)); await this.app.run('autoVideo'); }
  on_convert() { return this.app.openTool('converter', { sources: this.targets.map((i) => i.source) }); }
  on_photo() { return this.app.openTool('photo', { sources: this.targets.filter((i) => i.kind === 'image').slice(0, 1).map((i) => i.source) }); }
  on_collage() { return this.app.openTool('photo', { collage: this.targets.filter((i) => i.kind === 'image').slice(0, 9).map((i) => i.source) }); }
  on_player() { return this.app.openTool('player', { sources: this.targets.filter((i) => i.kind === 'video').map((i) => i.source) }); }
  on_burn() { return this.app.openTool('burner', { kind: 'data', sources: this.targets.map((i) => i.source) }); }
  on_reveal() { return native.invoke('reveal_path', { path: this.targets[0].source.path }); }

  // ───────────────────────── the viewer

  async on_view(key) { this.viewing = key; this.render(); await this.showBig(); }
  on_back() { this.viewing = null; clearInterval(this.slides); this.slides = null; if (document.fullscreenElement) document.exitFullscreen(); this.render(); }
  on_step(by) {
    const list = this.shown();
    const at = list.findIndex((i) => i.key === this.viewing);
    this.viewing = list[(at + Number(by) + list.length) % list.length]?.key ?? null;
    this.render();
    return this.showBig();
  }
  async showBig() {
    const item = this.items.find((i) => i.key === this.viewing);
    const box = this.$('.gl-big');
    if (!item || !box) return;
    if (item.kind === 'video') {
      const video = Object.assign(document.createElement('video'), { controls: true, autoplay: true, src: await urlOf(item.source) });
      video.onerror = () => this.app.openTool('player', { sources: [item.source] });
      if (this.viewing === item.key) box.replaceChildren(video);
      return;
    }
    const image = (await loadImage(item.source)).cloneNode();
    if (this.viewing === item.key && box.isConnected) box.replaceChildren(image);
  }
  async on_slideshow() {
    const list = this.picked.length > 1 ? this.picked : this.shown();
    if (!list.length) return;
    await this.on_view(list[0].key);
    await this.$('.gl-viewer')?.requestFullscreen?.().catch(() => {});
    clearInterval(this.slides);
    this.slides = setInterval(() => {
      if (!this.viewing || this.host.hidden) return;
      const video = this.$('.gl-big video');
      if (video && !video.ended) return;
      const at = list.findIndex((i) => i.key === this.viewing);
      this.viewing = list[(at + 1) % list.length].key;
      const title = this.$('.gl-title');
      if (title) title.textContent = this.items.find((i) => i.key === this.viewing)?.name ?? '';
      this.showBig();
    }, 4000);
  }

  key(event) {
    if (this.viewing) {
      const run = { Escape: () => this.on_back(), ArrowLeft: () => this.on_step(-1), ArrowRight: () => this.on_step(1) }[event.key];
      run?.();
      return Boolean(run);
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && this.items.length) { this.on_selectAll(); return true; }
    if (event.key === 'Enter' && this.chosen.size === 1) { this.on_view([...this.chosen][0]); return true; }
    return false;
  }

  // ───────────────────────── small pictures

  wantThumb(element) { this.waiting.push(element); this.nextThumb(); }
  nextThumb() {
    while (this.working < 4 && this.waiting.length) {
      const element = this.waiting.pop(); // what is on the screen now comes first
      if (!element.isConnected) continue;
      const item = this.items.find((i) => i.key === element.dataset.value);
      if (!item || this.thumbs.has(item.key)) continue;
      this.working += 1;
      this.makeThumb(item).catch(() => null).then((url) => {
        this.working -= 1;
        this.thumbs.set(item.key, url);
        const box = this.host.querySelector(`.gl-cell[data-value="${CSS.escape(item.key)}"] .gl-picture`);
        if (box) box.innerHTML = url ? `<img src="${url}" alt="" />` : icon(item.kind === 'video' ? 'fileVideo' : 'fileImage');
        this.nextThumb();
      });
    }
  }
  async makeThumb(item) {
    let picture;
    if (item.kind === 'video') {
      picture = Object.assign(document.createElement('video'), { muted: true, preload: 'auto', crossOrigin: 'anonymous', src: await urlOf(item.source) });
      await new Promise((resolve, reject) => { picture.onloadeddata = resolve; picture.onerror = reject; setTimeout(reject, 8000); });
      picture.currentTime = Math.min(1, picture.duration / 3);
      await new Promise((resolve) => { picture.onseeked = resolve; setTimeout(resolve, 3000); });
    } else picture = await loadImage(item.source);
    const [w, h] = [picture.videoWidth || picture.naturalWidth, picture.videoHeight || picture.naturalHeight];
    const k = Math.min(1, THUMB / Math.min(w, h));
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) });
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
    if (item.kind === 'video') { picture.removeAttribute('src'); picture.load(); }
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.8));
    return URL.createObjectURL(blob);
  }

  // ───────────────────────── the page

  footHtml() {
    const list = this.shown();
    const n = this.picked.length;
    return `<b>${e(n ? t('gallery.selected', { count: n }) : t('gallery.count', { count: list.length }))}</b><small>${formatBytes((n ? this.picked : list).reduce((sum, i) => sum + i.size, 0))}</small><span class="grow"></span>${btn('slideshow', 'slideshow', t('gallery.slideshow'), { disabled: !list.length })}${btn('movie', 'autoVideo', t('gallery.movie'), { primary: true, disabled: !list.length })}`;
  }

  toolsHtml() {
    const { picked } = this;
    const none = !picked.length;
    const album = this.o.albums.find((a) => a.id === this.show);
    return `<div class="tk-two">${btn('heart', 'heart', t('gallery.favourite'), { small: true, disabled: none })}${btn('selectAll', 'selectAll', t('gallery.selectAll'), { small: true, disabled: !this.items.length })}${btn('photo', 'toolPhoto', t('gallery.edit'), { small: true, disabled: !picked.some((i) => i.kind === 'image') })}${btn('collage', 'collage', t('gallery.collage'), { small: true, disabled: picked.filter((i) => i.kind === 'image').length < 2 })}${btn('editor', 'clapper', t('tools.toEditor'), { small: true, disabled: none })}${btn('convert', 'toolConverter', t('tool.converter'), { small: true, disabled: none })}${btn('player', 'toolPlayer', t('tool.player'), { small: true, disabled: !picked.some((i) => i.kind === 'video') })}${this.app.desktop ? `${btn('burn', 'toolBurner', t('tool.burner'), { small: true, disabled: none })}${btn('reveal', 'folder', t('tools.reveal'), { small: true, disabled: picked.length !== 1 })}` : ''}${album ? btn('fromAlbum', 'minus', t('gallery.fromAlbum'), { small: true, disabled: none }) : ''}</div>
      ${!none && this.o.albums.length ? `<div class="gl-add"><span>${e(t('gallery.toAlbum'))}</span>${this.o.albums.map((a) => btn('toAlbum', 'album', a.name, { value: a.id, small: true })).join('')}</div>` : ''}`;
  }

  render() {
    const { o } = this;
    const list = this.shown();
    if (this.viewing) {
      const item = this.items.find((i) => i.key === this.viewing);
      const loved = o.favourites.includes(this.viewing);
      this.frame({
        actions: `${btn('heart', loved ? 'heartOn' : 'heart', t('gallery.favourite'), { value: this.viewing, active: loved })}${item.kind === 'image' ? btn('photo', 'toolPhoto', t('gallery.edit')) : ''}${btn('editor', 'clapper', t('tools.toEditor'))}${btn('back', 'close', t('gallery.back'))}`,
        stage: `<div class="gl-viewer"><button type="button" class="gl-arrow left" data-act="step" data-value="-1" title="${e(t('player.prev'))}">${icon('chevronLeft')}</button><div class="gl-big"></div><button type="button" class="gl-arrow right" data-act="step" data-value="1" title="${e(t('player.next'))}">${icon('chevronRight')}</button><div class="gl-title">${e(item.name)}</div></div>`,
      });
      return;
    }
    const albums = o.albums.map((a) => [a.id, a.name, 'album', a.items.length]);
    const views = [['all', t('gallery.all'), 'toolGallery', this.items.length], ['image', t('gallery.photos'), 'picture', this.items.filter((i) => i.kind === 'image').length], ['video', t('gallery.videos'), 'fileVideo', this.items.filter((i) => i.kind === 'video').length], ['favourites', t('gallery.favourites'), 'heartOn', this.items.filter((i) => o.favourites.includes(i.key)).length], ...(this.same?.size ? [['duplicates', t('gallery.duplicates'), 'copy', this.same.size]] : [])];
    const button = ([id, label, glyph, count]) => `<button type="button" class="gl-nav ${this.show === id ? 'active' : ''}" data-act="show" data-value="${e(id)}">${icon(glyph)}<span>${e(label)}</span><small>${count}</small></button>`;
    const adders = `${btn('addFolder', 'folderOpen', t('gallery.addFolder'), { primary: !this.items.length })}${btn('addFiles', 'importFile', t('gallery.addFiles'))}`;
    this.frame({
      actions: this.items.length ? `<label class="gl-search">${icon('search')}<input type="search" data-opt="query" value="${e(this.query)}" placeholder="${e(t('gallery.search'))}" spellcheck="false" /></label>${adders}` : '',
      stage: this.reading ? `<div class="tk-empty"><p>${e(t('gallery.reading'))}</p><span class="tk-bar tk-loading endless"><b></b></span></div>` : !this.items.length ? emptyState('toolGallery', t('gallery.emptyTitle'), t('gallery.emptyHint'), adders) : !list.length ? `<div class="tk-empty"><p>${e(t('gallery.nothing'))}</p></div>` : `<div class="gl-scroll" data-scroll="grid">${this.gridHtml(list)}</div>`,
      side: `<div class="gl-navs">${views.map(button).join('')}</div>${section(t('gallery.albums'), 'album', `${albums.map((a) => `<div class="gl-album">${this.show === a[0] ? text(`album.${a[0]}`, a[1]) : button(a)}${btn('deleteAlbum', 'trash', t('gallery.deleteAlbum'), { value: a[0], small: true, only: true })}</div>`).join('')}<div class="tk-two">${btn('newAlbum', 'plus', t('gallery.newAlbum'), { small: true })}${btn('duplicates', 'copy', t('gallery.duplicates'), { small: true, disabled: this.items.length < 2 })}</div>`, { id: 'albums' })}
        ${section(t('gallery.tools'), 'selectAll', `<div class="gl-tools">${this.toolsHtml()}</div>`, { id: 'tools' })}
        ${section(t('gallery.view'), 'eye', `${row(t('gallery.sort'), select('sort', ['newest', 'oldest', 'name', 'size'].map((s) => [s, t(`gallery.sort.${s}`)]), o.sort, { glyph: 'sort' }))}${row(t('gallery.size'), slider('size', o.size, 90, 320))}`, { id: 'view' })}
        ${section(t('gallery.folders'), 'folder', this.app.desktop ? `${o.folders.map((f) => `<div class="gl-folder">${icon('folder')}<span title="${e(f)}">${e(f)}</span>${btn('removeFolder', 'close', t('gallery.removeFolder'), { value: f, small: true, only: true })}</div>`).join('')}<div class="tk-two">${btn('addFolder', 'folderOpen', t('gallery.addFolder'), { small: true })}${btn('refresh', 'refresh', t('gallery.refresh'), { small: true, disabled: !o.folders.length })}</div>` : `<p class="tk-note">${e(t('gallery.sessionNote'))}</p>`, { id: 'folders' })}`,
      foot: '<span class="gl-foot"></span>',
    });
    this.$('.gl-foot').innerHTML = this.footHtml();
    for (const cell of this.host.querySelectorAll('.gl-cell')) if (!this.thumbs.has(cell.dataset.value)) this.watcher.observe(cell);
    this.app.renderStatus();
  }

  gridHtml(list) {
    const dated = ['newest', 'oldest'].includes(this.o.sort) && this.show !== 'duplicates';
    const month = new Intl.DateTimeFormat(getLanguage(), { year: 'numeric', month: 'long' });
    const groups = [];
    for (const item of list) {
      const title = dated && item.modified ? month.format(item.modified) : '';
      if (groups.at(-1)?.title !== title) groups.push({ title, items: [] });
      groups.at(-1).items.push(item);
    }
    return groups.map((g) => `${g.title ? `<h3 class="gl-date">${e(g.title)}<small>${g.items.length}</small></h3>` : ''}<div class="gl-grid" style="--gl-size:${this.o.size}px">${g.items.map((i) => {
      const url = this.thumbs.get(i.key);
      const loved = this.o.favourites.includes(i.key);
      return `<div class="gl-cell ${this.chosen.has(i.key) ? 'chosen' : ''}" data-act="choose" data-value="${e(i.key)}" title="${e(i.key)}"><span class="gl-picture">${url ? `<img src="${url}" alt="" />` : icon(i.kind === 'video' ? 'fileVideo' : 'fileImage')}</span>${i.kind === 'video' ? `<span class="gl-kind">${icon('play')}</span>` : ''}<span class="gl-tick">${icon('check')}</span><button type="button" class="gl-heart ${loved ? 'on' : ''}" data-act="heart" data-value="${e(i.key)}" title="${e(t('gallery.favourite'))}">${icon(loved ? 'heartOn' : 'heart')}</button><b>${e(i.name)}</b></div>`;
    }).join('')}</div>`).join('');
  }

  destroy() { clearInterval(this.slides); for (const url of this.thumbs.values()) if (url) URL.revokeObjectURL(url); for (const i of this.items) dropUrl(i.source); super.destroy(); }
}

/** A whole folder in the browser. */
function pickDirectoryWeb() {
  const queue = globalThis.window?.__myvideoeditorFolderPicks;
  if (Array.isArray(queue) && queue.length) return Promise.resolve(queue.shift());
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', webkitdirectory: true, multiple: true });
    input.onchange = () => resolve([...input.files]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}
