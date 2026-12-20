// A stretch of sound as pitches that overlap with those of the stretches beside it: X[k] = Σ x[n] cos(2π/N · (n + ½ + N/4)(k + ½)).

const made = new Map();
/** A function that gives the N/2 pitches of N (a power of two) samples. */
export function mdct(N) {
  if (made.has(N)) return made.get(N);
  const n = N / 4;
  const [pc, ps] = [new Float64Array(n), new Float64Array(n)];
  for (let k = 0; k < n; k++) { const a = (-2 * Math.PI * (k + 1 / 8)) / N; pc[k] = Math.cos(a); ps[k] = Math.sin(a); }
  const [tc, ts] = [new Float64Array(n / 2), new Float64Array(n / 2)];
  for (let k = 0; k < n / 2; k++) { const a = (-2 * Math.PI * k) / n; tc[k] = Math.cos(a); ts[k] = Math.sin(a); }
  const bits = Math.log2(n);
  const rev = Uint32Array.from({ length: n }, (_, i) => { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); return r; });
  const [r, re, im] = [new Float64Array(N), new Float64Array(n), new Float64Array(n)];
  const run = (x, out = new Float64Array(N / 2)) => {
    for (let i = 0; i < n; i++) r[i] = -x[i + 3 * n];
    for (let i = n; i < N; i++) r[i] = x[i - n];
    for (let i = 0; i < n; i++) {
      const a = (r[2 * i] - r[N - 1 - 2 * i]) / 2;
      const b = (r[2 * n + 2 * i] - r[2 * n - 1 - 2 * i]) / -2;
      re[rev[i]] = a * pc[i] - b * ps[i];
      im[rev[i]] = a * ps[i] + b * pc[i];
    }
    for (let len = 2; len <= n; len <<= 1) {
      const [half, step] = [len >> 1, n / len];
      for (let i = 0; i < n; i += len) for (let k = 0; k < half; k++) {
        const [p, q, c, s] = [i + k, i + k + half, tc[k * step], ts[k * step]];
        const a = re[q] * c - im[q] * s;
        const b = re[q] * s + im[q] * c;
        re[q] = re[p] - a; im[q] = im[p] - b; re[p] += a; im[p] += b;
      }
    }
    for (let i = 0; i < n; i++) { out[2 * i] = 2 * (re[i] * pc[i] - im[i] * ps[i]); out[N / 2 - 1 - 2 * i] = -2 * (re[i] * ps[i] + im[i] * pc[i]); }
    return out;
  };
  made.set(N, run);
  return run;
}
