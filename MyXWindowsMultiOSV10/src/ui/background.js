// Moving backgrounds of the start page, all about what the program does: windows of remote programs opening
// and closing, the bare X screen, eyes, clocks, terminals, the encrypted tunnel, systems round the display, the
// search of a network, requests and events, several monitors, a whole desktop, changed parts of the screen,
// pointers, a keyboard, copy and paste, 3D wheels, the access key and the machine room. The kinds are
// ANIMATIONS in settings.js, each a method of the same name. Names are drawn as short bars (never words), so the
// pictures read the same in every language. Colours follow the theme. The animation pauses while the window is
// hidden; `frames` counts drawn frames (tests use it).
import { ANIMATIONS } from '../settings.js';

export const ANIMATION_KINDS = ANIMATIONS;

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

/** An open arrowhead at (x, y) pointing along `angle`. */
function head(c, x, y, angle, size) {
  c.beginPath();
  c.moveTo(x - Math.cos(angle + 0.45) * size, y - Math.sin(angle + 0.45) * size); c.lineTo(x, y); c.lineTo(x - Math.cos(angle - 0.45) * size, y - Math.sin(angle - 0.45) * size);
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
  const list = [];
  for (let gy = Math.floor(oy / ch) - 1; gy <= Math.floor((oy + h) / ch) + 1; gy++) {
    for (let gx = Math.floor(ox / cw) - 1; gx <= Math.floor((ox + w) / cw) + 1; gx++) {
      const r = hash(gx, gy);
      list.push({
        gx, gy, r,
        x: gx * cw - ox + cw / 2 + (hash(gx, gy, 1) - 0.5) * cw * 0.3 + Math.sin(time * 0.3 + r * 6) * cw * 0.02,
        y: gy * ch - oy + ch / 2 + (hash(gx, gy, 2) - 0.5) * ch * 0.25 + Math.cos(time * 0.27 + r * 6) * ch * 0.02,
      });
    }
  }
  return list;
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

/** Slow at both ends, 0–1. */
const ease = (f) => f * f * (3 - 2 * f);

/** Where a pointer is that wanders over w × h. */
const wander = (time, w, h) => [w * (0.5 + 0.28 * Math.sin(time * 0.31) + 0.16 * Math.sin(time * 0.73 + 1)), h * (0.5 + 0.26 * Math.cos(time * 0.27) + 0.16 * Math.sin(time * 0.59 + 2))];

/** A window with its title bar and buttons; returns the place for its content. */
function frame(c, x, y, w, h, colors, u, line) {
  const t = 22 * u;
  c.lineWidth = line;
  c.fillStyle = rgba(colors.bg, 0.95); c.strokeStyle = rgba(colors.accent, 0.32);
  c.beginPath(); rr(c, x, y, w, h, 7 * u); c.fill();
  c.fillStyle = rgba(colors.accent, 0.03); c.fill(); c.stroke();
  c.fillStyle = rgba(colors.accent, 0.14);
  c.beginPath(); rr(c, x, y, w, t, 7 * u); c.fill();
  c.fillStyle = rgba(colors.text, 0.26); bar(c, x + 11 * u, y + t / 2, Math.min(w * 0.35, 90 * u), 4.5 * u);
  for (let i = 0; i < 3; i++) { c.fillStyle = rgba(i ? colors.text : colors.danger, i ? 0.2 : 0.42); c.beginPath(); c.arc(x + w - (13 + i * 14) * u, y + t / 2, 4 * u, 0, Math.PI * 2); c.fill(); }
  return { x: x + 12 * u, y: y + t + 11 * u, w: w - 24 * u, h: h - t - 22 * u };
}

/** What a small program shows: 0 a terminal, 1 a clock, 2 a calculator, 3 a load graph, 4 a picture. */
function content(c, b, kind, time, colors, u, line) {
  if (b.w < 4 || b.h < 4) return;
  if (kind === 0) {
    const step = 14 * u;
    const n = Math.max(1, Math.floor(b.h / step));
    const at = time * 0.9;
    for (let i = 0; i < n; i++) {
      const row = Math.floor(at) - n + i + 1;
      const part = i === n - 1 ? at % 1 : 1;
      const prompt = ((row % 3) + 3) % 3 === 0;
      c.fillStyle = rgba(prompt ? colors.accent : colors.text, prompt ? 0.34 : 0.17);
      bar(c, b.x, b.y + (i + 0.5) * step, (0.2 + hash(row, 5) * 0.65) * b.w * part, 4 * u);
    }
  } else if (kind === 1) {
    const r = Math.min(b.w, b.h) / 2;
    const x = b.x + b.w / 2;
    const y = b.y + b.h / 2;
    c.strokeStyle = rgba(colors.accent, 0.32); c.lineWidth = line * 1.3;
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.stroke();
    for (const [turn, len] of [[time / 120, 0.5], [time / 10, 0.78]]) { c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.sin(turn * Math.PI * 2) * r * len, y - Math.cos(turn * Math.PI * 2) * r * len); c.stroke(); }
  } else if (kind === 2) {
    c.fillStyle = rgba(colors.text, 0.1); c.fillRect(b.x, b.y, b.w, b.h * 0.2);
    c.fillStyle = rgba(colors.text, 0.3); bar(c, b.x + b.w * 0.6, b.y + b.h * 0.1, b.w * 0.34, 6 * u);
    const pick = Math.floor(hash(Math.floor(time * 1.5), 3) * 16);
    for (let i = 0; i < 16; i++) { c.fillStyle = rgba(colors.accent, i === pick ? 0.42 : 0.14); c.fillRect(b.x + (i % 4) * b.w / 4 + 2 * u, b.y + b.h * (0.25 + Math.floor(i / 4) * 0.19), b.w / 4 - 4 * u, b.h * 0.16); }
  } else if (kind === 3) {
    c.beginPath(); c.moveTo(b.x, b.y + b.h);
    for (let i = 0; i <= 24; i++) c.lineTo(b.x + (i / 24) * b.w, b.y + b.h * (0.5 - 0.22 * Math.sin(i * 0.5 + time * 0.9) - 0.16 * Math.sin(i * 1.1 + time * 1.4)));
    c.lineTo(b.x + b.w, b.y + b.h); c.closePath();
    c.fillStyle = rgba(colors.accent, 0.14); c.fill(); c.strokeStyle = rgba(colors.accent, 0.4); c.lineWidth = line; c.stroke();
  } else {
    c.save(); c.beginPath(); c.rect(b.x, b.y, b.w, b.h); c.clip();
    c.fillStyle = rgba(colors.danger, 0.25); c.beginPath(); c.arc(b.x + b.w * 0.75, b.y + b.h * 0.28, b.h * 0.13, 0, Math.PI * 2); c.fill();
    c.fillStyle = rgba(colors.accent, 0.18);
    for (const [x, t, r] of [[0.28, 0.3, 0.5], [0.68, 0.5, 0.42]]) { c.beginPath(); c.moveTo(b.x + b.w * (x - r), b.y + b.h); c.lineTo(b.x + b.w * x, b.y + b.h * t); c.lineTo(b.x + b.w * (x + r), b.y + b.h); c.fill(); }
    c.restore();
  }
}

