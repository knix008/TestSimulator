// Draws an edited photo: background, adjusted picture, filter and effects, what was laid on it, frame.
// The preview and the saved file go through the same code, only the size differs.
import { coverPart, placeCells } from '../domain/collage.js';
import { GlEffects, needsEffects } from './effects-gl.js';
import { drawGenerator, drawShape, drawSticker, graphicSize, roundedRect } from './graphics.js';
import { drawText, measureText } from './textdraw.js';

export const FRAMES = ['none', 'solid', 'double', 'rounded', 'polaroid', 'film', 'vignette'];
const VIRTUAL = 1280; // effects are worked out for this long side, so they look alike at every size
let effects = null;

const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });

/** The whole sheet and where the picture is on it, for a picture of w × h. */
export function frameBox(frame, w, h) {
  const t = Math.round(((frame?.size ?? 5) / 100) * Math.min(w, h));
  if (frame?.kind === 'solid' || frame?.kind === 'double') return { W: w + 2 * t, H: h + 2 * t, x: t, y: t, t };
  if (frame?.kind === 'polaroid') return { W: w + 2 * t, H: h + 5 * t, x: t, y: t, t };
  if (frame?.kind === 'film') return { W: w, H: h + 4 * t, x: 0, y: 2 * t, t };
  return { W: w, H: h, x: 0, y: 0, t };
}

/** Objects are laid out on a sheet whose short side is 1080, like the pictures of a video. */
export const virtualSheet = (w, h) => { const k = 1080 / Math.min(w, h); return { width: w * k, height: h * k, k: 1 / k }; };

let ruler = null;
/** The size of an object on the virtual sheet, before its scale. */
export function objectSize(object, sheet) {
  if (object.type === 'text') { ruler ??= canvasOf(4, 4).getContext('2d'); const m = measureText(ruler, object.text, sheet); return { w: m.w, h: m.h }; }
  if (object.type === 'picture') { const k = (0.5 * Math.min(sheet.width, sheet.height)) / Math.max(object.canvas.width, object.canvas.height); return { w: object.canvas.width * k, h: object.canvas.height * k }; }
  return graphicSize(object, sheet);
}

function drawObject(ctx, object, sheet) {
  const size = objectSize(object, sheet);
  ctx.save();
  ctx.translate(object.x * sheet.width, object.y * sheet.height);
  ctx.rotate((object.rotation * Math.PI) / 180);
  ctx.scale(object.scale, object.scale);
  ctx.globalAlpha = object.opacity;
  if (object.type === 'text') drawText(ctx, object.text, sheet);
  else {
    ctx.translate(-size.w / 2, -size.h / 2);
    if (object.type === 'shape') drawShape(ctx, object.shape, size.w, size.h);
    else if (object.type === 'sticker') drawSticker(ctx, object.sticker, size.w, size.h, 1.2, 3);
    else ctx.drawImage(object.canvas, 0, 0, size.w, size.h);
  }
  ctx.restore();
}

export function drawCover(ctx, picture, w, h, options) {
  const p = coverPart(picture, { w, h }, options);
  ctx.drawImage(picture, p.x, p.y, p.w, p.h, 0, 0, w, h);
}

export function drawBackground(ctx, background, cutFrom, w, h) {
  if (background.kind === 'color') { ctx.fillStyle = background.color; ctx.fillRect(0, 0, w, h); }
  if (background.kind === 'generator') drawGenerator(ctx, background.generator, w, h, 1.2);
  if (background.kind === 'picture') drawCover(ctx, background.canvas, w, h);
  if (background.kind === 'blur' && cutFrom) {
    // Made small first: the blur is then the same at every size, and quick.
    const k = 320 / Math.max(w, h);
    const small = canvasOf(w * k, h * k);
    const s = small.getContext('2d');
    s.filter = `blur(${background.amount ?? 6}px)`;
    s.drawImage(cutFrom, -12, -12, small.width + 24, small.height + 24);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(small, 0, 0, w, h);
  }
}

