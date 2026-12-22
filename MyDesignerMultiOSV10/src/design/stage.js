// The design area: the pages of one design one under the other, each drawn as SVG (render.js), with
// a layer above the active page for the selection (handles to resize and turn), the snapping guides,
// the selection rectangle, drawing in progress and the text being typed. It takes the mouse, pen
// and touch: select, move, resize, turn, draw with pressure, make shapes and lines by dragging, type
// text in place, crop a picture, pan and pinch to zoom. Every change ends with hooks.commit(label),
// which makes the undo step.
import { pageSvg, linePath, curvedHeight, tableHeight } from './render.js';
import { layoutText, textHeight, fontStack } from './textlayout.js';
import { widthOf, strokeLook, brushShape, brushPoints } from './brushes.js';
import { makeElement, findElement, bounds, unionBounds, hitTest, moveBy, setBox, rotatePoint, overlaps, syncLineBox, uid, clone } from './model.js';

const HANDLE_CURSORS = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };
const ASPECT_TYPES = new Set(['image', 'frame', 'emoji', 'icon', 'qr', 'group']);
const CORNERS_ONLY = new Set(['emoji', 'icon', 'qr']);
const r2 = (n) => Math.round(n * 100) / 100;

/** The text box height a text element needs (straight or curved). */
export function fitTextHeight(el) {
  if (el.type !== 'text') return;
  el.h = el.curve ? curvedHeight(el) : textHeight(el);
}

export class DesignView {
  constructor(host, hooks) {
    this.hooks = hooks;
    this.design = null;
    this.current = 0;
    this.selection = [];
    this.tool = 'select';
    this.toolOptions = {};
    this.zoom = 1;
    this.fitMode = true;
    this.editing = null;
    this.cropping = null;
    this.pointers = new Map();
    this.el = document.createElement('div');
    this.el.className = 'design-view';
    this.el.innerHTML = '<div class="ruler-corner" hidden></div><canvas class="ruler ruler-h" hidden></canvas><canvas class="ruler ruler-v" hidden></canvas><div class="design-scroll" tabindex="0"><div class="design-stack"></div></div>';
    this.aids = { rulers: false, grid: false, gridSize: 20, margins: false, bleed: false };
    this.mouse = null;
    this.scroller = this.el.querySelector('.design-scroll');
    this.stack = this.el.querySelector('.design-stack');
    host.append(this.el);
    this.bind();
  }

  // ───────────────────────── loading and drawing

  load(design) {
    this.design = design;
    this.current = Math.min(this.current, design.pages.length - 1);
    this.selection = [];
    this.build();
  }

  get page() { return this.design?.pages[this.current] ?? null; }

  /** The page boxes, built again (pages added, removed or moved). */
  build() {
    const d = this.design;
    if (!d) return;
    const t = this.hooks.text;
    this.stack.innerHTML = d.pages.map((page, i) => `<section class="page-wrap ${i === this.current ? 'active' : ''} ${page.hidden ? 'is-hidden' : ''}" data-page="${i}">
        <header class="page-head"><span class="page-label">${t('page.label', { n: i + 1 })}${page.name ? ` · ${escapeText(page.name)}` : ''}</span><span class="grow"></span>
          <button class="page-tool" data-page-action="up" title="${t('page.up')}" aria-label="${t('page.up')}" ${i === 0 ? 'disabled' : ''}>${this.hooks.icon('chevronUp')}</button>
          <button class="page-tool" data-page-action="down" title="${t('page.down')}" aria-label="${t('page.down')}" ${i === d.pages.length - 1 ? 'disabled' : ''}>${this.hooks.icon('chevronDown')}</button>
          <button class="page-tool" data-page-action="hide" title="${t(page.hidden ? 'page.show' : 'page.hide')}" aria-label="${t(page.hidden ? 'page.show' : 'page.hide')}">${this.hooks.icon(page.hidden ? 'eye' : 'eyeOff')}</button>
          <button class="page-tool" data-page-action="duplicate" title="${t('page.duplicate')}" aria-label="${t('page.duplicate')}">${this.hooks.icon('pageDuplicate')}</button>
          <button class="page-tool" data-page-action="delete" title="${t('page.delete')}" aria-label="${t('page.delete')}" ${d.pages.length < 2 ? 'disabled' : ''}>${this.hooks.icon('pageDelete')}</button>
          <button class="page-tool" data-page-action="add" title="${t('page.addAfter')}" aria-label="${t('page.addAfter')}">${this.hooks.icon('pageAdd')}</button>
        </header>
        <div class="page-box"><div class="page-svg"></div><div class="page-grid"></div><div class="page-guides"></div><div class="page-overlay"></div></div>
      </section>`).join('') + `<button class="add-page-big" data-page-action="append" title="${t('page.add')}">${this.hooks.icon('plus')}<span>${t('page.add')}</span></button>`;
    this.applyZoom();
    d.pages.forEach((_, i) => this.renderPage(i));
    this.drawGuides();
    this.renderSelection();
  }

  pageBox(i) { return this.stack.querySelector(`.page-wrap[data-page="${i}"] .page-box`); }

  renderPage(i = this.current) {
    const d = this.design;
    const page = d?.pages[i];
    const box = this.pageBox(i);
    if (!page || !box) return;
    box.querySelector('.page-svg').innerHTML = pageSvg(d, page, { ids: true, editingId: this.editing?.id, width: d.width * this.zoom, height: d.height * this.zoom, prefix: `v${i}_` });
  }

  /** The active page drawn again with its selection (after any change). */
  refresh() {
    this.renderPage(this.current);
    this.drawGuides();
    this.renderSelection();
  }

  applyZoom() {
    const d = this.design;
    if (!d) return;
    if (this.fitMode) this.zoom = this.fitZoom();
    this.el.style.setProperty('--page-w', `${d.width * this.zoom}px`);
    this.el.style.setProperty('--page-h', `${d.height * this.zoom}px`);
    for (const svg of this.stack.querySelectorAll('.page-svg > svg')) {
      svg.setAttribute('width', String(d.width * this.zoom));
      svg.setAttribute('height', String(d.height * this.zoom));
    }
    this.drawGrid();
    this.drawGuides();
    this.drawRulers();
  }

  // ───────────────────────── guides: the safe margin, the bleed, and lines dragged from the rulers

  /** The safe margin (5% of the shorter side) and the bleed (3 mm in from the edge: the cut). */
  marginPx() { const d = this.design; return Math.round(Math.min(d.width, d.height) * 0.05); }

  bleedPx() { return 3 * (96 / 25.4); }

  /** Every page's guides: margin and bleed outlines when shown, and the design's own guide lines. */
  drawGuides() {
    const d = this.design;
    if (!d) return;
    const z = this.zoom;
    const W = r2(d.width * z);
    const H = r2(d.height * z);
    const gx = d.guides?.x ?? [];
    const gy = d.guides?.y ?? [];
    const m = this.marginPx() * z;
    const b = this.bleedPx() * z;
    const html = [
      this.aids.margins ? `<div class="guide-box guide-margin" style="left:${r2(m)}px;top:${r2(m)}px;width:${r2(W - 2 * m)}px;height:${r2(H - 2 * m)}px"></div>` : '',
      this.aids.bleed ? `<div class="guide-box guide-bleed" style="left:${r2(b)}px;top:${r2(b)}px;width:${r2(W - 2 * b)}px;height:${r2(H - 2 * b)}px"></div>` : '',
      ...gx.map((x, k) => `<div class="guide-line guide-v" data-guide="x" data-guide-index="${k}" style="left:${r2(x * z)}px" title="${escapeText(this.hooks.text('guide.tip'))}"></div>`),
      ...gy.map((y, k) => `<div class="guide-line guide-h" data-guide="y" data-guide-index="${k}" style="top:${r2(y * z)}px" title="${escapeText(this.hooks.text('guide.tip'))}"></div>`),
    ].join('');
    this.stack.querySelectorAll('.page-guides').forEach((g, i) => { g.innerHTML = html + this.commentPins(i); });
  }

  /** A pin at the top right of every element with open comments (a click opens the Comments tab). */
  commentPins(i) {
    const page = this.design.pages[i];
    const open = (page?.comments ?? []).filter((c) => !c.done);
    if (!open.length) return '';
    const z = this.zoom;
    const counts = new Map();
    for (const c of open) counts.set(c.el ?? '', (counts.get(c.el ?? '') ?? 0) + 1);
    let out = '';
    for (const [id, n] of counts) {
      const found = id ? findElement(page, id) : null;
      const b = found ? bounds(found.el) : { x: this.design.width, y: 0, w: 0 };
      out += `<button type="button" class="comment-pin" data-comment-pin="${escapeText(id)}" style="left:${r2((b.x + b.w) * z + 14)}px;top:${r2(b.y * z - 14)}px" title="${escapeText(this.hooks.text('comments.pinTip', { n }))}">${n}</button>`;
    }
    return out;
  }

