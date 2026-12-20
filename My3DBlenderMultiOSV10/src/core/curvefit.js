// Fewer keys on a curve: the keys that matter least go first, and the handles of their neighbours take over the shape. How little a key matters is how far the
// one Bezier that replaces the two beside it strays from the curve as it was.
import { autoHandles, sideType } from './anim.js';

const STEPS = 12;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const along = (p, t, l) => [p[0] + t[0] * l, p[1] + t[1] * l];
const unit = (x, y) => { const d = Math.hypot(x, y); return d > 1e-12 ? [x / d, y / d] : [0, 0]; };
const bezier = (c, t) => { const m = 1 - t; const w = [m * m * m, 3 * m * m * t, 3 * m * t * t, t * t * t]; return [0, 1].map((k) => c[0][k] * w[0] + c[1][k] * w[1] + c[2][k] * w[2] + c[3][k] * w[3]); };

/** Handles both as long as on the arc of a circle that leaves and arrives in these directions, longer or shorter as the way between the points is. */
function arcFit(points, t0, t3, way) {
  const [p0, p3] = [points[0], points.at(-1)];
  const chord = gap(p0, p3);
  const half = Math.acos(Math.max(-1, Math.min(1, -dot(t0, t3)))) / 2;
  const handle = half < 1e-4 ? chord / 3 : (chord * (2 / 3) * (1 - Math.cos(half))) / Math.sin(half) ** 2;
  // Directions less than a quarter turn apart count as if they were as much more than one: such arcs get short handles.
  const wide = Math.max(half, Math.PI / 2 - half);
  const arc = (chord * wide) / Math.sin(wide);
  const l = handle * (1 + 1.75 * (way / arc - 1));
  return Number.isFinite(l) ? l : chord / 3;
}
/** Handles long enough to lean out as far as the points do, to the side each direction points to; a third of the chord where that gives no length, or a handle far from the points. */
function leanFit(points, t0, t3, way) {
  const [p0, p3] = [points[0], points.at(-1)];
  const chord = gap(p0, p3);
  const straight = unit(p3[0] - p0[0], p3[1] - p0[1]);
  const middle = [0, 1].map((k) => points.reduce((s, p) => s + p[k], 0) / points.length);
  return [t0, t3].map((t, side) => {
    const aside = dot(t, straight);
    const out = [t[0] - straight[0] * aside, t[1] - straight[1] * aside];
    const far = points.reduce((most, p) => Math.max(most, dot(out, [p[0] - p0[0], p[1] - p0[1]])), 0);
    const l = far / 0.75 / dot(out, t);
    return l > 1e-3 * chord && gap(middle, along(side ? p3 : p0, t, l)) <= 0.6 * way ? l : chord / 3;
  });
}
/** The one Bezier through `points` that leaves in direction t0 and arrives from t3: { l0, l3, error } with the lengths of its handles and the square of how far off it is at most. */
export function fitOne(points, t0, t3) {
  const [p0, p3] = [points[0], points.at(-1)];
  if (points.length < 3) return { l0: gap(p0, p3) / 3, l3: gap(p0, p3) / 3, error: 0 };
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + gap(points[i], points[i - 1]));
  const way = at.at(-1);
  let u = at.map((d) => (way ? d / way : 0));
  const curve = ([l0, l3]) => [p0, along(p0, t0, l0), along(p3, t3, l3), p3];
  const measure = (lengths) => {
    const c = curve(lengths);
    let error = 0;
    for (let i = 1; i < points.length - 1; i++) { const q = bezier(c, u[i]); error = Math.max(error, (q[0] - points[i][0]) ** 2 + (q[1] - points[i][1]) ** 2); }
    return { lengths, error };
  };
  const arc = arcFit(points, t0, t3, way);
  let best = null;
  const offer = (fit) => { if (!best || fit.error < best.error) best = fit; };
  const third = [gap(p0, p3) / 3, gap(p0, p3) / 3];
  offer(measure(third));
  offer(measure([arc, arc]));
  offer(measure(leanFit(points, t0, t3, way)));
  let now = best.lengths;
  for (let round = 0; round < 4; round++) {
    // Every point's place on the curve a step nearer to where it is closest.
    const c = curve(now);
    const next = u.map((t, i) => {
      const m = 1 - t;
      const q = bezier(c, t);
      const d = [q[0] - points[i][0], q[1] - points[i][1]];
      const v = [0, 1].map((k) => 3 * (m * m * (c[1][k] - c[0][k]) + 2 * m * t * (c[2][k] - c[1][k]) + t * t * (c[3][k] - c[2][k])));
      const w = [0, 1].map((k) => 6 * (m * (c[2][k] - 2 * c[1][k] + c[0][k]) + t * (c[3][k] - 2 * c[2][k] + c[1][k])));
      const below = dot(v, v) + dot(d, w);
      return below ? t - dot(d, v) / below : t;
    });
    if (next.some((t) => !Number.isFinite(t))) break;
    next.sort((a, b) => a - b);
    if (next[0] < 0 || next.at(-1) > 1) break;
    u = next;
    now = [arc, arc];
    offer(measure(now));
  }
  return { l0: best.lengths[0], l3: best.lengths[1], error: best.error };
}

