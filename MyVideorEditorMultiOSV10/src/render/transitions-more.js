// The larger set of transitions, drawn on the 2D canvas. Each belongs to a family and has parameters
// (domain/presets-looks.js). a: the outgoing layer, b: the incoming one; p 0…1, e the eased p.
const TAU = Math.PI * 2;
const clamp = (v) => Math.min(1, Math.max(0, v));
const bump = (p) => Math.sin(p * Math.PI);
const random = (seed) => { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };
const surfaces = new Map();
/** A scratch canvas kept for the next frame. */
function surface(name, w, h) {
  let c = surfaces.get(name);
  if (!c) { c = document.createElement('canvas'); surfaces.set(name, c); }
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext('2d');
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.clearRect(0, 0, w, h);
  return [c, g];
}
/** `image` scaled by `k` about the middle. */
const zoomed = (ctx, image, W, H, kx, ky = kx) => ctx.drawImage(image, (W - W * kx) / 2, (H - H * ky) / 2, Math.max(1, W * kx), Math.max(1, H * ky));
/** `b` over `a` inside the path drawn by `draw`. */
function inside(ctx, a, b, draw) { ctx.drawImage(a, 0, 0); ctx.beginPath(); draw(); ctx.clip(); ctx.drawImage(b, 0, 0); }

/** Traces a shape of "radius" r round (0, 0); it holds the circle of that radius, or nearly. */
export function traceShape(ctx, shape, r) {
  const poly = (n, at, turn = -Math.PI / 2) => { for (let i = 0; i < n; i += 1) { const t = turn + (i / n) * TAU; const k = r * at(i); ctx[i ? 'lineTo' : 'moveTo'](Math.cos(t) * k, Math.sin(t) * k); } ctx.closePath(); };
  switch (shape) {
    case 'diamond': poly(4, () => 1.42); break;
    case 'star': poly(10, (i) => (i % 2 ? 1.05 : 2.4)); break;
    case 'hexagon': poly(6, () => 1.16); break;
    case 'triangle': poly(3, () => 2.02); break;
    case 'square': poly(4, () => 1.42, -Math.PI / 4); break;
    case 'gear': poly(48, (i) => (Math.floor(i / 2) % 2 ? 1.02 : 1.28)); break;
    case 'flower': poly(96, (i) => 1.24 + 0.22 * Math.cos((i / 96) * TAU * 6), 0); break;
    case 'cross': { const [m, n] = [r * 0.8, r * 2]; ctx.rect(-m, -n, m * 2, n * 2); ctx.rect(-n, -m, n - m, m * 2); ctx.rect(m, -m, n - m, m * 2); break; }
    case 'drop': ctx.moveTo(0, -r * 2.1); ctx.bezierCurveTo(r * 0.5, -r * 1.2, r * 1.3, -r * 0.5, r * 1.3, r * 0.2); ctx.arc(0, r * 0.2, r * 1.3, 0, Math.PI); ctx.bezierCurveTo(-r * 1.3, -r * 0.5, -r * 0.5, -r * 1.2, 0, -r * 2.1); break;
    case 'cloud': for (const [x, y, k] of [[0, -0.2, 1.1], [-0.95, 0.15, 0.9], [0.95, 0.15, 0.9], [-0.4, 0.5, 0.85], [0.45, 0.5, 0.85]]) { ctx.moveTo((x + k) * r, y * r); ctx.arc(x * r, y * r, k * r, 0, TAU); } break;
    case 'bolt': { const z = r * 3.4; for (const [i, [x, y]] of [[0.25, -1], [-0.65, 0.12], [-0.12, 0.12], [-0.3, 1], [0.65, -0.2], [0.1, -0.2]].entries()) ctx[i ? 'lineTo' : 'moveTo'](x * z, y * z); ctx.closePath(); break; }
    case 'heart': { const s = r * 2.6; ctx.moveTo(0, s * 0.45); ctx.bezierCurveTo(-s * 0.85, -s * 0.1, -s * 0.45, -s * 0.75, 0, -s * 0.3); ctx.bezierCurveTo(s * 0.45, -s * 0.75, s * 0.85, -s * 0.1, 0, s * 0.45); break; }
    default: ctx.moveTo(r, 0); ctx.arc(0, 0, r, 0, TAU);
  }
}

