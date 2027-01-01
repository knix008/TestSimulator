// A stack of pages in a scrolled window: where each page stands, which ones are in view, their size on
// the screen, and a canvas for every page in view (those out of view give theirs back). PdfView draws
// on them. Sizes are the engine's: 1/7200 inch.
import { uiZoom } from '../uizoom.js';

export const UNIT = 7200 / 96; // units in one CSS pixel at 100 %
const GAP = 18;
const EDGE = 24;
export const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

export class Pages {
  constructor(host, { onScroll, onZoom } = {}) {
    this.el = document.createElement('div');
    this.el.className = 'page-view';
    this.el.innerHTML = '<div class="page-stack"></div>';
    this.stack = this.el.firstChild;
    host.append(this.el);
    this.sizes = []; // [w, h] of each page
    this.at = []; // { x, y, w, h } of each page in CSS pixels of the stack
    this.zoom = 1; this.mode = null; // 'width' | 'page' | null
    this.across = 1; // pages side by side
    this.shown = new Map(); // page → { box, canvas, key }
    this.onScroll = onScroll; this.onZoom = onZoom;
    this.el.addEventListener('scroll', () => { this.update(); this.onScroll?.(); }, { passive: true });
    this.el.addEventListener('wheel', (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      this.setZoom(this.zoom * Math.exp(-event.deltaY / 500), { x: event.clientX, y: event.clientY });
    }, { passive: false });
    this.follow = false; // a zoom chosen by hand grows and shrinks with the window
    let was = 0;
    this.watch = new ResizeObserver(() => { const now = this.el.clientWidth; if (now) { const page = this.home(); const grown = was && Math.abs(now - was) > 20; if (this.follow && !this.mode && grown) this.zoom = Math.min(5, Math.max(0.1, this.zoom * now / was)); if (!was || grown) was = now; this.arrange(); if (this.follow) { this.stay(page); this.onZoom?.(); } this.update(); this.onScroll?.(); } });
    this.watch.observe(this.el);
  }
  destroy() { this.watch.disconnect(); this.el.remove(); }
  /** CSS pixels for one unit. */
  get k() { return this.zoom / UNIT / uiZoom(); }

  setSizes(sizes) {
    const same = sizes.length === this.sizes.length && sizes.every((s, i) => s[0] === this.sizes[i][0] && s[1] === this.sizes[i][1]);
    if (same) return false;
    this.sizes = sizes;
    this.arrange();
    return true;
  }
  /** Puts the pages in rows of `across`, each row in the middle. */
  arrange() {
    const width = this.el.clientWidth;
    const height = this.el.clientHeight;
    if (!this.sizes.length || !width) return;
    const n = this.across === 2 ? 2 : 1;
    const page = Math.min(this.current ?? 0, this.sizes.length - 1);
    const [pw, ph] = this.sizes[page];
    if (this.mode) {
      const wide = (width - EDGE * 2 - 14 - GAP * (n - 1)) / (pw * n);
      const z = this.mode === 'width' ? wide : Math.min(wide, (height - EDGE * 2) / ph);
      this.zoom = Math.min(5, Math.max(0.1, z * UNIT * uiZoom()));
    }
    const k = this.k;
    const rows = [];
    for (let i = 0; i < this.sizes.length; i += n) rows.push(this.sizes.slice(i, i + n));
    const most = Math.max(...rows.map((r) => r.reduce((s, p) => s + p[0] * k, 0) + GAP * (r.length - 1)));
    const whole = Math.max(width, most + EDGE * 2);
    let y = EDGE;
    this.at = [];
    for (const r of rows) {
      const wide = (r.length < n ? r[0][0] * n : r.reduce((s, p) => s + p[0], 0)) * k + GAP * (n - 1);
      let x = Math.max(EDGE, (whole - wide) / 2);
      const high = Math.max(...r.map((p) => p[1] * k));
      for (const p of r) { this.at.push({ x: Math.round(x), y: Math.round(y), w: p[0] * k, h: p[1] * k }); x += p[0] * k + GAP; }
      y += high + GAP;
    }
    this.stack.style.width = `${whole}px`;
    this.stack.style.height = `${Math.max(y - GAP + EDGE, height)}px`;
    for (const [i, s] of this.shown) if (this.at[i]) this.place(s.box, i); else { s.box.remove(); this.shown.delete(i); }
  }
  place(box, i) {
    const a = this.at[i];
    Object.assign(box.style, { left: `${a.x}px`, top: `${a.y}px`, width: `${a.w}px`, height: `${a.h}px` });
  }
  /** The first and the last page to be seen, and the one that takes most of the window. */
  range() {
    const top = this.el.scrollTop; const bottom = top + this.el.clientHeight;
    let from = -1; let to = -1; let best = 0; let most = -1;
    for (let i = 0; i < this.at.length; i += 1) {
      const a = this.at[i];
      if (a.y + a.h < top - 200) continue;
      if (a.y > bottom + 200) break;
      if (from < 0) from = i;
      to = i;
      const seen = Math.min(bottom, a.y + a.h) - Math.max(top, a.y);
      if (seen > most + 1) { most = seen; best = i; }
    }
    this.current = best;
    return from < 0 ? [0, -1] : [from, to];
  }
  /** Shows the pages in view; draws the ones whose picture is not up to date. */
  update() {
    if (!this.at.length || !this.el.clientWidth) return;
    const [from, to] = this.range();
    for (const [i, s] of this.shown) if (i < from - 1 || i > to + 1) { s.box.remove(); this.shown.delete(i); }
    for (let i = from; i <= to; i += 1) {
      let s = this.shown.get(i);
      if (!s) {
        const box = document.createElement('div');
        box.className = 'page';
        box.dataset.page = String(i);
        const canvas = document.createElement('canvas');
        box.append(canvas);
        this.stack.prepend(box);
        s = { box, canvas, key: '' };
        this.shown.set(i, s);
        this.place(box, i);
      }
      this.paint(i, s);
    }
  }
  /** The canvas of page `i` in the dots of the screen; null when nothing changed since `key`. */
  sheet(i, s, key) {
    const a = this.at[i];
    let dpr = globalThis.devicePixelRatio || 1;
    dpr = Math.min(dpr, Math.sqrt(24e6 / Math.max(1, a.w * a.h)));
    const w = Math.max(1, Math.round(a.w * dpr)); const h = Math.max(1, Math.round(a.h * dpr));
    const full = `${key}|${w}x${h}`;
    if (s.key === full) return null;
    s.key = full;
    if (s.canvas.width !== w || s.canvas.height !== h) { s.canvas.width = w; s.canvas.height = h; }
    // Drawn by the processor: graphics cards draw small letters from paths with uneven weight.
    const ctx = s.canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    return { ctx, k: w / this.sizes[i][0], w, h };
  }
  /** A place in the window as { page, x, y } in units; the nearest page when it is beside all of them. */
  pointAt(clientX, clientY) {
    const r = this.stack.getBoundingClientRect();
    const px = clientX - r.left; const py = clientY - r.top;
    let best = null; let far = Infinity;
    const near = [...this.shown.keys()];
    for (const i of near.length ? near : this.at.keys()) {
      const a = this.at[i];
      const d = Math.hypot(Math.max(a.x - px, 0, px - a.x - a.w), Math.max(a.y - py, 0, py - a.y - a.h));
      if (d < far) { far = d; best = i; }
    }
    if (best === null) return null;
    const a = this.at[best];
    return { page: best, x: (px - a.x) / this.k, y: (py - a.y) / this.k, off: far };
  }
  /** Units on a page → pixels of the stack. */
  spot(page, x, y) { const a = this.at[page] ?? { x: 0, y: 0 }; return [a.x + x * this.k, a.y + y * this.k]; }

