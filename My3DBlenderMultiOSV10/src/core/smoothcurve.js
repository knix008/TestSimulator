// Automatic smoothing of a curve: its automatic handles reach a third of the way to their neighbours and are tilted so that the speed changes
// without a jump at every key, as far as the kind that does not overshoot allows.
import { settleAligned } from './anim.js';

const auto = (type) => type === 'AUTO' || type === 'AUTO_FREE';
const kind = (k, side) => (side === 'L' ? k.typeL : k.typeR) ?? k.handleType ?? 'AUTO';
const isAuto = (k) => auto(kind(k, 'L')) && auto(kind(k, 'R'));
const clamps = (k) => kind(k, 'L') === 'AUTO' || kind(k, 'R') === 'AUTO';

/** Solves a system with a band of three: below, on and above the diagonal. */
function solveBand(a, b, c, d) {
  const n = b.length;
  const [cc, dd] = [new Array(n), new Array(n)];
  for (let i = 0; i < n; i++) {
    const m = b[i] - (i ? a[i] * cc[i - 1] : 0);
    cc[i] = c[i] / m;
    dd[i] = (d[i] - (i ? a[i] * dd[i - 1] : 0)) / m;
  }
  for (let i = n - 2; i >= 0; i--) dd[i] -= cc[i] * dd[i + 1];
  return dd;
}

/**
 * The slopes of the keys `first` … `last`, all with automatic handles, so that the curve bends the same on both sides of each. What lies beyond them
 * has its handles already; an end of the curve in there is left unbent. Keys that may not overshoot are held at what is allowed, and let go again when
 * the ones beside them no longer push them there.
 */
function solveRun(keys, first, last, [sideIn, sideOut] = [false, false]) {
  const n = last - first + 1;
  if (n < 1) return;
  // What stands at a border shares the way with the third that the handle across from it takes: together they are no longer than it.
  // If it is of the kind that does not overshoot it also counts as no higher or lower than the two keys are.
  const fit = (k, name, h, across) => {
    let at = k[name];
    const far = Math.abs(at[0] - k.f);
    if (far > (2 / 3) * h) { const part = h / (far + h / 3); at = [k.f + (at[0] - k.f) * part, k.v + (at[1] - k.v) * part]; }
    return clamps(k) ? [at[0], Math.min(Math.max(at[1], Math.min(k.v, across.v)), Math.max(k.v, across.v))] : at;
  };
  const bound = (i) => {
    const [p, k, q] = [keys[i - 1], keys[i], keys[i + 1]];
    const [d0, d1] = [p && (3 * (k.v - p.v)) / (k.f - p.f), q && (3 * (q.v - k.v)) / (q.f - k.f)];
    const [a, b] = [d0 ?? d1, d1 ?? d0];
    return a + b > 0 ? [0, Math.min(a, b)] : [Math.max(a, b), 0];
  };
  const between = (p, q) => { const s = (3 * (q.v - p.v)) / (q.f - p.f); return s > 0 ? [0, s] : [s, 0]; };
  const [a, b, c, d] = [[], [], [], []];
  for (let i = first; i <= last; i++) {
    // A key with two kinds of handles answers for the side that looks into the run alone.
    const [p, k, q] = [sideIn && i === first ? null : keys[i - 1], keys[i], sideOut && i === last ? null : keys[i + 1]];
    let [left, middle, right, sum] = [0, 0, 0, 0];
    if (p) {
      const h = k.f - p.f;
      const own = i > first;
      if (own) left = 1 / (3 * h);
      const at = own ? null : fit(p, 'hr', h, k);
      middle += own ? 2 / (3 * h) : (k.f - at[0]) / (h * h);
      sum += (k.v - (own ? p.v : at[1])) / (h * h);
    }
    if (q) {
      const h = q.f - k.f;
      const own = i < last;
      if (own) right = 1 / (3 * h);
      const at = own ? null : fit(q, 'hl', h, k);
      middle += own ? 2 / (3 * h) : (at[0] - k.f) / (h * h);
      sum += ((own ? q.v : at[1]) - k.v) / (h * h);
    }
    a.push(left); b.push(middle); c.push(right); d.push(sum);
  }
  const held = new Map();
  const limits = Array.from({ length: n }, (_, j) => {
    const i = first + j;
    if (sideIn && !j) return clamps(keys[i]) ? between(keys[i], keys[i + 1]) : null;
    if (sideOut && j === n - 1) return clamps(keys[i]) ? between(keys[i - 1], keys[i]) : null;
    return clamps(keys[i]) ? bound(i) : null;
  });
  let m = [];
  for (let round = 0; round < 4 * n + 4; round++) {
    const is = (j) => held.has(j);
    m = solveBand(a.map((x, j) => (is(j) ? 0 : x)), b.map((x, j) => (is(j) ? 1 : x)), c.map((x, j) => (is(j) ? 0 : x)), d.map((x, j) => (is(j) ? held.get(j) : x)));
    let moved = false;
    for (let j = 0; j < n; j++) {
      if (!limits[j]) continue;
      const [low, high] = limits[j];
      if (is(j)) {
        const wants = (d[j] - a[j] * (m[j - 1] ?? 0) - c[j] * (m[j + 1] ?? 0)) / b[j];
        if (held.get(j) === low ? wants > low + 1e-12 : wants < high - 1e-12) { held.delete(j); moved = true; }
      } else if (m[j] < low - 1e-12 || m[j] > high + 1e-12) { held.set(j, m[j] < low ? low : high); moved = true; }
    }
    if (!moved) break;
  }
  m.forEach((v, j) => {
    const [i, k, slope] = [first + j, keys[first + j], limits[j] ? Math.min(limits[j][1], Math.max(limits[j][0], v)) : v];
    if (sideIn && !j) { const h = (keys[i + 1].f - k.f) / 3; k.hr = [k.f + h, k.v + slope * h]; align(k); } else if (sideOut && j === n - 1) { const h = (k.f - keys[i - 1].f) / 3; k.hl = [k.f - h, k.v - slope * h]; align(k); } else tilt(keys, i, slope);
  });
}
/** An Aligned handle follows the one across from it at once: what comes after it in the curve sees it like that. */
const align = (k) => settleAligned(k, kind(k, 'L'), kind(k, 'R'));
/** Both handles of a key at this slope, a third of the way to its neighbours. */
function tilt(keys, i, slope) {
  const k = keys[i];
  const [before, after] = [i ? k.f - keys[i - 1].f : keys[i + 1].f - k.f, i < keys.length - 1 ? keys[i + 1].f - k.f : k.f - keys[i - 1].f];
  k.hl = [k.f - before / 3, k.v - (slope * before) / 3];
  k.hr = [k.f + after / 3, k.v + (slope * after) / 3];
}

