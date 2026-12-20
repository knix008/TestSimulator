// What is done to the keys of one curve: everything the Graph Editor and the Dope Sheet have in their Key menus, without knowing about documents.
// `keys` is always the curve's list, in order of time; the selected ones (k.sel) are worked on.
import { autoHandles, evalCurve, sideType, lineUp } from './anim.js';

const lerp = (a, b, t) => a + (b - a) * t;
export const handleSelected = (k, side) => (side === 'L' ? k.selL : k.selR) ?? Boolean(k.sel);
export const anySelected = (k) => Boolean(k.sel) || handleSelected(k, 'L') || handleSelected(k, 'R');
/** Selects a key whole, or lets it go. */
export function pickKey(k, on = true) { if (on) k.sel = true; else delete k.sel; delete k.selL; delete k.selR; }
/** Moves a key with its handles. */
export function shiftKey(k, df, dv) {
  k.f += df;
  k.v += dv;
  if (k.hl) k.hl = [k.hl[0] + df, k.hl[1] + dv];
  if (k.hr) k.hr = [k.hr[0] + df, k.hr[1] + dv];
}
const setValue = (k, v) => shiftKey(k, 0, v - k.v);
/** Puts keys back in order. Selected keys that landed on one frame become one at their mean value; an unselected one there gives way. */
export function settleKeys(keys) {
  keys.sort((a, b) => a.f - b.f || Number(anySelected(a)) - Number(anySelected(b)));
  for (let i = 0; i < keys.length; i++) {
    let j = i + 1;
    while (j < keys.length && Math.abs(keys[j].f - keys[i].f) < 0.01) j++;
    if (j === i + 1) continue;
    const same = keys.slice(i, j);
    const picked = same.filter(anySelected);
    const keep = picked.at(-1) ?? same.at(-1);
    if (picked.length > 1) setValue(keep, picked.reduce((sum, k) => sum + k.v, 0) / picked.length);
    keys.splice(i, j - i, keep);
  }
  autoHandles(keys);
  return keys;
}

/** Runs of selected keys: [{ from, to }] as indexes. */
export function segments(keys) {
  const out = [];
  keys.forEach((k, i) => { if (!k.sel) return; const last = out.at(-1); if (last && last.to === i - 1) last.to = i; else out.push({ from: i, to: i }); });
  return out;
}
/** The keys before and after a run; a run at an end has its own end there. */
const around = (keys, s) => ({ left: keys[s.from - 1] ?? keys[s.from], right: keys[s.to + 1] ?? keys[s.to] });
const each = (keys, s, fn) => { for (let i = s.from; i <= s.to; i++) fn(keys[i], i); };

const sCurve = (u) => u / Math.sqrt(1 + u * u);
const powerCurve = (x, slope, size, shift) => { const u = x - shift; return (size * u ** slope) / (u ** slope + (size - u) ** slope) + shift; };

