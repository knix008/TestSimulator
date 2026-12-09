// Every command of the main window: its icon, name, shortcut, when it can run and what it does.
// The menu bar, the toolbar, context menus and keyboard shortcuts all run commands from here.
import { activeTab, app, hasSelection, popups, selNodes, state, t } from './core.js';
import * as ops from './editor/ops.js';
import * as files from './files.js';
import { TOOLS } from './editor/canvas.js';
import { CANVAS_ZOOM, zoomStep } from './domain/settings.js';
import { getLanguage } from './i18n.js';
import { randomThemeId } from './themes.js';
import { isMac, keyLabel } from './ui/dom.js';
import { splitRef } from './design/resolve.js';

const hasDoc = () => Boolean(activeTab()) && !state.showStart;
const sel = () => hasDoc() && hasSelection();
const multi = () => hasDoc() && state.selection.length > 1;
const stored = () => hasDoc() && state.selection.some((ref) => !splitRef(ref).inInstance);
const toggle = (key) => app.updateSettings({ [key]: !state.settings[key] });
const zoomPercent = () => state.view?.zoomPercent?.() ?? 100;
const textSel = () => hasDoc() && ops.hasText();
const instanceSel = () => hasDoc() && selNodes().some((n) => n.type === 'INSTANCE');
const componentsSel = () => hasDoc() && selNodes().filter((n) => n.type === 'COMPONENT' && !splitRef(n._ref).inInstance).length > 1;
const autoLayoutSel = () => hasDoc() && selNodes().some((n) => n.layoutMode && n.layoutMode !== 'none');
const allText = (fn) => { const list = selNodes().filter((n) => n.type === 'TEXT'); return list.length > 0 && list.every(fn); };
const pages = () => activeTab()?.doc.pages ?? [];
function pageStep(step) {
  const list = pages();
  const i = list.findIndex((p) => p.id === activeTab()?.view.pageId);
  if (list.length > 1) ops.switchPage(list[(i + step + list.length) % list.length].id);
}