  /**
   * A guide dragged out of a ruler (axis 'x': a vertical line from the left ruler; 'y': a horizontal
   * one from the top ruler), or an existing guide moved; let go outside the page and it goes away.
   */
  dragGuide(e, axis, index = -1) {
    const d = this.design;
    if (!d) return;
    e.preventDefault();
    d.guides ??= { x: [], y: [] };
    d.guides.x ??= [];
    d.guides.y ??= [];
    const list = d.guides[axis];
    let i = index;
    const at = (ev) => {
      const p = this.toPage(ev.clientX, ev.clientY);
      return axis === 'x' ? p.x : p.y;
    };
    const inside = (v) => v >= 0 && v <= (axis === 'x' ? d.width : d.height);
    const move = (ev) => {
      let v = at(ev);
      if (this.hooks.settings().snap !== false) { const step = this.gridStep(); if (this.aids.grid) v = Math.round(v / step) * step; }
      v = Math.round(v);
      if (i < 0) { list.push(v); i = list.length - 1; } else list[i] = v;
      this.drawGuides();
    };
    const up = (ev) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      if (i >= 0 && !inside(at(ev))) list.splice(i, 1);
      this.drawGuides();
      if (i >= 0 || index >= 0) this.hooks.commit('guide');
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  }

  // ───────────────────────── rulers and grid

  /** Rulers and the grid on or off, and the grid's spacing (design px). */
  setAids({ rulers, grid, gridSize, margins = false, bleed = false }) {
    const guidesChanged = Boolean(margins) !== this.aids.margins || Boolean(bleed) !== this.aids.bleed;
    const changed = rulers !== this.aids.rulers || grid !== this.aids.grid || gridSize !== this.aids.gridSize || guidesChanged;
    this.aids = { rulers: Boolean(rulers), grid: Boolean(grid), gridSize: Math.max(4, Number(gridSize) || 20), margins: Boolean(margins), bleed: Boolean(bleed) };
    if (!changed) return;
    this.drawGuides();
    this.el.classList.toggle('with-rulers', this.aids.rulers);
    this.el.classList.toggle('with-grid', this.aids.grid);
    for (const n of this.el.querySelectorAll(':scope > .ruler, :scope > .ruler-corner')) n.hidden = !this.aids.rulers;
    this.drawGrid();
    this.drawRulers();
  }

  /** The spacing of the grid on the screen: the setting, doubled until the dots are not crowded. */
  gridStep() {
    let step = this.aids.gridSize;
    while (step * this.zoom < 8) step *= 2;
    return step;
  }

  /** Dots where the grid lines cross, joined by faint dashed lines, over every page. */
  drawGrid() {
    const d = this.design;
    if (!d) return;
    const on = this.aids.grid;
    const s = +(this.gridStep() * this.zoom).toFixed(3);
    const svg = (id) => `<svg xmlns="http://www.w3.org/2000/svg" width="${r2(d.width * this.zoom)}" height="${r2(d.height * this.zoom)}"><defs><pattern id="${id}" width="${s}" height="${s}" patternUnits="userSpaceOnUse"><path d="M0 0.5H${s}M0.5 0V${s}" fill="none" stroke="rgba(70,90,130,0.18)" stroke-width="1" stroke-dasharray="2 3"/><circle cx="0.5" cy="0.5" r="1.2" fill="rgba(60,80,120,0.32)"/></pattern></defs><rect width="100%" height="100%" fill="url(#${id})"/></svg>`;
    // Each page its own pattern id: a shared one would be taken from another (maybe hidden) view.
    this.gridId ??= `grid${Math.random().toString(36).slice(2, 8)}`;
    this.stack.querySelectorAll('.page-grid').forEach((g, i) => { g.innerHTML = on ? svg(`${this.gridId}_${i}`) : ''; g.hidden = !on; });
  }

