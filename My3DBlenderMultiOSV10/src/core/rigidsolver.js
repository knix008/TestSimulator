// The world of rigid bodies, one step at a time: what touches is found where the bodies stand, pushes are passed around until the speeds at joints and
// touches are what they should be, then everything moves. Bodies that lie still long enough sleep until something wakes them.
import { across, restOf, rowsOf } from './rigidjoints.js';
import { boxAt, inertiaOf } from './rigidshapes.js';
import { Touch, meet, product, reachOf, turned } from './rigidtouch.js';

const { sqrt, abs, min, max, sin, cos, PI } = Math;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const FINE = 1.1920929e-7;
const PULL = 0.2;
const KEPT = 0.85; // of the last step's push
const SLOW = 0.2; // slower than this nothing bounces
const STILL = 2; // seconds
// How near two boxes come before the bodies count as touching: they then wake each other, and their points are sought.
const NEAR = 0.07;

export const matrixOf = ([x, y, z, w]) => {
  const s = 2 / (x * x + y * y + z * z + w * w);
  return [1 - (y * y + z * z) * s, (x * y - w * z) * s, (x * z + w * y) * s, (x * y + w * z) * s, 1 - (x * x + z * z) * s, (y * z - w * x) * s, (x * z - w * y) * s, (y * z + w * x) * s, 1 - (x * x + y * y) * s];
};
const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] + a[1] * b[3] + a[2] * b[0] - a[0] * b[2],
  a[3] * b[2] + a[2] * b[3] + a[0] * b[1] - a[1] * b[0], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
/** A turn by a speed for a time. */
function spun(q, w, h) {
  let l = sqrt(dot(w, w));
  if (l * h > PI / 4) l = PI / 4 / h;
  const k = l < 0.001 ? 0.5 * h - h * h * h * 0.020833333333 * l * l : sin(0.5 * l * h) / l;
  const r = qmul([w[0] * k, w[1] * k, w[2] * k, cos(l * h * 0.5)], q);
  const n = 1 / sqrt(r[0] * r[0] + r[1] * r[1] + r[2] * r[2] + r[3] * r[3]);
  return r.map((x) => x * n);
}

/**
 * A body: `mass` 0 stands still, or goes where it is put (`led`). `sleeps`: { linear, angular } speeds below which it may fall asleep, null for never.
 * `groups`: a mask; bodies meet when they share a bit.
 */
export function makeBody({ shape, at, q, mass = 0, led = false, friction = 0.5, bounce = 0, damping = 0.04, spin = 0.1, sleeps = null, asleep = false, groups = 1 }) {
  const inertia = mass ? inertiaOf(shape, mass) : null;
  const b = { shape, at: [...at], q: [...q], turn: matrixOf(q), v: [0, 0, 0], w: [0, 0, 0], light: mass ? 1 / mass : 0, inertia, easy: inertia ? inertia.map((x) => (x ? 1 / x : 0)) : [0, 0, 0], force: [0, 0, 0], led, friction, bounce, damping, spin, sleeps, groups, rest: 0, state: !mass ? 'STILL' : asleep ? 'TIRED' : 'AWAKE' };
  worldly(b);
  return b;
}
/** How easily it turns, about the axes of the world. */
function worldly(b) {
  const [r, e] = [b.turn, b.easy];
  const m = b.ease ??= new Float64Array(9);
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) m[i * 3 + k] = r[i * 3] * e[0] * r[k * 3] + r[i * 3 + 1] * e[1] * r[k * 3 + 1] + r[i * 3 + 2] * e[2] * r[k * 3 + 2];
}
/** What its own spin does to a body that is not round. */
function tumble(b, h) {
  const [r, I] = [b.turn, b.inertia];
  const w = [r[0] * b.w[0] + r[3] * b.w[1] + r[6] * b.w[2], r[1] * b.w[0] + r[4] * b.w[1] + r[7] * b.w[2], r[2] * b.w[0] + r[5] * b.w[1] + r[8] * b.w[2]];
  const m = [I[0] * w[0], I[1] * w[1], I[2] * w[2]];
  const f = cross(w, m).map((x) => x * h);
  const J = [
    I[0], (-w[2] * I[1] + m[2]) * h, (w[1] * I[2] - m[1]) * h,
    (w[2] * I[0] - m[2]) * h, I[1], (-w[0] * I[2] + m[0]) * h,
    (-w[1] * I[0] + m[1]) * h, (w[0] * I[1] - m[0]) * h, I[2],
  ];
  const [c0, c1, c2] = [[J[0], J[3], J[6]], [J[1], J[4], J[7]], [J[2], J[5], J[8]]];
  const x = cross(c1, c2);
  const det = dot(c0, x);
  if (!det) return [0, 0, 0];
  const s = [dot(f, x) / det, dot(c0, cross(f, c2)) / det, dot(c0, cross(c1, f)) / det];
  return turned(r, s.map((v) => -v));
}

