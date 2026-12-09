// Geometry: 2D matrices, the editable path model of vector layers, every shape as a path, SVG path
// data in both directions, bounds, and flattening curves into polygons (booleans, hit tests).
//
// A path is { subpaths: [{ closed, nodes: [{ x, y, in, out }] }] } in the layer's own coordinates;
// `in` / `out` are the Bézier handles as points (null = a corner without a handle).

// ───────────────────────── matrices [a, b, c, d, e, f] like SVG

export const IDENTITY = [1, 0, 0, 1, 0, 0];
export const multiply = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
export const translate = (x, y) => [1, 0, 0, 1, x, y];
export const scale = (sx, sy = sx) => [sx, 0, 0, sy, 0, 0];
export function rotate(deg, cx = 0, cy = 0) {
  const r = (deg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return [cos, sin, -sin, cos, cx - cos * cx + sin * cy, cy - sin * cx - cos * cy];
}
export const apply = (m, p) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
export function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det) return [...IDENTITY];
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}
export const matrixSvg = (m) => `matrix(${m.map((v) => round(v, 6)).join(' ')})`;

/** A layer's transform inside its parent: position, rotation about its centre, flips. */
export function nodeMatrix(node) {
  let m = translate(node.x ?? 0, node.y ?? 0);
  const w = node.width ?? 0;
  const h = node.height ?? 0;
  if (node.rotation) m = multiply(m, rotate(node.rotation, w / 2, h / 2));
  if (node.flipX || node.flipY) m = multiply(m, [node.flipX ? -1 : 1, 0, 0, node.flipY ? -1 : 1, node.flipX ? w : 0, node.flipY ? h : 0]);
  return m;
}

/** The transform from a layer's own coordinates to the page (the chain of its ancestors, then itself). */
export function chainMatrix(chain) {
  return chain.reduce((m, n) => multiply(m, nodeMatrix(n)), [...IDENTITY]);
}

export const round = (v, digits = 2) => {
  const k = 10 ** digits;
  const r = Math.round(v * k) / k;
  return Object.is(r, -0) ? 0 : r;
};

// ───────────────────────── boxes

export const box = (x, y, width, height) => ({ x, y, width, height });
export function unionBoxes(boxes) {
  const list = boxes.filter(Boolean);
  if (!list.length) return null;
  const x = Math.min(...list.map((b) => b.x));
  const y = Math.min(...list.map((b) => b.y));
  return { x, y, width: Math.max(...list.map((b) => b.x + b.width)) - x, height: Math.max(...list.map((b) => b.y + b.height)) - y };
}
export const intersects = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
export const containsBox = (outer, inner) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
export const containsPoint = (b, p) => p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;

