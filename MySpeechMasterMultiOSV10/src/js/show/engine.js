// Slide show engine: renders slides full screen, runs builds (animations) step by step —
// text by paragraph level / word / letter, chart parts, triggers (click on an object, media
// bookmarks), repeats, rewind, after-animation effects, sounds — transitions (CSS, WebGL and
// Transform), Zoom (summary / section / slide), actions (mouse click / mouse over),
// custom shows, last viewed, auto-advance, kiosk, pen / highlighter / eraser / laser, slide
// navigator, magnifier, keyboard help, black / white screen, subtitles, dynamic backgrounds.
// Used by show.html (audience window), the web build (in the main page), Reading View and the
// Present Online viewer.
import { renderSlide } from '../render/render.js';
import { chartPartCounts } from '../charts/types.js';   // package charts
import { dfEngineHooks } from '../designfile/showExtras.js';   // package designfile
import { playBuild, splitText, playTransition } from './effects.js';
import { buildSteps, triggerSequences, stepTimeline, animDuration, paragraphGroups, animUnits, textLevelOf } from './catalog.js';
import { playSound, stopSounds } from './sounds.js';
import { transformTextAnims } from './transformText.js';
import { buildShowToolbar, drawShowStroke, LaserTrail, pointerCursor, INK_DEFAULTS } from './inkTools.js';
import { Emitter, formatTime } from '../core/util.js';
import { walkElements, resolveColor, plainText } from '../core/model.js';
import { startDynamic } from '../render/dynamicBg.js';
import { ShowMedia } from '../media/showMedia.js';   // media package: playback options, soundtrack, recordings
import { bindShowLayer, markVisited } from '../extras/onlineVideoRender.js';   // package extras
import { bindAddins } from '../online/addinShow.js';   // package online

export { buildSteps };

const HELP_KEYS = [
  ['N, Space, →, ↓, Enter, Page Down', 'next'], ['P, ←, ↑, Backspace, Page Up', 'prev'], ['Number + Enter', 'goto'], ['Home / End', 'firstLast'],
  ['G, -', 'navigator'], ['+ / -, Ctrl+wheel', 'zoom'], ['B, .', 'black'], ['W, ,', 'white'], ['Ctrl+P, D', 'pen'], ['Ctrl+I, I', 'highlighter'], ['Ctrl+E', 'eraser'],
  ['Ctrl+L, L', 'laser'], ['Ctrl+A', 'arrow'], ['E', 'eraseAll'], ['Ctrl+M', 'inkVisible'], ['H', 'hidden'], ['J', 'subtitles'], ['F1, ?', 'help'], ['Esc', 'end'],
];

export class ShowEngine extends Emitter {
  /**
   * @param host     element to fill (position: relative / fixed)
   * @param doc      document
   * @param mediaUrl (id) → url
   * @param opts     { from, order (slide indices to play), kiosk, loop, rehearse, endBlack, laserColor, penColor,
   *                   highlighterColor, interactive, labels, windowed (reading view / browsed by an individual),
   *                   noAnimation, useTimings, noNarration, subtitles, live (viewer: no input) }
   */
  constructor(host, doc, mediaUrl, opts = {}) {
    super();
    this.host = host;
    this.doc = doc;
    this.mediaUrl = mediaUrl;
    this.opts = { interactive: true, endBlack: true, laserColor: '#ff2a2a', penColor: '#ff3b30', highlighterColor: INK_DEFAULTS.hlColor, penWidth: INK_DEFAULTS.penWidth, hlWidth: INK_DEFAULTS.hlWidth, hlOpacity: INK_DEFAULTS.hlOpacity, laserSize: INK_DEFAULTS.laserSize, laserTrail: true, pointerShape: 'arrow', useTimings: true, ...opts };
    const from = Math.max(0, Math.min(doc.slides.length - 1, opts.from || 0));
    const given = Array.isArray(opts.order) && opts.order.length;
    this.order = given ? opts.order.slice() : doc.slides.map((s, i) => i).filter((i) => !doc.slides[i].hidden || i === from);
    this.index = given && !opts.order.includes(from) ? opts.order[0] : from;
    this.step = 0;
    this.layer = null;
    this.busy = null;
    this.mode = null;         // 'black' | 'white' | null
    this.tool = null;         // 'pen' | 'highlighter' | 'laser' | 'eraser' | null
    this.ended = false;
    this.started = performance.now();
    this.slideStart = performance.now();
    this.timings = {};
    this.typed = '';
    this.ink = new Map();     // slide id → strokes [{ color, width, alpha, kind, pts }]
    this.inkVisible = true;
    this.history = [];        // visited slide indices (Last Viewed)
    this.returnStack = [];    // zoom / custom show frames to come back to
    this.loops = [];          // repeats until the next click / the end of the slide
    this.pendingAfter = [];   // after-animation effects that wait for the next click
    this.trigPos = new Map();
    this.zoomK = 1; this.zoomAt = { x: 0, y: 0 };
    this.mediaBytes = new Map();
    dfEngineHooks(this);   // package designfile: pointer options, Links Only, exit password, ready indicator, galleries, Reading View bar
    this.build();
    this.on('bookmark', (b) => { if (!this.fireTrigger(`bm:${b.target}:${b.bookmark}`) && b.name) this.fireTrigger(`bm:${b.target}:${b.name}`); });
    if (!opts.live) this.prefetchMedia();
  }

  build() {
    const h = this.host;
    h.innerHTML = '';
    h.classList.add('show-host');
    h.style.cssText += ';background:#000;overflow:hidden;user-select:none;';
    this.stage = document.createElement('div');
    this.stage.className = 'show-stage';
    this.stage.style.cssText = `position:absolute;width:${this.doc.size.w}px;height:${this.doc.size.h}px;transform-origin:0 0;overflow:hidden;background:#000`;
    h.appendChild(this.stage);
    // highlighter ink: its own canvas, multiplied with the slide so the text under it stays readable
    this.hlCanvas = document.createElement('canvas');
    this.hlCanvas.className = 'ink-hl';
    this.hlCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5;mix-blend-mode:multiply';
    this.stage.appendChild(this.hlCanvas);
    this.hlCanvas.width = this.doc.size.w; this.hlCanvas.height = this.doc.size.h;
    this.inkCanvas = document.createElement('canvas');
    this.inkCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5';
    this.stage.appendChild(this.inkCanvas);
    this.inkCanvas.width = this.doc.size.w; this.inkCanvas.height = this.doc.size.h;
    this.cover = document.createElement('div');
    this.cover.style.cssText = 'position:absolute;inset:0;z-index:8;display:none;align-items:center;justify-content:center;color:#888;font:20px Segoe UI,Malgun Gothic,sans-serif';
    h.appendChild(this.cover);
    this.laser = document.createElement('div');
    this.styleLaser();
    this.trail = new LaserTrail(h);
    h.appendChild(this.laser);
    this.gotoBox = document.createElement('div');
    this.gotoBox.style.cssText = 'position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);z-index:10;background:#000c;color:#fff;font:bold 48px Segoe UI,sans-serif;padding:10px 28px;border-radius:12px;display:none';
    h.appendChild(this.gotoBox);
    this.subBox = document.createElement('div');
    this.subBox.className = 'show-subtitles';
    this.subBox.style.cssText = 'position:absolute;left:5%;right:5%;bottom:3%;z-index:7;display:none;text-align:center;pointer-events:none';
    h.appendChild(this.subBox);
    if (this.opts.windowed) this.buildNavBar();
    this.fit();
    this._ro = new ResizeObserver(() => this.fit());
    this._ro.observe(h);
    if (this.opts.interactive && !this.opts.live) this.bindInput();
    if (this.opts.interactive && !this.opts.live && !this.opts.windowed && !this.opts.kiosk && !this.opts.single) this.toolbar = buildShowToolbar(this, this.opts.labels || {});
    if (this.opts.defaultTool && this.opts.defaultTool !== 'arrow' && !this.opts.live) this.setTool(this.opts.defaultTool, true);
    this.applyPointer();
    if (this.opts.previewTransition && this.index > 0) { const cur = this.index; this.enter(cur - 1, { transition: false, built: true }).then(() => this.enter(cur)); }
    else this.enter(this.index, { transition: false, startStep: this.opts.playFrom || 0 });
    if (this.opts.kiosk) this.armIdle();
  }

