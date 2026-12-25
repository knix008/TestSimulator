// Drawings on a canvas: plans that can be edited, sections and elevations to look at.
import { bytes } from './engine.js';
import { L } from './i18n.js';

const HATCH = { concrete: '#8f949c', brick: '#b8705a', wood: '#c39a68', stone: '#a59f92', white: '#a3a7ad', board: '#b9bdc4', block: '#9b9ea3', glass: '#8fc4d8', steel: '#6f7780' };
/** How far a third point stands beside the line a–b, to the left. */
export const bulge = (a, b, p) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l; };
/** Points on the arc from a to b that stands `h` beside its middle. */
export function arc(a, b, h, n = 24) {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (Math.abs(h) < 1 || l < 1) return [a, b];
  const [u, m] = [[(b[0] - a[0]) / l, (b[1] - a[1]) / l], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]];
  const r = (l * l / 4 + h * h) / (2 * h);
  const c = [m[0] - u[1] * (h - r), m[1] + u[0] * (h - r)];
  const a0 = Math.atan2(a[1] - c[1], a[0] - c[0]);
  const sweep = -4 * Math.atan2(2 * h, l);
  return Array.from({ length: n + 1 }, (_, i) => [c[0] + Math.abs(r) * Math.cos(a0 + sweep * i / n), c[1] + Math.abs(r) * Math.sin(a0 + sweep * i / n)]);
}
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** How wide the rulers are, and the lengths of a foot and a metre. */
const RULER = 22;
const UNITS = { mm: 1, m: 1000, ft: 304.8 };

export class Drawing {
  /** hooks: click(p, event, id), move(p), pick(id, add), menu(id, event), drag(ids, by), done(), selected() → Set, tool() */
  constructor(host, hooks) {
    this.hooks = hooks;
    this.canvas = document.createElement('canvas');
    this.canvas.tabIndex = 0;
    host.append(this.canvas);
    this.host = host;
    this.shapes = [];
    this.scale = 0.04;
    this.origin = [0, 0];
    this.draft = [];
    this.notes = [];
    this.tones = null;
    // How it is drawn and how points are met: set by the settings.
    this.o = { step: 100, reach: 11, ends: true, straight: true, grid: true, rulers: true, scaleBar: true, scaleAt: null, unit: 'mm', lengths: true, wheel: 1, weight: 1, text: 1 };
    this.pointer = null;
    /** Where the mouse is on the canvas, shown in red on the rulers. */
    this.mouse = null;
    this.wire();
    new ResizeObserver(() => { this.draw(); if (this.unfitted || (this.fitted && this.fitted[0] === this.scale && this.fitted[1] === this.origin)) this.fit(); }).observe(host);
  }

  toScreen([x, y]) { return [this.canvas.clientWidth / 2 + (x - this.origin[0]) * this.scale, this.canvas.clientHeight / 2 - (y - this.origin[1]) * this.scale]; }
  toWorld(e) {
    const r = this.canvas.getBoundingClientRect();
    return [this.origin[0] + (e.clientX - r.left - r.width / 2) / this.scale, this.origin[1] - (e.clientY - r.top - r.height / 2) / this.scale];
  }

  show(shapes, editable = true) {
    this.shapes = shapes;
    this.editable = editable;
    this.corners = shapes.filter((s) => s.kind === 'cut' || s.kind === 'axis').flatMap((s) => (s.kind === 'cut' && s.pts.length === 4 ? [s.pts[0], s.pts[1], s.pts[2], s.pts[3]] : s.pts));
    this.draw();
  }

