// The infinite canvas: draws the current page (render.js), and handles every pointer gesture —
// selecting (click, shift, deep select, marquee), moving with smart guides, resizing and rotating,
// drawing shapes, frames, sections, slices, lines and arrows, the pen and the pencil, editing text in
// place, editing vector points, placing comments, prototype links, rulers and guides, zoom and pan.
//
// The canvas never owns data: it reads the document through `api` and writes through api.change()
// (one undo step) or begin()/commit() around a gesture.
import { resolvePage, indexResolved, splitRef } from '../design/resolve.js';
import { renderPage, visualBox, esc } from '../design/render.js';
import { apply, invert, multiply, nodeMatrix, pathToD, rotate, shapePath, smoothPath, unionBoxes, pathNode, round } from '../design/geometry.js';
import { findNode, FRAME_LIKE, locate, newId } from '../design/model.js';
import { resizeNode } from '../design/layout.js';
import { layoutText } from '../design/text.js';
import { measureBetween } from '../design/inspect.js';
import { connections, createInteraction, topFrames } from '../design/prototype.js';
import { escapeHtml } from '../ui/dom.js';
import { formatRulerValue, formatZoomPercent, gridSpacing, isDarkColor, roundZoomPercent, rulerStep, scaleBarLength } from './scale.js';

// Nearly unlimited zoom: 0.1 % … 500 000 % (the ruler, the grid and the scale bar follow).
export const ZOOM_MIN = 0.001;
export const ZOOM_MAX = 5000;
const SNAP_PX = 6;
const HANDLE = 8;

export const TOOLS = {
  move: { key: 'v', icon: 'moveTool' },
  scale: { key: 'k', icon: 'scaleTool' },
  frame: { key: 'f', icon: 'frameTool', create: 'FRAME' },
  section: { key: 'S', icon: 'sectionTool', create: 'SECTION' },
  slice: { key: 's', icon: 'sliceTool', create: 'SLICE' },
  rect: { key: 'r', icon: 'rectTool', create: 'RECTANGLE' },
  line: { key: 'l', icon: 'lineTool', create: 'LINE' },
  arrow: { key: 'L', icon: 'arrowTool', create: 'ARROW' },
  ellipse: { key: 'o', icon: 'ellipseTool', create: 'ELLIPSE' },
  polygon: { key: '', icon: 'polygonTool', create: 'POLYGON' },
  star: { key: '', icon: 'starTool', create: 'STAR' },
  image: { key: '', icon: 'imageTool' },
  pen: { key: 'p', icon: 'penTool' },
  pencil: { key: 'P', icon: 'pencilTool' },
  text: { key: 't', icon: 'textTool', create: 'TEXT' },
  hand: { key: 'h', icon: 'handTool' },
  comment: { key: 'c', icon: 'commentTool' },
  // Tools of the left panel (Tools & insert): ready-made layers drawn as a box, painting, picking.
  screen: { key: 'd', icon: 'screenTool', create: 'PRESET', preset: 'screen' },
  hotspot: { key: '', icon: 'hotspotTool', create: 'PRESET', preset: 'hotspot' },
  bubble: { key: '', icon: 'bubbleTool', create: 'PRESET', preset: 'bubble' },
  sticky: { key: 'n', icon: 'stickyTool', create: 'PRESET', preset: 'sticky' },
  table: { key: '', icon: 'tableTool', create: 'PRESET', preset: 'table' },
  annotation: { key: '', icon: 'annotationTool', create: 'PRESET', preset: 'annotation' },
  brush: { key: 'b', icon: 'brushTool', paint: { name: 'Brush', weight: 8, color: '#2F6BFF', opacity: 1 } },
  highlighter: { key: '', icon: 'highlighterTool', paint: { name: 'Highlighter', weight: 18, color: '#FFE14D', opacity: 0.5 } },
  eyedropper: { key: 'i', icon: 'eyedropperTool' },
  measure: { key: 'm', icon: 'measureTool' },
  eraser: { key: 'e', icon: 'eraserTool' },
};

/** The size a preset tool makes on a click without a drag. */
export const PRESET_SIZES = { screen: [393, 852], hotspot: [160, 48], bubble: [220, 120], sticky: [200, 200], table: [360, 176], annotation: [240, 64] };

const isTopFrame = (r) => FRAME_LIKE.has(r.type) && (!r._parent || r._parent.type === 'SECTION');

export class CanvasView {
  constructor(api, host) {
    this.api = api;
    this.host = host;
    this.resolved = [];
    this.index = new Map();
    this.hover = null;
    this.guides = [];
    this.marquee = null;
    this.drawing = null;
    this.textEdit = null;
    this.vectorEdit = null;
    this.spaceDown = false;
    this.measures = null;
    this.linkDrag = null;
    this.build();
  }

  get tab() { return this.api.tab(); }
  get doc() { return this.tab?.doc; }
  get page() { return this.tab?.page; }
  get selection() { return this.api.selection(); }

  // ───────────────────────── DOM

  build() {
    this.host.innerHTML = `<div class="canvas-view design-canvas">
      <div class="canvas-main">
        <div class="ruler-corner"></div>
        <canvas class="ruler ruler-h"></canvas>
        <canvas class="ruler ruler-v"></canvas>
        <div class="ruler-mark ruler-mark-x" hidden><span></span></div>
        <div class="ruler-mark ruler-mark-y" hidden><span></span></div>
        <div class="canvas-scroll design-viewport" tabindex="0">
          <svg class="design-svg" xmlns="http://www.w3.org/2000/svg"></svg>
          <svg class="design-overlay" xmlns="http://www.w3.org/2000/svg"></svg>
          <div class="design-labels"></div>
          <textarea class="text-editor" spellcheck="false" hidden></textarea>
        </div>
        <div class="canvas-sbar canvas-sbar-h" data-sbar="x" hidden><i></i></div>
        <div class="canvas-sbar canvas-sbar-v" data-sbar="y" hidden><i></i></div>
        <nav class="canvas-breadcrumb" hidden></nav>
        <div class="scale-bar" hidden><span class="scale-bar-zoom"></span><span class="scale-bar-line"><i></i></span><span class="scale-bar-length"></span></div>
      </div>
    </div>`;
    this.view = this.host.querySelector('.canvas-view');
    this.viewport = this.host.querySelector('.design-viewport');
    this.svg = this.host.querySelector('.design-svg');
    this.overlay = this.host.querySelector('.design-overlay');
    this.labels = this.host.querySelector('.design-labels');
    this.editor = this.host.querySelector('.text-editor');
    this.rulerH = this.host.querySelector('.ruler-h');
    this.rulerV = this.host.querySelector('.ruler-v');
    this.viewport.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.viewport.addEventListener('pointermove', (e) => this.onHover(e));
    this.viewport.addEventListener('pointerleave', () => { this.hover = null; this.measures = null; this.renderOverlay(); });
    this.viewport.addEventListener('dblclick', (e) => this.onDoubleClick(e));
    this.viewport.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    this.viewport.addEventListener('contextmenu', (e) => this.onContextMenu(e));
    this.editor.addEventListener('input', () => this.onTextInput());
    this.editor.addEventListener('keydown', (e) => this.onTextKey(e));
    this.editor.addEventListener('blur', () => setTimeout(() => { if (this.textEdit && document.activeElement !== this.editor) this.finishText(); }, 0));
    for (const [ruler, axis] of [[this.rulerH, 'y'], [this.rulerV, 'x']]) ruler.addEventListener('pointerdown', (e) => this.dragNewGuide(e, axis));
    this.main = this.host.querySelector('.canvas-main');
    this.markX = this.host.querySelector('.ruler-mark-x');
    this.markY = this.host.querySelector('.ruler-mark-y');
    this.scaleBar = this.host.querySelector('.scale-bar');
    this.crumbs = this.host.querySelector('.canvas-breadcrumb');
    this.crumbs.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.crumbs.addEventListener('click', (e) => {
      const item = e.target.closest('[data-crumb]');
      if (item) { const ref = item.dataset.crumb; this.groupEdit = ref ? this.index.get(ref)?._parent?._ref ?? null : null; this.api.select(ref ? [ref] : []); return; }
      if (e.target.closest('[data-crumb-exit]')) this.leaveGroup();
    });
    this.scaleBar.addEventListener('pointerdown', (e) => this.dragScaleBar(e));
    for (const bar of this.host.querySelectorAll('[data-sbar]')) bar.addEventListener('pointerdown', (e) => this.scrollbarDown(e, bar.dataset.sbar));
    this.scaleBar.addEventListener('dblclick', (e) => { e.stopPropagation(); this.api.updateSettings?.({ scaleBarPos: null }, { quiet: true }); this.renderScaleBar(); });
    // The red pointer marks on the rulers follow the mouse everywhere (also while dragging or drawing).
    this.onWindowMove = (e) => this.trackPointer(e);
    window.addEventListener('pointermove', this.onWindowMove, true);
    this.viewport.addEventListener('pointerleave', () => { if (!this.dragging && !this.drawing) this.hidePointerMarks(); });
    this.resizeObserver = new ResizeObserver(() => { this.renderRulers(); this.renderOverlay(); this.renderScaleBar(); this.renderScrollbars(); });
    this.resizeObserver.observe(this.viewport);
  }

  destroy() {
    this.finishText();
    window.removeEventListener('pointermove', this.onWindowMove, true);
    this.resizeObserver?.disconnect();
    this.host.innerHTML = '';
  }

  // ───────────────────────── camera

  get cam() {
    const tab = this.tab;
    if (!tab) return { x: 0, y: 0, zoom: 1 };
    const id = tab.view.pageId;
    tab.view.cam = tab.view.cam ?? {};
    if (!tab.view.cam[id]) { tab.view.cam[id] = { x: 40, y: 40, zoom: 1 }; this.pendingFit = true; }
    return tab.view.cam[id];
  }

  set cam(value) { if (this.tab) this.tab.view.cam[this.tab.view.pageId] = value; }

  get zoom() { return this.cam.zoom; }

  toPage(clientX, clientY) {
    const r = this.viewport.getBoundingClientRect();
    const c = this.cam;
    return { x: (clientX - r.left - c.x) / c.zoom, y: (clientY - r.top - c.y) / c.zoom };
  }

  toScreen(p) {
    const c = this.cam;
    return { x: p.x * c.zoom + c.x, y: p.y * c.zoom + c.y };
  }

