// The start screen's moving background (as MyCapture's and MyUMLMaker's): one 2D canvas,
// 30 frames a second, paused while the window is hidden, colours from the UI theme.
// 24 scenes: four about presentations —
//   stage     a slide on a big screen: slides push in, bullets build, a laser pointer
//             draws its trail, the slide strip scrolls at the side
//   deck      slides float past at different depths, like a deck being shuffled
//   charts    a bar chart grows, a line chart draws itself, a doughnut sweeps round
//   spotlight a stage: spotlights sweep over the screen and the audience
// — and the twenty general scenes of startScenes.js. Settings: scene, motion
// (animated / still / off), speed and transparency (startSettings.js).
import { drawGeneralScene, GENERAL_SCENES, sceneItems } from './startScenes.js';
import { startOptions } from '../core/startSettings.js';

const FRAME_MS = 1000 / 30;

function rgbOf(value, fallback) {
  const text = String(value ?? '').trim();
  let m = /^#([0-9a-f]{6})/i.exec(text);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = /^#([0-9a-f]{3})$/i.exec(text);
  if (m) return [0, 1, 2].map((i) => parseInt(m[1][i] + m[1][i], 16));
  m = /^rgba?\(([^)]+)\)/i.exec(text);
  if (m) return m[1].split(/[,\s/]+/).slice(0, 3).map(Number);
  return fallback;
}
const rgba = (rgb, a) => `rgba(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0},${Math.max(0, Math.min(1, a))})`;
const ease = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));
const frac = (v) => v - Math.floor(v);

function seeded(seed) {
  let s = (seed * 2654435761) >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/** The UI theme's colours as RGB arrays. */
export function themeColors(root = document.documentElement) {
  const css = getComputedStyle(root);
  const bg = rgbOf(css.getPropertyValue('--bg-primary'), [30, 30, 30]);
  const lum = (0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2]) / 255;
  return {
    bg,
    accent: rgbOf(css.getPropertyValue('--accent'), [0, 120, 212]),
    text: rgbOf(css.getPropertyValue('--text-primary'), [230, 230, 230]),
    rec: lum < 0.5 ? [236, 72, 153] : [234, 88, 12],   // a second hue (pink on dark, orange on light)
    dark: lum < 0.5,
  };
}

function roundRect(c, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + rr, y);
  c.arcTo(x + w, y, x + w, y + h, rr);
  c.arcTo(x + w, y + h, x, y + h, rr);
  c.arcTo(x, y + h, x, y, rr);
  c.arcTo(x, y, x + w, y, rr);
  c.closePath();
}

