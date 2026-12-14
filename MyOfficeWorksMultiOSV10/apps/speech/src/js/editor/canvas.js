// The editing canvas: renders the current slide at the zoom level and handles selection,
// move / resize / rotate / adjust handles, smart guides, grid, rulers, guides, text editing,
// drawing tools, cropping and table cells.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, getLang } from '../core/i18n.js';
import { clamp, rotatePt, boundsOf, Emitter, debounce, deepClone } from '../core/util.js';
import { findElement, walkElements, makeElement, textBody, paragraph, isTextEmpty } from '../core/model.js';
import { renderSlide, renderElementNode, measureFit, measureTextHeight, measureTextWidth, isVerticalText } from '../render/render.js';
import { parseTextDom, textHtml } from '../render/text.js';
import { adjHandles, shapeIconSvg } from '../render/shapes.js';
import * as ops from './ops.js';
import { drawCollabOverlay } from '../db/collabUi.js';

const $ = (id) => document.getElementById(id);
const PAD = 60;

/** Width of the widest laid-out line of text inside `inner` (screen px): the text itself, not its
 *  block boxes (they are as wide as the box, so measuring them made a no-wrap box grow on every pass). */
function lineTextWidth(inner) {
  const lines = new Map();
  const rg = document.createRange();
  const walker = document.createTreeWalker(inner, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.nodeValue) continue;
    rg.selectNodeContents(n);
    for (const r of rg.getClientRects()) {
      if (!r.width) continue;
      const key = Math.round(r.top + r.height / 2);
      const l = lines.get(key);
      if (l) { l.left = Math.min(l.left, r.left); l.right = Math.max(l.right, r.right); } else lines.set(key, { left: r.left, right: r.right });
    }
  }
  for (const img of inner.querySelectorAll('img, svg')) {   // inline pictures / bullets on a line
    const r = img.getBoundingClientRect();
    if (!r.width) continue;
    const key = Math.round(r.top + r.height / 2);
    const l = [...lines.entries()].find(([k]) => Math.abs(k - key) <= r.height / 2)?.[1];
    if (l) { l.left = Math.min(l.left, r.left); l.right = Math.max(l.right, r.right); }
  }
  let w = 0;
  for (const l of lines.values()) w = Math.max(w, l.right - l.left);
  return w;
}

class Canvas extends Emitter {
  constructor() {
    super();
    this.zoom = 1;
    this.fitMode = true;
    this.tool = null;          // { kind: 'shape'|'text'|'line'|'pen'|'polygon', shape, lineKind }
    this.editing = null;       // { id, cell: {r,c} | null, el: HTMLElement }
    this.cropping = null;      // element id
    this.slideEl = null;
    this.drag = null;
  }

