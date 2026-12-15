// Lays a help document (the user's guide, the tutorial document) out in sheets of paper, the same way in
// the print window's preview (a frame in popup-print.js) and in the render window that prints them
// (render.js): each sheet is one printed page, with its margins, header and footer inside it.
//
// The document is laid out once in a column as wide as the page's text; the page ends are chosen between
// lines and blocks (printwin.js chooseBreaks) and every sheet shows its slice of a copy of that column.
// Styles go in constructed sheets and the CSSOM: the desktop app's content security policy ignores a
// <style> element or a style attribute added by script.
import { chooseBreaks, headerFooter, pageCss, sheetOf } from './printwin.js';

const MM = 96 / 25.4;

/**
 * The document's page as the print window takes it: no scripts, no top bar or chapter list, pictures
 * loaded at once (a lazy picture outside the view never loads, and the layout would wait for it), and a
 * <base> so its pictures and links resolve wherever the HTML goes.
 */
export function printableHtml(html, url) {
  const doc = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
  doc.querySelectorAll('script, noscript, header.topbar, .topbar, nav.toc, base').forEach((el) => el.remove());
  doc.querySelectorAll('img[loading]').forEach((img) => img.removeAttribute('loading'));
  const base = doc.createElement('base');
  base.setAttribute('href', url);
  doc.head.prepend(base);
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

/**
 * An empty frame (about:blank) is in quirks mode, where tables lay out differently from the render window's
 * page: the frame gets a standards-mode document first. Call it before adding listeners to the frame's window.
 */
export function standardsFrame(frame) {
  const doc = frame.contentDocument;
  if (doc && doc.compatMode !== 'CSS1Compat') {
    doc.open();
    doc.write('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
    doc.close();
  }
  return frame.contentDocument;
}

/** Puts the document into `doc` (an empty frame, or the render window's own page): its styles, its body. */
export function mountDoc(doc, html) {
  const win = doc.defaultView;
  const src = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
  const base = src.querySelector('base[href]')?.getAttribute('href') || doc.baseURI;
  const abs = (value) => { try { return new URL(value, base).href; } catch { return value; } };
  src.querySelectorAll('script, noscript, base, header.topbar, .topbar, nav.toc').forEach((el) => el.remove());
  for (const el of src.querySelectorAll('[src]')) el.setAttribute('src', abs(el.getAttribute('src')));
  for (const el of src.querySelectorAll('a[href]')) {
    const href = el.getAttribute('href');
    if (!href.startsWith('#')) el.setAttribute('href', abs(href));
  }
  src.querySelectorAll('img[loading]').forEach((img) => img.removeAttribute('loading'));
  // Inline style attributes come across as CSSOM values (the policy would drop the attributes).
  for (const el of src.querySelectorAll('[style]')) {
    el.setAttribute('data-pv-style', el.getAttribute('style'));
    el.removeAttribute('style');
  }
  const cssText = [...src.querySelectorAll('style')].map((s) => s.textContent).join('\n');
  const links = [...src.querySelectorAll('link[rel~="stylesheet"][href]')].map((l) => abs(l.getAttribute('href')));
  // The page that receives it keeps nothing of its own look (the app's styles and theme colours).
  doc.querySelectorAll('link[rel~="stylesheet"], style').forEach((el) => el.remove());
  doc.documentElement.removeAttribute('style');
  doc.documentElement.className = '';
  doc.documentElement.lang = src.documentElement.lang || 'ko';
  const sheet = new win.CSSStyleSheet();
  try { sheet.replaceSync(cssText); } catch { /* a page without valid styles still prints */ }
  doc.__pvDocSheet = sheet;
  doc.adoptedStyleSheets = [sheet];
  for (const href of links) {
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    doc.head.append(link);
  }
  doc.title = src.title;
  const content = doc.createElement('div');
  content.className = 'pv-flow';
  content.append(...[...src.body.childNodes].map((node) => doc.importNode(node, true)));
  for (const el of content.querySelectorAll('[data-pv-style]')) {
    el.style.cssText = el.dataset.pvStyle;
    el.removeAttribute('data-pv-style');
  }
  doc.body.removeAttribute('style');
  doc.body.className = src.body.className;
  doc.body.replaceChildren();
  // The document itself stays out of the page: every layout copies it.
  doc.__pvSource = content;
  return content;
}

/** Waits for the pictures in `root` (each at most `timeout` ms) and the fonts. */
async function loaded(root, timeout = 8000) {
  const images = [...root.querySelectorAll('img')].filter((img) => !img.complete);
  await Promise.all(images.map((img) => new Promise((resolve) => {
    const done = () => resolve();
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
    setTimeout(done, timeout);
  })));
  await root.ownerDocument.fonts?.ready?.catch?.(() => {});
}

/** The look of the sheets: the document on white paper in its light colours, the preview's grey desk. */
function layoutCss(p, capacity, preview) {
  return `html:root {
  color-scheme: light; --bg: #ffffff; --surface: #ffffff; --text: #1d2330; --muted: #5d6677; --border: #dde2ea;
  --accent: #2f6fde; --accent-soft: #e8f0fe; --code-bg: #f1f3f7; --row-alt: #f8fafc; --shadow: none;
}
html, body { margin: 0 !important; padding: 0 !important; }
body { background: ${preview ? '#d9dce2' : '#ffffff'} !important; }
.layout { display: block !important; max-width: none !important; margin: 0 !important; padding: 0 !important; gap: 0 !important; }
main { border: 0 !important; border-radius: 0 !important; box-shadow: none !important; padding: 0 !important; margin: 0 !important; background: transparent !important; max-width: none !important; }
h1, h2, h3, h4 { scroll-margin-top: 0 !important; }
.pv-flow { display: flow-root; background: #ffffff; color: var(--text); transform-origin: 0 0; }
.pv-flow img { max-height: ${Math.floor(capacity * 0.96)}px; width: auto; max-width: 100%; object-fit: contain; }
.pv-flow pre { overflow: visible !important; white-space: pre-wrap; }
.pv-flow .table-wrap { overflow: visible !important; }
.pv-flow a.anchor { display: none !important; }
.pv-measure { position: absolute; left: 0; top: 0; visibility: hidden; pointer-events: none; }
.pv-pages { display: flex; flex-direction: column; align-items: center; gap: ${preview ? 20 : 0}px; padding: ${preview ? '24px 0 40px' : '0'}; }
.pv-sheet { position: relative; flex: none; overflow: hidden; background: #ffffff; box-sizing: border-box; break-inside: avoid; ${preview ? 'box-shadow: 0 1px 2px rgba(0,0,0,.18), 0 10px 26px -8px rgba(0,0,0,.35); transition: opacity .15s;' : 'break-after: page;'} }
.pv-sheet:last-child { break-after: auto; }
.pv-sheet.out-of-range { opacity: .28; }
.pv-area { position: absolute; overflow: hidden; }
.pv-head, .pv-foot { position: absolute; display: flex; align-items: center; justify-content: ${p.hfAlign === 'left' ? 'flex-start' : p.hfAlign === 'right' ? 'flex-end' : 'center'};
  font: 9pt/1.2 system-ui, "Segoe UI", "Malgun Gothic", sans-serif; color: #666666; white-space: nowrap; overflow: hidden; }
${pageCss(p)}
@media print {
  body { background: #ffffff !important; }
  .pv-pages { display: block; gap: 0; padding: 0; }
  .pv-sheet { box-shadow: none; opacity: 1 !important; break-after: page; }
  .pv-sheet:last-child { break-after: auto; }
}`;
}

/**
 * Lays the mounted document (mountDoc) out in sheets for the page setup `p`; `meta`: { title, date } for the
 * header. `preview`: the print window's look (grey desk, shadows) — the render window prints plain sheets.
 * Returns the number of pages.
 */
export async function layoutPages(doc, p, meta = {}, { preview = false } = {}) {
  const win = doc.defaultView;
  const source = doc.__pvSource;
  if (!source) return 0;
  const [w, h] = sheetOf(p);
  const scale = p.scale / 100;
  const textWidth = Math.max(40, (w - p.marginLeft - p.marginRight) * MM);
  const textHeight = Math.max(40, (h - p.marginTop - p.marginBottom) * MM);
  const flowWidth = textWidth / scale;
  const capacity = textHeight / scale;
  const layout = (doc.__pvLayoutSheet ??= new win.CSSStyleSheet());
  layout.replaceSync(layoutCss(p, capacity, preview));
  doc.adoptedStyleSheets = [doc.__pvDocSheet, layout].filter(Boolean);
  doc.querySelectorAll('.pv-pages, .pv-measure').forEach((el) => el.remove());
  // Measured unzoomed (the preview zooms the page to fit its frame: fitPreview sets it again).
  doc.documentElement.style.zoom = '';

  // One column as wide as the text, to measure.
  const measure = doc.createElement('div');
  measure.className = 'pv-measure';
  const flow = source.cloneNode(true);
  flow.style.width = `${flowWidth}px`;
  measure.append(flow);
  doc.body.append(measure);
  await loaded(flow);
  await new Promise((resolve) => win.requestAnimationFrame(() => resolve()));

  const top0 = flow.getBoundingClientRect().top;
  const total = flow.getBoundingClientRect().height;
  const candidates = [];
  const atoms = [];
  const keepWhole = /^(IMG|SVG|VIDEO|CANVAS|TR|FIGURE|svg)$/;
  for (const el of flow.querySelectorAll('*')) {
    const cs = win.getComputedStyle(el);
    if (cs.display === 'none' || cs.display === 'contents') continue;
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
    const r = el.getBoundingClientRect();
    if (r.height <= 0) continue;
    const top = r.top - top0;
    const bottom = r.bottom - top0;
    const inline = cs.display === 'inline';
    if (!inline) candidates.push(top, bottom);
    if (keepWhole.test(el.tagName) || (cs.display.startsWith('inline-') && el.tagName !== 'SPAN')) atoms.push([top, bottom]);
    // A heading stays with the start of what follows it.
    if (/^H[1-6]$/.test(el.tagName)) atoms.push([top, bottom + 56]);
  }
  // Lines of text: a page ends between two lines, never through one.
  const walker = doc.createTreeWalker(flow, win.NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.data.trim()) continue;
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      if (r.height <= 0) continue;
      atoms.push([r.top - top0, r.bottom - top0]);
      candidates.push(r.top - top0);
    }
  }
  const ends = chooseBreaks(total, capacity, candidates, atoms);

  // The sheets: each shows its slice of a copy of the column.
  const pages = doc.createElement('div');
  pages.className = 'pv-pages';
  const px = (mm) => `${mm * MM}px`;
  ends.forEach((end, i) => {
    const start = i ? ends[i - 1] : 0;
    const sheet = doc.createElement('div');
    sheet.className = 'pv-sheet';
    sheet.style.width = px(w);
    // Printed, a sheet a hair shorter than the paper: rounding would otherwise spill a blank page after it.
    sheet.style.height = preview ? px(h) : `${h * MM - 2}px`;
    const area = doc.createElement('div');
    area.className = 'pv-area';
    area.style.left = px(p.marginLeft);
    area.style.top = px(p.marginTop);
    area.style.width = `${textWidth}px`;
    area.style.height = `${Math.min(textHeight, (end - start) * scale + 0.5)}px`;
    const copy = flow.cloneNode(true);
    copy.style.width = `${flowWidth}px`;
    copy.style.transform = `translateY(${-start * scale}px) scale(${scale})`;
    area.append(copy);
    sheet.append(area);
    const { head, foot } = headerFooter(p, meta, i + 1, ends.length);
    for (const [cls, text, y, band] of [['pv-head', head, 0, p.marginTop], ['pv-foot', foot, h - p.marginBottom, p.marginBottom]]) {
      if (!text || band < 4) continue;
      const box = doc.createElement('div');
      box.className = cls;
      box.textContent = text;
      Object.assign(box.style, { left: px(p.marginLeft), right: px(p.marginRight), top: px(y), height: px(band) });
      sheet.append(box);
    }
    pages.append(sheet);
  });
  measure.remove();
  doc.body.append(pages);
  await loaded(pages);
  return ends.length;
}

