// Moving backgrounds for the start page and (faintly) behind the views. Every one is a picture of what
// this program does — the list is ANIMATIONS in settings: boxes found on moving things, a scanning pass,
// tracks with trails, pose skeletons, segmentation masks, rotated boxes, anchor grids, a heat map, a
// network with signals, feature maps, precision–recall curves drawing, a confusion matrix, training
// curves, class scores, a radar sweep and falling numbers. Labels are short bars (never words), so the
// pictures read the same in every language. Colours follow the theme. The animation pauses while the
// window is hidden; `frames` counts drawn frames (tests use it).
import { ANIMATIONS } from '../domain/settings.js';

export const ANIMATION_KINDS = ANIMATIONS;

const rand = (seed) => {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
};
/** A stable pseudo-random number for a grid cell. */
const hash = (a, b = 0, c = 0) => {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const rgbCache = new Map();
function hexToRgb(hex) {
  if (rgbCache.has(hex)) return rgbCache.get(hex);
  const h = String(hex).replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
  const rgb = [parseInt(full.slice(0, 2), 16) || 0, parseInt(full.slice(2, 4), 16) || 0, parseInt(full.slice(4, 6), 16) || 0];
  rgbCache.set(hex, rgb);
  return rgb;
}

const FRAME_MS = 1000 / 30;
/** Brighter on the start page (vivid), faint behind the views. */
let BOOST = 1;
let SIZE = 1;
const rgba = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${Math.min(1, a * BOOST)})`; };
/** The class colours of the detections (Ultralytics' palette, a few of it). */
const TONES = ['#042AFF', '#0BDBEB', '#00DFB7', '#FF6FDD', '#FF444F', '#CCED00', '#00F344', '#BD00FF', '#00B4FF', '#FC6D2F'];
const tone = (i) => TONES[Math.abs(Math.floor(i)) % TONES.length];

function rr(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/** A label tag: a filled strip with a bar for the name. */
function labelTag(c, x, y, w, color, u) {
  const h = 14 * u * SIZE;
  c.fillStyle = rgba(color, 0.55);
  c.fillRect(x, y - h, w, h);
  c.fillStyle = rgba('#ffffff', 0.55);
  c.fillRect(x + 4 * u, y - h / 2 - 2 * u, w * 0.55, 4 * u);
}

/** A detection box with corner marks and its tag. */
function detBox(c, x, y, w, h, color, u, lw, alpha = 0.7) {
  c.lineWidth = lw;
  c.strokeStyle = rgba(color, alpha);
  c.strokeRect(x, y, w, h);
  const k = Math.min(w, h) * 0.18;
  c.lineWidth = lw * 2.2;
  c.beginPath();
  for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) {
    c.moveTo(cx + dx * k, cy);
    c.lineTo(cx, cy);
    c.lineTo(cx, cy + dy * k);
  }
  c.stroke();
  labelTag(c, x, y, Math.max(40 * u, w * 0.5), color, u);
}

/** Cells of a grid drifting over the screen: each cell has a stable random r and its position. */
function drift(w, h, time, { cw, ch, vx = 0, vy = 0 }) {
  const ox = (time * vx) % cw;
  const oy = (time * vy) % ch;
  const shiftX = Math.floor((time * vx) / cw);
  const shiftY = Math.floor((time * vy) / ch);
  const list = [];
  for (let gy = -1; gy * ch < h + ch; gy += 1) {
    for (let gx = -1; gx * cw < w + cw; gx += 1) {
      const ix = gx - shiftX;
      const iy = gy - shiftY;
      list.push({ gx: ix, gy: iy, x: gx * cw + ox + cw / 2, y: gy * ch + oy + ch / 2, r: hash(ix, iy) });
    }
  }
  return list;
}

/** Simple walking figure: 17 keypoints like COCO, swinging with time. */
function figure(x, y, s, phase) {
  const sw = Math.sin(phase) * 0.35;
  const head = [x, y - s * 1.7];
  const neck = [x, y - s * 1.35];
  const hip = [x, y - s * 0.4];
  const lsh = [x - s * 0.3, y - s * 1.3];
  const rsh = [x + s * 0.3, y - s * 1.3];
  const lel = [lsh[0] - s * 0.15 + Math.sin(phase) * s * 0.2, lsh[1] + s * 0.45];
  const rel = [rsh[0] + s * 0.15 - Math.sin(phase) * s * 0.2, rsh[1] + s * 0.45];
  const lwr = [lel[0] + Math.sin(phase) * s * 0.25, lel[1] + s * 0.4];
  const rwr = [rel[0] - Math.sin(phase) * s * 0.25, rel[1] + s * 0.4];
  const lhp = [x - s * 0.2, hip[1]];
  const rhp = [x + s * 0.2, hip[1]];
  const lkn = [lhp[0] + sw * s, lhp[1] + s * 0.55];
  const rkn = [rhp[0] - sw * s, rhp[1] + s * 0.55];
  const lan = [lkn[0] + sw * s * 0.6, lkn[1] + s * 0.55];
  const ran = [rkn[0] - sw * s * 0.6, rkn[1] + s * 0.55];
  return { head, neck, joints: [lsh, rsh, lel, rel, lwr, rwr, lhp, rhp, lkn, rkn, lan, ran], limbs: [[lsh, rsh], [lsh, lel], [lel, lwr], [rsh, rel], [rel, rwr], [lsh, lhp], [rsh, rhp], [lhp, rhp], [lhp, lkn], [lkn, lan], [rhp, rkn], [rkn, ran]] };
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
    this.items = Array.from({ length: 40 }, () => ({ x: r(), y: r(), z: r(), s: r(), v: r(), h: r(), a: r() }));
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

  pause() { this.running = false; }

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
    BOOST = this.vivid ? (colors.dark ? 2.2 : 2.7) : 1;
    SIZE = this.vivid ? 1.5 : 1;
    this.frames += 1;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.setLineDash([]);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.fillStyle = colors.bg;
    c.fillRect(0, 0, w, h);
    const fn = this[this.kind];
    if (fn) fn.call(this, c, w, h, this.time, colors, Math.max(w, h) / 1600);
    c.setLineDash([]);
  }

  lw(w) { return Math.max(1, w / 1400) * SIZE; }

  /** Objects (rounded shapes) drifting by, each found: a box, corner marks and a tag. */
  detections(c, w, h, time, colors, u) {
    for (const cell of drift(w, h, time, { cw: 300 * u, ch: 240 * u, vx: 14 * u, vy: 3 * u })) {
      if (cell.r < 0.3) continue;
      const bw = (90 + hash(cell.gx, cell.gy, 2) * 110) * u;
      const bh = (70 + hash(cell.gx, cell.gy, 3) * 90) * u;
      const x = cell.x - bw / 2;
      const y = cell.y - bh / 2;
      const color = tone(hash(cell.gx, cell.gy, 4) * 10);
      c.fillStyle = rgba(colors.text, 0.06);
      rr(c, x + bw * 0.08, y + bh * 0.08, bw * 0.84, bh * 0.84, 18 * u);
      c.fill();
      // Boxes appear one after another (a box "found" a moment after the object came).
      const found = (time * 0.4 + cell.r * 3) % 3 > 0.6;
      if (found) detBox(c, x, y, bw, bh, color, u, this.lw(w));
    }
  }

  /** A scanning band goes over a grid; what it passes lights up as boxes. */
  scanner(c, w, h, time, colors, u) {
    const step = 60 * u;
    c.lineWidth = this.lw(w) * 0.6;
    c.strokeStyle = rgba(colors.text, 0.06);
    c.beginPath();
    for (let x = 0; x < w; x += step) { c.moveTo(x, 0); c.lineTo(x, h); }
    for (let y = 0; y < h; y += step) { c.moveTo(0, y); c.lineTo(w, y); }
    c.stroke();
    const scan = ((time * 0.12) % 1.2) * w;
    const grad = c.createLinearGradient(scan - 160 * u, 0, scan, 0);
    grad.addColorStop(0, rgba(colors.accent, 0));
    grad.addColorStop(1, rgba(colors.accent, 0.22));
    c.fillStyle = grad;
    c.fillRect(scan - 160 * u, 0, 160 * u, h);
    c.fillStyle = rgba(colors.accent, 0.5);
    c.fillRect(scan, 0, 2 * u * SIZE, h);
    this.items.slice(0, 18).forEach((it, i) => {
      const x = it.x * w * 0.9;
      const y = it.y * h * 0.85 + 30 * u;
      const bw = (60 + it.s * 120) * u;
      const bh = (50 + it.v * 100) * u;
      const age = scan - x;
      if (age < 0 || age > w * 0.6) return;
      const fade = Math.max(0, 1 - age / (w * 0.6));
      detBox(c, x, y, bw, bh, tone(i), u, this.lw(w), 0.75 * fade);
    });
  }

  /** Moving objects with their track number tags and fading trails. */
  tracks(c, w, h, time, colors, u) {
    this.items.slice(0, 14).forEach((it, i) => {
      const speed = 0.04 + it.v * 0.06;
      const path = (t) => [((it.x + t * speed) % 1.2 - 0.1) * w, (it.y * 0.8 + 0.1) * h + Math.sin(t * 0.8 + it.a * 6) * 60 * u];
      const color = tone(i);
      c.lineWidth = this.lw(w) * 1.4;
      for (let k = 30; k > 0; k -= 1) {
        const [x1, y1] = path(time - k * 0.08);
        const [x2, y2] = path(time - (k - 1) * 0.08);
        if (x2 < x1) continue;
        c.strokeStyle = rgba(color, 0.4 * (1 - k / 30));
        c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
      }
      const [x, y] = path(time);
      const s = (40 + it.s * 50) * u;
      detBox(c, x - s / 2, y - s / 2, s, s, color, u, this.lw(w));
      c.fillStyle = rgba(color, 0.7);
      c.beginPath(); c.arc(x, y, 3 * u * SIZE, 0, Math.PI * 2); c.fill();
    });
  }

  /** Walking figures drawn as pose skeletons. */
  pose(c, w, h, time, colors, u) {
    this.items.slice(0, 9).forEach((it, i) => {
      const s = (70 + it.s * 60) * u;
      const x = ((it.x + time * (0.015 + it.v * 0.02)) % 1.2 - 0.1) * w;
      const y = (0.35 + it.y * 0.6) * h;
      const f = figure(x, y, s, time * 3 + it.a * 6);
      c.lineWidth = this.lw(w) * 2;
      f.limbs.forEach(([p, q], k) => {
        c.strokeStyle = rgba(tone(k % 3 === 0 ? 3 : k % 3 === 1 ? 8 : 1), 0.55);
        c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(q[0], q[1]); c.stroke();
      });
      c.strokeStyle = rgba(colors.text, 0.35);
      c.beginPath(); c.moveTo(f.neck[0], f.neck[1]); c.lineTo(f.head[0], f.head[1]); c.stroke();
      c.fillStyle = rgba('#FF8000', 0.7);
      for (const [jx, jy] of [...f.joints, f.head]) { c.beginPath(); c.arc(jx, jy, 3.2 * u * SIZE, 0, Math.PI * 2); c.fill(); }
      c.lineWidth = this.lw(w);
      c.strokeStyle = rgba(tone(i), 0.35);
      c.strokeRect(x - s * 0.6, y - s * 1.95, s * 1.2, s * 3.1);
    });
  }

  /** Blobs filled with translucent masks and outlined. */
  segments(c, w, h, time, colors, u) {
    for (const cell of drift(w, h, time, { cw: 280 * u, ch: 230 * u, vx: 8 * u, vy: -4 * u })) {
      if (cell.r < 0.35) continue;
      const color = tone(hash(cell.gx, cell.gy, 5) * 10);
      const rad = (50 + cell.r * 50) * u;
      c.beginPath();
      for (let k = 0; k <= 24; k += 1) {
        const a = (k / 24) * Math.PI * 2;
        const wob = 1 + 0.22 * Math.sin(a * 3 + cell.r * 9 + time * 0.6) + 0.12 * Math.cos(a * 5 + cell.gx);
        const px = cell.x + Math.cos(a) * rad * wob;
        const py = cell.y + Math.sin(a) * rad * wob * 0.8;
        if (k) c.lineTo(px, py); else c.moveTo(px, py);
      }
      c.closePath();
      c.fillStyle = rgba(color, 0.16);
      c.fill();
      c.lineWidth = this.lw(w) * 1.4;
      c.strokeStyle = rgba(color, 0.6);
      c.stroke();
    }
  }

  /** Rotated boxes over a top-down scene (ships, planes, cars). */
  rotated(c, w, h, time, colors, u) {
    for (const cell of drift(w, h, time, { cw: 220 * u, ch: 180 * u, vx: 6 * u, vy: 6 * u })) {
      if (cell.r < 0.3) continue;
      const angle = hash(cell.gx, cell.gy, 2) * Math.PI + Math.sin(time * 0.3 + cell.r * 6) * 0.15;
      const bw = (70 + hash(cell.gx, cell.gy, 3) * 70) * u;
      const bh = bw * (0.3 + hash(cell.gx, cell.gy, 4) * 0.25);
      c.save();
      c.translate(cell.x, cell.y);
      c.rotate(angle);
      c.fillStyle = rgba(colors.text, 0.07);
      rr(c, -bw * 0.42, -bh * 0.36, bw * 0.84, bh * 0.72, bh * 0.3);
      c.fill();
      c.lineWidth = this.lw(w) * 1.3;
      const color = tone(hash(cell.gx, cell.gy, 6) * 10);
      c.strokeStyle = rgba(color, 0.65);
      c.strokeRect(-bw / 2, -bh / 2, bw, bh);
      c.restore();
    }
  }

  /** The detection grid: cells with anchor points, the responsible cells' boxes growing out of them. */
  anchors(c, w, h, time, colors, u) {
    const step = 80 * u;
    c.fillStyle = rgba(colors.text, 0.18);
    for (let y = step / 2; y < h; y += step) for (let x = step / 2; x < w; x += step) { c.beginPath(); c.arc(x, y, 1.8 * u * SIZE, 0, Math.PI * 2); c.fill(); }
    this.items.slice(0, 16).forEach((it, i) => {
      const gx = Math.floor(it.x * (w / step));
      const gy = Math.floor(it.y * (h / step));
      const cx = gx * step + step / 2;
      const cy = gy * step + step / 2;
      const grow = Math.min(1, ((time * 0.5 + it.a * 4) % 4) / 1.2);
      const bw = (60 + it.s * 140) * u * grow;
      const bh = (50 + it.v * 120) * u * grow;
      c.fillStyle = rgba(tone(i), 0.18);
      c.fillRect(gx * step, gy * step, step, step);
      c.lineWidth = this.lw(w);
      c.strokeStyle = rgba(tone(i), 0.6);
      c.strokeRect(cx - bw / 2, cy - bh / 2, bw, bh);
      c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx - bw / 2, cy); c.moveTo(cx, cy); c.lineTo(cx, cy - bh / 2); c.stroke();
    });
  }

  /** A heat map of where things are found, warm spots drifting. */
  heatmap(c, w, h, time, colors, u) {
    const step = 40 * u;
    const spots = this.items.slice(0, 7).map((it) => [((it.x + Math.sin(time * 0.1 + it.a * 6) * 0.15) * w), ((it.y + Math.cos(time * 0.08 + it.v * 6) * 0.15) * h), (120 + it.s * 200) * u]);
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        let v = 0;
        for (const [sx, sy, sr] of spots) v += Math.exp(-((x - sx) ** 2 + (y - sy) ** 2) / (2 * sr * sr));
        if (v < 0.08) continue;
        const k = Math.min(1, v);
        const color = k > 0.75 ? '#FF444F' : k > 0.5 ? '#FC6D2F' : k > 0.3 ? '#CCED00' : '#0BDBEB';
        c.fillStyle = rgba(color, 0.08 + k * 0.18);
        c.fillRect(x + 1, y + 1, step - 2, step - 2);
      }
    }
  }

  /** A network: layers of nodes, signals running from the input to the head. */
  network(c, w, h, time, colors, u) {
    const layers = [6, 9, 12, 12, 9, 6, 4];
    const xs = layers.map((_, i) => w * (0.08 + (i / (layers.length - 1)) * 0.84));
    const nodes = layers.map((n, i) => Array.from({ length: n }, (_, k) => [xs[i], h * (0.12 + (k + 0.5) * (0.76 / n))]));
    c.lineWidth = this.lw(w) * 0.6;
    for (let i = 0; i + 1 < nodes.length; i += 1) {
      for (const [x1, y1] of nodes[i]) for (const [x2, y2] of nodes[i + 1]) {
        if (hash(Math.round(y1), Math.round(y2), i) > 0.35) continue;
        c.strokeStyle = rgba(colors.text, 0.07);
        c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
      }
    }
    const pulse = (time * 0.6) % (nodes.length + 1);
    nodes.forEach((layer, i) => layer.forEach(([x, y], k) => {
      const lit = Math.max(0, 1 - Math.abs(pulse - i) * 1.4) * (hash(i, k, Math.floor(time * 0.6)) > 0.4 ? 1 : 0.3);
      c.fillStyle = rgba(lit > 0.2 ? colors.accent : colors.text, 0.18 + lit * 0.6);
      c.beginPath(); c.arc(x, y, (6 + lit * 4) * u * SIZE, 0, Math.PI * 2); c.fill();
    }));
  }

  /** Feature maps: stacks of small squares changing shade, like activations. */
  features(c, w, h, time, colors, u) {
    const tile = 120 * u;
    for (const cell of drift(w, h, time, { cw: tile * 1.5, ch: tile * 1.4, vx: 6 * u })) {
      if (cell.r < 0.25) continue;
      const n = 8;
      const s = tile / n;
      const x0 = cell.x - tile / 2;
      const y0 = cell.y - tile / 2;
      for (let k = 2; k >= 0; k -= 1) {
        c.strokeStyle = rgba(colors.text, 0.15);
        c.lineWidth = this.lw(w) * 0.6;
        c.strokeRect(x0 + k * 8 * u, y0 - k * 8 * u, tile, tile);
      }
      for (let yy = 0; yy < n; yy += 1) for (let xx = 0; xx < n; xx += 1) {
        const v = 0.5 + 0.5 * Math.sin(xx * 0.9 + yy * 0.7 + time * 1.2 + cell.r * 9);
        c.fillStyle = rgba(colors.accent, v * 0.3);
        c.fillRect(x0 + xx * s, y0 + yy * s, s - 1, s - 1);
      }
    }
  }

  /** Precision–recall curves drawing themselves on a chart. */
  curves(c, w, h, time, colors, u) {
    const x0 = w * 0.1; const y0 = h * 0.85; const cw = w * 0.8; const ch = h * 0.7;
    c.lineWidth = this.lw(w);
    c.strokeStyle = rgba(colors.text, 0.2);
    c.beginPath(); c.moveTo(x0, y0 - ch); c.lineTo(x0, y0); c.lineTo(x0 + cw, y0); c.stroke();
    c.strokeStyle = rgba(colors.text, 0.06);
    for (let k = 1; k < 5; k += 1) { c.beginPath(); c.moveTo(x0, y0 - (ch * k) / 5); c.lineTo(x0 + cw, y0 - (ch * k) / 5); c.stroke(); }
    const progress = (time * 0.15) % 1.3;
    for (let i = 0; i < 6; i += 1) {
      const q = 0.55 + hash(i, 1) * 0.4;
      c.strokeStyle = rgba(tone(i), 0.6);
      c.lineWidth = this.lw(w) * 1.6;
      c.beginPath();
      for (let k = 0; k <= 60; k += 1) {
        const r = k / 60;
        if (r > progress) break;
        const p = Math.min(1, q + (1 - q) * (1 - r) ** 0.4) * (1 - r ** (6 + i * 2));
        const x = x0 + r * cw;
        const y = y0 - p * ch;
        if (k) c.lineTo(x, y); else c.moveTo(x, y);
      }
      c.stroke();
    }
  }

  /** A confusion matrix filling in, the diagonal strongest. */
  confusion(c, w, h, time, colors, u) {
    const n = 10;
    const size = Math.min(w, h) * 0.75;
    const s = size / n;
    const x0 = (w - size) / 2;
    const y0 = (h - size) / 2;
    for (let r = 0; r < n; r += 1) for (let k = 0; k < n; k += 1) {
      const base = r === k ? 0.7 + hash(r, k) * 0.3 : hash(r, k, 3) ** 3 * 0.4;
      const v = base * (0.6 + 0.4 * Math.sin(time * 0.8 + r * 0.7 + k * 0.4));
      c.fillStyle = rgba(r === k ? colors.accent : '#FF444F', 0.04 + v * 0.3);
      c.fillRect(x0 + k * s + 1, y0 + r * s + 1, s - 2, s - 2);
    }
  }

  /** Training: loss curves falling and mAP rising, epoch after epoch. */
  training(c, w, h, time, colors, u) {
    const epochs = 60;
    const done = Math.floor((time * 4) % (epochs + 20));
    const x0 = w * 0.08; const cw = w * 0.84; const top = h * 0.12; const ch = h * 0.76;
    c.strokeStyle = rgba(colors.text, 0.12);
    c.lineWidth = this.lw(w) * 0.6;
    for (let e = 0; e <= epochs; e += 10) { const x = x0 + (e / epochs) * cw; c.beginPath(); c.moveTo(x, top); c.lineTo(x, top + ch); c.stroke(); }
    const series = [
      [(e) => 0.9 * Math.exp(-e / 14) + 0.12 + 0.03 * Math.sin(e * 1.3), '#FF444F'],
      [(e) => 0.7 * Math.exp(-e / 18) + 0.18 + 0.025 * Math.sin(e * 0.9 + 1), '#FC6D2F'],
      [(e) => 0.92 * (1 - Math.exp(-e / 16)) + 0.02 * Math.sin(e * 1.1), '#00DFB7'],
      [(e) => 0.7 * (1 - Math.exp(-e / 20)) + 0.02 * Math.sin(e * 0.7 + 2), '#0BDBEB'],
    ];
    for (const [f, color] of series) {
      c.strokeStyle = rgba(color, 0.65);
      c.lineWidth = this.lw(w) * 1.8;
      c.beginPath();
      for (let e = 0; e <= Math.min(done, epochs); e += 1) {
        const x = x0 + (e / epochs) * cw;
        const y = top + ch * (1 - Math.max(0, Math.min(1, f(e))));
        if (e) c.lineTo(x, y); else c.moveTo(x, y);
      }
      c.stroke();
    }
  }

  /** Class score bars rising and falling (classification). */
  classes(c, w, h, time, colors, u) {
    const n = 14;
    const gap = w / n;
    for (let i = 0; i < n; i += 1) {
      const v = 0.15 + 0.75 * (0.5 + 0.5 * Math.sin(time * (0.5 + hash(i) * 0.6) + i * 1.7)) ** 2;
      const bh = v * h * 0.7;
      const x = i * gap + gap * 0.2;
      c.fillStyle = rgba(tone(i), 0.22);
      c.fillRect(x, h * 0.88 - bh, gap * 0.6, bh);
      c.fillStyle = rgba(tone(i), 0.6);
      c.fillRect(x, h * 0.88 - bh, gap * 0.6, 4 * u * SIZE);
    }
  }

  /** A radar sweep: blips found as the beam passes, boxed. */
  radar(c, w, h, time, colors, u) {
    const cx = w / 2; const cy = h / 2; const R = Math.hypot(w, h) * 0.55;
    c.strokeStyle = rgba(colors.text, 0.1);
    c.lineWidth = this.lw(w) * 0.7;
    for (let k = 1; k <= 6; k += 1) { c.beginPath(); c.arc(cx, cy, (R * k) / 6, 0, Math.PI * 2); c.stroke(); }
    const angle = (time * 0.5) % (Math.PI * 2);
    c.fillStyle = rgba(colors.accent, 0.08);
    c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, R, angle - 0.5, angle); c.closePath(); c.fill();
    this.items.slice(0, 22).forEach((it, i) => {
      const a = it.a * Math.PI * 2;
      const d = (0.15 + it.x * 0.8) * R * 0.75;
      let diff = angle - a; while (diff < 0) diff += Math.PI * 2;
      const fade = Math.max(0, 1 - diff / 4);
      if (fade <= 0) return;
      const x = cx + Math.cos(a) * d; const y = cy + Math.sin(a) * d;
      const s = (24 + it.s * 30) * u;
      c.lineWidth = this.lw(w);
      c.strokeStyle = rgba(tone(i), 0.7 * fade);
      c.strokeRect(x - s / 2, y - s / 2, s, s);
    });
  }

  /** Falling columns of scores and coordinates. */
  datarain(c, w, h, time, colors, u) {
    const col = 26 * u * SIZE;
    const cols = Math.ceil(w / col);
    for (let i = 0; i < cols; i += 1) {
      const speed = 60 + hash(i, 7) * 120;
      const head = ((time * speed * u + hash(i) * h * 2) % (h * 1.6)) - h * 0.3;
      for (let k = 0; k < 16; k += 1) {
        const y = head - k * col * 0.9;
        if (y < -col || y > h) continue;
        const a = (1 - k / 16) * 0.4;
        c.fillStyle = rgba(k === 0 ? colors.accent : colors.text, a);
        const len = (6 + hash(i, k, Math.floor(time * 2)) * 12) * u;
        c.fillRect(i * col + 4 * u, y, len, 3.5 * u * SIZE);
      }
    }
  }
}
