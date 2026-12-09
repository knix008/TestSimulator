// Boolean operations on outlines (union, subtract, intersect, exclude), stroke outlining and
// flattening. Curves are cut into short straight pieces, every edge is split where it meets another,
// and an edge is kept when the result is filled on exactly one side of it; the kept edges are then
// chained into rings. Simple and robust for the sizes of shapes people draw.
import { flattenPath, nodeMatrix, pointInPolygons, ringArea, ringsToPath, shapePath, transformPath, simplify } from './geometry.js';

const EPS = 1e-7;
const cache = new Map();

/** The outline of a layer in its parent's coordinates, as rings (null when it has no area). */
export function operandRings(node, tolerance = 0.35) {
  if (node.visible === false) return [];
  const m = nodeMatrix(node);
  if (node.type === 'BOOLEAN') {
    const path = booleanPath(node, tolerance);
    return path ? flattenPath(transformPath(path, m), tolerance).map(closeRing) : [];
  }
  if (node.type === 'GROUP' || (node.children?.length && !shapePath(node))) {
    const rings = [];
    for (const c of node.children ?? []) for (const r of operandRings(c, tolerance)) rings.push(r.map((p) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] })));
    return rings;
  }
  const path = shapePath(node);
  if (!path) return [];
  return flattenPath(transformPath(path, m), tolerance).filter((r) => r.length > 2).map(closeRing);
}
const closeRing = (r) => r.map((p) => ({ x: p.x, y: p.y }));

/** The result of a BOOLEAN layer as a path in its own coordinates. */
export function booleanPath(node, tolerance = 0.35) {
  const kids = (node.children ?? []).filter((c) => c.visible !== false);
  if (!kids.length) return null;
  const key = JSON.stringify([node.booleanOperation, tolerance, kids.map(geomKey)]);
  if (cache.has(key)) return cache.get(key);
  const operands = kids.map((c) => operandRings(c, tolerance));
  const rings = booleanRings(node.booleanOperation ?? 'union', operands);
  const path = ringsToPath(rings);
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  cache.set(key, path);
  return path;
}

const geomKey = (n) => [n.type, n.x, n.y, n.width, n.height, n.rotation, n.flipX, n.flipY, n.cornerRadius, n.cornerRadii, n.arc, n.pointCount, n.innerRadius, n.path, n.booleanOperation, n.visible, (n.children ?? []).map(geomKey)];

const inside = (op, flags) => {
  switch (op) {
    case 'intersect': return flags.every(Boolean);
    case 'subtract': return flags[0] && !flags.slice(1).some(Boolean);
    case 'exclude': return flags.filter(Boolean).length % 2 === 1;
    default: return flags.some(Boolean);
  }
};

/**
 * Combines operands, each a list of rings (filled non-zero), into the rings of the result.
 * Outer rings come out clockwise (y down), holes anticlockwise, so non-zero filling is correct.
 */
export function booleanRings(op, operands) {
  const edges = [];
  operands.forEach((rings, k) => {
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]; const b = ring[(i + 1) % ring.length];
        if (Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS) continue;
        edges.push({ a, b, k, cuts: [] });
      }
    }
  });
  if (!edges.length) return [];
  splitEdges(edges);
  const scale = Math.max(1, ...edges.map((e) => Math.max(Math.abs(e.a.x), Math.abs(e.a.y))));
  const off = 1e-4 * scale;
  const kept = new Map();
  for (const e of edges) {
    const pts = [e.a, ...e.cuts.sort((p, q) => p.t - q.t).map((c) => c.p), e.b];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]; const b = pts[i + 1];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 1e-6) continue;
      const mx = (a.x + b.x) / 2; const my = (a.y + b.y) / 2;
      // Left and right of the edge (y down: left normal of (dx,dy) is (dy,-dx)).
      const nx = (b.y - a.y) / len * off; const ny = -(b.x - a.x) / len * off;
      const left = { x: mx + nx, y: my + ny };
      const right = { x: mx - nx, y: my - ny };
      const inL = inside(op, operands.map((rings) => pointInPolygons(rings, left)));
      const inR = inside(op, operands.map((rings) => pointInPolygons(rings, right)));
      if (inL === inR) continue;
      // Keep the filled side on the right (clockwise with y down).
      const [s, t] = inR ? [a, b] : [b, a];
      const key = `${pk(s)}>${pk(t)}`;
      if (!kept.has(key)) kept.set(key, { a: s, b: t });
    }
  }
  return chain([...kept.values()]);
}

const pk = (p) => `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)}`;

