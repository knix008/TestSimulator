// The generated shapes and stickers of domain/presets-graphics.js. A shape is built once per size as
// polygons (outlines, and holes marked `hole`), then traced into the context; graphics.js fills and
// outlines it like its own shapes. Builders work in a box where y runs −1…1 and x runs −A…A
// (A = width / height); "square" builders design in −1…1 and are fitted or stretched to the box.
import { MORE_SHAPE_BY_ID, MORE_STICKER_BY_ID } from '../domain/presets-graphics.js';

const TAU = Math.PI * 2;
const PI = Math.PI;

// ───────────────────────── point lists (flat [x0, y0, x1, y1, …]; `hole` marks a cut-out)

const hole = (pts) => { pts.hole = true; return pts; };
const mapPts = (pts, f) => {
  const out = [];
  for (let i = 0; i < pts.length; i += 2) { const [x, y] = f(pts[i], pts[i + 1]); out.push(x, y); }
  if (pts.hole) out.hole = true;
  return out;
};
const arcPts = (cx, cy, rx, ry, a0, a1, n = 24) => {
  const out = [];
  for (let i = 0; i <= n; i += 1) { const a = a0 + ((a1 - a0) * i) / n; out.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry); }
  return out;
};
const ell = (cx, cy, rx, ry = rx, n = 72) => {
  const out = [];
  for (let i = 0; i < n; i += 1) { const a = (i * TAU) / n; out.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry); }
  return out;
};
const rect = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
const rrect = (x0, y0, x1, y1, r) => {
  const rr = Math.max(0, Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2));
  if (rr <= 1e-6) return rect(x0, y0, x1, y1);
  return [...arcPts(x1 - rr, y0 + rr, rr, rr, -PI / 2, 0, 8), ...arcPts(x1 - rr, y1 - rr, rr, rr, 0, PI / 2, 8),
    ...arcPts(x0 + rr, y1 - rr, rr, rr, PI / 2, PI, 8), ...arcPts(x0 + rr, y0 + rr, rr, rr, PI, PI * 1.5, 8)];
};
const regular = (n, r, rot = -PI / 2, cx = 0, cy = 0) => {
  const out = [];
  for (let i = 0; i < n; i += 1) { const a = rot + (i * TAU) / n; out.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
  return out;
};
const starPts = (n, ro, ri, rot = -PI / 2, cx = 0, cy = 0) => {
  const out = [];
  for (let i = 0; i < n * 2; i += 1) { const r = i % 2 ? ri : ro; const a = rot + (i * PI) / n; out.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
  return out;
};
const xf = (pts, { rot = 0, sx = 1, sy = 1, dx = 0, dy = 0, cx = 0, cy = 0 } = {}) => {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return mapPts(pts, (x, y) => { const px = (x - cx) * sx; const py = (y - cy) * sy; return [cx + px * c - py * s + dx, cy + px * s + py * c + dy]; });
};
const cubic = (x0, y0, x1, y1, x2, y2, x3, y3, n = 16, skipFirst = false) => {
  const out = [];
  for (let i = skipFirst ? 1 : 0; i <= n; i += 1) {
    const t = i / n;
    const u = 1 - t;
    out.push(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3);
  }
  return out;
};
const quad = (x0, y0, x1, y1, x2, y2, n = 12, skipFirst = false) => {
  const out = [];
  for (let i = skipFirst ? 1 : 0; i <= n; i += 1) { const t = i / n; const u = 1 - t; out.push(u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2); }
  return out;
};
/** A thick segment (a capsule when `round`). */
const seg = (x1, y1, x2, y2, hw, round = false) => {
  const a = Math.atan2(y2 - y1, x2 - x1);
  if (round) return [...arcPts(x2, y2, hw, hw, a - PI / 2, a + PI / 2, 10), ...arcPts(x1, y1, hw, hw, a + PI / 2, a + PI * 1.5, 10)];
  const nx = -Math.sin(a) * hw;
  const ny = Math.cos(a) * hw;
  return [x1 + nx, y1 + ny, x2 + nx, y2 + ny, x2 - nx, y2 - ny, x1 - nx, y1 - ny];
};
const polyline = (pts, hw) => {
  const out = [];
  for (let i = 0; i + 3 < pts.length; i += 2) out.push(seg(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], hw, true));
  return out;
};
/** Rounds every corner of a closed outline (k: how far along each edge the curve starts). */
const roundPoly = (pts, k = 0.25, steps = 6) => {
  const n = pts.length / 2;
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const px = pts[((i - 1 + n) % n) * 2]; const py = pts[((i - 1 + n) % n) * 2 + 1];
    const vx = pts[i * 2]; const vy = pts[i * 2 + 1];
    const qx = pts[((i + 1) % n) * 2]; const qy = pts[((i + 1) % n) * 2 + 1];
    out.push(...quad(vx + (px - vx) * k, vy + (py - vy) * k, vx, vy, vx + (qx - vx) * k, vy + (qy - vy) * k, steps));
  }
  if (pts.hole) out.hole = true;
  return out;
};
const heartPts = (cx, cy, w, h) => {
  const x = cx - w / 2;
  const y = cy - h / 2;
  return [...cubic(x + w / 2, y + h * 0.95, x - w * 0.1, y + h * 0.55, x + w * 0.05, y - h * 0.05, x + w / 2, y + h * 0.28, 20),
    ...cubic(x + w / 2, y + h * 0.28, x + w * 0.95, y - h * 0.05, x + w * 1.1, y + h * 0.55, x + w / 2, y + h * 0.95, 20, true).slice(0, -2)];
};
/** Keeps the part of an outline on the side where a·x + b·y + c ≤ 0 (the cut is a straight line). */
const clipHalf = (pts, a, b, c) => {
  const n = pts.length / 2;
  const out = [];
  const f = (i) => a * pts[i * 2] + b * pts[i * 2 + 1] + c;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const fi = f(i);
    const fj = f(j);
    if (fi <= 0) out.push(pts[i * 2], pts[i * 2 + 1]);
    if ((fi <= 0) !== (fj <= 0)) { const t = fi / (fi - fj); out.push(pts[i * 2] + (pts[j * 2] - pts[i * 2]) * t, pts[i * 2 + 1] + (pts[j * 2 + 1] - pts[i * 2 + 1]) * t); }
  }
  return out;
};
/** The part of circle 1 outside circle 2 (`inside` false) or inside it (true), as an arc. */
const circleArc = (c1, c2, inside, n = 120) => {
  const p = (i) => [c1[0] + Math.cos((i * TAU) / n) * c1[2], c1[1] + Math.sin((i * TAU) / n) * c1[2]];
  const in2 = (i) => { const [x, y] = p(i); return Math.hypot(x - c2[0], y - c2[1]) < c2[2]; };
  const keep = (i) => in2(((i % n) + n) % n) === inside;
  let start = -1;
  for (let i = 0; i < n; i += 1) if (keep(i) && !keep(i - 1)) { start = i; break; }
  if (start < 0) return null;
  const out = [];
  for (let k = 0; k < n && keep(start + k); k += 1) out.push(...p((start + k) % n));
  return out;
};
const joinArcs = (a, b) => {
  // Trace a, then b in whichever direction starts next to a's end.
  const [ex, ey] = [a[a.length - 2], a[a.length - 1]];
  const d0 = Math.hypot(b[0] - ex, b[1] - ey);
  const d1 = Math.hypot(b[b.length - 2] - ex, b[b.length - 1] - ey);
  const bb = [];
  if (d1 < d0) for (let i = b.length - 2; i >= 0; i -= 2) bb.push(b[i], b[i + 1]); else bb.push(...b);
  return [...a, ...bb];
};
const moonPts = (c1, c2) => { const a = circleArc(c1, c2, false); const b = circleArc(c2, c1, true); return a && b ? joinArcs(a, b) : ell(c1[0], c1[1], c1[2]); };
const signedArea = (pts) => { let s = 0; for (let i = 0; i < pts.length; i += 2) { const j = (i + 2) % pts.length; s += pts[i] * pts[j + 1] - pts[j] * pts[i + 1]; } return s / 2; };
const reversed = (pts) => { const out = []; for (let i = pts.length - 2; i >= 0; i -= 2) out.push(pts[i], pts[i + 1]); if (pts.hole) out.hole = true; return out; };
/** Outlines wind one way and holes the other, so a nonzero fill unites the outlines and cuts the holes. */
const orient = (pts) => ((signedArea(pts) > 0) === !pts.hole ? pts : reversed(pts));

