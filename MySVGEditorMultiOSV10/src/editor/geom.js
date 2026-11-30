// 2D affine matrices { a, b, c, d, e, f } (the SVG order: x' = a·x + c·y + e, y' = b·x + d·y + f),
// points { x, y } and rectangles { x, y, width, height }. Pure — no DOM — so node tests use it.
// The matrix work (multiply, invert, decompose, reading and writing transform attributes, angle
// snapping) is the Rust core's (crates/svgcore/src/geom.rs); one-line arithmetic (apply, lerp,
// constructors) stays here — a call into WebAssembly would cost more than the arithmetic itself.
import { call, matMul, matInv } from './rustcore.js';

export const IDENTITY = Object.freeze({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });

export const matrix = (a = 1, b = 0, c = 0, d = 1, e = 0, f = 0) => ({ a, b, c, d, e, f });

/** m1 · m2 (m2 is applied first). */
export const multiply = (m1, m2) => matMul(m1, m2);

/** The product of several matrices, left to right (the last is applied first). */
export const compose = (...list) => list.reduce((acc, m) => multiply(acc, m), IDENTITY);

export const invert = (m) => matInv(m);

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
export const decompose = (m) => call('decompose', { m: { a: m.a, b: m.b, c: m.c, d: m.d, e: m.e, f: m.f } });

/** The matrix of an SVG transform attribute ("translate(10) rotate(30 5 5) …"). */
export const parseTransform = (text) => (text ? call('parseTransform', { text: String(text) }) : { ...IDENTITY });

/** A number for an attribute: rounded to `precision` decimals, no trailing zeros, no "-0". (Runs for
 *  every number written, so it stays here; the Rust core's geom::fmt is the same rule.) */
export function fmt(n, precision = 3) {
  if (!Number.isFinite(n)) return '0';
  const p = 10 ** precision;
  let v = Math.round(n * p) / p;
  if (Object.is(v, -0) || Math.abs(v) < 1 / p / 2) v = 0;
  return String(v);
}

/** The shortest transform attribute for a matrix ('' for the identity). */
export const transformString = (m, precision = 4) => call('transformString', { m: { a: m.a, b: m.b, c: m.c, d: m.d, e: m.e, f: m.f }, precision });

// ───────────────────────── points and rectangles

export const dist = (p, q) => Math.hypot(q.x - p.x, q.y - p.y);
export const lerp = (p, q, t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
export const angleOf = (p, q) => (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;

/** The point snapped to the nearest multiple of `step` degrees around `origin` (Shift / Ctrl while drawing). */
export const snapAngle = (origin, p, step = 15) => call('snapAngle', { origin: { x: origin.x, y: origin.y }, p: { x: p.x, y: p.y }, step });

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
