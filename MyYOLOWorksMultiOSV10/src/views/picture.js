// A picture on a canvas: fitted to the view or at a zoom (percent), moved by dragging, the wheel with
// Ctrl zooms around the pointer. `paint(ctx)` draws in the picture's own pixels (the frame, then the
// detections over it). Optional tools: drawing a counting line (two points) or a zone (a polygon).
import { CANVAS_ZOOM } from '../domain/settings.js';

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
    this.pan = { x: 0, y: 0 };
    this.tool = null; // { kind: 'line' | 'zone', points: [] }
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'picture-canvas';
    host.append(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.pending = false;
    this.observer = new ResizeObserver(() => this.redraw());
    this.observer.observe(host);
    this.onWheel = (event) => {
      if (!this.width || !(event.ctrlKey || event.metaKey)) return;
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

  /** The picture's size; a new size fits the view again. */
  setSize(width, height) {
    if (width === this.width && height === this.height) return this.redraw();
    this.width = width;
    this.height = height;
    this.pan = { x: 0, y: 0 };
    return this.redraw();
  }

  /** The scale the picture is drawn at (CSS pixels per picture pixel). */
  scale() {
    if (!this.width) return 1;
    if (this.zoom) return this.zoom / 100;
    const box = this.host.getBoundingClientRect();
    // A hidden view (the start page in front of it) has no size to fit into: keep the last fit.
    if (box.width <= 16 || box.height <= 16) return this.lastFit ?? 1;
    return this.lastFit = Math.max(0.01, Math.min((box.width - 16) / this.width, (box.height - 16) / this.height));
  }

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
    const s = this.scale();
    this.pan.x += cx - (o.x + before.x * s);
    this.pan.y += cy - (o.y + before.y * s);
    this.redraw();
    this.events.zoomChanged?.(this.percent());
  }

  /** Where the picture's top-left corner is in the view (CSS px). */
  origin() {
    const box = this.host.getBoundingClientRect();
    const s = this.scale();
    return { x: (box.width - this.width * s) / 2 + this.pan.x, y: (box.height - this.height * s) / 2 + this.pan.y };
  }

  toPicture(x, y) {
    const o = this.origin();
    const s = this.scale();
    return { x: (x - o.x) / s, y: (y - o.y) / s };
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
    const box = this.host.getBoundingClientRect();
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
    const s = this.scale();
    const o = this.origin();
    c.setTransform(ratio * s, 0, 0, ratio * s, ratio * o.x, ratio * o.y);
    c.imageSmoothingEnabled = s < 2;
    this.paint(c, this.width, this.height);
    if (this.tool?.points.length) this.drawTool(c, s);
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
    const start = { x: event.clientX, y: event.clientY, pan: { ...this.pan } };
    this.canvas.setPointerCapture(event.pointerId);
    this.canvas.classList.add('panning');
    const move = (e) => {
      if (!this.zoom) this.zoom = this.percent();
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