/** Makes a curve of straight pieces and Beziers one of Beziers alone, the same shape. */
function allBezier(keys) {
  const was = keys.map((k) => k.interp ?? 'BEZIER');
  const third = (a, b) => [a.f + (b.f - a.f) / 3, a.v + (b.v - a.v) / 3];
  const straight = keys.map((_, i) => was[i] === 'LINEAR');
  keys.forEach((k, i) => {
    const [l, r] = [i ? straight[i - 1] : straight[0], straight[i]];
    if (straight[i - 1]) k.hl = third(k, keys[i - 1]);
    if (r && keys[i + 1]) k.hr = third(k, keys[i + 1]);
    if (l || r) { const [a, b] = [l ? 'FREE' : sideType(k, 'L'), r ? 'FREE' : sideType(k, 'R')]; k.handleType = a; delete k.typeL; delete k.typeR; if (a !== b) { k.typeL = a; k.typeR = b; } }
    k.interp = 'BEZIER';
  });
}

/**
 * Fewer keys for the selected ones. { ratio }: the share of them to take out; { error }: how far the curve may move.
 * Curves with selected keys that hold or ease cannot be told by Beziers and stay as they are.
 */
export function decimateKeys(keys, { ratio = null, error = null } = {}) {
  const picked = keys.filter((k) => k.sel);
  if (!picked.length || picked.some((k) => !['BEZIER', 'LINEAR'].includes(k.interp ?? 'BEZIER'))) return keys;
  allBezier(keys);
  const points = [];
  const place = new Map();
  keys.forEach((a, i) => {
    place.set(a, points.length);
    const b = keys[i + 1];
    if (!b) { points.push([a.f, a.v]); return; }
    const c = [[a.f, a.v], a.hr, b.hl, [b.f, b.v]];
    for (let n = 0; n < STEPS; n++) points.push(bezier(c, n / STEPS));
  });
  const way = new Map(keys.map((k) => {
    const i = place.get(k);
    const side = (h, n) => { const d = h && unit(h[0] - k.f, h[1] - k.v); return d && (d[0] || d[1]) ? d : unit((points[n] ?? points[i])[0] - k.f, (points[n] ?? points[i])[1] - k.v); };
    return [k, { l: side(k.hl, i - 1), r: side(k.hr, i + 1) }];
  }));
  const list = [...keys];
  const cost = new Map();
  const measure = (k) => {
    const i = list.indexOf(k);
    const [a, b] = [list[i - 1], list[i + 1]];
    cost.set(k, { a, b, ...fitOne(points.slice(place.get(a), place.get(b) + 1), way.get(a).r, way.get(b).l) });
  };
  // Every run of selected keys gives up its own share.
  const runs = [];
  const runOf = new Map();
  keys.forEach((k, i) => { if (!k.sel) return; if (!i || !keys[i - 1].sel) runs.push({ size: 0, left: 0 }); runs.at(-1).size++; runOf.set(k, runs.at(-1)); });
  for (const run of runs) run.left = error != null ? Infinity : Math.floor(run.size * ratio + 1e-9);
  for (let i = 1; i < keys.length - 1; i++) if (keys[i].sel) measure(keys[i]);
  const limit = error != null ? error * error : Infinity;
  while (cost.size) {
    let pick = null;
    for (const [k, c] of cost) if (runOf.get(k).left > 0 && (!pick || c.error < cost.get(pick).error)) pick = k;
    if (!pick) break;
    const c = cost.get(pick);
    if (c.error > limit) break;
    list.splice(list.indexOf(pick), 1);
    runOf.get(pick).left--;
    cost.delete(pick);
    // The neighbours take over the shape between them.
    c.a.hr = along([c.a.f, c.a.v], way.get(c.a).r, c.l0);
    c.b.hl = along([c.b.f, c.b.v], way.get(c.b).l, c.l3);
    for (const [k, side] of [[c.a, 'R'], [c.b, 'L']]) {
      const type = sideType(k, side);
      if (type === 'FREE' || type === 'ALIGNED') continue;
      if (type === 'VECTOR') { const [l, r] = [side === 'L' ? 'FREE' : sideType(k, 'L'), side === 'R' ? 'FREE' : sideType(k, 'R')]; k.handleType = l; delete k.typeL; delete k.typeR; if (l !== r) { k.typeL = l; k.typeR = r; } } else { k.handleType = 'ALIGNED'; delete k.typeL; delete k.typeR; }
    }
    for (const k of [c.a, c.b]) if (cost.has(k)) measure(k);
  }
  return autoHandles(list);
}
