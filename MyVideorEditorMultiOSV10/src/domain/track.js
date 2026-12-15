// Following something through a video: a patch of the picture is looked for again in every next frame
// (normalised correlation, so changing light does not matter), at slowly changing sizes. Pure: frames
// come in as grey pictures { data, width, height }, a place as { x, y, w, h } in fractions of the frame.

/** RGBA pixels → a grey picture. */
export function greyOf({ data, width, height }) {
  const out = new Float32Array(width * height);
  for (let p = 0, i = 0; p < out.length; p += 1, i += 4) out[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  return { data: out, width, height };
}

const GRID = 22;
/** The patch around (cx, cy), w × h pixels, as GRID × GRID samples without its mean, of length 1. */
function patch({ data, width, height }, cx, cy, w, h, step = 1) {
  const n = Math.ceil(GRID / step);
  const out = new Float32Array(n * n);
  let sum = 0;
  for (let j = 0, p = 0; j < n; j += 1) {
    const y = Math.min(height - 1.001, Math.max(0, cy + ((j * step + 0.5) / GRID - 0.5) * h));
    const y0 = Math.floor(y);
    const fy = y - y0;
    for (let i = 0; i < n; i += 1, p += 1) {
      const x = Math.min(width - 1.001, Math.max(0, cx + ((i * step + 0.5) / GRID - 0.5) * w));
      const x0 = Math.floor(x);
      const fx = x - x0;
      const at = y0 * width + x0;
      const below = y0 + 1 < height ? width : 0;
      out[p] = (data[at] * (1 - fx) + data[at + 1] * fx) * (1 - fy) + (data[at + below] * (1 - fx) + data[at + below + 1] * fx) * fy;
      sum += out[p];
    }
  }
  const mean = sum / out.length;
  let power = 0;
  for (let p = 0; p < out.length; p += 1) { out[p] -= mean; power += out[p] * out[p]; }
  const k = 1 / Math.sqrt(power + 1e-6);
  for (let p = 0; p < out.length; p += 1) out[p] *= k;
  return out;
}
const alike = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 1) s += a[i] * b[i]; return s; };

export class Tracker {
  constructor(frame, box) {
    this.w = Math.max(6, box.w * frame.width);
    this.h = Math.max(6, box.h * frame.height);
    this.x = (box.x + box.w / 2) * frame.width;
    this.y = (box.y + box.h / 2) * frame.height;
    this.scale = 1;
    this.speed = [0, 0];
    this.lost = 0;
    this.first = { full: patch(frame, this.x, this.y, this.w, this.h), rough: patch(frame, this.x, this.y, this.w, this.h, 2) };
    this.last = this.first;
  }

  /** Finds the patch in the next frame: { x, y, w, h (fractions), score, found }. */
  next(frame) {
    const score = (x, y, s, level) => { const part = patch(frame, x, y, this.w * s, this.h * s, level === 'rough' ? 2 : 1); return 0.55 * alike(part, this.first[level]) + 0.45 * alike(part, this.last[level]); };
    const side = Math.max(frame.width, frame.height);
    const reach = side * (0.05 + 0.04 * Math.min(4, this.lost)) + 2 * Math.hypot(...this.speed);
    const stride = Math.max(1.5, (Math.min(this.w, this.h) * this.scale) / 10);
    const from = [this.x + this.speed[0], this.y + this.speed[1]];
    let best = { x: from[0], y: from[1], s: this.scale, v: -2 };
    const attempt = (x, y, s, level) => {
      if (x < 0 || y < 0 || x >= frame.width || y >= frame.height) return;
      const v = score(x, y, s, level) - 0.04 * (Math.hypot(x - from[0], y - from[1]) / reach);
      if (v > best.v) best = { x, y, s, v };
    };
    for (let dy = -reach; dy <= reach; dy += stride) for (let dx = -reach; dx <= reach; dx += stride) attempt(from[0] + dx, from[1] + dy, this.scale, 'rough');
    best.v = -2;
    for (let step = stride / 2; step > 0.2; step /= 2) {
      const { x, y, s } = best;
      for (const dy of [-step, 0, step]) for (const dx of [-step, 0, step]) attempt(x + dx, y + dy, s, 'full');
    }
    for (const k of [0.96, 0.98, 1.02, 1.04]) attempt(best.x, best.y, Math.min(5, Math.max(0.2, this.scale * k)), 'full');
    const found = best.v > 0.5;
    if (found) {
      this.speed = this.lost ? [0, 0] : [0.6 * (best.x - this.x) + 0.4 * this.speed[0], 0.6 * (best.y - this.y) + 0.4 * this.speed[1]].map((v) => Math.min(reach, Math.max(-reach, v)));
      this.x = best.x;
      this.y = best.y;
      this.scale = best.s;
      this.lost = 0;
      if (best.v > 0.75) {
        const [w, h] = [this.w * this.scale, this.h * this.scale];
        const mix = (a, b) => { const out = a.map((v, i) => 0.8 * v + 0.2 * b[i]); const k = 1 / Math.sqrt(alike(out, out) + 1e-9); return out.map((v) => v * k); };
        this.last = { full: mix(this.last.full, patch(frame, this.x, this.y, w, h)), rough: mix(this.last.rough, patch(frame, this.x, this.y, w, h, 2)) };
      }
    } else { this.lost += 1; this.speed = [0, 0]; }
    return { ...this.place(frame), score: best.v, found };
  }

