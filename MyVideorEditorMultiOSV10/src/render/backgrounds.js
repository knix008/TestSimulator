// The generated backgrounds that are new in domain/presets-backgrounds.js: multi-colour gradients,
// repeating patterns, more moving pictures, nature scenes, textures and see-through overlays. Called by
// drawGenerator (graphics.js) for kinds it does not know; draws into (0, 0)–(w, h) at clip time `t`
// (already multiplied by the generator's speed). Deterministic, like graphics.js: the same time gives
// the same picture, so preview and export match. Repeating cells and noise are drawn once into small
// canvases and reused as patterns, so a full-size frame stays cheap.

const TAU = Math.PI * 2;
const HEX = /^#[0-9a-f]{6}$/i;

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
const rgbOf = (c) => {
  const n = parseInt(HEX.test(c ?? '') ? c.slice(1) : '000000', 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const rgba = (c, a) => `rgba(${rgbOf(c).join(',')},${Math.max(0, Math.min(1, a))})`;
const mix = (a, b, k) => {
  const pa = rgbOf(a);
  const pb = rgbOf(b);
  return `#${pa.map((v, i) => Math.round(v * (1 - k) + pb[i] * k).toString(16).padStart(2, '0')).join('')}`;
};
const deg = (d) => ((Number(d) || 0) * Math.PI) / 180;

// ───────────────────────── small canvases kept for reuse (pattern cells, noise)

const cache = new Map();
const CACHE_MAX = 96;
const makeCanvas = (w, h) => {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(w, h);
  if (typeof document !== 'undefined') return Object.assign(document.createElement('canvas'), { width: w, height: h });
  return null;
};
function cached(key, make) {
  if (cache.has(key)) {
    const value = cache.get(key);
    cache.delete(key);
    cache.set(key, value);
    return value;
  }
  const value = make();
  cache.set(key, value);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return value;
}

/** A square of noise in `color` (alpha varies per pixel), `size` px, repeated as a pattern. */
function noiseTile(color, size, strength, seed) {
  return cached(`noise|${color}|${size}|${strength}|${seed}`, () => {
    const canvas = makeCanvas(size, size);
    if (!canvas) return null;
    const c = canvas.getContext('2d');
    const img = c.createImageData(size, size);
    const [r, g, b] = rgbOf(color);
    const rand = seeded(seed);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b;
      img.data[i + 3] = Math.floor(rand() ** 2 * 255 * strength);
    }
    c.putImageData(img, 0, 0);
    return canvas;
  });
}

function fillNoise(ctx, color, w, h, strength, seed, scale = 1, dx = 0, dy = 0) {
  const tile = noiseTile(color, 128, strength, seed);
  if (!tile) return;
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) return;
  ctx.save();
  ctx.translate(dx, dy);
  ctx.scale(scale, scale);
  ctx.fillStyle = pattern;
  ctx.fillRect(-dx / scale - 128, -dy / scale - 128, w / scale + 256, h / scale + 256);
  ctx.restore();
}

// ───────────────────────── patterns: one cell, drawn once

