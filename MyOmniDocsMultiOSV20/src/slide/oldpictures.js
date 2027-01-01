// For the older binary presentation format: pictures of what it has no form for, made by the page itself
// (what a chart object looks like, equations, files without a picture, GIF, SVG and WebP pictures).
import { imageCanvas, loadImage, nodeImage, offPage, slidePng } from './picture.js';

/** { element id → PNG data URL } of a presentation. */
export async function oldPictures(pres) {
  const out = {};
  const lists = [...pres.slides, pres.master, ...(pres.masters ?? []), ...(pres.layouts ?? [])].map((s) => s?.elements ?? []);
  const each = async (el) => {
    for (const c of el.children ?? []) await each(c);
    if (!el.id || out[el.id]) return;
    const [w, h] = [Math.max(1, el.w), Math.max(1, el.h)];
    if (el.type === 'image' && /^data:image\/(svg|gif|webp|avif)/.test(el.src ?? '')) {
      const img = await loadImage(el.src); if (!img) return;
      const k = Math.min(3, 1600 / Math.max(img.naturalWidth || w, img.naturalHeight || h));
      const size = /svg/.test(el.src.slice(0, 20)) ? k : Math.min(1, k);
      out[el.id] = imageCanvas(img, Math.max(1, Math.round((img.naturalWidth || w) * size)), Math.max(1, Math.round((img.naturalHeight || h) * size)), null).toDataURL('image/png');
    } else if (el.type === 'chart' || el.type === 'math' || (el.type === 'object' && !el.media?.poster)) {
      const alone = { ...el, x: 0, y: 0, rot: 0, flipH: false, flipV: false, anim: undefined, link: undefined };
      const page = { ...pres, width: w, height: h, slides: [], master: null, masters: [], layouts: [] };
      const px = Math.round(Math.max(2, w * (4 / 3)));
      const { host, node, height } = offPage(page, { id: 'one', hideMaster: true, elements: [alone] }, px);
      node.style.background = 'transparent';
      try { out[el.id] = imageCanvas(await nodeImage(node, px * 2, height * 2), px * 2, height * 2, null).toDataURL('image/png'); } finally { host.remove(); }
    }
  };
  for (const list of lists) for (const el of list) await each(el);
  return out;
}

/** { element id → PNG data URL } of the zooms (a picture of the slide each shows) for the newer format's fallback pictures. */
export async function zoomPictures(pres) {
  const out = {};
  const made = new Map();
  for (const slide of pres.slides) for (const el of slide.elements ?? []) {
    if (el.type !== 'zoom' || !el.zoom) continue;
    const at = pres.slides.findIndex((s) => s.id === el.zoom);
    if (at < 0) continue;
    if (!made.has(el.zoom)) { try { made.set(el.zoom, await slidePng(pres, pres.slides[at], at + 1, 480)); } catch { made.set(el.zoom, null); } }
    if (made.get(el.zoom)) out[el.id] = made.get(el.zoom);
  }
  return out;
}