/** Smooths the automatic handles of a curve in place, after autoHandles has set them. `ends` as there. */
export function smoothHandles(keys, ends = null) {
  if (keys.length < 2) return keys;
  const cyclic = ends === 'CYCLIC' && keys.length > 2;
  if (cyclic) {
    // Going round: some of the other end before and after, far enough that the rest cannot be felt.
    const [a, z] = [keys[0], keys.at(-1)];
    const [span, rise] = [z.f - a.f, z.v - a.v];
    const n = keys.length - 1;
    const copy = (k, t) => ({ f: k.f + span * t, v: k.v + rise * t, interp: k.interp, handleType: k.handleType, typeL: k.typeL, typeR: k.typeR, hl: k.hl && [k.hl[0] + span * t, k.hl[1] + rise * t], hr: k.hr && [k.hr[0] + span * t, k.hr[1] + rise * t] });
    const turns = Math.ceil(24 / n);
    const long = [];
    for (let t = -turns; t <= turns; t++) for (let i = 0; i < n; i++) long.push(copy(keys[i], t));
    smoothHandles(long);
    // The handles outside reach as far as the ones inside.
    keys.forEach((k, i) => { const { f, v, hr } = long[turns * n + i]; if (isAuto(k)) tilt(keys, i, (hr[1] - v) / (hr[0] - f)); });
    return keys;
  }
  const last = keys.length - 1;
  const flat = (i) => {
    if (i === 0 || i === last) return ends !== 'LINEAR';
    if (!clamps(keys[i])) return false;
    const [down, up] = [keys[i - 1].v - keys[i].v, keys[i + 1].v - keys[i].v];
    return (down <= 0 && up <= 0) || (down >= 0 && up >= 0);
  };
  const open = keys.map((k, i) => isAuto(k) && !flat(i));
  // From one key that stands to the next. A vector handle that looks into the stretch is worked out with it, and so is an automatic one at an end of the curve.
  const joins = (i, side) => i >= 0 && i <= last && !isAuto(keys[i]) && (kind(keys[i], side) === 'VECTOR' || ((i === 0 || i === last) && auto(kind(keys[i], side))));
  for (let i = 0; i <= last; i++) {
    if (!open[i] && (i === last || open[i + 1])) continue;
    const first = i;
    if (open[i]) while (open[i + 1]) i++;
    const [from, to] = open[first] ? [first - 1, i + 1] : [i, i + 1];
    const at = [joins(from, 'R'), joins(to, 'L')];
    if (open[first] || at[0] || at[1]) solveRun(keys, at[0] ? from : from + 1, at[1] ? to : to - 1, at);
  }
  return keys;
}