const bounds = (polys) => {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const p of polys) for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); }
  return { x0, y0, x1, y1 };
};
/** Scales `polys` evenly to fill the box −A…A × −1…1 (centred, aspect kept). */
const fitTo = (polys, A, margin = 1) => {
  const b = bounds(polys);
  const k = Math.min((2 * A) / Math.max(1e-6, b.x1 - b.x0), 2 / Math.max(1e-6, b.y1 - b.y0)) * margin;
  const cx = (b.x0 + b.x1) / 2;
  const cy = (b.y0 + b.y1) / 2;
  return polys.map((p) => mapPts(p, (x, y) => [(x - cx) * k, (y - cy) * k]));
};
/** Stretches polys drawn in −1…1 to the box (x × A). */
const stretch = (polys, A) => polys.map((p) => mapPts(p, (x, y) => [x * A, y]));
/** Swaps the axes of a shape built for a box with A' = 1 / A (so one builder makes both ways). */
const transpose = (polys, A) => polys.map((p) => mapPts(p, (x, y) => [y * A, x * A]));
const mirrorX = (polys) => polys.map((p) => mapPts(p, (x, y) => [-x, y]));
const mirrorY = (polys) => polys.map((p) => mapPts(p, (x, y) => [x, -y]));

// ───────────────────────── basic shapes

const HALF = { u: [0, 1, 1, 2, PI, TAU], d: [0, -1, 1, 2, 0, PI], l: [1, 0, 2, 1, PI / 2, PI * 1.5], r: [-1, 0, 2, 1, -PI / 2, PI / 2] };

function basic(g, A) {
  switch (g.g) {
    case 'rect': return [rrect(-A, -1, A, 1, g.r * 2 * Math.min(A, 1))];
    case 'ellipse': return [ell(0, 0, A, 1)];
    case 'tri': return stretch([{ u: [0, -1, 1, 1, -1, 1], d: [-1, -1, 1, -1, 0, 1], l: [-1, 0, 1, -1, 1, 1], r: [1, 0, -1, 1, -1, -1] }[g.dir]], A);
    case 'rtri': return stretch([{ tl: [-1, -1, 1, -1, -1, 1], tr: [-1, -1, 1, -1, 1, 1], br: [1, -1, 1, 1, -1, 1], bl: [-1, -1, 1, 1, -1, 1] }[g.corner]], A);
    case 'para': { const k = Math.abs(g.skew) * 2 * A; const p = [[-A + k, -1, A, -1, A - k, 1, -A, 1]]; return g.skew < 0 ? mirrorX(p) : p; }
    case 'trap': return stretch([{ u: [-0.55, -1, 0.55, -1, 1, 1, -1, 1], d: [-1, -1, 1, -1, 0.55, 1, -0.55, 1], l: [-1, -0.55, 1, -1, 1, 1, -1, 0.55], r: [-1, -1, 1, -0.55, 1, 0.55, -1, 1] }[g.dir]], A);
    case 'half': { const [cx, cy, rx, ry, a0, a1] = HALF[g.dir]; return stretch([arcPts(cx, cy, rx, ry, a0, a1, 48)], A); }
    case 'halfRing': { const [cx, cy, rx, ry, a0, a1] = HALF[g.dir]; return stretch([[...arcPts(cx, cy, rx, ry, a0, a1, 48), ...arcPts(cx, cy, rx * 0.55, ry * 0.55, a1, a0, 48)]], A); }
    case 'quarter': { const [cx, cy, a0] = { tl: [1, 1, PI], tr: [-1, 1, PI * 1.5], br: [-1, -1, 0], bl: [1, -1, PI / 2] }[g.corner]; return stretch([[cx, cy, ...arcPts(cx, cy, 2, 2, a0, a0 + PI / 2, 32)]], A); }
    case 'pie': return fitTo([[0, 0, ...arcPts(0, 0, 1, 1, -PI / 2, -PI / 2 + (g.deg * PI) / 180, 48)]], A);
    case 'ring': return stretch([ell(0, 0, 1, 1), hole(ell(0, 0, 1 - g.t * 2, 1 - g.t * 2))], A);
    case 'crescent': { const p = fitTo([moonPts([0, 0, 1], [0.45, -0.15, 0.85])], A); return g.flip ? mirrorX(p) : p; }
    case 'lens': {
      const build = (B) => { const top = []; const bottom = []; for (let i = 0; i <= 40; i += 1) { const x = -1 + i / 20; top.push(x * B, -Math.cos((x * PI) / 2)); bottom.push(-x * B, Math.cos((x * PI) / 2)); } return [[...top, ...bottom]]; };
      return g.vertical ? transpose(build(1 / A), A) : build(A);
    }
    case 'line': return [g.round ? rrect(-A, -g.t, A, g.t, g.t) : rect(-A, -g.t, A, g.t)];
    case 'lineV': return [rect(-A * g.t, -1, A * g.t, 1)];
    case 'dash': { const L = (2 * A) / (g.n + (g.n - 1) * 0.6); return Array.from({ length: g.n }, (_, i) => rect(-A + i * L * 1.6, -0.3, -A + i * L * 1.6 + L, 0.3)); }
    case 'dots': { const sp = (2 * A) / g.n; const r = Math.min(sp * 0.32, 0.6); return Array.from({ length: g.n }, (_, i) => ell(-A + sp / 2 + i * sp, 0, r, r, 32)); }
    case 'double': return [rect(-A, -0.9, A, -0.3), rect(-A, 0.3, A, 0.9)];
    case 'diag': { const p = stretch([seg(-0.92, 0.92, 0.92, -0.92, 0.09)], A); return g.flip ? mirrorX(p) : p; }
    case 'kite': { const p = stretch([[0, -1, 1, -0.3, 0, 1, -1, -0.3]], A); return g.flip ? mirrorY(p) : p; }
    case 'super': { const out = []; for (let i = 0; i < 96; i += 1) { const a = (i * TAU) / 96; const c = Math.cos(a); const s = Math.sin(a); out.push(Math.sign(c) * Math.abs(c) ** (2 / g.n), Math.sign(s) * Math.abs(s) ** (2 / g.n)); } return stretch([out], A); }
    case 'blob': {
      let a = g.seed * 7919;
      const rnd = () => { a = (a * 16807) % 2147483647; return a / 2147483647; };
      const waves = [2, 3, 4, 5].map((k) => [k, 0.04 + rnd() * 0.09, rnd() * TAU]);
      const out = [];
      for (let i = 0; i < 96; i += 1) { const t = (i * TAU) / 96; const r = 0.8 + waves.reduce((s, [k, amp, ph]) => s + amp * Math.sin(k * t + ph), 0); out.push(Math.cos(t) * r, Math.sin(t) * r); }
      return stretch(fitTo([out], 1), A);
    }
    case 'waveBand': {
      const build = (B) => { const top = []; const bottom = []; for (let i = 0; i <= 64; i += 1) { const x = -B + (2 * B * i) / 64; const y = 0.4 * Math.sin((PI * g.n * x) / B); top.push(x, y - 0.55); bottom.unshift(x, y + 0.55); } return [[...top, ...bottom]]; };
      return g.vertical ? transpose(build(1 / A), A) : build(A);
    }
    case 'zigzag': {
      const top = []; const bottom = [];
      for (let i = 0; i <= g.n * 2; i += 1) { const x = -A + (A * i) / g.n; top.push(x, i % 2 ? 0.1 : -1); bottom.push(x, i % 2 ? 1 : -0.1); }
      return [[...top, ...reversed(bottom)]];
    }
    case 'archDoor': { const r = Math.min(A, 1); const p = [[...arcPts(0, -1 + r, r, r, PI, TAU, 32), r, 1, -r, 1]]; return g.flip ? mirrorY(p) : p; }
    case 'cylinder': {
      const ry = Math.min(0.3, 0.38 * A); const gap = 0.06;
      return [ell(0, -1 + ry, A, ry, 48), [-A, -1 + ry + gap, -A, 1 - ry, ...arcPts(0, 1 - ry, A, ry, PI, 0, 24), A, -1 + ry + gap, ...arcPts(0, -1 + ry + gap, A, ry, 0, PI, 24)]];
    }
    case 'cube': {
      const s = 0.866;
      const faces = [[0, -1, s, -0.5, 0, 0, -s, -0.5], [-s, -0.5, 0, 0, 0, 1, -s, 0.5], [0, 0, s, -0.5, s, 0.5, 0, 1]];
      return stretch(fitTo(faces.map((f) => { const cx = (f[0] + f[2] + f[4] + f[6]) / 4; const cy = (f[1] + f[3] + f[5] + f[7]) / 4; return mapPts(f, (x, y) => [cx + (x - cx) * 0.93, cy + (y - cy) * 0.93]); }), 1), A);
    }
    case 'cone': { const ry = Math.min(0.28, 0.35 * A); return [[0, -1, A, 1 - ry, ...arcPts(0, 1 - ry, A, ry, 0, PI, 32), -A, 1 - ry]]; }
    default: return null;
  }
}

// ───────────────────────── polygons and stars

const gearPts = (n, ro = 1, ri = 0.78) => {
  const out = [];
  const p = TAU / n;
  for (let i = 0; i < n; i += 1) {
    const a = i * p - PI / 2;
    for (const [r, f] of [[ri, 0], [ro, 0.18], [ro, 0.48], [ri, 0.66]]) out.push(Math.cos(a + f * p) * r, Math.sin(a + f * p) * r);
  }
  return out;
};
const sparklePts = (n, inner = 0.12, rot = -PI / 2, cx = 0, cy = 0, r = 1) => {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const a = rot + (i * TAU) / n;
    const m = a + PI / n;
    const b = a + TAU / n;
    out.push(...quad(cx + Math.cos(a) * r, cy + Math.sin(a) * r, cx + Math.cos(m) * r * inner, cy + Math.sin(m) * r * inner, cx + Math.cos(b) * r, cy + Math.sin(b) * r, 10).slice(0, -2));
  }
  return out;
};

