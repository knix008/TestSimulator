// What the extras (macros, co-editing, the AI assistant, cloud drives, sharing) need of the app: set
// once by app.js (initExtras), read by every extras module. Plus the small helpers they share.
import * as native from '../platform/native.js';

/** The app's side: filled in by initExtras(host). */
export const H = {};

export const desktop = native.desktop;
export const core = (method, args) => native.core(method, args);
export const invoke = (command, args) => native.invokeCommand(command, args);

/** The kind of a document: word | sheet | slide | pdf | diagram. */
export const typeOf = (doc) => (doc ? (doc.editor ? doc.type : 'word') : null);

/** The extension a document is saved with now (its format, or the kind's default). */
export function extOf(doc) {
  if (!doc) return 'odocx';
  if (doc.editor) return doc.format || { sheet: 'xlsx', slide: 'pptx', pdf: 'pdf', diagram: 'mdg', markdown: 'md', latex: 'tex' }[doc.type];
  return doc.format || 'odocx';
}

/** The core's format for a macro-enabled extension (the core writes the plain package). */
export const coreFormat = (ext) => ({ docm: 'docx', xlsm: 'xlsx', pptm: 'pptx', ppsm: 'ppsx', potm: 'potx' }[ext] ?? ext);
export const MACRO_ENABLED = new Set(['docm', 'xlsm', 'xlsb', 'pptm', 'ppsm', 'potm']);
/** Formats that can hold a VBA project (the binary ones too). */
export const HOLDS_VBA = new Set([...MACRO_ENABLED, 'doc', 'xls', 'ppt', 'pps', 'pot']);
/** Formats that are ZIP packages (macros can be kept in them). */
export const PACKAGES = new Set(['odocx', 'docx', 'docm', 'dotx', 'xlsx', 'xlsm', 'xlsb', 'xltx', 'pptx', 'pptm', 'potx', 'ppsx', 'ppsm', 'potm', 'odt', 'ods', 'odp', 'otp', 'hwpx']);

/** The document's bytes (base64) in `ext`, with its macros (and a kept VBA project) when the format can hold them. */
export async function docBytes(doc, ext = extOf(doc)) {
  const format = coreFormat(ext);
  let data;
  if (doc.editor) data = await doc.editor.bytes(format);
  else data = await core('export', { doc: await H.modelOf(doc), format });
  return withExtras(doc, data, ext);
}

/** The shortcut keys and quick-access buttons given to the macros of a VBA project, kept like macros of the document. */
const vbaKeys = (doc) => Object.entries(doc.vbaKeys ?? {}).filter(([, v]) => v.key || v.qat).map(([id, v]) => ({ id, name: id.slice(4), vba: id.slice(4), code: '', key: v.key ?? '', qat: Boolean(v.qat) }));

/** Adds the document's macros and its VBA project to a file written by a core. */
export async function withExtras(doc, data, ext) {
  if (!PACKAGES.has(ext) && !HOLDS_VBA.has(ext)) return data;
  const vba = HOLDS_VBA.has(ext) ? doc.vba ?? null : null;
  const macros = [...(doc.macros ?? []), ...(vba ? vbaKeys(doc) : [])];
  if (!macros.length && !vba && !doc.hadExtras) return data;
  return core('pkg.embed', { data, macros, vba, macroEnabled: MACRO_ENABLED.has(ext) });
}

/** Reads the macros and a VBA project of a package (none for other files). */
export async function extrasOf(name, data) {
  const ext = native.extOf(name);
  if (!PACKAGES.has(ext) && !HOLDS_VBA.has(ext)) return { macros: null, vba: null };
  try { return await core('pkg.extras', { data }); } catch { return { macros: null, vba: null }; }
}

/** Opens bytes as a document of the right kind in a new tab. */
export async function openBytes(name, data, extra = {}) {
  const doc = await H.openOfficeBytes(name, data);
  if (doc) Object.assign(doc, extra);
  if (doc) await H.afterOpen?.(doc, name, data);
  return doc;
}

/** Puts `data` (a file of the document's kind) in place of the document's content, as one undo step. */
export async function replaceContent(doc, name, data) {
  const type = typeOf(doc);
  if (type === 'word') {
    const model = await core('import', { name, data });
    const parts = await core('toEditor', { doc: model });
    doc.model = model;
    doc.view.doc = model;
    doc.view.load(model, parts);
    H.commitDoc(doc, 'restore');
    return;
  }
  const e = doc.editor;
  if (type === 'sheet') {
    const book = await core('sheet.open', { name, data });
    const old = e.id;
    e.load(book);
    e.renderTabs?.();
    e.refreshSize?.();
    e.draw?.();
    if (old !== book.id) core('sheet.close', { id: old }).catch(() => {});
    e.dirty = true;
    e.ctx.changed(e);
    return;
  }
  if (type === 'slide') {
    const pres = await core('slide.import', { name, data });
    e.replace('restore', pres);
    return;
  }
  if (type === 'diagram') { e.replaceDrawing(await (await import('../diagram/files.js')).openDiagram(name, data), 'restore'); return; }
  if (type === 'markdown') { await e.restore((await import('../markdown/mdfiles.js')).textOf(data)); return; }
  if (type === 'latex') { await e.restore((await import('../markdown/mdfiles.js')).textOf(data)); return; }
  if (type === 'pdf') {
    await e.inTurn(async () => {
      const pdf = await e.step('restore', () => core('pdf.replace', { id: e.doc.id, data }));
      if (pdf) e.afterChange(pdf, null);
    });
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
