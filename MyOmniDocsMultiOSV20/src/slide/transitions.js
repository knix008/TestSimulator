// The change from one slide to the next. Three sorts: what uncovers the new slide with a mask, what moves
// the two slides about (both work on the page's own elements), and what draws them as pictures on a canvas
// (folds, curtains, shards, waves). A video and a moving picture use the canvas for all of them.
import { effectOf, maskPath, noise, transitionOf } from './effects.js';

const smooth = (t) => t * t * (3 - 2 * t);
const clamp = (t, a = 0, b = 1) => Math.max(a, Math.min(b, t));
const optionOf = (tr) => tr.option || transitionOf(tr.type)?.opts?.[0] || '';
const dirOf = (tr) => tr.dir || transitionOf(tr.type)?.dirs?.[0] || 'l';
/** The side a slide comes from as a step (-1, 0, 1). */
const step = (d) => [d.includes('l') ? -1 : d.includes('r') ? 1 : 0, d.includes('u') ? -1 : d.includes('d') ? 1 : 0];

/** Uncovered by a mask: kind → [mask, option]. */
const MASK = {
  wipe: (tr) => ['wipe', dirOf(tr)],
  split: (tr) => ['barn', optionOf(tr)],
  randomBars: (tr) => ['randombar', optionOf(tr)],
  shape: (tr) => { const o = optionOf(tr); return ['circle', 'diamond', 'plus'].includes(o) ? [o, 'out'] : ['box', o]; },
  strips: (tr) => ['strips', { ul: 'upLeft', ur: 'upRight', dl: 'downLeft', dr: 'downRight' }[dirOf(tr)]],
  wedge: () => ['wedge', ''],
  clock: (tr) => ['wheel', { clockwise: 1, counter: 'counter' }[optionOf(tr)] ?? optionOf(tr)],
  checker: (tr) => ['checkerboard', optionOf(tr)],
  blinds: (tr) => ['blinds', optionOf(tr)],
  dissolve: () => ['dissolve', ''],
};

const at = (o = {}) => ({ x: 0, y: 0, s: 1, r: 0, o: 1, ...o });
/** Moved about: (p, option, side) → { a, b, over: the one on top, back }: places in parts of the slide. */
const MOVE = {
  cut: (p, o) => ({ a: at({ o: o === 'black' && p < 1 ? 0 : 1 }), b: at({ o: p >= 1 || o !== 'black' ? 1 : 0 }), back: '#000' }),
  fade: (p, o) => (o === 'black' ? { a: at({ o: clamp(1 - p * 2) }), b: at({ o: clamp(p * 2 - 1) }), back: '#000' } : { a: at(), b: at({ o: p }) }),
  push: (p, o, [x, y]) => { const k = smooth(p); return { a: at({ x: -x * k, y: -y * k }), b: at({ x: x * (1 - k), y: y * (1 - k) }) }; },
  pan: (p, o, side) => MOVE.push(p, o, side),
  cover: (p, o, [x, y]) => { const k = 1 - smooth(p); return { a: at(), b: at({ x: x * k, y: y * k }), shade: true }; },
  uncover: (p, o, [x, y]) => { const k = smooth(p); return { a: at({ x: -x * k, y: -y * k }), b: at(), over: 'a', shade: true }; },
  reveal: (p, o, [x]) => (o === 'black' ? { a: at({ o: clamp(1 - p * 2.2), x: -x * 0.05 * p }), b: at({ o: clamp(p * 2 - 1), x: x * 0.05 * (1 - p) }), back: '#000' } : { a: at({ o: clamp(1 - p * 1.6), x: -x * 0.05 * p }), b: at({ o: clamp(p * 1.6 - 0.4), x: x * 0.05 * (1 - p) }), back: '#fff' }),
  flash: (p) => ({ a: at({ o: p < 0.3 ? 1 : 0 }), b: at({ o: p < 0.3 ? 0 : clamp((p - 0.3) / 0.7) }), back: '#fff' }),
  news: (p) => ({ a: at(), b: at({ s: Math.max(0.01, p), r: 720 * (1 - p) * -1 }) }),
  zoom: (p, o) => { const k = smooth(p); return o === 'out' ? { a: at({ s: 1 - k * 0.8, o: 1 - k }), b: at(), over: 'a' } : { a: at({ s: 1 + k * 0.6, o: 1 - k }), b: at({ s: 0.4 + 0.6 * k, o: k }) }; },
  flyThrough: (p, o) => {
    const out = /^out/.test(o); let k = smooth(p);
    if (/Bounce$/.test(o)) k = p < 0.75 ? smooth(p / 0.75) * 1.06 : 1.06 - 0.06 * smooth((p - 0.75) / 0.25);
    return { a: at({ s: out ? 1 - 0.5 * k : 1 + 1.2 * k, o: clamp(1 - k * 1.5) }), b: at({ s: out ? 1.8 - 0.8 * k : 0.4 + 0.6 * k, o: clamp(k * 1.5) }), back: '#fff' };
  },
};