  init() {
    this.scroll = $('canvas-scroll');
    this.stage = $('canvas-stage');
    this.host = $('canvas-slide-host');
    this.overlay = $('overlay-layer');
    this.scroll.addEventListener('pointerdown', (e) => this.onDown(e));
    this.scroll.addEventListener('dblclick', (e) => this.onDbl(e));
    // the wheel turns the pages (user rule 2026-12-05): down = next slide, up = previous. A slide zoomed larger than
    // the window scrolls first and turns the page at its end; Ctrl / Cmd + wheel zooms, Shift + wheel scrolls across.
    let wheelSum = 0, wheelAt = 0, wheelLast = 0, wheelGesture = false;
    this.scroll.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        this.setZoom(this.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), { at: e });
        return;
      }
      // something under the pointer used the wheel already (the Draw tab's ruler turns with it)
      if (e.defaultPrevented || e.shiftKey || !store.doc || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
      const sc = this.scroll, down = e.deltaY > 0;
      const room = down ? sc.scrollHeight - sc.clientHeight - sc.scrollTop : sc.scrollTop;
      if (room > 1) { wheelSum = 0; return; }   // still something to scroll that way
      e.preventDefault();
      // every notch of a mouse wheel turns a page at once (user report 2026-12-05: too slow at one page per 350 ms);
      // a touchpad's small steps add up and one swipe (until a 200 ms pause) turns one page. Events closer than
      // 40 ms to each other (a flick, a free-spinning wheel) are one burst and turn one page.
      const now = performance.now();
      const dy = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * 800 : e.deltaY;
      const notch = Math.abs(dy) >= 50;
      const gap = now - wheelLast;
      wheelLast = now;
      if (Math.sign(dy) !== Math.sign(wheelSum) || gap > 200) { wheelSum = 0; wheelGesture = false; }
      if (gap < 40 && wheelAt > now - 1000 && wheelAt >= now - gap - 40 && notch) { wheelAt = now; return; }   // the rest of a burst
      if (!notch && wheelGesture) return;   // the rest of a touchpad swipe
      wheelSum += dy;
      if (Math.abs(wheelSum) < 50) return;
      wheelSum = 0;
      wheelAt = now;
      wheelGesture = !notch;
      const list = store.doc.slides, i = store.slideIndex + (down ? 1 : -1);
      if (i < 0 || i >= list.length) return;
      if (this.editing) this.endEdit();
      store.goto(list[i].id);
    }, { passive: false });
    this.scroll.addEventListener('scroll', () => this.drawRulers());
    this.scroll.addEventListener('contextmenu', (e) => { e.preventDefault(); this.emit('contextmenu', e, this.hitElement(e)); });
    new ResizeObserver(() => { if (this.fitMode) this.fit(); else this.layout(); }).observe(this.scroll);
    // A bigger (or smaller) window fits the slide to it again by default (user rule 2026-12-04), also after a
    // zoom of one's own; a change inside the same window (a panel shown / hidden) keeps a chosen zoom.
    let winSize = `${innerWidth}x${innerHeight}`;
    let winQueued = false;
    addEventListener('resize', () => {
      if (winQueued) return;
      winQueued = true;
      requestAnimationFrame(() => {
        winQueued = false;
        const now = `${innerWidth}x${innerHeight}`;
        if (now === winSize) return;
        winSize = now;
        if (store.doc && !this.fitMode) this.fit();
      });
    });
    this.scroll.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    this.scroll.addEventListener('drop', (e) => { e.preventDefault(); this.emit('drop', e, this.toSlide(e)); });
    for (const r of ['ruler-h', 'ruler-v']) $(r).addEventListener('pointerdown', (e) => this.startGuideFromRuler(e, r === 'ruler-h' ? 'h' : 'v'));
    store.on('slide', () => { this.endEdit(); this.cropping = null; this.render(); });
    store.on('change', () => { if (!this.editing) this.render(); else { this.syncEditBox(); this.drawOverlay(); } });
    store.on('selection', () => { if (this.editing && !store.selection.includes(this.editing.id)) this.endEdit(); this.drawOverlay(); });
    store.on('doc', () => { this.fitMode = true; this.fit(); });
    settings.on('change', (k) => { if (['rulerUnit', 'rulerOrigin'].includes(k)) this.drawRulers(); });
    // right-click on a ruler: its units and origin, and the grid / guide switches
    for (const id of ['ruler-h', 'ruler-v']) document.getElementById(id)?.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); import('./rulerMenu.js').then((m) => window.ContextMenu?.show(e.clientX, e.clientY, m.rulerMenu())); });
    settings.on('change', (k) => { if (['showGrid', 'gridSize', 'showRulers', 'showGuides'].includes(k)) { this.render(); document.body.classList.toggle('no-rulers', !settings.get('showRulers')); this.drawRulers(); } });
    document.body.classList.toggle('no-rulers', !settings.get('showRulers'));
  }

  // ── geometry ──
  toSlide(e) {
    const r = this.host.getBoundingClientRect();
    return { x: (e.clientX - r.left) / this.zoom, y: (e.clientY - r.top) / this.zoom };
  }
  fit() {
    const d = store.doc;
    if (!d || !this.scroll.clientWidth) return;
    const z = Math.min((this.scroll.clientWidth - PAD * 2) / d.size.w, (this.scroll.clientHeight - PAD * 2) / d.size.h);
    this.zoom = clamp(z, 0.05, 4);
    this.fitMode = true;
    this.layout();
    this.emit('zoom', this.zoom);
  }
  setZoom(z, { at } = {}) {
    const d = store.doc;
    if (!d) return;
    const old = this.zoom;
    z = clamp(z, 0.1, 4);
    let anchor = null;
    if (at) { const p = this.toSlide(at); anchor = { p, cx: at.clientX, cy: at.clientY }; }
    this.zoom = z;
    this.fitMode = false;
    this.layout();
    if (anchor) {
      const r = this.host.getBoundingClientRect();
      this.scroll.scrollLeft += r.left + anchor.p.x * z - anchor.cx;
      this.scroll.scrollTop += r.top + anchor.p.y * z - anchor.cy;
    } else if (old !== z) {
      this.scroll.scrollLeft = (this.stage.offsetWidth - this.scroll.clientWidth) / 2;
      this.scroll.scrollTop = (this.stage.offsetHeight - this.scroll.clientHeight) / 2;
    }
    this.emit('zoom', this.zoom);
  }
  layout() {
    const d = store.doc;
    if (!d) return;
    const w = d.size.w * this.zoom, h = d.size.h * this.zoom;
    const sw = Math.max(this.scroll.clientWidth, w + PAD * 2), sh = Math.max(this.scroll.clientHeight, h + PAD * 2);
    this.stage.style.width = `${sw}px`;
    this.stage.style.height = `${sh}px`;
    this.host.style.left = `${Math.round((sw - w) / 2)}px`;
    this.host.style.top = `${Math.round((sh - h) / 2)}px`;
    this.host.style.width = `${w}px`;
    this.host.style.height = `${h}px`;
    if (this.slideEl) this.slideEl.style.transform = `scale(${this.zoom})`;
    this.drawOverlay();
    this.drawRulers();
  }

  // ── rendering ──
  render() {
    const s = store.slide;
    const d = store.doc;
    if (!s || !d) { this.host.innerHTML = ''; this.slideEl = null; return; }
    const el = renderSlide(s, d, { mode: 'edit', mediaUrl: (id) => store.mediaUrl(id), lang: getLang(), colorMode: store.colorMode });   // colorMode: package designfile (View › Grayscale / Black and White)
    el.style.transformOrigin = '0 0';
    el.style.transform = `scale(${this.zoom})`;
    this.host.replaceChildren(el);
    this.slideEl = el;
    if (settings.get('showGrid')) {
      const g = settings.get('gridSize') || 20;
      const grid = document.createElement('div');
      grid.className = 'grid-overlay';
      // fine lines every grid step, a stronger one every 5 steps, laid from the slide's centre so a strong line
      // passes through it (no separate centre lines: user rule 2026-12-04); each line centred on its position
      const G = g * 5;
      const line = 1 / Math.max(this.zoom, 0.25);   // about one screen pixel at any zoom
      const { ox, oy } = gridOrigin(store.doc.size, g), O = gridOrigin(store.doc.size, G);
      const L = (dir, c, a, t) => `linear-gradient(${dir}, ${c} ${line}px, transparent ${line}px)`;
      const pos = (x, y) => `${x - line / 2}px ${y - line / 2}px`;
      grid.style.cssText = `position:absolute;inset:0;pointer-events:none;background-image:${L('to right', 'rgba(110,130,165,.42)')},${L('to bottom', 'rgba(110,130,165,.42)')},${L('to right', 'rgba(120,140,170,.2)')},${L('to bottom', 'rgba(120,140,170,.2)')};background-size:${G}px ${G}px,${G}px ${G}px,${g}px ${g}px,${g}px ${g}px;background-position:${pos(O.ox, O.oy)},${pos(O.ox, O.oy)},${pos(ox, oy)},${pos(ox, oy)};`;
      el.appendChild(grid);
    }
    this.layout();
    this.refit();
  }

  /** After a render: keep shrink-to-fit factors and autofit heights in step with the text. */
  refit() {
    if (!this.slideEl) return;
    // hidden (start page, another view): nothing can be measured — measure when shown
    if (!this.host.offsetParent || !this.scroll.clientHeight) { this.needsRefit = true; return; }
    this.needsRefit = false;
    const s = store.slide;
    const fixes = [];
    for (const node of this.slideEl.querySelectorAll('.slide-layer .el')) {
      const f = findElement(s, node.dataset.id);
      if (!f) continue;
      const e = f.el;
      if (!e.text) continue;
      const tn = node.querySelector(':scope > .el-text, :scope > .el-fx > .el-text');
      if (!tn) continue;
      if (e.text.autofit === 'shrink') {
        const fit = measureFit(tn);
        if (Math.abs((e.text.fit || 1) - fit) > 0.01) fixes.push(() => { e.text.fit = fit < 1 ? fit : undefined; });
      } else if (e.text.fit) fixes.push(() => { delete e.text.fit; });
      if (e.text.autofit === 'resize' && !e.rot && isVerticalText(tn)) {
        // vertical text grows across: the width follows the columns of text (text package)
        const extraW = Math.max(0, e.w - (parseFloat(tn.style.width) || e.w));
        const w = measureTextWidth(tn) + extraW;
        if (w > extraW && Math.abs(w - e.w) > 1) fixes.push(() => { e.w = w; });
      } else if (e.text.autofit === 'resize' && !e.rot) {
        // a shape's text area may be smaller than the shape (ellipse, arrows …): keep the difference
        const extraH = Math.max(0, e.h - (parseFloat(tn.style.height) || e.h));
        const h = measureTextHeight(tn) + extraH;
        if (h > extraH && Math.abs(h - e.h) > 1) fixes.push(() => { e.h = h; });
        // no wrapping: the width follows the longest line too (text package)
        if (e.text.wrap === false) {
          const inner = tn.querySelector('.el-text-inner');
          const cs = getComputedStyle(tn);
          const extraW = Math.max(0, e.w - (parseFloat(tn.style.width) || e.w));
          let tw = 0;
          if (inner) tw = lineTextWidth(inner) / (this.zoom || 1);
          const w = tw ? Math.ceil(tw + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 2) + extraW : 0;
          if (w > extraW + 4 && Math.abs(w - e.w) > 1) fixes.push(() => { e.w = w; });
        }
      }
    }
    if (fixes.length) {
      // a fix re-renders and measures again; a measurement that does not settle (it once grew a
      // no-wrap text box 3 px per pass, thousands of passes per slide) stops after a few passes
      if ((this.refitDepth || 0) >= 3) return;
      // not an undo step of its own: the change that made the text did it
      for (const f of fixes) f();
      store.history.last = store.history.snapshot(store.doc, store.history.last?.extra ? JSON.parse(store.history.last.extra) : null);
      this.refitDepth = (this.refitDepth || 0) + 1;
      try { this.render(); } finally { this.refitDepth--; }
      store.emit('refit');
    }
  }

  elNode(id) { return this.slideEl?.querySelector(`.slide-layer .el[data-id="${CSS.escape(id)}"]`); }

  /** The innermost object of `group` under the pointer (not a group itself), or null. Rotated or
   *  flipped groups keep their children in the group's own frame: those are edited as a whole. */
  groupChildAt(e, group) {
    const node = e.target.closest?.('.el[data-id]');
    if (!node || node.dataset.id === group.id) return null;
    const f = findElement(store.slide, node.dataset.id);
    if (!f || !ops.isInGroup(group, f.el.id)) return null;
    for (let g = f.parent; g; g = findElement(store.slide, g.id)?.parent) if (g.rot || g.flipH || g.flipV) return null;
    return f.el.type === 'group' ? null : f.el;
  }
  /** Where a node is drawn: children of a group are placed relative to the group. */
  nodeOrigin(id) {
    const f = findElement(store.slide, id);
    return f?.parent ? { x: f.parent.x, y: f.parent.y } : { x: 0, y: 0 };
  }

  hitElement(e) {
    const node = e.target.closest?.('.slide-layer > .el');
    if (!node) return null;
    return findElement(store.slide, node.dataset.id)?.el || null;
  }

  // ── overlay: selection, handles, guides, comments ──
  drawOverlay() {
    const ov = this.overlay;
    ov.innerHTML = '';
    if (!store.doc || !this.slideEl) return;
    const hostL = this.host.offsetLeft, hostT = this.host.offsetTop, z = this.zoom;
    const P = (x, y) => ({ x: hostL + x * z, y: hostT + y * z });
    // user guides
    if (settings.get('showGuides')) {
      for (const g of store.doc.settings.guides || []) {
        const d = document.createElement('div');
        d.className = `user-guide ${g.axis}`;
        if (g.axis === 'v') { d.style.left = `${hostL + g.pos * z}px`; d.style.top = `${hostT}px`; d.style.height = `${store.doc.size.h * z}px`; }
        else { d.style.top = `${hostT + g.pos * z}px`; d.style.left = `${hostL}px`; d.style.width = `${store.doc.size.w * z}px`; }
        d.addEventListener('pointerdown', (e) => this.dragGuide(e, g));
        ov.appendChild(d);
      }
    }
    const sel = store.selected();
    const multi = sel.length > 1;
    for (const e of sel) {
      if (e.type === 'line') { this.lineHandles(e, P, ov); continue; }
      const box = document.createElement('div');
      box.className = `sel-box${multi ? ' multi' : ''}${e.locked ? ' locked' : ''}`;
      const c = P(e.x, e.y);
      box.style.cssText = `left:${c.x}px;top:${c.y}px;width:${e.w * z}px;height:${e.h * z}px;transform:rotate(${e.rot || 0}deg);`;
      ov.appendChild(box);
      if (multi || e.locked || this.editing) continue;
      const cx = e.x + e.w / 2, cy = e.y + e.h / 2;
      const handles = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
      for (const [hx, hy] of handles) {
        if (e.w * z < 24 && hx === 0 && hy !== 0) continue;
        if (e.h * z < 24 && hy === 0 && hx !== 0) continue;
        const p = rotatePt(cx + hx * e.w / 2, cy + hy * e.h / 2, cx, cy, e.rot || 0);
        const h = document.createElement('div');
        h.className = 'sel-handle';
        const pp = P(p.x, p.y);
        h.style.left = `${pp.x}px`; h.style.top = `${pp.y}px`;
        const ang = (Math.atan2(hy, hx) * 180) / Math.PI + (e.rot || 0);
        h.style.cursor = cursorFor(ang);
        h.addEventListener('pointerdown', (ev) => this.startResize(ev, e, hx, hy));
        ov.appendChild(h);
      }
      // rotation handle
      const rp = rotatePt(cx, e.y - 28 / z, cx, cy, e.rot || 0);
      const rh = document.createElement('div');
      rh.className = 'sel-handle rot';
      const rpp = P(rp.x, rp.y);
      rh.style.left = `${rpp.x}px`; rh.style.top = `${rpp.y}px`;
      rh.title = t('i.rotation');
      rh.addEventListener('pointerdown', (ev) => this.startRotate(ev, e));
      ov.appendChild(rh);
      // shape adjustment handles
      if (e.type === 'shape' && !this.cropping) {
        let list = [];
        try { list = adjHandles(e.shape, e.w, e.h, e.adj) || []; } catch { list = []; }
        for (const a of list) {
          const lp = rotatePt(e.x + a.x, e.y + a.y, cx, cy, e.rot || 0);
          const ah = document.createElement('div');
          ah.className = 'sel-handle adj';
          const app = P(lp.x, lp.y);
          ah.style.left = `${app.x}px`; ah.style.top = `${app.y}px`;
          ah.addEventListener('pointerdown', (ev) => this.startAdjust(ev, e, a));
          ov.appendChild(ah);
        }
      }
      if (this.cropping === e.id) this.cropHandles(e, P, ov);
      this.emit('overlay', e, P, ov);   // media package: 3D rotate / pan & zoom handles, playback bar
    }
    // comment pins and co-authors' frames (package collab: db/collabUi.js)
    drawCollabOverlay(ov, P, store.slide, this);
    this.emit('overlayDone', ov, P);   // show package: motion paths (editor/motionPath.js)
  }

  lineHandles(e, P, ov) {
    const [a, b] = lineEnds(e);
    const box = document.createElement('div');
    box.className = 'sel-box';
    const pa = P(a.x, a.y), pb = P(b.x, b.y);
    const len = Math.hypot(pb.x - pa.x, pb.y - pa.y), ang = Math.atan2(pb.y - pa.y, pb.x - pa.x);
    box.style.cssText = `left:${pa.x}px;top:${pa.y - 1}px;width:${len}px;height:2px;transform-origin:0 50%;transform:rotate(${ang}rad);border-width:1px;`;
    ov.appendChild(box);
    if (e.locked || store.selection.length > 1) return;
    for (const [which, p] of [['a', pa], ['b', pb]]) {
      const h = document.createElement('div');
      h.className = 'sel-handle pt';
      h.style.left = `${p.x}px`; h.style.top = `${p.y}px`; h.style.cursor = 'crosshair';
      h.addEventListener('pointerdown', (ev) => this.startLineEnd(ev, e, which));
      ov.appendChild(h);
    }
  }

  cropHandles(e, P, ov) {
    const c = e.crop || { l: 0, t: 0, r: 0, b: 0 };
    const fw = e.w / (1 - c.l - c.r), fh = e.h / (1 - c.t - c.b);
    const full = { x: e.x - c.l * fw, y: e.y - c.t * fh, w: fw, h: fh };
    const fb = document.createElement('div');
    fb.className = 'sel-box multi';
    const p = P(full.x, full.y);
    fb.style.cssText = `left:${p.x}px;top:${p.y}px;width:${full.w * this.zoom}px;height:${full.h * this.zoom}px;border-color:#f59e0b;`;
    ov.appendChild(fb);
    for (const [hx, hy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const h = document.createElement('div');
      h.className = 'sel-handle';
      h.style.background = '#111'; h.style.borderColor = '#f59e0b';
      const pp = P(e.x + (hx + 1) / 2 * e.w, e.y + (hy + 1) / 2 * e.h);
      h.style.left = `${pp.x}px`; h.style.top = `${pp.y}px`;
      h.style.cursor = cursorFor((Math.atan2(hy, hx) * 180) / Math.PI);
      h.addEventListener('pointerdown', (ev) => this.startCrop(ev, e, hx, hy, full));
      ov.appendChild(h);
    }
  }

  // ── pointer ──
  onDown(e) {
    if (e.button !== 0) return;
    if (e.target.closest('.sel-handle, .user-guide, .comment-pin')) return;
    if (this.editing) {
      const node = this.editing.el;
      if (node && node.contains(e.target)) return;   // caret placement inside the text
      this.endEdit();
    }
    this.scroll.focus({ preventScroll: true });
    const p = this.toSlide(e);
    if (this.tool) { this.startDraw(e, p); return; }
    let hit = this.hitElement(e);
    // a group already selected (or something in it): a click picks the object inside it under the pointer
    if (hit?.type === 'group' && !e.shiftKey && !e.ctrlKey && !e.metaKey && store.selection.some((id) => id === hit.id || ops.isInGroup(hit, id))) {
      const inner = this.groupChildAt(e, hit);
      if (inner) hit = inner;
    }
    // Shift / Ctrl / Cmd-click while objects inside this group are selected: add or remove another one of them
    else if (hit?.type === 'group' && (e.shiftKey || e.ctrlKey || e.metaKey) && store.selection.length && store.selection.every((id) => ops.isInGroup(hit, id))) {
      const inner = this.groupChildAt(e, hit);
      if (inner) { store.select([inner.id], { toggle: true }); return; }
    }
    if (this.tableHook?.(e, hit, p)) return;   // package tables: cells, border resizing, Draw Table / Eraser (tables/tableCanvas.js)
    if (this.cropping && (!hit || hit.id !== this.cropping)) { this.cropping = null; this.drawOverlay(); }
    if (!hit) {
      if (!e.shiftKey && !e.ctrlKey) store.select([]);
      this.startMarquee(e, p);
      return;
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey) { store.select([hit.id], { toggle: true }); return; }
    if (!store.selection.includes(hit.id)) store.select([hit.id]);
    if (hit.locked) return;
    if (this.cropping === hit.id) { this.startCropPan(e, hit); return; }
    this.startMove(e, p, e.altKey);
  }

  onDbl(e) {
    let hit = this.hitElement(e);
    if (!hit || hit.locked) return;
    if (hit.type === 'group') {
      // double-click inside a group: the object under the pointer is selected and edited (text, picture
      // crop, chart …) as if it stood alone; a shape without text gets some
      const inner = this.groupChildAt(e, hit);
      if (!inner || inner.locked) return;
      store.select([inner.id]);
      hit = inner;
    }
    if (hit.type === 'table') {
      const td = e.target.closest('td');
      if (td) this.beginEdit(hit.id, { r: Number(td.dataset.r), c: Number(td.dataset.c) });
      return;
    }
    if (hit.type === 'image') { this.cropping = this.cropping === hit.id ? null : hit.id; this.drawOverlay(); return; }
    if (hit.type === 'chart') { this.emit('editChart', hit); return; }
    if (hit.type === 'equation') { this.emit('editEquation', hit); return; }   // text package
    if (hit.text !== undefined && hit.text !== null) this.beginEdit(hit.id, null, e);
    else if (hit.type === 'shape') {
      store.change(t('i.text'), () => { hit.text = textBody([paragraph('', { align: 'center' }, { color: '#ffffff' })], { vAlign: 'middle' }); });
      this.beginEdit(hit.id);
    }
  }

  capture(e, move, up) {
    const target = e.target;
    try { target.setPointerCapture(e.pointerId); } catch { /* */ }
    const mv = (ev) => move(ev);
    const end = (ev) => {
      target.removeEventListener('pointermove', mv);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', end);
      up(ev);
    };
    target.addEventListener('pointermove', mv);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  }

  startMarquee(e, p0) {
    const m = document.createElement('div');
    m.className = 'marquee';
    this.overlay.appendChild(m);
    const before = [...store.selection];
    this.capture(e, (ev) => {
      const p = this.toSlide(ev);
      const x = Math.min(p.x, p0.x), y = Math.min(p.y, p0.y), w = Math.abs(p.x - p0.x), h = Math.abs(p.y - p0.y);
      m.style.cssText = `left:${this.host.offsetLeft + x * this.zoom}px;top:${this.host.offsetTop + y * this.zoom}px;width:${w * this.zoom}px;height:${h * this.zoom}px`;
      const hits = store.slide.elements.filter((el) => !el.hidden && !el.locked && intersects(boundsOf([el]), { x, y, w, h }) && (w > 2 || h > 2)).map((el) => el.id);
      store.select(ev.shiftKey ? [...new Set([...before, ...hits])] : hits);
      m.remove(); this.overlay.appendChild(m);
    }, () => m.remove());
  }

  /** Snap a moving box to guides / other objects / grid. Returns { dx, dy, lines }. */
  snapBox(b, ignore) {
    const d = store.doc, th = 6 / this.zoom;
    const xs = [0, d.size.w / 2, d.size.w], ys = [0, d.size.h / 2, d.size.h];
    for (const g of d.settings.guides || []) (g.axis === 'v' ? xs : ys).push(g.pos);
    if (settings.get('snapObjects') ?? settings.get('smartGuides')) {   // package designfile: Grid and Guides › Snap objects to other objects
      for (const o of store.slide.elements) {
        if (ignore.includes(o.id) || o.hidden) continue;
        const ob = boundsOf([o]);
        xs.push(ob.x, ob.x + ob.w / 2, ob.x + ob.w);
        ys.push(ob.y, ob.y + ob.h / 2, ob.y + ob.h);
      }
    }
    let dx = 0, dy = 0, bestX = th, bestY = th, lx = null, ly = null;
    for (const cand of [b.x, b.x + b.w / 2, b.x + b.w]) for (const x of xs) { const dd = x - cand; if (Math.abs(dd) < bestX) { bestX = Math.abs(dd); dx = dd; lx = x; } }
    for (const cand of [b.y, b.y + b.h / 2, b.y + b.h]) for (const y of ys) { const dd = y - cand; if (Math.abs(dd) < bestY) { bestY = Math.abs(dd); dy = dd; ly = y; } }
    if (settings.get('snap')) {
      // the grid the person sees: laid from the slide's centre
      const g = settings.get('gridSize') || 20;
      const { ox, oy } = gridOrigin(store.doc.size, g);
      if (lx === null) dx = Math.round((b.x - ox) / g) * g + ox - b.x;
      if (ly === null) dy = Math.round((b.y - oy) / g) * g + oy - b.y;
    }
    return { dx, dy, lx, ly };
  }

  showGuides(lx, ly, force = false) {
    this.overlay.querySelectorAll('.guide-line').forEach((g) => g.remove());
    const hostL = this.host.offsetLeft, hostT = this.host.offsetTop, z = this.zoom, d = store.doc;
    if (!d) return;
    // a line through the slide's centre is told apart (its own colour and a "Centre" tag) and shows even with
    // smart guides off: moving an object, one sees that it sits on the centre (user rule 2026-12-04; the grid has
    // no centre lines of its own any more)
    const onCx = lx != null && Math.abs(lx - d.size.w / 2) < 0.01, onCy = ly != null && Math.abs(ly - d.size.h / 2) < 0.01;
    const smart = force || settings.get('smartGuides') !== false;   // package designfile: Display smart guides off
    const add = (vertical, at, centre) => {
      const g = document.createElement('div');
      g.className = `guide-line ${vertical ? 'v' : 'h'}${centre ? ' centre' : ''}`;
      g.style.cssText = vertical ? `left:${hostL + at * z}px;top:${hostT}px;height:${d.size.h * z}px` : `top:${hostT + at * z}px;left:${hostL}px;width:${d.size.w * z}px`;
      if (centre) g.dataset.tag = t('guide.centre');
      this.overlay.appendChild(g);
    };
    if (lx != null && (smart || onCx)) add(true, lx, onCx);
    if (ly != null && (smart || onCy)) add(false, ly, onCy);
  }

  startMove(e, p0, duplicate) {
    let els = store.selected().filter((x) => !x.locked);
    if (!els.length) return;
    const start = els.map((x) => ({ id: x.id, x: x.x, y: x.y, o: this.nodeOrigin(x.id) }));
    const b0 = boundsOf(els);
    let moved = false, dup = false;
    this.capture(e, (ev) => {
      const p = this.toSlide(ev);
      let dx = p.x - p0.x, dy = p.y - p0.y;
      if (!moved && Math.hypot(dx, dy) * this.zoom < 3) return;
      if (!moved && duplicate && !dup) { dup = true; ops.duplicateSelection(0); els = store.selected(); }
      moved = true;
      if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const snap = this.snapBox({ x: b0.x + dx, y: b0.y + dy, w: b0.w, h: b0.h }, els.map((x) => x.id));
      dx += snap.dx; dy += snap.dy;
      this.showGuides(snap.lx, snap.ly);
      els.forEach((x, i) => {
        const n = this.elNode(x.id);
        if (n) { n.style.left = `${start[i].x + dx - start[i].o.x}px`; n.style.top = `${start[i].y + dy - start[i].o.y}px`; }
      });
      this.drag = { dx, dy };
      this.moveOverlay(dx, dy);
      this.emit('dragInfo', { x: b0.x + dx, y: b0.y + dy, w: b0.w, h: b0.h });
    }, () => {
      this.showGuides(null, null);
      if (!moved || !this.drag) { this.drag = null; return; }
      const { dx, dy } = this.drag;
      this.drag = null;
      store.change(t('i.position'), () => {
        for (const s of start) { const f = findElement(store.slide, s.id); if (f) { ops.moveEl(f.el, s.x + dx - f.el.x, s.y + dy - f.el.y); } }
        ops.fitGroupsOf(store.slide, start.map((s) => s.id));
        reconnect(store.slide);
      });
    });
  }
  moveOverlay(dx, dy) {
    const z = this.zoom;
    for (const n of this.overlay.querySelectorAll('.sel-box, .sel-handle')) {
      n.style.translate = `${dx * z}px ${dy * z}px`;
    }
  }

  startResize(e, el, hx, hy) {
    e.stopPropagation();
    const s0 = { x: el.x, y: el.y, w: el.w, h: el.h, rot: el.rot || 0 };
    const cx0 = s0.x + s0.w / 2, cy0 = s0.y + s0.h / 2;
    const o0 = this.nodeOrigin(el.id);   // a child of a group is drawn relative to it
    const keepRatio = el.type === 'image' || el.type === 'icon' || el.keepRatio;
    let next = null, frame = 0;
    // players and live content are not drawn again on every frame (they would reload): only their box follows
    const heavy = ['media', 'camera', 'model3d', 'onlineVideo', 'addin'];
    let live = !heavy.includes(el.type);
    if (el.type === 'group') walkElements(el.children || [], (c) => { if (heavy.includes(c.type)) live = false; });
    this.capture(e, (ev) => {
      const p = this.toSlide(ev);
      const lp = rotatePt(p.x, p.y, cx0, cy0, -s0.rot);
      const lx = lp.x - cx0, ly = lp.y - cy0;
      const ax = -hx * s0.w / 2, ay = -hy * s0.h / 2;
      let w = s0.w, h = s0.h, clx = 0, cly = 0;
      if (hx) { w = Math.max(4, (lx - ax) * hx); }
      if (hy) { h = Math.max(4, (ly - ay) * hy); }
      const ratio = (keepRatio ? !ev.shiftKey : ev.shiftKey) && hx && hy;
      if (ratio) { const k = Math.max(w / s0.w, h / s0.h); w = s0.w * k; h = s0.h * k; }
      if (ev.altKey) { clx = 0; cly = 0; if (hx) w = Math.max(4, Math.abs(lx) * 2); if (hy) h = Math.max(4, Math.abs(ly) * 2); }
      else { if (hx) clx = ax + hx * w / 2; if (hy) cly = ay + hy * h / 2; }
      // snap the moving edge (unrotated only)
      if (!s0.rot && !ev.altKey) {
        const box = { x: cx0 + clx - w / 2, y: cy0 + cly - h / 2, w, h };
        const snap = this.snapEdge(box, hx, hy, el.id);
        if (hx > 0) w += snap.dx; else if (hx < 0) { w -= snap.dx; }
        if (hy > 0) h += snap.dy; else if (hy < 0) { h -= snap.dy; }
        if (hx) clx = ax + hx * w / 2;
        if (hy) cly = ay + hy * h / 2;
        this.showGuides(snap.lx, snap.ly);
      }
      const c = rotatePt(cx0 + clx, cy0 + cly, cx0, cy0, s0.rot);
      next = { x: c.x - w / 2, y: c.y - h / 2, w, h };
      const n = this.elNode(el.id);
      if (n) Object.assign(n.style, { left: `${next.x - o0.x}px`, top: `${next.y - o0.y}px`, width: `${w}px`, height: `${h}px` });
      // the content follows the size while dragging (user rule 2026-12-05): the object is drawn again at the new
      // size once a frame — a shape's outline, a picture, a group's members, a table's cells, text wrapping
      if (live && !frame) frame = requestAnimationFrame(() => { frame = 0; this.drawResized(el, next, o0); });
      this.emit('dragInfo', next);
      this.liveBox(next, s0.rot);
    }, () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0; live = false;
      this.showGuides(null, null);
      if (!next) return;
      const n = next;
      store.change(t('i.sizeWH'), () => {
        const f = findElement(store.slide, el.id);
        if (!f) return;
        resizeElement(f.el, n);
        ops.fitGroupsOf(store.slide, [f.el.id]);
        reconnect(store.slide);
      });
    });
  }
  /** Draws `el` at box `n` in place of its node (a copy: the document changes when the drag ends). */
  drawResized(el, n, o0) {
    const node = this.elNode(el.id);
    if (!node || !store.slide || !store.doc) return;
    const copy = resizeElement(deepClone(el), n);
    const fresh = renderElementNode(copy, store.slide, store.doc, { mode: 'edit', mediaUrl: (id) => store.mediaUrl(id), lang: getLang(), colorMode: store.colorMode }, o0.x, o0.y);
    if (fresh) node.replaceWith(fresh);
  }
  snapEdge(b, hx, hy, id) {
    const s = this.snapBox(b, [id]);
    // only the edges that move count
    const res = { dx: 0, dy: 0, lx: null, ly: null };
    const d = store.doc, th = 6 / this.zoom;
    const cands = (axis) => {
      const out = axis === 'x' ? [0, d.size.w / 2, d.size.w] : [0, d.size.h / 2, d.size.h];
      for (const o of store.slide.elements) { if (o.id === id) continue; const ob = boundsOf([o]); if (axis === 'x') out.push(ob.x, ob.x + ob.w); else out.push(ob.y, ob.y + ob.h); }
      for (const g of d.settings.guides || []) if ((g.axis === 'v') === (axis === 'x')) out.push(g.pos);
      return out;
    };
    if (hx) { const edge = hx > 0 ? b.x + b.w : b.x; let best = th; for (const x of cands('x')) if (Math.abs(x - edge) < best) { best = Math.abs(x - edge); res.dx = x - edge; res.lx = x; } }
    if (hy) { const edge = hy > 0 ? b.y + b.h : b.y; let best = th; for (const y of cands('y')) if (Math.abs(y - edge) < best) { best = Math.abs(y - edge); res.dy = y - edge; res.ly = y; } }
    if (!settings.get('smartGuides')) { res.lx = res.ly = null; res.dx = res.dy = 0; }
    void s;
    return res;
  }
  liveBox(b, rot) {
    const box = this.overlay.querySelector('.sel-box');
    if (!box) return;
    const z = this.zoom;
    box.style.left = `${this.host.offsetLeft + b.x * z}px`; box.style.top = `${this.host.offsetTop + b.y * z}px`;
    box.style.width = `${b.w * z}px`; box.style.height = `${b.h * z}px`; box.style.transform = `rotate(${rot}deg)`;
    this.overlay.querySelectorAll('.sel-handle').forEach((h) => { h.style.display = 'none'; });
  }

  startRotate(e, el) {
    e.stopPropagation();
    const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
    let rot = el.rot || 0;
    this.capture(e, (ev) => {
      const p = this.toSlide(ev);
      rot = (Math.atan2(p.y - cy, p.x - cx) * 180) / Math.PI + 90;
      if (ev.shiftKey) rot = Math.round(rot / 15) * 15;
      else for (const s of [0, 90, 180, 270, 360, -90]) if (Math.abs(rot - s) < 3) rot = s;
      rot = ((rot % 360) + 360) % 360;
      const n = this.elNode(el.id);
      if (n) n.style.transform = `rotate(${rot}deg)${el.flipH || el.flipV ? ` scale(${el.flipH ? -1 : 1},${el.flipV ? -1 : 1})` : ''}`;
      this.liveBox(el, rot);
      this.emit('dragInfo', { rot });
    }, () => ops.updateEl(el.id, t('i.rotation'), (x) => { x.rot = Math.round(rot * 10) / 10; }));
  }

  startAdjust(e, el, a) {
    e.stopPropagation();
    const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
    let v = null, v2 = null;
    this.capture(e, (ev) => {
      const p = this.toSlide(ev);
      const lp = rotatePt(p.x, p.y, cx, cy, -(el.rot || 0));
      v = clamp(a.toAdj(lp.x - el.x, lp.y - el.y), 0, 1);
      v2 = a.toAdj2 ? clamp(a.toAdj2(lp.x - el.x, lp.y - el.y), 0, 1) : null;
      const adj = [...(el.adj || [])];
      adj[a.index] = v;
      if (v2 !== null) adj[a.index2] = v2;
      const tmp = { ...el, adj };
      const node = this.elNode(el.id);
      if (node) {
        const html = renderSlide({ id: 'tmp', elements: [tmp], background: { type: 'none' }, hideMaster: true }, store.doc, { mode: 'edit', mediaUrl: (id) => store.mediaUrl(id) }).querySelector('.el');
        if (html) node.innerHTML = html.innerHTML;
      }
    }, () => {
      if (v === null) return;
      ops.updateEl(el.id, t('i.shape'), (x) => { x.adj = [...(x.adj || [])]; x.adj[a.index] = v; if (v2 !== null) x.adj[a.index2] = v2; });
    });
  }

  startLineEnd(e, el, which) {
    e.stopPropagation();
    const [a0, b0] = lineEnds(el);
    let a = a0, b = b0, attach = null;
    this.capture(e, (ev) => {
      let p = this.toSlide(ev);
      if (ev.shiftKey) {
        const o = which === 'a' ? b0 : a0;
        const ang = Math.round(Math.atan2(p.y - o.y, p.x - o.x) / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(p.x - o.x, p.y - o.y);
        p = { x: o.x + Math.cos(ang) * len, y: o.y + Math.sin(ang) * len };
      }
      // connection sites of shapes under the pointer
      attach = this.siteAt(p, el.id);
      if (attach) p = attach.pt;
      if (which === 'a') a = p; else b = p;
      const n = this.elNode(el.id);
      const box = endsToBox(a, b);
      if (n) Object.assign(n.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px`, transform: `scale(${box.flipH ? -1 : 1},${box.flipV ? -1 : 1})` });
      this.showGuides(attach ? attach.pt.x : null, attach ? attach.pt.y : null);
    }, () => {
      this.showGuides(null, null);
      store.change(t('cmd.line'), () => {
        const f = findElement(store.slide, el.id);
        if (!f) return;
        Object.assign(f.el, endsToBox(a, b));
        f.el.rot = 0;
        f.el.connector = f.el.connector || {};
        if (attach) f.el.connector[which === 'a' ? 'from' : 'to'] = { id: attach.id, site: attach.site };
        else delete f.el.connector[which === 'a' ? 'from' : 'to'];
        if (!f.el.connector.from && !f.el.connector.to) f.el.connector = null;
        else f.el.connector.kind = f.el.lineKind || 'straight';
      });
    });
  }
  siteAt(p, ignoreId) {
    const th = 10 / this.zoom;
    for (const o of [...store.slide.elements].reverse()) {
      if (o.id === ignoreId || o.type === 'line') continue;
      for (const [i, s] of sitesOf(o).entries()) if (Math.hypot(s.x - p.x, s.y - p.y) < th) return { id: o.id, site: i, pt: s };
    }
    return null;
  }

  startCrop(e, el, hx, hy, full) {
    e.stopPropagation();
    let crop = { ...(el.crop || { l: 0, t: 0, r: 0, b: 0 }) }, box = { x: el.x, y: el.y, w: el.w, h: el.h };
    this.capture(e, (ev) => {
      const p = this.toSlide(ev);
      let { l, t: tp, r, b } = crop;
      if (hx < 0) l = clamp((p.x - full.x) / full.w, 0, 1 - r - 0.02);
      if (hx > 0) r = clamp((full.x + full.w - p.x) / full.w, 0, 1 - l - 0.02);
      if (hy < 0) tp = clamp((p.y - full.y) / full.h, 0, 1 - b - 0.02);
      if (hy > 0) b = clamp((full.y + full.h - p.y) / full.h, 0, 1 - tp - 0.02);
      crop = { l, t: tp, r, b };
      box = { x: full.x + l * full.w, y: full.y + tp * full.h, w: full.w * (1 - l - r), h: full.h * (1 - tp - b) };
      const n = this.elNode(el.id);
      if (n) {
        Object.assign(n.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
        const img = n.querySelector('img');
        if (img) { img.style.left = `${-l * full.w}px`; img.style.top = `${-tp * full.h}px`; }
      }
    }, () => ops.updateEl(el.id, t('cmd.crop'), (x) => { x.crop = crop; Object.assign(x, box); }));
  }
  startCropPan(e, el) {
    const c0 = { ...(el.crop || { l: 0, t: 0, r: 0, b: 0 }) };
    const fw = el.w / (1 - c0.l - c0.r), fh = el.h / (1 - c0.t - c0.b);
    const p0 = this.toSlide(e);
    let crop = c0;
    this.capture(e, (ev) => {
      const p = this.toSlide(ev);
      const dl = clamp(c0.l - (p.x - p0.x) / fw, 0, c0.l + c0.r), dt = clamp(c0.t - (p.y - p0.y) / fh, 0, c0.t + c0.b);
      crop = { l: dl, r: c0.l + c0.r - dl, t: dt, b: c0.t + c0.b - dt };
      const img = this.elNode(el.id)?.querySelector('img');
      if (img) { img.style.left = `${-crop.l * fw}px`; img.style.top = `${-crop.t * fh}px`; }
    }, () => ops.updateEl(el.id, t('cmd.crop'), (x) => { x.crop = crop; }));
  }

  // ── drawing tools ──
  setTool(tool) {
    this.tool = tool;
    // the pointer shows the armed tool everywhere over the document, also over objects (styles: #canvas-scroll.tool-on)
    const cur = tool ? (tool.cursor || toolCursor(tool)) : '';
    this.scroll.style.cursor = cur;
    this.scroll.style.setProperty('--tool-cursor', cur || 'auto');
    this.scroll.classList.toggle('tool-on', !!tool);
    this.emit('tool', tool);
  }
  startDraw(e, p0) {
    const tool = this.tool;
    if (tool.onDown) { tool.onDown(e, p0); return; }   // package draw: pens, erasers, lasso (draw/drawMode.js)
    if (tool.kind === 'pen') { this.drawPen(e, p0, tool); return; }
    const ghost = document.createElement('div');
    ghost.className = 'marquee';
    this.overlay.appendChild(ghost);
    let p1 = p0;
    this.capture(e, (ev) => {
      p1 = this.toSlide(ev);
      if (ev.shiftKey && tool.kind !== 'line') { const s = Math.max(Math.abs(p1.x - p0.x), Math.abs(p1.y - p0.y)); p1 = { x: p0.x + Math.sign(p1.x - p0.x || 1) * s, y: p0.y + Math.sign(p1.y - p0.y || 1) * s }; }
      const x = Math.min(p0.x, p1.x), y = Math.min(p0.y, p1.y);
      ghost.style.cssText = `left:${this.host.offsetLeft + x * this.zoom}px;top:${this.host.offsetTop + y * this.zoom}px;width:${Math.abs(p1.x - p0.x) * this.zoom}px;height:${Math.abs(p1.y - p0.y) * this.zoom}px`;
    }, () => {
      ghost.remove();
      const dragged = Math.hypot(p1.x - p0.x, p1.y - p0.y) * this.zoom > 4;
      const x = Math.min(p0.x, p1.x), y = Math.min(p0.y, p1.y), w = Math.abs(p1.x - p0.x), h = Math.abs(p1.y - p0.y);
      if (tool.kind === 'shape') ops.insertShape(tool.shape, dragged ? { x, y, w, h } : { x: p0.x - 100, y: p0.y - 100, w: 200, h: 200 });
      else if (tool.kind === 'text') {
        const el = ops.insertText('');
        ops.updateEl(el.id, t('cmd.textBox'), (o) => { o.x = dragged ? x : p0.x; o.y = dragged ? y : p0.y - 20; o.w = dragged ? Math.max(40, w) : 420; if (dragged) { o.h = Math.max(30, h); o.text.autofit = 'none'; } });
        this.setTool(null);
        setTimeout(() => this.beginEdit(el.id), 30);
        return;
      } else if (tool.kind === 'line') {
        const a = p0, b = dragged ? p1 : { x: p0.x + 200, y: p0.y };
        const el = ops.insertLine(tool.lineKind || 'line', endsToBox(a, b));
        const from = this.siteAt(a, el.id), to = this.siteAt(b, el.id);
        if (from || to) ops.updateEl(el.id, t('cmd.line'), (o) => { o.connector = { kind: o.lineKind || 'straight', ...(from ? { from: { id: from.id, site: from.site } } : {}), ...(to ? { to: { id: to.id, site: to.site } } : {}) }; });
      }
      if (!tool.sticky) this.setTool(null);
    });
  }
  drawPen(e, p0, tool) {
    const pts = [p0];
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.style.cssText = `position:absolute;left:${this.host.offsetLeft}px;top:${this.host.offsetTop}px;overflow:visible;pointer-events:none`;
    svg.setAttribute('width', 1); svg.setAttribute('height', 1);
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('fill', 'none'); path.setAttribute('stroke', '#ec4899'); path.setAttribute('stroke-width', '3');
    svg.appendChild(path);
    this.overlay.appendChild(svg);
    const z = this.zoom;
    this.capture(e, (ev) => {
      const p = this.toSlide(ev);
      const last = pts.at(-1);
      if (Math.hypot(p.x - last.x, p.y - last.y) < 2 / z) return;
      pts.push(p);
      path.setAttribute('d', pts.map((q, i) => `${i ? 'L' : 'M'}${q.x * z},${q.y * z}`).join(' '));
    }, () => {
      svg.remove();
      if (pts.length < 2) return;
      const simplified = simplify(pts, 1.2);
      const b = boundsOf(simplified.map((q) => ({ x: q.x, y: q.y, w: 0, h: 0 })));
      const w = Math.max(1, b.w), h = Math.max(1, b.h);
      const d = smoothPath(simplified.map((q) => ({ x: ((q.x - b.x) / w) * 1000, y: ((q.y - b.y) / h) * 1000 })));
      const closed = Math.hypot(pts[0].x - pts.at(-1).x, pts[0].y - pts.at(-1).y) < 12 / z && pts.length > 8;
      const el = makeElement('freeform', { x: b.x, y: b.y, w, h, path: closed ? `${d} Z` : d, closed, name: t('cmd.pen'),
        line: { color: tool.color || 'theme:accent1', width: tool.width || 4, dash: 'solid', head: 'none', tail: 'none' }, fill: closed ? { type: 'solid', color: 'theme:accent2' } : { type: 'none' } });
      ops.insertElement(el, { label: t('cmd.pen'), select: !tool.sticky });
    });
  }

  // ── guides ──
  startGuideFromRuler(e, axis) {
    if (!store.doc) return;
    const g = { axis: axis === 'h' ? 'h' : 'v', pos: 0 };
    // dragging from the top ruler makes a horizontal guide; from the left one a vertical guide
    this.dragGuide(e, g, true);
  }
  dragGuide(e, g, isNew = false) {
    e.stopPropagation();
    e.preventDefault();
    if (!isNew && settings.get('lockGuides')) return;   // package designfile: Lock guides
    const d = store.doc;
    let pos = g.pos;
    const target = e.target;
    try { target.setPointerCapture(e.pointerId); } catch { /* */ }
    const mv = (ev) => {
      const p = this.toSlide(ev);
      pos = Math.round(g.axis === 'v' ? p.x : p.y);
      this.showGuides(g.axis === 'v' ? pos : null, g.axis === 'h' ? pos : null, true);
    };
    const up = (ev) => {
      target.removeEventListener('pointermove', mv);
      target.removeEventListener('pointerup', up);
      this.showGuides(null, null);
      const p = this.toSlide(ev);
      const outside = g.axis === 'v' ? p.x < -10 || p.x > d.size.w + 10 : p.y < -10 || p.y > d.size.h + 10;
      store.change(t('cmd.guides'), (doc) => {
        doc.settings.guides = doc.settings.guides || [];
        const list = doc.settings.guides;
        const i = list.findIndex((x) => x === g || (x.axis === g.axis && x.pos === g.pos && !isNew));
        if (outside) { if (i >= 0) list.splice(i, 1); }
        else if (isNew) list.push({ axis: g.axis, pos });
        else if (i >= 0) list[i].pos = pos;
      });
      if (!settings.get('showGuides')) settings.set('showGuides', true);
    };
    target.addEventListener('pointermove', mv);
    target.addEventListener('pointerup', up);
  }

  // ── rulers ──
  drawRulers() {
    if (!settings.get('showRulers') || !store.doc) return;
    const d = store.doc, z = this.zoom;
    const css = getComputedStyle(document.documentElement);
    const hl = css.getPropertyValue('--accent').trim() || '#0078d4';
    // units: px · cm · in · pt; 0 at the top left or the centre. Ticks at a "nice" step of the unit, ≥ 48 px apart.
    const UNIT = { px: 1, cm: 96 / 2.54, in: 96, pt: 96 / 72 };
    const unit = UNIT[settings.get('rulerUnit')] ? settings.get('rulerUnit') : 'px';
    const u = UNIT[unit];
    const nice = unit === 'px' || unit === 'pt' ? [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000] : unit === 'in' ? [0.25, 0.5, 1, 2, 5, 10] : [0.5, 1, 2, 5, 10, 20, 50];
    const stepU = nice.find((s) => s * u * z >= 48) || nice[nice.length - 1];
    const step = stepU * u;   // px of the slide between major ticks
    const parts = unit === 'in' ? 4 : 5;
    for (const axis of ['h', 'v']) {
      const holder = $(`ruler-${axis}`);
      const cv = holder.querySelector('canvas');
      const W = holder.clientWidth, H = holder.clientHeight, dpr = devicePixelRatio || 1;
      cv.width = W * dpr; cv.height = H * dpr; cv.style.width = `${W}px`; cv.style.height = `${H}px`;
      const g = cv.getContext('2d');
      g.scale(dpr, dpr);
      g.clearRect(0, 0, W, H);
      // As the documents' ruler: the slide is a paper band inset 4 px on the bar, the ticks stand on the middle
      // line (longer for the labelled steps) and the numbers sit on that line in place of their tick.
      const rcs = getComputedStyle(holder);
      const ink = rcs.color || '#555';
      const paper = rcs.getPropertyValue('--ruler-paper').trim() || '#ffffff';
      const across = axis === 'h' ? H : W;
      g.lineWidth = 1;
      g.font = `${Math.max(8, Math.min(10, across * 0.42))}px ${rcs.fontFamily || 'Segoe UI, sans-serif'}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const origin = axis === 'h' ? this.host.offsetLeft - this.scroll.scrollLeft : this.host.offsetTop - this.scroll.scrollTop;
      const len = axis === 'h' ? d.size.w : d.size.h;
      const zero = settings.get('rulerOrigin') === 'center' ? len / 2 : 0;   // slide px where the ruler reads 0
      // The band is shaded (as a page's margins on the documents' ruler) and the slide on it is paper.
      g.fillStyle = rcs.getPropertyValue('--ruler-margin').trim() || 'rgba(0,0,0,.12)';
      if (axis === 'h') g.fillRect(0, 4, W, H - 8); else g.fillRect(4, 0, W - 8, H);
      g.fillStyle = paper;
      if (axis === 'h') g.fillRect(origin, 4, len * z, H - 8); else g.fillRect(4, origin, W - 8, len * z);
      g.fillStyle = ink; g.strokeStyle = ink;
      const minor = step / parts;
      const startV = zero + Math.floor((-origin / z - zero) / minor) * minor;
      const endV = startV + (axis === 'h' ? W : H) / z + minor;
      const mid = across / 2;
      g.beginPath();
      for (let v = startV; v <= endV; v += minor) {
        const px = Math.round(origin + v * z) + 0.5;
        const k = Math.round((v - zero) / minor);
        const major = k % parts === 0;
        if (major && k !== 0) {
          const val = Math.abs((v - zero) / u);   // (from the centre origin the numbers count outward)
          const label = String(Math.round(val * 100) / 100);
          if (axis === 'h') g.fillText(label, px, mid); else g.fillText(label, mid, px, across - 4);   // upright, as the documents' vertical ruler
          continue;
        }
        const half = !major && parts % 2 === 0 && k % (parts / 2) === 0;
        const tl = across * (major ? 0.36 : half ? 0.24 : 0.14);
        if (axis === 'h') { g.moveTo(px, mid - tl / 2); g.lineTo(px, mid + tl / 2); } else { g.moveTo(mid - tl / 2, px); g.lineTo(mid + tl / 2, px); }
      }
      g.stroke();
      // selection extent
      const sel = store.selected();
      if (sel.length) {
        const b = boundsOf(sel);
        g.fillStyle = `${hl}66`;
        if (axis === 'h') g.fillRect(origin + b.x * z, H - 4, b.w * z, 4); else g.fillRect(W - 4, origin + b.y * z, 4, b.h * z);
      }
    }
  }

  // ── text editing ──
  /** While text is edited the slide is not redrawn (it would lose the caret): what changes the box itself
   *  (Text Top / Middle / Bottom) is put on it directly, so it shows at once, not when editing ends. */
  syncEditBox() {
    const ed = this.editing;
    if (!ed || ed.cell) return;
    const f = findElement(store.slide, ed.id);
    const box = ed.el?.parentElement;
    if (!f?.el?.text || !box?.classList.contains('el-text')) return;
    box.style.justifyContent = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[f.el.text.vAlign || 'top'];
  }
  beginEdit(id, cell = null, clickEvent = null) {
    const f = findElement(store.slide, id);
    if (!f) return;
    this.endEdit();
    store.select([id]);
    const node = this.elNode(id) || this.slideEl.querySelector(`.el[data-id="${CSS.escape(id)}"]`);
    if (!node) return;
    let target;
    if (cell) {
      target = node.querySelector(`td[data-r="${cell.r}"][data-c="${cell.c}"]`);
      if (!target) return;
      // header cells render with white text: show the stored text instead while editing
      const tb = f.el.rows[cell.r].cells[cell.c].text;
      target.innerHTML = textHtml(tb, store.doc.theme) || '<div class="tp"><br></div>';
    } else {
      target = node.querySelector('.el-text-inner');
      if (!target) return;
      const tb = f.el.text;
      if (isTextEmpty(tb)) target.innerHTML = textHtml(tb, store.doc.theme).replace('tp-prompt', 'tp');
      if (isTextEmpty(tb)) { const sp = target.querySelector('span'); if (sp) sp.textContent = ''; const p = target.querySelector('.tp'); if (p && !p.textContent) p.innerHTML = '<br>'; }
    }
    node.classList.add('editing');
    target.contentEditable = 'true';
    target.spellcheck = !!settings.get('spell');
    target.style.userSelect = 'text';
    this.editing = { id, cell, el: target, node, before: JSON.stringify(cell ? f.el.rows[cell.r].cells[cell.c].text : f.el.text) };
    target.focus();
    // caret at the click point, else select all
    const doc = target.ownerDocument;
    let placed = false;
    if (clickEvent && doc.caretRangeFromPoint) {
      const r = doc.caretRangeFromPoint(clickEvent.clientX, clickEvent.clientY);
      if (r && target.contains(r.startContainer)) { const s = doc.getSelection(); s.removeAllRanges(); s.addRange(r); placed = true; }
    }
    if (!placed) { const r = doc.createRange(); r.selectNodeContents(target); const s = doc.getSelection(); s.removeAllRanges(); s.addRange(r); }
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.endEdit(); return; }
      if (e.key === 'Tab' && !cell) {
        e.preventDefault();
        // inside a paragraph's text Tab types a tab character (tab stops); at its start it indents
        if (!e.shiftKey && !caretAtParaStart(target)) { e.stopPropagation(); target.ownerDocument.execCommand('insertText', false, '\t'); this.commitEdit(false); return; }
        this.indentAtCaret(e.shiftKey ? -1 : 1); return;
      }
      if (e.key === 'Tab' && cell) { e.preventDefault(); this.nextCell(e.shiftKey ? -1 : 1); return; }
      // these Ctrl / ⌘ shortcuts reach the app's handler (app.js keyboard): paragraph alignment (Ctrl+L / E / R / J —
      // they used to stop here, so they did nothing while typing) and Ctrl+K (hyperlink, package extras)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && ['k', 'l', 'e', 'r', 'j'].includes(e.key.toLowerCase())) return;
      e.stopPropagation();
    };
    const onInput = () => { this.renumber(); this.liveResize(); this.emit('textInput'); };
    target.addEventListener('keydown', onKey);
    target.addEventListener('input', onInput);
    this.editing.cleanup = () => { target.removeEventListener('keydown', onKey); target.removeEventListener('input', onInput); };
    this.drawOverlay();
    this.emit('editStart', this.editing);
  }
  renumber() {
    // numbered list markers follow paragraphs added with Enter
    const ed = this.editing;
    if (!ed) return;
    const f = findElement(store.slide, ed.id);
    const tb = parseTextDom(ed.el, ed.cell ? f.el.rows[ed.cell.r].cells[ed.cell.c].text : f.el.text);
    const html = textHtml(tb, store.doc.theme);
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    const fresh = [...tmp.children];
    [...ed.el.children].forEach((p, i) => { const n = fresh[i]; if (n && p.getAttribute('style') !== n.getAttribute('style') && /list-style-type/.test(n.getAttribute('style') || '')) p.setAttribute('style', n.getAttribute('style')); });
  }
  liveResize() {
    const ed = this.editing;
    if (!ed || ed.cell) return;
    const f = findElement(store.slide, ed.id);
    if (f?.el.text?.autofit !== 'resize') return;
    const tn = ed.node.querySelector('.el-text');
    const h = measureTextHeight(tn);
    if (h > 0) { ed.node.style.height = `${h}px`; tn.style.height = `${h}px`; const box = this.overlay.querySelector('.sel-box'); if (box) box.style.height = `${h * this.zoom}px`; }
  }
  indentAtCaret(delta) {
    const ed = this.editing;
    const s = ed.el.ownerDocument.getSelection();
    const paras = [...ed.el.children].filter((p) => s.containsNode(p, true));
    for (const p of paras) {
      let props = {};
      try { props = JSON.parse(p.dataset.p || '{}'); } catch { /* */ }
      props.level = clamp((props.level || 0) + delta, 0, 8);
      if (!props.bullet && delta > 0) props.bullet = { type: 'char', char: '•' };
      p.dataset.p = JSON.stringify(props);
    }
    this.commitEdit(false);
  }
  nextCell(dir) {
    const ed = this.editing;
    const f = findElement(store.slide, ed.id);
    const rows = f.el.rows.length, cols = f.el.cols.length;
    let i = ed.cell.r * cols + ed.cell.c + dir;
    this.endEdit();
    if (i < 0) i = 0;
    if (i >= rows * cols) {
      // Tab in the last cell adds a row
      store.change(t('i.addRowBelow'), () => { const last = f.el.rows.at(-1); const row = JSON.parse(JSON.stringify(last)); row.cells.forEach((c) => { c.text.paragraphs = [{ ...c.text.paragraphs[0], runs: [{ ...c.text.paragraphs[0].runs[0], text: '' }] }]; c.merged = false; c.rowSpan = 1; c.colSpan = 1; }); f.el.rows.push(row); f.el.h += row.h; });
    }
    setTimeout(() => this.beginEdit(ed.id, { r: Math.floor(i / cols), c: i % cols }), 20);
  }
  /** Write the edited text back to the model. keepEditing: re-open the editor afterwards. */
  commitEdit(close = true) {
    const ed = this.editing;
    if (!ed) return;
    const f = findElement(store.slide, ed.id);
    if (!f) { this.editing = null; return; }
    const prev = ed.cell ? f.el.rows[ed.cell.r].cells[ed.cell.c].text : f.el.text;
    const tb = parseTextDom(ed.el, prev);
    const json = JSON.stringify(tb);
    if (json !== ed.before) {
      store.change(t('i.text'), () => {
        if (ed.cell) f.el.rows[ed.cell.r].cells[ed.cell.c].text = tb;
        else {
          f.el.text = tb;
          if (tb.autofit === 'resize') { const h = measureTextHeight(ed.node.querySelector('.el-text')); if (h > 0) f.el.h = h; }
        }
      }, { silent: !close });
      ed.before = json;
    }
    if (!close) {
      // re-render the paragraph markup in place (keeps the caret where it was by paragraph)
      const caret = caretInfo(ed.el);
      ed.el.innerHTML = textHtml(tb, store.doc.theme) || '<div class="tp"><br></div>';
      restoreCaret(ed.el, caret);
    }
  }
  endEdit() {
    const ed = this.editing;
    if (!ed) return;
    this.commitEdit(false);
    ed.cleanup?.();
    ed.el.contentEditable = 'false';
    ed.node.classList.remove('editing');
    this.editing = null;
    this.emit('editEnd');
    this.render();
  }

  /** Inline formatting of the selected text while editing (toolbar / inspector). */
  formatInline(props) {
    const ed = this.editing;
    if (!ed) return false;
    const doc = ed.el.ownerDocument;
    const s = doc.getSelection();
    // focus() can collapse the selection: keep the range across it
    const saved = s.rangeCount && ed.el.contains(s.getRangeAt(0).commonAncestorContainer) ? s.getRangeAt(0).cloneRange() : null;
    ed.el.focus();
    if (saved) { s.removeAllRanges(); s.addRange(saved); }
    const collapsed = !s.rangeCount || s.getRangeAt(0).collapsed;
    if (collapsed) {
      // nothing selected: format the paragraph the caret is in
      const p = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement)?.closest('.tp');
      if (p) { const r = doc.createRange(); r.selectNodeContents(p); s.removeAllRanges(); s.addRange(r); }
    }
    doc.execCommand('styleWithCSS', false, false);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'b') doc.execCommand('bold');
      else if (k === 'i') doc.execCommand('italic');
      else if (k === 'u') doc.execCommand('underline');
      else if (k === 's') doc.execCommand('strikeThrough');
      else if (k === 'baseline') doc.execCommand(v === 'sub' ? 'subscript' : 'superscript');
      else if (k === 'color') doc.execCommand('foreColor', false, v.startsWith('theme:') ? store.doc.theme.colors[v.slice(6)] : v);
      else if (k === 'highlight') { doc.execCommand('styleWithCSS', false, true); doc.execCommand('hiliteColor', false, v || 'transparent'); doc.execCommand('styleWithCSS', false, false); }
      else if (k === 'font') doc.execCommand('fontName', false, v);
      else if (k === 'size' || k === 'link' || k === 'caps' || k === 'spacing' || k === 'shadow' || k === 'outline') this.patchSelection({ [k]: v });
    }
    this.commitEdit(false);
    return true;
  }
  /** Wrap the selected text in spans carrying a data-patch (sizes, links …). */
  patchSelection(patch) {
    const ed = this.editing;
    const doc = ed.el.ownerDocument;
    doc.execCommand('fontSize', false, '7');
    for (const f of ed.el.querySelectorAll('font[size="7"]')) {
      const sp = doc.createElement('span');
      sp.dataset.patch = JSON.stringify(patch);
      if (patch.size) sp.style.fontSize = `${patch.size}pt`;
      while (f.firstChild) sp.appendChild(f.firstChild);
      f.replaceWith(sp);
    }
  }
  /** Paragraph properties for the paragraphs touched by the selection. */
  formatParaInline(props) {
    const ed = this.editing;
    if (!ed) return false;
    const s = ed.el.ownerDocument.getSelection();
    let paras = [...ed.el.children].filter((p) => s.containsNode(p, true));
    if (!paras.length) paras = [...ed.el.children];
    for (const p of paras) {
      let cur = {};
      try { cur = JSON.parse(p.dataset.p || '{}'); } catch { /* */ }
      p.dataset.p = JSON.stringify({ ...cur, ...props });
      if (props.align) p.style.textAlign = props.align;
    }
    this.commitEdit(false);
    return true;
  }
}

