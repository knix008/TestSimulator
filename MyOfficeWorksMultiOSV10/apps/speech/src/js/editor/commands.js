// Command registry: menus, toolbar, context menus and keyboard shortcuts all run commands
// from here, so a feature has one label, one icon and one shortcut everywhere.
import * as suite from '../suite/suite.js';
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { icon } from './uiIcons.js';
import { canvas } from './canvas.js';
import * as ops from './ops.js';
import * as files from '../io/files.js';
import * as exporters from '../io/exporters.js';
import { openPrint } from '../io/printing.js';
import * as dlg from './insertDialogs.js';
import { startShow } from '../show/launch.js';
import * as ai from '../ai/aiFeatures.js';
import * as lib from '../db/library.js';
import { openSettings } from './settingsDialog.js';
import * as help from './help.js';
import { toast } from './dialogs.js';
import { ui } from './ui.js';
import { sessions } from '../core/sessions.js';   // package tabs
import * as collab from '../db/collab.js';         // package collab
import * as pic from '../pictures/picCommands.js';  // package pictures
import * as txp from './textPackage.js';            // package text
import * as xsa from '../extras/diagramUi.js';    // package extras: diagram graphic conversions
import * as xl from '../extras/links.js';            // package extras: hyperlinks
import * as dm from '../draw/drawMode.js';          // package draw
import * as tbo from '../tables/tableOps.js';       // package tables
const tbd = () => import('../tables/tableDialogs.js');   // package tables
const draw = dm.draw;
const hasInk = () => !!store.slide?.elements?.some((e) => e.type === 'ink');
const penOf = (tool) => (draw.pens.find((p) => p.tool === tool) || dm.addPen(tool)).id;
const isDesktopApp = () => !!window.__TAURI__?.core;
// package textmore: lazily loaded modules and the diagram graphic test
const tmPaste = () => import('../textmore/paste.js');
const tmFields = () => import('../textmore/fieldsUi.js');
const tmOl = () => import('../textmore/outlineView.js');
const tmSec = () => import('../textmore/sectionsUi.js');
const tmMath = () => import('../textmore/mathUi.js');
const tmSty = () => import('../textmore/stylesUi.js');
const tmSa = () => import('../textmore/diagramEdit.js');
const isSa = () => !!store.doc && !ui.homeOpen && xsa.isDiagramSelected();

const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);
export const MOD = isMac ? '⌘' : 'Ctrl';
const hasDoc = () => !!store.doc && !ui.homeOpen;
const hasSel = () => hasDoc() && store.selection.length > 0;
// a selected group counts with the objects inside it (formatting a group formats them: ops.updateSel)
const selLeaves = () => store.selected().flatMap((e) => ops.leavesOf(e));
const hasText = () => hasDoc() && (canvas.editing || selLeaves().some((e) => e.text || e.type === 'table'));
// text alignment of the selection (ticked in menus): the first paragraph, and the box's vertical anchor
const textEl = () => selLeaves().find((e) => e.text);
const paraAlignOf = () => textEl()?.text?.paragraphs?.[0]?.align || 'left';
const vAlignOf = () => textEl()?.text?.vAlign || 'top';
const setVAlign = (v) => ops.updateSel(t('i.vAlign'), (x) => { if (x.text) x.text.vAlign = v; });
const hasTextBox = () => hasDoc() && selLeaves().some((e) => e.text);
const pathAnim = () => { const ids = new Set(store.selection); return store.slide?.animations?.find((a) => a.kind === 'path' && ids.has(a.target)) || null; };   // package show

/** Text formatting: inline while editing text, else on whole selected elements. */
export function textFormat(props) {
  if (canvas.editing) return canvas.formatInline(props);
  const toggles = ['b', 'i', 'u', 's'];
  const p = { ...props };
  for (const k of toggles) if (k in p && p[k] === 'toggle') {
    const first = selLeaves().find((e) => e.text)?.text?.paragraphs?.[0]?.runs?.[0];
    p[k] = !first?.[k];
  }
  if (p.baseline === 'toggle') p.baseline = null;
  ops.formatText(p);
}
export function paraFormat(props) {
  if (canvas.editing) return canvas.formatParaInline(props);
  ops.formatPara(props);
}
function toggleList(type) {
  const e = selLeaves().find((x) => x.text);
  const cur = e?.text?.paragraphs?.[0]?.bullet;
  const on = !cur || cur.type !== type;
  paraFormat({ bullet: on ? (type === 'num' ? { type: 'num', style: '1.', start: 1 } : { type: 'char', char: '•' }) : null });
}

