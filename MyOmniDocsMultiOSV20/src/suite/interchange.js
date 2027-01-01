// A file put into the document that is open: any kind of file into any editor. What it becomes depends on both
// (a workbook in a text document is a table, in a presentation a table or slides, in a diagram boxes or an
// organization chart …); when there is more than one way, it asks.
import { H, core } from '../extras/host.js';
import * as native from '../platform/native.js';
import { convertBytes, kindOfFile, outlineOf, slidesHtml, tablesOf } from './convert.js';
import { tableElement } from '../slide/htmlio.js';
import { slidePng } from '../slide/picture.js';
import { insertPictures } from '../sheet/sheetui.js';
import { imagePage } from '../pdf/pdfui.js';
import { pasteInto, putDiagram } from '../pdf/pdfclip.js';
import { diagramPicture } from '../diagram/picture.js';
import { openDiagram, orgFromRows, pagesOf, shapeRows, toSlides } from '../diagram/files.js';
import { htmlBlocks } from '../diagram/exchange.js';
import { makeDiagram } from '../diagram/makers.js';
import { insertDrawing, outlineOf as linesOf } from '../diagram/embed.js';
import { formDialog } from '../ui/dialog.js';
import { showMenu } from '../ui/menu.js';
import { escapeHtml } from '../ui/dom.js';
import { t, getLanguage } from '../i18n.js';
import { unlock, LOCKABLE } from '../office/lock.js';

const lang = () => (getLanguage() === 'en' ? 'en' : 'ko');
const stemOf = (name) => String(name).split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
const b64Text = (data) => new TextDecoder().decode(native.fromBase64(data));

/** The ways a file of a kind goes into an editor, the usual one first. */
export const WAYS = {
  word: { word: ['content'], markdown: ['content'], latex: ['content'], sheet: ['table'], slide: ['pictures', 'outline'], pdf: ['content', 'pictures'], diagram: ['diagram'], picture: ['picture'] },
  sheet: { word: ['sheets', 'cells'], markdown: ['sheets', 'cells'], latex: ['sheets', 'cells'], sheet: ['sheets', 'cells'], slide: ['pictures', 'cells'], pdf: ['sheets', 'cells'], diagram: ['diagram', 'shapes', 'cells'], picture: ['picture'] },
  slide: { word: ['slides', 'content'], markdown: ['slides', 'content'], latex: ['slides', 'content'], sheet: ['table', 'slides'], slide: ['slides', 'pictures'], pdf: ['pictures', 'slides'], diagram: ['diagram', 'slides'], picture: ['picture'] },
  pdf: { word: ['pages'], markdown: ['pages'], latex: ['pages'], sheet: ['pages'], slide: ['pages'], pdf: ['pages'], diagram: ['diagram', 'pages'], picture: ['picture', 'pages'] },
  diagram: { word: ['mind', 'content'], markdown: ['mind', 'content'], latex: ['mind', 'content'], sheet: ['table', 'org'], slide: ['shapes', 'pictures'], pdf: ['pictures'], diagram: ['shapes'], picture: ['picture'] },
  markdown: { markdown: ['content'], latex: ['content'], word: ['content'], sheet: ['table'], slide: ['outline', 'pictures'], pdf: ['content', 'pictures'], diagram: ['diagram'], picture: ['picture'] },
  latex: { latex: ['content'], markdown: ['content'], word: ['content'], sheet: ['table'], slide: ['outline', 'pictures'], pdf: ['content', 'pictures'], diagram: ['diagram'], picture: ['picture'] },
};
const WAY_ICONS = { content: 'textTool', table: 'table', pictures: 'picture', outline: 'outline', diagram: 'diagramFile', picture: 'picture', sheets: 'sheetFile', cells: 'grid', shapes: 'shapes', slides: 'slideFile', pages: 'pagesPanel', mind: 'diaMind', org: 'diaOrg' };

