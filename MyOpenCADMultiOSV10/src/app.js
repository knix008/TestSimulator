// The main window: a title bar with the menus (File, Edit, View, the workbench's menus, Tools, Macro, Window,
// Help), the toolbars (standard ones, the workbench picker, the workbench's own), the combo view on the left
// (Model tree · Tasks), the documents in the middle (3D view; spreadsheets and pages as their own tabs), the
// property view on the right (Data · View), the report view and console below and the status bar.
// Commands come from the workbenches (src/wb); they get `api`, the app's surface for commands and scripts.
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import APP_ICON from '../assets/icon-256.png';
import './styles-cad.css';
import './styles-sheet.css';
import { SheetView } from './ui/sheet-view.js';
import { PageView } from './ui/page-view.js';
import { ScheduleView } from './ui/schedule-view.js';
import { CadDocument, FILE_FORMAT, sanitizeName } from './core/document.js';
import { typeOf, propDef, LINK_KINDS } from './core/types.js';
import { UNIT_SYSTEMS } from './core/units.js';
import { normalizePlacement } from './core/placement.js';
import { COMMANDS, command, commandLabel, commandTipText, workbench, workbenchList } from './wb/registry.js';
import { STD_MENUS, STD_TOOLBARS, STD_RIGHT } from './wb/std.js';
import './wb/index.js';
import './io/index.js';
import { FORMATS, importerFor, exporterFor, importFormats, exportFormats, formatLabel, extensionOf, stemOf } from './io/formats.js';
import { loadKernel, kernelReady, rep, vertexPoints } from './cad/kernel.js';
import { Viewport } from './view/viewport.js';
import { Scene, pickToSelection, selectionToHit } from './view/scene.js';
import { SketchEditor } from './view/sketcher.js';
import { addRelation, byId, analyse, createSketchGeometry, addRectangle, addCircle, addLine, removeEntities } from './cad/sketch.js';
import { checkSketch } from './cad/sketch-repair.js';
import { copyElements, pasteElements, parseElements } from './cad/sketch-gaps.js';
import { treeHtml } from './ui/tree.js';
import { propertiesHtml, readPropInput } from './ui/props.js';
import { formHtml, readField, objectForm } from './ui/task.js';
import { addRecent, loadRecent, loadRecentDirs, removeRecent, storeRecent, storeRecentDirs } from './domain/recent.js';
import { loadSettings, normalizeSettings, storeSettings as storeSettingsNow, PANEL_MIN, PANEL_MAX, SESSION_KEY, STORAGE_KEY, RECENT_KEY, RECENT_DIRS_KEY, ANIMATIONS, BOTTOM_MAX_SHARE } from './domain/settings.js';
import { switchFlag } from './flags.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { constraintName, elementName, sketchToolName } from './i18n/sketch-words.js';
import { errorText } from './i18n/error-words.js';
import { groupIcon, icon } from './icons.js';
import * as native from './platform/native.js';
import { PopupHost } from './platform/popups.js';
import { applyFont, applyTheme, CUSTOM, DARK_THEMES, LIGHT_THEMES, resolveTheme, SYSTEM, themeName } from './themes.js';
import { escapeHtml, frameThrottle, keyLabel, pointerDrag } from './ui/dom.js';
import { AnimatedBackground } from './ui/background.js';
import { startPageHtml } from './ui/startpage.js';
import { fillRows } from './ui/fill-rows.js';
import { extraItem, MENU_EXTRAS } from './ui/menu-extras.js';
import { buildMenu, contextMenuFor } from './ui/context-menus.js';
import { startBoard } from './ui/startboard.js';
import { STEPS as TUTORIAL_STEPS, Tutorial } from './ui/tutorial.js';
import { DOC_KINDS, docLabel, docWindowTitle } from './domain/helpdocs.js';
/** Settings are kept, except in safe mode. */
const storeSettings = (storage, settings) => (SAFE_MODE ? true : storeSettingsNow(storage, settings));
import { docPrintParams } from './ui/docprint.js';
import { SAMPLES, buildSample } from './samples/index.js';
import { addToBody, activeBody, createBody } from './wb/partdesign.js';
import { createAppPython } from './py/app-python.js';
import { createAddonManager } from './addons/manager.js';
import { makePlotApi } from './wb/plot.js';
import { pyCreate, pySetProp, pyFinal, pyCommand, pyMacro } from './py/record.js';
import { pySketchEdit, jsSketchEdit } from './py/record-sketch.js';
import { ScadEditor, showCheatSheet as showScadCheatSheet, startScadFileSupport, linkScadFile } from './ui/scad-editor.js';
import { pickPoints as pickDraftPoints } from './view/draft-tool.js';
import { ViewWindows } from './ui/view-windows.js';

const root = document.querySelector('#app');
const desktop = native.isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const popups = new PopupHost();
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0';
const L = () => getLanguage();
/** Times (report, status clock) in the program's language, not the system's. */
const timeLocale = () => (L() === 'ko' ? 'ko-KR' : 'en-GB');
const tr = (ko, en) => (L() === 'ko' ? ko : en);
const baseName = (path) => String(path ?? '').split(/[\\/]/).pop();
const directoryOf = (path) => { const p = String(path ?? ''); const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')); return i > 0 ? p.slice(0, i) : ''; };

let tabCounter = 0;

/** Safe mode (Help › Restart in safe mode): default settings that are not stored, no add-ons. */
const SAFE_MODE = new URLSearchParams(globalThis.location?.search ?? '').has('safe');

/** Window › New 3D view …: made on first use (src/ui/view-windows.js). */
let viewWindowsInstance = null;
const state = {
  settings: SAFE_MODE ? normalizeSettings({}, globalThis.navigator?.language?.toLowerCase().startsWith('ko') === false ? 'en' : 'ko') : loadSettings(globalThis.localStorage),
  docs: [],             // { id, doc, path, name, dirty, handle, camera, centerTab }
  active: null,
  showStart: true,
  workbench: null,
  selection: [],        // [{ obj, sub, point }]
  hover: null,
  leftTab: 'model',
  rightTab: 'data',
  bottomTab: 'report',
  expanded: new Set(),
  collapsedGroups: new Set(),
  treeFilter: '',
  task: null,           // { kind: 'form' | 'object', form, values, resolve, name, mark }
  editing: null,        // { mode: 'sketch', name, editor, mark }
  report: [],
  consoleHistory: [],
  consoleAt: -1,
  recent: [],
  recentDirs: [],
  openMenu: null,
  maximized: false,
  minWidth: 0,
  info: null,
  instance: null,
  backgroundUrl: null,
  flyoutPick: {},       // flyout key → last used command
  clipboard: null,
  macro: null,          // { lines } while recording
  section: null,
  busy: 0,
};

const activeTab = () => state.docs.find((d) => d.id === state.active) ?? null;
const currentDoc = () => (state.showStart ? null : activeTab()?.doc ?? null);
const docName = (tab) => (tab.path ? baseName(tab.path) : tab.name ?? tab.doc.label);
const settingsOf = () => state.settings;

// ───────────────────────── notices and errors

let noticeTimer = 0;
function notify(kind, text) {
  const host = root.querySelector('#notice');
  if (!host) return;
  host.className = `notice ${kind} visible`;
  host.innerHTML = `${icon(kind === 'error' ? 'warning' : kind === 'success' ? 'check' : kind === 'warning' ? 'warning' : 'info')}<span>${escapeHtml(text)}</span>`;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => host.classList.remove('visible'), kind === 'error' ? 6000 : 3200);
  if (kind === 'error' || kind === 'warning') report(text, kind);
}

function report(text, kind = 'log', extra = null) {
  state.report.push({ kind, text: String(text), time: new Date(), ...extra });
  if (state.report.length > 2000) state.report.splice(0, state.report.length - 2000);
  renderReport();
}

function formatError(error) {
  const message = native.errorText(error);
  return { message: t(message, null, message), detail: error?.stack ?? '' };
}

function showError(titleKey, error, context = '') {
  const { message, detail } = formatError(error);
  console.error(error);
  report(`${t(titleKey, null, titleKey)}: ${message}`, 'error');
  popups.open('error', { title: t(titleKey, null, titleKey), message, detail, context }).catch(() => {});
}

// ───────────────────────── kernel

let kernelPromise = null;
async function ensureKernel() {
  if (kernelReady()) return rep();
  kernelPromise ??= (async () => {
    setBusy(1, tr('형상 커널을 불러오는 중…', 'Loading the geometry kernel…'));
    try { await loadKernel(); } finally { setBusy(-1); }
  })();
  await kernelPromise;
  return rep();
}

function setBusy(delta, text = '') {
  state.busy = Math.max(0, state.busy + delta);
  root.classList.toggle('busy', state.busy > 0);
  const el = root.querySelector('#status-busy');
  if (el) { el.hidden = state.busy === 0; if (text) el.querySelector('span').textContent = text; }
}

// ───────────────────────── documents

function untitledName() {
  const base = tr('제목없음', 'Unnamed');
  const used = new Set(state.docs.map((d) => d.doc.label));
  if (!used.has(base)) return base;
  for (let i = 1; ; i++) if (!used.has(`${base}${i}`)) return `${base}${i}`;
}

function attachDoc(doc, { path = null, name = null, handle = null } = {}) {
  doc.kernel = rep;
  doc.language = L();
  const tab = { id: `doc${++tabCounter}`, doc, path, name: name ?? (path ? baseName(path) : doc.label), dirty: false, handle, camera: null };
  doc.on((type) => {
    if (['add', 'remove', 'changed', 'touch', 'label', 'view'].includes(type)) markDirty(tab);
    if (type === 'changed' || type === 'remove' || type === 'add') scheduleRecompute();
  });
  state.docs.push(tab);
  activate(tab.id);
  return tab;
}

function newDocument() {
  const doc = new CadDocument({ name: untitledName() });
  doc.meta.unitSystem = state.settings.unitSystem ?? 'mm';
  const tab = attachDoc(doc);
  state.showStart = false;
  if (!state.workbench) setWorkbench(state.settings.defaultWorkbench ?? 'partdesign', { quiet: true });
  renderAll();
  ensureKernel().catch((error) => showError('error.kernel', error));
  return tab;
}

function activate(id) {
  const prev = activeTab();
  if (prev && viewport) prev.camera = viewport.cameraState();
  if (state.editing) leaveSketch(true);
  cancelTask();
  state.active = id;
  state.selection = [];
  state.showStart = false;
  const tab = activeTab();
  if (tab) {
    mountViewport();
    syncScene({ fit: !tab.camera });
    if (tab.camera) viewport.setCameraState(tab.camera);
  }
  persistSession();
  renderAll();
}

function markDirty(tab) {
  if (!tab.dirty) { tab.dirty = true; renderTitleProject(); renderTabs(); }
}

let recomputeTimer = 0;
function scheduleRecompute(delay = 30) {
  clearTimeout(recomputeTimer);
  recomputeTimer = setTimeout(() => { recompute().catch((error) => showError('error.recompute', error)); }, delay);
}

let recomputing = null;
/** A link to another open document (src/wb/std-more.js): that document's result of `name`, or null. */
function externalResult(docLabel, name) {
  const tab = state.docs.find((t) => t.doc.label === docLabel || docName(t) === docLabel || t.doc.name === docLabel);
  return tab?.doc.results.get(name) ?? null;
}
async function recompute({ force = false, explicit = false } = {}) {
  const tab = activeTab();
  if (!tab) return null;
  if (recomputing) { await recomputing.catch(() => {}); }
  await ensureKernel();
  const doc = tab.doc;
  // Skip recompute (Edit menu): only Recompute (Ctrl+R) and Force recompute build; the rest waits, marked out of date.
  if (doc.meta.skipRecompute && !force && !explicit && doc.results.size) { syncScene(); renderPanels(); return null; }
  if (!force && !doc.needsRecompute() && doc.results.size === doc.order.length) { syncScene(); renderPanels(); return null; }
  setBusy(1, tr('다시 계산하는 중…', 'Recomputing…'));
  const started = performance.now();
  recomputing = doc.recompute({ force, kernel: rep, extra: { external: externalResult } });
  let result = null;
  try {
    result = await recomputing;
  } finally {
    recomputing = null;
    setBusy(-1);
  }
  for (const e of result.errors) {
    const obj = doc.get(e.name);
    report(`${obj?.label ?? e.name}: ${errorText(e.message, L())}`, 'error');
  }
  if (result.built) report(tr(`다시 계산: ${result.built}개 객체, ${Math.round(performance.now() - started)} ms`, `Recomputed ${result.built} objects in ${Math.round(performance.now() - started)} ms`), 'log');
  const first = !tab.shown;
  tab.shown = true;
  syncScene({ fit: first && doc.list().length > 0 });
  renderPanels();
  return result;
}

// ───────────────────────── the 3D view

let viewport = null;
let scene = null;
/** The CSG script editor panel (made the first time a script is edited). */
let scadEditor = null;
function editScadCode(name) {
  const host = root.querySelector('#view-host');
  if (!host) return null;
  scadEditor ??= new ScadEditor(api, host);
  return scadEditor.open(name);
}

function mountViewport() {
  const host = root.querySelector('#viewport-host');
  if (!host || viewport) return;
  viewport = new Viewport(host, {
    onPick: (hit, e) => onViewportPick(hit, e),
    onHover: (hit) => { state.hover = hit; renderPreselection(hit); },
    onContext: (hit, e) => viewportContextMenu(hit, e),
    onDoubleClick: (hit) => onViewportDoubleClick(hit),
    onCamera: () => { if (state.editing?.editor) { clearTimeout(mountViewport.grid); mountViewport.grid = setTimeout(() => state.editing?.editor?.render(), 60); } },
    tool: () => state.editing?.editor ?? api.viewTool ?? null,
    // Part › Selection filter: clicks pick only vertices, edges or faces (null: anything).
    pickKinds: () => (state.selFilter && !state.editing ? [state.selFilter] : null),
    invertZoom: () => state.settings.invertZoom,
    orbitMode: () => state.settings.orbitMode,
    orbitSpeed: () => state.settings.orbitSpeed,
    onScaleBarMoved: (pos) => updateSettings({ scaleBarPos: pos ? { right: Math.round(pos.right), bottom: Math.round(pos.bottom) } : null }, { quiet: true }),
  });
  scene = new Scene(viewport);
  scene.quality = state.settings.meshQuality ?? 'normal';
  viewport.setStyle(state.settings.displayStyle ?? 'shadedEdges');
  viewport.setProjection?.(!state.settings.perspectiveView);
  applyGuides(true);
}

/** Rulers, the 5 × 5 grid, the scale bar (and where it was dragged) and the axis cross, in the document's unit. */
let guidesKey = '';
function applyGuides(force = false) {
  if (!viewport) return;
  const s = state.settings;
  const guides = { rulers: s.showRulers !== false, grid: s.showGrid !== false, scaleBar: s.showScaleBar !== false, scaleBarPos: s.scaleBarPos ?? null, unit: unitName(), factor: unitFactor() };
  const key = JSON.stringify([guides, s.showAxes !== false]);
  if (!force && key === guidesKey) return;
  guidesKey = key;
  viewport.setGuides(guides);
  viewport.setAxesVisible?.(s.showAxes !== false);
}

function syncScene({ fit = false } = {}) {
  if (!viewport || !scene) return;
  const doc = currentDoc();
  const hidden = new Set(state.editing ? [state.editing.name] : []);
  scene.sync(doc, { hidden, fit });
  viewport.setSelection(state.selection.filter((s) => doc?.get(s.obj)).map(selectionToHit));
  refreshSelectionBoxes();
  if (state.editing?.editor) state.editing.editor.render();
  scadEditor?.sync();
  if (viewWindowsInstance?.list.length) viewWindowsInstance.syncAll();
}

/**
 * Points picked with the mouse in the 3D view for a command (the Image workbench's two-point scale):
 * resolves to [{ obj, sub, point }] or null (Esc). objects: only clicks on these count.
 */
function pickPoints(count = 1, { objects = null, message = null, next = null } = {}) {
  cancelPointPick();
  if (message) notify('info', message);
  return new Promise((resolve) => { state.pointPick = { count, objects, next, points: [], resolve }; });
}
function cancelPointPick() { const p = state.pointPick; state.pointPick = null; p?.resolve(null); return Boolean(p); }
function pointPicked(item) {
  const p = state.pointPick;
  if (!item?.point || (p.objects && !p.objects.includes(item.obj))) return;
  p.points.push({ obj: item.obj, sub: item.sub, point: [...item.point] });
  if (p.points.length >= p.count) { state.pointPick = null; p.resolve(p.points); } else if (p.next) notify('info', p.next);
}

function onViewportPick(hit, e) {
  if (state.editing) return;
  const item = pickToSelection(hit);
  if (state.pointPick) { pointPicked(item); return; }
  const add = e?.ctrlKey || e?.metaKey || e?.shiftKey;
  if (!item) { if (!add) select([]); return; }
  if (state.task?.pickInto) { taskPick(item); return; }
  if (add) {
    const i = state.selection.findIndex((s) => s.obj === item.obj && s.sub === item.sub);
    select(i >= 0 ? state.selection.filter((_, k) => k !== i) : [...state.selection, item], { reveal: true });
  } else select([item], { reveal: true });
}

function onViewportDoubleClick(hit) {
  const item = pickToSelection(hit);
  if (!item || state.editing) return;
  const obj = currentDoc()?.get(item.obj);
  if (obj) openByEditMode(obj.name);
}

/** A double click opens an object the way Edit › Double-click edit mode says: its editor, placement, a cut or its colour. */
function openByEditMode(name) {
  const mode = state.settings.userEditMode ?? 'default';
  if (mode === 'default') return openObject(name);
  select([{ obj: name, sub: '' }]);
  if (mode === 'transform') return editPlacement();
  if (mode === 'color') return pickColor();
  if (mode === 'cutting') {
    const b = currentDoc()?.shapeInfo(name)?.BoundBox;
    const n = viewport ? viewport.dir.clone().negate().toArray() : [0, 0, -1];
    const c = b ? [(b.XMin + b.XMax) / 2, (b.YMin + b.YMax) / 2, (b.ZMin + b.ZMax) / 2] : [0, 0, 0];
    return setSection({ normal: n, offset: -(n[0] * c[0] + n[1] * c[1] + n[2] * c[2]) });
  }
  return openObject(name);
}

/** Double click in the tree or the view: a sketch opens for editing, a sheet or page in its tab, else its task panel. */
function openObject(name) {
  const doc = currentDoc();
  const obj = doc?.get(name);
  if (!obj) return;
  const def = typeOf(obj.type);
  if (obj.type === 'sketch') return editSketch(name);
  if (def?.onOpen) return def.onOpen(obj, api);
  if (def?.kind === 'sheet') return api.openSheet(name);
  if (def?.kind === 'page') return api.openPage(name);
  return openTask(name);
}

function renderPreselection(hit) {
  const el = root.querySelector('#status-presel');
  if (!el) return;
  const item = pickToSelection(hit);
  const obj = item ? currentDoc()?.get(item.obj) : null;
  el.textContent = obj ? `${obj.label}${item.sub ? `.${item.sub}` : ''}${item.point ? `  (${item.point.map((v) => v.toFixed(2)).join(', ')})` : ''}` : '';
}

// ───────────────────────── selection

/** Selection history (Edit › Selection back / forward): earlier selections, newest last. */
const selHistory = { back: [], forward: [], muted: false };
const sameSelection = (a, b) => a.length === b.length && a.every((x, i) => x.obj === b[i].obj && (x.sub ?? '') === (b[i].sub ?? ''));

function select(list, { reveal = false, history = true } = {}) {
  const doc = currentDoc();
  const before = state.selection;
  state.selection = (list ?? []).filter((s) => doc?.get(s.obj)).map(({ obj, sub = '' }) => ({ obj, sub }));
  // A tree click goes into the history only when "Record selection" is on (tree view actions).
  const fromTree = state.selectingFromTree && state.settings.treeRecordSelection === false;
  if (history && !selHistory.muted && !fromTree && before.length && !sameSelection(before, state.selection)) {
    selHistory.back.push(before);
    if (selHistory.back.length > 50) selHistory.back.shift();
    selHistory.forward.length = 0;
  }
  if (reveal) for (const s of state.selection) revealInTree(s.obj);
  if (viewport) viewport.setSelection(state.selection.map(selectionToHit));
  for (const w of viewWindowsInstance?.list ?? []) if (w.doc === currentDoc()) w.vp.setSelection(state.selection.filter((s) => w.doc.get(s.obj)).map(selectionToHit));
  refreshSelectionBoxes();
  renderTree();
  if (reveal) scrollTreeToSelection();
  renderProps();
  renderStatus();
  renderToolbarState();
}

const selectedObjects = () => [...new Set(state.selection.map((s) => s.obj))];

/** Back (-1) or forward (+1) in the selection history; false when there is nothing that way. */
function stepSelection(dir) {
  const doc = currentDoc();
  const from = dir < 0 ? selHistory.back : selHistory.forward;
  const to = dir < 0 ? selHistory.forward : selHistory.back;
  while (from.length) {
    const next = from.pop().filter((s) => doc?.get(s.obj));
    if (!next.length) continue;
    to.push(state.selection);
    selHistory.muted = true;
    try { select(next, { reveal: true }); } finally { selHistory.muted = false; }
    return true;
  }
  return false;
}

/** Bounding boxes round the selected objects (View › Selection bounding box). */
function refreshSelectionBoxes() {
  if (!viewport) return;
  const doc = currentDoc();
  if (!state.settings.selBoundingBox || !doc) { viewport.setBoundingBoxes([]); return; }
  const boxes = [];
  for (const n of selectedObjects()) {
    try { const b = doc.shapeInfo(n)?.BoundBox; if (b) boxes.push({ min: [b.XMin, b.YMin, b.ZMin], max: [b.XMax, b.YMax, b.ZMax] }); } catch { /* no shape */ }
  }
  viewport.setBoundingBoxes(boxes);
}

/** The model tree scrolls to the (first) selected row. */
function scrollTreeToSelection() {
  const name = state.selection[0]?.obj;
  if (!name) return;
  const row = root.querySelector(`#tree-host [data-tree-obj="${CSS.escape(name)}"]`);
  row?.scrollIntoView({ block: 'nearest' });
}

function revealInTree(name) {
  const doc = currentDoc();
  let parent = doc?.parentOf(name);
  const chain = [];
  while (parent && chain.length < 30) { chain.unshift(parent.name); parent = doc.parentOf(parent.name); }
  let key = '';
  for (const n of chain) { key = `${key}/${n}`; state.expanded.add(key); }
}

// ───────────────────────── creating objects

