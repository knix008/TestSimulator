// The drawing on the screen. The lower canvas holds the grid, the drawing and the rulers; the upper
// one what follows the pointer: the preview, the snapped point, the selection and its handles.
import { ask, drawing } from './engine.js';
import { L, SNAPS } from './i18n.js';
import { ScaleBar } from './measure.js';
import { ScrollBars } from './scrollbars.js';

const RULE = 20;
const FONT = '"Segoe UI", "Malgun Gothic", "Noto Sans KR", sans-serif';
const LEAST = 1e-7;
const MOST = 1e7;
const cursor = { pan: 'grab', zoom: 'zoom-in' };

/** Dark inks are lifted towards white on a dark background, or nobody could see them. */
const LIFTED = new Map();
function lifted(color) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color;
  if (!LIFTED.has(color)) {
    const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    const light = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    const k = light < 0.5 ? (0.5 - light) * 1.3 : 0;
    LIFTED.set(color, `rgb(${rgb.map((v) => Math.round(v + (255 - v) * k)).join(', ')})`);
  }
  return LIFTED.get(color);
}
export class View {
  constructor(host, app) {
    this.app = app;
    this.host = host;
    host.innerHTML = '<canvas class="base"></canvas><canvas class="over" tabindex="0"></canvas>';
    [this.base, this.canvas] = host.children;
    this.g = this.base.getContext('2d');
    this.o = this.canvas.getContext('2d');
    this.at = { x: 0, y: 0, k: 2 };
    this.past = [];
    this.scene = null;
    this.level = 0;
    this.mouse = null;
    this.held = null;
    this.mode = '';
    this.pictures = new Map();
    this.fingers = new Map();
    this.rule = RULE;
    this.scrollBars = new ScrollBars(this);
    this.scaleBar = new ScaleBar(this);
    new ResizeObserver(() => this.size()).observe(host);
    this.wire();
  }

  // ───────────── places

