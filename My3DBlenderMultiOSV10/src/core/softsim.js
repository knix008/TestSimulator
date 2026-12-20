// A soft body over time: points of mass held to a goal and to each other by springs, stepped by Heun's method with steps that shorten where the two looks at a step disagree.

import { holdEdges, holdFaces, holdPoints, nearWalls, placeWall } from './softcontact.js';

/** How hard a spring of share `s` (0…1) pulls: nothing at 0, without end at 1. */
const hard = (s) => 1 / (1 - Math.min(0.999, Math.max(0, s))) - 1;

/** The springs of a mesh: along its edges, across its quads (`quads`) and from each corner to those two edges away (`bend`). */
export function softSprings(x, faces, edges, { quads = false, bend = false } = {}) {
  const n = x.length / 3; const out = []; const apart = (a, b) => Math.hypot(x[a * 3] - x[b * 3], x[a * 3 + 1] - x[b * 3 + 1], x[a * 3 + 2] - x[b * 3 + 2]);
  const beside = Array.from({ length: n }, () => []); const add = (a, b, kind) => out.push({ a, b, kind, rest: apart(a, b) });
  for (const [a, b] of edges) { add(a, b, 'EDGE'); beside[a].push(b); beside[b].push(a); }
  if (quads) for (const f of faces) if (f.length === 4) for (const i of [0, 1]) { const a = f[i], b = f[i + 2]; add(a, b, 'SHEAR'); beside[a].push(b); beside[b].push(a); }
  // One for every way round: corners that two others both lead to are held twice.
  if (bend) for (let a = 0; a < n; a++) for (const m of beside[a]) for (const b of beside[m]) if (b > a) add(a, b, 'BEND');
  return out;
}