/** A little slide: title bar, then (by `variant`) bullets, bars or a picture. `build` 0..1 reveals the content. */
function miniSlide(c, x, y, w, h, col, k, variant, build = 1, hue = col.accent) {
  roundRect(c, x, y, w, h, Math.max(2, w * 0.02));
  c.fillStyle = rgba(col.text, 0.05 * k);
  c.fill();
  c.lineWidth = Math.max(1, w / 260);
  c.strokeStyle = rgba(hue, 0.32 * k);
  c.stroke();
  const pad = w * 0.07;
  c.fillStyle = rgba(hue, 0.4 * k);
  c.fillRect(x + pad, y + h * 0.1, w * 0.5, h * 0.09);
  const v = variant % 3;
  if (v === 0) {
    for (let i = 0; i < 4; i += 1) {
      const a = ease((build * 4.4 - i));
      if (a <= 0) continue;
      const ly = y + h * (0.32 + i * 0.15);
      c.fillStyle = rgba(hue, 0.45 * k * a);
      c.beginPath();
      c.arc(x + pad + h * 0.025, ly + h * 0.03, h * 0.022, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = rgba(col.text, 0.2 * k * a);
      c.fillRect(x + pad + h * 0.07 + (1 - a) * w * 0.05, ly, w * (0.62 - i * 0.07), h * 0.06);
    }
  } else if (v === 1) {
    const n = 5;
    const bw = (w - pad * 2) / (n * 1.6);
    for (let i = 0; i < n; i += 1) {
      const bh = h * 0.5 * (0.35 + ((i * 37) % 60) / 100) * ease(build * 1.6 - i * 0.12);
      c.fillStyle = rgba(i % 2 ? col.rec : hue, 0.42 * k);
      c.fillRect(x + pad + i * bw * 1.6, y + h * 0.88 - bh, bw, bh);
    }
  } else {
    c.fillStyle = rgba(hue, 0.18 * k);
    c.fillRect(x + pad, y + h * 0.3, w * 0.4, h * 0.55);
    c.fillStyle = rgba(col.rec, 0.35 * k * build);
    c.beginPath();
    c.moveTo(x + pad, y + h * 0.85);
    c.lineTo(x + pad + w * 0.15, y + h * 0.55);
    c.lineTo(x + pad + w * 0.4, y + h * 0.85);
    c.fill();
    for (let i = 0; i < 3; i += 1) {
      c.fillStyle = rgba(col.text, 0.18 * k * ease(build * 3 - i));
      c.fillRect(x + w * 0.55, y + h * (0.34 + i * 0.14), w * 0.36, h * 0.06);
    }
  }
}

export class StartBackground {
  /** `settings` is read every frame: a getter like settings.get. */
  constructor(canvas, { get = () => undefined, reduced = false, time = 40 } = {}) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.get = get;
    this.reduced = reduced;
    this.time = time;
    this.running = false;
    this.colors = themeColors();
    this.loop = this.loop.bind(this);
    this.onVisibility = () => { if (document.hidden) this.running = false; else if (this.wanted) this.start(); };
    document.addEventListener('visibilitychange', this.onVisibility);
    this.observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.resize()) : null;
    this.observer?.observe(canvas);
    const r = seeded(5);
    this.cards = Array.from({ length: 16 }, (_, i) => ({ x: r(), y: r(), z: r(), v: 0.4 + r() * 0.6, rot: (r() - 0.5) * 0.5, variant: i, hue: i % 3 }));
    this.resize();
  }
  get options() { return startOptions(this.get); }
  refresh() { this.colors = themeColors(); if (!this.running) this.draw(); }
  resize() {
    const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * ratio));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * ratio));
    this.ratio = ratio;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    if (!this.running) this.draw();
  }
  get animated() { return !this.reduced && this.options.motion === 'animated'; }
  start() {
    this.wanted = true;
    if (!this.animated) { this.running = false; this.draw(); return; }
    if (this.running || document.hidden) return;
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame(this.loop);
  }
  stop() { this.wanted = false; this.running = false; }
  destroy() { this.stop(); document.removeEventListener('visibilitychange', this.onVisibility); this.observer?.disconnect(); }
  /** The options changed: follow them. */
  sync() { if (this.wanted) this.start(); else this.draw(); }
  loop(now) {
    if (!this.running) return;
    if (!this.animated) { this.running = false; this.draw(); return; }
    requestAnimationFrame(this.loop);
    if (now - this.last < FRAME_MS - 4) return;
    this.time += Math.min(0.1, (now - this.last) / 1000) * (this.options.speed / 100);
    this.last = now;
    this.draw();
  }

  draw() {
    const { context: c, canvas } = this;
    const w = canvas.width, h = canvas.height;
    if (!w || !h || !c) return;
    this.frames = (this.frames || 0) + 1;
    const { kind, motion, transparency } = this.options;
    const col = this.colors;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
    // the theme background with a soft accent glow behind every scene
    c.fillStyle = rgba(col.bg, 1);
    c.fillRect(0, 0, w, h);
    const glow = c.createRadialGradient(w * 0.75, h * 0.1, 0, w * 0.75, h * 0.1, Math.max(w, h) * 0.8);
    glow.addColorStop(0, rgba(col.accent, col.dark ? 0.14 : 0.1));
    glow.addColorStop(1, rgba(col.accent, 0));
    c.fillStyle = glow;
    c.fillRect(0, 0, w, h);
    if (motion === 'off') return;
    c.save();
    c.globalAlpha = 1 - transparency / 100;
    const k = col.dark ? 1 : 1.35;
    if (GENERAL_SCENES.includes(kind)) {
      if (this.itemsKind !== kind) { this.items = sceneItems(kind); this.itemsKind = kind; }
      const boost = { aurora: 0.75, waves: 0.7, lava: 0.8, gridflow: 0.85 }[kind] ?? 1;
      drawGeneralScene(kind, c, w, h, this.time, col, this.items, { boost: (col.dark ? 1.6 : 2) * boost, size: 1.4 });
    } else {
      const S = this.ratio * Math.max(0.75, Math.min(1.4, Math.min(w / this.ratio, h / this.ratio) / 760));
      if (kind === 'deck') this.drawDeck(c, w, h, S, col, k);
      else if (kind === 'charts') this.drawCharts(c, w, h, S, col, k);
      else if (kind === 'spotlight') this.drawSpotlight(c, w, h, S, col, k);
      else this.drawStage(c, w, h, S, col, k);
    }
    c.restore();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
  }

  /** A big screen with the current slide; slides push in every few seconds. */
  drawStage(c, w, h, S, col, k) {
    const T = this.time;
    const per = 4.5;
    const n = Math.floor(T / per);
    const p = (T - n * per) / per;
    const sw = Math.min(w * 0.52, h * 0.62 * 16 / 9);
    const sh = sw * 9 / 16;
    const sx = w * 0.56 - sw / 2, sy = h * 0.46 - sh / 2;
    // screen frame
    roundRect(c, sx - 10 * S, sy - 10 * S, sw + 20 * S, sh + 20 * S, 10 * S);
    c.fillStyle = rgba(col.text, 0.035 * k);
    c.fill();
    c.lineWidth = 1.5 * S;
    c.strokeStyle = rgba(col.text, 0.1 * k);
    c.stroke();
    // push transition in the first 18 % of the period
    const push = ease(p / 0.18);
    c.save();
    c.beginPath();
    c.rect(sx, sy, sw, sh);
    c.clip();
    if (push < 1) miniSlide(c, sx - push * sw, sy, sw, sh, col, k * 1.4, n - 1, 1);
    miniSlide(c, sx + (1 - push) * sw, sy, sw, sh, col, k * 1.4, n, Math.max(0, (p - 0.18) / 0.6));
    c.restore();
    // laser pointer with a fading trail
    for (let i = 14; i >= 0; i -= 1) {
      const tt = T - i * 0.035;
      const lx = sx + sw * (0.5 + 0.36 * Math.sin(tt * 0.9)), ly = sy + sh * (0.55 + 0.3 * Math.sin(tt * 1.7 + 0.6));
      c.beginPath();
      c.arc(lx, ly, (i ? 3.2 : 5.5) * S * (1 - i / 20), 0, Math.PI * 2);
      c.fillStyle = `rgba(255,42,42,${(i ? 0.25 : 0.85) * (1 - i / 15)})`;
      c.fill();
    }
    // slide strip at the left, scrolling
    const tw = Math.min(150 * S, w * 0.12), th = tw * 9 / 16, gap = 16 * S;
    const off = frac(T / (per * 6)) * (th + gap) * 6;
    for (let i = -1; i < Math.ceil(h / (th + gap)) + 2; i += 1) {
      const y = i * (th + gap) - off + gap;
      const idx = n + i - 2;
      const cur = i === 2;
      miniSlide(c, 34 * S, y, tw, th, col, k * (cur ? 1.5 : 0.9), idx, 1, cur ? col.accent : col.text);
      if (cur) { roundRect(c, 30 * S, y - 4 * S, tw + 8 * S, th + 8 * S, 6 * S); c.strokeStyle = rgba(col.accent, 0.55 * k); c.lineWidth = 2 * S; c.stroke(); }
    }
    // progress dots under the screen
    for (let i = 0; i < 8; i += 1) {
      c.beginPath();
      c.arc(w * 0.56 + (i - 3.5) * 16 * S, sy + sh + 34 * S, (i === n % 8 ? 4.5 : 3) * S, 0, Math.PI * 2);
      c.fillStyle = rgba(i === n % 8 ? col.accent : col.text, (i === n % 8 ? 0.6 : 0.15) * k);
      c.fill();
    }
  }

  /** Slides drifting past at different depths. */
  drawDeck(c, w, h, S, col, k) {
    const T = this.time;
    const list = [...this.cards].sort((a, b) => a.z - b.z);
    for (const card of list) {
      const depth = 0.35 + card.z * 0.9;
      const cw = 260 * S * depth, ch = cw * 9 / 16;
      const x = frac(card.x - T * 0.012 * card.v * depth) * (w + cw * 2) - cw;
      const y = card.y * (h - ch) + Math.sin(T * 0.4 * card.v + card.x * 9) * 18 * S;
      c.save();
      c.translate(x + cw / 2, y + ch / 2);
      c.rotate(card.rot * Math.sin(T * 0.2 + card.y * 7));
      c.shadowColor = rgba([0, 0, 0], col.dark ? 0.35 : 0.12);
      c.shadowBlur = 16 * S * depth;
      c.shadowOffsetY = 6 * S * depth;
      roundRect(c, -cw / 2, -ch / 2, cw, ch, 6 * S);
      c.fillStyle = rgba(col.bg, 0.9);
      c.fill();
      c.shadowColor = 'transparent';
      const hue = card.hue === 0 ? col.accent : card.hue === 1 ? col.rec : col.text;
      miniSlide(c, -cw / 2, -ch / 2, cw, ch, col, k * (0.6 + depth * 0.7), card.variant, 0.5 + 0.5 * Math.sin(T * 0.5 + card.x * 6), hue);
      c.restore();
    }
  }

  /** Charts that build themselves over and over. */
  drawCharts(c, w, h, S, col, k) {
    const T = this.time;
    const per = 7;
    const n = Math.floor(T / per);
    const p = (T - n * per) / per;
    const grow = ease(p / 0.45) * (1 - ease((p - 0.88) / 0.12));
    const r = seeded(n + 3);
    // faint grid
    c.lineWidth = 1 * S;
    c.strokeStyle = rgba(col.text, 0.05 * k);
    for (let y = 0; y < h; y += 48 * S) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
    // bar chart (left)
    const bx = w * 0.08, by = h * 0.78, bw = w * 0.36, bh = h * 0.5;
    c.strokeStyle = rgba(col.text, 0.22 * k);
    c.lineWidth = 2 * S;
    c.beginPath(); c.moveTo(bx, by - bh); c.lineTo(bx, by); c.lineTo(bx + bw, by); c.stroke();
    const N = 7, cw = bw / (N * 1.5);
    for (let i = 0; i < N; i += 1) {
      const v = 0.25 + r() * 0.75;
      const hh = bh * v * ease(grow * 1.4 - i * 0.06);
      c.fillStyle = rgba(i % 3 === 2 ? col.rec : col.accent, 0.42 * k);
      c.fillRect(bx + cw * 0.5 + i * cw * 1.5, by - hh, cw, hh);
    }
    // line chart (top right)
    const lx = w * 0.52, ly = h * 0.12, lw = w * 0.4, lh = h * 0.3;
    c.strokeStyle = rgba(col.text, 0.18 * k);
    c.beginPath(); c.moveTo(lx, ly); c.lineTo(lx, ly + lh); c.lineTo(lx + lw, ly + lh); c.stroke();
    const pts = Array.from({ length: 10 }, (_, i) => [lx + (i / 9) * lw, ly + lh * (0.85 - 0.7 * (i / 9) * (0.6 + 0.4 * Math.sin(i * 1.3 + n)))]);
    const upto = grow * 9;
    c.strokeStyle = rgba(col.accent, 0.65 * k);
    c.lineWidth = 3 * S;
    c.beginPath();
    pts.forEach(([x, y], i) => {
      if (i > upto + 1) return;
      if (i === 0) c.moveTo(x, y);
      else if (i <= upto) c.lineTo(x, y);
      else { const f = upto - (i - 1); const [px, py] = pts[i - 1]; c.lineTo(px + (x - px) * f, py + (y - py) * f); }
    });
    c.stroke();
    pts.forEach(([x, y], i) => { if (i <= upto) { c.beginPath(); c.arc(x, y, 4 * S, 0, Math.PI * 2); c.fillStyle = rgba(col.accent, 0.8 * k); c.fill(); } });
    // doughnut (bottom right)
    const dx = w * 0.72, dy = h * 0.7, R = Math.min(w, h) * 0.16;
    const parts = [0.34, 0.26, 0.22, 0.18];
    let a0 = -Math.PI / 2 + T * 0.05;
    const hues = [col.accent, col.rec, col.text, col.accent];
    parts.forEach((f, i) => {
      const a1 = a0 + f * Math.PI * 2 * grow;
      c.beginPath();
      c.arc(dx, dy, R, a0, a1);
      c.arc(dx, dy, R * 0.58, a1, a0, true);
      c.closePath();
      c.fillStyle = rgba(hues[i], (i === 3 ? 0.2 : 0.4) * k);
      c.fill();
      a0 = a1 + 0.03;
    });
  }

  /** A stage: a screen, spotlights sweeping, the audience in front. */
  drawSpotlight(c, w, h, S, col, k) {
    const T = this.time;
    const sw = Math.min(w * 0.42, h * 0.5 * 16 / 9), sh = sw * 9 / 16;
    const sx = w / 2 - sw / 2, sy = h * 0.16;
    // floor
    const floor = c.createLinearGradient(0, h * 0.62, 0, h);
    floor.addColorStop(0, rgba(col.text, 0.0));
    floor.addColorStop(1, rgba(col.text, 0.06 * k));
    c.fillStyle = floor;
    c.fillRect(0, h * 0.62, w, h * 0.38);
    // screen
    miniSlide(c, sx, sy, sw, sh, col, k * 1.3, Math.floor(T / 5), ease(frac(T / 5) * 1.8));
    // spotlights (additive on dark themes)
    c.globalCompositeOperation = col.dark ? 'lighter' : 'source-over';
    for (let i = 0; i < 3; i += 1) {
      const ox = w * (0.2 + i * 0.3), oy = -20 * S;
      const tx = w * (0.5 + 0.38 * Math.sin(T * (0.25 + i * 0.07) + i * 2.1)), ty = h * 0.8;
      const spread = w * 0.09;
      const g = c.createLinearGradient(ox, oy, tx, ty);
      const hue = i === 1 ? col.rec : col.accent;
      g.addColorStop(0, rgba(hue, 0.26 * k));
      g.addColorStop(1, rgba(hue, 0.04 * k));
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(ox - 6 * S, oy); c.lineTo(ox + 6 * S, oy);
      c.lineTo(tx + spread, ty); c.lineTo(tx - spread, ty);
      c.closePath();
      c.fill();
      c.beginPath();
      c.ellipse(tx, ty, spread, spread * 0.22, 0, 0, Math.PI * 2);
      c.fillStyle = rgba(hue, 0.18 * k);
      c.fill();
    }
    c.globalCompositeOperation = 'source-over';
    // audience: rows of heads and shoulders
    for (let row = 0; row < 3; row += 1) {
      const y = h * (0.86 + row * 0.07);
      const step = 64 * S * (1 + row * 0.18);
      const r = 14 * S * (1 + row * 0.2);
      for (let x = (row % 2) * step / 2; x < w + step; x += step) {
        const bob = Math.sin(T * 1.3 + x * 0.01 + row) * 1.5 * S;
        c.fillStyle = rgba(col.dark ? [0, 0, 0] : col.text, (col.dark ? 0.45 : 0.12) + row * 0.05);
        c.beginPath();
        c.arc(x, y - r * 1.6 + bob, r, 0, Math.PI * 2);
        c.fill();
        c.beginPath();
        c.ellipse(x, y + r * 0.6, r * 1.9, r * 1.4, 0, Math.PI, 0);
        c.fill();
      }
    }
  }
}
