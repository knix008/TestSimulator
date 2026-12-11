// Moving backgrounds for the start page and (faintly) behind the pages: routed connectors, data flowing
// between nodes, deployment nodes, architecture layers, a blueprint being drafted, falling shapes, code
// rain, an editing canvas, signal timing, a branch graph, a tree and components — the things a remote
// desktop carries — and the remote desktop itself: a network of computers, screen tiles being updated,
// a radar finding computers, floating windows, signal waves and a starfield. The kinds in use are ANIMATIONS in settings.js. Names are drawn as short bars (never
// words), so the pictures read the same in every language. Colours follow the theme. The animation
// pauses while the window is hidden; `frames` counts drawn frames (tests use it).
import { ANIMATIONS } from '../settings.js';

export const ANIMATION_KINDS = ANIMATIONS;

const rand = (seed) => {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

/** A stable pseudo-random number in [0, 1) for a few integers (a cell, a slot, a round …). */
const hash = (a, b = 0, c = 0) => {
  const v = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453;
  return v - Math.floor(v);
};

// Parsed once per colour: the animations ask for rgba() hundreds of times a frame.
const rgbCache = new Map();
function hexToRgb(hex) {
  let rgb = rgbCache.get(hex);
  if (!rgb) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    rgb = m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : [128, 128, 128];
    rgbCache.set(hex, rgb);
  }
  return rgb;
}
/** The backgrounds drift slowly: 30 frames a second look the same as the screen's 60–144 and cost a fraction. */
const FRAME_MS = 1000 / 30;

/**
 * How strongly the current background is drawn: the start page shows it vividly (more opaque
 * colours, bigger dots — light themes need more than dark ones), the faint layer behind the
 * views as designed. Set for each frame by draw().
 */
