// Shapes that change the picture under them instead of covering it: blurred or pixelated (to hide
// something), a spotlight (the rest gets dark) and a magnifier.
import { drawShape } from './graphics.js';

export const AREA_KINDS = ['blur', 'pixelate', 'spotlight', 'magnify'];
const pool = [];
function sheet(index, w, h) {
  const c = pool[index] ??= globalThis.document.createElement('canvas');
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const ctx = c.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.imageSmoothingEnabled = true;
  ctx.clearRect(0, 0, w, h);
  return [c, ctx];
}

/**
 * Draws such a shape on `ctx`, whose transform already puts the shape's middle at (0, 0); `size` is the
 * shape's own size, `alpha` its opacity.
 */
export function drawArea(ctx, shape, size, alpha) {
  const { width: W, height: H } = ctx.canvas;
  const place = ctx.getTransform();
  const amount = shape.areaAmount ?? 0.5;
  const [under, uctx] = sheet(0, W, H);
  uctx.drawImage(ctx.canvas, 0, 0);
  const [layer, lctx] = sheet(1, W, H);
  const stamp = () => { lctx.setTransform(place); lctx.translate(-size.w / 2, -size.h / 2); drawShape(lctx, { ...shape, fill: '#000000', stroke: '' }, size.w, size.h); lctx.setTransform(1, 0, 0, 1, 0, 0); };
  if (shape.area === 'spotlight') {
    lctx.fillStyle = `rgba(0,0,0,${0.25 + amount * 0.7})`;
    lctx.fillRect(0, 0, W, H);
    lctx.globalCompositeOperation = 'destination-out';
    stamp();
  } else {
    stamp();
    lctx.globalCompositeOperation = 'source-in';
    const side = Math.min(W, H);
    if (shape.area === 'magnify') {
      const k = 1.2 + amount * 2.8;
      lctx.drawImage(under, place.e - place.e * k, place.f - place.f * k, W * k, H * k);
    } else if (shape.area === 'blur' && 'filter' in lctx) {
      const radius = side * (0.004 + amount * 0.036);
      // Blurred over the plain picture: at the frame's edges the blur would let the background through.
      const [soft, sctx] = sheet(2, W, H);
      sctx.drawImage(under, 0, 0);
      sctx.filter = `blur(${radius}px)`;
      sctx.drawImage(under, 0, 0);
      lctx.drawImage(soft, 0, 0);
    } else {
      const cell = Math.max(2, side * (0.01 + amount * 0.07));
      const [w, h] = [Math.max(1, Math.round(W / cell)), Math.max(1, Math.round(H / cell))];
      const [small, sctx] = sheet(2, w, h);
      sctx.drawImage(under, 0, 0, w, h);
      lctx.imageSmoothingEnabled = shape.area === 'blur';
      lctx.drawImage(small, 0, 0, W, H);
    }
  }
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layer, 0, 0);
  if (shape.stroke && shape.strokeWidth) { ctx.setTransform(place); ctx.translate(-size.w / 2, -size.h / 2); drawShape(ctx, { ...shape, fill: 'none' }, size.w, size.h); }
  ctx.restore();
}
