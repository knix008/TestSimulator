// The two brushes that find their own region when a stroke begins. Pose: the part of the surface under the pointer turns about the
// place where it joins the rest, in one link or a chain of them. Boundary: the open edge nearest the pointer is bent, pulled or
// twisted together with the rings of faces behind it.
import { falloffCurve } from './brushes.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 1e-20 ? mul(a, 1 / l) : [0, 0, 0]; };
const at3 = (pos, v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];

/** A quaternion that turns one direction into another. */
function between(a, b) {
  const d = dot(a, b);
  if (d > 1 - 1e-12) return [0, 0, 0, 1];
  if (d < -1 + 1e-9) { const side = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]; return [...unit(cross(a, side)), 0]; }
  const c = cross(a, b);
  const q = [c[0], c[1], c[2], 1 + d];
  const l = Math.hypot(...q);
  return q.map((x) => x / l);
}
const aboutAxis = (axis, angle) => { const s = Math.sin(angle / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)]; };
const turnBy = (q, v) => { const u = [q[0], q[1], q[2]]; const t = mul(cross(u, v), 2); return add(add(v, mul(t, q[3])), cross(u, t)); };

/** Pairs that tie each separate piece to the nearest other one, when they come closer than `most`. */
function tiesBetween(stroke, most) {
  const { live, orig } = stroke;
  const { start, list } = live.links();
  const count = live.vertCount;
  const id = new Int32Array(count).fill(-1);
  let pieces = 0;
  for (let s = 0; s < count; s++) {
    if (id[s] >= 0 || live.vertGone[s]) continue;
    const stack = [s];
    id[s] = pieces;
    while (stack.length) { const v = stack.pop(); for (let i = start[v]; i < start[v + 1]; i++) if (id[list[i]] < 0) { id[list[i]] = pieces; stack.push(list[i]); } }
    pieces++;
  }
  const extra = new Map();
  if (pieces < 2) return extra;
  const cell = Math.max(most, 1e-6);
  const cells = new Map();
  const of = (v) => [0, 1, 2].map((k) => Math.floor(orig[v * 3 + k] / cell));
  for (let v = 0; v < count; v++) { if (live.vertGone[v]) continue; const k = of(v).join(); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(v); }
  const best = new Map();
  for (let v = 0; v < count; v++) {
    if (live.vertGone[v]) continue;
    const [x, y, z] = of(v);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (const w of cells.get(`${x + a},${y + b},${z + c}`) ?? []) {
      if (id[w] <= id[v]) continue;
      const d = len(sub(at3(orig, v), at3(orig, w)));
      if (d > most) continue;
      const k = `${id[v]}_${id[w]}`;
      if (!best.has(k) || best.get(k)[0] > d) best.set(k, [d, v, w]);
    }
  }
  for (const [, v, w] of best.values()) for (const [p, q] of [[v, w], [w, v]]) { if (!extra.has(p)) extra.set(p, []); extra.get(p).push(q); }
  return extra;
}

/** The vertex nearest to a point, on the surface as it was. */
function nearest(stroke, p) {
  const { live, orig } = stroke;
  let best = -1;
  let most = Infinity;
  for (let r = stroke.radius; r < 1e6 && best < 0; r *= 4) {
    for (const t of live.near(p, r)) for (let k = 0; k < 3; k++) {
      const v = live.tri[t * 3 + k];
      if (live.hideV[v]) continue;
      const d = (orig[v * 3] - p[0]) ** 2 + (orig[v * 3 + 1] - p[1]) ** 2 + (orig[v * 3 + 2] - p[2]) ** 2;
      if (d < most) { most = d; best = v; }
    }
  }
  return best;
}

