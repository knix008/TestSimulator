// Ink geometry (package draw, DOM-free, testable in Node): ink element ⇄ slide coordinates,
// pressure widths, stroke smoothing and simplification, stroke outlines (pressure strokes are
// filled outlines), lasso hit tests, the three erasers (stroke / point / segment), the ruler,
// partial strokes for Ink Replay and slide-show ink → ink elements.
//
// Ink element (Architecture.md § Extension: draw):
//   { type: 'ink', x, y, w, h, rot, flipH, flipV, view: { w, h },
//     strokes: [{ tool: 'pen'|'pencil'|'highlighter', color, width, opacity, effect, pts: [[x, y, p, t], …] }] }
//   pts are in the `view` box (the element size when the ink was drawn; scaled to w × h),
//   p = pressure 0..1 (0.5 = no pressure / mouse), t = ms since the first point of the element.

export const INK_TOOLS = ['pen', 'pencil', 'highlighter'];
export const INK_EFFECTS = ['none', 'rainbow', 'galaxy', 'gold', 'silver', 'bronze', 'rosegold', 'lava', 'ocean', 'pearl'];
export const ERASER_MODES = ['stroke', 'point', 'segment'];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const R2 = (v) => Math.round(v * 100) / 100;

/** Drawn width at pressure p (0.5 → base). Highlighters ignore pressure. */
export function pressureWidth(base, p, tool = 'pen') {
  if (tool === 'highlighter') return base;
  const q = p == null || Number.isNaN(p) ? 0.5 : clamp(p, 0, 1);
  return base * (0.35 + 1.3 * q);
}
/** Does a stroke's pressure vary enough to draw it as a filled outline? */
export function hasPressure(s) {
  if (s.tool === 'highlighter' || !s.pts?.length) return false;
  let lo = 1, hi = 0;
  for (const q of s.pts) { const p = q[2] ?? 0.5; if (p < lo) lo = p; if (p > hi) hi = p; }
  return hi - lo > 0.04;
}
export function maxWidth(s) {
  let m = 0;
  for (const q of s.pts || []) m = Math.max(m, pressureWidth(s.width || 3, q[2], s.tool));
  return m || s.width || 3;
}

/** Point-to-segment distance. */
export function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let k = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  k = clamp(k, 0, 1);
  return dist(px, py, ax + k * dx, ay + k * dy);
}

// ── element ⇄ slide coordinates (scale, flips and rotation about the centre) ──
function rot(x, y, cx, cy, deg) {
  if (!deg) return [x, y];
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const dx = x - cx, dy = y - cy;
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}
export function inkScale(el) {
  const vw = el.view?.w || el.w || 1, vh = el.view?.h || el.h || 1;
  return { sx: (el.w || 1) / vw, sy: (el.h || 1) / vh };
}
/** Strokes of an ink element in slide coordinates (widths scaled). */
export function toSlideStrokes(el) {
  const { sx, sy } = inkScale(el);
  const k = Math.sqrt(Math.abs(sx * sy)) || 1;
  const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
  return (el.strokes || []).map((s) => ({ ...s, width: (s.width || 3) * k, pts: s.pts.map((q) => {
    let lx = q[0] * sx, ly = q[1] * sy;
    if (el.flipH) lx = el.w - lx;
    if (el.flipV) ly = el.h - ly;
    const [x, y] = rot(el.x + lx, el.y + ly, cx, cy, el.rot || 0);
    return [x, y, q[2] ?? 0.5, q[3] ?? 0];
  }) }));
}
/** Bounds of strokes (slide coordinates), half the widest line around them. */
export function strokesBounds(strokes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) {
    for (const q of s.pts) {
      const r = pressureWidth(s.width || 3, q[2], s.tool) / 2;
      x0 = Math.min(x0, q[0] - r); y0 = Math.min(y0, q[1] - r); x1 = Math.max(x1, q[0] + r); y1 = Math.max(y1, q[1] + r);
    }
  }
  if (!Number.isFinite(x0)) return { x: 0, y: 0, w: 1, h: 1 };
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}
/** Ink element fields { x, y, w, h, view, strokes } for strokes in slide coordinates (unrotated). */
export function inkFromSlideStrokes(strokes) {
  const b = strokesBounds(strokes);
  const t0 = Math.min(...strokes.flatMap((s) => s.pts.map((q) => q[3] ?? 0)));
  return {
    x: R2(b.x), y: R2(b.y), w: R2(b.w), h: R2(b.h), rot: 0, flipH: false, flipV: false, view: { w: R2(b.w), h: R2(b.h) },
    strokes: strokes.map((s) => ({ tool: s.tool || 'pen', color: s.color || '#000000', width: R2(s.width || 3), opacity: s.opacity ?? (s.tool === 'highlighter' ? 0.5 : 1), effect: s.effect || 'none',
      pts: s.pts.map((q) => [R2(q[0] - b.x), R2(q[1] - b.y), R2(q[2] ?? 0.5), Math.round((q[3] ?? 0) - (Number.isFinite(t0) ? t0 : 0))]) })),
  };
}

