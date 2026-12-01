// Command registry: menus, toolbar, context menus and keyboard shortcuts all run commands
// from here, so a feature has one label, one icon and one shortcut everywhere.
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
const isDesktopApp = () => !!window.__TAURI__?.core;

const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);
export const MOD = isMac ? '⌘' : 'Ctrl';
const hasDoc = () => !!store.doc && !ui.homeOpen;
const hasSel = () => hasDoc() && store.selection.length > 0;
const hasText = () => hasDoc() && (canvas.editing || store.selected().some((e) => e.text || e.type === 'table'));
const pathAnim = () => { const ids = new Set(store.selection); return store.slide?.animations?.find((a) => a.kind === 'path' && ids.has(a.target)) || null; };   // package show

/** Text formatting: inline while editing text, else on whole selected elements. */
export function textFormat(props) {
  if (canvas.editing) return canvas.formatInline(props);
  const toggles = ['b', 'i', 'u', 's'];
  const p = { ...props };
  for (const k of toggles) if (k in p && p[k] === 'toggle') {
    const first = store.selected().find((e) => e.text)?.text?.paragraphs?.[0]?.runs?.[0];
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
  const e = store.selected().find((x) => x.text);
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
  exportPdf: { label: 'cmd.exportPdf', icon: 'pdf', when: hasDoc, run: () => exporters.exportPdf() },
  exportPptx: { label: 'cmd.exportPptx', icon: 'pptx', when: hasDoc, run: () => files.saveAs('pptx') },
  exportPng: { label: 'cmd.exportPng', icon: 'png', when: hasDoc, run: () => exporters.exportImages('png') },
  exportJpg: { label: 'cmd.exportJpg', icon: 'png', when: hasDoc, run: () => exporters.exportImages('jpeg') },
  exportHtml: { label: 'cmd.exportHtml', icon: 'html', when: hasDoc, run: () => exporters.exportHtml() },
  exportMovie: { label: 'cmd.exportMovie', icon: 'movie', when: hasDoc, run: () => exporters.exportMovie() },
  exportOutline: { label: 'cmd.exportOutline', icon: 'outline', when: hasDoc, run: () => exporters.exportOutline() },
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
  paste: { label: 'cmd.paste', icon: 'paste', key: 'Mod+V', when: hasDoc, run: async () => { if (!(await ops.paste())) toast(t('msg.nothingToPaste')); } },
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
  snap: { label: 'cmd.snap', icon: 'grid', checked: () => settings.get('snap'), run: () => settings.set('snap', !settings.get('snap')) },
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
  home: { label: 'home.button', icon: 'home', run: () => ui.toggleHome() },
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
  smartart: { label: 'cmd.smartart', icon: 'smartart', when: hasDoc, run: () => dlg.smartArtDialog() },
  symbol: { label: 'cmd.symbol', icon: 'symbol', when: hasDoc, run: () => dlg.symbolDialog() },
  link: { label: 'cmd.link', icon: 'link', key: 'Mod+K', when: hasSel, run: () => dlg.linkDialog() },
  comment: { label: 'cmd.comment', icon: 'comment', when: hasDoc, run: () => ui.newComment() },
  date: { label: 'cmd.date', icon: 'date', when: hasDoc, run: () => dlg.insertDateTime() },
  slideNumber: { label: 'cmd.slideNumber', icon: 'slideNumber', when: hasDoc, run: () => dlg.insertSlideNumber() },
  wordart: { label: 'cmd.wordart', icon: 'wordart', when: hasDoc, run: () => dlg.insertWordArt() },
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
  alignTextL: { label: 'cmd.alignTextL', icon: 'tAlignL', key: 'Mod+L', when: hasText, run: () => paraFormat({ align: 'left' }) },
  alignTextC: { label: 'cmd.alignTextC', icon: 'tAlignC', key: 'Mod+E', when: hasText, run: () => paraFormat({ align: 'center' }) },
  alignTextR: { label: 'cmd.alignTextR', icon: 'tAlignR', key: 'Mod+R', when: hasText, run: () => paraFormat({ align: 'right' }) },
  alignTextJ: { label: 'cmd.alignTextJ', icon: 'tAlignJ', key: 'Mod+J', when: hasText, run: () => paraFormat({ align: 'justify' }) },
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
  tutorial: { label: 'cmd.tutorial', icon: 'lightbulb', run: () => help.openGuide('tutorial') },
  shortcuts: { label: 'cmd.shortcuts', icon: 'keyboard', run: () => help.shortcutsDialog() },
  samples: { label: 'cmd.samples', icon: 'sample', run: () => help.samplesDialog() },
  templates: { label: 'cmd.templates', icon: 'template', run: () => help.templatesDialog() },
  checkDoc: { label: 'cmd.checkDoc', icon: 'check', when: hasDoc, run: () => ui.runChecker() },
  about: { label: 'cmd.about', icon: 'info', run: () => help.aboutDialog() },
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
  keynoteLive: { label: 'cmd.keynoteLive', icon: 'liveOn', when: hasDoc, run: () => import('./keynoteLive.js').then((m) => m.liveDialog()) },
  dynamicBackground: { label: 'cmd.dynamicBackground', icon: 'dynBg', when: hasDoc, run: () => { import('../render/dynamicBg.js').then((m) => ops.setSlideProp((s) => { s.background = m.defaultDynamicFill(); }, t('cmd.dynamicBackground'))); ui.showInspector('slide'); } },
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
  deleteSlideComments: { label: 'cmd.deleteSlideComments', icon: 'commentDelete', when: () => hasDoc() && !!store.slide?.comments?.length, run: () => collab.deleteAllOnSlide() },
  deleteAllComments: { label: 'cmd.deleteAllComments', icon: 'commentDelete', when: () => hasDoc() && store.doc.slides.some((s) => s.comments?.length), run: () => collab.deleteAllInDoc() },
  showMarkers: { label: 'cmd.showMarkers', icon: 'eye', checked: () => collab.markersShown(), run: () => collab.setMarkers(!collab.markersShown()) },
  syncNow: { label: 'cmd.syncNow', icon: 'refresh', when: () => hasDoc() && !!store.dbRef, run: async () => { const r = await collab.pull({ interactive: true }); if (r === 'none') toast(t('co.upToDate')); } },
  autoSync: { label: 'cmd.autoSync', icon: 'users', checked: () => collab.opts().autoSync, run: () => settings.patch('collab', { autoSync: !collab.opts().autoSync }) },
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
  designer: { label: 'cmd.designer', icon: 'proofDesigner', when: hasDoc, run: () => import('../proof/reviewPane.js').then((m) => m.showReviewPane('designer')) },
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
  startSettings: { label: 'sp.startSettings', icon: 'startSettings', run: () => openSettings('start') },
  resetStartLayout: { label: 'sp.resetLayout', icon: 'resetLayout', run: async () => { await ui.showHome(true); (await import('./startPage.js')).resetStartLayout(); } },
  bgAnother: { label: 'bg.random', icon: 'shuffle', run: async () => { const m = await import('./startPage.js'); const s = await import('../core/startSettings.js'); m.setBg({ startBgKind: s.otherScene(settings.get('startBgKind')) }); } },
  // ── end start ──
  // ── package cliplib ──
  imageLibrary: { label: 'cmd.imageLibrary', icon: 'imgLib', run: () => import('../imglib/dock.js').then((m) => m.focusImageLibrary()) },
  // ── end cliplib ──
  // ── package dnd ──
  insertObject: { label: 'cmd.insertObject', icon: 'attachFile', when: hasDoc, run: () => import('../dnd/dnd.js').then((m) => m.insertObjectDialog()) },
  // ── end dnd ──
};

export function run(id, ...args) {
  const c = COMMANDS[id];
  if (!c) { console.warn('unknown command', id); return; }
  if (c.when && !c.when()) return;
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
    action: () => run(id), ...extra,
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
  const combo = [...parts, k].join('+');
  for (const [id, c] of Object.entries(COMMANDS)) {
    if (!c.key) continue;
    if (c.key.toUpperCase() === combo.toUpperCase()) return id;
  }
  return null;
}
