// The printed user's guide as sheets of paper. The same sheets are the preview and the printout, so what the
// print window shows is what comes out: the text is laid out at the size of the paper, then cut into pages here
// (a heading stays with what follows it; tables and lists continue on the next page, a table with its head row).
// Everything is drawn inside a shadow root: the styles of the app do not reach the paper.

// [width, height] in mm, upright
export const PAPERS = { A4: [210, 297], A3: [297, 420], A5: [148, 210], B5: [182, 257], Letter: [215.9, 279.4], Legal: [215.9, 355.6] };

export const PRINT_DEFAULTS = {
  paper: 'A4', landscape: false, margins: { top: 16, right: 14, bottom: 16, left: 14 }, fontSize: 10.5,
  toc: true, pictures: true, chapterBreak: true, header: true, pageNumbers: true, color: true, duplex: 'off',
};

const MM = 96 / 25.4;   // css px

export function paperSize(opts) {
  const [w, h] = PAPERS[opts.paper] || PAPERS.A4;
  return opts.landscape ? { width: h, height: w } : { width: w, height: h };
}

/** "1-3, 5, 9-" → the page numbers within 1 … total; '' = all; null when it makes no sense. */
export function pageRange(text, total) {
  const s = String(text || '').replace(/\s+/g, '');
  if (!s) return Array.from({ length: total }, (_, i) => i + 1);
  const out = new Set();
  for (const part of s.split(',')) {
    const m = /^(\d*)(-?)(\d*)$/.exec(part);
    if (!part || !m || (!m[1] && !m[3])) return null;
    const from = m[1] ? Number(m[1]) : 1;
    const to = m[2] ? (m[3] ? Number(m[3]) : total) : from;
    if (!from || from > to) return null;
    for (let n = from; n <= Math.min(to, total); n++) out.add(n);
  }
  return out.size ? [...out].sort((a, b) => a - b) : null;
}

export function sheetCss(opts) {
  const { width, height } = paperSize(opts);
  const m = opts.margins;
  return `
  :host { all: initial; display: block; }
  .sheets { display: flex; flex-direction: column; align-items: center; gap: 18px; padding: 18px; width: max-content; min-width: 100%; box-sizing: border-box; }
  .sheet { position: relative; flex: none; box-sizing: border-box; width: ${width}mm; height: calc(${height}mm - 0.5px); padding: ${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm; background: #fff; overflow: hidden;
    font: ${opts.fontSize}pt/1.6 'Segoe UI', 'Noto Sans KR', 'Malgun Gothic', 'Apple SD Gothic Neo', sans-serif; color: #1c2530; box-shadow: 0 2px 14px rgba(0, 0, 0, 0.45); ${opts.color ? '' : 'filter: grayscale(1);'} }
  .sheet.off { opacity: 0.3; }
  .body { height: 100%; overflow: hidden; display: flow-root; overflow-wrap: anywhere; }
  .head, .foot { position: absolute; left: ${m.left}mm; right: ${m.right}mm; font-size: 8pt; line-height: 1.2; color: #66717f; display: flex; justify-content: space-between; gap: 12px; white-space: nowrap; overflow: hidden; }
  .head { top: ${Math.max(3, m.top / 2 - 1.5)}mm; }
  .foot { bottom: ${Math.max(3, m.bottom / 2 - 1.5)}mm; justify-content: center; }
  .body > :first-child { margin-top: 0; }
  h1 { font-size: 1.75em; line-height: 1.3; margin: 1.2em 0 0.6em; border-bottom: 2px solid #1565c0; padding-bottom: 4px; }
  h2 { font-size: 1.3em; line-height: 1.35; border-bottom: 1px solid #ccd; padding-bottom: 2px; margin: 1.2em 0 0.5em; }
  h3 { font-size: 1.1em; margin: 1em 0 0.4em; }
  p { margin: 0.5em 0; } ul, ol { margin: 0.4em 0; padding-left: 1.7em; } li { margin: 0.15em 0; }
  a { color: #1558b0; text-decoration: none; }
  img { display: block; margin: 0.4em auto; box-sizing: border-box; border: 1px solid #ccd; border-radius: 6px; }
  table { border-collapse: collapse; width: 100%; margin: 0.6em 0; } th, td { border: 1px solid #bbc; padding: 3px 7px; text-align: left; vertical-align: top; } th { background: #eef2f8; }
  code, kbd { font-family: Consolas, Menlo, 'DejaVu Sans Mono', monospace; font-size: 0.9em; background: #f0f2f5; padding: 0 4px; border-radius: 3px; }
  pre { margin: 0.6em 0; padding: 8px 10px; background: #f0f2f5; border-radius: 6px; white-space: pre-wrap; line-height: 1.45; } pre code { padding: 0; background: none; }
  blockquote { margin: 0.6em 0; padding: 2px 12px; border-left: 3px solid #1565c0; color: #44505e; }
  p > em:only-child { display: block; color: #667; font-size: 0.9em; text-align: center; }
  .toc { list-style: none; padding: 0; } .toc li { display: flex; align-items: baseline; gap: 6px; margin: 0.5em 0; } .toc i { flex: 1; border-bottom: 1px dotted #99a; }
  @media print { .sheets { display: block; padding: 0; width: auto; min-width: 0; } .sheet { box-shadow: none; break-after: page; } .sheet:last-child { break-after: auto; } }`;
}

