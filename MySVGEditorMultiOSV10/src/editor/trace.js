// Trace bitmap: a picture turned into filled vector shapes. The picture is drawn small (`detail`
// pixels on its long side), its colours reduced to `colors` by k-means, and the outline of each
// colour's area traced along pixel edges, simplified and written as one path per colour
// (even-odd fill, so holes stay holes). The paths sit exactly over the picture.
import { tracePixels } from './rustcore.js';
import { hrefOf, create, uniqueId } from './svgdoc.js';
import { fmt } from './geom.js';

function loadImage(href) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The picture could not be read.'));
    img.src = href;
  });
}

/** Where the traced grid (w × h cells of a picture natural-sized nw × nh) goes over the <image>'s box. */
function placement(imageEl, w, h, nw, nh) {
  const x = parseFloat(imageEl.getAttribute('x') ?? '0') || 0;
  const y = parseFloat(imageEl.getAttribute('y') ?? '0') || 0;
  const bw = parseFloat(imageEl.getAttribute('width') ?? nw) || nw;
  const bh = parseFloat(imageEl.getAttribute('height') ?? nh) || nh;
  const par = imageEl.getAttribute('preserveAspectRatio') ?? 'xMidYMid meet';
  let sx = bw / w; let sy = bh / h; let ox = x; let oy = y;
  if (!par.startsWith('none')) {
    const s = par.includes('slice') ? Math.max(sx, sy) : Math.min(sx, sy);
    sx = s; sy = s;
    ox = x + (bw - w * s) / 2;
    oy = y + (bh - h * s) / 2;
  }
  return `translate(${fmt(ox, 3)} ${fmt(oy, 3)}) scale(${fmt(sx, 5)} ${fmt(sy, 5)})`;
}

/**
 * Traces an <image> element; returns the new group (above the picture, in its parent).
 * `rustTrace(request)` (the desktop): the Rust side decodes the picture and does all the tracing.
 */
export async function traceImageElement(imageEl, svg, { colors = 6, detail = 160, rustTrace = null, resourcesDir = null } = {}) {
  if (rustTrace) {
    const r = await rustTrace({ href: hrefOf(imageEl), resourcesDir, colors, detail });
    const g = create('g', { id: uniqueId(svg, 'trace'), transform: placement(imageEl, r.width, r.height, r.naturalWidth, r.naturalHeight) });
    for (const p of r.paths) {
      const path = create('path', { d: p.d, fill: p.fill, 'fill-rule': 'evenodd', stroke: 'none' });
      path.id = uniqueId(svg, 'trace-path');
      g.appendChild(path);
    }
    imageEl.after(g);
    return g;
  }
  const img = await loadImage(hrefOf(imageEl));
  const scale = detail / Math.max(img.naturalWidth, img.naturalHeight);
  const w = Math.max(2, Math.round(img.naturalWidth * Math.min(1, scale)));
  const h = Math.max(2, Math.round(img.naturalHeight * Math.min(1, scale)));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  // The Rust core reduces the colours and traces the areas (the same as the desktop's trace_image).
  const paths = tracePixels(ctx.getImageData(0, 0, w, h).data, w, h, colors);
  const g = create('g', { id: uniqueId(svg, 'trace'), transform: placement(imageEl, w, h, img.naturalWidth, img.naturalHeight) });
  for (const p of paths) {
    const path = create('path', { d: p.d, fill: p.fill, 'fill-rule': 'evenodd', stroke: 'none' });
    path.id = uniqueId(svg, 'trace-path');
    g.appendChild(path);
  }
  imageEl.after(g);
  return g;
}