function heart(c, cx, cy, s) {
  c.beginPath();
  c.moveTo(cx, cy + s * 0.35);
  c.bezierCurveTo(cx - s * 0.6, cy - s * 0.05, cx - s * 0.3, cy - s * 0.55, cx, cy - s * 0.2);
  c.bezierCurveTo(cx + s * 0.3, cy - s * 0.55, cx + s * 0.6, cy - s * 0.05, cx, cy + s * 0.35);
  c.closePath();
}
function star(c, cx, cy, outer, inner, points = 5) {
  c.beginPath();
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 ? inner : outer;
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    c.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  c.closePath();
}
function hexagon(c, cx, cy, r) {
  c.beginPath();
  for (let i = 0; i < 6; i += 1) { const a = Math.PI / 6 + (i * TAU) / 6; c.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
  c.closePath();
}

/** The cell's size [w, h] for a pattern of base size s. */
function cellSize(kind, s) {
  switch (kind) {
    case 'hexagons': return [Math.round(Math.sqrt(3) * s * 0.5), Math.round(s * 1.5)];
    case 'triangles': return [s, Math.round(s * 0.866)];
    case 'chevron': return [s, Math.round(s * 0.6)];
    case 'circles': return [s, Math.round(s / 2) * 2];
    default: return [s, s];
  }
}

function drawCell(c, kind, s, tw, th, fg) {
  c.fillStyle = fg;
  c.strokeStyle = fg;
  c.lineCap = 'butt';
  c.lineJoin = 'miter';
  const dot = (x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); };
  switch (kind) {
    case 'stripes': case 'hstripes': case 'vstripes': c.fillRect(0, 0, tw / 2, th); break;
    case 'dots': for (const [x, y] of [[tw / 2, th / 2], [0, 0], [tw, 0], [0, th], [tw, th]]) dot(x, y, s * 0.18); break;
    case 'checks': c.fillRect(0, 0, tw / 2, th / 2); c.fillRect(tw / 2, th / 2, tw / 2, th / 2); break;
    case 'gridlines': { const lw = Math.max(1, Math.round(s * 0.06)); c.fillRect(0, 0, tw, lw); c.fillRect(0, 0, lw, th); break; }
    case 'zigzag': case 'chevron': {
      const lo = kind === 'zigzag' ? th * 0.7 : th * 0.75;
      const hi = kind === 'zigzag' ? th * 0.3 : th * 0.25;
      c.lineWidth = kind === 'zigzag' ? s * 0.13 : th * 0.34;
      for (const oy of [-th, 0, th]) {
        c.beginPath();
        c.moveTo(-tw / 2, hi + oy); c.lineTo(0, lo + oy); c.lineTo(tw / 2, hi + oy); c.lineTo(tw, lo + oy); c.lineTo(tw * 1.5, hi + oy);
        c.stroke();
      }
      break;
    }
    case 'wavy': {
      c.lineWidth = s * 0.11;
      for (const oy of [-th, 0, th]) {
        c.beginPath();
        for (let x = -2; x <= tw + 2; x += 1) c.lineTo(x, oy + th / 2 + Math.sin((x / tw) * TAU) * th * 0.2);
        c.stroke();
      }
      break;
    }
    case 'hexagons': {
      const r = th / 3;
      c.lineWidth = Math.max(1, s * 0.07);
      for (const [x, y] of [[0, 0], [tw, 0], [tw / 2, th / 2], [0, th], [tw, th], [-tw / 2, th / 2], [tw * 1.5, th / 2]]) { hexagon(c, x, y, r); c.stroke(); }
      break;
    }
    case 'triangles': c.beginPath(); c.moveTo(0, th); c.lineTo(tw / 2, 0); c.lineTo(tw, th); c.closePath(); c.fill(); break;
    case 'diamonds': c.beginPath(); c.moveTo(tw / 2, th * 0.1); c.lineTo(tw * 0.9, th / 2); c.lineTo(tw / 2, th * 0.9); c.lineTo(tw * 0.1, th / 2); c.closePath(); c.fill(); break;
    case 'plaid': {
      c.globalAlpha = 0.4;
      c.fillRect(0, th * 0.3, tw, th * 0.26);
      c.fillRect(tw * 0.3, 0, tw * 0.26, th);
      c.globalAlpha = 0.85;
      const lw = Math.max(1, s * 0.035);
      c.fillRect(0, th * 0.8, tw, lw);
      c.fillRect(tw * 0.8, 0, lw, th);
      c.globalAlpha = 1;
      break;
    }
    case 'target': c.lineWidth = Math.max(1, s * 0.05); for (const k of [0.42, 0.28, 0.14]) { c.beginPath(); c.arc(tw / 2, th / 2, s * k, 0, TAU); c.stroke(); } break;
    case 'bricks': {
      const lw = Math.max(1, Math.round(s * 0.05));
      c.fillRect(0, 0, tw, lw); c.fillRect(0, th / 2, tw, lw);
      c.fillRect(0, 0, lw, th / 2); c.fillRect(tw / 2, th / 2, lw, th / 2);
      break;
    }
    case 'crosses': { const a = s * 0.36; const b = s * 0.12; c.fillRect(tw / 2 - a / 2, th / 2 - b / 2, a, b); c.fillRect(tw / 2 - b / 2, th / 2 - a / 2, b, a); break; }
    case 'circles': {
      c.lineWidth = Math.max(1, s * 0.05);
      for (const [x, y] of [[0, 0], [tw, 0], [tw / 2, th / 2], [0, th], [tw, th], [-tw / 2, th / 2], [tw * 1.5, th / 2], [tw / 2, -th / 2], [tw / 2, th * 1.5]]) { c.beginPath(); c.arc(x, y, tw / 2, 0, TAU); c.stroke(); }
      break;
    }
    case 'starry': star(c, tw / 2, th / 2, s * 0.28, s * 0.12); c.fill(); dot(0, 0, s * 0.05); dot(tw, 0, s * 0.05); dot(0, th, s * 0.05); dot(tw, th, s * 0.05); break;
    case 'hearts': heart(c, tw / 2, th / 2, s * 0.62); c.fill(); break;
    case 'rings': c.lineWidth = Math.max(1, s * 0.06); c.beginPath(); c.arc(tw / 2, th / 2, s * 0.24, 0, TAU); c.stroke(); for (const [x, y] of [[0, 0], [tw, 0], [0, th], [tw, th]]) dot(x, y, s * 0.07); break;
    default: dot(tw / 2, th / 2, s * 0.2);
  }
}

function patternCell(kind, s, bg, fg) {
  return cached(`cell|${kind}|${s}|${bg}|${fg}`, () => {
    const [tw, th] = cellSize(kind, s);
    const canvas = makeCanvas(Math.max(2, tw), Math.max(2, th));
    if (!canvas) return null;
    const c = canvas.getContext('2d');
    c.fillStyle = bg;
    c.fillRect(0, 0, canvas.width, canvas.height);
    drawCell(c, kind, s, canvas.width, canvas.height, fg);
    return canvas;
  });
}

function drawPattern(ctx, gen, w, h, t, [bg, fg = '#ffffff']) {
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  const scale = Math.min(4, Math.max(0.25, Number(gen.scale) || 1));
  const s = Math.max(6, Math.round((Math.min(w, h) / 9) * scale));
  const cell = patternCell(gen.pattern ?? 'dots', s, bg, fg);
  if (!cell) return;
  const pattern = ctx.createPattern(cell, 'repeat');
  if (!pattern) return;
  const off = gen.speed ? (t * s * 0.6) % (cell.width * 4) : 0;
  const reach = Math.hypot(w, h) / 2 + cell.width * 5;
  ctx.translate(w / 2, h / 2);
  ctx.rotate(deg(gen.angle));
  ctx.translate(off, 0);
  ctx.fillStyle = pattern;
  ctx.fillRect(-reach - off, -reach, reach * 2 + Math.abs(off), reach * 2);
}