export class SoftSheet {
  /** `x`: where the corners are (flat, world). `weights`: { goal, mass, spring } from vertex groups, each null or a number for a corner. */
  constructor({ x, faces, edges, set, weights = {} }) {
    const n = (this.n = x.length / 3); this.set = set; this.faces = faces; this.x = Float64Array.from(x); this.v = new Float64Array(n * 3); this.from = Float64Array.from(x); this.to = Float64Array.from(x);
    const given = weights.goal; const span = set.goalMax - set.goalMin;
    this.goal = Float64Array.from({ length: n }, (_, i) => (set.useGoal ? set.goalMin + span * set.goal * (given ? given[i] : 1) : 0));
    this.mass = Float64Array.from({ length: n }, (_, i) => set.mass * (weights.mass ? weights.mass[i] : 1)); this.share = weights.spring ?? null;
    this.springs = set.useEdges ? softSprings(x, faces, edges, { quads: set.stiffQuads, bend: set.bend > 0 }) : [];
    this.balls = set.selfCollision && this.springs.length ? this.ballSizes() : null;
    if (set.springLength > 0) for (const s of this.springs) s.rest *= set.springLength / 100;
    this.f = new Float64Array(n * 3); this.keep = Object.fromEntries(['x', 'v', 'dx', 'dv'].map((k) => [k, new Float64Array(n * 3)])); this.steps = 0; this.hold = new Float64Array(n); this.span = new Float64Array(6); this.deep = false;
  }
  /** A ball round each point that has springs, sized by itself or by the lengths of those springs. */
  ballSizes() {
    const { ballMode: mode, ballSize } = this.set; const least = new Float64Array(this.n).fill(Infinity), most = new Float64Array(this.n), sum = new Float64Array(this.n), count = new Uint32Array(this.n); this.tied = new Set();
    for (const s of this.springs) { this.tied.add(s.a * this.n + s.b); this.tied.add(s.b * this.n + s.a); if (s.kind === 'BEND') continue; for (const i of [s.a, s.b]) { least[i] = Math.min(least[i], s.rest); most[i] = Math.max(most[i], s.rest); sum[i] += s.rest; count[i]++; } }
    return Float64Array.from({ length: this.n }, (_, i) => (!count[i] ? 0 : mode === 'MANUAL' ? ballSize : ballSize * { AVERAGE: sum[i] / count[i], MINIMAL: least[i], MAXIMAL: most[i], MINMAX: (least[i] + most[i]) / 2 }[mode]));
  }
  /** Balls that overlap push each other apart and come to move alike. */
  part() {
    const { n, x, v, f, balls, tied, set } = this; const order = this.order ??= Uint32Array.from({ length: n }, (_, i) => i); let widest = 0; for (let i = 0; i < n; i++) widest = Math.max(widest, balls[i]);
    order.sort((a, b) => x[a * 3] - x[b * 3] || a - b);
    for (let p = 0; p < n; p++) {
      const i = order[p]; if (!balls[i]) continue;
      for (let q = p + 1; q < n; q++) {
        const j = order[q]; const a = i * 3, b = j * 3; const dx = x[a] - x[b]; if (-dx > balls[i] + widest) break; if (!balls[j] || tied.has(i * n + j)) continue;
        const reach = balls[i] + balls[j]; const dy = x[a + 1] - x[b + 1], dz = x[a + 2] - x[b + 2]; const l = Math.sqrt(dx * dx + dy * dy + dz * dz); if (l >= reach || l < 1e-9) continue;
        const damp = set.ballDamp / 2; const k = (set.ballStiff * (1 / l + l / (reach * reach) - 2 / reach) * (1 - set.ballDamp)) / l;
        for (let c = 0; c < 3; c++) { const push = k * (c === 0 ? dx : c === 1 ? dy : dz), along = damp * (v[b + c] - v[a + c]); f[a + c] += push + along * this.mass[i]; f[b + c] -= push + along * this.mass[j]; }
      }
    }
  }
  /** More than a twentieth off their rest, springs give in by the share `plastic`. */
  giveIn() {
    const p = this.set.plastic / 100; if (!p) return; const { x } = this;
    for (const s of this.springs) { const d = Math.hypot(x[s.a * 3] - x[s.b * 3], x[s.a * 3 + 1] - x[s.b * 3 + 1], x[s.a * 3 + 2] - x[s.b * 3 + 2]); if (Math.abs(d - s.rest) > 0.05 * d) s.rest += (d - s.rest) * p; }
  }
  /** The speed each point gains in a frame's time, where everything is now; `when` is how far the frame has gone. */
  pull(when, { gravity, field, fps, walls }) {
    const { n, x, v, f, set, from, to, mass } = this; const drag = 0.01 * set.friction;
    for (let i = 0; i < n; i++) {
      const p = i * 3; const m = mass[i];
      for (let k = 0; k < 3; k++) f[p + k] = gravity[k] * 0.001 * m - drag * v[p + k];
      if (field) { const e = field([x[p], x[p + 1], x[p + 2]], [v[p] * fps, v[p + 1] * fps, v[p + 2] * fps]); for (let k = 0; k < 3; k++) f[p + k] += (e[k] * (25 * drag - 0.01)) / fps; }
      if (set.useGoal && this.goal[i] > 0) {
        const g = this.goal[i]; const hold = hard(g ** 4 * set.goalSpring), loss = 0.01 * set.goalFriction;
        for (let k = 0; k < 3; k++) { const a = from[p + k], b = to[p + k]; f[p + k] += hold * (a + (b - a) * when - x[p + k]) + loss * (b - a - v[p + k]); }
      }
    }
    const pull = hard(set.pull), push = hard(set.push);
    for (const s of this.springs) {
      const a = s.a * 3, b = s.b * 3; const dx = x[b] - x[a], dy = x[b + 1] - x[a + 1], dz = x[b + 2] - x[a + 2]; const l = Math.sqrt(dx * dx + dy * dy + dz * dz); if (!(l > 1e-9)) continue;
      const k = (l > s.rest ? pull : push) * (s.kind === 'SHEAR' ? set.shear ** 2 : s.kind === 'BEND' ? set.bend : 1); const w = this.share ? ((this.share[s.a] + this.share[s.b]) / 2) ** 4 : 1;
      const speed = ((v[b] - v[a]) * dx + (v[b + 1] - v[a + 1]) * dy + (v[b + 2] - v[a + 2]) * dz) / l;
      const t = ((k * w * (l - s.rest)) / (s.rest || 1) + 0.01 * set.damping * speed) / l;
      f[a] += t * dx; f[a + 1] += t * dy; f[a + 2] += t * dz; f[b] -= t * dx; f[b + 1] -= t * dy; f[b + 2] -= t * dz;
    }
    if (set.aero) this.blow(field, fps);
    if (set.pressure) this.swell(set.pressure / fps ** 2);
    if (this.balls) this.part();
    if (walls?.length) { const choke = 0.01 * set.choke; this.hold.fill(0); for (const w of walls) placeWall(w, when); const close = nearWalls(walls, this.span); holdPoints(this, close, choke); if (set.edgeCollision) for (const w of close) holdEdges(this, w, choke); if (set.faceCollision) holdFaces(this, close); }
    for (let i = 0; i < n; i++) { const m = mass[i]; for (let k = i * 3; k < i * 3 + 3; k++) f[k] = m ? f[k] / m : 0; }
  }
  /** Air against the edges: across them, as the square of the speed they move at through it. In a scene with fields that speed counts half, and the wind is part of it. */
  blow(field, fps) {
    const { x, v, f } = this; const k = 0.0001 * this.set.aero; const mid = [0, 0, 0], speed = [0, 0, 0];
    for (const s of this.springs) {
      if (s.kind !== 'EDGE') continue; const a = s.a * 3, b = s.b * 3; const r = [v[a] + v[b], v[a + 1] + v[b + 1], v[a + 2] + v[b + 2]];
      if (field) { for (let i = 0; i < 3; i++) { mid[i] = (x[a + i] + x[b + i]) / 2; speed[i] = (r[i] * fps) / 2; } const e = field(mid, speed); for (let i = 0; i < 3; i++) r[i] = r[i] / 2 - (0.25 * e[i]) / fps; }
      const d = [x[b] - x[a], x[b + 1] - x[a + 1], x[b + 2] - x[a + 2]]; const l2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1; const t = (r[0] * d[0] + r[1] * d[1] + r[2] * d[2]) / l2;
      const p = [r[0] - t * d[0], r[1] - t * d[1], r[2] - t * d[2]]; const across = Math.hypot(...p), all = Math.hypot(...r); if (across < 1e-6 * all || !all) continue;
      const m = (k * all * all) / across; for (let i = 0; i < 3; i++) { f[a + i] -= m * p[i]; f[b + i] -= m * p[i]; }
    }
  }
  /** Air inside: each point is pushed along its normal. */
  swell(push) {
    const { x, f } = this; const out = (this.out ??= new Float64Array(this.n * 3)).fill(0);
    for (const q of this.faces) for (let i = 1; i + 1 < q.length; i++) {
      const a = q[0] * 3, b = q[i] * 3, c = q[i + 1] * 3; const ux = x[b] - x[a], uy = x[b + 1] - x[a + 1], uz = x[b + 2] - x[a + 2], vx = x[c] - x[a], vy = x[c + 1] - x[a + 1], vz = x[c + 2] - x[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; for (const p of [a, b, c]) { out[p] += nx; out[p + 1] += ny; out[p + 2] += nz; }
    }
    for (let p = 0; p < out.length; p += 3) { const l = Math.hypot(out[p], out[p + 1], out[p + 2]); if (l) for (let k = p; k < p + 3; k++) f[k] += (push * out[k]) / l; }
  }
  /** Points that are all goal go where the mesh goes. */
  nail(when) { const { x, v, from, to } = this; for (let i = 0; i < this.n; i++) if (this.goal[i] >= 0.999) for (let k = i * 3; k < i * 3 + 3; k++) { x[k] = from[k] + (to[k] - from[k]) * when; v[k] = to[k] - from[k]; } }
  /** How far the body reaches, as of its last move, taken back or not: what is far from that is not looked at. */
  measure() { const { x, span } = this; span.fill(Infinity, 0, 3); span.fill(-Infinity, 3); for (let i = 0; i < x.length; i++) { const k = i % 3; if (x[i] < span[k]) span[k] = x[i]; if (x[i] > span[k + 3]) span[k + 3] = x[i]; } }
  /** One frame: `to` is where the mesh itself is at its end. */
  frame(to, about) {
    const { x, v, f, keep, set, n } = this; this.from.set(this.to); this.to.set(to);
    // Counted in single precision: steps that fall short of the frame by a rounding are followed by one that is next to nothing, in which what is held is held again.
    const single = Math.fround; const longest = single(1 / Math.max(1, set.stepMin)), shortest = single(1 / Math.max(1, set.stepMax)); let done = 0, part = longest, rounds = 0; this.measure();
    while (done < 1 && rounds++ < 2000) {
      const h = part * set.speed; keep.x.set(x); keep.v.set(v); this.deep = false;
      this.pull(done, about); for (let i = 0; i < n * 3; i++) { keep.dv[i] = h * f[i]; v[i] += keep.dv[i]; keep.dx[i] = h * v[i]; x[i] += keep.dx[i]; }
      this.nail(done + part); this.measure();
      const was = this.deep; this.deep = false; this.pull(done, about); let off = 0;
      for (let i = 0; i < n * 3; i++) {
        const free = this.goal[(i / 3) | 0] < 0.999; const dv = h * f[i]; v[i] = keep.v[i] + (keep.dv[i] + dv) / 2; const dx = h * v[i];
        if (free) off = Math.max(off, set.autoStep ? Math.abs(keep.dv[i] - dv) : 0, Math.abs(keep.dx[i] - dx)); x[i] = keep.x[i] + (keep.dx[i] + dx) / 2;
      }
      if (about.walls?.length) for (let i = 0; i < n * 3; i++) v[i] *= 1 - this.hold[(i / 3) | 0];
      this.nail(done + part); this.measure();
      if (this.deep) off /= set.fuzzy;
      if (off > set.error && part > shortest) { part = Math.max(part / 2, shortest); x.set(keep.x); v.set(keep.v); continue; }
      done = single(done + part); part = Math.min(single(1 - done), longest, Math.max(shortest, single(off > set.error / 2 || was || this.deep ? part : part * 1.1)));
    }
    this.steps = rounds; this.giveIn();
  }
}
