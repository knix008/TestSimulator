// Audio clean-up done offline on decoded sound: noise reduction (spectral gating), voice clean-up
// (rumble cut, presence lift, gentle compression) and loudness normalisation. Planar Float32 in, planar out.

const FRAME = 2048;
const HOP = FRAME / 4;

/** In-place radix-2 FFT of (re, im). `inverse` runs the inverse transform (scaled by 1/n). */
export function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k += 1) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i += 1) { re[i] /= n; im[i] /= n; }
}

const hann = (() => {
  const w = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i += 1) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME);
  return w;
})();

/** Magnitude spectra of one channel, frame by frame (Float32Array of FRAME/2+1 each). */
function spectra(x) {
  const frames = Math.max(1, Math.ceil(x.length / HOP));
  const out = [];
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  for (let f = 0; f < frames; f += 1) {
    const at = f * HOP - FRAME / 2;
    for (let i = 0; i < FRAME; i += 1) { const j = at + i; re[i] = j >= 0 && j < x.length ? x[j] * hann[i] : 0; im[i] = 0; }
    fft(re, im);
    const mag = new Float32Array(FRAME / 2 + 1);
    for (let k = 0; k <= FRAME / 2; k += 1) mag[k] = Math.hypot(re[k], im[k]);
    out.push(mag);
  }
  return out;
}

/** The noise floor per frequency bin: the mean spectrum of the quietest tenth of the frames. */
export function noiseProfile(channels) {
  const mono = mixDown(channels);
  const mags = spectra(mono);
  const energy = mags.map((m, i) => [m.reduce((s, v) => s + v * v, 0), i]).sort((a, b) => a[0] - b[0]);
  const take = energy.slice(0, Math.max(1, Math.round(mags.length / 10)));
  const profile = new Float32Array(FRAME / 2 + 1);
  for (const [, i] of take) for (let k = 0; k < profile.length; k += 1) profile[k] += mags[i][k] / take.length;
  return profile;
}

/**
 * Spectral-gating noise reduction. Each bin is turned down by how close it is to the noise floor; `strength`
 * 0..1 sets how far (1 = up to −30 dB). Gains are smoothed over time so the result does not warble.
 */
export function denoise(channels, rate, { strength = 0.8, profile = null } = {}) {
  const noise = profile ?? noiseProfile(channels);
  const floor = 10 ** ((-30 * Math.max(0, Math.min(1, strength))) / 20);
  const bins = FRAME / 2 + 1;
  return channels.map((x) => {
    const out = new Float32Array(x.length);
    const norm = new Float32Array(x.length + FRAME);
    const re = new Float64Array(FRAME);
    const im = new Float64Array(FRAME);
    const prev = new Float32Array(bins).fill(1);
    const frames = Math.max(1, Math.ceil(x.length / HOP));
    for (let f = 0; f < frames; f += 1) {
      const at = f * HOP - FRAME / 2;
      for (let i = 0; i < FRAME; i += 1) { const j = at + i; re[i] = j >= 0 && j < x.length ? x[j] * hann[i] : 0; im[i] = 0; }
      fft(re, im);
      for (let k = 0; k < bins; k += 1) {
        const mag = Math.hypot(re[k], im[k]);
        const snr = mag / (noise[k] * 2 + 1e-12);
        let g = snr <= 1 ? floor : Math.max(floor, 1 - 1 / (snr * snr));
        g = Math.max(g, prev[k] * 0.6);
        prev[k] = g;
        re[k] *= g; im[k] *= g;
        if (k > 0 && k < FRAME / 2) { re[FRAME - k] *= g; im[FRAME - k] *= g; }
      }
      fft(re, im, true);
      for (let i = 0; i < FRAME; i += 1) {
        const j = at + i;
        if (j < 0 || j >= x.length) continue;
        out[j] += re[i] * hann[i];
        norm[j] += hann[i] * hann[i];
      }
    }
    for (let j = 0; j < x.length; j += 1) if (norm[j] > 1e-6) out[j] /= norm[j];
    return out;
  });
}

/** A biquad filter (RBJ cookbook) run over a channel. `type` is 'highpass' or 'peaking'. */
export function biquad(x, rate, { type, freq, q = 0.707, gain = 0 }) {
  const w = (2 * Math.PI * freq) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const A = 10 ** (gain / 40);
  let b0; let b1; let b2; let a0; let a1; let a2;
  if (type === 'highpass') {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else {
    b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
  }
  const out = new Float32Array(x.length);
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < x.length; i += 1) {
    const y = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y;
    out[i] = y;
  }
  return out;
}

/** A simple feed-forward compressor (threshold dB, ratio) with fast attack and slow release. */
export function compress(x, rate, { threshold = -20, ratio = 3, attack = 0.005, release = 0.15 } = {}) {
  const out = new Float32Array(x.length);
  const ga = Math.exp(-1 / (rate * attack));
  const gr = Math.exp(-1 / (rate * release));
  let env = 0;
  for (let i = 0; i < x.length; i += 1) {
    const v = Math.abs(x[i]);
    env = v > env ? ga * env + (1 - ga) * v : gr * env + (1 - gr) * v;
    const db = 20 * Math.log10(env + 1e-9);
    const over = db - threshold;
    const gain = over > 0 ? 10 ** ((-over * (1 - 1 / ratio)) / 20) : 1;
    out[i] = x[i] * gain;
  }
  return out;
}

/** Scales the channels so the loudest sample reaches `peak` dBFS. */
export function normalize(channels, peak = -1) {
  let max = 0;
  for (const ch of channels) for (let i = 0; i < ch.length; i += 1) max = Math.max(max, Math.abs(ch[i]));
  if (max < 1e-6) return channels;
  const k = 10 ** (peak / 20) / max;
  return channels.map((ch) => ch.map((v) => v * k));
}

/** Voice clean-up: noise reduction, rumble cut at 80 Hz, a presence lift at 3 kHz, compression, normalisation. */
export function cleanVoice(channels, rate, { strength = 0.8, denoise: doDenoise = true } = {}) {
  let out = doDenoise ? denoise(channels, rate, { strength }) : channels;
  out = out.map((ch) => biquad(ch, rate, { type: 'highpass', freq: 80 }));
  out = out.map((ch) => biquad(ch, rate, { type: 'peaking', freq: 3000, q: 1, gain: 3 }));
  out = out.map((ch) => compress(ch, rate));
  return normalize(out, -1);
}

/** The average of the channels. */
export function mixDown(channels) {
  if (channels.length === 1) return channels[0];
  const n = Math.min(...channels.map((c) => c.length));
  const out = new Float32Array(n);
  for (const ch of channels) for (let i = 0; i < n; i += 1) out[i] += ch[i] / channels.length;
  return out;
}
