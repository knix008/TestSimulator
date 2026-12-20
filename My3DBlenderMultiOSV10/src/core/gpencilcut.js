// Taking pieces out of strokes: what lies in a region or under a round eraser, and what lies between the crossings of lines.

import { mixPoints, pickPoints, strengthAt, walked } from './gpencilstroke.js';


/** Whether a place lies in a closed outline of [x, y]. */
export function inOutline(outline, x, y) {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [a, b] = [outline[i], outline[j]];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/**
 * A stroke with stretches of it taken out: [[from, to], …] in points and shares of the way to the next. Gives the strokes that are left;
 * a ring comes out as an open line that starts behind the first gap.
 */
export function cutSpans(stroke, spans) {
  const s = walked(stroke);
  const n = s.points.length;
  const end = s.cyclic ? n : n - 1;
  if (!spans.length) return [stroke];
  const flat = spans.flatMap(([a, b]) => (b - a >= end && s.cyclic ? [[0, end]] : s.cyclic && a < 0 ? [[a + end, end], [0, b]] : s.cyclic && b > end ? [[a, end], [0, b - end]] : [[Math.max(0, a), Math.min(end, b)]])).sort((a, b) => a[0] - b[0]);
  const gone = [];
  for (const [a, b] of flat) if (gone.length && a <= gone.at(-1)[1]) gone.at(-1)[1] = Math.max(b, gone.at(-1)[1]); else gone.push([a, b]);
  const kept = [];
  let at = 0;
  for (const [a, b] of gone) { if (a > at) kept.push([at, a]); at = b; }
  if (at < end) kept.push([at, end]);
  if (!s.cyclic) {
    // A point alone at an end is left when only what lies beyond it went.
    return kept.map(([a, b]) => piece(s, a, b, n));
  }
  if (!gone.length) return [stroke];
  if (kept.length && kept[0][0] === 0 && gone[0][0] > 0 && kept.at(-1)[1] === end && gone.at(-1)[1] < end) { const first = kept.shift(); if (kept.length) kept.at(-1)[1] = end + first[1]; else kept.push(first); }
  return kept.map(([a, b]) => { const t = piece(s, a, b, n); delete t.cyclic; return t; });
}
const tiny = 1e-6;
function piece(s, a, b, n) {
  const rows = [];
  const row = (t) => { const i = Math.floor(t + tiny); const part = Math.max(0, t - i); return [i % n, part ? (i + 1) % n : i % n, part]; };
  rows.push(row(a));
  for (let i = Math.floor(a + tiny) + 1; i < b - tiny; i++) rows.push([i % n, i % n, 0]);
  if (b - a > tiny) rows.push(row(b));
  return mixPoints(s, rows);
}

/** Stretches of points in a row that `on` holds; a ring's last and first hang together. */
function stretches(on, round) {
  const n = on.length;
  if (on.every(Boolean)) return [on.map((_, i) => i)];
  const from = round ? on.indexOf(false) : 0;
  const out = [];
  let now = null;
  for (let k = 0; k < n; k++) { const i = (from + k) % n; if (on[i]) { if (!now) out.push(now = []); now.push(i); } else now = null; }
  return round ? out.sort((a, b) => a[0] - b[0]) : out;
}
/** A stroke without the points `gone(i)` names. */
export function withoutPoints(s, gone) {
  const on = s.points.map((_, i) => !gone(i));
  if (on.every(Boolean)) return [s];
  return stretches(on, Boolean(s.cyclic)).map((r) => { const t = structuredClone(pickPoints(s, r)); delete t.cyclic; return t; });
}

const screen = (s, view) => s.points.map((p) => view.project(p));
/** Every stroke of a drawing without its points in a region: `inside(x, y)`, pixels from the top left. Returns null when none is there. */
export function eraseRegion(strokes, view, inside) {
  let hit = false;
  const out = strokes.map((s) => { const at = screen(s, view); const gone = at.map(([x, y, w]) => w > 0 && inside(x, y)); if (!gone.some(Boolean)) return [s]; hit = true; return withoutPoints(s, (i) => gone[i]); });
  return hit ? out : null;
}

/** Where pieces of a line cross the pieces of others: for every piece of `line`, the shares of its way, rising. */
function crossings(line, ring, all, own) {
  const n = line.length;
  const pieces = ring ? n : n - 1;
  const out = Array.from({ length: pieces }, () => []);
  for (let i = 0; i < pieces; i++) {
    const [a, b] = [line[i], line[(i + 1) % n]];
    const [x0, x1, y0, y1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1])];
    all.forEach((o, k) => {
      const m = o.at.length;
      for (let j = 0; j < (o.ring ? m : m - 1); j++) {
        // A line meets itself at every joint: only what is further off counts as a crossing.
        if (k === own) { const d = Math.abs(i - j); if (d < 2 || (ring && d === pieces - 1)) continue; }
        const [c, d] = [o.at[j], o.at[(j + 1) % m]];
        if (Math.max(c[0], d[0]) < x0 || Math.min(c[0], d[0]) > x1 || Math.max(c[1], d[1]) < y0 || Math.min(c[1], d[1]) > y1) continue;
        const t = meet(a, b, c, d);
        if (t != null) out[i].push(t);
      }
    });
    out[i].sort((p, q) => p - q);
  }
  return out;
}
const EDGE = 1e-6;
/** The share of a–b at which c–d crosses it, or null. */
function meet(a, b, c, d) {
  const [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]];
  const z = ux * vy - uy * vx;
  if (Math.abs(z) < 1e-12) return null;
  const t = ((c[0] - a[0]) * vy - (c[1] - a[1]) * vx) / z;
  const u = ((c[0] - a[0]) * uy - (c[1] - a[1]) * ux) / z;
  return t >= -EDGE && t <= 1 + EDGE && u >= -EDGE && u <= 1 + EDGE ? Math.max(0, Math.min(1, t)) : null;
}
/**
 * Trims a drawing: from every point in the region its line goes, both ways, as far as the next crossing with a line of the drawing.
 * Gives [strokes] per stroke, or null when no point is in it.
 */
