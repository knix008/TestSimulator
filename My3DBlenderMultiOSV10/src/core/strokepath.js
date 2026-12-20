// From what the pointer does to the dabs of a stroke: steadying, spacing, dashes, jitter, and the ways a stroke can be drawn
// (along the path, as a spray, as a line or a curve, as one dab that is dragged or anchored). Screen pixels, y downward.
import { seeded } from './brushengine.js';

const mix = (a, b, t) => a + (b - a) * t;
const between = (a, b, t) => ({ x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), pressure: mix(a.pressure, b.pressure, t), tilt: a.tilt && b.tilt ? [mix(a.tilt[0], b.tilt[0], t), mix(a.tilt[1], b.tilt[1], t)] : b.tilt, time: mix(a.time, b.time, t) });

export class StrokePath {
  /**
   * `values`: the brush's settings. `place(x, y)` gives the point of the surface there, { point, facing }, for spacing that goes by it;
   * `radius` is the brush's radius on it. Every call returns the dabs it makes: { x, y, pressure, tilt, size, angle, radius px, alone }. One that is
   * `alone` takes the place of the one before.
   */
  constructor(values, { place = null, radius = 0, seed = 1 } = {}) {
    Object.assign(this, { values, place, radius });
    this.random = seeded(seed * 7919 + 13);
    this.samples = [];
    this.count = 0;
    this.left = 0; // how far past the last dab the path has come
  }

  get size() { return Math.max(1, this.values.size); }

  /** The radius in pixels at a pressure. */
  sizeAt(pressure) { return Math.max(1, this.size * (this.values.pressureSize ? pressure : 1)); }

  begin(sample) {
    const { values } = this;
    const s = { pressure: 1, tilt: null, time: 0, ...sample };
    this.first = s;
    this.last = s;
    this.steady = s;
    this.samples = [s];
    this.clock = s.time;
    switch (values.strokeMethod) {
      case 'LINE': case 'CURVE': return [];
      case 'ANCHORED': return [];
      default: return this.emit(s);
    }
  }

  move(sample) {
    const { values } = this;
    let s = { pressure: 1, tilt: null, time: this.last.time, ...sample };
    const method = values.strokeMethod;
    if (method === 'LINE') { this.end = s; return []; }
    if (method === 'CURVE') return [];
    if (method === 'ANCHORED') return this.anchor(s);
    if (method === 'DRAG_DOT') { this.last = s; return this.emit(s, true); }
    // The mean of the last few readings of the pointer, then a string that only pulls once it is stretched.
    const wanted = Math.max(1, values.inputSamples);
    this.samples.push(s);
    if (this.samples.length > wanted) this.samples.splice(0, this.samples.length - wanted);
    if (wanted > 1) { const n = this.samples.length; const mean = (key) => this.samples.reduce((sum, q) => sum + q[key], 0) / n; s = { ...s, x: mean('x'), y: mean('y'), pressure: mean('pressure') }; }
    if (values.smoothStroke) {
      const from = this.steady;
      if (Math.hypot(s.x - from.x, s.y - from.y) < values.smoothRadius) return [];
      const k = 1 - values.smoothFactor;
      s = { ...s, x: mix(from.x, s.x, k), y: mix(from.y, s.y, k), pressure: mix(from.pressure, s.pressure, k) };
    }
    this.steady = s;
    if (method === 'DOTS') { this.last = s; return this.emit(s); }
    if (method === 'AIRBRUSH') { const out = this.tick(s.time, s); this.last = s; return out; }
    const out = this.along(this.last, s);
    this.last = s;
    return out;
  }

  /** A spray goes on while the pointer rests: the dabs up to a time, in seconds. */
  tick(time, to = this.last) {
    if (this.values.strokeMethod !== 'AIRBRUSH') return [];
    const out = [];
    const from = this.last;
    const { rate } = this.values;
    const span = Math.max(1e-9, time - this.clock);
    const start = this.clock;
    for (let k = 0; k < 10000 && this.clock + rate <= time + 1e-9; k++) { this.clock += rate; out.push(...this.emit(between(from, to, Math.min(1, (this.clock - start) / span)))); }
    return out;
  }

  /** Ends the stroke: lines and curves are laid now. `curve`: the points of a paint curve. */
  finish(curve = null) {
    const { values } = this;
    if (values.strokeMethod === 'LINE') { const to = this.end ?? this.first; return [...this.emit(this.first), ...this.along(this.first, to)]; }
    if (values.strokeMethod === 'CURVE' && curve) return this.curve(curve);
    return [];
  }

  /** Dabs along a paint curve. */
  curve(points) {
    const line = curveLine(points);
    if (!line.length) return [];
    this.first ??= line[0];
    const out = this.emit(line[0]);
    for (let k = 0; k + 1 < line.length; k++) out.push(...this.along(line[k], line[k + 1]));
    return out;
  }

