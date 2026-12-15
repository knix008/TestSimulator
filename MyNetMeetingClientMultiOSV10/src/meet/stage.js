// The meeting's stage in the middle of the window: everyone's video as tiles, arranged by the layout
// (auto, gallery, speaker, sidebar, focus), the shared screens, the whiteboard, the pinned and
// spotlighted people, reactions, captions, the drawing on shared screens and remote control.
//
// Tiles are kept (never drawn again from HTML) so the videos play on; an update only moves them,
// sizes them and changes their marks. The sound of the others plays through <audio> elements of its
// own, so a person off the page is still heard.
import { t } from '../i18n.js';
import { MAX_SEATS, sceneUrl, seats } from './scenes.js';
import { icon } from '../icons.js';
import { escapeHtml as h } from '../ui/dom.js';
import { Annotation } from './whiteboard.js';

export const LAYOUTS = ['auto', 'gallery', 'speaker', 'sidebar', 'sideBySide', 'focus'];
export const LAYOUT_ICONS = { auto: 'autoView', gallery: 'gallery', speaker: 'speakerView', sidebar: 'sidebarView', sideBySide: 'sideBySideView', focus: 'spotlight' };
export const PAGE_SIZES = [4, 9, 16, 25, 49];
const STATUS_EMOJI = { yes: '✅', no: '❌', slower: '🐢', faster: '🐇', away: '🌙', coffee: '☕' };
const AVATAR_COLORS = ['#3a6cf0', '#e5484d', '#30a46c', '#f76b15', '#8e4ec6', '#0090ff', '#d6409f', '#12a594', '#ad7f58'];

export const colorOf = (id) => AVATAR_COLORS[Number(id) % AVATAR_COLORS.length];
export const initialsOf = (name) => {
  const parts = String(name ?? '?').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (/[가-힣]/.test(parts[0])) return parts[0].slice(-2);
  return (parts[0][0] + (parts[1]?.[0] ?? '')).toUpperCase();
};

/** The grid that gives n tiles of `aspect` the largest size in w × h. */
export function bestGrid(n, w, h, aspect = 16 / 9, gap = 8) {
  let best = { cols: 1, rows: 1, tw: 0, th: 0 };
  for (let cols = 1; cols <= Math.max(1, n); cols += 1) {
    const rows = Math.ceil(n / cols);
    let tw = (w - gap * (cols - 1)) / cols;
    let th = tw / aspect;
    if (th * rows + gap * (rows - 1) > h) {
      th = (h - gap * (rows - 1)) / rows;
      tw = th * aspect;
    }
    if (tw > best.tw) best = { cols, rows, tw: Math.floor(tw), th: Math.floor(th) };
  }
  return best;
}

/** The rectangle the picture takes inside a video element (object-fit: contain). */
export function contentRect(video) {
  const r = video.getBoundingClientRect();
  const vw = video.videoWidth || 16;
  const vh = video.videoHeight || 9;
  const k = Math.min(r.width / vw, r.height / vh);
  const w = vw * k;
  const hh = vh * k;
  return { left: r.left + (r.width - w) / 2, top: r.top + (r.height - hh) / 2, width: w, height: hh, outer: r };
}

