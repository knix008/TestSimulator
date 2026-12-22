// The pages, laid out at the size of the paper. The same sheets are the preview and what is printed, so what the print window shows
// is what comes out. A document is cut into pages here: a heading stays with what follows it, tables and lists go on on the next page,
// a table with its head row. Everything is drawn inside a shadow root: the styles of the window do not reach the paper.
import { fillTokens, pageSize, placePicture, sheetOf } from './layout.js';

const MM = 96 / 25.4;
const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function sheetCss(o) {
  const page = pageSize(o);
  const sheet = sheetOf(o);
  const m = o.margins;
  // The lines of the header and the footer sit in the middle of their margins, off the very edge of the paper.
  const edge = (margin) => Math.max(2.5, margin / 2 - 1.5);
  const [ink, soft] = o.color ? ['#b4571a', '#f6f1ec'] : ['#333', '#f2f2f2'];
  return `
  :host { all: initial; display: block; }
  .sheets { display: flex; flex-direction: column; align-items: center; gap: 18px; padding: 18px; width: max-content; min-width: 100%; box-sizing: border-box; }
  .sheet { position: relative; flex: none; width: ${sheet.width}mm; height: calc(${sheet.height}mm - 0.5px); background: #fff; overflow: hidden; box-shadow: 0 2px 14px rgba(0, 0, 0, .4); contain: strict; }
  .page { position: absolute; box-sizing: border-box; width: ${page.width}mm; height: calc(${page.height}mm - 0.5px); padding: ${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm; background: #fff; overflow: hidden; transform-origin: 0 0;
    font: ${o.fontSize}pt/1.6 "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; color: #1d1d1f; }
  .page.framed { outline: .3mm solid #999; outline-offset: -.3mm; }
  .body { position: relative; height: 100%; overflow: hidden; display: flow-root; overflow-wrap: anywhere; }
  .line { position: absolute; left: ${Math.max(5, m.left)}mm; right: ${Math.max(5, m.right)}mm; display: grid; grid-template-columns: 1fr auto 1fr; gap: 4mm; font-size: ${o.smallSize}pt; line-height: 1.25; color: #555; white-space: nowrap; }
  .line > span { overflow: hidden; text-overflow: ellipsis; } .line > span:last-child { text-align: right; }
  .line.head { top: ${edge(m.top)}mm; } .line.foot { bottom: ${edge(m.bottom)}mm; }
  .body > :first-child { margin-top: 0; }
  h1 { font-size: 1.8em; line-height: 1.3; margin: 1em 0 .5em; } h2 { font-size: 1.35em; line-height: 1.35; margin: 1.3em 0 .45em; padding-bottom: 3px; border-bottom: 1px solid #ccc; color: ${ink}; } h3 { font-size: 1.1em; margin: 1.1em 0 .35em; } h4 { font-size: 1em; margin: 1em 0 .3em; }
  p { margin: .5em 0; } ul, ol { margin: .4em 0; padding-left: 1.7em; } li { margin: .15em 0; } a { color: inherit; text-decoration: none; }
  img { display: block; margin: .5em auto; } .body.doc img { box-sizing: border-box; border: 1px solid #ccc; border-radius: 4px; } ${o.color ? '' : 'img { filter: grayscale(1); }'}
  .picture { position: absolute; margin: 0; }
  table { border-collapse: collapse; width: 100%; margin: .6em 0; font-size: .92em; } th, td { border: 1px solid #bbb; padding: 3px 7px; text-align: left; vertical-align: top; } th { background: ${soft}; }
  code { font-family: Consolas, Menlo, "DejaVu Sans Mono", monospace; font-size: .9em; background: ${soft}; padding: 0 4px; border-radius: 3px; }
  pre { margin: .6em 0; padding: 7px 10px; background: ${soft}; border-radius: 5px; white-space: pre-wrap; line-height: 1.45; } pre code { padding: 0; background: none; }
  .toc { list-style: none; padding: 0; } .toc li { display: flex; align-items: baseline; gap: 6px; margin: .4em 0; } .toc i { flex: 1; border-bottom: 1px dotted #999; }
  @media print { .sheets { display: block; padding: 0; width: auto; min-width: 0; } .sheet { box-shadow: none; break-after: page; break-inside: avoid; } .sheet:last-child { break-after: auto; } }`;
}