/** One side of a box in perspective, in thin strips; `near` 0…1 how far it is turned away. */
function face(ctx, image, x, width, near, farLeft, W, H) {
  if (width < 1) return;
  const n = 48;
  for (let i = 0; i < n; i += 1) {
    const u = i / n;
    const h = H * (1 - near * 0.3 * (farLeft ? 1 - u : u));
    ctx.drawImage(image, (W / n) * i, 0, W / n, H, x + width * u, (H - h) / 2, width / n + 1, h);
  }
}

const FAMILIES = {
  colour({ ctx, a, b, p, W, H, color }) { ctx.fillStyle = color; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = Math.abs(1 - p * 2); ctx.drawImage(p < 0.5 ? a : b, 0, 0); },
  grey({ ctx, a, b, p, e }) { ctx.filter = `grayscale(${bump(p)})`; ctx.drawImage(a, 0, 0); ctx.globalAlpha = e; ctx.drawImage(b, 0, 0); },
  burn({ ctx, a, b, p, e, W, H }) {
    ctx.drawImage(a, 0, 0);
    ctx.globalAlpha = clamp(e * 2 - 0.5);
    ctx.drawImage(b, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'lighter';
    const s = bump(p);
    for (const [x, y, k, c] of [[0.1 + p * 0.5, 0.2, 0.9, '255,120,20'], [0.9 - p * 0.4, 0.8, 1, '255,60,10'], [0.5, 0.5, 1.3, '255,210,120']]) {
      const g = ctx.createRadialGradient(W * x, H * y, 0, W * x, H * y, W * k * (0.3 + s * 0.6));
      g.addColorStop(0, `rgba(${c},${s * 0.55})`);
      g.addColorStop(1, `rgba(${c},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
  },
  sweep({ ctx, a, b, p, W, H }) {
    const x = (p * 1.6 - 0.3) * W;
    ctx.save();
    inside(ctx, a, b, () => ctx.rect(0, 0, Math.max(0, x), H));
    ctx.restore();
    const g = ctx.createLinearGradient(x - W * 0.25, 0, x + W * 0.25, 0);
    for (const [at, v] of [[0, 0], [0.5, 1], [1, 0]]) g.addColorStop(at, `rgba(255,255,255,${v})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  },
  doubleFlash({ ctx, a, b, p, W, H }) { ctx.drawImage(p < 0.5 ? a : b, 0, 0); ctx.globalAlpha = Math.abs(Math.sin(p * TAU)) ** 3; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H); },
  additive({ ctx, a, b, p }) { ctx.globalAlpha = Math.min(1, 2 - 2 * p); ctx.drawImage(a, 0, 0); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = Math.min(1, p * 2); ctx.drawImage(b, 0, 0); },
  dipBlur({ ctx, a, b, p, W, H }) { const s = bump(p); ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, W, H); ctx.filter = `blur(${(s * W * 0.03).toFixed(2)}px)`; ctx.globalAlpha = 1 - s * 0.75; ctx.drawImage(p < 0.5 ? a : b, 0, 0); },
  shape({ ctx, a, b, e, W, H, shape, open, turn = 0 }) {
    const angle = (1 - e) * Math.PI * turn;
    const path = new Path2D();
    const one = new Path2D();
    traceShape(one, shape, Math.max(0.1, (Math.hypot(W, H) / 2) * (open ? e : 1 - e)));
    path.addPath(one, new DOMMatrix().translate(W / 2, H / 2).rotate((angle * 180) / Math.PI));
    ctx.drawImage(open ? a : b, 0, 0);
    ctx.clip(path);
    ctx.drawImage(open ? b : a, 0, 0);
  },
  rings({ ctx, a, b, e, W, H }) {
    const R = Math.hypot(W, H) / 2;
    inside(ctx, a, b, () => {
      for (let i = 0; i < 6; i += 1) {
        const from = (R / 6) * i;
        const to = from + (R / 6) * clamp(e * 2 - i / 6);
        if (to <= from) continue;
        ctx.moveTo(W / 2 + to, H / 2);
        ctx.arc(W / 2, H / 2, to, 0, TAU);
        if (from) { ctx.moveTo(W / 2 + from, H / 2); ctx.arc(W / 2, H / 2, from, 0, TAU, true); }
      }
    });
  },
  soft({ ctx, a, b, p, W, H, d: [dx, dy] }) {
    const [m, c] = surface('soft', W, H);
    c.drawImage(b, 0, 0);
    const reach = (Math.abs(dx) * W + Math.abs(dy) * H) / 2 / (dx * dx + dy * dy);
    // The new picture comes in from the side opposite to where it goes.
    const g = c.createLinearGradient(W / 2 - dx * reach, H / 2 - dy * reach, W / 2 + dx * reach, H / 2 + dy * reach);
    const q = p * 1.35;
    if (q < 0.35) g.addColorStop(0, `rgba(0,0,0,${q / 0.35})`); else g.addColorStop(clamp(q - 0.35), 'rgba(0,0,0,1)');
    g.addColorStop(clamp(q), `rgba(0,0,0,${q > 1 ? (q - 1) / 0.35 : 0})`);
    c.globalCompositeOperation = 'destination-in';
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    ctx.drawImage(a, 0, 0);
    ctx.drawImage(m, 0, 0);
  },
  clock({ ctx, a, b, e, W, H, parts, back = false }) { inside(ctx, a, b, () => { for (let i = 0; i < parts; i += 1) { const t = -Math.PI / 2 + (TAU / parts) * i; ctx.moveTo(W / 2, H / 2); ctx.arc(W / 2, H / 2, W + H, t, t + (back ? -1 : 1) * (TAU / parts) * e, back); ctx.closePath(); } }); },
  fan({ ctx, a, b, e, W, H }) { inside(ctx, a, b, () => { ctx.moveTo(W / 2, H); ctx.arc(W / 2, H, W + H, -Math.PI / 2 - (Math.PI / 2) * e, -Math.PI / 2 + (Math.PI / 2) * e); ctx.closePath(); }); },
  doors({ ctx, a, b, e, W, H, vertical, open }) {
    const s = vertical ? H : W;
    inside(ctx, a, b, () => { for (const [at, len] of open ? [[s / 2 - (s / 2) * e, s * e]] : [[0, (s / 2) * e], [s - (s / 2) * e, (s / 2) * e]]) if (vertical) ctx.rect(0, at, W, len); else ctx.rect(at, 0, len, H); });
  },
  edge({ ctx, a, b, e, W, H, kind }) {
    const amp = W * 0.05;
    const x = -amp * 2 + (W + amp * 4) * e;
    const r = random(7);
    const n = kind === 'zigzag' ? 18 : 60;
    const side = new Path2D();
    side.moveTo(-amp * 4, -1);
    for (let i = 0; i <= n; i += 1) side.lineTo(x + amp * (kind === 'zigzag' ? (i % 2 ? 1 : -1) : kind === 'wave' ? Math.sin((i / n) * TAU * 3 + e * 5) : (r() - 0.5) * 1.1), (H / n) * i);
    side.lineTo(-amp * 4, H + 1);
    side.closePath();
    ctx.drawImage(a, 0, 0);
    if (kind === 'torn') Object.assign(ctx, { shadowColor: 'rgba(0,0,0,0.5)', shadowBlur: amp * 0.6, strokeStyle: '#ffffff', lineWidth: amp * 0.35 }), ctx.stroke(side), (ctx.shadowBlur = 0);
    ctx.clip(side);
    ctx.drawImage(b, 0, 0);
  },
  cover({ ctx, a, b, e, W, H, d }) { ctx.drawImage(a, 0, 0); ctx.drawImage(b, -d[0] * W * (1 - e), -d[1] * H * (1 - e)); },
  reveal({ ctx, a, b, e, W, H, d }) { ctx.drawImage(b, 0, 0); ctx.drawImage(a, d[0] * W * e, d[1] * H * e); },
  slide({ ctx, a, b, e, W, H, d }) { ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, W, H); ctx.drawImage(a, d[0] * W * e, d[1] * H * e); ctx.drawImage(b, d[0] * W * (e - 1), d[1] * H * (e - 1)); },
  whip({ ctx, a, b, p, W, H, d }) {
    const q = p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2;
    for (let i = 0; i < 10; i += 1) {
      const k = clamp(q + (i / 10 - 0.5) * bump(p) * 0.22);
      ctx.globalAlpha = 1 / (i + 1);
      ctx.drawImage(a, d[0] * W * k, d[1] * H * k);
      ctx.drawImage(b, d[0] * W * (k - 1), d[1] * H * (k - 1));
    }
  },
  cube({ ctx, a, b, e, W, H, d }) {
    const t = e * (Math.PI / 2);
    const [wa, wb] = [W * Math.cos(t), W * Math.sin(t)];
    const left = (W - wa - wb) / 2;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    if (d[0] < 0) { face(ctx, a, left, wa, e, true, W, H); face(ctx, b, left + wa, wb, 1 - e, false, W, H); } else { face(ctx, b, left, wb, 1 - e, true, W, H); face(ctx, a, left + wb, wa, e, false, W, H); }
  },
  flip({ ctx, a, b, p, W, H, vertical }) { const k = Math.abs(Math.cos(p * Math.PI)); const z = 1 - bump(p) * 0.12; const [kx, ky] = vertical ? [z, k * z] : [k * z, z]; ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 0.5 + k * 0.5; zoomed(ctx, p < 0.5 ? a : b, W, H, kx, ky); },
  swap({ ctx, a, b, p, W, H }) {
    const s = bump(p);
    const put = (image, dir, front) => { const z = 1 - s * (front ? 0.25 : 0.4); ctx.drawImage(image, (W - W * z) / 2 + dir * s * W * 0.3, (H - H * z) / 2, W * z, H * z); };
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    if (p < 0.5) { put(b, 1, false); put(a, -1, true); } else { put(a, -1, false); put(b, 1, true); }
  },
  bounce({ ctx, a, b, p, H }) {
    let t = p;
    const n = 7.5625;
    if (t < 1 / 2.75) t = n * t * t; else if (t < 2 / 2.75) { t -= 1.5 / 2.75; t = n * t * t + 0.75; } else if (t < 2.5 / 2.75) { t -= 2.25 / 2.75; t = n * t * t + 0.9375; } else { t -= 2.625 / 2.75; t = n * t * t + 0.984375; }
    ctx.drawImage(a, 0, 0);
    ctx.drawImage(b, 0, H * (t - 1));
  },
  squeeze({ ctx, a, b, e, W, H, vertical }) { const k = (vertical ? H : W) * e; if (vertical) { ctx.drawImage(b, 0, 0, W, Math.max(1, k)); ctx.drawImage(a, 0, k, W, Math.max(1, H - k)); } else { ctx.drawImage(b, 0, 0, Math.max(1, k), H); ctx.drawImage(a, k, 0, Math.max(1, W - k), H); } },
  halves({ ctx, a, b, e, W, H, vertical }) {
    ctx.drawImage(b, 0, 0);
    if (vertical) { ctx.drawImage(a, 0, 0, W, H / 2, 0, (-H / 2) * e, W, H / 2); ctx.drawImage(a, 0, H / 2, W, H / 2, 0, (H / 2) * (1 + e), W, H / 2); } else { ctx.drawImage(a, 0, 0, W / 2, H, (-W / 2) * e, 0, W / 2, H); ctx.drawImage(a, W / 2, 0, W / 2, H, (W / 2) * (1 + e), 0, W / 2, H); }
  },
  zoomThrough({ ctx, a, b, p, W, H }) { zoomed(ctx, b, W, H, 1.5 - 0.5 * (1 - (1 - p) ** 3)); ctx.globalAlpha = clamp(1.3 - p * 1.7); zoomed(ctx, a, W, H, 1 + p * p * 7); },
  photo({ ctx, a, b, p, W, H }) {
    const q = 1 - (1 - clamp(p / 0.6)) ** 3;
    const grow = clamp((p - 0.65) / 0.35);
    const k = (1.5 - 0.8 * q) * (1 - grow) + grow;
    const rim = W * 0.02 * (1 - grow);
    ctx.drawImage(a, 0, 0);
    ctx.globalAlpha = clamp(p * 5);
    ctx.translate(W / 2, H / 2);
    ctx.rotate((1 - q) * 0.5 - 0.07 * (1 - grow));
    Object.assign(ctx, { shadowColor: 'rgba(0,0,0,0.5)', shadowBlur: W * 0.03 * (1 - grow), fillStyle: '#ffffff' });
    ctx.fillRect((-W * k) / 2 - rim, (-H * k) / 2 - rim, W * k + rim * 2, H * k + rim * 2);
    ctx.shadowBlur = 0;
    ctx.drawImage(b, (-W * k) / 2, (-H * k) / 2, W * k, H * k);
  },
  blinds({ ctx, a, b, e, W, H, n, vertical }) { inside(ctx, a, b, () => { for (let i = 0; i < n; i += 1) if (vertical) ctx.rect((W / n) * i, 0, (W / n) * e, H); else ctx.rect(0, (H / n) * i, W, (H / n) * e); }); },
  stairs({ ctx, a, b, e, W, H }) { inside(ctx, a, b, () => { for (let i = 0; i < 10; i += 1) ctx.rect((W / 10) * i, 0, W / 10 + 1, H * clamp(e * 2 - i / 10)); }); },
  comb({ ctx, a, b, e, W, H, vertical }) {
    ctx.drawImage(a, 0, 0);
    for (let i = 0; i < 8; i += 1) {
      const s = (i % 2 ? 1 : -1) * (1 - e);
      if (vertical) ctx.drawImage(b, (W / 8) * i, 0, W / 8, H, (W / 8) * i, s * H, W / 8 + 1, H); else ctx.drawImage(b, 0, (H / 8) * i, W, H / 8, s * W, (H / 8) * i, W, H / 8 + 1);
    }
  },
  blocks({ ctx, a, b, p, W, H, n }) { const r = random(n); const z = W / n; inside(ctx, a, b, () => { for (let y = 0; y < Math.ceil(H / z); y += 1) for (let x = 0; x < n; x += 1) if (r() < p) ctx.rect(x * z, y * z, z + 1, z + 1); }); },
  bars({ ctx, a, b, p, W, H, vertical }) { const r = random(11); inside(ctx, a, b, () => { for (let i = 0; i < 60; i += 1) if (r() < p) { if (vertical) ctx.rect((W / 60) * i, 0, W / 60 + 1, H); else ctx.rect(0, (H / 60) * i, W, H / 60 + 1); } }); },
  spiral({ ctx, a, b, p, W, H }) {
    const [c, r] = [12, 8];
    const order = [];
    let [x0, y0, x1, y1] = [0, 0, c - 1, r - 1];
    while (x0 <= x1 && y0 <= y1) {
      for (let x = x0; x <= x1; x += 1) order.push([x, y0]);
      for (let y = y0 + 1; y <= y1; y += 1) order.push([x1, y]);
      if (y1 > y0) for (let x = x1 - 1; x >= x0; x -= 1) order.push([x, y1]);
      if (x1 > x0) for (let y = y1 - 1; y > y0; y -= 1) order.push([x0, y]);
      x0 += 1; y0 += 1; x1 -= 1; y1 -= 1;
    }
    inside(ctx, a, b, () => { for (const [x, y] of order.slice(0, Math.round(p * order.length))) ctx.rect((W / c) * x, (H / r) * y, W / c + 1, H / r + 1); });
  },
  grid({ ctx, a, b, p, W, H, shape }) {
    const z = W / 12;
    const path = new Path2D();
    for (let y = 0; y <= Math.ceil(H / z); y += 1) for (let x = 0; x <= 12; x += 1) {
      const k = clamp(p * 2 - (x / 12 + (y * z) / H) / 2);
      if (k <= 0) continue;
      const one = new Path2D();
      traceShape(one, shape, z * 0.78 * k);
      path.addPath(one, new DOMMatrix([1, 0, 0, 1, x * z, y * z]));
    }
    ctx.drawImage(a, 0, 0);
    ctx.clip(path);
    ctx.drawImage(b, 0, 0);
  },
  ripple({ ctx, a, b, p, e, W, H }) {
    const n = Math.max(40, Math.round(H / 4));
    const h = H / n;
    ctx.drawImage(p < 0.5 ? a : b, 0, 0);
    for (const [image, alpha] of [[a, 1], [b, e]]) { ctx.globalAlpha = alpha; for (let i = 0; i < n; i += 1) ctx.drawImage(image, 0, i * h, W, h, Math.sin(i * 0.22 + p * 14) * bump(p) * W * 0.035, i * h, W, h + 1); }
  },
  swirl({ ctx, a, b, p, W, H }) {
    const R = Math.hypot(W, H) / 2;
    for (let i = 110; i > 0; i -= 1) {
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.beginPath();
      ctx.arc(0, 0, (R / 110) * i, 0, TAU);
      ctx.clip();
      ctx.rotate(bump(p) * 4 * (1 - i / 110) ** 1.5 * (p < 0.5 ? 1 : -1));
      ctx.drawImage(p < 0.5 ? a : b, -W / 2, -H / 2);
      ctx.restore();
    }
  },
  shake({ ctx, a, b, p, W, H }) { const r = random(Math.floor(p * 26) + 1); const s = bump(p); ctx.translate((r() - 0.5) * W * 0.1 * s, (r() - 0.5) * H * 0.1 * s); zoomed(ctx, p < 0.5 ? a : b, W, H, 1 + s * 0.12); },
  rgb({ ctx, a, b, p, e, W, H }) {
    const shift = bump(p) * W * 0.06;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    for (const [colour, dx] of [['#ff0000', -shift], ['#00ff00', 0], ['#0000ff', shift]]) {
      const [c, g] = surface('rgb', W, H);
      g.drawImage(a, 0, 0);
      g.globalAlpha = e;
      g.drawImage(b, 0, 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'multiply';
      g.fillStyle = colour;
      g.fillRect(0, 0, W, H);
      ctx.drawImage(c, dx, 0);
    }
  },
  stretch({ ctx, a, b, p, e, W, H }) { const k = 1 + bump(p) * 2.5; zoomed(ctx, a, W, H, k, 1); ctx.globalAlpha = e; zoomed(ctx, b, W, H, k, 1); },
  scan({ ctx, a, b, e, W, H }) { const h = H / 80; inside(ctx, a, b, () => { for (let i = 0; i < 80; i += 1) { const k = clamp(e * 2 - (i % 2 ? 0.9 : 0)); ctx.rect(i % 2 ? W * (1 - k) : 0, i * h, W * k, h + 1); } }); },
  zoomBlur({ ctx, a, b, p, W, H }) { for (let i = 0; i < 12; i += 1) { ctx.globalAlpha = 1 / (i + 1); zoomed(ctx, p < 0.5 ? a : b, W, H, 1 + bump(p) * (0.2 + 0.5 * (i / 12))); } },
  tvOff({ ctx, a, b, p, W, H }) {
    const q = p < 0.5 ? p * 2 : 2 - p * 2;
    const h = Math.max(2, H * (1 - clamp(q * 1.7)));
    const w = W * (1 - clamp(q * 2.5 - 1.5));
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    if (w < 1) return;
    ctx.drawImage(p < 0.5 ? a : b, (W - w) / 2, (H - h) / 2, w, h);
    ctx.globalAlpha = clamp(q * 1.3);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect((W - w) / 2, (H - h) / 2, w, h);
  },
  melt({ ctx, a, b, p, W, H }) {
    const r = random(5);
    const w = W / 80;
    let k = r();
    ctx.drawImage(b, 0, 0);
    for (let i = 0; i < 80; i += 1) { k = clamp(k + (r() - 0.5) * 0.4); const y = Math.max(0, p * 1.9 - k * 0.7) ** 1.6 * H; if (y < H) ctx.drawImage(a, w * i, 0, w, H, w * i, y, w + 1, H); }
  },
};
export const TRANSITION_FAMILIES = Object.keys(FAMILIES);

/** Draws a transition of `def` ({ fam, params }); the context is already reset and saved. */
export function drawMore(ctx, a, b, p, def, W, H) {
  if (p <= 0 || p >= 1) { ctx.drawImage(p <= 0 ? a : b, 0, 0); return; }
  const e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
  FAMILIES[def.fam]({ ctx, a, b, p, e, W, H, ...def.params });
  ctx.filter = 'none';
}
