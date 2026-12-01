// Remove Background (PowerPoint) — GrabCut: colour models (Gaussian mixtures) for the
// foreground and the background, and a min-cut of the pixel graph (Boykov–Kolmogorov
// max-flow on the 8-connected grid), repeated a few times. Works on a downscaled copy
// (≤ ~320 px); the mask is scaled back up when the picture is rendered. DOM-free.

const DX = [1, -1, 0, 0, 1, -1, 1, -1], DY = [0, 0, 1, -1, 1, -1, -1, 1];
const DLEN = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];
const EPS = 1e-9;

/** Neighbour table: nb[p * 8 + d] = index of the neighbour in direction d, or −1. opp(d) = d ^ 1. */
export function gridNeighbours(w, h) {
  const nb = new Int32Array(w * h * 8);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x;
    for (let d = 0; d < 8; d++) {
      const xx = x + DX[d], yy = y + DY[d];
      nb[p * 8 + d] = xx >= 0 && yy >= 0 && xx < w && yy < h ? yy * w + xx : -1;
    }
  }
  return nb;
}

/**
 * Max-flow / min-cut on a grid graph (Boykov–Kolmogorov).
 * tcap[p]: > 0 capacity from the source, < 0 to the sink (net terminal capacity).
 * ncap[p*8+d]: capacity of the edge p → neighbour d (both directions given).
 * Returns { flow, source: Uint8Array (1 = source side) }. tcap / ncap are consumed.
 */