export const commands = {
  // ───────── file
  new: { icon: 'fileNew', label: 'action.new', key: 'Ctrl+N', run: () => files.newDesignAsk() },
  newFromTemplate: { icon: 'templateNew', label: 'action.newFromTemplate', run: (context) => app.templateMenu(context?.anchor) },
  open: { icon: 'folderOpen', label: 'action.open', key: 'Ctrl+O', run: () => files.openWithDialog() },
  importDesign: { icon: 'importDesign', label: 'action.importDesign', run: () => files.importDesignDialog() },
  importSvg: { icon: 'svgFile', label: 'action.importSvg', enabled: hasDoc, run: () => files.importSvgFile() },
  importImages: { icon: 'imageTool', label: 'action.importImages', key: 'Ctrl+Shift+K', enabled: hasDoc, run: () => files.importImages() },
  startPage: { icon: 'home', label: 'action.startPage', key: 'Ctrl+Alt+H', checked: () => state.showStart || !activeTab(), run: () => app.showStartPage(!state.showStart || !activeTab()) },
  recent: { icon: 'recent', label: 'action.recent', run: () => popups.open('recent', {}) },
  recentFolders: { icon: 'recentFolder', label: 'action.recentFolders', run: (context) => app.recentFoldersMenu(context?.anchor) },
  clearRecent: { icon: 'clearHistory', label: 'action.clearRecent', enabled: () => state.recent.length > 0 || state.recentDirs.length > 0, run: () => app.clearRecentAll() },
  save: { icon: 'save', label: 'action.save', key: 'Ctrl+S', enabled: () => Boolean(activeTab()), run: () => files.saveDoc() },
  saveAs: { icon: 'saveAs', label: 'action.saveAs', key: 'Ctrl+Shift+S', enabled: () => Boolean(activeTab()), run: () => files.saveDoc(activeTab(), { saveAs: true }) },
  saveAll: { icon: 'saveAll', label: 'action.saveAll', key: 'Ctrl+Alt+S', enabled: () => state.docs.some((doc) => doc.dirty), run: () => files.saveAll() },
  saveTemplate: { icon: 'template', label: 'action.saveTemplate', enabled: () => Boolean(activeTab()), run: () => files.saveTemplate() },
  saveVersion: { icon: 'history', label: 'action.saveVersion', enabled: hasDoc, run: () => app.saveVersionAsk() },
  exportImage: { icon: 'exportImage', label: 'action.exportImage', key: 'Ctrl+Shift+E', enabled: hasDoc, run: () => files.exportImage() },
  exportSvg: { icon: 'svgFile', label: 'action.exportSvg', enabled: hasDoc, run: () => files.exportSvg() },
  exportPdf: { icon: 'pdfFile', label: 'action.exportPdf', enabled: hasDoc, run: () => files.exportPdf() },
  exportLayers: { icon: 'exportAll', label: 'action.exportLayers', enabled: hasDoc, run: () => files.exportLayers() },
  exportAllFrames: { icon: 'exportFrames', label: 'action.exportAllFrames', enabled: hasDoc, run: () => files.exportAllFrames() },
  exportTokens: { icon: 'variableBind', label: 'action.exportTokens', enabled: hasDoc, run: () => files.exportTokensFile() },
  exportCss: { icon: 'codeCss', label: 'action.exportCss', enabled: sel, run: () => files.exportCode('css') },
  exportHtml: { icon: 'htmlFile', label: 'action.exportHtml', enabled: sel, run: () => files.exportCode('html') },
  exportMenu: { icon: 'chevronDown', label: 'action.exportMenu', enabled: hasDoc, run: (context) => app.showSubmenu('exportTo', context?.anchor ?? app.anchorFor('exportMenu')) },
  libraries: { icon: 'library', label: 'action.libraries', enabled: hasDoc, run: () => files.openLibraries() },
  print: { icon: 'print', label: 'action.print', key: 'Ctrl+P', enabled: hasDoc, run: () => files.openPrint() },
  closeTab: { icon: 'closeTab', label: 'action.closeTab', key: 'Ctrl+W', enabled: () => Boolean(activeTab()), run: () => app.closeDoc(activeTab()) },
  closeAll: { icon: 'closeAll', label: 'action.closeAll', enabled: () => state.docs.length > 0, run: () => app.closeAll() },
  exit: { icon: 'exit', label: 'action.exit', key: isMac ? 'Ctrl+Q' : 'Alt+F4', run: () => app.requestExit() },

  // ───────── edit
  undo: { icon: 'undo', label: 'action.undo', key: 'Ctrl+Z', enabled: () => hasDoc() && Boolean(activeTab()?.history.canUndo), run: () => app.undo() },
  redo: { icon: 'redo', label: 'action.redo', key: 'Ctrl+Shift+Z', enabled: () => hasDoc() && Boolean(activeTab()?.history.canRedo), run: () => app.redo() },
  cut: { icon: 'cut', label: 'action.cut', key: 'Ctrl+X', enabled: stored, run: () => ops.copySelection({ cut: true }) },
  copy: { icon: 'copy', label: 'action.copy', key: 'Ctrl+C', enabled: stored, run: () => ops.copySelection() },
  paste: { icon: 'paste', label: 'action.paste', key: 'Ctrl+V', enabled: hasDoc, run: (context) => ops.paste({ at: context?.point ?? null }) },
  pasteHere: { icon: 'pasteHere', label: 'action.pasteHere', enabled: hasDoc, run: (context) => ops.paste({ at: context?.point ?? ops.viewCenter() }) },
  duplicate: { icon: 'duplicate', label: 'action.duplicate', key: 'Ctrl+D', enabled: stored, run: () => ops.duplicateSelection() },
  delete: { icon: 'trash', label: 'action.delete', key: 'Delete', enabled: sel, run: () => ops.deleteSelection() },
  selectAll: { icon: 'selectAll', label: 'action.selectAll', key: 'Ctrl+A', enabled: hasDoc, run: () => ops.selectAll() },
  selectNone: { icon: 'deselect', label: 'action.selectNone', key: 'Esc', enabled: sel, run: () => ops.select([]) },
  selectChildren: { icon: 'selectChildren', label: 'action.selectChildren', key: 'Enter', enabled: () => sel() && selNodes().some((n) => n.children?.length), run: () => ops.selectChildren() },
  selectParent: { icon: 'selectParent', label: 'action.selectParent', key: 'Shift+Enter', enabled: () => sel() && selNodes().some((n) => n._parent), run: () => ops.selectParent() },
  selectMatching: { icon: 'selectMatching', label: 'action.selectMatching', key: 'Ctrl+Alt+A', enabled: () => state.selection.length === 1, run: () => ops.selectMatching() },
  rename: { icon: 'edit', label: 'action.rename', key: 'Ctrl+R', enabled: () => hasDoc() && state.selection.length === 1, run: () => ops.renameSelection() },
  find: { icon: 'search', label: 'action.find', key: 'Ctrl+F', enabled: hasDoc, run: () => popups.open('find', { query: '' }) },
  copyAsSvg: { icon: 'svgFile', label: 'action.copyAsSvg', enabled: sel, run: () => app.copyAs('svg') },
  copyAsCss: { icon: 'codeCss', label: 'action.copyAsCss', enabled: sel, run: () => app.copyAs('css') },
  copyAsPng: { icon: 'exportImage', label: 'action.copyAsPng', key: 'Ctrl+Shift+C', enabled: sel, run: () => app.copyAs('png') },
  copyProperties: { icon: 'copyStyle', label: 'action.copyProperties', key: 'Ctrl+Alt+C', enabled: () => state.selection.length === 1, run: () => app.copyProperties() },
  pasteProperties: { icon: 'pasteStyle', label: 'action.pasteProperties', key: 'Ctrl+Alt+V', enabled: () => sel() && Boolean(state.copiedProperties), run: () => app.pasteProperties() },

  // ───────── view
  zoomIn: { icon: 'zoomIn', label: 'action.zoomIn', key: 'Ctrl+=', enabled: () => hasDoc() && zoomPercent() < CANVAS_ZOOM.max, run: () => app.setCanvasZoom(zoomStep(zoomPercent(), 1)) },
  zoomOut: { icon: 'zoomOut', label: 'action.zoomOut', key: 'Ctrl+-', enabled: () => hasDoc() && zoomPercent() > CANVAS_ZOOM.min, run: () => app.setCanvasZoom(zoomStep(zoomPercent(), -1)) },
  zoomReset: { icon: 'zoomReset', label: 'action.zoomReset', key: 'Shift+0', enabled: hasDoc, run: () => app.setCanvasZoom(100) },
  zoomFit: { icon: 'zoomFit', label: 'action.zoomFit', key: 'Shift+1', enabled: hasDoc, run: () => state.view?.fitPage() },
  zoomSelection: { icon: 'zoomSelection', label: 'action.zoomSelection', key: 'Shift+2', enabled: sel, run: () => state.view?.zoomSelection() },
  rulers: { icon: 'rulers', label: 'action.rulers', key: 'Shift+R', checked: () => state.settings.showRulers, run: () => toggle('showRulers') },
  grid: { icon: 'dotGrid', label: 'action.grid', key: 'Shift+G', checked: () => state.settings.showGrid, run: () => toggle('showGrid') },
  scaleBar: { icon: 'scaleBar', label: 'action.scaleBar', key: 'Shift+B', checked: () => state.settings.showScaleBar, run: () => toggle('showScaleBar') },
  snapGrid: { icon: 'snapGrid', label: 'action.snapGrid', checked: () => state.settings.snapToGrid, run: () => toggle('snapToGrid') },
  layoutGrids: { icon: 'layoutGrid', label: 'action.layoutGrids', key: 'Ctrl+Shift+4', checked: () => state.settings.showLayoutGrids, run: () => toggle('showLayoutGrids') },
  pixelGrid: { icon: 'pixelGrid', label: 'action.pixelGrid', key: "Ctrl+'", checked: () => state.settings.pixelGrid, run: () => toggle('pixelGrid') },
  snapPixel: { icon: 'snap', label: 'action.snapPixel', checked: () => state.settings.snapToPixel, run: () => toggle('snapToPixel') },
  snapObjects: { icon: 'snapObjects', label: 'action.snapObjects', checked: () => state.settings.snapToObjects, run: () => toggle('snapToObjects') },
  outlineMode: { icon: 'outlineMode', label: 'action.outlineMode', key: 'Ctrl+Shift+3', checked: () => state.settings.outlineMode, run: () => toggle('outlineMode') },
  frameLabels: { icon: 'frameLabel', label: 'action.frameLabels', checked: () => state.settings.showFrameLabels, run: () => toggle('showFrameLabels') },
  showComments: { icon: 'comment', label: 'action.showComments', key: 'Shift+C', checked: () => state.settings.showComments, run: () => toggle('showComments') },
  showAllLinks: { icon: 'link', label: 'action.showAllLinks', checked: () => state.settings.showAllLinks, run: () => toggle('showAllLinks') },
  leftPanel: { icon: 'panelLeft', label: 'action.leftPanel', key: 'Ctrl+\\', checked: () => state.settings.showLeftPanel, run: () => toggle('showLeftPanel') },
  rightPanel: { icon: 'panelRight', label: 'action.rightPanel', key: 'Ctrl+Shift+\\', checked: () => state.settings.showRightPanel, run: () => toggle('showRightPanel') },
  bottomPanel: { icon: 'panelBottom', label: 'action.bottomPanel', key: 'Ctrl+J', checked: () => state.settings.showBottomPanel, run: () => toggle('showBottomPanel') },
  statusBar: { icon: 'statusBar', label: 'action.statusBar', checked: () => state.settings.showStatusBar, run: () => toggle('showStatusBar') },
  insertTab: { icon: 'insertPanel', label: 'action.insertTab', key: 'Alt+1', checked: () => state.settings.leftTab !== 'layers', run: () => app.showLeftTab('insert') },
  layersTab: { icon: 'layersPanel', label: 'action.layersTab', key: 'Alt+2', checked: () => state.settings.leftTab === 'layers', run: () => app.showLeftTab('layers') },
  designTab: { icon: 'designPanel', label: 'action.designTab', key: 'Alt+8', checked: () => state.settings.rightTab === 'design', run: () => app.showRightTab('design') },
  prototypeTab: { icon: 'prototypePanel', label: 'action.prototypeTab', key: 'Alt+9', checked: () => state.settings.rightTab === 'prototype', run: () => app.showRightTab('prototype') },
  inspectTab: { icon: 'inspectPanel', label: 'action.inspectTab', key: 'Alt+0', checked: () => state.settings.rightTab === 'inspect', run: () => app.showRightTab('inspect') },
  commentsTab: { icon: 'commentsPanel', label: 'action.commentsTab', checked: () => state.settings.rightTab === 'comments', run: () => app.showRightTab('comments') },
  variablesTab: { icon: 'variables', label: 'action.variablesTab', checked: () => state.settings.rightTab === 'variables', run: () => app.showRightTab('variables') },
  addScreen: { icon: 'screenAdd', label: 'action.addScreen', enabled: hasDoc, run: () => ops.addScreen() },
  duplicateScreen: { icon: 'screenDuplicate', label: 'action.duplicateScreen', enabled: hasDoc, run: () => ops.duplicateScreen() },
  historyTab: { icon: 'versionHistory', label: 'action.historyTab', checked: () => state.settings.rightTab === 'history', run: () => app.showRightTab('history') },
  prevPage: { icon: 'pagePrev', label: 'action.prevPage', key: 'PageUp', enabled: () => hasDoc() && pages().length > 1, run: () => pageStep(-1) },
  nextPage: { icon: 'pageNext', label: 'action.nextPage', key: 'PageDown', enabled: () => hasDoc() && pages().length > 1, run: () => pageStep(1) },
  addPage: { icon: 'pageAdd', label: 'action.addPage', enabled: hasDoc, run: () => ops.addPage() },
  theme: { icon: 'palette', label: 'action.themeRandom', run: () => app.updateSettings({ theme: randomThemeId(state.settings.theme) }) },
  themeMenu: { icon: 'chevronDown', label: 'action.themeChoose', run: (context) => app.openThemePicker(context?.anchor) },
  language: { icon: 'globe', label: 'action.language', key: 'Ctrl+Alt+Shift+L', run: () => app.updateSettings({ language: getLanguage() === 'ko' ? 'en' : 'ko' }) },
  shuffleBackground: { icon: 'dice', label: 'action.shuffleBackground', key: 'Ctrl+Shift+B', run: () => app.shuffleBackground() },
  backgroundImage: { icon: 'imageBg', label: 'action.backgroundImage', run: () => app.chooseBackground() },
  clearBackground: { icon: 'imageClear', label: 'action.clearBackground', enabled: () => Boolean(state.settings.backgroundImage) || state.settings.backgroundKind !== 'none', run: () => app.removeBackground() },

  // ───────── object
  group: { icon: 'groupLayer', label: 'action.group', key: 'Ctrl+G', enabled: stored, run: () => ops.groupSelection() },
  ungroup: { icon: 'ungroup', label: 'action.ungroup', key: 'Ctrl+Shift+G', enabled: () => stored() && selNodes().some((n) => n.children?.length), run: () => ops.ungroupSelection() },
  frameSelection: { icon: 'frameTool', label: 'action.frameSelection', key: 'Ctrl+Alt+G', enabled: stored, run: () => ops.frameSelection() },
  autoLayout: { icon: 'autoLayoutV', label: 'action.autoLayout', key: 'Shift+A', enabled: stored, run: () => ops.autoLayoutSelection() },
  removeAutoLayout: { icon: 'autoLayoutOff', label: 'action.removeAutoLayout', key: 'Alt+Shift+A', enabled: autoLayoutSel, run: () => ops.removeAutoLayout() },
  createComponent: { icon: 'componentLayer', label: 'action.createComponent', key: 'Ctrl+Alt+K', enabled: stored, run: () => ops.createComponentFromSelection() },
  combineVariants: { icon: 'componentSetLayer', label: 'action.combineVariants', enabled: componentsSel, run: () => ops.combineVariants() },
  detachInstance: { icon: 'componentDetach', label: 'action.detachInstance', key: 'Ctrl+Alt+B', enabled: instanceSel, run: () => ops.detachSelection() },
  resetInstance: { icon: 'componentReset', label: 'action.resetInstance', enabled: () => hasDoc() && selNodes().some((n) => n.type === 'INSTANCE' || splitRef(n._ref).inInstance), run: () => ops.resetSelection() },
  gotoMain: { icon: 'componentGoto', label: 'action.gotoMain', enabled: instanceSel, run: () => ops.gotoMain() },
  mask: { icon: 'maskLayer', label: 'action.mask', key: 'Ctrl+Alt+M', enabled: stored, run: () => ops.maskSelection() },
  'boolean:union': { icon: 'booleanUnion', label: 'boolean.union', enabled: stored, run: () => ops.booleanSelection('union') },
  'boolean:subtract': { icon: 'booleanSubtract', label: 'boolean.subtract', enabled: stored, run: () => ops.booleanSelection('subtract') },
  'boolean:intersect': { icon: 'booleanIntersect', label: 'boolean.intersect', enabled: stored, run: () => ops.booleanSelection('intersect') },
  'boolean:exclude': { icon: 'booleanExclude', label: 'boolean.exclude', enabled: stored, run: () => ops.booleanSelection('exclude') },
  booleanMenu: { icon: 'booleanUnion', label: 'action.booleanMenu', enabled: stored, run: (context) => app.showSubmenu('boolean', context?.anchor ?? app.anchorFor('booleanMenu')) },
  flatten: { icon: 'vectorLayer', label: 'action.flatten', key: 'Ctrl+E', enabled: stored, run: () => ops.flattenSelection() },
  outlineStroke: { icon: 'outlineStroke', label: 'action.outlineStroke', key: 'Ctrl+Shift+O', enabled: stored, run: () => ops.outlineSelection() },
  flipH: { icon: 'flipH', label: 'action.flipH', key: 'Shift+H', enabled: stored, run: () => ops.flipSelection('h') },
  flipV: { icon: 'flipV', label: 'action.flipV', key: 'Shift+V', enabled: stored, run: () => ops.flipSelection('v') },
  lock: { icon: 'lock', label: 'action.lock', key: 'Ctrl+Shift+L', enabled: sel, checked: () => sel() && selNodes().every((n) => n.locked), run: () => ops.toggleFlag('locked') },
  hide: { icon: 'eyeOff', label: 'action.hide', key: 'Ctrl+Shift+H', enabled: sel, checked: () => sel() && selNodes().every((n) => n.visible === false), run: () => ops.toggleFlag('visible') },
  bringFront: { icon: 'bringFront', label: 'action.bringFront', key: 'Ctrl+Shift+]', enabled: stored, run: () => ops.reorderSelection('front') },
  bringForward: { icon: 'bringForward', label: 'action.bringForward', key: 'Ctrl+]', enabled: stored, run: () => ops.reorderSelection('forward') },
  sendBackward: { icon: 'sendBackward', label: 'action.sendBackward', key: 'Ctrl+[', enabled: stored, run: () => ops.reorderSelection('backward') },
  sendBack: { icon: 'sendBack', label: 'action.sendBack', key: 'Ctrl+Shift+[', enabled: stored, run: () => ops.reorderSelection('back') },
  alignLeft: { icon: 'alignLeft', label: 'action.alignLeft', key: 'Alt+A', enabled: stored, run: () => ops.alignSelection('left') },
  alignCenter: { icon: 'alignCenter', label: 'action.alignCenter', key: 'Alt+H', enabled: stored, run: () => ops.alignSelection('center') },
  alignRight: { icon: 'alignRight', label: 'action.alignRight', key: 'Alt+D', enabled: stored, run: () => ops.alignSelection('right') },
  alignTop: { icon: 'alignTop', label: 'action.alignTop', key: 'Alt+W', enabled: stored, run: () => ops.alignSelection('top') },
  alignMiddle: { icon: 'alignMiddle', label: 'action.alignMiddle', key: 'Alt+V', enabled: stored, run: () => ops.alignSelection('middle') },
  alignBottom: { icon: 'alignBottom', label: 'action.alignBottom', key: 'Alt+S', enabled: stored, run: () => ops.alignSelection('bottom') },
  distributeH: { icon: 'distributeH', label: 'action.distributeH', key: 'Alt+Shift+H', enabled: () => stored() && state.selection.length > 2, run: () => ops.distributeSelection('h') },
  distributeV: { icon: 'distributeV', label: 'action.distributeV', key: 'Alt+Shift+V', enabled: () => stored() && state.selection.length > 2, run: () => ops.distributeSelection('v') },
  tidyUp: { icon: 'tidyUp', label: 'action.tidyUp', key: 'Ctrl+Alt+Shift+T', enabled: multi, run: () => ops.tidySelection() },
  alignMenu: { icon: 'alignMenu', label: 'action.alignMenu', enabled: stored, run: (context) => app.showSubmenu('align', context?.anchor ?? app.anchorFor('alignMenu')) },

  // ───────── text
  bold: { icon: 'bold', label: 'action.bold', key: 'Ctrl+B', enabled: textSel, checked: () => textSel() && allText((n) => (n.fontWeight ?? 400) >= 600), run: () => { const on = !allText((n) => (n.fontWeight ?? 400) >= 600); ops.textStyle(() => ({ fontWeight: on ? 700 : 400 })); } },
  italic: { icon: 'italic', label: 'action.italic', key: 'Ctrl+I', enabled: textSel, checked: () => textSel() && allText((n) => n.italic), run: () => { const on = !allText((n) => n.italic); ops.textStyle(() => ({ italic: on })); } },
  underline: { icon: 'underline', label: 'action.underline', key: 'Ctrl+U', enabled: textSel, checked: () => textSel() && allText((n) => n.textDecoration === 'underline'), run: () => { const on = !allText((n) => n.textDecoration === 'underline'); ops.textStyle(() => ({ textDecoration: on ? 'underline' : 'none' })); } },
  strikethrough: { icon: 'strikethrough', label: 'action.strikethrough', key: 'Ctrl+Shift+X', enabled: textSel, checked: () => textSel() && allText((n) => n.textDecoration === 'strikethrough'), run: () => { const on = !allText((n) => n.textDecoration === 'strikethrough'); ops.textStyle(() => ({ textDecoration: on ? 'strikethrough' : 'none' })); } },
  textLeft: { icon: 'textAlignLeft', label: 'action.textLeft', key: 'Ctrl+Alt+L', enabled: textSel, checked: () => textSel() && allText((n) => (n.textAlignH ?? 'left') === 'left'), run: () => ops.textStyle(() => ({ textAlignH: 'left' })) },
  textCenter: { icon: 'textAlignCenter', label: 'action.textCenter', key: 'Ctrl+Alt+T', enabled: textSel, checked: () => textSel() && allText((n) => n.textAlignH === 'center'), run: () => ops.textStyle(() => ({ textAlignH: 'center' })) },
  textRight: { icon: 'textAlignRight', label: 'action.textRight', key: 'Ctrl+Alt+R', enabled: textSel, checked: () => textSel() && allText((n) => n.textAlignH === 'right'), run: () => ops.textStyle(() => ({ textAlignH: 'right' })) },
  textJustify: { icon: 'textAlignJustify', label: 'action.textJustify', key: 'Ctrl+Alt+J', enabled: textSel, checked: () => textSel() && allText((n) => n.textAlignH === 'justified'), run: () => ops.textStyle(() => ({ textAlignH: 'justified' })) },
  fontUp: { icon: 'fontUp', label: 'action.fontUp', key: 'Ctrl+Shift+>', enabled: textSel, run: () => ops.textStyle((n) => ({ fontSize: Math.min(999, Math.round((n.fontSize ?? 16) + 1)) })) },
  fontDown: { icon: 'fontDown', label: 'action.fontDown', key: 'Ctrl+Shift+<', enabled: textSel, run: () => ops.textStyle((n) => ({ fontSize: Math.max(1, Math.round((n.fontSize ?? 16) - 1)) })) },
  bulletList: { icon: 'listBullet', label: 'action.bulletList', key: 'Ctrl+Shift+8', enabled: textSel, checked: () => textSel() && allText((n) => n.listStyle === 'bullet'), run: () => { const on = !allText((n) => n.listStyle === 'bullet'); ops.textStyle(() => ({ listStyle: on ? 'bullet' : 'none' })); } },
  numberList: { icon: 'listNumber', label: 'action.numberList', key: 'Ctrl+Shift+7', enabled: textSel, checked: () => textSel() && allText((n) => n.listStyle === 'number'), run: () => { const on = !allText((n) => n.listStyle === 'number'); ops.textStyle(() => ({ listStyle: on ? 'number' : 'none' })); } },
  upperCase: { icon: 'textCase', label: 'action.upperCase', enabled: textSel, checked: () => textSel() && allText((n) => n.textCase === 'upper'), run: () => { const on = !allText((n) => n.textCase === 'upper'); ops.textStyle(() => ({ textCase: on ? 'upper' : 'original' })); } },

  // ───────── prototype
  play: { icon: 'play', label: 'action.play', key: 'Ctrl+Alt+Enter', enabled: hasDoc, run: () => app.playPrototype() },
  addFlow: { icon: 'flow', label: 'action.addFlow', enabled: () => hasDoc() && selNodes().some((n) => !n._parent || n._parent.type === 'SECTION'), run: () => app.addFlowFromSelection() },
  addInteraction: { icon: 'interaction', label: 'action.addInteraction', enabled: () => hasDoc() && state.selection.length === 1, run: () => app.addInteractionToSelection() },
  addComment: { icon: 'commentTool', label: 'action.addComment', enabled: hasDoc, run: () => app.setTool('comment') },

  // ───────── help
  tutorial: { icon: 'tutorial', label: 'action.tutorial', key: 'F11', run: () => app.startTutorial() },
  userGuide: { icon: 'userGuide', label: 'action.userGuide', run: () => app.openDocWindow('guide') },
  tutorialDoc: { icon: 'tutorialDoc', label: 'action.tutorialDoc', run: () => app.openDocWindow('tutorial') },
  tutorialVideo: { icon: 'tutorialVideo', label: 'action.tutorialVideo', run: () => app.openDocWindow('video') },
  shortcuts: { icon: 'keyboard', label: 'action.shortcuts', key: 'Ctrl+Shift+?', run: () => popups.open('settings', { tab: 'shortcuts' }) },
  settings: { icon: 'gear', label: 'action.settings', key: 'Ctrl+,', run: () => popups.open('settings', { tab: 'general' }) },
  about: { icon: 'info', label: 'action.about', key: 'F1', run: () => popups.open('about') },
  welcome: { icon: 'bulb', label: 'action.welcome', run: () => app.openWelcome() },
};

