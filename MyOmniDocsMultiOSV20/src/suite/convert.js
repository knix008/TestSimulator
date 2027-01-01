// One kind of file made into another, for one document or for many at once. Everything goes through
// the cores: a text document's tables become sheets and its headings slides; a workbook, a
// presentation and a PDF become text documents, and everything becomes a PDF.
import { H, core, docBytes, extOf, openBytes } from '../extras/host.js';
import * as native from '../platform/native.js';
import { typeOfName } from '../office/common.js';
import { documentPdf } from '../editor/pdfpages.js';
import { slidePng } from '../slide/picture.js';
import { plainText } from '../slide/render.js';
import { formDialog, alertDialog } from '../ui/dialog.js';
import { t, getLanguage } from '../i18n.js';
import { unlock, LOCKABLE } from '../office/lock.js';
import { openDiagram, pagesOf, shapeRows, toHtml, toSlides, writeDiagram } from '../diagram/files.js';
import { diagramPicture } from '../diagram/picture.js';
import { toCsv } from '../diagram/core/csv.js';

export const TARGETS = {
  word: ['odocx', 'docx', 'doc', 'odt', 'hwpx', 'hwp', 'rtf', 'html', 'md', 'tex', 'txt', 'epub', 'pdf', 'xlsx', 'ods', 'csv', 'pptx', 'odp'],
  sheet: ['xlsx', 'xlsb', 'xls', 'ods', 'fods', 'csv', 'tsv', 'html', 'pdf', 'docx', 'odt', 'hwpx'],
  slide: ['pptx', 'ppt', 'odp', 'potx', 'ppsx', 'pot', 'pps', 'otp', 'fodp', 'pdf', 'docx', 'odt', 'hwpx', 'md', 'txt'],
  pdf: ['docx', 'odt', 'hwpx', 'xlsx', 'ods', 'pptx', 'odp', 'txt', 'md', 'html'],
  diagram: ['mdg', 'vsdx', 'mdgt', 'pdf', 'svg', 'png', 'jpg', 'html', 'docx', 'odt', 'hwpx', 'xlsx', 'ods', 'csv', 'pptx', 'odp'],
  markdown: ['md', 'tex', 'odocx', 'docx', 'doc', 'odt', 'hwpx', 'hwp', 'rtf', 'html', 'txt', 'epub', 'pdf', 'xlsx', 'ods', 'csv', 'pptx', 'odp'],
  latex: ['pdf', 'docx', 'odocx', 'odt', 'hwpx', 'hwp', 'rtf', 'html', 'md', 'txt', 'epub', 'xlsx', 'ods', 'csv', 'pptx', 'odp'],
  picture: ['pdf', 'docx', 'pptx'],
};
const WORD = new Set(['odocx', 'docx', 'doc', 'odt', 'hwpx', 'hwp', 'rtf', 'html', 'md', 'txt', 'epub']);
const SHEET = new Set(['xlsx', 'xlsb', 'xls', 'ods', 'fods', 'csv', 'tsv']);
const SLIDE = new Set(['pptx', 'ppt', 'odp', 'potx', 'ppsx', 'pot', 'pps', 'otp', 'fodp']);
export const formatName = (ext) => (ext === 'pdf' ? 'PDF (.pdf)' : t(`format.${ext}`, null, ext.toUpperCase()));
export const kindOfFile = (name) => (native.isPicture(name) ? 'picture' : typeOfName(name));
const stemOf = (name) => String(name).replace(/\.[^.]+$/, '');
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const textB64 = (text) => native.toBase64(new TextEncoder().encode(text));
const b64Text = (data) => new TextDecoder().decode(native.fromBase64(data));

const wordOut = async (model, ext, name) => (ext === 'pdf'
  ? (await documentPdf(model, { core, settings: H.settings(), name })).data
  : core('export', { doc: model, format: ext }));

async function sheetOut(data, name, ext) {
  const book = await core('sheet.open', { name, data });
  try { return await core('sheet.save', { id: book.id, format: ext }); } finally { core('sheet.close', { id: book.id }).catch(() => {}); }
}

