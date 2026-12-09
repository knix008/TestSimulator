// Moving backgrounds for the start page and (faintly) behind the canvas. Every one of them is made
// of the things a UI designer works with — the list is ANIMATIONS in settings: wireframes, components
// and instances, prototype links, type specimens, colour palettes, layout grids, pen paths, a layer
// stack, auto layout, gradients, icons, devices, user flows, hand-off measurements, a mood board,
// shapes, design tokens, a responsive frame, kerning, spacing guides, pixels, sketching, collaborators'
// cursors and confetti. Names are drawn as short bars (never words), so the pictures read the same in
// every language. Colours follow the theme. The animation pauses while the window is hidden;
// `frames` counts drawn frames (tests use it).
import { ANIMATIONS } from '../domain/settings.js';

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

/** An arrowhead at (x, y) pointing along `angle`: open (two strokes), filled or diamond. */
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
    const count = { shapes: 40, confetti: 90, moodboard: 14, cursors: 6, icons: 0, sketch: 7 }[this.kind] ?? 0;
    this.items = Array.from({ length: count }, () => ({ x: r(), y: r(), z: r(), s: r(), v: r(), h: r() }));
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
    // Full-screen grids and gradients cover everything, so they need less boost than boxes and lines.
    const kindBoost = { layoutgrid: 0.85, pixels: 0.8, gradients: 0.8 }[this.kind] ?? 1;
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

  // ───────────────────────── screens and frames

  /** Phone screen wireframes drifting by: header, picture placeholder, text lines, a button. */
  wireframes(c, w, h, time, colors, u) {
    const cw = 250 * u; const ch = 470 * u;
    const field = drift(w, h, time, { cw, ch, vx: 10 * u, vy: 3 * u });
    c.lineWidth = this.lw(w);
    for (const cell of field.list) {
      const fw = cw * 0.72; const fh = ch * 0.8;
      const x = cell.x - fw / 2; const y = cell.y - fh / 2;
      const tone = cell.r > 0.75 ? colors.accent : colors.text;
      c.strokeStyle = rgba(tone, 0.16);
      c.fillStyle = rgba(colors.text, 0.025);
      c.beginPath(); rr(c, x, y, fw, fh, 16 * u); c.fill(); c.stroke();
      c.fillStyle = rgba(tone, 0.1);
      c.fillRect(x, y + 14 * u, fw, 26 * u);
      // Picture placeholder with its cross.
      const py = y + 52 * u; const ph = fh * 0.3;
      c.strokeStyle = rgba(tone, 0.13);
      c.strokeRect(x + 12 * u, py, fw - 24 * u, ph);
      c.beginPath(); c.moveTo(x + 12 * u, py); c.lineTo(x + fw - 12 * u, py + ph); c.moveTo(x + fw - 12 * u, py); c.lineTo(x + 12 * u, py + ph); c.stroke();
      c.fillStyle = rgba(colors.text, 0.12);
      for (let i = 0; i < 4; i++) bar(c, x + 12 * u, py + ph + 22 * u + i * 16 * u, (fw - 24 * u) * (0.45 + hash(cell.gx, cell.gy, i) * 0.5), 6 * u);
      c.fillStyle = rgba(colors.accent, 0.22 + 0.08 * Math.sin(time * 1.2 + cell.r * 6));
      c.beginPath(); rr(c, x + 12 * u, y + fh - 52 * u, fw - 24 * u, 32 * u, 16 * u); c.fill();
    }
  }

  /** Main components (purple, with the four-diamond mark) and their instances joined by dashed lines. */
  components(c, w, h, time, colors, u) {
    const cw = 330 * u; const ch = 260 * u;
    const field = drift(w, h, time, { cw, ch, vx: -9 * u, vy: 4 * u });
    const purple = '#9747FF';
    c.lineWidth = this.lw(w);
    const diamond = (x, y, s, fill) => { c.beginPath(); c.moveTo(x, y - s); c.lineTo(x + s, y); c.lineTo(x, y + s); c.lineTo(x - s, y); c.closePath(); if (fill) c.fill(); c.stroke(); };
    for (const cell of field.list) {
      const main = cell.r > 0.55;
      const bw = cw * 0.5; const bh = ch * 0.34;
      const x = cell.x - bw / 2; const y = cell.y - bh / 2;
      c.strokeStyle = rgba(main ? purple : colors.text, main ? 0.32 : 0.16);
      c.fillStyle = rgba(main ? purple : colors.text, main ? 0.06 : 0.03);
      c.setLineDash(main ? [6 * u, 4 * u] : []);
      c.beginPath(); rr(c, x, y, bw, bh, 8 * u); c.fill(); c.stroke();
      c.setLineDash([]);
      c.fillStyle = rgba(purple, main ? 0.5 : 0.28);
      c.strokeStyle = rgba(purple, main ? 0.6 : 0.35);
      const s = 5 * u;
      if (main) { diamond(x + 10 * u, y - 12 * u, s, true); diamond(x + 10 * u + s * 2.2, y - 12 * u, s, true); } else diamond(x + 10 * u, y - 12 * u, s, false);
      c.fillStyle = rgba(colors.text, 0.13);
      bar(c, x + 24 * u + (main ? s * 2 : 0), y - 12 * u, bw * 0.4, 5 * u);
      c.fillStyle = rgba(main ? purple : colors.accent, 0.25);
      c.beginPath(); rr(c, x + 12 * u, y + bh / 2 - 10 * u, bw - 24 * u, 20 * u, 10 * u); c.fill();
      // An instance points at a main component next to it.
      const next = field.at(cell.gx + 1, cell.gy);
      if (main && next && next.r <= 0.55) {
        c.strokeStyle = rgba(purple, 0.18 + 0.1 * Math.sin(time + cell.r * 5));
        c.setLineDash([4 * u, 5 * u]);
        c.lineDashOffset = -time * 20 * u;
        polyline(c, [[x + bw, cell.y], [next.x - bw / 2, next.y]]);
        c.setLineDash([]); c.lineDashOffset = 0;
      }
    }
  }

  /** Screens in a row joined by prototype links (curved noodles with a dot running along). */
  prototype(c, w, h, time, colors, u) {
    const fw = 150 * u; const fh = 280 * u; const gap = 120 * u;
    const rows = Math.ceil(h / (fh + gap)) + 1;
    c.lineWidth = this.lw(w) * 1.4;
    for (let row = 0; row < rows; row++) {
      const y = row * (fh + gap) + gap / 2 - ((time * 6 * u) % (fh + gap));
      const off = (row % 2 ? -1 : 1) * ((time * 14 * u) % (fw + gap));
      const cols = Math.ceil(w / (fw + gap)) + 3;
      for (let col = -1; col < cols; col++) {
        const x = col * (fw + gap) + off - (row % 2 ? 0 : fw);
        c.strokeStyle = rgba(colors.text, 0.16);
        c.fillStyle = rgba(colors.text, 0.03);
        c.beginPath(); rr(c, x, y, fw, fh, 14 * u); c.fill(); c.stroke();
        c.fillStyle = rgba(colors.text, 0.1);
        for (let i = 0; i < 5; i++) bar(c, x + 14 * u, y + 40 * u + i * 30 * u, fw * (0.4 + hash(col, row, i) * 0.4), 7 * u);
        // The hotspot and its link to the next screen.
        const hx = x + fw - 30 * u; const hy = y + fh * (0.35 + hash(col, row) * 0.4);
        c.strokeStyle = rgba(colors.accent, 0.45);
        c.strokeRect(hx - 18 * u, hy - 10 * u, 36 * u, 20 * u);
        const tx = x + fw + gap; const ty = y + fh / 2;
        c.beginPath(); c.moveTo(hx + 18 * u, hy); c.bezierCurveTo(hx + gap * 0.7, hy, tx - gap * 0.5, ty, tx, ty); c.stroke();
        head(c, tx, ty, 0, 9 * u, 'filled', rgba(colors.accent, 0.45));
        const k = (time * 0.35 + hash(col, row, 3)) % 1;
        const bx = (1 - k) ** 3 * (hx + 18 * u) + 3 * (1 - k) ** 2 * k * (hx + gap * 0.7) + 3 * (1 - k) * k * k * (tx - gap * 0.5) + k ** 3 * tx;
        const by = (1 - k) ** 3 * hy + 3 * (1 - k) ** 2 * k * hy + 3 * (1 - k) * k * k * ty + k ** 3 * ty;
        token(c, bx, by, 4 * u * SIZE, colors.accent);
      }
    }
  }

  /** Type specimens: big letter pairs in several weights over their baselines, and a type scale. */
  typography(c, w, h, time, colors, u) {
    const cw = 300 * u; const ch = 220 * u;
    const field = drift(w, h, time, { cw, ch, vx: 7 * u, vy: -5 * u });
    const pairs = ['Aa', 'Ag', 'Rr', 'Qq', 'Ee', 'Gg', 'Mm', 'Ss'];
    const weights = [300, 400, 600, 800];
    for (const cell of field.list) {
      const size = (54 + cell.r * 70) * u;
      const text = pairs[Math.floor(hash(cell.gx, cell.gy, 4) * pairs.length)];
      c.font = `${weights[Math.floor(cell.r * 4)]} ${size}px ${cell.r > 0.5 ? 'Georgia, serif' : 'system-ui, sans-serif'}`;
      c.fillStyle = rgba(cell.r > 0.8 ? colors.accent : colors.text, 0.14);
      c.textBaseline = 'alphabetic';
      c.fillText(text, cell.x - size * 0.6, cell.y + size * 0.3);
      c.strokeStyle = rgba(colors.accent, 0.2);
      c.lineWidth = this.lw(w);
      c.setLineDash([3 * u, 4 * u]);
      polyline(c, [[cell.x - cw * 0.42, cell.y + size * 0.3], [cell.x + cw * 0.42, cell.y + size * 0.3]]);
      polyline(c, [[cell.x - cw * 0.42, cell.y - size * 0.22], [cell.x + cw * 0.42, cell.y - size * 0.22]]);
      c.setLineDash([]);
    }
    // A type scale down the left edge.
    c.fillStyle = rgba(colors.text, 0.1);
    for (let i = 0; i < 7; i++) bar(c, 30 * u, 60 * u + i * 56 * u, (280 - i * 32) * u * (0.9 + 0.1 * Math.sin(time + i)), (22 - i * 2.6) * u);
  }

  /** Colour palettes: rows of swatches whose tints slide through the colour wheel. */
  palette(c, w, h, time, colors, u) {
    const size = 74 * u; const gap = 14 * u;
    const rows = Math.ceil(h / (size + gap * 3)) + 1;
    const cols = Math.ceil(w / (size + gap)) + 2;
    for (let row = 0; row < rows; row++) {
      const hue = (row * 47 + time * 6) % 360;
      const off = ((time * (row % 2 ? 10 : -10) * u) % (size + gap));
      const y = row * (size + gap * 3) + gap;
      for (let col = -1; col < cols; col++) {
        const x = col * (size + gap) + off;
        const light = 25 + ((col + 20) % 9) * 8;
        const a = Math.min(1, 0.11 * BOOST * (colors.dark ? 1 : 1.2));
        c.fillStyle = `hsla(${hue}, 70%, ${light}%, ${a})`;
        c.beginPath(); rr(c, x, y, size, size, 12 * u); c.fill();
        c.fillStyle = rgba(colors.text, 0.09);
        bar(c, x + 6 * u, y + size + 12 * u, size * 0.6, 5 * u);
      }
    }
  }

  /** Frames with column grids: pink columns and gutters breathing between 4, 8 and 12 columns. */
  layoutgrid(c, w, h, time, colors, u) {
    const pink = '#FF5C8A';
    const count = [4, 8, 12][Math.floor(time / 6) % 3];
    const margin = 40 * u; const gutter = 20 * u;
    const colW = (w - margin * 2 - gutter * (count - 1)) / count;
    const fade = Math.min(1, (time % 6) / 0.8, (6 - (time % 6)) / 0.8);
    c.fillStyle = rgba(pink, 0.06 * fade);
    for (let i = 0; i < count; i++) c.fillRect(margin + i * (colW + gutter), 0, colW, h);
    // A baseline grid.
    c.strokeStyle = rgba(colors.accent, 0.08);
    c.lineWidth = 1;
    for (let y = (time * 8 * u) % (8 * u * 3); y < h; y += 24 * u) polyline(c, [[0, y], [w, y]]);
    // Blocks snapped to the columns.
    for (let i = 0; i < 9; i++) {
      const span = 1 + Math.floor(hash(i, 2) * Math.max(1, count / 2));
      const start = Math.floor(hash(i, 3) * (count - span + 1));
      const y = ((hash(i, 4) * h + time * (10 + i * 2) * u) % (h + 200 * u)) - 100 * u;
      c.fillStyle = rgba(colors.text, 0.06);
      c.strokeStyle = rgba(colors.text, 0.14);
      c.beginPath(); rr(c, margin + start * (colW + gutter), y, span * colW + (span - 1) * gutter, (60 + hash(i, 5) * 80) * u, 6 * u); c.fill(); c.stroke();
    }
  }

  /** Pen paths: curves with their anchor points and handles swinging. */
  bezier(c, w, h, time, colors, u) {
    for (let k = 0; k < 4; k++) {
      const points = [];
      const n = 6;
      for (let i = 0; i <= n; i++) {
        const x = (i / n) * w * 1.1 - w * 0.05;
        const y = h * (0.2 + k * 0.2) + Math.sin(time * 0.5 + i * 1.3 + k) * h * 0.08;
        const a = Math.sin(time * 0.4 + i + k * 2) * 0.9;
        const len = (60 + 30 * Math.sin(time * 0.3 + i)) * u;
        points.push({ x, y, hx: Math.cos(a) * len, hy: Math.sin(a) * len });
      }
      c.strokeStyle = rgba(k === 1 ? colors.accent : colors.text, k === 1 ? 0.3 : 0.15);
      c.lineWidth = this.lw(w) * 2;
      c.beginPath();
      c.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        const p = points[i - 1]; const q = points[i];
        c.bezierCurveTo(p.x + p.hx, p.y + p.hy, q.x - q.hx, q.y - q.hy, q.x, q.y);
      }
      c.stroke();
      c.lineWidth = this.lw(w);
      for (const p of points) {
        c.strokeStyle = rgba(colors.accent, 0.25);
        polyline(c, [[p.x - p.hx, p.y - p.hy], [p.x + p.hx, p.y + p.hy]]);
        c.fillStyle = rgba(colors.accent, 0.35);
        for (const s of [-1, 1]) { c.beginPath(); c.arc(p.x + s * p.hx, p.y + s * p.hy, 3.5 * u * SIZE, 0, Math.PI * 2); c.fill(); }
        c.fillStyle = rgba(colors.bg, 1);
        c.strokeStyle = rgba(colors.text, 0.4);
        c.fillRect(p.x - 4 * u * SIZE, p.y - 4 * u * SIZE, 8 * u * SIZE, 8 * u * SIZE);
        c.strokeRect(p.x - 4 * u * SIZE, p.y - 4 * u * SIZE, 8 * u * SIZE, 8 * u * SIZE);
      }
    }
  }

  /** A layer stack: sheets pulled apart in perspective and put back together. */
  layers(c, w, h, time, colors, u) {
    const stacks = Math.max(2, Math.round(w / (520 * u)));
    for (let sIndex = 0; sIndex < stacks; sIndex++) {
      const cx = (sIndex + 0.5) * (w / stacks);
      const cy = h * (0.45 + 0.08 * Math.sin(time * 0.3 + sIndex));
      const spread = (0.5 + 0.5 * Math.sin(time * 0.5 + sIndex * 1.7)) * 46 * u;
      const sw = 200 * u; const sh = 120 * u;
      for (let i = 0; i < 6; i++) {
        const y = cy + (2.5 - i) * spread;
        const skew = (x, yy) => [cx + x - yy * 0.9, y + yy * 0.5 + x * 0.0];
        const corners = [skew(-sw / 2, -sh / 2), skew(sw / 2, -sh / 2), skew(sw / 2, sh / 2), skew(-sw / 2, sh / 2)];
        c.fillStyle = rgba(i === 5 ? colors.accent : colors.text, i === 5 ? 0.1 : 0.04);
        c.strokeStyle = rgba(i === 5 ? colors.accent : colors.text, i === 5 ? 0.35 : 0.16);
        c.lineWidth = this.lw(w);
        c.beginPath(); corners.forEach(([x, yy], k) => c[k ? 'lineTo' : 'moveTo'](x, yy)); c.closePath(); c.fill(); c.stroke();
      }
    }
    // The layers list along the left.
    for (let i = 0; i < 16; i++) {
      const y = 50 * u + i * 30 * u;
      const depth = Math.floor(hash(i, 7) * 3);
      c.fillStyle = rgba(colors.text, 0.1);
      c.fillRect(24 * u + depth * 16 * u, y - 5 * u, 10 * u, 10 * u);
      bar(c, 42 * u + depth * 16 * u, y, (60 + hash(i, 8) * 80) * u, 6 * u);
    }
  }

  /** Auto layout: rows of items whose gap and padding grow and shrink, with the spacing shown in pink. */
  autolayout(c, w, h, time, colors, u) {
    const pink = '#FF5C8A';
    const rows = Math.ceil(h / (150 * u));
    for (let row = 0; row < rows; row++) {
      const n = 3 + (row % 4);
      const gapPx = (12 + 18 * (0.5 + 0.5 * Math.sin(time * 0.8 + row))) * u;
      const pad = (14 + 10 * (0.5 + 0.5 * Math.cos(time * 0.6 + row))) * u;
      const itemW = 70 * u; const itemH = 60 * u;
      const total = n * itemW + (n - 1) * gapPx + pad * 2;
      const x0 = ((row * 211 * u + time * (row % 2 ? 12 : -12) * u) % (w + total)) - total / 2;
      const y = row * 150 * u + 40 * u;
      c.strokeStyle = rgba(colors.accent, 0.3);
      c.fillStyle = rgba(colors.accent, 0.04);
      c.lineWidth = this.lw(w);
      c.beginPath(); rr(c, x0, y, total, itemH + pad * 2, 10 * u); c.fill(); c.stroke();
      for (let i = 0; i < n; i++) {
        const x = x0 + pad + i * (itemW + gapPx);
        c.fillStyle = rgba(colors.text, 0.08);
        c.beginPath(); rr(c, x, y + pad, itemW, itemH, 6 * u); c.fill();
        if (i < n - 1) { c.fillStyle = rgba(pink, 0.18); c.fillRect(x + itemW, y + pad, gapPx, itemH); }
      }
      c.fillStyle = rgba(pink, 0.1);
      c.fillRect(x0, y, pad, itemH + pad * 2);
    }
  }

  /** Soft gradients drifting, and a gradient bar with its stops. */
  gradients(c, w, h, time, colors) {
    for (let i = 0; i < 6; i++) {
      const x = w * (0.5 + 0.45 * Math.sin(time * 0.13 + i * 2.1));
      const y = h * (0.5 + 0.45 * Math.cos(time * 0.11 + i * 1.7));
      const r = Math.max(w, h) * (0.22 + 0.08 * Math.sin(time * 0.2 + i));
      const hue = (i * 60 + time * 5) % 360;
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      const a = Math.min(1, 0.09 * BOOST);
      g.addColorStop(0, `hsla(${hue}, 80%, 60%, ${a})`);
      g.addColorStop(1, `hsla(${hue}, 80%, 60%, 0)`);
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
    }
    const bx = w * 0.15; const by = h * 0.82; const bw = w * 0.7; const bh = 14 * (w / 1600);
    const lin = c.createLinearGradient(bx, 0, bx + bw, 0);
    lin.addColorStop(0, rgba(colors.accent, 0.35));
    lin.addColorStop(1, rgba(colors.text, 0.05));
    c.fillStyle = lin;
    c.fillRect(bx, by, bw, bh);
    for (const f of [0, 0.5 + 0.3 * Math.sin(time * 0.6), 1]) {
      c.strokeStyle = rgba(colors.text, 0.4);
      c.lineWidth = this.lw(w);
      c.strokeRect(bx + f * bw - bh * 0.6, by - bh * 0.6, bh * 1.2, bh * 2.2);
    }
  }

  /** A field of line icons (home, heart, star, bell, search, user …) drifting by. */
  icons(c, w, h, time, colors, u) {
    const cw = 120 * u; const ch = 120 * u;
    const field = drift(w, h, time, { cw, ch, vx: 6 * u, vy: 6 * u });
    c.lineWidth = this.lw(w) * 1.8;
    c.lineCap = 'round'; c.lineJoin = 'round';
    for (const cell of field.list) {
      const s = 18 * u * (0.8 + cell.r * 0.5);
      const { x, y } = cell;
      c.strokeStyle = rgba(cell.r > 0.85 ? colors.accent : colors.text, 0.2);
      c.beginPath();
      switch (Math.floor(hash(cell.gx, cell.gy, 5) * 8)) {
        case 0: c.moveTo(x - s, y); c.lineTo(x, y - s); c.lineTo(x + s, y); c.moveTo(x - s * 0.7, y - s * 0.2); c.lineTo(x - s * 0.7, y + s); c.lineTo(x + s * 0.7, y + s); c.lineTo(x + s * 0.7, y - s * 0.2); break;
        case 1: c.moveTo(x, y + s); c.bezierCurveTo(x - s * 1.6, y - s * 0.2, x - s * 0.6, y - s * 1.4, x, y - s * 0.4); c.bezierCurveTo(x + s * 0.6, y - s * 1.4, x + s * 1.6, y - s * 0.2, x, y + s); break;
        case 2: for (let k = 0; k <= 10; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 5; const r = k % 2 ? s * 0.45 : s; c[k ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r); } break;
        case 3: c.moveTo(x - s * 0.8, y + s * 0.5); c.quadraticCurveTo(x - s * 0.8, y - s, x, y - s); c.quadraticCurveTo(x + s * 0.8, y - s, x + s * 0.8, y + s * 0.5); c.closePath(); c.moveTo(x - s * 0.25, y + s * 0.8); c.lineTo(x + s * 0.25, y + s * 0.8); break;
        case 4: c.arc(x - s * 0.2, y - s * 0.2, s * 0.6, 0, Math.PI * 2); c.moveTo(x + s * 0.25, y + s * 0.25); c.lineTo(x + s, y + s); break;
        case 5: c.arc(x, y - s * 0.4, s * 0.45, 0, Math.PI * 2); c.moveTo(x - s, y + s); c.quadraticCurveTo(x, y - s * 0.1, x + s, y + s); break;
        case 6: c.rect(x - s, y - s * 0.7, s * 2, s * 1.4); c.moveTo(x - s, y - s * 0.7); c.lineTo(x, y + s * 0.1); c.lineTo(x + s, y - s * 0.7); break;
        default: c.arc(x, y, s, 0, Math.PI * 2); c.moveTo(x, y - s * 0.5); c.lineTo(x, y); c.lineTo(x + s * 0.4, y + s * 0.3);
      }
      c.stroke();
    }
    c.lineCap = 'butt';
  }

  /** Phones, tablets and laptops floating, their screens filled with content bars. */
  devices(c, w, h, time, colors, u) {
    const cw = 380 * u; const ch = 360 * u;
    const field = drift(w, h, time, { cw, ch, vx: -8 * u, vy: -3 * u });
    c.lineWidth = this.lw(w) * 1.3;
    for (const cell of field.list) {
      const kind = Math.floor(cell.r * 3);
      const [dw, dh, radius] = kind === 0 ? [110 * u, 220 * u, 18 * u] : kind === 1 ? [200 * u, 260 * u, 14 * u] : [260 * u, 165 * u, 8 * u];
      const x = cell.x - dw / 2; const y = cell.y - dh / 2;
      c.strokeStyle = rgba(colors.text, 0.18);
      c.fillStyle = rgba(colors.text, 0.03);
      c.beginPath(); rr(c, x, y, dw, dh, radius); c.fill(); c.stroke();
      if (kind === 2) { c.beginPath(); rr(c, x - 22 * u, y + dh, dw + 44 * u, 12 * u, 6 * u); c.stroke(); }
      const inset = kind === 2 ? 10 * u : 8 * u;
      c.fillStyle = rgba(colors.accent, 0.1);
      c.fillRect(x + inset, y + inset * 2.5, dw - inset * 2, dh * 0.22);
      c.fillStyle = rgba(colors.text, 0.1);
      const lines = Math.floor((dh * 0.55) / (14 * u));
      for (let i = 0; i < lines; i++) bar(c, x + inset, y + inset * 2.5 + dh * 0.28 + i * 14 * u, (dw - inset * 2) * (0.4 + 0.5 * hash(cell.gx, cell.gy, i)) * (0.85 + 0.15 * Math.sin(time + i)), 5 * u);
    }
  }

  /** A user flow: screens as cards joined by right-angle arrows, dots running from start to end. */
  flows(c, w, h, time, colors, u) {
    const cw = 260 * u; const ch = 180 * u;
    const field = drift(w, h, time, { cw, ch, vx: 12 * u, vy: 0 });
    c.lineWidth = this.lw(w) * 1.2;
    for (const cell of field.list) {
      const bw = 120 * u; const bh = 70 * u;
      const decision = cell.r > 0.8;
      c.strokeStyle = rgba(decision ? colors.accent : colors.text, 0.22);
      c.fillStyle = rgba(colors.text, 0.035);
      c.beginPath();
      if (decision) { c.moveTo(cell.x, cell.y - bh * 0.6); c.lineTo(cell.x + bw * 0.5, cell.y); c.lineTo(cell.x, cell.y + bh * 0.6); c.lineTo(cell.x - bw * 0.5, cell.y); c.closePath(); } else rr(c, cell.x - bw / 2, cell.y - bh / 2, bw, bh, 10 * u);
      c.fill(); c.stroke();
      c.fillStyle = rgba(colors.text, 0.12);
      bar(c, cell.x - bw * 0.3, cell.y, bw * 0.6, 6 * u);
      const next = field.at(cell.gx + 1, cell.gy);
      if (!next) continue;
      const from = [cell.x + bw / 2, cell.y]; const to = [next.x - bw / 2, next.y];
      const mid = (from[0] + to[0]) / 2;
      const path = [from, [mid, from[1]], [mid, to[1]], to];
      c.strokeStyle = rgba(colors.text, 0.18);
      polyline(c, path);
      head(c, to[0], to[1], 0, 8 * u, 'filled', rgba(colors.text, 0.18));
      const [tx, ty] = along(path, (time * 0.4 + cell.r) % 1);
      token(c, tx, ty, 3.5 * u * SIZE, colors.accent);
    }
  }

  /** Hand-off: boxes with red-line measurements between them and their sizes. */
  handoff(c, w, h, time, colors, u) {
    const red = '#F24822';
    const cw = 320 * u; const ch = 240 * u;
    const field = drift(w, h, time, { cw, ch, vx: 5 * u, vy: 7 * u });
    c.lineWidth = this.lw(w);
    for (const cell of field.list) {
      const bw = (90 + cell.r * 70) * u; const bh = (50 + hash(cell.gx, cell.gy, 3) * 60) * u;
      const b = { x: cell.x - bw / 2, y: cell.y - bh / 2, w: bw, h: bh };
      c.fillStyle = rgba(colors.text, 0.05);
      c.strokeStyle = rgba(colors.text, 0.16);
      c.beginPath(); rr(c, b.x, b.y, b.w, b.h, 6 * u); c.fill(); c.stroke();
      const show = Math.sin(time * 0.7 + cell.r * 9) > -0.2;
      if (!show) continue;
      const right = field.at(cell.gx + 1, cell.gy);
      c.strokeStyle = rgba(red, 0.45);
      c.fillStyle = rgba(red, 0.45);
      if (right) {
        const x1 = b.x + b.w; const x2 = right.x - (90 + right.r * 70) * u / 2;
        polyline(c, [[x1, cell.y], [x2, cell.y]]);
        polyline(c, [[x1, cell.y - 5 * u], [x1, cell.y + 5 * u]]);
        polyline(c, [[x2, cell.y - 5 * u], [x2, cell.y + 5 * u]]);
        c.beginPath(); rr(c, (x1 + x2) / 2 - 16 * u, cell.y - 22 * u, 32 * u, 14 * u, 3 * u); c.fill();
      }
      c.setLineDash([3 * u, 3 * u]);
      polyline(c, [[b.x, b.y + b.h + 10 * u], [b.x + b.w, b.y + b.h + 10 * u]]);
      c.setLineDash([]);
    }
  }

  /** A mood board: picture cards, swatches and notes pinned at angles, floating gently. */
  moodboard(c, w, h, time, colors, u) {
    for (const [i, it] of this.items.entries()) {
      const x = ((it.x * w + time * (6 + it.v * 10) * u) % (w + 300 * u)) - 150 * u;
      const y = it.y * h + Math.sin(time * 0.4 + i) * 20 * u;
      const cw = (110 + it.s * 120) * u; const ch = cw * (0.8 + it.h * 0.5);
      c.save();
      c.translate(x, y);
      c.rotate((it.z - 0.5) * 0.4 + Math.sin(time * 0.3 + i) * 0.03);
      c.fillStyle = rgba(colors.text, 0.06);
      c.fillRect(-cw / 2 + 5 * u, -ch / 2 + 6 * u, cw, ch);
      c.fillStyle = rgba(colors.bg, 1);
      c.strokeStyle = rgba(colors.text, 0.16);
      c.lineWidth = this.lw(w);
      c.fillRect(-cw / 2, -ch / 2, cw, ch);
      c.strokeRect(-cw / 2, -ch / 2, cw, ch);
      const hue = (it.h * 360 + time * 4) % 360;
      c.fillStyle = `hsla(${hue}, 60%, 55%, ${Math.min(1, 0.16 * BOOST)})`;
      c.fillRect(-cw / 2 + 8 * u, -ch / 2 + 8 * u, cw - 16 * u, ch * 0.66);
      c.fillStyle = rgba(colors.text, 0.12);
      bar(c, -cw / 2 + 8 * u, ch / 2 - 18 * u, cw * 0.5, 5 * u);
      c.restore();
    }
  }

  /** Basic shapes tumbling down, the selected one with its handles. */
  shapes(c, w, h, time, colors, u) {
    for (const [i, it] of this.items.entries()) {
      const size = (24 + it.s * 46) * u;
      const y = ((it.y * h + time * (18 + it.v * 30) * u) % (h + size * 3)) - size * 1.5;
      const x = it.x * w + Math.sin(time * 0.5 + i) * 18 * u;
      c.save();
      c.translate(x, y);
      c.rotate(time * (it.z - 0.5) * 0.8 + i);
      const tone = it.h > 0.7 ? colors.accent : colors.text;
      c.fillStyle = rgba(tone, 0.08);
      c.strokeStyle = rgba(tone, 0.22);
      c.lineWidth = this.lw(w);
      c.beginPath();
      const kind = Math.floor(it.h * 5);
      if (kind === 0) rr(c, -size / 2, -size / 2, size, size, size * 0.15);
      else if (kind === 1) c.arc(0, 0, size / 2, 0, Math.PI * 2);
      else if (kind === 2) { c.moveTo(0, -size / 2); c.lineTo(size / 2, size / 2); c.lineTo(-size / 2, size / 2); c.closePath(); } else {
        const points = kind === 3 ? 10 : 6;
        for (let k = 0; k <= points; k++) { const a = -Math.PI / 2 + (k * Math.PI * 2) / points; const r = kind === 3 && k % 2 ? size * 0.22 : size / 2; c[k ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
      }
      c.fill(); c.stroke();
      if (i % 9 === 0) {
        c.strokeStyle = rgba(colors.accent, 0.5);
        c.strokeRect(-size / 2 - 4 * u, -size / 2 - 4 * u, size + 8 * u, size + 8 * u);
        c.fillStyle = rgba(colors.bg, 1);
        for (const [hx, hy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { c.fillRect(hx * (size / 2 + 4 * u) - 3 * u, hy * (size / 2 + 4 * u) - 3 * u, 6 * u, 6 * u); c.strokeRect(hx * (size / 2 + 4 * u) - 3 * u, hy * (size / 2 + 4 * u) - 3 * u, 6 * u, 6 * u); }
      }
      c.restore();
    }
  }

  /** Design tokens: chips (a value dot and a name) in groups, aliases linked to their base tokens. */
  tokens(c, w, h, time, colors, u) {
    const cw = 230 * u; const ch = 64 * u;
    const field = drift(w, h, time, { cw, ch, vx: -10 * u, vy: 0 });
    c.lineWidth = this.lw(w);
    for (const cell of field.list) {
      const alias = hash(cell.gx, cell.gy, 6) > 0.7;
      const pw = cw * 0.78; const ph = 30 * u;
      c.fillStyle = rgba(colors.text, 0.05);
      c.strokeStyle = rgba(alias ? colors.accent : colors.text, alias ? 0.3 : 0.14);
      c.beginPath(); rr(c, cell.x - pw / 2, cell.y - ph / 2, pw, ph, ph / 2); c.fill(); c.stroke();
      const hue = Math.floor(hash(cell.gx, 9) * 360);
      c.fillStyle = `hsla(${hue}, 65%, 55%, ${Math.min(1, 0.3 * BOOST)})`;
      c.beginPath(); c.arc(cell.x - pw / 2 + ph / 2, cell.y, ph * 0.3, 0, Math.PI * 2); c.fill();
      c.fillStyle = rgba(colors.text, 0.13);
      bar(c, cell.x - pw / 2 + ph, cell.y, pw * 0.5, 5 * u);
      const below = field.at(cell.gx, cell.gy + 1);
      if (alias && below) {
        c.strokeStyle = rgba(colors.accent, 0.2 + 0.15 * Math.sin(time * 2 + cell.r * 7));
        c.beginPath(); c.moveTo(cell.x + pw / 2, cell.y); c.quadraticCurveTo(cell.x + pw / 2 + 30 * u, (cell.y + below.y) / 2, below.x + pw / 2, below.y); c.stroke();
      }
    }
  }

  /** One frame resized back and forth: its cards reflow from one to four columns. */
  responsive(c, w, h, time, colors, u) {
    const k = 0.5 + 0.5 * Math.sin(time * 0.35);
    const fw = w * (0.3 + 0.55 * k); const fh = h * 0.78;
    const x = (w - fw) / 2; const y = h * 0.11;
    c.strokeStyle = rgba(colors.accent, 0.4);
    c.lineWidth = this.lw(w) * 1.4;
    c.fillStyle = rgba(colors.text, 0.025);
    c.beginPath(); rr(c, x, y, fw, fh, 10 * u); c.fill(); c.stroke();
    c.fillStyle = rgba(colors.accent, 0.5);
    for (const hx of [x, x + fw]) c.fillRect(hx - 4 * u, y + fh / 2 - 14 * u, 8 * u, 28 * u);
    const cols = Math.max(1, Math.min(4, Math.floor(fw / (230 * u))));
    const gap = 16 * u; const pad = 22 * u;
    const cardW = (fw - pad * 2 - gap * (cols - 1)) / cols; const cardH = 110 * u;
    c.fillStyle = rgba(colors.text, 0.09);
    c.fillRect(x + pad, y + pad, fw - pad * 2, 36 * u);
    for (let i = 0; i < 12; i++) {
      const cx = x + pad + (i % cols) * (cardW + gap);
      const cy = y + pad + 56 * u + Math.floor(i / cols) * (cardH + gap);
      if (cy + cardH > y + fh - pad) break;
      c.fillStyle = rgba(colors.text, 0.06);
      c.beginPath(); rr(c, cx, cy, cardW, cardH, 8 * u); c.fill();
      c.fillStyle = rgba(colors.accent, 0.14);
      c.fillRect(cx + 8 * u, cy + 8 * u, cardW - 16 * u, cardH * 0.45);
      c.fillStyle = rgba(colors.text, 0.12);
      bar(c, cx + 8 * u, cy + cardH * 0.72, cardW * 0.6, 5 * u);
    }
  }

  /** Kerning: letter pairs pulled together and apart, with the spacing between them marked. */
  kerning(c, w, h, time, colors, u) {
    const pairs = ['AV', 'To', 'Wa', 'LT', 'Yo', 'P.', 'Ty', 'VA'];
    const size = 120 * u;
    const cols = Math.max(2, Math.floor(w / (360 * u)));
    const rows = Math.max(2, Math.floor(h / (260 * u)));
    c.textBaseline = 'alphabetic';
    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        const i = r * cols + col;
        const pair = pairs[i % pairs.length];
        const cx = (col + 0.5) * (w / cols); const cy = (r + 0.62) * (h / rows);
        c.font = `700 ${size}px system-ui, sans-serif`;
        const a = c.measureText(pair[0]).width;
        const kern = (Math.sin(time * 0.9 + i) * 0.5 - 0.15) * size * 0.25;
        c.fillStyle = rgba(i % 3 ? colors.text : colors.accent, 0.14);
        c.fillText(pair[0], cx - a, cy);
        c.fillText(pair[1], cx + kern, cy);
        c.strokeStyle = rgba('#FF5C8A', 0.35);
        c.lineWidth = this.lw(w);
        polyline(c, [[cx, cy - size * 0.8], [cx, cy + 12 * u]]);
        polyline(c, [[cx + kern, cy - size * 0.8], [cx + kern, cy + 12 * u]]);
        c.fillStyle = rgba('#FF5C8A', 0.18);
        c.fillRect(Math.min(cx, cx + kern), cy - size * 0.8, Math.abs(kern), size * 0.8 + 12 * u);
      }
    }
  }

  /** Spacing guides: the distances between boxes shown in pink as the pointer would show them. */
  spacing(c, w, h, time, colors, u) {
    const pink = '#FF5C8A';
    const cw = 280 * u; const ch = 220 * u;
    const field = drift(w, h, time, { cw, ch, vx: 0, vy: -10 * u });
    c.lineWidth = this.lw(w);
    for (const cell of field.list) {
      const bw = (70 + cell.r * 60) * u; const bh = (50 + hash(cell.gx, cell.gy, 2) * 50) * u;
      c.strokeStyle = rgba(colors.text, 0.15);
      c.fillStyle = rgba(colors.text, 0.04);
      c.beginPath(); rr(c, cell.x - bw / 2, cell.y - bh / 2, bw, bh, 4 * u); c.fill(); c.stroke();
      const below = field.at(cell.gx, cell.gy + 1);
      const right = field.at(cell.gx + 1, cell.gy);
      const pulse = 0.5 + 0.5 * Math.sin(time * 1.3 + cell.r * 6);
      c.strokeStyle = rgba(pink, 0.25 + 0.3 * pulse);
      c.fillStyle = rgba(pink, 0.25 + 0.3 * pulse);
      if (below) {
        const y1 = cell.y + bh / 2; const y2 = below.y - (50 + hash(below.gx, below.gy, 2) * 50) * u / 2;
        polyline(c, [[cell.x, y1], [cell.x, y2]]);
        c.beginPath(); rr(c, cell.x + 6 * u, (y1 + y2) / 2 - 7 * u, 28 * u, 14 * u, 3 * u); c.fill();
      }
      if (right) {
        const x1 = cell.x + bw / 2; const x2 = right.x - (70 + right.r * 60) * u / 2;
        c.setLineDash([4 * u, 3 * u]);
        polyline(c, [[x1, cell.y], [x2, cell.y]]);
        c.setLineDash([]);
      }
    }
  }

  /** The pixel grid, zoomed in: pixels light up and fade, a cursor shape drawn in them. */
  pixels(c, w, h, time, colors, u) {
    const px = 22 * u;
    const cols = Math.ceil(w / px) + 1; const rows = Math.ceil(h / px) + 1;
    c.strokeStyle = rgba(colors.text, 0.06);
    c.lineWidth = 1;
    c.beginPath();
    for (let i = 0; i < cols; i++) { c.moveTo(i * px, 0); c.lineTo(i * px, h); }
    for (let j = 0; j < rows; j++) { c.moveTo(0, j * px); c.lineTo(w, j * px); }
    c.stroke();
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const v = Math.sin(time * 0.9 + hash(i, j) * 30) * 0.5 + 0.5;
        if (v < 0.86) continue;
        c.fillStyle = rgba(hash(i, j, 3) > 0.6 ? colors.accent : colors.text, (v - 0.86) * 1.2);
        c.fillRect(i * px + 1, j * px + 1, px - 2, px - 2);
      }
    }
    // An arrow pointer made of pixels, wandering.
    const shape = ['1', '11', '111', '1111', '11111', '111111', '1111111', '11111', '11011', '1001 1', '0000 1'];
    const ox = Math.floor((w / px) * (0.5 + 0.35 * Math.sin(time * 0.2))); const oy = Math.floor((h / px) * (0.45 + 0.3 * Math.cos(time * 0.17)));
    c.fillStyle = rgba(colors.accent, 0.4);
    shape.forEach((rowText, j) => [...rowText].forEach((ch, i) => { if (ch === '1') c.fillRect((ox + i) * px + 1, (oy + j) * px + 1, px - 2, px - 2); }));
  }

  /** Sketching: wobbly pencil strokes drawn bit by bit, then fading away. */
  sketch(c, w, h, time, colors, u) {
    c.lineCap = 'round'; c.lineJoin = 'round';
    for (const [i, it] of this.items.entries()) {
      const period = 7 + it.v * 4;
      const round = Math.floor((time + it.z * period) / period);
      const k = ((time + it.z * period) % period) / period;
      const seedX = hash(i, round, 1); const seedY = hash(i, round, 2);
      const cx = seedX * w; const cy = seedY * h;
      const size = (90 + hash(i, round, 3) * 160) * u;
      const kind = Math.floor(hash(i, round, 4) * 3);
      const steps = 60;
      const shown = Math.floor(Math.min(1, k * 1.6) * steps);
      const alpha = 0.3 * Math.min(1, (1 - k) * 3);
      c.strokeStyle = rgba(i % 3 ? colors.text : colors.accent, alpha);
      c.lineWidth = this.lw(w) * 2.2;
      c.beginPath();
      for (let s = 0; s <= shown; s++) {
        const f = s / steps;
        const wob = (hash(i, round, s) - 0.5) * 6 * u;
        let x; let y;
        if (kind === 0) { const a = f * Math.PI * 2.1; x = cx + Math.cos(a) * size * 0.5 + wob; y = cy + Math.sin(a) * size * 0.35 + wob; } else if (kind === 1) {
          const side = Math.min(3, Math.floor(f * 4)); const g = f * 4 - side;
          const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]];
          x = cx + (corners[side][0] + (corners[side + 1][0] - corners[side][0]) * g) * size * 0.5 + wob;
          y = cy + (corners[side][1] + (corners[side + 1][1] - corners[side][1]) * g) * size * 0.32 + wob;
        } else { x = cx - size + f * size * 2; y = cy + Math.sin(f * Math.PI * 3) * size * 0.2 + wob; }
        c[s ? 'lineTo' : 'moveTo'](x, y);
      }
      c.stroke();
    }
    c.lineCap = 'butt';
  }

  /** Collaborators' pointers, each with its colour and name tag, moving over frames. */
  cursors(c, w, h, time, colors, u) {
    // Faint frames underneath.
    c.strokeStyle = rgba(colors.text, 0.1);
    c.lineWidth = this.lw(w);
    for (let i = 0; i < 5; i++) { c.beginPath(); rr(c, w * (0.08 + i * 0.18), h * (0.2 + 0.15 * (i % 2)), w * 0.14, h * 0.5, 10 * u); c.stroke(); }
    const tones = ['#F24822', '#0D99FF', '#14AE5C', '#9747FF', '#FFA629', '#FF5C8A'];
    for (const [i, it] of this.items.entries()) {
      const x = w * (0.5 + 0.42 * Math.sin(time * (0.15 + it.v * 0.12) + it.x * 9));
      const y = h * (0.5 + 0.4 * Math.sin(time * (0.12 + it.s * 0.1) + it.y * 7));
      const tone = tones[i % tones.length];
      const s = 18 * u * SIZE;
      c.fillStyle = rgba(tone, 0.55);
      c.strokeStyle = rgba(colors.bg, 0.8);
      c.lineWidth = this.lw(w);
      c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + s); c.lineTo(x + s * 0.28, y + s * 0.74); c.lineTo(x + s * 0.7, y + s * 0.7); c.closePath(); c.fill(); c.stroke();
      c.beginPath(); rr(c, x + s * 0.6, y + s * 0.8, 70 * u, 20 * u, 6 * u); c.fill();
      c.fillStyle = rgba('#FFFFFF', 0.5);
      bar(c, x + s * 0.6 + 8 * u, y + s * 0.8 + 10 * u, 50 * u, 4 * u);
    }
  }

  /** Confetti: a celebration of little shapes falling and turning. */
  confetti(c, w, h, time, colors, u) {
    const tones = [colors.accent, '#F24822', '#14AE5C', '#9747FF', '#FFA629', '#0D99FF'];
    for (const [i, it] of this.items.entries()) {
      const fall = (it.y * (h + 80 * u) + time * (30 + it.v * 50) * u) % (h + 80 * u) - 40 * u;
      const x = it.x * w + Math.sin(time * (0.8 + it.s) + i) * 30 * u;
      const s = (5 + it.s * 8) * u * SIZE;
      c.save();
      c.translate(x, fall);
      c.rotate(time * (1 + it.z * 2) + i);
      c.scale(1, Math.cos(time * (2 + it.h * 2) + i));
      c.fillStyle = rgba(tones[i % tones.length], 0.4);
      if (i % 3 === 0) { c.beginPath(); c.arc(0, 0, s / 2, 0, Math.PI * 2); c.fill(); } else c.fillRect(-s / 2, -s / 4, s, s / 2);
      c.restore();
    }
  }
}
