// Moving backgrounds for the start page: twenty-four scenes of a design tool at work (the list is
// ANIMATIONS in settings) — a palette, brush strokes, letters, paint chips, page wireframes, the pen
// tool, selection handles, rulers and guides, mesh gradients, Memphis shapes, popping stickers, a
// mosaic, spray paint, ink, a moodboard of photos, a kaleidoscope, halftone dots, a highlighter, CMYK
// inks, paper planes, icons, charts, a colour wheel and layers. Colours follow the theme (its accent
// and hues turned from it). The animation pauses while the window is hidden; `frames` counts drawn
// frames (tests use it).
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

export class AnimatedBackground {
  constructor(canvas, { colors, speed = () => 1, kind = 'palette', vivid = false } = {}) {
    this.vivid = vivid;
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.colors = colors ?? (() => ({ bg: '#101820', accent: '#3fd6b0', text: '#ffffff', dark: true }));
    this.speed = speed;
    this.kind = ANIMATION_KINDS.includes(kind) ? kind : 'palette';
    this.frames = 0;
    this.time = 0;
    this.running = false;
    this.last = 0;
    this.items = [];
    this.seed();
    this.loop = this.loop.bind(this);
    this.onVisibility = () => { if (document.hidden) this.pause(); else if (this.wanted) this.start(); };
    document.addEventListener('visibilitychange', this.onVisibility);
    this.resizeObserver = new ResizeObserver(() => { cancelAnimationFrame(this.resizeFrame); this.resizeFrame = requestAnimationFrame(() => this.resize()); });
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
      brushes: 9, letters: 40, wireframe: 10, penTool: 4, handles: 9, guides: 6, gradients: 6, memphis: 60, stamps: 28,
      ink: 9, photos: 14, cmyk: 9, planes: 7, icons: 40,
    }[this.kind] ?? 0;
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
    // Broad washes (gradients, ink, mosaic, halftone, inks) are strong already; lines and dots need the most help.
    const kindBoost = { gradients: 0.7, ink: 0.8, mosaic: 0.85, halftone: 0.8, cmyk: 0.9, wheel: 0.8 }[this.kind] ?? 1;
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

  // ───────────────────────── the backgrounds: a design tool at work