/** Is the caret (collapsed) at the start of its paragraph (no text before it)? */
function caretAtParaStart(root) {
  // a caret between paragraph blocks goes to the end of the paragraph before it
  const s0 = root.ownerDocument.getSelection();
  if (s0.rangeCount && s0.getRangeAt(0).collapsed && s0.getRangeAt(0).startContainer === root) {
    const p = root.children[Math.max(0, s0.getRangeAt(0).startOffset - 1)];
    if (p) { const rg = root.ownerDocument.createRange(); rg.selectNodeContents(p); rg.collapse(false); s0.removeAllRanges(); s0.addRange(rg); }
  }
  const s = root.ownerDocument.getSelection();
  if (!s.rangeCount) return true;
  const r = s.getRangeAt(0);
  if (!r.collapsed) return r.toString().includes('\n') || [...root.children].filter((p) => s.containsNode(p, true)).length > 1;
  let node = r.startContainer, off = r.startOffset;
  if (node === root) { const p = root.children[Math.max(0, off - 1)]; if (!p) return true; node = p; off = off === 0 ? 0 : p.childNodes.length; }
  const el = node.nodeType === 1 ? node : node.parentElement;
  const para = el?.closest?.('.tp');
  if (!para || !root.contains(para)) return true;
  const pre = root.ownerDocument.createRange();
  pre.selectNodeContents(para);
  pre.setEnd(node, off);
  const bullet = para.querySelector('.tp-bullet')?.textContent || '';
  return !pre.toString().slice(bullet.length).trim().length && !pre.toString().slice(bullet.length).length;
}

