// MySVGEditor: the main window. Menu bar (as the title bar), toolbar, document tabs, the toolbox,
// the tool bar of the current tool, the canvas with its rulers, side panels (toolbox on top of the
// left one, colour palette on top of the right one)
// (Layers / Objects / Symbols / Explorer · Properties / Align / XML / Swatches / History), the bottom
// panel (Source / Problems / Log), the status bar and the start page. State lives in `state`;
// render*() draw it. Every change to a drawing is one undo step (commit).
import { Canvas } from './editor/canvas.js';
import { TOOLS, toolById, nodeTool, applyStar, gradientTool } from './editor/tools.js';
import { SHAPE_IDS, shapePreview } from './editor/shapes.js';
import { updateConnectors } from './editor/connectors.js';
import { History } from './editor/history.js';
import * as ops from './editor/ops.js';
import { reversePath } from './editor/pathdata.js';
import { booleanOp, knifeOp, simplifyPath, smoothPath, flattenPath } from './editor/boolean.js';
import { parseSvg, serializeSvg, newDocumentText, docSize, setDocSize, layersOf, ensureLayer, addLayer, isLayer, isGraphic, labelOf, setLabel, displayName, isLocked, setLocked, isHidden, setHidden, pathOf, atPath, byId, uniqueId, ensureDefs, setPageColor, pageColor, layerOf, selectableChildren, allGraphics, refId, hrefOf, setHref, SVG_NS, create, effectivelyHidden, effectivelyLocked, NON_RENDERED, prettyXml, UNITS as UNIT_PX } from './editor/svgdoc.js';
import { setStyle, ownStyle, computedStyle, paintOf, setPaintColor, applyGradient, ownGradient, gradientStops, setStops, angleToVector, makePattern, setMarker, setFilter, filterOf, DASHES, styleOf, GRADIENT_PRESETS, usersOf } from './editor/style.js';
import { parseColor, toHex, PALETTE, normalizeHex } from './editor/colors.js';
import { exportSvgText, renderArea, areaSvgText, canvasBlob, canvasToPdf, optimizeText } from './editor/exporter.js';
import { call as core } from './editor/rustcore.js';
import { withProgress } from './ui/progress.js';
import { RASTER_FORMATS, encodeRaster, AVIF_UNAVAILABLE } from './editor/rasterformats.js';
import { compose, translate, scaleAt, rotate as rotateM, skewX as skewXM, skewY as skewYM, rectCenter, fmt, invert, apply } from './editor/geom.js';
import { renderLeft, renderRight, renderBottom, renderSplitSource, tagIcon, stepper, foldButton } from './ui/panels.js';
import { SourceEditor } from './ui/source.js';
import { showThemePicker, closeThemePicker } from './ui/themepicker.js';
import { showMenu, closeMenu, menuOpen, menuKey } from './ui/menu.js';
import { confirmDialog, alertDialog, formDialog, dialogOpen } from './ui/dialog.js';
import { startPageHtml } from './ui/startpage.js';
import { startBoard } from './ui/startboard.js';
import { AnimatedBackground } from './ui/background.js';
import { escapeHtml, keyLabel } from './ui/dom.js';
import { icon } from './icons.js';
import { switchFlag } from './flags.js';
import { t, getLanguage, setLanguage } from './i18n.js';
import { applyFont, applyTheme, resolveTheme, themeName, randomThemeId, customFrom } from './themes.js';
import { loadSettings, storeSettings, ANIMATIONS, TOOL_DEFAULTS } from './domain/settings.js';
import { KINDS, baseName, dirName, kindOf, untitledName, withExt, formatSize, stem, isImageFile, IMAGE_TYPES, extOf } from './domain/doctypes.js';
import { addRecent, removeRecent, loadRecent, storeRecent, loadRecentDirs, storeRecentDirs, loadSession, storeSession } from './domain/recent.js';
import { TEMPLATES, templateById } from './domain/templates.js';
import { sampleById } from './domain/samples.js';
import { libraryItem, libraryMarkup } from './domain/library.js';
import * as native from './platform/native.js';
import { openSettings, openAbout, openShortcuts } from './ui/appdialogs.js';
import { openPrint } from './ui/printwindow.js';
import { tauriApi } from './platform/tauriapi.js';

// The app icon, served next to index.html (assets/).
const appIconUrl = 'assets/icon-256.png';

// buildinfo.js (written by `cargo xtask` next to index.html) carries the version from src-tauri/Cargo.toml.
const VERSION = globalThis.__MYSVGEDITOR_BUILD__?.version ?? '1.0.0';
const root = document.querySelector('#app');
// Windows desktop: the title row's empty parts are a native caption (CSS app-region: drag; WebView2's
// non-client regions, turned on by wry), so Windows itself moves the window, snaps it and maximizes or
// restores it on a double click. A page-driven move (SC_MOVE) swallows the second click of a double click.
const desktop = native.desktop;
const nativeCaption = desktop && /Windows/i.test(globalThis.navigator?.userAgent ?? '');
root.classList.toggle('native-caption', nativeCaption);
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const store = globalThis.localStorage;

const initialSettings = loadSettings(store);
const state = {
  settings: initialSettings,
  docs: [],
  activeId: null,
  showStart: true,
  recent: loadRecent(store),
  recentDirs: loadRecentDirs(store),
  maximized: false,
  minWidth: 0,
  notice: null,
  focusMode: false,
  explorer: { root: initialSettings.explorerRoot, expanded: new Set(), cache: new Map(), places: null, showHidden: initialSettings.showHidden, allFiles: false },
  details: new Map(),
  problems: [],
  log: [],
  clipboard: null, // { markup, box, style }
  styleClipboard: null,
  fonts: [],
  treeOpen: { open: new Set(), closed: new Set() },
  symbolFilter: '',
  symbolClosed: new Set(),
  align: { relative: 'selection', asGroup: false },
  transform: { moveX: 0, moveY: 0, scaleX: 100, scaleY: 100, rotate: 0, skewX: 0, skewY: 0, each: false },
  lockRatio: false,
  scaleContent: false,
  measure: null,
  pointer: null,
};

let nextId = 1;
let canvas = null;
let source = null;
let startCards = null;
let startBackground = null;
let textEditor = null;

const activeDoc = () => state.docs.find((doc) => doc.id === state.activeId) ?? null;
const onDoc = () => !state.showStart && Boolean(activeDoc());
/** The document on the canvas (null on the start page). */
const docShown = () => (state.showStart ? null : activeDoc());
const sel = () => (onDoc() ? activeDoc().selection.filter((el) => el.isConnected) : []);
const hasSel = () => sel().length > 0;
const isDark = () => resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme).dark;
const lang = () => getLanguage();
const fileLabels = () => ({ all: t('filter.all'), svg: t('filter.svg'), image: t('filter.image'), any: t('filter.any') });
const isDirty = (doc) => Boolean(doc) && doc.history.serial !== doc.savedSerial;
const samePath = (a, b) => String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase();
const joinPath = (dir, name) => `${dir}${dir.includes('\\') ? '\\' : '/'}${name}`;
const transformOptions = () => ({ optimize: state.settings.optimizeTransforms, scaleStroke: state.settings.scaleStroke, precision: state.settings.precision });

// Keys for elements in panels (data-obj) — elements need no ids for that.
let objKeys = new WeakMap();
let objByKey = new Map();
let objSerial = 1;
function objKey(el) {
  let k = objKeys.get(el);
  if (!k) { k = objSerial++; objKeys.set(el, k); objByKey.set(k, el); }
  return k;
}
const objFromKey = (k) => { const el = objByKey.get(Number(k)); return el?.isConnected ? el : null; };

// The canvas and the source editor live for the whole run; a rebuilt shell takes them back in.
const canvasHost = Object.assign(document.createElement('div'), { id: 'canvas-host' });
const sourceHost = Object.assign(document.createElement('div'), { id: 'source-host' });
const parking = Object.assign(document.createElement('div'), { hidden: true });
document.body.appendChild(parking);

// ───────────────────────── settings

function updateSettings(patch, { quiet = false } = {}) {
  const before = state.settings;
  state.settings = { ...state.settings, ...patch };
  storeSettings(store, state.settings);
  if ('language' in patch && patch.language !== before.language) {
    setLanguage(state.settings.language);
    renderShell();
    return;
  }
  if ('theme' in patch || 'customTheme' in patch) {
    applyTheme(resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme));
    source?.setDark(isDark());
    if (!quiet && 'theme' in patch) notify('info', t('notice.theme', { name: themeName(state.settings.theme, lang()) }));
  }
  if (['fontFamily', 'fontSize', 'fontWeight', 'fontStyle'].some((key) => key in patch)) applyFont(state.settings);
  if ('alwaysOnTop' in patch) native.setAlwaysOnTop(state.settings.alwaysOnTop).catch(showError);
  if ('hardwareAcceleration' in patch && patch.hardwareAcceleration !== before.hardwareAcceleration && desktop) {
    native.setLaunchOptions({ hardwareAcceleration: Boolean(state.settings.hardwareAcceleration) }).then(() => notify('info', 'restartToApply')).catch(showError);
  }
  if ('showHidden' in patch) { state.explorer.showHidden = state.settings.showHidden; state.explorer.cache.clear(); }
  if ('tool' in patch && canvas) canvas.setTool(toolById(state.settings.tool));
  renderAll();
  canvas?.layout();
}

function setToolOption(tool, key, value) {
  const options = { ...state.settings.toolOptions, [tool]: { ...state.settings.toolOptions[tool], [key]: value } };
  state.settings = { ...state.settings, toolOptions: options };
  storeSettings(store, state.settings);
  renderContextBar();
}

// ───────────────────────── notices and the log

let noticeTimer = 0;
function notify(kind, text) {
  const message = t(`notice.${text}`, null, text);
  state.notice = { kind, text: message, at: Date.now() };
  log(kind, message);
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderStatus(); }, kind === 'error' ? 9000 : 4500);
  renderStatus();
}

function log(kind, text) {
  state.log.push({ kind, text, at: Date.now() });
  if (state.log.length > 500) state.log.shift();
  if (state.settings.bottomOpen && state.settings.bottomTab === 'log') renderBottomPanel();
}

async function showError(error, title = t('error.title')) {
  const message = String(error?.message ?? error ?? '');
  notify('error', message);
  await alertDialog({ title, message, error: true });
}

// ───────────────────────── recording changes (undo)

const docText = (doc) => new XMLSerializer().serializeToString(doc.svg);
const selectionPaths = (doc) => doc.selection.filter((el) => el.isConnected).map((el) => pathOf(el, doc.svg)).filter(Boolean);

/** One finished change to the drawing: an undo step, and everything that shows the drawing is drawn again. */
function commit(label = 'edit', { keepSource = false } = {}) {
  const doc = activeDoc();
  if (!doc) return;
  canvas.refreshSize();
  doc.selection = doc.selection.filter((el) => el.isConnected);
  // Connectors follow the objects they join.
  updateConnectors(doc.svg);
  if (doc.layer && !doc.layer.isConnected) doc.layer = null;
  if (!doc.layer) doc.layer = layersOf(doc.svg).pop() ?? null;
  if (doc.context && !doc.context.isConnected) doc.context = null;
  doc.history.push(label, docText(doc), selectionPaths(doc));
  afterChange(doc, { keepSource });
}

function afterChange(doc, { keepSource = false } = {}) {
  canvas.layout();
  refreshTabState(doc);
  renderToolbarState();
  renderContextBar();
  renderLeftPanel();
  renderRightPanel();
  renderStatus();
  if (!keepSource) syncSource(true);
  scheduleProblems();
  saveSessionSoon();
}

/** Puts a history step's drawing back (undo, redo, the History panel). */
function restore(doc, step) {
  if (!step) return;
  const svg = parseSvg(step.text);
  const layerId = doc.layer?.id;
  canvas.replaceSvg(svg);
  doc.svg = svg;
  doc.layer = (layerId && byId(svg, layerId)) || layersOf(svg).pop() || null;
  doc.context = null;
  doc.selection = (step.selection ?? []).map((p) => atPath(svg, p)).filter(Boolean);
  canvas.tool?.activate?.(canvas);
  afterChange(doc);
}

function undo() {
  const doc = activeDoc();
  if (!doc) return;
  if (textEditor) finishTextEdit(true);
  const step = doc.history.undo();
  if (!step) return;
  restore(doc, step);
  notify('info', t('notice.undone', { what: historyLabel(doc.history.steps[doc.history.index + 1]?.label ?? '') }));
}

function redo() {
  const doc = activeDoc();
  if (!doc) return;
  const step = doc.history.redo();
  if (!step) return;
  restore(doc, step);
  notify('info', t('notice.redone', { what: historyLabel(step.label) }));
}

function historyLabel(label) {
  const [kind, extra] = String(label).split(':');
  if (kind === 'draw') return t('history.draw', { what: t(`tool.${extra}`, null, extra) });
  return t(`history.${kind}`, null, kind);
}

function historyIcon(label) {
  const [kind, extra] = String(label).split(':');
  if (kind === 'draw') return TOOL_ICONS[extra] ?? 'brush';
  return { move: 'moveHandle', scale: 'scaleIcon', rotate: 'rotateCW', skew: 'skewIcon', delete: 'trash', paste: 'paste', duplicate: 'duplicate', group: 'group', ungroup: 'ungroup', style: 'palette', fill: 'fill', stroke: 'stroke', text: 'textTool', editText: 'textTool', editNodes: 'nodeTool', sourceEdit: 'codeFile', layer: 'layers', align: 'alignCenter', distribute: 'distHGap', boolean: 'pathUnion', filter: 'filterIcon' }[kind] ?? 'edit';
}

// ───────────────────────── commands

const canEdit = () => onDoc();
const needSel = () => hasSel();
const needTwo = () => sel().length >= 2;
const singleSel = () => sel().length === 1;
const shapesSelected = () => sel().some((el) => ops.shapeSegments(el));

const TOOL_KEYS = { select: 'S', node: 'N', rect: 'R', ellipse: 'E', star: '*', spiral: 'I', line: 'L', pen: 'B', pencil: 'P', brush: 'C', text: 'T', gradient: 'G', dropper: 'D', spray: 'A', eraser: 'Shift+E', knife: 'Y', measure: 'M', zoom: 'Z', hand: 'H', shape: 'U', arc: 'F', table: 'J', connector: 'O', bucket: 'K' };
const TOOL_ICONS = { select: 'selectTool', node: 'nodeTool', rect: 'rectTool', ellipse: 'ellipseTool', star: 'starTool', spiral: 'spiralTool', line: 'lineTool', pen: 'penTool', pencil: 'pencilTool', brush: 'brushTool', text: 'textTool', gradient: 'gradientTool', dropper: 'dropperTool', spray: 'sprayTool', eraser: 'eraserTool', knife: 'knifeTool', measure: 'measureTool', zoom: 'zoomTool', hand: 'handTool', shape: 'shapeTool', arc: 'arcTool', table: 'tableTool', connector: 'connectorTool', bucket: 'bucketTool' };