  /** A painter's palette: colour chips turning slowly round a ring, each a hue of the theme. */
  palette(c, w, h, time, colors) {
    const k = Math.min(w, h);
    const hues = paletteOf(colors);
    for (let ring = 0; ring < 3; ring++) {
      const n = 10 + ring * 6;
      const radius = k * (0.2 + ring * 0.13);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + time * (0.06 - ring * 0.018) * (ring % 2 ? -1 : 1);
        const x = w / 2 + Math.cos(a) * radius * (w / k) * 0.8;
        const y = h / 2 + Math.sin(a) * radius;
        const s = k * (0.035 - ring * 0.006) * SIZE;
        c.save();
        c.translate(x, y);
        c.rotate(a + Math.PI / 2);
        roundRect(c, -s / 2, -s * 0.7, s, s * 1.4, s * 0.22);
        c.fillStyle = rgba(hues[(i + ring) % hues.length], 0.16 + 0.06 * Math.sin(time + i));
        c.fill();
        c.restore();
      }
    }
  }

  /** Broad brush strokes painted across the page one after another, then fading. */
  brushes(c, w, h, time, colors) {
    const hues = paletteOf(colors);
    c.lineCap = 'round';
    this.items.forEach((p, i) => {
      const period = 7 + p.v * 5;
      const t = ((time + p.h * period) % period) / period;
      const grow = Math.min(1, t * 2.2);
      const fade = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
      const y0 = p.y * h;
      const steps = 40;
      c.beginPath();
      for (let s = 0; s <= steps * grow; s++) {
        const u = s / steps;
        const x = (p.x - 0.3) * w + u * w * (0.5 + p.s * 0.5);
        const y = y0 + Math.sin(u * Math.PI * (1 + p.z) + p.h * 6) * h * 0.06;
        c[s ? 'lineTo' : 'moveTo'](x, y);
      }
      c.lineWidth = h * (0.025 + p.s * 0.04) * SIZE;
      c.strokeStyle = rgba(hues[i % hues.length], 0.13 * fade);
      c.stroke();
      c.lineWidth *= 0.35;
      c.strokeStyle = rgba(hues[(i + 2) % hues.length], 0.1 * fade);
      c.stroke();
    });
  }

  /** Letters of many typefaces drifting and turning, as in a type specimen. */
  letters(c, w, h, time, colors) {
    const k = Math.min(w, h);
    const glyphs = ['A', 'a', 'g', '&', 'Aa', 'R', 'Q', '가', '한', '글', 'ß', '?', 'fi', '@', 'é', 'Ω'];
    const faces = ['Georgia, serif', '"Segoe UI", system-ui, sans-serif', '"Courier New", monospace', '"Malgun Gothic", sans-serif', 'Impact, sans-serif'];
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    this.items.forEach((p, i) => {
      const size = k * (0.04 + p.s * 0.11) * SIZE;
      const x = ((p.x + time * 0.006 * (0.3 + p.v)) % 1.1) * w * 1.05 - w * 0.03;
      const y = p.y * h + Math.sin(time * 0.25 + p.h * 9) * k * 0.03;
      c.save();
      c.translate(x, y);
      c.rotate(Math.sin(time * 0.2 + p.z * 7) * 0.25);
      c.font = `${p.z > 0.6 ? 700 : 400} ${size}px ${faces[i % faces.length]}`;
      c.fillStyle = rgba(p.h > 0.55 ? colors.accent : colors.text, 0.08 + p.z * 0.1);
      c.fillText(glyphs[i % glyphs.length], 0, 0);
      c.restore();
    });
  }

  /** Paint-chip cards sliding past in rows, each with its colour and a label strip. */
  swatches(c, w, h, time, colors) {
    const hues = paletteOf(colors);
    const rows = 4;
    const cw = h / rows * 0.55;
    for (let r = 0; r < rows; r++) {
      const y = (r + 0.2) * (h / rows);
      const ch = (h / rows) * 0.7;
      const speed = (r % 2 ? -1 : 1) * (12 + r * 5);
      const gap = cw * 0.25;
      const span = cw + gap;
      const off = ((time * speed) % span + span) % span;
      for (let x = -span + off, i = 0; x < w + span; x += span, i++) {
        const col = hues[(i + r * 2 + 64) % hues.length];
        roundRect(c, x, y, cw, ch, cw * 0.08);
        c.fillStyle = rgba(colors.bg, 0.5);
        c.fill();
        roundRect(c, x, y, cw, ch * 0.72, cw * 0.08);
        c.fillStyle = rgba(col, 0.2);
        c.fill();
        c.fillStyle = rgba(colors.text, 0.08);
        c.fillRect(x + cw * 0.12, y + ch * 0.8, cw * 0.55, ch * 0.05);
        c.fillRect(x + cw * 0.12, y + ch * 0.89, cw * 0.35, ch * 0.04);
      }
    }
  }

  /** Page layouts drawn as wireframes: a title bar, a picture box and lines of text, laying themselves out. */
  wireframe(c, w, h, time, colors) {
    const k = Math.min(w, h);
    c.lineWidth = Math.max(1, k / 700) * SIZE;
    this.items.forEach((p) => {
      const pw = k * (0.16 + p.s * 0.12);
      const ph = pw * 1.35;
      const x = p.x * (w - pw);
      const y = ((p.y + time * 0.01 * (0.3 + p.v)) % 1.2) * (h + ph) - ph;
      const t = (Math.sin(time * 0.5 + p.h * 9) + 1) / 2;
      c.strokeStyle = rgba(colors.text, 0.16);
      c.fillStyle = rgba(colors.bg, 0.45);
      roundRect(c, x, y, pw, ph, pw * 0.04);
      c.fill();
      c.stroke();
      c.fillStyle = rgba(colors.accent, 0.22);
      c.fillRect(x + pw * 0.1, y + ph * 0.08, pw * 0.8 * t, ph * 0.06);
      c.strokeStyle = rgba(colors.accent, 0.25);
      c.strokeRect(x + pw * 0.1, y + ph * 0.2, pw * 0.8, ph * 0.36);
      c.beginPath();
      c.moveTo(x + pw * 0.1, y + ph * 0.2); c.lineTo(x + pw * 0.9, y + ph * 0.56);
      c.moveTo(x + pw * 0.9, y + ph * 0.2); c.lineTo(x + pw * 0.1, y + ph * 0.56);
      c.stroke();
      c.fillStyle = rgba(colors.text, 0.1);
      for (let l = 0; l < 4; l++) c.fillRect(x + pw * 0.1, y + ph * (0.64 + l * 0.08), pw * (l === 3 ? 0.45 : 0.8) * Math.min(1, t * 1.4), ph * 0.035);
    });
  }

  /** The pen tool drawing curves: anchor points, their handles and the path growing between them. */
  penTool(c, w, h, time, colors) {
    const k = Math.min(w, h);
    this.items.forEach((p, i) => {
      const period = 9;
      const t = ((time * (0.6 + p.v * 0.4) + p.h * period) % period) / period;
      const pts = [0, 1, 2, 3].map((j) => ({ x: (p.x * 0.6 + j * 0.13) * w, y: (p.y * 0.7 + 0.15) * h + Math.sin(j * 2.1 + p.z * 6) * k * 0.12 }));
      const shown = Math.min(3, t * 4);
      c.lineWidth = Math.max(1.4, k / 450) * SIZE;
      c.strokeStyle = rgba(i % 2 ? colors.accent : colors.text, 0.35 * (t < 0.85 ? 1 : (1 - t) / 0.15));
      c.beginPath();
      c.moveTo(pts[0].x, pts[0].y);
      for (let j = 1; j <= Math.floor(shown); j++) {
        const a = pts[j - 1]; const b = pts[j];
        c.bezierCurveTo(a.x + k * 0.06, a.y - k * 0.08, b.x - k * 0.06, b.y + k * 0.08, b.x, b.y);
      }
      c.stroke();
      const s = Math.max(4, k / 120) * SIZE;
      pts.slice(0, Math.floor(shown) + 1).forEach((a, j) => {
        c.strokeStyle = rgba(colors.accent, 0.3);
        c.beginPath();
        c.moveTo(a.x - k * 0.06, a.y + k * 0.08); c.lineTo(a.x + k * 0.06, a.y - k * 0.08);
        c.stroke();
        for (const [hx, hy] of [[a.x - k * 0.06, a.y + k * 0.08], [a.x + k * 0.06, a.y - k * 0.08]]) { c.beginPath(); c.arc(hx, hy, s * 0.45, 0, Math.PI * 2); c.fillStyle = rgba(colors.accent, 0.35); c.fill(); }
        c.fillStyle = rgba(colors.bg, 0.9);
        c.fillRect(a.x - s / 2, a.y - s / 2, s, s);
        c.strokeStyle = rgba(j === Math.floor(shown) ? colors.accent : colors.text, 0.5);
        c.strokeRect(a.x - s / 2, a.y - s / 2, s, s);
      });
    });
  }

  /** Shapes being resized and turned: a box with its eight handles and the turning handle above. */
  handles(c, w, h, time, colors) {
    const k = Math.min(w, h);
    const hues = paletteOf(colors);
    this.items.forEach((p, i) => {
      const bw = k * (0.12 + p.s * 0.12) * (1 + 0.15 * Math.sin(time * 0.6 + p.h * 7));
      const bh = bw * (0.6 + p.z * 0.6);
      const cx = p.x * w;
      const cy = p.y * h;
      c.save();
      c.translate(cx, cy);
      c.rotate(Math.sin(time * 0.3 + p.v * 8) * 0.35);
      c.beginPath();
      if (i % 3 === 0) c.ellipse(0, 0, bw / 2, bh / 2, 0, 0, Math.PI * 2);
      else if (i % 3 === 1) roundRect(c, -bw / 2, -bh / 2, bw, bh, bw * 0.12);
      else { c.moveTo(0, -bh / 2); c.lineTo(bw / 2, bh / 2); c.lineTo(-bw / 2, bh / 2); c.closePath(); }
      c.fillStyle = rgba(hues[i % hues.length], 0.14);
      c.fill();
      c.lineWidth = Math.max(1, k / 700) * SIZE;
      c.strokeStyle = rgba(colors.accent, 0.45);
      c.strokeRect(-bw / 2, -bh / 2, bw, bh);
      const s = Math.max(4, k / 150) * SIZE;
      for (const [hx, hy] of [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]) {
        c.fillStyle = rgba(colors.bg, 0.95);
        c.beginPath(); c.arc((hx * bw) / 2, (hy * bh) / 2, s * 0.6, 0, Math.PI * 2); c.fill(); c.stroke();
      }
      c.beginPath(); c.moveTo(0, -bh / 2); c.lineTo(0, -bh / 2 - s * 3); c.stroke();
      c.beginPath(); c.arc(0, -bh / 2 - s * 3.6, s * 0.7, 0, Math.PI * 2); c.stroke();
      c.restore();
    });
  }

  /** Rulers along the top and left, their ticks moving, with guides sliding across and snapping. */
  guides(c, w, h, time, colors) {
    const k = Math.min(w, h);
    const band = k * 0.045;
    const step = k * 0.02;
    const off = (time * k * 0.03) % (step * 10);
    c.fillStyle = rgba(colors.text, 0.05);
    c.fillRect(0, 0, w, band);
    c.fillRect(0, 0, band, h);
    c.strokeStyle = rgba(colors.text, 0.22);
    c.lineWidth = Math.max(1, k / 900);
    c.beginPath();
    for (let x = band - off, n = 0; x < w; x += step, n++) { const l = n % 10 === 0 ? band * 0.7 : n % 5 === 0 ? band * 0.45 : band * 0.25; c.moveTo(x, band); c.lineTo(x, band - l); }
    for (let y = band - off, n = 0; y < h; y += step, n++) { const l = n % 10 === 0 ? band * 0.7 : n % 5 === 0 ? band * 0.45 : band * 0.25; c.moveTo(band, y); c.lineTo(band - l, y); }
    c.stroke();
    c.setLineDash([k / 80, k / 120]);
    this.items.forEach((p, i) => {
      const vertical = i % 2 === 0;
      const at = (p.x + Math.sin(time * 0.12 * (0.5 + p.v) + p.h * 6) * 0.35 + 1) % 1;
      c.strokeStyle = rgba(i % 3 ? colors.accent : colors.danger ?? colors.accent, 0.32);
      c.beginPath();
      if (vertical) { c.moveTo(band + at * (w - band), band); c.lineTo(band + at * (w - band), h); } else { c.moveTo(band, band + at * (h - band)); c.lineTo(w, band + at * (h - band)); }
      c.stroke();
    });
    c.setLineDash([]);
  }

  /** Soft colour fields that flow into one another, as a mesh gradient does. */
  gradients(c, w, h, time, colors) {
    const hues = paletteOf(colors);
    const k = Math.max(w, h);
    this.items.forEach((p, i) => {
      const x = (0.5 + 0.42 * Math.sin(time * 0.07 * (0.6 + p.v) + p.h * 9)) * w;
      const y = (0.5 + 0.42 * Math.cos(time * 0.06 * (0.6 + p.z) + p.s * 9)) * h;
      const r = k * (0.25 + p.s * 0.25);
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rgba(hues[i % hues.length], 0.22));
      g.addColorStop(1, rgba(hues[i % hues.length], 0));
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
    });
  }

  /** Bold geometric pieces — squiggles, zigzags, dots and triangles — tumbling down, Memphis style. */
  memphis(c, w, h, time, colors) {
    const k = Math.min(w, h);
    const hues = paletteOf(colors);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    this.items.forEach((p, i) => {
      const s = k * (0.02 + p.s * 0.035) * SIZE;
      const x = p.x * w + Math.sin(time * 0.3 + p.h * 9) * k * 0.02;
      const y = ((p.y + time * 0.02 * (0.3 + p.v)) % 1.1) * (h + s * 6) - s * 3;
      c.save();
      c.translate(x, y);
      c.rotate(time * (p.z - 0.5) * 0.8 + p.h * 6);
      const col = rgba(hues[i % hues.length], 0.32);
      c.strokeStyle = col;
      c.fillStyle = col;
      c.lineWidth = s * 0.28;
      const kind = i % 5;
      c.beginPath();
      if (kind === 0) { for (let j = 0; j <= 4; j++) c[j ? 'lineTo' : 'moveTo'](-s + j * s * 0.5, j % 2 ? -s * 0.4 : s * 0.4); c.stroke(); }
      else if (kind === 1) { c.moveTo(-s, 0); c.bezierCurveTo(-s * 0.5, -s, 0, s, s * 0.5, 0); c.bezierCurveTo(s * 0.7, -s * 0.4, s, 0, s, 0); c.stroke(); }
      else if (kind === 2) { c.arc(0, 0, s * 0.5, 0, Math.PI * 2); c.fill(); }
      else if (kind === 3) { c.moveTo(0, -s * 0.7); c.lineTo(s * 0.7, s * 0.5); c.lineTo(-s * 0.7, s * 0.5); c.closePath(); c.stroke(); }
      else { c.arc(0, 0, s * 0.6, 0, Math.PI); c.stroke(); }
      c.restore();
    });
  }

  /** Stickers and shapes popping onto the page in turn: they grow, stay a moment and go. */
  stamps(c, w, h, time, colors) {
    const k = Math.min(w, h);
    const hues = paletteOf(colors);
    this.items.forEach((p, i) => {
      const period = 4 + p.v * 4;
      const t = ((time + p.h * period) % period) / period;
      const pop = t < 0.15 ? easeBack(t / 0.15) : t > 0.8 ? 1 - (t - 0.8) / 0.2 : 1;
      const s = k * (0.03 + p.s * 0.05) * pop * SIZE;
      if (s <= 0.5) return;
      c.save();
      c.translate(p.x * w, p.y * h);
      c.rotate((p.z - 0.5) * 0.6);
      c.beginPath();
      if (i % 4 === 0) star(c, 0, 0, s, s * 0.45, 5);
      else if (i % 4 === 1) heart(c, 0, 0, s);
      else if (i % 4 === 2) c.arc(0, 0, s * 0.8, 0, Math.PI * 2);
      else roundRect(c, -s * 0.8, -s * 0.8, s * 1.6, s * 1.6, s * 0.35);
      c.fillStyle = rgba(hues[i % hues.length], 0.24);
      c.fill();
      c.lineWidth = Math.max(1, s * 0.08);
      c.strokeStyle = rgba(colors.bg, 0.7);
      c.stroke();
      c.restore();
    });
  }

  /** A mosaic of tiles colouring in, wave after wave, like pixels being painted. */
  mosaic(c, w, h, time, colors) {
    const hues = paletteOf(colors);
    const size = Math.max(16, Math.min(w, h) / 14);
    const cols = Math.ceil(w / size);
    const rows = Math.ceil(h / size);
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        const seed = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453 % 1;
        const wave = Math.sin(time * 0.6 - (i + j) * 0.35 + seed * 3);
        if (wave < 0.2) continue;
        c.fillStyle = rgba(hues[Math.abs(Math.floor(seed * 100)) % hues.length], 0.05 + (wave - 0.2) * 0.14);
        c.fillRect(i * size + 1.5, j * size + 1.5, size - 3, size - 3);
      }
    }
  }

  /** Spray paint: a nozzle wandering over the page leaving a mist of dots that fades. */
  spray(c, w, h, time, colors) {
    const hues = paletteOf(colors);
    const k = Math.min(w, h);
    for (let n = 0; n < 3; n++) {
      for (let back = 0; back < 60; back++) {
        const tt = time * 0.35 - back * 0.03;
        const x = (0.5 + 0.4 * Math.sin(tt * (0.9 + n * 0.3) + n * 2)) * w;
        const y = (0.5 + 0.38 * Math.sin(tt * (1.3 + n * 0.2) + n)) * h;
        const fade = 1 - back / 60;
        for (let d = 0; d < 5; d++) {
          const a = (Math.sin(back * 91.7 + d * 13.1 + n) * 43758.5) % (Math.PI * 2);
          const r = Math.abs(Math.sin(back * 7.3 + d * 3.7)) * k * 0.05;
          c.fillStyle = rgba(hues[(n * 2) % hues.length], 0.22 * fade);
          c.fillRect(x + Math.cos(a) * r, y + Math.sin(a) * r, k / 300 * SIZE + 1, k / 300 * SIZE + 1);
        }
      }
    }
  }

  /** Ink dropped on paper: each drop blooms outwards in soft rings and dries away. */
  ink(c, w, h, time, colors) {
    const k = Math.max(w, h);
    const hues = paletteOf(colors);
    this.items.forEach((p, i) => {
      const period = 8 + p.v * 6;
      const t = ((time + p.h * period) % period) / period;
      const r = k * (0.04 + t * (0.18 + p.s * 0.12));
      const a = 0.2 * (1 - t);
      const g = c.createRadialGradient(p.x * w, p.y * h, r * 0.1, p.x * w, p.y * h, r);
      g.addColorStop(0, rgba(hues[i % hues.length], a));
      g.addColorStop(0.85, rgba(hues[i % hues.length], a * 0.7));
      g.addColorStop(1, rgba(hues[i % hues.length], 0));
      c.fillStyle = g;
      c.beginPath();
      c.arc(p.x * w, p.y * h, r, 0, Math.PI * 2);
      c.fill();
    });
  }

  /** A moodboard: photo prints with white borders floating and settling at slight angles. */
  photos(c, w, h, time, colors) {
    const k = Math.min(w, h);
    const hues = paletteOf(colors);
    this.items.forEach((p, i) => {
      const pw = k * (0.12 + p.s * 0.1);
      const ph = pw * 1.18;
      const x = p.x * w + Math.sin(time * 0.1 + p.h * 6) * k * 0.03;
      const y = ((p.y - time * 0.008 * (0.4 + p.v)) % 1 + 1) % 1 * (h + ph * 2) - ph;
      c.save();
      c.translate(x, y);
      c.rotate((p.z - 0.5) * 0.5 + Math.sin(time * 0.2 + p.v * 5) * 0.05);
      c.fillStyle = rgba(colors.dark ? '#ffffff' : '#ffffff', colors.dark ? 0.14 : 0.75);
      c.fillRect(-pw / 2, -ph / 2, pw, ph);
      const g = c.createLinearGradient(-pw / 2, -ph / 2, pw / 2, ph / 2);
      g.addColorStop(0, rgba(hues[i % hues.length], 0.35));
      g.addColorStop(1, rgba(hues[(i + 3) % hues.length], 0.35));
      c.fillStyle = g;
      c.fillRect(-pw * 0.42, -ph * 0.42, pw * 0.84, pw * 0.84);
      c.strokeStyle = rgba(colors.text, 0.08);
      c.lineWidth = 1;
      c.strokeRect(-pw / 2, -ph / 2, pw, ph);
      c.restore();
    });
  }

  /** A kaleidoscope: petals mirrored round the centre, slowly turning. */
  kaleidoscope(c, w, h, time, colors) {
    const k = Math.min(w, h);
    const hues = paletteOf(colors);
    const n = 12;
    c.save();
    c.translate(w / 2, h / 2);
    c.rotate(time * 0.05);
    for (let i = 0; i < n; i++) {
      c.save();
      c.rotate((i / n) * Math.PI * 2);
      if (i % 2) c.scale(1, -1);
      for (let j = 0; j < 4; j++) {
        const r = k * (0.12 + j * 0.11 + 0.03 * Math.sin(time * 0.4 + j));
        c.beginPath();
        c.ellipse(r, 0, k * 0.07 * (1 + j * 0.3), k * 0.025 * (1 + j * 0.3), Math.sin(time * 0.3 + j) * 0.6, 0, Math.PI * 2);
        c.fillStyle = rgba(hues[(j + i) % hues.length], 0.1);
        c.fill();
      }
      c.restore();
    }
    c.restore();
  }

  /** Halftone: a print's dot screen whose dots swell and shrink in waves. */
  halftone(c, w, h, time, colors) {
    const step = Math.max(14, Math.min(w, h) / 30);
    c.fillStyle = rgba(colors.accent, 0.22);
    for (let y = step / 2, row = 0; y < h + step; y += step * 0.87, row++) {
      for (let x = (row % 2) * step / 2; x < w + step; x += step) {
        const v = 0.5 + 0.5 * Math.sin(x / w * 5 + y / h * 3 - time * 0.6) * Math.cos(y / h * 4 + time * 0.3);
        const r = step * 0.46 * v;
        if (r < 0.6) continue;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      }
    }
  }

  /** Lines of text, with a highlighter sweeping over some words and a caret blinking at the end. */
  highlighter(c, w, h, time, colors) {
    const k = Math.min(w, h);
    const lh = k * 0.06;
    const hues = paletteOf(colors);
    for (let y = lh, line = 0; y < h; y += lh, line++) {
      const seed = Math.abs(Math.sin(line * 12.3)) ;
      let x = w * 0.06 + seed * w * 0.04;
      let word = 0;
      while (x < w * 0.94) {
        const ww = k * (0.04 + Math.abs(Math.sin(line * 3.1 + word * 1.7)) * 0.1);
        c.fillStyle = rgba(colors.text, 0.09);
        c.fillRect(x, y - lh * 0.15, ww, lh * 0.3);
        if ((line + word) % 7 === 2) {
          const t = ((time * 0.4 + line * 0.37) % 3) / 3;
          c.fillStyle = rgba(hues[(line + word) % hues.length], 0.22);
          c.fillRect(x - 2, y - lh * 0.32, (ww + 4) * Math.min(1, t * 2), lh * 0.64);
        }
        x += ww + k * 0.02;
        word += 1;
      }
    }
    const cy = lh * 4;
    if (Math.floor(time * 2) % 2) { c.fillStyle = rgba(colors.accent, 0.5); c.fillRect(w * 0.94, cy - lh * 0.35, Math.max(2, k / 400), lh * 0.7); }
  }

  /** Print colours: cyan, magenta and yellow discs drifting and overprinting each other. */
  cmyk(c, w, h, time, colors) {
    const k = Math.min(w, h);
    const inks = ['#00aeef', '#ec008c', '#fff200'];
    c.globalCompositeOperation = colors.dark ? 'screen' : 'multiply';
    this.items.forEach((p, i) => {
      const x = (0.5 + 0.4 * Math.sin(time * 0.08 * (0.5 + p.v) + p.h * 9)) * w;
      const y = (0.5 + 0.4 * Math.cos(time * 0.07 * (0.5 + p.z) + p.s * 9)) * h;
      c.beginPath();
      c.arc(x, y, k * (0.1 + p.s * 0.14), 0, Math.PI * 2);
      c.fillStyle = rgba(inks[i % 3], colors.dark ? 0.12 : 0.18);
      c.fill();
    });
    c.globalCompositeOperation = 'source-over';
    // Registration marks in the corners, as on a press sheet.
    c.strokeStyle = rgba(colors.text, 0.2);
    c.lineWidth = Math.max(1, k / 800);
    const m = k * 0.04;
    for (const [x, y] of [[m, m], [w - m, m], [m, h - m], [w - m, h - m]]) {
      c.beginPath(); c.arc(x, y, m * 0.35, 0, Math.PI * 2); c.moveTo(x - m * 0.6, y); c.lineTo(x + m * 0.6, y); c.moveTo(x, y - m * 0.6); c.lineTo(x, y + m * 0.6); c.stroke();
    }
  }

  /** Paper planes gliding across, each with a dashed trail. */
  planes(c, w, h, time, colors) {
    const k = Math.min(w, h);
    this.items.forEach((p, i) => {
      const speed = 0.025 + p.v * 0.03;
      const u = ((time * speed + p.h) % 1.3) - 0.15;
      const path = (v) => ({ x: v * w, y: p.y * h + Math.sin(v * 6 + p.z * 6) * h * 0.06 });
      const at = path(u);
      const ahead = path(u + 0.01);
      const angle = Math.atan2(ahead.y - at.y, ahead.x - at.x);
      c.setLineDash([k / 90, k / 70]);
      c.lineWidth = Math.max(1, k / 800);
      c.strokeStyle = rgba(colors.text, 0.14);
      c.beginPath();
      for (let v = Math.max(-0.2, u - 0.35), j = 0; v < u; v += 0.01, j++) { const q = path(v); c[j ? 'lineTo' : 'moveTo'](q.x, q.y); }
      c.stroke();
      c.setLineDash([]);
      const s = k * (0.03 + p.s * 0.025) * SIZE;
      c.save();
      c.translate(at.x, at.y);
      c.rotate(angle);
      c.beginPath(); c.moveTo(s, 0); c.lineTo(-s, -s * 0.6); c.lineTo(-s * 0.55, 0); c.lineTo(-s, s * 0.6); c.closePath();
      c.fillStyle = rgba(i % 2 ? colors.accent : colors.text, 0.22);
      c.fill();
      c.beginPath(); c.moveTo(s, 0); c.lineTo(-s * 0.55, 0); c.strokeStyle = rgba(colors.bg, 0.6); c.stroke();
      c.restore();
    });
  }

  /** The editor's own icons — hearts, stars, play buttons, ticks — floating up like bubbles. */
  icons(c, w, h, time, colors) {
    const k = Math.min(w, h);
    c.lineJoin = 'round';
    c.lineCap = 'round';
    this.items.forEach((p, i) => {
      const s = k * (0.025 + p.s * 0.03) * SIZE;
      const x = p.x * w + Math.sin(time * 0.4 + p.h * 9) * k * 0.02;
      const y = ((((p.y - time * 0.015 * (0.3 + p.v)) % 1) + 1) % 1) * (h + s * 4) - s * 2;
      c.save();
      c.translate(x, y);
      c.lineWidth = Math.max(1.4, s * 0.14);
      c.strokeStyle = rgba(p.z > 0.5 ? colors.accent : colors.text, 0.3);
      c.beginPath();
      const kind = i % 5;
      if (kind === 0) heart(c, 0, 0, s);
      else if (kind === 1) star(c, 0, 0, s, s * 0.45, 5);
      else if (kind === 2) { c.arc(0, 0, s, 0, Math.PI * 2); c.moveTo(-s * 0.3, -s * 0.45); c.lineTo(s * 0.5, 0); c.lineTo(-s * 0.3, s * 0.45); c.closePath(); }
      else if (kind === 3) { c.moveTo(-s * 0.7, 0); c.lineTo(-s * 0.15, s * 0.55); c.lineTo(s * 0.75, -s * 0.5); }
      else { roundRect(c, -s, -s * 0.75, s * 2, s * 1.5, s * 0.2); c.moveTo(-s, s * 0.4); c.lineTo(-s * 0.3, -s * 0.1); c.lineTo(s * 0.2, s * 0.3); c.lineTo(s * 0.5, s * 0.05); c.lineTo(s, s * 0.45); }
      c.stroke();
      c.restore();
    });
  }

  /** Infographics: bar charts growing and falling, a line chart tracing over them. */
  charts(c, w, h, time, colors) {
    const hues = paletteOf(colors);
    const bars = 16;
    const bw = w / bars;
    const base = h * 0.92;
    for (let i = 0; i < bars; i++) {
      const v = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(time * 0.5 + i * 0.7)) * (0.6 + 0.4 * Math.sin(i * 1.3));
      c.fillStyle = rgba(hues[i % hues.length], 0.16);
      roundRect(c, i * bw + bw * 0.18, base - v * h * 0.75, bw * 0.64, v * h * 0.75, bw * 0.1);
      c.fill();
    }
    c.lineWidth = Math.max(2, h / 300) * SIZE;
    c.strokeStyle = rgba(colors.accent, 0.4);
    c.beginPath();
    for (let i = 0; i <= bars; i++) {
      const y = base - h * (0.35 + 0.3 * Math.sin(time * 0.35 + i * 0.5));
      c[i ? 'lineTo' : 'moveTo'](i * bw, y);
    }
    c.stroke();
    c.strokeStyle = rgba(colors.text, 0.15);
    c.lineWidth = 1;
    c.beginPath(); c.moveTo(0, base); c.lineTo(w, base); c.stroke();
  }

  /** A colour wheel turning, with the picker's ring travelling round it. */
  wheel(c, w, h, time, colors) {
    const k = Math.min(w, h);
    const r = k * 0.36;
    const cx = w / 2;
    const cy = h / 2;
    const n = 36;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2 + time * 0.05;
      const a1 = ((i + 1) / n) * Math.PI * 2 + time * 0.05 + 0.01;
      c.beginPath();
      c.arc(cx, cy, r, a0, a1);
      c.arc(cx, cy, r * 0.62, a1, a0, true);
      c.closePath();
      c.fillStyle = `hsla(${(i / n) * 360}, 75%, ${colors.dark ? 60 : 50}%, ${0.14 * BOOST})`;
      c.fill();
    }
    const a = time * 0.3;
    c.lineWidth = Math.max(2, k / 260) * SIZE;
    c.strokeStyle = rgba(colors.text, 0.45);
    c.beginPath();
    c.arc(cx + Math.cos(a) * r * 0.81, cy + Math.sin(a) * r * 0.81, k * 0.03, 0, Math.PI * 2);
    c.stroke();
    c.beginPath();
    c.arc(cx, cy, r * 0.42, 0, Math.PI * 2);
    c.fillStyle = `hsla(${((a % (Math.PI * 2)) / (Math.PI * 2)) * 360 - (time * 0.05 * 180) / Math.PI}, 75%, 55%, ${0.12 * BOOST})`;
    c.fill();
  }

  /** Layers: sheets stacked in depth, sliding apart and together as the layers panel shows them. */
  layers(c, w, h, time, colors) {
    const k = Math.min(w, h);
    const hues = paletteOf(colors);
    const stacks = [[0.28, 0.5], [0.72, 0.45]];
    stacks.forEach(([sx, sy], si) => {
      const n = 5;
      const spread = 0.5 + 0.5 * Math.sin(time * 0.4 + si * 2);
      for (let i = n - 1; i >= 0; i--) {
        const x = sx * w;
        const y = sy * h + (i - n / 2) * k * (0.03 + spread * 0.05);
        const s = k * 0.18;
        c.beginPath();
        c.moveTo(x, y - s * 0.5); c.lineTo(x + s, y); c.lineTo(x, y + s * 0.5); c.lineTo(x - s, y); c.closePath();
        c.fillStyle = rgba(hues[(i + si * 2) % hues.length], 0.12);
        c.fill();
        c.lineWidth = Math.max(1, k / 700);
        c.strokeStyle = rgba(colors.text, 0.18);
        c.stroke();
      }
    });
  }
}

