// Least stretch: a flat layout in which triangles are neither stretched nor squashed nor turned over. Every triangle is measured by how far the two stretches
// s of its map are from 1 (s² + 1/s² for each). Each round finds the rotation nearest every triangle's map, weighs how much a step away from it costs, solves
// for all points at once and goes as far that way as makes things better. (Scalable locally injective mappings, Rabinovich and others, 2017.)
import { settle } from './flatten.js';

/** A triangle's own flat frame: the gradients of its three corners' hat functions and its area. */
function frames(triangles, points) {
  const grad = new Float64Array(triangles.length * 6);
  const area = new Float64Array(triangles.length);
  triangles.forEach(([a, b, c], t) => {
    const [p, q, r] = [points[a], points[b], points[c]];
    const [e, f] = [[q[0] - p[0], q[1] - p[1], q[2] - p[2]], [r[0] - p[0], r[1] - p[1], r[2] - p[2]]];
    const x1 = Math.hypot(...e);
    const x2 = x1 ? (e[0] * f[0] + e[1] * f[1] + e[2] * f[2]) / x1 : 0;
    const y2 = Math.sqrt(Math.max(0, f[0] ** 2 + f[1] ** 2 + f[2] ** 2 - x2 * x2));
    area[t] = (x1 * y2) / 2;
    if (!(x1 * y2 > 1e-14)) { area[t] = 0; return; }
    grad.set([-1 / x1, (x2 / x1 - 1) / y2, 1 / x1, -x2 / x1 / y2, 0, 1 / y2], t * 6);
  });
  return { grad, area };
}
/** Σ over the triangles of weight × (s² + 1/s²), and Infinity as soon as one is turned over when that is not allowed. */
function cost(triangles, { grad }, load, flat, strict) {
  let sum = 0;
  for (let t = 0; t < triangles.length; t++) {
    if (!load[t]) continue;
    const j = mapOf(triangles[t], grad, t, flat);
    const det = j[0] * j[3] - j[1] * j[2];
    if (strict && det <= 0) return Infinity;
    const size = j[0] ** 2 + j[1] ** 2 + j[2] ** 2 + j[3] ** 2;
    sum += load[t] * (size + size / (det * det));
  }
  return sum;
}
function mapOf(tri, grad, t, flat) {
  let [a, b, c, d] = [0, 0, 0, 0];
  for (let k = 0; k < 3; k++) { const [u, v] = flat[tri[k]]; const [x, y] = [grad[t * 6 + k * 2], grad[t * 6 + k * 2 + 1]]; a += u * x; b += u * y; c += v * x; d += v * y; }
  return [a, b, c, d];
}
/** The nearest rotation (never a mirror) to a 2 × 2 map and the weights that make the quadratic have the true cost's slope there. */
function nearest([a, b, c, d]) {
  const [e, f, g, h] = [(a + d) / 2, (a - d) / 2, (c + b) / 2, (c - b) / 2];
  const [q, r] = [Math.hypot(e, h), Math.hypot(f, g)];
  const [s1, s2] = [q + r, q - r];
  const turn = q ? [e / q, h / q] : [1, 0];
  const [a1, a2] = [Math.atan2(g, f), Math.atan2(h, e)];
  const way = (a1 + a2) / 2;
  const [x, y] = [Math.cos(way), Math.sin(way)];
  const heavy = (s) => (Math.abs(s - 1) < 1e-8 ? 1 : Math.sqrt(Math.max(0, (s - s ** -3) / (s - 1))));
  const [m1, m2] = [heavy(s1), heavy(s2)];
  return { turn, w: [m1 * x * x + m2 * y * y, (m1 - m2) * x * y, m1 * y * y + m2 * x * x] };
}
/** How far the points may go along `way` before the first triangle has no area left. */
function farthest(triangles, load, flat, way) {
  let most = Infinity;
  triangles.forEach(([i, j, k], t) => {
    if (!load[t]) return;
    const [p, q] = [[flat[j][0] - flat[i][0], flat[j][1] - flat[i][1]], [flat[k][0] - flat[i][0], flat[k][1] - flat[i][1]]];
    const [u, v] = [[way[j][0] - way[i][0], way[j][1] - way[i][1]], [way[k][0] - way[i][0], way[k][1] - way[i][1]]];
    const [A, B, C] = [u[0] * v[1] - u[1] * v[0], p[0] * v[1] - p[1] * v[0] + u[0] * q[1] - u[1] * q[0], p[0] * q[1] - p[1] * q[0]];
    const roots = [];
    if (Math.abs(A) < 1e-14) { if (B) roots.push(-C / B); } else { const D = B * B - 4 * A * C; if (D >= 0) { const s = Math.sqrt(D); roots.push((-B - s) / (2 * A), (-B + s) / (2 * A)); } }
    for (const x of roots) if (x > 0 && x < most) most = x;
  });
  return most;
}

