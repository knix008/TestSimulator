// MyDesigner's main window: the start page, and the editor with its tabs of designs. The window is
// laid out like MyDocs: menu bar (with the window's own buttons), tool bar, a context bar for the
// selection, the side panel (templates, elements, text, uploads, drawing, background, brand kit,
// layers, pages), the pages of the design in the middle with the page strip under them, the
// properties on the right and the status bar. Designs are JSON (design/model.js); the Rust core reads
// and writes the files, builds PDFs, PowerPoint files and ZIPs, and holds the templates.
import { DesignView, fitTextHeight, coverCrop, drawElement } from './design/stage.js';
import { History, snapshot } from './design/history.js';
import * as ops from './design/ops.js';
import { chartSample } from './design/charts.js';
import { BLOCK_IDS, buildBlock } from './design/blocks.js';
import { readyTransitionTiles, runTransitionTile } from './design/transitions.js';
import { toolElement, toolKey, toolProps, withToolProp } from './domain/toolprops.js';
import { titleAll } from './ui/tooltip.js';
import { colorUsesOf, makeElement, makePage, fixDesign, findElement, unionBounds, bounds, clone, uid, walk, colorsOf, replaceColor, textsOf, isGradient, moveBy, syncLineBox } from './design/model.js';
import { layoutText, naturalWidth } from './design/textlayout.js';
import { tableHeight } from './design/render.js';
import { TEXT_PRESETS, TEXT_COMBOS, LINE_PRESETS, BASE_FONTS, GRAPHIC_ICONS, ANIMATIONS } from './design/library.js';
import { preparePicture, removeBackground, pictureColors, blobToDataUrl } from './design/photo.js';
import { exportDesign, elementsPicture, safeName, EXPORT_FORMATS } from './design/exporter.js';
import { Presenter } from './design/present.js';
import { renderSidePanel, sidePanelClick, sidePanelInput, sidePanelDragStart, sidePanelDrop, miniPage, graphicSvg, elementLabel } from './ui/sidepanel.js';
import { renderProps } from './ui/props.js';
import { openColorPopover, closeColorPopover } from './ui/colorpop.js';
import { openTablePicker } from './ui/tablepick.js';
import { newDesignDialog, resizeDialog, exportDialog, cameraDialog } from './ui/designdialogs.js';
import { startLesson, stopTutorial, tutorialRunning, lessonListHtml, LESSONS } from './ui/tutorial.js';
import { play, playPreview, transitionRunning } from './ui/transition.js';
import { setSelectValue } from './ui/selects.js';
import { showThemePicker, closeThemePicker } from './ui/themepicker.js';
import { showMenu, closeMenu, menuOpen, menuKey } from './ui/menu.js';
import { formatItems, typingItems, fieldItems, isField, textElements, tidyItems, chartKindItems, shapeKindItems } from './ui/contextmenu.js';
import { KIND_IDS, KIND_ICONS, KIND_TOOLS, designKind } from './ui/kinds.js';
import { confirmDialog, alertDialog, formDialog, dialogOpen, openDialog } from './ui/dialog.js';
import { startPageHtml, fileIcon, fitFullRows } from './ui/startpage.js';
import { openPrint } from './ui/printwindow.js';
import { fillRows } from './ui/fullrows.js';
import { startBoard } from './ui/startboard.js';
import { AnimatedBackground } from './ui/background.js';
import { escapeHtml, keyLabel } from './ui/dom.js';
import { openSettings, openAbout, openShortcuts, tutorialOfferDialog, aiSend } from './ui/appdialogs.js';
import { askModel, activeConnection, connectionProblem } from './domain/ai.js';
import { PHOTO_GRIDS, gridBoxes, tidyUp, STYLE_PRESETS, applyStyle, fieldsOf, csvRecords, fillPage, translationSlots, readTranslation, addComment, commentsOf, findComment } from './design/extras.js';
import { icon, MISSING_ICONS } from './icons.js';
import { switchFlag } from './flags.js';
import { t, getLanguage, setLanguage, MISSING_TEXT } from './i18n.js';
import { applyFont, applyTheme, resolveTheme, customFrom } from './themes.js';
import { PANEL_WIDTH, loadSettings, storeSettings, ANIMATIONS as START_ANIMATIONS, loadRecent, storeRecent, withRecent } from './domain/settings.js';
import { listUploads, addUpload, removeUpload, loadBrand, storeBrand } from './domain/store.js';
import * as native from './platform/native.js';
import { tauriApi } from './platform/tauriapi.js';

const appIconUrl = 'assets/icon-256.png';
const VERSION = globalThis.__MYDESIGNER_BUILD__?.version ?? '1.0.1';
const root = document.querySelector('#app');
const desktop = native.desktop;
const nativeCaption = desktop && /Windows/i.test(globalThis.navigator?.userAgent ?? '');
root.classList.add('mydesigner');
root.classList.toggle('native-caption', nativeCaption);
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const store = globalThis.localStorage;
const CLIP_MARK = 'mydesigner-elements:';
/** The start page's grids with no half-empty last row: shortcuts and screen changes. */
const START_FULL_ROWS = '.start-actions, .transition-chips';

const state = {
  // The left panel opens at its narrowest at every start; the right one keeps its own width (the two
  // splitters move on their own, only their narrowest widths are the same).
  settings: { ...loadSettings(store), leftWidth: PANEL_WIDTH.min },
  docs: [],
  activeId: null,
  showStart: true,
  recent: loadRecent(store),
  templates: [],
  presets: [],
  uploads: [],
  mine: [],
  brand: loadBrand(store),
  maximized: false,
  minWidth: 0,
  notice: null,
  fonts: [],
  busy: 0,
  clipboard: null,
  styleClip: null,
  find: { query: '', replace: '', index: -1, status: '' },
  panelSearch: '',
  templateCategory: 'all',
  exported: 0,
  presenter: null,
  transitioning: false,
};

let nextId = 1;
let startCards = null;
let startBackground = null;

const activeDoc = () => state.docs.find((doc) => doc.id === state.activeId) ?? null;
const view = () => activeDoc()?.view ?? null;
const design = () => activeDoc()?.design ?? null;
const page = () => view()?.page ?? null;
const onDoc = () => !state.showStart && Boolean(activeDoc());
const isDirty = (doc) => Boolean(doc) && doc.history.at !== doc.savedSerial;
const lang = () => getLanguage();
const samePath = (a, b) => String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase();
const selected = () => view()?.selected() ?? [];
const scaleOf = (d = design()) => (d ? Math.min(d.width, d.height) / 1080 : 1);

// ───────────────────────── settings, notices

function updateSettings(patch, { quiet = false } = {}) {
  const before = state.settings;
  state.settings = loadSettings({ getItem: () => JSON.stringify({ ...before, ...patch }) });
  storeSettings(store, state.settings);
  const s = state.settings;
  if (patch.language && patch.language !== before.language) { setLanguage(s.language); native.setBackendLanguage(s.language); loadTemplates(); }
  if ('theme' in patch || 'customTheme' in patch) applyTheme(resolveTheme(s.theme, prefersDark(), s.customTheme));
  if ('fontFamily' in patch || 'fontSize' in patch || 'fontWeight' in patch || 'fontStyle' in patch) applyFont(s);
  if ('penColor' in patch || 'penSize' in patch || 'brush' in patch) for (const doc of state.docs) doc.view.toolOptions = drawOptions();
  if ('language' in patch || 'theme' in patch || 'fontSize' in patch || 'fontFamily' in patch) { renderShell(); return; }
  const cardsChanged = ['startShowTransition', 'startShowBackground', 'startShowRecent', 'startRecentCount'].some((key) => key in patch && patch[key] !== before[key]);
  if (quiet && !cardsChanged && !('animation' in patch) && !('backgroundKind' in patch) && !('startLayout' in patch)) {
    if (Object.keys(patch).some((key) => key.startsWith('transition'))) syncTransitionCard();
    renderChrome();
    return;
  }
  renderAll();
}

function syncTransitionCard() {
  const card = root.querySelector('#start-page [data-card="transition"]');
  if (!card) return;
  const s = state.settings;
  for (const chip of card.querySelectorAll('[data-start="transition"]')) {
    chip.classList.toggle('active', chip.dataset.value === s.transition);
    chip.setAttribute('aria-checked', String(chip.dataset.value === s.transition));
  }
  const ms = card.querySelector('[data-start-transition-ms]');
  if (ms && document.activeElement !== ms) { ms.value = String(s.transitionMs); (ms.closest('.range-stepper') ?? ms).nextElementSibling.textContent = `${s.transitionMs} ms`; }
  for (const [selector, value] of [['[data-start-ease]', s.transitionEase], ['[data-start-depth]', s.transitionDepth]]) setSelect(card.querySelector(selector), value);
  const back = card.querySelector('[data-start-transition-back]');
  if (back) back.checked = s.transitionBack;
  for (const b of card.querySelectorAll('[data-start-transition-speed]')) {
    b.classList.toggle('active', Number(b.dataset.startTransitionSpeed) === s.transitionMs);
    b.setAttribute('aria-checked', String(Number(b.dataset.startTransitionSpeed) === s.transitionMs));
  }
}

function notify(kind, text) {
  state.notice = { kind, text, at: Date.now() };
  renderStatus();
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => { state.notice = null; renderStatus(); }, kind === 'error' ? 9000 : 4500);
}

async function showError(error, title = t('error.title')) {
  console.error(error);
  const message = String(error?.message ?? error ?? '');
  await alertDialog({ title, message: t('error.message'), detail: message, error: true });
}

async function busy(label, work) {
  state.busy += 1;
  notify('info', label);
  root.classList.add('is-busy');
  try {
    return await work();
  } finally {
    state.busy -= 1;
    if (!state.busy) root.classList.remove('is-busy');
  }
}

// ───────────────────────── changes and undo

/** After the design changed (by the view or a command): an undo step, then the panels follow. */
function commit(label = 'edit', { merge = false } = {}) {
  const doc = activeDoc();
  if (!doc) return;
  doc.history.push(doc.design, label, { merge, selection: doc.view.selection, page: doc.view.current });
  afterChange();
}

let stripTimer = 0;
function afterChange({ strip = true } = {}) {
  renderRightPanel();
  renderFormatbar();
  if (['layers', 'background'].includes(state.settings.leftTab)) renderLeftPanel();
  renderToolbarState();
  renderStatus();
  renderTabs();
  updateTitle();
  if (strip) { clearTimeout(stripTimer); stripTimer = setTimeout(renderStrip, 250); }
}

/** A change made here (not in the view): the page is drawn again, the step recorded. */
function change(label, fn, { merge = false, build = false } = {}) {
  const v = view();
  if (!v) return undefined;
  const result = fn(v.page, design());
  if (result === false) return result;
  if (build) v.build(); else v.refresh();
  commit(label, { merge });
  return result;
}

function applyStep(doc, step) {
  doc.design = step.design;
  doc.view.design = step.design;
  doc.view.current = Math.min(step.page ?? doc.view.current, step.design.pages.length - 1);
  doc.view.selection = [];
  doc.view.build();
  doc.view.select(step.selection ?? [], { notify: false });
  afterChange();
  renderStrip();
}

function undo() {
  const doc = activeDoc();
  if (!doc) return;
  doc.view.finishTextEdit();
  const step = doc.history.undo();
  if (step) applyStep(doc, step);
}

function redo() {
  const doc = activeDoc();
  if (!doc) return;
  doc.view.finishTextEdit();
  const step = doc.history.redo();
  if (step) applyStep(doc, step);
}

// ───────────────────────── designs (tabs)

function drawOptions() {
  const s = state.settings;
  return { color: s.penColor, size: s.penSize, brush: s.brush };
}

function makeDoc({ name, path = null, model, format = null, web = false, handle = null, kind = 'mdsn' }) {
  fixDesign(model);
  const host = root.querySelector('#design-host');
  const doc = { id: nextId++, name, path, design: model, format, web, handle, kind, view: null, history: null, savedSerial: 0 };
  const v = new DesignView(host, {
    text: t,
    icon: (name) => icon(name),
    settings: () => state.settings,
    commit: (label) => { if (doc === activeDoc()) commit(label); else doc.history.push(doc.design, label); },
    onSelect: () => { if (doc === activeDoc()) { closeColorPopover(); renderRightPanel(); renderFormatbar(); if (state.settings.leftTab === 'layers') renderLeftPanel(); if (state.settings.bottomOpen && state.settings.bottomTab === 'comments') renderStrip(); renderToolbarState(); renderStatus(); } },
    onPage: () => { if (doc === activeDoc()) { renderRightPanel(); renderFormatbar(); if (state.settings.bottomTab === 'pages') renderStripActive(); else renderStrip(); renderStatus(); if (['layers', 'background'].includes(state.settings.leftTab)) renderLeftPanel(); } },
    onLive: () => { if (doc === activeDoc()) renderSelectionStatus(); },
    onContext: (event, hit) => contextMenu(event, hit),
    onAidContext: (event, guide) => aidMenu(event, guide),
    onPinContext: (event, id) => pinMenu(event, id),
    onPageContext: (event, i) => { event.preventDefault(); pageMenu(i, { left: event.clientX, top: event.clientY }); },
    onCommentPin: (id) => { if (doc === activeDoc()) openCommentsOf(id); },
    onPageAction: (action, i) => pageCommand(action, i),
    onDropItem: (item, p) => addItem(item, p),
    toolProps: (tool) => toolProps(tool, state.settings.toolProps, scaleOf()),
    onTool: (tool) => { if (doc === activeDoc() && tool !== 'select' && state.settings.rightOpen && state.settings.rightTab !== 'props') updateSettings({ rightTab: 'props' }, { quiet: true }); renderToolbarState(); renderFormatbar(); renderRightPanel(); if (state.settings.leftTab === 'draw') renderLeftPanel(); renderStatus(); },
    onZoom: () => renderZoom(),
    onEditText: (on) => { root.classList.toggle('editing-text', on); renderFormatbar(); },
    onCrop: () => { renderRightPanel(); renderFormatbar(); },
    onDoubleElement: (el) => { if (['chart', 'qr', 'table'].includes(el.type)) updateSettings({ rightOpen: true, rightTab: 'props' }, { quiet: true }); },
  });
  v.toolOptions = drawOptions();
  v.setAids({ rulers: state.settings.showRulers, grid: state.settings.showGrid, gridSize: state.settings.gridSize });
  v.el.hidden = true;
  doc.view = v;
  v.load(model);
  doc.history = new History(model);
  return doc;
}

async function addDocument(model, options) {
  const doc = makeDoc({ ...options, model });
  // A new design that was never touched is replaced by the one opened.
  const blank = state.docs.length === 1 && !state.docs[0].path && !isDirty(state.docs[0]) && state.docs[0].history.steps.length === 1 && options.path ? state.docs[0] : null;
  state.docs.push(doc);
  if (blank) removeDoc(blank);
  await activate(doc);
  return doc;
}

async function activate(doc) {
  closeColorPopover();
  view()?.finishTextEdit();
  state.activeId = doc?.id ?? null;
  for (const other of state.docs) other.view.el.hidden = other !== doc || state.showStart;
  if (state.showStart && doc) await showEditor();
  else {
    renderAll();
    if (doc) requestAnimationFrame(() => { doc.view.setZoom(doc.view.zoom, { fit: doc.view.fitMode }); });
  }
}

function removeDoc(doc) {
  doc.view.destroy();
  state.docs = state.docs.filter((d) => d !== doc);
}

function untitledName() {
  const used = new Set(state.docs.map((d) => d.name));
  for (let n = 1; ; n += 1) {
    const name = `${t('doc.untitled')} ${n}`;
    if (!used.has(name)) return name;
  }
}

/** A new empty design of a preset size (or the size given). */
async function newDesign({ preset = state.settings.preset, width, height, unit } = {}) {
  const model = await native.core('new', width ? { width, height, unit, preset: preset || 'custom' } : { preset });
  model.meta.author ||= state.settings.author;
  model.meta.title ||= '';
  if (state.settings.defaultFont) model.defaultFont = state.settings.defaultFont;
  return addDocument(model, { name: untitledName(), format: 'mdsn', kind: 'mdsn' });
}

/** New: the size is chosen in the dialog. */
async function newWithDialog() {
  const current = { preset: state.settings.preset, ...(state.presets.find((p) => p.id === state.settings.preset) ?? { width: 1080, height: 1080, unit: 'px' }) };
  const answer = await newDesignDialog({ presets: state.presets, current });
  if (!answer) return null;
  if (answer.preset && answer.preset !== 'custom') updateSettings({ preset: answer.preset }, { quiet: true });
  return newDesign(answer);
}

async function newFromTemplate(id) {
  const model = await native.core('template', { id, lang: lang() });
  const info = state.templates.find((tpl) => tpl.id === id);
  model.meta.author ||= state.settings.author;
  return addDocument(model, { name: info?.name ?? untitledName(), format: 'mdsn', kind: 'mdsn' });
}

/** The template's pages in the open design: an untouched blank page is replaced; sizes are fitted. */
async function useTemplate(id) {
  if (!design()) { await newFromTemplate(id); return; }
  const model = fixDesign(await native.core('template', { id, lang: lang() }));
  const d = design();
  if (model.width !== d.width || model.height !== d.height) ops.resizeDesign(model, d.width, d.height);
  const v = view();
  const blank = v.page.elements.length === 0;
  const pages = model.pages.map((p) => ({ ...p, id: uid('p') }));
  for (const p of pages) walk(p.elements, (el) => { el.id = uid('e'); });
  const at = v.current + (blank ? 0 : 1);
  d.pages.splice(at, blank ? 1 : 0, ...pages);
  v.current = at;
  v.selection = [];
  v.build();
  v.scrollToPage(at);
  commit('template');
  renderStrip();
  notify('success', t('notice.templateUsed', { name: state.templates.find((x) => x.id === id)?.name ?? id }));
}

const SAVABLE = { mdsn: 'mdsn', json: 'json' };

async function openFile(file) {
  const open = state.docs.find((d) => d.path && !d.web && file.path && !file.file && samePath(d.path, file.path));
  if (open) { await activate(open); return open; }
  if (native.isPicture(file.path) && onDoc()) return insertPictureFiles([file]);
  const result = await busy(t('notice.opening', { name: native.baseName(file.path) }), () => native.openDocument(file));
  const kind = String(result.kind ?? '').toLowerCase();
  const format = SAVABLE[kind] ?? null;
  const doc = await addDocument(result.doc, { name: result.name ?? native.baseName(result.path), path: format ? result.path : null, format, web: Boolean(result.web), handle: result.handle ?? null, kind });
  if (format) remember(doc, result.path);
  else { doc.name = `${String(doc.name).replace(/\.[^.]+$/, '')}`; notify('info', t('notice.imported', { name: native.baseName(result.path) })); renderTabs(); }
  if (format) notify('success', t('notice.opened', { name: doc.name }));
  return doc;
}

async function openWithDialog() {
  const files = await native.chooseFiles([
    { name: t('filter.designs'), extensions: native.OPEN_EXTENSIONS },
    { name: 'MyDesigner (.mdsn)', extensions: ['mdsn'] },
    { name: 'PowerPoint', extensions: ['pptx'] },
    { name: t('filter.pictures'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'avif', 'svg'] },
    { name: 'Markdown / Text / CSV / JSON', extensions: ['md', 'markdown', 'txt', 'text', 'csv', 'tsv', 'json'] },
    { name: t('filter.all'), extensions: ['*'] },
  ]);
  for (const file of files) await openFile(file).catch(showError);
}

async function openRecent(path) {
  const [exists] = await native.pathsExist([path]);
  if (!exists) {
    state.recent = state.recent.filter((item) => !samePath(item.path, path));
    storeRecent(store, state.recent);
    notify('warning', t('notice.missing', { name: native.baseName(path) }));
    renderAll();
    return null;
  }
  return openFile({ path });
}

function remember(doc, path = doc.path) {
  if (!path || doc.web) return;
  state.recent = withRecent(state.recent, { path, at: Date.now() });
  storeRecent(store, state.recent);
}

const stemOf = (name) => String(name).replace(/\.[^.]+$/, '');

async function saveDocument(doc, { as = false } = {}) {
  if (!doc) return false;
  doc.view.finishTextEdit();
  const model = doc.design;
  model.meta ??= {};
  model.meta.modified = new Date().toISOString().slice(0, 19);
  model.meta.created ||= model.meta.modified;
  let format = doc.format ?? 'mdsn';
  let target = null;
  if (!as && doc.path && doc.format && !doc.web) target = { path: doc.path };
  else if (!as && doc.web && doc.handle && doc.format) target = { handle: doc.handle, name: doc.name };
  if (!target) {
    format = 'mdsn';
    const suggested = `${stemOf(doc.name)}.mdsn`;
    if (desktop) {
      const dir = doc.path ? native.dirOf(doc.path) : '';
      const path = await native.chooseSavePath(dir ? `${dir}${dir.includes('\\') ? '\\' : '/'}${suggested}` : suggested, [{ name: t('format.mdsn'), extensions: ['mdsn'] }, { name: t('format.json'), extensions: ['json'] }]);
      if (!path) return false;
      format = native.extOf(path) === 'json' ? 'json' : 'mdsn';
      target = { path };
    } else target = { name: suggested };
  }
  const saved = await busy(t('notice.saving', { name: doc.name }), () => native.saveDocument(model, format, target));
  if (!saved) return false;
  doc.path = saved.path;
  doc.name = saved.name;
  doc.handle = saved.handle ?? doc.handle;
  doc.format = format;
  doc.savedSerial = doc.history.at;
  remember(doc);
  notify('success', t('notice.saved', { name: doc.name }));
  renderAll();
  return true;
}

async function confirmClose(doc) {
  doc.view.finishTextEdit();
  if (!isDirty(doc)) return true;
  const answer = await confirmDialog({ title: t('confirm.closeTitle'), message: t('confirm.unsaved', { name: doc.name }), detail: t('confirm.unsavedDetail'), yes: t('cmd.save'), no: t('confirm.dontSave'), icon: 'save' });
  if (answer === 'cancel') return false;
  if (answer === 'yes') return saveDocument(doc);
  return true;
}

async function closeDocument(doc = activeDoc()) {
  if (!doc || !(await confirmClose(doc))) return false;
  const index = state.docs.indexOf(doc);
  removeDoc(doc);
  if (state.activeId === doc.id) {
    const next = state.docs[Math.min(index, state.docs.length - 1)] ?? null;
    if (next) await activate(next);
    else { state.activeId = null; await showStartPage(); }
  } else renderAll();
  return true;
}

async function closeAll() {
  for (const doc of [...state.docs]) if (!(await closeDocument(doc))) return false;
  return true;
}

async function requestExit() {
  for (const doc of [...state.docs]) if (isDirty(doc)) { await activate(doc); if (!(await confirmClose(doc))) return false; }
  saveSession();
  await native.quitApp();
  return true;
}

const SESSION_KEY = 'mydesigner.session';
function saveSession() {
  if (!state.settings.restoreSession) { store?.removeItem(SESSION_KEY); return; }
  const docs = state.docs.filter((doc) => doc.path && !doc.web && !isDirty(doc)).map((doc) => ({ path: doc.path }));
  try { store?.setItem(SESSION_KEY, JSON.stringify({ docs, active: activeDoc()?.path ?? null })); } catch { /* full */ }
}

async function restoreSession() {
  if (!desktop || !state.settings.restoreSession) return 0;
  let session = null;
  try { session = JSON.parse(store?.getItem(SESSION_KEY) ?? 'null'); } catch { session = null; }
  if (!session?.docs?.length) return 0;
  const exists = await native.pathsExist(session.docs.map((d) => d.path));
  let n = 0;
  for (const [i, item] of session.docs.entries()) {
    if (!exists[i]) continue;
    try {
      const result = await native.openDocument({ path: item.path });
      const kind = String(result.kind ?? '').toLowerCase();
      const doc = makeDoc({ name: result.name, path: result.path, model: result.doc, kind, format: SAVABLE[kind] ?? null });
      state.docs.push(doc);
      n += 1;
    } catch { /* skipped */ }
  }
  const active = state.docs.find((d) => session.active && samePath(d.path, session.active)) ?? state.docs[0];
  state.activeId = active?.id ?? null;
  return n;
}

/** A design to work in: the open one, or a new one (the tutorial, a drop on the start page). */
async function ensureDesign() {
  if (onDoc()) return activeDoc();
  if (activeDoc()) { await showEditor(); return activeDoc(); }
  return newDesign();
}

// ───────────────────────── adding to the page

/** Where something new goes: the given point, or the middle of the part of the page in view. */
function placeAt(w, h, at) {
  const d = design();
  if (at) return { x: at.x - w / 2, y: at.y - h / 2 };
  return { x: (d.width - w) / 2, y: (d.height - h) / 2 };
}

function addElements(els, label, { select = true } = {}) {
  const v = view();
  if (!v) return [];
  v.page.elements.push(...els);
  v.refresh();
  if (select) v.select(els.map((el) => el.id), { notify: false });
  commit(label);
  return els;
}

/** An item from the side panel (clicked or dropped at page point `at`). */
async function addItem(item, at = null) {
  if (!onDoc()) await ensureDesign();
  const d = design();
  const k = scaleOf(d);
  const brand = state.brand;
  switch (item.kind) {
    case 'shape': {
      const s = 300 * k;
      const wide = /^arrow(Right|Left|Both)$|ribbon|tag|parallelogram|trapezoid|chevron|wave/.test(item.shape);
      const tall = /^arrow(Up|Down)$/.test(item.shape);
      const w = wide ? s * 1.5 : tall ? s * 0.66 : s;
      const h = wide ? s * 0.75 : tall ? s * 1.3 : s;
      const fill = brand.colors[0] ?? '#8b5cf6';
      return addElements([makeElement('shape', { shape: item.shape, fill, ...placeAt(w, h, at), w, h, size: Math.round(36 * k), radius: item.shape === 'roundrect' ? 24 * k : 0 })], 'addShape');
    }
    case 'gradientShape': {
      const s = 360 * k;
      if (item.round) return addElements([makeElement('shape', { shape: 'ellipse', fill: { type: 'radial', cx: 0.5, cy: 0.5, stops: [[0, '#fde047'], [1, '#f97316']] }, ...placeAt(s, s, at), w: s, h: s })], 'addShape');
      return addElements([makeElement('shape', { shape: 'roundrect', radius: 32 * k, fill: { type: 'linear', angle: 135, stops: [[0, '#6d28d9'], [1, '#db2777']] }, ...placeAt(s, s * 0.7, at), w: s, h: s * 0.7 })], 'addShape');
    }
    case 'line': {
      const [startCap, endCap, dash, curve] = LINE_PRESETS[item.preset] ?? LINE_PRESETS[0];
      const len = 400 * k;
      const c = at ?? { x: d.width / 2, y: d.height / 2 };
      const el = makeElement('line', { x1: c.x - len / 2, y1: c.y, x2: c.x + len / 2, y2: c.y + (curve === 'straight' ? 0 : -len * 0.35), startCap, endCap, dash, curve, stroke: '#1f2430', strokeWidth: Math.max(2, 6 * k) });
      syncLineBox(el);
      return addElements([el], 'addLine');
    }
    case 'grid': {
      // A photo grid: frames over the whole page with a thin gap (pictures dropped on them fill them).
      const gap = Math.round(Math.min(d.width, d.height) * 0.012);
      return addElements(gridBoxes(item.grid, { x: 0, y: 0, w: d.width, h: d.height }, gap).map((b) => makeElement('frame', { mask: 'rect', ...b })), 'addGrid');
    }
    case 'frame': {
      const s = 400 * k;
      return addElements([makeElement('frame', { mask: item.shape, ...placeAt(s, s, at), w: s, h: s })], 'addFrame');
    }
    case 'icon': {
      const s = 200 * k;
      return addElements([makeElement('icon', { icon: item.icon, color: brand.colors[0] ?? '#1f2430', ...placeAt(s, s, at), w: s, h: s })], 'addGraphic');
    }
    case 'emoji': {
      const s = 220 * k;
      return addElements([makeElement('emoji', { char: item.char, ...placeAt(s, s, at), w: s, h: s })], 'addSticker');
    }
    case 'text': return addText(item.preset, at);
    case 'combo': return addCombo(item.id, at);
    case 'table': {
      const cols = item.cols ?? 3;
      const rows = item.rows ?? 3;
      const w = Math.min(d.width * 0.8, 180 * cols * k);
      const el = makeElement('table', { rows: Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => (r === 0 ? t('table.header', { n: c + 1 }) : ''))), colW: Array(cols).fill(1 / cols), size: Math.round(24 * k), pad: 12 * k, w, h: 10, headerFill: brand.colors[0] ?? '#4f46e5', font: brand.bodyFont || '' });
      el.h = tableHeight(el);
      Object.assign(el, placeAt(el.w, el.h, at));
      return addElements([el], 'addTable');
    }
    case 'chart': {
      const w = Math.min(d.width * 0.8, 640 * k);
      const h = w * 0.66;
      const sample = chartSample(item.chart);
      const n = sample.values[0].length;
      const labels = { quarters: ['chart.q1', 'chart.q2', 'chart.q3', 'chart.q4'], parts: ['chart.sampleA', 'chart.sampleB', 'chart.sampleC'], one: ['chart.done'], days: ['chart.d1', 'chart.d2', 'chart.d3', 'chart.d4', 'chart.d5', 'chart.d6', 'chart.d7'] }[sample.labels];
      const square = ['progress', 'gauge', 'speedometer', 'waffle'].includes(item.chart);
      const single = sample.values.length === 1 && sample.labels !== 'quarters';
      const el = makeElement('chart', {
        chart: item.chart, ...placeAt(square ? h : w, h, at), w: square ? h : w, h, size: Math.round(20 * k),
        labels: Array.from({ length: n }, (_, i) => t(labels[i])),
        series: sample.values.map((values, i) => ({ name: single ? '' : sample.names ? t(`chart.${sample.names[i]}`) : t(['chart.series1', 'chart.series2', 'chart.series3'][i]), values: [...values] })),
        ...(brand.colors.length >= 3 ? { colors: brand.colors.slice(0, 6) } : {}),
      });
      return addElements([el], 'addChart');
    }
    case 'block': {
      if (!BLOCK_IDS.includes(item.block)) return [];
      const el = buildBlock(item.block, { t, color: brand.colors[0], k });
      // As large as it is drawn for, but never wider or taller than most of the page.
      const fit = Math.min(1, (d.width * 0.9) / el.w, (d.height * 0.9) / el.h);
      const made = fit < 1 ? buildBlock(item.block, { t, color: brand.colors[0], k: k * fit }) : el;
      const place = placeAt(made.w, made.h, at);
      moveBy(made, place.x - made.x, place.y - made.y);
      return addElements([made], 'addBlock');
    }
    case 'qr': {
      const s = 300 * k;
      const text = 'https://example.com';
      const qr = await native.core('qr', { text, ecc: 1 });
      return addElements([makeElement('qr', { text, qr, ...placeAt(s, s, at), w: s, h: s })], 'addQr');
    }
    case 'sticky': {
      const s = 320 * k;
      const el = makeElement('shape', { shape: 'rect', fill: '#fef08a', color: '#1f2937', size: Math.round(34 * k), text: t('sticky.text'), ...placeAt(s, s, at), w: s, h: s, align: 'left', valign: 'top', shadow: { x: 0, y: 6 * k, blur: 18 * k, color: 'rgba(0,0,0,0.22)' } });
      return addElements([el], 'addSticky');
    }
    case 'upload': {
      const u = state.uploads.find((x) => x.id === item.id);
      if (u) return addPicture(u, at, u.name);
      return [];
    }
    case 'mine': return insertMine(item.id, at);
    case 'logo': {
      const l = state.brand.logos[item.index];
      if (l) return addPicture(l, at, t('brand.logo'));
      return [];
    }
    default: return [];
  }
}

