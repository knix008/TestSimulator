// The PDF editor's commands, menus, tool bars, panels and dialogs.
import { PdfEditor, ANNOT_TOOLS, TOOL_COLORS, FIELD_TOOLS, EDIT_TOOLS, randomB64, foreignText } from './pdfeditor.js';
import { sidePanel, bottomPanel, bottomEmpty, section, row, num, text, area, select, color, toggle, buttons, actions, empty } from '../office/panel.js';
import { swatchMenu, bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { formDialog, confirmDialog, openDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { desktop } from '../platform/native.js';
import { checkSignatures, keepValidation, revocationSummary, revocationDetails, fetchTimestamp } from './revocation.js';

export const PDF_FORMATS = [
  { id: 'pdf', name: 'PDF (.pdf)', key: 'format.pdf', extensions: ['pdf'] },
  { id: 'txt', name: 'Text (.txt)', key: 'format.txt', extensions: ['txt'] },
];

const TOOL_ICONS = { select: 'pdfSelect', hand: 'pdfHand', highlight: 'highlight', underline: 'underline', strikeout: 'strike', squiggly: 'pdfSquiggly', note: 'pdfNote', freeText: 'pdfFreeText', ink: 'pdfInk', square: 'pdfSquare', circle: 'pdfCircle', line: 'slLine', arrow: 'slArrow', stamp: 'pdfStamp', redact: 'pdfRedact', eraser: 'pdfEraser',
  textField: 'pdfTextField', checkBox: 'pdfCheckBox', radioButton: 'pdfRadio', dropDown: 'pdfDropDown', listBox: 'pdfListBox', signatureField: 'pdfSigField',
  editText: 'pdfEditText', editImage: 'pdfPickImage', link: 'pdfLink', place: 'pdfSignHere', sign: 'pdfSign' };
const FIELD_ICONS = { text: 'pdfTextField', checkbox: 'pdfCheckBox', radio: 'pdfRadio', combo: 'pdfDropDown', list: 'pdfListBox', signature: 'pdfSigField' };
/** Certificates for signing: PKCS #12 files (password-protected) kept in the app's storage. */
const CERT_KEY = 'myomnidocs.pdf.certificates';
const certStore = () => globalThis.__pdfCertStore ?? globalThis.localStorage;
export function loadCerts() { try { return JSON.parse(certStore().getItem(CERT_KEY) ?? '[]'); } catch { return []; } }
function saveCerts(list) { certStore().setItem(CERT_KEY, JSON.stringify(list)); }
/** Certificates the user trusts (DER, base64): signatures that lead to one of them count as trusted. */
const TRUST_KEY = 'myomnidocs.pdf.trusted';
export function loadTrusted() { try { return JSON.parse(certStore().getItem(TRUST_KEY) ?? '[]'); } catch { return []; } }
function saveTrusted(list) { certStore().setItem(TRUST_KEY, JSON.stringify(list)); }
/** The time-stamp server last used for signing. */
const TSA_KEY = 'myomnidocs.pdf.timestampServer';
/** Fonts chosen in the browser are kept here, so they need not be chosen again. */
const FONT_CACHE = 'myomnidocs-fonts';
const PDFA_CODES = ['metadata', 'infoMismatch', 'outputIntent', 'fontNotEmbedded', 'javascript', 'forbiddenAction', 'embeddedFiles', 'optionalContent', 'externalStream', 'lzw', 'postscript', 'interpolate', 'alternates', 'transfer', 'blendMode', 'annotationFlags', 'annotationAppearance', 'deviceCmyk'];
function bytesB64(bytes) { let s = ''; for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode(...bytes.subarray(k, k + 0x8000)); return btoa(s); }
const b64Bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const STAMPS = ['approved', 'rejected', 'draft', 'confidential', 'final', 'reviewed', 'void', 'urgent'];
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

/** "1-3, 5, 8-" → zero-based page indexes. */
export function parsePages(value, count) {
  const out = new Set();
  for (const part of String(value ?? '').split(/[,\s]+/).filter(Boolean)) {
    const m = /^(\d*)\s*-\s*(\d*)$/.exec(part);
    if (m) { const a = m[1] ? Number(m[1]) : 1; const b = m[2] ? Number(m[2]) : count; for (let p = Math.max(1, a); p <= Math.min(count, b); p += 1) out.add(p - 1); }
    else if (/^\d+$/.test(part)) { const p = Number(part); if (p >= 1 && p <= count) out.add(p - 1); }
  }
  return [...out].sort((a, b) => a - b);
}

export function pdfKind(app) {
  const ed = () => app.activeEditor('pdf');
  const has = () => Boolean(ed());
  const C = (label, glyph, run, extra = {}) => ({ label, icon: glyph, run, enabled: has, ...extra });
  const panelState = app.panelState('pdf', { left: 'thumbs', right: 'props', bottom: 'found' });
  const setTool = (tool) => { const e = ed(); if (!e) return; e.setTool(tool); app.refresh(); };
  const pagesArg = () => [ed().page];

  const toolCommands = Object.fromEntries([...ANNOT_TOOLS, ...Object.keys(FIELD_TOOLS), ...EDIT_TOOLS].map((tool) => [`pdf.tool.${tool}`, C(`pdf.tool.${tool}`, TOOL_ICONS[tool], () => setTool(ed().tool === tool && tool !== 'select' ? 'select' : tool), { checked: () => has() && ed().tool === tool, key: { select: 'V', hand: 'H' }[tool] ? undefined : undefined })]));

  const commands = {
    ...toolCommands,
    'pdf.toolColor': C('pdf.toolColor', 'textColor', () => { const e = ed(); const tool = TOOL_COLORS[e.tool] ? e.tool : 'highlight'; swatchMenu(app.anchor('pdf.toolColor'), (c) => { if (!c) return; e.toolColor[tool] = c; if (e.selectedAnnot) e.updateAnnot({ ...e.selectedAnnot, color: c }); app.refresh(); }, { current: e.toolColor[tool] }); }),
    'pdf.strokeWidth': C('pdf.strokeWidth', 'lineWeight', () => showMenu([1, 2, 3, 4, 6, 8, 12].map((w) => ({ label: `${w} pt`, icon: 'lineWeight', checked: ed().strokeWidth === w ? true : undefined, run: () => { ed().strokeWidth = w; } })), app.anchor('pdf.strokeWidth'))),
    // pages
    'pdf.firstPage': C('pdf.firstPage', 'pageFirst', () => ed().go(0), { key: 'Ctrl+Home' }),
    'pdf.prevPage': C('pdf.prevPage', 'pagePrev', () => ed().go(ed().page - 1)),
    'pdf.nextPage': C('pdf.nextPage', 'pageNext', () => ed().go(ed().page + 1)),
    'pdf.lastPage': C('pdf.lastPage', 'pageLast', () => ed().go(ed().pageCount - 1), { key: 'Ctrl+End' }),
    'pdf.goToPage': C('pdf.goToPage', 'goTo', async () => { const v = await formDialog({ title: t('pdf.goToPage'), icon: 'goTo', fields: [{ id: 'page', label: t('pdf.page'), icon: 'goTo', type: 'number', value: ed().page + 1, min: 1, max: ed().pageCount, autofocus: true }] }); if (v) ed().go(Number(v.page) - 1); }, { key: 'Ctrl+G' }),
    'pdf.rotateRight': C('pdf.rotateRight', 'rotateRight', () => ed().edit('rotate', [{ op: 'rotate', pages: selectedPages(), angle: 90 }]), { key: 'Ctrl+Shift+=' }),
    'pdf.rotateLeft': C('pdf.rotateLeft', 'rotateLeft', () => ed().edit('rotate', [{ op: 'rotate', pages: selectedPages(), angle: 270 }]), { key: 'Ctrl+Shift+-' }),
    'pdf.rotate180': C('pdf.rotate180', 'rotate180', () => ed().edit('rotate', [{ op: 'rotate', pages: selectedPages(), angle: 180 }])),
    'pdf.deletePage': C('pdf.deletePage', 'pageDelete', () => deletePages()),
    'pdf.insertBlank': C('pdf.insertBlank', 'pageAdd', () => { const e = ed(); const p = e.doc.pages[e.page]; e.edit('insertBlank', [{ op: 'insertBlank', at: e.page + 1, width: p.width, height: p.height }]); }),
    'pdf.insertPdf': C('pdf.insertPdf', 'pdfInsertFile', () => insertPdf()),
    'pdf.insertImages': C('pdf.insertImages', 'picture', () => insertImages()),
    'pdf.duplicatePage': C('pdf.duplicatePage', 'pageDuplicate', () => ed().edit('duplicate', [{ op: 'duplicate', page: ed().page }])),
    'pdf.movePageUp': C('pdf.movePageUp', 'pageMoveUp', () => movePage(-1)),
    'pdf.movePageDown': C('pdf.movePageDown', 'pageMoveDown', () => movePage(1)),
    'pdf.extract': C('pdf.extract', 'pdfExtract', () => extractDialog()),
    'pdf.split': C('pdf.split', 'pdfSplit', () => splitDialog()),
    'pdf.merge': C('pdf.merge', 'pdfMerge', () => mergeDialog(), { enabled: () => true }),
    'pdf.crop': C('pdf.crop', 'crop', () => cropDialog()),
    'pdf.watermark': C('pdf.watermark', 'pdfWatermark', () => watermarkDialog()),
    'pdf.pageNumbers': C('pdf.pageNumbers', 'slNumber', () => pageNumbersDialog()),
    'pdf.properties': C('pdf.properties', 'docProps', () => propertiesDialog()),
    'pdf.exportText': C('pdf.exportText', 'textFile', () => app.saveAs?.('txt')),
    'pdf.exportImage': C('pdf.exportImage', 'pdfExportImage', () => exportImage()),
    'pdf.toWord': C('pdf.toWord', 'wordFile', () => toWord()),
    'pdf.fitWidth': C('pdf.fitWidth', 'pdfFitWidth', () => ed().setZoom('width'), { checked: () => has() && ed().fit === 'width' }),
    'pdf.fitPage': C('pdf.fitPage', 'pdfFitPage', () => ed().setZoom('page'), { checked: () => has() && ed().fit === 'page' }),
    'pdf.findNext': C('pdf.findNext', 'chevronDown', () => ed().showFound(ed().foundIndex + 1), { key: 'F3' }),
    'pdf.findPrev': C('pdf.findPrev', 'chevronUp', () => ed().showFound(ed().foundIndex - 1), { key: 'Shift+F3' }),
    'pdf.editAnnot': C('pdf.editAnnot', 'edit', () => { const e = ed(); if (e.selectedAnnot) editAnnot(e, e.selectedAnnot); }, { enabled: () => has() && Boolean(ed().selectedAnnot) }),
    'pdf.deleteAnnot': C('pdf.deleteAnnot', 'trash', () => { const e = ed(); if (e.selectedAnnot) e.removeAnnot(e.selectedAnnot); }, { enabled: () => has() && Boolean(ed().selectedAnnot) }),
    // forms
    'pdf.highlightFields': C('pdf.highlightFields', 'pdfFieldsOn', () => { const e = ed(); e.setShowFields(!e.showFields); app.refresh(); }, { checked: () => has() && ed().showFields }),
    'pdf.fieldProps': C('pdf.fieldProps', 'pdfFieldProps', () => fieldPropsDialog(), { enabled: () => has() && Boolean(selectedField()) }),
    'pdf.deleteField': C('pdf.deleteField', 'pdfFieldDelete', () => { const f = selectedField(); if (f) { ed().selectedField = null; return ed().edit('removeField', [{ op: 'removeField', name: f.name }]); } return undefined; }, { enabled: () => has() && Boolean(selectedField()) }),
    'pdf.resetForm': C('pdf.resetForm', 'pdfFormReset', () => ed().edit('resetForm', [{ op: 'resetFields' }]), { enabled: () => has() && ed().fields.length > 0 }),
    'pdf.flattenForm': C('pdf.flattenForm', 'pdfFlatten', () => flattenForm(), { enabled: () => has() && ed().fields.some((f) => f.type !== 'signature') }),
    // signatures
    'pdf.signHere': C('pdf.signHere', 'pdfSignHere', () => signHereDialog()),
    'pdf.sign': C('pdf.sign', 'pdfSign', () => startSign()),
    'pdf.signatures': C('pdf.signatures', 'pdfSigCheck', () => showSignatures()),
    'pdf.checkAgain': C('pdf.checkAgain', 'pdfCheckAgain', () => checkAgain()),
    'pdf.keepValidation': C('pdf.keepValidation', 'pdfKeepValidation', () => keepValidationData()),
    'pdf.certificates': C('pdf.certificates', 'pdfCerts', () => certificatesDialog(), { enabled: () => true }),
    'pdf.createCertificate': C('pdf.createCertificate', 'pdfCertNew', () => createCertificate(), { enabled: () => true }),
    'pdf.importCertificate': C('pdf.importCertificate', 'pdfCertImport', () => importCertificate(), { enabled: () => true }),
    // protection, recognition, conversion, page tools
    'pdf.protect': C('pdf.protect', 'pdfProtect', () => protectDialog()),
    'pdf.removeProtection': C('pdf.removeProtection', 'pdfUnprotect', () => { const e = ed(); e.protection = null; e.dirty = true; e.ctx.changed(e); app.notify('success', t('pdf.protect.removed')); }, { enabled: () => has() && Boolean(ed().protection) }),
    'pdf.ocr': C('pdf.ocr', 'pdfOcr', () => ocrDialog()),
    'pdf.toSheet': C('pdf.toSheet', 'sheetFile', () => toSheet()),
    'pdf.toSlides': C('pdf.toSlides', 'slideFile', () => toSlides()),
    'pdf.addImage': C('pdf.addImage', 'pdfAddImage', () => addImage()),
    'pdf.replaceImage': C('pdf.replaceImage', 'pdfReplaceImage', () => replaceImage(), { enabled: () => has() && Boolean(ed().selectedImage) }),
    'pdf.deleteImage': C('pdf.deleteImage', 'pdfDeleteImage', () => { const e = ed(); const im = e.selectedImage; return im ? e.edit('removeImage', [{ op: 'removeImage', page: im.page, name: im.name }]) : undefined; }, { enabled: () => has() && Boolean(ed().selectedImage) }),
    'pdf.headerFooter': C('pdf.headerFooter', 'pdfHeaderFooter', () => headerFooterDialog()),
    'pdf.bates': C('pdf.bates', 'pdfBates', () => batesDialog()),
    'pdf.compare': C('pdf.compare', 'pdfCompare', () => compareWith()),
    'pdf.optimize': C('pdf.optimize', 'pdfOptimize', () => optimizeDialog()),
    'pdf.saveArchive': C('pdf.saveArchive', 'pdfArchive', () => saveArchive()),
    'pdf.checkArchive': C('pdf.checkArchive', 'pdfArchiveCheck', () => checkArchive()),
    'pdf.addFont': C('pdf.addFont', 'pdfFont', () => chooseFont(''), { enabled: () => true }),
    'pdf.trustedCerts': C('pdf.trustedCerts', 'pdfTrust', () => trustedDialog(), { enabled: () => true }),
  };

  const selectedField = () => { const e = ed(); return e?.fields.find((f) => f.name === e.selectedField) ?? null; };

  const selectedPages = () => {
    const set = panelState.picked?.size ? [...panelState.picked] : pagesArg();
    return set.filter((p) => p < ed().pageCount);
  };

  async function deletePages() {
    const e = ed();
    const pages = selectedPages();
    if (pages.length >= e.pageCount) { app.notify('warning', t('pdf.lastPage.cannotDelete')); return; }
    if (!(await confirmDialog({ title: t('pdf.deletePage'), message: t('pdf.deleteConfirm', { n: pages.length }), icon: 'pageDelete', danger: true }))) return;
    panelState.picked = new Set();
    await e.edit('deletePages', [{ op: 'delete', pages }]);
  }

  async function movePage(dir) {
    const e = ed();
    const from = e.page; const to = from + dir;
    if (to < 0 || to >= e.pageCount) return;
    const order = [...Array(e.pageCount).keys()];
    [order[from], order[to]] = [order[to], order[from]];
    await e.edit('reorder', [{ op: 'reorder', order }]);
    e.go(to);
  }

  async function reorderTo(from, to) {
    const e = ed();
    const order = [...Array(e.pageCount).keys()];
    const [p] = order.splice(from, 1);
    order.splice(to, 0, p);
    await e.edit('reorder', [{ op: 'reorder', order }]);
    e.go(to);
  }

  async function insertPdf() {
    const file = await app.chooseFile?.(['pdf']);
    if (!file) return;
    const e = ed();
    await e.edit('insertPdf', [{ op: 'insertPdf', at: e.page + 1, data: file.data }]);
  }

  async function insertImages() {
    const file = await app.choosePicture();
    if (!file) return;
    const e = ed();
    const page = await imagePage(file);
    const pdf = await app.core('pdf.fromImages', { pages: [page] });
    await e.edit('insertImages', [{ op: 'insertPdf', at: e.page + 1, data: pdf }]);
  }

  async function extractDialog() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.extract'), icon: 'pdfExtract', fields: [{ id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: panelState.picked?.size ? [...panelState.picked].map((p) => p + 1).join(',') : `${e.page + 1}`, placeholder: '1-3, 5', autofocus: true }] });
    if (!v) return;
    const pages = parsePages(v.pages, e.pageCount);
    if (!pages.length) return;
    const data = await app.core('pdf.extract', { id: e.doc.id, pages });
    await app.openBytes?.(`${baseName(app.activeName?.() ?? 'document')}-${t('pdf.extracted')}.pdf`, data);
  }

  async function splitDialog() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.split'), icon: 'pdfSplit', fields: [
      { id: 'mode', label: t('pdf.splitMode'), icon: 'pdfSplit', type: 'select', value: 'every', options: [['every', t('pdf.split.every')], ['ranges', t('pdf.split.ranges')]] },
      { id: 'n', label: t('pdf.split.pagesEach'), icon: 'pagesPanel', type: 'number', value: 1, min: 1, max: e.pageCount },
      { id: 'ranges', label: t('pdf.split.rangesLabel'), icon: 'pagesPanel', value: '', placeholder: '1-3; 4-6; 7-' },
    ] });
    if (!v) return;
    let ranges = [];
    if (v.mode === 'every') { const n = Math.max(1, Number(v.n) || 1); for (let p = 0; p < e.pageCount; p += n) ranges.push([p, Math.min(e.pageCount - 1, p + n - 1)]); }
    else ranges = String(v.ranges).split(';').map((part) => parsePages(part, e.pageCount)).filter((l) => l.length).map((l) => [l[0], l[l.length - 1]]);
    if (!ranges.length) return;
    const files = await app.core('pdf.split', { id: e.doc.id, ranges });
    const folder = await app.chooseFolder?.();
    if (!folder) { for (const [i, data] of files.entries()) await app.openBytes?.(`${baseName(app.activeName?.() ?? 'document')}-${i + 1}.pdf`, data); return; }
    for (const [i, data] of files.entries()) await app.writeFile?.(`${folder}/${baseName(app.activeName?.() ?? 'document')}-${i + 1}.pdf`, data);
    app.notify('success', t('pdf.splitDone', { n: files.length }));
  }

  async function mergeDialog() {
    const files = await app.chooseFiles?.(['pdf']);
    if (!files?.length) return;
    const list = [];
    const e = ed();
    if (e) list.push(await app.core('pdf.bytes', { id: e.doc.id }));
    list.push(...files.map((f) => f.data));
    if (list.length < 2) return;
    const data = await app.core('pdf.merge', { files: list });
    await app.openBytes?.(`${t('pdf.merged')}.pdf`, data);
  }

  async function cropDialog() {
    const e = ed();
    const p = e.doc.pages[e.page];
    const v = await formDialog({ title: t('pdf.crop'), icon: 'crop', fields: [
      { id: 'top', label: t('page.marginTop'), icon: 'margins', type: 'number', value: 0, min: 0, max: p.height / 2, unit: 'pt' },
      { id: 'bottom', label: t('page.marginBottom'), icon: 'margins', type: 'number', value: 0, min: 0, max: p.height / 2, unit: 'pt' },
      { id: 'left', label: t('page.marginLeft'), icon: 'margins', type: 'number', value: 0, min: 0, max: p.width / 2, unit: 'pt' },
      { id: 'right', label: t('page.marginRight'), icon: 'margins', type: 'number', value: 0, min: 0, max: p.width / 2, unit: 'pt' },
      { id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: `${e.page + 1}`, placeholder: '1-3, 5' },
    ] });
    if (!v) return;
    const pages = parsePages(v.pages, e.pageCount);
    const n = (k) => Math.max(0, Number(v[k]) || 0);
    await e.edit('crop', [{ op: 'crop', pages, box: [n('left'), n('top'), p.width - n('left') - n('right'), p.height - n('top') - n('bottom')] }]);
  }

  async function watermarkDialog() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.watermark'), icon: 'pdfWatermark', fields: [
      { id: 'text', label: t('pdf.watermarkText'), icon: 'textTool', value: t('pdf.watermarkDefault'), autofocus: true },
      { id: 'size', label: t('sheet.fmt.size'), icon: 'fontUp', type: 'number', value: 60, min: 6, max: 300, unit: 'pt' },
      { id: 'color', label: t('slide.color'), icon: 'textColor', type: 'color', value: '#c00000' },
      { id: 'opacity', label: t('pdf.opacity'), icon: 'opacity', type: 'number', value: 25, min: 5, max: 100, unit: '%' },
      { id: 'angle', label: t('slide.angle'), icon: 'rotateRight', type: 'number', value: 45, min: -90, max: 90, unit: '°' },
      { id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: '', placeholder: t('pdf.allPages') },
    ] });
    if (!v?.text) return;
    const pages = v.pages ? parsePages(v.pages, e.pageCount) : undefined;
    await e.edit('watermark', [{ op: 'watermark', text: v.text, size: Number(v.size) || 60, color: v.color || '#c00000', opacity: (Number(v.opacity) || 25) / 100, angle: Number(v.angle) || 0, pages }]);
  }

  async function pageNumbersDialog() {
    const e = ed();
    const positions = ['bottomCenter', 'bottomRight', 'bottomLeft', 'topCenter', 'topRight', 'topLeft'];
    const v = await formDialog({ title: t('pdf.pageNumbers'), icon: 'slNumber', fields: [
      { id: 'format', label: t('pdf.numberFormat'), icon: 'slNumber', value: '{n} / {total}' },
      { id: 'position', label: t('pdf.position'), icon: 'position', type: 'select', value: 'bottomCenter', options: positions.map((p) => [p, t(`pdf.pos.${p}`)]) },
      { id: 'size', label: t('sheet.fmt.size'), icon: 'fontUp', type: 'number', value: 10, min: 5, max: 48, unit: 'pt' },
      { id: 'start', label: t('pdf.startAt'), icon: 'listNumber', type: 'number', value: 1, min: 0, max: 100000 },
    ] });
    if (!v) return;
    await e.edit('pageNumbers', [{ op: 'pageNumbers', format: v.format || '{n}', position: v.position, size: Number(v.size) || 10, start: Number(v.start) || 1 }]);
  }

  async function propertiesDialog() {
    const e = ed();
    const m = e.doc.meta ?? {};
    const v = await formDialog({ title: t('pdf.properties'), icon: 'docProps', fields: [
      { id: 'title', label: t('doc.title'), icon: 'textTool', value: m.title ?? '' },
      { id: 'author', label: t('doc.author'), icon: 'user', value: m.author ?? '' },
      { id: 'subject', label: t('doc.subject'), icon: 'tag', value: m.subject ?? '' },
      { id: 'keywords', label: t('doc.keywords'), icon: 'tag', value: m.keywords ?? '' },
    ] });
    if (!v) return;
    await e.edit('meta', [{ op: 'setMeta', meta: v }]);
    app.refresh();
  }

  async function exportImage() {
    const e = ed();
    const png = await e.pagePng(e.page, 2);
    await app.saveBytesAs?.(`${baseName(app.activeName?.() ?? 'page')}-${e.page + 1}.png`, png, [{ name: 'PNG', extensions: ['png'] }]);
  }

  /** PDF → a word-processor document with each page's text (paragraph per line block). */
  async function toWord() {
    const e = ed();
    const pages = await app.core('pdf.toText', { id: e.doc.id });
    await app.newWordFromText?.(`${baseName(app.activeName?.() ?? 'document')}.odocx`, pages);
  }

  // ───────────────────────── forms

  async function fieldPropsDialog() {
    const e = ed();
    const f = selectedField();
    if (!f) return;
    const typed = ['text', 'combo', 'list'].includes(f.type);
    const fields = [
      { id: 'name', label: t('pdf.field.name'), icon: 'tag', value: f.name, autofocus: true },
      { id: 'required', label: t('pdf.field.required'), icon: 'warning', type: 'checkbox', value: f.required },
      { id: 'readOnly', label: t('pdf.field.readOnly'), icon: 'lock', type: 'checkbox', value: f.readOnly },
      ...(f.type === 'text' ? [
        { id: 'multiline', label: t('pdf.field.multiline'), icon: 'listNumber', type: 'checkbox', value: f.multiline },
        { id: 'maxLen', label: t('pdf.field.maxLen'), icon: 'slNumber', type: 'number', value: f.maxLen ?? 0, min: 0, max: 10000 },
      ] : []),
      ...(typed ? [{ id: 'fontSize', label: t('pdf.field.fontSize'), icon: 'fontUp', type: 'number', value: f.fontSize ?? 0, min: 0, max: 96, unit: 'pt' }] : []),
      ...(['combo', 'list'].includes(f.type) ? [{ id: 'options', label: t('pdf.field.options'), icon: 'pdfListBox', value: (f.options ?? []).map((o) => o.label).join('; ') }] : []),
    ];
    const v = await formDialog({ title: t('pdf.fieldProps'), icon: 'pdfFieldProps', fields, note: t(`pdf.fieldType.${f.type}`) });
    if (!v) return;
    const op = { op: 'updateField', name: f.name, newName: v.name.trim() || f.name, required: v.required, readOnly: v.readOnly };
    if (f.type === 'text') { op.multiline = v.multiline; op.maxLen = Math.max(0, Math.round(v.maxLen) || 0); }
    if (typed) op.fontSize = Math.max(0, Number(v.fontSize) || 0);
    if (v.options !== undefined) op.options = String(v.options).split(';').map((x) => x.trim()).filter(Boolean);
    e.selectedField = op.newName;
    await e.edit('field', [op]);
  }

  async function flattenForm() {
    if (await confirmDialog({ title: t('pdf.flattenForm'), message: t('pdf.flattenConfirm'), icon: 'pdfFlatten' }) !== 'yes') return;
    await ed().edit('flatten', [{ op: 'flatten' }]);
  }

  function fieldMenu(e, event, name) {
    e.selectedField = name;
    showMenu(app.menuItems(['pdf.fieldProps', 'pdf.deleteField', 'sep', 'pdf.resetForm', 'pdf.highlightFields']), { left: event.clientX, top: event.clientY });
  }

  // ───────────────────────── signatures and certificates

  /** A name in handwriting-like letters as a PNG (base64), for signatures typed rather than drawn. */
  function nameImage(name, color = '#1a237e') {
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    const font = 'italic 72px cursive';
    g.font = font;
    const w = Math.ceil(g.measureText(name).width) + 24;
    c.width = Math.max(40, w); c.height = 110;
    g.font = font; g.fillStyle = color; g.textBaseline = 'middle';
    g.fillText(name, 12, 58);
    return { data: c.toDataURL('image/png').split(',')[1], w: c.width, h: c.height };
  }

  async function createCertificate() {
    const v = await formDialog({ title: t('pdf.createCertificate'), icon: 'pdfCertNew', width: 500, note: t('pdf.cert.note'), fields: [
      { id: 'name', label: t('pdf.cert.name'), icon: 'user', value: app.author?.() ?? '', autofocus: true },
      { id: 'organization', label: t('pdf.cert.organization'), icon: 'home', value: '' },
      { id: 'email', label: t('pdf.cert.email'), icon: 'globe', value: '' },
      { id: 'years', label: t('pdf.cert.validity'), icon: 'calendar', type: 'number', value: 5, min: 1, max: 30, unit: t('pdf.cert.years') },
      { id: 'password', label: t('pdf.password'), icon: 'lock', type: 'password', value: '' },
      { id: 'password2', label: t('pdf.cert.passwordAgain'), icon: 'lock', type: 'password', value: '' },
    ] });
    if (!v) return null;
    if (!v.name.trim()) { app.notify('warning', t('pdf.cert.nameNeeded')); return null; }
    if (!v.password || v.password !== v.password2) { app.notify('warning', t('pdf.cert.passwordMismatch')); return null; }
    app.notify('info', t('pdf.cert.making'));
    const out = await app.core('pdf.certCreate', { name: v.name.trim(), organization: v.organization.trim(), email: v.email.trim(), days: Math.round((Number(v.years) || 5) * 365), password: v.password, seed: randomB64(), time: Math.floor(Date.now() / 1000) });
    const list = loadCerts();
    const cert = { id: randomB64(9), name: out.info.subject, info: out.info, p12: out.p12 };
    list.push(cert);
    saveCerts(list);
    app.notify('success', t('pdf.cert.made', { name: cert.name }));
    return cert;
  }

  async function importCertificate() {
    const file = await app.chooseFile?.(['p12', 'pfx']);
    if (!file) return null;
    for (let tries = 0; tries < 3; tries += 1) {
      const v = await formDialog({ title: t('pdf.importCertificate'), icon: 'pdfCertImport', fields: [{ id: 'password', label: tries ? t('pdf.passwordWrong') : t('pdf.password'), icon: 'lock', type: 'password', value: '', autofocus: true }] });
      if (!v) return null;
      try {
        const info = await app.core('pdf.certInfo', { p12: file.data, password: v.password });
        const list = loadCerts();
        const cert = { id: randomB64(9), name: info.subject || file.name, info, p12: file.data };
        list.push(cert);
        saveCerts(list);
        app.notify('success', t('pdf.cert.imported', { name: cert.name }));
        return cert;
      } catch (error) {
        if (!/password/i.test(String(error?.message ?? error))) { app.notify('error', String(error?.message ?? error)); return null; }
      }
    }
    return null;
  }

  function certRows(list) {
    if (!list.length) return empty('pdfCerts', t('pdf.cert.none'));
    return `<div class="pdf-cert-list">${list.map((c) => `<div class="pdf-cert-row" data-cert="${escapeHtml(c.id)}">${icon('pdfCerts')}<span class="pdf-cert-text"><b>${escapeHtml(c.name)}</b><span>${escapeHtml([c.info?.organization, c.info?.email].filter(Boolean).join(' · ') || (c.info?.selfSigned ? t('pdf.cert.selfSigned') : c.info?.issuer ?? ''))}</span><span>${escapeHtml(t('pdf.cert.until', { date: (c.info?.notAfter ?? '').slice(0, 10) }))}</span></span>
      <button type="button" class="icon-button" data-cert-act="export" title="${escapeHtml(t('pdf.cert.export'))}" aria-label="${escapeHtml(t('pdf.cert.export'))}">${icon('exportFile')}</button>
      <button type="button" class="icon-button" data-cert-act="delete" title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button></div>`).join('')}</div>`;
  }

  async function certificatesDialog() {
    const answer = await openDialog({
      id: 'certs', title: t('pdf.certificates'), icon: 'pdfCerts', width: 560,
      body: `<div class="pdf-certs">${certRows(loadCerts())}</div><p class="muted form-note">${escapeHtml(t('pdf.cert.storeNote'))}</p>`,
      buttons: [{ id: 'import', label: t('pdf.importCertificate'), icon: 'pdfCertImport' }, { id: 'create', label: t('pdf.createCertificate'), icon: 'pdfCertNew' }, { id: 'ok', label: t('action.close'), icon: 'check', primary: true }],
      onMount: (box) => {
        box.addEventListener('click', async (event) => {
          const b = event.target.closest('[data-cert-act]');
          if (!b) return;
          const id = b.closest('[data-cert]').dataset.cert;
          const list = loadCerts();
          const c = list.find((x) => x.id === id);
          if (!c) return;
          if (b.dataset.certAct === 'export') await app.saveBytesAs?.(`${c.name.replace(/[\\/:*?"<>|]+/g, '_')}.p12`, c.p12, [{ name: 'PKCS #12', extensions: ['p12', 'pfx'] }]);
          else { saveCerts(list.filter((x) => x.id !== id)); box.querySelector('.pdf-certs').innerHTML = certRows(loadCerts()); }
        });
      },
    });
    if (answer === 'create') await createCertificate();
    if (answer === 'import') await importCertificate();
  }

  // ───────────────────────── trusted certificates

  function trustedRows(list) {
    if (!list.length) return empty('pdfTrust', t('pdf.trust.none'));
    return `<div class="pdf-cert-list">${list.map((c) => `<div class="pdf-cert-row" data-trust="${escapeHtml(c.id)}">${icon('pdfTrust')}<span class="pdf-cert-text"><b>${escapeHtml(c.info?.subject || '—')}</b><span>${escapeHtml(c.info?.selfSigned ? t('pdf.cert.selfSigned') : t('pdf.trust.issuer', { name: c.info?.issuer ?? '' }))}</span><span>${escapeHtml(t('pdf.cert.until', { date: (c.info?.notAfter ?? '').slice(0, 10) }))}</span></span>
      <button type="button" class="icon-button" data-trust-act="delete" title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button></div>`).join('')}</div>`;
  }

  /** Adds certificates (DER, base64, with their info) to the trusted list; returns how many were new. */
  function trust(certs) {
    const list = loadTrusted();
    let added = 0;
    for (const c of certs) {
      if (!c?.der || list.some((x) => x.der === c.der)) continue;
      list.push({ id: randomB64(9), der: c.der, info: c.info ?? null });
      added += 1;
    }
    saveTrusted(list);
    if (ed()) ed().sigs = null;
    app.renderPanels?.('left');
    return added;
  }

  /** Certificates from a .cer/.crt/.pem file, or the signers' certificates of a signed PDF. */
  async function trustFromFile() {
    const file = await app.chooseFile?.(['cer', 'crt', 'pem', 'der', 'pdf']);
    if (!file) return 0;
    let certs = [];
    try {
      if (/\.pdf$/i.test(file.name ?? '')) {
        const doc = await app.core('pdf.open', { name: file.name, data: file.data });
        try {
          const sigs = await app.core('pdf.signatures', { id: doc.id });
          const ders = [...new Set(sigs.map((s) => s.signerCert).filter(Boolean))];
          for (const der of ders) certs.push(...await app.core('pdf.certFile', { data: der }));
        } finally { await app.core('pdf.close', { id: doc.id }).catch(() => {}); }
      } else certs = await app.core('pdf.certFile', { data: file.data });
    } catch (error) { app.notify('error', String(error?.message ?? error)); return 0; }
    if (!certs.length) { app.notify('warning', t('pdf.trust.noneFound')); return 0; }
    const n = trust(certs);
    app.notify('success', t('pdf.trust.added', { n }));
    return n;
  }

  async function trustedDialog() {
    const answer = await openDialog({
      id: 'trusted', title: t('pdf.trustedCerts'), icon: 'pdfTrust', width: 560,
      body: `<div class="pdf-certs">${trustedRows(loadTrusted())}</div><p class="muted form-note">${escapeHtml(t(desktop ? 'pdf.trust.noteDesktop' : 'pdf.trust.note'))}</p>`,
      buttons: [{ id: 'add', label: t('pdf.trust.add'), icon: 'pdfCertImport' }, { id: 'ok', label: t('action.close'), icon: 'check', primary: true }],
      onMount: (box) => {
        box.addEventListener('click', (event) => {
          const b = event.target.closest('[data-trust-act]');
          if (!b) return;
          const id = b.closest('[data-trust]').dataset.trust;
          saveTrusted(loadTrusted().filter((x) => x.id !== id));
          box.querySelector('.pdf-certs').innerHTML = trustedRows(loadTrusted());
          if (ed()) ed().sigs = null;
        });
      },
    });
    if (answer === 'add') await trustFromFile();
  }

  // ───────────────────────── fonts for text in other scripts

  const fontsTried = new Set();
  const fontReady = async (text) => Boolean((await app.core('pdf.fontStatus', { text }).catch(() => null))?.available);
  const addFontData = async (data, text) => (await app.core('pdf.fontAdd', { data, text })).faces;

  /** Fonts chosen before in this browser. */
  async function savedFonts(text) {
    if (!globalThis.caches) return false;
    try {
      const cache = await caches.open(FONT_CACHE);
      for (const req of await cache.keys()) {
        const res = await cache.match(req);
        if (res && (await addFontData(bytesB64(new Uint8Array(await res.arrayBuffer())), text)).length) return true;
      }
    } catch { /* no cache storage here */ }
    return false;
  }

  /** The computer's fonts, when the browser lets the page read them: the likeliest ones first. */
  async function localFonts(text) {
    if (typeof globalThis.queryLocalFonts !== 'function') return false;
    let list;
    try { list = await globalThis.queryLocalFonts(); } catch { return false; }
    const words = /gothic|myeongjo|batang|gulim|dotum|hangul|korean|cjk|\bkr\b|sans|mincho|song|hei|kai/i;
    // Plain sans faces first: they suit added text best (and read best for text recognition).
    const rank = (f) => (/[^\x00-\x7f]/.test(`${f.fullName}${f.family}`) ? 4 : 0) + (words.test(`${f.family} ${f.postscriptName}`) ? 2 : 0) + (/gothic|dotum|sans/i.test(f.family) ? 2 : 0) + (/^(regular|normal|book)$/i.test(f.style) ? 1 : 0);
    const families = new Set();
    let tries = 0;
    for (const f of list.filter((x) => rank(x) >= 2).sort((a, b) => rank(b) - rank(a))) {
      if (families.has(f.family) || fontsTried.has(f.postscriptName)) continue;
      families.add(f.family);
      fontsTried.add(f.postscriptName);
      if ((tries += 1) > 12) break;
      try { if ((await addFontData(bytesB64(new Uint8Array(await (await f.blob()).arrayBuffer())), text)).length) return true; } catch { /* not a font the core reads */ }
    }
    return false;
  }

  /** A font file the user picks (.ttf, .otf, .ttc); in the browser it is kept for next time. */
  async function chooseFont(text) {
    const file = await app.chooseFile?.(['ttf', 'otf', 'ttc']);
    if (!file) return false;
    let faces;
    try { faces = (await app.core('pdf.fontAdd', { data: file.data })).faces; } catch { app.notify('error', t('pdf.font.bad')); return false; }
    if (!desktop && globalThis.caches) {
      try { await (await caches.open(FONT_CACHE)).put(`/fonts/${encodeURIComponent(file.name ?? 'font')}`, new Response(b64Bytes(file.data))); } catch { /* kept for this session only */ }
    }
    app.notify('success', t('pdf.font.added', { name: faces[0] ?? file.name }));
    return text ? fontReady(text) : true;
  }

  /** Before text in other scripts is written: a font that has its characters (system, chosen or asked for). */
  async function needFont(_e, text) {
    if (await fontReady(text)) return true;
    if ((await savedFonts(text) || await localFonts(text)) && await fontReady(text)) return true;
    const yes = await confirmDialog({ title: t('pdf.addFont'), message: t('pdf.font.needed', { chars: [...text].slice(0, 12).join('') }), icon: 'pdfFont', yes: t('pdf.font.choose') });
    if (yes !== 'yes') return false;
    return chooseFont(text);
  }

  async function startSign() {
    if (!loadCerts().length) {
      const yes = await confirmDialog({ title: t('pdf.sign'), message: t('pdf.cert.noneYet'), icon: 'pdfSign', yes: t('pdf.createCertificate') });
      if (yes !== 'yes' || !(await createCertificate())) return;
    }
    setTool('sign');
    app.notify('info', t('pdf.sign.drawBox'));
  }

  /** Signs at a box drawn on the page or in an empty signature field. */
  async function signAt(e, where) {
    let certs = loadCerts();
    if (!certs.length) { await startSign(); certs = loadCerts(); if (!certs.length) return; }
    const v = await bodyDialog({
      title: t('pdf.sign'), glyph: 'pdfSign', width: 500,
      body: formRows([
        formRow('pdfCerts', t('pdf.sign.certificate'), `<select data-field="cert">${certs.map((c) => opt(c.id, `${c.name}${c.info?.organization ? ` (${c.info.organization})` : ''}`, certs[certs.length - 1].id)).join('')}</select>`),
        formRow('lock', t('pdf.password'), '<input type="password" data-field="password" value=""/>'),
        formRow('comment', t('pdf.sign.reason'), `<input type="text" data-field="reason" value="${escapeHtml(t('pdf.sign.defaultReason'))}"/>`),
        formRow('home', t('pdf.sign.location'), '<input type="text" data-field="location" value=""/>'),
        formRow('pdfSignHere', t('pdf.sign.showName'), '<label class="switch-wrap"><input type="checkbox" data-field="showName" checked/><span class="switch"></span></label>'),
        formRow('clock', t('pdf.sign.timestamp'), '<label class="switch-wrap"><input type="checkbox" data-field="timestamp"/><span class="switch"></span></label>'),
        formRow('globe', t('pdf.sign.timestampServer'), `<input type="text" data-field="timestampUrl" placeholder="https://" value="${escapeHtml(certStore().getItem(TSA_KEY) ?? '')}"/>`),
        formRow('pdfKeepValidation', t('pdf.sign.keepValidation'), `<label class="switch-wrap"><input type="checkbox" data-field="keep" ${app.settings().pdfKeepValidation ? 'checked' : ''}/><span class="switch"></span></label>`),
      ]) + `<p class="muted form-note">${escapeHtml(t('pdf.sign.note'))}${desktop ? '' : ` ${escapeHtml(t('pdf.sign.timestampWebNote'))}`}</p>`,
      onMount: (box) => box.querySelector('[data-field="password"]')?.focus(),
      read: (box) => Object.fromEntries([...box.querySelectorAll('[data-field]')].map((el) => [el.dataset.field, el.type === 'checkbox' ? el.checked : el.value])),
    });
    setTool('select');
    if (!v) return;
    const cert = certs.find((c) => c.id === v.cert) ?? certs[0];
    const args = { p12: cert.p12, password: v.password, reason: v.reason, location: v.location, ...where };
    if (v.showName) args.image = nameImage(cert.name).data;
    if (v.timestamp) {
      const url = String(v.timestampUrl ?? '').trim();
      if (!/^https?:\/\//i.test(url)) { app.notify('warning', t('pdf.sign.timestampNeedsServer')); return; }
      certStore().setItem(TSA_KEY, url);
      if (desktop) args.timestampUrl = url; else args.timestampAsk = true;
    }
    // The signature's box shows the signer, reason and place: a font for them when they are in other scripts.
    const foreign = foreignText([cert.name, v.reason, v.location]);
    if (foreign) await needFont(e, foreign);
    try {
      const network = app.settings().pdfRevocation;
      await e.sign(args, {
        fetchStamp: (request) => fetchTimestamp(String(v.timestampUrl).trim(), request).catch((error) => { throw Object.assign(error, { timestamp: true }); }),
        finish: v.keep ? (id) => keepValidation(app.core, id, { trusted: loadTrusted().map((c) => c.der), network }) : null,
      });
    } catch (error) {
      if (/password/i.test(String(error?.message ?? error))) { app.notify('warning', t('pdf.cert.wrongPassword')); return; }
      if (error?.timestamp || /time.?stamp/i.test(String(error?.message ?? error))) { app.notify('error', t('pdf.sign.timestampFailed', { error: String(error?.message ?? error) })); return; }
      e.ctx.showError?.(error);
      return;
    }
    app.notify('success', t('pdf.sign.done'));
    showSignatures();
  }

  /** The signer's certificate of a checked signature joins the trusted list. */
  async function trustSigner(s) {
    const yes = await confirmDialog({ title: t('pdf.sig.trustThis'), message: t('pdf.trust.confirm', { name: s.signer?.subject || s.name || '' }), icon: 'pdfTrust', yes: t('pdf.sig.trustThis') });
    if (yes !== 'yes') return;
    const certs = await app.core('pdf.certFile', { data: s.signerCert }).catch(() => []);
    trust(certs.length ? certs : [{ der: s.signerCert, info: s.signer ?? null }]);
    app.notify('success', t('pdf.trust.added', { n: 1 }));
  }

  function showSignatures() {
    const e = ed();
    // A check still running is about the file as it was: its result is dropped.
    if (e) { e.sigs = null; e.sigsLoading = false; e.sigsRun = (e.sigsRun ?? 0) + 1; }
    panelState.left = 'sigs';
    app.showPanel('left');
    app.renderPanels('left');
  }

  /** "Fill & sign": a signature drawn with the mouse or typed, put on the page as a picture. */
  async function signHereDialog() {
    const e = ed();
    let drawn = false;
    const v = await bodyDialog({
      title: t('pdf.signHere'), glyph: 'pdfSignHere', width: 520,
      body: formRows([
        formRow('pdfSignHere', t('pdf.signHere.mode'), `<select data-field="mode">${opt('draw', t('pdf.signHere.draw'), 'draw')}${opt('type', t('pdf.signHere.type'), 'draw')}</select>`),
        formRow('user', t('pdf.signHere.name'), `<input type="text" data-field="name" value="${escapeHtml(app.author?.() ?? '')}"/>`),
        formRow('textColor', t('slide.color'), `<select data-field="color">${opt('#1a237e', t('pdf.signHere.blue'), '#1a237e')}${opt('#000000', t('pdf.signHere.black'), '#1a237e')}</select>`),
      ]) + '<div class="pdf-sigpad"><canvas width="460" height="150"></canvas></div>'
        + `<div class="pdf-sigpad-bar"><span class="muted">${escapeHtml(t('pdf.signHere.hint'))}</span><button type="button" class="dialog-button" data-pad="clear">${icon('clear')}<span>${escapeHtml(t('pdf.signHere.clear'))}</span></button></div>`,
      onMount: (box) => {
        const canvas = box.querySelector('canvas');
        const g = canvas.getContext('2d');
        const field = (k) => box.querySelector(`[data-field="${k}"]`);
        const typed = () => {
          if (field('mode').value !== 'type') return;
          g.clearRect(0, 0, canvas.width, canvas.height);
          g.font = 'italic 64px cursive'; g.fillStyle = field('color').value; g.textBaseline = 'middle';
          g.fillText(field('name').value, 16, canvas.height / 2, canvas.width - 32);
          drawn = Boolean(field('name').value.trim());
        };
        for (const k of ['mode', 'name', 'color']) field(k).addEventListener('input', typed);
        field('mode').addEventListener('change', () => { g.clearRect(0, 0, canvas.width, canvas.height); drawn = false; typed(); });
        box.querySelector('[data-pad="clear"]').addEventListener('click', () => { g.clearRect(0, 0, canvas.width, canvas.height); drawn = false; typed(); });
        canvas.addEventListener('pointerdown', (event) => {
          if (field('mode').value !== 'draw') return;
          canvas.setPointerCapture(event.pointerId);
          const r = canvas.getBoundingClientRect();
          const at = (ev) => [(ev.clientX - r.left) * canvas.width / r.width, (ev.clientY - r.top) * canvas.height / r.height];
          g.strokeStyle = field('color').value; g.lineWidth = 3; g.lineCap = 'round'; g.lineJoin = 'round';
          g.beginPath(); g.moveTo(...at(event));
          const move = (ev) => { g.lineTo(...at(ev)); g.stroke(); drawn = true; };
          const up = () => { canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerup', up); };
          canvas.addEventListener('pointermove', move);
          canvas.addEventListener('pointerup', up);
        });
      },
      read: (box) => {
        const canvas = box.querySelector('canvas');
        if (box.querySelector('[data-field="mode"]').value === 'type') {
          const name = box.querySelector('[data-field="name"]').value.trim();
          if (!name) return null;
          return { ...nameImage(name, box.querySelector('[data-field="color"]').value), label: name };
        }
        if (!drawn) return null;
        // Only the part drawn on.
        const g = canvas.getContext('2d');
        const px = g.getImageData(0, 0, canvas.width, canvas.height).data;
        let x0 = canvas.width; let y0 = canvas.height; let x1 = 0; let y1 = 0;
        for (let y = 0; y < canvas.height; y += 1) for (let x = 0; x < canvas.width; x += 1) if (px[(y * canvas.width + x) * 4 + 3]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
        if (x1 <= x0 || y1 <= y0) return null;
        const out = document.createElement('canvas');
        out.width = x1 - x0 + 8; out.height = y1 - y0 + 8;
        out.getContext('2d').drawImage(canvas, x0 - 4, y0 - 4, out.width, out.height, 0, 0, out.width, out.height);
        return { data: out.toDataURL('image/png').split(',')[1], w: out.width, h: out.height, label: '' };
      },
    });
    if (!v) return;
    // About 40 pt high on the page.
    const h = 40; const w = Math.min(260, (v.w / v.h) * h);
    e.placePicture({ kind: 'picture', data: v.data, w, h: w * (v.h / v.w), label: v.label });
    app.notify('info', t('pdf.placeHint'));
  }

  // ───────────────────────── protection, text recognition, conversion

  async function protectDialog() {
    const e = ed();
    const p = e.protection ?? {};
    const perms = p.permissions ?? { print: true, copy: false, edit: false, annotate: true };
    const v = await formDialog({ title: t('pdf.protect'), icon: 'pdfProtect', width: 500, note: t('pdf.protect.note'), fields: [
      { id: 'userPassword', label: t('pdf.protect.user'), icon: 'lock', type: 'password', value: p.userPassword ?? '', autofocus: true },
      { id: 'ownerPassword', label: t('pdf.protect.owner'), icon: 'key', type: 'password', value: p.ownerPassword ?? '' },
      { id: 'method', label: t('pdf.protect.method'), icon: 'pdfProtect', type: 'select', value: p.method ?? 'aes256', options: [['aes256', 'AES-256'], ['aes128', 'AES-128']] },
      { id: 'print', label: t('pdf.protect.print'), icon: 'print', type: 'checkbox', value: perms.print },
      { id: 'copy', label: t('pdf.protect.copy'), icon: 'copy', type: 'checkbox', value: perms.copy },
      { id: 'edit', label: t('pdf.protect.edit'), icon: 'edit', type: 'checkbox', value: perms.edit },
      { id: 'annotate', label: t('pdf.protect.annotate'), icon: 'comment', type: 'checkbox', value: perms.annotate },
    ] });
    if (!v) return;
    if (!v.userPassword && !v.ownerPassword) { app.notify('warning', t('pdf.protect.needPassword')); return; }
    e.protection = { userPassword: v.userPassword, ownerPassword: v.ownerPassword || (v.userPassword ? '' : randomB64(12)), method: v.method, permissions: { print: v.print, copy: v.copy, edit: v.edit, annotate: v.annotate } };
    e.dirty = true;
    e.ctx.changed(e);
    app.notify('success', t('pdf.protect.set'));
  }

  async function ocrDialog() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.ocr'), icon: 'pdfOcr', note: t('pdf.ocr.note'), fields: [
      { id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', type: 'select', value: 'all', options: [['all', t('pdf.allPages')], ['current', t('pdf.ocr.current')]] },
      { id: 'lang', label: t('pdf.ocr.lang'), icon: 'globe', type: 'select', value: 'auto', options: [['auto', t('pdf.ocr.auto')], ['hanja', t('pdf.ocr.hanja')], ['ko', t('pdf.ocr.korean')], ['en', t('pdf.ocr.english')]] },
    ] });
    if (!v) return;
    const pages = v.pages === 'current' ? [e.page] : [...Array(e.pageCount).keys()];
    let r;
    try {
      r = await e.recognize(pages, (n, total) => app.notify('info', t('pdf.ocr.working', { n: n + 1, total })), v.lang ?? 'auto');
    } catch (error) { app.notify('error', String(error?.message ?? error)); return; }
    app.notify(r.done ? 'success' : 'info', r.done ? t('pdf.ocr.done', { pages: r.done, words: r.words }) : t('pdf.ocr.nothing'));
  }

  async function toSheet() {
    const e = ed();
    app.notify('info', t('pdf.converting'));
    const data = await app.core('pdf.toXlsx', { id: e.doc.id, lang: getLanguage() });
    await app.openBytes?.(`${baseName(app.activeName?.() ?? 'document')}.xlsx`, data);
  }

  async function toSlides() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.toSlides'), icon: 'slideFile', fields: [
      { id: 'background', label: t('pdf.pptx.background'), icon: 'picture', type: 'checkbox', value: true },
    ], note: t('pdf.pptx.note') });
    if (!v) return;
    app.notify('info', t('pdf.converting'));
    const data = await app.core('pdf.toPptx', { id: e.doc.id, background: v.background, lang: getLanguage() });
    await app.openBytes?.(`${baseName(app.activeName?.() ?? 'document')}.pptx`, data);
  }

  // ───────────────────────── pictures, links, headers and footers, compare, size

  async function addImage() {
    const file = await app.choosePicture();
    if (!file) return;
    const page = await imagePage(file);
    const w = Math.min(240, page.width);
    ed().placePicture({ kind: 'image', data: page.data, type: page.kind, w, h: w * (page.height / page.width) });
    app.notify('info', t('pdf.placeHint'));
  }

  async function replaceImage() {
    const e = ed();
    const im = e.selectedImage;
    if (!im) return;
    const file = await app.choosePicture();
    if (!file) return;
    const page = await imagePage(file);
    await e.edit('replaceImage', [{ op: 'replaceImage', page: im.page, name: im.name, data: page.data, kind: page.kind }]);
  }

  /** A link drawn on the page (or one chosen to change): a web address or a page of this file. */
  async function linkAt(e, page, rect, annot = null) {
    const v = await formDialog({ title: t('pdf.tool.link'), icon: 'pdfLink', fields: [
      { id: 'target', label: t('pdf.link.target'), icon: 'pdfLink', type: 'select', value: annot && annot.dest !== undefined && !annot.uri ? 'page' : 'url', options: [['url', t('pdf.link.url')], ['page', t('pdf.link.page')]] },
      { id: 'uri', label: t('pdf.link.address'), icon: 'globe', value: annot?.uri ?? 'https://', autofocus: true },
      { id: 'page', label: t('pdf.page'), icon: 'goTo', type: 'number', value: (annot?.dest ?? 0) + 1, min: 1, max: e.pageCount },
    ] });
    if (!v) return;
    const target = v.target === 'page' ? { dest: Math.max(0, Math.min(e.pageCount - 1, Math.round(v.page) - 1)), uri: '' } : { uri: v.uri.trim(), dest: undefined };
    if (v.target !== 'page' && !/^[a-z][a-z0-9+.-]*:./i.test(target.uri)) return;
    if (annot) await e.updateAnnot({ ...annot, ...target });
    else await e.addAnnot({ type: 'link', page, rect, ...target });
  }

  async function headerFooterDialog() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.headerFooter'), icon: 'pdfHeaderFooter', width: 520, note: t('pdf.hf.note'), fields: [
      { id: 'hl', label: t('pdf.hf.headerLeft'), icon: 'alignLeft', value: '' },
      { id: 'hc', label: t('pdf.hf.headerCenter'), icon: 'alignCenter', value: '{title}' },
      { id: 'hr', label: t('pdf.hf.headerRight'), icon: 'alignRight', value: '{date}' },
      { id: 'fl', label: t('pdf.hf.footerLeft'), icon: 'alignLeft', value: '' },
      { id: 'fc', label: t('pdf.hf.footerCenter'), icon: 'alignCenter', value: '{n} / {total}' },
      { id: 'fr', label: t('pdf.hf.footerRight'), icon: 'alignRight', value: '' },
      { id: 'size', label: t('sheet.fmt.size'), icon: 'fontUp', type: 'number', value: 9, min: 5, max: 36, unit: 'pt' },
      { id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: '', placeholder: t('pdf.allPages') },
    ] });
    if (!v) return;
    const pages = v.pages ? parsePages(v.pages, e.pageCount) : undefined;
    await e.edit('headerFooter', [{ op: 'headerFooter', header: [v.hl, v.hc, v.hr], footer: [v.fl, v.fc, v.fr], size: Number(v.size) || 9, date: today(), pages }]);
  }

  async function batesDialog() {
    const e = ed();
    const spots = ['footerRight', 'footerCenter', 'footerLeft', 'headerRight', 'headerCenter', 'headerLeft'];
    const v = await formDialog({ title: t('pdf.bates'), icon: 'pdfBates', fields: [
      { id: 'prefix', label: t('pdf.bates.prefix'), icon: 'tag', value: 'DOC-', autofocus: true },
      { id: 'start', label: t('pdf.startAt'), icon: 'listNumber', type: 'number', value: 1, min: 0, max: 999999999 },
      { id: 'digits', label: t('pdf.bates.digits'), icon: 'slNumber', type: 'number', value: 6, min: 1, max: 12 },
      { id: 'suffix', label: t('pdf.bates.suffix'), icon: 'tag', value: '' },
      { id: 'position', label: t('pdf.position'), icon: 'position', type: 'select', value: 'footerRight', options: spots.map((p) => [p, t(`pdf.hf.${p}`)]) },
    ] });
    if (!v) return;
    const header = ['', '', '']; const footer = ['', '', ''];
    const slot = { Left: 0, Center: 1, Right: 2 }[v.position.replace(/^(header|footer)/, '')];
    (v.position.startsWith('header') ? header : footer)[slot] = '{bates}';
    await e.edit('bates', [{ op: 'headerFooter', header, footer, size: 9, bates: { prefix: v.prefix, suffix: v.suffix, start: Math.round(v.start) || 0, digits: Math.round(v.digits) || 6 } }]);
  }

  async function compareWith() {
    const e = ed();
    const file = await app.chooseFile?.(['pdf']);
    if (!file) return;
    let password;
    for (let tries = 0; tries < 4; tries += 1) {
      try {
        const r = await app.core('pdf.compare', { id: e.doc.id, data: file.data, password });
        e.setChanges({ ...r, name: file.name });
        panelState.bottom = 'changes';
        app.showPanel('bottom');
        app.renderPanels('bottom');
        app.notify(r.same ? 'success' : 'info', r.same ? t('pdf.compare.same') : t('pdf.compare.found', { n: r.changes.length }));
        return;
      } catch (error) {
        if (!/password/i.test(String(error?.message ?? error))) throw error;
        const v = await formDialog({ title: t('pdf.passwordTitle'), icon: 'lock', fields: [{ id: 'password', label: tries ? t('pdf.passwordWrong') : t('pdf.password'), icon: 'lock', type: 'password', value: '', autofocus: true }] });
        if (!v) return;
        password = v.password;
      }
    }
  }

  async function optimizeDialog() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.optimize'), icon: 'pdfOptimize', note: t('pdf.optimize.note'), fields: [
      { id: 'quality', label: t('pdf.optimize.quality'), icon: 'picture', type: 'number', value: 75, min: 10, max: 95, unit: '%' },
      { id: 'maxSide', label: t('pdf.optimize.maxSide'), icon: 'resetSize', type: 'number', value: 2000, min: 200, max: 10000, unit: 'px' },
      { id: 'compact', label: t('pdf.optimize.compact'), icon: 'pdfOptimize', type: 'checkbox', value: true },
    ] });
    if (!v) return;
    const size = async (compact) => Math.round(((await app.core(compact ? 'pdf.save' : 'pdf.bytes', { id: e.doc.id, compact })).length * 3) / 4 / 1024);
    const before = await size(false);
    await e.edit('optimize', [{ op: 'optimize', quality: Math.round(v.quality) || 75, maxSide: Math.round(v.maxSide) || 2000 }]);
    e.compact = v.compact;
    const after = await size(v.compact);
    app.notify('success', t('pdf.optimize.done', { before, after }));
  }

  async function saveArchive() {
    const e = ed();
    const data = await app.core('pdf.save', { id: e.doc.id, pdfa: true });
    await app.saveBytesAs?.(`${baseName(app.activeName?.() ?? 'document')}-PDFA.pdf`, data, [{ name: 'PDF/A', extensions: ['pdf'] }]);
    // What the copy still breaks of the rules (nothing, as a rule).
    const issues = await app.core('pdf.archiveCheck', { id: e.doc.id, converted: true }).catch(() => []);
    if (issues.length) app.notify('warning', t('pdf.pdfa.left', { list: issueList(issues) }));
  }

  const issueList = (issues) => issues.map((i) => t(PDFA_CODES.includes(i.code) ? `pdf.pdfa.${i.code}` : 'pdf.pdfa.other', { detail: i.detail })).join(' · ');

  /** The document against the PDF/A-2b rules, and whether Save as PDF/A fixes what fails. */
  async function checkArchive() {
    const e = ed();
    const issues = await app.core('pdf.archiveCheck', { id: e.doc.id });
    const left = issues.length ? await app.core('pdf.archiveCheck', { id: e.doc.id, converted: true }) : [];
    const rows = issues.map((i) => `<div class="pdf-pdfa-row">${icon(left.some((l) => l.code === i.code) ? 'warning' : 'check')}<span>${escapeHtml(t(PDFA_CODES.includes(i.code) ? `pdf.pdfa.${i.code}` : 'pdf.pdfa.other', { detail: i.detail }))}</span><span class="nav-meta">${i.count}</span></div>`).join('');
    const note = !issues.length ? t('pdf.pdfa.passes') : left.length ? t('pdf.pdfa.someLeft') : t('pdf.pdfa.fixable');
    const answer = await openDialog({
      id: 'pdfa', title: t('pdf.checkArchive'), icon: 'pdfArchiveCheck', width: 560,
      body: `${rows ? `<div class="pdf-pdfa-list">${rows}</div>` : ''}<p class="muted form-note">${escapeHtml(note)}</p>`,
      buttons: [...(issues.length ? [{ id: 'save', label: t('pdf.saveArchive'), icon: 'pdfArchive' }] : []), { id: 'ok', label: t('action.close'), icon: 'check', primary: true }],
    });
    if (answer === 'save') await saveArchive();
    return issues;
  }

  async function editAnnot(e, annot, fresh = false) {
    if (annot.type === 'link') { await linkAt(e, annot.page, annot.rect, annot); return; }
    const textual = ['text', 'freeText', 'highlight', 'underline', 'strikeout', 'squiggly', 'square', 'circle', 'ink', 'line', 'arrow', 'stamp'].includes(annot.type);
    if (!textual) return;
    const v = await bodyDialog({
      title: t(`pdf.annot.${annot.type}`, null, t('pdf.editAnnot')), glyph: TOOL_ICONS[annot.type === 'text' ? 'note' : annot.type] ?? 'edit', width: 460,
      body: formRows([
        formRow('comment', t(annot.type === 'freeText' ? 'pdf.text' : 'pdf.comment'), `<textarea data-a="contents" rows="5">${escapeHtml(annot.contents ?? '')}</textarea>`),
        formRow('textColor', t('slide.color'), `<input type="color" data-a="color" value="${escapeHtml(annot.color ?? '#ffeb3b')}"/>`),
        annot.type === 'freeText' ? formRow('fontUp', t('sheet.fmt.size'), `<input type="number" data-a="fontSize" min="6" max="96" value="${annot.fontSize ?? 14}"/>`) : '',
        formRow('user', t('doc.author'), `<input type="text" data-a="author" value="${escapeHtml(annot.author ?? '')}"/>`),
      ]),
      onMount: (box) => box.querySelector('textarea')?.focus(),
      read: (box) => ({ contents: box.querySelector('[data-a="contents"]').value, color: box.querySelector('[data-a="color"]').value, author: box.querySelector('[data-a="author"]').value, fontSize: Number(box.querySelector('[data-a="fontSize"]')?.value) || annot.fontSize }),
    });
    if (!v) { if (fresh && annot.type === 'freeText' && !annot.contents) e.removeAnnot(annot); return; }
    await e.updateAnnot({ ...annot, ...v });
  }

  async function chooseStamp(e, at) {
    showMenu(STAMPS.map((s) => ({ label: t(`pdf.stamp.${s}`), icon: 'pdfStamp', run: () => { const label = t(`pdf.stamp.${s}`).toUpperCase(); const w = Math.max(90, label.length * 13); e.addAnnot({ type: 'stamp', page: at.page, rect: [at.x - w / 2, at.y - 18, w, 36], contents: label, color: ['rejected', 'void', 'urgent', 'confidential'].includes(s) ? '#c62828' : '#2e7d32' }); } })), { left: at.node.getBoundingClientRect().left + at.x * e.scale, top: at.node.getBoundingClientRect().top + at.y * e.scale });
  }

  function contextMenu(e, event, annot) {
    if (e.tool === 'editImage' && e.selectedImage) { showMenu(app.menuItems(['pdf.replaceImage', 'pdf.deleteImage', 'sep', 'pdf.addImage']), { left: event.clientX, top: event.clientY }); return; }
    const items = annot
      ? [...app.menuItems(['pdf.editAnnot', 'pdf.deleteAnnot']), 'sep', { label: t('slide.color'), icon: 'textColor', run: () => swatchMenu({ left: event.clientX, top: event.clientY }, (c) => c && e.updateAnnot({ ...annot, color: c })) }]
      : [...app.menuItems(['copy', 'selectAll', 'sep', 'pdf.tool.select', 'pdf.tool.hand', 'sep', 'pdf.tool.highlight', 'pdf.tool.note', 'pdf.tool.freeText', 'sep', 'pdf.rotateRight', 'pdf.rotateLeft', 'pdf.insertBlank', 'pdf.duplicatePage', 'pdf.deletePage', 'sep', 'pdf.properties'])];
    items.push(...(app.extraMenu?.('pdf') ?? []));
    showMenu(items, { left: event.clientX, top: event.clientY });
  }

  // ───────────────────────── menus and tool bars

  function menus(menuItems) {
    return {
      edit: [...menuItems(['undo', 'redo', 'sep', 'copy', 'selectAll', 'sep', 'find', 'pdf.findNext', 'pdf.findPrev', 'sep', 'pdf.tool.editText', 'pdf.tool.editImage', 'pdf.addImage', 'pdf.replaceImage', 'pdf.deleteImage', 'sep', 'pdf.editAnnot', 'pdf.deleteAnnot', 'sep', 'settings'])],
      annotate: [
        ...menuItems(['pdf.tool.select', 'pdf.tool.hand', 'sep', 'pdf.tool.highlight', 'pdf.tool.underline', 'pdf.tool.strikeout', 'pdf.tool.squiggly', 'sep', 'pdf.tool.note', 'pdf.tool.freeText', 'pdf.tool.ink', 'sep', 'pdf.tool.square', 'pdf.tool.circle', 'pdf.tool.line', 'pdf.tool.arrow', 'pdf.tool.stamp', 'sep', 'pdf.tool.link', 'sep', 'pdf.tool.redact', 'pdf.tool.eraser', 'sep', 'pdf.toolColor', 'pdf.strokeWidth']),
      ],
      forms: menuItems(['pdf.highlightFields', 'sep', 'pdf.tool.textField', 'pdf.tool.checkBox', 'pdf.tool.radioButton', 'pdf.tool.dropDown', 'pdf.tool.listBox', 'pdf.tool.signatureField', 'sep', 'pdf.fieldProps', 'pdf.deleteField', 'pdf.resetForm', 'pdf.flattenForm', 'sep', 'pdf.signHere', 'pdf.sign', 'pdf.signatures', 'pdf.checkAgain', 'pdf.keepValidation', 'sep', 'pdf.certificates', 'pdf.createCertificate', 'pdf.importCertificate', 'pdf.trustedCerts']),
      pages: menuItems(['pdf.insertBlank', 'pdf.insertPdf', 'pdf.insertImages', 'pdf.duplicatePage', 'pdf.deletePage', 'sep', 'pdf.rotateRight', 'pdf.rotateLeft', 'pdf.rotate180', 'sep', 'pdf.movePageUp', 'pdf.movePageDown', 'sep', 'pdf.crop', 'pdf.watermark', 'pdf.pageNumbers', 'pdf.headerFooter', 'pdf.bates']),
      tools: menuItems(['pdf.merge', 'pdf.split', 'pdf.extract', 'sep', 'pdf.compare', 'pdf.ocr', 'pdf.optimize', 'sep', 'pdf.protect', 'pdf.removeProtection', 'sep', 'pdf.toWord', 'pdf.toSheet', 'pdf.toSlides', 'pdf.exportText', 'pdf.exportImage', 'pdf.saveArchive', 'pdf.checkArchive', 'sep', 'pdf.addFont', 'pdf.properties']),
      view: [
        { label: t('submenu.zoom'), icon: 'zoomIn', items: [...menuItems(['zoomIn', 'zoomOut', 'zoom100', 'pdf.fitWidth', 'pdf.fitPage']), 'sep', ...ZOOMS.map((z) => ({ label: `${Math.round(z * 100)}%`, icon: 'zoomIn', disabled: !has(), run: () => ed().setZoom(z) }))] },
        { label: t('pdf.navigate'), icon: 'goTo', items: menuItems(['pdf.firstPage', 'pdf.prevPage', 'pdf.nextPage', 'pdf.lastPage', 'sep', 'pdf.goToPage']) },
        'sep', ...menuItems(['leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', 'sep']),
        { label: `${t('cmd.themeMenu')}…`, icon: 'palette', run: () => app.run('themeMenu') },
        ...menuItems(['language', 'sep', 'home']),
      ],
    };
  }

  const toolbar = [
    ['new', 'open', 'save', 'print'],
    ['undo', 'redo'],
    ['pdf.prevPage', 'pdf.nextPage', 'pdf.goToPage'],
    ['pdf.fitWidth', 'pdf.fitPage', 'pdf.rotateRight'],
    ['pdf.merge', 'pdf.split', 'find'],
    ['zoom'],
  ];

  function renderFormatbar(host, h) {
    host.innerHTML = `<div class="toolbar-inner"><div class="toolbar-left">
      ${h.group(['pdf.tool.select', 'pdf.tool.hand'])}
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['pdf.tool.highlight', 'pdf.tool.underline', 'pdf.tool.strikeout', 'pdf.tool.squiggly'])}
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['pdf.tool.note', 'pdf.tool.freeText', 'pdf.tool.ink', 'pdf.tool.stamp'])}
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['pdf.tool.square', 'pdf.tool.circle', 'pdf.tool.line', 'pdf.tool.arrow'])}
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['pdf.tool.redact', 'pdf.tool.eraser'])}
      <div class="tool-group">${h.split('pdf.toolColor')}${h.split('pdf.strokeWidth')}</div>
      <span class="tool-sep" aria-hidden="true"></span>
      <div class="tool-group format-fields"><span class="pdf-page-box"><input id="pdf-page" class="stepper-value" type="text" inputmode="numeric" value="1" aria-label="${escapeHtml(t('pdf.page'))}"/><span id="pdf-pages" class="stepper-unit">/ 1</span></span></div>
      ${h.group(['pdf.insertBlank', 'pdf.deletePage', 'pdf.extract'])}
    </div></div>`;
  }

  function formatbarState(host) {
    const e = ed();
    for (const el of host.querySelectorAll('input')) el.disabled = !e;
    if (!e) return;
    const page = host.querySelector('#pdf-page');
    if (page && document.activeElement !== page) page.value = String(e.page + 1);
    const total = host.querySelector('#pdf-pages');
    if (total) total.textContent = `/ ${e.pageCount}`;
    const swatch = host.querySelector('[data-command="pdf.toolColor"] .split-swatch');
    if (swatch) swatch.style.background = e.toolColor[e.tool] ?? e.toolColor.highlight;
  }

  function formatbarChange(el) {
    const e = ed();
    if (!e) return false;
    if (el.id === 'pdf-page') { const n = Number(el.value); if (n >= 1) e.go(Math.min(e.pageCount, n) - 1); e.focus(); return true; }
    return false;
  }

  // ───────────────────────── panels

  const LEFT_TABS = () => [['thumbs', 'pagesPanel', t('pdf.panel.pages')], ['outline', 'bookmark', t('pdf.panel.outline')], ['annots', 'comment', t('pdf.panel.annots')], ['fields', 'pdfTextField', t('pdf.panel.fields')], ['sigs', 'pdfSigCheck', t('pdf.panel.sigs')]];
  const RIGHT_TABS = () => [['props', 'docProps', t('pdf.panel.props')], ['annot', 'pdfNote', t('pdf.panel.annot')]];
  const thumbCache = new Map();

  function renderLeft(host, open) {
    const e = ed();
    const tab = panelState.left;
    let body = '';
    if (!e) body = empty('info', t('bottom.noDocument'));
    else if (tab === 'thumbs') {
      const picked = panelState.picked ?? new Set();
      body = `<div class="pdf-thumbs" data-pdf-thumbs>${e.doc.pages.map((p, i) => `<div class="pdf-thumb ${i === e.page ? 'active' : ''} ${picked.has(i) ? 'picked' : ''}" data-act="page:${i}" data-thumb="${i}" draggable="true"><div class="pdf-thumb-box" style="aspect-ratio:${p.width}/${p.height}"><img alt="" data-thumb-img="${i}" ${thumbCache.has(`${e.doc.id}:${i}`) ? `src="${thumbCache.get(`${e.doc.id}:${i}`)}"` : ''}/></div><span class="thumb-num">${i + 1}</span></div>`).join('')}</div>`;
    } else if (tab === 'outline') {
      const items = (list, depth = 0) => (list ?? []).map((o) => `<button type="button" class="nav-item" data-act="page:${o.page}" style="padding-left:${8 + depth * 14}px">${icon('bookmark')}<span>${escapeHtml(o.title)}</span><span class="nav-meta">${o.page + 1}</span></button>${items(o.children, depth + 1)}`).join('');
      body = e.doc.outline?.length ? items(e.doc.outline) : empty('bookmark', t('pdf.noOutline'));
    } else if (tab === 'fields') {
      body = (e.fields.length
        ? e.fields.map((f) => `<button type="button" class="nav-item ${e.selectedField === f.name ? 'active' : ''}" data-act="field:${escapeHtml(f.name)}">${icon(FIELD_ICONS[f.type] ?? 'pdfTextField')}<b>${escapeHtml(f.name)}</b><span>${escapeHtml(fieldShown(f))}</span></button>`).join('')
        : empty('pdfTextField', t('pdf.noFields')))
        + buttons([['pdf.highlightFields', 'pdfFieldsOn', t('pdf.highlightFields')], ['pdf.fieldProps', 'pdfFieldProps', t('pdf.fieldProps')], ['pdf.resetForm', 'pdfFormReset', t('pdf.resetForm')], ['pdf.flattenForm', 'pdfFlatten', t('pdf.flattenForm')]], { compact: true });
    } else if (tab === 'sigs') {
      body = signaturesBody(e);
    } else {
      const all = [];
      for (const [page, list] of e.annots) for (const a of list) if (a.type !== 'link') all.push({ ...a, page });
      all.sort((a, b) => a.page - b.page || a.rect[1] - b.rect[1]);
      body = all.length ? all.map((a) => `<button type="button" class="nav-item annot-item ${e.selectedAnnot?.id === a.id ? 'active' : ''}" data-act="annot:${a.page}:${escapeHtml(a.id)}">${icon(TOOL_ICONS[a.type === 'text' ? 'note' : a.type] ?? 'comment')}<span><b>${escapeHtml(t(`pdf.annot.${a.type}`, null, a.type))}</b>${a.contents ? ` — ${escapeHtml(a.contents.slice(0, 60))}` : ''}</span><span class="nav-meta">${a.page + 1}</span></button>`).join('') : empty('comment', t('pdf.noAnnots'));
      body += `<div class="insp-note pdf-annots-note">${escapeHtml(t('pdf.annotsLoadedNote'))}</div>`;
    }
    host.innerHTML = sidePanel({ side: 'left', open, tabs: LEFT_TABS(), tab, body, glyph: 'navigator' });
    if (e && tab === 'thumbs') { wireThumbs(host); loadThumbs(host, e); host.querySelector('.pdf-thumb.active')?.scrollIntoView({ block: 'nearest' }); }
  }

  function fieldShown(f) {
    if (f.type === 'signature') return f.signed ? t('pdf.field.signed') : t('pdf.field.unsigned');
    if (f.type === 'checkbox') return f.value && f.value !== 'Off' ? '☑' : '☐';
    return [].concat(f.value ?? '').join(', ');
  }

  /** The signatures of the file and what checking them found (checked when the tab is shown). */
  function signaturesBody(e) {
    if (!e.sigs) {
      if (!e.sigsLoading) {
        e.sigsLoading = true;
        const id = e.doc.id;
        const run = e.sigsRun;
        // What is known at once is shown while the authorities are still being asked.
        const show = (list) => { if (e.sigsRun !== run) return; e.sigs = list; app.renderPanels('left'); };
        checkSignatures(app.core, id, { trusted: loadTrusted().map((c) => c.der), network: app.settings().pdfRevocation, early: show })
          .catch(() => []).then((list) => { if (e.sigsRun === run) e.sigsLoading = false; show(list); });
      }
      return empty('pdfSigCheck', t('pdf.sig.checking'));
    }
    if (!e.sigs.length) return empty('pdfSigCheck', t('pdf.sig.none')) + buttons([['pdf.sign', 'pdfSign', t('pdf.sign')], ['pdf.signHere', 'pdfSignHere', t('pdf.signHere')]], { compact: true });
    const mark = { good: 'check', warn: 'warning', bad: 'error', none: 'info' };
    const revRow = (label, r) => row(mark[r.state], label, `<span class="pdf-sig-rev ${r.state}">${escapeHtml(r.text)}</span>`);
    return e.sigs.map((s, i) => {
      const rev = revocationSummary(s.revocation, e.sigsLoading);
      const stampRev = s.timestamp?.revocation?.certs?.length ? revocationSummary(s.timestamp.revocation, e.sigsLoading) : null;
      const state = !s.valid || rev.state === 'bad' ? 'bad' : s.modifiedAfter ? 'changed' : 'good';
      const status = { good: t('pdf.sig.valid'), changed: t('pdf.sig.validChanged'), bad: t(s.valid ? 'pdf.sig.revoked' : 'pdf.sig.invalid') }[state];
      const trust = s.trusted ? t(s.trustSource === 'system' ? 'pdf.sig.trustedSystem' : 'pdf.sig.trustedList') : s.selfSigned ? t('pdf.sig.selfSigned') : t('pdf.sig.untrusted');
      const stamp = s.timestamp ? (s.timestamp.valid ? `${(s.timestamp.time ?? '').replace('T', ' ').slice(0, 19)}${s.timestamp.authority ? ` · ${s.timestamp.authority}` : ''}` : t('pdf.sig.timestampBad')) : '';
      return section(state === 'bad' ? 'warning' : 'pdfSigCheck', s.signer?.subject || s.name || t('pdf.sig.unknown'), [
        row(state === 'bad' ? 'error' : 'check', t('pdf.sig.status'), `<span class="pdf-sig-state ${state}">${escapeHtml(status)}</span>`),
        row('info', t('pdf.sig.trust'), `<span class="pdf-sig-trust">${escapeHtml(trust)}</span>`),
        row('clock', t('pdf.sig.time'), `<code>${escapeHtml((s.signingTime ?? '').replace('T', ' ').slice(0, 19) || '—')}</code>`),
        revRow(t('pdf.rev'), rev),
        s.revocation?.certs?.length ? `<ul class="pdf-rev-list">${revocationDetails(s.revocation)}</ul>` : '',
        stamp ? row(s.timestamp.valid ? 'pdfTimestamp' : 'warning', t('pdf.sig.timestamp'), `<span class="pdf-sig-stamp">${escapeHtml(stamp)}</span>`) : '',
        s.timestamp?.valid ? row(s.timestamp.trusted ? 'check' : 'info', t('pdf.sig.timestampTrust'), `<span>${escapeHtml(t(s.timestamp.trusted ? 'pdf.sig.timestampTrusted' : 'pdf.sig.timestampUntrusted'))}</span>`) : '',
        stampRev ? `${revRow(t('pdf.rev.timestamp'), stampRev)}<ul class="pdf-rev-list">${revocationDetails(s.timestamp.revocation)}</ul>` : '',
        !s.trusted && s.trustProblem && !s.selfSigned ? row('info', t('pdf.sig.trustWhy'), `<span>${escapeHtml(s.trustProblem)}</span>`) : '',
        s.ltv || s.revocation?.embedded ? row('pdfCerts', t('pdf.sig.ltv'), `<span>${escapeHtml(t(s.revocation?.embedded ? 'pdf.sig.ltvFull' : 'pdf.sig.ltvYes'))}</span>`) : '',
        s.reason ? row('comment', t('pdf.sign.reason'), `<span>${escapeHtml(s.reason)}</span>`) : '',
        s.location ? row('home', t('pdf.sign.location'), `<span>${escapeHtml(s.location)}</span>`) : '',
        row('pagesPanel', t('pdf.page'), `<code>${s.page >= 0 ? s.page + 1 : '—'}</code>`),
        s.error ? row('warning', t('pdf.sig.error'), `<span>${escapeHtml(s.error)}</span>`) : '',
        actions([[`sig:${i}`, 'goTo', t('pdf.sig.show')], ...(!s.trusted && s.signerCert && s.valid ? [[`trustSig:${i}`, 'pdfTrust', t('pdf.sig.trustThis')]] : [])]),
      ].join(''), `pdf-sig ${state}`);
    }).join('') + buttons([['pdf.checkAgain', 'pdfCheckAgain', t('pdf.checkAgain')], ['pdf.keepValidation', 'pdfKeepValidation', t('pdf.keepValidation')]], { compact: true });
  }

  /** Asks the authorities again. */
  async function checkAgain() {
    await app.core('pdf.revocationClear', {});
    showSignatures();
  }

  async function keepValidationData() {
    const e = ed();
    app.notify('info', t('pdf.sig.checking'));
    const added = await e.keepValidation((id) => keepValidation(app.core, id, { trusted: loadTrusted().map((c) => c.der), network: app.settings().pdfRevocation }));
    app.notify(added ? 'success' : 'info', t(added ? 'pdf.keepValidation.done' : 'pdf.keepValidation.nothing', { n: added }));
    showSignatures();
  }

  async function loadThumbs(host, e) {
    const imgs = [...host.querySelectorAll('[data-thumb-img]:not([src])')];
    const observer = new IntersectionObserver(async (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        const i = Number(entry.target.dataset.thumbImg);
        const key = `${e.doc.id}:${i}:${e.editCount ?? 0}`;
        if (!thumbCache.has(key)) {
          const out = await app.core('pdf.thumb', { id: e.doc.id, page: i, width: 240 }).catch(() => null);
          if (!out) continue;
          thumbCache.set(key, `data:image/png;base64,${out.png}`);
        }
        entry.target.src = thumbCache.get(key);
      }
    }, { root: host.querySelector('.panel-body') ?? host, rootMargin: '300px' });
    imgs.forEach((img) => observer.observe(img));
  }

  function wireThumbs(host) {
    const list = host.querySelector('[data-pdf-thumbs]');
    if (!list || list.dataset.wired) return;
    list.dataset.wired = '1';
    let from = -1;
    list.addEventListener('click', (event) => {
      const th = event.target.closest('[data-thumb]');
      if (!th || !(event.ctrlKey || event.metaKey || event.shiftKey)) { panelState.picked = new Set(); return; }
      event.stopPropagation();
      const i = Number(th.dataset.thumb);
      const picked = panelState.picked ?? (panelState.picked = new Set());
      if (event.shiftKey) { const a = Math.min(ed().page, i); const b = Math.max(ed().page, i); for (let p = a; p <= b; p += 1) picked.add(p); }
      else if (picked.has(i)) picked.delete(i); else picked.add(i);
      th.classList.toggle('picked', picked.has(i));
      app.renderPanels('left');
    }, true);
    list.addEventListener('dragstart', (event) => { from = Number(event.target.closest('[data-thumb]')?.dataset.thumb ?? -1); event.dataTransfer.effectAllowed = 'move'; });
    list.addEventListener('dragover', (event) => { if (from < 0) return; event.preventDefault(); list.querySelectorAll('.drop-before').forEach((n) => n.classList.remove('drop-before')); event.target.closest('[data-thumb]')?.classList.add('drop-before'); });
    list.addEventListener('drop', (event) => { event.preventDefault(); const over = event.target.closest('[data-thumb]'); const to = over ? Number(over.dataset.thumb) : ed().pageCount - 1; if (from >= 0 && to !== from) reorderTo(from, to > from ? to - 1 : to); from = -1; });
    list.addEventListener('dragend', () => { from = -1; list.querySelectorAll('.drop-before').forEach((n) => n.classList.remove('drop-before')); });
    list.addEventListener('contextmenu', (event) => {
      const th = event.target.closest('[data-thumb]');
      if (!th) return;
      event.preventDefault();
      ed().go(Number(th.dataset.thumb));
      showMenu(app.menuItems(['pdf.insertBlank', 'pdf.insertPdf', 'pdf.duplicatePage', 'pdf.deletePage', 'sep', 'pdf.rotateRight', 'pdf.rotateLeft', 'sep', 'pdf.movePageUp', 'pdf.movePageDown', 'sep', 'pdf.extract', 'pdf.exportImage']), { left: event.clientX, top: event.clientY });
    });
  }

  function renderRight(host, open) {
    const e = ed();
    let tab = panelState.right;
    if (e?.selectedAnnot && panelState.autoAnnot !== e.selectedAnnot.id) { panelState.autoAnnot = e.selectedAnnot.id; tab = panelState.right = 'annot'; }
    let body = '';
    if (!e) body = empty('info', t('bottom.noDocument'));
    else if (tab === 'props') {
      const m = e.doc.meta ?? {};
      const p = e.doc.pages[e.page] ?? { width: 0, height: 0 };
      body = [
        section('docProps', t('pdf.document'), [
          row('textTool', t('doc.title'), text('title', m.title ?? '')),
          row('user', t('doc.author'), text('author', m.author ?? '')),
          row('tag', t('doc.subject'), text('subject', m.subject ?? '')),
          row('tag', t('doc.keywords'), text('keywords', m.keywords ?? '')),
          row('info', t('pdf.creator'), `<code>${escapeHtml(m.creator ?? '—')}</code>`),
          row('info', t('pdf.producer'), `<code>${escapeHtml(m.producer ?? '—')}</code>`),
          row('info', t('pdf.version'), `<code>${escapeHtml(e.doc.version ?? '—')}</code>`),
          row('lock', t('pdf.encrypted'), `<code>${e.doc.encrypted ? t('pdf.yes') : t('pdf.no')}</code>`),
        ].join('')),
        section('pagesPanel', t('pdf.page'), [
          row('pagesPanel', t('pdf.pageCount'), `<code>${e.pageCount}</code>`),
          row('resetSize', t('pdf.pageSize'), `<code>${Math.round(p.width / 72 * 254) / 10} × ${Math.round(p.height / 72 * 254) / 10} mm</code>`),
          row('rotateRight', t('pdf.rotation'), `<code>${p.rotation ?? 0}°</code>`),
          buttons([['pdf.rotateLeft', 'rotateLeft', t('pdf.rotateLeft')], ['pdf.rotateRight', 'rotateRight', t('pdf.rotateRight')], ['pdf.duplicatePage', 'pageDuplicate', t('pdf.duplicatePage')], ['pdf.deletePage', 'pageDelete', t('pdf.deletePage')]], { compact: true }),
        ].join('')),
        section('pdfInk', t('pdf.toolSettings'), [
          row('textColor', t('slide.color'), color('toolColor', e.toolColor[TOOL_COLORS[e.tool] ? e.tool : 'highlight'], '#ffeb3b')),
          row('lineWeight', t('pdf.strokeWidth'), num('strokeWidth', e.strokeWidth, 0.5, 24, 0.5, 'pt')),
        ].join('')),
      ].join('');
    } else {
      const a = e.selectedAnnot;
      if (!a) body = empty('pdfNote', t('pdf.noAnnotSelected'));
      else body = section(TOOL_ICONS[a.type === 'text' ? 'note' : a.type] ?? 'comment', t(`pdf.annot.${a.type}`, null, a.type), [
        row('comment', t(a.type === 'freeText' ? 'pdf.text' : 'pdf.comment'), area('contents', a.contents ?? '')),
        row('textColor', t('slide.color'), color('annotColor', a.color, '#ffeb3b')),
        row('opacity', t('pdf.opacity'), num('annotOpacity', Math.round((a.opacity ?? 1) * 100), 5, 100, 5, '%')),
        ['ink', 'square', 'circle', 'line', 'arrow'].includes(a.type) ? row('lineWeight', t('pdf.strokeWidth'), num('annotWidth', a.width ?? 2, 0.5, 24, 0.5, 'pt')) : '',
        a.type === 'freeText' ? row('fontUp', t('sheet.fmt.size'), num('annotFont', a.fontSize ?? 14, 6, 96, 1, 'pt')) : '',
        row('user', t('doc.author'), text('annotAuthor', a.author ?? '')),
        row('pagesPanel', t('pdf.page'), `<code>${a.page + 1}</code>`),
        actions([['deleteAnnot', 'trash', t('action.delete')]]),
      ].join(''));
    }
    host.innerHTML = sidePanel({ side: 'right', open, tabs: RIGHT_TABS(), tab, body, glyph: 'inspector' });
  }

  function renderBottom(host, open) {
    const e = ed();
    const tab = panelState.bottom;
    let body;
    if (!e) body = bottomEmpty(t('bottom.noDocument'));
    else if (tab === 'changes') {
      const c = e.changes;
      body = !c ? bottomEmpty(t('pdf.compare.none')) : !c.changes.length ? bottomEmpty(t('pdf.compare.same'))
        : `<ol class="bottom-list">${c.changes.slice(0, 2000).map((x, i) => `<li><button class="bottom-item" data-act="change:${i}">${icon({ added: 'plus', removed: 'minus' }[x.kind] ?? 'edit')}<span class="bottom-num">${x.page + 1}</span><span>${escapeHtml(t(`pdf.compare.${x.kind}`))}: ${escapeHtml(x.kind === 'added' ? x.otherText : x.text)}${x.kind === 'changed' ? ` → ${escapeHtml(x.otherText)}` : ''}</span></button></li>`).join('')}</ol>`;
    } else body = e.found.length ? `<ol class="bottom-list">${e.found.slice(0, 2000).map((f, i) => `<li><button class="bottom-item ${i === e.foundIndex ? 'active' : ''}" data-act="found:${i}">${icon('search')}<span class="bottom-num">${f.page + 1}</span><span>${escapeHtml(f.snippet ?? '')}</span></button></li>`).join('')}</ol>` : bottomEmpty(t('bottom.noResults'));
    host.innerHTML = bottomPanel({ open, tabs: [['found', 'search', t('sheet.panel.found'), e?.found.length ?? 0], ['changes', 'pdfCompare', t('pdf.panel.changes'), e?.changes?.changes.length ?? 0]], tab, body });
  }

  function onAct(act) {
    const e = ed();
    if (!e) return;
    const [kind, ...rest] = act.split(':');
    if (kind === 'page') { e.go(Number(rest[0])); return; }
    if (kind === 'found') { e.showFound(Number(rest[0])); app.renderPanels('bottom'); return; }
    if (kind === 'annot') { const page = Number(rest[0]); const id = rest.slice(1).join(':'); e.go(page); const a = (e.annots.get(page) ?? []).find((x) => x.id === id); if (a) e.selectAnnot(a); return; }
    if (kind === 'deleteAnnot') { if (e.selectedAnnot) e.removeAnnot(e.selectedAnnot); return; }
    if (kind === 'field') { e.selectField(rest.join(':')); app.renderPanels('left'); return; }
    if (kind === 'change') { const c = e.changes?.changes[Number(rest[0])]; if (c) e.go(c.page); return; }
    if (kind === 'sig') { const s = e.sigs?.[Number(rest[0])]; if (s && s.page >= 0) e.go(s.page); return; }
    if (kind === 'trustSig') { const s = e.sigs?.[Number(rest[0])]; if (s?.signerCert) trustSigner(s); return; }
    if (commands[act]) app.run(act);
  }

  function onField(key, value) {
    const e = ed();
    if (!e) return;
    const n = Number(value);
    if (['title', 'author', 'subject', 'keywords'].includes(key)) { e.edit('meta', [{ op: 'setMeta', meta: { ...(e.doc.meta ?? {}), [key]: value } }]); return; }
    if (key === 'toolColor') { e.toolColor[TOOL_COLORS[e.tool] ? e.tool : 'highlight'] = value; return; }
    if (key === 'strokeWidth') { if (n > 0) e.strokeWidth = n; return; }
    const a = e.selectedAnnot;
    if (!a) return;
    const patch = { contents: { contents: value }, annotColor: { color: value }, annotOpacity: { opacity: Math.max(0.05, Math.min(1, n / 100)) }, annotWidth: { width: n }, annotFont: { fontSize: n }, annotAuthor: { author: value } }[key];
    if (patch) e.updateAnnot({ ...a, ...patch });
  }

  function status(e) {
    const items = [];
    items.push(`<span class="status-item">${icon('pagesPanel')}<span>${escapeHtml(t('pdf.status', { n: e.page + 1, total: e.pageCount }))}</span></span>`);
    const p = e.doc.pages[e.page];
    if (p) items.push(`<span class="status-item">${icon('resetSize')}<span>${Math.round(p.width / 72 * 25.4)} × ${Math.round(p.height / 72 * 25.4)} mm</span></span>`);
    items.push(`<span class="status-item">${icon(TOOL_ICONS[e.tool])}<span>${escapeHtml(t(`pdf.tool.${e.tool}`))}</span></span>`);
    if (e.found.length) items.push(`<span class="status-item">${icon('search')}<span>${e.foundIndex + 1} / ${e.found.length}</span></span>`);
    if (e.protection) items.push(`<span class="status-item">${icon('pdfProtect')}<span>${escapeHtml(t('pdf.protected'))}</span></span>`);
    if (e.doc.signatures) items.push(`<span class="status-item">${icon('pdfSigCheck')}<span>${escapeHtml(t('pdf.signedCount', { n: e.doc.signatures }))}</span></span>`);
    return items.join('');
  }

  async function find(query, opts) {
    const e = ed();
    if (!e) return [];
    const found = await e.search(query, opts);
    app.renderPanels('bottom');
    return found;
  }

  /** Pages for printing: each page drawn by the core. */
  async function printPages(e) {
    const out = [];
    for (let i = 0; i < e.pageCount; i += 1) {
      const png = await e.pagePng(i, 2);
      const p = e.doc.pages[i];
      out.push(`<section class="print-pdf-page" style="aspect-ratio:${p.width}/${p.height}"><img src="data:image/png;base64,${png}" alt=""/></section>`);
    }
    return out;
  }

  return {
    type: 'pdf',
    commands,
    menuIcons: { edit: 'edit', annotate: 'highlight', forms: 'pdfCheckBox', pages: 'pagesPanel', tools: 'pdfTools', view: 'eye' },
    menuOrder: ['file', 'edit', 'annotate', 'forms', 'pages', 'tools', 'view', 'help'],
    menus,
    toolbar,
    renderFormatbar,
    formatbarState,
    formatbarChange,
    renderLeft, renderRight, renderBottom,
    leftTabs: LEFT_TABS, rightTabs: RIGHT_TABS,
    onAct, onField, onSeg: onField,
    status,
    find,
    printPages,
    formats: PDF_FORMATS,
    defaultFormat: 'pdf',
    hooks: { needFont, contextMenu, editAnnot, chooseStamp, setTool: (e, tool) => setTool(tool), signAt, linkAt, fieldMenu, signLabel: () => t('pdf.sign.here'), defaultOptions: () => [1, 2, 3].map((n) => t('pdf.field.option', { n })) },
    create: (host, ctx, doc) => new PdfEditor(host, ctx, doc),
    parsePages,
  };
}

const baseName = (name) => String(name).replace(/\.[^.\\/]+$/, '');

/** A picture file as a page for pdf.fromImages (JPEG passes through, others become PNG). */
export async function imagePage(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url; });
    const jpeg = /jpe?g$/i.test(file.type) || /\.jpe?g$/i.test(file.name ?? '');
    let data;
    if (jpeg) { let s = ''; for (let k = 0; k < buf.length; k += 0x8000) s += String.fromCharCode(...buf.subarray(k, k + 0x8000)); data = btoa(s); }
    else { const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0); data = c.toDataURL('image/png').split(',')[1]; }
    // Page size: the picture at 96 dpi in points.
    return { data, kind: jpeg ? 'jpeg' : 'png', width: img.naturalWidth * 0.75, height: img.naturalHeight * 0.75 };
  } finally { URL.revokeObjectURL(url); }
}