  /** The rulers: numbers in the design's unit at a step that suits the zoom, the page's extent, and a red line at the pointer. */
  drawRulers() {
    if (!this.aids.rulers || !this.design || this.el.hidden) return;
    const box = this.pageBox(this.current);
    if (!box) return;
    const page = box.getBoundingClientRect();
    const unit = this.design.unit || 'px';
    const perUnit = { px: 1, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, pt: 96 / 72 }[unit] ?? 1;
    const screenPerUnit = perUnit * this.zoom;
    // The labelled step: 1, 2 or 5 times a power of ten, at least 56 screen pixels apart.
    let major = 1;
    for (let p = 10 ** Math.floor(Math.log10(56 / screenPerUnit) - 1); ; p *= 10) {
      const m = [1, 2, 5].map((k) => k * p).find((v) => v * screenPerUnit >= 56);
      if (m) { major = m; break; }
    }
    const minor = major / (String(major).replace(/0|\./g, '').startsWith('2') ? 4 : 5);
    const css = getComputedStyle(this.el);
    const fg = css.getPropertyValue('--muted').trim() || '#888';
    const bg = css.getPropertyValue('--panel').trim() || css.getPropertyValue('--bg').trim() || '#f4f4f4';
    const accent = css.getPropertyValue('--accent').trim() || '#3b82f6';
    const ratio = devicePixelRatio || 1;
    const draw = (canvas, horizontal) => {
      const r = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(r.width));
      const h = Math.max(1, Math.round(r.height));
      if (canvas.width !== w * ratio || canvas.height !== h * ratio) { canvas.width = w * ratio; canvas.height = h * ratio; }
      const c = canvas.getContext('2d');
      c.setTransform(ratio, 0, 0, ratio, 0, 0);
      c.clearRect(0, 0, w, h);
      c.fillStyle = bg; c.fillRect(0, 0, w, h);
      const length = horizontal ? w : h;
      const thick = horizontal ? h : w;
      // Where the page is: 0 of the design at `origin` along the ruler.
      const origin = horizontal ? page.left - r.left : page.top - r.top;
      const extent = (horizontal ? page.width : page.height);
      c.fillStyle = accent; c.globalAlpha = 0.1;
      horizontal ? c.fillRect(origin, 0, extent, thick) : c.fillRect(0, origin, thick, extent);
      c.globalAlpha = 1;
      c.strokeStyle = fg; c.fillStyle = fg; c.lineWidth = 1;
      c.font = '10px "Segoe UI", system-ui, sans-serif';
      c.beginPath();
      const first = Math.floor(-origin / screenPerUnit / minor) * minor;
      for (let v = first; (v * screenPerUnit + origin) <= length; v += minor) {
        const at = Math.round(v * screenPerUnit + origin) + 0.5;
        const k = Math.round(v / minor);
        const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
        const len = isMajor ? thick * 0.55 : (k % 2 === 0 && major / minor === 4 ? thick * 0.3 : thick * 0.22);
        if (horizontal) { c.moveTo(at, thick); c.lineTo(at, thick - len); } else { c.moveTo(thick, at); c.lineTo(thick - len, at); }
        if (isMajor) {
          const label = String(+v.toFixed(3));
          if (horizontal) c.fillText(label, at + 3, 10);
          else { c.save(); c.translate(10, at + 3); c.rotate(-Math.PI / 2); c.textAlign = 'right'; c.fillText(label, 0, 0); c.restore(); }
        }
      }
      c.stroke();
      c.beginPath();
      if (horizontal) { c.moveTo(0, thick - 0.5); c.lineTo(w, thick - 0.5); } else { c.moveTo(thick - 0.5, 0); c.lineTo(thick - 0.5, h); }
      c.globalAlpha = 0.5; c.stroke(); c.globalAlpha = 1;
      // The pointer: a red line where it is.
      if (this.mouse) {
        const at = Math.round((horizontal ? this.mouse.x - r.left : this.mouse.y - r.top)) + 0.5;
        if (at >= 0 && at <= length) {
          c.strokeStyle = '#e5322d'; c.lineWidth = 1.5;
          c.beginPath();
          if (horizontal) { c.moveTo(at, 0); c.lineTo(at, thick); } else { c.moveTo(0, at); c.lineTo(thick, at); }
          c.stroke();
        }
      }
      canvas.dataset.major = String(major);
      canvas.dataset.unit = unit;
    };
    draw(this.el.querySelector('.ruler-h'), true);
    draw(this.el.querySelector('.ruler-v'), false);
  }

  /** The zoom at which a whole page fits the area. */
  fitZoom() {
    const d = this.design;
    const w = Math.max(200, this.scroller.clientWidth - 80);
    const h = Math.max(150, this.scroller.clientHeight - 90);
    return Math.max(0.02, Math.min(4, w / d.width, h / d.height));
  }

  setZoom(zoom, { fit = false, at = null } = {}) {
    const before = this.zoom;
    this.fitMode = fit;
    this.zoom = fit ? this.fitZoom() : Math.max(0.02, Math.min(8, zoom));
    // Zoom about a point (the pointer): that point of the design stays where it is.
    const rect = this.scroller.getBoundingClientRect();
    const ax = at ? at.x - rect.left : this.scroller.clientWidth / 2;
    const ay = at ? at.y - rect.top : this.scroller.clientHeight / 2;
    const sx = (this.scroller.scrollLeft + ax) / before;
    const sy = (this.scroller.scrollTop + ay) / before;
    this.applyZoom();
    this.renderSelection();
    if (!fit) { this.scroller.scrollLeft = sx * this.zoom - ax; this.scroller.scrollTop = sy * this.zoom - ay; } else this.scrollToPage(this.current, false);
    this.hooks.onZoom?.(this.zoom);
  }

  /** The window or a panel changed size: a fitted zoom fits again. */
  resized() { if (this.fitMode) { this.applyZoom(); this.renderSelection(); } else this.drawRulers(); }

  scrollToPage(i, smooth = true) {
    const wrap = this.stack.querySelector(`.page-wrap[data-page="${i}"]`);
    if (wrap) this.scroller.scrollTo({ top: wrap.offsetTop - 12, behavior: smooth ? 'smooth' : 'auto' });
  }

  setPage(i, { scroll = false } = {}) {
    if (!this.design) return;
    const next = Math.max(0, Math.min(this.design.pages.length - 1, i));
    if (next !== this.current) {
      this.finishTextEdit();
      this.finishCrop();
      this.stack.querySelector('.page-wrap.active')?.classList.remove('active');
      this.current = next;
      this.stack.querySelector(`.page-wrap[data-page="${next}"]`)?.classList.add('active');
      this.selection = [];
      for (const o of this.stack.querySelectorAll('.page-overlay')) o.innerHTML = '';
      this.hooks.onPage?.(next);
      this.hooks.onSelect?.();
    }
    if (scroll) this.scrollToPage(next);
    this.drawRulers();
  }

  // ───────────────────────── selection

  selected() {
    const page = this.page;
    if (!page) return [];
    return this.selection.map((id) => page.elements.find((el) => el.id === id)).filter(Boolean);
  }

  select(ids, { notify = true } = {}) {
    this.selection = [...new Set(ids)].filter((id) => this.page?.elements.some((el) => el.id === id));
    this.renderSelection();
    if (notify) this.hooks.onSelect?.();
  }

  /** Handles, the box and the size label over the active page. */
  renderSelection() {
    for (const o of this.stack.querySelectorAll('.page-overlay')) if (o !== this.overlay()) o.innerHTML = '';
    const overlay = this.overlay();
    if (!overlay) return;
    overlay.querySelectorAll('.sel-box, .sel-handle, .sel-rotate, .sel-size, .line-handle, .hover-box').forEach((n) => n.remove());
    const els = this.selected();
    if (!els.length || this.editing) { if (this.editing) this.placeEditor(); return; }
    const z = this.zoom;
    if (els.length === 1 && els[0].type === 'line') {
      const el = els[0];
      overlay.insertAdjacentHTML('beforeend', `<div class="sel-box line-box ${el.locked ? 'locked' : ''}" style="left:${r2(Math.min(el.x1, el.x2) * z)}px;top:${r2(Math.min(el.y1, el.y2) * z)}px;width:${r2(Math.abs(el.x2 - el.x1) * z)}px;height:${r2(Math.abs(el.y2 - el.y1) * z)}px"></div>`);
      if (!el.locked) for (const [k, x, y] of [['p1', el.x1, el.y1], ['p2', el.x2, el.y2]]) overlay.insertAdjacentHTML('beforeend', `<div class="line-handle" data-handle="${k}" style="left:${r2(x * z)}px;top:${r2(y * z)}px"></div>`);
      return;
    }
    const single = els.length === 1 ? els[0] : null;
    const box = single ? { x: single.x, y: single.y, w: single.w, h: single.h } : unionBounds(els);
    const rot = single ? single.rot || 0 : 0;
    const locked = els.some((el) => el.locked);
    const style = `left:${r2(box.x * z)}px;top:${r2(box.y * z)}px;width:${r2(box.w * z)}px;height:${r2(box.h * z)}px;transform:rotate(${rot}deg)`;
    let handles = '';
    if (!locked && !this.cropping) {
      const kinds = single && CORNERS_ONLY.has(single.type) ? ['nw', 'ne', 'se', 'sw'] : single?.type === 'text' ? ['nw', 'ne', 'se', 'sw', 'e', 'w'] : ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
      handles = kinds.map((k) => `<div class="sel-handle h-${k}" data-handle="${k}" style="cursor:${HANDLE_CURSORS[k]}"></div>`).join('') + '<div class="sel-rotate" data-handle="rotate" title="⟳"></div>';
    }
    overlay.insertAdjacentHTML('beforeend', `<div class="sel-box ${locked ? 'locked' : ''} ${this.cropping ? 'cropping' : ''} ${els.length > 1 ? 'multi' : ''}" style="${style}">${handles}${locked ? `<span class="sel-lock">${this.hooks.icon('lock')}</span>` : ''}</div>`);
    if (els.length > 1) for (const el of els) {
      const b = bounds(el);
      overlay.insertAdjacentHTML('beforeend', `<div class="hover-box" style="left:${r2(b.x * z)}px;top:${r2(b.y * z)}px;width:${r2(b.w * z)}px;height:${r2(b.h * z)}px"></div>`);
    }
  }

  overlay() { return this.pageBox(this.current)?.querySelector('.page-overlay') ?? null; }

  /** Page coordinates of a point on the screen (on page i, the active one by default). */
  toPage(clientX, clientY, i = this.current) {
    const box = this.pageBox(i);
    if (!box) return { x: 0, y: 0 };
    const rect = box.getBoundingClientRect();
    return { x: (clientX - rect.left) / this.zoom, y: (clientY - rect.top) / this.zoom };
  }

  /** The page under a screen point, or -1. */
  pageAt(clientX, clientY) {
    const el = document.elementFromPoint(clientX, clientY)?.closest?.('.page-wrap');
    if (el && this.stack.contains(el)) return Number(el.dataset.page);
    // Between pages: the nearest.
    let best = -1;
    let dist = Infinity;
    for (const wrap of this.stack.querySelectorAll('.page-wrap')) {
      const r = wrap.getBoundingClientRect();
      const d = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
      if (d < dist) { dist = d; best = Number(wrap.dataset.page); }
    }
    return best;
  }

  /** The topmost element of page `i` at a page point. */
  hit(p, i = this.current) {
    const els = this.design.pages[i]?.elements ?? [];
    for (let k = els.length - 1; k >= 0; k -= 1) {
      const el = els[k];
      if (el.hidden) continue;
      if (hitTest(el, p.x, p.y, 2 / this.zoom)) return el;
    }
    return null;
  }

  // ───────────────────────── tools

  /** select | hand | text | draw | eraser | shape:<id> | line | sticky */
  setTool(tool, options = {}) {
    this.finishTextEdit();
    this.tool = tool;
    this.toolOptions = options;
    // A tool that makes something works on nothing selected: the panel shows the tool's own settings.
    if (!['select', 'hand'].includes(tool) && this.selection.length) this.select([]);
    this.el.dataset.tool = tool.split(':')[0];
    this.hooks.onTool?.(tool);
  }

  // ───────────────────────── pointer input

  bind() {
    const s = this.scroller;
    s.addEventListener('pointerdown', (e) => this.onDown(e));
    s.addEventListener('dblclick', (e) => this.onDouble(e));
    s.addEventListener('contextmenu', (e) => {
      if (e.target.closest('textarea')) return; // typing: the text field's own menu (app.js)
      if (this.editing) this.finishTextEdit();
      const i = this.pageAt(e.clientX, e.clientY);
      if (i >= 0 && i !== this.current) this.setPage(i);
      const guide = e.target.closest('[data-guide]');
      if (guide) { this.hooks.onAidContext?.(e, { axis: guide.dataset.guide, index: Number(guide.dataset.guideIndex) }); return; }
      const pin = e.target.closest('[data-comment-pin]');
      if (pin) { this.hooks.onPinContext?.(e, pin.dataset.commentPin); return; }
      if (e.target.closest('.page-head')) { this.hooks.onPageContext?.(e, i); return; }
      const p = this.toPage(e.clientX, e.clientY);
      const hit = i >= 0 ? this.hit(p) : null;
      // The menu is for what is under the pointer: an element (selected now), the selection when the
      // pointer is inside its box, or the page.
      if (hit) { if (!this.selection.includes(hit.id)) this.select([hit.id]); } else if (this.selection.length) {
        const box = unionBounds(this.selected());
        if (!box || p.x < box.x || p.y < box.y || p.x > box.x + box.w || p.y > box.y + box.h) this.select([]);
      }
      this.hooks.onContext?.(e, hit);
    });
    for (const ruler of this.el.querySelectorAll('.ruler, .ruler-corner')) ruler.addEventListener('contextmenu', (e) => this.hooks.onAidContext?.(e, null));
    s.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0022);
      this.setZoom(this.zoom * factor, { at: { x: e.clientX, y: e.clientY } });
    }, { passive: false });
    s.addEventListener('scroll', () => { this.hooks.onScroll?.(); this.drawRulers(); }, { passive: true });
    // The pointer's place, shown on the rulers as a red line.
    this.el.addEventListener('pointermove', (e) => { if (!this.aids.rulers) return; this.mouse = { x: e.clientX, y: e.clientY }; cancelAnimationFrame(this.rulerFrame); this.rulerFrame = requestAnimationFrame(() => this.drawRulers()); });
    this.el.addEventListener('pointerleave', () => { if (!this.aids.rulers) return; this.mouse = null; this.drawRulers(); });
    // Drag out of a ruler: a guide (the top ruler gives a horizontal one, the left a vertical one).
    this.el.querySelector('.ruler-h').addEventListener('pointerdown', (e) => { if (e.button === 0) this.dragGuide(e, 'y'); });
    this.el.querySelector('.ruler-v').addEventListener('pointerdown', (e) => { if (e.button === 0) this.dragGuide(e, 'x'); });
    s.addEventListener('click', (e) => {
      const action = e.target.closest('[data-page-action]');
      if (action) { e.stopPropagation(); const wrap = action.closest('.page-wrap'); this.hooks.onPageAction?.(action.dataset.pageAction, wrap ? Number(wrap.dataset.page) : this.design.pages.length - 1); }
    });
    // Elements dragged from the side panel.
    s.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('application/x-mydesigner-item')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    s.addEventListener('drop', (e) => {
      const raw = e.dataTransfer.getData('application/x-mydesigner-item');
      if (!raw) return;
      e.preventDefault();
      const i = this.pageAt(e.clientX, e.clientY);
      if (i < 0) return;
      this.setPage(i);
      this.hooks.onDropItem?.(JSON.parse(raw), this.toPage(e.clientX, e.clientY, i));
    });
    this.resizeObserver = new ResizeObserver(() => { cancelAnimationFrame(this.resizeFrame); this.resizeFrame = requestAnimationFrame(() => this.resized()); });
    this.resizeObserver.observe(this.scroller);
    this.keyUp = (e) => { if (e.code === 'Space') { this.spaceDown = false; this.el.classList.remove('space-pan'); } };
    this.keyDown = (e) => { if (e.code === 'Space' && !e.repeat && !e.target.closest?.('input, textarea, [contenteditable]') && this.el.isConnected && !this.el.hidden) { this.spaceDown = true; this.el.classList.add('space-pan'); } };
    addEventListener('keyup', this.keyUp);
    addEventListener('keydown', this.keyDown);
  }

  destroy() {
    this.resizeObserver?.disconnect();
    removeEventListener('keyup', this.keyUp);
    removeEventListener('keydown', this.keyDown);
    this.el.remove();
  }

  onDown(e) {
    if (e.target.closest('[data-page-action], textarea, .page-head')) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) { this.startPinch(); return; }
    if (e.button === 1 || this.tool === 'hand' || this.spaceDown) { this.startPan(e); return; }
    if (e.button !== 0) { this.pointers.delete(e.pointerId); return; }
    const handle = e.target.closest('[data-handle]');
    if (handle && !this.editing) { e.preventDefault(); this.startHandle(e, handle.dataset.handle); return; }
    const pin = e.target.closest('[data-comment-pin]');
    if (pin) { e.preventDefault(); this.pointers.delete(e.pointerId); this.hooks.onCommentPin?.(pin.dataset.commentPin); return; }
    const guide = e.target.closest('[data-guide]');
    if (guide && !this.editing) { this.dragGuide(e, guide.dataset.guide, Number(guide.dataset.guideIndex)); return; }
    const i = this.pageAt(e.clientX, e.clientY);
    const inside = Boolean(e.target.closest('.page-box'));
    if (i < 0) return;
    if (this.editing && e.target.closest('[data-edit-move]')) {
      const el = this.editing.el;
      e.preventDefault();
      this.finishTextEdit();
      if (findElement(this.page, el.id)) { this.select([el.id]); this.startMove(e, this.toPage(e.clientX, e.clientY), el); }
      return;
    }
    if (this.editing) this.finishTextEdit();
    if (i !== this.current) this.setPage(i);
    const p = this.toPage(e.clientX, e.clientY);
    this.scroller.focus({ preventScroll: true });
    const tool = this.tool;
    if (tool === 'draw') { e.preventDefault(); this.startDraw(e, p); return; }
    if (tool === 'eraser') { e.preventDefault(); this.startErase(e, p); return; }
    if (tool.startsWith('shape:') || ['line', 'arrow', 'frame', 'text', 'sticky'].includes(tool)) { e.preventDefault(); this.startCreate(e, p, tool); return; }
    if (this.cropping) {
      const el = this.cropping;
      if (hitTest(el, p.x, p.y)) { e.preventDefault(); this.startCropPan(e, el, p); return; }
      this.finishCrop();
    }
    const hit = inside ? this.hit(p) : null;
    if (!hit) {
      if (!e.shiftKey) this.select([]);
      if (inside) this.startMarquee(e, p, e.shiftKey ? [...this.selection] : []);
      return;
    }
    e.preventDefault();
    const already = this.selection.includes(hit.id);
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      this.select(already ? this.selection.filter((id) => id !== hit.id) : [...this.selection, hit.id]);
      return;
    }
    if (!already) this.select([hit.id]);
    this.startMove(e, p, hit);
  }

  /** Follows one pointer until it is released: move(e) on each move, up(e, moved) at the end. */
  track(e, move, up) {
    const id = e.pointerId;
    const start = { x: e.clientX, y: e.clientY };
    let moved = false;
    let frame = 0;
    let last = null;
    const onMove = (ev) => {
      if (ev.pointerId !== id) return;
      this.pointers.set(id, { x: ev.clientX, y: ev.clientY });
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 3) return;
      moved = true;
      last = ev;
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (last) move(last); });
    };
    const onUp = (ev) => {
      if (ev.pointerId !== id) return;
      cancelAnimationFrame(frame);
      if (moved && last) move(last);
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onUp);
      this.pointers.delete(id);
      this.clearGuides();
      up(ev, moved);
    };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onUp);
  }

  startPan(e) {
    e.preventDefault();
    const sx = this.scroller.scrollLeft;
    const sy = this.scroller.scrollTop;
    this.el.classList.add('panning');
    this.track(e, (ev) => {
      this.scroller.scrollLeft = sx - (ev.clientX - e.clientX);
      this.scroller.scrollTop = sy - (ev.clientY - e.clientY);
    }, () => this.el.classList.remove('panning'));
  }

  startPinch() {
    const [a, b] = [...this.pointers.values()];
    const d0 = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const z0 = this.zoom;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const onMove = () => {
      if (this.pointers.size < 2) return;
      const [p, q] = [...this.pointers.values()];
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      this.setZoom(z0 * (d / d0), { at: mid });
    };
    const onUp = () => { if (this.pointers.size < 2) { removeEventListener('pointermove', onMove); removeEventListener('pointerup', onUp); } };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
  }

  startMarquee(e, p0, keep) {
    const overlay = this.overlay();
    const z = this.zoom;
    const rect = document.createElement('div');
    rect.className = 'marquee';
    overlay.append(rect);
    this.track(e, (ev) => {
      const p = this.toPage(ev.clientX, ev.clientY);
      const box = { x: Math.min(p0.x, p.x), y: Math.min(p0.y, p.y), w: Math.abs(p.x - p0.x), h: Math.abs(p.y - p0.y) };
      Object.assign(rect.style, { left: `${box.x * z}px`, top: `${box.y * z}px`, width: `${box.w * z}px`, height: `${box.h * z}px` });
      const ids = this.page.elements.filter((el) => !el.hidden && overlaps(bounds(el), box)).map((el) => el.id);
      this.select([...keep, ...ids], { notify: false });
      overlay.append(rect);
    }, (ev, moved) => {
      rect.remove();
      if (moved) this.hooks.onSelect?.();
    });
  }

  // ───────────────────────── moving, with snapping

  /** Lines to snap to on the active page: its edges and centre, and every other element's. */
  snapLines(exclude) {
    const d = this.design;
    const xs = [0, d.width / 2, d.width];
    const ys = [0, d.height / 2, d.height];
    for (const el of this.page.elements) {
      if (exclude.has(el.id) || el.hidden) continue;
      const b = bounds(el);
      xs.push(b.x, b.x + b.w / 2, b.x + b.w);
      ys.push(b.y, b.y + b.h / 2, b.y + b.h);
    }
    for (const g of d.guides?.x ?? []) xs.push(g);
    for (const g of d.guides?.y ?? []) ys.push(g);
    return { xs, ys };
  }

  /** The nudge (dx, dy) that puts a box's edge or centre on a snap line, and the guides to show. */
  snap(box, lines) {
    if (this.hooks.settings().snap === false) return { dx: 0, dy: 0, gx: [], gy: [] };
    const limit = 7 / this.zoom;
    const best = (values, targets) => {
      let found = null;
      for (const v of values) for (const t of targets) {
        const d = t - v;
        if (Math.abs(d) <= limit && (!found || Math.abs(d) < Math.abs(found.d))) found = { d, t };
      }
      return found;
    };
    const fx = best([box.x, box.x + box.w / 2, box.x + box.w], lines.xs);
    const fy = best([box.y, box.y + box.h / 2, box.y + box.h], lines.ys);
    const dx = fx?.d ?? 0;
    const dy = fy?.d ?? 0;
    const moved = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
    const near = (a, b) => Math.abs(a - b) < 0.5;
    const gx = fx ? lines.xs.filter((t) => [moved.x, moved.x + moved.w / 2, moved.x + moved.w].some((v) => near(v, t))) : [];
    const gy = fy ? lines.ys.filter((t) => [moved.y, moved.y + moved.h / 2, moved.y + moved.h].some((v) => near(v, t))) : [];
    return { dx, dy, gx: [...new Set(gx)], gy: [...new Set(gy)] };
  }

  showGuides(gx, gy) {
    const overlay = this.overlay();
    if (!overlay) return;
    overlay.querySelectorAll('.guide').forEach((g) => g.remove());
    const z = this.zoom;
    for (const x of gx) overlay.insertAdjacentHTML('beforeend', `<div class="guide v" style="left:${r2(x * z)}px"></div>`);
    for (const y of gy) overlay.insertAdjacentHTML('beforeend', `<div class="guide h" style="top:${r2(y * z)}px"></div>`);
  }

  clearGuides() { this.overlay()?.querySelectorAll('.guide').forEach((g) => g.remove()); }

  startMove(e, p0, hit) {
    let els = this.selected().filter((el) => !el.locked);
    if (!els.length) return;
    const alt = e.altKey;
    let duplicated = false;
    const starts = new Map();
    const remember = () => { starts.clear(); for (const el of els) starts.set(el.id, clone(el)); };
    remember();
    const box0 = unionBounds(els);
    const lines = this.snapLines(new Set(els.map((el) => el.id)));
    let dx = 0;
    let dy = 0;
    this.track(e, (ev) => {
      if (alt && !duplicated) {
        // Alt + drag: the copies move, the originals stay.
        duplicated = true;
        const copies = els.map((el) => ({ ...clone(el), id: uid('e') }));
        const page = this.page;
        const top = Math.max(...els.map((el) => page.elements.indexOf(el)));
        page.elements.splice(top + 1, 0, ...copies);
        els = copies;
        remember();
        this.selection = copies.map((c) => c.id);
      }
      const p = this.toPage(ev.clientX, ev.clientY);
      dx = p.x - p0.x;
      dy = p.y - p0.y;
      if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const s = this.snap({ ...box0, x: box0.x + dx, y: box0.y + dy }, lines);
      dx += s.dx;
      dy += s.dy;
      this.showGuides(s.gx, s.gy);
      for (const el of els) { const o = starts.get(el.id); Object.assign(el, { x: o.x, y: o.y }); if (el.type === 'line') Object.assign(el, { x1: o.x1, y1: o.y1, x2: o.x2, y2: o.y2 }); moveBy(el, dx, dy); }
      this.renderPage();
      this.renderSelection();
      this.hooks.onLive?.();
    }, (ev, moved) => {
      if (!moved) {
        // A click on one of several selected: that one alone.
        if (this.selection.length > 1 && !ev.shiftKey) this.select([hit.id]);
        return;
      }
      // A picture dropped on a frame fills the frame.
      if (els.length === 1 && els[0].type === 'image') {
        const p = this.toPage(ev.clientX, ev.clientY);
        const frame = this.page.elements.slice().reverse().find((el) => el.type === 'frame' && el.id !== els[0].id && hitTest(el, p.x, p.y));
        if (frame) { this.fillFrame(frame, els[0]); return; }
      }
      this.renderPage();
      this.renderSelection();
      this.hooks.commit(duplicated ? 'duplicate' : 'move');
    });
  }

  /** A frame takes a picture (the picture element goes). */
  fillFrame(frame, picture) {
    Object.assign(frame, { src: picture.src, natW: picture.natW, natH: picture.natH, filter: picture.filter ?? 'none', adjust: clone(picture.adjust ?? {}) });
    frame.crop = coverCrop(frame.w, frame.h, picture.natW, picture.natH);
    const list = this.page.elements;
    list.splice(list.indexOf(picture), 1);
    this.select([frame.id]);
    this.renderPage();
    this.hooks.commit('fillFrame');
  }

  // ───────────────────────── resizing and turning

  startHandle(e, kind) {
    const els = this.selected().filter((el) => !el.locked);
    if (!els.length) return;
    if (kind === 'rotate') { this.startRotate(e, els); return; }
    if (kind === 'p1' || kind === 'p2') { this.startLineEnd(e, els[0], kind); return; }
    if (els.length === 1) this.startResize(e, els[0], kind); else this.startGroupResize(e, els, kind);
  }

  startResize(e, el, kind) {
    const o = clone(el);
    const rot = o.rot || 0;
    const c0 = { x: o.x + o.w / 2, y: o.y + o.h / 2 };
    const corner = kind.length === 2;
    const keepAspect = ASPECT_TYPES.has(o.type) && (corner || CORNERS_ONLY.has(o.type));
    const cropSide = (o.type === 'image' || (o.type === 'frame' && o.src)) && !corner;
    const lines = this.snapLines(new Set([el.id]));
    this.track(e, (ev) => {
      const pp = this.toPage(ev.clientX, ev.clientY);
      // The pointer in the element's own (unturned) frame.
      const p = rotatePoint(pp.x, pp.y, c0.x, c0.y, -rot);
      let left = o.x;
      let top = o.y;
      let right = o.x + o.w;
      let bottom = o.y + o.h;
      if (kind.includes('w')) left = Math.min(p.x, right - 4);
      if (kind.includes('e')) right = Math.max(p.x, left + 4);
      if (kind.includes('n')) top = Math.min(p.y, bottom - 4);
      if (kind.includes('s')) bottom = Math.max(p.y, top + 4);
      // Snapping (unturned elements): the moving edges go to the guides.
      if (!rot && this.hooks.settings().snap !== false) {
        const lim = 7 / this.zoom;
        const near = (v, list) => list.reduce((b, t) => (Math.abs(t - v) <= lim && (b === null || Math.abs(t - v) < Math.abs(b - v)) ? t : b), null);
        const gx = [];
        const gy = [];
        if (kind.includes('w')) { const s = near(left, lines.xs); if (s !== null) { left = s; gx.push(s); } }
        if (kind.includes('e')) { const s = near(right, lines.xs); if (s !== null) { right = s; gx.push(s); } }
        if (kind.includes('n')) { const s = near(top, lines.ys); if (s !== null) { top = s; gy.push(s); } }
        if (kind.includes('s')) { const s = near(bottom, lines.ys); if (s !== null) { bottom = s; gy.push(s); } }
        this.showGuides(gx, gy);
      }
      let w = right - left;
      let h = bottom - top;
      if ((keepAspect || (corner && ev.shiftKey) || (corner && o.type === 'text')) && o.w && o.h) {
        const scale = Math.max(w / o.w, h / o.h);
        w = o.w * scale;
        h = o.h * scale;
        if (kind.includes('w')) left = o.x + o.w - w; else right = left + w;
        if (kind.includes('n')) top = o.y + o.h - h; else bottom = top + h;
      }
      // The new centre, turned back into page coordinates.
      const c = rotatePoint(left + w / 2, top + h / 2, c0.x, c0.y, rot);
      const box = { x: c.x - w / 2, y: c.y - h / 2, w, h };
      if (o.type === 'text') {
        if (corner) { el.size = Math.max(4, o.size * (w / o.w)); el.w = w; fitTextHeight(el); }
        else { el.w = Math.max(el.size * 0.8, w); fitTextHeight(el); }
        // Keep the side or corner opposite the handle where it was.
        const fixed = rotatePoint(kind.includes('w') ? o.x + o.w : o.x, kind.includes('n') ? o.y + o.h : o.y, c0.x, c0.y, rot);
        const local = { x: kind.includes('w') ? -el.w : 0, y: kind.includes('n') ? -el.h : 0 };
        const centre = rotatePoint(fixed.x + local.x + el.w / 2, fixed.y + local.y + el.h / 2, fixed.x, fixed.y, rot);
        el.x = centre.x - el.w / 2;
        el.y = centre.y - el.h / 2;
      } else if (cropSide) {
        Object.assign(el, box);
        el.crop = sideCrop(o, kind, w, h);
      } else {
        Object.assign(el, box);
        if (o.type === 'table') el.h = Math.max(el.h, tableHeight(el));
        if (o.type === 'group' && corner && !ev.shiftKey) { /* the group scales its children */ }
      }
      this.renderPage();
      this.renderSelection();
      this.showSize(el);
      this.hooks.onLive?.();
    }, (ev, moved) => { this.overlay()?.querySelector('.sel-size')?.remove(); if (moved) this.hooks.commit('resize'); });
  }

  /** Several elements resized as one box (no turn). */
  startGroupResize(e, els, kind) {
    const starts = els.map((el) => clone(el));
    const b0 = unionBounds(els);
    this.track(e, (ev) => {
      const p = this.toPage(ev.clientX, ev.clientY);
      let left = b0.x;
      let top = b0.y;
      let right = b0.x + b0.w;
      let bottom = b0.y + b0.h;
      if (kind.includes('w')) left = Math.min(p.x, right - 4);
      if (kind.includes('e')) right = Math.max(p.x, left + 4);
      if (kind.includes('n')) top = Math.min(p.y, bottom - 4);
      if (kind.includes('s')) bottom = Math.max(p.y, top + 4);
      let sx = (right - left) / b0.w;
      let sy = (bottom - top) / b0.h;
      if (kind.length === 2) { const s = Math.max(sx, sy); sx = s; sy = s; if (kind.includes('w')) left = right - b0.w * s; if (kind.includes('n')) top = bottom - b0.h * s; }
      els.forEach((el, i) => {
        const o = starts[i];
        if (o.type === 'line') {
          Object.assign(el, { x1: left + (o.x1 - b0.x) * sx, y1: top + (o.y1 - b0.y) * sy, x2: left + (o.x2 - b0.x) * sx, y2: top + (o.y2 - b0.y) * sy });
          syncLineBox(el);
          return;
        }
        const cx = left + (o.x + o.w / 2 - b0.x) * sx;
        const cy = top + (o.y + o.h / 2 - b0.y) * sy;
        const w = o.w * (ASPECT_TYPES.has(o.type) || o.type === 'text' ? Math.min(sx, sy) : sx);
        const h = o.h * (ASPECT_TYPES.has(o.type) || o.type === 'text' ? Math.min(sx, sy) : sy);
        Object.assign(el, { x: cx - w / 2, y: cy - h / 2, w, h });
        if (o.type === 'text' || (o.type === 'shape' && o.text)) { el.size = o.size * Math.min(sx, sy); fitTextHeight(el); }
      });
      this.renderPage();
      this.renderSelection();
      this.hooks.onLive?.();
    }, (ev, moved) => { if (moved) this.hooks.commit('resize'); });
  }

  showSize(el) {
    const overlay = this.overlay();
    if (!overlay) return;
    let tag = overlay.querySelector('.sel-size');
    if (!tag) { tag = document.createElement('div'); tag.className = 'sel-size'; overlay.append(tag); }
    const b = bounds(el);
    tag.textContent = `${Math.round(el.w)} × ${Math.round(el.h)}`;
    tag.style.left = `${(b.x + b.w / 2) * this.zoom}px`;
    tag.style.top = `${(b.y + b.h) * this.zoom + 14}px`;
  }

  startRotate(e, els) {
    const starts = els.map((el) => clone(el));
    const box = els.length === 1 ? { x: els[0].x, y: els[0].y, w: els[0].w, h: els[0].h } : unionBounds(els);
    const c = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const p0 = this.toPage(e.clientX, e.clientY);
    const a0 = Math.atan2(p0.y - c.y, p0.x - c.x);
    this.track(e, (ev) => {
      const p = this.toPage(ev.clientX, ev.clientY);
      let delta = ((Math.atan2(p.y - c.y, p.x - c.x) - a0) * 180) / Math.PI;
      if (els.length === 1) {
        let angle = (starts[0].rot || 0) + delta;
        angle = ((angle % 360) + 360) % 360;
        if (ev.shiftKey) angle = Math.round(angle / 15) * 15;
        else for (const snapTo of [0, 90, 180, 270, 360]) if (Math.abs(angle - snapTo) < 3) angle = snapTo % 360;
        els[0].rot = Math.round(angle * 10) / 10;
        this.showAngle(els[0]);
      } else {
        if (ev.shiftKey) delta = Math.round(delta / 15) * 15;
        els.forEach((el, i) => {
          const o = starts[i];
          if (o.type === 'line') {
            const a = rotatePoint(o.x1, o.y1, c.x, c.y, delta);
            const b = rotatePoint(o.x2, o.y2, c.x, c.y, delta);
            Object.assign(el, { x1: a.x, y1: a.y, x2: b.x, y2: b.y });
            syncLineBox(el);
            return;
          }
          const m = rotatePoint(o.x + o.w / 2, o.y + o.h / 2, c.x, c.y, delta);
          Object.assign(el, { x: m.x - o.w / 2, y: m.y - o.h / 2, rot: (((o.rot || 0) + delta) % 360 + 360) % 360 });
        });
      }
      this.renderPage();
      this.renderSelection();
      this.hooks.onLive?.();
    }, (ev, moved) => { this.overlay()?.querySelector('.sel-size')?.remove(); if (moved) this.hooks.commit('rotate'); });
  }

  showAngle(el) {
    this.showSize(el);
    const tag = this.overlay()?.querySelector('.sel-size');
    if (tag) tag.textContent = `${Math.round(el.rot)}°`;
  }

  startLineEnd(e, el, which) {
    const other = which === 'p1' ? { x: el.x2, y: el.y2 } : { x: el.x1, y: el.y1 };
    const lines = this.snapLines(new Set([el.id]));
    this.track(e, (ev) => {
      let p = this.toPage(ev.clientX, ev.clientY);
      if (ev.shiftKey) {
        // 45° steps.
        const a = Math.round(Math.atan2(p.y - other.y, p.x - other.x) / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(p.x - other.x, p.y - other.y);
        p = { x: other.x + Math.cos(a) * len, y: other.y + Math.sin(a) * len };
      } else {
        const s = this.snap({ x: p.x, y: p.y, w: 0, h: 0 }, lines);
        p = { x: p.x + s.dx, y: p.y + s.dy };
        this.showGuides(s.gx, s.gy);
      }
      if (which === 'p1') { el.x1 = p.x; el.y1 = p.y; } else { el.x2 = p.x; el.y2 = p.y; }
      syncLineBox(el);
      this.renderPage();
      this.renderSelection();
      this.hooks.onLive?.();
    }, (ev, moved) => { if (moved) this.hooks.commit('line'); });
  }

  // ───────────────────────── making elements by dragging

  startCreate(e, p0, tool) {
    const overlay = this.overlay();
    const z = this.zoom;
    const ghost = document.createElement('div');
    const isLine = tool === 'line' || tool === 'arrow';
    ghost.className = isLine ? 'create-ghost line' : 'create-ghost';
    overlay.append(ghost);
    let p1 = p0;
    this.track(e, (ev) => {
      p1 = this.toPage(ev.clientX, ev.clientY);
      if (ev.shiftKey && !isLine) { const s = Math.max(Math.abs(p1.x - p0.x), Math.abs(p1.y - p0.y)); p1 = { x: p0.x + Math.sign(p1.x - p0.x || 1) * s, y: p0.y + Math.sign(p1.y - p0.y || 1) * s }; }
      if (isLine) {
        const len = Math.hypot(p1.x - p0.x, p1.y - p0.y) * z;
        const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
        Object.assign(ghost.style, { left: `${p0.x * z}px`, top: `${p0.y * z}px`, width: `${len}px`, transform: `rotate(${angle}rad)` });
      } else Object.assign(ghost.style, { left: `${Math.min(p0.x, p1.x) * z}px`, top: `${Math.min(p0.y, p1.y) * z}px`, width: `${Math.abs(p1.x - p0.x) * z}px`, height: `${Math.abs(p1.y - p0.y) * z}px` });
    }, (ev, moved) => {
      ghost.remove();
      const scale = Math.min(this.design.width, this.design.height) / 1080;
      // The tool's settings (the right panel shows them while the tool is in use).
      const set = this.hooks.toolProps?.(tool) ?? {};
      let el;
      if (isLine) {
        const end = moved ? p1 : { x: p0.x + 300 * scale, y: p0.y };
        el = makeElement('line', { x1: p0.x, y1: p0.y, x2: end.x, y2: end.y, ...set });
        syncLineBox(el);
      } else {
        const box = moved && Math.abs(p1.x - p0.x) > 4 ? { x: Math.min(p0.x, p1.x), y: Math.min(p0.y, p1.y), w: Math.abs(p1.x - p0.x), h: Math.abs(p1.y - p0.y) } : null;
        if (tool === 'text') {
          el = makeElement('text', { text: '', ...set, x: p0.x, y: p0.y, w: box?.w ?? 500 * scale });
          fitTextHeight(el);
        } else if (tool === 'frame') {
          const s = 360 * scale;
          el = makeElement('frame', { ...set, x: box?.x ?? p0.x - s / 2, y: box?.y ?? p0.y - s / 2, w: box?.w ?? s, h: box?.h ?? s });
        } else if (tool === 'sticky') {
          const s = 300 * scale;
          el = makeElement('shape', { ...set, text: '', x: box?.x ?? p0.x - s / 2, y: box?.y ?? p0.y - s / 2, w: box?.w ?? s, h: box?.h ?? s });
        } else {
          const s = 260 * scale;
          el = makeElement('shape', { ...set, shape: tool.slice(6), x: box?.x ?? p0.x - s / 2, y: box?.y ?? p0.y - s / 2, w: box?.w ?? s, h: box?.h ?? (box ? box.h : s) });
          if (box && box.h < 4) el.h = el.w;
        }
      }
      this.page.elements.push(el);
      this.renderPage();
      this.select([el.id]);
      this.hooks.commit(isLine ? 'addLine' : tool === 'text' ? 'addText' : tool === 'frame' ? 'addFrame' : 'addShape');
      if (!this.hooks.settings().keepTool) this.setTool('select');
      if (tool === 'text' || tool === 'sticky') this.startTextEdit(el.id);
    });
  }

  // ───────────────────────── drawing

  startDraw(e, p0) {
    const opts = { color: '#1f2430', size: 6, brush: 'pen', ...this.toolOptions };
    const pts = [[p0.x, p0.y, e.pressure || 0.5]];
    const overlay = this.overlay();
    const z = this.zoom;
    const svgNS = 'http://www.w3.org/2000/svg';
    const preview = document.createElementNS(svgNS, 'svg');
    preview.setAttribute('class', 'draw-preview');
    preview.setAttribute('viewBox', `0 0 ${this.design.width} ${this.design.height}`);
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', opts.color);
    // The brush's own look while drawing (its first layer).
    const look = strokeLook(opts.brush, widthOf(opts.brush, opts.size))[0];
    path.setAttribute('stroke-width', String(look.width));
    path.setAttribute('stroke-linecap', look.cap ?? 'round');
    path.setAttribute('stroke-linejoin', 'round');
    if (look.opacity < 1) path.setAttribute('opacity', String(look.opacity));
    if (look.dash) path.setAttribute('stroke-dasharray', look.dash);
    preview.append(path);
    overlay.append(preview);
    const id = e.pointerId;
    // Every pointer move (coalesced events too: a pen's full detail).
    const onMove = (ev) => {
      if (ev.pointerId !== id) return;
      const coalesced = ev.getCoalescedEvents?.();
      for (const c of coalesced?.length ? coalesced : [ev]) {
        const p = this.toPage(c.clientX, c.clientY);
        const last = pts[pts.length - 1];
        if (Math.hypot(p.x - last[0], p.y - last[1]) * z >= 1.2) pts.push([p.x, p.y, c.pressure || 0.5]);
      }
      path.setAttribute('d', smoothPath(brushPoints(opts.brush, pts)));
    };
    const onUp = (ev) => {
      if (ev.pointerId !== id) return;
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      this.pointers.delete(id);
      preview.remove();
      if (pts.length === 1) pts.push([p0.x + 0.5, p0.y + 0.5, pts[0][2]]);
      const el = drawElement(pts, opts, e.pointerType === 'pen');
      this.page.elements.push(el);
      this.renderPage();
      this.hooks.commit('draw');
    };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
  }

  startErase(e, p0) {
    const page = this.page;
    let removed = 0;
    const eraseAt = (p) => {
      const r = 8 / this.zoom;
      for (let k = page.elements.length - 1; k >= 0; k -= 1) {
        const el = page.elements[k];
        if (el.type === 'draw' && !el.locked && hitTest(el, p.x, p.y, r)) { page.elements.splice(k, 1); removed += 1; }
      }
      this.renderPage();
    };
    eraseAt(p0);
    this.track(e, (ev) => eraseAt(this.toPage(ev.clientX, ev.clientY)), () => { if (removed) { this.select([]); this.hooks.commit('erase'); } });
  }

  // ───────────────────────── typing text in place

  onDouble(e) {
    if (this.tool !== 'select' || e.target.closest('.page-head, textarea')) return;
    const i = this.pageAt(e.clientX, e.clientY);
    if (i !== this.current) return;
    const p = this.toPage(e.clientX, e.clientY);
    const hit = this.hit(p);
    if (!hit || hit.locked) return;
    if (hit.type === 'text' || hit.type === 'shape') this.startTextEdit(hit.id);
    else if (hit.type === 'image' || (hit.type === 'frame' && hit.src)) this.startCrop(hit.id);
    else if (hit.type === 'table') this.startCellEdit(hit, p);
    else this.hooks.onDoubleElement?.(hit);
  }

  startTextEdit(id) {
    const found = findElement(this.page, id);
    if (!found || !['text', 'shape'].includes(found.el.type)) return;
    this.finishCrop();
    this.finishTextEdit();
    const el = found.el;
    this.select([el.id], { notify: false });
    const before = el.text;
    const area = document.createElement('textarea');
    area.className = 'text-editor';
    area.spellcheck = this.hooks.settings().spellcheck !== false;
    area.value = el.text ?? '';
    area.setAttribute('aria-label', this.hooks.text('tip.editText'));
    // While typing, a frame around the box and a grip at its corner still move it (the text field
    // itself keeps the press for the caret and selecting text).
    const frame = document.createElement('div');
    frame.className = 'edit-frame';
    frame.dataset.editMove = '';
    frame.title = this.hooks.text('tip.dragToMove');
    const grip = document.createElement('div');
    grip.className = 'edit-move';
    grip.dataset.editMove = '';
    grip.title = this.hooks.text('tip.dragToMove');
    grip.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/></svg>';
    this.editing = { id: el.id, el, area, before, frame, grip };
    this.renderPage();
    this.overlay().append(frame, grip, area);
    this.placeEditor();
    area.addEventListener('input', () => {
      el.text = area.value;
      if (el.type === 'text') fitTextHeight(el);
      this.placeEditor();
      this.hooks.onLive?.();
    });
    area.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); this.finishTextEdit(); }
      ev.stopPropagation();
    });
    // (The field's own context menu is no reason to stop typing.)
    area.addEventListener('blur', () => setTimeout(() => { if (this.editing?.area === area && document.activeElement !== area && !document.activeElement?.closest?.('.menu-layer')) this.finishTextEdit(); }, 0));
    area.focus();
    area.select();
    this.hooks.onEditText?.(true);
  }

  /** The text field sits exactly over the text it edits (same font, size, line height, turn). */
  placeEditor() {
    const ed = this.editing;
    if (!ed) return;
    const { el, area } = ed;
    const z = this.zoom;
    const shape = el.type === 'shape';
    const pad = shape ? Math.min(el.w, el.h) * 0.08 + 4 : 0;
    const width = el.w - pad * 2;
    const layout = layoutText({ ...el, text: el.text || ' ' }, width);
    const top = shape ? (el.valign === 'top' ? pad : el.valign === 'bottom' ? el.h - pad - layout.height : (el.h - layout.height) / 2) : 0;
    const cx = el.x + el.w / 2;
    const cy = el.y + el.h / 2;
    Object.assign(area.style, {
      left: `${(el.x + pad) * z}px`,
      top: `${(el.y + top) * z}px`,
      width: `${width * z}px`,
      height: `${Math.max(layout.height, layout.lineHeight) * z + 2}px`,
      font: `${el.italic ? 'italic ' : ''}${el.bold ? 700 : 400} ${el.size * z}px ${fontStack(el.font)}`,
      lineHeight: `${layout.lineHeight * z}px`,
      letterSpacing: `${layout.letterSpacing * z}px`,
      color: el.color,
      textAlign: el.align === 'justify' ? 'left' : el.align,
      textTransform: el.case === 'upper' ? 'uppercase' : el.case === 'lower' ? 'lowercase' : 'none',
      paddingLeft: el.list && el.list !== 'none' ? `${layout.listIndent * z}px` : '0',
      transformOrigin: `${(cx - el.x - pad) * z}px ${(cy - el.y - top) * z}px`,
      transform: `rotate(${el.rot || 0}deg)`,
    });
    const band = 8;
    if (ed.frame) {
      Object.assign(ed.frame.style, {
        left: `${el.x * z - band}px`, top: `${el.y * z - band}px`, width: `${el.w * z + band * 2}px`, height: `${el.h * z + band * 2}px`,
        transformOrigin: `${(cx - el.x) * z + band}px ${(cy - el.y) * z + band}px`, transform: `rotate(${el.rot || 0}deg)`,
      });
    }
    if (ed.grip) Object.assign(ed.grip.style, { left: `${el.x * z - band - 24}px`, top: `${el.y * z - band}px` });
  }

  finishTextEdit() {
    const ed = this.editing;
    if (!ed) return;
    this.editing = null;
    ed.area.remove();
    ed.frame?.remove();
    ed.grip?.remove();
    const { el } = ed;
    // An empty new text box goes away.
    if (el.type === 'text' && !String(el.text ?? '').trim()) {
      const list = this.page?.elements;
      const i = list?.indexOf(el) ?? -1;
      if (i >= 0) list.splice(i, 1);
      this.selection = [];
    }
    this.renderPage();
    this.renderSelection();
    this.hooks.onEditText?.(false);
    if (el.text !== ed.before || el.type === 'text') this.hooks.commit('typing');
    this.hooks.onSelect?.();
  }

  /** The cell of a table at a page point: { r, c, x, y, widths, heights, cols }. */
  cellAt(el, p) {
    const rows = el.rows;
    const cols = Math.max(1, ...rows.map((r) => r.length));
    const widths = (el.colW?.length === cols ? el.colW : Array(cols).fill(1 / cols)).map((f) => f * el.w);
    const local = rotatePoint(p.x, p.y, el.x + el.w / 2, el.y + el.h / 2, -(el.rot || 0));
    let x = el.x;
    let c = 0;
    while (c < cols - 1 && local.x > x + widths[c]) { x += widths[c]; c += 1; }
    const total = tableHeight(el);
    const scale = el.h > total ? el.h / total : 1;
    const heights = rows.map((row, r) => {
      const pad = el.pad ?? el.size * 0.5;
      return Math.max(el.size * 1.6, ...row.map((cell, k) => layoutText({ ...el, text: cell, bold: el.header && r === 0 }, Math.max(4, widths[k] - pad * 2)).height + pad * 2)) * scale;
    });
    let y = el.y;
    let r = 0;
    while (r < rows.length - 1 && local.y > y + heights[r]) { y += heights[r]; r += 1; }
    return { r, c, x, y, widths, heights, cols };
  }

  /** A table cell typed in place (double click): the cell under the pointer. */
  startCellEdit(el, p) {
    const { rows } = el;
    const { r, c, x, y, widths, heights, cols } = this.cellAt(el, p);
    const area = document.createElement('textarea');
    area.className = 'text-editor cell-editor';
    area.value = rows[r]?.[c] ?? '';
    const z = this.zoom;
    Object.assign(area.style, { left: `${x * z}px`, top: `${y * z}px`, width: `${widths[c] * z}px`, height: `${heights[r] * z}px`, font: `${el.header && r === 0 ? 700 : 400} ${el.size * z}px ${fontStack(el.font)}`, color: el.header && r === 0 ? el.headerColor : el.color, background: 'rgba(255,255,255,0.92)', padding: `${(el.pad ?? 8) * z}px` });
    this.overlay().append(area);
    area.focus();
    area.select();
    let closed = false;
    const done = (keep) => {
      // Removing the focused editor fires its blur, which comes back here: once is enough.
      if (closed || !area.isConnected) return;
      closed = true;
      area.remove();
      if (keep && area.value !== (rows[r][c] ?? '')) {
        rows[r][c] = area.value;
        el.h = Math.max(el.h, tableHeight(el));
        this.renderPage();
        this.renderSelection();
        this.hooks.commit('tableCell');
      }
    };
    area.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Escape') { ev.preventDefault(); done(false); }
      if (ev.key === 'Tab') {
        ev.preventDefault();
        done(true);
        const next = ev.shiftKey ? (c > 0 ? [r, c - 1] : [r - 1, cols - 1]) : (c < cols - 1 ? [r, c + 1] : [r + 1, 0]);
        if (next[0] >= 0 && next[0] < rows.length) {
          let px = el.x;
          for (let k = 0; k < next[1]; k += 1) px += widths[k];
          let py = el.y;
          for (let k = 0; k < next[0]; k += 1) py += heights[k];
          this.startCellEdit(el, rotatePoint(px + 2, py + 2, el.x + el.w / 2, el.y + el.h / 2, el.rot || 0));
        }
      }
    });
    // Another window taking the keyboard (the menu window) leaves the cell open.
    area.addEventListener('blur', () => { if (document.activeElement !== area) done(true); });
  }

  // ───────────────────────── cropping

  startCrop(id) {
    const found = findElement(this.page, id);
    if (!found || !found.el.src) return;
    this.finishTextEdit();
    this.cropping = found.el;
    this.select([found.el.id], { notify: false });
    this.renderCropGhost();
    this.hooks.onCrop?.(true);
  }

  /** In crop mode the whole picture shows faintly behind the frame: drag it to choose the part shown. */
  renderCropGhost() {
    const overlay = this.overlay();
    overlay?.querySelector('.crop-ghost')?.remove();
    const el = this.cropping;
    if (!el || !overlay) return;
    const z = this.zoom;
    const cw = el.w / el.crop.w;
    const ch = el.h / el.crop.h;
    const gx = el.x - el.crop.x * cw;
    const gy = el.y - el.crop.y * ch;
    const cx = el.x + el.w / 2;
    const cy = el.y + el.h / 2;
    overlay.insertAdjacentHTML('afterbegin', `<img class="crop-ghost" alt="" src="${el.src.replace(/"/g, '&quot;')}" style="left:${gx * z}px;top:${gy * z}px;width:${cw * z}px;height:${ch * z}px;transform-origin:${(cx - gx) * z}px ${(cy - gy) * z}px;transform:rotate(${el.rot || 0}deg)${el.flipX ? ' scaleX(-1)' : ''}${el.flipY ? ' scaleY(-1)' : ''}">`);
  }

  startCropPan(e, el, p0) {
    const c0 = { ...el.crop };
    this.track(e, (ev) => {
      const p = this.toPage(ev.clientX, ev.clientY);
      const local0 = rotatePoint(p0.x, p0.y, el.x + el.w / 2, el.y + el.h / 2, -(el.rot || 0));
      const local = rotatePoint(p.x, p.y, el.x + el.w / 2, el.y + el.h / 2, -(el.rot || 0));
      const dx = ((local.x - local0.x) / el.w) * c0.w * (el.flipX ? -1 : 1);
      const dy = ((local.y - local0.y) / el.h) * c0.h * (el.flipY ? -1 : 1);
      el.crop = { ...c0, x: Math.max(0, Math.min(1 - c0.w, c0.x - dx)), y: Math.max(0, Math.min(1 - c0.h, c0.y - dy)) };
      this.renderPage();
      this.renderCropGhost();
      this.hooks.onLive?.();
    }, (ev, moved) => { if (moved) this.hooks.commit('crop'); });
  }

  /** The crop zoom (1: the picture fills the frame as tightly as it can). */
  setCropZoom(el, zoom) {
    const base = coverCrop(el.w, el.h, el.natW, el.natH);
    const z = Math.max(1, zoom);
    const w = base.w / z;
    const h = base.h / z;
    const cx = el.crop.x + el.crop.w / 2;
    const cy = el.crop.y + el.crop.h / 2;
    el.crop = { w, h, x: Math.max(0, Math.min(1 - w, cx - w / 2)), y: Math.max(0, Math.min(1 - h, cy - h / 2)) };
    this.renderPage();
    this.renderCropGhost();
  }

  finishCrop() {
    if (!this.cropping) return;
    this.cropping = null;
    this.overlay()?.querySelector('.crop-ghost')?.remove();
    this.renderSelection();
    this.hooks.onCrop?.(false);
  }
}