  place(frame) {
    const [w, h] = [(this.w * this.scale) / frame.width, (this.h * this.scale) / frame.height];
    return { x: this.x / frame.width - w / 2, y: this.y / frame.height - h / 2, w, h };
  }
}

/** Evens out a list of numbers over ± `radius` neighbours (bell-shaped weights). */
export function smooth(values, radius) {
  if (radius < 1) return [...values];
  const reach = Math.ceil(radius * 2);
  const last = values.length - 1;
  // Past an end the list goes on as it came (mirrored through its end), so a steady move stays steady.
  const at = (i) => (i < 0 ? 2 * values[0] - values[Math.min(last, -i)] : i > last ? 2 * values[last] - values[Math.max(0, 2 * last - i)] : values[i]);
  return values.map((x, i) => {
    let [sum, weight] = [0, 0];
    for (let k = -reach; k <= reach; k += 1) {
      const w = Math.exp(-(k * k) / (2 * radius * radius));
      sum += at(i + k) * w;
      weight += w;
    }
    return sum / weight;
  });
}

/** Keys [{ t, v }] with those left out that a straight line between their neighbours replaces well enough. */
export function thin(points, tolerance) {
  if (points.length < 3) return points;
  const keep = new Set([0, points.length - 1]);
  const work = [[0, points.length - 1]];
  while (work.length) {
    const [a, b] = work.pop();
    let [far, at] = [tolerance, -1];
    for (let i = a + 1; i < b; i += 1) {
      const u = (points[i].t - points[a].t) / (points[b].t - points[a].t || 1);
      const d = Math.abs(points[a].v + (points[b].v - points[a].v) * u - points[i].v);
      if (d > far) { far = d; at = i; }
    }
    if (at > 0) { keep.add(at); work.push([a, at], [at, b]); }
  }
  return points.filter((p, i) => keep.has(i));
}

/**
 * Where the eye goes in a frame (0 … 1 across and down): movement since the last frame, skin tones and
 * detail count, the middle a little more than the edges. `grey` is for the next call.
 */
export function focusOf({ data, width, height }, before = null) {
  let [sx, sy, sum] = [0, 0, 0];
  const grey = greyOf({ data, width, height }).data;
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
    const p = y * width + x;
    const [r, g, b] = [data[p * 4], data[p * 4 + 1], data[p * 4 + 2]];
    const detail = Math.abs(grey[p + 1] - grey[p - 1]) + Math.abs(grey[p + width] - grey[p - width]);
    const moved = before ? Math.max(0, Math.abs(grey[p] - before[p]) - 8) : 0;
    const skin = r > 80 && g > 35 && b > 20 && r > b * 1.15 && r - g > 12 && r - g < 110 ? 45 : 0;
    const v = ((detail * 0.35 + moved * 2.2 + skin) * (1 - 0.45 * Math.abs(x / width - 0.5) * 2)) ** 1.5;
    sx += v * x;
    sy += v * y;
    sum += v;
  }
  return { x: sum > 1 ? sx / sum / width : 0.5, y: sum > 1 ? sy / sum / height : 0.5, grey };
}