// ───────────────────────── gradients with two to four colours

function drawGradient(ctx, gen, w, h, t, colors) {
  const turn = gen.speed ? t * 0.4 : 0;
  let g = null;
  const stops = colors.length > 1 ? [...colors] : [colors[0], colors[0]];
  if (gen.shape === 'radial') g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2);
  else if (gen.shape === 'conic' && typeof ctx.createConicGradient === 'function') { g = ctx.createConicGradient(deg(gen.angle) + turn, w / 2, h / 2); stops.push(stops[0]); }
  if (!g) {
    const a = deg(gen.angle ?? 135) + turn;
    const r = Math.hypot(w, h) / 2;
    g = ctx.createLinearGradient(w / 2 - Math.cos(a) * r, h / 2 - Math.sin(a) * r, w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r);
  }
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

// ───────────────────────── moving pictures

function glow(ctx, x, y, r, color, alpha) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, rgba(color, alpha));
  g.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

function backdrop(ctx, w, h, c0, c1) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, c0);
  g.addColorStop(1, mix(c0, c1, 0.25));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

const MOVING = {
  pulse(ctx, gen, w, h, t, [c0, c1, c2]) {
    ctx.fillStyle = c0; ctx.fillRect(0, 0, w, h);
    glow(ctx, w / 2, h / 2, Math.min(w, h) * 0.5, c1, 0.35 + 0.15 * Math.sin(t * 3));
    const max = Math.hypot(w, h) / 2;
    ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.012);
    for (let i = 0; i < 6; i += 1) {
      const k = (t * 0.25 + i / 6) % 1;
      ctx.strokeStyle = rgba(i % 2 ? c2 : c1, 1 - k);
      ctx.beginPath(); ctx.arc(w / 2, h / 2, k * max, 0, TAU); ctx.stroke();
    }
  },
  orbs(ctx, gen, w, h, t, [c0, c1, c2]) {
    backdrop(ctx, w, h, c0, c1);
    ctx.globalCompositeOperation = 'lighter';
    const rand = seeded(91);
    for (let i = 0; i < 8; i += 1) {
      const fx = 0.1 + rand() * 0.25; const fy = 0.1 + rand() * 0.25; const p = rand() * TAU;
      const x = w * (0.5 + 0.4 * Math.sin(t * fx + p)); const y = h * (0.5 + 0.4 * Math.cos(t * fy + p * 1.3));
      glow(ctx, x, y, Math.min(w, h) * (0.18 + rand() * 0.2), i % 2 ? c2 : c1, 0.45);
    }
  },
  spin(ctx, gen, w, h, t, [c0, c1, c2]) {
    drawGradient(ctx, { shape: 'conic', angle: (t * 30) % 360 }, w, h, 0, [c1, c2, c0, c1]);
    glow(ctx, w / 2, h / 2, Math.min(w, h) * 0.45, c0, 0.55);
  },
  tunnel(ctx, gen, w, h, t, [c0, c1, c2]) {
    ctx.fillStyle = c0; ctx.fillRect(0, 0, w, h);
    ctx.translate(w / 2, h / 2);
    const max = Math.hypot(w, h) * 0.75;
    ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.01);
    for (let i = 0; i < 14; i += 1) {
      const z = ((i / 14 + t * 0.12) % 1);
      const s = z * z * max;
      ctx.save();
      ctx.rotate(z * 0.9 + t * 0.1);
      ctx.strokeStyle = rgba(i % 2 ? c2 : c1, Math.min(1, z * 1.5));
      ctx.strokeRect(-s / 2, -s / 2 * (h / w + 0.4), s, s * (h / w + 0.4));
      ctx.restore();
    }
  },
  fireflies(ctx, gen, w, h, t, [c0, c1, c2]) {
    backdrop(ctx, w, h, c0, mix(c0, '#000000', 0.5));
    const rand = seeded(55);
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 46; i += 1) {
      const x0 = rand() * w; const y0 = rand() * h; const sp = 0.2 + rand() * 0.5; const p = rand() * TAU;
      const x = x0 + Math.sin(t * sp + p) * w * 0.05; const y = y0 + Math.cos(t * sp * 0.8 + p) * h * 0.06;
      const blink = 0.3 + 0.7 * Math.max(0, Math.sin(t * (1 + rand()) + p));
      glow(ctx, x, y, Math.min(w, h) * 0.025, i % 3 ? c1 : c2, blink);
    }
  },
  ripples(ctx, gen, w, h, t, [c0, c1, c2]) {
    backdrop(ctx, w, h, c0, c1);
    const rand = seeded(23);
    ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.006);
    for (let n = 0; n < 4; n += 1) {
      const x = rand() * w; const y = rand() * h; const shift = rand();
      for (let i = 0; i < 4; i += 1) {
        const k = (t * 0.2 + shift + i / 4) % 1;
        ctx.strokeStyle = rgba(n % 2 ? c2 : c1, (1 - k) * 0.8);
        ctx.beginPath(); ctx.ellipse(x, y, k * w * 0.35, k * h * 0.25, 0, 0, TAU); ctx.stroke();
      }
    }
  },
  lava(ctx, gen, w, h, t, [c0, c1, c2]) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, c0); g.addColorStop(1, mix(c0, c1, 0.35));
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const rand = seeded(7);
    for (let i = 0; i < 9; i += 1) {
      const x = w * (0.15 + rand() * 0.7) + Math.sin(t * 0.4 + i) * w * 0.05;
      const period = 10 + rand() * 8;
      const y = h * 1.2 - (((t + rand() * period) % period) / period) * h * 1.4;
      const r = Math.min(w, h) * (0.08 + rand() * 0.1) * (1 + 0.15 * Math.sin(t + i));
      const fill = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
      fill.addColorStop(0, mix(i % 2 ? c2 : c1, '#ffffff', 0.35)); fill.addColorStop(0.8, i % 2 ? c2 : c1); fill.addColorStop(1, rgba(i % 2 ? c2 : c1, 0));
      ctx.fillStyle = fill;
      ctx.beginPath(); ctx.ellipse(x, y, r, r * (1.1 + 0.1 * Math.sin(t * 1.3 + i)), 0, 0, TAU); ctx.fill();
    }
  },
  equalizer(ctx, gen, w, h, t, [c0, c1, c2]) {
    ctx.fillStyle = c0; ctx.fillRect(0, 0, w, h);
    const bars = 24; const gap = w / bars;
    const g = ctx.createLinearGradient(0, h, 0, h * 0.1);
    g.addColorStop(0, c1); g.addColorStop(1, c2);
    ctx.fillStyle = g;
    for (let i = 0; i < bars; i += 1) {
      const v = 0.15 + 0.75 * Math.abs(Math.sin(t * (1.3 + (i % 5) * 0.37) + i * 0.7) * Math.cos(t * 0.7 + i * 0.3));
      const bh = v * h * 0.8;
      ctx.fillRect(i * gap + gap * 0.18, h - bh, gap * 0.64, bh);
    }
  },
};

