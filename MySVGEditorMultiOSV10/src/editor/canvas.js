// The canvas: the document's live <svg> on a page in a scrolling desk, with rulers, a grid, guides,
// the selection's handles, the hover outline, snapping and whatever the current tool draws while it
// works. Zoom (wheel with Ctrl, the zoom tool, commands) and pan (wheel, middle button, Space, the
// hand tool). Pointer input goes to the current tool (tools.js); the app hears about changes.
import { apply, invert, fromDom, rectFromPoints, unionRect, rectCenter, IDENTITY } from './geom.js';
import { docSize, isGraphic, isLayer, effectivelyLocked, effectivelyHidden, guidesOf, setGuides, pageColor, uniqueId, selectableChildren } from './svgdoc.js';
import { docBounds, docMatrix, boundsOf, shapeSegments } from './ops.js';
import { transformSegments, serialize, toNodes } from './pathdata.js';

const RULER = 20;
// The pointer's place on the rulers.
export const POINTER_RED = '#e5252a';
const HANDLE = 8;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const n2 = (v) => (Math.round(v * 100) / 100).toString();

export class Canvas {
  constructor(host, hooks) {
    this.host = host;
    this.hooks = hooks;
    this.doc = null;
    this.tool = null;
    this.hover = null;
    this.space = false;
    this.pointer = null; // last pointer in doc coordinates
    this.snapMarks = [];
    this.handleMode = 'scale'; // 'scale' | 'rotate' (a second click on the selection switches)
    host.classList.add('canvas-host');
    host.innerHTML = `
      <div class="ruler-corner" title=""></div>
      <canvas class="ruler ruler-top"></canvas>
      <canvas class="ruler ruler-left"></canvas>
      <div class="canvas-viewport" tabindex="0">
        <div class="canvas-page"></div>
        <div class="doc-holder"></div>
        <svg class="canvas-overlay" xmlns="http://www.w3.org/2000/svg"></svg>
        <div class="canvas-scroll canvas-scroll-h" data-axis="x"><div class="canvas-scroll-thumb"></div></div>
        <div class="canvas-scroll canvas-scroll-v" data-axis="y"><div class="canvas-scroll-thumb"></div></div>
      </div>`;
    this.scrollBars = { x: host.querySelector('.canvas-scroll-h'), y: host.querySelector('.canvas-scroll-v') };
    this.viewport = host.querySelector('.canvas-viewport');
    this.page = host.querySelector('.canvas-page');
    this.holder = host.querySelector('.doc-holder');
    this.overlay = host.querySelector('.canvas-overlay');
    this.rulerTop = host.querySelector('.ruler-top');
    this.rulerLeft = host.querySelector('.ruler-left');
    this.corner = host.querySelector('.ruler-corner');
    this.wire();
    this.wireScrollBars();
    this.resizeObserver = new ResizeObserver(() => this.layout());
    this.resizeObserver.observe(this.viewport);
  }

  get settings() { return this.hooks.settings(); }
  get svg() { return this.doc?.svg ?? null; }
  get view() { return this.doc.view; }
  get selection() { return this.doc?.selection ?? []; }

  /** Screen pixels per document user unit. */
  get scale() { return this.view.zoom * (this.size?.userUnit ?? 1); }

  // ───────────────────────── document

  setDoc(doc) {
    this.cancelTool();
    this.doc = doc;
    this.holder.replaceChildren();
    this.hover = null;
    if (!doc) { this.overlay.innerHTML = ''; return; }
    this.holder.appendChild(doc.svg);
    this.refreshSize();
    if (!doc.view.placed) { doc.view.placed = true; requestAnimationFrame(() => { this.fitPage(); }); }
    this.layout();
  }

  /** After a size change or a re-parse (undo): the page and the guides are read again. */
  refreshSize() {
    if (!this.svg) return;
    this.size = docSize(this.svg);
    this.guides = guidesOf(this.svg);
  }

  /** The svg element was replaced (undo, source edit). */
  replaceSvg(svg) {
    this.doc.svg = svg;
    this.holder.replaceChildren(svg);
    this.refreshSize();
    this.layout();
  }

  // ───────────────────────── coordinates

  /** Doc user units → viewport pixels. */
  toView(p) {
    const vb = this.size.viewBox;
    const s = this.scale;
    return { x: this.view.x + (p.x - vb.x) * s, y: this.view.y + (p.y - vb.y) * s };
  }

  /** Viewport pixels → doc user units. */
  fromView(p) {
    const vb = this.size.viewBox;
    const s = this.scale;
    return { x: (p.x - this.view.x) / s + vb.x, y: (p.y - this.view.y) / s + vb.y };
  }

