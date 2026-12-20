// A part of the picture that is rendered alone: doc.render.border = { x0, y0, x1, y1 }, 0 to 1 with y going up, while `useBorder` is on. With
// `useCropBorder` the picture is only as large as that part; without, the rest of it stays clear.

/** The part in pixels of a picture, [left, top, right, bottom] with the upper row first, or null for all of it. */
export function regionPixels(render, width, height) {
  const b = render.useBorder && render.border;
  if (!b) return null;
  const cut = (v, n) => Math.max(0, Math.min(n, Math.floor(v * n + 1e-6)));
  const [x0, x1, y0, y1] = [cut(b.x0, width), cut(b.x1, width), cut(b.y0, height), cut(b.y1, height)];
  if (x1 <= x0 || y1 <= y0 || (x0 === 0 && y0 === 0 && x1 === width && y1 === height)) return null;
  return [x0, height - y1, x1, height - y0];
}
/** A picture with nothing outside the part, or cut down to it. */
export function regionPicture(image, [x0, y0, x1, y1], crop) {
  const { width, height, data } = image;
  const size = crop ? [x1 - x0, y1 - y0] : [width, height];
  const n = data.length / (width * height);
  const out = new data.constructor(size[0] * size[1] * n);
  for (let y = y0; y < y1; y++) out.set(data.subarray((y * width + x0) * n, (y * width + x1) * n), ((crop ? y - y0 : y) * size[0] + (crop ? 0 : x0)) * n);
  return { ...image, width: size[0], height: size[1], data: out };
}
/** Everything like a picture in what a render gives, at any depth; the same picture in two places stays the same one. */
export function regionPasses(passes, width, height, box, crop) {
  const done = new Map();
  const go = (x) => {
    if (!x || typeof x !== 'object' || ArrayBuffer.isView(x)) return x;
    if (done.has(x)) return done.get(x);
    if (x.data && x.width === width && x.height === height) { const cut = regionPicture(x, box, crop); done.set(x, cut); return cut; }
    const out = Array.isArray(x) ? [] : {};
    done.set(x, out);
    for (const [k, v] of Object.entries(x)) out[k] = go(v);
    return out;
  };
  return go(passes);
}