const commands = {
  // file
  new: { icon: 'fileNew', label: 'action.new', key: 'Ctrl+N', run: () => newDocument() },
  newCustom: { icon: 'pageFit', label: 'action.newCustom', run: () => newCustomDialog() },
  pasteNew: { icon: 'paste', label: 'action.pasteNew', run: () => pasteAsNew() },
  open: { icon: 'folderOpen', label: 'action.open', key: 'Ctrl+O', run: () => openWithDialog() },
  openFolder: { icon: 'explorer', label: 'action.openFolder', enabled: () => desktop, run: () => chooseExplorerRoot() },
  importFile: { icon: 'importFile', label: 'action.import', key: 'Ctrl+I', enabled: canEdit, run: () => importDialog() },
  reload: { icon: 'reload', label: 'action.reload', enabled: () => onDoc() && Boolean(activeDoc().path) && desktop && !activeDoc().web, run: () => reloadDocument(activeDoc(), true) },
  save: { icon: 'save', label: 'action.save', key: 'Ctrl+S', enabled: onDoc, run: () => saveDocument(activeDoc()) },
  saveAs: { icon: 'saveAs', label: 'action.saveAs', key: 'Ctrl+Shift+S', enabled: onDoc, run: () => saveDocument(activeDoc(), { as: true }) },
  saveCopy: { icon: 'saveAll', label: 'action.saveCopy', enabled: onDoc, run: () => saveCopy('svg') },
  savePlain: { icon: 'svgFile', label: 'action.savePlain', enabled: onDoc, run: () => saveCopy('plain') },
  saveOptimized: { icon: 'optimize', label: 'action.saveOptimized', enabled: onDoc, run: () => saveCopy('optimized') },
  saveAll: { icon: 'saveAll', label: 'action.saveAll', key: 'Ctrl+Alt+S', enabled: () => state.docs.some(isDirty), run: () => saveAll() },
  exportDialog: { icon: 'exportImage', label: 'action.export', key: 'Ctrl+Shift+E', enabled: onDoc, run: () => exportDialog() },
  exportPng: { icon: 'pngFile', label: 'action.exportPng', enabled: onDoc, run: () => quickExport('png') },
  exportPdf: { icon: 'pdfFile', label: 'action.exportPdf', enabled: onDoc, run: () => quickExport('pdf') },
  copyPng: { icon: 'copyImage', label: 'action.copyPng', enabled: onDoc, run: () => copyAsPng() },
  print: { icon: 'print', label: 'action.print', key: 'Ctrl+P', enabled: onDoc, run: () => printDocument() },
  docProps: { icon: 'pageSetup', label: 'action.docProps', key: 'Ctrl+Shift+D', enabled: onDoc, run: () => documentDialog() },
  closeTab: { icon: 'closeTab', label: 'action.closeTab', key: 'Ctrl+W', enabled: onDoc, run: () => closeDocument(activeDoc()) },
  closeAll: { icon: 'closeAll', label: 'action.closeAll', enabled: () => state.docs.length > 0, run: () => closeAll() },
  home: { icon: 'home', label: 'menu.home', run: () => showStartPage(!state.showStart || !state.docs.length) },
  exit: { icon: 'exit', label: 'action.exit', key: 'Alt+F4', run: () => requestExit() },
  // edit
  undo: { icon: 'undo', label: 'action.undo', key: 'Ctrl+Z', enabled: () => onDoc() && activeDoc().history.canUndo, run: () => undo() },
  redo: { icon: 'redo', label: 'action.redo', key: 'Ctrl+Y', enabled: () => onDoc() && activeDoc().history.canRedo, run: () => redo() },
  cut: { icon: 'cut', label: 'action.cut', key: 'Ctrl+X', enabled: needSel, run: () => cutSelection() },
  copy: { icon: 'copy', label: 'action.copy', key: 'Ctrl+C', enabled: needSel, run: () => copySelection() },
  paste: { icon: 'paste', label: 'action.paste', key: 'Ctrl+V', enabled: canEdit, run: () => paste(false) },
  pasteInPlace: { icon: 'pasteInPlace', label: 'action.pasteInPlace', key: 'Ctrl+Alt+V', enabled: canEdit, run: () => paste(true) },
  pasteStyle: { icon: 'pasteStyle', label: 'action.pasteStyle', key: 'Ctrl+Shift+V', enabled: () => needSel() && Boolean(state.styleClipboard), run: () => pasteStyle() },
  copyStyle: { icon: 'copyStyle', label: 'action.copyStyle', enabled: singleSel, run: () => { state.styleClipboard = styleOf(sel()[0]); notify('success', t('notice.styleCopied')); } },
  duplicate: { icon: 'duplicate', label: 'action.duplicate', key: 'Ctrl+D', enabled: needSel, run: () => doDuplicate() },
  clone: { icon: 'cloneIcon', label: 'action.clone', key: 'Alt+D', enabled: needSel, run: () => { const out = sel().map((el) => ops.makeClone(el, activeDoc().svg)); canvas.select(out); commit('clone'); } },
  unlinkClone: { icon: 'unlink', label: 'action.unlinkClone', key: 'Shift+Alt+D', enabled: () => sel().some((el) => el.localName === 'use'), run: () => { const out = sel().map((el) => ops.unlinkClone(el, activeDoc().svg)); canvas.select(out); commit('unlinkClone'); } },
  selectOriginal: { icon: 'target', label: 'action.selectOriginal', enabled: () => singleSel() && sel()[0].localName === 'use', run: () => { const o = byId(activeDoc().svg, refId(hrefOf(sel()[0]))); if (o && isGraphic(o)) canvas.select([o]); else notify('info', t('notice.originalNotDrawn')); } },
  delete: { icon: 'trash', label: 'action.delete', key: 'Delete', enabled: needSel, run: () => deleteSelection() },
  selectAll: { icon: 'selectAll', label: 'action.selectAll', key: 'Ctrl+A', enabled: canEdit, run: () => selectAll(false) },
  selectAllLayers: { icon: 'selectAllLayers', label: 'action.selectAllLayers', key: 'Ctrl+Alt+A', enabled: canEdit, run: () => selectAll(true) },
  deselect: { icon: 'deselect', label: 'action.deselect', key: 'Escape', enabled: needSel, run: () => canvas.select([]) },
  invertSelection: { icon: 'invertSelection', label: 'action.invertSelection', key: '!', enabled: canEdit, run: () => invertSelection() },
  selectSameFill: { icon: 'fill', label: 'action.selectSameFill', enabled: singleSel, run: () => selectSame('fill') },
  selectSameStroke: { icon: 'stroke', label: 'action.selectSameStroke', enabled: singleSel, run: () => selectSame('stroke') },
  selectSameStyle: { icon: 'palette', label: 'action.selectSameStyle', enabled: singleSel, run: () => selectSame('style') },
  selectSameType: { icon: 'objectTree', label: 'action.selectSameType', enabled: singleSel, run: () => selectSame('type') },
  find: { icon: 'search', label: 'action.find', key: 'Ctrl+F', enabled: canEdit, run: () => findDialog() },
  rename: { icon: 'edit', label: 'action.rename', key: 'F2', enabled: singleSel, run: () => renameObject(sel()[0]) },
  // object
  group: { icon: 'group', label: 'action.group', key: 'Ctrl+G', enabled: needSel, run: () => { const g = ops.group(sel(), activeDoc().svg); canvas.select([g]); commit('group'); } },
  ungroup: { icon: 'ungroup', label: 'action.ungroup', key: 'Ctrl+Shift+G', enabled: () => sel().some((el) => el.localName === 'g' || el.localName === 'a'), run: () => doUngroup() },
  enterGroup: { icon: 'enterGroup', label: 'action.enterGroup', enabled: () => singleSel() && sel()[0].localName === 'g', run: () => enterGroup(sel()[0]) },
  exitGroup: { icon: 'exitGroup', label: 'action.exitGroup', enabled: () => onDoc() && Boolean(activeDoc().context), run: () => exitGroup() },
  raise: { icon: 'raise', label: 'action.raise', key: 'PageUp', enabled: needSel, run: () => { ops.raise(sel()); commit('order'); } },
  lower: { icon: 'lower', label: 'action.lower', key: 'PageDown', enabled: needSel, run: () => { ops.lower(sel()); commit('order'); } },
  raiseTop: { icon: 'raiseTop', label: 'action.raiseTop', key: 'Home', enabled: needSel, run: () => { ops.raiseToTop(sel()); commit('order'); } },
  lowerBottom: { icon: 'lowerBottom', label: 'action.lowerBottom', key: 'End', enabled: needSel, run: () => { ops.lowerToBottom(sel()); commit('order'); } },
  moveToLayerAbove: { icon: 'layerUp', label: 'action.moveToLayerAbove', key: 'Shift+PageUp', enabled: needSel, run: () => moveToLayer(1) },
  moveToLayerBelow: { icon: 'layerDown', label: 'action.moveToLayerBelow', key: 'Shift+PageDown', enabled: needSel, run: () => moveToLayer(-1) },
  rotateCW: { icon: 'rotateCW', label: 'action.rotateCW', key: 'Ctrl+]', enabled: needSel, run: () => { ops.rotateElements(sel(), 90, activeDoc().svg, null, transformOptions()); commit('rotate'); } },
  rotateCCW: { icon: 'rotateCCW', label: 'action.rotateCCW', key: 'Ctrl+[', enabled: needSel, run: () => { ops.rotateElements(sel(), -90, activeDoc().svg, null, transformOptions()); commit('rotate'); } },
  rotate15: { icon: 'rotateCW', label: 'action.rotate15', key: ']', enabled: needSel, run: () => { ops.rotateElements(sel(), 15, activeDoc().svg, null, transformOptions()); commit('rotate'); } },
  rotate15ccw: { icon: 'rotateCCW', label: 'action.rotate15ccw', key: '[', enabled: needSel, run: () => { ops.rotateElements(sel(), -15, activeDoc().svg, null, transformOptions()); commit('rotate'); } },
  flipH: { icon: 'flipH', label: 'action.flipH', key: 'Shift+H', enabled: needSel, run: () => { ops.flip(sel(), 'h', activeDoc().svg, null, transformOptions()); commit('flip'); } },
  flipV: { icon: 'flipV', label: 'action.flipV', key: 'Shift+V', enabled: needSel, run: () => { ops.flip(sel(), 'v', activeDoc().svg, null, transformOptions()); commit('flip'); } },
  transformDialog: { icon: 'transformIcon', label: 'action.transformDialog', key: 'Ctrl+Shift+M', run: () => openPanelTab('right', 'align') },
  applyTransform: { icon: 'transformIcon', label: 'transform.apply', enabled: needSel, run: () => applyTransformPanel() },
  bakeTransform: { icon: 'apply', label: 'action.bakeTransform', enabled: needSel, run: () => { for (const el of sel()) ops.bakeTransform(el, activeDoc().svg, { ...transformOptions(), optimize: true }); commit('bake'); } },
  clearTransform: { icon: 'clearTransform', label: 'action.clearTransform', enabled: needSel, run: () => { for (const el of sel()) el.removeAttribute('transform'); commit('clearTransform'); } },
  centerOnPage: { icon: 'target', label: 'action.centerOnPage', enabled: needSel, run: () => { const s = docSize(activeDoc().svg).viewBox; ops.align(sel(), 'hcenter', s, activeDoc().svg, { asGroup: true, options: transformOptions() }); ops.align(sel(), 'vcenter', s, activeDoc().svg, { asGroup: true, options: transformOptions() }); commit('align'); } },
  fitPageToSelection: { icon: 'pageFit', label: 'action.fitPageToSelection', key: 'Shift+Ctrl+R', enabled: canEdit, run: () => fitPageTo() },
  lock: { icon: 'lock', label: 'action.lock', enabled: needSel, run: () => { for (const el of sel()) setLocked(el, true); canvas.select([]); commit('lock'); } },
  unlockAll: { icon: 'unlock', label: 'action.unlockAll', enabled: canEdit, run: () => { for (const el of activeDoc().svg.querySelectorAll('*')) if (isLocked(el) && !isLayer(el)) setLocked(el, false); commit('unlock'); } },
  hide: { icon: 'eyeOff', label: 'action.hide', enabled: needSel, run: () => { for (const el of sel()) setHidden(el, true); canvas.select([]); commit('hide'); } },
  unhideAll: { icon: 'eye', label: 'action.unhideAll', enabled: canEdit, run: () => { for (const el of activeDoc().svg.querySelectorAll('*')) if (isHidden(el) && !isLayer(el) && isGraphic(el)) setHidden(el, false); commit('unhide'); } },
  clipSet: { icon: 'clip', label: 'action.clipSet', enabled: needTwo, run: () => { const out = ops.setClip(sel(), activeDoc().svg, 'clip'); canvas.select(out ? [out] : []); commit('clip'); } },
  clipRelease: { icon: 'clipRelease', label: 'action.clipRelease', enabled: () => sel().some((el) => ownStyle(el, 'clip-path')), run: () => { const freed = ops.releaseClip(sel(), activeDoc().svg, 'clip'); canvas.select([...sel(), ...freed]); commit('clipRelease'); } },
  maskSet: { icon: 'mask', label: 'action.maskSet', enabled: needTwo, run: () => { const out = ops.setClip(sel(), activeDoc().svg, 'mask'); canvas.select(out ? [out] : []); commit('mask'); } },
  maskRelease: { icon: 'maskRelease', label: 'action.maskRelease', enabled: () => sel().some((el) => ownStyle(el, 'mask')), run: () => { const freed = ops.releaseClip(sel(), activeDoc().svg, 'mask'); canvas.select([...sel(), ...freed]); commit('maskRelease'); } },
  toSymbol: { icon: 'symbolIcon', label: 'action.toSymbol', enabled: needSel, run: () => { const use = ops.toSymbol(sel(), activeDoc().svg); canvas.select([use]); commit('symbol'); } },
  objectsToPattern: { icon: 'paintPattern', label: 'action.objectsToPattern', enabled: needSel, run: () => objectsToPattern() },
  addLink: { icon: 'link', label: 'action.addLink', enabled: needSel, run: () => addLink() },
  // align
  alignLeft: { icon: 'alignLeft', label: 'action.alignLeft', key: 'Ctrl+Alt+4', enabled: needSel, run: () => alignSelection('left') },
  alignHCenter: { icon: 'alignCenter', label: 'action.alignHCenter', key: 'Ctrl+Alt+5', enabled: needSel, run: () => alignSelection('hcenter') },
  alignRight: { icon: 'alignRight', label: 'action.alignRight', key: 'Ctrl+Alt+6', enabled: needSel, run: () => alignSelection('right') },
  alignTop: { icon: 'alignTop', label: 'action.alignTop', key: 'Ctrl+Alt+8', enabled: needSel, run: () => alignSelection('top') },
  alignVCenter: { icon: 'alignMiddle', label: 'action.alignVCenter', key: 'Ctrl+Alt+9', enabled: needSel, run: () => alignSelection('vcenter') },
  alignBottom: { icon: 'alignBottom', label: 'action.alignBottom', key: 'Ctrl+Alt+2', enabled: needSel, run: () => alignSelection('bottom') },
  distLefts: { icon: 'distLeft', label: 'action.distLefts', enabled: () => sel().length >= 3, run: () => distributeSelection('lefts') },
  distHCenters: { icon: 'distHCenter', label: 'action.distHCenters', enabled: () => sel().length >= 3, run: () => distributeSelection('hcenters') },
  distRights: { icon: 'distRight', label: 'action.distRights', enabled: () => sel().length >= 3, run: () => distributeSelection('rights') },
  distHGaps: { icon: 'distHGap', label: 'action.distHGaps', enabled: needTwo, run: () => distributeSelection('hgaps') },
  distTops: { icon: 'distTop', label: 'action.distTops', enabled: () => sel().length >= 3, run: () => distributeSelection('tops') },
  distVCenters: { icon: 'distVCenter', label: 'action.distVCenters', enabled: () => sel().length >= 3, run: () => distributeSelection('vcenters') },
  distBottoms: { icon: 'distBottom', label: 'action.distBottoms', enabled: () => sel().length >= 3, run: () => distributeSelection('bottoms') },
  distVGaps: { icon: 'distVGap', label: 'action.distVGaps', enabled: needTwo, run: () => distributeSelection('vgaps') },
  alignMenu: { icon: 'alignCenter', label: 'action.alignMenu', enabled: needSel, run: (anchor) => showMenu(menuItems(['alignLeft', 'alignHCenter', 'alignRight', 'sep', 'alignTop', 'alignVCenter', 'alignBottom', 'sep', 'distHGaps', 'distVGaps', 'distHCenters', 'distVCenters', 'sep', 'centerOnPage']), anchor ?? toolbarAnchor('alignMenu')) },
  // path
  toPath: { icon: 'pathIcon', label: 'action.toPath', key: 'Shift+Ctrl+C', enabled: shapesSelected, run: () => { const out = sel().map((el) => ops.toPath(el, activeDoc().svg, state.settings.precision)); canvas.select(out); commit('toPath'); } },
  strokeToPath: { icon: 'strokeToPath', label: 'action.strokeToPath', enabled: shapesSelected, run: () => strokeToPath() },
  union: { icon: 'pathUnion', label: 'action.union', key: 'Ctrl+=', enabled: needTwo, run: () => doBoolean('union') },
  difference: { icon: 'pathDifference', label: 'action.difference', key: 'Ctrl+-', enabled: needTwo, run: () => doBoolean('difference') },
  intersection: { icon: 'pathIntersection', label: 'action.intersection', key: 'Ctrl+*', enabled: needTwo, run: () => doBoolean('intersection') },
  exclusion: { icon: 'pathExclusion', label: 'action.exclusion', key: 'Ctrl+^', enabled: needTwo, run: () => doBoolean('exclusion') },
  division: { icon: 'pathDivision', label: 'action.division', key: 'Ctrl+/', enabled: needTwo, run: () => doBoolean('division') },
  cutPath: { icon: 'pathCut', label: 'action.cutPath', key: 'Ctrl+Alt+/', enabled: needTwo, run: () => doBoolean('cut') },
  combine: { icon: 'pathCombine', label: 'action.combine', key: 'Ctrl+K', enabled: () => sel().filter((el) => ops.shapeSegments(el)).length >= 2, run: () => { const p = ops.combine(sel(), activeDoc().svg, state.settings.precision); canvas.select(p ? [p] : []); commit('combine'); } },
  breakApart: { icon: 'pathBreak', label: 'action.breakApart', key: 'Ctrl+Shift+K', enabled: shapesSelected, run: () => { const out = sel().flatMap((el) => ops.breakApart(el, activeDoc().svg, state.settings.precision)); canvas.select(out); commit('breakApart'); } },
  reversePath: { icon: 'reverse', label: 'action.reversePath', enabled: shapesSelected, run: () => reversePaths() },
  simplify: { icon: 'pathSimplify', label: 'action.simplify', key: 'Ctrl+L', enabled: shapesSelected, run: () => reshape(simplifyPath, 'simplify') },
  smooth: { icon: 'pathSmooth', label: 'action.smooth', enabled: shapesSelected, run: () => reshape(smoothPath, 'smooth') },
  flatten: { icon: 'pathFlatten', label: 'action.flatten', enabled: shapesSelected, run: () => reshape(flattenPath, 'flatten') },
  // text
  textOnPath: { icon: 'textPathIcon', label: 'action.textOnPath', enabled: () => sel().some((el) => el.localName === 'text') && sel().some((el) => ops.shapeSegments(el)), run: () => putTextOnPath() },
  textOffPath: { icon: 'textOffPath', label: 'action.textOffPath', enabled: () => sel().some((el) => el.localName === 'text' && el.querySelector('textPath')), run: () => { for (const el of sel()) if (el.localName === 'text') ops.removeFromPath(el); commit('textOffPath'); } },
  textUpper: { icon: 'caseUpper', label: 'action.textUpper', enabled: () => sel().some((el) => el.localName === 'text'), run: () => textCase((s) => s.toLocaleUpperCase()) },
  textLower: { icon: 'caseLower', label: 'action.textLower', enabled: () => sel().some((el) => el.localName === 'text'), run: () => textCase((s) => s.toLocaleLowerCase()) },
  textEdit: { icon: 'textTool', label: 'action.textEdit', key: 'Enter', enabled: () => singleSel() && sel()[0].localName === 'text', run: () => editText(sel()[0], false) },
  // filters
  filterBlur: { icon: 'filterBlur', label: 'filter.blur', enabled: needSel, run: () => applyFilter('blur') },
  filterShadow: { icon: 'filterShadow', label: 'filter.shadow', enabled: needSel, run: () => applyFilter('shadow') },
  filterInnerShadow: { icon: 'filterShadow', label: 'filter.innerShadow', enabled: needSel, run: () => applyFilter('innerShadow') },
  filterGlow: { icon: 'filterGlow', label: 'filter.glow', enabled: needSel, run: () => applyFilter('glow') },
  filterGrayscale: { icon: 'filterGray', label: 'filter.grayscale', enabled: needSel, run: () => applyFilter('grayscale') },
  filterSepia: { icon: 'filterSepia', label: 'filter.sepia', enabled: needSel, run: () => applyFilter('sepia') },
  filterInvert: { icon: 'filterInvert', label: 'filter.invert', enabled: needSel, run: () => applyFilter('invert') },
  filterSaturate: { icon: 'filterSaturate', label: 'filter.saturate', enabled: needSel, run: () => applyFilter('saturate') },
  filterHue: { icon: 'filterHue', label: 'filter.hueRotate', enabled: needSel, run: () => applyFilter('hueRotate') },
  filterBrightness: { icon: 'sun', label: 'filter.brightness', enabled: needSel, run: () => applyFilter('brightness') },
  filterContrast: { icon: 'contrastIcon', label: 'filter.contrast', enabled: needSel, run: () => applyFilter('contrast') },
  filterNoise: { icon: 'filterNoise', label: 'filter.noise', enabled: needSel, run: () => applyFilter('noise') },
  filterEmboss: { icon: 'filterEmboss', label: 'filter.emboss', enabled: needSel, run: () => applyFilter('emboss') },
  filterRoughen: { icon: 'filterRough', label: 'filter.roughen', enabled: needSel, run: () => applyFilter('roughen') },
  filterPixelate: { icon: 'pixelate', label: 'filter.pixelate', enabled: needSel, run: () => applyFilter('pixelate') },
  filterOutline: { icon: 'filterOutline', label: 'filter.outline', enabled: needSel, run: () => applyFilter('outline') },
  filterRemove: { icon: 'clear', label: 'filter.remove', enabled: () => sel().some((el) => ownStyle(el, 'filter')), run: () => { for (const el of sel()) setFilter(el, activeDoc().svg, null); commit('filter'); } },
  // view
  zoomIn: { icon: 'zoomIn', label: 'action.zoomIn', key: '+', enabled: onDoc, run: () => canvas.zoomBy(1.25) },
  zoomOut: { icon: 'zoomOut', label: 'action.zoomOut', key: '-', enabled: onDoc, run: () => canvas.zoomBy(0.8) },
  zoom100: { icon: 'zoomReset', label: 'action.zoom100', key: '1', enabled: onDoc, run: () => canvas.zoomActual() },
  zoom200: { icon: 'zoomIn', label: 'action.zoom200', key: '2', enabled: onDoc, run: () => canvas.setZoom(2) },
  fitPage: { icon: 'fitPage', label: 'action.fitPage', key: '5', enabled: onDoc, run: () => canvas.fitPage() },
  fitDrawing: { icon: 'fitDrawing', label: 'action.fitDrawing', key: '4', enabled: onDoc, run: () => canvas.fitDrawing() },
  fitSelection: { icon: 'fitSelection', label: 'action.fitSelection', key: '3', enabled: needSel, run: () => canvas.fitSelection() },
  toggleRulers: { icon: 'ruler', label: 'action.toggleRulers', key: 'Ctrl+R', checked: () => state.settings.showRulers, run: () => updateSettings({ showRulers: !state.settings.showRulers }) },
  toggleGrid: { icon: 'grid', label: 'action.toggleGrid', key: '#', checked: () => state.settings.showGrid, run: () => updateSettings({ showGrid: !state.settings.showGrid }) },
  toggleGuides: { icon: 'guides', label: 'action.toggleGuides', key: '|', checked: () => state.settings.showGuides, run: () => updateSettings({ showGuides: !state.settings.showGuides }) },
  clearGuides: { icon: 'clearGuides', label: 'action.clearGuides', enabled: () => onDoc() && canvas.guides.length > 0, run: () => { canvas.guides = []; canvas.saveGuides(); commit('guideRemove'); } },
  guidesFromSelection: { icon: 'guides', label: 'action.guidesFromSelection', enabled: needSel, run: () => guidesAround() },
  togglePage: { icon: 'pageA4', label: 'action.togglePage', checked: () => state.settings.showPage, run: () => updateSettings({ showPage: !state.settings.showPage }) },
  toggleSnap: { icon: 'magnet', label: 'action.toggleSnap', key: '%', checked: () => state.settings.snap, run: () => updateSettings({ snap: !state.settings.snap }) },
  snapGrid: { icon: 'grid', label: 'snap.grid', checked: () => state.settings.snapGrid, run: () => updateSettings({ snapGrid: !state.settings.snapGrid, snap: true }) },
  snapGuides: { icon: 'guides', label: 'snap.guides', checked: () => state.settings.snapGuides, run: () => updateSettings({ snapGuides: !state.settings.snapGuides, snap: true }) },
  snapObjects: { icon: 'snapObjects', label: 'snap.objects', checked: () => state.settings.snapObjects, run: () => updateSettings({ snapObjects: !state.settings.snapObjects, snap: true }) },
  snapNodes: { icon: 'nodeTool', label: 'snap.nodes', checked: () => state.settings.snapNodes, run: () => updateSettings({ snapNodes: !state.settings.snapNodes, snap: true }) },
  snapPage: { icon: 'pageA4', label: 'snap.page', checked: () => state.settings.snapPage, run: () => updateSettings({ snapPage: !state.settings.snapPage, snap: true }) },
  snapMenu: { icon: 'chevronDown', label: 'action.snapMenu', run: (anchor) => showMenu(menuItems(['toggleSnap', 'sep', 'snapGrid', 'snapGuides', 'snapObjects', 'snapNodes', 'snapPage']), anchor ?? toolbarAnchor('snapMenu')) },
  outlineMode: { icon: 'outlineMode', label: 'action.outlineMode', key: 'Ctrl+Alt+K', checked: () => state.settings.outlineMode, run: () => updateSettings({ outlineMode: !state.settings.outlineMode }) },
  togglePalette: { icon: 'swatches', label: 'action.togglePalette', checked: () => state.settings.showPalette, run: () => updateSettings({ showPalette: !state.settings.showPalette }) },
  leftPanel: { icon: 'panelLeftToggle', label: 'action.leftPanel', key: 'Ctrl+Shift+B', checked: () => state.settings.leftOpen, run: () => updateSettings({ leftOpen: !state.settings.leftOpen }) },
  rightPanel: { icon: 'panelRightToggle', label: 'action.rightPanel', key: 'Ctrl+Alt+B', checked: () => state.settings.rightOpen, run: () => updateSettings({ rightOpen: !state.settings.rightOpen }) },
  bottomPanel: { icon: 'panelBottomToggle', label: 'action.bottomPanel', key: 'Ctrl+Shift+J', checked: () => state.settings.bottomOpen, run: () => updateSettings({ bottomOpen: !state.settings.bottomOpen }) },
  layersPanel: { icon: 'layers', label: 'panel.layers', key: 'Ctrl+Shift+L', run: () => openPanelTab('left', 'layers') },
  objectsPanel: { icon: 'objectTree', label: 'panel.objects', key: 'Ctrl+Shift+O', run: () => openPanelTab('left', 'objects') },
  symbolsPanel: { icon: 'shapes', label: 'panel.symbols', key: 'Ctrl+Shift+Y', run: () => openPanelTab('left', 'symbols') },
  propsPanel: { icon: 'sliders', label: 'panel.props', key: 'Ctrl+Shift+F', run: () => openPanelTab('right', 'props') },
  xmlPanel: { icon: 'xmlEditor', label: 'panel.xml', key: 'Ctrl+Shift+X', run: () => openPanelTab('right', 'xml') },
  historyPanel: { icon: 'history', label: 'panel.history', key: 'Ctrl+Shift+H', run: () => openPanelTab('right', 'history') },
  sourcePanel: { icon: 'codeFile', label: 'panel.source', key: 'Ctrl+U', run: () => (state.settings.splitView ? source?.focus() : openPanelTab('bottom', 'source')) },
  splitView: { icon: 'splitView', label: 'action.splitView', key: 'Ctrl+Alt+U', checked: () => state.settings.splitView, run: () => updateSettings({ splitView: !state.settings.splitView }) },
  problems: { icon: 'problems', label: 'panel.problems', key: 'Ctrl+Shift+U', run: () => openPanelTab('bottom', 'problems') },
  statusBar: { icon: 'statusBar', label: 'action.statusBar', checked: () => state.settings.showStatusBar, run: () => updateSettings({ showStatusBar: !state.settings.showStatusBar }) },
  focusMode: { icon: 'focusMode', label: 'action.focusMode', key: 'F11', checked: () => state.focusMode, run: () => toggleFocusMode() },
  alwaysOnTop: { icon: 'pinTop', label: 'action.alwaysOnTop', enabled: () => desktop, checked: () => state.settings.alwaysOnTop, run: () => updateSettings({ alwaysOnTop: !state.settings.alwaysOnTop }) },
  theme: { icon: 'palette', label: 'action.themeRandom', run: () => updateSettings({ theme: randomThemeId(state.settings.theme) }) },
  themeMenu: { icon: 'chevronDown', label: 'action.themeChoose', run: (anchor) => themeMenu(anchor ?? toolbarAnchor('themeMenu')) },
  language: { icon: 'globe', label: 'action.language', run: () => updateSettings({ language: lang() === 'ko' ? 'en' : 'ko' }) },
  settings: { icon: 'gear', label: 'action.settings', key: 'Ctrl+,', run: () => openSettings(appApi) },
  // misc
  swapFillStroke: { icon: 'swap', label: 'action.swapFillStroke', key: 'Shift+X', enabled: needSel, run: () => swapFillStroke() },
  replaceImage: { icon: 'folderOpen', label: 'image.replace', enabled: () => singleSel() && sel()[0].localName === 'image', run: () => replaceImage() },
  imageNaturalSize: { icon: 'zoomReset', label: 'image.natural', enabled: () => singleSel() && sel()[0].localName === 'image', run: () => imageNaturalSize() },
  traceOutline: { icon: 'pathSimplify', label: 'action.traceOutline', enabled: () => singleSel() && sel()[0].localName === 'image', run: () => traceImage() },
  cleanup: { icon: 'optimize', label: 'action.cleanup', enabled: canEdit, run: () => cleanupDocument() },
  nextObject: { icon: 'chevronRight', label: 'action.nextObject', key: 'Tab', enabled: canEdit, run: () => cycleSelection(1) },
  prevObject: { icon: 'chevronLeft', label: 'action.prevObject', key: 'Shift+Tab', enabled: canEdit, run: () => cycleSelection(-1) },
  // help
  userGuide: { icon: 'userGuide', label: 'action.userGuide', key: 'F1', run: () => openGuide() },
  shortcuts: { icon: 'keyboard', label: 'action.shortcuts', run: () => openShortcuts(appApi) },
  about: { icon: 'info', label: 'action.about', run: () => openAbout(appApi) },
};

// The tools are commands too (toolbox, keys, menus).
for (const tool of TOOLS) commands[`tool-${tool.id}`] = { icon: TOOL_ICONS[tool.id], label: `tool.${tool.id}`, key: TOOL_KEYS[tool.id], checked: () => state.settings.tool === tool.id, run: () => setTool(tool.id) };

const commandEnabled = (id) => commands[id] && (commands[id].enabled ? commands[id].enabled() : true);
const commandTip = (id) => { const c = commands[id]; return `${t(c.label)}${c.key ? ` (${keyLabel(c.key)})` : ''}`; };

function run(id, anchor) {
  const command = commands[id];
  if (!command || !commandEnabled(id)) return;
  closeMenu();
  Promise.resolve(command.run(anchor)).catch((error) => showError(error)).finally(() => renderToolbarState());
}

/** Menu items from command ids ('sep' stays a separator; objects pass through). */
function menuItems(ids) {
  return ids.map((id) => {
    if (id === 'sep' || typeof id === 'object') return id;
    const c = commands[id];
    return { id, label: t(c.label), icon: c.icon, key: c.key, disabled: !commandEnabled(id), checked: c.checked ? Boolean(c.checked()) : undefined, run: () => run(id) };
  });
}

const MENU_ICONS = { file: 'file', edit: 'edit', object: 'objectTree', path: 'pathIcon', text: 'textTool', filters: 'filterIcon', view: 'eye', help: 'question' };

function menus() {
  const recentItems = state.recent.length
    ? [...state.recent.slice(0, 15).map((item) => ({ label: baseName(item.path), icon: KINDS[kindOf(item.path)]?.icon ?? 'file', tip: item.path, run: () => openRecent(item.path) })), 'sep', { label: t('recent.clear'), icon: 'clearHistory', danger: true, run: () => { state.recent = []; storeRecent(store, []); renderAll(); } }]
    : [{ label: t('recent.empty'), icon: 'info', disabled: true }];
  const templateItems = TEMPLATES.map((tpl) => ({ label: tpl[lang()][0], icon: tpl.icon, tip: tpl[lang()][1], run: () => newFromTemplate(tpl.id) }));
  const tools = TOOLS.map((tool) => `tool-${tool.id}`);
  return {
    // Every menu stays short (at most about 18 rows): related commands go into submenus.
    file: [
      ...menuItems(['new']),
      { label: t('action.newFromTemplate'), icon: 'template', items: templateItems },
      ...menuItems(['newCustom', 'pasteNew', 'sep', 'open', 'openFolder']),
      { label: t('action.openRecent'), icon: 'recent', items: recentItems },
      ...menuItems(['importFile', 'reload', 'sep', 'save', 'saveAs']),
      { label: t('submenu.saveMore'), icon: 'svgFile', items: menuItems(['saveCopy', 'saveAll', 'sep', 'savePlain', 'saveOptimized', 'sep', 'exportPng', 'exportPdf', 'copyPng']) },
      'sep',
      ...menuItems(['exportDialog']),
      ...menuItems(['print', 'sep', 'docProps', 'cleanup', 'sep']),
      { label: t('submenu.close'), icon: 'close', items: menuItems(['closeTab', 'closeAll', 'sep', 'home']) },
      ...menuItems(['exit']),
    ],
    edit: [
      ...menuItems(['undo', 'redo', 'historyPanel', 'sep', 'cut', 'copy', 'paste', 'pasteInPlace']),
      { label: t('submenu.style'), icon: 'palette', items: menuItems(['copyStyle', 'pasteStyle']) },
      ...menuItems(['sep', 'duplicate']),
      { label: t('submenu.clone'), icon: 'cloneIcon', items: menuItems(['clone', 'unlinkClone', 'selectOriginal']) },
      ...menuItems(['delete', 'sep', 'selectAll']),
      { label: t('submenu.select'), icon: 'selectAll', items: [...menuItems(['selectAllLayers', 'deselect', 'invertSelection', 'sep']), ...menuItems(['selectSameStyle', 'selectSameFill', 'selectSameStroke', 'selectSameType'])] },
      ...menuItems(['sep', 'find', 'rename', 'sep', 'settings']),
    ],
    object: [
      ...menuItems(['group', 'ungroup', 'enterGroup', 'exitGroup', 'sep']),
      { label: t('submenu.order'), icon: 'raiseTop', items: menuItems(['raiseTop', 'raise', 'lower', 'lowerBottom', 'sep', 'moveToLayerAbove', 'moveToLayerBelow']) },
      { label: t('submenu.rotateFlip'), icon: 'rotateCW', items: menuItems(['rotateCW', 'rotateCCW', 'sep', 'flipH', 'flipV']) },
      { label: t('submenu.align'), icon: 'alignCenter', items: menuItems(['alignLeft', 'alignHCenter', 'alignRight', 'sep', 'alignTop', 'alignVCenter', 'alignBottom', 'sep', 'centerOnPage']) },
      { label: t('submenu.distribute'), icon: 'distHGap', items: menuItems(['distLefts', 'distHCenters', 'distRights', 'distHGaps', 'sep', 'distTops', 'distVCenters', 'distBottoms', 'distVGaps']) },
      { label: t('submenu.transform'), icon: 'transformIcon', items: menuItems(['transformDialog', 'sep', 'bakeTransform', 'clearTransform', 'sep', 'fitPageToSelection']) },
      'sep',
      { label: t('submenu.clip'), icon: 'clip', items: menuItems(['clipSet', 'clipRelease']) },
      { label: t('submenu.mask'), icon: 'mask', items: menuItems(['maskSet', 'maskRelease']) },
      ...menuItems(['toSymbol', 'objectsToPattern', 'addLink', 'sep']),
      { label: t('submenu.lockHide'), icon: 'lock', items: menuItems(['lock', 'unlockAll', 'sep', 'hide', 'unhideAll']) },
      { label: t('submenu.tools'), icon: 'selectTool', items: menuItems(tools) },
    ],
    path: [
      ...menuItems(['toPath', 'strokeToPath', 'sep', 'union', 'difference', 'intersection', 'exclusion']),
      { label: t('submenu.pathMore'), icon: 'pathUnion', items: menuItems(['division', 'cutPath']) },
      ...menuItems(['sep', 'combine', 'breakApart', 'sep', 'reversePath', 'simplify', 'smooth', 'flatten', 'sep', 'traceOutline']),
    ],
    text: menuItems(['tool-text', 'textEdit', 'sep', 'textOnPath', 'textOffPath', 'sep', 'textUpper', 'textLower']),
    filters: [
      ...menuItems(['filterBlur', 'filterShadow', 'filterInnerShadow', 'filterGlow', 'filterOutline', 'sep']),
      { label: t('submenu.filterColor'), icon: 'palette', items: menuItems(['filterGrayscale', 'filterSepia', 'filterInvert', 'sep', 'filterSaturate', 'filterHue', 'filterBrightness', 'filterContrast']) },
      { label: t('submenu.filterTexture'), icon: 'filterIcon', items: menuItems(['filterNoise', 'filterEmboss', 'filterRoughen', 'filterPixelate']) },
      ...menuItems(['sep', 'filterRemove']),
    ],
    view: [
      { label: t('submenu.zoom'), icon: 'zoomIn', items: menuItems(['zoomIn', 'zoomOut', 'sep', 'zoom100', 'zoom200', 'sep', 'fitPage', 'fitDrawing', 'fitSelection']) },
      ...menuItems(['fitPage', 'sep', 'toggleRulers', 'toggleGrid', 'toggleGuides', 'togglePage']),
      { label: t('submenu.guides'), icon: 'guides', items: menuItems(['guidesFromSelection', 'clearGuides']) },
      { label: t('submenu.snap'), icon: 'magnet', items: menuItems(['toggleSnap', 'sep', 'snapGrid', 'snapGuides', 'snapObjects', 'snapNodes', 'snapPage']) },
      ...menuItems(['outlineMode', 'splitView', 'sep']),
      { label: t('submenu.panels'), icon: 'panelLeftToggle', items: menuItems(['leftPanel', 'rightPanel', 'bottomPanel', 'togglePalette', 'statusBar', 'sep', 'layersPanel', 'objectsPanel', 'symbolsPanel', 'propsPanel', 'xmlPanel', 'sourcePanel', 'problems']) },
      'sep',
      { label: `${t('action.themeChoose')}…`, icon: 'palette', run: () => themeMenu() },
      ...menuItems(['language', 'focusMode', 'alwaysOnTop']),
    ],
    help: menuItems(['userGuide', 'shortcuts', 'sep', 'about']),
  };
}

function useCustomTheme() {
  updateSettings({ theme: 'custom', customTheme: state.settings.customTheme ?? customFrom(resolveTheme(state.settings.theme, prefersDark())) });
}

function themeMenu(anchor) {
  closeMenu();
  const button = root.querySelector('#toolbar .split-button [data-command="themeMenu"]')?.closest('.split-button') ?? anchor ?? toolbarAnchor('themeMenu');
  showThemePicker(button, {
    theme: () => state.settings.theme,
    pick: (id) => (id === 'custom' ? useCustomTheme() : updateSettings({ theme: id })),
    editCustom: () => openSettings(appApi, 'custom'),
  });
}

// ───────────────────────── shell

const GRIP_DOTS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';

function renderShell() {
  closeThemePicker();
  if (textEditor) finishTextEdit(true);
  root.innerHTML = `
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <aside id="left-panel" class="side-panel" aria-label="${escapeHtml(t('panel.left'))}">
        <div class="side-titlebar" data-side-title="left"></div>
        <div id="toolbox" role="toolbar" aria-orientation="horizontal" aria-label="${escapeHtml(t('panel.toolbox'))}"></div>
        <div class="side-split" data-side-split="toolbox" role="separator" aria-orientation="horizontal" title="${escapeHtml(t('tip.sideSplit'))}"><i></i></div>
        <div id="left-panel-body" class="side-panel-host"></div>
      </aside>
      <div class="splitter vertical panel-split" data-split="left" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <section id="center">
        <div id="tabs"></div>
        <div id="center-body">
          <div id="editor-area">
            <div id="canvas-column">
              <div id="context-bar" role="toolbar" aria-label="${escapeHtml(t('panel.toolOptions'))}"></div>
              <div id="canvas-slot"></div>
            </div>
            <div class="splitter vertical source-split" data-split="source" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
            <section id="split-source" aria-label="${escapeHtml(t('panel.source'))}"></section>
          </div>
          <div id="start-page" hidden></div>
          <div class="drop-overlay" aria-hidden="true"><div>${icon('drop')}<span>${escapeHtml(t('drop.hint'))}</span></div></div>
        </div>
        <div class="splitter horizontal bottom-split" data-split="bottom" title="${escapeHtml(t('tip.bottomSplitter'))}" role="separator" aria-orientation="horizontal"></div>
        <section id="bottom-panel" aria-label="${escapeHtml(t('panel.bottom'))}"></section>
      </section>
      <div class="splitter vertical panel-split" data-split="right" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <aside id="right-panel" class="side-panel" aria-label="${escapeHtml(t('panel.right'))}">
        <div class="side-titlebar" data-side-title="right"></div>
        <div id="palette-bar" aria-label="${escapeHtml(t('panel.palette'))}"></div>
        <div id="right-panel-body" class="side-panel-host"></div>
      </aside>
    </main>
    <footer id="statusbar" role="status"></footer>
    <div class="resize-grip ${desktop ? '' : 'static'}" ${desktop ? 'data-resize-grip' : 'aria-hidden="true"'} title="${escapeHtml(t('tip.resize'))}" aria-label="${escapeHtml(t('tip.resize'))}" role="separator">${GRIP_DOTS}</div>`;
  root.querySelector('#canvas-slot').appendChild(canvasHost);
  if (!canvas) createViews();
  renderToolbar();
  renderToolbox();
  renderPalette();
  const doc = docShown();
  if (doc) canvas.setDoc(doc);
  renderAll();
}

