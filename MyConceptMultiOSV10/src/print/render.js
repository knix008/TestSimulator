// Printing a page: the page's standalone HTML (domain/markdown.js pageToHtml) is laid out on sheets of
// paper in the print window. Each sheet is a box the size of the paper (mm) with the margins, an optional
// header and footer, and a window onto the page content: the content is drawn once per sheet inside a
// shadow root (its own styles, no clash with the window's) and shifted up to the part that sheet shows.
//
// Where the sheets break is measured first (layoutPages): the content is drawn off screen at the width
// it will have on paper, pictures are waited for (an unloaded picture has no height yet), and breaks go
// between blocks — inside lists and tables between items and rows — never through a line of text unless
// one block is taller than a whole sheet.

/** Paper sizes in millimetres (portrait). */
export const PAPERS = {
  A3: { width: 297, height: 420 }, A4: { width: 210, height: 297 }, A5: { width: 148, height: 210 },
  B4: { width: 250, height: 353 }, B5: { width: 176, height: 250 },
  Letter: { width: 215.9, height: 279.4 }, Legal: { width: 215.9, height: 355.6 }, Tabloid: { width: 279.4, height: 431.8 },
};

/** Margin presets (mm). */
export const MARGINS = { none: 0, narrow: 8, normal: 18, wide: 28 };
export const RANGES = ['all', 'current', 'custom'];
export const MM = 96 / 25.4;

export function defaultPrintOptions(language = 'ko') {
  return {
    printer: '', copies: 1, paper: language === 'ko' ? 'A4' : 'Letter', orientation: 'portrait', margin: 'normal', scale: 100,
    header: true, footer: true, date: true, background: true, cover: true, range: 'all', from: 1, to: 1,
  };
}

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

/** Extra print rules: no centred column or big padding (the sheet has margins), no screen-only effects. */
const PRINT_CSS = `
:host{display:block;background:#fff;color:#37352f}
.doc-body{margin:0;background:#fff}
main,main.full{max-width:none!important;margin:0!important;padding:0!important}
.cover{height:150px!important;max-height:none!important}
.icon{margin-top:0!important}
img,video{max-width:100%}
details>summary{list-style:none}
pre{white-space:pre-wrap;word-break:break-word;overflow:visible!important}
table{page-break-inside:auto}
a{color:inherit}
`;

/** Pulls the styles, body class and body markup out of a standalone HTML document. */
export function splitDocument(html) {
  const parsed = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
  for (const junk of parsed.querySelectorAll('script, noscript, link[rel="stylesheet"]')) junk.remove();
  for (const img of parsed.querySelectorAll('img[loading]')) img.removeAttribute('loading');
  // Closed toggles print open (their content is part of the page).
  for (const details of parsed.querySelectorAll('details')) details.setAttribute('open', '');
  const css = [...parsed.querySelectorAll('style')].map((style) => style.textContent).join('\n');
  for (const style of parsed.querySelectorAll('style')) style.remove();
  return { css: scopeCss(css) + PRINT_CSS, bodyClass: parsed.body.className ?? '', body: parsed.body.innerHTML };
}

function contentHtml(doc, { background = true, cover = true } = {}) {
  const extra = `${background ? '' : '*{background:transparent!important;-webkit-print-color-adjust:economy}'}${cover ? '' : '.cover{display:none!important}'}`;
  return `<style>${doc.css}${extra}</style><div class="doc-body ${doc.bodyClass}">${doc.body}</div>`;
}

/** Waits until every picture inside `root` has loaded (or failed), at most `timeout` ms. */
export function picturesLoaded(root, timeout = 4000) {
  const images = [...root.querySelectorAll('img')].filter((img) => !img.complete);
  if (!images.length) return Promise.resolve();
  return Promise.race([
    Promise.all(images.map((img) => new Promise((resolve) => { img.addEventListener('load', resolve, { once: true }); img.addEventListener('error', resolve, { once: true }); }))),
    new Promise((resolve) => setTimeout(resolve, timeout)),
  ]);
}

const SPLIT_INSIDE = new Set(['UL', 'OL', 'TABLE', 'TBODY', 'THEAD', 'DETAILS', 'BLOCKQUOTE', 'MAIN', 'NAV', 'SECTION', 'ARTICLE']);

/** Blocks between which a sheet may break, with their top and bottom (px from the content's top). */
function atomsOf(container, origin) {
  const atoms = [];
  const visit = (element) => {
    for (const child of element.children) {
      if (child.tagName === 'STYLE') continue;
      const rect = child.getBoundingClientRect();
      if (!rect.height) continue;
      const splittable = SPLIT_INSIDE.has(child.tagName);
      if (splittable && child.children.length > 1) visit(child);
      else atoms.push({ top: rect.top - origin, bottom: rect.bottom - origin });
    }
  };
  visit(container);
  return atoms.sort((a, b) => a.top - b.top);
}