function polygons(g, A) {
  switch (g.g) {
    case 'ngon': { let p = regular(g.n, 1, -PI / 2 + (g.flat ? PI / g.n : 0)); if (g.round) p = roundPoly(p, g.round); return fitTo([p], A); }
    case 'star': { let p = starPts(g.n, 1, g.inner); if (g.round) p = roundPoly(p, g.round); return fitTo([p], A); }
    case 'ngonRing': { const rot = -PI / 2 + (g.n % 2 ? 0 : PI / g.n); const c = Math.cos(PI / g.n); return fitTo([regular(g.n, 1, rot), hole(regular(g.n, (c - g.t) / c, rot))], A); }
    case 'starRing': return fitTo([starPts(g.n, 1, 0.48), hole(starPts(g.n, 0.66, 0.3))], A);
    case 'sparkle': return fitTo([sparklePts(g.n, g.n > 5 ? 0.22 : 0.12)], A);
    case 'arms': return fitTo([...Array.from({ length: g.n }, (_, i) => { const a = -PI / 2 + (i * TAU) / g.n; return seg(0, 0, Math.cos(a), Math.sin(a), g.hw); }), regular(Math.max(g.n, 6), g.hw * 1.6)], A);
    case 'gear': return fitTo([gearPts(g.n), hole(ell(0, 0, g.hole ? 0.55 : 0.26))], A);
    case 'pinwheel': {
      const p = TAU / g.n;
      return fitTo(Array.from({ length: g.n }, (_, i) => { const a = i * p - PI / 2; return [0, 0, Math.cos(a), Math.sin(a), Math.cos(a + p * 0.55) * 0.55, Math.sin(a + p * 0.55) * 0.55]; }), A);
    }
    default: return null;
  }
}

// ───────────────────────── arrows

const ARROWS = {
  block: [[-1, -0.36, 0.2, -0.36, 0.2, -0.9, 1, 0, 0.2, 0.9, 0.2, 0.36, -1, 0.36]],
  slim: [[-1, -0.14, 0.4, -0.14, 0.4, -0.6, 1, 0, 0.4, 0.6, 0.4, 0.14, -1, 0.14]],
  wide: [[-1, -0.24, -0.1, -0.24, -0.1, -1, 1, 0, -0.1, 1, -0.1, 0.24, -1, 0.24]],
  chevron: [[-0.6, -1, 0.0, -1, 0.6, 0, 0, 1, -0.6, 1, 0, 0]],
  dchevron: [-1, -0.15].map((x) => [x, -1, x + 0.45, -1, x + 0.95, 0, x + 0.45, 1, x, 1, x + 0.5, 0]),
  tchevron: [-1, -0.45, 0.1].map((x) => [x, -1, x + 0.32, -1, x + 0.82, 0, x + 0.32, 1, x, 1, x + 0.5, 0]),
  notched: [[-1, -0.4, 0.2, -0.4, 0.2, -0.9, 1, 0, 0.2, 0.9, 0.2, 0.4, -1, 0.4, -0.7, 0]],
  tag: [[-1, -0.75, 0.35, -0.75, 1, 0, 0.35, 0.75, -1, 0.75]],
  line: [seg(-1, 0, 0.9, 0, 0.08, true), seg(0.95, 0, 0.45, -0.55, 0.08, true), seg(0.95, 0, 0.45, 0.55, 0.08, true)],
  pointer: [[-0.9, -0.85, 1, 0, -0.9, 0.85, -0.4, 0]],
};
const ARROWS2 = {
  block: [[-1, 0, -0.4, -0.9, -0.4, -0.36, 0.4, -0.36, 0.4, -0.9, 1, 0, 0.4, 0.9, 0.4, 0.36, -0.4, 0.36, -0.4, 0.9]],
  slim: [[-1, 0, -0.5, -0.6, -0.5, -0.14, 0.5, -0.14, 0.5, -0.6, 1, 0, 0.5, 0.6, 0.5, 0.14, -0.5, 0.14, -0.5, 0.6]],
  line: [seg(-0.9, 0, 0.9, 0, 0.08, true), ...[1, -1].flatMap((s) => [seg(0.95 * s, 0, 0.45 * s, -0.55, 0.08, true), seg(0.95 * s, 0, 0.45 * s, 0.55, 0.08, true)])],
};
/** A band along an arc with a head at its end (radians, either way round). */
const arcArrow = (cx, cy, R, t, a0, a1) => {
  const dir = Math.sign(a1 - a0);
  const head = 0.55 / R;
  const end = a1 - dir * head * 0.2;
  const P = (r, a) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  return [...arcPts(cx, cy, R + t / 2, R + t / 2, a0, end, 40), ...P(R + t * 1.35, end), ...P(R, end + dir * head), ...P(R - t * 1.35, end), ...arcPts(cx, cy, R - t / 2, R - t / 2, end, a0, 40)];
};
const ROT4 = { u: -PI / 2, r: 0, d: PI / 2, l: PI };

function arrows(g, A) {
  switch (g.g) {
    case 'arrow': {
      const base = (g.double ? ARROWS2 : ARROWS)[g.style];
      const rot = (g.deg * PI) / 180;
      // Across a corner the arrow is slimmer, so it still reads as one.
      const turned = base.map((p) => xf(p, { rot, sy: g.deg % 90 ? 0.68 : 1 }));
      if (g.deg % 90) return fitTo(turned, A);
      // Along the box (like the first four arrows): stretch to it.
      return stretch(fitTo(turned, 1), A);
    }
    case 'uturn': {
      const p = [-0.75, 0.9, -0.75, 0, ...arcPts(0, 0, 0.75, 0.75, PI, TAU, 32), 0.75, 0.3, 1.05, 0.3, 0.6, 0.95, 0.15, 0.3, 0.45, 0.3, ...arcPts(0, 0, 0.45, 0.45, TAU, PI, 32), -0.45, 0.9];
      return fitTo([xf(p, { rot: { u: 0, r: PI / 2, d: PI, l: -PI / 2 }[g.dir] })], A);
    }
    case 'circular': { const p = [arcArrow(0, 0, 0.75, 0.24, -PI / 2 + 0.55, -PI / 2 + TAU - 0.35)]; return fitTo(g.cw ? p : mirrorX(p), A); }
    case 'bend': return fitTo([xf(arcArrow(0.5, 0.9, 1.1, 0.3, PI, PI * 1.5), { rot: ROT4[g.dir] })], A);
    default: return null;
  }
}

// ───────────────────────── callouts and banners

function bubbleBody(body, x0, y0, x1, y1) {
  const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2; const rx = (x1 - x0) / 2; const ry = (y1 - y0) / 2;
  switch (body) {
    case 'rect': return [rect(x0, y0, x1, y1)];
    case 'rounded': return [rrect(x0, y0, x1, y1, ry * 0.5)];
    case 'pill': return [rrect(x0, y0, x1, y1, ry)];
    case 'ellipse': return [ell(cx, cy, rx, ry)];
    case 'cloud': {
      const k = 11; const r = Math.min(rx, ry) * 0.36; const out = [ell(cx, cy, rx - r * 0.9, ry - r * 0.9)];
      for (let i = 0; i < k; i += 1) { const a = (i * TAU) / k; out.push(ell(cx + Math.cos(a) * (rx - r), cy + Math.sin(a) * (ry - r), r, r, 32)); }
      return out;
    }
    case 'jag': { const out = []; const n = 14; for (let i = 0; i < n * 2; i += 1) { const a = (i * PI) / n; const f = i % 2 ? 0.78 : 1; out.push(cx + Math.cos(a) * rx * f, cy + Math.sin(a) * ry * f); } return [out]; }
    default: return [rect(x0, y0, x1, y1)];
  }
}

function bubble(g, A) {
  const t = g.tail;
  const vertical = t === 'l' || t === 'r';
  const bx0 = t === 'l' ? -A + 0.5 : -A; const bx1 = t === 'r' ? A - 0.5 : A;
  const by0 = t === 'tl' || t === 'tr' ? -0.45 : -1; const by1 = t === 'bl' || t === 'bc' || t === 'br' ? 0.45 : 1;
  const out = bubbleBody(g.body, bx0, by0, bx1, by1);
  const midY = (by0 + by1) / 2;
  let tail;
  if (vertical) {
    const s = t === 'l' ? -1 : 1; const ex = s < 0 ? bx0 : bx1;
    tail = [ex - s * 0.55, midY - 0.2, s * A, midY + 0.55, ex - s * 0.55, midY + 0.22];
  } else {
    const down = t[0] === 'b'; const ey = down ? by1 : by0; const s = down ? 1 : -1;
    const fx = { l: -0.55 * A, c: -0.19, r: 0.55 * A - 0.38 }[t[1]];
    const tip = { l: -0.72, c: 0, r: 0.72 }[t[1]] * A;
    tail = [fx, ey - s * 0.4, tip, s, fx + 0.38, ey - s * 0.4];
  }
  out.push(tail);
  return out;
}

