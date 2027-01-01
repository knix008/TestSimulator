// The PDF editor's commands, menus, tool bars, panels and dialogs.
import { uiZoom } from '../uizoom.js';
import { PdfEditor, ANNOT_TOOLS, TOOL_COLORS, FIELD_TOOLS, EDIT_TOOLS, randomB64, foreignText, TEXT_TOOLS } from './pdfeditor.js';
import { sidePanel, bottomPanel, bottomEmpty, section, row, num, text, color, buttons, actions, empty } from '../office/panel.js';
import { swatchMenu, bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { formDialog, confirmDialog, openDialog } from './pdfdialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { desktop, localFaces } from '../platform/native.js';
import { checkSignatures, keepValidation, revocationSummary, revocationDetails, fetchTimestamp, localTime, trustText } from './revocation.js';
import { viewPart, applyOpening } from './pdfview.js';
import { reviewPart } from './pdfreview.js';
import { pagesPart } from './pdfpages.js';
import { pdfFind } from './pdffind.js';
import { formsPart } from './pdfforms.js';
import { textPart } from './pdftext.js';
import { shapesPart, pickShape } from './pdfshapes.js';
import { mediaPart } from './pdfmedia.js';
import { openProgress, Cancelled } from '../ui/progress.js';
import { docPart } from './pdfdoc.js';
import { newPart } from './pdfnew.js';
import { prodPart } from './pdfprod.js';
import { tagsPart } from './pdftags.js';
import { aidsPart } from './pdfaids.js';
import { spellPart } from './pdfspell.js';
import { toolPanel } from '../office/toolpanel.js';
import { structureTab } from '../office/structure.js';
import { EMBED_TOOLS } from '../diagram/tools.js';

export const PDF_FORMATS = [
  { id: 'pdf', name: 'PDF (.pdf)', key: 'format.pdf', extensions: ['pdf'] },
  { id: 'txt', name: 'Text (.txt)', key: 'format.txt', extensions: ['txt'] },
];

const TOOL_ICONS = { measurePerimeter: 'pdfMeasurePerimeter', sound: 'pdfSoundTool', tagBox: 'pdfTagBox', mediaBox: 'pdfMediaBox', articleBox: 'pdfArticleBox', cropPicture: 'pdfCropPicture', select: 'pdfSelect', hand: 'pdfHand', highlight: 'highlight', underline: 'underline', strikeout: 'strike', squiggly: 'pdfSquiggly', note: 'pdfNote', freeText: 'pdfFreeText', ink: 'pdfInk', square: 'pdfSquare', circle: 'pdfCircle', line: 'slLine', arrow: 'slArrow', stamp: 'pdfStamp', redact: 'pdfRedact', eraser: 'pdfEraser',
  textField: 'pdfTextField', checkBox: 'pdfCheckBox', radioButton: 'pdfRadio', dropDown: 'pdfDropDown', listBox: 'pdfListBox', signatureField: 'pdfSigField',
  editText: 'pdfEditText', editImage: 'pdfPickImage', editShape: 'pdfPickShape', link: 'pdfLink', place: 'pdfSignHere', sign: 'pdfSign',
  callout: 'pdfCallout', caret: 'pdfCaret', replaceText: 'pdfReplaceText', polygon: 'pdfPolygon', polyLine: 'pdfPolyLine', cloud: 'pdfCloud', attachNote: 'pdfAttachNote', measure: 'pdfMeasure', measureArea: 'pdfMeasureArea', redactText: 'pdfRedactText', pushButton: 'pdfPushButton', addText: 'pdfAddText', fieldDesign: 'pdfFieldDesign', cropBox: 'pdfCropBox', copyArea: 'pdfCopyArea' };
const FIELD_ICONS = { text: 'pdfTextField', checkbox: 'pdfCheckBox', radio: 'pdfRadio', combo: 'pdfDropDown', list: 'pdfListBox', push: 'pdfPushButton', signature: 'pdfSigField' };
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
const TOKEN_KEY = 'myomnidocs.pdf.tokenModule';
/** Fonts chosen in the browser are kept here, so they need not be chosen again. */
const FONT_CACHE = 'myomnidocs-fonts';
const PDFA_CODES = ['metadata', 'infoMismatch', 'outputIntent', 'fontNotEmbedded', 'javascript', 'forbiddenAction', 'embeddedFiles', 'optionalContent', 'externalStream', 'lzw', 'postscript', 'interpolate', 'alternates', 'transfer', 'blendMode', 'annotationFlags', 'annotationAppearance', 'deviceCmyk', 'xVersion', 'xIntent', 'trapped', 'xInfo', 'xAction', 'xForms', 'xLayers', 'boxes', 'xNotes', 'jpeg2000', 'transparency', 'rgb', 'rgbNoProfile'];
/** The name of an archive or print level: "PDF/A-2b", "PDF/X-4". */
const levelName = (level) => (level === 'ua' ? 'PDF/UA' : level[0] === 'x' ? `PDF/X-${level.slice(1)}` : `PDF/A-${level}`);
/** Seconds since 1970 (the core has no clock in the browser). */
const nowSeconds = () => Math.floor(Date.now() / 1000);
function bytesB64(bytes) { let s = ''; for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode(...bytes.subarray(k, k + 0x8000)); return btoa(s); }
const b64Bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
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
  const panelState = app.panelState('pdf', { left: 'structure', right: 'props', bottom: 'found' });
  const setTool = (tool) => { const e = ed(); if (!e) return; e.setTool(tool); app.refresh(); };
  const pagesArg = () => [ed().page];

  const toolCommands = Object.fromEntries([...ANNOT_TOOLS, ...Object.keys(FIELD_TOOLS), ...EDIT_TOOLS].map((tool) => [`pdf.tool.${tool}`, C(`pdf.tool.${tool}`, TOOL_ICONS[tool], () => { if (TEXT_TOOLS.includes(tool) && ed().selectedParts().length) { ed().markSelection(tool); return; } setTool(ed().tool === tool && tool !== 'select' ? 'select' : tool); }, { checked: () => has() && ed().tool === tool, key: { select: 'V', hand: 'H' }[tool] ? undefined : undefined })]));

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
    'pdf.pageNumbers': C('pdf.pageNumbers', 'slNumber', () => pageNumbersDialog()),
    'pdf.properties': C('pdf.properties', 'docProps', () => propertiesDialog()),
    'pdf.exportText': C('pdf.exportText', 'textFile', () => app.saveAs?.('txt')),
    'pdf.fitWidth': C('pdf.fitWidth', 'pdfFitWidth', () => ed().setZoom('width'), { checked: () => has() && ed().fit === 'width' }),
    'pdf.fitPage': C('pdf.fitPage', 'pdfFitPage', () => ed().setZoom('page'), { checked: () => has() && ed().fit === 'page' }),
    'pdf.findNext': C('pdf.findNext', 'chevronDown', () => ed().showFound(ed().foundIndex + 1), { key: 'F3' }),
    'pdf.findPrev': C('pdf.findPrev', 'chevronUp', () => ed().showFound(ed().foundIndex - 1), { key: 'Shift+F3' }),
    'pdf.editAnnot': C('pdf.editAnnot', 'edit', () => { const e = ed(); if (e.selectedAnnot) editAnnot(e, e.selectedAnnot); }, { enabled: () => has() && Boolean(ed().selectedAnnot) }),
    'pdf.deleteAnnot': C('pdf.deleteAnnot', 'trash', () => { const e = ed(); if (e.selectedAnnot) e.removeAnnot(e.selectedAnnot); }, { enabled: () => has() && Boolean(ed().selectedAnnot) }),
    // forms
    'pdf.highlightFields': C('pdf.highlightFields', 'pdfFieldsOn', () => { const e = ed(); e.setShowFields(!e.showFields); app.refresh(); }, { checked: () => has() && ed().showFields }),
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
    'pdf.inkToText': C('cmd.inkText', 'inkText', () => inkToText()),
    'pdf.addImage': C('pdf.addImage', 'pdfAddImage', () => addImage()),
    'pdf.replaceImage': C('pdf.replaceImage', 'pdfReplaceImage', () => replaceImage(), { enabled: () => has() && Boolean(ed().selectedImage) }),
    'pdf.deleteImage': C('pdf.deleteImage', 'pdfDeleteImage', () => { const e = ed(); const im = e.selectedImage; return im ? e.edit('removeImage', [{ op: 'removeImage', page: im.page, name: im.name }]) : undefined; }, { enabled: () => has() && Boolean(ed().selectedImage) }),
    'pdf.turnImage': C('pdf.turnImage', 'pdfTurnImage', () => { const e = ed(); const im = e.selectedImage; if (im) e.moveImage(im, im.rect, 90); }, { enabled: () => has() && Boolean(ed().selectedImage) }),
    'pdf.compare': C('pdf.compare', 'pdfCompare', () => compareWith()),
    'pdf.compareLook': C('pdf.compareLook', 'pdfCompareLook', () => compareLook()),
    'pdf.saveArchive': C('pdf.saveArchive', 'pdfArchive', () => saveArchive()),
    'pdf.checkArchive': C('pdf.checkArchive', 'pdfArchiveCheck', () => checkArchive()),
    'pdf.addFont': C('pdf.addFont', 'pdfFont', () => chooseFont(''), { enabled: () => true }),
    'pdf.trustedCerts': C('pdf.trustedCerts', 'pdfTrust', () => trustedDialog(), { enabled: () => true }),
  };

  const selectedField = () => { const e = ed(); return e?.fields.find((f) => f.name === e.selectedField) ?? null; };

  const selectedPages = () => {
    const set = panelState.picked?.size ? [...panelState.picked] : pagesArg();
    return set.filter((p) => p < ed().pageCount).sort((a, b) => a - b);
  };
  const docName = () => baseName(app.activeName?.() ?? 'document');

  // The parts of the editor that live in files of their own, with their commands.
  const base = { ed, has, C, docName, parsePages, panelState, selectedPages, imagePage, selectedField: () => selectedField(), needFont: (e, text) => needFont(e, text) };
  const view = viewPart(app, base);
  const review = reviewPart(app, { ...base, pagesText: (e) => app.core('pdf.toText', { id: e.doc.id }) });
  const sheets = pagesPart(app, base);
  const forms = formsPart(app, base);
  const words = textPart(app, base);
  const shapes = shapesPart(app, base);
  const media = mediaPart(app, base);
  const many = pdfFind(app, { C, showTab: () => { panelState.bottom = 'files'; app.showPanel('bottom'); app.renderPanels('bottom'); } });
  const file = docPart(app, base);
  const fresh = newPart(app, base);
  const prod = prodPart(app, base);
  const tags = tagsPart(app, base);
  const aids = aidsPart(app, base);
  const spelling = spellPart(app, base);
  app.pdfToFolder = sheets.toFolder;
  for (const part of [view, review, sheets, forms, words, shapes, media, file, fresh, many, prod, tags, aids, spelling]) Object.assign(commands, part.commands);

  async function deletePages() {
    const e = ed();
    const pages = selectedPages();
    if (pages.length >= e.pageCount) { app.notify('warning', t('pdf.lastPage.cannotDelete')); return; }
    if (await confirmDialog({ title: t('pdf.deletePage'), message: t('pdf.deleteConfirm', { n: pages.length }), icon: 'pageDelete', danger: true }) !== 'yes') return;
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

  /** Puts pages, in their order, before page `before` (the page count: at the end). */
  async function putPages(pages, before) {
    const e = ed();
    const moving = new Set(pages);
    const rest = [...Array(e.pageCount).keys()].filter((p) => !moving.has(p));
    const at = rest.filter((p) => p < before).length;
    const list = [...pages].sort((a, b) => a - b);
    const order = [...rest.slice(0, at), ...list, ...rest.slice(at)];
    if (order.every((p, i) => p === i)) return;
    panelState.picked = new Set(list.length > 1 ? list.map((_, i) => at + i) : []);
    await e.edit('reorder', [{ op: 'reorder', order }]);
    e.go(at);
  }

  async function insertPdf() {
    const file = await app.chooseFile?.(['pdf']);
    if (!file) return;
    const e = ed();
    await e.edit('insertPdf', [{ op: 'insertPdf', at: e.page + 1, data: file.data }]);
  }

  async function insertImages() {
    const files = await app.choosePictures();
    if (!files.length) return;
    const e = ed();
    const pages = [];
    for (const file of files) pages.push(await imagePage(file));
    const pdf = await app.core('pdf.fromImages', { pages });
    await e.edit('insertImages', [{ op: 'insertPdf', at: e.page + 1, data: pdf }]);
  }

  async function extractDialog() {
    const e = ed();
    const v = await formDialog({ title: t('pdf.extract'), icon: 'pdfExtract', fields: [{ id: 'pages', label: t('pdf.pages'), icon: 'pagesPanel', value: panelState.picked?.size ? [...panelState.picked].map((p) => p + 1).join(',') : `${e.page + 1}`, placeholder: '1-3, 5', autofocus: true }] });
    if (!v) return;
    const pages = parsePages(v.pages, e.pageCount);
    if (!pages.length) return;
    const data = await app.core('pdf.extract', { id: e.doc.id, pages });
    await app.openBytes?.(`${docName()}-${t('pdf.extracted')}.pdf`, data);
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

  // ───────────────────────── forms

  async function flattenForm() {
    if (await confirmDialog({ title: t('pdf.flattenForm'), message: t('pdf.flattenConfirm'), icon: 'pdfFlatten' }) !== 'yes') return;
    await ed().edit('flatten', [{ op: 'flatten' }]);
  }

  function fieldMenu(e, event, name) {
    e.selectedField = name;
    app.contextMenu(app.menuItems(['pdf.fieldProps', 'pdf.copyField', 'pdf.deleteField', 'sep', 'pdf.tool.fieldDesign', 'pdf.tabOrder', 'pdf.resetForm', 'pdf.highlightFields']), { left: event.clientX, top: event.clientY });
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

  /** A smart card or token: its PKCS #11 module and PIN; its certificates join the list (the keys stay on it). */
  async function addToken() {
    const v = await formDialog({ title: t('pdf.cert.token'), icon: 'pdfToken', width: 520, note: t('pdf.cert.tokenNote'), fields: [
      { id: 'library', label: t('pdf.cert.tokenModule'), icon: 'folder', value: certStore().getItem(TOKEN_KEY) ?? '', placeholder: 'C:\\Windows\\System32\\vendor-pkcs11.dll', autofocus: true },
      { id: 'pin', label: t('pdf.cert.pin'), icon: 'lock', type: 'password', value: '' },
    ] });
    const library = String(v?.library ?? '').trim();
    if (!library) return 0;
    let items;
    try { items = await app.core('pdf.keyStores', { library, pin: v.pin }); } catch (error) {
      app.notify('error', /^PIN$/.test(String(error?.message ?? error)) ? t('pdf.cert.wrongPin') : String(error?.message ?? error));
      return 0;
    }
    certStore().setItem(TOKEN_KEY, library);
    const list = loadCerts();
    const fresh = items.filter((k) => !list.some((c) => c.key?.store === k.store && c.key?.handle === k.handle));
    for (const k of fresh) list.push({ id: randomB64(9), name: k.info?.subject || k.handle, info: k.info, key: { store: k.store, handle: k.handle, cert: k.cert, chain: k.chain ?? [] } });
    saveCerts(list);
    app.notify(items.length ? 'success' : 'warning', items.length ? t('pdf.cert.tokenAdded', { n: fresh.length }) : t('pdf.cert.tokenEmpty'));
    return fresh.length;
  }

  /** The identities the system's certificate store keeps (desktop): `{ id, name, info, key, system: true }`. */
  async function systemCerts() {
    if (!desktop) return [];
    const items = await app.core('pdf.keyStores', {}).catch(() => []);
    return items.filter((k) => k.info).map((k) => ({ id: `sys:${k.handle}`, name: k.info.subject || k.handle, info: k.info, key: { store: k.store, handle: k.handle, cert: k.cert, chain: k.chain ?? [] }, system: true }));
  }

  function certRows(list) {
    if (!list.length) return empty('pdfCerts', t('pdf.cert.none'));
    return `<div class="pdf-cert-list">${list.map((c) => `<div class="pdf-cert-row" data-cert="${escapeHtml(c.id)}">${icon('pdfCerts')}<span class="pdf-cert-text"><b>${escapeHtml(c.name)}</b><span>${escapeHtml([c.info?.organization, c.info?.email].filter(Boolean).join(' · ') || (c.info?.selfSigned ? t('pdf.cert.selfSigned') : c.info?.issuer ?? ''))}</span><span>${escapeHtml(t('pdf.cert.until', { date: (c.info?.notAfter ?? '').slice(0, 10) }))}</span></span>
      ${c.key ? '' : `<button type="button" class="icon-button" data-cert-act="export" title="${escapeHtml(t('pdf.cert.export'))}" aria-label="${escapeHtml(t('pdf.cert.export'))}">${icon('exportFile')}</button>`}
      <button type="button" class="icon-button" data-cert-act="delete" title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button></div>`).join('')}</div>`;
  }

  async function certificatesDialog() {
    const answer = await openDialog({
      id: 'certs', title: t('pdf.certificates'), icon: 'pdfCerts', width: 560,
      body: `<div class="pdf-certs">${certRows(loadCerts())}</div><p class="muted form-note">${escapeHtml(t('pdf.cert.storeNote'))}</p>`,
      buttons: [{ id: 'import', label: t('pdf.importCertificate'), icon: 'pdfCertImport' }, { id: 'create', label: t('pdf.createCertificate'), icon: 'pdfCertNew' }, ...(desktop ? [{ id: 'token', label: t('pdf.cert.token'), icon: 'pdfToken' }] : []), { id: 'ok', label: t('action.close'), icon: 'check', primary: true }],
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
    if (answer === 'token') await addToken();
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
    const list = await localFaces();
    if (!list.length) return false;
    const words = /gothic|myeongjo|batang|gulim|dotum|hangul|korean|cjk|\bkr\b|sans|mincho|song|hei|kai/i;
    // Plain sans faces first: they suit added text best (and read best for text recognition).
    // The faces known for the text's script come before all others, so they are tried however many fonts there are.
    const known = /[\uac00-\ud7af]/.test(text) ? null
      : /[\u3040-\u30ff]/.test(text) ? /yu ?gothic|meiryo|ms ?p?gothic|hiragino|\b(jp|japanese)\b/i
        : /[\u4e00-\u9fff]/.test(text) ? /yahei|simsun|simhei|dengxian|songti|heiti|kaiti|fangsong|pingfang|jhenghei|mingliu|\b(sc|tc|cn)\b/i
          : /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/.test(text) ? /^(segoe ui|arial|tahoma|times new roman|dejavu sans|geeza pro)( |$)|hebrew|arabic/i
            : null;
    const rank = (f) => (known?.test(f.family) ? 20 : 0) + (/[^\x00-\x7f]/.test(`${f.fullName}${f.family}`) ? 4 : 0) + (words.test(`${f.family} ${f.postscriptName}`) ? 2 : 0) + (/gothic|dotum|sans/i.test(f.family) ? 2 : 0) + (/^(regular|normal|book)$/i.test(f.style) ? 1 : 0);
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
    const system = await systemCerts();
    let certs = [...loadCerts(), ...system];
    if (!certs.length) { await startSign(); certs = [...loadCerts(), ...system]; if (!certs.length) return; }
    const signedAlready = (await app.core('pdf.signatures', { id: e.doc.id }).catch(() => [])).length > 0;
    const v = await bodyDialog({
      title: t('pdf.sign'), glyph: 'pdfSign', width: 500,
      body: formRows([
        formRow('pdfCerts', t('pdf.sign.certificate'), `<select data-field="cert">${certs.map((c) => opt(c.id, `${c.name}${c.info?.organization ? ` (${c.info.organization})` : ''}${c.system ? ` · ${t('pdf.cert.system')}` : c.key ? ` · ${t('pdf.cert.onToken')}` : ''}`, (certs.filter((x) => !x.system).pop() ?? certs[0]).id)).join('')}</select>`),
        formRow('lock', t('pdf.password'), '<input type="password" data-field="password" value=""/>'),
        formRow('comment', t('pdf.sign.reason'), `<input type="text" data-field="reason" value="${escapeHtml(t('pdf.sign.defaultReason'))}"/>`),
        formRow('home', t('pdf.sign.location'), '<input type="text" data-field="location" value=""/>'),
        // A certification is the first signature only: it says what may change after it.
        ...(signedAlready ? [] : [formRow('pdfCertify', t('pdf.sign.certify'), `<select data-field="certify">${[['0', 'none'], ['1', 'noChanges'], ['2', 'forms'], ['3', 'comments']].map(([v, k]) => opt(v, t(`pdf.sign.certify.${k}`), '0')).join('')}</select>`)]),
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
    const who = cert.key ? { key: { ...cert.key, pin: v.password } } : { p12: cert.p12, password: v.password };
    const args = { ...who, reason: v.reason, location: v.location, ...where, ...(Number(v.certify) > 0 ? { certify: Number(v.certify) } : {}) };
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
      if (/^PIN$/.test(String(error?.message ?? error))) { app.notify('warning', t('pdf.cert.wrongPin')); return; }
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
    if (!e) return;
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

  /** The pen strokes chosen, or all on the page, as text. */
  async function inkToText() {
    try {
      const n = await ed().inkToText();
      app.notify(n ? 'success' : 'info', t(n ? 'ink.text.done' : n === null ? 'ink.text.none' : 'ink.text.nothing', { n }));
    } catch (error) { app.notify('error', String(error?.message ?? error)); }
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

  async function compareWith() {
    const e = ed();
    const file = await app.chooseFile?.(['pdf']);
    if (!file) return;
    const r = await withPassword((password) => app.core('pdf.compare', { id: e.doc.id, data: file.data, password }));
    if (!r) return;
    showChanges(e, { ...r, name: file.name });
    app.notify(r.same ? 'success' : 'info', r.same ? t('pdf.compare.same') : t('pdf.compare.found', { n: r.changes.length }));
  }

  function showChanges(e, r) {
    e.setChanges(r);
    panelState.bottom = 'changes';
    app.showPanel('bottom');
    app.renderPanels('bottom');
  }

  /** Runs `work` with a file that may ask for its password; `null` when the person gives up. */
  async function withPassword(work) {
    let password;
    for (let tries = 0; tries < 4; tries += 1) {
      try { return await work(password); } catch (error) {
        if (!/password/i.test(String(error?.message ?? error))) throw error;
        const v = await formDialog({ title: t('pdf.passwordTitle'), icon: 'lock', fields: [{ id: 'password', label: tries ? t('pdf.passwordWrong') : t('pdf.password'), icon: 'lock', type: 'password', value: '', autofocus: true }] });
        if (!v) return null;
        password = v.password;
      }
    }
    return null;
  }

  /** Page against page as they look: pictures, drawings, colours and places, not only the words. */
  async function compareLook() {
    const e = ed();
    const chosen = await app.chooseFile?.(['pdf']);
    if (!chosen) return;
    const other = await withPassword((password) => app.core('pdf.open', { name: chosen.name, data: chosen.data, password }));
    if (!other) return;
    const changes = [];
    const both = Math.min(e.pageCount, other.pages.length);
    const progress = openProgress({ title: t('pdf.compareLook').replace(/…$/, ''), detail: chosen.name, glyph: 'pdfCompareLook', large: true });
    try {
      for (let page = 0; page < both; page += 1) {
        progress.set(page / both, t('pdf.progress.pages', { n: page + 1, total: both }));
        const r = await progress.run(() => app.core('pdf.compareLook', { id: e.doc.id, other: other.id, page }));
        const note = [r.sizes ? t('pdf.compareLook.size') : '', r.rects.length ? t('pdf.compareLook.places', { n: r.rects.length, share: r.share < 0.1 ? '< 0.1' : r.share.toFixed(1) }) : ''].filter(Boolean).join(' · ');
        if (note) changes.push({ kind: 'look', page, rects: r.rects, note });
      }
      for (let page = both; page < e.pageCount; page += 1) changes.push({ kind: 'look', page, rects: [], note: t('pdf.compareLook.onlyHere') });
      if (other.pages.length > both) changes.push({ kind: 'look', page: e.pageCount - 1, rects: [], note: t('pdf.compareLook.onlyThere', { n: other.pages.length - both }) });
    } catch (error) {
      if (!(error instanceof Cancelled)) throw error;
      return;
    } finally {
      progress.close();
      await app.core('pdf.close', { id: other.id }).catch(() => {});
    }
    showChanges(e, { same: !changes.length, changes, look: true, name: chosen.name });
    app.notify(changes.length ? 'info' : 'success', changes.length ? t('pdf.compareLook.found', { n: new Set(changes.map((c) => c.page)).size }) : t('pdf.compareLook.same'));
  }

  async function saveArchive(chosen = null) {
    const e = ed();
    const pick = chosen ? { level: chosen } : await file.archiveLevel(t('pdf.saveArchive'), 'pdfArchive', true);
    if (!pick) return;
    const { level, press } = pick;
    const data = await inStep(e, () => app.core('pdf.save', { id: e.doc.id, pdfa: level, ...(press ? { press } : {}), time: nowSeconds() })).catch((error) => { if (error instanceof Cancelled) return null; throw error; });
    if (!data) return;
    const kind = levelName(level).replace('/', '');
    await app.saveBytesAs?.(`${docName()}-${kind}.pdf`, data, [{ name: 'PDF', extensions: ['pdf'] }]);
    // What the copy still breaks of the rules (nothing, as a rule).
    const issues = await archiveIssues(e, level, true).catch(() => []);
    if (issues.length) app.notify('warning', t('pdf.pdfa.left', { list: issueList(issues), kind: levelName(level) }));
  }

  /** Work on every page of the file, with the window that says so drawn before it starts. */
  async function inStep(e, work) {
    if (e.pageCount < 3) return work();
    const progress = openProgress({ title: t('pdf.pdfa.working'), glyph: 'pdfArchive', large: true });
    try { return await progress.run(work); } finally { progress.close(); }
  }

  const issueList = (issues) => issues.map(issueText).join(' · ');

  /** What breaks the rules of an archive level: the core's check, and what the level itself asks for. */
  async function archiveIssues(e, level, converted) {
    const access = level[0] !== 'x' && /[ua]$/.test(level) ? await file.accessList(e) : [];
    if (level === 'ua') return access.filter((c) => !c.ok && !['bookmarks', ...(converted ? ['showTitle'] : [])].includes(c.code)).map((c) => ({ code: c.code, count: c.count, access: true }));
    const list = (await inStep(e, () => app.core('pdf.archiveCheck', { id: e.doc.id, level, converted, time: nowSeconds() }))).filter((i) => !(level[0] === '3' && i.code === 'embeddedFiles'));
    return [...list, ...access.filter((c) => !c.ok && c.code === 'characters').map((c) => ({ code: c.code, count: c.count, access: true }))];
  }
  const issueText = (i) => (i.access ? t('pdf.pdfa.missing', { what: t(`pdf.access.${i.code}`, null, i.code) }) : t(PDFA_CODES.includes(i.code) ? `pdf.pdfa.${i.code}` : 'pdf.pdfa.other', { detail: String(i.detail ?? '').replace(/\bpage (\d+)/g, (_, n) => t('pdf.pdfa.page', { n })) }));

  /** The document against the rules of an archive level, and whether saving as that level fixes what fails. */
  async function checkArchive() {
    const e = ed();
    const level = await file.archiveLevel(t('pdf.checkArchive'), 'pdfArchiveCheck');
    if (!level) return [];
    // The accessible-file standard is the accessibility check's matter.
    if (level === 'ua') { await app.run('pdf.access'); return []; }
    const issues = await archiveIssues(e, level, false).catch((error) => { if (error instanceof Cancelled) return null; throw error; });
    if (!issues) return [];
    const left = issues.length ? await archiveIssues(e, level, true) : [];
    const rows = issues.map((i) => `<div class="pdf-pdfa-row">${icon(left.some((l) => l.code === i.code) ? 'warning' : 'check')}<span>${escapeHtml(issueText(i))}</span><span class="nav-meta">${i.count}</span></div>`).join('');
    const note = !issues.length ? t('pdf.pdfa.passes') : t(left.length ? 'pdf.pdfa.someLeft' : 'pdf.pdfa.fixable', { kind: levelName(level) });
    const answer = await openDialog({
      id: 'pdfa', title: t('pdf.checkArchive'), icon: 'pdfArchiveCheck', width: 560,
      body: `${rows ? `<div class="pdf-pdfa-list">${rows}</div>` : ''}<p class="muted form-note">${escapeHtml(note)}</p>`,
      buttons: [...(issues.length ? [{ id: 'save', label: t('pdf.saveArchive'), icon: 'pdfArchive' }] : []), { id: 'ok', label: t('action.close'), icon: 'check', primary: true }],
    });
    if (answer === 'save') await saveArchive(level);
    return issues;
  }

  async function editAnnot(e, annot, fresh = false) {
    if (annot.type === 'link') { await linkAt(e, annot.page, annot.rect, annot); return; }
    const textual = ['text', 'freeText', 'highlight', 'underline', 'strikeout', 'squiggly', 'square', 'circle', 'ink', 'line', 'arrow', 'stamp', 'polygon', 'polyLine', 'caret', 'redact'].includes(annot.type);
    if (!textual) { if (annot.type === 'file') await review.hooks.openAttached(e, annot); return; }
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

  /** Selected text: copy, the marks (put on it at once) and find, as a strip of icons. */
  function textStrip(e, range) {
    const strip = app.menuItems(['copy', 'pdf.tool.highlight', 'pdf.tool.underline', 'pdf.tool.strikeout', 'pdf.tool.squiggly', 'selectAll', 'find']);
    for (const item of strip) {
      const mark = /^pdf\.tool\.(\w+)$/.exec(item.id)?.[1];
      if (mark) Object.assign(item, { checked: undefined, run: () => { const s = getSelection(); s.removeAllRanges(); s.addRange(range); e.markSelection(mark); } });
    }
    return [...strip, 'sep'];
  }

  async function contextMenu(e, event, annot) {
    const at = { left: event.clientX, top: event.clientY };
    e.lastPoint = e.pageAt(event);
    const range = !annot && String(getSelection()).trim() ? getSelection().getRangeAt(0).cloneRange() : null;
    if (!annot && !range && e.lastPoint && e.tool === 'select') await e.pickImage(e.lastPoint, true);
    // The drawing under the pointer (those picked already stay picked).
    if (!annot && !range && e.lastPoint && e.tool === 'editShape') {
      const [x, y, w, h] = e.shapes?.page === e.lastPoint.page ? e.shapes.rect : [0, 0, -1, -1];
      const p = e.lastPoint;
      if (!(p.x >= x && p.y >= y && p.x <= x + w && p.y <= y + h)) await pickShape(e, p);
    }
    const drawing = e.shapes && !annot && !range ? ['cut', 'copy', 'paste', 'pdf.duplicatePicked', 'pdf.shapeToPage', 'pdf.shapeFill', 'pdf.shapeLine', 'pdf.shapeWidth', 'pdf.turnShape', 'pdf.deleteShape'] : [];
    const picture = e.selectedImage && !annot && !range ? ['pdf.copyPicture', 'pdf.savePicture', 'pdf.replaceImage', 'pdf.turnImage', 'pdf.flipImageH', 'pdf.flipImageV', 'pdf.tool.cropPicture', 'pdf.adjustImage', 'pdf.deleteImage', 'sep'] : [];
    const tint = annot && { label: t('slide.color'), icon: 'textColor', run: () => swatchMenu(at, (c) => c && e.updateAnnot({ ...annot, color: c })) };
    let items;
    if (annot?.type === 'link') items = app.menuItems(['cut', 'copy', 'paste', 'pdf.duplicatePicked', 'pdf.editAnnot', 'pdf.deleteAnnot']);
    else if (annot) items = [...app.menuItems(['cut', 'copy', 'paste', 'pdf.duplicatePicked', 'pdf.editAnnot', 'pdf.replyAnnot', 'pdf.noteState']), ...(annot.type === 'file' ? [{ label: t('pdf.attach.open'), icon: 'pdfAttachSave', run: () => review.hooks.openAttached(e, annot) }] : []), tint, 'sep', ...app.menuItems([...(annot.type === 'redact' ? ['pdf.applyRedactions'] : annot.type === 'ink' ? ['pdf.inkToText'] : []), 'pdf.deleteAnnot'])];
    else if (range) items = [...textStrip(e, range), ...app.menuItems(['pdf.tool.redactText', 'pdf.addBookmark', 'sep', 'pdf.copyTable', 'pdf.tool.editText', 'sep', 'pdf.readAloud'])];
    else if (drawing.length) items = app.menuItems(drawing);
    else if (picture.length) items = app.menuItems(picture);
    else items = app.menuItems([...(e.tool === 'editImage' ? ['pdf.addImage', 'sep'] : []), 'paste', 'selectAll', 'pdf.copyTable', 'pdf.tool.copyArea', 'sep', 'pdf.tool.select', 'pdf.tool.hand', 'pdf.tool.highlight', 'pdf.tool.note', 'pdf.tool.freeText', 'sep', 'pdf.tool.editText', 'pdf.tool.addText', 'pdf.tool.editImage', 'pdf.tool.editShape', 'pdf.addBookmark', 'sep', 'pdf.rotateRight', 'pdf.rotateLeft', 'pdf.insertBlank', 'pdf.duplicatePage', 'pdf.deletePage', 'sep', 'pdf.properties']);
    // Pasted from this menu, it comes to where the menu was opened.
    const spot = e.lastPoint;
    for (const item of items) if (item.id === 'paste' && spot) item.run = () => e.paste(spot);
    items.push(...(app.extraMenu?.('pdf') ?? []));
    app.contextMenu(items, at);
  }

  // ───────────────────────── menus and tool bars

  function menus(menuItems) {
    const group = (label, glyph, ids) => ({ label: t(label), icon: glyph, items: menuItems(ids) });
    return {
      insert: menuItems(['pdf.tool.addText', 'pdf.addImage', 'pdf.tool.stamp', 'pdf.insertMedia', 'pdf.tool.link', 'pdf.attach', 'sep', 'pdf.insertBlank', 'pdf.insertPdf', 'pdf.insertImages']),
      edit: [...menuItems(['undo', 'redo', 'sep', 'cut', 'copy', 'paste', 'pdf.duplicatePicked', 'selectAll', 'pdf.copyTable', 'pdf.tool.copyArea', 'sep', 'find', 'pdf.findNext', 'pdf.findPrev', 'pdf.findInFiles', 'sep', 'pdf.tool.editText', 'pdf.tool.addText', 'pdf.tool.link', 'pdf.autoLinks', 'sep']),
        group('pdf.menu.pictures', 'picture', ['pdf.tool.editImage', 'pdf.addImage', 'sep', 'pdf.replaceImage', 'pdf.turnImage', 'pdf.flipImageH', 'pdf.flipImageV', 'pdf.tool.cropPicture', 'pdf.adjustImage', 'pdf.deleteImage', 'sep', 'pdf.copyPicture', 'pdf.savePicture', 'pdf.allPictures', 'pdf.saveMedia']),
        group('pdf.menu.drawings', 'pdfPickShape', ['pdf.tool.editShape', 'sep', 'pdf.shapeFill', 'pdf.shapeLine', 'pdf.shapeWidth', 'pdf.turnShape', 'pdf.shapeToPage', 'pdf.deleteShape']),
        group('pdf.menu.bookmarks', 'bookmark', ['pdf.addBookmark', 'pdf.editBookmark', 'pdf.deleteBookmark', 'pdf.bookmarkHere', 'sep', 'pdf.bookmarkUp', 'pdf.bookmarkDown', 'pdf.bookmarkIn', 'pdf.bookmarkOut', 'sep', 'pdf.autoBookmarks']),
        ...menuItems(['sep', 'settings'])],
      annotate: [
        ...menuItems(['pdf.tool.select', 'pdf.tool.hand', 'sep', 'pdf.tool.highlight', 'pdf.tool.underline', 'pdf.tool.strikeout', 'pdf.tool.squiggly', 'pdf.tool.caret', 'pdf.tool.replaceText', 'sep', 'pdf.tool.note', 'pdf.tool.freeText', 'pdf.tool.callout', 'pdf.tool.attachNote', 'sep', 'spelling', 'sep']),
        group('pdf.menu.shapes', 'pdfSquare', ['pdf.tool.ink', 'pdf.inkToText', 'pdf.tool.square', 'pdf.tool.circle', 'pdf.tool.line', 'pdf.tool.arrow', 'pdf.tool.polygon', 'pdf.tool.polyLine', 'pdf.tool.cloud']),
        group('pdf.menu.stamps', 'pdfStamp', ['pdf.tool.stamp', 'pdf.ownStamp']),
        group('pdf.menu.measure', 'pdfMeasure', ['pdf.tool.measure', 'pdf.tool.measurePerimeter', 'pdf.tool.measureArea', 'pdf.measureScale', 'sep', 'pdf.exportMeasures']),
        group('pdf.menu.media', 'pdfInsertMedia', ['pdf.insertMedia', 'pdf.tool.mediaBox', 'pdf.tool.sound']),
        group('pdf.menu.redact', 'pdfRedact', ['pdf.tool.redact', 'pdf.tool.redactText', 'pdf.redactSearch', 'pdf.redactPages', 'sep', 'pdf.applyRedactions']),
        ...menuItems(['sep', 'pdf.toolColor', 'pdf.strokeWidth', 'pdf.tool.eraser', 'sep', 'pdf.editAnnot', 'pdf.replyAnnot', 'pdf.noteState', 'pdf.deleteAnnot', 'sep']),
        group('pdf.menu.notes', 'comment', ['pdf.noteSummary', 'pdf.exportNotes', 'pdf.importNotes', 'sep', 'pdf.flattenNotes', 'pdf.deleteNotes']),
      ],
      forms: [...menuItems(['pdf.highlightFields', 'sep', 'pdf.tool.textField', 'pdf.tool.checkBox', 'pdf.tool.radioButton', 'pdf.tool.dropDown', 'pdf.tool.listBox', 'pdf.tool.pushButton', 'pdf.tool.signatureField', 'pdf.detectFields', 'sep', 'pdf.tool.fieldDesign', 'pdf.fieldProps', 'pdf.copyField', 'pdf.deleteField', 'pdf.tabOrder', 'sep', 'pdf.resetForm', 'pdf.flattenForm']),
        group('pdf.menu.data', 'pdfExportData', ['pdf.exportData', 'pdf.importData', 'pdf.collectData']), 'sep',
        ...menuItems(['pdf.signHere', 'pdf.sign', 'pdf.signatures', 'pdf.checkAgain', 'pdf.keepValidation']),
        group('pdf.menu.certs', 'pdfCerts', ['pdf.certificates', 'pdf.createCertificate', 'pdf.importCertificate', 'pdf.trustedCerts'])],
      pages: [...menuItems(['pdf.insertBlank', 'pdf.insertPdf', 'pdf.insertImages', 'pdf.replacePages', 'pdf.duplicatePage', 'pdf.deletePage', 'sep', 'pdf.rotateRight', 'pdf.rotateLeft', 'pdf.rotate180', 'sep', 'pdf.movePageUp', 'pdf.movePageDown', 'pdf.reversePages', 'sep', 'pdf.tool.cropBox', 'pdf.crop', 'pdf.resizePages', 'sep', 'pdf.pageBoxes', 'pdf.printerMarks', 'sep', 'pdf.headerFooter', 'pdf.editHeaderFooter', 'pdf.pageNumbers', 'pdf.bates', 'pdf.batesFiles', 'pdf.pageLabels', 'sep', 'pdf.watermark', 'pdf.background', 'pdf.removeMarks', 'sep']),
        group('pdf.menu.impose', 'pdfNup', ['pdf.nup', 'pdf.booklet', 'pdf.poster'])],
      tools: [...menuItems(['pdf.merge', 'pdf.split', 'pdf.extract', 'sep', 'pdf.compare', 'pdf.compareLook', 'pdf.ocr', 'pdf.spelling', 'pdf.optimize', 'sep', 'pdf.protect', 'pdf.protectCert', 'pdf.removeProtection', 'pdf.sanitize', 'sep', 'pdf.access', 'pdf.accessFix', 'sep', 'pdf.actionWizard', 'sep']),
        group('pdf.menu.tags', 'pdfTagAdd', ['pdf.tagAdd', 'pdf.tagDelete', 'sep', 'pdf.tagUp', 'pdf.tagDown', 'pdf.tagIn', 'pdf.tagOut', 'sep', 'pdf.tool.tagBox', 'pdf.readingOrder', 'pdf.tableEditor']),
        group('pdf.menu.press', 'pdfSeparations', ['pdf.outputPreview', 'pdf.flattenPreview', 'sep', 'pdf.fixHairlines', 'pdf.convertColors']),
        group('pdf.menu.portfolio', 'pdfPortfolio', ['pdf.portfolio', 'pdf.makePortfolio']),
        group('pdf.menu.convert', 'exportFile', ['pdf.toWord', 'pdf.toSheet', 'pdf.toSlides', 'pdf.exportText', 'pdf.exportImage', 'sep', 'pdf.saveArchive', 'pdf.checkArchive']),
        group('pdf.menu.create', 'pdfFile', ['newPdf', 'pdf.fromClipboard', 'pdf.fromCamera']),
        group('pdf.menu.file', 'layers', ['pdf.parts', 'pdf.attach', 'pdf.addLayer', 'pdf.flattenLayers', 'sep', 'pdf.opening']),
        ...menuItems(['sep', 'pdf.printSetup', 'pdf.addFont', 'pdf.properties'])],
      view: [
        { label: t('submenu.zoom'), icon: 'zoomIn', items: [...menuItems(['zoomIn', 'zoomOut', 'zoom100', 'pdf.fitWidth', 'pdf.fitPage']), 'sep', ...ZOOMS.map((z) => ({ label: `${Math.round(z * 100)}%`, icon: 'zoomIn', disabled: !has(), run: () => ed().setZoom(z / uiZoom()) }))] },
        group('pdf.menu.layout', 'pdfTwoPages', ['pdf.view.single', 'pdf.view.scroll', 'pdf.view.two', 'pdf.view.twoScroll', 'sep', 'pdf.view.cover']),
        group('pdf.navigate', 'goTo', ['pdf.firstPage', 'pdf.prevPage', 'pdf.nextPage', 'pdf.lastPage', 'sep', 'pdf.goToPage', 'pdf.back', 'pdf.forth']),
        group('pdf.menu.paper', 'pdfPaperDark', ['pdf.paper.white', 'pdf.paper.sepia', 'pdf.paper.dark']),
        group('pdf.menu.aids', 'pdfRulers', ['pdf.turnViewRight', 'pdf.turnViewLeft', 'sep', 'pdf.rulers', 'pdf.grid', 'pdf.gridSize', 'pdf.snap', 'pdf.clearGuides', 'sep', 'pdf.loupe']),
        group('pdf.menu.articles', 'pdfArticles', ['pdf.articles', 'pdf.tool.articleBox', 'sep', 'pdf.transition']),
        'sep', ...menuItems(['pdf.present', 'pdf.reading', 'pdf.splitView', 'pdf.readAloud', 'sep', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', 'sep']),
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
    ['pdf.view.two', 'pdf.splitView', 'pdf.present'],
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
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['pdf.tool.editText', 'pdf.tool.addText', 'pdf.tool.editImage', 'pdf.tool.editShape'])}
      <div class="tool-group">${h.split('pdf.toolColor')}${h.split('pdf.strokeWidth')}</div>
      <span class="tool-sep" aria-hidden="true"></span>
      <div class="tool-group format-fields"><span class="pdf-page-box"><input id="pdf-page" class="stepper-value" type="text" value="1" aria-label="${escapeHtml(t('pdf.page'))}"/><span id="pdf-pages" class="stepper-unit">/ 1</span></span></div>
      ${h.group(['pdf.insertBlank', 'pdf.deletePage', 'pdf.extract'])}
    </div></div>`;
  }

  function formatbarState(host) {
    const e = ed();
    for (const el of host.querySelectorAll('input')) el.disabled = !e;
    if (!e) return;
    const page = host.querySelector('#pdf-page');
    if (page && document.activeElement !== page) page.value = e.labelOf(e.page);
    const total = host.querySelector('#pdf-pages');
    if (total) total.textContent = e.doc.labels?.length ? `(${e.page + 1}) / ${e.pageCount}` : `/ ${e.pageCount}`;
    const swatch = host.querySelector('[data-command="pdf.toolColor"] .split-swatch');
    if (swatch) swatch.style.background = e.toolColor[e.tool] ?? e.toolColor.highlight;
  }

  function formatbarChange(el) {
    const e = ed();
    if (!e) return false;
    if (el.id === 'pdf-page') {
      // A label of the file ("iv", "A-3"), else the number of the page.
      const at = (e.doc.labels ?? []).indexOf(el.value.trim());
      const n = Number(el.value);
      if (at >= 0) e.go(at); else if (n >= 1) e.go(Math.min(e.pageCount, Math.round(n)) - 1);
      el.value = e.labelOf(e.page);
      e.focus();
      return true;
    }
    return false;
  }

  // ───────────────────────── panels

  /** What can be put on a page: diagrams first, then pictures, texts and media. */
  const toolsTab = toolPanel(app, {
    layer: () => null, command: (id) => commands[id] ?? app.command(id), panelState, shapeList: () => [null], store: 'myomnidocs.pdfToolsFolded',
    groups: [
      ['diagrams', EMBED_TOOLS],
      ['objects', ['pdf.tool.addText', 'pdf.addImage', 'pdf.tool.stamp', 'pdf.insertMedia', 'pdf.tool.link', 'pdf.attach']],
    ],
  });
  const LEFT_TABS = () => [structureTab(), ['thumbs', 'pagesPanel', t('pdf.panel.pages')], ['tools', 'iconInsert', t('menu.insert')], ['outline', 'bookmark', t('pdf.panel.outline')], ['annots', 'comment', t('pdf.panel.annots')], ['fields', 'pdfTextField', t('pdf.panel.fields')], ['sigs', 'pdfSigCheck', t('pdf.panel.sigs')], ['parts', 'layers', t('pdf.panel.parts')]];
  const RIGHT_TABS = () => [['props', 'docProps', t('pdf.panel.props')], ['annot', 'pdfNote', t('pdf.panel.annot')], ['access', 'pdfAccess', t('pdf.panel.access')]];
  const thumbCache = new Map();
  const thumbWidths = new Map();
  const thumbKey = (e, i) => `${e.doc.id}:${i}:${e.editCount ?? 0}`;

  function renderLeft(host, open) {
    const e = ed();
    const tab = panelState.left;
    let body = '';
    if (!e) body = empty('info', t('bottom.noDocument'));
    else if (tab === 'thumbs') {
      const picked = panelState.picked ?? new Set();
      body = `<div class="pdf-thumbs" data-pdf-thumbs>${e.doc.pages.map((p, i) => `<div class="pdf-thumb ${i === e.page ? 'active' : ''} ${picked.has(i) ? 'picked' : ''}" data-act="page:${i}" data-thumb="${i}" draggable="true"><div class="pdf-thumb-box" style="aspect-ratio:${p.width}/${p.height}"><img alt="" data-thumb-img="${i}" ${thumbCache.has(thumbKey(e, i)) ? `src="${thumbCache.get(thumbKey(e, i))}"` : ''}/></div><span class="thumb-num">${escapeHtml(e.labelOf(i))}</span></div>`).join('')}</div>`;
    } else if (tab === 'structure') body = file.renderStructure(e);
    else if (tab === 'outline') body = file.renderOutline(e);
    else if (tab === 'tools') body = toolsTab.html();
    else if (tab === 'parts') body = file.renderParts(e);
    else if (tab === 'fields') {
      body = (e.fields.length
        ? e.fields.map((f) => `<button type="button" class="nav-item ${e.selectedField === f.name ? 'active' : ''}" data-act="field:${escapeHtml(f.name)}">${icon(FIELD_ICONS[f.type] ?? 'pdfTextField')}<b>${escapeHtml(f.name)}</b><span>${escapeHtml(fieldShown(f))}</span></button>`).join('')
        : empty('pdfTextField', t('pdf.noFields')))
        + buttons([['pdf.highlightFields', 'pdfFieldsOn', t('pdf.highlightFields')], ['pdf.fieldProps', 'pdfFieldProps', t('pdf.fieldProps')], ['pdf.detectFields', 'pdfDetectFields', t('pdf.detectFields')], ['pdf.tabOrder', 'pdfTabOrder', t('pdf.tabOrder')], ['pdf.exportData', 'pdfExportData', t('pdf.exportData')], ['pdf.importData', 'pdfImportData', t('pdf.importData')], ['pdf.resetForm', 'pdfFormReset', t('pdf.resetForm')], ['pdf.flattenForm', 'pdfFlatten', t('pdf.flattenForm')]], { compact: true });
    } else if (tab === 'sigs') {
      body = signaturesBody(e);
    } else body = review.renderList(e);
    host.innerHTML = sidePanel({ side: 'left', open, tabs: LEFT_TABS(), tab, body, glyph: 'navigator' });
    if (e && tab === 'thumbs') { wireThumbs(host); loadThumbs(host, e); host.querySelector('.pdf-thumb.active')?.scrollIntoView({ block: 'nearest' }); }
  }

  function fieldShown(f) {
    if (f.type === 'signature') return f.signed ? t('pdf.field.signed') : t('pdf.field.unsigned');
    if (f.type === 'push') return f.caption ?? '';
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
      const stamp = s.timestamp ? (s.timestamp.valid ? `${localTime(s.timestamp.time)}${s.timestamp.authority ? ` · ${s.timestamp.authority}` : ''}` : t('pdf.sig.timestampBad')) : '';
      return section(state === 'bad' ? 'warning' : 'pdfSigCheck', s.signer?.subject || s.name || t('pdf.sig.unknown'), [
        row(state === 'bad' ? 'error' : 'check', t('pdf.sig.status'), `<span class="pdf-sig-state ${state}">${escapeHtml(status)}</span>`),
        row('info', t('pdf.sig.trust'), `<span class="pdf-sig-trust">${escapeHtml(trust)}</span>`),
        row('clock', t('pdf.sig.time'), `<code>${escapeHtml(localTime(s.signingTime) || '—')}</code>`),
        revRow(t('pdf.rev'), rev),
        s.revocation?.certs?.length ? `<ul class="pdf-rev-list">${revocationDetails(s.revocation)}</ul>` : '',
        stamp ? row(s.timestamp.valid ? 'pdfTimestamp' : 'warning', t('pdf.sig.timestamp'), `<span class="pdf-sig-stamp">${escapeHtml(stamp)}</span>`) : '',
        s.timestamp?.valid ? row(s.timestamp.trusted ? 'check' : 'info', t('pdf.sig.timestampTrust'), `<span>${escapeHtml(t(s.timestamp.trusted ? 'pdf.sig.timestampTrusted' : 'pdf.sig.timestampUntrusted'))}</span>`) : '',
        stampRev ? `${revRow(t('pdf.rev.timestamp'), stampRev)}<ul class="pdf-rev-list">${revocationDetails(s.timestamp.revocation)}</ul>` : '',
        !s.trusted && s.trustProblem && !s.selfSigned ? row('info', t('pdf.sig.trustWhy'), `<span>${escapeHtml(trustText(s.trustProblem))}</span>`) : '',
        s.ltv || s.revocation?.embedded ? row('pdfCerts', t('pdf.sig.ltv'), `<span>${escapeHtml(t(s.revocation?.embedded ? 'pdf.sig.ltvFull' : 'pdf.sig.ltvYes'))}</span>`) : '',
        s.reason ? row('comment', t('pdf.sign.reason'), `<span>${escapeHtml(s.reason)}</span>`) : '',
        s.location ? row('home', t('pdf.sign.location'), `<span>${escapeHtml(s.location)}</span>`) : '',
        row('pagesPanel', t('pdf.page'), `<code>${s.page >= 0 ? s.page + 1 : '—'}</code>`),
        s.error ? row('warning', t('pdf.sig.error'), `<span>${escapeHtml(s.error)}</span>`) : '',
        actions([[`sig:${i}`, 'goTo', t('pdf.sig.show')], ...(!s.trusted && s.signerCert && s.valid && rev.state !== 'bad' ? [[`trustSig:${i}`, 'pdfTrust', t('pdf.sig.trustThis')]] : [])]),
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
    const imgs = [...host.querySelectorAll('[data-thumb-img]')];
    // As fine as they are shown: the panel may be dragged wider (steps of 240 pixels).
    const needed = () => Math.min(1440, Math.max(240, Math.ceil(((imgs[0]?.clientWidth ?? 0) * Math.min(2, globalThis.devicePixelRatio || 1)) / 240) * 240));
    const observer = new IntersectionObserver(async (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        const i = Number(entry.target.dataset.thumbImg);
        const key = thumbKey(e, i);
        const width = needed();
        if (!thumbCache.has(key) || thumbWidths.get(key) < width) {
          const out = await app.core('pdf.thumb', { id: e.doc.id, page: i, width }).catch(() => null);
          if (!out) continue;
          thumbCache.delete(key);
          thumbCache.set(key, `data:image/png;base64,${out.png}`);
          thumbWidths.set(key, width);
          // (Wide pictures are large: fewer of them are kept.)
          while (thumbCache.size > Math.max(60, 600 * (240 / width) ** 2)) { const old = thumbCache.keys().next().value; thumbCache.delete(old); thumbWidths.delete(old); }
        }
        if (entry.target.src !== thumbCache.get(key)) entry.target.src = thumbCache.get(key);
      }
    }, { root: host.querySelector('.panel-body') ?? host, rootMargin: '300px' });
    imgs.forEach((img) => observer.observe(img));
    const list = host.querySelector('[data-pdf-thumbs]');
    let had = needed();
    let timer = 0;
    if (list) new ResizeObserver((entries, watcher) => {
      if (!list.isConnected) { watcher.disconnect(); observer.disconnect(); return; }
      clearTimeout(timer);
      timer = setTimeout(() => { const now = needed(); if (now > had && list.isConnected) { had = now; imgs.forEach((img) => { observer.unobserve(img); observer.observe(img); }); } }, 250);
    }).observe(list);
  }

  function wireThumbs(host) {
    const list = host.querySelector('[data-pdf-thumbs]');
    if (!list || list.dataset.wired) return;
    list.dataset.wired = '1';
    let moving = null; let before = 0;
    list.tabIndex = -1;
    list.addEventListener('click', (event) => {
      const th = event.target.closest('[data-thumb]');
      list.focus({ preventScroll: true });
      if (!th || !(event.ctrlKey || event.metaKey || event.shiftKey)) { panelState.picked = new Set(); return; }
      event.stopPropagation();
      const i = Number(th.dataset.thumb);
      const picked = panelState.picked ?? (panelState.picked = new Set());
      if (!picked.size) picked.add(ed().page); // the page in view is the first one picked
      if (event.shiftKey) { const a = Math.min(ed().page, i); const b = Math.max(ed().page, i); for (let p = a; p <= b; p += 1) picked.add(p); }
      else if (picked.has(i) && picked.size > 1) picked.delete(i); else picked.add(i);
      app.renderPanels('left');
      host.querySelector('[data-pdf-thumbs]')?.focus({ preventScroll: true });
    }, true);
    list.addEventListener('keydown', (event) => {
      const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (event.key === 'Delete') { event.preventDefault(); app.run('pdf.deletePage'); }
      else if (event.key.toLowerCase() === 'a' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); event.stopPropagation(); panelState.picked = new Set(Array(ed().pageCount).keys()); app.renderPanels('left'); host.querySelector('[data-pdf-thumbs]')?.focus({ preventScroll: true }); }
      else if (step && !event.ctrlKey && !event.altKey) { event.preventDefault(); panelState.picked = new Set(); ed().go(ed().page + step); requestAnimationFrame(() => { const now = host.querySelector('[data-pdf-thumbs]'); now?.focus({ preventScroll: true }); now?.querySelector('.active')?.scrollIntoView({ block: 'nearest' }); }); }
    });
    const unmark = () => list.querySelectorAll('.drop-before, .drop-after').forEach((n) => n.classList.remove('drop-before', 'drop-after'));
    list.addEventListener('dragstart', (event) => {
      const i = Number(event.target.closest('[data-thumb]')?.dataset.thumb ?? -1);
      moving = i < 0 ? null : panelState.picked?.has(i) ? [...panelState.picked] : [i];
      event.dataTransfer.effectAllowed = 'move';
    });
    list.addEventListener('dragover', (event) => {
      if (!moving) return;
      event.preventDefault();
      unmark();
      const over = event.target.closest('[data-thumb]') ?? list.lastElementChild;
      const r = over.getBoundingClientRect();
      const after = event.clientY > (r.top + r.bottom) / 2;
      over.classList.add(after ? 'drop-after' : 'drop-before');
      before = Number(over.dataset.thumb) + (after ? 1 : 0);
    });
    list.addEventListener('drop', (event) => { if (!moving) return; event.preventDefault(); const pages = moving; moving = null; unmark(); putPages(pages, before); });
    list.addEventListener('dragend', () => { moving = null; unmark(); });
    list.addEventListener('contextmenu', (event) => {
      const th = event.target.closest('[data-thumb]');
      if (!th) return;
      event.preventDefault();
      // A page outside those picked takes their place; a right click on one of them is about them all.
      if (!panelState.picked?.has(Number(th.dataset.thumb))) { panelState.picked = new Set(); ed().go(Number(th.dataset.thumb)); }
      app.contextMenu(app.menuItems(['pdf.insertBlank', 'pdf.insertPdf', 'pdf.insertImages', 'pdf.replacePages', 'pdf.duplicatePage', 'pdf.deletePage', 'sep', 'pdf.rotateRight', 'pdf.rotateLeft', 'sep', 'pdf.movePageUp', 'pdf.movePageDown', 'sep', 'pdf.crop', 'pdf.resizePages', 'pdf.pageLabels', 'sep', 'pdf.extract', 'pdf.exportImage']), { left: event.clientX, top: event.clientY });
    });
  }

  function renderRight(host, open) {
    const e = ed();
    let tab = panelState.right;
    if (e?.selectedAnnot && panelState.autoAnnot !== e.selectedAnnot.id) { panelState.autoAnnot = e.selectedAnnot.id; tab = panelState.right = 'annot'; }
    if (e?.shapes && panelState.autoShapes !== e.shapes.list[0].key) { panelState.autoShapes = e.shapes.list[0].key; tab = panelState.right = 'annot'; }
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
          e.doc.labels?.length ? row('pdfPageLabels', t('pdf.pageLabels'), `<code>${escapeHtml(e.labelOf(e.page))}</code>`) : '',
          buttons([['pdf.rotateLeft', 'rotateLeft', t('pdf.rotateLeft')], ['pdf.rotateRight', 'rotateRight', t('pdf.rotateRight')], ['pdf.duplicatePage', 'pageDuplicate', t('pdf.duplicatePage')], ['pdf.deletePage', 'pageDelete', t('pdf.deletePage')]], { compact: true }),
        ].join('')),
        section('pdfInk', t('pdf.toolSettings'), [
          row('textColor', t('slide.color'), color('toolColor', e.toolColor[TOOL_COLORS[e.tool] ? e.tool : 'highlight'], '#ffeb3b')),
          row('lineWeight', t('pdf.strokeWidth'), num('strokeWidth', e.strokeWidth, 0.5, 24, 0.5, 'pt')),
        ].join('')),
      ].join('');
    } else if (tab === 'access') body = file.renderAccess(e);
    else body = e.shapes ? shapes.render(e) : review.renderNote(e);
    host.innerHTML = sidePanel({ side: 'right', open, tabs: RIGHT_TABS(), tab, body, glyph: 'inspector' });
  }

  function renderBottom(host, open) {
    const e = ed();
    const tab = panelState.bottom;
    let body;
    if (!e) body = bottomEmpty(t('bottom.noDocument'));
    else if (tab === 'changes') {
      const c = e.changes;
      body = !c ? bottomEmpty(t('pdf.compare.none')) : !c.changes.length ? bottomEmpty(t(c.look ? 'pdf.compareLook.same' : 'pdf.compare.same'))
        : `<ol class="bottom-list">${c.changes.slice(0, 2000).map((x, i) => `<li><button class="bottom-item" data-act="change:${i}">${icon({ added: 'plus', removed: 'minus', look: 'pdfCompareLook' }[x.kind] ?? 'edit')}<span class="bottom-num">${x.page + 1}</span><span>${x.note ? escapeHtml(x.note) : `${escapeHtml(t(`pdf.compare.${x.kind}`))}: ${escapeHtml(x.kind === 'added' ? x.otherText : x.text)}${x.kind === 'changed' ? ` → ${escapeHtml(x.otherText)}` : ''}`}</span></button></li>`).join('')}</ol>`;
    } else if (tab === 'files') body = many.render() ?? bottomEmpty(t('bottom.noResults'));
    else body = e.found.length ? `<ol class="bottom-list">${e.found.slice(0, 2000).map((f, i) => `<li><button class="bottom-item ${i === e.foundIndex ? 'active' : ''}" data-act="found:${i}">${icon('search')}<span class="bottom-num">${f.page + 1}</span><span>${escapeHtml(f.snippet ?? '')}</span></button></li>`).join('')}</ol>` : bottomEmpty(t('bottom.noResults'));
    host.innerHTML = bottomPanel({ open, tabs: [['found', 'search', t('sheet.panel.found'), e?.found.length ?? 0], ['files', 'pdfFindFiles', t('pdf.panel.files'), many.count()], ['changes', 'pdfCompare', t('pdf.panel.changes'), e?.changes?.changes.length ?? 0]], tab, body });
  }

  function onAct(act) {
    const e = ed();
    if (!e) return;
    const [kind, ...rest] = act.split(':');
    if (kind === 'page') { e.go(Number(rest[0])); return; }
    if (kind === 'clear') { onField(rest[0], ''); return; }
    if (toolsTab.onAct(kind, rest.join(':')) || review.act(kind, rest) || file.act(kind, rest) || many.act(kind, rest)) return;
    if (kind === 'found') { e.showFound(Number(rest[0])); app.renderPanels('bottom'); return; }
    if (kind === 'annot') { const page = Number(rest[0]); const id = rest.slice(1).join(':'); e.go(page); const a = (e.annots.get(page) ?? []).find((x) => x.id === id); if (a) e.selectAnnot(a); return; }
    if (kind === 'deleteAnnot') { if (e.selectedAnnot) e.removeAnnot(e.selectedAnnot); return; }
    if (kind === 'field') { e.selectField(rest.join(':')); app.renderPanels('left'); return; }
    if (kind === 'change') { const c = e.changes?.changes[Number(rest[0])]; if (c) e.go(c.page); return; }
    if (kind === 'sig') { const s = e.sigs?.[Number(rest[0])]; if (s && s.page >= 0) e.go(s.page); return; }
    if (kind === 'trustSig') { const s = e.sigs?.[Number(rest[0])]; if (s?.signerCert) trustSigner(s); return; }
    if (commands[act]) app.run(act);
  }

  function onField(key, value, el) {
    const e = ed();
    if (!e || toolsTab.onField(key, value, el)) return;
    const n = Number(value);
    if (['title', 'author', 'subject', 'keywords'].includes(key)) { e.edit('meta', [{ op: 'setMeta', meta: { ...(e.doc.meta ?? {}), [key]: value } }]); return; }
    if (key === 'toolColor') { e.toolColor[TOOL_COLORS[e.tool] ? e.tool : 'highlight'] = value; return; }
    if (key === 'strokeWidth') { if (n > 0) e.strokeWidth = n; return; }
    if (shapes.field(key, value) || review.field(key, value) || file.field(key, value)) return;
    const a = e.selectedAnnot;
    if (!a) return;
    const patch = { contents: { contents: value }, annotColor: { color: value }, annotOpacity: { opacity: Math.max(0.05, Math.min(1, n / 100)) }, annotFont: { fontSize: n }, annotAuthor: { author: value } }[key];
    if (patch) e.updateAnnot({ ...a, ...patch });
  }

  function status(e) {
    const items = [];
    items.push(`<span class="status-item">${icon('pagesPanel')}<span>${escapeHtml(e.doc.labels?.length ? t('pdf.statusLabel', { label: e.labelOf(e.page), n: e.page + 1, total: e.pageCount }) : t('pdf.status', { n: e.page + 1, total: e.pageCount }))}</span></span>`);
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
    const found = await e.search(query, opts).catch((error) => { if (!opts.regex) throw error; app.notify('warning', t('pdf.badPattern')); return []; });
    app.renderPanels('bottom');
    return found;
  }

  return {
    type: 'pdf',
    commands,
    menuIcons: { edit: 'edit', insert: 'iconInsert', annotate: 'highlight', forms: 'pdfCheckBox', pages: 'pagesPanel', tools: 'pdfTools', view: 'eye' },
    menuOrder: ['file', 'edit', 'insert', 'annotate', 'forms', 'pages', 'tools', 'view', 'help'],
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
    printPlan: sheets.printPlan,
    formats: PDF_FORMATS,
    defaultFormat: 'pdf',
    hooks: { run: (id) => app.run(id), ...view.hooks, ...review.hooks, ...sheets.hooks, ...forms.hooks, ...words.hooks, ...media.hooks, ...tags.hooks, ...aids.hooks, boxTool: (e, tool, page, rect) => ({ tagBox: tags.hooks.tagBox, mediaBox: aids.hooks.mediaBox, articleBox: aids.hooks.articleBox, cropPicture: aids.hooks.cropPicture })[tool]?.(e, page, rect), needFont, imagePage, say: (text, kind = 'success') => app.notify(kind, text), contextMenu, editAnnot, setTool: (e, tool) => setTool(tool), signAt, linkAt, fieldMenu, signLabel: () => t('pdf.sign.here'), defaultOptions: () => [1, 2, 3].map((n) => t('pdf.field.option', { n })) },
    create: (host, ctx, doc) => { const e = new PdfEditor(host, ctx, doc); applyOpening(e); return e; },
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
