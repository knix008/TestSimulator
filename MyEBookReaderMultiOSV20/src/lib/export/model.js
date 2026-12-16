// An open book, read into one shape every writer understands:
//
//   { meta, language, chapters, toc, resources, cover, fixed }
//
// A chapter is { title, root, section, ids }: `root` is a DOM element with the
// chapter's clean markup, where a picture's src is "ebkres:<n>" (an index into
// `resources`) and an internal link carries data-section / data-anchor — the
// book's own numbering, which target() turns into a chapter that exists.
import { parseDocument, escapeHtml } from '../ebook/html.js';
import { imageSizeOf } from '../ebook/document.js';
import { getOutline, destToPage, getPageImageRegions, renderPage } from '../pdf.js';
import { sourceKind } from './targets.js';
import { pageParagraphs } from './page-text.js';
import { canvasBytes, pictureMime } from './pictures.js';
import { base64ToBytes } from '../pdf-write.js';

const RES = 'ebkres:';
const CHUNK_PAGES = 20;

export function resourceIndex(src) {
  return String(src || '').startsWith(RES) ? Number(String(src).slice(RES.length)) : -1;
}

export function checkCancelled(signal) {
  if (!signal?.aborted) return;
  const err = new Error('Cancelled');
  err.name = 'AbortError';
  throw err;
}

export const breathe = () => new Promise((resolve) => { setTimeout(resolve, 0); });

export function noTextError() {
  const err = new Error('This book has no text: its pages are pictures only.');
  err.code = 'NO_TEXT';
  return err;
}

function bodyOf(html) {
  const { body } = parseDocument(`<!DOCTYPE html><html><body>${html}</body></html>`);
  // A KF8 chapter can bring its <head> along: never shown, so not exported.
  for (const el of body.querySelectorAll('title, style, script')) el.remove();
  return body;
}

/** The language of a text with no label of its own, from its script. */
export function guessLanguage(text) {
  const s = String(text || '').slice(0, 20000);
  const n = (re) => (s.match(re) || []).length;
  const letters = n(/\p{L}/gu) || 1;
  if (n(/[가-힣]/g) > letters * 0.2) return 'ko';
  if (n(/[぀-ヿ]/g) > letters * 0.1) return 'ja';
  if (n(/[一-鿿]/g) > letters * 0.3) return 'zh';
  if (n(/[Ѐ-ӿ]/g) > letters * 0.3) return 'ru';
  return 'en';
}

/** The size (pixels on the long side) pages are drawn at. */
export function pageScale(view, quality) {
  return (quality === 'high' ? 2400 : 1600) / Math.max(view.width, view.height, 1);
}

async function drawPage(page, scale) {
  const canvas = document.createElement('canvas');
  const { task, viewport } = await renderPage({ page, canvas, scale, rotation: 0, dpr: 1 });
  await task.promise;
  return { canvas, viewport };
}

/** One page as a picture: the book's own file when it is one, drawn otherwise. */
export async function pagePicture(page, quality) {
  const own = page.originalPicture?.();
  if (own && /^image\/(jpeg|png|gif|webp)$/.test(pictureMime(own.bytes, own.mime))) return own;
  const { canvas } = await drawPage(page, pageScale(page.getViewport({ scale: 1, rotation: page.rotate || 0 }), quality));
  const bytes = await canvasBytes(canvas, 'image/jpeg', quality === 'high' ? 0.9 : 0.82);
  canvas.width = 0;
  return { bytes, mime: 'image/jpeg' };
}

// ── Books the reader lays out itself ──

// The reader's own FB2 converter marks titles with a class; every other
// format knows a title by its heading tag.
function headTitles(root) {
  for (const el of [...root.querySelectorAll('div.fb2-title')]) {
    const h = root.ownerDocument.createElement('h2');
    if (el.id) h.id = el.id;
    [...el.children].forEach((p, i) => {
      if (i) h.append(root.ownerDocument.createElement('br'));
      h.append(...p.childNodes);
    });
    if (!h.childNodes.length) h.append(...el.childNodes);
    el.replaceWith(h);
  }
}