function ribbonEnd(end, x, inward) {
  // Points of one end from top to bottom (x is the outer edge, inward = +1 at the left end).
  const d = 0.6 * inward;
  switch (end) {
    case 'notch': return [x, -1, x + d, 0, x, 1];
    case 'point': return [x + d, -1, x, 0, x + d, 1];
    case 'slant': return [x + d, -1, x, 1];
    default: return [x, -1, x, 1];
  }
}

function callouts(g, A) {
  switch (g.g) {
    case 'bubble': return bubble(g, A);
    case 'thought': {
      const right = g.tail[1] === 'r'; const down = g.tail[0] === 'b'; const s = right ? 1 : -1; const v = down ? 1 : -1;
      return [ell(0, -v * 0.27, A, 0.72), ell(s * 0.55 * A, v * 0.66, 0.17, 0.17, 32), ell(s * 0.78 * A, v * 0.9, 0.09, 0.09, 24)];
    }
    case 'ribbon': {
      const L = g.side === 'r' ? [-A, -1, -A, 1] : ribbonEnd(g.end, -A, 1);
      const R = g.side === 'l' ? [A, -1, A, 1] : mapPts(ribbonEnd(g.end, -A, 1), (x, y) => [-x, y]);
      return [[...R, ...reversed(L)]];
    }
    case 'waveFlag': {
      const x0 = g.pole ? -A + 0.14 : -A; const top = []; const bottom = [];
      for (let i = 0; i <= 48; i += 1) { const x = x0 + ((A - x0) * i) / 48; const y = 0.18 * Math.sin(((x - x0) / (A - x0)) * TAU); top.push(x, y - 0.75); bottom.push(x, y + 0.75); }
      const out = [[...top, ...reversed(bottom)]];
      if (g.pole) out.push(rect(-A, -1, -A + 0.16, 1));
      return out;
    }
    case 'archRibbon': {
      const top = []; const bottom = [];
      for (let i = 0; i <= 40; i += 1) { const u = -1 + i / 20; const y = g.up ? -1 + 0.55 * u * u : -1 + 0.55 * (1 - u * u); top.push(u * A, y); bottom.push(u * A, y + 1.45); }
      const nL = [-A + 0.5, (top[1] + bottom[1]) / 2];
      const nR = [A - 0.5, nL[1]];
      return [[...top, ...nR, ...reversed(bottom), ...nL]];
    }
    case 'tag': {
      const p = [[-A, -1, A - 0.9, -1, A, 0, A - 0.9, 1, -A, 1]];
      if (g.hole) p.push(hole(ell(A - 0.75, 0, 0.17, 0.17, 32)));
      return g.side === 'l' ? mirrorX(p) : p;
    }
    case 'flagPole': { const p = stretch([rect(-0.92, -1, -0.78, 1), [-0.8, -1, 0.92, -1, 0.55, -0.52, 0.92, -0.05, -0.8, -0.05]], A); return g.side === 'r' ? mirrorX(p) : p; }
    case 'bookmark': { const d = A * 0.9; return [g.notch ? [-A, -1, A, -1, A, 1, 0, 1 - d, -A, 1] : [-A, -1, A, -1, A, 1 - d, 0, 1, -A, 1 - d]]; }
    case 'pennant': {
      const r = [...quad(-1, -1, 0.1, -0.3, 1, 0), ...quad(1, 0, 0.1, 0.3, -1, 1, 12, true)];
      const p = { r: [r], l: mirrorX([r]), d: [mapPts(r, (x, y) => [y, x])], u: [mapPts(r, (x, y) => [y, -x])] }[g.dir];
      return stretch(p, A);
    }
    case 'step': return [g.first ? [-A, -1, A - 0.65, -1, A, 0, A - 0.65, 1, -A, 1] : [-A, -1, A - 0.65, -1, A, 0, A - 0.65, 1, -A, 1, -A + 0.65, 0]];
    case 'lowerThird': {
      switch (g.style) {
        case 'slant': return [[-A, -1, A, -1, A - 0.8, 1, -A, 1]];
        case 'round': return [[-A, -1, A - 1, -1, ...arcPts(A - 1, 0, 1, 1, -PI / 2, PI / 2, 24), -A, 1]];
        case 'tab': return [rect(-A, -0.35, A, 1), rect(-A, -1, -A + 1.8, -0.3)];
        case 'split': return [rect(-A, -1, -A + 0.75, 1), rect(-A + 0.95, -1, A, 1)];
        case 'under': return [rect(-A, -1, A, 0.4), rect(-A, 0.65, A * 0.3, 1)];
        default: return [[-A + 0.55, -1, A, -1, A, 0.45, A - 0.55, 1, -A, 1, -A, -0.45]];
      }
    }
    case 'arrowBox': {
      const build = (B) => [[-B, -1, B - 1, -1, B - 1, -0.3, B - 0.55, -0.3, B - 0.55, -0.7, B, 0, B - 0.55, 0.7, B - 0.55, 0.3, B - 1, 0.3, B - 1, 1, -B, 1]];
      const p = g.dir === 'l' || g.dir === 'r' ? build(A) : transpose(build(1 / A), A);
      return g.dir === 'l' ? mirrorX(p) : g.dir === 'u' ? mirrorY(p) : p;
    }
    case 'signPost': return stretch([rrect(-1, -1, 1, 0.25, 0.12), ...(g.two ? [rect(-0.66, 0.2, -0.5, 1), rect(0.5, 0.2, 0.66, 1)] : [rect(-0.09, 0.2, 0.09, 1)])], A);
    case 'tab': { const p = [rrect(-A, -0.55, A, 1, 0.14), [-A + 0.05, -0.5, -A + 0.3, -1, -A + 1.4, -1, -A + 1.65, -0.5]]; return g.bottom ? mirrorY(p) : p; }
    case 'leader': {
      const p = [rrect(-A + 0.95, -1, A, 0.35, 0.16), seg(-A + 1.15, 0.2, -A + 0.16, 0.86, 0.05, true), ell(-A + 0.12, 0.88, 0.11, 0.11, 24)];
      const c = g.corner;
      return c === 'bl' ? p : c === 'br' ? mirrorX(p) : c === 'tl' ? mirrorY(p) : mirrorX(mirrorY(p));
    }
    default: return null;
  }
}

// ───────────────────────── frames and badges

