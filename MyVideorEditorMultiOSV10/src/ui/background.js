// Moving backgrounds for the start page and (faintly) behind the views. Every one of them is a
// picture of video making — the list is ANIMATIONS in settings: film strips, an editing timeline,
// audio waveforms, clapperboards, bokeh lights, a level meter, film reels, colour bars, a scrubbed
// thumbnail row, a wall of thumbnails, light leaks, a circular spectrum, a film leader countdown,
// a camera aperture, confetti and a mosaic video wall. Titles are drawn as short bars (never
// words), so the pictures read the same in every language; only time codes and the countdown
// digits are text. Colours follow the theme.
// The animation pauses while the window is hidden; `frames` counts drawn frames (tests use it).
import { ANIMATIONS } from '../domain/settings.js';

export const ANIMATION_KINDS = ANIMATIONS;
export { animationIcon } from '../icons.js';

const TAU = Math.PI * 2;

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

/** Smooth value noise in [0, 1) along `x` for channel `a`: continuous, so levels glide instead of jumping. */
function noise(a, x) {
  const i = Math.floor(x);
  const f = x - i;
  const s = f * f * (3 - 2 * f);
  return hash(a, i) * (1 - s) + hash(a, i + 1) * s;
}

const smooth = (x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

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

/** `hex` with its hue turned by `deg` degrees: the clip, light and confetti colours that go with the accent. */
const shiftCache = new Map();
function hueShift(hex, deg) {
  const key = `${hex}|${deg}`;
  let out = shiftCache.get(key);
  if (out) return out;
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let hue = 0;
  let s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    hue = 60 * (max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
  }
  hue = (((hue + deg) % 360) + 360) % 360;
  const C = (1 - Math.abs(2 * l - 1)) * s;
  const X = C * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - C / 2;
  const rgb = hue < 60 ? [C, X, 0] : hue < 120 ? [X, C, 0] : hue < 180 ? [0, C, X] : hue < 240 ? [0, X, C] : hue < 300 ? [X, 0, C] : [C, 0, X];
  out = `#${rgb.map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('')}`;
  shiftCache.set(key, out);
  return out;
}

/** The theme's colours for clips, lights and pieces: the accent, two neighbours of it, the warning red and a gold. */
function palette(colors) {
  const a = colors.accent;
  return [a, colors.accent2 ?? hueShift(a, 48), hueShift(a, -52), colors.danger ?? hueShift(a, 150), '#f2b84b'];
}

/** The backgrounds drift slowly: 30 frames a second look the same as the screen's 60–144 and cost a fraction. */
const FRAME_MS = 1000 / 30;

/**
 * How strongly the current background is drawn: the start page shows it vividly (more opaque
 * colours, bigger pieces — light themes need more than dark ones), the faint layer behind the
 * views as designed. Set for each frame by draw().
 */
let BOOST = 1;
let SIZE = 1;
const rgba = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${Math.min(1, a * BOOST)})`; };
/** A colour `t` (0–1) of the way from `a` to `b`. */
const mix = (a, b, t, alpha) => {
  const p = hexToRgb(a);
  const q = hexToRgb(b);
  return `rgba(${Math.round(p[0] + (q[0] - p[0]) * t)},${Math.round(p[1] + (q[1] - p[1]) * t)},${Math.round(p[2] + (q[2] - p[2]) * t)},${Math.min(1, alpha * BOOST)})`;
};

/** HH:MM:SS:FF for a time in seconds. */
function timecode(seconds, fps = 24) {
  const total = Math.max(0, Math.floor(seconds * fps));
  const s = Math.floor(total / fps);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(total % fps)}`;
}

const MONO = 'ui-monospace, monospace';

// ───────────────────────── drawing helpers

function rr(c, x, y, w, h, r) {
  if (c.roundRect) c.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
  else c.rect(x, y, w, h);
}

/** Short bars standing for a line of text. */
function bar(c, x, y, length, thick) {
  c.fillRect(x, y - thick / 2, Math.max(0, length), thick);
}

/**
 * A video frame's picture, chosen by `n`: a sky fading into the ground, a sun and a hill — simple
 * enough to read as "footage" at thumbnail size and cheap to draw dozens of.
 */
function picture(c, x, y, pw, ph, n, pal, alpha) {
  if (alpha <= 0) return;
  const sky = pal[Math.floor(hash(n, 1) * pal.length)];
  const land = pal[Math.floor(hash(n, 2) * pal.length)];
  const g = c.createLinearGradient(x, y, x, y + ph);
  g.addColorStop(0, rgba(sky, 0.2 * alpha));
  g.addColorStop(1, rgba(land, 0.07 * alpha));
  c.fillStyle = g;
  c.fillRect(x, y, pw, ph);
  c.fillStyle = rgba(pal[Math.floor(hash(n, 3) * pal.length)], 0.3 * alpha);
  c.beginPath();
  c.arc(x + pw * (0.2 + 0.6 * hash(n, 4)), y + ph * (0.26 + 0.18 * hash(n, 5)), ph * (0.07 + 0.08 * hash(n, 6)), 0, TAU);
  c.fill();
  // The hill: a curve of a few straight pieces, so the shape stays convex and fills fast.
  c.fillStyle = rgba(land, 0.26 * alpha);
  c.beginPath();
  c.moveTo(x, y + ph);
  const y0 = y + ph * (0.6 + 0.2 * hash(n, 7));
  const qx = x + pw * hash(n, 8);
  const qy = y + ph * (0.3 + 0.3 * hash(n, 9));
  const y1 = y + ph * (0.55 + 0.3 * hash(n, 10));
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    const k = 1 - t;
    c.lineTo(k * k * x + 2 * k * t * qx + t * t * (x + pw), k * k * y0 + 2 * k * t * qy + t * t * y1);
  }
  c.lineTo(x + pw, y + ph);
  c.closePath();
  c.fill();
}

/** A striped clapper stick: diagonal stripes clipped to the stick. */
function stick(c, x, y, len, s, colors, hue) {
  c.fillStyle = rgba(colors.text, 0.08);
  c.strokeStyle = rgba(hue, 0.5);
  c.beginPath();
  c.rect(x, y, len, s);
  c.fill();
  c.stroke();
  c.save();
  c.clip();
  c.fillStyle = rgba(colors.text, 0.32);
  c.beginPath();
  for (let sx = x - s; sx < x + len; sx += s * 1.6) {
    c.moveTo(sx, y + s); c.lineTo(sx + s * 0.8, y + s); c.lineTo(sx + s * 1.4, y); c.lineTo(sx + s * 0.6, y); c.closePath();
  }
  c.fill();
  c.restore();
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
  return { list };
}