// ───────── tools (one command each; the toolbar groups show the last one used)

for (const [id, tool] of Object.entries(TOOLS)) {
  commands[`tool:${id}`] = {
    icon: tool.icon, label: `tool.${id}`, key: tool.key ? (tool.key === tool.key.toUpperCase() && /[a-z]/i.test(tool.key) ? `Shift+${tool.key}` : tool.key.toUpperCase()) : '',
    enabled: () => hasDoc(), checked: () => hasDoc() && state.tool === id, run: () => app.setTool(id),
  };
}

/** Toolbar tool groups: the button shows the group's current tool, its arrow lists the others. */
export const TOOL_GROUPS = {
  move: ['move', 'scale', 'hand', 'eyedropper', 'measure', 'eraser'],
  frame: ['frame', 'screen', 'section', 'slice', 'hotspot'],
  shape: ['rect', 'line', 'arrow', 'ellipse', 'polygon', 'star', 'bubble', 'image'],
  pen: ['pen', 'pencil', 'brush', 'highlighter'],
  note: ['text', 'sticky', 'table', 'annotation'],
};
for (const [group, ids] of Object.entries(TOOL_GROUPS)) {
  commands[`toolGroup:${group}`] = { icon: 'chevronDown', label: `toolGroup.${group}`, enabled: hasDoc, run: (context) => app.showMenu(menuItems(ids.map((id) => `tool:${id}`)), context?.anchor ?? app.anchorFor(`toolGroup:${group}`), 'context', { header: { icon: TOOLS[ids[0]].icon, title: t(`toolGroup.${group}`) } }) };
}

