// A picture on a canvas: fitted to the view or at a zoom (percent), moved by dragging when zoomed, the
// wheel zooms around the pointer. Fitted, it follows the view's size; `fit` says how (FIT_MODES): 'contain'
// (all of it, its proportions kept), 'width' / 'height' (its width or height fills the view, proportions kept),
// 'cover' (the view filled, proportions kept, the edges cut), 'stretch' (the view filled, proportions not kept:
// only when chosen), 'actual' (one picture pixel per CSS pixel). `paint(ctx)` draws in the picture's own pixels (the frame, then the
// detections over it). Optional tools: drawing a counting line (two points) or a zone (a polygon).
import { CANVAS_ZOOM, FIT_MODES } from '../domain/settings.js';

// Where a fit leaves the picture bigger than the view: dragging moves it.
const PANNED = new Set(['width', 'height', 'cover', 'actual']);

export class PictureCanvas {
  /**
   * @param host   element to fill
   * @param paint  (ctx, width, height) draws the picture and what lies on it, in picture pixels
   * @param events  zoomChanged(percent), pointer(point or null), toolDone(kind, points)
   */
  constructor(host, paint, events = {}) {
    this.host = host;
    this.paint = paint;
    this.events = events;
    this.width = 0;
    this.height = 0;
    this.zoom = 0; // 0 = fit
    this.fit = 'contain';
    this.pan = { x: 0, y: 0 };
    this.tool = null; // { kind: 'line' | 'zone', points: [] }
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'picture-canvas';
    host.append(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.pending = false;
    // Drawn in the observer (after the layout, before the screen shows it): a redraw on the next frame let
    // the old buffer be stretched to the new size for a frame or two (a panel opening squeezed the picture).
    this.observer = new ResizeObserver(() => this.draw());
    this.observer.observe(host);
    this.onWheel = (event) => {
      if (!this.width) return;
      event.preventDefault();
      const steps = CANVAS_ZOOM.steps;
      const current = this.percent();
      const next = event.deltaY < 0 ? steps.find((s) => s > current) ?? steps[steps.length - 1] : [...steps].reverse().find((s) => s < current) ?? steps[0];
      this.zoomAt(next, event.offsetX, event.offsetY);
    };
    this.onDown = (event) => this.pointerDown(event);
    this.onMove = (event) => this.pointerMove(event);
    this.onLeave = () => this.events.pointer?.(null);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('pointerdown', this.onDown);
    this.canvas.addEventListener('pointermove', this.onMove);
    this.canvas.addEventListener('pointerleave', this.onLeave);
  }

  destroy() {
    this.observer.disconnect();
    this.canvas.remove();
  }

  /** A new picture (or video source): fitted to the view again. */
  setSize(width, height) {
    this.width = width;
    this.height = height;
    this.zoom = 0;
    this.pan = { x: 0, y: 0 };
    this.draw();
    this.events.zoomChanged?.(this.percent());
  }

  /** How a fitted picture fills the view (one of FIT_MODES); choosing one fits again. */
  setFit(fit) {
    this.fit = FIT_MODES.includes(fit) ? fit : 'contain';
    this.zoom = 0;
    this.pan = { x: 0, y: 0 };
    this.draw();
    this.events.zoomChanged?.(this.percent());
  }

  /** The view's own size in CSS pixels: its layout box, not the box on the screen. While the screen changes
   *  (the start page flying away, scaled and turned) the box on the screen is another size, and a canvas
   *  sized to it then stayed squeezed: nothing resizes the view once the animation ends. */
  box() { return { width: this.host.clientWidth, height: this.host.clientHeight }; }

  /** The scales the picture is drawn at (CSS pixels per picture pixel), across and down: the same unless stretched. */
  scales() {
    if (!this.width) return { x: 1, y: 1 };
    if (this.zoom) return { x: this.zoom / 100, y: this.zoom / 100 };
    if (this.fit === 'actual') return { x: 1, y: 1 };
    const box = this.box();
    // A hidden view (the start page in front of it) has no size to fit into: keep the last fit.
    if (box.width <= 16 || box.height <= 16) return this.lastFit ?? { x: 1, y: 1 };
    const margin = this.fit === 'contain' ? 16 : 0;
    const sx = Math.max(0.01, (box.width - margin) / this.width);
    const sy = Math.max(0.01, (box.height - margin) / this.height);
    const both = this.fit === 'cover' ? Math.max(sx, sy) : this.fit === 'width' ? sx : this.fit === 'height' ? sy : Math.min(sx, sy);
    return this.lastFit = this.fit === 'stretch' ? { x: sx, y: sy } : { x: both, y: both };
  }

  /** The scale across (the zoom shown). */
  scale() { return this.scales().x; }

  percent() { return Math.round(this.scale() * 100); }

  setZoom(percent) {
    this.zoom = percent ? Math.max(CANVAS_ZOOM.min, Math.min(CANVAS_ZOOM.max, percent)) : 0;
    if (!this.zoom) this.pan = { x: 0, y: 0 };
    this.redraw();
    this.events.zoomChanged?.(this.percent());
  }

  zoomAt(percent, cx, cy) {
    const before = this.toPicture(cx, cy);
    this.zoom = Math.max(CANVAS_ZOOM.min, Math.min(CANVAS_ZOOM.max, percent));
    const o = this.origin();
    const s = this.scales();
    this.pan.x += cx - (o.x + before.x * s.x);
    this.pan.y += cy - (o.y + before.y * s.y);
    this.redraw();
    this.events.zoomChanged?.(this.percent());
  }

  /** Where the picture's top-left corner is in the view (CSS px). */
  origin() {
    const box = this.box();
    const s = this.scales();
    return { x: (box.width - this.width * s.x) / 2 + this.pan.x, y: (box.height - this.height * s.y) / 2 + this.pan.y };
  }

  toPicture(x, y) {
    const o = this.origin();
    const s = this.scales();
    return { x: (x - o.x) / s.x, y: (y - o.y) / s.y };
  }

  redraw() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      this.draw();
    });
  }

  /** Draws now (the video loop calls it every frame). */
  draw() {
    const box = this.box();
    const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(box.width * ratio));
    const h = Math.max(1, Math.round(box.height * ratio));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, w, h);
    if (!this.width) return;
    const s = this.scales();
    const o = this.origin();
    c.setTransform(ratio * s.x, 0, 0, ratio * s.y, ratio * o.x, ratio * o.y);
    c.imageSmoothingEnabled = Math.min(s.x, s.y) < 2;
    this.paint(c, this.width, this.height);
    if (this.tool?.points.length) this.drawTool(c, Math.min(s.x, s.y));
    // A fitted picture changes its scale with the view (a panel, the window): the zoom shown follows.
    const percent = Math.round(s.x * 100);
    if (percent !== this.shownPercent) { this.shownPercent = percent; this.events.zoomChanged?.(percent); }
  }

  drawTool(c, s) {
    const pts = this.tool.points;
    c.save();
    c.lineWidth = 2 / s;
    c.strokeStyle = '#ffd400';
    c.fillStyle = 'rgba(255, 212, 0, 0.15)';
    c.setLineDash([6 / s, 4 / s]);
    c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    if (this.tool.hover) c.lineTo(this.tool.hover.x, this.tool.hover.y);
    c.stroke();
    c.setLineDash([]);
    for (const [x, y] of pts) { c.beginPath(); c.arc(x, y, 5 / s, 0, Math.PI * 2); c.fill(); c.stroke(); }
    c.restore();
  }

  /** Starts drawing a counting line ('line', two clicks) or a zone ('zone', clicks; a double click or Enter ends it). */
  startTool(kind) {
    this.tool = { kind, points: [] };
    this.canvas.classList.add('drawing');
    this.redraw();
  }

  cancelTool() {
    this.tool = null;
    this.canvas.classList.remove('drawing');
    this.redraw();
  }

  finishTool() {
    const tool = this.tool;
    if (!tool) return;
    this.cancelTool();
    if ((tool.kind === 'line' && tool.points.length === 2) || (tool.kind === 'zone' && tool.points.length >= 3)) this.events.toolDone?.(tool.kind, tool.points);
  }

  pointerDown(event) {
    if (event.button !== 0) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    if (this.tool) {
      const p = this.toPicture(x, y);
      const point = [Math.max(0, Math.min(this.width, p.x)), Math.max(0, Math.min(this.height, p.y))];
      // A second press at (nearly) the same place ends a zone (the canvas gets no dblclick: it redraws).
      const last = this.tool.points[this.tool.points.length - 1];
      if (this.tool.kind === 'zone' && last && Math.hypot(last[0] - point[0], last[1] - point[1]) * this.scale() < 6) return this.finishTool();
      this.tool.points.push(point);
      if (this.tool.kind === 'line' && this.tool.points.length === 2) return this.finishTool();
      return this.redraw();
    }
    // Fitted, the whole picture is in view (or, filling it, cut evenly): nothing to move; zoom in first.
    if (!this.zoom && !PANNED.has(this.fit)) return undefined;
    const start = { x: event.clientX, y: event.clientY, pan: { ...this.pan } };
    this.canvas.setPointerCapture(event.pointerId);
    this.canvas.classList.add('panning');
    const move = (e) => {
      this.pan = { x: start.pan.x + e.clientX - start.x, y: start.pan.y + e.clientY - start.y };
      this.redraw();
    };
    const up = () => {
      this.canvas.classList.remove('panning');
      this.canvas.removeEventListener('pointermove', move);
      this.canvas.removeEventListener('pointerup', up);
      this.canvas.removeEventListener('pointercancel', up);
    };
    this.canvas.addEventListener('pointermove', move);
    this.canvas.addEventListener('pointerup', up);
    this.canvas.addEventListener('pointercancel', up);
    return undefined;
  }

  pointerMove(event) {
    if (!this.width) return;
    const rect = this.canvas.getBoundingClientRect();
    const p = this.toPicture(event.clientX - rect.left, event.clientY - rect.top);
    const inside = p.x >= 0 && p.y >= 0 && p.x <= this.width && p.y <= this.height;
    this.events.pointer?.(inside ? p : null);
    if (this.tool) { this.tool.hover = p; this.redraw(); }
  }

  /** The picture as drawn (frame + results), at its own size: for saving as PNG. */
  snapshot() {
    const canvas = document.createElement('canvas');
    canvas.width = this.width;
    canvas.height = this.height;
    this.paint(canvas.getContext('2d'), this.width, this.height);
    return canvas;
  }
}