  toScreen([x, y]) { return [(x - this.at.x) * this.at.k + this.w / 2, this.h / 2 - (y - this.at.y) * this.at.k]; }
  toDrawing([a, b]) { return [(a - this.w / 2) / this.at.k + this.at.x, (this.h / 2 - b) / this.at.k + this.at.y]; }
  /** How near one has to point, in units of the drawing. */
  get reach() { return this.app.s.reach / this.at.k; }
  size() {
    const r = this.host.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const first = !this.w;
    [this.w, this.h] = [r.width, r.height];
    const d = devicePixelRatio || 1;
    for (const c of [this.base, this.canvas]) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); }
    this.ratio = d;
    if (first && this.wantFit) this.fit(); else this.draw();
  }
  keepPlace() { this.past.push({ ...this.at }); if (this.past.length > 50) this.past.shift(); }
  go(at, remember = true) {
    if (remember) this.keepPlace();
    this.at = { x: at.x, y: at.y, k: Math.min(MOST, Math.max(LEAST, at.k)) };
    this.draw();
    this.app.moved();
  }
  back() { const p = this.past.pop(); if (p) this.go(p, false); }
  zoom(by, [a, b] = [this.w / 2, this.h / 2], remember = true) {
    const [x, y] = this.toDrawing([a, b]);
    const k = Math.min(MOST, Math.max(LEAST, this.at.k * by));
    this.go({ x: x - (a - this.w / 2) / k, y: y + (b - this.h / 2) / k, k }, remember);
  }
  box([x0, y0], [x1, y1], share = 0.9) {
    if (!this.w) { this.wantFit = true; return; }
    const [dx, dy] = [Math.abs(x1 - x0), Math.abs(y1 - y0)];
    const k = Math.min((this.w - RULE) / (dx || dy || 1), (this.h - RULE) / (dy || dx || 1)) * share;
    this.go({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, k: dx || dy ? k : this.at.k });
  }
  fit() {
    this.wantFit = !this.w;
    if (!this.w) return;
    const b = this.app.s.paper ? this.sheets() : ask('bounds');
    if (b) this.box(...b); else { const p = this.scene?.paper ?? { width: 297, height: 210, scale: 1 }; const mm = p.scale / (this.scene?.mm ?? 1); this.box([0, 0], [p.width * mm, p.height * mm]); }
  }

  // ───────────── the lower canvas

  /** The drawing changed. */
  changed() { this.level = 0; this.scrollBars.changed(); this.draw(); }
  /** The corners of what is drawn, and of the paper where that is on show; null when there is nothing. */
  extent() { return (this.app.s.paper ? this.sheets() : null) ?? ask('bounds'); }
  load() {
    // Curves get finer in steps of four, so that most zooming needs no new strokes.
    const level = 4 ** Math.floor(Math.log(this.at.k) / Math.log(4) + 0.5);
    if (this.scene && level === this.level) return;
    this.level = level;
    const first = !this.scene;
    this.scene = drawing('paint', { tol: 0.25 / level, draft: this.app.s.draft });
    if (first) this.app.moved();
  }
  ink(color) {
    // Black and white are the colour of the ink: they turn with the background.
    if (this.dark && /^#(000000|000)$/i.test(color)) return '#ffffff';
    if (!this.dark && /^#(ffffff|fff)$/i.test(color)) return '#000000';
    return this.dark ? lifted(color) : color;
  }
  /** Units of the drawing for one millimetre on paper. */
  get perMm() { return (this.scene?.paper?.scale ?? 1) / (this.scene?.mm ?? 1); }
  colours(c, dark) { this.c = c; this.dark = dark; this.draw(); }
  draw() {
    if (!this.w || !this.c || this.soon) return;
    this.soon = requestAnimationFrame(() => { this.soon = 0; this.now(); });
  }
  now() {
    if (!this.w || !this.c) return;
    this.load();
    const { g, w, h, c } = this;
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    g.fillStyle = c.chart;
    g.fillRect(0, 0, w, h);
    if (this.app.s.paper) this.paper(g);
    if (this.app.s.grid) this.grid(g);
    this.items(g, this.scene);
    this.over();
    if (this.app.s.rulers) this.rulers(g);
    this.scrollBars.show();
    this.scaleBar.show();
  }
  /** The coordinates in use: origin and turn of the user's own system. */
  get frame() { return this.scene?.frame ?? [0, 0, 0]; }
  /** A place of the drawing in the coordinates in use, and back. */
  toLocal([x, y]) { const [a, b, t] = this.frame; const [c, s] = [Math.cos(t), Math.sin(t)]; return [(x - a) * c + (y - b) * s, (y - b) * c - (x - a) * s]; }
  toWorld([x, y]) { const [a, b, t] = this.frame; const [c, s] = [Math.cos(t), Math.sin(t)]; return [a + x * c - y * s, b + x * s + y * c]; }
  grid(g) {
    const { x: gx, y: gy, isometric } = this.scene.grid;
    let by = 1;
    while (Math.min(gx, gy) * by * this.at.k < 9) by *= by % 5 && !(by % 2) ? 5 : 2;
    const turned = this.frame[2] !== 0;
    const corners = [[0, 0], [this.w, 0], [this.w, this.h], [0, this.h]].map((p) => this.toLocal(this.toDrawing(p)));
    const [x0, x1, y0, y1] = [0, 1].flatMap((i) => [Math.min(...corners.map((p) => p[i])), Math.max(...corners.map((p) => p[i]))]);
    const S = (p) => this.toScreen(this.toWorld(p));
    // Lines along the axes are sharp when they lie on whole pixels.
    const upright = (x) => { if (turned) { g.moveTo(...S([x, y0])); g.lineTo(...S([x, y1])); } else { const a = Math.round(S([x, 0])[0]) + 0.5; g.moveTo(a, 0); g.lineTo(a, this.h); } };
    const level = (y) => { if (turned) { g.moveTo(...S([x0, y])); g.lineTo(...S([x1, y])); } else { const b = Math.round(S([0, y])[1]) + 0.5; g.moveTo(0, b); g.lineTo(this.w, b); } };
    const lines = (step, color, width) => {
      g.beginPath();
      if (isometric) {
        const t = Math.tan(Math.PI / 6);
        const dx = (gy * step * Math.sqrt(3)) / 2;
        for (let i = Math.ceil(x0 / dx); i * dx <= x1; i++) upright(i * dx);
        for (const s of [t, -t]) {
          const b = [y0 - s * x0, y0 - s * x1, y1 - s * x0, y1 - s * x1];
          for (let i = Math.ceil(Math.min(...b) / (gy * step)); i * gy * step <= Math.max(...b); i++) { g.moveTo(...S([x0, i * gy * step + s * x0])); g.lineTo(...S([x1, i * gy * step + s * x1])); }
        }
      } else {
        for (let i = Math.ceil(x0 / (gx * step)); i * gx * step <= x1; i++) upright(i * gx * step);
        for (let i = Math.ceil(y0 / (gy * step)); i * gy * step <= y1; i++) level(i * gy * step);
      }
      g.strokeStyle = color; g.lineWidth = width; g.stroke();
    };
    lines(by, this.c.gridAlt, 1);
    lines(by * 5, this.c.border, 1);
    // The axes through the origin
    g.lineWidth = 1;
    g.strokeStyle = 'rgb(214 64 64 / .55)'; g.beginPath(); level(0); g.stroke();
    g.strokeStyle = 'rgb(46 150 84 / .55)'; g.beginPath(); upright(0); g.stroke();
  }
  /** The corners of all sheets together. */
  sheets() { const p = this.scene.paper; const k = this.perMm; return [p.origin, [p.origin[0] + p.width * k * p.across, p.origin[1] + p.height * k * p.down]]; }
  paper(g) {
    const p = this.scene.paper;
    const k = this.perMm;
    const [a, b] = this.sheets().map((q) => this.toScreen(q));
    g.fillStyle = this.dark ? '#20262e' : '#ffffff';
    g.shadowColor = 'rgb(0 0 0 / .35)'; g.shadowBlur = 14;
    g.fillRect(a[0], b[1], b[0] - a[0], a[1] - b[1]);
    g.shadowBlur = 0;
    g.lineWidth = 1;
    for (let i = 0; i < p.across; i++) for (let j = 0; j < p.down; j++) {
      const at = (x, y) => this.toScreen([p.origin[0] + (i * p.width + x) * k, p.origin[1] + (j * p.height + y) * k]);
      const frame = ([x0, y0], [x1, y1], color, dash) => { g.strokeStyle = color; g.setLineDash(dash); g.strokeRect(x0, y1, x1 - x0, y0 - y1); };
      const [top, right, bottom, left] = p.margins;
      frame(at(0, 0), at(p.width, p.height), this.c.muted, []);
      frame(at(left, bottom), at(p.width - right, p.height - top), this.c.accent, [5, 4]);
    }
    g.setLineDash([]);
  }
  /** Strokes, areas, words, pictures and points of a scene. `mark`: only these entities, in one colour. */
  items(g, scene, mark = null, colour = '') {
    const { n, items, styles } = scene;
    const { x, y, k } = this.at;
    const [ox, oy] = [this.w / 2 - x * k, this.h / 2 + y * k];
    const [x0, y1] = this.toDrawing([-4, -4]);
    const [x1, y0] = this.toDrawing([this.w + 4, this.h + 4]);
    const mm = this.perMm * k;
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const it of items) {
      if (it.box[0] > x1 || it.box[2] < x0 || it.box[1] > y1 || it.box[3] < y0 || (mark && !mark.has(it.id))) continue;
      const [color, width, dash] = styles[it.style];
      const ink = colour || this.ink(color);
      if (it.kind < 2) {
        g.beginPath();
        let i = it.from;
        // Something smaller than a pixel is a dot.
        if ((it.box[2] - it.box[0]) * k < 0.7 && (it.box[3] - it.box[1]) * k < 0.7) { g.fillStyle = ink; g.fillRect(it.box[0] * k + ox, oy - it.box[1] * k, 1, 1); continue; }
        for (let r = 0; r < it.k; r++) {
          const m = n[i++];
          for (let j = 0; j < m; j++, i += 2) {
            let [px, py] = [n[i] * k + ox, oy - n[i + 1] * k];
            // Endless lines: numbers no canvas can take are cut to the direction.
            if (Math.abs(px) > 1e6 || Math.abs(py) > 1e6) { [px, py] = this.near(n, i, j, m, k, ox, oy); }
            if (j) g.lineTo(px, py); else g.moveTo(px, py);
          }
          if (it.kind) g.closePath();
        }
        if (it.kind) { g.fillStyle = ink; if (mark) { g.globalAlpha = 0.45; } g.fill('evenodd'); g.globalAlpha = 1; } else {
          g.strokeStyle = ink;
          g.lineWidth = mark ? 2.4 : this.app.s.widths ? Math.max(1, width * Math.min(12, Math.max(3.78, this.app.s.paper ? mm : 3.78))) : 1;
          const total = dash.reduce((a, b) => a + b, 0) * mm;
          g.setLineDash(dash.length && total > 5 ? dash.map((v) => Math.max(v * mm, 0.01)) : []);
          g.stroke();
          g.setLineDash([]);
        }
      } else if (it.kind === 2) this.words(g, scene.texts[it.k], ink);
      else if (it.kind === 3) this.picture(g, scene.images[it.k], mark, ink);
      else this.spot(g, n[it.from] * k + ox, oy - n[it.from + 1] * k, ink, scene.point ?? this.scene.point, Math.max(3, Math.min(30, (this.scene.pointSize ?? 2) * this.perMm * this.scene.mm * k)));
    }
  }
  near(n, i, j, m, k, ox, oy) {
    const o = j ? i - 2 : i + 2;
    if (m < 2) return [0, 0];
    const [ax, ay, bx, by] = [n[i] * k + ox, oy - n[i + 1] * k, n[o] * k + ox, oy - n[o + 1] * k];
    // The point of the line nearest to the middle of the window, and from there a screenful outwards.
    const [dx, dy] = [ax - bx, ay - by];
    const l = Math.hypot(dx, dy);
    const t = ((this.w / 2 - bx) * dx + (this.h / 2 - by) * dy) / (l * l);
    const far = Math.min(1, Math.max(0, t + 1e5 / l));
    return [bx + dx * far, by + dy * far];
  }
  words(g, t, ink) {
    const px = t.height * this.at.k;
    const [a, b] = this.toScreen(t.p);
    g.save();
    g.translate(a, b);
    g.rotate(-t.angle);
    g.fillStyle = ink;
    if (px < 2.5) { const wide = px * 0.7 * Math.max(...t.lines.map((l) => l.length)); g.globalAlpha = 0.5; t.lines.forEach((l, i) => g.fillRect(t.along === 'center' ? -wide / 2 : t.along === 'right' ? -wide : 0, -(t.first - i * t.step) * this.at.k - px * 0.6, wide, Math.max(1, px * 0.4))); } else {
      g.scale(t.stretch, 1);
      // Letters larger than the canvas are not worth asking for.
      const size = Math.min(px / 0.72, 4000);
      g.scale(px / 0.72 / size, px / 0.72 / size);
      g.font = `${size}px ${t.font ? `"${t.font}", ` : ''}${FONT}`;
      g.textAlign = t.along;
      t.lines.forEach((l, i) => g.fillText(l, 0, (-(t.first - i * t.step) * this.at.k * size) / (px / 0.72)));
    }
    g.restore();
  }
  picture(g, { p, u, v, data }, mark, ink) {
    const at = (x, y) => this.toScreen([p[0] + u[0] * x + v[0] * y, p[1] + u[1] * x + v[1] * y]);
    const [a, b, c, d] = [at(0, 0), at(1, 0), at(1, 1), at(0, 1)];
    let i = this.pictures.get(data);
    if (!i) { i = new Image(); i.onload = () => this.draw(); i.onerror = () => { i.bad = true; }; i.src = /^data:image\//.test(data) ? data : ''; if (!i.src) i.bad = true; this.pictures.set(data, i); }
    if (i.naturalWidth && !mark) {
      g.save();
      g.transform((b[0] - a[0]) / i.naturalWidth, (b[1] - a[1]) / i.naturalWidth, (a[0] - d[0]) / i.naturalHeight, (a[1] - d[1]) / i.naturalHeight, d[0], d[1]);
      g.drawImage(i, 0, 0);
      g.restore();
      return;
    }
    g.strokeStyle = ink; g.lineWidth = 1; g.beginPath(); g.moveTo(...a); for (const q of [b, c, d, a]) g.lineTo(...q);
    if (i.bad) { g.moveTo(...a); g.lineTo(...c); g.moveTo(...b); g.lineTo(...d); }
    g.stroke();
  }
  spot(g, a, b, ink, kind, size) {
    const r = size / 2;
    g.strokeStyle = g.fillStyle = ink; g.lineWidth = 1.2;
    g.beginPath();
    if (kind === 'dot') { g.arc(a, b, 1.6, 0, 7); g.fill(); return; }
    if (kind === 'circle') g.arc(a, b, r, 0, 7);
    else if (kind === 'square') g.rect(a - r, b - r, size, size);
    else if (kind === 'cross') { g.moveTo(a - r, b - r); g.lineTo(a + r, b + r); g.moveTo(a + r, b - r); g.lineTo(a - r, b + r); } else if (kind === 'tick') { g.moveTo(a, b); g.lineTo(a, b - r); } else { g.moveTo(a - r, b); g.lineTo(a + r, b); g.moveTo(a, b - r); g.lineTo(a, b + r); }
    g.stroke();
  }
  rulers(g) {
    const { c, w, h } = this;
    g.fillStyle = c.panel; g.fillRect(0, 0, w, RULE); g.fillRect(0, 0, RULE, h);
    g.strokeStyle = c.border; g.lineWidth = 1; g.beginPath(); g.moveTo(0, RULE + 0.5); g.lineTo(w, RULE + 0.5); g.moveTo(RULE + 0.5, 0); g.lineTo(RULE + 0.5, h); g.stroke();
    // 1, 2 or 5 times a power of ten that leaves room for the numbers
    const least = 74 / this.at.k;
    const ten = 10 ** Math.floor(Math.log10(least));
    const step = ten * [1, 2, 5, 10].find((f) => f * ten >= least);
    const word = (v) => { const s = +v.toPrecision(10); return Math.abs(s) >= 1e7 ? s.toExponential(2) : String(s); };
    g.font = `10px ${FONT}`; g.textAlign = 'left'; g.fillStyle = c.muted; g.strokeStyle = c.muted;
    // They count from the origin in use; along turned axes they could not: then from that of the drawing.
    const [ox, oy, turn] = this.frame;
    const from = turn ? [0, 0] : [ox, oy];
    const [x0, y1] = this.toDrawing([RULE, RULE]).map((v, i) => v - from[i]);
    const [x1, y0] = this.toDrawing([w, h]).map((v, i) => v - from[i]);
    g.save(); g.beginPath(); g.rect(RULE, 0, w, RULE); g.clip(); g.beginPath();
    for (let i = Math.floor(x0 / step) * 10; i * step / 10 <= x1; i++) { const a = Math.round(this.toScreen([(i * step) / 10 + from[0], 0])[0]) + 0.5; const big = i % 10 === 0; g.moveTo(a, RULE); g.lineTo(a, big ? 3 : i % 5 ? RULE - 4 : RULE - 8); if (big) g.fillText(word((i * step) / 10), a + 3, 10); }
    g.stroke(); g.restore();
    g.save(); g.beginPath(); g.rect(0, RULE, RULE, h); g.clip(); g.beginPath();
    for (let i = Math.floor(y0 / step) * 10; i * step / 10 <= y1; i++) { const b = Math.round(this.toScreen([0, (i * step) / 10 + from[1]])[1]) + 0.5; const big = i % 10 === 0; g.moveTo(RULE, b); g.lineTo(big ? 3 : i % 5 ? RULE - 4 : RULE - 8, b); if (big) { g.save(); g.translate(10, b - 3); g.rotate(-Math.PI / 2); g.fillText(word((i * step) / 10), 0, 0); g.restore(); } }
    g.stroke(); g.restore();
    g.fillStyle = c.panel; g.fillRect(0, 0, RULE, RULE);
  }

  // ───────────── the upper canvas

  over() {
    if (!this.w || !this.c || !this.scene) return;
    const { o: g, w, h, c } = this;
    const { state, s } = this.app;
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    g.clearRect(0, 0, w, h);
    if (state.selection.length) {
      const m = this.held?.kind === 'move' ? this.held.by : [0, 0];
      const was = this.at;
      if (m[0] || m[1]) this.at = { ...was, x: was.x - m[0], y: was.y - m[1] };
      this.items(g, this.scene, new Set(state.selection), s.selectColour);
      this.at = was;
      if (!state.run && !(m[0] || m[1])) for (const [, l] of this.grips) for (const p of l) this.grip(g, p);
    }
    const p = this.mouse;
    if (p && !this.held?.quiet) {
      if (state.run && !state.run.selecting) {
        try { this.items(g, drawing('preview', { p: p.at, reach: this.reach, tol: 0.4 / this.at.k }), null, c.accent); } catch { /* not possible here */ }
      }
      if (this.held?.kind === 'grip') { g.strokeStyle = c.accent; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(...this.toScreen(this.held.from)); g.lineTo(...this.toScreen(p.at)); g.stroke(); g.setLineDash([]); }
      if (this.held?.kind === 'box') {
        const [a, b] = [this.toScreen(this.held.from), p.px];
        const crossing = b[0] < a[0] && this.mode !== 'zoom';
        g.fillStyle = crossing ? 'rgb(46 150 84 / .13)' : 'rgb(47 111 224 / .13)'; g.strokeStyle = crossing ? '#2e9654' : '#2f6fe0'; g.setLineDash(crossing ? [6, 4] : []);
        g.lineWidth = 1; g.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); g.strokeRect(a[0] + 0.5, a[1] + 0.5, b[0] - a[0], b[1] - a[1]); g.setLineDash([]);
      } else if (state.run || this.held?.kind === 'grip') this.cross(g, p);
    }
    this.zero(g, state.zero, state.locked);
    if (s.rulers && p) { g.fillStyle = c.accent; g.fillRect(p.px[0] - 0.5, 0, 1.5, RULE); g.fillRect(0, p.px[1] - 0.5, RULE, 1.5); }
  }
  grip(g, p) { const [a, b] = this.toScreen(p); g.fillStyle = this.c.surface; g.strokeStyle = '#2f6fe0'; g.lineWidth = 1.5; g.fillRect(a - 3.5, b - 3.5, 7, 7); g.strokeRect(a - 3.5, b - 3.5, 7, 7); }
  zero(g, p, locked) {
    const [a, b] = this.toScreen(p);
    g.strokeStyle = locked ? '#c77700' : '#d5342a'; g.lineWidth = 1.2; g.beginPath(); g.arc(a, b, 5, 0, 7); g.moveTo(a - 8, b); g.lineTo(a + 8, b); g.moveTo(a, b - 8); g.lineTo(a, b + 8); g.stroke();
  }
  cross(g, p) {
    const [a, b] = this.toScreen(p.at);
    const { s } = this.app;
    const { grid } = this.scene;
    g.strokeStyle = this.dark ? 'rgb(255 255 255 / .55)' : 'rgb(20 40 80 / .5)'; g.lineWidth = 1;
    g.beginPath();
    const r = s.fullCross ? 5000 : 18;
    if (grid.isometric) for (const t of [Math.PI / 6, -Math.PI / 6]) { g.moveTo(a - r * Math.cos(t), b - r * Math.sin(t)); g.lineTo(a + r * Math.cos(t), b + r * Math.sin(t)); } else { g.moveTo(a - r, b); g.lineTo(a + r, b); }
    g.moveTo(a, b - r); g.lineTo(a, b + r); g.stroke();
    if (!p.why) return;
    g.strokeStyle = '#e07b00'; g.lineWidth = 2; g.beginPath();
    if (p.why === 'end') g.rect(a - 6, b - 6, 12, 12);
    else if (p.why === 'middle') { g.moveTo(a, b - 7); g.lineTo(a + 7, b + 5); g.lineTo(a - 7, b + 5); g.closePath(); } else if (p.why === 'cross') { g.moveTo(a - 6, b - 6); g.lineTo(a + 6, b + 6); g.moveTo(a + 6, b - 6); g.lineTo(a - 6, b + 6); } else if (p.why === 'quadrant') { g.moveTo(a, b - 8); g.lineTo(a + 8, b); g.lineTo(a, b + 8); g.lineTo(a - 8, b); g.closePath(); } else if (p.why === 'perpendicular') { g.moveTo(a - 7, b - 7); g.lineTo(a - 7, b + 7); g.lineTo(a + 7, b + 7); } else if (p.why === 'grid') { g.moveTo(a - 5, b); g.lineTo(a + 5, b); g.moveTo(a, b - 5); g.lineTo(a, b + 5); } else g.arc(a, b, 7, 0, 7);
    g.stroke();
    if (!s.snapWords || p.why === 'grid') return;
    const word = L(...(SNAPS[p.why] ?? ['', '']));
    g.font = `11px ${FONT}`; g.textAlign = 'left';
    const wide = g.measureText(word).width + 10;
    g.fillStyle = this.c.surface; g.fillRect(a + 12, b + 10, wide, 17); g.strokeStyle = this.c.border; g.lineWidth = 1; g.strokeRect(a + 12.5, b + 10.5, wide, 17); g.fillStyle = this.c.text; g.fillText(word, a + 17, b + 22);
  }
  get grips() { return this.app.grips; }

  // ───────────── pointer and wheel

  where(e) { const r = this.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  /** The pointer stands here; what it snaps to. */
  point(e) {
    const px = this.where(e);
    const raw = this.toDrawing(px);
    const { state } = this.app;
    let [at, why] = [raw, ''];
    if (state.run || this.held?.kind === 'grip') [at, why] = ask('snap', { p: raw, reach: this.reach });
    this.mouse = { px, raw, at, why };
    return this.mouse;
  }
  look() { this.canvas.style.cursor = cursor[this.mode] ?? (this.app.state.run && !this.app.state.run.selecting ? 'none' : 'default'); }
  wire() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.down(e));
    c.addEventListener('pointermove', (e) => { this.last = e; if (!this.moving) this.moving = requestAnimationFrame(() => { this.moving = 0; this.move(this.last); }); });
    c.addEventListener('pointerup', (e) => { if (this.moving) { cancelAnimationFrame(this.moving); this.moving = 0; this.move(e); } this.up(e); });
    c.addEventListener('pointercancel', () => { this.held = null; this.fingers.clear(); this.over(); });
    c.addEventListener('pointerleave', () => { if (!this.held) { this.mouse = null; this.over(); } });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('auxclick', (e) => e.preventDefault());
    c.addEventListener('dblclick', (e) => { if (e.button === 0 && !this.app.state.run) this.app.twice(this.point(e)); });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const { s } = this.app;
      const step = e.deltaMode ? e.deltaY * 33 : e.deltaY;
      if (e.shiftKey || e.ctrlKey && s.wheelMoves) { this.go({ x: this.at.x + (e.shiftKey ? (step || e.deltaX) / this.at.k : 0), y: this.at.y - (e.shiftKey ? 0 : step / this.at.k), k: this.at.k }, false); return; }
      const now = performance.now();
      if (!(now - this.wheeled < 700)) this.keepPlace();
      this.wheeled = now;
      this.zoom(Math.exp(((s.wheelTurn ? step : -step) * s.wheelSpeed) / 60000), this.where(e), false);
    }, { passive: false });
  }
  down(e) {
    this.canvas.focus({ preventScroll: true });
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* a made-up pointer */ }
    if (e.pointerType === 'touch') { this.fingers.set(e.pointerId, this.where(e)); if (this.fingers.size === 2) { this.held = { kind: 'pinch', quiet: true }; return; } }
    const p = this.point(e);
    if (e.button === 1 || (e.button === 0 && this.mode === 'pan')) {
      const now = performance.now();
      if (e.button === 1 && now - this.middle < 350) { this.middle = 0; this.fit(); return; }
      this.middle = now;
      this.keepPlace();
      this.held = { kind: 'pan', px: p.px, from: { ...this.at }, quiet: true };
      this.canvas.style.cursor = 'grabbing';
      return;
    }
    if (e.button) return;
    const { state } = this.app;
    if (this.mode === 'zoom') { this.held = { kind: 'box', from: p.raw, px: p.px }; return; }
    if (this.mode === 'paper') { this.held = { kind: 'paper', from: p.raw, origin: [...this.scene.paper.origin], quiet: true }; return; }
    if (state.run && !state.run.selecting) { this.held = { kind: 'pick', px: p.px, all: state.run.tool === 'freehand' }; if (this.held.all) this.app.pick(p.raw); return; }
    if (!state.run) for (const [id, l] of this.grips) { const i = l.findIndex((q) => { const [a, b] = this.toScreen(q); return Math.hypot(a - p.px[0], b - p.px[1]) < 7; }); if (i >= 0) { this.held = { kind: 'grip', id, i, from: l[i] }; return; } }
    const hit = ask('at', { p: p.raw, reach: this.reach });
    this.held = { kind: hit && !state.run && state.selection.includes(hit) ? 'grab' : 'press', hit, from: p.raw, px: p.px, by: [0, 0] };
  }
  move(e) {
    if (this.fingers.has(e.pointerId)) {
      const was = new Map(this.fingers);
      this.fingers.set(e.pointerId, this.where(e));
      if (this.held?.kind === 'pinch' && this.fingers.size === 2) {
        const [[a, b], [c, d]] = [[...was.values()], [...this.fingers.values()]];
        const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        const far = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
        const [m, n] = [mid(a, b), mid(c, d)];
        this.at.x -= (n[0] - m[0]) / this.at.k; this.at.y += (n[1] - m[1]) / this.at.k;
        this.zoom(far(c, d) / far(a, b), n, false);
        return;
      }
    }
    const p = this.point(e);
    const d = this.held;
    if (d?.kind === 'pan') { this.at = { ...this.at, x: d.from.x - (p.px[0] - d.px[0]) / this.at.k, y: d.from.y + (p.px[1] - d.px[1]) / this.at.k }; this.draw(); }
    if (d?.kind === 'paper') this.scene.paper.origin = [d.origin[0] + p.raw[0] - d.from[0], d.origin[1] + p.raw[1] - d.from[1]];
    if (d?.kind === 'paper') this.draw();
    if (d?.kind === 'pick' && d.all && Math.hypot(p.px[0] - d.px[0], p.px[1] - d.px[1]) > 4) { d.px = p.px; this.app.pick(p.raw, true); }
    if ((d?.kind === 'press' || d?.kind === 'grab') && Math.hypot(p.px[0] - d.px[0], p.px[1] - d.px[1]) > 4) d.kind = d.kind === 'grab' ? 'move' : 'box';
    if (d?.kind === 'move') { const [at] = ask('snap', { p: p.raw, reach: 0 }); d.by = [at[0] - d.from[0], at[1] - d.from[1]]; }
    this.look();
    this.over();
    this.app.pointer(p);
  }
  up(e) {
    this.fingers.delete(e.pointerId);
    const d = this.held;
    this.held = null;
    if (e.button === 2) { this.app.right(e, this.point(e)); return; }
    if (!d) return;
    const p = this.point(e);
    const { app } = this;
    if (d.kind === 'pan') { this.look(); app.moved(); }
    else if (d.kind === 'paper') app.do(() => ask('set_doc', { paper: this.scene.paper }));
    else if (d.kind === 'pick') { if (d.all) app.finish(); else app.pick(p.at); }
    else if (d.kind === 'grip') { const [at] = ask('snap', { p: p.raw, reach: this.reach }); if (Math.hypot(p.px[0] - this.toScreen(d.from)[0], p.px[1] - this.toScreen(d.from)[1]) > 2) app.do(() => ask('grip', { id: d.id, i: d.i, p: at })); }
    else if (d.kind === 'move') app.shift(d.by);
    else if (d.kind === 'box') {
      if (this.mode === 'zoom') { this.mode = ''; this.box(d.from, p.raw, 1); app.tools(); } else app.boxed(d.from, p.raw, e);
    } else if (d.kind === 'press' || d.kind === 'grab') app.press(d.hit, e);
    this.look();
    this.over();
  }
}