/** Fits the sheets to the frame's width and greys out the pages that will not print. */
export function fitPreview(frame, p, pages) {
  const doc = frame.contentDocument;
  if (!doc?.documentElement) return;
  const [w] = sheetOf(p);
  const scale = Math.max(0.2, Math.min(1.2, (frame.clientWidth - 56) / (w * MM)));
  doc.documentElement.style.zoom = String(scale);
  const keep = new Set(pages ?? []);
  doc.querySelectorAll('.pv-sheet').forEach((sheet, i) => sheet.classList.toggle('out-of-range', pages != null && !keep.has(i + 1)));
}

/** Scrolls the preview to page n (1-based). */
export function showPage(frame, n) {
  frame.contentDocument?.querySelectorAll('.pv-sheet')[n - 1]?.scrollIntoView({ block: 'start' });
}

/** The page at the top of the preview (1-based). */
export function pageAtTop(frame) {
  const doc = frame.contentDocument;
  if (!doc) return 1;
  const sheets = [...doc.querySelectorAll('.pv-sheet')];
  const zoom = Number(doc.documentElement.style.zoom) || 1;
  const top = (doc.scrollingElement?.scrollTop ?? 0) / zoom + 40;
  let current = 1;
  sheets.forEach((sheet, i) => { if (sheet.offsetTop <= top) current = i + 1; });
  return current;
}
