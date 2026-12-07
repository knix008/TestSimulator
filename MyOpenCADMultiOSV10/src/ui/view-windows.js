// More 3D views (Window › New 3D view, Tile, Cascade, Docked / Undocked / Fullscreen): each view window is a
// frame with a 3D view of its own (camera, style) on a document. Docked frames stay inside the 3D area,
// undocked ones float over the whole program, a fullscreen one fills the window. They follow the documents:
// every scene update redraws them, and a closed document takes its windows with it.
import { Viewport } from '../view/viewport.js';
import { Scene, pickToSelection, selectionToHit } from '../view/scene.js';
import { icon } from '../icons.js';
import { escapeHtml } from './dom.js';

export const MAX_VIEW_WINDOWS = 8;
export const VIEW_MODES = ['docked', 'undocked', 'fullscreen'];

/** Tile rectangles: n windows in a near-square grid over an area { x, y, w, h } (columns first). */
export function tileRects(n, area) {
  if (n <= 0) return [];
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols); const c = i % cols;
    // The last row shares its width among the windows left.
    const inRow = r === rows - 1 ? n - cols * (rows - 1) : cols;
    const w = area.w / inRow; const h = area.h / rows;
    out.push({ x: Math.round(area.x + c * w), y: Math.round(area.y + r * h), w: Math.round(w), h: Math.round(h) });
  }
  return out;
}

/** Cascade rectangles: each window a step right and down of the last, 70 % of the area. */
export function cascadeRects(n, area, step = 28) {
  const w = Math.max(240, Math.round(area.w * 0.7)); const h = Math.max(180, Math.round(area.h * 0.7));
  return Array.from({ length: n }, (_, i) => {
    const k = i % Math.max(1, Math.floor(Math.min(area.w - w, area.h - h) / step) + 1);
    return { x: Math.round(area.x + k * step), y: Math.round(area.y + k * step), w, h };
  });
}

export class ViewWindows {
  /** app: the program's API (doc, select, settings, language, activateDoc, openDocs …). */
  constructor(app) {
    this.app = app;
    this.list = [];
    this.next = 1;
    this.active = null;
  }

  tr(ko, en) { return this.app.language() === 'ko' ? ko : en; }

  layer() {
    let el = document.querySelector('#view-windows');
    if (!el) {
      el = document.createElement('div');
      el.id = 'view-windows';
      el.className = 'view-windows';
      document.querySelector('#center-body')?.append(el);
    }
    return el;
  }

  area() {
    const r = this.layer().getBoundingClientRect();
    return { x: 0, y: 0, w: Math.max(240, r.width), h: Math.max(180, r.height) };
  }

  /** A new view window on `doc` (default: the active one). → the window, or null when there are too many. */
  create(doc = this.app.doc(), { mode = 'docked', rect = null } = {}) {
    if (!doc) return null;
    if (this.list.length >= MAX_VIEW_WINDOWS) {
      this.app.notify('info', this.tr(`3D 보기 창은 ${MAX_VIEW_WINDOWS}개까지 열 수 있습니다.`, `Up to ${MAX_VIEW_WINDOWS} 3D view windows can be open.`));
      return null;
    }
    const id = this.next++;
    const el = document.createElement('section');
    el.className = 'view-win';
    el.dataset.viewWin = String(id);
    el.innerHTML = `<header class="view-win-head" data-view-win-drag>${icon('viewCreate')}<span class="view-win-title"></span><span class="grow"></span>
      <button class="view-win-btn" data-view-win-act="dock" title="">${icon('viewUndock')}</button>
      <button class="view-win-btn" data-view-win-act="fullscreen" title="${escapeHtml(this.tr('전체 화면', 'Fullscreen'))}">${icon('viewWinFull')}</button>
      <button class="view-win-btn close" data-view-win-act="close" title="${escapeHtml(this.tr('닫기', 'Close'))}">${icon('close')}</button></header>
      <div class="view-win-body viewport-host"></div>`;
    const win = { id, doc, el, mode: 'docked', rect: null, vp: null, scene: null };
    this.list.push(win);
    this.layer().append(el);
    const settings = this.app.settings();
    win.vp = new Viewport(el.querySelector('.view-win-body'), {
      onPick: (hit, e) => this.pick(win, hit, e),
      invertZoom: () => this.app.settings().invertZoom,
      orbitMode: () => this.app.settings().orbitMode,
      orbitSpeed: () => this.app.settings().orbitSpeed,
    });
    win.vp.setStyle(settings.displayStyle ?? 'shadedEdges');
    win.vp.setProjection?.(!settings.perspectiveView);
    win.vp.setGuides?.({ rulers: false, grid: settings.showGrid !== false, scaleBar: false, unit: 'mm', factor: 1 });
    win.scene = new Scene(win.vp);
    win.scene.quality = settings.meshQuality ?? 'normal';
    // The main view's camera when it shows the same document; another document's window fits its model.
    const cam = doc === this.app.doc() ? this.app.viewport?.cameraState?.() : null;
    if (cam) win.vp.setCameraState(cam);
    this.bind(win);
    const n = this.list.filter((w) => w.mode === 'docked').length;
    const a = this.area();
    this.setMode(win, mode, rect ?? cascadeRects(n, a)[n - 1]);
    this.sync(win, { fit: !cam });
    this.focus(win);
    return win;
  }

