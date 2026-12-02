// package dnd: pictures inside an opened file (PPTX / ODP / PPT) the webview cannot draw — EMF, WMF, TIFF,
// HEIC, … — get a display copy when the file is opened. The picture element then shows the copy (`media`)
// and keeps the file's own bytes in `original`, so saving to PPTX again can write the original.
import { uid } from '../core/util.js';
import { walkElements } from '../core/model.js';
import { masterElementLists, masterBackgrounds } from '../core/masters.js';   // package master

export const DISPLAYABLE = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon']);
const EXT = { 'image/x-emf': 'emf', 'image/emf': 'emf', 'image/x-wmf': 'wmf', 'image/wmf': 'wmf', 'image/tiff': 'tif', 'image/heic': 'heic', 'image/heif': 'heic', 'image/jxl': 'jxl', 'image/x-tga': 'tga', 'image/vnd.adobe.photoshop': 'psd' };

/** Convert in place (doc + media Map of { mime, name, data }). Returns the number of pictures converted. */
export async function convertImportedPictures(doc, media) {
  // a PPTX written by this app carries a converted picture's EMF / WMF / TIFF original only: show that
  const relink = (e) => {
    if (e.type !== 'image' || !e.original) return;
    if (!media.has(e.media) && media.has(e.original)) { e.media = e.original; e.original = null; }
    else if (!media.has(e.original)) e.original = null;
  };
  for (const s of doc.slides) walkElements(s.elements, relink);
  for (const list of doc.masters ? masterElementLists(doc) : [doc.master?.elements || []]) walkElements(list, relink);   // package master
  const todo = [...media].filter(([id, m]) => /^image\//.test(m.mime) && !DISPLAYABLE.has(m.mime) && !id.includes('#'));
  if (!todo.length) return 0;
  const { importPicture } = await import('./imageImport.js');
  const map = new Map();
  for (const [id, m] of todo) {
    try {
      const name = /\.[a-z0-9]+$/i.test(m.name || '') ? m.name : `${m.name || id}.${EXT[m.mime] || 'bin'}`;
      let p = await importPicture(m.data, name, { page: 0 });
      if (Array.isArray(p)) p = p[0];
      if (!p || p.bytes === m.data) continue;
      const nid = uid('m');
      media.set(nid, { mime: p.mime, name: name.replace(/\.[^.]+$/, p.mime === 'image/jpeg' ? '.jpg' : '.png'), data: p.bytes });
      doc.media[nid] = { mime: p.mime, name: media.get(nid).name };
      map.set(id, { id: nid, w: p.w, h: p.h });
    } catch (e) { console.warn('picture conversion', id, m.mime, e?.message || e); }
  }
  if (!map.size) return 0;
  const visit = (e) => {
    if (e.type === 'image' && map.has(e.media)) { const n = map.get(e.media); e.original = e.media; e.media = n.id; e.natW ||= n.w; e.natH ||= n.h; }
    if (e.fill?.type === 'image' && map.has(e.fill.media)) e.fill.media = map.get(e.fill.media).id;
  };
  for (const s of doc.slides) { walkElements(s.elements, visit); if (s.background?.type === 'image' && map.has(s.background.media)) s.background.media = map.get(s.background.media).id; }
  for (const list of doc.masters ? masterElementLists(doc) : [doc.master?.elements || []]) walkElements(list, visit);   // package master
  for (const bg of doc.masters ? masterBackgrounds(doc) : [doc.master?.background]) if (bg?.type === 'image' && map.has(bg.media)) bg.media = map.get(bg.media).id;
  return map.size;
}