export function maxflowGrid(w, h, tcap, ncap, nb = gridNeighbours(w, h)) {
  const n = w * h;
  const tree = new Uint8Array(n);                 // 0 free, 1 source tree, 2 sink tree
  const parent = new Int8Array(n).fill(-1);       // direction to the parent, 8 = terminal, −1 none
  const ts = new Int32Array(n), dist = new Int32Array(n);
  const queue = new Int32Array(n + 1), inQ = new Uint8Array(n);
  let head = 0, tail = 0;
  const push = (p) => { if (inQ[p]) return; inQ[p] = 1; queue[tail] = p; tail = tail === n ? 0 : tail + 1; };
  const orphans = new Int32Array(n);
  let no = 0, TIME = 0, flow = 0;
  for (let p = 0; p < n; p++) {
    if (tcap[p] > EPS) { tree[p] = 1; parent[p] = 8; dist[p] = 1; push(p); }
    else if (tcap[p] < -EPS) { tree[p] = 2; parent[p] = 8; dist[p] = 1; push(p); }
  }
  for (;;) {
    // ── grow ──
    let s = -1, tn = -1, sd = -1;
    while (head !== tail) {
      const p = queue[head];
      if (tree[p] === 0) { inQ[p] = 0; head = head === n ? 0 : head + 1; continue; }
      const tp = tree[p];
      for (let d = 0; d < 8; d++) {
        const q = nb[p * 8 + d];
        if (q < 0) continue;
        if ((tp === 1 ? ncap[p * 8 + d] : ncap[q * 8 + (d ^ 1)]) <= EPS) continue;
        if (tree[q] === 0) { tree[q] = tp; parent[q] = d ^ 1; dist[q] = dist[p] + 1; ts[q] = ts[p]; push(q); }
        else if (tree[q] !== tp) { if (tp === 1) { s = p; tn = q; sd = d; } else { s = q; tn = p; sd = d ^ 1; } break; }
      }
      if (s >= 0) break;
      inQ[p] = 0; head = head === n ? 0 : head + 1;
    }
    if (s < 0) break;
    TIME++;
    // ── augment ──
    let f = ncap[s * 8 + sd], x;
    for (x = s; parent[x] !== 8;) { const dp = parent[x], y = nb[x * 8 + dp]; f = Math.min(f, ncap[y * 8 + (dp ^ 1)]); x = y; }
    f = Math.min(f, tcap[x]);
    for (x = tn; parent[x] !== 8;) { const dp = parent[x], y = nb[x * 8 + dp]; f = Math.min(f, ncap[x * 8 + dp]); x = y; }
    f = Math.min(f, -tcap[x]);
    ncap[s * 8 + sd] -= f; ncap[tn * 8 + (sd ^ 1)] += f;
    for (x = s; parent[x] !== 8;) {
      const dp = parent[x], y = nb[x * 8 + dp];
      ncap[y * 8 + (dp ^ 1)] -= f; ncap[x * 8 + dp] += f;
      if (ncap[y * 8 + (dp ^ 1)] <= EPS) { parent[x] = -1; orphans[no++] = x; }
      x = y;
    }
    tcap[x] -= f; if (tcap[x] <= EPS) { parent[x] = -1; orphans[no++] = x; }
    for (x = tn; parent[x] !== 8;) {
      const dp = parent[x], y = nb[x * 8 + dp];
      ncap[x * 8 + dp] -= f; ncap[y * 8 + (dp ^ 1)] += f;
      if (ncap[x * 8 + dp] <= EPS) { parent[x] = -1; orphans[no++] = x; }
      x = y;
    }
    tcap[x] += f; if (tcap[x] >= -EPS) { parent[x] = -1; orphans[no++] = x; }
    flow += f;
    // ── adopt ──
    while (no) {
      const p = orphans[--no], tp = tree[p];
      let bestD = -1, bestDist = 1e9;
      for (let d = 0; d < 8; d++) {
        const q = nb[p * 8 + d];
        if (q < 0 || tree[q] !== tp) continue;
        if ((tp === 1 ? ncap[q * 8 + (d ^ 1)] : ncap[p * 8 + d]) <= EPS) continue;
        let j = q, dd = 0, ok = false;
        for (;;) {
          if (ts[j] === TIME) { dd += dist[j]; ok = true; break; }
          const a = parent[j];
          dd++;
          if (a === 8) { ts[j] = TIME; dist[j] = 1; ok = true; break; }
          if (a === -1) break;
          j = nb[j * 8 + a];
        }
        if (!ok) continue;
        if (dd < bestDist) { bestDist = dd; bestD = d; }
        for (j = q; ts[j] !== TIME; j = nb[j * 8 + parent[j]]) { ts[j] = TIME; dist[j] = dd--; }
      }
      if (bestD >= 0) { parent[p] = bestD; ts[p] = TIME; dist[p] = bestDist + 1; continue; }
      for (let d = 0; d < 8; d++) {
        const q = nb[p * 8 + d];
        if (q < 0 || tree[q] !== tp) continue;
        if ((tp === 1 ? ncap[q * 8 + (d ^ 1)] : ncap[p * 8 + d]) > EPS) push(q);
        const a = parent[q];
        if (a >= 0 && a !== 8 && nb[q * 8 + a] === p) { parent[q] = -1; orphans[no++] = q; }
      }
      tree[p] = 0;
    }
  }
  const source = new Uint8Array(n);
  for (let p = 0; p < n; p++) source[p] = tree[p] === 1 ? 1 : 0;
  return { flow, source };
}