  buildNavBar() {
    const L = this.opts.labels || {};
    const bar = document.createElement('div');
    bar.className = 'show-navbar';
    bar.style.cssText = 'position:absolute;left:0;right:0;bottom:0;height:40px;z-index:11;display:flex;align-items:center;gap:6px;padding:0 10px;background:#1f2329;color:#e6e6e6;font:13px Segoe UI,Malgun Gothic,sans-serif;border-top:1px solid #333';
    const btn = (cls, html, title, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.innerHTML = html; b.title = title; b.style.cssText = 'background:#2b3036;border:1px solid #3a4048;color:#fff;border-radius:6px;height:28px;min-width:34px;cursor:pointer;display:flex;align-items:center;justify-content:center'; b.addEventListener('pointerdown', (e) => e.stopPropagation()); b.addEventListener('click', (e) => { e.stopPropagation(); fn(e); }); return b; };
    const arrow = (d) => `<svg viewBox="0 0 24 24" width="18" height="18"><path d="${d}" fill="none" stroke="#60a5fa" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    this.navCount = document.createElement('span');
    this.navCount.style.cssText = 'min-width:90px;text-align:center';
    const title = document.createElement('span');
    title.textContent = this.doc.title || '';
    title.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.8';
    bar.append(title,
      btn('nav-prev', arrow('M15 5l-7 7 7 7'), L.prev || 'Previous', () => this.prev()), this.navCount, btn('nav-next', arrow('M9 5l7 7-7 7'), L.next || 'Next', () => this.next()),
      btn('nav-all', '<svg viewBox="0 0 24 24" width="18" height="18"><rect x="3" y="4" width="7" height="6" rx="1" fill="#22c55e"/><rect x="14" y="4" width="7" height="6" rx="1" fill="#3b82f6"/><rect x="3" y="14" width="7" height="6" rx="1" fill="#f59e0b"/><rect x="14" y="14" width="7" height="6" rx="1" fill="#a855f7"/></svg>', L.navigator || 'See All Slides', () => this.toggleNavigator()),
      btn('nav-exit', '<svg viewBox="0 0 24 24" width="18" height="18"><path d="M6 6l12 12M18 6L6 18" stroke="#ef4444" stroke-width="2.6" stroke-linecap="round"/></svg>', L.exit || 'End Show', () => this.emit('exit')));
    this.host.appendChild(bar);
    this.navBar = bar;
  }

  fit() {
    const barH = this.navBar ? 40 : 0;
    const W = this.host.clientWidth || innerWidth, H = (this.host.clientHeight || innerHeight) - barH;
    const room = this.subLayout === 'below' || this.subLayout === 'above';
    const k = Math.min(W / this.doc.size.w, (room ? H * 0.86 : H) / this.doc.size.h);
    this.scale = k;
    const ox = (W - this.doc.size.w * k) / 2;
    let oy = (H - this.doc.size.h * k) / 2;
    if (this.subLayout === 'below') oy = Math.max(0, (H * 0.86 - this.doc.size.h * k) / 2);
    else if (this.subLayout === 'above') oy = H - this.doc.size.h * k - Math.max(0, (H * 0.86 - this.doc.size.h * k) / 2);
    this.base = { ox, oy, k };
    this.applyZoom();
  }
  applyZoom() {
    const { ox, oy, k } = this.base || { ox: 0, oy: 0, k: 1 };
    const z = this.zoomK;
    const tx = ox - (z - 1) * this.zoomAt.x * k, ty = oy - (z - 1) * this.zoomAt.y * k;
    this.stage.style.transform = `translate(${tx}px, ${ty}px) scale(${k * z})`;
  }

  get slide() { return this.doc.slides[this.index]; }
  get steps() { return this._steps || (this._steps = buildSteps(this.slide, { noAnimation: this.opts.noAnimation })); }
  get triggers() { return this._trig || (this._trig = this.opts.noAnimation ? new Map() : triggerSequences(this.slide)); }

  renderLayer(slide) {
    const el = renderSlide(slide, this.doc, { mode: 'show', mediaUrl: this.mediaUrl });
    el.style.position = 'absolute';
    el.style.left = '0'; el.style.top = '0';
    const fill = slide.background || this.doc.master?.background || this.doc.theme.background;
    if (fill?.type === 'dynamic') { el.style.background = '#000'; el._stopDyn = startDynamic(el, fill, this.doc.theme, this.doc.size); }
    return el;
  }

  findEl(id, slide = this.slide) { let hit = null; walkElements(slide?.elements, (e) => { if (e.id === id) hit = e; }); return hit; }
  nodeOf(id, layer = this.layer) { return layer?.querySelector(`.slide-layer .el[data-id="${CSS.escape(id)}"]`) || null; }

  /** Nodes of one unit of an animation: the paragraphs of a text level group, or chart parts. */
  unitNodes(a, el, node) {
    if (a.unit == null || !node) return null;
    if (el.type === 'chart') {
      const u = chartUnits(a, el)[a.unit];
      if (!u) return [];
      if (u === 'bg') return 'bg';
      const list = [...node.querySelectorAll(u)];
      for (const n of list) { n.style.transformBox = 'fill-box'; n.style.transformOrigin = '50% 50%'; }
      return list;
    }
    const groups = paragraphGroups(el.text?.paragraphs || [], textLevelOf(a));
    const tps = [...node.querySelectorAll('.el-text-inner > .tp')];
    return (groups[a.unit] || []).map((i) => tps[i]).filter(Boolean);
  }

  /** Visible state of the slide after `upToStep` click steps (entrance targets start hidden). */
  prepare(layer, slide, upToStep) {
    const steps = buildSteps(slide, { noAnimation: this.opts.noAnimation });
    const state = new Map();     // key → 'hidden' | 'shown'
    const dim = new Map();
    const keyOf = (a) => (a.unit == null ? a.target : `${a.target}|${a.unit}`);
    const visit = (a, i) => {
      if (a.kind === 'media') return;
      const k = keyOf(a);
      if (!state.has(k)) state.set(k, a.kind === 'entrance' ? 'hidden' : 'shown');
      if (i < upToStep) {
        state.set(k, a.kind === 'exit' ? 'hidden' : 'shown');
        if (a.rewind) { if (a.kind === 'entrance') state.set(k, 'hidden'); else if (a.kind === 'exit') state.set(k, 'shown'); }
        else {
          if (a.after?.kind === 'hide') state.set(k, 'hidden');
          if (a.after?.kind === 'hideOnClick' && i + 1 < upToStep) state.set(k, 'hidden');
          if (a.after?.kind === 'dim' && i + 1 < upToStep) dim.set(k, a.after.color);
        }
      }
    };
    steps.forEach((st, i) => st.forEach((a) => visit(a, i)));
    if (!this.opts.noAnimation) for (const seq of triggerSequences(slide).values()) for (const st of seq.steps) for (const a of st) visit(a, Infinity);
    const nodeIn = (id) => layer.querySelector(`.slide-layer .el[data-id="${CSS.escape(id)}"]`);
    for (const [k, v] of state) {
      const [id, unit] = k.split('|');
      const node = nodeIn(id);
      if (!node) continue;
      if (unit == null) { node.style.visibility = v === 'hidden' ? 'hidden' : ''; continue; }
      const el = this.findEl(id, slide);
      const a = (slide.animations || []).find((x) => x.target === id && animUnits(x, el) > 1);
      if (!a || !el) continue;
      const nodes = this.unitNodes({ ...a, unit: Number(unit) }, el, node);
      if (nodes === 'bg') { if (v === 'hidden') node.style.visibility = 'hidden'; continue; }
      for (const n of nodes || []) n.style.visibility = v === 'hidden' ? 'hidden' : '';
    }
    // "animate attached shape": the shape comes in with the first paragraph
    for (const a of slide.animations || []) {
      if (a.kind !== 'entrance' || a.withShape === false) continue;
      const el = this.findEl(a.target, slide);
      if (!el || el.type === 'chart' || animUnits(a, el) < 2) continue;
      const first = a.reverseOrder ? animUnits(a, el) - 1 : 0;
      if (state.get(`${a.target}|${first}`) === 'hidden') for (const p of shapeParts(nodeIn(a.target))) p.style.visibility = 'hidden';
    }
    for (const [k, c] of dim) {
      const [id, unit] = k.split('|');
      const node = nodeIn(id);
      if (!node) continue;
      const color = resolveColor(c || '#888888', this.doc.theme);
      if (unit == null) applyDim(node, color);
      else { const el = this.findEl(id, slide); const a = (slide.animations || []).find((x) => x.target === id); const ns = el && a ? this.unitNodes({ ...a, unit: Number(unit) }, el, node) : null; if (Array.isArray(ns)) for (const n of ns) applyDim(n, color); }
    }
  }

  async enter(index, { transition = true, back = false, built = false, viaZoom = null, startStep = 0 } = {}) {
    if (this.busy) await this.finishBusy();
    this.stopLoops('slide');
    this.pendingAfter = [];
    const prevSlide = this.layer ? this.slide : null;
    const prevLayer = this.layer;
    const prevStep = this.step;
    if (this.opts.rehearse && prevSlide) this.timings[prevSlide.id] = (this.timings[prevSlide.id] || 0) + (performance.now() - this.slideStart) / 1000;
    if (prevSlide && this.index !== index) this.history.push(this.index);
    this.index = index;
    this._steps = null; this._trig = null;
    this.trigPos = new Map();
    this.zoomK = 1; this.applyZoom();
    const slide = this.slide;
    const layer = this.renderLayer(slide);
    this.prepare(layer, slide, built ? Infinity : startStep);
    this.stage.insertBefore(layer, this.inkCanvas);
    this.layer = layer;
    this.step = built ? Math.max(0, this.steps.length - 1) : 0;
    this.slideStart = performance.now();
    this.drawInk();
    const tr = slide.transition || {};
    if (transition && prevLayer && tr.sound) { if (tr.sound.name === 'stop') stopSounds(); else playSound(tr.sound, this.mediaUrl, { loop: !!tr.loopSound }); }
    if (viaZoom && prevLayer) await viaZoom(prevLayer, layer);
    else if (transition && prevLayer && tr.effect && tr.effect !== 'none' && !back) {
      if (tr.effect === 'transform') await this.transform(prevSlide, prevLayer, slide, layer, tr);
      else {
        const anims = await playTransition(tr, prevLayer, layer, this.doc.size, { stage: this.stage, snapshot: (which) => this.snapshot(which === 'from' ? prevSlide : slide, which === 'from' ? prevStep + 1 : 0) });
        this.busy = anims;
        await Promise.allSettled(anims.map((a) => a.finished));
        this.busy = null;
      }
    }
    if (prevLayer) this.media?.leave(prevLayer);
    if (prevLayer) { prevLayer._stopDyn?.(); prevLayer.remove(); }
    for (const n of this.stage.querySelectorAll('.tr-piece, .gl-transition')) n.remove();
    const cur = this.layer;
    for (const a of cur.getAnimations?.() || []) a.cancel();
    for (const n of cur.querySelectorAll('.slide-layer, .slide-master')) for (const a of n.getAnimations()) a.cancel();
    cur.style.transform = ''; cur.style.clipPath = ''; cur.style.opacity = ''; cur.style.maskImage = ''; cur.style.webkitMaskImage = ''; cur.style.webkitBoxReflect = ''; cur.style.zIndex = '';
    this.startMedia(cur);
    this.bindHover(cur);
    this.emitState();
    if (!built) await this.runStep(startStep > 0 && startStep < this.steps.length ? startStep : 0);
    this.armAuto();
  }

  /** Bitmap of a slide in a build state (WebGL transitions). */
  async snapshot(slide, upTo) {
    const { slideToCanvas } = await import('../io/rasterize.js');
    const copy = JSON.parse(JSON.stringify(slide));
    const st = new Map();
    buildSteps(slide, { noAnimation: this.opts.noAnimation }).forEach((list, i) => list.forEach((a) => {
      if (a.kind === 'media' || a.unit != null) return;
      if (!st.has(a.target)) st.set(a.target, a.kind === 'entrance' ? 'h' : 's');
      if (i < upTo) st.set(a.target, a.kind === 'exit' || a.after?.kind === 'hide' ? 'h' : 's');
    }));
    for (const seq of triggerSequences(slide).values()) for (const l of seq.steps) for (const a of l) if (!st.has(a.target)) st.set(a.target, a.kind === 'entrance' ? 'h' : 's');
    const drop = (list) => list.filter((e) => st.get(e.id) !== 'h').map((e) => (e.type === 'group' ? { ...e, children: drop(e.children || []) } : e));
    copy.elements = drop(copy.elements);
    return slideToCanvas(copy, this.doc, (id) => this.mediaBytes.get(id) || null, Math.min(1600, this.doc.size.w), { background: '#000' });
  }
  async prefetchMedia() {
    for (const [id, m] of Object.entries(this.doc.media || {})) {
      if (!/^image\//.test(m?.mime || '')) continue;
      try { const r = await fetch(this.mediaUrl(id)); this.mediaBytes.set(id, { mime: m.mime, data: new Uint8Array(await r.arrayBuffer()) }); } catch { /* not available */ }
    }
  }

  async transform(fromSlide, fromLayer, toSlide, toLayer, tr) {
    const dur = (tr.duration || 1) * 1000;
    const key = (e) => e.match || e.id;
    const fromEls = new Map();
    walkElements(fromSlide.elements, (e) => { fromEls.set(key(e), e); if (e.name) fromEls.set(`n:${e.name}`, e); });
    const anims = [];
    const ease = 'cubic-bezier(.45,0,.2,1)';
    const textMode = tr.direction === 'words' || tr.direction === 'characters';
    for (const e of toSlide.elements) {
      const node = toLayer.querySelector(`.slide-layer > .el[data-id="${CSS.escape(e.id)}"]`);
      if (!node) continue;
      const o = fromEls.get(key(e)) || fromEls.get(e.id) || (e.name ? fromEls.get(`n:${e.name}`) : null);
      if (o) {
        const oldNode = fromLayer.querySelector(`.el[data-id="${CSS.escape(o.id)}"]`);
        if (textMode && o.text && e.text && oldNode && !e.rot && !o.rot) {
          // Transform › Words / Characters: every word / letter moves on its own
          anims.push(...transformTextAnims(o, e, oldNode, node, tr.direction === 'characters' ? 'letter' : 'word', this.stage, this.stage.getBoundingClientRect().width / this.doc.size.w, dur, ease));
          continue;
        }
        // same words, other look (colour, size, font …): the old text fades into the new one while both move
        const restyled = !textMode && o.text && e.text && plainText(o.text) === plainText(e.text) && runLook(o.text) !== runLook(e.text);
        const textChanged = (textMode && o.text && e.text && plainText(o.text) !== plainText(e.text)) || restyled;
        if (oldNode && !textChanged) oldNode.style.visibility = 'hidden';
        const sx = o.w / (e.w || 1), sy = o.h / (e.h || 1);
        const dx = (o.x + o.w / 2) - (e.x + e.w / 2), dy = (o.y + o.h / 2) - (e.y + e.h / 2);
        const flip = (x) => (x.flipH || x.flipV ? ` scale(${x.flipH ? -1 : 1},${x.flipV ? -1 : 1})` : '');
        node.style.transformOrigin = '50% 50%';
        anims.push(node.animate([
          { transform: `translate(${dx}px, ${dy}px) rotate(${o.rot || 0}deg) scale(${sx}, ${sy})${flip(o)}`, opacity: textChanged ? 0 : (o.opacity ?? 1) },
          { transform: `translate(0px,0px) rotate(${e.rot || 0}deg) scale(1,1)${flip(e)}`, opacity: e.opacity ?? 1 },
        ], { duration: dur, easing: ease, fill: 'both' }));
        if (oldNode) anims.push(...blendPaint(oldNode, node, dur, ease));   // fill / line colour and width glide
        if (textChanged && oldNode) {
          // words / characters: the old text fades out while it moves to the new place
          oldNode.style.transformOrigin = '50% 50%';
          anims.push(oldNode.animate([{ transform: 'translate(0px,0px) scale(1,1)', opacity: o.opacity ?? 1 }, { transform: `translate(${-dx}px, ${-dy}px) scale(${1 / sx}, ${1 / sy})`, opacity: 0 }], { duration: dur, easing: ease, fill: 'both' }));
        }
      } else anims.push(node.animate([{ opacity: 0 }, { opacity: e.opacity ?? 1 }], { duration: dur, easing: ease, fill: 'both' }));
    }
    toLayer.style.background = 'transparent';
    const bg = toLayer.cloneNode(false);
    bg.style.background = renderSlide(toSlide, this.doc, { mode: 'show', mediaUrl: this.mediaUrl }).style.background;
    this.stage.insertBefore(bg, toLayer);
    anims.push(bg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: dur, fill: 'both' }));
    anims.push(fromLayer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur * 0.6, fill: 'both' }));
    this.busy = anims;
    await Promise.allSettled(anims.map((a) => a.finished));
    for (const a of anims) { try { a.commitStyles?.(); } catch { /* */ } a.cancel(); }
    bg.remove();
    this.busy = null;
    const fresh = this.renderLayer(toSlide);
    this.prepare(fresh, toSlide, 0);
    toLayer._stopDyn?.();
    toLayer.replaceWith(fresh);
    this.layer = fresh;
  }

  /** Run one list of build items (a click step or a trigger step). */
  async runList(list) {
    const pend = this.pendingAfter; this.pendingAfter = [];
    for (const f of pend) f();
    this.stopLoops('click');
    const runs = [];
    for (const { a, begin } of stepTimeline(list, (a) => this.itemDuration(a))) runs.push(this.animate(a, begin));
    this.busy = runs;
    this.emitState();
    await Promise.allSettled(runs);
    this.busy = null;
    this.emitState();
  }
  async runStep(i) {
    const list = this.steps[i] || [];
    this.step = i;
    if (!list.length) { if (i) this.emitState(); return; }
    await this.runList(list);
  }
  itemDuration(a) {
    if (a.kind === 'media') return 0;
    const el = this.findEl(a.target);
    let n = 1;
    if (el && a.textBy && a.textBy !== 'all' && el.text) { const txt = plainText(el.text); n = a.textBy === 'letter' ? txt.replace(/\s/g, '').length : txt.split(/\s+/).filter(Boolean).length; }
    return animDuration(a, n);
  }

  /** Trigger: a click on an object (`click:<id>`) or a media bookmark (`bm:<media id>:<bookmark>`). */
  fireTrigger(key) {
    const seq = this.triggers.get(key);
    if (!seq) return false;
    const pos = this.trigPos.get(key) || 0;
    if (pos >= seq.steps.length) return true;
    this.trigPos.set(key, pos + 1);
    this.runList(seq.steps[pos]);
    return true;
  }

  animate(a, delaySec) {
    if (a.kind === 'media') return (this.media ||= new ShowMedia(this)).action({ ...a, delay: delaySec });
    const node = this.nodeOf(a.target);
    const el = this.findEl(a.target);
    if (!node || !el) return Promise.resolve();
    if (a.sound && (a.unit == null || a.unit === 0)) setTimeout(() => playSound(a.sound, this.mediaUrl), delaySec * 1000);
    const ctx = { box: el, size: this.doc.size, node, resolveColor: (c) => resolveColor(c, this.doc.theme) };
    let units = this.unitNodes(a, el, node);
    const firstUnit = a.reverseOrder ? (a.units || 1) - 1 : 0;
    const shapeToo = Array.isArray(units) && a.unit === firstUnit && a.kind === 'entrance' && a.withShape !== false && el.type !== 'chart';
    if (units === 'bg') units = null;
    const targets = units || [wrapInner(node)];
    const byText = a.textBy && a.textBy !== 'all' && el.text;
    const flat = byText ? targets.flatMap((t) => splitText(t, a.textBy)) : targets;
    if (a.kind === 'path') a = { ...a, _shift: a.pathLocked && a.pathOrigin ? { x: a.pathOrigin.x - (el.x + el.w / 2), y: a.pathOrigin.y - (el.y + el.h / 2) } : (a.pathStart || null) };
    const d = Math.max(0.05, a.duration ?? 0.5);
    const gap = d * ((a.textDelay ?? 10) / 100);
    const all = [];
    if (a.kind === 'entrance') {
      node.style.visibility = '';
      for (const t of targets) t.style.visibility = '';
      if (shapeToo) for (const p of shapeParts(node)) { p.style.visibility = ''; all.push(...playBuild(a, p, { ...ctx, delay: delaySec * 1000 })); }
    }
    if (a.unit != null && el.type === 'chart' && a.kind === 'entrance') node.style.visibility = '';
    flat.forEach((t, i) => all.push(...playBuild(a, t, { ...ctx, delay: (delaySec + (byText ? i * gap : 0)) * 1000 })));
    if (a.repeat === 'click' || a.repeat === 'slide') {
      this.loops.push({ anims: all, until: a.repeat, a, node });
      return new Promise((res) => setTimeout(res, (delaySec + d) * 1000));
    }
    return Promise.allSettled(all.map((x) => x.finished)).then(() => this.finishAnim(a, node, targets, all));
  }

  finishAnim(a, node, targets, all) {
    const whole = a.unit == null;
    const hideT = () => { if (whole) node.style.visibility = 'hidden'; else for (const t of targets) t.style.visibility = 'hidden'; };
    const showT = () => { if (whole) node.style.visibility = ''; else for (const t of targets) t.style.visibility = ''; };
    if (a.rewind) {
      for (const x of all) x.cancel();
      if (a.kind === 'entrance') hideT(); else if (a.kind === 'exit') showT();
      return;
    }
    if (a.kind === 'exit') { hideT(); for (const x of all) x.cancel(); }
    else if (a.kind === 'entrance') for (const x of all) x.cancel();
    else for (const x of all) { try { x.commitStyles(); } catch { /* */ } x.cancel(); }
    const after = a.after;
    if (after?.kind === 'hide') hideT();
    else if (after?.kind === 'hideOnClick') this.pendingAfter.push(hideT);
    else if (after?.kind === 'dim') { const c = resolveColor(after.color || '#888888', this.doc.theme); this.pendingAfter.push(() => { if (whole) applyDim(node, c); else for (const t of targets) applyDim(t, c); }); }
  }

  stopLoops(kind) {
    const keep = [];
    for (const l of this.loops) {
      if (kind === 'slide' || l.until === kind) { for (const x of l.anims) { try { x.cancel(); } catch { /* */ } } if (l.a.kind === 'exit') l.node.style.visibility = 'hidden'; }
      else keep.push(l);
    }
    this.loops = keep;
  }

  async finishBusy() {
    const b = this.busy;
    if (!b) return;
    for (const x of b) { if (x && typeof x.finish === 'function') { try { x.finish(); } catch { /* */ } } }
    for (const a of this.stage.getAnimations?.({ subtree: true }) || []) { if (a.effect?.getTiming?.().iterations === Infinity) continue; try { a.finish(); } catch { /* */ } }
    await Promise.allSettled(b.map((x) => x?.finished || x));
    this.busy = null;
  }

  async next() {
    if (this.navigatorEl) { this.toggleNavigator(false); return; }
    if (this.ended) { this.emit('exit'); return; }
    if (this.mode) { this.setMode(null); return; }
    if (this.busy) { await this.finishBusy(); return; }
    if (this.step + 1 < this.steps.length) { await this.runStep(this.step + 1); this.armAuto(); return; }
    const pos = this.order.indexOf(this.index);
    if (pos >= 0 && pos + 1 < this.order.length) await this.enter(this.order[pos + 1]);
    else if (this.returnStack.length) await this.returnFrom();
    else if (this.opts.loop || this.doc.settings?.loop || this.opts.kiosk) await this.enter(this.order[0]);
    else this.end();
  }
  async prev() {
    if (this.navigatorEl) { this.toggleNavigator(false); return; }
    if (this.ended) { this.ended = false; this.cover.style.display = 'none'; await this.enter(this.index, { transition: false, built: true }); return; }
    if (this.busy) { await this.finishBusy(); return; }
    if (this.step > 0) { await this.enter(this.index, { transition: false }); return; }
    const pos = this.order.indexOf(this.index);
    if (pos > 0) await this.enter(this.order[pos - 1], { back: true, built: true });
    else if (this.returnStack.length) await this.returnFrom();
  }
  async goto(index, { built = false } = {}) {
    if (index < 0 || index >= this.doc.slides.length) return;
    this.ended = false;
    this.cover.style.display = 'none';
    if (!this.order.includes(index)) {
      // a hidden slide (or one outside a custom show): play it, then go on from there
      const pos = this.order.indexOf(this.index);
      this.order.splice(pos + 1, 0, index);
    }
    await this.enter(index, { built });
  }
  /** Back from a zoom / custom show to where it was started. */
  async returnFrom() {
    const f = this.returnStack.pop();
    this.order = f.order;
    if (f.zoom) await this.zoomOutTo(f);
    else await this.enter(f.index, { built: true });
  }

  /** Play a custom show (doc.customShows); `andReturn` comes back here when it ends. */
  async playCustomShow(id, andReturn = true) {
    const cs = (this.doc.customShows || []).find((x) => x.id === id);
    if (!cs) return;
    const order = cs.slides.map((sid) => this.doc.slides.findIndex((s) => s.id === sid)).filter((i) => i >= 0);
    if (!order.length) return;
    if (andReturn) this.returnStack.push({ order: this.order, index: this.index, step: this.step });
    this.order = order;
    await this.enter(order[0]);
  }

  // ── Zoom (summary / section / slide) ──
  zoomTargets(el) {
    const t = el.target || {};
    if (t.kind === 'section') {
      const secs = this.doc.sections || [];
      const sec = secs.find((s) => s.id === t.id);
      if (!sec) return [];
      const start = this.doc.slides.findIndex((s) => s.id === sec.start);
      if (start < 0) return [];
      const nextStarts = secs.map((s) => this.doc.slides.findIndex((x) => x.id === s.start)).filter((i) => i > start);
      const end = nextStarts.length ? Math.min(...nextStarts) : this.doc.slides.length;
      const out = [];
      for (let i = start; i < end; i++) if (!this.doc.slides[i].hidden || i === start) out.push(i);
      return out;
    }
    const i = this.doc.slides.findIndex((s) => s.id === t.id);
    return i >= 0 ? [i] : [];
  }
  zoomAnim(el, from, to, inward) {
    const S = this.doc.size;
    const k = Math.min(S.w / el.w, S.h / el.h);
    const tx = S.w / 2 - (el.x + el.w / 2) * k, ty = S.h / 2 - (el.y + el.h / 2) * k;
    const small = `translate(${el.x + (el.w - S.w / k) / 2}px, ${el.y + (el.h - S.h / k) / 2}px) scale(${1 / k})`;
    const big = `translate(${tx}px, ${ty}px) scale(${k})`;
    const dur = Math.max(0.1, el.duration ?? 1) * 1000;
    const ease = 'cubic-bezier(.5,0,.2,1)';
    from.style.transformOrigin = '0 0'; to.style.transformOrigin = '0 0';
    if (inward) {
      from.style.zIndex = 2;
      return [from.animate([{ transform: 'translate(0px,0px) scale(1)', opacity: 1 }, { transform: big, opacity: 1, offset: 0.8 }, { transform: big, opacity: 0 }], { duration: dur, easing: ease, fill: 'both' }),
        to.animate([{ transform: small, opacity: 0 }, { transform: 'translate(0px,0px) scale(1)', opacity: 1 }], { duration: dur, easing: ease, fill: 'both' })];
    }
    from.style.zIndex = 2;
    return [to.animate([{ transform: big }, { transform: 'translate(0px,0px) scale(1)' }], { duration: dur, easing: ease, fill: 'both' }),
      from.animate([{ transform: 'translate(0px,0px) scale(1)', opacity: 1 }, { transform: small, opacity: 1, offset: 0.8 }, { transform: small, opacity: 0 }], { duration: dur, easing: ease, fill: 'both' })];
  }
  async zoomInto(el) {
    const targets = this.zoomTargets(el);
    if (!targets.length) return;
    const ret = el.returnToZoom !== false;
    if (ret) { this.returnStack.push({ order: this.order, index: this.index, step: this.step, zoom: true, el }); this.order = targets; }
    else {
      const rest = this.order.slice(this.order.indexOf(this.index) + 1).filter((i) => !targets.includes(i));
      this.order = [...this.order.slice(0, this.order.indexOf(this.index) + 1).filter((i) => !targets.includes(i)), ...targets, ...rest];
    }
    const run = async (from, to) => { const anims = this.zoomAnim(el, from, to, true); this.busy = anims; await Promise.allSettled(anims.map((x) => x.finished)); this.busy = null; };
    await this.enter(targets[0], { viaZoom: el.zoomTransition !== false ? run : null, transition: el.zoomTransition === false });
  }
  async zoomOutTo(f) {
    const el = f.el;
    const run = async (from, to) => { const anims = this.zoomAnim(el, from, to, false); this.busy = anims; await Promise.allSettled(anims.map((x) => x.finished)); this.busy = null; };
    await this.enter(f.index, { built: true, viaZoom: el.zoomTransition !== false ? run : null, transition: false });
  }

  end() {
    if (this.opts.endBlack === false) { this.emit('exit'); return; }
    this.ended = true;
    clearTimeout(this.autoTimer);
    if (this.opts.rehearse) this.timings[this.slide.id] = (this.timings[this.slide.id] || 0) + (performance.now() - this.slideStart) / 1000;
    this.cover.style.display = 'flex';
    this.cover.style.background = '#000';
    this.cover.textContent = this.opts.labels?.end || 'End of slide show. Click to exit.';
    this.emitState();
  }
  setMode(m) {
    this.mode = m;
    this.cover.style.display = m ? 'flex' : (this.ended ? 'flex' : 'none');
    this.cover.style.background = m === 'white' ? '#fff' : '#000';
    if (m) this.cover.textContent = '';
    this.emitState();
  }
  /** keep = select it even when it is the current tool (menus), else a second press goes back to the arrow */
  setTool(tool, keep = false) {
    this.tool = keep ? (tool || null) : (this.tool === tool ? null : tool);
    this.laser.style.display = 'none';
    this.trail?.clear();
    this.applyPointer();
    this.toolbar?.paint();
    this.emitState();
  }
  /** Cursor for the tool, or the pointer shape / Arrow Options (automatic / visible / hidden). */
  applyPointer() {
    const t = this.tool;
    this.host.style.cursor = t === 'pen' || t === 'highlighter' ? 'crosshair' : t === 'laser' ? 'none' : t === 'eraser' ? 'cell' : this.opts.pointer === 'hidden' ? 'none' : pointerCursor(this.opts.pointerShape);
  }
  styleLaser() {
    const c = this.opts.laserColor, z = this.opts.laserSize || 16;
    this.laser.style.cssText = `position:absolute;width:${z}px;height:${z}px;margin:${-z / 2}px 0 0 ${-z / 2}px;border-radius:50%;background:${c};box-shadow:0 0 ${Math.round(z * 0.8)}px ${Math.round(z / 3)}px ${c}aa;z-index:9;display:none;pointer-events:none`;
  }
  /** Change an ink / pointer option during the show; 'prefs' lets the app remember it. */
  setInkOption(k, v) {
    this.opts[k] = v;
    if (k === 'laserColor' || k === 'laserSize') this.styleLaser();
    const map = { highlighterColor: 'hlColor' };
    this.emit('prefs', { [map[k] || k]: v });
    this.toolbar?.paint();
    this.emitState();
  }
  setPenColor(c) { this.setInkOption('penColor', c); if (this.tool !== 'pen') this.setTool('pen', true); }
  setHighlighterColor(c) { this.setInkOption('highlighterColor', c); if (this.tool !== 'highlighter') this.setTool('highlighter', true); }
  /** A finished stroke from the presenter view (slide px). */
  addStroke(stroke) { if (!stroke?.pts?.length) return; const list = this.ink.get(this.slide.id) || []; list.push(stroke); this.ink.set(this.slide.id, list); this.drawInk(); this.emit('ink', { slide: this.slide.id, strokes: list }); }
  /** Stroke eraser at a slide point (presenter view). */
  eraseAt(p, r = 20, prev = null) { const list = this.ink.get(this.slide.id) || []; const n = list.length; for (let i = list.length - 1; i >= 0; i--) if (strokeNear(list[i], prev || p, p, r)) list.splice(i, 1); if (list.length !== n) { this.drawInk(); this.emit('ink', { slide: this.slide.id, strokes: list }); } }
  clearInk() { this.ink.delete(this.slide.id); this.drawInk(); this.emit('ink', { slide: this.slide.id, strokes: [] }); }
  toggleInk(v = !this.inkVisible) { this.inkVisible = v; this.drawInk(); this.emitState(); }

  armAuto() {
    clearTimeout(this.autoTimer);
    const after = this.opts.useTimings === false ? null : this.slide.transition?.advance?.after;
    const lastStep = this.step + 1 >= this.steps.length;
    if (this.opts.autoplay) { if (!lastStep) this.autoTimer = setTimeout(() => this.next(), 450); return; }
    if (after != null && !this.opts.rehearse) {
      const elapsed = (performance.now() - this.slideStart) / 1000;
      this.autoTimer = setTimeout(() => this.next(), Math.max(0, after - (lastStep ? elapsed : 0)) * 1000 + (lastStep ? 0 : 300));
    } else if (this.opts.kiosk && !this.opts.rehearse) this.autoTimer = setTimeout(() => this.next(), 5000);
  }
  /** Kiosk: back to the first slide after `kioskIdle` seconds (5 min) without input. */
  armIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => { if (!this.opts.kiosk) return; this.ended = false; this.cover.style.display = 'none'; this.enter(this.order[0], { transition: false }); this.armIdle(); }, (this.opts.kioskIdle || 300) * 1000);
  }

  startMedia(layer) {
    if (this.opts.noNarration) for (const v of layer.querySelectorAll('audio[data-narration="1"], video[data-narration="1"]')) v.muted = true;
    (this.media ||= new ShowMedia(this)).enter(layer, this.slide);
  }

  emitState() {
    this.emit('state', { index: this.index, slideId: this.slide?.id, step: this.step, steps: this.steps.length, ended: this.ended, mode: this.mode, tool: this.tool, elapsed: (performance.now() - this.started) / 1000, zoom: this.zoomK, inkVisible: this.inkVisible, subtitles: !!this.subs?.on, order: this.order, navigator: !!this.navigatorEl, penColor: this.opts.penColor, highlighterColor: this.opts.highlighterColor, penWidth: this.opts.penWidth, hlWidth: this.opts.hlWidth, hlOpacity: this.opts.hlOpacity, laserColor: this.opts.laserColor });
    if (this.navCount) this.navCount.textContent = `${this.order.indexOf(this.index) + 1} / ${this.order.length}`;
  }

  /** Follow another show's state (Present Online viewers, the presenter's mirror). */
  async follow(s) {
    // a newer state while catching up: hurry the running animations (a hidden viewer tab barely animates)
    if (!s || this._following) { this._pendingFollow = s; if (s) this.finishBusy(); return; }
    this._following = true;
    try {
      if (s.index !== this.index && this.doc.slides[s.index]) await this.enter(s.index, { transition: !document.hidden });
      if (s.step < this.step) await this.enter(s.index, { transition: false });
      while (this.step < s.step && this.step + 1 < this.steps.length) { await this.runStep(this.step + 1); }
      if ((s.mode || null) !== this.mode) this.setMode(s.mode || null);
      if (s.ended && !this.ended) this.end();
      if (s.zoom) this.zoomTo({ k: s.zoom, x: (s.zoomAt?.x ?? 0.5), y: (s.zoomAt?.y ?? 0.5) });
    } finally {
      this._following = false;
      const p = this._pendingFollow; this._pendingFollow = null;
      if (p) this.follow(p);
    }
  }

  // ── input ──
  bindInput() {
    const h = this.host;
    this._key = (e) => this.onKey(e);
    window.addEventListener('keydown', this._key);
    h.addEventListener('pointerdown', (e) => this.onDown(e));
    h.addEventListener('pointermove', (e) => this.onMove(e));
    h.addEventListener('contextmenu', (e) => { e.preventDefault(); this.emit('menu', e); });
    h.addEventListener('wheel', (e) => {
      if (e.ctrlKey) { e.preventDefault(); this.zoomBy(e.deltaY < 0 ? 1.25 : 0.8, e); return; }
      if (this.navigatorEl || e.target.closest?.('.show-overlay')) return;
      if (this.opts.linksOnly) return;   // package designfile: Links Only
      if (e.deltaY > 0) this.next(); else this.prev();
    }, { passive: false });
    let hideT = null;
    h.addEventListener('mousemove', () => { if (this.tool) return; h.style.cursor = this.opts.pointer === 'hidden' ? 'none' : pointerCursor(this.opts.pointerShape); clearTimeout(hideT); if (this.opts.pointer === 'visible') return; hideT = setTimeout(() => { if (!this.tool && !this.opts.windowed) h.style.cursor = 'none'; }, 2500); });   // pointer: package designfile (Arrow Options)
  }
  bindHover(layer) {
    // Action Settings › Mouse Over, and the hand cursor over clickable objects
    for (const node of layer.querySelectorAll('.slide-layer .el[data-id]')) {
      const el = this.findEl(node.dataset.id);
      if (!el) continue;
      const clickable = (el.actions?.click?.kind && el.actions.click.kind !== 'none') || el.link || el.type === 'zoom' || this.triggers.has(`click:${el.id}`);
      if (clickable) node.style.cursor = 'pointer';
      const hv = el.actions?.hover;
      if (hv && ((hv.kind && hv.kind !== 'none') || hv.sound || hv.highlight)) node.addEventListener('pointerenter', () => { if (!this.tool) this.runAction(hv, el, node); });
    }
    bindShowLayer(this, layer);   // package extras: online video players, followed hyperlinks
    bindAddins(this, layer);   // package online: timers run, polls update live
  }
  destroy() {
    this.media?.destroy();
    window.removeEventListener('keydown', this._key);
    clearTimeout(this.autoTimer); clearTimeout(this.idleTimer);
    this._ro?.disconnect();
    stopSounds();
    this.subs?.stop();
    this.layer?._stopDyn?.();
    for (const v of this.host.querySelectorAll('video, audio')) { try { v.pause(); } catch { /* */ } }
    this.host.innerHTML = '';
  }
  onKey(e) {
    if (e.defaultPrevented) return;
    if (this.opts.kiosk) this.armIdle();
    const k = e.key;
    if (this.helpEl && k !== 'F1' && k !== '?') { this.toggleHelp(false); if (k === 'Escape') { e.preventDefault(); return; } }
    if (/^\d$/.test(k) && !e.ctrlKey) { this.typed += k; this.gotoBox.textContent = this.typed; this.gotoBox.style.display = 'block'; return; }
    if (k === 'Enter' && this.typed) { const n = Number(this.typed) - 1; this.typed = ''; this.gotoBox.style.display = 'none'; this.goto(n); return; }
    if (this.typed && k !== 'Backspace') { this.typed = ''; this.gotoBox.style.display = 'none'; }
    if (this.navigatorEl) { if (k === 'Escape' || k === 'g' || k === 'G' || k === '-') { e.preventDefault(); this.toggleNavigator(false); } return; }
    if ((this.opts.kiosk || this.opts.linksOnly) && k !== 'Escape') return;   // linksOnly: package designfile
    if (e.ctrlKey || e.metaKey) {
      const lk = k.toLowerCase();
      const m = { p: 'pen', i: 'highlighter', e: 'eraser', l: 'laser' }[lk];
      if (m) { e.preventDefault(); this.setTool(m); return; }
      if (lk === 'a') { e.preventDefault(); if (this.tool) this.setTool(this.tool); return; }
      if (lk === 'm') { e.preventDefault(); this.toggleInk(); return; }
      if (k === '=' || k === '+') { e.preventDefault(); this.zoomBy(1.5); return; }
      if (k === '-') { e.preventDefault(); this.zoomBy(1 / 1.5); return; }
      return;
    }
    switch (k) {
      case 'ArrowRight': case 'ArrowDown': case 'PageDown': case ' ': case 'Enter': case 'n': case 'N': e.preventDefault(); this.next(); break;
      case 'ArrowLeft': case 'ArrowUp': case 'PageUp': case 'Backspace': case 'p': case 'P': e.preventDefault(); this.prev(); break;
      case 'Home': this.goto(this.order[0]); break;
      case 'End': this.goto(this.order.at(-1)); break;
      case 'b': case 'B': case '.': this.setMode(this.mode === 'black' ? null : 'black'); break;
      case 'w': case 'W': case ',': this.setMode(this.mode === 'white' ? null : 'white'); break;
      case 'l': case 'L': this.setTool('laser'); break;
      case 'e': case 'E': this.clearInk(); break;
      case 'd': case 'D': this.setTool('pen'); break;
      case 'i': case 'I': this.setTool('highlighter'); break;
      case 'g': case 'G': this.toggleNavigator(true); break;
      case '-': case '_': if (this.zoomK > 1) this.zoomBy(1 / 1.5); else this.toggleNavigator(true); break;
      case '+': case '=': this.zoomBy(1.5); break;
      case 'h': case 'H': { const nx = this.index + 1; if (this.doc.slides[nx]?.hidden) this.goto(nx); else this.next(); break; }
      case 'j': case 'J': this.toggleSubtitles(); break;
      case 'F1': case '?': e.preventDefault(); this.toggleHelp(); break;
      case 'Escape':
        e.preventDefault();
        if (this.zoomK > 1) this.zoomBy(0);
        else if (this.tool) this.setTool(this.tool);
        else this.emit('exit');
        break;
      default: break;
    }
  }
  toSlide(e) {
    const r = this.stage.getBoundingClientRect();
    const k = r.width / this.doc.size.w || 1;
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
  }
  /** Magnifier: zoom by factor f around the pointer (or the last pointer position); f = 0 resets. */
  zoomBy(f, e) {
    const S = this.doc.size;
    const nk = f === 0 ? 1 : Math.min(6, Math.max(1, this.zoomK * f));
    if (nk <= 1.001) { this.zoomK = 1; this.zoomAt = { x: 0, y: 0 }; this.applyZoom(); this.emitState(); return; }
    if (this.zoomK === 1) {
      const p = e && e.clientX != null ? this.toSlide(e) : (this.lastPointer || { x: S.w / 2, y: S.h / 2 });
      this.zoomAt = { x: Math.max(0, Math.min(S.w, p.x)), y: Math.max(0, Math.min(S.h, p.y)) };
    }
    this.zoomK = nk;
    this.applyZoom();
    this.emitState();
  }
  /** Zoom from the presenter view: { k, x, y } with x / y fractions of the slide. */
  zoomTo(p) {
    this.zoomK = Math.max(1, p?.k || 1);
    this.zoomAt = this.zoomK > 1 ? { x: (p?.x ?? 0.5) * this.doc.size.w, y: (p?.y ?? 0.5) * this.doc.size.h } : { x: 0, y: 0 };
    this.applyZoom();
    this.emitState();
  }
  onDown(e) {
    if (e.button !== 0) return;
    if (this.host.querySelector('.show-tool-menu') && !e.target.closest?.('.show-tool-menu')) return;   // a click outside the tools menu only closes it
    if (this.opts.kiosk) this.armIdle();
    if (e.target.closest?.('.show-navbar, .show-overlay')) return;
    if (this.tool === 'pen' || this.tool === 'eraser' || this.tool === 'highlighter') { this.startInk(e); return; }
    if (this.tool === 'laser') return;
    if (this.zoomK > 1) { this.startPan(e); return; }
    const node = e.target.closest?.('.el[data-id]');
    if (node && !this.ended) {
      const chain = [];
      for (let n = node; n; n = n.parentElement?.closest?.('.el[data-id]')) chain.push(n);
      const runLink = e.target.closest?.('a.tl');
      if (runLink) {   // package extras: link objects (slides, custom shows, files …), followed colour
        let lo = null;
        try { lo = runLink.dataset.link ? JSON.parse(runLink.dataset.link) : null; } catch { /* */ }
        markVisited(this, runLink.dataset.href, this.host);
        if (lo && lo.kind && lo.kind !== 'url') this.followLink(lo); else this.emit('link', { kind: 'url', url: runLink.dataset.href });
        return;
      }
      for (const n of chain) {
        const el = this.findEl(n.dataset.id);
        if (!el) continue;
        if (this.fireTrigger(`click:${el.id}`)) return;
        if (el.type === 'zoom') { this.zoomInto(el); return; }
        const act = el.actions?.click;
        if (act && act.kind && act.kind !== 'none') { this.runAction(act, el, n); return; }
        if (act && (act.sound || act.highlight)) this.runAction(act, el, n);
        if (el.link) { markVisited(this, el.link, this.host); this.followLink(el.link); return; }
      }
      if (e.target.closest('video, audio, .media-bar')) return;
    }
    if (this.opts.kiosk || this.opts.linksOnly) return;   // linksOnly: package designfile
    if (this.slide.transition?.advance?.onClick === false && this.step + 1 >= this.steps.length) return;
    this.next();
  }
  startPan(e) {
    const p0 = { x: e.clientX, y: e.clientY }, z0 = { ...this.zoomAt };
    const k = this.base.k * (this.zoomK - 1) || 1;
    const mv = (ev) => { this.zoomAt = { x: Math.max(0, Math.min(this.doc.size.w, z0.x - (ev.clientX - p0.x) / k)), y: Math.max(0, Math.min(this.doc.size.h, z0.y - (ev.clientY - p0.y) / k)) }; this.applyZoom(); };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); this.emitState(); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  }
  /** Action Settings: mouse click / mouse over. */
  runAction(act, el, node) {
    if (!act) return;
    if (act.highlight && node) node.animate([{ filter: 'brightness(1)' }, { filter: 'brightness(1.5) drop-shadow(0 0 10px #fff)', offset: 0.3 }, { filter: 'brightness(1)' }], { duration: 450 });
    if (act.sound) playSound(act.sound, this.mediaUrl);
    this.followLink(act);
  }
  followLink(l) {
    if (!l || !l.kind) return;
    switch (l.kind) {
      case 'url': this.emit('link', { kind: 'url', url: l.url }); break;
      case 'file': case 'program': this.emit('link', { kind: l.kind, path: l.path, url: l.path }); break;
      case 'slide': { const i = this.doc.slides.findIndex((s) => s.id === l.slide); if (i >= 0) this.goto(i); break; }
      case 'next': this.next(); break;
      case 'prev': this.prev(); break;
      case 'first': this.goto(this.order[0]); break;
      case 'last': this.goto(this.order.at(-1)); break;
      case 'lastViewed': { const i = this.history.pop(); if (i != null) this.enter(i, { built: true }).then(() => { this.history.pop(); }); break; }
      case 'customShow': this.playCustomShow(l.show, l.returnAfter !== false); break;
      case 'end': this.emit('exit'); break;
      case 'macro': this.emit('link', { kind: 'macro', macro: l.macro }); break;   // package macros: Action Settings › Run macro
      default: break;
    }
  }
  onMove(e) {
    this.lastPointer = this.toSlide(e);
    if (this.tool === 'laser') {
      const r = this.host.getBoundingClientRect();
      this.laser.style.display = 'block';
      this.laser.style.left = `${e.clientX - r.left}px`; this.laser.style.top = `${e.clientY - r.top}px`;
      if (this.opts.laserTrail !== false) this.trail.add(e.clientX - r.left, e.clientY - r.top, this.opts.laserColor, this.opts.laserSize || 16);
      this.emit('pointer', { x: this.lastPointer.x / this.doc.size.w, y: this.lastPointer.y / this.doc.size.h });
    }
  }
  /** Laser position from the presenter view (fractions of the slide). */
  showLaser(p) {
    if (!p) { this.laser.style.display = 'none'; return; }
    const r = this.stage.getBoundingClientRect(), hr = this.host.getBoundingClientRect();
    this.laser.style.display = 'block';
    this.laser.style.left = `${r.left - hr.left + p.x * r.width}px`; this.laser.style.top = `${r.top - hr.top + p.y * r.height}px`;
  }
  startInk(e) {
    const strokes = this.ink.get(this.slide.id) || [];
    this.ink.set(this.slide.id, strokes);
    const erase = this.tool === 'eraser';
    const hl = this.tool === 'highlighter';
    const stroke = { color: hl ? this.opts.highlighterColor : this.opts.penColor, width: hl ? (this.opts.hlWidth || 18) : (this.opts.penWidth || 4), alpha: hl ? (this.opts.hlOpacity ?? 0.45) : 1, kind: hl ? 'highlighter' : 'pen', pts: [this.inkPt(e)] };   // inkPt: package draw (pressure + time)
    if (!erase) strokes.push(stroke);
    let lastP = this.toSlide(e);
    const tgt = this.host;
    try { tgt.setPointerCapture(e.pointerId); } catch { /* */ }
    const mv = (ev) => {
      const p = this.toSlide(ev);
      if (erase) { const before = strokes.length; for (let i = strokes.length - 1; i >= 0; i--) if (strokeNear(strokes[i], lastP || p, p, 20)) strokes.splice(i, 1); lastP = p; if (strokes.length !== before) this.drawInk(); return; }
      stroke.pts.push(this.inkPt(ev)); this.drawInk();
    };
    const up = () => { tgt.removeEventListener('pointermove', mv); tgt.removeEventListener('pointerup', up); this.emit('ink', { slide: this.slide.id, strokes }); };
    tgt.addEventListener('pointermove', mv);
    tgt.addEventListener('pointerup', up);
  }
  /** package draw: a show ink point with pressure and time (kept ink becomes ink objects with Replay). */
  inkPt(ev) { return { ...this.toSlide(ev), p: ev.pointerType === 'mouse' || !(ev.pressure > 0) ? 0.5 : Math.round(ev.pressure * 100) / 100, t: Math.round(ev.timeStamp || performance.now()) }; }
  setInk(slideId, strokes) { this.ink.set(slideId, strokes); this.drawInk(); }
  drawInk() {
    const g = this.inkCanvas.getContext('2d'), hg = this.hlCanvas.getContext('2d');
    g.clearRect(0, 0, this.inkCanvas.width, this.inkCanvas.height);
    hg.clearRect(0, 0, this.hlCanvas.width, this.hlCanvas.height);
    if (!this.inkVisible) return;
    for (const s of this.ink.get(this.slide?.id) || []) {
      // highlighter: one translucent chisel-tip fill per stroke on the multiply canvas; pen: on top
      const c = s.kind === 'highlighter' ? hg : g;
      c.globalAlpha = s.alpha ?? 1;
      drawShowStroke(c, s);
    }
    g.globalAlpha = 1; hg.globalAlpha = 1;
  }
  hasInk() { for (const v of this.ink.values()) if (v.length) return true; return false; }

  // ── overlays: slide navigator, keyboard help, subtitles ──
  toggleNavigator(on = !this.navigatorEl) {
    if (!on) { this.navigatorEl?.remove(); this.navigatorEl = null; this.emitState(); return; }
    if (this.navigatorEl) return;
    const L = this.opts.labels || {};
    const ov = document.createElement('div');
    ov.className = 'show-overlay show-navigator';
    ov.style.cssText = 'position:absolute;inset:0;z-index:12;background:#111e;overflow:auto;padding:28px;display:flex;flex-direction:column;gap:12px;font:14px Segoe UI,Malgun Gothic,sans-serif;color:#eee';
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;gap:12px;font-size:18px';
    head.innerHTML = `<b style="flex:1">${escapeText(L.navigator || 'All Slides')}</b>`;
    const x = document.createElement('button');
    x.type = 'button'; x.textContent = '✕'; x.title = L.close || 'Close';
    x.style.cssText = 'background:#e5484d;color:#fff;border:0;border-radius:6px;width:32px;height:28px;cursor:pointer';
    x.addEventListener('click', () => this.toggleNavigator(false));
    head.appendChild(x);
    ov.appendChild(head);
    const secs = this.doc.sections || [];
    const secAt = new Map(secs.map((s) => [this.doc.slides.findIndex((x2) => x2.id === s.start), s.name]));
    let grid = null;
    const tw = 220, th = Math.round(tw * this.doc.size.h / this.doc.size.w);
    this.doc.slides.forEach((s, i) => {
      if (!grid || secAt.has(i)) {
        if (secAt.has(i)) { const h2 = document.createElement('div'); h2.textContent = secAt.get(i); h2.style.cssText = 'font-weight:600;margin-top:8px;color:#9cc4ff'; ov.appendChild(h2); }
        grid = document.createElement('div');
        grid.style.cssText = `display:grid;grid-template-columns:repeat(auto-fill,minmax(${tw}px,1fr));gap:14px`;
        ov.appendChild(grid);
      }
      const card = document.createElement('div');
      card.className = 'nav-thumb';
      card.dataset.i = i;
      card.style.cssText = `position:relative;width:${tw}px;height:${th}px;border-radius:6px;overflow:hidden;cursor:pointer;outline:${i === this.index ? '3px solid #3b82f6' : '1px solid #444'};${s.hidden ? 'opacity:.45' : ''}`;
      const r = renderSlide(s, this.doc, { mode: 'thumb', mediaUrl: this.mediaUrl });
      r.style.cssText += `;position:absolute;left:0;top:0;transform-origin:0 0;transform:scale(${tw / this.doc.size.w})`;
      card.appendChild(r);
      const n = document.createElement('span');
      n.textContent = String(i + 1);
      n.style.cssText = 'position:absolute;left:4px;bottom:4px;background:#000a;color:#fff;border-radius:4px;padding:0 6px;font-size:12px';
      card.appendChild(n);
      card.addEventListener('click', (ev) => { ev.stopPropagation(); this.toggleNavigator(false); this.goto(i); });
      grid.appendChild(card);
    });
    ov.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    ov.addEventListener('wheel', (ev) => ev.stopPropagation());
    this.host.appendChild(ov);
    this.navigatorEl = ov;
    this.emitState();
  }
  toggleHelp(on = !this.helpEl) {
    if (!on) { this.helpEl?.remove(); this.helpEl = null; return; }
    if (this.helpEl) return;
    const L = this.opts.labels?.keys || {};
    const ov = document.createElement('div');
    ov.className = 'show-overlay show-help';
    ov.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:13;background:#1e2227f2;color:#eee;border:1px solid #444;border-radius:12px;padding:18px 24px;font:14px Segoe UI,Malgun Gothic,sans-serif;max-height:86%;overflow:auto;min-width:440px';
    ov.innerHTML = `<div style="display:flex;align-items:center;margin-bottom:10px"><b style="flex:1;font-size:17px">${escapeText(this.opts.labels?.help || 'Keyboard Shortcuts')}</b><button type="button" class="help-x" style="background:#e5484d;color:#fff;border:0;border-radius:6px;width:30px;height:26px;cursor:pointer">✕</button></div>`
      + `<table style="border-collapse:collapse">${HELP_KEYS.map(([keys, id]) => `<tr><td style="padding:3px 18px 3px 0;color:#9cc4ff;white-space:nowrap">${escapeText(keys)}</td><td style="padding:3px 0">${escapeText(L[id] || id)}</td></tr>`).join('')}</table>`;
    ov.querySelector('.help-x').addEventListener('click', () => this.toggleHelp(false));
    ov.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    this.host.appendChild(ov);
    this.helpEl = ov;
  }
  async toggleSubtitles(on) {
    const { Subtitles } = await import('./subtitles.js');
    this.subs ||= new Subtitles(this, this.opts.subtitles || {});
    const want = on ?? !this.subs.on;
    if (want) this.subs.start(); else this.subs.stop();
    this.emitState();
  }
  setSubtitleLayout(pos) { this.subLayout = pos; this.fit(); }
}

/** Does a stroke pass within r of the segment a→b (a fast eraser sweep skips no stroke)? */
function strokeNear(s, a, b, r) {
  const lim = r + (s.width || 4) / 2, dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
  return s.pts.some((q) => { const k = L ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / L)) : 0; return Math.hypot(q.x - (a.x + dx * k), q.y - (a.y + dy * k)) < lim; });
}

function escapeText(s) { return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

/** Chart parts of a chart animation (unit index → CSS selector, or 'bg' for the background). */
export function chartUnits(a, el) {
  const { nS, nC, pie } = chartPartCounts(el.chart);   // package charts: visible series / categories of every chart type
  const out = [];
  if (a.chartBackground !== false) out.push('bg');
  if (pie) { for (let c = 0; c < nC; c++) out.push(`[data-c="${c}"]`); return out; }
  const cell = (s, c) => `[data-s="${s}"][data-c="${c}"]${c === 0 ? `, [data-s="${s}"]:not([data-c])` : ''}`;
  if (a.chartBy === 'series') for (let s = 0; s < nS; s++) out.push(`[data-s="${s}"]`);
  else if (a.chartBy === 'category') for (let c = 0; c < nC; c++) out.push(`[data-c="${c}"]`);
  else if (a.chartBy === 'seriesElement') { for (let s = 0; s < nS; s++) for (let c = 0; c < nC; c++) out.push(cell(s, c)); }
  else if (a.chartBy === 'categoryElement') { for (let c = 0; c < nC; c++) for (let s = 0; s < nS; s++) out.push(cell(s, c)); }
  return out;
}
function shapeParts(node) { return node ? [...node.querySelectorAll(':scope > svg.el-svg, :scope > .el-bg, :scope > .el-anim > svg.el-svg, :scope > .el-anim > .el-bg, :scope > .el-fx > svg.el-svg, :scope > .el-fx > .el-bg')] : []; }
function applyDim(node, color) {
  for (const s of node.querySelectorAll('.el-text span, .tw-word, .tw-letter, span')) s.style.color = color;
  for (const p of node.querySelectorAll('svg.el-svg path:not(.line-hit)')) { const f = p.getAttribute('fill'); if (f && f !== 'none' && !f.startsWith('url(')) p.style.fill = color; }
  if (node.classList?.contains('tp')) node.style.color = color;
}

function wrapInner(node) {
  // the element box carries rotation / flip; animating it would replace them, so a child does
  let inner = node.querySelector(':scope > .el-anim');
  if (!inner) {
    inner = document.createElement('div');
    inner.className = 'el-anim';
    inner.style.cssText = 'position:absolute;inset:0;';
    while (node.firstChild) inner.appendChild(node.firstChild);
    node.appendChild(inner);
  }
  return inner;
}

export { formatTime };

// ── Transform (morph) helpers ──
/** The look of a text's runs and paragraphs, without the words. */
function runLook(tb) {
  return JSON.stringify((tb.paragraphs || []).map((p) => { const { runs, ...pp } = p; return [pp, (runs || []).map(({ text: _t, ...r }) => r)]; }));
}
const PLAIN = /^(#[0-9a-f]{3,8}|rgba?([^)]*)|[a-z]+)$/i;
/** The drawn paths of an object's own picture (fill, outline), in order. */
const paintPaths = (n) => [...n.querySelectorAll(':scope > svg.el-svg path:not(.line-hit), :scope > .el-fx > svg.el-svg path:not(.line-hit)')];
/** Fill and line colours and the line width move from the old object's to the new one's
 *  (the new picture is shown, painted with the old values at first). Gradients and pictures jump. */
function blendPaint(oldNode, node, dur, ease) {
  const a = paintPaths(oldNode), b = paintPaths(node), out = [];
  if (!a.length || a.length !== b.length) return out;
  b.forEach((p, i) => {
    const from = {}, to = {};
    for (const k of ['fill', 'stroke']) {
      const x = a[i].getAttribute(k), y = p.getAttribute(k);
      if (x && y && x !== y && PLAIN.test(x) && PLAIN.test(y) && x !== 'none' && y !== 'none') { from[k] = x; to[k] = y; }
    }
    const wx = parseFloat(a[i].getAttribute('stroke-width')), wy = parseFloat(p.getAttribute('stroke-width'));
    if (Number.isFinite(wx) && Number.isFinite(wy) && wx !== wy) { from.strokeWidth = `${wx}px`; to.strokeWidth = `${wy}px`; }
    if (Object.keys(from).length) out.push(p.animate([from, to], { duration: dur, easing: ease, fill: 'both' }));
  });
  return out;
}
