// The timeline (bottom of the editor): a ruler with markers, one row per track (its head stays on the
// left while the clips scroll), the clips as blocks with their pictures or waveform, and the playhead.
//
// Clicking a clip selects it (Shift/Ctrl adds); dragging moves it in time and to another track of its
// kind; its edges trim it; the ruler moves the playhead. Ctrl+wheel zooms, Shift+wheel scrolls in time.
// Things dragged from the library (media, text styles, stickers, music …) drop at the pointer.
// Every change goes through the app (one undo step per gesture); this view only draws and measures.
import { clipEnd, clipLabel, fitsTrack, hasSound, mediaOf, projectDuration, trackById } from '../domain/project.js';
import { isFree, snap, snapPoints, transitionPartner, trimClip } from '../domain/timeline.js';
import { keyframeTimes } from '../domain/keyframes.js';
import { presetLabel } from '../domain/cliplabel.js';
import { TIMELINE_ZOOM } from '../domain/settings.js';
import { PEAKS_PER_SECOND } from '../media/library.js';
import { icon } from '../icons.js';
import { clamp, escapeHtml, pointerDrag } from './dom.js';

export const HEAD_WIDTH = 148;
export const DRAG_TYPE = 'application/x-myvideoeditor';
const ROW = { visual: 58, audio: 46 };
const SNAP_PX = 8;
const TYPE_ICONS = { video: 'fileVideo', image: 'fileImage', audio: 'fileAudio', text: 'textTitle', caption: 'captions', shape: 'shapes', sticker: 'stickers', background: 'backgroundMenu' };

/** "1:05.30" — minutes, seconds and hundredths (hours when long). */
export function timecode(seconds, { fps = 0, short = false } = {}) {
  const s = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const pad = (n) => String(n).padStart(2, '0');
  const tail = short ? '' : fps ? `:${pad(Math.floor((s % 1) * fps + 1e-6))}` : `.${pad(Math.floor((s % 1) * 100 + 1e-6))}`;
  return `${h ? `${h}:${pad(m)}` : m}:${pad(sec)}${tail}`;
}

/** Ruler ticks for a zoom: [major step, minor step] in seconds. */
function tickSteps(pps) {
  const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const major = steps.find((s) => s * pps >= 90) ?? 600;
  const minor = steps.slice().reverse().find((s) => s < major && s * pps >= 12) ?? major;
  return [major, minor];
}

export class TimelineView {
  constructor(host, app) {
    this.host = host;
    this.app = app;
    this.scrollLeft = 0;
    this.scrollTop = 0;
    this.dropHint = null;
    this.peaksDrawn = new Map();
    host.classList.add('timeline');
    host.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    host.addEventListener('wheel', (event) => this.onWheel(event), { passive: false });
    host.addEventListener('dblclick', (event) => this.onDoubleClick(event));
    host.addEventListener('contextmenu', (event) => this.onContextMenu(event));
    host.addEventListener('dragover', (event) => this.onDragOver(event));
    host.addEventListener('dragleave', (event) => { if (!host.contains(event.relatedTarget)) this.showDropHint(null); });
    host.addEventListener('drop', (event) => this.onDrop(event));
    this.unlisten = app.library.onChange(() => this.paintMedia());
  }

  destroy() { this.unlisten?.(); this.host.innerHTML = ''; }

