// Designs out: pictures (PNG, JPEG, WebP), PDF, PowerPoint, SVG, a web page, a ZIP of pictures,
// a video of the pages with their animations, and the design file itself. Pages are drawn by
// render.js as SVG; pictures come from that SVG drawn on a 2D surface here, the files that bundle
// them (PDF, PPTX, ZIP, the web page) are put together by the Rust core.
import { pageSvg, elementsSvg } from './render.js';
import { unionBounds, walk } from './model.js';
import { loadImage } from './photo.js';
import { core, toBase64 } from '../platform/native.js';

export const EXPORT_FORMATS = [
  { id: 'png', ext: 'png', mime: 'image/png', picture: true },
  { id: 'jpg', ext: 'jpg', mime: 'image/jpeg', picture: true },
  { id: 'webp', ext: 'webp', mime: 'image/webp', picture: true },
  { id: 'pdf', ext: 'pdf', mime: 'application/pdf' },
  { id: 'pptx', ext: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
  { id: 'svg', ext: 'svg', mime: 'image/svg+xml' },
  { id: 'html', ext: 'html', mime: 'text/html' },
  { id: 'webm', ext: 'webm', mime: 'video/webm' },
  { id: 'gif', ext: 'gif', mime: 'image/gif' },
  { id: 'mdsn', ext: 'mdsn', mime: 'application/x-mydesigner' },
  { id: 'json', ext: 'json', mime: 'application/json' },
];

/** Every picture a page shows must have loaded before the SVG is drawn (it is drawn as one image). */
const svgUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** A page drawn at `scale` (1 = its own pixel size) on a new 2D surface. */
export async function pageCanvas(design, page, { scale = 1, transparent = false, background = null } = {}) {
  const w = Math.max(1, Math.round(design.width * scale));
  const h = Math.max(1, Math.round(design.height * scale));
  const svg = pageSvg(design, page, { width: w, height: h, transparent });
  const img = await loadImage(svgUrl(svg));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, w, h); }
  ctx.drawImage(img, 0, 0, w, h);
  return canvas;
}

const toBlob = (canvas, mime, quality) => new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), mime, quality));
const blobBytes = async (blob) => new Uint8Array(await blob.arrayBuffer());

/** One page as picture bytes. */
export async function pagePicture(design, page, { format = 'png', scale = 1, quality = 0.92, transparent = false } = {}) {
  const mime = format === 'jpg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
  const canvas = await pageCanvas(design, page, { scale, transparent: transparent && format !== 'jpg', background: format === 'jpg' ? '#ffffff' : null });
  return blobBytes(await toBlob(canvas, mime, quality));
}

/** A small picture of a page (the page strip, the start page's recent designs). */
export async function thumbnail(design, page, maxSide = 240) {
  const scale = Math.min(1, maxSide / Math.max(design.width, design.height));
  const canvas = await pageCanvas(design, page, { scale });
  return canvas.toDataURL('image/jpeg', 0.8);
}

/** Selected elements as a PNG with a see-through background (copy as picture). */
export async function elementsPicture(elements, scale = 2) {
  const box = unionBounds(elements);
  if (!box) return null;
  const w = Math.max(1, Math.round(box.w * scale));
  const h = Math.max(1, Math.round(box.h * scale));
  const svg = elementsSvg(elements, box).replace(/width="[^"]*" height="[^"]*"/, `width="${w}" height="${h}"`);
  const img = await loadImage(svgUrl(svg));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(img, 0, 0, w, h);
  return { canvas, width: w, height: h, png: await blobBytes(await toBlob(canvas, 'image/png')) };
}

/** Clickable areas of a page (elements with a link), for the PDF. */
function pageLinks(page) {
  const out = [];
  walk(page.elements, (el, list, i, group) => { if (el.link && !group) out.push({ x: el.x, y: el.y, w: el.w, h: el.h, url: el.link }); });
  return out;
}

/**
 * The design (the pages chosen) in `format`; resolves with { bytes, ext, mime, files } — several
 * picture pages come as one ZIP unless `separate` (then `files` has one entry per page).
 * options: pages (indexes; default all shown pages), scale, quality, transparent, separate, onProgress(done, total)
 */