// ───────────────────────── Gaussian mixtures ─────────────────────────
function kmeans(X, idx, K, iters = 8) {
  const m = idx.length, assign = new Uint8Array(m);
  if (!m) return assign;
  const C = new Float64Array(K * 3);
  for (let k = 0; k < K; k++) { const i = idx[Math.floor(((k + 0.5) * m) / K)] * 3; C[k * 3] = X[i]; C[k * 3 + 1] = X[i + 1]; C[k * 3 + 2] = X[i + 2]; }
  // spread the seeds: farthest-point for the rest
  for (let k = 1; k < K; k++) {
    let best = -1, bd = -1;
    for (let s = 0; s < m; s += Math.max(1, (m / 2000) | 0)) {
      const i = idx[s] * 3;
      let md = Infinity;
      for (let c = 0; c < k; c++) { const a = X[i] - C[c * 3], b = X[i + 1] - C[c * 3 + 1], e = X[i + 2] - C[c * 3 + 2]; md = Math.min(md, a * a + b * b + e * e); }
      if (md > bd) { bd = md; best = i; }
    }
    if (best >= 0) { C[k * 3] = X[best]; C[k * 3 + 1] = X[best + 1]; C[k * 3 + 2] = X[best + 2]; }
  }
  for (let it = 0; it < iters; it++) {
    const S = new Float64Array(K * 3), N = new Float64Array(K);
    for (let s = 0; s < m; s++) {
      const i = idx[s] * 3;
      let bk = 0, bd = Infinity;
      for (let k = 0; k < K; k++) { const a = X[i] - C[k * 3], b = X[i + 1] - C[k * 3 + 1], e = X[i + 2] - C[k * 3 + 2], d = a * a + b * b + e * e; if (d < bd) { bd = d; bk = k; } }
      assign[s] = bk; S[bk * 3] += X[i]; S[bk * 3 + 1] += X[i + 1]; S[bk * 3 + 2] += X[i + 2]; N[bk]++;
    }
    for (let k = 0; k < K; k++) if (N[k]) { C[k * 3] = S[k * 3] / N[k]; C[k * 3 + 1] = S[k * 3 + 1] / N[k]; C[k * 3 + 2] = S[k * 3 + 2] / N[k]; }
  }
  return assign;
}

/** Fit a K-component GMM to the pixels idx (with component assignment). */
export function learnGMM(X, idx, assign, K) {
  const comps = [];
  const m = idx.length;
  for (let k = 0; k < K; k++) {
    let n = 0;
    const mu = [0, 0, 0], c = new Float64Array(9);
    for (let s = 0; s < m; s++) if (assign[s] === k) { const i = idx[s] * 3; n++; mu[0] += X[i]; mu[1] += X[i + 1]; mu[2] += X[i + 2]; }
    if (!n) continue;
    mu[0] /= n; mu[1] /= n; mu[2] /= n;
    for (let s = 0; s < m; s++) if (assign[s] === k) {
      const i = idx[s] * 3, v = [X[i] - mu[0], X[i + 1] - mu[1], X[i + 2] - mu[2]];
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) c[a * 3 + b] += v[a] * v[b];
    }
    for (let a = 0; a < 9; a++) c[a] /= n;
    c[0] += 4; c[4] += 4; c[8] += 4;   // regularise (colour units 0..255)
    const det = c[0] * (c[4] * c[8] - c[5] * c[7]) - c[1] * (c[3] * c[8] - c[5] * c[6]) + c[2] * (c[3] * c[7] - c[4] * c[6]);
    const inv = [
      (c[4] * c[8] - c[5] * c[7]) / det, (c[2] * c[7] - c[1] * c[8]) / det, (c[1] * c[5] - c[2] * c[4]) / det,
      (c[5] * c[6] - c[3] * c[8]) / det, (c[0] * c[8] - c[2] * c[6]) / det, (c[2] * c[3] - c[0] * c[5]) / det,
      (c[3] * c[7] - c[4] * c[6]) / det, (c[1] * c[6] - c[0] * c[7]) / det, (c[0] * c[4] - c[1] * c[3]) / det,
    ];
    comps.push({ w: n / m, mu, inv, norm: 1 / Math.sqrt(Math.max(det, 1e-12)), k });
  }
  return comps;
}
function compLike(c, r, g, b) {
  const x = r - c.mu[0], y = g - c.mu[1], z = b - c.mu[2], iv = c.inv;
  const q = x * (iv[0] * x + iv[1] * y + iv[2] * z) + y * (iv[3] * x + iv[4] * y + iv[5] * z) + z * (iv[6] * x + iv[7] * y + iv[8] * z);
  return c.w * c.norm * Math.exp(-0.5 * q);
}
export function gmmLike(comps, r, g, b) { let s = 0; for (const c of comps) s += compLike(c, r, g, b); return s; }
function gmmArgmax(comps, r, g, b) { let bk = 0, bv = -1; for (const c of comps) { const v = compLike(c, r, g, b); if (v > bv) { bv = v; bk = c.k; } } return bk; }

