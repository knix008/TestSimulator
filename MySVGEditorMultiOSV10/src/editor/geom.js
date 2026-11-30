// 2D affine matrices { a, b, c, d, e, f } (the SVG order: x' = a·x + c·y + e, y' = b·x + d·y + f),
// points { x, y } and rectangles { x, y, width, height }. Pure — no DOM — so node tests use it.

export const IDENTITY = Object.freeze({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });

export const matrix = (a = 1, b = 0, c = 0, d = 1, e = 0, f = 0) => ({ a, b, c, d, e, f });

/** m1 · m2 (m2 is applied first). */
export function multiply(m1, m2) {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f,
  };
}

/** The product of several matrices, left to right (the last is applied first). */
export const compose = (...list) => list.reduce((acc, m) => multiply(acc, m), IDENTITY);

export function invert(m) {
  const det = m.a * m.d - m.b * m.c;
  if (!det || !Number.isFinite(det)) return { ...IDENTITY };
  return {
    a: m.d / det,
    b: -m.b / det,
    c: -m.c / det,
    d: m.a / det,
    e: (m.c * m.f - m.d * m.e) / det,
    f: (m.b * m.e - m.a * m.f) / det,
  };
}

export const apply = (m, p) => ({ x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f });
/** A vector (no translation). */
export const applyVector = (m, p) => ({ x: m.a * p.x + m.c * p.y, y: m.b * p.x + m.d * p.y });