/** Sheet breaks [start, end) in content px for content of `height` with these atoms. */
export function breakPages(atoms, height, pageHeight) {
  const pages = [];
  if (pageHeight <= 10) return [[0, height]];
  let start = 0;
  for (const atom of atoms) {
    if (atom.bottom - start <= pageHeight + 0.5) continue;
    if (atom.top > start + 1) { pages.push([start, atom.top]); start = atom.top; }
    while (atom.bottom - start > pageHeight + 0.5) { pages.push([start, start + pageHeight]); start += pageHeight; }
  }
  if (height - start > 1 || !pages.length) pages.push([start, Math.max(start + 1, height)]);
  return pages;
}

/** Measures where the sheets break. Returns { pages: [[start, end]…], paper, margin, contentWidth, contentHeight, scale, doc }. */
export async function layoutPages(html, options, doc = splitDocument(html)) {
  const paper = paperOf(options);
  const margin = MARGINS[options.margin] ?? MARGINS.normal;
  const scale = Math.max(0.1, (Number(options.scale) || 100) / 100);
  // Header and footer take a strip inside the top and bottom margins (at least 10 mm).
  const top = Math.max(margin, options.header ? 12 : margin);
  const bottom = Math.max(margin, options.footer || options.date ? 12 : margin);
  const contentWidth = ((paper.width - 2 * margin) * MM) / scale;
  const contentHeight = ((paper.height - top - bottom) * MM) / scale;
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${contentWidth}px;visibility:hidden;pointer-events:none;`;
  document.body.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = contentHtml(doc, options);
  await picturesLoaded(shadow);
  await document.fonts?.ready?.catch?.(() => {});
  const body = shadow.querySelector('.doc-body');
  const origin = body.getBoundingClientRect().top;
  const height = Math.ceil(body.getBoundingClientRect().height);
  const pages = breakPages(atomsOf(body, origin), height, contentHeight);
  host.remove();
  return { pages, paper, margin, top, bottom, contentWidth, contentHeight, scale, doc, height };
}

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** One sheet of paper as an element (sizes in mm, so it prints at the real size). */
export function makeSheet(layout, index, options, { title = '', date = '', pageLabel = (n, total) => `${n} / ${total}` } = {}) {
  const [start, end] = layout.pages[index];
  const { paper, margin, top, bottom, scale, contentWidth } = layout;
  const sheet = document.createElement('div');
  sheet.className = 'print-page';
  sheet.style.cssText = `position:relative;width:${paper.width}mm;height:${paper.height - 0.5}mm;background:#fff;color:#37352f;overflow:hidden;box-sizing:border-box;`;
  const strip = 'position:absolute;left:' + margin + 'mm;right:' + margin + 'mm;display:flex;justify-content:space-between;gap:8mm;font:9pt "Segoe UI","Malgun Gothic",sans-serif;color:#787774;white-space:nowrap;overflow:hidden;';
  const head = options.header ? `<div class="sheet-head" style="${strip}top:${Math.max(3, (top - 5) / 2)}mm;"><span style="overflow:hidden;text-overflow:ellipsis">${esc(title)}</span><span>${options.date ? esc(date) : ''}</span></div>` : '';
  const foot = options.footer || (!options.header && options.date) ? `<div class="sheet-foot" style="${strip}bottom:${Math.max(3, (bottom - 5) / 2)}mm;"><span>${!options.header && options.date ? esc(date) : ''}</span><span>${options.footer ? esc(pageLabel(index + 1, layout.pages.length)) : ''}</span></div>` : '';
  sheet.innerHTML = `${head}<div class="sheet-window" style="position:absolute;left:${margin}mm;top:${top}mm;width:${contentWidth * scale}px;height:${(end - start) * scale}px;overflow:hidden;"><div class="sheet-content" style="width:${contentWidth}px;transform-origin:0 0;transform:scale(${scale}) translateY(${-start}px);"></div></div>${foot}`;
  const content = sheet.querySelector('.sheet-content').attachShadow({ mode: 'open' });
  content.innerHTML = contentHtml(layout.doc, options);
  return sheet;
}

/** The sheets to print for a range ('all' | 'current' | 'custom' from–to, 1-based). */
export function pagesInRange(count, options, current = 0) {
  if (options.range === 'current') return [Math.min(Math.max(0, current), count - 1)];
  if (options.range === 'custom') {
    const from = Math.max(1, Math.min(count, Number(options.from) || 1));
    const to = Math.max(from, Math.min(count, Number(options.to) || count));
    return Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i);
  }
  return Array.from({ length: count }, (_, i) => i);
}