async function flowModel(doc, { onProgress, signal }) {
  const { book } = doc;
  const { source } = book;
  const resources = [];
  const byPath = new Map();
  const addResource = (path) => {
    if (byPath.has(path)) return byPath.get(path);
    let res = null;
    try { res = source.resource(path); } catch { res = null; }
    const id = res?.bytes?.length ? resources.push(res) - 1 : -1;
    byPath.set(path, id);
    return id;
  };

  const chapters = [];
  for (let s = 0; s < book.sectionCount; s += 1) {
    checkCancelled(signal);
    if (s % 8 === 0) {
      onProgress?.({ done: s, total: book.sectionCount, unit: 'count' });
      // eslint-disable-next-line no-await-in-loop
      await breathe();
    }
    let loaded;
    try {
      loaded = source.loadSection(s, {
        resolveSrc: (path) => {
          const id = addResource(path);
          return id < 0 ? '' : `${RES}${id}`;
        },
      });
    } catch { continue; }                 // a missing chapter file: the reader skips it too
    const root = bodyOf(loaded.html || '');
    for (const img of [...root.querySelectorAll('img, image')]) {
      let src = img.getAttribute('src') || '';
      const data = /^data:(image\/[\w.+-]+);base64,(.+)$/is.exec(src);
      if (data) {
        try { src = `${RES}${resources.push({ bytes: base64ToBytes(data[2].replace(/\s+/g, '')), mime: data[1] }) - 1}`; } catch { src = ''; }
        img.setAttribute('src', src);
      }
      // A picture the file only points at (a web address, a missing file).
      if (resourceIndex(src) < 0) img.remove();
    }
    headTitles(root);
    if (!root.textContent.trim() && !root.querySelector('img')) continue;
    chapters.push({ section: s, root, title: root.querySelector('h1,h2,h3,h4')?.textContent.replace(/\s+/g, ' ').trim().slice(0, 160) || '' });
  }

  const walk = (entries) => (entries || []).map((e) => ({
    title: String(e.label || '').replace(/\s+/g, ' ').trim(),
    section: Number.isFinite(e.section) ? e.section : null,
    anchor: e.anchor || '',
    children: walk(e.children),
  }));
  let cover = -1;
  if (source.coverPath) cover = addResource(source.coverPath);
  return { chapters, toc: walk(book.toc), resources, cover, fixed: false, meta: { ...book.meta } };
}

// ── Books with fixed pages ──

const blockHtml = (p) => `<${p.heading ? 'h2' : 'p'}>${escapeHtml(p.text)}</${p.heading ? 'h2' : 'p'}>`;

/** The page's embedded pictures, cut from a drawing of the page as it looks. */
async function embeddedPictures(page, viewport) {
  if (page.isEbook) return [];
  const regions = (await getPageImageRegions(page, viewport, { minSize: 40 }))
    .filter((r) => !r.vector && r.frac && r.frac.w * r.frac.h < 0.8)   // a scan behind OCR text is the page itself
    .sort((a, b) => a.frac.y - b.frac.y);
  if (!regions.length) return [];
  const { canvas } = await drawPage(page, Math.min(3, 3000 / Math.max(viewport.width, viewport.height)));
  const out = [];
  for (const { frac, rect } of regions) {
    const cut = document.createElement('canvas');
    cut.width = Math.max(1, Math.round(frac.w * canvas.width));
    cut.height = Math.max(1, Math.round(frac.h * canvas.height));
    cut.getContext('2d').drawImage(canvas, -Math.round(frac.x * canvas.width), -Math.round(frac.y * canvas.height));
    // eslint-disable-next-line no-await-in-loop
    out.push({ top: rect.y, bytes: await canvasBytes(cut, 'image/jpeg', 0.88), mime: 'image/jpeg' });
  }
  canvas.width = 0;
  return out;
}

