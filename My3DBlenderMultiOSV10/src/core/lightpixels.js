// The pixels of the document's pictures, in bytes or in floating point. A decoded picture is { width, height, rgba }, and one in floating point has `data`
// beside it: its linear colours, not times alpha. Where there is `data`, it is the picture and `rgba` only shows it. In the document such a picture keeps
// a file of its numbers beside the plain preview (picturefile.js), each tile and each painted frame its own.
import { encodePNGDataUrl } from './paint.js';
import { keepLight } from './picturefile.js';
import { clipLength, clipOf, frameKey, isRunning, userFrame } from './runningimages.js';

export const encodePixels = (ctx, buffer) => ctx.encodeImage?.(buffer) ?? encodePNGDataUrl(buffer);
export const firstTile = (image) => image.tiles?.[0]?.number ?? 1001;
export const activeTile = (image) => (image.tiles?.some((t) => t.number === image.activeTile) ? image.activeTile : firstTile(image));
/** The pixels of a tile, or of the picture itself. */
export const tilePixels = (entry, image, number) => (image.tiles && number !== null && number !== firstTile(image) ? entry?.tiles?.[number] : entry) ?? null;

/** What the document keeps of pixels, and the decoded picture that goes with it: [{ dataUrl, file? }, { src, width, height, rgba, data? … }]. */
export function keptPixels(ctx, { width, height, rgba, data }, { url = null, changed = {} } = {}) {
  const kept = data ? keepLight({ width, height, data, rgba }, (b) => encodePixels(ctx, b), changed) : { dataUrl: url ?? encodePixels(ctx, { width, height, rgba }) };
  return [kept, { src: kept.dataUrl, width, height, rgba, ...(data ? { data, straight: true, from: kept.file.data } : {}) }];
}
/** Takes the numbers off a picture that is held in bytes from now on. */
export function plainAgain(image, entry) {
  delete image.file;
  if (entry) for (const key of ['data', 'straight', 'from']) delete entry[key];
}

/** Puts new pixels into a picture or one of its tiles. `layers`: those of its paint layers by id; `changed`: see keepLight. */
export function putPixels(ctx, image, buffer, { number = firstTile(image), layers = null, url = null, changed = {} } = {}) {
  const entry = ctx.images?.[image.id] ?? null;
  const { width, height } = buffer;
  const [kept, pixels] = keptPixels(ctx, buffer, { url, changed });
  const tile = image.tiles?.find((t) => t.number === number);
  if (tile) Object.assign(tile, { width, height });
  if (tile && number !== firstTile(image)) {
    delete tile.file;
    Object.assign(tile, kept);
    if (entry) { (entry.tiles ??= {})[number] = pixels; entry.version = (entry.version ?? 0) + 1; }
    return;
  }
  // What is put there is the whole picture, not a part of a file with many layers.
  for (const key of ['file', 'show']) delete image[key];
  Object.assign(image, kept, { width, height });
  if (tile) { delete tile.dataUrl; delete tile.file; }
  if (!entry) return;
  // A new object, as textures are made for a size.
  const next = { ...entry, version: (entry.version ?? 0) + 1 };
  for (const key of ['data', 'straight', 'from']) delete next[key];
  Object.assign(next, pixels, { part: '' });
  if (image.tiles) next.tiles = { ...entry.tiles, [number]: { ...pixels } };
  if (layers) {
    next.layers = {};
    for (const l of image.layers) { const made = layers[l.id]; if (!made) continue; l.dataUrl = encodePixels(ctx, made); next.layers[l.id] = { src: l.dataUrl, rgba: made.rgba }; }
  }
  ctx.images[image.id] = next;
}

/** Keeps what was painted on the frame of a sequence or movie that is shown; false when there is none. */
export function keepFrame(ctx, image, changed = {}, entry = ctx.images?.[image.id]) {
  // The frame these pixels are of: while the next one is still being read, or with frames that do not follow the scene, not the scene's.
  const n = entry ? entry.frame !== undefined ? entry.frame : userFrame(image.user, clipLength(clipOf(ctx.doc, image)), ctx.doc.frame) : null;
  if (n === null) return false;
  const [kept, pixels] = keptPixels(ctx, entry, { changed });
  (image.edits ??= {})[n] = kept;
  Object.assign(entry, pixels, { src: `${frameKey(image, n)}|${entry.part ?? ''}` });
  return true;
}
/** Stores what a stroke left on a picture, a tile of it or the frame shown. */
export function storePixels(ctx, image, number, picture, changed, entry = ctx.images[image.id]) {
  const held = ctx.doc.images.find((i) => i.id === image.id) ?? image;
  if (isRunning(held)) { if (picture.data) entry.data = picture.data; keepFrame(ctx, held, changed, entry); } else putPixels(ctx, held, picture, { ...(number === null ? {} : { number }), changed });
}