/** One page with its header and footer. */
function pageMarkup(o, page, number, pages, values) {
  const line = (which, texts) => {
    const filled = texts.map((x) => fillTokens(x, { ...values, name: page.name, page: number, pages }));
    return filled.some((x) => x.trim()) ? `<div class="line ${which}">${filled.map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : '';
  };
  return `<div class="body${page.doc ? ' doc' : ''}">${page.html}</div>${o.headerOn ? line('head', o.header) : ''}${o.footerOn ? line('foot', o.footer) : ''}`;
}

/** Sheets of paper holding these pages. `sheets`: lists of page numbers. */
export function sheetsMarkup(o, pages, sheets, values) {
  const { scale, cells } = sheetOf(o);
  return sheets.map((numbers, s) => `<div class="sheet" data-sheet="${s + 1}">${numbers.map((n, i) => `<div class="page${o.border ? ' framed' : ''}" data-page="${n}" style="left:${cells[i].x}mm;top:${cells[i].y}mm;transform:scale(${scale})">${pageMarkup(o, pages[n - 1], n, pages.length, values)}</div>`).join('')}</div>`).join('');
}

/** A page for each picture: { url, width, height, name }. */
export function picturePages(o, pictures) {
  const page = pageSize(o);
  const box = { width: page.width - o.margins.left - o.margins.right, height: page.height - o.margins.top - o.margins.bottom };
  return pictures.map((picture) => {
    const at = placePicture(picture, box, o);
    return { name: picture.name, cut: at.cut, html: `<img class="picture" src="${picture.url}" alt="" style="left:${at.x}mm;top:${at.y}mm;width:${at.width}mm;height:${at.height}mm">` };
  });
}

const sizes = new Map();
const measure = (src) => (sizes.has(src) ? null : new Promise((done) => {
  const image = new Image();
  image.onload = () => { sizes.set(src, [image.naturalWidth, image.naturalHeight]); done(); };
  image.onerror = () => { sizes.set(src, [0, 0]); done(); };
  image.src = src;
}));

/** The chapters of a document page: [{ title, nodes }], the first what stands before the first chapter. */
export function chaptersOf(html, base) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const root = page.querySelector('.doc-page') ?? page.body;
  for (const image of root.querySelectorAll('img')) { image.removeAttribute('loading'); image.src = new URL(image.getAttribute('src'), base).href; }
  root.querySelectorAll('script').forEach((x) => x.remove());
  const chapters = [{ title: '', nodes: [] }];
  for (const node of root.children) {
    if (node.tagName === 'H2') chapters.push({ title: node.textContent, nodes: [] });
    chapters.at(-1).nodes.push(node);
  }
  return { title: root.querySelector('h1')?.textContent ?? page.title, chapters: chapters.filter((c) => c.nodes.length) };
}

const HEADING = /^H[1-4]$/;
const SPLITS = /^(TABLE|UL|OL|PRE)$/;

/** The pages of a document: { pages, cut }, `cut` pages with something too tall for the paper; null when `stale()` says that newer ones are being made. */
export async function documentPages(host, o, { chapters, tocTitle, name, stale = () => false }) {
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const size = pageSize(o);
  const [boxW, boxH] = [(size.width - o.margins.left - o.margins.right) * MM, (size.height - o.margins.top - o.margins.bottom) * MM];
  const parts = chapters.map((c) => ({ title: c.title, nodes: c.nodes.map((n) => document.importNode(n, true)) }));
  const each = (part, what) => part.nodes.flatMap((n) => (n.matches(what) ? [n] : [...n.querySelectorAll(what)]));
  if (o.pictures) {
    await Promise.all(parts.flatMap((p) => each(p, 'img').map((im) => measure(im.src))));
    if (stale()) return null;
    for (const image of parts.flatMap((p) => each(p, 'img'))) {
      const [w, h] = sizes.get(image.src);
      const k = w && h ? Math.min(1, (boxW - 2) / w, (boxH * 0.75) / h) : 0;
      image.style.cssText = `width:${Math.floor(w * k)}px;height:${Math.floor(h * k)}px`;
    }
  } else {
    for (const part of parts) {
      for (const image of each(part, 'img')) { const p = image.closest('p'); image.remove(); if (p && !p.textContent.trim()) { p.remove(); part.nodes = part.nodes.filter((n) => n !== p); } }
      part.nodes = part.nodes.filter((n) => n.tagName !== 'IMG');
    }
  }
  root.innerHTML = `<style>${sheetCss({ ...o, perSheet: 1 })}</style><div class="sheets"></div>`;
  const sheets = root.lastChild;
  const pages = [];
  let body = null;
  const turn = () => {
    const sheet = document.createElement('div');
    sheet.className = 'sheet';
    sheet.style.width = `${size.width}mm`;
    sheet.innerHTML = '<div class="page"><div class="body doc"></div></div>';
    sheets.append(sheet);
    body = sheet.querySelector('.body');
    pages.push(body);
  };
  const full = () => body.scrollHeight > body.clientHeight + 1;
  /** A list, a table or a listing over as many pages as it needs; false when not even its first entry fits here. */
  const split = (node) => {
    const table = node.tagName === 'TABLE';
    const code = node.tagName === 'PRE';
    const items = table ? [...node.querySelectorAll('tbody > tr')] : code ? node.textContent.split('\n').map((x) => document.createTextNode(`${x}\n`)) : [...node.children];
    if (items.length < 2) return false;
    const shell = (at) => {
      const outer = node.cloneNode(false);
      let into = outer;
      if (table) { if (node.tHead) outer.append(node.tHead.cloneNode(true)); into = outer.appendChild(document.createElement('tbody')); }
      if (code) into = outer.appendChild(document.createElement('code'));
      if (node.tagName === 'OL') outer.start = (node.start || 1) + at;
      body.append(outer);
      return { outer, into, n: 0 };
    };
    const alone = body.childElementCount === 0;
    let part = shell(0);
    for (let i = 0; i < items.length; i++) {
      part.into.append(items[i]);
      part.n++;
      if (!full()) continue;
      if (part.n === 1) {
        // One entry taller than the page: turning gains nothing.
        if (i > 0 || alone) continue;
        part.outer.remove();
        if (table) node.tBodies[0].prepend(items[0]); else if (!code) node.prepend(items[0]);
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
    body.append(...along);
    body.append(node);
    if (SPLITS.test(node.tagName) && full()) { node.remove(); if (!split(node)) body.append(node); }
  };
  const starts = new Map();
  const named = parts.filter((p) => p.title);
  const toc = o.toc && named.length > 1;
  const showToc = () => {
    turn();
    const heading = document.createElement('h2');
    heading.textContent = tocTitle;
    put(heading);
    const list = document.createElement('ul');
    list.className = 'toc';
    list.innerHTML = named.map((p, i) => `<li data-toc="${i}"><span>${esc(p.title)}</span><i></i><b>000</b></li>`).join('');
    put(list);
  };
  if (toc) showToc();
  let fresh = true;
  for (const part of parts) {
    if (!body || fresh || (o.chapterBreak && part.title)) turn();
    fresh = false;
    part.nodes.forEach((node, i) => { put(node); if (!i) starts.set(part, part.nodes[0]); });
  }
  // A heading may have moved on with what follows it: where the chapters start is read at the end.
  const pageOf = (node) => pages.findIndex((p) => p.contains(node)) + 1;
  root.querySelectorAll('[data-toc]').forEach((li) => { li.lastElementChild.textContent = pageOf(starts.get(named[Number(li.dataset.toc)])); });
  const cut = pages.map((p, i) => (p.scrollHeight > p.clientHeight + 1 ? i + 1 : 0)).filter(Boolean);
  const out = pages.map((p) => ({ name, doc: true, html: p.innerHTML }));
  root.innerHTML = '';
  return { pages: out, cut };
}