/** The axis-aligned box of a w×h rectangle put through a matrix. */
export function transformedBox(m, width, height, x = 0, y = 0) {
  const pts = [[x, y], [x + width, y], [x + width, y + height], [x, y + height]].map(([px, py]) => apply(m, { x: px, y: py }));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

// ───────────────────────── path model

export const pathNode = (x, y, inH = null, outH = null) => ({ x, y, in: inH, out: outH });
export const emptyPath = () => ({ subpaths: [] });
const KAPPA = 0.5522847498;

/** A rectangle path; radii = [tl, tr, br, bl] (clamped to half the shorter side). */
export function rectPath(w, h, radii = [0, 0, 0, 0]) {
  const max = Math.min(Math.abs(w), Math.abs(h)) / 2;
  const [tl, tr, br, bl] = radii.map((r) => Math.max(0, Math.min(max, Number(r) || 0)));
  const nodes = [];
  const corner = (r, x, y, ax, ay, bx, by) => {
    if (!r) { nodes.push(pathNode(x, y)); return; }
    // Comes in along a, leaves along b.
    nodes.push(pathNode(x + ax * r, y + ay * r, null, { x: x + ax * r * (1 - KAPPA), y: y + ay * r * (1 - KAPPA) }));
    nodes.push(pathNode(x + bx * r, y + by * r, { x: x + bx * r * (1 - KAPPA), y: y + by * r * (1 - KAPPA) }, null));
  };
  corner(tl, 0, 0, 0, 1, 1, 0);
  corner(tr, w, 0, -1, 0, 0, 1);
  corner(br, w, h, 0, -1, -1, 0);
  corner(bl, 0, h, 1, 0, 0, -1);
  return { subpaths: [{ closed: true, nodes }] };
}

/** An ellipse path, or an arc / ring / pie when `arc` is given ({ start, sweep, inner } in degrees and 0–1). */
export function ellipsePath(w, h, arc = null) {
  const rx = w / 2;
  const ry = h / 2;
  const sweep = arc ? Math.max(-360, Math.min(360, arc.sweep ?? 360)) : 360;
  const inner = arc ? Math.max(0, Math.min(0.999, arc.inner ?? 0)) : 0;
  const start = arc?.start ?? 0;
  if (Math.abs(sweep) >= 360 && !inner) {
    const k = KAPPA;
    return { subpaths: [{ closed: true, nodes: [
      pathNode(w, ry, { x: w, y: ry - ry * k }, { x: w, y: ry + ry * k }),
      pathNode(rx, h, { x: rx + rx * k, y: h }, { x: rx - rx * k, y: h }),
      pathNode(0, ry, { x: 0, y: ry + ry * k }, { x: 0, y: ry - ry * k }),
      pathNode(rx, 0, { x: rx - rx * k, y: 0 }, { x: rx + rx * k, y: 0 }),
    ] }] };
  }
  const outer = arcNodes(rx, ry, rx, ry, start, sweep);
  if (Math.abs(sweep) >= 360) {
    const ring = arcNodes(rx, ry, rx * inner, ry * inner, start + sweep, -sweep);
    return { subpaths: [{ closed: true, nodes: outer.slice(0, -1).map((n, i, list) => (i === 0 ? { ...n, in: outer.at(-1).in } : n)) }, { closed: true, nodes: ring.slice(0, -1).map((n, i) => (i === 0 ? { ...n, in: ring.at(-1).in } : n)) }] };
  }
  if (inner) {
    const back = arcNodes(rx, ry, rx * inner, ry * inner, start + sweep, -sweep);
    return { subpaths: [{ closed: true, nodes: [...outer, ...back] }] };
  }
  return { subpaths: [{ closed: true, nodes: [pathNode(rx, ry), ...outer] }] };
}

function arcNodes(cx, cy, rx, ry, startDeg, sweepDeg) {
  const segments = Math.max(1, Math.ceil(Math.abs(sweepDeg) / 90));
  const step = (sweepDeg / segments) * (Math.PI / 180);
  const a0 = (startDeg * Math.PI) / 180;
  const k = (4 / 3) * Math.tan(step / 4);
  const nodes = [];
  for (let i = 0; i <= segments; i++) {
    const a = a0 + step * i;
    const x = cx + rx * Math.cos(a);
    const y = cy + ry * Math.sin(a);
    const dx = -rx * Math.sin(a) * k;
    const dy = ry * Math.cos(a) * k;
    nodes.push(pathNode(x, y, i > 0 ? { x: x - dx, y: y - dy } : null, i < segments ? { x: x + dx, y: y + dy } : null));
  }
  return nodes;
}

/** A regular polygon (pointCount ≥ 3) or star (with innerRadius 0–1) fitted to w × h. */
export function polygonPath(w, h, count = 3, innerRadius = null) {
  const n = Math.max(3, Math.round(count));
  const pts = [];
  const total = innerRadius == null ? n : n * 2;
  for (let i = 0; i < total; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / total;
    const r = innerRadius != null && i % 2 ? innerRadius : 1;
    pts.push({ x: w / 2 + (w / 2) * r * Math.cos(a), y: h / 2 + (h / 2) * r * Math.sin(a) });
  }
  return { subpaths: [{ closed: true, nodes: pts.map((p) => pathNode(p.x, p.y)) }] };
}

/** A straight line from the left middle to the right middle of the box (rotate the layer to angle it). */
export const linePath = (w, h = 0) => ({ subpaths: [{ closed: false, nodes: [pathNode(0, h / 2), pathNode(w, h / 2)] }] });

/** Corner radii of a layer as [tl, tr, br, bl]. */
export const radiiOf = (node) => (Array.isArray(node.cornerRadii) ? node.cornerRadii.map(Number) : [node.cornerRadius ?? 0, node.cornerRadius ?? 0, node.cornerRadius ?? 0, node.cornerRadius ?? 0]);

/** Any layer's outline as a path in its own coordinates (null for groups and text). */
export function shapePath(node) {
  const w = node.width ?? 0;
  const h = node.height ?? 0;
  switch (node.type) {
    case 'RECTANGLE': case 'FRAME': case 'COMPONENT': case 'COMPONENT_SET': case 'INSTANCE': case 'SECTION': case 'SLICE': return rectPath(w, h, radiiOf(node));
    case 'ELLIPSE': return ellipsePath(w, h, node.arc);
    case 'POLYGON': return polygonPath(w, h, node.pointCount ?? 3);
    case 'STAR': return polygonPath(w, h, node.pointCount ?? 5, node.innerRadius ?? 0.38);
    case 'LINE': case 'ARROW': return linePath(w, h);
    case 'VECTOR': return node.path ?? emptyPath();
    default: return null;
  }
}

export function mapPath(path, fn) {
  const map = (p) => (p ? fn(p) : null);
  return { subpaths: (path?.subpaths ?? []).map((s) => ({ closed: s.closed, nodes: s.nodes.map((n) => { const q = fn(n); return { x: q.x, y: q.y, in: map(n.in), out: map(n.out) }; }) })) };
}
export const transformPath = (path, m) => mapPath(path, (p) => apply(m, p));
export const scalePath = (path, sx, sy) => mapPath(path, (p) => ({ x: p.x * sx, y: p.y * sy }));
export const translatePath = (path, dx, dy) => mapPath(path, (p) => ({ x: p.x + dx, y: p.y + dy }));

const n2 = (v) => String(round(v, 3));

/** SVG path data of a path. */
export function pathToD(path) {
  let d = '';
  for (const sub of path?.subpaths ?? []) {
    const nodes = sub.nodes;
    if (!nodes.length) continue;
    d += `M${n2(nodes[0].x)} ${n2(nodes[0].y)}`;
    const seg = (a, b) => {
      if (!a.out && !b.in) return `L${n2(b.x)} ${n2(b.y)}`;
      const c1 = a.out ?? a;
      const c2 = b.in ?? b;
      return `C${n2(c1.x)} ${n2(c1.y)} ${n2(c2.x)} ${n2(c2.y)} ${n2(b.x)} ${n2(b.y)}`;
    };
    for (let i = 1; i < nodes.length; i++) d += seg(nodes[i - 1], nodes[i]);
    if (sub.closed) {
      if (nodes.length > 1 && (nodes.at(-1).out || nodes[0].in)) d += seg(nodes.at(-1), nodes[0]);
      d += 'Z';
    }
  }
  return d;
}

/** Reads SVG path data (every command, relative and absolute; arcs become curves) into a path. */
export function parsePathD(d) {
  const tokens = String(d ?? '').match(/[a-df-z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) ?? [];
  const subpaths = [];
  let sub = null;
  let i = 0;
  let cmd = '';
  let cx = 0; let cy = 0; let sx = 0; let sy = 0;
  let lastCtrl = null; let lastCmd = '';
  const num = () => Number(tokens[i++]);
  const start = (x, y) => { sub = { closed: false, nodes: [pathNode(x, y)] }; subpaths.push(sub); sx = x; sy = y; };
  const lineTo = (x, y) => { if (!sub) start(cx, cy); sub.nodes.push(pathNode(x, y)); };
  const curveTo = (x1, y1, x2, y2, x, y) => { if (!sub) start(cx, cy); sub.nodes.at(-1).out = { x: x1, y: y1 }; sub.nodes.push(pathNode(x, y, { x: x2, y: y2 })); };
  while (i < tokens.length) {
    if (/[a-z]/i.test(tokens[i])) cmd = tokens[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? cx : 0;
    const oy = rel ? cy : 0;
    if (C === 'Z') {
      if (sub) {
        // A closing point on the start merges into it.
        const first = sub.nodes[0];
        const last = sub.nodes.at(-1);
        if (sub.nodes.length > 1 && Math.abs(first.x - last.x) < 1e-6 && Math.abs(first.y - last.y) < 1e-6) { first.in = last.in; sub.nodes.pop(); }
        sub.closed = true;
      }
      cx = sx; cy = sy; sub = null; lastCtrl = null; lastCmd = 'Z';
      continue;
    }
    if (i >= tokens.length || /[a-z]/i.test(tokens[i])) { if (C !== 'Z') i++; continue; }
    switch (C) {
      case 'M': { const x = ox + num(); const y = oy + num(); start(x, y); cx = x; cy = y; cmd = rel ? 'l' : 'L'; lastCtrl = null; break; }
      case 'L': { const x = ox + num(); const y = oy + num(); lineTo(x, y); cx = x; cy = y; lastCtrl = null; break; }
      case 'H': { const x = ox + num(); lineTo(x, cy); cx = x; lastCtrl = null; break; }
      case 'V': { const y = oy + num(); lineTo(cx, y); cy = y; lastCtrl = null; break; }
      case 'C': { const x1 = ox + num(); const y1 = oy + num(); const x2 = ox + num(); const y2 = oy + num(); const x = ox + num(); const y = oy + num(); curveTo(x1, y1, x2, y2, x, y); lastCtrl = { x: x2, y: y2 }; cx = x; cy = y; break; }
      case 'S': {
        const r = lastCtrl && /[CS]/.test(lastCmd) ? { x: 2 * cx - lastCtrl.x, y: 2 * cy - lastCtrl.y } : { x: cx, y: cy };
        const x2 = ox + num(); const y2 = oy + num(); const x = ox + num(); const y = oy + num();
        curveTo(r.x, r.y, x2, y2, x, y); lastCtrl = { x: x2, y: y2 }; cx = x; cy = y; break;
      }
      case 'Q': {
        const qx = ox + num(); const qy = oy + num(); const x = ox + num(); const y = oy + num();
        curveTo(cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y);
        lastCtrl = { x: qx, y: qy, q: true }; cx = x; cy = y; break;
      }
      case 'T': {
        const q = lastCtrl?.q && /[QT]/.test(lastCmd) ? { x: 2 * cx - lastCtrl.x, y: 2 * cy - lastCtrl.y } : { x: cx, y: cy };
        const x = ox + num(); const y = oy + num();
        curveTo(cx + (2 / 3) * (q.x - cx), cy + (2 / 3) * (q.y - cy), x + (2 / 3) * (q.x - x), y + (2 / 3) * (q.y - y), x, y);
        lastCtrl = { ...q, q: true }; cx = x; cy = y; break;
      }
      case 'A': {
        const rx = num(); const ry = num(); const rot = num(); const large = num(); const sweep = num(); const x = ox + num(); const y = oy + num();
        for (const c of arcToCubics(cx, cy, rx, ry, rot, large, sweep, x, y)) curveTo(...c);
        cx = x; cy = y; lastCtrl = null; break;
      }
      default: i++;
    }
    lastCmd = C;
  }
  return { subpaths: subpaths.filter((s) => s.nodes.length) };
}

/** An SVG elliptical arc as cubic curves [x1, y1, x2, y2, x, y]. */
export function arcToCubics(x1, y1, rx, ry, angle, largeArc, sweep, x2, y2) {
  if (!rx || !ry) return [[x1, y1, x2, y2, x2, y2]];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const phi = (angle * Math.PI) / 180;
  const cos = Math.cos(phi); const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2; const dy = (y1 - y2) / 2;
  const xp = cos * dx + sin * dy; const yp = -sin * dx + cos * dy;
  let lambda = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lambda > 1) { lambda = Math.sqrt(lambda); rx *= lambda; ry *= lambda; }
  const sign = largeArc === sweep ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const k = sign * Math.sqrt(Math.max(0, num / (rx * rx * yp * yp + ry * ry * xp * xp)));
  const cxp = (k * rx * yp) / ry; const cyp = (-k * ry * xp) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2; const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
  const t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI; else if (sweep && dt < 0) dt += 2 * Math.PI;
  const segs = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2)));
  const step = dt / segs;
  const kk = (4 / 3) * Math.tan(step / 4);
  const out = [];
  let t = t1;
  const pt = (a) => ({ x: cx + rx * Math.cos(a) * cos - ry * Math.sin(a) * sin, y: cy + rx * Math.cos(a) * sin + ry * Math.sin(a) * cos });
  const der = (a) => ({ x: -rx * Math.sin(a) * cos - ry * Math.cos(a) * sin, y: -rx * Math.sin(a) * sin + ry * Math.cos(a) * cos });
  for (let s = 0; s < segs; s++) {
    const a = t; const b = t + step;
    const p0 = pt(a); const p3 = pt(b); const d0 = der(a); const d3 = der(b);
    out.push([p0.x + kk * d0.x, p0.y + kk * d0.y, p3.x - kk * d3.x, p3.y - kk * d3.y, p3.x, p3.y]);
    t = b;
  }
  return out;
}

