// Pictures in cells: the IMAGE() function's result. The cell JSON carries
// `img: { src, alt, sizing, h, w }`; this module loads each source once, keeps it,
// and repaints the sheets that asked for it when it arrives.

const cache = new Map(); // src → { image, state: 'loading' | 'ok' | 'error', waiting: Set<fn> }

function entry(src, redraw) {
  let e = cache.get(src);
  if (!e) {
    const image = new Image();
    e = { image, state: 'loading', waiting: new Set() };
    cache.set(src, e);
    if (/^https?:/i.test(src)) image.crossOrigin = 'anonymous';
    image.onload = () => { e.state = 'ok'; const list = [...e.waiting]; e.waiting.clear(); list.forEach((fn) => fn()); };
    image.onerror = () => { e.state = 'error'; const list = [...e.waiting]; e.waiting.clear(); list.forEach((fn) => fn()); };
    image.src = src;
  }
  if (e.state === 'loading' && redraw) e.waiting.add(redraw);
  return e;
}

/** The state of a picture source ('loading', 'ok' or 'error'); used by checks. */
export function cellImageState(src) {
  return cache.get(src)?.state ?? 'none';
}

/**
 * Draws a cell's picture into its box. Returns true when drawn; false while the picture
 * loads or when it failed (the caller then shows the alternative text).
 * sizing: 0 fit inside the cell keeping proportions, 1 fill the cell, 2 natural size,
 * 3 the given height and width (pixels).
 */
export function paintCellImage(ctx, img, x, y, w, h, zoom, redraw) {
  if (!img?.src) return false;
  const e = entry(img.src, redraw);
  if (e.state !== 'ok') return false;
  const iw = e.image.naturalWidth || 1;
  const ih = e.image.naturalHeight || 1;
  const pad = 2;
  const bw = Math.max(1, w - pad * 2);
  const bh = Math.max(1, h - pad * 2);
  let dw;
  let dh;
  switch (img.sizing) {
    case 1: dw = bw; dh = bh; break;
    case 2: dw = iw * zoom; dh = ih * zoom; break;
    case 3: {
      const hh = img.h ?? (img.w ? img.w * ih / iw : ih);
      const ww = img.w ?? (img.h ? img.h * iw / ih : iw);
      dw = ww * zoom; dh = hh * zoom;
      break;
    }
    default: {
      const s = Math.min(bw / iw, bh / ih);
      dw = iw * s; dh = ih * s;
    }
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(x + 1, y + 1, w - 2, h - 2);
  ctx.clip();
  ctx.drawImage(e.image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  ctx.restore();
  return true;
}
