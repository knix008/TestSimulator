// How near two convex shapes are, or how deep one is in the other: the closest points of their cores, grown by their margins, and where the cores
// themselves meet, the shortest way out of the whole shapes. What comes out points from the second shape to the first.
import { supportOf } from './rigidshapes.js';

const { sqrt, abs } = Math;
const TINY = 1e-6; // of a squared distance: closer than this is as close as it gets
const FINE = 1.1920929e-7;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const along = (a, b, t) => [a[0] + b[0] * t, a[1] + b[1] * t, a[2] + b[2] * t];

const local = [0, 0, 0];
/** The farthest point of a placed shape ({ shape, at, turn }) in a direction of the world; `margin` grows it. */
function far(p, x, y, z, margin) {
  const r = p.turn;
  const [a, b, c] = [r[0] * x + r[3] * y + r[6] * z, r[1] * x + r[4] * y + r[7] * z, r[2] * x + r[5] * y + r[8] * z];
  supportOf(p.shape)(p.shape, a, b, c, local);
  let [u, v, w] = local;
  if (margin) { const l = sqrt(a * a + b * b + c * c); if (l > 0) { u += (a / l) * margin; v += (b / l) * margin; w += (c / l) * margin; } }
  return [p.at[0] + r[0] * u + r[1] * v + r[2] * w, p.at[1] + r[3] * u + r[4] * v + r[5] * w, p.at[2] + r[6] * u + r[7] * v + r[8] * w];
}

/** The point of a triangle nearest to the origin, as shares of its corners; a share of 0 is a corner that does not count. */
function inTriangle(a, b, c) {
  const [ab, ac] = [sub(b, a), sub(c, a)];
  const [d1, d2] = [-dot(ab, a), -dot(ac, a)];
  if (d1 <= 0 && d2 <= 0) return [1, 0, 0];
  const [d3, d4] = [-dot(ab, b), -dot(ac, b)];
  if (d3 >= 0 && d4 <= d3) return [0, 1, 0];
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return [1 - v, v, 0]; }
  const [d5, d6] = [-dot(ab, c), -dot(ac, c)];
  if (d6 >= 0 && d5 <= d6) return [0, 0, 1];
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return [1 - w, 0, w]; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); return [0, 1 - w, w]; }
  const k = 1 / (va + vb + vc);
  return [1 - vb * k - vc * k, vb * k, vc * k];
}
/** 1: the origin is on the other side of the plane a b c than d; 0: on the same; −1: there is no telling. */
function beyond(a, b, c, d) {
  const n = cross(sub(b, a), sub(c, a));
  const [p, q] = [-dot(a, n), dot(sub(d, a), n)];
  return q * q < 1e-8 ? -1 : p * q < 0 ? 1 : 0;
}
const SIDES = [[0, 1, 2, 3], [0, 2, 3, 1], [0, 3, 1, 2], [1, 3, 2, 0]];
/** The nearest point of a simplex of { w, a, b }: drops what does not count and gives { v, a, b }; v null when it cannot be told. */
function nearest(s) {
  let share;
  if (s.length === 1) share = [1];
  else if (s.length === 2) {
    const v = sub(s[1].w, s[0].w);
    const t = -dot(v, s[0].w);
    const all = dot(v, v);
    share = t > 0 ? (t < all ? [1 - t / all, t / all] : [0, 1]) : [1, 0];
  } else if (s.length === 3) share = inTriangle(s[0].w, s[1].w, s[2].w);
  else {
    const out = SIDES.map(([i, j, k, l]) => beyond(s[i].w, s[j].w, s[k].w, s[l].w));
    if (out.includes(-1)) return null;
    if (!out.includes(1)) return { v: [0, 0, 0], full: true };
    let best = Infinity;
    SIDES.forEach(([i, j, k], at) => {
      if (!out[at]) return;
      const x = inTriangle(s[i].w, s[j].w, s[k].w);
      const p = [0, 1, 2].map((d) => s[i].w[d] * x[0] + s[j].w[d] * x[1] + s[k].w[d] * x[2]);
      const l = dot(p, p);
      if (l < best) { best = l; share = [0, 0, 0, 0]; share[i] = x[0]; share[j] = x[1]; share[k] = x[2]; }
    });
    if (!share) return null;
  }
  if (share.some((x) => !(x >= 0))) return null;
  const [v, a, b] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  s.forEach((x, i) => { if (share[i]) for (let k = 0; k < 3; k++) { v[k] += x.w[k] * share[i]; a[k] += x.a[k] * share[i]; b[k] += x.b[k] * share[i]; } });
  for (let i = s.length - 1; i >= 0; i--) if (!share[i]) { s[i] = s[s.length - 1]; s.pop(); share[i] = share[share.length - 1]; share.pop(); }
  return { v, a, b };
}

