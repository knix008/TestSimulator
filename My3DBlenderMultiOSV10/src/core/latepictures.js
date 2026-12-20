// Pictures whose file is made only when somebody reads it. A stroke leaves pixels behind; packing them into a PNG takes far longer than the stroke, and
// nobody needs that file before the document is saved. `dataUrl` of such a picture (or of a tile or a layer) looks like always and is made on the first
// reading; undo and the decoded pictures ask for its name instead (urlName) and leave it alone.
const LATE = Symbol('late');
let count = 0;

/** What is behind a late `dataUrl`: { name, url, pixels, width, height, dirty, encode }; null when it is a plain one. */
export const lateOf = (holder) => (holder && typeof holder === 'object' ? holder[LATE] ?? null : null);
/** Tells one file from another without making it. */
export const urlName = (holder) => lateOf(holder)?.name ?? holder?.dataUrl;

/**
 * Puts pixels into a holder ({ dataUrl }) to be packed later. `pixels`: the decoded picture, { width, height, rgba, src }, which may be painted on again;
 * `boxes`: the parts that changed ({ x0, y0, x1, y1 }), or null for all of it.
 */
export function storeLate(holder, pixels, encode, boxes = null) {
  const was = lateOf(holder);
  const goes = was && was.pixels.rgba === pixels.rgba;
  const late = goes ? was : { pixels, dirty: boxes ? [] : null };
  Object.assign(late, { name: `late:${++count}`, url: null, width: pixels.width, height: pixels.height, encode });
  if (!boxes) late.dirty = null; else if (late.dirty) late.dirty.push(...boxes);
  pixels.src = late.name;
  if (goes) return;
  Object.defineProperty(holder, LATE, { value: late, configurable: true, enumerable: false, writable: true });
  Object.defineProperty(holder, 'dataUrl', {
    configurable: true, enumerable: true,
    get() { return late.url ??= late.encode({ width: late.width, height: late.height, rgba: late.pixels.rgba }); },
    set(value) { delete holder[LATE]; Object.defineProperty(holder, 'dataUrl', { value, configurable: true, enumerable: true, writable: true }); },
  });
}

/** A holder as plain values with `name` in the place of its file. */
export function withName(holder, name) {
  const out = {};
  for (const key of Object.keys(holder)) out[key] = key === 'dataUrl' ? name : holder[key];
  return out;
}