// ───────── menus

export const SUBMENUS = {
  newFrom: { icon: 'templateNew', items: ['new', 'newFromTemplate'] },
  importFrom: { icon: 'importFile', items: ['importDesign', 'importSvg', 'importImages'] },
  exportTo: { icon: 'exportFile', items: ['exportImage', 'exportSvg', 'exportPdf', '-', 'exportLayers', 'exportAllFrames', '-', 'exportCss', 'exportHtml', 'exportTokens'] },
  copyAs: { icon: 'copy', items: ['copyAsPng', 'copyAsSvg', 'copyAsCss', '-', 'copyProperties', 'pasteProperties'] },
  select: { icon: 'selectAll', items: ['selectAll', 'selectNone', 'selectChildren', 'selectParent', 'selectMatching'] },
  zoom: { icon: 'zoomMenu', items: ['zoomIn', 'zoomOut', 'zoomReset', '-', 'zoomFit', 'zoomSelection'] },
  show: { icon: 'eye', items: ['grid', 'rulers', 'scaleBar', 'layoutGrids', 'pixelGrid', 'outlineMode', 'frameLabels', 'showComments', 'showAllLinks', '-', 'snapGrid', 'snapPixel', 'snapObjects'] },
  panels: { icon: 'panelLeft', items: ['leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', '-', 'insertTab', 'layersTab', '-', 'designTab', 'prototypeTab', 'inspectTab', 'variablesTab', 'commentsTab', 'historyTab'] },
  pages: { icon: 'pagesPanel', items: ['prevPage', 'nextPage', 'addPage', '-', 'addScreen', 'duplicateScreen'] },
  appearance: { icon: 'sparkles', items: ['theme', 'themeMenu', 'language', '-', 'shuffleBackground', 'backgroundImage', 'clearBackground'] },
  boolean: { icon: 'booleanUnion', items: ['boolean:union', 'boolean:subtract', 'boolean:intersect', 'boolean:exclude', '-', 'flatten', 'outlineStroke'] },
  component: { icon: 'componentLayer', items: ['createComponent', 'combineVariants', '-', 'gotoMain', 'resetInstance', 'detachInstance'] },
  order: { icon: 'bringFront', items: ['bringFront', 'bringForward', 'sendBackward', 'sendBack'] },
  align: { icon: 'alignCenter', items: ['alignLeft', 'alignCenter', 'alignRight', '-', 'alignTop', 'alignMiddle', 'alignBottom', '-', 'distributeH', 'distributeV', 'tidyUp'] },
  flip: { icon: 'flipH', items: ['flipH', 'flipV'] },
  textStyle: { icon: 'textTool', items: ['bold', 'italic', 'underline', 'strikethrough', 'upperCase'] },
  textAlign: { icon: 'textAlignLeft', items: ['textLeft', 'textCenter', 'textRight', 'textJustify'] },
  textList: { icon: 'listBullet', items: ['bulletList', 'numberList'] },
  tools: { icon: 'moveTool', items: Object.keys(TOOLS).map((id) => `tool:${id}`) },
};