/** Splits every edge where it crosses or touches another (collinear overlaps included). */
function splitEdges(edges) {
  // Sort by x extent so only overlapping edges are compared.
  const order = edges.map((e, i) => ({ i, min: Math.min(e.a.x, e.b.x), max: Math.max(e.a.x, e.b.x) })).sort((p, q) => p.min - q.min);
  for (let x = 0; x < order.length; x++) {
    const ex = edges[order[x].i];
    for (let y = x + 1; y < order.length && order[y].min <= order[x].max + 1e-9; y++) {
      const ey = edges[order[y].i];
      if (Math.min(ex.a.y, ex.b.y) > Math.max(ey.a.y, ey.b.y) + 1e-9 || Math.min(ey.a.y, ey.b.y) > Math.max(ex.a.y, ex.b.y) + 1e-9) continue;
      intersect(ex, ey);
    }
  }
}

function intersect(e, f) {
  const r = { x: e.b.x - e.a.x, y: e.b.y - e.a.y };
  const s = { x: f.b.x - f.a.x, y: f.b.y - f.a.y };
  const denom = r.x * s.y - r.y * s.x;
  const qp = { x: f.a.x - e.a.x, y: f.a.y - e.a.y };
  const lr = Math.hypot(r.x, r.y); const ls = Math.hypot(s.x, s.y);
  if (Math.abs(denom) < 1e-9 * lr * ls) {
    // Parallel: collinear overlap puts each edge's ends on the other.
    if (Math.abs(qp.x * r.y - qp.y * r.x) > 1e-6 * lr) return;
    addOnEdge(e, f.a); addOnEdge(e, f.b); addOnEdge(f, e.a); addOnEdge(f, e.b);
    return;
  }
  const t = (qp.x * s.y - qp.y * s.x) / denom;
  const u = (qp.x * r.y - qp.y * r.x) / denom;
  const tol = 1e-9;
  if (t < -tol || t > 1 + tol || u < -tol || u > 1 + tol) return;
  const p = { x: e.a.x + t * r.x, y: e.a.y + t * r.y };
  if (t > tol && t < 1 - tol) e.cuts.push({ t, p });
  if (u > tol && u < 1 - tol) f.cuts.push({ t: u, p });
}

function addOnEdge(e, p) {
  const dx = e.b.x - e.a.x; const dy = e.b.y - e.a.y;
  const len2 = dx * dx + dy * dy;
  if (!len2) return;
  const t = ((p.x - e.a.x) * dx + (p.y - e.a.y) * dy) / len2;
  if (t > 1e-9 && t < 1 - 1e-9) e.cuts.push({ t, p: { x: p.x, y: p.y } });
}

/** Joins directed edges end to start into closed rings. */
function chain(edges) {
  const from = new Map();
  for (const e of edges) {
    const k = pk(e.a);
    if (!from.has(k)) from.set(k, []);
    from.get(k).push(e);
  }
  const used = new Set();
  const rings = [];
  for (const start of edges) {
    if (used.has(start)) continue;
    const ring = [];
    let e = start;
    let guard = 0;
    while (e && !used.has(e) && guard++ < edges.length + 2) {
      used.add(e);
      ring.push(e.a);
      const options = (from.get(pk(e.b)) ?? []).filter((x) => !used.has(x));
      if (!options.length) break;
      // At a vertex shared by several rings, turn as sharply right as possible to keep rings simple.
      const inAngle = Math.atan2(e.b.y - e.a.y, e.b.x - e.a.x);
      options.sort((p, q) => turn(inAngle, p) - turn(inAngle, q));
      e = options[0];
    }
    if (ring.length > 2) {
      const cleaned = dropCollinear(ring);
      if (cleaned.length > 2 && Math.abs(ringArea(cleaned)) > 1e-6) rings.push(cleaned);
    }
  }
  return rings;
}

const turn = (inAngle, e) => {
  let d = Math.atan2(e.b.y - e.a.y, e.b.x - e.a.x) - inAngle;
  while (d <= -Math.PI) d += Math.PI * 2;
  while (d > Math.PI) d -= Math.PI * 2;
  return d; // y down: positive is a right turn… prefer the smallest, most left turn keeps outer rings tight
};

function dropCollinear(ring) {
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[(i - 1 + ring.length) % ring.length]; const c = ring[i]; const q = ring[(i + 1) % ring.length];
    const cross = (c.x - p.x) * (q.y - c.y) - (c.y - p.y) * (q.x - c.x);
    if (Math.abs(cross) > 1e-9 * Math.max(1, Math.hypot(q.x - p.x, q.y - p.y))) out.push(c);
  }
  return out;
}

