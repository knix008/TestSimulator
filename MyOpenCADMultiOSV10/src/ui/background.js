// Moving backgrounds for the start page and (faintly) behind the views:
// twenty-four of them (the list is ANIMATIONS in settings): aurora, waves, particles,
// constellation, bubbles, a flowing grid, a drifting flowchart, a star field, rain,
// snow, fireflies, ripples, code rain, hexagons, orbits, a lava lamp, a spiral
// galaxy, confetti, a node network, ribbons, turning wireframe solids, a technical drawing being
// drafted, a machining toolpath and a rippling triangle mesh. Colours follow the theme. The animation
// pauses while the window is hidden; `frames` counts drawn frames (tests use it).
import { ANIMATIONS } from '../domain/settings.js';

export const ANIMATION_KINDS = ANIMATIONS;

const rand = (seed) => {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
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

// Dash patterns, reused every frame (the values are set for the line width in use).
const NO_DASH = [];
const DASH = [0, 0];
const DASH_DOT = [0, 0, 0, 0];

/** Solids for the wireframe background: unit-size vertices (x, y, z) and edges (index pairs), built once. */
let wireSolidsCache = null;
function wireSolids() {
  if (wireSolidsCache) return wireSolidsCache;
  const solid = (v, e, x, y, size, spin, tilt, dots = true) => ({ v: Float32Array.from(v), e: Uint16Array.from(e), x, y, size, spin, tilt, dots });
  const ring = (v, e, count, r, y) => {
    const start = v.length / 3;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      v.push(Math.cos(a) * r, y, Math.sin(a) * r);
      e.push(start + i, start + ((i + 1) % count));
    }
    return start;
  };
  // A cube.
  const cv = [];
  const ce = [];
  for (let i = 0; i < 8; i++) cv.push(i & 1 ? 0.72 : -0.72, i & 2 ? 0.72 : -0.72, i & 4 ? 0.72 : -0.72);
  for (let i = 0; i < 8; i++) for (const b of [1, 2, 4]) if (!(i & b)) ce.push(i, i | b);
  // An icosahedron: the vertex pairs at edge length are its 30 edges.
  const g = (1 + Math.sqrt(5)) / 2;
  const n = Math.hypot(1, g);
  const iv = [];
  for (const a of [-1, 1]) for (const b of [-g, g]) iv.push(0, a / n, b / n, a / n, b / n, 0, b / n, 0, a / n);
  const ie = [];
  for (let i = 0; i < 12; i++) {
    for (let j = i + 1; j < 12; j++) {
      if (Math.abs(Math.hypot(iv[3 * i] - iv[3 * j], iv[3 * i + 1] - iv[3 * j + 1], iv[3 * i + 2] - iv[3 * j + 2]) - 2 / n) < 1e-6) ie.push(i, j);
    }
  }
  // A cylinder: two circles and four side lines.
  const yv = [];
  const ye = [];
  const bottom = ring(yv, ye, 24, 0.62, -0.8);
  const top = ring(yv, ye, 24, 0.62, 0.8);
  for (let i = 0; i < 24; i += 6) ye.push(bottom + i, top + i);
  // A hexagon nut: hexagon prism with a round hole.
  const hv = [];
  const he = [];
  const hexLow = ring(hv, he, 6, 1, -0.3);
  const hexHigh = ring(hv, he, 6, 1, 0.3);
  for (let i = 0; i < 6; i++) he.push(hexLow + i, hexHigh + i);
  ring(hv, he, 18, 0.5, -0.3);
  ring(hv, he, 18, 0.5, 0.3);
  // An octahedron.
  const ov = [1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1];
  const oe = [];
  for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) if (Math.floor(i / 2) !== Math.floor(j / 2)) oe.push(i, j);
  wireSolidsCache = [
    solid(cv, ce, 0.2, 0.3, 0.17, 0.22, 0.55),
    solid(iv, ie, 0.8, 0.28, 0.17, -0.18, 0.35),
    solid(hv, he, 0.27, 0.74, 0.13, 0.16, 1.05, false),
    solid(yv, ye, 0.75, 0.73, 0.15, -0.25, 0.6, false),
    solid(ov, oe, 0.5, 0.5, 0.09, 0.3, 0.2),
  ];
  return wireSolidsCache;
}
const WIRE_MAX_VERTICES = 90;

/**
 * The technical drawing the blueprint background draws stroke by stroke, in drawing units (y down):
 * a plate with holes (top view), its side view, centre lines, dimensions and a title block.
 * style: 0 outline, 1 centre line, 2 hidden line, 3 thin (frame, dimensions).
 */