function createViews() {
  canvas = new Canvas(canvasHost, {
    settings: () => state.settings,
    onChange: (label) => commit(label),
    onSelection: () => onSelectionChanged(),
    onPointer: (p) => { state.pointer = p; renderPointer(); },
    onView: () => renderZoom(),
    onContextMenu: (e, p) => canvasMenu(e, p),
    onLive: () => renderPointer(),
    showGuides: () => updateSettings({ showGuides: true }),
    onGuide: (g) => { state.notice = { kind: 'info', text: `${g.axis === 'x' ? 'X' : 'Y'} = ${fmt(g.pos, 2)}`, at: Date.now() }; renderStatus(); },
    toolOptions: (id) => ({ ...TOOL_DEFAULTS[id], ...state.settings.toolOptions[id] }),
    newElement: (tag, attrs, kind) => newElement(tag, attrs, kind),
    containerMatrix: () => containerMatrix(),
    transformOptions,
    editText: (el, isNew) => editText(el, isNew),
    setTool: (id) => setTool(id),
    enterGroup: (g) => enterGroup(g),
    exitGroup: () => exitGroup(),
    notify: (kind, key) => notify(kind, key),
    pickedStyle: (paint, how) => applyPickedStyle(paint, how),
    paintBucket: (el, how) => paintBucket(el, how),
    onMeasure: (m) => { state.measure = m; renderStatus(); },
    nudge: () => state.settings.nudge,
    knife: (blade) => knifeCut(blade),
  });
  canvas.setTool(toolById(state.settings.tool));
  source = new SourceEditor(sourceHost, { onEdit: (text) => onSourceEdit(text), dark: isDark() });
}

function renderAll() {
  const doc = activeDoc();
  const onStart = state.showStart || !doc;
  const s = state.settings;
  root.classList.toggle('on-start', onStart);
  root.classList.toggle('left-closed', !s.leftOpen || state.focusMode);
  root.classList.toggle('right-closed', !s.rightOpen || state.focusMode);
  root.classList.toggle('bottom-closed', !s.bottomOpen || state.focusMode);
  root.classList.toggle('no-status', !s.showStatusBar);
  root.classList.toggle('no-palette', !s.showPalette);
  root.classList.toggle('focus-mode', state.focusMode);
  root.style.setProperty('--outline-width', `${s.outlineWidth}px`);
  root.style.setProperty('--right-width', `${s.rightWidth}px`);
  root.style.setProperty('--bottom-height', `${s.bottomHeight}px`);
  root.classList.toggle('split-view', Boolean(s.splitView));
  root.style.setProperty('--split-width', `${s.splitWidth}px`);
  root.querySelector('#start-page').hidden = !onStart;
  root.querySelector('#editor-area').hidden = onStart;
  renderMenubar();
  renderSideTitles();
  applySectionSizes();
  renderToolbarState();
  renderToolboxState();
  renderContextBar();
  renderTabs();
  renderLeftPanel();
  renderRightPanel();
  renderBottomPanel();
  renderSplitPane();
  renderStatus();
  if (onStart) renderStartPage(); else stopStartPage();
  updateTitle();
}

function updateTitle() {
  const doc = docShown();
  native.setWindowTitle(doc ? `${isDirty(doc) ? '● ' : ''}${doc.name} — MySVGEditor` : `MySVGEditor v${VERSION}`);
}

/** The toolbox's height (dragged on its divider; 0: as tall as it needs). The palette is always as tall as all its colours. */
function applySectionSizes() {
  for (const [id, key] of [['#toolbox', 'toolboxHeight']]) {
    const el = root.querySelector(id);
    if (!el) continue;
    const h = state.settings[key];
    el.style.height = h ? `${h}px` : '';
    el.classList.toggle('sized', Boolean(h));
  }
}

/** A drag on a divider inside a side panel: the section above it gets taller or shorter. */
function dragSideSplit(event, split) {
  const which = split.dataset.sideSplit;
  if (which !== 'toolbox') return;
  const el = root.querySelector('#toolbox');
  const panel = split.closest('.side-panel');
  if (!el || !panel) return;
  event.preventDefault();
  const key = 'toolboxHeight';
  const startY = event.clientY;
  const startH = el.getBoundingClientRect().height;
  const max = Math.max(60, panel.getBoundingClientRect().height * 0.7);
  let height = startH;
  split.classList.add('dragging');
  const move = (e) => { height = Math.round(Math.min(max, Math.max(40, startH + e.clientY - startY))); el.style.height = `${height}px`; el.classList.add('sized'); };
  const up = () => {
    split.classList.remove('dragging');
    globalThis.removeEventListener('pointermove', move);
    globalThis.removeEventListener('pointerup', up);
    if (Math.abs(height - startH) >= 1) updateSettings({ [key]: height }, { quiet: true });
  };
  globalThis.addEventListener('pointermove', move);
  globalThis.addEventListener('pointerup', up);
}

/**
 * The side panels' title bars: icon, name and the fold button at the right. The unfold button is
 * there too: folded, the left panel's title bar is just that button, at the top of its strip.
 */
function renderSideTitles() {
  for (const [side, glyph] of [['left', 'toolsPanel'], ['right', 'colorPanel']]) {
    const bar = root.querySelector(`[data-side-title="${side}"]`);
    if (bar) bar.innerHTML = `${icon(glyph)}<span class="side-title-name">${escapeHtml(t(`panel.${side}Title`))}</span>${foldButton(side, true)}${side === 'left' ? foldButton(side, false) : ''}`;
  }
}

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  const onStart = state.showStart || !activeDoc();
  const home = `<button class="menubar-item menubar-home ${onStart ? 'current' : ''}" data-command="home" title="${escapeHtml(t('tip.home'))}" aria-label="${escapeHtml(t('menu.home'))}" aria-pressed="${onStart}">${icon('home')}<span>${escapeHtml(t('menu.home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  const brand = `<div class="app-brand" data-window-drag title="${escapeHtml(`MySVGEditor v${VERSION}`)}"><img class="app-brand-icon" src="${appIconUrl}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MySVGEditor</span><span class="app-brand-version" data-window-drag>v${escapeHtml(VERSION)}</span></div>`;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : '';
  // The panels: fold and unfold the left, bottom and right panels from the title bar.
  const panelButton = (id) => `<button class="titlebar-button ${commands[id].checked() ? 'active' : ''}" data-command="${id}" aria-pressed="${commands[id].checked()}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(commands[id].label))}">${icon(commands[id].icon)}</button>`;
  const panels = onStart ? '' : `<div class="titlebar-panels" role="group" aria-label="${escapeHtml(t('panel.panels'))}">${['leftPanel', 'bottomPanel', 'rightPanel'].map(panelButton).join('')}</div>`;
  const open = menuKey();
  menubar.innerHTML = brand + home + Object.keys(MENU_ICONS).map((name) => `
    <button class="menubar-item ${open === name ? 'open' : ''}" data-menu="${name}" role="menuitem" aria-haspopup="true" title="${escapeHtml(t(`menu.${name}`))}">${icon(MENU_ICONS[name])}<span>${escapeHtml(t(`menu.${name}`))}</span></button>`).join('')
    + `<div class="menubar-drag" data-window-drag></div>${panels}${controls}`;
}

function openMenubarMenu(name) {
  const button = root.querySelector(`[data-menu="${name}"]`);
  if (!button) return;
  const names = Object.keys(MENU_ICONS);
  showMenu(menus()[name], button, {
    key: name,
    onClose: () => root.querySelectorAll('.menubar-item.open').forEach((el) => el.classList.remove('open')),
    onSide: (direction) => openMenubarMenu(names[(names.indexOf(name) + direction + names.length) % names.length]),
    // The menu window: the pointer moved onto another menu-bar menu.
    onSwitch: (key) => openMenubarMenu(key),
  });
  root.querySelectorAll('.menubar-item.open').forEach((el) => el.classList.remove('open'));
  button.classList.add('open');
}

// ───────────────────────── toolbar

const TOOLBAR = [
  ['new', 'open', 'save', 'exportDialog', 'print'],
  ['undo', 'redo'],
  ['duplicate', 'delete'],
  ['group', 'ungroup', 'raise', 'lower'],
  ['flipH', 'flipV', 'rotateCCW', 'rotateCW', 'alignMenu'],
  ['union', 'difference', 'intersection', 'toPath'],
  ['zoom', 'fitPage', 'splitView'],
  ['toggleGrid', 'toggleGuides', 'toggleRulers', 'snapSplit'],
];
const TOOLBAR_RIGHT = ['themeSplit', 'language', 'settings', 'about'];

function toolbarAnchor(id) {
  return root.querySelector(`#toolbar [data-command="${id}"]`) ?? root.querySelector('#toolbar');
}

function renderToolbar() {
  const toolbar = root.querySelector('#toolbar');
  const plain = (id, extra = '') => {
    const command = commands[id];
    const glyph = id === 'language' ? switchFlag(lang()) : icon(command.icon);
    return `<button class="tool-button ${extra}" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(command.label))}">${glyph}</button>`;
  };
  const button = (id) => {
    if (id === 'zoom') {
      return `<span class="stepper toolbar-zoom" title="${escapeHtml(t('tip.zoom'))}">
        <button class="tool-button stepper-button-tool" data-command="zoomOut" title="${escapeHtml(commandTip('zoomOut'))}" aria-label="${escapeHtml(t('action.zoomOut'))}">${icon('minus')}</button>
        <input class="stepper-value" id="zoom-value" type="text" inputmode="numeric" value="" title="${escapeHtml(t('tip.zoom'))}" aria-label="${escapeHtml(t('tip.zoom'))}" />
        <button class="tool-button stepper-button-tool" data-command="zoomIn" title="${escapeHtml(commandTip('zoomIn'))}" aria-label="${escapeHtml(t('action.zoomIn'))}">${icon('plus')}</button>
      </span>`;
    }
    if (id === 'snapSplit') return `<span class="split-button">${plain('toggleSnap')}<button class="tool-button split-arrow" data-command="snapMenu" title="${escapeHtml(commandTip('snapMenu'))}" aria-label="${escapeHtml(t('action.snapMenu'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    if (id === 'themeSplit') return `<span class="split-button">${plain('theme')}<button class="tool-button split-arrow" data-command="themeMenu" title="${escapeHtml(commandTip('themeMenu'))}" aria-label="${escapeHtml(t('action.themeChoose'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    return plain(id);
  };
  toolbar.innerHTML = `<div class="toolbar-inner">
    <div class="toolbar-left">${TOOLBAR.map((group) => `<div class="tool-group">${group.map(button).join('')}</div>`).join('<span class="tool-sep" aria-hidden="true"></span>')}</div>
    <span class="grow"></span>
    <div class="toolbar-right tool-group">${TOOLBAR_RIGHT.map(button).join('')}</div>
  </div>`;
  renderToolbarState();
  updateMinimumWidth();
}

function renderToolbarState() {
  for (const element of root.querySelectorAll('#toolbar [data-command], #context-bar [data-command], #toolbox [data-command], #menubar .titlebar-panels [data-command]')) {
    const id = element.dataset.command;
    if (!commands[id]) continue;
    element.disabled = !commandEnabled(id);
    const checked = commands[id]?.checked?.();
    element.classList.toggle('active', Boolean(checked));
    if (checked !== undefined) element.setAttribute('aria-pressed', String(Boolean(checked)));
  }
  renderZoom();
}

function renderZoom() {
  const input = root.querySelector('#zoom-value');
  const doc = docShown();
  if (input && document.activeElement !== input) input.value = doc ? `${fmt(doc.view.zoom * 100, doc.view.zoom < 0.1 ? 1 : 0)}%` : '—';
  const status = root.querySelector('[data-status-zoom]');
  if (status && doc && document.activeElement !== status) status.value = `${fmt(doc.view.zoom * 100, 0)}%`;
}

/** The window can never be so narrow that toolbar buttons or menus are hidden. */
function updateMinimumWidth() {
  requestAnimationFrame(() => {
    const left = root.querySelector('.toolbar-left');
    const right = root.querySelector('.toolbar-right');
    const toolbar = root.querySelector('#toolbar');
    if (!left || !right) return;
    const style = getComputedStyle(toolbar);
    const menusWidth = [...root.querySelectorAll('.app-brand, #menubar > .menubar-item, .menubar-sep, .window-controls')].reduce((sum, el) => sum + el.offsetWidth + 2, 60);
    const width = Math.ceil(Math.max(menusWidth, left.scrollWidth + right.scrollWidth + 24 + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 2));
    if (Math.abs(width - state.minWidth) < 1) return;
    state.minWidth = width;
    document.documentElement.style.setProperty('--min-width', `${width}px`);
    native.setMinimumSize(width, 640);
  });
}

// ───────────────────────── toolbox, tool options, palette

const TOOLBOX = [['select', 'node'], ['rect', 'ellipse', 'star', 'spiral', 'line', 'shape', 'arc', 'table', 'connector'], ['pen', 'pencil', 'brush', 'text'], ['gradient', 'dropper', 'bucket', 'spray', 'eraser', 'knife'], ['measure', 'zoom', 'hand']];

function renderToolbox() {
  const box = root.querySelector('#toolbox');
  if (!box) return;
  box.innerHTML = `<div class="side-strip-head">${icon('selectTool')}<span>${escapeHtml(t('panel.toolbox'))}</span></div>` + TOOLBOX.map((group) => `<div class="toolbox-group">${group.map((id) => `<button class="toolbox-button" data-command="tool-${id}" data-tool="${id}" title="${escapeHtml(`${t(`tool.${id}`)} (${keyLabel(TOOL_KEYS[id])})\n${t(`toolTip.${id}`)}`)}" aria-label="${escapeHtml(t(`tool.${id}`))}">${icon(TOOL_ICONS[id])}</button>`).join('')}</div>`).join('');
  renderToolboxState();
}

function renderToolboxState() {
  for (const b of root.querySelectorAll('#toolbox [data-tool]')) {
    const on = b.dataset.tool === state.settings.tool;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  }
}

function setTool(id) {
  if (textEditor) finishTextEdit(true);
  if (state.settings.tool === id) { canvas.setTool(toolById(id)); renderContextBar(); return; }
  state.settings = { ...state.settings, tool: id };
  storeSettings(store, state.settings);
  canvas.setTool(toolById(id));
  renderToolboxState();
  renderContextBar();
  renderStatus();
}

const opt = (tool) => ({ ...TOOL_DEFAULTS[tool], ...state.settings.toolOptions[tool] });
const ctxLabel = (glyph, text) => `<span class="ctx-label">${icon(glyph)}<span>${escapeHtml(text)}</span></span>`;
const ctxStepper = (tool, key, value, min, max, step, unit = '') => `<span class="ctx-field">${stepper(`data-tool-option="${tool}:${key}"`, value, min, max, step, unit)}</span>`;
const ctxToggle = (tool, key, on, glyph, label) => `<button class="tool-button ${on ? 'active' : ''}" data-tool-toggle="${tool}:${key}" title="${escapeHtml(label)}" aria-pressed="${on}">${icon(glyph)}</button>`;
const ctxCmd = (id) => `<button class="tool-button" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(commands[id].label))}">${icon(commands[id].icon)}</button>`;
const ctxSep = '<span class="tool-sep" aria-hidden="true"></span>';

/** The tool bar above the canvas: the options of the current tool (and, for the selector, the selection's box). */
function renderContextBar() {
  const bar = root.querySelector('#context-bar');
  if (!bar) return;
  const focused = document.activeElement && bar.contains(document.activeElement) ? document.activeElement.dataset.toolOption ?? document.activeElement.dataset.ctxGeom : null;
  const tool = state.settings.tool;
  const parts = [`<span class="ctx-tool">${icon(TOOL_ICONS[tool])}<b>${escapeHtml(t(`tool.${tool}`))}</b></span>`];
  const doc = docShown();
  if (tool === 'select' || tool === 'gradient' || tool === 'dropper') {
    const box = doc && hasSel() ? canvas.selectionBounds() : null;
    const dis = !box;
    const g = (k, label, value, glyph) => `${ctxLabel(glyph, label)}<span class="ctx-field">${stepper(`data-ctx-geom="${k}"`, box ? fmt(value, 2) : '', -1e6, 1e6, 1, 'px', { disabled: dis })}</span>`;
    parts.push(g('x', 'X', box?.x, 'xIcon'), g('y', 'Y', box?.y, 'yIcon'), g('w', t('field.w'), box?.width, 'widthIcon'), `<button class="tool-button ${state.lockRatio ? 'active' : ''}" data-ctx-lock title="${escapeHtml(t('props.lockRatio'))}" aria-pressed="${state.lockRatio}">${icon(state.lockRatio ? 'lock' : 'unlock')}</button>`, g('h', t('field.h'), box?.height, 'heightIcon'));
    parts.push(ctxSep, ctxCmd('rotateCCW'), ctxCmd('rotateCW'), ctxCmd('flipH'), ctxCmd('flipV'), ctxSep, ctxCmd('raiseTop'), ctxCmd('raise'), ctxCmd('lower'), ctxCmd('lowerBottom'));
    if (tool === 'gradient') parts.push(ctxSep, `<span class="segmented"><button class="seg-button ${gradientTool.prop !== 'stroke' ? 'active' : ''}" data-gradient-target="fill" title="${escapeHtml(t('props.fill'))}">${icon('fill')}</button><button class="seg-button ${gradientTool.prop === 'stroke' ? 'active' : ''}" data-gradient-target="stroke" title="${escapeHtml(t('props.strokePaint'))}">${icon('stroke')}</button></span>`);
  } else if (tool === 'node') {
    const info = nodeTool.info?.() ?? { picked: 0, total: 0 };
    parts.push(`<span class="ctx-note">${escapeHtml(t('node.count', { picked: info.picked, total: info.total }))}</span>`, ctxSep);
    for (const [id, glyph] of [['corner', 'nodeCorner'], ['smooth', 'nodeSmooth'], ['symmetric', 'nodeSymmetric'], ['auto', 'nodeAuto']]) parts.push(`<button class="tool-button" data-node-cmd="${id}" title="${escapeHtml(t(`node.${id}`))}" ${info.picked ? '' : 'disabled'}>${icon(glyph)}</button>`);
    parts.push(ctxSep);
    for (const [id, glyph] of [['line', 'segLine'], ['curve', 'segCurve'], ['add', 'nodeAdd'], ['delete', 'nodeDelete'], ['join', 'nodeJoin'], ['break', 'nodeBreak'], ['close', 'pathClose']]) parts.push(`<button class="tool-button" data-node-cmd="${id}" title="${escapeHtml(t(`node.${id}`))}" ${info.picked ? '' : 'disabled'}>${icon(glyph)}</button>`);
    parts.push(ctxSep, ctxCmd('toPath'), ctxCmd('simplify'), ctxCmd('reversePath'));
  } else if (tool === 'rect') {
    const o = opt('rect');
    parts.push(ctxLabel('cornerRadius', t('rect.rx')), ctxStepper('rect', 'rx', o.rx, 0, 10000, 1, 'px'), ctxLabel('cornerRadius', t('rect.ry')), ctxStepper('rect', 'ry', o.ry, 0, 10000, 1, 'px'));
    parts.push(`<span class="ctx-note">${escapeHtml(t('hint.shape'))}</span>`);
  } else if (tool === 'ellipse' || tool === 'line') {
    parts.push(`<span class="ctx-note">${escapeHtml(t(tool === 'line' ? 'hint.line' : 'hint.ellipse'))}</span>`);
  } else if (tool === 'star') {
    const o = opt('star');
    parts.push(`<span class="segmented"><button class="seg-button ${!o.star ? 'active' : ''}" data-tool-set="star:star:false" title="${escapeHtml(t('star.polygon'))}">${icon('polygonIcon')}</button><button class="seg-button ${o.star ? 'active' : ''}" data-tool-set="star:star:true" title="${escapeHtml(t('star.star'))}">${icon('starTool')}</button></span>`);
    parts.push(ctxLabel('cornersIcon', t('star.corners')), ctxStepper('star', 'corners', o.corners, 3, 100, 1));
    if (o.star) parts.push(ctxLabel('ratioIcon', t('star.ratio')), ctxStepper('star', 'ratio', fmt(o.ratio, 2), 0.01, 1, 0.05));
    parts.push(ctxLabel('cornerRadius', t('star.rounding')), ctxStepper('star', 'rounding', o.rounding, 0, 100, 5, '%'));
  } else if (tool === 'shape') {
    const o = opt('shape');
    parts.push(`<button class="tool-button wide ctx-shape-pick" data-shape-menu title="${escapeHtml(t('shape.choose'))}" aria-haspopup="true">${shapePreview(o.kind)}<span>${escapeHtml(t(`shape.${o.kind}`))}</span>${icon('chevronDown', 'icon tiny')}</button>`);
    parts.push(`<span class="ctx-shapes">${SHAPE_IDS.slice(0, 10).map((id) => `<button class="tool-button ${o.kind === id ? 'active' : ''}" data-tool-set="shape:kind:${id}" title="${escapeHtml(t(`shape.${id}`))}" aria-pressed="${o.kind === id}">${shapePreview(id)}</button>`).join('')}</span>`);
    parts.push(`<span class="ctx-note">${escapeHtml(t('hint.shape'))}</span>`);
  } else if (tool === 'arc') {
    const o = opt('arc');
    parts.push(`<span class="segmented">${[['pie', 'arcTool'], ['chord', 'chordIcon'], ['arc', 'arcOpenIcon']].map(([v, g]) => `<button class="seg-button ${o.kind === v ? 'active' : ''}" data-tool-set="arc:kind:${v}" title="${escapeHtml(t(`arc.${v}`))}">${icon(g)}</button>`).join('')}</span>`);
    parts.push(ctxLabel('rotateCW', t('arc.start')), ctxStepper('arc', 'start', o.start, -360, 360, 15, '°'), ctxLabel('rotateCCW', t('arc.end')), ctxStepper('arc', 'end', o.end, -360, 360, 15, '°'));
  } else if (tool === 'table') {
    const o = opt('table');
    parts.push(ctxLabel('tableRows', t('table.rows')), ctxStepper('table', 'rows', o.rows, 1, 50, 1), ctxLabel('tableCols', t('table.cols')), ctxStepper('table', 'cols', o.cols, 1, 50, 1), `<span class="ctx-note">${escapeHtml(t('hint.shape'))}</span>`);
  } else if (tool === 'connector') {
    const o = opt('connector');
    parts.push(`<span class="segmented">${[['straight', 'lineTool'], ['elbow', 'elbowIcon'], ['curve', 'segCurve']].map(([v, g]) => `<button class="seg-button ${o.style === v ? 'active' : ''}" data-tool-set="connector:style:${v}" title="${escapeHtml(t(`connector.${v}`))}">${icon(g)}</button>`).join('')}</span>`, ctxToggle('connector', 'arrow', o.arrow, 'arrowEnd', t('connector.arrow')), `<span class="ctx-note">${escapeHtml(t('hint.connector'))}</span>`);
  } else if (tool === 'spiral') {
    const o = opt('spiral');
    parts.push(ctxLabel('spiralTool', t('spiral.turns')), ctxStepper('spiral', 'turns', o.turns, 0.5, 50, 0.5), ctxLabel('ratioIcon', t('spiral.divergence')), ctxStepper('spiral', 'divergence', o.divergence, 0.2, 5, 0.1), ctxLabel('target', t('spiral.inner')), ctxStepper('spiral', 'inner', o.inner, 0, 90, 5, '%'));
  } else if (tool === 'pen') {
    const o = opt('pen');
    parts.push(`<span class="segmented"><button class="seg-button ${o.mode === 'bezier' ? 'active' : ''}" data-tool-set="pen:mode:bezier" title="${escapeHtml(t('pen.bezier'))}">${icon('penTool')}</button><button class="seg-button ${o.mode === 'polyline' ? 'active' : ''}" data-tool-set="pen:mode:polyline" title="${escapeHtml(t('pen.polyline'))}">${icon('polylineIcon')}</button></span>`, `<span class="ctx-note">${escapeHtml(t('hint.pen'))}</span>`);
  } else if (tool === 'pencil') {
    const o = opt('pencil');
    parts.push(ctxLabel('pathSmooth', t('pencil.smoothing')), ctxStepper('pencil', 'smoothing', o.smoothing, 0, 100, 5, '%'), ctxToggle('pencil', 'autoClose', o.autoClose, 'pathClose', t('pencil.autoClose')));
  } else if (tool === 'brush') {
    const o = opt('brush');
    parts.push(ctxLabel('strokeWidth', t('brush.width')), ctxStepper('brush', 'width', o.width, 1, 200, 1, 'px'), ctxLabel('rotateCW', t('brush.angle')), ctxStepper('brush', 'angle', o.angle, -90, 90, 5, '°'), ctxLabel('lock', t('brush.fixation')), ctxStepper('brush', 'fixation', o.fixation, 0, 100, 10, '%'), ctxLabel('speed', t('brush.thinning')), ctxStepper('brush', 'thinning', o.thinning, 0, 100, 10, '%'));
  } else if (tool === 'text') {
    const o = opt('text');
    parts.push(ctxLabel('font', t('text.font')), `<span class="ctx-field"><input type="text" class="ctx-text" list="ctx-font-list" data-tool-text="text:fontFamily" value="${escapeHtml(o.fontFamily)}"/><datalist id="ctx-font-list">${[...new Set([...state.fonts, 'Arial', 'Georgia', 'Times New Roman', 'Courier New', 'Verdana', 'Impact', 'Malgun Gothic', 'Noto Sans KR'])].map((f) => `<option value="${escapeHtml(f)}"></option>`).join('')}</datalist></span>`, ctxLabel('fontSizeUp', t('text.size')), ctxStepper('text', 'fontSize', o.fontSize, 1, 1000, 2, 'px'));
    parts.push(ctxToggle('text', 'bold', o.fontWeight === 'bold', 'bold', t('text.bold')), ctxToggle('text', 'italic', o.fontStyle === 'italic', 'italic', t('text.italic')));
    parts.push(`<span class="segmented">${[['start', 'textLeft'], ['middle', 'textCenter'], ['end', 'textRight']].map(([v, g]) => `<button class="seg-button ${o.textAnchor === v ? 'active' : ''}" data-tool-set="text:textAnchor:${v}" title="${escapeHtml(t(`text.${v}`))}">${icon(g)}</button>`).join('')}</span>`);
  } else if (tool === 'spray') {
    const o = opt('spray');
    parts.push(ctxLabel('target', t('spray.radius')), ctxStepper('spray', 'radius', o.radius, 5, 500, 5, 'px'), ctxLabel('duplicate', t('spray.amount')), ctxStepper('spray', 'amount', o.amount, 1, 20, 1), ctxLabel('scaleIcon', t('spray.scale')), ctxStepper('spray', 'scaleJitter', o.scaleJitter, 0, 100, 10, '%'), ctxLabel('rotateCW', t('spray.rotate')), ctxStepper('spray', 'rotateJitter', o.rotateJitter, 0, 180, 15, '°'));
  } else if (tool === 'knife') {
    parts.push(`<span class="ctx-note">${escapeHtml(t('hint.knife'))}</span>`);
  } else if (tool === 'measure') {
    const m = state.measure;
    parts.push(`<span class="ctx-note">${escapeHtml(m ? t('measure.result', { length: fmt(m.length, 2), angle: fmt(m.angle, 1), dx: fmt(m.dx, 2), dy: fmt(m.dy, 2) }) : t('hint.measure'))}</span>`);
  } else {
    parts.push(`<span class="ctx-note">${escapeHtml(t(`toolTip.${tool}`))}</span>`);
  }
  if (doc?.context && !isLayer(doc.context)) parts.push(ctxSep, `<span class="ctx-context">${icon('enterGroup')}<span>${escapeHtml(t('group.inside', { name: displayName(doc.context) }))}</span></span>`, ctxCmd('exitGroup'));
  bar.innerHTML = parts.join('');
  renderToolbarState();
  if (focused) {
    const el = bar.querySelector(`[data-tool-option="${focused}"], [data-ctx-geom="${focused}"]`);
    if (el) { el.focus(); el.select?.(); }
  }
}

function renderPalette() {
  const bar = root.querySelector('#palette-bar');
  if (!bar) return;
  const swatch = (c) => `<button class="pal" data-pal="${c}" style="--c:${c}" title="${escapeHtml(`${c}\n${t('swatch.tip')}`)}"></button>`;
  // First "+": any colour from the system's colour chooser (it joins the palette); then "none",
  // the user's own colours and the standard palette.
  const value = /^#[0-9a-f]{6}$/i.test(state.settings.defaultFill) ? state.settings.defaultFill : '#3b82f6';
  const custom = `<label class="pal-custom-button" title="${escapeHtml(t('palette.customTip'))}"><span class="pal pal-custom" aria-hidden="true">${icon('plus')}</span><span class="pal-custom-name">${escapeHtml(t('palette.custom'))}</span><input type="color" class="pal-picker" data-pal-picker value="${escapeHtml(value)}" aria-label="${escapeHtml(t('palette.custom'))}"/></label>`;
  const mine = state.settings.swatches;
  // The user's own row: the chooser and the colours picked before (kept between runs), apart from the standard palette.
  const ownRow = `<div class="pal-own-row">${custom}${mine.length ? mine.map((c) => swatch(c).replace('class="pal"', 'class="pal own"')).join('') : `<small class="pal-own-empty">${escapeHtml(t('palette.ownEmpty'))}</small>`}</div>`;
  bar.innerHTML = `<div class="side-strip-head">${icon('swatches')}<span>${escapeHtml(t('panel.palette'))}</span><small title="${escapeHtml(t('palette.hint'))}">${escapeHtml(t('palette.hint'))}</small></div>${ownRow}<div class="pal-grid"><button class="pal none" data-pal="none" title="${escapeHtml(`${t('paint.none')}\n${t('swatch.tip')}`)}"></button>${PALETTE.map(swatch).join('')}</div>`;
}

/** A colour from the system chooser: applied like a palette click, and kept at the front of the palette. */
let pickerStroke = false;
function pickCustomColor(color) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return;
  const lower = color.toLowerCase();
  updateSettings({ swatches: [lower, ...state.settings.swatches.filter((c) => c.toLowerCase() !== lower)].slice(0, 24) }, { quiet: true });
  renderPalette();
  paletteColor(lower, pickerStroke);
}