/** { bodies, joints: { a, b, at, turn, settings, breaking, rounds }, apart: [[a, b]] who never meet }. */
export class RigidWorld {
  constructor({ bodies, joints = [], apart = [], gravity = [0, 0, -9.81], rounds = 10, split = false }) {
    Object.assign(this, { bodies, gravity, rounds, split });
    bodies.forEach((b, i) => { b.index = i; });
    this.touches = new Map();
    this.apart = new Set(apart.map(([a, b]) => this.key(a, b)));
    this.joints = joints.map((j) => {
      const away = (b) => { const t = b.turn; const d = sub(j.at, b.at); const back = [t[0], t[3], t[6], t[1], t[4], t[7], t[2], t[5], t[8]]; return [turned(back, d), product(back, j.turn)]; };
      const [[pa, fa], [pb, fb]] = [away(j.a), away(j.b)];
      const made = { ...j, pa, fa, pb, fb, rounds };
      made.rest = restOf(made);
      return made;
    });
  }

  key(a, b) { return a.index < b.index ? a.index * 65536 + b.index : b.index * 65536 + a.index; }

  step(h) {
    if (!(h > 0)) return;
    const { bodies } = this;
    for (const b of bodies) {
      if (!b.light) continue;
      const awake = b.state !== 'ASLEEP';
      if (awake) { const [k, s] = [(1 - b.damping) ** h, (1 - b.spin) ** h]; for (let i = 0; i < 3; i++) { b.v[i] *= k; b.w[i] *= s; } }
      b.push = awake ? [0, 1, 2].map((i) => (this.gravity[i] + b.force[i] * b.light) * h) : [0, 0, 0];
    }
    const pairs = this.meetings(h);
    this.islands(pairs);
    this.solve(h);
    for (const b of bodies) {
      if (!b.light || b.state === 'ASLEEP') continue;
      for (let i = 0; i < 3; i++) b.at[i] += b.v[i] * h;
      b.q = spun(b.q, b.w, h);
      b.turn = matrixOf(b.q);
      worldly(b);
    }
    for (const b of bodies) {
      if (!b.light || !b.sleeps || b.state === 'ASLEEP') continue;
      if (dot(b.v, b.v) < b.sleeps.linear ** 2 && dot(b.w, b.w) < b.sleeps.angular ** 2) b.rest += h; else { b.rest = 0; b.state = 'AWAKE'; }
      if (b.state !== 'TIRED') b.state = b.rest > STILL ? 'TIRED' : 'AWAKE';
    }
  }

  /** Every two bodies whose boxes meet, with the points they touch at. */
  meetings(h) {
    const { bodies } = this;
    // A body that moves also takes in where it will be after the step.
    const list = bodies.map((b) => {
      const box = boxAt(b.shape, b.at, b.turn);
      if (b.light && b.state !== 'ASLEEP' && h) {
        const q = spun(b.q, b.w, h);
        const next = boxAt(b.shape, [0, 1, 2].map((i) => b.at[i] + b.v[i] * h), matrixOf(q));
        for (let i = 0; i < 3; i++) { box.lo[i] = min(box.lo[i], next.lo[i]); box.hi[i] = max(box.hi[i], next.hi[i]); }
      }
      return { b, lo: box.lo.map((x) => x - NEAR), hi: box.hi.map((x) => x + NEAR) };
    });
    const sorted = [...list].sort((x, y) => x.lo[0] - y.lo[0] || x.b.index - y.b.index);
    const pairs = [];
    const idle = (b) => !b.light && !b.led ? true : b.state === 'ASLEEP';
    for (let i = 0; i < sorted.length; i++) {
      const x = sorted[i];
      for (let k = i + 1; k < sorted.length && sorted[k].lo[0] <= x.hi[0]; k++) {
        const y = sorted[k];
        if (!x.b.light && !y.b.light) continue;
        if (x.lo[1] > y.hi[1] || x.hi[1] < y.lo[1] || x.lo[2] > y.hi[2] || x.hi[2] < y.lo[2] || !(x.b.groups & y.b.groups)) continue;
        const [a, b] = x.b.index < y.b.index ? [x.b, y.b] : [y.b, x.b];
        if (this.apart.has(this.key(a, b))) continue;
        pairs.push([a, b]);
      }
    }
    pairs.sort(([a, b], [c, d]) => a.index - c.index || b.index - d.index);
    const now = new Map();
    for (const [a, b] of pairs) {
      const key = this.key(a, b);
      const was = this.touches.get(key);
      if (idle(a) && idle(b)) { if (was) now.set(key, was); continue; }
      const parts = (x) => (x.shape.kind === 'COMPOUND' ? x.shape.children : [null]);
      const touches = was ?? parts(a).flatMap((p, i) => parts(b).map((q, k) => ({ p, q, i, k, touch: new Touch(a, b, reachOf(p?.shape ?? a.shape, q?.shape ?? b.shape)) })));
      const place = (x, part) => { if (!part) return x; const d = turned(x.turn, part.at); return { shape: part.shape, at: [x.at[0] + d[0], x.at[1] + d[1], x.at[2] + d[2]], turn: product(x.turn, part.turn) }; };
      for (const t of touches) meet(place(a, t.p), place(b, t.q), t.touch);
      now.set(key, touches);
    }
    this.touches = now;
    return pairs;
  }

