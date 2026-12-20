// How loud a fault may be without being heard: what is loud hides what is quiet beside it, the more the nearer it is and the more it is noise.

const N = 2048;
const bark = (hz) => 13 * Math.atan(0.00076 * hz) + 3.5 * Math.atan((hz / 7500) ** 2);
/** The quietest that is heard at a pitch, in dB, where the loudest sound there can be is 96. */
const quiet = (hz) => { const k = Math.max(0.15, hz / 1000); return 3.64 * k ** -0.8 - 6.5 * Math.exp(-0.6 * (k - 3.3) ** 2) + 1e-3 * k ** 4; };

const WIN = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / N));
const WSUM = WIN.reduce((a, w) => a + w * w, 0);
const [TC, TS] = [Float64Array.from({ length: N / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / N)), Float64Array.from({ length: N / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / N))];
const REV = Uint16Array.from({ length: N }, (_, i) => { let r = 0; for (let b = 1, v = i; b < N; b <<= 1, v >>= 1) r = (r << 1) | (v & 1); return r; });

/** The power of each of the 1025 pitches around `middle`, in mean squares that add up to the sound's own. */
export function powerAt(x, middle, out = new Float64Array(N / 2 + 1)) {
  const [re, im] = [new Float64Array(N), new Float64Array(N)];
  const from = middle - N / 2;
  for (let i = 0; i < N; i++) { const j = from + i; if (j >= 0 && j < x.length) re[REV[i]] = x[j] * WIN[i]; }
  for (let len = 2; len <= N; len <<= 1) {
    const [half, step] = [len >> 1, N / len];
    for (let i = 0; i < N; i += len) for (let k = 0; k < half; k++) {
      const [c, s, p, q] = [TC[k * step], TS[k * step], i + k, i + k + half];
      const [a, b] = [re[q] * c - im[q] * s, re[q] * s + im[q] * c];
      re[q] = re[p] - a; im[q] = im[p] - b; re[p] += a; im[p] += b;
    }
  }
  for (let k = 0; k <= N / 2; k++) out[k] = ((k && k < N / 2 ? 2 : 1) * (re[k] * re[k] + im[k] * im[k])) / (N * WSUM);
  return out;
}

const plans = new Map();
function planOf(rate) {
  if (plans.has(rate)) return plans.get(rate);
  const parts = []; // { from, to } of pitches, a third of a bark each
  for (let k = 0; k <= N / 2;) { const b = bark((k * rate) / N); let e = k + 1; while (e <= N / 2 && bark((e * rate) / N) < b + 0.33) e++; parts.push({ from: k, to: e, bark: bark(((k + e - 1) / 2) * (rate / N)) }); k = e; }
  const spread = parts.map((a) => parts.map((b) => { const d = a.bark - b.bark; return 10 ** ((d < 0 ? 27 * d : -13 * d) / 10); }));
  for (const p of parts) p.quiet = Math.min(...Array.from({ length: p.to - p.from }, (_, i) => 10 ** ((quiet(((p.from + i) * rate) / N) - 96) / 10))) / 3;
  const plan = { parts, spread };
  plans.set(rate, plan);
  return plan;
}

/** The most power a fault may have at each pitch, from the power there is. */
export function hiddenBelow(power, rate, out = new Float64Array(N / 2 + 1)) {
  const { parts, spread } = planOf(rate);
  const loud = parts.map(({ from, to }) => {
    let sum = 1e-20; let logs = 0; let top = 0;
    for (let k = from; k < to; k++) { const v = power[k] + 1e-20; sum += v; logs += Math.log(v); if (v > top) top = v; }
    const n = to - from;
    // Even power is noise, a peak a tone.
    const flat = n > 2 ? Math.exp(logs / n) / (sum / n) : 0.1;
    const tone = Math.max(0, Math.min(1, -Math.log10(flat) / 1.2));
    return { sum, hides: sum * 10 ** (-(9 + 18 * tone) / 10) };
  });
  parts.forEach(({ from, to, quiet: low }, i) => {
    let sum = 0;
    for (let j = 0; j < parts.length; j++) sum += loud[j].hides * spread[i][j];
    const each = Math.max(sum / (to - from), low);
    for (let k = from; k < to; k++) out[k] = each;
  });
  return out;
}
export const PITCHES = N;
/** Sum over pitches from `a` to `b` (Hz), with shares at the ends. */
export function between(values, rate, a, b) {
  const [x, y] = [(a * N) / rate + 0.5, (b * N) / rate + 0.5];
  let sum = 0;
  for (let k = Math.max(0, Math.floor(x)); k < Math.min(values.length, Math.ceil(y)); k++) sum += values[k] * (Math.min(k + 1, y) - Math.max(k, x));
  return sum;
}