export const COMMANDS = {
  // file
  new: { label: 'cmd.new', icon: 'new', key: 'Mod+N', run: () => files.newDocument() },
  newFromTemplate: { label: 'cmd.newFromTemplate', icon: 'template', run: () => help.templatesDialog() },
  open: { label: 'cmd.open', icon: 'open', key: 'Mod+O', run: () => files.openWithDialog() },
  library: { label: 'cmd.library', icon: 'db', run: () => lib.openLibrary() },
  save: { label: 'cmd.save', icon: 'save', key: 'Mod+S', when: hasDoc, run: () => files.save() },
  saveAs: { label: 'cmd.saveAs', icon: 'saveAs', key: 'Mod+Shift+S', when: hasDoc, run: () => files.saveAs() },
  saveToDb: { label: 'cmd.saveToDb', icon: 'db', when: hasDoc, run: () => lib.saveToLibrary() },
  share: { label: 'cmd.share', icon: 'share', when: hasDoc, run: () => lib.shareDialog() },
  importPptx: { label: 'cmd.importPptx', icon: 'pptx', run: () => files.openWithDialog({ pptxOnly: true }) },
  importImages: { label: 'cmd.importImages', icon: 'image', when: hasDoc, run: () => files.importImagesAsSlides() },
  importOutline: { label: 'cmd.importOutline', icon: 'outline', when: hasDoc, run: () => files.importOutline() },
  exportPdf: { label: 'cmd.exportPdf', icon: 'pdf', when: hasDoc, run: () => xdx().then((m) => m.exportDialog({ format: 'pdf', kind: 'slides' })) },   // package exportdoc: the Export dialog
  exportPptx: { label: 'cmd.exportPptx', icon: 'pptx', when: hasDoc, run: () => files.saveAs('pptx') },
  exportPng: { label: 'cmd.exportPng', icon: 'png', when: hasDoc, run: () => xdx().then((m) => m.exportDialog({ format: 'images', imgType: 'png' })) },
  exportJpg: { label: 'cmd.exportJpg', icon: 'png', when: hasDoc, run: () => xdx().then((m) => m.exportDialog({ format: 'images', imgType: 'jpeg' })) },
  exportHtml: { label: 'cmd.exportHtml', icon: 'html', when: hasDoc, run: () => xdx().then((m) => m.exportDialog({ format: 'html', kind: 'player' })) },
  exportMovie: { label: 'cmd.exportMovie', icon: 'movie', when: hasDoc, run: () => exporters.exportMovie() },
  exportOutline: { label: 'cmd.exportOutline', icon: 'outline', when: hasDoc, run: () => xdx().then((m) => m.exportDialog({ format: 'md' })) },
  print: { label: 'cmd.print', icon: 'print', key: 'Mod+P', when: hasDoc, run: () => openPrint() },
  recover: { label: 'cmd.recover', icon: 'refresh', run: () => files.recoverDialog() },
  properties: { label: 'cmd.properties', icon: 'document', when: hasDoc, run: () => dlg.propertiesDialog() },
  close: { label: 'cmd.close', icon: 'close', key: 'Mod+W', when: () => !!store.doc, run: () => files.closeDocument() },
  exit: { label: 'cmd.exit', icon: 'error', run: () => files.exitApp() },
  // edit
  undo: { label: 'cmd.undo', icon: 'undo', key: 'Mod+Z', when: () => hasDoc() && store.history.canUndo(), run: () => store.undo() },
  redo: { label: 'cmd.redo', icon: 'redo', key: isMac ? 'Mod+Shift+Z' : 'Mod+Y', when: () => hasDoc() && store.history.canRedo(), run: () => store.redo() },
  cut: { label: 'cmd.cut', icon: 'cut', key: 'Mod+X', when: hasSel, run: () => ops.cutSel() },
  copy: { label: 'cmd.copy', icon: 'copy', key: 'Mod+C', when: hasSel, run: () => ops.copySel() },
  paste: { label: 'cmd.paste', icon: 'paste', key: 'Mod+V', when: hasDoc, run: async (sys) => { if (!(await tmPaste().then((m) => m.smartPaste(sys?.files || sys?.html != null ? sys : null)))) toast(t('msg.nothingToPaste')); } },   // the newer of the app's copy and the system clipboard; Paste Options: package textmore
  copyStyle: { label: 'cmd.copyStyle', icon: 'format', key: 'Mod+Shift+C', when: hasSel, run: () => ops.copyStyle() },
  pasteStyle: { label: 'cmd.pasteStyle', icon: 'format', key: 'Mod+Shift+V', when: hasSel, run: () => ops.pasteStyle() },
  duplicate: { label: 'cmd.duplicate', icon: 'duplicate', key: 'Mod+D', when: hasSel, run: () => ops.duplicateSelection() },
  delete: { label: 'cmd.delete', icon: 'trash', key: 'Delete', when: hasSel, run: () => ops.deleteSelection() },
  selectAll: { label: 'cmd.selectAll', icon: 'selectAll', key: 'Mod+A', when: hasDoc, run: () => store.select(store.slide.elements.filter((e) => !e.locked).map((e) => e.id)) },
  find: { label: 'cmd.find', icon: 'find', key: 'Mod+F', when: hasDoc, run: () => dlg.findReplace(false) },
  replace: { label: 'cmd.replace', icon: 'replace', key: 'Mod+H', when: hasDoc, run: () => dlg.findReplace(true) },
  settings: { label: 'cmd.settings', icon: 'settings', key: 'Mod+,', run: () => openSettings() },
  // view
  viewNormal: { label: 'cmd.viewNormal', icon: 'slide', when: hasDoc, checked: () => store.view === 'normal' && !store.editingMaster, run: () => ui.setView('normal') },
  viewOutline: { label: 'cmd.viewOutline', icon: 'outline', when: hasDoc, checked: () => ui.leftTab === 'outline', run: () => ui.setLeftTab(ui.leftTab === 'outline' ? 'slides' : 'outline') },
  viewSorter: { label: 'cmd.viewSorter', icon: 'sorter', when: hasDoc, checked: () => store.view === 'sorter', run: () => ui.setView(store.view === 'sorter' ? 'normal' : 'sorter') },
  viewNotes: { label: 'cmd.viewNotes', icon: 'notes', when: hasDoc, checked: () => store.view === 'notes', run: () => ui.setView(store.view === 'notes' ? 'normal' : 'notes') },
  viewMaster: { label: 'cmd.viewMaster', icon: 'master', when: hasDoc, checked: () => store.editingMaster, run: () => ui.toggleMaster() },
  rulers: { label: 'cmd.rulers', icon: 'ruler', checked: () => settings.get('showRulers'), run: () => settings.set('showRulers', !settings.get('showRulers')) },
  grid: { label: 'cmd.grid', icon: 'grid', key: 'Shift+F9', checked: () => settings.get('showGrid'), run: () => settings.set('showGrid', !settings.get('showGrid')) },
  guides: { label: 'cmd.guides', icon: 'guides', checked: () => settings.get('showGuides'), run: () => settings.set('showGuides', !settings.get('showGuides')) },
  snap: { label: 'cmd.snap', icon: 'snapGrid', checked: () => settings.get('snap'), run: () => settings.set('snap', !settings.get('snap')) },
  smartGuides: { label: 'cmd.smartGuides', icon: 'guides', checked: () => settings.get('smartGuides'), run: () => settings.set('smartGuides', !settings.get('smartGuides')) },
  addGuideV: { label: 'cmd.addGuideV', icon: 'guides', when: hasDoc, run: () => store.change(t('cmd.guides'), (d) => { d.settings.guides = [...(d.settings.guides || []), { axis: 'v', pos: Math.round(d.size.w / 2) }]; }) },
  addGuideH: { label: 'cmd.addGuideH', icon: 'guides', when: hasDoc, run: () => store.change(t('cmd.guides'), (d) => { d.settings.guides = [...(d.settings.guides || []), { axis: 'h', pos: Math.round(d.size.h / 2) }]; }) },
  clearGuides: { label: 'cmd.clearGuides', icon: 'trash', when: hasDoc, run: () => store.change(t('cmd.guides'), (d) => { d.settings.guides = []; }) },
  zoomIn: { label: 'cmd.zoomIn', icon: 'zoomIn', key: 'Mod+=', when: hasDoc, run: () => canvas.setZoom(canvas.zoom * 1.2) },
  zoomOut: { label: 'cmd.zoomOut', icon: 'zoomOut', key: 'Mod+-', when: hasDoc, run: () => canvas.setZoom(canvas.zoom / 1.2) },
  zoomFit: { label: 'cmd.zoomFit', icon: 'fit', key: 'Mod+0', when: hasDoc, run: () => canvas.fit() },
  zoom100: { label: 'cmd.zoom100', icon: 'zoomIn', key: 'Mod+Alt+0', when: hasDoc, run: () => canvas.setZoom(1) },
  panelLeft: { label: 'cmd.panelLeft', icon: 'panelLeft', checked: () => ui.panelOpen('left'), run: () => ui.togglePanel('left') },
  panelRight: { label: 'cmd.panelRight', icon: 'panelRight', checked: () => ui.panelOpen('right'), run: () => ui.togglePanel('right') },
  panelBottom: { label: 'cmd.panelBottom', icon: 'panelBottom', checked: () => ui.panelOpen('bottom'), run: () => ui.togglePanel('bottom') },
  nextTheme: { label: 'cmd.nextTheme', icon: 'theme', run: () => ui.nextUiTheme() },
  home: { label: 'home.button', icon: 'home', run: () => suite.goHome() || ui.toggleHome() },
  // insert
  newSlide: { label: 'cmd.newSlide', icon: 'newSlide', key: 'Mod+M', when: hasDoc, run: () => ops.addSlide() },
  duplicateSlide: { label: 'cmd.duplicateSlide', icon: 'duplicate', key: 'Mod+Shift+D', when: hasDoc, run: () => ops.duplicateSlides() },
  deleteSlide: { label: 'cmd.deleteSlide', icon: 'trash', when: hasDoc, run: () => ui.deleteSlidesConfirm() },
  textBox: { label: 'cmd.textBox', icon: 'text', key: 'T', when: hasDoc, run: () => canvas.setTool({ kind: 'text' }) },
  image: { label: 'cmd.image', icon: 'image', when: hasDoc, run: () => files.insertImageDialog() },
  table: { label: 'cmd.table', icon: 'table', when: hasDoc, run: () => dlg.tableDialog() },
  video: { label: 'cmd.video', icon: 'video', when: hasDoc, run: () => files.insertMediaDialog('video') },
  audio: { label: 'cmd.audio', icon: 'audio', when: hasDoc, run: () => files.insertMediaDialog('audio') },
  icon: { label: 'cmd.icon', icon: 'icons', when: hasDoc, run: () => dlg.iconDialog() },
  line: { label: 'cmd.line', icon: 'line', key: 'L', when: hasDoc, run: () => canvas.setTool({ kind: 'line', lineKind: 'line' }) },
  arrow: { label: 'cmd.arrow', icon: 'line', when: hasDoc, run: () => canvas.setTool({ kind: 'line', lineKind: 'arrow' }) },
  doubleArrow: { label: 'cmd.doubleArrow', icon: 'line', when: hasDoc, run: () => canvas.setTool({ kind: 'line', lineKind: 'doubleArrow' }) },
  elbow: { label: 'cmd.elbow', icon: 'connector', when: hasDoc, run: () => canvas.setTool({ kind: 'line', lineKind: 'elbow' }) },
  curved: { label: 'cmd.curved', icon: 'connector', when: hasDoc, run: () => canvas.setTool({ kind: 'line', lineKind: 'curved' }) },
  pen: { label: 'cmd.pen', icon: 'pen', key: 'P', when: hasDoc, run: () => canvas.setTool({ kind: 'pen' }) },
  diagram: { label: 'cmd.diagram', icon: 'diagram', when: hasDoc, run: () => dlg.diagramDialog() },
  symbol: { label: 'cmd.symbol', icon: 'symbol', when: hasDoc, run: () => import('../textmore/symbols.js').then((m) => m.symbolDialog()) },   // full Unicode browser: package textmore
  link: { label: 'cmd.link', icon: 'link', key: 'Mod+K', when: hasSel, run: () => dlg.linkDialog() },
  comment: { label: 'cmd.comment', icon: 'comment', when: hasDoc, run: () => ui.newComment() },
  date: { label: 'cmd.date', icon: 'date', when: hasDoc, run: () => tmFields().then((m) => m.dateTimeDialog()) },   // fields: package textmore
  slideNumber: { label: 'cmd.slideNumber', icon: 'slideNumber', when: hasDoc, run: () => (canvas.editing ? tmFields().then((m) => m.insertSlideNumberField()) : dlg.insertSlideNumber()) },   // a field at the caret: package textmore
  artText: { label: 'cmd.artText', icon: 'artText', when: hasDoc, run: () => dlg.insertArtText() },
  equation: { label: 'cmd.equation', icon: 'equation', when: hasDoc, run: () => dlg.equationDialog() },
  // format
  bold: { label: 'cmd.bold', icon: 'bold', key: 'Mod+B', when: hasText, run: () => textFormat({ b: 'toggle' }) },
  italic: { label: 'cmd.italic', icon: 'italic', key: 'Mod+I', when: hasText, run: () => textFormat({ i: 'toggle' }) },
  underline: { label: 'cmd.underline', icon: 'underline', key: 'Mod+U', when: hasText, run: () => textFormat({ u: 'toggle' }) },
  strike: { label: 'cmd.strike', icon: 'strike', when: hasText, run: () => textFormat({ s: 'toggle' }) },
  sup: { label: 'cmd.sup', icon: 'sup', key: 'Mod+Shift+=', when: hasText, run: () => textFormat({ baseline: 'super' }) },
  sub: { label: 'cmd.sub', icon: 'sub', key: 'Mod+Shift+-', when: hasText, run: () => textFormat({ baseline: 'sub' }) },
  bigger: { label: 'cmd.bigger', icon: 'zoomIn', key: 'Mod+]', when: hasText, run: () => ui.stepFontSize(1) },
  smaller: { label: 'cmd.smaller', icon: 'zoomOut', key: 'Mod+[', when: hasText, run: () => ui.stepFontSize(-1) },
  alignTextL: { label: 'cmd.alignTextL', icon: 'tAlignL', key: 'Mod+L', when: hasText, checked: () => paraAlignOf() === 'left', run: () => paraFormat({ align: 'left' }) },
  alignTextC: { label: 'cmd.alignTextC', icon: 'tAlignC', key: 'Mod+E', when: hasText, checked: () => paraAlignOf() === 'center', run: () => paraFormat({ align: 'center' }) },
  alignTextR: { label: 'cmd.alignTextR', icon: 'tAlignR', key: 'Mod+R', when: hasText, checked: () => paraAlignOf() === 'right', run: () => paraFormat({ align: 'right' }) },
  alignTextJ: { label: 'cmd.alignTextJ', icon: 'tAlignJ', key: 'Mod+J', when: hasText, checked: () => paraAlignOf() === 'justify', run: () => paraFormat({ align: 'justify' }) },
  // the text's place inside its shape or box, top to bottom (also Format › Text Alignment and the context menu)
  textTop: { label: 'cmd.textTop', icon: 'vTop', when: hasTextBox, checked: () => vAlignOf() === 'top', run: () => setVAlign('top') },
  textMiddle: { label: 'cmd.textMiddle', icon: 'vMid', when: hasTextBox, checked: () => vAlignOf() === 'middle', run: () => setVAlign('middle') },
  textBottom: { label: 'cmd.textBottom', icon: 'vBot', when: hasTextBox, checked: () => vAlignOf() === 'bottom', run: () => setVAlign('bottom') },
  bullets: { label: 'cmd.bullets', icon: 'bullets', when: hasText, run: () => toggleList('char') },
  numbering: { label: 'cmd.numbering', icon: 'numbering', when: hasText, run: () => toggleList('num') },
  indent: { label: 'cmd.indent', icon: 'indent', when: hasText, run: () => (canvas.editing ? canvas.indentAtCaret(1) : ops.indentSel(1)) },
  outdent: { label: 'cmd.outdent', icon: 'outdent', when: hasText, run: () => (canvas.editing ? canvas.indentAtCaret(-1) : ops.indentSel(-1)) },
  clearFormat: { label: 'cmd.clearFormat', icon: 'eraser', key: 'Mod+Space', when: hasText, run: () => textFormat({ b: null, i: null, u: null, s: null, color: null, highlight: null, font: null, baseline: null }) },
  // arrange
  front: { label: 'cmd.front', icon: 'front', key: 'Mod+Shift+]', when: hasSel, run: () => ops.zOrder('front') },
  forward: { label: 'cmd.forward', icon: 'forward', key: 'Mod+Alt+]', when: hasSel, run: () => ops.zOrder('forward') },
  backward: { label: 'cmd.backward', icon: 'backward', key: 'Mod+Alt+[', when: hasSel, run: () => ops.zOrder('backward') },
  back: { label: 'cmd.back', icon: 'back', key: 'Mod+Shift+[', when: hasSel, run: () => ops.zOrder('back') },
  alignL: { label: 'cmd.alignL', icon: 'alignL', when: hasSel, run: () => ops.align('l') },
  alignC: { label: 'cmd.alignC', icon: 'alignC', when: hasSel, run: () => ops.align('c') },
  alignR: { label: 'cmd.alignR', icon: 'alignR', when: hasSel, run: () => ops.align('r') },
  alignT: { label: 'cmd.alignT', icon: 'alignT', when: hasSel, run: () => ops.align('t') },
  alignM: { label: 'cmd.alignM', icon: 'alignM', when: hasSel, run: () => ops.align('m') },
  alignB: { label: 'cmd.alignB', icon: 'alignB', when: hasSel, run: () => ops.align('b') },
  distH: { label: 'cmd.distH', icon: 'distH', when: () => store.selection.length > 2, run: () => ops.distribute('h') },
  distV: { label: 'cmd.distV', icon: 'distV', when: () => store.selection.length > 2, run: () => ops.distribute('v') },
  group: { label: 'cmd.group', icon: 'group', key: 'Mod+G', when: () => store.selection.length > 1, run: () => ops.group() },
  ungroup: { label: 'cmd.ungroup', icon: 'ungroup', key: 'Mod+Shift+G', when: () => store.selected().some((e) => e.type === 'group'), run: () => ops.ungroup() },
  setDefaultShape: { label: 'cmd.setDefaultShape', icon: 'shape', when: () => hasDoc() && store.selected().length === 1 && ['shape', 'freeform'].includes(store.selected()[0].type), run: () => ops.setAsDefault('shape') },
  setDefaultText: { label: 'cmd.setDefaultText', icon: 'text', when: () => hasDoc() && store.selected().length === 1 && store.selected()[0].type === 'text', run: () => ops.setAsDefault('text') },
  setDefaultLine: { label: 'cmd.setDefaultLine', icon: 'line', when: () => hasDoc() && store.selected().length === 1 && store.selected()[0].type === 'line', run: () => ops.setAsDefault('line') },
  designPane: { label: 'cmd.designPane', icon: 'dfDesignTab', when: hasDoc, run: () => ui.showInspector('design') },
  commandSearch: { label: 'cmd.commandSearch', icon: 'find', key: 'Alt+Q', run: () => import('./commandSearch.js').then((m) => m.openCommandSearch()) },
  regroup: { label: 'cmd.regroup', icon: 'regroup', key: 'Mod+Shift+J', when: () => !!ops.regroupTarget(), run: () => ops.regroup() },
  rotateR: { label: 'cmd.rotateR', icon: 'rotate', when: hasSel, run: () => ops.rotateSel(90) },
  rotateL: { label: 'cmd.rotateL', icon: 'rotate', when: hasSel, run: () => ops.rotateSel(-90) },
  flipH: { label: 'cmd.flipH', icon: 'flipH', when: hasSel, run: () => ops.flipSel('h') },
  flipV: { label: 'cmd.flipV', icon: 'flipV', when: hasSel, run: () => ops.flipSel('v') },
  lock: { label: 'cmd.lock', icon: 'lock', key: 'Mod+Alt+L', when: hasSel, run: () => ops.lockSel(!store.selected().every((e) => e.locked)) },
  hideEl: { label: 'cmd.hideEl', icon: 'eyeOff', when: hasSel, run: () => ops.updateSel(t('cmd.hideEl'), (e) => { e.hidden = !e.hidden; }) },
  showAll: { label: 'cmd.showAll', icon: 'eye', when: hasDoc, run: () => store.change(t('cmd.showAll'), () => { for (const e of store.slide.elements) e.hidden = false; }) },
  crop: { label: 'cmd.crop', icon: 'crop', when: () => store.selected()[0]?.type === 'image', run: () => { canvas.cropping = canvas.cropping ? null : store.selection[0]; canvas.drawOverlay(); } },
  replaceImage: { label: 'cmd.replaceImage', icon: 'image', when: () => store.selected()[0]?.type === 'image', run: () => pic.changePicture() },   // pictures package: Change Picture keeps size & format
  // slide
  hideSlide: { label: 'cmd.hideSlide', icon: 'hide', when: hasDoc, checked: () => !!store.slide?.hidden, run: () => ops.toggleHidden() },
  resetSlide: { label: 'cmd.resetSlide', icon: 'refresh', when: hasDoc, run: () => ops.resetSlide() },
  background: { label: 'cmd.background', icon: 'background', when: hasDoc, run: () => dlg.backgroundDialog() },
  transition: { label: 'cmd.transition', icon: 'transition', when: hasDoc, run: () => ui.showInspector('slide') },
  addSection: { label: 'cmd.addSection', icon: 'section', when: hasDoc, run: () => ui.addSectionPrompt() },
  slideSize: { label: 'cmd.slideSize', icon: 'sizeSlide', when: hasDoc, run: () => dlg.slideSizeDialog() },
  hideMaster: { label: 'cmd.hideMasterOnSlide', icon: 'master', when: hasDoc, checked: () => !!store.slide?.hideMaster, run: () => ops.setSlideProp((s) => { s.hideMaster = !s.hideMaster; }) },
  moveSlideUp: { label: 'cmd.moveUp', icon: 'upload', key: 'Mod+Shift+ArrowUp', when: hasDoc, run: () => ui.moveSlide(-1) },
  moveSlideDown: { label: 'cmd.moveDown', icon: 'download', key: 'Mod+Shift+ArrowDown', when: hasDoc, run: () => ui.moveSlide(1) },
  // animation
  addAnim: { label: 'cmd.addAnim', icon: 'animate', when: hasSel, run: () => ui.showInspector('animate') },
  previewAnim: { label: 'cmd.previewAnim', icon: 'play', when: hasDoc, run: () => startShow({ from: store.slideIndex, single: true }) },
  removeAnims: { label: 'cmd.removeAnims', icon: 'trash', when: () => hasDoc() && store.slide.animations.length > 0, run: () => ops.setSlideProp((s) => { s.animations = []; }, t('cmd.removeAnims')) },
  // show
  playStart: { label: 'cmd.playStart', icon: 'play', key: 'F5', when: hasDoc, run: () => startShow({ from: 0 }) },
  playCurrent: { label: 'cmd.playCurrent', icon: 'playCurrent', key: 'Shift+F5', when: hasDoc, run: () => startShow({ from: store.slideIndex }) },
  presenterView: { label: 'cmd.presenterView', icon: 'presenter', key: 'Alt+F5', when: hasDoc, run: () => startShow({ from: store.slideIndex, presenter: true }) },
  rehearse: { label: 'cmd.rehearse', icon: 'rehearse', when: hasDoc, run: () => startShow({ from: 0, rehearse: true, presenter: true }) },
  setupShow: { label: 'cmd.setupShow', icon: 'monitor', when: hasDoc, run: () => dlg.setupShowDialog() },
  clearTimings: { label: 'cmd.clearTimings', icon: 'clock', when: hasDoc, run: () => store.change(t('cmd.clearTimings'), (d) => { for (const s of d.slides) s.transition.advance.after = null; }) },
  // AI
  aiGenerate: { label: 'cmd.aiGenerate', icon: 'ai', run: () => ai.generateDeckDialog() },
  aiRewrite: { label: 'cmd.aiRewrite', icon: 'magic', when: hasText, run: () => ai.textAction('rewrite') },
  aiShorten: { label: 'cmd.aiShorten', icon: 'magic', when: hasText, run: () => ai.textAction('shorten') },
  aiExpand: { label: 'cmd.aiExpand', icon: 'magic', when: hasText, run: () => ai.textAction('expand') },
  aiFix: { label: 'cmd.aiFix', icon: 'spell', when: hasText, run: () => ai.textAction('fix') },
  aiToKo: { label: 'cmd.aiToKo', icon: 'translate', when: hasText, run: () => ai.textAction('toKo') },
  aiToEn: { label: 'cmd.aiToEn', icon: 'translate', when: hasText, run: () => ai.textAction('toEn') },
  aiNotes: { label: 'cmd.aiNotes', icon: 'notes', when: hasDoc, run: () => ai.notesForSlides(false) },
  aiNotesAll: { label: 'cmd.aiNotesAll', icon: 'notes', when: hasDoc, run: () => ai.notesForSlides(true) },
  aiSummary: { label: 'cmd.aiSummary', icon: 'document', when: hasDoc, run: () => ai.summarize() },
  aiTitles: { label: 'cmd.aiTitles', icon: 'lightbulb', when: hasDoc, run: () => ai.titleIdeas() },
  aiQuiz: { label: 'cmd.aiQuiz', icon: 'help', when: hasDoc, run: () => ai.quizSlide() },
  aiChat: { label: 'cmd.aiChat', icon: 'comment', when: hasDoc, run: () => ui.showInspector('ai') },
  aiSettings: { label: 'cmd.aiSettings', icon: 'settings', run: () => openSettings('ai') },
  dbSettings: { label: 'cmd.dbSettings', icon: 'db', run: () => openSettings('db') },
  // help
  guide: { label: 'cmd.guide', icon: 'help', key: 'F1', run: () => help.openGuide() },
  tutorial: { label: 'cmd.tutorial', icon: 'lightbulb', run: () => help.openGuide('tutorial') },   // the Tutorial Document (its own window)
  tour: { label: 'cmd.tour', icon: 'play', run: () => import('./tour.js').then((m) => m.startTour()) },   // the guided tutorial in the program itself
  welcome: { label: 'cmd.welcome', icon: 'lightbulb', run: () => help.welcomeDialog(true) },   // MyUMLMaker: Help › Welcome Window
  shortcuts: { label: 'cmd.shortcuts', icon: 'keyboard', run: () => help.shortcutsDialog() },
  samples: { label: 'cmd.samples', icon: 'sample', run: () => help.samplesDialog() },
  templates: { label: 'cmd.templates', icon: 'template', run: () => help.templatesDialog() },
  checkDoc: { label: 'cmd.checkDoc', icon: 'check', when: hasDoc, run: () => ui.runChecker() },
  about: { label: 'cmd.about', icon: 'info', run: () => (suite.inSuite() ? suite.showAbout() : help.aboutDialog()) },
  // ── package text ──
  inkEquation: { label: 'tx.cmdInkEquation', icon: 'inkEq', when: hasDoc, run: () => txp.openInkEquation((tex) => txp.insertEquation(tex)) },
  editEquation: { label: 'eq.openEditor', icon: 'equation', when: () => hasDoc() && store.selected()[0]?.type === 'equation', run: () => txp.openEquationEditor(store.selected()[0]) },
  fontDialog: { label: 'tx.cmdFont', icon: 'fontDlg', when: hasText, run: () => txp.fontDialog() },
  paragraphDialog: { label: 'tx.cmdParagraph', icon: 'paraDlg', when: hasText, run: () => txp.paragraphDialog() },
  tabsDialog: { label: 'tx.cmdTabs', icon: 'tabLeft', when: hasText, run: () => txp.tabsDialog() },
  bulletsDialog: { label: 'tx.cmdBullets', icon: 'bulletDlg', when: hasText, run: () => txp.bulletsDialog() },
  textOptions: { label: 'tx.cmdTextOptions', icon: 'textOpts', when: () => hasDoc() && store.selected().some((e) => e.text), run: () => txp.textOptionsDialog() },
  replaceFonts: { label: 'tx.cmdReplaceFonts', icon: 'replaceFonts', when: hasDoc, run: () => txp.replaceFontsDialog() },
  textEffectsPanel: { label: 'tx.textEffects', icon: 'textEffects', when: hasDoc, run: () => txp.showTextEffects() },
  mergeUnion: { label: 'tx.mergeUnion', icon: 'mergeUnion', when: () => hasDoc() && txp.canMerge(), run: () => txp.mergeCmd('union') },
  mergeCombine: { label: 'tx.mergeCombine', icon: 'mergeCombine', when: () => hasDoc() && txp.canMerge(), run: () => txp.mergeCmd('combine') },
  mergeFragment: { label: 'tx.mergeFragment', icon: 'mergeFragment', when: () => hasDoc() && txp.canMerge(), run: () => txp.mergeCmd('fragment') },
  mergeIntersect: { label: 'tx.mergeIntersect', icon: 'mergeIntersect', when: () => hasDoc() && txp.canMerge(), run: () => txp.mergeCmd('intersect') },
  mergeSubtract: { label: 'tx.mergeSubtract', icon: 'mergeSubtract', when: () => hasDoc() && txp.canMerge(), run: () => txp.mergeCmd('subtract') },
  editPoints: { label: 'tx.editPoints', icon: 'editPoints', when: () => txp.canEditPoints(), checked: () => txp.editingPoints(), run: () => (txp.editingPoints() ? txp.stopEditPoints() : txp.startEditPoints()) },
  toFreeform: { label: 'tx.toFreeform', icon: 'toFreeform', when: () => hasDoc() && store.selected().some((e) => e.type === 'shape'), run: () => txp.toFreeformSel() },
  breakApart: { label: 'tx.breakApart', icon: 'breakApart', when: () => hasDoc() && store.selected().some((e) => e.type === 'freeform' || e.type === 'shape'), run: () => txp.breakApart() },
  eyedropperFill: { label: 'tx.eyedropFill', icon: 'eyedropper', when: hasSel, run: () => txp.eyedropper('fill') },
  eyedropperLine: { label: 'tx.eyedropLine', icon: 'eyedropper', when: hasSel, run: () => txp.eyedropper('line') },
  eyedropperText: { label: 'tx.eyedropText', icon: 'eyedropper', when: hasText, run: () => txp.eyedropper('text') },
  formatPainter: { label: 'tx.formatPainter', icon: 'painter', when: () => hasSel() || txp.painterActive(), checked: () => txp.painterActive(), run: () => txp.startPainter() },
  selectionPane: { label: 'tx.selectionPane', icon: 'selPane', key: 'Alt+F10', when: hasDoc, checked: () => ui.leftTab === 'selection', run: () => txp.showSelectionPane() },
  editAltText: { label: 'tx.cmdAltText', icon: 'altText', when: () => hasDoc() && store.selection.length === 1, run: () => txp.altTextDialog() },
  sizePosition: { label: 'tx.cmdSizePos', icon: 'sizePos', when: hasSel, run: () => txp.sizePositionDialog() },
  rotateBy: { label: 'tx.cmdRotateBy', icon: 'rotateBy', when: hasSel, run: () => txp.sizePositionDialog({ focus: 'rotation' }) },
  alignToSlide: { label: 'tx.alignToSlide', icon: 'alignToSlide', checked: () => txp.alignMode.toSlide, run: () => txp.setAlignToSlide(true) },
  alignToSelected: { label: 'tx.alignToSel', icon: 'alignToSel', checked: () => !txp.alignMode.toSlide, run: () => txp.setAlignToSlide(false) },
  unlockEl: { label: 'cmd.unlock', icon: 'unlock', when: () => hasDoc() && store.selected().some((e) => e.locked), run: () => txp.unlockSelected() },
  // ── end text ──
  // ── package pictures ──
  picFormat: { label: 'pic.formatPicture', icon: 'picFormat', when: pic.hasPic, run: () => pic.formatPictureDialog('corrections') },
  picCorrections: { label: 'pic.corrections', icon: 'picCorrect', when: pic.hasPic, run: () => pic.formatPictureDialog('corrections') },
  picColor: { label: 'pic.color', icon: 'picColor', when: pic.hasPic, run: () => pic.formatPictureDialog('color') },
  picArtistic: { label: 'pic.artistic', icon: 'picArtistic', when: pic.hasPic, run: () => pic.formatPictureDialog('artistic') },
  picTransparency: { label: 'pic.transparency', icon: 'picTransparency', when: pic.hasPic, run: () => pic.formatPictureDialog('transparency') },
  picStyles: { label: 'pic.styles', icon: 'picStyles', when: pic.hasPic, run: () => pic.formatPictureDialog('styles') },
  picCropShape: { label: 'pic.cropShape', icon: 'picCropShape', when: pic.hasPic, run: () => pic.formatPictureDialog('crop') },
  picRemoveBg: { label: 'pic.removeBg', icon: 'picRemoveBg', when: pic.hasPic, run: () => pic.removeBackground() },
  picInstantAlpha: { label: 'pic.instantAlpha', icon: 'picAlpha', when: pic.hasPic, run: () => pic.instantAlpha() },
  picSetTransparent: { label: 'pic.setTransparent', icon: 'picPickColor', when: pic.hasPic, run: () => pic.setTransparent() },
  picEditMask: { label: 'pic.editMask', icon: 'picMask', when: pic.hasPic, run: () => pic.editMask() },
  picFillCrop: { label: 'pic.fill', icon: 'picFill', when: pic.hasPic, run: () => pic.cropFill() },
  picFitCrop: { label: 'pic.fit', icon: 'picFit', when: pic.hasPic, run: () => pic.cropFit() },
  picCompress: { label: 'pic.compressCmd', icon: 'picCompress', when: () => hasDoc() && store.doc.slides.some((s) => JSON.stringify(s.elements).includes('"type":"image"')), run: () => pic.compress() },
  picChange: { label: 'pic.changeCmd', icon: 'picChange', when: pic.hasPic, run: () => pic.changePicture() },
  picReset: { label: 'pic.reset', icon: 'picReset', when: pic.hasPic, run: () => pic.resetPicture(false) },
  picResetSize: { label: 'pic.resetSize', icon: 'picResetSize', when: pic.hasPic, run: () => pic.resetPicture(true) },
  picSaveAs: { label: 'pic.saveAsCmd', icon: 'picSave', when: hasSel, run: () => pic.saveAsPicture() },
  photoAlbum: { label: 'pic.albumCmd', icon: 'picAlbum', run: () => pic.photoAlbum() },
  editPhotoAlbum: { label: 'pic.editAlbumCmd', icon: 'picAlbum', when: () => hasDoc() && !!store.doc.settings?.photoAlbum, run: () => pic.editPhotoAlbum() },
  screenshot: { label: 'pic.screenshotCmd', icon: 'picScreenshot', when: hasDoc, run: () => pic.screenshot() },
  screenClip: { label: 'pic.screenClipCmd', icon: 'picClip', when: hasDoc, run: () => pic.screenClip() },
  // ── end pictures ──
  // ── package media ──
  recordAudio: { label: 'cmd.recordAudio', icon: 'mic', when: hasDoc, run: () => import('../media/mediaDialogs.js').then((m) => m.recordAudioDialog()) },
  screenRecording: { label: 'cmd.screenRecording', icon: 'screenRec', when: hasDoc, run: () => import('../media/mediaDialogs.js').then((m) => m.screenRecordingDialog()) },
  cameraInsert: { label: 'cmd.cameraInsert', icon: 'camera', when: hasDoc, run: async () => { const [d, o] = await Promise.all([import('../media/mediaDialogs.js'), import('../media/mediaOps.js')]); const r = await d.cameraPicker(); if (r) o.insertCamera(r.deviceId, { mirror: r.mirror }); } },
  model3d: { label: 'cmd.model3d', icon: 'model3d', when: hasDoc, run: () => import('../media/mediaOps.js').then((m) => m.insertModelDialog()) },
  mediaPlay: { label: 'cmd.mediaPlay', icon: 'play', when: () => hasDoc() && store.selected()[0]?.type === 'media', run: () => import('../media/mediaEditor.js').then((m) => m.toggleEditorPlay(store.selected()[0])) },
  mediaTrim: { label: 'cmd.mediaTrim', icon: 'trim', when: () => hasDoc() && store.selected()[0]?.type === 'media', run: () => import('../media/mediaDialogs.js').then((m) => m.trimDialog(store.selected()[0].id)) },
  mediaBookmark: { label: 'cmd.mediaBookmark', icon: 'bookmark', when: () => hasDoc() && store.selected()[0]?.type === 'media', run: async () => { const [ed, o] = await Promise.all([import('../media/mediaEditor.js'), import('../media/mediaOps.js')]); const e = store.selected()[0]; const n = ed.editorNode(e.id); o.bookmarkAt(e.id, n ? n.currentTime : (e.start || 0)); } },
  mediaCaptions: { label: 'cmd.mediaCaptions', icon: 'captions', when: () => hasDoc() && store.selected()[0]?.type === 'media' && store.selected()[0].kind !== 'audio', run: () => import('../media/mediaOps.js').then((m) => m.insertCaptions(store.selected()[0].id)) },
  mediaPoster: { label: 'cmd.mediaPoster', icon: 'poster', when: () => hasDoc() && store.selected()[0]?.type === 'media' && store.selected()[0].kind !== 'audio', run: async () => { const [ed, o] = await Promise.all([import('../media/mediaEditor.js'), import('../media/mediaOps.js')]); const e = store.selected()[0]; const n = ed.editorNode(e.id); o.posterFromFrame(e.id, n ? n.currentTime : Math.max(0.1, e.start || 0)); } },
  model3dPanZoom: { label: 'cmd.model3dPanZoom', icon: 'panZoom', when: () => hasDoc() && store.selected()[0]?.type === 'model3d', run: () => import('../media/mediaEditor.js').then((m) => { const id = store.selected()[0].id; m.editorState.panZoom = m.editorState.panZoom === id ? null : id; canvas.drawOverlay(); }) },
  model3dReset: { label: 'cmd.model3dReset', icon: 'rotate3d', when: () => hasDoc() && store.selected()[0]?.type === 'model3d', run: () => import('../media/mediaOps.js').then((m) => m.setModelView(store.selected()[0].id, { orbit: { x: 15, y: -30, z: 0 }, zoom: 1, pan: { x: 0, y: 0 }, view: 'custom' }, t('cmd.model3dReset'))) },
  recordFromCurrent: { label: 'cmd.recordFromCurrent', icon: 'recordShow', when: hasDoc, run: () => import('../media/recordShow.js').then((m) => m.recordShow({ from: Math.max(0, store.slideIndex) })) },
  recordFromStart: { label: 'cmd.recordFromStart', icon: 'recordShow', when: hasDoc, run: () => import('../media/recordShow.js').then((m) => m.recordShow({ from: 0 })) },
  clearRecordingCurrent: { label: 'cmd.clearRecordingCurrent', icon: 'clearRec', when: () => hasDoc() && !!store.slide?.recording, run: () => import('../media/mediaOps.js').then((m) => m.clearRecordings([store.slide.id])) },
  clearRecordingAll: { label: 'cmd.clearRecordingAll', icon: 'clearRec', when: () => hasDoc() && store.doc.slides.some((s) => s.recording), run: () => import('../media/mediaOps.js').then((m) => m.clearRecordings(store.doc.slides.map((s) => s.id))) },
  useRecordings: { label: 'cmd.useRecordings', icon: 'narration', when: hasDoc, checked: () => store.doc?.settings?.useRecordings !== false, run: () => store.change(t('cmd.useRecordings'), (d) => { d.settings.useRecordings = d.settings.useRecordings === false; }) },
  soundtrack: { label: 'cmd.soundtrack', icon: 'soundtrack', when: hasDoc, run: () => import('../media/mediaDialogs.js').then((m) => m.soundtrackDialog()) },
  exportGif: { label: 'cmd.exportGif', icon: 'gif', when: hasDoc, run: () => import('../media/exportMedia.js').then((m) => m.exportGif()) },
  exportImageSeq: { label: 'cmd.exportImageSeq', icon: 'imageSeq', when: hasDoc, run: () => import('../media/exportMedia.js').then((m) => m.exportImageSequence()) },
  // ── end media ──
  // ── package show ──
  animPane: { label: 'cmd.animPane', icon: 'animPane', when: hasDoc, run: () => import('./animPane.js').then((m) => m.showAnimationPane()) },
  effectOptions: { label: 'cmd.effectOptions', icon: 'effectOptions', when: () => hasDoc() && store.slide.animations.length > 0, run: () => import('./animPane.js').then((m) => m.effectOptionsDialog()) },
  animPainter: { label: 'cmd.animPainter', icon: 'animPainter', key: 'Alt+Shift+C', when: hasSel, run: () => import('./animPane.js').then((m) => m.startPainter(false)) },
  animTiming: { label: 'cmd.animTiming', icon: 'trigger', when: () => hasDoc() && store.slide.animations.length > 0, run: () => import('./animPane.js').then((m) => m.effectOptionsDialog(null, 'timing')) },
  moreEntrance: { label: 'cmd.moreEntrance', icon: 'fxEntrance', when: hasSel, run: () => import('./animPane.js').then((m) => m.moreEffectsDialog('entrance')) },
  moreEmphasis: { label: 'cmd.moreEmphasis', icon: 'fxEmphasis', when: hasSel, run: () => import('./animPane.js').then((m) => m.moreEffectsDialog('emphasis')) },
  moreExit: { label: 'cmd.moreExit', icon: 'fxExit', when: hasSel, run: () => import('./animPane.js').then((m) => m.moreEffectsDialog('exit')) },
  morePaths: { label: 'cmd.morePaths', icon: 'fxPath', when: hasSel, run: () => import('./animPane.js').then((m) => m.moreEffectsDialog('path')) },
  pathLine: { label: 'mp.pathLine', icon: 'pathLine', when: hasSel, run: () => import('./animPane.js').then((m) => m.drawPath('pathLine')) },
  pathCurve: { label: 'mp.pathCurve', icon: 'pathCurve', when: hasSel, run: () => import('./animPane.js').then((m) => m.drawPath('pathCurve')) },
  pathFreeform: { label: 'mp.pathFreeform', icon: 'pathFreeform', when: hasSel, run: () => import('./animPane.js').then((m) => m.drawPath('pathFreeform')) },
  pathScribble: { label: 'mp.pathScribble', icon: 'pathScribble', when: hasSel, run: () => import('./animPane.js').then((m) => m.drawPath('pathScribble')) },
  editPathPoints: { label: 'mp.editPoints', icon: 'editPoints', when: () => hasDoc() && pathAnim(), run: () => import('./motionPath.js').then((m) => m.editPoints(pathAnim().id)) },
  reversePath: { label: 'mp.reverse', icon: 'reversePath', when: () => hasDoc() && pathAnim(), run: () => import('./motionPath.js').then((m) => m.reverseSelectedPath(pathAnim().id)) },
  lockPath: { label: 'mp.lock', icon: 'lock', when: () => hasDoc() && pathAnim(), checked: () => !!pathAnim()?.pathLocked, run: () => import('./motionPath.js').then((m) => m.toggleLock(pathAnim().id)) },
  playFrom: { label: 'anim.playFrom', icon: 'play', when: hasDoc, run: () => import('./animPane.js').then((m) => m.playFrom(null)) },
  moreTransitions: { label: 'cmd.moreTransitions', icon: 'transition', when: hasDoc, run: () => import('./animPane.js').then((m) => m.moreTransitionsDialog()) },
  actionSettings: { label: 'cmd.actionSettings', icon: 'action', when: hasSel, run: () => import('./showDialogs.js').then((m) => m.actionSettingsDialog()) },
  customShows: { label: 'cmd.customShows', icon: 'customShow', when: hasDoc, run: () => import('./showDialogs.js').then((m) => m.customShowsDialog()) },
  readingView: { label: 'cmd.readingView', icon: 'readingView', when: hasDoc, run: () => startShow({ from: store.slideIndex, reading: true }) },
  zoomSummary: { label: 'cmd.zoomSummary', icon: 'zoomSummary', when: hasDoc, run: () => import('./showDialogs.js').then((m) => m.insertSummaryZoom()) },
  zoomSection: { label: 'cmd.zoomSection', icon: 'zoomSection', when: hasDoc, run: () => import('./showDialogs.js').then((m) => m.insertSectionZoom()) },
  zoomSlide: { label: 'cmd.zoomSlide', icon: 'zoomSlide', when: hasDoc, run: () => import('./showDialogs.js').then((m) => m.insertSlideZoom()) },
  subtitleSettings: { label: 'cmd.subtitleSettings', icon: 'subtitles', run: () => import('./showDialogs.js').then((m) => m.subtitleSettingsDialog()) },
  presentLive: { label: 'cmd.presentLive', icon: 'liveOn', when: hasDoc, run: () => import('./presentLive.js').then((m) => m.liveDialog()) },
  dynamicBackground: { label: 'cmd.dynamicBackground', icon: 'dynBg', when: hasDoc, run: () => { import('../render/dynamicBg.js').then((m) => ops.setSlideProp((s) => { s.background = m.defaultDynamicFill(); }, t('cmd.dynamicBackground'))); ui.showInspector('slide'); } },
  deleteAllInk: { label: 'ink.deleteAll', icon: 'trash', when: () => hasDoc() && store.doc.slides.some((s) => s.elements.some((e) => e.type === 'ink')), run: () => import('../show/inkDoc.js').then((m) => m.deleteAllInk(store, t('ink.deleteAll'))) },
  deleteSlideInk: { label: 'ink.deleteSlide', icon: 'eraser', when: () => hasDoc() && hasInk(), run: () => import('../show/inkDoc.js').then((m) => m.deleteAllInk(store, t('ink.deleteSlide'), [store.slideId])) },
  hideInk: { label: 'ink.hide', icon: 'eyeOff', when: hasDoc, checked: () => !!store.doc?.settings?.hideInk, run: () => store.change(t('ink.hide'), (d) => { d.settings.hideInk = !d.settings.hideInk; }) },
  // ── end show ──
  // ── package collab ──
  info: { label: 'cmd.info', icon: 'info', when: hasDoc, run: () => collab.infoDialog() },
  versionHistory: { label: 'cmd.versionHistory', icon: 'history', when: hasDoc, run: () => collab.openVersionHistory() },
  saveVersion: { label: 'cmd.saveVersion', icon: 'history', when: hasDoc, run: async () => { if (await collab.snapshot('manual', { force: true })) toast(t('ver.saved'), { kind: 'ok' }); } },
  encrypt: { label: 'cmd.encrypt', icon: 'shieldLock', when: hasDoc, checked: () => collab.isEncryptedDoc(), run: () => collab.encryptDialog() },
  modifyPassword: { label: 'cmd.modifyPassword', icon: 'lock', when: hasDoc, checked: () => !!store.doc?.protection?.modify, run: () => collab.modifyPasswordDialog() },
  markFinal: { label: 'cmd.markFinal', icon: 'final', when: hasDoc, checked: () => collab.isFinal(), run: () => collab.toggleFinal() },
  alwaysReadOnly: { label: 'cmd.alwaysReadOnly', icon: 'eye', when: hasDoc, checked: () => collab.isAlwaysReadOnly(), run: () => collab.toggleAlwaysReadOnly() },
  inspectDoc: { label: 'cmd.inspectDoc', icon: 'inspect', when: hasDoc, run: () => collab.inspectDialog() },
  checkCompat: { label: 'cmd.checkCompat', icon: 'pptx', when: hasDoc, run: () => collab.compatibilityDialog() },
  compare: { label: 'cmd.compare', icon: 'compare', when: hasDoc, run: () => collab.compareWithFile() },
  acceptAllChanges: { label: 'cmd.acceptAllChanges', icon: 'acceptChange', when: () => hasDoc() && collab.review.active, run: () => collab.acceptAll() },
  rejectAllChanges: { label: 'cmd.rejectAllChanges', icon: 'rejectChange', when: () => hasDoc() && collab.review.active, run: () => collab.rejectAll() },
  endReview: { label: 'cmd.endReview', icon: 'stop', when: () => hasDoc() && collab.review.active, run: () => collab.endReview() },
  showComments: { label: 'cmd.showComments', icon: 'comment', when: hasDoc, checked: () => ui.bottomTab === 'comments' && ui.panelOpen('bottom'), run: () => ui.setBottomTab('comments') },
  prevComment: { label: 'cmd.prevComment', icon: 'commentPrev', when: hasDoc, run: () => { ui.setBottomTab('comments'); collab.navigate(-1); } },
  nextComment: { label: 'cmd.nextComment', icon: 'commentNext', when: hasDoc, run: () => { ui.setBottomTab('comments'); collab.navigate(1); } },
  deleteComment: { label: 'cmd.deleteComment', icon: 'commentDelete', when: () => hasDoc() && !!collab.commentView.activeId, run: () => collab.deleteComment(collab.commentView.activeId) },
  deleteSlideComments: { label: 'cmd.deleteSlideComments', icon: 'commentDelete', when: () => hasDoc() && !!store.slide?.comments?.length, run: () => collab.confirmDeleteSlide() },
  deleteAllComments: { label: 'cmd.deleteAllComments', icon: 'commentDelete', when: () => hasDoc() && store.doc.slides.some((s) => s.comments?.length), run: () => collab.confirmDeleteAll() },
  showMarkers: { label: 'cmd.showMarkers', icon: 'eye', checked: () => collab.markersShown(), run: () => collab.setMarkers(!collab.markersShown()) },
  syncNow: { label: 'cmd.syncNow', icon: 'refresh', when: () => hasDoc() && !!store.dbRef && collab.coauthorEnabled(), title: () => (collab.coauthorEnabled() ? '' : t('co.needsDbSetting')), run: async () => { const r = await collab.pull({ interactive: true }); if (r === 'none') toast(t('co.upToDate')); } },
  autoSync: { label: 'cmd.autoSync', icon: 'users', when: () => collab.coauthorEnabled(), checked: () => collab.coauthorEnabled() && collab.opts().autoSync, title: () => (collab.coauthorEnabled() ? '' : t('co.needsDbSetting')), run: () => settings.patch('collab', { autoSync: !collab.opts().autoSync }) },
  addMemo: { label: 'cmd.addMemo', icon: 'comment', key: 'Mod+Alt+M', when: hasDoc, run: () => collab.newMemo() },
  viewMemos: { label: 'cmd.viewMemos', icon: 'commentNext', when: () => hasSel() && collab.memosOf(store.selection[0]).length > 0, run: () => collab.viewMemos(store.selection[0]) },
  deleteElementMemos: { label: 'cmd.deleteElementMemos', icon: 'commentDelete', when: () => hasSel() && collab.memosOf(store.selection[0]).length > 0, run: () => collab.confirmDeleteObject(store.selection[0]) },
  // ── end collab ──
  // ── package pptx ──
  saveAsFormat: { label: 'cmd.saveAsFormat', icon: 'fmtSaveAs', when: hasDoc, run: () => files.saveAsFormat() },
  exportPpsx: { label: 'cmd.exportPpsx', icon: 'fmtShow', when: hasDoc, run: () => files.saveAs('ppsx') },
  exportPotx: { label: 'cmd.exportPotx', icon: 'fmtTemplate', when: hasDoc, run: () => files.saveAs('potx') },
  exportOdp: { label: 'cmd.exportOdp', icon: 'fmtOdp', when: hasDoc, run: () => files.saveAs('odp') },
  exportPptxProtected: { label: 'cmd.exportPptxProtected', icon: 'fmtProtect', when: hasDoc, run: () => files.saveAsFormat('pptx') },
  importOther: { label: 'cmd.importOther', icon: 'fmtPpt', run: () => files.openWithDialog() },
  // ── end pptx ──
  // ── package proof ──
  spelling: { label: 'cmd.spelling', icon: 'proofSpell', key: 'F7', when: hasDoc, run: () => import('../proof/reviewPane.js').then((m) => m.showReviewPane('spelling')) },
  thesaurus: { label: 'cmd.thesaurus', icon: 'proofThesaurus', key: 'Shift+F7', when: hasDoc, run: () => import('../proof/reviewPane.js').then((m) => m.showReviewPane('thesaurus', { lookup: true })) },
  smartLookup: { label: 'cmd.smartLookup', icon: 'proofLookup', when: hasDoc, run: () => import('../proof/reviewPane.js').then((m) => m.showReviewPane('lookup', { kind: 'lookup' })) },
  define: { label: 'cmd.define', icon: 'proofDefine', when: hasDoc, run: () => import('../proof/reviewPane.js').then((m) => m.showReviewPane('lookup', { kind: 'define' })) },
  checkAsYouType: { label: 'cmd.checkAsYouType', icon: 'spell', checked: () => settings.get('spell') !== false && (settings.get('proof')?.checkAsYouType ?? true), run: () => { const on = !(settings.get('spell') !== false && (settings.get('proof')?.checkAsYouType ?? true)); settings.set('proof', { ...(settings.get('proof') || {}), checkAsYouType: on }); settings.set('spell', on); } },
  checkGrammar: { label: 'cmd.checkGrammar', icon: 'proofGrammar', checked: () => settings.get('proof')?.grammarCheck ?? true, run: () => settings.set('proof', { ...(settings.get('proof') || {}), grammarCheck: !(settings.get('proof')?.grammarCheck ?? true) }) },
  proofLanguage: { label: 'cmd.proofLanguage', icon: 'proofLang', when: hasText, run: () => import('../proof/proofDialogs.js').then((m) => m.languageDialog()) },
  proofLanguageAll: { label: 'cmd.proofLanguageAll', icon: 'proofLang', when: hasDoc, run: () => import('../proof/proofDialogs.js').then((m) => m.changeAllLanguageDialog()) },
  translate: { label: 'cmd.translate', icon: 'translate', when: hasDoc, run: () => import('../proof/proofDialogs.js').then((m) => m.translateDialog()) },
  translateDeck: { label: 'cmd.translateDeck', icon: 'translate', when: hasDoc, run: () => import('../proof/proofDialogs.js').then((m) => m.translateDialog('deck')) },
  wordCount: { label: 'cmd.wordCount', icon: 'proofCount', when: hasDoc, run: () => import('../proof/proofDialogs.js').then((m) => m.wordCountDialog()) },
  dictate: { label: 'cmd.dictate', icon: 'proofMic', when: hasDoc, run: () => import('../proof/speech.js').then((m) => m.toggleDictation()) },
  readAloud: { label: 'cmd.readAloud', icon: 'proofRead', key: 'Mod+Alt+Space', when: hasDoc, run: () => import('../proof/speech.js').then((m) => m.readAloud()) },
  readAloudPane: { label: 'cmd.readAloudPane', icon: 'proofRead', when: hasDoc, run: () => import('../proof/reviewPane.js').then((m) => m.showReviewPane('readAloud')) },
  designSuggest: { label: 'cmd.designSuggest', icon: 'proofDesignSuggest', when: hasDoc, run: () => import('../proof/reviewPane.js').then((m) => m.showReviewPane('designSuggest')) },
  accessibility: { label: 'cmd.accessibility', icon: 'proofA11y', when: hasDoc, run: () => ui.setBottomTab('checker') },
  readingOrder: { label: 'cmd.readingOrder', icon: 'proofOrder', when: hasDoc, run: () => import('../proof/reviewPane.js').then((m) => m.showReviewPane('readingOrder')) },
  altText: { label: 'cmd.altText', icon: 'proofAlt', when: hasDoc, run: () => import('../proof/reviewPane.js').then((m) => m.showReviewPane('altText')) },
  rehearseCoach: { label: 'cmd.rehearseCoach', icon: 'proofCoach', when: hasDoc, run: () => import('../proof/coach.js').then((m) => m.rehearseWithCoach()) },
  newFromOutline: { label: 'cmd.newFromOutline', icon: 'proofOutline', run: () => import('../proof/aiExtras.js').then((m) => m.outlineDialog('new')) },
  insertFromOutline: { label: 'cmd.insertFromOutline', icon: 'proofOutline', when: hasDoc, run: () => import('../proof/aiExtras.js').then((m) => m.outlineDialog('insert')) },
  aiOrganize: { label: 'cmd.aiOrganize', icon: 'section', when: hasDoc, run: () => import('../proof/aiExtras.js').then((m) => m.organizeSlides()) },
  aiAddSlide: { label: 'cmd.aiAddSlide', icon: 'newSlide', when: hasDoc, run: () => import('../proof/aiExtras.js').then((m) => m.addSlideAbout()) },
  proofSettings: { label: 'cmd.proofSettings', icon: 'settings', run: () => openSettings('proofing') },
  // ── end proof ──
  // ── package tabs ──
  tabNew: { label: 'tabs.newMenu', icon: 'tabNew', key: 'Mod+T', run: () => import('./docTabs.js').then((m) => m.showNewMenu()) },
  tabNext: { label: 'tabs.next', icon: 'tabNext', key: 'Mod+Tab', when: () => sessions.count > 0, run: () => import('./docTabs.js').then((m) => m.cycleTab(1)) },
  tabPrev: { label: 'tabs.prev', icon: 'tabPrev', key: 'Mod+Shift+Tab', when: () => sessions.count > 0, run: () => import('./docTabs.js').then((m) => m.cycleTab(-1)) },
  tabGo1: { label: 'tabs.go1', icon: 'tabGo', key: 'Mod+1', when: () => sessions.count >= 1, run: () => import('./docTabs.js').then((m) => m.goTab(0)) },
  tabGo2: { label: 'tabs.go2', icon: 'tabGo', key: 'Mod+2', when: () => sessions.count >= 2, run: () => import('./docTabs.js').then((m) => m.goTab(1)) },
  tabGo3: { label: 'tabs.go3', icon: 'tabGo', key: 'Mod+3', when: () => sessions.count >= 3, run: () => import('./docTabs.js').then((m) => m.goTab(2)) },
  tabGo4: { label: 'tabs.go4', icon: 'tabGo', key: 'Mod+4', when: () => sessions.count >= 4, run: () => import('./docTabs.js').then((m) => m.goTab(3)) },
  tabGo5: { label: 'tabs.go5', icon: 'tabGo', key: 'Mod+5', when: () => sessions.count >= 5, run: () => import('./docTabs.js').then((m) => m.goTab(4)) },
  tabGo6: { label: 'tabs.go6', icon: 'tabGo', key: 'Mod+6', when: () => sessions.count >= 6, run: () => import('./docTabs.js').then((m) => m.goTab(5)) },
  tabGo7: { label: 'tabs.go7', icon: 'tabGo', key: 'Mod+7', when: () => sessions.count >= 7, run: () => import('./docTabs.js').then((m) => m.goTab(6)) },
  tabGo8: { label: 'tabs.go8', icon: 'tabGo', key: 'Mod+8', when: () => sessions.count >= 8, run: () => import('./docTabs.js').then((m) => m.goTab(7)) },
  tabGoLast: { label: 'tabs.goLast', icon: 'tabGo', key: 'Mod+9', when: () => sessions.count >= 1, run: () => import('./docTabs.js').then((m) => m.goTab(-1)) },
  tabClose: { label: 'tabs.close', icon: 'tabClose', when: () => !!sessions.active, run: () => files.closeTab(sessions.active) },
  tabCloseOthers: { label: 'tabs.closeOthers', icon: 'tabCloseOthers', when: () => sessions.count > 1, run: () => files.closeTabs(sessions.list.filter((s) => !s.active)) },
  tabCloseRight: { label: 'tabs.closeRight', icon: 'tabCloseRight', when: () => sessions.indexOf(sessions.active) < sessions.count - 1, run: () => files.closeTabs(sessions.list.slice(sessions.indexOf(sessions.active) + 1)) },
  tabCloseAll: { label: 'tabs.closeAll', icon: 'tabCloseAll', key: 'Mod+Shift+W', when: () => sessions.count > 0, run: () => files.closeTabs(sessions.list) },
  tabDuplicate: { label: 'tabs.duplicate', icon: 'tabDuplicate', when: () => !!store.doc, run: () => import('./docTabs.js').then((m) => m.duplicateTab(sessions.active)) },
  tabCopyPath: { label: 'tabs.copyPath', icon: 'copyPath', when: () => !!(store.filePath || store.pptxSource), run: () => import('./docTabs.js').then((m) => m.copyPath(sessions.active)) },
  tabReveal: { label: 'tabs.reveal', icon: 'reveal', when: () => !!(store.filePath || store.pptxSource) && isDesktopApp(), run: () => import('./docTabs.js').then((m) => m.revealTab(sessions.active)) },
  // ── end tabs ──
  // ── package start ──
  startSettings: { label: 'sp.startSettings', icon: 'startSettings', run: () => suite.openCommonSettings() },
  resetStartLayout: { label: 'sp.resetLayout', icon: 'resetLayout', run: async () => { await ui.showHome(true); (await import('./startPage.js')).resetStartLayout(); } },
  bgAnother: { label: 'bg.random', icon: 'shuffle', run: async () => { const m = await import('./startPage.js'); const s = await import('../core/startSettings.js'); m.setBg({ startBgKind: s.otherScene(settings.get('startBgKind')) }); } },
  // ── end start ──
  // ── package cliplib ──
  imageLibrary: { label: 'cmd.imageLibrary', icon: 'imgLib', run: () => import('../imglib/dock.js').then((m) => m.focusImageLibrary()) },
  // ── end cliplib ──
  // ── package draw ──
  drawTab: { label: 'draw.tab', icon: 'drawTab', when: hasDoc, checked: () => draw.open, run: () => dm.setOpen(!draw.open) },
  drawSelect: { label: 'draw.select', icon: 'drawSelect', when: hasDoc, checked: () => draw.open && !draw.tool, run: () => dm.setTool(null) },
  drawLasso: { label: 'draw.lasso', icon: 'drawLasso', when: hasDoc, checked: () => draw.tool === 'lasso', run: () => dm.setLasso() },
  drawPen: { label: 'draw.tool.pen', icon: 'drawPen', when: hasDoc, checked: () => draw.tool === 'pen' && draw.pen?.tool === 'pen', run: () => dm.selectPen(penOf('pen')) },
  drawPencil: { label: 'draw.tool.pencil', icon: 'drawPencil', when: hasDoc, checked: () => draw.tool === 'pen' && draw.pen?.tool === 'pencil', run: () => dm.selectPen(penOf('pencil')) },
  drawHighlighter: { label: 'draw.tool.highlighter', icon: 'drawHighlighter', when: hasDoc, checked: () => draw.tool === 'pen' && draw.pen?.tool === 'highlighter', run: () => dm.selectPen(penOf('highlighter')) },
  drawEraser: { label: 'draw.eraser', icon: 'drawEraser', when: hasDoc, checked: () => draw.tool === 'eraser', run: () => dm.setEraser() },
  drawEraserStroke: { label: 'draw.eraserStroke', icon: 'drawEraserStroke', when: hasDoc, checked: () => draw.eraser === 'stroke', run: () => dm.setEraser('stroke') },
  drawEraserPoint: { label: 'draw.eraserPoint', icon: 'drawEraserPoint', when: hasDoc, checked: () => draw.eraser === 'point', run: () => dm.setEraser('point') },
  drawEraserSegment: { label: 'draw.eraserSegment', icon: 'drawEraserSegment', when: hasDoc, checked: () => draw.eraser === 'segment', run: () => dm.setEraser('segment') },
  drawAddPen: { label: 'draw.addPenPen', icon: 'drawAddPen', when: hasDoc, run: () => import('../draw/drawBar.js').then((m) => m.penDialog(null, { tool: 'pen' })) },
  drawAddPencil: { label: 'draw.addPencil', icon: 'drawAddPencil', when: hasDoc, run: () => import('../draw/drawBar.js').then((m) => m.penDialog(null, { tool: 'pencil' })) },
  drawAddHighlighter: { label: 'draw.addHighlighter', icon: 'drawAddHighlighter', when: hasDoc, run: () => import('../draw/drawBar.js').then((m) => m.penDialog(null, { tool: 'highlighter' })) },
  drawPenSettings: { label: 'draw.penSettings', icon: 'drawPenSettings', when: () => hasDoc() && !!draw.pen, run: () => import('../draw/drawBar.js').then((m) => m.penDialog(draw.pen)) },
  drawRemovePen: { label: 'draw.removePen', icon: 'drawRemovePen', when: () => hasDoc() && !!draw.pen, run: () => dm.removePen() },
  drawTouch: { label: 'draw.touch', icon: 'drawTouch', checked: () => draw.touch, run: () => { settings.set('drawTouch', !draw.touch); if (draw.tool) canvas.scroll.style.touchAction = draw.touch ? 'none' : ''; draw.emit('change'); } },
  drawRuler: { label: 'draw.ruler', icon: 'drawRuler', when: hasDoc, checked: () => !!draw.ruler, run: () => import('../draw/ruler.js').then((m) => m.toggleRuler()) },
  drawInkToShape: { label: 'draw.inkToShape', icon: 'drawInkShape', when: hasDoc, checked: () => draw.inkToShape, run: () => dm.setInkToShape() },
  drawConvertShape: { label: 'draw.convertShape', icon: 'drawToShape', when: () => hasDoc() && dm.selectedInk().length > 0, run: () => { const n = dm.convertSelectionToShapes(); toast(n ? t('draw.converted', { n }) : t('draw.noShapes')); } },
  drawInkToText: { label: 'draw.inkToText', icon: 'drawInkText', when: () => hasDoc() && hasInk(), run: () => import('../draw/inkAi.js').then((m) => m.inkToAi('text')) },
  drawInkToMath: { label: 'draw.inkToMath', icon: 'drawInkMath', when: () => hasDoc() && hasInk(), run: () => import('../draw/inkAi.js').then((m) => m.inkToAi('math')) },
  drawReplay: { label: 'draw.replay', icon: 'drawReplay', when: () => hasDoc() && hasInk(), run: () => import('../draw/replay.js').then((m) => m.openReplay()) },
  drawAddReplay: { label: 'draw.addReplayAnim', icon: 'drawReplayAnim', when: () => hasDoc() && dm.selectedInk().length > 0, run: () => dm.addReplayAnimation() },
  drawClearInk: { label: 'draw.clearInk', icon: 'drawClearInk', when: () => hasDoc() && hasInk(), run: () => dm.clearSlideInk() },
  drawOptions: { label: 'draw.options', icon: 'drawOptions', run: () => import('../draw/drawBar.js').then((m) => m.drawOptionsDialog()) },
  // ── end draw ──
  // ── package dnd ──
  insertObject: { label: 'cmd.insertObject', icon: 'attachFile', when: hasDoc, run: () => import('../dnd/dnd.js').then((m) => m.insertObjectDialog()) },
  // ── end dnd ──
  // ── package master ──
  masterInsert: { label: 'cmd.masterInsert', icon: 'msInsertMaster', when: () => hasDoc() && store.editingMaster, run: () => mv().then((m) => m.insertMaster()) },
  layoutInsert: { label: 'cmd.layoutInsert', icon: 'msInsertLayout', when: () => hasDoc() && store.editingMaster, run: () => mv().then((m) => m.insertLayout()) },
  masterDuplicate: { label: 'cmd.masterDuplicate', icon: 'duplicate', when: () => hasDoc() && store.editingMaster, run: () => mv().then((m) => m.duplicateTarget()) },
  masterDelete: { label: 'cmd.masterDelete', icon: 'trash', when: () => hasDoc() && store.editingMaster, run: () => mv().then((m) => m.deleteTarget()) },
  masterRename: { label: 'cmd.masterRename', icon: 'msRename', when: () => hasDoc() && store.editingMaster, run: () => mv().then((m) => m.renameTarget()) },
  masterPreserve: { label: 'cmd.masterPreserve', icon: 'msPreserve', when: () => hasDoc() && store.editingMaster, checked: () => !!msTarget()?.preserve, run: () => mv().then((m) => m.togglePreserve()) },
  masterDeleteUnused: { label: 'cmd.masterDeleteUnused', icon: 'eraser', when: () => hasDoc() && store.editingMaster, run: () => mv().then((m) => m.deleteUnused()) },
  phInsert: { label: 'cmd.phInsert', icon: 'msPlaceholder', when: msOnLayout, run: () => mv().then((m) => m.insertPlaceholder('obj')) },
  phObjVert: { label: 'cmd.phObjVert', icon: 'msPhContent', when: msOnLayout, run: () => mv().then((m) => m.insertPlaceholder('objVert')) },
  phBody: { label: 'cmd.phBody', icon: 'msPhText', when: msOnLayout, run: () => mv().then((m) => m.insertPlaceholder('body')) },
  phBodyVert: { label: 'cmd.phBodyVert', icon: 'msPhText', when: msOnLayout, run: () => mv().then((m) => m.insertPlaceholder('bodyVert')) },
  phPic: { label: 'cmd.phPic', icon: 'image', when: msOnLayout, run: () => mv().then((m) => m.insertPlaceholder('pic')) },
  phChart: { label: 'cmd.phChart', icon: 'chart', when: msOnLayout, run: () => mv().then((m) => m.insertPlaceholder('chart')) },
  phTable: { label: 'cmd.phTable', icon: 'table', when: msOnLayout, run: () => mv().then((m) => m.insertPlaceholder('tbl')) },
  phDiagram: { label: 'cmd.phDiagram', icon: 'diagram', when: msOnLayout, run: () => mv().then((m) => m.insertPlaceholder('dgm')) },
  phMedia: { label: 'cmd.phMedia', icon: 'video', when: msOnLayout, run: () => mv().then((m) => m.insertPlaceholder('media')) },
  phOnline: { label: 'cmd.phOnline', icon: 'msPhOnline', when: msOnLayout, run: () => mv().then((m) => m.insertPlaceholder('clipArt')) },
  layoutTitle: { label: 'cmd.layoutTitle', icon: 'msPhText', when: msOnLayout, checked: () => !!msTarget()?.showTitle, run: () => mv().then((m) => m.setLayoutTitle(!msTarget()?.showTitle)) },
  layoutFooters: { label: 'cmd.layoutFooters', icon: 'msHeaderFooter', when: msOnLayout, checked: () => !!msTarget()?.showFooters, run: () => mv().then((m) => m.setLayoutFooters(!msTarget()?.showFooters)) },
  masterHideBg: { label: 'cmd.masterHideBg', icon: 'eyeOff', when: msOnLayout, checked: () => !!msTarget()?.hideMasterShapes, run: () => mv().then((m) => m.setHideBg(!msTarget()?.hideMasterShapes)) },
  masterTextStyles: { label: 'cmd.masterTextStyles', icon: 'msTextStyles', when: () => hasDoc() && store.editingMaster, run: () => mv().then((m) => m.textStylesDialog()) },
  masterTheme: { label: 'cmd.masterTheme', icon: 'theme', when: () => hasDoc() && store.editingMaster, run: () => mv().then((m) => { const b = document.querySelector('[data-ms-cmd="masterTheme"]'); const r = b?.getBoundingClientRect(); ContextMenu.show(r ? r.left : 200, r ? r.bottom + 2 : 120, m.masterThemeMenu()); }) },
  masterBackground: { label: 'cmd.masterBackground', icon: 'background', when: () => hasDoc() && store.editingMaster, run: () => dlg.backgroundDialog() },
  masterClose: { label: 'cmd.closeMaster', icon: 'msClose', when: () => hasDoc() && store.editingMaster, run: () => ui.toggleMaster() },
  viewNotesMaster: { label: 'cmd.viewNotesMaster', icon: 'msNotesMaster', when: hasDoc, checked: () => store.view === 'notesMaster', run: () => import('./notesMasterView.js').then((m) => m.openPageMaster('notes')) },
  viewHandoutMaster: { label: 'cmd.viewHandoutMaster', icon: 'msHandoutMaster', when: hasDoc, checked: () => store.view === 'handoutMaster', run: () => import('./notesMasterView.js').then((m) => m.openPageMaster('handout')) },
  headerFooter: { label: 'cmd.headerFooter', icon: 'msHeaderFooter', when: hasDoc, run: () => mv().then((m) => m.headerFooterDialog()) },
  // ── end master ──
  // ── package textmore ──
  olPromote: { label: 'cmd.olPromote', icon: 'olxPromote', when: hasDoc, run: () => tmOl().then((m) => m.olOps.promote()) },
  olDemote: { label: 'cmd.olDemote', icon: 'olxDemote', when: hasDoc, run: () => tmOl().then((m) => m.olOps.demote()) },
  olMoveUp: { label: 'cmd.olMoveUp', icon: 'olxUp', when: hasDoc, run: () => tmOl().then((m) => m.olOps.moveUp()) },
  olMoveDown: { label: 'cmd.olMoveDown', icon: 'olxDown', when: hasDoc, run: () => tmOl().then((m) => m.olOps.moveDown()) },
  olCollapse: { label: 'cmd.olCollapse', icon: 'olxCollapse', when: hasDoc, run: () => tmOl().then((m) => m.olOps.collapse()) },
  olExpand: { label: 'cmd.olExpand', icon: 'olxExpand', when: hasDoc, run: () => tmOl().then((m) => m.olOps.expand()) },
  olCollapseAll: { label: 'cmd.olCollapseAll', icon: 'olxCollapseAll', key: 'Alt+Shift+1', when: hasDoc, run: () => { if (ui.leftTab !== 'outline') ui.setLeftTab('outline'); return tmOl().then((m) => m.olOps.collapseAll()); } },
  olExpandAll: { label: 'cmd.olExpandAll', icon: 'olxExpandAll', key: 'Alt+Shift+A', when: hasDoc, run: () => { if (ui.leftTab !== 'outline') ui.setLeftTab('outline'); return tmOl().then((m) => m.olOps.expandAll()); } },
  // (Outline › Show Formatting was removed: the outline shows the structure only — user rule 2026-12-04),
  pasteSpecial: { label: 'cmd.pasteSpecial', icon: 'pasteSpecial', key: 'Mod+Alt+V', when: hasDoc, run: () => tmPaste().then((m) => m.pasteSpecialDialog()) },
  pasteTextOnly: { label: 'cmd.pasteTextOnly', icon: 'pasteText', when: hasDoc, run: () => tmPaste().then((m) => m.doPasteSpecial('text')) },
  pasteOptions: { label: 'cmd.pasteOptions', icon: 'pasteOptions', when: () => hasDoc() && !!window.__msmPasteOpts?.(), run: () => tmPaste().then((m) => m.openPasteMenu()) },
  reuseSlides: { label: 'cmd.reuseSlides', icon: 'reuseSlides', when: hasDoc, run: () => ui.showInspector('reuse') },
  removeSectionSlides: { label: 'cmd.removeSectionSlides', icon: 'secRemoveSlides', when: () => hasDoc() && store.doc.sections.length > 0, run: () => tmSec().then((m) => m.removeSectionAndSlides()) },
  removeAllSections: { label: 'cmd.removeAllSections', icon: 'secRemoveAll', when: () => hasDoc() && store.doc.sections.length > 0, run: () => tmSec().then((m) => m.removeAllSections()) },
  moveSectionUp: { label: 'cmd.moveSectionUp', icon: 'secUp', when: () => hasDoc() && store.doc.sections.length > 0, run: () => tmSec().then((m) => m.moveSection(-1)) },
  moveSectionDown: { label: 'cmd.moveSectionDown', icon: 'secDown', when: () => hasDoc() && store.doc.sections.length > 0, run: () => tmSec().then((m) => m.moveSection(1)) },
  collapseAllSections: { label: 'cmd.collapseAllSections', icon: 'secCollapse', when: () => hasDoc() && store.doc.sections.length > 0, run: () => tmSec().then((m) => m.collapseAll(true)) },
  expandAllSections: { label: 'cmd.expandAllSections', icon: 'secExpand', when: () => hasDoc() && store.doc.sections.length > 0, run: () => tmSec().then((m) => m.collapseAll(false)) },
  renameSection: { label: 'cmd.renameSection', icon: 'secRename', when: () => hasDoc() && store.doc.sections.length > 0, run: () => tmSec().then((m) => m.renameSection()) },
  removeSection: { label: 'cmd.removeSection', icon: 'secRemove', when: () => hasDoc() && store.doc.sections.length > 0, run: () => tmSec().then((m) => m.removeSection()) },
  slideCountField: { label: 'cmd.slideCountField', icon: 'slideCount', when: hasDoc, run: () => tmFields().then((m) => m.insertSlideCountField()) },
  slideNumberField: { label: 'cmd.slideNumberField', icon: 'slideNumber', when: hasDoc, run: () => tmFields().then((m) => m.insertSlideNumberField()) },
  inlineEquation: { label: 'cmd.inlineEquation', icon: 'eqInline', when: hasDoc, run: () => tmMath().then((m) => m.insertInlineEquation()) },
  eqToLinear: { label: 'cmd.eqToLinear', icon: 'eqLinear', when: () => hasDoc() && (store.selected().some((e) => e.type === 'equation') || !!canvas.editing), run: () => tmMath().then((m) => (canvas.editing ? m.toggleInlineLinear() : m.setEquationFormat('linear'))) },
  eqToProfessional: { label: 'cmd.eqToProfessional', icon: 'eqProfessional', when: () => hasDoc() && (store.selected().some((e) => e.type === 'equation') || !!canvas.editing), run: () => tmMath().then((m) => (canvas.editing ? m.toggleInlineLinear() : m.setEquationFormat('professional'))) },
  autoCorrectOptions: { label: 'cmd.autoCorrectOptions', icon: 'autocorrect', run: () => openSettings('autocorrect') },
  stylesPane: { label: 'cmd.stylesPane', icon: 'styles', when: hasDoc, run: () => ui.showInspector('styles') },
  newParaStyle: { label: 'sty.create.paragraph', icon: 'stylePara', when: hasText, run: () => tmSty().then((m) => m.newStyle('paragraph')) },
  newCharStyle: { label: 'sty.create.character', icon: 'styleChar', when: hasText, run: () => tmSty().then((m) => m.newStyle('character')) },
  newListStyle: { label: 'sty.create.list', icon: 'styleList', when: hasText, run: () => tmSty().then((m) => m.newStyle('list')) },
  saAddAfter: { label: 'cmd.saAddAfter', icon: 'saAddAfter', when: isSa, run: () => tmSa().then((m) => m.saOps.addAfter()) },
  saAddBefore: { label: 'cmd.saAddBefore', icon: 'saAddBefore', when: isSa, run: () => tmSa().then((m) => m.saOps.addBefore()) },
  saAddAbove: { label: 'cmd.saAddAbove', icon: 'saAddAbove', when: isSa, run: () => tmSa().then((m) => m.saOps.addAbove()) },
  saAddBelow: { label: 'cmd.saAddBelow', icon: 'saAddBelow', when: isSa, run: () => tmSa().then((m) => m.saOps.addBelow()) },
  saAddAssistant: { label: 'cmd.saAddAssistant', icon: 'saAssistant', when: isSa, run: () => tmSa().then((m) => m.saOps.addAssistant()) },
  saPromote: { label: 'cmd.saPromote', icon: 'saPromote', when: isSa, run: () => tmSa().then((m) => m.saOps.promote()) },
  saDemote: { label: 'cmd.saDemote', icon: 'saDemote', when: isSa, run: () => tmSa().then((m) => m.saOps.demote()) },
  saMoveUp: { label: 'cmd.saMoveUp', icon: 'saMoveUp', when: isSa, run: () => tmSa().then((m) => m.saOps.moveUp()) },
  saMoveDown: { label: 'cmd.saMoveDown', icon: 'saMoveDown', when: isSa, run: () => tmSa().then((m) => m.saOps.moveDown()) },
  saDeleteShape: { label: 'cmd.saDeleteShape', icon: 'trash', when: isSa, run: () => tmSa().then((m) => m.saOps.remove()) },
  saRtl: { label: 'cmd.saRtl', icon: 'saRtl', when: isSa, checked: () => !!window.__msmSaRtl?.(), run: () => tmSa().then((m) => m.saOps.rtl()) },
  saTextPane: { label: 'cmd.saTextPane', icon: 'saTextPane', when: isSa, run: () => ui.showInspector('saText') },
  saColors: { label: 'cmd.saColors', icon: 'saColors', when: isSa, run: () => tmSa().then((m) => m.colorsGallery()) },
  saStyles: { label: 'cmd.saStyles', icon: 'saStyles', when: isSa, run: () => tmSa().then((m) => m.stylesGallery()) },
  saReset: { label: 'cmd.saReset', icon: 'saReset', when: isSa, run: () => tmSa().then((m) => m.saOps.reset()) },
  // ── end textmore ──
  // ── package extras ──
  convertToDiagram: { label: 'cmd.convertToDiagram', icon: 'saConvert', when: () => hasDoc() && xsa.canConvertToDiagram(), run: () => xsa.diagramGallery() },
  diagramToText: { label: 'cmd.diagramToText', icon: 'saToText', when: () => hasDoc() && xsa.isDiagramSelected(), run: () => xsa.diagramToText() },
  diagramToShapes: { label: 'cmd.diagramToShapes', icon: 'saToShapes', when: () => hasDoc() && xsa.isDiagramSelected(), run: () => xsa.diagramToShapesCmd() },
  exportHandouts: { label: 'cmd.exportHandouts', icon: 'wordDoc', when: hasDoc, run: () => xdx().then((m) => m.exportDialog({ format: 'word', kind: 'handouts' })) },   // package exportdoc: the Export dialog
  packagePresentation: { label: 'cmd.packagePresentation', icon: 'packageCd', when: hasDoc, run: () => import('../extras/extrasExport.js').then((m) => m.packageDialog()) },
  onlineVideo: { label: 'cmd.onlineVideo', icon: 'onlineVideo', when: hasDoc, run: () => import('../extras/onlineVideo.js').then((m) => m.onlineVideoDialog()) },
  editLink: { label: 'cmd.editLink', icon: 'linkEdit', when: () => hasDoc() && !!xl.currentLink(), run: () => xl.hyperlinkDialog() },
  openLink: { label: 'cmd.openLink', icon: 'linkOpen', when: () => hasDoc() && !!xl.currentLink(), run: () => xl.openCurrentLink() },
  copyLink: { label: 'cmd.copyLink', icon: 'linkCopy', when: () => hasDoc() && !!xl.currentLink(), run: () => xl.copyCurrentLink() },
  removeLink: { label: 'cmd.removeLink', icon: 'linkRemove', when: () => hasDoc() && !!xl.currentLink(), run: () => xl.removeCurrentLink() },
  // ── end extras ──
  // ── package fillline ──
  shapeLibrary: { label: 'cmd.shapeLibrary', icon: 'flShapeLibrary', when: hasDoc, run: () => import('./shapeLibraryUi.js').then((m) => m.shapeLibraryDialog('all')) },
  myShapes: { label: 'cmd.myShapes', icon: 'flMyShapes', when: hasDoc, run: () => import('./shapeLibraryUi.js').then((m) => m.shapeLibraryDialog('my')) },
  saveToMyShapes: { label: 'cmd.saveToMyShapes', icon: 'flSaveShape', when: () => hasDoc() && store.selection.length > 0, run: () => import('./shapeLibraryUi.js').then((m) => m.saveToMyShapes()) },
  moreColors: { label: 'cmd.moreColors', icon: 'flMoreColors', when: () => hasDoc() && store.selection.length > 0, run: () => import('./colorPicker.js').then(async (m) => { const e = store.selected()[0]; const c = await m.moreColorsDialog(e?.fill?.color || '#4472c4'); if (c) ops.updateSel(t('i.fill'), (x) => { if (x.fill !== undefined || x.type === 'shape') x.fill = { type: 'solid', color: c }; }); }) },
  convertToShape: { label: 'cmd.convertToShape', icon: 'flConvertShape', when: () => hasDoc() && store.selected().some((e) => e.type === 'image' && /svg/.test(store.media.get(e.media)?.mime || store.doc.media?.[e.media]?.mime || '')), run: () => import('./graphicsSvg.js').then((m) => m.convertToShape()) },
  graphicsFill: { label: 'cmd.graphicsFill', icon: 'flGraphicsFill', when: () => hasDoc() && store.selected().some((e) => e.type === 'image'), run: () => import('./colorPicker.js').then(async (m) => { const c = await m.moreColorsDialog('theme:accent1', { tab: 'standard' }); if (c) (await import('./graphicsSvg.js')).graphicsFill(c); }) },
  graphicsOutline: { label: 'cmd.graphicsOutline', icon: 'flGraphicsOutline', when: () => hasDoc() && store.selected().some((e) => e.type === 'image'), run: () => import('./colorPicker.js').then(async (m) => { const c = await m.moreColorsDialog('theme:text', { tab: 'standard' }); if (c) (await import('./graphicsSvg.js')).graphicsOutline(c, 1.5); }) },
  graphicsStyles: { label: 'cmd.graphicsStyles', icon: 'flGraphicsStyles', when: () => hasDoc() && store.selected().some((e) => e.type === 'image'), run: () => import('./graphicsPane.js').then((m) => m.graphicsStylesGallery(document.querySelector('[data-testid=fl-graphics-section] .ibtn') || document.getElementById('inspector') || document.body)) },
  graphicsReset: { label: 'cmd.graphicsReset', icon: 'flGraphicsReset', when: () => hasDoc() && store.selected().some((e) => e.type === 'image' && e.graphic), run: () => import('./graphicsSvg.js').then((m) => m.resetGraphic()) },
  // ── end fillline ──
  // ── package tables ──
  tblStyles: { label: 'cmd.tblStyles', icon: 'tblStyles', when: () => hasDoc() && tbo.isTable(), run: () => tbd().then((m) => m.stylesDialog()) },
  tblClear: { label: 'cmd.tblClear', icon: 'tblClear', when: () => hasDoc() && tbo.isTable(), run: () => tbo.clearTable() },
  tblBorder_all: { label: 'cmd.tblBorder_all', icon: 'tblBorder_all', when: () => hasDoc() && tbo.isTable(), run: () => tbo.applyBorders('all') },
  tblBorder_outside: { label: 'cmd.tblBorder_outside', icon: 'tblBorder_outside', when: () => hasDoc() && tbo.isTable(), run: () => tbo.applyBorders('outside') },
  tblBorder_inside: { label: 'cmd.tblBorder_inside', icon: 'tblBorder_inside', when: () => hasDoc() && tbo.isTable(), run: () => tbo.applyBorders('inside') },
  tblBorder_top: { label: 'cmd.tblBorder_top', icon: 'tblBorder_top', when: () => hasDoc() && tbo.isTable(), run: () => tbo.applyBorders('top') },
  tblBorder_bottom: { label: 'cmd.tblBorder_bottom', icon: 'tblBorder_bottom', when: () => hasDoc() && tbo.isTable(), run: () => tbo.applyBorders('bottom') },
  tblBorder_left: { label: 'cmd.tblBorder_left', icon: 'tblBorder_left', when: () => hasDoc() && tbo.isTable(), run: () => tbo.applyBorders('left') },
  tblBorder_right: { label: 'cmd.tblBorder_right', icon: 'tblBorder_right', when: () => hasDoc() && tbo.isTable(), run: () => tbo.applyBorders('right') },
  tblBorder_insideH: { label: 'cmd.tblBorder_insideH', icon: 'tblBorder_insideH', when: () => hasDoc() && tbo.isTable(), run: () => tbo.applyBorders('insideH') },
  tblBorder_insideV: { label: 'cmd.tblBorder_insideV', icon: 'tblBorder_insideV', when: () => hasDoc() && tbo.isTable(), run: () => tbo.applyBorders('insideV') },
  tblBorder_none: { label: 'cmd.tblBorder_none', icon: 'tblBorder_none', when: () => hasDoc() && tbo.isTable(), run: () => tbo.applyBorders('none') },
  tblBorder_diagDown: { label: 'cmd.tblBorder_diagDown', icon: 'tblBorder_diagDown', when: () => hasDoc() && tbo.isTable(), run: () => tbo.applyBorders('diagDown') },
  tblBorder_diagUp: { label: 'cmd.tblBorder_diagUp', icon: 'tblBorder_diagUp', when: () => hasDoc() && tbo.isTable(), run: () => tbo.applyBorders('diagUp') },
  tblDrawTable: { label: 'cmd.tblDrawTable', icon: 'tblDrawTable', when: hasDoc, checked: () => tbo.tool.kind === 'draw', run: () => tbo.setTableTool('draw') },
  tblEraser: { label: 'cmd.tblEraser', icon: 'tblEraser', when: hasDoc, checked: () => tbo.tool.kind === 'erase', run: () => tbo.setTableTool('erase') },
  tblInsertAbove: { label: 'cmd.tblInsertAbove', icon: 'tblInsAbove', when: () => hasDoc() && tbo.isTable(), run: () => tbo.insertRows('above') },
  tblInsertBelow: { label: 'cmd.tblInsertBelow', icon: 'tblInsBelow', when: () => hasDoc() && tbo.isTable(), run: () => tbo.insertRows('below') },
  tblInsertLeft: { label: 'cmd.tblInsertLeft', icon: 'tblInsLeft', when: () => hasDoc() && tbo.isTable(), run: () => tbo.insertCols('left') },
  tblInsertRight: { label: 'cmd.tblInsertRight', icon: 'tblInsRight', when: () => hasDoc() && tbo.isTable(), run: () => tbo.insertCols('right') },
  tblDeleteRows: { label: 'cmd.tblDeleteRows', icon: 'tblDelRows', when: () => hasDoc() && tbo.isTable(), run: () => tbo.deleteRows() },
  tblDeleteCols: { label: 'cmd.tblDeleteCols', icon: 'tblDelCols', when: () => hasDoc() && tbo.isTable(), run: () => tbo.deleteCols() },
  tblDeleteTable: { label: 'cmd.tblDeleteTable', icon: 'tblDelTable', when: () => hasDoc() && tbo.isTable(), run: () => tbo.deleteTable() },
  tblMerge: { label: 'cmd.tblMerge', icon: 'tblMerge', when: () => hasDoc() && tbo.canMerge(), run: () => tbo.merge() },
  tblSplit: { label: 'cmd.tblSplit', icon: 'tblSplit', when: () => hasDoc() && tbo.isTable(), run: () => tbd().then((m) => m.splitDialog()) },
  tblSelectRow: { label: 'cmd.tblSelectRow', icon: 'tblSelRow', when: () => hasDoc() && tbo.isTable(), run: () => tbo.selectRow() },
  tblSelectCol: { label: 'cmd.tblSelectCol', icon: 'tblSelCol', when: () => hasDoc() && tbo.isTable(), run: () => tbo.selectCol() },
  tblSelectTable: { label: 'cmd.tblSelectTable', icon: 'tblSelTable', when: () => hasDoc() && tbo.isTable(), run: () => tbo.selectTable() },
  tblDistributeRows: { label: 'cmd.tblDistributeRows', icon: 'tblDistRows', when: () => hasDoc() && tbo.isTable(), run: () => tbo.distributeRows() },
  tblDistributeCols: { label: 'cmd.tblDistributeCols', icon: 'tblDistCols', when: () => hasDoc() && tbo.isTable(), run: () => tbo.distributeCols() },
  tblCellMargins: { label: 'cmd.tblCellMargins', icon: 'tblMargins', when: () => hasDoc() && tbo.isTable(), run: () => tbd().then((m) => m.marginsDialog()) },
  tblNumFmt: { label: 'cmd.tblNumFmt', icon: 'tblNumFmt', when: () => hasDoc() && tbo.isTable(), run: () => tbd().then((m) => m.numFmtDialog()) },
  tblFormula: { label: 'cmd.tblFormula', icon: 'tblFormula', when: () => hasDoc() && tbo.isTable(), run: () => tbo.quickFormula('SUM') },
  tblSortAsc: { label: 'cmd.tblSortAsc', icon: 'tblSortAsc', when: () => hasDoc() && tbo.isTable(), run: () => tbo.sortBy(true) },
  tblSortDesc: { label: 'cmd.tblSortDesc', icon: 'tblSortDesc', when: () => hasDoc() && tbo.isTable(), run: () => tbo.sortBy(false) },
  tblConditional: { label: 'cmd.tblConditional', icon: 'tblRules', when: () => hasDoc() && tbo.isTable(), run: () => tbd().then((m) => m.rulesDialog()) },
  tblSheet: { label: 'cmd.tblSheet', icon: 'tblSheet', when: hasDoc, run: () => import('../tables/worksheet.js').then((m) => { const el = tbo.insertWorksheet(m); tbd().then((d) => d.worksheetDialog(el)); }) },
  tblEditSheet: { label: 'cmd.tblEditSheet', icon: 'tblSheet', when: () => hasDoc() && store.selected().some((e) => e.type === 'worksheet'), run: () => tbd().then((m) => m.worksheetDialog()) },
  tblPasteTable: { label: 'cmd.tblPasteTable', icon: 'tblPaste', when: hasDoc, run: () => import('../tables/tableCanvas.js').then((m) => m.pasteFromClipboard()) },
  // ── end tables ──
  // ── package charts ──
  chartInsert: { label: 'cmd.chartInsert', icon: 'chartInsert', when: hasDoc, run: () => chu().then((m) => m.insertChartDialog()) },
  chartChangeType: { label: 'cmd.chartChangeType', icon: 'chartType', when: hasChartSel, run: () => chu().then((m) => m.changeTypeDialog()) },
  chartQuickLayout: { label: 'cmd.chartQuickLayout', icon: 'chartQuickLayout', when: hasChartSel, run: () => chu().then((m) => chartPop(m.quickLayoutPicker, 'quickLayout')) },
  chartStyles: { label: 'cmd.chartStyles', icon: 'chartStyles', when: hasChartSel, run: () => chu().then((m) => chartPop(m.stylePicker, 'styles')) },
  chartColors: { label: 'cmd.chartColors', icon: 'chartColors', when: hasChartSel, run: () => chu().then((m) => chartPop(m.colorPicker, 'colors')) },
  chartSwitchRowCol: { label: 'cmd.chartSwitchRowCol', icon: 'chartSwitch', when: hasChartSel, run: () => chu().then((m) => m.switchRowCol(store.selected().find((e) => e.type === 'chart'))) },
  chartSelectData: { label: 'cmd.chartSelectData', icon: 'chartSelectData', when: hasChartSel, run: () => chu().then((m) => m.selectDataDialog()) },
  chartEditData: { label: 'cmd.chartEditData', icon: 'chartEditData', when: hasChartSel, run: () => chu().then((m) => m.editDataDialog()) },
  chartFilters: { label: 'cmd.chartFilters', icon: 'chartFilter', when: hasChartSel, run: () => chu().then((m) => m.filtersDialog()) },
  chartSaveTemplate: { label: 'cmd.chartSaveTemplate', icon: 'chartSaveTemplate', when: hasChartSel, run: () => chu().then((m) => m.saveTemplateDialog()) },
  chartTemplates: { label: 'cmd.chartTemplates', icon: 'chartTemplate', when: hasDoc, run: () => chu().then((m) => (hasChartSel() ? m.changeTypeDialog() : m.insertChartDialog())) },
  chartElements: { label: 'cmd.chartElements', icon: 'chartElements', when: hasChartSel, run: () => chu().then((m) => m.focusChartPane('elements')) },
  chartFormat: { label: 'cmd.chartFormat', icon: 'chartFormat', when: hasChartSel, run: () => chu().then((m) => m.focusChartPane('format')) },
  chartReset: { label: 'cmd.chartReset', icon: 'chartReset', when: hasChartSel, run: () => chu().then((m) => m.resetToStyle()) },
  chartTemplateOpen: { label: 'ch.crtxOpen', icon: 'chartTemplateOpen', when: hasChartSel, run: () => chu().then((m) => m.openTemplateFile()) },
  chartTemplateExport: { label: 'ch.crtxSave', icon: 'chartTemplateSave', when: hasChartSel, run: () => chu().then((m) => m.saveTemplateFile()) },
  // ── end charts ──
  // ── package designfile ──
  dfCustomizeColors: { label: 'cmd.dfCustomizeColors', icon: 'dfColors', when: hasDoc, run: () => dfd().then((m) => m.customizeColorsDialog()) },
  dfCustomizeFonts: { label: 'cmd.dfCustomizeFonts', icon: 'dfFonts', when: hasDoc, run: () => dfd().then((m) => m.customizeFontsDialog()) },
  dfSaveTheme: { label: 'cmd.dfSaveTheme', icon: 'dfSaveTheme', when: hasDoc, run: () => dfd().then((m) => m.saveCurrentTheme()) },
  dfBrowseThemes: { label: 'cmd.dfBrowseThemes', icon: 'dfBrowseThemes', when: hasDoc, run: () => dfd().then((m) => m.browseForThemes()) },
  dfBrowseThemesSelected: { label: 'cmd.dfBrowseThemesSelected', icon: 'dfApplySelected', when: hasDoc, run: () => dfd().then((m) => m.browseForThemes({ selected: true })) },
  dfColorView: { label: 'cmd.dfColorView', icon: 'dfColorView', when: hasDoc, checked: () => !store.colorMode, run: () => dfv().then((m) => m.setColorMode('color')) },
  dfGrayscale: { label: 'cmd.dfGrayscale', icon: 'dfGrayscale', when: hasDoc, checked: () => store.colorMode === 'gray', run: () => dfv().then((m) => m.setColorMode(store.colorMode === 'gray' ? 'color' : 'gray')) },
  dfBlackWhite: { label: 'cmd.dfBlackWhite', icon: 'dfBlackWhite', when: hasDoc, checked: () => store.colorMode === 'bw', run: () => dfv().then((m) => m.setColorMode(store.colorMode === 'bw' ? 'color' : 'bw')) },
  dfGridGuides: { label: 'cmd.dfGridGuides', icon: 'dfGridGuides', when: hasDoc, run: () => dfv().then((m) => m.gridGuidesDialog()) },
  dfZoomDialog: { label: 'cmd.dfZoomDialog', icon: 'dfZoom', when: hasDoc, run: () => dfv().then((m) => m.zoomDialog()) },
  dfNewWindow: { label: 'cmd.dfNewWindow', icon: 'dfNewWindow', when: hasDoc, run: () => dfv().then((m) => m.newWindow()) },
  dfArrangeAll: { label: 'cmd.dfArrangeAll', icon: 'dfArrangeAll', when: hasDoc, run: () => dfv().then((m) => m.arrangeWindows('all')) },
  dfCascade: { label: 'cmd.dfCascade', icon: 'dfCascade', when: hasDoc, run: () => dfv().then((m) => m.arrangeWindows('cascade')) },
  dfSwapDisplays: { label: 'cmd.dfSwapDisplays', icon: 'dfSwapDisplays', run: () => import('../designfile/setupExtras.js').then((m) => m.swapDisplays()) },
  dfFormatVideo: { label: 'cmd.dfFormatVideo', icon: 'dfVideoStyles', when: () => hasDoc() && store.selected()[0]?.type === 'media' && store.selected()[0]?.kind !== 'audio', run: () => dfvid().then((m) => m.formatVideoDialog()) },
  dfCompressMedia: { label: 'cmd.dfCompressMedia', icon: 'dfCompress', when: hasDoc, run: () => dfvid().then((m) => m.compressMediaDialog()) },
  dfOptimizeMedia: { label: 'cmd.dfOptimizeMedia', icon: 'dfOptimize', when: hasDoc, run: () => dfvid().then((m) => m.optimizeCompatibility()) },
  dfSaveMediaAs: { label: 'cmd.dfSaveMediaAs', icon: 'dfSaveMedia', when: () => hasDoc() && store.selected()[0]?.type === 'media', run: () => dfvid().then((m) => m.saveMediaAs()) },
  dfSavePpt: { label: 'cmd.dfSavePpt', icon: 'dfPpt', when: hasDoc, run: () => dfx().then((m) => m.saveAsPpt()) },
  dfExportRtf: { label: 'cmd.dfExportRtf', icon: 'dfRtf', when: hasDoc, run: () => dfx().then((m) => m.exportRtf()) },
  dfExportXps: { label: 'cmd.dfExportXps', icon: 'dfXps', when: hasDoc, run: () => dfx().then((m) => m.exportXps()) },
  dfExportOxps: { label: 'cmd.dfExportOxps', icon: 'dfXps', when: hasDoc, run: () => dfx().then((m) => m.exportXps({ open: true })) },
  dfExportPicturePptx: { label: 'cmd.dfExportPicturePptx', icon: 'dfPicturePptx', when: hasDoc, run: () => dfx().then((m) => m.exportPicturePresentation()) },
  dfExportStrict: { label: 'cmd.dfExportStrict', icon: 'dfStrict', when: hasDoc, run: () => dfx().then((m) => m.exportStrictPptx()) },
  dfExportGif: { label: 'cmd.dfExportGif', icon: 'dfImgGif', when: hasDoc, run: () => dfx().then((m) => m.exportSlideImages('gif')) },
  dfExportTiff: { label: 'cmd.dfExportTiff', icon: 'dfImgTiff', when: hasDoc, run: () => dfx().then((m) => m.exportSlideImages('tiff')) },
  dfExportBmp: { label: 'cmd.dfExportBmp', icon: 'dfImgBmp', when: hasDoc, run: () => dfx().then((m) => m.exportSlideImages('bmp')) },
  dfExportSvg: { label: 'cmd.dfExportSvg', icon: 'dfImgSvg', when: hasDoc, run: () => dfx().then((m) => m.exportSlideImages('svg')) },
  dfExportEmf: { label: 'cmd.dfExportEmf', icon: 'dfImgEmf', when: hasDoc, run: () => dfx().then((m) => m.exportSlideImages('emf')) },
  dfExportPdfOptions: { label: 'cmd.dfExportPdfOptions', icon: 'dfPdfOptions', when: hasDoc, run: () => dfx().then((m) => m.pdfOptionsDialog()) },
  dfSaveCopy: { label: 'cmd.dfSaveCopy', icon: 'dfSaveCopy', when: hasDoc, run: () => dfx().then((m) => m.saveACopy()) },
  dfDocOptions: { label: 'cmd.dfDocOptions', icon: 'dfDocOptions', when: hasDoc, run: () => import('../designfile/dfInit.js').then((m) => m.docOptionsDialog()) },
  dfGallery: { label: 'cmd.dfGallery', icon: 'dfGallery', when: hasDoc, run: () => dfk().then((m) => m.insertGallery()) },
  dfEditGallery: { label: 'cmd.dfEditGallery', icon: 'dfGallery', when: () => hasDoc() && store.selected()[0]?.type === 'gallery', run: () => dfk().then((m) => m.galleryDialog()) },
  dfTitleCaption: { label: 'cmd.dfTitleCaption', icon: 'dfTitleCaption', when: hasSel, run: () => dfk().then((m) => m.titleCaptionDialog()) },
  dfAdjustImage: { label: 'cmd.dfAdjustImage', icon: 'dfAdjust', when: () => hasDoc() && store.selected()[0]?.type === 'image', run: () => dfk().then((m) => m.adjustImageDialog()) },
  dfAutoEnhance: { label: 'cmd.dfAutoEnhance', icon: 'dfAutoEnhance', when: () => hasDoc() && store.selected()[0]?.type === 'image', run: () => dfk().then((m) => m.autoEnhance()) },
  // ── end designfile ──
  // ── package online ──
  onlinePictures: { label: 'cmd.onlinePictures', icon: 'onlPictures', when: () => hasDoc() && onlOn('onlinePictures'), run: (o = {}) => onlPic().then((m) => m.onlineMediaDialog({ tab: 'images', ...o })) },
  stockImages: { label: 'cmd.stockImages', icon: 'onlStock', when: () => hasDoc() && onlOn('onlinePictures'), run: () => onlPic().then((m) => m.onlineMediaDialog({ tab: 'images', stock: true })) },
  stockVideos: { label: 'cmd.stockVideos', icon: 'onlStockVideo', when: () => hasDoc() && onlOn('onlinePictures'), run: () => onlPic().then((m) => m.onlineMediaDialog({ tab: 'videos', stock: true })) },
  online3d: { label: 'cmd.online3d', icon: 'onl3d', when: () => hasDoc() && onlOn('onlinePictures'), run: () => onlPic().then((m) => m.onlineMediaDialog({ tab: 'models' })) },
  addinsManager: { label: 'cmd.addinsManager', icon: 'onlAddins', run: () => onlAdd().then((m) => m.addinsDialog()) },
  insertPoll: { label: 'cmd.insertPoll', icon: 'onlPoll', when: () => hasDoc() && onlOn('polls'), run: () => onlPoll().then((m) => m.pollDialog()) },
  pollCollect: { label: 'cmd.pollCollect', icon: 'onlCollect', when: () => hasDoc() && !!onlPollSel(), checked: () => !!onlPollSel() && window.__polls?.activePollId?.() === onlPollSel().id, run: () => onlPoll().then((m) => m.toggleCollect(onlPollSel().id)) },
  pollReveal: { label: 'cmd.pollReveal', icon: 'onlReveal', when: () => hasDoc() && !!onlPollSel(), checked: () => !!onlPollSel()?.poll?.revealed, run: () => import('../online/pollHost.js').then((m) => m.setRevealed(onlPollSel().id, !onlPollSel().poll.revealed)) },
  pollReset: { label: 'cmd.pollReset', icon: 'onlResetVotes', when: () => hasDoc() && !!onlPollSel(), run: () => import('../online/pollHost.js').then((m) => m.resetResults(onlPollSel().id)) },
  pollExportCsv: { label: 'cmd.pollExportCsv', icon: 'onlCsv', when: () => hasDoc() && onlHasPolls(), run: () => onlPoll().then((m) => m.exportCsv(onlPollSel() ? [onlPollSel().id] : null)) },
  insertQr: { label: 'cmd.insertQr', icon: 'onlQr', when: () => hasDoc() && onlOn('qrcode'), run: () => onlAdd().then((m) => m.qrDialog()) },
  insertTimer: { label: 'cmd.insertTimer', icon: 'onlTimer', when: () => hasDoc() && onlOn('timer'), run: () => onlAdd().then((m) => m.timerDialog()) },
  insertProgress: { label: 'cmd.insertProgress', icon: 'onlProgress', when: () => hasDoc() && onlOn('progress'), run: () => onlAdd().then((m) => m.progressDialog()) },
  insertAgenda: { label: 'cmd.insertAgenda', icon: 'onlAgenda', when: () => hasDoc() && onlOn('agenda'), run: () => onlAdd().then((m) => m.agendaDialog()) },
  updateAgenda: { label: 'cmd.updateAgenda', icon: 'onlAgendaUpdate', when: () => hasDoc() && onlOn('agenda') && store.doc.slides.some((s) => s.agenda), run: () => onlAdd().then((m) => m.updateAgenda()) },
  insertLorem: { label: 'cmd.insertLorem', icon: 'onlLorem', when: () => hasDoc() && onlOn('lorem'), run: () => onlAdd().then((m) => m.loremDialog()) },
  // ── end online ──
  // ── package macros ──
  macros: { label: 'cmd.macros', icon: 'macros', key: 'Alt+F8', when: hasDoc, run: () => mcu().then((m) => m.macrosDialog()) },
  basicEditor: { label: 'cmd.basicEditor', icon: 'macroEditor', key: 'Alt+F11', when: hasDoc, run: () => mcu().then((m) => m.editorDialog()) },
  recordMacro: { label: 'cmd.recordMacro', icon: 'macroRecord', when: () => hasDoc() && !store._macroRec, run: () => mcu().then((m) => m.recordDialog()) },
  stopRecording: { label: 'cmd.stopRecording', icon: 'macroStop', when: () => !!store._macroRec, run: () => import('../macros/macroRecorder.js').then((m) => m.stopRecording()) },
  macroSecurity: { label: 'cmd.macroSecurity', icon: 'macroShield', run: () => mcu().then((m) => m.securityDialog()) },
  enableMacros: { label: 'cmd.enableMacros', icon: 'macroEnable', when: hasDoc, run: () => import('../macros/macroHost.js').then((h) => { h.enableContent(); return mcu().then((m) => m.syncSecurityBar()); }) },
  saveAsMacro: { label: 'cmd.saveAsMacro', icon: 'fmtPptm', when: hasDoc, run: () => files.saveAs('pptm') },
  // ── end macros ──
  // ── package exportdoc ──
  exportDoc: { label: 'cmd.exportDoc', icon: 'xdExport', when: hasDoc, run: () => xdx().then((m) => m.exportDialog()) },
  exportDocHtml: { label: 'cmd.exportDocHtml', icon: 'xdHtmlDoc', when: hasDoc, run: () => xdx().then((m) => m.exportDialog({ format: 'html', kind: 'document' })) },
  exportDocWord: { label: 'cmd.exportDocDocx', icon: 'xdWordDoc', when: hasDoc, run: () => xdx().then((m) => m.exportDialog({ format: 'word', kind: 'document' })) },
  exportDocPdf: { label: 'cmd.exportDocPdf', icon: 'xdPdfDoc', when: hasDoc, run: () => xdx().then((m) => m.exportDialog({ format: 'pdf' })) },
  exportDocMarkdown: { label: 'cmd.exportDocMarkdown', icon: 'xdMarkdown', when: hasDoc, run: () => xdx().then((m) => m.exportDialog({ format: 'md' })) },
  exportThisSlide: { label: 'cmd.exportThisSlide', icon: 'xdThisSlide', when: hasDoc, run: () => xdx().then((m) => m.exportDialog({ range: 'current' })) },
  exportSelectedSlides: { label: 'cmd.exportSelectedSlides', icon: 'xdSelSlides', when: () => hasDoc() && (store.slideSelection?.length || 0) >= 1, run: () => xdx().then((m) => m.exportDialog({ range: 'selected' })) },
  exportSlide: { label: 'cmd.exportSlide', icon: 'xdThisSlide', when: hasDoc, run: () => xdx().then((m) => m.exportDialog({ range: 'current' })) },
  // ── end exportdoc ──
  // ── package tts ──
  ttsNarrate: { label: 'cmd.ttsNarrate', icon: 'ttsNarrate', key: 'Mod+Alt+T', checked: () => !!settings.get('tts')?.on, run: () => ttsu().then((m) => m.toggleNarration()) },
  ttsPlayFromStart: { label: 'cmd.ttsPlayFromStart', icon: 'ttsPreview', when: hasDoc, run: () => ttsu().then((m) => m.playWithNarration(false)) },
  ttsRecordLive: { label: 'cmd.ttsRecordLive', icon: 'ttsRecord', when: hasDoc, run: () => ttsu().then((m) => m.recordLiveShow()) },
  ttsPlayNotes: { label: 'cmd.ttsPlayNotes', icon: 'ttsPlayNotes', when: hasDoc, run: () => ttsu().then((m) => m.playNotes()) },
  ttsSaveNarration: { label: 'cmd.ttsSaveNarration', icon: 'ttsSaveNarration', when: hasDoc, run: () => ttsu().then((m) => m.saveNarrationToSlides()) },
  ttsExportMovie: { label: 'cmd.ttsExportMovie', icon: 'ttsMovie', when: hasDoc, run: () => ttsu().then((m) => m.exportNarratedMovie()) },
  ttsSettings: { label: 'cmd.ttsSettings', icon: 'ttsModel', run: () => openSettings('tts') },
  // ── end tts ──
  // ── package remote ──
  remoteSettings: { label: 'cmd.remoteSettings', icon: 'remote', run: () => openSettings('remote') },   // Settings › Presenter Remote (USB pointers)
  // ── end remote ──
};
// package online: add-in modules, the enabled add-ins (setting `addins`) and the selected poll
const onlPic = () => import('../online/onlinePictures.js');
const onlAdd = () => import('../online/addins.js');
const onlPoll = () => import('../online/pollUi.js');
const onlOn = (id) => (settings.get('addins') || {})[id] !== false;
const onlPollSel = () => { const e = store.selected()[0]; return e?.type === 'addin' && e.addin === 'poll' ? e : null; };
const onlHasPolls = () => !!store.doc?.slides.some((s) => s.elements.some((e) => e.type === 'addin' && e.addin === 'poll'));
// package designfile: modules of the Design / View / File / Video / gallery commands
const dfd = () => import('../designfile/designUi.js');
const dfv = () => import('../designfile/viewUi.js');
const dfvid = () => import('../designfile/videoUi.js');
const dfx = () => import('../designfile/exportsMore.js');
const xdx = () => import('../exportdoc/exportDialog.js');   // package exportdoc: File › Export…
const ttsu = () => import('../tts/ttsUi.js');   // package tts: read aloud (TTS)
const dfk = () => import('../designfile/galleryUi.js');
// package charts: the chart UI module, the selected chart, and the galleries opened from a menu
const chu = () => import('../charts/chartUi.js');
function hasChartSel() { return hasDoc() && store.selected().some((e) => e.type === 'chart'); }
function chartPop(picker, id) {
  const el = store.selected().find((e) => e.type === 'chart');
  const anchor = document.querySelector(`#inspector [data-chart="${id}"]`) || document.querySelector('.menubar-btn') || document.body;
  picker(el, anchor);
}
// package master: the Slide Master view module and its selected master / layout
const mv = () => import('./masterView.js');
function msTarget() { const d = store.doc; if (!d?.masters) return null; const m = d.masters.find((x) => x.id === store.masterRef?.master) || d.masters[0]; return (store.masterRef?.layout && m.layouts.find((l) => l.id === store.masterRef.layout)) || m; }
function msOnLayout() { return hasDoc() && store.editingMaster && !!store.masterRef?.layout; }