async function create(type, { props = {}, task = false, hide = [], label = null, body = false } = {}) {
  const tab = activeTab();
  if (!tab) return null;
  await ensureKernel();
  const doc = tab.doc;
  const mark = doc.undoStack.length;
  let obj;
  doc.transact(`create ${type}`, () => {
    obj = doc.addObject(type, { props, label });
    const def = typeOf(type);
    const hides = [...hide, ...(def.hides?.(obj, doc) ?? [])];
    for (const n of hides) if (doc.get(n)) doc.setView(n, 'Visibility', false);
    if (body) api.addToActiveBody?.(obj.name);
  });
  state.selection = [{ obj: obj.name, sub: '' }];
  revealInTree(obj.name);
  await recompute();
  macroLine(`await app.create(${JSON.stringify(type)}, { props: ${JSON.stringify(props)} });`, pyCreate(type, props, obj.name));  if (task) openTask(obj.name, { mark });
  else renderPanels();
  return obj.name;
}

// ───────────────────────── tasks (left panel, Tasks tab)

function openTask(name, { mark = null } = {}) {
  const doc = currentDoc();
  const obj = doc?.get(name);
  if (!obj) return;
  cancelTask();
  const def = typeOf(obj.type);
  const form = def?.taskForm?.(obj, doc, L()) ?? objectForm(obj, { L: L() });
  if (!form.fields.length) return;
  const values = {};
  for (const f of form.fields) {
    const v = obj.props[f.key];
    values[f.key] = f.kind === 'objects' ? (Array.isArray(v) ? v : []) : f.kind === 'sub' ? (v == null ? [] : Array.isArray(v) ? v : [v]) : v;
  }
  state.task = { kind: 'object', name, form, values, mark: mark ?? doc.undoStack.length, created: mark != null };
  state.leftTab = 'tasks';
  renderLeft();
}

/** A form in the task panel; resolves to the values (OK) or null (Cancel). */
function form(spec) {
  cancelTask();
  return new Promise((resolve) => {
    const values = {};
    for (const f of spec.fields ?? []) values[f.key] = f.value ?? (f.kind === 'objects' || f.kind === 'sub' ? [] : f.kind === 'bool' ? false : f.kind === 'vector' ? [0, 0, 0] : f.options?.[0]?.value ?? f.options?.[0] ?? '');
    state.task = { kind: 'form', form: spec, values, resolve };
    state.leftTab = 'tasks';
    if (!state.settings.showLeftPanel) updateSettings({ showLeftPanel: true }, { quiet: true });
    renderAll();
  });
}

function taskFieldChanged(key, value) {
  const task = state.task;
  if (!task) return;
  task.values[key] = value;
  if (task.kind === 'object') {
    const doc = currentDoc();
    const f = task.form.fields.find((x) => x.key === key);
    const d = propDef(doc.get(task.name)?.type, key);
    let v = value;
    if (d?.kind === 'linkSub') v = Array.isArray(value) ? value[0] ?? null : value;
    doc.setProp(task.name, key, v);
    if (f) scheduleRecompute(60);
  }
  task.form.onChange?.(key, value, task.values, api);
}

function taskPick(item) {
  const task = state.task;
  const f = task.form.fields.find((x) => x.key === task.pickInto);
  if (!f) return;
  if (f.kind === 'sub') {
    const list = [...(task.values[f.key] ?? [])];
    const entry = list.find((v) => v.obj === item.obj);
    if (entry) { if (item.sub && !entry.subs.includes(item.sub)) entry.subs.push(item.sub); else if (item.sub) entry.subs = entry.subs.filter((s) => s !== item.sub); }
    else list.push({ obj: item.obj, subs: item.sub ? [item.sub] : [] });
    taskFieldChanged(f.key, list.filter((v) => v.subs.length || !item.sub));
  } else if (f.kind === 'objects') {
    const list = task.values[f.key] ?? [];
    taskFieldChanged(f.key, list.includes(item.obj) ? list.filter((n) => n !== item.obj) : [...list, item.obj]);
  } else taskFieldChanged(f.key, item.obj);
  renderLeft();
}

function finishTask(ok) {
  const task = state.task;
  if (!task) return;
  state.task = null;
  if (task.kind === 'form') {
    task.resolve(ok ? task.values : null);
  } else {
    const doc = currentDoc();
    if (doc) {
      if (ok) {
        // One undo step for the task (its creation and every change made in it).
        if (doc.undoStack.length > task.mark + 1) doc.undoStack.splice(task.mark + 1);
        if (state.macro && doc.get(task.name)) macroLine(null, pyFinal(doc.get(task.name)));
      } else {
        while (doc.undoStack.length > task.mark) doc.undo();
        doc.redoStack = [];
      }
      scheduleRecompute(0);
    }
  }
  if (!state.editing) state.leftTab = 'model';
  renderAll();
}

function cancelTask() { if (state.task) finishTask(false); }

// ───────────────────────── sketches

const SKETCH_RELATION = { pointOnObject: 'coincident' };

async function newSketch() {
  const doc = currentDoc();
  if (!doc) return null;
  await ensureKernel();
  const face = state.selection.find((s) => /^Face\d+$/.test(s.sub ?? ''));
  let props;
  // A face picked on a body is a face of its tip: the new sketch goes into that body, so it must hang on the
  // tip feature (the body's shape would depend on the sketch: a cycle).
  const owner = face ? doc.get(face.obj) : null;
  const support = owner?.type === 'pd.body' && owner.props.Tip ? owner.props.Tip : face?.obj;
  if (face) props = { MapMode: 'FlatFace', Support: { obj: support, subs: [face.sub] } };
  else {
    const picked = await form({
      ko: '스케치 평면', en: 'Sketch plane', icon: 'sketchNew',
      message: { ko: '스케치를 그릴 평면을 고르세요. (먼저 평평한 면을 선택하면 그 면에 붙습니다)', en: 'Choose the plane to sketch on. (Select a planar face first to sketch on it.)' },
      fields: [
        { key: 'plane', kind: 'enum', ko: '평면', en: 'Plane', value: 'XY', options: [{ value: 'XY', ko: 'XY 평면 (위)', en: 'XY plane (top)' }, { value: 'XZ', ko: 'XZ 평면 (정면)', en: 'XZ plane (front)' }, { value: 'YZ', ko: 'YZ 평면 (측면)', en: 'YZ plane (side)' }] },
        { key: 'offset', kind: 'length', ko: '평면 거리', en: 'Offset', value: 0 },
        { key: 'reversed', kind: 'bool', ko: '뒤집기', en: 'Reversed', value: false },
      ],
    });
    if (!picked) return null;
    props = { MapMode: picked.plane, MapReversed: picked.reversed, AttachmentOffset: { base: [0, 0, picked.offset], axis: [0, 0, 1], angle: 0 } };
  }
  const name = await create('sketch', { props, body: true });
  if (name) await editSketch(name, { isNew: true });
  return name;
}

async function editSketch(name, { isNew = false } = {}) {
  const doc = currentDoc();
  const obj = doc?.get(name);
  if (!obj || obj.type !== 'sketch') return;
  if (state.editing) leaveSketch(true);
  cancelTask();
  await recompute();
  const result = doc.results.get(name);
  if (!result?.frame) { notify('error', tr('스케치 평면을 찾을 수 없습니다: ', 'The sketch plane cannot be found: ') + (result?.error ?? '')); return; }
  const geom = JSON.parse(JSON.stringify(obj.props.Geometry));
  const editor = new SketchEditor(sketchApi, geom, result.frame);
  state.editing = { mode: 'sketch', name, editor, start: JSON.stringify(geom) };
  state.selection = [];
  state.leftTab = 'tasks';
  if (state.settings.workbenchOnSketch !== false && state.workbench !== 'sketcher') { state.editing.prevWorkbench = state.workbench; setWorkbench('sketcher', { quiet: true }); }
  syncScene();
  if (isNew) editor.setTool('line');
  editor.render();
  // One glide: face the sketch plane and fit what is shown while editing (the sketch's own lines and the
  // visible bodies). A separate zoomToFit afterwards would cancel the glide and leave the old view direction.
  viewport.setView(null, { frameOf: result.frame, fit: !isNew || doc.list().length > 1 });
  renderAll();
  notify('info', tr(`스케치 편집: ${obj.label}`, `Editing sketch: ${obj.label}`));
}

function leaveSketch(commit = true) {
  const e = state.editing;
  if (e?.mode !== 'sketch') return;
  const doc = currentDoc();
  const geom = e.editor.sketch;
  e.editor.dispose();
  viewport?.setLines('sketch', []);
  viewport?.setLabels([]);
  state.editing = null;
  state.leftTab = 'model';
  if (e.prevWorkbench) setWorkbench(e.prevWorkbench, { quiet: true });
  if (commit && doc?.get(e.name) && JSON.stringify(geom) !== e.start) {
    doc.transact('edit sketch', () => doc.setProp(e.name, 'Geometry', geom));
    // Recording: what was drawn and constrained, as addGeometry / addConstraint lines (src/py/record-sketch.js).
    if (state.macro) { try { const before = JSON.parse(e.start); macroLine(jsSketchEdit(e.name, before, geom), pySketchEdit(e.name, before, geom)); } catch (error) { report(String(error?.message ?? error), 'warning'); } }
  }
  state.selection = doc?.get(e.name) ? [{ obj: e.name, sub: '' }] : [];
  syncScene();
  scheduleRecompute(0);
  renderAll();
}

const sketchEditor = () => state.editing?.editor ?? null;

const sketchApi = {
  get viewport() { return viewport; },
  t,
  lang: () => L(),
  settings: () => state.settings,
  notify,
  formatValue: (v, kind) => (kind === 'angle' ? `${Number(v.toFixed(3))}°` : `${Number((v / unitFactor()).toFixed(3))}`),
  changed: () => { renderLeft(); renderStatus(); renderToolbarState(); },
  onState: () => { renderLeft(); renderStatus(); renderToolbarState(); },
  askText: async (value = '') => { const r = await popups.open('prompt', { title: tr('글자', 'Text'), label: tr('글자', 'Text'), value }); return r?.value ?? null; },
  askValue: async ({ type, value, edit = false, expr = null }) => {
    if (state.settings.editDimOnCreate === false && !edit) return value;
    const angle = type === 'angle';
    const shown = expr ? `=${expr}` : angle ? String(Number(value.toFixed(4))) : String(Number((value / unitFactor()).toFixed(4)));
    const result = await popups.open('prompt', { title: tr('치수 값', 'Dimension'), label: `${tr('값', 'Value')} (${angle ? '°' : unitName()})`, value: shown, icon: 'skDimension' });
    if (result?.value == null) return null;
    const text = String(result.value).trim();
    if (text.startsWith('=')) {
      try {
        const { evaluate } = await import('./core/expr.js');
        const v = evaluate(text.slice(1), (parts, o) => currentDoc().resolvePath(parts, o));
        return { value: angle ? v : v, expr: text.slice(1).trim() };
      } catch (error) { notify('error', `${text}: ${error.message}`); return null; }
    }
    const { parseQuantity } = await import('./core/units.js');
    const v = parseQuantity(text.includes(' ') || /[a-z°]/i.test(text) ? text : `${text} ${angle ? '°' : unitName()}`, angle ? 'angle' : 'length');
    if (!Number.isFinite(v) || (!angle && v <= 0)) { notify('error', tr(`값이 올바르지 않습니다: ${text}`, `Not a valid value: ${text}`)); return null; }
    return v;
  },
};

function unitName() { return UNIT_SYSTEMS[currentDoc()?.meta.unitSystem ?? state.settings.unitSystem ?? 'mm']?.unit ?? 'mm'; }
function unitFactor() { return UNIT_SYSTEMS[currentDoc()?.meta.unitSystem ?? state.settings.unitSystem ?? 'mm']?.factor ?? 1; }

function sketchRelate(rel) {
  const ed = sketchEditor();
  if (!ed) return;
  const ids = ed.selection.filter((id) => byId(ed.sketch, id));
  if (!ids.length) { notify('info', tr('먼저 스케치 요소를 고르세요.', 'Select sketch elements first.')); return; }
  try { addRelation(ed.sketch, SKETCH_RELATION[rel] ?? rel, ids); } catch (error) { notify('error', `${tr('구속을 넣을 수 없습니다', 'The constraint cannot be added')}: ${error.message}`); return; }
  const r = ed.solve();
  if (!r.ok) notify('warning', tr('구속이 서로 맞지 않습니다(과구속).', 'The constraints conflict (over-constrained).'));
  ed.selection = [];
  ed.commit('op.addRelationship');
  renderLeft();
  renderStatus();
}

function sketchDimension(kind) {
  const ed = sketchEditor();
  if (!ed) return;
  if (ed.selection.length) { ed.createDimension(kind); return; }
  ed.setTool('dimension');
  renderToolbarState();
}

function validateSketch(name) {
  const doc = currentDoc();
  const obj = doc?.get(name);
  if (!obj) return;
  const geom = obj.props.Geometry;
  let text;
  try {
    const status = analyse(geom);
    const check = checkSketch(geom, 0.01);
    const issues = check?.issues ?? check ?? [];
    text = [
      `${obj.label}: ${tr('자유도', 'degrees of freedom')} ${status.dof}, ${tr('상태', 'status')} ${status.status ?? (status.over ? 'over' : status.dof ? 'under' : 'fully constrained')}`,
      ...(Array.isArray(issues) ? issues.map((i) => `· ${i.kind ?? i.type ?? ''} ${i.text ?? i.message ?? JSON.stringify(i)}`) : []),
    ].join('\n');
  } catch (error) { text = `${obj.label}: ${error.message}`; }
  report(text, 'log');
  state.bottomTab = 'report';
  if (!state.settings.showBottomPanel) updateSettings({ showBottomPanel: true });
  notify('info', text.split('\n')[0]);
}

// ───────────────────────── files

const NATIVE_EXT = ['myocad', 'myocadt'];

function rememberRecent(entry) {
  state.recent = addRecent(loadRecent(globalThis.localStorage), entry);
  storeRecent(globalThis.localStorage, state.recent);
  if (!entry.web) rememberDirectory(directoryOf(entry.path));
}

function rememberDirectory(dir) {
  if (!dir) return;
  state.recentDirs = addRecent(loadRecentDirs(globalThis.localStorage), { path: dir });
  storeRecentDirs(globalThis.localStorage, state.recentDirs);
  if (state.settings.lastDirectory !== dir) updateSettings({ lastDirectory: dir }, { quiet: true });
}

const openFilters = () => {
  const exts = new Set(NATIVE_EXT);
  for (const f of importFormats()) for (const e of f.ext) exts.add(e);
  return [
    { name: `${tr('모든 지원 형식', 'All supported')} (*.${[...exts].join(', *.')})`, extensions: [...exts] },
    { name: 'MyOpenCAD (*.myocad)', extensions: NATIVE_EXT },
    ...importFormats().map((f) => ({ name: `${formatLabel(f, L())} (*.${f.ext.join(', *.')})`, extensions: f.ext })),
  ];
};

