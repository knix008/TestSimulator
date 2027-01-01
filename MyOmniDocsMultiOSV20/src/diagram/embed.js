// Diagrams inside documents, workbooks, presentations and PDFs. There each is a picture that carries the diagram
// (picture.js), so every program shows it. Here a double click opens it in a tab of the diagram editor, tied to its
// place: Save and "Put it back" write the picture there again. New ones come from an outline, an example or an empty page.
import { plainWords } from '../latex/words.js';
import { H, core, typeOf } from '../extras/host.js';
import { MAKERS, outlineOfRows } from './makers.js';
import { diagramPicture, isDiagramPicture, pageHasContent, readDiagram, unpackDiagram } from './picture.js';
import { htmlBlocks, toElements } from './exchange.js';
import { foregroundPages, createDocument } from './core/diagram.js';
import { makerDialog } from './makerdialog.js';
import { galleryDialog } from './gallery.js';
import { newId } from '../slide/slideeditor.js';
import { insertPictures } from '../sheet/sheetui.js';
import { putDiagram } from '../pdf/pdfclip.js';
import { buttons, section } from '../office/panel.js';
import { t, getLanguage } from '../i18n.js';

const lang = () => (getLanguage() === 'en' ? 'en' : 'ko');
const FINE = 3; // how much finer than its size a diagram's picture is

/** Width and height of a PNG address (its header), px. */
function pngSize(src) {
  try { const s = atob(src.slice(src.indexOf(',') + 1).slice(0, 40)); const at = (i) => ((s.charCodeAt(i) << 24) | (s.charCodeAt(i + 1) << 16) | (s.charCodeAt(i + 2) << 8) | s.charCodeAt(i + 3)) >>> 0; return [at(16), at(20)]; } catch { return [0, 0]; }
}
/** How large the picture `old` was shown (`width`: in points) against its own size: the new one is shown alike. */
const scaleOf = (old, width) => { const [w] = pngSize(old); const k = w ? width / ((w / FINE) * 0.75) : 1; return Number.isFinite(k) && k > 0.02 ? k : 1; };
const r1 = (v) => Math.round(v * 10) / 10;

/** An outline of formatted text: headings, lists under them, tables by their columns. */
export function outlineOf(html) {
  const out = [];
  let under = 0;
  for (const b of htmlBlocks(html)) {
    if (b.type === 'table') { out.push(...outlineOfRows(b.rows.map((row) => row.map((c) => c.text))).split('\n').map((l) => '  '.repeat(under) + l)); continue; }
    if (b.type !== 'text') continue;
    const words = b.runs.map((r) => r.text).join('').replace(/\s+/g, ' ').trim();
    if (!words) continue;
    if (b.head) { out.push('  '.repeat(b.head - 1) + words); under = b.head; } else out.push('  '.repeat(under + (b.level ?? 0)) + words);
  }
  return out.join('\n');
}

// ───────────────────────── the editors a diagram can stand in: what is picked, put in, put in its place, and the words picked