// ───────────────────────── bounds and flattening

const cubicAt = (p0, p1, p2, p3, t) => {
  const u = 1 - t;
  return { x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x, y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y };
};

/** Each segment of a path: [a, c1, c2, b] (straight ones with c1 = a, c2 = b). */
export function segments(path) {
  const list = [];
  for (const sub of path?.subpaths ?? []) {
    const nodes = sub.nodes;
    const count = sub.closed ? nodes.length : nodes.length - 1;
    for (let i = 0; i < count; i++) {
      const a = nodes[i];
      const b = nodes[(i + 1) % nodes.length];
      list.push({ a, c1: a.out ?? a, c2: b.in ?? b, b, straight: !a.out && !b.in, sub, i });
    }
  }
  return list;
}

/** Polylines of a path (curves cut into short straight pieces): [[{x,y}…], …], closed ones marked. */
export function flattenPath(path, tolerance = 0.5) {
  const polys = [];
  for (const sub of path?.subpaths ?? []) {
    const nodes = sub.nodes;
    if (!nodes.length) continue;
    const pts = [{ x: nodes[0].x, y: nodes[0].y }];
    const count = sub.closed ? nodes.length : nodes.length - 1;
    for (let i = 0; i < count; i++) {
      const a = nodes[i];
      const b = nodes[(i + 1) % nodes.length];
      if (!a.out && !b.in) { pts.push({ x: b.x, y: b.y }); continue; }
      const c1 = a.out ?? a; const c2 = b.in ?? b;
      const len = Math.hypot(c1.x - a.x, c1.y - a.y) + Math.hypot(c2.x - c1.x, c2.y - c1.y) + Math.hypot(b.x - c2.x, b.y - c2.y);
      const steps = Math.max(2, Math.min(200, Math.ceil(Math.sqrt(len / Math.max(0.05, tolerance)) * 1.5)));
      for (let s = 1; s <= steps; s++) pts.push(cubicAt(a, c1, c2, b, s / steps));
    }
    if (sub.closed && pts.length > 1) { const f = pts[0]; const l = pts.at(-1); if (Math.abs(f.x - l.x) < 1e-9 && Math.abs(f.y - l.y) < 1e-9) pts.pop(); }
    pts.closed = sub.closed;
    polys.push(pts);
  }
  return polys;
}