/** The outline of a text document: its headings are slides, what stands below them their points. */
export function outlineOf(html) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const lines = [];
  let any = false;
  const blocks = [...page.body.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li')].filter((el) => !el.closest('table') && !(el.tagName === 'P' && el.closest('li')));
  for (const el of blocks) {
    const text = (el.tagName === 'LI' ? [...el.childNodes].filter((n) => !/^(UL|OL)$/.test(n.nodeName)).map((n) => n.textContent).join('') : el.textContent).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const title = /^H[12]$/.test(el.tagName) || el.classList.contains('title');
    if (title) { lines.push(text); any = true; } else {
      if (!any) { lines.push(text); any = true; continue; }
      let depth = 1;
      for (let up = el.parentElement; up; up = up.parentElement) if (/^(UL|OL)$/.test(up.tagName)) depth += 1;
      lines.push('\t'.repeat(Math.min(5, el.tagName === 'LI' ? depth - 1 : 1)) + text);
    }
  }
  return lines.join('\n');
}

/** The tables of a text document for a workbook; without one, its paragraphs, a row each. */
export function tablesOf(html) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const tables = [...page.body.querySelectorAll('table')].filter((table) => !table.parentElement.closest('table'));
  if (tables.length) return `<html><body>${tables.map((table) => table.outerHTML).join('')}</body></html>`;
  return `<html><body><table>${[...page.body.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li')].map((el) => `<tr><td>${esc(el.textContent)}</td></tr>`).join('')}</table></body></html>`;
}

/** The slides of a presentation as the pages of a PDF: a picture each, with its words to be found and copied. */
async function slidesPdf(pres, name) {
  const width = (pres.width ?? 960) * 0.75;
  const height = (pres.height ?? 540) * 0.75;
  const pages = [];
  const images = [];
  const shown = pres.slides.filter((s) => !s.hidden);
  for (const [i, slide] of shown.entries()) {
    const url = await slidePng(pres, slide, i + 1, 1920, 'image/jpeg', 0.92);
    images.push({ data: url.split(',')[1], kind: 'jpeg' });
    const texts = [];
    for (const el of slide.elements ?? []) {
      const lines = plainText(el.text).split('\n').filter(Boolean);
      lines.forEach((line, n) => texts.push({ op: 'text', font: 0, size: 12, color: '#000000', hidden: true, y: ((el.y ?? 0) * 0.75) + 14 * (n + 1), words: [[line, (el.x ?? 0) * 0.75, Math.max(10, (el.w ?? 100) * 0.75)]] }));
    }
    pages.push({ width, height, ops: [{ op: 'image', image: i, x: 0, y: 0, w: width, h: height }, ...texts], links: [] });
  }
  return core('pdf.compose', { fonts: [{ faces: [], bold: false, italic: false }], images, pages, outline: [], meta: { title: stemOf(name), author: pres.meta?.author ?? '' }, lang: getLanguage() });
}

/** The pages of a diagram as the pages of a PDF, each as large as what is drawn on it. */
export async function diagramPdf(drawing) {
  const pages = [];
  for (const page of pagesOf(drawing)) { const p = await diagramPicture(drawing, page, { language: getLanguage() }); pages.push({ data: p.src.split(',')[1], kind: 'png', width: p.width * 0.75, height: p.height * 0.75 }); }
  return core('pdf.fromImages', { pages });
}

export async function slidesHtml(pres) {
  const outline = await core('slide.outline', { pres });
  return outline.map((s, i) => {
    const notes = pres.slides[s.slide ?? i]?.notes;
    const note = typeof notes === 'string' ? notes : plainText(notes);
    const items = (s.body ?? []).map((line) => `<p style="margin-left:${(/^\t*/.exec(line)[0].length) * 18}pt">• ${esc(line.trim())}</p>`).join('');
    return `<h1>${esc(s.title || `${t('compareTool.slide')} ${i + 1}`)}</h1>${items}${note ? `<p><em>${esc(note)}</em></p>` : ''}`;
  }).join('');
}

/**
 * A file in another format: (name, base64, extension) → base64. Any of TARGETS[kind].
 * (A LaTeX file may need others beside it: `from` says where it is, { path }, or which open document it is, { doc }.)
 * Throws what the cores throw.
 */
