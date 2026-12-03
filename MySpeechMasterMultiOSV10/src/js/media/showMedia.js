// Media in the slide show (one per ShowEngine, created lazily by engine.startMedia):
// video / audio playback options (trim, fades, volume, start mode, full screen, hide while
// not playing, loop, rewind, play across slides, bookmarks, captions, control bar), the
// document soundtrack and recorded narrations / camera / ink / timings
// (Record Slide Show).
//
// Events emitted on the engine (Architecture.md "Extension: media"):
//   'bookmark' { slide, target, bookmark, name, time }  — playback crossed a bookmark
//   'media'    { slide, target, state: 'play'|'pause'|'end' }
import { walkElements } from '../core/model.js';
import { trimRange, fadeGain, crossedBookmarks } from './mediaModel.js';
import { LIVE_CSS } from './live.js';

const SVG = {
  play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l12-7.5z" fill="#fff"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><rect x="6" y="4.5" width="4" height="15" rx="1" fill="#fff"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="#fff"/></svg>',
  vol: '<svg viewBox="0 0 24 24"><path d="M4 9.5h4l5-4v13l-5-4H4z" fill="#fff"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg>',
  mute: '<svg viewBox="0 0 24 24"><path d="M4 9.5h4l5-4v13l-5-4H4z" fill="#fff"/><path d="m16 9.5 5 5m0-5-5 5" fill="none" stroke="#f87171" stroke-width="1.8" stroke-linecap="round"/></svg>',
};
export const fmtTime = (s) => { s = Math.max(0, s || 0); const m = Math.floor(s / 60); const r = s - m * 60; return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1)}`; };

/** Control bar (play / pause, seek, time, volume) bound to a media node. Used in the show and
 *  in the editor (media/mediaEditor.js). range(): { start, end } of the trimmed clip. */
export function controlBar(media, { range = () => ({ start: 0, end: media.duration || 0 }), onToggle, onSeek, bookmarks = () => [], doc = document } = {}) {
  const ac = new AbortController();
  const bar = doc.createElement('div');
  bar.className = 'media-bar';
  bar.innerHTML = `<button type="button" class="mb-play" title="Play/Pause">${SVG.play}</button><div style="position:relative;flex:1;display:flex;align-items:center"><input type="range" class="mb-seek" min="0" max="1000" value="0"></div><span class="mb-time">0:00.0</span><button type="button" class="mb-mute" title="Volume">${SVG.vol}</button><input type="range" class="mb-vol" min="0" max="100" value="${Math.round((media.volume ?? 1) * 100)}">`;
  const $ = (s) => bar.querySelector(s);
  const stop = (e) => e.stopPropagation();
  for (const ev of ['pointerdown', 'mousedown', 'click', 'dblclick', 'wheel']) bar.addEventListener(ev, stop);
  $('.mb-play').addEventListener('click', () => (onToggle ? onToggle() : (media.paused ? media.play() : media.pause())));
  $('.mb-seek').addEventListener('input', () => {
    const r = range();
    const t = r.start + (r.end - r.start) * Number($('.mb-seek').value) / 1000;
    if (onSeek) onSeek(t); else media.currentTime = t;
  });
  $('.mb-vol').addEventListener('input', () => { media.volume = Number($('.mb-vol').value) / 100; media.muted = media.volume === 0; paint(); });
  $('.mb-mute').addEventListener('click', () => { media.muted = !media.muted; paint(); });
  let marks = '';
  const paint = () => {
    const r = range();
    const len = Math.max(0.001, r.end - r.start);
    $('.mb-play').innerHTML = media.paused ? SVG.play : SVG.pause;
    $('.mb-mute').innerHTML = media.muted || media.volume === 0 ? SVG.mute : SVG.vol;
    if (doc.activeElement !== $('.mb-seek')) $('.mb-seek').value = String(Math.round(Math.min(1, Math.max(0, (media.currentTime - r.start) / len)) * 1000));
    $('.mb-time').textContent = `${fmtTime(media.currentTime - r.start)} / ${fmtTime(len)}`;
    const bms = bookmarks();
    const key = bms.map((b) => b.time).join(',') + len;
    if (key !== marks) {
      marks = key;
      const host = $('.mb-seek').parentElement;
      host.querySelectorAll('.mb-bm').forEach((n) => n.remove());
      for (const b of bms) { const d = doc.createElement('i'); d.className = 'mb-bm'; d.title = b.name; d.style.left = `${((b.time - r.start) / len) * 100}%`; host.appendChild(d); }
    }
  };
  for (const ev of ['play', 'pause', 'timeupdate', 'volumechange', 'loadedmetadata', 'seeked']) media.addEventListener(ev, paint, { signal: ac.signal });
  paint();
  bar.paint = paint;
  bar.dispose = () => { ac.abort(); bar.remove(); };
  return bar;
}

export class ShowMedia {
  constructor(engine) {
    this.engine = engine;
    this.doc = engine.doc;
    this.ctrls = new Set();
    this.timers = [];
    this.token = 0;
    this.narrationOn = this.doc.settings?.playNarrations !== false && engine.opts.narration !== false;
    this.useRec = this.doc.settings?.useRecordings !== false && !engine.opts.recording && !engine.opts.rehearse;
    const d = engine.host.ownerDocument;
    if (!d.getElementById('msm-media-css')) { const s = d.createElement('style'); s.id = 'msm-media-css'; s.textContent = LIVE_CSS; d.head.appendChild(s); }
    this.holder = d.createElement('div');
    this.holder.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;';
    engine.host.appendChild(this.holder);
    if (!engine.opts.recording) this.startSoundtrack();
  }

  find(slide, id) { let hit = null; walkElements(slide?.elements, (e) => { if (e.id === id) hit = e; }); return hit; }

  enter(layer, slide) {
    this.token++;
    this.clearTimers();
    this.stopRecordingPlayback();
    const persistent = new Set([...this.ctrls].filter((c) => c.persistent && !c.node.paused).map((c) => c.e.id));
    for (const node of layer.querySelectorAll('.slide-layer [data-media-el]')) {
      const e = this.find(slide, node.dataset.mediaEl);
      if (!e) continue;
      if (persistent.has(e.id)) { node.remove(); continue; }   // still playing from an earlier slide
      const c = this.setup(node, e, slide);
      if (e.startMode === 'auto') this.timers.push(setTimeout(() => this.play(c), 30));
    }
    if (this.useRec && slide.recording) this.playRecording(slide);
  }

  setup(node, e, slide) {
    const c = { node, e, slide: slide.id, range: trimRange(e), lastT: e.start || 0, persistent: false, ended: false };
    this.ctrls.add(c);
    node.loop = false;
    node.muted = !!e.muted || e.volume === 0;
    node.volume = e.volume ?? 1;
    const elNode = node.closest('.el');
    c.elNode = elNode;
    c.frame = node.closest('.el-media-frame');
    const ready = () => { c.range = trimRange(e, node.duration); try { node.currentTime = c.range.start; } catch { /* */ } c.lastT = c.range.start; };
    if (node.readyState >= 1) ready(); else node.addEventListener('loadedmetadata', ready, { once: true });
    if (e.hideWhenNotPlaying && elNode) elNode.style.visibility = 'hidden';
    const tick = () => this.tick(c);
    node.addEventListener('timeupdate', tick);
    node.addEventListener('play', () => { this.engine.emit('media', { slide: c.slide, target: e.id, state: 'play' }); c.raf = requestAnimationFrame(function loop() { tick(); if (!node.paused) c.raf = requestAnimationFrame(loop); }); });
    node.addEventListener('pause', () => { this.engine.emit('media', { slide: c.slide, target: e.id, state: 'pause' }); this.onIdle(c); });
    node.addEventListener('ended', () => this.finish(c));
    // a click on the video (or the audio icon) plays / pauses it
    const toggleTarget = e.kind === 'audio' ? elNode?.querySelector('.audio-icon-box') : node;
    if (toggleTarget) {
      toggleTarget.style.cursor = 'pointer';
      if (e.kind === 'audio') toggleTarget.addEventListener('pointerdown', (ev) => { if (ev.button === 0 && !this.engine.tool) { ev.stopPropagation(); this.toggle(c); } });
      else node.addEventListener('click', (ev) => { ev.stopPropagation(); if (!this.engine.tool) this.toggle(c); });
    }
    if (e.kind !== 'audio' && elNode) {
      // playback control bar while the pointer is over the video
      const bar = controlBar(node, { range: () => c.range, onToggle: () => this.toggle(c), onSeek: (t) => { node.currentTime = t; c.lastT = t; }, bookmarks: () => e.bookmarks || [], doc: node.ownerDocument });
      bar.style.cssText += 'left:8px;right:8px;bottom:8px;opacity:0;transition:opacity .2s;';
      elNode.appendChild(bar);
      let hideT = 0;
      const show = () => { bar.style.opacity = '1'; clearTimeout(hideT); hideT = setTimeout(() => { bar.style.opacity = '0'; }, 2200); };
      elNode.addEventListener('pointermove', show);
      elNode.style.pointerEvents = 'auto';
      c.bar = bar;
    }
    return c;
  }

  tick(c) {
    const { node, e } = c;
    const t = node.currentTime;
    const r = c.range;
    if (!node.paused) node.volume = fadeGain({ ...e, muted: false }, t, r);
    for (const b of crossedBookmarks(e, c.lastT, t)) this.engine.emit('bookmark', { slide: c.slide, target: e.id, bookmark: b.id, name: b.name, time: b.time });
    c.lastT = t;
    if (Number.isFinite(r.end) && r.end > r.start && t >= r.end - 0.02 && !node.paused) {
      if (e.loop) { node.currentTime = r.start; c.lastT = r.start; } else { node.pause(); this.finish(c); }
    }
  }

  finish(c) {
    if (c.e.loop && !c.ended) { try { c.node.currentTime = c.range.start; c.node.play().catch(() => {}); } catch { /* */ } return; }
    this.engine.emit('media', { slide: c.slide, target: c.e.id, state: 'end' });
    if (c.e.rewind) { try { c.node.currentTime = c.range.start; } catch { /* */ } c.lastT = c.range.start; }
    this.onIdle(c);
    if (c.persistent) { c.node.remove(); this.ctrls.delete(c); }
  }

  onIdle(c) {
    if (c.e.hideWhenNotPlaying && c.elNode) c.elNode.style.visibility = 'hidden';
    if (c.full) this.fullScreen(c, false);
  }

  play(c) {
    const { node, e } = c;
    if (!node.isConnected) return;
    if (c.range && node.currentTime >= c.range.end - 0.05) { try { node.currentTime = c.range.start; } catch { /* */ } c.lastT = c.range.start; }
    if (e.hideWhenNotPlaying && c.elNode) c.elNode.style.visibility = '';
    if (e.fullScreen && e.kind !== 'audio') this.fullScreen(c, true);
    node.volume = fadeGain({ ...e, muted: false }, node.currentTime, c.range);
    node.muted = !!e.muted || e.volume === 0;
    node.play().catch(() => {});
  }
  pause(c) { c.node.pause(); }
  stop(c) { c.node.pause(); try { c.node.currentTime = c.range.start; } catch { /* */ } c.lastT = c.range.start; }
  toggle(c) { if (c.node.paused) this.play(c); else this.pause(c); }

  fullScreen(c, on) {
    c.full = on;
    if (!c.elNode) return;
    c.elNode.classList.toggle('show-media-full', on);
    if (c.frame) { if (on) { c.clip = c.frame.style.clipPath; c.frame.style.clipPath = 'none'; } else c.frame.style.clipPath = c.clip || ''; }
  }

  /** 'media' animations (click sequence / triggers): play | pause | stop | toggle. */
  action(a) {
    const c = [...this.ctrls].find((x) => x.e.id === a.target && x.node.isConnected && !x.persistent) || [...this.ctrls].find((x) => x.e.id === a.target && x.node.isConnected);
    if (c) {
      const run = () => {
        if (a.effect === 'pause') this.pause(c);
        else if (a.effect === 'stop') this.stop(c);
        else if (a.effect === 'toggle') this.toggle(c);
        else this.play(c);
      };
      if (a.delay) this.timers.push(setTimeout(run, a.delay * 1000)); else run();
    }
    return Promise.resolve();
  }

  leave(layer) {
    for (const c of [...this.ctrls]) {
      if (!layer.contains(c.node)) continue;
      if (c.e.kind === 'audio' && c.e.acrossSlides && !c.node.paused) {
        c.persistent = true;
        this.holder.appendChild(c.node);   // keeps playing under the next slides
      } else {
        try { c.node.pause(); } catch { /* */ }
        cancelAnimationFrame(c.raf);
        this.ctrls.delete(c);
      }
    }
    this.stopRecordingPlayback();
  }

  // ── soundtrack (Document › Soundtrack) ──
  startSoundtrack() {
    const st = this.doc.soundtrack;
    if (!st || st.mode === 'off' || !st.items?.length) return;
    const urls = st.items.map((id) => this.engine.mediaUrl(id)).filter(Boolean);
    if (!urls.length) return;
    let i = 0;
    const a = this.holder.ownerDocument.createElement('audio');
    a.volume = Math.min(1, Math.max(0, st.volume ?? 1));
    a.addEventListener('ended', () => {
      i++;
      if (i >= urls.length) { if (st.mode !== 'loop') return; i = 0; }
      a.src = urls[i]; a.play().catch(() => {});
    });
    a.src = urls[0];
    this.holder.appendChild(a);
    this.soundtrack = a;
    a.play().catch(() => {});
  }

  // ── recorded narration, camera video, ink and timings ──
  setNarration(on) {
    this.narrationOn = !!on;
    if (this.narr) this.narr.muted = !this.narrationOn;
  }
  playRecording(slide) {
    const r = slide.recording;
    const eng = this.engine;
    const token = this.token;
    const t0 = performance.now();
    if (r.media && this.engine.mediaUrl(r.media)) {
      const a = this.holder.ownerDocument.createElement('audio');
      a.src = eng.mediaUrl(r.media);
      a.muted = !this.narrationOn;
      this.holder.appendChild(a);
      a.play().catch(() => {});
      this.narr = a;
    }
    if (r.video && eng.mediaUrl(r.video)) {
      const v = this.holder.ownerDocument.createElement('video');
      const cm = r.camera || { x: 0.76, y: 0.72, w: 0.2 };
      const W = this.doc.size.w, H = this.doc.size.h;
      const w = cm.w * W;
      v.src = eng.mediaUrl(r.video); v.muted = true; v.playsInline = true;
      v.style.cssText = `position:absolute;left:${cm.x * W}px;top:${cm.y * H}px;width:${w}px;height:${w * 0.75}px;object-fit:cover;z-index:6;pointer-events:none;${cm.shape === 'rect' ? 'border-radius:8px' : 'border-radius:50%'};border:3px solid #fff;box-shadow:0 4px 18px rgba(0,0,0,.4);transform:scaleX(-1)`;
      eng.stage.appendChild(v);
      v.play().catch(() => {});
      this.camVideo = v;
    }
    if (r.ink?.length) {
      const cv = this.holder.ownerDocument.createElement('canvas');
      cv.width = this.doc.size.w; cv.height = this.doc.size.h;
      cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5';
      eng.stage.insertBefore(cv, eng.inkCanvas);
      this.inkCv = cv;
      const loop = () => {
        if (token !== this.token || !cv.isConnected) return;
        drawInkAt(cv.getContext('2d'), r.ink, (performance.now() - t0) / 1000, this.doc.size);
        this.inkRaf = requestAnimationFrame(loop);
      };
      loop();
    }
    // recorded build clicks and the slide's time
    const total = eng.steps?.length || 1;
    (r.steps || []).slice(0, Math.max(0, total - 1)).forEach((s) => this.timers.push(setTimeout(() => { if (token === this.token) eng.next(); }, s * 1000)));
    if (r.duration > 0 && slide.transition?.advance?.after == null) {
      this.timers.push(setTimeout(async () => {
        if (token !== this.token || eng.ended) return;
        for (let i = 0; i < 64 && token === this.token && !eng.ended; i++) { await eng.next(); }
      }, r.duration * 1000 + 120));
    }
  }
  stopRecordingPlayback() {
    if (this.narr) { this.narr.pause(); this.narr.remove(); this.narr = null; }
    if (this.camVideo) { this.camVideo.pause(); this.camVideo.remove(); this.camVideo = null; }
    if (this.inkCv) { cancelAnimationFrame(this.inkRaf); this.inkCv.remove(); this.inkCv = null; }
  }
  clearTimers() { for (const x of this.timers) clearTimeout(x); this.timers = []; }

  destroy() {
    this.token++;
    this.clearTimers();
    this.stopRecordingPlayback();
    for (const c of this.ctrls) { try { c.node.pause(); } catch { /* */ } cancelAnimationFrame(c.raf); }
    this.ctrls.clear();
    if (this.soundtrack) { this.soundtrack.pause(); this.soundtrack = null; }
    this.holder.remove();
  }
}

