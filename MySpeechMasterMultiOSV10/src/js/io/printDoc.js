// A flowing HTML document (the user's guide, the tutorial) as printed pages (package print): the
// print window's document source. The document is laid out once, off screen, at the width it will
// have on paper (pictures are made eager and waited for first: a lazy or unloaded picture has no
// height yet and would move every break after it); breaks go between blocks — inside long lists and
// tables between items and rows — never right after a heading. Each page then shows its slice.
import { PX_PER_MM as P, paperMm, nUpLayout, parseRange, flowBreaks } from './printSetup.js';
import { pageFrame, newPageEl, decoratePages, composeSheets } from './printPages.js';

export const DOC_CSS = `.pp-doc{color:#111;font:13px/1.6 'Segoe UI','Malgun Gothic','Apple SD Gothic Neo',sans-serif;text-align:left}
.pp-doc *{box-sizing:border-box}.pp-doc h1{font-size:22px;margin:0 0 10px}.pp-doc h2{font-size:18px;margin:16px 0 8px}.pp-doc h3{font-size:15px;margin:12px 0 6px}
.pp-doc p,.pp-doc ul,.pp-doc ol{margin:6px 0}.pp-doc img{max-width:100%;height:auto;border:1px solid #ccc;border-radius:4px;margin:6px 0;display:block}
.pp-doc table{border-collapse:collapse;margin:8px 0}.pp-doc th,.pp-doc td{border:1px solid #bbb;padding:3px 7px;vertical-align:top}
.pp-doc code{background:#f1f3f5;padding:0 3px;border-radius:3px}.pp-doc pre{white-space:pre-wrap;background:#f6f8fa;padding:8px;border-radius:4px}
.pp-doc a{color:#1d4ed8;text-decoration:none}.pp-doc blockquote{margin:6px 0;padding:4px 10px;border-left:3px solid #ccc;color:#444}`;
const SPLIT = /^(UL|OL|TABLE|THEAD|TBODY|DIV|SECTION|ARTICLE|BLOCKQUOTE|DL|DETAILS|FIGURE)$/;

/** Waits until every picture inside root has loaded (or failed), at most timeout ms. */
export async function picturesReady(root, timeout = 6000) {
  const imgs = [...root.querySelectorAll('img')];
  for (const im of imgs) { im.loading = 'eager'; im.decoding = 'sync'; }
  if (!imgs.length) return;
  // decode(): resolves once the picture is loaded and its size known (complete can be true before)
  await Promise.race([
    Promise.all(imgs.map((im) => (im.decode ? im.decode().catch(() => {}) : null))),
    new Promise((r) => setTimeout(r, timeout)),
  ]);
}

/** The markup with eager pictures at absolute URLs. */
export function cleanMarkup(html, base = '') {
  const page = typeof location !== 'undefined' ? location.href : 'http://localhost/';
  const abs = new URL(base, page).href;
  // help.js already writes "help/images/…" (page-relative): only other relative paths take the base
  const resolve = (src) => new URL(src, base && src.startsWith(base) ? page : abs).href;
  return String(html || '')
    .replace(/\sloading="lazy"/g, '')
    .replace(/<img([^>]*?)\ssrc="(?!https?:|data:|blob:)([^"]+)"/g, (m, pre, src) => `<img${pre} src="${resolve(src)}"`);
}