export async function convertBytes(name, data, ext, from = {}) {
  const kind = kindOfFile(name);
  const lang = getLanguage();
  if (!TARGETS[kind]?.includes(ext)) throw new Error(t('convert.cannot', { from: native.extOf(name), to: ext }));
  if (kind === 'sheet' || kind === 'slide') {
    if (LOCKABLE.includes(native.extOf(name))) { const opened = await unlock(name, data); if (!opened) throw new Error(t('convert.locked')); data = opened.data; }
  }
  if (kind === 'latex') {
    const desk = H.latexDesk();
    const given = { name, bytes: native.fromBase64(data), ...from };
    const own = async (format) => native.toBase64(await desk.convert(given, format));
    if (['docx', 'html', 'md', 'txt'].includes(ext) || (ext === 'pdf' && native.desktop)) return own(ext);
    return convertBytes(`${stemOf(name)}.docx`, await own('docx'), ext);
  }
  if (kind === 'word' || kind === 'markdown') {
    let model;
    try { model = await core('import', { name, data }); } catch (error) {
      if (!String(error?.message ?? error).includes('PASSWORD')) throw error;
      const v = await formDialog({ title: t('encrypt.openTitle'), icon: 'fileLock', note: name, fields: [{ id: 'password', label: t('encrypt.password'), icon: 'fileLock', type: 'password', value: '', autofocus: true }] });
      if (!v) throw new Error(t('convert.locked'));
      model = await core('import', { name, data, password: v.password });
    }
    if (ext === 'tex') {
      const text = kind === 'markdown' ? b64Text(data) : b64Text(await core('export', { doc: model, format: 'md' }));
      return textB64((await H.latexDesk().texOf(text, { whole: true, title: model.meta?.title || stemOf(name) })).text);
    }
    if (WORD.has(ext) || ext === 'pdf') return wordOut(model, ext, name);
    const html = b64Text(await core('export', { doc: model, format: 'html' }));
    if (SHEET.has(ext)) return sheetOut(textB64(tablesOf(html)), `${stemOf(name)}.html`, ext);
    const pres = await core('slide.fromOutline', { text: outlineOf(html) || stemOf(name), lang });
    return core('slide.export', { pres, format: ext });
  }
  if (kind === 'sheet') {
    if (SHEET.has(ext) || ext === 'html') return sheetOut(data, name, ext);
    const html = b64Text(await sheetOut(data, name, 'html'));
    const model = await core('fromHtml', { html });
    model.meta.title ||= stemOf(name);
    return wordOut(model, ext, name);
  }
  if (kind === 'slide') {
    const pres = await core('slide.import', { name, data });
    if (SLIDE.has(ext)) return core('slide.export', { pres, format: ext });
    if (ext === 'pdf') return slidesPdf(pres, name);
    return wordOut(await core('fromHtml', { html: await slidesHtml(pres) }), ext, name);
  }
  if (kind === 'pdf') {
    const doc = await core('pdf.open', { name, data });
    try {
      if (SHEET.has(ext)) { const made = await core('pdf.toXlsx', { id: doc.id, lang }); return ext === 'xlsx' ? made : sheetOut(made, 'a.xlsx', ext); }
      if (SLIDE.has(ext)) { const made = await core('pdf.toPptx', { id: doc.id, lang }); return ext === 'pptx' ? made : core('slide.export', { pres: await core('slide.import', { name: 'a.pptx', data: made }), format: ext }); }
      if (ext === 'txt') return textB64((await core('pdf.toText', { id: doc.id })).join('\n\n'));
      const made = await core('pdf.toDoc', { id: doc.id, lang });
      return wordOut(typeof made === 'string' ? await core('import', { name: 'a.docx', data: made }) : made.doc ?? made, ext, name);
    } finally { core('pdf.close', { id: doc.id }).catch(() => {}); }
  }
  if (kind === 'diagram') {
    const drawing = await openDiagram(name, data);
    const pages = pagesOf(drawing);
    if (['mdg', 'vsdx', 'mdgt', 'svg', 'png', 'jpg', 'html'].includes(ext)) return writeDiagram({ drawing, page: () => pages[0] }, ext);
    if (SHEET.has(ext)) return sheetOut(textB64(toCsv(shapeRows(drawing))), `${stemOf(name)}.csv`, ext);
    if (SLIDE.has(ext)) return core('slide.export', { pres: toSlides(drawing, await core('slide.new', { lang })), format: ext });
    if (ext === 'pdf') return diagramPdf(drawing);
    return wordOut(await core('fromHtml', { html: await toHtml(drawing) }), ext, name);
  }
  // A picture: on a page of its size, in a document or on a slide.
  const url = await native.readPictureUrl({ file: new File([native.fromBase64(data)], name, { type: native.pictureMime(name) }) });
  if (ext === 'docx') return core('export', { doc: await core('fromHtml', { html: `<p><img src="${url}" alt="${esc(stemOf(name))}"></p>` }), format: 'docx' });
  const { imagePage } = await import('../pdf/pdfui.js');
  const pdf = await core('pdf.fromImages', { pages: [await imagePage(new File([native.fromBase64(data)], name, { type: native.pictureMime(name) }))] });
  return ext === 'pdf' ? pdf : convertBytes(`${stemOf(name)}.pdf`, pdf, ext);
}