  bind(win) {
    const { el } = win;
    el.addEventListener('pointerdown', () => this.focus(win), true);
    el.querySelector('[data-view-win-drag]').addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button') || win.mode === 'fullscreen') return;
      e.preventDefault();
      const start = { x: e.clientX, y: e.clientY, left: el.offsetLeft, top: el.offsetTop };
      const move = (m) => { el.style.left = `${start.left + m.clientX - start.x}px`; el.style.top = `${Math.max(0, start.top + m.clientY - start.y)}px`; };
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); win.rect = this.rectOf(win); };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
    el.querySelector('.view-win-head').addEventListener('dblclick', (e) => { if (!e.target.closest('button')) this.setMode(win, win.mode === 'fullscreen' ? 'docked' : 'fullscreen'); });
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-view-win-act]');
      if (!b) return;
      const act = b.dataset.viewWinAct;
      if (act === 'close') this.close(win);
      else if (act === 'dock') this.setMode(win, win.mode === 'undocked' ? 'docked' : 'undocked');
      else if (act === 'fullscreen') this.setMode(win, win.mode === 'fullscreen' ? 'docked' : 'fullscreen');
    });
    // The frame can be resized from its corner (CSS resize): the 3D view follows (its own ResizeObserver).
  }

  rectOf(win) { const el = win.el; return { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }; }

  /** Docked (inside the 3D area), undocked (over the whole program) or fullscreen (the whole window). */
  setMode(win, mode, rect = null) {
    if (!VIEW_MODES.includes(mode)) return;
    if (win.mode !== 'fullscreen' && mode === 'fullscreen') win.rect = this.rectOf(win);
    const host = mode === 'docked' ? this.layer() : document.body;
    if (win.el.parentElement !== host) {
      // Keep the frame where it was on the screen when it changes host.
      const before = win.el.getBoundingClientRect();
      host.append(win.el);
      if (!rect && mode !== 'fullscreen') {
        const h = host.getBoundingClientRect();
        rect = { x: before.left - (mode === 'docked' ? h.left : 0), y: before.top - (mode === 'docked' ? h.top : 0), w: before.width, h: before.height };
      }
    }
    win.mode = mode;
    win.el.dataset.mode = mode;
    const r = mode === 'fullscreen' ? null : rect ?? win.rect;
    if (r) { Object.assign(win.el.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` }); win.rect = r; }
    else if (mode === 'fullscreen') Object.assign(win.el.style, { left: '', top: '', width: '', height: '' });
    this.paintHead(win);
    this.focus(win);
    setTimeout(() => win.vp?.resize(), 0);
  }

  paintHead(win) {
    const label = win.doc.label || this.tr('문서', 'Document');
    win.el.querySelector('.view-win-title').textContent = `${label} : ${this.tr('3D 보기', '3D view')} ${win.id}`;
    const dock = win.el.querySelector('[data-view-win-act="dock"]');
    dock.innerHTML = icon(win.mode === 'undocked' ? 'viewDock' : 'viewUndock');
    dock.title = win.mode === 'undocked' ? this.tr('붙이기', 'Dock') : this.tr('떼어 내기', 'Undock');
  }

  focus(win) {
    this.active = win;
    for (const w of this.list) w.el.classList.toggle('active', w === win);
    // The front one is drawn last.
    const z = { docked: 20, undocked: 900, fullscreen: 950 };
    for (const w of this.list) w.el.style.zIndex = String(z[w.mode] + (w === win ? 1 : 0));
  }

  pick(win, hit, e) {
    if (win.doc !== this.app.doc()) this.app.activateDoc(win.doc);
    const item = pickToSelection(hit);
    if (!item) { if (!e?.ctrlKey) this.app.select([]); return; }
    const sel = this.app.selection();
    this.app.select(e?.ctrlKey ? [...sel.filter((s) => s.obj !== item.obj || s.sub !== item.sub), item] : [item]);
  }

  close(win) {
    const i = this.list.indexOf(win);
    if (i < 0) return;
    this.list.splice(i, 1);
    win.vp?.dispose?.();
    win.el.remove();
    if (this.active === win) this.active = this.list.at(-1) ?? null;
    if (this.active) this.focus(this.active);
  }

  closeAll() { for (const w of [...this.list]) this.close(w); }

  /** Redraws the windows (after the documents change): windows of closed documents close. */
  syncAll() {
    const open = new Set((this.app.openDocs?.() ?? []).map((d) => d.doc));
    for (const w of [...this.list]) {
      if (!open.has(w.doc)) { this.close(w); continue; }
      this.sync(w);
    }
  }

  sync(win, { fit = false } = {}) {
    if (!win.scene) return;
    win.scene.sync(win.doc, { fit });
    const sel = win.doc === this.app.doc() ? this.app.selection().filter((s) => win.doc.get(s.obj)).map(selectionToHit) : [];
    win.vp.setSelection(sel);
    this.paintHead(win);
  }

  /** Lays the docked windows out side by side; with none, opens one per open document first. */
  tile() {
    this.ensureForDocs();
    const docked = this.list.filter((w) => w.mode !== 'undocked');
    tileRects(docked.length, this.area()).forEach((r, i) => this.setMode(docked[i], 'docked', r));
    return docked.length;
  }

  /** Stacks the docked windows, each a step right and down of the last. */
  cascade() {
    this.ensureForDocs();
    const docked = this.list.filter((w) => w.mode !== 'undocked');
    cascadeRects(docked.length, this.area()).forEach((r, i) => this.setMode(docked[i], 'docked', r));
    return docked.length;
  }

  ensureForDocs() {
    if (this.list.length) return;
    for (const d of this.app.openDocs?.() ?? []) this.create(d.doc);
  }

  state() {
    return this.list.map((w) => ({ id: w.id, doc: w.doc.label, mode: w.mode, rect: this.rectOf(w), active: w === this.active }));
  }
}