// ───────────────────────── tabs

function renderTabs() {
  const tabs = root.querySelector('#tabs');
  const active = activeDoc();
  tabs.hidden = state.showStart || !active;
  if (tabs.hidden) { tabs.innerHTML = ''; return; }
  const scroll = tabs.querySelector('.tab-strip')?.scrollLeft ?? 0;
  tabs.innerHTML = `
    <div class="tab-strip"><div class="tab-list" role="tablist" aria-label="${escapeHtml(t('tabs.documents'))}">
      ${state.docs.map((doc) => `<div class="tab ${doc.id === state.activeId ? 'active' : ''} ${isDirty(doc) ? 'dirty' : ''}" role="tab" aria-selected="${doc.id === state.activeId}" data-tab="${doc.id}" title="${escapeHtml(doc.path ?? doc.name)}${isDirty(doc) ? ` (${escapeHtml(t('status.modified'))})` : ''}">${icon('svgFile')}<span class="tab-name">${escapeHtml(doc.name)}</span><span class="tab-dirty">●</span><button class="tab-close" data-tab-close="${doc.id}" title="${escapeHtml(t('action.closeTab'))}" aria-label="${escapeHtml(t('action.closeTab'))}">${icon('close')}</button></div>`).join('')}
    </div></div>
    <button class="tab-add" data-tab-add title="${escapeHtml(t('tip.newTab'))}" aria-label="${escapeHtml(t('tip.newTab'))}">${icon('plus')}</button>
    <div class="tab-nav">
      <button class="tab-scroll" data-tab-scroll="-1" title="${escapeHtml(t('tabs.left'))}" aria-label="${escapeHtml(t('tabs.left'))}">${icon('chevronLeft')}</button>
      <button class="tab-scroll" data-tab-scroll="1" title="${escapeHtml(t('tabs.right'))}" aria-label="${escapeHtml(t('tabs.right'))}">${icon('chevronRight')}</button>
    </div>`;
  const strip = tabs.querySelector('.tab-strip');
  strip.scrollLeft = scroll;
  updateTabNav();
  const tab = strip.querySelector('.tab.active');
  if (tab && renderTabs.shown !== state.activeId) {
    renderTabs.shown = state.activeId;
    if (tab.offsetLeft < strip.scrollLeft) strip.scrollLeft = tab.offsetLeft;
    else if (tab.offsetLeft + tab.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = tab.offsetLeft + tab.offsetWidth - strip.clientWidth;
    updateTabNav();
  }
}

function updateTabNav() {
  const tabs = root.querySelector('#tabs');
  const strip = tabs?.querySelector('.tab-strip');
  if (!strip) return;
  tabs.classList.toggle('overflow', strip.scrollWidth > strip.clientWidth + 1);
  const [left, right] = tabs.querySelectorAll('.tab-scroll');
  left.disabled = strip.scrollLeft <= 0;
  right.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
}

function refreshTabState(doc) {
  for (const el of root.querySelectorAll(`[data-tab="${doc.id}"]`)) el.classList.toggle('dirty', isDirty(doc));
  updateTitle();
}

function tabMenu(doc, point) {
  showMenu([
    { label: t('action.closeTab'), icon: 'closeTab', run: () => closeDocument(doc) },
    { label: t('tabs.closeOthers'), icon: 'closeAll', disabled: state.docs.length < 2, run: () => closeOthers(doc) },
    { label: t('tabs.closeRight'), icon: 'chevronRight', disabled: state.docs.indexOf(doc) === state.docs.length - 1, run: () => closeRight(doc) },
    { label: t('action.closeAll'), icon: 'closeAll', run: () => closeAll() },
    'sep',
    { label: t('action.save'), icon: 'save', run: () => saveDocument(doc) },
    { label: t('action.saveAs'), icon: 'saveAs', run: () => saveDocument(doc, { as: true }) },
    { label: t('tabs.rename'), icon: 'edit', disabled: Boolean(doc.path) && !doc.web, run: () => renameUntitled(doc) },
    'sep',
    { label: t('tabs.copyPath'), icon: 'copy', disabled: !doc.path || doc.web, run: () => copyText(doc.path).then(() => notify('success', t('notice.copied'))) },
    { label: t('tabs.openFolder'), icon: 'folderOpen', disabled: !doc.path || doc.web || !desktop, run: () => native.openExternal(dirName(doc.path)).catch(showError) },
    { label: t('tabs.revealInExplorer'), icon: 'explorer', disabled: !doc.path || doc.web || !desktop, run: () => revealInExplorer(doc.path) },
  ], point);
}

// ───────────────────────── panels

function rememberFocus(host) {
  const el = document.activeElement;
  if (!el || !host.contains(el) || !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) return null;
  const attrs = [...el.attributes].filter((a) => a.name.startsWith('data-')).map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('');
  return attrs ? { selector: `${el.tagName.toLowerCase()}${attrs}`, start: el.selectionStart, end: el.selectionEnd } : null;
}

function restoreFocus(host, memo) {
  if (!memo) return;
  const el = host.querySelector(memo.selector);
  if (!el) return;
  el.focus({ preventScroll: true });
  try { if (memo.start !== null && memo.start !== undefined) el.setSelectionRange(memo.start, memo.end); } catch { /* not text */ }
}

function renderLeftPanel() { const host = root.querySelector('#left-panel-body'); if (host) { const memo = rememberFocus(host); renderLeft(appApi, host); restoreFocus(host, memo); } }
function renderRightPanel() { const host = root.querySelector('#right-panel-body'); if (host) { const memo = rememberFocus(host); renderRight(appApi, host); restoreFocus(host, memo); } }
function renderSplitPane() { const host = root.querySelector('#split-source'); if (host) renderSplitSource(appApi, host); }
/** Is the source editor on screen (the split view's right pane or the bottom panel's source tab)? */
function sourceVisible() { const s = state.settings; return Boolean(s.splitView) || (s.bottomOpen && s.bottomTab === 'source'); }
function renderBottomPanel() { const host = root.querySelector('#bottom-panel'); if (host) renderBottom(appApi, host); }

function openPanelTab(side, tab) {
  updateSettings({ [`${side}Open`]: true, [`${side}Tab`]: tab });
}

let selectionTimer = 0;
function onSelectionChanged() {
  renderToolbarState();
  renderContextBar();
  renderStatus();
  clearTimeout(selectionTimer);
  // The panels follow a moment later (a band selection of hundreds of objects stays smooth).
  selectionTimer = setTimeout(() => {
    renderRightPanel();
    if (state.settings.leftTab === 'objects' || state.settings.leftTab === 'layers') {
      const doc = activeDoc();
      const first = doc?.selection[0];
      if (first) {
        const layer = layerOf(first, doc.svg);
        if (layer && layer !== doc.layer) doc.layer = layer;
        // Open the tree down to the selected element.
        for (let e = first.parentElement; e && e !== doc.svg; e = e.parentElement) {
          if (isLayer(e)) state.treeOpen.closed.delete(e.id || null); else state.treeOpen.open.add(e.id || null);
        }
      }
      renderLeftPanel();
    }
    if (sourceVisible() && !source.hasFocus()) revealInSource();
  }, 60);
}

// ───────────────────────── status bar

function renderPointer() {
  const el = root.querySelector('[data-status-pointer]');
  if (!el) return;
  const p = state.pointer;
  el.textContent = p ? `X ${fmt(p.x, 1)}  Y ${fmt(p.y, 1)}` : 'X —  Y —';
}

function selectionDescription(doc) {
  const s = doc.selection.filter((el) => el.isConnected);
  if (!s.length) return t('status.nothing');
  if (s.length === 1) {
    const el = s[0];
    const layer = layerOf(el, doc.svg);
    return t('status.one', { kind: t(`tag.${el.localName}`, null, el.localName), name: displayName(el), layer: layer ? labelOf(layer) || layer.id : t('status.root') });
  }
  return t('status.selected', { n: s.length });
}

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const doc = docShown();
  const notice = state.notice ? `<span class="status-notice ${state.notice.kind}">${icon(state.notice.kind === 'error' ? 'error' : state.notice.kind === 'success' ? 'check' : 'info')}<span>${escapeHtml(state.notice.text)}</span></span>` : '<span class="status-notice"></span>';
  if (!doc) {
    bar.innerHTML = `<span class="status-item">${icon('home')}<span>${escapeHtml(t('status.start'))}</span></span><span class="status-item">${icon('file')}<span>${escapeHtml(t('status.openDocs', { n: state.docs.length }))}</span></span>${notice}<span class="status-item clock">${icon('globe')}<span>${escapeHtml(desktop ? t('status.desktop') : t('status.web'))}</span></span>`;
    return;
  }
  const s = doc.selection.filter((el) => el.isConnected);
  const first = s[0];
  const fill = first ? paintOf(first, 'fill', doc.svg) : null;
  const stroke = first ? paintOf(first, 'stroke', doc.svg) : null;
  const chip = (p, def) => {
    const v = p ? (p.type === 'color' ? p.color : p.type === 'none' ? 'none' : p.type === 'unset' ? '' : 'url') : def;
    return `<i class="paint-chip ${v === 'none' ? 'none' : v === 'url' ? 'grad' : ''}" style="${v && v !== 'none' && v !== 'url' ? `--c:${v}` : ''}"></i>`;
  };
  const size = docSize(doc.svg);
  const problems = state.problems.length ? `<button class="status-item ${state.problems.some((p) => p.severity === 'error') ? 'warn' : ''}" data-command="problems" title="${escapeHtml(t('panel.problems'))}">${icon('problems')}<span>${state.problems.length}</span></button>` : '';
  const dirty = isDirty(doc);
  bar.innerHTML = `
    <span class="status-item">${icon(TOOL_ICONS[state.settings.tool])}<span>${escapeHtml(t(`tool.${state.settings.tool}`))}</span></span>
    <button class="status-item paint-status" data-command="propsPanel" title="${escapeHtml(t('status.paintTip'))}"><span class="paint-pair">${chip(fill, state.settings.defaultFill)}${chip(stroke, state.settings.defaultStroke)}</span><span>${escapeHtml(selectionDescription(doc))}</span></button>
    ${problems}
    ${notice}
    <span class="status-item mono" data-status-pointer title="${escapeHtml(t('status.pointer'))}">X —  Y —</span>
    <span class="status-item" title="${escapeHtml(t('status.layerTip'))}">${icon('layers')}<span>${escapeHtml(doc.layer ? labelOf(doc.layer) || doc.layer.id : t('status.root'))}</span></span>
    <span class="status-item ${dirty ? 'modified' : 'saved'}">${icon(dirty ? 'edit' : 'check')}<span>${escapeHtml(dirty ? t('status.modified') : doc.path ? t('status.saved') : t('status.new'))}</span></span>
    <span class="stepper status-zoom" title="${escapeHtml(t('tip.zoom'))}"><button class="stepper-button" data-command="zoomOut" aria-label="${escapeHtml(t('action.zoomOut'))}">${icon('minus')}</button><input class="stepper-value" data-status-zoom value="${fmt(doc.view.zoom * 100, 0)}%"/><button class="stepper-button" data-command="zoomIn" aria-label="${escapeHtml(t('action.zoomIn'))}">${icon('plus')}</button></span>
    <button class="status-item clock" data-command="docProps" title="${escapeHtml(t('action.docProps'))}">${icon('pageA4')}<span>${escapeHtml(`${fmt(size.width, 2)} × ${fmt(size.height, 2)} ${size.unit}`)}</span></button>`;
  renderPointer();
}

// ───────────────────────── problems

let problemsTimer = 0;
function scheduleProblems(delay = 700) {
  clearTimeout(problemsTimer);
  problemsTimer = setTimeout(computeProblems, delay);
}

/** Checks the drawing: broken references, repeated ids, pictures that will not export, invisible or empty objects. */
function computeProblems() {
  const doc = docShown();
  if (!doc) { publishProblems([]); return; }
  // The Rust core checks the text (repeated ids, broken references, outside pictures, empty groups and
  // texts); the page adds what needs computed styles and geometry (invisible and zero-size shapes).
  const svg = doc.svg;
  const all = [svg, ...svg.querySelectorAll('*')];
  const found = core('check', { text: new XMLSerializer().serializeToString(svg) });
  const out = found.map((p) => ({ severity: p.severity, code: p.code, params: p.params, el: p.index == null ? undefined : all[p.index] }));
  const head = out.filter((p) => !['emptyGroup', 'emptyText'].includes(p.code));
  const graphic = out.filter((p) => ['emptyGroup', 'emptyText'].includes(p.code));
  for (const el of allGraphics(svg)) {
    if (head.length + graphic.length > 400) break;
    if (!ops.shapeSegments(el) || effectivelyHidden(el, svg)) continue;
    const f = paintOf(el, 'fill', svg);
    const st = paintOf(el, 'stroke', svg);
    if (f.type === 'none' && (st.type === 'none' || st.type === 'unset')) graphic.push({ severity: 'warning', code: 'invisible', params: { name: displayName(el) }, el });
    const b = ops.docBounds(el, svg);
    if (!b || (b.width < 1e-6 && b.height < 1e-6)) graphic.push({ severity: 'warning', code: 'empty', params: { name: displayName(el) }, el });
  }
  // Problems of drawn objects in document order.
  const order = new Map(all.map((el, i) => [el, i]));
  graphic.sort((a, b) => (order.get(a.el) ?? 0) - (order.get(b.el) ?? 0));
  const list = [...head, ...graphic];
  if (doc.sourceError) list.unshift({ severity: 'error', code: 'sourceParse', params: { message: doc.sourceError.message }, line: doc.sourceError.line });
  publishProblems(list);
}

function publishProblems(out) {
  state.problems = out.map((p) => ({ ...p, where: p.el ? `<${p.el.localName}>${p.el.id ? ` #${p.el.id}` : ''}` : p.line ? t('problem.line', { n: p.line }) : '' }));
  if (state.settings.bottomOpen && state.settings.bottomTab === 'problems') renderBottomPanel();
  renderStatus();
}

// ───────────────────────── documents

function makeDoc({ name, path = null, svg, web = false, handle = null, mtime = 0, format = 'svg' }) {
  const doc = { id: nextId++, name, path, svg, web, handle, mtime, format, history: new History(), savedSerial: 0, view: { zoom: 1, x: 0, y: 0, placed: false }, selection: [], context: null, layer: null };
  return doc;
}

/** Gets a parsed drawing ready to edit: a viewBox (so it scales), a layer to draw into. */
function prepare(svg) {
  if (!svg.getAttribute('viewBox')) {
    const s = docSize(svg);
    svg.setAttribute('viewBox', `0 0 ${fmt(s.width * UNIT_PX[s.unit], 3)} ${fmt(s.height * UNIT_PX[s.unit], 3)}`);
  }
  if (!svg.getAttribute('width') && !svg.getAttribute('height')) {
    const vb = docSize(svg).viewBox;
    svg.setAttribute('width', fmt(vb.width, 3));
    svg.setAttribute('height', fmt(vb.height, 3));
  }
  return svg;
}

function addDocument(doc, { dirty = false } = {}) {
  prepare(doc.svg);
  doc.layer = layersOf(doc.svg).pop() ?? null;
  doc.history.reset(docText(doc));
  doc.savedSerial = dirty ? -1 : doc.history.serial;
  // A blank, untouched first document gives its place to an opened one.
  const first = state.docs[0];
  if (state.docs.length === 1 && !first.path && !isDirty(first) && first.blank && doc.path) state.docs = [];
  state.docs.push(doc);
  activate(doc);
  return doc;
}

function activate(doc) {
  if (!doc) return;
  if (textEditor) finishTextEdit(true);
  state.activeId = doc.id;
  state.showStart = false;
  canvas.setDoc(doc);
  canvas.setTool(toolById(state.settings.tool));
  state.measure = null;
  renderAll();
  syncSource(true);
  scheduleProblems(100);
  requestAnimationFrame(() => canvas.viewport.focus({ preventScroll: true }));
  saveSessionSoon();
}

async function newDocument({ width = state.settings.newWidth, height = state.settings.newHeight, unit = state.settings.newUnit, name = null, content = '', defs = '' } = {}) {
  const svg = parseSvg(newDocumentText({ width, height, unit, layerName: t('layer.defaultName', { n: 1 }), content, defs }));
  const doc = makeDoc({ name: name ?? untitledName(state.docs.map((d) => d.name), t('doc.untitled')), svg });
  doc.blank = !content;
  addDocument(doc);
  log('info', t('notice.newDoc', { name: doc.name }));
  return doc;
}

async function newFromTemplate(id) {
  const tpl = templateById(id);
  if (!tpl) return;
  // A starter layout in the template's units and the user's language (crates/svgcore/src/templates.rs);
  // the blank canvas has none.
  const start = core('templateContent', { id, width: tpl.width, height: tpl.height, lang: lang() });
  const doc = await newDocument({ width: tpl.width, height: tpl.height, unit: tpl.unit, content: start?.body ?? '', defs: start?.defs ?? '' });
  doc.blank = false;
  notify('success', t('notice.newFrom', { name: tpl[lang()][0] }));
}

async function newCustomDialog() {
  const s = state.settings;
  const values = await formDialog({
    title: t('action.newCustom'), icon: 'pageFit', ok: t('action.create'),
    fields: [
      { id: 'width', label: t('field.width'), icon: 'widthIcon', type: 'number', value: s.newWidth, min: 0.01, autofocus: true },
      { id: 'height', label: t('field.height'), icon: 'heightIcon', type: 'number', value: s.newHeight, min: 0.01 },
      { id: 'unit', label: t('field.unit'), icon: 'ruler', type: 'select', value: s.newUnit, options: Object.keys(UNIT_PX).map((u) => [u, u]) },
      { id: 'remember', label: t('field.rememberSize'), icon: 'save', type: 'checkbox', value: true },
    ],
  });
  if (!values || !(values.width > 0) || !(values.height > 0)) return;
  if (values.remember) updateSettings({ newWidth: values.width, newHeight: values.height, newUnit: values.unit }, { quiet: true });
  const doc = await newDocument({ width: values.width, height: values.height, unit: values.unit });
  doc.blank = false;
}

async function openSample(id) {
  const sample = sampleById(id);
  if (!sample) return;
  const existing = state.docs.find((doc) => doc.sample === id);
  if (existing) return activate(existing);
  const doc = makeDoc({ name: sample.file, svg: parseSvg(sample.make()) });
  doc.sample = id;
  addDocument(doc);
  notify('info', t('notice.sample', { name: sample[lang()][0] }));
  return doc;
}

async function pasteAsNew() {
  const text = await readClipboard();
  if (!text || !/<svg[\s>]/i.test(text)) { notify('info', t('notice.clipboardNoSvg')); return; }
  const doc = makeDoc({ name: untitledName(state.docs.map((d) => d.name), t('doc.untitled')), svg: parseSvg(text) });
  addDocument(doc, { dirty: true });
}

async function openWithDialog(directory) {
  const files = await native.chooseFiles(fileLabels(), directory);
  for (const file of files) await openFile(file);
}

async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gzip(text) {
  const stream = new Blob([new TextEncoder().encode(text)]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Opens a file ({ path } on the desktop, { handle } / { file } in the browser): SVG and SVGZ as drawings, pictures as a drawing of the picture. */
async function openFile(file, { quiet = false } = {}) {
  const kind = kindOf(file.path);
  const already = state.docs.find((doc) => doc.path && !doc.web && !file.web && samePath(doc.path, file.path));
  if (already) { activate(already); return already; }
  return withProgress({ title: t('progress.open'), detail: baseName(file.path), icon: 'folderOpen' }, () => openFileNow(file, kind, quiet));
}

async function openFileNow(file, kind, quiet) {
  let doc;
  try {
    if (kind === 'image') {
      const bytes = await native.readBytes(file);
      const href = `data:${IMAGE_TYPES[extOf(file.path)] ?? 'image/png'};base64,${native.toBase64(bytes)}`;
      const size = await imageSize(href);
      const svg = parseSvg(newDocumentText({ width: size.width, height: size.height, unit: 'px', layerName: t('layer.defaultName', { n: 1 }) }));
      const img = create('image', { x: 0, y: 0, width: size.width, height: size.height, id: 'image1' });
      setHref(img, href);
      layersOf(svg)[0].appendChild(img);
      doc = makeDoc({ name: `${stem(file.path)}.svg`, svg });
      addDocument(doc, { dirty: true });
      if (!quiet) notify('success', t('notice.imageOpened', { name: baseName(file.path) }));
      return doc;
    }
    let text;
    let mtime = 0;
    const gz = kind === 'svgz';
    if (gz) text = new TextDecoder().decode(await gunzip(await native.readBytes(file)));
    else {
      const data = await native.readFile(file);
      text = data.text;
      mtime = data.mtime;
    }
    if (!gz && desktop && !file.web && file.path) mtime = (await native.fileStat(file.path).catch(() => null))?.mtime ?? mtime;
    doc = makeDoc({ name: baseName(file.path), path: file.path, svg: parseSvg(text), web: Boolean(file.web), handle: file.handle ?? null, mtime, format: gz ? 'svgz' : 'svg' });
  } catch (error) {
    if (!quiet) await showError(error, t('error.open', { name: baseName(file.path) }));
    if (!file.web) { state.recent = removeRecent(state.recent, file.path); storeRecent(store, state.recent); }
    renderAll();
    return null;
  }
  addDocument(doc);
  remember(doc);
  if (!quiet) notify('success', t('notice.opened', { name: doc.name }));
  return doc;
}

function imageSize(href) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || 100, height: img.naturalHeight || 100 });
    img.onerror = () => resolve({ width: 300, height: 200 });
    img.src = href;
  });
}

function remember(doc) {
  if (!doc.path) return;
  state.recent = addRecent(state.recent, { path: doc.path, web: doc.web || undefined });
  storeRecent(store, state.recent);
  if (!doc.web && dirName(doc.path)) {
    state.recentDirs = addRecent(state.recentDirs, { path: dirName(doc.path) });
    storeRecentDirs(store, state.recentDirs);
  }
}

async function openRecent(path) {
  const item = state.recent.find((entry) => samePath(entry.path, path));
  if (item?.web || !desktop) { notify('info', t('notice.webRecent')); return openWithDialog(); }
  return openFile({ path });
}

async function reloadDocument(doc, ask) {
  if (!doc?.path || doc.web) return;
  if (ask && isDirty(doc)) {
    const answer = await confirmDialog({ title: t('action.reload'), message: t('confirm.reload', { name: doc.name }), yes: t('action.reload'), danger: true, icon: 'reload' });
    if (answer !== 'yes') return;
  }
  const text = doc.format === 'svgz' ? new TextDecoder().decode(await gunzip(await native.readBytes({ path: doc.path }))) : (await native.readFile({ path: doc.path })).text;
  const svg = prepare(parseSvg(text));
  canvas.replaceSvg(svg);
  doc.svg = svg;
  doc.selection = [];
  doc.layer = layersOf(svg).pop() ?? null;
  doc.history.reset(docText(doc));
  doc.savedSerial = doc.history.serial;
  doc.mtime = (await native.fileStat(doc.path).catch(() => null))?.mtime ?? Date.now();
  afterChange(doc);
  notify('success', t('notice.reloaded', { name: doc.name }));
}

/** The text a document is saved as (Inkscape SVG keeps layers and guides; plain SVG does not). */
async function savedText(doc, kind = state.settings.saveFormat) {
  if (kind === 'plain') return exportSvgText(doc.svg, { plain: true, precision: state.settings.precision });
  if (kind === 'optimized') return optimizedText(doc);
  return serializeSvg(doc.svg, { pretty: true });
}

/** Optimized SVG text: on the desktop the Rust side cleans and indents the plain text. */
async function optimizedText(doc) {
  return exportSvgText(doc.svg, { optimize: true, precision: state.settings.precision });
}

async function writeDoc(doc, path, text) {
  if (doc.format === 'svgz' || /\.svgz$/i.test(path)) return native.writeBytes({ ...doc, path }, await gzip(text));
  return native.writeFile({ ...doc, path, encoding: 'utf-8' }, text);
}

/** Saves a document; `as` asks for a new name. Returns true when it was written. */
async function saveDocument(doc, { as = false } = {}) {
  if (!doc) return false;
  if (textEditor) finishTextEdit(true);
  const text = await savedText(doc);
  if (desktop) {
    let path = doc.path;
    if (as || !path) {
      path = await native.chooseSavePath(fileLabels(), doc.path ? doc.path : withExt(doc.name, 'svg'), 'svg');
      if (!path) return false;
    }
    if (!as && doc.mtime && path === doc.path) {
      const stat = await native.fileStat(path).catch(() => null);
      if (stat && stat.mtime > doc.mtime + 1000) {
        const answer = await confirmDialog({ title: t('action.save'), message: t('confirm.overwriteChanged', { name: doc.name }), yes: t('action.overwrite'), danger: true, icon: 'warning' });
        if (answer !== 'yes') return false;
      }
    }
    try {
      const stat = await writeDoc(doc, path, text);
      doc.mtime = stat?.mtime ?? Date.now();
    } catch (error) {
      await showError(error, t('error.save', { name: baseName(path) }));
      return false;
    }
    doc.path = path;
    doc.name = baseName(path);
    doc.format = /\.svgz$/i.test(path) ? 'svgz' : 'svg';
    state.details.delete(path);
    state.explorer.cache.delete(dirName(path));
  } else {
    if (as) doc.handle = null;
    if (!doc.handle) doc.name = withExt(doc.name, doc.format === 'svgz' ? 'svgz' : 'svg');
    let result;
    try {
      result = doc.format === 'svgz' ? await native.writeBytes(doc, await gzip(text)) : await native.writeFile({ ...doc, encoding: 'utf-8' }, text);
    } catch (error) { await showError(error, t('error.save', { name: doc.name })); return false; }
    if (!result) return false;
    doc.web = true;
    if (doc.handle?.name) { doc.name = doc.handle.name; doc.path = doc.handle.name; }
    if (result.downloaded) notify('info', t('notice.downloaded', { name: doc.name }));
  }
  doc.savedSerial = doc.history.serial;
  doc.sample = null;
  doc.blank = false;
  remember(doc);
  refreshTabState(doc);
  renderAll();
  notify('success', t('notice.saved', { name: doc.name }));
  saveSessionSoon();
  return true;
}

/** Saves a copy (Inkscape SVG, plain SVG or optimized SVG) without changing the document's file. */
async function saveCopy(kind) {
  const doc = activeDoc();
  const text = await savedText(doc, kind === 'svg' ? 'inkscape' : kind);
  const suffix = kind === 'optimized' ? '-optimized' : kind === 'plain' ? '-plain' : '-copy';
  const name = `${stem(doc.name)}${suffix}.svg`;
  const path = await native.exportFile(fileLabels(), doc.path && !doc.web ? joinPath(dirName(doc.path), name) : name, 'svg', text);
  if (path) notify('success', t('notice.exported', { name: baseName(path), size: formatSize(new Blob([text]).size) }));
}

async function saveAll() {
  for (const doc of [...state.docs]) if (isDirty(doc)) { activate(doc); if (!(await saveDocument(doc))) return false; }
  return true;
}

async function confirmClose(doc) {
  if (!isDirty(doc)) return true;
  activate(doc);
  const answer = await confirmDialog({
    title: t('confirm.unsavedTitle'), message: t('confirm.unsaved', { name: doc.name }), detail: t('confirm.unsavedDetail'), icon: 'warning',
    yes: t('action.save'), no: t('action.cancel'), extra: { label: t('action.dontSave'), icon: 'trash', danger: true },
  });
  if (answer === 'yes') return saveDocument(doc);
  if (answer === 'extra') doc.discarded = true;
  return answer === 'extra';
}

async function closeDocument(doc) {
  if (!doc || !(await confirmClose(doc))) return false;
  const index = state.docs.indexOf(doc);
  state.docs.splice(index, 1);
  if (state.activeId === doc.id) {
    const next = state.docs[Math.min(index, state.docs.length - 1)];
    if (next) activate(next); else { state.activeId = null; state.showStart = true; canvas.setDoc(null); state.problems = []; renderAll(); }
  } else renderAll();
  saveSessionSoon();
  return true;
}

async function closeOthers(keep) { for (const doc of state.docs.filter((d) => d !== keep)) if (!(await closeDocument(doc))) return; activate(keep); }
async function closeRight(doc) { for (const other of state.docs.slice(state.docs.indexOf(doc) + 1)) if (!(await closeDocument(other))) return; }
async function closeAll() { for (const doc of [...state.docs].reverse()) if (!(await closeDocument(doc))) return false; return true; }

async function renameUntitled(doc) {
  const values = await formDialog({ title: t('tabs.rename'), icon: 'edit', fields: [{ id: 'name', label: t('field.name'), icon: 'file', value: doc.name, autofocus: true }] });
  const name = values?.name?.trim();
  if (!name) return;
  doc.name = /\.svgz?$/i.test(name) ? name : `${name}.svg`;
  renderAll();
}

function openGuide() {
  return native.openGuideWindow(`MySVGEditor — ${t('action.userGuide')}`).catch(showError);
}

// ───────────────────────── session

let sessionTimer = 0;
function saveSessionSoon() {
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(saveSessionNow, 1000);
}

