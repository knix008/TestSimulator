// A surface as cloth: its vertices as points, with threads along the edges and across the corners between them, pushed and drawn about and settled
// by a few rounds of bringing every thread back to its length. Behind the cloth brush and filter, and behind pose and boundary brushes that work
// through cloth. Everything lies in flat lists, as a wide brush has hundreds of thousands of threads.
import { IndexSet } from './indexset.js';

const STEP = 0.01;
const ROUNDS = 5;
const GIVE = 0.3; // how much of what a thread is too long or too short by each of its ends makes up for at once

/**
 * The threads of a whole mesh, worked out a part at a time: between a vertex and its neighbours, and between the neighbours themselves, which keeps
 * a sheet from shearing and folding. Those of `v` are start[v] … start[v + 1] − 1 of `a` and `b`; each belongs to one vertex only.
 */
export function* threadSteps(live, slice = 4096) {
  const links = live.links();
  if (links.threads) return links.threads;
  const { start: from, list } = links;
  const n = live.vertCount;
  const start = new Int32Array(n + 1);
  let a = new Int32Array(n * 6 + 64);
  let b = new Int32Array(n * 6 + 64);
  let count = 0;
  const put = (p, q) => {
    if (count === a.length) { const more = [a, b].map((x) => { const y = new Int32Array(x.length * 2); y.set(x); return y; }); [a, b] = more; }
    a[count] = p;
    b[count++] = q;
  };
  const linked = (p, q) => { for (let i = from[p]; i < from[p + 1]; i++) if (list[i] === q) return true; return false; };
  for (let v = 0; v < n; v++) {
    if (v % slice === slice - 1) yield v / n;
    start[v] = count;
    const end = from[v + 1];
    for (let i = from[v]; i < end; i++) if (list[i] > v) put(v, list[i]);
    for (let i = from[v]; i < end; i++) {
      const p = list[i];
      for (let j = i + 1; j < end; j++) {
        const q = list[j];
        if (p === q || linked(p, q)) continue;
        // Two vertices with several neighbours in common are tied by the first of them.
        let first = true;
        for (let k = from[p]; first && k < from[p + 1]; k++) if (list[k] < v && linked(list[k], q)) first = false;
        if (first) put(p, q);
      }
    }
  }
  start[n] = count;
  links.threads = { start, a: a.slice(0, count), b: b.slice(0, count) };
  return links.threads;
}

export function threadsOf(live) { const steps = threadSteps(live); for (;;) { const { done, value } = steps.next(); if (done) return value; } }

export class ClothSheet {
  /** `soft`: how much it springs back to its shape, 0 to 1. `colliders`: other surfaces, as LiveMesh in this object's space. */
  constructor(live, { mass = 1, damping = 0.01, soft = 0, colliders = [] } = {}) {
    Object.assign(this, { live, mass: Math.max(0.01, mass), damping, soft, colliders });
    const n = live.vertCount;
    // It goes on from its own places, whatever is done to the mesh between two steps.
    this.pos = live.pos.slice(0, n * 3);
    this.prev = this.pos.slice();
    this.force = new Float64Array(n * 3);
    this.free = new Float64Array(n); // how far each vertex may move, 0 to 1
    this.grip = new Float64Array(n); // how much the threads there count
    this.active = new IndexSet(n);
    this.threads = threadsOf(live);
    // This long list goes from one sheet to the next.
    const { kept } = this.threads;
    this.threads.kept = null;
    this.rest = kept ?? new Float64Array(this.threads.a.length);
    this.tied = new Uint8Array(n); // vertices whose threads are in the sheet
    this.shape = soft > 0 ? live.pos.slice(0, n * 3) : null;
    this.goals = null;
    this.aimed = new IndexSet(n);
    this.grown = null; // how much longer the threads at single vertices are
    // Only what moves is worked on: vertices that stir, and the threads that reach them. What lies still stays still, as the threads there are
    // as long as they should be; a vertex is stirred when something moves it by more than a trace, and rests when it stops.
    this.stirred = new Uint8Array(n);
    this.near = new Uint8Array(n); // stirred, or next to what is: the vertices whose threads may be worked on
    this.moving = new IndexSet(n);
    this.ring = live.links();
    const { box } = live;
    this.trace = 1e-9 * Math.max(1e-6, box[3] - box[0], box[4] - box[1], box[5] - box[2]);
  }