const sub = (key) => ({ sub: key });

export const MENUS = {
  file: ['new', 'newFromTemplate', 'open', 'startPage', 'recent', 'recentFolders', 'clearRecent', '-', 'save', 'saveAs', 'saveAll', 'saveTemplate', 'saveVersion', '-', sub('importFrom'), sub('exportTo'), 'libraries', '-', 'print', '-', 'closeTab', 'closeAll', '-', 'exit'],
  edit: ['undo', 'redo', '-', 'cut', 'copy', 'paste', 'pasteHere', 'duplicate', 'delete', '-', sub('copyAs'), sub('select'), '-', 'rename', 'find'],
  view: [sub('zoom'), sub('show'), sub('panels'), sub('pages'), '-', sub('appearance')],
  object: ['group', 'ungroup', 'frameSelection', '-', 'autoLayout', 'removeAutoLayout', '-', sub('component'), 'mask', sub('boolean'), '-', sub('flip'), 'lock', 'hide', '-', sub('order'), sub('align')],
  text: [sub('textStyle'), sub('textAlign'), sub('textList'), '-', 'fontUp', 'fontDown'],
  prototype: ['play', '-', 'prototypeTab', 'addInteraction', 'addFlow', 'showAllLinks', '-', 'addComment', 'commentsTab'],
  help: ['tutorial', 'tutorialDoc', 'tutorialVideo', 'userGuide', 'shortcuts', '-', 'welcome', 'settings', 'about'],
};
export const MENU_ICONS = { file: 'file', edit: 'edit', view: 'eye', object: 'frameLayer', text: 'textTool', prototype: 'prototypePanel', help: 'question' };