/** What is seen in the cells of a workbook file: one table of texts for each sheet that shows ({ name, rows }). */
export async function sheetTables({ name, data }) {
  const book = await core('sheet.open', { name, data });
  try {
    return book.sheets.filter((s) => !s.hidden).map((s) => {
      const rows = [];
      for (const c of s.cells ?? []) { const text = c.d ?? (typeof c.v === 'object' && c.v ? c.v.e : c.v ?? ''); if (text !== '' && c.r < 2000 && c.c < 100) (rows[c.r] ??= [])[c.c] = String(text); }
      const list = Array.from(rows, (row) => Array.from(row ?? [], (x) => x ?? ''));
      while (list.length && !list[0].some(Boolean)) list.shift();
      const cols = Math.max(0, ...list.map((r) => r.length));
      return { name: s.name, rows: list.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? '')) };
    }).filter((s) => s.rows.length);
  } finally { core('sheet.close', { id: book.id }).catch(() => {}); }
}
export const sheetRows = async (file) => (await sheetTables(file))[0]?.rows ?? [];

/** A file of any kind as HTML of its content. */
async function contentHtml(file, kind) {
  if (kind === 'slide') return slidesHtml(await core('slide.import', file));
  if (kind === 'pdf') return b64Text(await convertBytes(file.name, file.data, 'html'));
  if (kind === 'sheet' || kind === 'latex') return b64Text(await convertBytes(file.name, file.data, 'html', file.path ? { path: file.path } : {}));
  const model = await core('import', file);
  return core('toHtml', { doc: model });
}

/** The pages of a presentation or a PDF as pictures: [{ src, w, h }] (px at 96 dpi). */
async function pagePictures(file, kind) {
  const out = [];
  if (kind === 'slide') {
    const pres = await core('slide.import', file);
    for (const [i, slide] of pres.slides.entries()) if (!slide.hidden) out.push({ src: await slidePng(pres, slide, i + 1, 1600), w: pres.width / 0.75, h: pres.height / 0.75 });
    return out;
  }
  const doc = await core('pdf.open', file);
  try {
    for (const [i, p] of doc.pages.entries()) out.push({ src: `data:image/png;base64,${(await core('pdf.render', { id: doc.id, page: i, scale: Math.min(2, 2400 / Math.max(p.width, p.height)), annots: true })).png}`, w: p.width / 0.75, h: p.height / 0.75 });
  } finally { core('pdf.close', { id: doc.id }).catch(() => {}); }
  return out;
}

/** Slides after the one shown; `own`: they keep the look of their file. */
function putSlides(e, pres, own) {
  e.pasteSlides({ deck: `file${Date.now()}`, width: pres.width, height: pres.height, items: pres.slides.map((slide) => ({ slide, look: { background: slide.background ?? pres.theme?.background ?? null, elements: slide.hideMaster ? [] : pres.master?.elements ?? [] } })) }, own);
}
/** A picture filling a slide each. */
function pictureSlides(e, list) {
  const { width: W, height: H0 } = e.pres;
  return { width: W, height: H0, slides: list.map((p) => { const k = Math.min(W / p.w, H0 / p.h); const [w, h] = [p.w * k, p.h * k]; return { layout: 'blank', notes: '', elements: [{ id: `p${Math.random().toString(36).slice(2, 9)}`, type: 'image', rot: 0, x: (W - w) / 2, y: (H0 - h) / 2, w, h, src: p.src }] }; }) };
}

