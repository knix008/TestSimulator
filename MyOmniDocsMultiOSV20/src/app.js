// MyOmniDocs: the main window. The menu bar (the title bar too), and under it the workspace: the start
// page or the editor — toolbar, format bar, document tabs, the ruler and the pages, the navigator
// on the left (outline, pages, find and replace), the inspector on the right (format, layout,
// document, review) and the status bar. Going from the start page to the editor (and back) turns
// the workspace in 3D (ui/transition.js). The documents themselves are the Rust core's model; the
// editor edits their HTML (editor/docview.js) and the core turns it back into the model to save.
import { DocView, settingsOf, fieldText } from './editor/docview.js';
import { History, saveSelection, restoreSelection } from './editor/history.js';
import * as fmt from './editor/format.js';
import { OUTLINE, outlineLevel } from './editor/numbers.js';
import * as tables from './editor/tables.js';
import * as review from './editor/review.js';
import * as finder from './editor/find.js';
import { createSpelling } from './spelling.js';
import { textHost } from './texthost.js';
import { renderNavigator, navigatorClick, navigatorInput } from './ui/navigator.js';
import { renderInspector, inspectorChange, inspectorClick, refreshInspectorValues } from './ui/inspector.js';
import { renderBottomPanel, bottomPanelClick } from './ui/bottompanel.js';
import { openSymbols } from './ui/symbolwindow.js';
import { renderEquation, mathml, EQUATION_SIZE } from './ui/equationwindow.js';
import { equationLook } from './ui/mathedit.js';
import { renderTabs as renderTabsDialog } from './ui/tabswindow.js';
import { renderSources as renderSourcesDialog, sourceLabel } from './ui/sourceswindow.js';
import { speak, blocksFrom } from './editor/readaloud.js';
import { tabsOf, setTabsOf } from './editor/tabs.js';
import { specOf, setSpec, specFromBlock, styleList, styleName } from './editor/styles.js';
import { useWindows, runInWindow } from './ui/winbridge.js';
import { objectData, writeData, readClipboard, pasteChoice } from './editor/clipboard.js';
import { autoFormat } from './editor/autoformat.js';
import { SHAPE_GROUPS, shapeColors, paintShapes, shapePreview } from './editor/shapes.js';
import { typingIn, leaveText, groupHolding, fitGroup, pressed } from './editor/drawnedit.js';
import { showTableGrid } from './ui/tablegrid.js';
import { WRAPS, WRAP_ICONS, TABLE_WRAPS, placementOf, setPlacement, tablePlacementOf, setTablePlacement } from './editor/placement.js';
import { caretRangeAt } from './editor/objectmove.js';
import { selectComment } from './editor/review.js';
import { drawRuler, rulerPointerDown } from './ui/ruler.js';
import { play, playPreview, transitionRunning } from './ui/transition.js';
import { Cancelled, openProgress } from './ui/progress.js';
import { setSelectValue } from './ui/selects.js';
import { showThemePicker, closeThemePicker } from './ui/themepicker.js';
import { showMenu, strips, closeMenu, menuOpen, menuKey } from './ui/menu.js';
import { confirmDialog, alertDialog, formDialog, dialogOpen } from './ui/dialog.js';
import { startPageHtml, fileIcon } from './ui/startpage.js';
import { startBoard } from './ui/startboard.js';
import { AnimatedBackground } from './ui/background.js';
import { escapeHtml, keyLabel } from './ui/dom.js';
import { tourPart } from './tutorial/tour.js';
import { foldMenu } from './ui/menufold.js';
import { lookRow, listed } from './ui/look.js';
import { openSettings, openAbout, openShortcuts, openTutorialAsk } from './ui/appdialogs.js';
import { openPrint as openPrintWindow, printToPdfFile } from './ui/printwindow.js';
import { icon } from './icons.js';
import { switchFlag } from './flags.js';
import { t, getLanguage, setLanguage } from './i18n.js';
import { applyFont, applyTheme, resolveTheme, randomThemeId, customFrom, themeNow, watchSystemLook, systemContrast } from './themes.js';
import { applyUiZoom, uiZoom, wheelZoom } from './uizoom.js';
import { loadSettings, storeSettings, PANEL_LEAST, PANEL_MOST, ANIMATIONS, PAPERS, loadRecent, storeRecent, withRecent } from './domain/settings.js';
import * as native from './platform/native.js';
import { tauriApi } from './platform/tauriapi.js';
import { sheetKind, insertPictures } from './sheet/sheetui.js';
import { slideKind } from './slide/slideui.js';
import { pdfKind, imagePage } from './pdf/pdfui.js';
import { diagramKind } from './diagram/diagramui.js';
import { markdownKind } from './markdown/mdui.js';
import { exampleLook, exampleText, markdownExamples, markdownSample, markdownTemplates } from './markdown/samples.js';
import { latexKind } from './latex/latexui.js';
import { keepPlace } from './office/structure.js';
import { latexExamples, latexTemplates } from './latex/samples.js';
import * as embedded from './diagram/embed.js';
import * as interchange from './suite/interchange.js';
import { buildExample, examplePicture, galleryDialog, startExamples } from './diagram/gallery.js';
import { createDocument as emptyDrawing } from './diagram/core/diagram.js';
import { typeOfName, SHEET_EXT, SLIDE_EXT, DIAGRAM_EXT, MARKDOWN_EXT, LATEX_EXT, eyedropperItem } from './office/common.js';
import { TARGETS as CONVERT_TARGETS } from './suite/convert.js';
import { SLIDE_CSS, slideHtml, fitText, prepareShapes } from './slide/render.js';
import { wordTools, AUTHORITIES } from './wordtools.js';
import { tocApi } from './wordgap.js';
const gap = { api: tocApi };
import { wordPlus } from './wordplus.js';
import { partOf, setPart } from './editor/pagelook.js';
import { printedPages } from './editor/printpages.js';
import { wordObjects } from './wordobjects.js';
import { wordFormat, applyStyleTo } from './wordformat.js';
import { wordViews } from './wordviews.js';
import { pagedHtml, coverOnPaper } from './editor/paged.js';
import * as extras from './extras/index.js';
import * as suite from './suite/index.js';
import { keyOf } from './suite/keys.js';
import { lock, unlock, OPENABLE, LOCKABLE, WEAK_LOCK } from './office/lock.js';

const appIconUrl = 'assets/icon-256.png';
// buildinfo.js (written by `cargo xtask` next to index.html) carries the version from src-tauri/Cargo.toml.
const VERSION = globalThis.__MYOMNIDOCS_BUILD__?.version ?? '2.0.0';
const root = document.querySelector('#app');
const desktop = native.desktop;
const nativeCaption = desktop && /Windows/i.test(globalThis.navigator?.userAgent ?? '');
root.classList.add('myomnidocs');
root.classList.toggle('native-caption', nativeCaption);
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const store = globalThis.localStorage;
document.execCommand('defaultParagraphSeparator', false, 'p');

const state = {
  // (Every document opens with its structure in the left panel; another tab lasts until the program ends.)
  settings: { ...loadSettings(store), leftTab: 'outline' },
  docs: [],
  activeId: null,
  showStart: true,
  recent: loadRecent(store),
  templates: [],
  maximized: false,
  minWidth: 0,
  notice: null,
  fonts: [],
  focusMode: false,
  busy: 0,
  object: null,
  editingPart: null,
  find: { query: '', replace: '', caseSensitive: false, wholeWord: false, regex: false, wildcards: false, matches: [], index: -1 },
  painter: null,
  stats: null,
};

let nextId = 1;
let startCards = null;
let startBackground = null;
let lastRange = null;
let typingTimer = 0;

const activeDoc = () => state.docs.find((doc) => doc.id === state.activeId) ?? null;
// Text documents have a DocView (`view`); spreadsheets, presentations and PDFs an editor of their kind.
const view = () => activeDoc()?.view ?? null;
const onDoc = () => !state.showStart && Boolean(view());
const officeDoc = () => { const doc = activeDoc(); return !state.showStart && doc?.editor ? doc : null; };
const onAny = () => !state.showStart && Boolean(activeDoc());
const wordDocs = () => state.docs.filter((doc) => doc.view);
const docEl = (doc) => doc.view?.el ?? doc.editor?.el;
const isDirty = (doc) => Boolean(doc) && (doc.editor ? Boolean(doc.editor.dirty) : doc.history.at !== doc.savedSerial);
const isDark = () => themeNow(state.settings).dark;
const lang = () => getLanguage();
const samePath = (a, b) => String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase();

// ───────────────────────── settings, notices

function updateSettings(patch, { quiet = false } = {}) {
  // (A document whose tracking is locked keeps it on.)
  if (patch.trackChanges === false && state.settings.trackChanges && onDoc() && objects.api.trackingLocked()) { notify('warning', t('review.locked')); patch = { ...patch, trackChanges: true }; }
  // (A tab of the right panel asked for by name comes before the assistant's.)
  if ('rightTab' in patch) extras.leaveAssist();
  const before = state.settings;
  state.settings = loadSettings({ getItem: () => JSON.stringify({ ...before, ...patch }) });
  storeSettings(store, state.settings);
  const s = state.settings;
  if (patch.language && patch.language !== before.language) { setLanguage(s.language); native.setBackendLanguage(s.language); loadTemplates(); }
  if ('theme' in patch || 'customTheme' in patch || 'followContrast' in patch) applyTheme(themeNow(s));
  if (s.followContrast && patch.theme && patch.theme !== before.theme && systemContrast()) notify('info', t('theme.systemContrast'));
  if (s.uiZoom !== before.uiZoom) changeUiZoom(s.uiZoom);
  if (s.openIn !== before.openIn) native.setOpenIn(s.openIn === 'window');
  if ('fontFamily' in patch || 'fontSize' in patch || 'fontWeight' in patch || 'fontStyle' in patch) applyFont(s);
  if ('zoom' in patch) for (const doc of wordDocs()) doc.view.setZoom(s.zoom / uiZoom());
  if ('view' in patch) for (const doc of wordDocs()) doc.view.setView(s.view);
  if (['view', 'sidePages', 'draftStyleArea', 'language'].some((key) => key in patch)) for (const doc of wordDocs()) views.api.applyTo(doc.view);
  if (['spellcheck', 'spellEngine', 'spellLanguages', 'spellCapitals', 'userWords', 'spellDictionary', 'grammarCheck', 'grammarConfused', 'grammarPunct', 'grammarStyle', 'grammarKorean'].some((key) => key in patch)) {
    for (const doc of wordDocs()) { doc.view.body.spellcheck = spelling.systemChecks(); doc.view.notes.spellcheck = spelling.systemChecks(); }
    spelling.changed();
    for (const el of root.querySelectorAll('.slide-view textarea, .slide-view input, .slide-notes textarea, [data-f="notes"]')) el.spellcheck = s.spellcheck;
  }
  if ('showMarks' in patch) root.classList.toggle('show-marks', s.showMarks);
  if ('pageGrid' in patch) root.classList.toggle('page-grid', s.pageGrid);
  if ('tocLeader' in patch) for (const doc of wordDocs()) updateTocs(doc.view);
  if ('language' in patch || 'theme' in patch || 'followContrast' in patch || 'fontSize' in patch || 'fontFamily' in patch) { renderShell(); return; }
  // The start page's cards shown or hidden: it is drawn again.
  const cardsChanged = ['startShowTransition', 'startShowBackground', 'startShowRecent', 'startRecentCount'].some((key) => key in patch && patch[key] !== before[key]);
  if (quiet && !cardsChanged && !('animation' in patch) && !('backgroundKind' in patch) && !('startLayout' in patch)) {
    if (Object.keys(patch).some((key) => key.startsWith('transition'))) syncTransitionCard();
    renderChrome();
    return;
  }
  renderAll();
}

/** A spreadsheet, presentation or PDF shown as large as before the interface size changed (one that fits its window goes on fitting it). */
function keepZoom(editor, from) {
  if (editor.zoom && !editor.fit) editor.setZoom((editor.zoom * from) / uiZoom());
}

/** The size of the interface: menus, bars and windows change, the documents stay as large as they are. */
async function changeUiZoom(percent) {
  closeMenu();
  const from = uiZoom();
  if (!(await applyUiZoom(percent))) { notify('info', t('uiZoom.reload')); return; }
  for (const doc of state.docs) if (doc.view) doc.view.setZoom(state.settings.zoom / uiZoom()); else keepZoom(doc.editor, from);
  state.minWidth = 0;
  renderShell();
}

/** The start page's screen change card shows the settings (they may have been changed in Settings). */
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

/** Long work: the status bar says so; errors become a message. */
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

/** Reading a file: the status bar says so, and after a moment a window with Cancel (ui/progress.js). */
async function reading(file, work, large = (file.file?.size ?? 0) > 1e6) {
  const name = native.baseName(file.path ?? file.file?.name);
  const progress = openProgress({ title: t('progress.opening'), detail: name, large: large && !desktop });
  try { return await busy(t('notice.opening', { name }), () => work(progress)); } finally { progress.close(); }
}

function openingCancelled() {
  notify('info', t('progress.cancelled'));
  return null;
}

// ───────────────────────── the editor's selection and changes

/** The editable root that has the caret (body, notes, a header being edited), focused, with the last selection back. */
function editorRoot() {
  const v = view();
  if (!v) return null;
  const sel = getSelection();
  // A protected (read-only) body still takes comments on its selected text.
  let rootEl = sel.rangeCount ? fmt.editableRoot(sel.anchorNode) ?? (v.body.contains(sel.anchorNode) ? v.body : null) : null;
  if (!rootEl || !v.el.contains(rootEl)) {
    if (lastRange && v.el.contains(lastRange.startContainer)) {
      rootEl = fmt.editableRoot(lastRange.startContainer) ?? v.body;
      fmt.focusAt(lastRange.startContainer, rootEl);
      sel.removeAllRanges();
      sel.addRange(lastRange);
    } else {
      rootEl = v.body;
      rootEl.focus({ preventScroll: true });
    }
  } else if (document.activeElement !== rootEl) {
    // (The text in a shape is an editing place of its own inside the body: the caret stays there.)
    const within = document.activeElement?.matches?.('.bt') && rootEl.contains(document.activeElement) && document.activeElement.contains(sel.anchorNode);
    if (!within) rootEl.focus({ preventScroll: true });
  }
  return rootEl;
}

/** Typing so far becomes one undo step now (before a command changes the text). */
function flushTyping() {
  if (!typingTimer) return;
  clearTimeout(typingTimer);
  typingTimer = 0;
  commit('typing', { merge: true });
}

/** One undo step for what just changed. */
function commit(label = 'edit', { merge = false } = {}) {
  const doc = activeDoc();
  if (!doc) return;
  const v = doc.view;
  v.syncPart();
  const changed = doc.history.push(v.snapshot(saveSelection(v.roots())), label, { merge });
  if (changed) {
    v.queueLayout();
    afterChange(doc);
  }
}

let refreshTimer = 0;
function afterChange(doc) {
  updateTitle();
  renderTabs();
  renderToolbarState();
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (doc !== activeDoc()) return;
    renderLeftPanel();
    renderRightPanel();
    renderBottom();
    renderStatus();
    if (state.find.query) runFind(false);
  }, 250);
  // The tables of contents, the lists of figures and the caption numbers follow every change.
  refreshTocsSoon(doc);
  word.api.changed(doc);
  extras.wordCommitted(doc);
}

function onInput(rootEl, type, event) {
  const doc = activeDoc();
  if (!doc) return;
  // AutoCorrect / AutoFormat after a typed character (a list marker runs its list command).
  if (type === 'insertText' && event?.data && rootEl && !event.isComposing && !state.settings.trackChanges) {
    const s = state.settings;
    const list = autoFormat(rootEl, event.data, { autoCorrect: s.autoCorrect, smartQuotes: s.smartQuotes, autoLists: s.autoLists, autoLinks: s.autoLinks, capitalize: s.capitalize });
    if (list) run(list);
  }
  // Each size or place given to an object with the mouse is an undo step of its own.
  if (type === 'resize' || type === 'move') { flushTyping(); commit(type); return; }
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => { typingTimer = 0; commit('typing', { merge: true }); }, 450);
  extras.typed(doc, type === 'insertText' && !event?.isComposing ? event?.data ?? '' : '');
  // The tab shows the dot at once.
  if (!doc.typingDirty) { doc.typingDirty = true; renderTabs(); updateTitle(); }
  if (type === 'check') flushTyping();
}

/** Runs a change to the text as one undo step: fn(root) returns false when nothing changed. */
function edit(label, fn) {
  if (!onDoc()) return false;
  // A protected document (Restrict editing) takes only what its protection allows.
  if (word.api.blocks(label)) return false;
  flushTyping();
  view().releaseParts();
  const rootEl = editorRoot();
  // A selection made with the mouse stays selected through the change (formatting moves nodes about).
  const kept = fmt.saveTextSelection(rootEl);
  // A master document's linked texts are changed in their own files: they are put back after it.
  const linked = rootEl === view().body ? word.api.masterHooks.guardEdit(label) : null;
  const result = fn(rootEl);
  if (linked?.()) notify('info', t('master.locked'));
  if (result === false) return false;
  view().prepare(rootEl);
  if (rootEl === view().body || rootEl === view().notes) view().renumberNotes();
  fmt.restoreTextSelection(rootEl, kept);
  commit(label);
  rememberRange();
  renderFormatState();
  return true;
}

function undo() {
  const doc = activeDoc();
  if (!doc) return;
  flushTyping();
  const step = doc.history.undo();
  if (step) applyStep(doc, step);
}

function redo() {
  const doc = activeDoc();
  if (!doc) return;
  flushTyping();
  const step = doc.history.redo();
  if (step) applyStep(doc, step);
}

function applyStep(doc, step) {
  doc.view.finishPartEdit();
  doc.view.restore(step);
  restoreSelection(doc.view.roots(), step.selection);
  doc.typingDirty = false;
  afterChange(doc);
  renderFormatState();
  renderRuler();
}

function rememberRange() {
  const sel = getSelection();
  const v = view();
  if (sel.rangeCount && v && v.el.contains(sel.anchorNode) && (fmt.editableRoot(sel.anchorNode) || v.body.contains(sel.anchorNode))) lastRange = sel.getRangeAt(0).cloneRange();
}

// ───────────────────────── documents

function makeDoc({ name, path = null, model, parts, format = null, web = false, handle = null, kind = 'odocx' }) {
  const host = root.querySelector('#doc-host');
  const v = new DocView(host, {
    settings: () => state.settings,
    name: () => doc.name,
    onInput,
    onLayout: () => { if (doc === activeDoc()) { renderStatus(); renderLeftPanel(); renderRuler(); refreshTocsSoon(doc); } },
    onObject: (el) => { state.object = el; if (doc === activeDoc()) { renderRightPanel(); renderToolbarState(); } },
    onHeaderEdit: (part) => { state.editingPart = part; if (doc === activeDoc()) { renderStatus(); renderRightPanel(); } if (!part) commit('header'); },
    onPaste: (event, rootEl) => onPaste(event, rootEl),
    onDrop: (event) => onEditorDrop(event),
    onBeforeInput: (event, rootEl) => onBeforeInput(event, rootEl),
    ranges: () => (doc === activeDoc() ? [lastRange] : []),
    onLink: (href) => followLink(href),
    text: (key) => t(`tip.${key}`),
    prepared: (rootEl) => { plus.api.prepare(rootEl, doc); objects.api.prepare(rootEl, doc); },
    onZoom: (factor) => setZoom(state.settings.zoom * factor),
    onScroll: () => { if (doc === activeDoc()) { renderRuler(); renderPageStatus(); } },
  });
  const doc = { id: nextId++, name, path, model, format, web, handle, kind, view: v, history: null, savedSerial: 0, typingDirty: false };
  plus.api.wireView(v);
  objects.api.wireView(v);
  views.api.wireView(v);
  v.el.hidden = true;
  v.setView(state.settings.view);
  views.api.applyTo(v);
  v.setZoom(state.settings.zoom / uiZoom());
  v.body.spellcheck = spelling.systemChecks();
  v.notes.spellcheck = spelling.systemChecks();
  v.load(model, parts);
  doc.history = new History(v.snapshot(null));
  return doc;
}

/** A document from the core's model: shown in a new tab (an untouched empty document is replaced). */
async function addDocument(model, options) {
  const parts = await native.core('toEditor', { doc: model });
  const doc = makeDoc({ ...options, model, parts });
  // Citations and the bibliography in the editor's words (the saved file has the entries only).
  if (await refreshCitations(doc.view, doc)) doc.history = new History(doc.view.snapshot(null));
  state.docs.push(doc);
  spelling.attach(doc);
  const blank = blankToReplace(doc, options);
  if (blank) removeDoc(blank);
  await activate(doc);
  await word.api.masterHooks.opened(doc);
  return doc;
}

async function activate(doc) {
  flushTyping();
  plus.api.modes.stop();
  if (reader && doc !== activeDoc()) stopReading();
  view()?.finishPartEdit();
  state.activeId = doc?.id ?? null;
  if (doc) doc.shownAt = performance.now();
  state.object = doc?.view?.object?.isConnected ? doc.view.object : null; // still framed in its document
  lastRange = null;
  for (const other of state.docs) docEl(other).hidden = other !== doc || state.showStart;
  syncBars();
  if (state.showStart && doc) await showEditor();
  else {
    layoutDoc(doc);
    renderAll();
  }
  if (doc && !state.showStart) requestAnimationFrame(() => focusDoc(doc));
  if (doc?.view) word.api.activated(doc);
}

function layoutDoc(doc) {
  if (!doc) return;
  if (doc.view) doc.view.layout(); else doc.editor.layout?.();
}

function focusDoc(doc) {
  if (!doc) return;
  if (doc.view) doc.view.body.focus({ preventScroll: true }); else doc.editor.focus?.();
}

/** An untouched empty document (the first tab) is replaced by a file opened after it. */
function blankToReplace(added, options) {
  if (!options.path || state.docs.length !== 2) return null;
  const first = state.docs[0];
  if (first === added || first.path || isDirty(first)) return null;
  if (first.view ? first.history.steps.length !== 1 : first.editor.canUndo?.()) return null;
  return first;
}

function removeDoc(doc) {
  spelling.detach(doc);
  extras.vba.closed(doc);
  suite.forget(doc);
  if (doc.view) { doc.view.destroy(); word.api.forget(doc); } else doc.editor.destroy();
  state.docs = state.docs.filter((d) => d !== doc);
}

function untitledName() {
  const used = new Set(state.docs.map((d) => d.name));
  for (let n = 1; ; n += 1) {
    const name = `${t('doc.untitled')} ${n}`;
    if (!used.has(name)) return name;
  }
}

/** A new document with the paper, font and author from the settings. */
async function newDocument(model = null, name = null) {
  const s = state.settings;
  const doc = model ?? await native.core('new');
  if (!model) {
    const [w, h] = PAPERS[s.paper] ?? PAPERS.a4;
    doc.page.width = w;
    doc.page.height = h;
    if (s.docFont) doc.look.font = s.docFont;
    if (s.docFontSize) doc.look.fontSize = s.docFontSize;
  }
  doc.meta.author ||= s.author;
  doc.meta.language ||= lang();
  return addDocument(doc, { name: name ?? untitledName(), format: 'odocx', kind: 'odocx' });
}

async function newFromTemplate(id) {
  const model = await native.core('template', { id, lang: lang() });
  const info = state.templates.find((tpl) => tpl.id === id);
  model.meta.author ||= state.settings.author;
  return newDocument(model, info && id !== 'blank' ? `${info.name}` : null);
}

async function pasteAsNew() {
  let { html, text, picture } = await readClipboard().catch(() => ({ html: '', text: '', picture: '' }));
  if (!html && !text && picture) html = `<p><img src="${picture}" alt=""></p>`;
  if (!html && !text) { notify('warning', t('notice.clipboardEmpty')); return null; }
  const model = html ? await native.core('fromHtml', { html }) : await native.core('import', { name: 'clipboard.txt', data: native.toBase64(new TextEncoder().encode(text)) });
  return newDocument(model);
}

const SAVABLE = { odocx: 'odocx', docx: 'docx', doc: 'doc', odt: 'odt', hwpx: 'hwpx', hwp: 'hwp', rtf: 'rtf', html: 'html', markdown: 'md', text: 'txt', epub: 'epub' };

/** Opens a file; what cannot be read can be repaired (a new document with what is left of it). */
async function openFile(file) {
  try {
    const doc = await readFile(file);
    if (doc?.web) suite.webfiles.remember(doc);
    return doc;
  } catch (error) {
    const mended = await suite.repair.offer(file, error);
    if (mended === undefined) throw error;
    return mended;
  }
}

/** Opens a file ({ path } or { file }): a document in a tab, or (already open) that tab. */
async function readFile(file) {
  const open = state.docs.find((d) => d.path && !d.web && file.path && !file.file && samePath(d.path, file.path));
  if (open) { await activate(open); return open; }
  if (native.isPicture(file.path) && onDoc()) return insertPictureFile(file);
  if (native.isPicture(file.path) && activeEditorOf('slide')) { activeEditorOf('slide').insertImage(await native.readPictureUrl(file)); return null; }
  if (native.isPicture(file.path) && activeEditorOf('diagram')) { await activeEditorOf('diagram').insertPicture(await native.readPictureUrl(file)); return null; }
  if (native.isPicture(file.path) && activeEditorOf('markdown')) { await activeEditorOf('markdown').insertPicture(await native.readPictureUrl(file), native.baseName(file.path)); return null; }
  if (native.isPicture(file.path) && activeEditorOf('latex')) { await kinds.latex.desk.dropped([file]); return null; }
  const type = typeOfName(file.path ?? file.file?.name);
  if (type !== 'word') return openOfficeFile(type, file);
  let result;
  try {
    result = await reading(file, (p) => p.run(() => native.openDocument(file)));
  } catch (error) {
    if (error instanceof Cancelled) return openingCancelled();
    // A file with a password: asked for, then read again with it.
    if (!String(error?.message ?? error).includes('PASSWORD_REQUIRED')) throw error;
    result = await word.api.openEncrypted(file, file.password ?? null);
    if (!result) return null;
  }
  const ext = native.extOf(result.path);
  const format = ext === 'docm' || ext === 'odm' ? ext : SAVABLE[result.kind] && !(result.kind === 'docx' && ext !== 'docx') ? SAVABLE[result.kind] : null;
  const doc = await addDocument(result.doc, { name: result.name ?? native.baseName(result.path), path: result.path, format, web: Boolean(result.web), handle: result.handle ?? null, kind: result.kind });
  // Saved again with the same password (File → Encrypt with password changes it).
  if (result.password) doc.password = result.password;
  else word.api.masterHooks.file(doc.path, file.file || file.handle ? { file: file.file, handle: file.handle } : null);
  if (extras.PACKAGE_EXTS.has(ext)) {
    const raw = await native.readBase64(file).catch(() => null);
    const data = raw && result.password ? await native.core('pkg.unlock', { data: raw, password: result.password }) : raw;
    await extras.afterOpen(doc, doc.name, data);
    await suite.opened(doc, doc.name, data);
  }
  remember(doc);
  if (!format) notify('info', t('notice.convertedOnSave', { name: doc.name }));
  else notify('success', t('notice.opened', { name: doc.name }));
  return doc;
}

// What the word processor opens: its own files and the text formats (the Open dialog's filters, and Help → About).
const WORD_OPEN = ['odocx', 'mdoc', 'docx', 'docm', 'dotx', 'dotm', 'doc', 'dot', 'odt', 'ott', 'fodt', 'odm', 'hwp', 'hwt', 'hml', 'hwpx', 'rtf', 'pages'];
const TEXT_OPEN = ['html', 'htm', 'xhtml', 'mht', 'mhtml', 'txt', 'text', 'log', 'json', 'epub'];

/** The file formats of each editor, for Help → About: what it opens and what it saves or exports to. */
function fileFormats() {
  const exts = (list) => list.flatMap((f) => f.extensions);
  const both = (...lists) => [...new Set(lists.flat())];
  return [
    { kind: 'word', icon: 'wordFile', open: both(WORD_OPEN, TEXT_OPEN), save: both(exts(FORMAT_FILTERS()), CONVERT_TARGETS.word) },
    { kind: 'sheet', icon: 'sheetFile', open: SHEET_EXT, save: both(exts(kinds.sheet?.formats ?? []), exts(MACRO_FORMATS.sheet), CONVERT_TARGETS.sheet) },
    { kind: 'slide', icon: 'slideFile', open: SLIDE_EXT, save: both(exts(kinds.slide?.formats ?? []), exts(MACRO_FORMATS.slide), CONVERT_TARGETS.slide) },
    { kind: 'pdf', icon: 'pdfFile', open: ['pdf'], save: both(exts(kinds.pdf?.formats ?? []), CONVERT_TARGETS.pdf, ['png', 'jpg', 'webp']) },
    { kind: 'diagram', icon: 'diagramFile', open: DIAGRAM_EXT, save: both(exts(kinds.diagram?.formats ?? []), CONVERT_TARGETS.diagram) },
    { kind: 'markdown', icon: 'mdFile', open: MARKDOWN_EXT, save: both(exts(kinds.markdown?.formats ?? []), CONVERT_TARGETS.markdown) },
    { kind: 'latex', icon: 'texFile', open: LATEX_EXT, save: both(exts(kinds.latex?.formats ?? []), CONVERT_TARGETS.latex, ['ps', 'eps', 'png']) },
  ];
}

async function openWithDialog() {
  const filters = [
    { name: t('filter.documents'), extensions: native.OPEN_EXTENSIONS },
    { name: t('filter.word'), extensions: WORD_OPEN },
    { name: t('filter.sheet'), extensions: SHEET_EXT },
    { name: t('filter.slide'), extensions: SLIDE_EXT },
    { name: 'PDF', extensions: ['pdf'] },
    { name: t('filter.diagram'), extensions: DIAGRAM_EXT },
    { name: t('filter.markdown'), extensions: MARKDOWN_EXT },
    { name: t('filter.latex'), extensions: LATEX_EXT },
    { name: t('filter.text'), extensions: TEXT_OPEN },
    { name: t('filter.all'), extensions: ['*'] },
  ];
  // The browser's own window gives a file that Save writes back (null: it has none).
  const files = await suite.webfiles.choose(filters, true) ?? await native.chooseFiles(filters);
  for (const file of files) await openFile(file).catch(showError);
}