const sizes = new Map();   // image address → [width, height]
function measureImage(src) {
  if (sizes.has(src)) return Promise.resolve();
  return new Promise((done) => {
    const im = new Image();
    im.onload = () => { sizes.set(src, [im.naturalWidth, im.naturalHeight]); done(); };
    im.onerror = () => { sizes.set(src, [0, 0]); done(); };
    im.src = src;
  });
}

const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const HEADING = /^H[1-4]$/;
const SPLITS = /^(TABLE|UL|OL)$/;

/**
 * The sheets, as HTML. `chapters`: [{ title, html }]; `title`: of the whole guide; `host`: an element in the
 * page, off the screen, to lay the text out in. `stale()` true: a newer layout started, null is returned.
 */
export async function layoutPages({ host, title, tocTitle, chapters, opts, stale = () => false }) {
  const root = host.shadowRoot || host.attachShadow({ mode: 'open' });
  const { width, height } = paperSize(opts);
  const m = opts.margins;
  const boxW = (width - m.left - m.right) * MM, boxH = (height - m.top - m.bottom) * MM;
  const parsed = chapters.map((c) => {
    const tpl = document.createElement('template');
    tpl.innerHTML = c.html;
    if (!opts.pictures) for (const im of tpl.content.querySelectorAll('img')) { const p = im.closest('p'); im.remove(); if (p && !p.textContent.trim()) p.remove(); }
    return tpl.content;
  });
  await Promise.all(parsed.flatMap((c) => [...c.querySelectorAll('img')].map((im) => measureImage(im.getAttribute('src')))));
  if (stale()) return null;
  for (const c of parsed) {
    for (const im of c.querySelectorAll('img')) {
      const [w, h] = sizes.get(im.getAttribute('src'));
      const k = w && h ? Math.min(1, (boxW - 2) / w, (boxH * 0.8) / h) : 0;
      im.removeAttribute('loading');
      im.style.cssText = `width:${Math.floor(w * k)}px;height:${Math.floor(h * k)}px`;
    }
  }

  root.innerHTML = `<style>${sheetCss(opts)}</style><div class="sheets"></div>`;
  const sheets = root.lastChild;
  const pages = [];
  let body = null;
  const turn = () => {
    const s = document.createElement('div');
    s.className = 'sheet';
    s.innerHTML = '<div class="body"></div>';
    sheets.append(s);
    body = s.firstChild;
    pages.push(body);
  };
  const full = () => body.scrollHeight > body.clientHeight + 1;
  // A list or a table over as many pages as it needs; false when not even its first entry fits here.
  const split = (node) => {
    const table = node.tagName === 'TABLE';
    const items = table ? [...node.querySelectorAll('tbody > tr')] : [...node.children];
    if (items.length < 2) return false;
    const shell = (at) => {
      const s = node.cloneNode(false);
      if (table && node.tHead) s.append(node.tHead.cloneNode(true));
      if (node.tagName === 'OL') s.start = (node.start || 1) + at;
      const into = table ? s.appendChild(document.createElement('tbody')) : s;
      body.append(s);
      return { s, into, n: 0 };
    };
    let part = shell(0);
    for (let i = 0; i < items.length; i++) {
      part.into.append(items[i]);
      part.n++;
      if (!full()) continue;
      if (part.n === 1) {
        if (body.childElementCount === 1) continue;   // one entry taller than a page: nothing to gain by turning
        part.s.remove();
        (table ? node.tBodies[0] : node).prepend(items[0]);   // only the first entry can meet other content here
        return false;
      }
      items[i].remove();
      turn();
      part = shell(i);
      part.into.append(items[i]);
      part.n = 1;
    }
    return true;
  };
  const put = (node) => {
    body.append(node);
    if (!full()) return;
    node.remove();
    if (SPLITS.test(node.tagName) && split(node)) return;
    const along = [];
    while (body.lastElementChild && HEADING.test(body.lastElementChild.tagName)) { along.unshift(body.lastElementChild); body.lastElementChild.remove(); }
    if (body.childElementCount) turn();
    body.append(...along, node);
    if (SPLITS.test(node.tagName) && full()) { node.remove(); if (!split(node)) body.append(node); }
  };

  const starts = [];
  let tocList = null;
  if (opts.toc) {
    turn();
    const h = document.createElement('h1'); h.textContent = title; put(h);
    const h2 = document.createElement('h2'); h2.textContent = tocTitle; put(h2);
    tocList = document.createElement('ul');
    tocList.className = 'toc';
    tocList.innerHTML = chapters.map((c) => `<li><span>${esc(c.title)}</span><i></i><b>000</b></li>`).join('');
    put(tocList);
  }
  for (const c of parsed) {
    if (!body || opts.chapterBreak || (opts.toc && !starts.length)) turn();
    let first = true;
    for (const node of [...c.children]) { put(node); if (first) { starts.push(pages.length); first = false; } }
    if (first) starts.push(pages.length);
  }
  if (tocList) sheets.querySelectorAll('.toc b').forEach((b, i) => { b.textContent = starts[i]; });
  const cut = pages.filter((p) => p.scrollHeight > p.clientHeight + 1).length;
  const out = pages.map((p, i) => `<div class="sheet" data-page="${i + 1}">${opts.header && opts.headerText ? `<div class="head"><span>${esc(opts.headerText)}</span></div>` : ''}<div class="body">${p.innerHTML}</div>${opts.pageNumbers ? `<div class="foot">${i + 1} / ${pages.length}</div>` : ''}</div>`);
  root.innerHTML = '';
  return { pages: out, starts, cut };
}