/** The pointer of a drawing tool: a cross with the tool's picture beside it (shape: that shape; line: a line),
 *  an I-beam for a text box, a pen for the freeform pen; plain cross for any other tool. */
function svgCursor(body, x = 8, y = 8, fallback = 'crosshair') {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">${body}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${x} ${y}, ${fallback}`;
}
const CROSS = '<path d="M8 0v16M0 8h16" stroke="#fff" stroke-width="3"/><path d="M8 0.5v15M0.5 8h15" stroke="#000" stroke-width="1"/>';
function toolCursor(tool) {
  if (tool.kind === 'text') return 'text';
  if (tool.kind === 'shape') {
    const glyph = shapeIconSvg(tool.shape || 'rect', 16).replace('<svg ', '<svg x="14" y="14" color="#1d4ed8" ');
    return svgCursor(`${CROSS}<rect x="13" y="13" width="18" height="18" rx="3" fill="#fff" fill-opacity=".85"/>${glyph}`);
  }
  if (tool.kind === 'line') {
    const k = tool.lineKind || 'line';
    const path = k === 'elbow' ? 'M16 29 H23 V16 H30' : k === 'curved' ? 'M16 29 C26 29 20 16 30 16' : 'M16 29 L30 15';
    const head = /arrow|elbow|curved/i.test(k) ? '<path d="M26 15 L30 15 L30 19" fill="none" stroke="#1d4ed8" stroke-width="1.6"/>' : '';
    const tail = k === 'doubleArrow' ? '<path d="M16 25 L16 29 L20 29" fill="none" stroke="#1d4ed8" stroke-width="1.6"/>' : '';
    return svgCursor(`${CROSS}<path d="${path}" fill="none" stroke="#fff" stroke-width="3.5"/><path d="${path}" fill="none" stroke="#1d4ed8" stroke-width="1.6"/>${head}${tail}`);
  }
  if (tool.kind === 'pen') return svgCursor('<path d="M3 29l2-7L21 6l5 5L10 27z" fill="#f97316" stroke="#fff" stroke-width="1.2"/><path d="M3 29l2-7 5 5z" fill="#111"/>', 3, 29);
  return 'crosshair';
}

