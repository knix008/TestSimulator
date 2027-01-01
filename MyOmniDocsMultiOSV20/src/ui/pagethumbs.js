// The pages of a text document as pictures in the left panel: made from the pages as they print, only
// those that can be seen, as fine as the panel is wide, and made again a little after the text changed.
import { pageMaker } from '../editor/booklet.js';

const MOST = 80;
const held = new WeakMap();
let timer = 0;
let drawing = 0;
let seen = null;
let sized = null;

const cacheOf = (doc) => { if (!held.has(doc)) held.set(doc, { pictures: new Map(), maker: null, text: null, cost: 0, busy: false }); return held.get(doc); };
const sharpness = () => Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1));

/** Puts the pictures made so far in the panel and has the missing ones made. `content(doc)`: the pages to print. */
export function showPageThumbs(host, doc, content) {
  seen?.disconnect();
  sized?.disconnect();
  clearTimeout(timer);
  clearTimeout(drawing);
  const list = host.querySelector('.nav-pages');
  if (!list || !doc?.view) return;
  const cache = cacheOf(doc);
  const papers = [...list.querySelectorAll('.nav-page-paper')];
  const visible = new Set();
  const put = (i) => {
    const canvas = cache.pictures.get(i)?.canvas;
    if (!canvas || !papers[i] || canvas.parentElement === papers[i]) return;
    papers[i].querySelector('canvas')?.remove();
    papers[i].append(canvas);
    papers[i].classList.add('pictured');
  };
  papers.forEach((_, i) => put(i));
  for (const i of [...cache.pictures.keys()]) if (i >= papers.length) cache.pictures.delete(i);

  const draw = async (fresh) => {
    if (!list.isConnected) return;
    if (cache.busy) { if (fresh) later(); else soon(); return; }
    // (Not between the keys of a syllable being put together.)
    if (fresh && doc.view.composing) { later(); return; }
    cache.busy = true;
    try {
      const text = fresh || !cache.maker ? `${doc.view.pages}|${doc.view.stack.innerHTML}` : cache.text;
      if (cache.text !== text) {
        const start = performance.now();
        cache.maker = pageMaker(await content(doc));
        cache.text = text;
        cache.cost = performance.now() - start;
      }
      for (const i of [...visible].sort((a, b) => a - b)) {
        if (!list.isConnected) break;
        const width = Math.round(papers[i].clientWidth * sharpness());
        const key = cache.maker.key(i);
        const old = cache.pictures.get(i);
        if (!key || !width || (old && old.key === key && old.width >= width * 0.98)) continue;
        const canvas = await cache.maker.draw(i, width);
        canvas.setAttribute('aria-hidden', 'true');
        cache.pictures.delete(i);
        cache.pictures.set(i, { canvas, key, width });
        if (list.isConnected) { old?.canvas.remove(); put(i); }
      }
      for (const i of [...cache.pictures.keys()]) { if (cache.pictures.size <= MOST) break; if (!visible.has(i)) { cache.pictures.get(i).canvas.remove(); papers[i]?.classList.remove('pictured'); cache.pictures.delete(i); } }
    } catch { /* the first words of the page stay */ } finally { cache.busy = false; }
    if (!list.isConnected) { const now = host.querySelector('.nav-pages'); if (now && now !== list) showPageThumbs(host, doc, content); }
  };
  // The longer the pages take to make, the longer the pause in the work has to be.
  const later = () => { clearTimeout(timer); timer = setTimeout(draw, cache.maker ? Math.min(4000, Math.max(700, cache.cost * 8)) : 60, true); };
  const soon = () => { clearTimeout(drawing); drawing = setTimeout(draw, 120, false); };
  seen = new IntersectionObserver((entries) => {
    for (const e of entries) { const i = papers.indexOf(e.target); if (e.isIntersecting) visible.add(i); else visible.delete(i); }
    if (cache.maker) soon();
  }, { root: host.querySelector('.panel-body'), rootMargin: '300px' });
  papers.forEach((p) => seen.observe(p));
  sized = new ResizeObserver(() => { if (cache.maker) soon(); });
  sized.observe(list);
  later();
}