/** The letter X made of one broad and one thin stroke. */
function xMark(c, x, y, size, angle, colors, hue, line) {
  const r = size / 2;
  const t = size * 0.15;
  c.save(); c.translate(x, y); c.rotate(angle);
  c.fillStyle = rgba(hue, 0.15); c.strokeStyle = rgba(hue, 0.34); c.lineWidth = line * 1.2;
  c.beginPath(); c.moveTo(-r, -r); c.lineTo(-r + t * 2, -r); c.lineTo(r, r); c.lineTo(r - t * 2, r); c.closePath(); c.fill(); c.stroke();
  c.beginPath(); c.moveTo(r, -r); c.lineTo(r - t, -r); c.lineTo(-r, r); c.lineTo(-r + t, r); c.closePath(); c.fill(); c.stroke();
  c.restore();
}

/** The arrow pointer, its tip at (x, y). */
function pointer(c, x, y, size, colors, line, hue = colors.accent) {
  c.save(); c.translate(x, y); c.scale(size / 24, size / 24);
  c.beginPath(); [[0, 0], [0, 19], [4.5, 15], [7.5, 22], [10.5, 20.7], [7.6, 14], [13.5, 13.6]].forEach(([a, b], i) => c[i ? 'lineTo' : 'moveTo'](a, b)); c.closePath();
  c.restore();
  c.fillStyle = rgba(colors.bg, 0.9); c.fill(); c.fillStyle = rgba(hue, 0.22); c.fill();
  c.strokeStyle = rgba(hue, 0.55); c.lineWidth = line * 1.4; c.stroke();
}

/** A computer: a screen on a stand, lines (or, when large, small windows) on it. */
function computer(c, x, y, size, time, colors, line, large = false) {
  const w = size * 1.5;
  c.lineWidth = line * 1.3; c.strokeStyle = rgba(colors.accent, 0.4);
  c.fillStyle = rgba(colors.bg, 0.95);
  c.beginPath(); rr(c, x - w / 2, y - size / 2, w, size, size * 0.08); c.fill();
  c.fillStyle = rgba(colors.accent, 0.07); c.fill(); c.stroke();
  c.beginPath(); c.moveTo(x, y + size * 0.5); c.lineTo(x, y + size * 0.7); c.moveTo(x - size * 0.35, y + size * 0.7); c.lineTo(x + size * 0.35, y + size * 0.7); c.stroke();
  if (large) {
    const k = size / 240;
    for (let i = 0; i < 3; i++) content(c, frame(c, x - w * 0.42 + i * w * 0.19, y - size * 0.4 + i * size * 0.14, w * 0.44, size * 0.48, colors, k, line * 0.6), [0, 3, 1][i], time + i * 4, colors, k, line * 0.6);
  } else {
    c.fillStyle = rgba(colors.text, 0.24);
    for (let i = 0; i < 3; i++) bar(c, x - w * 0.36, y - size * 0.22 + i * size * 0.22, w * (0.25 + 0.4 * hash(i, Math.floor(time * 0.5))), size * 0.07);
  }
}

/** A server: three units with lights. */
function rack(c, x, y, size, time, colors, line) {
  c.lineWidth = line * 1.2;
  for (let i = 0; i < 3; i++) {
    const top = y - size * 0.6 + i * size * 0.42;
    c.fillStyle = rgba(colors.bg, 0.95); c.strokeStyle = rgba(colors.accent, 0.38);
    c.beginPath(); rr(c, x - size * 0.6, top, size * 1.2, size * 0.34, size * 0.06); c.fill(); c.stroke();
    c.fillStyle = rgba(colors.accent, hash(i, Math.floor(time * 3)) > 0.4 ? 0.55 : 0.12);
    c.beginPath(); c.arc(x - size * 0.42, top + size * 0.17, size * 0.06, 0, Math.PI * 2); c.fill();
    c.fillStyle = rgba(colors.text, 0.2); bar(c, x - size * 0.2, top + size * 0.17, size * 0.62, size * 0.06);
  }
}

/** A padlock; `open` (0–1) lifts its shackle. */
function lock(c, x, y, size, hue, alpha, line, colors, open = 0) {
  const h = size * 0.8;
  const lift = open * size * 0.2;
  c.lineWidth = line; c.strokeStyle = rgba(hue, alpha);
  c.beginPath(); c.moveTo(x - size * 0.3, y); c.lineTo(x - size * 0.3, y - size * 0.3 - lift); c.arc(x, y - size * 0.3 - lift, size * 0.3, Math.PI, 0); c.lineTo(x + size * 0.3, y - (open > 0.05 ? size * 0.12 + lift : 0)); c.stroke();
  c.fillStyle = rgba(colors.bg, 0.95); c.beginPath(); rr(c, x - size / 2, y, size, h, size * 0.12); c.fill();
  c.fillStyle = rgba(hue, alpha * 0.3); c.fill(); c.stroke();
  c.fillStyle = rgba(hue, alpha); c.beginPath(); c.arc(x, y + h * 0.4, size * 0.09, 0, Math.PI * 2); c.fill(); c.fillRect(x - size * 0.035, y + h * 0.4, size * 0.07, h * 0.28);
}