export async function exportDesign(design, format, options = {}) {
  const fmt = EXPORT_FORMATS.find((f) => f.id === format);
  if (!fmt) throw new Error(`format: ${format}`);
  const indexes = options.pages ?? design.pages.map((p, i) => (p.hidden ? -1 : i)).filter((i) => i >= 0);
  const pages = indexes.map((i) => design.pages[i]).filter(Boolean);
  if (!pages.length) throw new Error('no pages');
  const title = design.meta?.title || 'design';
  const progress = options.onProgress ?? (() => {});
  const scale = options.scale ?? 1;
  const enc = (s) => new TextEncoder().encode(s);

  if (fmt.picture) {
    const pictures = [];
    for (let k = 0; k < pages.length; k += 1) {
      progress(k, pages.length);
      pictures.push(await pagePicture(design, pages[k], { format, scale, quality: options.quality ?? 0.92, transparent: options.transparent }));
    }
    progress(pages.length, pages.length);
    if (pages.length === 1) return { bytes: pictures[0], ext: fmt.ext, mime: fmt.mime };
    const names = pictures.map((_, k) => `${safeName(title)}-${String(indexes[k] + 1).padStart(2, '0')}.${fmt.ext}`);
    if (options.separate) return { files: pictures.map((bytes, k) => ({ name: names[k], bytes })), ext: fmt.ext, mime: fmt.mime };
    const zip = await core('zip', { files: pictures.map((bytes, k) => ({ name: names[k], data: toBase64(bytes) })) });
    return { bytes: fromB64(zip), ext: 'zip', mime: 'application/zip' };
  }

  if (format === 'pdf') {
    const out = [];
    // Print quality: at least 2× for small pages, about 300 dpi for paper sizes.
    const pdfScale = options.scale ?? Math.max(1, Math.min(3.125, 3000 / Math.max(design.width, design.height)));
    for (let k = 0; k < pages.length; k += 1) {
      progress(k, pages.length);
      const jpeg = await pagePicture(design, pages[k], { format: 'jpg', scale: pdfScale, quality: options.quality ?? 0.9 });
      out.push({ width: design.width, height: design.height, data: toBase64(jpeg), links: pageLinks(pages[k]) });
    }
    progress(pages.length, pages.length);
    const b64 = await core('pdf', { pages: out, title, author: design.meta?.author ?? '' });
    return { bytes: fromB64(b64), ext: 'pdf', mime: fmt.mime };
  }

  if (format === 'pptx') {
    const out = [];
    const pptScale = Math.max(1, 1920 / Math.max(design.width, design.height));
    for (let k = 0; k < pages.length; k += 1) {
      progress(k, pages.length);
      const png = await pagePicture(design, pages[k], { format: 'png', scale: pptScale });
      out.push({ data: toBase64(png), notes: pages[k].notes ?? '' });
    }
    progress(pages.length, pages.length);
    const b64 = await core('pptx', { pages: out, width: design.width, height: design.height, title, author: design.meta?.author ?? '' });
    return { bytes: fromB64(b64), ext: 'pptx', mime: fmt.mime };
  }

  if (format === 'svg') {
    if (pages.length === 1) return { bytes: enc(pageSvg(design, pages[0], { links: true })), ext: 'svg', mime: fmt.mime };
    const files = pages.map((p, k) => ({ name: `${safeName(title)}-${String(indexes[k] + 1).padStart(2, '0')}.svg`, text: pageSvg(design, p, { links: true }) }));
    return { bytes: fromB64(await core('zip', { files })), ext: 'zip', mime: 'application/zip' };
  }

  if (format === 'html') {
    const svgs = pages.map((p) => pageSvg(design, p, { links: true }));
    const text = await core('html', { title, svgs, slides: Boolean(options.slides) });
    return { bytes: enc(text), ext: 'html', mime: fmt.mime };
  }

  if (format === 'webm') return { bytes: await recordVideo(design, pages, options), ext: 'webm', mime: fmt.mime };
  if (format === 'gif') return { bytes: await animatedGif(design, pages, options), ext: 'gif', mime: fmt.mime };

  const b64 = await core('export', { doc: design, format });
  return { bytes: fromB64(b64), ext: fmt.ext, mime: fmt.mime };
}

