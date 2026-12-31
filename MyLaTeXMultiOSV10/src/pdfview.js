// A PDF file in its pages: the engine draws a page as a picture; its words lie over it for selecting,
// finding and copying.
import { ask, call, bytesOf } from './engine.js';
import { Pages } from './pages.js';

const SVG = 'http://www.w3.org/2000/svg';
export class PdfView extends Pages {
  constructor(host, id, sizes, hooks) {
    super(host, { onScroll: hooks.scroll, onZoom: () => { this.overlay(); hooks.zoom?.(); } });
    this.id = id; this.hooks = hooks; this.words = new Map();
    this.sel = null; this.found = []; this.foundAt = -1; this.queue = Promise.resolve();
    // A picture or any part of a page, chosen to be copied: { page, box: [left, top, right, bottom] in points }.
    this.area = null; this.areaMode = false; this.places = new Map(); this.links = new Map(); this.spots = [];
    this.marks = document.createElementNS(SVG, 'svg');
    this.marks.setAttribute('class', 'page-sel');
    this.stack.append(this.marks);
    this.el.tabIndex = 0;
    this.el.addEventListener('mousedown', (e) => this.press(e));
    this.el.addEventListener('mousemove', (e) => { if (!e.buttons) this.pointer(e); });
    this.el.addEventListener('contextmenu', (e) => { e.preventDefault(); hooks.menu(e); });
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && (this.area || this.areaMode)) { e.preventDefault(); this.setAreaMode(false); this.choose(null); return; }
      if (hooks.keydown(e)) { e.preventDefault(); return; }
      const n = { PageDown: 1, PageUp: -1 }[e.key];
      if (n) { e.preventDefault(); this.showPage(Math.min(this.sizes.length - 1, Math.max(0, this.current + n))); }
    });
    this.el.addEventListener('copy', (e) => { e.preventDefault(); this.clipboard('copy', e.clipboardData); });
    // The engine measures PDF pages in points.
    this.setSizes(sizes.map(([w, h]) => [w * 100, h * 100]));
  }
  /** Another PDF in the place of this one (typeset anew): the window stays where it was. */
  swap(id, sizes) {
    const { scrollTop, scrollLeft } = this.el;
    this.id = id; this.words.clear(); this.places.clear(); this.links.clear(); this.sel = null; this.found = []; this.foundAt = -1; this.area = null; this.spots = [];
    // The old pictures stay until the new ones are drawn, so that nothing flickers.
    for (const s of this.shown.values()) s.asked = 0;
    this.setSizes(sizes.map(([w, h]) => [w * 100, h * 100])); this.el.scrollTop = scrollTop; this.el.scrollLeft = scrollLeft; this.update(); this.overlay();
  }
  /** Lights places for a moment: [{ page, box: [left, top, width, height] in points }], and brings the first into view. */
  point(list) {
    this.spots = list; const [first] = list; if (!first) return; const [l, t, w, h] = first.box; const [x, y] = this.spot(first.page, l * 100, t * 100);
    const e = this.el; const high = h * 100 * this.k; if (y < e.scrollTop + 30 || y + high > e.scrollTop + e.clientHeight - 30) e.scrollTop = y - e.clientHeight / 3; if (this.stack.offsetWidth > e.clientWidth + 4) this.reveal(x, Math.max(y, e.scrollTop + 41), Math.min(w * 100 * this.k, e.clientWidth - 90), 1);
    this.update(); this.overlay(); clearTimeout(this.spotLate); this.spotLate = setTimeout(() => { this.spots = []; this.overlay(); }, 2200);
  }
  linkAt(p) { if (!this.links.has(p.page)) this.links.set(p.page, call('pdf_links', { pdf: this.id, page: p.page })); const [x, y] = [p.x / 100, p.y / 100]; return this.links.get(p.page).find((l) => x >= l.box[0] && x <= l.box[2] && y >= l.box[1] && y <= l.box[3]) ?? null; }
  focus() { this.el.focus({ preventScroll: true }); }
  /** Pages are drawn one after the other so that scrolling stays smooth; what went out of view is left out. */
  paint(i, s) {
    const a = this.at[i];
    const dpr = Math.min(globalThis.devicePixelRatio || 1, Math.sqrt(16e6 / Math.max(1, a.w * a.h)));
    const w = Math.round(a.w * dpr);
    if (s.asked === w) return;
    s.asked = w;
    this.queue = this.queue.then(() => new Promise((next) => { setTimeout(async () => {
      if (this.shown.get(i) === s && s.asked === w) {
        try {
          const png = bytesOf('pdf_page', { pdf: this.id, page: i, scale: w / (this.sizes[i][0] / 100) });
          const img = await createImageBitmap(new Blob([png], { type: 'image/png' }));
          s.canvas.width = img.width; s.canvas.height = img.height;
          s.canvas.getContext('2d').drawImage(img, 0, 0);
          img.close(); s.drawn = true;
        } catch (error) { this.hooks.failed(error); }
      }
      next();
    }, 0); }));
  }
  rows(i) { if (!this.words.has(i)) this.words.set(i, call('pdf_words', { pdf: this.id, page: i })); return this.words.get(i); }
  /** The letter nearest to a place: [page, row, letter]. */
  near(p) {
    const rows = this.rows(p.page); const [x, y] = [p.x / 100, p.y / 100];
    let best = null; let far = Infinity;
    rows.forEach((r, n) => { const mid = r.y - r.size * 0.35; const d = Math.abs(mid - y) * 3 + Math.max(r.x - x, 0, x - r.x - r.w); if (d < far) { far = d; best = n; } });
    if (best === null) return [p.page, 0, 0];
    const r = rows[best]; const n = r.at.length;
    let c = 0;
    while (c < n && x > (r.at[c] + (r.at[c + 1] ?? r.x + r.w)) / 2) c += 1;
    return [p.page, best, c];
  }
  pictures(i) { if (!this.places.has(i)) this.places.set(i, call('pdf_pictures', { pdf: this.id, page: i })); return this.places.get(i); }
  /** The picture under a place, unless a word stands there. */
  pictureAt(p) {
    const [x, y] = [p.x / 100, p.y / 100];
    if (this.rows(p.page).some((r) => y > r.y - r.size && y < r.y + r.size * 0.3 && x > r.x - 1 && x < r.x + r.w + 1)) return null;
    const size = (b) => (b[2] - b[0]) * (b[3] - b[1]);
    const hit = this.pictures(p.page).filter((b) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]).sort((a, b) => size(a) - size(b))[0];
    return hit ? { page: p.page, box: hit } : null;
  }
  setAreaMode(on) { this.areaMode = on; this.el.style.cursor = on ? 'crosshair' : ''; this.hooks.selected(); }
  /** Takes an area (null: none) in place of the words. */
  choose(area) { this.area = area; if (area) this.sel = null; this.overlay(); this.hooks.selected(); }
  /** The sides of the area near a place: 'l', 'r', 't', 'b' together; 'in' within it. */
  side(p) {
    const a = this.area; if (!a || a.page !== p.page) return '';
    const [x, y] = [p.x / 100, p.y / 100]; const [l, t, r, b] = a.box; const n = 6 / (this.k * 100);
    if (x < l - n || x > r + n || y < t - n || y > b + n) return '';
    return `${Math.abs(x - l) < n ? 'l' : Math.abs(x - r) < n ? 'r' : ''}${Math.abs(y - t) < n ? 't' : Math.abs(y - b) < n ? 'b' : ''}` || 'in';
  }
  pointer(e) {
    const p = this.pointAt(e.clientX, e.clientY); if (!p) return;
    const s = this.side(p);
    this.el.style.cursor = s && s !== 'in' ? { l: 'ew-resize', r: 'ew-resize', t: 'ns-resize', b: 'ns-resize', lt: 'nwse-resize', rb: 'nwse-resize', rt: 'nesw-resize', lb: 'nesw-resize' }[s] : this.areaMode || e.altKey ? 'crosshair' : p.off < 1 && this.linkAt(p) || this.pictureAt(p) ? 'pointer' : '';
  }
  /** Draws a new area, or moves the sides of the one there is. */
  dragArea(from, sides = '') {
    const [w, h] = [this.sizes[from.page][0] / 100, this.sizes[from.page][1] / 100];
    const start = sides ? [...this.area.box] : [from.x / 100, from.y / 100, from.x / 100, from.y / 100];
    const a = this.at[from.page];
    const move = (e) => {
      const r = this.stack.getBoundingClientRect();
      const x = Math.min(w, Math.max(0, (e.clientX - r.left - a.x) / this.k / 100)); const y = Math.min(h, Math.max(0, (e.clientY - r.top - a.y) / this.k / 100));
      const b = [...start];
      if (sides) { if (sides.includes('l')) b[0] = x; if (sides.includes('r')) b[2] = x; if (sides.includes('t')) b[1] = y; if (sides.includes('b')) b[3] = y; } else { b[2] = x; b[3] = y; }
      this.area = { page: from.page, box: [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])] };
      this.sel = null; this.overlay();
    };
    const up = () => {
      removeEventListener('mousemove', move, true); removeEventListener('mouseup', up, true);
      const b = this.area?.box;
      this.choose(b && b[2] - b[0] > 2 && b[3] - b[1] > 2 ? this.area : null);
      if (this.area) this.hooks.chosen?.();
    };
    if (!sides) this.area = null;
    addEventListener('mousemove', move, true); addEventListener('mouseup', up, true);
  }
  /** The area as a picture: a canvas with `dpi` dots to the inch. */
  async crop(dpi = 300) {
    const { page, box: [l, t, r, b] } = this.area;
    const scale = Math.min(dpi / 72, 12);
    const img = await createImageBitmap(new Blob([bytesOf('pdf_page', { pdf: this.id, page, scale })], { type: 'image/png' }));
    // A large page may have been drawn smaller than asked.
    const k = img.width / (this.sizes[page][0] / 100);
    const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round((r - l) * k)), height: Math.max(1, Math.round((b - t) * k)) });
    c.getContext('2d').drawImage(img, -Math.round(l * k), -Math.round(t * k));
    img.close();
    return c;
  }
  press(event) {
    if (event.button !== 0) return;
    const r = this.el.getBoundingClientRect();
    if (event.clientX > r.left + this.el.clientWidth || event.clientY > r.top + this.el.clientHeight) return;
    event.preventDefault(); this.focus();
    const p = this.pointAt(event.clientX, event.clientY);
    if (!p) return;
    if ((event.ctrlKey || event.metaKey || event.detail === 2) && this.hooks.source && p.off < 1) { this.sel = null; this.overlay(); this.hooks.source(p.page, p.x / 100, p.y / 100); return; }
    const side = this.side(p);
    if (side && side !== 'in') { this.dragArea(p, side); return; }
    if (this.areaMode || event.altKey) { this.dragArea(p); return; }
    const picture = event.detail === 1 && !event.shiftKey ? this.pictureAt(p) : null;
    if (picture) { this.choose(picture); this.hooks.chosen?.(); return; }
    if (this.area) this.choose(null);
    const link = event.detail === 1 && !event.shiftKey && p.off < 1 ? this.linkAt(p) : null; const from = this.near(p);
    if (event.detail === 3) { this.sel = [[from[0], from[1], 0], [from[0], from[1], Infinity]]; this.overlay(); this.hooks.selected(); return; }
    if (event.detail === 2) {
      const t = [...(this.rows(from[0])[from[1]]?.text ?? '')]; let [a, b] = [from[2], from[2]];
      while (a > 0 && /[\p{L}\p{N}]/u.test(t[a - 1])) a -= 1;
      while (b < t.length && /[\p{L}\p{N}]/u.test(t[b])) b += 1;
      this.sel = [[from[0], from[1], a], [from[0], from[1], b]]; this.overlay(); this.hooks.selected(); return;
    }
    this.sel = null; this.overlay();
    const move = (e) => { const q = this.pointAt(e.clientX, e.clientY); if (q) { this.sel = [from, this.near(q)]; this.overlay(); } };
    const up = () => { removeEventListener('mousemove', move, true); removeEventListener('mouseup', up, true); if (link && !this.span()) { if (link.url) this.hooks.openLink?.(link.url); else { const [, y] = this.spot(link.page, 0, (link.y ?? 0) * 100); this.el.scrollTop = y - 30; this.update(); } } this.hooks.selected(); };
    addEventListener('mousemove', move, true); addEventListener('mouseup', up, true);
  }
  /** The selection from its start to its end. */
  span() {
    if (!this.sel) return null;
    const [a, b] = this.sel; const order = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    return order === 0 ? null : order < 0 ? [a, b] : [b, a];
  }
  hasSelection() { return Boolean(this.area || this.span()); }
  selectAll() { this.area = null; const n = this.sizes.length - 1; const rows = this.rows(n); this.sel = [[0, 0, 0], [n, Math.max(0, rows.length - 1), Infinity]]; this.overlay(); }
  /** fn(page, row, from letter, to letter) for each piece of the selection. */
  pieces(fn, pages = null) {
    const s = this.span(); if (!s) return;
    const [a, b] = s;
    for (let i = a[0]; i <= b[0]; i += 1) if (!pages || pages(i)) this.rows(i).forEach((r, n) => { if ((i === a[0] && n < a[1]) || (i === b[0] && n > b[1])) return; fn(i, r, i === a[0] && n === a[1] ? a[2] : 0, i === b[0] && n === b[1] ? Math.min(b[2], r.at.length) : r.at.length); });
  }
  selected() { const out = []; this.pieces((_, r, x, y) => out.push([...r.text].slice(x, y).join(''))); return out.join('\n'); }
  box(i, r, x, y) { const edge = (n) => r.at[n] ?? r.x + r.w; const [px, py] = this.spot(i, edge(x) * 100, (r.y - r.size * 0.85) * 100); const [qx, qy] = this.spot(i, edge(y) * 100, (r.y + r.size * 0.25) * 100); return [px, py, qx, qy]; }
  overlay() {
    if (!this.at.length) return;
    this.marks.setAttribute('width', this.stack.style.width); this.marks.setAttribute('height', this.stack.style.height);
    let html = '';
    const put = ([a, b, c, d], cls) => { html += `<rect x="${a}" y="${b}" width="${Math.max(1, c - a)}" height="${d - b}" class="${cls}"/>`; };
    const [from, to] = this.range();
    this.found.forEach((f, n) => { if (f.page >= from - 1 && f.page <= to + 1) { const [fx, fy, fw, fh] = f.box; const [a, b] = this.spot(f.page, fx * 100, fy * 100); const [c, d] = this.spot(f.page, (fx + fw) * 100, (fy + fh) * 100); put([a, b, c, d], n === this.foundAt ? 'found now' : 'found'); } });
    for (const s of this.spots) { const [x, y, w, h] = s.box; put([...this.spot(s.page, x * 100 - 150, y * 100 - 100), ...this.spot(s.page, (x + w) * 100 + 150, (y + h) * 100 + 100)], 'spot'); }
    this.pieces((i, r, x, y) => put(this.box(i, r, x, y), 'picked'), (i) => i >= from - 1 && i <= to + 1);
    if (this.area) {
      const { page, box: [l, t, r, b] } = this.area;
      const [x0, y0] = this.spot(page, l * 100, t * 100); const [x1, y1] = this.spot(page, r * 100, b * 100);
      put([x0, y0, x1, y1], 'area');
      for (const [x, y] of [[x0, y0], [(x0 + x1) / 2, y0], [x1, y0], [x1, (y0 + y1) / 2], [x1, y1], [(x0 + x1) / 2, y1], [x0, y1], [x0, (y0 + y1) / 2]]) put([x - 3.5, y - 3.5, x + 3.5, y + 3.5], 'knob');
    }
    this.marks.innerHTML = html;
  }
  update() { super.update(); if (this.marks && (this.found.length || this.sel || this.area || this.spots.length)) this.overlay(); }
  find(text) { this.found = text ? call('pdf_find', { pdf: this.id, text }) : []; this.foundAt = -1; this.overlay(); return this.found; }
  showFound(n) { if (!this.found.length) return; this.foundAt = (n + this.found.length) % this.found.length; const f = this.found[this.foundAt]; const [x, y] = this.spot(f.page, f.box[0] * 100, f.box[1] * 100); this.reveal(x, y, 60, 30, 120); this.overlay(); }
  async clipboard(kind, data) { if (kind !== 'copy') return; if (this.area) { this.hooks.copyArea?.(); return; } const text = this.selected(); if (!text) return; if (data) data.setData('text/plain', text); else await (await import('./platform/native.js')).clipboardWrite(text, ''); }
  text() { return call('pdf_text', { pdf: this.id }); }
}
