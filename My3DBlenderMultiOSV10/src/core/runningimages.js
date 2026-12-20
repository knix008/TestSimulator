// Images that run: a sequence of pictures or a movie, kept as a clip of the document.
/** Which picture of a sequence or movie (counted from 0) a frame of the scene shows, or null for a clear one. */
export function userFrame(user, count, frame) {
  const { frames = count, start = 1, offset = 0, cyclic = false } = user ?? {};
  let n = frame - start + 1;
  if (n < 1 || n > frames) {
    if (!cyclic) n = Math.max(1, Math.min(frames, n)); else n = ((((n - 1) % frames) + frames) % frames) + 1;
  }
  const at = n + offset - 1;
  return at >= 0 && at < count ? at : null;
}
export const isRunning = (image) => image?.source === 'SEQUENCE' || image?.source === 'MOVIE';
export const clipOf = (doc, image) => (doc.clips ?? []).find((c) => c.id === image?.clip) ?? null;
export const clipLength = (clip) => clip?.length ?? clip?.frames?.length ?? 0;
/** Tells one state of a frame of a running image from another: which frame it is, and what was painted on it. */
export const frameKey = (image, n) => { const edit = image.edits?.[n]; return `${image.clip}|${n}|${edit?.dataUrl?.length ?? 0}:${edit?.dataUrl?.slice(-40) ?? ''}:${edit?.file?.data.slice(-40) ?? ''}|${image.alphaMode ?? ''}`; };