function saveSessionNow() {
  clearTimeout(sessionTimer);
  if (!state.settings.restoreSession) { storeSession(store, { docs: [] }); return; }
  const docs = state.docs.filter((doc) => !doc.sample && !doc.blank && !(doc.discarded && !doc.path)).map((doc) => {
    const dirty = isDirty(doc) && !doc.discarded;
    // Unsaved drawings keep their text (limited so localStorage is not filled up by pictures).
    const text = dirty || !doc.path || doc.web ? docText(doc) : null;
    return { name: doc.name, path: doc.web ? null : doc.path, dirty, text: text && text.length < 1_500_000 ? text : null, format: doc.format };
  }).filter((d) => d.path || d.text);
  try { storeSession(store, { docs, active: Math.max(0, state.docs.indexOf(activeDoc())) }); } catch { /* quota */ }
}

async function restoreSession() {
  const session = loadSession(store);
  if (!session?.docs?.length || !state.settings.restoreSession) return false;
  for (const entry of session.docs) {
    try {
      if (entry.text && (entry.dirty || !entry.path || !desktop)) {
        const doc = makeDoc({ name: entry.name ?? untitledName(state.docs.map((d) => d.name), t('doc.untitled')), path: desktop ? entry.path ?? null : null, svg: parseSvg(entry.text), format: entry.format ?? 'svg' });
        addDocument(doc, { dirty: Boolean(entry.dirty) });
        if (doc.path) doc.mtime = (await native.fileStat(doc.path).catch(() => null))?.mtime ?? 0;
      } else if (entry.path && desktop) await openFile({ path: entry.path }, { quiet: true });
    } catch { /* a broken entry is skipped */ }
  }
  const active = state.docs[Math.min(session.active ?? 0, state.docs.length - 1)];
  if (active) activate(active);
  return state.docs.length > 0;
}

// ───────────────────────── drawing: new elements, the current layer, groups

/** Where new objects go: the entered group, else the current layer (made when there is none). */
function container() {
  const doc = activeDoc();
  if (doc.context && doc.context.isConnected && !isHidden(doc.context)) return doc.context;
  if (!doc.layer || !doc.layer.isConnected) doc.layer = layersOf(doc.svg).pop() ?? ensureLayer(doc.svg, t('layer.defaultName', { n: 1 }));
  return doc.layer;
}

const containerMatrix = () => ops.docMatrix(container(), activeDoc().svg);

/** A new element in the current layer with the default style for its kind (shape, line, text, brush). */
function newElement(tag, attrs, kind) {
  const doc = activeDoc();
  const s = state.settings;
  const el = create(tag, { id: uniqueId(doc.svg, tag), ...attrs });
  if (kind === 'shape') {
    el.setAttribute('fill', s.defaultFill);
    el.setAttribute('stroke', s.defaultStroke);
    if (s.defaultStroke !== 'none') el.setAttribute('stroke-width', fmt(s.defaultStrokeWidth, 3));
  } else if (kind === 'line') {
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke', s.defaultStroke === 'none' ? s.defaultLineStroke : s.defaultStroke);
    el.setAttribute('stroke-width', fmt(Math.max(1, s.defaultStrokeWidth), 3));
    el.setAttribute('stroke-linecap', 'round');
    el.setAttribute('stroke-linejoin', 'round');
  } else if (kind === 'brush') {
    el.setAttribute('fill', s.defaultBrushFill);
    el.setAttribute('stroke', 'none');
  } else if (kind === 'text') {
    const o = opt('text');
    el.setAttribute('font-family', o.fontFamily);
    el.setAttribute('font-size', fmt(o.fontSize, 2));
    if (o.fontWeight !== 'normal') el.setAttribute('font-weight', o.fontWeight);
    if (o.fontStyle !== 'normal') el.setAttribute('font-style', o.fontStyle);
    if (o.textAnchor !== 'start') el.setAttribute('text-anchor', o.textAnchor);
    el.setAttribute('fill', s.defaultFill === 'none' ? '#000000' : textFill());
  }
  container().appendChild(el);
  return el;
}

/** Text is drawn in a dark colour unless the default fill is dark enough to read. */
function textFill() {
  const c = parseColor(state.settings.defaultFill);
  return c && (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) < 110 ? toHex(c) : '#1f2937';
}

function enterGroup(g) {
  const doc = activeDoc();
  doc.context = g;
  canvas.select([]);
  renderContextBar();
  renderLeftPanel();
  canvas.renderOverlay();
  notify('info', t('notice.enteredGroup', { name: displayName(g) }));
}

function exitGroup() {
  const doc = activeDoc();
  const g = doc.context;
  doc.context = g?.parentElement && g.parentElement !== doc.svg && !isLayer(g.parentElement) ? g.parentElement : null;
  canvas.select(g?.isConnected ? [g] : []);
  renderContextBar();
  renderLeftPanel();
}

// ───────────────────────── text editing

/** A small editor box over the text: what is typed shows on the canvas at once; Esc / Ctrl+Enter / a click elsewhere finishes. */
function editText(el, isNew) {
  if (textEditor) finishTextEdit(true);
  const doc = activeDoc();
  canvas.select([el]);
  const box = document.createElement('div');
  box.className = 'text-editor';
  box.innerHTML = `<div class="text-editor-head">${icon('textTool')}<span>${escapeHtml(t('text.editing'))}</span><span class="grow"></span><small>${escapeHtml(t('text.editHint'))}</small></div><textarea spellcheck="false" rows="3"></textarea>`;
  const area = box.querySelector('textarea');
  area.value = isNew ? '' : ops.textLines(el).join('\n');
  canvas.viewport.appendChild(box);
  const place = () => {
    const b = ops.docBounds(el, doc.svg);
    const vr = canvas.viewport.getBoundingClientRect();
    const at = b ? canvas.rectToView(b) : { x: 40, y: 40, width: 0, height: 0 };
    const left = Math.max(8, Math.min(vr.width - 320, at.x));
    const top = at.y + at.height + 10 + 120 < vr.height ? at.y + at.height + 10 : Math.max(8, at.y - 130);
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
  };
  place();
  const lh = lineHeightOf(el);
  area.addEventListener('input', () => { ops.setTextLines(el, area.value.split('\n'), lh); place(); canvas.renderOverlay(); });
  area.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) { event.preventDefault(); finishTextEdit(true); }
  });
  area.addEventListener('blur', () => setTimeout(() => { if (textEditor?.box === box && !box.contains(document.activeElement)) finishTextEdit(true); }, 120));
  textEditor = { el, box, isNew, before: isNew ? '' : area.value };
  requestAnimationFrame(() => { area.focus(); area.select(); });
}

function finishTextEdit(keep) {
  const ed = textEditor;
  if (!ed) return;
  textEditor = null;
  const value = ed.box.querySelector('textarea').value;
  ed.box.remove();
  const doc = activeDoc();
  if (!doc || !ed.el.isConnected) return;
  if (!value.trim()) {
    ed.el.remove();
    canvas.select([]);
    if (!ed.isNew) commit('editText'); else canvas.renderOverlay();
    return;
  }
  if (!keep) return;
  if (ed.isNew || value !== ed.before) commit(ed.isNew ? 'draw:text' : 'editText');
}

function lineHeightOf(el) {
  const spans = [...el.querySelectorAll(':scope > tspan[dy]')];
  const dy = spans[1]?.getAttribute('dy') ?? '';
  const m = /^([\d.]+)em$/.exec(dy);
  return m ? Number(m[1]) : opt('text').lineHeight;
}

// ───────────────────────── selection commands

function drawables(all = false) {
  const doc = activeDoc();
  if (!all && doc.context && doc.context.isConnected) return [...doc.context.children].filter((el) => isGraphic(el));
  if (!all && doc.layer?.isConnected) return [...doc.layer.children].filter((el) => isGraphic(el) && !isLocked(el) && !isHidden(el));
  return canvas.drawables().filter((el) => !ops.documentOrder([el]).some((x) => isLocked(x)));
}

function selectAll(all) {
  const doc = activeDoc();
  if (canvas.tool === nodeTool && !all) { nodeTool.command(canvas, 'selectAll'); return; }
  const list = drawables(all).filter((el) => !isLocked(el) && !effectivelyHidden(el, doc.svg));
  canvas.select(list);
  notify('info', t('status.selected', { n: list.length }));
}

function invertSelection() {
  const current = new Set(sel());
  canvas.select(drawables(false).filter((el) => !current.has(el) && !isLocked(el)));
}

function selectSame(kind) {
  const doc = activeDoc();
  const ref = sel()[0];
  const key = (el) => {
    if (kind === 'type') return el.localName;
    const f = paintOf(el, 'fill', doc.svg);
    const s = paintOf(el, 'stroke', doc.svg);
    const fk = `${f.type}:${f.color ?? f.id ?? ''}`;
    const sk = `${s.type}:${s.color ?? s.id ?? ''}:${ownStyle(el, 'stroke-width')}`;
    return kind === 'fill' ? fk : kind === 'stroke' ? sk : `${fk}|${sk}`;
  };
  const want = key(ref);
  const list = canvas.drawables().flatMap((el) => (el.localName === 'g' ? [el, ...el.querySelectorAll('*')] : [el])).filter((el) => isGraphic(el) && el.localName !== 'g' && key(el) === want);
  canvas.select(list);
  notify('info', t('status.selected', { n: list.length }));
}

function cycleSelection(direction) {
  const list = drawables(false).filter((el) => !isLocked(el));
  if (!list.length) return;
  const current = sel()[0];
  const i = current ? list.indexOf(current) : -1;
  canvas.select([list[(i + direction + list.length) % list.length]]);
}

async function findDialog() {
  const values = await formDialog({
    title: t('action.find'), icon: 'search', ok: t('action.find'),
    fields: [
      { id: 'query', label: t('find.query'), icon: 'search', value: state.lastFind ?? '', autofocus: true },
      { id: 'where', label: t('find.where'), icon: 'filter', type: 'select', value: 'all', options: [['all', t('find.all')], ['id', t('find.id')], ['label', t('find.label')], ['text', t('find.text')], ['style', t('find.style')], ['tag', t('find.tag')]] },
      { id: 'replace', label: t('find.replace'), icon: 'replace', value: '', placeholder: t('find.replaceHint') },
    ],
  });
  if (!values?.query) return;
  state.lastFind = values.query;
  const doc = activeDoc();
  const q = values.query.toLowerCase();
  const fields = (el) => ({ id: el.id, label: labelOf(el), text: el.localName === 'text' ? el.textContent : '', style: [...el.attributes].filter((a) => !['id', 'd', 'points'].includes(a.name)).map((a) => `${a.name}=${a.value}`).join(' '), tag: el.localName });
  const hits = allGraphics(doc.svg).filter((el) => {
    const f = fields(el);
    return values.where === 'all' ? Object.values(f).some((v) => String(v).toLowerCase().includes(q)) : String(f[values.where]).toLowerCase().includes(q);
  });
  if (values.replace && hits.length) {
    let n = 0;
    for (const el of hits) {
      if ((values.where === 'all' || values.where === 'text') && el.localName === 'text') for (const node of [...el.querySelectorAll('*'), el].flatMap((e) => [...e.childNodes]).filter((c) => c.nodeType === 3)) { const v = node.nodeValue.split(values.query).join(values.replace); if (v !== node.nodeValue) { node.nodeValue = v; n += 1; } }
      if ((values.where === 'all' || values.where === 'style')) for (const a of [...el.attributes]) if (!['id', 'd', 'points'].includes(a.name) && a.value.includes(values.query)) { a.value = a.value.split(values.query).join(values.replace); n += 1; }
      if (values.where === 'label' && labelOf(el).includes(values.query)) { setLabel(el, labelOf(el).split(values.query).join(values.replace)); n += 1; }
      if (values.where === 'id' && el.id.includes(values.query)) { el.id = el.id.split(values.query).join(values.replace); n += 1; }
    }
    commit('replace');
    notify('success', t('notice.replaced', { n }));
  }
  canvas.select(hits.filter((el) => !isLocked(el)));
  notify(hits.length ? 'success' : 'info', t('notice.found', { n: hits.length }));
  if (hits.length) canvas.fitSelection();
}

async function renameObject(el) {
  const values = await formDialog({ title: t('action.rename'), icon: 'edit', fields: [{ id: 'label', label: t('field.label'), icon: 'edit', value: labelOf(el) || el.id, autofocus: true }, { id: 'id', label: t('field.id'), icon: 'tag', value: el.id }] });
  if (!values) return;
  setLabel(el, values.label.trim());
  const id = values.id.trim().replace(/\s+/g, '-');
  if (id && id !== el.id) {
    if (byId(activeDoc().svg, id)) { notify('error', t('notice.idTaken', { id })); } else el.id = id;
  }
  commit('rename');
}

// ───────────────────────── object commands

function deleteSelection() {
  const doc = activeDoc();
  if (canvas.tool === nodeTool && nodeTool.picked?.size) { nodeTool.command(canvas, 'delete'); return; }
  const list = sel();
  ops.removeElements(list);
  doc.selection = [];
  commit('delete');
  canvas.select([]);
}

function doDuplicate() {
  const out = ops.duplicate(sel(), activeDoc().svg, 0);
  canvas.select(out);
  commit('duplicate');
}

function doUngroup() {
  const out = [];
  for (const el of sel()) {
    if (el.localName === 'g' || el.localName === 'a') out.push(...ops.ungroup(el, activeDoc().svg)); else out.push(el);
  }
  canvas.select(out.filter((el) => isGraphic(el)));
  commit('ungroup');
}

function moveToLayer(direction) {
  const doc = activeDoc();
  const layers = layersOf(doc.svg);
  const current = layerOf(sel()[0], doc.svg);
  const index = layers.indexOf(current);
  const target = layers[index + direction];
  if (!target) { notify('info', t('notice.noLayer')); return; }
  const P = ops.docMatrix(target, doc.svg);
  for (const el of sel()) {
    const m = compose(invert(P), ops.docMatrix(el, doc.svg));
    target.appendChild(el);
    ops.applyMatrixOnly(el, m);
  }
  doc.layer = target;
  commit('layer');
  notify('success', t('notice.movedToLayer', { name: labelOf(target) || target.id }));
}

function alignTarget(mode) {
  const doc = activeDoc();
  const s = sel();
  const rel = state.align.relative;
  const box = (el) => ops.docBounds(el, doc.svg);
  if (rel === 'page') return docSize(doc.svg).viewBox;
  if (rel === 'drawing') return canvas.drawingBounds();
  if (s.length === 1 && rel === 'selection') return docSize(doc.svg).viewBox;
  if (rel === 'first') return box(s[0]);
  if (rel === 'last') return box(s[s.length - 1]);
  if (rel === 'biggest' || rel === 'smallest') {
    const sorted = [...s].map((el) => ({ el, b: box(el) })).filter((x) => x.b).sort((a, b) => a.b.width * a.b.height - b.b.width * b.b.height);
    return (rel === 'biggest' ? sorted[sorted.length - 1] : sorted[0])?.b ?? null;
  }
  return ops.boundsOf(s, doc.svg, state.settings.visualBounds) ?? (mode && null);
}

function alignSelection(mode) {
  const target = alignTarget(mode);
  if (!target) return;
  const asGroup = state.align.asGroup || (sel().length === 1);
  ops.align(sel(), mode, target, activeDoc().svg, { asGroup, visual: state.settings.visualBounds, options: transformOptions() });
  commit('align');
}

function distributeSelection(mode) {
  ops.distribute(sel(), mode, activeDoc().svg, { visual: state.settings.visualBounds, options: transformOptions() });
  commit('distribute');
}

function applyTransformPanel() {
  const tr = state.transform;
  const doc = activeDoc();
  const groups = tr.each ? sel().map((el) => [el]) : [sel()];
  for (const els of groups) {
    const box = ops.boundsOf(els, doc.svg);
    if (!box) continue;
    const c = rectCenter(box);
    const T = compose(translate(tr.moveX, tr.moveY), translate(c.x, c.y), rotateM(tr.rotate), skewXM(tr.skewX), skewYM(tr.skewY), scaleAt(tr.scaleX / 100, tr.scaleY / 100, 0, 0), translate(-c.x, -c.y));
    ops.transformElements(els, T, doc.svg, transformOptions());
  }
  commit('transform');
}

/** Sets the selection's box (x, y, width, height in document units) from the panel or the tool bar. */
function setGeometry(key, value) {
  const doc = activeDoc();
  const box = canvas.selectionBounds();
  if (!box || !Number.isFinite(value)) return;
  let T;
  if (key === 'x') T = translate(value - box.x, 0);
  else if (key === 'y') T = translate(0, value - box.y);
  else if (key === 'w' || key === 'h') {
    if (value <= 0) return;
    let sx = key === 'w' ? value / (box.width || 1) : 1;
    let sy = key === 'h' ? value / (box.height || 1) : 1;
    if (state.lockRatio) { if (key === 'w') sy = sx; else sx = sy; }
    T = scaleAt(sx, sy, box.x, box.y);
  } else if (key === 'rotation') {
    const el = sel()[0];
    const current = sel().length === 1 ? decomposeRotation(el) : 0;
    const c = rectCenter(box);
    T = rotateM(value - current, c.x, c.y);
  }
  if (!T) return;
  ops.transformElements(sel(), T, doc.svg, transformOptions());
  commit(key === 'rotation' ? 'rotate' : key === 'x' || key === 'y' ? 'move' : 'scale');
}

function decomposeRotation(el) {
  const m = ops.localMatrix(el);
  return (Math.atan2(m.b, m.a) * 180) / Math.PI;
}

function nudge(dx, dy) {
  const doc = activeDoc();
  if (!hasSel()) return;
  ops.moveElements(sel(), dx, dy, doc.svg, transformOptions());
  commit('move');
}

function fitPageTo() {
  const doc = activeDoc();
  const box = hasSel() ? canvas.selectionBounds() : canvas.drawingBounds();
  if (!box) return;
  const s = docSize(doc.svg);
  const unitPx = UNIT_PX[s.unit] ?? 1;
  const user = s.userUnit;
  setDocSize(doc.svg, { width: (box.width * user) / unitPx, height: (box.height * user) / unitPx, unit: s.unit, viewBox: { x: box.x, y: box.y, width: box.width, height: box.height } });
  commit('pageSize');
  canvas.fitPage();
}

function guidesAround() {
  const b = canvas.selectionBounds();
  if (!b) return;
  for (const [axis, pos] of [['x', b.x], ['x', b.x + b.width], ['y', b.y], ['y', b.y + b.height], ['x', b.x + b.width / 2], ['y', b.y + b.height / 2]]) canvas.guides.push({ id: uniqueId(activeDoc().svg, 'guide'), axis, pos });
  canvas.saveGuides();
  if (!state.settings.showGuides) updateSettings({ showGuides: true }, { quiet: true });
  commit('guideAdd');
}

async function doBoolean(op) {
  const doc = activeDoc();
  try {
    const name = t(`action.${op === 'cut' ? 'cutPath' : op}`);
    const out = await withProgress({ title: t('progress.pathOp'), detail: t('progress.objects', { op: name, n: sel().length }), icon: commands[op === 'cut' ? 'cutPath' : op]?.icon ?? 'pathUnion' }, () => booleanOp(op, sel(), doc.svg));
    canvas.select(out);
    commit(`boolean`);
    notify('success', t('notice.boolean', { op: t(`action.${op === 'cut' ? 'cutPath' : op}`), n: out.length }));
  } catch (error) {
    if (error?.message === 'needTwo') notify('info', t('notice.needTwoShapes')); else throw error;
  }
}

async function reshape(fn, label) {
  const doc = activeDoc();
  const out = [];
  const list = sel();
  await withProgress({ title: t('progress.pathOp'), detail: t('progress.objects', { op: t(`action.${label}`), n: list.length }), icon: commands[label]?.icon ?? 'pathSimplify' }, async (progress) => {
    for (const [i, el] of list.entries()) {
      progress.update(null, list.length > 1 ? i / list.length : null);
      out.push(ops.shapeSegments(el) ? await fn(el, doc.svg) : el);
    }
  });
  canvas.select(out);
  commit(label);
}

function reversePaths() {
  const out = sel().map((el) => {
    const p = ops.toPath(el, activeDoc().svg, state.settings.precision);
    if (p.localName === 'path') p.setAttribute('d', reverseD(p.getAttribute('d')));
    return p;
  });
  canvas.select(out);
  commit('reverse');
}

// pathdata.js is in the main bundle anyway (canvas, tools, ops … import it), so a plain import.
const reverseD = (d) => reversePath(d, state.settings.precision);

/** The stroke's outline as a filled shape (the Rust core's stroke offsetting with the stroke's joins and caps). */
/** The knife's cut (tools.js): the selected shapes, or every visible unlocked shape the blade crosses. */
async function knifeCut(blade) {
  const doc = activeDoc();
  if (!doc) return [];
  const svg = doc.svg;
  const xs = blade.map((p) => p.x);
  const ys = blade.map((p) => p.y);
  const box = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  const overlaps = (b) => b && b.x <= box.x + box.width && box.x <= b.x + b.width && b.y <= box.y + box.height && box.y <= b.y + b.height;
  const pool = hasSel() ? sel().flatMap((el) => (el.localName === 'g' ? [...el.querySelectorAll('*')] : [el])) : allGraphics(svg);
  const targets = pool.filter((el) => ops.shapeSegments(el) && !effectivelyHidden(el, svg) && !effectivelyLocked(el, svg) && overlaps(ops.docBounds(el, svg)));
  if (!targets.length) { notify('info', t('notice.knifeNothing')); return []; }
  const { pieces, cut } = await withProgress({ title: t('progress.knife'), detail: t('progress.objects', { op: t('tool.knife'), n: targets.length }), icon: 'knifeTool' }, () => knifeOp(targets, blade, svg));
  if (!cut) { notify('info', t('notice.knifeNothing')); return []; }
  notify('success', t('notice.knifeCut', { n: cut, pieces: pieces.length }));
  return pieces;
}

async function strokeToPath() {
  const doc = activeDoc();
  const out = [];
  const { strokeOutline } = await import('./editor/stroke.js');
  const list = sel();
  await withProgress({ title: t('progress.pathOp'), detail: t('progress.objects', { op: t('action.strokeToPath'), n: list.length }), icon: 'strokeToPath' }, async (progress) => {
    for (const [i, el] of list.entries()) {
      progress.update(null, list.length > 1 ? i / list.length : null);
      if (!ops.shapeSegments(el)) { out.push(el); continue; }
      const result = await strokeOutline(el, doc.svg);
      out.push(result ?? el);
    }
  });
  canvas.select(out);
  commit('strokeToPath');
}

function putTextOnPath() {
  const doc = activeDoc();
  const text = sel().find((el) => el.localName === 'text');
  const path = sel().find((el) => el !== text && ops.shapeSegments(el));
  const p = path.localName === 'path' ? path : ops.toPath(path, doc.svg, state.settings.precision);
  ops.putOnPath(text, p, doc.svg);
  canvas.select([text]);
  commit('textOnPath');
}

function textCase(fn) {
  for (const el of sel()) {
    if (el.localName !== 'text') continue;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) walker.currentNode.nodeValue = fn(walker.currentNode.nodeValue);
  }
  commit('text');
}

function applyFilter(kind) {
  const doc = activeDoc();
  for (const el of sel()) setFilter(el, doc.svg, kind);
  commit('filter');
  openPanelTab('right', 'props');
}

function swapFillStroke() {
  const doc = activeDoc();
  for (const el of sel()) {
    const f = ownStyle(el, 'fill') || computedStyle(el, 'fill');
    const s = ownStyle(el, 'stroke') || computedStyle(el, 'stroke') || 'none';
    const fo = ownStyle(el, 'fill-opacity');
    const so = ownStyle(el, 'stroke-opacity');
    setStyle(el, 'fill', s);
    setStyle(el, 'stroke', f);
    setStyle(el, 'fill-opacity', so);
    setStyle(el, 'stroke-opacity', fo);
    if (f !== 'none' && !ownStyle(el, 'stroke-width')) setStyle(el, 'stroke-width', '1');
  }
  commit('style');
  void doc;
}

async function objectsToPattern() {
  const doc = activeDoc();
  const box = canvas.selectionBounds();
  if (!box) return;
  const pattern = create('pattern', { id: uniqueId(doc.svg, 'pattern'), patternUnits: 'userSpaceOnUse', width: fmt(box.width, 3), height: fmt(box.height, 3), x: fmt(box.x, 3), y: fmt(box.y, 3) });
  const inner = create('g', { transform: `translate(${fmt(-box.x, 3)} ${fmt(-box.y, 3)})` });
  for (const el of ops.documentOrder(sel())) {
    const m = ops.docMatrix(el, doc.svg);
    inner.appendChild(el);
    ops.applyMatrixOnly(el, m);
  }
  pattern.appendChild(inner);
  ensureDefs(doc.svg).appendChild(pattern);
  const rect = newElement('rect', { x: fmt(box.x, 3), y: fmt(box.y, 3), width: fmt(box.width, 3), height: fmt(box.height, 3) }, 'shape');
  ops.applyMatrixOnly(rect, invert(containerMatrix()));
  rect.setAttribute('fill', `url(#${pattern.id})`);
  rect.setAttribute('stroke', 'none');
  canvas.select([rect]);
  commit('pattern');
}

async function addLink() {
  const values = await formDialog({ title: t('action.addLink'), icon: 'link', fields: [{ id: 'url', label: t('field.url'), icon: 'globe', value: 'https://', autofocus: true }] });
  if (!values?.url) return;
  const doc = activeDoc();
  const g = ops.group(sel(), doc.svg);
  const a = document.createElementNS(SVG_NS, 'a');
  for (const attr of g.attributes) a.setAttribute(attr.name, attr.value);
  a.id = uniqueId(doc.svg, 'a');
  while (g.firstChild) a.appendChild(g.firstChild);
  g.replaceWith(a);
  setHref(a, values.url);
  canvas.select([a]);
  commit('link');
}

async function replaceImage() {
  const files = await native.chooseFiles({ ...fileLabels(), all: t('filter.image') });
  const file = files.find((f) => isImageFile(f.path));
  if (!file) return;
  const bytes = await native.readBytes(file);
  setHref(sel()[0], `data:${IMAGE_TYPES[extOf(file.path)] ?? 'image/png'};base64,${native.toBase64(bytes)}`);
  commit('image');
}

async function imageNaturalSize() {
  const el = sel()[0];
  const size = await imageSize(hrefOf(el));
  el.setAttribute('width', String(size.width));
  el.setAttribute('height', String(size.height));
  commit('image');
}

/** Traces a picture into filled paths of its main colours (a simple posterize-and-outline tracer). */
async function traceImage() {
  const values = await formDialog({
    title: t('action.traceOutline'), icon: 'pathSimplify', ok: t('action.run'),
    fields: [
      { id: 'colors', label: t('trace.colors'), icon: 'palette', type: 'number', value: 6, min: 2, max: 16, step: 1, autofocus: true },
      { id: 'detail', label: t('trace.detail'), icon: 'sliders', type: 'number', value: 160, min: 40, max: 400, step: 10 },
      { id: 'keep', label: t('trace.keep'), icon: 'image', type: 'checkbox', value: true },
    ],
  });
  if (!values) return;
  const doc = activeDoc();
  const img = sel()[0];
  const { traceImageElement } = await import('./editor/trace.js');
  const g = await withProgress({ title: t('progress.trace'), detail: t('progress.traceDetail', { colors: values.colors || 6, detail: values.detail || 160 }), icon: 'pathSimplify' }, () => traceImageElement(img, doc.svg, { colors: Math.max(2, Math.min(16, values.colors || 6)), detail: Math.max(40, Math.min(400, values.detail || 160)), rustTrace: desktop ? native.traceImage : null, resourcesDir: doc.path && !doc.web ? dirName(doc.path) : null }));
  if (!values.keep) img.remove();
  canvas.select([g]);
  commit('trace');
  notify('success', t('notice.traced', { n: g.children.length }));
}

async function cleanupDocument() {
  const doc = activeDoc();
  // The Rust core cleans the document's text; the cleaned document replaces it (one undo step).
  const { text, report } = await withProgress({ title: t('progress.cleanup'), detail: doc.name, icon: 'optimize' }, () => optimizeText(serializeSvg(doc.svg, { pretty: false, declaration: false }), state.settings.precision, false));
  const svg = prepare(parseSvg(text));
  const layerId = doc.layer?.id;
  canvas.replaceSvg(svg);
  doc.svg = svg;
  doc.layer = (layerId && byId(svg, layerId)) || layersOf(svg).pop() || null;
  doc.context = null;
  doc.selection = [];
  canvas.select([]);
  commit('cleanup');
  notify('success', t('notice.cleaned', report));
}

// ───────────────────────── clipboard

async function readClipboard() {
  try { return desktop ? await (await tauriApi('core')).invoke('clipboard_read') : await native.clipboardRead(); } catch { return ''; }
}

async function copyText(text) {
  if (desktop) return (await tauriApi('core')).invoke('clipboard_write', { text });
  return native.clipboardWrite(text);
}