  get pps() { return clamp(this.app.settings().timelineZoom ?? TIMELINE_ZOOM.def, TIMELINE_ZOOM.min, TIMELINE_ZOOM.max); }
  get scroller() { return this.host.querySelector('.tl-scroll'); }
  xOf(t) { return HEAD_WIDTH + t * this.pps; }
  timeAtClient(clientX) {
    const scroller = this.scroller;
    const rect = scroller.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left + scroller.scrollLeft - HEAD_WIDTH) / this.pps);
  }

  /** Full redraw (after any change of the project, the selection or the zoom). */
  render() {
    const project = this.app.project();
    const t = this.app.t;
    if (!project) { this.host.innerHTML = ''; return; }
    const old = this.scroller;
    if (old) { this.scrollLeft = old.scrollLeft; this.scrollTop = old.scrollTop; }
    const pps = this.pps;
    const length = Math.max(projectDuration(project), 10);
    const width = HEAD_WIDTH + (length + Math.max(30, this.host.clientWidth / pps)) * pps;
    const selected = this.app.selection;
    const locked = (track) => track.locked;
    const rows = project.tracks.map((track, index) => {
      const sameKind = project.tracks.filter((tr) => tr.kind === track.kind);
      const number = track.kind === 'visual' ? sameKind.length - sameKind.indexOf(track) : sameKind.indexOf(track) + 1;
      const name = track.name || t(track.kind === 'visual' ? 'timeline.videoTrack' : 'timeline.audioTrack', { n: number });
      const clips = project.clips.filter((c) => c.trackId === track.id).sort((a, b) => a.start - b.start);
      const head = `<div class="tl-head" title="${escapeHtml(name)}">
        <span class="tl-head-icon">${icon(track.kind === 'visual' ? 'trackVisual' : 'trackAudio')}</span>
        <span class="tl-head-name" data-track-rename="${track.id}">${escapeHtml(name)}</span>
        <span class="tl-head-buttons">
          ${track.kind === 'visual' ? `<button class="icon-button tiny ${track.hidden ? 'off' : ''}" data-track-toggle="hidden" data-track="${track.id}" title="${escapeHtml(t(track.hidden ? 'timeline.show' : 'timeline.hide'))}" aria-label="${escapeHtml(t(track.hidden ? 'timeline.show' : 'timeline.hide'))}">${icon(track.hidden ? 'trackHide' : 'eye')}</button>` : ''}
          <button class="icon-button tiny ${track.muted ? 'off' : ''}" data-track-toggle="muted" data-track="${track.id}" title="${escapeHtml(t(track.muted ? 'timeline.unmute' : 'timeline.mute'))}" aria-label="${escapeHtml(t(track.muted ? 'timeline.unmute' : 'timeline.mute'))}">${icon(track.muted ? 'volumeMute' : 'volume')}</button>
          <button class="icon-button tiny ${track.locked ? 'on' : ''}" data-track-toggle="locked" data-track="${track.id}" title="${escapeHtml(t(track.locked ? 'timeline.unlock' : 'timeline.lock'))}" aria-label="${escapeHtml(t(track.locked ? 'timeline.unlock' : 'timeline.lock'))}">${icon(track.locked ? 'lock' : 'trackLock')}</button>
        </span>
      </div>`;
      const blocks = clips.map((clip) => this.clipHtml(project, clip, selected.has(clip.id), locked(track))).join('');
      return `<div class="tl-row kind-${track.kind} ${track.hidden ? 'hidden-track' : ''} ${track.locked ? 'locked' : ''} ${track.muted ? 'muted' : ''}" data-track="${track.id}" data-index="${index}" style="height:${ROW[track.kind]}px">
        ${head}<div class="tl-lane" data-lane="${track.id}">${blocks}</div></div>`;
    }).join('');
    const markers = project.markers.map((m) => `<button class="tl-marker" data-marker="${m.id}" style="left:${this.xOf(m.time)}px;--marker:${m.color}" title="${escapeHtml(`${m.label || t('timeline.marker')} · ${timecode(m.time)}`)}">${icon('tag')}</button>`).join('');
    const empty = !project.clips.length ? `<div class="tl-empty">${icon('drop')}<span>${escapeHtml(t('timeline.empty'))}</span></div>` : '';
    this.host.innerHTML = `<div class="tl-scroll" tabindex="-1">
      <div class="tl-content" style="width:${Math.ceil(width)}px">
        <div class="tl-ruler-row"><div class="tl-corner"><span id="tl-time">${escapeHtml(timecode(this.app.time(), { fps: project.fps }))}</span></div><canvas class="tl-ruler" data-ruler></canvas>${markers}</div>
        <div class="tl-rows">${rows}<div class="tl-row tl-new-row" data-track="new"><div class="tl-head tl-head-add"><button class="small-button" data-tl="add-track" title="${escapeHtml(t('timeline.addTrackTip'))}">${icon('plus')}<span>${escapeHtml(t('timeline.addTrack'))}</span></button></div><div class="tl-lane" data-lane="new"></div></div></div>
        <div class="tl-playhead" aria-hidden="true"><i></i></div>
        <div class="tl-drop-hint" hidden></div>
        <div class="tl-snap-line" hidden></div>
      </div>${empty}
    </div>
    <div class="tl-fold">${this.app.panelButton?.('bottomPanel') ?? ''}</div>`;
    const scroller = this.scroller;
    scroller.scrollLeft = this.scrollLeft;
    scroller.scrollTop = this.scrollTop;
    scroller.addEventListener('scroll', () => { this.scrollLeft = scroller.scrollLeft; this.scrollTop = scroller.scrollTop; this.drawRuler(); this.movePlayhead(this.app.time()); });
    this.drawRuler();
    this.movePlayhead(this.app.time());
    this.paintMedia();
  }

  clipHtml(project, clip, selected, locked) {
    const t = this.app.t;
    const x = this.xOf(clip.start);
    const w = Math.max(4, clip.duration * this.pps);
    const media = mediaOf(project, clip);
    const missing = media && this.app.library.missing.has(media.id);
    const label = clipLabel(project, clip) || presetLabel(clip, this.app.language()) || t(`clip.${clip.type}`);
    const partner = clip.transition ? transitionPartner(project, clip) : null;
    const badges = [
      clip.speed !== 1 ? `<span class="tl-badge" title="${escapeHtml(t('inspector.speed'))}">${clip.speed}×</span>` : '',
      clip.reverse ? `<span class="tl-badge">${icon('reverse')}</span>` : '',
      clip.effects.length || clip.filter !== 'none' ? `<span class="tl-badge">${icon('fxGlow')}</span>` : '',
      clip.muted || (clip.type === 'video' && clip.volume === 0) ? `<span class="tl-badge">${icon('volumeMute')}</span>` : '',
      missing ? `<span class="tl-badge warn" title="${escapeHtml(t('media.missing'))}">${icon('warning')}</span>` : '',
    ].join('');
    const fades = `${clip.fadeIn || clip.audioFadeIn ? `<i class="tl-fade in" style="width:${Math.max(clip.fadeIn, clip.audioFadeIn) * this.pps}px"></i>` : ''}${clip.fadeOut || clip.audioFadeOut ? `<i class="tl-fade out" style="width:${Math.max(clip.fadeOut, clip.audioFadeOut) * this.pps}px"></i>` : ''}`;
    const sound = hasSound(project, clip) && this.app.settings().showWaveforms ? `<canvas class="tl-wave" data-wave="${clip.id}"></canvas>` : '';
    const strip = clip.type === 'video' && this.app.settings().showFilmstrips ? `<div class="tl-strip" data-strip="${clip.id}"></div>` : clip.type === 'image' ? `<div class="tl-strip still" data-thumb="${clip.id}"></div>` : '';
    const color = clip.type === 'background' ? clip.generator?.colors?.[0] ?? clip.generator?.color ?? '' : clip.type === 'shape' ? clip.shape?.fill ?? '' : '';
    return `<div class="tl-clip type-${clip.type} ${selected ? 'selected' : ''} ${locked || clip.locked ? 'locked' : ''} ${missing ? 'missing' : ''}" data-clip="${clip.id}" style="left:${x - HEAD_WIDTH}px;width:${w}px${color && /^#|^rgb/.test(color) ? `;--clip-tint:${color}` : ''}" title="${escapeHtml(`${label} · ${timecode(clip.start)} – ${timecode(clipEnd(clip))} (${clip.duration.toFixed(2)} s)`)}">
      ${strip}${sound}${fades}${clip.keyframes ? keyframeTimes(clip).map((k) => `<i class="tl-kf" style="left:${k * this.pps}px" aria-hidden="true"></i>`).join('') : ''}
      <span class="tl-clip-label">${icon(TYPE_ICONS[clip.type] ?? 'menuClip')}<span>${escapeHtml(label)}</span>${badges}</span>
      ${partner ? `<span class="tl-transition" data-transition="${clip.id}" title="${escapeHtml(t('inspector.transition'))}">${icon('trCross')}</span>` : ''}
      <span class="tl-trim left" data-trim="start"></span><span class="tl-trim right" data-trim="end"></span>
    </div>`;
  }

  /** The ruler: ticks and times for the visible part. */
  drawRuler() {
    const canvas = this.host.querySelector('[data-ruler]');
    const scroller = this.scroller;
    if (!canvas || !scroller) return;
    const project = this.app.project();
    const dpr = globalThis.devicePixelRatio || 1;
    const w = Math.max(1, scroller.clientWidth - HEAD_WIDTH);
    const h = 26;
    canvas.style.left = `${HEAD_WIDTH + scroller.scrollLeft}px`;
    canvas.style.width = `${w}px`;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const style = getComputedStyle(this.host);
    const text = style.getPropertyValue('--text-muted').trim() || '#888';
    const line = style.getPropertyValue('--border').trim() || '#666';
    const pps = this.pps;
    const [major, minor] = tickSteps(pps);
    const from = scroller.scrollLeft / pps;
    const to = from + w / pps;
    ctx.clearRect(0, 0, w, h);
    ctx.font = '10px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillStyle = text;
    ctx.strokeStyle = line;
    ctx.beginPath();
    for (let s = Math.floor(from / minor) * minor; s <= to; s += minor) {
      const x = Math.round((s - from) * pps) + 0.5;
      const isMajor = Math.abs(s / major - Math.round(s / major)) < 1e-6;
      ctx.moveTo(x, isMajor ? 12 : 19);
      ctx.lineTo(x, h);
      if (isMajor) ctx.fillText(timecode(s, { short: major >= 1 }), x + 3, 2);
    }
    ctx.stroke();
    // The project's end.
    const end = projectDuration(project);
    if (end > from && end < to) {
      ctx.fillStyle = style.getPropertyValue('--accent').trim() || '#2563eb';
      ctx.fillRect((end - from) * pps - 1, 0, 2, h);
    }
  }

  movePlayhead(t) {
    const head = this.host.querySelector('.tl-playhead');
    if (head) {
      head.style.transform = `translateX(${this.xOf(t)}px)`;
      // Hidden while it would run under the sticky track names (scrolled past it).
      head.classList.toggle('behind', this.xOf(t) < (this.scroller?.scrollLeft ?? 0) + HEAD_WIDTH - 1);
    }
    const label = this.host.querySelector('#tl-time');
    const project = this.app.project();
    if (label && project) label.textContent = timecode(t, { fps: project.fps });
  }

  /** Keeps the playhead in view while playing. */
  follow(t) {
    const scroller = this.scroller;
    if (!scroller) return;
    const x = this.xOf(t);
    const left = scroller.scrollLeft + HEAD_WIDTH;
    const right = scroller.scrollLeft + scroller.clientWidth - 40;
    if (x < left || x > right) scroller.scrollLeft = Math.max(0, x - HEAD_WIDTH - 60);
  }

  /** Waveforms and pictures, drawn when the media is ready (the library tells when). */
  paintMedia() {
    const project = this.app.project();
    if (!project) return;
    const library = this.app.library;
    for (const canvas of this.host.querySelectorAll('[data-wave]')) {
      const clip = project.clips.find((c) => c.id === canvas.dataset.wave);
      const media = clip && mediaOf(project, clip);
      if (!media) continue;
      library.waveform(media).then((peaks) => { if (canvas.isConnected) drawWave(canvas, clip, peaks); });
    }
    for (const box of this.host.querySelectorAll('[data-strip]')) {
      const clip = project.clips.find((c) => c.id === box.dataset.strip);
      const media = clip && mediaOf(project, clip);
      if (!media) continue;
      library.filmstrip(media).then((strip) => { if (box.isConnected && strip) fillStrip(box, clip, strip, this.pps); });
    }
    for (const box of this.host.querySelectorAll('[data-thumb]')) {
      const clip = project.clips.find((c) => c.id === box.dataset.thumb);
      const media = clip && mediaOf(project, clip);
      if (!media) continue;
      library.thumbnail(media).then((url) => { if (box.isConnected && url) box.style.backgroundImage = `url("${url}")`; });
    }
  }

  // ───────────────────────── pointer

  onPointerDown(event) {
    if (event.button !== 0) return;
    const project = this.app.project();
    if (!project) return;
    const target = event.target;
    if (target.closest('button, input, select')) {
      const toggle = target.closest('[data-track-toggle]');
      if (toggle) { event.preventDefault(); this.app.toggleTrack(toggle.dataset.track, toggle.dataset.trackToggle); return; }
      if (target.closest('[data-tl="add-track"]')) { this.app.addTrack(); return; }
      const marker = target.closest('[data-marker]');
      if (marker) { const m = project.markers.find((x) => x.id === marker.dataset.marker); if (m) this.app.seek(m.time); }
      return;
    }
    if (target.closest('.tl-ruler-row') && !target.closest('.tl-corner')) { this.scrub(event); return; }
    const clipEl = target.closest('[data-clip]');
    if (clipEl) {
      const clip = project.clips.find((c) => c.id === clipEl.dataset.clip);
      if (!clip) return;
      const additive = event.shiftKey || event.ctrlKey || event.metaKey;
      if (additive) { this.app.select([clip.id], { toggle: true }); return; }
      if (this.app.state.blade && !clip.locked && !trackById(project, clip.trackId)?.locked) { this.app.splitClipAt(clip.id, this.snapper([])(this.timeAtClient(event.clientX), event.altKey).t); return; }
      if (!this.app.selection.has(clip.id)) this.app.select([clip.id]);
      const track = trackById(project, clip.trackId);
      if (track?.locked || clip.locked) return;
      const trim = target.closest('[data-trim]');
      if (trim) this.trim(event, clip, trim.dataset.trim);
      else this.move(event, clip);
      return;
    }
    if (target.closest('.tl-lane')) {
      this.app.select([]);
      this.scrub(event);
    }
  }

  scrub(event) {
    event.preventDefault();
    const seek = (clientX) => this.app.seek(this.timeAtClient(clientX), { scrub: true });
    seek(event.clientX);
    pointerDrag(event, { threshold: 0, move: (dx, dy, e) => seek(e.clientX), end: () => this.app.seek(this.app.time()) });
  }

  /** Snap targets: clip edges (but not of the clips being dragged), markers, the playhead and 0. */
  snapper(exclude) {
    if (!this.app.settings().snapTimeline) return (t) => ({ t, at: null });
    const points = snapPoints(this.app.project(), { exclude, playhead: this.app.time() });
    const tolerance = SNAP_PX / this.pps;
    return (t, alt) => {
      if (alt) return { t, at: null };
      const s = snap(t, points, tolerance);
      return { t: s, at: s !== t || points.includes(t) ? s : null };
    };
  }

  showSnap(at) {
    const line = this.host.querySelector('.tl-snap-line');
    if (!line) return;
    line.hidden = at === null;
    if (at !== null) line.style.transform = `translateX(${this.xOf(at)}px)`;
  }

  /** Moves the selected clips: in time by the pointer, to the track under the pointer (one clip, or all on one track). */
  move(event, clip) {
    event.preventDefault();
    const project = this.app.project();
    const ids = [...this.app.selection].filter((id) => project.clips.some((c) => c.id === id && !c.locked && !trackById(project, c.trackId)?.locked));
    const origin = new Map(ids.map((id) => { const c = project.clips.find((x) => x.id === id); return [id, { start: c.start, trackId: c.trackId }]; }));
    const minStart = Math.min(...ids.map((id) => origin.get(id).start));
    const snapTo = this.snapper(ids);
    const sameTrack = ids.every((id) => origin.get(id).trackId === clip.trackId);
    let began = false;
    pointerDrag(event, {
      cursor: 'grabbing',
      move: (dx, dy, e) => {
        if (!began) { this.app.live('op.move'); began = true; }
        let delta = dx / this.pps;
        if (minStart + delta < 0) delta = -minStart;
        // Snap the dragged clip's start or end, whichever is nearer a target.
        const own = origin.get(clip.id);
        const a = snapTo(own.start + delta, e.altKey);
        const b = snapTo(own.start + delta + clip.duration, e.altKey);
        let at = null;
        if (a.at !== null && (b.at === null || Math.abs(a.t - own.start - delta) <= Math.abs(b.t - own.start - delta - clip.duration))) { delta = a.t - own.start; at = a.at; } else if (b.at !== null) { delta = b.t - clip.duration - own.start; at = b.at; }
        if (minStart + delta < 0) delta = -minStart;
        this.showSnap(at);
        const row = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-track]');
        const target = row && row.dataset.track !== 'new' ? trackById(project, row.dataset.track) : null;
        for (const id of ids) {
          const c = project.clips.find((x) => x.id === id);
          c.start = Math.max(0, origin.get(id).start + delta);
          if (sameTrack && target && fitsTrack(c, target) && !target.locked) c.trackId = target.id;
          else c.trackId = origin.get(id).trackId;
        }
        this.app.liveChanged();
      },
      end: (e, moved) => {
        this.showSnap(null);
        if (!moved || !began) return;
        // Dropped below the last track: a new track. Overlaps go to a free track.
        const row = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-track]');
        this.app.finishMove(ids, { newTrack: row?.dataset.track === 'new' });
      },
    });
  }

  trim(event, clip, edge) {
    event.preventDefault();
    event.stopPropagation();
    const project = this.app.project();
    const original = JSON.parse(JSON.stringify(clip));
    const others = project.clips.filter((c) => c.trackId === clip.trackId && c.id !== clip.id);
    const snapTo = this.snapper([clip.id]);
    const ripple = this.app.settings().rippleDelete && edge === 'end';
    const after = ripple ? others.filter((c) => c.start >= clipEnd(original) - 1e-6).map((c) => [c, c.start]) : [];
    let began = false;
    pointerDrag(event, {
      cursor: 'ew-resize',
      move: (dx, dy, e) => {
        if (!began) { this.app.live('op.trim'); began = true; }
        Object.assign(clip, JSON.parse(JSON.stringify(original)));
        for (const [c, start] of after) c.start = start;
        const edgeTime = edge === 'start' ? original.start : clipEnd(original);
        const s = snapTo(edgeTime + dx / this.pps, e.altKey);
        let time = s.t;
        // A clip never grows over its neighbours.
        if (edge === 'start') { const prev = others.filter((c) => clipEnd(c) <= original.start + 1e-6).reduce((m, c) => Math.max(m, clipEnd(c)), 0); time = Math.max(time, prev); }
        else if (!ripple) { const next = others.filter((c) => c.start >= clipEnd(original) - 1e-6).reduce((m, c) => Math.min(m, c.start), Infinity); time = Math.min(time, next); }
        this.showSnap(s.at);
        trimClip(project, clip.id, edge, time);
        if (ripple) { const shift = clipEnd(clip) - clipEnd(original); for (const [c, start] of after) c.start = Math.max(0, start + shift); }
        this.app.liveChanged();
      },
      end: () => { this.showSnap(null); if (began) this.app.commitLive(); },
    });
  }

  onWheel(event) {
    const scroller = this.scroller;
    if (!scroller) return;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const anchor = this.timeAtClient(event.clientX);
      const before = this.xOf(anchor) - scroller.scrollLeft;
      const next = clamp(Math.round(this.pps * (event.deltaY < 0 ? 1.2 : 1 / 1.2)), TIMELINE_ZOOM.min, TIMELINE_ZOOM.max);
      this.app.setZoom(next);
      // Keep the time under the pointer where it was.
      this.scroller.scrollLeft = Math.max(0, this.xOf(anchor) - before);
      this.drawRuler();
      return;
    }
    if (event.shiftKey && !event.deltaX) { event.preventDefault(); scroller.scrollLeft += event.deltaY; }
  }

  onDoubleClick(event) {
    const clipEl = event.target.closest('[data-clip]');
    if (clipEl) { this.app.openInspector(clipEl.dataset.clip); return; }
    const name = event.target.closest('[data-track-rename]');
    if (name) this.app.renameTrack(name.dataset.trackRename);
    const marker = event.target.closest('[data-marker]');
    if (marker) this.app.renameMarker(marker.dataset.marker);
  }

  onContextMenu(event) {
    if (event.target.closest('input, textarea')) return;
    event.preventDefault();
    event.stopPropagation();
    const clipEl = event.target.closest('[data-clip]');
    if (clipEl) {
      if (!this.app.selection.has(clipEl.dataset.clip)) this.app.select([clipEl.dataset.clip]);
      this.app.contextMenu(event, 'clip', { id: clipEl.dataset.clip, time: this.timeAtClient(event.clientX) });
      return;
    }
    const marker = event.target.closest('[data-marker]');
    if (marker) { this.app.contextMenu(event, 'marker', { id: marker.dataset.marker }); return; }
    const head = event.target.closest('.tl-head');
    const row = event.target.closest('[data-track]');
    if (head && row && row.dataset.track !== 'new') { this.app.contextMenu(event, 'track', { id: row.dataset.track }); return; }
    this.app.contextMenu(event, 'timeline', { time: this.timeAtClient(event.clientX), trackId: row?.dataset.track ?? null });
  }

  // ───────────────────────── drag and drop from the library

  dropTarget(event) {
    const project = this.app.project();
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('[data-track]');
    const trackId = row?.dataset.track && row.dataset.track !== 'new' ? row.dataset.track : null;
    let t = this.timeAtClient(event.clientX);
    const s = this.snapper([])(t, event.altKey);
    t = s.t;
    return { t, trackId, row, project };
  }

  onDragOver(event) {
    if (![...(event.dataTransfer?.types ?? [])].includes(DRAG_TYPE) && ![...(event.dataTransfer?.types ?? [])].includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    const { t, row } = this.dropTarget(event);
    this.showDropHint(row ? { t, row } : null);
  }

  showDropHint(hint) {
    const box = this.host.querySelector('.tl-drop-hint');
    if (!box) return;
    box.hidden = !hint;
    if (!hint) return;
    box.style.transform = `translate(${this.xOf(hint.t)}px, ${hint.row.offsetTop}px)`;
    box.style.height = `${hint.row.offsetHeight}px`;
  }

  onDrop(event) {
    this.showDropHint(null);
    const raw = event.dataTransfer?.getData(DRAG_TYPE);
    if (!raw && !event.dataTransfer?.files?.length) return;
    event.preventDefault();
    event.stopPropagation();
    const { t, trackId } = this.dropTarget(event);
    if (raw) {
      try { this.app.dropPayload(JSON.parse(raw), { at: t, trackId }); } catch { /* not ours */ }
    } else {
      this.app.dropFiles([...event.dataTransfer.files], { at: t, trackId });
    }
  }
}