const INTO = {
  async word(file, kind, way) {
    if (way === 'diagram') { const d = await openDiagram(file.name, file.data); for (const page of pagesOf(d)) await insertDrawing(d, page); return true; }
    if (way === 'pictures') {
      const p = H.view().pageSize();
      const room = (p.width - p.left - p.right) * 0.75;
      const html = (await pagePictures(file, kind)).map((x) => { const w = Math.min(room, x.w * 0.75); return `<p><img src="${x.src}" alt="" style="width:${w.toFixed(1)}pt;height:${((w * x.h) / x.w).toFixed(1)}pt"></p>`; }).join('');
      return H.edit('picture', () => H.fmt.insertHtml(html));
    }
    if (kind === 'sheet') {
      const tables = await sheetTables(file);
      const styled = await contentHtml(file, 'sheet');
      // The table with its look; the names of the sheets only when there are several.
      await H.pasteHtml(tables.length ? styled : '<p></p>');
      return tables.length > 0;
    }
    await H.pasteHtml(await contentHtml(file, kind));
    return true;
  },
  async sheet(file, kind, way) {
    const e = H.activeEditorOf('sheet');
    if (way === 'diagram') { const d = await openDiagram(file.name, file.data); const list = []; for (const page of pagesOf(d)) { const p = await diagramPicture(d, page, { language: lang() }); list.push({ src: p.src, w: p.width, h: p.height }); } return insertPictures(e, list); }
    if (way === 'shapes') { await INTO.sheet(file, kind, 'diagram'); H.renderAll(); await H.runAwait('diagram.toShapes'); return true; }
    if (way === 'pictures') return insertPictures(e, await pagePictures(file, kind));
    if (way === 'sheets') {
      const at = e.sheetIndex + 1;
      const [name, data] = kind === 'sheet' ? [file.name, file.data] : [`${stemOf(file.name)}.xlsx`, await convertBytes(file.name, file.data, 'xlsx')];
      if (!(await e.apply('importSheets', [{ op: 'importSheets', name, data, at }]))) return false;
      e.showSheet(at);
      return true;
    }
    if (kind === 'sheet') return pasteRows(e, await sheetRows(file));
    if (kind === 'diagram') return pasteRows(e, shapeRows(await openDiagram(file.name, file.data)));
    const html = tablesOf(await contentHtml(file, kind));
    e.clip = null;
    await e.pasteText('', html);
    return true;
  },
  async slide(file, kind, way) {
    const e = H.activeEditorOf('slide');
    if (kind === 'diagram') {
      const d = await openDiagram(file.name, file.data);
      if (way === 'slides') { putSlides(e, toSlides(d, { ...e.pres, slides: [{ layout: 'blank' }] }), false); return true; }
      for (const [i, page] of pagesOf(d).entries()) { if (i) await e.addSlide('blank'); await insertDrawing(d, page); }
      return true;
    }
    if (way === 'pictures') { putSlides(e, pictureSlides(e, await pagePictures(file, kind)), false); return true; }
    if (kind === 'sheet') {
      const tables = await sheetTables(file);
      if (!tables.length) return false;
      const width = e.pres.width - 80;
      if (way === 'table') { e.insertAll([tableElement(tables[0].rows.slice(0, 40), width)]); return true; }
      const slides = [];
      for (const { name, rows } of tables) {
        const n = 14;
        for (let i = 1; i < Math.max(2, rows.length) && slides.length < 60; i += n) {
          const el = tableElement([rows[0], ...rows.slice(i, i + n)], width);
          slides.push({ layout: 'blank', notes: '', elements: [{ id: `t${slides.length}`, type: 'text', x: 40, y: 20, w: width, h: 46, rot: 0, text: { vAlign: 'middle', paragraphs: [{ runs: [{ text: name, size: 26, bold: true }] }] } }, { id: `b${slides.length}`, rot: 0, ...el, x: (e.pres.width - el.w) / 2, y: 76 }] });
        }
      }
      putSlides(e, { width: e.pres.width, height: e.pres.height, slides }, false);
      return true;
    }
    if (kind === 'slide') { putSlides(e, await core('slide.import', file), true); return true; }
    if (kind === 'pdf') { putSlides(e, await core('slide.import', { name: 'a.pptx', data: await convertBytes(file.name, file.data, 'pptx') }), true); return true; }
    const html = await contentHtml(file, kind);
    if (way === 'content') return e.paste({ html, text: '' });
    const made = await core('slide.fromOutline', { text: outlineOf(html) || stemOf(file.name), lang: lang() });
    putSlides(e, made, false);
    return true;
  },
  async pdf(file, kind, way) {
    const e = H.activeEditorOf('pdf');
    if (way === 'diagram') { const d = await openDiagram(file.name, file.data); const p = await diagramPicture(d, pagesOf(d)[0], { language: lang() }); return putDiagram(e, p.src, e.page, null, p); }
    if (way === 'picture') return pasteInto(e, { html: '', text: '', picture: await urlOf(file) });
    const data = kind === 'pdf' ? file.data : kind === 'picture' ? await core('pdf.fromImages', { pages: [await imagePage(fileOf(file))] }) : await convertBytes(file.name, file.data, 'pdf');
    return e.edit('insertPdf', [{ op: 'insertPdf', at: e.page + 1, data }]);
  },
  async diagram(file, kind, way) {
    const e = H.activeEditorOf('diagram');
    if (kind === 'diagram') { H.addDrawing(e, await openDiagram(file.name, file.data)); return true; }
    if (way === 'pictures') { for (const p of await pagePictures(file, kind)) { if (e.page().shapes.length) e.addPage(); await e.insertPicture(p.src); } return true; }
    if (kind === 'sheet') {
      const rows = await sheetRows(file);
      if (way === 'org') { H.addDrawing(e, orgFromRows(rows.map((r) => r.map((c) => c.replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n'), stemOf(file.name))); return true; }
      return e.insertBlocks([{ type: 'table', rows: rows.slice(0, 200).map((r) => r.map((text) => ({ text }))) }]);
    }
    if (kind === 'slide') {
      const pres = await core('slide.import', file);
      for (const slide of pres.slides) { if (slide.hidden || !slide.elements?.length) continue; if (e.page().shapes.length) e.addPage(); e.insertElements(JSON.parse(JSON.stringify(slide.elements))); }
      return true;
    }
    const html = await contentHtml(file, kind);
    if (way === 'mind') {
      const lines = linesOf(html).split('\n').filter((l) => l.trim());
      const heads = htmlBlocks(html).some((b) => b.head) ? linesOf(headsOf(html)).split('\n') : lines.slice(0, 40);
      // One centre: the file's name over several tops.
      const top = Math.min(...heads.map((l) => /^ */.exec(l)[0].length));
      const tops = heads.filter((l) => /^ */.exec(l)[0].length === top).length;
      H.addDrawing(e, makeDiagram('mind', (tops > 1 ? [stemOf(file.name), ...heads.map((l) => `  ${l}`)] : heads).join('\n'), { language: lang(), title: stemOf(file.name) }));
      return true;
    }
    return e.insertBlocks(htmlBlocks(html).filter((b) => b.type !== 'image' || b.src.startsWith('data:')).slice(0, 200));
  },
  async markdown(file, kind, way) {
    const e = H.activeEditorOf('markdown');
    if (way === 'diagram') { const d = await openDiagram(file.name, file.data); for (const page of pagesOf(d)) await insertDrawing(d, page); return true; }
    if (way === 'pictures') { for (const p of await pagePictures(file, kind)) await e.insertPicture(p.src, stemOf(file.name)); return true; }
    if (kind === 'sheet') { let done = false; for (const { rows } of await sheetTables(file)) done = e.putRows(rows) || done; return done; }
    if (kind === 'markdown') { e.block(e.pictures.take(b64Text(file.data).replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')).text.trim()); await e.preview(); return true; }
    const text = (await e.ctx.fromHtml(await contentHtml(file, kind))).trim();
    if (!text) return false;
    e.block(e.pictures.take(text).text);
    await e.preview();
    return true;
  },
  async latex(file, kind, way) {
    const e = H.activeEditorOf('latex');
    if (way === 'diagram') { const d = await openDiagram(file.name, file.data); for (const page of pagesOf(d)) await insertDrawing(d, page); return true; }
    if (way === 'pictures') {
      const list = [];
      for (const [i, p] of (await pagePictures(file, kind)).entries()) { const blob = await (await fetch(p.src)).blob(); list.push(new File([blob], `${stemOf(file.name)}-${i + 1}.png`, { type: blob.type })); }
      await e.pictures(list);
      return list.length > 0;
    }
    if (kind === 'sheet') { let done = false; for (const { rows } of await sheetTables(file)) done = e.desk.putTable(rows) || done; return done; }
    if (kind === 'latex') {
      const text = b64Text(file.data).replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
      const body = /\\begin\s*\{document\}([\s\S]*?)\\end\s*\{document\}/.exec(text)?.[1] ?? text;
      if (!body.trim()) return false;
      e.view.insert(`${body.trim()}\n`);
      return true;
    }
    if (kind === 'markdown') return e.desk.bring(b64Text(file.data).replace(/^\ufeff/, ''));
    const model = await core('fromHtml', { html: await contentHtml(file, kind) });
    return e.desk.bring(b64Text(await core('export', { doc: model, format: 'md' })));
  },
};
/** The headings of a text alone. */
function headsOf(html) { const page = new DOMParser().parseFromString(html, 'text/html'); return [...page.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) => h.outerHTML).join(''); }
async function pasteRows(e, rows) {
  if (!rows.length) return false;
  e.clip = null;
  await e.pasteText('', `<table>${rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}</table>`);
  return true;
}
const fileOf = (file) => new File([native.fromBase64(file.data)], file.name, { type: native.pictureMime(file.name) });
const urlOf = (file) => native.readPictureUrl({ file: fileOf(file), path: file.name });

async function putPicture(type, file) {
  const url = await urlOf(file);
  if (type === 'word') return H.insertPictureFile({ file: fileOf(file), path: file.name });
  if (type === 'sheet') return insertPictures(H.activeEditorOf('sheet'), [{ src: url, alt: stemOf(file.name) }]);
  if (type === 'slide') { const e = H.activeEditorOf('slide'); const { isDiagramPicture } = await import('../diagram/picture.js'); if (isDiagramPicture(url)) await e.insertDiagram(url); else await e.insertImage(url); return true; }
  if (type === 'markdown') return H.activeEditorOf('markdown').insertPicture(url, file.name);
  if (type === 'latex') return H.activeEditorOf('latex').insertPicture(url, file.name);
  return H.activeEditorOf('diagram').insertPicture(url);
}

const typeNow = () => { const doc = H.state.showStart ? null : H.activeDoc(); return doc ? (doc.editor ? doc.type : 'word') : null; };

/** Puts a file { name, data (base64) } into the active document. `way`: one of WAYS, else asked for. → whether it went in */
export async function insertFile(file, way = null) {
  const type = typeNow();
  const kind = kindOfFile(file.name);
  const ways = WAYS[type]?.[kind];
  if (!ways) return false;
  if (!way && ways.length > 1) {
    const v = await formDialog({ title: t('insertFile.title'), icon: 'diaFromFile', note: file.name, ok: t('insertFile.ok'), fields: [
      { id: 'way', label: t('insertFile.way'), icon: 'iconInsert', type: 'select', value: ways[0], options: ways.map((w) => [w, t(`insertFile.${type}.${w}`)]) },
    ] });
    if (!v) return false;
    way = v.way;
  }
  way ??= ways[0];
  let { data } = file;
  if (LOCKABLE.includes(native.extOf(file.name)) && kind !== 'word') { const opened = await unlock(file.name, data); if (!opened) return false; data = opened.data; }
  const plain = { name: file.name, data };
  const done = await H.busy(t('insertFile.working', { name: file.name }), () => (way === 'picture' && type !== 'pdf' ? putPicture(type, plain) : INTO[type](plain, kind, way)));
  if (done !== false) H.notify('success', t('insertFile.done', { name: file.name }));
  H.renderAll();
  return done !== false;
}

const readFile = async (f) => ({ path: f.path, name: native.baseName(f.path ?? f.file?.name), data: await native.readBase64(f) });

/** Insert → From a file: values { file: { name, data } | files, way } answer for the checks. */
export async function insertFromFile(values = null) {
  if (!typeNow()) return false;
  const list = values ? values.files ?? [values.file] : await Promise.all((await native.chooseFiles([
    { name: t('insertFile.any'), extensions: [...new Set([...native.OPEN_EXTENSIONS, ...native.PICTURE_TYPES])] }, { name: t('filter.all'), extensions: ['*'] },
  ])).map(readFile));
  let done = false;
  for (const file of list) done = (await insertFile(file, values?.way ?? null)) || done;
  return done;
}

/** Files dropped on an open document: in it, or in tabs of their own. Answers with 'insert', 'open' or null. */
export function askDrop(at) {
  return new Promise((resolve) => {
    let answered = false;
    const say = (v) => () => { answered = true; resolve(v); };
    showMenu([{ label: t('insertFile.here'), icon: 'diaFromFile', run: say('insert') }, { label: t('insertFile.tab'), icon: 'diaOpenTab', run: say('open') }], at ? { left: at.x, top: at.y } : { left: innerWidth / 2 - 100, top: innerHeight / 3 });
    const gone = setInterval(() => { if (answered) clearInterval(gone); else if (!document.querySelector('.menu-layer')) { clearInterval(gone); setTimeout(() => { if (!answered) resolve(null); }, 50); } }, 100);
  });
}
export const insertsHere = (name) => { const type = typeNow(); return Boolean(type && WAYS[type]?.[kindOfFile(name)]); };
export { readFile, WAY_ICONS };