export class PoseTool {
  constructor(stroke, values) {
    this.values = values;
    const { live } = stroke;
    const count = live.vertCount;
    this.target = stroke.at;
    const { start, list } = live.links();
    const ties = values.connectedOnly ? new Map() : tiesBetween(stroke, values.disconnectedDistance);
    const ring = (v, fn) => { for (let i = start[v]; i < start[v + 1]; i++) fn(list[i]); for (const w of ties.get(v) ?? []) fn(w); };
    const links = [];
    const segments = Math.max(1, values.poseSegments);
    if (values.poseOrigin !== 'TOPOLOGY' && live.sets) this.fromFaceSets(stroke, segments, links);
    else {
      const reach = stroke.radius * (1 + values.poseOffset);
      const seed = nearest(stroke, this.target);
      const grow = new Uint8Array(count);
      const taken = new Uint8Array(count);
      grow[seed] = 1;
      let front = [seed];
      let head = this.target;
      // The first link starts from all that is joined to the place and as near as the brush is wide.
      for (let i = 0; i < front.length; i++) ring(front[i], (w) => { if (!grow[w] && !live.hideV[w] && len(sub(at3(stroke.orig, w), head)) < stroke.radius) { grow[w] = 1; front.push(w); } });
      for (let s = 0; s < segments; s++) {
        const grown = this.growFrom(stroke, grow, front, head, s ? { length: reach } : { further: stroke.radius * values.poseOffset }, ring);
        const weights = new Float32Array(count);
        for (let v = 0; v < count; v++) { weights[v] = grow[v] - taken[v]; taken[v] = grow[v]; }
        links.push({ origin: grown.origin, head, weights });
        head = grown.origin;
        front = grown.front;
        if (grown.done) break;
      }
    }
    const all = new Set();
    for (const link of links) {
      link.weights = this.smoothed(live, link.weights, values.poseSmooth);
      link.length = len(sub(link.head, link.origin));
      link.weights.forEach((w, v) => { if (w > 0 && !live.hideV[v] && !live.vertGone[v]) all.add(v); });
    }
    this.links = links;
    this.verts = [...all];
  }

  /**
   * Grows ring by ring. The first link's joint is the middle of the first ring, moved `further` away from the head, and it grows as long as the rings
   * come nearer to that; the others have theirs in the last ring whose middle is within `length` of the head.
   */
  growFrom(stroke, grow, front, head, { length = null, further = 0 }, ring) {
    const { orig, live } = stroke;
    let origin = length === null ? null : head;
    let last = front;
    let gap = Infinity;
    for (;;) {
      const next = [];
      const sum = [0, 0, 0];
      for (const v of last) ring(v, (w) => { if (grow[w] || live.hideV[w]) return; grow[w] = 1; next.push(w); for (let k = 0; k < 3; k++) sum[k] += orig[w * 3 + k]; });
      if (!next.length) return { origin: origin ?? head, front: last, done: true };
      const middle = mul(sum, 1 / next.length);
      const back = () => { for (const w of next) grow[w] = 0; return { origin, front: last, done: false }; };
      if (length === null) {
        if (!origin) origin = add(middle, mul(unit(sub(middle, head)), further));
        const d = len(sub(middle, origin));
        if (d > gap) return back();
        gap = d;
      } else {
        if (len(sub(middle, head)) > length) return back();
        origin = middle;
      }
      last = next;
    }
  }

  /** Links along face sets: the one under the pointer, then those beyond its borders. */
  fromFaceSets(stroke, segments, links) {
    const { live, orig } = stroke;
    const count = live.vertCount;
    const given = new Uint8Array(count);
    const used = new Set();
    let now = stroke.startSet;
    let head = stroke.at;
    const most = this.values.poseOrigin === 'FACE_SETS_FK' ? 1 : segments;
    for (let s = 0; s < most; s++) {
      used.add(now);
      const weights = new Float32Array(count);
      const borders = new Map();
      for (let v = 0; v < count; v++) {
        if (live.vertGone[v]) continue;
        const sets = new Set();
        for (let c = live.head[v]; c >= 0; c = live.next[c]) sets.add(live.sets[(c / 3) | 0]);
        if (!sets.has(now)) continue;
        if (!given[v]) { weights[v] = 1; given[v] = 1; }
        for (const other of sets) if (!used.has(other)) { if (!borders.has(other)) borders.set(other, [0, 0, 0, 0]); const b = borders.get(other); for (let k = 0; k < 3; k++) b[k] += orig[v * 3 + k]; b[3]++; }
      }
      const next = [...borders].sort((a, b) => b[1][3] - a[1][3])[0];
      const origin = next ? mul(next[1], 1 / next[1][3]) : head;
      links.push({ origin, head, weights });
      if (!next) break;
      head = origin;
      now = next[0];
    }
  }