/** Flattens a layer (any shape, boolean or group) to one vector path in its parent's coordinates. */
export function flattenToPath(node, tolerance = 0.35) {
  const rings = operandRings(node, tolerance);
  return ringsToPath(booleanRings('union', [rings]).map((r) => simplify([...r, r[0]], 0.05).slice(0, -1)));
}

/**
 * The outline of a layer's stroke as a filled path in the layer's own coordinates (Outline stroke):
 * each straight piece becomes a quad, joins and caps round or square, all united.
 */
export function outlineStroke(node, tolerance = 0.35) {
  const path = shapePath(node);
  if (!path) return null;
  const w = node.strokeWeight ?? 1;
  const align = node.strokeAlign ?? 'inside';
  const polys = flattenPath(path, tolerance);
  const shapes = [];
  const half = w / 2;
  const roundJoin = node.strokeJoin === 'round' || node.strokeCap === 'round';
  for (const poly of polys) {
    const closed = poly.closed;
    const count = closed ? poly.length : poly.length - 1;
    for (let i = 0; i < count; i++) {
      const a = poly[i]; const b = poly[(i + 1) % poly.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 1e-9) continue;
      const nx = (-(b.y - a.y) / len) * half; const ny = ((b.x - a.x) / len) * half;
      shapes.push([{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }]);
    }
    for (let i = 0; i < poly.length; i++) {
      const end = !closed && (i === 0 || i === poly.length - 1);
      if (end && node.strokeCap !== 'round' && node.strokeCap !== 'square') continue;
      if (!end && !roundJoin) {
        // Mitre/bevel joins: fill the wedge between the two quads.
        const p = poly[(i - 1 + poly.length) % poly.length]; const c = poly[i]; const q = poly[(i + 1) % poly.length];
        if (!closed && (i === 0 || i === poly.length - 1)) continue;
        shapes.push(joinWedge(p, c, q, half, node.strokeJoin === 'bevel'));
        continue;
      }
      if (end && node.strokeCap === 'square') {
        const c = poly[i]; const o = poly[i === 0 ? 1 : i - 1];
        const len = Math.hypot(c.x - o.x, c.y - o.y) || 1;
        const dx = ((c.x - o.x) / len) * half; const dy = ((c.y - o.y) / len) * half;
        shapes.push([{ x: c.x - dy, y: c.y + dx }, { x: c.x - dy + dx, y: c.y + dx + dy }, { x: c.x + dy + dx, y: c.y - dx + dy }, { x: c.x + dy, y: c.y - dx }]);
        continue;
      }
      shapes.push(circleRing(poly[i], half));
    }
  }
  const strokeRings = booleanRings('union', shapes.map((s) => [orient(s)]));
  const closedRings = polys.filter((p) => p.closed);
  let rings = strokeRings;
  if (closedRings.length && align === 'inside') rings = booleanRings('intersect', [strokeRings, closedRings]);
  else if (closedRings.length && align === 'outside') rings = booleanRings('subtract', [strokeRings, closedRings]);
  return ringsToPath(rings);
}

function joinWedge(p, c, q, half, bevel) {
  const n1 = normal(p, c, half); const n2 = normal(c, q, half);
  const side = (c.x - p.x) * (q.y - c.y) - (c.y - p.y) * (q.x - c.x) > 0 ? -1 : 1;
  const a = { x: c.x + n1.x * side, y: c.y + n1.y * side };
  const b = { x: c.x + n2.x * side, y: c.y + n2.y * side };
  if (bevel) return [c, a, b];
  // Mitre point, limited to 4× the half width like the drawn stroke.
  const d1 = { x: c.x - p.x, y: c.y - p.y }; const d2 = { x: q.x - c.x, y: q.y - c.y };
  const den = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(den) < 1e-9) return [c, a, b];
  const t = ((b.x - a.x) * d2.y - (b.y - a.y) * d2.x) / den;
  const m = { x: a.x + d1.x * t, y: a.y + d1.y * t };
  if (Math.hypot(m.x - c.x, m.y - c.y) > half * 4) return [c, a, b];
  return [c, a, m, b];
}

const normal = (a, b, half) => { const len = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (-(b.y - a.y) / len) * half, y: ((b.x - a.x) / len) * half }; };

function circleRing(c, r, steps = 24) {
  const pts = [];
  for (let i = 0; i < steps; i++) { const a = (i / steps) * Math.PI * 2; pts.push({ x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r }); }
  return pts;
}

/** Makes a ring clockwise (y down) so its non-zero fill is positive. */
const orient = (ring) => (ringArea(ring) < 0 ? [...ring].reverse() : ring);