function escapeText(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }

/** The crop that fills a w × h box with a picture of natW × natH (the middle part). */
export function coverCrop(w, h, natW, natH) {
  if (!natW || !natH || !w || !h) return { x: 0, y: 0, w: 1, h: 1 };
  const box = w / h;
  const pic = natW / natH;
  if (pic > box) { const cw = box / pic; return { x: (1 - cw) / 2, y: 0, w: cw, h: 1 }; }
  const ch = pic / box;
  return { x: 0, y: (1 - ch) / 2, w: 1, h: ch };
}

/** A side handle of a picture crops: the picture keeps its scale, the box shows more or less of it. */
function sideCrop(o, kind, w, h) {
  const c = { ...o.crop };
  const sx = o.w / c.w;
  const sy = o.h / c.h;
  if (kind === 'e') c.w = Math.min(1 - c.x, w / sx);
  if (kind === 'w') { const nw = Math.min(c.x + c.w, w / sx); c.x = c.x + c.w - nw; c.w = nw; }
  if (kind === 's') c.h = Math.min(1 - c.y, h / sy);
  if (kind === 'n') { const nh = Math.min(c.y + c.h, h / sy); c.y = c.y + c.h - nh; c.h = nh; }
  return c;
}

/** Points → a smooth path (quadratic curves through the midpoints). */
export function smoothPath(pts) {
  if (!pts.length) return '';
  if (pts.length < 3) return `M${pts.map((p) => `${r2(p[0])} ${r2(p[1])}`).join('L')}`;
  let d = `M${r2(pts[0][0])} ${r2(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += `Q${r2(pts[i][0])} ${r2(pts[i][1])} ${r2(mx)} ${r2(my)}`;
  }
  const last = pts[pts.length - 1];
  return `${d}L${r2(last[0])} ${r2(last[1])}`;
}

/** A finished stroke as a draw element. A pen with pressure makes an outline whose width follows it. */
export function drawElement(drawn, { color, size, brush }, pressure) {
  const pts = brushPoints(brush, drawn);
  const width = widthOf(brush, size);
  // Room for the widest look of the brush (neon's glow, the spray's cloud).
  const pad = Math.max(size, width * 1.4);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs) - pad;
  const y = Math.min(...ys) - pad;
  const w = Math.max(...xs) - x + pad;
  const h = Math.max(...ys) - y + pad;
  const local = pts.map(([px, py, pr]) => [px - x, py - y, pr]);
  if (brush === 'pen' && pressure && local.length > 2) {
    const left = [];
    const right = [];
    for (let i = 0; i < local.length; i += 1) {
      const a = local[Math.max(0, i - 1)];
      const b = local[Math.min(local.length - 1, i + 1)];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = -(b[1] - a[1]) / len;
      const ny = (b[0] - a[0]) / len;
      const r = (width * (0.25 + local[i][2] * 1.1)) / 2;
      left.push([local[i][0] + nx * r, local[i][1] + ny * r]);
      right.push([local[i][0] - nx * r, local[i][1] - ny * r]);
    }
    const ring = [...left, ...right.reverse()];
    return makeElement('draw', { x, y, w, h, vw: w, vh: h, d: `${smoothPath(ring)}Z`, color, size: width, brush, mode: 'fill' });
  }
  const shape = brushShape(brush, local, width);
  if (shape) return makeElement('draw', { x, y, w, h, vw: w, vh: h, d: shape, color, size: width, brush, mode: 'fill' });
  return makeElement('draw', { x, y, w, h, vw: w, vh: h, d: smoothPath(local), color, size: width, brush, mode: 'stroke' });
}

/** A line's path in page coordinates (for tests and the exporters). */
export { linePath };