// ───────────────────────── nature scenes: [top of the sky, horizon, far land, near land, light]

function sky(ctx, w, h, top, bottom, horizon = 1) {
  const g = ctx.createLinearGradient(0, 0, 0, h * horizon);
  g.addColorStop(0, top); g.addColorStop(1, bottom);
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h * horizon);
}
function ridge(ctx, w, h, base, amp, seed, color, smooth = false) {
  const rand = seeded(seed);
  const n = smooth ? 4 : 14;
  const pts = Array.from({ length: n + 1 }, (_, i) => [(i / n) * w, base - rand() * amp]);
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.moveTo(0, h);
  if (smooth) {
    ctx.lineTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i += 1) { const [px, py] = pts[i - 1]; const [x, y] = pts[i]; ctx.bezierCurveTo((px + x) / 2, py, (px + x) / 2, y, x, y); }
  } else for (const [x, y] of pts) ctx.lineTo(x, y);
  ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
}
function clouds(ctx, w, h, t, color, count, seed, alpha = 0.55) {
  const rand = seeded(seed);
  for (let i = 0; i < count; i += 1) {
    const y = h * (0.08 + rand() * 0.35); const span = w * 1.4; const speed = 0.006 + rand() * 0.01;
    const x = ((rand() * span + t * w * speed) % span) - w * 0.2; const r = Math.min(w, h) * (0.05 + rand() * 0.05);
    ctx.fillStyle = rgba(color, alpha);
    for (let k = 0; k < 4; k += 1) { ctx.beginPath(); ctx.ellipse(x + k * r * 0.9, y + (k % 2) * r * 0.2, r * (1.2 - Math.abs(k - 1.5) * 0.25), r * 0.6, 0, 0, TAU); ctx.fill(); }
  }
}
const dark = (mood) => mood[0] === '#050816' || mood[0] === '#3a1c71' || mood[0] === '#2b3a67';
function moonOrSun(ctx, w, h, x, y, mood) {
  const [, , , , light] = mood;
  glow(ctx, x, y, Math.min(w, h) * 0.22, light, 0.55);
  ctx.fillStyle = light;
  ctx.beginPath(); ctx.arc(x, y, Math.min(w, h) * 0.065, 0, TAU); ctx.fill();
}
function nightStars(ctx, w, h, mood, t) {
  if (mood[0] !== '#050816') return;
  const rand = seeded(5);
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 120; i += 1) { ctx.globalAlpha = 0.3 + 0.6 * Math.abs(Math.sin(t * 0.8 + i)); ctx.fillRect(rand() * w, rand() * h * 0.6, Math.max(1, w / 900), Math.max(1, w / 900)); }
  ctx.globalAlpha = 1;
}