let blueprintCache = null;
function blueprintDrawing() {
  if (blueprintCache) return blueprintCache;
  const parts = [];
  const arrows = [];
  const labels = [];
  const line = (style, x1, y1, x2, y2) => { parts.push({ arc: false, style, x1, y1, x2, y2, a0: 0, a1: 0, len: Math.hypot(x2 - x1, y2 - y1), start: 0 }); return parts.length - 1; };
  const arc = (style, cx, cy, r, a0, a1) => { parts.push({ arc: true, style, x1: cx, y1: cy, x2: r, y2: 0, a0, a1, len: Math.abs(a1 - a0) * r, start: 0 }); return parts.length - 1; };
  const dim = (x1, y1, x2, y2, text, tx, ty, vertical = false) => {
    const at = line(3, x1, y1, x2, y2);
    const angle = Math.atan2(y2 - y1, x2 - x1);
    arrows.push({ after: at, x: x1, y: y1, angle: angle + Math.PI }, { after: at, x: x2, y: y2, angle });
    labels.push({ after: at, x: tx, y: ty, text, vertical });
  };
  const P = Math.PI;
  line(3, -10, 8, 164, 8); line(3, 164, 8, 164, 98); line(3, 164, 98, -10, 98); line(3, -10, 98, -10, 8);
  // Top view: a plate with rounded corners.
  line(0, 16, 30, 84, 30); arc(0, 84, 36, 6, -P / 2, 0); line(0, 90, 36, 90, 74); arc(0, 84, 74, 6, 0, P / 2);
  line(0, 84, 80, 16, 80); arc(0, 16, 74, 6, P / 2, P); line(0, 10, 74, 10, 36); arc(0, 16, 36, 6, P, P * 1.5);
  // The bore and four holes, each with its centre lines.
  line(1, 36, 55, 64, 55); line(1, 50, 41, 50, 69);
  arc(0, 50, 55, 10, -P / 2, P * 1.5);
  for (const [x, y] of [[24, 42], [76, 42], [76, 68], [24, 68]]) {
    line(1, x - 7, y, x + 7, y); line(1, x, y - 7, x, y + 7);
    arc(0, x, y, 4.5, 0, P * 2);
  }
  // Side view, with the bore as hidden lines.
  line(0, 104, 30, 118, 30); line(0, 118, 30, 118, 80); line(0, 118, 80, 104, 80); line(0, 104, 80, 104, 30);
  line(2, 104, 45, 118, 45); line(2, 104, 65, 118, 65); line(1, 100, 55, 122, 55);
  // Dimensions.
  line(3, 10, 82, 10, 93); line(3, 90, 82, 90, 93); dim(10, 90, 90, 90, '80', 50, 88.5);
  line(3, 8, 30, -3, 30); line(3, 8, 80, -3, 80); dim(0, 80, 0, 30, '50', -1.5, 55, true);
  line(3, 104, 82, 104, 93); line(3, 118, 82, 118, 93); dim(104, 90, 118, 90, '14', 111, 88.5);
  line(3, 24, 36, 24, 19); line(3, 76, 36, 76, 19); dim(24, 22, 76, 22, '52', 50, 20.5);
  const leader = line(3, 94, 16, 50 + 10 * Math.cos(-P / 4), 55 + 10 * Math.sin(-P / 4));
  arrows.push({ after: leader, x: 50 + 10 * Math.cos(-P / 4), y: 55 + 10 * Math.sin(-P / 4), angle: Math.atan2(55 + 10 * Math.sin(-P / 4) - 16, 50 + 10 * Math.cos(-P / 4) - 94) });
  const shoulder = line(3, 94, 16, 108, 16);
  labels.push({ after: shoulder, x: 101, y: 14.5, text: 'Ø20', vertical: false });
  // Title block.
  line(3, 124, 66, 160, 66); line(3, 124, 66, 124, 94); line(3, 124, 94, 160, 94); line(3, 160, 94, 160, 66);
  line(3, 124, 76, 160, 76);
  const last = line(3, 142, 76, 142, 94);
  labels.push({ after: last, x: 133, y: 87, text: 'A-01', vertical: false }, { after: last, x: 151, y: 87, text: '1:1', vertical: false });
  let total = 0;
  for (const p of parts) { p.start = total; total += p.len; }
  blueprintCache = { parts, arrows, labels, total, box: [-10, 8, 164, 98] };
  return blueprintCache;
}

/**
 * The machining background: a zig-zag pocket then its finishing pass, and a round pocket cut by a
 * spiral then a finishing circle. Polylines in drawing units with cumulative lengths, built once.
 */
let toolpathCache = null;
function toolpaths() {
  if (toolpathCache) return toolpathCache;
  const build = (points) => {
    const xy = Float32Array.from(points);
    const cum = new Float32Array(points.length / 2);
    for (let i = 1; i < cum.length; i++) cum[i] = cum[i - 1] + Math.hypot(xy[2 * i] - xy[2 * i - 2], xy[2 * i + 1] - xy[2 * i - 1]);
    return { xy, cum, total: cum[cum.length - 1] };
  };
  const tool = 3.5;
  // Rectangular pocket (8, 18)–(78, 82): passes one tool radius in from the wall, then the wall itself.
  const x0 = 8 + tool;
  const x1 = 78 - tool;
  const y0 = 18 + tool;
  const y1 = 82 - tool;
  const zig = [];
  const passes = 11;
  for (let i = 0; i <= passes; i++) {
    const y = y0 + ((y1 - y0) * i) / passes;
    if (i % 2) zig.push(x1, y, x0, y); else zig.push(x0, y, x1, y);
  }
  zig.push(x0, y1, x0, y0, x1, y0, x1, y1, x0, y1);
  // Round pocket at (122, 50), radius 30: a spiral out, then the finishing circle.
  const spiral = [];
  const reach = 30 - tool;
  const turns = 5;
  const perTurn = 28;
  for (let i = 0; i <= turns * perTurn; i++) {
    const a = (i / perTurn) * Math.PI * 2;
    const r = (reach * i) / (turns * perTurn);
    spiral.push(122 + Math.cos(a) * r, 50 + Math.sin(a) * r);
  }
  for (let i = 1; i <= perTurn; i++) {
    const a = (i / perTurn) * Math.PI * 2;
    spiral.push(122 + Math.cos(a) * reach, 50 + Math.sin(a) * reach);
  }
  toolpathCache = { tool, paths: [build(zig), build(spiral)], box: [2, 8, 160, 92] };
  return toolpathCache;
}

/** How the drawing box [x0, y0, x1, y1] fits the canvas: scale and offset (written into `out`). */
function fitBox(box, w, h, margin, out) {
  const s = Math.min((w * margin) / (box[2] - box[0]), (h * margin) / (box[3] - box[1]));
  out[0] = s;
  out[1] = w / 2 - (s * (box[0] + box[2])) / 2;
  out[2] = h / 2 - (s * (box[1] + box[3])) / 2;
  return out;
}
const FIT = [1, 0, 0];

const MESH_ROWS = 16;
const MESH_COLS = 32;

export class AnimatedBackground {
  constructor(canvas, { colors, speed = () => 1, kind = 'aurora', vivid = false } = {}) {
    this.vivid = vivid;
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.colors = colors ?? (() => ({ bg: '#101820', accent: '#3fd6b0', text: '#ffffff', dark: true }));
    this.speed = speed;
    this.kind = ANIMATION_KINDS.includes(kind) ? kind : 'aurora';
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
    const count = {
      particles: 90, constellation: 70, bubbles: 40, flowchart: 30, starfield: 220, rain: 140, snow: 120, fireflies: 45,
      ripples: 7, coderain: 34, orbits: 8, lava: 7, spiral: 160, confetti: 80, nodes: 28,
    }[this.kind] ?? 0;
    this.items = Array.from({ length: count }, () => ({ x: r(), y: r(), z: r(), s: r(), v: r(), h: r() }));
    // Screen points of the 3D kinds, reused every frame.
    if (this.kind === 'wireframe' && !this.wireBuffer) this.wireBuffer = new Float32Array(WIRE_MAX_VERTICES * 3);
    if (this.kind === 'meshwave' && !this.meshBuffer) this.meshBuffer = new Float32Array(MESH_ROWS * MESH_COLS * 2);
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
    // Broad washes (aurora, waves, lava) are strong already; lines and dots need the most help.
    const kindBoost = { aurora: 0.75, waves: 0.7, lava: 0.8, gridflow: 0.85 }[this.kind] ?? 1;
    BOOST = this.vivid ? (colors.dark ? 2.3 : 2.9) * kindBoost : 1;
    SIZE = this.vivid ? 1.6 : 1;
    this.frames += 1;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.fillStyle = colors.bg;
    c.fillRect(0, 0, w, h);
    const fn = this[this.kind];
    if (fn) fn.call(this, c, w, h, this.time, colors);
  }

