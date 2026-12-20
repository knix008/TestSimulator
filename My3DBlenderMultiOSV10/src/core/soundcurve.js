// How loud a sound is over time, one value a frame: what "Sound to Samples" puts on a curve.

/** One pass of a second-order filter that lets through what is below (or above) a frequency. */
function pass(x, rate, frequency, above) {
  const w = (2 * Math.PI * Math.min(frequency, rate / 2 - 1e-3)) / rate;
  const a = Math.sin(w) / 2;
  const c = Math.cos(w);
  const n = 1 + a;
  const [b0, b1] = above ? [(1 + c) / 2 / n, -(1 + c) / n] : [(1 - c) / 2 / n, (1 - c) / n];
  const [a1, a2] = [(-2 * c) / n, (1 - a) / n];
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < x.length; i++) {
    const y = b0 * (x[i] + x2) + b1 * x1 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y;
    x[i] = y;
  }
}

/** `sound` is { rate, channels }. Returns a value for each frame of it. */
export function soundLoudness(sound, fps, { low = 0, high = 100000, attack = 0.005, release = 0.2, threshold = 0, accumulate = false, additive = false, square = false, squareThreshold = 0.1 } = {}) {
  const { rate, channels } = sound;
  const length = channels[0]?.length ?? 0;
  const x = new Float64Array(length);
  for (const c of channels) for (let i = 0; i < length; i++) x[i] += c[i];
  if (high < rate / 2) pass(x, rate, high, false);
  if (low > 0) pass(x, rate, low, true);
  // It follows the sound up within the attack time, down within the release time: each the time to come within a tenth.
  const [up, down] = [attack, release].map((s) => (s > 0 ? 0.1 ** (1 / (rate * s)) : 0));
  let now = 0;
  for (let i = 0; i < length; i++) {
    let v = Math.abs(x[i]);
    if (v < threshold) v = 0;
    const k = v > now ? up : down;
    now = k * now + (1 - k) * v;
    x[i] = now;
  }
  const out = new Array(Math.floor((length / rate) * fps + 1e-6));
  let sum = 0;
  let last = 0;
  for (let f = 0; f < out.length; f++) {
    const at = (f / fps) * rate;
    const i = Math.min(length - 1, Math.floor(at));
    let v = x[i] + (x[Math.min(length - 1, i + 1)] - x[i]) * (at - i);
    if (square) v = v > squareThreshold ? 1 : 0;
    if (accumulate) {
      // Only what it rises by counts, so that it never falls back.
      if (v > last) sum += v - last;
      last = v;
      out[f] = additive ? sum + v : sum;
    } else if (additive) { sum += v; out[f] = sum; } else out[f] = v;
  }
  return out;
}