/** The toolbar: groups separated by a line; split buttons and the zoom stepper are drawn by app.js. */
export const TOOLBAR = [
  ['new', 'open', 'save', 'exportSplit', 'print'],
  ['undo', 'redo'],
  ['group:move', 'group:frame', 'group:shape', 'group:pen', 'group:note', 'tool:comment'],
  ['booleanSplit', 'createComponent', 'mask', 'autoLayout'],
  ['alignMenu', 'zoom', 'zoomFit'],
  ['grid', 'rulers', 'scaleBar'],
  ['play'],
];
export const TITLE_PANEL_TOGGLES = ['leftPanel', 'bottomPanel', 'rightPanel'];
export const TOOLBAR_RIGHT = ['tutorial', 'themeSplit', 'language', 'settings', 'about'];

// ───────── running

export function commandEnabled(id) {
  const command = commands[id];
  return Boolean(command) && (command.enabled ? Boolean(command.enabled()) : true);
}

export function commandTip(id) {
  const command = commands[id];
  if (!command) return id;
  const label = t(command.label);
  const tip = t(`tip.${id}`, null, '');
  return `${label}${command.key ? ` (${keyLabel(command.key)})` : ''}${tip && tip !== `tip.${id}` ? ` — ${tip}` : ''}`;
}