/** File → Convert to another kind: the document as it is now, opened in the new format. */
export async function convertDocument(ext = null, doc = H.activeDoc()) {
  if (!doc) return null;
  const from = extOf(doc);
  const kind = doc.editor ? doc.type : 'word';
  if (!ext) {
    const list = TARGETS[kind].filter((x) => x !== from);
    const v = await formDialog({ title: t('cmd.app.convert'), icon: 'convertKind', note: t('convert.note'), fields: [
      { id: 'ext', label: t('convert.to'), icon: 'exportFile', type: 'select', value: { word: 'pdf', sheet: 'docx', slide: 'docx', pdf: 'docx', diagram: 'pdf', markdown: 'pdf', latex: 'pdf' }[kind], options: list.map((x) => [x, formatName(x)]) },
    ] });
    if (!v) return null;
    ext = v.ext;
  }
  const name = `${stemOf(doc.name)}.${ext}`;
  // To LaTeX: a document of its own, with the pictures as files.
  if (ext === 'tex') {
    const pictures = kind === 'markdown' ? new Map([...await doc.editor.named()].filter(([, p]) => p)) : null;
    const text = kind === 'markdown' ? doc.editor.text : b64Text(await docBytes(doc, 'md'));
    const made = await H.busy(t('convert.working', { name }), () => H.latexDesk().fromMarkdown(text, stemOf(doc.name), pictures));
    if (made) H.notify('success', t('convert.done', { name }));
    return made;
  }
  const data = await H.busy(t('convert.working', { name }), async () => convertBytes(`${stemOf(doc.name)}.${from}`, await docBytes(doc, from), ext, kind === 'latex' ? { doc: doc.editor.doc } : {}));
  const made = await openBytes(name, data, { name, format: null });
  if (made) { H.notify('success', t('convert.done', { name })); }
  return made;
}

// ───────────────────────── many files

const KINDS = { word: ['wordFile', 'filter.word'], sheet: ['sheetFile', 'filter.sheet'], slide: ['slideFile', 'filter.slide'], pdf: ['pdfFile', 'convert.pdfs'], diagram: ['diagramFile', 'filter.diagram'], markdown: ['mdFile', 'filter.markdown'], latex: ['texFile', 'filter.latex'], picture: ['picture', 'filter.pictures'] };

async function chooseMany() {
  return native.chooseFiles([{ name: t('filter.documents'), extensions: native.OPEN_EXTENSIONS }, { name: t('filter.all'), extensions: ['*'] }]);
}

/** A name that no file of the folder has yet: "a.pdf", "a (2).pdf" … */
async function freePath(folder, name) {
  const slash = folder.includes('\\') ? '\\' : '/';
  const stem = stemOf(name);
  const ext = native.extOf(name);
  for (let n = 1; n < 1000; n += 1) {
    const path = `${folder}${/[\\/]$/.test(folder) ? '' : slash}${n === 1 ? name : `${stem} (${n}).${ext}`}`;
    const [there] = await native.pathsExist([path]);
    if (!there) return path;
  }
  throw new Error(name);
}

/**
 * Tools → Convert many files: `values` { files, formats: { kind: ext }, folder } answer for the checks.
 * → { done: [{ from, name, path?, data? }], failed: [{ from, error }] }
 */