/** The tools with a slider. Each changes one run of keys: (keys, run, factor, settings). */
export const SLIDER_TOOLS = {
  breakdown(keys, s, f) { const { left, right } = around(keys, s); each(keys, s, (k) => setValue(k, lerp(left.v, right.v, (f + 1) / 2))); },
  blend_to_neighbor(keys, s, f) { const { left, right } = around(keys, s); const to = f < 0 ? left.v : right.v; each(keys, s, (k) => setValue(k, lerp(k.v, to, Math.abs(f)))); },
  blend_to_default(keys, s, f, { rest = 0 }) { each(keys, s, (k) => setValue(k, lerp(k.v, rest, f))); },
  blend_to_ease(keys, s, f) {
    const { left, right } = around(keys, s);
    if (right.f === left.f) return;
    each(keys, s, (k) => { const y = powerCurve((k.f - left.f) / (right.f - left.f), 3, 2, f > 0 ? -1 : 0); setValue(k, lerp(k.v, left.v + y * (right.v - left.v), Math.abs(f))); });
  },
  blend_offset(keys, s, f) { const { left, right } = around(keys, s); const d = (f < 0 ? left.v - keys[s.from].v : right.v - keys[s.to].v) * Math.abs(f); each(keys, s, (k) => setValue(k, k.v + d)); },
  match_slope(keys, s, f) {
    const [near, far] = f < 0 ? [keys[s.from - 1], keys[s.from - 2]] : [keys[s.to + 1], keys[s.to + 2]];
    if (!near || !far || near.f === far.f) return;
    const slope = (far.v - near.v) / (far.f - near.f);
    each(keys, s, (k) => setValue(k, lerp(k.v, near.v + (k.f - near.f) * slope, Math.abs(f))));
  },
  ease(keys, s, f, { sharpness = 2 }) {
    const { left, right } = around(keys, s);
    if (right.f === left.f) return;
    const curve = (x) => sCurve((x + f) * sharpness);
    const [low, high] = [curve(-1), curve(1)];
    each(keys, s, (k) => setValue(k, lerp(left.v, right.v, (curve((2 * (k.f - left.f)) / (right.f - left.f) - 1) - low) / (high - low))));
  },
  push_pull(keys, s, f) {
    const { left, right } = around(keys, s);
    if (right.f === left.f) return;
    each(keys, s, (k) => { const line = lerp(left.v, right.v, (k.f - left.f) / (right.f - left.f)); setValue(k, line + (k.v - line) * f); });
  },
  scale_average(keys, s, f) { let sum = 0; each(keys, s, (k) => { sum += k.v; }); const mid = sum / (s.to - s.from + 1); each(keys, s, (k) => setValue(k, mid + (k.v - mid) * f)); },
  scale_from_neighbor(keys, s, f, { anchor = 'LEFT' }) { const { left, right } = around(keys, s); const at = (anchor === 'RIGHT' ? right : left).v; each(keys, s, (k) => setValue(k, at + (k.v - at) * f)); },
  shear(keys, s, f, { direction = 'FROM_LEFT' }) {
    const { left, right } = around(keys, s);
    const span = right.f - left.f;
    if (!span) return;
    each(keys, s, (k) => setValue(k, k.v + f * (right.v - left.v) * (direction === 'FROM_RIGHT' ? (right.f - k.f) / span : (k.f - left.f) / span)));
  },
};
/** Runs a slider tool over every run of selected keys. */
export function slideKeys(keys, tool, factor, settings = {}) {
  const runs = segments(keys);
  for (const s of runs) SLIDER_TOOLS[tool](keys, s, factor, settings);
  if (runs.length) autoHandles(keys);
  return runs.length > 0;
}
/** The selected keys take the values the curve has some frames earlier; beyond its ends the curve goes on from where it left off. */
export function timeOffset(keys, offset) {
  if (!keys.some((k) => k.sel) || keys.length < 2) return false;
  const [first, last] = [keys[0], keys.at(-1)];
  const span = last.f - first.f;
  const rise = last.v - first.v;
  const was = keys.map((k) => ({ ...k }));
  const values = keys.map((k) => {
    if (!k.sel) return k.v;
    const t = k.f + offset - first.f;
    const round = Math.floor(t / span);
    return evalCurve(was, first.f + t - round * span) + round * rise;
  });
  keys.forEach((k, i) => { if (k.sel) setValue(k, values[i]); });
  autoHandles(keys);
  return true;
}

// ─────────────── smoothing