export async function run(id, context) {
  const command = commands[id];
  if (!command || !commandEnabled(id)) return undefined;
  try {
    return await command.run(context);
  } catch (error) {
    return app.showError?.('error.command', error, t(command.label));
  }
}

/** Menu rows of command ids ('-' a line, { sub } a submenu). */
export function menuItems(ids) {
  return ids.map((id) => (id === '-' ? { separator: true } : typeof id === 'object' ? {
    id: `submenu:${id.sub}`, label: t(`submenu.${id.sub}`), icon: SUBMENUS[id.sub].icon, submenu: true,
    disabled: !SUBMENUS[id.sub].items.some((item) => item !== '-' && commandEnabled(item)),
  } : {
    id, label: t(commands[id].label), icon: commands[id].icon, shortcut: commands[id].key ? keyLabel(commands[id].key) : '', disabled: !commandEnabled(id), checked: commands[id].checked?.(),
  }));
}

// ───────── keyboard

/** Shortcuts with Ctrl (⌘): [key, shift, alt, command]. */
export const SHORTCUTS = [
  ['n', false, false, 'new'], ['o', false, false, 'open'], ['s', false, false, 'save'], ['s', true, false, 'saveAs'], ['s', false, true, 'saveAll'], ['w', false, false, 'closeTab'], ['p', false, false, 'print'],
  ['z', false, false, 'undo'], ['y', false, false, 'redo'], ['z', true, false, 'redo'], ['x', false, false, 'cut'], ['c', false, false, 'copy'], ['v', false, false, 'paste'], ['d', false, false, 'duplicate'],
  ['a', false, false, 'selectAll'], ['a', false, true, 'selectMatching'], ['f', false, false, 'find'], ['r', false, false, 'rename'], ['e', true, false, 'exportImage'],
  ['c', true, false, 'copyAsPng'], ['c', false, true, 'copyProperties'], ['v', false, true, 'pasteProperties'],
  ['=', false, false, 'zoomIn'], ['+', false, false, 'zoomIn'], ['-', false, false, 'zoomOut'], ['0', false, false, 'zoomReset'],
  ['g', false, false, 'group'], ['g', true, false, 'ungroup'], ['g', false, true, 'frameSelection'], ['k', false, true, 'createComponent'], ['b', false, true, 'detachInstance'], ['m', false, true, 'mask'],
  ['e', false, false, 'flatten'], ['o', true, false, 'outlineStroke'], ['l', true, false, 'lock'], ['h', true, false, 'hide'], ['k', true, false, 'importImages'],
  [']', true, false, 'bringFront'], [']', false, false, 'bringForward'], ['[', false, false, 'sendBackward'], ['[', true, false, 'sendBack'], ['}', true, false, 'bringFront'], ['{', true, false, 'sendBack'],
  ['t', true, true, 'tidyUp'], ['t', false, true, 'textCenter'], ['h', false, true, 'startPage'], ['b', false, false, 'bold'], ['i', false, false, 'italic'], ['u', false, false, 'underline'], ['x', true, false, 'strikethrough'],
  ['>', true, false, 'fontUp'], ['.', true, false, 'fontUp'], ['<', true, false, 'fontDown'], [',', true, false, 'fontDown'], ['8', true, false, 'bulletList'], ['7', true, false, 'numberList'],
  ['l', false, true, 'textLeft'], ['r', false, true, 'textRight'], ['j', false, true, 'textJustify'],
  ['enter', false, true, 'play'], ['\\', false, false, 'leftPanel'], ['\\', true, false, 'rightPanel'], ['j', false, false, 'bottomPanel'], ['4', true, false, 'layoutGrids'], ['3', true, false, 'outlineMode'], ["'", false, false, 'pixelGrid'],
  [',', false, false, 'settings'], ['l', true, true, 'language'], ['q', false, false, 'exit'], ['b', true, false, 'shuffleBackground'], ['?', true, false, 'shortcuts'], ['/', true, false, 'shortcuts'],
];