/** The rim of a piece evenly round a circle half a unit wide and every other point at the weighted mean of its neighbours, the nearer the heavier: nothing is turned over. */
function roundStart(triangles, points) {
  const n = points.length;
  const open = new Map();
  for (const [a, b, c] of triangles) for (const [p, q] of [[a, b], [b, c], [c, a]]) { if (open.get(q)?.delete(p)) continue; if (!open.has(p)) open.set(p, new Set()); open.get(p).add(q); }
  const apart = (a, b) => [points[b][0] - points[a][0], points[b][1] - points[a][1], points[b][2] - points[a][2]];
  let [rim, long] = [[], -1];
  for (const [first, ways] of open) while (ways.size) {
    const ring = []; let length = 0; let at = first;
    for (;;) { const next = open.get(at)?.values().next().value; if (next === undefined) break; open.get(at).delete(next); ring.push(at); length += Math.hypot(...apart(at, next)); at = next; if (at === first) break; }
    if (length > long) { rim = ring; long = length; }
  }
  const held = new Map(rim.map((p, i) => [p, [0.5 * Math.cos((2 * Math.PI * i) / rim.length), 0.5 * Math.sin((2 * Math.PI * i) / rim.length)]]));
  const links = new Map();
  for (const tri of triangles) for (let k = 0; k < 3; k++) {
    if (held.has(tri[k])) continue;
    const ends = [tri[(k + 1) % 3], tri[(k + 2) % 3]];
    const [p, q] = ends.map((j) => apart(tri[k], j));
    const [lp, lq] = [Math.hypot(...p) || 1e-12, Math.hypot(...q) || 1e-12];
    const half = Math.tan(Math.acos(Math.max(-1, Math.min(1, (p[0] * q[0] + p[1] * q[1] + p[2] * q[2]) / (lp * lq)))) / 2);
    let own = links.get(tri[k]); if (!own) links.set(tri[k], own = new Map());
    own.set(ends[0], (own.get(ends[0]) ?? 0) + half / lp); own.set(ends[1], (own.get(ends[1]) ?? 0) + half / lq);
  }
  return meanPlaces(n, held, links);
}
/** Where every point that is not held rests when it is the weighted mean of its neighbours (a system that is not symmetric: stabilized biconjugate gradients). */
function meanPlaces(n, held, links) {
  const free = [...links.keys()];
  const index = new Map(free.map((p, i) => [p, i]));
  const m = free.length;
  const [start, col, val, right] = [new Int32Array(m + 1), [], [], [new Float64Array(m), new Float64Array(m)]];
  free.forEach((p, i) => {
    let sum = 0; for (const w of links.get(p).values()) sum += w;
    for (const [j, w] of links.get(p)) { const at = held.get(j); if (at) { right[0][i] += (w / sum) * at[0]; right[1][i] += (w / sum) * at[1]; } else if (index.has(j)) { col.push(index.get(j)); val.push(w / sum); } }
    start[i + 1] = col.length;
  });
  const times = (x, out) => { for (let i = 0; i < m; i++) { let s = x[i]; for (let k = start[i]; k < start[i + 1]; k++) s -= val[k] * x[col[k]]; out[i] = s; } };
  const dot = (a, b) => { let s = 0; for (let i = 0; i < m; i++) s += a[i] * b[i]; return s; };
  const solved = right.map((b) => {
    const x = new Float64Array(m); const r = b.slice(); const r0 = r.slice(); const [p, v, s, t] = Array.from({ length: 4 }, () => new Float64Array(m)); let [rho, alpha, omega] = [1, 1, 1]; const enough = dot(b, b) * 1e-28;
    for (let k = 0; k < m * 4 + 100 && dot(r, r) > enough; k++) {
      const next = dot(r0, r); if (!next) break; const beta = (next / rho) * (alpha / omega); rho = next;
      for (let i = 0; i < m; i++) p[i] = r[i] + beta * (p[i] - omega * v[i]);
      times(p, v); alpha = rho / dot(r0, v); for (let i = 0; i < m; i++) s[i] = r[i] - alpha * v[i];
      times(s, t); const tt = dot(t, t); omega = tt ? dot(t, s) / tt : 0; for (let i = 0; i < m; i++) { x[i] += alpha * p[i] + omega * s[i]; r[i] = s[i] - omega * t[i]; }
      if (!omega) break;
    }
    return x;
  });
  return Array.from({ length: n }, (_, p) => (held.has(p) ? [...held.get(p)] : index.has(p) ? [solved[0][index.get(p)], solved[1][index.get(p)]] : [0, 0]));
}
const area2 = (uv, [a, b, c]) => (uv[b][0] - uv[a][0]) * (uv[c][1] - uv[a][1]) - (uv[b][1] - uv[a][1]) * (uv[c][0] - uv[a][0]);