/** Reads a file (desktop path) as text or bytes, as its format wants. */
async function readPath(path) {
  const ext = extensionOf(path);
  const format = importerFor(path);
  if (NATIVE_EXT.includes(ext) || (format && !format.binary)) return native.readTextFile(path, `op-${Date.now()}`);
  const b64 = await native.readBase64File(path, `op-${Date.now()}`);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** A new document from a template file (.myocadt) only. */
async function openTemplateWithDialog() {
  try {
    if (desktop) {
      const paths = await native.chooseFiles(state.settings.lastDirectory, [{ name: `${tr('MyOpenCAD 템플릿', 'MyOpenCAD template')} (*.myocadt)`, extensions: ['myocadt'] }], false);
      for (const p of paths) await openPath(p);
    } else {
      const files = await native.pickWithInput('.myocadt', false);
      for (const file of files) await openWebFile(file);
    }
  } catch (error) { showError('error.open', error); }
}

async function openWithDialog(dir = null) {
  try {
    if (desktop) {
      const paths = await native.chooseFiles(dir ?? state.settings.lastDirectory, openFilters(), true);
      for (const p of paths) await openPath(p);
    } else {
      const files = await native.pickWithInput(['.myocad', '.myocadt', ...importFormats().flatMap((f) => f.ext.map((e) => `.${e}`))].join(','), true);
      for (const file of files) await openWebFile(file);
    }
  } catch (error) { showError('error.open', error); }
}

async function openWebFile(file, { into = null } = {}) {
  const ext = extensionOf(file.name);
  const format = importerFor(file.name);
  const data = NATIVE_EXT.includes(ext) || (format && !format.binary) ? await file.text() : new Uint8Array(await file.arrayBuffer());
  return openData(file.name, data, { web: true, into });
}

async function openPath(path, { quiet = false, into = null } = {}) {
  const already = state.docs.find((d) => d.path && d.path.toLowerCase() === path.toLowerCase());
  if (already && !into) { activate(already.id); return already; }
  try {
    const data = await readPath(path);
    const tab = await openData(path, data, { into });
    if (tab && !into) { tab.path = NATIVE_EXT.includes(extensionOf(path)) ? path : null; tab.name = baseName(path); }
    rememberRecent({ path });
    return tab;
  } catch (error) {
    if (!quiet) showError('error.open', error, path);
    return null;
  }
}

/** Opens file data: a MyOpenCAD document, or an import into a new (or the given) document. */
async function openData(name, data, { web = false, into = null } = {}) {
  const ext = extensionOf(name);
  if (NATIVE_EXT.includes(ext) && !into) {
    const json = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
    const doc = CadDocument.fromJSON(json, { language: L() });
    const tab = attachDoc(doc, { name: baseName(name) });
    tab.dirty = false;
    if (web) rememberRecent({ path: name, web: true });
    setWorkbenchForDoc(doc);
    await recompute();
    tab.dirty = false;
    renderAll();
    report(tr(`열림: ${name}`, `Opened ${name}`));
    return tab;
  }
  const format = importerFor(name);
  if (!format) throw new Error(tr(`이 형식은 열 수 없습니다: .${ext}`, `This format cannot be opened: .${ext}`));
  await ensureKernel();
  const tab = into ?? attachDoc(new CadDocument({ name: stemOf(name) }));
  const doc = tab.doc;
  let names = [];
  setBusy(1, tr(`가져오는 중: ${baseName(name)}`, `Importing ${baseName(name)}`));
  try {
    doc.openTransaction(`import ${ext}`);
    names = await format.import(data, { doc, R: rep(), name: baseName(name), language: L(), options: state.settings.importOptions ?? {}, api });
    doc.commitTransaction();
  } catch (error) {
    doc.abortTransaction?.();
    if (!into) closeTabNow(tab);
    throw error;
  } finally { setBusy(-1); }
  state.showStart = false;
  await recompute();
  if (!into) { tab.dirty = false; setWorkbenchForDoc(doc, format.kind); }
  syncScene({ fit: true });
  renderAll();
  report(tr(`가져옴: ${baseName(name)} (${names?.length ?? 0}개 객체)`, `Imported ${baseName(name)} (${names?.length ?? 0} objects)`));
  return tab;
}

function setWorkbenchForDoc(doc, kind = null) {
  if (state.settings.keepWorkbench) return;
  const wb = kind === 'mesh' ? 'mesh' : kind === '2d' ? 'draft' : kind === 'script' ? 'scad' : kind === 'points' ? 'points' : kind === 'sheet' ? 'spreadsheet' : null;
  if (wb && workbench(wb)) setWorkbench(wb, { quiet: true });
}

async function importWithDialog() {
  const tab = activeTab();
  if (!tab) return;
  try {
    if (desktop) {
      const paths = await native.chooseFiles(state.settings.lastDirectory, openFilters().filter((f) => !f.extensions.every((e) => NATIVE_EXT.includes(e))), true);
      for (const p of paths) { const data = await readPath(p); await openData(p, data, { into: tab }); rememberDirectory(directoryOf(p)); }
    } else {
      const files = await native.pickWithInput(importFormats().flatMap((f) => f.ext.map((e) => `.${e}`)).join(','), true);
      for (const file of files) await openWebFile(file, { into: tab });
    }
  } catch (error) { showError('error.import', error); }
}

async function exportWithDialog(formatId = null) {
  const tab = activeTab();
  if (!tab) return;
  const names = selectedObjects().length ? selectedObjects() : tab.doc.roots().filter((o) => o.view?.Visibility !== false).map((o) => o.name);
  let format = formatId ? FORMATS.get(formatId) : null;
  if (!format) {
    const choice = await form({
      ko: '내보내기', en: 'Export', icon: 'exportFile',
      message: { ko: `${names.length}개 객체를 내보냅니다.`, en: `Exports ${names.length} objects.` },
      fields: [{ key: 'format', kind: 'enum', ko: '형식', en: 'Format', value: state.settings.lastExport ?? 'step', options: exportFormats().map((f) => ({ value: f.id, ko: `${formatLabel(f, 'ko')} (.${f.ext[0]})`, en: `${formatLabel(f, 'en')} (.${f.ext[0]})` })) }],
    });
    if (!choice) return;
    format = FORMATS.get(choice.format);
    updateSettings({ lastExport: choice.format }, { quiet: true });
  }
  if (!format) return;
  try {
    await recompute();
    const data = await format.export(names, { doc: tab.doc, R: rep(), name: tab.doc.label, language: L(), options: state.settings.exportOptions ?? {}, api });
    await saveFile(`${stemOf(docName(tab))}.${format.ext[0]}`, data, format.mime, format.ext[0]);
  } catch (error) { showError('error.export', error); }
}

/** Saves data (text or bytes) under a name the user picks (desktop) or as a download (web). */
async function saveFile(name, data, mime = 'application/octet-stream', ext = extensionOf(name)) {
  if (desktop) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const path = (globalThis.__myopencadSavePicks?.length ? globalThis.__myopencadSavePicks.shift() : null) ?? await save({ defaultPath: `${state.settings.lastDirectory ? `${state.settings.lastDirectory}/` : ''}${name}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!path) return null;
    if (typeof data === 'string') await native.writeTextFile(path, data, `op-${Date.now()}`);
    else await native.writeBase64File(path, bytesToBase64(data), `op-${Date.now()}`);
    rememberDirectory(directoryOf(path));
    notify('success', tr(`저장했습니다: ${baseName(path)}`, `Saved ${baseName(path)}`));
    return path;
  }
  await native.saveFileWeb(typeof data === 'string' ? data : new Blob([data], { type: mime }), { name, saveAs: true, mime });
  return name;
}

function bytesToBase64(bytes) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}

/** Lets the user pick files for a command: [{ name, bytes, text() }]. */
async function openFiles({ accept = '', multiple = false } = {}) {
  const exts = String(accept).split(',').map((s) => s.trim().replace(/^\./, '')).filter(Boolean);
  if (desktop) {
    const paths = await native.chooseFiles(state.settings.lastDirectory, exts.length ? [{ name: exts.join(', '), extensions: exts }] : [], multiple);
    const out = [];
    for (const p of paths) {
      const b64 = await native.readBase64File(p, `op-${Date.now()}`);
      const bin = atob(b64); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      out.push({ name: baseName(p), path: p, bytes, text: () => new TextDecoder().decode(bytes) });
    }
    return out;
  }
  const files = await native.pickWithInput(exts.map((e) => `.${e}`).join(','), multiple);
  return Promise.all(files.map(async (f) => { const bytes = new Uint8Array(await f.arrayBuffer()); return { name: f.name, bytes, text: () => new TextDecoder().decode(bytes) }; }));
}

async function save({ tab = activeTab() } = {}) {
  if (!tab) return false;
  if (!tab.path && desktop) return saveAs({ tab });
  const text = JSON.stringify(tab.doc.toJSON(), null, 1);
  try {
    if (desktop) await native.writeTextFile(tab.path, text, `op-${Date.now()}`);
    else {
      const saved = await native.saveFileWeb(text, { name: `${sanitizeName(tab.doc.label)}.myocad`, handle: tab.handle });
      if (!saved) return false;
      tab.handle = saved.handle; tab.name = saved.name;
    }
    tab.dirty = false;
    if (tab.path) rememberRecent({ path: tab.path });
    notify('success', tr(`저장했습니다: ${docName(tab)}`, `Saved ${docName(tab)}`));
    renderAll();
    return true;
  } catch (error) { showError('error.save', error); return false; }
}

async function saveAs({ tab = activeTab(), copy = false } = {}) {
  if (!tab) return false;
  const text = JSON.stringify(tab.doc.toJSON(), null, 1);
  try {
    if (desktop) {
      const path = await native.chooseSavePath(tab.path ?? `${state.settings.lastDirectory ? `${state.settings.lastDirectory}/` : ''}${sanitizeName(tab.doc.label)}.myocad`, ['myocad']);
      if (!path) return false;
      await native.writeTextFile(path, text, `op-${Date.now()}`);
      rememberRecent({ path });
      if (!copy) { tab.path = path; tab.name = baseName(path); tab.doc.label = stemOf(path); tab.dirty = false; }
      notify('success', tr(`저장했습니다: ${baseName(path)}`, `Saved ${baseName(path)}`));
    } else {
      const saved = await native.saveFileWeb(text, { name: `${sanitizeName(tab.doc.label)}.myocad`, saveAs: true });
      if (!saved) return false;
      if (!copy) { tab.handle = saved.handle; tab.name = saved.name; tab.dirty = false; }
    }
    renderAll();
    return true;
  } catch (error) { showError('error.save', error); return false; }
}

async function saveAll() {
  for (const tab of state.docs) if (tab.dirty && !(await save({ tab }))) return false;
  return true;
}

async function revert() {
  const tab = activeTab();
  if (!tab?.path) return;
  if (tab.dirty && (await ask({ icon: 'revert', title: tr('되돌리기', 'Revert'), message: tr('저장하지 않은 변경을 버리고 파일을 다시 읽을까요?', 'Discard the unsaved changes and read the file again?'), buttons: [{ id: 'cancel', label: tr('취소', 'Cancel') }, { id: 'ok', label: tr('되돌리기', 'Revert'), primary: true, danger: true }] })) !== 'ok') return;
  const path = tab.path;
  closeTabNow(tab);
  await openPath(path);
}

async function ask(params) {
  const result = await popups.open('confirm', params);
  return result?.choice ?? 'cancel';
}

async function closeDoc(tab, { force = false } = {}) {
  if (!tab) return true;
  if (tab.dirty && !force) {
    if (state.active !== tab.id) activate(tab.id);
    const choice = await ask({
      icon: 'save', title: tr('문서 닫기', 'Close document'), message: tr(`'${docName(tab)}'의 변경을 저장할까요?`, `Save the changes to '${docName(tab)}'?`),
      buttons: [{ id: 'cancel', label: tr('취소', 'Cancel') }, { id: 'discard', label: tr('저장 안 함', "Don't save"), icon: 'trash', danger: true }, { id: 'save', label: tr('저장', 'Save'), icon: 'save', primary: true }],
    });
    if (choice === 'cancel') return false;
    if (choice === 'save' && !(await save({ tab }))) return false;
  }
  closeTabNow(tab);
  return true;
}

function closeTabNow(tab) {
  if (state.active === tab.id) { if (state.editing) leaveSketch(false); state.task = null; state.leftTab = 'model'; }
  const index = state.docs.indexOf(tab);
  if (index < 0) return;
  state.docs.splice(index, 1);
  if (state.active === tab.id) {
    const next = state.docs[Math.min(index, state.docs.length - 1)];
    state.active = next?.id ?? null;
    state.selection = [];
    if (next) { activate(next.id); return; }
    state.showStart = true;
    syncScene();
  }
  persistSession();
  renderAll();
}

async function closeAll() {
  for (const tab of [...state.docs]) if (!(await closeDoc(tab))) return false;
  return true;
}

async function confirmExit() {
  const dirty = state.docs.filter((d) => d.dirty);
  if (!dirty.length) return true;
  const choice = await ask({
    kind: 'exit', icon: 'save', title: tr('끝내기', 'Exit'), message: tr('저장하지 않은 문서가 있습니다.', 'Some documents have unsaved changes.'), items: dirty.map(docName),
    buttons: [{ id: 'cancel', label: tr('취소', 'Cancel') }, { id: 'discard', label: tr('저장 안 함', "Don't save"), icon: 'trash', danger: true }, { id: 'save', label: tr('모두 저장', 'Save all'), icon: 'save', primary: true }],
  });
  if (choice === 'save') return saveAll();
  return choice === 'discard';
}

function persistSession() {
  if (state.instance && !state.instance.first) return; // a second copy keeps the first copy's session
  try { globalThis.localStorage?.setItem(SESSION_KEY, JSON.stringify({ files: state.docs.filter((d) => d.path).map((d) => d.path) })); } catch { /* private mode */ }
}

async function openSample(id) {
  const sample = SAMPLES.find((s) => s.id === id);
  if (!sample) return;
  try {
    await ensureKernel();
    const doc = new CadDocument({ name: sample[L()]?.[0] ?? sample.id });
    doc.language = L();
    doc.meta.unitSystem = state.settings.unitSystem ?? 'mm';
    await buildSample(sample, doc, { R: rep(), language: L() });
    doc.undoStack = []; doc.redoStack = [];
    const tab = attachDoc(doc);
    if (sample.workbench && workbench(sample.workbench)) setWorkbench(sample.workbench, { quiet: true });
    await recompute();
    tab.dirty = false;
    syncScene({ fit: true });
    viewport?.setView(sample.view ?? 'iso', { fit: true, animate: false });
    renderAll();
    // A sample that is only a table opens it.
    const sheet = sample.openSheet ? doc.list().find((o) => o.type === 'spreadsheet.sheet') : null;
    if (sheet) openSheetView(sheet.name);
    // A drawing sample opens its first page.
    const page = sample.openPage ? doc.list().find((o) => o.type === 'td.page') : null;
    if (page) openSheetView(page.name);
    // A chart sample opens its first chart.
    const chart = sample.openChart ? doc.list().find((o) => o.type === 'plot.chart') : null;
    if (chart) openSheetView(chart.name);
  } catch (error) { showError('error.sample', error); }
}

// ───────────────────────── edit commands

function undo() { const d = currentDoc(); if (!d?.canUndo) return; if (state.editing) { state.editing.editor.undo?.(); return; } const label = d.undo(); report(tr(`실행 취소: ${label}`, `Undo: ${label}`)); scheduleRecompute(0); renderAll(); }
function redo() { const d = currentDoc(); if (!d?.canRedo) return; if (state.editing) { state.editing.editor.redo?.(); return; } const label = d.redo(); report(tr(`다시 실행: ${label}`, `Redo: ${label}`)); scheduleRecompute(0); renderAll(); }

async function deleteSelection() {
  const doc = currentDoc();
  if (state.editing) { state.editing.editor.deleteSelection(); state.editing.editor.render(); renderLeft(); return; }
  const names = selectedObjects();
  if (!doc || !names.length) return;
  const users = new Set();
  for (const n of names) for (const u of doc.inList(n)) if (!names.includes(u)) users.add(u);
  if (state.settings.confirmDelete !== false) {
    const items = names.map((n) => doc.get(n)?.label ?? n);
    const message = users.size ? tr(`다음 객체가 이 객체를 씁니다: ${[...users].map((u) => doc.get(u)?.label ?? u).join(', ')}. 그래도 지울까요?`, `These objects use them: ${[...users].map((u) => doc.get(u)?.label ?? u).join(', ')}. Delete anyway?`) : tr(`${names.length}개 객체를 지울까요?`, `Delete ${names.length} objects?`);
    if ((await ask({ icon: 'trash', title: tr('삭제', 'Delete'), message, items, buttons: [{ id: 'cancel', label: tr('취소', 'Cancel') }, { id: 'delete', label: tr('삭제', 'Delete'), icon: 'trash', danger: true, primary: true }] })) !== 'delete') return;
  }
  doc.transact('delete', () => {
    // Inputs hidden by what is deleted come back into view.
    for (const n of names) { const obj = doc.get(n); for (const h of typeOf(obj?.type)?.hides?.(obj, doc) ?? []) if (doc.get(h) && !names.includes(h)) doc.setView(h, 'Visibility', true); }
    doc.removeObjects(names);
  });
  select([]);
  scheduleRecompute(0);
}

function copySelection({ cut = false } = {}) {
  // In an open sketch: its selected elements and the constraints among them (to paste into this or another sketch).
  const ed = sketchEditor();
  if (ed && ed.selection.length) {
    const clip = { ...copyElements(ed.sketch, ed.selection), source: state.editing?.name ?? null };
    if (!clip.entities.length) return;
    state.sketchClip = clip;
    native.clipboardWrite(JSON.stringify(clip)).catch(() => {});
    const n = clip.entities.filter((e) => e.type !== 'point').length || clip.entities.length;
    if (cut) { removeEntities(ed.sketch, ed.selection); ed.selection = []; ed.solve(); ed.commit('op.cut'); renderToolbarState(); renderLeft(); }
    notify('info', tr(`스케치 요소 ${n}개를 복사했습니다.`, `Copied ${n} sketch elements.`));
    return;
  }
  const doc = currentDoc();
  const names = selectedObjects();
  if (!doc || !names.length) return;
  // The objects and everything they are built from.
  state.clipboard = { objects: objectsWithDependencies(doc, names) };
  const count = state.clipboard.objects.length;
  native.clipboardWrite(JSON.stringify({ format: FILE_FORMAT, clip: true, ...state.clipboard })).catch(() => {});
  if (cut) { doc.transact('cut', () => doc.removeObjects(names)); select([]); }
  notify('info', tr(`${count}개 객체를 복사했습니다.`, `Copied ${count} objects.`));
}

/** Plain copies of objects and of everything they are built from (document order), as the clipboard keeps them. */
function objectsWithDependencies(doc, names) {
  const all = new Set();
  const visit = (n) => { if (all.has(n)) return; all.add(n); for (const d of doc.dependencies(doc.get(n))) if (doc.get(d)) visit(d); };
  names.forEach(visit);
  return doc.list().filter((o) => all.has(o.name)).map((o) => JSON.parse(JSON.stringify({ name: o.name, type: o.type, label: o.label, props: o.props, view: o.view, expr: o.expr })));
}

function paste() {
  const ed = sketchEditor();
  if (ed) { pasteIntoSketch(ed); return; }
  const doc = currentDoc();
  if (!doc || !state.clipboard) return;
  const rename = insertObjects(doc, state.clipboard.objects, 'paste');
  select([...rename.values()].map((n) => ({ obj: n, sub: '' })));
  scheduleRecompute(0);
}

/** Pastes copied sketch elements into the open sketch (from this program's copy or the system clipboard). */
async function pasteIntoSketch(ed) {
  let clip = state.sketchClip;
  if (!clip) { try { clip = parseElements(await native.clipboardRead()); } catch { clip = null; } }
  if (!clip) return [];
  // Into the sketch it came from: moved a little, so the copy does not lie on the original.
  const step = clip.source && clip.source === state.editing?.name ? ed.gridStep() * 2 : 0;
  const ids = pasteElements(ed.sketch, clip, { dx: step, dy: step });
  ed.selection = ids.filter((id) => byId(ed.sketch, id)?.type !== 'point');
  ed.solve(); ed.commit('op.paste');
  renderToolbarState(); renderLeft();
  return ids;
}

/** Adds plain object copies to `doc` in one undo step; links among them follow the new names. → Map(old → new name). */
function insertObjects(doc, objects, label = 'paste') {
  const rename = new Map();
  const added = [];
  doc.transact(label, () => {
    for (const o of objects) {
      const obj = doc.addObject(o.type, { name: o.name, label: o.label, view: o.view });
      rename.set(o.name, obj.name);
      added.push([obj, o]);
    }
    for (const [obj, o] of added) {
      for (const [k, v] of Object.entries(o.props)) {
        const d = propDef(o.type, k);
        let value = JSON.parse(JSON.stringify(v));
        if (d && LINK_KINDS.has(d.kind)) value = remapLinks(d.kind, value, rename);
        doc.setPropRaw(obj, k, value);
      }
      for (const [k, text] of Object.entries(o.expr ?? {})) obj.expr[k] = [...rename].reduce((s, [a, b]) => s.replace(new RegExp(`\\b${a}\\b`, 'g'), b), text);
    }
  });
  return rename;
}

function remapLinks(kind, value, map) {
  const m = (n) => map.get(n) ?? n;
  if (kind === 'link') return value ? m(value) : value;
  if (kind === 'linkList') return (value ?? []).map(m);
  if (kind === 'linkSub') return value?.obj ? { ...value, obj: m(value.obj) } : value;
  if (kind === 'linkSubList') return (value ?? []).map((v) => ({ ...v, obj: m(v.obj) }));
  return value;
}

function duplicate() { copySelection(); paste(); }

async function renameSelected() {
  const doc = currentDoc();
  const name = selectedObjects()[0];
  const obj = doc?.get(name);
  if (!obj) return;
  const r = await popups.open('prompt', { title: tr('이름 바꾸기', 'Rename'), label: tr('라벨', 'Label'), value: obj.label, icon: 'rename' });
  if (r?.value && r.value !== obj.label) { doc.transact('rename', () => doc.setLabel(name, r.value)); renderPanels(); }
}

function setVisibility(names, visible) {
  const doc = currentDoc();
  if (!doc || !names.length) return;
  doc.transact(visible ? 'show' : 'hide', () => { for (const n of names) doc.setView(n, 'Visibility', visible); });
  syncScene();
  renderTree();
}

function toggleVisibility(names = selectedObjects()) {
  const doc = currentDoc();
  if (!doc || !names.length) return;
  const anyHidden = names.some((n) => doc.get(n)?.view.Visibility === false);
  setVisibility(names, anyHidden);
}

function isolate() {
  const doc = currentDoc();
  const keep = new Set(selectedObjects());
  doc.transact('isolate', () => { for (const o of doc.list()) doc.setView(o.name, 'Visibility', keep.has(o.name)); });
  syncScene();
  renderTree();
}

async function editPlacement() {
  const doc = currentDoc();
  const names = selectedObjects().filter((n) => doc.get(n)?.props.Placement);
  if (!names.length) return;
  const p = normalizePlacement(doc.get(names[0]).props.Placement);
  const values = await form({
    ko: '배치', en: 'Placement', icon: 'placement',
    fields: [
      { key: 'base', kind: 'vector', ko: '위치 (x, y, z)', en: 'Translation (x, y, z)', value: p.base },
      { key: 'axis', kind: 'vector', ko: '회전축', en: 'Rotation axis', value: p.axis },
      { key: 'angle', kind: 'angle', ko: '회전 각', en: 'Angle', value: p.angle },
      { key: 'relative', kind: 'bool', ko: '지금 배치에 더하기', en: 'Apply incrementally', value: false },
    ],
  });
  if (!values) return;
  const { compose } = await import('./core/placement.js');
  doc.transact('placement', () => {
    for (const n of names) {
      const next = { base: values.base, axis: values.axis, angle: values.angle };
      doc.setProp(n, 'Placement', values.relative ? compose(next, normalizePlacement(doc.get(n).props.Placement)) : next);
    }
  });
  scheduleRecompute(0);
}

async function editExpression() {
  const doc = currentDoc();
  const name = selectedObjects()[0];
  const obj = doc?.get(name);
  if (!obj) return;
  const def = typeOf(obj.type);
  const numeric = def.props.filter((p) => ['length', 'angle', 'float', 'int', 'percent'].includes(p.kind) && !p.hidden);
  if (!numeric.length) { notify('info', tr('수식을 넣을 수 있는 속성이 없습니다.', 'This object has no numeric properties.')); return; }
  const values = await form({
    ko: '수식', en: 'Expression', icon: 'expression',
    message: { ko: '예: Box.Length * 2, <<라벨>>.Radius + 1, Spreadsheet.A1 (비우면 수식을 지웁니다)', en: 'e.g. Box.Length * 2, <<Label>>.Radius + 1, Spreadsheet.A1 (empty removes the expression)' },
    fields: [
      { key: 'prop', kind: 'enum', ko: '속성', en: 'Property', value: numeric[0].key, options: numeric.map((p) => ({ value: p.key, ko: p.ko ?? p.key, en: p.en ?? p.key })) },
      { key: 'expr', kind: 'string', ko: '수식', en: 'Expression', value: obj.expr?.[numeric[0].key] ?? '' },
    ],
  });
  if (!values) return;
  try { doc.transact('expression', () => doc.setExpression(name, values.prop, values.expr.trim() || null)); } catch (error) { notify('error', error.message); return; }
  scheduleRecompute(0);
}

// ───────────────────────── tools: measure, mass properties, reports

function measure() {
  const doc = currentDoc();
  const R = rep();
  if (!doc) return;
  const items = state.selection.slice(0, 2);
  const lines = [];
  const fmt = (v) => `${Number((v / unitFactor()).toFixed(4))} ${unitName()}`;
  const element = (s) => {
    const r = doc.results.get(s.obj);
    if (!r?.shape) return null;
    if (!s.sub) return r.shape;
    const m = /^(Face|Edge|Vertex)(\d+)$/.exec(s.sub);
    return m ? (m[1] === 'Face' ? r.shape.faces : m[1] === 'Edge' ? r.shape.edges : r.shape.vertices)[Number(m[2]) - 1] ?? null : null;
  };
  try {
    if (items.length === 1) {
      const s = items[0];
      const el = element(s);
      const label = `${doc.get(s.obj).label}${s.sub ? `.${s.sub}` : ''}`;
      if (/^Vertex/.test(s.sub)) {
        const p = vertexPoints(doc.results.get(s.obj).shape)[Number(s.sub.slice(6)) - 1] ?? [0, 0, 0];
        lines.push(`${label}: (${p.map((v) => Number((v / unitFactor()).toFixed(4))).join(', ')}) ${unitName()}`);
      } else if (/^Edge/.test(s.sub)) {
        lines.push(`${label}: ${tr('길이', 'length')} ${fmt(R.measureLength(el))}`);
        try { if (el.geomType === 'CIRCLE') lines.push(`${tr('반지름', 'radius')} ${fmt(el.radius ?? 0)}`); } catch { /* not a circle */ }
      } else if (/^Face/.test(s.sub)) lines.push(`${label}: ${tr('넓이', 'area')} ${Number((R.measureArea(el) / unitFactor() ** 2).toFixed(4))} ${unitName()}²`);
      else { const info = doc.shapeInfo(s.obj); lines.push(`${label}: ${tr('부피', 'volume')} ${Number(info.Volume.toFixed(4))} mm³, ${tr('넓이', 'area')} ${Number(info.Area.toFixed(4))} mm²`); }
    } else if (items.length === 2) {
      const a = element(items[0]); const b = element(items[1]);
      const d = R.measureDistanceBetween ? R.measureDistanceBetween(a, b) : new R.DistanceTool().distanceBetween(a, b);
      lines.push(`${tr('최소 거리', 'Minimum distance')}: ${fmt(d)}`);
      if (items[0].point && items[1].point) {
        const [p, q] = [items[0].point, items[1].point];
        lines.push(`${tr('두 점 거리', 'Point distance')}: ${fmt(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]))}  Δ(${[0, 1, 2].map((i) => Number(((q[i] - p[i]) / unitFactor()).toFixed(4))).join(', ')})`);
      }
    }
  } catch (error) { lines.push(`${tr('측정할 수 없습니다', 'Cannot measure')}: ${error.message}`); }
  if (!lines.length) { notify('info', tr('측정할 요소를 하나나 둘 고르세요.', 'Select one or two elements to measure.')); return; }
  for (const l of lines) report(l, 'log');
  notify('info', lines[0]);
}

function massProperties() {
  const doc = currentDoc();
  for (const n of selectedObjects()) {
    const info = doc.shapeInfo(n);
    const r = doc.results.get(n);
    let com = '';
    try { const p = (rep().measureShapeVolumeProperties ?? rep().measureVolumeProperties)?.(r.shape); if (p?.centerOfMass) com = ` · ${tr('무게 중심', 'center of mass')} (${p.centerOfMass.map((v) => Number(v.toFixed(3))).join(', ')})`; } catch { /* none */ }
    const bb = info.BoundBox;
    report(`${doc.get(n).label}: V=${Number(info.Volume.toFixed(4))} mm³, A=${Number(info.Area.toFixed(4))} mm²${com}${bb ? ` · ${tr('경계 상자', 'bounding box')} ${Number((bb.XMax - bb.XMin).toFixed(3))}×${Number((bb.YMax - bb.YMin).toFixed(3))}×${Number((bb.ZMax - bb.ZMin).toFixed(3))}` : ''}`);
  }
  showBottom('report');
}

function dependencyReport() {
  const doc = currentDoc();
  if (!doc) return;
  const { order, cycle } = doc.buildOrder();
  report(tr('── 의존 관계 (계산 순서)', '── Dependencies (recompute order)'));
  for (const n of order) { const o = doc.get(n); const deps = doc.dependencies(o); report(`${o.label} (${n}) ← ${deps.map((d) => doc.get(d)?.label ?? d).join(', ') || '—'}`); }
  if (cycle.length) report(`${tr('순환', 'Cycle')}: ${cycle.join(', ')}`, 'error');
  showBottom('report');
}

function objectListReport() {
  const doc = currentDoc();
  if (!doc) return;
  report(tr('── 객체 목록', '── Objects'));
  for (const o of doc.list()) report(`${o.name}\t${o.label}\t${o.type}\t${doc.state.get(o.name) ?? ''}`);
  showBottom('report');
}

function shortcutReport() {
  report(tr('── 단축키', '── Keyboard shortcuts'));
  for (const c of COMMANDS.values()) if (c.key) report(`${keyLabel(c.key)}\t${commandLabel(c, L())}`);
  showBottom('report');
}

async function chooseUnits() {
  const doc = currentDoc();
  const v = await form({
    ko: '단위계', en: 'Units', icon: 'units',
    fields: [{ key: 'unit', kind: 'enum', ko: '길이 단위', en: 'Length unit', value: doc.meta.unitSystem ?? 'mm', options: Object.entries(UNIT_SYSTEMS).map(([id, u]) => ({ value: id, ko: `${u.ko ?? id} (${u.unit})`, en: `${u.en ?? id} (${u.unit})` })) }],
  });
  if (!v) return;
  doc.meta.unitSystem = v.unit;
  updateSettings({ unitSystem: v.unit }, { quiet: true });
  markDirty(activeTab());
  renderPanels();
}

async function pickColor() {
  const doc = currentDoc();
  const names = selectedObjects();
  if (!names.length) return;
  const result = await popups.open('color', { key: 'ShapeColor', current: doc.get(names[0]).view.ShapeColor, colors: ['#ccccd4', '#e0a96d', '#6d9ee0', '#7bc47f', '#e06d6d', '#c88be0', '#f2d16b', '#606a78'] });
  if (result?.color) { doc.transact('color', () => { for (const n of names) doc.setView(n, 'ShapeColor', result.color); }); syncScene(); }
}

function showBottom(tab) {
  state.bottomTab = tab;
  if (!state.settings.showBottomPanel) updateSettings({ showBottomPanel: true });
  else renderBottom();
}

// ───────────────────────── console and macros

async function runScript(code, { echo = true } = {}) {
  if (echo) report(`>>> ${code}`, 'input');
  try {
    const R = await ensureKernel();
    const fn = new Function('app', 'doc', 'R', 'print', `return (async () => { ${/\breturn\b|;|\n/.test(code) ? code : `return (${code});`} })();`);
    const out = await fn(api, currentDoc(), R, (v) => report(typeof v === 'string' ? v : JSON.stringify(v)));
    if (out !== undefined) report(typeof out === 'string' ? out : safeJson(out), 'result');
    scheduleRecompute(0);
    return out;
  } catch (error) {
    report(String(error?.message ?? error), 'error');
    return undefined;
  }
}

const safeJson = (v) => { try { return JSON.stringify(v, (k, x) => (typeof x === 'object' && x?.wrapped ? '[shape]' : x)); } catch { return String(v); } };

/** Records an action: `line` for a JavaScript macro, `py` (lines) for a Python macro. */
function macroLine(line, py = null) {
  if (!state.macro) return;
  if (line) state.macro.lines.push(line);
  if (py) state.macro.py.push(py);
}

function macroRecord() {
  state.macro = { lines: [], py: [] };
  notify('info', tr('매크로 기록을 시작했습니다.', 'Recording a macro.'));
  renderToolbarState();
}

async function macroStop() {
  const m = state.macro;
  state.macro = null;
  renderToolbarState();
  if (!m) return;
  // The console's language decides the macro's: Python (App / Gui) or JavaScript (app / doc / R).
  if (python.consoleLanguage() === 'python') {
    const text = pyMacro(m.py, { title: 'MyOpenCAD macro' });
    if (!(await python.saveRecorded(text, 'python'))) await saveFile('macro.py', text, 'text/x-python', 'py');
    return;
  }
  const text = `// MyOpenCAD macro — ${new Date().toISOString()}\n// app: the program's API, doc: the active document, R: the geometry kernel\n${m.lines.join('\n')}\n`;
  if (!(await python.saveRecorded(text, 'js'))) await saveFile('macro.js', text, 'text/javascript', 'js');
}

async function macroRun() {
  const [file] = await openFiles({ accept: '.py,.FCMacro,.js,.mjs,.txt' });
  if (!file) return;
  await python.runSource(file.name, file.text(), { path: file.path ?? null });
}

function macroEdit() {
  python.openEditor();
}

// ───────────────────────── workbenches

function setWorkbench(id, { quiet = false } = {}) {
  const wb = workbench(id) ?? workbenchList()[0];
  if (!wb) return;
  state.workbench = wb.id;
  if (!quiet) updateSettings({ lastWorkbench: wb.id }, { quiet: true });
  renderMenubar();
  renderToolbar();
  renderStatus();
  if (!quiet) notify('info', tr(`워크벤치: ${wb.ko}`, `Workbench: ${wb.en}`));
}

function workbenchMenu(context = {}) {
  const anchor = context.anchor ?? anchorBelow(root.querySelector('[data-workbench-picker]') ?? root.querySelector('#toolbar'));
  const handlers = {};
  const items = workbenchList().map((wb) => { handlers[`custom:wb:${wb.id}`] = () => setWorkbench(wb.id); return { id: `custom:wb:${wb.id}`, label: L() === 'ko' ? wb.ko : wb.en, icon: wb.icon, checked: wb.id === state.workbench }; });
  return showMenu(items, anchor, 'workbench', { handlers, header: { icon: 'workbench', title: tr('워크벤치', 'Workbench') } });
}

const currentWorkbench = () => workbench(state.workbench) ?? workbenchList()[0] ?? { toolbars: [], menus: [] };

// ───────────────────────── commands

function commandEnabled(id) {
  const c = command(id);
  if (!c) return false;
  try { return c.enabled ? Boolean(c.enabled(api)) : true; } catch { return false; }
}

function commandChecked(id) {
  const c = command(id);
  try { return c?.checked ? Boolean(c.checked(api)) : undefined; } catch { return undefined; }
}

function commandTip(id) {
  const c = command(id);
  if (!c) return id;
  const tip = commandTipText(c, L());
  return `${commandLabel(c, L())}${c.key ? ` (${keyLabel(c.key)})` : ''}${tip ? ` — ${tip}` : ''}`;
}

async function run(id, context = {}) {
  const c = command(id);
  if (!c) return undefined;
  if (!commandEnabled(id)) return undefined;
  popups.hideMenu?.();
  try {
    const recorded = !id.startsWith('std.') && !id.startsWith('view.') && !id.startsWith('macro.') && !id.startsWith('help.') && !id.startsWith('window.') && !id.startsWith('sk') && !id.startsWith('py.');
    if (recorded) macroLine(`await app.run(${JSON.stringify(id)});`);
    const pyAt = state.macro?.py.length ?? -1;
    const out = await c.run(api, context);
    // Python: a command that made an object is recorded as the object (addObject), any other as runCommand.
    if (recorded && state.macro && state.macro.py.length === pyAt) state.macro.py.push(pyCommand(id));
    renderToolbarState();
    return out;
  } catch (error) {
    showError('error.command', error, id);
    return undefined;
  }
}

// ───────────────────────── shell

const TITLE_PANEL_TOGGLES = ['view.leftPanel', 'view.bottomPanel', 'view.rightPanel'];

function renderShell() {
  root.innerHTML = `
    <div class="app-bg" aria-hidden="true"><canvas class="anim-bg"></canvas><div class="image-bg"></div></div>
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <aside id="left-panel" class="side-panel"></aside>
      <div class="splitter vertical panel-split" data-split="left" role="separator" aria-orientation="vertical"></div>
      <section id="center">
        <div id="tabs"></div>
        <div id="center-body">
          <div id="view-host" class="view-host cad-view-host"><div id="view-tabs" class="view-tabs"></div><div id="viewport-host" class="viewport-host"></div><div id="sheet-host" class="sheet-host" hidden></div></div>
          <div id="start-page" hidden></div>
          <div class="drop-overlay" aria-hidden="true"><div>${icon('drop')}<span></span></div></div>
        </div>
        <div class="splitter horizontal bottom-split" data-split="bottom" role="separator" aria-orientation="horizontal"></div>
        <section id="bottom-panel"></section>
      </section>
      <div class="splitter vertical panel-split" data-split="right" role="separator" aria-orientation="vertical"></div>
      <aside id="right-panel" class="side-panel"></aside>
    </main>
    <footer id="statusbar" role="status"></footer>
    <div id="notice" class="notice" role="status" aria-live="polite"></div>
    ${desktop ? `<div class="resize-grip" data-resize-grip title="${escapeHtml(tr('창 크기 바꾸기', 'Resize'))}" role="separator">${icon('grip')}</div>` : `<div class="resize-grip static" aria-hidden="true">${icon('grip')}</div>`}
    <div id="tutorial-layer"></div>`;
}

const menuDefs = () => [...STD_MENUS.before, ...(currentWorkbench().menus ?? []), ...STD_MENUS.after];

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  if (!menubar) return;
  const onStart = state.showStart || !activeTab();
  const home = `<button class="menubar-item menubar-home ${onStart ? 'current' : ''}" data-home title="${escapeHtml(tr('시작 화면 (Ctrl+Shift+H)', 'Start page (Ctrl+Shift+H)'))}" aria-pressed="${onStart}">${icon('home')}<span>${escapeHtml(tr('홈', 'Home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  const brand = `<div class="app-brand" data-window-drag title="MyOpenCAD v${escapeHtml(VERSION)}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyOpenCAD</span><span class="app-brand-version" data-window-drag>v${escapeHtml(state.info?.version ?? VERSION)}</span></div>`;
  const project = `<span class="app-brand-project" data-window-drag><span class="app-brand-project-name" data-window-drag></span><span class="app-brand-dirty" data-window-drag>●</span></span>`;
  const panels = `<div class="title-panel-toggles" role="group">${TITLE_PANEL_TOGGLES.map((id) => `<button class="tool-button title-toggle" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(commandLabel(command(id), L()))}">${icon(command(id).icon)}</button>`).join('')}</div>`;
  const button = (id, glyph, ko, en) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${escapeHtml(tr(ko, en))}" aria-label="${escapeHtml(tr(ko, en))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', '최소화', 'Minimize')}${state.maximized ? button('maximize', 'winRestore', '이전 크기로', 'Restore') : button('maximize', 'winMaximize', '최대화', 'Maximize')}${button('close', 'winClose', '닫기', 'Close')}</div>` : '';
  menubar.innerHTML = brand + home + menuDefs().map((m) => `<button class="menubar-item ${state.openMenu === m.id ? 'open' : ''}" data-menu="${m.id}" role="menuitem" aria-haspopup="true" title="${escapeHtml(L() === 'ko' ? m.ko : m.en)}">${icon(m.icon ?? 'menu')}<span>${escapeHtml(L() === 'ko' ? m.ko : m.en)}</span></button>`).join('')
    + `${project}<div class="menubar-drag" data-window-drag></div>${panels}${controls}`;
  renderTitleProject();
}

