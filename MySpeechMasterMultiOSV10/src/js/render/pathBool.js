// Paths and polygon booleans for Merge Shapes (Union, Combine, Fragment, Intersect, Subtract),
// Edit Points, Convert to Freeform and Break Apart. DOM-free.
//
// Paths are parsed into absolute M / L / C / Z commands (Q, S, T, H, V and arcs are converted),
// curves are flattened to polygons, and the boolean works on the planar arrangement of all
// edges: every edge is split at every crossing, each piece is classified by probing just left
// and right of it against every input shape (non-zero or even-odd fill), the pieces where the
// result changes from inside to outside are kept (interior on the left) and chained into rings
// (sharpest left turn at junctions, so touching regions stay separate). Holes come out as rings
// of the opposite orientation and are drawn with the even-odd rule.

const EPS = 1e-9;

// ── parsing ──
const ARG_COUNT = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** SVG path data → [{ c: 'M'|'L'|'C'|'Z', pts: [[x,y]…] }] (absolute; C has 3 points). */
export function parsePath(d) {
  const toks = String(d || '').match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
  const out = [];
  let i = 0, cmd = null, x = 0, y = 0, sx = 0, sy = 0, lastC = null, lastQ = null;
  const n = () => Number(toks[i++]);
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    if (!cmd) { i++; continue; }
    const C = cmd.toUpperCase(), rel = cmd !== C;
    if (C === 'Z') { out.push({ c: 'Z', pts: [] }); x = sx; y = sy; lastC = lastQ = null; cmd = null; continue; }
    if (i >= toks.length || /[a-zA-Z]/.test(toks[i])) { cmd = null; continue; }
    const ox = rel ? x : 0, oy = rel ? y : 0;
    switch (C) {
      case 'M': { x = ox + n(); y = oy + n(); sx = x; sy = y; out.push({ c: 'M', pts: [[x, y]] }); cmd = rel ? 'l' : 'L'; lastC = lastQ = null; break; }
      case 'L': { x = ox + n(); y = oy + n(); out.push({ c: 'L', pts: [[x, y]] }); lastC = lastQ = null; break; }
      case 'H': { x = (rel ? x : 0) + n(); out.push({ c: 'L', pts: [[x, y]] }); lastC = lastQ = null; break; }
      case 'V': { y = (rel ? y : 0) + n(); out.push({ c: 'L', pts: [[x, y]] }); lastC = lastQ = null; break; }
      case 'C': { const p1 = [ox + n(), oy + n()], p2 = [ox + n(), oy + n()], p = [ox + n(), oy + n()]; out.push({ c: 'C', pts: [p1, p2, p] }); x = p[0]; y = p[1]; lastC = p2; lastQ = null; break; }
      case 'S': { const p1 = lastC ? [2 * x - lastC[0], 2 * y - lastC[1]] : [x, y]; const p2 = [ox + n(), oy + n()], p = [ox + n(), oy + n()]; out.push({ c: 'C', pts: [p1, p2, p] }); x = p[0]; y = p[1]; lastC = p2; lastQ = null; break; }
      case 'Q': { const q = [ox + n(), oy + n()], p = [ox + n(), oy + n()]; out.push({ c: 'C', pts: quadToCubic([x, y], q, p) }); x = p[0]; y = p[1]; lastQ = q; lastC = null; break; }
      case 'T': { const q = lastQ ? [2 * x - lastQ[0], 2 * y - lastQ[1]] : [x, y]; const p = [ox + n(), oy + n()]; out.push({ c: 'C', pts: quadToCubic([x, y], q, p) }); x = p[0]; y = p[1]; lastQ = q; lastC = null; break; }
      case 'A': {
        const rx = n(), ry = n(), rot = n(), large = n(), sweep = n(), ex = ox + n(), ey = oy + n();
        for (const seg of arcToCubics(x, y, rx, ry, rot, large, sweep, ex, ey)) out.push({ c: 'C', pts: seg });
        x = ex; y = ey; lastC = lastQ = null; break;
      }
      default: i++;
    }
    if (ARG_COUNT[C] === undefined) i++;
  }
  return out;
}
function quadToCubic(p0, q, p) {
  return [[p0[0] + (2 / 3) * (q[0] - p0[0]), p0[1] + (2 / 3) * (q[1] - p0[1])], [p[0] + (2 / 3) * (q[0] - p[0]), p[1] + (2 / 3) * (q[1] - p[1])], [p[0], p[1]]];
}
/** SVG arc (endpoint form) → cubic Bézier segments [[c1, c2, p] …]. */
export function arcToCubics(x1, y1, rx, ry, phiDeg, large, sweep, x2, y2) {
  if ((Math.abs(x1 - x2) < EPS && Math.abs(y1 - y2) < EPS)) return [];
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (rx < EPS || ry < EPS) return [[[x1, y1], [x2, y2], [x2, y2]]];
  const phi = (phiDeg * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
  let lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { lam = Math.sqrt(lam); rx *= lam; ry *= lam; }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let k = Math.sqrt(Math.max(0, num / den));
  if (!!large === !!sweep) k = -k;
  const cxp = (k * rx * y1p) / ry, cyp = (-k * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const segs = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
  const step = dt / segs;
  const out = [];
  const pt = (t) => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
  const dpt = (t) => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
  const alpha = (4 / 3) * Math.tan(step / 4);
  for (let s = 0; s < segs; s++) {
    const a = t1 + s * step, b = a + step;
    const p0 = pt(a), p3 = pt(b), d0 = dpt(a), d3 = dpt(b);
    out.push([[p0[0] + alpha * d0[0], p0[1] + alpha * d0[1]], [p3[0] - alpha * d3[0], p3[1] - alpha * d3[1]], s === segs - 1 ? [x2, y2] : p3]);
  }
  return out;
}

const f = (v, d = 2) => { const r = Math.round(v * 10 ** d) / 10 ** d; return Object.is(r, -0) ? '0' : String(r); };
/** Commands → path data (absolute M / L / C / Z). */
export function serializePath(cmds, decimals = 2) {
  return cmds.map((c) => (c.c === 'Z' ? 'Z' : `${c.c}${c.pts.map((p) => `${f(p[0], decimals)},${f(p[1], decimals)}`).join(' ')}`)).join(' ');
}
export function mapCmds(cmds, fn) { return cmds.map((c) => ({ c: c.c, pts: c.pts.map((p) => fn(p[0], p[1])) })); }

/** Split commands into subpaths: [{ cmds, closed }] (each starts with M). */
export function splitSubpaths(cmds) {
  const out = [];
  let cur = null;
  for (const c of cmds) {
    if (c.c === 'M') { cur = { cmds: [c], closed: false }; out.push(cur); continue; }
    if (!cur) { cur = { cmds: [{ c: 'M', pts: [[0, 0]] }], closed: false }; out.push(cur); }
    if (c.c === 'Z') { cur.closed = true; cur.cmds.push(c); const start = cur.cmds[0].pts[0]; cur = { cmds: [{ c: 'M', pts: [[start[0], start[1]]] }], closed: false, implicit: true }; out.push(cur); continue; }
    cur.cmds.push(c);
  }
  return out.filter((s) => s.cmds.some((c) => c.c === 'L' || c.c === 'C'));
}

/** Flatten to polygons: [{ pts: [[x,y]…], closed }]. seg: approximate segment length. */
export function flattenCmds(cmds, seg = 3) {
  const rings = [];
  for (const sp of splitSubpaths(cmds)) {
    const pts = [];
    let cur = sp.cmds[0].pts[0];
    pts.push([cur[0], cur[1]]);
    for (const c of sp.cmds.slice(1)) {
      if (c.c === 'L') { cur = c.pts[0]; pts.push([cur[0], cur[1]]); }
      else if (c.c === 'C') {
        const [p1, p2, p3] = c.pts;
        const len = Math.hypot(p1[0] - cur[0], p1[1] - cur[1]) + Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) + Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
        const n = Math.max(2, Math.min(96, Math.ceil(len / seg)));
        for (let k = 1; k <= n; k++) {
          const t = k / n, mt = 1 - t;
          pts.push([mt * mt * mt * cur[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t * t * t * p3[0], mt * mt * mt * cur[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t * t * t * p3[1]]);
        }
        cur = p3;
      }
    }
    // drop consecutive duplicates
    const clean = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 1e-7);
    if (clean.length > 1 && Math.hypot(clean[0][0] - clean.at(-1)[0], clean[0][1] - clean.at(-1)[1]) < 1e-7) clean.pop();
    if (clean.length >= 2) rings.push({ pts: clean, closed: sp.closed });
  }
  return rings;
}

export function ringArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1]);
  return a / 2;
}
export function boundsOfRings(rings) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) for (const [x, y] of r.pts || r) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 0, h: 0 };
}