  /** From now on a vertex is worked on. */
  stir(v) {
    if (this.stirred[v]) return;
    this.stirred[v] = 2; // 2: since the last step, so it moves at least once more
    this.moving.add(v);
    const { near } = this;
    const { start, list } = this.ring;
    near[v] = 1;
    for (let i = start[v]; i < start[v + 1]; i++) near[list[i]] = 1;
  }

  /** Brings vertices into the sheet with their threads, as long as these are now. */
  take(verts, free, grip = () => 1) {
    const { live, active, tied, rest, threads, pos } = this;
    const { start, list } = live.links();
    const tie = (v) => {
      if (tied[v]) return;
      tied[v] = 1;
      for (let i = threads.start[v]; i < threads.start[v + 1]; i++) {
        const p = threads.a[i] * 3, q = threads.b[i] * 3;
        const x = pos[p] - pos[q], y = pos[p + 1] - pos[q + 1], z = pos[p + 2] - pos[q + 2];
        rest[i] = Math.sqrt(x * x + y * y + z * z);
      }
    };
    for (const v of verts) {
      this.grip[v] = grip(v);
      this.free[v] = this.grip[v] ? free(v) : 0;
      if (active.add(v)) { tie(v); for (let i = start[v]; i < start[v + 1]; i++) tie(list[i]); }
    }
  }

  /** Lets go of everything until it is taken in again. */
  let() { this.free.fill(0); this.grip.fill(0); }

  /** The sheet is done with. */
  finish() { this.threads.kept = this.rest; }

  /** Pushes a vertex for the next step: a force of 1 moves a mass of 1 by a hundredth. */
  push(v, x, y, z) { const { force, mass } = this; const k = 1 / mass; force[v * 3] += x * k; force[v * 3 + 1] += y * k; force[v * 3 + 2] += z * k; if (x || y || z) this.stir(v); }

  /** Draws a vertex to a place until release(), with a strength from 0 to 1. */
  aim(v, x, y, z, strength = 1) {
    const goals = (this.goals ??= new Float64Array(this.free.length * 3));
    goals[v * 3] = x; goals[v * 3 + 1] = y; goals[v * 3 + 2] = z;
    (this.pulls ??= new Float64Array(this.free.length))[v] = strength;
    this.aimed.add(v);
    this.stir(v);
  }

  release() { this.aimed.clear(); }

  /** Makes the threads at a vertex longer by a length, or shorter. */
  stretch(v, by) { const grown = (this.grown ??= new Float64Array(this.free.length)); grown[v] += by; if (by) this.stir(v); }

  /** One step in time: the threads pull first, then everything goes on as it went before and where it is pushed. */
  step() {
    const { pos, prev, force, free, grip, shape, soft, grown, goals, pulls, aimed, rest, tied, stirred, near, moving, trace, threads: { start, a, b } } = this;
    const before = this.colliders.length ? pos.slice() : null;
    const first = this.pinned ? this.first ??= this.prev.slice() : null; // the edge of the area is held where it was
    const n = free.length;
    for (const v of aimed) this.stir(v);
    const w = (this.weight ??= new Float64Array(n));
    for (let v = 0; v < n; v++) w[v] = free[v] * grip[v];
    const was = (this.was ??= new Float64Array(n * 3));
    const stirring = moving.items();
    for (let i = 0; i < stirring.length; i++) for (let o = stirring[i] * 3, end = o + 3; o < end; o++) was[o] = pos[o];
    for (let round = 0; round < ROUNDS; round++) {
      for (let v = 0; v < n; v++) {
        if (!near[v] || !tied[v]) continue;
        const f = w[v];
        if (f && stirred[v]) {
          const o = v * 3;
          if (shape) for (let k = o; k < o + 3; k++) { const d = shape[k] - pos[k]; pos[k] += d * soft * GIVE * f; shape[k] -= d * (1 - soft) * GIVE; }
          if (first && grip[v] < 1) for (let k = o; k < o + 3; k++) pos[k] += (first[k] - pos[k]) * (1 - grip[v]) * GIVE * f;
          if (goals && aimed.at[v]) for (let k = o; k < o + 3; k++) pos[k] += (goals[k] - pos[k]) * pulls[v] * GIVE * f;
        }
        for (let i = start[v], end = start[v + 1]; i < end; i++) {
          const A = a[i], B = b[i];
          const sa = stirred[A], sb = stirred[B];
          if (!sa && !sb) continue;
          const p = A * 3, q = B * 3;
          const px = pos[p], py = pos[p + 1], pz = pos[p + 2], qx = pos[q], qy = pos[q + 1], qz = pos[q + 2];
          const x = qx - px, y = qy - py, z = qz - pz;
          const l = Math.sqrt(x * x + y * y + z * z + 1e-30);
          const want = grown ? rest[i] + (grown[A] + grown[B]) / 2 : rest[i];
          const k = (1 - want / l) * GIVE;
          const ka = k * w[A], kb = k * w[B];
          pos[p] = px + x * ka; pos[p + 1] = py + y * ka; pos[p + 2] = pz + z * ka;
          pos[q] = qx - x * kb; pos[q + 1] = qy - y * kb; pos[q + 2] = qz - z * kb;
          if (!sa && Math.abs(ka) * l > trace) this.stir(A);
          if (!sb && Math.abs(kb) * l > trace) this.stir(B);
        }
      }
    }
    const keep = 1 - this.damping;
    const all = moving.items().slice();
    this.went = all; // what show() has to give the mesh: the rest moved by less than a trace, or not at all
    for (let i = 0; i < all.length; i++) {
      const v = all[i];
      const f = free[v];
      let still = stirred[v] === 1 && !aimed.at[v];
      stirred[v] = 1;
      for (let o = v * 3, end = o + 3; o < end; o++) {
        const x = pos[o];
        const went = (x - prev[o]) * keep + force[o] * STEP;
        pos[o] = x + went * f;
        if (still && (Math.abs(went * f) > trace || Math.abs(x - was[o]) > trace)) still = false;
        prev[o] = x;
        force[o] = 0;
      }
      if (still) this.calm(v);
    }
    if (before) this.collide(before);
  }