/** The tight box of a path (curve extremes included). */
export function pathBounds(path) {
  const pts = flattenPath(path, 0.1).flat();
  if (!pts.length) return { x: 0, y: 0, width: 0, height: 0 };
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

/** Even-odd / non-zero point-in-polygon test over several rings. */
export function pointInPolygons(polys, p, rule = 'nonzero') {
  let winding = 0;
  let crossings = 0;
  for (const poly of polys) {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j]; const b = poly[i];
      if ((a.y <= p.y) !== (b.y <= p.y)) {
        const x = a.x + ((p.y - a.y) / (b.y - a.y)) * (b.x - a.x);
        if (x > p.x) { crossings += 1; winding += b.y > a.y ? 1 : -1; }
      }
    }
  }
  return rule === 'evenodd' ? crossings % 2 === 1 : winding !== 0;
}

/** Distance from a point to a segment. */
export function distanceToSegment(p, a, b) {
  const dx = b.x - a.x; const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** The signed area of a ring (positive: clockwise with y down). */
export const ringArea = (ring) => ring.reduce((sum, p, i) => { const q = ring[(i + 1) % ring.length]; return sum + (p.x * q.y - q.x * p.y); }, 0) / 2;

/** Splits a cubic segment at t (de Casteljau): the new node and the handles either side. */
export function splitSegment(a, c1, c2, b, t) {
  const lerp = (p, q) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  const p01 = lerp(a, c1); const p12 = lerp(c1, c2); const p23 = lerp(c2, b);
  const p012 = lerp(p01, p12); const p123 = lerp(p12, p23);
  const mid = lerp(p012, p123);
  return { aOut: p01, inH: p012, point: mid, outH: p123, bIn: p23 };
}

/** The point of a segment closest to p: { t, point, distance }. */
export function closestOnSegment(seg, p) {
  let best = { t: 0, distance: Infinity, point: seg.a };
  const steps = seg.straight ? 1 : 40;
  if (seg.straight) {
    const dx = seg.b.x - seg.a.x; const dy = seg.b.y - seg.a.y;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((p.x - seg.a.x) * dx + (p.y - seg.a.y) * dy) / len)) : 0;
    const point = { x: seg.a.x + t * dx, y: seg.a.y + t * dy };
    return { t, point, distance: Math.hypot(p.x - point.x, p.y - point.y) };
  }
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const q = cubicAt(seg.a, seg.c1, seg.c2, seg.b, t);
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < best.distance) best = { t, point: q, distance: d };
  }
  return best;
}

