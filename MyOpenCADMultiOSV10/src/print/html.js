// Printing a document (the user's guide, the tutorial): the page's HTML laid out on sheets of paper in
// the print window. Each sheet is a box the size of the paper (mm) with the margins, an optional header
// (title, date) and footer (sheet number), and a window onto the document: the document is drawn once per
// sheet inside a shadow root (its own styles, no clash with the window's) and shifted up to the part that
// sheet shows.
//
// Where the sheets break is measured first (layoutHtmlPages): the content is drawn off screen at the width
// it will have on paper, pictures are waited for (an unloaded picture has no height yet), and breaks go
// between blocks — inside lists and tables between items and rows — never through a line of text unless
// one block is taller than a whole sheet. Browser-only (DOM); the picture printing stays in render.js.
import { defaultPrintOptions, MARGINS, PAPERS } from './render.js';

export const MM = 96 / 25.4;

/** Paper size (mm) for the options, turned for landscape. */
export function paperOf(options) {
  const base = PAPERS[options.paper] ?? PAPERS.A4;
  return options.orientation === 'landscape' ? { width: base.height, height: base.width } : { ...base };
}

/** The page's styles, scoped for a shadow root (":root" and "body" become the sheet's own box). */
export function scopeCss(css) {
  return String(css ?? '')
    .replace(/:root\b/g, ':host')
    .replace(/(^|[\s,}>])body(?=[\s.{,:#[])/g, '$1.doc-body');
}

/** Print rules: always light colours on white, one column (no table of contents), no screen-only effects. */
const PRINT_CSS = `
:host{display:block;color-scheme:light;background:#fff;
  --bg:#ffffff;--surface:#ffffff;--text:#1d2330;--muted:#5d6677;--border:#dde2ea;--accent:#2f6fde;--accent-soft:#e8f0fe;
  --code-bg:#f1f3f7;--row-alt:#f8fafc;--shadow:none}
.doc-body{margin:0!important;background:#fff!important;color:#1d2330}
.layout{display:block!important;max-width:none!important;margin:0!important;padding:0!important}
main{border:0!important;box-shadow:none!important;padding:0!important;border-radius:0!important;max-width:none!important;margin:0!important}
.topbar,nav.toc,footer,.anchor{display:none!important}
img,video{max-width:100%;box-shadow:none!important}
pre{white-space:pre-wrap;word-break:break-word;overflow:visible!important}
.table-wrap{overflow:visible!important}
a{color:inherit}
`;

/**
 * Pulls the styles, body class and body markup out of a standalone HTML document. A picture marked
 * "lazy" never loads inside the print window's hidden sheets, so every picture loads at once; scripts go.
 */
export function splitDocument(html) {
  const parsed = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
  for (const junk of parsed.querySelectorAll('script, noscript, link[rel="stylesheet"], .topbar, nav.toc')) junk.remove();
  for (const img of parsed.querySelectorAll('img[loading]')) img.removeAttribute('loading');
  for (const details of parsed.querySelectorAll('details')) details.setAttribute('open', '');
  // Relative links and pictures resolve against the document's own address (its <base>).
  const base = parsed.querySelector('base[href]')?.getAttribute('href');
  if (base) {
    for (const el of parsed.querySelectorAll('[src]')) { try { el.setAttribute('src', new URL(el.getAttribute('src'), base).href); } catch { /* as is */ } }
  }
  const css = [...parsed.querySelectorAll('style')].map((style) => style.textContent).join('\n');
  for (const style of parsed.querySelectorAll('style')) style.remove();
  return { css: scopeCss(css) + PRINT_CSS, bodyClass: parsed.body.className ?? '', body: parsed.body.innerHTML };
}

function contentHtml(doc) {
  return `<style>${doc.css}</style><div class="doc-body ${doc.bodyClass}">${doc.body}</div>`;
}

/** Waits until every picture inside `root` has loaded (or failed), at most `timeout` ms. */
export function picturesLoaded(root, timeout = 6000) {
  const images = [...root.querySelectorAll('img')].filter((img) => !img.complete);
  if (!images.length) return Promise.resolve();
  return Promise.race([
    Promise.all(images.map((img) => new Promise((resolve) => { img.addEventListener('load', resolve, { once: true }); img.addEventListener('error', resolve, { once: true }); }))),
    new Promise((resolve) => setTimeout(resolve, timeout)),
  ]);
}

const SPLIT_INSIDE = new Set(['UL', 'OL', 'TABLE', 'TBODY', 'THEAD', 'DETAILS', 'BLOCKQUOTE', 'MAIN', 'NAV', 'SECTION', 'ARTICLE', 'DIV']);

/** Blocks between which a sheet may break, with their top and bottom (px from the content's top). */
function atomsOf(container, origin) {
  const atoms = [];
  const visit = (element) => {
    for (const child of element.children) {
      if (child.tagName === 'STYLE') continue;
      const rect = child.getBoundingClientRect();
      if (!rect.height) continue;
      // Wrappers are looked into even with one child (the guide's .layout holds only <main>).
      if (SPLIT_INSIDE.has(child.tagName) && child.children.length) visit(child);
      else atoms.push({ top: rect.top - origin, bottom: rect.bottom - origin, heading: /^H[1-6]$/.test(child.tagName) });
    }
  };
  visit(container);
  return atoms.sort((a, b) => a.top - b.top);
}

/** Sheet breaks [start, end) in content px for content of `height` with these atoms (a heading stays with what follows it). */
export function breakPages(atoms, height, pageHeight) {
  const pages = [];
  if (pageHeight <= 10) return [[0, height]];
  let start = 0;
  atoms.forEach((atom, i) => {
    if (atom.bottom - start <= pageHeight + 0.5) return;
    const before = atoms[i - 1];
    const at = before?.heading && before.top > start + 1 ? before.top : atom.top;
    if (at > start + 1) { pages.push([start, at]); start = at; }
    while (atom.bottom - start > pageHeight + 0.5) { pages.push([start, start + pageHeight]); start += pageHeight; }
  });
  if (height - start > 1 || !pages.length) pages.push([start, Math.max(start + 1, height)]);
  return pages;
}

/** Measures where the sheets break: { pages: [[start, end]…], count, paper, margin, top, bottom, contentWidth, contentHeight, scale, doc }. */
export async function layoutHtmlPages(doc, options) {
  const o = { ...defaultPrintOptions(), ...options };
  const paper = paperOf(o);
  const margin = MARGINS[o.margin] ?? MARGINS.normal;
  const scale = Math.max(0.1, (Number(o.scale) || 100) / 100);
  // Header and footer: an 8 mm strip just inside the top and bottom margins (at least 3 mm from the edge).
  const top = o.header ? Math.max(3, margin) + 8 : margin;
  const bottom = o.footer ? Math.max(3, margin) + 8 : margin;
  const contentWidth = ((paper.width - 2 * margin) * MM) / scale;
  const contentHeight = ((paper.height - top - bottom) * MM) / scale;
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${contentWidth}px;visibility:hidden;pointer-events:none;`;
  document.body.append(host);
  try {
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = contentHtml(doc);
    await picturesLoaded(shadow);
    await document.fonts?.ready?.catch?.(() => {});
    const body = shadow.querySelector('.doc-body');
    const origin = body.getBoundingClientRect().top;
    const height = Math.ceil(body.getBoundingClientRect().height);
    const pages = height > 1 ? breakPages(atomsOf(body, origin), height, contentHeight) : [];
    return { pages, count: pages.length, paper, margin, top, bottom, contentWidth, contentHeight, scale, doc, height };
  } finally {
    host.remove();
  }
}

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const FONT = "'Segoe UI','Malgun Gothic','Apple SD Gothic Neo','Noto Sans KR',system-ui,sans-serif";

/** One sheet of paper as an element (sizes in mm, so it prints at the real size). */
export function makeHtmlSheet(layout, index, options, { title = '', date = '', pageLabel = (n, total) => `${n} / ${total}` } = {}) {
  const [start, end] = layout.pages[index];
  const { paper, margin, top, bottom, scale, contentWidth } = layout;
  const sheet = document.createElement('div');
  sheet.className = 'print-page print-page-html';
  sheet.style.cssText = `position:relative;width:${paper.width}mm;height:${paper.height - 0.5}mm;background:#fff;color:#1d2330;overflow:hidden;box-sizing:border-box;`;
  const strip = `position:absolute;left:${margin}mm;right:${margin}mm;display:flex;justify-content:space-between;gap:8mm;font:9pt ${FONT};white-space:nowrap;overflow:hidden;`;
  const head = options.header ? `<div class="sheet-head" style="${strip}top:${Math.max(3, margin)}mm;padding-bottom:1mm;border-bottom:0.3mm solid #bbb;color:#111;"><b style="overflow:hidden;text-overflow:ellipsis">${esc(options.headerText || title)}</b><span style="color:#555">${esc(date)}</span></div>` : '';
  const foot = options.footer ? `<div class="sheet-foot" style="${strip}bottom:${Math.max(3, margin)}mm;padding-top:1mm;border-top:0.3mm solid #ddd;color:#777;"><span>${esc(options.footerText || 'MyOpenCAD')}</span><span>${esc(pageLabel(index + 1, layout.pages.length))}</span></div>` : '';
  sheet.innerHTML = `${head}<div class="sheet-window" style="position:absolute;left:${margin}mm;top:${top}mm;width:${contentWidth * scale}px;height:${(end - start) * scale}px;overflow:hidden;"><div class="sheet-content" style="width:${contentWidth}px;transform-origin:0 0;transform:scale(${scale}) translateY(${-start}px);"></div></div>${foot}`;
  sheet.querySelector('.sheet-content').attachShadow({ mode: 'open' }).innerHTML = contentHtml(layout.doc);
  return sheet;
}