function renderTitleProject() {
  const box = root.querySelector('.app-brand-project');
  if (!box) return;
  const tab = state.showStart ? null : activeTab();
  box.classList.toggle('empty', !tab);
  box.classList.toggle('dirty', Boolean(tab?.dirty));
  box.querySelector('.app-brand-project-name').textContent = tab ? docName(tab) : '';
  box.title = tab ? `${tab.path ?? docName(tab)}${tab.dirty ? tr(' (수정됨)', ' (modified)') : ''}` : '';
}

function windowButton(id) {
  if (!desktop) return;
  if (id === 'minimize') appWindow.minimize().catch(() => {});
  else if (id === 'maximize') appWindow.toggleMaximize().catch(() => {});
  else if (id === 'close') appWindow.close().catch(() => {});
}

async function trackMaximized() {
  if (!desktop) return;
  const update = async () => {
    const maximized = await appWindow.isMaximized().catch(() => false);
    if (maximized !== state.maximized) { state.maximized = maximized; renderMenubar(); }
  };
  await update();
  appWindow.onResized(() => update()).catch(() => {});
  const mark = (key) => { try { globalThis.localStorage?.setItem(key, String(Date.now())); } catch { /* private mode */ } };
  for (const type of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(type, () => mark('myopencad.main.input'), { capture: true, passive: true });
  window.addEventListener('focus', () => mark('myopencad.main.focus'));
}

/** A toolbar item: a command button, a flyout (the last used command of a group + ▾), or a separator. */
function toolItem(item, key) {
  if (item === '-') return '<span class="tool-sep small" aria-hidden="true"></span>';
  if (typeof item === 'object' && item.flyout) {
    const current = state.flyoutPick[key] && item.flyout.includes(state.flyoutPick[key]) ? state.flyoutPick[key] : item.flyout[0];
    const c = command(current);
    if (!c) return '';
    return `<span class="split-button flyout" data-flyout="${escapeHtml(key)}"><button class="tool-button" data-command="${current}" title="${escapeHtml(commandTip(current))}" aria-label="${escapeHtml(commandLabel(c, L()))}">${icon(c.icon)}</button><button class="tool-button split-arrow" data-flyout-open="${escapeHtml(key)}" title="${escapeHtml(L() === 'ko' ? item.ko : item.en)}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
  }
  const c = command(item);
  if (!c) return '';
  const glyph = item === 'std.language' ? switchFlag(L()) : icon(c.icon);
  return `<button class="tool-button" data-command="${item}" title="${escapeHtml(commandTip(item))}" aria-label="${escapeHtml(commandLabel(c, L()))}">${glyph}</button>`;
}

const flyouts = new Map();

/** A toolbar the user has not hidden (View › Toolbars). */
const shownBar = (tb) => !(state.settings.hiddenToolbars ?? []).includes(tb.id);

/** Toolbars of the user's own (Tools › Customize › Toolbars): shown in every workbench, after its own. */
function customToolbars() {
  return (state.settings.customToolbars ?? []).map((t) => ({ id: t.id, ko: t.name, en: t.name, custom: true, items: t.items.filter((id) => COMMANDS.has(id)) })).filter((t) => t.items.length);
}

function renderToolbar() {
  const toolbar = root.querySelector('#toolbar');
  if (!toolbar) return;
  flyouts.clear();
  const group = (tb) => {
    const items = tb.items.map((it, i) => { const key = `${tb.id}:${i}`; if (typeof it === 'object' && it.flyout) flyouts.set(key, it); return toolItem(it, key); }).join('');
    return `<div class="tool-group" data-toolbar="${escapeHtml(tb.id)}" title="${escapeHtml(L() === 'ko' ? tb.ko : tb.en)}">${items}</div>`;
  };
  const wb = currentWorkbench();
  const picker = `<button class="tool-button tool-labeled workbench-picker" data-workbench-picker data-command="std.workbench" title="${escapeHtml(tr('워크벤치 바꾸기', 'Switch workbench'))}" aria-haspopup="true">${icon(wb.icon ?? 'workbench')}<span>${escapeHtml(L() === 'ko' ? wb.ko ?? '' : wb.en ?? '')}</span>${icon('chevronDown', 'icon tiny')}</button>`;
  toolbar.innerHTML = `<div class="toolbar-inner cad-toolbar">
    <div class="toolbar-row">
      <div class="toolbar-left">${STD_TOOLBARS.filter(shownBar).map(group).join('<span class="tool-sep" aria-hidden="true"></span>')}<span class="tool-sep" aria-hidden="true"></span>${picker}</div>
      <span class="grow"></span>
      ${shownBar({ id: 'std.right' }) ? `<div class="toolbar-right tool-group" data-toolbar="std.right">${STD_RIGHT.map((id) => toolItem(id, id)).join('')}</div>` : ''}
    </div>
    <div class="toolbar-row wb-row">${[...(wb.toolbars ?? []), ...customToolbars()].filter(shownBar).map(group).join('<span class="tool-sep" aria-hidden="true"></span>')}</div>
  </div>`;
  renderToolbarState();
  updateMinimumWidth();
}

function renderToolbarState() {
  for (const el of root.querySelectorAll('#toolbar [data-command], #menubar [data-command]')) {
    const id = el.dataset.command;
    el.disabled = !commandEnabled(id);
    const checked = commandChecked(id);
    el.classList.toggle('active', Boolean(checked));
    if (checked !== undefined) el.setAttribute('aria-pressed', String(Boolean(checked)));
  }
}

function rowNeed(row) {
  if (!row) return 0;
  const style = getComputedStyle(row);
  const kids = [...row.children].filter((el) => getComputedStyle(el).display !== 'none' && !el.hidden);
  const sum = kids.reduce((total, el) => {
    const s = getComputedStyle(el);
    const grows = parseFloat(s.flexGrow) > 0;
    // getBoundingClientRect: the fractional width (offsetWidth rounds, and the roundings of a long row add up).
    const width = grows ? parseFloat(s.minWidth) || 0 : Math.max(el.getBoundingClientRect().width, el.scrollWidth);
    return total + width + (parseFloat(s.marginLeft) || 0) + (parseFloat(s.marginRight) || 0);
  }, 0);
  const gap = parseFloat(style.columnGap) || 0;
  return sum + gap * Math.max(0, kids.length - 1) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
}

/** The window is never narrower than the title row or the first toolbar row (the workbench row wraps by toolbar). */
function updateMinimumWidth() {
  requestAnimationFrame(() => {
    const toolbar = root.querySelector('#toolbar');
    if (!toolbar) return;
    const style = getComputedStyle(toolbar);
    const pad = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
    const first = rowNeed(root.querySelector('.toolbar-row')) + pad;
    const widestGroup = Math.max(0, ...[...root.querySelectorAll('.wb-row .tool-group')].map((g) => g.scrollWidth)) + pad + 16;
    const width = Math.ceil(Math.max(rowNeed(root.querySelector('#menubar')), first, widestGroup, 1000));
    if (Math.abs(width - state.minWidth) < 1) return;
    state.minWidth = width;
    document.documentElement.style.setProperty('--min-width', `${width}px`);
    native.setMinimumSize(width, 640).catch(() => {});
  });
}

// ── document tabs

function renderTabs() {
  renderTitleProject();
  const tabs = root.querySelector('#tabs');
  if (!tabs) return;
  tabs.hidden = !state.docs.length || state.showStart;
  if (tabs.hidden) { tabs.innerHTML = ''; return; }
  const scroll = tabs.querySelector('.tab-strip')?.scrollLeft ?? 0;
  tabs.innerHTML = `<div class="tab-strip"><div class="tab-list" role="tablist">${state.docs.map((d) => `<div class="tab ${d.id === state.active ? 'active' : ''}" role="tab" aria-selected="${d.id === state.active}" data-doc-tab="${d.id}" title="${escapeHtml(d.path ?? docName(d))}">${icon('document')}<span class="tab-name">${escapeHtml(docName(d))}${d.dirty ? ' ●' : ''}</span><button class="tab-close" data-doc-close="${d.id}" title="${escapeHtml(tr('닫기', 'Close'))}" aria-label="${escapeHtml(tr('닫기', 'Close'))}">${icon('close')}</button></div>`).join('')}</div></div>
    <button class="tab-add" data-command="std.new" title="${escapeHtml(commandTip('std.new'))}">${icon('plus')}</button>
    <div class="tab-nav"><button class="tab-scroll" data-tab-scroll="-1" title="${escapeHtml(tr('왼쪽', 'Left'))}">${icon('chevronLeft')}</button><button class="tab-scroll" data-tab-scroll="1" title="${escapeHtml(tr('오른쪽', 'Right'))}">${icon('chevronRight')}</button></div>`;
  const strip = tabs.querySelector('.tab-strip');
  strip.scrollLeft = scroll;
  updateTabNav();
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

function cycleDoc(step) {
  if (state.docs.length < 2) return;
  const i = state.docs.findIndex((d) => d.id === state.active);
  activate(state.docs[(i + step + state.docs.length) % state.docs.length].id);
}

// ── left panel: Model / Tasks

function renderLeft() {
  const panel = root.querySelector('#left-panel');
  if (!panel) return;
  if (!state.settings.showLeftPanel) {
    panel.innerHTML = `<div class="panel-rail"><button class="rail-button expand panel-fold" data-command="view.leftPanel" title="${escapeHtml(tr('왼쪽 패널 펼치기', 'Expand the left panel'))}">${icon('panelLeft')}</button><div class="rail-title">${icon('tree')}<span>${escapeHtml(tr('모델', 'Model'))}</span></div></div>`;
    return;
  }
  const tabs = `<div class="panel-tabs" role="tablist">
    <button class="panel-tab ${state.leftTab === 'model' ? 'active' : ''}" data-left-tab="model" role="tab">${icon('tree')}<span>${escapeHtml(tr('모델', 'Model'))}</span></button>
    <button class="panel-tab ${state.leftTab === 'tasks' ? 'active' : ''}" data-left-tab="tasks" role="tab">${icon('task')}<span>${escapeHtml(tr('작업', 'Tasks'))}</span>${state.task || state.editing ? '<i class="tab-dot"></i>' : ''}</button>
    <span class="grow"></span>
    <button class="icon-button panel-fold" data-command="view.leftPanel" title="${escapeHtml(tr('접기', 'Collapse'))}">${icon('panelLeft')}</button>
  </div>`;
  let body;
  if (state.leftTab === 'tasks') body = `<div class="task-panel">${taskBodyHtml()}</div>`;
  else {
    const doc = currentDoc();
    body = `<div class="tree-tools"><input type="search" class="tree-search" data-tree-search placeholder="${escapeHtml(tr('찾기…', 'Search…'))}" value="${escapeHtml(state.treeFilter)}" /><button class="icon-button" data-tree-expand="1" title="${escapeHtml(tr('모두 펼치기', 'Expand all'))}">${icon('expandAll')}</button><button class="icon-button" data-tree-expand="0" title="${escapeHtml(tr('모두 접기', 'Collapse all'))}">${icon('collapseAll')}</button></div>
      <div class="tree-scroll" id="tree-host">${treeHtml(doc, { expanded: state.expanded, selected: new Set(selectedObjects()), L: L(), activeBody: doc?.meta.activeBody, filter: state.treeFilter, editing: state.editing?.name })}</div>`;
  }
  const focused = document.activeElement?.matches?.('[data-tree-search]');
  const pos = focused ? document.activeElement.selectionStart : 0;
  panel.innerHTML = `<div class="panel-head-tabs">${tabs}</div><div class="panel-body">${body}</div>`;
  if (focused) { const input = panel.querySelector('[data-tree-search]'); input?.focus(); input?.setSelectionRange(pos, pos); }
}

function renderTree() {
  if (state.leftTab !== 'model') return renderLeft();
  const host = root.querySelector('#tree-host');
  if (!host) return renderLeft();
  const doc = currentDoc();
  const scroll = host.scrollTop;
  host.innerHTML = treeHtml(doc, { expanded: state.expanded, selected: new Set(selectedObjects()), L: L(), activeBody: doc?.meta.activeBody, filter: state.treeFilter, editing: state.editing?.name });
  // View › Tree view actions › All documents: the other open documents follow the active one. Their rows carry
  // data-otree-* (not data-tree-*), so the active document's handlers leave them alone; a click activates one.
  if (state.settings.treeAllDocs && doc) {
    for (const tab of state.docs) {
      if (tab.doc === doc) continue;
      const html = treeHtml(tab.doc, { expanded: state.expanded, selected: new Set(), L: L(), activeBody: tab.doc.meta.activeBody, filter: state.treeFilter }).replaceAll('data-tree-', 'data-otree-').replace('tree-doc current', 'tree-doc');
      host.insertAdjacentHTML('beforeend', `<div class="tree-other-doc" data-tree-other-tab="${escapeHtml(String(tab.id))}">${html}</div>`);
    }
  }
  host.scrollTop = scroll;
  return undefined;
}

function taskBodyHtml() {
  const doc = currentDoc();
  const u = doc?.meta.unitSystem ?? 'mm';
  // A form asked by a sketch command (insert knot, move, layer …) shows over the sketch panel until it is answered.
  if (state.editing?.mode === 'sketch' && state.task?.kind !== 'form') return sketchTaskHtml();
  if (state.task) return formHtml(state.task.form, state.task.values, { L: L(), unitSystem: u, doc });
  // No list of commands here: the workbench toolbar already shows them (a second copy only crowded the window).
  return `<div class="task-idle"><p>${icon('task')}<span>${escapeHtml(tr('진행 중인 작업이 없습니다. 툴바에서 명령을 고르면 그 입력 칸이 여기에 나옵니다.', 'No task is running. Pick a command on the toolbar and its inputs show here.'))}</span></p></div>`;
}

function sketchTaskHtml() {
  const ed = state.editing.editor;
  const obj = currentDoc()?.get(state.editing.name);
  let status = { dof: ed.dof ?? 0 };
  try { status = analyse(ed.sketch); } catch { /* keep */ }
  const st = status.over ? ['over', tr('과구속', 'Over-constrained')] : status.dof === 0 ? ['defined', tr('완전 구속', 'Fully constrained')] : ['under', tr(`자유도 ${status.dof}`, `${status.dof} degrees of freedom`)];
  const cons = ed.sketch.constraints ?? [];
  const consRows = cons.map((c) => `<div class="sk-con ${c.driven ? 'driven' : ''}"><span class="sk-con-type">${escapeHtml(constraintName(c.type, L()))}</span>${c.value != null ? `<span class="sk-con-value">${escapeHtml(c.type === 'angle' ? `${Number(Number(c.value).toFixed(3))}°` : `${Number((Number(c.value) / unitFactor()).toFixed(3))} ${unitName()}`)}</span>` : ''}${c.name ? `<span class="muted">${escapeHtml(c.name)}</span>` : ''}<span class="grow"></span>${c.value != null ? `<button class="icon-button" data-sk-con-edit="${escapeHtml(c.id)}" title="${escapeHtml(tr('값 바꾸기', 'Change value'))}">${icon('edit')}</button>` : ''}<button class="icon-button" data-sk-con-del="${escapeHtml(c.id)}" title="${escapeHtml(tr('지우기', 'Delete'))}">${icon('trash')}</button></div>`).join('');
  const sel = ed.selection.map((id) => byId(ed.sketch, id)).filter(Boolean);
  return `<div class="task-box">
    <div class="task-title">${icon('sketch')}<b>${escapeHtml(obj?.label ?? '')}</b></div>
    <div class="sk-status ${st[0]}">${icon(st[0] === 'defined' ? 'check' : st[0] === 'over' ? 'warning' : 'info')}<span>${escapeHtml(st[1])}</span></div>
    <div class="sk-tool"><span class="muted">${escapeHtml(tr('도구', 'Tool'))}</span><b>${escapeHtml(sketchToolName(ed.tool, L()) ?? (commandLabel(command(`sk.${ed.tool}`), L()) || ed.tool))}</b></div>
    ${sel.length ? `<div class="sk-sel"><span class="muted">${escapeHtml(tr('선택', 'Selected'))}</span> ${sel.map((e) => escapeHtml(elementName(e.type, L()))).join(', ')}</div>` : ''}
    <h4 class="task-heading">${escapeHtml(tr(`구속 (${cons.length})`, `Constraints (${cons.length})`))}</h4>
    <div class="sk-cons">${consRows || `<p class="muted">${escapeHtml(tr('구속이 없습니다.', 'No constraints.'))}</p>`}</div>
    <div class="task-buttons"><button class="button" data-sketch-cancel>${icon('close')}<span>${escapeHtml(tr('버리기', 'Discard'))}</span></button><button class="button primary" data-sketch-close>${icon('check')}<span>${escapeHtml(tr('닫기', 'Close'))}</span></button></div>
  </div>`;
}

// ── right panel: properties

function renderProps() {
  const panel = root.querySelector('#right-panel');
  if (!panel) return;
  if (!state.settings.showRightPanel) {
    panel.innerHTML = `<div class="panel-rail"><button class="rail-button expand panel-fold" data-command="view.rightPanel" title="${escapeHtml(tr('오른쪽 패널 펼치기', 'Expand the right panel'))}">${icon('panelRight')}</button><div class="rail-title">${icon('table')}<span>${escapeHtml(tr('속성', 'Properties'))}</span></div></div>`;
    return;
  }
  const doc = currentDoc();
  const focus = document.activeElement?.closest?.('#right-panel') ? document.activeElement : null;
  if (focus && (focus.tagName === 'INPUT' || focus.tagName === 'SELECT')) return; // do not rebuild under the cursor
  panel.innerHTML = `<div class="panel-head"><span>${icon('table')}<b>${escapeHtml(tr('속성', 'Properties'))}</b></span><span class="grow"></span><button class="icon-button panel-fold" data-command="view.rightPanel" title="${escapeHtml(tr('접기', 'Collapse'))}">${icon('panelRight')}</button></div>
    <div class="panel-body props-body">${propertiesHtml(doc, selectedObjects(), { tab: state.rightTab, L: L(), collapsed: state.collapsedGroups, unitSystem: doc?.meta.unitSystem ?? 'mm' })}</div>`;
}

function commitProp(input) {
  const doc = currentDoc();
  if (!doc) return;
  const name = input.dataset.obj;
  const key = input.dataset.key;
  const scope = input.dataset.scope;
  const obj = doc.get(name);
  if (!obj) return;
  const def = propDef(obj.type, key);
  if (!def) return;
  const current = scope === 'view' ? obj.view[key] : obj.props[key];
  const read = readPropInput(input, def, current);
  if (read.error !== undefined) { notify('error', tr(`값이 올바르지 않습니다: ${read.error}`, `Not a valid value: ${read.error}`)); renderProps(); return; }
  const names = selectedObjects().filter((n) => doc.get(n)?.type === obj.type);
  try {
    doc.transact(`set ${key}`, () => {
      for (const n of names.length ? names : [name]) {
        if (scope === 'view') doc.setView(n, key, read.value);
        else if (read.kind === 'expr') doc.setExpression(n, key, read.value);
        else if (read.kind === 'clearExpr') doc.setExpression(n, key, null);
        else { if (doc.get(n).expr?.[key]) doc.setExpression(n, key, null); doc.setProp(n, key, read.value); }
      }
    });
  } catch (error) { notify('error', error.message); }
  if (scope === 'view') syncScene(); else scheduleRecompute(0);
  macroLine(scope === 'view' ? `app.doc().setView(${JSON.stringify(name)}, ${JSON.stringify(key)}, ${JSON.stringify(read.value)});` : `app.doc().setProp(${JSON.stringify(name)}, ${JSON.stringify(key)}, ${JSON.stringify(read.value)});`,
    read.kind === 'expr' || read.kind === 'clearExpr'
      ? `App.ActiveDocument.getObject(${JSON.stringify(name)}).setExpression(${JSON.stringify(key)}, ${read.kind === 'expr' ? JSON.stringify(String(read.value)) : 'None'})\nApp.ActiveDocument.recompute()`
      : pySetProp(obj.type, name, key, read.value, { view: scope === 'view' }));
  input.blur();
  renderProps();
}

/** "Use selection" on a link property: the selected objects (or sub-elements) become its value. */
function setLinkFromSelection(name, key) {
  const doc = currentDoc();
  const obj = doc?.get(name);
  const def = propDef(obj?.type, key);
  if (!def) return;
  const others = state.selection.filter((s) => s.obj !== name);
  let value;
  if (def.kind === 'link') value = others[0]?.obj ?? null;
  else if (def.kind === 'linkList') value = [...new Set(others.map((s) => s.obj))];
  else {
    const grouped = new Map();
    for (const s of others) { if (!grouped.has(s.obj)) grouped.set(s.obj, []); if (s.sub) grouped.get(s.obj).push(s.sub); }
    const list = [...grouped].map(([o, subs]) => ({ obj: o, subs }));
    value = def.kind === 'linkSub' ? list[0] ?? null : list;
  }
  doc.transact(`set ${key}`, () => doc.setProp(name, key, value));
  scheduleRecompute(0);
}

// ── bottom panel: Report / Console

function renderBottom() {
  const panel = root.querySelector('#bottom-panel');
  if (!panel) return;
  if (!state.settings.showBottomPanel) { panel.innerHTML = ''; return; }
  // Typing in the console survives a redraw (a script that changes the document redraws the window).
  const typing = document.activeElement?.matches?.('[data-console-input]') && panel.contains(document.activeElement);
  queueMicrotask(() => { if (typing) { const el = panel.querySelector('[data-console-input]'); el?.focus(); if (el) el.selectionStart = el.selectionEnd = el.value.length; } });
  panel.innerHTML = `<div class="panel-tabs bottom-tabs" role="tablist">
      <button class="panel-tab ${state.bottomTab === 'report' ? 'active' : ''}" data-bottom-tab="report">${icon('report')}<span>${escapeHtml(tr('보고서', 'Report view'))}</span></button>
      <button class="panel-tab ${state.bottomTab === 'console' ? 'active' : ''}" data-bottom-tab="console">${icon('console')}<span>${escapeHtml(tr('콘솔', 'Console'))}</span></button>
      <span class="grow"></span>
      <button class="icon-button" data-report-clear title="${escapeHtml(tr('지우기', 'Clear'))}">${icon('clearHistory')}</button>
      <button class="icon-button panel-fold" data-command="view.bottomPanel" title="${escapeHtml(tr('닫기', 'Close'))}">${icon('panelBottom')}</button>
    </div>
    <div class="bottom-body">${state.bottomTab === 'console' ? consoleHtml() : '<div class="report-list" id="report-list"></div>'}</div>`;
  renderReport();
}

function consoleHtml() {
  // JavaScript or Python (the language switch at the left of the input line; src/py/app-python.js).
  if (python) return python.consoleHtml();
  return `<div class="console"><div class="report-list console-out" id="report-list"></div><div class="console-line"><span class="console-prompt">&gt;&gt;&gt;</span><input class="console-input" data-console-input spellcheck="false" autocomplete="off" placeholder="${escapeHtml(tr("JavaScript — 예: app.create('part.box') · doc.list() · R.makeSphere(5)", "JavaScript — e.g. app.create('part.box') · doc.list() · R.makeSphere(5)"))}" /></div></div>`;
}

function renderReport() {
  const list = root.querySelector('#report-list');
  if (!list) return;
  const items = state.bottomTab === 'console' ? state.report.filter((r) => ['input', 'result', 'error'].includes(r.kind) || r.console) : state.report;
  list.innerHTML = items.slice(-400).map((r) => `<div class="report-row ${r.kind}"><span class="report-time">${r.time.toLocaleTimeString(timeLocale(), { hour12: false })}</span><span class="report-text">${escapeHtml(r.text)}</span></div>`).join('');
  list.scrollTop = list.scrollHeight;
}

// ── status bar

function renderStatus() {
  applyGuides(); // the document's unit may have changed
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const doc = currentDoc();
  const items = [];
  items.push(`<span class="status-item busy" id="status-busy" ${state.busy ? '' : 'hidden'}>${icon('spinner')}<span>${escapeHtml(tr('작업 중…', 'Working…'))}</span></span>`);
  if (doc) {
    items.push(`<span class="status-item">${icon('cube')}<span>${escapeHtml(tr(`객체 ${doc.list().length}개`, `${doc.list().length} objects`))}</span></span>`);
    if (state.selection.length) items.push(`<span class="status-item">${icon('selectAll')}<span>${escapeHtml(state.selection.map((s) => `${doc.get(s.obj)?.label ?? s.obj}${s.sub ? `.${s.sub}` : ''}`).join(', ').slice(0, 80))}</span></span>`);
    const errors = [...doc.state.values()].filter((s) => s === 'error').length;
    if (errors) items.push(`<button class="status-item error-count" data-bottom-tab="report">${icon('warning')}<span>${escapeHtml(tr(`오류 ${errors}`, `${errors} errors`))}</span></button>`);
    if (state.editing) {
      let st = null; try { st = analyse(state.editing.editor.sketch); } catch { /* none */ }
      items.push(`<span class="status-item warn">${icon('sketch')}<span>${escapeHtml(tr('스케치 편집', 'Sketch'))}${st ? ` · ${st.over ? tr('과구속', 'over-constrained') : st.dof === 0 ? tr('완전 구속', 'fully constrained') : tr(`자유도 ${st.dof}`, `DOF ${st.dof}`)}` : ''}</span></span>`);
    }
    if (state.section) items.push(`<button class="status-item" data-command="view.section" title="${escapeHtml(tr('눌러서 단면 보기 끄기', 'Click to turn the clipping plane off'))}">${icon('section')}<span>${escapeHtml(tr('단면 보기', 'Clipping plane'))}</span></button>`);
    items.push('<span class="status-item presel" id="status-presel"></span>');
    items.push('<span class="grow"></span>');
    items.push(`<button class="status-item" data-command="tools.units" title="${escapeHtml(commandTip('tools.units'))}">${icon('units')}<span>${escapeHtml(unitName())}</span></button>`);
  } else items.push('<span class="grow"></span>');
  const wb = currentWorkbench();
  items.push(`<button class="status-item" data-command="std.workbench">${icon(wb.icon ?? 'workbench')}<span>${escapeHtml(L() === 'ko' ? wb.ko ?? '' : wb.en ?? '')}</span></button>`);
  items.push(`<span class="status-item">${icon('palette')}<span>${escapeHtml(themeName(state.settings.theme, L()))}</span></span>`);
  if (state.settings.statusClock) items.push(`<span class="status-item clock">${icon('clock')}<span id="status-clock">${escapeHtml(new Date().toLocaleTimeString(timeLocale(), { hour: '2-digit', minute: '2-digit' }))}</span></span>`);
  bar.innerHTML = items.join('');
}

// ── center views: the 3D view, then a tab for each open spreadsheet

let sheetView = null;

function openSheetView(name) {
  const tab = activeTab();
  if (!tab || !tab.doc.get(name)) return;
  tab.views ??= [];
  if (!tab.views.includes(name)) tab.views.push(name);
  tab.center = name;
  renderCenter();
}

function closeSheetView(name) {
  const tab = activeTab();
  if (!tab) return;
  tab.views = (tab.views ?? []).filter((n) => n !== name);
  if (tab.center === name) tab.center = null;
  renderCenter();
}

function renderCenter() {
  const tab = activeTab();
  const doc = currentDoc();
  const bar = root.querySelector('#view-tabs');
  if (!bar) return;
  if (tab) tab.views = (tab.views ?? []).filter((n) => doc?.get(n));
  const views = tab?.views ?? [];
  const center = tab?.center && views.includes(tab.center) ? tab.center : null;
  bar.hidden = !views.length;
  bar.innerHTML = views.length ? `<button class="view-tab ${center ? '' : 'active'}" data-view-tab="">${icon('cube')}<span>${escapeHtml(tr('3D 보기', '3D view'))}</span></button>${views.map((n) => `<span class="view-tab ${center === n ? 'active' : ''}" data-view-tab="${escapeHtml(n)}">${icon(typeOf(doc.get(n).type)?.icon ?? 'table')}<span>${escapeHtml(doc.get(n).label)}</span><button class="tab-close" data-view-close="${escapeHtml(n)}" title="${escapeHtml(tr('닫기', 'Close'))}">${icon('close')}</button></span>`).join('')}` : '';
  const sheetHost = root.querySelector('#sheet-host');
  const vpHost = root.querySelector('#viewport-host');
  if (center) {
    if (!sheetView || sheetView.name !== center || sheetView.docRef !== doc) {
      sheetView?.destroy();
      sheetHost.innerHTML = '';
      const centerDef = typeOf(doc.get(center)?.type);
      // A type may bring its own centre view class (centerClass: the Render workbench's result tab).
      sheetView = new (centerDef?.centerClass ?? (centerDef?.centerView === 'schedule' ? ScheduleView : centerDef?.kind === 'page' ? PageView : SheetView))(sheetHost, { app: api, name: center });
      sheetView.docRef = doc;
    }
    sheetHost.hidden = false;
    vpHost.hidden = true;
  } else {
    sheetView?.destroy();
    sheetView = null;
    sheetHost.innerHTML = '';
    sheetHost.hidden = true;
    vpHost.hidden = false;
    viewport?.resize();
  }
}

function renderPanels() {
  renderTabs();
  renderLeft();
  renderProps();
  renderStatus();
  renderToolbarState();
}

function bottomHeight() {
  const max = Math.max(PANEL_MIN.bottom, Math.round((root.querySelector('#center')?.clientHeight ?? 600) * BOTTOM_MAX_SHARE));
  return Math.max(PANEL_MIN.bottom, Math.min(max, state.settings.bottomHeight));
}

function renderAll() {
  root.classList.toggle('no-status', !state.settings.showStatusBar);
  root.classList.toggle('no-left', !state.settings.showLeftPanel);
  root.classList.toggle('no-right', !state.settings.showRightPanel);
  root.classList.toggle('no-bottom', !state.settings.showBottomPanel);
  // Panels floating over the 3D view (View › Panels › Overlay …), see-through and letting clicks through.
  const overlay = state.settings.overlay ?? {};
  for (const k of ['left', 'right', 'bottom', 'top']) root.classList.toggle(`overlay-${k}`, Boolean(overlay[k]));
  root.classList.toggle('overlay-transparent', Boolean(overlay.transparent));
  root.classList.toggle('overlay-mouse-through', Boolean(overlay.mouseThrough));
  root.style.setProperty('--menubar-height', `${root.querySelector('#menubar')?.offsetHeight ?? 0}px`);
  root.style.setProperty('--bottom-height', `${bottomHeight()}px`);
  root.style.setProperty('--left-width', `${state.settings.leftWidth}px`);
  root.style.setProperty('--right-width', `${state.settings.rightWidth}px`);
  root.style.setProperty('--zoom', String(state.settings.zoom / 100));
  const onStart = state.showStart || !activeTab();
  root.classList.toggle('on-start', onStart);
  root.querySelector('#start-page').hidden = !onStart;
  root.querySelector('#view-host').hidden = onStart;
  if (onStart) renderStartPage();
  renderMenubar();
  if (renderAll.lang !== L() || renderAll.wb !== state.workbench) { renderAll.lang = L(); renderAll.wb = state.workbench; renderToolbar(); } else renderToolbarState();
  renderTabs();
  renderCenter();
  renderLeft();
  renderProps();
  renderBottom();
  renderStatus();
  updateBackgroundState();
  if (!onStart) viewport?.resize();
}

// ───────────────────────── start page

let startCards = null;
let stopFillRows = null;
let startBackground = null;
let appBackground = null;
let startBackgroundChangedAt = Date.now();

/** Settings the start page shows only as a state of what is already there (the picked background tile, the
 *  slider values, the check box, the interval) or that do not show in its HTML at all (the theme). */
const START_LIVE_SETTINGS = { animation: '', backgroundKind: '', animationSpeed: 0, startCardOpacity: 0, animationRandom: false, animationInterval: 0, showStartPage: false };
let startStructure = null;

/** The start page with those settings left out: when only they changed, the page is updated in place. */
function startStructureKey() {
  // A reset card layout (no saved layout) needs the board laid out again.
  return `${state.settings.startLayout ? 'saved' : 'auto'}\n${startPageHtml(Object.create(api, { settings: { value: () => ({ ...state.settings, ...START_LIVE_SETTINGS }) } }))}`;
}

/**
 * Updates the start page in place after a background, slider or theme change: no new HTML, so nothing moves
 * (a rebuild laid the cards out again, the page jumped up and back and blinked).
 */
function patchStartPage(host) {
  const s = state.settings;
  for (const tile of host.querySelectorAll('[data-start="animation"]')) {
    const on = tile.dataset.value === s.animation && s.backgroundKind === 'animated';
    tile.classList.toggle('active', on);
    tile.classList.toggle('on', on);
    tile.setAttribute('aria-checked', String(tile.dataset.value === s.animation));
  }
  for (const [selector, value] of [['[data-start-opacity]', s.startCardOpacity], ['[data-start-speed]', s.animationSpeed]]) {
    const input = host.querySelector(selector);
    if (input && Number(input.value) !== Number(value)) input.value = String(value);
    if (input) showSliderValue(input);
  }
  host.querySelector('.start-inner')?.style.setProperty('--start-card-alpha', `${s.startCardOpacity}%`);
  const random = host.querySelector('[data-start-random]');
  if (random) random.checked = Boolean(s.animationRandom);
  const interval = host.querySelector('[data-start-interval]');
  if (interval && interval.value !== String(s.animationInterval)) interval.value = String(s.animationInterval);
  const toggle = host.querySelector('[data-start-toggle]');
  if (toggle) toggle.checked = Boolean(s.showStartPage);
  if (startBackground) {
    startBackground.setKind(s.animation);
    if (s.backgroundKind === 'animated') startBackground.start(); else { startBackground.stop(); startBackground.draw(); }
  }
  host.querySelector('.start-bg')?.classList.toggle('static', s.backgroundKind !== 'animated');
  host.querySelector('.start-scroll')?.style.setProperty('--start-image', state.backgroundUrl && s.backgroundKind === 'image' ? `url("${state.backgroundUrl}")` : 'none');
  host.classList.toggle('with-image', Boolean(state.backgroundUrl) && s.backgroundKind === 'image');
}

function renderStartPage() {
  const host = root.querySelector('#start-page');
  const structure = startStructureKey();
  if (structure === startStructure && host.querySelector('.start-scroll')) return patchStartPage(host);
  startStructure = structure;
  const scrollTop = host.querySelector('.start-scroll')?.scrollTop ?? 0;
  startCards?.destroy();
  stopFillRows?.();
  host.innerHTML = startPageHtml(api);
  startCards = startBoard(host.querySelector('.start-board'), {
    saved: state.settings.startLayout,
    reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    onSave: (layout) => { state.settings.startLayout = layout; storeSettings(globalThis.localStorage, state.settings); },
  });
  // Tile grids with every row full (no holes at the end of a row), at any card width.
  stopFillRows = fillRows(host, { '.start-actions': 150, '.template-grid': 190, '.sample-tiles': 190, '.bg-grid': 132 });
  // Same place after a background or theme change: the board lays its cards out over the next frames, and until
  // it has its full height the scroll position is cut short (the page jumped up). Put it back until it holds.
  const scroller = host.querySelector('.start-scroll');
  scroller.scrollTop = scrollTop;
  const until = performance.now() + 600;
  const hold = () => {
    if (!scroller.isConnected || scroller.dataset.userScrolled) return;
    if (Math.abs(scroller.scrollTop - scrollTop) > 1) scroller.scrollTop = scrollTop;
    if (performance.now() < until) requestAnimationFrame(hold);
  };
  if (scrollTop) {
    // A wheel or a drag by the user wins over the restore.
    for (const type of ['wheel', 'pointerdown', 'keydown']) scroller.addEventListener(type, () => { scroller.dataset.userScrolled = '1'; }, { once: true, passive: true });
    requestAnimationFrame(hold);
  }
  const canvas = host.querySelector('.start-bg');
  startBackground?.destroy();
  startBackground = new AnimatedBackground(canvas, { colors: backgroundColors, speed: () => state.settings.animationSpeed / 100, kind: state.settings.animation, vivid: true });
  if (state.settings.backgroundKind === 'animated') startBackground.start(); else startBackground.draw();
  canvas.classList.toggle('static', state.settings.backgroundKind !== 'animated');
  host.querySelector('.start-scroll').style.setProperty('--start-image', state.backgroundUrl && state.settings.backgroundKind === 'image' ? `url("${state.backgroundUrl}")` : 'none');
  host.classList.toggle('with-image', Boolean(state.backgroundUrl) && state.settings.backgroundKind === 'image');
}

function showStartPage(show = true) {
  if (show && state.editing) leaveSketch(true);
  if (!show && !activeTab()) { newDocument(); return; }
  state.showStart = show;
  if (!show) { mountViewport(); syncScene(); }
  renderAll();
}

async function onStartAction(target) {
  const value = target.dataset.value;
  switch (target.dataset.start) {
    case 'new': return newDocument();
    case 'new-wb': { newDocument(); return setWorkbench(value); }
    case 'open': return openWithDialog();
    case 'import': return importWithDialog();
    case 'new-template': return openTemplateWithDialog();
    case 'new-macro': return run('macro.edit');
    case 'addons': return run('tools.addonManager');
    case 'command-search': return run('tools.commandSearch');
    case 'open-recent': return openRecent(value);
    case 'remove-recent': state.recent = removeRecent(state.recent, value); storeRecent(globalThis.localStorage, state.recent); return renderStartPage();
    case 'clear-recent': state.recent = []; storeRecent(globalThis.localStorage, []); return renderStartPage();
    case 'open-folder': return openWithDialog(value);
    case 'remove-folder': state.recentDirs = removeRecent(state.recentDirs, value); storeRecentDirs(globalThis.localStorage, state.recentDirs); return renderStartPage();
    case 'clear-folders': state.recentDirs = []; storeRecentDirs(globalThis.localStorage, []); return renderStartPage();
    case 'sample': return openSample(value);
    case 'arrange': return startCards?.arrange();
    case 'theme-settings': return popups.open('settings', { tab: 'appearance' });
    case 'start-settings': return popups.open('settings', { tab: 'start' });
    case 'settings': return openSettings();
    case 'language': return toggleLanguage();
    case 'about': return popups.open('about');
    case 'exit': return exitApp();
    case 'help-menu': { const m = STD_MENUS.after.find((x) => x.id === 'help'); return showMenu(menuItems(m.items), anchorBelow(target), 'help'); }
    case 'tutorial': return startTutorial();
    case 'guide': return openDocWindow('guide');
    case 'tutorial-doc': return openDocWindow('tutorial');
    case 'animation': updateSettings({ animation: value, backgroundKind: 'animated' }); return undefined;
    case 'shuffle': return shuffleBackground();
    case 'background-image': return chooseBackground();
    default: return undefined;
  }
}

async function openRecent(path) {
  if (!desktop) { notify('info', tr('웹에서는 최근 파일을 다시 고르세요.', 'In the browser, choose the file again.')); return openWithDialog(); }
  const [exists] = await native.pathsExist([path]);
  if (!exists) { state.recent = removeRecent(state.recent, path); storeRecent(globalThis.localStorage, state.recent); notify('warning', tr(`파일이 없습니다: ${path}`, `The file is gone: ${path}`)); renderAll(); return null; }
  return openPath(path);
}

function showRecent() { return popups.open('recent', {}); }

// ── backgrounds

function backgroundColors() {
  const theme = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme);
  return { bg: theme.colors.bg, accent: theme.colors.accent, text: theme.colors.text, dark: theme.dark, danger: '#e5484d' };
}

function updateBackgroundState() {
  const s = state.settings;
  const layer = root.querySelector('.app-bg');
  if (!layer) return;
  if (!appBackground) appBackground = new AnimatedBackground(layer.querySelector('.anim-bg'), { colors: backgroundColors, speed: () => s.animationSpeed / 100, kind: s.animation });
  appBackground.speed = () => state.settings.animationSpeed / 100;
  appBackground.setKind(s.animation);
  startBackground?.setKind(s.animation);
  const showStart = state.showStart || !activeTab();
  layer.classList.toggle('animated', false);
  appBackground.stop();
  if (showStart && startBackground) { if (s.backgroundKind === 'animated') startBackground.start(); else { startBackground.stop(); startBackground.draw(); } }
  else startBackground?.stop();
}

function rotateStartBackground() {
  startBackgroundChangedAt = Date.now();
  const others = ANIMATIONS.filter((k) => k !== state.settings.animation);
  updateSettings({ animation: others[Math.floor(Math.random() * others.length)] }, { quiet: true });
  startBackground?.setKind(state.settings.animation);
}

function tickStartBackground() {
  const s = state.settings;
  const showing = (state.showStart || !activeTab()) && s.backgroundKind === 'animated' && s.animationInterval > 0 && !document.hidden && !tutorial?.state?.().active;
  if (!showing) { startBackgroundChangedAt = Date.now(); return; }
  if (Date.now() - startBackgroundChangedAt >= s.animationInterval * 1000) rotateStartBackground();
}

function shuffleBackground() {
  const next = (startBackground ?? appBackground)?.shuffle() ?? 'aurora';
  updateSettings({ animation: next, backgroundKind: 'animated' });
}

async function loadBackground() {
  try { state.backgroundUrl = await native.backgroundUrl(state.settings); } catch { state.backgroundUrl = null; }
  updateBackgroundState();
  if (state.showStart || !activeTab()) renderStartPage();
}

async function chooseBackground() {
  try {
    if (desktop) {
      const path = await native.chooseImage(state.settings.lastDirectory);
      if (!path) return;
      const stored = await native.importBackground(path, `op-${Date.now()}`);
      updateSettings({ backgroundImage: stored, backgroundName: baseName(path), backgroundKind: 'image' });
    } else {
      const [file] = await native.pickWithInput('image/*');
      if (!file) return;
      await native.storeWebBackground(file);
      updateSettings({ backgroundImage: `web:${file.name}:${Date.now()}`, backgroundName: file.name, backgroundKind: 'image' });
    }
    await loadBackground();
  } catch (error) { showError('error.background', error); }
}

async function removeBackground() {
  await native.clearBackground();
  state.backgroundUrl = null;
  updateSettings({ backgroundImage: null, backgroundName: '', backgroundKind: state.settings.backgroundKind === 'image' ? 'animated' : 'none' });
}

// ───────────────────────── settings, theme, language

function updateSettings(patch, { quiet = false } = {}) {
  const previous = state.settings;
  state.settings = { ...state.settings, ...patch };
  storeSettings(globalThis.localStorage, state.settings);
  if (quiet) return;
  applySettings(previous);
}

function applySettings(previous = {}) {
  const s = state.settings;
  const theme = resolveTheme(s.theme, prefersDark(), s.customTheme);
  document.documentElement.classList.toggle('vp-plain', Boolean(s.bimPlainBackground));
  applyTheme(theme);
  applyFont(s);
  native.setWindowTheme(theme.dark);
  if (s.language !== getLanguage()) {
    setLanguage(s.language);
    native.setBackendLanguage(s.language);
    for (const tab of state.docs) tab.doc.language = s.language;
    api.addons?.relabel?.();
  }
  if (s.backgroundImage !== previous.backgroundImage) loadBackground();
  if (s.keyOverrides !== previous.keyOverrides) applyKeyOverrides();
  if (viewport) {
    if (s.theme !== previous.theme || s.customTheme !== previous.customTheme) { viewport.applyTheme(); viewport.requestRender(); }
    if (s.displayStyle !== previous.displayStyle) viewport.setStyle(s.displayStyle ?? 'shadedEdges');
    if (s.perspectiveView !== previous.perspectiveView) viewport.setProjection?.(!s.perspectiveView);
    if (s.meshQuality !== previous.meshQuality && scene) { scene.quality = s.meshQuality ?? 'normal'; syncScene(); }
  }
  applyGuides();
  renderAll();
  updateMinimumWidth();
}

function toggleLanguage() { updateSettings({ language: L() === 'ko' ? 'en' : 'ko' }); }
function togglePanel(key) { updateSettings({ [key]: !state.settings[key] }); }
function toggleSetting(key) { updateSettings({ [key]: !(state.settings[key] ?? true) }); }

function openSettings(tab = 'general') { return popups.open('settings', { tab }); }

function openThemePicker(anchor) {
  const element = root.querySelector('[data-command="std.theme"]');
  const current = state.settings.theme;
  const handlers = {
    'custom:theme-custom': () => updateSettings({ theme: CUSTOM }),
    'custom:theme-custom-settings': () => popups.open('settings', { tab: 'appearance', themeGroup: 'custom' }),
    'custom:theme-system': () => updateSettings({ theme: SYSTEM }),
  };
  const themeItems = (list) => list.map((theme) => { handlers[`custom:theme:${theme.id}`] = () => updateSettings({ theme: theme.id }); return { id: `custom:theme:${theme.id}`, label: themeName(theme.id, L()), swatch: theme.swatch, checked: current === theme.id }; });
  const custom = resolveTheme(CUSTOM, prefersDark(), state.settings.customTheme);
  const group = (key, glyph, title, children) => ({ id: `grid:${key}`, grid: true, columns: 2, label: title, icon: glyph, items: children });
  const items = [
    { id: 'custom:theme-custom', label: tr('사용자 정의 테마', 'Custom theme'), swatch: custom.swatch, checked: current === CUSTOM },
    { ...extraItem('theme.customize', L()), id: 'custom:theme-custom-settings' },
    { separator: true },
    { id: 'custom:theme-system', label: themeName(SYSTEM, L()), icon: MENU_EXTRAS['theme.system'].icon, checked: current === SYSTEM },
    group('themesDark', 'moon', tr(`어두운 테마 (${DARK_THEMES.length})`, `Dark themes (${DARK_THEMES.length})`), themeItems(DARK_THEMES)),
    group('themesLight', 'sun', tr(`밝은 테마 (${LIGHT_THEMES.length})`, `Light themes (${LIGHT_THEMES.length})`), themeItems(LIGHT_THEMES)),
  ];
  return showMenu(items, anchor ?? anchorBelow(element ?? root.querySelector('#toolbar')), 'theme', { handlers, header: { icon: 'palette', title: tr('테마', 'Theme') } });
}

// ───────────────────────── menus

const screenOffset = { x: 0, y: 0, measured: false };
window.addEventListener('pointermove', (event) => {
  if (!event.isTrusted) return;
  screenOffset.x = event.screenX - event.clientX;
  screenOffset.y = event.screenY - event.clientY;
  screenOffset.measured = true;
}, { passive: true });

function toScreen(x, y) {
  if (popups.useFrames) return { x: window.screenX + x, y: window.screenY + y };
  if (!screenOffset.measured) {
    const border = Math.max(0, (window.outerWidth - window.innerWidth) / 2);
    screenOffset.x = window.screenX + border;
    screenOffset.y = window.screenY + Math.max(0, window.outerHeight - window.innerHeight - border);
  }
  return { x: screenOffset.x + x, y: screenOffset.y + y };
}

function anchorBelow(element) {
  const rect = element.getBoundingClientRect();
  const point = toScreen(rect.left, rect.bottom + 2);
  return { ...point, flipY: toScreen(rect.left, rect.top - 2).y };
}

function menuItems(ids) {
  return ids.map((id) => {
    if (id === '-') return { separator: true };
    if (typeof id === 'object' && id.sub) {
      return { id: `submenu:${id.sub.en}`, label: L() === 'ko' ? id.sub.ko : id.sub.en, icon: groupIcon(id.sub.icon), submenu: true, children: menuItems(id.sub.items), disabled: !id.sub.items.some((x) => x !== '-' && (typeof x === 'object' || commandEnabled(x))) };
    }
    if (typeof id === 'object' && id.flyout) return { id: `submenu:${id.en}`, label: L() === 'ko' ? id.ko : id.en, icon: groupIcon(id.icon), submenu: true, children: menuItems(id.flyout) };
    const c = command(id);
    if (!c) return null;
    return { id, label: commandLabel(c, L()), icon: c.icon, shortcut: c.key ? keyLabel(c.key) : '', disabled: !commandEnabled(id), checked: commandChecked(id) };
  }).filter(Boolean);
}

async function showMenu(items, anchor, name = 'context', context = {}) {
  state.openMenu = name;
  renderMenubar();
  const header = context.header ?? { icon: 'cube', title: 'MyOpenCAD' };
  const result = await popups.open('menu', { items, name, header }, { anchor });
  if (state.openMenu === name) { state.openMenu = null; renderMenubar(); }
  const id = result?.id;
  if (!id || id.startsWith('submenu:')) return undefined;
  if (id.startsWith('custom:')) return context.handlers?.[id]?.();
  return run(id, context);
}

function openMenubarMenu(id) {
  const element = root.querySelector(`[data-menu="${id}"]`);
  const m = menuDefs().find((x) => x.id === id);
  if (!element || !m) return undefined;
  return showMenu(menuItems(m.items), anchorBelow(element), id, { header: { icon: m.icon ?? 'menu', title: L() === 'ko' ? m.ko : m.en } });
}

function openFlyout(key, element) {
  const fl = flyouts.get(key);
  if (!fl) return undefined;
  const handlers = {};
  const items = fl.flyout.map((id) => { const c = command(id); if (!c) return null; handlers[`custom:fly:${id}`] = () => { state.flyoutPick[key] = id; renderToolbar(); return run(id); }; return { id: `custom:fly:${id}`, label: commandLabel(c, L()), icon: c.icon, shortcut: c.key ? keyLabel(c.key) : '', disabled: !commandEnabled(id) }; }).filter(Boolean);
  return showMenu(items, anchorBelow(element), 'flyout', { handlers, header: { icon: groupIcon(fl.icon ?? 'menu'), title: L() === 'ko' ? fl.ko : fl.en } });
}

function viewportContextMenu(hit, event) {
  const item = pickToSelection(hit);
  if (item && !state.selection.some((s) => s.obj === item.obj && s.sub === item.sub)) select([item]);
  const point = toScreen(event.clientX, event.clientY);
  const anchor = { x: point.x + 1, y: point.y + 1, flipY: point.y };
  if (state.editing) {
    return showMenu(menuItems(['sk.line', 'sk.rect', 'sk.circle', 'sk.centerArc', '-', 'sk.dimension', 'skc.coincident', 'skc.horizontal', 'skc.vertical', 'skc.equal', '-', 'sk.construction', 'std.delete', '-', 'sketch.leave']), anchor, 'context', { header: { icon: 'sketch', title: tr('스케치', 'Sketch') } });
  }
  const ids = state.selection.length
    ? ['view.fitSelection', 'view.toggleVisibility', 'view.isolate', 'view.showAll', '-', 'std.rename', 'std.placement', 'tools.colorPick', 'tools.measure', 'tools.massProps', '-', 'std.copy', 'std.duplicate', 'std.delete', '-', 'std.recompute']
    : ['view.fit', { sub: { ko: '표준 보기', en: 'Standard views', icon: 'viewIso', items: ['view.iso', 'view.front', 'view.top', 'view.right', 'view.rear', 'view.bottom', 'view.left'] } }, { sub: { ko: '표시 방식', en: 'Draw style', icon: 'styleShadedEdges', items: ['view.style.shadedEdges', 'view.style.shaded', 'view.style.hiddenRemoved', 'view.style.hiddenVisible', 'view.style.wireframe'] } }, 'view.perspective', '-', 'view.showAll', 'std.paste', 'std.selectAll', '-', 'std.screenshot'];
  return showMenu(menuItems(ids), anchor, 'context', { header: { icon: 'cube', title: item ? currentDoc()?.get(item.obj)?.label ?? '' : tr('3D 보기', '3D view') } });
}

/** The model tree's menu for an object (a sketch opens to edit it; its type may add commands). */
function objectMenu(name) {
  const doc = currentDoc();
  const obj = doc?.get(name);
  if (!obj) return null;
  if (!selectedObjects().includes(name)) select([{ obj: name, sub: '' }]);
  const def = typeOf(obj.type);
  const extra = (def?.contextMenu?.(obj, doc, L()) ?? []).map((x) => x.command ?? null).filter(Boolean);
  return {
    header: { icon: def?.icon ?? 'cube', title: obj.label },
    entries: [
      obj.type === 'sketch' ? 'sketch.edit' : { x: 'obj.open', run: () => openObject(name) },
      { x: 'obj.task', run: () => openTask(name) },
      ...extra,
      '-', 'view.toggleVisibility', 'view.isolate', 'view.fitSelection',
      '-', 'std.rename', 'std.placement', 'std.expression', 'tools.colorPick',
      '-', 'std.cut', 'std.copy', 'std.paste', 'std.duplicate', 'std.delete',
      '-', { x: 'obj.touch', run: () => { doc.touch(name); scheduleRecompute(0); } }, 'tools.dependency',
    ],
  };
}

function renameDocTab(d) {
  return popups.open('prompt', { title: tr('문서 이름', 'Document name'), label: tr('이름', 'Name'), value: d.doc.label }).then((r) => { if (r?.value) { d.doc.label = r.value; if (!d.path) d.name = r.value; markDirty(d); renderAll(); } });
}

let lastCopiedText = '';
/** What the context menus (ui/context-menus.js) may use of the window. */
const menuContext = {
  tr, L, state, desktop, menuItems, run,
  // A browser may refuse the system clipboard to a page (no focus, no permission): text copied here is also
  // kept here, so pasting it still works; only text from other programs then needs Ctrl+V.
  copyText: async (text) => {
    lastCopiedText = String(text ?? '');
    try { await native.clipboardWrite(lastCopiedText); } catch (error) { if (desktop) { showError('error.clipboard', error); return; } }
    notify('info', tr('복사했습니다', 'Copied'));
  },
  readText: async () => {
    try { return await native.clipboardRead(); } catch (error) {
      if (desktop) { showError('error.clipboard', error); return ''; }
      if (!lastCopiedText) notify('warning', tr('브라우저가 클립보드 읽기를 막았습니다. Ctrl+V로 붙여 넣으세요.', 'The browser did not allow reading the clipboard. Paste with Ctrl+V.'));
      return lastCopiedText;
    }
  },
  clearReport: () => { state.report = []; renderReport(); },
  clearConsole: () => { state.report = state.report.filter((r) => !(['input', 'result', 'error'].includes(r.kind) || r.console)); renderReport(); },
  saveLog: (text) => saveFile(`MyOpenCAD-log-${new Date().toISOString().slice(0, 10)}.txt`, text, 'text/plain', 'txt'),
  expandAll: () => { expandEverything(); renderTree(); },
  collapseAll: () => { state.expanded.clear(); renderTree(); },
  expandGroups: () => { state.collapsedGroups.clear(); renderProps(); },
  collapseGroups: () => { for (const g of root.querySelectorAll('[data-prop-group]')) state.collapsedGroups.add(g.dataset.propGroup); renderProps(); },
  centerView: () => (root.querySelector('#sheet-host')?.hidden ? null : sheetView),
  objectLabel: (name) => currentDoc()?.get(name)?.label ?? null,
  back3d: () => { const tab = activeTab(); if (tab) tab.center = null; renderCenter(); },
  closeView: (name) => closeSheetView(name),
  windowButton: (id) => windowButton(id),
  openMenubarMenu: (id) => openMenubarMenu(id),
  flyoutEntries: (key) => ['-', ...(flyouts.get(key)?.flyout ?? [])],
  commandIcon: (id) => command(id)?.icon ?? null,
  commandName: (id) => (command(id) ? commandLabel(command(id), L()) : null),
  activate: (id) => activate(id),
  docName: (tab) => docName(tab),
  renameDoc: (tab) => renameDocTab(tab),
  reveal: (path) => native.openExternal(directoryOf(path)).catch((error) => showError('error.open', error)),
  openFolder: (path) => native.openExternal(path).catch((error) => showError('error.open', error)),
  closeTabs: async (tabs) => { for (const tab of [...tabs]) if (!(await closeDoc(tab))) return; },
  objectMenu: (name) => objectMenu(name),
  startAction: (kind, value = '') => onStartAction({ dataset: { start: kind, value }, getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 0, right: 0, width: 0, height: 0 }) }),
};

/** Shows the context menu for a right click at `event` (true when one opened). */
function openContextMenu(event, target = event.target) {
  const spec = contextMenuFor(target, menuContext);
  if (!spec) return false;
  const { items, handlers } = buildMenu(spec.entries, menuContext);
  if (!items.length) return false;
  const point = toScreen(event.clientX, event.clientY);
  showMenu(items, { x: point.x + 1, y: point.y + 1, flipY: point.y }, 'context', { handlers, header: spec.header });
  return true;
}

// ───────────────────────── other windows

async function openDocWindow(kind) {
  const info = DOC_KINDS[kind];
  if (!info) return undefined;
  popups.hideMenu?.();
  const url = `${location.pathname}?viewer=${kind}&lang=${L() === 'en' ? 'en' : 'ko'}`;
  // During the guided tour the document is a frame in this page (the tour points at it and closes it).
  if (popups.inline) { popups.openDocFrame(kind, url); return undefined; }
  // Web: a browser window of its own (not a tab), the size of the desktop document window.
  if (!desktop) {
    const features = `popup=yes,width=${info.width ?? 1100},height=${info.height ?? 800},left=${Math.max(0, (screen.availWidth - (info.width ?? 1100)) / 2)},top=${Math.max(0, (screen.availHeight - (info.height ?? 800)) / 2)}`;
    globalThis.open(url, `myopencad-${docLabel(kind)}`, features)?.focus?.();
    return undefined;
  }
  const dark = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme).dark;
  try { await native.invoke('open_doc_window', { kind, title: docWindowTitle(t(info.title)), width: info.width, height: info.height, dark }); } catch (error) { showError('error.docWindow', error); }
  return undefined;
}

let tutorial = null;
async function startTutorial(options = {}) {
  tutorial ??= new Tutorial(api, root.querySelector('#tutorial-layer'));
  updateSettings({ tutorialOffered: true }, { quiet: true });
  await tutorial.start(options);
}

async function exitApp() {
  if (desktop) return appWindow.close();
  return undefined;
}

async function printDoc() {
  if (sheetView?.print) return sheetView.print();
  if (!viewport) return;
  const image = viewport.captureUrl(1600, 1100);
  const tab = activeTab();
  popups.open('print', { title: docName(tab), image, imageWidth: 1600, imageHeight: 1100, setup: {} });
}

async function saveScreenshot() {
  if (!viewport) return;
  const url = viewport.captureUrl(Math.max(800, viewport.width * 2), Math.max(600, viewport.height * 2));
  const b64 = url.split(',')[1];
  const bin = atob(b64); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  await saveFile(`${stemOf(docName(activeTab()))}.png`, bytes, 'image/png', 'png');
}

async function exportPdf() {
  if (!viewport) return;
  const { pdfFromJpegs } = await import('./export/files.js');
  const canvas = document.createElement('canvas');
  const img = new Image();
  img.src = viewport.captureUrl(1754, 1240);
  await img.decode();
  canvas.width = img.width; canvas.height = img.height;
  const g = canvas.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); g.drawImage(img, 0, 0);
  const jpeg = canvas.toDataURL('image/jpeg', 0.92);
  const pdf = pdfFromJpegs([{ dataUrl: jpeg, width: img.width, height: img.height }]);
  await saveFile(`${stemOf(docName(activeTab()))}.pdf`, pdf, 'application/pdf', 'pdf');
}

function documentInfo() {
  const doc = currentDoc();
  if (!doc) return;
  state.selection = [];
  state.rightTab = 'data';
  if (!state.settings.showRightPanel) updateSettings({ showRightPanel: true }); else renderProps();
}

// ───────────────────────── commands search

async function commandSearch() {
  const v = await popups.open('prompt', { title: tr('명령 찾기', 'Command search'), label: tr('명령 이름', 'Command name'), value: '', icon: 'search' });
  const q = String(v?.value ?? '').trim().toLowerCase();
  if (!q) return;
  const hits = [...COMMANDS.values()].filter((c) => [c.ko, c.en, c.id].some((s) => String(s ?? '').toLowerCase().includes(q))).slice(0, 30);
  if (!hits.length) { notify('info', tr('찾은 명령이 없습니다.', 'No command found.')); return; }
  const tb = root.querySelector('#toolbar');
  showMenu(menuItems(hits.map((c) => c.id)), anchorBelow(tb), 'search', { header: { icon: 'search', title: q } });
}

// ───────────────────────── the API (commands, workbenches, scripts, the tutorial)

const api = {
  state,
  t,
  version: () => state.info?.version ?? VERSION,
  settings: settingsOf,
  language: () => L(),
  lang: () => L(),
  R: () => rep(),
  kernel: ensureKernel,
  // documents and objects
  hasDoc: () => Boolean(currentDoc()),
  doc: () => currentDoc(),
  activeTab,
  docCount: () => state.docs.length,
  create,
  recompute,
  openSample,
  closeDoc,
  editSketch,
  leaveSketch,
  finishTask,
  transact: (label, fn) => { const d = currentDoc(); if (!d) return undefined; const out = d.transact(label, fn); scheduleRecompute(0); return out; },
  hasShape: (name) => Boolean(currentDoc()?.results.get(name)?.shape),
  result: (name) => currentDoc()?.results.get(name) ?? null,
  // selection
  selection: () => state.selection,
  selectedObjects,
  select: (list) => select((list ?? []).map((s) => (typeof s === 'string' ? { obj: s, sub: '' } : { sub: '', ...s }))),
  selectionLink: (kind) => {
    const s = state.selection.filter((x) => (kind ? new RegExp(`^${kind}\\d+$`).test(x.sub ?? '') : x.sub));
    if (!s.length) return null;
    const obj = s[0].obj;
    return { obj, subs: s.filter((x) => x.obj === obj).map((x) => x.sub) };
  },
  // UI
  notify,
  report: (text, kind, extra) => report(text, kind, extra),
  prompt: (p) => popups.open('prompt', p).then((r) => r?.value ?? null),
  ask,
  form,
  openTask,
  openFiles,
  saveFile,
  openSheet: (name) => openSheetView(name),
  /** The view open in the middle instead of the 3D view (a spreadsheet, a chart, a picture …), or null. */
  centerView: () => sheetView,
  /** Points picked with the mouse on the model (objects: only these; Esc cancels): → [{ obj, sub, point }] or null. */
  pickModelPoints: pickPoints,
  // Draft: points picked with the mouse on the working plane, snapped (src/view/draft-tool.js).
  viewTool: null,
  pickPoints: (options) => pickDraftPoints(api, options),
  openPage: (name) => api.pageView?.open?.(name) ?? openTask(name),
  pageView: { open: (name) => { openSheetView(name); return name; } },
  editText: async (name, prop) => {
    const doc = currentDoc(); const obj = doc?.get(name);
    if (!obj) return null;
    const v = await form({ ko: '글 편집', en: 'Edit text', icon: 'edit', fields: [{ key: 'text', kind: 'text', rows: 18, ko: prop, en: prop, value: obj.props[prop] ?? '' }] });
    if (v) { doc.transact(`set ${prop}`, () => doc.setProp(name, prop, v.text)); scheduleRecompute(0); }
    return v?.text ?? null;
  },
  run,
  runScript,
  // sketches
  newSketch, editSketch, leaveSketch,
  /**
   * A sketch for scripts and recorded macros: addGeometry({ type: 'line', p1, p2 } | { type: 'circle', center,
   * radius } | { type: 'arc', center, radius, a0, a1 } | { type: 'point', p }) → index; addConstraint(type, ...args)
   * with the Python Sketcher numbering (geometry index, position 1 start / 2 end / 3 centre).
   */
  sketch: (name) => {
    const doc = currentDoc();
    if (!doc?.get(name)) throw new Error(tr(`스케치가 없습니다: ${name}`, `No sketch ${name}`));
    const { ops, idOf } = python.host;
    const id = idOf(doc);
    return {
      addGeometry: (geo, construction = false) => ops['sketch.addGeometry']({ id, name, geos: [{ ...geo, construction: Boolean(construction || geo.construction) }] })[0] ?? -1,
      addConstraint: (type, ...args) => ops['sketch.addConstraint']({ id, name, list: [{ type, args }] })[0],
      info: () => ops['sketch.info']({ id, name }),
    };
  },
  isEditingSketch: () => Boolean(state.editing?.editor),
  sketchTool: () => state.editing?.editor?.tool ?? null,
  setSketchTool: (tool) => { const ed = sketchEditor(); if (!ed) return; ed.setTool(tool); renderToolbarState(); renderLeft(); },
  sketchCanRelate: () => Boolean(sketchEditor()),
  sketchRelate,
  sketchCanDimension: () => Boolean(sketchEditor()),
  sketchDimension,
  sketchToggleConstruction: () => { const ed = sketchEditor(); ed?.toggleConstruction(); ed?.render(); renderLeft(); },
  sketchOffset: async () => { const ed = sketchEditor(); if (!ed) return; const r = await popups.open('prompt', { title: tr('오프셋', 'Offset'), label: `${tr('거리', 'Distance')} (${unitName()})`, value: '2' }); const d = Number(r?.value); if (Number.isFinite(d) && d) ed.offsetSelection(d * unitFactor()); },
  sketchMirror: () => sketchEditor()?.mirrorSelection(),
  sketchPattern: async (kind) => {
    const ed = sketchEditor(); if (!ed) return;
    const v = await form({ ko: kind === 'linear' ? '직선 배열' : '원형 배열', en: kind === 'linear' ? 'Rectangular array' : 'Polar array', icon: kind === 'linear' ? 'skArray' : 'skPolarArray', fields: kind === 'linear'
      ? [{ key: 'count', kind: 'int', ko: '개수', en: 'Count', value: 3, min: 2 }, { key: 'dx', kind: 'length', ko: 'X 간격', en: 'X spacing', value: 10 }, { key: 'dy', kind: 'length', ko: 'Y 간격', en: 'Y spacing', value: 0 }]
      : [{ key: 'count', kind: 'int', ko: '개수', en: 'Count', value: 6, min: 2 }, { key: 'angle', kind: 'angle', ko: '전체 각', en: 'Total angle', value: 360 }] });
    if (v) { ed.patternSelection(kind === 'linear' ? 'linear' : 'circular', v); ed.render(); }
  },
  sketchSectionView: () => Boolean(state.section),
  toggleSketchSection: () => toggleSection(),
  /** The open sketch editor (src/view/sketcher.js) or null; sketchEdited(label) re-solves, keeps an undo step and redraws. */
  sketchEditor: () => sketchEditor(), updateSettings: (patch) => updateSettings(patch, { quiet: true }), showReport: () => showBottom('report'),
  sketchEdited: (label = 'op.sketch.edit') => { const ed = sketchEditor(); if (!ed) return; ed.solve(); ed.commit(label); renderToolbarState(); renderLeft(); },
  viewSketch: () => { const ed = sketchEditor(); if (ed) viewport.setView(null, { frameOf: ed.frame, fit: true }); },
  validateSketch,
  // part helpers
  simpleCopy: async () => {
    const doc = currentDoc(); const R = await ensureKernel();
    const made = [];
    for (const n of selectedObjects()) {
      const r = doc.results.get(n);
      if (!r?.shape) continue;
      const { brepText } = await import('./core/geom.js');
      const obj = doc.addObject('part.feature', { label: `${doc.get(n).label} (copy)`, props: { Brep: brepText(R, r.shape) } });
      made.push(obj.name);
    }
    if (made.length) { select(made.map((n) => ({ obj: n, sub: '' }))); scheduleRecompute(0); }
  },
  checkGeometry: async () => {
    const doc = currentDoc(); const R = await ensureKernel();
    const { isValidShape, topologyCounts } = await import('./core/geom.js');
    for (const n of selectedObjects()) {
      const r = doc.results.get(n);
      if (!r?.shape) { report(`${doc.get(n).label}: ${tr('모양 없음', 'no shape')}`, 'warning'); continue; }
      const ok = isValidShape(R, r.shape);
      const c = topologyCounts?.(r.shape) ?? {};
      report(`${doc.get(n).label}: ${ok ? tr('올바름', 'valid') : tr('문제 있음', 'INVALID')} · ${Object.entries(c).map(([k, v]) => `${k} ${v}`).join(', ')}`, ok ? 'log' : 'error');
    }
    showBottom('report');
  },
  // std command targets
  newDocument, openWithDialog, showRecent, importWithDialog, exportWithDialog,
  save: () => save(), saveAs: (o) => saveAs(o), saveAll, revert,
  closeActive: () => closeDoc(activeTab()), closeAll,
  print: printDoc, exportPdf, saveScreenshot, documentInfo,
  exit: exitApp,
  canUndo: () => Boolean(currentDoc()?.canUndo), canRedo: () => Boolean(currentDoc()?.canRedo), undo, redo,
  copySelection, paste, canPaste: () => Boolean(sketchEditor() ? state.sketchClip : state.clipboard), duplicate, deleteSelection, renameSelected,
  selectAll: () => select((currentDoc()?.list() ?? []).filter((o) => o.view.Visibility !== false).map((o) => ({ obj: o.name, sub: '' }))),
  editPlacement, editExpression, openSettings,
  setView: (name) => { if (viewport) viewport.setView(name, { fit: true }); },
  fitAll: () => viewport?.zoomToFit(null, true),
  fitSelection: () => {
    const doc = currentDoc();
    const boxes = selectedObjects().map((n) => doc.shapeInfo(n)?.BoundBox).filter(Boolean);
    if (!boxes.length || !viewport) return;
    const b = boxes.reduce((a, x) => ({ XMin: Math.min(a.XMin, x.XMin), YMin: Math.min(a.YMin, x.YMin), ZMin: Math.min(a.ZMin, x.ZMin), XMax: Math.max(a.XMax, x.XMax), YMax: Math.max(a.YMax, x.YMax), ZMax: Math.max(a.ZMax, x.ZMax) }));
    viewport.zoomToFit({ min: [b.XMin, b.YMin, b.ZMin], max: [b.XMax, b.YMax, b.ZMax] }, true);
  },
  zoomBy: (f) => viewport?.zoomBy(f),
  togglePerspective: () => updateSettings({ perspectiveView: !state.settings.perspectiveView }),
  setDisplayStyle: (style) => updateSettings({ displayStyle: style }),
  toggleVisibility: () => toggleVisibility(),
  setVisibility,
  showAll: () => { const d = currentDoc(); d.transact('show all', () => { for (const o of d.list()) d.setView(o.name, 'Visibility', true); }); syncScene(); renderTree(); },
  isolate,
  sectionOn: () => state.section,
  toggleSection: () => toggleSection(),
  /** Sets the section (clipping) state: { normal, offset } or null; the View menu, toolbar and status follow it. */
  setSection: (section) => setSection(section),
  togglePanel, toggleSetting,
  showStartPage,
  measure, massProperties, chooseUnits, dependencyReport, objectListReport, pickColor,
  focusConsole: () => { showBottom('console'); setTimeout(() => root.querySelector('[data-console-input]')?.focus(), 30); },
  commandSearch,
  macroRecord, macroStop, macroRun, macroEdit, macroRecording: () => Boolean(state.macro),
  cycleDoc, newWindow: () => native.invoke('new_window', {}).catch(() => notify('info', tr('새 창은 데스크톱 앱에서 열립니다.', 'New windows open in the desktop app.'))),
  openDocWindow, startTutorial, shortcutReport, openAbout: () => popups.open('about'),
  openThemePicker: () => openThemePicker(), toggleLanguage, workbenchMenu, setWorkbench, workbench: () => state.workbench,
  // common commands (src/wb/std-more.js)
  safeMode: () => SAFE_MODE,
  showMenu, menuItems, toScreen, renderTree, revealInTree, scrollTreeToSelection, openObject, scheduleRecompute,
  pickToSelection, selectionToHit, refreshSelectionBoxes,
  selectionBack: () => stepSelection(-1), selectionForward: () => stepSelection(1),
  canSelectionBack: () => selHistory.back.length > 0, canSelectionForward: () => selHistory.forward.length > 0,
  appWindow: () => appWindow,
  toolbarList: () => [...STD_TOOLBARS, { id: 'std.right', ko: '테마·언어·설정', en: 'Theme, language, settings' }, ...(currentWorkbench().toolbars ?? []), ...customToolbars()],
  applyKeyOverrides: () => applyKeyOverrides(),
  renderToolbarState: () => renderToolbarState(),
  openFilesWith: openFiles,
  /** Part › Selection filter: 'vertex' | 'edge' | 'face' | null. */
  selectionFilter: () => state.selFilter ?? null,
  setSelectionFilter: (kind) => { state.selFilter = ['vertex', 'edge', 'face'].includes(kind) ? kind : null; viewport?.setHover?.(null); renderToolbarState(); renderStatus(); return state.selFilter; },
  /** Opens a document from its data (a .myocad text) as a new tab. */
  openDocData: (name, data) => openData(name, data, { web: false }),
  syncScene: (opts) => syncScene(opts),
  docFromJson: (data) => CadDocument.fromJSON(data, { language: L() }),
  objectsWithDependencies, insertObjects,
  openDocs: () => state.docs.map((t) => ({ doc: t.doc, label: t.doc.label, name: docName(t), path: t.path ?? null, active: t === activeTab() })),
  activateDoc: (d) => { const tab = state.docs.find((t) => t.doc === d); if (tab) activate(tab.id); },
  expanded: () => state.expanded,
  // viewport for workbench views
  /** More 3D views of the documents (Window › New 3D view, Tile, Cascade …). */
  get viewWindows() { return (viewWindowsInstance ??= new ViewWindows(api)); },
  get viewport() { return viewport; },
  syncScene: () => syncScene(),
  // the CSG script editor
  editScadCode,
  scadEditor: () => (scadEditor?.isOpen ? scadEditor : null),
  showScadCheatSheet: () => showScadCheatSheet(api),
  linkScadFile: desktop ? () => linkScadFile(api, { dir: state.settings.lastDirectory }) : undefined,
  renderAll, renderPanels, updateSettings, popups,
  /** Draws the toolbar again (after commands were added to or taken from STD_TOOLBARS). */
  renderToolbar: () => renderToolbar(),
  anchorBelow,
  openMenubarMenu,
  addDocument: (doc) => attachDoc(doc),
  /** A new sketch joins the active body (Part Design makes one when there is none). */
  addToActiveBody: (name) => {
    const doc = currentDoc();
    if (!doc) return null;
    if (!activeBody(doc)) { if (state.workbench !== 'partdesign') return null; createBody(doc); }
    return addToBody(doc, name);
  },
};

// Python scripting (console, macros, add-on scripts): app.python for the commands (src/wb/python.js).
const python = createAppPython(api, { activeTab, activate, openPath, openData, save: () => save(), showBottom, renderToolbar, renderToolbarState });
api.python = python;
// Charts from scripts (app.plot) and the add-on manager (Tools menu); enabled add-ons are set up before Python starts.
api.plot = makePlotApi(api);
api.addons = createAddonManager(api);
if (!SAFE_MODE) { try { api.addons.startup(); } catch (error) { console.error(error); } }

function toggleSection() {
  if (!viewport) return;
  if (state.section) setSection(null);
  else {
    const doc = currentDoc();
    let z = 0;
    try { const boxes = doc.list().map((o) => doc.shapeInfo(o.name)?.BoundBox).filter(Boolean); if (boxes.length) z = (Math.min(...boxes.map((b) => b.ZMin)) + Math.max(...boxes.map((b) => b.ZMax))) / 2; } catch { /* 0 */ }
    setSection({ normal: [0, 0, -1], offset: z });
  }
}

/** The one place the section (clipping) state changes: the view clips, the toggles and the status bar follow. */
function setSection(section) {
  const n = section?.normal;
  state.section = Array.isArray(n) && n.length === 3 && n.every(Number.isFinite) ? { normal: [...n], offset: Number(section.offset) || 0 } : null;
  viewport?.setSection(state.section);
  renderToolbarState();
  renderStatus();
  return state.section;
}

// ───────────────────────── events

const SHORTCUTS = () => {
  const map = new Map();
  for (const c of COMMANDS.values()) {
    if (!c.key || /\s/.test(c.key.replace(/^(Ctrl|Shift|Alt)\+/g, '').trim())) continue;
    const parts = c.key.split('+');
    const key = parts.pop().toLowerCase();
    const mods = new Set(parts.map((p) => p.toLowerCase()));
    map.set(`${mods.has('ctrl') ? 'c' : ''}${mods.has('shift') ? 's' : ''}${mods.has('alt') ? 'a' : ''}:${key === 'space' ? ' ' : key}`, c.id);
  }
  return map;
};
let shortcutMap = null;

/** Tools › Customize › Keyboard: a shortcut of the user's own in place of a command's (an empty one: none). */
function applyKeyOverrides() {
  const over = state.settings.keyOverrides ?? {};
  for (const c of COMMANDS.values()) {
    if (!('defaultKey' in c)) c.defaultKey = c.key ?? '';
    c.key = Object.hasOwn(over, c.id) ? over[c.id] || undefined : c.defaultKey || undefined;
  }
  shortcutMap = null;
}

function onKeyDown(event) {
  const key = event.key.toLowerCase();
  if (tutorial?.active && key === 'escape') { event.preventDefault(); tutorial.stop(); return; }
  // A Draft point-picking tool in the 3D view takes Enter, Escape and Backspace first.
  if (api.viewTool?.key && !event.target.closest?.('input, textarea, select') && api.viewTool.key(event)) { event.preventDefault(); event.stopPropagation(); return; }
  if (event.target.closest?.('.py-overlay')) return; // the macro editor and lists keep their own keys (Ctrl+S, F5)
  const editing = event.target.closest?.('input, textarea, select, [contenteditable="true"]');
  const mod = event.ctrlKey || event.metaKey;
  if (editing && !(mod && ['s', 'o', 'n', 'q'].includes(key))) {
    if (key === 'escape') event.target.blur();
    return;
  }
  if (key === 'escape') {
    if (cancelPointPick()) return;
    // A sketch command's form (insert knot, move …) closes first; the sketch stays open.
    if (state.editing && state.task?.kind === 'form') { finishTask(false); return; }
    if (state.editing) { if (!state.editing.editor.escape()) leaveSketch(true); renderLeft(); return; }
    if (state.task) { finishTask(false); return; }
    if (state.selection.length) { select([]); return; }
  }
  if (key === 'enter' && state.editing?.editor && !mod && state.task?.kind !== 'form' && state.editing.editor.finishSpline()) { event.preventDefault(); renderLeft(); return; }
  if (key === 'enter' && state.task && !mod) { event.preventDefault(); finishTask(true); return; }
  if ((key === 'delete' || key === 'backspace') && !mod) { event.preventDefault(); run('std.delete'); return; }
  if (mod && key === 'tab') { event.preventDefault(); cycleDoc(event.shiftKey ? -1 : 1); return; }
  shortcutMap ??= SHORTCUTS();
  const id = shortcutMap.get(`${mod ? 'c' : ''}${event.shiftKey ? 's' : ''}${event.altKey ? 'a' : ''}:${key}`);
  if (id && (mod || event.altKey || !/^[a-z]$/.test(key) || id.startsWith('view.'))) {
    if (!mod && !state.docs.length && id.startsWith('view.')) return;
    event.preventDefault();
    event.stopPropagation();
    run(id);
  }
}

/** The start page's slider value next to it, and its [−] / [+] greyed at the ends. */
function showSliderValue(input) {
  const row = input.closest('.start-speed');
  if (!row) return;
  row.querySelector('output').textContent = `${input.value}%`;
  const [down, up] = row.querySelectorAll('[data-start-step]');
  down?.toggleAttribute('data-at-limit', Number(input.value) <= Number(input.min));
  up?.toggleAttribute('data-at-limit', Number(input.value) >= Number(input.max));
}

/** [−] / [+] beside a start page slider: one step, applied as if the slider were dragged. */
function stepStartSlider(button) {
  const input = button.closest('.start-speed')?.querySelector('input[type="range"]');
  if (!input) return undefined;
  const before = input.value;
  input.value = String(Number(input.value) + Number(button.dataset.dir) * Number(input.step || 1));
  if (input.value === before) return undefined;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return undefined;
}

function bindEvents() {
  root.addEventListener('click', (event) => {
    const target = event.target;
    const menu = target.closest('[data-menu]');
    if (menu) return openMenubarMenu(menu.dataset.menu);
    if (target.closest('[data-home]')) return showStartPage(!state.showStart || !activeTab());
    const stepper = target.closest('[data-start-step]');
    if (stepper) return stepStartSlider(stepper);
    const start = target.closest('[data-start]');
    if (start && !start.disabled) return onStartAction(start);
    const fly = target.closest('[data-flyout-open]');
    if (fly) return openFlyout(fly.dataset.flyoutOpen, fly.closest('.split-button') ?? fly);
    if (target.closest('[data-workbench-picker]')) return workbenchMenu({ anchor: anchorBelow(target.closest('[data-workbench-picker]')) });
    const cmd = target.closest('[data-command]');
    if (cmd && !cmd.disabled) {
      const id = cmd.dataset.command;
      const flyout = cmd.closest('[data-flyout]');
      if (flyout) state.flyoutPick[flyout.dataset.flyout] = id;
      if (id === 'std.theme') return openThemePicker(anchorBelow(cmd));
      return run(id, { anchor: anchorBelow(cmd) });
    }
    const win = target.closest('[data-window]');
    if (win) return windowButton(win.dataset.window);
    // document tabs
    const close = target.closest('[data-doc-close]');
    if (close) { event.stopPropagation(); return closeDoc(state.docs.find((d) => d.id === close.dataset.docClose)); }
    const docTab = target.closest('[data-doc-tab]');
    if (docTab) return docTab.dataset.docTab !== state.active || state.showStart ? activate(docTab.dataset.docTab) : undefined;
    const viewClose = target.closest('[data-view-close]');
    if (viewClose) { event.stopPropagation(); return closeSheetView(viewClose.dataset.viewClose); }
    const viewTab = target.closest('[data-view-tab]');
    if (viewTab) { const tab = activeTab(); if (tab) tab.center = viewTab.dataset.viewTab || null; return renderCenter(); }
    const scroll = target.closest('[data-tab-scroll]');
    if (scroll) { const strip = root.querySelector('.tab-strip'); strip.scrollBy({ left: Number(scroll.dataset.tabScroll) * Math.max(160, strip.clientWidth * 0.6) }); return updateTabNav(); }
    // left panel
    const leftTab = target.closest('[data-left-tab]');
    if (leftTab) { state.leftTab = leftTab.dataset.leftTab; return renderLeft(); }
    const other = target.closest('[data-tree-other-tab]');
    if (other) {
      const tab = state.docs.find((t) => String(t.id) === other.dataset.treeOtherTab);
      const name = target.closest('[data-otree-obj]')?.dataset.otreeObj;
      if (tab) activate(tab.id);
      if (name && currentDoc()?.get(name)) select([{ obj: name, sub: '' }], { reveal: true });
      return undefined;
    }
    const toggle = target.closest('[data-tree-toggle]');
    if (toggle) { const k = toggle.dataset.treeToggle; if (state.expanded.has(k)) state.expanded.delete(k); else state.expanded.add(k); return renderTree(); }
    const eye = target.closest('[data-tree-eye]');
    if (eye) return toggleVisibility([eye.dataset.treeEye]);
    const expandAll = target.closest('[data-tree-expand]');
    if (expandAll) { if (expandAll.dataset.treeExpand === '1') expandEverything(); else state.expanded.clear(); return renderTree(); }
    const row = target.closest('[data-tree-obj]');
    if (row) {
      const name = row.dataset.treeObj;
      if (state.task?.pickInto) return taskPick({ obj: name, sub: '' });
      if (event.detail === 2) return openByEditMode(name);
      state.selectingFromTree = true;
      try {
        if (event.ctrlKey || event.metaKey) { const has = selectedObjects().includes(name); return select(has ? state.selection.filter((s) => s.obj !== name) : [...state.selection, { obj: name, sub: '' }]); }
        if (event.shiftKey && state.selection.length) {
          const rows = [...root.querySelectorAll('[data-tree-obj]')].map((r) => r.dataset.treeObj);
          const a = rows.indexOf(state.selection[state.selection.length - 1].obj); const b = rows.indexOf(name);
          if (a >= 0 && b >= 0) return select(rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((n) => ({ obj: n, sub: '' })));
        }
        return select([{ obj: name, sub: '' }]);
      } finally { state.selectingFromTree = false; }
    }
    if (target.closest('[data-tree-doc]')) return select([]);
    // task panel
    if (target.closest('[data-task-ok]')) return finishTask(true);
    if (target.closest('[data-task-cancel]')) return finishTask(false);
    const pick = target.closest('[data-task-pick]');
    if (pick && state.task) {
      const f = state.task.form.fields.find((x) => x.key === pick.dataset.taskPick);
      if (f) {
        const sel = state.selection;
        let value;
        if (f.kind === 'object') value = sel[0]?.obj ?? null;
        else if (f.kind === 'objects') value = [...new Set(sel.map((s) => s.obj))];
        else { const g = new Map(); for (const s of sel) { if (!g.has(s.obj)) g.set(s.obj, []); if (s.sub) g.get(s.obj).push(s.sub); } value = [...g].map(([obj, subs]) => ({ obj, subs })); }
        taskFieldChanged(f.key, value);
        return renderLeft();
      }
    }
    if (target.closest('[data-sketch-close]')) return leaveSketch(true);
    if (target.closest('[data-sketch-cancel]')) return leaveSketch(false);
    const conDel = target.closest('[data-sk-con-del]');
    if (conDel && state.editing) { const ed = state.editing.editor; ed.sketch.constraints = ed.sketch.constraints.filter((c) => c.id !== conDel.dataset.skConDel); ed.solve(); ed.commit('op.deleteRelation'); return renderLeft(); }
    const conEdit = target.closest('[data-sk-con-edit]');
    if (conEdit && state.editing) return state.editing.editor.editDimension(conEdit.dataset.skConEdit).then(() => renderLeft());
    // right panel
    const propTab = target.closest('[data-prop-tab]');
    if (propTab) { state.rightTab = propTab.dataset.propTab; return renderProps(); }
    const group = target.closest('[data-prop-group]');
    if (group) { const g = group.dataset.propGroup; if (state.collapsedGroups.has(g)) state.collapsedGroups.delete(g); else state.collapsedGroups.add(g); return renderProps(); }
    const link = target.closest('[data-prop-link]');
    if (link) return setLinkFromSelection(link.dataset.propLink, link.dataset.key);
    const text = target.closest('[data-prop-text]');
    if (text) return api.editText(text.dataset.propText, text.dataset.key);
    const json = target.closest('[data-prop-json]');
    if (json) return editJsonProp(json.dataset.propJson, json.dataset.key);
    // bottom
    const bottomTab = target.closest('[data-bottom-tab]');
    if (bottomTab) return showBottom(bottomTab.dataset.bottomTab);
    if (target.closest('[data-report-clear]')) { state.report = []; return renderReport(); }
    return undefined;
  });

  // Every right click gets a menu of ours that fits the place (never the browser's own menu).
  root.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (state.task?.pickInto && event.target.closest('#viewport-host canvas')) return undefined;
    openContextMenu(event);
    return undefined;
  });

  root.addEventListener('change', (event) => {
    const target = event.target;
    if (target.matches('[data-scope][data-obj][data-key]')) return commitProp(target);
    if (target.dataset.labelOf) { const d = currentDoc(); if (target.value.trim()) d.transact('rename', () => d.setLabel(target.dataset.labelOf, target.value.trim())); return renderPanels(); }
    if (target.dataset.docMeta) { const d = currentDoc(); d.meta[target.dataset.docMeta] = target.value; markDirty(activeTab()); return undefined; }
    if (target.dataset.taskField && state.task) {
      const f = state.task.form.fields.find((x) => x.key === target.dataset.taskField);
      if (!f) return undefined;
      const v = readField(f, target, state.task.values[f.key]);
      if (v === null) { notify('error', tr(`값이 올바르지 않습니다: ${target.value}`, `Not a valid value: ${target.value}`)); return renderLeft(); }
      taskFieldChanged(f.key, v);
      return f.kind === 'bool' || f.kind === 'enum' ? renderLeft() : undefined;
    }
    if ('startToggle' in target.dataset) return updateSettings({ showStartPage: target.checked }, { quiet: true });
    if ('startSpeed' in target.dataset) return updateSettings({ animationSpeed: Number(target.value) }, { quiet: true });
    if ('startOpacity' in target.dataset) return updateSettings({ startCardOpacity: Number(target.value) }, { quiet: true });
    if ('startRandom' in target.dataset) return updateSettings({ animationRandom: target.checked }, { quiet: true });
    if ('startInterval' in target.dataset) { startBackgroundChangedAt = Date.now(); return updateSettings({ animationInterval: Number(target.value) }, { quiet: true }); }
    return undefined;
  });

  root.addEventListener('input', (event) => {
    const target = event.target;
    if (target.matches('[data-tree-search]')) { state.treeFilter = target.value; return renderTree(); }
    if ('startSpeed' in target.dataset || 'startOpacity' in target.dataset) showSliderValue(target);
    if ('startSpeed' in target.dataset) state.settings.animationSpeed = Number(target.value);
    if ('startOpacity' in target.dataset) root.querySelector('.start-inner')?.style.setProperty('--start-card-alpha', `${target.value}%`);
    return undefined;
  });

  root.addEventListener('keydown', (event) => {
    const t2 = event.target;
    if (t2.matches?.('[data-console-input]')) {
      if (python.consoleKey(event, t2)) return;
      if (event.key === 'Enter' && t2.value.trim()) { const code = t2.value; state.consoleHistory.push(code); state.consoleAt = state.consoleHistory.length; t2.value = ''; runScript(code); }
      else if (event.key === 'ArrowUp' && state.consoleHistory.length) { state.consoleAt = Math.max(0, state.consoleAt - 1); t2.value = state.consoleHistory[state.consoleAt] ?? ''; event.preventDefault(); }
      else if (event.key === 'ArrowDown') { state.consoleAt = Math.min(state.consoleHistory.length, state.consoleAt + 1); t2.value = state.consoleHistory[state.consoleAt] ?? ''; event.preventDefault(); }
      return;
    }
    if (t2.matches?.('.prop-input, .task-input') && event.key === 'Enter' && t2.tagName !== 'TEXTAREA') { event.preventDefault(); t2.dispatchEvent(new Event('change', { bubbles: true })); }
    if (t2.matches?.('[data-tree-obj], .tree-scroll') && event.key === ' ') { event.preventDefault(); toggleVisibility(); }
  });

  root.addEventListener('dblclick', (event) => {
    const tab = event.target.closest('[data-doc-tab]');
    if (tab && !event.target.closest('[data-doc-close]')) {
      const d = state.docs.find((x) => x.id === tab.dataset.docTab);
      if (d) renameDocTab(d);
    }
  });

  root.addEventListener('wheel', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.target.closest('#viewport-host')) return;
    event.preventDefault();
    updateSettings({ zoom: Math.max(50, Math.min(200, state.settings.zoom + (event.deltaY < 0 ? 10 : -10))) });
  }, { passive: false });

  root.querySelectorAll('[data-split="left"], [data-split="right"]').forEach((splitter) => splitter.addEventListener('pointerdown', (event) => {
    const side = splitter.dataset.split;
    if ((side === 'left' && !state.settings.showLeftPanel) || (side === 'right' && !state.settings.showRightPanel)) return;
    event.preventDefault();
    const startWidth = state.settings.leftWidth;
    const minimum = Math.max(PANEL_MIN.left, PANEL_MIN.right);
    pointerDrag(event, {
      cursor: 'col-resize',
      move: (dx) => {
        const width = Math.max(minimum, Math.min(PANEL_MAX, startWidth + (side === 'left' ? dx : -dx)));
        root.style.setProperty('--left-width', `${width}px`);
        root.style.setProperty('--right-width', `${width}px`);
        state.settings.leftWidth = width;
        state.settings.rightWidth = width;
      },
      end: (e, moved) => { if (moved) updateSettings({ leftWidth: state.settings.leftWidth, rightWidth: state.settings.leftWidth }, { quiet: true }); viewport?.resize(); },
    });
  }));

  root.querySelector('[data-split="bottom"]')?.addEventListener('pointerdown', (event) => {
    if (!state.settings.showBottomPanel) return;
    event.preventDefault();
    const start = bottomHeight();
    pointerDrag(event, {
      cursor: 'row-resize',
      move: (dx, dy) => { state.settings.bottomHeight = Math.max(PANEL_MIN.bottom, start - dy); root.style.setProperty('--bottom-height', `${bottomHeight()}px`); },
      end: (e, moved) => { if (moved) updateSettings({ bottomHeight: state.settings.bottomHeight }, { quiet: true }); viewport?.resize(); },
    });
  });

  root.querySelector('#menubar')?.addEventListener('mousedown', (event) => {
    if (!desktop || event.button !== 0 || !event.target.closest?.('[data-window-drag]')) return;
    event.preventDefault();
    if (event.detail === 2) appWindow?.toggleMaximize().catch(() => {});
    else native.invoke('window_drag', {}).catch(() => {});
  });
  root.querySelector('[data-resize-grip]')?.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    native.invoke('window_drag', { edge: 'SouthEast' }).catch(() => appWindow?.startResizeDragging('SouthEast').catch(() => {}));
  });

  // Drag from the tree onto another object: a link chooser (e.g. into a group).
  root.addEventListener('dragstart', (event) => {
    const row = event.target.closest?.('[data-tree-obj]');
    if (row) event.dataTransfer.setData('application/x-myopencad-object', row.dataset.treeObj);
  });
  // Pre-selection from the tree (Tree view actions › Pre-selection): the row under the pointer lights its object in the 3D view.
  root.addEventListener('pointerover', (event) => {
    const row = event.target.closest?.('#tree-host [data-tree-obj]');
    const name = row?.dataset.treeObj ?? null;
    if (name === state.treeHover) return;
    const was = state.treeHover;
    state.treeHover = name;
    if (!viewport || state.settings.treePreselect === false) return;
    if (name && currentDoc()?.get(name)) viewport.setHover({ kind: 'body', bodyKey: name, index: -1 });
    else if (was) viewport.setHover(null);
  });
  root.addEventListener('dragover', (event) => { if (event.target.closest?.('[data-tree-obj]') && [...event.dataTransfer.types].includes('application/x-myopencad-object')) event.preventDefault(); });
  root.addEventListener('drop', (event) => {
    const row = event.target.closest?.('[data-tree-obj]');
    const name = event.dataTransfer.getData('application/x-myopencad-object');
    if (!row || !name || row.dataset.treeObj === name) return;
    event.preventDefault();
    const doc = currentDoc();
    const target = doc.get(row.dataset.treeObj);
    if (Array.isArray(target?.props?.Group)) { doc.transact('move to group', () => { for (const o of doc.list()) if (Array.isArray(o.props.Group) && o.props.Group.includes(name)) doc.setProp(o.name, 'Group', o.props.Group.filter((n) => n !== name)); doc.setProp(target.name, 'Group', [...target.props.Group, name]); }); renderTree(); }
  });

  window.addEventListener('resize', frameThrottle(() => { updateTabNav(); root.style.setProperty('--bottom-height', `${bottomHeight()}px`); }));
  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) { const previous = state.settings; state.settings = loadSettings(globalThis.localStorage); applySettings(previous); }
    else if (event.key === RECENT_KEY || event.key === RECENT_DIRS_KEY) { state.recent = loadRecent(globalThis.localStorage); state.recentDirs = loadRecentDirs(globalThis.localStorage); if (state.showStart || !activeTab()) renderStartPage(); }
  });

  if (!desktop) {
    document.addEventListener('dragover', (event) => { if ([...(event.dataTransfer?.types ?? [])].includes('Files')) event.preventDefault(); });
    document.addEventListener('drop', async (event) => {
      if (![...(event.dataTransfer?.types ?? [])].includes('Files')) return;
      event.preventDefault();
      for (const file of event.dataTransfer.files) { try { await openWebFile(file); } catch (error) { showError('error.open', error, file.name); } }
    });
    window.addEventListener('beforeunload', (event) => { if (state.docs.some((d) => d.dirty)) { event.preventDefault(); event.returnValue = ''; } });
  }

  setInterval(() => { const clock = root.querySelector('#status-clock'); if (clock) clock.textContent = new Date().toLocaleTimeString(timeLocale(), { hour: '2-digit', minute: '2-digit' }); }, 15000);
  setInterval(() => {
    const minutes = state.settings.autoSaveMinutes;
    if (!minutes || !desktop) return;
    const now = Date.now();
    for (const tab of state.docs) if (tab.path && tab.dirty && now - (tab.autoSavedAt ?? 0) > minutes * 60000) { tab.autoSavedAt = now; save({ tab }); }
  }, 30000);
}

function expandEverything() {
  const doc = currentDoc();
  if (!doc) return;
  const visit = (obj, path, depth) => { const key = `${path}/${obj.name}`; const kids = doc.childrenOf(obj); if (kids.length) state.expanded.add(key); if (depth < 20) for (const k of kids) { const o = doc.get(k); if (o) visit(o, key, depth + 1); } };
  for (const o of doc.roots()) visit(o, '', 0);
}

async function editJsonProp(name, key) {
  const doc = currentDoc();
  const obj = doc?.get(name);
  if (!obj) return;
  const v = await form({ ko: key, en: key, icon: 'edit', message: { ko: 'JSON 배열로 입력하세요.', en: 'Enter a JSON array.' }, fields: [{ key: 'json', kind: 'text', rows: 10, ko: key, en: key, value: JSON.stringify(obj.props[key]) }] });
  if (!v) return;
  try { const value = JSON.parse(v.json); doc.transact(`set ${key}`, () => doc.setProp(name, key, value)); scheduleRecompute(0); } catch (error) { notify('error', error.message); }
}

function bindPopupActions() {
  popups.on('error', (error) => showError('error.unexpected', error));
  popups.on('report-error', (data) => showError(data.titleKey ?? 'error.unexpected', Object.assign(new Error(data.message), { stack: data.detail ?? '' }), data.context ?? ''));
  popups.on('choose-background', () => chooseBackground());
  popups.on('clear-background', () => removeBackground());
  popups.on('shuffle-background', () => shuffleBackground());
  popups.on('open-recent', (data) => openRecent(data.path));
  popups.on('open-folder', (data) => openWithDialog(data.path));
  popups.on('notice', (data) => notify(data.kind ?? 'info', data.text));
  popups.on('printed', () => notify('success', tr('인쇄했습니다.', 'Printed.')));
  popups.on('open-settings', (data) => popups.open('settings', { tab: data.tab ?? 'general', themeGroup: data.themeGroup }));
  popups.on('start-tutorial', () => startTutorial());
  popups.on('show-start', () => showStartPage(true));
  // Print from a document window (user's guide, tutorial): this program's print window, not the browser's dialog.
  popups.on('doc-print', async (data) => {
    try {
      const params = await docPrintParams(DOC_KINDS[data.doc] ? data.doc : 'guide', data.lang === 'en' ? 'en' : 'ko');
      if (params) popups.open('print', params);
    } catch (error) { showError('error.print', error); }
  });
}

// ───────────────────────── start-up

async function restoreSession() {
  if (!desktop || !state.settings.restoreSession) return;
  if (state.instance && !state.instance.first) return;
  let files = [];
  try { files = JSON.parse(globalThis.localStorage?.getItem(SESSION_KEY) ?? '{}').files ?? []; } catch { /* none */ }
  if (!files.length) return;
  const exists = await native.pathsExist(files);
  for (const [i, path] of files.entries()) if (exists[i]) await openPath(path, { quiet: true });
}

async function start() {
  renderShell();
  bindEvents();
  bindPopupActions();
  await popups.init();
  state.info = await native.appInfo().catch(() => null);
  state.instance = await native.instanceInfo().catch(() => ({ first: true, others: 0 }));
  state.recent = loadRecent(globalThis.localStorage);
  state.recentDirs = loadRecentDirs(globalThis.localStorage);
  state.workbench = workbench(state.settings.lastWorkbench) ? state.settings.lastWorkbench : workbench(state.settings.defaultWorkbench ?? 'partdesign') ? state.settings.defaultWorkbench ?? 'partdesign' : workbenchList()[0]?.id ?? null;
  if (state.settings.animationRandom) { const others = ANIMATIONS.filter((k) => k !== state.settings.animation); updateSettings({ animation: others[Math.floor(Math.random() * others.length)] }, { quiet: true }); }
  setInterval(tickStartBackground, 1000);
  document.title = `MyOpenCAD v${state.info?.version ?? VERSION}`;
  native.setBackendLanguage(state.settings.language);
  applySettings({});
  await loadBackground();
  if (desktop) {
    appWindow.onCloseRequested(async (event) => {
      if (state.quitting) return;
      event.preventDefault();
      if (await confirmExit()) { state.quitting = true; await native.quitApp(); }
    });
    getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === 'drop') (async () => { for (const p of event.payload.paths ?? []) await openPath(p); })();
    });
  }
  startScadFileSupport(api);
  await restoreSession();
  trackMaximized();
  for (const path of await native.startupFiles().catch(() => [])) await openPath(path);
  state.showStart = !state.docs.length && state.settings.showStartPage;
  if (!state.docs.length && !state.settings.showStartPage) newDocument();
  renderAll();
  if (desktop) { await appWindow.show(); await appWindow.setFocus(); setTimeout(() => popups.prewarm?.('menu'), 400); }
  // The kernel loads in the background so that the first part does not wait.
  setTimeout(() => ensureKernel().catch(() => {}), 300);
  // Macro buttons, and the add-on scripts (Python starts only when there are any).
  setTimeout(() => python.startup().catch(() => {}), 900);
  // The welcome window asks whether to run the tutorial: at start, on the start page only (not over restored
  // documents), until its "Show at start" box or Settings › Start page turns it off.
  if (state.showStart && state.settings.showWelcome && !globalThis.__MYOPENCAD_NO_WELCOME__ && !new URLSearchParams(location.search).has('nowelcome')) setTimeout(openWelcome, 600);
}

/** The welcome window: start the tutorial, open a sample, or later. */
async function openWelcome() {
  if (!state.showStart || popups.isOpen('welcome')) return undefined;
  updateSettings({ tutorialOffered: true }, { quiet: true });
  const result = await popups.open('welcome', {});
  if (result?.choice === 'tutorial') return startTutorial();
  if (result?.choice === 'sample') return openSample(SAMPLES[0]?.id);
  return undefined;
}

// Test hook: the E2E suites drive the app through this (no effect on normal use).
window.__myopencad = {
  state, t, api, run, popups,
  menus: { defs: menuDefs, enabled: (id) => commandEnabled(id) },
  commands: COMMANDS,
  actions: { newDocument, openData, openPath, save, saveAs, closeDoc, select, recompute, create, editSketch, leaveSketch, setWorkbench, runScript, measure, openSample, updateSettings, showStartPage, finishTask, taskFieldChanged, startTutorial, newSketch, openWelcome },
  io: { FORMATS, importerFor, exporterFor },
  workbenches: () => workbenchList().map((wb) => wb.id),
  sketchKit: { createSketchGeometry, addRectangle, addCircle, addLine },
  tutorialSteps: () => TUTORIAL_STEPS.length,
  tutorial: () => tutorial,
  samples: SAMPLES,
  viewport: () => viewport,
};

start()
  .catch((error) => showError('error.unexpected', error, 'start'))
  .finally(() => { if (desktop) appWindow.show().then(() => appWindow.setFocus()).catch(() => {}); });