/** Two placed convex shapes: { normal, point (on the second), distance }, or null when they are farther apart than `reach`. */
export function nearConvex(one, two, reach) {
  // Near the origin numbers are finer.
  const mid = [0, 1, 2].map((k) => (one.at[k] + two.at[k]) / 2);
  const [A, B] = [{ ...one, at: sub(one.at, mid) }, { ...two, at: sub(two.at, mid) }];
  const [marginA, marginB] = [one.shape.margin, two.shape.margin];
  const margin = marginA + marginB;
  const most = (margin + reach) ** 2;
  let axis = [0, 1, 0];
  let square = 1e18;
  let found = null;
  const s = [];
  let [check, poor] = [false, false];
  for (let round = 0; round < 1000; round++) {
    const a = far(A, -axis[0], -axis[1], -axis[2], 0);
    const b = far(B, axis[0], axis[1], axis[2], 0);
    const w = sub(a, b);
    const delta = dot(axis, w);
    if (delta > 0 && delta * delta > square * most) return null;
    if (s.some((x) => { const d = sub(x.w, w); return dot(d, d) <= 1e-4; })) { check = true; poor = true; break; }
    if (square - delta <= square * TINY) { check = true; poor = true; break; }
    s.push({ w, a, b });
    const next = nearest(s);
    if (!next) { check = true; poor = true; break; }
    const l = dot(next.v, next.v);
    if (l < TINY) { axis = next.v; found = next.full ? found : next; check = !next.full; poor = true; break; }
    found = next;
    const was = square;
    square = l;
    axis = next.v;
    if (was - square <= FINE * was) { check = true; poor = true; break; }
    if (s.length === 4) break;
  }
  let out = null;
  if (check && found) {
    const l = dot(axis, axis);
    if (l > FINE * FINE) {
      const k = 1 / sqrt(l);
      const normal = [axis[0] * k, axis[1] * k, axis[2] * k];
      out = { normal, point: along(found.b, normal, marginB), distance: 1 / k - margin };
    }
  }
  if (!out || (poor && out.distance + margin < 0.001)) {
    const deep = wayOut(A, B, marginA, marginB);
    if (deep && (!out || deep.distance < out.distance)) out = deep;
  }
  if (!out || !(out.distance < 0 || out.distance ** 2 < most)) return null;
  out.point = [out.point[0] + mid[0], out.point[1] + mid[1], out.point[2] + mid[2]];
  return out;
}

