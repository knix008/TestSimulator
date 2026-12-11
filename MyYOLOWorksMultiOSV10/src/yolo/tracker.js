// Object tracking across video frames, in the manner of ByteTrack: confident detections are matched to
// the tracks first, the weak ones only rescue tracks that would otherwise be lost; a track lives on
// for a while without detections (moving at its last speed). Also line crossing and zone counts.
import { iou } from './postprocess.js';

export const TRACKER_DEFAULTS = { high: 0.5, low: 0.1, newTrack: 0.6, matchIou: 0.3, lowIou: 0.5, buffer: 30, trail: 40 };

const center = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];

export class Tracker {
  constructor(options = {}) {
    this.o = { ...TRACKER_DEFAULTS, ...options };
    this.reset();
  }

  reset() {
    this.tracks = [];
    this.nextId = 1;
    this.frame = 0;
  }

  /** Where each track should be now (constant velocity). */
  predicted(track) {
    const [vx, vy] = track.velocity;
    const k = track.missed + 1;
    return [track.box[0] + vx * k, track.box[1] + vy * k, track.box[2] + vx * k, track.box[3] + vy * k];
  }

  /** Greedy matching by IoU (highest first), same class only. */
  match(tracks, dets, threshold) {
    const pairs = [];
    for (let t = 0; t < tracks.length; t += 1) {
      const p = this.predicted(tracks[t]);
      for (let d = 0; d < dets.length; d += 1) {
        if (tracks[t].cls !== dets[d].cls) continue;
        const v = iou(p, dets[d].box);
        if (v >= threshold) pairs.push([v, t, d]);
      }
    }
    pairs.sort((a, b) => b[0] - a[0]);
    const usedT = new Set();
    const usedD = new Set();
    const matches = [];
    for (const [, t, d] of pairs) {
      if (usedT.has(t) || usedD.has(d)) continue;
      usedT.add(t);
      usedD.add(d);
      matches.push([t, d]);
    }
    return { matches, tracks: tracks.filter((_, i) => !usedT.has(i)), dets: dets.filter((_, i) => !usedD.has(i)) };
  }

  update(track, det) {
    const [ox, oy] = center(track.box);
    const [nx, ny] = center(det.box);
    const steps = track.missed + 1;
    // Smoothed speed per frame.
    track.velocity = [track.velocity[0] * 0.6 + ((nx - ox) / steps) * 0.4, track.velocity[1] * 0.6 + ((ny - oy) / steps) * 0.4];
    track.box = det.box.slice();
    track.score = det.score;
    track.hits += 1;
    track.missed = 0;
    track.det = det;
    // The trail follows the box's centre smoothed (a box that flickers in size makes its centre shake: a
    // zigzag of points); a jump further than the box is big (another object taken for this one) starts it again.
    const last = track.trail[track.trail.length - 1];
    const reach = Math.hypot(det.box[2] - det.box[0], det.box[3] - det.box[1]) * steps;
    if (!last || Math.hypot(nx - last[0], ny - last[1]) > reach) track.trail = [[nx, ny]];
    else track.trail.push([last[0] * 0.5 + nx * 0.5, last[1] * 0.5 + ny * 0.5]);
    if (track.trail.length > this.o.trail) track.trail.shift();
  }

  /**
   * One frame's detections → the tracked objects visible now. Each detection that belongs to a track
   * gets `trackId`; the returned tracks carry their trail.
   */
  step(detections) {
    this.frame += 1;
    const high = detections.filter((d) => d.score >= this.o.high);
    const low = detections.filter((d) => d.score < this.o.high && d.score >= this.o.low);
    const live = this.tracks;
    const first = this.match(live, high, this.o.matchIou);
    for (const [t, d] of first.matches) this.update(live[t], high[d]);
    const second = this.match(first.tracks, low, this.o.lowIou);
    // The second round matched the tracks left over from the first (its indices point there).
    for (const [t, d] of second.matches) this.update(first.tracks[t], low[d]);
    const matchedTracks = new Set([...first.matches.map(([t]) => live[t]), ...second.matches.map(([t]) => first.tracks[t])]);
    for (const track of live) if (!matchedTracks.has(track)) { track.missed += 1; track.det = null; }
    for (const det of first.dets) {
      if (det.score < this.o.newTrack && this.frame > 1) continue;
      this.tracks.push({ id: this.nextId++, cls: det.cls, name: det.name, box: det.box.slice(), score: det.score, velocity: [0, 0], hits: 1, missed: 0, born: this.frame, det, trail: [center(det.box)] });
    }
    this.tracks = this.tracks.filter((t) => t.missed <= this.o.buffer);
    const visible = this.tracks.filter((t) => t.missed === 0 && (t.hits >= 2 || this.frame <= 2 || t.born === this.frame));
    for (const t of visible) if (t.det) t.det.trackId = t.id;
    return visible;
  }
}

/** Which side of the line a point is on (sign of the cross product). */
const side = (line, p) => Math.sign((line[2] - line[0]) * (p[1] - line[1]) - (line[3] - line[1]) * (p[0] - line[0]));

function segmentsCross(a, b, line) {
  const d = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const p1 = [line[0], line[1]];
  const p2 = [line[2], line[3]];
  const d1 = d(p1, p2, a);
  const d2 = d(p1, p2, b);
  const d3 = d(a, b, p1);
  const d4 = d(a, b, p2);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/**
 * Counts tracks crossing a line [x1, y1, x2, y2] (picture coordinates): "in" from the left side of the
 * line's direction to the right, "out" the other way. Each track counts once per direction.
 */
export class LineCounter {
  constructor(line) {
    this.line = line;
    this.reset();
  }

  reset() {
    this.in = 0;
    this.out = 0;
    this.last = new Map();
    this.counted = new Map();
    this.byClass = {};
  }

  step(tracks) {
    const events = [];
    for (const t of tracks) {
      const c = center(t.box);
      const prev = this.last.get(t.id);
      this.last.set(t.id, c);
      if (!prev || !segmentsCross(prev, c, this.line)) continue;
      const dir = side(this.line, c) > 0 ? 'in' : 'out';
      const done = this.counted.get(t.id) ?? new Set();
      if (done.has(dir)) continue;
      done.add(dir);
      this.counted.set(t.id, done);
      this[dir] += 1;
      const k = this.byClass[t.name] ?? (this.byClass[t.name] = { in: 0, out: 0 });
      k[dir] += 1;
      events.push({ id: t.id, dir, name: t.name });
    }
    return events;
  }
}

/** Whether a point lies inside a polygon [[x, y], …]. */
export function pointInPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Objects whose centre is inside a zone, by class. */
export function zoneCounts(detections, poly) {
  const out = { total: 0, byClass: {} };
  for (const d of detections) {
    if (!pointInPolygon(center(d.box), poly)) continue;
    out.total += 1;
    out.byClass[d.name] = (out.byClass[d.name] ?? 0) + 1;
  }
  return out;
}