export function docSource(title, html, base = '') {
  let markup = cleanMarkup(html, base);
  let flow = null;

  const frameOf = (job, opt) => {
    const sheet = paperMm(job);
    const { page, cells } = nUpLayout(job.nup, sheet, job.nupOrder);
    return { sheet, page, cells, fr: pageFrame(job, page, 'doc', opt) };
  };

  /** Lays the document out for the job's page box (cached while the box stays the same). */
  async function layout(job, doc, opt = {}) {
    const { fr } = frameOf(job, opt);
    const k = job.scale / 100;
    const W = (fr.box.w * P) / k, H = (fr.box.h * P) / k;
    const key = `${W.toFixed(2)}|${H.toFixed(2)}|${markup.length}`;
    if (flow && flow.key === key && flow.doc === doc) return flow;
    const host = doc.createElement('div');
    host.className = 'pp-doc';
    host.style.cssText = `position:fixed;left:-40000px;top:0;width:${W}px;visibility:hidden;pointer-events:none`;
    host.innerHTML = `<style>${DOC_CSS}</style>${markup}`;
    (doc.body || doc.documentElement).appendChild(host);
    try {
      await picturesReady(host);
      const top0 = host.getBoundingClientRect().top;
      const kids = [...host.children].filter((c) => c.tagName !== 'STYLE');
      const items = kids.map((c, i) => { const r = c.getBoundingClientRect(); return { i, top: r.top - top0, bottom: r.bottom - top0, mt: parseFloat(getComputedStyle(c).marginTop) || 0 }; });
      const blocks = [];
      const walk = (el) => {
        for (const c of el.children) {
          if (c.tagName === 'STYLE') continue;
          const r = c.getBoundingClientRect();
          if (!r.height) continue;
          if (r.height > H * 0.5 && c.children.length && SPLIT.test(c.tagName)) walk(c);
          else blocks.push({ top: r.top - top0, bottom: r.bottom - top0, keepNext: /^H[1-6]$/.test(c.tagName) });
        }
      };
      walk(host);
      blocks.sort((a, b) => a.top - b.top);
      const total = host.scrollHeight;
      flow = { key, doc, W, H, k, items, breaks: flowBreaks(blocks, total, H) };
      return flow;
    } finally { host.remove(); }
  }

  /** All pages of the laid-out document, decorated; then the job's range; then sheets. */
  function build(job, doc, opt = {}) {
    const { sheet, page, cells, fr } = frameOf(job, opt);
    if (!flow) return { sheets: [], pages: 0, sheet, page, count: 0 };
    const tmp = doc.createElement('div');
    tmp.innerHTML = markup;
    const kids = [...tmp.children];
    const pages = flow.breaks.map(({ start, end }) => {
      const p = newPageEl(doc, page, job);
      p.classList.add('pp-docpage');
      const win = doc.createElement('div');
      win.className = 'pp-docwin';
      win.style.cssText = `position:absolute;left:${fr.box.x * P}px;top:${fr.box.y * P}px;width:${fr.box.w * P}px;height:${Math.min(fr.box.h * P, (end - start) * flow.k + 0.5)}px;overflow:hidden`;
      const inner = doc.createElement('div');
      inner.className = 'pp-doc';
      inner.style.cssText = `position:absolute;left:0;top:0;width:${flow.W}px;height:${end - start}px;transform-origin:0 0;transform:scale(${flow.k}) translateY(${-start}px)`;
      const st = doc.createElement('style'); st.textContent = DOC_CSS; inner.appendChild(st);
      // the blocks this page shows, in normal flow after a spacer that stands for everything above
      // them (their layout — margins, widths — is then exactly the measured one)
      const shown = flow.items.filter((it) => it.bottom > start && it.top < end);
      if (shown.length) {
        const sp = doc.createElement('div');
        sp.style.height = `${Math.max(0, shown[0].top - shown[0].mt)}px`;
        inner.appendChild(sp);
        for (const it of shown) inner.appendChild(kids[it.i].cloneNode(true));
      }
      win.appendChild(inner);
      p.appendChild(win);
      return p;
    });
    decoratePages(doc, job, pages, page, 'doc', { ...opt, title });
    let chosen = pages;
    if (job.range === 'custom') chosen = parseRange(job.rangeText, pages.length).pages.map((n) => pages[n - 1]);
    return { sheets: composeSheets(doc, job, chosen, sheet, cells), pages: chosen.length, sheet, page, count: pages.length };
  }

  /** Pictures as data: URLs (the web PDF draws pages through an SVG picture, which loads nothing). */
  async function inlinePictures() {
    const srcs = [...new Set([...markup.matchAll(/<img[^>]*?\ssrc="((?!data:)[^"]+)"/g)].map((m) => m[1]))];
    for (const src of srcs) {
      try {
        const blob = await (await fetch(src)).blob();
        const url = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.onerror = () => r(''); fr.readAsDataURL(blob); });
        if (url) markup = markup.split(`src="${src}"`).join(`src="${url}"`);
      } catch { /* the picture stays out */ }
    }
    flow = null;
  }

  return { kind: 'doc', title, layout, build, inlinePictures, count: () => flow?.breaks.length || 0 };
}