async function pageMarkup(page, resources, { quality, textOnly }) {
  const viewport = page.getViewport({ scale: 1, rotation: page.rotate || 0 });
  const paragraphs = pageParagraphs(await page.getTextContent(), viewport);
  const add = (res) => `<p><img src="${RES}${resources.push(res) - 1}" alt=""></p>`;
  if (textOnly) return { html: paragraphs.map(blockHtml).join(''), text: paragraphs.length > 0 };
  if (!paragraphs.length) return { html: add(await pagePicture(page, quality)), text: false };
  const parts = paragraphs.map((p) => ({ html: blockHtml(p), bottom: p.bottom }));
  for (const pic of await embeddedPictures(page, viewport)) {
    let at = 0;
    parts.forEach((p, i) => { if (p.bottom <= pic.top + 4) at = i + 1; });
    parts.splice(at, 0, { html: add(pic), bottom: pic.top });
  }
  return { html: parts.map((p) => p.html).join(''), text: true };
}

async function pageToc(doc) {
  const walk = async (nodes) => {
    const out = [];
    for (const n of nodes) {
      // eslint-disable-next-line no-await-in-loop
      const page = n.dest ? await destToPage(doc, n.dest) : null;
      // eslint-disable-next-line no-await-in-loop
      const children = await walk(n.items || []);
      if (page || children.length) out.push({ title: n.title.trim(), page: page || null, children });
    }
    return out;
  };
  return walk(await getOutline(doc));
}

async function pagesModel(doc, { quality, textOnly, onProgress, signal }) {
  const outline = await pageToc(doc);
  const total = doc.numPages;
  // Chapters start where the top level of the contents does; a book with no
  // contents is cut every CHUNK_PAGES pages.
  const starts = new Map();
  for (const e of outline) if (e.page && !starts.has(e.page)) starts.set(e.page, e.title);
  const listed = starts.size >= 2;
  if (!listed) {
    starts.clear();
    for (let p = 1; p <= total; p += CHUNK_PAGES) {
      const end = Math.min(total, p + CHUNK_PAGES - 1);
      starts.set(p, p === end ? `${p}` : `${p}–${end}`);
    }
  }

  const resources = [];
  const chapters = [];
  let html = '';
  let title = '';
  let first = 1;
  let anyText = false;
  const close = () => {
    const root = html ? bodyOf(html) : null;
    if (root && (root.textContent.trim() || root.querySelector('img'))) chapters.push({ section: first, root, title });
    html = '';
  };
  for (let p = 1; p <= total; p += 1) {
    checkCancelled(signal);
    onProgress?.({ done: p - 1, total, unit: 'count' });
    if (starts.has(p)) { close(); first = p; title = starts.get(p); }
    // eslint-disable-next-line no-await-in-loop
    const page = await doc.getPage(p);
    // eslint-disable-next-line no-await-in-loop
    const markup = await pageMarkup(page, resources, { quality, textOnly });
    page.cleanup?.();
    anyText = anyText || markup.text;
    html += `<div id="page-${p}">${markup.html}</div>`;
    // eslint-disable-next-line no-await-in-loop
    await breathe();
  }
  close();
  if (textOnly && !anyText) throw noTextError();

  const sectionOf = (page) => {
    let at = 1;
    for (const s of starts.keys()) if (s <= page) at = Math.max(at, s);
    return at;
  };
  const walk = (list) => list.map((e) => ({
    title: e.title, section: e.page ? sectionOf(e.page) : null, anchor: e.page ? `page-${e.page}` : '', children: walk(e.children),
  }));
  const toc = outline.length ? walk(outline) : [...starts].map(([p, label]) => ({ title: label, section: p, anchor: '', children: [] }));
  // The first page is the cover, as it is on the reader's own shelf.
  const cover = textOnly ? -1 : resources.push(await pagePicture(await doc.getPage(1), 'standard')) - 1;
  return { chapters, toc, resources, cover, fixed: false };
}