// ───────────────────────── pictures in space

/** A picture on a bent sheet: `f(u, v)` gives each corner's [x, y, light]; `nx` × `ny` patches. */
function mesh(g, img, nx, ny, f) {
  const iw = img.width; const ih = img.height;
  const pts = [];
  for (let j = 0; j <= ny; j += 1) for (let i = 0; i <= nx; i += 1) pts.push(f(i / nx, j / ny));
  const m0 = g.getTransform();
  for (let j = 0; j < ny; j += 1) for (let i = 0; i < nx; i += 1) {
    const p = pts[j * (nx + 1) + i]; const q = pts[j * (nx + 1) + i + 1]; const r = pts[(j + 1) * (nx + 1) + i];
    if (!p || !q || !r) continue;
    const sw = iw / nx; const sh = ih / ny;
    g.setTransform(m0);
    g.transform((q[0] - p[0]) / sw, (q[1] - p[1]) / sw, (r[0] - p[0]) / sh, (r[1] - p[1]) / sh, p[0], p[1]);
    g.drawImage(img, i * sw, j * sh, sw, sh, 0, 0, sw + 0.7, sh + 0.7);
    const light = p[2] ?? 0;
    if (Math.abs(light) > 0.01) { g.fillStyle = light > 0 ? `rgba(255,255,255,${Math.min(0.8, light)})` : `rgba(0,0,0,${Math.min(0.85, -light)})`; g.fillRect(0, 0, sw + 0.7, sh + 0.7); }
  }
  g.setTransform(m0);
}
/** A point in space (from the slide's middle, px; z away from the eye) on the screen. */
const look = (W, H, far = 1.7) => { const D = W * far; return (x, y, z) => { const s = D / Math.max(D * 0.05, D + z); return [W / 2 + x * s, H / 2 + y * s]; }; };
/** A whole slide turned about an upright (`axis` 'y') or level line at `hinge` (px from the middle), `push`ed away. */
function plate(g, img, W, H, angle, { axis = 'y', hinge = 0, hingeZ = 0, dx = 0, dy = 0, dz = 0, light = 0, u0 = 0, u1 = 1, v0 = 0, v1 = 1, far } = {}) {
  const see = look(W, H, far); const c = Math.cos(angle); const s = Math.sin(angle);
  const part = u0 > 0 || u1 < 1 || v0 > 0 || v1 < 1 ? crop(img, u0, v0, u1, v1) : img;
  const x0 = (u0 - 0.5) * W; const y0 = (v0 - 0.5) * H; const w = (u1 - u0) * W; const h = (v1 - v0) * H;
  mesh(g, part, axis === 'y' ? 32 : 1, axis === 'y' ? 1 : 24, (u, v) => {
    const x = x0 + u * w; const y = y0 + v * h;
    if (axis === 'y') return [...see(hinge + (x - hinge) * c + hingeZ * s + dx, y + dy, (x - hinge) * s - hingeZ * c + hingeZ + dz), light];
    return [...see(x + dx, hinge + (y - hinge) * c + hingeZ * s + dy, (y - hinge) * s - hingeZ * c + hingeZ + dz), light];
  });
}
function crop(img, u0, v0, u1, v1) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * (u1 - u0))); c.height = Math.max(1, Math.round(img.height * (v1 - v0)));
  c.getContext('2d').drawImage(img, -img.width * u0, -img.height * v0);
  return c;
}
const whole = (g, img, W, H, alpha = 1) => { if (alpha <= 0) return; g.globalAlpha = alpha; g.drawImage(img, 0, 0, W, H); g.globalAlpha = 1; };
const black = (g, W, H, c = '#000') => { g.fillStyle = c; g.fillRect(0, 0, W, H); };
/** Pieces (cells of a path) that fly: fn(i, j, cx, cy) → { x, y, r, s, o } for each. */
function tiles(g, img, W, H, cols, rows, fn, cell = null) {
  const w = W / cols; const h = H / rows;
  for (let j = 0; j < rows; j += 1) for (let i = 0; i < cols; i += 1) {
    const m = fn(i, j, (i + 0.5) / cols, (j + 0.5) / rows);
    if (!m || m.o === 0 || m.sx === 0) continue;
    g.save();
    g.globalAlpha = m.o ?? 1;
    g.translate((i + 0.5) * w + (m.x ?? 0), (j + 0.5) * h + (m.y ?? 0));
    g.rotate(m.r ?? 0);
    g.scale(m.sx ?? m.s ?? 1, m.sy ?? m.s ?? 1);
    if (cell) { g.beginPath(); cell(g, w, h, i, j); g.clip(); g.drawImage(img, ((i - 0.5) / cols) * img.width, ((j - 0.5) / rows) * img.height, (2 * img.width) / cols, (2 * img.height) / rows, -w, -h, 2 * w, 2 * h); }
    else g.drawImage(img, (i / cols) * img.width, (j / rows) * img.height, img.width / cols, img.height / rows, -w / 2, -h / 2, w + 0.6, h + 0.6);
    g.restore();
  }
}
const diamondCell = (g, w, h) => { g.moveTo(0, -h); g.lineTo(w, 0); g.lineTo(0, h); g.lineTo(-w, 0); g.closePath(); };
const hexCell = (g, w, h) => { const rx = w * 0.68; const ry = h * 0.68; for (let k = 0; k < 6; k += 1) g[k ? 'lineTo' : 'moveTo'](Math.cos((Math.PI * k) / 3) * rx, Math.sin((Math.PI * k) / 3) * ry); g.closePath(); };