  /** Bodies that are close or joined fall asleep and wake together. */
  islands(pairs) {
    const { bodies } = this;
    const root = bodies.map((_, i) => i);
    const find = (i) => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
    const unite = (a, b) => { if (a.light && b.light) root[find(a.index)] = find(b.index); };
    for (const [a, b] of pairs) unite(a, b);
    for (const j of this.joints) if (!j.broken) unite(j.a, j.b);
    const stirred = new Set();
    for (const b of bodies) if (b.light && (b.state === 'AWAKE' || !b.sleeps)) stirred.add(find(b.index));
    for (const b of bodies) {
      if (!b.light || !b.sleeps) continue;
      if (stirred.has(find(b.index))) { if (b.state === 'ASLEEP') { b.state = 'TIRED'; b.rest = 0; } } else if (b.state !== 'ASLEEP') { b.state = 'ASLEEP'; b.v = [0, 0, 0]; b.w = [0, 0, 0]; }
    }
    // What is led about wakes what it touches.
    for (const list of this.touches.values()) for (const { touch } of list) if (touch.points.length) for (const [a, b] of [[touch.a, touch.b], [touch.b, touch.a]]) if (a.led && b.light && b.state === 'ASLEEP') { b.state = 'AWAKE'; b.rest = 0; }
  }