const fromB64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
export const safeName = (s) => String(s || 'design').replace(/[\\/:*?"<>|]+/g, '_').trim().slice(0, 80) || 'design';

// ───────────────────────── video and GIF

/** Every frame of a page's animations: the page as it is at `t` seconds after it appears. */
export function animatedPage(page, t) {
  const els = page.elements.map((el) => {
    const a = el.anim;
    if (!a || a.kind === 'none') return el;
    const p = Math.max(0, Math.min(1, (t - (a.delay ?? 0)) / Math.max(0.05, a.duration ?? 0.6)));
    return animateElement(el, a.kind, ease(p));
  });
  return { ...page, elements: els };
}

const ease = (p) => 1 - (1 - p) ** 3;

/** Moves an element (and a line's two ends) by dx, dy. */
function shift(out, el, dx, dy) {
  out.x = el.x + dx;
  out.y = el.y + dy;
  if (el.type === 'line') { out.x1 = el.x1 + dx; out.x2 = el.x2 + dx; out.y1 = el.y1 + dy; out.y2 = el.y2 + dy; }
}

/** An element part way into its entrance animation (p: 0 hidden … 1 in place). */
export function animateElement(el, kind, p) {
  if (p >= 1) return el;
  const out = { ...el };
  const o = el.opacity ?? 1;
  const dist = Math.max(el.w, el.h) * 0.4 + 30;
  switch (kind) {
    case 'fade': out.opacity = o * p; break;
    case 'rise': out.opacity = o * p; out.y = el.y + (1 - p) * dist; if (el.type === 'line') { out.y1 = el.y1 + (1 - p) * dist; out.y2 = el.y2 + (1 - p) * dist; } break;
    case 'drop': out.opacity = o * p; out.y = el.y - (1 - p) * dist; if (el.type === 'line') { out.y1 = el.y1 - (1 - p) * dist; out.y2 = el.y2 - (1 - p) * dist; } break;
    case 'pan': out.opacity = o * p; out.x = el.x - (1 - p) * dist; if (el.type === 'line') { out.x1 = el.x1 - (1 - p) * dist; out.x2 = el.x2 - (1 - p) * dist; } break;
    case 'pop': case 'zoom': case 'bounce': {
      const s = kind === 'pop' ? 0.6 + 0.4 * p + Math.sin(p * Math.PI) * 0.12 : kind === 'bounce' ? 1 - Math.abs(Math.cos(p * Math.PI * 2.5)) * (1 - p) * 0.5 : 0.2 + 0.8 * p;
      if (el.type !== 'line') { out.x = el.x + (el.w * (1 - s)) / 2; out.y = el.y + (el.h * (1 - s)) / 2; out.w = el.w * s; out.h = el.h * s; if (typeof el.size === 'number') out.size = el.size * s; }
      out.opacity = o * Math.min(1, p * 2);
      break;
    }
    case 'spin': out.opacity = o * p; out.rot = (el.rot || 0) - (1 - p) * 180; break;
    case 'blur': out.opacity = o * p; out.shadow = el.shadow; break;
    case 'wipe': if (el.type !== 'line') { out.w = Math.max(0.5, el.w * p); if (el.type === 'image' || el.type === 'frame') out.crop = { ...el.crop, w: el.crop.w * p }; } out.opacity = o * Math.min(1, p * 3); break;
    case 'typewriter': if (typeof el.text === 'string') out.text = [...el.text].slice(0, Math.round([...el.text].length * p)).join(''); break;
    case 'panRight': out.opacity = o * p; shift(out, el, (1 - p) * dist, 0); break;
    case 'drift': out.opacity = o * p; shift(out, el, -(1 - p) * dist * 0.25, (1 - p) * dist * 0.15); break;
    case 'skew': out.opacity = o * p; shift(out, el, (1 - p) * dist * 0.6, 0); break;
    case 'tumble': out.opacity = o * p; out.rot = (el.rot || 0) - (1 - p) * 360; shift(out, el, 0, (1 - p) * dist); break;
    case 'roll': out.opacity = o * p; out.rot = (el.rot || 0) - (1 - p) * 360; shift(out, el, -(1 - p) * dist * 2, 0); break;
    case 'swing': out.opacity = o * Math.min(1, p * 3); out.rot = (el.rot || 0) + Math.sin(p * Math.PI * 3) * (1 - p) * 20; break;
    case 'flicker': out.opacity = o * (p < 0.8 && Math.floor(p * 10) % 2 === 0 ? 0.15 : Math.min(1, p * 1.25)); break;
    case 'flipIn': case 'flipUp': {
      const s = Math.max(0.02, p);
      if (el.type !== 'line' && el.type !== 'text') {
        if (kind === 'flipIn') { out.x = el.x + (el.w * (1 - s)) / 2; out.w = el.w * s; } else { out.y = el.y + (el.h * (1 - s)) / 2; out.h = el.h * s; }
      }
      out.opacity = o * Math.min(1, p * 2);
      break;
    }
    case 'wipeDown': if (el.type !== 'line') { out.h = Math.max(0.5, el.h * p); if (el.type === 'image' || el.type === 'frame') out.crop = { ...el.crop, h: el.crop.h * p }; } out.opacity = o * Math.min(1, p * 3); break;
    case 'reveal': case 'elastic': {
      const s = kind === 'reveal' ? Math.max(0.02, p) : Math.max(0.02, 1 - Math.cos(p * Math.PI * 4.5) * Math.exp(-5 * p));
      if (el.type !== 'line') { out.x = el.x + (el.w * (1 - s)) / 2; out.y = el.y + (el.h * (1 - s)) / 2; out.w = el.w * s; out.h = el.h * s; if (typeof el.size === 'number') out.size = el.size * s; }
      out.opacity = o * Math.min(1, p * 3);
      break;
    }
    default: out.opacity = o * p;
  }
  return out;
}

/** How long a page plays: its own time, at least until its last animation has finished. */
export function pageDuration(page) {
  let end = 0;
  for (const el of page.elements) if (el.anim && el.anim.kind !== 'none') end = Math.max(end, (el.anim.delay ?? 0) + (el.anim.duration ?? 0.6));
  return Math.max(page.duration || 5, end + 0.5);
}

/** The pages as a WebM video (MediaRecorder on a 2D surface the frames are drawn on). */
async function recordVideo(design, pages, options) {
  const fps = 30;
  const scale = Math.min(1, 1920 / Math.max(design.width, design.height)) * (options.scale ?? 1);
  const w = Math.round(design.width * scale / 2) * 2;
  const h = Math.round(design.height * scale / 2) * 2;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(0);
  const track = stream.getVideoTracks()[0];
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((t) => globalThis.MediaRecorder?.isTypeSupported?.(t));
  if (!type) throw new Error('video');
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise((resolve) => { recorder.onstop = resolve; });
  recorder.start();
  const total = pages.reduce((s, p) => s + Math.ceil(pageDuration(p) * fps), 0);
  let frame = 0;
  for (const page of pages) {
    const frames = Math.ceil(pageDuration(page) * fps);
    let last = '';
    let img = null;
    for (let f = 0; f < frames; f += 1) {
      const t = f / fps;
      const svg = pageSvg(design, animatedPage(page, t), { width: w, height: h });
      if (svg !== last) { img = await loadImage(svgUrl(svg)); last = svg; }
      ctx.drawImage(img, 0, 0, w, h);
      track.requestFrame?.();
      frame += 1;
      options.onProgress?.(frame, total);
      // Frames go out in real time (the recorder keeps time by the clock).
      await new Promise((r) => setTimeout(r, 1000 / fps));
    }
  }
  recorder.stop();
  await done;
  return blobBytes(new Blob(chunks, { type: 'video/webm' }));
}

/** The pages as an animated GIF (its own encoder: 256-colour palette per frame, LZW). */
async function animatedGif(design, pages, options) {
  const fps = 12;
  const scale = Math.min(1, 800 / Math.max(design.width, design.height));
  const w = Math.max(1, Math.round(design.width * scale));
  const h = Math.max(1, Math.round(design.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const gif = new GifWriter(w, h);
  const total = pages.reduce((s, p) => s + Math.ceil(pageDuration(p) * fps), 0);
  let done = 0;
  for (const page of pages) {
    const frames = Math.ceil(pageDuration(page) * fps);
    let last = '';
    let hold = 0;
    let pixels = null;
    for (let f = 0; f <= frames; f += 1) {
      const svg = f < frames ? pageSvg(design, animatedPage(page, f / fps), { width: w, height: h }) : null;
      if (svg === last && f < frames) { hold += 1; continue; }
      if (pixels) gif.frame(pixels, Math.round((hold * 100) / fps));
      if (f === frames) break;
      const img = await loadImage(svgUrl(svg));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      pixels = ctx.getImageData(0, 0, w, h).data;
      last = svg;
      hold = 1;
      done = Math.min(total, done + 1);
      options.onProgress?.(done, total);
    }
  }
  return gif.finish();
}

/** A minimal GIF89a writer: looping, one local palette per frame (median-cut-free 6×7×6 + greys). */
export class GifWriter {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.out = [];
    const b = this.out;
    for (const c of 'GIF89a') b.push(c.charCodeAt(0));
    b.push(w & 255, w >> 8, h & 255, h >> 8, 0x00, 0, 0);
    // Loop for ever.
    b.push(0x21, 0xff, 0x0b, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 0x03, 0x01, 0, 0, 0x00);
    this.palette = fixedPalette();
  }

  /** One frame of RGBA pixels shown for `delay` hundredths of a second. */
  frame(rgba, delay) {
    const b = this.out;
    const { w, h } = this;
    b.push(0x21, 0xf9, 0x04, 0x00, delay & 255, (delay >> 8) & 255, 0, 0x00);
    b.push(0x2c, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0x87);
    for (const c of this.palette) b.push(c[0], c[1], c[2]);
    const indexes = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i += 1) indexes[i] = nearestIndex(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
    b.push(8);
    const data = lzw(indexes, 8);
    for (let i = 0; i < data.length; i += 255) {
      const n = Math.min(255, data.length - i);
      b.push(n);
      for (let k = 0; k < n; k += 1) b.push(data[i + k]);
    }
    b.push(0);
  }

  finish() { this.out.push(0x3b); return Uint8Array.from(this.out); }
}

function fixedPalette() {
  const out = [];
  for (let r = 0; r < 6; r += 1) for (let g = 0; g < 7; g += 1) for (let b = 0; b < 6; b += 1) out.push([Math.round((r * 255) / 5), Math.round((g * 255) / 6), Math.round((b * 255) / 5)]);
  while (out.length < 256) { const v = Math.round(((out.length - 252) * 255) / 3); out.push([v, v, v]); }
  return out;
}

function nearestIndex(r, g, b) {
  const ri = Math.round((r * 5) / 255);
  const gi = Math.round((g * 6) / 255);
  const bi = Math.round((b * 5) / 255);
  return ri * 42 + gi * 6 + bi;
}

/** GIF's variable-length LZW. */
export function lzw(indexes, minCode) {
  const clear = 1 << minCode;
  const eoi = clear + 1;
  const out = [];
  let cur = 0;
  let bits = 0;
  let size = minCode + 1;
  const emit = (code) => {
    cur |= code << bits;
    bits += size;
    while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8; }
  };
  let dict = new Map();
  let next = eoi + 1;
  emit(clear);
  let prefix = indexes[0];
  for (let i = 1; i < indexes.length; i += 1) {
    const k = indexes[i];
    const key = prefix * 4096 + k;
    const found = dict.get(key);
    if (found !== undefined) { prefix = found; continue; }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next);
      if (next === 1 << size && size < 12) size += 1;
      next += 1;
    } else {
      emit(clear);
      dict = new Map();
      next = eoi + 1;
      size = minCode + 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bits > 0) out.push(cur & 255);
  return out;
}