/** A sheet rolled up along a slanted line that travels across it (page curl, peel off). */
function curl(g, img, W, H, p, side, { up = 0.25, part = 0 } = {}) {
  const R = W * 0.09; const reach = W * (1 + up * (H / W)) + Math.PI * R;
  const line = W - p * reach; // how far the sheet still lies flat (measured from the left)
  mesh(g, img, 60, 8, (u, v) => {
    const lean = (v - 0.5) * up * H * 0.35;
    let x = u * W; const y = v * H; const start = line + lean;
    let light = 0; let dy = 0;
    if (part && x < W / 2) return [side < 0 ? W - x : x, y, 0];
    if (x > start) {
      const a = (x - start) / R;
      if (a < Math.PI) { x = start + Math.sin(a) * R; light = a > 1.2 ? 0.25 : -Math.sin(a) * 0.35; dy = -(1 - Math.cos(a)) * R * 0.25; } else { x = start - (x - start - Math.PI * R); light = 0.3; dy = -R * 0.5; }
    }
    return [side < 0 ? W - x : x, y + dy, light];
  });
}

/** Drawn as pictures: (g, a, b, p, W, H, { o, d, x, y }). */
const DRAW = {
  fallOver(g, a, b, p, W, H, { x }) { whole(g, b, W, H); const k = p * p; g.save(); g.translate(x > 0 ? W : 0, H); g.rotate((x > 0 ? 1 : -1) * k * Math.PI * 0.52); g.translate(x > 0 ? -W : 0, -H); whole(g, a, W, H); g.restore(); },
  drape(g, a, b, p, W, H, { x }) {
    whole(g, b, W, H);
    const k = smooth(p);
    mesh(g, a, 48, 10, (u, v) => { const n = x < 0 ? 1 - u : u; const lift = clamp(k * 2.2 - n * 0.9 - (1 - v) * 0.25); const fold = Math.sin(u * 26 + v * 3) * lift * 0.5; return [u * W - (x < 0 ? -1 : 1) * lift * W * 1.15 + fold * 12, v * H - lift * H * (0.15 + 0.3 * n), fold * -0.6]; });
  },
  curtains(g, a, b, p, W, H) {
    whole(g, b, W, H);
    const k = smooth(clamp((p - 0.08) / 0.92)); const red = smooth(clamp(p / 0.08));
    for (const s of [-1, 1]) {
      const half = s < 0 ? crop(a, 0, 0, 0.5, 1) : crop(a, 0.5, 0, 1, 1);
      mesh(g, half, 40, 8, (u, v) => { const n = s < 0 ? 1 - u : u; const w = (W / 2) * (1 - k); const wave = Math.sin(n * (12 + k * 30)) * (0.12 + k * 0.5) * red; const e = n * w + W * 0.04 * k * Math.sin(v * Math.PI) * (1 - n); return [s < 0 ? w - e : W - w + e, v * H, -0.25 * red + wave * 0.5]; });
    }
  },
  wind(g, a, b, p, W, H, { x }) {
    whole(g, b, W, H);
    mesh(g, a, 56, 6, (u, v) => { const n = x < 0 ? u : 1 - u; const k = clamp(p * 1.9 - n * 0.8); const wave = Math.sin(u * 14 - p * 22 + v * 1.5) * k; return [u * W - x * k * k * W * 1.3, v * H + wave * H * 0.09 - k * k * H * 0.12, wave * 0.35]; });
  },
  prestige(g, a, b, p, W, H) {
    black(g, W, H, '#111');
    const k = smooth(p);
    for (const [img, o, t] of [[b, k, 1 - k], [a, 1 - k, k]]) { g.globalAlpha = clamp(o * 1.3); mesh(g, img, 30, 1, (u, v) => { const a1 = t * Math.PI; const z = Math.sin(u * Math.PI * 3 + a1) * t; return [W / 2 + (u - 0.5) * W * (1 - t * 0.85) * Math.cos(a1 * 0.3), H / 2 + (v - 0.5) * H * (1 - z * 0.35), z * 0.4]; }); g.globalAlpha = 1; }
  },
  fracture(g, a, b, p, W, H) {
    whole(g, b, W, H);
    const k = p * p;
    tiles(g, a, W, H, 10, 7, (i, j, u, v) => { const n = noise(i * 31 + j, 5); const t = clamp(k * 1.35 - n * 0.2); return { x: (u - 0.5) * W * t * 1.3, y: (v - 0.5) * H * t + t * t * H * 1.1, r: (n - 0.5) * 5 * t, s: 1 + t * 0.5, o: clamp(1.4 - t) }; }, (c, w, h, i, j) => {
      const q = (x, y) => [w * (x + (noise((i + x) * 17 + (j + y) * 57, 9) - 0.5) * 0.7 - 0.5), h * (y + (noise((i + x) * 37 + (j + y) * 11, 2) - 0.5) * 0.7 - 0.5)];
      c.moveTo(...q(0, 0)); c.lineTo(...q(1, 0)); c.lineTo(...q(1, 1)); c.lineTo(...q(0, 1)); c.closePath();
    });
  },
  crush(g, a, b, p, W, H) {
    whole(g, b, W, H);
    const k = smooth(clamp(p / 0.75)); const out = clamp((p - 0.7) / 0.3);
    mesh(g, a, 18, 12, (u, v) => { const n = noise(Math.round(u * 18) * 19 + Math.round(v * 12), 4) - 0.5; const s = 1 - k * 0.82; const r = Math.hypot(u - 0.5, v - 0.5); return [W / 2 + (u - 0.5) * W * s * (1 - r * k * 0.5) + n * k * W * 0.06 + out * out * W * 0.9, H / 2 + (v - 0.5) * H * s * (1 - r * k * 0.5) + n * k * H * 0.1 + out * out * H * 0.5, n * k * 1.1]; });
  },
  peelOff(g, a, b, p, W, H, { x }) { whole(g, b, W, H); curl(g, a, W, H, p, x < 0 ? 1 : -1, { up: 0.9 }); },
  pageCurl(g, a, b, p, W, H, { o, x }) {
    const side = x < 0 ? 1 : -1;
    if (o === 'single') { whole(g, b, W, H); curl(g, a, W, H, p, side); return; }
    // Like a book: the page turns over the middle and the new slide is on its back.
    whole(g, p < 1 ? a : b, W, H);
    const half = side > 0 ? [0.5, 1] : [0, 0.5];
    const under = crop(b, half[0], 0, half[1], 1); g.drawImage(under, half[0] * W, 0, W / 2, H);
    const angle = smooth(p) * Math.PI;
    if (angle < Math.PI / 2) plate(g, a, W, H, side * -angle, { u0: half[0], u1: half[1], light: -angle * 0.25, far: 2.6 });
    else { const rest = side > 0 ? [0, 0.5] : [0.5, 1]; plate(g, b, W, H, side * (Math.PI - angle), { u0: rest[0], u1: rest[1], light: -(Math.PI - angle) * 0.25, far: 2.6 }); }
  },
  airplane(g, a, b, p, W, H, { x }) {
    whole(g, b, W, H);
    const fold = smooth(clamp(p / 0.5)); const fly = clamp((p - 0.45) / 0.55); const s = (x < 0 ? -1 : 1);
    mesh(g, a, 20, 20, (u, v) => {
      let y = (v - 0.5) * H; let px = (u - 0.5) * W;
      const tip = (s > 0 ? u : 1 - u); // the nose
      y *= 1 - fold * (0.35 + 0.6 * tip); px *= 1 - fold * 0.35;
      const size = 1 - fly * 0.75; const tilt = -fly * 0.5 * s;
      return [W / 2 + (px * Math.cos(tilt) - y * Math.sin(tilt)) * size + s * fly * fly * W * 0.95, H / 2 + (px * Math.sin(tilt) + y * Math.cos(tilt)) * size - fly * fly * H * 0.75 + Math.sin(fly * 3) * H * 0.06, -Math.abs(v - 0.5) * fold * 0.8 + (v < 0.5 ? 0.15 : 0) * fold];
    });
  },
  origami(g, a, b, p, W, H, { x }) {
    whole(g, b, W, H);
    const k = smooth(p); const n = 6; const s = x < 0 ? -1 : 1;
    mesh(g, a, n * 5, 10, (u, v) => { const f = (u * n) % 1; const odd = Math.floor(u * n) % 2; const z = (odd ? 1 - f : f) * k; const w = W * (1 - k * 0.94); const left = s > 0 ? W * k * 0.97 : 0; return [left + u * w, H / 2 + (v - 0.5) * H * (1 - z * 0.25) * (1 - k * 0.5 * k), (odd ? -0.4 : 0.15) * k]; });
  },
  ripple(g, a, b, p, W, H, { o, d }) {
    const [cx, cy] = d && o !== 'center' ? [d.includes('l') ? 0 : W, d.includes('u') ? 0 : H] : [W / 2, H / 2];
    const R = Math.hypot(W, H); const front = p * R * 1.15;
    const wave = (u, v) => { const x = u * W; const y = v * H; const r = Math.hypot(x - cx, y - cy) || 1; const near = Math.exp(-(((r - front) / (R * 0.09)) ** 2)); const k = Math.sin((r - front) / (R * 0.02)) * near * R * 0.014; return [x + ((x - cx) / r) * k, y + ((y - cy) / r) * k, (k / (R * 0.014)) * 0.18]; };
    mesh(g, a, 40, 24, wave);
    g.save(); g.beginPath(); g.arc(cx, cy, Math.max(0.1, front), 0, Math.PI * 2); g.clip(); mesh(g, b, 40, 24, wave); g.restore();
  },
  honeycomb(g, a, b, p, W, H) {
    black(g, W, H, '#0c0c0c');
    const s = smooth(p); g.save(); g.translate(W / 2, H / 2); g.rotate((s - 0.5) * 0.5 * Math.sin(p * Math.PI)); const z = 1 + Math.sin(p * Math.PI) * 0.6; g.scale(z, z); g.translate(-W / 2, -H / 2);
    const each = (img, show) => tiles(g, img, W, H, 12, 8, (i, j, u, v) => { const r = Math.hypot(u - 0.5, v - 0.5) * 1.3 + noise(i * 7 + j * 13, 6) * 0.25; const k = show ? clamp(p * 2.4 - 1 - r * 0.6) : clamp(p * 2.4 - r); return { s: show ? k : 1 - k, r: (show ? 1 - k : k) * 1.2 }; }, hexCell);
    if (p < 0.02) whole(g, a, W, H); else if (p > 0.98) whole(g, b, W, H); else { each(a, false); each(b, true); }
    g.restore();
  },
  glitter(g, a, b, p, W, H, { o, x, y }) {
    const n = (u, v) => (x ? (x < 0 ? u : 1 - u) : y < 0 ? v : 1 - v);
    const cell = o === 'hexagon' ? hexCell : diamondCell;
    whole(g, a, W, H);
    if (p <= 0) return;
    const k = (i, j, u, v) => clamp((p * 1.5 - n(u, v)) / 0.5 - noise(i * 13 + j * 7, 8) * 0.35);
    tiles(g, b, W, H, 24, 14, (i, j, u, v) => { const t = k(i, j, u, v); return t > 0 ? { s: t, sx: Math.abs(Math.cos((1 - t) * Math.PI * 1.5)), sy: t } : null; }, cell);
    if (p > 0.9) whole(g, b, W, H, (p - 0.9) * 10);
  },
  vortex(g, a, b, p, W, H, { x, y }) {
    black(g, W, H);
    const turn = (img, t, o) => tiles(g, img, W, H, 32, 20, (i, j, u, v) => { const r = noise(i * 5 + j * 17, 3); const k = clamp(t * 1.5 - r * 0.5); const an = k * k * 7; const dx = (u - 0.5) * W; const dy = (v - 0.5) * H; const f = 1 - k * 0.75; return { x: (dx * Math.cos(an) - dy * Math.sin(an)) * f - dx - x * k * W * 0.15, y: (dx * Math.sin(an) + dy * Math.cos(an)) * f - dy - y * k * H * 0.15, r: an, s: 1 - k * 0.6, o: o * (1 - k * 0.9) }; });
    if (p < 0.5) turn(a, p * 2, 1); else turn(b, (1 - p) * 2, 1);
  },
  shred(g, a, b, p, W, H, { o }) {
    black(g, W, H);
    const inwards = /In$/.test(o); const strip = /^strips/.test(o); const n = strip ? [1, 18] : [16, 9];
    const fly = (img, t) => tiles(g, img, W, H, strip ? n[1] : n[0], strip ? 1 : n[1], (i, j, u, v) => { const q = noise(i * 23 + j * 3, 12); const k = clamp(t * 1.3 - q * 0.3); const z = inwards ? 1 - k * 0.8 : 1 + k * 3; return { x: (u - 0.5) * W * (z - 1) * 1.1, y: (v - 0.5) * H * (z - 1), s: z, r: (q - 0.5) * k * 2, o: 1 - k }; });
    if (p < 0.5) fly(a, p * 2); else fly(b, (1 - p) * 2);
  },
  switch(g, a, b, p, W, H, { x }) {
    black(g, W, H);
    const k = smooth(p); const s = Math.sin(k * Math.PI);
    const draw = [() => plate(g, a, W, H, -x * s * 0.6, { dx: -x * s * W * 0.5, dz: k * W * 0.7 * s + k * W * 0.2, light: -k * 0.6 }), () => plate(g, b, W, H, x * s * 0.6, { dx: x * s * W * 0.5, dz: (1 - k) * W * 0.9, light: -(1 - k) * 0.6 })];
    if (k < 0.5) draw.reverse(); draw.forEach((f) => f());
  },
  flip(g, a, b, p, W, H, { x }) { black(g, W, H); const an = smooth(p) * Math.PI; if (an < Math.PI / 2) plate(g, a, W, H, x * an, { dz: Math.sin(an) * W * 0.25, light: -an * 0.2 }); else plate(g, b, W, H, x * (an - Math.PI), { dz: Math.sin(an) * W * 0.25, light: -(Math.PI - an) * 0.2 }); },
  gallery(g, a, b, p, W, H, { x }) {
    black(g, W, H, '#151515');
    const k = smooth(p); const z = Math.sin(k * Math.PI) * W * 0.5; const floor = g.createLinearGradient(0, H * 0.75, 0, H); floor.addColorStop(0, '#151515'); floor.addColorStop(1, '#333'); g.fillStyle = floor; g.fillRect(0, H * 0.75, W, H * 0.25);
    for (const [img, t] of [[a, -k], [b, 1 - k]]) plate(g, img, W, H, -x * t * 0.9, { dx: x * t * W * 1.15, dz: z + Math.abs(t) * W * 0.3, light: -Math.abs(t) * 0.4 });
  },
  cube(g, a, b, p, W, H, dir) { solid(g, a, b, p, W, H, dir, 1); },
  box(g, a, b, p, W, H, dir) { solid(g, a, b, p, W, H, dir, -1); },
  rotate(g, a, b, p, W, H, { x, y }) {
    black(g, W, H, '#fff');
    const an = smooth(p) * Math.PI; const axis = x ? 'y' : 'x'; const s = x || y;
    if (an < Math.PI / 2) plate(g, a, W, H, s * an, { axis, light: 0 }); else plate(g, b, W, H, s * (an - Math.PI), { axis });
  },
  orbit(g, a, b, p, W, H, { x, y }) {
    black(g, W, H, '#fff');
    const k = smooth(p); const R = (x ? W : H) * 0.6; const axis = x ? 'y' : 'x'; const s = x || y;
    const one = (img, t) => { g.globalAlpha = clamp(1 - Math.abs(t) * 1.1); plate(g, img, W, H, s * t * -1.2, { axis, dx: x ? s * Math.sin(t * 1.5) * R : 0, dy: x ? 0 : s * Math.sin(t * 1.5) * R, dz: (1 - Math.cos(t * 1.5)) * R }); g.globalAlpha = 1; };
    if (k < 0.5) { one(b, 1 - k); one(a, -k); } else { one(a, -k); one(b, 1 - k); }
  },
  doors(g, a, b, p, W, H, { o }) {
    black(g, W, H); const k = smooth(p); const an = k * Math.PI * 0.55;
    g.globalAlpha = clamp(0.3 + k); plate(g, b, W, H, 0, { dz: (1 - k) * W * 1.2 }); g.globalAlpha = clamp(1.6 - k * 1.6);
    halves(g, a, W, H, o !== 'horizontal', an, k);
    g.globalAlpha = 1;
  },
  window(g, a, b, p, W, H, { o }) {
    black(g, W, H, '#fff'); const k = smooth(p); const up = o !== 'horizontal';
    whole(g, b, W, H, clamp(k * 1.5));
    const an = k * Math.PI * 0.5;
    g.globalAlpha = clamp(2 - k * 2);
    if (up) { plate(g, a, W, H, -an, { u0: 0, u1: 0.5, hinge: -W / 2 }); plate(g, a, W, H, an, { u0: 0.5, u1: 1, hinge: W / 2 }); } else { plate(g, a, W, H, -an, { axis: 'x', v0: 0, v1: 0.5, hinge: -H / 2 }); plate(g, a, W, H, an, { axis: 'x', v0: 0.5, v1: 1, hinge: H / 2 }); }
    g.globalAlpha = 1;
  },
  ferris(g, a, b, p, W, H, { x }) {
    black(g, W, H, '#fff'); const k = smooth(p); const R = H * 1.4;
    for (const [img, t] of [[a, -k], [b, 1 - k]]) { const an = x * t * 1.1; g.save(); g.translate(W / 2, H / 2 + R); g.rotate(an); g.translate(0, -R); g.rotate(-an * 0.5); g.translate(-W / 2, -H / 2); whole(g, img, W, H); g.restore(); }
  },
  conveyor(g, a, b, p, W, H, { x }) {
    black(g, W, H, '#fff'); const k = smooth(p); const dip = Math.sin(Math.min(1, p * 1.2) * Math.PI) * 0.35;
    for (const [img, t] of [[a, -k], [b, 1 - k]]) plate(g, img, W, H, x * dip * 0.9, { dx: x * t * W * 1.15, dz: dip * W * 0.5 });
  },
  comb(g, a, b, p, W, H, { o }) {
    whole(g, a, W, H); const k = 1 - smooth(p); const n = 10;
    for (let i = 0; i < n; i += 1) { const s = i % 2 ? 1 : -1; if (o === 'vertical') g.drawImage(b, (i / n) * b.width, 0, b.width / n, b.height, (i / n) * W, s * k * H, W / n + 0.5, H); else g.drawImage(b, 0, (i / n) * b.height, b.width, b.height / n, s * k * W, (i / n) * H, W, H / n + 0.5); }
  },
};
/** Two faces of a turning block, seen from outside (1) or inside (-1). */
function solid(g, a, b, p, W, H, { x, y }, out) {
  black(g, W, H);
  const k = smooth(p); const an = (k * Math.PI) / 2; const axis = x ? 'y' : 'x'; const s = x || y; const R = (x ? W : H) / 2; const away = Math.sin(k * Math.PI) * W * 0.25;
  const face = (img, t) => {
    // The face's middle lies R from the block's middle; the block turns.
    const see = look(W, H); const c = Math.cos(t); const q = Math.sin(t);
    mesh(g, img, axis === 'y' ? 32 : 1, axis === 'y' ? 1 : 24, (u, v) => {
      const m = axis === 'y' ? (u - 0.5) * W : (v - 0.5) * H; const other = axis === 'y' ? (v - 0.5) * H : (u - 0.5) * W;
      const r = -R * out; const pos = m * c - r * q * out; const z = m * q * out + r * c - r + away;
      return [...(axis === 'y' ? see(pos, other, z) : see(other, pos, z)), -Math.abs(t) * 0.35];
    });
  };
  if (k < 0.5) { face(b, s * (Math.PI / 2 - an)); face(a, -s * an); } else { face(a, -s * an); face(b, s * (Math.PI / 2 - an)); }
}
function halves(g, img, W, H, upright, an, k) {
  if (upright) { plate(g, img, W, H, an, { u0: 0, u1: 0.5, hinge: -W / 2, dz: -k * W * 0.4 }); plate(g, img, W, H, -an, { u0: 0.5, u1: 1, hinge: W / 2, dz: -k * W * 0.4 }); } else { plate(g, img, W, H, an, { axis: 'x', v0: 0, v1: 0.5, hinge: -H / 2, dz: -k * W * 0.4 }); plate(g, img, W, H, -an, { axis: 'x', v0: 0.5, v1: 1, hinge: H / 2, dz: -k * W * 0.4 }); }
}