const SCENES = {
  sky(ctx, gen, w, h, t, m) {
    sky(ctx, w, h, m[0], m[1]);
    nightStars(ctx, w, h, m, t);
    clouds(ctx, w, h * 1.6, t, dark(m) ? mix(m[2], '#ffffff', 0.3) : '#ffffff', 7, 17, 0.5);
  },
  sunset(ctx, gen, w, h, t, m) {
    const horizon = 0.62;
    sky(ctx, w, h, m[0], m[1], horizon);
    nightStars(ctx, w, h, m, t);
    moonOrSun(ctx, w, h, w * 0.5, h * (horizon - 0.06), m);
    const sea = ctx.createLinearGradient(0, h * horizon, 0, h);
    sea.addColorStop(0, mix(m[1], m[3], 0.5)); sea.addColorStop(1, m[3]);
    ctx.fillStyle = sea; ctx.fillRect(0, h * horizon, w, h * (1 - horizon));
    ctx.fillStyle = rgba(m[4], 0.5);
    for (let i = 0; i < 9; i += 1) {
      const y = h * (horizon + 0.02 + i * 0.04); const half = w * (0.12 - i * 0.008) * (1 + 0.15 * Math.sin(t * 1.5 + i));
      ctx.fillRect(w / 2 - half, y, half * 2, Math.max(1, h * 0.008));
    }
  },
  ocean(ctx, gen, w, h, t, m) {
    const horizon = 0.5;
    sky(ctx, w, h, m[0], m[1], horizon);
    nightStars(ctx, w, h, m, t);
    clouds(ctx, w, h, t, dark(m) ? mix(m[2], '#ffffff', 0.2) : '#ffffff', 4, 31, 0.45);
    const sea = ctx.createLinearGradient(0, h * horizon, 0, h);
    sea.addColorStop(0, mix(m[2], '#1e6091', 0.45)); sea.addColorStop(1, mix(m[3], '#0b3d5c', 0.4));
    ctx.fillStyle = sea; ctx.fillRect(0, h * horizon, w, h * (1 - horizon));
    ctx.strokeStyle = rgba(m[4], 0.35);
    for (let i = 0; i < 12; i += 1) {
      const k = i / 12; const y = h * (horizon + 0.02) + k * k * h * 0.48;
      ctx.lineWidth = Math.max(1, h * 0.002 * (1 + k * 3));
      ctx.beginPath();
      for (let x = 0; x <= w; x += w / 40) ctx.lineTo(x, y + Math.sin(x / w * (10 - k * 6) + t * (0.8 + k) + i) * h * 0.006 * (1 + k * 3));
      ctx.stroke();
    }
  },
  mountains(ctx, gen, w, h, t, m) {
    sky(ctx, w, h, m[0], m[1]);
    nightStars(ctx, w, h, m, t);
    moonOrSun(ctx, w, h, w * 0.72, h * 0.3, m);
    ridge(ctx, w, h, h * 0.55, h * 0.25, 3, mix(m[2], m[1], 0.35));
    ridge(ctx, w, h, h * 0.7, h * 0.22, 8, m[2]);
    ridge(ctx, w, h, h * 0.86, h * 0.16, 13, m[3]);
  },
  hills(ctx, gen, w, h, t, m) {
    sky(ctx, w, h, m[0], m[1]);
    nightStars(ctx, w, h, m, t);
    moonOrSun(ctx, w, h, w * 0.25, h * 0.28, m);
    ridge(ctx, w, h, h * 0.62, h * 0.12, 4, mix(m[2], m[1], 0.3), true);
    ridge(ctx, w, h, h * 0.75, h * 0.14, 9, m[2], true);
    ridge(ctx, w, h, h * 0.9, h * 0.12, 21, m[3], true);
  },
  dunes(ctx, gen, w, h, t, m) {
    sky(ctx, w, h, m[0], m[1]);
    nightStars(ctx, w, h, m, t);
    moonOrSun(ctx, w, h, w * 0.78, h * 0.26, m);
    const sand = mix(m[4], '#d9a066', 0.55);
    ridge(ctx, w, h, h * 0.66, h * 0.1, 6, mix(sand, m[2], 0.45), true);
    ridge(ctx, w, h, h * 0.8, h * 0.14, 14, mix(sand, m[3], 0.3), true);
    ridge(ctx, w, h, h * 0.95, h * 0.14, 27, mix(sand, m[3], 0.55), true);
  },
  forest(ctx, gen, w, h, t, m) {
    sky(ctx, w, h, m[0], m[1]);
    nightStars(ctx, w, h, m, t);
    moonOrSun(ctx, w, h, w * 0.3, h * 0.25, m);
    for (const [base, size, color, seed] of [[0.72, 0.2, mix(m[2], m[1], 0.25), 2], [0.86, 0.28, m[2], 5], [1.02, 0.36, m[3], 11]]) {
      const rand = seeded(seed);
      ctx.fillStyle = color;
      ctx.fillRect(0, h * base, w, h * (1 - base) + 1);
      for (let x = -w * 0.03; x < w * 1.03; x += w * (0.025 + rand() * 0.03)) {
        const th = h * size * (0.6 + rand() * 0.5); const tw = th * 0.32;
        ctx.beginPath(); ctx.moveTo(x, h * base - th); ctx.lineTo(x + tw / 2, h * base); ctx.lineTo(x - tw / 2, h * base); ctx.closePath(); ctx.fill();
      }
    }
  },
  city(ctx, gen, w, h, t, m) {
    sky(ctx, w, h, m[0], m[1]);
    nightStars(ctx, w, h, m, t);
    moonOrSun(ctx, w, h, w * 0.8, h * 0.22, m);
    for (const [layer, color, seed] of [[0, mix(m[2], m[1], 0.3), 4], [1, m[3], 12]]) {
      const rand = seeded(seed);
      let x = -w * 0.02;
      while (x < w) {
        const bw = w * (0.04 + rand() * 0.06); const bh = h * (layer ? 0.18 + rand() * 0.4 : 0.3 + rand() * 0.35);
        ctx.fillStyle = color;
        ctx.fillRect(x, h - bh, bw, bh);
        if (layer) {
          const cw = Math.max(2, bw / 6); const ch = Math.max(2, h * 0.018);
          for (let wy = h - bh + ch; wy < h - ch * 2; wy += ch * 2) for (let wx = x + cw * 0.7; wx < x + bw - cw; wx += cw * 1.6) {
            if (rand() < (dark(m) ? 0.55 : 0.2)) { ctx.fillStyle = rgba(m[4], 0.75 + 0.25 * Math.sin(t * 0.5 + wx)); ctx.fillRect(wx, wy, cw * 0.8, ch); }
          }
        }
        x += bw + w * 0.004;
      }
    }
  },
};

// ───────────────────────── textures: [base, ink]