// ───────────────────────── GrabCut ─────────────────────────
export const LBL = { BG: 0, FG: 1, PR_BG: 2, PR_FG: 3 };

/** Paint strokes ([[x0, y0, x1, y1, …] in 0..1]) into the label map. */
export function paintStrokes(labels, w, h, strokes, value, radius) {
  const r = Math.max(1, radius), r2 = r * r;
  const dot = (cx, cy) => {
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, Math.ceil(cy + r)); y++)
      for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++)
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r2) labels[y * w + x] = value;
  };
  for (const s of strokes || []) {
    if (!s || s.length < 2) continue;
    let px = s[0] * (w - 1), py = s[1] * (h - 1);
    dot(px, py);
    for (let i = 2; i + 1 < s.length; i += 2) {
      const x = s[i] * (w - 1), y = s[i + 1] * (h - 1), steps = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / (r * 0.5)));
      for (let k = 1; k <= steps; k++) dot(px + ((x - px) * k) / steps, py + ((y - py) * k) / steps);
      px = x; py = y;
    }
  }
}

/** Remove foreground islands smaller than minArea that hold no "keep" pixel, fill small holes. */
function cleanup(seg, labels, w, h, minArea) {
  const n = w * h, comp = new Int32Array(n).fill(-1), stack = new Int32Array(n);
  for (const val of [1, 0]) {
    for (let p0 = 0; p0 < n; p0++) {
      if (seg[p0] !== val || comp[p0] >= 0) continue;
      let sp = 0, size = 0, anchored = false, touchesBorder = false;
      const list = [];
      stack[sp++] = p0; comp[p0] = p0;
      while (sp) {
        const p = stack[--sp];
        list.push(p); size++;
        if (labels[p] === (val ? LBL.FG : LBL.BG)) anchored = true;
        const x = p % w, y = (p / w) | 0;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesBorder = true;
        if (x > 0 && seg[p - 1] === val && comp[p - 1] < 0) { comp[p - 1] = p0; stack[sp++] = p - 1; }
        if (x < w - 1 && seg[p + 1] === val && comp[p + 1] < 0) { comp[p + 1] = p0; stack[sp++] = p + 1; }
        if (y > 0 && seg[p - w] === val && comp[p - w] < 0) { comp[p - w] = p0; stack[sp++] = p - w; }
        if (y < h - 1 && seg[p + w] === val && comp[p + w] < 0) { comp[p + w] = p0; stack[sp++] = p + w; }
      }
      const small = size < minArea && !anchored && (val === 1 || !touchesBorder);
      if (small) for (const p of list) seg[p] = val ? 0 : 1;
    }
    comp.fill(-1);
  }
}

/**
 * GrabCut on a small RGBA image.
 * opts: { rect: { l, t, r, b } (fractions kept out of the box = background), keep, remove (strokes),
 *         iterations (4), brush (px), labels (Uint8Array, optional start labels) }
 * Returns Uint8Array mask (255 = foreground, 0 = background) of w × h.
 */
