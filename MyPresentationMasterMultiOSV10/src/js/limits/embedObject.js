// package limits — Paste Options › Embed: the pasted objects become an embedded presentation object, as in
// PowerPoint. The object holds a one-slide .pptx (the objects with their source formatting, the slide
// sized to them) and shows that slide's picture; double-click opens the embedded presentation in a new
// tab. PowerPoint export writes it as an embedded `PowerPoint.Show.12` OLE object whose part is the
// .pptx package itself (core pptx/export.rs ole_attachment, `embedKind: 'presentation'`).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { deepClone, boundsOf } from '../core/util.js';
import { makeElement, walkElements, normalizeDoc } from '../core/model.js';

export const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

/** A one-slide document holding `els` (moved to the origin; the slide is their bounds). */
export function embeddedDoc(els, theme = null) {
  const b = boundsOf(els);
  const shifted = els.map((e) => { const c = deepClone(e); walkElements([c], (x) => { x.x -= b.x; x.y -= b.y; }); delete c.placeholder; return c; });
  const base = deepClone(store.doc);
  if (theme) base.theme = deepClone(theme);
  const doc = normalizeDoc({
    ...base, id: `emb-${Date.now().toString(36)}`, title: t('po.embedName'),
    size: { w: Math.max(1, Math.round(b.w)), h: Math.max(1, Math.round(b.h)), preset: 'custom' },
    sections: [],
    slides: [{ id: 'emb-s1', layout: 'blank', background: { type: 'none' }, hidden: false, hideMaster: true, elements: shifted, notes: '', transition: { effect: 'none', duration: 0.7, direction: 'left', advance: { onClick: true, after: null } }, animations: [], comments: [] }],
  });
  return { doc, b };
}

/**
 * The embedded-presentation object for `els` (not inserted). `getMedia(id)` finds the pictures of
 * the pasted objects (they may come from another document).
 */
export async function makeEmbeddedPresentation(els, { theme = null, getMedia = (id) => store.media.get(id) } = {}) {
  const { doc, b } = embeddedDoc(els, theme);
  const { slideToPng } = await import('../io/rasterize.js');
  const { docToBundle, usedMedia } = await import('../io/document.js');
  const F = await import('../io/formats.js');
  const P = await import('../io/platform.js');
  const media = new Map();
  for (const id of usedMedia(doc)) { const m = getMedia(id); if (m) media.set(id, m); }
  const png = await slideToPng(doc.slides[0], doc, (id) => media.get(id) || null, Math.max(2, Math.round(doc.size.w * 2)), 'image/png');
  const pptx = await P.packBundle(docToBundle(await F.forExport(doc), media), 'pptx');
  const name = `${t('po.embedName')}.pptx`;
  const fileId = store.addMedia(pptx, PPTX_MIME, name);
  const pv = store.addMedia(png, 'image/png', `${t('po.embedName')}.png`);
  return makeElement('attachment', { ...b, media: fileId, preview: pv, fileName: name, fileSize: pptx.length, fileMime: PPTX_MIME, display: 'preview', embedKind: 'presentation', name: t('po.embedName') });
}

/** Double-click / Open: the embedded presentation in a new tab of this app. */
export async function openEmbedded(el) {
  const m = store.media.get(el.media);
  if (!m) return false;
  const files = await import('../io/files.js');
  return files.openBytes(m.data, el.fileName || 'embedded.pptx');
}
