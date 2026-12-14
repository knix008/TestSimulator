// package designfile — model defaults (called by core/model.js normalizeDoc). DOM-free.
// Fields: Architecture.md § Extension: designfile.
import { normalizeThemeParts } from './themeSets.js';

export const GALLERY_DEFAULTS = { images: [], index: 0, fit: 'cover', showCaption: true, nav: 'both', transition: 'slide', background: '#000000', captionColor: '#ffffff' };
export const LABEL_DEFAULTS = { text: '', on: true, size: 16, color: 'theme:text', align: 'center', bold: false, italic: false };
export const VIDEO_FX_DEFAULTS = { brightness: 0, contrast: 0, saturation: 100, recolor: null, style: null };
export const SHOW_DEFAULTS = { firstSlideNum: 1, pointer: 'auto', linksOnly: false, exitPassword: null, presenterLayout: null, swapDisplays: false, embedFonts: false, embedFontsAll: false };

export function normalizeGallery(e) {
  for (const [k, v] of Object.entries(GALLERY_DEFAULTS)) if (e[k] === undefined) e[k] = Array.isArray(v) ? [] : v;
  e.images = (e.images || []).filter((x) => x && x.media).map((x) => ({ media: x.media, caption: x.caption || '', alt: x.alt || '' }));
  e.index = Math.max(0, Math.min(Math.max(0, e.images.length - 1), e.index | 0));
  return e;
}
const walk = (list, fn) => { for (const e of list || []) { fn(e); if (e.type === 'group') walk(e.children, fn); } };
function fixElement(e) {
  if (e._galleryOrig && typeof e._galleryOrig === 'object') {   // came back from PPTX as its picture stand-in
    const g = e._galleryOrig;
    for (const k of Object.keys(e)) delete e[k];
    Object.assign(e, g);
  }
  if (e.type === 'gallery') normalizeGallery(e);
  if (e.objTitle && typeof e.objTitle === 'object') e.objTitle = { ...LABEL_DEFAULTS, size: 18, bold: true, ...e.objTitle };
  if (e.objCaption && typeof e.objCaption === 'object') e.objCaption = { ...LABEL_DEFAULTS, size: 14, ...e.objCaption };
  if (e.type === 'media' && e.kind !== 'audio' && e.videoFx) e.videoFx = { ...VIDEO_FX_DEFAULTS, ...e.videoFx };
}
export function normalizeDesignfileDoc(d) {
  normalizeThemeParts(d.theme);
  for (const m of d.masters || []) if (m.theme) normalizeThemeParts(m.theme);
  d.settings = { ...SHOW_DEFAULTS, ...d.settings };
  if (!Number.isFinite(d.settings.firstSlideNum)) d.settings.firstSlideNum = 1;
  if (!['auto', 'visible', 'hidden'].includes(d.settings.pointer)) d.settings.pointer = 'auto';
  d.embeddedFonts = Array.isArray(d.embeddedFonts) ? d.embeddedFonts : [];
  for (const s of d.slides || []) walk(s.elements, fixElement);
  for (const m of d.masters || []) { walk(m.elements, fixElement); for (const l of m.layouts || []) walk(l.elements, fixElement); }
  return d;
}

/** PPTX / ODP / PPT: a gallery is written as a picture of the image it shows (the whole object rides
 *  along in `_galleryOrig`, restored by normalizeDoc when the file comes back). */
export function galleriesForExport(copy) {
  const fix = (list) => (list || []).map((e) => {
    if (e.type === 'group') { e.children = fix(e.children); return e; }
    if (e.type !== 'gallery') return e;
    const im = e.images?.[e.index | 0] || e.images?.[0];
    if (!im) return { ...e, type: 'shape', shape: 'rect', fill: { type: 'solid', color: '#e2e8f0' }, line: { color: '#94a3b8', width: 1 }, text: null, _galleryOrig: e };
    return { id: e.id, type: 'image', name: e.name || 'Image Gallery', x: e.x, y: e.y, w: e.w, h: e.h, rot: e.rot || 0, media: im.media, crop: { l: 0, t: 0, r: 0, b: 0 }, filters: {}, radius: 0, line: { color: '#000000', width: 0 }, altText: im.caption || im.alt || '', _galleryOrig: e };
  });
  for (const s of copy.slides || []) s.elements = fix(s.elements);
  return copy;
}