  smoothed(live, weights, rounds) {
    const { start, list } = live.links();
    let now = weights;
    for (let s = 0; s < rounds; s++) {
      const next = new Float32Array(now.length);
      for (let v = 0; v < now.length; v++) { const n = start[v + 1] - start[v]; let sum = 0; for (let i = start[v]; i < start[v + 1]; i++) sum += now[list[i]]; next[v] = n ? sum / n : now[v]; }
      now = next;
    }
    return now;
  }

  /** Where each link goes when its end is pulled to a point: the chain follows, link by link. */
  solve(goal) {
    let target = goal;
    const out = [];
    for (const link of this.links) {
      const was = unit(sub(link.origin, link.head));
      const now = unit(sub(link.origin, target));
      const origin = add(target, mul(now, link.length));
      out.push({ origin, turn: between(was, now) });
      target = origin;
    }
    if (this.values.poseAnchored && out.length) {
      const off = sub(out.at(-1).origin, this.links.at(-1).origin);
      for (const link of out) link.origin = sub(link.origin, off);
    }
    return out;
  }

  /** What each link does for the pointer's present place. */
  moves(stroke) {
    const { values, links } = this;
    const drag = stroke.dragNow;
    const goal = add(this.target, drag);
    const back = stroke.sign < 0;
    const still = [0, 0, 0, 1];
    const first = links[0];
    // Pulled out along the link by its whole length, it would grow without end.
    const size = first.length > 0 ? Math.max(0.01, Math.min(100, first.length / Math.max(1e-3 * first.length, first.length - dot(drag, unit(sub(first.head, first.origin)))))) : 1;
    if (values.poseType === 'ROTATE_TWIST') {
      if (!back) return this.solve(goal).map((s) => ({ ...s, size: 1 }));
      const twist = (stroke.mouse[0] - stroke.begun.x) * 0.02 * values.strength;
      return links.map((link, i) => ({ origin: link.origin, turn: aboutAxis(unit(sub(link.head, link.origin)), twist * (1 - i / links.length)), size: 1 }));
    }
    if (values.poseType === 'SCALE_TRANSLATE' && back) return links.map((link) => ({ origin: add(link.origin, drag), turn: still, size: 1 }));
    const turned = values.poseLockRotation || values.poseType === 'SQUASH_STRETCH' ? null : this.solve(goal);
    return links.map((link, i) => {
      const move = { origin: turned ? turned[i].origin : link.origin, turn: turned ? turned[i].turn : still, size: 1 };
      if (values.poseType === 'SCALE_TRANSLATE') move.size = size;
      // Squash and stretch: longer along the link and thinner across it.
      else Object.assign(move, { along: unit(sub(link.head, link.origin)), across: 1 / Math.sqrt(size), lengthwise: size });
      return move;
    });
  }