  fit() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    this.unfitted = !w || !h;
    if (this.unfitted) return;
    let list = this.shapes.filter((s) => !['site', 'terrain', 'lot'].includes(s.cat) && (s.kind !== 'axis' || s.cat === 'level')).flatMap((s) => s.pts);
    if (!list.length) list = [[-6000, -5000], [16000, 13000]];
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of list) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    this.origin = [(x0 + x1) / 2, (y0 + y1) / 2];
    // Heights are written to the left of a view from the side.
    const side = this.shapes.some((s) => s.cat === 'level') ? 200 : 70;
    this.scale = Math.min((w - side) / Math.max(x1 - x0, 1000), (h - 70) / Math.max(y1 - y0, 1000));
    // Nobody has zoomed or panned yet: a new size of the window fits it again.
    this.fitted = [this.scale, this.origin];
    this.draw();
  }

  /** The point meant by the pointer: a corner, a straight line from the last point, or the 100 mm grid. */
  snap(p, e) {
    if (e?.altKey) return p;
    const reach = this.o.reach / this.scale;
    let best = null;
    for (const c of [...this.draft, ...((this.o.ends && this.ends) || [])]) if (near(c, p) < reach && (!best || near(c, p) < near(best, p))) best = c;
    if (best) return [...best];
    const q = p.map((v) => Math.round(v / this.o.step) * this.o.step);
    const from = this.draft.at(-1);
    if (from) {
      const d = [p[0] - from[0], p[1] - from[1]];
      if (e?.shiftKey || (this.o.straight && (Math.abs(d[0]) < Math.abs(d[1]) * 0.06 || Math.abs(d[1]) < Math.abs(d[0]) * 0.06))) q[Math.abs(d[0]) < Math.abs(d[1]) ? 0 : 1] = from[Math.abs(d[0]) < Math.abs(d[1]) ? 0 : 1];
    }
    return q;
  }

  /** What lies under a point: the smallest thing wins, lines within a few pixels. */
  at(p, skip = []) {
    const reach = 7 / this.scale;
    let found = null;
    for (const s of this.shapes) {
      if (s.kind === 'axis' || s.kind === 'under' || s.kind === 'points' || skip.includes(s.cat)) continue;
      const n = s.pts.length;
      // Words are met around the point where they stand.
      let hit = n === 1 && s.text && near(s.pts[0], p) < reach * 2.5;
      for (let i = 0; i < (s.closed ? n : n - 1) && !hit; i++) {
        const [a, b] = [s.pts[i], s.pts[(i + 1) % n]];
        const l = near(a, b) ** 2;
        const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l)) : 0;
        hit = near([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], p) < reach;
      }
      let area = 0;
      if (s.closed) {
        let inside = false;
        for (let i = 0, j = n - 1; i < n; j = i++) {
          const [a, b] = [s.pts[i], s.pts[j]];
          area += b[0] * a[1] - a[0] * b[1];
          if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
        }
        area = Math.abs(area / 2);
        hit ||= inside;
      }
      // A door or window is met anywhere in its opening.
      if (!hit && (s.cat === 'door' || s.cat === 'window') && n > 1) {
        const [xs, ys] = [s.pts.map((q) => q[0]), s.pts.map((q) => q[1])];
        hit = p[0] > Math.min(...xs) - reach && p[0] < Math.max(...xs) + reach && p[1] > Math.min(...ys) - reach && p[1] < Math.max(...ys) + reach;
      }
      const size = area + ({ image: 2e15, site: 1e15, terrain: 1e15, lot: 5e14, floor: 1e14, roof: 5e13, joists: 4e13, shaft: 3e13, area: 2e12, room: 1e12, load: -5e11, note: -1e12 }[s.cat] ?? 0);
      if (hit && (!found || size <= found.size)) found = { id: s.id, cat: s.cat, size };
    }
    return found;
  }

  wire() {
    const c = this.canvas;
    let press = null;
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = this.toWorld(e);
      const k = Math.min(Math.max(this.scale * Math.exp(-e.deltaY * 0.0015 * this.o.wheel), 0.0005), 2) / this.scale;
      this.scale *= k;
      this.origin = [p[0] - (p[0] - this.origin[0]) / k, p[1] - (p[1] - this.origin[1]) / k];
      this.draw();
    }, { passive: false });
    c.addEventListener('pointerdown', (e) => {
      c.focus();
      if (this.o.rulers && (e.offsetX < RULER || e.offsetY < RULER) && e.isTrusted) return;
      c.setPointerCapture(e.pointerId);
      const bar = e.button === 0 && this.onBar(e);
      if (bar) { press = { bar: [e.clientX - bar[0], e.clientY - bar[1]] }; return; }
      const p = this.toWorld(e);
      const hit = this.at(p);
      press = { x: e.clientX, y: e.clientY, p, hit, button: e.button, origin: [...this.origin], moving: (this.editable || (this.sketch && hit?.cat === 'note')) && e.button === 0 && !this.hooks.tool() && hit && this.hooks.selected().has(hit.id) };
    });
    c.addEventListener('pointermove', (e) => {
      const p = this.toWorld(e);
      if (press?.bar) {
        const [w, h] = [c.clientWidth, c.clientHeight];
        const [bw, bh] = this.bar.slice(2);
        const least = this.o.rulers ? RULER : 0;
        // Kept as a share of what is free, so that it stays in the picture when the window changes.
        const share = (v, from, room) => Math.min(1, Math.max(0, (v - from) / Math.max(1, room)));
        this.o.scaleAt = [share(e.clientX - press.bar[0], least, w - bw - least), share(e.clientY - press.bar[1], least, h - bh - least)];
        this.draw();
        return;
      }
      c.style.cursor = this.onBar(e) ? 'move' : '';
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4) press.dragged = true;
      if (press?.dragged && press.moving) {
        const q = this.snap(p, e); const from = this.snap(press.p, {});
        this.ghost = [q[0] - from[0], q[1] - from[1]];
      } else if (press?.dragged && (press.button !== 0 || !this.hooks.tool())) {
        this.origin = [press.origin[0] - (e.clientX - press.x) / this.scale, press.origin[1] + (e.clientY - press.y) / this.scale];
      }
      const r = c.getBoundingClientRect();
      this.mouse = [e.clientX - r.left, e.clientY - r.top];
      this.pointer = this.snap(p, e);
      this.hooks.move(this.pointer);
      this.draw();
    });
    c.addEventListener('pointerup', (e) => {
      const was = press;
      press = null;
      if (!was) return;
      if (was.bar) { this.hooks.scaled?.(this.o.scaleAt); return; }
      if (this.ghost) {
        const by = this.ghost;
        this.ghost = null;
        if (by[0] || by[1]) this.hooks.drag([...this.hooks.selected()], by);
        this.draw();
        return;
      }
      if (was.dragged && (was.button !== 0 || !this.hooks.tool())) return;
      if (was.button === 2) { this.hooks.menu(was.hit?.id ?? 0, e); return; }
      if (was.button !== 0) return;
      if (this.hooks.tool() && (this.editable || this.sketch)) this.hooks.click(this.snap(this.toWorld(e), e), e, was.hit, this.toWorld(e));
      else this.hooks.pick(was.hit?.id ?? 0, e.shiftKey || e.ctrlKey);
    });
    c.addEventListener('dblclick', () => this.hooks.done());
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerleave', () => { this.pointer = this.mouse = null; this.draw(); });
  }

  draw() {
    if (this.waiting) return;
    this.waiting = true;
    requestAnimationFrame(() => { this.waiting = false; this.paint(); });
  }

  /** The large square of the grid and the numbered step of the rulers: 5 or 10, 50, 100 … of the unit. */
  step() {
    const unit = UNITS[this.o.unit] ?? 1;
    for (let n = -3; ; n++) for (const s of [5, 10]) { const step = s * 10 ** n * unit; if (step * this.scale >= 50) return step; }
  }

  /** Rulers at the top and at the left, with the place of the mouse in red. */
  rulers(g, w, h, ink) {
    const unit = UNITS[this.o.unit] ?? 1;
    const step = this.step();
    const small = step / 5;
    // A number every so many large squares, so that there is air between them.
    const every = 5 * [1, 2, 4, 5, 10].find((n) => n * step * this.scale >= 130 || n === 10);
    const word = (v) => String(Math.round((v / unit) * 1000) / 1000);
    const band = (length, zero, turn) => {
      g.save();
      // The left ruler is the upper one turned upright: its numbers read from the right.
      if (turn) { g.translate(0, length); g.rotate(-Math.PI / 2); }
      g.fillStyle = ink.band; g.fillRect(0, 0, length, RULER);
      g.beginPath(); g.moveTo(0, RULER - 0.5); g.lineTo(length, RULER - 0.5);
      const first = Math.ceil((-zero / this.scale) / small);
      g.fillStyle = ink.soft; g.font = `10px ${ink.font}`; g.textAlign = 'left'; g.textBaseline = 'top';
      for (let i = first; ; i++) {
        const x = zero + i * small * this.scale;
        if (x > length) break;
        const large = i % 5 === 0;
        const named = i % every === 0;
        g.moveTo(Math.round(x) + 0.5, named ? 4 : large ? RULER - 9 : RULER - 5); g.lineTo(Math.round(x) + 0.5, RULER);
        if (named) g.fillText(word(i * small), Math.round(x) + 4, 3);
      }
      g.globalAlpha = 0.6; g.strokeStyle = ink.soft; g.lineWidth = 1; g.stroke(); g.globalAlpha = 1;
      const at = this.mouse && (turn ? length - this.mouse[1] : this.mouse[0]);
      if (at !== null && at >= 0) {
        g.strokeStyle = g.fillStyle = '#e0261b'; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(at, 0); g.lineTo(at, RULER); g.stroke();
        g.beginPath(); g.moveTo(at - 5, RULER - 7); g.lineTo(at + 5, RULER - 7); g.lineTo(at, RULER); g.closePath(); g.fill();
      }
      g.restore();
    };
    g.setLineDash([]);
    const [x0, y0] = this.toScreen([0, 0]);
    band(w, x0, false);
    band(h, h - y0, true);
    g.fillStyle = ink.band; g.fillRect(0, 0, RULER, RULER);
    g.fillStyle = ink.soft; g.font = `9px ${ink.font}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(this.o.unit, RULER / 2, RULER / 2);
  }

  /** The corner of the scale bar if the pointer is on it. With a tool in hand one draws through it. */
  onBar(e) {
    if (!this.o.scaleBar || !this.bar || this.hooks.tool()) return null;
    const r = this.canvas.getBoundingClientRect();
    const [x, y, w, h] = this.bar;
    const [a, b] = [e.clientX - r.left, e.clientY - r.top];
    return a >= x && a <= x + w && b >= y && b <= y + h ? [x, y] : null;
  }

  /** The scale: how much smaller than life the drawing is on the screen, and a bar of a round length. */
  scaleBar(g, w, h, ink) {
    const foot = this.o.unit === 'ft' || this.o.unit === 'in';
    const long = foot ? UNITS.ft : 1000;
    let size = 0;
    for (let n = -3; !size; n++) for (const s of [1, 2, 5]) if (!size && s * 10 ** n * long * this.scale >= 90) size = s * 10 ** n;
    const px = size * long * this.scale;
    const word = (v) => { const u = foot ? 'ft' : size < 1 ? 'mm' : 'm'; return `${Math.round((u === 'mm' ? v * 1000 : v) * 1000) / 1000}${v === size ? ` ${u}` : ''}`; };
    const [bw, bh] = [px + 52, 46];
    const least = this.o.rulers ? RULER : 0;
    const [u, v] = this.o.scaleAt ?? [0.02, 0.98];
    const [x, y] = [Math.round(least + (w - bw - least) * u), Math.round(least + (h - bh - least) * v)];
    this.bar = [x, y, bw, bh];
    // A pixel of a page is 1/96 inch.
    const ratio = 96 / 25.4 / this.scale;
    const round = 10 ** Math.max(0, Math.floor(Math.log10(ratio)) - 1);
    g.save();
    g.setLineDash([]);
    g.globalAlpha = 0.9; g.fillStyle = ink.band; g.strokeStyle = ink.line; g.lineWidth = 1;
    g.beginPath(); g.roundRect(x + 0.5, y + 0.5, bw - 1, bh - 1, 6); g.fill(); g.stroke();
    g.globalAlpha = 1; g.fillStyle = ink.text; g.strokeStyle = ink.text;
    g.font = `600 11px ${ink.font}`; g.textAlign = 'center'; g.textBaseline = 'top';
    g.fillText(`${ink.name} 1:${(Math.round(ratio / round) * round).toLocaleString('en')}`, x + bw / 2, y + 5);
    const [bx, by] = [x + 18, y + 20];
    for (let i = 0; i < 4; i++) { if (i % 2 === 0) g.fillRect(bx + (px / 4) * i, by, px / 4, 6); }
    g.strokeRect(bx, by, px, 6);
    g.font = `10px ${ink.font}`;
    for (const k of [0, 0.5, 1]) g.fillText(word(size * k), bx + px * k, y + 30);
    g.restore();
  }

  paint() {
    const c = this.canvas;
    const [w, h, r] = [this.host.clientWidth, this.host.clientHeight, devicePixelRatio];
    if (!w || !h) return;
    if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
    const g = c.getContext('2d');
    const css = getComputedStyle(document.documentElement);
    const color = (n) => css.getPropertyValue(n).trim();
    g.setTransform(r, 0, 0, r, 0, 0);
    this.render(g, w, h, { paper: color('--chart'), line: color('--text'), soft: color('--muted'), grid: color('--grid-alt'), accent: color('--accent'), font: getComputedStyle(document.body).fontFamily }, true);
    if (this.o.scaleBar) this.scaleBar(g, w, h, { text: color('--text'), line: color('--border'), band: color('--panel'), font: getComputedStyle(document.body).fontFamily, name: L('축척', 'Scale') });
    if (this.o.rulers) this.rulers(g, w, h, { soft: color('--text'), band: color('--panel'), font: getComputedStyle(document.body).fontFamily });
  }

  render(g, w, h, ink, live) {
    g.fillStyle = ink.paper;
    g.fillRect(0, 0, w, h);
    const k = this.scale;
    const [W, T] = [this.o.weight, this.o.text];
    if (live && this.o.grid) {
      // Every large square holds 5 × 5 small ones; a small one is never under 10 pixels.
      const small = this.step() / 5;
      g.lineWidth = 1;
      const lines = (step, large) => {
      g.beginPath();
      for (let x = Math.ceil((this.origin[0] - w / 2 / k) / step) * step; x < this.origin[0] + w / 2 / k; x += step) { if (!large && Math.round(x / step) % 5 === 0) continue; const s = Math.round(this.toScreen([x, 0])[0]) + 0.5; g.moveTo(s, 0); g.lineTo(s, h); }
      for (let y = Math.ceil((this.origin[1] - h / 2 / k) / step) * step; y < this.origin[1] + h / 2 / k; y += step) { if (!large && Math.round(y / step) % 5 === 0) continue; const s = Math.round(this.toScreen([0, y])[1]) + 0.5; g.moveTo(0, s); g.lineTo(w, s); }
      g.stroke();
      };
      g.strokeStyle = ink.grid;
      lines(small, false);
      g.globalAlpha = 0.34;
      g.strokeStyle = ink.soft;
      lines(small * 5, true);
      g.globalAlpha = 1;
    }
    const chosen = live ? this.hooks.selected() : new Set();
    const trace = (pts, closed) => { g.beginPath(); pts.forEach((p, i) => { const [x, y] = this.toScreen(p); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); if (closed) g.closePath(); };
    const labels = [];
    // Cut walls of one kind run into each other: all their outlines first, all their fillings above.
    const joined = (s) => s.kind === 'cut' && s.closed && s.cat === 'wall' && !s.color && !chosen.has(s.id);
    let walls = this.shapes.filter(joined);
    for (const s of this.shapes) {
      if (s.kind === 'image') { this.picture(g, s); if (chosen.has(s.id)) { trace(s.pts, true); g.setLineDash([]); g.strokeStyle = ink.accent; g.lineWidth = 2; g.stroke(); } continue; }
      if (s.kind === 'points') { g.fillStyle = s.color; for (const q of s.pts) { const [x, y] = this.toScreen(q); if (x > 0 && y > 0 && x < w && y < h) g.fillRect(x, y, 1.4, 1.4); } continue; }
      if (joined(s)) {
        g.setLineDash([]); g.strokeStyle = ink.line; g.lineWidth = 1.2 + 1.8 * W; g.lineJoin = 'round';
        for (const w of walls) { trace(w.pts, true); g.stroke(); }
        for (const w of walls) { trace(w.pts, true); g.fillStyle = g.strokeStyle = HATCH[w.fill] ?? '#9aa0a8'; g.lineWidth = 0.6; g.fill(); g.stroke(); }
        walls = [];
        if (s.text) labels.push(s);
        continue;
      }
      const on = chosen.has(s.id);
      const pts = on && this.ghost ? s.pts.map((p) => [p[0] + this.ghost[0], p[1] + this.ghost[1]]) : s.pts;
      if (pts.length > 1) trace(pts, s.closed); else g.beginPath();
      g.setLineDash(s.kind === 'hidden' ? [6, 4] : s.kind === 'axis' ? [14, 4, 3, 4] : s.kind === 'match' ? [22, 5, 5, 5] : s.kind === 'lot' ? [16, 4, 3, 4, 3, 4] : []);
      g.strokeStyle = on ? ink.accent : s.kind === 'cut' ? s.color || ink.line : s.color ? s.color : s.kind === 'axis' ? '#c0603a' : s.kind === 'match' ? ink.line : s.kind === 'cloud' ? '#c03030' : ['dim', 'ext', 'leader'].includes(s.kind) ? '#3a78b8' : ink.soft;
      g.lineWidth = W * (on ? 2.2 : s.kind === 'mask' ? 0 : s.kind === 'match' ? 2.4 : s.kind === 'cut' ? 1.6 : s.kind === 'lot' || s.kind === 'area' ? 1.8 : s.kind === 'under' ? 0.7 : s.kind === 'cloud' ? 1.8 : s.kind === 'layer' ? 0.5 : 0.8);
      if (s.kind === 'mask') { g.fillStyle = ink.paper; g.fill(); if (on) g.stroke(); continue; }
      if (s.kind === 'ink') { g.fillStyle = on ? ink.accent : s.color || ink.line; g.fill(); }
      if (s.kind === 'cut' && s.closed) { g.globalAlpha = s.color ? 0.45 : 1; g.fillStyle = s.color || (HATCH[s.fill] ?? '#9aa0a8'); g.fill(); g.globalAlpha = 1; }
      if (s.kind === 'swatch') { g.fillStyle = s.color; g.fill(); }
      if (s.kind === 'area') { g.globalAlpha = 0.08; g.fillStyle = s.color || ink.accent; g.fill(); g.globalAlpha = 1; }
      if (s.kind === 'region') this.hatch(g, pts, s.color || ink.soft);
      if (s.cat === 'site') { g.globalAlpha = 0.18; g.fillStyle = { grass: '#6fa04e', paving: '#b7a98f', asphalt: '#565b61', water: '#4f94b8' }[s.fill] ?? '#999'; g.fill(); g.globalAlpha = 1; }
      if (s.kind === 'room' && this.tones?.has(s.id)) { g.globalAlpha = 0.55; g.fillStyle = this.tones.get(s.id); g.fill(); g.globalAlpha = 1; }
      if (s.kind === 'room') { if (on) { g.globalAlpha = 0.15; g.fillStyle = ink.accent; g.fill(); g.globalAlpha = 1; } } else g.stroke();
      if (s.text) labels.push(s);
    }
    g.setLineDash([]);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const heights = [];
    for (const s of labels) {
      if (s.cat === 'grid') {
        const [x, y] = this.toScreen(s.pts[0]);
        g.fillStyle = ink.paper; g.strokeStyle = '#c0603a'; g.lineWidth = 1.2;
        g.beginPath(); g.arc(x, y + 12, 12, 0, 7); g.fill(); g.stroke();
        g.fillStyle = '#c0603a'; g.font = `600 ${10 * T}px ${ink.font}`; g.fillText(s.text, x, y + 12.5);
        continue;
      }
      if (s.cat === 'level') { const [x, y] = this.toScreen(s.pts[0]); if (heights.some((h) => Math.abs(h - y) < 12)) continue; heights.push(y); g.fillStyle = '#c0603a'; g.font = `600 ${11 * T}px ${ink.font}`; g.textAlign = 'right'; g.fillText(`${s.text}  ${s.pts[0][1] >= 0 ? '+' : ''}${(s.pts[0][1] / 1000).toFixed(2)}`, x - 6, y); g.textAlign = 'center'; continue; }
      if (s.kind === 'dim') {
        const [a, b] = [this.toScreen(s.pts[0]), this.toScreen(s.pts[1])];
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 16) continue;
        let turn = Math.atan2(b[1] - a[1], b[0] - a[0]);
        if (turn > Math.PI / 2 + 0.01 || turn <= -Math.PI / 2 + 0.01) turn += Math.PI;
        g.strokeStyle = g.fillStyle = chosen.has(s.id) ? ink.accent : '#3a78b8'; g.lineWidth = 1.4;
        for (const [x, y] of [a, b]) { g.beginPath(); g.moveTo(x - 4, y + 4); g.lineTo(x + 4, y - 4); g.stroke(); }
        g.save(); g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); g.rotate(turn); g.font = `500 ${11 * T}px ${ink.font}`; g.textBaseline = 'bottom'; g.lineWidth = 3; g.strokeStyle = ink.paper; g.strokeText(s.text, 0, -2); g.fillText(s.text, 0, -2); g.restore();
        continue;
      }
      if (s.kind === 'words') { const [x, y] = this.toScreen(s.pts[0]); g.font = `500 ${Math.max(8, Math.min(14, 300 * k)) * T}px ${ink.font}`; g.textAlign = 'left'; g.fillStyle = ink.line; g.fillText(this.word?.(s.text) ?? s.text, x, y); g.textAlign = 'center'; continue; }
      if (s.kind === 'tag' || s.kind === 'text') {
        const [x, y] = this.toScreen(s.pts[0]);
        const rows = (s.cat === 'load' ? this.word?.(s.text) ?? s.text : s.text).split('\n').filter(Boolean);
        g.font = `500 ${11 * T}px ${ink.font}`;
        const wide = Math.max(...rows.map((t) => g.measureText(t).width), 8);
        const color = chosen.has(s.id) ? ink.accent : s.color || ink.line;
        if (s.kind === 'tag') { g.fillStyle = ink.paper; g.strokeStyle = color; g.lineWidth = 1; g.beginPath(); g.roundRect(x - wide / 2 - 6, y - rows.length * 7 * T - 2, wide + 12, rows.length * 14 * T + 4, 5); g.fill(); g.stroke(); } else { g.lineWidth = 3; g.strokeStyle = ink.paper; rows.forEach((t, i) => g.strokeText(t, x, y + (i - (rows.length - 1) / 2) * 14 * T)); }
        g.fillStyle = color;
        rows.forEach((t, i) => g.fillText(t, x, y + (i - (rows.length - 1) / 2) * 14 * T));
        continue;
      }
      const xs = s.pts.map((p) => p[0]); const ys = s.pts.map((p) => p[1]);
      const room = (Math.max(...xs) - Math.min(...xs)) * k;
      if (room < 46) continue;
      const [x, y] = this.toScreen([(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]);
      const size = Math.min(12, Math.max(8, room / 9)) * T;
      const rows = s.text.split('\n');
      rows.forEach((t, i) => { g.font = `${i ? 400 : 600} ${size}px ${ink.font}`; g.lineWidth = 3; g.strokeStyle = ink.paper; g.fillStyle = ink.line; const at = y + (i - (rows.length - 1) / 2) * (size + 3); g.strokeText(t, x, at); g.fillText(t, x, at); });
    }
    // Ways out: along the way a line, a dot where it starts.
    for (const v of this.ways ?? []) { trace(v.path, false); g.strokeStyle = g.fillStyle = v.over ? '#d2463c' : '#2f8f4a'; g.lineWidth = 2; g.lineJoin = 'round'; g.stroke(); const [x, y] = this.toScreen(v.path[0]); g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); }
    // What the others have chosen.
    for (const o of this.others ?? []) {
      const mine = this.shapes.filter((s) => o.ids.has(s.id) && s.pts.length > 1);
      g.strokeStyle = g.fillStyle = o.color; g.lineWidth = 2;
      for (const s of mine) { trace(s.pts, s.closed); g.stroke(); }
      if (mine.length) { const [x, y] = this.toScreen(mine[0].pts[0]); g.font = `600 11px ${ink.font}`; const t = g.measureText(o.name).width + 10; g.fillRect(x, y - 18, t, 16); g.fillStyle = '#fff'; g.fillText(o.name, x + t / 2, y - 9.5); }
    }
    for (const n of this.notes) this.measure(g, n[0], n[1], ink);
    if (!live) return;
    if (this.draft.length || (this.hooks.tool() && this.pointer)) {
      const pts = this.pointer ? [...this.draft, this.pointer] : this.draft;
      g.strokeStyle = ink.accent; g.fillStyle = ink.accent; g.lineWidth = 2;
      if (this.arc && this.draft.length === 2 && this.pointer) { trace(arc(this.draft[0], this.draft[1], bulge(...this.draft, this.pointer)), false); g.stroke(); }
      else if (this.rect && this.draft.length && this.pointer) { const [a, b] = [this.draft[0], this.pointer]; trace([a, [b[0], a[1]], b, [a[0], b[1]]], true); g.stroke(); this.measure(g, a, [b[0], a[1]], ink); this.measure(g, [b[0], a[1]], b, ink); }
      else if (pts.length > 1) { trace(pts, false); g.stroke(); this.measure(g, pts.at(-2), pts.at(-1), ink); }
      for (const p of pts) { const [x, y] = this.toScreen(p); g.fillRect(x - 3, y - 3, 6, 6); }
      if (this.pointer) for (const h of this.ghosts ?? []) { trace(h.pts.map((q) => [q[0] + this.pointer[0], q[1] + this.pointer[1]]), h.closed); g.lineWidth = 1.2; g.stroke(); }
    }
  }

  /** A picture that lies under the drawing. */
  picture(g, s) {
    this.pictures ??= new Map();
    let i = this.pictures.get(s.text);
    if (!i) { i = new Image(); i.onload = () => this.draw(); i.src = s.text; this.pictures.set(s.text, i); }
    if (!i.complete || !i.naturalWidth) return;
    const [d, c, o] = [this.toScreen(s.pts[0]), this.toScreen(s.pts[2]), this.toScreen(s.pts[3])];
    g.save();
    g.globalAlpha = 0.6;
    g.transform((c[0] - o[0]) / i.naturalWidth, (c[1] - o[1]) / i.naturalWidth, (d[0] - o[0]) / i.naturalHeight, (d[1] - o[1]) / i.naturalHeight, o[0], o[1]);
    g.drawImage(i, 0, 0);
    g.restore();
  }

  /** Slanted lines inside an outline, 7 px apart. */
  hatch(g, pts, color) {
    const q = pts.map((p) => this.toScreen(p));
    const [x0, x1, y0, y1] = [Math.min(...q.map((p) => p[0])), Math.max(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[1]))];
    g.save(); g.beginPath(); q.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath(); g.clip();
    g.beginPath(); g.strokeStyle = color; g.lineWidth = 0.7;
    const h = y1 - y0;
    if (h < 6000 && x1 - x0 < 6000) for (let x = x0 - h; x < x1; x += 7) { g.moveTo(x, y1); g.lineTo(x + h, y0); }
    g.stroke(); g.restore();
    g.beginPath(); q.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath();
  }

  measure(g, a, b, ink) {
    const l = near(a, b);
    if (l < 1 || !this.o.lengths) return;
    const [p, q] = [this.toScreen(a), this.toScreen(b)];
    const text = Math.round(l).toLocaleString('en');
    g.strokeStyle = g.fillStyle = ink.accent; g.lineWidth = 1;
    g.beginPath(); g.moveTo(...p); g.lineTo(...q); g.stroke();
    let turn = Math.atan2(q[1] - p[1], q[0] - p[0]);
    if (Math.abs(turn) > Math.PI / 2) turn += Math.PI;
    g.save(); g.translate((p[0] + q[0]) / 2, (p[1] + q[1]) / 2); g.rotate(turn); g.font = `600 12px ${ink.font}`; g.textAlign = 'center'; g.textBaseline = 'bottom';
    g.lineWidth = 3; g.strokeStyle = ink.paper; g.strokeText(text, 0, -4); g.fillText(text, 0, -4); g.restore();
  }
}
export const dxf = (level) => bytes('export', { format: 'dxf', level });
