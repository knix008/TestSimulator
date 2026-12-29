// Finds the distribution that describes measured times best: each candidate gets the
// parameters of the data (moments or maximum likelihood), the Kolmogorov–Smirnov
// distance says how far it is from the data, and the closest one wins — a simpler one
// when it is as good.
import { gammaFn } from '../sim/random.js';

const round = (v) => +Number(v).toPrecision(5);

function erf(x) { const t = 1 / (1 + 0.5 * Math.abs(x)); const y = 1 - t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))); return x >= 0 ? y : -y; }
const normalCdf = (x, m, s) => 0.5 * (1 + erf((x - m) / (s * Math.SQRT2)));
/** Regularized lower incomplete gamma P(a, x). */
function gammaP(a, x) {
  if (x <= 0) return 0;
  const lead = Math.exp(a * Math.log(x) - x - logGamma(a));
  if (x < a + 1) { let sum = 1 / a; let term = sum; for (let n = 1; n < 500; n++) { term *= x / (a + n); sum += term; if (term < sum * 1e-12) break; } return sum * lead; }
  let b = x + 1 - a; let c = 1e300; let d = 1 / b; let h = d;
  for (let i = 1; i < 500; i++) { const an = -i * (i - a); b += 2; d = 1 / (an * d + b || 1e-300); c = b + an / c || 1e-300; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-12) break; }
  return 1 - lead * h;
}
function logGamma(x) { if (x < 100) return Math.log(gammaFn(x)); return (x - 0.5) * Math.log(x) - x + 0.5 * Math.log(2 * Math.PI) + 1 / (12 * x); }

/** Cumulative distribution of a fitted distribution. */
export function cdf(d, x) {
  switch (d.type) {
    case 'constant': return x >= d.value ? 1 : 0;
    case 'uniform': return Math.max(0, Math.min(1, (x - d.min) / (d.max - d.min)));
    case 'triangular': { const { min: a, mode: c, max: b } = d; if (x <= a) return 0; if (x >= b) return 1; return x < c ? (x - a) ** 2 / ((b - a) * (c - a)) : 1 - (b - x) ** 2 / ((b - a) * (b - c)); }
    case 'normal': return normalCdf(x, d.mean, d.sd);
    case 'exponential': return x <= 0 ? 0 : 1 - Math.exp(-x / d.mean);
    case 'lognormal': { if (x <= 0) return 0; const s2 = Math.log(1 + (d.sd / d.mean) ** 2); return normalCdf(Math.log(x), Math.log(d.mean) - s2 / 2, Math.sqrt(s2)); }
    case 'gamma': return gammaP(d.shape, x / d.scale);
    case 'weibull': return x <= 0 ? 0 : 1 - Math.exp(-((x / d.scale) ** d.shape));
    default: return NaN;
  }
}

/** Largest gap between the data's steps and the distribution. */
export function ksDistance(sorted, d) {
  const n = sorted.length; let worst = 0;
  for (let i = 0; i < n; i++) { const f = cdf(d, sorted[i]); worst = Math.max(worst, Math.abs(f - i / n), Math.abs((i + 1) / n - f)); }
  return worst;
}

/** How likely a gap this large is when the distribution is right (1 = fits, below 0.05 = does not). */
export function ksProbability(distance, n) {
  const l = (Math.sqrt(n) + 0.12 + 0.11 / Math.sqrt(n)) * distance; let sum = 0;
  if (l < 0.2) return 1;
  for (let k = 1; k <= 100; k++) sum += 2 * (-1) ** (k - 1) * Math.exp(-2 * k * k * l * l);
  return Math.max(0, Math.min(1, sum));
}

function weibull(values, mean, sd) {
  if (values[0] <= 0) return null;
  const logs = values.map(Math.log); const ml = logs.reduce((a, b) => a + b, 0) / logs.length;
  let k = Math.max(0.1, (sd / mean) ** -1.086);
  for (let i = 0; i < 60; i++) {
    let s0 = 0; let s1 = 0; let s2 = 0;
    for (let j = 0; j < values.length; j++) { const p = (values[j] / values[values.length - 1]) ** k; s0 += p; s1 += p * logs[j]; s2 += p * logs[j] ** 2; }
    const f = s1 / s0 - 1 / k - ml; const step = f / ((s2 * s0 - s1 * s1) / (s0 * s0) + 1 / (k * k));
    k = Math.max(k / 3, k - step);
    if (Math.abs(step) < 1e-9 * k) break;
  }
  const top = values[values.length - 1];
  return { type: 'weibull', shape: k, scale: top * (values.reduce((s, v) => s + (v / top) ** k, 0) / values.length) ** (1 / k) };
}

/** { dist, ks, p, n, mean, sd, all: [{ dist, ks }] } for measured values (≥ 0). */
export function fitBest(input) {
  const values = [...input].sort((a, b) => a - b); const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / n; const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  const lo = values[0]; const hi = values[n - 1];
  if (!(sd > mean * 0.002)) return { dist: { type: 'constant', value: round(mean) }, ks: 0, p: 1, n, mean, sd, all: [] };
  const pad = (hi - lo) / Math.max(4, n - 1);
  const a = Math.max(0, lo - pad); const b = hi + pad; const mode = Math.max(a, Math.min(b, 3 * mean - a - b));
  const list = [
    { type: 'exponential', mean }, { type: 'normal', mean, sd }, { type: 'uniform', min: a, max: b }, { type: 'triangular', min: a, mode, max: b },
    ...(lo > 0 ? [lognormal(values), { type: 'gamma', shape: (mean / sd) ** 2, scale: sd ** 2 / mean }, weibull(values, mean, sd)] : []),
  ].filter(Boolean);
  const all = list.map((d) => ({ dist: Object.fromEntries(Object.entries(d).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v])), ks: ksDistance(values, d) })).sort((x, y) => x.ks - y.ks);
  // Within the noise of n values the simplest candidate is as good as the closest one.
  const best = all.find((c) => c.dist.type === 'exponential' && c.ks < all[0].ks + 0.25 / Math.sqrt(n)) ?? all[0];
  return { dist: best.dist, ks: best.ks, p: ksProbability(best.ks, n), n, mean, sd, all };
}
function lognormal(values) {
  const logs = values.map(Math.log); const m = logs.reduce((s, v) => s + v, 0) / logs.length; const s2 = logs.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, logs.length - 1);
  const mean = Math.exp(m + s2 / 2);
  return { type: 'lognormal', mean, sd: mean * Math.sqrt(Math.exp(s2) - 1) };
}