// ───────────────────────── for the show and the video

const RANDOM = () => Object.keys(MASK).concat(Object.keys(MOVE), Object.keys(DRAW)).filter((k) => !['cut', 'curtains', 'honeycomb'].includes(k));
/** The transition a "random" one becomes (`seed`: the slide's number). */
export function settle(tr, seed = 0) {
  if (tr?.type !== 'random') return tr;
  const list = RANDOM(); const type = list[Math.floor(noise(seed, 21) * list.length)];
  return { ...tr, type, option: '', dir: '' };
}
/** "mask", "move", "draw", "morph" or "" (none, unknown). */
export const sortOf = (tr) => (tr?.type === 'morph' ? 'morph' : MASK[tr?.type] ? 'mask' : MOVE[tr?.type] ? 'move' : DRAW[tr?.type] ? 'draw' : '');
/** Every kind that can be played (the catalogue check compares). */
export const playable = () => [...Object.keys(MASK), ...Object.keys(MOVE), ...Object.keys(DRAW), 'morph', 'random'];

/** One moment of a transition on the page's own slides: `a` the old element, `b` the new one. */
export function moveTransition(tr, p, a, b, W, H) {
  const mask = MASK[tr.type];
  if (mask) { const [name, option] = mask(tr); b.style.clipPath = p >= 1 ? '' : `path("${maskPath(name, p, W, H, option) || 'M0 0'}")`; return; }
  const m = MOVE[tr.type]?.(p, optionOf(tr), step(dirOf(tr)));
  if (!m) return;
  const set = (n, s) => { if (!n) return; n.style.transform = `translate(${(s.x * 100).toFixed(3)}%, ${(s.y * 100).toFixed(3)}%) scale(${s.s.toFixed(4)}) rotate(${s.r.toFixed(2)}deg)`; n.style.opacity = s.o.toFixed(3); };
  set(a, m.a); set(b, m.b);
  if (a) a.style.zIndex = m.over === 'a' ? '2' : '';
  if (a?.parentElement) a.parentElement.style.background = m.back ?? '';
}
export function clearTransition(...nodes) { for (const n of nodes) if (n) { for (const k of ['transform', 'opacity', 'zIndex', 'clipPath']) n.style[k] = ''; if (n.parentElement) n.parentElement.style.background = ''; } }