function addText(presetId = 'body', at = null) {
  const d = design();
  const k = scaleOf(d);
  const p = TEXT_PRESETS.find((x) => x.id === presetId) ?? TEXT_PRESETS[2];
  const brand = state.brand;
  const font = p.font ?? ((presetId === 'heading' || presetId === 'subheading') ? brand.headingFont : brand.bodyFont) ?? '';
  const el = makeElement('text', { text: t(`textpreset.${p.id}Sample`), size: Math.round(p.size * k), bold: Boolean(p.bold), italic: Boolean(p.italic), font: font || d.defaultFont || '', align: p.align ?? 'left', lineHeight: p.lineHeight ?? 1.3, letterSpacing: p.letterSpacing ?? 0, case: p.case ?? 'none', list: p.list ?? 'none', color: p.color ?? '#1f2430' });
  if (p.list && p.list !== 'none') el.text = t('textpreset.listSample');
  el.w = Math.min(d.width * 0.85, Math.max(el.size * 4, naturalWidth(el) + el.size * 0.5));
  fitTextHeight(el);
  Object.assign(el, placeAt(el.w, el.h, at));
  return addElements([el], 'addText');
}

function addCombo(id, at = null) {
  const d = design();
  const k = scaleOf(d);
  const combo = TEXT_COMBOS.find((c) => c.id === id);
  if (!combo) return [];
  const w = Math.min(d.width * 0.86, 900 * k);
  const els = combo.items.map((it) => {
    const el = makeElement('text', { text: t(it.key), size: Math.round(it.size * k), bold: Boolean(it.bold), italic: Boolean(it.italic), font: it.font ?? '', color: it.color ?? '#1f2430', align: it.align ?? 'center', letterSpacing: it.letterSpacing ?? 0, case: it.case ?? 'none', effect: it.effect ? clone(it.effect) : { kind: 'none' }, curve: it.curve ?? 0, w, y: it.dy * k });
    fitTextHeight(el);
    return el;
  });
  const box = unionBounds(els);
  const c = at ?? { x: d.width / 2, y: d.height / 2 };
  for (const el of els) { el.x = c.x - w / 2; el.y += c.y - box.h / 2 - box.y; }
  return addElements(els, 'addText');
}

/** A picture on the page: as large as fits a good part of the page, keeping its shape. */
function addPicture(pic, at = null, name = '') {
  const d = design();
  const max = Math.min(d.width, d.height) * 0.6;
  const k = Math.min(1, max / Math.max(pic.natW || 1, pic.natH || 1));
  const w = Math.max(8, (pic.natW || 300) * k);
  const h = Math.max(8, (pic.natH || 300) * k);
  // Dropped on an empty frame: the frame takes it.
  if (at) {
    const frame = [...view().page.elements].reverse().find((el) => el.type === 'frame' && !el.locked && at.x >= el.x && at.x <= el.x + el.w && at.y >= el.y && at.y <= el.y + el.h);
    if (frame) {
      Object.assign(frame, { src: pic.src, natW: pic.natW, natH: pic.natH, crop: coverCrop(frame.w, frame.h, pic.natW, pic.natH) });
      view().refresh();
      view().select([frame.id]);
      commit('fillFrame');
      return [frame];
    }
  }
  return addElements([makeElement('image', { src: pic.src, natW: pic.natW, natH: pic.natH, name: name ? stemOf(name) : '', ...placeAt(w, h, at), w, h })], 'addPicture');
}

/** Picture files (chosen, dropped, pasted): kept in Uploads and placed on the page. */
async function insertPictureFiles(files, at = null) {
  if (!onDoc()) await ensureDesign();
  let placed = 0;
  for (const [i, file] of files.entries()) {
    try {
      const src = await native.readPictureUrl(file);
      const pic = await preparePicture(src);
      const name = native.baseName(file.path ?? file.file?.name ?? 'picture');
      const upload = await addUpload({ name, ...pic }).catch(() => null);
      if (upload) state.uploads.unshift(upload);
      addPicture(pic, at ? { x: at.x + i * 30, y: at.y + i * 30 } : null, name);
      placed += 1;
    } catch (error) {
      notify('error', `${t('notice.pictureFailed')} ${error?.message ?? ''}`);
    }
  }
  if (placed) { notify('success', t('notice.picturesAdded', { n: placed })); renderLeftPanel(); }
}

async function choosePictures() {
  const files = await native.chooseFiles([{ name: t('filter.pictures'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'avif', 'svg'] }]);
  if (files.length) await insertPictureFiles(files);
}

/** Pictures into Uploads only (the Uploads panel's button). */
async function uploadPictures() {
  const files = await native.chooseFiles([{ name: t('filter.pictures'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'avif', 'svg'] }]);
  for (const file of files) {
    try {
      const pic = await preparePicture(await native.readPictureUrl(file));
      const upload = await addUpload({ name: native.baseName(file.path), ...pic });
      state.uploads.unshift(upload);
    } catch (error) { notify('error', `${t('notice.pictureFailed')} ${error?.message ?? ''}`); }
  }
  if (files.length) { notify('success', t('notice.uploaded', { n: files.length })); renderLeftPanel(); }
}

/** The start page's "new design from a picture": the files are chosen first, so cancelling makes nothing. */
async function pictureNew(files = null) {
  const list = files ?? await native.chooseFiles([{ name: t('filter.pictures'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'avif', 'svg'] }]);
  if (!list.length) return;
  await newDesign();
  await insertPictureFiles(list);
}

/** The pen's colour in the colour editor (any colour, with its opacity): the format bar and the Draw tab. */
function penColorPopover(anchor) {
  openColorPopover(anchor, { value: state.settings.penColor, brand: state.brand.colors, design: appApi.designColors(), onPick: (c, live) => { if (c && !live) { updateSettings({ penColor: c }, { quiet: true }); appApi.setTool('draw'); } } });
}

/** The table size picker (toolbar, Insert menu, the left panel's Custom tile): drag or move over the
 * grid for columns × rows; the table goes on the page at that size. */
function tablePicker(anchor) {
  const at = anchor?.isConnected ? anchor : toolbarAnchor('table');
  return openTablePicker(at, (cols, rows) => { if (!onDoc()) ensureDesign().then(() => addItem({ kind: 'table', cols, rows })); else addItem({ kind: 'table', cols, rows }); });
}

async function cameraPicture() {
  if (!globalThis.navigator?.mediaDevices?.getUserMedia) { notify('warning', t('camera.unavailable')); return; }
  const shot = await cameraDialog();
  if (!shot) return;
  if (!onDoc()) await ensureDesign();
  const upload = await addUpload({ name: `camera-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.jpg`, ...shot }).catch(() => null);
  if (upload) state.uploads.unshift(upload);
  addPicture(shot, null, t('camera.title'));
  renderLeftPanel();
}

async function pictureFromUrl() {
  const values = await formDialog({ title: t('uploads.url'), icon: 'link', fields: [{ id: 'url', label: t('uploads.urlLabel'), icon: 'link', value: 'https://', autofocus: true }] });
  if (!values?.url) return;
  try {
    const response = await fetch(values.url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    if (!blob.type.startsWith('image/')) throw new Error(t('notice.notPicture'));
    const pic = await preparePicture(await blobToDataUrl(blob));
    if (!onDoc()) await ensureDesign();
    const upload = await addUpload({ name: values.url.split('/').pop() || 'picture', ...pic }).catch(() => null);
    if (upload) state.uploads.unshift(upload);
    addPicture(pic);
    renderLeftPanel();
  } catch (error) {
    notify('error', `${t('notice.pictureFailed')} ${error?.message ?? ''}`);
  }
}

// ───────────────────────── my items: the user's own library (pictures and saved elements)
// They live with the uploads (IndexedDB, lib: 'mine') and show first in the Tools and Elements tabs.
// Copy, cut and paste go through the system clipboard (a picture, or our elements as text) and,
// where it cannot be read, through what was last copied here.

const MINE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'avif', 'svg'];

async function saveMine(entry) {
  const m = await addUpload({ lib: 'mine', ...entry });
  state.mine.unshift(m);
  renderLeftPanel();
  return m;
}

/** Pictures from files (BMP, JPG, GIF, PNG, WebP, AVIF, SVG) into My items. */
async function addMineFiles(files = null) {
  const list = files ?? await native.chooseFiles([{ name: t('filter.pictures'), extensions: MINE_EXTENSIONS }]);
  let n = 0;
  for (const file of list) {
    try {
      const url = file instanceof Blob ? await blobToDataUrl(file) : await native.readPictureUrl(file);
      const pic = await preparePicture(url);
      await saveMine({ type: 'image', name: file.name ?? native.baseName(file.path), ...pic });
      n += 1;
    } catch (error) { notify('error', `${t('notice.pictureFailed')} ${error?.message ?? ''}`); }
  }
  if (n) notify('success', t('mine.added', { n }));
  return n;
}

/** Elements (a copy of them) into My items, with a picture of them for the tile. */
async function mineFromElements(els, name) {
  if (!els?.length) { notify('warning', t('mine.selectFirst')); return null; }
  const pic = await elementsPicture(els, 1).catch(() => null);
  const src = pic?.canvas.toDataURL('image/png') ?? '';
  const m = await saveMine({ type: 'elements', name: name || (els.length === 1 ? elementLabel(els[0]) : t('mine.elements', { n: els.length })), els: snapshot(els), src, natW: pic?.width ?? 0, natH: pic?.height ?? 0 });
  notify('success', t('mine.added', { n: 1 }));
  return m;
}

function insertMine(id, at = null) {
  const m = state.mine.find((x) => x.id === id);
  if (!m) return [];
  if (m.type === 'elements') { pasteElements(snapshot(m.els), at); return selected(); }
  return addPicture(m, at, m.name);
}

async function pictureToClipboard(src, natW, natH) {
  const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = src; });
  const w = Math.max(1, natW || img.naturalWidth);
  const h = Math.max(1, natH || img.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(img, 0, 0, w, h);
  if (desktop) {
    const rgba = canvas.getContext('2d').getImageData(0, 0, w, h).data;
    await native.clipboardWriteImage(w, h, native.toBase64(new Uint8Array(rgba.buffer)));
  } else {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  }
}

/** Copy (or cut) an item: a picture goes to the clipboard as a picture, elements as our elements. */
async function copyMine(id, cut = false) {
  const m = state.mine.find((x) => x.id === id);
  if (!m) return;
  const { id: _, at: __, ...copy } = m;
  state.mineClip = copy;
  state.mineClipAt = Date.now();
  try {
    if (m.type === 'elements') {
      state.clipboard = snapshot(m.els);
      await navigator.clipboard?.writeText?.(CLIP_MARK + JSON.stringify(state.clipboard));
    } else await pictureToClipboard(m.src, m.natW, m.natH);
  } catch { /* the clipboard is not allowed here: pasting in the app still works */ }
  if (cut) await deleteMine(id, { quiet: true });
  notify('info', t(cut ? 'mine.cut' : 'mine.copied', { name: m.name }));
}

async function deleteMine(id, { quiet = false } = {}) {
  await removeUpload(id);
  state.mine = state.mine.filter((x) => x.id !== id);
  renderLeftPanel();
  if (!quiet) notify('info', t('mine.deleted'));
}

async function renameMine(id) {
  const m = state.mine.find((x) => x.id === id);
  if (!m) return;
  const values = await formDialog({ title: t('mine.rename'), icon: 'edit', fields: [{ id: 'name', label: t('mine.name'), icon: 'edit', value: m.name ?? '', autofocus: true }] });
  if (!values?.name?.trim()) return;
  await removeUpload(id);
  const again = await addUpload({ ...m, name: values.name.trim() });
  state.mine = state.mine.map((x) => (x.id === id ? again : x));
  renderLeftPanel();
}

/** Paste into My items: a picture or our elements from the clipboard, else what was copied here. */
async function pasteMine() {
  const internal = () => {
    // The newer of the two copied here: an item of My items, or elements of the design.
    if (state.mineClip && (!state.clipboardAt || state.mineClipAt >= state.clipboardAt)) return saveMine({ ...state.mineClip }).then(() => notify('success', t('mine.added', { n: 1 })));
    if (state.clipboard?.length) return mineFromElements(state.clipboard);
    return null;
  };
  const recent = Math.max(state.mineClipAt ?? 0, state.clipboardAt ?? 0);
  if (recent && Date.now() - recent < 2000) { const done = internal(); if (done) { await done; return; } }
  try {
    if (navigator.clipboard?.read) {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((x) => x.startsWith('image/'));
        if (type) { const blob = await item.getType(type); await addMineFiles([new File([blob], `clipboard.${type.split('/')[1] || 'png'}`, { type })]); return; }
        if (item.types.includes('text/plain')) {
          const text = await (await item.getType('text/plain')).text();
          if (text.startsWith(CLIP_MARK)) { await mineFromElements(JSON.parse(text.slice(CLIP_MARK.length))); return; }
        }
      }
    }
  } catch { /* not allowed: the desktop reads it below */ }
  if (desktop) {
    const all = await native.clipboardReadAll().catch(() => null);
    if (all?.image) {
      const { width, height, rgba } = all.image;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(atob(rgba), (c) => c.charCodeAt(0)), width, height), 0, 0);
      await saveMine({ type: 'image', name: t('mine.clipboardName'), src: canvas.toDataURL('image/png'), natW: width, natH: height });
      notify('success', t('mine.added', { n: 1 }));
      return;
    }
    if (all?.text?.startsWith(CLIP_MARK)) { await mineFromElements(JSON.parse(all.text.slice(CLIP_MARK.length))); return; }
  }
  const done = internal();
  if (done) { await done; return; }
  notify('warning', t('notice.clipboardEmpty'));
}

function mineMenu(id, at) {
  const m = state.mine.find((x) => x.id === id);
  if (!m) return;
  showMenu([
    { label: t('lib.insert'), icon: 'plus', disabled: !onDoc(), run: () => insertMine(id) },
    'sep',
    { label: t('cmd.cut'), icon: commands.cut.icon, key: 'Ctrl+X', run: () => copyMine(id, true).catch(showError) },
    { label: t('cmd.copy'), icon: commands.copy.icon, key: 'Ctrl+C', run: () => copyMine(id).catch(showError) },
    { label: t('cmd.paste'), icon: commands.paste.icon, key: 'Ctrl+V', run: () => pasteMine().catch(showError) },
    'sep',
    ...(m.type === 'image' ? [{ label: t('cmd.setAsBackground'), icon: 'pageBg', disabled: !onDoc(), run: () => setBackground({ image: m.src, imageFit: 'cover', imageOpacity: 1 }) }] : []),
    { label: t('mine.rename'), icon: 'edit', run: () => renameMine(id).catch(showError) },
    { label: t('mine.delete'), icon: 'trash', danger: true, run: () => deleteMine(id).catch(showError) },
  ], at);
}

function mineAction(action, id) {
  switch (action) {
    case 'add': return addMineFiles().catch(showError);
    case 'selection': return mineFromElements(selected()).catch(showError);
    case 'paste': return pasteMine().catch(showError);
    case 'copy': return copyMine(id).catch(showError);
    case 'cut': return copyMine(id, true).catch(showError);
    case 'delete': return deleteMine(id).catch(showError);
    default: return null;
  }
}

function mineAreaMenu(at) {
  showMenu([
    { label: t('mine.addFiles'), icon: 'importFile', run: () => addMineFiles().catch(showError) },
    { label: t('mine.addSelection'), icon: 'plus', disabled: !onDoc() || !selected().length, run: () => mineFromElements(selected()).catch(showError) },
    'sep',
    { label: t('cmd.paste'), icon: commands.paste.icon, key: 'Ctrl+V', run: () => pasteMine().catch(showError) },
  ], at);
}

// ───────────────────────── clipboard

function copySelection(cut = false) {
  const els = selected();
  if (!els.length) return false;
  state.clipboard = snapshot(els);
  state.clipboardAt = Date.now();
  const text = CLIP_MARK + JSON.stringify(state.clipboard);
  try { navigator.clipboard?.writeText?.(text).catch(() => {}); } catch { /* not allowed */ }
  if (cut) change('cut', (p) => ops.remove(p, els.map((el) => el.id)));
  if (cut) view().select([]);
  notify('info', t(cut ? 'notice.cut' : 'notice.copied', { n: els.length }));
  return true;
}

function pasteElements(list, at = null) {
  const v = view();
  if (!v) return;
  const ids = ops.paste(v.page, list, design(), at);
  v.refresh();
  v.select(ids, { notify: false });
  commit('paste');
}

/** Text pasted: a new text box (a link becomes a QR code when Shift is held). */
function pasteText(text) {
  const d = design();
  const k = scaleOf(d);
  const el = makeElement('text', { text: text.slice(0, 20000), size: Math.round(32 * k), font: state.brand.bodyFont || d.defaultFont || '' });
  el.w = Math.min(d.width * 0.8, Math.max(el.size * 4, naturalWidth(el) + 4));
  fitTextHeight(el);
  Object.assign(el, placeAt(el.w, el.h, null));
  addElements([el], 'paste');
}

/** The Paste command (menus, toolbar): what is on the clipboard, read through the API. */
async function pasteFromClipboard() {
  if (!onDoc()) await ensureDesign();
  try {
    if (navigator.clipboard?.read) {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const pic = item.types.find((type) => type.startsWith('image/'));
        if (pic) { const p = await preparePicture(await blobToDataUrl(await item.getType(pic))); addPicture(p); return; }
        if (item.types.includes('text/plain')) { handlePastedText(await (await item.getType('text/plain')).text()); return; }
      }
    }
  } catch { /* not allowed: the desktop reads it below */ }
  if (desktop) {
    const all = await native.clipboardReadAll().catch(() => null);
    if (all?.image) {
      const { width, height, rgba } = all.image;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const bytes = Uint8ClampedArray.from(atob(rgba), (c) => c.charCodeAt(0));
      canvas.getContext('2d').putImageData(new ImageData(bytes, width, height), 0, 0);
      addPicture({ src: canvas.toDataURL('image/png'), natW: width, natH: height });
      return;
    }
    if (all?.text) { handlePastedText(all.text); return; }
  }
  if (state.clipboard) { pasteElements(state.clipboard); return; }
  notify('warning', t('notice.clipboardEmpty'));
}

function handlePastedText(text) {
  if (text.startsWith(CLIP_MARK)) {
    try { pasteElements(JSON.parse(text.slice(CLIP_MARK.length))); return; } catch { /* plain text then */ }
  }
  if (/^\s*<svg[\s>]/i.test(text)) {
    preparePicture(`data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(text)))}`).then((p) => addPicture(p)).catch(() => pasteText(text));
    return;
  }
  if (text.trim()) pasteText(text);
}

/** Ctrl+V and the browser's paste: pictures, our elements, SVG, text. */
async function onPaste(event) {
  if (!onDoc() || event.target.closest?.('input, textarea, [contenteditable]') || dialogOpen()) return;
  const data = event.clipboardData;
  if (!data) return;
  event.preventDefault();
  const files = [...data.files].filter((f) => f.type.startsWith('image/'));
  if (files.length) {
    for (const f of files) {
      const p = await preparePicture(await blobToDataUrl(f));
      const upload = await addUpload({ name: f.name || 'clipboard.png', ...p }).catch(() => null);
      if (upload) state.uploads.unshift(upload);
      addPicture(p);
    }
    renderLeftPanel();
    return;
  }
  const text = data.getData('text/plain');
  if (text) { handlePastedText(text); return; }
  const html = data.getData('text/html');
  const img = html && /<img[^>]+src="([^"]+)"/i.exec(html)?.[1];
  if (img) { preparePicture(img).then((p) => addPicture(p)).catch(() => {}); return; }
  if (state.clipboard) pasteElements(state.clipboard);
}

function onCopy(event, cut) {
  if (!onDoc() || event.target.closest?.('input, textarea, [contenteditable]') || dialogOpen() || !selected().length) return;
  const els = selected();
  state.clipboard = snapshot(els);
  state.clipboardAt = Date.now();
  event.clipboardData?.setData('text/plain', CLIP_MARK + JSON.stringify(state.clipboard));
  event.preventDefault();
  if (cut) { change('cut', (p) => ops.remove(p, els.map((el) => el.id))); view().select([]); }
}

/** The selection as a picture on the clipboard (Copy as picture). */
async function copyAsPicture() {
  const els = selected();
  if (!els.length) return;
  const pic = await elementsPicture(els, 2);
  if (!pic) return;
  try {
    if (desktop) {
      const rgba = pic.canvas.getContext('2d').getImageData(0, 0, pic.width, pic.height).data;
      await native.clipboardWriteImage(pic.width, pic.height, native.toBase64(new Uint8Array(rgba.buffer)));
    } else await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([pic.png], { type: 'image/png' }) })]);
    notify('success', t('notice.copiedPicture'));
  } catch (error) { showError(error); }
}

// ───────────────────────── dropping files

async function dropFiles(files, at) {
  const pictures = files.filter((f) => native.isPicture(f.path ?? f.file?.name ?? ''));
  const others = files.filter((f) => !pictures.includes(f));
  for (const file of others) await openFile(file).catch(showError);
  if (!pictures.length) return;
  let point = null;
  if (onDoc() && at) {
    const v = view();
    const i = v.pageAt(at.x, at.y);
    if (i >= 0) { v.setPage(i); point = v.toPage(at.x, at.y, i); }
  }
  if (!onDoc() && !others.length && state.docs.length === 0) {
    // On the start page: a picture opens as a design of its own size.
    for (const file of pictures) await openFile(file).catch(showError);
    return;
  }
  await insertPictureFiles(pictures, point);
}

// ───────────────────────── properties (the right panel and the context bar)

const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) {
    if (o[k] == null || typeof o[k] !== 'object') o[k] = /^\d+$/.test(k) ? [] : {};
    o = o[k];
  }
  o[keys[keys.length - 1]] = value;
}

const TEXT_PROPS = new Set(['font', 'size', 'bold', 'italic', 'underline', 'strike', 'color', 'align', 'valign', 'case', 'list', 'lineHeight', 'letterSpacing', 'effect']);

/** A property of every selected element that has it (live: while a slider or picker moves). */
function setProp(path, value, { live = false } = {}) {
  const v = view();
  if (!v) return;
  const top = path.split('.')[0];
  if (!v.selection.length) { setToolProp(path, value, { live }); return; }
  // A group passes a change of its text on to the texts in it.
  const els = selected().filter((el) => !el.locked || ['locked', 'name'].includes(path)).flatMap((el) => (el.type === 'group' && TEXT_PROPS.has(top) ? textElements([el]) : [el]));
  if (!els.length) return;
  const d = design();
  const unitProps = new Set(['x', 'y', 'w', 'h', 'x1', 'y1', 'x2', 'y2']);
  for (const el of els) {
    if (!(top in el) && !['shadow', 'link', 'name', 'alt', 'anim', 'effect', 'adjust', 'filter', 'mask', 'radius', 'stroke', 'strokeWidth'].includes(top)) continue;
    let val = value;
    if (unitProps.has(path)) val = Number(value) * ({ px: 1, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, pt: 96 / 72 }[d.unit || 'px'] ?? 1);
    if (path === 'opacity') val = Number(value) / 100;
    if (path === 'w' || path === 'h') val = Math.max(1, val);
    if (path === 'shadow') { el.shadow = value ? { x: 0, y: 8 * scaleOf(d), blur: 18 * scaleOf(d), color: 'rgba(0,0,0,0.3)' } : null; continue; }
    if (path === 'fill' && isGradient(value) === false && typeof value !== 'string') continue;
    if (['x1', 'y1', 'x2', 'y2'].includes(path)) { el[path] = val; syncLineBox(el); continue; }
    if (path === 'x' || path === 'y') { moveBy(el, path === 'x' ? val - el.x : 0, path === 'y' ? val - el.y : 0); continue; }
    if (path === 'filter') { el.filter = value; continue; }
    if (path === 'text' && el.type === 'qr') { el.text = value; continue; }
    setPath(el, path, val);
    if (el.type === 'text' && ['text', 'size', 'font', 'bold', 'italic', 'lineHeight', 'letterSpacing', 'case', 'list', 'w', 'curve'].includes(top)) fitTextHeight(el);
    if (el.type === 'table') el.h = Math.max(el.h, tableHeight(el));
    if (el.type === 'image' && ['w', 'h'].includes(path)) el.crop = coverCrop(el.w, el.h, el.natW, el.natH);
  }
  v.refresh();
  if (live) { renderSelectionStatus(); return; }
  commit(`prop:${path}`, { merge: true });
  if (path === 'text' && els.some((el) => el.type === 'qr')) refreshQr(els.filter((el) => el.type === 'qr'));
  if (path === 'ecc') refreshQr(els.filter((el) => el.type === 'qr'));
}

/** The tool in use as an element with its settings (null: the tool makes none, or something is selected). */
const toolEl = () => { const v = onDoc() ? view() : null; return v && !v.selection.length ? toolElement(v.tool, state.settings.toolProps, scaleOf()) : null; };
/** What the property panel shows: the selection's first element, or the tool. */
const propTarget = () => selected()[0] ?? toolEl();
/** A property of the tool in use: what it makes from now on. */
function setToolProp(path, value, { live = false } = {}) {
  if (!toolEl()) return;
  const toolProps = withToolProp(state.settings.toolProps, view().tool, path, value, scaleOf());
  if (live) { state.settings.toolProps = toolProps; return; }
  updateSettings({ toolProps }, { quiet: true });
}

async function refreshQr(els) {
  for (const el of els) {
    try { el.qr = await native.core('qr', { text: el.text || ' ', ecc: Number(el.ecc ?? 1) }); } catch (error) { notify('error', String(error?.message ?? error)); }
  }
  view()?.refresh();
  commit('qr', { merge: true });
}

function applyColor(c) {
  const els = selected();
  if (!els.length) { setBackground({ color: c, gradient: null }); return; }
  for (const el of els) {
    const key = { shape: 'fill', line: 'stroke', icon: 'color', text: 'color', draw: 'color', qr: 'fg', table: 'headerFill' }[el.type];
    if (key) el[key] = c;
  }
  view().refresh();
  commit('color');
}

function setBackground(patch, { live = false } = {}) {
  const v = view();
  if (!v) return;
  const bg = v.page.background ?? (v.page.background = { color: '#ffffff' });
  for (const [k, val] of Object.entries(patch)) { if (val === null) delete bg[k]; else bg[k] = val; }
  v.renderPage();
  if (live) return;
  commit('background', { merge: true });
  if (state.settings.leftTab === 'background') renderLeftPanel();
}