function magnifier(c, x, y, size, colors, line) {
  c.strokeStyle = rgba(colors.accent, 0.55); c.fillStyle = rgba(colors.accent, 0.08); c.lineWidth = line; c.lineCap = 'round';
  c.beginPath(); c.arc(x, y, size * 0.6, 0, Math.PI * 2); c.fill(); c.stroke();
  c.beginPath(); c.moveTo(x + size * 0.43, y + size * 0.43); c.lineTo(x + size, y + size); c.stroke(); c.lineCap = 'butt';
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
    this.loop = this.loop.bind(this);
    this.onVisibility = () => { if (document.hidden) this.pause(); else if (this.wanted) this.start(); };
    document.addEventListener('visibilitychange', this.onVisibility);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
  }

  setKind(kind) {
    if (!ANIMATION_KINDS.includes(kind) || kind === this.kind) return;
    this.kind = kind;
  }

  /** A different animation, chosen at random. */
  shuffle(random = Math.random) {
    const others = ANIMATION_KINDS.filter((kind) => kind !== this.kind);
    const next = others[Math.floor(random() * others.length) % others.length];
    this.setKind(next);
    return next;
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
    BOOST = this.vivid ? (colors.dark ? 2.3 : 2.9) : 1;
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

  // ───────────────────────── the scenes

  /** Programs of other systems open as windows, live for a while and close, each place in its own time. */
  windows(c, w, h, time, colors, u) {
    const cols = Math.max(2, Math.round(w / (400 * u)));
    const rows = Math.max(2, Math.round(h / (330 * u)));
    for (let i = 0; i < cols * rows; i++) {
      const age = time / 16 + hash(i, 1);
      const round = Math.floor(age);
      const f = age - round;
      const grow = ease(Math.min(1, f * 12, (1 - f) * 12));
      if (grow < 0.02) continue;
      const ww = (250 + hash(i, round, 2) * 110) * u;
      const wh = (170 + hash(i, round, 3) * 70) * u;
      const x = ((i % cols) + 0.5 + (hash(i, round, 4) - 0.5) * 0.3) * (w / cols);
      const y = (Math.floor(i / cols) + 0.5 + (hash(i, round, 5) - 0.5) * 0.3) * (h / rows) - f * 14 * u;
      c.save();
      c.translate(x, y); c.scale(0.6 + grow * 0.4, 0.6 + grow * 0.4); c.globalAlpha = grow;
      const b = frame(c, -ww / 2, -wh / 2, ww, wh, colors, u, this.lw(w));
      content(c, b, Math.floor(hash(i, round, 6) * 5), time + i * 7, colors, u, this.lw(w));
      c.restore();
    }
  }

  /** The woven pattern of a bare X screen, a glow passing over it, and large X marks turning slowly. */
  weave(c, w, h, time, colors, u) {
    const s = 22 * u;
    c.lineWidth = this.lw(w);
    const gx = w * (0.5 + 0.4 * Math.sin(time * 0.21));
    const gy = h * (0.5 + 0.4 * Math.cos(time * 0.17));
    const R = 420 * u;
    for (const near of [false, true]) {
      c.strokeStyle = rgba(near ? colors.accent : colors.text, near ? 0.2 : 0.045);
      c.beginPath();
      for (let y = 0, j = 0; y < h + s; y += s, j++) {
        for (let x = 0, i = 0; x < w + s; x += s, i++) {
          if ((Math.hypot(x - gx, y - gy) < R * (0.8 + 0.2 * hash(i, j))) !== near) continue;
          if ((i + j) % 2) { c.moveTo(x, y); c.lineTo(x + s, y + s); } else { c.moveTo(x + s, y); c.lineTo(x, y + s); }
        }
      }
      c.stroke();
    }
    for (let i = 0; i < 7; i++) {
      const size = (70 + hash(i, 3) * 120) * u;
      const x = ((hash(i, 1) + time * 0.006 * (1 + hash(i, 4))) % 1.2 - 0.1) * w;
      const y = (0.12 + ((i * 0.37) % 0.8)) * h + Math.sin(time * 0.3 + i) * 14 * u;
      xMark(c, x, y, size, Math.sin(time * 0.15 + i * 2) * 0.35, colors, i % 3 === 1 ? colors.danger : colors.accent, this.lw(w));
    }
  }

  /** Pairs of eyes looking after a pointer that wanders about, blinking now and then. */
  eyes(c, w, h, time, colors, u) {
    const [px, py] = wander(time, w, h);
    const cw = 230 * u;
    const ch = 170 * u;
    c.lineWidth = this.lw(w) * 1.4;
    for (let y = ch / 2, j = 0; y < h + ch / 2; y += ch, j++) {
      for (let x = (j % 2 ? cw : cw / 2), i = 0; x < w + cw / 2; x += cw, i++) {
        const k = 0.75 + hash(i, j) * 0.4;
        const blink = ((time * 0.23 + hash(i, j, 2)) % 1) > 0.97 ? 0.1 : 1;
        for (const side of [-1, 1]) {
          const ex = x + side * 30 * u * k;
          const rx = 25 * u * k;
          const ry = 38 * u * k * blink;
          c.fillStyle = rgba(colors.accent, 0.05); c.strokeStyle = rgba(colors.text, 0.2);
          c.beginPath(); c.ellipse(ex, y, rx, ry, 0, 0, Math.PI * 2); c.fill(); c.stroke();
          if (blink < 1) continue;
          const a = Math.atan2(py - y, px - ex);
          const far = Math.min(1, Math.hypot(px - ex, py - y) / (120 * u));
          c.fillStyle = rgba(colors.accent, 0.42);
          c.beginPath(); c.arc(ex + Math.cos(a) * rx * 0.5 * far, y + Math.sin(a) * ry * 0.58 * far, 8 * u * k, 0, Math.PI * 2); c.fill();
        }
      }
    }
    pointer(c, px, py, 30 * u, colors, this.lw(w));
  }

  /** Clock faces of systems in other time zones. */
  clocks(c, w, h, time, colors, u) {
    for (const p of drift(w, h, time, { cw: 250 * u, ch: 230 * u, vx: 7 * u, vy: 3 * u })) {
      const r = (55 + p.r * 38) * u;
      const t = 36000 + Math.floor(hash(p.gx, p.gy, 5) * 24) * 3600 + time * 40;
      c.lineWidth = this.lw(w) * 1.5;
      c.fillStyle = rgba(colors.accent, 0.04); c.strokeStyle = rgba(colors.accent, 0.3);
      c.beginPath(); c.arc(p.x, p.y, r, 0, Math.PI * 2); c.fill(); c.stroke();
      c.strokeStyle = rgba(colors.text, 0.22); c.lineWidth = this.lw(w);
      c.beginPath();
      for (let i = 0; i < 12; i++) { const a = (i / 6) * Math.PI; const k = i % 3 ? 0.86 : 0.76; c.moveTo(p.x + Math.cos(a) * r * k, p.y + Math.sin(a) * r * k); c.lineTo(p.x + Math.cos(a) * r * 0.93, p.y + Math.sin(a) * r * 0.93); }
      c.stroke();
      c.lineCap = 'round';
      for (const [turn, len, wide, color, alpha] of [[t / 43200, 0.48, 3, colors.text, 0.35], [t / 3600, 0.7, 2, colors.text, 0.35], [t / 600, 0.78, 1, colors.danger, 0.4]]) {
        const a = turn * Math.PI * 2 - Math.PI / 2;
        c.strokeStyle = rgba(color, alpha); c.lineWidth = this.lw(w) * wide;
        c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x + Math.cos(a) * r * len, p.y + Math.sin(a) * r * len); c.stroke();
      }
      c.lineCap = 'butt';
      c.fillStyle = rgba(colors.text, 0.16);
      bar(c, p.x - 22 * u, p.y + r + 14 * u, 44 * u, 4 * u);
    }
  }

  /** Terminals: a prompt, a command typed, its answer, the lines moving up. */
  terminals(c, w, h, time, colors, u) {
    const cols = Math.max(2, Math.round(w / (520 * u)));
    const rows = Math.max(1, Math.round(h / (360 * u)));
    const line = 17 * u;
    for (let i = 0; i < cols * rows; i++) {
      const b = frame(c, (i % cols) * (w / cols) + 24 * u, Math.floor(i / cols) * (h / rows) + 22 * u, w / cols - 48 * u, h / rows - 44 * u, colors, u, this.lw(w));
      const fit = Math.max(1, Math.floor(b.h / line) - 1);
      const at = time * (1.1 + hash(i, 9) * 0.7) + i * 11;
      const now = Math.floor(at);
      for (let k = 0; k <= fit; k++) {
        const n = now - fit + k;
        const part = k === fit ? at - now : 1;
        const ly = b.y + line * (k + 0.6);
        if (((n % 4) + 4) % 4 === 0) {
          c.strokeStyle = rgba(colors.accent, 0.5); c.lineWidth = this.lw(w) * 1.3;
          c.beginPath(); c.moveTo(b.x, ly - 4 * u); c.lineTo(b.x + 5 * u, ly); c.lineTo(b.x, ly + 4 * u); c.stroke();
          const len = (0.2 + hash(n, i) * 0.35) * b.w * part;
          c.fillStyle = rgba(colors.accent, 0.36); bar(c, b.x + 13 * u, ly, len, 5 * u);
          if (k === fit) { c.fillStyle = rgba(colors.text, 0.4); c.fillRect(b.x + 17 * u + len, ly - 6 * u, 7 * u, 12 * u); }
        } else {
          c.fillStyle = rgba(hash(n, i, 8) > 0.93 ? colors.danger : colors.text, 0.15);
          let px = b.x;
          for (let j = 0; j < 4; j++) {
            const len = (0.06 + hash(n, i, j) * 0.17) * b.w;
            if (hash(n, j, i + 20) > 0.25 && j / 4 < part) bar(c, px, ly, len, 4.5 * u);
            px += len + 10 * u;
          }
        }
      }
    }
  }

  /** Down the encrypted tunnel: rings coming nearer, locks riding inside both ways. */
  tunnel(c, w, h, time, colors, u) {
    // z: 0 far away, 1 at the viewer.
    const centre = (z) => [w / 2 + Math.sin(time * 0.2 + z * 2.2) * w * 0.1 * (1 - z), h / 2 + Math.cos(time * 0.17 + z * 1.9) * h * 0.1 * (1 - z)];
    const radius = (z) => (Math.hypot(w, h) * 0.05) / Math.max(0.07, 1.05 - z);
    const sides = 12;
    const rings = 22;
    const list = Array.from({ length: rings }, (_, k) => (((k / rings + time * 0.055) % 1) + 1) % 1).sort((a, b) => a - b).map((z) => ({ z, at: centre(z), r: radius(z) }));
    const corner = (o, i) => { const a = (i / sides) * Math.PI * 2 + time * 0.04; return [o.at[0] + Math.cos(a) * o.r, o.at[1] + Math.sin(a) * o.r]; };
    list.forEach((o, n) => {
      c.strokeStyle = rgba(colors.accent, 0.05 + o.z * 0.2); c.lineWidth = this.lw(w) * (0.6 + o.z * 1.4);
      c.beginPath();
      for (let i = 0; i <= sides; i++) c[i ? 'lineTo' : 'moveTo'](...corner(o, i));
      const before = list[n - 1];
      if (before) for (let i = 0; i < sides; i++) { c.moveTo(...corner(before, i)); c.lineTo(...corner(o, i)); }
      c.stroke();
    });
    const locks = Array.from({ length: 14 }, (_, i) => ({ i, z: (((time * (0.05 + hash(i, 1) * 0.04) * (i % 2 ? 1 : -1) + hash(i, 2)) % 1) + 1) % 1 })).sort((a, b) => a.z - b.z);
    for (const { i, z } of locks) {
      const [x, y] = centre(z);
      const a = hash(i, 3) * Math.PI * 2;
      const r = radius(z) * 0.6;
      lock(c, x + Math.cos(a) * r, y + Math.sin(a) * r, (4 + z * 34) * u, i % 2 ? colors.accent : colors.danger, 0.15 + z * 0.35, this.lw(w) * (0.6 + z), colors);
    }
  }

  /** This computer in the middle, other systems round it: requests come in, events go back. */
  systems(c, w, h, time, colors, u) {
    const cx = w / 2;
    const cy = h / 2;
    const n = 12;
    const nodes = Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2 + time * 0.018;
      const k = i % 2 ? 0.44 : 0.3;
      return { x: cx + Math.cos(a) * w * k, y: cy + Math.sin(a) * h * (k + 0.02), i };
    });
    for (const p of nodes) {
      const bend = [(p.x + cx) / 2 + (p.y - cy) * 0.2, (p.y + cy) / 2 - (p.x - cx) * 0.12];
      const point = (f) => { const g = 1 - f; return [g * g * p.x + 2 * g * f * bend[0] + f * f * cx, g * g * p.y + 2 * g * f * bend[1] + f * f * cy]; };
      c.lineWidth = this.lw(w); c.strokeStyle = rgba(colors.accent, 0.17);
      c.beginPath(); c.moveTo(p.x, p.y); c.quadraticCurveTo(bend[0], bend[1], cx, cy); c.stroke();
      for (let j = 0; j < 3; j++) token(c, ...point((time * 0.12 + j / 3 + hash(p.i)) % 1), 2.6 * u * SIZE, colors.accent);
      token(c, ...point(1 - ((time * 0.09 + hash(p.i, 2)) % 1)), 2.2 * u * SIZE, colors.danger);
    }
    for (const p of nodes) (p.i % 3 === 0 ? rack : computer)(c, p.x, p.y, (p.i % 2 ? 46 : 38) * u, time + p.i, colors, this.lw(w));
    computer(c, cx, cy, 170 * u, time, colors, this.lw(w) * 1.4, true);
  }

  /** The search of a network: address after address is asked; those that answer light up. */
  search(c, w, h, time, colors, u) {
    const s = 92 * u;
    const cols = Math.ceil(w / s);
    const total = cols * Math.ceil(h / s);
    const steps = time * 9 + total * 0.5;
    const at = steps % (total * 1.25);
    const round = Math.floor(steps / (total * 1.25));
    for (let i = 0; i < total; i++) {
      const x = ((i % cols) + 0.5) * s;
      const y = (Math.floor(i / cols) + 0.5) * s;
      const since = at - i;
      if (since > 0 && hash(i, round, 4) > 0.82) {
        computer(c, x, y, 26 * u, time + i, colors, this.lw(w));
        if (since < 16) {
          c.strokeStyle = rgba(colors.accent, 0.35 * (1 - since / 16)); c.lineWidth = this.lw(w) * 1.3;
          for (const d of [0, 6]) { c.beginPath(); c.arc(x, y, Math.max(0, since - d) * 5 * u, 0, Math.PI * 2); c.stroke(); }
        }
      } else {
        const fresh = since > 0 ? Math.max(0, 1 - since / 14) : 0;
        c.fillStyle = rgba(fresh > 0 ? colors.accent : colors.text, 0.08 + fresh * 0.3);
        c.beginPath(); c.arc(x, y, (4 + fresh * 5) * u, 0, Math.PI * 2); c.fill();
      }
    }
    const i = Math.min(total - 1, Math.floor(at));
    if (at < total) magnifier(c, ((i % cols) + 0.5) * s + 8 * u, (Math.floor(i / cols) + 0.5) * s + 8 * u, 34 * u, colors, this.lw(w) * 2);
  }

  /** The conversation: programs on the left, the display on the right; requests one way, replies and events the other. */
  protocol(c, w, h, time, colors, u) {
    const lanes = Math.max(5, Math.floor(h / (76 * u)));
    const left = w * 0.08;
    const right = w * 0.92;
    for (let i = 0; i < lanes; i++) {
      const y = ((i + 0.5) / lanes) * h;
      const back = i % 3 === 2;
      c.lineWidth = this.lw(w); c.strokeStyle = rgba(colors.text, 0.08); c.setLineDash([6 * u, 8 * u]);
      c.beginPath(); c.moveTo(left, y); c.lineTo(right, y); c.stroke(); c.setLineDash([]);
      const hue = back ? colors.danger : colors.accent;
      for (let j = 0; j < 6; j++) {
        const size = [26, 44, 70, 110][Math.floor(hash(i, j, 3) * 4)] * u;
        const f = (time * (0.035 + hash(i, 5) * 0.03) + j / 6 + hash(i, j) * 0.07) % 1;
        const x = back ? right - f * (right - left) : left + f * (right - left);
        const fade = Math.min(1, f * 12, (1 - f) * 12);
        c.fillStyle = rgba(hue, 0.1 * fade); c.strokeStyle = rgba(hue, 0.36 * fade);
        c.beginPath(); rr(c, x - size / 2, y - 11 * u, size, 22 * u, 4 * u); c.fill(); c.stroke();
        c.fillStyle = rgba(hue, 0.4 * fade);
        c.fillRect(x - size / 2 + 4 * u, y - 6 * u, 5 * u, 12 * u);
        for (let k = 1; k * 13 * u < size - 12 * u; k++) c.fillRect(x - size / 2 + 4 * u + k * 13 * u, y - 2 * u, 8 * u, 4 * u);
        head(c, x + (back ? -1 : 1) * (size / 2 + 9 * u), y, back ? Math.PI : 0, 7 * u * SIZE);
      }
      (i % 2 ? rack : computer)(c, left - 30 * u, y, 24 * u, time + i, colors, this.lw(w));
    }
    c.lineWidth = this.lw(w); c.fillStyle = rgba(colors.accent, 0.05); c.strokeStyle = rgba(colors.accent, 0.3);
    c.beginPath(); rr(c, right, h * 0.05, w * 0.06, h * 0.9, 10 * u); c.fill(); c.stroke();
    for (let i = 0; i < 5; i++) xMark(c, right + w * 0.03, h * (0.16 + i * 0.17), 28 * u, 0, colors, colors.accent, this.lw(w) * 0.7);
  }

  /** Several monitors side by side: windows travel from one to the next. */
  monitors(c, w, h, time, colors, u) {
    const screens = [[0.03, 0.2, 0.28, 0.5], [0.335, 0.1, 0.36, 0.62], [0.72, 0.24, 0.25, 0.46]].map(([x, y, ww, hh]) => [x * w, y * h, ww * w, hh * h]);
    const line = this.lw(w);
    c.lineWidth = line * 1.8;
    for (const [x, y, ww, hh] of screens) {
      c.fillStyle = rgba(colors.accent, 0.035); c.strokeStyle = rgba(colors.text, 0.24);
      c.beginPath(); rr(c, x, y, ww, hh, 10 * u); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.text, 0.12);
      c.fillRect(x + ww / 2 - 14 * u, y + hh, 28 * u, 40 * u);
      c.beginPath(); rr(c, x + ww / 2 - 70 * u, y + hh + 40 * u, 140 * u, 9 * u, 4 * u); c.fill();
    }
    c.save();
    c.beginPath(); for (const [x, y, ww, hh] of screens) c.rect(x, y, ww, hh); c.clip();
    for (let i = 0; i < 7; i++) {
      const ww = (190 + hash(i, 1) * 150) * u;
      const f = (time * (0.012 + hash(i, 2) * 0.012) + i / 7 + hash(i, 3) * 0.08) % 1;
      const y = h * (0.13 + ((i * 0.23) % 0.42)) + Math.sin(time * 0.25 + i * 2) * 18 * u;
      content(c, frame(c, f * (w + ww) - ww, y, ww, ww * 0.62, colors, u, line), i % 5, time + i * 5, colors, u, line);
    }
    c.restore();
  }

  /** A whole desktop of another system in one window, with its icons, panel and windows; a second one behind. */
  desktop(c, w, h, time, colors, u) {
    const line = this.lw(w);
    const one = (x, y, ww, wh, shift) => {
      const b = frame(c, x, y, ww, wh, colors, u, line);
      c.save(); c.beginPath(); c.rect(b.x - 8 * u, b.y - 8 * u, b.w + 16 * u, b.h + 16 * u); c.clip();
      const k = b.w / 900;
      for (let i = 0; i < 4; i++) {
        c.fillStyle = rgba([colors.accent, colors.danger][i % 2], 0.2);
        c.beginPath(); rr(c, b.x + 14 * k, b.y + (12 + i * 86) * k, 44 * k, 40 * k, 8 * k); c.fill();
        c.fillStyle = rgba(colors.text, 0.2); bar(c, b.x + 10 * k, b.y + (62 + i * 86) * k, 52 * k, 5 * k);
      }
      for (let i = 0; i < 3; i++) {
        const px = b.x + (110 + i * 215 + Math.sin(time * 0.25 + i * 2 + shift) * 45) * k;
        const py = b.y + (30 + i * 75 + Math.cos(time * 0.21 + i + shift) * 28) * k;
        content(c, frame(c, px, py, 330 * k, 230 * k, colors, k, line), (i + shift) % 5, time + i * 9, colors, k, line);
      }
      const py = b.y + b.h - 30 * k;
      c.fillStyle = rgba(colors.bg, 1); c.fillRect(b.x - 8 * u, py, b.w + 16 * u, 60 * k);
      c.fillStyle = rgba(colors.accent, 0.14); c.fillRect(b.x - 8 * u, py, b.w + 16 * u, 60 * k);
      const active = Math.floor(time / 3) % 3;
      for (let i = 0; i < 3; i++) { c.fillStyle = rgba(colors.accent, i === active ? 0.35 : 0.15); c.beginPath(); rr(c, b.x + (60 + i * 130) * k, py + 6 * k, 118 * k, 22 * k, 5 * k); c.fill(); }
      xMark(c, b.x + 20 * k, py + 17 * k, 20 * k, 0, colors, colors.accent, line * 0.7);
      const [ax, ay] = wander(time + shift * 30, b.w, b.h);
      pointer(c, b.x + ax, b.y + ay, 22 * k, colors, line);
      c.restore();
    };
    one(w * 0.02, h * 0.05 + Math.sin(time * 0.2) * 8 * u, w * 0.5, h * 0.62, 1);
    one(w * 0.46, h * 0.32 + Math.cos(time * 0.2) * 8 * u, w * 0.51, h * 0.63, 0);
  }

  /** Only the parts that changed are sent: rectangles light up on the screen and fade. */
  updates(c, w, h, time, colors, u) {
    const s = 46 * u;
    const cols = Math.ceil(w / s);
    const rows = Math.ceil(h / s);
    c.strokeStyle = rgba(colors.text, 0.045); c.lineWidth = this.lw(w) * 0.8;
    c.beginPath();
    for (let x = 0; x <= w; x += s) { c.moveTo(x, 0); c.lineTo(x, h); }
    for (let y = 0; y <= h; y += s) { c.moveTo(0, y); c.lineTo(w, y); }
    c.stroke();
    c.lineWidth = this.lw(w) * 1.4;
    for (let i = 0; i < 34; i++) {
      const age = time * 0.28 + hash(i, 1);
      const round = Math.floor(age);
      const f = age - round;
      const ww = (1 + Math.floor(hash(i, round, 2) * 7)) * s;
      const wh = (1 + Math.floor(hash(i, round, 3) * 4)) * s;
      const x = Math.floor(hash(i, round, 4) * (cols - 2)) * s;
      const y = Math.floor(hash(i, round, 5) * (rows - 1)) * s;
      const fade = Math.min(1, f * 8) * (1 - f);
      const hue = hash(i, round, 6) > 0.85 ? colors.danger : colors.accent;
      c.fillStyle = rgba(hue, 0.17 * fade); c.strokeStyle = rgba(hue, 0.5 * fade);
      c.fillRect(x, y, ww, wh); c.strokeRect(x, y, ww, wh);
      // The line that paints it.
      if (f < 0.33) { const ly = y + wh * f * 3; c.strokeStyle = rgba(hue, 0.6); c.beginPath(); c.moveTo(x, ly); c.lineTo(x + ww, ly); c.stroke(); }
    }
  }

  /** The pointers of X: arrow, cross, text bar, target, sizing arrows and the waiting ring, drifting with a trail. */
  pointers(c, w, h, time, colors, u) {
    for (const p of drift(w, h, time, { cw: 190 * u, ch: 170 * u, vx: -16 * u, vy: 9 * u })) {
      const size = (34 + p.r * 38) * u;
      const r = size / 2;
      const kind = Math.floor(hash(p.gx, p.gy, 5) * 6);
      const hue = hash(p.gx, p.gy, 6) > 0.8 ? colors.danger : colors.accent;
      for (let k = 2; k >= 0; k--) {
        c.save();
        c.translate(p.x - k * 10 * u, p.y + k * 7 * u); c.rotate(Math.sin(time * 0.5 + p.r * 9) * 0.15);
        c.globalAlpha = k ? 0.32 / k : 1;
        if (kind === 0) pointer(c, -r / 2, -r, size, colors, this.lw(w), hue);
        else if (kind === 1) xMark(c, 0, 0, size, 0, colors, hue, this.lw(w));
        else {
          c.strokeStyle = rgba(hue, 0.4); c.lineWidth = this.lw(w) * 1.5;
          c.beginPath();
          if (kind === 2) { c.moveTo(-r / 3, -r); c.quadraticCurveTo(0, -r, 0, -r * 0.75); c.quadraticCurveTo(0, -r, r / 3, -r); c.moveTo(0, -r * 0.8); c.lineTo(0, r * 0.8); c.moveTo(-r / 3, r); c.quadraticCurveTo(0, r, 0, r * 0.75); c.quadraticCurveTo(0, r, r / 3, r); }
          if (kind === 3) { c.arc(0, 0, r * 0.6, 0, Math.PI * 2); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { c.moveTo(dx * r, dy * r); c.lineTo(dx * r * 0.25, dy * r * 0.25); } }
          if (kind === 4) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { c.moveTo(0, 0); c.lineTo(dx * r, dy * r); c.moveTo((dx * 0.7 - dy * 0.25) * r, (dy * 0.7 - dx * 0.25) * r); c.lineTo(dx * r, dy * r); c.lineTo((dx * 0.7 + dy * 0.25) * r, (dy * 0.7 + dx * 0.25) * r); }
          if (kind === 5) { const a = time * 2 + p.r * 9; c.arc(0, 0, r * 0.7, a, a + Math.PI * 1.5); }
          c.stroke();
        }
        c.restore();
      }
    }
  }

  /** A large keyboard: keys go down one after another and each sends out a wave. */
  keyboard(c, w, h, time, colors) {
    const rows = [[1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2], [1.5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1.5], [1.8, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2.2], [2.3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2.7], [1.4, 1.2, 1.2, 6, 1.2, 1.2, 1.4, 1.4]];
    const k = Math.min((w * 0.96) / 15, (h * 0.92) / 5);
    const x0 = (w - k * 15) / 2;
    const y0 = (h - k * 5) / 2;
    const keys = [];
    rows.forEach((row, j) => { let x = 0; for (const s of row) { keys.push({ x: x0 + x * k, y: y0 + j * k, w: s * k }); x += s; } });
    const beat = time * 2.4 + 8;
    c.lineWidth = this.lw(w) * 1.3;
    const down = new Map();
    for (let n = 0; n < 7; n++) {
      const step = Math.floor(beat) - n;
      const age = beat - step;
      const at = Math.floor(hash(step, 17) * keys.length);
      if (!down.has(at)) down.set(at, Math.max(0, 1 - age / 4));
      c.strokeStyle = rgba(step % 4 === 0 ? colors.danger : colors.accent, 0.26 * Math.max(0, 1 - age / 7));
      c.beginPath(); c.arc(keys[at].x + keys[at].w / 2, keys[at].y + k / 2, k * 0.6 + age * k * 0.7, 0, Math.PI * 2); c.stroke();
    }
    keys.forEach((key, i) => {
      const press = down.get(i) ?? 0;
      const p = k * 0.06 + press * k * 0.04;
      c.fillStyle = rgba(colors.accent, 0.035 + press * 0.22); c.strokeStyle = rgba(press ? colors.accent : colors.text, 0.15 + press * 0.3);
      c.beginPath(); rr(c, key.x + p, key.y + p, key.w - p * 2, k - p * 2, k * 0.14); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.text, 0.14 + press * 0.2);
      bar(c, key.x + k * 0.22, key.y + k * 0.3, k * 0.3, k * 0.06);
    });
  }

  /** Text chosen in one window is carried to the other as a card, and pasted there. */
  clipboard(c, w, h, time, colors, u) {
    const line = this.lw(w);
    const rows = Math.max(1, Math.round(h / (380 * u)));
    for (let j = 0; j < rows; j++) {
      const wh = (h / rows) * 0.74;
      const ww = w * 0.31;
      const cy = (j + 0.5) * (h / rows);
      const boxes = [w * 0.05, w * 0.64].map((x) => frame(c, x, cy - wh / 2, ww, wh, colors, u, line));
      const age = time / 7 + j * 0.45 + 0.4;
      const round = Math.floor(age);
      const f = age - round;
      const source = (round + j) % 2;
      const from = boxes[source];
      const to = boxes[1 - source];
      const step = 20 * u;
      const lines = Math.max(3, Math.floor(from.h / step));
      const pick = 1 + Math.floor(hash(round, j) * (lines - 2));
      boxes.forEach((b, n) => {
        for (let i = 0; i < lines; i++) {
          const len = (0.4 + hash(i, n + 1, j) * 0.5) * b.w;
          const ly = b.y + (i + 0.5) * step;
          const pasted = b === to && i === pick && f > 0.75;
          if (b === from && i === pick && f < 0.35) { c.fillStyle = rgba(colors.accent, 0.22); c.fillRect(b.x, ly - 8 * u, len * Math.min(1, f * 5), 16 * u); }
          if (pasted) { c.fillStyle = rgba(colors.accent, 0.3 * (1 - (f - 0.75) * 3)); c.fillRect(b.x, ly - 8 * u, len, 16 * u); }
          c.fillStyle = rgba(pasted ? colors.accent : colors.text, pasted ? 0.4 : 0.16); bar(c, b.x, ly, len, 5 * u);
        }
      });
      c.strokeStyle = rgba(colors.accent, 0.16); c.lineWidth = line; c.setLineDash([7 * u, 8 * u]);
      c.beginPath(); c.moveTo(w * 0.36, cy); c.quadraticCurveTo(w / 2, cy - wh * 0.5, w * 0.64, cy); c.stroke(); c.setLineDash([]);
      const g = ease(Math.max(0, Math.min(1, (f - 0.3) / 0.45)));
      if (g > 0 && g < 1) {
        const s = 46 * u;
        const x1 = from.x + from.w / 2;
        const x = x1 + (to.x + to.w / 2 - x1) * g;
        const py = cy - Math.sin(g * Math.PI) * wh * 0.28;
        c.fillStyle = rgba(colors.bg, 0.95); c.strokeStyle = rgba(colors.accent, 0.5); c.lineWidth = line * 1.5;
        c.beginPath(); rr(c, x - s, py - s * 1.2, s * 2, s * 2.4, 8 * u); c.fill(); c.stroke();
        c.fillStyle = rgba(colors.accent, 0.4); c.beginPath(); rr(c, x - s * 0.4, py - s * 1.36, s * 0.8, s * 0.32, 5 * u); c.fill();
        c.fillStyle = rgba(colors.text, 0.24); for (let i = 0; i < 4; i++) bar(c, x - s * 0.65, py - s * 0.6 + i * s * 0.42, s * (0.8 + hash(i, round) * 0.5), 5 * u);
      }
    }
  }

  /** Toothed wheels turning in each other, drawn in space as 3D programs do. */
  gears(c, w, h, time, colors) {
    const turnY = Math.sin(time * 0.13) * 0.55;
    const turnX = 0.35 + Math.cos(time * 0.11) * 0.2;
    const m = Math.min(w / 11, h / 6.6);
    const project = (x, y, z) => {
      const x1 = x * Math.cos(turnY) + z * Math.sin(turnY);
      const z1 = -x * Math.sin(turnY) + z * Math.cos(turnY);
      const z2 = y * Math.sin(turnX) + z1 * Math.cos(turnX);
      const k = 14 / (14 + z2);
      return [w / 2 + x1 * m * k, h / 2 + (y * Math.cos(turnX) - z1 * Math.sin(turnX)) * m * k];
    };
    // 20 and 10 teeth on radii 2 and 1, centres 3 apart: the wheels mesh.
    const wheels = [[-3, 0.4, 20, 2, 1, 0, colors.accent], [0, 0.4, 10, 1, -2, Math.PI / 10, colors.danger], [3, 0.4, 20, 2, 1, 0, colors.accent]];
    for (const [x, y, teeth, r, speed, offset, hue] of wheels) {
      const turn = time * 0.22 * speed + offset;
      const rim = [];
      for (let i = 0; i < teeth; i++) for (const [f, d] of [[-0.3, -0.13], [-0.15, 0.13], [0.15, 0.13], [0.3, -0.13]]) { const a = turn + ((i + f) / teeth) * Math.PI * 2; rim.push([x + Math.cos(a) * (r + d), y + Math.sin(a) * (r + d)]); }
      const hole = Array.from({ length: 25 }, (_, k) => [x + Math.cos((k / 12) * Math.PI) * r * 0.32, y + Math.sin((k / 12) * Math.PI) * r * 0.32]);
      c.lineWidth = this.lw(w) * 1.3;
      c.strokeStyle = rgba(hue, 0.16);
      c.beginPath(); for (const [a, b] of rim) { c.moveTo(...project(a, b, 0.35)); c.lineTo(...project(a, b, -0.35)); } c.stroke();
      for (const [z, alpha] of [[0.35, 0.14], [-0.35, 0.38]]) {
        c.beginPath();
        rim.forEach(([a, b], k) => c[k ? 'lineTo' : 'moveTo'](...project(a, b, z))); c.closePath();
        hole.forEach(([a, b], k) => c[k ? 'lineTo' : 'moveTo'](...project(a, b, z)));
        c.fillStyle = rgba(hue, z < 0 ? 0.08 : 0.02); c.fill('evenodd');
        c.strokeStyle = rgba(hue, alpha); c.stroke();
      }
      // Spokes show that it turns.
      c.strokeStyle = rgba(hue, 0.2); c.beginPath();
      for (let k = 0; k < 5; k++) { const a = turn + (k / 5) * Math.PI * 2; c.moveTo(...project(x + Math.cos(a) * r * 0.36, y + Math.sin(a) * r * 0.36, -0.35)); c.lineTo(...project(x + Math.cos(a) * r * 0.82, y + Math.sin(a) * r * 0.82, -0.35)); }
      c.stroke();
    }
  }

  /** The access key: streams of its digits run to the lock, which opens for the right one. */
  cookie(c, w, h, time, colors, u) {
    const cx = w / 2;
    const cy = h / 2;
    c.font = `600 ${18 * u}px ui-monospace, Consolas, monospace`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const streams = 18;
    for (let i = 0; i < streams; i++) {
      const side = i % 2 ? 1 : -1;
      const y0 = ((i + 0.5) / streams) * h;
      for (let j = 0; j < 22; j++) {
        const f = (time * (0.03 + hash(i, 1) * 0.025) + j / 22) % 1;
        const fade = Math.min(1, f * 6, (1 - f) * 4);
        c.fillStyle = rgba(i % 5 === 3 ? colors.danger : colors.accent, 0.34 * fade);
        c.fillText('0123456789abcdef'[Math.floor(hash(i, j, Math.floor(time * 0.6 + hash(j, i) * 5)) * 16)], cx + side * (1 - f) * w * 0.52, y0 + (cy - y0) * ease(f));
      }
    }
    const f = (time / 6) % 1;
    const open = ease(Math.max(0, Math.min(1, (f - 0.55) * 8, (1 - f) * 12)));
    c.setLineDash([40 * u, 22 * u]); c.lineWidth = this.lw(w) * 1.4;
    for (let i = 0; i < 3; i++) {
      c.strokeStyle = rgba(colors.accent, 0.16 - i * 0.04);
      c.lineDashOffset = (i % 2 ? 1 : -1) * time * 22 * u;
      c.beginPath(); c.arc(cx, cy, (135 + i * 42) * u, 0, Math.PI * 2); c.stroke();
    }
    c.setLineDash([]); c.lineDashOffset = 0;
    lock(c, cx, cy - 10 * u, 95 * u, colors.accent, 0.4, this.lw(w) * 2.4, colors, open);
  }

  /** The machine room: racks of servers with busy lights, cables running between them. */
  racks(c, w, h, time, colors, u) {
    const rw = 190 * u;
    const pitch = rw + 46 * u;
    const unit = 34 * u;
    const move = time * 9 * u;
    const line = this.lw(w);
    const topOf = (n) => h * (0.07 + hash(n) * 0.16);
    for (let n = Math.floor(move / pitch) - 1; n * pitch - move < w; n++) {
      const x = n * pitch - move;
      const top = topOf(n);
      c.lineWidth = line * 1.5; c.fillStyle = rgba(colors.accent, 0.03); c.strokeStyle = rgba(colors.text, 0.24);
      c.beginPath(); rr(c, x, top, rw, h * 1.05 - top, 6 * u); c.fill(); c.stroke();
      c.lineWidth = line;
      for (let j = 0, y = top + 12 * u; y < h; y += unit, j++) {
        const kind = hash(n, j, 3);
        if (kind < 0.12) continue;
        c.strokeStyle = rgba(colors.text, 0.15);
        c.beginPath(); rr(c, x + 9 * u, y, rw - 18 * u, unit - 6 * u, 3 * u); c.stroke();
        for (let i = 0; i < 3; i++) {
          const on = hash(n * 7 + j, i, Math.floor(time * (2 + i * 2) + j)) > 0.4;
          c.fillStyle = rgba(i === 2 && hash(n, j, 8) > 0.9 ? colors.danger : colors.accent, on ? 0.5 : 0.09);
          c.beginPath(); c.arc(x + (19 + i * 11) * u, y + (unit - 6 * u) / 2, 3.2 * u, 0, Math.PI * 2); c.fill();
        }
        c.fillStyle = rgba(colors.text, 0.1);
        if (kind > 0.55) for (let i = 0; i < 9; i++) c.fillRect(x + (62 + i * 12) * u, y + 7 * u, 6 * u, unit - 20 * u);
        else {
          c.fillRect(x + 62 * u, y + 11 * u, 102 * u, 6 * u);
          c.fillStyle = rgba(colors.accent, 0.32); c.fillRect(x + 62 * u, y + 11 * u, 102 * u * (0.6 + 0.3 * Math.sin(time * 0.8 + n * 3 + j)), 6 * u);
        }
      }
      const over = (14 + hash(n, 4) * 20) * u;
      const points = [[x + rw * 0.6, top], [x + rw * 0.6, over], [x + pitch + rw * 0.35, over], [x + pitch + rw * 0.35, topOf(n + 1)]];
      c.strokeStyle = rgba(colors.accent, 0.26); polyline(c, points);
      token(c, ...along(points, (time * 0.2 + hash(n, 5)) % 1), 3 * u * SIZE, colors.accent);
    }
  }
}
