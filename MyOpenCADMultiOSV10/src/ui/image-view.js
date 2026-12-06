// The Image workbench's tab: one picture of an image plane in the middle of the window, with pan (drag), zoom
// (wheel, buttons), fit and 1:1, and the position under the pointer in pixels and in millimetres on the plane.
import { icon } from '../icons.js';
import { escapeHtml } from './dom.js';

const CSS = `
.iv-view { display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; background: var(--bg); color: var(--text); font-size: 13px; }
.iv-bar { display: flex; align-items: center; gap: 4px; padding: 4px 8px; background: var(--panel); border-bottom: 1px solid var(--border); flex: none; min-height: 34px; box-sizing: border-box; flex-wrap: wrap; }
.iv-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; margin-right: 8px; white-space: nowrap; }
.iv-title .icon, .iv-btn .icon { width: 18px; height: 18px; }
.iv-btn { display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px; border: 1px solid transparent; border-radius: 5px; background: transparent; color: inherit; cursor: pointer; white-space: nowrap; font: inherit; }
.iv-btn:hover { background: var(--hover); border-color: var(--border); }
.iv-sep { width: 1px; height: 20px; background: var(--border); margin: 0 4px; }
.iv-grow { flex: 1; }
.iv-status { color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.iv-stage { flex: 1; min-height: 0; position: relative; overflow: hidden; cursor: grab; touch-action: none;
  background-color: var(--surface); background-image: linear-gradient(45deg, rgba(128,128,128,.12) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.12) 75%), linear-gradient(45deg, rgba(128,128,128,.12) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.12) 75%);
  background-size: 20px 20px; background-position: 0 0, 10px 10px; }
.iv-stage.dragging { cursor: grabbing; }
.iv-stage img { position: absolute; left: 0; top: 0; transform-origin: 0 0; image-rendering: auto; box-shadow: 0 2px 14px rgba(0,0,0,.35); user-select: none; -webkit-user-drag: none; max-width: none; }
.iv-stage.pixelated img { image-rendering: pixelated; }
.iv-empty { color: var(--muted); text-align: center; padding: 40px; }
`;
let styled = false;
function addStyle() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const el = document.createElement('style');
  el.dataset.imageView = '';
  el.textContent = CSS;
  document.head.append(el);
}

const BUTTONS = [
  ['fit', 'imageFit', '맞추기', 'Fit'],
  ['actual', 'imageActual', '1:1', '1:1'],
  ['in', 'zoomIn', '확대', 'Zoom in'],
  ['out', 'zoomOut', '축소', 'Zoom out'],
];

/** Zoom limits (screen pixels per picture pixel). */
export const ZOOM = { min: 0.02, max: 64 };
/** The zoom that fits a picture (w × h) into a stage (W × H) with a margin, at most 1:1 unless it is small. */
export const fitZoom = (w, h, W, H, margin = 24) => Math.max(ZOOM.min, Math.min(ZOOM.max, (W - margin) / Math.max(1, w), (H - margin) / Math.max(1, h)));
/** Zooms by `factor` about a screen point, keeping the picture point under it in place: → { zoom, x, y }. */
export function zoomAbout({ zoom, x, y }, factor, sx, sy) {
  const z = Math.max(ZOOM.min, Math.min(ZOOM.max, zoom * factor));
  const k = z / zoom;
  return { zoom: z, x: sx - (sx - x) * k, y: sy - (sy - y) * k };
}

export class ImageView {
  constructor(host, { app, name }) {
    addStyle();
    this.host = host; this.app = app; this.name = name;
    this.view = { zoom: 1, x: 0, y: 0 };
    this.root = document.createElement('div');
    this.root.className = 'iv-view';
    host.append(this.root);
    this.build();
    this.resizeObserver = new ResizeObserver(() => { if (!this.moved) this.fit(); });
    this.resizeObserver.observe(this.stage);
  }

  t(ko, en) { return this.app?.lang?.() === 'ko' ? ko : en; }
  obj() { return this.app.doc()?.get(this.name) ?? null; }