/** The selection as a stand-alone SVG (with the defs it uses), positioned as on the page. */
function selectionSvgText(doc, els) {
  const box = ops.boundsOf(els, doc.svg, true) ?? { x: 0, y: 0, width: 1, height: 1 };
  const out = create('svg', { xmlns: SVG_NS, viewBox: `${fmt(box.x, 3)} ${fmt(box.y, 3)} ${fmt(box.width, 3)} ${fmt(box.height, 3)}`, width: fmt(box.width, 3), height: fmt(box.height, 3) });
  const defs = create('defs');
  const needed = new Set();
  const collect = (el) => {
    for (const node of [el, ...el.querySelectorAll('*')]) {
      for (const attr of node.attributes) { const id = attr.value.includes('url(') || attr.localName === 'href' ? refId(attr.value) : null; if (id && !needed.has(id)) { needed.add(id); const ref = byId(doc.svg, id); if (ref && !els.some((e) => e.contains(ref))) collect(ref); } }
      const style = node.getAttribute('style') ?? '';
      for (const m of style.matchAll(/url\(\s*['"]?#([^'")]+)/g)) if (!needed.has(m[1])) { needed.add(m[1]); const ref = byId(doc.svg, m[1]); if (ref) collect(ref); }
    }
  };
  for (const el of els) collect(el);
  for (const id of needed) { const ref = byId(doc.svg, id); if (ref && !els.some((e) => e === ref || e.contains(ref))) defs.appendChild(ref.cloneNode(true)); }
  if (defs.children.length) out.appendChild(defs);
  for (const el of ops.documentOrder(els)) {
    const copy = el.cloneNode(true);
    ops.applyMatrixOnly(copy, ops.docMatrix(el, doc.svg));
    out.appendChild(copy);
  }
  return { text: new XMLSerializer().serializeToString(out), box };
}

async function copySelection() {
  const doc = activeDoc();
  const { text, box } = selectionSvgText(doc, sel());
  state.clipboard = { text, box };
  await copyText(text).catch(() => {});
  notify('success', t('notice.copiedObjects', { n: sel().length }));
}

async function cutSelection() {
  await copySelection();
  deleteSelection();
}

/** Pastes SVG (ours or from another program), a picture, or plain text as a text object. In place: where it was; else under the pointer / in the middle of the view. */
async function paste(inPlace) {
  const doc = activeDoc();
  let text = await readClipboard();
  if (!text && state.clipboard) text = state.clipboard.text;
  if (!text && !desktop && navigator.clipboard?.read) {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((ty) => ty.startsWith('image/'));
        if (type) { const blob = await item.getType(type); return insertImageBytes(new Uint8Array(await blob.arrayBuffer()), type); }
      }
    } catch { /* no permission */ }
  }
  if (!text) { notify('info', t('notice.clipboardEmpty')); return; }
  if (/<svg[\s>]/i.test(text)) {
    let svg;
    try { svg = parseSvg(text.slice(text.search(/<svg[\s>]/i))); } catch (error) { notify('error', t('notice.pasteFailed', { message: error.message })); return; }
    const els = importSvgContent(doc, svg);
    if (!els.length) return;
    if (!inPlace) placeAtPointer(els);
    canvas.select(els);
    commit('paste');
    return;
  }
  // Plain text: a text object.
  const at = placePoint();
  const local = apply(invert(containerMatrix()), at);
  const el = newElement('text', { x: fmt(local.x), y: fmt(local.y) }, 'text');
  ops.setTextLines(el, text.split(/\r?\n/).slice(0, 200), opt('text').lineHeight);
  canvas.select([el]);
  commit('paste');
}

/** Elements of another drawing into the current container: defs merged with fresh ids, positions kept (in document units). */
function importSvgContent(doc, svg) {
  const holder = create('g');
  // ids that would clash are renamed (references inside follow).
  for (const el of [...svg.children]) holder.appendChild(el);
  for (const el of [...holder.querySelectorAll('[id]')]) if (byId(doc.svg, el.id)) {
    const fresh = uniqueId(doc.svg, el.id.replace(/\d+$/, ''));
    const old = el.id;
    el.id = fresh;
    for (const node of holder.querySelectorAll('*')) for (const attr of node.attributes) if (attr.value.includes(`#${old}`)) attr.value = attr.value.split(`url(#${old})`).join(`url(#${fresh})`).replace(new RegExp(`^#${old}$`), `#${fresh}`);
  }
  const defs = ensureDefs(doc.svg);
  const els = [];
  const target = container();
  const inv = invert(ops.docMatrix(target, doc.svg));
  // The other drawing's own viewBox / size: its user units scaled into ours.
  const s = docSize(svg);
  const ours = docSize(doc.svg);
  const k = s.userUnit / (ours.userUnit || 1);
  const shift = compose(scaleAt(k, k, 0, 0), translate(-s.viewBox.x + s.viewBox.x, 0));
  for (const el of [...holder.children]) {
    if (el.localName === 'defs') { for (const d of [...el.children]) defs.appendChild(d); continue; }
    if (['style'].includes(el.localName)) { defs.appendChild(el); continue; }
    if (el.localName === 'namedview' || el.localName === 'metadata' || NON_RENDERED.has(el.localName) && el.localName !== 'symbol') { if (['linearGradient', 'radialGradient', 'pattern', 'filter', 'clipPath', 'mask', 'marker', 'symbol'].includes(el.localName)) defs.appendChild(el); continue; }
    if (!isGraphic(el) && el.localName !== 'g') continue;
    if (isLayer(el)) {
      // A layer from another drawing: its content (as a group named after it).
      el.removeAttributeNS('http://www.inkscape.org/namespaces/inkscape', 'groupmode');
    }
    target.appendChild(el);
    ops.applyMatrixOnly(el, compose(inv, Math.abs(k - 1) > 1e-9 ? shift : { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, ops.localMatrix(el)));
    els.push(el);
  }
  return els;
}

function placePoint() {
  const p = state.pointer;
  if (p) return p;
  const r = canvas.viewport.getBoundingClientRect();
  return canvas.fromView({ x: r.width / 2, y: r.height / 2 });
}

function placeAtPointer(els) {
  const doc = activeDoc();
  const box = ops.boundsOf(els, doc.svg);
  if (!box) return;
  const at = placePoint();
  ops.moveElements(els, at.x - (box.x + box.width / 2), at.y - (box.y + box.height / 2), doc.svg, transformOptions());
}

function pasteStyle() {
  const style = state.styleClipboard;
  for (const el of sel()) for (const [k, v] of Object.entries(style)) setStyle(el, k, v);
  commit('style');
}

async function copyAsPng() {
  const doc = activeDoc();
  const area = hasSel() ? ops.boundsOf(sel(), doc.svg, true) : docSize(doc.svg).viewBox;
  const s = docSize(doc.svg);
  // Desktop: the Rust side renders it and puts it on the clipboard.
  if (desktop) {
    const w = Math.max(1, Math.round(area.width * s.userUnit));
    const h = Math.max(1, Math.round(area.height * s.userUnit));
    await withProgress({ title: t('progress.copy'), detail: `${w} × ${h} px`, icon: 'copyImage' }, () => native.copyDrawing(areaSvgText(doc.svg, area, w, h)));
    notify('success', t('notice.pngCopied'));
    return;
  }
  const blob = await withProgress({ title: t('progress.copy'), detail: `${Math.round(area.width * s.userUnit)} × ${Math.round(area.height * s.userUnit)} px`, icon: 'copyImage' }, async () => canvasBlob(await renderArea(doc.svg, area, area.width * s.userUnit, area.height * s.userUnit, ''), 'png'));
  if (!globalThis.ClipboardItem) throw new Error(t('notice.noClipboardImage'));
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  notify('success', t('notice.pngCopied'));
}

// ───────────────────────── import

async function importDialog() {
  const files = await native.chooseFiles(fileLabels());
  for (const file of files) await importFile(file);
}

async function importFile(file, at = null) {
  const doc = activeDoc();
  try {
    if (kindOf(file.path) === 'image' && desktop && file.path && !file.file) {
      const pic = await withProgress({ title: t('progress.import'), detail: baseName(file.path), icon: 'importFile' }, () => native.embedPicture(file.path, 4096));
      await insertImageHref(pic.href, pic.width ? { width: pic.width, height: pic.height } : null, at, stem(file.path));
      if (pic.scaled) log('info', t('notice.pictureScaled', { name: baseName(file.path), w: pic.originalWidth, h: pic.originalHeight, nw: pic.width, nh: pic.height }));
      return;
    }
    if (kindOf(file.path) === 'image') {
      const bytes = await native.readBytes(file);
      await insertImageBytes(bytes, IMAGE_TYPES[extOf(file.path)] ?? file.file?.type ?? 'image/png', at, stem(file.path));
      return;
    }
    const text = kindOf(file.path) === 'svgz' ? new TextDecoder().decode(await gunzip(await native.readBytes(file))) : (await native.readFile(file)).text;
    const svg = parseSvg(text);
    const els = importSvgContent(doc, svg);
    if (els.length > 1) { const g = ops.group(els, doc.svg); setLabel(g, stem(file.path)); els.splice(0, els.length, g); }
    if (at) { state.pointer = at; placeAtPointer(els); }
    canvas.select(els);
    commit('import');
    notify('success', t('notice.imported', { name: baseName(file.path) }));
  } catch (error) {
    showError(error, t('error.open', { name: baseName(file.path) }));
  }
}

async function insertImageBytes(bytes, type, at = null, label = '') {
  return insertImageHref(`data:${type};base64,${native.toBase64(bytes)}`, null, at, label);
}

/** A picture (a data: URL; its pixel size when known) placed into the drawing. */
async function insertImageHref(href, known, at = null, label = '') {
  const size = known ?? await imageSize(href);
  const doc = activeDoc();
  const s = docSize(doc.svg);
  // Pictures come in at their pixel size (in page pixels), no larger than the page.
  const k = Math.min(1, (s.viewBox.width * 0.9) / (size.width / s.userUnit), (s.viewBox.height * 0.9) / (size.height / s.userUnit)) / s.userUnit;
  const w = size.width * k;
  const h = size.height * k;
  const p = at ?? placePoint();
  const local = apply(invert(containerMatrix()), { x: p.x - w / 2, y: p.y - h / 2 });
  const el = newElement('image', { x: fmt(local.x), y: fmt(local.y), width: fmt(w), height: fmt(h), preserveAspectRatio: 'xMidYMid meet' }, null);
  setHref(el, href);
  if (label) setLabel(el, label);
  canvas.select([el]);
  commit('image');
}

// ───────────────────────── export and print

function exportArea(kind) {
  const doc = activeDoc();
  if (kind === 'selection' && hasSel()) return ops.boundsOf(sel(), doc.svg, true);
  if (kind === 'drawing') return canvas.drawingBounds() ?? docSize(doc.svg).viewBox;
  return docSize(doc.svg).viewBox;
}

async function exportDialog() {
  const doc = activeDoc();
  const s = state.settings;
  const size = docSize(doc.svg);
  const values = await formDialog({
    title: t('action.export'), icon: 'exportImage', ok: t('action.exportGo'), width: 520,
    note: t('export.note', { w: fmt(size.viewBox.width * size.userUnit, 1), h: fmt(size.viewBox.height * size.userUnit, 1) }),
    fields: [
      { id: 'format', label: t('export.format'), icon: 'file', type: 'select', value: s.exportFormat, options: [...Object.entries(RASTER_FORMATS).map(([id, f]) => [id, f.label]), ['pdf', 'PDF'], ['svg', t('export.svgPlain')], ['svgOptimized', t('export.svgOptimized')]] },
      { id: 'area', label: t('export.area'), icon: 'pageFit', type: 'select', value: hasSel() ? 'selection' : s.exportArea, options: [['page', t('export.page')], ['drawing', t('export.drawing')], ['selection', t('export.selection')]] },
      { id: 'dpi', label: t('export.dpi'), icon: 'scaleIcon', type: 'number', value: s.exportDpi, min: 10, max: 2400, step: 1, unit: 'dpi' },
      { id: 'background', label: t('export.background'), icon: 'fill', type: 'select', value: s.exportBackground || 'transparent', options: [['transparent', t('export.transparent')], ['#ffffff', t('export.white')], ['page', t('export.pageColor')], ['#000000', t('export.black')]] },
      { id: 'quality', label: t('export.quality'), icon: 'sliders', type: 'number', value: s.exportQuality, min: 10, max: 100, step: 1, unit: '%' },
    ],
  });
  if (!values) return;
  updateSettings({ exportFormat: values.format, exportArea: values.area === 'selection' ? s.exportArea : values.area, exportDpi: Math.max(10, Math.min(2400, values.dpi || 96)), exportBackground: values.background === 'transparent' ? '' : values.background, exportQuality: Math.max(10, Math.min(100, values.quality || 92)) }, { quiet: true });
  await exportAs(values.format, values.area, Math.max(10, Math.min(2400, values.dpi || 96)), values.background, (values.quality || 92) / 100);
}

async function quickExport(format) {
  const s = state.settings;
  await exportAs(format, hasSel() ? 'selection' : s.exportArea, s.exportDpi, s.exportBackground || 'transparent', s.exportQuality / 100);
}

async function exportAs(format, areaKind, dpi, background, quality) {
  const doc = activeDoc();
  const base = stem(doc.name);
  const dir = doc.path && !doc.web ? dirName(doc.path) : '';
  const save = async (name, data, type) => {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(await data.arrayBuffer());
    if (desktop) {
      const { save: saveDialog } = await tauriApi('dialog');
      const ext = name.split('.').pop();
      const path = await saveDialog({ defaultPath: dir ? joinPath(dir, name) : name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
      if (!path) return null;
      await native.writeBytes({ path }, bytes);
      state.explorer.cache.delete(dirName(path));
      return baseName(path);
    }
    native.download(name, bytes, type);
    return name;
  };
  if (format === 'svg' || format === 'svgOptimized') {
    const text = format === 'svgOptimized' ? await optimizedText(doc) : exportSvgText(doc.svg, { plain: true, precision: state.settings.precision });
    const name = `${base}${format === 'svgOptimized' ? '.min' : ''}.svg`;
    const done = await save(name, new TextEncoder().encode(text), 'image/svg+xml');
    if (done) notify('success', t('notice.exported', { name: done, size: formatSize(text.length) }));
    return;
  }
  const area = exportArea(areaKind);
  if (!area || !(area.width > 0) || !(area.height > 0)) { notify('info', t('notice.nothingToExport')); return; }
  const size = docSize(doc.svg);
  // CSS pixels at 96 dpi; the chosen dpi scales them.
  const pxW = Math.max(1, Math.round(area.width * size.userUnit * (dpi / 96)));
  const pxH = Math.max(1, Math.round(area.height * size.userUnit * (dpi / 96)));
  if (pxW * pxH > 16384 * 16384 || pxW > 32767 || pxH > 32767) { notify('error', t('notice.tooLarge', { w: pxW, h: pxH })); return; }
  const bg = background === 'transparent' ? '' : background === 'page' ? pageColor(doc.svg) : background;
  // Desktop: the Rust side renders (resvg), encodes or writes vector PDF (svg2pdf) and writes the file —
  // no canvas here, so a big export does not grow the page's memory.
  if (desktop) {
    const info = format === 'pdf' ? null : RASTER_FORMATS[format] ?? RASTER_FORMATS.png;
    const ext = info ? info.ext : 'pdf';
    const { save: saveDialog } = await tauriApi('dialog');
    const name = `${base}.${ext}`;
    let path = await saveDialog({ defaultPath: dir ? joinPath(dir, name) : name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!path) return;
    if (!path.toLowerCase().endsWith(`.${ext}`)) path = `${path}.${ext}`;
    // PDF: the area at its size in CSS pixels (svg2pdf: 96 per inch → points); pictures: the pixel size.
    const outW = format === 'pdf' ? area.width * size.userUnit : pxW;
    const outH = format === 'pdf' ? area.height * size.userUnit : pxH;
    const svg = areaSvgText(doc.svg, area, outW, outH);
    const label = format === 'pdf' ? 'PDF' : (RASTER_FORMATS[format] ?? RASTER_FORMATS.png).label;
    const result = await withProgress({ title: t('progress.export'), detail: format === 'pdf' ? `${label} · ${baseName(path)}` : `${label} · ${pxW} × ${pxH} px · ${baseName(path)}`, icon: 'exportImage' }, () => native.exportDocument({ svg, format: format === 'pdf' ? 'pdf' : format in RASTER_FORMATS ? format : 'png', resourcesDir: dir || null, background: format === 'pdf' ? null : bg || null, quality, title: base }, path));
    state.explorer.cache.delete(dirName(path));
    if (format === 'pdf') notify('success', t('notice.exported', { name: baseName(path), size: formatSize(result.bytes) }));
    else notify('success', t('notice.exportedPx', { name: baseName(path), w: result.width, h: result.height, size: formatSize(result.bytes) }));
    return;
  }
  const webLabel = format === 'pdf' ? 'PDF' : (RASTER_FORMATS[format] ?? RASTER_FORMATS.png).label;
  const raster = await withProgress({ title: t('progress.export'), detail: `${webLabel} · ${pxW} × ${pxH} px`, icon: 'exportImage' }, () => renderArea(doc.svg, area, pxW, pxH, bg));
  if (format === 'pdf') {
    const ptW = (area.width * size.userUnit * 72) / 96;
    const ptH = (area.height * size.userUnit * 72) / 96;
    const bytes = await canvasToPdf(raster, ptW, ptH, { title: base });
    const done = await save(`${base}.pdf`, bytes, 'application/pdf');
    if (done) notify('success', t('notice.exported', { name: done, size: formatSize(bytes.length) }));
    return;
  }
  let blob;
  try {
    blob = await withProgress({ title: t('progress.export'), detail: `${webLabel} · ${pxW} × ${pxH} px`, icon: 'exportImage' }, () => encodeRaster(raster, format in RASTER_FORMATS ? format : 'png', { quality, background: '#ffffff', avifEncoder: native.encodeAvif }));
  } catch (error) {
    if (error.message === AVIF_UNAVAILABLE) { notify('error', t('export.avifUnavailable')); return; }
    throw error;
  }
  const done = await save(`${base}.${(RASTER_FORMATS[format] ?? RASTER_FORMATS.png).ext}`, blob, blob.type);
  if (done) notify('success', t('notice.exportedPx', { name: done, w: pxW, h: pxH, size: formatSize(blob.size) }));
}

async function printDocument() {
  const doc = activeDoc();
  const text = exportSvgText(doc.svg, { plain: true }).replace(/^<\?xml[^>]*>\s*/, '');
  // The drawing's size on paper in mm (its unit through px at 96 per inch).
  const size = docSize(doc.svg);
  const mm = (value) => (value * (UNIT_PX[size.unit] ?? 1) * 25.4) / 96;
  const result = await openPrint({ kind: 'drawing', svg: text, widthMm: mm(size.width), heightMm: mm(size.height), title: doc.name });
  if (result === 'printed') log('info', t('print.sent', { name: doc.name }));
}

// ───────────────────────── document properties

async function documentDialog() {
  const doc = activeDoc();
  const s = docSize(doc.svg);
  const color = pageColor(doc.svg);
  const values = await formDialog({
    title: t('action.docProps'), icon: 'pageSetup', ok: t('action.apply'), width: 520,
    fields: [
      { id: 'width', label: t('field.width'), icon: 'widthIcon', type: 'number', value: fmt(s.width, 4), min: 0.001, autofocus: true },
      { id: 'height', label: t('field.height'), icon: 'heightIcon', type: 'number', value: fmt(s.height, 4), min: 0.001 },
      { id: 'unit', label: t('field.unit'), icon: 'ruler', type: 'select', value: s.unit, options: Object.keys(UNIT_PX).map((u) => [u, u]) },
      { id: 'scale', label: t('props.scaleContent'), icon: 'scaleIcon', type: 'checkbox', value: false },
      { id: 'color', label: t('props.pageColor'), icon: 'fill', value: color || '', placeholder: t('props.transparentHint') },
    ],
  });
  if (!values) return;
  applyPageSize(values.width, values.height, values.unit, values.scale);
  const c = values.color.trim() ? normalizeHex(values.color.trim()) : '';
  setPageColor(doc.svg, c ?? '');
  commit('pageSize');
}

/** A new page size; the drawing keeps its size on the page unless `scaleContent` (then the viewBox stays and the drawing grows with the page). */
function applyPageSize(width, height, unit, scaleContent) {
  const doc = activeDoc();
  const s = docSize(doc.svg);
  if (!(width > 0) || !(height > 0)) return;
  const vb = s.viewBox;
  let viewBox;
  if (scaleContent) viewBox = { ...vb };
  else {
    // User units stay the same size: the viewBox grows with the page.
    const userPx = s.userUnit;
    viewBox = { x: vb.x, y: vb.y, width: (width * UNIT_PX[unit]) / userPx, height: (height * UNIT_PX[unit]) / userPx };
  }
  setDocSize(doc.svg, { width, height, unit, viewBox });
}

// ───────────────────────── colours

function documentColors() {
  const doc = docShown();
  if (!doc) return [];
  const seen = new Map();
  for (const el of doc.svg.querySelectorAll('*')) {
    for (const prop of ['fill', 'stroke', 'stop-color', 'flood-color']) {
      const v = ownStyle(el, prop);
      const c = parseColor(v);
      if (c) { const hex = toHex(c); seen.set(hex, (seen.get(hex) ?? 0) + 1); }
    }
  }
  return [...seen].sort((a, b) => b[1] - a[1]).map(([c]) => c).slice(0, 96);
}

/** A palette click: fill (or stroke with Shift) of the selection, or the default style for new objects. */
function paletteColor(color, stroke) {
  const doc = activeDoc();
  const prop = stroke ? 'stroke' : 'fill';
  if (doc && hasSel()) {
    for (const el of sel()) {
      if (el.localName === 'g') { for (const child of el.querySelectorAll('path, rect, circle, ellipse, polygon, polyline, line, text')) setStyle(child, prop, color); continue; }
      setStyle(el, prop, color);
      if (prop === 'stroke' && color !== 'none' && !ownStyle(el, 'stroke-width')) setStyle(el, 'stroke-width', fmt(state.settings.defaultStrokeWidth || 1, 3));
    }
    commit(prop);
    return;
  }
  updateSettings({ [stroke ? 'defaultStroke' : 'defaultFill']: color }, { quiet: true });
  notify('info', t(stroke ? 'notice.defaultStroke' : 'notice.defaultFill', { color }));
}

/** The paint bucket: the current fill colour into an object (or the stroke colour into its stroke). */
function paintBucket(el, { stroke = false } = {}) {
  const s = state.settings;
  const color = stroke ? s.defaultStroke : s.defaultFill;
  const targets = el.localName === 'g' ? [...el.querySelectorAll('path, rect, circle, ellipse, polygon, polyline, line, text')] : [el];
  for (const target of targets) {
    setStyle(target, stroke ? 'stroke' : 'fill', color);
    if (stroke && color !== 'none' && !ownStyle(target, 'stroke-width')) setStyle(target, 'stroke-width', fmt(s.defaultStrokeWidth || 1, 3));
  }
  canvas.select([el]);
  commit(stroke ? 'stroke' : 'fill');
}

function applyPickedStyle(paint, { strokeOnly, fillOnly }) {
  const doc = activeDoc();
  if (hasSel()) {
    for (const el of sel()) {
      if (!strokeOnly) setStyle(el, 'fill', paint.fill);
      if (!fillOnly) { setStyle(el, 'stroke', paint.stroke); if (paint['stroke-width']) setStyle(el, 'stroke-width', paint['stroke-width']); }
    }
    commit('style');
    return;
  }
  const fill = normalizeHex(paint.fill) ?? (paint.fill === 'none' ? 'none' : null);
  const stroke = normalizeHex(paint.stroke) ?? (paint.stroke === 'none' ? 'none' : null);
  const patch = {};
  if (!strokeOnly && fill) patch.defaultFill = fill;
  if (!fillOnly && stroke) patch.defaultStroke = stroke;
  updateSettings(patch, { quiet: true });
  notify('info', t('notice.picked', { fill: patch.defaultFill ?? '—', stroke: patch.defaultStroke ?? '—' }));
  void doc;
}

// ───────────────────────── the properties panel: changes

/** A value from a panel control changed (`final`: the change event, not a live drag). */
function onPanelChange(el, final) {
  const doc = activeDoc();
  if (!doc) return;
  const d = el.dataset;
  const list = sel();
  const value = el.type === 'checkbox' ? el.checked : el.value;
  const num = (v) => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : null; };
  if (d.geom && final) { const n = num(value); if (n !== null) setGeometry(d.geom, n); return; }
  if (d.ctxGeom && final) { const n = num(value); if (n !== null) setGeometry(d.ctxGeom, n); return; }
  if (d.object && final) {
    const target = list[0];
    if (!target) return;
    if (d.object === 'id') { const id = String(value).trim().replace(/\s+/g, '-'); if (id && id !== target.id) { if (byId(doc.svg, id)) { notify('error', t('notice.idTaken', { id })); renderRightPanel(); return; } target.id = id; } }
    else if (d.object === 'label') setLabel(target, String(value).trim());
    else if (d.object === 'href') setHref(target, String(value).trim());
    else if (d.object === 'title') setChildText(target, 'title', String(value));
    commit('rename');
    return;
  }
  if (d.paintColor || d.paintHex) {
    const prop = d.paintColor ?? d.paintHex;
    const color = d.paintHex ? normalizeHex(String(value).trim()) : value;
    if (!color) { if (final) notify('error', t('notice.badColor', { value })); return; }
    for (const target of list) setPaintColor(target, prop, color);
    if (final) commit(prop); else canvas.renderOverlay();
    if (d.paintColor && !final) { const hex = el.closest('.color-row')?.querySelector('[data-paint-hex]'); if (hex) hex.value = color; }
    return;
  }
  if (d.styleNumber) {
    const n = num(value);
    if (n === null || !final) return;
    const scale = Number(d.scale) || 1;
    const v = n / scale;
    for (const target of list) setStyle(target, d.styleNumber, fmt(v, d.styleNumber === 'font-size' ? 2 : 4));
    if (d.styleNumber === 'stroke-width') for (const target of list) if (paintOf(target, 'stroke', doc.svg).type === 'none' && v > 0) setStyle(target, 'stroke', state.settings.defaultStroke === 'none' ? '#000000' : state.settings.defaultStroke);
    commit('style');
    return;
  }
  if (d.styleText && final) { for (const target of list) setStyle(target, d.styleText, String(value).trim()); commit('style'); return; }
  if (d.styleTextSelect && final) { for (const target of list) setStyle(target, d.styleTextSelect, value === 'normal' || value === 'auto' ? '' : value); commit('style'); return; }
  if ('dash' in d && final) {
    const width = parseFloat(ownStyle(list[0], 'stroke-width') || '1') || 1;
    const pattern = DASHES[value];
    for (const target of list) setStyle(target, 'stroke-dasharray', pattern ? pattern.split(' ').map((v) => fmt(Number(v) * Math.max(1, width / 2), 2)).join(' ') : '');
    commit('style');
    return;
  }
  if (d.marker && final) { for (const target of list) setMarker(target, d.marker, value, doc.svg); commit('style'); return; }
  if ('vectorEffect' in d && final) { for (const target of list) setStyle(target, 'vector-effect', value ? 'non-scaling-stroke' : ''); commit('style'); return; }
  if (d.stop) {
    const [prop, index, field] = d.stop.split(':');
    const g = ownGradient(list[0], prop, doc.svg);
    if (!g) return;
    const stops = gradientStops(g, doc.svg);
    const s = stops[Number(index)];
    if (!s) return;
    if (field === 'color') s.color = value;
    else { const n = num(value); if (n === null) return; s[field] = Math.max(0, Math.min(100, n)) / 100; }
    setStops(g, stops);
    for (const target of list.slice(1)) setStyle(target, prop, `url(#${g.id})`);
    if (final) commit('gradient'); else canvas.renderOverlay();
    return;
  }
  if (d.gradientAngle && final) {
    const n = num(value);
    if (n === null) return;
    const g = ownGradient(list[0], d.gradientAngle, doc.svg);
    if (!g) return;
    g.removeAttribute('gradientUnits');
    g.removeAttribute('gradientTransform');
    for (const [k, v] of Object.entries(angleToVector(n))) g.setAttribute(k, fmt(v, 4));
    commit('gradient');
    return;
  }
  if (d.gradientRadius && final) {
    const n = num(value);
    if (n === null) return;
    const g = ownGradient(list[0], d.gradientRadius, doc.svg);
    if (!g) return;
    g.setAttribute('r', fmt(g.getAttribute('gradientUnits') === 'userSpaceOnUse' ? n : n / 100, 4));
    commit('gradient');
    return;
  }
  if (d.gradientSpread && final) {
    const g = ownGradient(list[0], d.gradientSpread, doc.svg);
    if (g) { if (value === 'pad') g.removeAttribute('spreadMethod'); else g.setAttribute('spreadMethod', value); commit('gradient'); }
    return;
  }
  if ((d.patternKind || d.patternColor || d.patternSize) && final) {
    const prop = d.patternKind ?? d.patternColor ?? d.patternSize;
    const paint = paintOf(list[0], prop, doc.svg);
    const [kind0, color0] = (paint.el?.dataset?.msvPattern ?? 'dots:#333333').split(':');
    const kind = d.patternKind ? value : kind0;
    const color = d.patternColor ? value : color0;
    const size = d.patternSize ? Math.max(1, num(value) ?? 10) : parseFloat(paint.el?.getAttribute('width') ?? '10');
    if (kind === 'custom') return;
    const p = makePattern(doc.svg, kind, color, size);
    for (const target of list) setStyle(target, prop, `url(#${p.id})`);
    if (paint.el && usersOf(doc.svg, paint.id).length === 0) paint.el.remove();
    commit('pattern');
    return;
  }
  if (d.filterKind !== undefined && 'filterKind' in d && final) {
    for (const target of list) setFilter(target, doc.svg, value || null);
    commit('filter');
    return;
  }
  if (d.filterParam && final) {
    for (const target of list) {
      const f = filterOf(target, doc.svg);
      if (!f || f.kind === 'custom') continue;
      const v = el.type === 'color' ? value : num(value);
      if (v === null) continue;
      setFilter(target, doc.svg, f.kind, { ...f.params, [d.filterParam]: v });
    }
    commit('filter');
    return;
  }
  if (d.attrNumber && final) { const n = num(value); if (n === null) return; for (const target of list) { if (n === 0 && ['rx', 'ry'].includes(d.attrNumber)) target.removeAttribute(d.attrNumber); else target.setAttribute(d.attrNumber, fmt(n, 3)); } commit('shape'); return; }
  if (d.attrText && final) { for (const target of list) target.setAttribute(d.attrText, value); commit('shape'); return; }
  if (d.star && final) {
    const target = list[0];
    let o;
    try { o = JSON.parse(target.dataset.msvStar); } catch { return; }
    if (d.star === 'star') o.star = value === 'true';
    else { const n = num(value); if (n === null) return; o[d.star] = d.star === 'ratio' || d.star === 'rounding' ? Math.max(0, Math.min(100, n)) / 100 : n; if (d.star === 'corners') o.corners = Math.max(3, Math.min(100, Math.round(n))); }
    const replaced = applyStar(canvas, target, o);
    if (replaced !== target) canvas.select([replaced]);
    commit('shape');
    return;
  }
  if ('textContent' in d && final) { const target = list.find((x) => x.localName === 'text'); if (target) { ops.setTextLines(target, String(value).split('\n'), lineHeightOf(target)); commit('editText'); } return; }
  if ('textLineheight' in d && final) {
    const n = num(value);
    if (n === null) return;
    for (const target of list.filter((x) => x.localName === 'text')) ops.setTextLines(target, ops.textLines(target), n);
    commit('text');
    return;
  }
  if ('textOffset' in d && final) { const n = num(value); for (const target of list) target.querySelector('textPath')?.setAttribute('startOffset', `${fmt(n ?? 0, 1)}%`); commit('text'); return; }
  if ('lockRatio' in d) { state.lockRatio = Boolean(value); renderContextBar(); return; }
  // document
  if (d.doc && final) { onDocumentField(d.doc, value); return; }
  if ('docScaleContent' in d) { state.scaleContent = Boolean(value); return; }
  if (d.settingToggle) { updateSettings({ [d.settingToggle]: Boolean(value) }, { quiet: true }); return; }
  if (d.settingNumber && final) { const n = num(value); if (n !== null) updateSettings({ [d.settingNumber]: n }, { quiet: true }); return; }
  if (d.settingColor && final) { updateSettings({ [d.settingColor]: value }, { quiet: true }); return; }
  if (d.settingNone) { updateSettings({ [d.settingNone]: value ? 'none' : (d.settingNone === 'defaultFill' ? '#4f8ef7' : '#1d3f8a') }, { quiet: true }); return; }
  // layers panel
  if ('layerOpacity' in d && final) { const n = num(value); if (n !== null && doc.layer) { setStyle(doc.layer, 'opacity', n >= 100 ? '' : fmt(n / 100, 3)); commit('layer'); } return; }
  if ('layerBlend' in d && final) { if (doc.layer) { setStyle(doc.layer, 'mix-blend-mode', value === 'normal' ? '' : value); commit('layer'); } return; }
  // align panel
  if ('alignRelative' in d) { state.align.relative = value; return; }
  if ('alignGroup' in d) { state.align.asGroup = Boolean(value); return; }
  if (d.transformField && final) { const n = num(value); if (n !== null) state.transform[d.transformField] = n; return; }
  if ('transformEach' in d) { state.transform.each = Boolean(value); return; }
  // XML
  if (d.xmlAttr && final) {
    const target = list.length === 1 ? list[0] : doc.svg;
    try {
      if (d.xmlAttr.includes(':') && !d.xmlAttr.startsWith('xml')) target.setAttributeNS(target.getAttributeNode(d.xmlAttr)?.namespaceURI ?? null, d.xmlAttr, value); else target.setAttribute(d.xmlAttr, value);
    } catch (error) { notify('error', String(error.message)); return; }
    commit('xml');
    return;
  }
  // tool options
  if (d.toolOption && final) {
    const [tool, key] = d.toolOption.split(':');
    const n = num(value);
    if (n === null) return;
    const min = Number(el.dataset.min); const max = Number(el.dataset.max);
    setToolOption(tool, key, Math.max(Number.isFinite(min) ? min : -Infinity, Math.min(Number.isFinite(max) ? max : Infinity, n)));
    return;
  }
  if (d.toolText && final) { const [tool, key] = d.toolText.split(':'); setToolOption(tool, key, String(value)); return; }
  if ('symbolFilter' in d) { state.symbolFilter = String(value); renderLeftPanel(); return; }
  if ('sourceLive' in d) { updateSettings({ sourceLive: Boolean(value) }, { quiet: true }); return; }
}

function setChildText(el, tag, text) {
  let child = el.querySelector(`:scope > ${tag}`);
  if (!text) { child?.remove(); return; }
  if (!child) { child = create(tag); el.insertBefore(child, el.firstChild); }
  child.textContent = text;
}

function onDocumentField(field, value) {
  const doc = activeDoc();
  const s = docSize(doc.svg);
  if (field === 'width' || field === 'height') {
    const n = parseFloat(value);
    if (!(n > 0)) return;
    applyPageSize(field === 'width' ? n : s.width, field === 'height' ? n : s.height, s.unit, state.scaleContent);
  } else if (field === 'unit') {
    // The same page in another unit.
    const k = UNIT_PX[s.unit] / UNIT_PX[value];
    setDocSize(doc.svg, { width: s.width * k, height: s.height * k, unit: value, viewBox: s.viewBox });
  } else if (field === 'viewBox') {
    const v = String(value).trim().split(/[\s,]+/).map(Number);
    if (v.length !== 4 || v.some((x) => !Number.isFinite(x)) || v[2] <= 0 || v[3] <= 0) { notify('error', t('notice.badViewBox')); renderRightPanel(); return; }
    doc.svg.setAttribute('viewBox', v.map((x) => fmt(x, 4)).join(' '));
  } else if (field === 'pageColor') setPageColor(doc.svg, value);
  else if (field === 'transparent') setPageColor(doc.svg, value ? '' : '#ffffff');
  else if (field === 'title') setChildText(doc.svg, 'title', String(value));
  else if (field === 'desc') setChildText(doc.svg, 'desc', String(value));
  commit('pageSize');
}

/** Clicks in the properties panel (paint kinds, toggles, stops, presets, panel buttons). Returns true when handled. */
function onPanelClick(target) {
  const doc = activeDoc();
  if (!doc) return false;
  const list = sel();
  const seg = target.closest('[data-seg-value]');
  const group = seg?.closest('.segmented');
  const paintType = group?.dataset.paintType ? group : null;
  if (paintType) {
    const prop = paintType.dataset.paintType;
    const kind = seg.dataset.segValue;
    for (const el of list) {
      if (kind === 'none') setStyle(el, prop, 'none');
      else if (kind === 'unset') { setStyle(el, prop, ''); setStyle(el, `${prop}-opacity`, ''); }
      else if (kind === 'color') {
        const p = paintOf(el, prop, doc.svg);
        const color = p.type === 'color' ? p.color : p.el ? gradientStops(p.el, doc.svg)[0]?.color ?? '#000000' : prop === 'fill' ? state.settings.defaultFill === 'none' ? '#4f8ef7' : state.settings.defaultFill : state.settings.defaultStroke === 'none' ? '#000000' : state.settings.defaultStroke;
        setStyle(el, prop, color);
        if (prop === 'stroke' && !ownStyle(el, 'stroke-width')) setStyle(el, 'stroke-width', '1');
      } else if (kind === 'linear' || kind === 'radial') applyGradient(el, prop, kind, doc.svg);
      else if (kind === 'pattern') { const p = paintOf(el, prop, doc.svg); const pat = makePattern(doc.svg, 'stripes', p.type === 'color' ? p.color : '#333333'); setStyle(el, prop, `url(#${pat.id})`); }
    }
    commit(prop);
    return true;
  }
  if (group?.dataset.styleChoice) { for (const el of list) setStyle(el, group.dataset.styleChoice, seg.dataset.segValue === 'nonzero' || seg.dataset.segValue === 'start' || seg.dataset.segValue === 'butt' || seg.dataset.segValue === 'miter' ? '' : seg.dataset.segValue); commit('style'); return true; }
  if (group && 'paintOrder' in group.dataset) { for (const el of list) setStyle(el, 'paint-order', seg.dataset.segValue === 'stroke' ? 'stroke fill markers' : ''); commit('style'); return true; }
  if (group && 'starKind' in group.dataset) { onPanelChange({ dataset: { star: 'star' }, type: 'button', value: seg.dataset.segValue }, true); return true; }
  const stopAdd = target.closest('[data-stop-add]');
  if (stopAdd) {
    const prop = stopAdd.dataset.stopAdd;
    const g = ownGradient(list[0], prop, doc.svg);
    if (!g) return true;
    const stops = gradientStops(g, doc.svg);
    // A stop in the middle of the widest gap.
    let at = 0; let gap = -1;
    for (let i = 0; i < stops.length - 1; i += 1) if (stops[i + 1].offset - stops[i].offset > gap) { gap = stops[i + 1].offset - stops[i].offset; at = i; }
    const a = stops[at]; const b = stops[at + 1] ?? a;
    const ca = parseColor(a.color); const cb = parseColor(b.color);
    stops.splice(at + 1, 0, { offset: (a.offset + b.offset) / 2, color: toHex({ r: (ca.r + cb.r) / 2, g: (ca.g + cb.g) / 2, b: (ca.b + cb.b) / 2 }), opacity: (a.opacity + b.opacity) / 2 });
    setStops(g, stops);
    commit('gradient');
    return true;
  }
  const stopRemove = target.closest('[data-stop-remove]');
  if (stopRemove) {
    const [prop, index] = stopRemove.dataset.stopRemove.split(':');
    const g = ownGradient(list[0], prop, doc.svg);
    if (!g) return true;
    const stops = gradientStops(g, doc.svg);
    if (stops.length <= 2) return true;
    stops.splice(Number(index), 1);
    setStops(g, stops);
    commit('gradient');
    return true;
  }
  const reverse = target.closest('[data-gradient-reverse]');
  if (reverse) {
    const g = ownGradient(list[0], reverse.dataset.gradientReverse, doc.svg);
    if (g) { setStops(g, gradientStops(g, doc.svg).map((s) => ({ ...s, offset: 1 - s.offset })).reverse()); commit('gradient'); }
    return true;
  }
  const preset = target.closest('[data-gradient-preset]');
  if (preset) {
    const [prop, id] = preset.dataset.gradientPreset.split(':');
    const p = GRADIENT_PRESETS.find((g) => g.id === id);
    const g = ownGradient(list[0], prop, doc.svg);
    if (g && p) { setStops(g, p.stops); for (const el of list.slice(1)) setStyle(el, prop, `url(#${g.id})`); commit('gradient'); }
    return true;
  }
  const textToggle = target.closest('[data-text-toggle]');
  if (textToggle) {
    const kind = textToggle.dataset.textToggle;
    for (const el of list.filter((x) => x.localName === 'text')) {
      if (kind === 'bold') { const w = ownStyle(el, 'font-weight'); setStyle(el, 'font-weight', w === 'bold' || Number(w) >= 600 ? '' : 'bold'); }
      else if (kind === 'italic') setStyle(el, 'font-style', ownStyle(el, 'font-style') === 'italic' ? '' : 'italic');
      else {
        const deco = ownStyle(el, 'text-decoration');
        const word = kind === 'underline' ? 'underline' : 'line-through';
        const parts = new Set(deco.split(/\s+/).filter((w) => w && w !== 'none'));
        if (parts.has(word)) parts.delete(word); else parts.add(word);
        setStyle(el, 'text-decoration', [...parts].join(' '));
      }
    }
    commit('text');
    return true;
  }
  const toolOpen = target.closest('[data-tool-open]');
  if (toolOpen) { setTool(toolOpen.dataset.toolOpen); return true; }
  return false;
}

// ───────────────────────── layers and objects panels

function layerAction(action) {
  const doc = activeDoc();
  const layers = layersOf(doc.svg);
  const current = doc.layer;
  if (action === 'add') {
    const name = t('layer.defaultName', { n: layers.length + 1 });
    doc.layer = addLayer(doc.svg, name, current);
    canvas.select([]);
    commit('layerAdd');
    return;
  }
  if (!current) return;
  const index = layers.indexOf(current);
  if (action === 'delete') {
    current.remove();
    doc.layer = layers[index - 1] ?? layers[index + 1] ?? null;
    canvas.select([]);
    commit('layerDelete');
  } else if (action === 'up' && layers[index + 1]) { layers[index + 1].after(current); commit('layer'); }
  else if (action === 'down' && layers[index - 1]) { layers[index - 1].before(current); commit('layer'); }
  else if (action === 'duplicate') {
    const copy = current.cloneNode(true);
    ops.freshIds(copy, doc.svg);
    setLabel(copy, `${labelOf(current) || current.id} ${t('layer.copy')}`);
    current.after(copy);
    doc.layer = copy;
    commit('layerAdd');
  } else if (action === 'merge' && layers[index - 1]) {
    const below = layers[index - 1];
    const P = ops.docMatrix(below, doc.svg);
    for (const el of [...current.children]) { const m = compose(invert(P), ops.docMatrix(el, doc.svg)); below.appendChild(el); ops.applyMatrixOnly(el, m); }
    current.remove();
    doc.layer = below;
    commit('layer');
  }
}

async function renameLayer(layer) {
  const values = await formDialog({ title: t('layer.rename'), icon: 'layers', fields: [{ id: 'name', label: t('field.name'), icon: 'edit', value: labelOf(layer) || layer.id, autofocus: true }] });
  if (!values?.name?.trim()) return;
  setLabel(layer, values.name.trim());
  commit('layer');
}

function insertSymbol(id, at = null) {
  const doc = activeDoc();
  const item = libraryItem(id);
  if (!doc || !item) return;
  const s = state.settings;
  const markup = libraryMarkup(item, { fill: s.defaultFill, stroke: s.defaultStroke, strokeWidth: 2 });
  const g = create('g', { id: uniqueId(doc.svg, id) });
  setLabel(g, item[lang()]);
  g.innerHTML = markup;
  container().appendChild(g);
  // 100 user units of the library, sized to a fifth of the page's smaller side (at least 40).
  const vb = docSize(doc.svg).viewBox;
  const size = Math.max(8, Math.min(vb.width, vb.height) / 5);
  const p = at ?? placePoint();
  const local = apply(invert(containerMatrix()), p);
  ops.applyMatrixOnly(g, compose(translate(local.x - size / 2, local.y - size / 2), scaleAt(size / 100, size / 100, 0, 0)));
  // A single shape needs no group around it.
  let out = g;
  if (g.children.length === 1) { [out] = ops.ungroup(g, doc.svg); setLabel(out, item[lang()]); if (!out.id || byId(doc.svg, out.id) !== out) out.id = uniqueId(doc.svg, id); }
  if (state.settings.optimizeTransforms && out.localName !== 'g') ops.bakeTransform(out, doc.svg, { ...transformOptions(), scaleStroke: false });
  canvas.select([out]);
  commit('draw:symbol');
}

function insertDocSymbol(id, at = null) {
  const doc = activeDoc();
  const sym = byId(doc.svg, id);
  if (!sym) return;
  const vb = (sym.getAttribute('viewBox') ?? '0 0 100 100').split(/[\s,]+/).map(Number);
  const size = Math.max(16, Math.min(docSize(doc.svg).viewBox.width, docSize(doc.svg).viewBox.height) / 5);
  const p = at ?? placePoint();
  const local = apply(invert(containerMatrix()), p);
  const h = (size * (vb[3] || 1)) / (vb[2] || 1);
  const use = newElement('use', { x: fmt(local.x - size / 2), y: fmt(local.y - h / 2), width: fmt(size), height: fmt(h) }, null);
  setHref(use, `#${id}`);
  canvas.select([use]);
  commit('draw:symbol');
}

// ───────────────────────── source panel

let sourceTimer = 0;
let sourceDirty = false;

function syncSource(force) {
  const doc = docShown();
  if (!source || !sourceVisible()) { sourceDirty = true; return; }
  if (!doc) { source.setText(''); return; }
  if (source.hasFocus() && !force) return;
  source.setText(serializeSvg(doc.svg, { pretty: true }));
  sourceDirty = false;
  setSourceState(doc.sourceError ? 'error' : 'ok');
}

function onSourceEdit(text) {
  const doc = activeDoc();
  if (!doc) return;
  setSourceState('editing');
  clearTimeout(sourceTimer);
  if (state.settings.sourceLive === false) return;
  sourceTimer = setTimeout(() => applySource(text, false), 700);
}

function applySource(text = source.text(), focusBack = true) {
  const doc = activeDoc();
  if (!doc) return;
  let svg;
  try {
    svg = prepare(parseSvg(text));
  } catch (error) {
    doc.sourceError = { message: error.message, line: error.line };
    setSourceState('error', error.message);
    scheduleProblems(0);
    return;
  }
  doc.sourceError = null;
  const layerId = doc.layer?.id;
  const paths = selectionPaths(doc);
  canvas.replaceSvg(svg);
  doc.svg = svg;
  doc.layer = (layerId && byId(svg, layerId)) || layersOf(svg).pop() || null;
  doc.context = null;
  doc.selection = paths.map((p) => atPath(svg, p)).filter(Boolean);
  commit('sourceEdit', { keepSource: true });
  setSourceState('ok');
  if (focusBack) source.focus();
}

function setSourceState(kind, message = '') {
  const el = root.querySelector('[data-source-state]');
  if (!el) return;
  el.className = `source-state ${kind}`;
  el.innerHTML = `${icon(kind === 'error' ? 'error' : kind === 'editing' ? 'edit' : 'check', 'icon tiny')}<span>${escapeHtml(kind === 'error' ? t('source.error', { message: message.slice(0, 90) }) : kind === 'editing' ? t('source.editing') : t('source.ok'))}</span>`;
}

function revealInSource() {
  const el = sel()[0];
  if (!el) return;
  const needle = el.id ? `id="${el.id}"` : null;
  if (needle) source.reveal(needle);
}

// ───────────────────────── start page

function renderStartPage() {
  const host = root.querySelector('#start-page');
  const scrollTop = host.querySelector('.start-scroll')?.scrollTop ?? 0;
  startCards?.destroy();
  host.innerHTML = startPageHtml(appApi);
  startCards = startBoard(host.querySelector('.start-board'), {
    saved: state.settings.startLayout,
    reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    onSave: (layout) => { state.settings.startLayout = layout; storeSettings(store, state.settings); },
  });
  host.querySelector('.start-scroll').scrollTop = scrollTop;
  const bg = host.querySelector('.start-bg');
  startBackground?.destroy();
  startBackground = new AnimatedBackground(bg, { colors: backgroundColors, speed: () => state.settings.animationSpeed / 100, kind: state.settings.animation, vivid: true });
  if (state.settings.backgroundKind === 'animated') startBackground.start(); else startBackground.draw();
  scheduleBackgroundRotation();
}

function stopStartPage() {
  startBackground?.destroy();
  startBackground = null;
  startCards?.destroy();
  startCards = null;
  const host = root.querySelector('#start-page');
  if (host && host.innerHTML) host.innerHTML = '';
  clearTimeout(rotateTimer);
}

function backgroundColors() {
  const theme = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme);
  return { bg: theme.colors.bg, accent: theme.colors.accent, text: theme.colors.text, dark: theme.dark, danger: '#e5484d' };
}

let rotateTimer = 0;
function scheduleBackgroundRotation() {
  clearTimeout(rotateTimer);
  const seconds = state.settings.animationInterval;
  if (!seconds || state.settings.backgroundKind !== 'animated') return;
  rotateTimer = setTimeout(() => {
    if (!startBackground) return;
    const kind = state.settings.animationRandom ? ANIMATIONS[Math.floor(Math.random() * ANIMATIONS.length)] : ANIMATIONS[(ANIMATIONS.indexOf(state.settings.animation) + 1) % ANIMATIONS.length];
    updateSettings({ animation: kind }, { quiet: true });
  }, seconds * 1000);
}

function showStartPage(show = true) {
  if (!show && !state.docs.length) return;
  if (textEditor) finishTextEdit(true);
  state.showStart = show;
  if (!show) { canvas.setDoc(activeDoc()); syncSource(true); }
  renderAll();
}

async function onStartAction(target) {
  const value = target.dataset.value;
  switch (target.dataset.start) {
    case 'open': return openWithDialog();
    case 'open-folder-explorer': return chooseExplorerRoot();
    case 'new': return newDocument();
    case 'new-custom': return newCustomDialog();
    case 'paste-new': return pasteAsNew();
    case 'template': return newFromTemplate(value);
    case 'sample': return openSample(value);
    case 'open-recent': return openRecent(value);
    case 'remove-recent': state.recent = removeRecent(state.recent, value); storeRecent(store, state.recent); return renderStartPage();
    case 'clear-recent': state.recent = []; storeRecent(store, []); notify('success', t('notice.recentCleared')); return renderStartPage();
    case 'open-folder': return setExplorerRoot(value);
    case 'remove-folder': state.recentDirs = removeRecent(state.recentDirs, value); storeRecentDirs(store, state.recentDirs); return renderStartPage();
    case 'clear-folders': state.recentDirs = []; storeRecentDirs(store, []); return renderStartPage();
    case 'arrange': return startCards?.arrange();
    case 'back': return showStartPage(false);
    case 'pick-theme': return updateSettings({ theme: value });
    case 'theme-settings': return openSettings(appApi, 'appearance');
    case 'start-settings': return openSettings(appApi, 'start');
    case 'settings': return run('settings');
    case 'language': return run('language');
    case 'about': return run('about');
    case 'exit': return run('exit');
    case 'shortcuts': return run('shortcuts');
    case 'help-menu': return showMenu(menus().help, target);
    case 'guide': return openGuide();
    case 'animation': updateSettings({ animation: value, backgroundKind: 'animated' }, { quiet: true }); return notify('info', t('notice.animation', { name: t(`animation.${value}`) }));
    case 'shuffle': {
      const others = ANIMATIONS.filter((kind) => kind !== state.settings.animation);
      const kind = others[Math.floor(Math.random() * others.length)];
      updateSettings({ animation: kind, backgroundKind: 'animated' }, { quiet: true });
      return notify('info', t('notice.animation', { name: t(`animation.${kind}`) }));
    }
    case 'still': return updateSettings({ backgroundKind: state.settings.backgroundKind === 'animated' ? 'static' : 'animated' });
    default: return undefined;
  }
}

// ───────────────────────── explorer

async function loadPlaces() {
  if (!desktop || state.explorer.places) return;
  state.explorer.places = await native.explorerPlaces().catch(() => []);
  if (!state.explorer.root) {
    const home = state.explorer.places.find((p) => p.kind === 'documents') ?? state.explorer.places[0];
    if (home) state.explorer.root = home.path;
  }
  renderLeftPanel();
}

const loading = new Set();
async function loadDir(dir) {
  if (loading.has(dir)) return;
  loading.add(dir);
  try { state.explorer.cache.set(dir, await native.listDir(dir, state.explorer.showHidden)); } catch (error) { state.explorer.cache.set(dir, Object.assign([], { error: String(error?.message ?? error) })); }
  loading.delete(dir);
  if (state.settings.leftTab === 'explorer') renderLeftPanel();
}

function setExplorerRoot(dir) {
  state.explorer.root = dir;
  state.explorer.expanded.clear();
  updateSettings({ explorerRoot: dir, leftOpen: true, leftTab: 'explorer' });
}

async function chooseExplorerRoot() {
  const dir = await native.chooseFolder(state.explorer.root);
  if (dir) setExplorerRoot(dir);
}

function revealInExplorer(path) {
  const dir = dirName(path);
  if (!state.explorer.root || !samePath(path.slice(0, state.explorer.root.length), state.explorer.root)) state.explorer.root = dir;
  let current = dir;
  while (current && current.length > state.explorer.root.length) { state.explorer.expanded.add(current); current = dirName(current); }
  state.explorer.cache.delete(dir);
  updateSettings({ explorerRoot: state.explorer.root, leftOpen: true, leftTab: 'explorer' });
}

function explorerAction(action) {
  const ex = state.explorer;
  if (action === 'up' && ex.root && dirName(ex.root)) setExplorerRoot(dirName(ex.root).replace(/^([A-Za-z]:)$/, '$1\\'));
  else if (action === 'choose') chooseExplorerRoot();
  else if (action === 'docFolder' && activeDoc()?.path) revealInExplorer(activeDoc().path);
  else if (action === 'refresh') { ex.cache.clear(); ex.places = null; loadPlaces(); renderLeftPanel(); }
  else if (action === 'hidden') updateSettings({ showHidden: !state.settings.showHidden });
  else if (action === 'allFiles') { ex.allFiles = !ex.allFiles; renderLeftPanel(); }
  else if (action === 'collapseAll') { ex.expanded.clear(); renderLeftPanel(); }
}

// ───────────────────────── context menus

function canvasMenu(event, p) {
  const tool = canvas.tool;
  if (tool === nodeTool && nodeTool.el) {
    showMenu([
      ...['corner', 'smooth', 'symmetric', 'auto'].map((id) => ({ label: t(`node.${id}`), icon: { corner: 'nodeCorner', smooth: 'nodeSmooth', symmetric: 'nodeSymmetric', auto: 'nodeAuto' }[id], disabled: !nodeTool.picked.size, run: () => nodeTool.command(canvas, id) })),
      'sep',
      ...['line', 'curve', 'add', 'delete', 'join', 'break', 'close'].map((id) => ({ label: t(`node.${id}`), icon: { line: 'segLine', curve: 'segCurve', add: 'nodeAdd', delete: 'nodeDelete', join: 'nodeJoin', break: 'nodeBreak', close: 'pathClose' }[id], disabled: !nodeTool.picked.size, run: () => nodeTool.command(canvas, id) })),
      'sep', ...menuItems(['tool-select']),
    ], { left: event.clientX, top: event.clientY });
    return;
  }
  // A right click on something not selected selects it first.
  const hit = canvas.hitTest(p);
  if (hit && !sel().includes(hit)) canvas.select([hit]);
  const items = hasSel()
    ? [...menuItems(['cut', 'copy', 'paste', 'pasteInPlace', 'duplicate', 'delete', 'sep', 'group', 'ungroup', 'enterGroup', 'sep', 'raiseTop', 'raise', 'lower', 'lowerBottom', 'sep', 'flipH', 'flipV', 'rotateCW', 'rotateCCW', 'sep', 'toPath', 'union', 'difference', 'sep', 'copyStyle', 'pasteStyle', 'rename', 'lock', 'hide', 'sep']),
      { label: t('submenu.clip'), icon: 'clip', items: menuItems(['clipSet', 'clipRelease', 'maskSet', 'maskRelease']) },
      { label: t('menu.filters'), icon: 'filterIcon', items: menus().filters },
      ...menuItems(['sep', 'fitSelection', 'xmlPanel'])]
    : [...menuItems(['paste', 'pasteInPlace', 'sep', 'selectAll', 'selectAllLayers', 'sep', 'zoomIn', 'zoomOut', 'fitPage', 'fitDrawing', 'sep', 'toggleGrid', 'toggleGuides', 'toggleSnap', 'sep', 'docProps', 'exitGroup'])];
  showMenu(items, { left: event.clientX, top: event.clientY });
}

// ───────────────────────── exit

async function requestExit() {
  if (textEditor) finishTextEdit(true);
  for (const doc of [...state.docs]) if (isDirty(doc) && !(await confirmClose(doc))) return false;
  saveSessionNow();
  await native.quitApp();
  return true;
}

function toggleFocusMode() {
  state.focusMode = !state.focusMode;
  native.windowCommand('fullscreen');
  if (!desktop) {
    if (state.focusMode) document.documentElement.requestFullscreen?.().catch(() => {}); else if (document.fullscreenElement) document.exitFullscreen?.();
  }
  renderAll();
  canvas.layout();
}

// ───────────────────────── events

const SHORTCUTS = Object.entries(commands).filter(([, c]) => c.key && c.key !== 'Alt+F4').map(([id, c]) => [id, c.key]);

function keyOf(event) {
  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.shiftKey && !['*', '#', '%', '|', '!', '^', '+'].includes(event.key)) parts.push('Shift');
  if (event.altKey) parts.push('Alt');
  let key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (event.code?.startsWith('Digit') && (event.ctrlKey || event.altKey)) key = event.code.slice(5);
  if (event.code?.startsWith('Numpad') && /^Numpad\d$/.test(event.code)) key = event.code.slice(6);
  if (key === '_') key = '-';
  if (key === 'Add') key = '+';
  if (key === 'Subtract') key = '-';
  parts.push(key);
  return parts.join('+');
}

function matches(commandKey, key) {
  if (commandKey === key) return true;
  const norm = (k) => k.split('+').sort().join('+');
  return norm(commandKey) === norm(key) || (commandKey === 'Ctrl+=' && (key === 'Ctrl+Shift+=' || key === 'Ctrl++')) || (commandKey === '+' && key === '=');
}

function handleShortcut(event) {
  if (event.isComposing || dialogOpen()) return false;
  const key = keyOf(event);
  if (key === 'Ctrl+Tab' || key === 'Ctrl+Shift+Tab') {
    if (state.docs.length > 1) {
      const index = state.docs.indexOf(activeDoc());
      activate(state.docs[(index + (event.shiftKey ? -1 : 1) + state.docs.length) % state.docs.length]);
    }
    event.preventDefault();
    return true;
  }
  // The tool first (node keys, pen Enter / Backspace).
  if (onDoc() && canvas.tool?.keyDown?.(canvas, event)) { event.preventDefault(); renderContextBar(); return true; }
  // Arrows nudge the selection (Shift ×10, Alt: one screen pixel).
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (onDoc() && arrows[event.key] && !event.ctrlKey && hasSel()) {
    const step = event.altKey ? 1 / canvas.scale : state.settings.nudge * (event.shiftKey ? 10 : 1);
    nudge(arrows[event.key][0] * step, arrows[event.key][1] * step);
    event.preventDefault();
    return true;
  }
  if (onDoc() && arrows[event.key] && event.ctrlKey) {
    canvas.panBy(-arrows[event.key][0] * 60, -arrows[event.key][1] * 60);
    event.preventDefault();
    return true;
  }
  if (event.key === 'Escape' && onDoc()) {
    if (canvas.tool?.cancel && (canvas.tool.state || canvas.tool.nodes?.length || canvas.tool.points)) { canvas.cancelTool(); canvas.tool.activate?.(canvas); canvas.renderOverlay(); event.preventDefault(); return true; }
    if (hasSel()) { canvas.select([]); event.preventDefault(); return true; }
    if (activeDoc().context) { exitGroup(); event.preventDefault(); return true; }
    if (state.settings.tool !== 'select') { setTool('select'); event.preventDefault(); return true; }
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && onDoc() && hasSel()) { run('delete'); event.preventDefault(); return true; }
  const hit = SHORTCUTS.find(([, k]) => matches(k, key));
  if (!hit) return false;
  const [id] = hit;
  if (!commandEnabled(id)) return false;
  event.preventDefault();
  run(id);
  return true;
}

function stepFromButton(button) {
  const wrap = button.closest('[data-stepper], .stepper');
  const input = wrap?.querySelector('input');
  if (!input || input.disabled) return;
  const step = Number(input.dataset.stepsize) || 1;
  const min = Number(input.dataset.min);
  const max = Number(input.dataset.max);
  const current = parseFloat(String(input.value).replace(',', '.')) || 0;
  let next = current + Number(button.dataset.step) * step;
  if (Number.isFinite(min)) next = Math.max(min, next);
  if (Number.isFinite(max)) next = Math.min(max, next);
  input.value = fmt(next, 4);
  onPanelChange(input, true);
}

function wireEvents() {
  root.addEventListener('click', (event) => {
    const target = event.target;
    const start = target.closest('[data-start]');
    if (start && root.querySelector('#start-page').contains(start)) { onStartAction(start).catch(showError); return; }
    const stepButton = target.closest('[data-step]');
    if (stepButton && stepButton.closest('.stepper') && !stepButton.closest('.toolbar-zoom') && !stepButton.closest('.status-zoom')) { stepFromButton(stepButton); return; }
    const tabClose = target.closest('[data-tab-close]');
    if (tabClose) { event.stopPropagation(); closeDocument(state.docs.find((doc) => doc.id === Number(tabClose.dataset.tabClose))); return; }
    const tab = target.closest('[data-tab]');
    if (tab) { activate(state.docs.find((doc) => doc.id === Number(tab.dataset.tab))); return; }
    if (target.closest('[data-tab-add]')) { run('new'); return; }
    const scroll = target.closest('[data-tab-scroll]');
    if (scroll) { const strip = root.querySelector('.tab-strip'); strip.scrollBy({ left: Number(scroll.dataset.tabScroll) * Math.max(160, strip.clientWidth * 0.6) }); setTimeout(updateTabNav, 50); return; }
    const menu = target.closest('[data-menu]');
    if (menu) { if (menuKey() === menu.dataset.menu) closeMenu(); else openMenubarMenu(menu.dataset.menu); return; }
    const panelTab = target.closest('[data-panel-tab]') ?? target.closest('[data-panel-open]');
    if (panelTab) { const [side, tabId] = (panelTab.dataset.panelTab ?? panelTab.dataset.panelOpen).split(':'); openPanelTab(side, tabId); return; }
    const collapse = target.closest('[data-panel-collapse]');
    if (collapse) { updateSettings({ [`${collapse.dataset.panelCollapse}Open`]: false }); return; }
    const expand = target.closest('[data-panel-expand]');
    if (expand) { updateSettings({ [`${expand.dataset.panelExpand}Open`]: true }); return; }
    // palette (the + opens the system colour chooser; Shift: for the stroke)
    if (target.closest('.pal-custom-button')) { pickerStroke = event.shiftKey; return; }
    const pal = target.closest('[data-pal]');
    if (pal) { paletteColor(pal.dataset.pal, event.shiftKey); return; }
    const swatch = target.closest('[data-swatch]');
    if (swatch) { paletteColor(swatch.dataset.swatch, event.shiftKey); return; }
    const swRemove = target.closest('[data-swatch-remove]');
    if (swRemove) { updateSettings({ swatches: state.settings.swatches.filter((c) => c !== swRemove.dataset.swatchRemove) }, { quiet: true }); renderPalette(); return; }
    const swAdd = target.closest('[data-swatch-add]');
    if (swAdd) {
      const add = swAdd.dataset.swatchAdd === 'used' ? documentColors() : sel().map((el) => paintOf(el, 'fill', activeDoc().svg)).filter((p) => p.type === 'color').map((p) => p.color);
      updateSettings({ swatches: [...new Set([...state.settings.swatches, ...add])].slice(0, 120) }, { quiet: true });
      renderPalette();
      return;
    }
    if (target.closest('[data-swatch-clear]')) { updateSettings({ swatches: [] }, { quiet: true }); renderPalette(); return; }
    // tool bar of the current tool
    const nodeCmd = target.closest('[data-node-cmd]');
    if (nodeCmd) { nodeTool.command(canvas, nodeCmd.dataset.nodeCmd); renderContextBar(); return; }
    if (target.closest('[data-shape-menu]')) {
      // Every ready-made shape, each with its picture.
      showMenu(SHAPE_IDS.map((id) => ({ label: t(`shape.${id}`), flag: shapePreview(id), checked: opt('shape').kind === id, run: () => setToolOption('shape', 'kind', id) })), target.closest('[data-shape-menu]'));
      return;
    }
    const toolToggle = target.closest('[data-tool-toggle]');
    if (toolToggle) {
      const [tool, key] = toolToggle.dataset.toolToggle.split(':');
      if (tool === 'text' && key === 'bold') setToolOption('text', 'fontWeight', opt('text').fontWeight === 'bold' ? 'normal' : 'bold');
      else if (tool === 'text' && key === 'italic') setToolOption('text', 'fontStyle', opt('text').fontStyle === 'italic' ? 'normal' : 'italic');
      else setToolOption(tool, key, !opt(tool)[key]);
      return;
    }
    const toolSet = target.closest('[data-tool-set]');
    if (toolSet) { const [tool, key, v] = toolSet.dataset.toolSet.split(':'); setToolOption(tool, key, v === 'true' ? true : v === 'false' ? false : v); return; }
    const gradTarget = target.closest('[data-gradient-target]');
    if (gradTarget) { gradientTool.prop = gradTarget.dataset.gradientTarget; renderContextBar(); canvas.renderOverlay(); return; }
    if (target.closest('[data-ctx-lock]')) { state.lockRatio = !state.lockRatio; renderContextBar(); renderRightPanel(); return; }
    // layers panel
    const layerBtn = target.closest('[data-layer-action]');
    if (layerBtn) { layerAction(layerBtn.dataset.layerAction); return; }
    const layerToggle = target.closest('[data-layer-toggle]');
    if (layerToggle) {
      const layer = byId(activeDoc().svg, layerToggle.dataset.id);
      if (layer) { if (layerToggle.dataset.layerToggle === 'hide') setHidden(layer, !isHidden(layer)); else setLocked(layer, !isLocked(layer)); canvas.select(sel().filter((el) => !layer.contains(el))); commit('layer'); }
      return;
    }
    const layerRow = target.closest('[data-layer]');
    if (layerRow) { const doc = activeDoc(); doc.layer = byId(doc.svg, layerRow.dataset.layer); doc.context = null; renderLeftPanel(); renderStatus(); return; }
    // objects panel
    const objToggle = target.closest('[data-obj-toggle]');
    if (objToggle) {
      const el = objFromKey(objToggle.dataset.objToggle);
      if (el) { const set = isLayer(el) ? state.treeOpen.closed : state.treeOpen.open; const k = el.id || null; if (set.has(k)) set.delete(k); else set.add(k); renderLeftPanel(); }
      return;
    }
    const objHide = target.closest('[data-obj-hide]');
    if (objHide) { const el = objFromKey(objHide.dataset.objHide); if (el) { setHidden(el, !isHidden(el)); commit('hide'); } return; }
    const objLock = target.closest('[data-obj-lock]');
    if (objLock) { const el = objFromKey(objLock.dataset.objLock); if (el) { setLocked(el, !isLocked(el)); if (isLocked(el)) canvas.select(sel().filter((x) => x !== el)); commit('lock'); } return; }
    const obj = target.closest('[data-obj]');
    if (obj) {
      const el = objFromKey(obj.dataset.obj);
      const doc = activeDoc();
      if (!el || !doc) return;
      if (el === doc.svg) { canvas.select([]); return; }
      if (isLayer(el)) { doc.layer = el; doc.context = null; renderLeftPanel(); renderStatus(); return; }
      // Selecting something inside a group enters that group.
      const parent = el.parentElement;
      if (parent && parent !== doc.svg && !isLayer(parent)) doc.context = parent; else doc.context = null;
      const layer = layerOf(el, doc.svg);
      if (layer) doc.layer = layer;
      canvas.select(event.shiftKey || event.ctrlKey ? (sel().includes(el) ? sel().filter((x) => x !== el) : [...sel(), el]) : [el]);
      renderContextBar();
      return;
    }
    // symbols
    const sym = target.closest('[data-symbol]');
    if (sym) { insertSymbol(sym.dataset.symbol); return; }
    const docSym = target.closest('[data-doc-symbol]');
    if (docSym) { insertDocSymbol(docSym.dataset.docSymbol); return; }
    const symGroup = target.closest('[data-symbol-group]');
    if (symGroup) { const id = symGroup.dataset.symbolGroup; if (state.symbolClosed.has(id)) state.symbolClosed.delete(id); else state.symbolClosed.add(id); renderLeftPanel(); return; }
    // explorer
    const place = target.closest('[data-explorer-root]');
    if (place) { setExplorerRoot(place.dataset.explorerRoot); return; }
    const ex = target.closest('[data-explorer]');
    if (ex) { explorerAction(ex.dataset.explorer); return; }
    const dir = target.closest('[data-tree-dir]');
    if (dir) { const path = dir.dataset.treeDir; if (state.explorer.expanded.has(path)) state.explorer.expanded.delete(path); else state.explorer.expanded.add(path); renderLeftPanel(); return; }
    const file = target.closest('[data-tree-file]');
    if (file) { openFile({ path: file.dataset.treeFile }); return; }
    // history
    const hist = target.closest('[data-history]');
    if (hist) { const doc = activeDoc(); const step = doc.history.goTo(Number(hist.dataset.history)); restore(doc, step); return; }
    // XML
    const xmlRemove = target.closest('[data-xml-remove]');
    if (xmlRemove) { const el = sel().length === 1 ? sel()[0] : activeDoc().svg; el.removeAttribute(xmlRemove.dataset.xmlRemove); commit('xml'); return; }
    // problems
    const problem = target.closest('[data-problem]');
    if (problem) {
      const p = state.problems[Number(problem.dataset.problem)];
      if (p?.el?.isConnected && isGraphic(p.el)) { canvas.select([p.el]); canvas.fitSelection(); } else if (p?.line) { openPanelTab('bottom', 'source'); requestAnimationFrame(() => source.goToLine(p.line)); }
      return;
    }
    if (target.closest('[data-log="clear"]')) { state.log = []; renderBottomPanel(); return; }
    const src = target.closest('[data-source]');
    if (src) {
      const action = src.dataset.source;
      if (action === 'apply') applySource();
      else if (action === 'reload') { activeDoc().sourceError = null; syncSource(true); scheduleProblems(0); }
      else if (action === 'format') {
        const flat = source.text().replace(/>\s+</g, '><');
        // The Rust core indents it.
        try { source.setText(prettyXml(flat)); applySource(); } catch (error) { notify('error', error.message ?? String(error)); }
      }
      return;
    }
    if (target.closest('[data-transform-reset]')) { Object.assign(state.transform, { moveX: 0, moveY: 0, scaleX: 100, scaleY: 100, rotate: 0, skewX: 0, skewY: 0 }); renderRightPanel(); return; }
    if (onPanelClick(target)) return;
    const command = target.closest('[data-command]');
    if (command) { run(command.dataset.command, command); return; }
    const win = target.closest('[data-window]');
    if (win) { if (win.dataset.window === 'close') requestExit(); else native.windowCommand(win.dataset.window); }
  });
  root.addEventListener('submit', (event) => {
    if (event.target.matches('[data-xml-add]')) {
      event.preventDefault();
      const data = new FormData(event.target);
      const name = String(data.get('name') ?? '').trim();
      if (!name) return;
      const el = sel().length === 1 ? sel()[0] : activeDoc().svg;
      try { el.setAttribute(name, String(data.get('value') ?? '')); } catch (error) { notify('error', error.message); return; }
      commit('xml');
    }
  });
  root.addEventListener('pointerover', (event) => {
    const menu = event.target.closest?.('[data-menu]');
    if (menu && menuOpen() && menuKey() && menuKey() !== menu.dataset.menu) openMenubarMenu(menu.dataset.menu);
  });
  root.addEventListener('auxclick', (event) => {
    const tab = event.target.closest('[data-tab]');
    if (tab && event.button === 1) closeDocument(state.docs.find((doc) => doc.id === Number(tab.dataset.tab)));
  });
  root.addEventListener('contextmenu', (event) => {
    const tab = event.target.closest('[data-tab]');
    if (tab) { event.preventDefault(); tabMenu(state.docs.find((doc) => doc.id === Number(tab.dataset.tab)), { left: event.clientX, top: event.clientY }); return; }
    const objRow = event.target.closest('[data-obj]');
    if (objRow) {
      event.preventDefault();
      const el = objFromKey(objRow.dataset.obj);
      if (el && !isLayer(el) && !sel().includes(el)) canvas.select([el]);
      showMenu(menuItems(['rename', 'duplicate', 'delete', 'sep', 'group', 'ungroup', 'sep', 'raiseTop', 'raise', 'lower', 'lowerBottom', 'sep', 'lock', 'hide', 'fitSelection']), { left: event.clientX, top: event.clientY });
      return;
    }
    const pal = event.target.closest('[data-pal], [data-swatch]');
    if (pal) { event.preventDefault(); paletteColor(pal.dataset.pal ?? pal.dataset.swatch, true); return; }
    if (!event.target.closest('input, textarea, .cm-editor')) event.preventDefault();
  });
  root.addEventListener('dblclick', (event) => {
    const sideSplit = event.target.closest('[data-side-split]');
    if (sideSplit) { updateSettings({ toolboxHeight: 0 }, { quiet: true }); applySectionSizes(); return; }
    if (event.target.closest('[data-window-drag]')) { /* maximize / restore: on the press (below) or by Windows */ } else if (event.target.closest('.tab-strip') && !event.target.closest('[data-tab]')) run('new');
    const layerName = event.target.closest('[data-layer-name]');
    if (layerName) { const layer = byId(activeDoc().svg, layerName.dataset.layerName); if (layer) renameLayer(layer); return; }
    const obj = event.target.closest('[data-obj]');
    if (obj && !event.target.closest('button')) { const el = objFromKey(obj.dataset.obj); if (el && !isLayer(el)) { if (el.localName === 'g') enterGroup(el); else renameObject(el); } }
  });
  // Symbols can be dragged onto the canvas.
  root.addEventListener('dragstart', (event) => {
    const sym = event.target.closest?.('[data-symbol]');
    if (sym) event.dataTransfer.setData('text/x-msv-symbol', sym.dataset.symbol);
  });
  canvasHost.addEventListener('dragover', (event) => { if ([...event.dataTransfer.types].includes('text/x-msv-symbol')) event.preventDefault(); });
  canvasHost.addEventListener('drop', (event) => {
    const id = event.dataTransfer.getData('text/x-msv-symbol');
    if (!id || !onDoc()) return;
    event.preventDefault();
    event.stopPropagation();
    insertSymbol(id, canvas.eventDoc(event));
  });
  root.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    // (Not on Windows, where the caption is native.) The second press of a double click maximizes or restores;
    // once a window move has started the page would not see a dblclick.
    if (event.target.closest('[data-window-drag]') && desktop) { if (event.detail >= 2) native.windowCommand('maximize'); else native.windowDrag(); return; }
    if (event.target.closest('[data-resize-grip]')) { event.preventDefault(); native.windowDrag('SouthEast'); return; }
    const sideSplit = event.target.closest('[data-side-split]');
    if (sideSplit) { dragSideSplit(event, sideSplit); return; }
    const split = event.target.closest('.splitter[data-split]');
    if (split) startSplit(event, split.dataset.split);
  });
  root.addEventListener('change', (event) => {
    if (event.target.matches?.('[data-pal-picker]')) { pickCustomColor(event.target.value); return; }
    const el = event.target;
    if (el.matches('[data-start-toggle]')) updateSettings({ showStartPage: el.checked });
    else if (el.matches('[data-start-random]')) updateSettings({ animationRandom: el.checked });
    else if (el.matches('[data-start-interval]')) updateSettings({ animationInterval: Number(el.value) });
    else if (el.id === 'zoom-value' || el.matches('[data-status-zoom]')) { const n = parseFloat(el.value); if (n > 0 && onDoc()) canvas.setZoom(n / 100); }
    else onPanelChange(el, true);
  });
  root.addEventListener('input', (event) => {
    const el = event.target;
    if (el.matches('[data-start-speed]')) { state.settings.animationSpeed = Number(el.value); (el.closest('.range-stepper') ?? el).nextElementSibling.textContent = `${el.value}%`; storeSettings(store, state.settings); }
    else if (el.matches('[data-start-opacity]')) { state.settings.startCardOpacity = Number(el.value); (el.closest('.range-stepper') ?? el).nextElementSibling.textContent = `${el.value}%`; root.querySelector('.start-inner')?.style.setProperty('--start-card-alpha', `${el.value}%`); storeSettings(store, state.settings); }
    else if (el.type === 'color' && (el.dataset.paintColor || el.dataset.stop)) onPanelChange(el, false);
    else if ('symbolFilter' in el.dataset) onPanelChange(el, true);
  });
  root.addEventListener('keydown', (event) => {
    const el = event.target;
    if ((el.id === 'zoom-value' || el.matches?.('[data-status-zoom]')) && event.key === 'Enter') el.blur();
    // Steppers: Enter applies, arrows step.
    if (el.classList?.contains('stepper-value') && el.closest('[data-stepper]')) {
      if (event.key === 'Enter') { event.preventDefault(); onPanelChange(el, true); }
      else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); const b = el.parentElement.querySelector(`[data-step="${event.key === 'ArrowUp' ? 1 : -1}"]`); if (b) stepFromButton(b); }
      event.stopPropagation();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;
    if (event.key === ' ' && !event.target.closest?.('input, textarea, select, .cm-editor') && onDoc()) { if (!canvas.space) { canvas.space = true; canvas.updateCursor(); } event.preventDefault(); return; }
    if (event.key === 'Alt' || event.key === 'F10') return;
    if (event.key === 'Escape' && state.focusMode && !dialogOpen() && !menuOpen()) { toggleFocusMode(); return; }
    if (event.target.closest?.('.cm-editor')) { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); applySource(); } return; }
    if (event.target.closest?.('input, textarea, select') && !event.ctrlKey && !event.metaKey && !/^F\d+$/.test(event.key)) return;
    if (event.target.closest?.('input, textarea') && (event.ctrlKey || event.metaKey) && /^[zyxcva]$/i.test(event.key)) return;
    handleShortcut(event);
  });
  document.addEventListener('keyup', (event) => { if (event.key === ' ' && canvas?.space) { canvas.space = false; canvas.updateCursor(); } });
  // Alt alone opens the File menu (like a native menu bar).
  let altAlone = false;
  document.addEventListener('keydown', (event) => { altAlone = event.key === 'Alt' && !event.repeat; if (event.key !== 'Alt') altAlone = false; }, true);
  document.addEventListener('keyup', (event) => {
    if (event.key === 'Alt' && altAlone && !dialogOpen()) { event.preventDefault(); if (menuOpen()) closeMenu(); else openMenubarMenu('file'); }
    altAlone = false;
  });
  // A click outside the text editor box finishes the text.
  document.addEventListener('pointerdown', (event) => { if (textEditor && !textEditor.box.contains(event.target)) finishTextEdit(true); }, true);
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (state.settings.theme === 'system') updateSettings({ theme: 'system' }, { quiet: true }); });
  window.addEventListener('resize', () => updateTabNav());
  window.addEventListener('focus', () => checkOutsideChanges());
  setInterval(() => autoSave(), 5000);
  window.addEventListener('beforeunload', () => saveSessionNow());
}

