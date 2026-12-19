// Sheets that run from right to left. Everything in the editor counts from the side the sheet begins at (column A, the
// row headings), as on any other sheet; only here that side becomes the right one: the drawing is turned over, with
// the texts and pictures in it turned back, and the points of the pointer and the places of boxes are counted over.

/** What is drawn inside `fn` about the box from x to x + w is not turned over. */
export function upright(ctx, x, w, fn) {
  if (!ctx.turnedOver) { fn(); return; }
  ctx.save();
  ctx.translate(2 * x + w, 0);
  ctx.scale(-1, 1);
  ctx.turnedOver = false;
  try { fn(); } finally { ctx.turnedOver = true; ctx.restore(); }
}

/** Draws with `fn` turned over in a picture `width` wide: texts and pictures keep their way round. */
export function turnedOver(ctx, width, fn) {
  const { fillText, drawImage } = ctx;
  const own = ['fillText', 'drawImage'].map((k) => [k, Object.getOwnPropertyDescriptor(ctx, k)]);
  ctx.fillText = (text, x, y, ...rest) => {
    const w = ctx.measureText(text).width;
    const left = ctx.textAlign === 'center' ? x - w / 2 : ['right', 'end'].includes(ctx.textAlign) ? x - w : x;
    upright(ctx, left, w, () => fillText.call(ctx, text, x, y, ...rest));
  };
  ctx.drawImage = (image, ...at) => {
    const [x, w] = at.length >= 8 ? [at[4], at[6]] : [at[0], at[2] ?? image.width];
    upright(ctx, x, w, () => drawImage.call(ctx, image, ...at));
  };
  ctx.save();
  ctx.translate(width, 0);
  ctx.scale(-1, 1);
  ctx.turnedOver = true;
  try { fn(); } finally {
    ctx.turnedOver = false;
    ctx.restore();
    for (const [k, d] of own) if (d) Object.defineProperty(ctx, k, d); else delete ctx[k];
  }
}

/** Whether a text begins with a letter that is written from right to left. */
export const readsRtl = (text) => /^[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/u.test(String(text ?? ''));

/** The same place counted from the other side (its own opposite): an element of the shape layer, with its parts. */
export function overturned(el) {
  const move = (x, dx) => ({ ...x, x: x.x + dx, ...(x.children ? { children: x.children.map((c) => move(c, dx)) } : {}) });
  return move(el, -2 * el.x - el.w);
}