/** Path from flattened rings (straight segments), e.g. the result of a boolean. */
export const ringsToPath = (rings) => ({ subpaths: rings.filter((r) => r.length > 2).map((r) => ({ closed: true, nodes: r.map((p) => pathNode(p.x, p.y)) })) });

/** Simplifies a ring of points (Ramer–Douglas–Peucker). */
export function simplify(points, epsilon = 0.5) {
  if (points.length < 3) return points;
  let index = 0; let max = 0;
  const a = points[0]; const b = points.at(-1);
  for (let i = 1; i < points.length - 1; i++) {
    const d = distanceToSegment(points[i], a, b);
    if (d > max) { max = d; index = i; }
  }
  if (max > epsilon) {
    const left = simplify(points.slice(0, index + 1), epsilon);
    const right = simplify(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [a, b];
}

/** Smooth curve through freehand points (pencil): Catmull-Rom → Bézier handles. */
export function smoothPath(points, closed = false) {
  const pts = simplify(points, 1.2);
  const nodes = pts.map((p) => pathNode(p.x, p.y));
  for (let i = 0; i < nodes.length; i++) {
    const prev = pts[i - 1] ?? (closed ? pts.at(-1) : null);
    const next = pts[i + 1] ?? (closed ? pts[0] : null);
    if (!prev || !next) continue;
    const tx = (next.x - prev.x) / 6; const ty = (next.y - prev.y) / 6;
    nodes[i].in = { x: pts[i].x - tx, y: pts[i].y - ty };
    nodes[i].out = { x: pts[i].x + tx, y: pts[i].y + ty };
  }
  return { subpaths: [{ closed, nodes }] };
}