/** One moment of a transition drawn on a canvas from two pictures. */
export function drawTransition(g, a, b, p, W, H, tr) {
  g.clearRect(0, 0, W, H);
  if (p >= 1 || !a) { whole(g, b, W, H); return; }
  if (p <= 0) { whole(g, a, W, H); return; }
  const mask = MASK[tr.type];
  if (mask) {
    whole(g, a, W, H);
    const [name, option] = mask(tr);
    const d = maskPath(name, p, W, H, option);
    if (d) { g.save(); g.clip(new Path2D(d)); whole(g, b, W, H); g.restore(); }
    return;
  }
  const [x, y] = step(dirOf(tr));
  const mv = MOVE[tr.type]?.(p, optionOf(tr), [x, y]);
  if (mv) {
    black(g, W, H, mv.back ?? '#000');
    const one = (img, s) => { if (s.o <= 0) return; g.save(); g.globalAlpha = clamp(s.o); g.translate(W / 2 + s.x * W, H / 2 + s.y * H); g.scale(s.s, s.s); g.rotate((s.r * Math.PI) / 180); g.drawImage(img, -W / 2, -H / 2, W, H); g.restore(); };
    if (mv.over === 'a') { one(b, mv.b); one(a, mv.a); } else { one(a, mv.a); one(b, mv.b); }
    return;
  }
  const draw = DRAW[tr.type];
  if (draw) draw(g, a, b, p, W, H, { o: optionOf(tr), d: tr.dir ?? '', x: x || (y ? 0 : -1), y });
  else { whole(g, a, W, H); whole(g, b, W, H, p); }
}
export { effectOf };