/** Winding number of a point against rings. */
function winding(rings, px, py) {
  let wn = 0;
  for (const r of rings) {
    const p = r.pts || r;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [xj, yj] = p[j], [xi, yi] = p[i];
      if (yj <= py) { if (yi > py && (xi - xj) * (py - yj) - (px - xj) * (yi - yj) > 0) wn++; }
      else if (yi <= py && (xi - xj) * (py - yj) - (px - xj) * (yi - yj) < 0) wn--;
    }
  }
  return wn;
}
function crossings(rings, px, py) {
  let c = 0;
  for (const r of rings) {
    const p = r.pts || r;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [xj, yj] = p[j], [xi, yi] = p[i];
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c++;
    }
  }
  return c;
}
/** Is the point inside the shape ({ rings, rule: 'nonzero'|'evenodd' })? */
export function insideShape(shape, x, y) {
  return shape.rule === 'evenodd' ? crossings(shape.rings, x, y) % 2 === 1 : winding(shape.rings, x, y) !== 0;
}

// ── the arrangement ──
function segIntersect(a, b, c, d) {
  // returns [[t, u] …] params on ab and cd where they meet (1 point, or 2 for collinear overlap)
  const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  const qp = [c[0] - a[0], c[1] - a[1]];
  const lr = Math.hypot(r[0], r[1]), ls = Math.hypot(s[0], s[1]);
  if (lr < EPS || ls < EPS) return [];
  if (Math.abs(den) < 1e-12 * lr * ls) {
    // parallel: collinear?
    if (Math.abs(qp[0] * r[1] - qp[1] * r[0]) > 1e-9 * lr * Math.max(1, Math.hypot(qp[0], qp[1]))) return [];
    const rr = r[0] * r[0] + r[1] * r[1];
    const t0 = (qp[0] * r[0] + qp[1] * r[1]) / rr, t1 = t0 + (s[0] * r[0] + s[1] * r[1]) / rr;
    const lo = Math.max(0, Math.min(t0, t1)), hi = Math.min(1, Math.max(t0, t1));
    if (lo > hi + 1e-12) return [];
    const toU = (t) => { const px = a[0] + t * r[0] - c[0], py = a[1] + t * r[1] - c[1]; return (px * s[0] + py * s[1]) / (ls * ls); };
    return [[lo, toU(lo)], [hi, toU(hi)]];
  }
  const t = (qp[0] * s[1] - qp[1] * s[0]) / den, u = (qp[0] * r[1] - qp[1] * r[0]) / den;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return [];
  return [[Math.min(1, Math.max(0, t)), Math.min(1, Math.max(0, u))]];
}