  move(stroke) {
    const { values, links } = this;
    if (!links.length) return 0;
    const moves = this.moves(stroke);
    const { orig, live, auto } = stroke;
    const target = values.deformTarget === 'CLOTH_SIM' ? new Map() : null;
    for (const v of this.verts) {
      let free = live.mask ? 1 - (live.mask[v] ?? 0) : 1;
      if (auto) free *= auto.factor(v);
      if (!free) continue;
      const p = at3(orig, v);
      const d = [0, 0, 0];
      for (let i = 0; i < links.length; i++) {
        const w = links[i].weights[v];
        if (!w) continue;
        const m = moves[i];
        let q = sub(p, links[i].origin);
        if (m.along) { const a = dot(q, m.along); q = add(mul(sub(q, mul(m.along, a)), m.across), mul(m.along, a * m.lengthwise)); } else if (m.size !== 1) q = mul(q, m.size);
        const r = add(turnBy(m.turn, q), m.origin);
        for (let k = 0; k < 3; k++) d[k] += (r[k] - p[k]) * w;
      }
      const q = add(p, mul(d, free));
      if (target) target.set(v, q); else stroke.put(v, q[0], q[1], q[2]);
    }
    if (target) stroke.simulateTo(target);
    return this.verts.length;
  }
}

export class BoundaryTool {
  constructor(stroke, values) {
    this.values = values;
    const { live, orig, origNormals } = stroke;
    const { start, list, border } = live.links();
    const here = stroke.at;
    // The border vertex nearest the pointer, looking no further along the surface than the brush is wide.
    let first = -1;
    let best = Infinity;
    const seed = nearest(stroke, here);
    const seen = new Set([seed]);
    let ring = [seed];
    while (ring.length) {
      const next = [];
      for (const v of ring) {
        if (border[v] && !live.hideV[v]) { const d = len(sub(at3(orig, v), here)); if (d < best) { best = d; first = v; } }
        for (let i = start[v]; i < start[v + 1]; i++) { const w = list[i]; if (!seen.has(w) && len(sub(at3(orig, w), here)) <= stroke.radius) { seen.add(w); next.push(w); } }
      }
      ring = next;
    }
    this.found = first >= 0;
    if (!this.found) return;
    this.first = first;
    // Only along real border edges: two border vertices can also be joined across a corner.
    const open = (a, b) => live.edgeTris(a, b).length === 1;
    const inLoop = new Map([[first, 0]]);
    const loop = [first];
    const sides = new Map();
    for (let i = 0; i < loop.length; i++) {
      const v = loop[i];
      let n = 0;
      for (let j = start[v]; j < start[v + 1]; j++) {
        const w = list[j];
        if (!border[w] || live.hideV[w] || !open(v, w)) continue;
        n++;
        if (!inLoop.has(w)) { inLoop.set(w, inLoop.get(v) + len(sub(at3(orig, v), at3(orig, w)))); loop.push(w); }
      }
      sides.set(v, n);
    }
    this.loop = loop;
    // Rings behind the border, each vertex remembering the border vertex it comes from.
    const reach = stroke.radius * (1 + values.boundaryOffset);
    const steps = new Map(loop.map((v) => [v, 0]));
    const from = new Map(loop.map((v) => [v, v]));
    const hinge = new Map();
    let deep = 0;
    let far = 0;
    let pivot = first;
    ring = loop;
    while (far < reach) {
      const next = [];
      for (const v of ring) for (let i = start[v]; i < start[v + 1]; i++) {
        const w = list[i];
        if (steps.has(w) || live.hideV[w]) continue;
        steps.set(w, deep + 1);
        from.set(w, from.get(v));
        hinge.set(from.get(v), w);
        next.push(w);
      }
      if (!next.length) break;
      deep++;
      const mine = next.find((w) => from.get(w) === first);
      if (mine === undefined) far += far / Math.max(1, deep - 1) || stroke.radius / 8;
      else { pivot = mine; far = len(sub(at3(orig, pivot), at3(orig, first))); }
      ring = next;
    }
    this.steps = steps;
    this.from = from;
    this.hinge = hinge;
    this.initial = at3(orig, first);
    this.pivotAt = at3(orig, pivot);
    const curve = falloffCurve(values.curvePreset, values.curve);
    const end = Math.max(1, deep);
    this.weights = new Map();
    for (const [v, s] of steps) {
      let w = curve(Math.min(1, s / end));
      const along = inLoop.get(from.get(v)) / stroke.radius;
      const turn = Math.floor(along);
      const saw = turn % 2 === 0 ? curve(along - turn) : curve(1 - along + turn);
      if (values.boundaryFalloff === 'RADIUS') w *= along < 1 ? curve(along) : 0;
      else if (values.boundaryFalloff === 'LOOP') w *= saw;
      else if (values.boundaryFalloff === 'LOOP_INVERT') w *= Math.floor((along + 1) / 2) % 2 ? -saw : saw;
      if (w) this.weights.set(v, w);
    }
    const back = (v) => at3(orig, hinge.get(v) ?? v);
    this.axes = new Map(loop.map((v) => [v, unit(cross(sub(at3(orig, v), back(v)), at3(origNormals, v)))]));
    this.slides = new Map(loop.map((v) => [v, unit(sub(at3(orig, v), back(v)))]));
    this.middle = mul(loop.reduce((s, v) => add(s, at3(orig, v)), [0, 0, 0]), 1 / loop.length);
    // Twisting turns round the border's own axis when it closes, or round the line towards the pivot when it does not.
    let axis = [0, 0, 0];
    if (loop.every((v) => sides.get(v) === 2)) for (const v of loop) axis = add(axis, at3(origNormals, v).map((_, k) => this.slides.get(v)[k]));
    this.axis = len(axis) > 1e-6 * loop.length ? unit(axis) : unit(sub(this.pivotAt, this.initial));
  }

