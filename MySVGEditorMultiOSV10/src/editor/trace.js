// Trace bitmap: a picture turned into filled vector shapes. The picture is drawn small (`detail`
// pixels on its long side), its colours reduced to `colors` by k-means, and the outline of each
// colour's area traced along pixel edges, simplified and written as one path per colour
// (even-odd fill, so holes stay holes). The paths sit exactly over the picture.
import { simplifyPoints, polyPath, serialize } from './pathdata.js';
import { hrefOf, create, uniqueId } from './svgdoc.js';
import { toHex } from './colors.js';
import { fmt } from './geom.js';

function loadImage(href) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The picture could not be read.'));
    img.src = href;
  });
}

/** k-means on the pixels (sampled), starting from colours spread along the brightness range. */
export function quantize(rgba, k, iterations = 8) {
  const n = rgba.length / 4;
  const step = Math.max(1, Math.floor(n / 6000));
  const samples = [];
  for (let i = 0; i < n; i += step) if (rgba[i * 4 + 3] > 127) samples.push([rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]]);
  if (!samples.length) return [];
  samples.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  let centers = Array.from({ length: Math.min(k, samples.length) }, (_, i) => [...samples[Math.floor(((i + 0.5) * samples.length) / Math.min(k, samples.length))]]);
  for (let it = 0; it < iterations; it += 1) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (const s of samples) {
      let best = 0; let bd = Infinity;
      centers.forEach((c, ci) => { const d = (c[0] - s[0]) ** 2 + (c[1] - s[1]) ** 2 + (c[2] - s[2]) ** 2; if (d < bd) { bd = d; best = ci; } });
      const sum = sums[best]; sum[0] += s[0]; sum[1] += s[1]; sum[2] += s[2]; sum[3] += 1;
    }
    centers = centers.map((c, ci) => (sums[ci][3] ? [sums[ci][0] / sums[ci][3], sums[ci][1] / sums[ci][3], sums[ci][2] / sums[ci][3]] : c));
  }
  return centers;
}

/** The closed outlines of the cells where label[i] === want: loops of corner points (grid units). */
export function traceLabel(labels, w, h, want) {
  // Directed edges along the boundary, keeping the area on the right; keyed by their start corner.
  const next = new Map();
  const key = (x, y) => y * (w + 1) + x;
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && labels[y * w + x] === want;
  const add = (x0, y0, x1, y1) => { const k0 = key(x0, y0); if (!next.has(k0)) next.set(k0, []); next.get(k0).push(key(x1, y1)); };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) add(x, y, x + 1, y);
      if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!at(x - 1, y)) add(x, y + 1, x, y);
    }
  }
  const loops = [];
  for (const [start, list] of next) {
    while (list.length) {
      const loop = [];
      let k = start;
      let guard = 0;
      while (guard++ < 1e6) {
        const outs = next.get(k);
        if (!outs?.length) break;
        const to = outs.pop();
        loop.push({ x: k % (w + 1), y: Math.floor(k / (w + 1)) });
        k = to;
        if (k === start) break;
      }
      if (loop.length >= 4) loops.push(loop);
    }
  }
  return loops;
}

/** Traces an <image> element; returns the new group (above the picture, in its parent). */
export async function traceImageElement(imageEl, svg, { colors = 6, detail = 160 } = {}) {
  const img = await loadImage(hrefOf(imageEl));
  const scale = detail / Math.max(img.naturalWidth, img.naturalHeight);
  const w = Math.max(2, Math.round(img.naturalWidth * Math.min(1, scale)));
  const h = Math.max(2, Math.round(img.naturalHeight * Math.min(1, scale)));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const centers = quantize(data, colors);
  const labels = new Int16Array(w * h).fill(-1);
  for (let i = 0; i < w * h; i += 1) {
    if (data[i * 4 + 3] < 128) continue;
    let best = 0; let bd = Infinity;
    centers.forEach((c, ci) => { const d = (c[0] - data[i * 4]) ** 2 + (c[1] - data[i * 4 + 1]) ** 2 + (c[2] - data[i * 4 + 2]) ** 2; if (d < bd) { bd = d; best = ci; } });
    labels[i] = best;
  }
  // Where the picture is drawn: its box, fitted as preserveAspectRatio says (meet / slice / none).
  const x = parseFloat(imageEl.getAttribute('x') ?? '0') || 0;
  const y = parseFloat(imageEl.getAttribute('y') ?? '0') || 0;
  const bw = parseFloat(imageEl.getAttribute('width') ?? img.naturalWidth) || img.naturalWidth;
  const bh = parseFloat(imageEl.getAttribute('height') ?? img.naturalHeight) || img.naturalHeight;
  const par = imageEl.getAttribute('preserveAspectRatio') ?? 'xMidYMid meet';
  let sx = bw / w; let sy = bh / h; let ox = x; let oy = y;
  if (!par.startsWith('none')) {
    const s = par.includes('slice') ? Math.max(sx, sy) : Math.min(sx, sy);
    sx = s; sy = s;
    ox = x + (bw - w * s) / 2;
    oy = y + (bh - h * s) / 2;
  }
  const g = create('g', { id: uniqueId(svg, 'trace'), transform: `translate(${fmt(ox, 3)} ${fmt(oy, 3)}) scale(${fmt(sx, 5)} ${fmt(sy, 5)})` });
  // Large areas first (drawn below), small details on top.
  const counts = centers.map((_, ci) => labels.reduce((n, l) => n + (l === ci), 0));
  const order = centers.map((_, i) => i).sort((a, b) => counts[b] - counts[a]);
  for (const ci of order) {
    if (!counts[ci]) continue;
    const loops = traceLabel(labels, w, h, ci).map((loop) => simplifyPoints([...loop, loop[0]], 0.6).slice(0, -1)).filter((l) => l.length >= 3);
    if (!loops.length) continue;
    const segs = loops.flatMap((l) => polyPath(l, true));
    const path = create('path', { d: serialize(segs, 2), fill: toHex({ r: centers[ci][0], g: centers[ci][1], b: centers[ci][2] }), 'fill-rule': 'evenodd', stroke: 'none' });
    path.id = uniqueId(svg, 'trace-path');
    g.appendChild(path);
  }
  imageEl.after(g);
  return g;
}