/** Weighted running averages over the selected keys; the first and the last of them stay. */
export function smoothKeys(keys) {
  const list = keys.filter((k) => k.sel);
  const n = list.length;
  if (n < 3) return false;
  const v = list.map((k) => k.v);
  for (let i = 1; i < n - 1; i++) {
    const [before, after] = [i - 2 > 0 ? v[i - 2] : v[i - 1], i + 2 < n ? v[i + 2] : v[i + 1]];
    setValue(list[i], (2 * before + 3 * v[i - 1] + 2 * v[i] + 3 * v[i + 1] + 2 * after) / 12);
  }
  autoHandles(keys);
  return true;
}
/** Gaussian smoothing: each key takes the weighted mean of the curve in the frames around it. */
export function gaussianSmooth(keys, { factor = 1, sigma = 0.33, width = 6, read = (f) => evalCurve(keys, f) } = {}) {
  const runs = segments(keys);
  if (!runs.length) return false;
  const kernel = Array.from({ length: width + 1 }, (_, i) => Math.exp(-((i / width) ** 2) / (2 * sigma * sigma)));
  const total = kernel.reduce((s, x, i) => s + x * (i ? 2 : 1), 0);
  const next = keys.map((k) => {
    if (!k.sel) return null;
    let sum = 0;
    for (let i = -width; i <= width; i++) sum += (kernel[Math.abs(i)] / total) * read(k.f + i);
    return lerp(k.v, sum, factor);
  });
  next.forEach((v, i) => { if (v !== null) setValue(keys[i], v); });
  autoHandles(keys);
  return true;
}
/** A low-pass filter run forwards and backwards over the samples of the curve: keeps its sweep, takes out what moves faster than the cutoff. */
export function butterworthSmooth(keys, { cutoff = 3, order = 4, rate = 1, blend = 1, fade = 1, fps = 24, read = (f) => evalCurve(keys, f) } = {}) {
  const sampling = fps * rate;
  if (cutoff >= sampling / 2) return false;
  const half = Math.tan((Math.PI * cutoff) / sampling);
  const h2 = half * half;
  const stages = Array.from({ length: order }, (_, i) => {
    const r = Math.sin((Math.PI * (2 * i + 1)) / (4 * order));
    const s = h2 + 2 * half * r + 1;
    return { a: h2 / s, d1: (2 * (1 - h2)) / s, d2: -(h2 - 2 * half * r + 1) / s };
  });
  const pass = (list) => {
    const w = stages.map(() => [0, 0]);
    const base = list[0];
    return list.map((value) => {
      let x = value - base;
      stages.forEach((c, i) => { const now = c.d1 * w[i][0] + c.d2 * w[i][1] + x; x = c.a * (now + 2 * w[i][0] + w[i][1]); w[i][1] = w[i][0]; w[i][0] = now; });
      return x + base;
    });
  };
  let done = false;
  for (const s of segments(keys)) {
    const [from, to, size] = [keys[s.from].f, keys[s.to].f, s.to - s.from + 1];
    // The run-up is as many frames as the filter has orders; behind the run it settles a little longer.
    const start = from - order;
    const span = Math.floor(to - from);
    const samples = Array.from({ length: (span + 1 + 2 * order) * rate + 60 }, (_, i) => read(start + i / rate));
    const filtered = pass(pass(samples).reverse()).reverse();
    const [a, b] = [order * rate, (span + order) * rate];
    const reach = Math.min(fade, Math.floor((size - 1) / 2));
    // Near the ends: the line the curve came along goes over into the line the filtered curve goes on along.
    const ends = (i) => {
      const [edge, side] = i - a <= reach ? [a, 1] : b - i <= reach ? [b, -1] : [];
      if (side === undefined) return 0;
      const n = (i - edge) * side;
      const inner = edge + reach * side;
      return lerp(samples[edge] + (samples[edge] - samples[edge - side]) * n, filtered[inner] + (side > 0 ? filtered[inner] - filtered[inner - 1] : filtered[inner - 1] - filtered[inner]) * (n - reach), Math.max(0, n / reach));
    };
    each(keys, s, (k, i) => {
      const at = Math.round((k.f - start) * rate);
      const near = Math.min(i - s.from, s.to - i);
      setValue(k, lerp(k.v, near < reach ? lerp(ends(at), filtered[at], near / reach) : filtered[at], blend));
    });
    done = true;
  }
  if (done) autoHandles(keys);
  return done;
}