export class Stage {
  /**
   * ctx: me() → my id; people() → the people on stage (my room), me included; settings() → the app's;
   * view() → { layout, pinned, page, whiteboard, hideSelf, hideNoVideo, mirror, pageSize, annotate, annotateMode };
   * meeting() → the meeting state; stream(person, kind) → MediaStream; speaking → Set of ids;
   * onTileMenu(person, kind, anchor); onPin(key); onPage(delta); sendAnnotate(op); rcTarget() → id I control;
   * rcInput(ev); whiteboardHost → element.
   */
  constructor(host, ctx) {
    this.host = host;
    this.ctx = ctx;
    this.tiles = new Map();
    this.audios = new Map();
    this.annotations = new Map();
    this.volumes = new Map();
    this.host.innerHTML = `<div class="stage">
      <div class="stage-body">
        <div class="stage-main"></div>
        <div class="stage-divider" role="separator" aria-orientation="vertical" title="${h(t('stage.divider'))}" aria-label="${h(t('stage.divider'))}"></div>
        <div class="stage-strip"></div>
        <div class="stage-grid"></div>
      </div>
      <button class="stage-page prev icon-button" data-stage-page="-1" title="${h(t('stage.prevPage'))}" aria-label="${h(t('stage.prevPage'))}">${icon('chevronLeft')}</button>
      <button class="stage-page next icon-button" data-stage-page="1" title="${h(t('stage.nextPage'))}" aria-label="${h(t('stage.nextPage'))}">${icon('chevronRight')}</button>
      <span class="stage-page-label"></span>
      <div class="stage-captions" aria-live="polite"></div>
      <div class="stage-reactions" aria-hidden="true"></div>
      <div class="stage-banner"></div>
      <div class="stage-audio" hidden></div>
    </div>`;
    this.root = host.querySelector('.stage');
    this.main = host.querySelector('.stage-main');
    this.strip = host.querySelector('.stage-strip');
    this.grid = host.querySelector('.stage-grid');
    this.captions = [];
    this.observer = new ResizeObserver(() => this.size());
    this.observer.observe(this.root);
    this.root.addEventListener('click', (event) => {
      const menu = event.target.closest('[data-tile-menu]');
      if (menu) { const tile = menu.closest('.tile'); this.ctx.onTileMenu(this.personOf(tile), tile.dataset.kind, menu); return; }
      const page = event.target.closest('[data-stage-page]');
      if (page) this.ctx.onPage(Number(page.dataset.stagePage));
    });
    this.root.addEventListener('dblclick', (event) => {
      const tile = event.target.closest('.tile');
      if (tile && !tile.classList.contains('rc-active')) this.ctx.onPin(tile.dataset.key);
    });
    this.root.addEventListener('contextmenu', (event) => {
      const tile = event.target.closest('.tile');
      if (!tile || tile.classList.contains('rc-active')) return;
      event.preventDefault();
      this.ctx.onTileMenu(this.personOf(tile), tile.dataset.kind, { x: event.clientX, y: event.clientY });
    });
    this.bindRemoteControl();
    this.bindDivider();
    this.bindReorder();
  }