  spacingPx(at) {
    const { values } = this;
    let part = values.spacing / 100;
    if (values.pressureSpacing) part *= 1.5 - at.pressure;
    let px = this.sizeAt(at.pressure) * 2 * part;
    if (values.adaptiveSpacing && this.place) px *= Math.max(0.1, Math.abs(this.place(at.x, at.y)?.facing ?? 1));
    return Math.max(1, px);
  }

  along(a, b) {
    if (this.values.sceneSpacing === 'SCENE' && this.place && this.radius) return this.alongSurface(a, b);
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const out = [];
    let done = 0;
    while (length > 0) {
      const at = between(a, b, done / length);
      const step = Math.max(0.01, this.spacingPx(at) - this.left);
      if (done + step > length) { this.left += length - done; break; }
      done += step;
      this.left = 0;
      out.push(...this.emit(between(a, b, done / length)));
    }
    return out;
  }

  /** Spaced by how far the place on the surface moves. */
  alongSurface(a, b) {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const out = [];
    const steps = Math.max(1, Math.ceil(length / 2));
    let was = this.placeWas ?? this.place(a.x, a.y)?.point ?? null;
    for (let k = 1; k <= steps; k++) {
      const at = between(a, b, k / steps);
      const now = this.place(at.x, at.y)?.point ?? null;
      if (now && was) this.left += Math.hypot(now[0] - was[0], now[1] - was[1], now[2] - was[2]);
      was = now ?? was;
      const want = Math.max(1e-9, this.radius * 2 * (this.values.spacing / 100) * (this.values.pressureSpacing ? 1.5 - at.pressure : 1));
      if (this.left >= want) { this.left %= want; out.push(...this.emit(at)); }
    }
    this.placeWas = was;
    return out;
  }

  /** One dab that grows from where it was set: round that place, or from edge to edge. */
  anchor(s) {
    const { first, values } = this;
    const far = Math.hypot(s.x - first.x, s.y - first.y);
    if (far < 1) return [];
    const at = values.edgeToEdge ? { ...first, x: (first.x + s.x) / 2, y: (first.y + s.y) / 2 } : first;
    return [{ ...at, pressure: s.pressure, size: Math.max(1, values.edgeToEdge ? far / 2 : far), angle: Math.atan2(first.y - s.y, s.x - first.x), alone: true }];
  }

  emit(s, alone = false) {
    const { values } = this;
    const k = this.count++;
    if (values.dashRatio < 1 && ['SPACE', 'LINE', 'CURVE'].includes(values.strokeMethod) && k % values.dashSamples >= values.dashSamples * values.dashRatio) return [];
    const dab = { x: s.x, y: s.y, pressure: s.pressure, tilt: s.tilt, time: s.time, ...(alone ? { alone } : {}) };
    const reach = (values.jitterUnit === 'VIEW' ? values.jitterAbsolute : values.jitter * this.sizeAt(s.pressure)) * (values.pressureJitter ? s.pressure : 1);
    if (reach > 0) {
      // Anywhere in a disc, every part of it as likely.
      const turn = this.random() * 2 * Math.PI;
      const far = Math.sqrt(this.random()) * reach;
      dab.x += Math.cos(turn) * far;
      dab.y += Math.sin(turn) * far;
    }
    return [dab];
  }
}

// ─────────────── paint curves: { id, name, points: [{ co: [x, y], left: [x, y], right: [x, y], pressure, sel: 0…7 }], add }

const bezier = (a, b, c, d, t) => { const u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d; };

/** A paint curve as a fine line of samples. */
export function curveLine(points, steps = 40) {
  const out = [];
  points.forEach((p, i) => {
    const next = points[i + 1];
    if (!next) { out.push({ x: p.co[0], y: p.co[1], pressure: p.pressure ?? 1, tilt: null, time: 0 }); return; }
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push({ x: bezier(p.co[0], p.right[0], next.left[0], next.co[0], t), y: bezier(p.co[1], p.right[1], next.left[1], next.co[1], t), pressure: mix(p.pressure ?? 1, next.pressure ?? 1, t), tilt: null, time: 0 });
    }
  });
  return out;
}

/** All the dabs of a recorded stroke. `samples`: [{ x, y, pressure, tilt, time }]. */
export function dabsOf(samples, values, options = {}, curve = null) {
  const path = new StrokePath(values, options);
  if (values.strokeMethod === 'CURVE') return path.finish(curve ?? samples.map((s) => ({ co: [s.x, s.y], left: [s.x, s.y], right: [s.x, s.y], pressure: s.pressure ?? 1 })));
  const out = samples.length ? path.begin(samples[0]) : [];
  for (const s of samples.slice(1)) out.push(...path.move(s));
  out.push(...path.finish());
  // Of a dab that was dragged only its last place counts, but it is dragged there.
  return out;
}