/** Shortcuts without Ctrl: [key, shift, alt, command]. Letters pick tools (canvas TOOLS keys). */
export const PLAIN_SHORTCUTS = [
  ['0', true, false, 'zoomReset'], [')', true, false, 'zoomReset'], ['1', true, false, 'zoomFit'], ['!', true, false, 'zoomFit'], ['2', true, false, 'zoomSelection'], ['@', true, false, 'zoomSelection'],
  ['r', true, false, 'rulers'], ['g', true, false, 'grid'], ['b', true, false, 'scaleBar'], ['a', true, false, 'autoLayout'], ['a', true, true, 'removeAutoLayout'], ['h', true, false, 'flipH'], ['v', true, false, 'flipV'], ['c', true, false, 'showComments'],
  ['a', false, true, 'alignLeft'], ['h', false, true, 'alignCenter'], ['d', false, true, 'alignRight'], ['w', false, true, 'alignTop'], ['v', false, true, 'alignMiddle'], ['s', false, true, 'alignBottom'],
  ['h', true, true, 'distributeH'], ['v', true, true, 'distributeV'], ['1', false, true, 'insertTab'], ['2', false, true, 'layersTab'], ['8', false, true, 'designTab'], ['9', false, true, 'prototypeTab'], ['0', false, true, 'inspectTab'],
  ['pageup', false, false, 'prevPage'], ['pagedown', false, false, 'nextPage'], ['f1', false, false, 'about'], ['f11', false, false, 'tutorial'],
];

/** The tool a plain key picks (v move, f frame, r rectangle …; Shift+S section, Shift+L arrow, Shift+P pencil). */
export function toolForKey(key, shift) {
  for (const [id, tool] of Object.entries(TOOLS)) {
    if (!tool.key) continue;
    const upper = tool.key !== tool.key.toLowerCase();
    if (upper ? shift && key === tool.key.toLowerCase() : !shift && key === tool.key) return id;
  }
  return null;
}

/** Whether a command id exists (tests walk every menu). */
export const hasCommand = (id) => Boolean(commands[id]);