const wordImages = (doc) => [...doc.view.el.querySelectorAll('.doc-body img, .doc-notes img')];
const HOSTS = {
  word: {
    picked: () => { const o = H.state.object; return o?.tagName === 'IMG' && o.isConnected && isDiagramPicture(o.getAttribute('src')) ? o.getAttribute('src') : ''; },
    insert(doc, pic) {
      const p = doc.view.pageSize();
      const room = (p.width - p.left - p.right) * 0.75; // (the page is in pixels, the picture in points)
      const w = Math.min(room, pic.width * 0.75); const h = (w * pic.height) / pic.width;
      return H.edit('picture', () => H.fmt.insertHtml(`<img src="${pic.src}" alt="${t('diagram.untitled')}" style="width:${r1(w)}pt;height:${r1(h)}pt;">`));
    },
    replace(doc, old, pic) {
      const list = wordImages(doc).filter((img) => img.getAttribute('src') === old);
      if (!list.length) return false;
      H.flushTyping();
      const p = doc.view.pageSize();
      for (const img of list) {
        const shown = parseFloat(img.style.width) || (img.width * 0.75);
        const w = Math.min((p.width - p.left - p.right) * 0.75, pic.width * 0.75 * scaleOf(old, shown));
        img.src = pic.src;
        img.style.width = `${r1(w)}pt`;
        img.style.height = `${r1((w * pic.height) / pic.width)}pt`;
      }
      H.commitDoc(doc, 'picture');
      return true;
    },
    words() {
      const sel = getSelection();
      const range = sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : H.lastRange?.();
      if (!range || range.collapsed || !H.view()?.el.contains(range.startContainer)) return '';
      const box = document.createElement('div');
      const cell = (node) => (node.nodeType === 1 ? node : node.parentElement)?.closest('table, ul, ol');
      const whole = cell(range.startContainer);
      const part = range.cloneContents();
      // Rows or list items cut out of their table or list: back into one.
      if (whole && whole === cell(range.endContainer) && !part.querySelector('table')) { const frame = document.createElement(whole.tagName); frame.append(part); box.append(frame); } else box.append(part);
      return outlineOf(box.innerHTML);
    },
  },
  sheet: {
    picked: (doc) => {
      const e = doc.editor;
      const id = e.shapes?.selection?.length === 1 ? e.shapes.selection[0] : e.selectedObject?.kind === 'image' ? e.selectedObject.id : null;
      const im = id && (e.sheet.images ?? []).find((x) => x.id === id);
      return im && isDiagramPicture(im.src) ? im.src : '';
    },
    insert: (doc, pic) => insertPictures(doc.editor, [{ src: pic.src, w: pic.width, h: pic.height }]),
    async replace(doc, old, pic) {
      const e = doc.editor;
      const ops = e.book.sheets.flatMap((sheet, i) => (sheet.images ?? []).filter((im) => im.src === old).map((im) => {
        const k = scaleOf(old, im.w * 0.75);
        return { op: 'image', sheet: i, id: im.id, image: { ...im, src: pic.src, w: Math.round(pic.width * k), h: Math.round(pic.height * k) } };
      }));
      return ops.length > 0 && Boolean(await e.apply('picture', ops));
    },
    words(doc) {
      const e = doc.editor;
      const r = e.range;
      if (!r || (r.r1 === r.r2 && r.c1 === r.c2)) return '';
      const rows = [];
      for (let i = r.r1; i <= Math.min(r.r2, r.r1 + 199, (e.sheet.rows || 1) - 1); i += 1) rows.push(Array.from({ length: Math.min(8, r.c2 - r.c1 + 1) }, (_, c) => String(e.cell(i, r.c1 + c)?.d ?? '')));
      return outlineOfRows(rows);
    },
  },
  slide: {
    picked: (doc) => { const [el, more] = doc.editor.selected ?? []; return el && !more && el.type === 'image' && isDiagramPicture(el.src) ? el.src : ''; },
    insert: (doc, pic) => doc.editor.insertDiagram(pic.src, pic),
    replace(doc, old, pic) {
      const e = doc.editor;
      const all = [];
      const walk = (list) => { for (const el of list ?? []) { if (el.src === old) all.push(el); walk(el.children); } };
      for (const s of e.pres.slides) walk(s.elements);
      if (!all.length) return false;
      e.change('picture', () => { for (const el of all) { const k = scaleOf(old, el.w); el.src = pic.src; el.w = r1(pic.width * 0.75 * k); el.h = r1(pic.height * 0.75 * k); } });
      return true;
    },
    words(doc) {
      const out = [];
      for (const el of doc.editor.selected ?? []) {
        if (el.type === 'table') out.push(outlineOfRows(el.table.rows.map((row) => row.map((c) => (c.text?.paragraphs ?? []).map((p) => (p.runs ?? []).map((r) => r.text ?? '').join('')).join(' ')))));
        else if (el.type === 'diagram') out.push(...(el.diagram?.nodes ?? []).map((n) => '  '.repeat(n.level ?? 0) + n.text));
        else for (const p of el.text?.paragraphs ?? []) { const words = (p.runs ?? []).map((r) => r.text ?? '').join('').trim(); if (words) out.push('  '.repeat(p.level ?? 0) + words); }
      }
      return out.join('\n');
    },
  },
  pdf: {
    // (A picture note is known by its id.)
    picked: (doc) => (doc.editor.selectedAnnot?.diagram ? `note:${doc.editor.selectedAnnot.id}` : ''),
    async read(doc, ref) { const packed = await core('pdf.annotDiagram', { id: doc.editor.doc.id, annot: ref.slice(5) }); return packed ? unpackDiagram(packed) : null; },
    insert: (doc, pic) => putDiagram(doc.editor, pic.src, doc.editor.page, null, pic),
    async replace(doc, ref, pic) {
      const e = doc.editor;
      await e.loadAllAnnots();
      const a = e.allAnnots().find((x) => x.id === ref.slice(5));
      if (!a) return false;
      const [x, y, w] = a.rect;
      const p = e.doc.pages[a.page];
      const width = Math.min(w, p.width - x);
      await e.updateAnnot({ ...a, image: pic.src.split(',')[1], rect: [x, y, width, (width * pic.height) / pic.width] });
      return true;
    },
    after: (doc, ref) => ref,
    words: () => String(getSelection()).trim(),
  },
};