function startSplit(event, which) {
  event.preventDefault();
  const startX = event.clientX;
  const startY = event.clientY;
  const s = state.settings;
  const start = { left: s.outlineWidth, right: s.rightWidth, bottom: s.bottomHeight, source: s.splitWidth }[which];
  document.body.classList.add(which === 'bottom' ? 'splitting-v' : 'splitting');
  const move = (e) => {
    if (which === 'left') { s.outlineWidth = Math.max(180, Math.min(560, start + e.clientX - startX)); root.style.setProperty('--outline-width', `${s.outlineWidth}px`); }
    else if (which === 'right') { s.rightWidth = Math.max(240, Math.min(560, start - (e.clientX - startX))); root.style.setProperty('--right-width', `${s.rightWidth}px`); }
    else if (which === 'source') {
      const area = root.querySelector('#editor-area')?.clientWidth ?? 1600;
      s.splitWidth = Math.round(Math.max(240, Math.min(Math.max(240, area - 320), start - (e.clientX - startX))));
      root.style.setProperty('--split-width', `${s.splitWidth}px`);
    } else if (which === 'bottom') { s.bottomHeight = Math.max(90, Math.min(700, start - (e.clientY - startY))); root.style.setProperty('--bottom-height', `${s.bottomHeight}px`); }
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    document.body.classList.remove('splitting', 'splitting-v');
    storeSettings(store, state.settings);
    canvas?.layout();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

// ───────────────────────── outside changes, auto save

let checking = false;
async function checkOutsideChanges() {
  if (!desktop || checking) return;
  checking = true;
  try {
    for (const doc of state.docs.filter((d) => d.path && !d.web && d.mtime)) {
      const stat = await native.fileStat(doc.path).catch(() => null);
      if (!stat) {
        if (!doc.missingNoticed) { doc.missingNoticed = true; notify('error', t('notice.missing', { name: doc.name })); }
        continue;
      }
      doc.missingNoticed = false;
      if (stat.mtime <= doc.mtime + 1000) continue;
      if (!isDirty(doc)) { await reloadDocument(doc, false); continue; }
      doc.mtime = stat.mtime;
      const answer = await confirmDialog({ title: t('confirm.changedTitle'), message: t('confirm.changed', { name: doc.name }), detail: t('confirm.changedDetail'), yes: t('action.reload'), no: t('action.keepMine'), icon: 'warning' });
      if (answer === 'yes') await reloadDocument(doc, false);
    }
  } finally {
    checking = false;
  }
}

let lastAutoSave = Date.now();
async function autoSave() {
  if (!state.settings.autoSave || !desktop || dialogOpen()) return;
  if (Date.now() - lastAutoSave < state.settings.autoSaveSeconds * 1000) return;
  lastAutoSave = Date.now();
  for (const doc of state.docs) {
    if (!isDirty(doc) || !doc.path || doc.web) continue;
    try {
      const stat = await writeDoc(doc, doc.path, await savedText(doc));
      doc.mtime = stat?.mtime ?? Date.now();
      doc.savedSerial = doc.history.serial;
      refreshTabState(doc);
      log('success', t('notice.autoSaved', { name: doc.name }));
    } catch (error) {
      notify('error', `${doc.name}: ${error?.message ?? error}`);
    }
  }
  renderStatus();
}

// ───────────────────────── the API the other modules use

const appApi = {
  state,
  desktop,
  version: () => VERSION,
  settings: () => state.settings,
  updateSettings,
  notify,
  run,
  commands,
  commandTip,
  activeDoc,
  docShown,
  isDirty,
  objKey,
  tagIcon,
  selectionBox: () => (onDoc() && hasSel() ? canvas.selectionBounds() : null),
  drawableCount: () => (onDoc() ? canvas.drawables().length : 0),
  documentColors,
  palette: () => PALETTE,
  historyLabel,
  historyIcon,
  lineHeightOf,
  sourceHost: () => sourceHost,
  parkSource: (el) => parking.appendChild(el),
  sourceShown: () => { requestAnimationFrame(() => { source.view.requestMeasure(); if (sourceDirty || !source.hasFocus()) syncSource(true); }); },
  appInfo: () => native.appInfo(),
  showStartPage,
  newDocument,
  openSample,
  newFromTemplate,
  openFile,
  loadDir,
  root,
  // for the tests
  canvas: () => canvas,
  commit,
  selection: sel,
  select: (els) => canvas.select(els),
  setTool,
  exportAs,
  importFile,
  core,
  withProgress,
  insertSymbol,
  applySource,
  undo,
  redo,
};
globalThis.__mysvgeditor = appApi; // tests reach the app through this

// ───────────────────────── start

/**
 * The installed fonts for the font lists. The desktop app reads them in Rust (no permission prompt);
 * a browser lists them only when the page was allowed to before — it never asks, since the question
 * ("… wants to use the fonts on this device") would come at every start.
 */
async function loadFonts() {
  try {
    let families = [];
    if (desktop) families = await native.invokeCommand('system_fonts');
    else if (globalThis.queryLocalFonts && (await globalThis.navigator?.permissions?.query({ name: 'local-fonts' }).catch(() => null))?.state === 'granted') {
      families = (await globalThis.queryLocalFonts()).map((f) => f.family);
    }
    if (families.length) state.fonts = [...new Set(families)].sort((a, b) => a.localeCompare(b)).slice(0, 800);
  } catch { /* the fallback list */ }
}

async function boot() {
  applyTheme(resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme));
  renderShell();
  wireEvents();
  if (desktop) {
    state.maximized = await native.isMaximized();
    native.onWindowResized(async () => {
      const maximized = await native.isMaximized();
      if (maximized !== state.maximized) { state.maximized = maximized; renderMenubar(); }
    });
    native.onCloseRequested(() => requestExit().then(() => false));
    if (state.settings.alwaysOnTop) native.setAlwaysOnTop(true).catch(() => {});
    loadPlaces();
    const allowed = new Set(['updateSettings', 'notify']);
    tauriApi('event').then(({ listen }) => listen('app-call', (event) => {
      const { method, args } = event.payload ?? {};
      if (allowed.has(method)) appApi[method](...(args ?? []));
    }));
  } else {
    const guard = () => false;
    guard.hasUnsaved = () => state.docs.some(isDirty);
    native.onCloseRequested(guard);
  }
  native.onFileDrop(async (files, at) => {
    // Files dropped on an open drawing are imported where they land (Shift: opened); on the start page they open.
    const doc = docShown();
    for (const file of files) {
      if (doc && !state.showStart && at) {
        const r = canvas.viewport.getBoundingClientRect();
        const inside = at.x >= r.left && at.x <= r.right && at.y >= r.top && at.y <= r.bottom;
        if (inside) { await importFile(file, canvas.fromView({ x: at.x - r.left, y: at.y - r.top })); continue; }
      }
      await openFile(file);
    }
  }, (on) => root.querySelector('.drop-overlay')?.classList.toggle('visible', on));
  const restored = await restoreSession().catch(() => false);
  const startup = await native.startupFiles().catch(() => []);
  for (const path of startup) await openFile({ path });
  if (desktop) {
    const { listen } = await tauriApi('event');
    listen('open-files', async (event) => { for (const path of event.payload ?? []) await openFile({ path }); });
  }
  state.showStart = startup.length ? false : (state.settings.showStartPage || !state.docs.length);
  if (!state.showStart && !activeDoc() && state.docs.length) state.activeId = state.docs[0].id;
  if (!state.showStart && activeDoc()) canvas.setDoc(activeDoc());
  renderAll();
  requestAnimationFrame(() => native.showWindow());
  // Start-up is over (the tests wait for this before they open documents).
  globalThis.__mysvgeditorBooted = true;
  // The menu window is made ahead of time (hidden), so the first menu opens at once.
  if (native.menuWindows) setTimeout(() => native.windowOrigin().then((o) => native.prepareMenuWindow(o.label)).catch(() => {}), 1200);
  if (restored) notify('info', t('notice.restored', { n: state.docs.length }));
  log('info', `MySVGEditor v${VERSION} — ${desktop ? t('status.desktop') : t('status.web')}`);
  loadFonts();
}

boot().catch((error) => {
  console.error(error);
  native.showWindow();
  root.innerHTML = `<pre class="boot-error">${escapeHtml(String(error?.stack ?? error))}</pre>`;
});