export async function batchConvert(values = null) {
  const files = values?.files ?? await chooseMany();
  if (!files.length) return null;
  const nameOf = (f) => native.baseName(f.path ?? f.file?.name);
  const kinds = [...new Set(files.map((f) => kindOfFile(nameOf(f))))];
  let formats = values?.formats;
  let folder = values?.folder ?? '';
  if (!formats) {
    const usual = { word: 'pdf', sheet: 'pdf', slide: 'pdf', pdf: 'docx', diagram: 'pdf', markdown: 'pdf', latex: 'pdf', picture: 'pdf' };
    const v = await formDialog({ title: t('cmd.app.batchConvert'), icon: 'batchConvert', width: 560, labelWidth: 200, note: t(native.desktop ? 'convert.batchNote' : 'convert.batchNoteWeb'), ok: t('convert.start'), fields: [
      { id: 'n', label: t('convert.files'), icon: 'file', type: 'info', value: t('convert.count', { n: files.length }) },
      ...kinds.map((k) => ({ id: k, label: t(KINDS[k][1]), icon: KINDS[k][0], type: 'select', value: usual[k], options: TARGETS[k].map((x) => [x, formatName(x)]) })),
      ...(native.desktop ? [{ id: 'where', label: t('convert.where'), icon: 'folderOpen', type: 'select', value: 'same', options: [['same', t('convert.sameFolder')], ['choose', t('convert.chooseFolder')]] }] : []),
    ] });
    if (!v) return null;
    formats = v;
    if (v.where === 'choose') { folder = await native.chooseFolder() ?? ''; if (!folder) return null; }
  }
  const done = [];
  const failed = [];
  for (const [i, file] of files.entries()) {
    const from = nameOf(file);
    const ext = formats[kindOfFile(from)];
    try {
      const name = `${stemOf(from)}.${ext}`;
      const data = await H.busy(t('convert.progress', { n: i + 1, total: files.length, name: from }), async () => convertBytes(from, await native.readBase64(file), ext, file.path && !file.file ? { path: file.path } : {}));
      if (native.desktop && file.path && !file.file) {
        const path = await freePath(folder || native.dirOf(file.path), name);
        await native.writeBase64({ path }, data, ext);
        done.push({ from, name: native.baseName(path), path });
      } else {
        if (!values) native.download(name, native.fromBase64(data));
        done.push({ from, name, data });
      }
    } catch (error) { failed.push({ from, error: String(error?.message ?? error) }); }
  }
  if (!values) {
    await alertDialog({ title: t('cmd.app.batchConvert'), icon: 'batchConvert', message: t('convert.report', { n: done.length, failed: failed.length }),
      detail: [...done.map((d) => `✓ ${d.from} → ${d.name}`), ...failed.map((f) => `✕ ${f.from}: ${f.error}`)].join('\n'), error: !done.length && failed.length > 0 });
  }
  return { done, failed };
}

/**
 * File → Print many files: each is made into pages, and all of them go to one print window —
 * one job, one choice of printer. → the number of pages (null: cancelled)
 */
export async function batchPrint(values = null) {
  const files = values?.files ?? await chooseMany();
  if (!files.length) return null;
  const failed = [];
  const parts = [];
  for (const [i, file] of files.entries()) {
    const from = native.baseName(file.path ?? file.file?.name);
    try {
      const data = await native.readBase64(file);
      parts.push({ name: from, data: await H.busy(t('convert.progress', { n: i + 1, total: files.length, name: from }), () => (kindOfFile(from) === 'pdf' ? data : convertBytes(from, data, 'pdf', file.path && !file.file ? { path: file.path } : {}))) });
    } catch (error) { failed.push(`✕ ${from}: ${String(error?.message ?? error)}`); }
  }
  if (!parts.length) { await alertDialog({ title: t('cmd.app.batchPrint'), message: t('convert.report', { n: 0, failed: failed.length }), detail: failed.join('\n'), error: true }); return null; }
  if (failed.length) H.notify('warning', t('convert.skipped', { n: failed.length }));
  const sections = [];
  let page = null;
  for (const part of parts) {
    const doc = await core('pdf.open', { name: part.name, data: part.data });
    try {
      for (const [n, p] of doc.pages.entries()) {
        const picture = await H.busy(t('notice.preparingPrint'), () => core('pdf.render', { id: doc.id, page: n, scale: 2 }));
        const url = pictureUrl(picture);
        const mm = [(p.width / 72) * 25.4, (p.height / 72) * 25.4];
        page ??= { width: mm[0], height: mm[1], margins: [0, 0, 0, 0] };
        sections.push(`<section><img src="${url}" alt="${esc(part.name)} ${n + 1}"></section>`);
      }
    } finally { core('pdf.close', { id: doc.id }).catch(() => {}); }
  }
  const css = `html, body { margin: 0; background: #fff; } section { break-after: page; display: flex; align-items: center; justify-content: center; width: 100%; height: ${(page.height - 0.6).toFixed(2)}mm; overflow: hidden; } section:last-child { break-after: auto; } img { max-width: 100%; max-height: 100%; display: block; }`;
  const job = { kind: 'document', html: `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${sections.join('')}</body></html>`, title: t('convert.printTitle', { n: parts.length }), page };
  if (values?.job) return { job, pages: sections.length, files: parts.length };
  await H.openPrint(job);
  return sections.length;
}
const pictureUrl = (p) => `data:image/png;base64,${p.png}`;
