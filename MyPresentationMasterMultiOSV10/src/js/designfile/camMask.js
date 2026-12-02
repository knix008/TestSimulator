// package designfile — camera background masks (DOM-free): the person against a learned background,
// and a colour key. Masks are Float32Array 0..1 (1 = keep the pixel).
/** Pixel helpers (DOM-free, tested): squared colour distance and the person mask from a learned background. */
export function colorDist2(r, g, b, k) { const dr = r - k[0], dg = g - k[1], db = b - k[2]; return dr * dr + dg * dg + db * db; }
export function personMask(frame, bg, w, h, threshold = 38) {
  const n = w * h, m = new Float32Array(n);
  const t2 = threshold * threshold;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const d = colorDist2(frame[o], frame[o + 1], frame[o + 2], [bg[o], bg[o + 1], bg[o + 2]]);
    m[i] = d > t2 ? 1 : d > t2 * 0.35 ? (d - t2 * 0.35) / (t2 * 0.65) : 0;
  }
  // close small holes: 3×3 box blur twice
  for (let pass = 0; pass < 2; pass++) {
    const c = m.slice();
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += c[(y + dy) * w + x + dx];
      m[y * w + x] = s / 9;
    }
  }
  return m;
}
/** Key mask: 1 where the pixel is NOT the key colour (keeps the person). */
export function keyMask(frame, w, h, key, tol = 80) {
  const n = w * h, m = new Float32Array(n), t2 = tol * tol;
  for (let i = 0; i < n; i++) { const o = i * 4; const d = colorDist2(frame[o], frame[o + 1], frame[o + 2], key); m[i] = d < t2 * 0.6 ? 0 : d < t2 ? (d - t2 * 0.6) / (t2 * 0.4) : 1; }
  return m;
}
