// Document ⇄ bundle (Architecture.md §2): the JSON plus every media file the document uses.
import { encodeBundle, decodeBundle } from './bundle.js';
import { walkElements, normalizeDoc } from '../core/model.js';
import { mediaPackageIds } from '../media/mediaModel.js';
import { masterElementLists, masterBackgrounds } from '../core/masters.js';   // package master

/** Media ids the document actually references (unused media are not saved). */
export function usedMedia(doc) {
  const ids = new Set();
  const visit = (e) => {
    if (e.media) ids.add(e.media);
    if (e.fill?.type === 'image' && e.fill.media) ids.add(e.fill.media);
    if (e.poster) ids.add(e.poster);
    // pictures package: derived bitmap and background-removal mask
    if (e.picOut?.media) ids.add(e.picOut.media);
    if (e.pic?.bg?.mask) ids.add(e.pic.bg.mask);
    // package dnd: attachment preview card, a converted picture's original file, an SVG's PNG copy
    if (e.preview) ids.add(e.preview);
    if (e.original) ids.add(e.original);
    if (e.media && doc.media?.[`${e.media}#png`]) ids.add(`${e.media}#png`);
  };
  for (const s of doc.slides) {
    walkElements(s.elements, visit);
    if (s.background?.type === 'image') ids.add(s.background.media);
    if (s.audio) ids.add(s.audio);
  }
  for (const list of doc.masters ? masterElementLists(doc) : [doc.master.elements]) walkElements(list, visit);   // package master: masters, layouts, notes / handout masters
  for (const bg of doc.masters ? masterBackgrounds(doc) : [doc.master.background]) if (bg?.type === 'image') ids.add(bg.media);
  if (doc.theme.background?.type === 'image') ids.add(doc.theme.background.media);
  for (const id of mediaPackageIds(doc)) ids.add(id);   // captions, posters, recordings, soundtrack
  for (const f of doc.embeddedFonts || []) if (f?.media) ids.add(f.media);   // package designfile: embedded fonts
  if (doc.macros?.vbaProject) ids.add(doc.macros.vbaProject);   // package macros: the BASIC macro project (vbaProject.bin)
  for (const s of doc.slides) walkElements(s.elements, (e) => { if (e.type === 'gallery') for (const im of e.images || []) if (im.media) ids.add(im.media); });   // package designfile: image galleries
  return ids;
}

/** store state → bundle bytes. `thumb`: optional PNG bytes for the file's thumbnail. */
export function docToBundle(doc, media, thumb = null, extra = []) {
  const used = usedMedia(doc);
  const json = { ...doc, media: {} };
  const entries = [];
  for (const id of used) {
    const m = media.get(id);
    if (!m) continue;
    json.media[id] = { mime: m.mime, name: m.name || '' };
    entries.push({ id, mime: m.mime, data: m.data });
  }
  if (thumb) entries.push({ id: '__thumb', mime: 'image/png', data: thumb });
  entries.push(...extra);   // e.g. the preview pictures of a PPTX / PPT (__thumbjpg, __thumbdib)
  return encodeBundle({ json: JSON.stringify(json), media: entries });
}

/** bundle bytes → { doc, media: Map } */
export function bundleToDoc(bytes) {
  const b = decodeBundle(bytes);
  const doc = normalizeDoc(JSON.parse(b.json));
  const media = new Map();
  for (const m of b.media) {
    if (m.id === '__thumb') continue;
    media.set(m.id, { mime: m.mime, name: doc.media?.[m.id]?.name || '', data: m.data });
    doc.media[m.id] = { mime: m.mime, name: doc.media?.[m.id]?.name || '' };
  }
  return { doc, media };
}