// ─────────────── fewer keys

/** Takes out selected keys that say nothing the ones around them do not. Returns the keys kept. */
export function cleanKeys(keys, threshold = 0.001) {
  const same = (a, b) => Math.abs(a - b) <= threshold;
  const kept = [];
  keys.forEach((k, i) => {
    const last = kept.at(-1);
    const next = keys[i + 1];
    if (!last || !k.sel) { kept.push(k); return; }
    if (same(k.f, last.f)) {
      if (next && same(k.f, next.f) && !same(next.v, last.v)) { if (k.v > next.v && !same(k.v, last.v)) kept.push(k); } else if (!same(k.v, last.v)) kept.push(k);
      return;
    }
    if (!same(k.v, last.v) || (next && !same(k.v, next.v))) kept.push(k);
  });
  return autoHandles(kept);
}

export { decimateKeys } from './curvefit.js';

// ─────────────── more keys

export const byHand = (k, side) => { const t = sideType(k, side); return (t === 'FREE' || t === 'ALIGNED') && Boolean(side === 'R' ? k.hr : k.hl); };
/** Cuts the Bezier between two keys at a new key's frame: the handles of all three make the same curve again. */
export function cutBezier(a, k, b) {
  const p = [[a.f, a.v], a.hr, b.hl, [b.f, b.v]];
  let [lo, hi] = [0, 1];
  for (let i = 0; i < 50; i++) { const t = (lo + hi) / 2; const m = 1 - t; if (m * m * m * p[0][0] + 3 * m * m * t * p[1][0] + 3 * m * t * t * p[2][0] + t * t * t * p[3][0] < k.f) lo = t; else hi = t; }
  const t = (lo + hi) / 2;
  const mix = (x, y) => [lerp(x[0], y[0], t), lerp(x[1], y[1], t)];
  const [q0, q1, q2] = [mix(p[0], p[1]), mix(p[1], p[2]), mix(p[2], p[3])];
  [a.hr, k.hl, k.hr, b.hl] = [q0, mix(q0, q1), mix(q1, q2), q2];
}

/** A key on every frame between selected keys next to each other. */
export function bakeKeys(keys, read = (f) => evalCurve(keys, f)) {
  const more = [];
  for (let i = 0; i + 1 < keys.length; i++) {
    const [a, b] = [keys[i], keys[i + 1]];
    if (!a.sel || !b.sel) continue;
    const hand = (a.interp ?? 'BEZIER') === 'BEZIER' && byHand(a, 'R') && byHand(b, 'L') ? { a: { f: a.f, v: a.v, hr: [...a.hr] }, b: { f: b.f, v: b.v, hl: [...b.hl] } } : null;
    let [from, to] = hand ? [hand.a, hand.b] : [a, b];
    for (let f = Math.round(a.f) + 1; f < Math.round(b.f); f++) {
      const k = { f, v: read(f), interp: a.interp ?? 'BEZIER', ...(a.easing ? { easing: a.easing } : {}), type: 'BREAKDOWN', sel: true };
      // Handles made by hand are cut along with the curve, which stays exactly the same.
      if (hand) { cutBezier(from, k, to); k.handleType = 'ALIGNED'; if (from === hand.a) a.hr = from.hr; from = k; }
      more.push(k);
    }
    if (hand && from !== hand.a) b.hl = to.hl;
  }
  for (const k of more) keys.push(k);
  keys.sort((a, b) => a.f - b.f);
  autoHandles(keys);
  return more.length;
}
/** A key every `step` frames from `from` to `to`, read by `read`. */
export function resample({ from, to, step = 1, interp = 'BEZIER', read }) {
  const out = [];
  for (let i = 0; ; i++) { const f = from + i * step; if (f > to + 1e-6) break; out.push({ f: Number(f.toFixed(6)), v: read(f), interp }); }
  return autoHandles(out);
}