  zoomTo(zoom, center = null) {
    const r = this.viewport.getBoundingClientRect();
    const c = this.cam;
    const z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoom));
    const at = center ?? { x: r.width / 2, y: r.height / 2 };
    const px = (at.x - c.x) / c.zoom; const py = (at.y - c.y) / c.zoom;
    this.cam = { zoom: z, x: at.x - px * z, y: at.y - py * z };
    this.render({ quick: true });
    this.api.zoomChanged?.();
  }

  zoomPercent() { return roundZoomPercent(this.zoom * 100); }

  /** Shows a box (page coordinates) with a margin. */
  fitBox(box, { max = 1 } = {}) {
    if (!box || !(box.width > 0 || box.height > 0)) { this.cam = { x: 40, y: 40, zoom: 1 }; this.render(); return; }
    const r = this.viewport.getBoundingClientRect();
    const w = Math.max(100, r.width - 80); const h = Math.max(100, r.height - 80);
    const zoom = Math.max(ZOOM_MIN, Math.min(max, w / Math.max(1, box.width), h / Math.max(1, box.height)));
    this.cam = { zoom, x: r.width / 2 - (box.x + box.width / 2) * zoom, y: r.height / 2 - (box.y + box.height / 2) * zoom };
    this.render();
    this.api.zoomChanged?.();
  }

  fitPage() { this.fitBox(unionBoxes(this.resolved.filter((n) => n.visible !== false).map(visualBox))); }

  zoomSelection() {
    const boxes = this.selection.map((ref) => this.index.get(ref)).filter(Boolean).map(visualBox);
    if (boxes.length) this.fitBox(unionBoxes(boxes), { max: 8 }); else this.fitPage();
  }

  panBy(dx, dy) {
    const c = this.cam;
    this.cam = { ...c, x: c.x + dx, y: c.y + dy };
    this.render({ quick: true });
  }

  // ───────────────────────── drawing

  /** Resolves and draws the page, then the overlay. `quick` re-uses the resolved tree (camera moves only). */
  render({ quick = false } = {}) {
    if (!this.tab) return;
    const settings = this.api.settings();
    if (!quick || !this.resolved.length || this.resolvedRev !== this.tab.revision || this.resolvedPage !== this.page.id) {
      this.resolved = resolvePage(this.doc, this.page, { measure: this.api.measure });
      this.index = indexResolved(this.resolved);
      this.resolvedRev = this.tab.revision;
      this.resolvedPage = this.page.id;
      const { body, defs } = renderPage(this.doc, this.resolved, { measure: this.api.measure, outline: settings.outlineMode, zoom: this.zoom, showHidden: false });
      this.drawn = { body, defs };
      this.drawnZoom = this.zoom;
      this.svgDrawn = null; // the SVG must take the new drawing
      this.contentBox = unionBoxes(this.resolved.filter((n) => n.visible !== false).map(visualBox));
    }
    if (this.pendingFit) { this.pendingFit = false; const box = unionBoxes(this.resolved.map(visualBox)); if (box) { this.fitBoxQuiet(box); } }
    const c = this.cam;
    this.viewport.style.backgroundColor = this.page.background ?? '#F5F5F5';
    this.renderGrid();
    const world = `matrix(${c.zoom} 0 0 ${c.zoom} ${c.x} ${c.y})`;
    const extra = `${settings.showLayoutGrids ? this.layoutGridsSvg() : ''}${this.pixelGridSvg()}`;
    // A camera move (pan, zoom) only moves the drawing already there: parsing the whole page again for every
    // mouse or wheel event made panning, zooming and dragging lag behind the pointer.
    const worldEl = this.svgDrawn === this.drawn ? this.svg.querySelector(':scope > g.world') : null;
    if (worldEl) {
      worldEl.setAttribute('transform', world);
      const extraEl = worldEl.querySelector(':scope > g.world-extra');
      if (extraEl && extraEl.dataset.html !== extra) { extraEl.innerHTML = extra; extraEl.dataset.html = extra; }
    } else {
      this.svg.innerHTML = `<defs>${this.drawn.defs}</defs><g class="world" transform="${world}">${this.drawn.body}<g class="world-extra">${extra}</g></g>`;
      const extraEl = this.svg.querySelector(':scope > g.world > g.world-extra');
      if (extraEl) extraEl.dataset.html = extra;
      this.svgDrawn = this.drawn;
    }
    // Lines' hit areas are drawn for the zoom: after zooming has settled, drawn once more for the new zoom.
    clearTimeout(this.rezoomTimer);
    if (this.drawnZoom !== this.zoom) this.rezoomTimer = setTimeout(() => { if (this.tab && this.drawnZoom !== this.zoom && !this.dragging) { this.resolvedRev = null; this.render(); } }, 180);
    this.view.classList.toggle('no-rulers', !settings.showRulers);
    this.renderLabels();
    this.renderOverlay();
    this.renderRulers();
    this.renderScaleBar();
    this.renderScrollbars();
  }

  // ───────────────────────── scroll bars

  /**
   * The scroll range on one axis, in screen pixels: the design (with a margin where it runs out of view)
   * together with what is in view. null when the whole design is in view on that axis (no scroll bar).
   */
  scrollRange(axis) {
    const box = this.contentBox;
    const r = this.viewport.getBoundingClientRect();
    const size = axis === 'x' ? r.width : r.height;
    if (!box || !(size > 0)) return null;
    const c = this.cam;
    const from = (axis === 'x' ? box.x : box.y) * c.zoom + (axis === 'x' ? c.x : c.y);
    const to = from + (axis === 'x' ? box.width : box.height) * c.zoom;
    if (from >= -0.5 && to <= size + 0.5) return null;
    const margin = Math.min(80, size / 4);
    const lo = from < 0 ? from - margin : 0;
    const hi = to > size ? to + margin : size;
    return { lo, hi, size };
  }

  /** The scroll bars: shown by themselves while part of the design is out of view (zoomed in, panned away). */
  renderScrollbars() {
    if (!this.tab) return;
    const ranges = { x: this.scrollRange('x'), y: this.scrollRange('y') };
    for (const bar of this.host.querySelectorAll('[data-sbar]')) {
      const axis = bar.dataset.sbar;
      const range = ranges[axis];
      bar.hidden = !range;
      if (!range) continue;
      const other = ranges[axis === 'x' ? 'y' : 'x'];
      // Both shown: each stops short of the corner the other one needs.
      bar.style[axis === 'x' ? 'right' : 'bottom'] = other ? '12px' : '0px';
      const track = Math.max(1, range.size - (other ? 12 : 0) - 4);
      const length = Math.max(24, Math.min(track, (range.size / (range.hi - range.lo)) * track));
      const at = range.hi - range.lo - range.size > 0 ? (-range.lo / (range.hi - range.lo - range.size)) * (track - length) : 0;
      const thumb = bar.firstElementChild;
      thumb.style[axis === 'x' ? 'width' : 'height'] = `${length}px`;
      thumb.style[axis === 'x' ? 'left' : 'top'] = `${2 + Math.max(0, Math.min(track - length, at))}px`;
      bar.dataset.track = String(track);
      bar.dataset.length = String(length);
    }
  }

  /** A press on a scroll bar: dragging the thumb scrolls the view; a press beside it pages towards it. */
  scrollbarDown(event, axis) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const range = this.scrollRange(axis);
    if (!range) return;
    const bar = event.currentTarget;
    const thumb = bar.firstElementChild;
    const key = axis === 'x' ? 'x' : 'y';
    if (event.target !== thumb) {
      const t = thumb.getBoundingClientRect();
      const before = axis === 'x' ? event.clientX < t.left : event.clientY < t.top;
      this.panBy(axis === 'x' ? (before ? 1 : -1) * range.size * 0.8 : 0, axis === 'y' ? (before ? 1 : -1) * range.size * 0.8 : 0);
      return;
    }
    const track = Number(bar.dataset.track) || 1;
    const length = Number(bar.dataset.length) || 1;
    const perPixel = (range.hi - range.lo - range.size) / Math.max(1, track - length);
    const start = { pointer: axis === 'x' ? event.clientX : event.clientY, cam: this.cam[key] };
    bar.classList.add('dragging');
    let frame = 0;
    let last = start.pointer;
    const move = (e) => {
      last = axis === 'x' ? e.clientX : e.clientY;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        this.cam = { ...this.cam, [key]: start.cam - (last - start.pointer) * perPixel };
        this.render({ quick: true });
      });
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      bar.classList.remove('dragging');
      this.renderRulers();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  /**
   * The dot grid behind the design (View › Grid): dots every `gridSize` page pixels, doubled while
   * they would crowd closer than 12 screen pixels and halved (down to 1 px) while they would spread
   * wider than 48, so it reads the same at any zoom. Every 4th dot is a slightly darker, larger major dot.
   */
  renderGrid() {
    const style = this.viewport.style;
    const settings = this.api.settings();
    const grid = settings.showGrid === false ? null : gridSpacing(settings.gridSize ?? 8, this.zoom);
    if (!grid) { style.backgroundImage = ''; return; }
    const dark = isDarkColor(this.page.background ?? '#F5F5F5');
    const strength = Math.max(0, Math.min(100, settings.gridStrength ?? 60)) / 100;
    const ink = dark ? '255,255,255' : '0,0,0';
    // Very faint by default (60 % → barely visible dots); 100 % is still a pale grey, never a dark pattern.
    const minor = (0.012 + strength * 0.05).toFixed(3);
    const major = (0.025 + strength * 0.085).toFixed(3);
    const s = grid.screen; const big = s * 4;
    const r = Math.min(1.1, 0.6 + s / 80); const R = r + 0.4;
    const c = this.cam;
    const at = (size) => `${(((c.x % size) + size) % size) - size / 2}px ${(((c.y % size) + size) % size) - size / 2}px`;
    style.backgroundImage = `radial-gradient(circle, rgba(${ink},${major}) ${R}px, transparent ${R + 0.8}px), radial-gradient(circle, rgba(${ink},${minor}) ${r}px, transparent ${r + 0.8}px)`;
    style.backgroundSize = `${big}px ${big}px, ${s}px ${s}px`;
    style.backgroundPosition = `${at(big)}, ${at(s)}`;
  }

  // ───────────────────────── pointer marks on the rulers

  trackPointer(event) {
    if (!this.tab || !this.api.settings().showRulers) { this.hidePointerMarks(); return; }
    const r = this.viewport.getBoundingClientRect();
    if (!r.width) return;
    const inside = event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
    if (!inside && !this.dragging && !this.drawing) { this.hidePointerMarks(); return; }
    const m = this.main.getBoundingClientRect();
    const x = Math.max(r.left, Math.min(r.right, event.clientX));
    const y = Math.max(r.top, Math.min(r.bottom, event.clientY));
    const p = this.toPage(x, y);
    this.markX.hidden = false; this.markY.hidden = false;
    this.markX.style.left = `${Math.round(x - m.left)}px`;
    this.markY.style.top = `${Math.round(y - m.top)}px`;
    this.markX.firstChild.textContent = formatRulerValue(p.x, rulerStep(this.zoom));
    this.markY.firstChild.textContent = formatRulerValue(p.y, rulerStep(this.zoom));
    this.pointer = { x: event.clientX, y: event.clientY };
  }

  hidePointerMarks() {
    if (this.markX) { this.markX.hidden = true; this.markY.hidden = true; }
  }

  // ───────────────────────── scale bar

  /** The scale bar: the zoom and a bar of a round length in page pixels (View › Scale bar). */
  renderScaleBar() {
    const bar = this.scaleBar;
    if (!bar) return;
    const settings = this.api.settings();
    if (!this.tab || settings.showScaleBar === false) { bar.hidden = true; return; }
    const r = this.viewport.getBoundingClientRect();
    if (!r.width) return;
    bar.hidden = false;
    const scale = scaleBarLength(this.zoom);
    bar.querySelector('.scale-bar-line').style.width = `${Math.round(scale.screen)}px`;
    bar.querySelector('.scale-bar-length').textContent = `${formatRulerValue(scale.length, scale.length)} px`;
    bar.querySelector('.scale-bar-zoom').textContent = formatZoomPercent(this.zoom * 100);
    bar.title = this.api.t('tip.scaleBarDrag');
    this.placeScaleBar(settings.scaleBarPos);
  }

  /** Puts the bar at its saved place ({ x, y } from the viewport's top-left), kept inside the canvas. */
  placeScaleBar(pos) {
    const bar = this.scaleBar;
    const r = this.viewport.getBoundingClientRect();
    const m = this.main.getBoundingClientRect();
    const w = bar.offsetWidth || 160; const h = bar.offsetHeight || 28;
    const x = Math.max(4, Math.min(r.width - w - 4, pos?.x ?? 12));
    const y = Math.max(4, Math.min(r.height - h - 4, pos?.y ?? r.height - h - 12));
    bar.style.left = `${Math.round(r.left - m.left + x)}px`;
    bar.style.top = `${Math.round(r.top - m.top + y)}px`;
    return { x, y };
  }

  dragScaleBar(event) {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    const r = this.viewport.getBoundingClientRect();
    const b = this.scaleBar.getBoundingClientRect();
    const grab = { x: event.clientX - b.left, y: event.clientY - b.top };
    let pos = null;
    this.scaleBar.classList.add('dragging');
    const move = (e) => { pos = this.placeScaleBar({ x: e.clientX - r.left - grab.x, y: e.clientY - r.top - grab.y }); };
    const up = () => {
      window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true);
      this.scaleBar.classList.remove('dragging');
      if (pos) this.api.updateSettings?.({ scaleBarPos: { x: Math.round(pos.x), y: Math.round(pos.y) } }, { quiet: true });
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  /** Grid snapping (View › Snap to grid) before pixel snapping. */
  snapCoord(v) {
    const settings = this.api.settings();
    if (settings.snapToGrid) { const g = Math.max(0.01, settings.gridSize ?? 8); return Math.round(v / g) * g; }
    return settings.snapToPixel !== false ? Math.round(v) : v;
  }

  fitBoxQuiet(box) {
    const r = this.viewport.getBoundingClientRect();
    if (!r.width) return;
    const w = Math.max(100, r.width - 80); const h = Math.max(100, r.height - 80);
    const zoom = Math.max(ZOOM_MIN, Math.min(1, w / Math.max(1, box.width), h / Math.max(1, box.height)));
    this.cam = { zoom, x: r.width / 2 - (box.x + box.width / 2) * zoom, y: r.height / 2 - (box.y + box.height / 2) * zoom };
  }

  /** Column / row / grid layout grids of frames (View › Layout grids). */
  layoutGridsSvg() {
    let out = '';
    const visit = (n) => {
      if (n.visible === false) return;
      if (FRAME_LIKE.has(n.type) && n.layoutGrids?.length) {
        let g = '';
        for (const grid of n.layoutGrids.filter((x) => x.visible !== false)) {
          const color = grid.color ?? (grid.pattern === 'grid' ? 'rgba(255,0,0,0.1)' : 'rgba(255,0,0,0.1)');
          if (grid.pattern === 'grid') {
            const s = Math.max(1, grid.size ?? 10);
            for (let x = s; x < n.width; x += s) g += `<path d="M${x} 0V${n.height}" stroke="${esc(color)}" stroke-width="${1 / this.zoom}"/>`;
            for (let y = s; y < n.height; y += s) g += `<path d="M0 ${y}H${n.width}" stroke="${esc(color)}" stroke-width="${1 / this.zoom}"/>`;
          } else {
            for (const band of gridBands(grid, grid.pattern === 'rows' ? n.height : n.width)) g += grid.pattern === 'rows' ? `<rect x="0" y="${band.start}" width="${n.width}" height="${band.size}" fill="${esc(color)}"/>` : `<rect x="${band.start}" y="0" width="${band.size}" height="${n.height}" fill="${esc(color)}"/>`;
          }
        }
        out += `<g transform="matrix(${n._m.join(' ')})" pointer-events="none">${g}</g>`;
      }
      for (const c of n.children ?? []) visit(c);
    };
    for (const r of this.resolved) visit(r);
    return out;
  }

  pixelGridSvg() {
    if (!this.api.settings().pixelGrid || this.zoom < 6) return '';
    const r = this.viewport.getBoundingClientRect();
    const a = this.toPage(r.left, r.top); const b = this.toPage(r.right, r.bottom);
    let d = '';
    for (let x = Math.floor(a.x); x <= b.x; x++) d += `M${x} ${a.y}V${b.y}`;
    for (let y = Math.floor(a.y); y <= b.y; y++) d += `M${a.x} ${y}H${b.x}`;
    return `<path d="${d}" stroke="rgba(128,128,128,0.25)" stroke-width="${1 / this.zoom}" pointer-events="none"/>`;
  }

  /** Names over top-level frames and sections (screen size, not scaled), and section titles. */
  renderLabels() {
    const sel = new Set(this.selection);
    let html = '';
    for (const r of this.resolved) {
      const list = r.type === 'SECTION' ? [r, ...(r.children ?? []).filter((c) => FRAME_LIKE.has(c.type))] : [r];
      for (const n of list) {
        if (!FRAME_LIKE.has(n.type) || n.visible === false) continue;
        const p = this.toScreen({ x: n._box.x, y: n._box.y });
        const width = n._box.width * this.zoom;
        if (width < 24) continue;
        const kind = n.type === 'COMPONENT' || n.type === 'COMPONENT_SET' ? 'component' : n.type === 'INSTANCE' ? 'instance' : n.type === 'SECTION' ? 'section' : 'frame';
        const flow = (this.page.flows ?? []).some((f) => f.startId === n.id) ? '▶ ' : '';
        html += `<div class="frame-label ${kind} ${sel.has(n._ref) ? 'selected' : ''}" data-label-ref="${escapeHtml(n._ref)}" style="left:${p.x}px;top:${n.type === 'SECTION' ? p.y + 4 : p.y - 18}px;max-width:${width}px">${escapeHtml(flow + (n.name ?? ''))}</div>`;
      }
    }
    this.labels.innerHTML = html;
  }

  /** Selection box and handles, hover outline, smart guides, marquee, measurements, prototype links, guides, comments. */
  renderOverlay() {
    if (!this.tab) return;
    const r = this.viewport.getBoundingClientRect();
    this.overlay.setAttribute('width', r.width);
    this.overlay.setAttribute('height', r.height);
    const accent = 'var(--canvas-accent, #0D99FF)';
    let out = '';
    const mode = this.api.mode?.() ?? 'design';
    // Ruler guides of the page.
    for (const g of this.page.guides ?? []) {
      if (g.axis === 'x') { const x = this.toScreen({ x: g.value, y: 0 }).x; out += `<line class="ruler-guide" data-guide="${escapeHtml(g.id)}" x1="${x}" y1="0" x2="${x}" y2="${r.height}"/>`; } else { const y = this.toScreen({ x: 0, y: g.value }).y; out += `<line class="ruler-guide" data-guide="${escapeHtml(g.id)}" x1="0" y1="${y}" x2="${r.width}" y2="${y}"/>`; }
    }
    // Hover outline.
    if (this.hover && !this.selection.includes(this.hover) && !this.drawing && !this.dragging) {
      const h = this.index.get(this.hover);
      if (h) out += this.outlineOf(h, accent, 1);
    }
    // Selection.
    const sel = this.selection.map((ref) => this.index.get(ref)).filter(Boolean);
    if (sel.length && !this.textEdit) {
      for (const n of sel) out += this.outlineOf(n, accent, 1);
      if (!this.vectorEdit && mode === 'design') out += this.handlesSvg(sel);
      if (sel.length === 1 && !this.vectorEdit) out += this.sizeBadge(sel[0]);
      // Auto layout: spacing and padding hints of a selected auto-layout frame.
      if (sel.length === 1 && (sel[0].layoutMode === 'horizontal' || sel[0].layoutMode === 'vertical')) out += this.autoLayoutHints(sel[0]);
    }
    if (this.vectorEdit) out += this.vectorOverlay();
    // Smart guides while moving / resizing.
    for (const g of this.guides) {
      const a = this.toScreen(g.a); const b = this.toScreen(g.b);
      out += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#F24822" stroke-width="1"/>`;
      if (g.label) out += `<g transform="translate(${(a.x + b.x) / 2} ${(a.y + b.y) / 2})"><rect x="-16" y="-9" width="32" height="16" rx="3" fill="#F24822"/><text y="3" text-anchor="middle" font-size="10" fill="#fff">${escapeHtml(g.label)}</text></g>`;
    }
    // Measurements (Alt / inspect hover).
    for (const m of this.measures ?? []) {
      const a = this.toScreen({ x: m.x1, y: m.y1 }); const b = this.toScreen({ x: m.x2, y: m.y2 });
      out += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#F24822" stroke-width="1"/><g transform="translate(${(a.x + b.x) / 2} ${(a.y + b.y) / 2})"><rect x="-18" y="-9" width="36" height="17" rx="3" fill="#F24822"/><text y="4" text-anchor="middle" font-size="10.5" fill="#fff">${escapeHtml(String(round(m.value, 1)))}</text></g>`;
    }
    if (this.marquee) {
      const a = this.toScreen(this.marquee.a); const b = this.toScreen(this.marquee.b);
      out += `<rect x="${Math.min(a.x, b.x)}" y="${Math.min(a.y, b.y)}" width="${Math.abs(b.x - a.x)}" height="${Math.abs(b.y - a.y)}" fill="rgba(13,153,255,0.08)" stroke="${accent}" stroke-width="1"/>`;
    }
    if (this.drawing?.preview) out += this.drawing.preview();
    // The group being edited: a dashed outline (Esc or the breadcrumb leaves it).
    const editing = this.groupEdit ? this.index.get(this.groupEdit) : null;
    if (editing?._box) { const a = this.toScreen(editing._box); out += `<rect class="group-edit-outline" x="${a.x - 3}" y="${a.y - 3}" width="${editing._box.width * this.zoom + 6}" height="${editing._box.height * this.zoom + 6}" fill="none" stroke="#9747FF" stroke-width="1.2" stroke-dasharray="5 4" rx="3"/>`; }
    this.renderBreadcrumb();
    if (this.measureLine) out += this.measurePreview(this.measureLine.a, this.measureLine.b);
    if (mode === 'prototype') out += this.prototypeOverlay(sel);
    if (this.api.settings().showComments !== false) out += this.commentPins();
    this.overlay.innerHTML = out;
  }

  outlineOf(n, color, width) {
    const m = multiply([this.zoom, 0, 0, this.zoom, this.cam.x, this.cam.y], n._m);
    const shape = n.type === 'TEXT' || n.type === 'GROUP' || FRAME_LIKE.has(n.type) || n.type === 'BOOLEAN' ? null : shapePath(n);
    if (shape && n.type !== 'RECTANGLE') return `<path d="${pathToD(shape)}" transform="matrix(${m.join(' ')})" fill="none" stroke="${color}" stroke-width="${width}" vector-effect="non-scaling-stroke"/>`;
    return `<rect width="${n.width}" height="${n.height}" transform="matrix(${m.join(' ')})" fill="none" stroke="${color}" stroke-width="${width}" vector-effect="non-scaling-stroke"/>`;
  }

  /** The handles: one rotated box for a single layer, the union box for several. */
  selectionFrame(sel) {
    if (sel.length === 1 && !(sel[0].type === 'LINE' || sel[0].type === 'ARROW')) {
      const n = sel[0];
      return { m: n._m, width: n.width, height: n.height, single: n };
    }
    const b = unionBoxes(sel.map((n) => n._box));
    return { m: [1, 0, 0, 1, b.x, b.y], width: b.width, height: b.height, single: sel.length === 1 ? sel[0] : null };
  }

  handlesSvg(sel) {
    const f = this.selectionFrame(sel);
    const locked = sel.some((n) => n.locked);
    const s = (x, y) => this.toScreen(apply(f.m, { x, y }));
    const corners = [s(0, 0), s(f.width, 0), s(f.width, f.height), s(0, f.height)];
    let out = `<polygon points="${corners.map((p) => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="var(--canvas-accent, #0D99FF)" stroke-width="1"/>`;
    if (locked) return out;
    const line = sel.length === 1 && (sel[0].type === 'LINE' || sel[0].type === 'ARROW');
    if (line) {
      const n = sel[0];
      for (const [k, p] of [['l0', { x: 0, y: n.height / 2 }], ['l1', { x: n.width, y: n.height / 2 }]]) { const q = this.toScreen(apply(n._m, p)); out += `<rect class="handle" data-handle="${k}" x="${q.x - HANDLE / 2}" y="${q.y - HANDLE / 2}" width="${HANDLE}" height="${HANDLE}" rx="1"/>`; }
      return out;
    }
    const pts = { nw: [0, 0], n: [f.width / 2, 0], ne: [f.width, 0], e: [f.width, f.height / 2], se: [f.width, f.height], s: [f.width / 2, f.height], sw: [0, f.height], w: [0, f.height / 2] };
    const small = Math.abs(corners[1].x - corners[0].x) + Math.abs(corners[1].y - corners[0].y) < 30;
    // Edge bands (resize along one side) and rotation zones outside the corners.
    const angle = Math.atan2(corners[1].y - corners[0].y, corners[1].x - corners[0].x) * 180 / Math.PI;
    for (const k of ['nw', 'ne', 'se', 'sw']) {
      const q = s(...pts[k]);
      out += `<circle class="rotate-zone" data-rotate="${k}" cx="${q.x}" cy="${q.y}" r="14" fill="transparent"/>`;
    }
    for (const [k, a, b] of [['n', corners[0], corners[1]], ['e', corners[1], corners[2]], ['s', corners[2], corners[3]], ['w', corners[3], corners[0]]]) out += `<line class="edge-handle edge-${k}" data-handle="${k}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="transparent" stroke-width="8" style="--rot:${angle}deg"/>`;
    for (const [k, p] of Object.entries(pts)) {
      if (small && k.length === 1) continue;
      if (k.length === 1) continue;
      const q = s(...p);
      out += `<rect class="handle handle-${k}" data-handle="${k}" x="${q.x - HANDLE / 2}" y="${q.y - HANDLE / 2}" width="${HANDLE}" height="${HANDLE}" rx="1.5" transform="rotate(${angle} ${q.x} ${q.y})"/>`;
    }
    // Corner radius handles on a single rectangle-like layer when it is big enough.
    if (f.single && ['RECTANGLE', 'FRAME', 'COMPONENT', 'INSTANCE'].includes(f.single.type) && f.single.width * this.zoom > 60 && f.single.height * this.zoom > 60 && !splitRef(f.single._ref).inInstance) {
      const r = Math.max(0, Math.min(f.single.cornerRadius ?? 0, Math.min(f.single.width, f.single.height) / 2));
      const off = Math.max(r, 12 / this.zoom);
      const q = s(off, off);
      out += `<circle class="radius-handle" data-radius="1" cx="${q.x}" cy="${q.y}" r="4"/>`;
    }
    return out;
  }

  sizeBadge(n) {
    const b = n._box;
    const p = this.toScreen({ x: b.x + b.width / 2, y: b.y + b.height });
    const text = n.layoutMode && n.layoutMode !== 'none' ? `${round(n.width, 1)} × ${round(n.height, 1)}` : `${round(n.width, 1)} × ${round(n.height, 1)}`;
    const w = text.length * 6.2 + 12;
    return `<g transform="translate(${p.x} ${p.y + 8})"><rect x="${-w / 2}" y="0" width="${w}" height="17" rx="3" fill="var(--canvas-accent, #0D99FF)"/><text x="0" y="12" text-anchor="middle" font-size="10.5" fill="#fff">${escapeHtml(text)}</text></g>`;
  }

  autoLayoutHints(n) {
    let out = '';
    const p = n.padding ?? {};
    const m = n._m;
    const rect = (x, y, w, h) => {
      if (w <= 0 || h <= 0) return '';
      const a = this.toScreen(apply(m, { x, y })); const b = this.toScreen(apply(m, { x: x + w, y: y + h }));
      return `<rect x="${Math.min(a.x, b.x)}" y="${Math.min(a.y, b.y)}" width="${Math.abs(b.x - a.x)}" height="${Math.abs(b.y - a.y)}" fill="rgba(242,72,34,0.12)" pointer-events="none"/>`;
    };
    if (this.dragging?.kind !== 'move') {
      out += rect(0, 0, n.width, p.t ?? 0) + rect(0, n.height - (p.b ?? 0), n.width, p.b ?? 0) + rect(0, 0, p.l ?? 0, n.height) + rect(n.width - (p.r ?? 0), 0, p.r ?? 0, n.height);
      const kids = (n.children ?? []).filter((c) => c.visible !== false && c.layoutPositioning !== 'absolute');
      for (let i = 0; i < kids.length - 1; i++) {
        const a = kids[i]; const b = kids[i + 1];
        if (n.layoutMode === 'horizontal' && b.x > a.x + a.width) out += rect(a.x + a.width, 0, b.x - a.x - a.width, n.height);
        if (n.layoutMode === 'vertical' && b.y > a.y + a.height) out += rect(0, a.y + a.height, n.width, b.y - a.y - a.height);
      }
    }
    return out;
  }

  // ───────────────────────── rulers

  renderRulers() {
    if (!this.tab || !this.api.settings().showRulers) return;
    const dpr = globalThis.devicePixelRatio || 1;
    const css = getComputedStyle(this.host);
    const text = css.getPropertyValue('--muted').trim() || '#888';
    const sel = unionBoxes(this.selection.map((ref) => this.index.get(ref)?._box).filter(Boolean));
    for (const [canvas, horizontal] of [[this.rulerH, true], [this.rulerV, false]]) {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      const g = canvas.getContext('2d');
      g.scale(dpr, dpr);
      g.clearRect(0, 0, rect.width, rect.height);
      const length = horizontal ? rect.width : rect.height;
      const offset = horizontal ? this.cam.x : this.cam.y;
      // Selection extent highlighted.
      if (sel) {
        const a = (horizontal ? sel.x : sel.y) * this.zoom + offset;
        const b = (horizontal ? sel.x + sel.width : sel.y + sel.height) * this.zoom + offset;
        g.fillStyle = 'rgba(13,153,255,0.18)';
        if (horizontal) g.fillRect(a, 0, b - a, rect.height); else g.fillRect(0, a, rect.width, b - a);
      }
      // A 1-2-5 step of any size (0.001 px … millions), so the numbers stay readable at every zoom.
      const step = rulerStep(this.zoom);
      const first = Math.floor(-offset / this.zoom / step);
      g.strokeStyle = text; g.fillStyle = text; g.lineWidth = 1; g.font = '9px sans-serif';
      for (let i = first * 5; ; i += 1) {
        const v = (i / 5) * step;
        const pos = Math.round(v * this.zoom + offset) + 0.5;
        if (pos > length) break;
        const major = i % 5 === 0;
        const len = major ? 8 : 3;
        g.beginPath();
        if (horizontal) { g.moveTo(pos, rect.height); g.lineTo(pos, rect.height - len); } else { g.moveTo(rect.width, pos); g.lineTo(rect.width - len, pos); }
        g.stroke();
        if (major) {
          const label = formatRulerValue(v, step);
          if (horizontal) g.fillText(label, pos + 2, 9);
          else { g.save(); g.translate(9, pos - 2); g.rotate(-Math.PI / 2); g.fillText(label, 0, 0); g.restore(); }
        }
      }
    }
  }

  /** Drag from a ruler: a new guide on the page. */
  dragNewGuide(event, axis) {
    if (!this.tab || event.button !== 0) return;
    event.preventDefault();
    const id = newId('g');
    const move = (e) => {
      const p = this.toPage(e.clientX, e.clientY);
      this.guidePreview = { id, axis, value: Math.round(axis === 'x' ? p.x : p.y) };
      this.page.guides = [...(this.page.guides ?? []).filter((g) => g.id !== id), this.guidePreview];
      this.renderOverlay();
    };
    const before = this.tab.begin();
    const up = (e) => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      const r = this.viewport.getBoundingClientRect();
      const inside = e.clientX > r.left && e.clientY > r.top;
      if (!inside) this.page.guides = (this.page.guides ?? []).filter((g) => g.id !== id);
      this.tab.commit(this.api.t('op.guide'), before);
      this.api.afterChange();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  // ───────────────────────── hit testing

  /** The deepest layer reference under the pointer (or null). */
  deepestRefAt(event) {
    const els = document.elementsFromPoint(event.clientX, event.clientY);
    for (const el of els) {
      if (!this.svg.contains(el)) continue;
      const g = el.closest('[data-ref]');
      if (g) {
        const ref = g.getAttribute('data-ref');
        const n = this.index.get(ref);
        if (n && !n.locked && n.visible !== false) return ref;
      }
    }
    return null;
  }

  /**
   * The layer a click selects: children of top-level frames and sections are picked directly; groups,
   * nested frames and instances are entered with a double click (or Ctrl/⌘ for the deepest layer).
   */
  pickRef(deepest, { deep = false, context = null, levelOfSelection = true } = {}) {
    if (!deepest) return null;
    if (deep) return deepest;
    const chain = [];
    for (let n = this.index.get(deepest); n; n = n._parent) chain.unshift(n);
    let at = 0;
    if (!context && this.groupEdit) {
      if (chain.some((n) => n._ref === this.groupEdit)) context = this.groupEdit;
      else { this.groupEdit = null; this.renderBreadcrumb(); }
    }
    if (context) {
      const i = chain.findIndex((n) => n._ref === context);
      if (i >= 0 && i < chain.length - 1) at = i + 1;
      else if (i === chain.length - 1) return context;
    } else if (levelOfSelection) {
      // Sibling of the current selection: stay at that level.
      const selParents = new Set(this.selection.map((ref) => this.index.get(ref)?._parent?._ref).filter(Boolean));
      const j = chain.findIndex((n) => selParents.has(n._ref));
      if (j >= 0 && j < chain.length - 1) return chain[j + 1]._ref;
    }
    while (at < chain.length - 1 && (chain[at].type === 'SECTION' || (isTopFrame(chain[at]) && chain[at].type !== 'INSTANCE' && chain[at].type !== 'COMPONENT_SET'))) at += 1;
    if (chain[at - 1]?.type === 'COMPONENT_SET' || chain[at]?.type === 'COMPONENT_SET') { const k = chain.findIndex((n) => n.type === 'COMPONENT'); if (k >= 0 && !context) return chain[k]._ref; }
    return chain[at]._ref;
  }

  /** Whether a click selects the layer under the pointer itself (Settings › deepSelect, on by default). */
  deepSelectOn() {
    return this.api.settings()?.deepSelect !== false;
  }

  /**
   * The layer a click on the canvas selects. With deepSelect: the layer under the pointer itself, so every
   * element is picked on the canvas like in the layer tree; Ctrl / ⌘ picks its frame or group (pickRef).
   * Without: frames and groups first, Ctrl / ⌘ for the deepest layer.
   */
  clickRef(deepest, event) {
    const mod = event.ctrlKey || event.metaKey;
    if (!this.deepSelectOn()) return this.pickRef(deepest, { deep: mod });
    if (!deepest || !mod) return deepest;
    // Ctrl / ⌘: the frame or group the layer is in (one level up from what is selected inside it).
    const selected = this.selection.length === 1 ? this.selection[0] : null;
    let ref = this.pickRef(deepest, { context: this.groupEdit, levelOfSelection: false });
    if (ref === deepest || ref === selected) {
      const inside = selected && this.isInside(deepest, selected) ? selected : deepest;
      ref = this.index.get(inside)?._parent?._ref ?? ref;
    }
    return ref;
  }

  /** Whether `ref` is `holder` or a layer inside it. */
  isInside(ref, holder) {
    for (let n = this.index.get(ref); n; n = n._parent) if (n._ref === holder) return true;
    return false;
  }

  /** The selected layer that `ref` is inside of (or null). */
  selectedAncestor(ref) {
    const selected = new Set(this.selection);
    for (let n = this.index.get(ref)?._parent; n; n = n._parent) if (selected.has(n._ref)) return n._ref;
    return null;
  }

  onHover(event) {
    if (this.dragging || this.drawing) return;
    if (event.target.closest?.('.handle, .rotate-zone, .edge-handle')) return;
    const deepest = this.deepestRefAt(event);
    const ref = this.clickRef(deepest, event);
    const p = this.toPage(event.clientX, event.clientY);
    this.api.pointerAt?.(p);
    let measures = null;
    const mode = this.api.mode?.() ?? 'design';
    if ((event.altKey || mode === 'inspect') && this.selection.length) {
      const a = unionBoxes(this.selection.map((r) => this.index.get(r)?._box).filter(Boolean));
      const b = ref && !this.selection.includes(ref) ? this.index.get(ref)?._box : this.index.get(this.selection[0])?._parent?._box;
      if (a && b) measures = measureBetween(a, b);
    }
    if (ref !== this.hover || measures || this.measures) { this.hover = ref; this.measures = measures; this.renderOverlay(); }
  }

  // ───────────────────────── pointer gestures

  onPointerDown(event) {
    if (!this.tab) return;
    this.viewport.focus({ preventScroll: true });
    if (this.textEdit && event.target !== this.editor) this.finishText();
    // Middle button, space or the hand tool: pan.
    const tool = this.api.tool();
    if (event.button === 1 || (event.button === 0 && (this.spaceDown || tool === 'hand'))) return this.panGesture(event);
    if (event.button !== 0) return undefined;
    if (this.measureLine) { this.measureLine = null; this.renderOverlay(); }
    if (tool === 'measure') return this.measureGesture(event);
    if (tool === 'eraser') return this.eraseGesture(event);
    if (tool === 'eyedropper') { event.preventDefault(); const ref = this.pickRef(this.deepestRefAt(event), { deep: true }); this.api.pickColor?.(ref, this.toPage(event.clientX, event.clientY)); return undefined; }
    if (TOOLS[tool]?.paint) return this.pencilDown(event, TOOLS[tool].paint);
    const label = event.target.closest?.('[data-label-ref]');
    if (label) return this.pressLayer(event, label.dataset.labelRef);
    const guide = event.target.closest?.('[data-guide]');
    if (guide) return this.moveGuide(event, guide.dataset.guide);
    const pin = event.target.closest?.('[data-comment]');
    if (pin) { event.preventDefault(); this.api.openComment?.(pin.dataset.comment); return undefined; }
    const link = event.target.closest?.('[data-link-handle]');
    if (link) return this.dragLink(event, link.dataset.linkHandle);
    if (this.vectorEdit) return this.vectorPointerDown(event);
    if (tool === 'comment') return this.placeComment(event);
    if (tool === 'pen') return this.penDown(event);
    if (tool === 'pencil') return this.pencilDown(event);
    if (TOOLS[tool]?.create) return this.drawShape(event, TOOLS[tool].create, tool);
    if (tool === 'image') { this.api.placeImage?.(this.toPage(event.clientX, event.clientY)); return undefined; }
    const handle = event.target.closest?.('[data-handle]');
    if (handle) return this.resizeGesture(event, handle.dataset.handle, tool === 'scale');
    if (event.target.closest?.('[data-radius]')) return this.radiusGesture(event);
    const rotateZone = event.target.closest?.('[data-rotate]');
    if (rotateZone) return this.rotateGesture(event);
    const deepest = this.deepestRefAt(event);
    const ref = this.clickRef(deepest, event);
    if (!ref) return this.marqueeGesture(event);
    return this.pressLayer(event, ref);
  }

  panGesture(event) {
    event.preventDefault();
    let last = { x: event.clientX, y: event.clientY };
    this.viewport.classList.add('panning');
    const move = (e) => { this.panBy(e.clientX - last.x, e.clientY - last.y); last = { x: e.clientX, y: e.clientY }; };
    const up = () => { window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true); this.viewport.classList.remove('panning'); this.renderRulers(); };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  /** Press on a layer: select it (shift adds / removes), then drag to move (Alt+drag copies). */
  pressLayer(event, ref) {
    event.preventDefault();
    let selection = this.selection;
    if (event.shiftKey) {
      selection = selection.includes(ref) ? selection.filter((r) => r !== ref) : [...selection, ref];
      this.api.select(selection);
      return undefined;
    }
    if (!selection.includes(ref)) {
      // Inside a selected frame or group: a drag still moves what is selected, a click selects the layer.
      if (this.deepSelectOn() && this.selectedAncestor(ref)) return this.moveGesture(event, selection, () => this.api.select([ref]));
      selection = [ref];
      this.api.select(selection);
    }
    return this.moveGesture(event, selection);
  }

  /** Moves the selected layers with smart guides; Alt at the start duplicates them; Shift locks an axis.
   * `onClick`: what a press without a drag does. */
  moveGesture(event, refs, onClick = null) {
    const start = this.toPage(event.clientX, event.clientY);
    const movable = refs.map((ref) => this.index.get(ref)).filter((n) => n && !n.locked && !splitRef(n._ref).inInstance);
    if (!movable.length) {
      if (onClick) window.addEventListener('pointerup', () => onClick(), { once: true, capture: true });
      return;
    }
    let before = null;
    let originals = null;
    let ids = movable.map((n) => n._ref);
    const startBox = unionBoxes(movable.map((n) => n._box));
    let moved = false;
    // Pointer events come faster than frames: the layers move (and the page is drawn) once a frame, to the
    // latest pointer place; the release applies what is still waiting first.
    let waiting = null;
    let frame = 0;
    const later = (e) => {
      waiting = e;
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; const next = waiting; waiting = null; if (next) move(next); });
    };
    const flush = () => { if (frame) cancelAnimationFrame(frame); frame = 0; const next = waiting; waiting = null; if (next) move(next); };
    const move = (e) => {
      const p = this.toPage(e.clientX, e.clientY);
      let dx = p.x - start.x; let dy = p.y - start.y;
      if (!moved && Math.hypot(dx * this.zoom, dy * this.zoom) < 3) return;
      if (!moved) {
        moved = true;
        before = this.tab.begin();
        if (e.altKey) ids = this.api.duplicateInPlace(ids);
        originals = new Map(ids.map((id) => { const n = findNode(this.doc, id); return [id, { x: n.x, y: n.y }]; }));
        this.dragging = { kind: 'move' };
      }
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const snapped = this.snapMove(startBox, dx, dy, new Set(ids), !e.ctrlKey && !e.metaKey);
      dx = snapped.dx; dy = snapped.dy;
      this.guides = snapped.guides;
      for (const id of ids) {
        const n = findNode(this.doc, id);
        const o = originals.get(id);
        const at = locate(this.doc, id);
        const parentM = at.parent ? this.index.get(at.parent.id)?._m : null;
        const local = parentM ? applyLinear(invert(parentM), { x: dx, y: dy }) : { x: dx, y: dy };
        n.x = round(o.x + local.x, 2);
        n.y = round(o.y + local.y, 2);
      }
      this.tab.touch();
      this.render();
      this.api.liveChange?.();
    };
    const up = (e) => {
      window.removeEventListener('pointermove', later, true);
      window.removeEventListener('pointerup', up, true);
      flush();
      this.dragging = null;
      this.guides = [];
      if (!moved) { if (onClick) onClick(); else this.renderOverlay(); return; }
      // Dropped into another frame (or out of one): the layers change parent, staying where they are.
      this.api.reparentOnDrop?.(ids, this.toPage(e.clientX, e.clientY));
      this.tab.commit(this.api.t('op.move'), before);
      this.api.afterChange();
      this.api.select(ids.map((id) => id));
    };
    window.addEventListener('pointermove', later, true);
    window.addEventListener('pointerup', up, true);
  }

  /** Snaps a moving box to edges and centres of other layers nearby; returns the corrected delta and guide lines. */
  snapMove(box, dx, dy, exclude, enabled = true) {
    const settings = this.api.settings();
    const guides = [];
    if (!enabled || settings.snapToObjects === false) {
      return { dx: this.snapCoord(box.x + dx) - box.x, dy: this.snapCoord(box.y + dy) - box.y, guides };
    }
    const tol = SNAP_PX / this.zoom;
    const targets = this.snapTargets(exclude);
    const moving = { x: box.x + dx, y: box.y + dy, width: box.width, height: box.height };
    const xs = [moving.x, moving.x + moving.width / 2, moving.x + moving.width];
    const ys = [moving.y, moving.y + moving.height / 2, moving.y + moving.height];
    let bestX = null; let bestY = null;
    for (const t of targets) {
      for (const tx of [t.x, t.x + t.width / 2, t.x + t.width]) for (const mx of xs) { const d = tx - mx; if (Math.abs(d) <= tol && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d, x: tx, t }; }
      for (const ty of [t.y, t.y + t.height / 2, t.y + t.height]) for (const my of ys) { const d = ty - my; if (Math.abs(d) <= tol && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, y: ty, t }; }
    }
    for (const g of this.page.guides ?? []) {
      if (g.axis === 'x') for (const mx of xs) { const d = g.value - mx; if (Math.abs(d) <= tol && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d, x: g.value, t: null }; }
      if (g.axis === 'y') for (const my of ys) { const d = g.value - my; if (Math.abs(d) <= tol && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, y: g.value, t: null }; }
    }
    let ndx = dx; let ndy = dy;
    if (bestX) ndx += bestX.d; else ndx = this.snapCoord(box.x + dx) - box.x;
    if (bestY) ndy += bestY.d; else ndy = this.snapCoord(box.y + dy) - box.y;
    const fin = { x: box.x + ndx, y: box.y + ndy, width: box.width, height: box.height };
    if (bestX) {
      const t = bestX.t ?? fin;
      guides.push({ a: { x: bestX.x, y: Math.min(fin.y, t.y) }, b: { x: bestX.x, y: Math.max(fin.y + fin.height, t.y + t.height) } });
    }
    if (bestY) {
      const t = bestY.t ?? fin;
      guides.push({ a: { x: Math.min(fin.x, t.x), y: bestY.y }, b: { x: Math.max(fin.x + fin.width, t.x + t.width), y: bestY.y } });
    }
    // Equal spacing: the distance to the nearest neighbour on each side.
    for (const t of targets) {
      const overlapY = Math.max(fin.y, t.y) < Math.min(fin.y + fin.height, t.y + t.height);
      if (overlapY && bestX) {
        const gap = t.x > fin.x + fin.width ? t.x - fin.x - fin.width : fin.x > t.x + t.width ? fin.x - t.x - t.width : null;
        if (gap !== null && gap < 400 / this.zoom && gap > 0) { const y = Math.max(fin.y, t.y) + 6 / this.zoom; const x1 = t.x > fin.x ? fin.x + fin.width : t.x + t.width; guides.push({ a: { x: x1, y }, b: { x: x1 + gap, y }, label: String(round(gap, 0)) }); break; }
      }
    }
    return { dx: ndx, dy: ndy, guides };
  }

  /** Boxes to snap to: siblings and their parent (the frame they are in), top-level frames. */
  snapTargets(exclude) {
    const list = [];
    const visit = (n) => {
      if (exclude.has(n._ref) || n.visible === false) return;
      list.push(n._box);
      if (FRAME_LIKE.has(n.type) || n.type === 'GROUP') for (const c of n.children ?? []) visit(c);
    };
    for (const r of this.resolved) visit(r);
    // Only those near the view: far layers make snapping slow and surprising.
    const vr = this.viewport.getBoundingClientRect();
    const a = this.toPage(vr.left, vr.top); const b = this.toPage(vr.right, vr.bottom);
    return list.filter((t) => t.x < b.x && t.x + t.width > a.x && t.y < b.y && t.y + t.height > a.y).slice(0, 600);
  }

  marqueeGesture(event) {
    const start = this.toPage(event.clientX, event.clientY);
    const base = event.shiftKey ? [...this.selection] : [];
    if (!event.shiftKey) this.api.select([]);
    const move = (e) => {
      this.marquee = { a: start, b: this.toPage(e.clientX, e.clientY) };
      const box = { x: Math.min(start.x, this.marquee.b.x), y: Math.min(start.y, this.marquee.b.y), width: Math.abs(this.marquee.b.x - start.x), height: Math.abs(this.marquee.b.y - start.y) };
      const hits = [];
      // Top-level layers, and the children of top-level frames the box starts inside.
      const inside = this.resolved.find((r) => FRAME_LIKE.has(r.type) && pointIn(r._box, start));
      const pool = inside ? inside.children ?? [] : this.resolved;
      for (const n of pool) if (n.visible !== false && !n.locked && intersectsBox(n._box, box)) hits.push(n._ref);
      this.api.select([...new Set([...base, ...hits])], { quiet: true });
      this.renderOverlay();
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      this.marquee = null;
      this.api.select(this.selection);
      this.renderOverlay();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  /**
   * Resizes with a handle. One layer: in its own (rotated) axes; several: their union box, each layer
   * scaled into it. Shift keeps proportions, Alt resizes from the centre; the scale tool (K) scales
   * strokes, text and effects too.
   */
  resizeGesture(event, handle, scaleTool = false) {
    event.preventDefault();
    event.stopPropagation();
    const sel = this.selection.map((ref) => this.index.get(ref)).filter((n) => n && !n.locked);
    if (!sel.length) return;
    if (handle === 'l0' || handle === 'l1') return this.lineEndGesture(event, sel[0], handle);
    const frame = this.selectionFrame(sel);
    const inv = invert(frame.m);
    const before = this.tab.begin();
    const originals = new Map(sel.map((n) => [n._ref, JSON.parse(JSON.stringify(findNode(this.doc, splitRef(n._ref).id)))]));
    const W = frame.width; const H = frame.height;
    const hx = handle.includes('w') ? -1 : handle.includes('e') ? 1 : 0;
    const hy = handle.includes('n') ? -1 : handle.includes('s') ? 1 : 0;
    this.dragging = { kind: 'resize' };
    const move = (e) => {
      const p = apply(inv, this.toPage(e.clientX, e.clientY));
      const fromCenter = e.altKey;
      let x0 = 0; let y0 = 0; let x1 = W; let y1 = H;
      if (hx < 0) x0 = p.x; if (hx > 0) x1 = p.x;
      if (hy < 0) y0 = p.y; if (hy > 0) y1 = p.y;
      if (fromCenter) { if (hx) { const d = hx > 0 ? x1 - W : -x0; x0 = -d; x1 = W + d; } if (hy) { const d = hy > 0 ? y1 - H : -y0; y0 = -d; y1 = H + d; } }
      if (e.shiftKey || scaleTool || (frame.single?.constrainProportions)) {
        const sx = (x1 - x0) / (W || 1); const sy = (y1 - y0) / (H || 1);
        const s = hx && hy ? (Math.abs(sx) > Math.abs(sy) ? sx : sy) : hx ? sx : sy;
        const nw = W * s; const nh = H * s;
        if (hx < 0) x0 = x1 - nw; else if (hx > 0) x1 = x0 + nw; else { const c = W / 2; x0 = c - nw / 2; x1 = c + nw / 2; }
        if (hy < 0) y0 = y1 - nh; else if (hy > 0) y1 = y0 + nh; else { const c = H / 2; y0 = c - nh / 2; y1 = c + nh / 2; }
      }
      // Snap the moving edges to whole pixels in the page (unrotated case).
      if (!frame.single?.rotation && (this.api.settings().snapToPixel !== false || this.api.settings().snapToGrid)) {
        const ox = frame.m[4]; const oy = frame.m[5];
        if (hx < 0) x0 = this.snapCoord(ox + x0) - ox; if (hx > 0) x1 = this.snapCoord(ox + x1) - ox;
        if (hy < 0) y0 = this.snapCoord(oy + y0) - oy; if (hy > 0) y1 = this.snapCoord(oy + y1) - oy;
      }
      this.applyResize(sel, originals, frame, { x0, y0, x1, y1 }, scaleTool);
      this.tab.touch();
      this.render();
      this.api.liveChange?.();
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      this.dragging = null;
      this.tab.commit(this.api.t(scaleTool ? 'op.scale' : 'op.resize'), before);
      this.api.afterChange();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  /** Writes a resize of the selection frame (new box x0…x1, y0…y1 in the frame's axes) into the layers. */
  applyResize(sel, originals, frame, box, scaleContent) {
    const W = frame.width || 1; const H = frame.height || 1;
    const nw = box.x1 - box.x0; const nh = box.y1 - box.y0;
    for (const r of sel) {
      const { id, inInstance } = splitRef(r._ref);
      if (inInstance) continue;
      const node = findNode(this.doc, id);
      const o = originals.get(r._ref);
      Object.assign(node, JSON.parse(JSON.stringify(o)));
      if (frame.single) {
        // In the layer's axes: size, flips, and the new origin moved back into the parent's space.
        const w = Math.abs(nw); const h = Math.abs(nh);
        const flipX = nw < 0; const flipY = nh < 0;
        const ox = Math.min(box.x0, box.x1); const oy = Math.min(box.y0, box.y1);
        resizeNode(node, Math.max(0.01, w), Math.max(0.01, h), { scaleContent, measure: this.api.measure });
        if (flipX) node.flipX = !o.flipX;
        if (flipY) node.flipY = !o.flipY;
        // Keep the rotation about the new centre: the new box's centre in the parent's coordinates.
        const mOld = nodeMatrix(o);
        const c = apply(mOld, { x: ox + w / 2, y: oy + h / 2 });
        node.x = round(c.x - w / 2, 2);
        node.y = round(c.y - h / 2, 2);
        if (node.type === 'TEXT' && !scaleContent) node.textAutoResize = hasW(box, W) && Math.abs(nh - H) < 0.01 ? (o.textAutoResize === 'width' ? 'height' : o.textAutoResize) : 'none';
      } else {
        // Several layers: each scales and moves with the union box (page axes).
        const sx = nw / W; const sy = nh / H;
        const b = r._box;
        const relX = b.x - frame.m[4]; const relY = b.y - frame.m[5];
        const nbx = frame.m[4] + box.x0 + relX * sx; const nby = frame.m[5] + box.y0 + relY * sy;
        const parentM = r._parent?._m;
        const dx = nbx - b.x; const dy = nby - b.y;
        const local = parentM ? applyLinear(invert(parentM), { x: dx, y: dy }) : { x: dx, y: dy };
        const w = Math.max(0.01, Math.abs(o.width * sx)); const h = Math.max(0.01, Math.abs(o.height * sy));
        resizeNode(node, w, h, { scaleContent, measure: this.api.measure });
        node.x = round(o.x + local.x, 2);
        node.y = round(o.y + local.y, 2);
      }
    }
  }

  lineEndGesture(event, n, handle) {
    const before = this.tab.begin();
    const node = findNode(this.doc, splitRef(n._ref).id);
    const parentInv = n._parent ? invert(n._parent._m) : [1, 0, 0, 1, 0, 0];
    const a0 = apply(n._m, { x: 0, y: n.height / 2 }); const b0 = apply(n._m, { x: n.width, y: n.height / 2 });
    this.dragging = { kind: 'line' };
    const move = (e) => {
      let p = this.toPage(e.clientX, e.clientY);
      const fixed = handle === 'l0' ? b0 : a0;
      if (e.shiftKey) { const ang = Math.round(Math.atan2(p.y - fixed.y, p.x - fixed.x) / (Math.PI / 4)) * (Math.PI / 4); const len = Math.hypot(p.x - fixed.x, p.y - fixed.y); p = { x: fixed.x + Math.cos(ang) * len, y: fixed.y + Math.sin(ang) * len }; }
      const a = apply(parentInv, handle === 'l0' ? p : a0); const b = apply(parentInv, handle === 'l0' ? b0 : p);
      setLine(node, a, b);
      this.tab.touch();
      this.render();
    };
    const up = () => { window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true); this.dragging = null; this.tab.commit(this.api.t('op.resize'), before); this.api.afterChange(); };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  rotateGesture(event) {
    event.preventDefault();
    const sel = this.selection.map((ref) => this.index.get(ref)).filter((n) => n && !n.locked && !splitRef(n._ref).inInstance);
    if (!sel.length) return;
    const box = unionBoxes(sel.map((n) => n._box));
    const center = sel.length === 1 ? apply(sel[0]._m, { x: sel[0].width / 2, y: sel[0].height / 2 }) : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const p0 = this.toPage(event.clientX, event.clientY);
    const a0 = Math.atan2(p0.y - center.y, p0.x - center.x);
    const before = this.tab.begin();
    const originals = new Map(sel.map((n) => [n._ref, { ...findNode(this.doc, n._ref) }]));
    this.dragging = { kind: 'rotate' };
    const move = (e) => {
      const p = this.toPage(e.clientX, e.clientY);
      let deg = ((Math.atan2(p.y - center.y, p.x - center.x) - a0) * 180) / Math.PI;
      if (e.shiftKey) deg = Math.round(deg / 15) * 15;
      for (const n of sel) {
        const o = originals.get(n._ref);
        const node = findNode(this.doc, n._ref);
        // Rotation in our model is counter-clockwise positive; the screen angle is clockwise.
        node.rotation = normalizeDeg((o.rotation ?? 0) - deg);
        // Several layers turn about the common centre: move each one's centre around it.
        const c = apply(n._m, { x: n.width / 2, y: n.height / 2 });
        const rc = apply(rotate(deg, center.x, center.y), c);
        const parentInv = n._parent ? invert(n._parent._m) : [1, 0, 0, 1, 0, 0];
        const lc = apply(parentInv, rc);
        node.x = round(lc.x - o.width / 2, 2);
        node.y = round(lc.y - o.height / 2, 2);
      }
      this.tab.touch();
      this.render();
      this.guides = [];
      this.api.liveChange?.();
    };
    const up = () => { window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true); this.dragging = null; this.tab.commit(this.api.t('op.rotate'), before); this.api.afterChange(); };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  radiusGesture(event) {
    event.preventDefault();
    const n = this.index.get(this.selection[0]);
    if (!n) return;
    const before = this.tab.begin();
    const node = findNode(this.doc, n._ref);
    const inv = invert(n._m);
    const move = (e) => {
      const p = apply(inv, this.toPage(e.clientX, e.clientY));
      const r = Math.max(0, Math.min(Math.min(n.width, n.height) / 2, Math.round((p.x + p.y) / 2)));
      node.cornerRadius = r;
      delete node.cornerRadii;
      this.tab.touch();
      this.render();
      this.api.liveChange?.();
    };
    const up = () => { window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true); this.tab.commit(this.api.t('op.radius'), before); this.api.afterChange(); };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  moveGuide(event, id) {
    event.preventDefault();
    const guide = (this.page.guides ?? []).find((g) => g.id === id);
    if (!guide) return;
    const before = this.tab.begin();
    const move = (e) => { const p = this.toPage(e.clientX, e.clientY); guide.value = Math.round(guide.axis === 'x' ? p.x : p.y); this.renderOverlay(); };
    const up = (e) => {
      window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true);
      const r = this.viewport.getBoundingClientRect();
      if ((guide.axis === 'x' && e.clientX < r.left) || (guide.axis === 'y' && e.clientY < r.top)) this.page.guides = this.page.guides.filter((g) => g.id !== id);
      this.tab.commit(this.api.t('op.guide'), before);
      this.api.afterChange();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  // ───────────────────────── creating layers

  /** The frame a new layer goes into: the deepest frame under the point (not inside instances). */
  containerAt(p, exclude = new Set()) {
    let best = null;
    const visit = (n) => {
      if (n.visible === false || exclude.has(n._ref) || splitRef(n._ref).inInstance) return;
      if ((FRAME_LIKE.has(n.type) && n.type !== 'INSTANCE' && n.type !== 'COMPONENT_SET') && pointInNode(n, p)) {
        best = n;
        for (const c of n.children ?? []) visit(c);
      } else if (n.type === 'SECTION' && pointIn(n._box, p)) {
        best = n;
        for (const c of n.children ?? []) visit(c);
      }
    };
    for (const r of this.resolved) visit(r);
    return best;
  }

  drawShape(event, type, toolId) {
    event.preventDefault();
    const start = this.snapPoint(this.toPage(event.clientX, event.clientY), event);
    let current = start;
    let dragged = false;
    const preset = TOOLS[toolId]?.preset ?? null;
    const container = type === 'SECTION' || preset === 'screen' ? null : this.containerAt(start);
    this.drawing = {
      preview: () => {
        if (!dragged) return '';
        const a = this.toScreen(start); const b = this.toScreen(current);
        if (type === 'LINE' || type === 'ARROW') return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="var(--canvas-accent, #0D99FF)" stroke-width="1.5"/>`;
        const x = Math.min(a.x, b.x); const y = Math.min(a.y, b.y);
        const shape = type === 'ELLIPSE' ? `<ellipse cx="${x + Math.abs(b.x - a.x) / 2}" cy="${y + Math.abs(b.y - a.y) / 2}" rx="${Math.abs(b.x - a.x) / 2}" ry="${Math.abs(b.y - a.y) / 2}"` : `<rect x="${x}" y="${y}" width="${Math.abs(b.x - a.x)}" height="${Math.abs(b.y - a.y)}"`;
        return `${shape} fill="rgba(13,153,255,0.08)" stroke="var(--canvas-accent, #0D99FF)" stroke-width="1"/><text x="${x + Math.abs(b.x - a.x) / 2}" y="${y + Math.abs(b.y - a.y) + 16}" text-anchor="middle" font-size="10.5" fill="var(--canvas-accent, #0D99FF)">${Math.round(Math.abs(current.x - start.x))} × ${Math.round(Math.abs(current.y - start.y))}</text>`;
      },
    };
    const move = (e) => {
      let p = this.snapPoint(this.toPage(e.clientX, e.clientY), e);
      if (!dragged && Math.hypot((p.x - start.x) * this.zoom, (p.y - start.y) * this.zoom) < 3) return;
      dragged = true;
      if (e.shiftKey) {
        if (type === 'LINE' || type === 'ARROW') { const ang = Math.round(Math.atan2(p.y - start.y, p.x - start.x) / (Math.PI / 4)) * (Math.PI / 4); const len = Math.hypot(p.x - start.x, p.y - start.y); p = { x: start.x + Math.cos(ang) * len, y: start.y + Math.sin(ang) * len }; } else { const s = Math.max(Math.abs(p.x - start.x), Math.abs(p.y - start.y)); p = { x: start.x + Math.sign(p.x - start.x || 1) * s, y: start.y + Math.sign(p.y - start.y || 1) * s }; }
      }
      if (e.altKey && type !== 'LINE' && type !== 'ARROW') p = { x: p.x, y: p.y, fromCenter: true };
      current = p;
      this.renderOverlay();
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      this.drawing = null;
      let box;
      if (!dragged) {
        const size = preset ? { width: PRESET_SIZES[preset][0], height: PRESET_SIZES[preset][1] } : type === 'TEXT' ? null : type === 'LINE' || type === 'ARROW' ? { width: 100, height: 0 } : type === 'FRAME' ? { width: 100, height: 100 } : type === 'SECTION' ? { width: 400, height: 300 } : { width: 100, height: 100 };
        box = size ? { x: start.x, y: start.y, ...size } : { x: start.x, y: start.y, width: 0, height: 0 };
      } else if (current.fromCenter) {
        const w = Math.abs(current.x - start.x); const h = Math.abs(current.y - start.y);
        box = { x: start.x - w, y: start.y - h, width: w * 2, height: h * 2 };
      } else box = { x: Math.min(start.x, current.x), y: Math.min(start.y, current.y), width: Math.abs(current.x - start.x), height: Math.abs(current.y - start.y) };
      const line = type === 'LINE' || type === 'ARROW' ? { a: start, b: dragged ? current : { x: start.x + 100, y: start.y } } : null;
      const ref = this.api.createLayer(type, box, { container: container?._ref ?? null, line, autoWidth: type === 'TEXT' && !dragged, tool: toolId });
      this.renderOverlay();
      if (type === 'TEXT' && ref) setTimeout(() => this.startText(ref, { selectAll: true }), 0);
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  /** Pixel snapping (and object snapping of the pointer) while drawing. */
  snapPoint(p, event) {
    if (event?.ctrlKey || event?.metaKey) return p;
    const tol = SNAP_PX / this.zoom;
    let { x, y } = p;
    let sx = false; let sy = false;
    for (const t of this.snapTargets(new Set())) {
      for (const tx of [t.x, t.x + t.width / 2, t.x + t.width]) if (!sx && Math.abs(tx - x) <= tol) { x = tx; sx = true; }
      for (const ty of [t.y, t.y + t.height / 2, t.y + t.height]) if (!sy && Math.abs(ty - y) <= tol) { y = ty; sy = true; }
    }
    if (!sx) x = this.snapCoord(x);
    if (!sy) y = this.snapCoord(y);
    return { x, y };
  }

  // ───────────────────────── pen and pencil

  penDown(event) {
    event.preventDefault();
    const p = this.snapPoint(this.toPage(event.clientX, event.clientY), event);
    if (!this.pen) this.pen = { nodes: [], closed: false };
    const pen = this.pen;
    const first = pen.nodes[0];
    if (first && pen.nodes.length > 2 && Math.hypot((first.x - p.x) * this.zoom, (first.y - p.y) * this.zoom) < 8) { pen.closed = true; this.finishPen(); return; }
    const node = pathNode(p.x, p.y);
    pen.nodes.push(node);
    this.drawing = { preview: () => this.penPreview() };
    // Dragging pulls out symmetric handles (a curve).
    const move = (e) => {
      const q = this.toPage(e.clientX, e.clientY);
      if (Math.hypot((q.x - p.x) * this.zoom, (q.y - p.y) * this.zoom) < 2) return;
      node.out = { x: q.x, y: q.y };
      node.in = { x: 2 * p.x - q.x, y: 2 * p.y - q.y };
      this.renderOverlay();
    };
    const up = () => { window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true); this.renderOverlay(); };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    this.renderOverlay();
  }

  penPreview() {
    const pen = this.pen;
    if (!pen?.nodes.length) return '';
    const m = [this.zoom, 0, 0, this.zoom, this.cam.x, this.cam.y];
    const d = pathToD({ subpaths: [{ closed: false, nodes: pen.nodes }] });
    let out = `<path d="${d}" transform="matrix(${m.join(' ')})" fill="none" stroke="var(--canvas-accent, #0D99FF)" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`;
    for (const n of pen.nodes) {
      const q = this.toScreen(n);
      if (n.out) { const o = this.toScreen(n.out); const i = this.toScreen(n.in); out += `<line x1="${i.x}" y1="${i.y}" x2="${o.x}" y2="${o.y}" stroke="var(--canvas-accent, #0D99FF)"/><circle cx="${o.x}" cy="${o.y}" r="3" fill="#fff" stroke="var(--canvas-accent, #0D99FF)"/><circle cx="${i.x}" cy="${i.y}" r="3" fill="#fff" stroke="var(--canvas-accent, #0D99FF)"/>`; }
      out += `<rect x="${q.x - 3.5}" y="${q.y - 3.5}" width="7" height="7" fill="#fff" stroke="var(--canvas-accent, #0D99FF)"/>`;
    }
    return out;
  }

  /** Ends the pen path (Enter, Escape, a click on the first point) and makes it a vector layer. */
  finishPen() {
    const pen = this.pen;
    this.pen = null;
    this.drawing = null;
    if (!pen || pen.nodes.length < 2) { this.renderOverlay(); return; }
    this.api.createVector({ subpaths: [{ closed: pen.closed, nodes: pen.nodes }] }, { name: 'Vector', closed: pen.closed });
  }

  pencilDown(event, paint = null) {
    event.preventDefault();
    const points = [this.toPage(event.clientX, event.clientY)];
    const width = paint ? Math.max(1, paint.weight * this.zoom) : 2;
    const color = paint ? paint.color : 'var(--canvas-accent, #0D99FF)';
    this.drawing = { preview: () => { const pts = points.map((p) => this.toScreen(p)); return `<polyline points="${pts.map((p) => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="${color}" stroke-opacity="${paint?.opacity ?? 1}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`; } };
    const move = (e) => { points.push(this.toPage(e.clientX, e.clientY)); this.renderOverlay(); };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      this.drawing = null;
      if (points.length < 2) { this.renderOverlay(); return; }
      const closed = points.length > 8 && Math.hypot((points[0].x - points.at(-1).x) * this.zoom, (points[0].y - points.at(-1).y) * this.zoom) < 10;
      this.api.createVector(smoothPath(points, closed && !paint), { name: paint?.name ?? 'Pencil', closed: closed && !paint, pencil: true, paint });
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  // ───────────────────────── group editing: breadcrumb

  /** The path of the selected layer (page › frame › group › layer); shown while a nested layer is selected. */
  renderBreadcrumb() {
    if (!this.crumbs) return;
    const n = this.selection.length === 1 ? this.index.get(this.selection[0]) : null;
    const chain = [];
    for (let at = n; at; at = at._parent) chain.unshift(at);
    if (!n || (chain.length < 2 && !this.groupEdit)) { if (!this.crumbs.hidden) { this.crumbs.hidden = true; this.crumbs.innerHTML = ''; } return; }
    const key = `${chain.map((c) => c._ref).join('>')}|${this.groupEdit ?? ''}`;
    if (this.crumbs.dataset.key === key && !this.crumbs.hidden) return;
    this.crumbs.dataset.key = key;
    const t = this.api.t;
    const items = [`<button class="crumb page" data-crumb="" title="${escapeHtml(t('group.selectNone'))}">${escapeHtml(this.page.name)}</button>`,
      ...chain.map((c, i) => `<span class="crumb-sep">›</span><button class="crumb ${i === chain.length - 1 ? 'current' : ''} ${c._ref === this.groupEdit ? 'editing' : ''}" data-crumb="${escapeHtml(c._ref)}" title="${escapeHtml(c.name)}">${escapeHtml(c.name)}</button>`)];
    if (this.groupEdit) items.push(`<button class="crumb-exit" data-crumb-exit title="${escapeHtml(t('group.leaveTip'))}">${escapeHtml(t('group.leave'))}</button>`);
    this.crumbs.innerHTML = items.join('');
    this.crumbs.hidden = false;
  }

  /** Leaves the group being edited: the group itself is selected. */
  leaveGroup() {
    const ref = this.groupEdit;
    this.groupEdit = null;
    this.api.select(ref ? [ref] : []);
    this.renderOverlay();
    return Boolean(ref);
  }

  // ───────────────────────── measure and eraser tools

  /** The measure tool: drag a ruler line; its length and angle stay shown until the next click. */
  measureGesture(event) {
    event.preventDefault();
    const a = this.snapPoint(this.toPage(event.clientX, event.clientY), event);
    let b = a;
    this.drawing = { preview: () => this.measurePreview(a, b) };
    const move = (e) => {
      let p = this.snapPoint(this.toPage(e.clientX, e.clientY), e);
      if (e.shiftKey) { const ang = Math.round(Math.atan2(p.y - a.y, p.x - a.x) / (Math.PI / 4)) * (Math.PI / 4); const len = Math.hypot(p.x - a.x, p.y - a.y); p = { x: a.x + Math.cos(ang) * len, y: a.y + Math.sin(ang) * len }; }
      b = p;
      this.renderOverlay();
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      this.drawing = null;
      this.measureLine = Math.hypot(b.x - a.x, b.y - a.y) > 0 ? { a, b } : null;
      this.renderOverlay();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  /** A measuring line with its length (and the width and height it spans). */
  measurePreview(a, b) {
    const p = this.toScreen(a); const q = this.toScreen(b);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!len) return '';
    const dx = Math.abs(b.x - a.x); const dy = Math.abs(b.y - a.y);
    const deg = Math.round((Math.atan2(-(b.y - a.y), b.x - a.x) * 180) / Math.PI);
    const label = `${round(len, 1)}  (${round(dx, 1)} × ${round(dy, 1)}, ${deg}°)`;
    const mx = (p.x + q.x) / 2; const my = (p.y + q.y) / 2;
    const w = label.length * 6.2 + 12;
    const red = '#F24822';
    return `<g class="measure-line"><line x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" stroke="${red}" stroke-width="1.5"/>
      <line x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${p.y}" stroke="${red}" stroke-width="1" stroke-dasharray="3 3" opacity="0.6"/><line x1="${q.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" stroke="${red}" stroke-width="1" stroke-dasharray="3 3" opacity="0.6"/>
      <circle cx="${p.x}" cy="${p.y}" r="3.5" fill="#fff" stroke="${red}" stroke-width="1.5"/><circle cx="${q.x}" cy="${q.y}" r="3.5" fill="#fff" stroke="${red}" stroke-width="1.5"/>
      <g transform="translate(${mx} ${my - 16})"><rect x="${-w / 2}" y="-10" width="${w}" height="20" rx="4" fill="${red}"/><text y="4" text-anchor="middle" font-size="11" fill="#fff">${escapeHtml(label)}</text></g></g>`;
  }

  /** The eraser: every layer the pointer passes over (a press or a drag) is deleted in one step. */
  eraseGesture(event) {
    event.preventDefault();
    const hit = new Set();
    const trail = [];
    const take = (e) => {
      trail.push(this.toPage(e.clientX, e.clientY));
      const ref = this.pickRef(this.deepestRefAt(e), { deep: true });
      if (ref && !splitRef(ref).inInstance) hit.add(ref);
      this.renderOverlay();
    };
    this.drawing = {
      preview: () => {
        const pts = trail.map((p) => this.toScreen(p));
        let out = pts.length > 1 ? `<polyline points="${pts.map((p) => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="#F24822" stroke-opacity="0.45" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>` : '';
        for (const ref of hit) { const b = this.index.get(ref)?._box; if (b) { const a = this.toScreen(b); out += `<rect x="${a.x}" y="${a.y}" width="${b.width * this.zoom}" height="${b.height * this.zoom}" fill="rgba(242,72,34,0.12)" stroke="#F24822" stroke-width="1.5"/>`; } }
        return out;
      },
    };
    take(event);
    const move = (e) => take(e);
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      this.drawing = null;
      if (hit.size) this.api.eraseLayers?.([...hit]);
      this.renderOverlay();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  // ───────────────────────── vector editing (double click on a vector, Enter)

  startVectorEdit(ref) {
    const n = this.index.get(ref);
    if (!n || splitRef(ref).inInstance) return false;
    if (n.type !== 'VECTOR') { if (!this.api.convertToVector(ref)) return false; }
    this.vectorEdit = { ref, selected: new Set() };
    this.api.modeChanged?.();
    this.renderOverlay();
    return true;
  }

  stopVectorEdit() {
    if (!this.vectorEdit) return;
    this.vectorEdit = null;
    this.api.modeChanged?.();
    this.renderOverlay();
  }

  vectorOverlay() {
    const n = this.index.get(this.vectorEdit.ref);
    if (!n?.path) return '';
    const m = multiply([this.zoom, 0, 0, this.zoom, this.cam.x, this.cam.y], n._m);
    let out = `<path d="${pathToD(n.path)}" transform="matrix(${m.join(' ')})" fill="none" stroke="var(--canvas-accent, #0D99FF)" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    n.path.subpaths.forEach((sub, si) => sub.nodes.forEach((pt, ni) => {
      const q = this.toScreen(apply(n._m, pt));
      const key = `${si}:${ni}`;
      const on = this.vectorEdit.selected.has(key);
      for (const side of ['in', 'out']) {
        if (!pt[side] || !on) continue;
        const h = this.toScreen(apply(n._m, pt[side]));
        out += `<line x1="${q.x}" y1="${q.y}" x2="${h.x}" y2="${h.y}" stroke="var(--canvas-accent, #0D99FF)"/><circle class="handle" data-vhandle="${key}:${side}" cx="${h.x}" cy="${h.y}" r="3.5" fill="#fff" stroke="var(--canvas-accent, #0D99FF)"/>`;
      }
      out += `<rect class="handle" data-vnode="${key}" x="${q.x - 4}" y="${q.y - 4}" width="8" height="8" rx="${pt.in || pt.out ? 4 : 1}" fill="${on ? 'var(--canvas-accent, #0D99FF)' : '#fff'}" stroke="var(--canvas-accent, #0D99FF)"/>`;
    }));
    return out;
  }

  vectorPointerDown(event) {
    event.preventDefault();
    const ve = this.vectorEdit;
    const n = this.index.get(ve.ref);
    const node = findNode(this.doc, ve.ref);
    if (!n || !node) { this.stopVectorEdit(); return; }
    const inv = invert(n._m);
    const vnode = event.target.closest?.('[data-vnode]');
    const vhandle = event.target.closest?.('[data-vhandle]');
    if (!vnode && !vhandle) {
      // A click on the outline adds a point there; elsewhere leaves editing.
      const p = apply(inv, this.toPage(event.clientX, event.clientY));
      if (this.api.insertVectorPoint?.(ve.ref, p, 6 / this.zoom)) return;
      this.stopVectorEdit();
      return;
    }
    const before = this.tab.begin();
    const start = apply(inv, this.toPage(event.clientX, event.clientY));
    if (vnode) {
      const key = vnode.dataset.vnode;
      if (event.shiftKey) { if (ve.selected.has(key)) ve.selected.delete(key); else ve.selected.add(key); } else if (!ve.selected.has(key)) ve.selected = new Set([key]);
      // Alt-click on a point: toggle sharp / smooth.
      if (event.altKey) { this.api.togglePointCurve?.(ve.ref, key); return; }
    }
    const originals = JSON.parse(JSON.stringify(node.path));
    const move = (e) => {
      const p = apply(inv, this.toPage(e.clientX, e.clientY));
      const dx = p.x - start.x; const dy = p.y - start.y;
      node.path = JSON.parse(JSON.stringify(originals));
      if (vhandle) {
        const [si, ni, side] = vhandle.dataset.vhandle.split(':');
        const pt = node.path.subpaths[+si].nodes[+ni];
        pt[side] = { x: originals.subpaths[+si].nodes[+ni][side].x + dx, y: originals.subpaths[+si].nodes[+ni][side].y + dy };
        const other = side === 'in' ? 'out' : 'in';
        if (pt[other] && !e.altKey) { const vx = pt[side].x - pt.x; const vy = pt[side].y - pt.y; const len = Math.hypot(pt[other].x - pt.x, pt[other].y - pt.y); const l2 = Math.hypot(vx, vy) || 1; pt[other] = { x: pt.x - (vx / l2) * len, y: pt.y - (vy / l2) * len }; }
      } else {
        for (const key of ve.selected) {
          const [si, ni] = key.split(':').map(Number);
          const pt = node.path.subpaths[si].nodes[ni];
          const o = originals.subpaths[si].nodes[ni];
          pt.x = o.x + dx; pt.y = o.y + dy;
          if (o.in) pt.in = { x: o.in.x + dx, y: o.in.y + dy };
          if (o.out) pt.out = { x: o.out.x + dx, y: o.out.y + dy };
        }
      }
      this.tab.touch();
      this.render();
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      this.api.normalizeVector?.(ve.ref);
      this.tab.commit(this.api.t('op.editPath'), before);
      this.api.afterChange();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    this.renderOverlay();
  }

  // ───────────────────────── text editing in place

  startText(ref, { selectAll = false } = {}) {
    const n = this.index.get(ref);
    if (!n || n.type !== 'TEXT') return;
    this.finishText();
    const tab = this.tab;
    // A text just drawn: its creation and its first typing are one undo step.
    this.textEdit = { ref, before: this.api.takeCreateBefore?.(ref) ?? tab.begin(), original: n.characters };
    this.api.select([ref], { quiet: true });
    this.placeEditor(n);
    this.editor.value = n.characters ?? '';
    this.editor.hidden = false;
    this.svg.querySelector(`[data-ref="${CSS.escape(ref)}"]`)?.classList.add('editing');
    this.editor.focus();
    if (selectAll) this.editor.select(); else this.editor.setSelectionRange(this.editor.value.length, this.editor.value.length);
    this.renderOverlay();
  }

  placeEditor(n) {
    const z = this.zoom;
    const p = this.toScreen(apply(n._m, { x: 0, y: 0 }));
    const layout = layoutText(n, this.api.measure);
    const s = this.editor.style;
    s.left = `${p.x}px`;
    s.top = `${p.y}px`;
    s.width = `${Math.max(20, (n.textAutoResize === 'width' ? Math.max(n.width, layout.width) + 20 : n.width) * z)}px`;
    s.height = `${Math.max(layout.height, n.height, n.fontSize * 1.3) * z + 4}px`;
    s.fontFamily = `"${n.fontFamily}", "Segoe UI", "Malgun Gothic", sans-serif`;
    s.fontSize = `${n.fontSize * z}px`;
    s.fontWeight = String(n.fontWeight ?? 400);
    s.fontStyle = n.italic ? 'italic' : 'normal';
    s.lineHeight = `${layout.lineHeight * z}px`;
    s.letterSpacing = `${layout.letterSpacing * z}px`;
    s.textAlign = n.textAlignH === 'justified' ? 'justify' : n.textAlignH ?? 'left';
    s.color = n.fills?.[0]?.type === 'solid' ? n.fills[0].color : '#000';
    s.transform = n.rotation ? `rotate(${-n.rotation}deg)` : '';
    s.transformOrigin = '0 0';
    s.paddingTop = `${(layout.lines[0]?.y ?? 0) * z}px`;
  }

  onTextInput() {
    const te = this.textEdit;
    if (!te) return;
    const { id, inInstance } = splitRef(te.ref);
    if (inInstance) this.api.setOverride(te.ref, { characters: this.editor.value }, { live: true });
    else {
      const node = findNode(this.doc, id);
      node.characters = this.editor.value;
      node.spans = (node.spans ?? []).filter((sp) => sp.start < node.characters.length).map((sp) => ({ ...sp, end: Math.min(sp.end, node.characters.length) }));
    }
    this.tab.settle();
    this.tab.touch();
    this.render();
    const n = this.index.get(te.ref);
    if (n) this.placeEditor(n);
    this.svg.querySelector(`[data-ref="${CSS.escape(te.ref)}"]`)?.classList.add('editing');
  }

  onTextKey(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.finishText(); }
    else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); this.finishText(); }
    event.stopPropagation();
  }

  finishText() {
    const te = this.textEdit;
    if (!te) return;
    this.textEdit = null;
    this.editor.hidden = true;
    this.editor.blur?.();
    const n = findNode(this.doc, splitRef(te.ref).id);
    // Empty text removed (as if never typed).
    if (n && n.type === 'TEXT' && !splitRef(te.ref).inInstance && !String(n.characters ?? '').trim()) {
      this.api.removeQuiet?.([te.ref]);
    }
    this.tab.commit(this.api.t('op.text'), te.before);
    this.api.afterChange();
  }

  get editingText() { return Boolean(this.textEdit); }

  // ───────────────────────── double click

  onDoubleClick(event) {
    if (this.textEdit) return;
    const deepest = this.deepestRefAt(event);
    const sel = this.selection;
    const current = sel.length === 1 ? this.index.get(sel[0]) : null;
    if (current && current.type === 'TEXT' && deepest && (deepest === current._ref)) { this.startText(current._ref); return; }
    if (current && ['VECTOR', 'RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR', 'LINE', 'ARROW'].includes(current.type) && deepest === current._ref) { this.startVectorEdit(current._ref); return; }
    // Into a container: the child under the pointer.
    if (current && (current.children?.length) && deepest) {
      const inner = this.pickRef(deepest, { context: current._ref });
      if (inner && inner !== current._ref) {
        this.groupEdit = current._ref;
        this.api.select([inner]);
        const n = this.index.get(inner);
        if (n?.type === 'TEXT' && inner === deepest) this.startText(inner);
        return;
      }
    }
    const ref = this.pickRef(deepest);
    if (ref) {
      const n = this.index.get(ref);
      if (n?.type === 'TEXT') { this.api.select([ref]); this.startText(ref); }
    }
  }

  // ───────────────────────── wheel: pan / zoom

  onWheel(event) {
    event.preventDefault();
    const r = this.viewport.getBoundingClientRect();
    if (event.ctrlKey || event.metaKey) {
      // Wheel steps come faster than frames: they add up and the canvas is drawn once a frame.
      const factor = Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.0025));
      const at = { x: event.clientX - r.left, y: event.clientY - r.top };
      if (this.wheelZoom) { this.wheelZoom.factor *= factor; this.wheelZoom.at = at; return; }
      this.wheelZoom = { factor, at };
      requestAnimationFrame(() => { const z = this.wheelZoom; this.wheelZoom = null; if (z) this.zoomTo(this.zoom * z.factor, z.at); });
      return;
    }
    const k = event.deltaMode === 1 ? 20 : 1;
    if (event.shiftKey && !event.deltaX) this.panBy(-event.deltaY * k, 0);
    else this.panBy(-event.deltaX * k, -event.deltaY * k);
    clearTimeout(this.wheelTimer);
    this.wheelTimer = setTimeout(() => this.renderRulers(), 60);
  }

  onContextMenu(event) {
    event.preventDefault();
    event.stopPropagation();
    if (this.textEdit) return;
    const deepest = this.deepestRefAt(event);
    let ref = this.clickRef(deepest, event);
    // Inside a selected frame or group: the menu is for what is selected.
    if (ref && this.deepSelectOn() && !this.selection.includes(ref)) ref = this.selectedAncestor(ref) ?? ref;
    if (ref && !this.selection.includes(ref)) this.api.select([ref]);
    this.api.contextMenu(event, ref ? 'layer' : 'canvas', { point: this.toPage(event.clientX, event.clientY) });
  }

  // ───────────────────────── comments

  commentPins() {
    let out = '';
    for (const c of (this.doc.comments ?? []).filter((x) => x.pageId === this.page.id && (!x.resolved || this.api.settings().showResolvedComments))) {
      const base = c.nodeId ? this.index.get(c.nodeId) : null;
      const at = base ? apply(base._m, { x: c.x, y: c.y }) : { x: c.x, y: c.y };
      const q = this.toScreen(at);
      const active = this.api.activeComment?.() === c.id;
      out += `<g class="comment-pin ${c.resolved ? 'resolved' : ''} ${active ? 'active' : ''}" data-comment="${escapeHtml(c.id)}" transform="translate(${q.x} ${q.y})"><path d="M0 0 L0 -22 A11 11 0 1 1 11 -11 Z" transform="rotate(0)" /><text x="11" y="-7" text-anchor="middle">${escapeHtml(String((c.author || '?').trim().charAt(0).toUpperCase() || '?'))}</text></g>`;
    }
    return out;
  }

  placeComment(event) {
    event.preventDefault();
    const p = this.toPage(event.clientX, event.clientY);
    const deepest = this.deepestRefAt(event);
    const top = deepest ? this.chainOf(deepest)[0] : null;
    const local = top && !splitRef(top._ref).inInstance ? apply(invert(top._m), p) : p;
    this.api.newComment?.({ nodeId: top && !splitRef(top._ref).inInstance ? top._ref : null, x: local.x, y: local.y });
  }

  chainOf(ref) {
    const chain = [];
    for (let n = this.index.get(ref); n; n = n._parent) chain.unshift(n);
    return chain;
  }

  // ───────────────────────── prototype links

  prototypeOverlay(sel) {
    let out = '';
    const accentP = '#0D99FF';
    const links = connections(this.page);
    const selected = new Set(sel.map((n) => n._ref));
    const showAll = this.api.settings().showAllLinks !== false;
    for (const link of links) {
      const from = this.index.get(link.from);
      const to = link.to ? this.index.get(link.to) : null;
      if (!from) continue;
      if (!showAll && !selected.has(link.from)) continue;
      const a = this.toScreen({ x: from._box.x + from._box.width, y: from._box.y + from._box.height / 2 });
      if (!to) { out += `<g class="proto-link back"><circle cx="${a.x}" cy="${a.y}" r="4" fill="${accentP}"/><path d="M${a.x} ${a.y}h24" stroke="${accentP}" stroke-width="1.5"/><text x="${a.x + 28}" y="${a.y + 4}" font-size="11" fill="${accentP}">←</text></g>`; continue; }
      const tb = to._box;
      const leftSide = tb.x > from._box.x;
      const b = this.toScreen({ x: leftSide ? tb.x : tb.x + tb.width, y: tb.y + Math.min(tb.height / 2, 40) });
      const mx = (a.x + b.x) / 2;
      const overlay = link.action.type === 'openOverlay' || link.action.type === 'swapOverlay';
      out += `<g class="proto-link ${selected.has(link.from) ? 'active' : ''}"><path d="M${a.x} ${a.y}C${mx} ${a.y} ${mx} ${b.y} ${b.x} ${b.y}" fill="none" stroke="${accentP}" stroke-width="${selected.has(link.from) ? 2 : 1.5}" ${overlay ? 'stroke-dasharray="5 3"' : ''}/><circle cx="${a.x}" cy="${a.y}" r="4" fill="${accentP}"/><path d="M${b.x} ${b.y}l${leftSide ? -8 : 8} -5v10z" fill="${accentP}"/></g>`;
    }
    // The link handle of a selected layer: drag it to a frame to connect.
    if (sel.length === 1) {
      const n = sel[0];
      const p = this.toScreen({ x: n._box.x + n._box.width, y: n._box.y + n._box.height / 2 });
      out += `<g class="link-handle" data-link-handle="${escapeHtml(n._ref)}" transform="translate(${p.x + 10} ${p.y})"><circle r="8" fill="#fff" stroke="${accentP}" stroke-width="1.5"/><path d="M-4 0h8M0 -4v8" stroke="${accentP}" stroke-width="1.5"/></g>`;
    }
    if (this.linkDrag) {
      const a = this.toScreen(this.linkDrag.from); const b = this.toScreen(this.linkDrag.to);
      out += `<path d="M${a.x} ${a.y}L${b.x} ${b.y}" stroke="${accentP}" stroke-width="2" stroke-dasharray="4 3"/>`;
      if (this.linkDrag.target) { const t = this.index.get(this.linkDrag.target); if (t) out += this.outlineOf(t, accentP, 2); }
    }
    return out;
  }

  dragLink(event, ref) {
    event.preventDefault();
    event.stopPropagation();
    const n = this.index.get(ref);
    if (!n) return;
    const from = { x: n._box.x + n._box.width, y: n._box.y + n._box.height / 2 };
    this.linkDrag = { from, to: from, target: null };
    const frames = new Set(topFrames(this.page).map((f) => f.id));
    const move = (e) => {
      const p = this.toPage(e.clientX, e.clientY);
      const target = this.resolved.flatMap((r) => (r.type === 'SECTION' ? r.children ?? [] : [r])).find((r) => frames.has(r._ref) && pointIn(r._box, p) && r._ref !== this.chainOf(ref)[0]?._ref);
      this.linkDrag = { from, to: p, target: target?._ref ?? null };
      this.renderOverlay();
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      const target = this.linkDrag?.target;
      this.linkDrag = null;
      if (target) this.api.addInteraction(ref, createInteraction('click', { type: 'navigate', destinationId: target }));
      this.renderOverlay();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  /** Screen box of a layer (tests and the tutorial point at layers with it). */
  screenBoxOf(ref) {
    const n = this.index.get(ref);
    if (!n) return null;
    const r = this.viewport.getBoundingClientRect();
    const a = this.toScreen({ x: n._box.x, y: n._box.y });
    return { x: r.left + a.x, y: r.top + a.y, width: n._box.width * this.zoom, height: n._box.height * this.zoom };
  }
}

// ───────────────────────── helpers

function applyLinear(m, v) { return { x: m[0] * v.x + m[2] * v.y, y: m[1] * v.x + m[3] * v.y }; }
const pointIn = (b, p) => p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;
const intersectsBox = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
function pointInNode(n, p) { const q = apply(invert(n._m), p); return q.x >= 0 && q.y >= 0 && q.x <= n.width && q.y <= n.height; }
const normalizeDeg = (d) => { let v = ((d % 360) + 540) % 360 - 180; if (Math.abs(v) < 1e-9) v = 0; return Math.round(v * 100) / 100; };
const hasW = (box, W) => Math.abs(box.x1 - box.x0 - W) > 0.01;

/** A line layer from end point a to b (parent coordinates): width = length, rotation = direction. */
export function setLine(node, a, b) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  const cx = (a.x + b.x) / 2; const cy = (a.y + b.y) / 2;
  node.width = Math.max(0.01, round(len, 2));
  node.height = 0;
  node.rotation = normalizeDeg(-ang);
  node.x = round(cx - node.width / 2, 2);
  node.y = round(cy, 2);
}

/** Bands of a columns / rows layout grid: [{ start, size }]. */
export function gridBands(grid, total) {
  const count = Math.max(1, grid.count ?? 5);
  const gutter = grid.gutter ?? 20;
  const margin = grid.margin ?? 0;
  const align = grid.align ?? 'stretch';
  let size = grid.sectionSize ?? 60;
  if (align === 'stretch') size = Math.max(0, (total - margin * 2 - gutter * (count - 1)) / count);
  const all = count * size + (count - 1) * gutter;
  let start = align === 'center' ? (total - all) / 2 : align === 'end' ? total - margin - all : margin;
  if (align === 'stretch') start = margin;
  const bands = [];
  for (let i = 0; i < count; i++) bands.push({ start: start + i * (size + gutter), size });
  return bands;
}