// ── smoothing / simplification ──
/** Smooths x / y with a [1 2 1] kernel; level 0..1 = 0..6 passes. Ends stay put. */
export function smoothPoints(pts, level = 0.5) {
  const passes = Math.round(clamp(level, 0, 1) * 6);
  let a = pts.map((q) => [...q]);
  for (let k = 0; k < passes && a.length > 2; k++) {
    const b = a.map((q) => [...q]);
    for (let i = 1; i < a.length - 1; i++) {
      b[i][0] = (a[i - 1][0] + 2 * a[i][0] + a[i + 1][0]) / 4;
      b[i][1] = (a[i - 1][1] + 2 * a[i][1] + a[i + 1][1]) / 4;
    }
    a = b;
  }
  return a;
}
/** Ramer–Douglas–Peucker (keeps pressure and time of the kept points). */
export function simplifyPoints(pts, tol = 0.5) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    let best = -1, bi = -1;
    for (let k = i + 1; k < j; k++) {
      const d = segDist(pts[k][0], pts[k][1], pts[i][0], pts[i][1], pts[j][0], pts[j][1]);
      // pressure changes are kept too (they shape the outline)
      const dp = Math.abs((pts[k][2] ?? 0.5) - ((pts[i][2] ?? 0.5) + (pts[j][2] ?? 0.5)) / 2) * 20;
      if (d + dp > best) { best = d + dp; bi = k; }
    }
    if (best > tol && bi > 0) { keep[bi] = 1; stack.push([i, bi], [bi, j]); }
  }
  return pts.filter((_, i) => keep[i]);
}
/** Roughness: mean absolute second difference (smoothing lowers it). */
export function roughness(pts) {
  if (pts.length < 3) return 0;
  let s = 0;
  for (let i = 1; i < pts.length - 1; i++) s += Math.hypot(pts[i - 1][0] - 2 * pts[i][0] + pts[i + 1][0], pts[i - 1][1] - 2 * pts[i][1] + pts[i + 1][1]);
  return s / (pts.length - 2);
}
export function pathLength(pts) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += dist(pts[i][0], pts[i][1], pts[i - 1][0], pts[i - 1][1]);
  return l;
}