// ─────────────── moving

export function mirrorKeys(keys, { type, frame = 0, value = 0 }) {
  const flipF = (f) => 2 * frame - f;
  const flipV = (v) => 2 * value - v;
  let any = false;
  for (const k of keys) {
    if (!k.sel) continue;
    any = true;
    if (type === 'VALUE' || type === 'XAXIS') {
      k.v = flipV(k.v);
      if (k.hl) k.hl = [k.hl[0], flipV(k.hl[1])];
      if (k.hr) k.hr = [k.hr[0], flipV(k.hr[1])];
    } else {
      k.f = flipF(k.f);
      const [l, r] = [k.hl, k.hr];
      if (l) k.hr = [flipF(l[0]), l[1]];
      if (r) k.hl = [flipF(r[0]), r[1]];
      [k.typeL, k.typeR] = [k.typeR, k.typeL];
      for (const t of ['typeL', 'typeR']) if (k[t] === undefined) delete k[t];
    }
  }
  if (any) settleKeys(keys);
  return any;
}
export function snapKeys(keys, { type, frame = 0, value = 0, fps = 24, markers = [] }) {
  let any = false;
  for (const k of keys) {
    if (!k.sel) continue;
    any = true;
    if (type === 'VALUE') setValue(k, value);
    else if (type === 'HORIZONTAL') {
      k.hl = [k.hl?.[0] ?? k.f - 1, k.v];
      k.hr = [k.hr?.[0] ?? k.f + 1, k.v];
      for (const side of ['L', 'R']) if (['AUTO', 'AUTO_FREE', 'VECTOR'].includes(sideType(k, side))) k[`type${side}`] = 'ALIGNED';
      if (k.typeL && k.typeL === k.typeR) { k.handleType = k.typeL; delete k.typeL; delete k.typeR; }
    } else {
      let to = frame;
      if (type === 'NEAREST_FRAME') to = Math.floor(k.f + 0.5);
      if (type === 'NEAREST_SECOND') to = Math.floor(k.f / fps + 0.5) * fps;
      if (type === 'NEAREST_MARKER') { const m = markers.reduce((b, x) => (b === null || Math.abs(x - k.f) < Math.abs(b - k.f) ? x : b), null); if (m === null) continue; to = m; }
      shiftKey(k, to - k.f, 0);
    }
  }
  if (any) settleKeys(keys);
  return any;
}

export function equalizeHandles(keys, { side = 'LEFT', length = 5, flatten = false }) {
  let any = false;
  for (const k of keys) {
    if (!k.sel || !k.hl || !k.hr) continue;
    any = true;
    for (const s of ['L', 'R']) if (!['FREE', 'ALIGNED'].includes(sideType(k, s))) k[`type${s}`] = 'ALIGNED';
    for (const [name, sign, on] of [['hl', -1, side !== 'RIGHT'], ['hr', 1, side !== 'LEFT']]) {
      if (!on) continue;
      if (flatten) { k[name] = [k.f + sign * length, k.v]; continue; }
      const [dx, dy] = [k[name][0] - k.f, k[name][1] - k.v];
      const d = Math.hypot(dx, dy);
      k[name] = d ? [k.f + (dx / d) * length, k.v + (dy / d) * length] : [k.f + sign * length, k.v];
    }
    if (flatten && side !== 'BOTH') { const [other, same] = side === 'LEFT' ? ['hr', 'hl'] : ['hl', 'hr']; if (sideType(k, side === 'LEFT' ? 'R' : 'L') === 'ALIGNED') lineUp(k, other, same); }
    if (k.typeL && k.typeL === k.typeR) { k.handleType = k.typeL; delete k.typeL; delete k.typeR; }
  }
  if (any) autoHandles(keys);
  return any;
}

