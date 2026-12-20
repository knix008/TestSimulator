// Curves drawn in a node: a value in, a value out. Smooth through the points, then on in a line.

/** Both handles of each point: [[x, y], [x, y]]. */
function handlesOf(points) {
  const n = points.length;
  const out = points.map((p, i) => {
    const prev = points[i - 1]; const next = points[i + 1];
    const before = prev ?? (next ? [2 * p[0] - next[0], 2 * p[1] - next[1]] : p); const after = next ?? (prev ? [2 * p[0] - prev[0], 2 * p[1] - prev[1]] : p);
    const a = [p[0] - before[0], p[1] - before[1]]; const b = [after[0] - p[0], after[1] - p[1]];
    if (p[2] === 'VECTOR') return [[p[0] - a[0] / 3, p[1] - a[1] / 3], [p[0] + b[0] / 3, p[1] + b[1] / 3]];
    const la = Math.hypot(...a) || 1; const lb = Math.hypot(...b) || 1;
    const t = [a[0] / la + b[0] / lb, a[1] / la + b[1] / lb]; const l = Math.hypot(...t) * 2.5614; if (!l) return [[...p], [...p]];
    const left = [p[0] - (t[0] * la) / l, p[1] - (t[1] * la) / l]; const right = [p[0] + (t[0] * lb) / l, p[1] + (t[1] * lb) / l];
    if (prev && next && p[2] === 'AUTO_CLAMPED') {
      const [d1, d2] = [prev[1] - p[1], next[1] - p[1]];
      if ((d1 <= 0 && d2 <= 0) || (d1 >= 0 && d2 >= 0)) { left[1] = p[1]; right[1] = p[1]; } else { left[1] = d1 <= 0 ? Math.max(prev[1], left[1]) : Math.min(prev[1], left[1]); right[1] = d1 <= 0 ? Math.min(next[1], right[1]) : Math.max(next[1], right[1]); }
    }
    return [left, right];
  });
  // The ends lean towards the handle beside them, straight up or down when that lies on their far side.
  if (n > 2) {
    const lean = (p, h, to) => { const l = Math.hypot(h[0] - p[0], h[1] - p[1]); const d = [to[0] - p[0], to[1] - p[1]]; const k = Math.hypot(...d); return k ? [[p[0] + (d[0] * l) / k, p[1] + (d[1] * l) / k], [p[0] - (d[0] * l) / k, p[1] - (d[1] * l) / k]] : [h, h]; };
    if ((points[0][2] ?? 'AUTO') === 'AUTO') [out[0][1], out[0][0]] = lean(points[0], out[0][1], [Math.max(points[0][0], out[1][0][0]), out[1][0][1]]);
    if ((points[n - 1][2] ?? 'AUTO') === 'AUTO') [out[n - 1][0], out[n - 1][1]] = lean(points[n - 1], out[n - 1][0], [Math.min(points[n - 1][0], out[n - 2][1][0]), out[n - 2][1][1]]);
  }
  return out;
}
const STEPS = 31;
const made = new WeakMap();
function lineOf(points) {
  let line = made.get(points); if (line) return line;
  const list = points.map((p) => [p[0], p[1], p[2]]).sort((a, b) => a[0] - b[0]); const h = handlesOf(list); const at = [];
  for (let i = 0; i + 1 < list.length; i++) {
    const [p, q] = [list[i], list[i + 1]]; let [a, b] = [h[i][1], h[i + 1][0]];
    // Handles longer than the way between the points would turn the curve back.
    const reach = Math.abs(p[0] - a[0]) + Math.abs(b[0] - q[0]); const way = q[0] - p[0]; if (reach > way && reach) { const k = way / reach; a = [p[0] + (a[0] - p[0]) * k, p[1] + (a[1] - p[1]) * k]; b = [q[0] + (b[0] - q[0]) * k, q[1] + (b[1] - q[1]) * k]; }
    for (let s = i ? 1 : 0; s <= STEPS; s++) { const t = s / STEPS; const u = 1 - t; const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; at.push([p[0] * w[0] + a[0] * w[1] + b[0] * w[2] + q[0] * w[3], p[1] * w[0] + a[1] * w[1] + b[1] * w[2] + q[1] * w[3]]); }
  }
  const slope = (p, q) => (Math.abs(q[0] - p[0]) > 1e-9 ? (q[1] - p[1]) / (q[0] - p[0]) : Math.sign(q[1] - p[1]) * Infinity || 0); const n = list.length;
  line = { at, first: list[0], last: list[n - 1], into: n > 1 ? slope(h[0][0], list[0]) : 0, out: n > 1 ? slope(list[n - 1], h[n - 1][1]) : 0 };
  made.set(points, line); return line;
}
/** Beyond an end: on at its slope, or far off when that is upright. */
const onward = (p, slope, x) => p[1] + (Number.isFinite(slope) ? slope * (x - p[0]) : 10000 * Math.sign(slope) * Math.sign(x - p[0]));
/** The curve's value at x, kept within low and high. `extend`: 'EXTRAPOLATED' or 'HORIZONTAL'. */
export function mapped(points, x, low = 0, high = 1, extend = 'EXTRAPOLATED') {
  if (!points?.length) return x;
  const l = lineOf(points); let y;
  if (x < l.first[0]) y = extend === 'HORIZONTAL' ? l.first[1] : onward(l.first, l.into, x);
  else if (x > l.last[0] || !l.at.length) y = extend === 'HORIZONTAL' ? l.last[1] : onward(l.last, l.out, x);
  else { let [a, b] = [0, l.at.length - 1]; while (b - a > 1) { const m = (a + b) >> 1; if (l.at[m][0] <= x) a = m; else b = m; } const [p, q] = [l.at[a], l.at[b]]; const w = q[0] - p[0]; y = w > 0 ? p[1] + ((q[1] - p[1]) * (x - p[0])) / w : q[1]; }
  return Math.max(low, Math.min(high, y));
}
const SHADES = 256; const shaded = new WeakMap();
/**
 * A node's curves as a picture is shaded with them: 256 steps over the width of them all, on past it at the slope of the step beside.
 * `curves`: the points by name; `names`: those wanted; `all`: the one everything goes through first. Gives { low, span, tables, extend }.
 */
