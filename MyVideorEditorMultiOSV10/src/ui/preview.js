// The preview (centre of the editor): the frame at the playhead drawn on a canvas of the project's
// shape, the transport bar under it, and handles on the selected clip — drag it to move it, a corner
// to scale it, the knob above to turn it (Shift: 15° steps). The canvas is drawn at the size it is
// shown (Settings › Video › Preview quality can lower it), never above the project's own size.
import { Compositor, clipBox } from '../render/compositor.js';
import { GlEffects } from '../render/effects-gl.js';
import { Player } from '../media/player.js';
import { clipEnd, isVisual, projectDuration, trackById } from '../domain/project.js';
import { frameAt } from '../domain/timeline.js';
import { animatedSphere, animatedTransform, setAnimatedValue } from '../domain/keyframes.js';
import { icon } from '../icons.js';
import { escapeHtml, pointerDrag } from './dom.js';
import { timecode } from './timeline.js';

const QUALITY = { full: 1, half: 0.5, quarter: 0.25 };
const SNAP = 0.012;

export class PreviewView {
  constructor(host, app) {
    this.host = host;
    this.app = app;
    this.gl = new GlEffects();
    this.compositor = new Compositor({ gl: this.gl });
    this.measure = document.createElement('canvas').getContext('2d');
    this.scale = 1;
    this.playingShown = null;
    this.player = new Player({
      library: app.library,
      getProject: () => app.project(),
      draw: (t) => this.draw(t),
      onTime: (t) => { this.showTime(t); app.onTime(t); },
      onState: (playing) => { this.showPlaying(playing); app.onPlayState(playing); },
    });
    host.classList.add('preview');
    host.innerHTML = `<div class="pv-stage"><div class="pv-frame"><canvas class="pv-canvas"></canvas><div class="pv-overlay"></div><div class="pv-missing" hidden></div></div></div><div class="pv-transport"></div>`;
    this.stage = host.querySelector('.pv-stage');
    this.frameBox = host.querySelector('.pv-frame');
    this.canvas = host.querySelector('.pv-canvas');
    this.overlay = host.querySelector('.pv-overlay');
    this.ctx = this.canvas.getContext('2d');
    this.renderTransport();
    this.resizeObserver = new ResizeObserver(() => requestAnimationFrame(() => this.layout()));
    this.resizeObserver.observe(this.stage);
    this.overlay.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    this.overlay.addEventListener('dblclick', (event) => this.onDoubleClick(event));
    this.overlay.addEventListener('contextmenu', (event) => { event.preventDefault(); event.stopPropagation(); this.app.contextMenu(event, 'preview', {}); });
    host.querySelector('.pv-transport').addEventListener('click', (event) => this.onTransport(event));
    host.querySelector('.pv-transport').addEventListener('input', (event) => {
      if (event.target.dataset.pv === 'volume') { this.player.masterVolume = Number(event.target.value) / 100; this.player.syncPaused(); }
    });
    document.addEventListener('fullscreenchange', () => { this.host.classList.toggle('fullscreen', document.fullscreenElement === this.host); this.layout(); });
  }

  destroy() {
    this.player.destroy();
    this.resizeObserver.disconnect();
    this.host.innerHTML = '';
  }

  get time() { return this.player.time; }

  // ───────────────────────── drawing

  /** Fits the frame in the stage and sizes the canvas. */
  layout() {
    const project = this.app.project();
    if (!project) return;
    const box = this.stage.getBoundingClientRect();
    const pad = 16;
    const k = Math.max(0.01, Math.min((box.width - pad * 2) / project.width, (box.height - pad * 2) / project.height));
    const w = Math.max(16, Math.floor(project.width * k));
    const h = Math.max(16, Math.floor(project.height * k));
    this.frameBox.style.width = `${w}px`;
    this.frameBox.style.height = `${h}px`;
    this.shown = { w, h, k };
    const quality = this.app.settings().previewQuality;
    const dpr = globalThis.devicePixelRatio || 1;
    const scale = quality === 'auto' ? Math.min(1, (w * dpr) / project.width) : QUALITY[quality] ?? 1;
    this.scale = Math.max(0.05, scale);
    const cw = Math.round(project.width * this.scale);
    const ch = Math.round(project.height * this.scale);
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    this.player.redraw();
  }

  draw(t) {
    const project = this.app.project();
    if (!project) return;
    if (this.canvas.width !== Math.round(project.width * this.scale)) { this.layout(); return; }
    try {
      this.compositor.draw(this.ctx, this.tried ? { ...project, clips: project.clips.map((c) => (c.id === this.tried.id ? { ...c, ...this.tried.patch } : c)) } : project, t, { sources: this.player.sources, scale: this.scale });
    } catch (error) {
      console.error(error);
    }
    this.drawHandles(t);
    this.showMissing(t);
  }