  solve(h) {
    const fps = 1 / h;
    for (const b of this.bodies) {
      b.dv = [0, 0, 0]; b.dw = [0, 0, 0]; b.pv = [0, 0, 0]; b.pw = [0, 0, 0];
      if (!b.light) { b.push = [0, 0, 0]; b.twist = [0, 0, 0]; } else b.twist = b.state === 'ASLEEP' ? [0, 0, 0] : tumble(b, h);
      b.heavy = !b.light || b.state === 'ASLEEP';
    }
    const ease = (b, n) => { const m = b.ease; return b.heavy ? [0, 0, 0] : [m[0] * n[0] + m[1] * n[1] + m[2] * n[2], m[3] * n[0] + m[4] * n[1] + m[5] * n[2], m[6] * n[0] + m[7] * n[1] + m[8] * n[2]]; };
    const speed = (r) => { const { a, b, n, ta, tb } = r; let s = 0; for (let i = 0; i < 3; i++) s += n[i] * (a.v[i] + a.push[i] - b.v[i] - b.push[i]) + ta[i] * (a.w[i] + a.twist[i]) + tb[i] * (b.w[i] + b.twist[i]); return s; };
    const row = (a, b, n, ta, tb) => { const r = { a, b, n, ta, tb, ea: ease(a, ta), eb: ease(b, tb), ma: a.heavy ? 0 : a.light, mb: b.heavy ? 0 : b.light, push: 0, deep: 0, sunk: 0, lo: 0, hi: 0, want: 0 }; const sum = (r.ma + r.mb) * dot(n, n) + dot(r.ea, ta) + dot(r.eb, tb); r.k = sum > FINE ? 1 / sum : 0; return r; };
    const apply = (r, d) => { const { a, b, n, ea, eb, ma, mb } = r; for (let i = 0; i < 3; i++) { a.dv[i] += n[i] * ma * d; a.dw[i] += ea[i] * d; b.dv[i] -= n[i] * mb * d; b.dw[i] += eb[i] * d; } };
    const resolve = (r) => {
      const { a, b, n, ta, tb } = r;
      let s = 0;
      for (let i = 0; i < 3; i++) s += n[i] * (a.dv[i] - b.dv[i]) + ta[i] * a.dw[i] + tb[i] * b.dw[i];
      const sum = min(r.hi, max(r.lo, r.push + r.want - s * r.k));
      const d = sum - r.push;
      r.push = sum;
      if (d) apply(r, d);
    };

    const held = [];
    for (const j of this.joints) {
      if (j.broken || (j.a.heavy && j.b.heavy)) continue;
      const rows = rowsOf(j, fps).map((x) => {
        const r = row(j.a, j.b, x.la ?? [0, 0, 0], x.aa, x.ab);
        const most = j.breaking ?? Infinity;
        r.lo = max(x.lo, -most); r.hi = min(x.hi, most);
        r.want = (x.want - speed(r)) * r.k;
        return r;
      });
      held.push({ j, rows, rounds: j.own ?? this.rounds });
    }

    const contacts = [];
    const rubs = [];
    for (const list of this.touches.values()) for (const { touch } of list) {
      const { a, b } = touch;
      if (a.heavy && b.heavy) continue;
      const friction = min(10, max(-10, a.friction * b.friction));
      const bounce = a.bounce * b.bounce;
      for (const p of touch.points) {
        const n = p.normal;
        const pa = turned(a.turn, p.a);
        const pb = turned(b.turn, p.b);
        const r = row(a, b, n, cross(pa, n), cross(n, pb));
        const rel = (push) => [0, 1, 2].map((i) => a.v[i] - b.v[i] + (push ? a.push[i] - b.push[i] : 0));
        const at = (push) => { const v = rel(push); const [wa, wb] = [cross(push ? [0, 1, 2].map((i) => a.w[i] + a.twist[i]) : a.w, pa), cross(push ? [0, 1, 2].map((i) => b.w[i] + b.twist[i]) : b.w, pb)]; return [0, 1, 2].map((i) => v[i] + wa[i] - wb[i]); };
        const now = dot(n, at(false));
        const back = abs(now) < SLOW ? 0 : max(0, bounce * -now);
        r.push = p.push * KEPT;
        if (r.push) apply(r, r.push);
        let want = back - speed(r);
        let sunk = 0;
        if (p.distance > 0) want -= p.distance * fps; else sunk = -p.distance * PULL * fps;
        r.want = want * r.k;
        // What is sunk deep comes out apart from the speeds.
        if (this.split && p.distance < -0.04) r.deep = sunk * r.k; else r.want += sunk * r.k;
        r.lo = 0; r.hi = 1e10;
        r.point = p;
        const v = at(true);
        const along = dot(v, n);
        let t = [0, 1, 2].map((i) => v[i] - n[i] * along);
        const l = dot(t, t);
        t = l > FINE ? t.map((x) => x / sqrt(l)) : across(n)[0];
        const f = row(a, b, t, cross(pa, t), cross(t, pb));
        f.want = -speed(f) * f.k;
        f.friction = friction;
        f.on = r;
        contacts.push(r);
        rubs.push(f);
      }
    }

    if (this.split) for (let i = 0; i < this.rounds; i++) for (const r of contacts) {
      if (!r.deep) continue;
      const { a, b, n, ta, tb, ea, eb, ma, mb } = r;
      let s = 0;
      for (let k = 0; k < 3; k++) s += n[k] * (a.pv[k] - b.pv[k]) + ta[k] * a.pw[k] + tb[k] * b.pw[k];
      const sum = max(0, r.sunk + r.deep - s * r.k);
      const d = sum - r.sunk;
      r.sunk = sum;
      for (let k = 0; k < 3; k++) { a.pv[k] += n[k] * ma * d; a.pw[k] += ea[k] * d; b.pv[k] -= n[k] * mb * d; b.pw[k] += eb[k] * d; }
    }
    const most = max(this.rounds, ...held.map((x) => x.rounds));
    for (let i = 0; i < most; i++) {
      for (const { rows, rounds } of held) if (i < rounds) for (const r of rows) resolve(r);
      if (i >= this.rounds) continue;
      for (const r of contacts) resolve(r);
      for (const f of rubs) { const push = f.on.push; if (push > 0) { f.lo = -f.friction * push; f.hi = f.friction * push; resolve(f); } }
    }
    for (const r of contacts) r.point.push = r.push;
    for (const { j, rows } of held) if (j.breaking != null && rows.some((r) => abs(r.push) >= j.breaking)) j.broken = true;
    for (const b of this.bodies) {
      if (b.heavy) continue;
      for (let i = 0; i < 3; i++) { b.v[i] += b.dv[i] + b.push[i]; b.w[i] += b.dw[i] + b.twist[i]; }
      if (this.split && (b.pv.some(Boolean) || b.pw.some(Boolean))) {
        for (let i = 0; i < 3; i++) b.at[i] += b.pv[i] * h;
        b.q = spun(b.q, b.pw.map((x) => x * 0.1), h);
      }
    }
  }
}