const TEXTURES = {
  paper(ctx, gen, w, h, t, [base, ink]) {
    ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
    fillNoise(ctx, ink, w, h, 0.35, 11, Math.max(1, Math.min(w, h) / 540));
    const rand = seeded(19);
    ctx.strokeStyle = rgba(ink, 0.18);
    ctx.lineWidth = Math.max(0.5, w / 1600);
    for (let i = 0; i < 90; i += 1) { const x = rand() * w; const y = rand() * h; const a = rand() * TAU; const l = w * (0.005 + rand() * 0.015); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); ctx.stroke(); }
    const v = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.4, w / 2, h / 2, Math.hypot(w, h) / 2);
    v.addColorStop(0, rgba(ink, 0)); v.addColorStop(1, rgba(ink, 0.22));
    ctx.fillStyle = v; ctx.fillRect(0, 0, w, h);
  },
  grain(ctx, gen, w, h, t, [base, ink]) {
    ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
    fillNoise(ctx, ink, w, h, 0.9, 29, Math.max(1, Math.min(w, h) / 360));
    fillNoise(ctx, mix(base, '#ffffff', 0.6), w, h, 0.5, 41, Math.max(1, Math.min(w, h) / 500), 37, 53);
  },
  linen(ctx, gen, w, h, t, [base, ink]) {
    ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
    const step = Math.max(2, Math.min(w, h) / 160);
    const rand = seeded(3);
    for (let y = 0; y < h; y += step) { ctx.fillStyle = rgba(ink, 0.08 + rand() * 0.14); ctx.fillRect(0, y, w, Math.max(1, step * 0.35)); }
    for (let x = 0; x < w; x += step) { ctx.fillStyle = rgba(ink, 0.06 + rand() * 0.12); ctx.fillRect(x, 0, Math.max(1, step * 0.35), h); }
    fillNoise(ctx, ink, w, h, 0.25, 13, Math.max(1, Math.min(w, h) / 540));
  },
  marble(ctx, gen, w, h, t, [base, ink]) {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, base); g.addColorStop(1, mix(base, ink, 0.18));
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const rand = seeded(77);
    for (let i = 0; i < 16; i += 1) {
      ctx.strokeStyle = rgba(ink, 0.12 + rand() * 0.35);
      ctx.lineWidth = Math.max(0.6, Math.min(w, h) * (0.001 + rand() * 0.004));
      let x = rand() * w; let y = -h * 0.1; let a = Math.PI / 2 + (rand() - 0.5);
      ctx.beginPath(); ctx.moveTo(x, y);
      while (y < h * 1.1 && x > -w * 0.1 && x < w * 1.1) { a += (rand() - 0.5) * 0.6; x += Math.cos(a) * w * 0.03; y += Math.abs(Math.sin(a)) * h * 0.04 + h * 0.005; ctx.lineTo(x, y); }
      ctx.stroke();
    }
  },
  watercolor(ctx, gen, w, h, t, [base, ink]) {
    ctx.fillStyle = mix(base, '#ffffff', 0.4); ctx.fillRect(0, 0, w, h);
    const rand = seeded(61);
    for (let i = 0; i < 16; i += 1) glow(ctx, rand() * w, rand() * h, Math.min(w, h) * (0.15 + rand() * 0.3), i % 3 ? ink : base, 0.18 + rand() * 0.22);
    fillNoise(ctx, ink, w, h, 0.18, 5, Math.max(1, Math.min(w, h) / 540));
  },
  softBokeh(ctx, gen, w, h, t, [base, ink]) {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, base); g.addColorStop(1, mix(base, ink, 0.45));
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const rand = seeded(47);
    for (let i = 0; i < 26; i += 1) glow(ctx, rand() * w, rand() * h, Math.min(w, h) * (0.04 + rand() * 0.1), i % 2 ? '#ffffff' : ink, 0.25 + rand() * 0.3);
  },
  terrazzo(ctx, gen, w, h, t, [base, ink]) {
    ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
    const rand = seeded(83);
    const chips = [ink, mix(ink, '#ffffff', 0.4), mix(base, '#000000', 0.25), mix(ink, '#e07a5f', 0.4)];
    for (let i = 0; i < 160; i += 1) {
      const x = rand() * w; const y = rand() * h; const r = Math.min(w, h) * (0.004 + rand() * 0.014); const sides = 3 + Math.floor(rand() * 3); const rot = rand() * TAU;
      ctx.fillStyle = chips[i % chips.length];
      ctx.beginPath();
      for (let k = 0; k < sides; k += 1) { const a = rot + (k * TAU) / sides; const rr = r * (0.7 + rand() * 0.5); ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
      ctx.closePath(); ctx.fill();
    }
  },
};

// ───────────────────────── overlays (see-through: nothing under them is painted)