function setPageProp(key, value) {
  const v = view();
  if (!v) return;
  v.page[key] = key === 'duration' ? Math.max(1, Number(value) || 5) : value;
  if (key === 'name' || key === 'hidden') v.build();
  commit(`page:${key}`, { merge: true });
}

/** The right panel's buttons (data-action). */
async function propAction(action, button) {
  const v = view();
  if (!v) return;
  const ids = v.selection;
  const [verb, a, b] = action.split(':');
  const pageSize = design();
  switch (verb) {
    case 'align': change('align', (p) => ops.align(p, ids, a, pageSize)); return;
    case 'distribute': change('distribute', (p) => ops.distribute(p, ids, a)); return;
    case 'order': change('order', (p) => ops.order(p, ids, a)); return;
    case 'flip': change('flip', (p) => ops.flip(p, ids, a)); return;
    case 'lock': change('lock', (p) => ops.lock(p, ids)); return;
    case 'duplicate': run('duplicate'); return;
    case 'delete': run('delete'); return;
    case 'group': run('group'); return;
    case 'ungroup': run('ungroup'); return;
    case 'toggle': { const el = propTarget(); if (el) setProp(a, !el[a]); return; }
    case 'set': { const el = propTarget(); if (el) setProp(a, a === 'case' && el.case === b ? 'none' : a === 'list' && el.list === b ? 'none' : b); return; }
    case 'crop': run('crop'); return;
    case 'replacePicture': return replacePicture();
    case 'removeBackground': return removeBg();
    case 'pictureColors': return addPictureColorsToBrand();
    case 'setAsBackground': return setPictureAsBackground();
    case 'detachPicture': { const el = selected()[0]; if (!el) return; change('detach', (p) => { const pic = makeElement('image', { src: el.src, natW: el.natW, natH: el.natH, x: el.x + 30, y: el.y + 30, w: el.w, h: el.w * (el.natH / el.natW) }); el.src = ''; p.elements.push(pic); }); return; }
    case 'resetAdjust': setProp('adjust', {}); setProp('filter', 'none'); return;
    case 'shapeMenu': return shapeMenu(button);
    case 'iconMenu': return iconMenu(button);
    case 'chartMenu': { const el = selected()[0]; if (el?.type === 'chart') showMenu(chartKindItems(appApi, el.chart), button); return; }
    case 'toolReset': { const { [toolKey(v.tool)]: _, ...rest } = state.settings.toolProps; updateSettings({ toolProps: rest }, { quiet: true }); return; }
    case 'reverseLine': change('reverse', () => { for (const el of selected()) if (el.type === 'line') { [el.x1, el.y1, el.x2, el.y2, el.startCap, el.endCap] = [el.x2, el.y2, el.x1, el.y1, el.endCap, el.startCap]; } }); return;
    case 'table': return tableAction(a);
    case 'chart': return chartAction(a);
    case 'animAll': { const anim = selected()[0]?.anim; if (anim) change('animate', (p) => { p.elements.forEach((el, i) => { el.anim = { ...anim, delay: Math.round(i * 0.15 * 100) / 100 }; }); }); return; }
    case 'animClear': change('animate', (p) => { for (const el of p.elements) el.anim = { kind: 'none', duration: 0.6, delay: 0 }; }); return;
    case 'transitionAll': { const tr = v.page.transition; change('transition', (p, d) => { for (const pg of d.pages) pg.transition = tr; }); notify('success', t('notice.transitionAll')); return; }
    case 'present': run('present'); return;
    case 'page': pageCommand(a, v.current); return;
    case 'resizeDesign': run('resize'); return;
    case 'find': return findAction(a);
    default:
  }
}

async function replacePicture() {
  const el = selected()[0];
  if (!el) return;
  const files = await native.chooseFiles([{ name: t('filter.pictures'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'avif', 'svg'] }], { multiple: false });
  if (!files.length) return;
  const pic = await preparePicture(await native.readPictureUrl(files[0]));
  change('replacePicture', () => {
    Object.assign(el, { src: pic.src, natW: pic.natW, natH: pic.natH });
    if (el.type === 'image') el.h = el.w * (pic.natH / pic.natW);
    el.crop = coverCrop(el.w, el.h, pic.natW, pic.natH);
  });
}

async function removeBg() {
  const el = selected()[0];
  if (!el?.src) return;
  const values = await formDialog({ title: t('cmd.removeBackground'), icon: 'transparentBg', fields: [{ id: 'tolerance', label: t('bgremove.tolerance'), icon: 'quality', type: 'number', value: 30, min: 0, max: 100, step: 5 }], note: t('bgremove.note') });
  if (!values) return;
  const out = await busy(t('bgremove.working'), () => removeBackground(el.src, values.tolerance));
  change('removeBackground', () => { Object.assign(el, out); if (el.type === 'image') el.crop = el.crop ?? { x: 0, y: 0, w: 1, h: 1 }; });
  notify('success', t('bgremove.done'));
}

async function addPictureColorsToBrand() {
  const el = selected()[0];
  if (!el?.src) return;
  const colors = await pictureColors(el.src, 6);
  brandChange((b) => { for (const c of colors) if (!b.colors.includes(c)) b.colors.push(c); });
  updateSettings({ leftOpen: true, leftTab: 'brand' }, { quiet: true });
  notify('success', t('notice.colorsTaken', { n: colors.length }));
}

function setPictureAsBackground() {
  const el = selected()[0];
  if (!el?.src) return;
  change('background', (p) => {
    p.background = { ...(p.background ?? {}), image: el.src, imageFit: 'cover', imageOpacity: 1 };
    p.elements = p.elements.filter((x) => x !== el);
  });
  view().select([]);
}

function tableAction(a) {
  const el = selected()[0];
  if (el?.type !== 'table') return;
  if (a === 'csv') { csvInto(el, 'table'); return; }
  change('table', () => {
    const cols = Math.max(1, ...el.rows.map((r) => r.length));
    if (a === 'rowAdd') el.rows.push(Array(cols).fill(''));
    if (a === 'rowDel' && el.rows.length > 1) el.rows.pop();
    if (a === 'colAdd') { el.rows.forEach((r) => r.push('')); el.colW = Array(cols + 1).fill(1 / (cols + 1)); el.w *= (cols + 1) / cols; }
    if (a === 'colDel' && cols > 1) { el.rows.forEach((r) => r.pop()); el.colW = Array(cols - 1).fill(1 / (cols - 1)); el.w *= (cols - 1) / cols; }
    el.h = tableHeight(el);
  });
}

function chartAction(a) {
  const el = selected()[0];
  if (el?.type !== 'chart') return;
  if (a === 'csv') { csvInto(el, 'chart'); return; }
  change('chart', () => {
    if (a === 'rowAdd') { el.labels.push(`${el.labels.length + 1}`); el.series.forEach((s) => s.values.push(0)); }
    if (a === 'rowDel' && el.labels.length > 1) { el.labels.pop(); el.series.forEach((s) => s.values.pop()); }
    if (a === 'seriesAdd') el.series.push({ name: t('chart.seriesN', { n: el.series.length + 1 }), values: el.labels.map(() => 0) });
    if (a === 'seriesDel' && el.series.length > 1) el.series.pop();
  });
}