  aurora(c, w, h, time, colors) {
    const hues = [colors.accent, colors.accent2 ?? colors.accent, colors.text];
    c.globalCompositeOperation = colors.dark ? 'lighter' : 'source-over';
    for (let i = 0; i < 5; i++) {
      const x = w * (0.5 + 0.42 * Math.sin(time * 0.17 + i * 1.7));
      const y = h * (0.45 + 0.38 * Math.cos(time * 0.13 + i * 2.3));
      const r = Math.max(w, h) * (0.32 + 0.08 * Math.sin(time * 0.3 + i));
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rgba(hues[i % hues.length], colors.dark ? 0.32 : 0.22));
      g.addColorStop(1, rgba(hues[i % hues.length], 0));
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
    }
    c.globalCompositeOperation = 'source-over';
  }

  waves(c, w, h, time, colors) {
    for (let layer = 0; layer < 5; layer++) {
      c.beginPath();
      const base = h * (0.45 + layer * 0.1);
      const amp = h * (0.05 + layer * 0.012);
      c.moveTo(0, h);
      for (let x = 0; x <= w; x += Math.max(4, w / 160)) {
        c.lineTo(x, base + Math.sin(x / w * Math.PI * (2 + layer * 0.6) + time * (0.6 + layer * 0.2)) * amp + Math.sin(x / w * 9 + time * 1.3 + layer) * amp * 0.25);
      }
      c.lineTo(w, h);
      c.closePath();
      c.fillStyle = rgba(layer % 2 ? colors.accent : colors.text, 0.06 + layer * 0.025);
      c.fill();
    }
  }

  particles(c, w, h, time, colors) {
    for (const p of this.items) {
      const x = ((p.x + time * 0.02 * (0.3 + p.v)) % 1) * w;
      const y = ((p.y + Math.sin(time * 0.5 + p.h * 6) * 0.02 + 1) % 1) * h;
      const r = (1 + p.s * 3) * (w / 1400 + 0.6) * SIZE;
      c.fillStyle = rgba(p.h > 0.5 ? colors.accent : colors.text, 0.25 + p.z * 0.45);
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
    }
  }

  constellation(c, w, h, time, colors) {
    const points = this.items.map((p) => [((p.x + Math.sin(time * 0.15 + p.h * 9) * 0.04) % 1 + 1) % 1 * w, ((p.y + Math.cos(time * 0.12 + p.v * 9) * 0.04) % 1 + 1) % 1 * h]);
    const limit = Math.min(w, h) * 0.16;
    c.lineWidth = Math.max(1, w / 1600) * SIZE;
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const d = Math.hypot(points[i][0] - points[j][0], points[i][1] - points[j][1]);
        if (d < limit) {
          c.strokeStyle = rgba(colors.accent, 0.35 * (1 - d / limit));
          c.beginPath();
          c.moveTo(points[i][0], points[i][1]);
          c.lineTo(points[j][0], points[j][1]);
          c.stroke();
        }
      }
    }
    for (const [x, y] of points) {
      c.fillStyle = rgba(colors.text, 0.6);
      c.beginPath();
      c.arc(x, y, Math.max(1.5, w / 900) * SIZE, 0, Math.PI * 2);
      c.fill();
    }
  }

  bubbles(c, w, h, time, colors) {
    for (const p of this.items) {
      const r = (10 + p.s * 40) * (w / 1600 + 0.5);
      const y = h + r - (((p.y + time * 0.03 * (0.4 + p.v)) % 1) * (h + 2 * r));
      const x = p.x * w + Math.sin(time * (0.4 + p.v) + p.h * 10) * 30;
      c.strokeStyle = rgba(colors.accent, 0.35);
      c.fillStyle = rgba(colors.accent, 0.08);
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    }
  }

  gridflow(c, w, h, time, colors) {
    const horizon = h * 0.42;
    c.strokeStyle = rgba(colors.accent, 0.35);
    c.lineWidth = Math.max(1, w / 1400) * SIZE;
    for (let i = -20; i <= 20; i++) {
      c.beginPath();
      c.moveTo(w / 2 + i * w * 0.01, horizon);
      c.lineTo(w / 2 + i * w * 0.12, h);
      c.stroke();
    }
    for (let i = 0; i < 18; i++) {
      const f = ((i / 18 + time * 0.06) % 1);
      const y = horizon + (h - horizon) * f * f;
      c.strokeStyle = rgba(colors.accent, 0.1 + 0.4 * f);
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
    }
    const g = c.createLinearGradient(0, 0, 0, horizon);
    g.addColorStop(0, rgba(colors.accent, 0));
    g.addColorStop(1, rgba(colors.accent, 0.18));
    c.fillStyle = g;
    c.fillRect(0, 0, w, horizon);
  }

  /** Gantt bars drifting across, linked by thin arrows — the app's own motif. */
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
      const drift = Math.sin(time * 0.25 * (0.4 + p.v) + p.h * 6) * cw * 0.12;
      const x = (col + 0.5) * cw + drift;
      const y = ((row + 0.5) * rh + time * 6 * (0.5 + p.v * 0.2)) % (h + rh) - rh / 2;
      const size = Math.min(cw, rh) * (0.18 + p.s * 0.12);
      points.push({ x, y, size });
      c.fillStyle = rgba(p.h > 0.8 ? colors.danger ?? colors.accent : colors.accent, 0.16);
      c.strokeStyle = rgba(colors.accent, 0.45);
      c.beginPath();
      if (p.z < 0.3) { c.moveTo(x, y - size); c.lineTo(x + size * 1.3, y); c.lineTo(x, y + size); c.lineTo(x - size * 1.3, y); c.closePath(); }
      else if (p.z < 0.45) c.ellipse(x, y, size * 1.4, size * 0.7, 0, 0, Math.PI * 2);
      else if (c.roundRect) c.roundRect(x - size * 1.4, y - size * 0.7, size * 2.8, size * 1.4, size * 0.25);
      else c.rect(x - size * 1.4, y - size * 0.7, size * 2.8, size * 1.4);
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

  starfield(c, w, h, time, colors) {
    const cx = w / 2;
    const cy = h / 2;
    for (const p of this.items) {
      const z = 1 - ((p.z + time * 0.08 * (0.5 + p.v)) % 1);
      const x = cx + ((p.x - 0.5) * w) / (z * 1.4 + 0.05);
      const y = cy + ((p.y - 0.5) * h) / (z * 1.4 + 0.05);
      if (x < 0 || x > w || y < 0 || y > h) continue;
      const r = Math.max(0.6, (1 - z) * 2.6) * (w / 1600 + 0.6) * SIZE;
      c.fillStyle = rgba(p.h > 0.7 ? colors.accent : colors.text, Math.min(1, (1 - z) * 1.4));
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
    }
  }

  /** Slanted streaks falling fast. */
  rain(c, w, h, time, colors) {
    c.lineWidth = Math.max(1, w / 1400) * SIZE;
    c.lineCap = 'round';
    for (const p of this.items) {
      const length = (0.03 + p.s * 0.05) * h;
      const y = (((p.y + time * (0.35 + p.v * 0.45)) % 1.2) - 0.1) * h;
      const x = (p.x * 1.1 - 0.05) * w - y * 0.12;
      c.strokeStyle = rgba(p.h > 0.65 ? colors.accent : colors.text, 0.12 + p.z * 0.28);
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + length * 0.12, y - length);
      c.stroke();
    }
  }

  /** Flakes drifting down and swaying. */
  snow(c, w, h, time, colors) {
    const scale = (w / 1600 + 0.6) * SIZE;
    for (const p of this.items) {
      const y = (((p.y + time * (0.025 + p.v * 0.045)) % 1.1) - 0.05) * h;
      const x = ((((p.x + time * 0.004 + Math.sin(time * 0.6 + p.h * 12) * 0.02) % 1) + 1) % 1) * w;
      c.fillStyle = rgba(p.h > 0.8 ? colors.accent : colors.text, 0.3 + p.z * 0.45);
      c.beginPath();
      c.arc(x, y, (1 + p.s * 3) * scale, 0, Math.PI * 2);
      c.fill();
    }
  }

  /** Glowing dots wandering and pulsing. */
  fireflies(c, w, h, time, colors) {
    const scale = (w / 1600 + 0.6) * SIZE;
    c.globalCompositeOperation = colors.dark ? 'lighter' : 'source-over';
    for (const p of this.items) {
      const x = (0.5 + 0.46 * Math.sin(time * 0.11 * (0.5 + p.v) + p.x * 20)) * w;
      const y = (0.5 + 0.44 * Math.cos(time * 0.09 * (0.5 + p.s) + p.y * 20)) * h;
      const glow = 0.5 + 0.5 * Math.sin(time * (1 + p.h * 2) + p.z * 10);
      const r = (5 + p.s * 9) * scale * (0.7 + glow * 0.6);
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rgba(colors.accent, 0.25 + glow * 0.55));
      g.addColorStop(1, rgba(colors.accent, 0));
      c.fillStyle = g;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    c.globalCompositeOperation = 'source-over';
  }

  /** Rings spreading from points that move on each round, like drops on water. */
  ripples(c, w, h, time, colors) {
    const reach = Math.max(w, h) * 0.32;
    c.lineWidth = Math.max(1, w / 1000);
    this.items.forEach((p, i) => {
      const period = 6 + p.v * 4;
      const t = time + p.h * period;
      const round = Math.floor(t / period);
      const phase = (t % period) / period;
      const at = (n) => { const v = Math.sin(i * 12.9898 + round * 78.233 + n) * 43758.5453; return v - Math.floor(v); };
      const x = (0.1 + at(1) * 0.8) * w;
      const y = (0.1 + at(2) * 0.8) * h;
      for (const k of [1, 0.7, 0.4]) {
        c.strokeStyle = rgba(k === 1 ? colors.accent : colors.text, (1 - phase) * 0.4 * k);
        c.beginPath();
        c.arc(x, y, Math.max(0, phase * reach * k), 0, Math.PI * 2);
        c.stroke();
      }
    });
  }

  /** Columns of characters falling, a bright one at the head. */
  coderain(c, w, h, time, colors) {
    const glyphs = '0123456789ABCDEF<>{}[]=+*';
    const column = w / this.items.length;
    const size = column * 0.62;
    c.font = `${Math.round(size)}px Consolas, Menlo, monospace`;
    c.textAlign = 'center';
    const heads = this.items.map((p) => [(((p.y + time * (0.06 + p.v * 0.1)) % 1.3) - 0.1) * h, Math.floor(time * 6 + p.h * 10)]);
    // One colour per trail position (the head is brightest), set once for all columns.
    for (let k = 0; k < 12; k++) {
      c.fillStyle = k === 0 ? rgba(colors.text, 0.75) : rgba(colors.accent, 0.5 * (1 - k / 12));
      heads.forEach(([head, tick], i) => {
        const y = head - k * size * 1.15;
        if (y < -size || y > h + size) return;
        c.fillText(glyphs[(i * 7 + k * 13 + tick) % glyphs.length], (i + 0.5) * column, y);
      });
    }
    c.textAlign = 'start';
  }

  /** A honeycomb with a wave of light running out from the middle. */
  hexagons(c, w, h, time, colors) {
    const r = Math.max(w, h) / 24;
    const step = Math.sqrt(3) * r;
    const LEVELS = 8;
    const cells = Array.from({ length: LEVELS }, () => []);
    for (let row = 0; row * r * 1.5 < h + r; row++) {
      for (let col = 0; col * step < w + step; col++) {
        const x = col * step + (row % 2) * step / 2;
        const y = row * r * 1.5;
        const pulse = 0.5 + 0.5 * Math.sin(time * 0.9 - Math.hypot(x - w / 2, y - h / 2) / (r * 3));
        cells[Math.min(LEVELS - 1, Math.floor(pulse * LEVELS))].push(x, y);
      }
    }
    // Cells of the same brightness are drawn as one path: a few calls a frame instead of hundreds.
    c.lineWidth = Math.max(1, w / 1600) * SIZE;
    cells.forEach((list, level) => {
      if (!list.length) return;
      c.beginPath();
      for (let i = 0; i < list.length; i += 2) {
        for (let k = 0; k < 6; k++) {
          const a = Math.PI / 6 + (k * Math.PI) / 3;
          c[k ? 'lineTo' : 'moveTo'](list[i] + Math.cos(a) * r * 0.92, list[i + 1] + Math.sin(a) * r * 0.92);
        }
        c.closePath();
      }
      const pulse = (level + 0.5) / LEVELS;
      if (pulse > 0.8) {
        c.fillStyle = rgba(colors.accent, (pulse - 0.8) * 0.9);
        c.fill();
      }
      c.strokeStyle = rgba(colors.accent, 0.08 + pulse * pulse * 0.22);
      c.stroke();
    });
  }

  /** Planets circling a glowing centre, each on its own ring. */
  orbits(c, w, h, time, colors) {
    const cx = w / 2;
    const cy = h / 2;
    const unit = Math.min(w, h);
    const scale = (w / 1600 + 0.6) * SIZE;
    const sun = c.createRadialGradient(cx, cy, 0, cx, cy, unit * 0.09);
    sun.addColorStop(0, rgba(colors.accent, 0.5));
    sun.addColorStop(1, rgba(colors.accent, 0));
    c.fillStyle = sun;
    c.fillRect(cx - unit * 0.09, cy - unit * 0.09, unit * 0.18, unit * 0.18);
    c.lineWidth = Math.max(1, w / 1600) * SIZE;
    this.items.forEach((p, i) => {
      const radius = unit * (0.1 + i * 0.05);
      c.strokeStyle = rgba(colors.text, 0.09);
      c.beginPath();
      c.ellipse(cx, cy, radius * 1.35, radius, 0, 0, Math.PI * 2);
      c.stroke();
      const a = time * (0.5 / (1 + i * 0.5)) * (p.v > 0.3 ? 1 : -1) + p.h * Math.PI * 2;
      c.fillStyle = rgba(p.z > 0.7 ? colors.text : colors.accent, 0.55);
      c.beginPath();
      c.arc(cx + Math.cos(a) * radius * 1.35, cy + Math.sin(a) * radius, (3 + p.s * 6) * scale, 0, Math.PI * 2);
      c.fill();
    });
  }

  /** Soft blobs rising and sinking slowly. */
  lava(c, w, h, time, colors) {
    const hues = [colors.accent, colors.accent2 ?? colors.accent, colors.danger ?? colors.accent];
    c.globalCompositeOperation = colors.dark ? 'lighter' : 'source-over';
    this.items.forEach((p, i) => {
      const x = (0.12 + 0.76 * p.x + 0.06 * Math.sin(time * 0.2 + p.h * 9)) * w;
      const y = (0.5 + 0.42 * Math.sin(time * 0.12 * (0.5 + p.v) + p.h * 9)) * h;
      const r = Math.min(w, h) * (0.1 + p.s * 0.12) * (1 + 0.08 * Math.sin(time * 0.7 + i));
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      const hue = hues[i % hues.length];
      g.addColorStop(0, rgba(hue, 0.42));
      g.addColorStop(0.6, rgba(hue, 0.3));
      g.addColorStop(1, rgba(hue, 0));
      c.fillStyle = g;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    });
    c.globalCompositeOperation = 'source-over';
  }

  /** Two arms of stars turning around the centre. */
  spiral(c, w, h, time, colors) {
    const cx = w / 2;
    const cy = h / 2;
    const reach = Math.min(w, h) * 0.5;
    const scale = (w / 1600 + 0.6) * SIZE;
    const n = this.items.length;
    this.items.forEach((p, i) => {
      const k = i / n;
      const a = k * Math.PI * 6 + time * 0.12 + (p.h > 0.5 ? Math.PI : 0) + (p.s - 0.5) * 0.4;
      const d = k * reach * (0.9 + p.v * 0.2);
      c.fillStyle = rgba(p.z > 0.75 ? colors.text : colors.accent, 0.2 + 0.55 * (1 - k));
      c.beginPath();
      c.arc(cx + Math.cos(a) * d * 1.3, cy + Math.sin(a) * d, (0.8 + p.z * 2.2) * scale, 0, Math.PI * 2);
      c.fill();
    });
  }

  /** Paper bits tumbling down. */
  confetti(c, w, h, time, colors) {
    const hues = [colors.accent, colors.accent2 ?? colors.text, colors.danger ?? colors.accent, colors.text];
    const scale = (w / 1600 + 0.6) * SIZE;
    for (const p of this.items) {
      const y = (((p.y + time * (0.035 + p.v * 0.05)) % 1.1) - 0.05) * h;
      const x = ((((p.x + Math.sin(time * 0.7 + p.h * 10) * 0.03) % 1) + 1) % 1) * w;
      const turn = time * (1 + p.s * 2) + p.h * 6;
      const size = (6 + p.s * 8) * scale;
      c.setTransform(Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), x, y);
      c.fillStyle = rgba(hues[Math.floor(p.z * hues.length)], 0.45);
      c.fillRect(-size / 2, -size * 0.3, size, size * 0.6 * Math.abs(Math.cos(turn * 1.3)) + 1);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Milestone diamonds sliding along timeline rows. */
  /** A network of nodes that drift and link to their neighbours. */
  nodes(c, w, h, time, colors) {
    const pts = this.items.map((p) => ({
      x: (p.x + Math.sin(time * 0.15 * (0.3 + p.v) + p.h * 9) * 0.06) * w,
      y: (p.y + Math.cos(time * 0.12 * (0.3 + p.s) + p.z * 9) * 0.06) * h,
      r: 5 + p.s * 9, hub: p.h > 0.78,
    }));
    c.lineWidth = Math.max(1, w / 1500);
    const reach = Math.min(w, h) * 0.24;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
        if (d > reach) continue;
        c.strokeStyle = rgba(colors.accent, 0.3 * (1 - d / reach));
        c.beginPath();
        c.moveTo(pts[i].x, pts[i].y);
        c.lineTo(pts[j].x, pts[j].y);
        c.stroke();
      }
    }
    for (const p of pts) {
      c.fillStyle = rgba(p.hub ? colors.danger ?? colors.accent : colors.accent, p.hub ? 0.35 : 0.22);
      c.strokeStyle = rgba(colors.accent, 0.55);
      c.beginPath();
      if (p.hub) c.rect(p.x - p.r, p.y - p.r * 0.7, p.r * 2, p.r * 1.4);
      else c.arc(p.x, p.y, p.r * 0.7, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    }
  }

  /** Wide ribbons of light swaying across. */
  ribbons(c, w, h, time, colors) {
    const stepX = Math.max(4, w / 120);
    c.lineCap = 'round';
    for (let layer = 0; layer < 6; layer++) {
      c.beginPath();
      for (let x = 0; x <= w + stepX; x += stepX) {
        const y = h * (0.5 + 0.28 * Math.sin((x / w) * Math.PI * 2 * (0.8 + layer * 0.25) + time * (0.35 + layer * 0.08) + layer) * Math.sin(time * 0.15 + layer * 1.1));
        c[x ? 'lineTo' : 'moveTo'](x, y);
      }
      c.lineWidth = h * 0.008 * (1 + (layer % 3));
      c.strokeStyle = rgba(layer % 2 ? colors.accent : colors.accent2 ?? colors.text, 0.16);
      c.stroke();
    }
  }

  /** CAD solids in wireframe, turning slowly; the edges at the back are dashed like hidden lines. */
  wireframe(c, w, h, time, colors) {
    const solids = wireSolids();
    const proj = this.wireBuffer;
    const unit = Math.min(w, h);
    const lw = Math.max(1, w / 1400) * SIZE;
    c.lineWidth = lw;
    c.lineJoin = 'round';
    DASH[0] = 5 * lw;
    DASH[1] = 4 * lw;
    for (let k = 0; k < solids.length; k++) {
      const s = solids[k];
      const cx = (s.x + 0.025 * Math.sin(time * 0.1 + k * 2.1)) * w;
      const cy = (s.y + 0.025 * Math.cos(time * 0.08 + k * 2.9)) * h;
      const size = unit * s.size;
      const turn = time * s.spin + k * 1.3;
      const tilt = s.tilt + 0.3 * Math.sin(time * 0.12 + k);
      const ca = Math.cos(turn);
      const sa = Math.sin(turn);
      const cb = Math.cos(tilt);
      const sb = Math.sin(tilt);
      const v = s.v;
      const count = v.length / 3;
      for (let i = 0; i < count; i++) {
        const x = v[3 * i];
        const y = v[3 * i + 1];
        const z = v[3 * i + 2];
        const x1 = x * ca + z * sa;
        const z1 = z * ca - x * sa;
        const y2 = y * cb - z1 * sb;
        const z2 = y * sb + z1 * cb;
        const p = 3.2 / (3.2 + z2);
        proj[3 * i] = cx + x1 * size * p;
        proj[3 * i + 1] = cy - y2 * size * p;
        proj[3 * i + 2] = z2;
      }
      const hue = k % 2 ? colors.text : colors.accent;
      const e = s.e;
      for (let pass = 0; pass < 2; pass++) {
        const back = pass === 0;
        c.setLineDash(back ? DASH : NO_DASH);
        c.strokeStyle = rgba(hue, back ? 0.14 : 0.5);
        c.beginPath();
        for (let j = 0; j < e.length; j += 2) {
          const a = 3 * e[j];
          const b = 3 * e[j + 1];
          if ((proj[a + 2] + proj[b + 2] > 0) !== back) continue;
          c.moveTo(proj[a], proj[a + 1]);
          c.lineTo(proj[b], proj[b + 1]);
        }
        c.stroke();
      }
      c.setLineDash(NO_DASH);
      // Vertex marks on the polyhedra (the round solids have only edges).
      if (!s.dots) continue;
      const d = 1.6 * lw;
      c.fillStyle = rgba(colors.accent, 0.55);
      c.beginPath();
      for (let i = 0; i < count; i++) if (proj[3 * i + 2] < 0.1) c.rect(proj[3 * i] - d, proj[3 * i + 1] - d, d * 2, d * 2);
      c.fill();
    }
    // An axis triad in the corner, turning with the view (z up).
    const len = unit * 0.055;
    const ox = unit * 0.08;
    const oy = h - unit * 0.08;
    const ca = Math.cos(time * 0.2);
    const sa = Math.sin(time * 0.2);
    const cb = Math.cos(0.45);
    const sb = Math.sin(0.45);
    c.lineWidth = lw * 1.5;
    c.font = `${Math.round(len * 0.32)}px sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let axis = 0; axis < 3; axis++) {
      const x = axis === 0 ? 1 : 0;
      const y = axis === 2 ? 1 : 0;
      const z = axis === 1 ? -1 : 0;
      const x1 = x * ca + z * sa;
      const z1 = z * ca - x * sa;
      const y2 = y * cb - z1 * sb;
      const hue = axis === 0 ? colors.danger ?? colors.accent : axis === 1 ? colors.accent : colors.text;
      c.strokeStyle = rgba(hue, 0.55);
      c.fillStyle = rgba(hue, 0.6);
      c.beginPath();
      c.moveTo(ox, oy);
      c.lineTo(ox + x1 * len, oy - y2 * len);
      c.stroke();
      c.fillText(axis === 0 ? 'X' : axis === 1 ? 'Y' : 'Z', ox + x1 * len * 1.3, oy - y2 * len * 1.3);
    }
    c.textAlign = 'start';
    c.textBaseline = 'alphabetic';
  }

  /** A technical drawing drawn stroke by stroke on a drafting grid: views, centre lines, hidden lines, dimensions. */
  blueprint(c, w, h, time, colors) {
    const { parts, arrows, labels, total, box } = blueprintDrawing();
    fitBox(box, w, h, 0.84, FIT);
    const s = FIT[0];
    const ox = FIT[1];
    const oy = FIT[2];
    const lw = Math.max(1, w / 1400) * SIZE;
    // The drafting grid: thin lines every 5 units, stronger every 25.
    const step = s * 5;
    c.lineWidth = Math.max(0.5, lw * 0.6);
    for (let major = 0; major < 2; major++) {
      c.strokeStyle = rgba(colors.accent, major ? 0.1 : 0.04);
      c.beginPath();
      for (let k = Math.floor(-ox / step); k * step + ox <= w; k++) {
        if ((((k % 5) + 5) % 5 === 0) !== (major === 1)) continue;
        c.moveTo(ox + k * step, 0);
        c.lineTo(ox + k * step, h);
      }
      for (let k = Math.floor(-oy / step); k * step + oy <= h; k++) {
        if ((((k % 5) + 5) % 5 === 0) !== (major === 1)) continue;
        c.moveTo(0, oy + k * step);
        c.lineTo(w, oy + k * step);
      }
      c.stroke();
    }
    // Draw for 18 s, hold 3 s, fade 1.5 s; the first frame already shows most of the drawing.
    const DRAW = 18;
    const cycle = DRAW + 4.5;
    const phase = (time + DRAW * 0.7) % cycle;
    const done = Math.min(1, phase / DRAW) * total;
    c.globalAlpha = phase > DRAW + 3 ? Math.max(0, 1 - (phase - DRAW - 3) / 1.5) : 1;
    c.lineCap = 'round';
    for (let style = 0; style < 4; style++) {
      c.lineWidth = lw * (style === 0 ? 1.8 : style === 2 ? 1 : 0.8);
      if (style === 1) { DASH_DOT[0] = 10 * lw; DASH_DOT[1] = 3 * lw; DASH_DOT[2] = 1.5 * lw; DASH_DOT[3] = 3 * lw; }
      if (style === 2) { DASH[0] = 4 * lw; DASH[1] = 3 * lw; }
      c.setLineDash(style === 1 ? DASH_DOT : style === 2 ? DASH : NO_DASH);
      c.strokeStyle = style === 0 ? rgba(colors.accent, 0.6) : style === 2 ? rgba(colors.accent, 0.4) : rgba(colors.text, style === 1 ? 0.28 : 0.35);
      c.beginPath();
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (p.start >= done) break;
        if (p.style !== style) continue;
        const f = Math.min(1, (done - p.start) / p.len);
        if (p.arc) {
          c.moveTo(ox + s * (p.x1 + p.x2 * Math.cos(p.a0)), oy + s * (p.y1 + p.x2 * Math.sin(p.a0)));
          c.arc(ox + s * p.x1, oy + s * p.y1, s * p.x2, p.a0, p.a0 + (p.a1 - p.a0) * f);
        } else {
          c.moveTo(ox + s * p.x1, oy + s * p.y1);
          c.lineTo(ox + s * (p.x1 + (p.x2 - p.x1) * f), oy + s * (p.y1 + (p.y2 - p.y1) * f));
        }
      }
      c.stroke();
    }
    c.setLineDash(NO_DASH);
    // Arrowheads and dimension text, once their line is drawn.
    const tip = s * 2.4;
    c.fillStyle = rgba(colors.text, 0.45);
    c.beginPath();
    for (let i = 0; i < arrows.length; i++) {
      const a = arrows[i];
      const p = parts[a.after];
      if (p.start + p.len > done) continue;
      const x = ox + s * a.x;
      const y = oy + s * a.y;
      const cos = Math.cos(a.angle);
      const sin = Math.sin(a.angle);
      c.moveTo(x, y);
      c.lineTo(x - cos * tip - sin * tip * 0.3, y - sin * tip + cos * tip * 0.3);
      c.lineTo(x - cos * tip + sin * tip * 0.3, y - sin * tip - cos * tip * 0.3);
      c.closePath();
    }
    c.fill();
    c.font = `${Math.max(8, Math.round(s * 3.4))}px sans-serif`;
    c.textAlign = 'center';
    c.fillStyle = rgba(colors.text, 0.55);
    for (let i = 0; i < labels.length; i++) {
      const l = labels[i];
      const p = parts[l.after];
      if (p.start + p.len > done) continue;
      if (l.vertical) {
        c.setTransform(0, -1, 1, 0, ox + s * l.x, oy + s * l.y);
        c.fillText(l.text, 0, 0);
        c.setTransform(1, 0, 0, 1, 0, 0);
      } else c.fillText(l.text, ox + s * l.x, oy + s * l.y);
    }
    c.textAlign = 'start';
    // The pen: a glowing point at the end of the stroke being drawn.
    if (done < total) {
      let i = 0;
      while (i < parts.length - 1 && parts[i].start + parts[i].len <= done) i++;
      const p = parts[i];
      const f = Math.min(1, (done - p.start) / p.len);
      const x = ox + s * (p.arc ? p.x1 + p.x2 * Math.cos(p.a0 + (p.a1 - p.a0) * f) : p.x1 + (p.x2 - p.x1) * f);
      const y = oy + s * (p.arc ? p.y1 + p.x2 * Math.sin(p.a0 + (p.a1 - p.a0) * f) : p.y1 + (p.y2 - p.y1) * f);
      const r = s * 3;
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rgba(colors.accent, 0.7));
      g.addColorStop(1, rgba(colors.accent, 0));
      c.fillStyle = g;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    c.globalAlpha = 1;
  }

  /** A cutter tracing machining paths: a zig-zag pocket with its finishing pass and a spiral round pocket. */
  toolpath(c, w, h, time, colors) {
    const { tool, paths, box } = toolpaths();
    fitBox(box, w, h, 0.86, FIT);
    const s = FIT[0];
    const ox = FIT[1];
    const oy = FIT[2];
    const lw = Math.max(1, w / 1400) * SIZE;
    // The stock and the pocket outlines to cut.
    c.lineWidth = lw;
    c.fillStyle = rgba(colors.text, 0.035);
    c.strokeStyle = rgba(colors.text, 0.22);
    c.beginPath();
    c.rect(ox + s * box[0], oy + s * box[1], s * (box[2] - box[0]), s * (box[3] - box[1]));
    c.fill();
    c.stroke();
    DASH[0] = 6 * lw;
    DASH[1] = 4 * lw;
    c.setLineDash(DASH);
    c.strokeStyle = rgba(colors.accent, 0.3);
    c.beginPath();
    c.rect(ox + s * 8, oy + s * 18, s * 70, s * 64);
    c.moveTo(ox + s * 152, oy + s * 50);
    c.arc(ox + s * 122, oy + s * 50, s * 30, 0, Math.PI * 2);
    c.stroke();
    c.setLineDash(NO_DASH);
    // Cut for 20 s, hold 2.5 s, fade 1.5 s; the first frame already shows a part-cut pocket.
    const DRAW = 20;
    const cycle = DRAW + 4;
    const phase = (time + DRAW * 0.55) % cycle;
    const f = Math.min(1, phase / DRAW);
    c.globalAlpha = phase > DRAW + 2.5 ? Math.max(0, 1 - (phase - DRAW - 2.5) / 1.5) : 1;
    c.lineJoin = 'round';
    c.lineCap = 'round';
    for (let k = 0; k < paths.length; k++) {
      const { xy, cum, total } = paths[k];
      const target = f * total;
      let lo = 0;
      let hi = cum.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (cum[mid] <= target) lo = mid; else hi = mid - 1;
      }
      const t = lo < cum.length - 1 ? (target - cum[lo]) / Math.max(1e-9, cum[lo + 1] - cum[lo]) : 0;
      const next = Math.min(lo + 1, cum.length - 1);
      const tx = ox + s * (xy[2 * lo] + (xy[2 * next] - xy[2 * lo]) * t);
      const ty = oy + s * (xy[2 * lo + 1] + (xy[2 * next + 1] - xy[2 * lo + 1]) * t);
      c.beginPath();
      c.moveTo(ox + s * xy[0], oy + s * xy[1]);
      for (let i = 1; i <= lo; i++) c.lineTo(ox + s * xy[2 * i], oy + s * xy[2 * i + 1]);
      c.lineTo(tx, ty);
      // The cut floor (as wide as the tool), then the tool centre line on it.
      c.lineWidth = tool * 2 * s;
      c.strokeStyle = rgba(colors.accent, 0.12);
      c.stroke();
      c.lineWidth = lw;
      c.strokeStyle = rgba(colors.accent, 0.5);
      c.stroke();
      // The cutter: a glow, its outline, a cross and chips flying round it.
      const r = tool * s;
      const g = c.createRadialGradient(tx, ty, 0, tx, ty, r * 2.6);
      g.addColorStop(0, rgba(colors.accent, 0.6));
      g.addColorStop(1, rgba(colors.accent, 0));
      c.fillStyle = g;
      c.fillRect(tx - r * 2.6, ty - r * 2.6, r * 5.2, r * 5.2);
      c.lineWidth = lw * 1.4;
      c.strokeStyle = rgba(colors.text, 0.6);
      c.beginPath();
      c.arc(tx, ty, r, 0, Math.PI * 2);
      c.moveTo(tx - r * 0.6, ty);
      c.lineTo(tx + r * 0.6, ty);
      c.moveTo(tx, ty - r * 0.6);
      c.lineTo(tx, ty + r * 0.6);
      c.stroke();
      if (f < 1) {
        c.fillStyle = rgba(colors.text, 0.5);
        c.beginPath();
        for (let i = 0; i < 4; i++) {
          const a = time * 9 + i * 1.7 + k;
          const d = r * (1.3 + 0.4 * Math.sin(time * 5 + i));
          c.rect(tx + Math.cos(a) * d - lw, ty + Math.sin(a) * d - lw, lw * 2, lw * 2);
        }
        c.fill();
      }
    }
    c.globalAlpha = 1;
  }

  /** A triangle mesh surface rippling, seen in perspective from above. */
  meshwave(c, w, h, time, colors) {
    const pts = this.meshBuffer;
    const span = 4.6;
    const near = 0.9;
    const dz = 0.32;
    const horizon = h * 0.04;
    const camera = 1.6;
    const fx = w * 0.5;
    const fy = h * 0.6;
    const rx = Math.sin(time * 0.1) * 2;
    for (let i = 0; i < MESH_ROWS; i++) {
      const z = near + (MESH_ROWS - 1 - i) * dz;
      for (let j = 0; j < MESH_COLS; j++) {
        const x = (j / (MESH_COLS - 1) - 0.5) * 2 * span;
        const d = Math.hypot(x - rx, z - 3.4);
        const y = 0.26 * Math.sin(x * 1.1 + time * 0.7) * Math.cos(z * 0.9 - time * 0.45) + 0.12 * Math.sin(d * 2.4 - time * 1.4);
        const k = 2 * (i * MESH_COLS + j);
        pts[k] = w / 2 + (x / z) * fx;
        pts[k + 1] = horizon + ((camera - y) / z) * fy;
      }
    }
    const lw = Math.max(1, w / 1400) * SIZE;
    c.lineJoin = 'round';
    // Far rows first and faintest: one path per row (its edges, and the triangles down to the next row).
    for (let i = 0; i < MESH_ROWS; i++) {
      const depth = i / (MESH_ROWS - 1);
      const row = 2 * i * MESH_COLS;
      c.beginPath();
      c.moveTo(pts[row], pts[row + 1]);
      for (let j = 1; j < MESH_COLS; j++) c.lineTo(pts[row + 2 * j], pts[row + 2 * j + 1]);
      if (i + 1 < MESH_ROWS) {
        const below = row + 2 * MESH_COLS;
        // One zig-zag between the rows draws the uprights and the diagonals; its direction
        // alternates from row to row, so the triangles lean one way, then the other.
        const first = i % 2 ? below : row;
        const second = i % 2 ? row : below;
        c.moveTo(pts[first], pts[first + 1]);
        for (let j = 0; j < MESH_COLS; j++) {
          if (j) c.lineTo(pts[first + 2 * j], pts[first + 2 * j + 1]);
          c.lineTo(pts[second + 2 * j], pts[second + 2 * j + 1]);
        }
      }
      c.lineWidth = lw * (0.6 + depth * 0.8);
      c.strokeStyle = i % 4 === 3 ? rgba(colors.text, 0.04 + depth * 0.18) : rgba(colors.accent, 0.05 + depth * 0.3);
      c.stroke();
    }
    // The far edge fades into the background.
    const g = c.createLinearGradient(0, 0, 0, h * 0.3);
    g.addColorStop(0, colors.bg);
    g.addColorStop(1, rgba(colors.bg, 0));
    c.fillStyle = g;
    c.fillRect(0, 0, w, h * 0.3);
  }
}
