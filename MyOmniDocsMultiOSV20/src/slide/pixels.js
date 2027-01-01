// Pictures changed pixel by pixel: the background taken away (the boundary and the marks of the brush:
// crates/slidecore/src/cutout.rs), and made no finer than they show.
import { loadImage } from './picture.js';

async function canvasOf(src, most = 0) {
  const img = await loadImage(src);
  if (!img?.naturalWidth) return null;
  const k = most ? Math.min(1, most / Math.max(img.naturalWidth, img.naturalHeight)) : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * k)); canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { canvas, g };
}

/** The few colours a list of pixels is made of (k-means). */
function mainColors(list, k = 4) {
  let set = Array.from({ length: k }, (_, i) => [...list[Math.floor(((i + 0.5) * list.length) / k)]]);
  for (let turn = 0; turn < 8; turn += 1) {
    const sums = set.map(() => [0, 0, 0, 0]);
    for (const p of list) {
      let best = 0; let d0 = 1e9;
      set.forEach((c, i) => { const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (d < d0) { d0 = d; best = i; } });
      const s = sums[best]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3] += 1;
    }
    set = set.map((c, i) => (sums[i][3] ? sums[i].slice(0, 3).map((v) => v / sums[i][3]) : c));
    if (turn === 7) set = set.filter((c, i) => sums[i][3] > list.length * 0.04);
  }
  return set;
}

const toB64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); };
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
/** The brush's strokes as bytes: 1 keep, 2 remove. */
function paintMarks(marks, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true });
  drawMarks(g, marks, w, h, ['#ff0000', '#0000ff']);
  const { data } = g.getImageData(0, 0, w, h);
  return Uint8Array.from({ length: w * h }, (_, i) => (data[i * 4 + 3] < 128 ? 0 : data[i * 4] > data[i * 4 + 2] ? 1 : 2));
}
export function drawMarks(g, marks, w, h, colors) {
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const m of marks) {
    g.strokeStyle = colors[m.keep ? 0 : 1]; g.lineWidth = Math.max(1.5, m.r * 2 * w); g.beginPath();
    m.points.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x * w, y * h));
    // A tap: a line without length would not be drawn.
    g.lineTo(m.points.at(-1)[0] * w + 0.01, m.points.at(-1)[1] * h);
    g.stroke();
  }
}
/** Background that hangs together with the picture's edge or a mark to remove (the rest is inside the subject). */
function outside(mask, brush, w, h) {
  const out = new Uint8Array(w * h); const queue = new Int32Array(w * h); let end = 0;
  const put = (i) => { if (!mask[i] && !out[i]) { out[i] = 1; queue[end] = i; end += 1; } };
  for (let x = 0; x < w; x += 1) { put(x); put((h - 1) * w + x); }
  for (let y = 0; y < h; y += 1) { put(y * w); put(y * w + w - 1); }
  for (let i = 0; i < brush.length; i += 1) if (brush[i] === 2) put(i);
  for (let at = 0; at < end; at += 1) { const i = queue[at]; const x = i % w; if (x > 0) put(i - 1); if (x < w - 1) put(i + 1); if (i >= w) put(i - w); if (i < w * (h - 1)) put(i + w); }
  return out;
}

/**
 * The picture without its background: what has the colours of the edges and hangs together with them goes.
 * near: how near a colour must be (0 … 100); soft: how far the new edge fades (px); holes: the same colours
 * inside the subject go too; most: a smaller picture for the preview; marks: the brush's strokes
 * [{ keep, r, points: [[x, y]] }] (places and size as parts of the picture's width and height);
 * core: the call that finds the exact boundary (without it the colours alone decide).
 */