async function openRecent(path) {
  if (suite.webfiles.isWebPath(path)) return suite.webfiles.openRecent(path);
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

function remember(doc) {
  if (!doc.path || doc.web) return;
  keepRecent({ path: doc.path, at: Date.now() });
}

function keepRecent(item) {
  state.recent = withRecent(state.recent, item);
  storeRecent(store, state.recent);
}

/** The model of a document as it is now (the core reads the editor's HTML). */
async function modelOf(doc) {
  flushTyping();
  if (doc === activeDoc()) updateTocs(doc.view);
  const model = await native.core('fromEditor', { doc: doc.model, parts: doc.view.editorParts() });
  model.meta.modified = new Date().toISOString().slice(0, 19);
  model.meta.created ||= model.meta.modified;
  return model;
}

const FORMAT_FILTERS = () => [
  { id: 'odocx', name: t('format.odocx'), extensions: ['odocx'] },
  { id: 'docx', name: t('format.docx'), extensions: ['docx'] },
  { id: 'doc', name: t('format.doc'), extensions: ['doc'] },
  { id: 'odt', name: t('format.odt'), extensions: ['odt'] },
  { id: 'fodt', name: t('format.fodt'), extensions: ['fodt'] },
  { id: 'odm', name: t('format.odm'), extensions: ['odm'] },
  { id: 'hwpx', name: t('format.hwpx'), extensions: ['hwpx'] },
  { id: 'hwp', name: t('format.hwp'), extensions: ['hwp'] },
  { id: 'hwt', name: t('format.hwt'), extensions: ['hwt'] },
  { id: 'hml', name: t('format.hml'), extensions: ['hml'] },
  { id: 'rtf', name: t('format.rtf'), extensions: ['rtf'] },
  { id: 'html', name: t('format.html'), extensions: ['html'] },
  { id: 'mht', name: t('format.mht'), extensions: ['mht'] },
  { id: 'md', name: t('format.md'), extensions: ['md'] },
  { id: 'txt', name: t('format.txt'), extensions: ['txt'] },
  { id: 'epub', name: t('format.epub'), extensions: ['epub'] },
  { id: 'dotx', name: t('format.dotx'), extensions: ['dotx'] },
  { id: 'docm', name: t('format.docm'), extensions: ['docm'] },
];

const stemOf = (name) => String(name).replace(/\.[^.]+$/, '');

/** Saves a document; its macros may have a say before and hear of it after. */
async function saveDocument(doc, options = {}) {
  if (!doc || (!options.copy && !(await extras.vba.maySave(doc, Boolean(options.as))))) return false;
  const saved = await writeDocument(doc, options);
  if (saved && !options.copy) extras.vba.saved(doc);
  return saved;
}

// The package with its macros gets its password last.
const lockWord = (data, password, format) => (password && ['docx', 'docm', 'dotx', 'odocx', 'odt', 'odm', 'doc'].includes(format) ? native.core('pkg.lock', { data, password }) : data);

// `path`: the file is named already (a macro that saves; the user allowed it); `suggested`: a name for the dialog.
async function writeDocument(doc, { as = false, format: wanted = null, copy = false, path: named = null, suggested: proposed = null } = {}) {
  if (!as && !wanted && !copy && extras.savesToCloud(doc)) return extras.saveToCloud(doc);
  if (doc.editor) return saveOffice(doc, { as, format: wanted, copy, named, proposed });
  const model = await modelOf(doc);
  // File → Encrypt with password: the core encrypts .docx and .odocx with it (never kept in the model).
  if (doc.password) model.password = doc.password;
  let format = wanted ?? (as ? state.settings.saveFormat : doc.format);
  let target = null;
  if (!as && !wanted && doc.path && doc.format && !doc.web) target = { path: doc.path };
  else if (!as && !wanted && doc.web && doc.handle && doc.format) target = { handle: doc.handle, name: doc.name };
  if (!target) {
    format ||= state.settings.saveFormat || 'odocx';
    const filters = FORMAT_FILTERS();
    const first = filters.find((f) => f.id === format || f.extensions.includes(native.extOf(proposed ?? ''))) ?? filters[0];
    const suggested = proposed ?? `${stemOf(doc.name)}.${first.extensions[0]}`;
    if (named) {
      format = filters.find((f) => f.extensions.includes(native.extOf(named)))?.id ?? format;
      target = { path: named };
    } else if (desktop) {
      const dir = doc.path ? native.dirOf(doc.path) : '';
      const path = await native.chooseSavePath(dir ? `${dir}${dir.includes('\\') ? '\\' : '/'}${suggested}` : suggested, [first, ...filters.filter((f) => f !== first)]);
      if (!path) return false;
      format = filters.find((f) => f.extensions.includes(native.extOf(path)))?.id ?? format;
      target = { path };
    } else target = { name: suggested };
  }
  // A master document's links are written from the folder the file goes to.
  if (!(await word.api.masterHooks.beforeSave(doc, model, target.path ?? null, format, copy))) return false;
  // A macro-enabled document, or one with macros of its own: the core writes the package, the macros go in.
  const embed = extras.PACKAGE_EXTS.has(format) && (format === 'docm' || doc.final !== undefined || extras.needsEmbedding(doc));
  const saved = await busy(t('notice.saving', { name: doc.name }), async () => (embed
    ? native.writeBase64(target, await lockWord(await suite.protect.stamp(doc, await extras.embedExtras(doc, await native.core('export', { doc: { ...model, password: '' }, format: extras.coreFormat(format) }), format), format), doc.password, format), format)
    : native.saveDocument(model, format, target)));
  if (!saved) return false;
  if (copy) { notify('success', t('notice.exported', { name: saved.name })); return true; }
  delete model.password;
  doc.model = model;
  doc.view.doc = model;
  doc.path = saved.path;
  doc.name = saved.name;
  doc.handle = saved.handle ?? doc.handle;
  doc.format = format === 'dotx' ? 'docx' : format;
  doc.savedSerial = doc.history.at;
  doc.typingDirty = false;
  remember(doc);
  word.api.masterHooks.file(doc.path, doc.password ? null : { model });
  // File → Versions: each save is kept.
  word.api.keepVersion(doc, model, t('versions.saved'));
  notify('success', ['md', 'txt', 'html'].includes(format) ? t('notice.savedLossy', { name: doc.name }) : t('notice.saved', { name: doc.name }));
  renderAll();
  return true;
}

async function saveAll() {
  for (const doc of state.docs) if (isDirty(doc) || doc.typingDirty) if (!(await saveDocument(doc))) return false;
  return true;
}

// ───────────────────────── spreadsheets, presentations and PDFs

// Each kind (sheet/sheetui.js, slide/slideui.js, pdf/pdfui.js) brings its commands, menus, bars,
// panels and status; its editor draws the document. Made in boot(), when the app's API exists.
const kinds = {};
const panelStates = {};
const NEW_NAMES = { word: 'doc.untitled', sheet: 'sheet.untitled', slide: 'slide.untitledDeck', pdf: 'pdf.untitled', diagram: 'diagram.untitled', markdown: 'markdown.untitled', latex: 'latex.untitled' };
const TYPE_EXT = { word: 'odocx', sheet: 'xlsx', slide: 'pptx', pdf: 'pdf', diagram: 'mdg', markdown: 'md', latex: 'tex' };

const activeEditorOf = (type) => { const doc = officeDoc(); return doc && doc.type === type ? doc.editor : null; };
const activeKind = () => kinds[officeDoc()?.type] ?? null;

function panelState(type, defaults) {
  panelStates[type] ??= { ...defaults };
  return panelStates[type];
}

function untitledOf(type) {
  const used = new Set(state.docs.map((d) => d.name));
  for (let n = 1; ; n += 1) {
    const name = `${t(NEW_NAMES[type])} ${n}`;
    if (!used.has(name)) return name;
  }
}

let officeTimer = 0;
/** After a change or a move in an office editor: tabs and title now, panels and status a moment later. */
function officeRefresh(editor, what = '') {
  const doc = activeDoc();
  if (!doc || doc.editor !== editor) { renderTabs(); return; }
  renderToolbarState();
  renderFormatState();
  if (what === 'slides' || what === 'slide' || what === 'page') renderLeftPanel();
  clearTimeout(officeTimer);
  officeTimer = setTimeout(() => {
    if (activeDoc() !== doc) return;
    if (doc.type === 'sheet' && what === 'selection') { kinds.sheet.afterSelection?.(editor); kinds.sheet.updateStats?.(editor).then(() => renderStatus()); }
    if (!['caret', 'mode'].includes(what)) { renderLeftPanel(); renderRightPanel(); renderBottom(); }
    renderStatus();
  }, what === 'caret' ? 200 : 80);
}

function officeCtx(kind) {
  return {
    ...kind.hooks,
    core: native.core,
    lang,
    notify,
    showError,
    run,
    author: authorName,
    spellcheck: () => state.settings.spellcheck,
    systemSpelling: () => spelling.systemChecks(),
    fromBase64: native.fromBase64,
    writeText: (text, html) => native.clipboardWrite(text, html ?? '').catch(() => navigator.clipboard?.writeText(text)),
    writeItems: (data) => writeData(data),
    insertPictures: (e, list, at) => insertPictures(e, list, at),
    openLink: (href) => followLink(href),
    runMacro: (name) => extras.runMacroByName(name),
    invalidInput: (message) => alertDialog({ title: t('sheet.invalidTitle'), message: message || t('sheet.invalidMessage'), error: true }),
    insertPictureFile: (file) => kinds.sheet.hooks.insertPicture?.(file),
    changed: (editor) => { suite.touched(state.docs.find((d) => d.editor === editor)); updateTitle(); renderTabs(); officeRefresh(editor, 'change'); },
    docName: () => activeDoc()?.name ?? '',
    refresh: (editor, what) => officeRefresh(editor, what),
  };
}

/** A document of an office kind in a new tab (`data` is what its core made: Book, Pres or Doc). */
async function addOfficeDocument(type, data, { name, path = null, format = null, web = false, handle = null, quiet = false }) {
  const kind = kinds[type];
  await kind.ensure?.();
  const host = root.querySelector('#doc-host');
  const editor = kind.create(host, officeCtx(kind), data);
  if (uiZoom() !== 1) keepZoom(editor, 1);
  editor.el.hidden = true;
  const doc = { id: nextId++, type, name, path, format, web, handle, kind: type, editor, savedSerial: 0, typingDirty: false };
  state.docs.push(doc);
  extras.editorCreated(doc);
  spelling.attach(doc);
  if (quiet) return doc;
  const blank = blankToReplace(doc, { path });
  if (blank) removeDoc(blank);
  await activate(doc);
  return doc;
}

const OFFICE_FORMATS = { sheet: ['xlsx', 'xlsm', 'xlsb', 'xls', 'ods', 'fods', 'csv', 'tsv', 'xml', 'dif', 'slk', 'dbf', 'prn'], slide: SLIDE_EXT, pdf: ['pdf'], diagram: ['mdg', 'vsdx', 'mdgt'], markdown: MARKDOWN_EXT, latex: LATEX_EXT };
/** Save as… offers the macro-enabled formats too (the core writes the package, the macros go in). */
const MACRO_FORMATS = { sheet: [{ id: 'xlsm', key: 'format.xlsm', name: 'xlsm', extensions: ['xlsm'] }], slide: ['pptm', 'ppsm', 'potm'].map((id) => ({ id, key: `format.${id}`, name: id, extensions: [id] })), pdf: [], diagram: [], markdown: [], latex: [] };

async function openOfficeFile(type, file, quiet = false) {
  const name = native.baseName(file.path ?? file.file?.name);
  let raw;
  try { raw = await reading(file, (p) => p.run(() => native.readBase64(file))); } catch (error) {
    if (error instanceof Cancelled) return openingCancelled();
    throw error;
  }
  const ext = native.extOf(name);
  // A locked file of the last session waits for the user to open it.
  const opened = OPENABLE.includes(ext) ? await unlock(name, raw, quiet) : { data: raw };
  if (!opened) return null;
  const { data } = opened;
  const format = OFFICE_FORMATS[type].includes(ext) ? ext : null;
  let model;
  if (type === 'diagram') model = await kinds.diagram.open(name, data);
  else if (type === 'markdown') model = kinds.markdown.open(name, data, file.path && !file.file && !file.handle ? file.path : name);
  else if (type === 'latex') model = await kinds.latex.open(name, data, file.path && !file.file && !file.handle ? file.path : name);
  else if (type !== 'pdf') {
    const [method, close] = type === 'sheet' ? ['sheet.open', 'sheet.close'] : ['slide.import', null];
    try {
      // (A workbook that comes after all is let go again.)
      model = await reading(file, (p) => p.run(() => native.core(method, { name, data }), (late) => close && native.core(close, { id: late.id })), data.length > 1.4e6);
    } catch (error) {
      if (error instanceof Cancelled) return openingCancelled();
      throw error;
    }
  } else model = await openPdfData(name, data);
  if (!model) return null;
  const doc = await addOfficeDocument(type, model, { name, path: file.path ?? name, format, web: Boolean(file.file || file.handle), handle: file.handle ?? null, quiet });
  if (doc && opened.password) doc.password = opened.password;
  await extras.afterOpen(doc, name, data);
  await suite.opened(doc, name, data);
  if (quiet) return doc;
  remember(doc);
  notify(format ? 'success' : 'info', format ? t('notice.opened', { name }) : t('notice.convertedOnSave', { name }));
  return doc;
}

/** A PDF from base64; asks for the password of a locked file (null when cancelled). */
async function openPdfData(name, data) {
  let password;
  let certificate;
  for (let tries = 0; tries < 4; tries += 1) {
    try {
      return await native.core('pdf.open', { name, data, password, certificate });
    } catch (error) {
      if (/certificate/i.test(String(error?.message ?? error))) {
        // Locked for holders of a certificate: theirs, as a .p12 file with its password.
        const yes = await confirmDialog({ title: t('pdf.passwordTitle'), message: t(tries ? 'pdf.certOpen.wrong' : 'pdf.certOpen.ask'), icon: 'lock', yes: t('pdf.certOpen.choose') });
        const [file] = yes === 'yes' ? await chooseOfficeFiles(['p12', 'pfx'], false) : [];
        const v = file && await formDialog({ title: file.name, icon: 'lock', fields: [{ id: 'password', label: t('pdf.password'), icon: 'lock', type: 'password', value: '', autofocus: true }] });
        if (!v) return null;
        certificate = { p12: file.data, password: v.password };
        continue;
      }
      if (!/password/i.test(String(error?.message ?? error))) throw error;
      const v = await formDialog({ title: t('pdf.passwordTitle'), icon: 'lock', fields: [{ id: 'password', label: tries ? t('pdf.passwordWrong') : t('pdf.password'), icon: 'lock', type: 'password', value: '', autofocus: true }] });
      if (!v) return null;
      password = v.password;
    }
  }
  return null;
}

/** A base64 file made by a command (extract, split, merge): opened in a new tab, not saved yet. */
async function openOfficeBytes(name, data) {
  const doc = await openBytesOf(typeOfName(name), name, data);
  await suite.opened(doc, name, data);
  return doc;
}
async function openBytesOf(type, name, data) {
  if (type === 'pdf') { const model = await openPdfData(name, data); return model ? addOfficeDocument('pdf', model, { name }) : null; }
  if (type === 'diagram') return addOfficeDocument('diagram', await kinds.diagram.open(name, data), { name });
  if (type === 'markdown') return addOfficeDocument('markdown', kinds.markdown.open(name, data), { name });
  if (type === 'latex') return addOfficeDocument('latex', await kinds.latex.open(name, data), { name });
  if (type === 'sheet') return addOfficeDocument('sheet', await native.core('sheet.open', { name, data }), { name });
  if (type === 'slide') return addOfficeDocument('slide', await native.core('slide.import', { name, data }), { name });
  return addDocument(await native.core('import', { name, data }), { name, format: null });
}

async function newOffice(type, { template = null, values = null } = {}) {
  if (type === 'word') return newDocument();
  if (type === 'sheet') {
    const book = template ? await native.core('sheet.template', { id: template, lang: lang() }) : await native.core('sheet.new', { lang: lang() });
    const info = template ? (state.sheetTemplates ?? []).find((x) => x.id === template) : null;
    return addOfficeDocument('sheet', book, { name: info?.name ?? untitledOf('sheet'), format: 'xlsx' });
  }
  if (type === 'slide') {
    const pres = template ? await native.core('slide.template', { id: template, lang: lang() }) : await native.core('slide.new', { lang: lang() });
    pres.meta = { ...(pres.meta ?? {}), author: pres.meta?.author || authorName() };
    const info = template ? (await kinds.slide.templates()).find((x) => x.id === template) : null;
    return addOfficeDocument('slide', pres, { name: info?.name ?? untitledOf('slide'), format: 'pptx' });
  }
  if (type === 'diagram') {
    // `template`: an example of the gallery.
    const drawing = template ? await buildExample(template) : emptyDrawing({ title: '', author: authorName(), language: lang() });
    return addOfficeDocument('diagram', drawing, { name: template ? drawing.title : untitledOf('diagram'), format: 'mdg' });
  }
  if (type === 'markdown') {
    const info = template ? markdownSample(template) : null;
    return addOfficeDocument('markdown', { text: info ? await exampleText(template) : '', sample: Boolean(info) }, { name: info?.name ?? untitledOf('markdown'), format: 'md' });
  }
  if (type === 'latex') {
    // `template`: an example, with the user's name as its author; the first typesetting starts at once.
    const { desk } = kinds.latex;
    const model = await desk.newModel(template ?? '', template ? { author: state.settings.author } : {});
    return desk.openModel(model, template ? desk.sampleName(template) || untitledOf('latex') : untitledOf('latex'));
  }
  // PDF: empty pages, or one made from pictures.
  const made = await suite.newPdf(values);
  if (!made) return null;
  if (made !== 'pictures') return openOfficeBytes(`${untitledOf('pdf')}.pdf`, made);
  const files = await native.chooseFiles([{ name: t('filter.pictures'), extensions: ['png', 'jpg', 'jpeg'] }]);
  if (!files.length) return null;
  const pages = [];
  for (const file of files) pages.push(await imagePage(await fileObject(file)));
  const data = await native.core('pdf.fromImages', { pages });
  const doc = await openOfficeBytes(`${untitledOf('pdf')}.pdf`, data);
  if (doc?.editor) doc.editor.dirty = true;
  return doc;
}

/** A chosen file as a File object (the desktop gives a path). */
async function fileObject(file) {
  if (file.file) return file.file;
  const data = await native.readBase64(file);
  const name = native.baseName(file.path);
  return new File([native.fromBase64(data)], name, { type: native.pictureMime(name) });
}

async function choosePicture() {
  const [file] = await native.chooseFiles([{ name: t('filter.pictures'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'] }], { multiple: false });
  return file ? fileObject(file) : null;
}

async function chooseOfficeFiles(extensions, multiple = true) {
  const files = await native.chooseFiles([{ name: extensions.join(', ').toUpperCase(), extensions }], { multiple });
  const out = [];
  for (const file of files) out.push({ name: native.baseName(file.path), data: await native.readBase64(file) });
  return out;
}

async function saveOffice(doc, { as = false, format: wanted = null, copy = false, named = null, proposed = null } = {}) {
  // A diagram of another document: Save puts it back there.
  if (doc.editor.link && !as && !wanted && !named) return embedded.write(doc);
  const kind = kinds[doc.type];
  let format = wanted ?? (as ? null : doc.format);
  let target = null;
  if (!as && !wanted && doc.format) {
    if (doc.path && !doc.web) target = { path: doc.path };
    else if (doc.web && doc.handle) target = { handle: doc.handle, name: doc.name };
  }
  if (!target) {
    format ||= kind.defaultFormat;
    const filters = [...kind.formats, ...MACRO_FORMATS[doc.type]].map((f) => ({ id: f.id, name: t(f.key, null, f.name), extensions: f.extensions }));
    const first = filters.find((f) => f.id === format || f.extensions.includes(native.extOf(proposed ?? ''))) ?? filters[0];
    const suggested = proposed ?? `${stemOf(doc.name)}.${first.extensions[0]}`;
    if (named) {
      format = filters.find((f) => f.extensions.includes(native.extOf(named)))?.id ?? format;
      target = { path: named };
    } else if (desktop) {
      const dir = doc.path && !doc.web ? native.dirOf(doc.path) : '';
      const path = await native.chooseSavePath(dir ? `${dir}${dir.includes('\\') ? '\\' : '/'}${suggested}` : suggested, [first, ...filters.filter((f) => f !== first)]);
      if (!path) return false;
      format = filters.find((f) => f.extensions.includes(native.extOf(path)))?.id ?? format;
      target = { path };
    } else target = { name: suggested };
  }
  // (A Markdown document asks how its pictures are kept, and writes them beside itself when they are files.)
  const given = await kind.saving?.(doc.editor, target, { format, as, copy: copy || Boolean(wanted), named: Boolean(named) });
  if (given === false) return false;
  const saved = given?.zip
    ? (native.download(given.zip, native.fromBase64(given.data)), { path: doc.path, name: target.name })
    : given?.kept ? given.kept // (a file of a project in the browser: kept in the page)
    : await busy(t('notice.saving', { name: doc.name }), async () => native.writeBase64(target, await lock(await suite.protect.stamp(doc, await extras.embedExtras(doc, given?.data ?? await doc.editor.bytes(extras.coreFormat(format)), format), format), doc.password, format), format));
  if (!saved) return false;
  if (copy || !OFFICE_FORMATS[doc.type].includes(format)) { notify('success', t('notice.exported', { name: saved.name })); return true; }
  if (doc.editor.link) doc.editor.link = null; // a file of its own from here on
  doc.path = saved.path;
  doc.name = saved.name;
  doc.handle = saved.handle ?? doc.handle;
  doc.format = format;
  doc.web = !desktop;
  doc.editor.savedAt?.(saved.path);
  doc.editor.dirty = false;
  remember(doc);
  suite.keepVersion(doc);
  notify('success', ['csv', 'tsv', 'dif', 'slk', 'dbf', 'prn'].includes(format) ? t('notice.savedLossy', { name: doc.name }) : t('notice.saved', { name: doc.name }));
  if (doc.password && doc.type !== 'pdf' && !LOCKABLE.includes(format)) notify('warning', t('encrypt.savedWithout', { name: doc.name }));
  else if (doc.password && WEAK_LOCK.includes(format)) notify('warning', t('encrypt.savedWeak', { name: doc.name }));
  renderAll();
  return true;
}

/** Printing (and PDF) of a spreadsheet, a presentation or a PDF: their pages as HTML for the print window. */
async function printOffice(doc, opts = {}) {
  const kind = kinds[doc.type];
  const e = doc.editor;
  if (doc.type === 'slide') {
    // Slides, notes pages, handouts or the outline (slide/pages.js).
    const p = await busy(t('notice.preparingPrint'), () => kind.printPlan(e, opts));
    await openPrint({ kind: 'document', html: p.html, title: doc.name, page: { width: p.width, height: p.height, margins: [0, 0, 0, 0] } });
    return;
  }
  if (doc.type === 'sheet') {
    // The sheet's page setup: paper, margins, scaling, breaks, titles, headers and footers (one section a page).
    const { withObjects } = await import('./sheet/printobjects.js');
    const p = await withObjects(e, { sheet: e.sheetIndex, sheets: opts.sheets, selection: opts.selection, file: doc.name });
    await openPrint({ kind: 'document', html: p.html, title: doc.name, page: { width: p.width, height: p.height, margins: [0, 0, 0, 0] } });
    return;
  }
  const plan = await busy(t('notice.preparingPrint'), () => kind.printPlan(e, opts));
  if (plan) await openPrint({ kind: 'document', html: plan.html, title: doc.name, page: { width: plan.width, height: plan.height, margins: [0, 0, 0, 0] } });
}

/** Find (and replace) in a spreadsheet, a presentation or a PDF: the matches go to the bottom panel. */
async function officeFind(replace = false) {
  const doc = officeDoc();
  if (!doc) return;
  const kind = kinds[doc.type];
  if (kind.finder) { kind.finder(replace); return; }
  const fields = [
    { id: 'query', label: t('find.find'), icon: 'search', value: state.find.query, autofocus: true },
    ...(replace && doc.type !== 'pdf' ? [{ id: 'replace', label: t('find.replaceWith'), icon: 'replace', value: state.find.replace }] : []),
    { id: 'caseSensitive', label: t('find.matchCase'), icon: 'caseChange', type: 'checkbox', value: state.find.caseSensitive },
    { id: 'wholeWord', label: t('find.wholeWord'), icon: 'textTool', type: 'checkbox', value: state.find.wholeWord },
    ...(doc.type === 'sheet' ? kind.findFields(replace) : []),
    ...(doc.type === 'pdf' ? [{ id: 'regex', label: t('find.regex'), icon: 'symbol', type: 'checkbox', value: state.find.regex }] : []),
  ];
  const v = await formDialog({ title: t(replace ? 'cmd.replace' : 'cmd.find'), icon: replace ? 'replace' : 'search', fields });
  if (!v?.query && !v?.likeHere) return;
  Object.assign(state.find, { query: v.query, replace: v.replace ?? state.find.replace, caseSensitive: Boolean(v.caseSensitive), wholeWord: Boolean(v.wholeWord) });
  const opts = { caseSensitive: state.find.caseSensitive, wholeWord: state.find.wholeWord, regex: Boolean(v.regex), ...(doc.type === 'sheet' ? kind.findOptions(v) : {}) };
  if (replace && ['slide', 'diagram', 'markdown'].includes(doc.type)) { const n = kind.replaceAll(v.query, v.replace ?? '', opts); notify('success', t('find.replaced', { n })); return; }
  if (replace && doc.type === 'sheet') {
    const delta = await native.core('sheet.replace', { id: doc.editor.id, query: v.query, replacement: v.replace ?? '', matchCase: opts.caseSensitive, wholeCell: opts.wholeWord, ...opts.core });
    doc.editor.merge?.(delta);
    doc.editor.dirty = true;
    const inShapes = await kind.replaceInShapes(v.query, v.replace ?? '', opts);
    notify('success', t('find.replaced', { n: (delta?.count ?? delta?.cells?.length ?? 0) + inShapes }));
    officeRefresh(doc.editor, 'change');
    return;
  }
  const found = await kind.find(v.query, opts);
  notify(found.length ? 'info' : 'warning', found.length ? t('find.count', { n: found.length, i: 1 }) : t('find.none'));
  updateSettings({ bottomOpen: true }, { quiet: true });
}

/** Paste from the Edit menu: the clipboard read through the OS (keys go to the editors' own paste). */
async function officePaste(plain = false) {
  const doc = officeDoc();
  let clip;
  try { clip = await readClipboard(); } catch { notify('warning', t('notice.pasteKeys')); return; }
  if (doc.type === 'sheet') await doc.editor.pasteText(clip.text, clip.html);
  else if (['slide', 'diagram', 'markdown', 'latex'].includes(doc.type)) await doc.editor.paste({ html: clip.html, text: clip.text, image: clip.picture }, plain);
}
/** In a PDF: whether the thing copy and cut are about is a drawing or a note (text stays where it is). */
const pdfPicked = (e) => e.type !== 'pdf' || Boolean(e.pickedHere?.() && !e.selectedAnnot?.locked);

/** The commands Undo, Copy, Find, Print, Zoom… go to the active spreadsheet, presentation or PDF. */
function routeGenericCommands() {
  const Z = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
  const zoomOf = (e) => (['pdf', 'sheet', 'diagram', 'markdown', 'latex'].includes(e.type) ? e.zoom * uiZoom() : (e.zoomPercent?.() ?? 100) / 100);
  const stepZoom = (e, dir) => { const now = zoomOf(e); const next = dir > 0 ? Z.find((z) => z > now + 0.001) ?? 4 : [...Z].reverse().find((z) => z < now - 0.001) ?? 0.25; e.setZoom(next / uiZoom()); renderZoom(); renderStatus(); };
  const routes = {
    undo: { run: (e) => e.undo(), enabled: (e) => e.canUndo() },
    redo: { run: (e) => e.redo(), enabled: (e) => e.canRedo() },
    cut: { run: (e) => e.copy?.(true), enabled: pdfPicked },
    copy: { run: (e) => e.copy?.(false) },
    paste: { run: (e) => (e.type === 'pdf' ? e.paste() : officePaste()) },
    pasteText: { run: (e) => officePaste(e.type === 'markdown'), enabled: (e) => e.type !== 'pdf' },
    selectAll: { run: (e) => e.selectAll?.() },
    find: { run: () => officeFind(false) },
    replace: { run: () => officeFind(true), enabled: (e) => e.type !== 'pdf' },
    findNext: { run: (e) => e.showFound?.(e.foundIndex + 1), enabled: (e) => ['pdf', 'markdown', 'latex'].includes(e.type) },
    findPrev: { run: (e) => e.showFound?.(e.foundIndex - 1), enabled: (e) => ['pdf', 'markdown', 'latex'].includes(e.type) },
    goToPage: { run: () => run('pdf.goToPage'), enabled: (e) => e.type === 'pdf' },
    print: { run: () => printOffice(officeDoc()) },
    exportPdf: { run: () => printOffice(officeDoc()) },
    zoomIn: { run: (e) => stepZoom(e, 1) },
    zoomOut: { run: (e) => stepZoom(e, -1) },
    zoom100: { run: (e) => { e.setZoom(1 / uiZoom()); renderZoom(); renderStatus(); } },
    fitWidth: { run: (e) => { if (e.type === 'pdf') e.setZoom('width'); else if (e.type === 'slide') e.setZoom(0); else if (e.type === 'diagram') e.view.fitWidth(); else if (e.type === 'latex') e.fit('width'); else e.setZoom(1 / uiZoom()); renderZoom(); } },
    fitPage: { run: (e) => { if (e.type === 'pdf') e.setZoom('page'); else if (e.type === 'slide') e.setZoom(0); else if (e.type === 'diagram') e.view.fitPage(); else if (e.type === 'latex') e.fit('page'); renderZoom(); } },
  };
  for (const [id, route] of Object.entries(routes)) {
    const command = commands[id];
    const wordRun = command.run;
    const wordEnabled = command.enabled;
    command.run = (anchor) => { const doc = officeDoc(); return doc ? route.run(doc.editor, anchor) : wordRun(anchor); };
    command.enabled = () => { const doc = officeDoc(); if (doc) return route.enabled ? route.enabled(doc.editor) : true; return wordEnabled ? wordEnabled() : true; };
  }
}

/** The tool bar and the format bar are the active kind's: drawn again when the kind changes. */
function syncBars() {
  const type = state.showStart ? state.barType : (activeDoc()?.type ?? 'word');
  if (type === state.barType) return;
  state.barType = type;
  if (!root.querySelector('#toolbar')) return;
  renderToolbar();
  renderFormatbar();
  root.dataset.docType = type;
}

// ───────────────────────── the extras: macros, co-editing, the AI assistant, cloud drives, sharing

/** Printing to a PDF file (Share as PDF): the print window's pages go to `printSink` instead. */
let printSink = null;
const openPrint = (content) => (printSink ? printSink(content) : openPrintWindow(content));

async function printToPdf(doc, path) {
  if (doc !== activeDoc()) await activate(doc);
  printSink = (content) => printToPdfFile(content, path);
  try {
    if (doc.editor) await printOffice(doc);
    else await printDocument();
  } finally {
    printSink = null;
  }
}

/** A command run to its end (macros wait for each). */
async function runAwait(id, anchor) {
  const command = commands[id];
  if (!command) throw new Error(t('macro.err.noCommand', { id }));
  if (!commandEnabled(id)) return false;
  closeMenu();
  try { await command.run(anchor); } finally { renderToolbarState(); renderFormatState(); }
  return true;
}

const WORD_SAVE_EXT = { odocx: 'odocx', docx: 'docx', docm: 'docm', doc: 'doc', odt: 'odt', odm: 'odm', hwpx: 'hwpx', hwp: 'hwp', rtf: 'rtf', html: 'html', htm: 'html', md: 'md', txt: 'txt', epub: 'epub' };

/** Bytes (a cloud drive's file, a co-editing session's copy) as a document that saves in its own format. */
async function openBytesAs(name, data) {
  const ext = native.extOf(name);
  const doc = await openOfficeBytes(name, data);
  if (!doc) return null;
  doc.format = doc.editor ? (OFFICE_FORMATS[doc.type].includes(ext) ? ext : null) : (WORD_SAVE_EXT[ext] ?? null);
  doc.path = null;
  await extras.afterOpen(doc, name, data);
  renderAll();
  return doc;
}

/** A save made elsewhere (a cloud drive): the document is clean, with its new name and place. */
function markSaved(doc, { path = null, name, ext, cloud = null }) {
  doc.path = path;
  doc.name = name ?? doc.name;
  doc.cloud = cloud;
  doc.web = !desktop && !cloud && Boolean(path);
  if (doc.editor) {
    doc.format = OFFICE_FORMATS[doc.type].includes(ext) ? ext : doc.format;
    doc.editor.dirty = false;
  } else {
    doc.format = WORD_SAVE_EXT[ext] ?? doc.format;
    doc.savedSerial = doc.history.at;
    doc.typingDirty = false;
  }
  if (path && desktop) remember(doc);
  renderAll();
}

/** After a change that came from someone else (co-editing) or a restored version. */
function afterRemote(doc) {
  if (doc.editor) { doc.editor.ctx?.changed?.(doc.editor); return; }
  afterChange(doc);
  if (doc === activeDoc()) renderFormatState();
}

/** One undo step of the word processor for a document (not only the active one). */
function commitDoc(doc, label) {
  if (doc === activeDoc()) { commit(label); return; }
  doc.view.syncPart?.();
  doc.history.push(doc.view.snapshot(null), label);
  afterChange(doc);
}

function initExtras() {
  extras.initExtras({
    state, root, commands, run, runAwait, menuItems, notify, showError, busy, activeDoc, activeEditorOf, onDoc, view, edit, commitDoc, flushTyping, rememberRange,
    lastRange: () => lastRange,
    fmt,
    pasteHtml, insertPictureUrl, addDrawing: (e, drawing) => kinds.diagram.addDrawing(e, drawing),
    settings: () => state.settings,
    updateSettings,
    renderRightPanel: () => renderRightPanel(),
    openSettings: (tab) => openSettings(appApi, tab),
    openFile, openOfficeBytes, openBytesAs, newDocument, newOffice, addOfficeDocument, saveDocument, closeDocument, activate, isDirty, requestExit, renderAll, renderToolbar, renderToolbarState, modelOf, markSaved, afterRemote,
    afterOpen: (doc, name, data) => extras.afterOpen(doc, name, data),
    copyText: (text) => native.clipboardWrite(text, '').catch(() => navigator.clipboard?.writeText(text)),
    commandForKey: (key) => shortcuts().find(([, k]) => k === key)?.[0] ?? null,
    openGuide: (headings) => {
      try { if (headings) localStorage.setItem('myomnidocs.guideJump', JSON.stringify(headings)); } catch { /* private mode */ }
      return native.openGuideWindow(t('cmd.userGuide'));
    },
    printToPdf, drawGraphics: (v) => word.api.drawGraphics(v), printModel: (model, title) => word.api.printModel(model, title),
    core: native.core, latexDesk: () => kinds.latex.desk,
    // what the suite (src/suite) needs beyond that
    activate, openRecent, keepRecent, dropRecent: (path) => { state.recent = state.recent.filter((item) => item.path !== path); storeRecent(store, state.recent); renderAll(); },
    shortcutsChanged: () => { shortcutList = null; }, openPrint, renderTabs, renderStartPage, closeDocument, isDirty, insertPictureFile, untitledOf: (type) => (type === 'word' ? untitledName() : untitledOf(type)),
    focusDoc: () => focusDoc(activeDoc()), version: () => VERSION,
  }, C);
  suite.initSuite(C);
}

/** A drawing of the examples' window in a new tab. */
async function newDiagramFromGallery() {
  const drawing = await galleryDialog();
  return drawing ? addOfficeDocument('diagram', drawing, { name: drawing.title, format: 'mdg' }) : null;
}

/** A diagram on the clipboard: a picture for every program, which carries its shapes for the editors here. */
async function writeDiagramPicture({ src, width, height, text = '' }) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const html = `<img src="${src}" width="${Math.round(width)}" height="${Math.round(height)}" alt="${escapeHtml(text.split('\n')[0])}">`;
  return writeData({ html, text, img });
}

function initKinds() {
  const officeApp = {
    activeEditor: activeEditorOf,
    panelState,
    run,
    menuItems,
    notify,
    anchor: (id) => toolbarAnchor(id),
    choosePicture,
    chooseFile: async (extensions) => (await chooseOfficeFiles(extensions, false))[0] ?? null,
    chooseFiles: (extensions) => chooseOfficeFiles(extensions, true),
    choosePictures: async () => { const list = []; for (const f of await native.chooseFiles([{ name: t('filter.pictures'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'] }], { multiple: true })) list.push(await fileObject(f)); return list; },
    chooseFolder: () => native.chooseFolder(),
    hasFolders: () => desktop || typeof globalThis.__myomnidocsFolder === 'string',
    writeFile: (path, data) => native.writeBase64({ path, name: native.baseName(path) }, data, native.extOf(path), 'export'),
    download: (name, data) => native.download(name, native.fromBase64(data)),
    writeClipboard: (text, html) => native.clipboardWrite(text, html).catch(() => navigator.clipboard?.writeText(text)),
    copyImage: async (src) => { const img = new Image(); img.src = src; await img.decode(); return writeData({ html: img.outerHTML, text: '', img }); },
    readClipboard: () => readClipboard().catch(() => ({ html: '', text: '', picture: '' })),
    openBytes: (name, data) => openOfficeBytes(name, data),
    documents: () => state.docs,
    activate: (doc) => activate(doc),
    saveBytesAs: (name, data, filters) => native.saveBytes(native.fromBase64(data), name, filters?.[0]?.name ?? 'File', native.extOf(name)),
    saveAs: (format) => saveDocument(activeDoc(), { format, copy: true }),
    activeName: () => activeDoc()?.name ?? '',
    // The password the file is written with from the next save on ('' for none); answers with the file's format.
    lockFile: (password) => { const doc = activeDoc(); doc.password = password; if (doc.editor) doc.editor.dirty = true; renderAll(); return doc.format; },
    fileLocked: () => Boolean(activeDoc()?.password),
    // A second view of the same workbook in its own tab (the views stay in step; the workbook closes with the last).
    openSheetView: (book, n) => { const src = activeDoc(); return addOfficeDocument('sheet', book, { name: `${src?.name ?? ''}:${n}`, path: src?.path ?? null, format: src?.format ?? null }); },
    core: native.core,
    settings: () => state.settings,
    author: authorName,
    command: (id) => commands[id],
    writePicture: writeDiagramPicture,
    sheetRows: (file) => interchange.sheetRows(file),
    addSlides: (pres, name) => addOfficeDocument('slide', pres, { name, format: 'pptx' }),
    openPictures: async (pages, name) => {
      const doc = await openOfficeBytes(`${name}.pdf`, await native.core('pdf.fromImages', { pages: pages.map((p) => ({ data: p.image.split(',')[1], kind: 'png', width: p.width, height: p.height })) }));
      if (doc?.editor) doc.editor.dirty = true;
      return doc;
    },
    finishDiagram: (editor) => embedded.finish(state.docs.find((d) => d.editor === editor)),
    spellcheck: () => state.settings.spellcheck,
    print: (opts) => { const doc = officeDoc(); return doc ? printOffice(doc, opts) : null; },
    readText: async () => (await readClipboard().catch(() => ({ text: '' }))).text,
    openLink: (href) => followLink(href),
    openRecent: (path) => openRecent(path).catch(showError),
    refresh: () => renderChrome(),
    renderPanels: (side) => { if (!side || side === 'left') renderLeftPanel(); if (!side || side === 'right') renderRightPanel(); if (!side || side === 'bottom') renderBottom(); },
    showPanel: (side) => { if (side === 'right') extras.leaveAssist(); updateSettings({ [`${side}Open`]: true }, { quiet: true }); },
    setSelect,
    fonts: fontList,
    // The AI actions (and more) of the extras in each editor's right-click menu; macros run by name.
    extraMenu: (type) => [...embedded.contextItems(type), ...extras.contextItems(type)],
    spellingMenu: (event, write) => spelling.menuAt(event, write),
    contextMenu,
    runMacro: (name) => extras.runMacroByName(name),
    macroNames: () => extras.macroNames(),
    // The equation window for another editor: its Insert goes to insert(tex) (pad: with the handwriting pad).
    openEquation: ({ pad = false, insert }) => insertEquation(null, { pad, insert }),
    // What the LaTeX desk (latex/desk.js) asks beside these: its documents are made, renamed and closed by it too.
    updateSettings: (patch) => updateSettings(patch, { quiet: true }),
    addDocument: (type, model, how) => addOfficeDocument(type, model, how),
    untitled: (type) => untitledOf(type),
    remember: (doc) => remember(doc),
    close: (doc) => closeDocument(doc, { force: true }),
    dropMenu: (items, anchor) => showMenu(items, typeof anchor === 'string' ? toolbarAnchor(anchor) : anchor),
    /** A key in the text or the pages of a LaTeX document: a command of the program, or (false) the editor's own. */
    key: (event) => {
      const key = keyOf(event);
      if (['Ctrl+C', 'Ctrl+X', 'Ctrl+V'].includes(key) || !shortcuts().some(([id, k]) => k === key && commandEnabled(id))) return false;
      return handleShortcut(event);
    },
  };
  kinds.sheet = sheetKind(officeApp);
  kinds.slide = slideKind(officeApp);
  kinds.pdf = pdfKind(officeApp);
  kinds.diagram = diagramKind(officeApp);
  kinds.markdown = markdownKind(officeApp);
  kinds.latex = latexKind(officeApp);
  kinds.sheet.hooks.insertPicture = (file) => import('./sheet/sheetui.js').then((m) => m.insertPicture(activeEditorOf('sheet'), file));
  for (const kind of Object.values(kinds)) Object.assign(commands, kind.commands);
  Object.assign(commands, {
    newWord: C('cmd.newWord', 'wordFile', () => newDocument(), { key: 'Ctrl+N' }),
    newSheet: C('cmd.newSheet', 'sheetFile', () => newOffice('sheet')),
    newSlide: C('cmd.newSlide', 'slideFile', () => newOffice('slide')),
    newPdf: C('cmd.newPdf', 'pdfFile', () => newOffice('pdf')),
    newDiagram: C('cmd.newDiagram', 'diagramFile', () => newOffice('diagram')),
    newMarkdown: C('cmd.newMarkdown', 'mdFile', () => newOffice('markdown')),
    newLatex: C('cmd.newLatex', 'texFile', () => newOffice('latex')),
    newLatexExample: C('cmd.newLatexExample', 'texExamples', () => kinds.latex.desk.newFromTemplate()),
    'md.toLatex': C('markdown.cmd.toLatex', 'mdToLatex', () => markdownToLatex(), { enabled: () => Boolean(activeEditorOf('markdown')) }),
    newDiagramExample: C('cmd.newDiagramExample', 'diaExamples', () => newDiagramFromGallery()),
    newMenu: C('cmd.new', 'fileNew', (anchor) => showMenu(menuItems(['newWord', 'newSheet', 'newSlide', 'newPdf', 'newDiagram', 'newDiagramExample', 'newMarkdown', 'newLatex', 'newLatexExample', 'pdf.fromClipboard', 'pdf.fromCamera']), anchor ?? root.querySelector('.tab-add') ?? toolbarAnchor('new'))),
  });
  commands.new.run = () => { const doc = officeDoc(); return doc ? newOffice(doc.type === 'pdf' ? 'word' : doc.type) : newDocument(); };
  Object.assign(commands, embedded.embedCommands(C), {
    insertFromFile: C('cmd.insertFromFile', 'diaFromFile', (arg) => interchange.insertFromFile(arg?.values ?? null), { enabled: () => onDoc() || Boolean(officeDoc()) }),
  });
  routeGenericCommands();
  initExtras();
  embedded.watch(root);
  shortcutList = null;
  document.head.insertAdjacentHTML('beforeend', `<style data-slide-css>${SLIDE_CSS}</style>`);
}

/** The Markdown document as a LaTeX document in a tab of its own, with its pictures. */
async function markdownToLatex() {
  const doc = officeDoc();
  const pictures = new Map([...await doc.editor.named()].filter(([, p]) => p));
  return kinds.latex.desk.fromMarkdown(doc.editor.text, stemOf(doc.name), pictures);
}

async function confirmClose(doc) {
  flushTyping();
  if (!isDirty(doc)) return true;
  const answer = await confirmDialog({ title: t('confirm.closeTitle'), message: t('confirm.unsaved', { name: doc.name }), detail: t('confirm.unsavedDetail'), yes: t('cmd.save'), no: t('confirm.dontSave'), icon: 'save' });
  if (answer === 'cancel') return false;
  if (answer === 'yes') return saveDocument(doc);
  return true;
}

// `force`: the questions were asked already (a macro that closes a document).
async function closeDocument(doc = activeDoc(), { force = false } = {}) {
  if (!doc || (!force && (!(await extras.vba.mayClose(doc)) || !(await confirmClose(doc))))) return false;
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
  for (const doc of [...state.docs]) if (!(await extras.vba.mayClose(doc))) return false;
  for (const doc of [...state.docs]) { flushTyping(); if (isDirty(doc)) { await activate(doc); if (!(await confirmClose(doc))) return false; } }
  saveSession();
  await native.quitApp();
  return true;
}

// The open documents at exit (paths of saved files; the text of new ones up to 3 MB), opened again at the next start.
const SESSION_KEY = 'myomnidocs.session';
function saveSession() {
  if (!state.settings.restoreSession) { store?.removeItem(SESSION_KEY); return; }
  const docs = state.docs.filter((doc) => doc.path && !doc.web).map((doc) => ({ path: doc.path }));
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
      const type = typeOfName(item.path);
      if (type !== 'word') { if (await openOfficeFile(type, { path: item.path }, true)) n += 1; continue; }
      const result = await native.openDocument({ path: item.path });
      const parts = await native.core('toEditor', { doc: result.doc });
      const ext = native.extOf(result.path);
      const doc = makeDoc({ name: result.name, path: result.path, model: result.doc, parts, kind: result.kind, format: SAVABLE[result.kind] && !(result.kind === 'docx' && ext !== 'docx') ? SAVABLE[result.kind] : null });
      state.docs.push(doc);
      n += 1;
      if (extras.PACKAGE_EXTS.has(ext)) { const data = await native.readBase64({ path: item.path }).catch(() => null); await extras.afterOpen(doc, doc.name, data); await suite.opened(doc, doc.name, data); }
    } catch { /* skipped */ }
  }
  const active = state.docs.find((d) => session.active && samePath(d.path, session.active)) ?? state.docs[0];
  state.activeId = active?.id ?? null;
  return n;
}

// ───────────────────────── pasting and dropping

async function onPaste(event, rootEl) {
  if (!rootEl) return;
  const data = event.clipboardData;
  const files = [...(data?.files ?? [])].filter((f) => f.type.startsWith('image/'));
  const html = data?.getData('text/html') ?? '';
  const choice = pasteChoice({ html, text: data?.getData('text/plain') ?? '', picture: files.length > 0 });
  if (choice === 'picture') {
    event.preventDefault();
    for (const file of files) await insertPictureFile({ file, path: file.name });
    return;
  }
  if (choice === 'html' && !state.settings.trackChanges) {
    event.preventDefault();
    flushTyping();
    const range = getSelection().rangeCount ? getSelection().getRangeAt(0).cloneRange() : null;
    try {
      fmt.focusAt(range?.startContainer, rootEl);
      if (range) { getSelection().removeAllRanges(); getSelection().addRange(range); }
      await objects.api.pasteWith(objects.api.pasteMode(), { html, text: data?.getData('text/plain') ?? '', rtf: data?.getData('text/rtf') ?? '', picture: '' });
    } catch (error) {
      notify('error', String(error?.message ?? error));
    }
  }
}

/** HTML from the clipboard, through the document model (as if it were opened): at the caret. */
async function pasteHtml(html) {
  const parts = await native.core('toEditor', { doc: await native.core('fromHtml', { html }) });
  const body = parts.body.replace(/^<p>([\s\S]*?)<\/p>$/, '$1');
  // MathML does not go through insertHTML (Chrome moves it out of the paragraph), and words alone keep
  // the space before the caret that insertHTML drops: placed as nodes.
  const inline = !/<(p|h[1-6]|ul|ol|li|table|div|blockquote|pre|hr|section|figure)\b/i.test(body);
  if (body.includes('<math') || inline) {
    edit('paste', () => {
      const range = fmt.selectionRange();
      if (!range) return false;
      range.deleteContents();
      const frag = range.createContextualFragment(body);
      const last = frag.lastChild;
      range.insertNode(frag);
      if (last) { const after = document.createRange(); after.setStartAfter(last); getSelection().removeAllRanges(); getSelection().addRange(after); }
      return true;
    });
    return;
  }
  edit('paste', () => { fmt.insertHtml(body); });
}

/** The selected picture, shape or equation, if one is (and no text is selected around something else). */
function copyableObject() {
  const object = state.object;
  if (!onDoc() || !object?.isConnected || !view()?.el.contains(object)) return null;
  const sel = getSelection();
  if (sel.toString().trim() && !sel.containsNode(object, true)) return null;
  return object;
}

/** Edit → Copy / Cut with an object selected: it goes on the clipboard (HTML, text, a picture's PNG). */
function copyObject(cut) {
  const object = copyableObject();
  if (!object) return false;
  writeData(objectData(object)).then((ok) => { if (!ok) notify('warning', t('notice.copyFailed')); }).catch(showError);
  if (cut) {
    flushTyping();
    edit('cut', () => { object.remove(); view().selectObject(null); });
  }
  return true;
}

/** The browser's copy / cut events with an object selected (another program's shortcut, a menu…). */
function onCopyObject(event, cut) {
  if (event.target.closest?.('input, textarea, select, .popup')) return;
  const object = copyableObject();
  if (!object) return;
  const data = objectData(object);
  event.preventDefault();
  event.clipboardData?.setData('text/html', data.html);
  event.clipboardData?.setData('text/plain', data.text);
  // A picture also goes as a PNG (for programs that only take pictures): written right after.
  if (data.img) writeData(data).catch(() => {});
  if (cut) {
    flushTyping();
    edit('cut', () => { object.remove(); view().selectObject(null); });
  }
}

function onEditorDrop(event) {
  // (Files come through the window's own drop, once, with the place they fell at: native.onFileDrop.)
  if (event.dataTransfer?.files?.length) event.preventDefault();
}

async function dropFiles(files, at = null) {
  // On a LaTeX document: pictures into the text, any file into the list of files.
  if (!state.showStart && activeEditorOf('latex')) files = await kinds.latex.desk.dropped(files, at);
  if (!files.length) return;
  // Documents dropped on an open document: into it, or in tabs of their own.
  const names = files.map((f) => f.path ?? f.file?.name);
  const others = files.filter((f, i) => !native.isPicture(names[i]));
  if (!state.showStart && activeDoc() && others.length && others.every((f) => interchange.insertsHere(f.path ?? f.file?.name))) {
    const how = await interchange.askDrop(at);
    if (!how) return;
    if (how === 'insert') { for (const file of files) await interchange.insertFile(await interchange.readFile(file)).catch(showError); return; }
  }
  // Pictures dropped on a Markdown document: together, where they fell.
  const md = !state.showStart && activeEditorOf('markdown');
  if (md && !others.length && files.length) {
    const list = [];
    for (const f of files) { const { url } = await native.readPicture(f); const [, type, b] = /^data:([^;,]+)[^,]*;base64,(.*)$/s.exec(url); list.push({ name: native.baseName(f.path ?? f.file?.name), type, bytes: native.fromBase64(b) }); }
    await md.bringAt(list, at).catch(showError);
    return;
  }
  for (const file of files) {
    if (native.isPicture(file.path) && onDoc()) {
      if (at) {
        const range = document.caretRangeFromPoint?.(at.x, at.y);
        if (range && view()?.el.contains(range.startContainer)) { getSelection().removeAllRanges(); getSelection().addRange(range); rememberRange(); }
      }
      await insertPictureFile(file).catch(showError);
    } else await openFile(file).catch(showError);
  }
}

function onBeforeInput(event, rootEl) {
  if (event.inputType === 'historyUndo') { event.preventDefault(); undo(); return; }
  if (event.inputType === 'historyRedo') { event.preventDefault(); redo(); return; }
  if (word.api.masterHooks.guardInput(event, rootEl)) return;
  if (state.settings.trackChanges && review.trackInput(event, rootEl, authorName())) {
    onInput(rootEl, 'track');
    view()?.queueLayout();
  }
}

const authorName = () => state.settings.author || t('review.defaultAuthor');

function followLink(href) {
  if (href.startsWith('#')) {
    const target = view()?.body.querySelector(`[id="${CSS.escape(decodeURIComponent(href.slice(1)))}"]`);
    if (target) { view().reveal(target); return; }
  }
  if (/^(https?:|mailto:)/i.test(href)) native.openExternal(href).catch(() => {});
  // An embedded file (Insert → Object): saved where the user says; a linked one opens.
  else if (href.startsWith('data:')) word.api.openEmbedded(href).catch(showError);
  else if (/^file:/i.test(href) && desktop) native.openExternal(href).catch(() => {});
}

// ───────────────────────── inserting

async function insertPictureFile(file) {
  const { url, kept } = await native.readPicture(file);
  const done = await insertPictureUrl(url, native.baseName(file.path), null, null, kept);
  return done;
}

/**
 * Puts a picture in at the caret. `graphic` ({ kind, data }): the chart, diagram or drawing it shows,
 * kept with it so it can be edited again; `replace`: a picture to put it in place of (as wide as that);
 * `kept`: the file itself, when what is shown was made from it.
 */
function insertPictureUrl(url, alt = '', graphic = null, replace = null, kept = '') {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const v = view();
      const p = v.pageSize();
      // (As wide as three quarters of the page's text, or as the cell or shape it goes into.)
      const at = getSelection()?.rangeCount && v.el.contains(getSelection().anchorNode) ? getSelection().anchorNode : lastRange?.startContainer;
      const place = (at?.nodeType === 1 ? at : at?.parentElement)?.closest?.('td, th, .bt');
      let room = place && v.el.contains(place) ? place.clientWidth - 2 * (parseFloat(getComputedStyle(place).paddingLeft) || 0) : 0;
      // (The columns of a table that has no widths of its own grow with what is in them.)
      if (room && place.matches('td, th') && getComputedStyle(place.closest('table')).tableLayout !== 'fixed') room = Math.max(room, ((p.width - p.left - p.right) / place.parentElement.cells.length) * 0.9);
      const maxW = room > 8 ? room : (p.width - p.left - p.right) * 0.75;
      const scale = Math.min(1, maxW / img.naturalWidth);
      const w = Math.round(img.naturalWidth * scale * 0.75 * 10) / 10;
      const h = Math.round(img.naturalHeight * scale * 0.75 * 10) / 10;
      if (replace?.isConnected) {
        const width = parseFloat(replace.style.width) || w;
        edit('picture', () => {
          replace.src = url;
          replace.alt = alt;
          replace.style.width = `${width}pt`;
          replace.style.height = `${Math.round((width * img.naturalHeight / img.naturalWidth) * 10) / 10}pt`;
          if (graphic) { replace.dataset.graphic = graphic.kind; replace.dataset.graphicData = JSON.stringify(graphic.data); }
        });
        resolve(true);
        return;
      }
      const data = kept ? ` data-ix="${escapeHtml(JSON.stringify({ obj: { file: kept } }))}"` : graphic ? ` data-graphic="${escapeHtml(graphic.kind)}" data-graphic-data="${escapeHtml(JSON.stringify(graphic.data))}"` : '';
      edit('picture', () => fmt.insertHtml(`<img src="${url}" alt="${escapeHtml(alt)}" style="width:${w}pt;height:${h}pt;"${data}>`));
      resolve(true);
    };
    img.onerror = () => { notify('error', t('notice.badPicture')); resolve(false); };
    img.src = url;
  });
}

async function insertPicture() {
  const files = await native.chooseFiles([{ name: t('filter.pictures'), extensions: native.PICTURE_TYPES }], { multiple: false });
  if (files[0]) await insertPictureFile(files[0]);
}

async function insertTableDialog() {
  return objects.api.tableCreate();
}

function insertTable(rows, cols, header = true) {
  // As wide as the text (the page less its margins), its columns alike.
  edit('table', (rootEl) => {
    fmt.insertBlockHtml(rootEl, tables.tableHtml(Math.max(1, rows), Math.max(1, cols), { header }));
    const table = tables.caretCell(rootEl)?.table;
    if (table) tables.fitTableWidth(table, view().textWidth(table));
  });
}

/** The size grid of the table button: point or drag to choose rows × columns. */
function tableGridMenu(anchor) {
  showTableGrid(anchor, (rows, cols) => insertTable(rows, cols), [
    { label: `${t('cmd.insertTable')}…`, icon: 'table', run: () => insertTableDialog() },
    { label: t('cmd.textToTable'), icon: 'csvFile', run: () => run('textToTable') },
  ]);
}

/** The Shapes menu: a submenu for each group, every shape with its own small drawing. */
function shapeMenu(disabled = false) {
  // (The basic shapes are many: the plain ones, then the signs from the cross on.)
  const groups = SHAPE_GROUPS.flatMap(([id, kinds]) => (id === 'basic' ? [[id, kinds.slice(0, kinds.indexOf('cross'))], ['signs', kinds.slice(kinds.indexOf('cross'))]] : [[id, kinds]]));
  return groups.map(([id, kinds]) => ({ label: t(`shape.group.${id}`), icon: id === 'signs' ? 'symbols' : id === 'lines' ? 'lineTool' : id === 'arrows' ? 'arrowEnd' : id === 'callouts' ? 'comment' : 'shapes', items: kinds.map((kind) => ({ label: t(`shape.${kind}`), flag: shapePreview(kind), disabled, run: () => insertShape(kind) })) }));
}
/**
 * A new shape in the theme's colours (a light fill and a line that reads on the paper), in front of
 * the text where the caret is (as the DOCX layout puts one): it is dragged anywhere and sized by its handles.
 */
function insertShape(kind) {
  const w = kind === 'line' ? 160 : kind === 'textbox' ? 200 : 120;
  const h = kind === 'line' ? 4 : 80;
  const doc = activeDoc();
  const paper = doc?.view?.stack?.style.getPropertyValue('--page-color').trim() || '#ffffff';
  const colors = shapeColors(getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(), paper);
  const fill = kind === 'textbox' || kind === 'line' ? '' : colors.fill;
  const stroke = colors.stroke;
  const sw = kind === 'line' ? 1.5 : 1;
  let shape = null;
  edit('shape', (rootEl) => {
    fmt.insertHtml(`<span class="shape" data-shape="${kind}" data-w="${w}" data-h="${h}" data-fill="${fill}" data-stroke="${stroke}" data-sw="${sw}" data-float="" data-new-shape="1" style="display:inline-block;width:${w}pt;height:${h}pt;background:${fill || 'transparent'};border:${sw}pt solid ${stroke};${kind === 'ellipse' ? 'border-radius:50%;' : kind === 'roundrect' ? 'border-radius:10pt;' : ''}">${kind === 'textbox' ? escapeHtml(t('shape.textboxText')) : ''}</span>&nbsp;`);
    shape = rootEl.querySelector('[data-new-shape]');
    if (!shape) return;
    delete shape.dataset.newShape;
    setPlacement(shape, { wrap: 'front' });
  });
  if (!doc?.view) return;
  paintShapes(doc.view.el);
  if (shape?.isConnected) doc.view.selectObject(shape);
}

async function insertLink() {
  const range = lastRange ?? (getSelection().rangeCount ? getSelection().getRangeAt(0) : null);
  const text = range?.toString() ?? '';
  const node = range?.startContainer;
  const existing = (node?.nodeType === 3 ? node.parentElement : node)?.closest?.('a[href]');
  const values = await formDialog({ title: t('cmd.link'), icon: 'link', fields: [
    { id: 'url', label: t('form.url'), icon: 'hyperlink', value: existing?.getAttribute('href') ?? 'https://', autofocus: true },
    ...(text || existing ? [] : [{ id: 'text', label: t('form.linkText'), icon: 'textTool', value: '' }]),
  ] });
  if (!values?.url) return;
  edit('link', () => {
    if (existing) { existing.setAttribute('href', values.url); return; }
    if (text) document.execCommand('createLink', false, values.url);
    else fmt.insertHtml(`<a href="${escapeHtml(values.url)}">${escapeHtml(values.text || values.url)}</a>`);
  });
}

async function insertBookmark() {
  const values = await formDialog({ title: t('cmd.bookmark'), icon: 'bookmark', fields: [{ id: 'name', label: t('form.bookmarkName'), icon: 'bookmark', value: '', autofocus: true }], note: t('form.bookmarkNote') });
  const name = values?.name?.trim().replace(/\s+/g, '_');
  if (!name) return;
  edit('bookmark', (rootEl) => {
    const block = fmt.selectedBlocks(rootEl)[0];
    if (!block) return false;
    block.id = name;
    return true;
  });
}

async function insertCrossReference() {
  const v = view();
  const targets = [...v.body.querySelectorAll('[id]')].filter((el) => !/^h-\d+$/.test(el.id) || /^H\d$/.test(el.tagName));
  if (!targets.length) { notify('info', t('notice.noBookmarks')); return; }
  const values = await formDialog({ title: t('cmd.crossRef'), icon: 'crossRef', fields: [{ id: 'target', label: t('form.target'), icon: 'bookmark', type: 'select', value: targets[0].id, options: targets.map((el) => [el.id, `${el.id} — ${(el.id.startsWith('eq_') ? `(${el.querySelector('.field[data-field^="seq:"]')?.textContent ?? ''}) ${el.querySelector('.math')?.dataset.tex ?? ''}` : el.textContent).trim().slice(0, 40)}`]) }] });
  if (!values) return;
  const el = targets.find((x) => x.id === values.target);
  // A numbered equation is referred to by its number.
  const number = el?.id.startsWith('eq_') ? el.querySelector('.field[data-field^="seq:"]')?.textContent : null;
  edit('crossref', () => fmt.insertHtml(`<a href="#${escapeHtml(values.target)}">${escapeHtml(number ? `(${number})` : el?.textContent.trim().slice(0, 60) || values.target)}</a>`));
}

// The equation window (ui/equationwindow.js) stays open beside the document: its Insert comes back
// here (insertEquationTex). Opened on an equation (double click, Edit equation…), Insert updates it.
let equationTarget = null; // the equation being edited, or null: Insert adds a new one at the caret
let equationWindow = null; // desktop: the window's label ('opening' meanwhile); browser: { load }
let equationInsert = null; // another editor's Insert (the presentation's, the sheet's), or null: the word processor's

/**
 * Insert → Equation, or editing `existing`: opens the equation window (or gives it this equation).
 * pad: with the handwriting pad open (Ink to math); insert(tex): where Insert puts it (another editor).
 */
async function insertEquation(existing = null, { pad = false, insert = null } = {}) {
  if (!insert && !onDoc()) return;
  if (!insert) rememberRange();
  equationTarget = existing;
  equationInsert = insert;
  const tex = existing?.dataset.tex ?? '';
  const editing = Boolean(existing);
  if (equationWindow === 'opening') return;
  if (equationWindow) {
    if (typeof equationWindow === 'string') {
      const { emitTo } = await tauriApi('event');
      await emitTo(equationWindow, 'equation-load', { tex, editing, pad }).catch(() => {});
      native.focusWindow(equationWindow);
    } else equationWindow.load(tex, editing, pad);
    return;
  }
  const closed = () => { equationWindow = null; equationTarget = null; equationInsert = null; };
  if (useWindows()) {
    equationWindow = 'opening';
    runInWindow('equation', { tex, editing, pad }, { title: t('equation.title'), ...EQUATION_SIZE, fixed: true, modeless: true, onOpen: (label) => { equationWindow = label; } })
      .catch(showError).finally(closed);
  } else {
    let load = null;
    equationWindow = { load: (text, isEditing, withPad) => load?.(text, isEditing, withPad) };
    renderEquation({ tex, editing, pad }, { insert: insertEquationTex, listen: (fn) => { load = fn; } }).finally(closed);
  }
}

/** The equation window's Insert: updates the equation being edited, or puts a new one at the caret. */
async function insertEquationTex(tex, editing = false) {
  tex = String(tex ?? '').trim();
  if (tex && equationInsert) { await equationInsert(tex, editing); return; }
  if (!tex || !onDoc()) return;
  const drawn = await mathml(tex);
  const target = editing && equationTarget?.isConnected && view()?.el.contains(equationTarget) ? equationTarget : null;
  if (target) {
    // (Shown linear, it stays linear.)
    const look = await equationLook(target, tex);
    edit('equation', () => { target.dataset.tex = tex; target.innerHTML = look; });
    view().layout?.();
    renderRightPanel();
    return;
  }
  equationTarget = null;
  // Put in as a node: Chrome's insertHTML moves MathML out of the paragraph.
  edit('equation', () => {
    const span = document.createElement('span');
    span.className = 'math';
    span.dataset.tex = tex;
    span.contentEditable = 'false';
    span.innerHTML = drawn;
    if (!fmt.insertNode(span)) return false;
    fmt.insertNode(document.createTextNode(' '));
    return true;
  });
}

function insertField(field) {
  // A document that says nothing of its author is its writer's from here on.
  const about = activeDoc()?.model;
  if (field === 'author' && about && !about.meta?.author) about.meta = { ...(about.meta ?? {}), author: authorName() };
  const text = fieldText(field, { page: 1, pages: view()?.pages ?? 1, doc: activeDoc()?.model, name: activeDoc()?.name });
  edit('field', () => fmt.insertHtml(`<span class="field" data-field="${field}">${escapeHtml(text)}</span>&#8203;`));
}

/** Page numbers in the footer (centred), the DOCX layout's "Page Number › Bottom of Page". */
function pageNumbersInFooter(withTotal = false) {
  const v = view();
  if (!v) return;
  flushTyping();
  const html = withTotal
    ? `<p style="text-align:center"><span class="field" data-field="page">1</span> / <span class="field" data-field="pages">1</span></p>`
    : `<p style="text-align:center"><span class="field" data-field="page">1</span></p>`;
  v.finishPartEdit();
  // In the footers the section at the caret shows: its own, or those it takes from the section before.
  const s = v.caretSection();
  const add = (name) => {
    const { owner, html: old } = partOf(v, s, name);
    setPart(v, owner, name, old && !old.includes('data-field="page"') ? `${old}${html}` : html);
  };
  add('footer');
  if (activeDoc().model.differentFirst && !v.parts.firstFooter) v.parts.firstFooter = '';
  // Odd and even pages different: the even pages get the page number too.
  if (activeDoc().model.differentOddEven) add('evenFooter');
  v.drawSheets();
  commit('pageNumber');
}

function insertFootnote(endnote = false) {
  edit(endnote ? 'endnote' : 'footnote', (rootEl) => {
    const v = view();
    if (rootEl !== v.body) { notify('warning', t('notice.noteInBody')); return false; }
    const id = fmt.newId(v.el, 'data-note', endnote ? 'e' : '');
    const sup = document.createElement('sup');
    sup.className = 'fn-ref';
    sup.dataset.note = id;
    if (endnote) sup.dataset.endnote = '1';
    sup.contentEditable = 'false';
    sup.innerHTML = `<a href="#fn-${escapeHtml(id)}">${escapeHtml(id)}</a>`;
    const range = fmt.selectionRange();
    range.collapse(false);
    fmt.insertNode(sup);
    const note = document.createElement('div');
    note.className = 'note';
    note.dataset.noteBody = id;
    if (endnote) note.dataset.endnote = '1';
    note.innerHTML = '<p><br></p>';
    v.notes.append(note);
    v.renumberNotes();
    v.layout();
    const caret = document.createRange();
    caret.selectNodeContents(note.querySelector('p'));
    caret.collapse(true);
    v.notes.focus();
    getSelection().removeAllRanges();
    getSelection().addRange(caret);
    v.reveal(note);
    return true;
  });
}

/** The table of contents: built from the headings (each gets an anchor), with page numbers. */
/** The numbered captions of one label (Figure, Table…): paragraphs with a seq:<label> field. */
function captionsOf(v, label) {
  return [...v.body.querySelectorAll(`.field[data-field^="seq:"]`)]
    .filter((field) => field.dataset.field.split(':')[1] === label)
    .map((field) => field.closest('p, li, div.caption, td, th'))
    .filter((p, i, all) => p && !p.closest('.toc') && all.indexOf(p) === i);
}

/** Counts the caption numbers again (each label on its own, in document order). */
function renumberCaptions(v) {
  const counts = new Map();
  for (const field of v.body.querySelectorAll('.field[data-field^="seq:"]')) {
    const label = field.dataset.field.split(':')[1];
    const n = (counts.get(label) ?? 0) + 1;
    counts.set(label, n);
    if (field.dataset.field !== `seq:${label}`) field.dataset.field = `seq:${label}`;
    if (field.textContent !== String(n)) field.textContent = String(n);
  }
  // A cross-reference to a numbered equation says its number: "(2)" (wordequations.js).
  for (const link of v.body.querySelectorAll('a[href^="#eq_"]')) {
    const number = v.body.querySelector(`[id="${CSS.escape(link.getAttribute('href').slice(1))}"] .field[data-field^="seq:"]`);
    if (number && link.textContent !== `(${number.textContent})`) link.textContent = `(${number.textContent})`;
  }
}

const INDEX = ':index';

/**
 * The index: every entry marked with Mark index entry (xe: fields), in alphabetical order, with
 * the pages it is marked on; subentries under their entry.
 */
function indexHtml(v) {
  const terms = new Map();
  for (const field of v.body.querySelectorAll('.field[data-field^="xe:"]')) {
    const [main = '', sub = ''] = field.dataset.field.slice(3).split(':').map((s) => s.trim());
    if (!main) continue;
    const key = main.toLocaleLowerCase();
    if (!terms.has(key)) terms.set(key, { main, pages: new Set(), subs: new Map() });
    const term = terms.get(key);
    const block = field.closest('p, li, h1, h2, h3, h4, h5, h6, td, th') ?? field.parentElement;
    const page = v.view === 'print' && block ? v.pageOf(block) : null;
    if (sub) {
      const sk = sub.toLocaleLowerCase();
      if (!term.subs.has(sk)) term.subs.set(sk, { sub, pages: new Set() });
      if (page != null) term.subs.get(sk).pages.add(page);
    } else if (page != null) term.pages.add(page);
  }
  const pages = (set) => [...new Set([...set].sort((a, b) => a - b).map((i) => v.pageLabel(i)))].join(', ');
  const order = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' });
  const rows = [...terms.values()].sort((a, b) => order(a.main, b.main)).map((term) => `<p class="l1"><span class="index-term">${escapeHtml(term.main)}</span><span class="toc-page">${pages(term.pages)}</span></p>${[...term.subs.values()].sort((a, b) => order(a.sub, b.sub)).map((s) => `<p class="l2"><span class="index-term">${escapeHtml(s.sub)}</span><span class="toc-page">${pages(s.pages)}</span></p>`).join('')}`).join('');
  return `<div class="toc index" data-toc="1" data-levels="2" data-label="${INDEX}" contenteditable="false"><p class="toc-title">${escapeHtml(t('index.title'))}</p>${rows || `<p class="toc-empty">${escapeHtml(t('index.empty'))}</p>`}</div>`;
}

/** Insert → Mark index entry…: the selected text (or what is typed) becomes an index entry here. */
async function markIndexEntry() {
  if (!onDoc()) return;
  rememberRange();
  const range = lastRange?.cloneRange() ?? null;
  const selected = range ? range.toString().trim().replace(/\s+/g, ' ').slice(0, 80) : '';
  const values = await formDialog({ title: t('cmd.markIndex'), icon: 'indexMark', note: t('index.markNote'), fields: [
    { id: 'entry', label: t('index.entry'), icon: 'tag', type: 'text', value: selected, autofocus: true },
    { id: 'sub', label: t('index.sub'), icon: 'caretRight', type: 'text', value: '' },
  ] });
  const clean = (s) => String(s ?? '').replace(/[:"<>&]/g, ' ').replace(/\s+/g, ' ').trim();
  const entry = clean(values?.entry);
  if (!entry) return;
  const sub = clean(values.sub);
  if (range) { range.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(range); }
  const mark = document.createElement('span');
  mark.className = 'field';
  mark.contentEditable = 'false';
  mark.dataset.field = `xe:${entry}${sub ? `:${sub}` : ''}`;
  edit('indexEntry', () => fmt.insertNode(mark));
  updateTocs(view());
}

/** Insert → Index: the index of the marked entries at the caret. */
function insertIndex() {
  edit('index', (rootEl) => { fmt.insertBlockHtml(rootEl, indexHtml(view())); });
  updateTocs(view());
}

const BIBLIOGRAPHY = ':bibliography';
const CITATION_STYLES = ['apa', 'mla', 'chicago', 'ieee'];

/** The bibliography block (its entries come from the core: refreshCitations). */
function bibliographyHtml(entries = []) {
  return `<div class="toc bibliography" data-toc="1" data-levels="1" data-label="${BIBLIOGRAPHY}" contenteditable="false"><p class="toc-title">${escapeHtml(t('cite.bibliography'))}</p>${entries.length ? entries.map((e) => `<p class="bib">${escapeHtml(e)}</p>`).join('') : `<p class="toc-empty">${escapeHtml(t('cite.noCitations'))}</p>`}</div>`;
}

/**
 * Every citation's text and the bibliography again, in the document's citation style (the core
 * writes them: the same text the DOCX layout and the exports get). → whether anything changed.
 */
async function refreshCitations(v, doc = activeDoc()) {
  if (!v || !doc) return false;
  const fields = [...v.body.querySelectorAll('.field[data-field^="cite:"]')];
  const bibs = [...v.body.querySelectorAll(`.toc[data-label="${BIBLIOGRAPHY}"]`)];
  if (!fields.length && !bibs.length) return false;
  const answer = await native.core('citations', { sources: doc.model.sources ?? [], style: doc.model.citationStyle || 'apa', fields: fields.map((f) => f.dataset.field) });
  let changed = false;
  fields.forEach((field, i) => {
    const text = answer.texts[i] || `(${field.dataset.field.slice(5).split(':')[0]}?)`;
    if (field.isConnected && field.textContent !== text) { field.textContent = text; changed = true; }
  });
  const holder = document.createElement('div');
  holder.innerHTML = bibliographyHtml(answer.bibliography);
  for (const bib of bibs) {
    bib.classList.add('bibliography');
    if (bib.isConnected && bib.innerHTML !== holder.firstElementChild.innerHTML) { bib.innerHTML = holder.firstElementChild.innerHTML; changed = true; }
  }
  if (changed) v.layout();
  return changed;
}

/** References → Manage sources…: the books, articles and pages the document cites. */
async function manageSources() {
  const doc = activeDoc();
  if (!doc) return null;
  const params = { sources: doc.model.sources ?? [] };
  const result = useWindows() ? await runInWindow('sources', params, { title: t('sources.dialog'), width: 760, height: 520 }) : await renderSourcesDialog(params);
  if (!result) return null;
  changeModel('sources', (m) => { m.sources = result.sources; });
  if (await refreshCitations(doc.view)) commit('sources', { merge: true });
  return result.sources;
}

/** References → Insert citation…: a citation of one source (and pages) at the caret. */
async function insertCitation() {
  if (!onDoc()) return;
  rememberRange();
  const range = lastRange?.cloneRange() ?? null;
  let sources = activeDoc().model.sources ?? [];
  if (!sources.length) {
    notify('info', t('cite.addFirst'));
    sources = (await manageSources()) ?? [];
    if (!sources.length) return;
  }
  const values = await formDialog({ title: t('cmd.citation'), icon: 'citation', fields: [
    { id: 'tag', label: t('cite.source'), icon: 'sources', type: 'select', value: sources[sources.length - 1].tag, options: sources.map((s) => [s.tag, `${sourceLabel(s)} [${s.tag}]`]) },
    { id: 'pages', label: t('cite.pages'), icon: 'pageNumber', type: 'text', value: '' },
  ] });
  if (!values?.tag) return;
  const pages = String(values.pages ?? '').replace(/[:"<>&]/g, ' ').replace(/\s+/g, ' ').trim();
  if (range) { range.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(range); }
  const field = document.createElement('span');
  field.className = 'field';
  field.contentEditable = 'false';
  field.dataset.field = `cite:${values.tag}${pages ? `:${pages}` : ''}`;
  field.textContent = `(${values.tag})`;
  edit('citation', () => fmt.insertNode(field));
  if (await refreshCitations(view())) commit('citation', { merge: true });
}

/** References → Bibliography: the list of the cited sources at the caret. */
async function insertBibliography() {
  edit('bibliography', (rootEl) => { fmt.insertBlockHtml(rootEl, bibliographyHtml()); });
  if (await refreshCitations(view())) commit('bibliography', { merge: true });
}

/** References → Style: how citations and the bibliography are written (APA, MLA, Chicago, IEEE). */
async function setCitationStyle(style) {
  const doc = activeDoc();
  if (!doc || (doc.model.citationStyle || 'apa') === style) return;
  changeModel('citationStyle', (m) => { m.citationStyle = style; });
  if (await refreshCitations(doc.view)) commit('citationStyle', { merge: true });
}

/** A table of contents (headings to `levels`) or, with a label, a table of figures. */
function tocHtml(v, levels = 3, label = '', opts = {}) {
  if (label === INDEX) return indexHtml(v);
  if (label === AUTHORITIES) return word.api.authoritiesHtml(v);
  // A table of contents with its options (levels from, styles, TC fields …: wordgap.js); captions of one label.
  const entries = label ? captionsOf(v, label).map((el) => ({ el, level: 1 })) : gap.api.tocEntries(v, levels, opts, OUTLINE, outlineLevel);
  let n = 0;
  for (const { el: h } of entries) {
    if (!h.id) { while (v.body.querySelector(`#h-${n}`)) n += 1; h.id = `h-${n}`; }
  }
  const pageOf = (el) => v.pageLabel(v.pageOf(el));
  const rows = entries.map(({ el: h, level, text }) => {
    const words = escapeHtml(text ?? `${h.dataset.hnum ? `${h.dataset.hnum} ` : ''}${h.textContent.trim()}`);
    return `<p class="l${level}">${opts.noLinks ? `<span class="toc-text" data-target="${escapeHtml(h.id)}">${words}</span>` : `<a href="#${escapeHtml(h.id)}">${words}</a>`}${opts.noPages ? '' : `<span class="toc-page${opts.noRight ? ' toc-near' : ''}">${v.view === 'print' ? pageOf(h) : ''}</span>`}</p>`;
  }).join('');
  const labelAttr = label ? ` data-label="${escapeHtml(label)}"` : '';
  return `<div class="toc" data-toc="1" data-levels="${levels}"${labelAttr}${label ? '' : gap.api.tocAttrs(opts)} data-leader="${escapeHtml(state.settings.tocLeader)}" contenteditable="false"><p class="toc-title">${escapeHtml(label ? t('figures.titleOf', { label }) : t('toc.title'))}</p>${rows || `<p class="toc-empty">${escapeHtml(label ? t('figures.empty', { label }) : t('toc.empty'))}</p>`}</div>`;
}

const CAPTION_LABELS = ['figure', 'table', 'equation'];

/**
 * Insert → Caption…: a numbered caption paragraph after the caret's paragraph (or table, picture).
 * `target` (the context menu's): the table, picture, shape or equation it is for, wherever the caret is.
 */
async function insertCaption(target = null) {
  if (!onDoc()) return;
  rememberRange();
  const range = lastRange?.cloneRange() ?? null;
  const inTable = range && tables.caretCell(fmt.editableRoot(range.startContainer) ?? view().body);
  const of = target ?? state.object;
  const kind = of?.matches?.('table') || (!target && inTable) ? 'table' : of?.matches?.('.math') ? 'equation' : 'figure';
  const values = await formDialog({ title: t('cmd.caption'), icon: 'caption', fields: [
    { id: 'label', label: t('caption.label'), icon: 'tag', type: 'select', value: t(`caption.${kind}`), options: CAPTION_LABELS.map((id) => [t(`caption.${id}`), t(`caption.${id}`)]) },
    { id: 'text', label: t('caption.text'), icon: 'textTool', type: 'text', value: '', autofocus: true },
  ] });
  if (!values) return;
  const label = String(values.label).replace(/[:"<>&]/g, '').trim() || t('caption.figure');
  if (range) { getSelection().removeAllRanges(); getSelection().addRange(range); }
  const html = `<p class="caption">${escapeHtml(label)} <span class="field" data-field="seq:${escapeHtml(label)}" contenteditable="false">1</span>${values.text ? `: ${escapeHtml(values.text)}` : ''}</p>`;
  edit('caption', (r) => {
    // Under the table, picture, shape or equation it is for: after the table, or after its paragraph.
    if (target?.isConnected) {
      const after = target.matches('table') ? target : target.closest('p, li, h1, h2, h3, h4, h5, h6, div.caption') ?? target;
      after.insertAdjacentHTML('afterend', html);
      return;
    }
    // After the table the caret is in, else after its paragraph.
    const cell = tables.caretCell(r);
    const table = cell?.closest('table');
    if (table) { table.insertAdjacentHTML('afterend', html); return; }
    fmt.insertBlockHtml(r, html);
  });
  renumberCaptions(view());
  updateTocs(view());
}

/** Insert → Table of figures…: the captions of one label, with their pages. */
async function insertFigureList() {
  if (!onDoc()) return;
  rememberRange();
  const range = lastRange?.cloneRange() ?? null;
  const found = [...new Set([...view().body.querySelectorAll('.field[data-field^="seq:"]')].map((f) => f.dataset.field.split(':')[1]))];
  const labels = [...new Set([...found, ...CAPTION_LABELS.map((id) => t(`caption.${id}`))])];
  const values = await formDialog({ title: t('cmd.figureList'), icon: 'figureList', fields: [
    { id: 'label', label: t('caption.label'), icon: 'tag', type: 'select', value: labels[0], options: labels.map((l) => [l, l]) },
  ] });
  if (!values) return;
  if (range) { getSelection().removeAllRanges(); getSelection().addRange(range); }
  renumberCaptions(view());
  edit('figureList', (rootEl) => { fmt.insertBlockHtml(rootEl, tocHtml(view(), 3, values.label)); });
  updateTocs(view());
}

function insertToc() {
  edit('toc', (rootEl) => { fmt.insertBlockHtml(rootEl, tocHtml(view())); });
  updateTocs(view());
}

/** References → Custom table of contents…: the levels from and to, page numbers and where, the
 *  leader, links, TC fields, styles. With the caret in a table of contents it changes that one. */
async function customToc(anchor, given) {
  const v = view();
  if (!v) return false;
  const at = getSelection().rangeCount ? getSelection().getRangeAt(0).startContainer : null;
  const old = (at?.nodeType === 1 ? at : at?.parentElement)?.closest?.('.toc[data-toc]:not([data-label])') ?? null;
  const range = getSelection().rangeCount ? getSelection().getRangeAt(0).cloneRange() : null;
  const now = { levels: Number(old?.dataset.levels) || 3, ...gap.api.tocOpts(old) };
  const values = given ?? await formDialog({ title: t('cmd.tocCustom'), icon: 'tocCustom', fields: [
    { id: 'from', label: t('tocx.from'), icon: 'outline', type: 'number', value: now.from ?? 1, min: 1, max: 9 },
    { id: 'levels', label: t('tocx.levels'), icon: 'outline', type: 'number', value: now.levels, min: 1, max: 9 },
    { id: 'pages', label: t('tocx.pages'), icon: 'pageNumber', type: 'checkbox', value: !now.noPages },
    { id: 'right', label: t('tocx.right'), icon: 'alignRight', type: 'checkbox', value: !now.noRight },
    { id: 'leader', label: t('tocx.leader'), icon: 'tocUpdate', type: 'select', value: now.leader ?? '', options: ['', 'dots', 'dashes', 'line', 'none'].map((l) => [l, t(`tocx.leader.${l || 'usual'}`)]) },
    { id: 'links', label: t('tocx.links'), icon: 'link', type: 'checkbox', value: !now.noLinks },
    { id: 'outline', label: t('tocx.outline'), icon: 'outline', type: 'checkbox', value: !now.noOutline },
    { id: 'tc', label: t('tocx.tc'), icon: 'tocMark', type: 'checkbox', value: Boolean(now.tc) },
    { id: 'styles', label: t('tocx.styles'), icon: 'styles', value: now.styles ?? '', placeholder: 'quote,2;Note,3' },
  ] });
  if (!values) return false;
  const opts = {
    from: Math.min(9, Math.max(1, Number(values.from) || 1)), noPages: values.pages === false, noRight: values.right === false,
    leader: values.leader || '', noLinks: values.links === false, noOutline: values.outline === false, tc: Boolean(values.tc), styles: String(values.styles ?? '').trim(),
  };
  const levels = Math.max(opts.from, Math.min(9, Number(values.levels) || 3));
  if (range && !given) { getSelection().removeAllRanges(); getSelection().addRange(range); }
  const ok = edit('tocCustom', (rootEl) => {
    const html = tocHtml(v, levels, '', opts);
    if (old?.isConnected) { const holder = document.createElement('div'); holder.innerHTML = html; old.replaceWith(holder.firstElementChild); } else fmt.insertBlockHtml(rootEl, html);
  });
  updateTocs(v);
  return ok !== false;
}

/** References → Mark entry: a TC field for the table of contents, of the selected words or given text. */
async function markTocEntry(anchor, given) {
  if (!view()) return false;
  const picked = getSelection().toString().trim();
  const values = given ?? await formDialog({ title: t('cmd.tocMark'), icon: 'tocMark', fields: [
    { id: 'text', label: t('tocx.entry'), icon: 'textTool', value: picked, autofocus: true },
    { id: 'level', label: t('tocx.level'), icon: 'outline', type: 'number', value: 1, min: 1, max: 9 },
  ] });
  const text = String(values?.text ?? '').trim().replace(/"/g, "'");
  if (!text) return false;
  const level = Math.min(9, Math.max(1, Number(values.level) || 1));
  const sel = getSelection();
  if (sel.rangeCount && !sel.isCollapsed) sel.collapseToEnd();
  const ok = edit('tocMark', () => fmt.insertHtml(`<span class="field tc-field" data-field="fld:TC &quot;${escapeHtml(text)}&quot; \\l ${level}" contenteditable="false"></span>&#8203;`));
  updateTocs(view());
  return ok !== false;
}

/** After the pages are laid out again: the caption numbers and every list follow the document. */
let tocTimer = 0;
function refreshTocsSoon(doc) {
  clearTimeout(tocTimer);
  tocTimer = setTimeout(() => {
    if (doc !== activeDoc() || !doc.view.body.querySelector('.toc[data-toc], .field[data-field^="seq:"]')) return;
    renumberCaptions(doc.view);
    updateTocs(doc.view);
  }, 250);
}

/** Every table of contents again (headings and page numbers). */
function updateTocs(v) {
  if (!v) return false;
  // The bibliography is the core's (refreshCitations).
  const tocs = [...v.body.querySelectorAll('.toc[data-toc]')].filter((toc) => toc.dataset.label !== BIBLIOGRAPHY);
  for (const toc of tocs) {
    const leader = toc.dataset.tocLeader || state.settings.tocLeader;
    if (toc.dataset.leader !== leader) toc.dataset.leader = leader;
    const holder = document.createElement('div');
    holder.innerHTML = tocHtml(v, Number(toc.dataset.levels) || 3, toc.dataset.label ?? '', gap.api.tocOpts(toc));
    if (toc.innerHTML !== holder.firstElementChild.innerHTML) toc.innerHTML = holder.firstElementChild.innerHTML;
  }
  return tocs.length > 0;
}

/** Insert → Symbol: the Symbol window; what it returns goes in at the caret. */
async function insertSymbols() {
  if (!onDoc()) return;
  rememberRange();
  // The dialog takes the focus (and the selection): the caret's place is kept and put back.
  const saved = lastRange?.cloneRange() ?? null;
  const text = await openSymbols();
  if (!text) return;
  if (saved && view()?.el.contains(saved.startContainer)) {
    (fmt.editableRoot(saved.startContainer) ?? view().body).focus({ preventScroll: true });
    getSelection().removeAllRanges();
    getSelection().addRange(saved);
    rememberRange();
  }
  edit('symbol', () => fmt.insertText(text));
}

const SWATCHES = ['#000000', '#404040', '#7f7f7f', '#bfbfbf', '#ffffff', '#c00000', '#ff0000', '#ffc000', '#ffff00', '#92d050', '#00b050', '#00b0f0', '#0070c0', '#002060', '#7030a0', '#1f3864', '#2f5496', '#c55a11', '#538135', '#bf8f00'];
const HIGHLIGHTS = ['#ffff00', '#00ff00', '#00ffff', '#ff00ff', '#ff9999', '#ffc000', '#b4c6e7', '#d9d9d9'];
function colorMenu(anchor, kind) {
  const list = kind === 'highlight' ? HIGHLIGHTS : SWATCHES;
  const apply = (color) => {
    if (kind === 'highlight') state.lastHighlight = color; else if (kind === 'color') state.lastColor = color;
    if (kind === 'highlight') edit('highlight', () => fmt.setHighlight(color));
    else if (kind === 'shading') edit('shading', (r) => fmt.setShading(r, color));
    else edit('color', () => fmt.setColor(color));
  };
  const items = list.map((color) => ({ label: color, flag: `<span class="menu-swatch" style="background:${color}"></span>`, run: () => apply(color) }));
  const none = kind === 'color' ? { label: t('color.automatic'), icon: 'clear', run: () => apply('#000000') } : { label: t('color.none'), icon: 'clear', run: () => apply('') };
  showMenu([none, 'sep', ...items, 'sep', ...eyedropperItem((color) => apply(color)), { label: t('color.custom'), icon: 'palette', run: () => pickColor((color) => apply(color)) }], anchor);
}

/** The system colour chooser. */
function pickColor(done, initial = '#2f5496') {
  const input = document.createElement('input');
  input.type = 'color';
  input.value = initial;
  input.className = 'native-hidden';
  document.body.append(input);
  input.addEventListener('change', () => { done(input.value); input.remove(); });
  input.addEventListener('cancel', () => input.remove());
  input.click();
}

// ───────────────────────── find and replace

function findRoots() {
  const v = view();
  return v ? [v.body, v.notes] : [];
}

function runFind(select = true) {
  const f = state.find;
  f.matches = f.query ? finder.findAll(findRoots(), f.query, f) : [];
  if (f.index >= f.matches.length) f.index = f.matches.length - 1;
  if (select && f.matches.length && f.index < 0) f.index = 0;
  finder.showMatches(f.matches, f.index);
  if (select && f.matches[f.index]) revealRange(f.matches[f.index]);
  renderLeftPanel();
}

function revealRange(range) {
  const el = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
  view()?.reveal(el);
  finder.selectMatch(range);
  rememberRange();
}

function findStep(dir) {
  const f = state.find;
  if (!f.matches.length) { runFind(true); return; }
  f.index = (f.index + dir + f.matches.length) % f.matches.length;
  finder.showMatches(f.matches, f.index);
  revealRange(f.matches[f.index]);
  renderLeftPanel();
}

function replaceOne() {
  const f = state.find;
  const range = f.matches[f.index];
  if (!range) { runFind(true); return; }
  edit('replace', () => { finder.replaceRange(range, f.replace, f); });
  runFind(true);
}

function replaceAllMatches() {
  const f = state.find;
  let n = 0;
  edit('replaceAll', () => { n = finder.replaceAll(findRoots(), f.query, f.replace, f); return n > 0; });
  notify(n ? 'success' : 'info', t('find.replaced', { n }));
  runFind(false);
}

function openFind(replace = false) {
  if (!onDoc()) return;
  const sel = getSelection();
  const text = sel.rangeCount && view().el.contains(sel.anchorNode) ? sel.toString() : '';
  if (text && !text.includes('\n') && text.length < 200) state.find.query = text;
  updateSettings({ leftOpen: true, leftTab: 'find' }, { quiet: true });
  renderLeftPanel();
  requestAnimationFrame(() => {
    const input = root.querySelector(replace ? '[data-find="replace"]' : '[data-find="query"]');
    input?.focus();
    input?.select();
  });
  if (state.find.query) runFind(false);
}

// ───────────────────────── format painter, statistics, zoom

function copyFormat() {
  const marks = fmt.currentMarks();
  state.painter = marks;
  root.classList.add('painting');
  notify('info', t('notice.painter'));
}

function pasteFormat() {
  const m = state.painter;
  state.painter = null;
  root.classList.remove('painting');
  if (!m) return;
  edit('formatPainter', (rootEl) => {
    document.execCommand('removeFormat');
    for (const [key, command] of [['bold', 'bold'], ['italic', 'italic'], ['underline', 'underline'], ['strike', 'strikeThrough'], ['sup', 'superscript'], ['sub', 'subscript']]) if (m[key]) fmt.toggleMark(command);
    if (m.color && m.color !== '#000000') fmt.setColor(m.color);
    if (m.highlight) fmt.setHighlight(m.highlight);
    if (m.font) fmt.setFont(m.font);
    if (m.size) fmt.setFontSize(rootEl, m.size);
  });
}

async function showStats() {
  const doc = activeDoc();
  if (!doc) return;
  const model = await modelOf(doc);
  const s = await native.core('stats', { doc: model });
  const rows = [
    [t('stats.pages'), doc.view.pages],
    [t('stats.words'), s.words],
    [t('stats.characters'), s.characters],
    [t('stats.charactersNoSpaces'), s.charactersNoSpaces],
    [t('stats.paragraphs'), s.paragraphs],
    [t('stats.sentences'), s.sentences],
    [t('stats.headings'), s.headings],
    [t('stats.tables'), s.tables],
    [t('stats.images'), s.images],
    [t('stats.reading'), t('stats.minutes', { n: s.readingMinutes })],
  ];
  await alertDialog({ title: t('cmd.wordCount'), message: doc.name, detail: rows.map(([k, v]) => `${k}: ${Number(v).toLocaleString?.() ?? v}`).join('\n'), icon: 'wordCount' });
}

const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
function setZoom(zoom) {
  updateSettings({ zoom: Math.round(Math.min(4, Math.max(0.25, zoom)) * 100) / 100 }, { quiet: true });
  renderRuler();
  renderZoom();
}
const zoomStep = (dir) => setZoom(dir > 0 ? ZOOMS.find((z) => z > state.settings.zoom + 0.001) ?? 4 : [...ZOOMS].reverse().find((z) => z < state.settings.zoom - 0.001) ?? 0.25);
function fitWidth() {
  const v = view();
  if (!v) return;
  const fit = () => uiZoom() * (v.el.clientWidth - 40) / (v.view === 'web' ? 900 : (v.stackWidth || v.pageSize().width));
  setZoom(fit());
  // Zooming can show or hide the scroll bar, which changes the width to fit.
  if (Math.abs(fit() - state.settings.zoom) > 0.005) setZoom(fit());
}
function fitPage() {
  const v = view();
  if (!v) return;
  const p = v.pageSize();
  setZoom(uiZoom() * Math.min((v.el.clientWidth - 40) / (v.stackWidth || p.width), (v.el.clientHeight - 30) / p.height));
}

/**
 * The printed page has no layout of its own for tabs: each tab takes the width it has on screen
 * (same order in the body; leaders too), as long as the two agree on how many there are.
 */
function withTabWidths(html, v) {
  const spans = [...v.body.querySelectorAll('span[data-tab]')];
  const mark = '<span data-tab="1" class="tab">\t</span>';
  const pieces = html.split(mark);
  if (pieces.length - 1 !== spans.length) return html;
  const leader = { dot: 'radial-gradient(circle, currentColor 0.7px, transparent 1px) 0 calc(100% - 0.3em) / 4px 4px repeat-x', hyphen: 'linear-gradient(90deg, currentColor 55%, transparent 0) 0 calc(100% - 0.5em) / 6px 1px repeat-x', underscore: 'linear-gradient(currentColor, currentColor) 0 calc(100% - 0.2em) / 100% 1px no-repeat' };
  return pieces.reduce((out, piece, i) => {
    if (i === 0) return piece;
    const span = spans[i - 1];
    const bg = leader[span.getAttribute('data-leader')];
    return `${out}<span data-tab="1" class="tab" style="display:inline-block;overflow:hidden;white-space:pre;vertical-align:baseline;width:${parseFloat(span.style.width) || 0}px${bg ? `;background:${bg}` : ''}">\t</span>${piece}`;
  });
}

/** The leader and page numbers of a list, for the printed page (the editor's editor.css rules). */
const TOC_PRINT_CSS = `.toc { margin: 0 0 12pt; } .toc p { margin: 0 0 3pt; display: flex; gap: 6pt; break-inside: avoid; }
.toc p > a { color: inherit; text-decoration: none; flex: none; max-width: 85%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.toc p > .toc-text, .toc p > .index-term { flex: none; max-width: 85%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.toc .toc-page.toc-near { flex: none; } .toc .toc-page.toc-near::before { display: none; } [data-field^="fld:TC "], .tc-field { display: none; }
.toc .toc-title { font-size: 14pt; font-weight: 600; color: #1f3864; margin-bottom: 6pt; display: block; }
.toc .toc-empty { color: #9aa0a6; font-style: italic; } .toc .l1 { font-weight: 600; } .toc.index .l1 { font-weight: 400; }
.toc .toc-page { flex: 1; display: flex; align-items: baseline; justify-content: flex-end; white-space: nowrap; }
.toc .toc-page::before { content: ''; flex: 1; min-width: 12pt; margin: 0 4pt; border-bottom: 1.5px dotted #8a9099; transform: translateY(-0.3em); }
.toc[data-leader="dashes"] .toc-page::before { border-bottom-style: dashed; border-bottom-width: 1px; }
.toc[data-leader="line"] .toc-page::before { border-bottom-style: solid; border-bottom-width: 1px; }
.toc[data-leader="none"] .toc-page::before { border-bottom-color: transparent; }`;

/** The page with the editor's tables of contents, lists and index in place of the core's (which have no page numbers). */
function withEditorTocs(html, v) {
  updateTocs(v);
  const mine = [...v.body.querySelectorAll('.toc[data-toc]')];
  if (!mine.length) return html;
  const page = new DOMParser().parseFromString(html, 'text/html');
  const theirs = [...page.querySelectorAll('.toc[data-toc]')];
  if (theirs.length !== mine.length) return html;
  theirs.forEach((toc, i) => {
    const copy = mine[i].cloneNode(true);
    copy.removeAttribute('contenteditable');
    toc.replaceWith(page.importNode(copy, true));
  });
  const style = page.createElement('style');
  style.textContent = TOC_PRINT_CSS;
  page.head.appendChild(style);
  return `<!doctype html>${page.documentElement.outerHTML}`;
}

/** Vertical writing and manuscript paper: the pages made here (editor/paged.js), as the print window gets them (an ordinary page: as the editor shows it). */
async function pagedContent(html, model, title) {
  if (!model.page?.vertical && !model.page?.manuscript) return printContent({ name: title }, objects.api.forPaper(model));
  const parts = await native.core('toEditor', { doc: model });
  const start = model.page.startNumber || 1;
  let pages = 1;
  const part = (i, kind) => {
    const cap = kind === 'header' ? 'Header' : 'Footer';
    const id = i === 0 && model.differentFirst ? `first${cap}` : model.differentOddEven && (start + i) % 2 === 0 ? `even${cap}` : kind;
    return (parts[id] ?? '').replace(/(<span[^>]*data-field="(\w+)"[^>]*>)[\s\S]*?(<\/span>)/g, (m, open, field, close) => `${open}${escapeHtml(fieldText(field, { page: start + i, pages: pages + start - 1, doc: model, name: title }))}${close}`);
  };
  const made = await pagedHtml(html, model.page, { part, counted: (n) => { pages = n; } });
  return made ? { kind: 'document', html: made.html, title, page: made.page } : null;
}

const printContent = async (doc, model) => printedPages(model ?? objects.api.forPaper(await modelOf(doc)), { core: native.core, settings: state.settings, name: doc.name, refresh: (v) => updateTocs(v), css: objects.api.paperCss() });

async function printDocument() {
  const doc = activeDoc();
  if (!doc) return;
  const model = objects.api.forPaper(await modelOf(doc));
  // As the editor shows its pages: sections, headers, footers, page numbers, borders, the lot.
  if (!model.page?.vertical && !model.page?.manuscript) {
    await openPrint(await printContent(doc, model));
    return;
  }
  // Vertical writing and manuscript paper. The whole page with the document's own styles (headings, fonts, page colour), not the bare body.
  const full = new TextDecoder().decode(native.fromBase64(await native.core('export', { doc: model, format: 'html' })));
  // On paper the text fills the printable area: no reading column, no page margins of its own.
  const html = withEditorTocs(withTabWidths(full, doc.view), doc.view).replace(/<\/head>/i, () => `<style data-print-doc>body { max-width: none !important; margin: 0 !important; padding: 0 !important; } hr.page-break { break-after: page; border: 0; margin: 0; }\n${objects.api.paperCss()}</style></head>`);
  const pg = model.page ?? {};
  const paged = await pagedContent(html, model, doc.name);
  if (paged) { await openPrint(paged); return; }
  // The document's own page setup (mm), which the print window uses unless told otherwise.
  const page = { width: pg.width || 210, height: pg.height || 297, margins: [pg.marginTop ?? 25.4, pg.marginRight ?? 25.4, pg.marginBottom ?? 25.4, pg.marginLeft ?? 25.4] };
  await openPrint({ kind: 'document', html: coverOnPaper(html, { ...model.page, width: page.width, height: page.height, marginTop: page.margins[0], marginRight: page.margins[1], marginBottom: page.margins[2], marginLeft: page.margins[3] }), title: doc.name, page });
}

// ───────────────────────── page setup (the inspector and the menus change the model)

/**
 * The page setup of the section that holds the caret: the document's own (doc.model.page) for the
 * last section, a copy of the section break's for the others (changeModel writes it back).
 */
function sectionPage(doc = activeDoc()) {
  const hr = doc?.view.sectionBreak(doc.view.caretSection());
  if (!hr) return doc?.model.page;
  // (What a setup does not name it does not have: the document's own columns, borders … are not the section's.)
  const { x, manuscript, vertical, continuous, columnLine, ...base } = doc.model.page;
  try { return { ...base, ...JSON.parse(hr.dataset.section || '{}') }; } catch { return base; }
}

/** Format → Styles → Modify style…: changes the look of the caret paragraph's style everywhere. */
async function modifyStyleDialog() {
  const doc = activeDoc();
  const r = editorRoot();
  if (!doc || !r) return;
  rememberRange();
  const id = fmt.blockStyle(fmt.selectedBlocks(r)[0]);
  const spec = specOf(doc.model, id);
  const tri = (v) => (v == null ? '' : v ? 'on' : 'off');
  const TRI = [['', t('styleEdit.asIs')], ['on', t('styleEdit.on')], ['off', t('styleEdit.off')]];
  const values = await formDialog({
    title: t('styleEdit.title', { name: styleName(doc.model, id) }), icon: 'styles', width: 520, note: t('styleEdit.note'),
    fields: [
      { id: 'font', label: t('insp.font'), icon: 'font', type: 'select', value: spec.font, options: [['', t('styleEdit.asIs')], ...fontList().map((f) => [f, f])] },
      { id: 'size', label: t('insp.fontSize'), icon: 'fontUp', type: 'number', value: spec.size || '', min: 0, max: 400, step: 0.5, unit: 'pt', placeholder: t('styleEdit.asIs') },
      { id: 'color', label: t('insp.color'), icon: 'textColor', type: 'text', value: spec.color, placeholder: '#1f3864' },
      { id: 'bold', label: t('cmd.bold'), icon: 'bold', type: 'select', value: tri(spec.bold), options: TRI },
      { id: 'italic', label: t('cmd.italic'), icon: 'italic', type: 'select', value: tri(spec.italic), options: TRI },
      { id: 'underline', label: t('cmd.underline'), icon: 'underline', type: 'select', value: tri(spec.underline), options: TRI },
      { id: 'align', label: t('insp.align'), icon: 'textAlignLeft', type: 'select', value: spec.align, options: [['', t('styleEdit.asIs')], ['left', t('cmd.alignLeft')], ['center', t('cmd.alignCenter')], ['right', t('cmd.alignRight')], ['justify', t('cmd.alignJustify')]] },
      { id: 'spaceBefore', label: t('insp.spaceBefore'), icon: 'paraSpacing', type: 'text', value: spec.spaceBefore ?? '', placeholder: t('styleEdit.asIsPt') },
      { id: 'spaceAfter', label: t('insp.spaceAfter'), icon: 'paraSpacing', type: 'text', value: spec.spaceAfter ?? '', placeholder: t('styleEdit.asIsPt') },
      { id: 'lineHeight', label: t('insp.lineSpacing'), icon: 'lineSpacing', type: 'text', value: spec.lineHeight ?? '', placeholder: t('styleEdit.asIs') },
      { id: 'lineRule', label: t('fx.lineRule'), icon: 'lineSpacing', type: 'select', value: spec.lineRule ?? '', options: [['', t('fx.rule.multiple')], ['em', t('fx.rule.em')]] },
      { id: 'reset', label: t('styleEdit.reset'), icon: 'refresh', type: 'checkbox', value: false },
    ],
  });
  if (!values) return;
  const num = (v) => (String(v ?? '').trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const triOf = (v) => (v === 'on' ? true : v === 'off' ? false : null);
  const color = String(values.color ?? '').trim();
  // (An own style keeps its name, what it builds on, its indents, background and border.)
  const { name, base, kind, next: after, indentLeft, indentFirst, shading, border } = spec;
  const kept = name ? { name, base, kind, next: after, ...(values.reset ? {} : { indentLeft, indentFirst, shading, border }) } : {};
  const next = values.reset ? (name ? { ...specOf({}, id), ...kept } : null) : {
    ...kept,
    font: values.font, size: Number(values.size) > 0 ? Number(values.size) : 0, color: /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : '',
    bold: triOf(values.bold), italic: triOf(values.italic), underline: triOf(values.underline), align: values.align,
    spaceBefore: num(values.spaceBefore), spaceAfter: num(values.spaceAfter), lineHeight: num(values.lineHeight), lineRule: values.lineRule === 'em' ? 'em' : '',
  };
  changeModel('style', (m) => setSpec(m, id, next));
  renderFormatState();
}

/** Format → Styles → Update style to match selection: the caret paragraph's look becomes its style's. */
function updateStyleToMatch() {
  const doc = activeDoc();
  const r = editorRoot();
  const block = r ? fmt.selectedBlocks(r)[0] : null;
  if (!doc || !block) return;
  const id = fmt.blockStyle(block);
  const now = specFromBlock(block, id);
  // The built-in look, measured on a paragraph of the same style without the document's changes.
  const probe = document.createElement(block.tagName);
  probe.className = block.className;
  probe.textContent = 'x';
  const sheet = doc.view.styleSheet;
  sheet.disabled = true;
  block.after(probe);
  const base = specFromBlock(probe, id);
  probe.remove();
  sheet.disabled = false;
  const near = (a, b, d) => a != null && b != null && Math.abs(a - b) <= d;
  const next = {
    font: now.font !== base.font ? now.font : '',
    size: near(now.size, base.size, 0.1) ? 0 : now.size,
    color: now.color !== base.color ? now.color : '',
    bold: now.bold !== base.bold ? now.bold : null,
    italic: now.italic !== base.italic ? now.italic : null,
    underline: now.underline !== base.underline ? now.underline : null,
    align: now.align !== base.align ? now.align : '',
    spaceBefore: near(now.spaceBefore, base.spaceBefore, 0.1) ? null : now.spaceBefore,
    spaceAfter: near(now.spaceAfter, base.spaceAfter, 0.1) ? null : now.spaceAfter,
    lineHeight: near(now.lineHeight, base.lineHeight, 0.02) && now.lineRule === base.lineRule ? null : now.lineHeight,
    lineRule: now.lineRule,
  };
  const was = specOf(doc.model, id);
  changeModel('style', (m) => setSpec(m, id, was.name ? { ...was, ...next } : next));
  notify('info', t('styleEdit.updated', { name: styleName(doc.model, id) }));
}

/** Review → Read aloud: the selection, or the document from the caret's paragraph on; again stops. */
let reader = null;
function readAloud() {
  if (reader) { stopReading(); return; }
  const v = view();
  if (!v) return;
  if (!globalThis.speechSynthesis || typeof SpeechSynthesisUtterance !== 'function') { notify('warning', t('read.unsupported')); return; }
  flushTyping();
  rememberRange();
  const range = lastRange && v.body.contains(lastRange.startContainer) ? lastRange : null;
  const selected = range && !range.collapsed ? range.toString().trim() : '';
  const items = selected ? [{ text: selected, block: null }] : blocksFrom(v.body, range?.startContainer ?? null).map((block) => ({ block }));
  if (!items.length) { notify('info', t('read.nothing')); return; }
  const doc = activeDoc();
  reader = speak(items, {
    lang: lang(),
    onBlock: (block) => { if (block && doc === activeDoc()) v.reveal?.(block); },
    onDone: () => { reader = null; renderToolbarState(); },
  });
  renderToolbarState();
}

function stopReading() {
  reader?.stop();
  reader = null;
  renderToolbarState();
}

/** Format → Tabs…: the tab stops of the selected paragraphs. */
async function tabsDialog() {
  const r = editorRoot();
  if (!r) return;
  rememberRange();
  const range = lastRange;
  const blocks = fmt.selectedBlocks(r);
  const params = { tabs: tabsOf(blocks[0]), unit: state.settings.unit };
  const tabs = useWindows() ? await runInWindow('tabs', params, { title: t('tabs.title'), width: 560, height: 420 }) : await renderTabsDialog(params);
  if (!tabs) return;
  if (range) { getSelection().removeAllRanges(); getSelection().addRange(range); }
  edit('tabs', () => { for (const block of blocks) if (block.isConnected) setTabsOf(block, tabs); });
  view().layout();
  renderRuler();
}

/**
 * A section break at the caret: the text after it starts a new section on a new page (or, continuous,
 * on the same page below it), with a page setup of its own (at first the same as this one's; change
 * it with the caret after the break).
 */
function insertSectionBreak(continuous = false, startsOn = '') {
  const doc = activeDoc();
  if (!doc) return;
  const section = doc.view.caretSection();
  const setup = structuredClone(sectionPage(doc));
  // The headers and footers the section has of its own stay with its first half; the second goes on with them.
  const own = section ? doc.view.ownParts(section) : {};
  if (Object.keys(own).length) setup.x = { ...(setup.x ?? {}), ownHtml: { ...own } };
  const page = JSON.stringify(setup);
  const goesOn = (s) => { const { ownHtml, restart, startsOn: was, ...x } = s.x ?? {}; return { ...s, x: { ...x, ...(startsOn ? { startsOn } : {}) }, continuous }; };
  // The setup the section after the break goes on with: the next break's, or the document's own.
  const after = doc.view.sectionBreak(section);
  edit('sectionBreak', (r) => {
    fmt.insertBlockHtml(r, `<hr class="${continuous ? '' : 'page-break '}section-break" data-section="${escapeHtml(page)}">`);
    if (after) {
      try { after.dataset.section = JSON.stringify(goesOn(JSON.parse(after.dataset.section || '{}'))); } catch { /* left as it was */ }
    } else { Object.assign(doc.model.page, goesOn(doc.model.page)); doc.view.parts.own = {}; }
  });
}

/** Changes the document's settings; `m.page` is the page setup of the caret's section. */
function changeModel(label, fn) {
  const doc = activeDoc();
  if (!doc || word.api.blocks(label)) return;
  flushTyping();
  const hr = doc.view.sectionBreak(doc.view.caretSection());
  if (hr) {
    const page = sectionPage(doc);
    fn(new Proxy(doc.model, {
      get: (target, key) => (key === 'page' ? page : target[key]),
      set: (target, key, value) => { if (key === 'page') Object.assign(page, value); else target[key] = value; return true; },
    }));
    // (The page setup of a linked file's own section is the file's.)
    if (word.api.master.inside()) { if (JSON.stringify(page) !== JSON.stringify(sectionPage(doc))) notify('info', t('master.locked')); } else hr.dataset.section = JSON.stringify(page);
  } else fn(doc.model);
  doc.view.applyLook();
  doc.view.layout();
  commit(label);
  renderRuler();
}

function setOrientation(landscape) {
  changeModel('orientation', (m) => {
    const { width, height } = m.page;
    if ((width > height) !== landscape) { m.page.width = height; m.page.height = width; }
  });
}

function setPaper(id) {
  const size = PAPERS[id];
  if (!size) return;
  changeModel('paper', (m) => {
    const landscape = m.page.width > m.page.height;
    m.page.width = landscape ? size[1] : size[0];
    m.page.height = landscape ? size[0] : size[1];
  });
}

const MARGIN_PRESETS = { normal: [25.4, 25.4, 25.4, 25.4], narrow: [12.7, 12.7, 12.7, 12.7], moderate: [25.4, 19.05, 25.4, 19.05], wide: [25.4, 50.8, 25.4, 50.8], mirrored: [25.4, 31.75, 25.4, 25.4] };
function setMargins(id) {
  const m = MARGIN_PRESETS[id];
  if (!m) return;
  changeModel('margins', (model) => { [model.page.marginTop, model.page.marginLeft, model.page.marginBottom, model.page.marginRight] = m; });
}

// ───────────────────────── commands

const has = () => onDoc();
const inTable = () => onDoc() && Boolean(tables.caretCell(fmt.editableRoot(lastRange?.startContainer) ?? view()?.body));
const C = (label, glyph, run, extra = {}) => ({ label, icon: glyph, run, ...extra });
const mark = (command, label, glyph, key) => C(label, glyph, () => edit(command, () => fmt.toggleMark(command)), { key, enabled: has, checked: () => onDoc() && fmt.markState(command) });

const commands = {
  // file
  new: C('cmd.new', 'fileNew', () => newDocument(), { key: 'Ctrl+N' }),
  open: C('cmd.open', 'folderOpen', () => openWithDialog(), { key: 'Ctrl+O' }),
  pasteNew: C('cmd.pasteNew', 'paste', () => pasteAsNew()),
  save: C('cmd.save', 'save', () => saveDocument(activeDoc()), { key: 'Ctrl+S', enabled: () => Boolean(activeDoc()) }),
  saveAs: C('cmd.saveAs', 'saveAs', () => saveDocument(activeDoc(), { as: true }), { key: 'Ctrl+Shift+S', enabled: () => Boolean(activeDoc()) }),
  saveAll: C('cmd.saveAll', 'saveAll', () => saveAll(), { enabled: () => state.docs.length > 0 }),
  exportDocx: C('cmd.exportDocx', 'wordFile', () => saveDocument(activeDoc(), { format: 'docx', copy: true }), { enabled: () => Boolean(activeDoc()) }),
  exportOdt: C('cmd.exportOdt', 'wordFile', () => saveDocument(activeDoc(), { format: 'odt', copy: true }), { enabled: () => Boolean(activeDoc()) }),
  exportHwpx: C('cmd.exportHwpx', 'wordFile', () => saveDocument(activeDoc(), { format: 'hwpx', copy: true }), { enabled: () => Boolean(view()) }),
  exportHwp: C('cmd.exportHwp', 'wordFile', () => saveDocument(activeDoc(), { format: 'hwp', copy: true }), { enabled: () => Boolean(view()) }),
  exportRtf: C('cmd.exportRtf', 'textFile', () => saveDocument(activeDoc(), { format: 'rtf', copy: true }), { enabled: () => Boolean(activeDoc()) }),
  exportHtml: C('cmd.exportHtml', 'htmlFile', () => saveDocument(activeDoc(), { format: 'html', copy: true }), { enabled: () => Boolean(activeDoc()) }),
  exportMd: C('cmd.exportMd', 'mdFile', () => saveDocument(activeDoc(), { format: 'md', copy: true }), { enabled: () => Boolean(activeDoc()) }),
  exportTxt: C('cmd.exportTxt', 'textFile', () => saveDocument(activeDoc(), { format: 'txt', copy: true }), { enabled: () => Boolean(activeDoc()) }),
  exportEpub: C('cmd.exportEpub', 'bookFile', () => saveDocument(activeDoc(), { format: 'epub', copy: true }), { enabled: () => Boolean(activeDoc()) }),
  exportDotx: C('cmd.exportDotx', 'template', () => saveDocument(activeDoc(), { format: 'dotx', copy: true }), { enabled: () => Boolean(activeDoc()) }),
  exportPdf: C('cmd.exportPdf', 'pdfExport', () => printDocument(), { enabled: () => Boolean(activeDoc()) }),
  print: C('cmd.print', 'print', () => printDocument(), { key: 'Ctrl+P', enabled: () => Boolean(activeDoc()) }),
  docProps: C('cmd.docProps', 'docProps', () => openPanel('right', 'document'), { enabled: has }),
  closeTab: C('cmd.closeTab', 'closeTab', () => closeDocument(), { key: 'Ctrl+W', enabled: () => Boolean(activeDoc()) }),
  closeAll: C('cmd.closeAll', 'closeAll', () => closeAll(), { enabled: () => state.docs.length > 0 }),
  home: C('cmd.home', 'home', () => (state.showStart ? showEditor() : showStartPage()), { checked: () => state.showStart }),
  exit: C('cmd.exit', 'exit', () => requestExit(), { key: 'Alt+F4' }),
  // edit
  undo: C('cmd.undo', 'undo', () => undo(), { key: 'Ctrl+Z', enabled: () => onDoc() && (activeDoc().history.canUndo() || Boolean(typingTimer)) }),
  redo: C('cmd.redo', 'redo', () => redo(), { key: 'Ctrl+Y', enabled: () => onDoc() && activeDoc().history.canRedo() }),
  cut: C('cmd.cut', 'cut', () => (copyObject(true) || (editorRoot(), document.execCommand('cut'))), { key: 'Ctrl+X', enabled: has }),
  copy: C('cmd.copy', 'copy', () => (copyObject(false) || (editorRoot(), document.execCommand('copy'))), { key: 'Ctrl+C', enabled: has }),
  paste: C('cmd.paste', 'paste', () => pasteFromClipboard(false), { key: 'Ctrl+V', enabled: has }),
  pasteText: C('cmd.pasteText', 'pasteText', () => pasteFromClipboard(true), { key: 'Ctrl+Shift+V', enabled: has }),
  selectAll: C('cmd.selectAll', 'selectAll', () => { const at = getSelection()?.anchorNode; const r = (at?.nodeType === 1 ? at : at?.parentElement)?.closest('.doc-body .bt, .doc-notes .bt, .sheet-part .bt') ?? editorRoot(); const range = document.createRange(); range.selectNodeContents(r); getSelection().removeAllRanges(); getSelection().addRange(range); }, { key: 'Ctrl+A', enabled: has }),
  find: C('cmd.find', 'search', () => openFind(false), { key: 'Ctrl+F', enabled: has }),
  replace: C('cmd.replace', 'replace', () => openFind(true), { key: 'Ctrl+H', enabled: has }),
  findNext: C('cmd.findNext', 'chevronDown', () => findStep(1), { key: 'F3', enabled: has }),
  findPrev: C('cmd.findPrev', 'chevronUp', () => findStep(-1), { key: 'Shift+F3', enabled: has }),
  goToPage: C('cmd.goToPage', 'goTo', () => goToPage(), { key: 'Ctrl+G', enabled: has }),
  formatPainter: C('cmd.formatPainter', 'formatPainter', () => (state.painter ? (state.painter = null, root.classList.remove('painting')) : copyFormat()), { key: 'Ctrl+Shift+C', enabled: has, checked: () => Boolean(state.painter) }),
  settings: C('cmd.settings', 'gear', () => openSettings(appApi), { key: 'Ctrl+,' }),
  // insert
  sectionBreak: C('cmd.sectionBreak', 'sectionBreak', () => insertSectionBreak(false), { enabled: () => onDoc() && view()?.view !== 'web' }),
  sectionBreakContinuous: C('cmd.sectionBreakContinuous', 'sectionContinuous', () => insertSectionBreak(true), { enabled: () => onDoc() && view()?.view !== 'web' }),
  pageBreak: C('cmd.pageBreak', 'pageBreak', () => edit('pageBreak', (r) => { fmt.insertBlockHtml(r, '<hr class="page-break">'); }), { key: 'Ctrl+Enter', enabled: has }),
  insertTable: C('cmd.insertTable', 'table', (anchor) => (anchor ? tableGridMenu(anchor) : insertTableDialog()), { enabled: has }),
  picture: C('cmd.picture', 'picture', () => insertPicture(), { enabled: has }),
  shapes: C('cmd.shapes', 'shapes', (anchor) => showMenu(shapeMenu(), anchor ?? toolbarAnchor('shapes')), { enabled: has }),
  textBox: C('cmd.textBox', 'textBoxIcon', () => insertShape('textbox'), { enabled: has }),
  equation: C('cmd.equation', 'equation', () => insertEquation(), { enabled: has }),
  // The equation editor on the selected equation (or a new one when none is selected).
  editEquation: C('cmd.editEquation', 'equationEdit', () => insertEquation(state.object?.classList?.contains('math') && state.object.isConnected ? state.object : null), { enabled: has }),
  symbol: C('cmd.symbol', 'symbol', () => insertSymbols(), { enabled: has }),
  link: C('cmd.link', 'link', () => insertLink(), { key: 'Ctrl+K', enabled: has }),
  unlink: C('cmd.unlink', 'unlink', () => edit('unlink', () => document.execCommand('unlink')), { enabled: has }),
  bookmark: C('cmd.bookmark', 'bookmark', () => insertBookmark(), { enabled: has }),
  crossRef: C('cmd.crossRef', 'crossRef', () => insertCrossReference(), { enabled: has }),
  footnote: C('cmd.footnote', 'footnote', () => insertFootnote(false), { key: 'Ctrl+Alt+F', enabled: has }),
  endnote: C('cmd.endnote', 'endnote', () => insertFootnote(true), { key: 'Ctrl+Alt+D', enabled: has }),
  toc: C('cmd.toc', 'toc', () => insertToc(), { enabled: has }),
  tocCustom: C('cmd.tocCustom', 'tocCustom', customToc, { enabled: has }),
  tocMark: C('cmd.tocMark', 'tocMark', markTocEntry, { key: 'Alt+Shift+O', enabled: has }),
  updateToc: C('cmd.updateToc', 'tocUpdate', async () => {
    flushTyping();
    renumberCaptions(view());
    const tocs = updateTocs(view());
    const cites = view().body.querySelector('.field[data-field^="cite:"], .toc[data-label="' + BIBLIOGRAPHY + '"]');
    if (!tocs && !cites) { notify('info', t('notice.noToc')); return; }
    await refreshCitations(view());
    commit('toc');
  }, { enabled: has }),
  manageSources: C('cmd.manageSources', 'sources', manageSources, { enabled: has }),
  citation: C('cmd.citation', 'citation', insertCitation, { enabled: has }),
  bibliography: C('cmd.bibliography', 'bibliography', insertBibliography, { enabled: has }),
  caption: C('cmd.caption', 'caption', () => insertCaption(), { enabled: has }),
  figureList: C('cmd.figureList', 'figureList', insertFigureList, { enabled: has }),
  markIndex: C('cmd.markIndex', 'indexMark', markIndexEntry, { key: 'Alt+Shift+X', enabled: has }),
  insertIndex: C('cmd.insertIndex', 'indexList', insertIndex, { enabled: has }),
  hrule: C('cmd.hrule', 'hrule', () => edit('rule', (r) => { fmt.insertBlockHtml(r, '<hr>'); }), { enabled: has }),
  pageNumber: C('cmd.pageNumber', 'pageNumber', () => (view()?.editingPart ? insertField('page') : pageNumbersInFooter(false)), { enabled: has }),
  pageNumberTotal: C('cmd.pageNumberTotal', 'pageNumber', () => pageNumbersInFooter(true), { enabled: has }),
  fieldPage: C('field.page', 'pageNumber', () => insertField('page'), { enabled: has }),
  fieldPages: C('field.pages', 'pagesPanel', () => insertField('pages'), { enabled: has }),
  fieldDate: C('field.date', 'calendar', () => insertField('date'), { key: 'Alt+Shift+D', enabled: has }),
  fieldTime: C('field.time', 'clock', () => insertField('time'), { key: 'Alt+Shift+T', enabled: has }),
  fieldTitle: C('field.title', 'docProps', () => insertField('title'), { enabled: has }),
  fieldAuthor: C('field.author', 'user', () => insertField('author'), { enabled: has }),
  fieldFile: C('field.filename', 'file', () => insertField('filename'), { enabled: has }),
  editHeader: C('cmd.editHeader', 'header', () => { const v = view(); v.editPart(v.currentPage(), v.partFor(v.currentPage(), 'header')); }, { enabled: () => onDoc() && state.settings.view === 'print' }),
  editFooter: C('cmd.editFooter', 'footer', () => { const v = view(); v.editPart(v.currentPage(), v.partFor(v.currentPage(), 'footer')); }, { enabled: () => onDoc() && state.settings.view === 'print' }),
  closeHeader: C('cmd.closeHeader', 'check', () => view()?.finishPartEdit(), { enabled: () => Boolean(view()?.editingPart) }),
  // format: characters
  bold: mark('bold', 'cmd.bold', 'bold', 'Ctrl+B'),
  italic: mark('italic', 'cmd.italic', 'italic', 'Ctrl+I'),
  underline: mark('underline', 'cmd.underline', 'underline', 'Ctrl+U'),
  strike: mark('strikeThrough', 'cmd.strike', 'strike', 'Ctrl+Shift+X'),
  superscript: mark('superscript', 'cmd.superscript', 'superscript', 'Ctrl+Shift+='),
  subscript: mark('subscript', 'cmd.subscript', 'subscript', 'Ctrl+='),
  tabs: C('cmd.tabs', 'tabStops', tabsDialog, { enabled: has }),
  modifyStyle: C('cmd.modifyStyle', 'styles', modifyStyleDialog, { enabled: has }),
  updateStyle: C('cmd.updateStyle', 'formatPainter', updateStyleToMatch, { enabled: has }),
  dropCap: C('cmd.dropCap', 'dropCap', () => edit('dropCap', (r) => fmt.setDropCap(r, fmt.currentDropCap(r) ? 0 : 3)), { enabled: has, checked: () => onDoc() && fmt.currentDropCap(editorRoot()) > 0 }),
  keepNext: C('cmd.keepNext', 'keepNext', () => edit('keep', (r) => fmt.setKeep(r, 'keepNext', !fmt.currentKeep(r, 'keepNext'))), { enabled: has, checked: () => onDoc() && fmt.currentKeep(editorRoot(), 'keepNext') }),
  hyphenate: C('cmd.hyphenate', 'hyphenate', () => changeModel('look', (m) => { m.look.hyphenate = !m.look.hyphenate; }), { enabled: () => Boolean(activeDoc()), checked: () => Boolean(activeDoc()?.model.look?.hyphenate) }),
  smallCaps: C('cmd.smallCaps', 'smallCaps', () => edit('smallCaps', (r) => fmt.styleSelection(r, 'font-variant', fmt.currentMarks().smallCaps ? 'normal' : 'small-caps')), { enabled: has, checked: () => onDoc() && fmt.currentMarks().smallCaps }),
  allCaps: C('cmd.allCaps', 'caseChange', () => edit('caps', (r) => fmt.styleSelection(r, 'text-transform', fmt.currentMarks().caps ? 'none' : 'uppercase')), { key: 'Ctrl+Shift+A', enabled: has, checked: () => onDoc() && fmt.currentMarks().caps }),
  caseUpper: C('case.upper', 'caseChange', () => edit('case', () => fmt.changeCase('upper')), { enabled: has }),
  caseLower: C('case.lower', 'caseChange', () => edit('case', () => fmt.changeCase('lower')), { enabled: has }),
  caseTitle: C('case.title', 'caseChange', () => edit('case', () => fmt.changeCase('title')), { enabled: has }),
  caseSentence: C('case.sentence', 'caseChange', () => edit('case', () => fmt.changeCase('sentence')), { enabled: has }),
  fontGrow: C('cmd.fontGrow', 'fontUp', () => edit('fontSize', (r) => fmt.growFont(r, 1)), { key: 'Ctrl+]', enabled: has }),
  fontShrink: C('cmd.fontShrink', 'fontDown', () => edit('fontSize', (r) => fmt.growFont(r, -1)), { key: 'Ctrl+[', enabled: has }),
  textColor: C('cmd.textColor', 'textColor', (anchor) => colorMenu(anchor ?? toolbarAnchor('textColor'), 'color'), { enabled: has }),
  highlight: C('cmd.highlight', 'highlight', (anchor) => colorMenu(anchor ?? toolbarAnchor('highlight'), 'highlight'), { enabled: has }),
  clearFormat: C('cmd.clearFormat', 'clearFormat', () => edit('clearFormat', (r) => fmt.clearFormatting(r)), { key: 'Ctrl+Space', enabled: has }),
  // format: paragraphs
  alignLeft: C('cmd.alignLeft', 'textAlignLeft', () => edit('align', (r) => fmt.setAlign(r, 'left')), { key: 'Ctrl+L', enabled: has, checked: () => onDoc() && currentAlign() === 'left' }),
  alignCenter: C('cmd.alignCenter', 'textAlignCenter', () => edit('align', (r) => fmt.setAlign(r, 'center')), { key: 'Ctrl+E', enabled: has, checked: () => onDoc() && currentAlign() === 'center' }),
  alignRight: C('cmd.alignRight', 'textAlignRight', () => edit('align', (r) => fmt.setAlign(r, 'right')), { key: 'Ctrl+R', enabled: has, checked: () => onDoc() && currentAlign() === 'right' }),
  alignJustify: C('cmd.alignJustify', 'alignJustify', () => edit('align', (r) => fmt.setAlign(r, 'justify')), { key: 'Ctrl+J', enabled: has, checked: () => onDoc() && currentAlign() === 'justify' }),
  bullets: C('cmd.bullets', 'listBullet', () => edit('list', (r) => fmt.setList(r, fmt.currentList(r) && !fmt.currentList(r).ordered && !fmt.currentList(r).task ? 'none' : 'bullet')), { key: 'Ctrl+Shift+L', enabled: has, checked: () => onDoc() && currentListKind() === 'bullet' }),
  numbering: C('cmd.numbering', 'listNumber', () => edit('list', (r) => fmt.setList(r, fmt.currentList(r)?.ordered ? 'none' : 'number')), { enabled: has, checked: () => onDoc() && currentListKind() === 'number' }),
  checklist: C('cmd.checklist', 'listCheck', () => edit('list', (r) => fmt.setList(r, fmt.currentList(r)?.task ? 'none' : 'check')), { enabled: has, checked: () => onDoc() && currentListKind() === 'check' }),
  indent: C('cmd.indent', 'indentMore', () => edit('indent', (r) => fmt.indent(r, 1)), { key: 'Ctrl+M', enabled: has }),
  outdent: C('cmd.outdent', 'indentLess', () => edit('indent', (r) => fmt.indent(r, -1)), { key: 'Ctrl+Shift+M', enabled: has }),
  lineSpacing: C('cmd.lineSpacing', 'lineSpacing', (anchor) => showMenu([
    ...fmt.LINE_SPACINGS.map((n) => ({ label: String(n), checked: onDoc() && Math.abs(fmt.currentLineSpacing(editorRoot()) - n) < 0.01, run: () => edit('lineSpacing', (r) => fmt.setLineSpacing(r, n)) })),
    'sep',
    { label: t('cmd.lineSpacingUp'), icon: 'plus', run: () => run('lineSpacingUp') },
    { label: t('cmd.lineSpacingDown'), icon: 'minus', run: () => run('lineSpacingDown') },
    'sep',
    // The paragraph's own spacing off: its style's again.
    { label: t('lineSpacing.style'), icon: 'styles', run: () => edit('lineSpacing', (r) => fmt.setLineSpacing(r, null)) },
  ], anchor ?? toolbarAnchor('lineSpacing')), { enabled: has }),
  lineSpacingUp: C('cmd.lineSpacingUp', 'plus', () => edit('lineSpacing', (r) => fmt.setLineSpacing(r, fmt.currentLineSpacing(r) + 0.1)), { enabled: has }),
  lineSpacingDown: C('cmd.lineSpacingDown', 'minus', () => edit('lineSpacing', (r) => fmt.setLineSpacing(r, fmt.currentLineSpacing(r) - 0.1)), { enabled: has }),
  styleNormal: C('style.p', 'paragraphMark', () => edit('style', (r) => fmt.applyBlockStyle(r, 'p')), { key: 'Ctrl+Shift+N', enabled: has }),
  styleH1: C('style.h1', 'heading', () => edit('style', (r) => fmt.applyBlockStyle(r, 'h1')), { key: 'Ctrl+Alt+1', enabled: has }),
  styleH2: C('style.h2', 'heading', () => edit('style', (r) => fmt.applyBlockStyle(r, 'h2')), { key: 'Ctrl+Alt+2', enabled: has }),
  styleH3: C('style.h3', 'heading', () => edit('style', (r) => fmt.applyBlockStyle(r, 'h3')), { key: 'Ctrl+Alt+3', enabled: has }),
  styleTitle: C('style.title', 'styles', () => edit('style', (r) => fmt.applyBlockStyle(r, 'title')), { enabled: has }),
  styleQuote: C('style.quote', 'notes', () => edit('style', (r) => fmt.applyBlockStyle(r, 'quote')), { enabled: has }),
  styleCode: C('style.code', 'textFile', () => edit('style', (r) => fmt.applyBlockStyle(r, 'code')), { enabled: has }),
  // table
  rowAbove: C('cmd.rowAbove', 'rowAbove', () => edit('table', (r) => tables.insertRow(r, false)), { enabled: inTable }),
  rowBelow: C('cmd.rowBelow', 'rowBelow', () => edit('table', (r) => tables.insertRow(r, true)), { enabled: inTable }),
  colLeft: C('cmd.colLeft', 'colLeft', () => edit('table', (r) => tables.insertColumn(r, false)), { enabled: inTable }),
  colRight: C('cmd.colRight', 'colRight', () => edit('table', (r) => tables.insertColumn(r, true)), { enabled: inTable }),
  deleteRow: C('cmd.deleteRow', 'rowDelete', () => edit('table', (r) => tables.deleteRow(r)), { enabled: inTable }),
  deleteCol: C('cmd.deleteCol', 'colDelete', () => edit('table', (r) => tables.deleteColumn(r)), { enabled: inTable }),
  deleteTable: C('cmd.deleteTable', 'tableDelete', () => edit('table', (r) => tables.deleteTable(r)), { enabled: inTable }),
  mergeCells: C('cmd.mergeCells', 'mergeCells', () => edit('table', (r) => tables.mergeSelection(r)), { enabled: () => inTable() && (view()?.body.querySelectorAll('.cell-selected').length ?? 0) > 1 }),
  mergeRight: C('cmd.mergeRight', 'mergeRight', () => edit('table', (r) => tables.mergeCells(r, 'right')), { enabled: inTable }),
  mergeDown: C('cmd.mergeDown', 'mergeDown', () => edit('table', (r) => tables.mergeCells(r, 'down')), { enabled: inTable }),
  splitCell: C('cmd.splitCell', 'splitCell', () => edit('table', (r) => tables.splitCell(r) || tables.splitCellInto(r, 2)), { enabled: inTable }),
  sortAsc: C('cmd.sortAsc', 'shSortAsc', () => edit('table', (r) => tables.sortRows(r, false)), { enabled: inTable }),
  sortDesc: C('cmd.sortDesc', 'shSortDesc', () => edit('table', (r) => tables.sortRows(r, true)), { enabled: inTable }),
  cellTop: C('cmd.cellTop', 'valignTop', () => edit('table', (r) => tables.setCellAlign(r, 'top')), { enabled: inTable, checked: () => cellVAlign() === 'top' }),
  cellMiddle: C('cmd.cellMiddle', 'valignMiddle', () => edit('table', (r) => tables.setCellAlign(r, 'middle')), { enabled: inTable, checked: () => cellVAlign() === 'middle' }),
  cellBottom: C('cmd.cellBottom', 'valignBottom', () => edit('table', (r) => tables.setCellAlign(r, 'bottom')), { enabled: inTable, checked: () => cellVAlign() === 'bottom' }),
  textToTable: C('cmd.textToTable', 'csvFile', () => edit('table', (r) => { const text = getSelection().toString(); const html = tables.textToTableHtml(text); if (!html) return false; document.execCommand('delete'); fmt.insertBlockHtml(r, html); return true; }), { enabled: has }),
  // review
  trackChanges: C('cmd.trackChanges', 'trackChanges', () => { updateSettings({ trackChanges: !state.settings.trackChanges }, { quiet: true }); notify('info', t(state.settings.trackChanges ? 'notice.trackOn' : 'notice.trackOff')); }, { key: 'Ctrl+Shift+E', checked: () => state.settings.trackChanges }),
  acceptChange: C('cmd.acceptChange', 'acceptChange', () => edit('accept', (r) => review.resolveOne(review.changeAt(r), true)), { enabled: has }),
  rejectChange: C('cmd.rejectChange', 'rejectChange', () => edit('reject', (r) => review.resolveOne(review.changeAt(r), false)), { enabled: has }),
  acceptAll: C('cmd.acceptAll', 'acceptChange', () => edit('acceptAll', () => review.resolveAll(findRoots(), true) > 0), { enabled: has }),
  rejectAll: C('cmd.rejectAll', 'rejectChange', () => edit('rejectAll', () => review.resolveAll(findRoots(), false) > 0), { enabled: has }),
  nextChange: C('cmd.nextChange', 'nextChange', () => { const el = review.gotoChange(view().body, 1); if (el) view().reveal(el); else notify('info', t('notice.noChanges')); rememberRange(); }, { enabled: has }),
  prevChange: C('cmd.prevChange', 'prevChange', () => { const el = review.gotoChange(view().body, -1); if (el) view().reveal(el); else notify('info', t('notice.noChanges')); rememberRange(); }, { enabled: has }),
  comment: C('cmd.comment', 'commentAdd', () => addCommentDialog(), { key: 'Ctrl+Alt+M', enabled: has }),
  deleteComments: C('cmd.deleteComments', 'commentDelete', () => edit('comments', () => review.deleteAllComments(view().body)), { enabled: has }),
  spellcheck: C('cmd.spellcheck', 'spellcheck', () => updateSettings({ spellcheck: !state.settings.spellcheck }, { quiet: true }), { key: 'F7', checked: () => state.settings.spellcheck }),
  spelling: C('cmd.spelling', 'spelling', (anchor, given) => spelling.run(given), { key: 'Ctrl+F7', enabled: () => onAny() }),
  readAloud: C('cmd.readAloud', 'readAloud', readAloud, { key: 'Ctrl+Alt+Space', enabled: has, checked: () => Boolean(reader) }),
  wordCount: C('cmd.wordCount', 'wordCount', () => showStats(), { key: 'Ctrl+Shift+G', enabled: has }),
  // view
  zoomIn: C('cmd.zoomIn', 'zoomIn', () => zoomStep(1), { key: 'Ctrl+Alt+=', enabled: has }),
  zoomOut: C('cmd.zoomOut', 'zoomOut', () => zoomStep(-1), { key: 'Ctrl+Alt+-', enabled: has }),
  zoom100: C('cmd.zoom100', 'zoomReset', () => setZoom(1), { key: 'Ctrl+0', enabled: has }),
  fitWidth: C('cmd.fitWidth', 'fitWidth', () => fitWidth(), { enabled: has }),
  fitPage: C('cmd.fitPage', 'fitPage', () => fitPage(), { enabled: has }),
  viewPrint: C('cmd.viewPrint', 'viewPrint', () => updateSettings({ view: 'print' }, { quiet: true }), { checked: () => state.settings.view === 'print' }),
  viewWeb: C('cmd.viewWeb', 'viewWeb', () => updateSettings({ view: 'web' }, { quiet: true }), { checked: () => state.settings.view === 'web' }),
  focusMode: C('cmd.focusMode', 'focusMode', () => toggleFocusMode(), { key: 'F11', enabled: has, checked: () => state.focusMode }),
  showRuler: C('cmd.showRuler', 'ruler', () => updateSettings({ showRuler: !state.settings.showRuler }, { quiet: true }), { checked: () => state.settings.showRuler }),
  showMarks: C('cmd.showMarks', 'paragraphMark', () => updateSettings({ showMarks: !state.settings.showMarks }, { quiet: true }), { key: 'Ctrl+Shift+8', checked: () => state.settings.showMarks }),
  leftPanel: C('cmd.leftPanel', 'navigator', () => updateSettings({ leftOpen: !state.settings.leftOpen }, { quiet: true }), { key: 'Ctrl+Shift+1', checked: () => state.settings.leftOpen }),
  rightPanel: C('cmd.rightPanel', 'inspector', () => updateSettings({ rightOpen: !state.settings.rightOpen }, { quiet: true }), { key: 'Ctrl+Shift+2', checked: () => state.settings.rightOpen }),
  bottomPanel: C('cmd.bottomPanel', 'bottomPanel', () => updateSettings({ bottomOpen: !state.settings.bottomOpen }, { quiet: true }), { key: 'Ctrl+Shift+3', checked: () => state.settings.bottomOpen }),
  statusBar: C('cmd.statusBar', 'statusBar', () => updateSettings({ showStatusBar: !state.settings.showStatusBar }, { quiet: true }), { checked: () => state.settings.showStatusBar }),
  theme: C('cmd.theme', 'palette', () => updateSettings({ theme: randomThemeId(state.settings.theme) })),
  themeMenu: C('cmd.themeMenu', 'palette', (anchor) => themeMenu(anchor)),
  language: C('cmd.language', 'globe', () => updateSettings({ language: lang() === 'ko' ? 'en' : 'ko' }), { key: 'Ctrl+Shift+K' }),
  // help
  userGuide: C('cmd.userGuide', 'userGuide', () => native.openGuideWindow(t('cmd.userGuide')), { key: 'F1' }),
  tutorial: C('cmd.tutorial', 'tutorial', () => tour().chooser()),
  shortcuts: C('cmd.shortcuts', 'keyboard', () => openShortcuts(appApi)),
  about: C('cmd.about', 'info', () => openAbout(appApi)),
};

// Mail merge, protection, compare, the inspector, more to insert, more views (wordtools.js).
const word = wordTools({
  C, state, root, notify, showError, busy, activeDoc, activate, openFile, renderPanel: () => renderLeftPanel(), view, onDoc, edit, commit, changeModel, modelOf, flushTyping, editorRoot, rememberRange, isDirty,
  lastRange: () => lastRange, selectedObject: () => state.object, newDocument, saveDocument, insertPictureUrl, insertField, pasteHtml, renderAll, renderStatus,
  renderToolbarState: () => renderToolbarState(), updateSettings, runFind, setZoom, fitWidth, fitPage, authorName, updateTocs: () => updateTocs(view()), plus: () => plus.api, pagedContent, objects: () => objects.api,
});
Object.assign(commands, word.commands);

// Decorative text, Hanja, ruby text, quick parts, cover pages, the thesaurus, form fields, ink … (wordplus.js).
const plus = wordPlus({
  C, state, notify, showError, busy, activeDoc, view, onDoc, edit, changeModel, flushTyping, rememberRange, lastRange: () => lastRange, selectedObject: () => state.object,
  renderToolbarState: () => renderToolbarState(), updateSettings, lang, fonts: () => fontList(), typed: (rootEl, type) => onInput(rootEl, type), word: () => word.api,
  textHost: () => textHost(officeDoc()?.editor),
  insertEquation: (existing, opts) => insertEquation(existing, opts),
});
Object.assign(commands, plus.commands);

// The tools for tables, pictures and review: styles, formulas, cropping, effects, replies … (wordobjects.js).
const objects = wordObjects({
  C, state, notify, showError, busy, activeDoc, view, onDoc, edit, commit, core: native.core, chooseFile: async (extensions) => (await chooseOfficeFiles(extensions, false))[0] ?? null, menuItems: (ids) => menuItems(ids), saveBytesAs: (name, data, filters) => native.saveBytes(native.fromBase64(data), name, filters?.[0]?.name ?? 'File', native.extOf(name)), changeModel, flushTyping, rememberRange, lastRange: () => lastRange, selectedObject: () => state.object,
  renderRightPanel: () => renderRightPanel(), renderToolbarState: () => renderToolbarState(), updateSettings, authorName, modelOf,
  word: () => word.api, showComment: (id) => showComment(id), run: (id) => run(id), commandsOf: () => commands, insertPictureUrl: (url, alt) => insertPictureUrl(url, alt), pasteHtml, settings: () => state.settings, openBytes: (name, data) => openOfficeBytes(name, data),
});
Object.assign(commands, objects.commands);

// The windows for letters, paragraphs, numbering, styles, sections, pages, notes (wordformat.js).
const formats = wordFormat({
  C, notify, activeDoc, view, onDoc, edit, commit, changeModel, rememberRange, lastRange: () => lastRange, fonts: () => fontList(), sectionPage: () => sectionPage(), insertSectionBreak,
  renderRightPanel: () => renderRightPanel(), settings: () => state.settings, updateSettings, openPrint,
  printContent: (doc) => printContent(doc), core: native.core, chooseFile: async (extensions) => (await chooseOfficeFiles(extensions, false))[0] ?? null, menuItems: (ids) => menuItems(ids), saveBytesAs: (name, data, filters) => native.saveBytes(native.fromBase64(data), name, filters?.[0]?.name ?? 'File', native.extOf(name)),
});
Object.assign(commands, formats.commands);

// Draft view, pages side by side, headings that fold, the navigator's heading commands (wordviews.js).
const views = wordViews({ C, state, view, onDoc, edit, updateSettings, fitPage: () => fitPage(), activeDoc, lastRange: () => lastRange });
Object.assign(commands, views.commands);

// Spelling: the dialog and the wavy lines of every editor (spelling.js).
const spelling = createSpelling({
  settings: () => state.settings, updateSettings, activeDoc: () => (state.showStart ? null : activeDoc()), edit, notify, readability: () => run('readability'),
  refresh: () => { const doc = activeDoc(); if (doc?.editor) officeRefresh(doc.editor, 'change'); },
});

/** The vertical alignment of the table cell the caret is in ('top' when it has none). */
function cellVAlign() {
  if (!onDoc()) return '';
  const at = tables.caretCell(editorRoot());
  return at ? (at.cell.style.verticalAlign || 'top') : '';
}

function currentAlign() {
  const r = fmt.editableRoot(lastRange?.startContainer);
  return r ? fmt.currentAlign(r) : 'left';
}

function currentListKind() {
  const r = fmt.editableRoot(lastRange?.startContainer);
  const list = r ? fmt.currentList(r) : null;
  return !list ? null : list.task ? 'check' : list.ordered ? 'number' : 'bullet';
}

/** Edit → Paste (and Paste as text): what the clipboard holds, read through the page or the OS. */
async function pasteFromClipboard(plain) {
  if (!editorRoot()) return;
  let clip;
  try {
    clip = await readClipboard();
  } catch {
    notify('warning', t('notice.pasteKeys'));
    return;
  }
  const choice = plain ? (clip.text ? 'text' : '') : pasteChoice({ html: clip.html, text: clip.text, picture: Boolean(clip.picture) });
  editorRoot();
  // The way the settings say (keep, merge or the text only), with the button that pastes it another way (pastetools.js).
  if (choice === 'html' || (choice === 'text' && plain)) { await objects.api.pasteWith(plain ? 'text' : objects.api.pasteMode(), clip).catch(showError); return; }
  if (choice === 'html') await pasteHtml(clip.html).catch(showError);
  else if (choice === 'picture') await insertPictureUrl(clip.picture);
  else if (choice === 'text') edit('paste', () => fmt.insertText(clip.text));
  else notify('info', t('notice.clipboardEmpty'));
}

async function goToPage() {
  const v = view();
  const values = await formDialog({ title: t('cmd.goToPage'), icon: 'goTo', fields: [{ id: 'page', label: t('form.page'), icon: 'pageNumber', type: 'number', value: v.currentPage() + 1, min: 1, max: v.pages, step: 1, autofocus: true }] });
  if (!values) return;
  const index = Math.min(v.pages, Math.max(1, values.page)) - 1;
  v.caretToPage(index);
  v.scrollToPage(index);
  renderStatus();
}

async function addCommentDialog() {
  const range = lastRange;
  if (!range || range.collapsed) { notify('warning', t('notice.selectForComment')); return; }
  const values = await formDialog({ title: t('cmd.comment'), icon: 'commentAdd', fields: [{ id: 'text', label: t('form.comment'), icon: 'comment', value: '', autofocus: true }] });
  if (!values?.text) return;
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  edit('comment', (r) => Boolean(review.addComment(r, values.text, authorName())));
  updateSettings({ rightOpen: true, rightTab: 'review' }, { quiet: true });
}

function toggleFocusMode() {
  state.focusMode = !state.focusMode;
  native.windowCommand('fullscreen');
  if (!desktop) {
    if (state.focusMode) document.documentElement.requestFullscreen?.().catch(() => {}); else if (document.fullscreenElement) document.exitFullscreen?.();
  }
  renderAll();
}

function commandEnabled(id) {
  const c = commands[id];
  return Boolean(c) && (c.enabled ? c.enabled() : true);
}
const commandTip = (id) => { const c = commands[id]; return `${t(c.label)}${c.key ? ` (${keyLabel(c.key)})` : ''}`; };

function run(id, anchor) {
  const command = commands[id];
  if (!command || !commandEnabled(id) || suite.refuses(id)) return;
  closeMenu();
  extras.commandRan(id);
  Promise.resolve(command.run(anchor)).catch((error) => showError(error)).finally(() => { renderToolbarState(); renderFormatState(); });
}

function menuItems(ids) {
  return ids.map((id) => {
    if (id === 'sep' || typeof id === 'object') return id;
    const c = commands[id];
    return { id, label: t(c.label), icon: c.icon, key: c.key, disabled: !commandEnabled(id), checked: c.checked ? Boolean(c.checked()) : undefined, run: () => run(id) };
  });
}

let barAnchor = null; // where the menus of a command chosen in a context menu's strip open

/**
 * The context menu of what is selected: the commands that apply to it now, as strips of icons
 * (ui/menu.js strips). `fixes`: the corrections of a marked word. A colour or a list that a command
 * opens comes at the pointer.
 */
function contextMenu(items, at, { fixes = [], columns = 10, look = null, tools = [] } = {}) {
  // The keyboard was in the menu: text that was selected is selected again before the command runs.
  const taken = () => (getSelection().rangeCount && !getSelection().isCollapsed ? getSelection().getRangeAt(0).cloneRange() : null);
  let range = taken();
  const reselect = () => {
    if (!range?.startContainer.isConnected) return;
    const from = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    from?.closest('[contenteditable="true"], [contenteditable=""]')?.focus({ preventScroll: true });
    const now = getSelection();
    now.removeAllRanges();
    now.addRange(range);
  };
  const wrap = (item) => (item === 'sep' ? item : item.items ? { ...item, items: item.items.map(wrap) }
    : { ...item, run: () => { reselect(); barAnchor = at; try { return item.run?.(); } finally { barAnchor = null; } } });
  if (!look) return showMenu(strips(items.filter(Boolean).map(wrap), { columns, fixes }), at);
  // Text (as in office programs): its font, size and style, the format buttons, then the commands by name.
  // The menu stays open while the look is changed: the selection is kept for the next change, and the field in use its keyboard.
  const keep = (fn) => (value) => {
    const field = document.activeElement?.closest?.('.menu-layer') ? document.activeElement : null;
    reselect(); fn(value); range = taken() ?? range;
    if (field?.isConnected) field.focus({ preventScroll: true });
  };
  const top = { look: look.look.map((p) => ({ ...p, set: p.set && keep(p.set), items: p.items.map((x) => (x.run ? { ...x, run: keep(x.run) } : x)) })) };
  const bars = strips(listed(tools).map(wrap), { columns });
  const list = listed([...fixes, ...(fixes.length ? ['sep'] : []), ...items.filter(Boolean)], tools.filter((x) => x !== 'sep')).map(wrap);
  return showMenu([top, ...bars, ...(list.length ? ['sep'] : []), ...list], at);
}
/** The look of the text at the caret or selected: font, size and style, in the first rows of its context menu. */
function textLook(rootEl) {
  const mixed = fmt.mixedText();
  const model = activeDoc()?.model;
  const fonts = fontList().filter((f) => f !== t('font.default'));
  const shown = () => root.querySelector('#fb-font')?.value;
  return lookRow({
    font: mixed.font ? '' : fmt.currentMarks().font || shown() || '', fonts, setFont: (f) => edit('font', () => fmt.setFont(f)),
    size: mixed.size ? 0 : fmt.currentFontSize(), sizes: fmt.FONT_SIZES, setSize: (n) => edit('fontSize', (r) => fmt.setFontSize(r, n)),
    style: fmt.caretElement()?.closest?.('[data-cs]')?.dataset.cs ?? fmt.blockStyle(fmt.selectedBlocks(rootEl)[0]), styles: styleList(model), setStyle: (id) => edit('style', (r) => applyStyleTo(r, id, model)),
  });
}

const WORD_LOOK_TOOLS = ['bold', 'italic', 'underline', 'strike', 'sep', 'textColor', 'highlight', 'formatPainter', 'clearFormat', 'sep', 'alignLeft', 'alignCenter', 'alignRight', 'alignJustify', 'sep', 'bullets', 'numbering', 'outdent', 'indent', 'lineSpacing'];
const WORD_TEXT_MENU = ['cut', 'copy', 'paste', 'pasteText', 'sep', 'link', 'comment', 'sep'];
const WORD_CARET_MENU = ['paste', 'pasteText', 'pasteSpecial', 'selectAll', 'sep', 'link', 'comment', 'sep'];

const MENU_ICONS = { file: 'file', edit: 'edit', insert: 'iconInsert', format: 'font', table: 'table', mailings: 'envelope', review: 'trackChanges', view: 'eye', help: 'question' };

/** The menu bar's menus: the word processor's, or the active kind's between File and Help. */
function menuIcons() {
  const kind = activeKind();
  const { help, ...own } = kind ? { file: 'file', ...kind.menuIcons, help: 'question' } : MENU_ICONS;
  return { ...own, tools: own.tools ?? 'toolsMenu', help };
}

function menus() {
  const kind = activeKind();
  const all = kind ? officeMenus(kind) : wordMenus();
  // Tools (the AI assistant, macros, co-editing, sharing) in every editor; a kind's own tools come first.
  all.tools = [...(all.tools ? [...all.tools, 'sep'] : []), ...extras.toolsMenu()];
  // File: open from and save to a cloud drive, and share, after Save.
  const at = all.file.findIndex((item) => item?.id === 'saveAll');
  all.file.splice(at + 1, 0, ...extras.fileMenuItems());
  suite.menus(all);
  const { help, ...rest } = all;
  return { ...rest, help };
}

function recentMenuItems() {
  return state.recent.length
    ? [...state.recent.slice(0, 15).map((item) => ({ label: native.baseName(item.path), icon: fileIcon(item.path), tip: item.path, run: () => openRecent(item.path).catch(showError) })), 'sep', { label: t('recent.clear'), icon: 'clearHistory', danger: true, run: () => { state.recent = []; storeRecent(store, []); renderAll(); } }]
    : [{ label: t('recent.empty'), icon: 'info', disabled: true }];
}

function officeMenus(kind) {
  const doc = officeDoc();
  const exportItems = kind.formats.map((f) => ({ label: t(f.key, null, f.name), icon: fileIcon(`x.${f.extensions[0]}`), run: () => saveDocument(doc, { format: f.id, copy: true }).catch(showError) }));
  const own = kind.menus(menuItems);
  // Diagrams and files go in from the Insert menu of every editor.
  if (kind.type !== 'diagram') own.insert = [embedded.embedMenu(menuItems, kind.type), ...menuItems(['insertFromFile']), 'sep', ...(own.insert ?? [])];
  return {
    file: [
      { label: t('start.new'), icon: 'fileNew', items: menuItems(['newWord', 'newSheet', 'newSlide', 'newPdf', 'newDiagram', 'newDiagramExample', 'newMarkdown', 'newLatex', 'newLatexExample']) },
      ...menuItems(['open']),
      { label: t('cmd.openRecent'), icon: 'recent', items: recentMenuItems() },
      ...menuItems(['sep', 'save', 'saveAs', 'saveAll']),
      { label: t('submenu.export'), icon: 'exportFile', items: [...exportItems, 'sep', ...menuItems(['exportPdf', ...(kind.exportCommands ?? [])])] },
      ...menuItems([...(kind.fileCommands ?? []), 'sep', 'print', 'sep']),
      { label: t('submenu.close'), icon: 'close', items: menuItems(['closeTab', 'closeAll', 'sep', 'home']) },
      ...menuItems(['exit']),
    ],
    ...own,
    help: menuItems(['userGuide', 'tutorial', 'shortcuts', 'sep', 'about']),
  };
}

function wordMenus() {
  const recentItems = state.recent.length
    ? [...state.recent.slice(0, 15).map((item) => ({ label: native.baseName(item.path), icon: fileIcon(item.path), tip: item.path, run: () => openRecent(item.path).catch(showError) })), 'sep', { label: t('recent.clear'), icon: 'clearHistory', danger: true, run: () => { state.recent = []; storeRecent(store, []); renderAll(); } }]
    : [{ label: t('recent.empty'), icon: 'info', disabled: true }];
  const templateItems = state.templates.map((tpl) => ({ label: tpl.name, icon: 'template', tip: tpl.description, run: () => newFromTemplate(tpl.id).catch(showError) }));
  const styleItems = styleList(activeDoc()?.model).map(([style, label, glyph]) => ({ label, icon: glyph, run: () => edit('style', (r) => applyStyleTo(r, style, activeDoc().model)), disabled: !onDoc() }));
  return {
    file: [
      ...menuItems(['new']),
      { label: t('cmd.newOther'), icon: 'fileNew', items: menuItems(['newSheet', 'newSlide', 'newPdf', 'newDiagram', 'newDiagramExample', 'newMarkdown', 'newLatex', 'newLatexExample']) },
      { label: t('cmd.newFromTemplate'), icon: 'template', items: templateItems.length ? templateItems : [{ label: t('start.loadingTemplates'), disabled: true }] },
      ...menuItems(['pasteNew', 'sep', 'open']),
      { label: t('cmd.openRecent'), icon: 'recent', items: recentItems },
      ...menuItems(['sep', 'save', 'saveAs', 'saveAll']),
      { label: t('submenu.export'), icon: 'exportFile', items: menuItems(['exportDocx', 'exportDoc', 'exportOdt', 'exportHwpx', 'exportHwp', 'exportRtf', 'exportDotx', 'sep', 'exportHtml', 'exportMd', 'exportTxt', 'exportEpub', 'sep', 'exportPdf', 'exportXps']) },
      { label: t('submenu.protect'), icon: 'restrictEdit', items: menuItems(word.menus.protect) },
      { label: t('submenu.versions'), icon: 'versionHistory', items: menuItems(word.menus.history) },
      ...menuItems(['sep', 'print', ...formats.menus.file, 'docProps', 'docInfo', 'sep']),
      { label: t('submenu.close'), icon: 'close', items: menuItems(['closeTab', 'closeAll', 'sep', 'home']) },
      ...menuItems(['exit']),
    ],
    edit: [
      ...menuItems(['undo', 'redo', 'sep', 'cut', 'copy', 'paste', 'pasteText']),
      { label: t('submenu.pasteOptions'), icon: 'wpPasteOptions', items: menuItems(objects.menus.paste) },
      ...menuItems(['sep', 'selectAll', 'sep', 'find', 'replace', 'findAdvanced', 'findNext', 'findPrev', 'goToPage', 'goTo', 'sep', ...plus.menus.language, 'sep', 'selectSimilar', 'formatPainter', 'clearFormat', 'sep', 'settings']),
    ],
    insert: [
      { label: t('submenu.cover'), icon: 'coverPage', items: menuItems(plus.menus.cover) },
      { label: t('submenu.breaks'), icon: 'pageBreak', items: menuItems(['pageBreak', 'columnBreak', 'sep', 'sectionBreak', 'sectionBreakContinuous', ...formats.menus.breaks]) },
      { label: t('submenu.thisPage'), icon: 'hideOnPage', items: menuItems(formats.menus.thisPage) },
      ...menuItems(['hrule', 'sep']),
      { label: t('cmd.insertTable'), icon: 'table', disabled: !onDoc(), run: () => tableGridMenu(root.querySelector('[data-menu="insert"]')) },
      ...menuItems(['picture']),
      { label: t('cmd.shapes'), icon: 'shapes', items: shapeMenu(!onDoc()) },
      embedded.embedMenu(menuItems, 'word'),
      ...menuItems(['insertFromFile', 'textBox', 'equation', 'editEquation']),
      { label: t('submenu.equations'), icon: 'woeqMenu', items: menuItems(objects.menus.equation) },
      { label: t('submenu.textBoxLinks'), icon: 'linkBoxes', items: menuItems(word.menus.textBoxes) },
      { label: t('submenu.graphics'), icon: 'docChart', items: menuItems([...word.menus.insertGraphics, 'sep', ...objects.menus.insert]) },
      ...menuItems(['wordArt', 'inkMode', 'inkToText']),
      { label: t('inkgap.drawMenu'), icon: 'inkgapDraw', items: menuItems(plus.menus.draw) },
      ...menuItems(['symbol', ...plus.menus.characters, ...word.menus.insert]),
      { label: t('submenu.quickParts'), icon: 'quickParts', items: menuItems(plus.menus.quick) },
      { label: t('submenu.formFields'), icon: 'controlText', items: menuItems(plus.menus.fields) },
      { label: t('submenu.formObjects'), icon: 'formButton', items: menuItems(objects.menus.form) },
      { label: t('submenu.master'), icon: 'masterDoc', items: menuItems(word.menus.master) },
      'sep',
      ...menuItems(['link', 'bookmark', 'crossRef', 'sep', 'footnote', 'endnote', 'noteShape', 'comment', 'sep', 'caption', 'toc', 'tocCustom', 'tocMark', 'figureList', 'markIndex', 'insertIndex', 'updateToc', 'sep']),
      { label: t('submenu.authorities'), icon: 'authorities', items: menuItems(word.menus.authorities) },
      { label: t('submenu.references'), icon: 'sources', items: [...menuItems(['manageSources', 'citation', 'bibliography', 'sep']), ...CITATION_STYLES.map((id) => ({ label: t(`cite.style.${id}`), icon: 'citation', checked: (activeDoc()?.model.citationStyle || 'apa') === id, disabled: !onDoc(), run: () => setCitationStyle(id) }))] },
      { label: t('submenu.headerFooter'), icon: 'header', items: menuItems(['editHeader', 'editFooter', 'closeHeader', 'sep', 'pageNumber', 'pageNumberTotal', 'sep', ...formats.menus.header]) },
      { label: t('submenu.fields'), icon: 'field', items: menuItems(['fieldPage', 'fieldPages', 'fieldDate', 'fieldTime', 'fieldTitle', 'fieldAuthor', 'fieldFile']) },
    ],
    format: [
      { label: t('submenu.styles'), icon: 'styles', items: [...styleItems, 'sep', ...menuItems([...formats.menus.styles, 'modifyStyle', 'updateStyle'])] },
      ...menuItems(word.menus.format),
      'sep',
      { label: t('submenu.font'), icon: 'font', items: menuItems([...formats.menus.font, 'sep', 'bold', 'italic', 'underline', 'strike', 'sep', 'superscript', 'subscript', 'smallCaps', 'allCaps', 'sep', 'fontGrow', 'fontShrink', 'sep', 'textColor', 'highlight', 'textEffects']) },
      { label: t('submenu.case'), icon: 'caseChange', items: menuItems(['caseUpper', 'caseLower', 'caseTitle', 'caseSentence']) },
      { label: t('submenu.paragraph'), icon: 'paragraphMark', items: menuItems(['paraShape', 'sep', 'alignLeft', 'alignCenter', 'alignRight', 'alignJustify', 'alignDistribute', 'sep', 'indent', 'outdent', 'lineSpacing', 'lineSpacingUp', 'lineSpacingDown', 'tabs', 'sep', 'dropCap', 'keepNext', 'hyphenate']) },
      { label: t('submenu.lists'), icon: 'listBullet', items: menuItems(['bullets', 'numbering', 'checklist', 'sep', ...formats.menus.lists]) },
      'sep',
      { label: t('submenu.pageLook'), icon: 'sectionSettings', items: menuItems(formats.menus.page) },
      { label: t('submenu.page'), icon: 'pageSetup', items: [
        { label: t('layout.portrait'), icon: 'paperSize', disabled: !onDoc(), run: () => setOrientation(false) },
        { label: t('layout.landscape'), icon: 'orientation', disabled: !onDoc(), run: () => setOrientation(true) },
        'sep',
        ...Object.keys(MARGIN_PRESETS).map((id) => ({ label: t(`margins.${id}`), icon: 'margins', disabled: !onDoc(), run: () => setMargins(id) })),
        'sep',
        ...Object.keys(PAPERS).map((id) => ({ label: t(`paper.${id}`), icon: 'paperSize', disabled: !onDoc(), run: () => setPaper(id) })),
        'sep',
        ...menuItems(plus.menus.page),
      ] },
      { label: `${t('panel.layout')}…`, icon: 'pageSetup', disabled: !onDoc(), run: () => openPanel('right', 'layout') },
      'sep',
      { label: t('submenu.picture'), icon: 'picture', items: menuItems(objects.menus.picture.picture) },
      { label: t('submenu.turn'), icon: 'rotateRight', items: menuItems(objects.menus.picture.turn) },
      { label: t('submenu.arrange'), icon: 'layers', items: menuItems(objects.menus.picture.arrange) },
      { label: t('submenu.chart'), icon: 'docChart', items: [...menuItems(objects.menus.chart.chart), { label: t('sheet.chx.elements'), icon: 'shChxOptions', items: menuItems(objects.menus.chart.elements) }] },
      ...menuItems(['sep', 'formatPainter', 'clearFormat']),
    ],
    table: menuItems(['insertTable', 'textToTable', ...plus.menus.table, 'sep', 'rowAbove', 'rowBelow', 'colLeft', 'colRight', 'sep', 'deleteRow', 'deleteCol', 'deleteTable', 'sep', 'mergeCells', 'mergeRight', 'mergeDown', 'splitCell', 'sep', 'cellTop', 'cellMiddle', 'cellBottom', 'sep', 'sortAsc', 'sortDesc', 'tableSort', 'sep', ...objects.menus.table.look, 'sep']).concat([
      { label: t('submenu.tableCalc'), icon: 'tableFormula', items: menuItems(objects.menus.table.calc) },
      { label: t('submenu.tableSize'), icon: 'tableFitPage', items: menuItems(objects.menus.table.size) },
      { label: t('submenu.tableChange'), icon: 'cellsSplit', items: menuItems(objects.menus.table.change) },
      { label: t('submenu.tableChoose'), icon: 'cellBlock', items: menuItems(objects.menus.table.choose) },
    ]),
    mailings: menuItems(word.menus.mailings),
    review: menuItems(['trackChanges', 'sep', 'acceptChange', 'rejectChange', 'acceptAll', 'rejectAll', 'nextChange', 'prevChange', 'sep', 'comment', 'deleteComments',
      { label: t('submenu.comments'), icon: 'comment', items: menuItems(objects.menus.review.comments) },
      { label: t('submenu.signs'), icon: 'proofSign', items: menuItems(objects.menus.review.signs) },
      { label: t('submenu.markup'), icon: 'markupAll', items: menuItems(objects.menus.review.markup) },
      { label: t('submenu.reviewChanges'), icon: 'acceptShown', items: menuItems(objects.menus.review.changes) },
      ...menuItems(objects.menus.review.more), 'sep', ...word.menus.review, 'sep', 'spelling', 'spellcheck', 'wordCount', 'readAloud']),
    view: [
      ...menuItems(['viewPrint', 'viewWeb', ...views.menus.view, ...word.menus.view.slice(0, 3), 'focusMode', 'sep']),
      { label: t('submenu.outline'), icon: 'outlineView', items: menuItems(word.menus.outline) },
      { label: t('submenu.headings'), icon: 'heading', items: menuItems(views.menus.headings) },
      { label: t('submenu.window'), icon: 'splitWindow', items: menuItems(['splitView', 'sideBySide']) },
      { label: t('submenu.zoom'), icon: 'zoomIn', items: menuItems(['zoomIn', 'zoomOut', 'zoom100', 'zoomDialog', 'sep', 'fitWidth', 'fitPage']) },
      ...menuItems(['sep', 'showRuler', 'showMarks', 'pageGrid', 'manyPages', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', 'sep']),
      { label: `${t('cmd.themeMenu')}…`, icon: 'palette', run: () => themeMenu() },
      ...menuItems(['language', 'sep', 'home']),
    ],
    help: menuItems(['userGuide', 'tutorial', 'shortcuts', 'sep', 'about']),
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

// ───────────────────────── shell

const GRIP_DOTS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';

function renderShell() {
  closeThemePicker();
  const hosts = state.docs.map(docEl);
  state.barType = state.showStart ? state.barType : (activeDoc()?.type ?? 'word');
  root.innerHTML = `
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <div id="main-view">
        <div id="formatbar" role="toolbar" aria-label="${escapeHtml(t('panel.formatbar'))}"></div>
        <div id="editor-grid">
          <aside id="left-panel" class="side-panel" aria-label="${escapeHtml(t('panel.navigator'))}"></aside>
          <div class="splitter vertical panel-split" data-split="left" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
          <section id="center">
            <div id="tabs"></div>
            <div id="message-bar" hidden></div>
            <div id="ruler" aria-hidden="true"></div>
            <div id="doc-row"><div id="doc-host"></div></div>
            <div class="splitter bottom-split" data-split="bottom" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="horizontal"></div>
            <section id="bottom-panel" aria-label="${escapeHtml(t('panel.bottom'))}"></section>
            <div class="drop-overlay" aria-hidden="true"><div>${icon('drop')}<span>${escapeHtml(t('drop.hint'))}</span></div></div>
          </section>
          <div class="splitter vertical panel-split" data-split="right" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
          <aside id="right-panel" class="side-panel" aria-label="${escapeHtml(t('panel.inspector'))}"></aside>
        </div>
        <footer id="statusbar" role="status"></footer>
      </div>
      <div id="start-page" hidden></div>
    </main>
    <div class="resize-grip ${desktop ? '' : 'static'}" ${desktop ? 'data-resize-grip' : 'aria-hidden="true"'} title="${escapeHtml(t('tip.resize'))}" aria-label="${escapeHtml(t('tip.resize'))}" role="separator">${GRIP_DOTS}</div>`;
  const host = root.querySelector('#doc-host');
  for (const el of hosts) host.append(el);
  root.classList.toggle('show-marks', state.settings.showMarks);
  root.classList.toggle('page-grid', state.settings.pageGrid);
  renderToolbar();
  renderFormatbar();
  if (state.showStart) startPageShown = false;
  renderAll();
  for (const doc of state.docs) if (!docEl(doc).hidden) layoutDoc(doc);
}

/** Everything but the start page (which is drawn again only when it must be). */
function renderChrome() {
  const s = state.settings;
  root.classList.toggle('left-closed', !s.leftOpen || state.focusMode);
  root.classList.toggle('right-closed', !s.rightOpen || state.focusMode);
  root.classList.toggle('no-status', !s.showStatusBar);
  root.classList.toggle('no-ruler', !s.showRuler || s.view === 'web' || s.view === 'draft' || Boolean(officeDoc()));
  root.classList.toggle('focus-mode', state.focusMode);
  root.style.setProperty('--left-width', sideWidth(s.leftWidth, 'left'));
  root.style.setProperty('--right-width', sideWidth(s.rightWidth, 'right'));
  root.classList.toggle('bottom-closed', !s.bottomOpen);
  root.style.setProperty('--bottom-height', `${s.bottomHeight}px`);
  renderMenubar();
  renderToolbarState();
  renderFormatState();
  renderTabs();
  renderLeftPanel();
  renderRightPanel();
  renderBottom();
  renderStatus();
  renderRuler();
  updateTitle();
  extras.render();
  suite.render();
}

let startPageShown = false;
function renderAll() {
  const onStart = state.showStart || !activeDoc();
  root.classList.toggle('on-start', onStart);
  if (!state.transitioning) {
    root.querySelector('#start-page').hidden = !onStart;
    root.querySelector('#main-view').hidden = onStart;
  }
  for (const doc of state.docs) { docEl(doc).hidden = doc !== activeDoc() || onStart; doc.editor?.fileIs?.(doc.path, doc.cloud ? doc.name : ''); }
  if (!onStart) syncBars();
  renderChrome();
  if (onStart) renderStartPage(); else if (!state.transitioning) stopStartPage();
  startPageShown = onStart;
}

function updateTitle() {
  const doc = state.showStart ? null : activeDoc();
  const nameBox = root.querySelector('.titlebar-doc');
  if (nameBox && doc) nameBox.classList.toggle('dirty', isDirty(doc) || doc.typingDirty);
  native.setWindowTitle(doc ? `${isDirty(doc) || doc.typingDirty ? '● ' : ''}${doc.name} — MyOmniDocs` : `MyOmniDocs v${VERSION}`);
}

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  const onStart = state.showStart || !activeDoc();
  const home = `<button class="menubar-item menubar-home ${onStart ? 'current' : ''}" data-command="home" title="${escapeHtml(t('tip.home'))}" aria-label="${escapeHtml(t('menu.home'))}" aria-pressed="${onStart}">${icon('home')}<span>${escapeHtml(t('menu.home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  const brand = `<div class="app-brand" data-window-drag title="${escapeHtml(`MyOmniDocs v${VERSION}`)}"><img class="app-brand-icon" src="${appIconUrl}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyOmniDocs</span><span class="app-brand-version" data-window-drag>v${escapeHtml(VERSION)}</span></div>`;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : '';
  const panelButton = (id) => `<button class="titlebar-button ${commands[id].checked() ? 'active' : ''}" data-command="${id}" aria-pressed="${commands[id].checked()}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(commands[id].label))}">${icon(commands[id].icon)}</button>`;
  const panels = onStart ? '' : `<div class="titlebar-panels" role="group" aria-label="${escapeHtml(t('panel.panels'))}">${['leftPanel', 'bottomPanel', 'rightPanel'].map(panelButton).join('')}</div>`;
  const open = menuKey();
  const icons = menuIcons();
  const doc = onStart ? null : activeDoc();
  const docName = doc ? `<span class="titlebar-doc ${isDirty(doc) || doc.typingDirty ? 'dirty' : ''}" data-window-drag title="${escapeHtml(doc.path ?? doc.name)}">${icon(fileIcon(doc.path ?? `${doc.name}.${TYPE_EXT[doc.type ?? 'word']}`), 'icon tiny')}<span class="titlebar-doc-name" data-window-drag>${escapeHtml(doc.name)}</span><span class="titlebar-doc-dirty" aria-hidden="true">●</span></span>` : '';
  menubar.innerHTML = brand + home + Object.keys(icons).map((name) => `
    <button class="menubar-item ${open === name ? 'open' : ''}" data-menu="${name}" role="menuitem" aria-haspopup="true" title="${escapeHtml(t(`menu.${name}`))}">${icon(icons[name])}<span>${escapeHtml(t(`menu.${name}`))}</span></button>`).join('')
    + `${docName}<div class="menubar-drag" data-window-drag></div>${panels}${controls}`;
}

function openMenubarMenu(name) {
  const button = root.querySelector(`[data-menu="${name}"]`);
  if (!button) return;
  rememberRange();
  const names = Object.keys(menuIcons());
  showMenu(menus()[name], button, {
    key: name,
    onClose: () => root.querySelectorAll('.menubar-item.open').forEach((el) => el.classList.remove('open')),
    onSide: (direction) => openMenubarMenu(names[(names.indexOf(name) + direction + names.length) % names.length]),
    onSwitch: (key) => openMenubarMenu(key),
  });
  root.querySelectorAll('.menubar-item.open').forEach((el) => el.classList.remove('open'));
  button.classList.add('open');
}

// ───────────────────────── toolbars

const TOOLBAR = [
  ['new', 'open', 'save', 'print'],
  ['undo', 'redo'],
  ['cut', 'copy', 'paste', 'formatPainter'],
  ['link', 'footnote', 'comment', 'toc', 'pageBreak', 'editHeader'],
  ['trackChanges', 'find', 'readAloud', 'dictation'],
  ['zoom', 'viewPrint', 'viewWeb'],
];
const TOOLBAR_RIGHT = ['themeSplit', 'language', 'settings', 'about'];

function toolbarAnchor(id) {
  if (barAnchor) return barAnchor;
  return root.querySelector(`#toolbar [data-command="${id}"], #formatbar [data-command="${id}"]`) ?? root.querySelector('#toolbar');
}

const toolButton = (id, extra = '') => {
  const command = commands[id];
  const glyph = id === 'language' ? switchFlag(lang()) : icon(command.icon);
  return `<button class="tool-button ${extra}" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(command.label))}">${glyph}</button>`;
};

function renderToolbar() {
  const toolbar = root.querySelector('#toolbar');
  const button = (id) => {
    if (id === 'zoom') {
      return `<span class="stepper toolbar-zoom" title="${escapeHtml(t('tip.zoom'))}">
        <button class="tool-button stepper-button-tool" data-command="zoomOut" title="${escapeHtml(commandTip('zoomOut'))}" aria-label="${escapeHtml(t('cmd.zoomOut'))}">${icon('minus')}</button>
        <input class="stepper-value" id="zoom-value" type="text" inputmode="numeric" value="" title="${escapeHtml(t('tip.zoom'))}" aria-label="${escapeHtml(t('tip.zoom'))}" />
        <button class="tool-button stepper-button-tool" data-command="zoomIn" title="${escapeHtml(commandTip('zoomIn'))}" aria-label="${escapeHtml(t('cmd.zoomIn'))}">${icon('plus')}</button>
      </span>`;
    }
    if (id === 'tableSplit') return `<span class="split-button"><button class="tool-button" data-command="insertTable" data-plain="1" title="${escapeHtml(commandTip('insertTable'))}" aria-label="${escapeHtml(t('cmd.insertTable'))}">${icon('table')}</button><button class="tool-button split-arrow" data-command="insertTable" title="${escapeHtml(t('tip.tableGrid'))}" aria-label="${escapeHtml(t('tip.tableGrid'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    if (id === 'themeSplit') return `<span class="split-button">${toolButton('theme')}<button class="tool-button split-arrow" data-command="themeMenu" title="${escapeHtml(commandTip('themeMenu'))}" aria-label="${escapeHtml(t('cmd.themeMenu'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    return toolButton(id);
  };
  toolbar.innerHTML = `<div class="toolbar-inner">
    <div class="toolbar-left">${(activeKind()?.toolbar ?? TOOLBAR).map((group) => `<div class="tool-group">${group.map(button).join('')}</div>`).join('<span class="tool-sep" aria-hidden="true"></span>')}</div>
    <span class="grow"></span>
    ${suite.quickAccessHtml()}${extras.quickAccessHtml()}
    <div class="toolbar-right tool-group">${TOOLBAR_RIGHT.map(button).join('')}</div>
  </div>`;
  updateMinimumWidth();
}

/** The format bar: paragraph style, font, size, marks, colours, alignment, lists, indents, spacing. */
function renderFormatbar() {
  const bar = root.querySelector('#formatbar');
  const kind = activeKind();
  if (kind) {
    const group = (ids) => `<div class="tool-group">${ids.map((id) => toolButton(id)).join('')}</div>`;
    const split = (id, arrowOnly = false, mainId = null) => `<span class="split-button color-split">${toolButton(mainId ?? id)}<button class="tool-button split-arrow" data-command="${id}" data-menu-only="1" title="${escapeHtml(t(commands[id].label))}" aria-label="${escapeHtml(t(commands[id].label))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    kind.renderFormatbar(bar, { tip: commandTip, group, split });
    updateMinimumWidth();
    return;
  }
  const fonts = fontList();
  const styleOptions = styleOptionsHtml();
  const fontOptions = fonts.map((f) => `<option value="${escapeHtml(f)}" data-font="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
  const split = (id, glyph, tipKey) => `<span class="split-button color-split">${toolButton(id)}<button class="tool-button split-arrow" data-command="${id}" data-menu-only="1" title="${escapeHtml(t(tipKey))}" aria-label="${escapeHtml(t(tipKey))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
  const group = (ids) => `<div class="tool-group">${ids.map((id) => toolButton(id)).join('')}</div>`;
  bar.innerHTML = `<div class="toolbar-inner">
    <div class="toolbar-left">
      <div class="tool-group format-fields">
        <select id="fb-style" class="fb-style" data-icon="styles" title="${escapeHtml(t('tip.paragraphStyle'))}" aria-label="${escapeHtml(t('tip.paragraphStyle'))}">${styleOptions}</select>
        <select id="fb-font" class="fb-font" data-icon="font" title="${escapeHtml(t('tip.font'))}" aria-label="${escapeHtml(t('tip.font'))}">${fontOptions}</select>
        <span class="stepper fb-size" title="${escapeHtml(t('tip.fontSize'))}">
          <button class="tool-button stepper-button-tool" data-command="fontShrink" title="${escapeHtml(commandTip('fontShrink'))}" aria-label="${escapeHtml(t('cmd.fontShrink'))}">${icon('minus')}</button>
          <input class="stepper-value" id="fb-size" type="text" inputmode="decimal" value="11" aria-label="${escapeHtml(t('tip.fontSize'))}" />
          <span class="stepper-unit" aria-hidden="true">pt</span>
          <button class="tool-button stepper-button-tool" data-command="fontGrow" title="${escapeHtml(commandTip('fontGrow'))}" aria-label="${escapeHtml(t('cmd.fontGrow'))}">${icon('plus')}</button>
        </span>
        <span class="stepper fb-line split-button" title="${escapeHtml(t('tip.lineSpacing'))}">
          <span class="stepper-icon" aria-hidden="true">${icon('lineSpacing')}</span>
          <input class="stepper-value" id="fb-line" type="text" inputmode="decimal" value="1.15" aria-label="${escapeHtml(t('tip.lineSpacing'))}" />
          <button class="tool-button split-arrow" data-command="lineSpacing" data-menu-only="1" title="${escapeHtml(t('cmd.lineSpacing'))}" aria-label="${escapeHtml(t('cmd.lineSpacing'))}" aria-haspopup="true">${icon('chevronDown')}</button>
        </span>
      </div>
      <span class="tool-sep" aria-hidden="true"></span>
      ${group(['bold', 'italic', 'underline', 'strike', 'superscript', 'subscript'])}
      <span class="tool-sep" aria-hidden="true"></span>
      <div class="tool-group">${split('textColor', 'textColor', 'tip.textColor')}${split('highlight', 'highlight', 'tip.highlight')}${toolButton('clearFormat')}</div>
      <span class="tool-sep" aria-hidden="true"></span>
      ${group(['alignLeft', 'alignCenter', 'alignRight', 'alignJustify'])}
      <span class="tool-sep" aria-hidden="true"></span>
      ${group(['bullets', 'numbering', 'checklist', 'outdent', 'indent'])}
      <span class="tool-sep" aria-hidden="true"></span>
      ${group(['showMarks', 'wordCount'])}
    </div>
  </div>`;
}

/** The styles in the format bar's list; the document's own ones come and go with it. */
const styleOptionsHtml = () => styleList(activeDoc()?.model).map(([s, label, glyph]) => `<option value="${escapeHtml(s)}" data-icon="${glyph}">${escapeHtml(label)}</option>`).join('');

function fontList() {
  const base = ['Malgun Gothic', '맑은 고딕', 'Segoe UI', 'Arial', 'Calibri', 'Cambria', 'Georgia', 'Times New Roman', 'Verdana', 'Tahoma', 'Consolas', 'Courier New', 'Batang', 'Gulim', 'Dotum', 'Gungsuh', 'Nanum Gothic', 'Nanum Myeongjo', 'Noto Sans KR', 'Apple SD Gothic Neo', 'Helvetica'];
  const list = state.fonts.length ? state.fonts : base;
  return [...new Set(['', ...list])].map((f) => f || t('font.default'));
}

function renderToolbarState() {
  for (const element of root.querySelectorAll('#toolbar [data-command], #formatbar [data-command], #menubar .titlebar-panels [data-command]')) {
    const id = element.dataset.command;
    if (!commands[id]) continue;
    element.disabled = !commandEnabled(id);
    if (element.classList.contains('split-arrow') || element.closest('.stepper')) continue;
    const checked = commands[id]?.checked?.();
    element.classList.toggle('active', Boolean(checked));
    if (checked !== undefined) element.setAttribute('aria-pressed', String(Boolean(checked)));
  }
  renderZoom();
}

/** The format bar follows the caret: style, font, size, marks, alignment, lists. */
function renderFormatState() {
  const bar = root.querySelector('#formatbar');
  if (!bar) return;
  const kind = activeKind();
  if (kind) { kind.formatbarState(bar); renderToolbarState(); return; }
  for (const el of bar.querySelectorAll('select, input')) el.disabled = !onDoc();
  if (!onDoc() || !lastRange) { renderToolbarState(); return; }
  const r = fmt.editableRoot(lastRange.startContainer);
  if (!r) return;
  const block = fmt.selectedBlocks(r)[0];
  const marks = fmt.currentMarks();
  const styleSel = bar.querySelector('#fb-style');
  const fontSel = bar.querySelector('#fb-font');
  const size = bar.querySelector('#fb-size');
  const own = JSON.stringify((activeDoc()?.model.styles ?? []).filter((s) => s.name).map((s) => [s.id, s.name]));
  if ((styleSel.dataset.own ?? '[]') !== own) { styleSel.innerHTML = styleOptionsHtml(); styleSel.dataset.own = own; }
  setSelect(styleSel, fmt.caretElement()?.closest?.('[data-cs]')?.dataset.cs ?? fmt.blockStyle(block));
  // Several fonts or sizes in the selection: the boxes are empty.
  const mixed = fmt.mixedText();
  if (mixed.font) {
    if (!fontSel.querySelector('[data-mixed]')) fontSel.insertAdjacentHTML('afterbegin', '<option data-mixed value="" hidden></option>');
    setSelect(fontSel, '');
  }
  const fontName = mixed.font ? null : [...fontSel.options].find((o) => o.value.toLowerCase() === marks.font.toLowerCase())?.value ?? null;
  if (fontName) setSelect(fontSel, fontName);
  else if (!mixed.font) {
    if (!fontSel.querySelector('[data-extra]') && marks.font) fontSel.insertAdjacentHTML('beforeend', `<option data-extra value="${escapeHtml(marks.font)}" data-font="${escapeHtml(marks.font)}">${escapeHtml(marks.font)}</option>`);
    const extra = fontSel.querySelector('[data-extra]');
    if (extra) { extra.value = marks.font; extra.textContent = marks.font; extra.dataset.font = marks.font; setSelect(fontSel, marks.font); }
  }
  if (document.activeElement !== size) size.value = mixed.size ? '' : String(marks.size);
  const line = bar.querySelector('#fb-line');
  if (line && document.activeElement !== line) line.value = String(fmt.currentLineSpacing(r));
  renderToolbarState();
}

function setSelect(select, value) {
  if (select && select.value !== value) setSelectValue(select, value);
}

function renderZoom() {
  const input = root.querySelector('#zoom-value');
  const percent = officeDoc() ? Math.round(officeDoc().editor.zoomPercent?.() ?? (officeDoc().editor.zoom ?? 1) * uiZoom() * 100) : Math.round(state.settings.zoom * 100);
  if (input && document.activeElement !== input) input.value = onAny() ? `${percent}%` : '—';
  const status = root.querySelector('[data-status-zoom]');
  if (status) status.textContent = `${percent}%`;
}

/** The window can never be so narrow that toolbar buttons or menus are hidden: in one row where the
 *  screen is wide enough for it; on a smaller one, and in the browser, the bars go on in a further row (suite.css). */
function updateMinimumWidth() {
  requestAnimationFrame(() => {
    const widthOf = (selector) => [...root.querySelectorAll(selector)].reduce((sum, el) => sum + el.scrollWidth, 0);
    const toolbar = root.querySelector('#toolbar');
    // Hidden (the start page) the bars measure nothing: the width is taken when they show.
    if (!toolbar || !toolbar.offsetParent || !toolbar.querySelector('.toolbar-left')?.scrollWidth) return;
    const menusWidth = [...root.querySelectorAll('.app-brand, #menubar > .menubar-item, .menubar-sep, .window-controls, .titlebar-panels')].reduce((sum, el) => sum + el.offsetWidth + 2, 40);
    const style = getComputedStyle(toolbar);
    const pad = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 30;
    const rowOf = (selector) => { const box = root.querySelector(selector); return box ? [...box.children].reduce((sum, el) => sum + el.offsetWidth + 3, 0) : 0; };
    const needed = Math.ceil(Math.max(menusWidth, rowOf('#toolbar .toolbar-left') + widthOf('#toolbar .toolbar-right') + widthOf('#toolbar .qat-group') + pad, rowOf('#formatbar .toolbar-left') + pad));
    const width = Math.min(Math.ceil(needed * uiZoom()), Math.max(640, Math.floor((globalThis.screen?.availWidth || needed) * 0.94)));
    if (Math.abs(width - state.minWidth) < 1) return;
    state.minWidth = width;
    native.setMinimumSize(width, Math.round(Math.min(600 * Math.max(1, uiZoom()), (globalThis.screen?.availHeight || 900) * 0.9))).then((applied) => { if (applied === false && state.minWidth === width) state.minWidth = 0; });
  });
}

// ───────────────────────── tabs, panels, ruler, status bar

function renderTabs() {
  const host = root.querySelector('#tabs');
  if (!host) return;
  host.innerHTML = `<div class="tab-strip" role="tablist">${state.docs.filter((doc) => !doc.windowHidden).map((doc) => `<div class="tab ${doc.id === state.activeId ? 'active' : ''} ${isDirty(doc) || doc.typingDirty ? 'dirty' : ''}" data-tab="${doc.id}" role="tab" aria-selected="${doc.id === state.activeId}" title="${escapeHtml(doc.path ?? doc.name)}">${icon(fileIcon(doc.path ?? `${doc.name}.${TYPE_EXT[doc.type ?? 'word']}`), 'icon tiny')}<span class="tab-name">${escapeHtml(doc.name)}</span><span class="tab-dirty">●</span><button class="tab-close" data-tab-close="${doc.id}" title="${escapeHtml(t('cmd.closeTab'))}" aria-label="${escapeHtml(t('cmd.closeTab'))}">${icon('close')}</button></div>`).join('')}</div>
    <span class="tab-tools">
      <button class="tab-scroll" data-tab-scroll="-1" title="${escapeHtml(t('tip.tabsLeft'))}" aria-label="${escapeHtml(t('tip.tabsLeft'))}">${icon('chevronLeft')}</button>
      <button class="tab-scroll" data-tab-scroll="1" title="${escapeHtml(t('tip.tabsRight'))}" aria-label="${escapeHtml(t('tip.tabsRight'))}">${icon('chevronRight')}</button>
      <button class="tab-add" data-command="newMenu" title="${escapeHtml(t('tip.newMenu'))}" aria-label="${escapeHtml(t('cmd.new'))}">${icon('plus')}</button>
    </span>`;
  const strip = host.querySelector('.tab-strip');
  strip.addEventListener('scroll', () => updateTabScroll(host), { passive: true });
  strip.addEventListener('wheel', (event) => { if (strip.scrollWidth > strip.clientWidth) { event.preventDefault(); strip.scrollLeft += event.deltaY || event.deltaX; } }, { passive: false });
  // The active tab is always in view.
  const active = strip.querySelector('.tab.active');
  if (active) {
    if (active.offsetLeft < strip.scrollLeft) strip.scrollLeft = active.offsetLeft;
    else if (active.offsetLeft + active.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = active.offsetLeft + active.offsetWidth - strip.clientWidth;
  }
  updateTabScroll(host);
}

/** The < and > buttons of the tab strip: usable only when there are tabs out of view on that side. */
function updateTabScroll(host = root.querySelector('#tabs')) {
  const strip = host?.querySelector('.tab-strip');
  if (!strip) return;
  const [left, right] = host.querySelectorAll('[data-tab-scroll]');
  left.disabled = strip.scrollLeft <= 0;
  right.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
}

/** Scrolls the tab strip by about a tab's width. */
function scrollTabs(direction) {
  const strip = root.querySelector('#tabs .tab-strip');
  if (!strip) return;
  strip.scrollBy({ left: direction * Math.max(120, strip.clientWidth * 0.6), behavior: 'smooth' });
}

const appApi = {
  state,
  fileFormats,
  extrasRun: (id) => run(id),
  extraStartCards: (card) => extras.startCards(card),
  suite,
  commands,
  settings: () => state.settings,
  updateSettings,
  notify,
  version: () => VERSION,
  doc: activeDoc,
  // The pages as they print, for their pictures in the left panel (nothing in the document is touched by it).
  pagesOf: async (doc) => printContent(doc, objects.api.forPaper(await native.core('fromEditor', { doc: doc.model, parts: doc.view.editorParts() }))),
  word: () => word.api,
  objects: () => objects.api,
  view,
  onDoc,
  run,
  edit,
  commit,
  changeModel,
  sectionPage,
  editorRoot,
  flushTyping,
  lastRange: () => lastRange,
  rememberRange,
  fonts: fontList,
  setPaper,
  setOrientation,
  setMargins,
  marginPresets: MARGIN_PRESETS,
  findStep,
  runFind,
  replaceOne,
  replaceAll: replaceAllMatches,
  revealRange,
  colorMenu,
  pickColor,
  insertEquation,
  insertEquationTex,
  latexCall: (what, ...args) => kinds.latex.called(what, ...args),
  insertPictureFile,
  insertShape,
  insertText: (text) => edit('symbol', () => fmt.insertText(text)),
  insertHtml: (label, html) => edit(label, () => fmt.insertHtml(html)),
  renderRightPanel: () => renderRightPanel(),
  renderLeftPanel: () => renderLeftPanel(),
  renderRuler: () => renderRuler(),
  authorName,
  showError,
  selectedObject: () => state.object,
  goHistory,
  showComment,
  revealElement,
};

/** The bottom panel's History: back or forward to a step of the active document. */
function goHistory(index) {
  const doc = activeDoc();
  if (!doc) return;
  flushTyping();
  const step = doc.history.go(index);
  if (step) applyStep(doc, step);
}

/** Selects a comment's text and opens it in the Review panel. */
function showComment(id) {
  const v = view();
  if (!v) return;
  const span = selectComment(v.body, id);
  if (span) { rememberRange(); v.reveal(span); }
  updateSettings({ rightOpen: true, rightTab: 'review' }, { quiet: true });
}

/** Scrolls to an element of the text and puts the caret at its start (or selects a picture). */
function revealElement(el) {
  const v = view();
  if (!v || !el) return;
  const range = document.createRange();
  if (el.tagName === 'IMG' || el.tagName === 'TABLE') range.selectNode(el); else { range.selectNodeContents(el); range.collapse(true); }
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  rememberRange();
  v.reveal(el);
}

function renderBottom() {
  const host = root.querySelector('#bottom-panel');
  if (!host || (state.showStart && !state.transitioning)) return;
  const kind = activeKind();
  if (kind) { const memo = rememberOfficeFocus(host); kind.renderBottom(host, state.settings.bottomOpen); restoreOfficeFocus(host, memo); return; }
  renderBottomPanel(appApi, host);
}

function rememberPanelFocus(host) {
  const el = document.activeElement;
  if (!el || !host.contains(el)) return null;
  const key = el.dataset.insp ?? el.dataset.find ?? el.dataset.nav;
  return key ? { key, start: el.selectionStart, end: el.selectionEnd } : null;
}
function restorePanelFocus(host, memo) {
  if (!memo) return;
  const el = host.querySelector(`[data-insp="${memo.key}"], [data-find="${memo.key}"], [data-nav="${memo.key}"]`);
  if (!el) return;
  el.focus({ preventScroll: true });
  try { if (memo.start !== null && memo.start !== undefined) el.setSelectionRange(memo.start, memo.end); } catch { /* not text */ }
}

function renderLeftPanel() {
  const host = root.querySelector('#left-panel');
  if (!host || (state.showStart && !state.transitioning)) return;
  const kind = activeKind();
  if (kind) { const memo = rememberOfficeFocus(host); keepPlace(host, officeDoc().id, () => kind.renderLeft(host, state.settings.leftOpen && !state.focusMode)); fitSidePanel('left'); restoreOfficeFocus(host, memo); return; }
  const memo = rememberPanelFocus(host);
  renderNavigator(appApi, host);
  fitSidePanel('left');
  restorePanelFocus(host, memo);
}

/** The panel's own tab at the last drawing (a command that chose another one wants it seen). */
let rightWanted = '';
function renderRightPanel() {
  const host = root.querySelector('#right-panel');
  if (!host || (state.showStart && !state.transitioning)) return;
  // The assistant's tab on top: the panel's own contents wait. A field that is about to go hands in what was typed.
  const want = activeKind() ? `${officeDoc().type}:${panelStates[officeDoc().type]?.right}` : `word:${state.settings.rightTab}`;
  if (want !== rightWanted && want.split(':')[0] === rightWanted.split(':')[0]) extras.leaveAssist();
  rightWanted = want;
  if (extras.assistDrawn(host)) { fitSidePanel('right'); return; }
  if (extras.assistOpen() || host.querySelector('[data-assist-host]')) { if (host.contains(document.activeElement)) document.activeElement.blur(); }
  drawRightPanel(host);
  extras.decorateAssist(host);
  fitSidePanel('right');
}
function drawRightPanel(host) {
  const kind = activeKind();
  if (kind) {
    const active = document.activeElement;
    if (active && host.contains(active) && active.matches('input[type="text"], input[type="number"], input:not([type]), textarea')) return;
    const memo = rememberOfficeFocus(host);
    const scroll = host.querySelector('.panel-body')?.scrollTop ?? 0;
    kind.renderRight(host, state.settings.rightOpen && !state.focusMode);
    const body = host.querySelector('.panel-body');
    body?.insertAdjacentHTML('afterbegin', embedded.panelHtml());
    if (body) body.scrollTop = scroll;
    restoreOfficeFocus(host, memo);
    return;
  }
  const active = document.activeElement;
  // Typing in a field of the panel: only the values change, the field keeps its text.
  if (active && host.contains(active) && active.matches('input[type="text"], input:not([type]), textarea')) { refreshInspectorValues(appApi, host); return; }
  const memo = rememberPanelFocus(host);
  const scroll = host.querySelector('.panel-body')?.scrollTop ?? 0;
  renderInspector(appApi, host);
  const body = host.querySelector('.panel-body');
  body?.insertAdjacentHTML('afterbegin', embedded.panelHtml());
  if (body) body.scrollTop = scroll;
  restorePanelFocus(host, memo);
}

function rememberOfficeFocus(host) {
  const el = document.activeElement;
  if (!el || !host.contains(el) || !el.dataset.f) return null;
  return { key: el.dataset.f, start: el.selectionStart, end: el.selectionEnd };
}
function restoreOfficeFocus(host, memo) {
  if (!memo) return;
  const el = host.querySelector(`[data-f="${CSS.escape(memo.key)}"]`);
  if (!el) return;
  el.focus({ preventScroll: true });
  try { if (memo.start !== null && memo.start !== undefined) el.setSelectionRange(memo.start, memo.end); } catch { /* not text */ }
}

/** Clicks in the panels of a spreadsheet, presentation or PDF: tabs, fold, actions, segments. */
function officePanelClick(event) {
  const kind = activeKind();
  const target = event.target;
  const open = target.closest('[data-panel-open]');
  if (open) { const [side, tab] = open.dataset.panelOpen.split(':'); if (side === 'right') extras.leaveAssist(); panelStates[officeDoc().type][side] = tab; updateSettings({ [`${side}Open`]: true }, { quiet: true }); return true; }
  const tab = target.closest('[data-panel-tab]');
  if (tab) { const [side, id] = tab.dataset.panelTab.split(':'); if (side === 'right') extras.leaveAssist(); panelStates[officeDoc().type][side] = id; if (side === 'bottom' && !state.settings.bottomOpen) updateSettings({ bottomOpen: true }, { quiet: true }); else ({ left: renderLeftPanel, right: renderRightPanel, bottom: renderBottom })[side](); return true; }
  const fold = target.closest('[data-panel-fold]');
  if (fold) { const side = fold.dataset.panelFold; updateSettings({ [`${side}Open`]: !state.settings[`${side}Open`] }, { quiet: true }); return true; }
  const segment = target.closest('[data-seg]');
  if (segment) { kind.onSeg(segment.dataset.seg, segment.dataset.value); return true; }
  const act = target.closest('[data-act]');
  if (act) { Promise.resolve(kind.onAct(act.dataset.act)).catch(showError); return true; }
  return false;
}

function openPanel(side, tab) {
  updateSettings(side === 'left' ? { leftOpen: true, leftTab: tab } : { rightOpen: true, rightTab: tab }, { quiet: true });
}

function renderRuler() {
  const host = root.querySelector('#ruler');
  if (!host) return;
  const v = onDoc() ? view() : null;
  drawRuler(host, v, { unit: state.settings.unit, lastRange, zoom: state.settings.zoom });
}

function renderPageStatus() {
  const el = root.querySelector('[data-status-page]');
  const v = view();
  if (el && v) el.querySelector('span').textContent = t('status.page', { n: v.currentPage() + 1, total: v.pages });
}

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const doc = state.showStart ? null : activeDoc();
  const v = doc?.view;
  const words = v ? wordsShown(doc, v) : 0;
  if (doc?.editor) { renderOfficeStatus(bar, doc); return; }
  const notice = state.notice ? `<span class="status-notice ${state.notice.kind}">${icon(state.notice.kind === 'error' ? 'error' : state.notice.kind === 'warning' ? 'warning' : state.notice.kind === 'success' ? 'check' : 'info')}<span>${escapeHtml(state.notice.text)}</span></span>` : '';
  const items = doc ? [
    `<button class="status-item" data-status-page data-command="goToPage" title="${escapeHtml(commandTip('goToPage'))}">${icon('pagesPanel')}<span>${escapeHtml(t('status.page', { n: v.currentPage() + 1, total: v.pages }))}</span></button>`,
    `<button class="status-item" data-command="wordCount" title="${escapeHtml(commandTip('wordCount'))}">${icon('wordCount')}<span>${escapeHtml(t('status.words', { n: words.toLocaleString() }))}</span></button>`,
    `<span class="status-item" title="${escapeHtml(t('tip.format'))}">${icon(fileIcon(doc.path ?? 'x.odocx'))}<span>${escapeHtml((doc.format ?? doc.kind ?? 'odocx').toUpperCase())}</span></span>`,
    state.editingPart ? `<button class="status-item modified" data-command="closeHeader" title="${escapeHtml(t('cmd.closeHeader'))}">${icon(state.editingPart.toLowerCase().includes('header') ? 'header' : 'footer')}<span>${escapeHtml(t('status.editingPart', { part: t(`part.${state.editingPart}`) }))}</span></button>` : '',
    `<button class="status-item ${state.settings.trackChanges ? 'modified' : ''}" data-command="trackChanges" title="${escapeHtml(commandTip('trackChanges'))}">${icon('trackChanges')}<span>${escapeHtml(t(state.settings.trackChanges ? 'status.trackOn' : 'status.trackOff'))}</span></button>`,
    `<button class="status-item" data-command="spellcheck" title="${escapeHtml(commandTip('spellcheck'))}">${icon('spellcheck')}<span>${escapeHtml(t(state.settings.spellcheck ? 'status.spellOn' : 'status.spellOff'))}</span></button>`,
    isDirty(doc) || doc.typingDirty ? `<span class="status-item modified">${icon('edit')}<span>${escapeHtml(t('status.modified'))}</span></span>` : '',
  ].join('') : `<span class="status-item">${icon('home')}<span>${escapeHtml(t('status.start'))}</span></span>`;
  const right = doc ? `<span class="grow"></span>
    <span class="status-views">${['viewPrint', 'viewWeb', 'focusMode'].map((id) => `<button class="status-item ${commands[id].checked() ? 'active' : ''}" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(commands[id].label))}">${icon(commands[id].icon)}</button>`).join('')}</span>
    <span class="stepper status-zoom"><button class="stepper-button" data-command="zoomOut" title="${escapeHtml(commandTip('zoomOut'))}" aria-label="${escapeHtml(t('cmd.zoomOut'))}">${icon('minus')}</button><button class="stepper-value status-zoom-value" data-command="zoom100" data-status-zoom title="${escapeHtml(commandTip('zoom100'))}">${Math.round(state.settings.zoom * 100)}%</button><button class="stepper-button" data-command="zoomIn" title="${escapeHtml(commandTip('zoomIn'))}" aria-label="${escapeHtml(t('cmd.zoomIn'))}">${icon('plus')}</button></span>` : '<span class="grow"></span>';
  bar.innerHTML = `${items}${notice}${right}<span class="status-grip-space"></span>`;
}

function renderOfficeStatus(bar, doc) {
  const notice = state.notice ? `<span class="status-notice ${state.notice.kind}">${icon(state.notice.kind === 'error' ? 'error' : state.notice.kind === 'warning' ? 'warning' : state.notice.kind === 'success' ? 'check' : 'info')}<span>${escapeHtml(state.notice.text)}</span></span>` : '';
  const kind = kinds[doc.type];
  const fmtLabel = `<span class="status-item" title="${escapeHtml(t('tip.format'))}">${icon(fileIcon(doc.path ?? `x.${TYPE_EXT[doc.type]}`))}<span>${escapeHtml((doc.format ?? TYPE_EXT[doc.type]).toUpperCase())}</span></span>`;
  const modified = isDirty(doc) ? `<span class="status-item modified">${icon('edit')}<span>${escapeHtml(t('status.modified'))}</span></span>` : '';
  const percent = Math.round(doc.editor.zoomPercent?.() ?? (doc.editor.zoom ?? 1) * uiZoom() * 100);
  bar.innerHTML = `${kind.status(doc.editor)}${fmtLabel}${modified}${notice}<span class="grow"></span>
    <span class="stepper status-zoom"><button class="stepper-button" data-command="zoomOut" title="${escapeHtml(commandTip('zoomOut'))}" aria-label="${escapeHtml(t('cmd.zoomOut'))}">${icon('minus')}</button><button class="stepper-value status-zoom-value" data-command="zoom100" data-status-zoom title="${escapeHtml(commandTip('zoom100'))}">${percent}%</button><button class="stepper-button" data-command="zoomIn" title="${escapeHtml(commandTip('zoomIn'))}" aria-label="${escapeHtml(t('cmd.zoomIn'))}">${icon('plus')}</button></span><span class="status-grip-space"></span>`;
}

/** The number of words for the status bar. In a long text counting takes half a second: there it is done when nothing else is. */
function wordsShown(doc, v) {
  if (v.body.childElementCount < 1500 && v.body.textContent.length < 150000) return countWords(v);
  clearTimeout(doc.wordsTimer);
  doc.wordsTimer = setTimeout(() => (globalThis.requestIdleCallback ?? setTimeout)(() => {
    if (doc !== activeDoc() || state.showStart) return;
    doc.words = countWords(v);
    const el = root.querySelector('#statusbar [data-command="wordCount"] > span');
    if (el) el.textContent = t('status.words', { n: doc.words.toLocaleString() });
  }), 700);
  return doc.words ?? '…';
}

function countWords(v) {
  const text = `${v.body.innerText} ${v.notes.innerText}`;
  const m = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu);
  return m ? m.length : 0;
}

// ───────────────────────── start page and the 3D change

async function loadTemplates() {
  try {
    state.templates = await native.core('templates', { lang: lang() });
  } catch (error) {
    console.error(error);
    state.templates = [];
  }
  try {
    state.sheetTemplates = await native.core('sheet.templates', { lang: lang() });
  } catch {
    state.sheetTemplates = [];
  }
  try {
    state.slideTemplates = await kinds.slide.templates(true);
  } catch (error) {
    console.error(error);
    state.slideTemplates = [];
  }
  state.diagramExamples = startExamples();
  state.markdownExamples = markdownExamples();
  state.markdownTemplates = markdownTemplates();
  state.latexExamples = await latexExamples().catch((error) => { console.error(error); return []; });
  state.latexTemplates = await latexTemplates().catch(() => []);
  if (state.showStart) renderStartPage();
}

/** The picture of each diagram example on the start page. */
async function drawDiagramThumbs(host) {
  for (const el of host.querySelectorAll('img[data-diagram-thumb]')) {
    if (el.getAttribute('src')) continue;
    try {
      const src = await examplePicture(el.dataset.diagramThumb);
      if (!el.isConnected) return;
      el.src = src;
      el.hidden = false;
    } catch (error) { console.error(error); }
    await new Promise((resolve) => { setTimeout(resolve); });
  }
}

/** The top of each Markdown example's page in its tile. */
async function drawMarkdownThumbs(host) {
  for (const el of host.querySelectorAll('[data-markdown-thumb]')) {
    if (el.firstChild) continue;
    try {
      const html = await exampleLook(el.dataset.markdownThumb);
      if (!el.isConnected) return;
      el.innerHTML = `<span class="md md-paper" inert>${html}</span>`;
    } catch (error) { console.error(error); }
    await new Promise((resolve) => { setTimeout(resolve); });
  }
}

/** Draws each presentation template's first slide into its start page tile (cached per language). */
const slideThumbs = new Map();
async function drawSlideThumbs(host) {
  for (const el of host.querySelectorAll('[data-slide-thumb]')) {
    const id = el.dataset.slideThumb;
    const key = `${lang()}:${id}`;
    try {
      if (!slideThumbs.has(key)) {
        const pres = await native.core('slide.template', { id, lang: lang() });
        await prepareShapes({ slides: pres.slides.slice(0, 1) }).catch(() => {});
        slideThumbs.set(key, slideHtml(pres, pres.slides[0], 132));
      }
      if (!el.isConnected) return;
      el.innerHTML = slideThumbs.get(key);
      fitText(el);
    } catch (error) { console.error(error); }
  }
}

/** The top-left of each spreadsheet template, drawn small: cell text, fills and bold, at its column widths. */
const sheetThumbs = new Map();
function sheetThumbHtml(book, width = 132, height = 74) {
  const sheet = book.sheets[0];
  const scale = 0.36;
  const cells = new Map((sheet.cells ?? []).map((c) => [`${c.r}:${c.c}`, c]));
  const colW = (c) => (sheet.colWidths?.[c] ?? sheet.defaultColWidth ?? 72) * scale;
  const rowH = (r) => (sheet.rowHeights?.[r] ?? sheet.defaultRowHeight ?? 22) * scale;
  const cols = []; for (let c = 0, x = 0; x < width && c < 30; x += colW(c), c += 1) cols.push(c);
  const rows = []; for (let r = 0, y = 0; y < height && r < 40; y += rowH(r), r += 1) rows.push(r);
  const td = (r, c) => {
    const cell = cells.get(`${r}:${c}`);
    const st = (cell && book.styles?.[cell.s ?? 0]) || {};
    const text = cell ? String(cell.d ?? (typeof cell.v === 'object' && cell.v ? cell.v.e : cell.v ?? '')) : '';
    const css = [`width:${colW(c).toFixed(1)}px`, st.fill ? `background:${st.fill}` : '', st.bold ? 'font-weight:700' : '', (cell?.dColor ?? st.color) ? `color:${cell?.dColor ?? st.color}` : '',
      st.size ? `font-size:${Math.min(9, st.size * scale * 1.33).toFixed(1)}px` : '', cell?.k === 'n' ? 'text-align:right' : st.hAlign === 'center' ? 'text-align:center' : ''].filter(Boolean).join(';');
    return `<td style="${css}">${escapeHtml(text)}</td>`;
  };
  return `<table class="sheet-thumb-grid">${rows.map((r) => `<tr style="height:${rowH(r).toFixed(1)}px">${cols.map((c) => td(r, c)).join('')}</tr>`).join('')}</table>`;
}
async function drawSheetThumbs(host) {
  for (const el of host.querySelectorAll('[data-sheet-thumb]')) {
    const id = el.dataset.sheetThumb;
    const key = `${lang()}:${id}`;
    try {
      if (!sheetThumbs.has(key)) {
        const book = await native.core('sheet.template', { id, lang: lang() });
        native.core('sheet.close', { id: book.id }).catch(() => {});
        sheetThumbs.set(key, sheetThumbHtml(book));
      }
      if (!el.isConnected) return;
      el.innerHTML = sheetThumbs.get(key);
    } catch (error) { console.error(error); }
  }
}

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
  host.querySelector('.start-scroll').scrollTop = scrollTop;
  drawSlideThumbs(host);
  drawSheetThumbs(host);
  drawDiagramThumbs(host);
  drawMarkdownThumbs(host);
  suite.start.drawn();
  const bg = host.querySelector('.start-bg');
  startBackground?.destroy();
  if (state.settings.startShowBackground !== false) {
    startBackground = new AnimatedBackground(bg, { colors: backgroundColors, speed: () => state.settings.animationSpeed / 100, kind: state.settings.animation, vivid: true });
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
  const theme = themeNow(state.settings);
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

/** From the start page to the editor: the workspace turns in 3D (the kind set in the settings). */
async function showEditor() {
  if (!activeDoc()) return;
  const start = root.querySelector('#start-page');
  const main = root.querySelector('#main-view');
  state.showStart = false;
  state.transitioning = true;
  main.hidden = false;
  start.hidden = false;
  try {
    // (The text first: what the bars show of it would measure all of it once more.)
    docEl(activeDoc()).hidden = false;
    if (view()) layoutDoc(activeDoc());
    renderAll();
    if (view()) view().layoutIfNeeded(); else layoutDoc(activeDoc());
    await play(root.querySelector('#workspace'), start, main, transitionOptions());
  } finally {
    state.transitioning = false;
  }
  start.hidden = true;
  stopStartPage();
  renderAll();
  if (view()) view().layoutIfNeeded(); else layoutDoc(activeDoc());
  focusDoc(activeDoc());
  updateMinimumWidth();
}

/** The screen change as Settings → Screen change has it. */
function transitionOptions(back = false) {
  const s = state.settings;
  return { kind: s.transition, duration: s.transitionMs, ease: s.transitionEase, depth: s.transitionDepth, back };
}

/** The start page card's (or the settings window's) preview box plays the chosen change. */
function previewTransition(box) {
  playPreview(box ?? root.querySelector('#start-page .transition-preview'), transitionOptions());
}

/** Back to the start page (the Home button): the same turn the other way. */
/** Where a command is in the menus as they are shown ("Insert → Table…"), or null. */
function menuPath(id) {
  const label = commands[id] ? t(commands[id].label) : null;
  const find = (items, test) => {
    for (const item of items) {
      if (item === 'sep' || item.bar) continue;
      if (test(item)) return [item.label];
      const below = item.items && find(item.items, test);
      if (below) return [item.label, ...below];
    }
    return null;
  };
  const all = Object.entries(menus()).map(([name, items]) => [name, foldMenu(items)]);
  for (const test of [(x) => x.id === id, (x) => !x.id && x.label === label]) for (const [name, items] of all) { const path = find(items, test); if (path) return [t(`menu.${name}`), ...path].join(' → '); }
  return null;
}

let theTour = null;
const tour = () => (theTour ??= tourPart(appApi, {
  activeDoc: () => (state.showStart ? null : activeDoc()), activate, newOffice, menuPath,
  openBytes: (name, bytes) => openOfficeBytes(name, native.toBase64(bytes)),
  readGuide: () => native.openGuideWindow(t('cmd.tutorial'), 'tutorial'),
}));

/**
 * Asks whether to run the tutorial. At startup (`atStart`) only on the start page, while the setting
 * says so, and not under test automation; the answer's "show this at startup" goes to the settings.
 */
let askedTutorial = false; // once in a session: at startup, or when the start page is first shown
async function askTutorial({ atStart = false } = {}) {
  if (atStart && askedTutorial) return null;
  if (atStart && (!state.showStart || state.settings.askTutorial === false || globalThis.navigator?.webdriver)) return null;
  askedTutorial = true;
  const answer = await openTutorialAsk(appApi);
  if (!answer) return null;
  if (answer.ask !== (state.settings.askTutorial !== false)) updateSettings({ askTutorial: answer.ask }, { quiet: true });
  if (answer.run) run('tutorial');
  return answer;
}

async function showStartPage() {
  if (state.showStart && startPageShown) return;
  flushTyping();
  view()?.finishPartEdit();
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
  // (Started in an editor, with the last documents: asked when the start page is first shown.)
  if (globalThis.__myomnidocsBooted && !theTour?.state()) setTimeout(() => askTutorial({ atStart: true }).catch(showError), 300);
}

async function onStartAction(target) {
  const value = target.dataset.value;
  if (await suite.startAction(target.dataset.start, value)) return undefined;
  switch (target.dataset.start) {
    case 'open': return openWithDialog();
    case 'new': return newDocument();
    case 'new-sheet': return newOffice('sheet');
    case 'new-slide': return newOffice('slide');
    case 'new-pdf': return newOffice('pdf');
    case 'new-diagram': return newOffice('diagram');
    case 'diagram-example': return newOffice('diagram', { template: value });
    case 'diagram-gallery': return newDiagramFromGallery();
    case 'new-markdown': return newOffice('markdown');
    case 'markdown-example': return newOffice('markdown', { template: value });
    case 'new-latex': return newOffice('latex');
    case 'latex-example': return newOffice('latex', { template: value });
    case 'latex-gallery': return kinds.latex.desk.newFromTemplate();
    case 'slide-template': return newOffice('slide', { template: value });
    case 'sheet-template': return newOffice('sheet', { template: value });
    case 'paste-new': return pasteAsNew();
    case 'template': return newFromTemplate(value);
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
    case 'tutorial': return run('tutorial');
    case 'animation': updateSettings({ animation: value, backgroundKind: 'animated' }, { quiet: true }); return notify('info', t('notice.animation', { name: t(`animation.${value}`) }));
    case 'shuffle': {
      const others = ANIMATIONS.filter((kind) => kind !== state.settings.animation);
      const kind = others[Math.floor(Math.random() * others.length)];
      updateSettings({ animation: kind, backgroundKind: 'animated' }, { quiet: true });
      return notify('info', t('notice.animation', { name: t(`animation.${kind}`) }));
    }
    case 'still': return updateSettings({ backgroundKind: state.settings.backgroundKind === 'animated' ? 'still' : 'animated' });
    case 'transition': {
      updateSettings({ transition: value }, { quiet: true });
      previewTransition();
      return;
    }
    case 'transition-preview': return previewTransition();
    default: return undefined;
  }
}

// ───────────────────────── keys

let shortcutList = null;
const shortcuts = () => (shortcutList ??= Object.entries(commands).filter(([, c]) => c.key && c.key !== 'Alt+F4').map(([id, c]) => [id, c.key]));

function handleShortcut(event) {
  if (event.isComposing || dialogOpen()) return false;
  const key = keyOf(event);
  if (extras.keyFirst(key)) { event.preventDefault(); return true; }
  if (key === 'Ctrl+Tab' || key === 'Ctrl+Shift+Tab') {
    if (state.docs.length > 1) {
      const index = state.docs.indexOf(activeDoc());
      activate(state.docs[(index + (event.shiftKey ? -1 : 1) + state.docs.length) % state.docs.length]);
    }
    event.preventDefault();
    return true;
  }
  const inEditor = onDoc() && fmt.editableRoot(event.target) && view().el.contains(event.target);
  if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && plus.api.tabKey(event.shiftKey)) { event.preventDefault(); return true; }
  if (inEditor && (event.key === 'Tab') && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    const r = fmt.editableRoot(event.target);
    if (tables.caretCell(r)) { flushTyping(); tables.tabInTable(r, event.shiftKey); commit('table'); return true; }
    if (fmt.currentList(r)) { edit('indent', (x) => fmt.indent(x, event.shiftKey ? -1 : 1)); return true; }
    if (!event.shiftKey) edit('tab', () => fmt.insertHtml('<span class="tab" data-tab="1">\t</span>'));
    return true;
  }
  if (event.key === 'Escape' && view()?.editingPart) { view().finishPartEdit(); event.preventDefault(); return true; }
  if (event.key === 'Escape' && reader) { stopReading(); return true; }
  if (event.key === 'Escape' && state.painter) { state.painter = null; root.classList.remove('painting'); return true; }
  if (event.key === 'Escape' && state.focusMode) { toggleFocusMode(); return true; }
  // Escape: out of the text in a shape to the shape itself, then to the text around it.
  if (event.key === 'Escape' && inEditor && onDoc()) {
    const typed = document.activeElement?.matches('.bt') ? document.activeElement.closest('.shape') : null;
    const object = typed ?? (state.object?.isConnected && view().el.contains(state.object) ? state.object : null);
    if (object) {
      event.preventDefault();
      if (typed) { flushTyping(); leaveText(typed); }
      view().selectObject(typed);
      return true;
    }
  }
  // The arrow keys move a picture or shape behind or in front of the text (Shift: 10 pt at a time).
  if (event.key.startsWith('Arrow') && !event.ctrlKey && !event.altKey && !event.metaKey && inEditor && state.object && view().el.contains(state.object) && !typingIn(state.object)) {
    const step = event.shiftKey ? 10 : 1;
    const [dx, dy] = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (view().nudgeObject(dx, dy)) {
      event.preventDefault();
      clearTimeout(state.nudgeTimer);
      state.nudgeTimer = setTimeout(() => { view().layout(); commit('move'); }, 400);
      return true;
    }
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && inEditor && state.object && view().el.contains(state.object) && !typingIn(state.object)) {
    const object = state.object;
    edit('delete', () => { const group = groupHolding(object); object.remove(); fitGroup(group); view().selectObject(null); });
    event.preventDefault();
    return true;
  }
  // Several commands share a key (Ctrl+B in the word processor, the spreadsheet, the slides): the one that is usable now.
  const hits = shortcuts().filter(([, k]) => k === key);
  if (!hits.length) {
    if (!event.target.closest?.('input, textarea, select') && extras.handleKey(key)) { event.preventDefault(); return true; }
    return false;
  }
  const [id] = hits.find(([cid]) => commandEnabled(cid)) ?? hits[0];
  // In fields of the panels, the text keys stay the field's.
  if (event.target.closest?.('input, textarea, select') && ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'].includes(id)) return false;
  // The office editors take copy, cut and paste from the page's own events.
  if (officeDoc() && ['cut', 'copy', 'paste'].includes(id)) return false;
  if (officeDoc()?.editor.editing && ['selectAll'].includes(id)) return false;
  event.preventDefault();
  if (commandEnabled(id)) run(id);
  return true;
}

// ───────────────────────── events

function wireEvents() {
  root.addEventListener('mousedown', (event) => {
    // Toolbar buttons keep the caret where it is.
    if (event.target.closest('#toolbar button, #formatbar button, #menubar button, .status-item, .icon-select')) event.preventDefault();
  });
  root.addEventListener('click', (event) => {
    const target = event.target;
    if (target.closest('#right-panel .panel-rail-thin > .panel-fold') && extras.unfoldAssist()) return;
    if (target.closest('#message-bar, [data-assist-host], [data-assist-tab], [data-assist], [data-macro-run], .cloud-card')) { extras.click(event).catch(showError); return; }
    const speed = target.closest('#start-page [data-start-transition-speed]');
    if (speed) { updateSettings({ transitionMs: Number(speed.dataset.startTransitionSpeed) }, { quiet: true }); previewTransition(); return; }
    const start = target.closest('[data-start]');
    if (start && root.querySelector('#start-page').contains(start)) { onStartAction(start).catch(showError); return; }
    const tabScroll = target.closest('[data-tab-scroll]');
    if (tabScroll) { scrollTabs(Number(tabScroll.dataset.tabScroll)); return; }
    const tabClose = target.closest('[data-tab-close]');
    if (tabClose) { event.stopPropagation(); closeDocument(state.docs.find((doc) => doc.id === Number(tabClose.dataset.tabClose))).catch(showError); return; }
    const tab = target.closest('.tab-strip [data-tab]');
    if (tab) { if (!suite.tabs.wasDragged()) activate(state.docs.find((doc) => doc.id === Number(tab.dataset.tab))); return; }
    const menu = target.closest('[data-menu]');
    if (menu && root.querySelector('#menubar').contains(menu)) { if (menuKey() === menu.dataset.menu) closeMenu(); else openMenubarMenu(menu.dataset.menu); return; }
    if (activeKind() && (target.closest('#statusbar [data-panel-open]') || ['#left-panel', '#right-panel', '#bottom-panel'].some((sel) => root.querySelector(sel)?.contains(target))) && officePanelClick(event)) return;
    if (!activeKind() && root.querySelector('#left-panel')?.contains(target) && navigatorClick(appApi, event)) return;
    if (!activeKind() && root.querySelector('#right-panel')?.contains(target) && inspectorClick(appApi, event)) return;
    if (!activeKind() && root.querySelector('#bottom-panel')?.contains(target) && bottomPanelClick(appApi, event)) return;
    const command = target.closest('[data-command]');
    if (command) {
      const id = command.dataset.command;
      // A split button's arrow opens its menu; the button itself applies.
      const menuAnchor = command.classList.contains('split-arrow') || ['shapes', 'symbol', 'lineSpacing'].includes(id) ? command.closest('.split-button') ?? command : null;
      if (command.dataset.plain) { run('insertTable'); return; }
      if ((id === 'textColor' || id === 'highlight') && !command.dataset.menuOnly && onDoc()) {
        const last = id === 'textColor' ? state.lastColor : state.lastHighlight;
        if (last !== undefined) { edit(id, () => (id === 'textColor' ? fmt.setColor(last) : fmt.setHighlight(last))); return; }
      }
      run(id, menuAnchor ?? undefined);
      return;
    }
    const win = target.closest('[data-window]');
    if (win) { if (win.dataset.window === 'close') requestExit(); else native.windowCommand(win.dataset.window); }
  });
  root.addEventListener('change', (event) => {
    const el = event.target;
    if (el.closest?.('[data-assist-host]')) return;
    if (el.matches('[data-start-toggle]')) { updateSettings({ showStartPage: el.checked }, { quiet: true }); return; }
    if (el.matches('[data-start-random]')) { updateSettings({ animationRandom: el.checked }, { quiet: true }); return; }
    if (el.matches('[data-start-ease]')) { updateSettings({ transitionEase: el.value }, { quiet: true }); previewTransition(); return; }
    if (el.matches('[data-start-depth]')) { updateSettings({ transitionDepth: el.value }, { quiet: true }); previewTransition(); return; }
    if (el.matches('[data-start-transition-ms]')) { updateSettings({ transitionMs: Number(el.value) }, { quiet: true }); previewTransition(); return; }
    if (el.matches('[data-start-transition-back]')) { updateSettings({ transitionBack: el.checked }, { quiet: true }); return; }
    if (el.matches('[data-start-interval]')) { updateSettings({ animationInterval: Number(el.value) }, { quiet: true }); scheduleBackgroundRotation(); return; }
    if (el.id === 'zoom-value') { const n = parseFloat(el.value); if (n > 0) { if (officeDoc()) { officeDoc().editor.setZoom(n / 100 / uiZoom()); renderZoom(); renderStatus(); } else setZoom(n / 100); } return; }
    const kind = activeKind();
    if (kind && root.querySelector('#formatbar')?.contains(el)) { kind.formatbarChange(el); return; }
    if (kind && el.dataset.f && ['#left-panel', '#right-panel', '#bottom-panel'].some((sel) => root.querySelector(sel)?.contains(el))) { Promise.resolve(kind.onField(el.dataset.f, el.type === 'checkbox' ? String(el.checked) : el.value, el)).catch(showError); return; }
    if (el.id === 'fb-style') { edit('style', (r) => applyStyleTo(r, el.value, activeDoc().model)); return; }
    if (el.id === 'fb-font') { const value = el.value === t('font.default') ? '' : el.value; edit('font', () => fmt.setFont(value || view().doc.look?.font || state.settings.docFont || 'Malgun Gothic')); return; }
    if (el.id === 'fb-size') { const n = parseFloat(el.value); if (n > 0) edit('fontSize', (r) => fmt.setFontSize(r, Math.min(400, n))); return; }
    if (el.id === 'fb-line') { const n = parseFloat(el.value.replace(',', '.')); if (n > 0) edit('lineSpacing', (r) => fmt.setLineSpacing(r, n)); else renderFormatState(); return; }
    if (root.querySelector('#right-panel')?.contains(el)) { inspectorChange(appApi, event); return; }
    if (root.querySelector('#left-panel')?.contains(el)) navigatorInput(appApi, event);
  });
  root.addEventListener('submit', (event) => extras.submit(event));
  root.addEventListener('input', (event) => {
    const el = event.target;
    if (el.closest?.('[data-assist-host]')) { extras.input(event); return; }
    if (el.matches('[data-start-transition-ms]')) { state.settings.transitionMs = Number(el.value); (el.closest('.range-stepper') ?? el).nextElementSibling.textContent = `${el.value} ms`; storeSettings(store, state.settings); return; }
    if (el.matches('[data-start-speed]')) { state.settings.animationSpeed = Number(el.value); (el.closest('.range-stepper') ?? el).nextElementSibling.textContent = `${el.value}%`; storeSettings(store, state.settings); return; }
    if (el.matches('[data-start-opacity]')) { state.settings.startCardOpacity = Number(el.value); (el.closest('.range-stepper') ?? el).nextElementSibling.textContent = `${el.value}%`; root.querySelector('.start-inner')?.style.setProperty('--start-card-alpha', `${el.value}%`); storeSettings(store, state.settings); return; }
    if (activeKind()) { if (['notes', 'fnQuery', 'contents', 'toolQuery'].includes(el.dataset?.f)) activeKind().onField(el.dataset.f, el.value, el); return; }
    if (root.querySelector('#left-panel')?.contains(el)) { navigatorInput(appApi, event); return; }
    if (root.querySelector('#right-panel')?.contains(el) && el.type === 'color') inspectorChange(appApi, event);
  });
  root.addEventListener('keydown', (event) => {
    const el = event.target;
    // The line spacing field: ↑ / ↓ a tenth of a line.
    if (el.id === 'fb-line' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) { event.preventDefault(); run(event.key === 'ArrowUp' ? 'lineSpacingUp' : 'lineSpacingDown'); const r = lastRange && fmt.editableRoot(lastRange.startContainer); if (r) el.value = String(fmt.currentLineSpacing(r)); }
    if (['sh-size', 'sl-size', 'pdf-page'].includes(el.id) && event.key === 'Enter') { event.preventDefault(); el.dispatchEvent(new Event('change', { bubbles: true })); return; }
    if ((el.id === 'zoom-value' || el.id === 'fb-size' || el.id === 'fb-line') && event.key === 'Enter') { event.preventDefault(); el.dispatchEvent(new Event('change', { bubbles: true })); editorRoot(); }
    if (el.matches?.('[data-find="query"]') && event.key === 'Enter') { event.preventDefault(); findStep(event.shiftKey ? -1 : 1); }
    if (el.matches?.('[data-find="replace"]') && event.key === 'Enter') { event.preventDefault(); replaceOne(); }
  });
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;
    if (event.key === 'Alt' || event.key === 'F10') return;
    if (event.target.closest?.('input, textarea, select') && !event.ctrlKey && !event.metaKey && !/^F\d+$/.test(event.key)) return;
    handleShortcut(event);
  });
  // Alt alone opens the File menu (like a native menu bar).
  let altAlone = false;
  document.addEventListener('keydown', (event) => { altAlone = event.key === 'Alt' && !event.repeat; if (event.key !== 'Alt') altAlone = false; }, true);
  document.addEventListener('keyup', (event) => {
    if (event.key === 'Alt' && altAlone && !dialogOpen()) { event.preventDefault(); if (menuOpen()) closeMenu(); else openMenubarMenu('file'); }
    altAlone = false;
  });
  root.addEventListener('pointerover', (event) => {
    const menu = event.target.closest?.('[data-menu]');
    if (menu && menuOpen() && menuKey() && menuKey() !== menu.dataset.menu && Object.hasOwn(menuIcons(), menuKey())) openMenubarMenu(menu.dataset.menu);
  });
  root.addEventListener('auxclick', (event) => {
    const tab = event.target.closest('[data-tab]');
    if (tab && event.button === 1) closeDocument(state.docs.find((doc) => doc.id === Number(tab.dataset.tab))).catch(showError);
  });
  root.addEventListener('contextmenu', (event) => {
    if (event.target.closest('input, textarea')) return;
    if (event.defaultPrevented && officeDoc()) return;
    const tab = event.target.closest('[data-tab]');
    event.preventDefault();
    if (tab) {
      const doc = state.docs.find((d) => d.id === Number(tab.dataset.tab));
      contextMenu([{ label: t('cmd.save'), icon: 'save', run: () => saveDocument(doc).catch(showError) }, { label: t('cmd.print'), icon: 'print', key: 'Ctrl+P', run: () => Promise.resolve(activeDoc() === doc || activate(doc)).then(() => run('print')).catch(showError) }, 'sep', { label: t('cmd.closeTab'), icon: 'closeTab', run: () => closeDocument(doc).catch(showError) }, { label: t('cmd.closeAll'), icon: 'closeAll', run: () => closeAll().catch(showError) }, ...suite.tabs.items(doc)], { left: event.clientX, top: event.clientY });
      return;
    }
    // A heading of the navigator: what can be done to its part of the document.
    const navRow = event.target.closest('#left-panel [data-nav-heading]');
    if (navRow && onDoc()) {
      navigatorClick(appApi, { target: navRow });
      const ids = views.menus.navigator();
      if (ids.some((id) => id !== 'sep')) contextMenu(menuItems(ids), { left: event.clientX, top: event.clientY });
      return;
    }
    if (onDoc() && view().el.contains(event.target)) {
      // A table clicked: the caret goes into the cell under the pointer, so the table's commands are for it.
      const clickedTable = event.target.closest('.doc-body table');
      if (clickedTable && !clickedTable.contains(getSelection().anchorNode)) {
        const at = caretRangeAt(event.clientX, event.clientY);
        if (at && clickedTable.contains(at.startContainer)) { getSelection().removeAllRanges(); getSelection().addRange(at); }
      }
      rememberRange();
      const cell = tables.caretCell(fmt.editableRoot(event.target) ?? view().body);
      const textRoot = fmt.editableRoot(event.target) ?? view().body;
      const at = { left: event.clientX, top: event.clientY };
      // Only what suits the thing under the pointer: a picture, selected text, a table cell or the caret.
      const chosen = getSelection();
      const texted = Boolean(chosen.rangeCount) && !chosen.isCollapsed && chosen.toString().trim() !== '' && !event.target.closest('img, .shape, .math');
      const objected = Boolean(event.target.closest('.doc-body img, .doc-notes img, .doc-body .shape, .doc-body .math')) && !texted;
      const items = menuItems(objected ? ['cut', 'copy', 'paste', 'sep', 'link', 'comment', 'sep'] : texted ? WORD_TEXT_MENU : WORD_CARET_MENU);
      const change = review.changeAt(fmt.editableRoot(event.target) ?? view().body);
      if (change) items.push('sep', ...menuItems(['acceptChange', 'rejectChange']), 'sep');
      // (A table's commands under one name: the text's come first.)
      if (cell && !objected) {
        items.push('sep', { label: t('menu.table'), icon: 'table', items: menuItems(['rowAbove', 'rowBelow', 'colLeft', 'colRight', 'deleteRow', 'deleteCol', 'deleteTable', 'cellTop', 'cellMiddle', 'cellBottom', 'sep',
          'mergeCells', 'mergeRight', 'mergeDown', 'sortAsc', 'sortDesc', 'sep', ...objects.menus.table.context]) });
      }
      const mine = [...plus.api.contextItems(event.target), ...objects.api.contextItems(event.target)];
      if (mine.length) items.push('sep', ...mine);
      if (!objected) items.push('sep', { label: t('submenu.language'), icon: 'thesaurus', inline: false, items: menuItems(plus.menus.language) });
      const math = event.target.closest('.math');
      if (math) items.push('sep', { label: t('cmd.editEquation'), icon: 'equation', run: () => insertEquation(math) });
      const ALIGN_ICONS = { left: 'alignLeft', center: 'alignCenter', right: 'alignRight' };
      // A picture, shape or equation: how the text goes around it, where it sits, and its caption.
      const linked = event.target.closest('.doc-body > [data-sub], .doc-body > hr.subdoc, [data-sub-tab]');
      if (linked) items.push('sep', ...menuItems(['masterOpen', 'masterToggle', 'masterRefresh', 'masterUnlink']));
      const object = linked ? null : pressed(event.target.closest('.doc-body img, .doc-notes img, .doc-body .shape, .doc-body .math'), state.object);
      if (object) {
        view().selectObject(object);
        const place = placementOf(object);
        const apply = (change) => () => { flushTyping(); setPlacement(object, change); view().layout(); view().placeFrame(); commit('wrap'); renderRightPanel(); };
        const aligns = place.wrap === 'square' ? ['left', 'right'] : place.wrap === 'topBottom' ? ['left', 'center', 'right'] : [];
        items.push('sep', { label: t('submenu.wrap'), icon: 'imageWrap', items: [
          ...WRAPS.map((id) => ({ label: t(`wrap.${id}`), icon: WRAP_ICONS[id], checked: place.wrap === id, run: apply({ wrap: id }) })),
          ...(aligns.length ? ['sep', ...aligns.map((id) => ({ label: t(`wrap.align.${id}`), icon: ALIGN_ICONS[id], checked: place.align === id, run: apply({ align: id }) }))] : []),
        ] });
        if (view().body.contains(object)) items.push({ label: t('cmd.caption'), icon: 'caption', run: () => insertCaption(object).catch(showError) });
        if (object.matches('img[data-graphic]')) items.push({ label: t('cmd.editGraphic'), icon: 'editGraphic', run: () => word.api.editGraphic(null, object).catch(showError) });
      } else if (cell) {
        // A table: the text around it or not, where it sits, and its caption.
        const table = cell.table;
        const place = tablePlacementOf(table);
        const apply = (fn) => () => edit('wrap', () => { fn(); });
        const aligns = place.wrap === 'square' ? ['left', 'right'] : ['left', 'center', 'right'];
        items.push('sep', { label: t('submenu.wrap'), icon: 'imageWrap', inline: false, items: [
          ...TABLE_WRAPS.map((id) => ({ label: t(id === 'inline' ? 'wrap.tableInline' : `wrap.${id}`), icon: id === 'inline' ? 'table' : WRAP_ICONS[id], checked: place.wrap === id, run: apply(() => setTablePlacement(table, { wrap: id })) })),
          'sep', ...aligns.map((id) => ({ label: t(`wrap.align.${id}`), icon: ALIGN_ICONS[id], checked: place.align === id, run: apply(() => setTablePlacement(table, { align: id })) })),
        ] });
        if (view().body.contains(table)) items.push({ label: t('cmd.caption'), icon: 'caption', run: () => insertCaption(table).catch(showError) });
      }
      // Insert: a table, a picture, a shape, a text box, an equation, a symbol, a table of contents — at the caret.
      if (!objected) items.push('sep', { label: t('menu.insert'), icon: 'iconInsert', inline: false, items: [
        ...menuItems(['insertTable', 'picture']),
        { label: t('cmd.shapes'), icon: 'shapes', items: shapeMenu() },
        ...menuItems(['textBox', 'equation', 'symbol']),
        'sep',
        ...menuItems([...(object || cell ? [] : ['caption']), 'toc', 'figureList', 'updateToc']),
      ] });
      items.push(...embedded.contextItems('word'), ...extras.contextItems('word'), ...menuItems(['print']));
      spelling.menuAt(event).then((fixes) => contextMenu(items, at, objected || linked || object ? { fixes } : { fixes, look: textLook(textRoot), tools: menuItems(WORD_LOOK_TOOLS) }));
    }
  });
  // Copy / cut of a selected picture, shape or equation (text selections are the browser's own).
  document.addEventListener('copy', (event) => onCopyObject(event, false));
  document.addEventListener('cut', (event) => onCopyObject(event, true));
  root.addEventListener('dblclick', (event) => {
    if (event.target.closest('.tab-strip') && !event.target.closest('[data-tab]')) run('newMenu');
    const math = event.target.closest('.doc-body .math');
    if (math) insertEquation(math);
    // A chart, diagram or drawing: its own dialog, to edit it.
    const graphic = event.target.closest('.doc-body img[data-graphic]');
    if (graphic && !graphic.closest('[contenteditable="false"]')) word.api.editGraphic(null, graphic).catch(showError);
    else if (onDoc() && !plus.api.doubleClick(event.target)) objects.api.doubleClick(event.target);
  });
  // Ctrl+wheel over the pages zooms (in 10 % steps), as in other word processors.
  root.addEventListener('wheel', (event) => {
    if (!(event.ctrlKey || event.metaKey) || !onDoc() || !event.target.closest?.('.doc-scroll')) return;
    event.preventDefault();
    const now = state.settings.zoom;
    setZoom(Math.round((event.deltaY < 0 ? now + 0.1 : now - 0.1) * 10) / 10);
  }, { passive: false });
  root.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (event.target.closest('[data-window-drag]') && desktop) { if (event.detail >= 2) native.windowCommand('maximize'); else native.windowDrag(); return; }
    if (event.target.closest('[data-resize-grip]')) { event.preventDefault(); native.windowDrag('SouthEast'); return; }
    if (event.target.closest('#ruler')) { rulerPointerDown(appApi, event); return; }
    const split = event.target.closest('.splitter[data-split]');
    if (split) startSplit(event, split.dataset.split);
  });
  root.addEventListener('pointerup', () => { if (state.painter && onDoc()) setTimeout(() => { if (getSelection().toString()) pasteFormat(); }, 0); });
  document.addEventListener('selectionchange', () => {
    const v = view();
    const sel = getSelection();
    if (!v || !sel.rangeCount || !v.el.contains(sel.anchorNode) || !fmt.editableRoot(sel.anchorNode)) return;
    rememberRange();
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => {
      renderFormatState();
      renderRightPanel();
      renderRuler();
      renderPageStatus();
    }, 120);
  });
  watchSystemLook(() => updateSettings({ theme: state.settings.theme }, { quiet: true }));
  window.addEventListener('resize', () => { updateTabScroll(); renderRuler(); if (!state.minWidth) updateMinimumWidth(); if (state.settings.view === 'web') view()?.layout(); });
  window.addEventListener('beforeunload', () => saveSession());
  setInterval(autoSave, 15000);
}
let selectionTimer = 0;

/** Settings → Files: saved every few minutes (what is kept after a crash: suite/session.js). */
const autoSave = () => suite.autoSave((doc) => isDirty(doc) || doc.typingDirty);

/** A side panel's width: what was set, but never more than its share of the window, and never less than its title row needs. */
const SIDE_SHARE = 0.42;
const SIDE_LEAST = PANEL_LEAST;
const sideLeast = { left: SIDE_LEAST, right: SIDE_LEAST };
const sideWidth = (px, side) => `max(${sideLeast[side]}px, min(${px}px, ${SIDE_SHARE * 100}%))`;

/** The narrowest a side panel may be: its icon, name, tabs and fold button whole on one row. Measured, as the
 *  tabs differ by the kind of document, the assistant's open tabs, the language and the text size. */
function fitSidePanel(side) {
  const title = root.querySelector(`#${side}-panel > .side-title`);
  if (!title?.offsetParent) return; // folded or hidden: measured when it shows
  title.style.width = 'max-content';
  const least = Math.max(SIDE_LEAST, title.offsetWidth + 2); // (the panel's border, and a part of a pixel)
  title.style.width = '';
  if (least === sideLeast[side]) return;
  sideLeast[side] = least;
  root.style.setProperty(`--${side}-width`, sideWidth(state.settings[`${side}Width`], side));
  // The pages have another width beside it now.
  requestAnimationFrame(() => { renderRuler(); view()?.applySize(); officeDoc()?.editor.layout?.(); });
}

function startSplit(event, which) {
  event.preventDefault();
  if (which === 'bottom') { startBottomSplit(event); return; }
  const startX = event.clientX;
  const key = which === 'left' ? 'leftWidth' : 'rightWidth';
  // (As wide as it is shown: a small window shows less than what was set.)
  const start = root.querySelector(which === 'left' ? '#left-panel' : '#right-panel')?.offsetWidth || state.settings[key];
  const least = sideLeast[which];
  const most = Math.min(PANEL_MOST, Math.max(least, Math.floor((root.querySelector('#editor-grid')?.clientWidth ?? 1300) * SIDE_SHARE)));
  document.body.classList.add('splitting');
  const move = (e) => {
    const dx = e.clientX - startX;
    const width = Math.round(Math.min(most, Math.max(least, start + (which === 'left' ? dx : -dx))));
    state.settings[key] = width;
    root.style.setProperty(which === 'left' ? '--left-width' : '--right-width', sideWidth(width, which));
    renderRuler();
  };
  const up = () => {
    document.body.classList.remove('splitting');
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    storeSettings(store, state.settings);
    view()?.applySize();
    officeDoc()?.editor.layout?.();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
}

/** Dragging the line above the bottom panel: its height (kept in the settings). */
function startBottomSplit(event) {
  const startY = event.clientY;
  const start = state.settings.bottomHeight;
  const center = root.querySelector('#center');
  document.body.classList.add('splitting-v');
  const move = (e) => {
    const most = Math.max(90, Math.min(520, (center?.clientHeight ?? 600) - 160));
    const height = Math.round(Math.min(most, Math.max(90, start - (e.clientY - startY))));
    state.settings.bottomHeight = height;
    root.style.setProperty('--bottom-height', `${height}px`);
  };
  const up = () => {
    document.body.classList.remove('splitting-v');
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    storeSettings(store, state.settings);
    view()?.applySize();
    officeDoc()?.editor.layout?.();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
}

async function loadFonts() {
  try {
    const families = await native.systemFonts();
    if (families?.length) {
      state.fonts = [...new Set(families)].sort((a, b) => a.localeCompare(b)).slice(0, 800);
      renderFormatbar();
      renderFormatState();
      updateMinimumWidth();
    }
  } catch { /* the built-in list */ }
}

async function boot() {
  // Each start: the side panels as narrow as they go (fitSidePanel gives each editor's tabs their room).
  Object.assign(state.settings, { leftWidth: PANEL_LEAST, rightWidth: PANEL_LEAST });
  applyTheme(themeNow(state.settings));
  applyUiZoom(state.settings.uiZoom);
  initKinds();
  renderShell();
  wireEvents();
  loadTemplates();
  if (desktop) {
    state.maximized = await native.isMaximized();
    native.onWindowResized(async () => {
      const maximized = await native.isMaximized();
      if (maximized !== state.maximized) { state.maximized = maximized; renderMenubar(); }
    });
    native.onCloseRequested(() => requestExit().then(() => false));
    const allowed = new Set(['updateSettings', 'notify', 'insertEquationTex', 'extrasRun', 'latexCall']);
    tauriApi('event').then(({ listen }) => listen('app-call', (event) => {
      const { method, args } = event.payload ?? {};
      if (allowed.has(method)) appApi[method](...(args ?? []));
    }));
  } else {
    const guard = () => false;
    guard.hasUnsaved = () => state.docs.some((doc) => isDirty(doc) || doc.typingDirty);
    native.onCloseRequested(guard);
  }
  native.onFileDrop((files, at) => dropFiles(files, at), (on) => root.querySelector('.drop-overlay')?.classList.toggle('visible', on));
  const startup = await native.startupFiles().catch(() => []);
  native.setOpenIn(state.settings.openIn === 'window');
  native.onOpenFiles(async (paths) => { for (const path of paths) await openFile({ path }).catch(showError); });
  state.showStart = true;
  renderAll();
  requestAnimationFrame(() => native.showWindow());
  const restored = await restoreSession().catch(() => 0);
  const wantStart = !startup.length && (state.settings.showStartPage || !state.docs.length);
  if (restored) renderAll();
  for (const path of startup) await openFile({ path }).catch(showError);
  if (!wantStart && state.showStart && activeDoc()) await showEditor();
  globalThis.__myomnidocsBooted = true;
  // On the start page only: run the tutorial? (Not when a file was opened, nor under test automation.)
  if (state.showStart) setTimeout(() => askTutorial({ atStart: true }).catch(showError), 700);
  if (native.menuWindows) setTimeout(() => native.windowOrigin().then((o) => native.prepareMenuWindow(o.label)).catch(() => {}), 1200);
  if (restored) notify('info', t('notice.restored', { n: restored }));
  loadFonts();
}

// Tests drive the app through this (smoke runs in a real window).
globalThis.__myomnidocs = { askTutorial, tour, word: word.api, plus: plus.api, objects: objects.api, views: views.api, pagedContent, printContent, state, panelState, commands, kinds, run, newOffice, openOfficeBytes, activeEditor: activeEditorOf, openFile, newDocument, newFromTemplate, saveDocument, modelOf, activeDoc, view, edit, commit, undo, redo, flushTyping, showStartPage, showEditor, updateSettings, transitionRunning, setZoom, changeModel, setOrientation, setPaper, setMargins, closeDocument, api: appApi, get extras() { return extras.api; }, suite: suite.api };

boot().catch((error) => {
  console.error(error);
  native.showWindow();
  root.innerHTML = `<pre class="boot-error">${escapeHtml(String(error?.stack ?? error))}</pre>`;
});