  move(stroke) {
    if (!this.found) return 0;
    const { values, weights } = this;
    const { orig, origNormals, live, auto, strength } = stroke;
    const type = values.boundaryType;
    const drag = stroke.dragNow;
    const along = dot(drag, unit(sub(this.initial, this.pivotAt)));
    let angle = (-along / stroke.radius) * Math.PI * strength;
    if (stroke.sign < 0 && (type === 'BEND' || type === 'TWIST')) angle = Math.round(angle / (Math.PI / 10)) * (Math.PI / 10);
    if (type === 'BEND') angle = -angle;
    const lift = along * strength;
    const target = values.deformTarget === 'CLOTH_SIM' ? new Map() : null;
    const { start, list } = live.links();
    const was = type === 'SMOOTH' ? live.pos.slice(0, live.vertCount * 3) : null;
    for (const [v, w] of weights) {
      let k = w * (live.mask ? 1 - (live.mask[v] ?? 0) : 1);
      if (auto) k *= auto.factor(v);
      if (!k) continue;
      const p = at3(orig, v);
      const root = this.from.get(v);
      let q;
      switch (type) {
        case 'BEND': { const h = at3(orig, this.hinge.get(root) ?? root); q = add(h, turnBy(aboutAxis(this.axes.get(root), angle * k), sub(p, h))); break; }
        case 'EXPAND': q = add(p, mul(this.slides.get(root), lift * k)); break;
        case 'INFLATE': q = add(p, mul(at3(origNormals, v), lift * k)); break;
        case 'GRAB': q = add(p, mul(drag, k * strength)); break;
        case 'TWIST': q = add(this.middle, turnBy(aboutAxis(this.axis, angle * k), sub(p, this.middle))); break;
        default: {
          const s = this.steps.get(v);
          const sum = [0, 0, 0];
          let n = 0;
          for (let i = start[v]; i < start[v + 1]; i++) if (this.steps.get(list[i]) === s) { for (let c = 0; c < 3; c++) sum[c] += was[list[i] * 3 + c]; n++; }
          const now = at3(was, v);
          q = n ? add(now, mul(sub(mul(sum, 1 / n), now), k * strength)) : now;
        }
      }
      if (target) target.set(v, q); else stroke.put(v, q[0], q[1], q[2]);
    }
    if (target) stroke.simulateTo(target);
    return weights.size;
  }
}
