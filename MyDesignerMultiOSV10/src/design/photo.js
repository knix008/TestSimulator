// Pictures coming in (files, the clipboard, the camera, a URL) and the picture tools that work on
// pixels: background removal, a picture's own colours, and making a smaller copy of a huge picture.

const MAX_SIDE = 4000;

/** Loads an image URL; resolves with the HTMLImageElement. */
export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image'));
    img.src = src;
  });
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * A picture ready to place: { src (data URL), natW, natH }. A picture larger than MAX_SIDE is made
 * smaller (as JPEG, or PNG when it has see-through parts); SVG stays as it is.
 */
export async function preparePicture(src) {
  const img = await loadImage(src);
  let natW = img.naturalWidth || 300;
  let natH = img.naturalHeight || 300;
  if (src.startsWith('data:image/svg')) return { src, natW, natH };
  if (Math.max(natW, natH) <= MAX_SIDE) return { src, natW, natH };
  const k = MAX_SIDE / Math.max(natW, natH);
  natW = Math.round(natW * k);
  natH = Math.round(natH * k);
  const canvas = document.createElement('canvas');
  canvas.width = natW;
  canvas.height = natH;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, natW, natH);
  const png = src.startsWith('data:image/png') || src.startsWith('data:image/webp');
  return { src: canvas.toDataURL(png ? 'image/png' : 'image/jpeg', 0.92), natW, natH };
}

/** A picture's main colours (up to `count`), most common first. */
export async function pictureColors(src, count = 6) {
  const img = await loadImage(src);
  const canvas = document.createElement('canvas');
  const n = 64;
  canvas.width = n;
  canvas.height = n;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, n, n);
  const data = ctx.getImageData(0, 0, n, n).data;
  const buckets = new Map();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    const b = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    b.n += 1; b.r += data[i]; b.g += data[i + 1]; b.b += data[i + 2];
    buckets.set(key, b);
  }
  const hex = (v) => Math.round(v).toString(16).padStart(2, '0');
  const out = [];
  for (const b of [...buckets.values()].sort((x, y) => y.n - x.n)) {
    const c = [b.r / b.n, b.g / b.n, b.b / b.n];
    if (out.some((o) => Math.hypot(o[0] - c[0], o[1] - c[1], o[2] - c[2]) < 48)) continue;
    out.push(c);
    if (out.length >= count) break;
  }
  return out.map((c) => `#${hex(c[0])}${hex(c[1])}${hex(c[2])}`);
}

/**
 * Background removal for pictures with a plain or soft background (product shots, portraits on a
 * wall, logos): the colours along the edge are the background; pixels joined to the edge and close
 * to one of them become see-through, with a soft edge. Returns a PNG data URL.
 * `tolerance` 0–100 (how far from the edge colours still counts as background).
 */
export async function removeBackground(src, tolerance = 30) {
  const img = await loadImage(src);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const scale = Math.min(1, 2400 / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, cw, ch);
  const image = ctx.getImageData(0, 0, cw, ch);
  const alpha = backgroundMask(image.data, cw, ch, tolerance);
  for (let i = 0; i < cw * ch; i += 1) image.data[i * 4 + 3] = Math.min(image.data[i * 4 + 3], alpha[i]);
  ctx.putImageData(image, 0, 0);
  return { src: canvas.toDataURL('image/png'), natW: cw, natH: ch };
}

/** The see-through mask (0 background … 255 kept) of RGBA pixels, worked out from the edge. Pure: tested in node. */
export function backgroundMask(data, w, h, tolerance = 30) {
  // Edge colours, grouped.
  const seeds = [];
  const add = (x, y) => {
    const i = (y * w + x) * 4;
    const c = [data[i], data[i + 1], data[i + 2]];
    if (!seeds.some((s) => dist(s, c) < 24)) seeds.push(c);
  };
  const step = Math.max(1, Math.floor((w + h) / 200));
  for (let x = 0; x < w; x += step) { add(x, 0); add(x, h - 1); }
  for (let y = 0; y < h; y += step) { add(0, y); add(w - 1, y); }
  const limit = 20 + tolerance * 1.6;
  const soft = limit * 0.35;
  const near = (i) => {
    const c = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
    let best = Infinity;
    for (const s of seeds) best = Math.min(best, dist(s, c));
    return best;
  };
  const alpha = new Uint8ClampedArray(w * h).fill(255);
  const seen = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  const push = (i) => { if (!seen[i]) { seen[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < w; x += 1) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y += 1) { push(y * w); push(y * w + w - 1); }
  while (head < tail) {
    const i = queue[head++];
    const d = near(i);
    if (d > limit) continue;
    alpha[i] = d < limit - soft ? 0 : Math.round(((d - (limit - soft)) / soft) * 255);
    const x = i % w;
    const y = (i - x) / w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (y > 0) push(i - w);
    if (y < h - 1) push(i + w);
  }
  // A soft rim: kept pixels next to removed ones are half see-through.
  const out = new Uint8ClampedArray(alpha);
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const i = y * w + x;
    if (alpha[i] !== 255) continue;
    const around = alpha[i - 1] + alpha[i + 1] + alpha[i - w] + alpha[i + w];
    if (around < 1020) out[i] = Math.round((255 + around / 4) / 2);
  }
  return out;
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** A still from the camera: opens it, takes one frame after it settles; resolves with a data URL. */
export async function cameraStill(video) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  video.srcObject = stream;
  await video.play();
  return {
    stream,
    take() {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 1280;
      canvas.height = video.videoHeight || 720;
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      return { src: canvas.toDataURL('image/jpeg', 0.92), natW: canvas.width, natH: canvas.height };
    },
    stop() { for (const t of stream.getTracks()) t.stop(); video.srcObject = null; },
  };
}
