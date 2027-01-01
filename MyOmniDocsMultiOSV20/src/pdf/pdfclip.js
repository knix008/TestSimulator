// The clipboard of the PDF editor: drawings and notes picked on a page are copied, cut, pasted (on any page of
// any document), duplicated and moved from page to page. Other programs get a drawing as a picture, in pixels
// and in lines; another window of this program finds the drawing itself in the HTML beside it.
import { writeData, readClipboard } from '../editor/clipboard.js';
import { chooseShapes, changeShapes } from './pdfshapes.js';
import { moved } from './annotsvg.js';
import { diagramIn, diagramPicture, isDiagramPicture, unpackDiagram } from '../diagram/picture.js';
import { htmlBlocks } from '../diagram/exchange.js';
import { t, getLanguage } from '../i18n.js';

/** The last thing copied here: { mark, kind: 'shapes' | 'annot', …, page, doc, times }. */
let clip = null;
/** Drawings larger than this (base64) are only known to the window they were copied in. */
const MOST = 6_000_000;
const newMark = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const attr = (text) => encodeURIComponent(text).replace(/'/g, '%27');

const sourceOf = (e, pictures) => e.ctx.core('pdf.copyShapes', { id: e.doc.id, page: e.shapes.page, keys: e.shapes.list.map((s) => s.key), pictures });

/** The picture (PNG address) of a note that is a diagram, or ''. */
async function diagramOf(e, a) {
  if (!a.diagram) return '';
  const packed = await e.ctx.core('pdf.annotDiagram', { id: e.doc.id, annot: a.id });
  const d = packed ? await unpackDiagram(packed) : null;
  return d ? (await diagramPicture(d, d.pages.find((p) => p.id === d.shown) ?? d.pages.find((p) => !p.background), { language: getLanguage() })).src : '';
}
const dataOf = (src) => (src ? { image: src.split(',')[1] } : {});

/** Copies what is picked: → whether there was something. */
export async function copyPicked(e, cut = false) {
  if (e.shapes) {
    const { page, rect } = e.shapes;
    const c = await sourceOf(e, true);
    const part = { data: c.data, rect: c.rect, inner: rect };
    clip = { mark: newMark(), kind: 'shapes', ...part, page, doc: e.doc.id, times: 0 };
    const img = new Image();
    img.src = `data:image/png;base64,${c.png}`;
    await img.decode();
    const px = (v) => Math.round((v * 4) / 3);
    const own = c.data.length < MOST ? ` data-pdf-drawing="${attr(JSON.stringify({ ...part, page }))}"` : '';
    const html = `<img src="${img.src}" width="${px(c.rect[2])}" height="${px(c.rect[3])}" alt="" data-pdf-clip="${clip.mark}"${own}>`;
    const written = await writeData({ html, text: '', img, svg: c.svg });
    if (!written) clip.mark = '';
    if (cut) await changeShapes(e, { remove: true });
    e.ctx.say?.(t(cut ? 'pdf.clip.cut' : 'pdf.clip.copied'));
    return true;
  }
  const a = e.selectedAnnot;
  if (!a || (cut && a.locked)) return false;
  const { id, replyTo, group, ...annot } = a;
  const picture = await diagramOf(e, a);
  clip = { mark: newMark(), kind: 'annot', annot: { ...annot, ...dataOf(picture) }, page: a.page, doc: e.doc.id, times: 0 };
  const json = JSON.stringify({ annot, page: a.page });
  const words = a.contents || t('pdf.panel.annot');
  const own = `data-pdf-clip="${clip.mark}"${json.length < MOST ? ` data-pdf-annot="${attr(json)}"` : ''}`;
  // (A diagram is a picture for the other editors and programs, and stays a diagram in ours.)
  let img = null;
  if (picture) { img = new Image(); img.src = picture; await img.decode(); }
  const html = picture ? `<img src="${picture}" width="${Math.round((a.rect[2] * 4) / 3)}" height="${Math.round((a.rect[3] * 4) / 3)}" alt="" ${own}>`
    : `<span ${own}>${words.replace(/[&<>]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[x])}</span>`;
  if (!(await writeData({ html, text: a.contents ?? '', img }))) clip.mark = '';
  if (cut) await e.removeAnnot(a);
  e.ctx.say?.(t(cut ? 'pdf.clip.cut' : 'pdf.clip.copied'));
  return true;
}

/** Moves a box so that it stands on the page (its size stays). */
function onto(e, page, [x, y, w, h]) {
  const p = e.doc.pages[page];
  const keep = (v, size, room) => (size >= room ? Math.min(v, room - 8) : Math.max(0, Math.min(v, room - size)));
  return [keep(x, w, p.width), keep(y, h, p.height), w, h];
}

/** The box of the copied file when what is seen of it (`inner`) is to stand at `to`. */
const around = ({ rect, inner }, to) => [to[0] + rect[0] - inner[0], to[1] + rect[1] - inner[1], rect[2], rect[3]];

async function showPasted(e, page) {
  const keys = e.doc.notes?.filter((n) => n.op === 'pasteShapes').pop()?.keys ?? [];
  if (!keys.length) return;
  if (e.tool !== 'editShape') e.ctx.setTool?.(e, 'editShape');
  await chooseShapes(e, page, keys);
}

/** Puts a copied drawing or note on a page: at `at`, or where it stood (a little aside on its own page). */
async function put(e, item, page, at) {
  if (!e.doc.pages[page]) return false;
  const own = item.page === page && item.doc === e.doc.id;
  const step = own ? 12 * (item.times += 1) : 0;
  const box = item.kind === 'shapes' ? item.inner : item.annot.rect;
  const to = onto(e, page, at ? [at.x - box[2] / 2, at.y - box[3] / 2, box[2], box[3]] : [box[0] + step, box[1] + step, box[2], box[3]]);
  if (item.kind === 'shapes') {
    if (!(await e.edit('paste', [{ op: 'pasteShapes', page, data: item.data, rect: around(item, to) }]))) return false;
    await showPasted(e, page);
    return true;
  }
  const a = moved(JSON.parse(JSON.stringify(item.annot)), to[0] - box[0], to[1] - box[1]);
  delete a.created; delete a.modified;
  await e.addAnnot({ ...a, page });
  return true;
}

const decoded = (html, name) => { const m = new RegExp(`data-pdf-${name}="([^"]*)"`).exec(html ?? ''); try { return m ? JSON.parse(decodeURIComponent(m[1])) : null; } catch { return null; } };

/** Text on the page, as the tool that writes new text does it. */
async function putWords(e, words, page, at) {
  const p = e.doc.pages[page];
  const [x, y] = at ? [Math.min(at.x, p.width - 60), at.y] : [Math.min(72, p.width / 8), Math.min(72, p.height / 8)];
  const widest = Math.max(...words.split('\n').map((l) => [...l].reduce((w, c) => w + (c > '\u2e80' ? 12 : 7), 0)));
  const w = Math.min(Math.max(60, widest + 12), p.width - x - Math.min(36, p.width / 16));
  return e.edit('paste', [{ op: 'setText', page, rect: [x, y, w, 14], align: 'left', indent: 0, runs: [{ text: words, font: '', size: 12, color: '#000000' }] }]);
}

const onlyPicture = (html) => { const blocks = htmlBlocks(html); return blocks.length > 0 && blocks.every((b) => b.type === 'image'); };

/** A diagram on the page: a picture note that carries it. `size`: px at 96 dpi. */
export async function putDiagram(e, src, page = e.page, at = null, size = null) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const p = e.doc.pages[page];
  const w0 = (size?.width ?? img.naturalWidth / 3) * 0.75; const h0 = (size?.height ?? img.naturalHeight / 3) * 0.75;
  const k = Math.min(1, (p.width * 0.85) / w0, (p.height * 0.85) / h0);
  const [w, h] = [w0 * k, h0 * k];
  const rect = onto(e, page, at ? [at.x - w / 2, at.y - h / 2, w, h] : [(p.width - w) / 2, (p.height - h) / 2, w, h]);
  await e.addAnnot({ type: 'image', page, rect, image: src.split(',')[1], contents: '', color: '#000000' });
  return true;
}