// package macros: the command hook of Record Macro and the macro UI module
let _onRun = null;
export function onCommandRun(fn) { _onRun = fn; }
const mcu = () => import('../macros/macroUi.js');
export function run(id, ...args) {
  const c = COMMANDS[id];
  if (!c) { console.warn('unknown command', id); return; }
  if (c.when && !c.when()) return;
  try { _onRun?.(id); } catch { /* */ }   // package macros: Record Macro notes the command
  try { return c.run(...args); } catch (e) { console.error(e); toast(String(e.message || e), { kind: 'error' }); }
}

export function keyLabel(k) {
  if (!k) return '';
  return k.replace('Mod', MOD).replace('Alt', isMac ? '⌥' : 'Alt').replace('Shift', isMac ? '⇧' : 'Shift').replace('ArrowUp', '↑').replace('ArrowDown', '↓').replace(/\+/g, isMac ? '' : '+');
}

/** Menu row for a command id. */
export function item(id, extra = {}) {
  const c = COMMANDS[id];
  if (!c) return null;
  return {
    label: t(c.label), icon: icon(c.icon), shortcut: keyLabel(c.key),
    disabled: c.when ? !c.when() : false,
    checked: c.checked ? !!c.checked() : false,
    action: () => run(id), ...(c.title ? { title: c.title() || undefined } : {}), ...extra,
  };
}

/** Keyboard: match an event against the command shortcuts. */
export function matchKey(e) {
  const parts = [];
  if (e.ctrlKey || e.metaKey) parts.push('Mod');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  let k = e.key;
  if (k === '+') k = '=';
  if (k.length === 1) k = k.toUpperCase();
  if (e.code === 'Equal') k = '=';
  if (e.code === 'Minus') k = '-';
  if (e.code === 'BracketRight') k = ']';
  if (e.code === 'BracketLeft') k = '[';
  if (e.code === 'Comma') k = ',';
  if (e.code === 'Space') k = 'Space';
  if (/^Digit\d$/.test(e.code)) k = e.code.slice(5);
  // with Ctrl / Alt the key's place counts, not the letter of the keyboard layout (Korean layout: Alt+ㅂ is Alt+Q)
  if ((e.ctrlKey || e.metaKey || e.altKey) && /^Key[A-Z]$/.test(e.code)) k = e.code.slice(3);
  const combo = [...parts, k].join('+');
  for (const [id, c] of Object.entries(COMMANDS)) {
    if (!c.key) continue;
    if (c.key.toUpperCase() === combo.toUpperCase()) return id;
  }
  return null;
}