export function grabCut(img, opts = {}) {
  const w = img.width, h = img.height, n = w * h, d = img.data, K = 5;
  const X = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { X[i * 3] = d[i * 4]; X[i * 3 + 1] = d[i * 4 + 1]; X[i * 3 + 2] = d[i * 4 + 2]; }
  const labels = new Uint8Array(n);
  const rc = opts.rect || { l: 0.05, t: 0.05, r: 0.05, b: 0.05 };
  const x0 = Math.round(rc.l * w), x1 = Math.round((1 - rc.r) * w), y0 = Math.round(rc.t * h), y1 = Math.round((1 - rc.b) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) labels[y * w + x] = x >= x0 && x < x1 && y >= y0 && y < y1 ? LBL.PR_FG : LBL.BG;
  // transparent pixels of the source are background for sure
  for (let i = 0; i < n; i++) if (d[i * 4 + 3] < 16) labels[i] = LBL.BG;
  const brush = opts.brush || Math.max(2, Math.round(Math.min(w, h) * 0.018));
  paintStrokes(labels, w, h, opts.remove, LBL.BG, brush);
  paintStrokes(labels, w, h, opts.keep, LBL.FG, brush);
  // smoothness weights
  const nb = gridNeighbours(w, h);
  let sum = 0, cnt = 0;
  for (let p = 0; p < n; p++) for (const dd of [0, 2, 4, 6]) {
    const q = nb[p * 8 + dd];
    if (q < 0) continue;
    const a = X[p * 3] - X[q * 3], b = X[p * 3 + 1] - X[q * 3 + 1], c = X[p * 3 + 2] - X[q * 3 + 2];
    sum += a * a + b * b + c * c; cnt++;
  }
  const beta = cnt && sum ? 1 / (2 * (sum / cnt)) : 0;
  const gamma = 50;
  const nw = new Float64Array(n * 8);
  for (let p = 0; p < n; p++) for (let dd = 0; dd < 8; dd++) {
    const q = nb[p * 8 + dd];
    if (q < 0) continue;
    const a = X[p * 3] - X[q * 3], b = X[p * 3 + 1] - X[q * 3 + 1], c = X[p * 3 + 2] - X[q * 3 + 2];
    nw[p * 8 + dd] = (gamma / DLEN[dd]) * Math.exp(-beta * (a * a + b * b + c * c));
  }
  const big = 8 * gamma + 1;
  const iters = opts.iterations || 4;
  let seg = new Uint8Array(n);
  let fg = null, bg = null;
  for (let it = 0; it < iters; it++) {
    const fgIdx = [], bgIdx = [];
    for (let p = 0; p < n; p++) (labels[p] === LBL.FG || labels[p] === LBL.PR_FG ? fgIdx : bgIdx).push(p);
    if (!fgIdx.length || !bgIdx.length) { for (let p = 0; p < n; p++) seg[p] = labels[p] === LBL.FG || labels[p] === LBL.PR_FG ? 1 : 0; break; }
    let fgA, bgA;
    if (it === 0) { fgA = kmeans(X, fgIdx, K); bgA = kmeans(X, bgIdx, K); }
    else {
      fgA = new Uint8Array(fgIdx.length); bgA = new Uint8Array(bgIdx.length);
      fgIdx.forEach((p, s) => { fgA[s] = gmmArgmax(fg, X[p * 3], X[p * 3 + 1], X[p * 3 + 2]); });
      bgIdx.forEach((p, s) => { bgA[s] = gmmArgmax(bg, X[p * 3], X[p * 3 + 1], X[p * 3 + 2]); });
    }
    fg = learnGMM(X, fgIdx, fgA, K); bg = learnGMM(X, bgIdx, bgA, K);
    const tcap = new Float64Array(n);
    for (let p = 0; p < n; p++) {
      const l = labels[p];
      if (l === LBL.FG) tcap[p] = big;
      else if (l === LBL.BG) tcap[p] = -big;
      else {
        const r = X[p * 3], g = X[p * 3 + 1], b = X[p * 3 + 2];
        const dF = -Math.log(Math.max(1e-30, gmmLike(fg, r, g, b))), dB = -Math.log(Math.max(1e-30, gmmLike(bg, r, g, b)));
        tcap[p] = dB - dF;   // source (foreground) capacity = cost of background
      }
    }
    const res = maxflowGrid(w, h, tcap, new Float64Array(nw), nb);
    seg = res.source;
    for (let p = 0; p < n; p++) if (labels[p] === LBL.PR_FG || labels[p] === LBL.PR_BG) labels[p] = seg[p] ? LBL.PR_FG : LBL.PR_BG;
  }
  cleanup(seg, labels, w, h, Math.max(4, Math.round(n * 0.004)));
  const out = new Uint8Array(n);
  for (let p = 0; p < n; p++) out[p] = seg[p] ? 255 : 0;
  return out;
}