/**
 * Recorded ink up to time `t` (s). ink: [{ t, kind: 'stroke', color, width, pts: [{x,y,t}] }
 *   | { t, kind: 'laser', pts: [{x,y,t}] } | { t, kind: 'clear' } | { t, kind: 'erase', index }]
 */
export function drawInkAt(g, ink, t, size) {
  g.clearRect(0, 0, size.w, size.h);
  const live = [];
  for (const ev of ink) {
    if (ev.t > t) break;
    if (ev.kind === 'clear') live.length = 0;
    else if (ev.kind === 'erase') { const i = live.findIndex((s) => s.id === ev.id); if (i >= 0) live.splice(i, 1); }
    else live.push(ev);
  }
  for (const s of live) {
    const pts = s.pts.filter((p) => p.t <= t);
    if (!pts.length) continue;
    if (s.kind === 'laser') {
      const p = pts.at(-1);
      if (t - p.t > 0.25 && s.pts.at(-1).t <= t) continue;   // the pointer left
      g.save();
      g.fillStyle = s.color || '#ff2a2a';
      g.shadowColor = s.color || '#ff2a2a'; g.shadowBlur = 16;
      g.beginPath(); g.arc(p.x, p.y, 9, 0, Math.PI * 2); g.fill();
      g.restore();
      continue;
    }
    g.save();
    g.strokeStyle = s.color || '#ff3b30';
    g.lineWidth = s.width || 5;
    g.lineCap = 'round'; g.lineJoin = 'round';
    if (s.highlighter) g.globalAlpha = 0.4;
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    if (pts.length === 1) g.lineTo(pts[0].x + 0.1, pts[0].y);
    g.stroke();
    g.restore();
  }
}
