// SVG path data: parsing, absolute and normalized forms, serialization, transforms, bounds, the
// node model the node tool edits, and the shapes that become paths (rectangles, ellipses, stars,
// spirals, freehand strokes). Pure — no DOM.
//
// A normalized path is a list of segments using only
//   { type: 'M', x, y } · { type: 'L', x, y } · { type: 'C', x1, y1, x2, y2, x, y } · { type: 'Z' }
// in absolute coordinates: arcs and quadratic curves become cubic curves, H and V become lines.
import { apply, fmt, boundsOfPoints, dist, lerp } from './geom.js';

const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** The commands of a path string: [{ cmd: 'M' | 'm' | …, args: [numbers] }] (implicit repeats split out). */
export function parsePath(d) {
  const text = String(d ?? '');
  const out = [];
  let i = 0;
  const n = text.length;
  const isSpace = (c) => c === ' ' || c === ',' || c === '\n' || c === '\r' || c === '\t' || c === '\f';
  const skip = () => { while (i < n && isSpace(text[i])) i += 1; };
  const number = () => {
    skip();
    const start = i;
    if (text[i] === '+' || text[i] === '-') i += 1;
    let digits = false;
    while (i < n && text[i] >= '0' && text[i] <= '9') { i += 1; digits = true; }
    if (text[i] === '.') { i += 1; while (i < n && text[i] >= '0' && text[i] <= '9') { i += 1; digits = true; } }
    if (!digits) { i = start; return null; }
    if (text[i] === 'e' || text[i] === 'E') {
      const save = i;
      i += 1;
      if (text[i] === '+' || text[i] === '-') i += 1;
      if (text[i] >= '0' && text[i] <= '9') { while (i < n && text[i] >= '0' && text[i] <= '9') i += 1; } else i = save;
    }
    return Number(text.slice(start, i));
  };
  const flag = () => {
    skip();
    const c = text[i];
    if (c === '0' || c === '1') { i += 1; return Number(c); }
    return null;
  };
  let cmd = null;
  while (i < n) {
    skip();
    if (i >= n) break;
    const c = text[i];
    if (/[MmLlHhVvCcSsQqTtAaZz]/.test(c)) { cmd = c; i += 1; if (c === 'Z' || c === 'z') { out.push({ cmd: c, args: [] }); } continue; }
    if (!cmd || cmd === 'Z' || cmd === 'z') break; // numbers without a command: invalid, stop here
    const count = ARGS[cmd.toUpperCase()];
    const args = [];
    for (let k = 0; k < count; k += 1) {
      const v = cmd.toUpperCase() === 'A' && (k === 3 || k === 4) ? flag() : number();
      if (v === null) return out; // broken data: what was read so far
      args.push(v);
    }
    out.push({ cmd, args });
    // After a moveto, further pairs are linetos.
    if (cmd === 'M') cmd = 'L'; else if (cmd === 'm') cmd = 'l';
  }
  return out;
}