/** Data typed or pasted as CSV/TSV into a table or chart. */
async function csvInto(el, kind) {
  const current = kind === 'table' ? el.rows.map((r) => r.join('\t')).join('\n') : [['', ...el.series.map((s) => s.name)].join('\t'), ...el.labels.map((l, i) => [l, ...el.series.map((s) => s.values[i] ?? '')].join('\t'))].join('\n');
  let text = current;
  const result = await openDialog({
    id: 'csv', title: t(kind === 'table' ? 'cmd.tableFromCsv' : 'cmd.chartFromCsv'), icon: 'csvFile', width: 620,
    body: `<p class="muted">${escapeHtml(t('csv.note'))}</p><textarea class="csv-area" rows="12" spellcheck="false">${escapeHtml(current)}</textarea>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
    onButton: (id, box) => { text = box.querySelector('textarea').value; return true; },
  });
  if (result !== 'ok') return;
  const sep = text.includes('\t') ? '\t' : text.includes(';') && !text.includes(',') ? ';' : ',';
  const rows = await native.core('csv', { text, sep });
  if (!rows.length) return;
  change('data', () => {
    if (kind === 'table') {
      const cols = Math.max(...rows.map((r) => r.length));
      el.rows = rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? ''));
      el.colW = Array(cols).fill(1 / cols);
      el.h = tableHeight(el);
    } else {
      const head = rows[0];
      const body = rows.slice(1);
      el.labels = body.map((r) => r[0] ?? '');
      el.series = head.slice(1).map((name, k) => ({ name, values: body.map((r) => Number(String(r[k + 1] ?? '').replace(/[^0-9.-]/g, '')) || 0) }));
      if (!el.series.length) el.series = [{ name: '', values: body.map(() => 0) }];
    }
  });
}

function shapeMenu(anchor) {
  const el = propTarget();
  showMenu(shapeKindItems(el?.shape, (id) => { if (selected().length) setProp('shape', id); else view().setTool(`shape:${id}`); }), anchor);
}

function iconMenu(anchor) {
  showMenu(Object.keys(GRAPHIC_ICONS).map((id) => ({ label: t(`graphic.${id}`, null, id), icon: 'star', run: () => setProp('icon', id) })), anchor);
}

/** Every colour of the design changed to another (the Design tab). */
/** A colour of the design changed everywhere: the design shows each step as it is picked (from the
 * pages as they were), and the last one is kept as one change. */
function replaceDesignColor(from, anchor) {
  const d = design();
  const base = clone(d.pages);
  openColorPopover(anchor, {
    value: from, brand: state.brand.colors, design: colorsOf(d), onPick: (to, live) => {
      if (!to || typeof to !== 'string' || design() !== d) return;
      d.pages = clone(base);
      const n = to.toLowerCase() === from.toLowerCase() ? 0 : replaceColor(d, from, to);
      view().build();
      if (live) { view().renderPage?.(); return; }
      commit('replaceColor');
      if (n) notify('success', t('notice.colorReplaced', { n }));
    },
  });
}

function copyColorCode(c) {
  try { navigator.clipboard?.writeText?.(c).catch(() => {}); } catch { /* not allowed */ }
  notify('info', `${t('notice.copied')} ${c}`);
}

// ───────────────────────── find and replace (text on every page)

function findAction(a) {
  const d = design();
  const q = state.find.query;
  if (!d || !q) return;
  const hits = textsOf(d).filter((h) => h.text.toLowerCase().includes(q.toLowerCase()));
  if (a === 'all') {
    let n = 0;
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    for (const h of hits) {
      if (h.cell) { h.el.rows[h.cell[0]][h.cell[1]] = h.text.replace(re, () => { n += 1; return state.find.replace; }); } else { h.el.text = h.text.replace(re, () => { n += 1; return state.find.replace; }); if (h.el.type === 'text') fitTextHeight(h.el); }
    }
    view().build();
    commit('replace');
    state.find.status = t('find.replaced', { n });
    renderRightPanel();
    return;
  }
  if (!hits.length) { state.find.status = t('find.none'); renderRightPanel(); return; }
  if (a === 'replace' && state.find.index >= 0 && hits[state.find.index % hits.length]) {
    const h = hits[state.find.index % hits.length];
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    if (h.cell) h.el.rows[h.cell[0]][h.cell[1]] = h.text.replace(re, state.find.replace); else { h.el.text = h.text.replace(re, state.find.replace); if (h.el.type === 'text') fitTextHeight(h.el); }
    view().build();
    commit('replace');
  }
  state.find.index = a === 'prev' ? (state.find.index - 1 + hits.length) % hits.length : (state.find.index + 1) % hits.length;
  const h = hits[state.find.index];
  const v = view();
  v.setPage(h.page, { scroll: true });
  const topEl = v.page.elements.find((el) => el === h.el || (el.type === 'group' && findElement({ elements: [el] }, h.el.id)));
  if (topEl) v.select([topEl.id]);
  state.find.status = t('find.status', { n: state.find.index + 1, total: hits.length });
  renderRightPanel();
}

// ───────────────────────── pages

function pageCommand(action, i) {
  const v = view();
  const d = design();
  if (!v || !d) return;
  const k = Math.max(0, Math.min(d.pages.length - 1, i));
  switch (action) {
    case 'add':
    case 'append': {
      const at = action === 'append' ? d.pages.length : k + 1;
      const bg = d.pages[k]?.background?.color ?? '#ffffff';
      d.pages.splice(at, 0, makePage(bg));
      v.build();
      v.setPage(at);
      v.scrollToPage(at);
      commit('addPage');
      break;
    }
    case 'duplicate': {
      const copy = snapshot(d.pages[k]);
      copy.id = uid('p');
      walk(copy.elements, (el) => { el.id = uid('e'); });
      d.pages.splice(k + 1, 0, copy);
      v.build();
      v.setPage(k + 1);
      v.scrollToPage(k + 1);
      commit('duplicatePage');
      break;
    }
    case 'delete': {
      if (d.pages.length < 2) return;
      const pg = d.pages[k];
      const doIt = () => { d.pages.splice(k, 1); v.current = Math.min(v.current, d.pages.length - 1); v.selection = []; v.build(); commit('deletePage'); renderStrip(); };
      if (pg.elements.length) confirmDialog({ title: t('page.delete'), message: t('confirm.deletePage', { n: k + 1 }), yes: t('page.delete'), danger: true, icon: 'pageDelete' }).then((a) => { if (a === 'yes') doIt(); });
      else doIt();
      return;
    }
    case 'up':
    case 'down': {
      const j = action === 'up' ? k - 1 : k + 1;
      if (j < 0 || j >= d.pages.length) return;
      [d.pages[k], d.pages[j]] = [d.pages[j], d.pages[k]];
      v.current = j;
      v.build();
      commit('movePage');
      break;
    }
    case 'hide': d.pages[k].hidden = !d.pages[k].hidden; v.build(); commit('hidePage'); break;
    default: return;
  }
  renderStrip();
}

function movePage(from, to) {
  const d = design();
  if (!d || from === to) return;
  const [p] = d.pages.splice(from, 1);
  d.pages.splice(to, 0, p);
  view().current = to;
  view().build();
  commit('movePage');
  renderStrip();
}

function goPage(i) {
  view()?.setPage(i, { scroll: true });
}

// ───────────────────────── pages: picking several (Ctrl+click, Shift+click), deleting them, their menu

/** The pages picked in the strip and the Pages tab (two or more; one is just the current page). */
function pagePicks() {
  const v = view();
  if (!v || !onDoc()) return [];
  const n = design().pages.length;
  v.pagePicks = (v.pagePicks ?? []).filter((i) => i < n);
  return v.pagePicks;
}

function setPagePicks(list) {
  const v = view();
  if (!v) return;
  v.pagePicks = [...new Set(list)].sort((a, b) => a - b);
  renderStrip();
  renderLeftPanel();
}

/** A click on a page: plain goes to it; Ctrl adds or takes it out; Shift picks the run from the last one. */
function pickPage(i, event) {
  const v = view();
  if (!v) return;
  if (event?.shiftKey) {
    const a = v.pageAnchor ?? v.current;
    const [lo, hi] = a < i ? [a, i] : [i, a];
    goPage(i);
    setPagePicks(Array.from({ length: hi - lo + 1 }, (_, k) => lo + k));
    return;
  }
  if (event?.ctrlKey || event?.metaKey) {
    const picks = new Set(pagePicks().length ? pagePicks() : [v.current]);
    if (picks.has(i) && picks.size > 1) picks.delete(i); else picks.add(i);
    v.pageAnchor = i;
    goPage(picks.has(i) ? i : [...picks][0]);
    setPagePicks(picks.size > 1 ? [...picks] : []);
    return;
  }
  v.pageAnchor = i;
  const had = pagePicks().length;
  goPage(i);
  if (had) setPagePicks([]);
}

/** Deletes these pages at once (one question when any has something on it); one page always stays. */
function deletePages(list) {
  const d = design();
  const v = view();
  if (!d || !v) return;
  const del = [...new Set(list)].filter((i) => i >= 0 && i < d.pages.length).sort((a, b) => b - a);
  if (!del.length) return;
  if (del.length === 1) { v.pagePicks = []; pageCommand('delete', del[0]); return; }
  if (del.length >= d.pages.length) { notify('warning', t('page.keepOne')); return; }
  const doIt = () => {
    const before = del.filter((i) => i < v.current).length;
    for (const i of del) d.pages.splice(i, 1);
    v.current = Math.max(0, Math.min(d.pages.length - 1, v.current - before));
    v.pagePicks = [];
    v.selection = [];
    v.build();
    commit('deletePage');
    renderStrip();
  };
  if (del.some((i) => d.pages[i].elements.length)) {
    confirmDialog({ title: t('page.deleteSelected', { n: del.length }), message: t('confirm.deletePages', { n: del.length }), yes: t('page.delete'), danger: true, icon: 'pageDelete' }).then((a) => { if (a === 'yes') doIt(); });
  } else doIt();
}

/** The delete button of page i: the picked pages when it is one of them, else that page. */
function deletePageAt(i) {
  const picks = pagePicks();
  deletePages(picks.length > 1 && picks.includes(i) ? picks : [i]);
}

/** The menu of a page (the strip and the Pages tab). */
/** Names page i (the page strip shows the name; empty gives back "Page n"). */
async function renamePage(i) {
  const p = design()?.pages[i];
  if (!p) return;
  const values = await formDialog({ title: t('page.rename'), icon: 'edit', fields: [{ id: 'name', label: t('props.pageName'), icon: 'tag', value: p.name ?? '', placeholder: t('page.label', { n: i + 1 }), autofocus: true }] });
  if (!values) return;
  goPage(i);
  setPageProp('name', values.name.trim());
  renderStrip();
}

function pageMenu(i, at) {
  const d = design();
  const picks = pagePicks();
  const many = picks.length > 1 && picks.includes(i);
  if (!many) goPage(i);
  const all = { label: t('page.selectAll'), icon: commands.selectAll.icon, disabled: d.pages.length < 2, run: () => setPagePicks(d.pages.map((_, k) => k)) };
  if (many) {
    showMenu([
      { label: t('page.deleteSelected', { n: picks.length }), icon: 'pageDelete', danger: true, disabled: picks.length >= d.pages.length, run: () => deletePages(picks) },
      'sep', all,
      { label: t('page.clearPicks'), icon: 'close', run: () => setPagePicks([]) },
    ], at);
    return;
  }
  showMenu([
    { label: t('page.rename'), icon: 'edit', run: () => renamePage(i).catch(showError) },
    'sep',
    { label: t('page.addAfter'), icon: 'pageAdd', run: () => pageCommand('add', i) },
    { label: t('page.duplicate'), icon: 'pageDuplicate', run: () => pageCommand('duplicate', i) },
    { label: t(d.pages[i].hidden ? 'page.show' : 'page.hide'), icon: 'eye', run: () => pageCommand('hide', i) },
    { label: t('page.up'), icon: 'chevronUp', disabled: i === 0, run: () => pageCommand('up', i) },
    { label: t('page.down'), icon: 'chevronDown', disabled: i === d.pages.length - 1, run: () => pageCommand('down', i) },
    'sep', all,
    'sep', { label: t('page.delete'), icon: 'pageDelete', danger: true, disabled: d.pages.length < 2, run: () => deletePageAt(i) },
  ], at);
}

/** The menu of the left panel: for what is under the pointer (a layer, a library item, an upload …). */
function leftPanelMenu(event) {
  const el = event.target;
  const at = { left: event.clientX, top: event.clientY };
  const layer = el.closest('[data-layer]');
  if (layer && onDoc()) {
    const id = layer.dataset.layer;
    const v = view();
    if (!v.selection.includes(id)) selectLayer(id, false);
    const one = findElement(design().pages[v.current], id)?.el;
    showMenu([
      { label: t('submenu.format'), icon: 'formatShape', items: tidyItems(formatItems(menuApi, selected())), disabled: selected().every((x) => x.locked) },
      { label: t('menu.renameLayer'), icon: 'edit', run: () => renameLayer(id).catch(showError) }, 'sep',
      ...menuItems(['duplicate', 'copy', 'cut', 'sep', 'bringFront', 'bringForward', 'sendBackward', 'sendBack', 'sep']),
      { label: t(one?.hidden ? 'layers.show' : 'layers.hide'), icon: 'eye', run: () => toggleLayer(id, 'hidden') },
      { label: t(one?.locked ? 'layers.unlock' : 'layers.lock'), icon: 'lock', run: () => toggleLayer(id, 'locked') },
      'sep', ...menuItems(['delete']),
    ], at);
    return true;
  }
  const upload = el.closest('[data-upload-menu]');
  if (upload) { uploadMenu(upload.dataset.uploadMenu, at); return true; }
  const mine = el.closest('[data-mine]');
  if (mine) { mineMenu(mine.dataset.mine, at); return true; }
  if (el.closest('[data-section="mine"]')) { mineAreaMenu(at); return true; }
  const item = el.closest('[data-item]');
  if (item) {
    const spec = JSON.parse(item.dataset.item);
    if (spec.kind === 'upload') { uploadMenu(spec.id, at); return true; }
    showMenu([{ label: t('lib.insert'), icon: 'plus', disabled: !onDoc(), run: () => addItem(spec) }], at);
    return true;
  }
  const tpl = el.closest('[data-template]');
  if (tpl) {
    showMenu([
      { label: t('lib.useTemplate'), icon: 'template', run: () => useTemplate(tpl.dataset.template).catch(showError) },
      { label: t('lib.templateNew'), icon: 'file', run: () => newFromTemplate(tpl.dataset.template).catch(showError) },
    ], at);
    return true;
  }
  const swatch = el.closest('[data-apply-color], [data-brand-color-take]');
  if (swatch) {
    const c = swatch.dataset.applyColor ?? swatch.dataset.brandColorTake;
    const own = state.brand.colors.includes(c);
    showMenu([
      { label: t('brand.applyColor'), icon: 'fillColor', disabled: !onDoc(), run: () => applyColor(c) },
      { label: t('props.copyColor'), icon: 'copy', run: () => copyColorCode(c) }, 'sep',
      own ? { label: t('brand.removeColor'), icon: 'trash', danger: true, run: () => brandChange((b) => { b.colors = b.colors.filter((x) => x !== c); }) }
        : { label: t('props.colorToBrand'), icon: 'star', run: () => brandChange((b) => b.colors.push(c)) },
    ], at);
    return true;
  }
  const bg = el.closest('[data-bg-color], [data-bg-pattern], [data-bg-gradient]');
  if (bg) {
    showMenu([{ label: t('lib.applyBackground'), icon: 'pageBg', disabled: !onDoc(), run: () => bg.click() }], at);
    return true;
  }
  // Anywhere else: what the panel itself can do.
  const keys = el.closest('#left-panel')?.querySelector('[data-fold-keys]');
  const s = state.settings;
  const items = [];
  if (s.leftTab === 'layers' && onDoc()) items.push(...menuItems(['selectAll', 'deselect']), 'sep');
  if (s.leftTab === 'uploads') items.push({ label: t('uploads.add'), icon: 'importFile', run: () => panelAction('upload').catch(showError) }, 'sep');
  if (keys) {
    const fold = (on) => { const list = new Set(s.libFolded ?? []); for (const k of keys.dataset.foldKeys.split(' ').filter(Boolean)) { if (on) list.add(k); else list.delete(k); } updateSettings({ libFolded: [...list] }, { quiet: true }); };
    items.push({ label: t('panel.foldAll'), icon: 'chevronUp', run: () => fold(true) }, { label: t('panel.unfoldAll'), icon: 'chevronDown', run: () => fold(false) }, 'sep');
  }
  items.push({ label: t('panel.close'), icon: 'panelFoldLeft', run: () => updateSettings({ leftOpen: false }, { quiet: true }) });
  showMenu(items, at);
  return true;
}

// ───────────────────────── layers

function toggleLayer(id, key) {
  change(key === 'hidden' ? 'hide' : 'lock', (p) => { const el = p.elements.find((x) => x.id === id); if (el) el[key] = !el[key]; });
}

async function renameLayer(id) {
  const el = findElement(page(), id)?.el;
  if (!el) return;
  const values = await formDialog({ title: t('menu.renameLayer'), icon: 'edit', ok: t('action.ok'), fields: [{ id: 'name', label: t('props.name'), icon: 'edit', type: 'text', value: el.name || elementLabel(el), autofocus: true }] });
  if (values) change('prop:name', () => { el.name = String(values.name ?? '').trim(); });
}

function selectLayer(id, add) {
  const v = view();
  if (!v) return;
  v.select(add ? (v.selection.includes(id) ? v.selection.filter((x) => x !== id) : [...v.selection, id]) : [id]);
}

function moveLayer(id, targetId) {
  change('order', (p) => {
    const from = p.elements.findIndex((el) => el.id === id);
    const to = p.elements.findIndex((el) => el.id === targetId);
    if (from < 0 || to < 0 || from === to) return false;
    const [el] = p.elements.splice(from, 1);
    p.elements.splice(to, 0, el);
    return true;
  });
}

// ───────────────────────── brand kit and uploads

function brandChange(fn, { quiet = false } = {}) {
  fn(state.brand);
  if (!storeBrand(state.brand)) notify('warning', t('brand.full'));
  if (!quiet) renderLeftPanel();
}

async function brandLogo() {
  const files = await native.chooseFiles([{ name: t('filter.pictures'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif'] }], { multiple: false });
  if (!files.length) return;
  const src = await native.readPictureUrl(files[0]);
  const pic = await preparePicture(src);
  // Logos are kept small (localStorage).
  let small = pic;
  if (Math.max(pic.natW, pic.natH) > 600 && !src.startsWith('data:image/svg')) {
    const k = 600 / Math.max(pic.natW, pic.natH);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(pic.natW * k);
    canvas.height = Math.round(pic.natH * k);
    const img = new Image();
    img.src = pic.src;
    await img.decode();
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    small = { src: canvas.toDataURL('image/png'), natW: canvas.width, natH: canvas.height };
  }
  brandChange((b) => b.logos.push(small));
}

function applyBrandFonts() {
  const { headingFont, bodyFont } = state.brand;
  if (!headingFont && !bodyFont) { notify('warning', t('brand.noFonts')); return; }
  change('brandFonts', (p, d) => {
    for (const pg of d.pages) walk(pg.elements, (el) => {
      if (el.type !== 'text' && el.type !== 'shape' && el.type !== 'table') return;
      const heading = el.type === 'text' && (el.bold || el.size >= 48 * scaleOf(d));
      const font = heading ? headingFont || bodyFont : bodyFont || headingFont;
      if (font) { el.font = font; if (el.type === 'text') fitTextHeight(el); }
    });
  }, { build: true });
  notify('success', t('brand.fontsApplied'));
}

function uploadMenu(id, anchor) {
  const u = state.uploads.find((x) => x.id === id);
  if (!u) return;
  showMenu([
    { label: t('uploads.insert'), icon: 'plus', run: () => addItem({ kind: 'upload', id }) },
    { label: t('cmd.setAsBackground'), icon: 'pageBg', disabled: !onDoc(), run: () => setBackground({ image: u.src, imageFit: 'cover', imageOpacity: 1 }) },
    { label: t('brand.addLogo'), icon: 'star', run: () => brandChange((b) => b.logos.push({ src: u.src, natW: u.natW, natH: u.natH })) },
    'sep',
    { label: t('uploads.delete'), icon: 'trash', danger: true, run: async () => { await removeUpload(id); state.uploads = state.uploads.filter((x) => x.id !== id); renderLeftPanel(); } },
  ], anchor);
}

async function panelAction(action) {
  switch (action) {
    case 'closeLeft': updateSettings({ leftOpen: false }, { quiet: true }); return;
    case 'openLeft': updateSettings({ leftOpen: true }, { quiet: true }); return;
    case 'upload': return uploadPictures();
    case 'camera': return cameraPicture();
    case 'pastePicture': return pasteFromClipboard();
    case 'pictureUrl': return pictureFromUrl();
    case 'stopDrawing': view()?.setTool('select'); return;
    case 'bgPicture': {
      const files = await native.chooseFiles([{ name: t('filter.pictures'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'avif', 'svg'] }], { multiple: false });
      if (!files.length) return;
      const pic = await preparePicture(await native.readPictureUrl(files[0]));
      setBackground({ image: pic.src, imageFit: 'cover', imageOpacity: 1 });
      return;
    }
    case 'bgPictureClear': setBackground({ image: null, imageFit: null, imageOpacity: null }); return;
    case 'bgAll': {
      const bg = page()?.background;
      if (!bg) return;
      change('background', (p, d) => { for (const pg of d.pages) pg.background = snapshot(bg); }, { build: true });
      notify('success', t('notice.backgroundAll'));
      return;
    }
    case 'bgReset': setBackground({ color: '#ffffff', gradient: null, pattern: null, image: null }); return;
    case 'brandLogo': return brandLogo();
    case 'brandFonts': return applyBrandFonts();
    default:
  }
}

// ───────────────────────── export, present, print

async function exportFlow(preset = null) {
  const doc = activeDoc();
  if (!doc) return;
  doc.view.finishTextEdit();
  const d = doc.design;
  let answer = preset;
  if (!answer) {
    answer = await exportDialog({ formats: EXPORT_FORMATS.map((f) => f.id), settings: state.settings, pageCount: d.pages.length, current: doc.view.current, selection: doc.view.selection.length > 0 });
    if (!answer) return;
    updateSettings({ exportFormat: answer.format, exportScale: answer.scale, exportQuality: answer.quality, exportTransparent: answer.transparent }, { quiet: true });
  }
  let pages;
  let target = d;
  if (answer.pages === 'current') pages = [doc.view.current];
  else if (answer.pages === 'range') { const a = Math.max(1, Math.min(answer.from, answer.to)); const b = Math.min(d.pages.length, Math.max(answer.from, answer.to)); pages = Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i); }
  else if (answer.pages === 'selection') {
    // Only the selection, on a page of its own size.
    const els = doc.view.selected();
    const box = unionBounds(els);
    const copy = snapshot(els);
    for (const el of copy) moveBy(el, -box.x, -box.y);
    target = { ...d, width: Math.ceil(box.w), height: Math.ceil(box.h), pages: [{ ...makePage('#ffffff'), elements: copy, background: answer.transparent ? { color: 'transparent' } : { color: '#ffffff' } }] };
    pages = [0];
  }
  const label = t('export.working', { format: t(`format.${answer.format}`) });
  const result = await busy(label, () => exportDesign(target, answer.format, { pages, scale: answer.scale, quality: answer.quality / 100, transparent: answer.transparent, separate: answer.separate, slides: answer.slides, onProgress: (n, total) => { const el = root.querySelector('.status-notice span'); if (el) el.textContent = `${label} ${n}/${total}`; } }));
  const stem = safeName(d.meta?.title || stemOf(doc.name));
  if (result.files) {
    let n = 0;
    for (const f of result.files) { if (await native.saveBytes(f.bytes, f.name, t(`format.${answer.format}`), result.ext)) n += 1; else break; }
    if (n) { state.exported += 1; notify('success', t('notice.exportedN', { n })); }
    return;
  }
  const saved = await native.saveBytes(result.bytes, `${stem}.${result.ext}`, t(`format.${answer.format}`, null, result.ext.toUpperCase()), result.ext);
  if (saved) { state.exported += 1; notify('success', t('notice.exported', { name: native.baseName(saved) })); }
}

function present(fromStart = true) {
  const doc = activeDoc();
  if (!doc) return;
  doc.view.finishTextEdit();
  state.presenter = new Presenter(doc.design, {
    start: fromStart ? 0 : doc.view.current,
    notes: state.settings.presentNotes,
    loop: state.settings.presentLoop,
    autoplay: false,
    text: t,
    onEnd: (i) => { state.presenter = null; doc.view.setPage(i, { scroll: true }); },
  });
}

/** Printing: every page as a picture on its own sheet (the system's print dialog). */
/**
 * Print: the print window (a window of its own on the desktop) with the printer, the page setup and a
 * preview. Each page of the design goes on a sheet of its own; a design measured in mm (A4, a poster…)
 * starts on its own paper with no margins, any other fits the paper chosen.
 */
async function printDesign() {
  const doc = activeDoc();
  if (!doc) return;
  view()?.finishTextEdit();
  const d = doc.design;
  const { pageSvg } = await import('./design/render.js');
  const pages = d.pages.filter((p) => !p.hidden).map((p) => pageSvg(d, p));
  const mm = (px) => (px / 96) * 25.4;
  const widthMm = mm(d.width);
  const heightMm = mm(d.height);
  const ownPaper = ['mm', 'cm', 'in', 'pt'].includes(d.unit);
  await openPrint({ kind: 'pages', title: doc.name, pages, widthMm, heightMm, page: ownPaper ? { width: widthMm, height: heightMm, margins: [0, 0, 0, 0] } : null });
}

async function designProperties() {
  const d = design();
  if (!d) return;
  const values = await formDialog({ title: t('cmd.designProps'), icon: 'docProps', fields: [
    { id: 'title', label: t('props.title'), icon: 'docProps', value: d.meta?.title ?? '' },
    { id: 'author', label: t('props.author'), icon: 'user', value: d.meta?.author ?? '' },
  ] });
  if (!values) return;
  d.meta = { ...(d.meta ?? {}), ...values };
  commit('designProps');
}

async function resizeFlow() {
  const doc = activeDoc();
  if (!doc) return;
  const d = doc.design;
  const answer = await resizeDialog({ presets: state.presets, current: { preset: d.preset ?? 'custom', width: d.width, height: d.height, unit: d.unit || 'px' } });
  if (!answer) return;
  if (answer.copy) {
    const copy = snapshot(d);
    ops.resizeDesign(copy, answer.width, answer.height);
    copy.preset = answer.preset;
    delete copy.kind;
    copy.unit = answer.unit;
    await addDocument(copy, { name: `${stemOf(doc.name)} (${Math.round(answer.width)}×${Math.round(answer.height)})`, format: 'mdsn', kind: 'mdsn' });
    return;
  }
  ops.resizeDesign(d, answer.width, answer.height);
  d.preset = answer.preset;
  d.unit = answer.unit;
  delete d.kind;
  doc.view.setZoom(1, { fit: true });
  doc.view.build();
  commit('resize');
  renderStrip();
}

// ───────────────────────── commands

const has = () => onDoc();
const hasSel = () => onDoc() && selected().length > 0;
const C = (label, glyph, runFn, extra = {}) => ({ label, icon: glyph, run: runFn, ...extra });
const tool = (id) => () => view()?.setTool(id, id === 'draw' ? drawOptions() : {});
const isTool = (id) => () => onDoc() && view()?.tool === id;
/** The pen tool with a brush of its own (the brush stays chosen, as in the Draw tab). */
const brushTool = (brush) => () => { updateSettings({ brush }, { quiet: true }); view()?.setTool('draw', drawOptions()); };
const ZOOMS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];
const zoomStep = (dir) => { const v = view(); if (!v) return; const z = v.zoom; v.setZoom(dir > 0 ? ZOOMS.find((x) => x > z + 0.001) ?? 8 : [...ZOOMS].reverse().find((x) => x < z - 0.001) ?? 0.1); renderZoom(); };

const commands = {
  // file
  new: C('cmd.new', 'fileNew', () => newWithDialog(), { key: 'Ctrl+N' }),
  newQuick: C('cmd.newQuick', 'fileNew', () => newDesign()),
  open: C('cmd.open', 'folderOpen', () => openWithDialog(), { key: 'Ctrl+O' }),
  save: C('cmd.save', 'save', () => saveDocument(activeDoc()), { key: 'Ctrl+S', enabled: () => Boolean(activeDoc()) }),
  saveAs: C('cmd.saveAs', 'saveAs', () => saveDocument(activeDoc(), { as: true }), { key: 'Ctrl+Shift+S', enabled: () => Boolean(activeDoc()) }),
  export: C('cmd.export', 'exportFile', () => exportFlow(), { key: 'Ctrl+E', enabled: () => Boolean(activeDoc()) }),
  exportPng: C('cmd.exportPng', 'picture', () => exportFlow({ format: 'png', scale: state.settings.exportScale, quality: 92, transparent: false, pages: 'current' }), { enabled: () => Boolean(activeDoc()) }),
  exportPdf: C('cmd.exportPdf', 'pdfFile', () => exportFlow({ format: 'pdf', scale: undefined, quality: state.settings.exportQuality, pages: 'all' }), { enabled: () => Boolean(activeDoc()) }),
  exportPptx: C('cmd.exportPptx', 'slideFile', () => exportFlow({ format: 'pptx', pages: 'all', quality: 92 }), { enabled: () => Boolean(activeDoc()) }),
  print: C('cmd.print', 'print', () => printDesign(), { key: 'Ctrl+P', enabled: () => Boolean(activeDoc()) }),
  designProps: C('cmd.designProps', 'docProps', () => designProperties(), { enabled: has }),
  resize: C('cmd.resize', 'resetSize', () => resizeFlow(), { enabled: has }),
  closeTab: C('cmd.closeTab', 'closeTab', () => closeDocument(), { key: 'Ctrl+W', enabled: () => Boolean(activeDoc()) }),
  prevTab: C('cmd.prevTab', 'chevronLeft', () => stepTab(-1), { key: 'Ctrl+Shift+Tab', enabled: () => state.docs.length > 1 }),
  nextTab: C('cmd.nextTab', 'chevronRight', () => stepTab(1), { key: 'Ctrl+Tab', enabled: () => state.docs.length > 1 }),
  closeAll: C('cmd.closeAll', 'closeAll', () => closeAll(), { enabled: () => state.docs.length > 0 }),
  home: C('cmd.home', 'home', () => (state.showStart ? (activeDoc() ? showEditor() : null) : showStartPage())),
  exit: C('cmd.exit', 'exit', () => requestExit(), { key: 'Alt+F4' }),
  // edit
  undo: C('cmd.undo', 'undo', () => undo(), { key: 'Ctrl+Z', enabled: () => Boolean(activeDoc()?.history.canUndo) }),
  redo: C('cmd.redo', 'redo', () => redo(), { key: 'Ctrl+Y', enabled: () => Boolean(activeDoc()?.history.canRedo) }),
  cut: C('cmd.cut', 'cut', () => copySelection(true), { key: 'Ctrl+X', enabled: hasSel }),
  copy: C('cmd.copy', 'copy', () => copySelection(false), { key: 'Ctrl+C', enabled: hasSel }),
  paste: C('cmd.paste', 'paste', () => pasteFromClipboard(), { key: 'Ctrl+V' }),
  copyPicture: C('cmd.copyPicture', 'imageFormat', () => copyAsPicture(), { key: 'Ctrl+Shift+C', enabled: hasSel }),
  copyStyle: C('cmd.copyStyle', 'formatPainter', () => { state.styleClip = snapshot(selected()[0]); notify('info', t('notice.styleCopied')); }, { key: 'Ctrl+Alt+C', enabled: hasSel }),
  pasteStyle: C('cmd.pasteStyle', 'formatPainter', () => change('pasteStyle', () => ops.copyStyle(state.styleClip, selected())), { key: 'Ctrl+Alt+V', enabled: () => hasSel() && Boolean(state.styleClip) }),
  duplicate: C('cmd.duplicate', 'duplicate', () => { const v = view(); const ids = ops.duplicate(v.page, v.selection, 20 * scaleOf()); v.refresh(); v.select(ids, { notify: false }); commit('duplicate'); }, { key: 'Ctrl+D', enabled: hasSel }),
  delete: C('cmd.delete', 'trash', () => { const v = view(); const n = ops.remove(v.page, v.selection); if (n) { v.select([], { notify: false }); v.refresh(); commit('delete'); } }, { key: 'Delete', enabled: hasSel }),
  selectAll: C('cmd.selectAll', 'selectAll', () => view().select(view().page.elements.filter((el) => !el.hidden).map((el) => el.id)), { key: 'Ctrl+A', enabled: has }),
  deselect: C('cmd.deselect', 'deselect', () => { view().finishCrop(); view().select([]); }, { enabled: hasSel }),
  find: C('cmd.find', 'search', () => { updateSettings({ rightOpen: true, rightTab: 'design' }, { quiet: true }); requestAnimationFrame(() => root.querySelector('#right-panel [data-find="query"]')?.focus()); }, { key: 'Ctrl+F', enabled: has }),
  group: C('cmd.group', 'groupShapes', () => { const v = view(); const id = ops.group(v.page, v.selection); if (id) { v.refresh(); v.select([id], { notify: false }); commit('group'); } }, { key: 'Ctrl+G', enabled: () => onDoc() && selected().length > 1 }),
  ungroup: C('cmd.ungroup', 'ungroup', () => { const v = view(); const ids = ops.ungroupAll(v.page, v.selection); v.refresh(); v.select(ids, { notify: false }); commit('ungroup'); }, { key: 'Ctrl+Shift+G', enabled: () => onDoc() && selected().some((el) => el.type === 'group') }),
  lock: C('cmd.lock', 'lock', () => change('lock', (p) => ops.lock(p, view().selection)), { key: 'Ctrl+Shift+L', enabled: hasSel, checked: () => hasSel() && selected().every((el) => el.locked) }),
  crop: C('cmd.crop', 'imageFormat', () => { const v = view(); if (v.cropping) v.finishCrop(); else v.startCrop(v.selection[0]); }, { enabled: () => onDoc() && ['image', 'frame'].includes(selected()[0]?.type) && Boolean(selected()[0]?.src), checked: () => Boolean(view()?.cropping) }),
  editText: C('cmd.editText', 'edit', () => view().startTextEdit(view().selection[0]), { key: 'Enter', enabled: () => onDoc() && ['text', 'shape'].includes(selected()[0]?.type) }),
  // arrange
  bringFront: C('cmd.bringFront', 'bringFront', () => change('order', (p) => ops.order(p, view().selection, 'front')), { key: 'Ctrl+Shift+]', enabled: hasSel }),
  bringForward: C('cmd.bringForward', 'bringForward', () => change('order', (p) => ops.order(p, view().selection, 'forward')), { key: 'Ctrl+]', enabled: hasSel }),
  sendBackward: C('cmd.sendBackward', 'sendBackward', () => change('order', (p) => ops.order(p, view().selection, 'backward')), { key: 'Ctrl+[', enabled: hasSel }),
  sendBack: C('cmd.sendBack', 'sendBack', () => change('order', (p) => ops.order(p, view().selection, 'back')), { key: 'Ctrl+Shift+[', enabled: hasSel }),
  alignLeft: C('cmd.alignLeft', 'alignLeft', () => change('align', (p) => ops.align(p, view().selection, 'left', design())), { enabled: hasSel }),
  alignCenter: C('cmd.alignCenter', 'alignCenter', () => change('align', (p) => ops.align(p, view().selection, 'center', design())), { enabled: hasSel }),
  alignRight: C('cmd.alignRight', 'alignRight', () => change('align', (p) => ops.align(p, view().selection, 'right', design())), { enabled: hasSel }),
  alignTop: C('cmd.alignTop', 'alignTop', () => change('align', (p) => ops.align(p, view().selection, 'top', design())), { enabled: hasSel }),
  alignMiddle: C('cmd.alignMiddle', 'alignMiddle', () => change('align', (p) => ops.align(p, view().selection, 'middle', design())), { enabled: hasSel }),
  alignBottom: C('cmd.alignBottom', 'alignBottom', () => change('align', (p) => ops.align(p, view().selection, 'bottom', design())), { enabled: hasSel }),
  distributeH: C('cmd.distributeH', 'distributeH', () => change('distribute', (p) => ops.distribute(p, view().selection, 'h')), { enabled: () => onDoc() && selected().length > 2 }),
  distributeV: C('cmd.distributeV', 'distributeV', () => change('distribute', (p) => ops.distribute(p, view().selection, 'v')), { enabled: () => onDoc() && selected().length > 2 }),
  flipH: C('cmd.flipH', 'flipH', () => change('flip', (p) => ops.flip(p, view().selection, 'x')), { enabled: hasSel }),
  flipV: C('cmd.flipV', 'flipV', () => change('flip', (p) => ops.flip(p, view().selection, 'y')), { enabled: hasSel }),
  rotateRight: C('cmd.rotateRight', 'rotateRight', () => change('rotate', () => { for (const el of selected()) if (!el.locked && el.type !== 'line') el.rot = ((el.rot || 0) + 90) % 360; }), { enabled: hasSel }),
  rotateLeft: C('cmd.rotateLeft', 'rotateLeft', () => change('rotate', () => { for (const el of selected()) if (!el.locked && el.type !== 'line') el.rot = ((el.rot || 0) + 270) % 360; }), { enabled: hasSel }),
  // tools
  toolSelect: C('tool.select', 'pointer', tool('select'), { key: 'V', enabled: has, checked: isTool('select') }),
  toolHand: C('tool.hand', 'hand', tool('hand'), { key: 'H', enabled: has, checked: isTool('hand') }),
  toolText: C('tool.text', 'textTool', tool('text'), { key: 'T', enabled: has, checked: isTool('text') }),
  toolRect: C('tool.rect', 'rectTool', tool('shape:rect'), { key: 'R', enabled: has, checked: isTool('shape:rect') }),
  toolEllipse: C('tool.ellipse', 'ellipseTool', tool('shape:ellipse'), { key: 'C', enabled: has, checked: isTool('shape:ellipse') }),
  toolLine: C('tool.line', 'lineTool', tool('line'), { key: 'L', enabled: has, checked: isTool('line') }),
  toolDraw: C('tool.draw', 'pencil', () => { tool('draw')(); }, { key: 'D', enabled: has, checked: isTool('draw') }),
  toolEraser: C('tool.eraser', 'clear', tool('eraser'), { key: 'E', enabled: has, checked: isTool('eraser') }),
  toolSticky: C('tool.sticky', 'notes', tool('sticky'), { key: 'S', enabled: has, checked: isTool('sticky') }),
  toolRoundRect: C('tool.roundRect', 'roundRectTool', tool('shape:roundrect'), { key: 'U', enabled: has, checked: isTool('shape:roundrect') }),
  toolTriangle: C('tool.triangle', 'triangleTool', tool('shape:triangle'), { key: 'Y', enabled: has, checked: isTool('shape:triangle') }),
  toolStar: C('tool.star', 'starTool', tool('shape:star'), { key: 'K', enabled: has, checked: isTool('shape:star') }),
  toolDiamond: C('tool.diamond', 'diamondTool', tool('shape:diamond'), { key: 'G', enabled: has, checked: isTool('shape:diamond') }),
  toolHexagon: C('tool.hexagon', 'hexagonTool', tool('shape:hexagon'), { key: 'X', enabled: has, checked: isTool('shape:hexagon') }),
  toolHeart: C('tool.heart', 'heartTool', tool('shape:heart'), { key: 'O', enabled: has, checked: isTool('shape:heart') }),
  toolSpeech: C('tool.speech', 'speechTool', tool('shape:speech'), { key: 'B', enabled: has, checked: isTool('shape:speech') }),
  toolArrow: C('tool.arrow', 'arrowTool', tool('arrow'), { key: 'A', enabled: has, checked: isTool('arrow') }),
  toolFrame: C('tool.frame', 'frameTool', tool('frame'), { key: 'F', enabled: has, checked: isTool('frame') }),
  toolMarker: C('tool.marker', 'markerTool', brushTool('marker'), { key: 'M', enabled: has, checked: () => isTool('draw')() && state.settings.brush === 'marker' }),
  toolHighlighter: C('tool.highlighter', 'highlighterTool', brushTool('highlighter'), { key: 'I', enabled: has, checked: () => isTool('draw')() && state.settings.brush === 'highlighter' }),
  shapes: C('cmd.shapes', 'shapes', (anchor) => shapesToolMenu(anchor), { enabled: has, checked: () => onDoc() && view()?.tool.startsWith('shape:') && !['shape:rect', 'shape:roundrect', 'shape:ellipse', 'shape:triangle', 'shape:star', 'shape:diamond', 'shape:hexagon', 'shape:heart', 'shape:speech'].includes(view().tool) }),
  // insert
  addText: C('cmd.addText', 'textTool', () => addText('body'), { enabled: () => true }),
  addHeading: C('cmd.addHeading', 'heading', () => addText('heading')),
  aiWrite: C('cmd.aiWrite', 'ai', () => aiWrite().catch(showError), { enabled: () => true }),
  translateDesign: C('cmd.translateDesign', 'translate', () => translateDesign().catch(showError), { enabled: has }),
  video: C('cmd.video', 'video', () => insertVideo().catch(showError), { enabled: () => true }),
  photoGrid: C('cmd.photoGrid', 'photoGrid', (anchor) => showMenu(photoGridItems(), anchor ?? toolbarAnchor('photoGrid')), { enabled: () => true }),
  bulkCreate: C('cmd.bulkCreate', 'bulk', () => bulkCreate().catch(showError), { enabled: has }),
  bulkCreateFile: C('cmd.bulkCreateFile', 'csvFile', () => bulkCreateFile().catch(showError), { enabled: has }),
  addComment: C('cmd.addComment', 'commentAdd', () => addCommentFlow().catch(showError), { key: 'Ctrl+Alt+M', enabled: has }),
  tidyUp: C('cmd.tidyUp', 'tidy', () => tidySelection(), { enabled: () => selected().length > 1 }),
  styles: C('cmd.styles', 'palette', () => updateSettings({ leftOpen: true, leftTab: 'brand' }, { quiet: true }), { enabled: has }),
  backgroundAudio: C('cmd.backgroundAudio', 'music', () => chooseAudio().catch(showError), { enabled: has, checked: () => Boolean(design()?.audio) }),
  removeAudio: C('cmd.removeAudio', 'musicOff', () => removeAudio(), { enabled: () => Boolean(design()?.audio) }),
  aiRewrite: C('cmd.aiRewrite', 'wand', () => showMenu(aiRewriteItems(), toolbarAnchor('aiRewrite')), { enabled: () => selected().some((x) => ['text', 'shape'].includes(x.type) && String(x.text ?? '').trim()) }),
  picture: C('cmd.picture', 'picture', () => choosePictures(), { key: 'Ctrl+Shift+P' }),
  camera: C('cmd.camera', 'photoCamera', () => cameraPicture()),
  pictureUrl: C('cmd.pictureUrl', 'link', () => pictureFromUrl()),
  table: C('cmd.table', 'table', (anchor) => tablePicker(anchor)),
  chart: C('cmd.chart', 'chartIcon', () => addItem({ kind: 'chart', chart: 'column' })),
  qr: C('cmd.qr', 'qr', () => addItem({ kind: 'qr' })),
  frame: C('cmd.frame', 'picture', () => addItem({ kind: 'frame', shape: 'rect' })),
  sticky: C('cmd.sticky', 'notes', () => addItem({ kind: 'sticky' })),
  addPage: C('cmd.addPage', 'pageAdd', () => pageCommand('add', view().current), { key: 'Ctrl+Enter', enabled: has }),
  duplicatePage: C('cmd.duplicatePage', 'pageDuplicate', () => pageCommand('duplicate', view().current), { enabled: has }),
  deletePage: C('cmd.deletePage', 'pageDelete', () => pageCommand('delete', view().current), { enabled: () => onDoc() && design().pages.length > 1 }),
  prevPage: C('cmd.prevPage', 'pagePrev', () => view().setPage(view().current - 1, { scroll: true }), { key: 'PageUp', enabled: () => onDoc() && view().current > 0 }),
  nextPage: C('cmd.nextPage', 'pageNext', () => view().setPage(view().current + 1, { scroll: true }), { key: 'PageDown', enabled: () => onDoc() && view().current < design().pages.length - 1 }),
  // view
  zoomIn: C('cmd.zoomIn', 'zoomIn', () => zoomStep(1), { key: 'Ctrl+=', enabled: has }),
  zoomOut: C('cmd.zoomOut', 'zoomOut', () => zoomStep(-1), { key: 'Ctrl+-', enabled: has }),
  zoom100: C('cmd.zoom100', 'zoomReset', () => { view().setZoom(1); renderZoom(); }, { key: 'Ctrl+1', enabled: has }),
  zoomFit: C('cmd.zoomFit', 'fitPage', () => { view().setZoom(1, { fit: true }); renderZoom(); }, { key: 'Ctrl+0', enabled: has, checked: () => Boolean(view()?.fitMode) }),
  leftPanel: C('cmd.leftPanel', 'panelLeft', () => updateSettings({ leftOpen: !state.settings.leftOpen }, { quiet: true }), { checked: () => state.settings.leftOpen }),
  rightPanel: C('cmd.rightPanel', 'panelRight', () => updateSettings({ rightOpen: !state.settings.rightOpen }, { quiet: true }), { checked: () => state.settings.rightOpen }),
  bottomPanel: C('cmd.pageStrip', 'panelBottom', () => updateSettings({ bottomOpen: !state.settings.bottomOpen }, { quiet: true }), { checked: () => state.settings.bottomOpen }),
  statusBar: C('cmd.statusBar', 'statusBar', () => updateSettings({ showStatusBar: !state.settings.showStatusBar }, { quiet: true }), { checked: () => state.settings.showStatusBar }),
  showRulers: C('cmd.showRulers', 'rulers', () => updateSettings({ showRulers: !state.settings.showRulers }, { quiet: true }), { checked: () => state.settings.showRulers }),
  showGrid: C('cmd.showGrid', 'grid', () => updateSettings({ showGrid: !state.settings.showGrid }, { quiet: true }), { checked: () => state.settings.showGrid }),
  showMargins: C('cmd.showMargins', 'margins', () => updateSettings({ showMargins: !state.settings.showMargins }, { quiet: true }), { checked: () => state.settings.showMargins }),
  showBleed: C('cmd.showBleed', 'bleed', () => updateSettings({ showBleed: !state.settings.showBleed }, { quiet: true }), { checked: () => state.settings.showBleed }),
  clearGuides: C('cmd.clearGuides', 'guideClear', () => { const d = design(); if (d?.guides && (d.guides.x?.length || d.guides.y?.length)) { d.guides = { x: [], y: [] }; view().drawGuides(); commit('guide'); } }, { enabled: () => onDoc() && Boolean(design()?.guides?.x?.length || design()?.guides?.y?.length) }),
  snap: C('cmd.snap', 'snap', () => updateSettings({ snap: !state.settings.snap }, { quiet: true }), { checked: () => state.settings.snap }),
  keepTool: C('cmd.keepTool', 'pointer', () => updateSettings({ keepTool: !state.settings.keepTool }, { quiet: true }), { checked: () => state.settings.keepTool }),
  present: C('cmd.present', 'presentation', () => present(true), { key: 'F5', enabled: () => Boolean(activeDoc()) }),
  presentHere: C('cmd.presentHere', 'play', () => present(false), { key: 'Shift+F5', enabled: () => Boolean(activeDoc()) }),
  presentNotes: C('cmd.presentNotes', 'notes', () => updateSettings({ presentNotes: !state.settings.presentNotes }, { quiet: true }), { checked: () => state.settings.presentNotes }),
  presentLoop: C('cmd.presentLoop', 'refresh', () => updateSettings({ presentLoop: !state.settings.presentLoop }, { quiet: true }), { checked: () => state.settings.presentLoop }),
  theme: C('cmd.theme', 'palette', () => themeMenu()),
  themeMenu: C('cmd.themeMenu', 'chevronDown', (anchor) => themeMenu(anchor)),
  language: C('cmd.language', 'globe', () => updateSettings({ language: lang() === 'ko' ? 'en' : 'ko' })),
  settings: C('cmd.settings', 'gear', () => openSettings(appApi), { key: 'Ctrl+,' }),
  // help
  tutorial: C('cmd.tutorial', 'tutorial', () => tutorialPicker()),
  userGuide: C('cmd.userGuide', 'userGuide', () => native.openGuideWindow(t('cmd.userGuide')).catch(showError), { key: 'F1' }),
  shortcuts: C('cmd.shortcuts', 'keyboard', () => openShortcuts(appApi)),
  about: C('cmd.about', 'info', () => openAbout(appApi)),
};

function shapesToolMenu(anchor) {
  const items = shapeKindItems(String(view()?.tool).replace('shape:', ''), (id) => view()?.setTool(`shape:${id}`));
  showMenu([...menuItems(['toolRect', 'toolRoundRect', 'toolEllipse', 'toolTriangle', 'toolStar', 'toolDiamond', 'toolHexagon', 'toolHeart', 'toolSpeech', 'sep']), ...items, 'sep', ...menuItems(['toolLine', 'toolArrow', 'toolFrame'])], anchor ?? toolbarAnchor('shapes'));
}

function commandEnabled(id) {
  const c = commands[id];
  return Boolean(c) && (c.enabled ? Boolean(c.enabled()) : true);
}
const commandTip = (id) => { const c = commands[id]; return `${t(c.label)}${c.key ? ` (${keyLabel(c.key)})` : ''}`; };

function run(id, anchor) {
  const command = commands[id];
  if (!command || !commandEnabled(id)) return;
  closeMenu();
  closeColorPopover();
  Promise.resolve(command.run(anchor)).catch((error) => showError(error)).finally(() => { renderToolbarState(); });
}

function menuItems(ids) {
  return ids.map((id) => {
    if (id === 'sep' || typeof id === 'object') return id;
    const c = commands[id];
    return { id, label: t(c.label), icon: c.icon, key: c.key, disabled: !commandEnabled(id), checked: c.checked ? Boolean(c.checked()) : undefined, run: () => run(id) };
  });
}

const MENU_ICONS = { file: 'file', edit: 'edit', insert: 'iconInsert', arrange: 'layers', view: 'eye', present: 'presentation', help: 'question' };

function menus() {
  const recentItems = state.recent.length
    ? [...state.recent.slice(0, 15).map((item) => ({ label: native.baseName(item.path), icon: fileIcon(item.path), tip: item.path, run: () => openRecent(item.path).catch(showError) })), 'sep', { label: t('recent.clear'), icon: 'clearHistory', danger: true, run: () => { state.recent = []; storeRecent(store, []); renderAll(); } }]
    : [{ label: t('recent.empty'), icon: 'info', disabled: true }];
  const presetItems = state.presets.length ? [...new Set(state.presets.map((p) => p.group))].map((g) => ({ label: t(`presetgroup.${g}`), icon: 'paperSize', items: state.presets.filter((p) => p.group === g).map((p) => ({ label: `${t(`preset.${p.id}`)}  ·  ${Math.round(p.width)}×${Math.round(p.height)}`, icon: 'paperSize', run: () => newDesign({ preset: p.id }).catch(showError) })) })) : [{ label: t('start.loadingTemplates'), disabled: true }];
  const templateItems = state.templates.map((tpl) => ({ label: tpl.name, icon: 'template', run: () => newFromTemplate(tpl.id).catch(showError) }));
  return {
    file: [
      ...menuItems(['new']),
      { label: t('cmd.newPreset'), icon: 'paperSize', items: presetItems },
      { label: t('cmd.newFromTemplate'), icon: 'template', items: templateItems.length ? templateItems : [{ label: t('start.loadingTemplates'), disabled: true }] },
      ...menuItems(['sep', 'open']),
      { label: t('cmd.openRecent'), icon: 'recent', items: recentItems },
      ...menuItems(['sep', 'save', 'saveAs', 'sep', 'export']),
      { label: t('submenu.quickExport'), icon: 'exportImage', items: menuItems(['exportPng', 'exportPdf', 'exportPptx']) },
      ...menuItems(['print', 'sep', 'resize', 'designProps', 'sep']),
      { label: t('submenu.close'), icon: 'close', items: menuItems(['closeTab', 'closeAll', 'sep', 'home']) },
      ...menuItems(['exit']),
    ],
    edit: menuItems(['undo', 'redo', 'sep', 'cut', 'copy', 'paste', 'copyPicture', 'duplicate', 'delete', 'sep', 'copyStyle', 'pasteStyle', 'sep', 'selectAll', 'deselect', 'sep', 'editText', 'crop', 'sep', 'find', 'translateDesign', 'styles', 'sep', 'addComment', 'sep', 'settings']),
    insert: [
      ...menuItems(['addHeading', 'addText', 'aiWrite', 'aiRewrite', 'sep']),
      { label: t('cmd.shapes'), icon: 'shapes', items: shapeKindItems('', (id) => addItem({ kind: 'shape', shape: id })) },
      { label: t('elements.lines'), icon: 'lineTool', items: LINE_PRESETS.map((p, i) => ({ label: `${t('elements.lineN', { n: i + 1 })} · ${t(`cap.${p[1]}`)} · ${t(`route.${p[3]}`)}`, icon: 'lineTool', run: () => addItem({ kind: 'line', preset: i }) })) },
      ...menuItems(['frame']),
      { label: t('cmd.photoGrid'), icon: 'photoGrid', items: photoGridItems() },
      ...menuItems(['sep', 'picture', 'camera', 'pictureUrl', 'video', 'sep', 'table', 'chart', 'qr', 'sticky', 'sep', 'addPage', 'duplicatePage', 'deletePage', 'sep']),
      { label: t('submenu.bulk'), icon: 'bulk', items: menuItems(['bulkCreate', 'bulkCreateFile']) },
    ],
    arrange: [
      ...menuItems(['bringFront', 'bringForward', 'sendBackward', 'sendBack', 'sep']),
      { label: t('submenu.align'), icon: 'alignCenter', items: menuItems(['alignLeft', 'alignCenter', 'alignRight', 'sep', 'alignTop', 'alignMiddle', 'alignBottom', 'sep', 'distributeH', 'distributeV']) },
      ...menuItems(['tidyUp', 'sep', 'group', 'ungroup', 'sep', 'flipH', 'flipV', 'rotateRight', 'rotateLeft', 'sep', 'lock', 'sep']),
      { label: t('menu.tools'), icon: 'pointer', items: menuItems(['toolSelect', 'toolHand', 'toolText', 'toolRect', 'toolRoundRect', 'toolEllipse', 'toolTriangle', 'toolStar', 'toolDiamond', 'toolHexagon', 'toolHeart', 'toolSpeech', 'toolLine', 'toolArrow', 'toolFrame', 'toolDraw', 'toolMarker', 'toolHighlighter', 'toolEraser', 'toolSticky']) },
    ],
    view: [
      { label: t('submenu.zoom'), icon: 'zoomIn', items: menuItems(['zoomIn', 'zoomOut', 'zoom100', 'zoomFit']) },
      // The theme and the language are on the toolbar, the start page on the menu bar's Home.
      ...menuItems(['sep', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', 'sep', 'showRulers', 'showGrid', 'showMargins', 'showBleed', 'clearGuides', 'snap', 'keepTool', 'sep', 'prevPage', 'nextPage']),
    ],
    present: menuItems(['present', 'presentHere', 'sep', 'presentNotes', 'presentLoop', 'sep', 'backgroundAudio', 'removeAudio', 'sep', 'export']),
    help: menuItems(['tutorial', 'userGuide', 'shortcuts', 'sep', 'about']),
  };
}

function themeMenu(anchor) {
  closeMenu();
  const button = root.querySelector('#toolbar .split-button [data-command="themeMenu"]')?.closest('.split-button') ?? anchor ?? toolbarAnchor('themeMenu');
  showThemePicker(button, {
    theme: () => state.settings.theme,
    pick: (id) => (id === 'custom' ? updateSettings({ theme: 'custom', customTheme: state.settings.customTheme ?? customFrom(resolveTheme(state.settings.theme, prefersDark())) }) : updateSettings({ theme: id })),
    editCustom: () => openSettings(appApi, 'custom'),
  });
}

// ───────────────────────── the AI assistant (Settings › AI connects a model service)

const AI_KINDS = ['headline', 'body', 'bullets', 'slogan', 'caption', 'cta'];
const AI_TONES = ['friendly', 'professional', 'playful', 'bold', 'calm'];
const AI_REWRITES = ['polish', 'shorter', 'longer', 'formal', 'friendly', 'fix', 'toEnglish', 'toKorean'];
const AI_REWRITE_ASK = {
  polish: 'Make it read better, keeping the meaning and about the same length.',
  shorter: 'Make it clearly shorter, keeping the key message.',
  longer: 'Make it a little longer and richer, keeping the meaning.',
  formal: 'Make the tone professional and polite.',
  friendly: 'Make the tone warm and friendly.',
  fix: 'Only fix spelling, spacing and grammar; change nothing else.',
  toEnglish: 'Translate it into natural English.',
  toKorean: 'Translate it into natural Korean.',
};

/** Asks the model in use; without one, offers Settings › AI. Resolves with the text or null. */
async function aiAsk(prompt, system) {
  const ai = state.settings.ai;
  const problem = connectionProblem(activeConnection(ai));
  if (problem) {
    const answer = await confirmDialog({ title: t('ai.title'), message: t('ai.notSet'), detail: t(problem), yes: t('ai.openSettings'), no: t('action.cancel'), icon: 'ai' });
    if (answer === 'yes') openSettings(appApi, 'ai');
    return null;
  }
  state.aiBusy = true;
  renderStatus();
  notify('info', t('ai.thinking'));
  try {
    return await askModel(ai, { system, prompt }, aiSend);
  } catch (error) {
    notify('error', t('ai.failed', { error: String(error?.message ?? error).slice(0, 200) }));
    return null;
  } finally { state.aiBusy = false; renderStatus(); }
}

const aiLanguage = () => (lang() === 'ko' ? 'Korean' : 'English');

/** Insert › Write with AI: what it is about, which kind of text and its tone → a new text box. */
async function aiWrite() {
  const values = await formDialog({
    title: t('cmd.aiWrite'), icon: 'ai', width: 540, ok: t('ai.write'), note: t('ai.writeNote'),
    fields: [
      { id: 'what', label: t('ai.what'), icon: 'edit', value: '', placeholder: t('ai.whatPlaceholder'), autofocus: true },
      { id: 'kind', label: t('ai.kindLabel'), icon: 'textTool', type: 'select', value: 'headline', options: AI_KINDS.map((k) => [k, t(`ai.kind.${k}`)]) },
      { id: 'tone', label: t('ai.toneLabel'), icon: 'sparkles', type: 'select', value: 'friendly', options: AI_TONES.map((k) => [k, t(`ai.tone.${k}`)]) },
    ],
  });
  if (!values?.what?.trim()) return null;
  const system = `You write the text for graphic designs (posters, social media posts, slides, cards). Write in ${aiLanguage()} unless the request is in another language. Answer with the text only: no quotes, no title, no explanation.`;
  const prompt = `Write ${values.kind === 'bullets' ? '3 to 5 short bullet points (one per line, starting with "• ")' : `a ${{ headline: 'headline (at most 8 words)', body: 'short paragraph (2 or 3 sentences)', slogan: 'slogan (at most 8 words)', caption: 'social media caption (1 or 2 sentences, one or two emoji are fine)', cta: 'call to action for a button (at most 4 words)' }[values.kind] ?? 'short text'}`} in a ${values.tone} tone about: ${values.what.trim()}`;
  const text = await aiAsk(prompt, system);
  if (!text) return null;
  if (!onDoc()) await ensureDesign();
  const els = addText(['headline', 'slogan', 'cta'].includes(values.kind) ? 'heading' : 'body');
  const el = Array.isArray(els) ? els[0] : selected()[0];
  if (el) { selectAndSet(el, text); }
  notify('success', t('ai.done'));
  return el;
}

function selectAndSet(el, text) {
  view().select([el.id], { notify: false });
  setProp('text', text);
  const fresh = selected()[0];
  if (fresh?.type === 'text') {
    const d = design();
    fresh.w = Math.min(d.width * 0.85, Math.max(fresh.w, Math.min(d.width * 0.85, naturalWidth(fresh) + fresh.size * 0.5)));
    fitTextHeight(fresh);
    view().refresh();
    commit('typing', { merge: true });
  }
}

/** The selected text box rewritten (polish, shorter, translate …). */
async function aiRewrite(how) {
  const el = selected().find((x) => ['text', 'shape'].includes(x.type) && String(x.text ?? '').trim());
  if (!el) { notify('warning', t('ai.selectText')); return null; }
  const system = 'You edit the text of a graphic design. Answer with the new text only: no quotes, no explanation. Keep line breaks where they make sense.';
  const text = await aiAsk(`${AI_REWRITE_ASK[how] ?? AI_REWRITE_ASK.polish}\n\nText:\n${el.text}`, system);
  if (!text) return null;
  selectAndSet(el, text);
  notify('success', t('ai.done'));
  return text;
}

const aiRewriteItems = () => AI_REWRITES.map((how) => ({ label: t(`ai.rewrite.${how}`), icon: 'wand', run: () => aiRewrite(how).catch(showError) }));

// ───────────────────────── comments, tidy up, styles, bulk create, translation, video and sound

/** Adds a comment to the selected element (or to the page when nothing is selected); asks for the text when none is given. */
async function addCommentFlow(text = null) {
  if (!onDoc()) return null;
  const v = view();
  let body = text;
  if (body === null) {
    const values = await formDialog({ title: t('cmd.addComment'), icon: 'commentAdd', width: 520, height: 300, ok: t('comments.add'), fields: [{ id: 'text', label: t('comments.text'), icon: 'comment', type: 'textarea', rows: 4, value: '', placeholder: t('comments.placeholder'), autofocus: true }] });
    body = values?.text ?? '';
  }
  if (!String(body).trim()) return null;
  const c = addComment(v.page, { el: selected()[0]?.id ?? null, text: body });
  state.commentFocus = c.id;
  commit('comment');
  v.drawGuides();
  updateSettings({ bottomOpen: true, bottomTab: 'comments' }, { quiet: true });
  renderStrip();
  return c;
}

/** A comment of the list: go to its page and select its element. */
function goComment(id) {
  const d = design();
  const found = d && findComment(d, id);
  if (!found) return;
  state.commentFocus = id;
  const v = view();
  if (v.current !== found.page) v.setPage(found.page, { scroll: true });
  if (found.c.el && findElement(d.pages[found.page], found.c.el)) v.select([found.c.el]);
  else v.scrollToPage(found.page);
  renderStrip();
}

function resolveComment(id) {
  const found = findComment(design(), id);
  if (!found) return;
  found.c.done = !found.c.done;
  commit('comment');
  view().drawGuides();
  renderStrip();
}

function deleteComment(id) {
  const found = findComment(design(), id);
  if (!found) return;
  found.list.splice(found.index, 1);
  commit('comment');
  view().drawGuides();
  renderStrip();
}

/** A comment pin on the page was clicked: its element is selected and the Comments tab shows its comments. */
function openCommentsOf(elId) {
  const v = view();
  const first = (v.page.comments ?? []).find((c) => c.el === elId && !c.done);
  if (findElement(v.page, elId)) v.select([elId]);
  state.commentFocus = first?.id ?? null;
  updateSettings({ bottomOpen: true, bottomTab: 'comments' }, { quiet: true });
  renderStrip();
}

/** The Comments tab of the bottom panel: a box for a new comment and every comment of the design. */
function commentsTabHtml(d, head) {
  const time = (at) => new Date(at).toLocaleString(lang() === 'ko' ? 'ko-KR' : 'en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const sel = selected()[0];
  const target = sel ? t('comments.onElement', { name: elementLabel(sel) }) : t('comments.onPage', { n: view().current + 1 });
  const list = commentsOf(d, { openFirst: true });
  const items = list.map(({ page, c }) => {
    const found = c.el ? findElement(d.pages[page], c.el) : null;
    const where = `${t('page.label', { n: page + 1 })}${found ? ` · ${elementLabel(found.el)}` : ''}`;
    return `<li class="comment-item ${c.done ? 'done' : ''} ${state.commentFocus === c.id ? 'on' : ''}" data-comment="${escapeHtml(c.id)}"><button type="button" class="comment-go" data-comment-go="${escapeHtml(c.id)}" title="${escapeHtml(t('comments.goTip'))}"><span class="comment-where">${icon(found ? 'pointer' : 'file')}<b>${escapeHtml(where)}</b><small>${escapeHtml(time(c.at))}</small></span><span class="comment-text">${escapeHtml(c.text)}</span></button>
      <button type="button" class="icon-button" data-comment-done="${escapeHtml(c.id)}" title="${escapeHtml(t(c.done ? 'comments.reopen' : 'comments.resolve'))}" aria-label="${escapeHtml(t(c.done ? 'comments.reopen' : 'comments.resolve'))}">${icon(c.done ? 'refresh' : 'commentResolve')}</button>
      <button type="button" class="icon-button" data-comment-delete="${escapeHtml(c.id)}" title="${escapeHtml(t('comments.delete'))}" aria-label="${escapeHtml(t('comments.delete'))}">${icon('commentDelete')}</button></li>`;
  }).join('');
  return `${head}<div class="strip-body strip-comments"><form class="comment-new" data-comment-form><span class="comment-target">${icon('commentAdd')}<span>${escapeHtml(target)}</span></span><textarea data-comment-text rows="3" placeholder="${escapeHtml(t('comments.placeholder'))}" aria-label="${escapeHtml(t('comments.text'))}">${escapeHtml(state.commentDraft ?? '')}</textarea><button type="submit" class="button primary">${icon('commentAdd')}<span>${escapeHtml(t('comments.add'))}</span></button></form>
    <ol class="comment-list">${items || `<li class="comment-empty">${icon('comment')}<span>${escapeHtml(t('comments.empty'))}</span></li>`}</ol></div>`;
}

/** Arrange › Tidy up: the selection in even rows with even gaps. */
function tidySelection() {
  const els = selected();
  if (els.length < 2) return 0;
  const n = tidyUp(els.filter((el) => !el.locked));
  if (n) { view().refresh(); commit('tidyUp'); notify('success', t('notice.tidied', { n })); } else notify('info', t('notice.alreadyTidy'));
  return n;
}

/** Refits the height of every text box (after its font or its words changed). */
function refitTexts(pages = design()?.pages ?? []) {
  for (const p of pages) walk(p.elements, (el) => { if (el.type === 'text') fitTextHeight(el); });
}

/** Brand › Styles: a palette and a font pair over the whole design (the panel's check boxes say which). */
function applyStylePreset(id, parts = state.styleParts ?? { colors: true, fonts: true }) {
  const d = design();
  const preset = STYLE_PRESETS.find((p) => p.id === id);
  if (!d || !preset) return 0;
  view().finishTextEdit();
  const n = applyStyle(d, preset, parts);
  if (n) {
    if (parts.fonts) refitTexts();
    view().refresh();
    commit('style');
    notify('success', t('style.applied', { name: t(`style.${id}`) }));
  } else notify('info', t('style.nothing'));
  renderLeftPanel();
  renderRightPanel();
  return n;
}

/** Insert › Bulk create: one copy of the current page per row of a table, {{name}} replaced by the row's value. */
async function bulkCreate(text = null) {
  if (!onDoc()) return 0;
  const v = view();
  const d = design();
  const page = d.pages[v.current];
  const fields = fieldsOf(page);
  if (!fields.length) {
    await alertDialog({ title: t('cmd.bulkCreate'), message: t('bulk.noFields'), detail: t('bulk.noFieldsDetail'), icon: 'bulk' });
    return 0;
  }
  let data = text;
  if (data === null) {
    const sample = [fields.join(','), fields.map((f) => `${f} 1`).join(','), fields.map((f) => `${f} 2`).join(',')].join('\n');
    const values = await formDialog({
      title: t('cmd.bulkCreate'), icon: 'bulk', width: 620, height: 380, ok: t('bulk.create'), note: t('bulk.note', { fields: fields.map((f) => `{{${f}}}`).join(', ') }),
      fields: [{ id: 'data', label: t('bulk.data'), icon: 'csvFile', type: 'textarea', rows: 8, value: state.bulkData ?? sample, autofocus: true }],
    });
    if (!values) return 0;
    data = values.data;
    state.bulkData = data;
  }
  const { names, records } = csvRecords(data);
  if (!records.length || !names.some((n) => fields.includes(n))) { notify('warning', t('bulk.nothing')); return 0; }
  const pages = records.slice(0, 500).map((r) => fillPage(page, r));
  for (const p of pages) {
    refitTexts([p]);
    for (const el of p.elements) if (el.type === 'qr' && !el.qr?.size) el.qr = await native.core('qr', { text: el.text || ' ', ecc: Number(el.ecc ?? 1) }).catch(() => el.qr);
  }
  d.pages.splice(v.current + 1, 0, ...pages);
  const first = v.current + 1;
  v.build();
  v.setPage(first);
  v.scrollToPage(first);
  commit('bulkCreate');
  notify('success', t('bulk.done', { n: pages.length }));
  renderStrip();
  return pages.length;
}

/** Insert › Bulk create from a file: the table read from a CSV or tab-separated file. */
async function bulkCreateFile() {
  const files = await native.chooseFiles([{ name: t('filter.table'), extensions: ['csv', 'tsv', 'txt'] }], { multiple: false });
  if (!files.length) return 0;
  const file = files[0];
  const text = file.file ? await file.file.text() : await native.readText(file.path);
  state.bulkData = text;
  return bulkCreate(null);
}

const TRANSLATE_LANGS = ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant', 'es', 'fr', 'de', 'it', 'pt', 'ru', 'vi', 'th', 'id', 'ar', 'hi'];
const languageName = (code, inLang) => { try { return new Intl.DisplayNames([inLang], { type: 'language' }).of(code) ?? code; } catch { return code; } };

/** Edit › Translate the design (AI): every text of the page or the design into another language, here or in a copy. */
async function translateDesign(choice = null) {
  if (!onDoc()) return 0;
  let values = choice;
  if (!values) {
    values = await formDialog({
      title: t('cmd.translateDesign'), icon: 'translate', width: 520, height: 300, ok: t('ai.translate'), note: t('ai.translateNote'),
      fields: [
        { id: 'to', label: t('ai.translateTo'), icon: 'globe', type: 'select', value: lang() === 'ko' ? 'en' : 'ko', options: TRANSLATE_LANGS.map((c) => [c, languageName(c, lang())]) },
        { id: 'scope', label: t('ai.translateScope'), icon: 'pagesPanel', type: 'select', value: 'all', options: [['all', t('ai.scopeAll')], ['page', t('ai.scopePage')]] },
        { id: 'copy', label: t('ai.translateCopy'), icon: 'copy', type: 'checkbox', value: true },
      ],
    });
    if (!values) return 0;
  }
  const doc = activeDoc();
  const target = values.copy ? snapshot(doc.design) : doc.design;
  const pages = values.scope === 'page' ? [target.pages[view().current]] : target.pages;
  const slots = translationSlots({ pages });
  if (!slots.length) { notify('info', t('ai.nothingToTranslate')); return 0; }
  const name = languageName(values.to, 'en');
  const system = 'You translate the text of graphic designs. Answer with a JSON array of strings only: no explanation, no code fence.';
  const out = [];
  for (let k = 0; k < slots.length; k += 40) {
    const part = slots.slice(k, k + 40).map((s) => s.text);
    const answer = await aiAsk(`Translate each string of this JSON array into ${name}. Keep line breaks, bullets, emoji, numbers, URLs and anything in {{double braces}} as they are. Keep it about as short as the original. Answer with a JSON array of exactly ${part.length} strings in the same order.\n\n${JSON.stringify(part)}`, system);
    if (answer === null) return 0;
    const list = readTranslation(answer, part.length);
    if (!list) { notify('error', t('ai.translateBad')); return 0; }
    out.push(...list);
  }
  slots.forEach((s, k) => s.set(out[k]));
  refitTexts(pages);
  if (values.copy) {
    await addDocument(target, { name: `${stemOf(doc.name)} (${languageName(values.to, lang())})`, format: 'mdsn', kind: 'mdsn' });
  } else {
    view().refresh();
    commit('translate');
  }
  notify('success', t('ai.translated', { n: slots.length }));
  return slots.length;
}

/** The size and the first picture of a video (its poster): { w, h, poster, duration }. */
function videoInfo(src) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    let done = false;
    const finish = (poster = '') => {
      if (done) return;
      done = true;
      resolve({ w: v.videoWidth || 1280, h: v.videoHeight || 720, poster, duration: Number.isFinite(v.duration) ? v.duration : 0 });
      v.removeAttribute('src');
      v.load();
    };
    const timer = setTimeout(() => finish(''), 10000);
    const capture = () => {
      clearTimeout(timer);
      try {
        const c = document.createElement('canvas');
        const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight, 1));
        c.width = Math.max(1, Math.round(v.videoWidth * k));
        c.height = Math.max(1, Math.round(v.videoHeight * k));
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        finish(c.toDataURL('image/jpeg', 0.85));
      } catch { finish(''); }
    };
    v.muted = true;
    v.preload = 'auto';
    v.playsInline = true;
    // A video of known length shows a picture from half a second in; one of unknown length (a
    // recording) its first picture.
    v.addEventListener('loadeddata', () => {
      if (Number.isFinite(v.duration) && v.duration > 1) {
        v.addEventListener('seeked', capture, { once: true });
        setTimeout(capture, 3000);
        v.currentTime = 0.5;
      } else capture();
    }, { once: true });
    v.addEventListener('error', () => { clearTimeout(timer); finish(''); }, { once: true });
    v.src = src;
  });
}

/** Insert › Video: a video file on the page (its first picture shows; the slide show plays it). */
async function insertVideo(file = null) {
  const pick = file ? [file] : await native.chooseFiles([{ name: t('filter.videos'), extensions: ['mp4', 'webm', 'm4v', 'ogv', 'mov'] }], { multiple: false });
  if (!pick.length) return null;
  const src = await busy(t('video.reading'), () => native.readMediaUrl(pick[0]));
  const info = await videoInfo(src);
  if (!onDoc()) await ensureDesign();
  const d = design();
  const k = Math.min((d.width * 0.6) / info.w, (d.height * 0.6) / info.h);
  const w = Math.round(info.w * k);
  const h = Math.round(info.h * k);
  const [el] = addElements([makeElement('video', { src, poster: info.poster, natW: info.w, natH: info.h, name: native.baseName(pick[0].path), ...placeAt(w, h, null), w, h })], 'addVideo');
  notify('success', t('video.added'));
  return el;
}

/** Present › Background sound: a sound file that plays through the slide show. */
async function chooseAudio(file = null) {
  if (!onDoc()) return null;
  const pick = file ? [file] : await native.chooseFiles([{ name: t('filter.sounds'), extensions: ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus'] }], { multiple: false });
  if (!pick.length) return null;
  const src = await busy(t('audio.reading'), () => native.readMediaUrl(pick[0]));
  design().audio = { src, name: native.baseName(pick[0].path), loop: true, volume: 0.8 };
  commit('audio');
  notify('success', t('audio.set', { name: design().audio.name }));
  renderAll();
  return design().audio;
}

function removeAudio() {
  const d = design();
  if (!d?.audio) return;
  delete d.audio;
  commit('audio');
  notify('info', t('audio.removed'));
  renderAll();
}

/** Insert › Photo grid: the layouts as a submenu. */
const photoGridItems = () => Object.keys(PHOTO_GRIDS).map((id) => ({ label: t(`grid.${id}`), icon: 'photoGrid', run: () => addItem({ kind: 'grid', grid: id }).catch(showError) }));

// ───────────────────────── context menus

/** Where the menu was opened: a colour editor opened from it shows there. */
let menuAt = { left: 0, top: 0 };
const pointAnchor = () => ({ getBoundingClientRect: () => new DOMRect(menuAt.left, menuAt.top, 0, 0), contains: () => false });

/** What ui/contextmenu.js needs of the app. */
const menuApi = {
  setProp,
  menuItems,
  action: (id) => propAction(id).catch(showError),
  cropping: () => Boolean(view()?.cropping),
  fonts: () => fontList(),
  usedFonts: () => [...new Set([state.brand.headingFont, state.brand.bodyFont, ...(design()?.pages ?? []).flatMap((p) => { const out = []; walk(p.elements, (el) => { if (el.font) out.push(el.font); }); return out; })].filter(Boolean))],
  designColors: () => (design() ? colorsOf(design()) : []),
  brandColors: () => state.brand.colors,
  aiItem: () => ({ label: t('cmd.aiRewrite'), icon: 'wand', disabled: !commandEnabled('aiRewrite'), items: aiRewriteItems() }),
  openColor: (prop, { none, gradients }) => openColorFor(Object.assign(pointAnchor(), { dataset: { colorProp: prop, none: none ? '1' : '', gradients: gradients ? '1' : '' } })),
  scaleText,
  askNumber: async (prop, { label, icon: glyph, value, min, max, step }) => {
    const values = await formDialog({ title: label, icon: glyph, ok: t('action.ok'), fields: [{ id: 'value', label, icon: glyph, type: 'number', value, min, max, step, autofocus: true }] });
    const n = Number(values?.value);
    if (values && Number.isFinite(n)) setProp(prop, Math.max(min ?? -Infinity, Math.min(max ?? Infinity, n)));
  },
  editQr: async (el) => {
    const values = await formDialog({ title: t('menu.editQr'), icon: 'qr', width: 520, height: 280, ok: t('action.ok'), fields: [{ id: 'text', label: t('props.qrText'), icon: 'link', type: 'textarea', rows: 4, value: el.text, autofocus: true }] });
    if (values && String(values.text).trim()) setProp('text', values.text);
  },
  editCell: (el, cell) => view()?.startCellEdit(el, cell.point),
  tableEdit,
};

/** The selected texts larger or smaller, each from its own size. */
function scaleText(k) {
  const els = selected().filter((el) => !el.locked).flatMap((el) => (el.type === 'group' ? textElements([el]) : [el])).filter((el) => 'size' in el && el.type !== 'draw');
  if (!els.length) return;
  change('prop:size', () => {
    for (const el of els) {
      const next = Math.round(el.size * k);
      el.size = Math.max(4, next === Math.round(el.size) ? next + (k > 1 ? 1 : -1) : next);
      if (el.type === 'text') fitTextHeight(el);
      if (el.type === 'table') el.h = Math.max(el.h, tableHeight(el));
    }
  }, { merge: true });
}

/** A row or column put in or taken out at a cell; the other columns keep their widths. */
function tableEdit(el, kind, { r, c }) {
  change('table', () => {
    const cols = Math.max(1, ...el.rows.map((row) => row.length));
    for (const row of el.rows) while (row.length < cols) row.push('');
    const widths = el.colW?.length === cols ? [...el.colW] : Array(cols).fill(1 / cols);
    if (kind === 'rowAbove' || kind === 'rowBelow') el.rows.splice(kind === 'rowAbove' ? r : r + 1, 0, Array(cols).fill(''));
    if (kind === 'rowDelete' && el.rows.length > 1) el.rows.splice(r, 1);
    if (kind === 'colLeft' || kind === 'colRight') {
      const at = kind === 'colLeft' ? c : c + 1;
      for (const row of el.rows) row.splice(at, 0, '');
      widths.splice(at, 0, widths[c]);
    }
    if (kind === 'colDelete' && cols > 1) { for (const row of el.rows) row.splice(c, 1); widths.splice(c, 1); }
    const sum = widths.reduce((n, w) => n + w, 0);
    el.w *= sum;
    el.colW = widths.map((w) => w / sum);
    el.h = tableHeight(el);
  });
}

const openProps = (rightTab) => updateSettings({ rightOpen: true, rightTab }, { quiet: true });
const alignItems = () => menuItems(['alignLeft', 'alignCenter', 'alignRight', 'sep', 'alignTop', 'alignMiddle', 'alignBottom', 'sep', 'distributeH', 'distributeV']);

/** The menu of the selected elements: first how they look, then what can be done with them. */
function elementItems(els, cell = null) {
  const locked = els.every((el) => el.locked);
  const opacity = Math.round((els[0].opacity ?? 1) * 100);
  const clip = menuItems(['cut', 'copy', 'paste', 'duplicate', 'delete']);
  if (locked) for (const item of clip) if (['cut', 'delete'].includes(item.id)) item.disabled = true;
  const unlock = { ...menuItems(['lock'])[0], checked: undefined, label: t(locked ? 'cmd.unlock' : 'cmd.lock') };
  return tidyItems([
    ...formatItems(menuApi, els, cell),
    'sep', ...clip,
    { label: t('submenu.copyLook'), icon: 'formatPainter', items: menuItems(['copyStyle', 'pasteStyle', 'sep', 'copyPicture']) },
    'sep',
    ...(locked ? [] : [
      { label: t('submenu.order'), icon: 'layers', items: menuItems(['bringFront', 'bringForward', 'sendBackward', 'sendBack']) },
      { label: t('submenu.align'), icon: 'alignCenter', items: alignItems() },
      { label: t('submenu.turn'), icon: 'rotateRight', items: menuItems(['rotateRight', 'rotateLeft', 'sep', 'flipH', 'flipV']) },
      { label: t('props.opacity'), icon: 'opacity', items: [...new Set([100, 90, 75, 50, 25, 10, opacity])].sort((x, y) => y - x).map((n) => ({ label: `${n}%`, icon: 'opacity', checked: n === opacity, run: () => setProp('opacity', n) })) },
      ...(els.length > 1 ? menuItems(['group', 'tidyUp']) : []),
      ...(els.some((el) => el.type === 'group') ? menuItems(['ungroup']) : []),
    ]),
    unlock,
    'sep',
    ...(locked ? [] : [{ label: t('cmd.animate'), icon: 'sparkles', items: ANIMATIONS.map((k) => ({ label: t(`anim.${k}`), icon: 'sparkles', checked: (els[0].anim?.kind ?? 'none') === k, run: () => setProp('anim.kind', k) })) }]),
    ...menuItems(['addComment']),
    { label: t('cmd.properties'), icon: 'formatShape', run: () => openProps('props') },
  ]);
}

/** The menu of an empty place on a page. */
function emptyPageItems(at) {
  return [
    { label: t('cmd.paste'), icon: 'paste', key: 'Ctrl+V', run: () => (state.clipboard ? pasteElements(state.clipboard, at) : pasteFromClipboard()) },
    ...menuItems(['selectAll', 'sep']),
    { label: t('menu.insert'), icon: 'iconInsert', items: menuItems(KIND_TOOLS[kindNow()].insert) },
    { label: t('props.background'), icon: 'fillColor', run: () => openColorFor(Object.assign(pointAnchor(), { dataset: { colorProp: 'page.color', gradients: '1' } })) },
    { label: t('cmd.background'), icon: 'pageBg', run: () => updateSettings({ leftOpen: true, leftTab: 'background' }, { quiet: true }) },
    'sep', ...menuItems(['addPage', 'duplicatePage', 'deletePage', 'resize']),
    'sep', { label: t('menu.view'), icon: 'eye', items: aidItems() },
    ...menuItems(['addComment', 'presentHere']),
  ];
}

function contextMenu(event, hit) {
  event.preventDefault();
  const v = view();
  menuAt = { left: event.clientX, top: event.clientY };
  const els = selected();
  const at = v.toPage(event.clientX, event.clientY);
  const cell = els.length === 1 && hit?.type === 'table' ? { ...v.cellAt(hit, at), point: at } : null;
  showMenu(els.length ? elementItems(els, cell) : emptyPageItems(at), menuAt);
}

const aidItems = () => menuItems(['showRulers', 'showGrid', 'showMargins', 'showBleed', 'snap', 'sep', 'clearGuides', 'sep', 'zoomIn', 'zoomOut', 'zoom100', 'zoomFit']);

/** The rulers' menu; on a guide line, first the guide itself. */
function aidMenu(event, guide) {
  event.preventDefault();
  const remove = () => {
    const list = design()?.guides?.[guide.axis];
    if (!list || !(guide.index in list)) return;
    list.splice(guide.index, 1);
    view().drawGuides();
    commit('guide');
  };
  showMenu([...(guide ? [{ label: t('menu.guideRemove'), icon: 'trash', danger: true, run: remove }, 'sep'] : []), ...aidItems()], { left: event.clientX, top: event.clientY });
}

/** A comment pin on the page. */
function pinMenu(event, id) {
  event.preventDefault();
  const open = (page()?.comments ?? []).filter((c) => (c.el ?? '') === id && !c.done);
  showMenu([
    { label: t('menu.commentsShow'), icon: 'comment', run: () => openCommentsOf(id) },
    { label: t('comments.resolve'), icon: 'commentResolve', disabled: !open.length, run: () => { for (const c of open) resolveComment(c.id); } },
    ...(open.length === 1 ? [{ label: t('comments.delete'), icon: 'commentDelete', danger: true, run: () => deleteComment(open[0].id) }] : []),
  ], { left: event.clientX, top: event.clientY });
}

/** The menu while text is typed on the page: its format, and cut, copy and paste. Typing goes on after it. */
function typingMenu(area) {
  const v = view();
  const { el } = v.editing;
  const span = [area.selectionStart, area.selectionEnd];
  const again = () => {
    if (v.editing?.area !== area) return;
    v.placeEditor();
    area.focus({ preventScroll: true });
    area.setSelectionRange(...span);
  };
  const back = (items) => items.map((item) => (item === 'sep' ? item : {
    ...item, tools: item.tools && back(item.tools), items: item.items && back(item.items), run: item.run && (() => { item.run(); again(); }),
  }));
  showMenu(tidyItems([...back(typingItems(menuApi, el)), 'sep', ...fieldItems(area), 'sep', { label: t('menu.finishText'), icon: 'check', key: 'Esc', run: () => v.finishTextEdit() }]), menuAt, { keepFocus: true });
}

const viewItems = () => menuItems(['leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', 'sep', 'showRulers', 'showGrid', 'snap', 'sep', 'zoomIn', 'zoomOut', 'zoom100', 'zoomFit']);

/** The menu of the page strip's tabs: a page, a comment, a step of the history, or the strip. */
function stripMenu(el, at) {
  const strip = el.closest('[data-strip-page]');
  if (strip) { pageMenu(Number(strip.dataset.stripPage), at); return; }
  const comment = el.closest('[data-comment]');
  if (comment) {
    const id = comment.dataset.comment;
    const done = findComment(design(), id)?.c.done;
    showMenu([
      { label: t('menu.commentGo'), icon: 'pointer', run: () => goComment(id) },
      { label: t(done ? 'comments.reopen' : 'comments.resolve'), icon: done ? 'refresh' : 'commentResolve', run: () => resolveComment(id) },
      'sep', { label: t('comments.delete'), icon: 'commentDelete', danger: true, run: () => deleteComment(id) },
    ], at);
    return;
  }
  const step = el.closest('[data-history]');
  if (step) { showMenu([{ label: t('menu.historyGo'), icon: 'history', run: () => goHistory(Number(step.dataset.history)) }, 'sep', ...menuItems(['undo', 'redo'])], at); return; }
  const tabs = [['pages', 'pagesPanel', 'panel.pageStrip'], ['notes', 'notes', 'bottom.notes'], ['history', 'history', 'bottom.history'], ['comments', 'comment', 'bottom.comments']];
  showMenu([
    ...menuItems(['addPage', 'sep']),
    ...tabs.map(([id, glyph, label]) => ({ label: t(label), icon: glyph, checked: state.settings.bottomOpen && state.settings.bottomTab === id, run: () => { updateSettings({ bottomOpen: true, bottomTab: id }, { quiet: true }); renderStrip(); } })),
    'sep', ...menuItems(['bottomPanel']),
  ], at);
}

/** The right panel: a colour of it, or its tabs. */
function rightPanelMenu(el, at) {
  const button = el.closest('[data-color-prop]');
  const prop = button?.dataset.colorProp;
  const value = prop === 'page.color' ? page()?.background?.color : prop && propTarget() ? getPath(propTarget(), prop) : null;
  const code = isGradient(value) ? null : value;
  showMenu(tidyItems([
    ...(button ? [{ label: t('color.edit'), icon: 'palette', run: () => openColorFor(button.isConnected ? button : Object.assign(pointAnchor(), { dataset: { ...button.dataset } })) }] : []),
    ...(code ? [{ label: t('props.copyColor'), icon: 'copy', run: () => copyColorCode(code) }, { label: t('props.colorToBrand'), icon: 'star', disabled: state.brand.colors.includes(code), run: () => brandChange((b) => b.colors.push(code)) }] : []),
    'sep',
    ...[['props', 'formatShape'], ['animate', 'play'], ['design', 'docProps']].map(([id, glyph]) => ({ label: t(`props.tab.${id}`), icon: glyph, checked: state.settings.rightTab === id, run: () => openProps(id) })),
    'sep', ...menuItems(['rightPanel']),
  ]), at);
}

/** The start page: a recent file, a size, a template, or the page. */
function startMenu(el, at) {
  const tile = el.closest('[data-start]') ?? el.closest('.start-row')?.querySelector('[data-start]');
  const action = (id, value) => () => Promise.resolve(onStartAction({ dataset: { start: id, value } })).catch(showError);
  const value = tile?.dataset.value;
  const kind = tile?.dataset.start;
  let own = [];
  if (kind === 'open-recent' || kind === 'remove-recent') {
    own = [
      { label: t('menu.openFile'), icon: 'folderOpen', run: action('open-recent', value) },
      { label: t('recent.remove'), icon: 'close', run: action('remove-recent', value) },
      { label: t('recent.clear'), icon: 'clearHistory', danger: true, run: action('clear-recent') }, 'sep',
    ];
  } else if (kind === 'preset') own = [{ label: t('menu.newOfSize'), icon: 'fileNew', run: action('preset', value) }, 'sep'];
  else if (kind === 'template') own = [{ label: t('lib.templateNew'), icon: 'template', run: action('template', value) }, 'sep'];
  showMenu([...own, ...menuItems(['new', 'open', 'sep']), { label: t('action.shuffleBackground'), icon: 'refresh', run: action('shuffle') }, { label: t('action.settings'), icon: 'gear', run: action('start-settings') }], at);
}

/** Right-click anywhere but on the pages: the menu of what is under the pointer. The browser's own menu never shows. */
function onContextMenu(event) {
  if (event.defaultPrevented) return; // the pages (design/stage.js) answered it
  event.preventDefault();
  const el = event.target;
  const at = { left: event.clientX, top: event.clientY };
  if (!el?.closest || el.closest('.menu-layer')) return;
  menuAt = at;
  if (view()?.editing?.area === el) { typingMenu(el); return; }
  if (isField(el)) { showMenu(fieldItems(el), at, { keepFocus: true }); return; }
  if (!root.contains(el) || dialogOpen()) return;
  const tab = el.closest('.tab-strip [data-tab]');
  if (tab) {
    const doc = state.docs.find((d) => d.id === Number(tab.dataset.tab));
    showMenu([
      { label: t('cmd.save'), icon: 'save', key: 'Ctrl+S', run: () => saveDocument(doc).catch(showError) },
      { label: t('cmd.saveAs'), icon: 'saveAs', run: () => saveDocument(doc, { as: true }).catch(showError) }, 'sep', ...menuItems(['new', 'sep']),
      { label: t('cmd.closeTab'), icon: 'closeTab', run: () => closeDocument(doc).catch(showError) }, { label: t('cmd.closeAll'), icon: 'closeAll', run: () => closeAll().catch(showError) },
    ], at);
    return;
  }
  if (el.closest('#start-page')) { startMenu(el, at); return; }
  if (!onDoc()) return;
  if (el.closest('#tabs')) showMenu(menuItems(['new', 'open', 'sep', 'prevTab', 'nextTab', 'sep', 'closeAll']), at);
  else if (el.closest('#page-strip')) stripMenu(el, at);
  else if (el.closest('#left-panel')) leftPanelMenu(event);
  else if (el.closest('#right-panel')) rightPanelMenu(el, at);
  else if (el.closest('#toolbar, #statusbar')) showMenu(viewItems(), at);
}

// ───────────────────────── shell

const GRIP_DOTS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';

function renderShell() {
  closeThemePicker();
  const hosts = state.docs.map((doc) => doc.view.el);
  root.innerHTML = `
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <div id="main-view">
        <div id="editor-grid">
          <aside id="left-panel" class="side-panel lib-panel" aria-label="${escapeHtml(t('panel.left'))}"></aside>
          <div class="splitter vertical panel-split" data-split="left" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
          <section id="center">
            <div id="tabs"></div>
            <div id="design-host"></div>
            <div class="splitter bottom-split" data-split="bottom" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="horizontal"></div>
            <section id="page-strip" aria-label="${escapeHtml(t('panel.pageStrip'))}"></section>
            <div class="drop-overlay" aria-hidden="true"><div>${icon('drop')}<span>${escapeHtml(t('drop.hint'))}</span></div></div>
          </section>
          <div class="splitter vertical panel-split" data-split="right" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
          <aside id="right-panel" class="side-panel" aria-label="${escapeHtml(t('panel.right'))}"></aside>
        </div>
        <footer id="statusbar" role="status"></footer>
      </div>
      <div id="start-page" hidden></div>
    </main>
    <div class="resize-grip ${desktop ? '' : 'static'}" ${desktop ? 'data-resize-grip' : 'aria-hidden="true"'} title="${escapeHtml(t('tip.resize'))}" aria-label="${escapeHtml(t('tip.resize'))}" role="separator">${GRIP_DOTS}</div>`;
  const host = root.querySelector('#design-host');
  for (const el of hosts) host.append(el);
  for (const doc of state.docs) doc.view.build();
  renderToolbar();
  if (state.showStart) startPageShown = false;
  renderAll();
}

/** Rulers and the grid, as the settings say, in every open design. */
function applyAids() {
  const s = state.settings;
  for (const doc of state.docs) doc.view.setAids({ rulers: s.showRulers, grid: s.showGrid, gridSize: s.gridSize, margins: s.showMargins, bleed: s.showBleed });
}

function renderChrome() {
  const s = state.settings;
  root.classList.toggle('left-closed', !s.leftOpen);
  root.classList.toggle('right-closed', !s.rightOpen);
  root.classList.toggle('no-status', !s.showStatusBar);
  root.classList.toggle('bottom-closed', !s.bottomOpen);
  root.style.setProperty('--left-width', `${s.leftWidth}px`);
  root.style.setProperty('--right-width', `${s.rightWidth}px`);
  root.style.setProperty('--bottom-height', `${s.bottomHeight}px`);
  applyAids();
  renderMenubar();
  renderToolbarState();
  renderFormatbar();
  renderTabs();
  renderLeftPanel();
  renderRightPanel();
  renderStrip();
  renderStatus();
  updateTitle();
}

let startPageShown = false;
function renderAll() {
  const onStart = state.showStart || !activeDoc();
  root.classList.toggle('on-start', onStart);
  if (!state.transitioning) {
    root.querySelector('#start-page').hidden = !onStart;
    root.querySelector('#main-view').hidden = onStart;
  }
  for (const doc of state.docs) doc.view.el.hidden = doc !== activeDoc() || onStart;
  if (!onStart) requestAnimationFrame(() => activeDoc()?.view.drawRulers());
  renderChrome();
  if (onStart) renderStartPage(); else if (!state.transitioning) stopStartPage();
  startPageShown = onStart;
}

function updateTitle() {
  const doc = state.showStart ? null : activeDoc();
  native.setWindowTitle(doc ? `${isDirty(doc) ? '● ' : ''}${doc.name} — MyDesigner` : `MyDesigner v${VERSION}`);
}

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  if (!menubar) return;
  const onStart = state.showStart || !activeDoc();
  const home = `<button class="menubar-item menubar-home ${onStart ? 'current' : ''}" data-command="home" title="${escapeHtml(t('tip.home'))}" aria-label="${escapeHtml(t('menu.home'))}" aria-pressed="${onStart}">${icon('home')}<span>${escapeHtml(t('menu.home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  const brand = `<div class="app-brand" data-window-drag title="${escapeHtml(`MyDesigner v${VERSION}`)}"><img class="app-brand-icon" src="${appIconUrl}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyDesigner</span><span class="app-brand-version" data-window-drag>v${escapeHtml(VERSION)}</span></div>`;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : '';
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
    onSwitch: (key) => openMenubarMenu(key),
  });
  root.querySelectorAll('.menubar-item.open').forEach((el) => el.classList.remove('open'));
  button.classList.add('open');
}

// ───────────────────────── tool bar and context bar

const TOOLBAR = [
  ['new', 'open', 'save', 'print', 'export'],
  ['undo', 'redo'],
  ['cut', 'copy', 'paste'],
  'insert', // what is put on a page of this kind of design (ui/kinds.js)
  ['group', 'ungroup', 'duplicate', 'delete'],
  ['bringFront', 'sendBack'],
  ['find', 'zoomOut', 'zoomFit', 'zoomIn', 'showRulers', 'showGrid'],
  ['addPage', 'present'],
];
/** The drawing tools live in a dock at the top of the left panel; 'shapes' opens the menu of every shape. */
const TOOL_DOCK = ['toolSelect', 'toolHand', 'toolText', 'toolSticky', 'toolRect', 'toolRoundRect', 'toolEllipse', 'toolTriangle', 'toolStar', 'toolDiamond', 'toolHexagon', 'toolHeart', 'toolSpeech', 'shapes', 'toolLine', 'toolArrow', 'toolFrame', 'toolDraw', 'toolMarker', 'toolHighlighter', 'toolEraser'];

function toolDockHtml() {
  const current = TOOL_DOCK.find((id) => id !== 'shapes' && commands[id].checked?.()) ?? (commands.shapes.checked?.() ? 'shapes' : null);
  return `<section class="tool-dock-box" aria-label="${escapeHtml(t('menu.tools'))}"><header class="tool-dock-head"><h2>${icon('pointer')}<span>${escapeHtml(t('menu.tools'))}</span></h2><span class="tool-dock-current" data-dock-current>${current ? escapeHtml(t(commands[current].label)) : ''}</span></header>
    <div class="tool-dock" role="toolbar" aria-label="${escapeHtml(t('menu.tools'))}">${TOOL_DOCK.map((id) => toolButton(id, id === 'shapes' ? 'dock-menu' : '')).join('')}</div></section>`;
}
const TOOLBAR_RIGHT = ['themeSplit', 'language', 'settings', 'about'];

/** The kind of the open design (social, presentation, print, video, other): it decides the toolbar's tools. */
const kindNow = () => designKind(onDoc() ? design() : null, state.presets);

/** The kind button of the second row: the kind the tools are for, and the size. */
function kindMenu(anchor) {
  const now = kindNow();
  showMenu([
    ...KIND_IDS.map((id) => ({ label: t(`presetgroup.${id}`), icon: KIND_ICONS[id], checked: id === now, run: () => { design().kind = id; commit('designProps'); renderFormatbar(); } })),
    'sep', ...menuItems(['resize', 'designProps']),
  ], anchor);
}

function toolbarAnchor(id) {
  return root.querySelector(`#toolbar [data-command="${id}"], #formatbar [data-command="${id}"], #left-panel .tool-dock [data-command="${id}"]`) ?? root.querySelector('#toolbar');
}

const toolButton = (id, extra = '') => {
  const command = commands[id];
  const glyph = id === 'language' ? switchFlag(lang()) : icon(command.icon);
  return `<button class="tool-button ${extra}" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(command.label))}">${glyph}</button>`;
};

function renderToolbar() {
  const toolbar = root.querySelector('#toolbar');
  const kind = kindNow();
  toolbar.dataset.kind = kind;
  const button = (id) => {
    if (id === 'shapesSplit') return `<span class="split-button">${toolButton('toolRect')}<button class="tool-button split-arrow" data-command="shapes" title="${escapeHtml(t('cmd.shapes'))}" aria-label="${escapeHtml(t('cmd.shapes'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    if (id === 'themeSplit') return `<span class="split-button">${toolButton('theme')}<button class="tool-button split-arrow" data-command="themeMenu" title="${escapeHtml(commandTip('themeMenu'))}" aria-label="${escapeHtml(t('cmd.themeMenu'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    return toolButton(id);
  };
  toolbar.innerHTML = `<div class="toolbar-inner">
    <div class="toolbar-left">${TOOLBAR.map((group) => (group === 'insert' ? `<div class="tool-group" data-kind-insert>${KIND_TOOLS[kind].insert.map(button).join('')}</div>` : `<div class="tool-group">${group.map(button).join('')}</div>`)).join('<span class="tool-sep" aria-hidden="true"></span>')}</div>
    <span class="grow"></span>
    <div class="toolbar-right tool-group">${TOOLBAR_RIGHT.map(button).join('')}</div>
  </div><div id="formatbar" role="toolbar" aria-label="${escapeHtml(t('panel.contextbar'))}"></div>`;
  updateMinimumWidth();
}

function renderToolbarState() {
  for (const element of root.querySelectorAll('#toolbar [data-command], #formatbar [data-command], #left-panel .tool-dock [data-command], #menubar .titlebar-panels [data-command], #statusbar [data-command]')) {
    const id = element.dataset.command;
    if (!commands[id]) continue;
    element.disabled = !commandEnabled(id);
    if (element.classList.contains('split-arrow') || element.closest('.stepper')) continue;
    const checked = commands[id]?.checked?.();
    element.classList.toggle('active', Boolean(checked));
    if (checked !== undefined) element.setAttribute('aria-pressed', String(Boolean(checked)));
  }
  const dockCurrent = root.querySelector('#left-panel [data-dock-current]');
  if (dockCurrent) {
    const id = TOOL_DOCK.find((c) => c !== 'shapes' && commands[c].checked?.()) ?? (commands.shapes.checked?.() ? 'shapes' : null);
    dockCurrent.textContent = id ? t(commands[id].label) : '';
  }
  renderZoom();
}

const fbButton = (action, glyph, label, on = false) => `<button type="button" class="tool-button ${on ? 'active' : ''}" data-action="${action}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" aria-pressed="${on}">${icon(glyph)}</button>`;
const fbColor = (prop, value, label, opts = '') => `<button type="button" class="tool-button color-tool" data-color-prop="${prop}" ${opts} title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" style="--c:${escapeHtml(isGradient(value) ? 'linear-gradient(90deg,' + value.stops.map((s) => s[1]).join(',') + ')' : value || 'transparent')}">${icon(prop === 'color' ? 'textColor' : prop === 'stroke' ? 'lineColor' : 'fillColor')}<i></i></button>`;
const sep = '<span class="tool-sep" aria-hidden="true"></span>';

/**
 * The toolbar's second row: the kind of the design, then what can be done to the selection (or the
 * drawing tool) right now; with nothing selected, the page and what this kind of design needs.
 */
function renderFormatbar() {
  const toolbar = root.querySelector('#toolbar');
  if (!toolbar) return;
  if (toolbar.dataset.kind !== kindNow()) { renderToolbar(); renderToolbarState(); }
  const bar = root.querySelector('#formatbar');
  const v = onDoc() ? view() : null;
  if (!v) { bar.innerHTML = `<div class="toolbar-inner"><span class="fb-hint">${icon('info')}<span>${escapeHtml(t('fb.noDesign'))}</span></span></div>`; return; }
  const els = v.selected();
  const el = els[0];
  const kind = kindNow();
  const kindButton = `<button type="button" class="small-button kind-button" data-kind-menu title="${escapeHtml(t('kind.tip'))}" aria-haspopup="true">${icon(KIND_ICONS[kind])}<span>${escapeHtml(t(`presetgroup.${kind}`))}</span>${icon('chevronDown', 'icon tiny')}</button>${sep}`;
  let left = '';
  if (v.tool === 'draw' || v.tool === 'eraser') {
    const s = state.settings;
    left = `<span class="fb-label">${icon('pencil')}<span>${escapeHtml(t('tool.draw'))}</span></span>
      ${['pen', 'marker', 'highlighter'].map((b) => `<button type="button" class="tool-button ${v.tool === 'draw' && s.brush === b ? 'active' : ''}" data-brush-pick="${b}" title="${escapeHtml(t(`brush.${b}`))}" aria-label="${escapeHtml(t(`brush.${b}`))}">${icon(b === 'pen' ? 'pencil' : b === 'marker' ? 'formatPainter' : 'highlight')}</button>`).join('')}
      ${fbButton('tool:eraser', 'clear', t('brush.eraser'), v.tool === 'eraser')}${sep}
      <button type="button" class="tool-button color-tool" data-pen-pick title="${escapeHtml(t('draw.color'))}" style="--c:${s.penColor}">${icon('lineColor')}<i></i></button>
      <span class="fb-field"><span>${escapeHtml(t('draw.size'))}</span><input type="number" data-fb-pen-size value="${s.penSize}" min="1" max="120" step="1"/></span>
      ${sep}${fbButton('tool:select', 'pointer', t('draw.stop'))}`;
  } else if (!el) {
    const bg = v.page.background ?? {};
    left = `<span class="fb-label">${icon('pageSetup')}<span>${escapeHtml(t('page.label', { n: v.current + 1 }))}</span></span>
      ${fbColor('page.color', bg.gradient ?? bg.color, t('props.background'), 'data-gradients="1"')}
      <button type="button" class="small-button" data-panel-open="background">${icon('pageBg')}<span>${escapeHtml(t('cmd.background'))}</span></button>${sep}
      ${KIND_TOOLS[kind].page.map((id) => (id === 'animate' ? `<button type="button" class="small-button" data-tab-open="animate">${icon('sparkles')}<span>${escapeHtml(t('props.tab.animate'))}</span></button>` : `<button type="button" class="small-button" data-command="${id}" title="${escapeHtml(commandTip(id))}">${icon(commands[id].icon)}<span>${escapeHtml(t(commands[id].label))}</span></button>`)).join('')}`;
  } else {
    const textual = ['text', 'shape'].includes(el.type) && els.every((e) => e.type === el.type);
    if (textual) {
      left += `<span class="fb-field fb-font"><input type="text" list="fb-fonts" data-fb-prop="font" value="${escapeHtml(el.font ?? '')}" placeholder="${escapeHtml(t('props.fontDefault'))}" aria-label="${escapeHtml(t('props.font'))}"/></span><datalist id="fb-fonts">${fontList().filter(Boolean).slice(0, 300).map((f) => `<option value="${escapeHtml(f)}"></option>`).join('')}</datalist>
        <span class="stepper fb-size"><button class="tool-button stepper-button-tool" data-action="size:-1" title="${escapeHtml(t('cmd.fontShrink'))}" aria-label="${escapeHtml(t('cmd.fontShrink'))}">${icon('minus')}</button><input class="stepper-value" type="text" inputmode="decimal" data-fb-prop="size" value="${Math.round(el.size)}" aria-label="${escapeHtml(t('props.size'))}"/><button class="tool-button stepper-button-tool" data-action="size:1" title="${escapeHtml(t('cmd.fontGrow'))}" aria-label="${escapeHtml(t('cmd.fontGrow'))}">${icon('plus')}</button></span>
        ${fbColor('color', el.color, t('props.color'))}
        ${fbButton('toggle:bold', 'bold', t('cmd.bold'), el.bold)}${fbButton('toggle:italic', 'italic', t('cmd.italic'), el.italic)}${el.type === 'text' ? fbButton('toggle:underline', 'underline', t('cmd.underline'), el.underline) + fbButton('toggle:strike', 'strike', t('cmd.strike'), el.strike) : ''}
        ${sep}${fbButton('set:align:left', 'textAlignLeft', t('cmd.textLeft'), el.align === 'left')}${fbButton('set:align:center', 'textAlignCenter', t('cmd.textCenter'), el.align === 'center')}${fbButton('set:align:right', 'textAlignRight', t('cmd.textRight'), el.align === 'right')}
        ${el.type === 'text' ? fbButton('set:list:bullet', 'listBullet', t('cmd.bullets'), el.list === 'bullet') + fbButton('set:case:upper', 'caseChange', t('cmd.uppercase'), el.case === 'upper') : ''}${sep}`;
    }
    if (el.type === 'shape') left += `${fbColor('fill', el.fill, t('props.fill'), 'data-gradients="1" data-none="1"')}${fbColor('stroke', el.stroke, t('props.border'), 'data-none="1"')}${sep}`;
    if (el.type === 'line') left += `${fbColor('stroke', el.stroke, t('draw.color'))}<span class="fb-field"><span>${escapeHtml(t('props.thickness'))}</span><input type="number" data-fb-prop="strokeWidth" value="${Math.round(el.strokeWidth * 10) / 10}" min="0.5" max="200" step="0.5"/></span>${fbButton('reverseLine', 'reverse', t('cmd.reverseLine'))}${sep}`;
    if (['icon', 'draw'].includes(el.type)) left += `${fbColor('color', el.color, t('props.color'))}${sep}`;
    if (['image', 'frame'].includes(el.type) && el.src) left += `<button type="button" class="small-button ${v.cropping ? 'active' : ''}" data-action="crop">${icon('imageFormat')}<span>${escapeHtml(t(v.cropping ? 'cmd.cropDone' : 'cmd.crop'))}</span></button><button type="button" class="small-button" data-action="removeBackground">${icon('transparentBg')}<span>${escapeHtml(t('cmd.removeBackground'))}</span></button><button type="button" class="small-button" data-tab-open="props">${icon('sparkles')}<span>${escapeHtml(t('props.filters'))}</span></button>${sep}`;
    if (['table', 'chart', 'qr'].includes(el.type)) left += `<button type="button" class="small-button" data-tab-open="props">${icon('edit')}<span>${escapeHtml(t('fb.editData'))}</span></button>${sep}`;
    left += `<button type="button" class="small-button" data-tab-open="animate">${icon('sparkles')}<span>${escapeHtml(t('props.tab.animate'))}</span></button>
      <span class="fb-field"><span>${icon('opacity')}</span><input type="range" data-fb-prop="opacity" min="0" max="100" value="${Math.round((el.opacity ?? 1) * 100)}" aria-label="${escapeHtml(t('props.opacity'))}"/></span>
      ${sep}${toolButton('bringForward')}${toolButton('sendBackward')}${toolButton('flipH')}${toolButton('lock')}${toolButton('copyStyle')}${toolButton('pasteStyle')}`;
  }
  bar.innerHTML = `<div class="toolbar-inner"><div class="fb-left">${kindButton}${left}</div></div>`;
  renderToolbarState();
}

function fontList() {
  const base = BASE_FONTS.map((f) => f.replace(/'/g, ''));
  const list = state.fonts.length ? [...state.fonts] : base;
  return [...new Set(['', ...base.filter(Boolean), ...list])];
}

function setSelect(select, value) {
  if (select && select.value !== value) setSelectValue(select, value);
}

function renderZoom() {
  const v = onDoc() ? view() : null;
  const status = root.querySelector('[data-status-zoom]');
  if (status) status.textContent = v ? `${Math.round(v.zoom * 100)}%` : '—';
}

function updateMinimumWidth() {
  requestAnimationFrame(() => {
    const widthOf = (selector) => [...root.querySelectorAll(selector)].reduce((sum, el) => sum + el.scrollWidth, 0);
    const toolbar = root.querySelector('#toolbar');
    if (!toolbar || !toolbar.offsetParent || !toolbar.querySelector('.toolbar-left')?.scrollWidth) return;
    const menusWidth = [...root.querySelectorAll('.app-brand, #menubar > .menubar-item, .menubar-sep, .window-controls, .titlebar-panels')].reduce((sum, el) => sum + el.offsetWidth + 2, 40);
    const style = getComputedStyle(toolbar);
    const pad = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 30;
    const width = Math.ceil(Math.max(menusWidth, widthOf('#toolbar .toolbar-left') + widthOf('#toolbar .toolbar-right') + pad));
    if (Math.abs(width - state.minWidth) < 1) return;
    state.minWidth = width;
    document.documentElement.style.setProperty('--min-width', `${width}px`);
    native.setMinimumSize(width, 640);
  });
}

// ───────────────────────── tabs, panels, page strip, status bar

function renderTabs() {
  const host = root.querySelector('#tabs');
  if (!host) return;
  host.innerHTML = `<div class="tab-strip" role="tablist">${state.docs.map((doc) => `<div class="tab ${doc.id === state.activeId ? 'active' : ''} ${isDirty(doc) ? 'dirty' : ''}" data-tab="${doc.id}" role="tab" aria-selected="${doc.id === state.activeId}" title="${escapeHtml(doc.path ?? doc.name)}">${icon(fileIcon(doc.path ?? `${doc.name}.mdsn`), 'icon tiny')}<span class="tab-name">${escapeHtml(doc.name)}</span><span class="tab-dirty">●</span><button class="tab-close" data-tab-close="${doc.id}" title="${escapeHtml(t('cmd.closeTab'))}" aria-label="${escapeHtml(t('cmd.closeTab'))}">${icon('close')}</button></div>`).join('')}</div>
    <span class="tab-tools">${['prevTab', 'nextTab'].map((id) => `<button class="tab-scroll" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(commands[id].label))}" ${state.docs.length > 1 ? '' : 'disabled'}>${icon(commands[id].icon)}</button>`).join('')}<button class="tab-add" data-command="new" title="${escapeHtml(commandTip('new'))}" aria-label="${escapeHtml(t('cmd.new'))}">${icon('plus')}</button></span>`;
  const active = host.querySelector('.tab.active');
  active?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

const appApi = {
  state,
  root,
  commands,
  settings: () => state.settings,
  updateSettings,
  notify,
  version: () => VERSION,
  run,
  fonts: fontList,
  design,
  page,
  view,
  selected,
  selection: () => view()?.selection ?? [],
  pageIndex: () => view()?.current ?? 0,
  tool: () => view()?.tool ?? 'select',
  toolElement: toolEl,
  toolDock: () => toolDockHtml(),
  setTool: (id) => { if (onDoc()) view().setTool(id, id === 'draw' ? drawOptions() : {}); },
  cropping: () => Boolean(view()?.cropping),
  cropZoom: () => { const el = view()?.cropping; if (!el) return 1; const base = coverCrop(el.w, el.h, el.natW, el.natH); return base.w / el.crop.w; },
  addItem: (item, at) => addItem(item, at).catch(showError),
  useTemplate: (id) => useTemplate(id).catch(showError),
  panelAction: (action) => panelAction(action).catch(showError),
  setProp,
  setBackground,
  applyColor,
  applyStylePreset: (id) => applyStylePreset(id),
  brandChange,
  uploadMenu,
  toggleLayer,
  selectLayer,
  moveLayer,
  pageCommand,
  movePage,
  goPage,
  setPageProp,
  designColors: () => (design() ? colorsOf(design()) : []),
  designColorUses: () => (design() ? colorUsesOf(design()) : []),
  renderLeft: () => renderLeftPanel(),
  pagePicks: () => pagePicks(),
  penColorPopover: (anchor) => penColorPopover(anchor),
  tablePicker: (anchor) => tablePicker(anchor),
  mineAction: (action, id) => mineAction(action, id),
  pickPage: (i, event) => pickPage(i, event),
  deletePageAt: (i) => deletePageAt(i),
  deletePages: (list) => deletePages(list),
  showError,
  // the tutorial's view of the app
  ensureDesign,
  count: (type, filled = false) => { let n = 0; for (const p of design()?.pages ?? []) walk(p.elements, (el) => { if (el.type === type && (!filled || el.src)) n += 1; }); return n; },
  texts: () => { const out = []; for (const p of design()?.pages ?? []) walk(p.elements, (el) => { if (el.type === 'text') out.push(el.text); }); return out; },
  tutorialSnapshot: () => {
    const sel = selected()[0];
    const c = (type, filled) => appApi.count(type, filled);
    return { texts: c('text'), shapes: c('shape'), icons: c('icon'), emojis: c('emoji'), images: c('image'), frames: c('frame'), filledFrames: c('frame', true), draws: c('draw'), textValues: appApi.texts(), sel: sel ? { id: sel.id, x: sel.x, y: sel.y, w: sel.w, h: sel.h } : null, color: sel?.color, fill: JSON.stringify(sel?.fill), historyAt: activeDoc()?.history.index ?? 0, background: JSON.stringify(page()?.background), pages: design()?.pages.length ?? 0 };
  },
  setTextOfSelection: (text) => { const el = selected()[0]; if (el && 'text' in el) { view().finishTextEdit(); setProp('text', text); } },
  selectedMoved: (s) => { const el = selected()[0]; return Boolean(el && s.sel && el.id === s.sel.id && (Math.abs(el.x - s.sel.x) > 1 || Math.abs(el.y - s.sel.y) > 1)); },
  selectedResized: (s) => { const el = selected()[0]; return Boolean(el && s.sel && el.id === s.sel.id && (Math.abs(el.w - s.sel.w) > 1 || Math.abs(el.h - s.sel.h) > 1)); },
  nudgeSelection: (dx, dy) => change('move', (p) => ops.nudge(p, view().selection, dx, dy)),
  scaleSelection: (k) => change('resize', () => { for (const el of selected()) { const cx = el.x + el.w / 2; const cy = el.y + el.h / 2; el.w *= k; el.h *= k; el.x = cx - el.w / 2; el.y = cy - el.h / 2; } }),
  selectedColor: () => selected()[0]?.color,
  selectedFill: () => JSON.stringify(selected()[0]?.fill),
  historyAt: () => activeDoc()?.history.index ?? 0,
  selectAll: () => run('selectAll'),
  addSamplePicture: () => addPicture(samplePicture(), null, 'sample'),
  cropped: () => { const el = selected()[0]; return Boolean(el?.crop && (el.crop.w < 0.999 || el.crop.h < 0.999)); },
  animateSomething: async () => {
    // The page may be the empty one just added: a heading is put on it to animate.
    if (!selected()[0] && !view().page.elements.length) await addText('heading');
    const el = selected()[0] ?? view().page.elements[0];
    if (el) { view().select([el.id]); setProp('anim.kind', 'rise'); }
  },
  presenting: () => Boolean(state.presenter),
  drawSample: () => { const d = design(); const pts = Array.from({ length: 30 }, (_, i) => [d.width * (0.2 + i * 0.02), d.height * (0.5 + Math.sin(i / 3) * 0.08), 0.5]); view().page.elements.push(drawElement(pts, drawOptions(), false)); view().refresh(); commit('draw'); },
  saved: () => Boolean(activeDoc()) && !isDirty(activeDoc()) && Boolean(activeDoc().path),
};

/** A made-up picture for the tutorial (a sunset as SVG, so nothing has to be downloaded). */
function samplePicture() {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff7a59"/><stop offset=".6" stop-color="#ffd27a"/><stop offset="1" stop-color="#7fb2ff"/></linearGradient></defs><rect width="1200" height="800" fill="url(#s)"/><circle cx="600" cy="470" r="150" fill="#fff3c4"/><path d="M0 560L220 420L420 540L640 380L900 560L1200 430V800H0Z" fill="#3b4a6b"/><path d="M0 640L300 540L560 640L860 520L1200 640V800H0Z" fill="#26324d"/></svg>';
  return { src: `data:image/svg+xml;base64,${btoa(svg)}`, natW: 1200, natH: 800 };
}

function renderLeftPanel() {
  const host = root.querySelector('#left-panel');
  if (!host || (state.showStart && !state.transitioning)) return;
  const active = document.activeElement;
  if (active && host.contains(active) && active.matches('input[type="text"], input[type="search"], input:not([type])') && !active.matches('[data-panel-search]')) return;
  renderSidePanel(appApi, host);
  // Every row of the library's tile grids is full; the panel's width changes refit them.
  fillRows(host);
  titleAll(host);
  if (!leftRows && globalThis.ResizeObserver) {
    let width = 0;
    leftRows = new ResizeObserver(() => { const w = host.clientWidth; if (w !== width) { width = w; fillRows(host); } });
    leftRows.observe(host);
  }
}
let leftRows = null;

function renderRightPanel() {
  const host = root.querySelector('#right-panel');
  if (!host || (state.showStart && !state.transitioning)) return;
  const active = document.activeElement;
  if (active && host.contains(active) && active.matches('input[type="text"], input:not([type]), textarea')) return;
  renderProps(appApi, host);
  fillRows(host);
  readyTransitionTiles(host);
  titleAll(host);
}

/** The page strip under the pages: every page small, the current one marked; drag to reorder. */
function renderStrip() {
  const host = root.querySelector('#page-strip');
  if (!host || (state.showStart && !state.transitioning)) return;
  const d = onDoc() ? design() : null;
  if (!d) { host.innerHTML = ''; return; }
  const current = view().current;
  // Folded: one bar with the strip's name and page count, Present, and the button that unfolds it.
  if (!state.settings.bottomOpen) {
    host.innerHTML = `<div class="strip-folded"><button type="button" class="strip-folded-tab" data-command="bottomPanel" title="${escapeHtml(t('panel.unfoldBottom'))}">${icon('pagesPanel')}<span>${escapeHtml(t('panel.pageStrip'))}</span><small>${escapeHtml(t('status.pages', { n: d.pages.length }))}</small></button><span class="grow"></span>
      <button type="button" class="icon-button" data-command="present" title="${escapeHtml(commandTip('present'))}" aria-label="${escapeHtml(t('cmd.present'))}">${icon('presentation')}</button>
      <button type="button" class="icon-button panel-fold" data-command="bottomPanel" title="${escapeHtml(t('panel.unfoldBottom'))}" aria-label="${escapeHtml(t('panel.unfoldBottom'))}" aria-expanded="false">${icon('panelFoldUp')}</button></div>`;
    return;
  }
  // Open: a head row (the tabs: pages, speaker notes, history; Present and fold at the right), under
  // it the tab: ‹ pages › with › at the right edge, the page's notes, or the list of changes.
  const tab = state.settings.bottomTab;
  const notesArea = host.querySelector('.strip-notes textarea');
  if (tab === 'notes' && notesArea && document.activeElement === notesArea && Number(notesArea.dataset.page) === current) return;
  const picks = pagePicks().length > 1 ? pagePicks() : [];
  const openComments = commentsOf(d).filter((x) => !x.c.done).length;
  if (tab === 'comments' && document.activeElement === host.querySelector('[data-comment-text]')) return;
  const tabButton = (id, glyph, label, extra = '') => `<button type="button" class="strip-tab ${tab === id ? 'on' : ''}" data-bottom-tab="${id}" role="tab" aria-selected="${tab === id}">${icon(glyph)}<span>${escapeHtml(label)}</span>${extra}</button>`;
  const head = `<div class="strip-head" role="tablist">${tabButton('pages', 'pagesPanel', t('panel.pageStrip'), `<small>${escapeHtml(t('status.pages', { n: d.pages.length }))}</small>`)}${tabButton('notes', 'notes', t('bottom.notes'), d.pages[current]?.notes ? '<i class="strip-dot"></i>' : '')}${tabButton('history', 'history', t('bottom.history'))}${tabButton('comments', 'comment', t('bottom.comments'), openComments ? `<small class="strip-badge">${openComments}</small>` : '')}${tab === 'pages' && picks.length ? `<button type="button" class="chip danger-chip" data-pages-delete ${picks.length >= d.pages.length ? 'disabled' : ''} title="${escapeHtml(t('page.pickTip'))}">${icon('pageDelete')}<span>${escapeHtml(t('page.deleteSelected', { n: picks.length }))}</span></button>` : ''}<span class="grow"></span>
      <button type="button" class="icon-button" data-command="present" title="${escapeHtml(commandTip('present'))}" aria-label="${escapeHtml(t('cmd.present'))}">${icon('presentation')}</button>
      <button type="button" class="icon-button panel-fold" data-command="bottomPanel" title="${escapeHtml(t('panel.close'))}" aria-label="${escapeHtml(t('panel.close'))}">${icon('panelFoldDown')}</button></div>`;
  if (tab === 'notes') {
    const page = d.pages[current];
    host.innerHTML = `${head}<div class="strip-body strip-notes"><span class="strip-notes-label">${icon('notes')}<b>${escapeHtml(page?.name || t('page.label', { n: current + 1 }))}</b><small>${escapeHtml(t('bottom.notesTip'))}</small></span><textarea data-page="${current}" placeholder="${escapeHtml(t('props.notesPlaceholder'))}" aria-label="${escapeHtml(t('bottom.notes'))}">${escapeHtml(page?.notes ?? '')}</textarea></div>`;
    const area = host.querySelector('.strip-notes textarea');
    area.addEventListener('input', () => { const v = view(); const pg = design()?.pages[Number(area.dataset.page)]; if (!v || !pg) return; pg.notes = area.value; commit('page:notes', { merge: true }); });
    return;
  }
  if (tab === 'comments') {
    host.innerHTML = commentsTabHtml(d, head);
    const form = host.querySelector('[data-comment-form]');
    const area = form.querySelector('textarea');
    area.addEventListener('input', () => { state.commentDraft = area.value; });
    area.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); } });
    form.addEventListener('submit', (e) => { e.preventDefault(); const text = area.value; if (!text.trim()) return; state.commentDraft = ''; area.blur(); addCommentFlow(text).catch(showError); });
    host.querySelector('.comment-item.on')?.scrollIntoView?.({ block: 'nearest' });
    return;
  }
  if (tab === 'history') {
    const doc = activeDoc();
    const steps = doc.history.list();
    const time = (at) => new Date(at).toLocaleTimeString(lang() === 'ko' ? 'ko-KR' : 'en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    host.innerHTML = `${head}<div class="strip-body strip-history"><div class="history-tools">${toolButton('undo')}${toolButton('redo')}<small>${escapeHtml(t('bottom.historyTip', { n: steps.length }))}</small></div>
      <ol class="history-list">${steps.map((st, k) => `<li><button type="button" class="history-step ${st.current ? 'on' : ''} ${steps.findIndex((x) => x.current) < k ? 'ahead' : ''}" data-history="${k}"><span class="history-num">${k + 1}</span><span class="history-label">${escapeHtml(historyLabel(st.label))}</span><small>${escapeHtml(time(st.at))}</small></button></li>`).join('')}</ol></div>`;
    host.querySelector('.history-step.on')?.scrollIntoView?.({ block: 'nearest' });
    return;
  }
  host.innerHTML = `${head}
    <div class="strip-body"><button type="button" class="strip-nav" data-strip-nav="-1" title="${escapeHtml(t('panel.stripBack'))}" aria-label="${escapeHtml(t('panel.stripBack'))}">${icon('chevronLeft')}</button><div class="strip-scroll">${d.pages.map((p, i) => `<button type="button" class="strip-page ${i === current ? 'on' : ''} ${picks.includes(i) ? 'picked' : ''} ${p.hidden ? 'is-hidden' : ''}" data-strip-page="${i}" draggable="true" title="${escapeHtml(`${p.name || t('page.label', { n: i + 1 })} · ${t('page.pickTip')}`)}"><span class="strip-pic">${miniPage(d, p, 180)}</span><span class="strip-num">${i + 1}</span>${d.pages.length > 1 ? `<span class="strip-del" role="button" tabindex="-1" data-strip-delete="${i}" title="${escapeHtml(t('page.delete'))}" aria-label="${escapeHtml(t('page.delete'))}">${icon('trash')}</span>` : ''}</button>`).join('')}
    <button type="button" class="strip-add" data-strip-add title="${escapeHtml(t('page.add'))}" aria-label="${escapeHtml(t('page.add'))}">${icon('plus')}</button></div><button type="button" class="strip-nav" data-strip-nav="1" title="${escapeHtml(t('panel.stripForward'))}" aria-label="${escapeHtml(t('panel.stripForward'))}">${icon('chevronRight')}</button></div>`;
  host.querySelector('.strip-page.on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  const scroller = host.querySelector('.strip-scroll');
  scroller.addEventListener('scroll', () => stripNavState(host), { passive: true });
  // The wheel turns the strip sideways (it has no scroll bar: the ‹ › buttons and the wheel move it).
  scroller.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && !e.ctrlKey) { e.preventDefault(); scroller.scrollLeft += e.deltaY; } }, { passive: false });
  stripResize?.disconnect();
  stripResize = new ResizeObserver(() => stripNavState(host));
  stripResize.observe(scroller);
  stripNavState(host);
}

/** A step of the history in words: what the change was. */
function historyLabel(label) {
  const key = String(label ?? 'edit');
  if (key.startsWith('page:')) return t('history.page');
  return t(`history.${key}`, null, '') || t(`cmd.${key}`, null, '') || t('history.edit');
}

function goHistory(i) {
  const doc = activeDoc();
  const step = doc?.history.go(i);
  if (step) { applyStep(doc, step); renderStrip(); }
}

let stripResize = null;
/** The ‹ › buttons of the strip: off at the ends, and both off when every page shows. */
function stripNavState(host) {
  const s = host.querySelector('.strip-scroll');
  if (!s) return;
  const max = s.scrollWidth - s.clientWidth;
  for (const b of host.querySelectorAll('[data-strip-nav]')) b.disabled = max <= 1 || (b.dataset.stripNav === '-1' ? s.scrollLeft <= 1 : s.scrollLeft >= max - 1);
}

function renderStripActive() {
  const host = root.querySelector('#page-strip');
  const current = view()?.current;
  for (const b of host?.querySelectorAll('[data-strip-page]') ?? []) b.classList.toggle('on', Number(b.dataset.stripPage) === current);
  host?.querySelector('.strip-page.on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

function renderSelectionStatus() {
  const el = root.querySelector('[data-status-sel]');
  if (!el) return;
  const els = selected();
  if (!els.length) { el.hidden = true; return; }
  const b = els.length === 1 && els[0].type !== 'line' ? els[0] : unionBounds(els);
  el.hidden = false;
  el.querySelector('span').textContent = `${els.length > 1 ? `${els.length} · ` : ''}X ${Math.round(b.x)}  Y ${Math.round(b.y)}  ·  ${Math.round(b.w)} × ${Math.round(b.h)}${els.length === 1 && els[0].rot ? `  ·  ${Math.round(els[0].rot)}°` : ''}`;
}

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const doc = state.showStart ? null : activeDoc();
  const v = doc?.view;
  const notice = state.notice ? `<span class="status-notice ${state.notice.kind}">${icon(state.notice.kind === 'error' ? 'error' : state.notice.kind === 'warning' ? 'warning' : state.notice.kind === 'success' ? 'check' : 'info')}<span>${escapeHtml(state.notice.text)}</span></span>` : '';
  const d = doc?.design;
  const items = doc ? [
    `<span class="status-item" title="${escapeHtml(t('tip.pageStatus'))}">${icon('pagesPanel')}<span>${escapeHtml(t('status.page', { n: v.current + 1, total: d.pages.length }))}</span></span>`,
    `<button class="status-item" data-command="resize" title="${escapeHtml(commandTip('resize'))}">${icon('paperSize')}<span>${escapeHtml(`${Math.round(d.width)} × ${Math.round(d.height)} px`)}</span></button>`,
    `<span class="status-item" data-status-sel hidden>${icon('pointer')}<span></span></span>`,
    `<span class="status-item">${icon(commands[{ select: 'toolSelect', hand: 'toolHand', text: 'toolText', line: 'toolLine', arrow: 'toolArrow', frame: 'toolFrame', draw: 'toolDraw', eraser: 'toolEraser', sticky: 'toolSticky', 'shape:triangle': 'toolTriangle', 'shape:star': 'toolStar', 'shape:diamond': 'toolDiamond', 'shape:hexagon': 'toolHexagon', 'shape:heart': 'toolHeart', 'shape:speech': 'toolSpeech', 'shape:roundrect': 'toolRoundRect', 'shape:ellipse': 'toolEllipse' }[v.tool] ?? 'toolRect'].icon)}<span>${escapeHtml(v.tool.startsWith('shape:') ? t(`shape.${v.tool.slice(6)}`) : t(`tool.${v.tool}`))}</span></span>`,
    isDirty(doc) ? `<span class="status-item modified">${icon('edit')}<span>${escapeHtml(t('status.modified'))}</span></span>` : '',
  ].join('') : `<span class="status-item">${icon('home')}<span>${escapeHtml(t('status.start'))}</span></span>`;
  const right = doc ? `<span class="grow"></span>
    <button class="status-item ${state.settings.snap ? 'active' : ''}" data-command="snap" title="${escapeHtml(commandTip('snap'))}" aria-label="${escapeHtml(t('cmd.snap'))}">${icon('snap')}</button>
    <button class="status-item ${v.fitMode ? 'active' : ''}" data-command="zoomFit" title="${escapeHtml(commandTip('zoomFit'))}" aria-label="${escapeHtml(t('cmd.zoomFit'))}">${icon('fitPage')}</button>
    <span class="stepper status-zoom"><button class="stepper-button" data-command="zoomOut" title="${escapeHtml(commandTip('zoomOut'))}" aria-label="${escapeHtml(t('cmd.zoomOut'))}">${icon('minus')}</button><button class="stepper-value status-zoom-value" data-command="zoom100" data-status-zoom title="${escapeHtml(commandTip('zoom100'))}">${Math.round(v.zoom * 100)}%</button><button class="stepper-button" data-command="zoomIn" title="${escapeHtml(commandTip('zoomIn'))}" aria-label="${escapeHtml(t('cmd.zoomIn'))}">${icon('plus')}</button></span>` : '<span class="grow"></span>';
  bar.innerHTML = `${items}${notice}${right}<span class="status-grip-space"></span>`;
  renderSelectionStatus();
}

// ───────────────────────── start page

async function loadTemplates() {
  try {
    const [templates, presets] = await Promise.all([native.core('templates', { lang: lang() }), native.core('presets')]);
    state.templates = templates;
    state.presets = presets;
    for (const tpl of state.templates) if (tpl.design) fixDesign(tpl.design);
  } catch (error) {
    console.error(error);
    state.templates = [];
  }
  if (state.showStart) renderStartPage(); else renderLeftPanel();
}

let startRows = null;

function renderStartPage() {
  const host = root.querySelector('#start-page');
  if (!host) return;
  const scrollTop = host.querySelector('.start-scroll')?.scrollTop ?? 0;
  startCards?.destroy();
  host.innerHTML = startPageHtml(appApi);
  startCards = startBoard(host.querySelector('.start-board'), {
    saved: state.settings.startLayout,
    reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    onSave: (layout) => { state.settings.startLayout = layout; storeSettings(store, state.settings); },
  });
  startRows?.disconnect();
  const startFull = () => { fitFullRows(host); fillRows(host, START_FULL_ROWS); };
  startFull();
  startRows = globalThis.ResizeObserver ? new ResizeObserver(startFull) : null;
  for (const grid of host.querySelectorAll(`[data-full-rows], ${START_FULL_ROWS}`)) startRows?.observe(grid);
  host.querySelector('.start-scroll').scrollTop = scrollTop;
  const bg = host.querySelector('.start-bg');
  applyStartBgOpacity();
  startBackground?.destroy();
  if (state.settings.startShowBackground !== false) {
    startBackground = new AnimatedBackground(bg, { colors: backgroundColors, speed: () => backgroundPace(state.settings.animationSpeed), kind: state.settings.animation, vivid: true });
    if (state.settings.backgroundKind === 'animated') startBackground.start(); else startBackground.draw();
  }
  scheduleBackgroundRotation();
}

function stopStartPage() {
  startBackground?.destroy();
  startBackground = null;
  startCards?.destroy();
  startCards = null;
  const host = root.querySelector('#start-page');
  if (host?.innerHTML && !state.transitioning) host.innerHTML = '';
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
    const kind = state.settings.animationRandom ? START_ANIMATIONS[Math.floor(Math.random() * START_ANIMATIONS.length)] : START_ANIMATIONS[(START_ANIMATIONS.indexOf(state.settings.animation) + 1) % START_ANIMATIONS.length];
    updateSettings({ animation: kind }, { quiet: true });
  }, seconds * 1000);
}

async function showEditor() {
  if (!activeDoc()) return;
  const start = root.querySelector('#start-page');
  const main = root.querySelector('#main-view');
  state.showStart = false;
  state.transitioning = true;
  main.hidden = false;
  start.hidden = false;
  try {
    renderAll();
    activeDoc().view.setZoom(1, { fit: activeDoc().view.fitMode });
    await play(root.querySelector('#workspace'), start, main, transitionOptions());
  } finally {
    state.transitioning = false;
  }
  start.hidden = true;
  stopStartPage();
  renderAll();
  const v = activeDoc()?.view;
  if (v) { v.setZoom(v.zoom, { fit: v.fitMode }); v.scroller.focus({ preventScroll: true }); }
  updateMinimumWidth();
}

function transitionOptions(back = false) {
  const s = state.settings;
  return { kind: s.transition, duration: s.transitionMs, ease: s.transitionEase, depth: s.transitionDepth, back };
}

function previewTransition(box) {
  playPreview(box ?? root.querySelector('#start-page .transition-preview'), transitionOptions());
}

async function showStartPage() {
  if (state.showStart && startPageShown) return;
  view()?.finishTextEdit();
  stopTutorial();
  const start = root.querySelector('#start-page');
  const main = root.querySelector('#main-view');
  const hadDoc = !main.hidden;
  state.showStart = true;
  state.transitioning = true;
  start.hidden = false;
  try {
    renderStartPage();
    root.classList.add('on-start');
    renderMenubar();
    if (hadDoc && state.settings.transitionBack) await play(root.querySelector('#workspace'), main, start, transitionOptions(true));
  } finally {
    state.transitioning = false;
  }
  renderAll();
}

/** Help → Tutorial: the lessons to choose from. */
async function tutorialPicker() {
  let chosen = null;
  await openDialog({
    id: 'tutorial', title: t('cmd.tutorial'), icon: 'tutorial', width: 640,
    body: `<p class="muted">${escapeHtml(t('tut.intro'))}</p>${lessonListHtml(appApi)}`,
    buttons: [{ id: 'cancel', label: t('action.close'), icon: 'close' }],
    onMount: (box, close) => box.addEventListener('click', (e) => { const b = e.target.closest('[data-lesson]'); if (b) { chosen = b.dataset.lesson; close('ok'); } }),
  });
  if (chosen) await beginLesson(chosen);
}

async function beginLesson(id) {
  await ensureDesign();
  await startLesson(appApi, id);
}

async function onStartAction(target) {
  const value = target.dataset.value;
  switch (target.dataset.start) {
    case 'open': return openWithDialog();
    case 'new': return newWithDialog();
    case 'preset': return newDesign({ preset: value });
    case 'template': return newFromTemplate(value);
    case 'lesson': return beginLesson(value);
    case 'tutorial': return tutorialPicker();
    case 'camera': return cameraPicture();
    case 'paste-new': await newDesign(); return pasteFromClipboard();
    case 'picture-new': return pictureNew();
    case 'open-recent': return openRecent(value);
    case 'remove-recent': state.recent = state.recent.filter((item) => !samePath(item.path, value)); storeRecent(store, state.recent); return renderStartPage();
    case 'clear-recent': state.recent = []; storeRecent(store, []); notify('success', t('notice.recentCleared')); return renderStartPage();
    case 'arrange': return startCards?.arrange();
    case 'back': return showEditor();
    case 'start-settings': return openSettings(appApi, 'start');
    case 'settings': return run('settings');
    case 'language': return run('language');
    case 'about': return run('about');
    case 'exit': return run('exit');
    case 'shortcuts': return run('shortcuts');
    case 'guide': return run('userGuide');
    case 'animation': updateSettings({ animation: value, backgroundKind: 'animated' }, { quiet: true }); return notify('info', t('notice.animation', { name: t(`animation.${value}`) }));
    case 'shuffle': {
      const others = START_ANIMATIONS.filter((kind) => kind !== state.settings.animation);
      const kind = others[Math.floor(Math.random() * others.length)];
      updateSettings({ animation: kind, backgroundKind: 'animated' }, { quiet: true });
      return notify('info', t('notice.animation', { name: t(`animation.${kind}`) }));
    }
    case 'still': return updateSettings({ backgroundKind: state.settings.backgroundKind === 'animated' ? 'still' : 'animated' });
    case 'transition': updateSettings({ transition: value }, { quiet: true }); previewTransition(); return undefined;
    case 'transition-preview': return previewTransition();
    default: return undefined;
  }
}

// ───────────────────────── keys

const SHORTCUTS = Object.entries(commands).filter(([, c]) => c.key && c.key !== 'Alt+F4').map(([id, c]) => [id, c.key]);

function keyOf(event) {
  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.shiftKey) parts.push('Shift');
  if (event.altKey) parts.push('Alt');
  let key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (event.code?.startsWith('Digit') && (event.ctrlKey || event.altKey)) key = event.code.slice(5);
  if (event.code?.startsWith('Key') && (event.ctrlKey || event.altKey)) key = event.code.slice(3);
  if (event.code === 'Equal') key = '=';
  if (event.code === 'Minus') key = '-';
  if (event.code === 'BracketLeft') key = '[';
  if (event.code === 'BracketRight') key = ']';
  if (event.code === 'Comma') key = ',';
  if (event.code === 'Space') key = 'Space';
  if (key === '+' || key === 'Add') key = '=';
  if (key === 'Subtract') key = '-';
  if (key === 'Backspace') key = 'Delete';
  parts.push(key);
  return parts.join('+');
}

function stepTab(delta) {
  if (state.docs.length < 2) return;
  const index = Math.max(0, state.docs.indexOf(activeDoc()));
  activate(state.docs[(index + delta + state.docs.length) % state.docs.length]);
}

/** The background's pace from the speed setting: 0-100 %, where 100 % is three times the natural pace. */
export const backgroundPace = (percent) => (Math.max(0, Math.min(100, Number(percent) || 0)) / 100) * 3;

/** The start page's moving background shows as much as the opacity setting says; the cards are not affected. */
function applyStartBgOpacity() {
  const bg = root.querySelector('#start-page .start-bg');
  if (bg) bg.style.opacity = String((state.settings.startBgOpacity ?? 100) / 100);
}

function handleShortcut(event) {
  if (event.isComposing || dialogOpen() || state.presenter) return false;
  const key = keyOf(event);
  const v = onDoc() ? view() : null;
  if (key === 'Ctrl+Tab' || key === 'Ctrl+Shift+Tab') {
    stepTab(event.shiftKey ? -1 : 1);
    event.preventDefault();
    return true;
  }
  if (v && event.key === 'Escape') {
    if (tutorialRunning()) return false;
    if (v.cropping) v.finishCrop();
    else if (v.tool !== 'select') v.setTool('select');
    else v.select([]);
    event.preventDefault();
    return true;
  }
  // Arrow keys move the selection (Shift: ten times as far); with nothing selected they turn the page.
  if (v && /^(Shift\+)?Arrow(Left|Right|Up|Down)$/.test(key)) {
    const step = event.shiftKey ? state.settings.nudgeBig : state.settings.nudge;
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (v.selection.length) change('nudge', (p) => ops.nudge(p, v.selection, dir[0] * step, dir[1] * step), { merge: true });
    else if (dir[1]) v.setPage(v.current + dir[1], { scroll: true });
    event.preventDefault();
    return true;
  }
  const hit = SHORTCUTS.find(([, k]) => k === key);
  if (!hit) return false;
  const [id] = hit;
  // One-letter keys (tools) only work over the pages.
  if (/^[A-Z]$/.test(key) && !v) return false;
  event.preventDefault();
  if (commandEnabled(id)) run(id);
  return true;
}

// ───────────────────────── events

function wireEvents() {
  root.addEventListener('mousedown', (event) => {
    if (event.target.closest('#toolbar button, #formatbar button, #menubar button, .status-item')) event.preventDefault();
  });
  root.addEventListener('click', (event) => {
    const target = event.target;
    const speed = target.closest('#start-page [data-start-transition-speed]');
    if (speed) { updateSettings({ transitionMs: Number(speed.dataset.startTransitionSpeed) }, { quiet: true }); previewTransition(); return; }
    const start = target.closest('[data-start]');
    if (start && root.querySelector('#start-page').contains(start)) { onStartAction(start).catch(showError); return; }
    const tabClose = target.closest('[data-tab-close]');
    if (tabClose) { event.stopPropagation(); closeDocument(state.docs.find((doc) => doc.id === Number(tabClose.dataset.tabClose))).catch(showError); return; }
    const tab = target.closest('.tab-strip [data-tab]');
    if (tab) { activate(state.docs.find((doc) => doc.id === Number(tab.dataset.tab))); return; }
    const menu = target.closest('[data-menu]');
    if (menu && root.querySelector('#menubar').contains(menu)) { if (menuKey() === menu.dataset.menu) closeMenu(); else openMenubarMenu(menu.dataset.menu); return; }
    if (root.querySelector('#left-panel')?.contains(target) && sidePanelClick(appApi, event)) return;
    const right = root.querySelector('#right-panel');
    const formatbar = root.querySelector('#formatbar');
    if (right?.contains(target) || formatbar?.contains(target)) {
      const rightTab = target.closest('[data-right-tab]');
      if (rightTab) { updateSettings({ rightTab: rightTab.dataset.rightTab, rightOpen: true }, { quiet: true }); return; }
      const colorProp = target.closest('[data-color-prop]');
      if (colorProp) { openColorFor(colorProp); return; }
      const replace = target.closest('[data-replace-color]');
      if (replace) { replaceDesignColor(replace.dataset.replaceColor, replace); return; }
      const copyColor = target.closest('[data-color-copy]');
      if (copyColor) { copyColorCode(copyColor.dataset.colorCopy); return; }
      const toBrand = target.closest('[data-color-brand]');
      if (toBrand) { const c = toBrand.dataset.colorBrand; brandChange((b) => { if (!b.colors.includes(c)) b.colors.push(c); }); notify('success', t('props.addedToBrand', { c })); return; }
      const toggle = target.closest('[data-toggle]');
      if (toggle) { const el = propTarget(); if (el) setProp(toggle.dataset.toggle, !el[toggle.dataset.toggle]); return; }
      const filter = target.closest('[data-filter]');
      if (filter) { setProp('filter', filter.dataset.filter); return; }
      const anim = target.closest('[data-anim]');
      if (anim) { setProp('anim.kind', anim.dataset.anim); return; }
      const trans = target.closest('[data-transition]');
      if (trans) { setPageProp('transition', trans.dataset.transition); renderRightPanel(); return; }
      const brush = target.closest('[data-brush-pick]');
      if (brush) { updateSettings({ brush: brush.dataset.brushPick }, { quiet: true }); appApi.setTool('draw'); return; }
      const pen = target.closest('[data-pen-pick]');
      if (pen) { penColorPopover(pen); return; }
      const panelOpen = target.closest('[data-panel-open]');
      if (panelOpen) { updateSettings({ leftOpen: true, leftTab: panelOpen.dataset.panelOpen }, { quiet: true }); return; }
      const kindOpen = target.closest('[data-kind-menu]');
      if (kindOpen) { kindMenu(kindOpen); return; }
      const tabOpen = target.closest('[data-tab-open]');
      if (tabOpen) { updateSettings({ rightOpen: true, rightTab: tabOpen.dataset.tabOpen }, { quiet: true }); return; }
      const action = target.closest('[data-action]');
      if (action) {
        const a = action.dataset.action;
        if (a.startsWith('size:')) { const el = selected()[0]; if (el) setProp('size', Math.max(4, Math.round(el.size * (a === 'size:1' ? 1.1 : 1 / 1.1)))); return; }
        if (a.startsWith('tool:')) { appApi.setTool(a.slice(5)); return; }
        propAction(a, action).catch(showError);
        return;
      }
    }
    const stripDelete = target.closest('[data-strip-delete]');
    if (stripDelete) { deletePageAt(Number(stripDelete.dataset.stripDelete)); return; }
    if (target.closest('[data-pages-delete]')) { deletePages(pagePicks()); return; }
    const bottomTab = target.closest('[data-bottom-tab]');
    if (bottomTab) { updateSettings({ bottomTab: bottomTab.dataset.bottomTab }, { quiet: true }); renderStrip(); return; }
    const commentGo = target.closest('[data-comment-go]');
    if (commentGo) { goComment(commentGo.dataset.commentGo); return; }
    const commentDone = target.closest('[data-comment-done]');
    if (commentDone) { resolveComment(commentDone.dataset.commentDone); return; }
    const commentDelete = target.closest('[data-comment-delete]');
    if (commentDelete) { deleteComment(commentDelete.dataset.commentDelete); return; }
    const step = target.closest('[data-history]');
    if (step) { goHistory(Number(step.dataset.history)); return; }
    const strip = target.closest('[data-strip-page]');
    if (strip) { pickPage(Number(strip.dataset.stripPage), event); return; }
    if (target.closest('[data-strip-add]')) { pageCommand('append', design().pages.length - 1); return; }
    const stripNav = target.closest('[data-strip-nav]');
    if (stripNav) { const s = root.querySelector('#page-strip .strip-scroll'); s?.scrollBy({ left: Number(stripNav.dataset.stripNav) * Math.max(80, s.clientWidth * 0.8), behavior: 'smooth' }); return; }
    const command = target.closest('[data-command]');
    if (command) {
      const id = command.dataset.command;
      const anchor = command.classList.contains('split-arrow') ? command.closest('.split-button') ?? command : null;
      run(id, anchor ?? undefined);
      return;
    }
    const win = target.closest('[data-window]');
    if (win) { if (win.dataset.window === 'close') requestExit(); else native.windowCommand(win.dataset.window); }
  });
  root.addEventListener('change', (event) => {
    const el = event.target;
    if (el.matches('[data-start-toggle]')) { updateSettings({ showStartPage: el.checked }, { quiet: true }); return; }
    if (el.matches('[data-start-random]')) { updateSettings({ animationRandom: el.checked }, { quiet: true }); return; }
    if (el.matches('[data-start-ease]')) { updateSettings({ transitionEase: el.value }, { quiet: true }); previewTransition(); return; }
    if (el.matches('[data-start-depth]')) { updateSettings({ transitionDepth: el.value }, { quiet: true }); previewTransition(); return; }
    if (el.matches('[data-start-transition-ms]')) { updateSettings({ transitionMs: Number(el.value) }, { quiet: true }); previewTransition(); return; }
    if (el.matches('[data-start-transition-back]')) { updateSettings({ transitionBack: el.checked }, { quiet: true }); return; }
    if (el.matches('[data-start-interval]')) { updateSettings({ animationInterval: Number(el.value) }, { quiet: true }); scheduleBackgroundRotation(); return; }
    if (root.querySelector('#left-panel')?.contains(el) && sidePanelInput(appApi, event, false)) return;
    fieldChange(el, false);
  });
  root.addEventListener('input', (event) => {
    const el = event.target;
    if (el.matches('[data-start-speed]')) { state.settings.animationSpeed = Number(el.value); (el.closest('.range-stepper') ?? el).nextElementSibling.textContent = `${el.value}%`; storeSettings(store, state.settings); return; }
    if (el.matches('[data-start-opacity]')) { state.settings.startBgOpacity = Number(el.value); (el.closest('.range-stepper') ?? el).nextElementSibling.textContent = `${el.value}%`; applyStartBgOpacity(); storeSettings(store, state.settings); return; }
    if (el.matches('[data-start-transition-ms]')) { state.settings.transitionMs = Number(el.value); (el.closest('.range-stepper') ?? el).nextElementSibling.textContent = `${el.value} ms`; storeSettings(store, state.settings); return; }
    if (root.querySelector('#left-panel')?.contains(el)) { sidePanelInput(appApi, event, true); return; }
    if (el.type === 'range') fieldChange(el, true);
    if (el.matches('[data-find]')) state.find[el.dataset.find] = el.value;
  });
  root.addEventListener('keydown', (event) => {
    const el = event.target;
    const mineEl = el.closest?.('[data-section="mine"]');
    if (mineEl && (event.ctrlKey || event.metaKey || event.key === 'Delete') && !event.altKey && !el.closest('input, textarea')) {
      const id = el.closest('[data-mine]')?.dataset.mine;
      const k = event.key.toLowerCase();
      const act = event.key === 'Delete' ? (id && 'delete') : k === 'c' ? (id && 'copy') : k === 'x' ? (id && 'cut') : k === 'v' ? 'paste' : null;
      if (act) { event.preventDefault(); event.stopPropagation(); mineAction(act, id); return; }
    }
    const pageEl = el.closest?.('[data-strip-page]');
    if (pageEl && event.key === 'Delete' && onDoc()) { event.preventDefault(); event.stopPropagation(); deletePageAt(Number(pageEl.dataset.stripPage)); return; }
    if (el.matches?.('[data-fb-prop], [data-prop]') && event.key === 'Enter' && el.tagName !== 'TEXTAREA') { event.preventDefault(); fieldChange(el, false); view()?.scroller.focus({ preventScroll: true }); }
    if (el.matches?.('[data-find="query"]') && event.key === 'Enter') { event.preventDefault(); state.find.query = el.value; findAction(event.shiftKey ? 'prev' : 'next'); }
  });
  // The context bar has no scroll bar: the wheel turns it sideways when it is wider than the window.
  root.addEventListener('wheel', (event) => {
    const bar = event.target.closest?.('#formatbar');
    if (!bar || event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX) || bar.scrollWidth <= bar.clientWidth) return;
    event.preventDefault();
    bar.scrollLeft += event.deltaY;
  }, { passive: false });
  root.addEventListener('dragstart', (event) => { if (root.querySelector('#left-panel')?.contains(event.target)) sidePanelDragStart(appApi, event); else { const strip = event.target.closest?.('[data-strip-page]'); if (strip) event.dataTransfer.setData('application/x-mydesigner-page', strip.dataset.stripPage); } });
  root.addEventListener('dragover', (event) => {
    const types = [...(event.dataTransfer?.types ?? [])];
    if (types.includes('application/x-mydesigner-layer') || types.includes('application/x-mydesigner-page')) event.preventDefault();
  });
  root.addEventListener('drop', (event) => {
    if (root.querySelector('#left-panel')?.contains(event.target) && sidePanelDrop(appApi, event)) return;
    const strip = event.target.closest?.('[data-strip-page]');
    const from = event.dataTransfer.getData('application/x-mydesigner-page');
    if (strip && from !== '') { event.preventDefault(); movePage(Number(from), Number(strip.dataset.stripPage)); }
  });
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;
    if (event.key === 'Alt' || event.key === 'F10') return;
    if (event.target.closest?.('input, textarea, select, [contenteditable]') && !/^F\d+$/.test(event.key) && !((event.ctrlKey || event.metaKey) && ['S', 'O', 'N', 'E', 'P'].includes(event.key.toUpperCase()))) return;
    handleShortcut(event);
  });
  let altAlone = false;
  document.addEventListener('keydown', (event) => { altAlone = event.key === 'Alt' && !event.repeat; if (event.key !== 'Alt') altAlone = false; }, true);
  document.addEventListener('keyup', (event) => {
    if (event.key === 'Alt' && altAlone && !dialogOpen()) { event.preventDefault(); if (menuOpen()) closeMenu(); else openMenubarMenu('file'); }
    altAlone = false;
  });
  root.addEventListener('pointerover', (event) => {
    const menu = event.target.closest?.('[data-menu]');
    if (menu && menuOpen() && menuKey() && menuKey() !== menu.dataset.menu && Object.hasOwn(MENU_ICONS, menuKey())) openMenubarMenu(menu.dataset.menu);
  });
  // The page transition under the pointer plays in its tile.
  for (const [type, on] of [['pointerover', true], ['pointerout', false]]) {
    root.addEventListener(type, (event) => {
      const tile = event.target.closest?.('[data-transition]');
      if (tile && !tile.contains(event.relatedTarget)) runTransitionTile(tile.querySelector('.trans-demo'), on);
    });
  }
  root.addEventListener('auxclick', (event) => {
    const tab = event.target.closest('.tab-strip [data-tab]');
    if (tab && event.button === 1) closeDocument(state.docs.find((doc) => doc.id === Number(tab.dataset.tab))).catch(showError);
  });
  document.addEventListener('contextmenu', onContextMenu);
  document.addEventListener('paste', (event) => { onPaste(event).catch(showError); });
  document.addEventListener('copy', (event) => onCopy(event, false));
  document.addEventListener('cut', (event) => onCopy(event, true));
  root.addEventListener('dblclick', (event) => {
    if (event.target.closest('.tab-strip') && !event.target.closest('.tab-strip [data-tab]')) run('new');
  });
  root.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (event.target.closest('[data-window-drag]') && desktop) { if (event.detail >= 2) native.windowCommand('maximize'); else native.windowDrag(); return; }
    if (event.target.closest('[data-resize-grip]')) { event.preventDefault(); native.windowDrag('SouthEast'); return; }
    const split = event.target.closest('.splitter[data-split]');
    if (split) startSplit(event, split.dataset.split);
  });
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (state.settings.theme === 'system') updateSettings({ theme: 'system' }, { quiet: true }); });
  window.addEventListener('beforeunload', () => saveSession());
  setInterval(autoSave, 15000);
}

/** A field of the right panel or the context bar changed (live: a slider still moving). */
function fieldChange(el, live) {
  if (el.matches('[data-right-tab]')) return;
  if (el.matches('[data-prop], [data-fb-prop]')) {
    const prop = el.dataset.prop ?? el.dataset.fbProp;
    let value = el.type === 'checkbox' ? el.checked : el.value;
    if (el.type === 'number' || el.type === 'range' || ['size', 'strokeWidth', 'ecc', 'rot', 'radius', 'lineHeight', 'letterSpacing', 'curve'].includes(prop) || /\.(offset|blur|alpha|width|round|x|y|duration|delay|angle)$|^adjust\./.test(prop)) value = Number(String(value).replace(',', '.'));
    if (el.type === 'range') { const out = el.closest('.slider, .prop-control')?.querySelector('output'); if (out) out.textContent = `${value}${out.textContent.replace(/^[-\d.]+/, '')}`; }
    if (prop === 'cropZoom') { const v = view(); if (v?.cropping) { v.setCropZoom(v.cropping, value / 100); if (!live) commit('crop', { merge: true }); } return; }
    if (typeof value === 'number' && !Number.isFinite(value)) return;
    setProp(prop, value, { live });
    return;
  }
  if (el.matches('[data-fb-pen-size]')) { const out = el.closest('.slider')?.querySelector('output'); if (out) out.textContent = el.value; if (live) return; updateSettings({ penSize: Number(el.value) || 6 }, { quiet: true }); return; }
  if (el.matches('[data-page-prop]')) { setPageProp(el.dataset.pageProp, el.value); return; }
  if (el.matches('[data-design-prop]')) {
    const d = design();
    if (!d) return;
    const key = el.dataset.designProp;
    if (key === 'unit') d.unit = el.value; else d.meta = { ...(d.meta ?? {}), [key]: el.value };
    commit('designProps', { merge: true });
    return;
  }
  if (el.matches('[data-cell]')) {
    const [r, c] = el.dataset.cell.split(',').map(Number);
    const tbl = selected()[0];
    if (tbl?.type === 'table') { tbl.rows[r][c] = el.value; tbl.h = Math.max(tbl.h, tableHeight(tbl)); view().refresh(); commit('tableCell', { merge: true }); }
    return;
  }
  const chart = selected()[0];
  if (chart?.type === 'chart') {
    if (el.matches('[data-label]')) chart.labels[Number(el.dataset.label)] = el.value;
    else if (el.matches('[data-series-name]')) chart.series[Number(el.dataset.seriesName)].name = el.value;
    else if (el.matches('[data-value]')) { const [k, i] = el.dataset.value.split(',').map(Number); chart.series[k].values[i] = Number(el.value.replace(',', '.')) || 0; }
    else return;
    view().refresh();
    commit('chartData', { merge: true });
  }
  if (el.matches('[data-find]')) state.find[el.dataset.find] = el.value;
}

/** A colour button: the chooser opens under it; the pick goes to the property it names. */
function openColorFor(button) {
  const prop = button.dataset.colorProp;
  const el = propTarget();
  const bg = page()?.background ?? {};
  const value = prop === 'page.color' ? bg.gradient ?? bg.color : el ? getPath(el, prop) : '';
  openColorPopover(button, {
    value: isGradient(value) ? '' : value,
    design: appApi.designColors(),
    brand: state.brand.colors,
    gradients: Boolean(button.dataset.gradients),
    none: Boolean(button.dataset.none),
    onPick: (c, live) => {
      if (prop === 'page.color') { setBackground(isGradient(c) ? { gradient: c, color: c.stops[0][1] } : { color: c || '#ffffff', gradient: null }, { live }); if (!live) { renderFormatbar(); renderRightPanel(); } return; }
      setProp(prop, c, { live });
      if (!live) renderFormatbar();
    },
  });
}

let lastAutoSave = Date.now();
async function autoSave() {
  const minutes = state.settings.autosaveMinutes;
  if (!minutes || !desktop || Date.now() - lastAutoSave < minutes * 60000) return;
  lastAutoSave = Date.now();
  for (const doc of state.docs) if (doc.path && doc.format && !doc.web && isDirty(doc)) await saveDocument(doc).catch(() => {});
}

function startSplit(event, which) {
  event.preventDefault();
  if (which === 'bottom') { startBottomSplit(event); return; }
  const startX = event.clientX;
  const key = which === 'left' ? 'leftWidth' : 'rightWidth';
  const start = state.settings[key];
  document.body.classList.add('splitting');
  const move = (e) => {
    const dx = e.clientX - startX;
    const width = Math.min(PANEL_WIDTH.max, Math.max(which === 'left' ? PANEL_WIDTH.min : PANEL_WIDTH.rightMin, start + (which === 'left' ? dx : -dx)));
    state.settings[key] = width;
    root.style.setProperty(which === 'left' ? '--left-width' : '--right-width', `${width}px`);
  };
  const up = () => {
    document.body.classList.remove('splitting');
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    storeSettings(store, state.settings);
    view()?.resized();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
}

function startBottomSplit(event) {
  const startY = event.clientY;
  const start = state.settings.bottomHeight;
  document.body.classList.add('splitting-v');
  const move = (e) => {
    const height = Math.round(Math.min(360, Math.max(130, start - (e.clientY - startY))));
    state.settings.bottomHeight = height;
    root.style.setProperty('--bottom-height', `${height}px`);
  };
  const up = () => {
    document.body.classList.remove('splitting-v');
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    storeSettings(store, state.settings);
    view()?.resized();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
}

async function loadFonts() {
  try {
    const families = await native.systemFonts();
    if (families?.length) { state.fonts = [...new Set(families)].sort((a, b) => a.localeCompare(b)).slice(0, 800); renderLeftPanel(); }
  } catch { /* the built-in list */ }
}

async function loadUploads() {
  let all = [];
  try { all = await listUploads(); } catch { all = []; }
  state.uploads = all.filter((u) => u.lib !== 'mine');
  state.mine = all.filter((u) => u.lib === 'mine');
  if (state.settings.leftTab === 'uploads') renderLeftPanel();
}

async function boot() {
  applyTheme(resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme));
  renderShell();
  wireEvents();
  loadTemplates();
  loadUploads();
  if (desktop) {
    state.maximized = await native.isMaximized();
    native.onWindowResized(async () => {
      const maximized = await native.isMaximized();
      if (maximized !== state.maximized) { state.maximized = maximized; renderMenubar(); }
    });
    native.onCloseRequested(() => requestExit().then(() => false));
    const allowed = new Set(['updateSettings', 'notify']);
    tauriApi('event').then(({ listen }) => listen('app-call', (event) => {
      const { method, args } = event.payload ?? {};
      if (allowed.has(method)) appApi[method](...(args ?? []));
    }));
  } else {
    const guard = () => false;
    guard.hasUnsaved = () => state.docs.some((doc) => isDirty(doc));
    native.onCloseRequested(guard);
  }
  native.onFileDrop((files, at) => dropFiles(files, at).catch(showError), (on) => root.querySelector('.drop-overlay')?.classList.toggle('visible', on));
  const restored = await restoreSession().catch(() => 0);
  const startup = await native.startupFiles().catch(() => []);
  native.onOpenFiles(async (paths) => { for (const path of paths) await openFile({ path }).catch(showError); });
  const wantStart = !startup.length && (state.settings.showStartPage || !state.docs.length);
  state.showStart = true;
  renderAll();
  requestAnimationFrame(() => native.showWindow());
  for (const path of startup) await openFile({ path }).catch(showError);
  if (!wantStart && state.showStart && activeDoc()) await showEditor();
  globalThis.__mydesignerBooted = true;
  if (native.menuWindows) setTimeout(() => native.windowOrigin().then((o) => native.prepareMenuWindow(o.label)).catch(() => {}), 1200);
  if (restored) notify('info', t('notice.restored', { n: restored }));
  loadFonts();
  // At start: what the program is and the tutorial, until "show this at start" is turned off
  // (here or in Settings › Start page).
  if (state.settings.tutorialAtStart && !globalThis.__MYDESIGNER_NO_TUTORIAL__ && !new URLSearchParams(location.search).has('notutorial')) {
    setTimeout(offerTutorial, 900);
  }
}

async function offerTutorial() {
  const result = await tutorialOfferDialog({ show: state.settings.tutorialAtStart });
  if (result && typeof result.show === 'boolean' && result.show !== state.settings.tutorialAtStart) updateSettings({ tutorialAtStart: result.show }, { quiet: true });
  if (result?.answer === 'yes') beginLesson(LESSONS[0].id).catch(showError);
  return result;
}

// Tests drive the app through this (smoke runs in a real window).
globalThis.__mydesigner = { state, commands, run, openFile, newDesign, newFromTemplate, useTemplate, saveDocument, activeDoc, view, design, commit, undo, redo, showStartPage, showEditor, pictureNew, updateSettings, transitionRunning, addItem, addText, addPicture, setProp, setBackground, pageCommand, exportDesign, exportFlow, api: appApi, beginLesson, stopTutorial, offerTutorial, aiWrite, aiRewrite, translateDesign, bulkCreate, applyStylePreset, tidySelection, addCommentFlow, goComment, resolveComment, deleteComment, openCommentsOf, insertVideo, chooseAudio, removeAudio, mineAction, mineFromElements, pasteMine, copyMine, addMineFiles, pagePicks, setPagePicks, deletePages, elementLabel, graphicSvg, layoutText, bounds, findElement, missingIcons: () => [...MISSING_ICONS], missingText: () => [...MISSING_TEXT] };

boot().catch((error) => {
  console.error(error);
  native.showWindow();
  root.innerHTML = `<pre class="boot-error">${escapeHtml(String(error?.stack ?? error))}</pre>`;
});