/** A handle kind for the selected handles. */
export function setHandles(keys, type) {
  let any = false;
  for (const k of keys) {
    const [l, r] = [handleSelected(k, 'L'), handleSelected(k, 'R')];
    if (!l && !r) continue;
    any = true;
    if (l && r) { k.handleType = type; delete k.typeL; delete k.typeR; } else k[l ? 'typeL' : 'typeR'] = type;
  }
  if (!any) return false;
  autoHandles(keys);
  if (type === 'ALIGNED') for (const k of keys) {
    const [l, r] = [handleSelected(k, 'L'), handleSelected(k, 'R')];
    if ((!l && !r) || !k.hl || !k.hr) continue;
    if (l && r) lineUp(k, 'hr', 'hl'); else lineUp(k, l ? 'hl' : 'hr', l ? 'hr' : 'hl');
  }
  return true;
}

/** Euler angles in degrees without jumps: each key is written the way nearest to the one before. `curves` are X, Y and Z, or any of them. */
export function filterEuler(curves) {
  const near = (v, to) => v - 360 * Math.round((v - to) / 360);
  let moved = false;
  const put = (k, v) => { if (Math.abs(k.v - v) > 1e-6) { setValue(k, v); moved = true; } };
  const [x, y, z] = curves;
  const matched = x?.length && y?.length === x.length && z?.length === x.length && x.every((k, i) => Math.abs(y[i].f - k.f) < 1e-3 && Math.abs(z[i].f - k.f) < 1e-3);
  if (matched) {
    for (let i = 1; i < x.length; i++) {
      const before = curves.map((c) => c[i - 1].v);
      const now = curves.map((c) => c[i].v);
      const same = now.map((v, n) => near(v, before[n]));
      const flipped = [now[0] + 180, 180 - now[1], now[2] + 180].map((v, n) => near(v, before[n]));
      const far = (list) => list.reduce((s, v, n) => s + Math.abs(v - before[n]), 0);
      const best = far(flipped) < far(same) ? flipped : same;
      curves.forEach((c, n) => put(c[i], best[n]));
    }
  } else for (const c of curves) if (c) for (let i = 1; i < c.length; i++) put(c[i], near(c[i].v, c[i - 1].v));
  for (const c of curves) if (c) autoHandles(c);
  return moved;
}

// ─────────────── selecting

export function selectMore(keys) { const on = keys.map((k) => Boolean(k.sel)); keys.forEach((k, i) => { if (!k.sel && (on[i - 1] || on[i + 1])) pickKey(k); }); }
export function selectLess(keys) { const on = keys.map((k) => Boolean(k.sel)); keys.forEach((k, i) => { if (on[i] && ((i > 0 && !on[i - 1]) || (i + 1 < keys.length && !on[i + 1]) )) pickKey(k, false); }); }
export function selectLinked(keys) { if (keys.some((k) => k.sel)) for (const k of keys) pickKey(k); }

// ─────────────── the clipboard

/** Puts copied keys into a curve. `copied`: [{ f, v, … }] already where they belong; `range`: the frames they cover together. */
export function pasteKeys(keys, copied, { merge = 'MIX', range = null, allRange = null } = {}) {
  let list = keys;
  if (merge === 'OVER_ALL') list = [];
  else if (merge !== 'MIX') { const [a, b] = merge === 'OVER_RANGE_ALL' ? allRange : range; list = keys.filter((k) => k.f < a || k.f > b); }
  for (const k of list) pickKey(k, false);
  for (const k of copied) {
    const at = list.findIndex((x) => Math.abs(x.f - k.f) < 1e-4);
    if (at >= 0) list.splice(at, 1);
    list.push(k);
  }
  list.sort((a, b) => a.f - b.f);
  return autoHandles(list);
}
/** Puts one handle in line with the other. */
export const alignHandle = (k, side) => (side === 'L' ? lineUp(k, 'hl', 'hr') : lineUp(k, 'hr', 'hl'));