/** Where the grid starts so that a line passes through the slide's centre (step g). */
export function gridOrigin(size, g) {
  const m = (v) => ((v % g) + g) % g;
  return { ox: m(size.w / 2), oy: m(size.h / 2) };
}

function cursorFor(deg) {
  const a = ((Math.round(deg / 45) % 8) + 8) % 8;
  return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][a];
}
/** An object given a new box `n` ({ x, y, w, h }): a group's members and a table's columns / rows scale with it. */
function resizeElement(e, n) {
  const sx = n.w / (e.w || 1), sy = n.h / (e.h || 1);
  if (e.type === 'group') walkElements(e.children, (c) => { c.x = n.x + (c.x - e.x) * sx; c.y = n.y + (c.y - e.y) * sy; c.w *= sx; c.h *= sy; });
  if (e.type === 'table') { e.cols = e.cols.map((c) => c * sx); e.rows.forEach((r) => { r.h *= sy; }); }
  Object.assign(e, n);
  return e;
}
function intersects(a, b) { return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y; }

export function lineEnds(e) {
  const x1 = e.flipH ? e.x + e.w : e.x, x2 = e.flipH ? e.x : e.x + e.w;
  const y1 = e.flipV ? e.y + e.h : e.y, y2 = e.flipV ? e.y : e.y + e.h;
  return [{ x: x1, y: y1 }, { x: x2, y: y2 }];
}
export function endsToBox(a, b) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y), flipH: b.x < a.x, flipV: b.y < a.y };
}
/** Connection sites of an element: top, right, bottom, left (rotated). */
export function sitesOf(o) {
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  return [[cx, o.y], [o.x + o.w, cy], [cx, o.y + o.h], [o.x, cy]].map(([x, y]) => (o.rot ? rotatePt(x, y, cx, cy, o.rot) : { x, y }));
}
/** Move connector ends that are attached to shapes. */
export function reconnect(slide) {
  for (const l of slide.elements) {
    if (l.type !== 'line' || !l.connector) continue;
    let [a, b] = lineEnds(l);
    const at = (c) => { const f = c && findElement(slide, c.id); return f ? sitesOf(f.el)[c.site] : null; };
    a = at(l.connector.from) || a;
    b = at(l.connector.to) || b;
    Object.assign(l, endsToBox(a, b));
  }
}