  build() {
    const o = this.obj();
    const bar = BUTTONS.map((b) => `<button class="iv-btn" data-iv="${b[0]}" title="${escapeHtml(this.t(b[2], b[3]))}">${icon(b[1])}<span>${escapeHtml(this.t(b[2], b[3]))}</span></button>`).join('');
    this.root.innerHTML = `<div class="iv-bar"><span class="iv-title">${icon('imagePlane')}<span>${escapeHtml(o?.label ?? this.name)}</span></span>${bar}<span class="iv-sep"></span>`
      + `<button class="iv-btn" data-iv="scale" title="${escapeHtml(this.t('3D 보기에서 두 점으로 크기 맞추기', 'Scale by two points in the 3D view'))}">${icon('imageScale')}<span>${escapeHtml(this.t('크기 맞추기', 'Scale'))}</span></button>`
      + `<span class="iv-grow"></span><span class="iv-status" role="status"></span></div><div class="iv-stage"></div>`;
    this.stage = this.root.querySelector('.iv-stage');
    this.status = this.root.querySelector('.iv-status');
    const data = o?.props.ImageData;
    if (data) {
      this.img = document.createElement('img');
      this.img.alt = o.label;
      this.img.draggable = false;
      this.img.onload = () => { this.fit(); this.update(); };
      this.img.src = data;
      this.stage.append(this.img);
    } else this.stage.innerHTML = `<div class="iv-empty">${escapeHtml(this.t('그림이 없습니다.', 'There is no picture.'))}</div>`;
    this.root.addEventListener('click', (e) => this.onButton(e));
    this.stage.addEventListener('wheel', (e) => { e.preventDefault(); const r = this.stage.getBoundingClientRect(); this.zoomBy(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    this.stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 1) return;
      this.drag = { x: e.clientX, y: e.clientY, vx: this.view.x, vy: this.view.y };
      this.stage.setPointerCapture?.(e.pointerId);
      this.stage.classList.add('dragging');
    });
    this.stage.addEventListener('pointermove', (e) => {
      if (this.drag) { this.view.x = this.drag.vx + e.clientX - this.drag.x; this.view.y = this.drag.vy + e.clientY - this.drag.y; this.moved = true; this.apply(); }
      this.pointer = e; this.update();
    });
    const end = () => { this.drag = null; this.stage.classList.remove('dragging'); };
    this.stage.addEventListener('pointerup', end);
    this.stage.addEventListener('pointercancel', end);
    this.stage.addEventListener('pointerleave', () => { this.pointer = null; this.update(); });
    this.stage.addEventListener('dblclick', () => { this.moved = false; this.fit(); });
  }

  onButton(e) {
    const b = e.target.closest('[data-iv]');
    if (!b) return;
    const r = this.stage.getBoundingClientRect();
    const id = b.dataset.iv;
    if (id === 'fit') { this.moved = false; this.fit(); }
    else if (id === 'actual') { const w = this.img?.naturalWidth ?? 0; const h = this.img?.naturalHeight ?? 0; this.view = { zoom: 1, x: (r.width - w) / 2, y: (r.height - h) / 2 }; this.moved = true; this.apply(); }
    else if (id === 'in') this.zoomBy(1.25, r.width / 2, r.height / 2);
    else if (id === 'out') this.zoomBy(1 / 1.25, r.width / 2, r.height / 2);
    else if (id === 'scale') {
      // Back to the 3D view (its tab), the picture selected, then the two-point scale there.
      const name = this.name; const app = this.app;
      document.querySelector('[data-view-tab=""]')?.click();
      app.select?.([name]);
      app.run?.('image.scale');
      return;
    }
    this.update();
  }

  zoomBy(factor, sx, sy) { this.view = zoomAbout(this.view, factor, sx, sy); this.moved = true; this.apply(); this.update(); }

  fit() {
    if (!this.img?.naturalWidth || !this.stage) return;
    const W = this.stage.clientWidth; const H = this.stage.clientHeight;
    if (!W || !H) return;
    const w = this.img.naturalWidth; const h = this.img.naturalHeight;
    const z = fitZoom(w, h, W, H);
    this.view = { zoom: z, x: (W - w * z) / 2, y: (H - h * z) / 2 };
    this.apply();
  }

  apply() {
    if (!this.img) return;
    this.img.style.transform = `translate(${this.view.x}px, ${this.view.y}px) scale(${this.view.zoom})`;
    this.stage.classList.toggle('pixelated', this.view.zoom >= 4);
  }

  update() {
    const o = this.obj();
    if (!o || !this.status) return;
    const pw = o.props.PixelWidth || this.img?.naturalWidth || 0; const ph = o.props.PixelHeight || this.img?.naturalHeight || 0;
    let text = `${pw} × ${ph} px · ${o.props.Width} × ${o.props.Height} mm · ${Math.round(this.view.zoom * 1000) / 10}%`;
    if (this.pointer && this.img?.naturalWidth) {
      const r = this.stage.getBoundingClientRect();
      const px = (this.pointer.clientX - r.left - this.view.x) / this.view.zoom * (pw / this.img.naturalWidth);
      const py = (this.pointer.clientY - r.top - this.view.y) / this.view.zoom * (ph / this.img.naturalHeight);
      if (px >= 0 && py >= 0 && px <= pw && py <= ph) {
        const mx = (px / pw - 0.5) * o.props.Width; const my = (0.5 - py / ph) * o.props.Height;
        text = `x ${Math.floor(px)}, y ${Math.floor(py)} px · ${mx.toFixed(2)}, ${my.toFixed(2)} mm · ${text}`;
      }
    }
    this.status.textContent = text;
  }

  /** The context menu: zoom (the view's own buttons), then the picture's commands. */
  contextEntries() {
    const press = (id) => () => this.root.querySelector(`[data-iv="${id}"]`)?.click();
    return [{ x: 'image.fit', run: press('fit') }, { x: 'image.actual', run: press('actual') }, { x: 'zoom.in', run: press('in') }, { x: 'zoom.out', run: press('out') },
      '-', 'image.scale', 'image.lockAspect', 'image.replace', 'image.trace'];
  }

  destroy() {
    this.resizeObserver?.disconnect();
    this.root.remove();
  }
}