/**
 * A layout with little stretch, `iterations` rounds from a round start. part: { whole, points, held }; weigh(point): how much room a point's surface gets, 0 to 1:
 * its sides come out (1 + factor)^(2 × weight) as long. Held points stay where they are, two or more of them: the rounds start from `flat`, which goes through
 * them, and triangles that are turned over there are left so unless noFlip, which lays them all the right way up and brings the held points as near as that allows.
 * Gives [[u, v], …].
 */
export function leastStretch(flat, { whole, points, held }, { iterations = 10, noFlip = false, weigh = null, factor = 1 } = {}) {
  const n = points.length;
  const frame = frames(whole, points);
  const total = frame.area.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return flat;
  const load = frame.area;
  if (weigh) { const base = 1 + Math.max(0, factor); whole.forEach((tri, t) => { const g = base ** (1 - (2 * (weigh(tri[0]) + weigh(tri[1]) + weigh(tri[2]))) / 3); for (let k = 0; k < 6; k++) frame.grad[t * 6 + k] *= g; }); }
  const folded = (uv) => whole.some((tri, t) => load[t] && area2(uv, tri) <= 0);
  const pins = held?.size >= 2 ? held : null;
  if (!pins) return rounds(roundStart(whole, points), whole, frame, { iterations, strict: true });
  // The size the pins ask for is what counts as no stretch.
  const flatSize = whole.reduce((s, tri) => s + Math.abs(area2(flat, tri)) / 2, 0);
  const k = Math.sqrt(flatSize / total) || 1; for (let i = 0; i < frame.grad.length; i++) frame.grad[i] /= k;
  if (!folded(flat) || !noFlip) return rounds(flat, whole, frame, { iterations, strict: !folded(flat), pins });
  // Laid out without the pins, put over them as well as turning, moving and scaling can, then drawn to them.
  let now = fitted(roundStart(whole, points), pins);
  for (let pull = 1; pull <= 1e6; pull *= 10) now = rounds(now, whole, frame, { iterations: Math.max(3, iterations), strict: true, pins, pull: (pull * flatSize) / n });
  return now;
}
/** Points turned, scaled and moved so that those with a place lie as near it as they can. */
function fitted(uv, places) {
  const mean = (list) => [list.reduce((s, p) => s + p[0], 0) / list.length, list.reduce((s, p) => s + p[1], 0) / list.length];
  const [from, to] = [mean([...places.keys()].map((i) => uv[i])), mean([...places.values()])];
  let [a, b, d] = [0, 0, 0];
  for (const [i, [u, v]] of places) { const [x, y] = [uv[i][0] - from[0], uv[i][1] - from[1]]; const [p, q] = [u - to[0], v - to[1]]; a += x * p + y * q; b += x * q - y * p; d += x * x + y * y; }
  [a, b] = d ? [a / d, b / d] : [1, 0]; if (Math.hypot(a, b) < 1e-6) [a, b] = [1, 0];
  return uv.map(([u, v]) => { const [x, y] = [u - from[0], v - from[1]]; return [a * x - b * y + to[0], b * x + a * y + to[1]]; });
}
/** The rounds themselves. pins stay (or are drawn with `pull`); strict: nothing may turn over on the way. */
function rounds(from, whole, frame, { iterations, strict, pins = null, pull = 0 }) {
  const n = from.length;
  const load = frame.area;
  const fixed = pins && !pull ? pins : null;
  let now = fixed ? from.map((p, i) => [...(fixed.get(i) ?? p)]) : from;
  const index = new Int32Array(n);
  let free = 0;
  for (let i = 0; i < n; i++) index[i] = fixed?.has(i) ? -1 : free++;
  const value = (uv) => { let s = cost(whole, frame, load, uv, strict); if (pull) for (const [i, [u, v]] of pins) s += pull * ((uv[i][0] - u) ** 2 + (uv[i][1] - v) ** 2); return s; };
  let worth = value(now);
  const HOLD = 1e-4;
  for (let round = 0; round < iterations && free; round++) {
    const near = Array.from({ length: free * 2 }, () => new Map());
    const right = new Float64Array(free * 4);
    const put = (i, k, j, l, x) => { if (index[j] < 0) { right[(index[i] * 2 + k) * 2] -= x * now[j][l]; return; } const row = near[index[i] * 2 + k]; const col = index[j] * 2 + l; const was = row.get(col); if (was) was[0] += x; else row.set(col, [x, 0]); };
    whole.forEach((tri, t) => {
      if (!load[t]) return;
      const { turn, w } = nearest(mapOf(tri, frame.grad, t, now));
      const square = [w[0] * w[0] + w[1] * w[1], w[1] * (w[0] + w[2]), w[1] * w[1] + w[2] * w[2]];
      const goal = [square[0] * turn[0] + square[1] * turn[1], -square[0] * turn[1] + square[1] * turn[0], square[1] * turn[0] + square[2] * turn[1], -square[1] * turn[1] + square[2] * turn[0]];
      for (let a = 0; a < 3; a++) {
        const i = tri[a]; if (index[i] < 0) continue;
        const [x, y] = [frame.grad[t * 6 + a * 2], frame.grad[t * 6 + a * 2 + 1]];
        right[index[i] * 4] += load[t] * (goal[0] * x + goal[1] * y);
        right[index[i] * 4 + 2] += load[t] * (goal[2] * x + goal[3] * y);
        for (let b = 0; b < 3; b++) { const j = tri[b]; const g = load[t] * (x * frame.grad[t * 6 + b * 2] + y * frame.grad[t * 6 + b * 2 + 1]); put(i, 0, j, 0, g * square[0]); put(i, 0, j, 1, g * square[1]); put(i, 1, j, 0, g * square[1]); put(i, 1, j, 1, g * square[2]); }
      }
    });
    now.forEach((p, i) => { if (index[i] < 0) return; const at = pull ? pins.get(i) : null; for (let k = 0; k < 2; k++) { put(i, k, i, k, HOLD + (at ? pull : 0)); right[(index[i] * 2 + k) * 2] += HOLD * p[k] + (at ? pull * at[k] : 0); } });
    const x = settle(near, right, free * 2);
    const way = now.map((p, i) => (index[i] < 0 ? [0, 0] : [x[index[i] * 4] - p[0], x[index[i] * 4 + 2] - p[1]]));
    let step = strict ? Math.min(1, 0.8 * farthest(whole, load, now, way)) : 1;
    let moved = null;
    for (let tries = 0; tries < 12; tries++, step /= 2) {
      const next = now.map((p, i) => [p[0] + step * way[i][0], p[1] + step * way[i][1]]);
      const then = value(next);
      if (then < worth) { moved = next; worth = then; break; }
    }
    if (!moved) break;
    now = moved;
  }
  return now;
}