/** Commands to absolute normalized segments (M, L, C, Z). */
export function normalize(input) {
  const commands = typeof input === 'string' ? parsePath(input) : input;
  const out = [];
  let x = 0; let y = 0; let sx = 0; let sy = 0;
  let lastC = null; // the last cubic control point (for S)
  let lastQ = null; // the last quadratic control point (for T)
  for (const { cmd, args } of commands) {
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    let nextC = null;
    let nextQ = null;
    switch (C) {
      case 'M': x = ox + args[0]; y = oy + args[1]; sx = x; sy = y; out.push({ type: 'M', x, y }); break;
      case 'L': x = ox + args[0]; y = oy + args[1]; out.push({ type: 'L', x, y }); break;
      case 'H': x = (rel ? x : 0) + args[0]; out.push({ type: 'L', x, y }); break;
      case 'V': y = (rel ? y : 0) + args[0]; out.push({ type: 'L', x, y }); break;
      case 'C': {
        const s = { type: 'C', x1: ox + args[0], y1: oy + args[1], x2: ox + args[2], y2: oy + args[3], x: ox + args[4], y: oy + args[5] };
        out.push(s); nextC = { x: s.x2, y: s.y2 }; x = s.x; y = s.y; break;
      }
      case 'S': {
        const c1 = lastC ? { x: 2 * x - lastC.x, y: 2 * y - lastC.y } : { x, y };
        const s = { type: 'C', x1: c1.x, y1: c1.y, x2: ox + args[0], y2: oy + args[1], x: ox + args[2], y: oy + args[3] };
        out.push(s); nextC = { x: s.x2, y: s.y2 }; x = s.x; y = s.y; break;
      }
      case 'Q': {
        const q = { x: ox + args[0], y: oy + args[1] };
        const end = { x: ox + args[2], y: oy + args[3] };
        out.push(quadToCubic({ x, y }, q, end)); nextQ = q; x = end.x; y = end.y; break;
      }
      case 'T': {
        const q = lastQ ? { x: 2 * x - lastQ.x, y: 2 * y - lastQ.y } : { x, y };
        const end = { x: ox + args[0], y: oy + args[1] };
        out.push(quadToCubic({ x, y }, q, end)); nextQ = q; x = end.x; y = end.y; break;
      }
      case 'A': {
        const end = { x: ox + args[5], y: oy + args[6] };
        out.push(...arcToCubics({ x, y }, args[0], args[1], args[2], args[3], args[4], end));
        x = end.x; y = end.y; break;
      }
      case 'Z': out.push({ type: 'Z' }); x = sx; y = sy; break;
      default: break;
    }
    lastC = nextC;
    lastQ = nextQ;
  }
  return out;
}

function quadToCubic(p0, q, p2) {
  return { type: 'C', x1: p0.x + (2 / 3) * (q.x - p0.x), y1: p0.y + (2 / 3) * (q.y - p0.y), x2: p2.x + (2 / 3) * (q.x - p2.x), y2: p2.y + (2 / 3) * (q.y - p2.y), x: p2.x, y: p2.y };
}

