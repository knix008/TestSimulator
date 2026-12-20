// A picture spread by a large even kernel, worked out as waves: the time it takes hardly depends on how large the kernel is.

/** Two channels at once as one complex signal, in place; `n` is a power of two. */
function wave(re, im, n, tables, back) {
  const { turn, cos, sin } = tables;
  for (let i = 0; i < n; i++) { const j = turn[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2; const step = n / size;
    for (let a = 0; a < n; a += size) for (let k = 0, t = 0; k < half; k++, t += step) {
      const [p, q] = [a + k, a + k + half];
      const [c, s] = [cos[t], back ? sin[t] : -sin[t]];
      const x = re[q] * c - im[q] * s; const y = re[q] * s + im[q] * c;
      re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y;
    }
  }
}
function tablesFor(n) {
  const bits = Math.log2(n);
  const turn = Uint32Array.from({ length: n }, (_, i) => { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); return r; });
  return { turn, cos: Float64Array.from({ length: n / 2 || 1 }, (_, i) => Math.cos((2 * Math.PI * i) / n)), sin: Float64Array.from({ length: n / 2 || 1 }, (_, i) => Math.sin((2 * Math.PI * i) / n)) };
}
function plane(re, im, w, h, tw, th, back) {
  const [a, b] = [new Float64Array(h), new Float64Array(h)];
  const rows = () => { for (let y = 0; y < h; y++) wave(re.subarray(y * w, (y + 1) * w), im.subarray(y * w, (y + 1) * w), w, tw, back); };
  const columns = () => { for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) { a[y] = re[y * w + x]; b[y] = im[y * w + x]; } wave(a, b, h, th, back); for (let y = 0; y < h; y++) { re[y * w + x] = a[y]; im[y * w + x] = b[y]; } } };
  if (back) { columns(); rows(); } else { rows(); columns(); }
}
const powerFrom = (n) => { let p = 1; while (p < n) p *= 2; return p; };

/** Spreads the three colours of a picture. `weight(x, y)`: the kernel, alike in every quarter, out to `reach` pixels; the whole is brought to one. Beyond the edge is black. */
export function spreadBy(img, reach, weight, out) {
  const [w, h] = [powerFrom(img.width + reach), powerFrom(img.height + reach)];
  const [tw, th] = [tablesFor(w), tablesFor(h)];
  const n = w * h;
  const [kr, ki] = [new Float64Array(n), new Float64Array(n)];
  let sum = 0;
  for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) { const k = weight(Math.abs(x), Math.abs(y)); sum += k; kr[((y + h) % h) * w + ((x + w) % w)] += k; }
  plane(kr, ki, w, h, tw, th, false);
  for (const channels of [[0, 1], [2]]) {
    const [re, im] = [new Float64Array(n), new Float64Array(n)];
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) { const s = (y * img.width + x) * 4; re[y * w + x] = img.data[s + channels[0]]; if (channels.length > 1) im[y * w + x] = img.data[s + channels[1]]; }
    plane(re, im, w, h, tw, th, false);
    for (let i = 0; i < n; i++) { const [a, b, c, d] = [re[i], im[i], kr[i], ki[i]]; re[i] = a * c - b * d; im[i] = a * d + b * c; }
    plane(re, im, w, h, tw, th, true);
    const k = 1 / (n * (sum || 1));
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) { const o = (y * img.width + x) * 4; out[o + channels[0]] = re[y * w + x] * k; if (channels.length > 1) out[o + channels[1]] = im[y * w + x] * k; }
  }
}