function frameOutline(shape, x0, y0, x1, y1, r = 0) {
  switch (shape) {
    case 'rect': return rect(x0, y0, x1, y1);
    case 'rounded': return rrect(x0, y0, x1, y1, r);
    case 'circle': return ell((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2);
    case 'pill': return rrect(x0, y0, x1, y1, (y1 - y0) / 2);
    case 'arch': { const rr = (x1 - x0) / 2; return [...arcPts((x0 + x1) / 2, y0 + rr, rr, rr, PI, TAU, 32), x1, y1, x0, y1]; }
    case 'ticket': {
      const q = r;
      return [...arcPts(x0, y0, q, q, PI / 2, 0, 8), ...arcPts(x1, y0, q, q, PI, PI / 2, 8), ...arcPts(x1, y1, q, q, PI * 1.5, PI, 8), ...arcPts(x0, y1, q, q, 0, -PI / 2, 8)];
    }
    default: return rect(x0, y0, x1, y1);
  }
}
const sealPts = (n, ro = 1, ri = 0.86) => roundPoly(starPts(n, ro, ri), 0.3, 4);
const scallopPts = (n, r0 = 0.86, bump = 0.14) => { const out = []; const m = n * 12; for (let i = 0; i < m; i += 1) { const a = (i * TAU) / m; const r = r0 + bump * Math.abs(Math.sin((n * a) / 2)); out.push(Math.cos(a) * r, Math.sin(a) * r); } return out; };
const CHECK = [-0.84, 0.1, -0.56, -0.2, -0.16, 0.24, 0.6, -0.7, 0.88, -0.4, -0.16, 0.76];
const shieldPts = (style) => {
  switch (style) {
    case 'pointed': return [-1, -0.78, 0, -1, 1, -0.78, 1, 0.1, 0, 1, -1, 0.1];
    case 'round': return [-1, -1, 1, -1, 1, 0.15, ...arcPts(0, 0.15, 1, 0.85, 0, PI, 32), -1, 0.15];
    case 'flat': return [-0.78, -1, 0.78, -1, 1, -0.78, 1, -0.1, ...cubic(1, -0.1, 1, 0.5, 0.45, 0.82, 0, 1, 16, true), ...cubic(0, 1, -0.45, 0.82, -1, 0.5, -1, -0.1, 16, true), -1, -0.78];
    default: return [-1, -1, 0, -0.86, 1, -1, 1, -0.1, ...cubic(1, -0.1, 1, 0.55, 0.45, 0.85, 0, 1, 16, true), ...cubic(0, 1, -0.45, 0.85, -1, 0.55, -1, -0.1, 16, true)];
  }
};

function frames(g, A) {
  switch (g.g) {
    case 'frame': {
      const T = g.t * 2 * Math.min(A, 1);
      const r = g.shape === 'ticket' ? 0.35 : 0.3 * Math.min(A, 1);
      return [frameOutline(g.shape, -A, -1, A, 1, r), hole(frameOutline(g.shape, -A + T, -1 + T, A - T, 1 - T, g.shape === 'ticket' ? r + T : Math.max(0, r - T)))];
    }
    case 'doubleFrame': {
      const m = Math.min(A, 1); const t1 = 0.06 * m; const gap = 0.05 * m; const t2 = 0.025 * m; const r = 0.3 * m;
      const o = (k, rr) => frameOutline(g.shape, -A + k, -1 + k, A - k, 1 - k, Math.max(0, rr));
      return [o(0, r), hole(o(t1, r - t1)), o(t1 + gap, r - t1 - gap), hole(o(t1 + gap + t2, r - t1 - gap - t2))];
    }
    case 'heartRing': return fitTo([heartPts(0, 0, 2, 2), hole(heartPts(0, -0.04, 2 * (1 - g.t * 2.6), 2 * (1 - g.t * 2.6)))], A);
    case 'ngonRing': return polygons(g, A);
    case 'starRing': return polygons(g, A);
    case 'gear': return polygons(g, A);
    case 'corners': {
      const T = g.t * 2; const L = 0.4;
      const tl = [-A, -1, -A + L, -1, -A + L, -1 + T, -A + T, -1 + T, -A + T, -1 + L, -A, -1 + L];
      return [tl, mapPts(tl, (x, y) => [-x, y]), mapPts(tl, (x, y) => [x, -y]), mapPts(tl, (x, y) => [-x, -y])];
    }
    case 'brackets': {
      const T = 0.08;
      const left = g.round ? [...arcPts(-A + 1.3, 0, 1.3, 1, PI * 0.62, PI * 1.38, 32), ...arcPts(-A + 1.3, 0, 1.3 - T * 1.6, 1 - T, PI * 1.38, PI * 0.62, 32)]
        : [-A, -1, -A + 0.4, -1, -A + 0.4, -1 + T, -A + T, -1 + T, -A + T, 1 - T, -A + 0.4, 1 - T, -A + 0.4, 1, -A, 1];
      return [left, mapPts(left, (x, y) => [-x, y])];
    }
    case 'film': {
      const out = [rect(-A, -1, A, -0.76), rect(-A, 0.76, A, 1)];
      const n = Math.floor((2 * A) / 0.2);
      const sp = (2 * A) / n;
      for (let i = 0; i < n; i += 1) { const x = -A + sp * (i + 0.5); out.push(hole(rrect(x - 0.05, -0.93, x + 0.05, -0.83, 0.02)), hole(rrect(x - 0.05, 0.83, x + 0.05, 0.93, 0.02))); }
      return out;
    }
    case 'photoFrame': return [rect(-A, -1, A, 1), hole(rect(-A + 0.1, -0.9, A - 0.1, 0.5))];
    case 'scallopRing': return fitTo([scallopPts(g.n), hole(ell(0, 0, g.n > 14 ? 0.68 : 0.56))], A);
    case 'scallop': return fitTo([scallopPts(g.n, 0.82, 0.18)], A);
    case 'seal': return fitTo([sealPts(g.n), ...(g.hole ? [hole(ell(0, 0, 0.7)), ell(0, 0, 0.6)] : [])], A);
    case 'shield': {
      const p = shieldPts(g.style);
      const out = [p];
      if (g.hole) out.push(hole(xf(p, { sx: 0.8, sy: 0.8, dy: -0.04 })));
      return stretch(out, A);
    }
    case 'rosette': {
      const disc = g.seal ? sealPts(24, 0.72, 0.64) : ell(0, 0, 0.66);
      const tail = [-0.42, 0.05, -0.08, 0.2, -0.28, 1, -0.42, 0.82, -0.62, 0.94];
      return fitTo([xf(disc, { dy: -0.3 }), tail, mapPts(tail, (x, y) => [-x, y])], A);
    }
    case 'medal': {
      const strip = [-0.72, -1, -0.32, -1, 0.12, -0.27, -0.26, -0.27];
      const out = [strip, mapPts(strip, (x, y) => [-x, y]), ell(0, 0.4, 0.6)];
      if (g.ring) out.push(hole(ell(0, 0.4, 0.47)), ell(0, 0.4, 0.38));
      return fitTo(out, A);
    }
    case 'cutBadge': {
      const cut = { star: starPts(5, 0.62, 0.26, -PI / 2, 0, 0.05), check: mapPts(CHECK, (x, y) => [x * 0.66, y * 0.66 + 0.02]), heart: heartPts(0, 0.02, 1.15, 1.1) }[g.cut];
      return fitTo([ell(0, 0, 1), hole(cut)], A);
    }
    case 'bannerBadge': {
      const B = Math.max(A, 1.2);
      return fitTo([ell(0, -0.12, 0.88), [-B, 0.05, B, 0.05, B - 0.3, 0.3, B, 0.55, -B, 0.55, -B + 0.3, 0.3]], A);
    }
    case 'notchLabel': {
      const c = 0.35;
      if (!g.concave) return [[-A + c, -1, A - c, -1, A, -1 + c, A, 1 - c, A - c, 1, -A + c, 1, -A, 1 - c, -A, -1 + c]];
      return [frameOutline('ticket', -A, -1, A, 1, c)];
    }
    case 'octLabel': { const c = 0.6; return [[-A + c, -1, A - c, -1, A, -1 + c, A, 1 - c, A - c, 1, -A + c, 1, -A, 1 - c, -A, -1 + c]]; }
    case 'ticket': {
      const r = 0.3 * Math.min(A, 1) * 1.4;
      return [[-A, -1, A, -1, ...arcPts(A, 0, r, r, -PI / 2, -PI * 1.5, 16), A, 1, -A, 1, ...arcPts(-A, 0, r, r, PI / 2, -PI / 2, 16)]];
    }
    case 'stamp': {
      const rb = 0.07; const out = [];
      const corners = [[-A, -1], [A, -1], [A, 1], [-A, 1]];
      for (let e = 0; e < 4; e += 1) {
        const [px, py] = corners[e]; const [qx, qy] = corners[(e + 1) % 4];
        const L = Math.hypot(qx - px, qy - py); const dx = (qx - px) / L; const dy = (qy - py) / L; const nx = -dy; const ny = dx;
        const n = Math.max(2, Math.round(L / 0.22)); const sp = L / n;
        out.push(px, py);
        for (let k = 0; k < n; k += 1) {
          if (k === 0) continue;
          const s = sp * k;
          for (let j = 0; j <= 8; j += 1) { const f = PI - (j * PI) / 8; out.push(px + dx * (s + rb * Math.cos(f)) + nx * rb * Math.sin(f), py + dy * (s + rb * Math.cos(f)) + ny * rb * Math.sin(f)); }
        }
      }
      return [out];
    }
    case 'cornerRibbon': {
      const p = stretch([[-0.05, -1, 0.5, -1, 1, -0.5, 1, 0.05]], A);
      const c = g.corner;
      return c === 'tr' ? p : c === 'tl' ? mirrorX(p) : c === 'br' ? mirrorY(p) : mirrorX(mirrorY(p));
    }
    case 'dogEar': { const f = 0.55 * Math.min(A, 1) * 1.2; const gp = 0.07; return [[-A, -1, A - f - gp, -1, A - f - gp, -1 + f + gp, A, -1 + f + gp, A, 1, -A, 1], [A - f, -1, A, -1 + f, A - f, -1 + f]]; }
    case 'priceTag': return fitTo([scallopPts(20, 0.86, 0.14), hole(ell(0, -0.6, 0.12, 0.12, 32))], A);
    case 'nestBadge': {
      const o = (r) => (g.n ? regular(g.n, r, -PI / 2 + (g.n % 2 ? 0 : PI / g.n)) : ell(0, 0, r));
      return fitTo([o(1), hole(o(0.84)), o(0.74)], A);
    }
    case 'dotRing': return fitTo(Array.from({ length: g.n }, (_, i) => ell(Math.cos((i * TAU) / g.n) * 0.9, Math.sin((i * TAU) / g.n) * 0.9, 0.09, 0.09, 24)), A);
    case 'dashFrame': {
      const T = 0.05; const out = [];
      const edge = (x0, y0, x1, y1) => {
        const L = Math.hypot(x1 - x0, y1 - y0); const n = Math.max(2, Math.round(L / (g.dots ? 0.16 : 0.32))); const sp = L / n;
        for (let i = 0; i < n; i += 1) {
          const s = (i + 0.5) * sp; const x = x0 + ((x1 - x0) * s) / L; const y = y0 + ((y1 - y0) * s) / L;
          if (g.dots) out.push(ell(x, y, T * 0.9, T * 0.9, 16));
          else { const h = sp * 0.3; const ux = (x1 - x0) / L; const uy = (y1 - y0) / L; out.push(seg(x - ux * h, y - uy * h, x + ux * h, y + uy * h, T)); }
        }
      };
      const m = T * 1.1;
      edge(-A + m, -1 + m, A - m, -1 + m); edge(A - m, -1 + m, A - m, 1 - m); edge(A - m, 1 - m, -A + m, 1 - m); edge(-A + m, 1 - m, -A + m, -1 + m);
      return out;
    }
    default: return null;
  }
}

// ───────────────────────── symbols

const plusOutline = (hw, len = 1) => [-hw, -len, hw, -len, hw, -hw, len, -hw, len, hw, hw, hw, hw, len, -hw, len, -hw, hw, -len, hw, -len, -hw, -hw, -hw];
const cloudPolys = (dx = 0, dy = 0, k = 1) => [ell(-0.45, 0.12, 0.42), ell(0.05, -0.18, 0.56), ell(0.52, 0.18, 0.38), rrect(-0.86, 0.05, 0.9, 0.56, 0.25)].map((p) => xf(p, { sx: k, sy: k, dx, dy }));
const dropPts = (cx, cy, r) => { const d = r * 2.15; const a = Math.acos(r / d); return [cx, cy - d, ...arcPts(cx, cy, r, r, -PI / 2 + a, PI * 1.5 - a, 40)]; };
const facePolys = (mouth) => {
  const out = [ell(0, 0, 1), hole(ell(-0.36, -0.28, 0.13, 0.17, 24)), hole(ell(0.36, -0.28, 0.13, 0.17, 24))];
  if (mouth === 'smile') out.push(hole([...arcPts(0, 0.05, 0.58, 0.5, 0.15 * PI, 0.85 * PI, 24), ...arcPts(0, 0.05, 0.42, 0.32, 0.85 * PI, 0.15 * PI, 24)]));
  if (mouth === 'sad') out.push(hole([...arcPts(0, 0.95, 0.5, 0.42, 1.2 * PI, 1.8 * PI, 24), ...arcPts(0, 0.95, 0.36, 0.28, 1.8 * PI, 1.2 * PI, 24)]));
  if (mouth === 'wow') out.push(hole(ell(0, 0.42, 0.2, 0.26, 32)));
  return out;
};

function symbol(g) {
  switch (g.kind) {
    case 'heartOutline': return [heartPts(0, 0, 2, 2), hole(heartPts(0, -0.04, 1.62, 1.62))];
    case 'heartOutlineB': return [heartPts(0, 0, 2, 2), hole(heartPts(0, -0.05, 1.2, 1.2))];
    case 'heartTiltL': return [xf(heartPts(0, 0, 2, 2), { rot: -0.3 })];
    case 'heartTiltR': return [xf(heartPts(0, 0, 2, 2), { rot: 0.3 })];
    case 'hearts2': return [xf(heartPts(-0.25, 0.1, 1.5, 1.5), { rot: -0.2 }), xf(heartPts(0.45, -0.25, 1.05, 1.05), { rot: 0.25 })];
    case 'heartBroken': {
      const h = heartPts(0, 0, 2, 2);
      return [xf(clipHalf(h, 1, 0.15, 0.02), { rot: -0.12, dx: -0.1, cx: 0, cy: 1 }), xf(clipHalf(h, -1, -0.15, 0.02), { rot: 0.12, dx: 0.1, cx: 0, cy: 1 })];
    }
    case 'checkThin': return polyline([-0.85, 0.05, -0.3, 0.6, 0.85, -0.6], 0.08);
    case 'checkBold': return polyline([-0.8, 0.05, -0.3, 0.55, 0.8, -0.55], 0.2);
    case 'checkCircle': return [ell(0, 0, 1), hole(mapPts(CHECK, (x, y) => [x * 0.66, y * 0.66 + 0.02]))];
    case 'checkSquare': return [rrect(-1, -1, 1, 1, 0.25), hole(mapPts(CHECK, (x, y) => [x * 0.7, y * 0.7 + 0.02]))];
    case 'xThin': return [seg(-0.9, -0.9, 0.9, 0.9, 0.08, true), seg(-0.9, 0.9, 0.9, -0.9, 0.08, true)];
    case 'xBold': return [seg(-0.8, -0.8, 0.8, 0.8, 0.22, true), seg(-0.8, 0.8, 0.8, -0.8, 0.22, true)];
    case 'xCircle': return [ell(0, 0, 1), hole(xf(plusOutline(0.13, 0.58), { rot: PI / 4 }))];
    case 'xSquare': return [rrect(-1, -1, 1, 1, 0.25), hole(xf(plusOutline(0.13, 0.62), { rot: PI / 4 }))];
    case 'plusThin': return [plusOutline(0.08)];
    case 'plusBold': return [plusOutline(0.3)];
    case 'plusRound': return [seg(0, -0.85, 0, 0.85, 0.2, true), seg(-0.85, 0, 0.85, 0, 0.2, true)];
    case 'plusCircle': return [ell(0, 0, 1), hole(plusOutline(0.13, 0.6))];
    case 'minus': return [rect(-1, -0.14, 1, 0.14)];
    case 'minusBold': return [rrect(-1, -0.3, 1, 0.3, 0.1)];
    case 'minusCircle': return [ell(0, 0, 1), hole(rect(-0.6, -0.13, 0.6, 0.13))];
    case 'equals': return [rect(-1, -0.5, 1, -0.18), rect(-1, 0.18, 1, 0.5)];
    case 'divide': return [rect(-1, -0.14, 1, 0.14), ell(0, -0.62, 0.2, 0.2, 32), ell(0, 0.62, 0.2, 0.2, 32)];
    case 'percent': return [seg(0.75, -0.95, -0.75, 0.95, 0.1), ell(-0.58, -0.55, 0.34), hole(ell(-0.58, -0.55, 0.17)), ell(0.58, 0.55, 0.34), hole(ell(0.58, 0.55, 0.17))];
    case 'hash': return [seg(-0.25, -1, -0.45, 1, 0.1), seg(0.45, -1, 0.25, 1, 0.1), rect(-0.95, -0.45, 0.95, -0.27), rect(-0.95, 0.27, 0.95, 0.45)];
    case 'play': return [roundPoly([-0.75, -1, 1, 0, -0.75, 1], 0.1)];
    case 'playCircle': return [ell(0, 0, 1), hole([-0.3, -0.5, 0.55, 0, -0.3, 0.5])];
    case 'pause': return [rrect(-0.75, -1, -0.2, 1, 0.1), rrect(0.2, -1, 0.75, 1, 0.1)];
    case 'pauseCircle': return [ell(0, 0, 1), hole(rect(-0.38, -0.48, -0.12, 0.48)), hole(rect(0.12, -0.48, 0.38, 0.48))];
    case 'ffwd': return [[-1, -0.7, 0, 0, -1, 0.7], [0, -0.7, 1, 0, 0, 0.7]];
    case 'rewind': return [[1, -0.7, 0, 0, 1, 0.7], [0, -0.7, -1, 0, 0, 0.7]];
    case 'next': return [[-0.8, -0.8, 0.45, 0, -0.8, 0.8], rect(0.5, -0.8, 0.75, 0.8)];
    case 'prev': return [[0.8, -0.8, -0.45, 0, 0.8, 0.8], rect(-0.75, -0.8, -0.5, 0.8)];
    case 'eject': return [[-0.9, 0.25, 0, -0.8, 0.9, 0.25], rect(-0.9, 0.5, 0.9, 0.8)];
    case 'sun8': case 'sun12': {
      const n = g.kind === 'sun8' ? 8 : 12; const out = [ell(0, 0, 0.5)];
      for (let i = 0; i < n; i += 1) { const a = (i * TAU) / n; const w = PI / n * 0.55; out.push([Math.cos(a - w) * 0.62, Math.sin(a - w) * 0.62, Math.cos(a) * 1, Math.sin(a) * 1, Math.cos(a + w) * 0.62, Math.sin(a + w) * 0.62]); }
      return out;
    }
    case 'sunRound': return [ell(0, 0, 0.52), ...Array.from({ length: 8 }, (_, i) => ell(Math.cos((i * TAU) / 8) * 0.84, Math.sin((i * TAU) / 8) * 0.84, 0.14, 0.14, 24))];
    case 'moonL': return [moonPts([0, 0, 1], [0.5, -0.28, 0.86])];
    case 'moonR': return mirrorX([moonPts([0, 0, 1], [0.5, -0.28, 0.86])]);
    case 'cloud1': return cloudPolys();
    case 'cloud2': return [ell(-0.55, 0.2, 0.36), ell(-0.15, -0.2, 0.46), ell(0.35, -0.3, 0.42), ell(0.68, 0.12, 0.32), rrect(-0.9, 0.1, 1, 0.55, 0.22)];
    case 'cloudRain': return [...cloudPolys(0, -0.35, 0.9), ...[-0.5, 0, 0.5].map((x) => xf(dropPts(x, 0.75, 0.14), { rot: 0.3, cx: x, cy: 0.75 }))];
    case 'bolt1': return [[0.2, -1, -0.65, 0.12, -0.05, 0.12, -0.3, 1, 0.65, -0.18, 0.05, -0.18, 0.35, -1]];
    case 'bolt2': return [[0.05, -1, -0.7, 0.2, -0.05, 0.2, -0.35, 1, 0.75, -0.25, 0.1, -0.25, 0.55, -1]];
    case 'drop': return [dropPts(0, 0.3, 0.62)];
    case 'dropDown': return mirrorY([dropPts(0, 0.3, 0.62)]);
    case 'snowflake': {
      const out = [];
      for (let i = 0; i < 6; i += 1) {
        const a = (i * TAU) / 6 - PI / 2; const c = Math.cos(a); const s = Math.sin(a);
        out.push(seg(0, 0, c, s, 0.07, true));
        for (const k of [-1, 1]) { const b = a + k * 0.7; out.push(seg(c * 0.55, s * 0.55, c * 0.55 + Math.cos(b) * 0.32, s * 0.55 + Math.sin(b) * 0.32, 0.06, true)); }
      }
      return out;
    }
    case 'umbrella': {
      const canopy = [...arcPts(0, 0, 1, 0.95, PI, TAU, 40)];
      for (let i = 3; i >= 1; i -= 1) { const x0 = -1 + (2 * i) / 3; const x1 = x0 - 2 / 3; canopy.push(...quad(x0, 0, (x0 + x1) / 2, -0.18, x1, 0, 8, true)); }
      return [canopy, seg(0, -0.05, 0, 0.72, 0.07), ...polyline([0, 0.72, ...arcPts(-0.2, 0.72, 0.2, 0.2, 0, PI, 10).slice(2)], 0.07)];
    }
    case 'rainbow': return [0, 1, 2].map((i) => { const ro = 1 - i * 0.3; return [...arcPts(0, 0.55, ro * 1.6, ro, PI, TAU, 40), ...arcPts(0, 0.55, (ro - 0.22) * 1.6, ro - 0.22, TAU, PI, 40)]; });
    case 'leaf1': { const top = []; const bottom = []; for (let i = 0; i <= 30; i += 1) { const x = -1 + i / 15; top.push(x, -0.55 * Math.cos((x * PI) / 2)); bottom.push(-x, 0.55 * Math.cos((x * PI) / 2)); } return [xf([...top, ...bottom], { rot: -PI / 4, sx: 0.85, sy: 0.85 }), seg(-0.95, 0.95, -0.5, 0.5, 0.06, true)]; }
    case 'leaf2': return [[...cubic(-0.8, 0.8, -0.9, -0.3, 0.1, -0.9, 0.9, -0.9, 20), ...cubic(0.9, -0.9, 0.8, 0.0, 0.2, 0.75, -0.8, 0.8, 20, true)], seg(-1, 1, -0.6, 0.6, 0.06, true)];
    case 'flower4': case 'flower5': case 'flower6': case 'flower7': case 'flower8': {
      const n = g.n; const out = [ell(0, 0, 0.3)];
      for (let i = 0; i < n; i += 1) out.push(xf(ell(0.5, 0, 0.48, Math.min(0.32, 1.6 / n), 40), { rot: -PI / 2 + (i * TAU) / n }));
      return out;
    }
    case 'clover3': case 'clover4': {
      const n = g.kind === 'clover3' ? 3 : 4; const out = [seg(0, 0.1, 0.35, 1, 0.07, true)];
      for (let i = 0; i < n; i += 1) out.push(xf(heartPts(0, -0.45, 0.9, 0.95), { rot: (i * TAU) / n + (n === 4 ? PI / 4 : 0), cx: 0, cy: 0 }));
      return out;
    }
    case 'tree': return [[0, -1, 0.55, -0.45, 0.3, -0.45, 0.75, 0.1, 0.45, 0.1, 0.9, 0.62, -0.9, 0.62, -0.45, 0.1, -0.75, 0.1, -0.3, -0.45, -0.55, -0.45], rect(-0.14, 0.55, 0.14, 1)];
    case 'flame': return [[...cubic(0, 1, 0.95, 0.9, 0.75, -0.25, 0.05, -1, 20), ...cubic(0.05, -1, 0.15, -0.45, -0.25, -0.25, -0.3, -0.55, 12, true), ...cubic(-0.3, -0.55, -0.95, 0, -0.85, 0.9, 0, 1, 16, true).slice(0, -2)]];
    case 'house': return [[0, -1, 1, -0.1, 0.75, -0.1, 0.75, 1, 0.2, 1, 0.2, 0.35, -0.2, 0.35, -0.2, 1, -0.75, 1, -0.75, -0.1, -1, -0.1]];
    case 'pin': return [mirrorY([dropPts(0, 0.3, 0.62)])[0], hole(ell(0, -0.3, 0.25, 0.25, 32))];
    case 'magnifier': return [ell(-0.25, -0.25, 0.7), hole(ell(-0.25, -0.25, 0.5)), seg(0.22, 0.22, 0.95, 0.95, 0.14, true)];
    case 'lock': return [rrect(-0.75, -0.1, 0.75, 1, 0.12), [-0.58, -0.08, -0.58, -0.45, ...arcPts(0, -0.45, 0.58, 0.55, PI, TAU, 24), 0.58, -0.08, 0.36, -0.08, 0.36, -0.45, ...arcPts(0, -0.45, 0.36, 0.33, TAU, PI, 24), -0.36, -0.08], hole(ell(0, 0.38, 0.13, 0.13, 24)), hole(rect(-0.05, 0.4, 0.05, 0.7))];
    case 'bell': return [[...cubic(0, -0.82, 0.62, -0.82, 0.7, -0.2, 0.72, 0.45, 16), 0.95, 0.68, -0.95, 0.68, ...cubic(-0.72, 0.45, -0.7, -0.2, -0.62, -0.82, 0, -0.82, 16)], ell(0, 0.84, 0.16, 0.16, 24), ell(0, -0.86, 0.12, 0.12, 24)];
    case 'power': return [[...arcPts(0, 0.05, 0.95, 0.95, -PI / 2 + 0.55, PI * 1.5 - 0.55, 40), ...arcPts(0, 0.05, 0.72, 0.72, PI * 1.5 - 0.55, -PI / 2 + 0.55, 40)], rrect(-0.11, -1, 0.11, 0.1, 0.1)];
    case 'bulb': return [ell(0, -0.35, 0.65), [-0.38, 0.1, 0.38, 0.1, 0.3, 0.5, -0.3, 0.5], rrect(-0.32, 0.56, 0.32, 0.7, 0.05), rrect(-0.28, 0.76, 0.28, 0.9, 0.05), rrect(-0.15, 0.94, 0.15, 1, 0.03)];
    case 'crown1': return [[-1, -0.55, -0.5, 0.05, 0, -0.85, 0.5, 0.05, 1, -0.55, 0.82, 0.5, -0.82, 0.5], rect(-0.82, 0.62, 0.82, 0.88)];
    case 'crown2': return [[-1, 0.5, -1, -0.55, -0.75, -0.05, -0.5, -0.85, -0.25, -0.05, 0, -1, 0.25, -0.05, 0.5, -0.85, 0.75, -0.05, 1, -0.55, 1, 0.5], rect(-1, 0.62, 1, 0.9)];
    case 'gem': return [[-0.6, -0.8, 0.6, -0.8, 1, -0.32, -1, -0.32], [-1, -0.22, 1, -0.22, 0, 1]];
    case 'note1': return [xf(ell(-0.3, 0.62, 0.38, 0.27, 40), { rot: -0.4, cx: -0.3, cy: 0.62 }), rect(0.0, -1, 0.13, 0.6), [0.13, -1, 0.13, -0.7, 0.62, -0.3, 0.6, -0.62]];
    case 'note2': return [xf(ell(-0.6, 0.65, 0.32, 0.23, 40), { rot: -0.4, cx: -0.6, cy: 0.65 }), xf(ell(0.55, 0.45, 0.32, 0.23, 40), { rot: -0.4, cx: 0.55, cy: 0.45 }), rect(-0.34, -0.7, -0.22, 0.62), rect(0.81, -0.9, 0.93, 0.42), [-0.34, -0.7, 0.93, -0.9, 0.93, -0.62, -0.34, -0.42]];
    case 'person': return [ell(0, -0.55, 0.4), arcPts(0, 1, 0.88, 0.9, PI, TAU, 40)];
    case 'eye': {
      const top = []; const bottom = [];
      for (let i = 0; i <= 40; i += 1) { const x = -1 + i / 20; top.push(x * 1.7, -0.95 * Math.cos((x * PI) / 2)); bottom.push(-x * 1.7, 0.95 * Math.cos((x * PI) / 2)); }
      return [[...top, ...bottom], hole(ell(0, 0, 0.58)), ell(0, 0, 0.3)];
    }
    case 'wifi': {
      const band = (r0, r1) => [...arcPts(0, 0.75, r1, r1, -PI * 0.78, -PI * 0.22, 24), ...arcPts(0, 0.75, r0, r0, -PI * 0.22, -PI * 0.78, 24)];
      return [band(0.5, 0.75), band(1.0, 1.25), band(1.5, 1.75), ell(0, 0.75, 0.18, 0.18, 24)];
    }
    case 'signal': return [0, 1, 2, 3].map((i) => rrect(-1 + i * 0.55, 0.6 - i * 0.52, -0.62 + i * 0.55, 1, 0.06));
    case 'battery1': case 'battery2': case 'battery3': case 'battery4':
      return [rrect(-1.6, -0.8, 1.42, 0.8, 0.18), hole(rect(-1.45, -0.65, 1.27, 0.65)), rect(-1.34, -0.54, -1.34 + (2.5 * g.level) / 4, 0.54), rrect(1.42, -0.3, 1.66, 0.3, 0.06)];
    case 'bullseye': return [ell(0, 0, 1), hole(ell(0, 0, 0.8)), ell(0, 0, 0.6), hole(ell(0, 0, 0.4)), ell(0, 0, 0.2)];
    case 'bullseye2': return [ell(0, 0, 1), hole(ell(0, 0, 0.66)), ell(0, 0, 0.4)];
    case 'crosshair': return [ell(0, 0, 0.72), hole(ell(0, 0, 0.58)), rect(-0.07, -1, 0.07, -0.3), rect(-0.07, 0.3, 0.07, 1), rect(-1, -0.07, -0.3, 0.07), rect(0.3, -0.07, 1, 0.07), ell(0, 0, 0.1, 0.1, 20)];
    case 'infinity': return [ell(-0.72, 0, 0.9, 0.75), hole(ell(-0.72, 0, 0.62, 0.48)), ell(0.72, 0, 0.9, 0.75), hole(ell(0.72, 0, 0.62, 0.48))];
    case 'hourglass': return [[-0.8, -1, 0.8, -1, 0.8, -0.85, 0.1, 0, 0.8, 0.85, 0.8, 1, -0.8, 1, -0.8, 0.85, -0.1, 0, -0.8, -0.85]];
    case 'peace': return [ell(0, 0, 1), hole(ell(0, 0, 0.8)), rect(-0.08, -0.9, 0.08, 0.9), seg(0, 0.1, 0.62, 0.62, 0.08), seg(0, 0.1, -0.62, 0.62, 0.08)];
    case 'asterisk5': case 'asterisk6': case 'asterisk8': return Array.from({ length: g.n }, (_, i) => { const a = -PI / 2 + (i * TAU) / g.n; return seg(0, 0, Math.cos(a), Math.sin(a), 0.13, true); });
    case 'sparkleTrio': return [sparklePts(4, 0.12, -PI / 2, -0.25, 0.2, 0.75), sparklePts(4, 0.12, -PI / 2, 0.6, -0.55, 0.4), sparklePts(4, 0.12, -PI / 2, 0.65, 0.65, 0.28)];
    case 'sparkleOne': return [sparklePts(4, 0.1)];
    case 'spade': return [mirrorY([heartPts(0, 0, 2, 1.7)])[0].map((v, i) => (i % 2 ? v - 0.2 : v)), [-0.05, 0.4, 0.05, 0.4, 0.4, 1, -0.4, 1]];
    case 'club': return [ell(0, -0.5, 0.42), ell(-0.48, 0.12, 0.42), ell(0.48, 0.12, 0.42), ell(0, 0.05, 0.25), [-0.06, 0.1, 0.06, 0.1, 0.4, 1, -0.4, 1]];
    case 'flag': { const top = []; const bottom = []; for (let i = 0; i <= 24; i += 1) { const x = -0.7 + (1.6 * i) / 24; const y = 0.12 * Math.sin(((x + 0.7) / 1.6) * TAU); top.push(x, y - 0.95); bottom.push(x, y - 0.05); } return [rect(-0.9, -1, -0.74, 1), [...top, ...reversed(bottom)]]; }
    case 'clock': return [ell(0, 0, 1), hole(ell(0, 0, 0.82)), seg(0, 0, 0, -0.6, 0.08, true), seg(0, 0, 0.42, 0.2, 0.08, true)];
    case 'envelope': return [rrect(-1.6, -1, 1.6, 1, 0.12), hole(seg(-1.4, -0.8, 0, 0.25, 0.05)), hole(seg(0, 0.25, 1.4, -0.8, 0.05))];
    case 'arrowCircle': return [ell(0, 0, 1), hole([-0.55, -0.12, 0.05, -0.12, 0.05, -0.42, 0.6, 0, 0.05, 0.42, 0.05, 0.12, -0.55, 0.12])];
    case 'faceSmile': return facePolys('smile');
    case 'faceSad': return facePolys('sad');
    case 'faceWow': return facePolys('wow');
    default: return null;
  }
}

// ───────────────────────── building and tracing

function build(geo, A) {
  if (geo.g === 'sym') { const p = symbol(geo); return p && fitTo(p, A); }
  return basic(geo, A) ?? polygons(geo, A) ?? arrows(geo, A) ?? callouts(geo, A) ?? frames(geo, A);
}

const cache = new Map();
/** The outlines of a generated shape in a w × h box, inset by `m` (cached per size). */
export function shapePolygons(kind, w, h, m = 0) {
  const item = MORE_SHAPE_BY_ID.get(kind);
  if (!item) return null;
  const key = `${kind}|${Math.round(w)}|${Math.round(h)}|${Math.round(m)}`;
  let polys = cache.get(key);
  if (!polys) {
    const bw = Math.max(1, w - 2 * m);
    const bh = Math.max(1, h - 2 * m);
    const A = bw / bh;
    let built = build(item.geo, A) ?? [rect(-A, -1, A, 1)];
    // A box squeezed far from the shape's own proportions: shrink the shape to fit inside it.
    const b = bounds(built);
    if (b.x0 < -A - 1e-3 || b.x1 > A + 1e-3 || b.y0 < -1 - 1e-3 || b.y1 > 1 + 1e-3) built = fitTo(built, A);
    polys = built.filter((p) => p.length >= 6).map((p) => mapPts(orient(p), (x, y) => [w / 2 + (x * bh) / 2, h / 2 + (y * bh) / 2]));
    if (cache.size > 800) cache.clear();
    cache.set(key, polys);
  }
  return polys;
}

/** Traces a generated shape as the current path; returns the fill rule, or null when `kind` is not one. */
export function moreShapePath(ctx, kind, w, h, m = 0) {
  const polys = shapePolygons(kind, w, h, m);
  if (!polys) return null;
  ctx.beginPath();
  for (const p of polys) {
    ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    ctx.closePath();
  }
  return 'nonzero';
}

/** The box of a generated shape before scaling: [w, h] as fractions of the shorter side, 'full', or null. */
export function moreShapeBox(kind) {
  const item = MORE_SHAPE_BY_ID.get(kind);
  return item ? (item.box ?? [0.32, 0.32]) : null;
}

/** The character of an emoji sticker, or ''. */
export const moreStickerEmoji = (kind) => MORE_STICKER_BY_ID.get(kind)?.emoji ?? (/^e[0-9a-f]{4,5}$/.test(kind) ? `${String.fromCodePoint(parseInt(kind.slice(1), 16))}${kind.length === 5 ? '\ufe0f' : ''}` : '');

/**
 * Draws an animated sticker (a shape that moves) at clip time `t`; `drawShape` is graphics.js's.
 * Returns false when `sticker.kind` is not one.
 */
export function drawMoreSticker(ctx, sticker, w, h, t, drawShape) {
  const item = MORE_STICKER_BY_ID.get(sticker?.kind);
  if (!item?.anim) return false;
  const s = Math.min(w, h);
  const g = s * 0.8;
  const appear = 1 - (1 - Math.min(1, Math.max(0, t / 0.4))) ** 3;
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(appear, appear);
  switch (item.anim) {
    case 'spin': ctx.rotate(t * 2); break;
    case 'pulse': { const k = 1 + Math.max(0, Math.sin(t * 5)) * 0.14; ctx.scale(k, k); break; }
    case 'bounce': { const b = Math.abs(Math.sin(t * 4)); ctx.translate(0, -b * s * 0.1); ctx.scale(1 + (1 - b) * 0.06, 1 - (1 - b) * 0.06); break; }
    case 'swing': ctx.rotate(Math.sin(t * 4) * 0.35); break;
    case 'blink': ctx.globalAlpha *= 0.3 + 0.7 * (0.5 + 0.5 * Math.cos(t * 6)); break;
    case 'float': ctx.translate(0, Math.sin(t * 2.5) * s * 0.07); break;
    default: break;
  }
  ctx.translate(-g / 2, -g / 2);
  drawShape(ctx, { kind: item.glyph, fill: sticker.color ?? item.color, stroke: '', strokeWidth: 0 }, g, g);
  ctx.restore();
  return true;
}