/** An elliptical arc as cubic curves (SVG implementation notes F.6). */
export function arcToCubics(p0, rxIn, ryIn, angle, large, sweep, p1) {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (!rx || !ry || (p0.x === p1.x && p0.y === p1.y)) return [{ type: 'L', x: p1.x, y: p1.y }];
  const phi = (angle * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (p0.x - p1.x) / 2;
  const dy = (p0.y - p1.y) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { const s = Math.sqrt(lambda); rx *= s; ry *= s; }
  const sign = large === sweep ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const coef = sign * Math.sqrt(Math.max(0, num / den));
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (p0.x + p1.x) / 2;
  const cy = sin * cxp + cos * cyp + (p0.y + p1.y) / 2;
  const angleBetween = (ux, uy, vx, vy) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const theta1 = angleBetween(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = angleBetween((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  else if (sweep && delta < 0) delta += 2 * Math.PI;
  const parts = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
  const step = delta / parts;
  const k = (4 / 3) * Math.tan(step / 4);
  const out = [];
  let t = theta1;
  const point = (a) => ({ x: cx + rx * Math.cos(a) * cos - ry * Math.sin(a) * sin, y: cy + rx * Math.cos(a) * sin + ry * Math.sin(a) * cos });
  const deriv = (a) => ({ x: -rx * Math.sin(a) * cos - ry * Math.cos(a) * sin, y: -rx * Math.sin(a) * sin + ry * Math.cos(a) * cos });
  for (let i = 0; i < parts; i += 1) {
    const a1 = t;
    const a2 = t + step;
    const s = point(a1);
    const e = i === parts - 1 ? p1 : point(a2);
    const d1 = deriv(a1);
    const d2 = deriv(a2);
    out.push({ type: 'C', x1: s.x + k * d1.x, y1: s.y + k * d1.y, x2: e.x - k * d2.x, y2: e.y - k * d2.y, x: e.x, y: e.y });
    t = a2;
  }
  return out;
}

/** Normalized segments to a path string. */
export function serialize(segs, precision = 3) {
  const n = (v) => fmt(v, precision);
  const parts = [];
  for (const s of segs) {
    if (s.type === 'M') parts.push(`M${n(s.x)} ${n(s.y)}`);
    else if (s.type === 'L') parts.push(`L${n(s.x)} ${n(s.y)}`);
    else if (s.type === 'C') parts.push(`C${n(s.x1)} ${n(s.y1)} ${n(s.x2)} ${n(s.y2)} ${n(s.x)} ${n(s.y)}`);
    else if (s.type === 'Z') parts.push('Z');
  }
  return parts.join(' ');
}

/** The path with every point moved by a matrix (exact for any affine matrix). */
export function transformSegments(segs, m) {
  return segs.map((s) => {
    if (s.type === 'Z') return { type: 'Z' };
    const p = apply(m, s);
    if (s.type === 'C') {
      const c1 = apply(m, { x: s.x1, y: s.y1 });
      const c2 = apply(m, { x: s.x2, y: s.y2 });
      return { type: 'C', x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y, x: p.x, y: p.y };
    }
    return { type: s.type, x: p.x, y: p.y };
  });
}

export const transformPath = (d, m, precision = 3) => serialize(transformSegments(normalize(d), m), precision);

// ───────────────────────── cubic curves

export function cubicPoint(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

/** de Casteljau: the two halves of a cubic at t. */
export function splitCubic(p0, p1, p2, p3, t) {
  const a = lerp(p0, p1, t); const b = lerp(p1, p2, t); const c = lerp(p2, p3, t);
  const d = lerp(a, b, t); const e = lerp(b, c, t);
  const m = lerp(d, e, t);
  return [[p0, a, d, m], [m, e, c, p3]];
}

/** The t values (0..1) where a cubic's coordinate has an extreme. */
function cubicExtrema(a, b, c, d) {
  const qa = -a + 3 * b - 3 * c + d;
  const qb = 2 * (a - 2 * b + c);
  const qc = b - a;
  const out = [];
  if (Math.abs(qa) < 1e-12) {
    if (Math.abs(qb) > 1e-12) out.push(-qc / qb);
  } else {
    const disc = qb * qb - 4 * qa * qc;
    if (disc >= 0) {
      const r = Math.sqrt(disc);
      out.push((-qb + r) / (2 * qa), (-qb - r) / (2 * qa));
    }
  }
  return out.filter((t) => t > 0 && t < 1);
}

/** The exact bounds of normalized segments (null when empty). */
export function segmentsBounds(segs) {
  const pts = [];
  let cur = { x: 0, y: 0 };
  for (const s of segs) {
    if (s.type === 'Z') continue;
    if (s.type === 'C') {
      const p0 = cur; const p1 = { x: s.x1, y: s.y1 }; const p2 = { x: s.x2, y: s.y2 }; const p3 = { x: s.x, y: s.y };
      pts.push(p3);
      for (const t of [...cubicExtrema(p0.x, p1.x, p2.x, p3.x), ...cubicExtrema(p0.y, p1.y, p2.y, p3.y)]) pts.push(cubicPoint(p0, p1, p2, p3, t));
    } else pts.push({ x: s.x, y: s.y });
    cur = { x: s.x, y: s.y };
  }
  return boundsOfPoints(pts);
}

export const pathBounds = (d) => segmentsBounds(normalize(d));

/** Points along the path (lines exact, curves sampled), each subpath its own list: [{ closed, points }]. */
export function flatten(segs, samples = 16) {
  const out = [];
  let current = null;
  let cur = { x: 0, y: 0 };
  let start = cur;
  for (const s of segs) {
    if (s.type === 'M') { current = { closed: false, points: [{ x: s.x, y: s.y }] }; out.push(current); cur = { x: s.x, y: s.y }; start = cur; continue; }
    if (!current) { current = { closed: false, points: [cur] }; out.push(current); }
    if (s.type === 'Z') { current.closed = true; cur = start; current = null; continue; }
    if (s.type === 'L') current.points.push({ x: s.x, y: s.y });
    else if (s.type === 'C') for (let i = 1; i <= samples; i += 1) current.points.push(cubicPoint(cur, { x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }, { x: s.x, y: s.y }, i / samples));
    cur = { x: s.x, y: s.y };
  }
  return out;
}

/** The length of a path (curves sampled). */
export function pathLength(segs) {
  let total = 0;
  for (const sub of flatten(segs, 32)) {
    for (let i = 1; i < sub.points.length; i += 1) total += dist(sub.points[i - 1], sub.points[i]);
    if (sub.closed && sub.points.length > 1) total += dist(sub.points[sub.points.length - 1], sub.points[0]);
  }
  return total;
}

// ───────────────────────── the node model (node tool)

/**
 * Subpaths of nodes: [{ closed, nodes: [{ x, y, hin, hout, kind }] }]. hin is the control point that
 * leads into the node, hout the one leading out of it (null for a straight side).
 */
export function toNodes(input) {
  const segs = typeof input === 'string' ? normalize(input) : input;
  const subs = [];
  let sub = null;
  for (const s of segs) {
    if (s.type === 'M') { sub = { closed: false, nodes: [{ x: s.x, y: s.y, hin: null, hout: null }] }; subs.push(sub); continue; }
    if (!sub) { sub = { closed: false, nodes: [{ x: 0, y: 0, hin: null, hout: null }] }; subs.push(sub); }
    if (s.type === 'Z') {
      const first = sub.nodes[0];
      const last = sub.nodes[sub.nodes.length - 1];
      // A last node on top of the first one is the same node (the closing curve ended there).
      if (sub.nodes.length > 1 && Math.abs(first.x - last.x) < 1e-6 && Math.abs(first.y - last.y) < 1e-6) {
        first.hin = last.hin;
        sub.nodes.pop();
      }
      sub.closed = true;
      const start = { x: first.x, y: first.y };
      sub = { closed: false, nodes: [{ ...start, hin: null, hout: null }], implicit: true };
      subs.push(sub);
      continue;
    }
    const prev = sub.nodes[sub.nodes.length - 1];
    if (s.type === 'L') sub.nodes.push({ x: s.x, y: s.y, hin: null, hout: null });
    else {
      prev.hout = { x: s.x1, y: s.y1 };
      sub.nodes.push({ x: s.x, y: s.y, hin: { x: s.x2, y: s.y2 }, hout: null });
    }
    if (sub.implicit) delete sub.implicit;
  }
  const result = subs.filter((s) => !s.implicit);
  for (const s of result) for (const node of s.nodes) node.kind = nodeKind(node);
  return result;
}

/** corner | smooth (handles on one line) | symmetric (and of equal length). */
export function nodeKind(node) {
  if (!node.hin || !node.hout) return 'corner';
  const a = { x: node.x - node.hin.x, y: node.y - node.hin.y };
  const b = { x: node.hout.x - node.x, y: node.hout.y - node.y };
  const la = Math.hypot(a.x, a.y);
  const lb = Math.hypot(b.x, b.y);
  if (la < 1e-9 || lb < 1e-9) return 'corner';
  const cross = (a.x * b.y - a.y * b.x) / (la * lb);
  const dot = (a.x * b.x + a.y * b.y) / (la * lb);
  if (Math.abs(cross) > 0.02 || dot < 0) return 'corner';
  return Math.abs(la - lb) < Math.max(0.01, 0.02 * Math.max(la, lb)) ? 'symmetric' : 'smooth';
}

/** Subpaths of nodes back to normalized segments. */
export function fromNodes(subs) {
  const out = [];
  for (const sub of subs) {
    const nodes = sub.nodes;
    if (!nodes.length) continue;
    out.push({ type: 'M', x: nodes[0].x, y: nodes[0].y });
    const segment = (a, b) => {
      if (!a.hout && !b.hin) out.push({ type: 'L', x: b.x, y: b.y });
      else {
        const c1 = a.hout ?? a;
        const c2 = b.hin ?? b;
        out.push({ type: 'C', x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y, x: b.x, y: b.y });
      }
    };
    for (let i = 1; i < nodes.length; i += 1) segment(nodes[i - 1], nodes[i]);
    if (sub.closed) {
      const last = nodes[nodes.length - 1];
      if (nodes.length > 1 && (last.hout || nodes[0].hin)) segment(last, nodes[0]);
      out.push({ type: 'Z' });
    }
  }
  return out;
}

export const nodesToPath = (subs, precision = 3) => serialize(fromNodes(subs), precision);

/** The segments of a node model as cubic point quadruples, with where each starts: [{ sub, index, pts: [p0, p1, p2, p3], line }]. */
export function nodeSegments(subs) {
  const out = [];
  subs.forEach((sub, si) => {
    const nodes = sub.nodes;
    const count = sub.closed ? nodes.length : nodes.length - 1;
    for (let i = 0; i < count; i += 1) {
      const a = nodes[i];
      const b = nodes[(i + 1) % nodes.length];
      out.push({ sub: si, index: i, line: !a.hout && !b.hin, pts: [a, a.hout ?? a, b.hin ?? b, b] });
    }
  });
  return out;
}

/** The segment nearest to p: { sub, index, t, distance }. */
export function nearestSegment(subs, p) {
  let best = null;
  for (const seg of nodeSegments(subs)) {
    let bestT = 0;
    let bestD = Infinity;
    const N = 40;
    for (let i = 0; i <= N; i += 1) {
      const q = cubicPoint(...seg.pts, i / N);
      const d = dist(p, q);
      if (d < bestD) { bestD = d; bestT = i / N; }
    }
    // Refine around the best sample.
    let lo = Math.max(0, bestT - 1 / N);
    let hi = Math.min(1, bestT + 1 / N);
    for (let k = 0; k < 20; k += 1) {
      const t1 = lo + (hi - lo) / 3;
      const t2 = hi - (hi - lo) / 3;
      if (dist(p, cubicPoint(...seg.pts, t1)) < dist(p, cubicPoint(...seg.pts, t2))) hi = t2; else lo = t1;
    }
    const t = (lo + hi) / 2;
    const d = dist(p, cubicPoint(...seg.pts, t));
    if (!best || d < best.distance) best = { sub: seg.sub, index: seg.index, t, distance: d };
  }
  return best;
}

/** A new node on segment (sub, index) at t; returns the new node's index. */
export function insertNode(subs, si, index, t) {
  const sub = subs[si];
  const a = sub.nodes[index];
  const bIndex = (index + 1) % sub.nodes.length;
  const b = sub.nodes[bIndex];
  if (!a.hout && !b.hin) {
    const p = lerp(a, b, t);
    sub.nodes.splice(index + 1, 0, { x: p.x, y: p.y, hin: null, hout: null, kind: 'corner' });
    return index + 1;
  }
  const [left, right] = splitCubic(a, a.hout ?? a, b.hin ?? b, b, t);
  a.hout = { ...left[1] };
  b.hin = { ...right[2] };
  const node = { x: left[3].x, y: left[3].y, hin: { ...left[2] }, hout: { ...right[1] }, kind: 'smooth' };
  sub.nodes.splice(index + 1, 0, node);
  return index + 1;
}

/** Removes nodes [{ sub, index }]; a subpath with fewer than two nodes goes. Curves keep their outer handles. */
export function deleteNodes(subs, picks) {
  const bySub = new Map();
  for (const { sub, index } of picks) { if (!bySub.has(sub)) bySub.set(sub, new Set()); bySub.get(sub).add(index); }
  const out = [];
  subs.forEach((sub, si) => {
    const gone = bySub.get(si);
    if (!gone) { out.push(sub); return; }
    const nodes = sub.nodes.filter((_, i) => !gone.has(i));
    if (nodes.length >= 2) out.push({ ...sub, nodes });
  });
  return out;
}

/** Sets a node's kind, moving its handles to fit (symmetric: equal and opposite; smooth: in line). */
export function setNodeKind(node, kind, prev, next) {
  if (kind === 'corner') { node.kind = 'corner'; return; }
  const toPrev = prev ? { x: prev.x - node.x, y: prev.y - node.y } : null;
  const toNext = next ? { x: next.x - node.x, y: next.y - node.y } : null;
  // Missing handles are made along the line between the neighbours.
  let dir;
  if (node.hin && node.hout) dir = { x: node.hout.x - node.hin.x, y: node.hout.y - node.hin.y };
  else if (toPrev && toNext) dir = { x: toNext.x - toPrev.x, y: toNext.y - toPrev.y };
  else if (toNext) dir = toNext; else if (toPrev) dir = { x: -toPrev.x, y: -toPrev.y }; else return;
  const len = Math.hypot(dir.x, dir.y) || 1;
  const u = { x: dir.x / len, y: dir.y / len };
  const inLen = node.hin ? dist(node, node.hin) : (toPrev ? Math.hypot(toPrev.x, toPrev.y) / 3 : 0);
  const outLen = node.hout ? dist(node, node.hout) : (toNext ? Math.hypot(toNext.x, toNext.y) / 3 : 0);
  const l = kind === 'symmetric' ? (inLen + outLen) / 2 : null;
  if (prev || node.hin) node.hin = { x: node.x - u.x * (l ?? inLen), y: node.y - u.y * (l ?? inLen) };
  if (next || node.hout) node.hout = { x: node.x + u.x * (l ?? outLen), y: node.y + u.y * (l ?? outLen) };
  node.kind = kind;
}

/** Reverses every subpath (direction matters for markers and text on a path). */
export function reverseNodes(subs) {
  return subs.map((sub) => {
    const nodes = sub.nodes.map((n) => ({ ...n, hin: n.hout ? { ...n.hout } : null, hout: n.hin ? { ...n.hin } : null })).reverse();
    if (sub.closed && nodes.length) nodes.unshift(nodes.pop());
    return { closed: sub.closed, nodes };
  });
}

export const reversePath = (d, precision = 3) => nodesToPath(reverseNodes(toNodes(d)), precision);

// ───────────────────────── shapes as paths

export function rectPath(x, y, w, h, rx = 0, ry = rx) {
  let r1 = Math.min(Math.abs(rx || ry || 0), w / 2);
  let r2 = Math.min(Math.abs(ry || rx || 0), h / 2);
  if (!r1 || !r2) { r1 = 0; r2 = 0; }
  if (!r1) return [{ type: 'M', x, y }, { type: 'L', x: x + w, y }, { type: 'L', x: x + w, y: y + h }, { type: 'L', x, y: y + h }, { type: 'Z' }];
  const k = 0.5522847498;
  return [
    { type: 'M', x: x + r1, y },
    { type: 'L', x: x + w - r1, y },
    { type: 'C', x1: x + w - r1 + r1 * k, y1: y, x2: x + w, y2: y + r2 - r2 * k, x: x + w, y: y + r2 },
    { type: 'L', x: x + w, y: y + h - r2 },
    { type: 'C', x1: x + w, y1: y + h - r2 + r2 * k, x2: x + w - r1 + r1 * k, y2: y + h, x: x + w - r1, y: y + h },
    { type: 'L', x: x + r1, y: y + h },
    { type: 'C', x1: x + r1 - r1 * k, y1: y + h, x2: x, y2: y + h - r2 + r2 * k, x, y: y + h - r2 },
    { type: 'L', x, y: y + r2 },
    { type: 'C', x1: x, y1: y + r2 - r2 * k, x2: x + r1 - r1 * k, y2: y, x: x + r1, y },
    { type: 'Z' },
  ];
}

export function ellipsePath(cx, cy, rx, ry) {
  const k = 0.5522847498;
  return [
    { type: 'M', x: cx + rx, y: cy },
    { type: 'C', x1: cx + rx, y1: cy + ry * k, x2: cx + rx * k, y2: cy + ry, x: cx, y: cy + ry },
    { type: 'C', x1: cx - rx * k, y1: cy + ry, x2: cx - rx, y2: cy + ry * k, x: cx - rx, y: cy },
    { type: 'C', x1: cx - rx, y1: cy - ry * k, x2: cx - rx * k, y2: cy - ry, x: cx, y: cy - ry },
    { type: 'C', x1: cx + rx * k, y1: cy - ry, x2: cx + rx, y2: cy - ry * k, x: cx + rx, y: cy },
    { type: 'Z' },
  ];
}

export function polyPath(points, closed) {
  const out = points.map((p, i) => ({ type: i ? 'L' : 'M', x: p.x, y: p.y }));
  if (closed && out.length) out.push({ type: 'Z' });
  return out;
}

/** The numbers of a points attribute as points. */
export function parsePoints(text) {
  const nums = (String(text ?? '').match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number);
  const out = [];
  for (let i = 0; i + 1 < nums.length; i += 2) out.push({ x: nums[i], y: nums[i + 1] });
  return out;
}

export const pointsString = (points, precision = 3) => points.map((p) => `${fmt(p.x, precision)},${fmt(p.y, precision)}`).join(' ');

/**
 * The corners of a regular polygon or a star around (cx, cy): `corners` points at radius r1 (and as
 * many at r2 between them for a star), the first one at `rotation` degrees (−90: pointing up).
 */
export function starPoints(cx, cy, corners, r1, r2, rotation = -90, star = true) {
  const n = Math.max(3, Math.round(corners));
  const out = [];
  const step = Math.PI / n;
  const start = (rotation * Math.PI) / 180;
  for (let i = 0; i < (star ? n * 2 : n); i += 1) {
    const a = start + i * (star ? step : step * 2);
    const r = star && i % 2 ? r2 : r1;
    out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return out;
}

/** A star or polygon with rounded corners (0 = sharp, 1 = very round) as a closed smooth path. */
export function roundedPolygon(points, rounding) {
  if (!rounding) return polyPath(points, true);
  const n = points.length;
  const nodes = points.map((p, i) => {
    const prev = points[(i - 1 + n) % n];
    const next = points[(i + 1) % n];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const l = (rounding * Math.min(dist(p, prev), dist(p, next))) / 2;
    return { x: p.x, y: p.y, hin: { x: p.x - (dx / len) * l, y: p.y - (dy / len) * l }, hout: { x: p.x + (dx / len) * l, y: p.y + (dy / len) * l } };
  });
  return fromNodes([{ closed: true, nodes }]);
}

/** An Archimedean spiral (turns, from radius r0 to r1) as smooth cubic curves. */
export function spiralPath(cx, cy, r0, r1, turns = 3, rotation = 0, divergence = 1) {
  const steps = Math.max(8, Math.round(turns * 16));
  const total = turns * 2 * Math.PI;
  const point = (t) => {
    const a = (rotation * Math.PI) / 180 + t * total;
    const r = r0 + (r1 - r0) * t ** divergence;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  };
  const pts = [];
  for (let i = 0; i <= steps; i += 1) pts.push(point(i / steps));
  return smoothThrough(pts, false);
}

// ───────────────────────── freehand strokes (pencil)

/** Ramer–Douglas–Peucker: the points that matter for a polyline within `epsilon`. */
export function simplifyPoints(points, epsilon) {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let max = 0;
    let index = -1;
    const a = points[s];
    const b = points[e];
    for (let i = s + 1; i < e; i += 1) {
      const p = points[i];
      const dx = b.x - a.x; const dy = b.y - a.y;
      const len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
      const d = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
      if (d > max) { max = d; index = i; }
    }
    if (max > epsilon && index > 0) { keep[index] = 1; stack.push([s, index], [index, e]); }
  }
  return points.filter((_, i) => keep[i]);
}

/** Smooth cubic curves through the points (Catmull–Rom, tension 1/6). */
export function smoothThrough(points, closed = false) {
  if (points.length < 2) return points.length ? [{ type: 'M', x: points[0].x, y: points[0].y }] : [];
  if (points.length === 2) return polyPath(points, closed);
  const out = [{ type: 'M', x: points[0].x, y: points[0].y }];
  const n = points.length;
  const at = (i) => (closed ? points[(i + n) % n] : points[Math.max(0, Math.min(n - 1, i))]);
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i += 1) {
    const p0 = at(i - 1); const p1 = at(i); const p2 = at(i + 1); const p3 = at(i + 2);
    out.push({ type: 'C', x1: p1.x + (p2.x - p0.x) / 6, y1: p1.y + (p2.y - p0.y) / 6, x2: p2.x - (p3.x - p1.x) / 6, y2: p2.y - (p3.y - p1.y) / 6, x: p2.x, y: p2.y });
  }
  if (closed) out.push({ type: 'Z' });
  return out;
}

/** A freehand stroke as a path: simplified (smoothing 0..100) and drawn with smooth curves. */
export function freehandPath(points, smoothing = 50, closed = false) {
  const epsilon = 0.3 + (smoothing / 100) * 6;
  const kept = simplifyPoints(points, epsilon);
  return smoothing <= 0 ? polyPath(kept, closed) : smoothThrough(kept, closed);
}

/** "M0 0 L10 0 …" with the subpaths' nodes counted. */
export function countNodes(d) {
  return toNodes(d).reduce((sum, sub) => sum + sub.nodes.length, 0);
}
