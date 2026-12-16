// Finding the person in the camera picture, pixel by pixel (the background effects: blur, dim,
// focus, a picture behind the person). Nothing is downloaded: the model is learned from the camera
// itself while it runs, on a small copy of each frame:
//
// - a shape it starts from: a head where the face is (avatar.js FaceFollower) and shoulders below it;
// - two colour models (person, background): histograms of the colours on each side of the last mask,
//   forgetting slowly, so they follow the room and the clothes;
// - a picture of the background: each pixel's colour while no one is in front of it; a pixel far from
//   it now has someone in front;
// - the three combined per pixel (their log-odds added), smoothed, and only what is joined to the
//   face kept (a lamp the colour of a shirt stays background); then blended with the last frame.
//
// The result is a mask (0…1 per pixel) at the small size; media.js scales it up with soft edges.

const BINS = 8; // per colour channel: 8×8×8 colour boxes
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const logit = (p) => Math.log(p / (1 - p));

export class PersonSegmenter {
  constructor(width = 128, height = 72) {
    this.W = width;
    this.H = height;
    const n = width * height;
    this.prior = new Float32Array(n);
    this.mask = new Float32Array(n);
    this.work = new Float32Array(n);
    this.tmp = new Float32Array(n);
    this.bg = new Float32Array(n * 3);
    this.bgSure = new Float32Array(n);
    this.fg = new Float32Array(BINS ** 3);
    this.back = new Float32Array(BINS ** 3);
    this.seen = new Uint8Array(n);
    this.stack = new Int32Array(n);
    this.frames = 0;
  }