  /** Side by side: the line between the shared screen and the people is dragged (25–80 %). */
  bindDivider() {
    const line = this.root.querySelector('.stage-divider');
    line.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      line.setPointerCapture(event.pointerId);
      const body = this.root.querySelector('.stage-body').getBoundingClientRect();
      let ratio = null;
      const move = (e) => {
        ratio = Math.min(0.8, Math.max(0.25, (e.clientX - body.left) / body.width));
        // A redraw while dragging (someone speaks, a camera goes on) keeps the line where the hand has it.
        this.dragRatio = ratio;
        this.root.style.setProperty('--sbs', `${(ratio * 100).toFixed(1)}%`);
        this.size();
      };
      const up = () => {
        line.removeEventListener('pointermove', move);
        line.removeEventListener('pointerup', up);
        line.removeEventListener('pointercancel', up);
        if (ratio !== null) this.ctx.onSideRatio?.(Number(ratio.toFixed(3)));
        this.dragRatio = null;
      };
      line.addEventListener('pointermove', move);
      line.addEventListener('pointerup', up);
      line.addEventListener('pointercancel', up);
    });
  }

  /** The gallery's video tiles are dragged into another order (this window's, or everyone's from a host). */
  bindReorder() {
    const camOf = (event) => event.target?.closest?.('.stage-grid > .tile.cam') ?? null;
    const clear = () => { for (const el of this.grid.querySelectorAll('.drop-before, .drop-after')) el.classList.remove('drop-before', 'drop-after'); };
    this.root.addEventListener('dragstart', (event) => {
      const tile = camOf(event);
      if (!tile?.draggable) return;
      this.dragging = Number(tile.dataset.id);
      event.dataTransfer.setData('application/x-mymeet-tile', tile.dataset.id);
      event.dataTransfer.effectAllowed = 'move';
      tile.classList.add('dragging');
    });
    this.root.addEventListener('dragover', (event) => {
      if (!this.dragging) return;
      const tile = camOf(event);
      if (!tile || Number(tile.dataset.id) === this.dragging) { clear(); return; }
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      const r = tile.getBoundingClientRect();
      const after = event.clientX > r.left + r.width / 2;
      clear();
      tile.classList.add(after ? 'drop-after' : 'drop-before');
    });
    this.root.addEventListener('drop', (event) => {
      if (!this.dragging) return;
      const tile = camOf(event);
      event.preventDefault();
      clear();
      if (!tile) return;
      const target = Number(tile.dataset.id);
      const r = tile.getBoundingClientRect();
      const after = event.clientX > r.left + r.width / 2;
      this.reorder(this.dragging, target, after);
    });
    this.root.addEventListener('dragend', () => {
      this.dragging = 0;
      clear();
      for (const el of this.grid.querySelectorAll('.dragging')) el.classList.remove('dragging');
    });
  }

  /** Puts person `id` before (or after) person `target` in the order of everyone's video. */
  reorder(id, target, after = false) {
    const ids = (this.camOrder ?? []).filter((x) => x !== id);
    const at = ids.indexOf(target);
    if (at < 0) return;
    ids.splice(after ? at + 1 : at, 0, id);
    this.ctx.onReorder?.(ids);
  }

  personOf(tile) { return this.ctx.people().find((p) => String(p.id) === tile.dataset.id) ?? null; }

  destroy() {
    this.observer.disconnect();
    for (const a of this.audios.values()) { a.srcObject = null; a.remove(); }
    for (const tile of this.tiles.values()) { const v = tile.querySelector('video'); if (v) v.srcObject = null; }
    this.tiles.clear();
    this.audios.clear();
    this.host.innerHTML = '';
  }

  tile(key, person, kind) {
    let el = this.tiles.get(key);
    if (!el) {
      el = document.createElement('div');
      el.className = `tile ${kind}`;
      el.dataset.key = key;
      el.dataset.id = String(person.id);
      el.dataset.kind = kind;
      el.innerHTML = `<video autoplay playsinline muted></video>
        <div class="tile-avatar"><span></span></div>
        ${kind === 'screen' ? '<canvas class="annot-layer"></canvas>' : ''}
        <div class="tile-top"></div>
        <div class="tile-name"><span class="tile-mic"></span><b></b><small></small></div>
        <button class="tile-menu icon-button" data-tile-menu title="${h(t('tile.more'))}" aria-label="${h(t('tile.more'))}">${icon('more')}</button>
        <div class="tile-react"></div>`;
      this.tiles.set(key, el);
      // The first frame (or a new size) of a stream that was still silent: the tile shows the video now.
      const video = el.querySelector('video');
      const again = () => { if (el.classList.contains('no-video') && video.videoWidth) this.update(); };
      video.addEventListener('loadeddata', again);
      video.addEventListener('resize', again);
      if (kind === 'screen') {
        const canvas = el.querySelector('.annot-layer');
        this.annotations.set(person.id, new Annotation(canvas, { send: (op) => this.ctx.sendAnnotate(op), target: person.id }));
      }
    }
    return el;
  }

  /** Lays the stage out anew (people, streams, layout or marks changed). */
  update() {
    const ctx = this.ctx;
    const me = ctx.me();
    const view = ctx.view();
    const meeting = ctx.meeting() ?? {};
    const people = ctx.people();
    const speaking = ctx.speaking;
    const list = [];
    // Focus mode: a participant sees the hosts' video only; a participant's shared screen reaches the hosts only.
    const myRole = people.find((p) => p.id === me)?.role;
    const iMod = myRole === 'host' || myRole === 'cohost';
    const isMod = (p) => p.role === 'host' || p.role === 'cohost';
    const focus = Boolean(meeting.settings?.focusMode) && !iMod;
    this.focusHidden = (p) => focus && p.id !== me && !isMod(p) && !(meeting.spotlight ?? []).includes(p.id);
    for (const p of people) {
      if (p.screen && !(focus && !isMod(p) && p.id !== me)) list.push({ key: `${p.id}:screen`, person: p, kind: 'screen' });
    }
    for (const p of people) {
      if (p.role === 'viewer' && p.id !== me) continue;
      if (p.companion && p.id !== me) continue;
      if (p.id === me && view.hideSelf && people.length > 1) continue;
      if (view.hideNoVideo && !p.video && p.id !== me && !speaking.has(p.id)) continue;
      list.push({ key: `${p.id}:cam`, person: p, kind: 'cam' });
    }
    // An order of the video: the hosts' for everyone, else this window's own (dragged in the gallery).
    const order = meeting.videoOrder?.length ? meeting.videoOrder : view.order ?? [];
    this.ordered = order.length > 0;
    if (this.ordered) {
      const at = new Map(order.map((id, i) => [id, i]));
      const cams = list.filter((x) => x.kind === 'cam').sort((a, b) => (at.get(a.person.id) ?? 1e9) - (at.get(b.person.id) ?? 1e9));
      list.splice(0, list.length, ...list.filter((x) => x.kind !== 'cam'), ...cams);
    }
    this.camOrder = list.filter((x) => x.kind === 'cam').map((x) => x.person.id);
    const keys = new Set(list.map((x) => x.key));
    for (const [key, el] of this.tiles) {
      if (keys.has(key)) continue;
      const v = el.querySelector('video');
      if (v) v.srcObject = null;
      el.remove();
      this.tiles.delete(key);
      if (key.endsWith(':screen')) this.annotations.delete(Number(key.split(':')[0]));
    }
    // What goes large: a pin of one's own, the host's spotlight, the newest shared screen, the whiteboard.
    const spot = (meeting.spotlight ?? []).map((id) => `${id}:cam`).filter((k) => keys.has(k));
    const screens = list.filter((x) => x.kind === 'screen').map((x) => x.key);
    let mains = [];
    if (view.pinned && keys.has(view.pinned)) mains = [view.pinned];
    else if (spot.length) mains = spot;
    else if (screens.length) mains = screens.slice(-1);
    const board = view.whiteboard;
    let layout = view.layout;
    if (layout === 'auto') layout = board || mains.length ? 'sidebar' : 'gallery';
    if (layout === 'gallery' && (board || mains.length)) layout = 'sidebar';
    // Side by side: the shared screen (or the board) and the people's gallery; nothing shared, the gallery.
    if (layout === 'sideBySide' && !board && !mains.length) layout = 'gallery';
    // The immersive view the host turned on: everyone in one room (a shared screen or the board still goes large).
    const scene = meeting.settings?.immersive;
    if (scene && scene !== 'off' && !board && !mains.length) layout = 'immersive';
    this.root.dataset.scene = layout === 'immersive' ? scene : '';
    if (!mains.length && !board && layout !== 'gallery') {
      const active = [...speaking].map((id) => `${id}:cam`).find((k) => keys.has(k) && !k.startsWith(`${me}:`)) ?? this.lastActive;
      const fallback = list.find((x) => x.person.id !== me)?.key ?? list[0]?.key;
      mains = [keys.has(active) ? active : fallback].filter(Boolean);
      if (mains[0]) this.lastActive = mains[0];
    }
    this.root.dataset.layout = layout;
    this.root.style.setProperty('--sbs', `${((this.dragRatio ?? view.sideRatio ?? 0.6) * 100).toFixed(1)}%`);
    this.root.classList.toggle('with-board', Boolean(board));
    const wb = ctx.whiteboardHost;
    if (board && wb && wb.parentElement !== this.main) { this.main.innerHTML = ''; this.main.append(wb); }
    if (!board && wb?.parentElement === this.main) wb.remove();

    let gridKeys = [];
    let mainKeys = [];
    let stripKeys = [];
    let pages = 1;
    if (layout === 'gallery' || layout === 'immersive' || layout === 'sideBySide') {
      const size = layout === 'immersive' ? MAX_SEATS : view.pageSize;
      if (layout === 'sideBySide') mainKeys = board ? [] : mains;
      const pool = layout === 'sideBySide' ? list.filter((x) => !mains.includes(x.key)) : list;
      pages = Math.max(1, Math.ceil(pool.length / size));
      const page = Math.min(view.page, pages - 1);
      // More people than fit: the people speaking and the hands come first (one page, or an order
      // someone set, keeps its order).
      const ordered = pages > 1 && !this.ordered ? [...pool].sort((a, b) => rank(b, me, speaking) - rank(a, me, speaking)) : pool;
      gridKeys = ordered.slice(page * size, page * size + size).map((x) => x.key);
      this.page = page;
    } else {
      mainKeys = board ? [] : mains;
      stripKeys = layout === 'focus' ? [] : list.map((x) => x.key).filter((k) => !mainKeys.includes(k));
    }
    this.pages = pages;
    this.root.querySelector('.stage-page-label').textContent = pages > 1 ? `${this.page + 1} / ${pages}` : '';
    this.root.classList.toggle('paged', pages > 1);

    const place = (container, ks) => {
      let i = 0;
      for (const key of ks) {
        const item = list.find((x) => x.key === key);
        const el = this.tile(key, item.person, item.kind);
        if (container.children[i] !== el) container.insertBefore(el, container.children[i] ?? null);
        i += 1;
      }
      for (const child of [...container.children]) if (!ks.includes(child.dataset.key) && child.classList.contains('tile')) child.remove();
    };
    if (!board) place(this.main, mainKeys);
    place(this.strip, stripKeys);
    place(this.grid, gridKeys);
    // Tiles off the page are not shown: their videos stop decoding.
    const shown = new Set([...mainKeys, ...stripKeys, ...gridKeys]);
    for (const [key, el] of this.tiles) if (!shown.has(key)) el.remove();

    for (const item of list) this.mark(item, { me, view, meeting, speaking, main: mainKeys.includes(item.key), shown: shown.has(item.key) });
    // Video tiles of the gallery can be dragged into another order (unless the hosts set everyone's).
    const movable = (layout === 'gallery' || layout === 'sideBySide') && (this.ctx.canReorder?.() ?? true);
    for (const [key, el] of this.tiles) el.draggable = movable && key.endsWith(':cam') && gridKeys.includes(key);
    this.updateAudio(people, me);
    this.size();
  }

  mark(item, { me, view, meeting, speaking, main, shown }) {
    const { person: p, kind, key } = item;
    const el = this.tiles.get(key);
    if (!el) return;
    const video = el.querySelector('video');
    const hiddenByFocus = kind === 'cam' && Boolean(this.focusHidden?.(p));
    const stream = shown && !hiddenByFocus ? this.ctx.stream(p, kind) : null;
    if (video.srcObject !== stream) video.srcObject = stream;
    // A remote track goes "muted" for a moment whenever frames pause; once a frame has shown, keep the picture.
    const hasVideo = Boolean(stream?.getVideoTracks().some((tr) => tr.readyState === 'live' && (!tr.muted || video.videoWidth > 0))) && (kind === 'screen' || p.video);
    if (stream && video.paused) video.play().catch(() => {});
    el.classList.toggle('no-video', !hasVideo);
    el.classList.toggle('focus-hidden', hiddenByFocus);
    // Watermark: the viewer's own name across a shared screen (a picture of it names who took it).
    const mark = kind === 'screen' && meeting.settings?.watermark && p.id !== me ? (this.ctx.myName?.() ?? '') : '';
    let wm = el.querySelector('.tile-watermark');
    if (mark && !wm) { wm = document.createElement('div'); wm.className = 'tile-watermark'; wm.setAttribute('aria-hidden', 'true'); el.querySelector('.tile-top').before(wm); }
    if (wm && !mark) wm.remove();
    if (mark && wm.dataset.name !== mark) { wm.dataset.name = mark; wm.innerHTML = Array.from({ length: 24 }, () => `<span>${h(mark)}</span>`).join(''); }
    el.classList.toggle('self', p.id === me);
    el.classList.toggle('mirror', p.id === me && kind === 'cam' && view.mirror);
    el.classList.toggle('speaking', kind === 'cam' && speaking.has(p.id));
    el.classList.toggle('main', main);
    el.classList.toggle('pinned', view.pinned === key);
    el.classList.toggle('spotlit', (meeting.spotlight ?? []).includes(p.id) && kind === 'cam');
    el.classList.toggle('hand', Boolean(p.handAt));
    el.classList.toggle('rc-active', kind === 'screen' && this.ctx.rcTarget() === p.id);
    const avatar = el.querySelector('.tile-avatar span');
    avatar.textContent = initialsOf(p.name);
    avatar.style.background = colorOf(p.id);
    const name = p.id === me ? t('tile.you', { name: p.name }) : p.name;
    el.querySelector('.tile-name b').textContent = kind === 'screen' ? t('tile.screenOf', { name: p.name }) : name;
    el.querySelector('.tile-name small').textContent = kind === 'cam' && p.role !== 'participant' ? t(`role.${p.role}`) : '';
    el.querySelector('.tile-mic').innerHTML = kind === 'cam' ? icon(p.audio ? 'mic' : 'micOff', `icon ${p.audio ? '' : 'off'}`) : icon('screenShare');
    const quality = this.ctx.quality?.(p.id) ?? 0;
    const marks = [
      hiddenByFocus ? `<span class="tile-badge" title="${h(t('tile.focusHidden'))}">${icon('focusMode')}</span>` : '',
      p.handAt ? `<span class="tile-badge hand" title="${h(t('tile.hand'))}">✋</span>` : '',
      p.status && STATUS_EMOJI[p.status] ? `<span class="tile-badge" title="${h(t(`status.${p.status}`))}">${STATUS_EMOJI[p.status]}</span>` : '',
      (meeting.recording ?? []).includes(p.id) && kind === 'cam' ? `<span class="tile-badge rec" title="${h(t('tile.recording'))}">${icon('record')}</span>` : '',
      kind === 'cam' && p.interpLang && meeting.interpretation?.on ? `<span class="tile-badge interp" title="${h(t('interp.speaking', { lang: t(`tlang.${p.interpLang}`) }))}">${icon('interpretation')}<b>${h(p.interpLang.toUpperCase())}</b></span>` : '',
      p.device === 'phone' && kind === 'cam' ? `<span class="tile-badge" title="${h(t('phone.caller'))}">${icon('phone')}</span>` : '',
      view.pinned === key ? `<span class="tile-badge" title="${h(t('tile.pinned'))}">${icon('pin')}</span>` : '',
      (meeting.spotlight ?? []).includes(p.id) && kind === 'cam' ? `<span class="tile-badge" title="${h(t('tile.spotlit'))}">${icon('spotlight')}</span>` : '',
      p.id !== me && kind === 'cam' && quality ? `<span class="tile-badge net q${quality}" title="${h(t(`net.quality${quality}`))}">${icon(quality >= 3 ? 'signalGood' : 'signalWeak')}</span>` : '',
    ].join('');
    const top = el.querySelector('.tile-top');
    if (top.dataset.marks !== marks) { top.dataset.marks = marks; top.innerHTML = marks; }
    if (kind === 'screen') {
      const a = this.annotations.get(p.id);
      if (a) {
        a.setOn(Boolean(view.annotate) && main, view.annotateMode);
        this.placeOverlay(el, video);
      }
    }
  }

  placeOverlay(el, video) {
    const canvas = el.querySelector('.annot-layer');
    if (!canvas || !video.videoWidth) return;
    const c = contentRect(video);
    const outer = el.getBoundingClientRect();
    Object.assign(canvas.style, { left: `${c.left - outer.left}px`, top: `${c.top - outer.top}px`, width: `${c.width}px`, height: `${c.height}px` });
    this.annotations.get(Number(el.dataset.id))?.draw();
  }

  annotate(op, from) {
    this.annotations.get(Number(op?.target))?.apply(op, from);
  }

  clearAnnotations(target) { this.annotations.get(target)?.clear(); }

  /** The others' sound: one <audio> per stream that has sound; companions and "speaker off" hear nothing. */
  updateAudio(people, me) {
    const box = this.root.querySelector('.stage-audio');
    const settings = this.ctx.settings();
    const want = new Map();
    for (const p of this.ctx.allPeople()) {
      if (p.id === me) continue;
      for (const kind of ['cam', 'screen', 'phone']) {
        const stream = this.ctx.stream(p, kind);
        if (stream?.getAudioTracks().length) want.set(`${p.id}:${kind}`, { stream, p });
      }
    }
    for (const [key, el] of this.audios) if (!want.has(key)) { el.srcObject = null; el.remove(); this.audios.delete(key); }
    for (const [key, { stream, p }] of want) {
      let el = this.audios.get(key);
      if (!el) { el = document.createElement('audio'); el.autoplay = true; el.dataset.key = key; box.append(el); this.audios.set(key, el); }
      if (el.srcObject !== stream) el.srcObject = stream;
      // Another room (breakout) is not heard; a companion device hears nothing.
      const sameRoom = people.some((x) => x.id === p.id);
      el.muted = !sameRoom || Boolean(this.ctx.deaf());
      el.volume = Math.min(1, (this.volumes.get(p.id) ?? 100) / 100) * this.channelGain(p, me);
      if (el.paused) el.play().catch(() => {});
      if (settings.speaker && el.setSinkId && el.dataset.sink !== settings.speaker) { el.dataset.sink = settings.speaker; el.setSinkId(settings.speaker).catch(() => {}); }
    }
  }

  setVolume(id, percent) { this.volumes.set(id, percent); this.updateAudio(this.ctx.people(), this.ctx.me()); }

  /** Interpretation: an interpreter is heard on the channel they speak into only; with a channel chosen,
   *  the floor plays quietly (or not at all); an interpreter hears the floor and not the other interpreters. */
  channelGain(p, me) {
    const it = this.ctx.meeting()?.interpretation;
    if (!it?.on) return 1;
    const interpreter = it.interpreters.some((x) => x.id === p.id);
    const iInterpret = it.interpreters.some((x) => x.id === me);
    const listen = iInterpret ? '' : (this.ctx.listen?.() ?? { lang: '' });
    if (interpreter) return !iInterpret && listen.lang && p.interpLang === listen.lang ? 1 : 0;
    if (!listen.lang) return 1;
    return listen.muteOriginal ? 0 : 0.2;
  }

  size() {
    const root = this.root;
    const body = root.querySelector('.stage-body').getBoundingClientRect();
    if (!body.width) return;
    const layout = root.dataset.layout;
    const gap = 8;
    // Seats of the immersive view; tiles elsewhere lose them.
    const seated = layout === 'immersive' ? [...this.grid.children].filter((c) => c.classList.contains('tile')) : [];
    for (const el of this.tiles.values()) if (!seated.includes(el) && el.classList.contains('seat')) { el.classList.remove('seat'); el.style.left = el.style.top = el.style.width = el.style.height = ''; }
    if (layout === 'immersive') {
      const scale = Math.min((body.width - 8) / 16, (body.height - 8) / 9);
      const w = Math.floor(16 * scale);
      const hh = Math.floor(9 * scale);
      Object.assign(this.grid.style, { width: `${w}px`, height: `${hh}px`, backgroundImage: sceneUrl(root.dataset.scene), gridTemplateColumns: '', gridAutoRows: '' });
      const boxes = seats(root.dataset.scene, seated.length);
      seated.forEach((el, i) => {
        const b = boxes[i];
        if (!b) { el.style.display = 'none'; return; }
        el.classList.add('seat');
        el.style.display = '';
        Object.assign(el.style, { left: `${b.x * w}px`, top: `${b.y * hh}px`, width: `${b.w * w}px`, height: `${b.h * hh}px` });
      });
    } else if (this.grid.style.backgroundImage) {
      Object.assign(this.grid.style, { width: '', height: '', backgroundImage: '' });
    }
    if (layout === 'gallery' || layout === 'sideBySide') {
      const n = [...this.grid.children].filter((c) => c.classList.contains('tile')).length;
      const box = layout === 'sideBySide' ? this.grid.getBoundingClientRect() : body;
      const g = bestGrid(n, box.width - 16, box.height - 16, 16 / 9, gap);
      this.grid.style.gridTemplateColumns = `repeat(${g.cols}, ${g.tw}px)`;
      this.grid.style.gridAutoRows = `${g.th}px`;
    }
    for (const el of root.querySelectorAll('.tile.screen')) this.placeOverlay(el, el.querySelector('video'));
  }

  // ───────── reactions, captions, banners

  react(id, emoji, name) {
    const el = this.tiles.get(`${id}:cam`)?.querySelector('.tile-react');
    if (el) {
      el.textContent = emoji;
      el.classList.remove('show');
      void el.offsetWidth;
      el.classList.add('show');
    }
    const lane = this.root.querySelector('.stage-reactions');
    const bubble = document.createElement('span');
    bubble.className = 'float-react';
    bubble.style.left = `${8 + Math.random() * 18}%`;
    bubble.innerHTML = `<i>${h(emoji)}</i><small>${h(name)}</small>`;
    lane.append(bubble);
    setTimeout(() => bubble.remove(), 4200);
  }

  /** Captions: the last lines, each speaker's partial line replaced as it grows. */
  caption(from, name, text, final, show) {
    const now = Date.now();
    const open = this.captions.find((c) => c.from === from && !c.final);
    if (open) Object.assign(open, { text, final, at: now, tr: '' }); else this.captions.push({ from, name, text, final, at: now });
    this.captions = this.captions.filter((c) => now - c.at < 9000).slice(-3);
    this.drawCaptions(show);
    clearTimeout(this.captionTimer);
    this.captionTimer = setTimeout(() => { this.captions = this.captions.filter((c) => Date.now() - c.at < 9000); this.drawCaptions(show); }, 9500);
  }

  drawCaptions(show) {
    const box = this.root.querySelector('.stage-captions');
    box.hidden = !show || !this.captions.length;
    box.innerHTML = this.captions.map((c) => `<p><b>${h(c.name)}</b> ${h(c.text)}${c.tr ? `<span class="caption-tr">${h(c.tr)}</span>` : ''}</p>`).join('');
  }

  /** A caption's line in the language one asked for, under the line it translates. */
  captionTr(from, text) {
    const line = [...this.captions].reverse().find((c) => c.from === from && c.final);
    if (!line) return;
    line.tr = text;
    line.at = Date.now();
    this.drawCaptions(this.ctx.settings().showCaptions);
  }

  banner(html) {
    const el = this.root.querySelector('.stage-banner');
    el.innerHTML = html;
    el.hidden = !html;
  }

  /** The large video (or the first tile) in the system's picture-in-picture window. */
  async pictureInPicture() {
    if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return false; }
    const video = this.main.querySelector('.tile:not(.no-video) video') ?? this.root.querySelector('.tile:not(.no-video):not(.self) video') ?? this.root.querySelector('.tile:not(.no-video) video');
    if (!video || !document.pictureInPictureEnabled) throw new Error('pip.unavailable');
    await video.requestPictureInPicture();
    return true;
  }

  // ───────── remote control: the screen I control takes the mouse and keyboard

  bindRemoteControl() {
    const rel = (event, tile) => {
      const c = contentRect(tile.querySelector('video'));
      return { x: Math.max(0, Math.min(1, (event.clientX - c.left) / c.width)), y: Math.max(0, Math.min(1, (event.clientY - c.top) / c.height)) };
    };
    const target = (event) => event.target.closest?.('.tile.screen.rc-active');
    let lastMove = 0;
    this.root.addEventListener('pointermove', (event) => {
      const tile = target(event);
      if (!tile) return;
      const now = performance.now();
      if (now - lastMove < 30) return;
      lastMove = now;
      this.ctx.rcInput({ k: 'move', ...rel(event, tile) });
    });
    this.root.addEventListener('pointerdown', (event) => {
      const tile = target(event);
      if (!tile || event.target.closest('button')) return;
      event.preventDefault();
      tile.focus?.();
      this.rcFocus = tile;
      this.ctx.rcInput({ k: 'down', b: event.button, ...rel(event, tile) });
    });
    this.root.addEventListener('pointerup', (event) => {
      const tile = target(event);
      if (tile) this.ctx.rcInput({ k: 'up', b: event.button, ...rel(event, tile) });
    });
    this.root.addEventListener('wheel', (event) => {
      const tile = target(event);
      if (!tile) return;
      event.preventDefault();
      this.ctx.rcInput({ k: 'wheel', dx: Math.round(event.deltaX), dy: Math.round(event.deltaY), ...rel(event, tile) });
    }, { passive: false });
    const key = (down) => (event) => {
      if (!this.rcFocus?.classList.contains('rc-active') || !this.rcFocus.isConnected) return;
      if (event.target.closest?.('input, textarea, select, [contenteditable]')) return;
      if (event.key === 'Escape' && event.shiftKey) { this.rcFocus = null; return; }
      event.preventDefault();
      event.stopPropagation();
      this.ctx.rcInput({ k: 'key', code: event.code, down });
    };
    addEventListener('keydown', key(true), true);
    addEventListener('keyup', key(false), true);
  }
}

function rank(item, me, speaking) {
  const p = item.person;
  if (item.kind === 'screen') return 5;
  if (speaking.has(p.id)) return 4;
  if (p.handAt) return 3;
  if (p.video) return 2;
  if (p.id === me) return 1.5;
  return 1;
}