/** Tables and formatted text on the page: laid out by the word processor's core and put down as a drawing (its words stay words). */
async function putHtml(e, html, page, at) {
  const p = e.doc.pages[page];
  try {
    const model = await e.ctx.core('fromHtml', { html: html.replace(/<!--[\s\S]*?-->/g, '') });
    const mm = (pt) => (pt * 25.4) / 72;
    Object.assign(model.page, { width: mm(p.width * 0.8), height: mm(p.height * 0.9), landscape: false, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0 });
    const { documentPdf } = await import('../editor/pdfpages.js');
    const made = await documentPdf(model, { core: e.ctx.core, name: '' });
    const [w, h] = [p.width * 0.8, p.height * 0.9];
    const to = at ? [at.x, at.y, w, h] : [(p.width - w) / 2, p.height * 0.05, w, h];
    if (!(await e.edit('paste', [{ op: 'pasteShapes', page, data: made.data, rect: to }]))) return false;
    await showPasted(e, page);
    return true;
  } catch (error) { console.warn(error); return false; }
}

/** Pastes { html, text, picture }: a drawing or note of a PDF, a picture or text, on the page in view (or at `at`). */
export async function pasteInto(e, data, at = null) {
  const page = at?.page ?? e.page;
  const html = data?.html ?? '';
  const mark = /data-pdf-clip="([^"]*)"/.exec(html)?.[1];
  if (clip && (!data || (mark ? mark === clip.mark : !clip.mark))) return put(e, clip, page, at);
  const shapes = decoded(html, 'drawing');
  if (shapes?.data) return put(e, { kind: 'shapes', doc: -1, times: 0, ...shapes }, page, at);
  const note = decoded(html, 'annot');
  if (note?.annot) return put(e, { kind: 'annot', doc: -1, times: 0, ...note, annot: { ...note.annot, ...dataOf(note.annot.diagram ? diagramIn(html) : '') } }, page, at);
  // A diagram stays one (its picture is a note that opens again); tables, formatted text and drawings of the other editors go on the page as they look.
  const diagram = diagramIn(html) || (isDiagramPicture(data?.picture) ? data.picture : '');
  if (diagram) return putDiagram(e, diagram, page, at);
  if (/<(table|ul|ol|h[1-6]|b|strong)\b|font-weight|background/i.test(html) && !onlyPicture(html) && await putHtml(e, html, page, at)) return true;
  const url = (onlyPicture(html) && /<img\b[^>]*\bsrc=["'](data:image\/[^"']+)/i.exec(html)?.[1]) || data?.picture || /<img\b[^>]*\bsrc=["'](data:image\/[^"']+)/i.exec(html)?.[1];
  const words = (data?.text ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').trimEnd();
  if (!url && !words) { e.ctx.say?.(t('pdf.clip.nothing'), 'info'); return false; }
  if (!url || (words && !data?.picture && !onlyPicture(html))) return putWords(e, words, page, at);
  const im = await e.ctx.imagePage(await (await fetch(url)).blob());
  const p = e.doc.pages[page];
  const w = Math.min(im.width, p.width * 0.6); const h = w * (im.height / im.width);
  const to = onto(e, page, at ? [at.x - w / 2, at.y - h / 2, w, h] : [(p.width - w) / 2, (p.height - h) / 2, w, h]);
  return e.edit('paste', [{ op: 'addImage', page, rect: to, data: im.data, kind: im.kind }]);
}

/** Edit → Paste: what the system's clipboard holds (or what was copied here when it cannot be read). */
export async function pasteFromSystem(e, at = null) {
  let data = null;
  try { data = await readClipboard(); } catch { if (!clip) { e.ctx.say?.(t('notice.pasteKeys'), 'warning'); return false; } }
  return pasteInto(e, data, at);
}

/** What is picked once more, a little aside. */
export async function duplicatePicked(e) {
  if (e.shapes) {
    const { page, rect } = e.shapes;
    const c = await sourceOf(e, false);
    return put(e, { kind: 'shapes', data: c.data, rect: c.rect, inner: rect, page, doc: e.doc.id, times: 0 }, page);
  }
  const a = e.selectedAnnot;
  if (!a) return false;
  const { id, replyTo, group, ...annot } = a;
  return put(e, { kind: 'annot', annot: { ...annot, ...dataOf(await diagramOf(e, a)) }, page: a.page, doc: e.doc.id, times: 0 }, a.page);
}

/** The drawings picked to another page (`keep`: a copy of them), in one step. `to`: their box there. */
export async function shapesToPage(e, page, to, keep = false) {
  const { page: from, rect, list } = e.shapes;
  const c = await sourceOf(e, false);
  const ops = [{ op: 'pasteShapes', page, data: c.data, rect: around({ rect: c.rect, inner: rect }, onto(e, page, to ?? rect)) }];
  if (!keep) ops.push({ op: 'editShapes', page: from, keys: list.map((s) => s.key), remove: true });
  if (!(await e.edit(keep ? 'paste' : 'moveShape', ops))) return false;
  if (page !== e.page) e.go(page);
  await showPasted(e, page);
  return true;
}