export function trimStrokes(strokes, view, inside) {
  const drawn = strokes.map(walked);
  const all = drawn.map((s) => ({ at: screen(s, view), ring: Boolean(s.cyclic) }));
  let hit = false;
  const out = drawn.map((s, k) => {
    const { at, ring } = all[k];
    const n = at.length;
    const marked = at.flatMap(([x, y, w], i) => (w > 0 && inside(x, y) ? [i] : []));
    if (!marked.length) return [strokes[k]];
    hit = true;
    const cross = crossings(at, ring, all, k);
    const m = cross.length;
    const spans = [];
    let ahead = -1;
    for (const i of marked) {
      if (i < ahead) continue;
      let to = null;
      for (let j = 0; j < m && to == null; j++) { const q = i + j; if (!ring && q >= m) break; const t = cross[q % m].find((x) => j > 0 || x > 1e-6); if (t != null) to = q + t; }
      let from = null;
      for (let j = 1; j <= m && from == null; j++) { const q = i - j; if (!ring && q < 0) break; const t = cross[((q % m) + m) % m].findLast((x) => j > 0 && x <= 1); if (t != null) from = q + t; }
      if (ring && (from == null || to == null)) { spans.push([0, n]); break; }
      to ??= n - 1;
      from ??= 0;
      spans.push([from, to]);
      ahead = to;
    }
    return cutSpans(strokes[k], spans);
  });
  return hit ? out : null;
}

/**
 * A round eraser at a place of the screen. STROKE takes whole strokes it touches, HARD what lies under it, SOFT takes away opacity, most in the
 * middle, and points that can no longer be seen. Gives [strokes] per stroke, or null.
 */
export function eraseRound(strokes, view, [cx, cy], radius, { mode = 'HARD', strength = 1, caps = false, may = null } = {}) {
  let hit = false;
  const keepEnds = (from, made) => { if (caps) return made; for (const t of made) { if (t === from) continue; const [a, b] = [t.points[0], t.points.at(-1)]; const [p, q] = [from.points[0], from.points.at(-1)]; if (a.some((x, i) => x !== p[i])) delete t.startCap; if (b.some((x, i) => x !== q[i])) delete t.endCap; } return made; };
  const out = strokes.map((stroke) => {
    if (may && !may(stroke)) return [stroke];
    const s = mode === 'SOFT' ? stroke : walked(stroke);
    const at = screen(s, view);
    const n = at.length;
    const spans = [];
    const pieces = s.cyclic ? n : n - 1;
    if (n === 1 && Math.hypot(at[0][0] - cx, at[0][1] - cy) < radius) { hit = true; return []; }
    for (let i = 0; i < pieces; i++) {
      const [a, b] = [at[i], at[(i + 1) % n]];
      const [dx, dy, px, py] = [b[0] - a[0], b[1] - a[1], a[0] - cx, a[1] - cy];
      const [A, B, C] = [dx * dx + dy * dy, px * dx + py * dy, px * px + py * py - radius * radius];
      if (A < 1e-12) { if (C < 0) spans.push([i, i + 1]); continue; }
      const root = B * B - A * C;
      if (root <= 0) continue;
      const [t0, t1] = [(-B - Math.sqrt(root)) / A, (-B + Math.sqrt(root)) / A];
      if (t1 <= 0 || t0 >= 1) continue;
      spans.push([i + Math.max(0, t0), i + Math.min(1, t1)]);
    }
    if (!spans.length) return [stroke];
    if (mode === 'STROKE') { hit = true; return []; }
    if (mode === 'HARD') { hit = true; return keepEnds(stroke, cutSpans(stroke, spans)); }
    const next = s.points.map((_, i) => { const x = 1 - Math.hypot(at[i][0] - cx, at[i][1] - cy) / radius; return x <= 0 ? strengthAt(s, i) : Math.max(0, strengthAt(s, i) - strength * x * x * (3 - 2 * x)); });
    if (next.every((x, i) => x === strengthAt(s, i))) return [stroke];
    hit = true;
    stroke.strength = next;
    return keepEnds(stroke, withoutPoints(stroke, (i) => next[i] < 0.004));
  });
  return hit ? out : null;
}