export const translate = (tx, ty = 0) => matrix(1, 0, 0, 1, tx, ty);
export const scale = (sx, sy = sx) => matrix(sx, 0, 0, sy, 0, 0);
export function rotate(deg, cx = 0, cy = 0) {
  const r = (deg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return compose(translate(cx, cy), matrix(cos, sin, -sin, cos, 0, 0), translate(-cx, -cy));
}
export const skewX = (deg) => matrix(1, 0, Math.tan((deg * Math.PI) / 180), 1, 0, 0);
export const skewY = (deg) => matrix(1, Math.tan((deg * Math.PI) / 180), 0, 1, 0, 0);
/** Scale by (sx, sy) around (cx, cy). */
export const scaleAt = (sx, sy, cx, cy) => compose(translate(cx, cy), scale(sx, sy), translate(-cx, -cy));

export const isIdentity = (m, eps = 1e-9) => Math.abs(m.a - 1) < eps && Math.abs(m.b) < eps && Math.abs(m.c) < eps && Math.abs(m.d - 1) < eps && Math.abs(m.e) < eps && Math.abs(m.f) < eps;
/** Only translation and scaling (no rotation, no skew). */
export const isAxisAligned = (m, eps = 1e-9) => Math.abs(m.b) < eps && Math.abs(m.c) < eps;
export const determinant = (m) => m.a * m.d - m.b * m.c;

/** From a DOMMatrix / SVGMatrix (or anything with a–f). */
export const fromDom = (m) => (m ? { a: m.a, b: m.b, c: m.c, d: m.d, e: m.e, f: m.f } : { ...IDENTITY });

/**
 * Translation, rotation (degrees), scale and skew of a matrix: m = T · R · Skew · S.
 * Used to show a rotated object's angle and to rebuild a matrix from the numbers.
 */
export function decompose(m) {
  const { a, b, c, d, e, f } = m;
  const scaleX = Math.hypot(a, b);
  const rotation = (Math.atan2(b, a) * 180) / Math.PI;
  const det = a * d - b * c;
  const scaleY = scaleX ? det / scaleX : Math.hypot(c, d);
  const skew = scaleX ? (Math.atan2(a * c + b * d, scaleX * scaleX) * 180) / Math.PI : 0;
  return { translateX: e, translateY: f, rotation, scaleX, scaleY, skewX: skew };
}

const NUM = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?';

/** The matrix of an SVG transform attribute ("translate(10) rotate(30 5 5) …"). */
export function parseTransform(text) {
  let m = { ...IDENTITY };
  if (!text) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/gi;
  let hit;
  while ((hit = re.exec(String(text)))) {
    const args = (hit[2].match(new RegExp(NUM, 'g')) ?? []).map(Number);
    const name = hit[1].toLowerCase();
    let t = IDENTITY;
    if (name === 'matrix' && args.length >= 6) t = matrix(...args.slice(0, 6));
    else if (name === 'translate') t = translate(args[0] ?? 0, args[1] ?? 0);
    else if (name === 'scale') t = scale(args[0] ?? 1, args[1] ?? args[0] ?? 1);
    else if (name === 'rotate') t = rotate(args[0] ?? 0, args[1] ?? 0, args[2] ?? 0);
    else if (name === 'skewx') t = skewX(args[0] ?? 0);
    else if (name === 'skewy') t = skewY(args[0] ?? 0);
    m = multiply(m, t);
  }
  return m;
}

/** A number for an attribute: rounded to `precision` decimals, no trailing zeros, no "-0". */
export function fmt(n, precision = 3) {
  if (!Number.isFinite(n)) return '0';
  const p = 10 ** precision;
  let v = Math.round(n * p) / p;
  if (Object.is(v, -0) || Math.abs(v) < 1 / p / 2) v = 0;
  return String(v);
}

/** The shortest transform attribute for a matrix ('' for the identity). */
export function transformString(m, precision = 4) {
  if (isIdentity(m, 1e-7)) return '';
  const n = (v) => fmt(v, precision);
  if (Math.abs(m.a - 1) < 1e-7 && Math.abs(m.b) < 1e-7 && Math.abs(m.c) < 1e-7 && Math.abs(m.d - 1) < 1e-7) return `translate(${n(m.e)}${Math.abs(m.f) > 1e-7 ? ` ${n(m.f)}` : ''})`;
  return `matrix(${[m.a, m.b, m.c, m.d, m.e, m.f].map(n).join(' ')})`;
}

// ───────────────────────── points and rectangles

export const dist = (p, q) => Math.hypot(q.x - p.x, q.y - p.y);
export const lerp = (p, q, t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
export const angleOf = (p, q) => (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;

/** The point snapped to the nearest multiple of `step` degrees around `origin` (Shift / Ctrl while drawing). */
export function snapAngle(origin, p, step = 15) {
  const r = dist(origin, p);
  const a = (Math.round(angleOf(origin, p) / step) * step * Math.PI) / 180;
  return { x: origin.x + r * Math.cos(a), y: origin.y + r * Math.sin(a) };
}

export function rectFromPoints(p, q) {
  const x = Math.min(p.x, q.x);
  const y = Math.min(p.y, q.y);
  return { x, y, width: Math.abs(q.x - p.x), height: Math.abs(q.y - p.y) };
}

export function boundsOfPoints(points) {
  if (!points.length) return null;
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const p of points) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export function unionRect(a, b) {
  if (!a) return b ? { ...b } : null;
  if (!b) return { ...a };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

export const rectCorners = (r) => [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y }, { x: r.x + r.width, y: r.y + r.height }, { x: r.x, y: r.y + r.height }];
/** The axis-aligned bounds of a rectangle after a matrix. */
export const transformRect = (m, r) => boundsOfPoints(rectCorners(r).map((p) => apply(m, p)));
export const rectCenter = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
export const contains = (outer, inner) => inner.x >= outer.x - 1e-6 && inner.y >= outer.y - 1e-6 && inner.x + inner.width <= outer.x + outer.width + 1e-6 && inner.y + inner.height <= outer.y + outer.height + 1e-6;
export const intersects = (a, b) => a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;
export const pointInRect = (p, r) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;

/** The nine reference points of a box (the transform "origin" picker): tl, t, tr, l, c, r, bl, b, br. */
export function anchorPoint(r, anchor) {
  const ax = { l: 0, c: 0.5, r: 1 };
  const ay = { t: 0, c: 0.5, b: 1 };
  const [v, h] = anchor === 'c' ? ['c', 'c'] : anchor.length === 1 ? (['t', 'b'].includes(anchor) ? [anchor, 'c'] : ['c', anchor]) : [anchor[0], anchor[1]];
  return { x: r.x + r.width * ax[h], y: r.y + r.height * ay[v] };
}

/** Distance from p to the segment ab. */
export function distToSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