const STARTS = [[0, 0, 1], [0, 1, 0], [1, 0, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1], [1, 0, 1]];
/** The shortest way out of two shapes that are in one another, margins and all. */
function wayOut(A, B, marginA, marginB) {
  const get = (d) => { const a = far(A, d[0], d[1], d[2], marginA); const b = far(B, -d[0], -d[1], -d[2], marginB); return { w: sub(a, b), a, b }; };
  const away = sub(B.at, A.at);
  const l = sqrt(dot(away, away));
  for (const start of [...(l > 1e-9 ? [away.map((x) => x / l), away.map((x) => -x / l)] : []), ...STARTS]) {
    const s = around(get, start);
    if (!s) continue;
    const got = expand(get, s);
    if (got) return got;
  }
  return null;
}
/** Four points of the difference of two shapes with the origin between them; null when it is outside. */
function around(get, start) {
  const s = [get(start)];
  let d = s[0].w.map((x) => -x);
  if (dot(d, d) < 1e-20) d = start.map((x) => -x);
  for (let i = 0; i < 64; i++) {
    const p = get(d);
    if (dot(p.w, d) < 0) return null;
    s.push(p);
    if (s.length === 2) {
      const ab = sub(s[0].w, s[1].w);
      d = cross(cross(ab, s[1].w.map((x) => -x)), ab);
      if (dot(d, d) < 1e-20) { const k = abs(ab[0]) < abs(ab[1]) ? (abs(ab[0]) < abs(ab[2]) ? 0 : 2) : abs(ab[1]) < abs(ab[2]) ? 1 : 2; const e = [0, 0, 0]; e[k] = 1; d = cross(ab, e); }
      continue;
    }
    if (s.length === 3) {
      const [c, b, a] = s;
      const n = cross(sub(b.w, a.w), sub(c.w, a.w));
      const o = a.w.map((x) => -x);
      if (dot(n, n) < 1e-24) { s.shift(); const ab = sub(s[0].w, s[1].w); d = cross(ab, Math.abs(ab[0]) < 0.6 * sqrt(dot(ab, ab)) ? [1, 0, 0] : [0, 1, 0]); continue; }
      const [ab, ac] = [sub(b.w, a.w), sub(c.w, a.w)];
      if (dot(cross(n, ac), o) > 0) { s.splice(1, 1); d = cross(cross(ac, o), ac); if (dot(d, d) < 1e-20) d = n; continue; }
      if (dot(cross(ab, n), o) > 0) { s.splice(0, 1); d = cross(cross(ab, o), ab); if (dot(d, d) < 1e-20) d = n; continue; }
      if (dot(n, o) >= 0) d = n; else { s.splice(0, 2, b, c); d = n.map((x) => -x); }
      continue;
    }
    const [dd, c, b, a] = s;
    const o = a.w.map((x) => -x);
    const side = (p1, p2, rest) => { let n = cross(sub(p1.w, a.w), sub(p2.w, a.w)); if (dot(n, sub(rest.w, a.w)) > 0) n = n.map((x) => -x); return n; };
    const faces = [[c, b, dd], [dd, c, b], [b, dd, c]];
    let out = null;
    for (const [p1, p2, rest] of faces) { const n = side(p1, p2, rest); if (dot(n, o) > 1e-14) { out = [p1, p2, n]; break; } }
    if (!out) return s;
    s.length = 0;
    s.push(out[0], out[1], a);
    // Wound so that the next plane looks towards the origin.
    if (dot(cross(sub(s[1].w, a.w), sub(s[0].w, a.w)), out[2]) < 0) s.splice(0, 2, out[1], out[0]);
    d = out[2];
  }
  return null;
}
function expand(get, s) {
  const pts = [...s];
  const face = (i, j, k) => {
    const n = cross(sub(pts[j].w, pts[i].w), sub(pts[k].w, pts[i].w));
    const l = sqrt(dot(n, n));
    if (l < 1e-14) return null;
    const unit = n.map((x) => x / l);
    return { v: [i, j, k], n: unit, d: dot(unit, pts[i].w) };
  };
  let faces = [];
  for (const [i, j, k, o] of [[0, 1, 2, 3], [0, 1, 3, 2], [0, 2, 3, 1], [1, 2, 3, 0]]) {
    let f = face(i, j, k);
    if (!f) return null;
    if (dot(f.n, sub(pts[o].w, pts[i].w)) > 0) f = face(i, k, j);
    faces.push(f);
  }
  let best = null;
  for (let round = 0; round < 255; round++) {
    best = faces.reduce((m, f) => (f.d < m.d ? f : m));
    const p = get(best.n);
    if (dot(p.w, best.n) - best.d <= 1e-4 * 0.01) break;
    if (pts.some((q) => { const d = sub(q.w, p.w); return dot(d, d) < 1e-16; })) break;
    const at = pts.push(p) - 1;
    const edges = new Map();
    const stay = [];
    for (const f of faces) {
      if (dot(f.n, p.w) - f.d <= 1e-12) { stay.push(f); continue; }
      for (let e = 0; e < 3; e++) { const [i, j] = [f.v[e], f.v[(e + 1) % 3]]; if (edges.has(`${j},${i}`)) edges.delete(`${j},${i}`); else edges.set(`${i},${j}`, [i, j]); }
    }
    const fresh = [...edges.values()].map(([i, j]) => face(i, j, at));
    if (!fresh.length || fresh.includes(null)) break;
    faces = [...stay, ...fresh];
  }
  const [i, j, k] = best.v;
  const foot = best.n.map((x) => x * best.d);
  // Where the nearest point lies within its face.
  const [a, b, c] = [pts[i], pts[j], pts[k]];
  const area = (p, q, r) => sqrt(dot(cross(sub(q, p), sub(r, p)), cross(sub(q, p), sub(r, p))));
  const share = [area(foot, b.w, c.w), area(foot, c.w, a.w), area(foot, a.w, b.w)];
  const all = share[0] + share[1] + share[2] || 1;
  const onA = [0, 1, 2].map((x) => (a.a[x] * share[0] + b.a[x] * share[1] + c.a[x] * share[2]) / all);
  return { normal: best.n.map((x) => -x), point: sub(onA, foot), distance: -best.d };
}