function drawFrame(ctx, frame, box, part) {
  const { W, H, t } = box;
  ctx.fillStyle = frame.color;
  if (part === 'under') {
    if (frame.kind === 'film') ctx.fillStyle = '#111111';
    if (['solid', 'double', 'polaroid', 'film'].includes(frame.kind)) ctx.fillRect(0, 0, W, H);
    if (frame.kind === 'film') {
      const hole = t * 0.9;
      const n = Math.max(4, Math.round(W / (hole * 2)));
      ctx.fillStyle = '#f5f5f4';
      for (let i = 0; i < n; i += 1) for (const y of [t - hole / 2, H - t - hole / 2]) { roundedRect(ctx, (i + 0.5) * (W / n) - hole * 0.45, y, hole * 0.9, hole, hole * 0.18); ctx.fill(); }
    }
    return;
  }
  if (frame.kind === 'double') {
    ctx.strokeStyle = frame.color;
    ctx.lineWidth = Math.max(1, t * 0.18);
    ctx.strokeRect(t * 1.5, t * 1.5, W - t * 3, H - t * 3);
  }
  if (frame.kind === 'rounded') {
    ctx.globalCompositeOperation = 'destination-in';
    roundedRect(ctx, 0, 0, W, H, t * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }
  if (frame.kind === 'vignette') {
    const soft = canvasOf(W, H);
    const s = soft.getContext('2d');
    const reach = t * 2;
    s.fillStyle = frame.color;
    s.fillRect(0, 0, W, H);
    s.globalCompositeOperation = 'destination-out';
    s.filter = `blur(${Math.max(1, reach / 2)}px)`;
    s.fillRect(reach, reach, W - 2 * reach, H - 2 * reach);
    ctx.drawImage(soft, 0, 0);
  }
}

/**
 * Draws the photo `s` on a canvas of w × h (the sheet with its frame). `picture` takes the place of
 * the stored picture while a brush is at work; `plain` leaves out what lies on it.
 */
export function drawPhoto(ctx, s, w, h, { picture = s.base, plain = false } = {}) {
  effects ??= new GlEffects();
  const frame = plain ? { kind: 'none' } : s.frame;
  const full = frameBox(frame, s.base.width, s.base.height);
  const k = w / full.W;
  const box = { W: w, H: h, x: full.x * k, y: full.y * k, t: full.t * k };
  const pw = Math.max(1, Math.round(s.base.width * k));
  const ph = Math.max(1, Math.round(s.base.height * k));
  const sized = VIRTUAL / Math.max(pw, ph);
  const virtual = [pw * sized, ph * sized];
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  if (frame.kind !== 'none') drawFrame(ctx, frame, box, 'under');

  const behind = s.background.kind !== 'none';
  const look = { filter: s.filter, filterAmount: s.filterAmount / 100, effects: s.effects };
  const through = (source, clip) => (needsEffects(clip) ? effects.apply(fitted(source, pw, ph), pw, ph, clip, 1.3, virtual) ?? source : source);
  let shown;
  if (behind) {
    const sheet = canvasOf(pw, ph);
    const c = sheet.getContext('2d');
    c.imageSmoothingQuality = 'high';
    drawBackground(c, s.background, s.cutFrom, pw, ph);
    c.drawImage(through(picture, { adjust: s.adjust }), 0, 0, pw, ph);
    shown = through(sheet, look);
  } else shown = through(picture, { adjust: s.adjust, ...look });
  if (frame.kind === 'film' || frame.kind === 'solid' || frame.kind === 'double' || frame.kind === 'polaroid') ctx.clearRect(box.x, box.y, pw, ph);
  ctx.drawImage(shown, box.x, box.y, pw, ph);

  if (!plain) {
    const sheet = virtualSheet(pw, ph);
    ctx.save();
    ctx.translate(box.x, box.y);
    ctx.scale(sheet.k, sheet.k);
    for (const object of s.objects) drawObject(ctx, object, sheet);
    ctx.restore();
    if (frame.kind !== 'none') drawFrame(ctx, frame, box, 'over');
  }
}
/** Pictures much larger than needed are made smaller by the canvas first (smoother than the GPU's). */
function fitted(source, w, h) {
  if (source.width <= w * 1.2 && source.height <= h * 1.2) return source;
  const canvas = canvasOf(w, h);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);
  return canvas;
}

/** Draws a collage: { items: [{ canvas, zoom, dx, dy }], cells, gap, corner, background }. */
export function drawCollage(ctx, c, w, h) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  drawBackground(ctx, c.background, null, w, h);
  const cells = placeCells(c.cells, w, h, c.gap / 100);
  cells.forEach((cell, i) => {
    const item = c.items[i];
    ctx.save();
    roundedRect(ctx, cell.x, cell.y, cell.w, cell.h, (c.corner / 100) * Math.min(cell.w, cell.h));
    ctx.clip();
    ctx.translate(cell.x, cell.y);
    if (item) drawCover(ctx, item.canvas, cell.w, cell.h, item); else { ctx.fillStyle = 'rgba(128,128,128,0.25)'; ctx.fillRect(0, 0, cell.w, cell.h); }
    ctx.restore();
  });
  return cells;
}