export async function withoutBackground(src, { near = 18, soft = 1, holes = false, most = 0, marks = [], core = null } = {}) {
  const made = await canvasOf(src, most);
  if (!made) return src;
  const { canvas, g } = made; const { width: w, height: h } = canvas;
  const { data } = g.getImageData(0, 0, w, h);
  const rim = [];
  const add = (i) => { if (data[i * 4 + 3] > 20) rim.push([data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]); };
  for (let x = 0; x < w; x += 1) { add(x); add((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y += 1) { add(y * w); add(y * w + w - 1); }
  const colors = rim.length ? mainColors(rim) : [];
  const limit = ((near / 100) * 255) ** 2 * 1.5;
  const like = new Uint8Array(w * h);
  for (let i = 0; i < like.length; i += 1) {
    if (data[i * 4 + 3] <= 20) { like[i] = 1; continue; }
    for (const c of colors) if ((data[i * 4] - c[0]) ** 2 + (data[i * 4 + 1] - c[1]) ** 2 + (data[i * 4 + 2] - c[2]) ** 2 <= limit) { like[i] = 1; break; }
  }
  let out = like;
  if (!holes) {
    // Only what is joined to the picture's edge.
    out = new Uint8Array(w * h); const queue = new Int32Array(w * h); let end = 0;
    const put = (i) => { if (like[i] && !out[i]) { out[i] = 1; queue[end] = i; end += 1; } };
    for (let x = 0; x < w; x += 1) { put(x); put((h - 1) * w + x); }
    for (let y = 0; y < h; y += 1) { put(y * w); put(y * w + w - 1); }
    for (let at = 0; at < end; at += 1) { const i = queue[at]; const x = i % w; if (x > 0) put(i - 1); if (x < w - 1) put(i + 1); if (i >= w) put(i - w); if (i < w * (h - 1)) put(i + w); }
  }
  // Specks of a few pixels left in the background go as well.
  const seen = new Uint8Array(w * h); const stack = []; const least = Math.max(4, Math.round(w * h * 0.0002));
  for (let s = 0; s < out.length; s += 1) {
    if (out[s] || seen[s]) continue;
    const part = []; let size = 0; stack.push(s); seen[s] = 1;
    while (stack.length) {
      const i = stack.pop(); const x = i % w; size += 1;
      if (size < least) part.push(i);
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w < out.length ? i + w : -1]) if (j >= 0 && !out[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
    }
    if (size < least) for (const i of part) out[i] = 1;
  }
  if (core && w * h <= 4e6) {
    const brush = marks.length ? paintMarks(marks, w, h) : new Uint8Array(w * h);
    // Where the brush says keep, the guess starts from there too.
    const guess = Uint8Array.from(out, (v, i) => (brush[i] ? Number(brush[i] === 1) : v ? 0 : 1));
    const mask = fromB64(await core('slide.cutout', { w, h, rgba: toB64(new Uint8Array(data.buffer)), guess: toB64(guess), marks: toB64(brush) }));
    const open = holes ? null : outside(mask, brush, w, h);
    for (let i = 0; i < out.length; i += 1) out[i] = mask[i] || (open && !open[i]) ? 0 : 1;
  }
  const layer = () => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
  const [mask, m] = layer(); const shape = m.createImageData(w, h);
  for (let i = 0; i < out.length; i += 1) shape.data[i * 4 + 3] = out[i] ? 0 : 255;
  m.putImageData(shape, 0, 0);
  const [faded, f] = layer();
  if (soft > 0) f.filter = `blur(${soft}px)`;
  f.drawImage(mask, 0, 0);
  f.filter = 'none'; f.globalCompositeOperation = 'destination-in'; f.drawImage(mask, 0, 0);
  g.globalCompositeOperation = 'destination-in'; g.drawImage(faded, 0, 0);
  return canvas.toDataURL('image/png');
}

const bytesOf = (url) => Math.round((url.length - url.indexOf(',') - 1) * 0.75);
/** A picture element's pixels no finer than `ppi`: { src, saved, cut }, or null when it cannot be smaller. */
export async function smaller(el, { ppi = 150, cut = true, quality = 0.85 } = {}) {
  const img = await loadImage(el.src);
  if (!img?.naturalWidth) return null;
  const c = el.crop ?? {}; const crop = [c.l ?? 0, c.t ?? 0, c.r ?? 0, c.b ?? 0]; const cropped = crop.some((v) => v > 0.001);
  const [l, t, r, b] = cut ? crop : [0, 0, 0, 0];
  const part = { x: l * img.naturalWidth, y: t * img.naturalHeight, w: (1 - l - r) * img.naturalWidth, h: (1 - t - b) * img.naturalHeight };
  const full = cut || !cropped ? [el.w, el.h] : [el.w / Math.max(0.01, 1 - crop[0] - crop[2]), el.h / Math.max(0.01, 1 - crop[1] - crop[3])];
  const k = Math.min(1, Math.max(((full[0] / 72) * ppi) / part.w, ((full[1] / 72) * ppi) / part.h));
  if (k > 0.98 && !(cut && cropped)) return null;
  const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(part.w * k)); canvas.height = Math.max(1, Math.round(part.h * k));
  const g = canvas.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high';
  g.drawImage(img, part.x, part.y, part.w, part.h, 0, 0, canvas.width, canvas.height);
  const { data } = g.getImageData(0, 0, canvas.width, canvas.height);
  let clear = false; for (let i = 3; i < data.length; i += 4) if (data[i] < 255) { clear = true; break; }
  const src = [canvas.toDataURL('image/png'), ...(clear ? [] : [canvas.toDataURL('image/jpeg', quality)])].sort((p, q) => p.length - q.length)[0];
  const saved = bytesOf(el.src) - bytesOf(src);
  return saved > 0 ? { src, saved, cut: cut && cropped } : null;
}