const OVERLAYS = {
  bars(ctx, gen, w, h, t, [c0]) {
    const ratio = Number(gen.ratio) || 2.39;
    ctx.fillStyle = c0;
    if (w / h < ratio) { const bh = (h - w / ratio) / 2; ctx.fillRect(0, 0, w, bh); ctx.fillRect(0, h - bh, w, bh); } else { const bw = (w - h * ratio) / 2; ctx.fillRect(0, 0, bw, h); ctx.fillRect(w - bw, 0, bw, h); }
  },
  frame(ctx, gen, w, h, t, [c0]) {
    const m = Math.min(w, h) * 0.04; const lw = Math.max(2, Math.min(w, h) * 0.012); const r = Math.min(w, h) * 0.06;
    ctx.strokeStyle = c0; ctx.lineWidth = lw;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(m, m, w - m * 2, h - m * 2, r) : ctx.rect(m, m, w - m * 2, h - m * 2); ctx.stroke();
  },
  scanlines(ctx, gen, w, h, t, [c0]) {
    const step = Math.max(3, h / 180);
    ctx.fillStyle = rgba(c0, 0.16);
    const off = (t * step * 2) % step;
    for (let y = -step + off; y < h; y += step) ctx.fillRect(0, y, w, Math.max(1, step * 0.4));
    const band = ((t * 0.15) % 1.4 - 0.2) * h;
    const g = ctx.createLinearGradient(0, band - h * 0.08, 0, band + h * 0.08);
    g.addColorStop(0, rgba(c0, 0)); g.addColorStop(0.5, rgba(c0, 0.12)); g.addColorStop(1, rgba(c0, 0));
    ctx.fillStyle = g; ctx.fillRect(0, band - h * 0.08, w, h * 0.16);
  },
  filmGrain(ctx, gen, w, h, t, [c0]) {
    const frame = Math.floor(t * 12);
    fillNoise(ctx, c0, w, h, 0.55, 3, Math.max(1, Math.min(w, h) / 400), (frame * 47) % 128, (frame * 89) % 128);
  },
  sparkles(ctx, gen, w, h, t, [c0]) {
    const rand = seeded(71);
    for (let i = 0; i < 40; i += 1) {
      const x = rand() * w; const y = rand() * h; const p = rand() * TAU; const k = Math.max(0, Math.sin(t * (1.5 + rand()) + p));
      const r = Math.min(w, h) * (0.008 + rand() * 0.018) * k;
      if (r < 0.5) continue;
      glow(ctx, x, y, r * 3, c0, 0.35 * k);
      ctx.fillStyle = rgba(c0, 0.9 * k);
      star(ctx, x, y, r, r * 0.25, 4); ctx.fill();
    }
  },
  heartsFloat(ctx, gen, w, h, t, [c0]) {
    const rand = seeded(29);
    for (let i = 0; i < 18; i += 1) {
      const x0 = rand() * w; const sp = 0.05 + rand() * 0.08; const s = Math.min(w, h) * (0.03 + rand() * 0.04);
      const y = h + s - ((t * sp + rand()) % 1) * (h + s * 2);
      ctx.fillStyle = rgba(c0, 0.35 + rand() * 0.4);
      heart(ctx, x0 + Math.sin(t + i) * w * 0.02, y, s); ctx.fill();
    }
  },
  petals(ctx, gen, w, h, t, [c0]) {
    const rand = seeded(37);
    for (let i = 0; i < 30; i += 1) {
      const x0 = rand() * w; const sp = 0.04 + rand() * 0.06; const s = Math.min(w, h) * (0.008 + rand() * 0.012);
      const y = ((t * sp + rand()) % 1) * (h + s * 4) - s * 2;
      ctx.save();
      ctx.translate(x0 + Math.sin(t * 0.8 + i) * w * 0.04, y);
      ctx.rotate(t * (0.5 + rand()) + i);
      ctx.fillStyle = rgba(c0, 0.75);
      ctx.beginPath(); ctx.ellipse(0, 0, s * 1.6, s * 0.8, 0, 0, TAU); ctx.fill();
      ctx.restore();
    }
  },
  bubblesUp(ctx, gen, w, h, t, [c0]) {
    const rand = seeded(43);
    ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.003);
    for (let i = 0; i < 26; i += 1) {
      const x0 = rand() * w; const sp = 0.04 + rand() * 0.07; const r = Math.min(w, h) * (0.012 + rand() * 0.03);
      const y = h + r - ((t * sp + rand()) % 1) * (h + r * 2); const x = x0 + Math.sin(t * 1.2 + i) * r;
      ctx.strokeStyle = rgba(c0, 0.6);
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
      ctx.fillStyle = rgba(c0, 0.5);
      ctx.beginPath(); ctx.arc(x - r * 0.35, y - r * 0.35, r * 0.18, 0, TAU); ctx.fill();
    }
  },
  fog(ctx, gen, w, h, t, [c0]) {
    const rand = seeded(13);
    for (let i = 0; i < 10; i += 1) {
      const span = w * 1.6; const x = ((rand() * span + t * w * (0.01 + rand() * 0.02)) % span) - w * 0.3;
      const y = h * (0.35 + rand() * 0.6); const r = Math.min(w, h) * (0.3 + rand() * 0.3);
      ctx.save(); ctx.translate(x, y); ctx.scale(2.2, 1);
      glow(ctx, 0, 0, r, c0, 0.22);
      ctx.restore();
    }
  },
  // Tongues of fire along the bottom: bright drops that rise, shrink and turn from yellow to the colour.
  fire(ctx, gen, w, h, t, [c0]) {
    const rand = seeded(29);
    const side = Math.min(w, h);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const bed = ctx.createLinearGradient(0, h, 0, h * 0.62);
    bed.addColorStop(0, rgba(c0, 0.55)); bed.addColorStop(1, rgba(c0, 0));
    ctx.fillStyle = bed; ctx.fillRect(0, h * 0.62, w, h * 0.38);
    for (let i = 0; i < 130; i += 1) {
      const life = 0.8 + rand() * 1.1; const phase = rand(); const u = ((t / life) + phase) % 1;
      const turn = Math.floor(t / life + phase);
      const x = ((rand() + turn * 0.37) % 1) * w + Math.sin(u * 5 + i) * side * 0.02;
      const y = h * 1.03 - u * h * (0.2 + rand() * 0.3); const r = side * (0.035 + rand() * 0.05) * (1 - u) ** 0.8;
      ctx.save(); ctx.translate(x, y); ctx.scale(0.75, 1.7);
      glow(ctx, 0, 0, Math.max(1, r), u < 0.35 ? '#fff2b0' : c0, (1 - u) * 0.42);
      ctx.restore();
    }
    ctx.restore();
  },
  // A strike every 1.6 s: a jagged bolt with branches that lights the frame up and dies away.
  lightning(ctx, gen, w, h, t, [c0]) {
    const every = 1.6; const strike = Math.floor(t / every); const u = (t % every) / 0.45;
    if (u >= 1) return;
    const rand = seeded(101 + strike * 17);
    const bright = (1 - u) * (0.75 + 0.25 * Math.sin(u * 40));
    ctx.save();
    ctx.fillStyle = rgba(c0, 0.22 * bright); ctx.fillRect(0, 0, w, h);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.shadowColor = c0; ctx.shadowBlur = h * 0.03;
    const bolt = (x0, y0, x1, y1, thick, depth) => {
      const points = [[x0, y0]];
      const n = 12;
      for (let i = 1; i <= n; i += 1) points.push([x0 + ((x1 - x0) * i) / n + (i < n ? (rand() - 0.5) * h * 0.09 : 0), y0 + ((y1 - y0) * i) / n]);
      for (const [color, k] of [[rgba(c0, 0.55 * bright), 3], [`rgba(255,255,255,${bright})`, 1]]) {
        ctx.strokeStyle = color; ctx.lineWidth = thick * k;
        ctx.beginPath(); points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
      }
      if (depth) for (let b = 0; b < 3; b += 1) { const [x, y] = points[2 + Math.floor(rand() * 8)]; bolt(x, y, x + (rand() - 0.5) * w * 0.35, y + h * (0.12 + rand() * 0.2), thick * 0.5, depth - 1); }
    };
    const x = w * (0.2 + rand() * 0.6);
    bolt(x, -h * 0.02, x + (rand() - 0.5) * w * 0.3, h * (0.7 + rand() * 0.25), Math.max(1.5, h * 0.005), 1);
    ctx.restore();
  },
  // Puffs that rise from below, widen and thin out.
  smoke(ctx, gen, w, h, t, [c0]) {
    const rand = seeded(43);
    const side = Math.min(w, h);
    for (let i = 0; i < 42; i += 1) {
      const life = 5 + rand() * 4; const u = ((t / life) + rand()) % 1;
      const x = w * (0.2 + rand() * 0.6) + Math.sin(u * 4 + i * 1.7) * side * 0.12 * u;
      glow(ctx, x, h * (1.08 - u * 1.05), side * (0.07 + u * 0.26), c0, 0.2 * Math.sin(Math.PI * u));
    }
  },
  wash(ctx, gen, w, h, t, [c0]) {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, rgba(c0, 0.5)); g.addColorStop(0.55, rgba(c0, 0)); g.addColorStop(1, rgba(c0, 0.3));
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  },
  confettiFall(ctx, gen, w, h, t, colors) {
    const rand = seeded(19);
    for (let i = 0; i < 90; i += 1) {
      const x = rand() * w; const y = ((rand() * h + t * h * 0.12 * (0.5 + rand())) % (h * 1.1)) - h * 0.05;
      ctx.save(); ctx.translate(x + Math.sin(t + i) * w * 0.01, y); ctx.rotate(t * 2 + i);
      ctx.fillStyle = colors[i % colors.length];
      ctx.fillRect(-w * 0.005, -w * 0.0025, w * 0.01, w * 0.005);
      ctx.restore();
    }
  },
  corners(ctx, gen, w, h, t, [c0]) {
    const m = Math.min(w, h) * 0.06; const l = Math.min(w, h) * 0.1;
    ctx.strokeStyle = c0; ctx.lineWidth = Math.max(2, Math.min(w, h) / 150);
    for (const [x, y, dx, dy] of [[m, m, 1, 1], [w - m, m, -1, 1], [m, h - m, 1, -1], [w - m, h - m, -1, -1]]) { ctx.beginPath(); ctx.moveTo(x, y + dy * l); ctx.lineTo(x, y); ctx.lineTo(x + dx * l, y); ctx.stroke(); }
    ctx.lineWidth = Math.max(1, Math.min(w, h) / 400);
    const c = Math.min(w, h) * 0.03;
    ctx.beginPath(); ctx.moveTo(w / 2 - c, h / 2); ctx.lineTo(w / 2 + c, h / 2); ctx.moveTo(w / 2, h / 2 - c); ctx.lineTo(w / 2, h / 2 + c); ctx.stroke();
  },
};

const DRAW = { gradient: drawGradient, pattern: drawPattern, ...MOVING, ...SCENES, ...TEXTURES, ...OVERLAYS };
/** The generator kinds drawn here. */
export const EXTRA_KINDS = Object.keys(DRAW);

/** Draws `gen` when its kind is one of these; returns whether it did. */
export function drawExtraGenerator(ctx, gen, w, h, t) {
  const draw = DRAW[gen?.kind];
  if (!draw) return false;
  const colors = (gen.colors?.length ? gen.colors : ['#000000']).map((c) => (HEX.test(c) ? c : '#000000'));
  draw(ctx, gen, w, h, Number(t) || 0, colors);
  return true;
}