function simplify(pts, eps) {
  if (pts.length < 3) return pts;
  const keep = [pts[0]];
  let last = pts[0];
  for (let i = 1; i < pts.length - 1; i++) if (Math.hypot(pts[i].x - last.x, pts[i].y - last.y) > eps * 3) { keep.push(pts[i]); last = pts[i]; }
  keep.push(pts.at(-1));
  return keep;
}
function smoothPath(p) {
  if (p.length < 3) return p.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ');
  let d = `M${p[0].x.toFixed(1)},${p[0].y.toFixed(1)}`;
  for (let i = 1; i < p.length - 1; i++) {
    const mx = (p[i].x + p[i + 1].x) / 2, my = (p[i].y + p[i + 1].y) / 2;
    d += ` Q${p[i].x.toFixed(1)},${p[i].y.toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)}`;
  }
  const l = p.at(-1);
  return `${d} L${l.x.toFixed(1)},${l.y.toFixed(1)}`;
}
function caretInfo(root) {
  const s = root.ownerDocument.getSelection();
  if (!s.rangeCount) return null;
  const r = s.getRangeAt(0);
  const pre = root.ownerDocument.createRange();
  pre.selectNodeContents(root);
  pre.setEnd(r.startContainer, r.startOffset);
  const start = pre.toString().length;
  return { start, len: r.toString().length, paraBreaks: [...root.children].length };
}
function restoreCaret(root, info) {
  if (!info) return;
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let pos = 0, startNode = null, startOff = 0, endNode = null, endOff = 0;
  const end = info.start + info.len;
  let n;
  while ((n = walker.nextNode())) {
    const L = n.nodeValue.length;
    if (!startNode && pos + L >= info.start) { startNode = n; startOff = info.start - pos; }
    if (!endNode && pos + L >= end) { endNode = n; endOff = end - pos; break; }
    pos += L;
  }
  if (!startNode) return;
  const r = doc.createRange();
  r.setStart(startNode, Math.min(startOff, startNode.nodeValue.length));
  r.setEnd(endNode || startNode, Math.min(endNode ? endOff : startOff, (endNode || startNode).nodeValue.length));
  const s = doc.getSelection(); s.removeAllRanges(); s.addRange(r);
}

export const canvas = new Canvas();