function buildPieces(shapes) {
  const edges = [];
  shapes.forEach((sh, si) => {
    for (const r of sh.rings) {
      const p = r.pts || r;
      for (let i = 0; i < p.length; i++) {
        const a = p[i], b = p[(i + 1) % p.length];
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-7) continue;
        edges.push({ a, b, si, ts: [0, 1], box: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])] });
      }
    }
  });
  // split at crossings (bounding-box pre-check; sorted by x for a sweep)
  const order = edges.map((e, i) => i).sort((i, j) => edges[i].box[0] - edges[j].box[0]);
  for (let oi = 0; oi < order.length; oi++) {
    const e1 = edges[order[oi]];
    for (let oj = oi + 1; oj < order.length; oj++) {
      const e2 = edges[order[oj]];
      if (e2.box[0] > e1.box[2] + 1e-7) break;
      if (e2.box[1] > e1.box[3] + 1e-7 || e2.box[3] < e1.box[1] - 1e-7) continue;
      for (const [t, u] of segIntersect(e1.a, e1.b, e2.a, e2.b)) { e1.ts.push(t); e2.ts.push(u); }
    }
  }
  // pieces with snapped end points
  const keyOf = (p) => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)}`;
  const vertex = new Map();
  const V = (p) => { const k = keyOf(p); let v = vertex.get(k); if (!v) { v = { k, x: p[0], y: p[1] }; vertex.set(k, v); } return v; };
  const seen = new Map();
  for (const e of edges) {
    const ts = [...new Set(e.ts.map((t) => Math.round(t * 1e9) / 1e9))].sort((x, y) => x - y);
    let prev = V(e.a);
    for (let i = 1; i < ts.length; i++) {
      const t = ts[i];
      const p = i === ts.length - 1 ? e.b : [e.a[0] + t * (e.b[0] - e.a[0]), e.a[1] + t * (e.b[1] - e.a[1])];
      const v = V(p);
      if (v !== prev) {
        const k = prev.k < v.k ? `${prev.k}|${v.k}` : `${v.k}|${prev.k}`;
        if (!seen.has(k)) seen.set(k, { a: prev, b: v });
      }
      prev = v;
    }
  }
  return [...seen.values()];
}

function classify(pieces, shapes) {
  const big = Math.max(1, ...pieces.map((p) => Math.abs(p.a.x) + Math.abs(p.a.y)));
  for (const p of pieces) {
    const dx = p.b.x - p.a.x, dy = p.b.y - p.a.y, len = Math.hypot(dx, dy);
    const mx = (p.a.x + p.b.x) / 2, my = (p.a.y + p.b.y) / 2;
    const d = Math.min(len * 0.25, Math.max(1e-4, big * 1e-7));
    const nx = (-dy / len) * d, ny = (dx / len) * d;   // math-left of a→b
    let L = 0, R = 0;
    shapes.forEach((s, i) => { if (insideShape(s, mx + nx, my + ny)) L |= 1 << i; if (insideShape(s, mx - nx, my - ny)) R |= 1 << i; });
    p.L = L; p.R = R;
  }
}

function chain(directed) {
  // directed: [{ a, b }] with the region on the left; returns rings of points
  const out = new Map();
  for (const e of directed) { if (!out.has(e.a.k)) out.set(e.a.k, []); out.get(e.a.k).push(e); }
  const used = new Set();
  const rings = [];
  for (const start of directed) {
    if (used.has(start)) continue;
    const ring = [];
    let e = start;
    for (let guard = 0; guard < directed.length + 5 && e && !used.has(e); guard++) {
      used.add(e);
      ring.push([e.a.x, e.a.y]);
      const din = Math.atan2(e.b.y - e.a.y, e.b.x - e.a.x);
      const cands = (out.get(e.b.k) || []).filter((x) => !used.has(x));
      if (!cands.length) { e = null; break; }
      let best = null, bestTurn = -Infinity;
      for (const c of cands) {
        let turn = Math.atan2(c.b.y - c.a.y, c.b.x - c.a.x) - din;
        while (turn <= -Math.PI) turn += 2 * Math.PI;
        while (turn > Math.PI) turn -= 2 * Math.PI;
        if (turn > Math.PI - 1e-9) turn = -Math.PI;   // a U-turn is the last choice
        if (turn > bestTurn) { bestTurn = turn; best = c; }
      }
      e = best;
    }
    if (ring.length >= 3) rings.push(simplifyRing(ring));
  }
  return rings.filter((r) => r.length >= 3 && Math.abs(ringArea(r)) > 1e-6);
}
function simplifyRing(r) {
  // drop collinear middle points
  const out = [];
  for (let i = 0; i < r.length; i++) {
    const p = r[(i - 1 + r.length) % r.length], c = r[i], n = r[(i + 1) % r.length];
    const cross = (c[0] - p[0]) * (n[1] - c[1]) - (c[1] - p[1]) * (n[0] - c[0]);
    const scale = Math.hypot(c[0] - p[0], c[1] - p[1]) * Math.hypot(n[0] - c[0], n[1] - c[1]);
    if (Math.abs(cross) > 1e-9 * Math.max(scale, 1e-12) || scale < 1e-12) out.push(c);
  }
  return out.length >= 3 ? out : r;
}

function extract(pieces, inside) {
  const directed = [];
  for (const p of pieces) {
    const l = inside(p.L), r = inside(p.R);
    if (l === r) continue;
    directed.push(l ? { a: p.a, b: p.b } : { a: p.b, b: p.a });
  }
  return chain(directed);
}

/**
 * Boolean of shapes. shapes: [{ rings: [[[x,y]…]…] | [{pts}], rule }]; op: 'union' | 'combine'
 * (xor) | 'intersect' | 'subtract' (first minus the rest). Returns rings [[x,y]…] — outer
 * rings counter-clockwise (math orientation), holes clockwise.
 */
export function booleanOp(shapes, op) {
  if (!shapes.length) return [];
  if (shapes.length > 30) throw new Error('too many shapes');
  const pieces = buildPieces(shapes);
  classify(pieces, shapes);
  const all = (1 << shapes.length) - 1;
  const pred = {
    union: (m) => m !== 0,
    combine: (m) => { let c = 0; for (let x = m; x; x &= x - 1) c++; return c % 2 === 1; },
    intersect: (m) => m === all,
    subtract: (m) => (m & 1) === 1 && (m & ~1) === 0,
  }[op];
  if (!pred) throw new Error(`unknown operation ${op}`);
  return extract(pieces, pred);
}

/** Fragment: every face of the arrangement as its own shape: [[ring…] …] (outer + its holes). */
export function fragment(shapes) {
  const pieces = buildPieces(shapes);
  classify(pieces, shapes);
  const masks = new Set();
  for (const p of pieces) { if (p.L) masks.add(p.L); if (p.R) masks.add(p.R); }
  const out = [];
  for (const m of masks) out.push(...components(extract(pieces, (x) => x === m)));
  return out;
}

/** Group rings into components: each outer ring with the holes inside it. */
export function components(rings) {
  const outers = rings.filter((r) => ringArea(r) > 0).map((r) => ({ outer: r, holes: [], area: ringArea(r) })).sort((a, b) => a.area - b.area);
  const holes = rings.filter((r) => ringArea(r) <= 0);
  for (const h of holes) {
    const p = h[0];
    const host = outers.find((o) => winding([o.outer], ...interiorProbe(h, p)) !== 0) || outers.find((o) => winding([o.outer], p[0], p[1]) !== 0);
    if (host) host.holes.push(h);
  }
  return outers.map((o) => [o.outer, ...o.holes]);
}
function interiorProbe(ring, p) {
  // a point just beside the hole's first edge, on the side of its host (right of a CW ring)
  const q = ring[1];
  const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy) || 1;
  return [(p[0] + q[0]) / 2 + (dy / len) * 1e-4, (p[1] + q[1]) / 2 - (dx / len) * 1e-4];
}

/** Rings → path data in a 0..1000 box over their bounds: { d, box }. */
export function ringsToBoxPath(rings, box = boundsOfRings(rings.map((r) => ({ pts: r })))) {
  const sx = box.w > 0 ? 1000 / box.w : 1, sy = box.h > 0 ? 1000 / box.h : 1;
  const d = rings.map((r) => `M${r.map((p) => `${f((p[0] - box.x) * sx)},${f((p[1] - box.y) * sy)}`).join(' L')} Z`).join(' ');
  return { d, box };
}

// ── Edit Points: path ⇄ nodes ──
/** Path commands (local px) → node lists: [{ closed, nodes: [{ x, y, in, out, type }] }]. */
export function cmdsToNodes(cmds) {
  const out = [];
  for (const sp of splitSubpaths(cmds)) {
    const nodes = [];
    for (const c of sp.cmds) {
      if (c.c === 'M') nodes.push({ x: c.pts[0][0], y: c.pts[0][1], in: null, out: null });
      else if (c.c === 'L') nodes.push({ x: c.pts[0][0], y: c.pts[0][1], in: null, out: null });
      else if (c.c === 'C') { const prev = nodes.at(-1); if (prev) prev.out = [...c.pts[0]]; nodes.push({ x: c.pts[2][0], y: c.pts[2][1], in: [...c.pts[1]], out: null }); }
    }
    if (sp.closed && nodes.length > 1) {
      const a = nodes[0], b = nodes.at(-1);
      if (Math.hypot(a.x - b.x, a.y - b.y) < 0.01) { a.in = b.in; nodes.pop(); }
    }
    for (const n of nodes) n.type = nodeType(n);
    if (nodes.length) out.push({ closed: sp.closed, nodes });
  }
  return out;
}
function nodeType(n) {
  if (!n.in || !n.out) return 'corner';
  const a = [n.in[0] - n.x, n.in[1] - n.y], b = [n.out[0] - n.x, n.out[1] - n.y];
  const la = Math.hypot(...a), lb = Math.hypot(...b);
  if (la < 1e-6 || lb < 1e-6) return 'corner';
  const cross = (a[0] * b[1] - a[1] * b[0]) / (la * lb), dot = (a[0] * b[0] + a[1] * b[1]) / (la * lb);
  if (Math.abs(cross) < 0.02 && dot < 0) return Math.abs(la - lb) / Math.max(la, lb) < 0.05 ? 'smooth' : 'straight';
  return 'corner';
}
export function nodesToCmds(subs) {
  const cmds = [];
  const seg = (a, b) => (a.out || b.in ? { c: 'C', pts: [a.out ? [...a.out] : [a.x, a.y], b.in ? [...b.in] : [b.x, b.y], [b.x, b.y]] } : { c: 'L', pts: [[b.x, b.y]] });
  for (const sp of subs) {
    if (!sp.nodes.length) continue;
    cmds.push({ c: 'M', pts: [[sp.nodes[0].x, sp.nodes[0].y]] });
    for (let i = 1; i < sp.nodes.length; i++) cmds.push(seg(sp.nodes[i - 1], sp.nodes[i]));
    if (sp.closed && sp.nodes.length > 1) { cmds.push(seg(sp.nodes.at(-1), sp.nodes[0])); cmds.push({ c: 'Z', pts: [] }); }
  }
  return cmds;
}
/** Split segment i→i+1 of a sub-path at parameter u (de Casteljau); returns the new node index. */
export function splitSegment(sp, i, u) {
  const n = sp.nodes.length;
  const a = sp.nodes[i], b = sp.nodes[(i + 1) % n];
  const p0 = [a.x, a.y], p1 = a.out || p0, p3 = [b.x, b.y], p2 = b.in || p3;
  const L = (p, q) => [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u];
  const curve = !!(a.out || b.in);
  let node;
  if (curve) {
    const q0 = L(p0, p1), q1 = L(p1, p2), q2 = L(p2, p3), r0 = L(q0, q1), r1 = L(q1, q2), s = L(r0, r1);
    a.out = q0; b.in = q2;
    node = { x: s[0], y: s[1], in: r0, out: r1, type: 'smooth' };
  } else { const s = L(p0, p3); node = { x: s[0], y: s[1], in: null, out: null, type: 'corner' }; }
  sp.nodes.splice(i + 1, 0, node);
  return i + 1;
}
export function setNodeType(n, type, sp, idx) {
  n.type = type;
  if (type === 'corner') return;
  // give a smooth / straight point handles along the neighbours' direction
  const prev = sp.nodes[(idx - 1 + sp.nodes.length) % sp.nodes.length], next = sp.nodes[(idx + 1) % sp.nodes.length];
  let dx = next.x - prev.x, dy = next.y - prev.y;
  if (n.in && n.out) { dx = n.out[0] - n.in[0]; dy = n.out[1] - n.in[1]; }
  const len = Math.hypot(dx, dy) || 1;
  const la = n.in ? Math.hypot(n.in[0] - n.x, n.in[1] - n.y) : Math.hypot(prev.x - n.x, prev.y - n.y) / 3;
  const lb = n.out ? Math.hypot(n.out[0] - n.x, n.out[1] - n.y) : Math.hypot(next.x - n.x, next.y - n.y) / 3;
  const ka = type === 'smooth' ? (la + lb) / 2 : la, kb = type === 'smooth' ? (la + lb) / 2 : lb;
  n.in = [n.x - (dx / len) * ka, n.y - (dy / len) * ka];
  n.out = [n.x + (dx / len) * kb, n.y + (dy / len) * kb];
}