  setZoom(value, about = null) {
    const mode = typeof value === 'string' ? value : null;
    const r = this.el.getBoundingClientRect();
    const spot = about ?? { x: r.left + r.width / 2, y: r.top + r.height / 3 };
    const p = mode ? { page: this.home() } : this.pointAt(spot.x, spot.y);
    this.mode = mode;
    if (!mode) this.zoom = Math.min(5, Math.max(0.1, value));
    this.arrange();
    if (p && !mode) {
      const [x, y] = this.spot(p.page, p.x, p.y);
      this.el.scrollLeft = x - (spot.x - r.left);
      this.el.scrollTop = y - (spot.y - r.top);
    }
    if (mode) this.stay(p?.page ?? 0);
    this.update();
    this.onZoom?.();
  }
  /** The page one works on; views that have a caret name its page. */
  home() { return this.current ?? 0; }
  /** After the pages were laid out another way, the page one works on is in the window again. */
  stay(page) {
    const a = this.at[page]; const e = this.el;
    if (a && (a.y < e.scrollTop || a.y + Math.min(a.h, e.clientHeight / 2) > e.scrollTop + e.clientHeight)) e.scrollTop = a.y - EDGE / 2;
  }
  stepZoom(dir) { this.setZoom(dir > 0 ? ZOOMS.find((z) => z > this.zoom + 0.005) ?? 5 : ZOOMS.findLast((z) => z < this.zoom - 0.005) ?? 0.25); }
  setAcross(n) { const page = this.home(); this.across = n; this.arrange(); this.stay(page); this.update(); this.onZoom?.(); }
  showPage(i) { const a = this.at[i]; if (a) { this.el.scrollTop = a.y - EDGE / 2; this.update(); } }
  /** Scrolls so that the box (stack pixels) can be seen. */
  reveal(x, y, w, h, margin = 40) {
    const e = this.el;
    if (y - margin < e.scrollTop) e.scrollTop = y - margin;
    else if (y + h + margin > e.scrollTop + e.clientHeight) e.scrollTop = y + h + margin - e.clientHeight;
    if (x - margin < e.scrollLeft) e.scrollLeft = Math.max(0, x - margin);
    else if (x + w + margin > e.scrollLeft + e.clientWidth) e.scrollLeft = x + w + margin - e.clientWidth;
  }
}