  /** A vertex that came to rest is left alone until something moves it again. */
  calm(v) {
    const { stirred, near, moving } = this;
    stirred[v] = 0;
    moving.delete(v);
    const { start, list } = this.ring;
    // What is next to it stays worked on while anything round it still moves.
    const keepNear = (u) => { if (stirred[u]) return true; for (let i = start[u]; i < start[u + 1]; i++) if (stirred[list[i]]) return true; return false; };
    near[v] = keepNear(v) ? 1 : 0;
    for (let i = start[v]; i < start[v + 1]; i++) near[list[i]] = keepNear(list[i]) ? 1 : 0;
  }

  /** Gives the mesh the places of what may move, along the axes that are not locked, and names those vertices in `moved`. */
  show(moved, { lockX = false, lockY = false, lockZ = false } = {}) {
    const { live, pos, free } = this;
    const active = this.went ?? this.active.items();
    const to = live.pos;
    for (let i = 0; i < active.length; i++) {
      const v = active[i];
      if (!free[v]) continue;
      const o = v * 3;
      if ((lockX || to[o] === pos[o]) && (lockY || to[o + 1] === pos[o + 1]) && (lockZ || to[o + 2] === pos[o + 2])) continue;
      if (!lockX) to[o] = pos[o];
      if (!lockY) to[o + 1] = pos[o + 1];
      if (!lockZ) to[o + 2] = pos[o + 2];
      moved.add(v);
    }
  }

  /** A vertex that went through another surface stops on it and slides along it, slowed by rubbing. */
  collide(before) {
    const { pos, active, prev } = this;
    const gap = 0.002;
    for (const other of this.colliders) for (const v of active) {
      const o = v * 3;
      const from = [before[o], before[o + 1], before[o + 2]];
      const d = [pos[o] - from[0], pos[o + 1] - from[1], pos[o + 2] - from[2]];
      const l = Math.hypot(...d);
      if (l < 1e-9) continue;
      const way = d.map((x) => x / l);
      const hit = other.raycast(from, way);
      if (!hit || hit.distance > l + gap) continue;
      const side = hit.normal[0] * way[0] + hit.normal[1] * way[1] + hit.normal[2] * way[2] > 0 ? -1 : 1;
      const n = hit.normal.map((x) => x * side);
      const left = d.map((x, k) => x - way[k] * hit.distance);
      const into = left[0] * n[0] + left[1] * n[1] + left[2] * n[2];
      for (let k = 0; k < 3; k++) { pos[o + k] = hit.point[k] + n[k] * gap + (left[k] - n[k] * into) * 0.5; prev[o + k] = pos[o + k]; }
    }
  }
}
