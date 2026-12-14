// Ink to Shape (package draw, DOM-free): an offline geometric recogniser for hand-drawn strokes.
// recognizeShape(pts) → null | { kind, ... }
//   kind 'line' | 'arrow'            → { a: {x, y}, b: {x, y} }  (arrow: the head is at b)
//   kind 'circle' | 'ellipse'        → { shape: 'ellipse', x, y, w, h, rot }
//   kind 'rectangle' | 'square'      → { shape: 'rect', x, y, w, h, rot }
//   kind 'diamond'                   → { shape: 'diamond', x, y, w, h }
//   kind 'triangle'                  → { shape: 'triangle' | 'rtTriangle', x, y, w, h, adj, flipH, flipV } or { shape: null, poly }
//   kind 'pentagon' | 'hexagon' | 'octagon' | 'star' | 'parallelogram' | 'trapezoid' → { shape, x, y, w, h, ... }
//   kind 'polygon'                   → { poly: [[x, y], …] } (a closed freeform)
// isCaret(pts) → { tip } for a small open "V" (an arrow head drawn as a second stroke).
// Points are [x, y, …] arrays (pressure / time ignored).

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const deg = (r) => (r * 180) / Math.PI;

function bbox(P) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of P) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
function length(P) { let l = 0; for (let i = 1; i < P.length; i++) l += dist(P[i], P[i - 1]); return l; }
/** n points evenly spaced along the path. */
export function resample(P, n = 64) {
  const L = length(P);
  if (P.length < 2 || L === 0) return P.map((q) => [q[0], q[1]]);
  const step = L / (n - 1);
  const out = [[P[0][0], P[0][1]]];
  let acc = 0;
  let prev = [P[0][0], P[0][1]];
  for (let i = 1; i < P.length; i++) {
    let cur = [P[i][0], P[i][1]];
    let d = dist(prev, cur);
    while (acc + d >= step && out.length < n) {
      const f = (step - acc) / d;
      const q = [prev[0] + (cur[0] - prev[0]) * f, prev[1] + (cur[1] - prev[1]) * f];
      out.push(q);
      prev = q; d = dist(prev, cur); acc = 0;
    }
    acc += d; prev = cur;
  }
  while (out.length < n) out.push([P.at(-1)[0], P.at(-1)[1]]);
  return out;
}
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const k = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - k * dx, p[1] - a[1] - k * dy);
}
function rdp(P, tol) {
  if (P.length < 3) return P.slice();
  let best = -1, bi = -1;
  for (let i = 1; i < P.length - 1; i++) { const d = segDist(P[i], P[0], P.at(-1)); if (d > best) { best = d; bi = i; } }
  if (best <= tol) return [P[0], P.at(-1)];
  return [...rdp(P.slice(0, bi + 1), tol).slice(0, -1), ...rdp(P.slice(bi), tol)];
}
function area(poly) { let a = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
/** Interior angle (degrees) at vertex i of a closed polygon. */
function angleAt(poly, i) {
  const n = poly.length, p = poly[(i - 1 + n) % n], q = poly[i], r = poly[(i + 1) % n];
  const a1 = Math.atan2(p[1] - q[1], p[0] - q[0]), a2 = Math.atan2(r[1] - q[1], r[0] - q[0]);
  let d = Math.abs(deg(a1 - a2)) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

/** Corners of a closed stroke: RDP from the point farthest from the centroid, merged and cleaned. */
export function closedCorners(R, D) {
  const c = R.reduce((s, q) => [s[0] + q[0] / R.length, s[1] + q[1] / R.length], [0, 0]);
  let far = 0;
  R.forEach((q, i) => { if (dist(q, c) > dist(R[far], c)) far = i; });
  const ring = [...R.slice(far), ...R.slice(0, far), R[far]];
  let v = rdp(ring, D * 0.065).slice(0, -1);
  // merge vertices that are close together
  for (let changed = true; changed && v.length > 3;) {
    changed = false;
    for (let i = 0; i < v.length; i++) {
      const j = (i + 1) % v.length;
      if (dist(v[i], v[j]) < D * 0.1) { v[i] = [(v[i][0] + v[j][0]) / 2, (v[i][1] + v[j][1]) / 2]; v.splice(j, 1); changed = true; break; }
    }
  }
  // drop nearly straight vertices
  for (let changed = true; changed && v.length > 3;) {
    changed = false;
    for (let i = 0; i < v.length; i++) if (angleAt(v, i) > 158) { v.splice(i, 1); changed = true; break; }
  }
  return v;
}

/** Fits an ellipse (moments); returns the mean relative radial error. */
export function ellipseFit(R) {
  const n = R.length;
  const cx = R.reduce((s, q) => s + q[0], 0) / n, cy = R.reduce((s, q) => s + q[1], 0) / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const q of R) { const dx = q[0] - cx, dy = q[1] - cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  sxx /= n; syy /= n; sxy /= n;
  const tr = sxx + syy, det = sxx * syy - sxy * sxy;
  const l1 = tr / 2 + Math.sqrt(Math.max(0, (tr * tr) / 4 - det)), l2 = tr / 2 - Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const a = Math.sqrt(2 * l1), b = Math.sqrt(2 * Math.max(l2, 1e-9));
  const ca = Math.cos(-ang), sa = Math.sin(-ang);
  let err = 0;
  for (const q of R) {
    const dx = q[0] - cx, dy = q[1] - cy;
    const u = dx * ca - dy * sa, v = dx * sa + dy * ca;
    err += Math.abs(Math.hypot(u / a, v / b) - 1);
  }
  return { cx, cy, a, b, ang: deg(ang), err: err / n };
}
function polyBox(poly) { const b = bbox(poly); return { x: b.x, y: b.y, w: Math.max(1, b.w), h: Math.max(1, b.h) }; }
const near = (a, b, tol) => Math.abs(a - b) <= tol;
function axisAngle(a, b) { let t = Math.abs(deg(Math.atan2(b[1] - a[1], b[0] - a[0]))) % 180; return Math.min(t, 180 - t); }   // 0 = horizontal, 90 = vertical

function classifyQuad(v, D) {
  const angs = v.map((_, i) => angleAt(v, i));
  const sides = v.map((p, i) => dist(p, v[(i + 1) % 4]));
  const b = polyBox(v);
  const right = angs.every((a) => near(a, 90, 20));
  // diamond: each vertex near the middle of a side of the bounding box
  const mids = [[b.x + b.w / 2, b.y], [b.x + b.w, b.y + b.h / 2], [b.x + b.w / 2, b.y + b.h], [b.x, b.y + b.h / 2]];
  const onMids = mids.every((m) => v.some((p) => dist(p, m) < Math.max(b.w, b.h) * 0.16));
  if (onMids && !(right && axisAngle(v[0], v[1]) < 15)) return { kind: 'diamond', shape: 'diamond', ...b };
  if (right) {
    // oriented rectangle: the side directions
    const ang = deg(Math.atan2(v[1][1] - v[0][1], v[1][0] - v[0][0]));
    let rotA = ((ang % 90) + 90) % 90;
    if (rotA > 45) rotA -= 90;
    const w = (sides[0] + sides[2]) / 2, h = (sides[1] + sides[3]) / 2;
    const cx = v.reduce((s, q) => s + q[0], 0) / 4, cy = v.reduce((s, q) => s + q[1], 0) / 4;
    const flat = Math.abs(rotA) < 12;
    let W = flat ? b.w : (Math.abs(ang % 180) < 45 || Math.abs(ang % 180) > 135 ? w : h);
    let H = flat ? b.h : (W === w ? h : w);
    const square = Math.min(W, H) / Math.max(W, H) > 0.82;
    if (square) { const s = (W + H) / 2; W = s; H = s; }
    return { kind: square ? 'square' : 'rectangle', shape: 'rect', x: cx - W / 2, y: cy - H / 2, w: W, h: H, rot: flat ? 0 : Math.round(rotA * 10) / 10 };
  }
  // parallelogram / trapezoid (horizontal top and bottom)
  const hz = [axisAngle(v[0], v[1]), axisAngle(v[1], v[2]), axisAngle(v[2], v[3]), axisAngle(v[3], v[0])];
  const parallel = (i, j) => { const a = Math.atan2(v[(i + 1) % 4][1] - v[i][1], v[(i + 1) % 4][0] - v[i][0]), c = Math.atan2(v[(j + 1) % 4][1] - v[j][1], v[(j + 1) % 4][0] - v[j][0]); let d = Math.abs(deg(a - c)) % 180; return Math.min(d, 180 - d) < 14; };
  const horizPair = (hz[0] < 14 && hz[2] < 14) ? 0 : (hz[1] < 14 && hz[3] < 14) ? 1 : -1;
  if (horizPair >= 0) {
    const top = [v[horizPair], v[horizPair + 1]], bot = [v[(horizPair + 2) % 4], v[(horizPair + 3) % 4]];
    const [T, B] = (top[0][1] + top[1][1]) / 2 < (bot[0][1] + bot[1][1]) / 2 ? [top, bot] : [bot, top];
    const tl = Math.min(T[0][0], T[1][0]), tr = Math.max(T[0][0], T[1][0]), bl = Math.min(B[0][0], B[1][0]), br = Math.max(B[0][0], B[1][0]);
    const m = Math.min(b.w, b.h);
    if (parallel(0, 2) && parallel(1, 3)) {
      const off = Math.abs(tl - bl);
      return { kind: 'parallelogram', shape: 'parallelogram', ...b, adj: [Math.min(1, off / m)], flipH: tl < bl };
    }
    const top2 = tr - tl, bot2 = br - bl;
    const flipV = top2 > bot2;
    const off = Math.abs(top2 - bot2) / 2;
    return { kind: 'trapezoid', shape: 'trapezoid', ...b, adj: [Math.min(1, off / m)], flipV };
  }
  void D;
  return { kind: 'polygon', poly: v };
}

function classifyTriangle(v) {
  const b = polyBox(v);
  const angs = v.map((_, i) => angleAt(v, i));
  // a side close to horizontal → isosceles / right triangle presets
  for (let i = 0; i < 3; i++) {
    const p = v[i], q = v[(i + 1) % 3], apex = v[(i + 2) % 3];
    if (axisAngle(p, q) > 12) continue;
    const baseY = (p[1] + q[1]) / 2;
    const flipV = apex[1] > baseY;
    const ai = (i + 2) % 3;
    const rightAt = [i, (i + 1) % 3].find((k) => near(angs[k], 90, 14));
    if (rightAt !== undefined) {
      const corner = v[rightAt];
      const flipH = corner[0] > b.x + b.w / 2;
      return { kind: 'triangle', shape: 'rtTriangle', ...b, flipH, flipV };
    }
    void ai;
    return { kind: 'triangle', shape: 'triangle', ...b, adj: [Math.max(0, Math.min(1, (apex[0] - b.x) / b.w))], flipV };
  }
  return { kind: 'triangle', shape: null, poly: v };
}

/** Recognises one stroke; null when it looks like handwriting. */
export function recognizeShape(pts) {
  if (!pts || pts.length < 2) return null;
  const P = pts.map((q) => [q[0], q[1]]);
  const L = length(P);
  const B = bbox(P);
  const D = Math.hypot(B.w, B.h);
  if (L < 12 || D < 10) return null;
  const R = resample(P, 64);
  const gap = dist(R[0], R.at(-1));
  const closed = gap < Math.max(D * 0.22, 8);

  if (!closed) {
    // straight line
    if (dist(P[0], P.at(-1)) / L > 0.93) return snapLine({ kind: 'line', a: { x: P[0][0], y: P[0][1] }, b: { x: P.at(-1)[0], y: P.at(-1)[1] } });
    // single-stroke arrow: a long shaft, then the head scribbled around one end
    const v = rdp(R, D * 0.05);
    if (v.length >= 3) {
      const segs = v.slice(1).map((p, i) => ({ i, len: dist(v[i], p) }));
      const longest = segs.reduce((a, s) => (s.len > a.len ? s : a));
      const shaft = longest.len;
      if (shaft > L * 0.45) {
        const a0 = v[longest.i], b0 = v[longest.i + 1];
        const rest = [...v.slice(0, longest.i), ...v.slice(longest.i + 2)];
        const nearB = rest.length && rest.every((p) => dist(p, b0) < shaft * 0.5);
        const nearA = rest.length && rest.every((p) => dist(p, a0) < shaft * 0.5);
        if (longest.i === 0 && nearB) return snapLine({ kind: 'arrow', a: { x: a0[0], y: a0[1] }, b: { x: b0[0], y: b0[1] } });
        if (longest.i === segs.length - 1 && nearA) return snapLine({ kind: 'arrow', a: { x: b0[0], y: b0[1] }, b: { x: a0[0], y: a0[1] } });
      }
    }
    return null;
  }

  // closed: ellipse / circle first
  const ring = R.slice(0, -1);
  const e = ellipseFit(ring);
  const corners = closedCorners(ring, D);
  const smoothEnough = e.err < 0.09;
  // the ellipse wins when it follows the stroke more closely than the polygon of its corners
  const ellPx = e.err * Math.min(e.a, e.b);
  const polyPx = ring.reduce((s, q) => s + Math.min(...corners.map((c, i) => segDist(q, c, corners[(i + 1) % corners.length]))), 0) / ring.length;
  // the hand's jitter adds the same error to both fits: estimate it from the local wiggle
  const noise = ring.reduce((sum, q, i) => { const a = ring[(i - 1 + ring.length) % ring.length], c = ring[(i + 1) % ring.length]; return sum + Math.hypot(q[0] - (a[0] + c[0]) / 2, q[1] - (a[1] + c[1]) / 2); }, 0) / ring.length * 0.6;
  const ellE = Math.max(0, ellPx - noise), polyE = Math.max(0.01, polyPx - noise);
  // many corners: a circle unless the polygon is clearly better (a real octagon)
  if (smoothEnough && (corners.length >= 7 ? polyE > ellE * 0.5 : ellE < polyE * 0.75)) {
    const circle = Math.min(e.a, e.b) / Math.max(e.a, e.b) > 0.85;
    const flat = Math.abs(((e.ang % 90) + 90) % 90) < 12 || Math.abs(((e.ang % 90) + 90) % 90) > 78;
    if (circle) { const r = (e.a + e.b) / 2; return { kind: 'circle', shape: 'ellipse', x: e.cx - r, y: e.cy - r, w: 2 * r, h: 2 * r, rot: 0 }; }
    if (flat) return { kind: 'ellipse', shape: 'ellipse', x: B.x, y: B.y, w: B.w, h: B.h, rot: 0 };
    return { kind: 'ellipse', shape: 'ellipse', x: e.cx - e.a, y: e.cy - e.b, w: 2 * e.a, h: 2 * e.b, rot: Math.round(e.ang * 10) / 10 };
  }
  const v = corners;
  const n = v.length;
  // a five-pointed star drawn as one crossing line (pentagram): five sharp corners
  if (n === 5 && v.every((_, i) => angleAt(v, i) < 62)) return { kind: 'star', shape: 'star5', ...polyBox(v), adj: [0.382] };
  if (n === 3) return classifyTriangle(v);
  if (n === 4) return classifyQuad(v, D);
  const regular = (list) => {
    const s = list.map((p, i) => dist(p, list[(i + 1) % list.length]));
    const m = s.reduce((a, b) => a + b, 0) / s.length;
    return Math.sqrt(s.reduce((a, b) => a + (b - m) ** 2, 0) / s.length) / m;
  };
  if (n === 10) {
    // star outline: radii alternate long / short
    const c = v.reduce((s, q) => [s[0] + q[0] / n, s[1] + q[1] / n], [0, 0]);
    const r = v.map((q) => dist(q, c));
    const odd = r.filter((_, i) => i % 2), even = r.filter((_, i) => !(i % 2));
    const ro = Math.max(...odd) < Math.min(...even) ? even : odd, ri = ro === even ? odd : even;
    const mo = ro.reduce((a, b) => a + b, 0) / 5, mi = ri.reduce((a, b) => a + b, 0) / 5;
    if (mo / mi > 1.45) return { kind: 'star', shape: 'star5', ...polyBox(v), adj: [Math.max(0.15, Math.min(0.6, mi / mo))] };
  }
  if (n === 5 && regular(v) < 0.35) return { kind: 'pentagon', shape: 'pentagon', ...polyBox(v) };
  if (n === 6 && regular(v) < 0.35) {
    const b = polyBox(v);
    return { kind: 'hexagon', shape: 'hexagon', ...b, adj: [Math.min(1, (b.w * 0.25) / Math.min(b.w, b.h))] };
  }
  if (n === 8 && regular(v) < 0.35) return { kind: 'octagon', shape: 'octagon', ...polyBox(v) };
  if (smoothEnough) return { kind: 'ellipse', shape: 'ellipse', x: B.x, y: B.y, w: B.w, h: B.h, rot: 0 };
  if (n >= 3 && n <= 12 && Math.abs(area(v)) > D * D * 0.05) return { kind: 'polygon', poly: v };
  return null;
}

/** Lines within 6° of horizontal / vertical are straightened. */
function snapLine(r) {
  const dx = r.b.x - r.a.x, dy = r.b.y - r.a.y;
  const a = Math.abs(deg(Math.atan2(dy, dx))) % 180;
  if (Math.min(a, 180 - a) < 6) r.b.y = r.a.y;
  else if (Math.abs(a - 90) < 6) r.b.x = r.a.x;
  return r;
}

/** A small open "V" (an arrow head drawn separately): { tip, angle } or null. */
export function isCaret(pts) {
  if (!pts || pts.length < 3) return null;
  const P = pts.map((q) => [q[0], q[1]]);
  const B = bbox(P);
  const D = Math.hypot(B.w, B.h);
  const R = resample(P, 32);
  if (dist(R[0], R.at(-1)) < D * 0.2) return null;
  const v = rdp(R, D * 0.12);
  if (v.length !== 3) return null;
  const a = angleAt(v, 1);
  if (a < 15 || a > 130) return null;
  return { tip: { x: v[1][0], y: v[1][1] }, size: D };
}