  /** A note over the frame when a clip shown now cannot be played (missing file or a format this system cannot decode). */
  showMissing(t) {
    const project = this.app.project();
    const box = this.host.querySelector('.pv-missing');
    const lib = this.app.library;
    const bad = frameAt(project, t).map((item) => item.clip).find((c) => c.mediaId && (lib.missing.has(c.mediaId) || lib.unplayable?.has(c.mediaId)));
    box.hidden = !bad;
    if (bad) {
      const media = project.media.find((m) => m.id === bad.mediaId);
      box.innerHTML = `${icon('warning')}<span>${escapeHtml(this.app.t(lib.missing.has(bad.mediaId) ? 'media.missingNamed' : 'media.unplayable', { name: media?.name ?? '' }))}</span>`;
    }
  }

  /** Shows a clip with other values, without changing it; `loop` [from, to, speed] plays that stretch over and over. Null: back to normal. */
  tryOut(id, patch = null, loop = null) {
    cancelAnimationFrame(this.tryFrame);
    this.tried = id ? { id, patch } : null;
    if (!loop || !id) { this.player.redraw(); return; }
    const began = performance.now();
    const [from, to, speed = 1] = loop;
    const step = () => {
      if (!this.tried || this.player.playing) { this.tried = null; return; }
      this.draw(Math.max(0, from + (((performance.now() - began) / 1000) * speed) % Math.max(0.1, to - from)));
      this.tryFrame = requestAnimationFrame(step);
    };
    step();
  }

