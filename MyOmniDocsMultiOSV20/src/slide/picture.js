// Slides as pictures: a slide's HTML in an SVG picture, drawn on a canvas (exports, the video, the
// transitions that fold or break a slide).
import { slideHtml, SLIDE_CSS, fitText } from './render.js';

const toUrl = (source) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(source); });
const loadImage = (src) => new Promise((resolve) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = src; });

/** A drawn .sp-slide (in the page) as an image; clips show the picture they are at. */
export async function nodeImage(node, width, height) {
  const copy = node.cloneNode(true);
  // A picture of a clip in place of it: a drawing of the page cannot play.
  const clips = [...node.querySelectorAll('video')];
  copy.querySelectorAll('video').forEach((v, i) => {
    const from = clips[i];
    let src = v.getAttribute('poster') || '';
    if (from.readyState >= 2 && from.currentTime > 0) {
      try { const c = document.createElement('canvas'); c.width = from.videoWidth; c.height = from.videoHeight; c.getContext('2d').drawImage(from, 0, 0); src = c.toDataURL('image/jpeg', 0.9); } catch { /* another site's clip */ }
    }
    const img = document.createElement('img');
    img.src = src || 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    img.style.cssText = 'width:100%;height:100%;object-fit:contain;background:#000';
    v.replaceWith(img);
  });
  copy.querySelectorAll('audio').forEach((a) => a.remove());
  // Pictures on the page's own addresses must be inside the drawing.
  for (const img of copy.querySelectorAll('img[src^="blob:"]')) { try { img.src = await toUrl(await (await fetch(img.getAttribute('src'))).blob()); } catch { img.remove(); } }
  const w = node.offsetWidth || width; const h = node.offsetHeight || height;
  const xhtml = new XMLSerializer().serializeToString(copy);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${w} ${h}"><foreignObject x="0" y="0" width="${w}" height="${h}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${w}px;height:${h}px;position:relative;overflow:hidden"><style>${SLIDE_CSS.replace(/</g, '&lt;')}</style>${xhtml}</div></foreignObject></svg>`;
  const img = new Image();
  img.decoding = 'sync';
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode().catch(() => new Promise((resolve) => { if (img.complete) resolve(); else { img.onload = resolve; img.onerror = resolve; } }));
  return img;
}

/** An image drawn on a canvas of its own (`back`: the colour under it). */
export function imageCanvas(img, width, height, back = '#ffffff') {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const g = canvas.getContext('2d');
  if (back) { g.fillStyle = back; g.fillRect(0, 0, width, height); }
  try { g.drawImage(img, 0, 0, width, height); } catch { /* an empty picture */ }
  return canvas;
}

/** A slide laid out off the page: { host, node }; the caller removes `host`. */
export function offPage(pres, slide, width, opts = {}) {
  const height = Math.round((width * pres.height) / pres.width);
  const host = document.createElement('div');
  host.innerHTML = slideHtml(pres, slide, width, opts);
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;height:${height}px`;
  document.body.append(host);
  fitText(host);
  return { host, node: host.firstElementChild, height };
}

/** A slide as a canvas. */
export async function slideCanvas(pres, slide, number, width = 1280) {
  const { host, node, height } = offPage(pres, slide, width, { number });
  try { return imageCanvas(await nodeImage(node, width, height), width, height); } finally { host.remove(); }
}
/** A slide drawn as a PNG, JPEG or WebP picture (data URL). */
export async function slidePng(pres, slide, number, width = 1280, mime = 'image/png', quality = 0.92) {
  return (await slideCanvas(pres, slide, number, width)).toDataURL(mime, quality);
}
export { toUrl, loadImage };