HOSTS.markdown = {
  picked: (doc) => { const url = doc.editor.pickedUrl(); return url && isDiagramPicture(url) ? url : ''; },
  insert: (doc, pic) => doc.editor.insertPicture(pic.src, t('diagram.untitled')),
  replace: (doc, old, pic) => doc.editor.replacePicture(old, pic.src),
  words(doc) {
    const e = doc.editor;
    if (!e.selected.trim()) return '';
    // Lists and headings by their depth, table rows by their cells.
    let under = 0;
    return e.selected.split('\n').filter((l) => l.trim() && !/^[\s|:-]+$/.test(l)).map((l) => {
      const h = /^#{1,6}/.exec(l);
      const words = l.replace(/^[\s>]*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s)?)?/, '').replace(/^\||\|$/g, '').replace(/[*_`~]+/g, '').replace(/\s+/g, ' ').trim();
      if (h) { under = h[0].length; return '  '.repeat(under - 1) + words; }
      return '  '.repeat(under + Math.floor(/^\s*/.exec(l)[0].length / 2)) + words;
    }).join('\n');
  },
};
HOSTS.latex = {
  // (In the text a diagram is a picture file: it is changed where it was drawn.)
  picked: () => '',
  insert: (doc, pic) => doc.editor.insertPicture(pic.src, 'diagram.png'),
  replace: () => false,
  words(doc) {
    let under = 0;
    const items = [];
    return doc.editor.selected.split('\n').map((l) => {
      const h = /\\(part|chapter|section|subsection|subsubsection|paragraph)\*?(?:\[[^\]]*\])?\{/.exec(l)?.[1];
      if (/\\begin\{(itemize|enumerate|description)\}/.test(l)) { items.push(1); return ''; }
      if (/\\end\{(itemize|enumerate|description)\}/.test(l)) { items.pop(); return ''; }
      const words = plainWords(l);
      if (!words) return '';
      if (h) { under = Math.max(1, ['part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph'].indexOf(h) - 1); return '  '.repeat(under - 1) + words; }
      return '  '.repeat(under + Math.max(0, items.length - 1)) + words;
    }).filter(Boolean).join('\n');
  },
};
const hostDoc = () => { const doc = H.state.showStart ? null : H.activeDoc(); return doc && HOSTS[typeOf(doc)] ? doc : null; };
const hostOf = (doc) => HOSTS[typeOf(doc)];
/** The diagram picked in the active document: how it is known there, or ''. */
export const pickedDiagram = () => { const doc = hostDoc(); return doc ? hostOf(doc).picked(doc) : ''; };
export const pickedWords = () => { const doc = hostDoc(); return doc ? hostOf(doc).words(doc) : ''; };
const readFrom = (doc, ref) => (hostOf(doc).read ? hostOf(doc).read(doc, ref) : readDiagram(ref));
/** The page a diagram shows in its document. */
const shownPage = (d) => d.pages.find((p) => p.id === d.shown) ?? foregroundPages(d)[0] ?? d.pages[0];

/** Puts a drawing into the active document. → whether it went in */
export async function insertDrawing(drawing, page = shownPage(drawing)) {
  const doc = hostDoc();
  if (!drawing || !doc) return false;
  const pic = await diagramPicture(drawing, page, { language: lang() });
  await hostOf(doc).insert(doc, pic);
  return true;
}

// ───────────────────────── a diagram of a document in a tab of its own

/** Opens `drawing` for the document `host`: `ref` (how it is known there) or null for a new one. */
async function openFor(host, drawing, ref) {
  const range = typeOf(host) === 'word' ? H.lastRange?.()?.cloneRange() ?? null : null;
  const stem = String(host.name).replace(/\.[^.]+$/, '');
  const doc = await H.addOfficeDocument('diagram', drawing, { name: `${drawing.title || t('diagram.untitled')} · ${stem}`, format: 'mdg' });
  doc.editor.link = { name: host.name, host: host.id, ref, range };
  if (drawing.shown) doc.editor.goToPage(drawing.shown);
  H.renderAll();
  return doc;
}
const hostOfLink = (link) => H.state.docs.find((d) => d.id === link.host) ?? null;

async function editPicked() {
  const host = hostDoc();
  const ref = host && hostOf(host).picked(host);
  if (!ref) return null;
  const open = H.state.docs.find((d) => d.editor?.link?.host === host.id && d.editor.link.ref === ref);
  if (open) { await H.activate(open); return open; }
  const drawing = await readFrom(host, ref);
  if (!drawing) { H.notify('warning', t('diagram.err.noDiagram')); return null; }
  return openFor(host, drawing, ref);
}

/** Save in a diagram of another document: its picture goes (back) there. → whether it was saved */
export async function write(doc) {
  const e = doc.editor;
  const { link } = e;
  const host = hostOfLink(link);
  if (!host) { e.link = null; H.notify('info', t('diagram.notice.hostClosed', { name: link.name })); return H.saveDocument(doc); }
  e.view.finishTextEdit();
  const page = e.page().background ? foregroundPages(e.drawing)[0] : e.page();
  if (!pageHasContent(e.drawing, page)) { H.notify('info', t('diagram.notice.empty')); return false; }
  const pic = await diagramPicture(e.drawing, page, { language: lang() });
  const at = hostOf(host);
  let done = link.ref ? await at.replace(host, link.ref, pic) : false;
  if (!done) {
    // A new one (or its picture is gone): in where the document was left, seen for a moment.
    await H.activate(host);
    if (link.range?.startContainer.isConnected) { host.view.body.focus({ preventScroll: true }); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(link.range); }
    await at.insert(host, pic);
    if (typeOf(host) === 'pdf') link.ref = `note:${host.editor.allAnnots().filter((a) => a.diagram).at(-1)?.id ?? ''}`;
    done = true;
    await H.activate(doc);
  }
  if (typeOf(host) !== 'pdf') link.ref = pic.src;
  e.dirty = false;
  H.notify('success', t('diagram.notice.putBack', { name: host.name }));
  H.renderAll();
  return true;
}

/** "Put it back": saved to its document, which is shown again, and the diagram's tab closed. */
export async function finish(doc) {
  const e = doc?.editor;
  if (!e?.link) return false;
  const host = hostOfLink(e.link);
  const empty = !e.link.ref && e.drawing.pages.every((p) => !p.shapes.length);
  if (!empty && (e.dirty || !e.link.ref) && !(await write(doc))) return false;
  if (!e.link) return false;
  await H.closeDocument(doc, { force: true });
  if (host && H.state.docs.includes(host)) await H.activate(host);
  return true;
}

// ───────────────────────── the commands (the same in every editor)

async function makeIn(kind, values = null) {
  const drawing = values?.drawing ?? await makerDialog({ kind, source: values?.source ?? pickedWords() });
  return drawing ? insertDrawing(drawing) : false;
}

/** The picture of a slide or a sheet as the shapes it shows. */
async function toShapes() {
  const doc = hostDoc();
  const ref = hostOf(doc).picked(doc);
  const drawing = ref && await readFrom(doc, ref);
  if (!drawing) return false;
  const e = doc.type === 'sheet' ? doc.editor.shapes : doc.editor;
  const el = e.selected[0];
  const made = toElements(drawing, shownPage(drawing), { at: { x: el.x, y: el.y }, fit: { w: el.w, h: el.h }, language: lang() });
  if (!made.length) return false;
  const ids = new Map(made.map((x) => [x.id, newId()]));
  const again = JSON.parse(JSON.stringify(made).replace(/"dg[a-z0-9]+"/g, (m) => (ids.has(m.slice(1, -1)) ? `"${ids.get(m.slice(1, -1))}"` : m)));
  e.change('diagramToShapes', () => { const list = e.slide.elements; list.splice(list.findIndex((x) => x.id === el.id), 1, ...again); });
  e.select(again.map((x) => x.id));
  return true;
}

const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);

export function embedCommands(C) {
  const enabled = () => Boolean(hostDoc());
  const withDiagram = () => Boolean(pickedDiagram());
  const cmd = (id, glyph, run, more = enabled) => C(`diagram.cmd.${id}`, glyph, run, { enabled: more });
  return {
    'diagram.new': cmd('embedNew', 'diaNew', () => openFor(hostDoc(), createDocument({ title: '', language: lang() }), null)),
    'diagram.examples': cmd('embedExamples', 'diaGallery', async (arg) => insertDrawing(given(arg)?.drawing ?? await galleryDialog())),
    'diagram.fromSelection': cmd('embedFromSelection', 'diaFromText', (arg) => { const source = pickedWords(); return makeIn(given(arg)?.kind ?? (/^ /m.test(source) ? 'org' : 'flow'), given(arg)?.drawing ? given(arg) : { source }); }, () => Boolean(hostDoc())),
    'diagram.edit': cmd('embedEdit', 'diaEdit', () => editPicked(), withDiagram),
    'diagram.open': cmd('embedOpen', 'diaOpenTab', async () => {
      const host = hostDoc();
      const drawing = await readFrom(host, hostOf(host).picked(host));
      return drawing ? H.addOfficeDocument('diagram', drawing, { name: drawing.title || H.untitledOf('diagram'), format: 'mdg' }) : null;
    }, withDiagram),
    'diagram.toShapes': cmd('embedToShapes', 'diaToShapes', () => toShapes(), () => ['slide', 'sheet'].includes(typeOf(hostDoc())) && withDiagram()),
    ...Object.fromEntries(MAKERS.map(({ id, icon }) => [`diagram.make.${id}`, C(`diagram.make.${id}`, icon, (arg) => makeIn(id, given(arg)), { enabled })])),
  };
}

/** The Insert menu's "Diagram" for an editor. */
export const embedMenu = (menuItems, type) => ({ label: t('diagram.menu'), icon: 'diagramFile', items: menuItems(['diagram.new', 'diagram.examples', 'diagram.fromSelection', 'sep', 'diagram.edit', 'diagram.open', ...(['slide', 'sheet'].includes(type) ? ['diagram.toShapes'] : []), 'sep', ...MAKERS.map(({ id }) => `diagram.make.${id}`)]) });

/** What a right click adds: for a diagram that is picked, or for words or cells that are. */
export function contextItems(type) {
  if (!HOSTS[type]) return [];
  if (pickedDiagram()) return ['sep', ...H.menuItems(['diagram.edit', 'diagram.open', ...(['slide', 'sheet'].includes(type) ? ['diagram.toShapes'] : [])])];
  return pickedWords() ? ['sep', ...H.menuItems(['diagram.fromSelection'])] : [];
}

/** The right panel's first section while a diagram is picked. */
export function panelHtml() {
  if (!pickedDiagram()) return '';
  const type = typeOf(hostDoc());
  return section('diagramFile', t('diagram.untitled'), buttons(['diagram.edit', 'diagram.open', ...(['slide', 'sheet'].includes(type) ? ['diagram.toShapes'] : [])].map((id) => [id, H.commands[id].icon, t(H.commands[id].label)])));
}

/** A double click on a diagram in a document edits it (before the editor's own double click). */
export function watch(root) {
  root.addEventListener('dblclick', (event) => {
    const doc = hostDoc();
    if (!doc || !event.target.closest?.('#doc-host')) return;
    const type = typeOf(doc);
    if (type === 'word') { const img = event.target.closest('.doc-body img, .doc-notes img'); if (!img || !isDiagramPicture(img.getAttribute('src')) || img.closest('[contenteditable="false"]')) return; H.view().selectObject(img); }
    if (type === 'slide' && !isDiagramPicture(doc.editor.hitElement(event)?.src)) return;
    if (type === 'sheet' && !isDiagramPicture(doc.editor.shapes?.hitElement(event)?.src)) return;
    if (type === 'pdf' && !doc.editor.annotAt(event)?.annot.diagram) return;
    if (type === 'markdown' && !event.target.closest('.md-frame')) return;
    if (!pickedDiagram()) return;
    event.preventDefault();
    event.stopPropagation();
    H.run('diagram.edit');
  }, true);
}