// ── SVG path data ──
const f1 = (v) => (Math.round(v * 10) / 10).toString();
/** Centre line through the points (quadratic curves through the midpoints). */
export function centerlinePath(pts) {
  if (!pts.length) return '';
  if (pts.length === 1) return `M${f1(pts[0][0])} ${f1(pts[0][1])} l0.01 0`;
  if (pts.length === 2) return `M${f1(pts[0][0])} ${f1(pts[0][1])} L${f1(pts[1][0])} ${f1(pts[1][1])}`;
  let d = `M${f1(pts[0][0])} ${f1(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) d += ` Q${f1(pts[i][0])} ${f1(pts[i][1])} ${f1((pts[i][0] + pts[i + 1][0]) / 2)} ${f1((pts[i][1] + pts[i + 1][1]) / 2)}`;
  const l = pts.at(-1);
  return `${d} L${f1(l[0])} ${f1(l[1])}`;
}
/** Filled outline of a pressure stroke (round caps). widthAt(i) → width at point i. */
export function outlinePath(pts, widthAt) {
  if (pts.length < 2) {
    const q = pts[0] || [0, 0];
    const r = Math.max(0.3, widthAt(0) / 2);
    return `M${f1(q[0] - r)} ${f1(q[1])} a${f1(r)} ${f1(r)} 0 1 0 ${f1(2 * r)} 0 a${f1(r)} ${f1(r)} 0 1 0 ${f1(-2 * r)} 0Z`;
  }
  const n = pts.length, L = [], Rt = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const len = Math.hypot(tx, ty) || 1;
    tx /= len; ty /= len;
    const r = Math.max(0.3, widthAt(i) / 2);
    L.push([pts[i][0] - ty * r, pts[i][1] + tx * r]);
    Rt.push([pts[i][0] + ty * r, pts[i][1] - tx * r]);
  }
  const r0 = Math.max(0.3, widthAt(0) / 2), r1 = Math.max(0.3, widthAt(n - 1) / 2);
  const side = (list) => {
    let d = '';
    for (let i = 1; i < list.length - 1; i++) d += ` Q${f1(list[i][0])} ${f1(list[i][1])} ${f1((list[i][0] + list[i + 1][0]) / 2)} ${f1((list[i][1] + list[i + 1][1]) / 2)}`;
    return `${d} L${f1(list.at(-1)[0])} ${f1(list.at(-1)[1])}`;
  };
  const back = Rt.slice().reverse();
  return `M${f1(L[0][0])} ${f1(L[0][1])}${side(L)} A${f1(r1)} ${f1(r1)} 0 0 1 ${f1(back[0][0])} ${f1(back[0][1])}${side(back)} A${f1(r0)} ${f1(r0)} 0 0 1 ${f1(L[0][0])} ${f1(L[0][1])}Z`;
}

// ── lasso ──
export function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if (((yi > y) !== (yj > y)) && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi) inside = !inside;
  }
  return inside;
}
/** Fraction of a stroke's points inside the loop. */
export function lassoFraction(pts, poly) {
  if (!pts.length || poly.length < 3) return 0;
  let n = 0;
  for (const q of pts) if (pointInPolygon(q[0], q[1], poly)) n++;
  return n / pts.length;
}
/** Is a box (x, y, w, h, rot) fully inside the loop? */
export function boxInLasso(b, poly) {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const corners = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h], [cx, cy]].map(([x, y]) => rot(x, y, cx, cy, b.rot || 0));
  return corners.every(([x, y]) => pointInPolygon(x, y, poly));
}

// ── erasers (slide-coordinate strokes in, strokes out) ──
/** Inserts points so that no segment is longer than `step` (pressure and time interpolated). */
export function densify(pts, step) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    if (i) {
      const a = pts[i - 1], b = pts[i];
      const d = dist(a[0], a[1], b[0], b[1]);
      const n = Math.floor(d / step);
      for (let k = 1; k <= n; k++) {
        const u = k / (n + 1);
        out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, (a[2] ?? 0.5) + ((b[2] ?? 0.5) - (a[2] ?? 0.5)) * u, (a[3] ?? 0) + ((b[3] ?? 0) - (a[3] ?? 0)) * u]);
      }
    }
    out.push(pts[i]);
  }
  return out;
}
export function strokeHit(s, x, y, r) {
  const pts = s.pts;
  const pad = r + maxWidth(s) / 2;
  if (pts.length === 1) return dist(x, y, pts[0][0], pts[0][1]) <= pad;
  for (let i = 1; i < pts.length; i++) if (segDist(x, y, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) <= pad) return true;
  return false;
}
/** Stroke eraser: drops every stroke the eraser touches. */
export function eraseStroke(strokes, x, y, r) { return strokes.filter((s) => !strokeHit(s, x, y, r)); }
/** Point eraser: removes the parts of strokes inside the eraser circle (splitting strokes). */
export function erasePoint(strokes, x, y, r) {
  const out = [];
  for (const s of strokes) {
    if (!strokeHit(s, x, y, r)) { out.push(s); continue; }
    const pts = densify(s.pts, Math.max(0.5, r / 3));
    if (!pts.some((q) => dist(q[0], q[1], x, y) <= r)) { out.push(s); continue; }   // only grazed: unchanged
    let run = [];
    for (const q of pts) {
      if (dist(q[0], q[1], x, y) <= r) { if (run.length > 1) out.push({ ...s, pts: run }); run = []; } else run.push(q);
    }
    if (run.length > 1) out.push({ ...s, pts: run });
  }
  return out;
}
function segInter(a, b, c, d) {
  const r1 = b[0] - a[0], r2 = b[1] - a[1], s1 = d[0] - c[0], s2 = d[1] - c[1];
  const den = r1 * s2 - r2 * s1;
  if (Math.abs(den) < 1e-9) return null;
  const u = ((c[0] - a[0]) * s2 - (c[1] - a[1]) * s1) / den, v = ((c[0] - a[0]) * r2 - (c[1] - a[1]) * r1) / den;
  return u >= -1e-9 && u < 1 - 1e-9 && v >= -1e-9 && v <= 1 + 1e-9 ? Math.max(0, u) : null;
}
/** Parameters (segment index + fraction) where stroke s crosses the other strokes or itself. */
export function crossings(s, others) {
  const out = [];
  const P = s.pts;
  for (let i = 1; i < P.length; i++) {
    for (const o of others) {
      const Q = o.pts;
      const self = o === s;
      for (let j = 1; j < Q.length; j++) {
        if (self && Math.abs(j - i) < 2) continue;
        const u = segInter(P[i - 1], P[i], Q[j - 1], Q[j]);
        if (u !== null) out.push(i - 1 + u);
      }
    }
  }
  return [...new Set(out.map((v) => Math.round(v * 1e5) / 1e5))].sort((a, b) => a - b);
}
function pointAt(P, u) {
  const i = Math.min(P.length - 2, Math.max(0, Math.floor(u))), f = u - i;
  const a = P[i], b = P[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, (a[2] ?? 0.5) + ((b[2] ?? 0.5) - (a[2] ?? 0.5)) * f, (a[3] ?? 0) + ((b[3] ?? 0) - (a[3] ?? 0)) * f];
}
function slicePts(P, u0, u1) {
  const out = [pointAt(P, u0)];
  for (let k = Math.floor(u0) + 1; k <= Math.ceil(u1) - 1 && k < P.length; k++) if (k > u0 && k < u1) out.push(P[k]);
  out.push(pointAt(P, u1));
  return out;
}
/** Segment eraser: removes the piece of the touched stroke between its nearest crossings with other ink (or itself). */
export function eraseSegment(strokes, x, y, r) {
  const hitIdx = strokes.findIndex((s) => strokeHit(s, x, y, r));
  if (hitIdx < 0) return strokes;
  const s = strokes[hitIdx];
  const P = s.pts;
  if (P.length < 2) return strokes.filter((_, i) => i !== hitIdx);
  // parameter of the touched spot
  let best = Infinity, bu = 0;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i];
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const k = l2 ? clamp(((x - a[0]) * dx + (y - a[1]) * dy) / l2, 0, 1) : 0;
    const d = dist(x, y, a[0] + k * dx, a[1] + k * dy);
    if (d < best) { best = d; bu = i - 1 + k; }
  }
  const cuts = crossings(s, strokes);
  const lo = [0, ...cuts.filter((u) => u <= bu)].at(-1), hi = [...cuts.filter((u) => u > bu), P.length - 1][0];
  const pieces = [];
  if (lo > 0) pieces.push({ ...s, pts: slicePts(P, 0, lo) });
  if (hi < P.length - 1) pieces.push({ ...s, pts: slicePts(P, hi, P.length - 1) });
  return [...strokes.slice(0, hitIdx), ...pieces.filter((p) => p.pts.length > 1 && pathLength(p.pts) > 0.5), ...strokes.slice(hitIdx + 1)];
}
export function erase(mode, strokes, x, y, r) {
  return mode === 'point' ? erasePoint(strokes, x, y, r) : mode === 'segment' ? eraseSegment(strokes, x, y, r) : eraseStroke(strokes, x, y, r);
}

// ── ruler (on-slide straight edge) ──
/** The ruler's drawing edge: a line through (x, y) at `angle` degrees; returns the projection of p and its distance. */
export function rulerProject(px, py, ruler) {
  const a = ((ruler.angle || 0) * Math.PI) / 180;
  const ux = Math.cos(a), uy = Math.sin(a);
  const k = (px - ruler.x) * ux + (py - ruler.y) * uy;
  const qx = ruler.x + k * ux, qy = ruler.y + k * uy;
  // the edge is the ruler's top side; the signed distance is positive above it
  const sd = (px - ruler.x) * uy - (py - ruler.y) * ux;
  return { x: qx, y: qy, along: k, dist: Math.abs(sd), side: sd };
}
/** Snaps a stroke that starts near the ruler edge onto it (keeps pressure and time). */
export function snapToRuler(pts, ruler, tol = 24) {
  if (!ruler || !pts.length) return pts;
  const first = rulerProject(pts[0][0], pts[0][1], ruler);
  if (first.dist > tol) return pts;
  return pts.map((q) => { const r = rulerProject(q[0], q[1], ruler); return [r.x, r.y, q[2], q[3]]; });
}

// ── replay ──
export function inkDuration(strokes) {
  let t = 0;
  for (const s of strokes) for (const q of s.pts) t = Math.max(t, q[3] ?? 0);
  return t;
}
/** Uniform timing (Line Draw, or ink without useful timestamps): t proportional to the path length. */
export function retimeUniform(strokes, total = 1000) {
  const lens = strokes.map((s) => pathLength(s.pts));
  const all = lens.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;
  return strokes.map((s, i) => {
    let run = 0;
    const pts = s.pts.map((q, k) => { if (k) run += dist(q[0], q[1], s.pts[k - 1][0], s.pts[k - 1][1]); return [q[0], q[1], q[2], ((acc + run) / all) * total]; });
    acc += lens[i];
    return { ...s, pts };
  });
}
/** The strokes as they were at time t (ms): later points dropped, the last one interpolated. */
export function strokesAt(strokes, t) {
  const out = [];
  for (const s of strokes) {
    const P = s.pts;
    if (!P.length || (P[0][3] ?? 0) > t) continue;
    if ((P.at(-1)[3] ?? 0) <= t) { out.push(s); continue; }
    const pts = [];
    for (let i = 0; i < P.length; i++) {
      if ((P[i][3] ?? 0) <= t) { pts.push(P[i]); continue; }
      const a = P[i - 1], b = P[i];
      const f = ((t - (a[3] ?? 0)) / (((b[3] ?? 0) - (a[3] ?? 0)) || 1));
      pts.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2], t]);
      break;
    }
    out.push({ ...s, pts });
  }
  return out;
}
/** Timestamps that are all zero (imported or converted ink) → uniform timing. */
export function replayStrokes(strokes, { uniform = false, total = 1500 } = {}) {
  const dur = inkDuration(strokes);
  return uniform || dur < 30 ? retimeUniform(strokes, uniform ? total : Math.max(total, dur)) : strokes;
}

// ── slide-show ink → ink elements ──
/** Show strokes ({ color, width, alpha, kind, pts: [{x, y, p?, t?}] }) → ink element field sets, one per stroke. */
export function showStrokesToInk(strokes) {
  const out = [];
  for (const s of strokes || []) {
    if (!s.pts || s.pts.length < 2) continue;
    const hl = s.kind === 'highlighter';
    const t0 = s.pts[0].t ?? 0;
    const pts = s.pts.map((q, i) => [q.x, q.y, q.p ?? 0.5, q.t != null ? q.t - t0 : i * 16]);
    out.push({ name: hl ? 'Highlighter' : 'Ink', ...inkFromSlideStrokes([{ tool: hl ? 'highlighter' : 'pen', color: s.color || '#ff0000', width: s.width || (hl ? 22 : 5), opacity: hl ? (s.alpha ?? 0.5) : (s.alpha ?? 1), effect: 'none', pts }]) });   // show package: the highlighter's opacity is kept
  }
  return out;
}
