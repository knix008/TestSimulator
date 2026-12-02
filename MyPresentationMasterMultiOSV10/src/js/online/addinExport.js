// Package online — PowerPoint / ODP export of add-in elements: PowerPoint has no part for them, so
// each one gets a picture of how it looks now (`poster`, a PNG media) that the core writes as the
// fallback picture (descr "myspeech:addin"); this app's own files restore the element from the
// fidelity stash. A progress bar on a slide master has no single picture (it differs per slide) and
// keeps the empty frame.
import { store } from '../core/store.js';
import { getLang } from '../core/i18n.js';
import { addinSvg } from './addinRender.js';

function svgToPng(svg, w, h) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      c.toBlob((b) => (b ? b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject) : reject(new Error('png'))), 'image/png');
    };
    img.onerror = () => reject(new Error('svg'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

/** formats.forExport(): give every add-in element of the copy a poster picture. */
export async function prepareAddinsForExport(copy) {
  const jobs = [];
  const visit = (list, slide, onMaster) => {
    for (const e of list || []) {
      if (e.type === 'group') visit(e.children, slide, onMaster);
      if (e.type !== 'addin' || (onMaster && e.addin === 'progress')) continue;
      jobs.push({ e, slide });
    }
  };
  for (const s of copy.slides || []) visit(s.elements, s, false);
  for (const m of copy.masters || []) { visit(m.elements, null, true); for (const l of m.layouts || []) visit(l.elements, null, true); }
  for (const { e, slide } of jobs) {
    try {
      const svg = addinSvg(e, copy.theme, { lang: getLang(), slide, doc: copy, mode: 'print' });
      const k = Math.min(2, 2400 / Math.max(1, e.w, e.h));
      const png = await svgToPng(svg, Math.max(2, Math.round(e.w * k)), Math.max(2, Math.round(e.h * k)));
      const id = store.addMedia(png, 'image/png', `addin-${e.id}.png`);
      e.poster = id;
      copy.media[id] = { mime: 'image/png', name: `addin-${e.id}.png` };
    } catch (err) { console.warn('add-in picture', e.id, err); }
  }
  return copy;
}