// Faint scan lines for the colour bars: a tiny pattern tile, made once per background colour and size.
const scanCache = new Map();
function scanPattern(c, bg, step) {
  const key = `${bg}|${step}`;
  if (!scanCache.has(key)) {
    const tile = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, step) : Object.assign(document.createElement('canvas'), { width: 1, height: step });
    const t = tile.getContext('2d');
    const [r, g, b] = hexToRgb(bg);
    t.fillStyle = `rgba(${r},${g},${b},0.35)`;
    t.fillRect(0, 0, 1, Math.max(1, Math.floor(step / 3)));
    scanCache.set(key, c.createPattern(tile, 'repeat'));
  }
  return scanCache.get(key);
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
    const count = { bokeh: 56, confetti: 130 }[this.kind] ?? 0;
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
    // Full-screen colour (bars, leaks, the wall) needs less help than lines and small pieces.
    const kindBoost = { colorbars: 0.7, lightleak: 0.75, mosaic: 0.8, bokeh: 0.85 }[this.kind] ?? 1;
    BOOST = this.vivid ? (colors.dark ? 2.3 : 2.9) * kindBoost : 1;
    SIZE = this.vivid ? 1.6 : 1;
    this.frames += 1;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.setLineDash([]);
    c.lineDashOffset = 0;
    c.lineCap = 'butt';
    c.lineJoin = 'round';
    c.textAlign = 'start';
    c.textBaseline = 'alphabetic';
    c.fillStyle = colors.bg;
    c.fillRect(0, 0, w, h);
    // From the prototype: `frames` is also the drawn-frame counter on the instance.
    const fn = AnimatedBackground.prototype[this.kind];
    if (fn) fn.call(this, c, w, h, this.time, colors, Math.max(w, h) / 1600);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.setLineDash([]);
  }

  /** Line width for the current size. */
  lw(w) { return Math.max(1, w / 1400) * SIZE; }

  // ───────────────────────── film

  /** Film strips drifting along a slant: sprocket holes down both edges, a picture in every frame. */
  filmstrip(c, w, h, time, colors, u) {
    const pal = palette(colors);
    const angle = -0.3;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const half = Math.hypot(w, h) / 2 + 60 * u;
    const H = 150 * u * (this.vivid ? 1.1 : 1);
    const spacing = H * 2.3;
    const ih = H * 0.66;
    const fw = ih * 1.5;
    const pitch = fw + 12 * u;
    const hole = H * 0.075;
    const holeW = hole * 1.35;
    const holePitch = hole * 2.6;
    const n = Math.ceil(half / spacing) + 1;
    c.setTransform(cos, sin, -sin, cos, w / 2, h / 2);
    const edge = this.lw(w);
    for (let k = -n; k <= n; k++) {
      const off = k * spacing + (hash(k, 3) - 0.5) * H * 0.5;
      if (Math.abs(off) > half + H) continue;
      const dir = k % 2 ? 1 : -1;
      const shift = time * dir * (16 + hash(k, 1) * 12) * u;
      const top = off - H / 2;
      c.fillStyle = rgba(colors.text, colors.dark ? 0.06 : 0.07);
      c.fillRect(-half, top, half * 2, H);
      const first = Math.floor((-half - shift) / pitch) - 1;
      const last = Math.floor((half - shift) / pitch) + 1;
      for (let j = first; j <= last; j++) picture(c, j * pitch + shift, off - ih / 2, fw, ih, k * 997 + j, pal, 1);
      // Sprocket holes: punched through, so they show the background. (Separate rectangles and
      // filled edges: in the turned strip they rasterise far faster than one long path or strokes.)
      c.fillStyle = colors.bg;
      const hs = ((shift % holePitch) + holePitch) % holePitch;
      for (let x = -half - holePitch + hs; x < half; x += holePitch) {
        c.fillRect(x, top + H * 0.07, holeW, hole);
        c.fillRect(x, top + H * 0.93 - hole, holeW, hole);
      }
      c.fillStyle = rgba(colors.accent, 0.3);
      c.fillRect(-half, top - edge / 2, half * 2, edge);
      c.fillRect(-half, top + H - edge / 2, half * 2, edge);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** An editing timeline: video and audio tracks of clips sliding left under a ruler, a playhead crossing them. */
  timeline(c, w, h, time, colors, u) {
    const pal = palette(colors);
    const lw = this.lw(w);
    const head = 130 * u;
    const ruler = 46 * u;
    const rowH = 62 * u;
    const gap = 10 * u;
    const rows = Math.max(3, Math.floor((h - ruler - gap) / (rowH + gap)));
    const video = Math.ceil(rows * 0.55);
    const sec = 60 * u;
    const off = time * 22 * u;
    const span = 340 * u;
    const rowY = (r) => ruler + gap + r * (rowH + gap);
    const playX = head + ((time * 0.04) % 1) * (w - head);
    c.lineWidth = lw;
    c.fillStyle = rgba(colors.accent, 0.08);
    c.fillRect(0, 0, w, ruler);
    for (let r = 0; r < rows; r++) {
      c.fillStyle = rgba(colors.text, r % 2 ? 0.025 : 0.04);
      c.fillRect(head, rowY(r), w - head, rowH);
    }
    c.save();
    c.beginPath();
    c.rect(head, 0, w - head, h);
    c.clip();
    // The ruler: quarter-second ticks, a time code every two seconds.
    const step = sec / 4;
    c.strokeStyle = rgba(colors.text, 0.28);
    c.beginPath();
    for (let k = Math.floor(off / step); k <= Math.floor((off + w) / step) + 1; k++) {
      const x = head + k * step - off;
      c.moveTo(x, ruler); c.lineTo(x, ruler - (k % 4 === 0 ? 16 : 7) * u);
    }
    c.stroke();
    c.fillStyle = rgba(colors.text, 0.38);
    c.font = `${Math.round(12 * u * Math.min(SIZE, 1.3))}px ${MONO}`;
    c.textBaseline = 'top';
    for (let k = Math.floor(off / (sec * 2)); k <= Math.floor((off + w) / (sec * 2)) + 1; k++) {
      c.fillText(timecode(k * 2), head + k * sec * 2 - off + 4 * u, 6 * u);
    }
    c.textBaseline = 'alphabetic';
    for (let r = 0; r < rows; r++) {
      const y = rowY(r);
      const audio = r >= video;
      for (let k = Math.floor(off / span) - 1; k <= Math.floor((off + w) / span) + 1; k++) {
        if (hash(r, k, 1) < 0.14) continue;
        const x = head + k * span + hash(r, k, 2) * span * 0.2 - off;
        const len = span * (0.45 + hash(r, k, 3) * 0.33);
        if (x > w || x + len < head) continue;
        const hue = audio ? pal[1] : [pal[0], pal[2], pal[3], pal[4]][Math.floor(hash(r, k, 4) * 4)];
        const on = playX >= x && playX <= x + len;
        c.fillStyle = rgba(hue, on ? 0.26 : 0.14);
        c.strokeStyle = rgba(hue, on ? 0.7 : 0.5);
        c.beginPath(); rr(c, x, y, len, rowH, 6 * u); c.fill(); c.stroke();
        c.fillStyle = rgba(colors.text, 0.4);
        bar(c, x + 10 * u, y + 11 * u, Math.min(len * 0.5, 90 * u), 4 * u);
        if (!audio) {
          // Thumbnails along the clip: a hill in each, split by thin lines.
          const tw = (rowH - 22 * u) * 1.7;
          const ty = y + 20 * u;
          const tb = y + rowH - 4 * u;
          c.fillStyle = rgba(hue, 0.2);
          c.strokeStyle = rgba(hue, 0.28);
          const hills = new Path2D();
          c.beginPath();
          for (let tx = x + 4 * u, i = 0; tx < x + len - 8 * u; tx += tw, i++) {
            const te = Math.min(tx + tw - 3 * u, x + len - 4 * u);
            if (i) { c.moveTo(tx - 1.5 * u, ty); c.lineTo(tx - 1.5 * u, tb); }
            hills.moveTo(tx, tb);
            hills.quadraticCurveTo(tx + (te - tx) * (0.3 + 0.4 * hash(r, k, i)), ty, te, tb - (tb - ty) * 0.3);
            hills.lineTo(te, tb);
            hills.closePath();
          }
          c.stroke();
          c.fill(hills);
        } else {
          // The clip's waveform, fixed to the clip as it slides.
          const mid = y + rowH * 0.6;
          const amp = rowH * 0.3;
          const ws = 5 * u;
          c.strokeStyle = rgba(hue, 0.55);
          c.beginPath();
          for (let i = Math.ceil((x + off + 6 * u) / ws); i * ws - off < x + len - 6 * u; i++) {
            const px = i * ws - off;
            if (px < head - ws || px > w + ws) continue;
            const a = amp * (0.12 + 0.88 * noise(r * 13 + 5, i * 0.08) * (0.55 + 0.45 * hash(i, r)));
            c.moveTo(px, mid - a); c.lineTo(px, mid + a);
          }
          c.stroke();
        }
      }
    }
    c.restore();
    // Track headers.
    for (let r = 0; r < rows; r++) {
      const y = rowY(r);
      const audio = r >= video;
      c.fillStyle = rgba(colors.accent, 0.07);
      c.strokeStyle = rgba(colors.accent, 0.3);
      c.beginPath(); rr(c, 8 * u, y, head - 18 * u, rowH, 6 * u); c.fill(); c.stroke();
      const ix = 22 * u;
      const iy = y + rowH / 2;
      c.fillStyle = rgba(colors.text, 0.35);
      c.beginPath();
      if (audio) { // a speaker
        c.moveTo(ix, iy - 4 * u); c.lineTo(ix + 5 * u, iy - 4 * u); c.lineTo(ix + 11 * u, iy - 9 * u);
        c.lineTo(ix + 11 * u, iy + 9 * u); c.lineTo(ix + 5 * u, iy + 4 * u); c.lineTo(ix, iy + 4 * u);
      } else { // a camera
        c.rect(ix, iy - 6 * u, 13 * u, 12 * u);
        c.moveTo(ix + 14 * u, iy); c.lineTo(ix + 20 * u, iy - 5 * u); c.lineTo(ix + 20 * u, iy + 5 * u);
      }
      c.closePath();
      c.fill();
      bar(c, ix + 30 * u, iy, head - 72 * u, 4 * u);
    }
    // The playhead.
    const red = colors.danger ?? colors.accent;
    c.strokeStyle = rgba(red, 0.7);
    c.lineWidth = lw * 1.6;
    c.beginPath(); c.moveTo(playX, ruler * 0.4); c.lineTo(playX, h); c.stroke();
    c.fillStyle = rgba(red, 0.75);
    c.beginPath();
    c.moveTo(playX - 8 * u, ruler * 0.2); c.lineTo(playX + 8 * u, ruler * 0.2); c.lineTo(playX + 8 * u, ruler * 0.55);
    c.lineTo(playX, ruler * 0.8); c.lineTo(playX - 8 * u, ruler * 0.55); c.closePath();
    c.fill();
  }

  /** Audio waveforms flowing left: two filled envelopes with their signal inside, and a row of peak bars. */
  waveform(c, w, h, time, colors, u) {
    const pal = palette(colors);
    const lw = this.lw(w);
    const step = 6 * u;
    const bands = [[0.25, 0.11, pal[0], 1], [0.52, 0.16, pal[1], 2], [0.8, 0.09, pal[2], 3]];
    const n = Math.ceil(w / step) + 1;
    const env = new Float32Array(n);
    for (const [fy, fa, hue, b] of bands) {
      const cy = h * fy;
      const amp = h * fa;
      const flow = time * (36 + b * 8) * u;
      const level = (x) => { const X = (x + flow) / u; return 0.1 + 0.9 * noise(b, X / 150) * (0.5 + 0.5 * noise(b + 10, X / 36)); };
      c.fillStyle = rgba(colors.text, 0.12);
      c.fillRect(0, cy - lw / 2, w, lw);
      if (b === 3) {
        const bw = 9 * u;
        const shift = flow % bw;
        c.fillStyle = rgba(hue, 0.4);
        for (let x = -shift; x < w; x += bw) { const a = level(x) * amp; c.fillRect(x, cy - a, bw * 0.55, a * 2); }
        continue;
      }
      for (let i = 0; i < n; i++) env[i] = level(i * step) * amp;
      // The envelope is filled only: thick strokes of long polylines are what costs most here.
      c.fillStyle = rgba(hue, 0.14);
      c.beginPath();
      c.moveTo(0, cy - env[0]);
      for (let i = 1; i < n; i++) c.lineTo(i * step, cy - env[i]);
      for (let i = n - 1; i >= 0; i--) c.lineTo(i * step, cy + env[i]);
      c.closePath();
      c.fill();
      c.strokeStyle = rgba(hue, 0.6);
      c.lineWidth = 1; // a hairline takes the fast path: wider strokes of this long line cost several times more
      c.beginPath();
      for (let i = 0; i < n; i++) {
        const X = (i * step + flow) / u;
        const y = cy + Math.sin(X / 9) * env[i] * (0.55 + 0.35 * Math.sin(X / 41 + b));
        if (i) c.lineTo(i * step, y); else c.moveTo(0, y);
      }
      c.stroke();
    }
  }

  /** Clapperboards drifting by, each now and then lifting its stick and clapping it shut. */
  clapper(c, w, h, time, colors, u) {
    const pal = palette(colors);
    const lw = this.lw(w);
    const { list } = drift(w, h, time, { cw: 400 * u, ch: 330 * u, vx: 10 * u, vy: -5 * u });
    for (const cell of list) {
      if (cell.r < 0.3) continue;
      const { gx, gy } = cell;
      const bw = (170 + hash(gx, gy, 5) * 50) * u;
      const bh = bw * 0.74;
      const s = bh * 0.15;
      const tilt = (hash(gx, gy, 6) - 0.5) * 0.5 + Math.sin(time * 0.3 + cell.r * 6) * 0.04;
      const hue = hash(gx, gy, 7) > 0.7 ? pal[1] : pal[0];
      // Lift slowly, hold, clap shut quickly.
      const P = 5 + hash(gx, gy, 8) * 4;
      const p = ((time + cell.r * P) % P) / P;
      const A = 0.45;
      const open = p < 0.5 ? A * smooth(p / 0.5) : p < 0.84 ? A : p < 0.88 ? A * (1 - ((p - 0.84) / 0.04) ** 2) : 0;
      const cs = Math.cos(tilt);
      const sn = Math.sin(tilt);
      c.setTransform(cs, sn, -sn, cs, cell.x, cell.y);
      c.lineWidth = lw;
      const x0 = -bw / 2;
      const y0 = -bh / 2 + 2 * s;
      const bodyH = bh - 2 * s;
      c.fillStyle = rgba(hue, 0.1);
      c.strokeStyle = rgba(hue, 0.5);
      c.beginPath(); rr(c, x0, y0, bw, bodyH, 5 * u); c.fill(); c.stroke();
      c.strokeStyle = rgba(hue, 0.3);
      c.beginPath();
      c.moveTo(x0, y0 + bodyH * 0.36); c.lineTo(x0 + bw, y0 + bodyH * 0.36);
      c.moveTo(x0, y0 + bodyH * 0.68); c.lineTo(x0 + bw, y0 + bodyH * 0.68);
      c.moveTo(x0 + bw / 3, y0 + bodyH * 0.36); c.lineTo(x0 + bw / 3, y0 + bodyH * 0.68);
      c.moveTo(x0 + (bw * 2) / 3, y0 + bodyH * 0.36); c.lineTo(x0 + (bw * 2) / 3, y0 + bodyH * 0.68);
      c.stroke();
      c.fillStyle = rgba(colors.text, 0.42);
      bar(c, x0 + bw * 0.1, y0 + bodyH * 0.18, bw * (0.35 + hash(gx, gy, 9) * 0.3), 5 * u);
      c.fillStyle = rgba(colors.text, 0.26);
      for (let i = 0; i < 3; i++) bar(c, x0 + bw * (0.07 + i / 3), y0 + bodyH * 0.52, bw * 0.18, 4 * u);
      bar(c, x0 + bw * 0.08, y0 + bodyH * 0.84, bw * (0.25 + hash(gx, gy, 10) * 0.4), 4 * u);
      stick(c, x0, y0 - s, bw, s, colors, hue);
      c.translate(x0, y0 - s);
      c.rotate(-open);
      stick(c, 0, -s, bw, s, colors, hue);
      c.rotate(open);
      c.fillStyle = rgba(hue, 0.6);
      c.beginPath(); c.arc(0, 0, s * 0.22, 0, TAU); c.fill();
      // The clap: a few short strokes at the tip.
      if (p > 0.875 && p < 0.96) {
        const q = (p - 0.875) / 0.085;
        c.strokeStyle = rgba(colors.text, 0.45 * (1 - q));
        c.beginPath();
        for (let i = -1; i <= 1; i++) {
          const a = -0.5 + i * 0.45;
          c.moveTo(bw + s * (0.5 + q) * Math.cos(a), s * (0.5 + q) * Math.sin(a) * 1.6 - s * 0.2);
          c.lineTo(bw + s * (1.2 + q) * Math.cos(a), s * (1.2 + q) * Math.sin(a) * 1.6 - s * 0.2);
        }
        c.stroke();
      }
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Out-of-focus lights drifting up: discs with a brighter rim, a few soft glows and a few hexagons. */
  bokeh(c, w, h, time, colors, u) {
    const pal = palette(colors);
    // The text colour is a soft white light on dark themes; on light ones it would be a grey blot.
    const hues = [pal[0], pal[1], pal[2], pal[4], colors.dark ? colors.text : pal[3]];
    c.globalCompositeOperation = colors.dark ? 'lighter' : 'source-over';
    for (const p of this.items) {
      const r = (16 + p.s * p.s * 95) * u * (this.vivid ? 1.15 : 1);
      const y = (((((p.y - time * (0.006 + p.v * 0.012)) % 1.3) + 1.3) % 1.3) - 0.15) * h;
      const x = (p.x * 1.1 - 0.05) * w + Math.sin(time * 0.12 + p.h * 9) * 40 * u;
      const hue = hues[Math.floor(p.h * hues.length)];
      const twinkle = 0.65 + 0.35 * Math.sin(time * (0.3 + p.v * 0.5) + p.h * 20);
      const a = (0.05 + 0.09 * p.z) * twinkle;
      if (p.z < 0.3) {
        const g = c.createRadialGradient(x, y, 0, x, y, r * 1.6);
        g.addColorStop(0, rgba(hue, a * 1.6));
        g.addColorStop(1, rgba(hue, 0));
        c.fillStyle = g;
        c.beginPath(); c.arc(x, y, r * 1.6, 0, TAU); c.fill();
        continue;
      }
      c.fillStyle = rgba(hue, a);
      c.strokeStyle = rgba(hue, a * 1.8);
      c.lineWidth = Math.max(1, r * 0.06);
      c.beginPath();
      if (p.z > 0.86) {
        const turn = p.h * 3;
        for (let i = 0; i < 6; i++) c[i ? 'lineTo' : 'moveTo'](x + Math.cos(turn + (i * TAU) / 6) * r, y + Math.sin(turn + (i * TAU) / 6) * r);
        c.closePath();
      } else c.arc(x, y, r, 0, TAU);
      c.fill();
      c.stroke();
    }
    c.globalCompositeOperation = 'source-over';
  }

  /** A level meter: rows of lit segments bouncing with the music, peak markers falling back slowly. */
  equalizer(c, w, h, time, colors, u) {
    const pal = palette(colors);
    const N = Math.max(20, Math.round(w / (64 * u)));
    const slot = w / N;
    const bw = slot * 0.64;
    const seg = 13 * u;
    const gap = 5 * u;
    const base = h * 0.84;
    const maxSeg = Math.max(8, Math.floor((base - h * 0.1) / (seg + gap)));
    const level = (i, t) => {
      const f = i / (N - 1);
      const beat = (1 - ((t * 0.9) % 1)) ** 3;
      const shape = 0.85 - 0.45 * f + 0.12 * Math.sin(f * 9 + 1);
      return Math.max(0.04, Math.min(1, shape * (0.25 + 0.5 * noise(i + 1, t * 1.3) + 0.2 * noise(300 + Math.floor(i / 3), t * 0.7) + 0.28 * beat * (1 - f * 0.7))));
    };
    const unlit = new Path2D();
    const low = new Path2D();
    const mid = new Path2D();
    const high = new Path2D();
    const glow = new Path2D();
    const peaks = new Path2D();
    for (let i = 0; i < N; i++) {
      const x = i * slot + (slot - bw) / 2;
      const lit = Math.round(level(i, time) * maxSeg);
      let peak = 0;
      for (let k = 0; k <= 12; k++) { const d = k * 0.1; peak = Math.max(peak, level(i, time - d) - 0.8 * d * d); }
      const pk = Math.max(lit, Math.round(peak * maxSeg));
      for (let s = 0; s < maxSeg; s++) {
        const y = base - (s + 1) * (seg + gap) + gap;
        const f = s / maxSeg;
        (s >= lit ? unlit : f < 0.6 ? low : f < 0.85 ? mid : high).rect(x, y, bw, seg);
      }
      for (let s = 0; s < Math.min(lit, 6); s++) glow.rect(x, base + gap + s * (seg + gap), bw, seg * (1 - s / 7));
      if (pk > lit) peaks.rect(x, base - (pk + 1) * (seg + gap) + gap, bw, seg * 0.45);
    }
    c.fillStyle = rgba(colors.text, 0.035); c.fill(unlit);
    c.fillStyle = rgba(pal[0], 0.32); c.fill(low);
    c.fillStyle = rgba(pal[4], 0.34); c.fill(mid);
    c.fillStyle = rgba(pal[3], 0.38); c.fill(high);
    c.fillStyle = rgba(pal[0], 0.07); c.fill(glow);
    c.fillStyle = rgba(colors.text, 0.5); c.fill(peaks);
    c.strokeStyle = rgba(colors.text, 0.18);
    c.lineWidth = this.lw(w);
    c.beginPath(); c.moveTo(0, base + gap / 2); c.lineTo(w, base + gap / 2); c.stroke();
  }

  /** Two film reels turning, film winding from one to the other over a pair of rollers. */
  reels(c, w, h, time, colors, u) {
    const pal = palette(colors);
    const lw = this.lw(w);
    const R = Math.min(w * 0.19, h * 0.3);
    const cy = h * 0.4;
    const lx = w / 2 - R * 1.2;
    const rx = w / 2 + R * 1.2;
    // The film moves from reel to reel and back over two minutes; the wound area stays constant.
    const inner = R * 0.3;
    const outer = R * 0.86;
    const share = 0.5 + 0.5 * Math.cos((time * TAU) / 120);
    const fL = Math.sqrt(inner * inner + (outer * outer - inner * inner) * share);
    const fR = Math.sqrt(inner * inner + (outer * outer - inner * inner) * (1 - share));
    const reel = (x, y, rad, ang, film, hue, alpha) => {
      c.lineWidth = lw * 1.4;
      c.fillStyle = rgba(hue, 0.06 * alpha);
      c.strokeStyle = rgba(hue, 0.5 * alpha);
      c.beginPath(); c.arc(x, y, rad, 0, TAU); c.fill(); c.stroke();
      c.fillStyle = rgba(colors.text, 0.1 * alpha);
      c.beginPath(); c.arc(x, y, film, 0, TAU); c.arc(x, y, rad * 0.2, 0, TAU, true); c.fill();
      c.lineWidth = lw;
      c.strokeStyle = rgba(colors.text, 0.08 * alpha);
      c.beginPath();
      for (let k = 1; k <= 3; k++) { const rr2 = rad * 0.2 + (film - rad * 0.2) * (k / 4); c.moveTo(x + rr2, y); c.arc(x, y, rr2, 0, TAU); }
      c.stroke();
      // Three cut-outs in the flange: they show the turning.
      c.lineWidth = lw * 1.2;
      c.fillStyle = rgba(hue, 0.08 * alpha);
      c.strokeStyle = rgba(hue, 0.45 * alpha);
      c.beginPath();
      for (let k = 0; k < 3; k++) {
        const a0 = ang + (k * TAU) / 3;
        const a1 = a0 + (TAU / 3) * 0.62;
        c.moveTo(x + Math.cos(a0) * rad * 0.8, y + Math.sin(a0) * rad * 0.8);
        c.arc(x, y, rad * 0.8, a0, a1);
        c.arc(x, y, rad * 0.32, a1, a0, true);
        c.closePath();
      }
      c.fill();
      c.stroke();
      c.fillStyle = rgba(hue, 0.28 * alpha);
      c.beginPath(); c.arc(x, y, rad * 0.13, 0, TAU); c.fill();
      c.fillStyle = colors.bg;
      c.beginPath(); c.arc(x, y, rad * 0.05, 0, TAU); c.fill();
    };
    // Faint reels in two corners.
    reel(w * 0.02, h * 0.1, R * 0.75, -time * 0.12, R * 0.55, pal[2], 0.5);
    reel(w * 0.98, h * 0.92, R * 0.85, time * 0.1, R * 0.4, pal[1], 0.5);
    // The film path: off the left reel, over two rollers past the gate, onto the right reel.
    const ry = h * 0.86;
    const roll = 16 * u;
    const r1 = [w / 2 - R * 0.75, ry];
    const r2 = [w / 2 + R * 0.75, ry];
    const tangent = (x, y, f, tx, ty, right) => {
      const d = Math.hypot(tx - x, ty - y);
      const base = Math.atan2(ty - y, tx - x);
      const k = Math.acos(Math.min(1, f / d));
      const a = [base + k, base - k];
      const pts = a.map((t) => [x + Math.cos(t) * f, y + Math.sin(t) * f]);
      return right ? (pts[0][0] > pts[1][0] ? pts[0] : pts[1]) : (pts[0][0] < pts[1][0] ? pts[0] : pts[1]);
    };
    const tL = tangent(lx, cy, fL, r1[0] - roll, r1[1] - roll, false);
    const tR = tangent(rx, cy, fR, r2[0] + roll, r2[1] - roll, true);
    const path = [tL, [r1[0] - roll, r1[1] - roll], [r1[0], r1[1] - roll], [r2[0], r2[1] - roll], [r2[0] + roll, r2[1] - roll], tR];
    const tapeW = 12 * u * SIZE;
    c.lineJoin = 'round';
    c.lineWidth = tapeW;
    c.strokeStyle = rgba(colors.text, 0.12);
    c.beginPath(); path.forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo'](x, y)); c.stroke();
    c.lineWidth = tapeW * 0.3;
    c.setLineDash([3 * u * SIZE, 5 * u * SIZE]);
    c.lineDashOffset = -time * 40 * u;
    c.strokeStyle = colors.bg;
    c.stroke();
    c.setLineDash([]);
    c.lineDashOffset = 0;
    for (const [x, y] of [r1, r2]) {
      c.lineWidth = lw * 1.4;
      c.fillStyle = rgba(colors.accent, 0.12);
      c.strokeStyle = rgba(colors.accent, 0.5);
      c.beginPath(); c.arc(x, y, roll * 0.85, 0, TAU); c.fill(); c.stroke();
    }
    // The gate between the rollers, with a little light coming through.
    const gx = w / 2;
    const gy = ry - roll;
    c.fillStyle = rgba(pal[4], 0.16);
    c.strokeStyle = rgba(colors.accent, 0.45);
    c.beginPath(); rr(c, gx - 30 * u, gy - 22 * u, 60 * u, 44 * u, 6 * u); c.fill(); c.stroke();
    reel(lx, cy, R, time * 0.3, fL, pal[0], 1);
    reel(rx, cy, R, time * 0.3 + 1, fR, pal[0], 1);
  }

  /** Colour bars: the test pattern, faint, with scan lines and a slow bright band rolling down. */
  colorbars(c, w, h, time, colors, u) {
    const top = ['#c0c0c0', '#c0c000', '#00c0c0', '#00c000', '#c000c0', '#c00000', '#0000c0'];
    const middle = ['#0000c0', null, '#c000c0', null, '#00c0c0', null, '#c0c0c0'];
    const bw = w / 7;
    const h1 = h * 0.66;
    const h2 = h * 0.075;
    const a = 0.16;
    top.forEach((col, i) => { c.fillStyle = rgba(col, a); c.fillRect(Math.floor(i * bw), 0, Math.ceil(bw) + 1, h1); });
    middle.forEach((col, i) => { if (col) { c.fillStyle = rgba(col, a * 0.85); c.fillRect(Math.floor(i * bw), h1, Math.ceil(bw) + 1, h2); } });
    const bottom = [['#00214c', 1.25], ['#ffffff', 1.25], ['#32006a', 1.25], [null, 1.25], [colors.text, 0.33, 0.25], [null, 0.33], [colors.text, 0.34, 0.6], [null, 1]];
    let x = 0;
    for (const [col, span, k = 1] of bottom) {
      if (col) { c.fillStyle = rgba(col, a * k); c.fillRect(Math.floor(x), h1 + h2, Math.ceil(span * bw) + 1, h - h1 - h2); }
      x += span * bw;
    }
    // The test circle and cross.
    const m = Math.min(w, h);
    c.lineWidth = this.lw(w) * 1.3;
    c.strokeStyle = rgba(colors.text, 0.16);
    c.beginPath();
    c.arc(w / 2, h / 2, m * 0.36, 0, TAU);
    c.moveTo(w / 2, h / 2 - m * 0.42); c.lineTo(w / 2, h / 2 + m * 0.42);
    c.moveTo(w / 2 - m * 0.42, h / 2); c.lineTo(w / 2 + m * 0.42, h / 2);
    c.stroke();
    // A bright band rolling down, a thin line at its foot.
    const y = (((time * 0.07) % 1.25) - 0.12) * h;
    const band = h * 0.12;
    const g = c.createLinearGradient(0, y - band, 0, y);
    g.addColorStop(0, rgba(colors.text, 0));
    g.addColorStop(1, rgba(colors.text, 0.09));
    c.fillStyle = g;
    c.fillRect(0, y - band, w, band);
    c.fillStyle = rgba(colors.text, 0.14);
    c.fillRect(0, y, w, Math.max(1, 2 * u));
    c.fillStyle = scanPattern(c, colors.bg, Math.max(3, Math.round(3 * u)));
    c.fillRect(0, 0, w, h);
  }

  /** Scrubbing: a preview frame above a thumbnail row, the playhead dragged back and forth, the time code following. */
  scrub(c, w, h, time, colors, u) {
    const pal = palette(colors);
    const lw = this.lw(w);
    const red = colors.danger ?? colors.accent;
    const th = 92 * u;
    const tw = (th * 16) / 9;
    const gap = 6 * u;
    const pitch = tw + gap;
    const rowY = h * 0.7;
    const off = time * 6 * u + 40 * pitch;
    // The hand on the scrubber: a sum of slow swings, so it speeds up, slows and turns back.
    const s = Math.sin(time * 0.29) * 0.6 + Math.sin(time * 0.71 + 1.3) * 0.3 + Math.sin(time * 1.37 + 0.4) * 0.1;
    const px = w * (0.5 + 0.4 * s);
    const pos = (px + off) / pitch;
    const cur = Math.floor(pos);
    // The preview.
    const pw = Math.min(w * 0.44, ((h * 0.46) * 16) / 9);
    const ph = (pw * 9) / 16;
    const vx = (w - pw) / 2;
    const vy = h * 0.34 - ph / 2;
    c.fillStyle = rgba(colors.text, 0.05);
    c.fillRect(vx, vy, pw, ph);
    picture(c, vx, vy, pw, ph, cur, pal, 0.85);
    c.lineWidth = lw * 1.4;
    c.strokeStyle = rgba(colors.accent, 0.45);
    c.strokeRect(vx, vy, pw, ph);
    // Safe-area corners.
    c.strokeStyle = rgba(colors.text, 0.25);
    c.lineWidth = lw;
    c.beginPath();
    const cm = 22 * u;
    for (const [fx, fy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const cx = vx + pw * (0.05 + 0.9 * fx);
      const cy = vy + ph * (0.05 + 0.9 * fy);
      const dx = fx ? -cm : cm;
      const dy = fy ? -cm : cm;
      c.moveTo(cx + dx, cy); c.lineTo(cx, cy); c.lineTo(cx, cy + dy);
    }
    c.stroke();
    // Time code and transport under it.
    const ty = vy + ph + 18 * u;
    const fs = Math.round(28 * u * Math.min(SIZE, 1.3));
    c.font = `${fs}px ${MONO}`;
    c.textAlign = 'center';
    c.textBaseline = 'top';
    c.fillStyle = rgba(colors.text, 0.45);
    c.fillText(timecode(pos * 2), w / 2, ty);
    const icon = (cx, dir, double) => {
      const z = fs * 0.36;
      const cyy = ty + fs * 0.5;
      c.beginPath();
      for (let k = 0; k < (double ? 2 : 1); k++) {
        const ox = cx + dir * k * z * 0.9;
        c.moveTo(ox - dir * z * 0.5, cyy - z * 0.6); c.lineTo(ox + dir * z * 0.5, cyy); c.lineTo(ox - dir * z * 0.5, cyy + z * 0.6); c.closePath();
      }
      c.fill();
    };
    c.fillStyle = rgba(colors.text, 0.3);
    const tcw = fs * 7;
    icon(w / 2 - tcw * 0.5 - fs * 1.4, -1, true);
    icon(w / 2 + tcw * 0.5 + fs * 1.2, 1, true);
    c.textAlign = 'start';
    c.textBaseline = 'alphabetic';
    // The thumbnail row with its ruler.
    const first = Math.floor(off / pitch) - 1;
    const last = Math.floor((off + w) / pitch) + 1;
    c.strokeStyle = rgba(colors.text, 0.22);
    c.beginPath();
    for (let k = first * 4; k <= last * 4; k++) {
      const x = (k * pitch) / 4 - off;
      c.moveTo(x, rowY - 8 * u); c.lineTo(x, rowY - (k % 4 ? 14 : 22) * u);
    }
    c.stroke();
    for (let j = first; j <= last; j++) {
      const x = j * pitch - off;
      c.fillStyle = rgba(colors.text, 0.04);
      c.fillRect(x, rowY, tw, th);
      picture(c, x, rowY, tw, th, j, pal, j === cur ? 1.3 : 0.8);
    }
    c.strokeStyle = rgba(colors.text, 0.15);
    c.beginPath();
    for (let j = first; j <= last; j++) c.rect(j * pitch - off, rowY, tw, th);
    c.stroke();
    c.strokeStyle = rgba(colors.accent, 0.75);
    c.lineWidth = lw * 2;
    c.strokeRect(cur * pitch - off, rowY, tw, th);
    // Its sound under it.
    const ay = rowY + th + 34 * u;
    const ws = 5 * u;
    c.lineWidth = lw;
    c.strokeStyle = rgba(pal[1], 0.45);
    c.beginPath();
    for (let i = Math.floor(off / ws); i * ws - off < w; i++) {
      const x = i * ws - off;
      const a = 16 * u * (0.1 + 0.9 * noise(7, i * 0.07) * (0.5 + 0.5 * hash(i, 3)));
      c.moveTo(x, ay - a); c.lineTo(x, ay + a);
    }
    c.stroke();
    // The playhead.
    c.strokeStyle = rgba(red, 0.75);
    c.lineWidth = lw * 1.6;
    c.beginPath(); c.moveTo(px, rowY - 30 * u); c.lineTo(px, ay + 22 * u); c.stroke();
    c.fillStyle = rgba(red, 0.75);
    c.beginPath(); c.moveTo(px - 9 * u, rowY - 44 * u); c.lineTo(px + 9 * u, rowY - 44 * u); c.lineTo(px + 9 * u, rowY - 36 * u); c.lineTo(px, rowY - 28 * u); c.lineTo(px - 9 * u, rowY - 36 * u); c.closePath(); c.fill();
  }

  /** A wall of video thumbnails, each fading out and in with new footage; one is selected at a time. */
  frames(c, w, h, time, colors, u) {
    const pal = palette(colors);
    const lw = this.lw(w);
    const gap = 18 * u;
    const tw = 210 * u;
    const th = (tw * 9) / 16;
    const pw = tw + gap;
    const ph = th + gap + 20 * u;
    const cols = Math.ceil(w / pw) + 1;
    const x0 = (w - cols * pw + gap) / 2;
    const offY = time * 5 * u;
    const sel = Math.floor(time / 2.5);
    const top = Math.floor(offY / ph) + 1;
    const shown = Math.max(1, Math.floor(h / ph) - 1);
    c.lineWidth = lw;
    for (let gy = Math.floor(offY / ph) - 1; gy <= Math.floor((offY + h) / ph) + 1; gy++) {
      const y = gy * ph - offY + gap;
      for (let gx = 0; gx < cols; gx++) {
        const x = x0 + gx * pw;
        const P = 6 + hash(gx, gy, 1) * 6;
        const t = time + hash(gx, gy, 2) * P;
        const n = Math.floor(t / P);
        const f = (t % P) / P;
        const a = smooth(Math.min(f / 0.12, (1 - f) / 0.12));
        c.fillStyle = rgba(colors.text, 0.04);
        c.fillRect(x, y, tw, th);
        if (hash(gx, gy, n + 5) > 0.12) picture(c, x, y, tw, th, Math.floor(hash(gx, gy, n) * 1e6), pal, a);
        const picked = gx === Math.floor(hash(sel, 1) * cols) && gy === top + Math.floor(hash(sel, 2) * shown);
        c.strokeStyle = picked ? rgba(colors.accent, 0.85) : rgba(colors.text, 0.12);
        c.lineWidth = picked ? lw * 2.2 : lw;
        c.strokeRect(x, y, tw, th);
        // The length badge and the title under it.
        c.fillStyle = rgba(colors.dark ? '#000000' : '#ffffff', 0.25 * a);
        c.fillRect(x + tw - 52 * u, y + th - 22 * u, 44 * u, 15 * u);
        c.fillStyle = rgba(colors.text, 0.4 * a);
        bar(c, x + tw - 46 * u, y + th - 14.5 * u, 32 * u, 3.5 * u);
        c.fillStyle = rgba(colors.text, 0.25);
        bar(c, x, y + th + 12 * u, tw * (0.35 + 0.4 * hash(gx, gy, 3)), 4 * u);
      }
    }
  }

  /** Warm light leaks: big soft glows sweeping across, a slanted streak, an edge burn breathing. */
  lightleak(c, w, h, time, colors, u) {
    const warm = ['#ff7a2e', '#ffb24a', '#ff4870', colors.accent, '#ffd27a'];
    const M = Math.max(w, h);
    c.globalCompositeOperation = colors.dark ? 'lighter' : 'source-over';
    for (let i = 0; i < 5; i++) {
      const f = (time * (0.012 + hash(i, 1) * 0.01) + hash(i, 2)) % 1;
      const x = (-0.35 + f * 1.7) * w;
      const y = (0.15 + 0.7 * hash(i, 3)) * h + Math.sin(time * 0.15 + i) * h * 0.12;
      const r = (0.28 + 0.22 * hash(i, 4)) * M;
      const breathe = 0.75 + 0.25 * Math.sin(time * 0.4 + i * 2);
      const col = warm[i];
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rgba(col, 0.2 * breathe));
      g.addColorStop(0.45, rgba(col, 0.08 * breathe));
      g.addColorStop(1, rgba(col, 0));
      c.fillStyle = g;
      const ax = Math.max(0, x - r);
      const ay = Math.max(0, y - r);
      const bx = Math.min(w, x + r);
      const by = Math.min(h, y + r);
      if (bx > ax && by > ay) c.fillRect(ax, ay, bx - ax, by - ay);
    }
    // Slanted streaks.
    for (let i = 0; i < 2; i++) {
      const f = (time * 0.018 + i * 0.5) % 1;
      const cx = (-0.3 + f * 1.6) * w;
      const bw = (0.08 + 0.06 * i) * w;
      const a = 0.35;
      c.setTransform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), cx, h / 2);
      const g = c.createLinearGradient(-bw, 0, bw, 0);
      g.addColorStop(0, rgba(warm[1 + i], 0));
      g.addColorStop(0.5, rgba(warm[1 + i], 0.1));
      g.addColorStop(1, rgba(warm[1 + i], 0));
      c.fillStyle = g;
      c.fillRect(-bw, -M, bw * 2, M * 2);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    // An edge burn on the left, now and then on the right.
    const burn = (left, k) => {
      const g = c.createLinearGradient(left ? 0 : w, 0, left ? w * 0.22 : w * 0.78, 0);
      g.addColorStop(0, rgba('#ff5a36', 0.12 * k));
      g.addColorStop(1, rgba('#ff5a36', 0));
      c.fillStyle = g;
      c.fillRect(left ? 0 : w * 0.78, 0, w * 0.22, h);
    };
    burn(true, 0.6 + 0.4 * Math.sin(time * 0.23));
    burn(false, Math.max(0, Math.sin(time * 0.11)));
    c.globalCompositeOperation = 'source-over';
    // A few specks of dust, a new handful every few frames.
    const tick = Math.floor(time * 6);
    c.fillStyle = rgba(colors.text, 0.18);
    c.beginPath();
    for (let i = 0; i < 3; i++) {
      if (hash(tick, i, 1) < 0.4) continue;
      const dx = hash(tick, i, 2) * w;
      const dy = hash(tick, i, 3) * h;
      c.moveTo(dx, dy);
      c.arc(dx, dy, (1 + hash(tick, i, 4) * 2.5) * u, 0, TAU);
    }
    c.fill();
  }

  /** A circular spectrum: bars around a ring pulsing with the beat, ripples running outwards. */
  spectrum(c, w, h, time, colors, u) {
    const pal = palette(colors);
    const lw = this.lw(w);
    const cx = w / 2;
    const cy = h / 2;
    const m = Math.min(w, h);
    const R0 = m * 0.2;
    const len = m * 0.2;
    const N = 128;
    const beat = (1 - ((time * 0.9) % 1)) ** 3;
    const rot = time * 0.04;
    // Ripples.
    const far = Math.hypot(w, h) / 2;
    c.lineWidth = lw * 1.4;
    for (let k = 0; k < 3; k++) {
      const q = (time * 0.1 + k / 3) % 1;
      c.strokeStyle = rgba(pal[k % 2 ? 1 : 0], 0.2 * (1 - q));
      c.beginPath(); c.arc(cx, cy, R0 + len * 0.6 + q * (far - R0), 0, TAU); c.stroke();
    }
    // The glow inside.
    const g = c.createRadialGradient(cx, cy, 0, cx, cy, R0);
    g.addColorStop(0, rgba(pal[0], 0.12 + 0.08 * beat));
    g.addColorStop(1, rgba(pal[0], 0));
    c.fillStyle = g;
    c.beginPath(); c.arc(cx, cy, R0, 0, TAU); c.fill();
    // The bars: mirrored left and right, low notes at the top.
    c.lineCap = 'round';
    c.lineWidth = ((TAU * R0) / N) * 0.5;
    for (let i = 0; i < N; i++) {
      const j = i < N / 2 ? i : N - 1 - i;
      const f = j / (N / 2);
      const L = Math.max(0.04, Math.min(1, (0.15 + 0.6 * noise(j + 3, time * 1.2) * (1 - f * 0.5) + 0.3 * beat * (1 - f)) * (0.8 + 0.2 * noise(99, j * 0.3))));
      const a = rot + (i / N) * TAU - Math.PI / 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const r1 = R0 + 8 * u;
      const r2 = r1 + L * len;
      c.strokeStyle = mix(pal[0], pal[1], f, 0.3 + 0.25 * L);
      c.beginPath(); c.moveTo(cx + ca * r1, cy + sa * r1); c.lineTo(cx + ca * r2, cy + sa * r2); c.stroke();
    }
    c.lineCap = 'butt';
    // The ring and a waveform running round inside it.
    c.lineWidth = lw * 1.4;
    c.strokeStyle = rgba(pal[0], 0.45);
    c.beginPath(); c.arc(cx, cy, R0, 0, TAU); c.stroke();
    c.strokeStyle = rgba(pal[1], 0.4);
    c.beginPath();
    for (let k = 0; k <= 180; k++) {
      const a = (k / 180) * TAU;
      const r = R0 * 0.78 + Math.sin(a * 6 + time * 1.4) * R0 * 0.03 * (0.5 + beat) + Math.sin(a * 11 - time * 0.9) * R0 * 0.015;
      c[k ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    c.stroke();
  }

  /** A film leader counting down 5 … 1: rings, a cross, a hand sweeping the second, the big number. */
  countdown(c, w, h, time, colors, u) {
    const lw = this.lw(w);
    const D = 1.6;
    const n = 5 - (Math.floor(time / D) % 5);
    const f = (time / D) % 1;
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) * 0.4;
    // A slight flicker, as projected film does.
    const flick = 0.92 + 0.08 * hash(Math.floor(time * 12), 7);
    // The frame.
    c.lineWidth = lw * 1.4;
    c.strokeStyle = rgba(colors.text, 0.12 * flick);
    c.beginPath(); rr(c, w * 0.04, h * 0.05, w * 0.92, h * 0.9, 48 * u); c.stroke();
    // The swept part of the second.
    const a0 = -Math.PI / 2;
    const a1 = a0 + f * TAU;
    c.fillStyle = rgba(colors.accent, 0.1 * flick);
    c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, R * 0.82, a0, a1); c.closePath(); c.fill();
    // Cross and rings.
    c.strokeStyle = rgba(colors.text, 0.16 * flick);
    c.lineWidth = lw * 1.6;
    c.beginPath();
    c.moveTo(0, cy); c.lineTo(w, cy);
    c.moveTo(cx, 0); c.lineTo(cx, h);
    c.stroke();
    c.strokeStyle = rgba(colors.text, (colors.dark ? 0.24 : 0.17) * flick);
    c.lineWidth = lw * 3;
    c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.stroke();
    c.lineWidth = lw * 2;
    c.beginPath(); c.arc(cx, cy, R * 0.82, 0, TAU); c.stroke();
    // The hand.
    c.strokeStyle = rgba(colors.accent, 0.5 * flick);
    c.lineWidth = lw * 2.4;
    c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(a1) * R, cy + Math.sin(a1) * R); c.stroke();
    // The number, brightest as it appears.
    c.font = `700 ${Math.round(R * 1.1)}px system-ui, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = rgba(colors.text, (colors.dark ? 0.2 : 0.13) * (1 + 0.5 * (1 - f) ** 3) * flick);
    c.fillText(String(n), cx, cy + R * 0.05);
    c.textAlign = 'start';
    c.textBaseline = 'alphabetic';
    // A scratch running down the film.
    const sx = (0.15 + 0.7 * noise(3, time * 0.2)) * w;
    c.strokeStyle = rgba(colors.text, 0.1 * flick);
    c.lineWidth = Math.max(1, u);
    c.beginPath(); c.moveTo(sx, 0); c.lineTo(sx + 6 * u, h); c.stroke();
  }

  /** A camera aperture: seven blades opening and closing inside the lens rings; two smaller ones aside. */
  aperture(c, w, h, time, colors, u) {
    const pal = palette(colors);
    const lw = this.lw(w);
    const m = Math.min(w, h);
    const iris = (x, y, R, phase, hue, alpha) => {
      const e = smooth(0.5 + 0.5 * Math.sin(time * 0.33 + phase));
      const r = R * (0.14 + 0.66 * e);
      const rot = phase + e * 1.1 + time * 0.01;
      const N = 7;
      const P = [];
      for (let i = 0; i < N; i++) P.push([x + Math.cos(rot + (i * TAU) / N) * r, y + Math.sin(rot + (i * TAU) / N) * r]);
      // Each edge of the opening carried on to the barrel: the blade lines.
      const Q = P.map((a, i) => {
        const b = P[(i + 1) % N];
        let dx = b[0] - a[0];
        let dy = b[1] - a[1];
        const l = Math.hypot(dx, dy) || 1;
        dx /= l; dy /= l;
        const px = b[0] - x;
        const py = b[1] - y;
        const pd = px * dx + py * dy;
        const t = -pd + Math.sqrt(Math.max(0, pd * pd - (px * px + py * py) + R * R));
        return [b[0] + dx * t, b[1] + dy * t];
      });
      // Light through the opening.
      const g = c.createRadialGradient(x, y, 0, x, y, r * 1.1);
      g.addColorStop(0, rgba(pal[4], 0.16 * alpha));
      g.addColorStop(1, rgba(pal[4], 0));
      c.fillStyle = g;
      c.beginPath(); c.arc(x, y, r * 1.1, 0, TAU); c.fill();
      c.lineWidth = lw * 1.2;
      c.strokeStyle = rgba(hue, 0.5 * alpha);
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N;
        const qa = Math.atan2(Q[j][1] - y, Q[j][0] - x);
        const qb = Math.atan2(Q[i][1] - y, Q[i][0] - x);
        let d = qb - qa;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        c.beginPath();
        c.moveTo(P[j][0], P[j][1]);
        c.lineTo(P[(j + 1) % N][0], P[(j + 1) % N][1]);
        c.lineTo(Q[j][0], Q[j][1]);
        c.arc(x, y, R, qa, qa + d, d < 0);
        c.closePath();
        c.fillStyle = rgba(hue, (i % 2 ? 0.17 : 0.11) * alpha);
        c.fill();
        c.stroke();
      }
      // The lens barrel: rings and a focus scale turning with the blades.
      c.lineWidth = lw * 1.4;
      c.strokeStyle = rgba(colors.text, 0.25 * alpha);
      c.beginPath();
      c.arc(x, y, R * 1.1, 0, TAU);
      c.moveTo(x + R * 1.26, y); c.arc(x, y, R * 1.26, 0, TAU);
      c.stroke();
      c.lineWidth = lw;
      c.beginPath();
      const turn = -e * 0.6;
      for (let k = 0; k < 60; k++) {
        const a = turn + (k / 60) * TAU;
        const l = k % 5 ? 0.05 : 0.1;
        c.moveTo(x + Math.cos(a) * R * 1.12, y + Math.sin(a) * R * 1.12);
        c.lineTo(x + Math.cos(a) * R * (1.12 + l), y + Math.sin(a) * R * (1.12 + l));
      }
      c.stroke();
    };
    iris(w / 2, h / 2, m * 0.33, 0, pal[0], 1);
    iris(w * 0.1, h * 0.82, m * 0.16, 2.1, pal[1], 0.6);
    iris(w * 0.9, h * 0.18, m * 0.13, 4.2, pal[2], 0.6);
  }

  /** Confetti falling: paper squares, dots, strips and curls turning over as they flutter down. */
  confetti(c, w, h, time, colors, u) {
    const pal = palette(colors);
    const hues = [pal[0], pal[1], pal[2], pal[3], pal[4], colors.dark ? colors.text : pal[0]];
    for (const p of this.items) {
      const s = (7 + 9 * p.s) * u * SIZE;
      const y = (((p.y + time * (0.03 + 0.04 * p.v)) % 1.15) - 0.075) * h;
      const x = (p.x + Math.sin(time * (0.4 + p.s) + p.h * 20) * 0.02) * w;
      const a = time * (0.5 + p.z) * (p.h > 0.5 ? 1 : -1) + p.h * 10;
      const flip = Math.cos(time * (1.2 + 2 * p.v) + p.z * 10);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      c.setTransform(ca, sa, -sa * flip, ca * flip, x, y);
      const hue = hues[Math.floor(p.h * hues.length)];
      const alpha = 0.32 + 0.2 * p.z;
      const kind = Math.floor(p.v * 997) % 4;
      if (kind === 3) {
        c.strokeStyle = rgba(hue, alpha);
        c.lineWidth = s * 0.35;
        c.beginPath(); c.moveTo(-s * 1.4, 0); c.bezierCurveTo(-s * 0.5, -s, s * 0.5, s, s * 1.4, 0); c.stroke();
        continue;
      }
      c.fillStyle = rgba(hue, alpha);
      if (kind === 0) c.fillRect(-s, -s * 0.6, s * 2, s * 1.2);
      else if (kind === 1) { c.beginPath(); c.arc(0, 0, s * 0.6, 0, TAU); c.fill(); }
      else c.fillRect(-s * 1.6, -s * 0.3, s * 3.2, s * 0.6);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** A video wall of tiles, colours flowing across it and each tile now and then cutting to a new one. */
  mosaic(c, w, h, time, colors, u) {
    const pal = palette(colors);
    const lw = this.lw(w);
    const cell = 128 * u;
    const gap = 5 * u;
    const cols = Math.ceil(w / cell);
    const rows = Math.ceil(h / cell);
    const ox = (w - cols * cell) / 2;
    const oy = (h - rows * cell) / 2;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const v = 0.5 + 0.25 * Math.sin(i * 0.42 + time * 0.21) + 0.25 * Math.sin(j * 0.55 - time * 0.17 + i * 0.13);
        const P = 5 + hash(i, j, 1) * 6;
        const t = time + hash(i, j, 2) * P;
        const n = Math.floor(t / P);
        const f = (t % P) / P;
        const from = pal[Math.floor(hash(i, j, n) * pal.length)];
        const to = pal[Math.floor(hash(i, j, n + 1) * pal.length)];
        c.fillStyle = mix(from, to, smooth((f - 0.75) / 0.25), 0.05 + 0.15 * v);
        c.fillRect(ox + i * cell + gap / 2, oy + j * cell + gap / 2, cell - gap, cell - gap);
      }
    }
    // A sheen running diagonally over the wall.
    const sweep = ((time * 0.05) % 1.6 - 0.3) * (w + h);
    const g = c.createLinearGradient(sweep - 300 * u, 0, sweep + 300 * u, 300 * u);
    g.addColorStop(0, rgba(colors.text, 0));
    g.addColorStop(0.5, rgba(colors.text, 0.06));
    g.addColorStop(1, rgba(colors.text, 0));
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    // Bezels between the screens, four tiles a side.
    c.strokeStyle = rgba(colors.text, 0.14);
    c.lineWidth = lw * 2;
    c.beginPath();
    for (let i = 0; i <= cols; i += 4) { c.moveTo(ox + i * cell, 0); c.lineTo(ox + i * cell, h); }
    for (let j = 0; j <= rows; j += 4) { c.moveTo(0, oy + j * cell); c.lineTo(w, oy + j * cell); }
    c.stroke();
  }
}