// ───────────────────────── drawing helpers

/** A rounded rectangle path (added to the current path). */
function roundRect(c, x, y, w, h, r) {
  const q = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  c.beginPath();
  c.moveTo(x + q, y);
  c.arcTo(x + w, y, x + w, y + h, q);
  c.arcTo(x + w, y + h, x, y + h, q);
  c.arcTo(x, y + h, x, y, q);
  c.arcTo(x, y, x + w, y, q);
  c.closePath();
}

/** A star of `points` points centred on x, y. */
function star(c, x, y, outer, inner, points) {
  for (let i = 0; i <= points * 2; i++) {
    const r = i % 2 ? inner : outer;
    const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    c[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  c.closePath();
}

/** A heart about s wide, centred on x, y. */
function heart(c, x, y, s) {
  c.moveTo(x, y + s * 0.75);
  c.bezierCurveTo(x - s * 1.2, y - s * 0.05, x - s * 0.55, y - s * 0.95, x, y - s * 0.3);
  c.bezierCurveTo(x + s * 0.55, y - s * 0.95, x + s * 1.2, y - s * 0.05, x, y + s * 0.75);
  c.closePath();
}

/** An ease that overshoots a little, for things that pop. */
const easeBack = (t) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;

/** Six colours from the theme: its accent and hues turned round the colour wheel from it. */
const paletteCache = new Map();
function paletteOf(colors) {
  const key = `${colors.accent}|${colors.dark}`;
  let list = paletteCache.get(key);
  if (!list) {
    const [r, g, b] = hexToRgb(colors.accent).map((v) => v / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    let hue = 0;
    if (d) hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    hue *= 60;
    const sat = d ? Math.max(0.5, d / (1 - Math.abs(2 * l - 1))) : 0.6;
    list = [0, 50, 140, 200, 260, 320].map((turn) => hslHex((hue + turn + 360) % 360, Math.min(0.85, sat), colors.dark ? 0.62 : 0.52));
    paletteCache.set(key, list);
  }
  return list;
}

function hslHex(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
  return `#${[f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