// ───────────────────────── drawing helpers

function drawWave(canvas, clip, peaks) {
  const w = Math.max(1, canvas.clientWidth);
  const h = Math.max(1, canvas.clientHeight);
  const dpr = globalThis.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!peaks?.length) return;
  ctx.fillStyle = getComputedStyle(canvas).color || '#9ad';
  const mid = h / 2;
  // Quiet sources would draw a flat line in a short lane: the waveform is scaled to its loudest peak,
  // and the clip's volume still makes it taller or shorter (louder than 100 % reaches the edge sooner).
  let loudest = 0;
  for (const v of peaks) if (v > loudest) loudest = v;
  const gain = (Math.min(4, clip.volume || 0) * (clip.muted ? 0.25 : 1)) / Math.max(0.05, loudest);
  for (let x = 0; x < w; x += 1) {
    const local = (x / w) * clip.duration;
    const source = clip.reverse ? clip.out - local * clip.speed : clip.in + local * clip.speed;
    const index = Math.floor(source * PEAKS_PER_SECOND);
    const v = Math.min(1, (peaks[index] ?? 0) * gain);
    const bar = Math.max(0.5, v * mid * 0.95);
    ctx.fillRect(x, mid - bar, 1, bar * 2);
  }
}

function fillStrip(box, clip, strip, pps) {
  const h = box.clientHeight || 40;
  const tileW = Math.max(16, h * strip.aspect);
  const count = Math.max(1, Math.ceil(box.clientWidth / tileW));
  const key = `${count}:${clip.in}:${clip.speed}:${pps}`;
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.innerHTML = '';
  for (let i = 0; i < count; i += 1) {
    const local = ((i + 0.5) * tileW) / pps;
    const source = clip.reverse ? clip.out - local * clip.speed : clip.in + local * clip.speed;
    let best = 0;
    for (let j = 1; j < strip.times.length; j += 1) if (Math.abs(strip.times[j] - source) < Math.abs(strip.times[best] - source)) best = j;
    const c = strip.images[best];
    const img = document.createElement('canvas');
    img.width = c.width;
    img.height = c.height;
    img.getContext('2d').drawImage(c, 0, 0);
    img.style.width = `${tileW}px`;
    box.append(img);
  }
}

export { isFree };