  /** A pointer event's position in viewport pixels. */
  eventView(e) {
    const r = this.viewport.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  eventDoc(e) { return this.fromView(this.eventView(e)); }

  /** Element user space → viewport pixels. */
  elementToView(el) {
    const vb = this.size.viewBox;
    const s = this.scale;
    const m = docMatrix(el, this.svg);
    // view = T(view.x, view.y) · S(s) · T(-vb.x, -vb.y) · m
    return { a: s * m.a, b: s * m.b, c: s * m.c, d: s * m.d, e: s * (m.e - vb.x) + this.view.x, f: s * (m.f - vb.y) + this.view.y };
  }

  rectToView(r) {
    const p = this.toView({ x: r.x, y: r.y });
    return { x: p.x, y: p.y, width: r.width * this.scale, height: r.height * this.scale };
  }

  // ───────────────────────── zoom and pan

  layout() {
    if (!this.doc) { this.drawRulers(); return; }
    const vb = this.size.viewBox;
    const s = this.scale;
    const w = vb.width * s;
    const h = vb.height * s;
    Object.assign(this.holder.style, { left: `${this.view.x}px`, top: `${this.view.y}px`, width: `${w}px`, height: `${h}px` });
    Object.assign(this.page.style, { left: `${this.view.x}px`, top: `${this.view.y}px`, width: `${w}px`, height: `${h}px` });
    // The page colour is only an editor hint (nothing of it is in the drawing, and exports are
    // transparent by default), so the faint checker always shows under it: what is not drawn is transparent.
    const color = pageColor(this.svg);
    this.page.classList.toggle('transparent', !color);
    this.page.style.setProperty('--page-color', color || '#ffffff');
    this.page.hidden = !this.settings.showPage;
    this.viewport.classList.toggle('outline-mode', Boolean(this.settings.outlineMode));
    this.viewport.classList.toggle('pixel-mode', this.view.zoom >= 8);
    this.drawRulers();
    this.updateScrollBars();
    this.renderOverlay();
    this.hooks.onView?.();
  }

  // ───────────────────────── scroll bars

  /** The scrollable span on one axis, in viewport pixels: the page plus almost a view's worth around it
   *  (so every edge can be brought to the middle), and never less than what is in view now. */
  scrollRange(axis) {
    const size = axis === 'x' ? this.viewport.clientWidth : this.viewport.clientHeight;
    const vb = this.size.viewBox;
    const start = axis === 'x' ? this.view.x : this.view.y;
    const length = (axis === 'x' ? vb.width : vb.height) * this.scale;
    const margin = Math.max(0, size - Math.min(80, size / 4));
    return { size, lo: Math.min(start - margin, 0), hi: Math.max(start + length + margin, size) };
  }

  updateScrollBars() {
    for (const axis of ['x', 'y']) {
      const bar = this.scrollBars[axis];
      bar.hidden = !this.doc;
      if (!this.doc) continue;
      const { size, lo, hi } = this.scrollRange(axis);
      const track = axis === 'x' ? bar.clientWidth : bar.clientHeight;
      const span = hi - lo;
      const thumbLen = Math.max(24, (size / span) * track);
      const pos = ((0 - lo) / span) * (track - thumbLen) / Math.max(1e-6, 1 - size / span);
      const thumb = bar.firstElementChild;
      const at = Number.isFinite(pos) ? Math.max(0, Math.min(track - thumbLen, pos)) : 0;
      if (axis === 'x') Object.assign(thumb.style, { left: `${at}px`, width: `${thumbLen}px`, top: '', height: '' });
      else Object.assign(thumb.style, { top: `${at}px`, height: `${thumbLen}px`, left: '', width: '' });
    }
  }

  /** Thumb drags scroll the view; a press on the track pages towards the pointer (and repeats while held). */
  wireScrollBars() {
    for (const axis of ['x', 'y']) {
      const bar = this.scrollBars[axis];
      const thumb = bar.firstElementChild;
      const coord = (e) => (axis === 'x' ? e.clientX : e.clientY);
      bar.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (!this.doc || e.button !== 0) return;
        const { size, lo, hi } = this.scrollRange(axis);
        const track = axis === 'x' ? bar.clientWidth : bar.clientHeight;
        const thumbLen = axis === 'x' ? thumb.offsetWidth : thumb.offsetHeight;
        // Pixels of view per pixel of thumb travel.
        const ratio = (hi - lo - size) / Math.max(1, track - thumbLen);
        bar.setPointerCapture(e.pointerId);
        if (e.target === thumb) {
          const start = { c: coord(e), v: axis === 'x' ? this.view.x : this.view.y };
          thumb.classList.add('dragging');
          const move = (ev) => {
            const v = start.v - (coord(ev) - start.c) * ratio;
            if (axis === 'x') this.view.x = v; else this.view.y = v;
            this.layout();
          };
          const up = () => { thumb.classList.remove('dragging'); bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); bar.removeEventListener('pointercancel', up); };
          bar.addEventListener('pointermove', move);
          bar.addEventListener('pointerup', up);
          bar.addEventListener('pointercancel', up);
          return;
        }
        // Track: a page (90 % of the view) per step towards the pointer.
        let target = coord(e);
        const step = () => {
          const r = thumb.getBoundingClientRect();
          const [a, b] = axis === 'x' ? [r.left, r.right] : [r.top, r.bottom];
          if (target >= a && target <= b) return false;
          const d = (target < a ? 1 : -1) * size * 0.9;
          if (axis === 'x') this.panBy(d, 0); else this.panBy(0, d);
          return true;
        };
        step();
        let timer = setTimeout(function repeat() { if (step()) timer = setTimeout(repeat, 60); }, 350);
        const move = (ev) => { target = coord(ev); };
        const up = () => { clearTimeout(timer); bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); bar.removeEventListener('pointercancel', up); };
        bar.addEventListener('pointermove', move);
        bar.addEventListener('pointerup', up);
        bar.addEventListener('pointercancel', up);
      });
      // The canvas's own move/hover handling should not run over the bars.
      bar.addEventListener('pointermove', (e) => e.stopPropagation());
      bar.addEventListener('dblclick', (e) => e.stopPropagation());
      bar.addEventListener('contextmenu', (e) => { e.stopPropagation(); e.preventDefault(); });
    }
  }

  setZoom(zoom, at) {
    const z = Math.max(0.01, Math.min(256, zoom));
    const r = this.viewport.getBoundingClientRect();
    const point = at ?? { x: r.width / 2, y: r.height / 2 };
    const docPoint = this.fromView(point);
    this.view.zoom = z;
    const after = this.toView(docPoint);
    this.view.x += point.x - after.x;
    this.view.y += point.y - after.y;
    this.layout();
  }

  zoomBy(factor, at) { this.setZoom(this.view.zoom * factor, at); }

  /** Zoom and pan so a doc rectangle fills the view (with a margin). */
  fitRect(rect, margin = 32) {
    if (!rect || !this.doc) return;
    const r = this.viewport.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const unit = this.size.userUnit;
    const zoom = Math.max(0.01, Math.min(64, Math.min((r.width - margin * 2) / (w * unit), (r.height - margin * 2) / (h * unit))));
    this.view.zoom = zoom;
    const s = this.scale;
    const vb = this.size.viewBox;
    this.view.x = (r.width - w * s) / 2 - (rect.x - vb.x) * s;
    this.view.y = (r.height - h * s) / 2 - (rect.y - vb.y) * s;
    this.layout();
  }

  fitPage() { if (this.doc) this.fitRect(this.size.viewBox); }
  fitDrawing() { this.fitRect(this.drawingBounds() ?? this.size.viewBox); }

  /** Everything drawn (all layers and the top level). */
  drawables() { return [...this.layerChildren(), ...selectableChildren(this.svg)].filter((el) => !effectivelyHidden(el, this.svg)); }
  drawingBounds() { return boundsOf(this.drawables(), this.svg, this.settings.visualBounds); }
  fitSelection() { const b = this.selectionBounds(); if (b) this.fitRect(b); }

  layerChildren() { return [...this.svg.children].filter(isLayer).flatMap((l) => [...l.children].filter(isGraphic)); }

  /** 100 %: a CSS pixel of the page is a screen pixel. */
  zoomActual() { this.setZoom(1); }

  panBy(dx, dy) { this.view.x += dx; this.view.y += dy; this.layout(); }

  // ───────────────────────── selection

  selectionBounds() { return this.doc ? boundsOf(this.selection, this.svg, this.settings.visualBounds) : null; }

  /** Sets the selection (in document order of picking); the handles start as scale handles for a new one. */
  select(els) {
    if (!this.doc) return;
    const list = [...new Set(els)].filter((el) => el?.isConnected && el !== this.svg);
    const same = list.length === this.selection.length && list.every((el, i) => el === this.selection[i]);
    this.doc.selection = list;
    if (!same) { this.handleMode = 'scale'; this.rotationCenter = null; }
    this.hooks.onSelection?.();
    this.renderOverlay();
    this.drawRulers();
  }

  /** The thing a click on `target` (an element of the drawing) selects: the child of the current context that holds it. */
  pickTarget(target, deep = false) {
    const svg = this.svg;
    if (!target || target === svg || !svg.contains(target)) return null;
    let el = target;
    // Inside <use> instances the event target is the <use> itself in modern browsers.
    while (el && el !== svg && !isGraphic(el)) el = el.parentElement;
    if (!el || el === svg) return null;
    if (effectivelyLocked(el, svg) || effectivelyHidden(el, svg)) return null;
    if (deep) return isLayer(el) ? null : el;
    const context = this.doc.context;
    const inContext = context && context !== svg && context.isConnected && context.contains(el) && context !== el;
    const container = inContext ? context : null;
    // Walk up to the child of the context (an entered group, else a layer, else the root).
    let pick = el;
    while (pick.parentElement && pick.parentElement !== svg) {
      const parent = pick.parentElement;
      if (container ? parent === container : isLayer(parent)) break;
      pick = parent;
    }
    if (isLayer(pick)) return null;
    return pick;
  }

  /**
   * Whether a click picks the element itself inside its groups: the setting "select inside groups"
   * (on by default), turned the other way while Ctrl (⌘) is held.
   */
  deepPick(modifier = false) {
    return Boolean(this.hooks.settings?.().selectInGroups ?? true) !== Boolean(modifier);
  }

  /** What draws at a viewport point (top first), as the elements a click there selects. */
  hitTest(viewPoint, { deep = false, all = false } = {}) {
    const r = this.viewport.getBoundingClientRect();
    const list = document.elementsFromPoint(r.left + viewPoint.x, r.top + viewPoint.y).filter((el) => this.svg.contains(el) && el !== this.svg);
    const out = [];
    for (const el of list) {
      const pick = this.pickTarget(el, deep);
      if (pick && !out.includes(pick)) { out.push(pick); if (!all) break; }
    }
    return all ? out : out[0] ?? null;
  }

  // ───────────────────────── snapping

  /**
   * The x and y candidates snapping can go to: grid (computed per point), guides, page edges and
   * centre, and the edges / centres of objects (not the ones being moved).
   */
  snapTargets(exclude = []) {
    const s = this.settings;
    const xs = [];
    const ys = [];
    if (s.snapGuides && s.showGuides) for (const g of this.guides) (g.axis === 'x' ? xs : ys).push({ v: g.pos, kind: 'guide' });
    if (s.snapPage) {
      const vb = this.size.viewBox;
      xs.push({ v: vb.x, kind: 'page' }, { v: vb.x + vb.width / 2, kind: 'page' }, { v: vb.x + vb.width, kind: 'page' });
      ys.push({ v: vb.y, kind: 'page' }, { v: vb.y + vb.height / 2, kind: 'page' }, { v: vb.y + vb.height, kind: 'page' });
    }
    if (s.snapObjects) {
      const skip = new Set(exclude);
      const candidates = this.drawables();
      for (const el of candidates.slice(0, 400)) {
        if ([...skip].some((x) => x === el || x.contains(el) || el.contains(x))) continue;
        if (effectivelyHidden(el, this.svg)) continue;
        const b = docBounds(el, this.svg);
        if (!b) continue;
        xs.push({ v: b.x, kind: 'object' }, { v: b.x + b.width / 2, kind: 'object' }, { v: b.x + b.width, kind: 'object' });
        ys.push({ v: b.y, kind: 'object' }, { v: b.y + b.height / 2, kind: 'object' }, { v: b.y + b.height, kind: 'object' });
      }
    }
    if (s.snapNodes) {
      for (const el of this.layerChildren().slice(0, 200)) {
        if (exclude.includes(el) || el.localName !== 'path') continue;
        const m = docMatrix(el, this.svg);
        for (const sub of toNodes(el.getAttribute('d') ?? '')) for (const node of sub.nodes.slice(0, 200)) { const p = apply(m, node); xs.push({ v: p.x, kind: 'node', y: p.y }); ys.push({ v: p.y, kind: 'node', x: p.x }); }
      }
    }
    return { xs, ys };
  }

  /** The nearest candidate within the snap distance (in screen pixels), or null. */
  nearest(value, list, tolerance) {
    let best = null;
    for (const c of list) {
      const d = Math.abs(c.v - value);
      if (d <= tolerance && (!best || d < best.d)) best = { ...c, d };
    }
    return best;
  }

  gridStep() {
    const s = this.settings;
    return Math.max(0.0001, s.gridSize);
  }

  /** Snaps a point (doc coordinates). Returns the snapped point; the marks it hit are drawn. */
  snapPoint(p, { exclude = [], targets = null } = {}) {
    this.snapMarks = [];
    if (!this.settings.snap) return p;
    const tol = this.settings.snapDistance / this.scale;
    const t = targets ?? this.snapTargets(exclude);
    let x = p.x;
    let y = p.y;
    const hx = this.nearest(p.x, t.xs, tol);
    const hy = this.nearest(p.y, t.ys, tol);
    if (hx) { x = hx.v; this.snapMarks.push({ axis: 'x', v: hx.v, kind: hx.kind }); }
    if (hy) { y = hy.v; this.snapMarks.push({ axis: 'y', v: hy.v, kind: hy.kind }); }
    if (this.settings.snapGrid && this.settings.showGrid) {
      const step = this.gridStep();
      const gx = Math.round(p.x / step) * step;
      const gy = Math.round(p.y / step) * step;
      if (!hx && Math.abs(gx - p.x) <= tol) { x = gx; this.snapMarks.push({ axis: 'x', v: gx, kind: 'grid' }); }
      if (!hy && Math.abs(gy - p.y) <= tol) { y = gy; this.snapMarks.push({ axis: 'y', v: gy, kind: 'grid' }); }
    }
    return { x, y };
  }

  /** How far to move a box (doc coordinates) so one of its edges or its centre lands on a target. */
  snapBox(box, dx, dy, targets) {
    this.snapMarks = [];
    if (!this.settings.snap || !box) return { dx, dy };
    const tol = this.settings.snapDistance / this.scale;
    const moved = { x: box.x + dx, y: box.y + dy, width: box.width, height: box.height };
    const xsOf = [moved.x, moved.x + moved.width / 2, moved.x + moved.width];
    const ysOf = [moved.y, moved.y + moved.height / 2, moved.y + moved.height];
    let bestX = null;
    let bestY = null;
    for (const v of xsOf) { const h = this.nearest(v, targets.xs, tol); if (h && (!bestX || h.d < bestX.d)) bestX = { ...h, delta: h.v - v }; }
    for (const v of ysOf) { const h = this.nearest(v, targets.ys, tol); if (h && (!bestY || h.d < bestY.d)) bestY = { ...h, delta: h.v - v }; }
    if (this.settings.snapGrid && this.settings.showGrid) {
      const step = this.gridStep();
      if (!bestX) { const g = Math.round(moved.x / step) * step; if (Math.abs(g - moved.x) <= tol) bestX = { v: g, kind: 'grid', delta: g - moved.x }; }
      if (!bestY) { const g = Math.round(moved.y / step) * step; if (Math.abs(g - moved.y) <= tol) bestY = { v: g, kind: 'grid', delta: g - moved.y }; }
    }
    if (bestX) { dx += bestX.delta; this.snapMarks.push({ axis: 'x', v: bestX.v, kind: bestX.kind }); }
    if (bestY) { dy += bestY.delta; this.snapMarks.push({ axis: 'y', v: bestY.v, kind: bestY.kind }); }
    return { dx, dy };
  }

  // ───────────────────────── guides

  addGuide(axis, pos) {
    this.guides.push({ id: uniqueId(this.svg, 'guide'), axis, pos });
    setGuides(this.svg, this.guides);
  }

  saveGuides() { setGuides(this.svg, this.guides); }

  guideAt(viewPoint) {
    if (!this.settings.showGuides) return null;
    for (const g of this.guides) {
      const p = this.toView(g.axis === 'x' ? { x: g.pos, y: 0 } : { x: 0, y: g.pos });
      if (g.axis === 'x' ? Math.abs(p.x - viewPoint.x) <= 4 : Math.abs(p.y - viewPoint.y) <= 4) return g;
    }
    return null;
  }

  // ───────────────────────── drawing the overlay

  renderOverlay() {
    if (!this.doc) { this.overlay.innerHTML = ''; return; }
    const r = this.viewport.getBoundingClientRect();
    const parts = [];
    const s = this.settings;
    if (s.showGrid) parts.push(this.gridMarkup(r));
    if (s.showGuides) {
      for (const g of this.guides) {
        const p = this.toView(g.axis === 'x' ? { x: g.pos, y: 0 } : { x: 0, y: g.pos });
        parts.push(g.axis === 'x' ? `<line class="ov-guide" x1="${n2(p.x)}" y1="0" x2="${n2(p.x)}" y2="${r.height}"/>` : `<line class="ov-guide" x1="0" y1="${n2(p.y)}" x2="${r.width}" y2="${n2(p.y)}"/>`);
      }
    }
    // The page border (also when the page colour is hidden).
    const pageR = this.rectToView(this.size.viewBox);
    if (s.showPage) parts.push(`<rect class="ov-page" x="${n2(pageR.x)}" y="${n2(pageR.y)}" width="${n2(pageR.width)}" height="${n2(pageR.height)}"/>`);
    // The entered group.
    const ctx = this.doc.context;
    if (ctx && ctx !== this.svg && ctx.isConnected && !isLayer(ctx)) {
      const b = docBounds(ctx, this.svg);
      if (b) { const v = this.rectToView(b); parts.push(`<rect class="ov-context" x="${n2(v.x - 3)}" y="${n2(v.y - 3)}" width="${n2(v.width + 6)}" height="${n2(v.height + 6)}"/>`); }
    }
    if (this.hover && !this.selection.includes(this.hover) && this.hover.isConnected) parts.push(this.outlineMarkup(this.hover, 'ov-hover'));
    const toolDraws = this.tool?.overlay?.(this) ?? '';
    if (!this.tool?.hidesSelection) parts.push(this.selectionMarkup());
    parts.push(toolDraws);
    for (const m of this.snapMarks) {
      const p = this.toView(m.axis === 'x' ? { x: m.v, y: 0 } : { x: 0, y: m.v });
      parts.push(m.axis === 'x' ? `<line class="ov-snap ${m.kind}" x1="${n2(p.x)}" y1="0" x2="${n2(p.x)}" y2="${r.height}"/>` : `<line class="ov-snap ${m.kind}" x1="0" y1="${n2(p.y)}" x2="${r.width}" y2="${n2(p.y)}"/>`);
    }
    this.overlay.innerHTML = parts.join('');
  }

  gridMarkup(r) {
    const step = this.gridStep();
    let px = step * this.scale;
    let every = 1;
    // Never denser than 6 px between lines.
    while (px * every < 6) every *= 2;
    px *= every;
    const major = Math.max(1, this.settings.gridMajor);
    const origin = this.toView({ x: 0, y: 0 });
    const ox = ((origin.x % px) + px) % px;
    const oy = ((origin.y % px) + px) % px;
    const mpx = px * major;
    const mox = ((origin.x % mpx) + mpx) % mpx;
    const moy = ((origin.y % mpx) + mpx) % mpx;
    return `<defs><pattern id="ov-grid" width="${n2(px)}" height="${n2(px)}" patternUnits="userSpaceOnUse" x="${n2(ox)}" y="${n2(oy)}"><path d="M${n2(px)} 0H0V${n2(px)}" class="ov-grid-line"/></pattern>
      <pattern id="ov-grid-major" width="${n2(mpx)}" height="${n2(mpx)}" patternUnits="userSpaceOnUse" x="${n2(mox)}" y="${n2(moy)}"><path d="M${n2(mpx)} 0H0V${n2(mpx)}" class="ov-grid-major"/></pattern></defs>
      <rect width="${r.width}" height="${r.height}" fill="url(#ov-grid)"/>${major > 1 ? `<rect width="${r.width}" height="${r.height}" fill="url(#ov-grid-major)"/>` : ''}`;
  }

  /** The outline of an element (its shape for shapes, its box for the rest). */
  outlineMarkup(el, cls) {
    const m = this.elementToView(el);
    const tag = el.localName;
    if (['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'].includes(tag)) {
      const segs = shapeSegments(el);
      if (segs?.length) return `<path class="${cls}" d="${serialize(transformSegments(segs, m), 1)}"/>`;
    }
    const b = docBounds(el, this.svg);
    if (!b) return '';
    const v = this.rectToView(b);
    return `<rect class="${cls}" x="${n2(v.x)}" y="${n2(v.y)}" width="${n2(v.width)}" height="${n2(v.height)}"/>`;
  }

  /** The selection's box and its eight scale handles (or rotate / skew handles and the centre). */
  selectionMarkup() {
    const sel = this.selection.filter((el) => el.isConnected);
    if (!sel.length) return '';
    const parts = [];
    if (sel.length > 1 || this.settings.showObjectBoxes) for (const el of sel) { const b = docBounds(el, this.svg); if (b) { const v = this.rectToView(b); parts.push(`<rect class="ov-item" x="${n2(v.x)}" y="${n2(v.y)}" width="${n2(v.width)}" height="${n2(v.height)}"/>`); } }
    const box = this.selectionBounds();
    if (!box) return parts.join('');
    const v = this.rectToView(box);
    parts.push(`<rect class="ov-selection" x="${n2(v.x)}" y="${n2(v.y)}" width="${n2(v.width)}" height="${n2(v.height)}"/>`);
    if (!this.tool?.showsHandles) return parts.join('');
    for (const h of this.handles(v)) {
      if (h.kind === 'scale') parts.push(`<rect class="ov-handle" x="${n2(h.x - HANDLE / 2)}" y="${n2(h.y - HANDLE / 2)}" width="${HANDLE}" height="${HANDLE}"/>`);
      else if (h.kind === 'rotate') parts.push(`<g class="ov-rotate" transform="translate(${n2(h.x)} ${n2(h.y)}) rotate(${h.angle})"><path d="M-6 3A7 7 0 0 1 3 -6"/><path d="M1 -9L4 -6L1 -3"/><path d="M-9 1L-6 4L-3 1"/></g>`);
      else if (h.kind === 'skew') parts.push(`<g class="ov-skew" transform="translate(${n2(h.x)} ${n2(h.y)}) rotate(${h.angle})"><path d="M-6 0H6M3 -3L6 0L3 3M-3 -3L-6 0L-3 3"/></g>`);
      else if (h.kind === 'center') parts.push(`<g class="ov-center" transform="translate(${n2(h.x)} ${n2(h.y)})"><circle r="5"/><path d="M-8 0H8M0 -8V8"/></g>`);
    }
    return parts.join('');
  }

  /** The handles of a selection box (viewport pixels): [{ kind, id, x, y, angle }]. */
  handles(v) {
    const xs = [v.x, v.x + v.width / 2, v.x + v.width];
    const ys = [v.y, v.y + v.height / 2, v.y + v.height];
    const ids = [['nw', 'n', 'ne'], ['w', null, 'e'], ['sw', 's', 'se']];
    const out = [];
    const pad = 9;
    if (this.handleMode === 'rotate') {
      const corners = { nw: [xs[0] - pad, ys[0] - pad, 0], ne: [xs[2] + pad, ys[0] - pad, 90], se: [xs[2] + pad, ys[2] + pad, 180], sw: [xs[0] - pad, ys[2] + pad, 270] };
      for (const [id, [x, y, angle]] of Object.entries(corners)) out.push({ kind: 'rotate', id, x, y, angle });
      out.push({ kind: 'skew', id: 'n', x: xs[1], y: ys[0] - pad, angle: 0 }, { kind: 'skew', id: 's', x: xs[1], y: ys[2] + pad, angle: 0 }, { kind: 'skew', id: 'w', x: xs[0] - pad, y: ys[1], angle: 90 }, { kind: 'skew', id: 'e', x: xs[2] + pad, y: ys[1], angle: 90 });
      const c = this.rotationCenter ? this.toView(this.rotationCenter) : { x: xs[1], y: ys[1] };
      out.push({ kind: 'center', id: 'center', x: c.x, y: c.y });
      return out;
    }
    for (let r = 0; r < 3; r += 1) for (let c = 0; c < 3; c += 1) if (ids[r][c]) {
      // Thin boxes keep their middle handles off the corners.
      if ((ids[r][c] === 'n' || ids[r][c] === 's') && v.width < 24) continue;
      if ((ids[r][c] === 'w' || ids[r][c] === 'e') && v.height < 24) continue;
      out.push({ kind: 'scale', id: ids[r][c], x: xs[c], y: ys[r] });
    }
    return out;
  }

  /** The handle under a viewport point. */
  handleAt(p) {
    const box = this.selection.length ? this.selectionBounds() : null;
    if (!box || !this.tool?.showsHandles) return null;
    const v = this.rectToView(box);
    for (const h of this.handles(v)) if (Math.abs(h.x - p.x) <= HANDLE && Math.abs(h.y - p.y) <= HANDLE) return h;
    return null;
  }

  // ───────────────────────── rulers

  drawRulers() {
    const show = this.settings.showRulers;
    this.host.classList.toggle('no-rulers', !show);
    if (!show) return;
    const dpr = window.devicePixelRatio || 1;
    const vr = this.viewport.getBoundingClientRect();
    const style = getComputedStyle(this.host);
    const bg = style.getPropertyValue('--ruler-bg').trim() || '#eee';
    const fg = style.getPropertyValue('--ruler-fg').trim() || '#555';
    const mark = style.getPropertyValue('--accent').trim() || '#2563eb';
    for (const [canvas, horizontal] of [[this.rulerTop, true], [this.rulerLeft, false]]) {
      const len = horizontal ? vr.width : vr.height;
      const W = horizontal ? len : RULER;
      const H = horizontal ? RULER : len;
      canvas.width = Math.max(1, Math.round(W * dpr));
      canvas.height = Math.max(1, Math.round(H * dpr));
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
      if (!this.doc) continue;
      const s = this.scale;
      // A step of 1, 2 or 5 × 10^n user units that puts labels about 80 px apart.
      const raw = 80 / s;
      const pow = 10 ** Math.floor(Math.log10(raw));
      const step = [1, 2, 5, 10].map((k) => k * pow).find((v) => v >= raw) ?? pow * 10;
      const minor = step / 10;
      const start = horizontal ? this.fromView({ x: 0, y: 0 }).x : this.fromView({ x: 0, y: 0 }).y;
      const end = horizontal ? this.fromView({ x: len, y: 0 }).x : this.fromView({ x: 0, y: len }).y;
      ctx.strokeStyle = fg;
      ctx.fillStyle = fg;
      ctx.lineWidth = 1;
      ctx.font = '9px system-ui, sans-serif';
      ctx.beginPath();
      for (let v = Math.floor(start / minor) * minor; v <= end; v += minor) {
        const pos = horizontal ? this.toView({ x: v, y: 0 }).x : this.toView({ x: 0, y: v }).y;
        const k = Math.round(v / minor);
        const size = k % 10 === 0 ? RULER : k % 5 === 0 ? 8 : 4;
        const p = Math.round(pos) + 0.5;
        if (horizontal) { ctx.moveTo(p, RULER); ctx.lineTo(p, RULER - size); } else { ctx.moveTo(RULER, p); ctx.lineTo(RULER - size, p); }
        if (k % 10 === 0) {
          const label = String(Math.round(v * 1000) / 1000);
          if (horizontal) ctx.fillText(label, p + 2, 9);
          else { ctx.save(); ctx.translate(9, p - 2); ctx.rotate(-Math.PI / 2); ctx.fillText(label, 0, 0); ctx.restore(); }
        }
      }
      ctx.stroke();
      // The pointer and the selection on the ruler.
      const box = this.selection.length ? this.selectionBounds() : null;
      if (box) {
        const v = this.rectToView(box);
        ctx.fillStyle = mark;
        ctx.globalAlpha = 0.18;
        if (horizontal) ctx.fillRect(v.x, 0, v.width, RULER); else ctx.fillRect(0, v.y, RULER, v.height);
        ctx.globalAlpha = 1;
      }
      if (this.pointer) {
        // Where the pointer is: a red line across the ruler, with a small red mark at its outer edge.
        const p = this.toView(this.pointer);
        const at = Math.round(horizontal ? p.x : p.y) + 0.5;
        ctx.strokeStyle = POINTER_RED;
        ctx.fillStyle = POINTER_RED;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (horizontal) { ctx.moveTo(at, 0); ctx.lineTo(at, RULER); } else { ctx.moveTo(0, at); ctx.lineTo(RULER, at); }
        ctx.stroke();
        ctx.beginPath();
        if (horizontal) { ctx.moveTo(at - 4, 0); ctx.lineTo(at + 4, 0); ctx.lineTo(at, 5); } else { ctx.moveTo(0, at - 4); ctx.lineTo(0, at + 4); ctx.lineTo(5, at); }
        ctx.fill();
        ctx.lineWidth = 1;
      }
      ctx.strokeStyle = style.getPropertyValue('--border').trim() || '#ccc';
      ctx.beginPath();
      if (horizontal) { ctx.moveTo(0, RULER - 0.5); ctx.lineTo(W, RULER - 0.5); } else { ctx.moveTo(RULER - 0.5, 0); ctx.lineTo(RULER - 0.5, H); }
      ctx.stroke();
    }
  }

  // ───────────────────────── tools and events

  setTool(tool) {
    this.cancelTool();
    this.tool = tool;
    this.handleMode = 'scale';
    this.viewport.dataset.tool = tool?.id ?? '';
    tool?.activate?.(this);
    this.updateCursor();
    this.renderOverlay();
  }

  cancelTool() { this.tool?.cancel?.(this); this.snapMarks = []; }

  updateCursor(p) {
    let cursor = this.tool?.cursor ?? 'default';
    if (this.space || this.panning) cursor = this.panning ? 'grabbing' : 'grab';
    else if (p && this.tool?.cursorAt) cursor = this.tool.cursorAt(this, p) ?? cursor;
    this.viewport.style.cursor = cursor;
  }

  /** A change the tool made: the app records it (undo) and redraws its panels. */
  changed(label) {
    this.hooks.onChange?.(label);
    this.renderOverlay();
  }

  wire() {
    const vp = this.viewport;
    vp.addEventListener('pointerdown', (e) => {
      if (!this.doc) return;
      vp.focus({ preventScroll: true });
      const p = this.eventView(e);
      if (e.button === 1 || (e.button === 0 && this.space)) { this.startPan(e); return; }
      if (e.button === 2) return; // the context menu
      if (e.button !== 0) return;
      // Guides move with any tool.
      const guide = this.guideAt(p);
      if (guide && !this.handleAt(p) && this.tool?.id !== 'node') { this.dragGuide(e, guide); return; }
      vp.setPointerCapture(e.pointerId);
      this.dragging = true;
      this.tool?.down?.(this, e, p);
    });
    vp.addEventListener('pointermove', (e) => {
      if (!this.doc) return;
      const p = this.eventView(e);
      this.pointer = this.fromView(p);
      this.hooks.onPointer?.(this.pointer);
      if (this.panning) return;
      if (this.dragging) this.tool?.drag?.(this, e, p);
      else {
        this.tool?.move?.(this, e, p);
        const hover = this.tool?.hoverTargets ? this.hitTest(p, { deep: this.deepPick(e.ctrlKey || e.metaKey) }) : null;
        if (hover !== this.hover) { this.hover = hover; this.renderOverlay(); }
      }
      this.updateCursor(p);
      this.drawRulers();
    });
    const end = (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      try { vp.releasePointerCapture(e.pointerId); } catch { /* gone */ }
      this.tool?.up?.(this, e, this.eventView(e));
      this.snapMarks = [];
      this.renderOverlay();
    };
    vp.addEventListener('pointerup', end);
    vp.addEventListener('pointercancel', end);
    vp.addEventListener('pointerleave', () => { if (!this.dragging && this.hover) { this.hover = null; this.renderOverlay(); } this.pointer = null; this.drawRulers(); });
    vp.addEventListener('dblclick', (e) => { if (this.doc) this.tool?.dblclick?.(this, e, this.eventView(e)); });
    vp.addEventListener('wheel', (e) => {
      if (!this.doc) return;
      e.preventDefault();
      const p = this.eventView(e);
      if (e.ctrlKey || e.metaKey) {
        const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018));
        this.zoomBy(factor, p);
      } else if (e.shiftKey) this.panBy(-(e.deltaY || e.deltaX), 0);
      else this.panBy(-e.deltaX, -e.deltaY);
    }, { passive: false });
    vp.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (!this.doc) return;
      this.hooks.onContextMenu?.(e, this.eventView(e));
    });
    // Rulers: drag a guide out of them; a double click on the corner fits the page.
    for (const [ruler, axis] of [[this.rulerTop, 'y'], [this.rulerLeft, 'x']]) {
      ruler.addEventListener('pointerdown', (e) => {
        if (!this.doc || e.button !== 0) return;
        e.preventDefault();
        const g = { id: uniqueId(this.svg, 'guide'), axis, pos: 0 };
        this.guides.push(g);
        if (!this.settings.showGuides) this.hooks.showGuides?.();
        this.dragGuide(e, g, true);
      });
    }
    this.corner.addEventListener('dblclick', () => this.fitPage());
  }

  startPan(e) {
    e.preventDefault();
    this.panning = true;
    this.updateCursor();
    const start = { x: e.clientX, y: e.clientY, vx: this.view.x, vy: this.view.y };
    const move = (ev) => { this.view.x = start.vx + ev.clientX - start.x; this.view.y = start.vy + ev.clientY - start.y; this.layout(); };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); this.panning = false; this.updateCursor(); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  /** Moves a guide with the pointer; dropped on a ruler (or outside the view) it goes away. */
  dragGuide(e, guide, fresh = false) {
    e.preventDefault();
    const vr = () => this.viewport.getBoundingClientRect();
    const move = (ev) => {
      const r = vr();
      const p = this.fromView({ x: ev.clientX - r.left, y: ev.clientY - r.top });
      let pos = guide.axis === 'x' ? p.x : p.y;
      if (this.settings.snap) {
        const targets = this.snapTargets([]);
        const list = guide.axis === 'x' ? targets.xs : targets.ys;
        const hit = this.nearest(pos, list.filter((c) => c.kind !== 'guide'), this.settings.snapDistance / this.scale);
        if (hit) pos = hit.v;
      }
      guide.pos = Math.round(pos * 1000) / 1000;
      this.hooks.onGuide?.(guide);
      this.renderOverlay();
    };
    const up = (ev) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const r = vr();
      const inside = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
      if (!inside) this.guides = this.guides.filter((g) => g !== guide);
      this.saveGuides();
      this.renderOverlay();
      this.changed(inside ? (fresh ? 'guideAdd' : 'guideMove') : 'guideRemove');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
}

export { rectFromPoints, unionRect, rectCenter, invert, fromDom, IDENTITY, esc, n2 };