export function shadeTables(curves, names, all, extend, floor = 0) {
  const lists = names.map((k) => curves[k] ?? [[floor, floor], [1, 1]]); const first = all ? curves[all] ?? [[floor, floor], [1, 1]] : null; const every = first ? [...lists, first] : lists;
  const was = shaded.get(curves); if (was && was.extend === extend && was.every.length === every.length && was.every.every((x, i) => x === every[i])) return was;
  const read = (points, x) => tabled(points, x, -Infinity, Infinity, extend, floor);
  const ends = every.filter((p) => p.length).flatMap((p) => p.map((q) => q[0])); const low = ends.length ? Math.min(...ends) : 0; const span = ends.length ? Math.max(...ends) - low : 1;
  const made = { every, extend, low, span: span || 1, tables: lists.map((points) => Float32Array.from({ length: SHADES }, (_, i) => { const x = low + (i / (SHADES - 1)) * span; return read(points, first ? read(first, x) : x); })) };
  shaded.set(curves, made); return made;
}
/** The k-th of such curves at x. */
export function shadeAt(made, k, x) {
  const t = made.tables[k]; const last = SHADES - 1; const u = ((x - made.low) / made.span) * last;
  if (!(u > 0)) return made.extend === 'HORIZONTAL' || !(u < 0) ? t[0] : t[0] + (t[0] - t[1]) * -u;
  if (u >= last) return made.extend === 'HORIZONTAL' ? t[last] : t[last] + (t[last] - t[last - 1]) * (u - last);
  const i = Math.floor(u); return t[i] + (t[i + 1] - t[i]) * (u - i);
}
const tables = new WeakMap();
/** The same read off a table of 256 steps from `from` to 1, as geometry trees do; `low` and `high` hold what is read. */
export function tabled(points, x, low = 0, high = 1, extend = 'EXTRAPOLATED', from = 0) {
  if (!points?.length || !(x >= from && x <= 1)) return mapped(points, x, low, high, extend);
  const key = `${extend} ${from}`; let made = tables.get(points); if (!made) tables.set(points, (made = new Map()));
  let t = made.get(key); if (!t) made.set(key, (t = Float32Array.from({ length: 257 }, (_, i) => mapped(points, Math.min(from + (i / 256) * (1 - from), 1 - 1e-7), -Infinity, Infinity, extend))));
  const p = ((x - from) / (1 - from)) * 256; const i = Math.min(255, Math.floor(p)); return Math.max(low, Math.min(high, t[i] + (t[i + 1] - t[i]) * (p - i)));
}
