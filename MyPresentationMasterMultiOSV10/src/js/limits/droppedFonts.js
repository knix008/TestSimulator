// package limits — a dropped font file (.ttf / .otf) is kept in the document: doc.embeddedFonts gets
// { family, style, media, dropped: true } (the bytes as media), so the deck shows in it again when the .spch
// is opened anywhere (designfile registers embedded fonts with FontFace on open), and Embed fonts in the
// file (PowerPoint) includes it. Fonts whose licence forbids embedding (Restricted License) are only
// used in this window, as before. The document change joins the drop's own undo step.
import { store } from '../core/store.js';
import { fontInfo, embeddingAllowed } from '../designfile/fontEmbed.js';

export function keepDroppedFont(bytes, family, fileName = '') {
  if (!store.doc || !family) return false;
  let info = null;
  try { info = fontInfo(bytes); } catch { info = null; }
  if (info && !embeddingAllowed(info.fsType)) return false;
  const style = info?.style || 'regular';
  const mime = /\.otf$/i.test(fileName) ? 'font/otf' : 'font/ttf';
  const media = store.addMedia(bytes, mime, fileName || `${family}.ttf`);
  // set before the drop's change is recorded → the same undo step
  const list = (store.doc.embeddedFonts || []).filter((f) => !(f.family === family && f.style === style));
  list.push({ family, style, media, dropped: true });
  store.doc.embeddedFonts = list;
  return true;
}