  /** The user draws a rectangle over the frame: { x, y, w, h } in fractions of it, or null (Esc). */
  pickArea(hint) {
    this.player.pause();
    this.stopPicking?.();
    const layer = document.createElement('div');
    layer.className = 'pv-pick';
    layer.innerHTML = `<p>${icon('pickArea')}<span>${escapeHtml(hint)}</span></p><i hidden></i>`;
    this.frameBox.append(layer);
    const mark = layer.querySelector('i');
    return new Promise((resolve) => {
      const done = (value) => { document.removeEventListener('keydown', key, true); layer.remove(); this.stopPicking = null; resolve(value); };
      const key = (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); done(null); } };
      this.stopPicking = () => done(null);
      document.addEventListener('keydown', key, true);
      layer.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = this.frameBox.getBoundingClientRect();
        const at = (e) => ({ x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)), y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)) });
        const a = at(event);
        const box = (e) => { const b = at(e); return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }; };
        pointerDrag(event, {
          cursor: 'crosshair', threshold: 0,
          move: (dx, dy, e) => { const b = box(e); mark.hidden = false; Object.assign(mark.style, { left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }); },
          end: (e) => { const b = box(e); if (b.w > 0.01 && b.h > 0.01) done(b); else mark.hidden = true; },
        });
      });
    });
  }

  /** Redraw after an edit (no seek). */
  refresh() { this.player.redraw(); this.showTime(this.player.time); }

  seek(t) { this.player.seek(t); this.showTime(this.player.time); }

  // ───────────────────────── handles

  selectedClip(t = this.player.time) {
    const project = this.app.project();
    const ids = [...this.app.selection];
    if (ids.length !== 1) return null;
    const clip = project.clips.find((c) => c.id === ids[0]);
    if (!clip || !isVisual(clip) || t < clip.start - 1e-6 || t >= clipEnd(clip)) return null;
    if (trackById(project, clip.trackId)?.hidden) return null;
    return clip;
  }

  boxOf(clip, t) {
    const project = this.app.project();
    const frame = clip.type === 'video' || clip.type === 'image' ? this.player.sources.frame(clip) : null;
    this.measure.save();
    const b = clipBox(this.measure, project, clip, t, frame);
    this.measure.restore();
    return b;
  }

  drawHandles(t) {
    const clip = this.playerPlaying ? null : this.selectedClip(t);
    if (!clip) { if (this.overlay.firstChild) this.overlay.innerHTML = ''; return; }
    const project = this.app.project();
    const k = this.shown?.k ?? 1;
    const b = this.boxOf(clip, t);
    const locked = clip.locked || trackById(project, clip.trackId)?.locked;
    const key = `${clip.id}:${b.cx.toFixed(1)}:${b.cy.toFixed(1)}:${b.w.toFixed(1)}:${b.h.toFixed(1)}:${b.rotation}:${k.toFixed(4)}:${locked}`;
    if (this.overlay.dataset.key === key) return;
    this.overlay.dataset.key = key;
    const t9 = this.app.t;
    this.overlay.innerHTML = `<div class="pv-box ${locked ? 'locked' : ''}" data-pv-box style="left:${b.cx * k}px;top:${b.cy * k}px;width:${Math.max(6, b.w * k)}px;height:${Math.max(6, b.h * k)}px;transform:translate(-50%,-50%) rotate(${b.rotation}deg)">
      ${locked ? '' : `${['nw', 'ne', 'se', 'sw'].map((c) => `<span class="pv-handle ${c}" data-pv-scale="${c}" title="${escapeHtml(t9('preview.scaleTip'))}"></span>`).join('')}
      <span class="pv-rotate" data-pv-rotate title="${escapeHtml(t9('preview.rotateTip'))}">${icon('rotateCw')}</span>`}
    </div>`;
  }

  /** The clip drawn on top at a point of the frame (project pixels), or null. */
  hitTest(px, py, t) {
    const project = this.app.project();
    const items = frameAt(project, t).reverse();
    for (const item of items) {
      const clip = item.clip;
      const b = this.boxOf(clip, t);
      const r = (-b.rotation * Math.PI) / 180;
      const dx = px - b.cx;
      const dy = py - b.cy;
      const x = dx * Math.cos(r) - dy * Math.sin(r);
      const y = dx * Math.sin(r) + dy * Math.cos(r);
      if (Math.abs(x) <= b.w / 2 && Math.abs(y) <= b.h / 2) return clip;
    }
    return null;
  }

  toProject(event) {
    const rect = this.frameBox.getBoundingClientRect();
    const k = this.shown?.k ?? 1;
    return { x: (event.clientX - rect.left) / k, y: (event.clientY - rect.top) / k };
  }

  onPointerDown(event) {
    if (event.button !== 0) return;
    const project = this.app.project();
    if (!project) return;
    if (this.player.playing) this.player.pause();
    const t = this.player.time;
    const scaleHandle = event.target.closest('[data-pv-scale]');
    const rotateHandle = event.target.closest('[data-pv-rotate]');
    let clip = this.selectedClip(t);
    if (!scaleHandle && !rotateHandle) {
      const p = this.toProject(event);
      const hit = this.hitTest(p.x, p.y, t);
      const insideSelected = clip && event.target.closest('[data-pv-box]');
      if (!insideSelected) {
        if (!hit) { this.app.select([]); return; }
        this.app.select([hit.id]);
        clip = hit;
      }
    }
    if (!clip || clip.locked || trackById(project, clip.trackId)?.locked) return;
    event.preventDefault();
    // Keyed values start from what shows now and set the key at the playhead.
    const start = JSON.parse(JSON.stringify(animatedTransform(clip, t - clip.start)));
    const local = t - clip.start;
    const b = this.boxOf(clip, t);
    const k = this.shown?.k ?? 1;
    const rect = this.frameBox.getBoundingClientRect();
    const centre = { x: rect.left + b.cx * k, y: rect.top + b.cy * k };
    let began = false;
    const begin = (label) => { if (!began) { this.app.live(label); began = true; } };
    if (scaleHandle) {
      const d0 = Math.hypot(event.clientX - centre.x, event.clientY - centre.y) || 1;
      pointerDrag(event, {
        threshold: 1,
        move: (dx, dy, e) => {
          begin('op.scale');
          const d = Math.hypot(e.clientX - centre.x, e.clientY - centre.y);
          setAnimatedValue(clip, 'scale', local, Math.max(0.02, Math.min(20, Number((start.scale * (d / d0)).toFixed(4)))));
          this.app.liveChanged();
        },
        end: () => { if (began) this.app.commitLive(); },
      });
      return;
    }
    if (rotateHandle) {
      const a0 = Math.atan2(event.clientY - centre.y, event.clientX - centre.x);
      pointerDrag(event, {
        threshold: 1,
        move: (dx, dy, e) => {
          begin('op.rotate');
          let deg = start.rotation + ((Math.atan2(e.clientY - centre.y, e.clientX - centre.x) - a0) * 180) / Math.PI;
          deg = e.shiftKey ? Math.round(deg / 15) * 15 : Math.round(deg);
          if (!e.shiftKey && Math.abs(deg % 90) < 3) deg = Math.round(deg / 90) * 90;
          setAnimatedValue(clip, 'rotation', local, deg);
          this.app.liveChanged();
        },
        end: () => { if (began) this.app.commitLive(); },
      });
      return;
    }
    if (clip.sphere) { // looking around in a 360° video
      const view = animatedSphere(clip, local);
      const turn = (view.mode === 'planet' ? 180 : view.fov) / (project.height * k);
      pointerDrag(event, {
        cursor: 'grabbing',
        move: (dx, dy) => {
          begin('op.sphere');
          setAnimatedValue(clip, 'yaw', local, Math.round(view.yaw - dx * turn));
          setAnimatedValue(clip, 'pitch', local, Math.round(Math.max(-90, Math.min(90, view.pitch + dy * turn))));
          this.app.liveChanged();
        },
        end: () => { if (began) this.app.commitLive(); },
      });
      return;
    }
    pointerDrag(event, {
      move: (dx, dy, e) => {
        begin('op.position');
        let x = start.x + dx / k / project.width;
        let y = start.y + dy / k / project.height;
        // The centre and the edges of the frame pull (Alt: free).
        const guides = [];
        if (!e.altKey) {
          if (Math.abs(x - 0.5) < SNAP) { x = 0.5; guides.push('v'); }
          if (Math.abs(y - 0.5) < SNAP) { y = 0.5; guides.push('h'); }
        }
        setAnimatedValue(clip, 'x', local, Number(x.toFixed(4)));
        setAnimatedValue(clip, 'y', local, Number(y.toFixed(4)));
        this.frameBox.dataset.guides = guides.join(' ');
        this.app.liveChanged();
      },
      end: () => { this.frameBox.dataset.guides = ''; if (began) this.app.commitLive(); },
    });
  }

  onDoubleClick(event) {
    const p = this.toProject(event);
    const hit = this.hitTest(p.x, p.y, this.player.time);
    if (hit) this.app.openInspector(hit.id, { focusText: hit.type === 'text' || hit.type === 'caption' });
  }

  // ───────────────────────── transport

  renderTransport() {
    const t = this.app.t;
    const b = (id, glyph, key, extra = '') => `<button class="tool-button" data-pv="${id}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}" ${extra}>${icon(glyph)}</button>`;
    this.host.querySelector('.pv-transport').innerHTML = `
      <div class="pv-left"><span class="pv-time"><b id="pv-now">0:00.00</b> / <span id="pv-total">0:00.00</span></span></div>
      <div class="pv-center tool-group">
        ${b('start', 'skipStart', 'action.skipStart')}${b('back', 'frameBack', 'action.frameBack')}
        <button class="tool-button pv-play" data-pv="play" title="${escapeHtml(t('action.playPause'))}" aria-label="${escapeHtml(t('action.playPause'))}"><span class="pv-icon-play">${icon('play')}</span><span class="pv-icon-pause">${icon('pause')}</span></button>
        ${b('forward', 'frameForward', 'action.frameForward')}${b('end', 'skipEnd', 'action.skipEnd')}
      </div>
      <div class="pv-right tool-group">
        ${b('loop', 'loopPlay', 'action.loopPlay')}
        <label class="pv-volume" title="${escapeHtml(t('preview.volume'))}">${icon('volume')}<input type="range" min="0" max="100" value="100" data-pv="volume" aria-label="${escapeHtml(t('preview.volume'))}" /></label>
        ${b('snapshot', 'snapshot', 'action.snapshot')}${b('fullscreen', 'fullscreen', 'action.fullscreenPreview')}${b('bottom', 'panelBottom', 'action.timelinePanel')}
      </div>`;
    this.showPlaying(this.player.playing);
    this.showTime(this.player.time);
    this.showBottomPanel(this.bottomPanel ?? true);
  }

  /** The button right of full screen folds and unfolds the timeline panel below. */
  showBottomPanel(open) {
    this.bottomPanel = open;
    const button = this.host.querySelector('[data-pv="bottom"]');
    if (!button) return;
    button.classList.toggle('active', open);
    button.setAttribute('aria-expanded', String(open));
  }

  showPlaying(playing) {
    this.playerPlaying = playing;
    this.host.classList.toggle('playing', playing);
    if (playing) { this.overlay.innerHTML = ''; this.overlay.dataset.key = ''; } else this.drawHandles(this.player.time);
    this.host.querySelector('[data-pv="loop"]')?.classList.toggle('active', this.player.loop);
  }

  showTime(t) {
    const project = this.app.project();
    if (!project) return;
    const now = this.host.querySelector('#pv-now');
    const total = this.host.querySelector('#pv-total');
    if (now) now.textContent = timecode(t, { fps: project.fps });
    if (total) total.textContent = timecode(projectDuration(project), { fps: project.fps });
  }

  onTransport(event) {
    const button = event.target.closest('button[data-pv]');
    if (!button) return;
    this.app.run({ play: 'playPause', start: 'skipStart', end: 'skipEnd', back: 'frameBack', forward: 'frameForward', loop: 'loopPlay', fullscreen: 'fullscreenPreview', snapshot: 'snapshot', bottom: 'bottomPanel' }[button.dataset.pv]);
  }

  toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else this.host.requestFullscreen?.().catch(() => {});
  }
}