let BOOST = 1;
let SIZE = 1;
const rgba = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${Math.min(1, a * BOOST)})`; };

// ───────────────────────── drawing helpers

function rr(c, x, y, w, h, r) {
  if (c.roundRect) c.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
  else c.rect(x, y, w, h);
}

/** An arrowhead at (x, y) pointing along `angle`: open (two strokes), filled, hollow (UML generalization) or diamond. */
function head(c, x, y, angle, size, kind, fill) {
  const back = (a) => [x - Math.cos(angle + a) * size, y - Math.sin(angle + a) * size];
  const [lx, ly] = back(0.45);
  const [rx, ry] = back(-0.45);
  c.beginPath();
  if (kind === 'open') { c.moveTo(lx, ly); c.lineTo(x, y); c.lineTo(rx, ry); c.stroke(); return; }
  if (kind === 'diamond') {
    const mx = x - Math.cos(angle) * size * 2;
    const my = y - Math.sin(angle) * size * 2;
    c.moveTo(x, y); c.lineTo((lx + mx) / 2 + (lx - rx) * 0.2, (ly + my) / 2 + (ly - ry) * 0.2); c.lineTo(mx, my); c.lineTo((rx + mx) / 2 - (lx - rx) * 0.2, (ry + my) / 2 - (ly - ry) * 0.2);
  } else { c.moveTo(x, y); c.lineTo(lx, ly); c.lineTo(rx, ry); }
  c.closePath();
  if (fill) { const keep = c.fillStyle; c.fillStyle = fill; c.fill(); c.fillStyle = keep; }
  c.stroke();
}

/** Short bars standing for a line of text. */
function bar(c, x, y, length, thick) {
  c.fillRect(x, y - thick / 2, Math.max(0, length), thick);
}

/** Where the line from the box centre towards (tx, ty) leaves the box. */
function edgeOf(b, tx, ty) {
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (!dx && !dy) return [cx, cy];
  const k = Math.min(Math.abs((b.w / 2) / (dx || 1e-9)), Math.abs((b.h / 2) / (dy || 1e-9)));
  return [cx + dx * k, cy + dy * k];
}

/**
 * A field of cells that drifts across the screen, `vx`/`vy` px a second. Each cell keeps its grid
 * coordinates while it moves, so what is drawn in it (chosen by hash) never changes on the way.
 */
function drift(w, h, time, { cw, ch, vx = 0, vy = 0 }) {
  const ox = time * vx;
  const oy = time * vy;
  const cells = new Map();
  const list = [];
  for (let gy = Math.floor(oy / ch) - 1; gy <= Math.floor((oy + h) / ch) + 1; gy++) {
    for (let gx = Math.floor(ox / cw) - 1; gx <= Math.floor((ox + w) / cw) + 1; gx++) {
      const r = hash(gx, gy);
      const cell = {
        gx, gy, r,
        x: gx * cw - ox + cw / 2 + (hash(gx, gy, 1) - 0.5) * cw * 0.3 + Math.sin(time * 0.3 + r * 6) * cw * 0.02,
        y: gy * ch - oy + ch / 2 + (hash(gx, gy, 2) - 0.5) * ch * 0.25 + Math.cos(time * 0.27 + r * 6) * ch * 0.02,
      };
      cells.set(`${gx},${gy}`, cell);
      list.push(cell);
    }
  }
  return { list, at: (gx, gy) => cells.get(`${gx},${gy}`) };
}

/** A point `f` (0–1) of the way along a polyline [[x, y], …]. */
function along(points, f) {
  let total = 0;
  const lengths = [];
  for (let i = 1; i < points.length; i++) { const l = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]); lengths.push(l); total += l; }
  let rest = f * total;
  for (let i = 0; i < lengths.length; i++) {
    if (rest <= lengths[i] || i === lengths.length - 1) {
      const k = lengths[i] ? Math.min(1, rest / lengths[i]) : 0;
      return [points[i][0] + (points[i + 1][0] - points[i][0]) * k, points[i][1] + (points[i + 1][1] - points[i][1]) * k];
    }
    rest -= lengths[i];
  }
  return points[0];
}

function polyline(c, points) {
  c.beginPath();
  points.forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo'](x, y));
  c.stroke();
}

/** A glowing token (the dot that runs along flows). */
function token(c, x, y, r, color) {
  c.fillStyle = rgba(color, 0.22);
  c.beginPath();
  c.arc(x, y, r * 2.2, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = rgba(color, 0.85);
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}

export class AnimatedBackground {
  constructor(canvas, { colors, speed = () => 1, kind = ANIMATIONS[0], vivid = false } = {}) {
    this.vivid = vivid;
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.colors = colors ?? (() => ({ bg: '#101820', accent: '#3fd6b0', text: '#ffffff', dark: true }));
    this.speed = speed;
    this.kind = ANIMATION_KINDS.includes(kind) ? kind : ANIMATION_KINDS[0];
    this.frames = 0;
    this.time = 0;
    this.running = false;
    this.last = 0;
    this.items = [];
    this.seed();
    this.loop = this.loop.bind(this);
    this.onVisibility = () => { if (document.hidden) this.pause(); else if (this.wanted) this.start(); };
    document.addEventListener('visibilitychange', this.onVisibility);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
  }

  setKind(kind) {
    if (!ANIMATION_KINDS.includes(kind) || kind === this.kind) return;
    this.kind = kind;
    this.seed();
  }

  /** A different animation, chosen at random. */
  shuffle(random = Math.random) {
    const others = ANIMATION_KINDS.filter((kind) => kind !== this.kind);
    const next = others[Math.floor(random() * others.length) % others.length];
    this.setKind(next);
    return next;
  }

  seed() {
    const r = rand(this.kind.length * 9973 + 7);
    const count = { flowchart: 30, shapes: 46, coderain: 34, usecases: 9, radar: 30, windows: 13, stars: 260 }[this.kind] ?? 0;
    this.items = Array.from({ length: count }, () => ({ x: r(), y: r(), z: r(), s: r(), v: r(), h: r() }));
    // Routed connectors: right-angle walks across a 32 × 18 grid, in grid units (scaled when drawn).
    this.routes = this.kind === 'circuit' ? Array.from({ length: 18 }, () => {
      let x = Math.floor(r() * 4) - 2;
      let y = 1 + Math.floor(r() * 16);
      const points = [[x, y]];
      while (x < 34) {
        x += 2 + Math.floor(r() * 5);
        points.push([x, y]);
        if (r() < 0.7) { y = Math.max(1, Math.min(17, y + (r() < 0.5 ? -1 : 1) * (1 + Math.floor(r() * 3)))); points.push([x, y]); }
      }
      return { points, speed: 0.04 + r() * 0.05, phase: r(), tone: r() };
    }) : [];
  }

  resize() {
    const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * ratio));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * ratio));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      if (!this.running) this.draw();
    }
  }

  start() {
    this.wanted = true;
    if (this.running || document.hidden) return;
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame(this.loop);
  }

  pause() {
    this.running = false;
  }

  stop() {
    this.wanted = false;
    this.running = false;
  }

  destroy() {
    this.stop();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.resizeObserver.disconnect();
  }

  loop(now) {
    if (!this.running) return;
    requestAnimationFrame(this.loop);
    // A little slack, so a 60 Hz screen draws every other frame instead of drifting between 1 and 3.
    if (now - this.last < FRAME_MS - 4) return;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.time += dt * this.speed();
    this.draw();
  }

  draw() {
    const { context: c, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    if (!w || !h) return;
    const colors = this.colors();
    // The blueprint's grid covers everything; boxes and lines need the most help.
    const kindBoost = { blueprint: 0.85, layers: 0.85 }[this.kind] ?? 1;
    BOOST = this.vivid ? (colors.dark ? 2.3 : 2.9) * kindBoost : 1;
    SIZE = this.vivid ? 1.6 : 1;
    this.frames += 1;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.setLineDash([]);
    c.lineCap = 'butt';
    c.lineJoin = 'round';
    c.fillStyle = colors.bg;
    c.fillRect(0, 0, w, h);
    const fn = this[this.kind];
    if (fn) fn.call(this, c, w, h, this.time, colors, Math.max(w, h) / 1600);
    c.setLineDash([]);
  }

  /** Line width for the current size. */
  lw(w) { return Math.max(1, w / 1400) * SIZE; }

  // ───────────────────────── structure diagrams

  /** Class boxes (name, attributes, operations) drifting by, joined by associations and generalizations. */
  classes(c, w, h, time, colors, u) {
    const { list, at } = drift(w, h, time, { cw: 330 * u, ch: 270 * u, vx: 9 * u, vy: 4 * u });
    const boxes = new Map();
    for (const cell of list) {
      if (cell.r < 0.18) continue;
      const attrs = 1 + Math.floor(hash(cell.gx, cell.gy, 5) * 3);
      const ops = 1 + Math.floor(hash(cell.gx, cell.gy, 6) * 2);
      const bw = (140 + hash(cell.gx, cell.gy, 7) * 50) * u;
      const bh = (34 + attrs * 16 + ops * 16 + 16) * u;
      boxes.set(`${cell.gx},${cell.gy}`, { x: cell.x - bw / 2, y: cell.y - bh / 2, w: bw, h: bh, attrs, ops, cell, abstract: hash(cell.gx, cell.gy, 8) > 0.8 });
    }
    c.lineWidth = this.lw(w);
    c.strokeStyle = rgba(colors.text, 0.3);
    for (const b of boxes.values()) {
      const { gx, gy } = b.cell;
      const right = boxes.get(`${gx + 1},${gy}`);
      if (right && hash(gx, gy, 3) > 0.35) {
        const [x1, y1] = edgeOf(b, right.x + right.w / 2, right.y + right.h / 2);
        const [x2, y2] = edgeOf(right, b.x + b.w / 2, b.y + b.h / 2);
        c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
        const kind = hash(gx, gy, 9);
        if (kind > 0.7) head(c, x1, y1, Math.atan2(y1 - y2, x1 - x2), 9 * u * SIZE, 'diamond', kind > 0.85 ? rgba(colors.text, 0.3) : colors.bg);
        else if (kind > 0.4) head(c, x2, y2, Math.atan2(y2 - y1, x2 - x1), 9 * u * SIZE, 'open');
      }
      const parent = boxes.get(`${gx},${gy - 1}`) ?? boxes.get(`${gx - 1},${gy - 1}`);
      if (parent && hash(gx, gy, 4) > 0.45) {
        const x1 = b.x + b.w / 2;
        const y1 = b.y;
        const x2 = parent.x + parent.w / 2;
        const y2 = parent.y + parent.h;
        const mid = (y1 + y2) / 2;
        polyline(c, [[x1, y1], [x1, mid], [x2, mid], [x2, y2 + 12 * u * SIZE]]);
        head(c, x2, y2, -Math.PI / 2, 12 * u * SIZE, 'hollow', colors.bg);
      }
    }
    for (const b of boxes.values()) {
      const hue = b.abstract ? colors.accent2 ?? colors.accent : colors.accent;
      c.fillStyle = rgba(hue, 0.1);
      c.strokeStyle = rgba(hue, 0.5);
      c.beginPath(); rr(c, b.x, b.y, b.w, b.h, 4 * u); c.fill(); c.stroke();
      c.fillStyle = rgba(hue, 0.18);
      c.fillRect(b.x, b.y, b.w, 34 * u);
      c.beginPath();
      const y1 = b.y + 34 * u;
      const y2 = y1 + b.attrs * 16 * u + 8 * u;
      c.moveTo(b.x, y1); c.lineTo(b.x + b.w, y1); c.moveTo(b.x, y2); c.lineTo(b.x + b.w, y2);
      c.stroke();
      c.fillStyle = rgba(colors.text, 0.45);
      bar(c, b.x + b.w * 0.25, b.y + 17 * u, b.w * 0.5, 6 * u);
      c.fillStyle = rgba(colors.text, 0.25);
      for (let i = 0; i < b.attrs; i++) bar(c, b.x + 10 * u, y1 + (12 + i * 16) * u, b.w * (0.4 + hash(b.cell.gx, i, 11) * 0.4), 4 * u);
      for (let i = 0; i < b.ops; i++) bar(c, b.x + 10 * u, y2 + (12 + i * 16) * u, b.w * (0.35 + hash(b.cell.gy, i, 12) * 0.45), 4 * u);
    }
  }

  /** Object boxes (underlined name, slot values) linked to each other. */
  objects(c, w, h, time, colors, u) {
    const { list } = drift(w, h, time, { cw: 270 * u, ch: 210 * u, vx: -8 * u, vy: 5 * u });
    const boxes = new Map();
    for (const cell of list) {
      if (cell.r < 0.22) continue;
      const slots = 1 + Math.floor(hash(cell.gx, cell.gy, 5) * 2);
      const bw = (120 + hash(cell.gx, cell.gy, 7) * 40) * u;
      const bh = (32 + slots * 16 + 10) * u;
      boxes.set(`${cell.gx},${cell.gy}`, { x: cell.x - bw / 2, y: cell.y - bh / 2, w: bw, h: bh, slots, cell });
    }
    c.lineWidth = this.lw(w);
    for (const b of boxes.values()) {
      for (const [dx, dy, k] of [[1, 0, 3], [0, 1, 4], [1, 1, 5]]) {
        const o = boxes.get(`${b.cell.gx + dx},${b.cell.gy + dy}`);
        if (!o || hash(b.cell.gx, b.cell.gy, k) < 0.5) continue;
        const [x1, y1] = edgeOf(b, o.x + o.w / 2, o.y + o.h / 2);
        const [x2, y2] = edgeOf(o, b.x + b.w / 2, b.y + b.h / 2);
        c.strokeStyle = rgba(colors.text, 0.3);
        c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
        // A link's role name: a short bar next to its far end.
        c.fillStyle = rgba(colors.text, 0.2);
        bar(c, x2 - (x2 - x1) * 0.18 + 4 * u, y2 - (y2 - y1) * 0.18 - 8 * u, 26 * u, 3 * u);
      }
    }
    for (const b of boxes.values()) {
      const hue = b.cell.r > 0.85 ? colors.accent2 ?? colors.accent : colors.accent;
      c.fillStyle = rgba(hue, 0.1);
      c.strokeStyle = rgba(hue, 0.5);
      c.beginPath(); rr(c, b.x, b.y, b.w, b.h, 3 * u); c.fill(); c.stroke();
      c.beginPath(); c.moveTo(b.x, b.y + 30 * u); c.lineTo(b.x + b.w, b.y + 30 * u); c.stroke();
      c.fillStyle = rgba(colors.text, 0.45);
      const nameW = b.w * 0.6;
      bar(c, b.x + (b.w - nameW) / 2, b.y + 14 * u, nameW, 5 * u);
      bar(c, b.x + (b.w - nameW) / 2, b.y + 21 * u, nameW, 1.4 * u * SIZE); // underlined: an instance
      c.fillStyle = rgba(colors.text, 0.25);
      for (let i = 0; i < b.slots; i++) {
        const y = b.y + (42 + i * 16) * u;
        bar(c, b.x + 10 * u, y, b.w * 0.3, 4 * u);
        bar(c, b.x + b.w * 0.45, y, b.w * 0.12, 1.5 * u);
        bar(c, b.x + b.w * 0.62, y, b.w * 0.28, 4 * u);
      }
    }
  }

  /** ER tables (a key column and fields) joined by crow's-foot relationships. */
  erd(c, w, h, time, colors, u) {
    const { list } = drift(w, h, time, { cw: 340 * u, ch: 280 * u, vx: 11 * u, vy: -2 * u });
    const tables = new Map();
    for (const cell of list) {
      if (cell.r < 0.2) continue;
      const rows = 3 + Math.floor(hash(cell.gx, cell.gy, 5) * 3);
      const bw = (150 + hash(cell.gx, cell.gy, 7) * 40) * u;
      const bh = (30 + rows * 18 + 6) * u;
      tables.set(`${cell.gx},${cell.gy}`, { x: cell.x - bw / 2, y: cell.y - bh / 2, w: bw, h: bh, rows, cell });
    }
    c.lineWidth = this.lw(w);
    const s = 10 * u * SIZE;
    for (const t of tables.values()) {
      const o = tables.get(`${t.cell.gx + 1},${t.cell.gy}`) ?? tables.get(`${t.cell.gx + 1},${t.cell.gy + 1}`);
      if (!o || hash(t.cell.gx, t.cell.gy, 3) < 0.3) continue;
      const y1 = t.y + (30 + 18 * (1 + Math.floor(hash(t.cell.gx, 1, 1) * (t.rows - 1))) - 9) * u;
      const y2 = o.y + (30 + 9) * u;
      const x1 = t.x + t.w;
      const x2 = o.x;
      const mid = (x1 + x2) / 2;
      c.strokeStyle = rgba(colors.text, 0.32);
      polyline(c, [[x1, y1], [mid, y1], [mid, y2], [x2, y2]]);
      // One (two ticks) at the referenced key, many (a crow's foot) at the foreign key.
      c.beginPath();
      c.moveTo(x2 - s * 0.8, y2 - s * 0.6); c.lineTo(x2 - s * 0.8, y2 + s * 0.6);
      c.moveTo(x2 - s * 1.3, y2 - s * 0.6); c.lineTo(x2 - s * 1.3, y2 + s * 0.6);
      c.moveTo(x1 + s * 1.2, y1); c.lineTo(x1, y1 - s * 0.7); c.moveTo(x1 + s * 1.2, y1); c.lineTo(x1, y1 + s * 0.7);
      c.stroke();
    }
    for (const t of tables.values()) {
      c.fillStyle = rgba(colors.accent, 0.09);
      c.strokeStyle = rgba(colors.accent, 0.5);
      c.beginPath(); rr(c, t.x, t.y, t.w, t.h, 5 * u); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.accent, 0.24);
      c.fillRect(t.x, t.y, t.w, 30 * u);
      c.fillStyle = rgba(colors.text, 0.5);
      bar(c, t.x + 12 * u, t.y + 15 * u, t.w * 0.45, 6 * u);
      for (let i = 0; i < t.rows; i++) {
        const y = t.y + (30 + 18 * i + 9) * u;
        if (i) { c.strokeStyle = rgba(colors.accent, 0.14); c.beginPath(); c.moveTo(t.x, y - 9 * u); c.lineTo(t.x + t.w, y - 9 * u); c.stroke(); }
        if (i === 0) { // the key: a little key shape
          c.strokeStyle = rgba(colors.danger ?? colors.accent, 0.6);
          c.beginPath(); c.arc(t.x + 14 * u, y, 3.5 * u, 0, Math.PI * 2); c.moveTo(t.x + 17.5 * u, y); c.lineTo(t.x + 25 * u, y); c.stroke();
        }
        c.fillStyle = rgba(colors.text, i ? 0.24 : 0.36);
        bar(c, t.x + 32 * u, y, t.w * (0.3 + hash(t.cell.gx, i, 13) * 0.25), 4 * u);
        c.fillStyle = rgba(colors.text, 0.15);
        bar(c, t.x + t.w * 0.72, y, t.w * 0.18, 4 * u);
      }
    }
  }

  /** Components with provided (ball) and required (socket) interfaces, assembled in a chain. */
  components(c, w, h, time, colors, u) {
    const { list } = drift(w, h, time, { cw: 340 * u, ch: 230 * u, vx: 0, vy: -8 * u });
    const parts = new Map();
    for (const cell of list) {
      if (cell.r < 0.15) continue;
      const bw = (150 + hash(cell.gx, cell.gy, 7) * 30) * u;
      const bh = (70 + hash(cell.gx, cell.gy, 8) * 20) * u;
      parts.set(`${cell.gx},${cell.gy}`, { x: cell.x - bw / 2, y: cell.y - bh / 2, w: bw, h: bh, cell });
    }
    c.lineWidth = this.lw(w);
    const ball = 8 * u * SIZE;
    for (const p of parts.values()) {
      const cy = p.y + p.h / 2;
      const next = parts.get(`${p.cell.gx + 1},${p.cell.gy}`);
      // Provided interface on the right: a ball on a stem; the next component's socket takes it.
      const bx = p.x + p.w + 26 * u;
      c.strokeStyle = rgba(colors.accent, 0.5);
      c.beginPath(); c.moveTo(p.x + p.w, cy); c.lineTo(bx - ball, cy); c.stroke();
      c.beginPath(); c.arc(bx, cy, ball, 0, Math.PI * 2); c.stroke();
      if (next) {
        const ny = next.y + next.h / 2;
        const sx = next.x - 26 * u;
        c.strokeStyle = rgba(colors.text, 0.28);
        polyline(c, [[bx + ball, cy], [(bx + sx) / 2, cy], [(bx + sx) / 2, ny], [sx - ball * 1.5, ny]]);
        c.strokeStyle = rgba(colors.accent, 0.5);
        c.beginPath(); c.arc(sx, ny, ball * 1.5, Math.PI / 2, Math.PI * 1.5); c.stroke();
        c.beginPath(); c.moveTo(sx, ny); c.lineTo(next.x, ny); c.stroke();
      }
    }
    for (const p of parts.values()) {
      c.fillStyle = rgba(colors.accent, 0.1);
      c.strokeStyle = rgba(colors.accent, 0.5);
      c.beginPath(); rr(c, p.x, p.y, p.w, p.h, 4 * u); c.fill(); c.stroke();
      // The component icon in the corner.
      const ix = p.x + p.w - 28 * u;
      const iy = p.y + 10 * u;
      c.beginPath(); c.rect(ix + 4 * u, iy, 16 * u, 20 * u); c.rect(ix, iy + 4 * u, 8 * u, 4 * u); c.rect(ix, iy + 12 * u, 8 * u, 4 * u); c.stroke();
      c.fillStyle = rgba(colors.text, 0.2);
      bar(c, p.x + p.w * 0.2, p.y + p.h * 0.36, p.w * 0.4, 3.5 * u); // «component»
      c.fillStyle = rgba(colors.text, 0.45);
      bar(c, p.x + p.w * 0.15, p.y + p.h * 0.6, p.w * 0.5, 6 * u);
    }
  }

  /** Packages (tabbed folders) holding small classes, with dashed dependencies between them. */
  packages(c, w, h, time, colors, u) {
    const { list } = drift(w, h, time, { cw: 370 * u, ch: 290 * u, vx: -9 * u, vy: -3 * u });
    const packs = new Map();
    for (const cell of list) {
      if (cell.r < 0.15) continue;
      const bw = (190 + hash(cell.gx, cell.gy, 7) * 60) * u;
      const bh = (120 + hash(cell.gx, cell.gy, 8) * 40) * u;
      packs.set(`${cell.gx},${cell.gy}`, { x: cell.x - bw / 2, y: cell.y - bh / 2 + 10 * u, w: bw, h: bh, cell });
    }
    c.lineWidth = this.lw(w);
    c.setLineDash([7 * u, 5 * u]);
    c.strokeStyle = rgba(colors.text, 0.3);
    const ends = [];
    for (const p of packs.values()) {
      for (const [dx, dy, k] of [[1, 0, 3], [0, 1, 4]]) {
        const o = packs.get(`${p.cell.gx + dx},${p.cell.gy + dy}`);
        if (!o || hash(p.cell.gx, p.cell.gy, k) < 0.4) continue;
        const [x1, y1] = edgeOf(p, o.x + o.w / 2, o.y + o.h / 2);
        const [x2, y2] = edgeOf(o, p.x + p.w / 2, p.y + p.h / 2);
        c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
        ends.push([x2, y2, Math.atan2(y2 - y1, x2 - x1)]);
      }
    }
    c.setLineDash([]);
    for (const [x, y, a] of ends) head(c, x, y, a, 10 * u * SIZE, 'open');
    for (const p of packs.values()) {
      const hue = p.cell.r > 0.8 ? colors.accent2 ?? colors.accent : colors.accent;
      c.fillStyle = rgba(hue, 0.09);
      c.strokeStyle = rgba(hue, 0.5);
      c.beginPath(); c.rect(p.x, p.y - 20 * u, p.w * 0.38, 20 * u); c.fill(); c.stroke();
      c.beginPath(); c.rect(p.x, p.y, p.w, p.h); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.text, 0.42);
      bar(c, p.x + 10 * u, p.y - 10 * u, p.w * 0.25, 5 * u);
      const inner = 1 + Math.floor(hash(p.cell.gx, p.cell.gy, 9) * 3);
      for (let i = 0; i < inner; i++) {
        const bw = p.w / inner - 20 * u;
        const x = p.x + 12 * u + i * (bw + 10 * u);
        const y = p.y + 24 * u + hash(p.cell.gx, i, 3) * p.h * 0.2;
        c.fillStyle = rgba(hue, 0.12);
        c.strokeStyle = rgba(hue, 0.38);
        c.beginPath(); c.rect(x, y, bw - 4 * u, 46 * u); c.fill(); c.stroke();
        c.beginPath(); c.moveTo(x, y + 18 * u); c.lineTo(x + bw - 4 * u, y + 18 * u); c.stroke();
        c.fillStyle = rgba(colors.text, 0.3);
        bar(c, x + bw * 0.2, y + 9 * u, bw * 0.5, 4 * u);
      }
    }
  }

  /** Deployment nodes (3D boxes) holding artifacts, joined by communication paths. */
  deployment(c, w, h, time, colors, u) {
    const { list } = drift(w, h, time, { cw: 350 * u, ch: 270 * u, vx: 7 * u, vy: -5 * u });
    const nodes = new Map();
    for (const cell of list) {
      if (cell.r < 0.2) continue;
      const bw = (160 + hash(cell.gx, cell.gy, 7) * 50) * u;
      const bh = (100 + hash(cell.gx, cell.gy, 8) * 30) * u;
      nodes.set(`${cell.gx},${cell.gy}`, { x: cell.x - bw / 2, y: cell.y - bh / 2, w: bw, h: bh, cell });
    }
    const d = 16 * u;
    c.lineWidth = this.lw(w);
    for (const n of nodes.values()) {
      for (const [dx, dy, k] of [[1, 0, 3], [0, 1, 4]]) {
        const o = nodes.get(`${n.cell.gx + dx},${n.cell.gy + dy}`);
        if (!o || hash(n.cell.gx, n.cell.gy, k) < 0.35) continue;
        const [x1, y1] = edgeOf(n, o.x + o.w / 2, o.y + o.h / 2);
        const [x2, y2] = edgeOf(o, n.x + n.w / 2, n.y + n.h / 2);
        c.strokeStyle = rgba(colors.text, 0.3);
        c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
        const f = (time * 0.2 + n.cell.r) % 1;
        token(c, x1 + (x2 - x1) * f, y1 + (y2 - y1) * f, 2.4 * u * SIZE, colors.accent);
      }
    }
    for (const n of nodes.values()) {
      const { x, y, w: bw, h: bh } = n;
      c.strokeStyle = rgba(colors.accent, 0.5);
      c.fillStyle = rgba(colors.accent, 0.16);
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + d, y - d); c.lineTo(x + bw + d, y - d); c.lineTo(x + bw, y); c.closePath(); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.accent, 0.22);
      c.beginPath(); c.moveTo(x + bw, y); c.lineTo(x + bw + d, y - d); c.lineTo(x + bw + d, y + bh - d); c.lineTo(x + bw, y + bh); c.closePath(); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.accent, 0.08);
      c.beginPath(); c.rect(x, y, bw, bh); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.text, 0.42);
      bar(c, x + 12 * u, y + 16 * u, bw * 0.45, 5 * u);
      // An artifact: a page with a folded corner.
      const ax = x + 14 * u;
      const ay = y + 32 * u;
      const aw = bw * 0.55;
      const ah = bh - 46 * u;
      const fold = 10 * u;
      c.strokeStyle = rgba(colors.accent2 ?? colors.accent, 0.5);
      c.fillStyle = rgba(colors.accent2 ?? colors.accent, 0.1);
      c.beginPath(); c.moveTo(ax, ay); c.lineTo(ax + aw - fold, ay); c.lineTo(ax + aw, ay + fold); c.lineTo(ax + aw, ay + ah); c.lineTo(ax, ay + ah); c.closePath(); c.fill(); c.stroke();
      c.beginPath(); c.moveTo(ax + aw - fold, ay); c.lineTo(ax + aw - fold, ay + fold); c.lineTo(ax + aw, ay + fold); c.stroke();
      c.fillStyle = rgba(colors.text, 0.25);
      bar(c, ax + 8 * u, ay + ah / 2, aw * 0.6, 4 * u);
    }
  }

  // ───────────────────────── behaviour diagrams

  /** Use case ovals inside a system boundary, actors at the sides, «include» arrows between cases. */
  usecases(c, w, h, time, colors, u) {
    const S = SIZE;
    c.lineWidth = this.lw(w);
    const left = w * 0.22;
    const right = w * 0.78;
    c.strokeStyle = rgba(colors.accent, 0.35);
    c.fillStyle = rgba(colors.accent, 0.04);
    c.beginPath(); rr(c, left, h * 0.08, right - left, h * 0.84, 10 * u); c.fill(); c.stroke();
    c.fillStyle = rgba(colors.text, 0.35);
    bar(c, left + 20 * u, h * 0.08 + 22 * u, 120 * u, 6 * u);
    const cases = this.items.map((p, i) => ({
      x: left + (right - left) * (0.2 + 0.6 * ((i % 3) / 2)) + Math.sin(time * 0.2 + p.h * 6) * 24 * u,
      y: h * (0.22 + 0.6 * (Math.floor(i / 3) / 2)) + Math.cos(time * 0.17 + p.v * 6) * 16 * u,
      rx: (78 + p.s * 20) * u, ry: 30 * u, p,
    }));
    const actors = [0, 1, 2, 3].map((i) => {
      const side = i < 2 ? 0 : 1;
      return { x: side ? w * 0.89 : w * 0.11, y: h * (0.3 + (i % 2) * 0.38) + Math.sin(time * 0.4 + i * 2) * 10 * u, side };
    });
    c.strokeStyle = rgba(colors.text, 0.28);
    actors.forEach((a, i) => {
      const near = cases.filter((k) => (a.side ? k.x > (left + right) / 2 : k.x < (left + right) / 2) || hash(i, cases.indexOf(k)) > 0.85)
        .sort((m, n) => Math.hypot(m.x - a.x, m.y - a.y) - Math.hypot(n.x - a.x, n.y - a.y)).slice(0, 2);
      for (const k of near) { c.beginPath(); c.moveTo(a.x + (a.side ? -14 : 14) * u, a.y); c.lineTo(k.x + (a.side ? k.rx : -k.rx), k.y); c.stroke(); }
    });
    // «include»: dashed open arrows from a case to the one below it.
    c.setLineDash([6 * u, 5 * u]);
    const heads = [];
    for (let i = 0; i + 3 < cases.length; i += 2) {
      const a = cases[i];
      const b = cases[i + 3];
      c.beginPath(); c.moveTo(a.x, a.y + a.ry); c.lineTo(b.x, b.y - b.ry); c.stroke();
      heads.push([b.x, b.y - b.ry, Math.atan2(b.y - b.ry - a.y - a.ry, b.x - a.x)]);
    }
    c.setLineDash([]);
    for (const [x, y, ang] of heads) head(c, x, y, ang, 9 * u * S, 'open');
    for (const k of cases) {
      const hue = k.p.z > 0.8 ? colors.accent2 ?? colors.accent : colors.accent;
      c.fillStyle = rgba(hue, 0.12);
      c.strokeStyle = rgba(hue, 0.5);
      c.beginPath(); c.ellipse(k.x, k.y, k.rx, k.ry, 0, 0, Math.PI * 2); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.text, 0.38);
      bar(c, k.x - k.rx * 0.5, k.y, k.rx, 5 * u);
    }
    // Stick figures.
    c.strokeStyle = rgba(colors.text, 0.5);
    c.lineWidth = this.lw(w) * 1.3;
    for (const a of actors) {
      const s = 1.3 * u;
      c.beginPath();
      c.arc(a.x, a.y - 22 * s, 8 * s, 0, Math.PI * 2);
      c.moveTo(a.x, a.y - 14 * s); c.lineTo(a.x, a.y + 8 * s);
      c.moveTo(a.x - 13 * s, a.y - 6 * s); c.lineTo(a.x + 13 * s, a.y - 6 * s);
      c.moveTo(a.x, a.y + 8 * s); c.lineTo(a.x - 10 * s, a.y + 24 * s);
      c.moveTo(a.x, a.y + 8 * s); c.lineTo(a.x + 10 * s, a.y + 24 * s);
      c.stroke();
      c.fillStyle = rgba(colors.text, 0.3);
      bar(c, a.x - 18 * s, a.y + 36 * s, 36 * s, 4 * u);
    }
  }

  /** A sequence diagram scrolling up: lifelines with their heads, messages running between them. */
  sequence(c, w, h, time, colors) {
    const lanes = Math.max(4, Math.min(8, Math.round(w / 220)));
    const laneW = w / lanes;
    const unit = Math.min(laneW, h / 8);
    const scale = Math.max(1, w / 1400) * SIZE;
    const headW = unit * 0.9;
    const headH = unit * 0.34;
    const xOf = (lane) => (lane + 0.5) * laneW;
    // The heads stay at the top; the lifelines are dashed and the dashes run upwards.
    c.lineWidth = scale;
    c.setLineDash([6 * scale, 6 * scale]);
    c.lineDashOffset = time * 14 * scale;
    c.strokeStyle = rgba(colors.text, 0.18);
    c.beginPath();
    for (let lane = 0; lane < lanes; lane++) { c.moveTo(xOf(lane), headH * 2.6); c.lineTo(xOf(lane), h); }
    c.stroke();
    c.setLineDash([]);
    c.lineDashOffset = 0;
    for (let lane = 0; lane < lanes; lane++) {
      c.fillStyle = rgba(colors.accent, 0.16);
      c.strokeStyle = rgba(colors.accent, 0.5);
      c.beginPath();
      rr(c, xOf(lane) - headW / 2, headH * 0.6, headW, headH * 2, headH * 0.3);
      c.fill();
      c.stroke();
      c.fillStyle = rgba(colors.text, 0.4);
      bar(c, xOf(lane) - headW * 0.3, headH * 1.6, headW * 0.6, headH * 0.3);
    }
    // Messages: one every `gap` px, scrolling up; each runs from one lifeline to another.
    const gap = unit * 0.55;
    const top = headH * 3.2;
    const shift = (time * 18) % gap;
    const first = Math.floor((time * 18) / gap);
    for (let i = 0; top + i * gap - shift < h + gap; i++) {
      const y = top + i * gap - shift;
      if (y < top) continue;
      const n = first + i;
      const from = Math.floor(hash(n, 1) * lanes);
      let to = Math.floor(hash(n, 2) * (lanes - 1));
      if (to >= from) to += 1;
      const reply = hash(n, 3) > 0.7;
      const x1 = xOf(from);
      const x2 = xOf(to);
      const dir = Math.sign(x2 - x1);
      const fade = Math.min(1, (y - top) / gap) * Math.min(1, (h - y) / gap);
      c.strokeStyle = rgba(reply ? colors.text : colors.accent, 0.42 * fade);
      c.fillStyle = c.strokeStyle;
      c.setLineDash(reply ? [5 * scale, 4 * scale] : []);
      c.beginPath();
      c.moveTo(x1, y);
      c.lineTo(x2 - dir * 2 * scale, y);
      c.stroke();
      c.setLineDash([]);
      const a = 7 * scale;
      c.beginPath();
      c.moveTo(x2, y);
      c.lineTo(x2 - dir * a, y - a * 0.55);
      c.lineTo(x2 - dir * a, y + a * 0.55);
      c.closePath();
      if (reply) c.stroke(); else c.fill();
      c.fillStyle = rgba(colors.text, 0.22 * fade);
      bar(c, Math.min(x1, x2) + Math.abs(x2 - x1) * 0.3, y - 6 * scale, Math.abs(x2 - x1) * 0.35, 3 * scale);
      if (hash(n, 5) > 0.55) token(c, x1 + (x2 - x1) * ((time * 0.6 + hash(n, 4)) % 1), y, 2.6 * scale, colors.accent);
    }
  }

  /** A state machine: states on a loop, transitions between them, a token moving from state to state. */
  states(c, w, h, time, colors, u) {
    const N = 7;
    const cx = w / 2;
    const cy = h / 2;
    const turn = time * 0.02;
    const pos = Array.from({ length: N }, (_, i) => {
      const a = turn + (i / N) * Math.PI * 2;
      return [cx + Math.cos(a) * w * 0.36, cy + Math.sin(a) * h * 0.33];
    });
    const sw = 150 * u;
    const sh = 64 * u;
    const step = time * 0.22;
    const current = Math.floor(step) % N;
    const f = step - Math.floor(step);
    const curve = (a, b, bulge) => {
      const mx = (a[0] + b[0]) / 2;
      const my = (a[1] + b[1]) / 2;
      const nx = -(b[1] - a[1]);
      const ny = b[0] - a[0];
      const len = Math.hypot(nx, ny) || 1;
      return [mx + (nx / len) * bulge, my + (ny / len) * bulge];
    };
    const quad = (a, q, b, t) => [(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * q[0] + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * q[1] + t * t * b[1]];
    c.lineWidth = this.lw(w);
    const transitions = [];
    for (let i = 0; i < N; i++) transitions.push([i, (i + 1) % N, -50 * u]);
    transitions.push([0, 3, 30 * u], [4, 1, 30 * u], [5, 2, -20 * u]);
    for (const [i, j, bulge] of transitions) {
      const box = (k) => ({ x: pos[k][0] - sw / 2, y: pos[k][1] - sh / 2, w: sw, h: sh });
      const q = curve(pos[i], pos[j], bulge);
      const a = edgeOf(box(i), q[0], q[1]);
      const b = edgeOf(box(j), q[0], q[1]);
      c.strokeStyle = rgba(colors.text, 0.3);
      c.beginPath(); c.moveTo(a[0], a[1]); c.quadraticCurveTo(q[0], q[1], b[0], b[1]); c.stroke();
      head(c, b[0], b[1], Math.atan2(b[1] - q[1], b[0] - q[0]), 10 * u * SIZE, 'open');
      c.fillStyle = rgba(colors.text, 0.2);
      bar(c, q[0] - 22 * u, q[1] - 8 * u, 44 * u, 3.5 * u);
      if (i === current && j === (current + 1) % N) { const [tx, ty] = quad(a, q, b, f); token(c, tx, ty, 4 * u * SIZE, colors.accent); }
    }
    pos.forEach(([x, y], i) => {
      const active = i === current && f < 0.15 ? 1 - f / 0.15 : i === (current + 1) % N && f > 0.92 ? (f - 0.92) / 0.08 : 0;
      c.fillStyle = rgba(colors.accent, 0.1 + 0.25 * active);
      c.strokeStyle = rgba(colors.accent, 0.5 + 0.3 * active);
      c.beginPath(); rr(c, x - sw / 2, y - sh / 2, sw, sh, 20 * u); c.fill(); c.stroke();
      c.beginPath(); c.moveTo(x - sw / 2, y - sh / 2 + 26 * u); c.lineTo(x + sw / 2, y - sh / 2 + 26 * u); c.stroke();
      c.fillStyle = rgba(colors.text, 0.45);
      bar(c, x - sw * 0.25, y - sh / 2 + 13 * u, sw * 0.5, 5 * u);
      c.fillStyle = rgba(colors.text, 0.22);
      bar(c, x - sw * 0.35, y + 12 * u, sw * 0.55, 3.5 * u);
    });
    // Initial state pointing at the first state, final state off the fourth.
    const [x0, y0] = pos[0];
    const ix = x0 - sw * 0.9;
    c.fillStyle = rgba(colors.text, 0.6);
    c.beginPath(); c.arc(ix, y0 - sh, 9 * u, 0, Math.PI * 2); c.fill();
    c.strokeStyle = rgba(colors.text, 0.3);
    c.beginPath(); c.moveTo(ix, y0 - sh); c.lineTo(x0 - sw / 2, y0 - sh / 4); c.stroke();
    const [x3, y3] = pos[3];
    c.strokeStyle = rgba(colors.text, 0.5);
    c.beginPath(); c.arc(x3 + sw * 0.9, y3 + sh, 11 * u, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.arc(x3 + sw * 0.9, y3 + sh, 6 * u, 0, Math.PI * 2); c.fill();
  }

  /** Activity lanes: actions, decisions and forks flowing down their partitions, tokens running along. */
  activity(c, w, h, time, colors, u) {
    const lanes = Math.max(3, Math.min(6, Math.round(w / (380 * u))));
    const lw = w / lanes;
    const gap = 130 * u;
    const v = 16 * u;
    const offset = time * v;
    const top = 50 * u;
    c.lineWidth = this.lw(w);
    for (let l = 1; l < lanes; l++) {
      c.strokeStyle = rgba(colors.text, 0.16);
      c.beginPath(); c.moveTo(l * lw, 0); c.lineTo(l * lw, h); c.stroke();
    }
    const nodeAt = (l, n) => {
      const r = hash(l, n, 7);
      return { kind: r < 0.12 ? 'none' : r < 0.32 ? 'decision' : r < 0.42 ? 'fork' : 'action', x: (l + 0.5) * lw, y: top + n * gap - offset };
    };
    const first = Math.floor(offset / gap) - 1;
    const last = Math.floor((offset + h) / gap) + 1;
    const size = (k) => (k.kind === 'action' ? [130 * u, 46 * u] : k.kind === 'decision' ? [52 * u, 52 * u] : k.kind === 'fork' ? [110 * u, 8 * u] : [0, 0]);
    for (let l = 0; l < lanes; l++) {
      for (let n = first; n <= last; n++) {
        const a = nodeAt(l, n);
        if (a.kind === 'none') continue;
        let m = n + 1;
        while (nodeAt(l, m).kind === 'none' && m < n + 4) m++;
        const b = nodeAt(l, m);
        const [, ah] = size(a);
        const [, bh] = size(b);
        c.strokeStyle = rgba(colors.text, 0.3);
        c.beginPath(); c.moveTo(a.x, a.y + ah / 2); c.lineTo(b.x, b.y - bh / 2); c.stroke();
        head(c, b.x, b.y - bh / 2, Math.PI / 2, 9 * u * SIZE, 'filled', rgba(colors.text, 0.3));
        const t = (time * 0.35 + hash(l, n, 3)) % 1;
        if (hash(l, n, 4) > 0.5) token(c, a.x, a.y + ah / 2 + (b.y - bh / 2 - a.y - ah / 2) * t, 3 * u * SIZE, colors.accent);
        // A decision's other branch goes to the next lane.
        if (a.kind === 'decision' && l + 1 < lanes) {
          const o = nodeAt(l + 1, n + 1);
          if (o.kind !== 'none') {
            const [ow] = size(o);
            polyline(c, [[a.x + 26 * u, a.y], [o.x - ow / 2 - 30 * u, a.y], [o.x - ow / 2 - 30 * u, o.y], [o.x - ow / 2, o.y]]);
            head(c, o.x - ow / 2, o.y, 0, 9 * u * SIZE, 'open');
          }
        }
      }
      for (let n = first; n <= last; n++) {
        const a = nodeAt(l, n);
        const [aw, ah] = size(a);
        const hue = hash(l, n, 8) > 0.85 ? colors.accent2 ?? colors.accent : colors.accent;
        c.fillStyle = rgba(hue, 0.13);
        c.strokeStyle = rgba(hue, 0.5);
        if (a.kind === 'action') {
          c.beginPath(); rr(c, a.x - aw / 2, a.y - ah / 2, aw, ah, 16 * u); c.fill(); c.stroke();
          c.fillStyle = rgba(colors.text, 0.38);
          bar(c, a.x - aw * 0.3, a.y, aw * 0.6, 5 * u);
        } else if (a.kind === 'decision') {
          c.beginPath(); c.moveTo(a.x, a.y - ah / 2); c.lineTo(a.x + aw / 2, a.y); c.lineTo(a.x, a.y + ah / 2); c.lineTo(a.x - aw / 2, a.y); c.closePath(); c.fill(); c.stroke();
        } else if (a.kind === 'fork') {
          c.fillStyle = rgba(colors.text, 0.5);
          c.fillRect(a.x - aw / 2, a.y - ah / 2, aw, ah);
        }
      }
    }
    // Partition headers stay on top.
    for (let l = 0; l < lanes; l++) {
      c.fillStyle = colors.bg;
      c.fillRect(l * lw, 0, lw, 34 * u);
      c.fillStyle = rgba(colors.accent, 0.16);
      c.fillRect(l * lw, 0, lw, 34 * u);
      c.fillStyle = rgba(colors.text, 0.42);
      bar(c, l * lw + lw * 0.3, 17 * u, lw * 0.4, 6 * u);
    }
  }

  /** Flowchart boxes and diamonds drifting by, joined by right-angle connectors. */
  flowchart(c, w, h, time, colors) {
    const cols = 6;
    const rowsN = Math.ceil(this.items.length / cols);
    const cw = w / cols;
    const rh = h / rowsN;
    const points = [];
    c.lineWidth = Math.max(1, w / 1400) * SIZE;
    this.items.forEach((p, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const sway = Math.sin(time * 0.25 * (0.4 + p.v) + p.h * 6) * cw * 0.12;
      const x = (col + 0.5) * cw + sway;
      const y = ((row + 0.5) * rh + time * 6 * (0.5 + p.v * 0.2)) % (h + rh) - rh / 2;
      const size = Math.min(cw, rh) * (0.18 + p.s * 0.12);
      points.push({ x, y, size });
      c.fillStyle = rgba(p.h > 0.8 ? colors.danger ?? colors.accent : colors.accent, 0.16);
      c.strokeStyle = rgba(colors.accent, 0.45);
      c.beginPath();
      if (p.z < 0.3) { c.moveTo(x, y - size); c.lineTo(x + size * 1.3, y); c.lineTo(x, y + size); c.lineTo(x - size * 1.3, y); c.closePath(); }
      else if (p.z < 0.45) c.ellipse(x, y, size * 1.4, size * 0.7, 0, 0, Math.PI * 2);
      else rr(c, x - size * 1.4, y - size * 0.7, size * 2.8, size * 1.4, size * 0.25);
      c.fill();
      c.stroke();
    });
    c.strokeStyle = rgba(colors.text, 0.16);
    for (let i = 0; i + cols < points.length; i++) {
      const a = points[i];
      const b = points[i + cols];
      if (b.y < a.y) continue;
      c.beginPath();
      c.moveTo(a.x, a.y + a.size * 0.8);
      c.lineTo(a.x, (a.y + b.y) / 2);
      c.lineTo(b.x, (a.y + b.y) / 2);
      c.lineTo(b.x, b.y - b.size * 0.8);
      c.stroke();
    }
  }

  /** A BPMN pool with lanes: events, tasks and gateways scrolling by, tokens following the flows. */
  bpmn(c, w, h, time, colors, u) {
    const lanes = Math.max(2, Math.min(4, Math.round(h / (260 * u))));
    const band = 40 * u;
    const top = 30 * u;
    const lh = (h - top * 2) / lanes;
    const sp = 210 * u;
    const off = time * 18 * u;
    c.lineWidth = this.lw(w);
    c.strokeStyle = rgba(colors.accent, 0.35);
    c.strokeRect(10 * u, top, w - 20 * u, h - top * 2);
    for (let l = 1; l < lanes; l++) { c.beginPath(); c.moveTo(10 * u + band, top + l * lh); c.lineTo(w - 10 * u, top + l * lh); c.stroke(); }
    const el = (l, k) => {
      const r = hash(l, k, 5);
      return { kind: r < 0.12 ? 'none' : r < 0.32 ? 'gateway' : r < 0.45 ? 'event' : 'task', x: 10 * u + band + 60 * u + k * sp - off, y: top + (l + 0.5) * lh };
    };
    const half = (e) => (e.kind === 'task' ? 62 * u : e.kind === 'gateway' ? 26 * u : 18 * u);
    const first = Math.floor(off / sp) - 1;
    const last = Math.floor((off + w) / sp) + 1;
    for (let l = 0; l < lanes; l++) {
      for (let k = first; k <= last; k++) {
        const a = el(l, k);
        if (a.kind === 'none') continue;
        let m = k + 1;
        while (el(l, m).kind === 'none' && m < k + 4) m++;
        const b = el(l, m);
        c.strokeStyle = rgba(colors.text, 0.32);
        c.beginPath(); c.moveTo(a.x + half(a), a.y); c.lineTo(b.x - half(b), b.y); c.stroke();
        head(c, b.x - half(b), b.y, 0, 9 * u * SIZE, 'filled', rgba(colors.text, 0.32));
        if (hash(l, k, 6) > 0.4) token(c, a.x + half(a) + (b.x - half(b) - a.x - half(a)) * ((time * 0.4 + hash(l, k)) % 1), a.y, 3 * u * SIZE, colors.accent);
        if (a.kind === 'gateway' && l + 1 < lanes) {
          const o = el(l + 1, k + 1);
          if (o.kind !== 'none') {
            polyline(c, [[a.x, a.y + 26 * u], [a.x, o.y], [o.x - half(o), o.y]]);
            head(c, o.x - half(o), o.y, 0, 9 * u * SIZE, 'filled', rgba(colors.text, 0.32));
          }
        }
      }
      for (let k = first; k <= last; k++) {
        const a = el(l, k);
        c.strokeStyle = rgba(colors.accent, 0.55);
        c.fillStyle = rgba(colors.accent, 0.12);
        if (a.kind === 'task') {
          c.beginPath(); rr(c, a.x - 62 * u, a.y - 34 * u, 124 * u, 68 * u, 10 * u); c.fill(); c.stroke();
          c.fillStyle = rgba(colors.text, 0.36);
          bar(c, a.x - 36 * u, a.y, 72 * u, 5 * u);
        } else if (a.kind === 'gateway') {
          c.beginPath(); c.moveTo(a.x, a.y - 26 * u); c.lineTo(a.x + 26 * u, a.y); c.lineTo(a.x, a.y + 26 * u); c.lineTo(a.x - 26 * u, a.y); c.closePath(); c.fill(); c.stroke();
          c.beginPath(); c.moveTo(a.x - 8 * u, a.y - 8 * u); c.lineTo(a.x + 8 * u, a.y + 8 * u); c.moveTo(a.x + 8 * u, a.y - 8 * u); c.lineTo(a.x - 8 * u, a.y + 8 * u); c.stroke();
        } else if (a.kind === 'event') {
          const end = hash(l, k, 9) > 0.6;
          c.lineWidth = this.lw(w) * (end ? 2.2 : 1);
          c.strokeStyle = rgba(end ? colors.danger ?? colors.accent : colors.accent2 ?? colors.accent, 0.6);
          c.beginPath(); c.arc(a.x, a.y, 18 * u, 0, Math.PI * 2); c.fill(); c.stroke();
          c.lineWidth = this.lw(w);
        }
      }
    }
    // The pool and lane names stay at the left edge.
    c.fillStyle = colors.bg;
    c.fillRect(10 * u, top, band, h - top * 2);
    c.fillStyle = rgba(colors.accent, 0.16);
    c.fillRect(10 * u, top, band, h - top * 2);
    c.strokeStyle = rgba(colors.accent, 0.35);
    c.strokeRect(10 * u, top, band, h - top * 2);
    c.fillStyle = rgba(colors.text, 0.4);
    for (let l = 0; l < lanes; l++) c.fillRect(10 * u + band / 2 - 3 * u, top + l * lh + lh * 0.3, 6 * u, lh * 0.4);
  }

  /** A timing diagram: state lines stepping between levels, scrolling left under a moving time cursor. */
  timing(c, w, h, time, colors, u) {
    const label = 150 * u;
    const rowH = 120 * u;
    const rows = Math.max(3, Math.floor((h - 60 * u) / rowH));
    const top = (h - rows * rowH - 30 * u) / 2;
    const seg = 90 * u;
    const off = time * 30 * u;
    c.lineWidth = this.lw(w);
    for (let r = 0; r < rows; r++) {
      const y0 = top + r * rowH;
      const levels = 2 + (r % 2);
      const level = (k) => Math.floor(hash(r, k, 3) * levels);
      const yOf = (lv) => y0 + rowH * 0.25 + (rowH * 0.5 * lv) / (levels - 1);
      c.strokeStyle = rgba(colors.text, 0.1);
      c.beginPath(); c.moveTo(label, y0 + rowH); c.lineTo(w, y0 + rowH); c.stroke();
      for (let lv = 0; lv < levels; lv++) {
        c.setLineDash([3 * u, 6 * u]);
        c.beginPath(); c.moveTo(label, yOf(lv)); c.lineTo(w, yOf(lv)); c.stroke();
      }
      c.setLineDash([]);
      const hue = r % 3 === 1 ? colors.accent2 ?? colors.accent : colors.accent;
      c.strokeStyle = rgba(hue, 0.6);
      c.lineWidth = this.lw(w) * 1.8;
      c.beginPath();
      const first = Math.floor((off) / seg);
      const last = Math.floor((off + w) / seg) + 1;
      for (let k = first; k <= last; k++) {
        const x = label + k * seg - off;
        const y = yOf(level(k));
        if (k === first) c.moveTo(Math.max(label, x), y);
        else c.lineTo(Math.max(label, x), yOf(level(k - 1)));
        c.lineTo(Math.max(label, x + 6 * u), y);
        c.lineTo(Math.max(label, x + seg), y);
      }
      c.stroke();
      c.lineWidth = this.lw(w);
      // The lifeline's name and its state names on the left.
      c.fillStyle = colors.bg;
      c.fillRect(0, y0, label, rowH);
      c.fillStyle = rgba(colors.accent, 0.12);
      c.fillRect(0, y0, label, rowH);
      c.fillStyle = rgba(colors.text, 0.42);
      bar(c, 14 * u, y0 + rowH / 2, 50 * u, 6 * u);
      c.fillStyle = rgba(colors.text, 0.22);
      for (let lv = 0; lv < levels; lv++) bar(c, label - 50 * u, yOf(lv), 38 * u, 3.5 * u);
    }
    // Time axis and a cursor sweeping across.
    const axis = top + rows * rowH + 12 * u;
    c.strokeStyle = rgba(colors.text, 0.3);
    c.beginPath(); c.moveTo(label, axis); c.lineTo(w, axis); c.stroke();
    for (let k = Math.floor(off / seg); k <= Math.floor((off + w) / seg) + 1; k++) {
      const x = label + k * seg - off;
      if (x < label) continue;
      c.beginPath(); c.moveTo(x, axis); c.lineTo(x, axis + 8 * u); c.stroke();
    }
    const cx = label + ((time * 0.06) % 1) * (w - label);
    c.strokeStyle = rgba(colors.danger ?? colors.accent, 0.45);
    c.setLineDash([6 * u, 4 * u]);
    c.beginPath(); c.moveTo(cx, top); c.lineTo(cx, axis); c.stroke();
    c.setLineDash([]);
  }

  /** A mind map: a central topic with branches swaying and growing out to their topics. */
  mindmap(c, w, h, time, colors, u) {
    const cx = w / 2;
    const cy = h / 2;
    const hues = [colors.accent, colors.accent2 ?? colors.text, colors.danger ?? colors.accent, colors.text];
    const B = 6;
    const reach = Math.min(w * 0.3, h * 0.36 * 1.6);
    c.lineCap = 'round';
    for (let i = 0; i < B; i++) {
      const a = time * 0.015 + (i / B) * Math.PI * 2 + Math.sin(time * 0.3 + i) * 0.05;
      const grow = 0.85 + 0.15 * Math.sin(time * 0.25 + i * 1.7);
      const hue = hues[i % hues.length];
      const ex = cx + Math.cos(a) * reach * grow;
      const ey = cy + Math.sin(a) * reach * grow * 0.62;
      c.strokeStyle = rgba(hue, 0.45);
      c.lineWidth = 7 * u * SIZE;
      c.beginPath(); c.moveTo(cx, cy); c.bezierCurveTo(cx + Math.cos(a) * reach * 0.4, cy, ex - Math.cos(a) * reach * 0.3, ey, ex, ey); c.stroke();
      const subs = 2 + (i % 2);
      for (let j = 0; j < subs; j++) {
        const b = a + (j - (subs - 1) / 2) * 0.55;
        const len = reach * (0.45 + 0.08 * Math.sin(time * 0.4 + i + j));
        const sx = ex + Math.cos(b) * len;
        const sy = ey + Math.sin(b) * len * 0.7;
        c.lineWidth = 3 * u * SIZE;
        c.strokeStyle = rgba(hue, 0.35);
        c.beginPath(); c.moveTo(ex, ey); c.quadraticCurveTo(ex + Math.cos(b) * len * 0.5, ey, sx, sy); c.stroke();
        // A sub-topic: its text sits on a short underline.
        const dir = Math.cos(b) >= 0 ? 1 : -1;
        c.lineWidth = 2 * u * SIZE;
        c.beginPath(); c.moveTo(sx, sy); c.lineTo(sx + dir * 70 * u, sy); c.stroke();
        c.fillStyle = rgba(colors.text, 0.3);
        bar(c, dir > 0 ? sx + 6 * u : sx - 64 * u, sy - 9 * u, 58 * u, 4 * u);
        for (let k = 0; k < 2; k++) {
          const lx = sx + dir * 70 * u;
          const ly = sy + (k ? 1 : -1) * 22 * u;
          c.strokeStyle = rgba(hue, 0.22);
          c.lineWidth = 1.5 * u * SIZE;
          c.beginPath(); c.moveTo(lx, sy); c.quadraticCurveTo(lx + dir * 20 * u, ly, lx + dir * 40 * u, ly); c.lineTo(lx + dir * 90 * u, ly); c.stroke();
        }
      }
      c.fillStyle = rgba(hue, 0.18);
      c.strokeStyle = rgba(hue, 0.55);
      c.lineWidth = this.lw(w);
      c.beginPath(); rr(c, ex - 60 * u, ey - 20 * u, 120 * u, 40 * u, 20 * u); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.text, 0.42);
      bar(c, ex - 36 * u, ey, 72 * u, 5 * u);
    }
    c.fillStyle = rgba(colors.accent, 0.3);
    c.strokeStyle = rgba(colors.accent, 0.7);
    c.lineWidth = this.lw(w) * 1.6;
    c.beginPath(); c.ellipse(cx, cy, 110 * u, 46 * u, 0, 0, Math.PI * 2); c.fill(); c.stroke();
    c.fillStyle = rgba(colors.text, 0.55);
    bar(c, cx - 55 * u, cy, 110 * u, 8 * u);
    c.lineCap = 'butt';
  }

  /**
   * A Git branch graph: commits flow left along the main and develop lines; feature branches split off
   * develop, gain a few commits and merge back; now and then develop is merged into main and tagged.
   */
  gitgraph(c, w, h, time, colors, u) {
    const lanes = Math.max(4, Math.min(7, Math.floor((h - 80 * u) / (110 * u)) + 1));
    const lh = Math.min(130 * u, (h - 120 * u) / (lanes - 1));
    const top = (h - (lanes - 1) * lh) / 2;
    const label = 130 * u;
    const seg = 74 * u;
    const off = time * 26 * u;
    const first = Math.floor(off / seg) - 16;
    const last = Math.floor((off + w) / seg) + 2;
    const xOf = (k) => label + k * seg - off;
    const yOf = (l) => top + l * lh;
    const hues = [colors.accent, colors.accent2 ?? colors.accent, colors.danger ?? colors.accent, colors.text];
    const hueOf = (l) => hues[l % hues.length];
    const lw = this.lw(w);
    const dot = 7 * u * SIZE;
    const curve = (x1, y1, x2, y2) => {
      c.beginPath();
      c.moveTo(x1, y1);
      c.bezierCurveTo(x1 + (x2 - x1) * 0.55, y1, x2 - (x2 - x1) * 0.55, y2, x2, y2);
      c.stroke();
    };
    const commit = (x, y, hue, merge = false) => {
      if (x < label - dot || x > w + dot) return;
      c.fillStyle = colors.bg;
      c.beginPath(); c.arc(x, y, dot * (merge ? 1.35 : 1), 0, Math.PI * 2); c.fill();
      c.fillStyle = rgba(hue, merge ? 0.25 : 0.55);
      c.strokeStyle = rgba(hue, 0.75);
      c.lineWidth = lw * 1.6;
      c.beginPath(); c.arc(x, y, dot * (merge ? 1.35 : 1), 0, Math.PI * 2); c.fill(); c.stroke();
      if (merge) { c.fillStyle = rgba(hue, 0.75); c.beginPath(); c.arc(x, y, dot * 0.5, 0, Math.PI * 2); c.fill(); }
    };
    // Feature branch of lane `l` (2 and below) in round `n`: splits off develop at slot s, merges back at slot e.
    const period = 13;
    const branch = (l, n) => {
      const s = n * period + Math.floor(hash(l, n, 1) * 4) + ((l * 3) % 5);
      return { s, e: s + 3 + Math.floor(hash(l, n, 2) * 4), on: hash(l, n, 4) > 0.2 };
    };
    const releases = (k) => k % 9 === 4;

    // The graph stays right of the branch names.
    c.save();
    c.beginPath(); c.rect(label, 0, w - label, h); c.clip();
    // The main and develop lines run across the whole picture.
    for (const l of [0, 1]) {
      c.strokeStyle = rgba(hueOf(l), 0.5);
      c.lineWidth = lw * 2.2;
      c.beginPath(); c.moveTo(label, yOf(l)); c.lineTo(w, yOf(l)); c.stroke();
    }
    // Releases: develop merged into main, with a tag above the merge commit.
    c.lineWidth = lw * 2.2;
    for (let k = first; k <= last; k++) {
      if (!releases(k)) continue;
      c.strokeStyle = rgba(hueOf(1), 0.5);
      curve(xOf(k - 1), yOf(1), xOf(k), yOf(0));
    }
    // Feature branches.
    const features = [];
    for (let l = 2; l < lanes; l++) {
      for (let n = Math.floor(first / period) - 1; n <= Math.floor(last / period) + 1; n++) {
        const b = branch(l, n);
        if (!b.on || xOf(b.e) < label - seg || xOf(b.s) > w + seg) continue;
        features.push({ l, ...b });
        const hue = hueOf(l);
        c.strokeStyle = rgba(hue, 0.5);
        c.lineWidth = lw * 2;
        curve(xOf(b.s), yOf(1), xOf(b.s + 1), yOf(l));
        c.beginPath(); c.moveTo(xOf(b.s + 1), yOf(l)); c.lineTo(xOf(b.e - 1), yOf(l)); c.stroke();
        curve(xOf(b.e - 1), yOf(l), xOf(b.e), yOf(1));
      }
    }
    // Commits: every slot of a feature branch, most slots of develop, the releases on main.
    for (let k = first; k <= last; k++) {
      if (releases(k)) {
        commit(xOf(k), yOf(0), hueOf(0), true);
        const x = xOf(k);
        if (x > label) {
          c.fillStyle = rgba(hueOf(0), 0.18);
          c.strokeStyle = rgba(hueOf(0), 0.55);
          c.lineWidth = lw;
          c.beginPath();
          c.moveTo(x - 4 * u, yOf(0) - 22 * u);
          c.lineTo(x + 4 * u, yOf(0) - 14 * u - dot);
          c.lineTo(x + 50 * u, yOf(0) - 14 * u - dot);
          c.lineTo(x + 50 * u, yOf(0) - 30 * u - dot);
          c.lineTo(x + 4 * u, yOf(0) - 30 * u - dot);
          c.closePath(); c.fill(); c.stroke();
          c.fillStyle = rgba(colors.text, 0.45);
          bar(c, x + 12 * u, yOf(0) - 22 * u - dot, 30 * u, 4 * u);
        }
      } else if (hash(0, k, 9) < 0.18) commit(xOf(k), yOf(0), hueOf(0));
      const merged = features.some((b) => b.e === k);
      if (merged) commit(xOf(k), yOf(1), hueOf(1), true);
      else if (features.some((b) => b.s === k) || hash(1, k, 9) < 0.55) commit(xOf(k), yOf(1), hueOf(1));
    }
    for (const b of features) {
      for (let k = b.s + 1; k <= b.e - 1; k++) {
        commit(xOf(k), yOf(b.l), hueOf(b.l));
        // The commit message as a short bar under the dot.
        const x = xOf(k);
        if (x > label && x < w) { c.fillStyle = rgba(colors.text, 0.2); bar(c, x - 16 * u, yOf(b.l) + dot + 12 * u, (20 + hash(b.l, k, 7) * 14) * u, 3 * u); }
      }
    }
    // A change travelling down develop faster than the graph scrolls (the CI build of the newest commit).
    token(c, label + ((time * 0.09) % 1) * (w - label), yOf(1), 4 * u * SIZE, hueOf(1));
    c.restore();
    // Branch names on the left, as in a Git client.
    for (let l = 0; l < lanes; l++) {
      const y = yOf(l);
      if (l >= 2 && !features.some((b) => b.l === l && xOf(b.s) <= label + seg * 0.5 && xOf(b.e) >= label)) continue;
      c.fillStyle = rgba(hueOf(l), 0.16);
      c.strokeStyle = rgba(hueOf(l), 0.5);
      c.lineWidth = lw;
      c.beginPath(); rr(c, 14 * u, y - 13 * u, label - 30 * u, 26 * u, 13 * u); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.text, 0.45);
      bar(c, 28 * u, y, (l < 2 ? 46 : 62) * u, 5 * u);
    }
  }

  /** A Gantt chart: task bars sliding along their rows past the "today" line, linked by dependencies. */
  gantt(c, w, h, time, colors, u) {
    const head0 = 50 * u;
    const rowH = 48 * u;
    const rows = Math.floor((h - head0) / rowH);
    const span = 320 * u;
    const off = time * 22 * u;
    const day = 25 * u;
    c.lineWidth = this.lw(w);
    // Calendar header: day ticks, a longer tick each week.
    c.fillStyle = rgba(colors.accent, 0.12);
    c.fillRect(0, 0, w, head0);
    c.strokeStyle = rgba(colors.text, 0.18);
    for (let d = Math.floor(off / day); d <= Math.floor((off + w) / day) + 1; d++) {
      const x = d * day - off;
      c.beginPath(); c.moveTo(x, d % 7 ? head0 - 10 * u : head0 - 30 * u); c.lineTo(x, d % 7 ? head0 : h); c.stroke();
      if (d % 7 === 0) { c.fillStyle = rgba(colors.text, 0.3); bar(c, x + 6 * u, head0 - 30 * u, 40 * u, 4 * u); }
    }
    const today = w * 0.62;
    const bars = (r, k) => {
      const x0 = k * span + hash(r, k) * span * 0.45 - off;
      return { x: x0, len: span * (0.3 + hash(r, k, 2) * 0.5), y: head0 + r * rowH + rowH / 2, milestone: hash(r, k, 3) > 0.88 };
    };
    for (let r = 0; r < rows; r++) {
      if (r % 2) { c.fillStyle = rgba(colors.text, 0.03); c.fillRect(0, head0 + r * rowH, w, rowH); }
      for (let k = Math.floor(off / span) - 1; k <= Math.floor((off + w) / span) + 1; k++) {
        const b = bars(r, k);
        const hue = (r + k) % 5 === 0 ? colors.accent2 ?? colors.accent : colors.accent;
        if (b.milestone) {
          const s = 11 * u;
          c.fillStyle = rgba(colors.danger ?? colors.accent, 0.55);
          c.beginPath(); c.moveTo(b.x, b.y - s); c.lineTo(b.x + s, b.y); c.lineTo(b.x, b.y + s); c.lineTo(b.x - s, b.y); c.closePath(); c.fill();
          continue;
        }
        const bh = rowH * 0.5;
        c.fillStyle = rgba(hue, 0.16);
        c.strokeStyle = rgba(hue, 0.5);
        c.beginPath(); rr(c, b.x, b.y - bh / 2, b.len, bh, 4 * u); c.fill(); c.stroke();
        const done = Math.max(0, Math.min(1, (today - b.x) / b.len));
        if (done > 0) { c.fillStyle = rgba(hue, 0.42); c.beginPath(); rr(c, b.x, b.y - bh / 2, b.len * done, bh, 4 * u); c.fill(); }
        // A finish-to-start dependency to the row below.
        if (r + 1 < rows && hash(r, k, 4) > 0.55) {
          const n = bars(r + 1, k + 1);
          if (!n.milestone && n.x > b.x + b.len + 12 * u) {
            c.strokeStyle = rgba(colors.text, 0.3);
            polyline(c, [[b.x + b.len, b.y], [b.x + b.len + 10 * u, b.y], [b.x + b.len + 10 * u, n.y], [n.x, n.y]]);
            head(c, n.x, n.y, 0, 7 * u * SIZE, 'filled', rgba(colors.text, 0.3));
          }
        }
      }
    }
    c.strokeStyle = rgba(colors.danger ?? colors.accent, 0.6);
    c.lineWidth = this.lw(w) * 1.5;
    c.setLineDash([8 * u, 5 * u]);
    c.beginPath(); c.moveTo(today, head0); c.lineTo(today, h); c.stroke();
    c.setLineDash([]);
  }

  /** A work breakdown tree growing level by level, then making way for the next one. */
  tree(c, w, h, time, colors, u) {
    const P = 12;
    const round = Math.floor(time / P);
    const phase = (time % P) / P;
    const fade = Math.min(1, (1 - phase) / 0.1);
    const show = (level) => Math.max(0, Math.min(1, (phase - 0.02 - level * 0.09) / 0.08)) * fade;
    const box = (x, y, bw, bh, level, alpha, hue) => {
      if (alpha <= 0) return;
      c.fillStyle = rgba(hue, (level === 0 ? 0.3 : 0.14) * alpha);
      c.strokeStyle = rgba(hue, 0.55 * alpha);
      c.beginPath(); rr(c, x - bw / 2, y - bh / 2, bw, bh, 5 * u); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.text, 0.42 * alpha);
      bar(c, x - bw * 0.32, y, bw * 0.64, 5 * u);
    };
    const elbow = (x1, y1, x2, y2, alpha) => {
      if (alpha <= 0) return;
      c.strokeStyle = rgba(colors.text, 0.32 * alpha);
      const mid = (y1 + y2) / 2;
      polyline(c, [[x1, y1], [x1, mid], [x2, mid], [x2, y2]]);
    };
    c.lineWidth = this.lw(w);
    const rootY = h * 0.14;
    const y1 = h * 0.36;
    const y2 = h * 0.56;
    const n1 = 3 + Math.floor(hash(round, 1) * 3);
    const hues = [colors.accent, colors.accent2 ?? colors.accent, colors.danger ?? colors.accent];
    for (let i = 0; i < n1; i++) {
      const slot = w / n1;
      const x = slot * (i + 0.5);
      const hue = hues[i % hues.length];
      elbow(w / 2, rootY + 24 * u, x, y1 - 22 * u, show(1));
      const n2 = 1 + Math.floor(hash(round, i, 2) * 3);
      for (let j = 0; j < n2; j++) {
        const x2 = x - slot / 2 + (slot / n2) * (j + 0.5);
        elbow(x, y1 + 22 * u, x2, y2 - 20 * u, show(2));
        box(x2, y2, Math.min(150 * u, slot / n2 - 14 * u), 40 * u, 2, show(2), hue);
        // Work packages listed under it, joined on the left.
        const n3 = Math.floor(hash(round, i * 7 + j, 3) * 4);
        for (let k = 0; k < n3; k++) {
          const a = show(3 + k * 0.4);
          if (a <= 0) continue;
          const bw = Math.min(130 * u, slot / n2 - 30 * u);
          const yy = y2 + 50 * u + k * 46 * u;
          c.strokeStyle = rgba(colors.text, 0.26 * a);
          polyline(c, [[x2 - bw / 2 - 8 * u, y2 + 20 * u], [x2 - bw / 2 - 8 * u, yy], [x2 - bw / 2 + 8 * u, yy]]);
          box(x2 + 8 * u, yy, bw, 34 * u, 3, a, hue);
        }
      }
      box(x, y1, Math.min(180 * u, slot - 20 * u), 44 * u, 1, show(1), hue);
    }
    box(w / 2, rootY, 220 * u, 48 * u, 0, show(0), colors.accent);
  }

  // ───────────────────────── the drawing tool itself

  /** Drafting paper: a panning grid with shapes and dimension lines being drawn in. */
  blueprint(c, w, h, time, colors, u) {
    const minor = 24 * u;
    const ox = (time * 6 * u) % (minor * 5);
    const oy = (time * 3 * u) % (minor * 5);
    c.lineWidth = Math.max(1, u);
    for (let k = -1, x = -ox; x < w; k++, x += minor) {
      c.strokeStyle = rgba(colors.accent, k % 5 === 0 ? 0.14 : 0.05);
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke();
    }
    for (let k = -1, y = -oy; y < h; k++, y += minor) {
      c.strokeStyle = rgba(colors.accent, k % 5 === 0 ? 0.14 : 0.05);
      c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();
    }
    c.lineWidth = this.lw(w) * 1.4;
    const slots = 7;
    for (let s = 0; s < slots; s++) {
      const period = 8 + hash(s, 1) * 4;
      const t = time + hash(s, 2) * period;
      const round = Math.floor(t / period);
      const phase = (t % period) / period;
      const draw = Math.min(1, phase / 0.45);
      const alpha = Math.min(1, (1 - phase) / 0.15);
      const x = (0.08 + 0.84 * hash(s, round, 3)) * w;
      const y = (0.12 + 0.76 * hash(s, round, 4)) * h;
      const bw = (120 + 160 * hash(s, round, 5)) * u;
      const bh = (80 + 100 * hash(s, round, 6)) * u;
      const kind = Math.floor(hash(s, round, 7) * 4);
      c.strokeStyle = rgba(colors.text, 0.5 * alpha);
      const per = kind === 1 ? Math.PI * bw : 2 * (bw + bh);
      c.setLineDash([per * draw, per]);
      c.beginPath();
      if (kind === 1) c.ellipse(x, y, bw / 2, bw / 2, 0, -Math.PI / 2, Math.PI * 1.5);
      else if (kind === 2) { c.moveTo(x, y - bh / 2); c.lineTo(x + bw / 2, y); c.lineTo(x, y + bh / 2); c.lineTo(x - bw / 2, y); c.closePath(); }
      else c.rect(x - bw / 2, y - bh / 2, bw, bh);
      c.stroke();
      c.setLineDash([]);
      if (kind === 3 && draw > 0.6) { // a class outline: compartments
        c.beginPath(); c.moveTo(x - bw / 2, y - bh / 2 + 26 * u); c.lineTo(x + bw / 2, y - bh / 2 + 26 * u); c.moveTo(x - bw / 2, y + bh * 0.1); c.lineTo(x + bw / 2, y + bh * 0.1); c.stroke();
      }
      // The dimension line under it, once it is drawn.
      if (draw >= 1) {
        const dy = y + (kind === 1 ? bw / 2 : bh / 2) + 22 * u;
        const a = alpha * Math.min(1, (phase - 0.45) / 0.1);
        c.strokeStyle = rgba(colors.accent, 0.6 * a);
        c.lineWidth = this.lw(w);
        c.beginPath();
        c.moveTo(x - bw / 2, dy - 10 * u); c.lineTo(x - bw / 2, dy + 6 * u);
        c.moveTo(x + bw / 2, dy - 10 * u); c.lineTo(x + bw / 2, dy + 6 * u);
        c.moveTo(x - bw / 2, dy); c.lineTo(x + bw / 2, dy);
        c.stroke();
        head(c, x - bw / 2, dy, Math.PI, 8 * u * SIZE, 'open');
        head(c, x + bw / 2, dy, 0, 8 * u * SIZE, 'open');
        c.fillStyle = colors.bg;
        c.fillRect(x - 22 * u, dy - 6 * u, 44 * u, 12 * u);
        c.fillStyle = rgba(colors.text, 0.45 * a);
        bar(c, x - 16 * u, dy, 32 * u, 4 * u);
        c.lineWidth = this.lw(w) * 1.4;
      }
    }
  }

  /** Right-angle connectors routed across the screen, signals running along them between ports. */
  circuit(c, w, h, time, colors, u) {
    const gx = w / 32;
    const gy = h / 18;
    c.lineWidth = this.lw(w) * 1.2;
    c.lineJoin = 'round';
    for (const route of this.routes) {
      const points = route.points.map(([x, y]) => [x * gx, y * gy]);
      const hue = route.tone > 0.75 ? colors.accent2 ?? colors.accent : colors.accent;
      c.strokeStyle = rgba(hue, 0.2);
      polyline(c, points);
      c.fillStyle = rgba(hue, 0.35);
      for (let i = 1; i < points.length - 1; i++) {
        c.beginPath(); c.arc(points[i][0], points[i][1], 2.5 * u * SIZE, 0, Math.PI * 2); c.fill();
      }
      for (const end of [points[0], points[points.length - 1]]) {
        c.strokeStyle = rgba(hue, 0.5);
        c.strokeRect(end[0] - 5 * u, end[1] - 5 * u, 10 * u, 10 * u);
      }
      // A signal and its fading trail.
      const f = (time * route.speed + route.phase) % 1;
      for (let k = 0; k < 6; k++) {
        const g = f - k * 0.008;
        if (g < 0) break;
        const [x, y] = along(points, g);
        c.fillStyle = rgba(hue, 0.7 * (1 - k / 6));
        c.beginPath(); c.arc(x, y, (3.2 - k * 0.4) * u * SIZE, 0, Math.PI * 2); c.fill();
      }
    }
    // A few component boxes the routes run between.
    for (let i = 0; i < 5; i++) {
      const x = (0.12 + 0.19 * i) * w;
      const y = (0.25 + 0.5 * hash(i, 9)) * h;
      const bw = 110 * u;
      const bh = 60 * u;
      c.fillStyle = colors.bg;
      c.fillRect(x - bw / 2, y - bh / 2, bw, bh);
      c.fillStyle = rgba(colors.accent, 0.12);
      c.strokeStyle = rgba(colors.accent, 0.5);
      c.beginPath(); rr(c, x - bw / 2, y - bh / 2, bw, bh, 6 * u); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.text, 0.4);
      bar(c, x - bw * 0.3, y, bw * 0.6, 5 * u);
      for (let k = 0; k < 3; k++) { c.strokeRect(x - bw / 2 - 5 * u, y - bh / 2 + (12 + k * 16) * u, 10 * u, 8 * u); c.strokeRect(x + bw / 2 - 5 * u, y - bh / 2 + (12 + k * 16) * u, 10 * u, 8 * u); }
    }
  }

  /** The shapes of the toolbox drifting down, turning a little. */
  shapes(c, w, h, time, colors, u) {
    c.lineWidth = this.lw(w);
    for (const p of this.items) {
      const s = (22 + p.s * 26) * u * (this.vivid ? 1.2 : 1);
      const y = (((p.y + time * (0.012 + p.v * 0.018)) % 1.2) - 0.1) * h;
      const x = (p.x + Math.sin(time * 0.3 + p.h * 9) * 0.015) * w;
      const a = Math.sin(time * 0.4 + p.h * 7) * 0.3;
      const hue = p.h > 0.8 ? colors.accent2 ?? colors.accent : p.h < 0.1 ? colors.danger ?? colors.accent : colors.accent;
      c.setTransform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), x, y);
      c.fillStyle = rgba(hue, 0.1);
      c.strokeStyle = rgba(hue, 0.3 + p.z * 0.3);
      c.beginPath();
      switch (Math.floor(p.z * 8)) {
        case 0: // class
          c.rect(-s, -s * 0.7, s * 2, s * 1.4); c.fill(); c.stroke();
          c.beginPath(); c.moveTo(-s, -s * 0.25); c.lineTo(s, -s * 0.25); c.moveTo(-s, s * 0.2); c.lineTo(s, s * 0.2); c.stroke();
          break;
        case 1: c.ellipse(0, 0, s * 1.2, s * 0.55, 0, 0, Math.PI * 2); c.fill(); c.stroke(); break; // use case
        case 2: c.moveTo(0, -s * 0.8); c.lineTo(s, 0); c.lineTo(0, s * 0.8); c.lineTo(-s, 0); c.closePath(); c.fill(); c.stroke(); break; // decision
        case 3: // actor
          c.arc(0, -s * 0.6, s * 0.25, 0, Math.PI * 2);
          c.moveTo(0, -s * 0.35); c.lineTo(0, s * 0.25); c.moveTo(-s * 0.4, -s * 0.1); c.lineTo(s * 0.4, -s * 0.1);
          c.moveTo(0, s * 0.25); c.lineTo(-s * 0.3, s * 0.8); c.moveTo(0, s * 0.25); c.lineTo(s * 0.3, s * 0.8); c.stroke();
          break;
        case 4: // note
          c.moveTo(-s, -s * 0.7); c.lineTo(s * 0.6, -s * 0.7); c.lineTo(s, -s * 0.3); c.lineTo(s, s * 0.7); c.lineTo(-s, s * 0.7); c.closePath(); c.fill(); c.stroke();
          c.beginPath(); c.moveTo(s * 0.6, -s * 0.7); c.lineTo(s * 0.6, -s * 0.3); c.lineTo(s, -s * 0.3); c.stroke();
          break;
        case 5: // component
          c.rect(-s * 0.8, -s * 0.6, s * 1.6, s * 1.2); c.fill(); c.stroke();
          c.beginPath(); c.rect(-s, -s * 0.35, s * 0.4, s * 0.2); c.rect(-s, s * 0.1, s * 0.4, s * 0.2); c.stroke();
          break;
        case 6: rr(c, -s, -s * 0.55, s * 2, s * 1.1, s * 0.45); c.fill(); c.stroke(); break; // state
        default: // package
          c.rect(-s, -s * 0.85, s * 0.8, s * 0.3); c.rect(-s, -s * 0.55, s * 2, s * 1.2); c.fill(); c.stroke();
      }
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Columns of code falling — the code this program writes and reads — a bright token at the head. */
  coderain(c, w, h, time, colors) {
    const glyphs = 'class{}+-#~:();<>=[]*01int void';
    const column = w / this.items.length;
    const size = column * 0.62;
    c.font = `${Math.round(size)}px Consolas, Menlo, monospace`;
    c.textAlign = 'center';
    const heads = this.items.map((p) => [(((p.y + time * (0.06 + p.v * 0.1)) % 1.3) - 0.1) * h, Math.floor(time * 6 + p.h * 10)]);
    // One colour per trail position (the head is brightest), set once for all columns.
    for (let k = 0; k < 12; k++) {
      c.fillStyle = k === 0 ? rgba(colors.text, 0.75) : rgba(colors.accent, 0.5 * (1 - k / 12));
      heads.forEach(([top, tick], i) => {
        const y = top - k * size * 1.15;
        if (y < -size || y > h + size) return;
        c.fillText(glyphs[(i * 7 + k * 13 + tick) % glyphs.length], (i + 0.5) * column, y);
      });
    }
    c.textAlign = 'start';
  }

  /** The editing canvas: a dotted grid, boxes dragged about by the pointer, guides when they line up. */
  // (Not named `canvas`: that is the element this draws on.)
  editor(c, w, h, time, colors, u) {
    const step = 26 * u;
    c.fillStyle = rgba(colors.text, 0.16);
    for (let y = step / 2; y < h; y += step) for (let x = step / 2; x < w; x += step) c.fillRect(x - u, y - u, 2 * u, 2 * u);
    const N = 7;
    const boxes = Array.from({ length: N }, (_, i) => {
      const bw = (130 + hash(i, 1) * 60) * u;
      const bh = (60 + hash(i, 2) * 40) * u;
      const x = (0.12 + 0.76 * ((i + 0.5) / N)) * w + Math.sin(time * 0.15 + i * 2.1) * 60 * u;
      const y = (0.2 + 0.6 * hash(i, 3)) * h + Math.cos(time * 0.12 + i * 1.3) * 50 * u;
      return { x: x - bw / 2, y: y - bh / 2, w: bw, h: bh, i };
    });
    // One box at a time is "being dragged": it moves more, the pointer holds it.
    const sel = Math.floor(time / 5) % N;
    const s = boxes[sel];
    const k = (time % 5) / 5;
    s.x += Math.sin(k * Math.PI * 2) * 80 * u;
    s.y += Math.sin(k * Math.PI * 4) * 30 * u;
    c.lineWidth = this.lw(w);
    for (let i = 0; i + 1 < N; i++) {
      const a = boxes[i];
      const b = boxes[i + 1];
      const x1 = a.x + a.w;
      const y1 = a.y + a.h / 2;
      const x2 = b.x;
      const y2 = b.y + b.h / 2;
      const mid = x2 > x1 + 30 * u ? (x1 + x2) / 2 : x1 + 20 * u;
      c.strokeStyle = rgba(colors.text, 0.3);
      polyline(c, [[x1, y1], [mid, y1], [mid, y2], [x2 > mid ? x2 : x2, y2]]);
      head(c, x2, y2, x2 >= mid ? 0 : Math.PI, 9 * u * SIZE, 'open');
    }
    // Alignment guides when the dragged box lines up with another.
    c.strokeStyle = rgba(colors.danger ?? colors.accent, 0.55);
    c.setLineDash([5 * u, 4 * u]);
    for (const o of boxes) {
      if (o === s) continue;
      if (Math.abs(o.x + o.w / 2 - (s.x + s.w / 2)) < 14 * u) { c.beginPath(); c.moveTo(s.x + s.w / 2, 0); c.lineTo(s.x + s.w / 2, h); c.stroke(); }
      if (Math.abs(o.y + o.h / 2 - (s.y + s.h / 2)) < 14 * u) { c.beginPath(); c.moveTo(0, s.y + s.h / 2); c.lineTo(w, s.y + s.h / 2); c.stroke(); }
    }
    c.setLineDash([]);
    for (const b of boxes) {
      const hue = b.i % 3 === 2 ? colors.accent2 ?? colors.accent : colors.accent;
      c.fillStyle = rgba(hue, b === s ? 0.2 : 0.11);
      c.strokeStyle = rgba(hue, 0.5);
      c.beginPath(); rr(c, b.x, b.y, b.w, b.h, 6 * u); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.text, 0.4);
      bar(c, b.x + b.w * 0.2, b.y + b.h / 2, b.w * 0.6, 5 * u);
    }
    // Selection frame, handles and the pointer.
    const pad = 6 * u;
    c.strokeStyle = rgba(colors.accent, 0.85);
    c.setLineDash([4 * u, 3 * u]);
    c.strokeRect(s.x - pad, s.y - pad, s.w + pad * 2, s.h + pad * 2);
    c.setLineDash([]);
    const hs = 8 * u * SIZE;
    c.fillStyle = colors.bg;
    for (const [fx, fy] of [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]]) {
      const x = s.x - pad + (s.w + pad * 2) * fx;
      const y = s.y - pad + (s.h + pad * 2) * fy;
      c.fillRect(x - hs / 2, y - hs / 2, hs, hs);
      c.strokeRect(x - hs / 2, y - hs / 2, hs, hs);
    }
    const px = s.x + s.w * 0.6;
    const py = s.y + s.h * 0.55;
    const ps = 1.4 * u * SIZE;
    c.fillStyle = rgba(colors.text, 0.85);
    c.strokeStyle = colors.bg;
    c.beginPath();
    c.moveTo(px, py); c.lineTo(px, py + 18 * ps); c.lineTo(px + 4.5 * ps, py + 14 * ps); c.lineTo(px + 8 * ps, py + 21 * ps);
    c.lineTo(px + 10.5 * ps, py + 20 * ps); c.lineTo(px + 7 * ps, py + 13 * ps); c.lineTo(px + 13 * ps, py + 13 * ps); c.closePath();
    c.fill(); c.stroke();
  }

  /** Architecture layers: boxes in stacked tiers, requests travelling down and answers coming back up. */
  layers(c, w, h, time, colors, u) {
    const tiers = 4;
    const top = h * 0.08;
    const th = (h * 0.84) / tiers;
    const left = w * 0.05;
    const right = w * 0.95;
    c.lineWidth = this.lw(w);
    const boxes = [];
    for (let t = 0; t < tiers; t++) {
      const y = top + t * th;
      const hue = [colors.accent, colors.accent2 ?? colors.accent, colors.accent, colors.danger ?? colors.accent][t];
      c.fillStyle = rgba(hue, 0.05);
      c.strokeStyle = rgba(hue, 0.28);
      c.beginPath(); rr(c, left, y + 8 * u, right - left, th - 16 * u, 12 * u); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.text, 0.35);
      bar(c, left + 18 * u, y + 30 * u, 110 * u, 6 * u);
      const n = 3 + Math.floor(hash(t, 1) * 3);
      const row = [];
      for (let i = 0; i < n; i++) {
        const span = (right - left - 160 * u) / n;
        const bw = Math.min(200 * u, span - 30 * u);
        const x = left + 150 * u + span * (i + 0.5) + Math.sin(time * 0.2 + t * 2 + i) * 14 * u;
        row.push({ x, y: y + th / 2 + 6 * u, w: bw, h: th * 0.42, hue });
      }
      boxes.push(row);
    }
    for (let t = 0; t + 1 < tiers; t++) {
      boxes[t].forEach((a, i) => {
        const b = boxes[t + 1][Math.floor(hash(t, i, 3) * boxes[t + 1].length)];
        const y1 = a.y + a.h / 2;
        const y2 = b.y - b.h / 2;
        c.strokeStyle = rgba(colors.text, 0.26);
        c.setLineDash([6 * u, 5 * u]);
        c.beginPath(); c.moveTo(a.x, y1); c.lineTo(b.x, y2); c.stroke();
        c.setLineDash([]);
        head(c, b.x, y2, Math.atan2(y2 - y1, b.x - a.x), 9 * u * SIZE, 'open');
        const f = (time * 0.3 + hash(t, i, 4)) % 1;
        const down = f < 0.5;
        const g = down ? f * 2 : 2 - f * 2;
        token(c, a.x + (b.x - a.x) * g, y1 + (y2 - y1) * g, 3 * u * SIZE, down ? colors.accent : colors.accent2 ?? colors.text);
      });
    }
    for (const row of boxes) for (const b of row) {
      c.fillStyle = rgba(b.hue, 0.13);
      c.strokeStyle = rgba(b.hue, 0.5);
      c.beginPath(); rr(c, b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, 6 * u); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.text, 0.4);
      bar(c, b.x - b.w * 0.3, b.y - 4 * u, b.w * 0.6, 5 * u);
      c.fillStyle = rgba(colors.text, 0.2);
      bar(c, b.x - b.w * 0.22, b.y + 10 * u, b.w * 0.44, 3 * u);
    }
  }

  /** A data flow diagram: processes, external entities and data stores, packets moving on the flows. */
  dataflow(c, w, h, time, colors, u) {
    const sway = (i, k) => Math.sin(time * 0.2 + i * 1.9 + k) * 14 * u;
    const nodes = [
      { kind: 'entity', x: 0.09, y: 0.35 }, { kind: 'entity', x: 0.91, y: 0.62 },
      { kind: 'process', x: 0.3, y: 0.3 }, { kind: 'process', x: 0.52, y: 0.55 }, { kind: 'process', x: 0.72, y: 0.28 }, { kind: 'process', x: 0.32, y: 0.75 },
      { kind: 'store', x: 0.55, y: 0.12 }, { kind: 'store', x: 0.62, y: 0.86 }, { kind: 'entity', x: 0.12, y: 0.82 },
    ].map((n, i) => ({ ...n, x: n.x * w + sway(i, 0), y: n.y * h + sway(i, 2) }));
    const flows = [[0, 2], [2, 3], [3, 4], [4, 1], [2, 6], [6, 4], [3, 7], [7, 1], [5, 3], [8, 5], [3, 5]];
    const r = 54 * u;
    const reachOf = (n, tx, ty) => {
      const a = Math.atan2(ty - n.y, tx - n.x);
      if (n.kind === 'process') return [n.x + Math.cos(a) * r, n.y + Math.sin(a) * r];
      const half = n.kind === 'entity' ? [60 * u, 34 * u] : [80 * u, 20 * u];
      return edgeOf({ x: n.x - half[0], y: n.y - half[1], w: half[0] * 2, h: half[1] * 2 }, tx, ty);
    };
    c.lineWidth = this.lw(w);
    flows.forEach(([i, j], k) => {
      const a = nodes[i];
      const b = nodes[j];
      const mx = (a.x + b.x) / 2 + (b.y - a.y) * 0.15;
      const my = (a.y + b.y) / 2 - (b.x - a.x) * 0.15;
      const p1 = reachOf(a, mx, my);
      const p2 = reachOf(b, mx, my);
      c.strokeStyle = rgba(colors.text, 0.3);
      c.beginPath(); c.moveTo(p1[0], p1[1]); c.quadraticCurveTo(mx, my, p2[0], p2[1]); c.stroke();
      head(c, p2[0], p2[1], Math.atan2(p2[1] - my, p2[0] - mx), 10 * u * SIZE, 'filled', rgba(colors.text, 0.3));
      c.fillStyle = rgba(colors.text, 0.2);
      bar(c, mx - 20 * u, my - 8 * u, 40 * u, 3.5 * u);
      const f = (time * 0.18 + hash(k, 3)) % 1;
      const x = (1 - f) ** 2 * p1[0] + 2 * (1 - f) * f * mx + f * f * p2[0];
      const y = (1 - f) ** 2 * p1[1] + 2 * (1 - f) * f * my + f * f * p2[1];
      c.fillStyle = rgba(k % 3 ? colors.accent : colors.accent2 ?? colors.accent, 0.75);
      c.fillRect(x - 5 * u * SIZE, y - 3.5 * u * SIZE, 10 * u * SIZE, 7 * u * SIZE);
    });
    for (const n of nodes) {
      c.fillStyle = rgba(colors.accent, 0.12);
      c.strokeStyle = rgba(colors.accent, 0.55);
      if (n.kind === 'process') {
        c.beginPath(); c.arc(n.x, n.y, r, 0, Math.PI * 2); c.fill(); c.stroke();
        c.beginPath(); c.moveTo(n.x - r * 0.85, n.y - r * 0.45); c.lineTo(n.x + r * 0.85, n.y - r * 0.45); c.stroke();
        c.fillStyle = rgba(colors.text, 0.4);
        bar(c, n.x - r * 0.5, n.y + 6 * u, r, 5 * u);
      } else if (n.kind === 'entity') {
        c.fillStyle = rgba(colors.accent2 ?? colors.accent, 0.14);
        c.strokeStyle = rgba(colors.accent2 ?? colors.accent, 0.55);
        c.beginPath(); c.rect(n.x - 60 * u, n.y - 34 * u, 120 * u, 68 * u); c.fill(); c.stroke();
        c.fillStyle = rgba(colors.text, 0.4);
        bar(c, n.x - 34 * u, n.y, 68 * u, 5 * u);
      } else {
        c.fillRect(n.x - 80 * u, n.y - 20 * u, 160 * u, 40 * u);
        c.beginPath(); c.moveTo(n.x + 80 * u, n.y - 20 * u); c.lineTo(n.x - 80 * u, n.y - 20 * u); c.lineTo(n.x - 80 * u, n.y + 20 * u); c.lineTo(n.x + 80 * u, n.y + 20 * u); c.moveTo(n.x - 50 * u, n.y - 20 * u); c.lineTo(n.x - 50 * u, n.y + 20 * u); c.stroke();
        c.fillStyle = rgba(colors.text, 0.4);
        bar(c, n.x - 38 * u, n.y, 90 * u, 5 * u);
      }
    }
  }

  // ───────────────────────── remote desktop

  /** Computers and servers on a drifting network, packets running along the links both ways. */
  network(c, w, h, time, colors, u) {
    const { list, at } = drift(w, h, time, { cw: 250 * u, ch: 200 * u, vx: 8 * u, vy: 3 * u });
    const nodes = list.filter((n) => n.r > 0.22);
    const links = [];
    c.lineWidth = this.lw(w);
    c.strokeStyle = rgba(colors.accent, 0.16);
    c.beginPath();
    for (const n of nodes) {
      for (const [dx, dy, k] of [[1, 0, 1], [0, 1, 2], [1, 1, 3], [1, -1, 4]]) {
        const m = at(n.gx + dx, n.gy + dy);
        if (!m || m.r <= 0.22 || hash(n.gx, n.gy, k + 10) > (k > 2 ? 0.3 : 0.65)) continue;
        c.moveTo(n.x, n.y);
        c.lineTo(m.x, m.y);
        links.push([n, m, k]);
      }
    }
    c.stroke();
    for (const [a, b, k] of links) {
      const r = hash(a.gx, a.gy, k + 20);
      const f = (time * (0.18 + r * 0.2) + r) % 1;
      const p = r < 0.5 ? f : 1 - f;
      token(c, a.x + (b.x - a.x) * p, a.y + (b.y - a.y) * p, 2.6 * u * SIZE, r > 0.85 ? colors.danger ?? colors.accent : colors.accent);
    }
    for (const n of nodes) {
      const server = n.r > 0.82;
      const live = 0.5 + 0.5 * Math.sin(time * 1.4 + n.r * 20);
      c.lineWidth = this.lw(w);
      if (server) {
        // A server tower: three drive bays and their lights.
        const bw = 30 * u;
        const bh = 48 * u;
        c.fillStyle = rgba(colors.bg, 0.9);
        c.strokeStyle = rgba(colors.accent, 0.4);
        c.beginPath(); rr(c, n.x - bw / 2, n.y - bh / 2, bw, bh, 3 * u); c.fill(); c.stroke();
        for (let i = 0; i < 3; i++) {
          const y = n.y - bh / 2 + (9 + i * 12) * u;
          c.fillStyle = rgba(colors.text, 0.2);
          bar(c, n.x - bw / 2 + 5 * u, y, 13 * u, 3 * u);
          c.fillStyle = rgba(colors.accent, 0.25 + 0.5 * (hash(n.gx, n.gy, i + Math.floor(time * 3)) > 0.5 ? 1 : 0));
          c.fillRect(n.x + bw / 2 - 8 * u, y - 1.5 * u, 3 * u, 3 * u);
        }
      } else {
        // A monitor on its stand, the shared screen lit by the viewer.
        const mw = 54 * u;
        const mh = 36 * u;
        c.fillStyle = rgba(colors.bg, 0.9);
        c.strokeStyle = rgba(colors.accent, 0.4);
        c.beginPath(); rr(c, n.x - mw / 2, n.y - mh / 2, mw, mh, 3 * u); c.fill(); c.stroke();
        c.fillStyle = rgba(colors.accent, 0.05 + 0.1 * live);
        c.fillRect(n.x - mw / 2 + 4 * u, n.y - mh / 2 + 4 * u, mw - 8 * u, mh - 8 * u);
        c.fillStyle = rgba(colors.text, 0.22);
        bar(c, n.x - mw / 2 + 8 * u, n.y - 6 * u, (16 + n.r * 18) * u, 3 * u);
        bar(c, n.x - mw / 2 + 8 * u, n.y + 2 * u, (10 + hash(n.gx, n.gy, 5) * 22) * u, 3 * u);
        c.beginPath();
        c.moveTo(n.x, n.y + mh / 2); c.lineTo(n.x, n.y + mh / 2 + 7 * u);
        c.moveTo(n.x - 11 * u, n.y + mh / 2 + 7 * u); c.lineTo(n.x + 11 * u, n.y + mh / 2 + 7 * u);
        c.stroke();
      }
    }
  }

  /** A remote screen being updated: rectangles of tiles light up where the picture changed, then fade. */
  tiles(c, w, h, time, colors, u) {
    const s = 44 * u;
    const cols = Math.ceil(w / s);
    const rows = Math.ceil(h / s);
    c.lineWidth = this.lw(w);
    c.strokeStyle = rgba(colors.text, 0.05);
    c.beginPath();
    for (let x = 0; x <= cols; x++) { c.moveTo(x * s, 0); c.lineTo(x * s, h); }
    for (let y = 0; y <= rows; y++) { c.moveTo(0, y * s); c.lineTo(w, y * s); }
    c.stroke();
    const period = 0.8;
    const now = time / period;
    const AGE = 5;
    for (let back = AGE - 1; back >= 0; back--) {
      const round = Math.floor(now) - back;
      const fade = Math.max(0, 1 - (now - round) / AGE);
      for (let k = 0; k < 4; k++) {
        const rw = 1 + Math.floor(hash(round, k, 3) * 6);
        const rh = 1 + Math.floor(hash(round, k, 4) * 4);
        const x = Math.floor(hash(round, k, 1) * cols) * s;
        const y = Math.floor(hash(round, k, 2) * rows) * s;
        const hue = hash(round, k, 5) > 0.85 ? colors.danger ?? colors.accent : colors.accent;
        c.fillStyle = rgba(hue, 0.12 * fade);
        c.fillRect(x + 1, y + 1, rw * s - 2, rh * s - 2);
        c.strokeStyle = rgba(hue, 0.42 * fade);
        c.strokeRect(x + 1, y + 1, rw * s - 2, rh * s - 2);
        // Inside: the sub-rectangles of a tiled encoding.
        c.fillStyle = rgba(hue, 0.22 * fade);
        for (let i = 0; i < rw * rh; i++) {
          if (hash(round, k * 31 + i, 6) > 0.45) continue;
          const tx = x + (i % rw) * s;
          const ty = y + Math.floor(i / rw) * s;
          const a = hash(round, i, 7);
          c.fillRect(tx + (4 + a * 12) * u, ty + (4 + hash(i, round, 8) * 14) * u, (8 + a * 16) * u, (6 + hash(round, i, 9) * 12) * u);
        }
      }
    }
    // The scan line of the next update, top to bottom.
    const y = ((time * 0.09) % 1) * h;
    const grad = c.createLinearGradient(0, y - 60 * u, 0, y);
    grad.addColorStop(0, rgba(colors.accent, 0));
    grad.addColorStop(1, rgba(colors.accent, 0.12));
    c.fillStyle = grad;
    c.fillRect(0, y - 60 * u, w, 60 * u);
  }

  /** A radar sweeping for computers on the network: each blip glows when the beam passes and fades. */
  radar(c, w, h, time, colors, u) {
    const cx = w * 0.5;
    const cy = h * 0.55;
    const R = Math.hypot(w, h) * 0.52;
    const ring = 110 * u;
    c.lineWidth = this.lw(w);
    c.strokeStyle = rgba(colors.accent, 0.12);
    c.beginPath();
    for (let r = ring; r < R; r += ring) { c.moveTo(cx + r, cy); c.arc(cx, cy, r, 0, Math.PI * 2); }
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; c.moveTo(cx, cy); c.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); }
    c.stroke();
    const sweep = (time * 0.7) % (Math.PI * 2);
    // The beam: a fan of thin wedges, brightest at its leading edge.
    for (let i = 0; i < 28; i++) {
      const a0 = sweep - (i + 1) * 0.035;
      c.fillStyle = rgba(colors.accent, 0.11 * (1 - i / 28));
      c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, R, a0, a0 + 0.036); c.closePath(); c.fill();
    }
    c.strokeStyle = rgba(colors.accent, 0.5);
    c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(sweep) * R, cy + Math.sin(sweep) * R); c.stroke();
    for (const p of this.items) {
      const a = p.x * Math.PI * 2 + Math.sin(time * 0.05 + p.h * 9) * 0.05;
      const r = (0.12 + p.y * 0.85) * R * 0.75;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      const since = ((sweep - a) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      const glow = Math.max(0, 1 - since / (Math.PI * 1.4));
      if (glow <= 0.02) continue;
      const hue = p.z > 0.85 ? colors.danger ?? colors.accent : colors.accent;
      token(c, x, y, (2.2 + p.s * 2.5) * u * SIZE * (0.6 + glow * 0.4), hue);
      if (glow > 0.6 && p.v > 0.4) {
        // A short name bar next to a fresh blip.
        c.fillStyle = rgba(colors.text, 0.3 * glow);
        bar(c, x + 9 * u, y - 7 * u, (18 + p.v * 26) * u, 3 * u);
        bar(c, x + 9 * u, y, (10 + p.h * 18) * u, 3 * u);
      }
    }
  }

  /** Desktop windows floating by at different depths: the near ones larger, faster and brighter. */
  windows(c, w, h, time, colors, u) {
    const list = [...this.items].sort((a, b) => a.z - b.z);
    for (const p of list) {
      const depth = 0.45 + p.z * 0.75;
      const ww = (170 + p.s * 150) * u * depth;
      const wh = ww * (0.58 + p.h * 0.2);
      const x = (((p.x + time * (0.004 + p.z * 0.012)) % 1.4) - 0.2) * w;
      const y = p.y * h * 0.9 + Math.sin(time * 0.3 + p.h * 9) * 10 * u;
      const a = 0.4 + p.z * 0.6;
      const t = 18 * u * depth;
      c.lineWidth = this.lw(w);
      c.fillStyle = rgba(colors.bg, 0.92);
      c.strokeStyle = rgba(colors.accent, 0.3 * a);
      c.beginPath(); rr(c, x, y, ww, wh, 5 * u * depth); c.fill();
      c.fillStyle = rgba(colors.accent, 0.04 * a);
      c.fill(); c.stroke();
      // The title bar: a name and the three buttons.
      c.fillStyle = rgba(colors.accent, 0.16 * a);
      c.beginPath(); rr(c, x, y, ww, t, 5 * u * depth); c.fill();
      c.fillStyle = rgba(colors.text, 0.3 * a);
      bar(c, x + 10 * u * depth, y + t / 2, (30 + p.v * 50) * u * depth, 3.5 * u * depth);
      for (let i = 0; i < 3; i++) {
        c.fillStyle = rgba(i === 0 ? colors.danger ?? colors.accent : colors.text, (i === 0 ? 0.5 : 0.25) * a);
        c.beginPath(); c.arc(x + ww - (10 + i * 12) * u * depth, y + t / 2, 3 * u * depth, 0, Math.PI * 2); c.fill();
      }
      const bx = x + 10 * u * depth;
      const by = y + t + 10 * u * depth;
      const bw = ww - 20 * u * depth;
      const bh = wh - t - 20 * u * depth;
      const kind = Math.floor(p.v * 3);
      if (kind === 0) {
        // Text: lines, one typed out as time goes on.
        c.fillStyle = rgba(colors.text, 0.2 * a);
        const lines = Math.max(1, Math.floor(bh / (12 * u * depth)));
        for (let i = 0; i < lines; i++) {
          const full = (0.35 + hash(i, p.h * 100) * 0.6) * bw;
          const typed = i === lines - 1 ? full * ((time * 0.4 + p.s) % 1) : full;
          bar(c, bx, by + i * 12 * u * depth, typed, 3 * u * depth);
        }
      } else if (kind === 1) {
        // A chart: bars that rise and fall.
        const n = 7;
        const gap = bw / n;
        c.fillStyle = rgba(colors.accent, 0.3 * a);
        for (let i = 0; i < n; i++) {
          const v = 0.25 + 0.7 * (0.5 + 0.5 * Math.sin(time * 0.8 + i * 1.3 + p.h * 9));
          c.fillRect(bx + i * gap + gap * 0.2, by + bh * (1 - v), gap * 0.6, bh * v);
        }
      } else {
        // Files: a grid of icons, one selected.
        const cols = Math.max(1, Math.floor(bw / (34 * u * depth)));
        const rows = Math.max(1, Math.floor(bh / (30 * u * depth)));
        const pick = Math.floor(time * 0.7 + p.s * 10) % (cols * rows);
        for (let i = 0; i < cols * rows; i++) {
          const ix = bx + (i % cols) * 34 * u * depth;
          const iy = by + Math.floor(i / cols) * 30 * u * depth;
          c.fillStyle = rgba(colors.accent, (i === pick ? 0.45 : 0.18) * a);
          c.fillRect(ix + 6 * u * depth, iy, 16 * u * depth, 13 * u * depth);
          c.fillStyle = rgba(colors.text, 0.18 * a);
          bar(c, ix + 4 * u * depth, iy + 19 * u * depth, 20 * u * depth, 2.5 * u * depth);
        }
      }
    }
  }

  /** Signal waves: layers of a carrier rolling across, samples riding on the brightest one. */
  waves(c, w, h, time, colors, u) {
    const layers = 7;
    const step = Math.max(4, 8 * u);
    c.lineWidth = this.lw(w) * 1.5;
    for (let i = 0; i < layers; i++) {
      const y0 = h * (0.14 + (i / (layers - 1)) * 0.76);
      const A = (18 + (i % 3) * 14) * u;
      const k = (0.004 + (i % 4) * 0.0012) / u;
      const v = 0.5 + i * 0.13;
      const phase = i * 1.7;
      const yAt = (x) => y0 + A * Math.sin(x * k + time * v + phase) + A * 0.35 * Math.sin(x * k * 2.7 - time * 0.9 + i);
      const hue = i === 3 ? colors.danger ?? colors.accent : colors.accent;
      c.beginPath();
      for (let x = 0; x <= w + step; x += step) c[x ? 'lineTo' : 'moveTo'](x, yAt(x));
      c.strokeStyle = rgba(hue, 0.1 + (i % 3) * 0.06);
      c.stroke();
      c.lineTo(w, h); c.lineTo(0, h); c.closePath();
      c.fillStyle = rgba(hue, colors.dark ? 0.018 : 0.01);
      c.fill();
      if (i % 2 === 0) {
        // The samples: dots riding the wave from left to right.
        for (let j = 0; j < 6; j++) {
          const x = (((time * (0.05 + i * 0.01) + j / 6 + i * 0.13) % 1) * (w + 40 * u)) - 20 * u;
          token(c, x, yAt(x), 2.4 * u * SIZE, hue);
        }
      }
    }
  }

  /** Flying through a field of stars, each one leaving a short streak. */
  stars(c, w, h, time, colors, u) {
    const cx = w / 2;
    const cy = h / 2;
    const f = Math.max(w, h) * 0.32;
    const project = (p, z) => [cx + (p.x * 2 - 1) / z * f, cy + (p.y * 2 - 1) / z * f];
    c.lineCap = 'round';
    for (const p of this.items) {
      const z = (((p.z - time * (0.05 + p.v * 0.04)) % 1) + 1) % 1 * 0.96 + 0.04;
      const [x, y] = project(p, z);
      if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue;
      const [tx, ty] = project(p, Math.min(1, z + 0.05));
      const near = 1 - z;
      const hue = p.h > 0.9 ? colors.danger ?? colors.accent : p.h > 0.55 ? colors.text : colors.accent;
      c.strokeStyle = rgba(hue, 0.5 * near * near);
      c.lineWidth = Math.max(1, (0.5 + near * 2.6) * u * SIZE);
      c.beginPath(); c.moveTo(tx, ty); c.lineTo(x, y); c.stroke();
      c.fillStyle = rgba(hue, 0.25 + 0.6 * near * near);
      c.beginPath(); c.arc(x, y, (0.6 + near * 2.4) * u * SIZE, 0, Math.PI * 2); c.fill();
    }
    c.lineCap = 'butt';
  }
}