  /** The head-and-shoulders shape where the face is (`face`: x, y, size, 0…1 of the picture). */
  shape(face) {
    const { W, H, prior } = this;
    const cx = clamp(face?.x ?? 0.5, 0, 1) * W;
    const cy = clamp(face?.y ?? 0.42, 0, 1) * H;
    const r = clamp(face?.size ?? 0.5, 0.25, 0.9) * W * 0.2;
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const dx = (x - cx) / r;
        const dy = (y - cy) / (r * 1.3);
        const head = clamp((1.25 - Math.sqrt(dx * dx + dy * dy)) / 0.5, 0, 1);
        let body = 0;
        const top = cy + r * 0.8;
        if (y > top) {
          const half = r * 1.2 + r * 2 * clamp((y - top) / (r * 2), 0, 1);
          body = clamp((half * 1.15 - Math.abs(x - cx)) / (half * 0.3), 0, 1);
        }
        prior[y * W + x] = 0.12 + 0.76 * Math.max(head, body);
      }
    }
  }

  /** One frame (`rgba`: the small copy, W×H×4) → the mask (Float32Array W×H, 0…1). */
  step(rgba, face) {
    const { W, H, prior, mask, work, tmp, bg, bgSure, fg, back } = this;
    const n = W * H;
    this.shape(face);
    const first = this.frames === 0;
    const last = first ? prior : mask;
    // The colour models: forget a little, then learn from the sure parts of the last mask.
    for (let b = 0; b < fg.length; b += 1) { fg[b] *= 0.9; back[b] *= 0.9; }
    let sumF = 0;
    let sumB = 0;
    for (let i = 0; i < n; i += 1) {
      const p = i * 4;
      const bin = ((rgba[p] >> 5) << 6) | ((rgba[p + 1] >> 5) << 3) | (rgba[p + 2] >> 5);
      const m = last[i];
      if (m > 0.7) fg[bin] += 1;
      else if (m < 0.3) back[bin] += 1;
    }
    for (let b = 0; b < fg.length; b += 1) { sumF += fg[b]; sumB += back[b]; }
    const eps = 0.5 / fg.length;
    // The background picture: learned where no one was.
    for (let i = 0; i < n; i += 1) {
      if (last[i] >= 0.25) continue;
      const p = i * 4;
      const q = i * 3;
      const a = bgSure[i] < 0.5 ? 0.35 : 0.05;
      bg[q] += (rgba[p] - bg[q]) * a;
      bg[q + 1] += (rgba[p + 1] - bg[q + 1]) * a;
      bg[q + 2] += (rgba[p + 2] - bg[q + 2]) * a;
      bgSure[i] = Math.min(1, bgSure[i] + 0.08);
    }
    // Each pixel: the shape, the colours and the background picture, as log-odds added.
    for (let i = 0; i < n; i += 1) {
      const p = i * 4;
      const bin = ((rgba[p] >> 5) << 6) | ((rgba[p + 1] >> 5) << 3) | (rgba[p + 2] >> 5);
      const pf = sumF > 0 ? fg[bin] / sumF + eps : eps;
      const pb = sumB > 0 ? back[bin] / sumB + eps : eps;
      const colour = clamp(pf / (pf + pb), 0.03, 0.97);
      let odds = logit(prior[i]) + 1.4 * logit(colour);
      if (bgSure[i] > 0.5) {
        const q = i * 3;
        const diff = (Math.abs(rgba[p] - bg[q]) + Math.abs(rgba[p + 1] - bg[q + 1]) + Math.abs(rgba[p + 2] - bg[q + 2])) / 3;
        odds += 1.6 * logit(clamp(1 / (1 + Math.exp(-(diff - 22) / 6)), 0.03, 0.97));
      }
      work[i] = 1 / (1 + Math.exp(-odds));
    }
    // Smoothed twice (3×3), then only what is joined to the face.
    for (let pass = 0; pass < 2; pass += 1) {
      for (let y = 0; y < H; y += 1) {
        for (let x = 0; x < W; x += 1) {
          let s = 0;
          let c = 0;
          for (let yy = Math.max(0, y - 1); yy <= Math.min(H - 1, y + 1); yy += 1) {
            for (let xx = Math.max(0, x - 1); xx <= Math.min(W - 1, x + 1); xx += 1) { s += work[yy * W + xx]; c += 1; }
          }
          tmp[y * W + x] = s / c;
        }
      }
      work.set(tmp);
    }
    this.keepJoined(face);
    for (let i = 0; i < n; i += 1) mask[i] = first ? work[i] : mask[i] * 0.35 + work[i] * 0.65;
    this.frames += 1;
    return mask;
  }

  /** Pixels not joined (through likely-person pixels) to the face or the chest below it fade out. */
  keepJoined(face) {
    const { W, H, work, seen, stack } = this;
    seen.fill(0);
    let top = 0;
    const seed = (fx, fy) => {
      const x = clamp(Math.round(fx * W), 0, W - 1);
      const y = clamp(Math.round(fy * H), 0, H - 1);
      const i = y * W + x;
      if (work[i] > 0.5 && !seen[i]) { seen[i] = 1; stack[top++] = i; }
    };
    const fx = face?.x ?? 0.5;
    const fy = face?.y ?? 0.42;
    seed(fx, fy);
    seed(fx, Math.min(0.98, fy + 0.3));
    seed(fx, 0.97);
    while (top > 0) {
      const i = stack[--top];
      const x = i % W;
      const y = (i - x) / W;
      const visit = (j) => { if (!seen[j] && work[j] > 0.5) { seen[j] = 1; stack[top++] = j; } };
      if (x > 0) visit(i - 1);
      if (x < W - 1) visit(i + 1);
      if (y > 0) visit(i - W);
      if (y < H - 1) visit(i + W);
    }
    if (!seen.some((v) => v)) return; // nothing found at the face: leave the mask as it is
    for (let i = 0; i < work.length; i += 1) if (!seen[i] && work[i] > 0.5) work[i] *= 0.15;
  }
}

/** The head in a mask: the middle of the top part of the person (x, y 0…1), or null. */
export function headOf(mask, W, H) {
  let top = -1;
  for (let y = 0; y < H && top < 0; y += 1) {
    let n = 0;
    for (let x = 0; x < W; x += 1) if (mask[y * W + x] > 0.5) n += 1;
    if (n >= 3) top = y;
  }
  if (top < 0) return null;
  const band = Math.max(3, Math.round(H * 0.22));
  let n = 0;
  let sx = 0;
  for (let y = top; y < Math.min(H, top + band); y += 1) {
    for (let x = 0; x < W; x += 1) if (mask[y * W + x] > 0.5) { n += 1; sx += x; }
  }
  return n ? { x: sx / n / W, y: (top + band * 0.55) / H } : null;
}

/** How much two masks agree (intersection over union of their > 0.5 parts). */
export function overlap(a, b) {
  let both = 0;
  let either = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] > 0.5;
    const y = b[i] > 0.5;
    if (x && y) both += 1;
    if (x || y) either += 1;
  }
  return either ? both / either : 1;
}