async function picturesModel(doc, { quality, onProgress, signal }) {
  const resources = [];
  const chapters = [];
  const total = doc.numPages;
  for (let p = 1; p <= total; p += 1) {
    checkCancelled(signal);
    onProgress?.({ done: p - 1, total, unit: 'count' });
    // eslint-disable-next-line no-await-in-loop
    const page = await doc.getPage(p);
    // eslint-disable-next-line no-await-in-loop
    const res = await pagePicture(page, quality);
    page.cleanup?.();
    chapters.push({
      section: p,
      title: `${p}`,
      size: imageSizeOf(res.bytes),
      root: bodyOf(`<p id="page-${p}"><img src="${RES}${resources.push(res) - 1}" alt="${p}"></p>`),
    });
    // eslint-disable-next-line no-await-in-loop
    await breathe();
  }
  const walk = (list) => list.map((e) => ({ title: e.title, section: e.page, anchor: '', children: walk(e.children) }));
  return { chapters, toc: doc.isEbook ? [] : walk(await pageToc(doc)), resources, cover: 0, fixed: true };
}

/**
 * Reads an open book for a writer.
 * @param {object} doc  the pdf.js document, or an e-book dressed as one
 * @param {object} options
 *   - `content`  'text' | 'pictures' (a page picture per page)
 *   - `textOnly` the target holds no pictures (Markdown, plain text)
 *   - `name`     the file name, for a book with no title
 */
export async function buildModel(doc, {
  content = 'text', quality = 'standard', textOnly = false, name = '', onProgress, signal,
} = {}) {
  const options = { quality, textOnly, onProgress, signal };
  let model;
  if (content === 'pictures') model = await picturesModel(doc, options);
  else if (sourceKind(doc) === 'flow') model = await flowModel(doc, options);
  else model = await pagesModel(doc, options);
  if (!model.chapters.length) throw noTextError();

  const { info = {} } = await doc.getMetadata().catch(() => ({ info: {} }));
  const clean = (v) => String(v || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\s+/g, ' ').trim();
  const own = model.meta || doc.book?.meta || {};
  const meta = {
    title: clean(own.title || info.Title) || String(name).replace(/\.[^.]+$/, '') || 'Book',
    author: clean(own.author || info.Author),
    publisher: clean(own.publisher || info.Publisher),
    description: clean(own.description || info.Subject),
    subject: clean(own.subject),
    date: clean(own.date),
  };
  const declared = clean(own.language || info.Language);
  const sample = model.fixed ? meta.title : model.chapters.slice(0, 12).map((c) => c.root.textContent.slice(0, 2000)).join(' ');
  const language = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(declared) ? declared : guessLanguage(sample);

  for (const c of model.chapters) c.ids = new Set([...c.root.querySelectorAll('[id]')].map((el) => el.id));
  // A link or contents entry → a chapter that exists. One that pointed at a
  // chapter with nothing in it leads to the next one, as in the reader.
  const target = (section, anchor = '') => {
    if (section == null || !Number.isFinite(section)) return null;
    let chapter = model.chapters.findIndex((c) => c.section >= section);
    if (chapter < 0) chapter = model.chapters.length - 1;
    const exact = model.chapters[chapter].section === section;
    return { chapter, anchor: exact && anchor && model.chapters[chapter].ids.has(anchor) ? anchor : '' };
  };
  const resolve = (entries) => entries.map((e) => {
    const children = resolve(e.children);
    const at = target(e.section, e.anchor) || children[0];
    return at ? { title: e.title || '—', chapter: at.chapter, anchor: at.anchor, children } : null;
  }).filter(Boolean);
  let toc = resolve(model.toc);
  if (!toc.length) {
    toc = model.fixed
      ? [{ title: meta.title, chapter: 0, anchor: '', children: [] }]
      : model.chapters.map((c, i) => ({ title: c.title || `${i + 1}`, chapter: i, anchor: '', children: [] }));
  }
  return { ...model, meta, language, toc, target };
}
