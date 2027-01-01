// MyTextMaster: the main window. Menu bar (as the title bar), toolbar, document tabs, side panels
// (Explorer / Outline / Documents · Information / Bookmarks / Find in files), the editor with its
// preview or WYSIWYG view, viewers (pictures, video, audio, PDF, hex, the user's guide), the bottom
// panel (Problems / Log), the status bar and the start page. State lives in `state`; render*() draw it.
import DOMPurify from 'dompurify';
import { EditorSelection, Text } from '@codemirror/state';
import appIconUrl from '../assets/icon-256.png';
import { TextEditor, LANGUAGE_NAMES, languageName } from './editor/cm.js';
import { SplitView } from './editor/splitview.js';
import { STYLE_COUNT, clearStyle, jumpToMark, markWithStyle } from './editor/marks.js';
import { loadLanguages, UDL_PREFIX } from './editor/udl.js';
import { showCompare } from './ui/compareview.js';
import { columnValues, offsetAtColumn, visualColumn } from './domain/columnedit.js';
import { PLUGIN_API_VERSION, PLUGIN_TEMPLATE, installPlugin, loadPlugins, pluginStorage, renderPluginManager, runPluginCommand, runPluginHook, setPluginStorage } from './ui/plugins.js';
import pluginGuideKo from '../doc/PluginGuide.md?raw';
import pluginGuideEn from '../doc/PluginGuide.en.md?raw';
import { renderLanguageEditor } from './ui/udleditor.js';
import { runInWindow, useWindows } from './ui/winbridge.js';
import { docIcon, fileIcon } from './domain/filetypes.js';
import { codePoints, loadRecentEmoji, pushRecentEmoji } from './domain/emoji.js';
import { loadRecentSymbols, pushRecentSymbol, clearRecentSymbols } from './domain/symbols.js';
import { keyOf, sameKey as matches, loadShortcutOverrides, overridesOf, storeShortcutOverrides } from './domain/keys.js';
import { CHARSET_GROUPS, charsetName } from './domain/charsets.js';
import { foldLevel } from './editor/foldlevel.js';
import { hiddenBlocks, hideSelectedLines, showHiddenLines } from './editor/hidelines.js';
import { FIND_LIMIT, findAllIn, queryFor } from './editor/findall.js';
import { PROJECT_EXT, SESSION_EXT, addToProject, loadProjects, newProject, parseProject, parseSession, projectText, pushClip, asciiRows, removeFromProject, sessionText, storeProjects } from './domain/workspace.js';
import { ignoreWord, misspelledAt, misspellings, nextMisspelling, setUserWords, suggest, wordsIn } from './editor/spell.js';
import { bookmarkLines, clearBookmarks, gotoBookmark, setBookmarkLines, toggleBookmark } from './editor/bookmarks.js';
import { inlineImages, imageMarkup, isImageFile } from './editor/images.js';
import { Preview } from './ui/preview.js';
import { Wysiwyg } from './ui/wysiwyg.js';
import { SheetView } from './ui/sheet.js';
import { speedOf } from './ui/background.js';
import { isTableName } from './domain/csv.js';
import { HexEditor, toHex } from './ui/hexeditor.js';
import { LARGE_FILE, LargeEditor } from './ui/largeeditor.js';
import { PagedBytes } from './domain/pagedbytes.js';
import { showViewer } from './ui/viewers.js';
import { renderLeft, renderRight, renderBottom } from './ui/panels.js';
import { mdTagBarHtml, mdTagById } from './ui/mdtags.js';
import { showThemePicker, closeThemePicker } from './ui/themepicker.js';
import { showMenu, closeMenu, menuOpen, menuKey } from './ui/menu.js';
import { confirmDialog, alertDialog, formDialog, dialogOpen, withProgress } from './ui/dialog.js';
import { startPageHtml } from './ui/startpage.js';
import { startBoard } from './ui/startboard.js';
import { AnimatedBackground } from './ui/background.js';
import { escapeHtml, keyLabel } from './ui/dom.js';
import { icon } from './icons.js';
import { switchFlag } from './flags.js';
import { t, getLanguage, setLanguage } from './i18n.js';
import { applyFont, applyTheme, resolveTheme, themeName, randomThemeId, customFrom } from './themes.js';
import { loadSettings, storeSettings, ANIMATIONS } from './domain/settings.js';
import { KINDS, baseName, dirName, extOf, kindOf, untitledName, withExt, decodeText, encodeText, defaultExt, isTextKind, isViewerKind, formatSize } from './domain/doctypes.js';
import { outlineOf, textStats } from './domain/outline.js';
import { standaloneHtml, textPage, titleOf, markdownToHtml } from './domain/render.js';
import { minimalChange } from './domain/htmltomd.js';
import { lint } from './domain/lint.js';
import * as tools from './domain/texttools.js';
import { addWords, loadUserDictionary, storeUserDictionary } from './domain/userdict.js';
import { addRecent, removeRecent, loadRecent, storeRecent, loadRecentDirs, storeRecentDirs, sessionOf, loadSession, storeSession } from './domain/recent.js';
import { TEMPLATES, templateById, templateText } from './domain/templates.js';
import { sampleById } from './domain/samples.js';
import * as native from './platform/native.js';
import { openSettings, openAbout, openStats, openShortcuts, openUserDictionary, openHash } from './ui/appdialogs.js';
import { exportPdf, openPrint } from './ui/printwindow.js';
import { composeHtml } from './ui/printparts.js';
import { META_FIELDS, frontMatterRange, readMeta, writeMeta, metaPlace, metaForSave, hasMeta, normalizeMeta, loadStoredMeta, storeMeta, today as todayText } from './domain/docmeta.js';
import { decorFromSettings } from './domain/printdecor.js';
import { browserImageLoader, htmlToDocx } from './domain/docx.js';
import { htmlToMarkdown } from './domain/htmltomd.js';

const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.2';
const root = document.querySelector('#app');
const desktop = native.desktop;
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
  explorer: { root: initialSettings.explorerRoot, expanded: new Set(), cache: new Map(), places: null, showHidden: initialSettings.showHidden },
  search: { query: '', replacement: '', dir: '', ext: '', caseSensitive: false, wholeWord: false, hits: null, files: 0, busy: false, truncated: false },
  monitor: new Map(), // document id → polling timer (View › Monitor, tail -f)
  details: new Map(),
  hashes: new Map(),
  problems: [],
  log: [],
  userWords: loadUserDictionary(store),
  emojiRecent: loadRecentEmoji(store),
  symbolRecent: loadRecentSymbols(store),
  findResults: null, // the last Find all: { query, groups: [{ docId, name, path, hits }], total, truncated }
  clipHistory: [], // texts copied while the program runs, newest first
  projects: loadProjects(store),
  hexInfo: null,
};
setUserWords(state.userWords);

let nextId = 1;
let editor = null;
let split = null; // the split editor's other view (editor/splitview.js)
let preview = null;
let wysiwyg = null;
let sheet = null;
let hexEditor = null;
let largeEditor = null; // files over LARGE_FILE (ui/largeeditor.js)
let viewerHandle = null;
let startCards = null;
let startBackground = null;

const activeDoc = () => state.docs.find((doc) => doc.id === state.activeId) ?? null;
const onDoc = () => !state.showStart && Boolean(activeDoc());
const onText = () => onDoc() && isTextKind(activeDoc().kind);
const isDark = () => resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme).dark;
const lang = () => getLanguage();
const fileLabels = () => ({ all: t('filter.all'), markdown: t('filter.markdown'), html: t('filter.html'), text: t('filter.text'), any: t('filter.any') });
const docName = (doc) => doc?.name ?? '';
/**
 * Unsaved: the text (or the bytes) differ from the last saved ones. A document that was never saved
 * counts as changed only when its text differs from what it started with (doc.baseDoc: a template,
 * a paste as new) — closing or quitting asks nothing while nothing was changed.
 */
function isDirty(doc) {
  if (!doc) return false;
  if (doc.kind === 'large') return doc.large.status.dirty;
  if (doc.bytes instanceof PagedBytes) return doc.bytes.dirty;
  if (doc.kind === 'hex') return (doc.hexVersion ?? 0) !== (doc.savedHexVersion ?? 0) || doc.unsavedHex === true;
  if (!doc.state) return false;
  if (doc.savedDoc) return !doc.state.doc.eq(doc.savedDoc);
  return !(doc.baseDoc && doc.state.doc.eq(doc.baseDoc));
}
const markUnsaved = (doc) => { doc.savedDoc = null; doc.baseDoc = null; };
const textOf = (string) => Text.of(String(string).split('\n'));
const samePath = (a, b) => String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase();
const joinPath = (dir, name) => `${dir}${dir.includes('\\') ? '\\' : '/'}${name.replace(/\//g, dir.includes('\\') ? '\\' : '/')}`;

/** CSV / TSV documents open in the grid view unless the user switched that document to text. */
const isTableDoc = (doc) => Boolean(doc && isTextKind(doc.kind) && isTableName(doc.name));

/** The view a text document shows: the grid for CSV, WYSIWYG for Markdown only, the preview for Markdown and HTML. */
function modeFor(doc) {
  if (isTableDoc(doc) && !doc.textView) return 'grid';
  if (!doc || !isTextKind(doc.kind) || !KINDS[doc.kind].preview) return 'editor';
  const mode = state.settings.viewMode;
  return mode === 'wysiwyg' && doc.kind !== 'markdown' ? 'split' : mode;
}

// The editor, the preview, the WYSIWYG view and the viewer area live for the whole run; a rebuilt
// shell (another language) takes them back in.
const editorHost = Object.assign(document.createElement('div'), { id: 'editor-host' });
const previewHost = Object.assign(document.createElement('div'), { id: 'preview-host' });
const wysiwygHost = Object.assign(document.createElement('div'), { id: 'wysiwyg-host' });
const sheetHost = Object.assign(document.createElement('div'), { id: 'sheet-host' });
const viewerHost = Object.assign(document.createElement('div'), { id: 'viewer-host' });
const largeHost = Object.assign(document.createElement('div'), { id: 'large-host' });
const hexHost = Object.assign(document.createElement('div'), { id: 'hex-host', className: 'hex-editor' });

// ───────────────────────── settings

function updateSettings(patch, { quiet = false } = {}) {
  const before = state.settings;
  state.settings = { ...state.settings, ...patch };
  storeSettings(store, state.settings);
  if ('language' in patch && patch.language !== before.language) {
    setLanguage(state.settings.language);
    renderShell();
  }
  if ('theme' in patch || 'customTheme' in patch) {
    applyTheme(resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme));
    if (!quiet && 'theme' in patch) notify('info', t('notice.theme', { name: themeName(state.settings.theme, lang()) }));
  }
  if (['fontFamily', 'fontSize', 'fontWeight', 'fontStyle'].some((key) => key in patch)) applyFont(state.settings);
  if ('alwaysOnTop' in patch) native.setAlwaysOnTop(state.settings.alwaysOnTop).catch(showError);
  if ('showHidden' in patch) { state.explorer.showHidden = state.settings.showHidden; state.explorer.cache.clear(); }
  const doc = activeDoc();
  if (doc && editor && !state.showStart && isTextKind(doc.kind)) editor.apply(state.settings, isDark());
  if (largeEditor?.doc) largeEditor.apply();
  if (split?.open && ['wordWrap', 'showWhitespace', 'columnRuler', 'rulerColumn', 'indentGuides', 'editorFontSize', 'editorFont', 'tabSize', 'insertSpaces', 'theme', 'customTheme'].some((key) => key in patch)) split.reconfigure();
  if (['previewStyle', 'previewScripts', 'theme', 'customTheme'].some((key) => key in patch)) { preview?.clear(); wysiwyg?.clear(); }
  if ('inlineImages' in patch || 'spellCheck' in patch) for (const d of state.docs) if (d.state && d !== editor.doc) d.stale = true;
  if (['viewMode'].some((key) => key in patch) && editor.doc && state.settings.viewMode === 'wysiwyg') wysiwyg?.clear();
  renderAll();
}

// ───────────────────────── notices (status bar) and the log

let noticeTimer = 0;
function notify(kind, text) {
  state.notice = { kind, text, at: Date.now() };
  log(kind, text);
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderStatus(); }, kind === 'error' ? 9000 : 4500);
  renderStatus();
}

function log(kind, text) {
  state.log.push({ kind, text, at: Date.now() });
  if (state.log.length > 500) state.log.shift();
  if (state.settings.bottomOpen && state.settings.bottomTab === 'log') renderBottomPanel();
  else updatePanelBadges();
}

async function showError(error, title = t('error.title')) {
  const message = String(error?.message ?? error ?? '');
  notify('error', message);
  await alertDialog({ title, message, error: true });
}

// ───────────────────────── commands

const canFormat = () => onText() && activeDoc().kind !== 'text' && !activeDoc().readOnly;
const canEdit = () => onText() && !activeDoc().readOnly;
const hasPreview = () => onText() && KINDS[activeDoc().kind].preview;
const inWysiwyg = () => onText() && modeFor(activeDoc()) === 'wysiwyg';
const inGrid = () => onText() && modeFor(activeDoc()) === 'grid';
const isHex = () => onDoc() && activeDoc().kind === 'hex';
const isLarge = () => onDoc() && activeDoc().kind === 'large';
/** Kinds that can be written to a file. */
const isSavable = (kind) => isTextKind(kind) || kind === 'hex' || kind === 'large';
const canSave = () => onDoc() && isSavable(activeDoc().kind) && !activeDoc().readOnly;
const canType = () => canEdit() || (isLarge() && !activeDoc().readOnly);

const commands = {
  // file
  new: { icon: 'fileNew', label: 'action.new', key: 'Ctrl+N', run: () => newDocument(state.settings.defaultKind) },
  newMarkdown: { icon: 'mdFile', label: 'action.newMarkdown', run: () => newDocument('markdown') },
  newHtml: { icon: 'htmlFile', label: 'action.newHtml', run: () => newFromTemplate('html') },
  newText: { icon: 'txtFile', label: 'action.newText', run: () => newDocument('text') },
  pasteNew: { icon: 'paste', label: 'action.pasteNew', run: () => pasteAsNew() },
  open: { icon: 'folderOpen', label: 'action.open', key: 'Ctrl+O', run: () => openWithDialog() },
  openFolder: { icon: 'explorer', label: 'action.openFolder', key: 'Ctrl+Shift+F2', enabled: () => desktop, run: () => chooseExplorerRoot() },
  openAsHex: { icon: 'openAsHex', label: 'action.openAsHex', enabled: () => onDoc() && activeDoc().kind !== 'hex', run: () => openAsHex(activeDoc()) },
  reload: { icon: 'reload', label: 'action.reload', enabled: () => onDoc() && Boolean(activeDoc().path) && desktop && !activeDoc().web && (isTextKind(activeDoc().kind) || isLarge()), run: () => reloadDocument(activeDoc(), true) },
  save: { icon: 'save', label: 'action.save', key: 'Ctrl+S', enabled: canSave, run: () => saveDocument(activeDoc()) },
  saveAs: { icon: 'saveAs', label: 'action.saveAs', key: 'Ctrl+Shift+S', enabled: () => onDoc() && isSavable(activeDoc().kind), run: () => saveDocument(activeDoc(), { as: true }) },
  saveAll: { icon: 'saveAll', label: 'action.saveAll', key: 'Ctrl+Alt+S', enabled: () => state.docs.some(isDirty), run: () => saveAll() },
  exportHtml: { icon: 'exportHtml', label: 'action.exportHtml', key: 'Ctrl+Shift+E', enabled: () => onText() && activeDoc().kind !== 'text', run: () => exportHtml() },
  exportMarkdown: { icon: 'exportMarkdown', label: 'action.exportMarkdown', enabled: () => onText(), run: () => exportMarkdown() },
  exportPdf: { icon: 'exportPdf', label: 'action.exportPdf', enabled: () => onText() || (onDoc() && activeDoc().kind === 'image'), run: () => exportPdfFile() },
  exportDocx: { icon: 'exportDocx', label: 'action.exportDocx', enabled: () => onText(), run: () => exportDocx() },
  exportText: { icon: 'exportText', label: 'action.exportText', enabled: () => onText(), run: () => exportText() },
  exportMenu: { icon: 'exportFile', label: 'action.exportMenu', enabled: () => EXPORTS.some((id) => commandEnabled(id)), run: (anchor) => showMenu(menuItems(EXPORTS), anchor ?? toolbarAnchor('exportMenu')) },
  copyHtml: { icon: 'copyHtml', label: 'action.copyHtml', enabled: () => onText() && activeDoc().kind === 'markdown', run: () => copyHtml() },
  openInBrowser: { icon: 'browser', label: 'action.openInBrowser', enabled: () => onDoc() && desktop && Boolean(activeDoc().path) && !activeDoc().web && ['html', 'pdf', 'image', 'video', 'audio'].includes(activeDoc().kind), run: () => native.openExternal(activeDoc().path).catch(showError) },
  documentInfo: { icon: 'docInfo', label: 'action.docInfo', enabled: () => onText() && !activeDoc().readOnly, run: () => editDocumentInfo() },
  print: { icon: 'print', label: 'action.print', key: 'Ctrl+P', enabled: () => onText() || (onDoc() && activeDoc().kind === 'image'), run: () => printDocument() },
  closeTab: { icon: 'closeTab', label: 'action.closeTab', key: 'Ctrl+W', enabled: onDoc, run: () => closeDocument(activeDoc()) },
  closeAll: { icon: 'closeAll', label: 'action.closeAll', enabled: () => state.docs.length > 0, run: () => closeAll() },
  home: { icon: 'home', label: 'menu.home', run: () => showStartPage(!state.showStart || !state.docs.length) },
  exit: { icon: 'exit', label: 'action.exit', key: 'Alt+F4', run: () => requestExit() },
  // edit
  // Undo / redo are on only when there is something to undo / redo (editor history, hex steps, the WYSIWYG page's own).
  undo: { icon: 'undo', label: 'action.undo', key: 'Ctrl+Z', enabled: () => canUndo(false), run: () => (isHex() ? hexEditor.undo() : isLarge() ? largeEditor.undo() : inWysiwyg() ? wysiwyg.command('undo') : inGrid() ? sheet.history(false) : editor.run('undo')) },
  redo: { icon: 'redo', label: 'action.redo', key: 'Ctrl+Y', enabled: () => canUndo(true), run: () => (isHex() ? hexEditor.undo(true) : isLarge() ? largeEditor.undo(true) : inWysiwyg() ? wysiwyg.command('redo') : inGrid() ? sheet.history(true) : editor.run('redo')) },
  cut: { icon: 'cut', label: 'action.cut', key: 'Ctrl+X', enabled: canType, run: () => clipboardCommand('cut') },
  copy: { icon: 'copy', label: 'action.copy', key: 'Ctrl+C', enabled: () => onText() || isHex() || isLarge(), run: () => clipboardCommand('copy') },
  paste: { icon: 'paste', label: 'action.paste', key: 'Ctrl+V', enabled: canType, run: () => clipboardCommand('paste') },
  selectAll: { icon: 'selectAll', label: 'action.selectAll', key: 'Ctrl+A', enabled: () => onText() || isLarge(), run: () => (isLarge() ? notify('info', t('large.noSelectAll')) : inGrid() ? sheet.selectAll() : inWysiwyg() ? wysiwyg.command('selectAll') : editor.run('selectAll')) },
  find: { icon: 'search', label: 'action.find', key: 'Ctrl+F', enabled: () => onText() || isHex() || isLarge(), run: () => (inGrid() ? sheet.focusFind() : findCommand()) },
  replace: { icon: 'replace', label: 'action.replace', key: 'Ctrl+H', enabled: canType, run: () => { if (isLarge()) { largeEditor.openFind(true); return; } leaveWysiwyg(); editor.run('replace'); } },
  findInFiles: { icon: 'findInFiles', label: 'action.findInFiles', key: 'Ctrl+Shift+F', enabled: () => desktop, run: () => openFindInFiles() },
  gotoLine: { icon: 'goTo', label: 'action.gotoLine', key: 'Ctrl+G', enabled: () => onText() || isHex() || isLarge(), run: () => gotoLineDialog() },
  duplicateLine: { icon: 'duplicateLine', label: 'action.duplicateLine', key: 'Shift+Alt+↓', enabled: canEdit, run: () => editor.run('copyLineDown') },
  toggleComment: { icon: 'toggleComment', label: 'action.toggleComment', key: 'Ctrl+/', enabled: canEdit, run: () => editor.run('toggleComment') },
  indentMore: { icon: 'indentMore', label: 'action.indentMore', key: 'Ctrl+]', enabled: canEdit, run: () => editor.run('indentMore') },
  indentLess: { icon: 'indentLess', label: 'action.indentLess', key: 'Ctrl+[', enabled: canEdit, run: () => editor.run('indentLess') },
  bookmarkToggle: { icon: 'bookmark', label: 'action.bookmarkToggle', key: 'Ctrl+F2', enabled: onText, run: () => { leaveWysiwyg(); toggleBookmark(editor.view); afterBookmarks(); } },
  bookmarkNext: { icon: 'bookmarkNext', label: 'action.bookmarkNext', key: 'F2', enabled: onText, run: () => { leaveWysiwyg(); if (!gotoBookmark(editor.view, 1)) notify('info', t('bookmarks.empty')); } },
  bookmarkPrev: { icon: 'bookmarkPrev', label: 'action.bookmarkPrev', key: 'Shift+F2', enabled: onText, run: () => { leaveWysiwyg(); if (!gotoBookmark(editor.view, -1)) notify('info', t('bookmarks.empty')); } },
  bookmarkCut: { icon: 'bookmarkCut', label: 'action.bookmarkCut', enabled: canEdit, run: () => bookmarkedLines('cut') },
  bookmarkCopy: { icon: 'bookmarkCopy', label: 'action.bookmarkCopy', enabled: onText, run: () => bookmarkedLines('copy') },
  bookmarkPaste: { icon: 'bookmarkPaste', label: 'action.bookmarkPaste', enabled: canEdit, run: () => bookmarkedLines('paste') },
  bookmarkDelete: { icon: 'bookmarkDelete', label: 'action.bookmarkDelete', enabled: canEdit, run: () => bookmarkedLines('delete') },
  bookmarkDeleteOthers: { icon: 'bookmarkDeleteOthers', label: 'action.bookmarkDeleteOthers', enabled: canEdit, run: () => bookmarkedLines('deleteOthers') },
  bookmarkInvert: { icon: 'bookmarkInvert', label: 'action.bookmarkInvert', enabled: onText, run: () => bookmarkedLines('invert') },
  markStyle1: { icon: 'markStyle1', label: 'action.markStyle1', enabled: onText, run: () => markStyle(1) },
  markClear1: { icon: 'markClear1', label: 'action.markClear1', enabled: onText, run: () => { clearStyle(editor.view, 1); } },
  markStyle2: { icon: 'markStyle2', label: 'action.markStyle2', enabled: onText, run: () => markStyle(2) },
  markClear2: { icon: 'markClear2', label: 'action.markClear2', enabled: onText, run: () => { clearStyle(editor.view, 2); } },
  markStyle3: { icon: 'markStyle3', label: 'action.markStyle3', enabled: onText, run: () => markStyle(3) },
  markClear3: { icon: 'markClear3', label: 'action.markClear3', enabled: onText, run: () => { clearStyle(editor.view, 3); } },
  markStyle4: { icon: 'markStyle4', label: 'action.markStyle4', enabled: onText, run: () => markStyle(4) },
  markClear4: { icon: 'markClear4', label: 'action.markClear4', enabled: onText, run: () => { clearStyle(editor.view, 4); } },
  markStyle5: { icon: 'markStyle5', label: 'action.markStyle5', enabled: onText, run: () => markStyle(5) },
  markClear5: { icon: 'markClear5', label: 'action.markClear5', enabled: onText, run: () => { clearStyle(editor.view, 5); } },
  markNext: { icon: 'markNext', label: 'action.markNext', key: 'Ctrl+Alt+N', enabled: onText, run: () => { leaveWysiwyg(); if (!jumpToMark(editor.view, 1)) notify('info', t('marks.none')); } },
  markPrev: { icon: 'markPrev', label: 'action.markPrev', key: 'Ctrl+Alt+P', enabled: onText, run: () => { leaveWysiwyg(); if (!jumpToMark(editor.view, -1)) notify('info', t('marks.none')); } },
  markClear: { icon: 'markClear', label: 'action.markClear', enabled: onText, run: () => { clearStyle(editor.view, 0); } },
  columnEditor: { icon: 'columnEditor', label: 'action.columnEditor', key: 'Alt+C', enabled: canEdit, run: () => columnEditorDialog() },
  splitEditor: { icon: 'splitEditor', label: 'action.splitEditor', enabled: () => Boolean(split?.open) || onText(), checked: () => Boolean(split?.open), run: () => toggleSplit() },
  compare: { icon: 'compare', label: 'action.compare', enabled: () => state.docs.filter((d) => isTextKind(d.kind) && d.state).length >= 2, run: () => compareDialog() },
  compareSaved: { icon: 'compareSaved', label: 'action.compareSaved', enabled: () => onText() && isDirty(activeDoc()) && Boolean(activeDoc().savedDoc), run: () => compareWithSaved() },
  indentGuides: { icon: 'indentGuides', label: 'action.indentGuides', checked: () => state.settings.indentGuides, run: () => updateSettings({ indentGuides: !state.settings.indentGuides }) },
  changeHistory: { icon: 'changeHistory', label: 'action.changeHistory', checked: () => state.settings.changeHistory, run: () => updateSettings({ changeHistory: !state.settings.changeHistory }) },
  monitor: { icon: 'monitor', label: 'action.monitor', enabled: () => desktop && onText() && Boolean(activeDoc().path) && !activeDoc().web, checked: () => state.monitor.has(activeDoc()?.id), run: () => toggleMonitor() },
  macroSave: { icon: 'macroSave', label: 'action.macroSave', enabled: () => !editor.recording && editor.lastMacro.length > 0, run: () => saveMacroDialog() },
  runCommand: { icon: 'runCommand', label: 'action.runCommand', key: 'Ctrl+F5', enabled: () => desktop, run: () => runDialog() },
  defineLanguage: { icon: 'defineLanguage', label: 'action.defineLanguage', run: () => openLanguageEditor() },
  pluginManager: { icon: 'plugin', label: 'action.pluginManager', run: () => openPluginManager() },
  pluginNew: { icon: 'plus', label: 'action.pluginNew', run: () => newPluginDocument() },
  pluginInstallCurrent: { icon: 'plugin', label: 'action.pluginInstallCurrent', enabled: onText, run: () => installCurrentAsPlugin() },
  pluginReload: { icon: 'reload', label: 'action.pluginReload', enabled: () => desktop && plugins.some((p) => p.path), run: () => reloadPluginFiles() },
  pluginGuide: { icon: 'userGuide', label: 'action.pluginGuide', run: () => openPluginGuide() },
  bookmarkClear: { icon: 'bookmarkClear', label: 'action.bookmarkClear', enabled: onText, run: () => { clearBookmarks(editor.view); afterBookmarks(); } },
  readOnly: { icon: 'lock', label: 'action.readOnly', enabled: onText, checked: () => Boolean(activeDoc()?.readOnly), run: () => toggleReadOnly() },
  // format
  bold: { icon: 'bold', label: 'action.bold', key: 'Ctrl+B', enabled: canFormat, run: () => format('bold') },
  italic: { icon: 'italic', label: 'action.italic', key: 'Ctrl+I', enabled: canFormat, run: () => format('italic') },
  strike: { icon: 'strike', label: 'action.strike', key: 'Ctrl+Shift+X', enabled: canFormat, run: () => format('strike') },
  inlineCode: { icon: 'codeInline', label: 'action.inlineCode', key: 'Ctrl+`', enabled: canFormat, run: () => format('code') },
  heading1: { icon: 'heading1', label: 'action.heading1', key: 'Ctrl+1', enabled: canFormat, run: () => format('h1') },
  heading2: { icon: 'heading2', label: 'action.heading2', key: 'Ctrl+2', enabled: canFormat, run: () => format('h2') },
  heading3: { icon: 'heading3', label: 'action.heading3', key: 'Ctrl+3', enabled: canFormat, run: () => format('h3') },
  heading4: { icon: 'heading', label: 'action.heading4', key: 'Ctrl+4', enabled: canFormat, run: () => format('h4') },
  headingMenu: { icon: 'heading', label: 'action.heading', enabled: canFormat, run: (anchor) => showMenu(menuItems(['heading1', 'heading2', 'heading3', 'heading4', 'paragraph']), anchor ?? toolbarAnchor('headingMenu')) },
  paragraph: { icon: 'textTool', label: 'action.paragraph', key: 'Ctrl+0', enabled: canFormat, run: () => format('p') },
  bulletList: { icon: 'listBullet', label: 'action.bulletList', key: 'Ctrl+Shift+8', enabled: canFormat, run: () => format('ul') },
  orderedList: { icon: 'listOrdered', label: 'action.orderedList', key: 'Ctrl+Shift+7', enabled: canFormat, run: () => format('ol') },
  taskList: { icon: 'listTask', label: 'action.taskList', key: 'Ctrl+Shift+9', enabled: () => canFormat() && activeDoc().kind === 'markdown', run: () => format('task') },
  quote: { icon: 'quote', label: 'action.quote', key: 'Ctrl+Shift+Q', enabled: canFormat, run: () => format('quote') },
  // insert
  link: { icon: 'link', label: 'action.link', key: 'Ctrl+K', enabled: canFormat, run: () => insertLink() },
  image: { icon: 'image', label: 'action.image', key: 'Ctrl+Shift+I', enabled: canFormat, run: () => insertImage() },
  table: { icon: 'tableInsert', label: 'action.table', enabled: canFormat, run: () => insertTable() },
  codeBlock: { icon: 'codeBlock', label: 'action.codeBlock', key: 'Ctrl+Shift+C', enabled: canFormat, run: () => insertCodeBlock() },
  hr: { icon: 'horizontalRule', label: 'action.hr', enabled: canFormat, run: () => (inWysiwyg() ? wysiwyg.command('hr') : editor.insertBlock(activeDoc().kind === 'html' ? '<hr>' : '---', activeDoc().kind === 'html' ? 4 : 3)) },
  footnote: { icon: 'footnote', label: 'action.footnote', enabled: () => canFormat() && activeDoc().kind === 'markdown', run: () => { leaveWysiwyg(); insertFootnote(); } },
  dateTime: { icon: 'dateInsert', label: 'action.dateTime', key: 'F5', enabled: canEdit, run: () => insertText(new Date().toLocaleString(lang() === 'ko' ? 'ko-KR' : 'en-US')) },
  // tools
  upper: { icon: 'caseUpper', label: 'action.upper', enabled: canEdit, run: () => textTool(tools.toUpper) },
  lower: { icon: 'caseLower', label: 'action.lower', enabled: canEdit, run: () => textTool(tools.toLower) },
  titleCase: { icon: 'caseTitle', label: 'action.titleCase', enabled: canEdit, run: () => textTool(tools.toTitle) },
  sortAsc: { icon: 'sortLines', label: 'action.sortAsc', enabled: canEdit, run: () => linesTool((text) => tools.sortLines(text)) },
  sortDesc: { icon: 'sort', label: 'action.sortDesc', enabled: canEdit, run: () => linesTool((text) => tools.sortLines(text, { descending: true })) },
  sortLength: { icon: 'sortLines', label: 'action.sortLength', enabled: canEdit, run: () => linesTool(tools.sortByLength) },
  reverseLines: { icon: 'reverse', label: 'action.reverseLines', enabled: canEdit, run: () => linesTool(tools.reverseLines) },
  dedupe: { icon: 'dedupe', label: 'action.dedupe', enabled: canEdit, run: () => linesTool(tools.removeDuplicateLines) },
  trimTrailing: { icon: 'trimSpace', label: 'action.trimTrailing', enabled: canEdit, run: () => linesTool(tools.trimTrailing) },
  trimLeading: { icon: 'trimSpace', label: 'action.trimLeading', enabled: canEdit, run: () => linesTool(tools.trimLeading) },
  trimBoth: { icon: 'trimSpace', label: 'action.trimBoth', enabled: canEdit, run: () => linesTool(tools.trimBoth) },
  removeEmpty: { icon: 'clear', label: 'action.removeEmpty', enabled: canEdit, run: () => linesTool(tools.removeEmptyLines) },
  joinLines: { icon: 'joinLines', label: 'action.joinLines', key: 'Ctrl+J', enabled: canEdit, run: () => { leaveWysiwyg(); editor.transformLines(tools.joinLines); } },
  numberLines: { icon: 'lineNumbers', label: 'action.numberLines', enabled: canEdit, run: () => linesTool(tools.numberLines) },
  tabsToSpaces: { icon: 'whitespace', label: 'action.tabsToSpaces', enabled: canEdit, run: () => linesTool((text) => tools.tabsToSpaces(text, state.settings.tabSize)) },
  spacesToTabs: { icon: 'indentMore', label: 'action.spacesToTabs', enabled: canEdit, run: () => linesTool((text) => tools.spacesToTabs(text, state.settings.tabSize)) },
  base64Encode: { icon: 'encodeTool', label: 'action.base64Encode', enabled: canEdit, run: () => textTool(tools.base64Encode) },
  base64Decode: { icon: 'encodeTool', label: 'action.base64Decode', enabled: canEdit, run: () => textTool(tools.base64Decode) },
  urlEncode: { icon: 'link', label: 'action.urlEncode', enabled: canEdit, run: () => textTool(tools.urlEncode) },
  urlDecode: { icon: 'unlink', label: 'action.urlDecode', enabled: canEdit, run: () => textTool(tools.urlDecode) },
  escapeHtml: { icon: 'tag', label: 'action.escapeHtml', enabled: canEdit, run: () => textTool(tools.escapeHtmlText) },
  unescapeHtml: { icon: 'tag', label: 'action.unescapeHtml', enabled: canEdit, run: () => textTool(tools.unescapeHtmlText) },
  hashSelection: { icon: 'hashTool', label: 'action.hashSelection', enabled: onText, run: () => hashDialog() },
  formatHtml: { icon: 'htmlFormat', label: 'action.formatHtml', key: 'Shift+Alt+F', enabled: () => canEdit() && activeDoc().kind === 'html', run: () => formatHtmlDocument() },
  stats: { icon: 'docStats', label: 'action.stats', enabled: onText, run: () => openStats(appApi) },
  macroRecord: { icon: 'macroRecord', label: 'action.macroRecord', key: 'Ctrl+Shift+R', enabled: () => canEdit() && !editor.recording, run: () => { leaveWysiwyg(); editor.startMacro(); notify('info', t('notice.macroRecording')); renderAll(); } },
  macroStop: { icon: 'macroStop', label: 'action.macroStop', key: 'Ctrl+Shift+T', enabled: () => Boolean(editor?.recording), run: () => { const n = editor.stopMacro(); notify('success', t('notice.macroStopped', { n })); renderAll(); } },
  macroPlay: { icon: 'macroPlay', label: 'action.macroPlay', key: 'Ctrl+Shift+P', enabled: () => canEdit() && !editor.recording && editor.lastMacro.length > 0, run: () => { leaveWysiwyg(); editor.playMacro(1); } },
  macroRepeat: { icon: 'macroRepeat', label: 'action.macroRepeat', enabled: () => canEdit() && !editor.recording && editor.lastMacro.length > 0, run: () => macroRepeatDialog() },
  spellCheck: { icon: 'spellCheck', label: 'action.spellCheck', key: 'F7', checked: () => state.settings.spellCheck, run: () => updateSettings({ spellCheck: !state.settings.spellCheck }) },
  userDictionary: { icon: 'dictionary', label: 'action.userDictionary', run: () => openUserDictionary(appApi) },
  spellNext: { icon: 'spellNext', label: 'action.spellNext', key: 'F8', enabled: () => onText() && state.settings.spellCheck, run: () => goToMisspelling(false) },
  spellPrev: { icon: 'spellPrev', label: 'action.spellPrev', key: 'Shift+F8', enabled: () => onText() && state.settings.spellCheck, run: () => goToMisspelling(true) },
  // Notepad++ tools: Find all, sessions, panels, hide lines, the other view, text direction.
  findAllInDoc: { icon: 'search', label: 'action.findAllInDoc', key: 'Alt+F7', enabled: onText, run: () => findAll(false) },
  findAllInOpen: { icon: 'findInFiles', label: 'action.findAllInOpen', key: 'Alt+Shift+F7', enabled: onText, run: () => findAll(true) },
  findResults: { icon: 'search', label: 'panel.results', run: () => openPanelTab('bottom', 'results') },
  sessionLoad: { icon: 'folderOpen', label: 'action.sessionLoad', run: () => loadSessionFile() },
  sessionSave: { icon: 'save', label: 'action.sessionSave', enabled: () => desktop && state.docs.some((d) => d.path && !d.web), run: () => saveSessionFile() },
  projectsPanel: { icon: 'layers', label: 'panel.projects', run: () => openPanelTab('left', 'projects') },
  clipboardHistory: { icon: 'paste', label: 'panel.clipboard', run: () => openPanelTab('right', 'clipboard') },
  asciiPanel: { icon: 'font', label: 'panel.ascii', run: () => openPanelTab('right', 'ascii') },
  hideLines: { icon: 'eyeOff', label: 'action.hideLines', key: 'Alt+H', enabled: onText, run: () => { leaveWysiwyg(); const n = hideSelectedLines(editor.view); notify('info', t('notice.linesHidden', { n })); } },
  showHiddenLines: { icon: 'eye', label: 'action.showHiddenLines', key: 'Alt+Shift+H', enabled: () => onText() && hiddenBlocks(editor.view.state) > 0, run: () => { showHiddenLines(editor.view); renderToolbarState(); } },
  cloneToOtherView: { icon: 'splitEditor', label: 'action.cloneToOtherView', enabled: onText, run: () => toggleSplit(true) },
  moveToOtherView: { icon: 'viewSplit', label: 'action.moveToOtherView', enabled: () => onText() && state.docs.length > 1, run: () => moveToOtherView() },
  textRtl: { icon: 'textAlignRight', label: 'action.textRtl', key: 'Ctrl+Alt+R', enabled: onText, checked: () => onText() && Boolean(activeDoc().rtl), run: () => setTextDirection(true) },
  textLtr: { icon: 'textAlignLeft', label: 'action.textLtr', key: 'Ctrl+Alt+L', enabled: onText, checked: () => onText() && !activeDoc().rtl, run: () => setTextDirection(false) },
  addSelectionToDictionary: { icon: 'dictionaryAdd', label: 'action.addSelectionToDictionary', enabled: () => onText() && wordsIn(selectedText()).length > 0, run: () => addSelectionToDictionary() },
  // view
  viewEditor: { icon: 'viewEditor', label: 'action.viewEditor', enabled: hasPreview, checked: () => hasPreview() && modeFor(activeDoc()) === 'editor', run: () => setViewMode('editor') },
  viewSplit: { icon: 'viewSplit', label: 'action.viewSplit', enabled: hasPreview, checked: () => hasPreview() && modeFor(activeDoc()) === 'split', run: () => setViewMode('split') },
  viewPreview: { icon: 'viewPreview', label: 'action.viewPreview', enabled: hasPreview, checked: () => hasPreview() && modeFor(activeDoc()) === 'preview', run: () => setViewMode('preview') },
  viewGrid: { icon: 'gridView', label: 'action.viewGrid', key: 'Ctrl+Shift+G', enabled: () => isTableDoc(activeDoc()) && !state.showStart, checked: () => inGrid(), run: () => toggleGridView() },
  viewWysiwyg: { icon: 'wysiwyg', label: 'action.viewWysiwyg', key: 'Ctrl+Shift+W', enabled: () => onText() && activeDoc().kind === 'markdown', checked: () => inWysiwyg(), run: () => setViewMode('wysiwyg') },
  // Preview on / off: off shows the editor alone, on brings back the last preview layout (split by default).
  togglePreview: { icon: 'previewToggle', label: 'action.togglePreview', enabled: hasPreview, checked: () => hasPreview() && ['split', 'preview'].includes(modeFor(activeDoc())), run: () => togglePreview() },
  closePreview: { icon: 'close', label: 'action.closePreview', enabled: hasPreview, run: () => setViewMode('editor') },
  cycleView: { icon: 'viewSplit', label: 'action.cycleView', key: 'Ctrl+\\', enabled: hasPreview, run: () => setViewMode(nextMode()) },
  syncScroll: { icon: 'syncScroll', label: 'action.syncScroll', checked: () => state.settings.syncScroll, run: () => updateSettings({ syncScroll: !state.settings.syncScroll }) },
  leftPanel: { icon: 'panelLeft', label: 'action.leftPanel', key: 'Ctrl+Shift+B', checked: () => state.settings.leftOpen, run: () => updateSettings({ leftOpen: !state.settings.leftOpen }) },
  rightPanel: { icon: 'panelRight', label: 'action.rightPanel', key: 'Ctrl+Alt+B', checked: () => state.settings.rightOpen, run: () => updateSettings({ rightOpen: !state.settings.rightOpen }) },
  bottomPanel: { icon: 'panelBottom', label: 'action.bottomPanel', key: 'Ctrl+Shift+J', checked: () => state.settings.bottomOpen, run: () => updateSettings({ bottomOpen: !state.settings.bottomOpen }) },
  explorer: { icon: 'explorer', label: 'panel.explorer', key: 'Ctrl+Alt+E', run: () => openPanelTab('left', 'explorer') },
  outline: { icon: 'outline', label: 'action.outline', key: 'Ctrl+Shift+O', run: () => openPanelTab('left', 'outline') },
  problems: { icon: 'problems', label: 'panel.problems', key: 'Ctrl+Shift+M', run: () => openPanelTab('bottom', 'problems') },
  statusBar: { icon: 'statusBar', label: 'action.statusBar', checked: () => state.settings.showStatusBar, run: () => updateSettings({ showStatusBar: !state.settings.showStatusBar }) },
  wordWrap: { icon: 'wrap', label: 'action.wordWrap', key: 'Alt+Z', checked: () => state.settings.wordWrap, run: () => updateSettings({ wordWrap: !state.settings.wordWrap }) },
  // The right panel's Structure tab (Markdown documents): on shows it, off closes the panel.
  structure: { icon: 'structure', label: 'action.structure', enabled: () => onText() && activeDoc().kind === 'markdown', checked: () => state.settings.rightOpen && state.settings.rightTab === 'structure', run: () => (state.settings.rightOpen && state.settings.rightTab === 'structure' ? updateSettings({ rightOpen: false }) : openPanelTab('right', 'structure')) },
  columnRuler: { icon: 'columnRuler', label: 'action.columnRuler', checked: () => state.settings.columnRuler, run: () => updateSettings({ columnRuler: !state.settings.columnRuler }) },
  minimap: { icon: 'minimap', label: 'action.minimap', checked: () => state.settings.minimap, run: () => updateSettings({ minimap: !state.settings.minimap }) },
  lineNumbers: { icon: 'lineNumbers', label: 'action.lineNumbers', checked: () => state.settings.lineNumbers, run: () => updateSettings({ lineNumbers: !state.settings.lineNumbers }) },
  activeLine: { icon: 'activeLine', label: 'action.activeLine', checked: () => state.settings.highlightActiveLine, run: () => updateSettings({ highlightActiveLine: !state.settings.highlightActiveLine }) },
  whitespace: { icon: 'whitespace', label: 'action.whitespace', checked: () => state.settings.showWhitespace, run: () => updateSettings({ showWhitespace: !state.settings.showWhitespace }) },
  inlineImages: { icon: 'image', label: 'action.inlineImages', checked: () => state.settings.inlineImages, run: () => updateSettings({ inlineImages: !state.settings.inlineImages }) },
  foldAll: { icon: 'foldAll', label: 'action.foldAll', key: 'Alt+0', enabled: onText, run: () => { leaveWysiwyg(); editor.run('foldAll'); } },
  unfoldAll: { icon: 'unfoldAll', label: 'action.unfoldAll', key: 'Alt+Shift+0', enabled: onText, run: () => { leaveWysiwyg(); editor.run('unfoldAll'); } },
  zoomIn: { icon: 'fontSizeUp', label: 'action.zoomIn', key: 'Ctrl+=', run: () => (onDoc() && ['image'].includes(activeDoc().kind) ? viewerHandle?.command('zoomIn') : setEditorFontSize(state.settings.editorFontSize + 1)) },
  zoomOut: { icon: 'fontSizeDown', label: 'action.zoomOut', key: 'Ctrl+-', run: () => (onDoc() && ['image'].includes(activeDoc().kind) ? viewerHandle?.command('zoomOut') : setEditorFontSize(state.settings.editorFontSize - 1)) },
  zoomReset: { icon: 'zoomReset', label: 'action.zoomReset', key: 'Ctrl+Alt+0', run: () => setEditorFontSize(14) },
  focusMode: { icon: 'focusMode', label: 'action.focusMode', key: 'F11', checked: () => state.focusMode, run: () => toggleFocusMode() },
  alwaysOnTop: { icon: 'pinTop', label: 'action.alwaysOnTop', enabled: () => desktop, checked: () => state.settings.alwaysOnTop, run: () => updateSettings({ alwaysOnTop: !state.settings.alwaysOnTop }) },
  theme: { icon: 'palette', label: 'action.themeRandom', run: () => updateSettings({ theme: randomThemeId(state.settings.theme) }) },
  themeMenu: { icon: 'chevronDown', label: 'action.themeChoose', run: (anchor) => themeMenu(anchor ?? toolbarAnchor('themeMenu')) },
  language: { icon: 'globe', label: 'action.language', run: () => updateSettings({ language: lang() === 'ko' ? 'en' : 'ko' }) },
  settings: { icon: 'gear', label: 'action.settings', key: 'Ctrl+,', run: () => openSettings(appApi) },
  // help
  userGuide: { icon: 'userGuide', label: 'action.userGuide', key: 'F1', run: () => openGuide() },
  shortcuts: { icon: 'keyboard', label: 'action.shortcuts', run: () => openShortcuts(appApi) },
  about: { icon: 'info', label: 'action.about', run: () => openAbout(appApi) },
};

// View › Fold level / Unfold level 1–8 (Alt+1…8 / Alt+Shift+1…8, Notepad++'s keys): blocks at one nesting depth.
for (let n = 1; n <= 8; n += 1) {
  commands[`foldLevel${n}`] = { icon: 'foldAll', label: 'action.foldLevel', labelParams: { n }, key: `Alt+${n}`, enabled: onText, run: () => { leaveWysiwyg(); if (!foldLevel(editor.view, n, true)) notify('info', t('notice.noFoldLevel', { n })); } };
  commands[`unfoldLevel${n}`] = { icon: 'unfoldAll', label: 'action.unfoldLevel', labelParams: { n }, key: `Alt+Shift+${n}`, enabled: onText, run: () => { leaveWysiwyg(); foldLevel(editor.view, n, false); } };
}

// The keys as shipped, then the user's changes (Settings › Shortcuts) on top.
const DEFAULT_KEYS = Object.fromEntries(Object.entries(commands).map(([id, c]) => [id, c.key ?? '']));
function applyShortcutKeys(overrides) {
  for (const [id, c] of Object.entries(commands)) {
    const key = id in overrides ? overrides[id] : DEFAULT_KEYS[id];
    if (key) c.key = key; else delete c.key;
  }
}
applyShortcutKeys(loadShortcutOverrides(store));

function canUndo(redo) {
  if (isHex()) return hexEditor.canUndo(redo);
  if (isLarge()) return largeEditor.canUndo(redo);
  if (!canEdit()) return false;
  if (inWysiwyg()) return wysiwyg.canUndo(redo) || editor.canUndo(redo);
  return editor.canUndo(redo);
}

const commandEnabled = (id) => commands[id] && (commands[id].enabled ? commands[id].enabled() : true);
const commandTip = (id) => { const c = commands[id]; return `${t(c.label, c.labelParams)}${c.key ? ` (${keyLabel(c.key)})` : ''}`; };

function run(id, anchor) {
  const command = commands[id];
  if (!command || !commandEnabled(id)) return;
  closeMenu();
  Promise.resolve(command.run(anchor)).catch((error) => showError(error)).finally(() => renderToolbarState());
}

/** Menu items from command ids ('sep' stays a separator; objects pass through). */
function menuItems(ids) {
  return ids.flatMap((id) => {
    // { foldLevels: true }: the Fold level / Unfold level submenus (1–8).
    if (id?.foldLevels) {
      const levels = (prefix) => menuItems(Array.from({ length: 8 }, (_, i) => `${prefix}${i + 1}`));
      return [{ label: t('submenu.foldLevel'), icon: 'foldAll', items: levels('foldLevel') }, { label: t('submenu.unfoldLevel'), icon: 'unfoldAll', items: levels('unfoldLevel') }];
    }
    if (id === 'sep' || typeof id === 'object') return [id];
    const c = commands[id];
    return { id, label: t(c.label, c.labelParams), icon: c.icon, key: c.key, disabled: !commandEnabled(id), checked: c.checked ? Boolean(c.checked()) : undefined, run: () => run(id) };
  });
}

const MENU_ICONS = { file: 'file', edit: 'edit', format: 'bold', insert: 'plus', tools: 'wordCount', macro: 'macroRecord', view: 'eye', help: 'question' };

function syntaxItems() {
  const doc = activeDoc();
  const current = doc?.syntax ?? null;
  const groups = new Map();
  for (const name of LANGUAGE_NAMES) {
    const letter = name[0].toUpperCase();
    if (!groups.has(letter)) groups.set(letter, []);
    groups.get(letter).push(name);
  }
  return [
    { label: t('syntax.auto'), icon: 'refresh', checked: !current, disabled: !onText(), run: () => setSyntax(null) },
    { label: t('syntax.plain'), icon: 'txtFile', checked: current === 'plain', disabled: !onText(), run: () => setSyntax('plain') },
    'sep',
    ...menuItems(['defineLanguage']),
    ...loadLanguages().map((def) => ({ label: def.name, icon: 'defineLanguage', tip: def.extensions.map((e) => `.${e}`).join(' '), checked: current === UDL_PREFIX + def.name, disabled: !onText(), run: () => setSyntax(UDL_PREFIX + def.name) })),
    'sep',
    ...[...groups].map(([letter, names]) => ({ label: letter, icon: 'syntax', items: names.map((name) => ({ label: name, checked: current === name, disabled: !onText(), run: () => setSyntax(name) })) })),
  ];
}

function menus() {
  const recentItems = state.recent.length
    ? [...state.recent.slice(0, 15).map((item) => ({ label: baseName(item.path), icon: fileIcon(item.path), tip: item.path, run: () => openRecent(item.path) })), 'sep', { label: t('recent.clear'), icon: 'clearHistory', danger: true, run: () => { state.recent = []; storeRecent(store, []); renderAll(); } }]
    : [{ label: t('recent.empty'), icon: 'info', disabled: true }];
  const templateItems = TEMPLATES.map((tpl) => ({ label: tpl[lang()][0], icon: tpl.icon, tip: tpl[lang()][1], run: () => newFromTemplate(tpl.id) }));
  const encodings = [...['utf-8', 'utf-8-bom', 'utf-16le', 'utf-16be', 'euc-kr'].map((enc) => ({ label: encodingLabel(enc), checked: activeDoc()?.encoding === enc, disabled: !onText(), run: () => setEncoding(enc) })), 'sep', ...charsetMenus()];
  const eols = ['lf', 'crlf'].map((eol) => ({ label: eol.toUpperCase(), checked: activeDoc()?.eol === eol, disabled: !onText(), run: () => setEol(eol) }));
  const kinds = ['markdown', 'html', 'text'].map((kind) => ({ label: t(`kind.${kind}`), icon: KINDS[kind].icon, checked: activeDoc()?.kind === kind, disabled: !onText(), run: () => setKind(kind) }));
  const styles = ['github', 'document', 'academic', 'plain'].map((style) => ({ label: t(`previewStyle.${style}`), checked: state.settings.previewStyle === style, run: () => updateSettings({ previewStyle: style }) }));
  const spellLangs = ['both', 'en', 'ko'].map((id) => ({ label: t(`spell.${id}`), checked: state.settings.spellLanguages === id, run: () => updateSettings({ spellLanguages: id, spellCheck: true }) }));
  return {
    file: [
      ...menuItems(['new', 'newMarkdown', 'newHtml', 'newText']),
      { label: t('action.newFromTemplate'), icon: 'template', items: templateItems },
      ...menuItems(['pasteNew', 'sep', 'open', 'openFolder', 'openAsHex']),
      { label: t('action.openRecent'), icon: 'recent', items: recentItems },
      ...menuItems(['reload', 'sep', 'sessionLoad', 'sessionSave', 'sep', 'save', 'saveAs', 'saveAll', 'sep', { label: t('action.exportMenu'), icon: 'exportFile', items: menuItems(EXPORTS) }, 'copyHtml', 'openInBrowser', 'documentInfo', 'print', 'sep', 'closeTab', 'closeAll', 'sep', 'home', 'exit']),
    ],
    edit: [
      ...menuItems(['undo', 'redo', 'sep', 'cut', 'copy', 'paste', 'selectAll', 'sep', 'find', 'replace', 'findInFiles', 'findAllInDoc', 'findAllInOpen', 'gotoLine', 'sep', 'duplicateLine', 'toggleComment', 'indentMore', 'indentLess', 'sep']),
      { label: t('submenu.bookmarks'), icon: 'bookmark', items: menuItems(['bookmarkToggle', 'bookmarkNext', 'bookmarkPrev', 'bookmarkClear', 'sep', 'bookmarkCut', 'bookmarkCopy', 'bookmarkPaste', 'bookmarkDelete', 'bookmarkDeleteOthers', 'bookmarkInvert']) },
      { label: t('submenu.marks'), icon: 'markStyle1', items: [...menuItems(['markStyle1', 'markStyle2', 'markStyle3', 'markStyle4', 'markStyle5', 'sep', 'markNext', 'markPrev', 'sep']), { label: t('submenu.markClear'), icon: 'markClear', items: menuItems(['markClear1', 'markClear2', 'markClear3', 'markClear4', 'markClear5', 'sep', 'markClear']) }] },
      ...menuItems(['columnEditor', 'sep', 'readOnly']),
    ],
    format: menuItems(['bold', 'italic', 'strike', 'inlineCode', 'sep', 'heading1', 'heading2', 'heading3', 'heading4', 'paragraph', 'sep', 'bulletList', 'orderedList', 'taskList', 'quote']),
    insert: menuItems(['link', 'image', 'table', 'codeBlock', 'hr', 'footnote', 'sep', 'dateTime']),
    tools: [
      { label: t('submenu.case'), icon: 'caseUpper', items: menuItems(['upper', 'lower', 'titleCase']) },
      { label: t('submenu.lines'), icon: 'sortLines', items: menuItems(['sortAsc', 'sortDesc', 'sortLength', 'reverseLines', 'dedupe', 'sep', 'trimTrailing', 'trimLeading', 'trimBoth', 'removeEmpty', 'joinLines', 'numberLines']) },
      { label: t('submenu.whitespace'), icon: 'whitespace', items: menuItems(['tabsToSpaces', 'spacesToTabs']) },
      { label: t('submenu.encode'), icon: 'encodeTool', items: menuItems(['base64Encode', 'base64Decode', 'sep', 'urlEncode', 'urlDecode', 'sep', 'escapeHtml', 'unescapeHtml', 'sep', 'hashSelection']) },
      'sep',
      ...menuItems(['formatHtml', 'stats', 'sep', 'compare', 'compareSaved', 'sep']),
      { label: t('submenu.run'), icon: 'runCommand', items: [...menuItems(['runCommand']), ...(runHistory().length ? ['sep', ...runHistory().map((command) => ({ label: command, icon: 'terminal', tip: command, disabled: !desktop, run: () => runCommandLine(command, state.runCapture ?? true) }))] : [])] },
      { label: t('submenu.plugins'), icon: 'plugin', items: [...menuItems(['pluginManager', 'sep', 'pluginNew', 'pluginInstallCurrent', 'pluginReload', 'pluginGuide']), ...pluginMenuItems()] },
      ...menuItems(['sep', 'spellCheck']),
      { label: t('submenu.spellLanguages'), icon: 'globe', items: spellLangs },
      ...menuItems(['spellNext', 'spellPrev', 'addSelectionToDictionary', 'userDictionary', 'sep']),
      { label: t('submenu.syntax'), icon: 'syntax', items: syntaxItems() },
      { label: t('submenu.kind'), icon: 'codeFile', items: kinds },
      { label: t('submenu.encoding'), icon: 'encoding', items: encodings },
      { label: t('submenu.eol'), icon: 'lineEnding', items: eols },
    ],
    macro: [
      ...menuItems(['macroRecord', 'macroStop', 'sep', 'macroPlay', 'macroRepeat', 'sep', 'macroSave']),
      { label: t('macro.saved'), icon: 'macroSaved', items: savedMacros().length ? savedMacros().map((m) => ({ label: m.name, icon: 'macroPlay', disabled: !canEdit() || editor.recording, run: () => runSavedMacro(m) })) : [{ label: t('macro.noneSaved'), icon: 'info', disabled: true }] },
      { label: t('macro.delete'), icon: 'trash', disabled: !savedMacros().length, items: savedMacros().map((m) => ({ label: m.name, icon: 'trash', danger: true, run: () => deleteMacro(m.name) })) },
    ],
    view: [
      ...menuItems(['togglePreview', 'viewEditor', 'viewSplit', 'viewPreview', 'viewWysiwyg', 'viewGrid', 'syncScroll', 'sep', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', 'sep', 'explorer', 'outline', 'structure', 'problems', 'projectsPanel', 'clipboardHistory', 'asciiPanel', 'findResults', 'sep', 'splitEditor', 'cloneToOtherView', 'moveToOtherView', 'monitor', 'sep', 'wordWrap', 'spellCheck', 'minimap', 'columnRuler', 'indentGuides', 'changeHistory', 'lineNumbers', 'activeLine', 'whitespace', 'inlineImages', 'sep', 'foldAll', 'unfoldAll', { foldLevels: true }, 'hideLines', 'showHiddenLines', 'sep', 'textLtr', 'textRtl', 'sep', 'zoomIn', 'zoomOut', 'zoomReset', 'sep']),
      { label: t('submenu.previewStyle'), icon: 'viewPreview', items: styles },
      { label: `${t('action.themeChoose')}…`, icon: 'palette', run: () => themeMenu() },
      ...menuItems(['language', 'focusMode', 'alwaysOnTop', 'sep', 'settings']),
    ],
    help: menuItems(['userGuide', 'shortcuts', 'sep', 'about']),
  };
}

/** The custom theme starts from the current theme's colours the first time it is chosen. */
function useCustomTheme() {
  updateSettings({ theme: 'custom', customTheme: state.settings.customTheme ?? customFrom(resolveTheme(state.settings.theme, prefersDark())) });
}

/** The theme drop-down of the toolbar (as in MyUMLMaker): system and custom on top, dark | light columns, edit / random / close. */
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
  root.innerHTML = `
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <aside id="left-panel" class="side-panel" aria-label="${escapeHtml(t('panel.left'))}"></aside>
      <div class="splitter vertical panel-split" data-split="left" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <section id="center">
        <div id="tabs"></div>
        <div id="center-body">
          <div id="editor-area">
            <div id="editor-pane"></div>
            <div class="splitter vertical" data-split="preview" title="${escapeHtml(t('tip.previewSplitter'))}" role="separator" aria-orientation="vertical"></div>
            <div id="preview-pane"><div class="pane-head">${icon('viewPreview')}<span>${escapeHtml(t('panel.preview'))}</span><span class="grow"></span><span class="pane-note"></span><button class="pane-close" data-command="closePreview" title="${escapeHtml(t('action.closePreview'))}" aria-label="${escapeHtml(t('action.closePreview'))}">${icon('close')}<span>${escapeHtml(t('action.close'))}</span></button></div></div>
            <div id="wysiwyg-pane" title="${escapeHtml(t('wysiwyg.note'))}">${mdTagBarHtml()}</div>
            <div id="grid-pane"></div>
          </div>
          <div id="viewer-pane"></div>
          <div id="start-page" hidden></div>
          <div class="drop-overlay" aria-hidden="true"><div>${icon('drop')}<span>${escapeHtml(t('drop.hint'))}</span></div></div>
        </div>
        <div class="splitter horizontal bottom-split" data-split="bottom" title="${escapeHtml(t('tip.bottomSplitter'))}" role="separator" aria-orientation="horizontal"></div>
        <section id="bottom-panel" aria-label="${escapeHtml(t('panel.bottom'))}"></section>
      </section>
      <div class="splitter vertical panel-split" data-split="right" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <aside id="right-panel" class="side-panel" aria-label="${escapeHtml(t('panel.right'))}"></aside>
    </main>
    <footer id="statusbar" role="status"></footer>
    <div class="resize-grip ${desktop ? '' : 'static'}" ${desktop ? 'data-resize-grip' : 'aria-hidden="true"'} title="${escapeHtml(t('tip.resize'))}" aria-label="${escapeHtml(t('tip.resize'))}" role="separator">${GRIP_DOTS}</div>`;
  root.querySelector('#editor-pane').append(editorHost, splitHost);
  root.querySelector('#editor-pane').classList.toggle('split-on', Boolean(split?.open));
  root.querySelector('#preview-pane').appendChild(previewHost);
  root.querySelector('#wysiwyg-pane').appendChild(wysiwygHost);
  root.querySelector('#grid-pane').appendChild(sheetHost);
  root.querySelector('#viewer-pane').append(viewerHost, hexHost, largeHost);
  if (!editor) createViews();
  else { preview.clear(); wysiwyg.clear(); }
  renderToolbar();
  const doc = activeDoc();
  if (doc && !state.showStart) mountDocument(doc);
  renderAll();
}

function createViews() {
  editor = new TextEditor(editorHost, {
    onChange: (doc) => onDocChanged(doc),
    onCursor: () => { renderStatus(); markPreviewLine(); highlightOutline(); scheduleInfo(); },
    onScroll: () => { syncFromEditor(); split?.followScroll('main'); },
    onKey: (event) => handleShortcut(event),
    findAll: { label: (everywhere) => t(everywhere ? 'results.buttonOpen' : 'results.buttonDoc'), run: (everywhere) => findAll(everywhere) },
    onLocalChange: (doc, changes) => split?.receive(doc, changes),
    onSpell: (doc) => { if (doc === activeDoc()) scheduleProblems(0); },
  });
  split = new SplitView(splitHost, {
    main: () => editor,
    docs: () => state.docs.filter((d) => isTextKind(d.kind) && d.state),
    settings: () => state.settings,
    dark: () => isDark(),
    onChanged: (doc) => { refreshTabState(doc); saveSessionSoon(); },
    onClose: () => toggleSplit(false),
    get labels() { return { title: t('split.title'), pick: t('split.pick'), sync: t('split.sync'), syncShort: t('split.syncShort'), close: t('split.close'), closeShort: t('action.close') }; },
    icon: (name) => icon(name),
  });
  preview = new Preview(previewHost, {
    fileUrl: (path) => native.fileUrl(path),
    onLink: (href) => followLink(href),
    onScroll: () => syncFromPreview(),
    style: () => state.settings.previewStyle,
    dark: () => isDark(),
    scripts: () => state.settings.previewScripts,
    onReload: () => schedulePreview(0),
    onContextMenu: (info) => previewContextMenu(info),
  });
  wysiwyg = new Wysiwyg(wysiwygHost, {
    onChange: (markdown) => applyWysiwyg(markdown),
    resolve: (src) => resolveImage(activeDoc(), src),
    onKey: (event) => handleShortcut(event),
    onLink: (href) => followLink(href),
    onDropFiles: (files, insert) => insertImageFiles(files, insert),
    onSelection: () => updateTagBar(),
    style: () => state.settings.previewStyle,
    dark: () => isDark(),
    placeholder: () => t('wysiwyg.placeholder'),
  });
  sheet = new SheetView(sheetHost, {
    onChange: (text) => applyGrid(text),
    t: (key, params) => t(key, params),
    menu: (items, at) => showMenu(items, at),
    notify: (kind, text) => notify(kind, text),
    readOnly: () => Boolean(activeDoc()?.readOnly),
    undo: () => editor.run('undo'),
    redo: () => editor.run('redo'),
    copyText: (text) => copyText(text),
    readClipboard: () => readClipboard(),
    onTextView: () => toggleGridView(),
  });
  hexEditor = new HexEditor(hexHost, {
    onChange: () => { const doc = activeDoc(); if (doc?.kind === 'hex') { refreshTabState(doc); renderStatus(); renderToolbarState(); scheduleInfo(); } },
    onCursor: (info) => { state.hexInfo = info; renderStatus(); },
    onSelectError: () => notify('error', t('large.copyTooBig')),
  });
  largeEditor = new LargeEditor(largeHost, {
    call: native.large,
    settings: () => state.settings,
    dark: () => isDark(),
    t: (key, params) => t(key, params),
    notify,
    onError: (error) => showError(error),
    onKey: (event) => handleShortcut(event),
    onChange: (doc) => { refreshTabState(doc); renderStatus(); renderToolbarState(); scheduleInfo(); },
    onCursor: () => { renderStatus(); scheduleInfo(); },
    onBusy: () => { renderStatus(); renderToolbarState(); },
  });
  // Pictures pasted into the source (a screenshot): saved next to the document, or embedded.
  editorHost.addEventListener('paste', (event) => {
    const doc = activeDoc();
    if (!doc || !['markdown', 'html'].includes(doc.kind)) return;
    const files = [...(event.clipboardData?.files ?? [])].filter((file) => isImageFile(file.name, file.type));
    if (!files.length) return;
    event.preventDefault();
    event.stopPropagation();
    insertImageFiles(files.map((file) => ({ file, path: file.name || 'pasted.png', web: true })));
  }, true);
}

function renderAll() {
  if (split?.open) { split.refreshPicker(); split.resync(); }
  const doc = activeDoc();
  const onStart = state.showStart || !doc;
  const s = state.settings;
  root.classList.toggle('on-start', onStart);
  root.classList.toggle('left-closed', !s.leftOpen || state.focusMode);
  root.classList.toggle('right-closed', !s.rightOpen || state.focusMode);
  root.classList.toggle('bottom-closed', !s.bottomOpen || state.focusMode);
  root.classList.toggle('no-status', !s.showStatusBar);
  root.classList.toggle('focus-mode', state.focusMode);
  root.style.setProperty('--outline-width', `${s.outlineWidth}px`);
  root.style.setProperty('--right-width', `${s.rightWidth}px`);
  root.style.setProperty('--bottom-height', `${s.bottomHeight}px`);
  const area = root.querySelector('#editor-area');
  const textDoc = doc && isTextKind(doc.kind);
  const mode = textDoc ? modeFor(doc) : 'editor';
  area.dataset.mode = mode;
  area.style.setProperty('--split', String(s.splitRatio));
  root.querySelector('#start-page').hidden = !onStart;
  area.hidden = onStart || !textDoc;
  root.querySelector('#viewer-pane').hidden = onStart || textDoc;
  renderMenubar();
  renderToolbarState();
  renderTabs();
  renderLeftPanel();
  renderRightPanel();
  renderBottomPanel();
  renderStatus();
  if (onStart) renderStartPage(); else stopStartPage();
  if (!onStart && textDoc && (mode === 'split' || mode === 'preview')) schedulePreview(0);
  if (!onStart && textDoc && mode === 'wysiwyg') showWysiwyg(doc);
  if (!onStart && textDoc && mode === 'grid') sheet.show(doc, editor.text(doc));
  updateTitle();
}

function updateTitle() {
  const doc = state.showStart ? null : activeDoc();
  native.setWindowTitle(doc ? `${isDirty(doc) ? '● ' : ''}${docName(doc)} — MyTextMaster` : `MyTextMaster v${VERSION}`);
}

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  const onStart = state.showStart || !activeDoc();
  const home = `<button class="menubar-item menubar-home ${onStart ? 'current' : ''}" data-command="home" title="${escapeHtml(t('tip.home'))}" aria-label="${escapeHtml(t('menu.home'))}" aria-pressed="${onStart}">${icon('home')}<span>${escapeHtml(t('menu.home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  const brand = `<div class="app-brand" data-window-drag title="${escapeHtml(`MyTextMaster v${VERSION}`)}"><img class="app-brand-icon" src="${appIconUrl}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyTextMaster</span><span class="app-brand-version" data-window-drag>v${escapeHtml(VERSION)}</span></div>`;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : '';
  // Left / bottom / right panel toggles sit just left of the minimize button.
  const panels = `<div class="menubar-panels tool-group">${PANEL_TOGGLES.map((id) => `<button class="tool-button" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(commands[id].label))}">${icon(commands[id].icon)}</button>`).join('')}</div>`;
  const open = menuKey();
  const recording = editor?.recording ? `<span class="macro-recording" title="${escapeHtml(t('notice.macroRecording'))}">${icon('macroRecord')}<span>REC</span></span>` : '';
  menubar.innerHTML = brand + home + Object.keys(MENU_ICONS).map((name) => `
    <button class="menubar-item ${open === name ? 'open' : ''}" data-menu="${name}" role="menuitem" aria-haspopup="true" title="${escapeHtml(t(`menu.${name}`))}">${icon(MENU_ICONS[name])}<span>${escapeHtml(t(`menu.${name}`))}</span></button>`).join('')
    + `${recording}<div class="menubar-drag" data-window-drag></div>${panels}${controls}`;
  renderToolbarState();
}

function openMenubarMenu(name) {
  const button = root.querySelector(`[data-menu="${name}"]`);
  if (!button) return;
  const names = Object.keys(MENU_ICONS);
  showMenu(menus()[name], button, {
    key: name,
    onClose: () => root.querySelectorAll('.menubar-item.open').forEach((el) => el.classList.remove('open')),
    onSide: (direction) => openMenubarMenu(names[(names.indexOf(name) + direction + names.length) % names.length]),
  });
  root.querySelectorAll('.menubar-item.open').forEach((el) => el.classList.remove('open'));
  button.classList.add('open');
}

// ───────────────────────── toolbar

// Cut / copy / paste, replace, save all, strikethrough, quote and rules are in the menus and on keys:
// the toolbar fits a 1300 px window and is never cut off (updateMinimumWidth).
const TOOLBAR = [
  ['new', 'open', 'save', 'print'],
  ['undo', 'redo', 'find'],
  ['bold', 'italic', 'inlineCode', 'headingMenu', 'bulletList', 'orderedList', 'taskList'],
  ['link', 'image', 'table'],
  ['togglePreview', 'viewEditor', 'viewSplit', 'viewPreview', 'viewWysiwyg', 'viewGrid', 'syncScroll'],
  ['wordWrap', 'spellCheck', 'minimap', 'columnRuler', 'zoom', 'exportMenu'],
];
const TOOLBAR_RIGHT = ['themeSplit', 'language', 'settings', 'about'];
const PANEL_TOGGLES = ['leftPanel', 'bottomPanel', 'rightPanel'];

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
      return `<span class="stepper toolbar-zoom" title="${escapeHtml(t('tip.fontSize'))}">
        <button class="tool-button stepper-button-tool" data-command="zoomOut" title="${escapeHtml(commandTip('zoomOut'))}" aria-label="${escapeHtml(t('action.zoomOut'))}">${icon('minus')}</button>
        <input class="stepper-value" id="font-size-value" type="text" inputmode="numeric" value="${state.settings.editorFontSize}px" title="${escapeHtml(t('tip.fontSize'))}" aria-label="${escapeHtml(t('tip.fontSize'))}" />
        <button class="tool-button stepper-button-tool" data-command="zoomIn" title="${escapeHtml(commandTip('zoomIn'))}" aria-label="${escapeHtml(t('action.zoomIn'))}">${icon('plus')}</button>
      </span>`;
    }
    if (id === 'headingMenu') return `<span class="split-button">${plain('heading1')}<button class="tool-button split-arrow" data-command="headingMenu" title="${escapeHtml(commandTip('headingMenu'))}" aria-label="${escapeHtml(t('action.heading'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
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
  for (const element of root.querySelectorAll('#toolbar [data-command], #menubar .menubar-panels [data-command]')) {
    const id = element.dataset.command;
    element.disabled = !commandEnabled(id);
    const checked = commands[id]?.checked?.();
    element.classList.toggle('active', Boolean(checked));
    if (checked !== undefined) element.setAttribute('aria-pressed', String(Boolean(checked)));
  }
  // The grid and WYSIWYG buttons share one place: a CSV document shows the grid one, the others WYSIWYG.
  const table = isTableDoc(activeDoc()) && !state.showStart;
  const gridButton = root.querySelector('#toolbar [data-command="viewGrid"]');
  const wysiwygButton = root.querySelector('#toolbar [data-command="viewWysiwyg"]');
  if (gridButton) gridButton.hidden = !table;
  if (wysiwygButton) wysiwygButton.hidden = table;
  const size = root.querySelector('#font-size-value');
  if (size && document.activeElement !== size) size.value = `${state.settings.editorFontSize}px`;
}

/** The window can never be so narrow that toolbar buttons or menus are hidden. */
function updateMinimumWidth() {
  requestAnimationFrame(() => {
    const left = root.querySelector('.toolbar-left');
    const right = root.querySelector('.toolbar-right');
    const toolbar = root.querySelector('#toolbar');
    if (!left || !right) return;
    const style = getComputedStyle(toolbar);
    const menusWidth = [...root.querySelectorAll('.app-brand, #menubar > .menubar-item, .menubar-sep, .menubar-panels, .window-controls')].reduce((sum, el) => sum + el.offsetWidth + 2, 60);
    const width = Math.ceil(Math.max(menusWidth, left.scrollWidth + right.scrollWidth + 24 + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 2));
    if (Math.abs(width - state.minWidth) < 1) return;
    state.minWidth = width;
    document.documentElement.style.setProperty('--min-width', `${width}px`);
    native.setMinimumSize(width, 600);
  });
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
      ${state.docs.map((doc) => `<div class="tab ${doc.id === state.activeId ? 'active' : ''} ${isDirty(doc) ? 'dirty' : ''}" role="tab" aria-selected="${doc.id === state.activeId}" data-tab="${doc.id}" title="${escapeHtml(doc.path ?? doc.name)}${isDirty(doc) ? ` (${escapeHtml(t('status.modified'))})` : ''}">${icon(docIcon(doc))}<span class="tab-name">${escapeHtml(doc.name)}</span>${state.monitor.has(doc.id) ? icon('monitor', 'icon tiny tab-monitor') : doc.readOnly ? icon('lock', 'icon tiny') : ''}<span class="tab-dirty">●</span><button class="tab-close" data-tab-close="${doc.id}" title="${escapeHtml(t('action.closeTab'))}" aria-label="${escapeHtml(t('action.closeTab'))}">${icon('close')}</button></div>`).join('')}
    </div></div>
    <button class="tab-add" data-tab-add title="${escapeHtml(t('tip.newTab'))}" aria-label="${escapeHtml(t('tip.newTab'))}">${icon('plus')}</button>
    <div class="tab-nav">
      <button class="tab-scroll" data-tab-scroll="-1" title="${escapeHtml(t('tabs.left'))}" aria-label="${escapeHtml(t('tabs.left'))}">${icon('chevronLeft')}</button>
      <button class="tab-scroll" data-tab-scroll="1" title="${escapeHtml(t('tabs.right'))}" aria-label="${escapeHtml(t('tabs.right'))}">${icon('chevronRight')}</button>
    </div>`;
  const strip = tabs.querySelector('.tab-strip');
  strip.scrollLeft = scroll;
  // < > follow every scroll of the row (the buttons, the wheel, a tab brought into view).
  strip.addEventListener('scroll', updateTabNav, { passive: true });
  strip.addEventListener('wheel', (event) => {
    if (strip.scrollWidth <= strip.clientWidth) return;
    event.preventDefault();
    strip.scrollLeft += Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  }, { passive: false });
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

/** Only the tab states (dirty dot, title): cheaper than drawing the tabs on every key. */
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
    { label: t('action.save'), icon: 'save', disabled: doc.readOnly || !isSavable(doc.kind), run: () => saveDocument(doc) },
    { label: t('action.saveAs'), icon: 'saveAs', disabled: !isSavable(doc.kind), run: () => saveDocument(doc, { as: true }) },
    { label: t('tabs.rename'), icon: 'edit', disabled: Boolean(doc.path) && !doc.web, run: () => renameUntitled(doc) },
    { label: t('action.openAsHex'), icon: 'openAsHex', disabled: doc.kind === 'hex', run: () => openAsHex(doc) },
    'sep',
    { label: t('tabs.copyPath'), icon: 'copy', disabled: !doc.path || doc.web, run: () => copyText(doc.path).then(() => notify('success', t('notice.copied'))) },
    { label: t('tabs.copyName'), icon: 'copy', run: () => copyText(doc.name).then(() => notify('success', t('notice.copied'))) },
    { label: t('tabs.openFolder'), icon: 'folderOpen', disabled: !doc.path || doc.web || !desktop, run: () => native.openExternal(dirName(doc.path)).catch(showError) },
    { label: t('tabs.revealInExplorer'), icon: 'explorer', disabled: !doc.path || doc.web || !desktop, run: () => revealInExplorer(doc.path) },
  ], point);
}

// ───────────────────────── panels

function renderLeftPanel() { const host = root.querySelector('#left-panel'); if (host) renderLeft(appApi, host); }
function renderRightPanel() { const host = root.querySelector('#right-panel'); if (host) renderRight(appApi, host); }
function renderBottomPanel() { const host = root.querySelector('#bottom-panel'); if (host) renderBottom(appApi, host); }

/** Only the counts on the tabs of closed panels (cheap). */
function updatePanelBadges() {
  if (!state.settings.bottomOpen) return;
  const badge = root.querySelector('[data-panel-tab="bottom:log"] .panel-count');
  if (badge) badge.textContent = String(state.log.length);
}

function openPanelTab(side, tab) {
  updateSettings({ [`${side}Open`]: true, [`${side}Tab`]: tab });
}

function highlightOutline() {
  const doc = activeDoc();
  if (!doc || state.showStart || !editor || !isTextKind(doc.kind)) return;
  const line = editor.cursorInfo().line;
  let current = null;
  for (const item of root.querySelectorAll('.outline-item[data-outline-line]')) { if (Number(item.dataset.outlineLine) <= line) current = item; }
  for (const item of root.querySelectorAll('.outline-item.current')) if (item !== current) item.classList.remove('current');
  current?.classList.add('current');
}

let infoTimer = 0;
/** The information panel follows the cursor (line counter) without redrawing on every key. */
function scheduleInfo() {
  if (!state.settings.rightOpen || (state.settings.rightTab !== 'info' && state.settings.rightTab !== 'structure')) return;
  clearTimeout(infoTimer);
  infoTimer = setTimeout(renderRightPanel, state.settings.rightTab === 'structure' ? 300 : 150);
}

function docInfo(doc) {
  const out = { syntax: isTextKind(doc.kind) ? languageName(doc.kind, doc.name, doc.syntax) : null, stats: null, lineCounter: null };
  if (doc.kind === 'large' && doc === largeEditor.doc) {
    const c = largeEditor.cursorInfo();
    if (c.line && c.lines) out.lineCounter = { line: c.line, lines: c.lines, col: c.col, selectedLines: 0 };
  }
  if (isTextKind(doc.kind) && doc.state) {
    out.stats = cachedStats(doc);
    if (doc === editor.doc) {
      const c = editor.cursorInfo();
      const sel = editor.view.state.selection.main;
      const selectedLines = sel.empty ? 0 : editor.view.state.doc.lineAt(sel.to).number - editor.view.state.doc.lineAt(sel.from).number + 1;
      out.lineCounter = { line: c.line, lines: c.lines, col: c.col, selectedLines };
    } else out.lineCounter = { line: 1, lines: doc.state.doc.lines, col: 1, selectedLines: 0 };
  }
  return out;
}

async function loadDetails(path) {
  if (state.details.has(path) || !desktop) return;
  state.details.set(path, null);
  try { state.details.set(path, await native.fileDetails(path)); } catch { state.details.delete(path); return; }
  renderRightPanel();
}

async function computeHashes() {
  const doc = activeDoc();
  if (!doc) return;
  const key = doc.path ?? `doc:${doc.id}`;
  try {
    if (doc.path && !doc.web && desktop && !isDirty(doc)) state.hashes.set(key, await native.fileHashes(doc.path));
    else if (doc.kind === 'large' || doc.bytes instanceof PagedBytes) notify('info', t('large.saveFirst'));
    else {
      const text = isTextKind(doc.kind) ? await native.withPictures(editor.text(doc)) : '';
      state.hashes.set(key, { sha1: await tools.digest(text, 'SHA-1'), sha256: await tools.digest(text, 'SHA-256') });
    }
  } catch (error) { showError(error); }
  renderRightPanel();
}

function copyAllInfo() {
  const host = root.querySelector('#right-panel .panel-body');
  if (!host) return;
  const lines = [...host.querySelectorAll('.info-name, .info-row, .hash-row, .line-counter div')].map((el) => el.innerText.replace(/\s*\n\s*/g, ': ').trim());
  copyText(lines.join('\n')).then(() => notify('success', t('notice.copied')));
}

const bookmarkLinesOfActive = () => {
  const doc = activeDoc();
  if (!doc || !isTextKind(doc.kind) || !doc.state) return [];
  return bookmarkLines(doc === editor.doc ? editor.view.state : doc.state);
};

function afterBookmarks() {
  const doc = activeDoc();
  if (doc && doc === editor.doc) doc.state = editor.view.state;
  renderRightPanel();
}

// ───────────────────────── explorer and find in files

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

/** Shows a file's folder in the explorer, with the file marked. */
function revealInExplorer(path) {
  const dir = dirName(path);
  if (!state.explorer.root || !samePath(path.slice(0, state.explorer.root.length), state.explorer.root)) state.explorer.root = dir;
  // Open every folder between the root and the file.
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
  else if (action === 'collapseAll') { ex.expanded.clear(); renderLeftPanel(); }
}

function openFindInFiles() {
  const selected = onText() ? editor.selection().text : '';
  if (selected && !selected.includes('\n')) state.search.query = selected;
  if (!state.search.dir) state.search.dir = state.explorer.root || (activeDoc()?.path && !activeDoc().web ? dirName(activeDoc().path) : '');
  openPanelTab('right', 'search');
  requestAnimationFrame(() => root.querySelector('[data-search-form] input[name="query"]')?.focus());
}

async function runSearch(form) {
  const data = new FormData(form);
  const s = state.search;
  s.query = String(data.get('query') ?? '');
  s.replacement = String(data.get('replacement') ?? '');
  s.dir = String(data.get('dir') ?? '').trim();
  s.ext = String(data.get('ext') ?? '');
  s.caseSensitive = data.get('caseSensitive') === 'on';
  s.wholeWord = data.get('wholeWord') === 'on';
  if (!s.query || !s.dir) { notify('info', t('search.need')); return; }
  s.busy = true;
  renderRightPanel();
  try {
    const extensions = s.ext.split(/[,\s;]+/).map((e) => e.replace(/^\*?\./, '').trim()).filter(Boolean);
    const result = await native.searchFiles({ dir: s.dir, query: s.query, caseSensitive: s.caseSensitive, wholeWord: s.wholeWord, extensions });
    Object.assign(s, { hits: result.hits, files: result.files, truncated: result.truncated });
    log('info', t('search.summary', { hits: result.hits.length, files: new Set(result.hits.map((h) => h.path)).size, scanned: result.files }));
  } catch (error) {
    showError(error);
  } finally {
    s.busy = false;
    renderRightPanel();
  }
}

async function openAt(path, line, col = 1) {
  const doc = await openFile({ path });
  if (!doc || !isTextKind(doc.kind)) return;
  leaveWysiwyg();
  if (isLarge()) largeEditor.goToLine(line); else editor.goToLine(line, col);
}

// ───────────────────────── status bar

function encodingLabel(encoding) {
  return { 'utf-8': 'UTF-8', 'utf-8-bom': 'UTF-8 BOM', 'utf-16le': 'UTF-16 LE', 'utf-16be': 'UTF-16 BE', 'euc-kr': 'EUC-KR' }[encoding] ?? charsetName(encoding);
}

/**
 * Encoding › Character sets: "Reopen with" reads the file's bytes again as that character set (a file
 * that was shown with the wrong letters); "Convert to" keeps the text and saves it in that set. Both by
 * script group, as in Notepad++. Desktop only (the browser cannot write legacy character sets).
 */
function charsetMenus() {
  const doc = activeDoc();
  const canReopen = onText() && desktop && Boolean(doc?.path) && !doc.web;
  const groups = (run, disabled) => CHARSET_GROUPS.map((g) => ({ label: g[lang()], icon: 'globe', items: g.sets.map((id) => ({ label: charsetName(id), checked: doc?.encoding === id, disabled, run: () => run(id) })) }));
  return [
    { label: t('submenu.charsetReopen'), icon: 'reload', disabled: !canReopen, items: groups((id) => reopenWithCharset(doc, id), !canReopen) },
    { label: t('submenu.charsetConvert'), icon: 'encoding', disabled: !onText() || !desktop, items: groups((id) => setEncoding(id), !onText() || !desktop) },
  ];
}

async function reopenWithCharset(doc, encoding) {
  if (!doc?.path) return;
  if (isDirty(doc)) {
    const answer = await confirmDialog({ title: t('submenu.charsetReopen'), message: t('confirm.reload', { name: doc.name }), yes: t('action.reload'), danger: true, icon: 'reload' });
    if (answer !== 'yes') return;
  }
  const data = await readAgain(doc, (job) => native.readFileAs(doc.path, encoding, job));
  if (!data) return;
  const decoded = decodeText(data.text);
  editor.setText(doc, decoded.text);
  editor.resetChanges(doc);
  doc.savedDoc = doc.state.doc;
  doc.encoding = encoding;
  doc.eol = decoded.eol;
  doc.strayCr = decoded.strayCr;
  doc.mtime = data.mtime;
  refreshTabState(doc);
  renderAll();
  notify('success', t('notice.reopenedAs', { name: doc.name, encoding: charsetName(encoding) }));
}

let statsCache = { doc: null, version: null, value: null };
function cachedStats(doc) {
  const text = doc.state.doc;
  if (statsCache.doc !== doc || statsCache.version !== text) statsCache = { doc, version: text, value: textStats(text.toString()) };
  return statsCache.value;
}

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const doc = state.showStart ? null : activeDoc();
  const notice = state.notice ? `<span class="status-notice ${state.notice.kind}">${icon(state.notice.kind === 'error' ? 'error' : state.notice.kind === 'success' ? 'check' : 'info')}<span>${escapeHtml(state.notice.text)}</span></span>` : '<span class="status-notice"></span>';
  const problems = state.problems.length ? `<button class="status-item ${state.problems.some((p) => p.severity === 'error') ? 'warn' : ''}" data-command="problems" title="${escapeHtml(t('panel.problems'))}">${icon('problems')}<span>${state.problems.length}</span></button>` : '';
  if (!doc) {
    bar.innerHTML = `<span class="status-item">${icon('home')}<span>${escapeHtml(t('status.start'))}</span></span><span class="status-item">${icon('file')}<span>${escapeHtml(t('status.openDocs', { n: state.docs.length }))}</span></span>${notice}<span class="status-item clock">${icon('globe')}<span>${escapeHtml(desktop ? t('status.desktop') : t('status.web'))}</span></span>`;
    return;
  }
  if (doc.kind === 'hex') {
    const h = state.hexInfo;
    const v = h?.values;
    bar.innerHTML = `<span class="status-item">${icon('hexFile')}<span>${escapeHtml(t('kind.hex'))}</span></span>
      ${h ? `<button class="status-item" data-command="gotoLine" title="${escapeHtml(commandTip('gotoLine'))}">${icon('goTo')}<span>${escapeHtml(t('hex.offset', { hex: h.offset.toString(16).toUpperCase().padStart(8, '0'), dec: h.offset.toLocaleString() }))}</span></button>` : ''}
      ${h?.selected ? `<span class="status-item">${icon('selectAll')}<span>${escapeHtml(t('status.selectedBytes', { n: h.selected }))}</span></span>` : ''}
      ${v ? `<span class="status-item" title="u16 LE ${v.u16le ?? '—'} · BE ${v.u16be ?? '—'}\nu32 LE ${v.u32le ?? '—'} · BE ${v.u32be ?? '—'}\ni32 LE ${v.i32le ?? '—'} · f32 LE ${v.f32le ?? '—'}">${icon('hashTool')}<span>${v.u8} · 0x${v.u8.toString(16).toUpperCase().padStart(2, '0')} · ${v.u8.toString(2).padStart(8, '0')}</span></span>` : ''}
      ${notice}
      <span class="status-item ${isDirty(doc) ? 'modified' : 'saved'}">${icon(isDirty(doc) ? 'edit' : 'check')}<span>${escapeHtml(isDirty(doc) ? t('status.modified') : t('status.saved'))}</span></span>
      <span class="status-item">${escapeHtml(h?.insert ? 'INS' : 'OVR')}</span>
      <span class="status-item clock">${icon('hexFile')}<span>${escapeHtml(formatSize(doc.bytes.length))}</span></span>`;
    return;
  }
  if (doc.kind === 'large') { renderLargeStatus(bar, doc, notice); return; }
  if (!isTextKind(doc.kind)) {
    bar.innerHTML = `<span class="status-item">${icon(KINDS[doc.kind]?.icon ?? 'file')}<span>${escapeHtml(t(`kind.${doc.kind}`))}</span></span>${notice}${doc.size !== undefined ? `<span class="status-item clock">${icon('hexFile')}<span>${escapeHtml(formatSize(doc.size))}</span></span>` : ''}`;
    return;
  }
  const cursor = editor.cursorInfo();
  const stats = cachedStats(doc);
  const dirty = isDirty(doc);
  const syntax = languageName(doc.kind, doc.name, doc.syntax);
  bar.innerHTML = `
    <button class="status-item" data-status="kind" title="${escapeHtml(t('tip.kind'))}">${icon(KINDS[doc.kind].icon)}<span>${escapeHtml(t(`kind.${doc.kind}`))}${syntax && doc.kind === 'text' ? ` · ${escapeHtml(syntax)}` : ''}</span></button>
    <button class="status-item line-counter-status" data-command="gotoLine" title="${escapeHtml(t('info.lineCounterTip'))}">${icon('lineNumbers')}<span>${escapeHtml(t('status.cursor', { line: cursor.line.toLocaleString(), lines: cursor.lines.toLocaleString(), col: cursor.col }))}</span></button>
    ${cursor.selected ? `<span class="status-item">${icon('selectAll')}<span>${escapeHtml(t('status.selected', { n: cursor.selected }))}${cursor.ranges > 1 ? ` · ${cursor.ranges}` : ''}</span></span>` : ''}
    <button class="status-item" data-command="stats" title="${escapeHtml(t('action.stats'))}">${icon('wordCount')}<span>${escapeHtml(t('status.words', { words: stats.words.toLocaleString(), chars: stats.chars.toLocaleString() }))}</span></button>
    ${problems}
    ${notice}
    ${editor.recording ? `<button class="status-item warn" data-command="macroStop">${icon('macroRecord')}<span>REC</span></button>` : ''}
    <span class="status-item ${dirty ? 'modified' : 'saved'}">${icon(dirty ? 'edit' : 'check')}<span>${escapeHtml(dirty ? t('status.modified') : doc.path ? t('status.saved') : t('status.new'))}</span></span>
    ${doc.readOnly ? `<button class="status-item warn" data-command="readOnly" title="${escapeHtml(t('action.readOnly'))}">${icon('lock')}<span>${escapeHtml(t('status.readOnly'))}</span></button>` : ''}
    <button class="status-item" data-command="spellCheck" title="${escapeHtml(commandTip('spellCheck'))}">${icon('spellCheck')}<span>${escapeHtml(state.settings.spellCheck ? t(`spell.${state.settings.spellLanguages}`) : t('spell.off'))}</span></button>
    <button class="status-item" data-status="tab" title="${escapeHtml(t('tip.tabSize'))}">${icon('indentMore')}<span>${escapeHtml(state.settings.insertSpaces ? t('status.spaces', { n: state.settings.tabSize }) : t('status.tabs', { n: state.settings.tabSize }))}</span></button>
    <button class="status-item" data-status="eol" title="${escapeHtml(t('tip.eol'))}">${icon('lineEnding')}<span>${doc.eol.toUpperCase()}</span></button>
    <button class="status-item clock" data-status="encoding" title="${escapeHtml(t('tip.encoding'))}">${icon('encoding')}<span>${escapeHtml(encodingLabel(doc.encoding))}</span></button>`;
}

/** The status bar of a file that is not kept in the memory: lines once they are counted, and what runs. */
function renderLargeStatus(bar, doc, notice) {
  if (largeEditor.doc !== doc) return;
  const { status, busy } = doc.large;
  const c = largeEditor.cursorInfo();
  const dirty = isDirty(doc);
  const item = (glyph, text, tip = '') => `<span class="status-item" title="${escapeHtml(tip)}">${icon(glyph)}<span>${escapeHtml(text)}</span></span>`;
  const progress = busy?.label ? item('clock', `${busy.label} ${busy.permille ? `${(busy.permille / 10).toFixed(1)}% ` : ''}· ${t('large.escStops')}`) : notice;
  bar.innerHTML = `${item('txtFile', t('kind.large'), t('large.tip'))}
    <button class="status-item line-counter-status" data-command="gotoLine" title="${escapeHtml(t('info.lineCounterTip'))}">${icon('lineNumbers')}<span>${escapeHtml(t('status.cursor', { line: c.line?.toLocaleString() ?? '…', lines: c.lines?.toLocaleString() ?? '…', col: c.col }))}</span></button>
    ${c.selected ? item('selectAll', t('status.selected', { n: c.selected })) : ''}
    ${progress}
    <span class="status-item ${dirty ? 'modified' : 'saved'}">${icon(dirty ? 'edit' : 'check')}<span>${escapeHtml(dirty ? t('status.modified') : t('status.saved'))}</span></span>
    ${doc.readOnly ? item('lock', t('status.readOnly')) : ''}
    ${item('lineEnding', doc.eol.toUpperCase())}
    <button class="status-item" data-status="encoding" title="${escapeHtml(t('submenu.charsetReopen'))}">${icon('encoding')}<span>${escapeHtml(encodingLabel(doc.encoding))}</span></button>
    <span class="status-item clock">${icon('hexFile')}<span>${escapeHtml(formatSize(status.size))}</span></span>`;
}

function statusMenu(kind, anchor) {
  if (isLarge()) {
    const doc = activeDoc();
    const sets = (ids) => ids.map((id) => ({ label: encodingLabel(id), checked: doc.encoding === id, run: () => reloadLarge(doc, { ask: true, encoding: id }) }));
    return showMenu([...sets(['utf-8', 'utf-16le', 'utf-16be']), 'sep', ...CHARSET_GROUPS.map((g) => ({ label: g[lang()], icon: 'globe', items: sets(g.sets) }))], anchor);
  }
  const m = menus().tools;
  if (kind === 'kind') return showMenu([...m.find((item) => item.icon === 'codeFile').items, 'sep', { label: t('submenu.syntax'), icon: 'syntax', items: syntaxItems() }], anchor);
  if (kind === 'encoding') return showMenu(m.find((item) => item.icon === 'encoding').items, anchor);
  if (kind === 'eol') return showMenu(m.find((item) => item.icon === 'lineEnding').items, anchor);
  if (kind === 'tab') {
    return showMenu([
      ...[2, 4, 8].map((n) => ({ label: t('status.spaces', { n }), checked: state.settings.insertSpaces && state.settings.tabSize === n, run: () => updateSettings({ tabSize: n, insertSpaces: true }) })),
      'sep',
      ...[2, 4, 8].map((n) => ({ label: t('status.tabs', { n }), checked: !state.settings.insertSpaces && state.settings.tabSize === n, run: () => updateSettings({ tabSize: n, insertSpaces: false }) })),
      'sep', ...menuItems(['tabsToSpaces', 'spacesToTabs']),
    ], anchor);
  }
  return undefined;
}

// ───────────────────────── problems

let problemsTimer = 0;
function scheduleProblems(delay = 600) {
  clearTimeout(problemsTimer);
  problemsTimer = setTimeout(computeProblems, delay);
}

function computeProblems() {
  const doc = state.showStart ? null : activeDoc();
  if (!doc || !isTextKind(doc.kind) || !doc.state) state.problems = [];
  else {
    const text = editor.text(doc);
    const found = lint(doc.kind, text, doc.name);
    if (state.settings.spellCheck && doc === editor.doc) {
      const seen = new Set();
      for (const m of misspellings(editor.view)) {
        if (seen.size > 300) break;
        const line = editor.view.state.doc.lineAt(m.from);
        const key = `${m.word}@${line.number}`;
        if (seen.has(key)) continue;
        seen.add(key);
        found.push({ line: line.number, col: m.from - line.from + 1, severity: 'info', code: 'spelling', params: { word: m.word } });
      }
    }
    state.problems = found.sort((a, b) => a.line - b.line || a.col - b.col);
  }
  if (state.settings.bottomOpen && state.settings.bottomTab === 'problems') renderBottomPanel();
  renderStatus();
}

// ───────────────────────── documents

function makeDoc({ name, path = null, kind, text = '', encoding = 'utf-8', eol = 'lf', mtime = 0, web = false, handle = null, readOnly = false }) {
  return { id: nextId++, name, path, kind: kind ?? kindOf(name), text, encoding, eol, mtime, web, handle, readOnly, state: null, savedDoc: null, scroll: null, previewRatio: 0, syntax: null };
}

/** The editor extensions that depend on the document (pictures in the source). */
function docExtras(doc) {
  return state.settings.inlineImages && ['markdown', 'html'].includes(doc.kind) ? inlineImages((src) => resolveImage(doc, src)) : [];
}

async function createDocState(doc) {
  doc.state = await editor.createState(doc, state.settings, isDark(), docExtras(doc));
}

/** Adds a document (text documents start as saved; callers mark new texts unsaved). */
async function addDocument(doc) {
  if (isTextKind(doc.kind)) {
    await createDocState(doc);
    doc.savedDoc = doc.state.doc;
    delete doc.text;
  }
  // A blank, untouched first document gives its place to an opened one.
  const first = state.docs[0];
  const blank = state.docs.length === 1 && isTextKind(first.kind) && !first.path && !isDirty(first) && editor.text(first) === '';
  if (blank && doc.path) state.docs = [];
  state.docs.push(doc);
  activate(doc);
  return doc;
}

function activate(doc) {
  if (!doc) return;
  const current = activeDoc();
  if (current && editor.doc === current && inWysiwyg()) wysiwyg.flush();
  if (current && editor.doc === current) current.previewRatio = preview.scrollRatio();
  viewerHandle?.stop?.();
  state.activeId = doc.id;
  state.showStart = false;
  mountDocument(doc);
  renderAll();
  scheduleProblems(100);
  requestAnimationFrame(() => focusDocument());
  saveSessionSoon();
}

function focusDocument() {
  const doc = activeDoc();
  if (!doc) return;
  if (doc.kind === 'hex') hexEditor.focus();
  else if (doc.kind === 'large') largeEditor.focus();
  else if (!isTextKind(doc.kind)) viewerHandle?.focus?.();
  else if (inWysiwyg()) wysiwyg.focus();
  else if (inGrid()) sheet.focus();
  else editor.focus();
}

async function mountDocument(doc) {
  if (isTextKind(doc.kind)) {
    if (doc.stale) { doc.stale = false; const text = editor.text(doc); const saved = doc.savedDoc; doc.text = text; await createDocState(doc); doc.savedDoc = saved; delete doc.text; }
    editor.show(doc, state.settings, isDark());
    preview.clear();
    wysiwyg.clear();
    if (doc.path && !doc.web) native.allowDirectory(dirName(doc.path));
    return;
  }
  editor.doc = editor.doc === doc ? null : editor.doc;
  hexHost.hidden = doc.kind !== 'hex';
  largeHost.hidden = doc.kind !== 'large';
  viewerHost.hidden = doc.kind === 'hex' || doc.kind === 'large';
  viewerHandle = null;
  if (doc.kind === 'hex') { hexEditor.show(doc); return; }
  if (doc.kind === 'large') { largeEditor.show(doc); renderStatus(); return; }
  if (doc.kind === 'compare') { viewerHost.innerHTML = ''; viewerHost.dataset.kind = 'compare'; viewerHandle = showCompare(viewerHost, doc, compareHooks(doc)); return; }
  viewerHandle = showViewer(viewerHost, doc, {
    notify,
    status: () => {},
    menu: (anchor, items) => showMenu(items, anchor),
    copyImage: (blob) => copyImageBlob(blob),
    save: (name, blob) => saveBlob(doc, name, blob),
  });
}

function onDocChanged(doc) {
  refreshTabState(doc);
  renderStatus();
  renderToolbarState();
  schedulePreview();
  scheduleOutline();
  scheduleProblems();
  scheduleInfo();
  saveSessionSoon();
  if (modeFor(doc) === 'wysiwyg' && !applyingWysiwyg) scheduleWysiwyg(doc);
  if (modeFor(doc) === 'grid' && !applyingGrid && doc === activeDoc()) sheet.show(doc, editor.text(doc));
}

let outlineTimer = 0;
function scheduleOutline() {
  clearTimeout(outlineTimer);
  outlineTimer = setTimeout(() => { if (state.settings.leftTab === 'outline' || state.settings.leftTab === 'documents') renderLeftPanel(); }, 300);
}

async function newDocument(kind, text = '', name = null) {
  const doc = makeDoc({ name: name ?? untitledName(kind, state.docs.map((d) => d.name), t('doc.untitled')), kind, text, eol: desktop && /Win/i.test(navigator.platform) ? 'crlf' : 'lf' });
  await addDocument(doc);
  // Not saved yet, but not changed either: it only counts as changed once its text differs from this.
  if (text) { doc.savedDoc = null; doc.baseDoc = doc.state?.doc ?? null; refreshTabState(doc); renderStatus(); }
  log('info', t('notice.newFrom', { name: doc.name }));
  return doc;
}

async function newFromTemplate(id) {
  const template = templateById(id);
  if (!template) return;
  const kind = template.kind;
  const text = templateText(template, lang());
  const name = ['markdown', 'html', 'text'].includes(id) ? null : `${t(`templateName.${id}`, null, template[lang()][0])}.${defaultExt(kind)}`;
  await newDocument(kind, text, name && !state.docs.some((d) => d.name === name) ? name : null);
  notify('success', t('notice.newFrom', { name: template[lang()][0] }));
}

async function openSample(id) {
  const sample = sampleById(id);
  if (!sample) return;
  const existing = state.docs.find((doc) => doc.sample === id);
  if (existing) return activate(existing);
  const doc = makeDoc({ name: sample.file, kind: kindOf(sample.file), text: sample.text });
  doc.sample = id;
  await addDocument(doc);
  notify('info', t('notice.sample', { name: sample[lang()][0] }));
  return doc;
}

async function pasteAsNew() {
  const text = await readClipboard();
  if (!text) { notify('info', t('notice.clipboardEmpty')); return; }
  const kind = /^\s*<(!doctype|html|body|div|p|h\d|table|section)\b/i.test(text) ? 'html' : /^\s{0,3}(#{1,6}\s|[-*+]\s|>\s|```)/m.test(text) ? 'markdown' : 'text';
  await newDocument(kind, text);
}

async function openWithDialog(directory) {
  const files = await native.chooseFiles(fileLabels(), directory);
  for (const file of files) await openFile(file);
}

/** Opens a file ({ path } on the desktop, { handle } / { file } in the browser); an open one is just shown. */
async function openFile(file, { quiet = false, asHex = false } = {}) {
  // The program's own files (a double click in Explorer): what they stand for, not their text.
  if (desktop && !file.web && !asHex && !quiet && [SESSION_EXT, PROJECT_EXT].includes(extOf(file.path))) {
    try {
      const own = { name: baseName(file.path), text: (await native.readFile(file)).text };
      if (extOf(file.path) === SESSION_EXT) await openSessionText(own); else addProject(own);
    } catch (error) { await showError(error, t('error.open', { name: baseName(file.path) })); }
    return null;
  }
  const kind = asHex ? 'hex' : kindOf(file.path);
  const already = state.docs.find((doc) => doc.path && !doc.web && !file.web && samePath(doc.path, file.path) && (doc.kind === 'hex') === (kind === 'hex'));
  if (already) { activate(already); return already; }
  let doc;
  try {
    const bytes = desktop && !file.web && !isViewerKind(kind) ? (await native.fileStat(file.path))?.size ?? 0 : 0;
    const big = bytes > LARGE_FILE;
    // A big Markdown / HTML file is mostly pictures: without them it is an ordinary document.
    const short = big && kind !== 'hex' ? await opening(file.path, bytes, (job) => native.readShort(file.path, LARGE_FILE, job)) : null;
    if (big && !short) doc = await openBig(file, kind === 'hex', asHex);
    else if (isViewerKind(kind)) {
      const size = file.file?.size ?? (desktop && !file.web ? (await native.fileDetails(file.path).catch(() => null))?.size : undefined);
      doc = makeDoc({ name: baseName(file.path), path: file.path, kind, web: Boolean(file.web), handle: file.handle ?? null, readOnly: true });
      doc.url = await native.viewUrl(file);
      doc.size = size;
      doc.sizeText = size !== undefined ? formatSize(size) : '';
    } else if (kind === 'hex') {
      const bytes = await native.readBytes(file);
      doc = makeDoc({ name: asHex && isTextKind(kindOf(file.path)) ? `${baseName(file.path)} [HEX]` : baseName(file.path), path: file.path, kind: 'hex', web: Boolean(file.web), handle: file.handle ?? null });
      doc.bytes = bytes;
      doc.hexVersion = 0;
      doc.savedHexVersion = 0;
    } else {
      const data = short ?? (file.web ? await native.readFile(file) : await opening(file.path, bytes, (job) => native.readFile(file, job)));
      const decoded = decodeText(data.text);
      doc = makeDoc({ name: baseName(file.path), path: file.path, text: decoded.text, encoding: data.encoding, eol: decoded.eol, mtime: data.mtime, web: Boolean(file.web), handle: file.handle ?? null });
      doc.strayCr = decoded.strayCr;
    }
  } catch (error) {
    if (native.isCancelled(error)) { notify('info', t('large.cancelled')); return null; }
    // Not text: the hex editor shows it.
    if (!asHex && /binary|이진/i.test(String(error?.message ?? error))) return openFile(file, { quiet, asHex: true });
    if (!quiet) await showError(error, t('error.open', { name: baseName(file.path) }));
    if (!file.web) { state.recent = removeRecent(state.recent, file.path); storeRecent(store, state.recent); }
    renderAll();
    return null;
  }
  await addDocument(doc);
  remember(doc);
  if (!quiet) notify('success', t('notice.opened', { name: doc.name }));
  if (isTextKind(doc.kind) && plugins.some((p) => p.enabled && p.hooks?.includes('onOpen'))) runPluginHooks('onOpen', doc);
  return doc;
}

/** Reading and writing with a progress window when it takes long (dialog.js). */
const opening = (path, size, work) => withProgress({ title: t('progress.opening'), icon: 'folderOpen', name: baseName(path), size: size ? formatSize(size) : '' }, work);
const saving = (path, size, work, large = null) => withProgress({ title: t('progress.saving'), icon: 'save', name: baseName(path), size: size ? formatSize(size) : '', large }, work);

/** A file over LARGE_FILE: it stays on the disk, the app process reads and edits it there (large.rs). */
async function openBig(file, hex, asHex) {
  const opened = await native.openLarge(file.path, hex ? 'bytes' : null);
  const name = baseName(file.path);
  if (!hex) {
    const doc = makeDoc({ name, path: file.path, kind: 'large', encoding: opened.encoding, eol: opened.eol, mtime: opened.mtime, readOnly: opened.readonly });
    LargeEditor.attach(doc, opened);
    return doc;
  }
  const doc = makeDoc({ name: asHex && kindOf(file.path) !== 'hex' ? `${name} [HEX]` : name, path: file.path, kind: 'hex' });
  doc.bytes = new PagedBytes({ id: opened.id, status: opened.reply.status, call: native.large, encode: native.toBase64, onLoad: () => hexEditor.loaded(doc), onError: (error) => showError(error) });
  return doc;
}

/** The program gives a big file back (the tab closes, or it is read again). */
function closeBig(doc) {
  if (doc.large) largeEditor.close(doc);
  if (doc.bytes instanceof PagedBytes) doc.bytes.close();
}

/** A big file read again: after a change on the disk, or as another character set. */
async function reloadLarge(doc, { ask = false, encoding = null } = {}) {
  if (ask && isDirty(doc)) {
    const answer = await confirmDialog({ title: t('action.reload'), message: t('confirm.reload', { name: doc.name }), yes: t('action.reload'), danger: true, icon: 'reload' });
    if (answer !== 'yes') return;
  }
  const at = doc.large.status.start;
  const opened = await native.openLarge(doc.path, encoding ?? doc.encoding);
  closeBig(doc);
  LargeEditor.attach(doc, opened);
  Object.assign(doc, { encoding: opened.encoding, eol: opened.eol, mtime: opened.mtime, readOnly: opened.readonly });
  state.details.delete(doc.path);
  if (doc === activeDoc()) { largeEditor.show(doc); if (at) await largeEditor.jump(at); }
  refreshTabState(doc);
  renderAll();
  notify('success', t('notice.reloaded', { name: doc.name }));
}

async function saveLarge(doc, { as }) {
  let path = doc.path;
  if (as) path = await native.chooseSavePath(fileLabels(), doc.path, kindOf(doc.path));
  if (!path) return false;
  if (!as) {
    const stat = await native.fileStat(path).catch(() => null);
    if (stat && stat.mtime > doc.mtime + 1000) {
      const answer = await confirmDialog({ title: t('action.save'), message: t('confirm.overwriteChanged', { name: doc.name }), yes: t('action.overwrite'), danger: true, icon: 'warning' });
      if (answer !== 'yes') return false;
    }
  }
  const stat = await saving(path, doc.large.status.size, () => largeEditor.save(doc, path), doc.large.id);
  if (!stat) return false;
  Object.assign(doc, { path, name: baseName(path), mtime: stat.mtime });
  state.details.delete(path);
  state.explorer.cache.delete(dirName(path));
  remember(doc);
  refreshTabState(doc);
  renderAll();
  notify('success', t('notice.saved', { name: doc.name }));
  saveSessionSoon();
  return true;
}

/** The current document (or its file) in the hex editor. */
async function openAsHex(doc) {
  if (!doc) return;
  if (doc.kind === 'large' && isDirty(doc)) { notify('info', t('large.saveFirst')); return; }
  if (doc.path && !doc.web && desktop && !isDirty(doc)) return openFile({ path: doc.path }, { asHex: true });
  const bytes = isTextKind(doc.kind) ? new TextEncoder().encode(await native.withPictures(encodeText(editor.text(doc), { eol: doc.eol, strayCr: doc.strayCr }))) : new Uint8Array(0);
  const hex = makeDoc({ name: `${doc.name} [HEX]`, kind: 'hex' });
  hex.bytes = bytes;
  hex.hexVersion = 0;
  hex.savedHexVersion = 0;
  hex.unsavedHex = true;
  return addDocument(hex);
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

/** An open document's file once more; null when the user stopped it. */
async function readAgain(doc, read) {
  const size = (await native.fileStat(doc.path).catch(() => null))?.size;
  try { return await opening(doc.path, size, read); } catch (error) {
    if (!native.isCancelled(error)) throw error;
    notify('info', t('large.cancelled'));
    return null;
  }
}

async function reloadDocument(doc, ask) {
  if (doc?.kind === 'large') { await reloadLarge(doc, { ask }); return; }
  if (!doc?.path || doc.web || !isTextKind(doc.kind)) return;
  if (ask && isDirty(doc)) {
    const answer = await confirmDialog({ title: t('action.reload'), message: t('confirm.reload', { name: doc.name }), yes: t('action.reload'), danger: true, icon: 'reload' });
    if (answer !== 'yes') return;
  }
  const data = await readAgain(doc, (job) => native.readFile({ path: doc.path }, job));
  if (!data) return;
  const decoded = decodeText(data.text);
  editor.setText(doc, decoded.text);
  editor.resetChanges(doc);
  doc.savedDoc = doc.state.doc;
  doc.encoding = data.encoding;
  doc.eol = decoded.eol;
  doc.strayCr = decoded.strayCr;
  doc.mtime = data.mtime;
  state.details.delete(doc.path);
  refreshTabState(doc);
  renderAll();
  notify('success', t('notice.reloaded', { name: doc.name }));
}

/** Saves a document; `as` asks for a new name. Returns true when it was written. */
async function saveDocument(doc, { as = false } = {}) {
  if (!doc) return false;
  if (doc === activeDoc() && inWysiwyg()) wysiwyg.flush();
  if (doc === activeDoc()) flushGrid();
  if (doc.kind === 'hex') return saveHex(doc, { as });
  if (doc.kind === 'large') return saveLarge(doc, { as });
  if (!isTextKind(doc.kind)) return false;
  // Plugins' onSave may change the text first (a formatter, trailing spaces …).
  if (plugins.some((p) => p.enabled && p.hooks?.includes('onSave'))) await runPluginHooks('onSave', doc);
  updateMetaOnSave(doc);
  // (What is typed while the file is written is not in it.)
  const written = doc.state.doc;
  const text = encodeText(editor.text(doc), { eol: doc.eol, strayCr: doc.strayCr });
  if (desktop) {
    let path = doc.path;
    if (as || !path) {
      path = await native.chooseSavePath(fileLabels(), doc.path ? doc.path : withExt(doc.name, doc.kind), doc.kind);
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
      const stat = await saving(path, 0, (job) => native.writeFile({ ...doc, path }, text, job));
      doc.mtime = stat?.mtime ?? Date.now();
    } catch (error) {
      if (native.isCancelled(error)) notify('info', t('large.cancelled'));
      else await showError(error, t('error.save', { name: baseName(path) }));
      return false;
    }
    const renamed = path !== doc.path;
    doc.path = path;
    doc.name = baseName(path);
    state.details.delete(path);
    state.explorer.cache.delete(dirName(path));
    if (renamed) {
      const kind = kindOf(path);
      if (isTextKind(kind) && kind !== doc.kind) { doc.kind = kind; await editor.setLanguage(doc); preview.clear(); }
      native.allowDirectory(dirName(path));
    }
  } else {
    if (as) doc.handle = null;
    if (!doc.handle) doc.name = withExt(doc.name, doc.kind);
    let result;
    try { result = await native.writeFile(doc, text); } catch (error) { await showError(error, t('error.save', { name: doc.name })); return false; }
    if (!result) return false;
    doc.web = true;
    if (result.downloaded) notify('info', t('notice.downloaded', { name: doc.name }));
  }
  doc.savedDoc = written;
  if (doc.state.doc.eq(written)) editor.markSaved(doc);
  doc.sample = null;
  if (doc.pendingMeta && doc.path && !doc.web) { storeMeta(store, doc.path, doc.pendingMeta); doc.pendingMeta = null; }
  remember(doc);
  refreshTabState(doc);
  renderAll();
  notify('success', t('notice.saved', { name: doc.name }));
  saveSessionSoon();
  return true;
}

async function saveHex(doc, { as }) {
  if (desktop) {
    let path = doc.path && !doc.unsavedHex ? doc.path : null;
    if (as || !path) {
      const { dialog } = { dialog: await import('@tauri-apps/plugin-dialog') };
      path = await dialog.save({ defaultPath: doc.path ?? doc.name.replace(/ \[HEX\]$/, '') });
      if (!path) return false;
    }
    try { if (doc.bytes instanceof PagedBytes) await saving(path, doc.bytes.length, () => doc.bytes.save(path), doc.bytes.id); else await native.writeBytes({ ...doc, path }, doc.bytes); } catch (error) { if (native.isCancelled(error)) notify('info', t('large.cancelled')); else await showError(error, t('error.save', { name: baseName(path) })); return false; }
    doc.path = path;
    doc.name = baseName(path);
  } else {
    const result = await native.writeBytes(doc, doc.bytes).catch((error) => { showError(error); return null; });
    if (!result) return false;
  }
  doc.savedHexVersion = doc.hexVersion ?? 0;
  doc.unsavedHex = false;
  remember(doc);
  refreshTabState(doc);
  renderAll();
  notify('success', t('notice.saved', { name: doc.name }));
  return true;
}

async function saveAll() {
  flushGrid();
  for (const doc of [...state.docs]) if (isDirty(doc)) { activate(doc); if (!(await saveDocument(doc))) return false; }
  return true;
}

/** Asks about unsaved changes. Returns true when the document may close. */
async function confirmClose(doc) {
  if (doc === activeDoc()) flushGrid();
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
  if (editor.doc === doc) editor.doc = null;
  closeBig(doc);
  if (!state.docs.some((d) => d.state && editor.text(d).includes('embedded-image/'))) native.forgetPictures().catch(() => {});
  if (state.monitor.has(doc.id)) stopMonitor(doc);
  if (split?.doc === doc) { const other = state.docs.find((d) => isTextKind(d.kind) && d.state); if (other) split.show(other); else toggleSplit(false); }
  if (doc.url?.startsWith('blob:')) URL.revokeObjectURL(doc.url);
  if (state.activeId === doc.id) {
    viewerHandle?.stop?.();
    const next = state.docs[Math.min(index, state.docs.length - 1)];
    if (next) activate(next); else { state.activeId = null; state.showStart = true; preview.clear(); wysiwyg.clear(); state.problems = []; renderAll(); }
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
  doc.name = /\.[^.]+$/.test(name) ? name : `${name}.${defaultExt(doc.kind)}`;
  const kind = kindOf(doc.name);
  if (isTextKind(doc.kind) && isTextKind(kind) && kind !== doc.kind) { doc.kind = kind; await editor.setLanguage(doc); preview.clear(); }
  renderAll();
}

async function setKind(kind) {
  const doc = activeDoc();
  if (!doc || doc.kind === kind || !isTextKind(doc.kind)) return;
  if (inWysiwyg()) wysiwyg.flush();
  doc.kind = kind;
  if (!doc.path || doc.web) doc.name = withExt(doc.name, kind);
  doc.stale = true;
  await mountDocument(doc);
  preview.clear();
  renderAll();
  notify('info', t('notice.kind', { kind: t(`kind.${kind}`) }));
}

async function setSyntax(name) {
  const doc = activeDoc();
  if (!doc || !isTextKind(doc.kind)) return;
  doc.syntax = name;
  await editor.setLanguage(doc);
  renderAll();
  notify('info', t('notice.syntax', { name: name === 'plain' ? t('syntax.plain') : name?.startsWith(UDL_PREFIX) ? name.slice(UDL_PREFIX.length) : name ?? t('syntax.auto') }));
}

function setEncoding(encoding) {
  const doc = activeDoc();
  if (!doc) return;
  doc.encoding = encoding;
  markUnsaved(doc);
  refreshTabState(doc);
  renderAll();
  notify('info', t('notice.encoding', { name: encodingLabel(encoding) }));
}

function setEol(eol) {
  const doc = activeDoc();
  if (!doc || doc.eol === eol) return;
  doc.eol = eol;
  markUnsaved(doc);
  refreshTabState(doc);
  renderAll();
}

function toggleReadOnly() {
  const doc = activeDoc();
  if (!doc) return;
  doc.readOnly = !doc.readOnly;
  editor.setReadOnly(doc);
  renderAll();
}

/** The user's guide (doc/UsersGuide*.md) in a window of its own, with its contents, text size and language. */
function openGuide() {
  return native.openGuideWindow(`MyTextMaster — ${t('action.userGuide')}`).catch(showError);
}

// ───────────────────────── pictures: drop, paste, resolve

/** A URL for a picture path written in a document (relative to its folder on the desktop). */
async function resolveImage(doc, src) {
  if (!src || /^(data:|blob:|https?:)/i.test(src) || !doc?.path || doc.web || !desktop) return src;
  const dir = dirName(doc.path);
  const path = /^([a-zA-Z]:[\\/]|\/)/.test(src) ? src : joinPath(dir, decodeURIComponent(src.split(/[?#]/)[0]));
  await native.allowDirectory(dirName(path));
  return native.fileUrl(path);
}

/** Picture files into the active Markdown / HTML document: copied to images/ next to a saved document, embedded otherwise. */
async function insertImageFiles(files, insert, at) {
  const doc = activeDoc();
  if (!doc || !['markdown', 'html'].includes(doc.kind) || doc.readOnly) return false;
  const docDir = doc.path && !doc.web && desktop ? dirName(doc.path) : '';
  const parts = [];
  for (const file of files) {
    const name = baseName(file.path || 'image.png');
    const alt = name.replace(/\.[^.]+$/, '');
    try {
      let src;
      if (docDir && !file.web) src = await native.copyImage(file.path, docDir);
      else if (docDir) src = await native.writeImage(await native.readBytes(file), name.includes('.') ? name : `${name}.png`, docDir);
      else {
        const bytes = await native.readBytes(file);
        const type = file.file?.type || `image/${(/\.(\w+)$/.exec(name)?.[1] ?? 'png').toLowerCase().replace('jpg', 'jpeg').replace('svg', 'svg+xml')}`;
        src = `data:${type};base64,${native.toBase64(bytes)}`;
        if (!parts.length) notify('info', t('notice.imageEmbedded'));
      }
      parts.push(imageMarkup(doc.kind, src, alt));
    } catch (error) {
      notify('error', `${name}: ${error?.message ?? error}`);
    }
  }
  if (!parts.length) return true;
  if (insert) { for (const p of parts) await insert(p); return true; }
  if (inWysiwyg()) { for (const p of parts) await wysiwyg.insertImage(p); return true; }
  if (at) {
    const pos = editor.view.posAtCoords(at);
    if (pos !== null) editor.view.dispatch({ selection: { anchor: pos } });
  }
  editor.insert(parts.join(doc.kind === 'markdown' ? '\n' : '\n'));
  notify('success', t('notice.imagesInserted', { n: parts.length }));
  return true;
}

async function copyImageBlob(blob) {
  if (!globalThis.ClipboardItem) throw new Error(t('viewer.noClipboard'));
  await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
}

async function saveBlob(doc, name, blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (desktop) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const path = await save({ defaultPath: doc.path && !doc.web ? joinPath(dirName(doc.path), name) : name });
    if (!path) return;
    await native.writeBytes({ path }, bytes);
    state.explorer.cache.delete(dirName(path));
    notify('success', t('notice.saved', { name: baseName(path) }));
  } else native.download(name, bytes, blob.type);
}

// ───────────────────────── session

let sessionTimer = 0;
function saveSessionSoon() {
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(saveSessionNow, 800);
}

function sessionDocs() {
  return state.docs
    .filter((doc) => !doc.sample && !(doc.discarded && !doc.path) && (isTextKind(doc.kind) ? true : doc.path && !doc.web))
    .map((doc) => (isTextKind(doc.kind) ? { ...doc, text: editor.text(doc), dirty: isDirty(doc) && !doc.discarded } : { path: doc.path, kind: doc.kind, dirty: false, id: doc.id }));
}

function saveSessionNow() {
  clearTimeout(sessionTimer);
  if (!state.settings.restoreSession) { storeSession(store, { docs: [] }); return; }
  storeSession(store, sessionOf(sessionDocs(), state.activeId));
}

async function restoreSession() {
  const session = loadSession(store);
  if (!session?.docs?.length || !state.settings.restoreSession) return false;
  for (const entry of session.docs) {
    if (entry.dirty || !entry.path) {
      const doc = makeDoc({ name: entry.name ?? untitledName(entry.kind ?? 'text', state.docs.map((d) => d.name), t('doc.untitled')), path: entry.path ?? null, kind: isTextKind(entry.kind) ? entry.kind : 'text', text: entry.text ?? '', eol: entry.eol ?? 'lf' });
      await addDocument(doc);
      if (entry.dirty) {
        markUnsaved(doc);
        const data = entry.path && desktop ? await native.readFile({ path: entry.path }).catch(() => null) : null;
        if (data) { const decoded = decodeText(data.text); doc.savedDoc = textOf(decoded.text); doc.strayCr = decoded.strayCr; doc.mtime = data.mtime; doc.encoding = data.encoding; }
      }
    } else if (desktop) {
      await openFile({ path: entry.path }, { quiet: true, asHex: entry.kind === 'hex' });
    }
  }
  const active = state.docs[Math.min(session.active ?? 0, state.docs.length - 1)];
  if (active) activate(active);
  return state.docs.length > 0;
}

// ───────────────────────── editing commands

function leaveWysiwyg() {
  if (inWysiwyg()) { wysiwyg.flush(); updateSettings({ viewMode: 'split' }); }
}

function insertText(text) {
  // In the CSV grid the text goes into the active cell, not into the hidden CSV source.
  if (inGrid()) sheet.typeText(text);
  else if (inWysiwyg()) wysiwyg.command('text', text); else editor.insert(text);
}

/** After a palette or panel typed into the document: the keyboard goes back to where the text went. */
function refocusAfterInsert() {
  if (inGrid()) sheet.focus();
  else if (!inWysiwyg()) editor.focus();
}

/** A cell still being typed in the CSV grid is written into the document (before closing, quitting, saving). */
function flushGrid() {
  if (sheet?.editing) sheet.commit();
}

function textTool(fn) {
  leaveWysiwyg();
  editor.transform((text) => { try { return fn(text); } catch (error) { notify('error', String(error?.message ?? error)); return text; } });
}

function format(what) {
  const doc = activeDoc();
  if (!doc) return;
  if (inWysiwyg()) { wysiwyg.command(what); return; }
  const md = doc.kind === 'markdown';
  switch (what) {
    case 'bold': return md ? editor.wrap('**', '**', t('placeholder.bold')) : editor.wrap('<strong>', '</strong>', t('placeholder.bold'));
    case 'italic': return md ? editor.wrap('*', '*', t('placeholder.italic')) : editor.wrap('<em>', '</em>', t('placeholder.italic'));
    case 'strike': return md ? editor.wrap('~~', '~~', t('placeholder.strike')) : editor.wrap('<del>', '</del>', t('placeholder.strike'));
    case 'code': return md ? editor.wrap('`', '`', 'code') : editor.wrap('<code>', '</code>', 'code');
    case 'h1': case 'h2': case 'h3': case 'h4': {
      const level = Number(what[1]);
      return md ? editor.transformLines((text) => text.split('\n').map((line) => tools.setHeading(line, level)).join('\n'))
        : editor.transformLines((text) => `<h${level}>${text.replace(/^\s*<(h[1-6]|p)>|<\/(h[1-6]|p)>\s*$/g, '').trim() || t('placeholder.heading')}</h${level}>`);
    }
    case 'p': return md ? editor.transformLines((text) => text.split('\n').map((line) => tools.setHeading(line, 0)).join('\n'))
      : editor.transformLines((text) => `<p>${text.replace(/^\s*<(h[1-6]|p)>|<\/(h[1-6]|p)>\s*$/g, '').trim()}</p>`);
    case 'ul': return md ? editor.transformLines((text) => tools.togglePrefix(text, '- ')) : editor.transformLines((text) => htmlList('ul', text));
    case 'ol': return md ? editor.transformLines((text) => tools.togglePrefix(text, '1. ')) : editor.transformLines((text) => htmlList('ol', text));
    case 'task': return editor.transformLines((text) => tools.togglePrefix(text, '- [ ] '));
    case 'quote': return md ? editor.transformLines((text) => tools.togglePrefix(text, '> ')) : editor.transformLines((text) => `<blockquote>\n  ${text.trim()}\n</blockquote>`);
    default: return undefined;
  }
}

const htmlList = (tag, text) => `<${tag}>\n${text.split('\n').filter((line) => line.trim()).map((line) => `  <li>${line.trim()}</li>`).join('\n') || '  <li></li>'}\n</${tag}>`;

function linesTool(fn) {
  leaveWysiwyg();
  const { from, to } = editor.selection();
  if (from === to) editor.run('selectAll'); // no selection: the whole document
  editor.transformLines(fn);
}

async function insertLink() {
  const doc = activeDoc();
  const selected = inWysiwyg() ? wysiwyg.selectedText() : editor.selection().text;
  const values = await formDialog({
    title: t('action.link'), icon: 'link', ok: t('action.insert'),
    fields: [
      { id: 'text', label: t('field.linkText'), icon: 'textTool', value: selected || '' },
      { id: 'url', label: t('field.url'), icon: 'globe', value: /^https?:\/\//.test(selected) ? selected : 'https://', autofocus: true },
    ],
  });
  if (!values) return;
  const text = values.text || values.url;
  if (inWysiwyg()) { wysiwyg.command('link', { url: values.url, text }); return; }
  editor.insert(doc.kind === 'markdown' ? `[${text}](${values.url})` : `<a href="${escapeHtml(values.url)}">${escapeHtml(text)}</a>`);
}

async function insertImage() {
  const doc = activeDoc();
  const values = await formDialog({
    title: t('action.image'), icon: 'image', ok: t('action.insert'), note: t('field.imageNote'),
    fields: [
      { id: 'url', label: t('field.imageUrl'), icon: 'image', value: '', placeholder: 'images/picture.png', autofocus: true },
      { id: 'alt', label: t('field.alt'), icon: 'textTool', value: '' },
    ],
  });
  if (!values?.url) return;
  if (inWysiwyg()) { wysiwyg.command('image', values); return; }
  editor.insert(imageMarkup(doc.kind, values.url, values.alt));
}

async function insertTable() {
  const doc = activeDoc();
  const values = await formDialog({
    title: t('action.table'), icon: 'tableInsert', ok: t('action.insert'),
    fields: [
      { id: 'cols', label: t('field.columns'), icon: 'columns', type: 'number', value: 3, min: 1, max: 20, autofocus: true },
      { id: 'rows', label: t('field.rows'), icon: 'table', type: 'number', value: 3, min: 1, max: 100 },
    ],
  });
  if (!values) return;
  const cols = Math.max(1, Math.min(20, values.cols || 3));
  const rows = Math.max(1, Math.min(100, values.rows || 3));
  const header = t('field.column');
  if (inWysiwyg()) { wysiwyg.command('table', { cols, rows, header }); return; }
  editor.insertBlock(doc.kind === 'markdown' ? tools.markdownTable(cols, rows, header) : tools.htmlTable(cols, rows, header), 2);
}

async function insertCodeBlock() {
  const doc = activeDoc();
  const values = await formDialog({
    title: t('action.codeBlock'), icon: 'codeBlock', ok: t('action.insert'),
    fields: [{ id: 'language', label: t('field.language'), icon: 'codeFile', type: 'select', value: 'js', options: [['', t('field.noLanguage')], ['js', 'JavaScript'], ['ts', 'TypeScript'], ['python', 'Python'], ['java', 'Java'], ['c', 'C'], ['cpp', 'C++'], ['csharp', 'C#'], ['rust', 'Rust'], ['go', 'Go'], ['html', 'HTML'], ['css', 'CSS'], ['json', 'JSON'], ['sql', 'SQL'], ['bash', 'Bash'], ['powershell', 'PowerShell'], ['yaml', 'YAML'], ['markdown', 'Markdown']] }],
  });
  if (!values) return;
  if (inWysiwyg()) { wysiwyg.command('codeBlock', values.language); return; }
  const selected = editor.selection().text;
  if (doc.kind === 'markdown') {
    const open = `\`\`\`${values.language}\n`;
    editor.insertBlock(`${open}${selected}\n\`\`\``, open.length + selected.length);
  } else {
    const open = `<pre><code${values.language ? ` class="language-${values.language}"` : ''}>`;
    editor.insertBlock(`${open}${tools.escapeHtmlText(selected)}</code></pre>`, open.length);
  }
}

function insertFootnote() {
  const text = editor.text();
  let n = 1;
  while (text.includes(`[^${n}]`)) n += 1;
  editor.insert(`[^${n}]`);
  const view = editor.view;
  const end = view.state.doc.length;
  const note = `${text.endsWith('\n') ? '' : '\n'}\n[^${n}]: `;
  view.dispatch({ changes: { from: end, insert: note }, selection: { anchor: end + note.length }, scrollIntoView: true });
  editor.focus();
}

function formatHtmlDocument() {
  const indent = state.settings.insertSpaces ? ' '.repeat(state.settings.tabSize) : '\t';
  const { from, to } = editor.selection();
  if (from === to) editor.run('selectAll');
  editor.transformLines((text) => tools.formatHtml(text, indent));
  notify('success', t('notice.formatted'));
}

async function hashDialog() {
  const text = inWysiwyg() ? wysiwyg.selectedText() : editor.selection().text || editor.text();
  const rows = [];
  for (const algorithm of ['SHA-1', 'SHA-256', 'SHA-512']) rows.push([algorithm, await tools.digest(text, algorithm)]);
  await openHash({ n: text.length, rows });
}

async function macroRepeatDialog() {
  const values = await formDialog({ title: t('action.macroRepeat'), icon: 'macroRepeat', ok: t('action.run'), fields: [{ id: 'times', label: t('field.times'), icon: 'macroPlay', type: 'number', value: 5, min: 1, max: 10000, autofocus: true }] });
  if (!values) return;
  editor.playMacro(Math.max(1, Math.min(10000, values.times || 1)));
}

async function gotoLineDialog() {
  if (isHex()) {
    const values = await formDialog({ title: t('hex.goto'), icon: 'goTo', ok: t('action.go'), fields: [{ id: 'offset', label: t('hex.offsetField'), icon: 'hexFile', value: '0x0', autofocus: true }] });
    if (!values) return;
    const raw = String(values.offset).trim();
    const offset = /^0x/i.test(raw) || /[a-f]/i.test(raw) ? parseInt(raw.replace(/^0x/i, ''), 16) : Number(raw);
    if (Number.isFinite(offset)) hexEditor.goTo(offset);
    return;
  }
  leaveWysiwyg();
  const info = isLarge() ? largeEditor.cursorInfo() : editor.cursorInfo();
  if (isLarge()) Object.assign(info, { line: info.line ?? 1, lines: info.lines ?? Number.MAX_SAFE_INTEGER });
  const values = await formDialog({ title: t('action.gotoLine'), icon: 'goTo', ok: t('action.go'), fields: [{ id: 'line', label: t('field.line', { n: info.lines === Number.MAX_SAFE_INTEGER ? '…' : info.lines }), icon: 'lineNumbers', type: 'number', value: info.line, min: 1, max: info.lines, autofocus: true }] });
  if (values?.line) { if (isLarge()) await largeEditor.goToLine(values.line); else editor.goToLine(values.line); }
}

async function findCommand() {
  if (isHex()) {
    const values = await formDialog({ title: t('hex.find'), icon: 'search', ok: t('action.find'), fields: [{ id: 'query', label: t('hex.findField'), icon: 'search', value: '', autofocus: true }, { id: 'asHex', label: t('hex.asHex'), icon: 'hexFile', type: 'checkbox', value: true }] });
    if (values?.query && !await hexEditor.find(values.query, values.asHex)) notify('info', t('hex.notFound'));
    return;
  }
  if (isLarge()) { largeEditor.openFind(); return; }
  leaveWysiwyg();
  editor.run('find');
}

function setEditorFontSize(size) {
  updateSettings({ editorFontSize: Math.max(9, Math.min(32, Math.round(size))) });
}

function nextMode() {
  const doc = activeDoc();
  const order = doc?.kind === 'markdown' ? ['editor', 'split', 'preview', 'wysiwyg'] : ['editor', 'split', 'preview'];
  return order[(order.indexOf(modeFor(doc)) + 1) % order.length];
}

function togglePreview() {
  const mode = modeFor(activeDoc());
  if (mode === 'split' || mode === 'preview') setViewMode('editor');
  else setViewMode(state.lastPreviewMode ?? 'split');
}

function setViewMode(mode) {
  const current = modeFor(activeDoc());
  if (current === 'split' || current === 'preview') state.lastPreviewMode = current;
  if (inWysiwyg() && mode !== 'wysiwyg') wysiwyg.flush();
  updateSettings({ viewMode: mode });
  notify('info', t(`notice.view.${mode}`));
  requestAnimationFrame(() => focusDocument());
}

function toggleFocusMode() {
  state.focusMode = !state.focusMode;
  native.windowCommand('fullscreen');
  if (!desktop) {
    if (state.focusMode) document.documentElement.requestFullscreen?.().catch(() => {}); else if (document.fullscreenElement) document.exitFullscreen?.();
  }
  renderAll();
}

// ───────────────────────── WYSIWYG

let applyingWysiwyg = false;
let wysiwygTimer = 0;

/** A button of the Markdown tag bar: app commands that ask something (link, picture, table, code block), page commands otherwise. */
function applyMdTag(id) {
  const tag = mdTagById(id);
  if (!tag || !inWysiwyg() || activeDoc().readOnly) return;
  if (tag.command) run(tag.command);
  else wysiwyg.command(id);
  requestAnimationFrame(updateTagBar);
}

/** The tag bar shows which elements the caret is in (bold, heading level, list …). */
function updateTagBar() {
  const bar = root.querySelector('.md-tagbar');
  if (!bar || !inWysiwyg()) return;
  const s = wysiwyg.state();
  const on = {
    h1: s.block === 'h1', h2: s.block === 'h2', h3: s.block === 'h3', h4: s.block === 'h4', h5: s.block === 'h5', h6: s.block === 'h6', p: s.block === 'p',
    bold: s.bold, italic: s.italic, boldItalic: s.bold && s.italic, strike: s.strike,
    code: s.inline.includes('code') && s.block !== 'codeBlock', link: s.inline.includes('a'),
    ul: s.list === 'ul' && !s.task, ol: s.list === 'ol', task: s.task, quote: s.block === 'quote', codeBlock: s.block === 'codeBlock',
    kbd: s.inline.includes('kbd'), mark: s.inline.includes('mark'), u: s.inline.includes('u'), sup: s.inline.includes('sup'), sub: s.inline.includes('sub'),
  };
  const readOnly = Boolean(activeDoc()?.readOnly);
  for (const button of bar.querySelectorAll('[data-md-tag]')) {
    const active = Boolean(on[button.dataset.mdTag]);
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
    button.disabled = readOnly;
  }
}

async function showWysiwyg(doc, force = false) {
  await wysiwyg.show(doc, editor.text(doc), { force });
  updateTagBar();
}

function scheduleWysiwyg(doc) {
  clearTimeout(wysiwygTimer);
  wysiwygTimer = setTimeout(() => { if (doc === activeDoc() && modeFor(doc) === 'wysiwyg') showWysiwyg(doc); }, 200);
}

/** The Markdown of an edit in the WYSIWYG view into the source (one small change, so undo stays useful). */
function applyWysiwyg(markdown) {
  const doc = activeDoc();
  if (!doc || doc.kind !== 'markdown' || editor.doc !== doc) return;
  const before = editor.text(doc);
  // The front matter is not on the page: it stays as it is above the page's Markdown.
  const front = frontMatterRange(before);
  if (front && !frontMatterRange(markdown)) markdown = before.slice(0, front.end) + (/^\r?\n/.test(before.slice(front.end)) ? before.slice(front.end).match(/^\r?\n/)[0] : '') + markdown;
  // A page produces Markdown in its own style: the first edit tidies the whole source once.
  const change = minimalChange(before, markdown);
  if (!change) return;
  applyingWysiwyg = true;
  try { editor.view.dispatch({ changes: change, userEvent: 'input.wysiwyg' }); } finally { applyingWysiwyg = false; }
}

// ───────────────────────── CSV grid

let applyingGrid = false;

/** A change made in the grid into the CSV text (one small change, so undo stays useful). */
function applyGrid(text) {
  const doc = activeDoc();
  if (!doc || editor.doc !== doc || doc.readOnly) return;
  const change = minimalChange(editor.text(doc), text);
  if (!change) return;
  applyingGrid = true;
  try { editor.view.dispatch({ changes: change, userEvent: 'input.grid' }); } finally { applyingGrid = false; }
}

/** Grid and text view of the active CSV document. */
function toggleGridView() {
  const doc = activeDoc();
  if (!isTableDoc(doc)) return;
  doc.textView = !doc.textView;
  notify('info', t(doc.textView ? 'notice.view.text' : 'notice.view.grid'));
  renderAll();
  if (doc.textView) requestAnimationFrame(() => editor.view.requestMeasure());
  requestAnimationFrame(() => focusDocument());
}

// ───────────────────────── clipboard

async function readClipboard() {
  try { return desktop ? await (await import('@tauri-apps/api/core')).invoke('clipboard_read', { short: Boolean(onText() && activeDoc().path && ['markdown', 'html'].includes(activeDoc().kind)) }) : await native.clipboardRead(); } catch { return ''; }
}

async function copyText(text, html) {
  if (desktop && !html) return (await import('@tauri-apps/api/core')).invoke('clipboard_write', { text });
  return native.clipboardWrite(text, html);
}

async function clipboardCommand(kind) {
  if (inGrid()) { sheet.command(kind); return; }
  if (isHex()) { const bytes = await hexEditor.selectedBytes(); if (bytes) { await copyText(toHex(bytes)); notify('success', t('notice.copied')); } return; }
  if (isLarge()) {
    if (kind === 'paste') { const clip = await readClipboard(); if (clip) largeEditor.insert(clip); return; }
    const text = largeEditor.selectedText();
    if (!text) return;
    await copyText(text);
    if (kind === 'cut') largeEditor.deleteSelection(); else largeEditor.focus();
    return;
  }
  if (inWysiwyg()) { wysiwyg.frameDoc()?.execCommand(kind); return; }
  const { from, to, text } = editor.selection();
  if (kind === 'paste') {
    const clip = await readClipboard();
    if (clip) editor.insert(clip);
    return;
  }
  if (from === to) return;
  await copyText(text);
  if (kind === 'cut') editor.transform(() => '', { select: false });
  else editor.focus();
}

// ───────────────────────── preview

let previewTimer = 0;
function schedulePreview(delay) {
  const doc = activeDoc();
  if (!doc || state.showStart || !isTextKind(doc.kind) || !KINDS[doc.kind].preview) return;
  const mode = modeFor(doc);
  if (mode !== 'split' && mode !== 'preview') return;
  clearTimeout(previewTimer);
  const size = doc.state.doc.length;
  const wait = delay ?? (doc.kind === 'html' ? 450 : size > 200000 ? 500 : 120);
  previewTimer = setTimeout(() => updatePreview(doc), wait);
}

async function updatePreview(doc) {
  if (doc !== activeDoc() || state.showStart) return;
  const fresh = preview.docId !== doc.id;
  await preview.show(doc, editor.text(doc));
  const note = root.querySelector('#preview-pane .pane-note');
  if (note) note.textContent = doc.kind === 'html' ? (state.settings.previewScripts ? t('preview.scriptsOn') : t('preview.scriptsOff')) : t(`previewStyle.${state.settings.previewStyle}`);
  if (fresh) {
    if (doc.kind === 'markdown' && state.settings.syncScroll) syncFromEditor(true);
    else preview.setScrollRatio(doc.previewRatio ?? 0);
  }
  markPreviewLine();
}

function markPreviewLine() {
  const doc = activeDoc();
  if (doc?.kind === 'markdown' && preview?.mode === 'markdown') preview.markLine(editor.cursorInfo().line);
}

// Scroll sync: each side follows the other; a scroll caused by the other side is not echoed back.
let syncSource = null;
let syncRelease = 0;
function lockSync(source) { syncSource = source; clearTimeout(syncRelease); syncRelease = setTimeout(() => { syncSource = null; }, 120); }

function syncFromEditor(force = false) {
  const doc = activeDoc();
  if (!doc || !isTextKind(doc.kind) || modeFor(doc) !== 'split' || (!state.settings.syncScroll && !force) || syncSource === 'preview') return;
  lockSync('editor');
  if (doc.kind === 'markdown') {
    const { line, fraction } = editor.topLine();
    if (!preview.scrollToLine(line + fraction)) preview.setScrollRatio(editor.scrollRatio());
  } else preview.setScrollRatio(editor.scrollRatio());
}

function syncFromPreview() {
  const doc = activeDoc();
  if (!doc || modeFor(doc) !== 'split' || !state.settings.syncScroll || syncSource === 'editor') return;
  lockSync('preview');
  const line = doc.kind === 'markdown' ? preview.topLine() : null;
  if (line !== null) editor.scrollToLine(Math.floor(line), line - Math.floor(line)); else editor.setScrollRatio(preview.scrollRatio());
}

async function followLink(href) {
  if (/^(https?:|mailto:)/i.test(href)) return native.openExternal(href).catch(showError);
  const doc = activeDoc();
  if (!doc?.path || doc.web || !desktop) return notify('info', t('notice.linkWeb'));
  const [rel] = href.split('#');
  const target = joinPath(dirName(doc.path), decodeURIComponent(rel));
  const [exists] = await native.pathsExist([target]);
  if (!exists) return notify('error', t('notice.linkMissing', { name: rel }));
  return openFile({ path: target });
}

// ───────────────────────── export & print

function exportedHtml(doc) {
  const text = editor.text(doc);
  if (doc.kind === 'html') return text;
  return standaloneHtml(text, { title: titleOf('markdown', text, doc.name.replace(/\.[^.]+$/, '')), style: state.settings.previewStyle, lang: lang() });
}

async function exportHtml() {
  const doc = activeDoc();
  if (inWysiwyg()) wysiwyg.flush();
  const name = `${doc.name.replace(/\.[^.]+$/, '')}.html`;
  const path = await native.exportFile(fileLabels(), doc.path && !doc.web ? joinPath(dirName(doc.path), name) : name, 'html', exportedHtml(doc));
  if (path) notify('success', t('notice.exported', { name: baseName(path) }));
}

/** The file name next to the document with another extension (a plain name for new and browser documents). */
function exportName(doc, ext) {
  const name = `${doc.name.replace(/\.[^.]+$/, '')}.${ext}`;
  return doc.path && !doc.web ? joinPath(dirName(doc.path), name) : name;
}

/** Export menu (toolbar and File → Export): one document in the formats people pass around. */
const EXPORTS = ['exportHtml', 'exportMarkdown', 'exportPdf', 'exportDocx', 'exportText'];

/** Markdown: the Markdown text itself, HTML turned into Markdown, plain text as it is. */
async function exportMarkdown() {
  const doc = activeDoc();
  if (inWysiwyg()) wysiwyg.flush();
  const text = editor.text(doc);
  const markdown = doc.kind === 'html' ? htmlToMarkdown(DOMPurify.sanitize(new DOMParser().parseFromString(text, 'text/html').body.innerHTML)) : text;
  const path = await native.exportAs(exportName(doc, 'md'), t('filter.markdown'), ['md', 'markdown'], markdown, 'text/markdown;charset=utf-8');
  if (path) notify('success', t('notice.exported', { name: baseName(path) }));
}

/** Plain text: what the reader sees (no Markdown marks or tags). */
async function exportText() {
  const doc = activeDoc();
  if (inWysiwyg()) wysiwyg.flush();
  let text = editor.text(doc);
  if (doc.kind === 'markdown' || doc.kind === 'html') {
    const html = doc.kind === 'markdown' ? markdownToHtml(text, { lines: false }) : text;
    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:-99999px;top:0;width:800px;white-space:normal';
    holder.innerHTML = DOMPurify.sanitize(new DOMParser().parseFromString(html, 'text/html').body.innerHTML);
    document.body.appendChild(holder);
    text = holder.innerText.replace(/\n{3,}/g, '\n\n').trim() + '\n';
    holder.remove();
  }
  const path = await native.exportAs(exportName(doc, 'txt'), t('filter.text'), ['txt'], text, 'text/plain;charset=utf-8');
  if (path) notify('success', t('notice.exported', { name: baseName(path) }));
}

/** PDF: the pages as printed with the last print settings (paper, margins, scale). In the browser: the print dialog's "Save as PDF". */
async function exportPdfFile() {
  const doc = activeDoc();
  const page = await printablePage(doc);
  if (!desktop) { notify('info', t('export.pdfBrowser')); reportPrint(await openPrint({ html: page, title: doc.name, decor: decorFor(doc) }), doc.name); return; }
  const path = await native.chooseSaveAs(exportName(doc, 'pdf'), 'PDF', ['pdf']);
  if (!path) return;
  const result = await exportPdf({ html: page, title: doc.name, path, decor: decorFor(doc) });
  if (typeof result === 'string' && result.startsWith('pdf:')) notify('success', t('notice.exported', { name: baseName(path) }));
  else reportPrint(result, doc.name);
}

/** DOCX: headings, lists, tables, code, links and pictures with standard named styles (domain/docx.js). */
async function exportDocx() {
  const doc = activeDoc();
  if (inWysiwyg()) wysiwyg.flush();
  const decor = decorFor(doc);
  const page = decor && (decor.cover || decor.toc || decor.figures) ? composeHtml(await printablePage(doc), { ...decor, tocNumbers: false }) : await printablePage(doc);
  const bytes = await htmlToDocx(page, { title: doc.name.replace(/\.[^.]+$/, ''), lang: lang(), loadImage: browserImageLoader });
  const path = await native.exportAs(exportName(doc, 'docx'), t('export.docx'), ['docx'], bytes, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  if (path) notify('success', t('notice.exported', { name: baseName(path) }));
}

async function copyHtml() {
  const doc = activeDoc();
  const html = await native.withPictures(DOMPurify.sanitize(markdownToHtml(editor.text(doc), { lines: false })));
  await copyText(html, html);
  notify('success', t('notice.htmlCopied'));
}

/**
 * The print window (ui/printwindow.js): page setup and a preview, then the system's print dialog.
 * Markdown and HTML print as in the preview, text in a fixed-width font, a picture on its own.
 * Pictures next to the document get addresses the print window can load.
 */
async function printDocument() {
  const doc = activeDoc();
  reportPrint(await openPrint({ html: await printablePage(doc), title: doc.name, decor: decorFor(doc) }), doc.name);
}

// ───────────────────────── document information (domain/docmeta.js) and the printed parts

/** The document's information: from its front matter / <meta> tags, or what the app keeps for its path. */
function metaOf(doc) {
  if (!doc || !isTextKind(doc.kind)) return normalizeMeta({});
  const place = metaPlace(doc.kind);
  const meta = place === 'store' ? (doc.path ? loadStoredMeta(store, doc.path) : normalizeMeta(doc.pendingMeta)) : readMeta(doc.kind, editor.text(doc));
  return meta;
}

/** The cover, contents, figures, header, footer and page numbers for printing `doc` (null for pictures). */
function decorFor(doc) {
  if (!doc || !isTextKind(doc.kind)) return null;
  const meta = metaOf(doc);
  const text = editor.text(doc);
  if (!meta.title) meta.title = titleOf(doc.kind, text, doc.name.replace(/\.[^.]+$/, ''));
  for (const [f, key] of [['author', 'metaAuthor'], ['department', 'metaDepartment'], ['organization', 'metaOrganization'], ['version', 'metaVersion']]) if (!meta[f] && state.settings[key]) meta[f] = state.settings[key];
  const d = decorFromSettings(state.settings, meta, { lang: lang(), file: doc.name });
  d.labels = {
    toc: t('print.tocTitle'), figures: t('print.figuresTitle'), figure: t('print.figureWord'),
    empty: t('print.noHeadings'), emptyFigures: t('print.noFigures'),
    fields: Object.fromEntries(META_FIELDS.map((f) => [f, t(`meta.${f}`)])),
  };
  return d;
}

/** The whole text of a document replaced in one small change (undo keeps working), open in the editor or not. */
function replaceDocText(doc, text) {
  const before = editor.text(doc);
  const change = minimalChange(before, text);
  if (!change) return false;
  if (editor.doc === doc && editor.view) editor.view.dispatch({ changes: change, userEvent: 'input.meta' });
  else if (doc.state) doc.state = doc.state.update({ changes: change }).state;
  else return false;
  refreshTabState(doc);
  return true;
}

/** File › Document info…: every field in one form; Markdown / HTML get it written into the text, other formats keep it in the app. */
async function editDocumentInfo() {
  const doc = activeDoc();
  if (!doc || !isTextKind(doc.kind) || doc.readOnly) return;
  if (doc === activeDoc() && inWysiwyg()) wysiwyg.flush();
  const place = metaPlace(doc.kind);
  const current = metaOf(doc);
  const fresh = !hasMeta(current);
  const base = fresh ? metaForSave({}, state.settings, { create: true, title: titleOf(doc.kind, editor.text(doc), doc.name.replace(/\.[^.]+$/, '')) }) : current;
  const icons = { title: 'heading', subtitle: 'textTool', author: 'user', department: 'department', organization: 'home', version: 'tag', date: 'calendar', modified: 'clock', docNumber: 'listOrdered', status: 'flag', keywords: 'tag', description: 'notes' };
  const values = await formDialog({
    title: t('action.docInfo').replace(/…$/, ''), icon: 'docInfo', width: 560,
    fields: META_FIELDS.map((f) => ({ id: f, label: t(`meta.${f}`), icon: icons[f], value: base[f] ?? '', type: (f === 'date' || f === 'modified') && /^(\d{4}-\d{2}-\d{2})?$/.test(base[f] ?? '') ? 'date' : 'text', placeholder: f === 'status' ? t('meta.statusHint') : '' })),
    note: t(`meta.dialogNote.${place}`) + (place === 'store' && !doc.path ? ` ${t('meta.dialogNote.unsaved')}` : ''),
  });
  if (!values) return;
  const meta = normalizeMeta(values);
  if (place === 'store') {
    if (doc.path) storeMeta(store, doc.path, meta); else doc.pendingMeta = meta;
  } else {
    replaceDocText(doc, writeMeta(doc.kind, editor.text(doc), meta));
  }
  notify('success', t('notice.metaSaved'));
  renderAll();
}

/** Saving: new Markdown / HTML documents get their information, documents that have it today's modified date. */
function updateMetaOnSave(doc) {
  if (!state.settings.metaOnSave || !isTextKind(doc.kind) || doc.readOnly) return;
  const place = metaPlace(doc.kind);
  const text = editor.text(doc);
  const title = titleOf(doc.kind, text, doc.name.replace(/\.[^.]+$/, ''));
  if (place === 'store') {
    const meta = metaForSave(metaOf(doc), state.settings, { create: false, title });
    if (meta) doc.pendingMeta = meta;
    return;
  }
  // Only new documents get it created; a file that never had any stays as it was.
  const create = !doc.path && !doc.web && !doc.handle;
  const meta = metaForSave(readMeta(doc.kind, text), state.settings, { create, title });
  if (meta) replaceDocText(doc, writeMeta(doc.kind, text, meta));
}

/** The document as a page of its own (print, PDF and Word): pictures next to the document get loadable addresses. */
async function printablePage(doc) {
  let page;
  if (doc.kind === 'image') page = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(doc.name)}</title><style>body{margin:0;display:grid;place-items:center}img{max-width:100%;max-height:100vh}</style></head><body><img src="${escapeHtml(doc.url)}"></body></html>`;
  else {
    if (inWysiwyg()) wysiwyg.flush();
    const text = editor.text(doc);
    page = doc.kind === 'markdown' ? exportedHtml(doc) : doc.kind === 'html' ? DOMPurify.sanitize(text, { WHOLE_DOCUMENT: true, ADD_TAGS: ['style', 'link'] }) : textPage(text, { title: doc.name, lang: lang(), font: state.settings.editorFont });
  }
  if (doc.path && !doc.web && isTextKind(doc.kind)) {
    const parsed = new DOMParser().parseFromString(page, 'text/html');
    await preview.fixUrls(parsed, doc);
    page = `<!doctype html>\n${parsed.documentElement.outerHTML}`;
  }
  return page;
}

/** What the print window answered: printed, a PDF written, or an error. */
function reportPrint(result, name) {
  if (result === 'printed') log('info', t('print.sent', { name }));
  else if (typeof result === 'string' && result.startsWith('pdf:')) notify('success', t('print.savedPdf', { name: baseName(result.slice(4)) }));
  else if (typeof result === 'string' && result.startsWith('error:')) notify('error', t('print.error', { message: result.slice(6) }));
}

// ───────────────────────── text editor tools (split view, compare, style marks, column editor,
// bookmarked lines, monitoring, saved macros, Run, user languages, plugins, replace in files)

const splitHost = Object.assign(document.createElement('div'), { id: 'split-pane', hidden: true });

/** View › Split editor: the other view on (the active document) or off. */
async function toggleSplit(on = !split?.open) {
  const pane = root.querySelector('#editor-pane');
  if (!on) {
    split.close();
    splitHost.hidden = true;
    pane?.classList.remove('split-on');
    renderToolbarState();
    focusDocument();
    return;
  }
  const doc = onText() ? activeDoc() : state.docs.find((d) => isTextKind(d.kind) && d.state);
  if (!doc) return;
  if (inWysiwyg()) wysiwyg.flush();
  splitHost.hidden = false;
  pane?.classList.add('split-on');
  await split.show(doc);
  renderToolbarState();
}

/** Search › Mark with style n: every occurrence of the selection (or the word at the cursor). */
function markStyle(n) {
  leaveWysiwyg();
  const count = markWithStyle(editor.view, n);
  if (count) notify('info', t('marks.marked', { n: count, style: n })); else notify('info', t('marks.nothing'));
  editor.focus();
}

// Column editor: the same text or a number sequence down a column.
let columnLast = { mode: 'number', text: '', start: 1, step: 1, repeat: 1, base: '10', pad: 'none' };
async function columnEditorDialog() {
  leaveWysiwyg();
  const values = await formDialog({
    title: t('column.title'), icon: 'columnEditor', width: 480, ok: t('column.apply'), note: t('column.note'),
    fields: [
      { id: 'mode', type: 'select', label: t('column.mode'), icon: 'columnEditor', value: columnLast.mode, options: [['text', t('column.text')], ['number', t('column.number')]] },
      { id: 'text', label: t('column.insertText'), icon: 'textTool', value: columnLast.text, placeholder: t('column.textHint') },
      { id: 'start', type: 'number', label: t('column.start'), icon: 'listOrdered', value: columnLast.start },
      { id: 'step', type: 'number', label: t('column.step'), icon: 'plus', value: columnLast.step },
      { id: 'repeat', type: 'number', label: t('column.repeat'), icon: 'macroRepeat', value: columnLast.repeat, min: 1 },
      { id: 'base', type: 'select', label: t('column.base'), icon: 'hexFile', value: columnLast.base, options: [['10', t('column.dec')], ['16', t('column.hex')], ['8', t('column.oct')], ['2', t('column.bin')]] },
      { id: 'pad', type: 'select', label: t('column.pad'), icon: 'whitespace', value: columnLast.pad, options: [['none', t('column.padNone')], ['zeros', t('column.padZeros')], ['spaces', t('column.padSpaces')]] },
    ],
  });
  if (!values) return;
  columnLast = values;
  applyColumn({ ...values, base: Number(values.base) });
}

/** The column editor's values at the cursor's column: on each selected line, or from the cursor's line to the end. */
function applyColumn(options) {
  const view = editor.view;
  const st = view.state;
  const tab = st.tabSize;
  let targets;
  if (st.selection.ranges.length > 1) targets = st.selection.ranges.map((r) => ({ from: r.from, to: r.to, pad: 0 }));
  else {
    const r = st.selection.main;
    const first = st.doc.lineAt(r.from);
    const last = r.from === r.to ? st.doc.lines : st.doc.lineAt(r.to).number;
    const column = visualColumn(first.text, r.from - first.from, tab);
    targets = [];
    for (let n = first.number; n <= last; n += 1) {
      const line = st.doc.line(n);
      const { offset, pad } = offsetAtColumn(line.text, column, tab);
      targets.push({ from: line.from + offset, to: line.from + offset, pad });
    }
  }
  const values = columnValues(targets.length, options);
  view.dispatch({ changes: targets.map((tg, i) => ({ from: tg.from, to: tg.to, insert: ' '.repeat(tg.pad) + values[i] })), userEvent: 'input', scrollIntoView: true });
  notify('info', t('column.done', { n: targets.length }));
  editor.focus();
}

/** Search › Bookmarks: cut, copy, paste over, delete the bookmarked lines; delete the others; invert. */
async function bookmarkedLines(kind) {
  leaveWysiwyg();
  const view = editor.view;
  const st = view.state;
  const marked = bookmarkLines(st);
  const all = Array.from({ length: st.doc.lines }, (_, i) => i + 1);
  if (kind === 'invert') { setBookmarkLines(view, all.filter((n) => !marked.includes(n))); afterBookmarks(); return; }
  if (!marked.length) { notify('info', t('bookmarks.none')); return; }
  const lineText = (n) => st.doc.line(n).text;
  if (kind === 'copy' || kind === 'cut') {
    await copyText(marked.map(lineText).join(activeDoc().eol === 'crlf' ? '\r\n' : '\n'));
    notify('success', t('bookmarks.copied', { n: marked.length }));
    if (kind === 'copy') return;
  }
  if (kind === 'paste') {
    const clip = (await readClipboard().catch(() => '')) ?? '';
    view.dispatch({ changes: marked.map((n) => ({ from: st.doc.line(n).from, to: st.doc.line(n).to, insert: clip.replace(/\r?\n$/, '') })), userEvent: 'input.paste' });
    afterBookmarks();
    return;
  }
  // Delete runs of whole lines (with their line breaks).
  const remove = kind === 'deleteOthers' ? all.filter((n) => !marked.includes(n)) : marked;
  if (!remove.length) return;
  const changes = [];
  for (let i = 0; i < remove.length;) {
    let j = i;
    while (j + 1 < remove.length && remove[j + 1] === remove[j] + 1) j += 1;
    const a = remove[i];
    const b = remove[j];
    if (b < st.doc.lines) changes.push({ from: st.doc.line(a).from, to: st.doc.line(b + 1).from });
    else if (a > 1) changes.push({ from: st.doc.line(a - 1).to, to: st.doc.line(b).to });
    else changes.push({ from: 0, to: st.doc.length });
    i = j + 1;
  }
  view.dispatch({ changes, userEvent: 'delete' });
  notify('info', t('bookmarks.deleted', { n: remove.length }));
  afterBookmarks();
}

// Tools › Compare: two open documents, or the document with its saved version, side by side in a tab.
async function compareDialog() {
  const docs = state.docs.filter((d) => isTextKind(d.kind) && d.state);
  if (docs.length < 2) { notify('info', t('compare.needTwo')); return; }
  const active = onText() ? activeDoc() : docs[0];
  const other = docs.find((d) => d !== active);
  const values = await formDialog({
    title: t('compare.title'), icon: 'compare', width: 520, ok: t('compare.run'),
    fields: [
      { id: 'left', type: 'select', label: t('compare.left'), icon: 'file', value: active.id, options: docs.map((d) => [d.id, d.name]) },
      { id: 'right', type: 'select', label: t('compare.right'), icon: 'file', value: other.id, options: docs.map((d) => [d.id, d.name]) },
      { id: 'ignoreCase', type: 'checkbox', label: t('compare.ignoreCase'), icon: 'caseUpper', value: false },
      { id: 'ignoreSpace', type: 'checkbox', label: t('compare.ignoreSpace'), icon: 'whitespace', value: false },
    ],
  });
  if (!values) return;
  const left = docs.find((d) => String(d.id) === String(values.left));
  const right = docs.find((d) => String(d.id) === String(values.right));
  if (!left || !right || left === right) { notify('info', t('compare.pickTwo')); return; }
  openCompare({ left: { id: left.id, name: left.name }, right: { id: right.id, name: right.name }, ignoreCase: values.ignoreCase, ignoreSpace: values.ignoreSpace });
}

function compareWithSaved() {
  const doc = activeDoc();
  openCompare({ left: { name: `${doc.name} (${t('compare.savedVersion')})`, text: doc.savedDoc?.toString() ?? '' }, right: { id: doc.id, name: doc.name }, ignoreCase: false, ignoreSpace: false });
}

function openCompare(spec) {
  const doc = makeDoc({ name: `${spec.left.name} ↔ ${spec.right.name}`, kind: 'compare' });
  doc.compare = spec;
  state.docs.push(doc);
  activate(doc);
  return doc;
}

function compareHooks(doc) {
  return {
    // Desktop: the line diff in Rust (linear memory); the web build diffs in the page.
    lineDiff: desktop ? (left, right, options) => native.lineDiff(left, right, options) : null,
    textOf: (side) => {
      const spec = doc.compare[side];
      const source = spec.id !== undefined ? state.docs.find((d) => d.id === spec.id) : null;
      return source?.state ? editor.text(source) : (spec.text ?? '');
    },
    open: (side, line) => {
      const spec = doc.compare[side];
      const source = spec.id !== undefined ? state.docs.find((d) => d.id === spec.id) : null;
      if (!source) return;
      activate(source);
      requestAnimationFrame(() => editor.goToLine(line));
    },
  };
}

// View › Monitor (tail -f): the file is read again every second, the view stays at its end, editing is off.
function toggleMonitor() {
  const doc = activeDoc();
  if (state.monitor.has(doc.id)) stopMonitor(doc); else startMonitor(doc);
}

function startMonitor(doc) {
  doc.monitorReadOnly = doc.readOnly;
  doc.readOnly = true;
  editor.setReadOnly(doc);
  let busy = false;
  const tick = async () => {
    if (busy) return;
    if (!state.docs.includes(doc)) { stopMonitor(doc); return; }
    busy = true;
    try {
      const stat = await native.fileStat(doc.path).catch(() => null);
      if (!stat || (stat.mtime === doc.mtime && stat.size === doc.monitorSize)) return;
      const data = await native.readFile({ path: doc.path });
      const text = decodeText(data.text).text;
      const old = editor.text(doc);
      // Usually lines were added at the end: only those go in.
      const changes = text.startsWith(old) ? { from: old.length, insert: text.slice(old.length) } : { from: 0, to: old.length, insert: text };
      if (editor.doc === doc) editor.view.dispatch({ changes, selection: { anchor: text.length }, scrollIntoView: true });
      else doc.state = doc.state.update({ changes }).state;
      split?.receive(doc, changes);
      doc.savedDoc = doc.state.doc;
      doc.mtime = data.mtime;
      doc.monitorSize = stat.size;
      refreshTabState(doc);
      if (doc === activeDoc()) { renderStatus(); scheduleInfo(); }
    } finally { busy = false; }
  };
  doc.monitorSize = -1;
  state.monitor.set(doc.id, setInterval(tick, 1000));
  tick();
  notify('info', t('monitor.on', { name: doc.name }));
  renderAll();
}

function stopMonitor(doc) {
  clearInterval(state.monitor.get(doc.id));
  state.monitor.delete(doc.id);
  if (!state.docs.includes(doc)) return;
  doc.readOnly = Boolean(doc.monitorReadOnly);
  editor.setReadOnly(doc);
  notify('info', t('monitor.off', { name: doc.name }));
  renderAll();
}

// Macro › Save: named macros kept for later sessions.
const MACRO_STORE = 'mytextmaster.macros';
function savedMacros() {
  try { const list = JSON.parse(store.getItem(MACRO_STORE) ?? '[]'); return Array.isArray(list) ? list.filter((m) => m?.name && Array.isArray(m.steps)) : []; } catch { return []; }
}
const storeMacros = (list) => { try { store.setItem(MACRO_STORE, JSON.stringify(list)); } catch { /* full */ } };

async function saveMacroDialog() {
  const values = await formDialog({ title: t('action.macroSave'), icon: 'macroSave', ok: t('action.save'), fields: [{ id: 'name', label: t('macro.name'), icon: 'macroSaved', value: '', autofocus: true, placeholder: t('macro.namePlaceholder') }] });
  const name = values?.name?.trim();
  if (!name) return;
  storeMacros([...savedMacros().filter((m) => m.name !== name), { name, steps: editor.lastMacro }]);
  notify('success', t('macro.savedAs', { name }));
}

function runSavedMacro(macro) {
  leaveWysiwyg();
  editor.lastMacro = macro.steps;
  editor.playMacro(1);
}

function deleteMacro(name) {
  storeMacros(savedMacros().filter((m) => m.name !== name));
  notify('info', t('macro.deleted', { name }));
}

// Tools › Run: a command line with the document's variables, its output in the log.
const RUN_STORE = 'mytextmaster.run';
function runHistory() {
  try { const list = JSON.parse(store.getItem(RUN_STORE) ?? '[]'); return Array.isArray(list) ? list.filter((c) => typeof c === 'string').slice(0, 12) : []; } catch { return []; }
}

/** $(FULL_CURRENT_PATH) and the other variables of the Run command. */
function runVariables() {
  const doc = activeDoc();
  const path = doc?.path && !doc.web ? doc.path : '';
  const name = path ? baseName(path) : doc?.name ?? '';
  const dot = name.lastIndexOf('.');
  let word = '';
  if (onText() && editor.doc === doc) {
    const sel = editor.selection();
    if (sel.text) word = sel.text;
    else { const at = editor.view.state.wordAt(sel.from); word = at ? editor.view.state.sliceDoc(at.from, at.to) : ''; }
  }
  const cursor = onText() ? editor.cursorInfo() : null;
  return {
    FULL_CURRENT_PATH: path, CURRENT_DIRECTORY: path ? dirName(path) : '', FILE_NAME: name, NAME_PART: dot > 0 ? name.slice(0, dot) : name,
    EXT_PART: dot > 0 ? name.slice(dot) : '', CURRENT_WORD: word, CURRENT_LINE: cursor ? String(cursor.line) : '', CURRENT_COLUMN: cursor ? String(cursor.col) : '',
  };
}

const expandRunVariables = (command, vars) => command.replace(/\$\(([A-Z_]+)\)/g, (match, key) => (key in vars ? vars[key] : match));

async function runDialog() {
  const history = runHistory();
  const values = await formDialog({
    title: t('run.title'), icon: 'runCommand', width: 600, ok: t('run.run'), note: t('run.note'),
    fields: [
      { id: 'command', label: t('run.command'), icon: 'terminal', value: history[0] ?? '', autofocus: true, placeholder: 'notepad "$(FULL_CURRENT_PATH)"' },
      { id: 'capture', type: 'checkbox', label: t('run.capture'), icon: 'logList', value: state.runCapture ?? true },
    ],
  });
  if (!values?.command?.trim()) return;
  state.runCapture = values.capture;
  await runCommandLine(values.command.trim(), values.capture);
}

async function runCommandLine(command, capture = true) {
  try { store.setItem(RUN_STORE, JSON.stringify([command, ...runHistory().filter((c) => c !== command)].slice(0, 12))); } catch { /* full */ }
  const line = expandRunVariables(command, runVariables());
  const doc = activeDoc();
  const cwd = doc?.path && !doc.web ? dirName(doc.path) : state.explorer.root || '';
  log('info', t('run.started', { command: line }));
  try {
    const result = await native.runCommand(line, cwd, capture);
    if (!capture) return;
    const lines = (text) => text.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim()).slice(0, 500);
    for (const out of lines(result.stdout)) log('info', out);
    for (const err of lines(result.stderr)) log('warning', err);
    log(result.code === 0 ? 'success' : 'error', t('run.finished', { code: result.code ?? '—' }));
    openPanelTab('bottom', 'log');
  } catch (error) {
    log('error', String(error?.message ?? error));
    showError(error);
  }
}

// Tools › Language › Define your language…
async function openLanguageEditor() {
  const result = useWindows() ? await runInWindow('udl', {}, { title: t('udl.title'), width: 900, height: 640, resizable: true, fixed: true }) : await renderLanguageEditor();
  if (result !== 'changed') return;
  for (const doc of state.docs) if (isTextKind(doc.kind) && doc.state) await editor.setLanguage(doc);
  if (split?.open) split.reconfigure();
  renderAll();
}

// Tools › Plugins.
let plugins = loadPlugins();
async function openPluginManager() {
  if (useWindows()) await runInWindow('plugins', {}, { title: t('plugins.title'), width: 620, height: 420 });
  else await renderPluginManager({ chooseFile: () => native.chooseScriptText() });
  plugins = loadPlugins();
  renderAll();
}

function pluginMenuItems() {
  const enabled = plugins.filter((p) => p.enabled);
  if (!enabled.length) return [];
  return ['sep', ...enabled.map((p) => ({ label: p.name, icon: 'plugin', items: p.commands.map((c) => ({ label: c.label, icon: 'runCommand', key: c.key, disabled: !canEdit(), run: () => runPlugin(p, c) })) }))];
}

/** What a plugin is given (doc/PluginGuide*.md, ui/plugins.js PLUGIN_CONTEXT). */
function pluginContext(plugin, doc, event) {
  const st = doc === editor.doc ? editor.view.state : doc.state;
  const main = st.selection.main;
  const line = st.doc.lineAt(main.head);
  return {
    apiVersion: PLUGIN_API_VERSION, event,
    text: st.doc.toString(),
    selection: { from: main.from, to: main.to, text: st.sliceDoc(main.from, main.to) },
    selections: st.selection.ranges.map((r) => ({ from: r.from, to: r.to })),
    cursor: { offset: main.head, line: line.number, col: main.head - line.from + 1 },
    fileName: doc.name, filePath: doc.path && !doc.web ? doc.path : null, kind: doc.kind,
    language: languageName(doc.kind, doc.name, doc.syntax) ?? 'text', encoding: doc.encoding ?? 'utf-8', eol: '\n',
    uiLanguage: lang(),
    documents: state.docs.map((d) => ({ name: d.name, path: d.path && !d.web ? d.path : null, kind: d.kind, active: d.id === state.activeId, modified: isDirty(d) })),
    storage: pluginStorage(plugin.id),
  };
}

/** Applies what a plugin answered to a document (ui/plugins.js PLUGIN_RESULTS). */
async function applyPluginResult(plugin, doc, result) {
  if (!result || typeof result !== 'object') return;
  const shown = editor.doc === doc;
  const dispatch = (spec) => {
    if (shown) editor.view.dispatch(spec);
    else if (doc.state) { doc.state = doc.state.update(spec).state; refreshTabState(doc); }
  };
  const st = () => (shown ? editor.view.state : doc.state);
  const clamp = (n) => Math.max(0, Math.min(st().doc.length, Math.round(Number(n) || 0)));
  if (typeof result.text === 'string') {
    const change = minimalChange(st().doc.toString(), result.text);
    if (change) dispatch({ changes: change, userEvent: 'input' });
  } else if (typeof result.replaceSelection === 'string' && shown) editor.view.dispatch(editor.view.state.replaceSelection(result.replaceSelection));
  else if (typeof result.insert === 'string' && shown) editor.insert(result.insert);
  else if (Array.isArray(result.replacements)) {
    const changes = result.replacements.filter((r) => r && typeof r.insert === 'string').map((r) => ({ from: clamp(r.from), to: clamp(r.to ?? r.from), insert: r.insert })).sort((x, y) => x.from - y.from);
    try { dispatch({ changes, userEvent: 'input' }); } catch (error) { log('error', `${plugin.name}: ${error.message}`); }
  }
  if (result.select && shown) {
    const list = (Array.isArray(result.select) ? result.select : [result.select]).filter(Boolean);
    if (list.length) editor.view.dispatch({ selection: EditorSelection.create(list.map((r) => EditorSelection.range(clamp(r.from), clamp(r.to ?? r.from)))), scrollIntoView: true });
  }
  if (result.goto && shown) editor.goToLine(Number(result.goto.line ?? result.goto) || 1, Number(result.goto.col) || 1);
  if (result.storage && typeof result.storage === 'object') setPluginStorage(plugin.id, result.storage);
  if (typeof result.copy === 'string') await copyText(result.copy);
  if (Array.isArray(result.results)) {
    const st0 = st();
    const hits = result.results.slice(0, FIND_LIMIT).map((r) => {
      const ln = st0.doc.line(Math.max(1, Math.min(st0.doc.lines, Number(r.line) || 1)));
      const start = Math.max(0, Math.min(ln.length, (Number(r.col) || 1) - 1));
      const end = Math.min(ln.length, start + Math.max(0, Number(r.length) || 0));
      return { from: ln.from + start, to: ln.from + end, line: ln.number, col: start + 1, text: typeof r.text === 'string' ? r.text : ln.text, start: typeof r.text === 'string' ? 0 : start, end: typeof r.text === 'string' ? 0 : end };
    });
    state.findResults = { query: `${plugin.name}`, groups: hits.length ? [{ docId: doc.id, name: doc.name, path: doc.path, hits }] : [], total: hits.length, truncated: false };
    updateSettings({ bottomOpen: true, bottomTab: 'results' }, { quiet: true });
  }
  if (result.open && typeof result.open.text === 'string') await newDocument(['markdown', 'html', 'text'].includes(result.open.kind) ? result.open.kind : 'text', result.open.text, typeof result.open.name === 'string' ? result.open.name : null);
  if (result.error) notify('error', `${plugin.name}: ${String(result.error)}`);
  else if (result.message) notify('info', String(result.message));
  if (result.log) log('info', `${plugin.name}: ${String(result.log)}`);
}

function pluginFailed(plugin, error) {
  notify('error', t('plugins.failed', { name: plugin.name, message: error.message }));
  if (error.pluginStack) log('error', `${plugin.name}: ${error.pluginStack.split('\n').slice(0, 4).join(' ⏎ ')}`);
}

async function runPlugin(plugin, command) {
  leaveWysiwyg();
  const doc = activeDoc();
  if (!doc || !doc.state && editor.doc !== doc) return;
  try {
    const result = await runPluginCommand(plugin.source, command.id, pluginContext(plugin, doc, 'command'));
    if (!state.docs.includes(doc)) return;
    await applyPluginResult(plugin, doc, result);
  } catch (error) {
    pluginFailed(plugin, error);
  }
}

/** onOpen / onSave of every enabled plugin that has it, in order. */
async function runPluginHooks(hook, doc) {
  for (const plugin of plugins.filter((p) => p.enabled && p.hooks?.includes(hook))) {
    if (!doc.state && editor.doc !== doc) return;
    try {
      const result = await runPluginHook(plugin.source, hook, pluginContext(plugin, doc, hook));
      if (state.docs.includes(doc)) await applyPluginResult(plugin, doc, result);
    } catch (error) {
      pluginFailed(plugin, error);
    }
  }
}

/** A key pressed that a plugin command claimed (keys of the app's own commands come first). */
function pluginForKey(key) {
  for (const plugin of plugins) {
    if (!plugin.enabled) continue;
    const command = plugin.commands.find((c) => c.key && matches(c.key, key));
    if (command) return { plugin, command };
  }
  return null;
}

/** Tools › Plugins › New plugin: the template in a new document. */
async function newPluginDocument() {
  const doc = await newDocument('text', PLUGIN_TEMPLATE, 'my-plugin.js');
  doc.syntax = 'JavaScript';
  await editor.setLanguage(doc);
  renderAll();
}

/** Tools › Plugins › Install this document as a plugin (again: replaces the one with the same name). */
async function installCurrentAsPlugin() {
  leaveWysiwyg();
  const doc = activeDoc();
  try {
    const { record, replaced } = await installPlugin(editor.text(doc), { path: doc.path && !doc.web ? doc.path : null });
    plugins = loadPlugins();
    renderAll();
    notify('success', t(replaced ? 'plugins.reinstalled' : 'plugins.installed', { name: record.name, n: record.commands.length }));
  } catch (error) {
    pluginFailed({ name: doc.name }, error);
  }
}

/** Tools › Plugins › Reload plugins from their files (plugins installed from a file on disk). */
async function reloadPluginFiles() {
  let n = 0;
  for (const p of loadPlugins().filter((x) => x.path)) {
    const data = await native.readFile({ path: p.path }).catch(() => null);
    if (!data) { log('warning', t('plugins.fileGone', { name: p.name, path: p.path })); continue; }
    try { await installPlugin(data.text, { path: p.path }); n += 1; } catch (error) { pluginFailed(p, error); }
  }
  plugins = loadPlugins();
  renderAll();
  notify('info', t('plugins.reloaded', { n }));
}

/** Tools › Plugins › Plugin developer guide (read-only Markdown). */
async function openPluginGuide() {
  const name = lang() === 'ko' ? 'PluginGuide.md' : 'PluginGuide.en.md';
  const existing = state.docs.find((d) => d.pluginGuide);
  if (existing) { activate(existing); return; }
  const doc = makeDoc({ name, kind: 'markdown', text: lang() === 'ko' ? pluginGuideKo : pluginGuideEn });
  doc.readOnly = true;
  doc.pluginGuide = true;
  await addDocument(doc);
}

// Find in files › Replace all: open documents are changed in the editor (undo works, saving is up to you),
// the other files on disk (their encodings kept).
function replaceInDoc(doc, query, replacement, caseSensitive, wholeWord) {
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(wholeWord ? `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])` : escaped, `gu${caseSensitive ? '' : 'i'}`);
  const changes = [...editor.text(doc).matchAll(re)].map((m) => ({ from: m.index, to: m.index + m[0].length, insert: replacement }));
  if (!changes.length) return 0;
  if (editor.doc === doc) editor.view.dispatch({ changes, userEvent: 'input.replace' });
  else { doc.state = doc.state.update({ changes }).state; split?.receive(doc, changes); refreshTabState(doc); }
  return changes.length;
}

async function replaceInFiles() {
  const s = state.search;
  const form = root.querySelector('[data-search-form]');
  s.replacement = String(new FormData(form).get('replacement') ?? '');
  if (!s.hits?.length || !s.query) return;
  const paths = [...new Set(s.hits.map((h) => h.path))];
  const answer = await confirmDialog({ title: t('search.replaceTitle'), message: t('search.replaceConfirm', { query: s.query, replacement: s.replacement, files: paths.length }), detail: t('search.replaceDetail'), yes: t('search.replaceAll'), icon: 'replace', danger: true });
  if (answer !== 'yes') return;
  let files = 0;
  let count = 0;
  const onDisk = [];
  for (const path of paths) {
    const doc = state.docs.find((d) => d.path && !d.web && isTextKind(d.kind) && d.state && samePath(d.path, path));
    if (!doc) { onDisk.push(path); continue; }
    const n = replaceInDoc(doc, s.query, s.replacement, s.caseSensitive, s.wholeWord);
    if (n) { files += 1; count += n; }
  }
  if (onDisk.length) {
    try {
      const result = await native.replaceInFiles({ paths: onDisk, query: s.query, replacement: s.replacement, caseSensitive: s.caseSensitive, wholeWord: s.wholeWord });
      files += result.files;
      count += result.replacements;
      for (const error of result.errors) log('error', error);
    } catch (error) { showError(error); }
  }
  log('success', t('search.replaced', { n: count, files }));
  notify('success', t('search.replaced', { n: count, files }));
  s.hits = null;
  renderAll();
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
  const canvas = host.querySelector('.start-bg');
  startBackground?.destroy();
  startBackground = new AnimatedBackground(canvas, { colors: backgroundColors, speed: () => speedOf(state.settings.animationSpeed), kind: state.settings.animation, vivid: true });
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
  const current = activeDoc();
  if (current && editor.doc === current) { if (inWysiwyg()) wysiwyg.flush(); current.previewRatio = preview.scrollRatio(); }
  viewerHandle?.stop?.();
  state.showStart = show;
  if (!show) mountDocument(activeDoc());
  renderAll();
}

async function onStartAction(target) {
  const value = target.dataset.value;
  switch (target.dataset.start) {
    case 'open': return openWithDialog();
    case 'open-folder-explorer': return chooseExplorerRoot();
    case 'new-markdown': return newDocument('markdown');
    case 'new-html': return newFromTemplate('html');
    case 'new-text': return newDocument('text');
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

// ───────────────────────── exit

async function requestExit() {
  flushGrid();
  for (const doc of [...state.docs]) if (isDirty(doc) && !(await confirmClose(doc))) return false;
  saveSessionNow();
  await native.quitApp();
  return true;
}

// ───────────────────────── spelling (editor context menu, user dictionary)

function addToDictionary(words) {
  state.userWords = addWords(state.userWords, words);
  storeUserDictionary(store, state.userWords);
  setUserWords(state.userWords);
  notify('success', t('notice.dictionaryAdded', { word: words.join(', ') }));
  scheduleProblems(800);
}

function removeFromDictionary(word) {
  setUserDictionary(state.userWords.filter((w) => w !== word));
  notify('success', t('notice.dictionaryRemoved', { word }));
}

function setUserDictionary(words) {
  state.userWords = addWords([], words);
  storeUserDictionary(store, state.userWords);
  setUserWords(state.userWords);
  scheduleProblems(800);
}

const selectedText = () => (inWysiwyg() ? wysiwyg.selectedText() : onText() ? editor.selection().text : '');

/** The words of the selection that are not in the user's dictionary yet. */
const newWordsIn = (text) => wordsIn(text).filter((w) => !state.userWords.includes(w));

function addSelectionToDictionary() {
  const words = newWordsIn(selectedText());
  if (!words.length) { notify('info', t('notice.dictionaryNothing')); return; }
  addToDictionary(words);
}

/** Selects the next (previous) underlined word (F8 / Shift+F8). */
function goToMisspelling(backwards) {
  leaveWysiwyg();
  const view = editor.view;
  const found = nextMisspelling(view, view.state.selection.main.head, backwards);
  if (!found) { notify('info', t('spell.noneVisible')); return; }
  view.dispatch({ selection: { anchor: found.from, head: found.to }, scrollIntoView: true });
  editor.focus();
}

function ignoreAll(word) {
  ignoreWord(word);
  notify('info', t('notice.ignored', { word }));
  scheduleProblems(800);
}

/** Replaces every whole-word occurrence of a misspelled word in the document (one undo step). */
function replaceEverywhere(word, replacement) {
  const view = editor.view;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu');
  const changes = [...view.state.doc.toString().matchAll(pattern)].map((m) => ({ from: m.index, to: m.index + m[0].length, insert: replacement }));
  if (changes.length) view.dispatch({ changes });
  notify('success', t('notice.replacedAll', { word, replacement, n: changes.length }));
  editor.focus();
}

/** Spelling items for a misspelled word: suggestions, replace everywhere, add, ignore. */
async function spellingItems(wrong, replaceOne) {
  const suggestions = (await suggest(wrong.word).catch(() => [])).slice(0, 6);
  const items = [{ label: t('spell.word', { word: wrong.word }), icon: 'spellCheck', disabled: true }];
  for (const s of suggestions) items.push({ label: s, icon: 'check', run: () => replaceOne(s) });
  if (!suggestions.length) items.push({ label: t('spell.noSuggestions'), icon: 'info', disabled: true });
  if (suggestions.length) items.push({ label: t('spell.replaceAll'), icon: 'replaceAllWords', items: suggestions.map((s) => ({ label: s, icon: 'replaceAllWords', run: () => replaceEverywhere(wrong.word, s) })) });
  items.push({ label: t('spell.addToDictionary'), icon: 'dictionaryAdd', run: () => addToDictionary([wrong.word]) },
    { label: t('spell.ignoreAll'), icon: 'spellIgnore', run: () => ignoreAll(wrong.word) });
  return items;
}

const shortList = (words) => (words.length > 3 ? `${words.slice(0, 3).join(', ')} … (${words.length})` : words.join(', '));

async function editorContextMenu(event) {
  const view = editor.view;
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
  const wrong = pos !== null && state.settings.spellCheck ? misspelledAt(view, pos) : null;
  const items = [];
  if (wrong) {
    items.push(...await spellingItems(wrong, (s) => { view.dispatch({ changes: { from: wrong.from, to: wrong.to, insert: s } }); editor.focus(); }), 'sep');
  } else if (pos !== null) {
    // A word the user added earlier: it can be taken out of the dictionary again from here.
    const range = view.state.wordAt(pos);
    const word = range ? view.state.sliceDoc(range.from, range.to) : '';
    if (word && state.userWords.includes(word)) {
      items.push({ label: t('spell.inDictionary', { word }), icon: 'dictionary', disabled: true },
        { label: t('spell.removeFromDictionary'), icon: 'dictionaryRemove', run: () => removeFromDictionary(word) }, 'sep');
    }
  }
  // Selected words go into the user's dictionary in one step.
  const sel = view.state.selection.main;
  const words = sel.empty ? [] : newWordsIn(view.state.sliceDoc(sel.from, sel.to));
  // (Just the misspelled word selected: its own "Add to dictionary" above is enough.)
  if (words.length && !(words.length === 1 && words[0] === wrong?.word)) items.push({ label: t('spell.addSelection', { words: shortList(words) }), icon: 'dictionaryAdd', run: () => addToDictionary(words) }, 'sep');
  showMenu([...items, ...menuItems(['undo', 'redo', 'sep', 'cut', 'copy', 'paste', 'selectAll', 'sep', 'find', 'replace', 'bookmarkToggle', 'sep', 'bold', 'italic', 'link']),
    { label: t('submenu.case'), icon: 'caseUpper', items: menuItems(['upper', 'lower', 'titleCase']) },
    { label: t('submenu.encode'), icon: 'encodeTool', items: menuItems(['base64Encode', 'base64Decode', 'urlEncode', 'urlDecode', 'escapeHtml', 'unescapeHtml']) },
    { label: t('submenu.spelling'), icon: 'spellCheck', items: menuItems(['spellCheck', 'spellNext', 'spellPrev', 'sep', 'addSelectionToDictionary', 'userDictionary']) },
  ], { left: event.clientX, top: event.clientY });
}

// ───────────────────────── context menus of the panels (each panel has its own)

const copied = (text) => copyText(text).then(() => notify('success', t('notice.copied'))).catch(showError);
const problemText = (p) => (p.code === 'spelling' ? t('problem.spelling', { word: p.params.word }) : t(`problem.${p.code}`, p.params));
const problemLine = (p) => `${t('problem.at', { line: p.line, col: p.col })}  ${problemText(p)}`;
const logLine = (e) => `${new Date(e.at).toLocaleTimeString()}  ${e.text}`;
const goTo = (line, col = 1) => { leaveWysiwyg(); editor.goToLine(line, col); };

function explorerFolderMenu(path, point) {
  const open = state.explorer.expanded.has(path);
  showMenu([
    { label: t(open ? 'ctx.collapseFolder' : 'ctx.expandFolder'), icon: open ? 'caretDown' : 'caretRight', run: () => { if (open) state.explorer.expanded.delete(path); else state.explorer.expanded.add(path); renderLeftPanel(); } },
    { label: t('ctx.setRoot'), icon: 'folderUp', run: () => setExplorerRoot(path) },
    { label: t('ctx.openInSystem'), icon: 'folderOpen', run: () => native.openExternal(path).catch(showError) },
    'sep',
    { label: t('ctx.findHere'), icon: 'findInFiles', run: () => { state.search.dir = path; openFindInFiles(); } },
    { label: t('tabs.copyPath'), icon: 'copy', run: () => copied(path) },
    { label: t('ctx.copyName'), icon: 'copy', run: () => copied(baseName(path)) },
    'sep',
    { label: t('explorer.refresh'), icon: 'refresh', run: () => { state.explorer.cache.delete(path); renderLeftPanel(); } },
  ], point);
}

function explorerFileMenu(path, point) {
  showMenu([
    { label: t('action.open'), icon: 'folderOpen', run: () => openFile({ path }) },
    { label: t('action.openAsHex'), icon: 'openAsHex', run: () => openFile({ path }, { asHex: true }) },
    { label: t('action.openInBrowser'), icon: 'browser', run: () => native.openExternal(path).catch(showError) },
    { label: t('ctx.openInSystem'), icon: 'folder', run: () => native.openExternal(dirName(path)).catch(showError) },
    'sep',
    { label: t('tabs.copyPath'), icon: 'copy', run: () => copied(path) },
    { label: t('ctx.copyName'), icon: 'copy', run: () => copied(baseName(path)) },
    { label: t('action.findInFiles'), icon: 'findInFiles', run: () => { state.search.dir = dirName(path); openFindInFiles(); } },
  ], point);
}

function explorerAreaMenu(point) {
  const ex = state.explorer;
  showMenu([
    { label: t('explorer.up'), icon: 'folderUp', disabled: !(ex.root && dirName(ex.root)), run: () => explorerAction('up') },
    { label: t('explorer.choose'), icon: 'folderOpen', run: () => explorerAction('choose') },
    { label: t('explorer.docFolder'), icon: 'goTo', disabled: !(activeDoc()?.path && !activeDoc().web), run: () => explorerAction('docFolder') },
    'sep',
    { label: t('explorer.refresh'), icon: 'refresh', run: () => explorerAction('refresh') },
    { label: t('explorer.hidden'), icon: 'eye', checked: Boolean(state.settings.showHidden), run: () => explorerAction('hidden') },
    { label: t('explorer.collapseAll'), icon: 'foldAll', run: () => explorerAction('collapseAll') },
    ...(ex.root ? ['sep', { label: t('tabs.copyPath'), icon: 'copy', run: () => copied(ex.root) }] : []),
  ], point);
}

async function problemMenu(problem, point) {
  const items = [{ label: t('ctx.goTo'), icon: 'goTo', run: () => goTo(problem.line, problem.col) }];
  if (problem?.code === 'spelling' && editor.view) {
    // The same choices as on the underlined word, applied where the problem is.
    const view = editor.view;
    const line = view.state.doc.line(Math.min(problem.line, view.state.doc.lines));
    const from = line.from + problem.col - 1;
    const wrong = { word: problem.params.word, from, to: from + problem.params.word.length };
    const replaceOne = (s) => { if (view.state.sliceDoc(wrong.from, wrong.to) === wrong.word) view.dispatch({ changes: { from: wrong.from, to: wrong.to, insert: s } }); };
    items.push('sep', ...await spellingItems(wrong, replaceOne));
  }
  items.push('sep', { label: t('ctx.copyText'), icon: 'copy', run: () => copied(problemLine(problem)) },
    { label: t('ctx.copyAll'), icon: 'copy', disabled: !state.problems.length, run: () => copied(state.problems.map(problemLine).join('\n')) });
  showMenu(items, point);
}

function problemsAreaMenu(point) {
  showMenu([
    { label: t('ctx.copyAll'), icon: 'copy', disabled: !state.problems.length, run: () => copied(state.problems.map(problemLine).join('\n')) },
    'sep', ...menuItems(['spellCheck', 'spellNext', 'spellPrev', 'userDictionary']),
  ], point);
}

function logMenu(entry, point) {
  showMenu([
    ...(entry ? [{ label: t('ctx.copyLine'), icon: 'copy', run: () => copied(logLine(entry)) }] : []),
    { label: t('ctx.copyAll'), icon: 'copy', disabled: !state.log.length, run: () => copied(state.log.map(logLine).join('\n')) },
    'sep',
    { label: t('log.clear'), icon: 'clearHistory', disabled: !state.log.length, run: () => { state.log = []; renderBottomPanel(); } },
  ], point);
}

/** Outline, function list and Structure items: go there, copy the text, fold. */
function outlineMenu(item, point) {
  const line = Number(item.dataset.outlineLine ?? item.dataset.gotoLine);
  const text = item.querySelector('span')?.textContent ?? '';
  showMenu([
    { label: t('ctx.goTo'), icon: 'goTo', run: () => item.click() },
    { label: t('ctx.copyText'), icon: 'copy', run: () => copied(text) },
    { label: t('ctx.copyLine'), icon: 'copy', disabled: !onText(), run: () => copied(editor.view.state.doc.line(Math.min(line, editor.view.state.doc.lines)).text) },
    'sep', ...menuItems(['foldAll', 'unfoldAll']),
  ], point);
}

function bookmarkMenu(line, point) {
  showMenu([
    { label: t('ctx.goTo'), icon: 'goTo', run: () => goTo(line) },
    { label: t('ctx.copyLine'), icon: 'copy', run: () => copied(editor.view.state.doc.line(line).text) },
    { label: t('ctx.removeBookmark'), icon: 'bookmarkDelete', run: () => { goTo(line); toggleBookmark(editor.view); afterBookmarks(); } },
    'sep', ...menuItems(['bookmarkPrev', 'bookmarkNext', 'bookmarkClear']),
  ], point);
}

function searchHitMenu(hit, point) {
  const path = hit.dataset.searchHit;
  showMenu([
    { label: t('action.open'), icon: 'folderOpen', run: () => openAt(path, Number(hit.dataset.line), Number(hit.dataset.col)) },
    { label: t('ctx.showInExplorer'), icon: 'explorer', run: () => revealInExplorer(path) },
    'sep',
    { label: t('ctx.copyLine'), icon: 'copy', run: () => copied(hit.querySelector('span')?.textContent ?? '') },
    { label: t('tabs.copyPath'), icon: 'copy', run: () => copied(path) },
  ], point);
}

function infoMenu(row, point) {
  const value = row?.querySelector('.info-value, code')?.textContent ?? '';
  showMenu([
    ...(value ? [{ label: t('ctx.copyValue'), icon: 'copy', run: () => copied(value) }] : []),
    { label: t('info.copyAll'), icon: 'copy', disabled: !activeDoc(), run: () => copyAllInfo() },
    { label: t('info.computeHashes'), icon: 'hashTool', disabled: !activeDoc(), run: () => computeHashes() },
  ], point);
}

function previewContextMenu(info) {
  showMenu([
    { label: t('ctx.copySelection'), icon: 'copy', disabled: !info.selection, run: () => copied(info.selection) },
    { label: t('ctx.selectAll'), icon: 'selectAll', run: () => preview.selectAll() },
    ...(info.link ? [{ label: t('ctx.copyLink'), icon: 'link', run: () => copied(info.link) }] : []),
    'sep', ...menuItems(['copyHtml', 'exportHtml', 'print', 'sep', 'syncScroll', 'closePreview']),
  ], { left: info.left, top: info.top });
}

/** The tab strip outside the tabs. */
function tabStripMenu(point) {
  showMenu(menuItems(['new', 'open', 'sep', 'closeAll']), point);
}

/** Types a character from a palette (emoji or symbol) at the cursor (the WYSIWYG page or the editor); with no editable document it goes to the clipboard. */
function typePaletteChar(kind, ch) {
  if (kind === 'symbol') state.symbolRecent = pushRecentSymbol(store, state.symbolRecent, ch);
  else state.emojiRecent = pushRecentEmoji(store, state.emojiRecent, ch);
  if (canEdit()) { insertText(ch); refocusAfterInsert(); }
  else copied(ch);
  if (state.settings[`${kind}Tab`] === 'recent') renderLeftPanel();
}
const typeEmoji = (emoji) => typePaletteChar('emoji', emoji);

function paletteCharMenu(kind, ch, point) {
  showMenu([
    { label: t('emoji.insert', { emoji: ch }), icon: kind, disabled: !canEdit(), run: () => typePaletteChar(kind, ch) },
    { label: t('emoji.copy'), icon: 'copy', run: () => copied(ch) },
    { label: t('emoji.copyCode', { code: codePoints(ch) }), icon: 'copy', run: () => copied(codePoints(ch)) },
    { label: t('emoji.copyHtml'), icon: 'tag', run: () => copied([...ch].map((c) => `&#x${c.codePointAt(0).toString(16).toUpperCase()};`).join('')) },
    'sep', ...paletteAreaItems(kind),
  ], point);
}

const PALETTE_FIRST_TAB = { emoji: 'smileys', symbol: 'math' };
function clearPaletteRecent(kind) {
  if (kind === 'symbol') { state.symbolRecent = []; clearRecentSymbols(store); }
  else { state.emojiRecent = []; try { store?.removeItem('mytextmaster.emojiRecent'); } catch { /* private mode */ } }
  if (state.settings[`${kind}Tab`] === 'recent') updateSettings({ [`${kind}Tab`]: PALETTE_FIRST_TAB[kind] }); else renderLeftPanel();
}
const paletteAreaItems = (kind) => [
  { label: t('emoji.clearRecent'), icon: 'clearHistory', disabled: !state[`${kind}Recent`].length, run: () => clearPaletteRecent(kind) },
  { label: t(`${kind}.hide`), icon: 'panelArrowCollapseDown', run: () => updateSettings({ [`${kind}Open`]: false }) },
];

function paletteAreaMenu(kind, point) {
  showMenu(state.settings[`${kind}Open`] ? paletteAreaItems(kind) : [{ label: t(`${kind}.show`), icon: 'panelArrowExpandUp', run: () => updateSettings({ [`${kind}Open`]: true }) }], point);
}

// ───────────────────────── Find all, sessions, projects, clipboard history, character codes, other view, text direction

/** Search › Find all in current / all open documents: the matches go to the bottom panel's Find results tab. */
async function findAll(everywhere) {
  leaveWysiwyg();
  const query = queryFor(editor.view);
  if (!query) { notify('info', t('results.noQuery')); return; }
  const docs = everywhere ? state.docs.filter((d) => isTextKind(d.kind)) : [activeDoc()];
  const groups = [];
  let total = 0;
  let truncated = false;
  for (const doc of docs) {
    if (total >= FIND_LIMIT) { truncated = true; break; }
    const source = doc.state ?? (typeof doc.text === 'string' ? doc.text : null);
    if (source === null) continue;
    const hits = findAllIn(source, query, FIND_LIMIT - total);
    if (hits.length) { groups.push({ docId: doc.id, name: doc.name, path: doc.path, hits }); total += hits.length; }
  }
  if (total >= FIND_LIMIT) truncated = true;
  state.findResults = { query: query.search, groups, total, truncated, everywhere };
  updateSettings({ bottomOpen: true, bottomTab: 'results' }, { quiet: true });
  notify('info', t('results.summary', { query: query.search, n: total, docs: groups.length }));
}

function goToFindHit(docId, index) {
  const group = state.findResults?.groups.find((g) => g.docId === docId);
  const hit = group?.hits[index];
  const doc = state.docs.find((d) => d.id === docId);
  if (!hit || !doc) { notify('info', t('results.gone')); return; }
  if (state.activeId !== doc.id || state.showStart) activate(doc);
  setTimeout(() => {
    leaveWysiwyg();
    const view = editor.view;
    const from = Math.min(hit.from, view.state.doc.length);
    view.dispatch({ selection: { anchor: from, head: Math.min(hit.to, view.state.doc.length) }, scrollIntoView: true });
    editor.focus();
  }, 30);
}

const resultLine = (g, h) => `${g.path ?? g.name}(${h.line},${h.col}): ${h.text}`;

/** File › Save session: the open files (and which one is active) in a .mtsession file. */
async function saveSessionFile() {
  const text = sessionText(state.docs, state.activeId);
  const path = await native.exportAs(`session.${SESSION_EXT}`, t('session.fileType'), [SESSION_EXT], text, 'application/json');
  if (path) notify('success', t('notice.sessionSaved', { name: baseName(path) }));
}

/** File › Load session: opens every file of a .mtsession file (missing ones are reported). */
async function loadSessionFile() {
  const file = await native.chooseTextFile(t('session.fileType'), [SESSION_EXT]);
  if (file) await openSessionText(file);
}

async function openSessionText(file) {
  let files;
  try { files = parseSession(file.text); } catch { notify('error', t('session.invalid', { name: file.name })); return; }
  if (!desktop) { notify('info', t('session.webOnly')); return; }
  const exists = await native.pathsExist(files.map((f) => f.path));
  let opened = 0;
  let active = null;
  for (const [i, f] of files.entries()) {
    if (!exists[i]) continue;
    const doc = await openFile({ path: f.path }, { quiet: true, asHex: f.kind === 'hex' });
    if (doc) opened += 1;
    if (f.active) active = state.docs.find((d) => d.path && samePath(d.path, f.path));
  }
  if (active) activate(active);
  const missing = files.length - exists.filter(Boolean).length;
  notify(missing ? 'warning' : 'success', t(missing ? 'notice.sessionLoadedMissing' : 'notice.sessionLoaded', { n: opened, missing }));
}

// Projects (left panel)
function saveProjects() { storeProjects(store, state.projects); renderLeftPanel(); }
const projectById = (id) => state.projects.find((p) => p.id === id);
function updateProject(id, change) { state.projects = state.projects.map((p) => (p.id === id ? change(p) : p)); saveProjects(); }

async function createProject() {
  const name = await promptText(t('project.new'), t('project.name'), t('project.defaultName', { n: state.projects.length + 1 }));
  if (!name) return null;
  const project = newProject(name);
  state.projects = [...state.projects, project];
  saveProjects();
  return project;
}

async function renameProject(id) {
  const p = projectById(id);
  const name = p && await promptText(t('project.rename'), t('project.name'), p.name);
  if (name) updateProject(id, (x) => ({ ...x, name }));
}

async function addFilesToProject(id) {
  const files = await native.chooseFiles(fileLabels());
  if (files.length) updateProject(id, (p) => addToProject(p, files.filter((f) => f.path).map((f) => ({ path: f.path }))));
}

async function addFolderToProject(id) {
  const dir = await native.chooseFolder(state.explorer.root);
  if (dir) updateProject(id, (p) => addToProject(p, [{ path: dir, dir: true }]));
}

function addOpenDocsToProject(id, onlyActive) {
  const docs = (onlyActive ? [activeDoc()] : state.docs).filter((d) => d?.path && !d.web);
  if (!docs.length) { notify('info', t('project.noFiles')); return; }
  updateProject(id, (p) => addToProject(p, docs.map((d) => ({ path: d.path }))));
}

async function removeProject(id) {
  const p = projectById(id);
  if (!p) return;
  const answer = await confirmDialog({ title: t('project.remove'), message: t('project.removeAsk', { name: p.name }), yes: t('project.remove'), danger: true, icon: 'trash' });
  if (answer !== 'yes') return;
  state.projects = state.projects.filter((x) => x.id !== id);
  saveProjects();
}

async function exportProject(id) {
  const p = projectById(id);
  if (!p) return;
  const path = await native.exportAs(`${p.name}.${PROJECT_EXT}`, t('project.fileType'), [PROJECT_EXT], projectText(p), 'application/json');
  if (path) notify('success', t('notice.exported', { name: baseName(path) }));
}

async function importProject() {
  const file = await native.chooseTextFile(t('project.fileType'), [PROJECT_EXT]);
  if (file) addProject(file);
}

function addProject(file) {
  try { state.projects = [...state.projects, parseProject(file.text)]; saveProjects(); openPanelTab('left', 'projects'); } catch { notify('error', t('project.invalid', { name: file.name })); }
}

async function openProjectFiles(id) {
  const p = projectById(id);
  const files = (p?.items ?? []).filter((i) => !i.dir);
  if (!files.length || !desktop) return;
  const exists = await native.pathsExist(files.map((f) => f.path));
  for (const [i, f] of files.entries()) if (exists[i]) await openFile({ path: f.path }, { quiet: true });
}

function openProjectItem(path, dir) {
  if (dir) { setExplorerRoot(path); openPanelTab('left', 'explorer'); } else openFile({ path });
}

/** A one-line text question (a dialog with one field). null when cancelled. */
async function promptText(title, label, value) {
  const result = await formDialog({ title, icon: 'edit', fields: [{ id: 'value', label, icon: 'edit', value, autofocus: true }] }).catch(() => null);
  const text = typeof result === 'object' && result ? String(result.value ?? '').trim() : '';
  return text || null;
}

// Clipboard history: copies made here (copy / cut events) and, on the desktop, anything another program copies.
function rememberClip(text) {
  const next = pushClip(state.clipHistory, text);
  if (next === state.clipHistory) return;
  state.clipHistory = next;
  if (state.settings.rightOpen && state.settings.rightTab === 'clipboard') renderRightPanel();
}

let lastSystemClip = null;
function watchClipboard() {
  document.addEventListener('copy', () => setTimeout(() => rememberClip(selectedText() || String(document.getSelection?.() ?? '')), 0));
  document.addEventListener('cut', () => { const text = selectedText() || String(document.getSelection?.() ?? ''); setTimeout(() => rememberClip(text), 0); });
  if (!desktop) return;
  // The system clipboard, every 1.5 s while the window is shown (cheap: one small read in Rust).
  setInterval(async () => {
    if (document.hidden) return;
    const text = await readClipboard();
    if (text && text !== lastSystemClip) { lastSystemClip = text; rememberClip(text); }
  }, 1500);
}

function typeClip(index) {
  const text = state.clipHistory[index];
  if (text === undefined) return;
  if (canEdit()) { insertText(text); refocusAfterInsert(); } else copied(text);
}

function typeAscii(code) {
  const row = asciiRow(code);
  if (!row) return;
  if (canEdit()) { insertText(row.char); refocusAfterInsert(); } else copied(row.char);
}

let asciiTable = null;
const asciiRow = (code) => (asciiTable ??= asciiRows())[code];

/** View › Move to other view: the document goes to the split view; the main editor shows the next tab. */
async function moveToOtherView() {
  const doc = activeDoc();
  await toggleSplit(true);
  const others = state.docs.filter((d) => d !== doc);
  const next = others[Math.min(state.docs.indexOf(doc), others.length - 1)];
  if (next) activate(next);
}

/** View › Text direction RTL / LTR, for the active document. */
function setTextDirection(rtl) {
  const doc = activeDoc();
  if (!doc) return;
  leaveWysiwyg();
  editor.setDirection(doc, rtl);
  renderToolbarState();
  notify('info', t(rtl ? 'notice.rtl' : 'notice.ltr'));
}

function findResultMenu(el, point) {
  const docId = Number(el.dataset.findHit);
  const index = Number(el.dataset.hit);
  const g = state.findResults?.groups.find((x) => x.docId === docId);
  const h = g?.hits[index];
  const all = () => state.findResults.groups.flatMap((x) => x.hits.map((y) => resultLine(x, y))).join('\n');
  showMenu([
    { label: t('ctx.goTo'), icon: 'goTo', run: () => goToFindHit(docId, index) },
    { label: t('ctx.copyLine'), icon: 'copy', disabled: !h, run: () => copied(h.text) },
    { label: t('ctx.copyAll'), icon: 'copy', run: () => copied(all()) },
    'sep',
    { label: t('results.clear'), icon: 'clearHistory', run: () => { state.findResults = null; renderBottomPanel(); } },
  ], point);
}

function clipMenu(index, point) {
  const text = state.clipHistory[index];
  showMenu([
    { label: t('clip.insert'), icon: 'paste', disabled: !canEdit(), run: () => typeClip(index) },
    { label: t('ctx.copyText'), icon: 'copy', run: () => copied(text) },
    { label: t('clip.remove'), icon: 'trash', run: () => { state.clipHistory = state.clipHistory.filter((_, i) => i !== index); renderRightPanel(); } },
    'sep',
    { label: t('clip.clear'), icon: 'clearHistory', run: () => { state.clipHistory = []; renderRightPanel(); } },
  ], point);
}

function asciiMenu(code, point) {
  const row = asciiRow(code);
  showMenu([
    { label: t('ascii.insertChar'), icon: 'font', disabled: !canEdit(), run: () => typeAscii(code) },
    { label: t('ascii.insertEntity', { entity: row.entity || `&#${code};` }), icon: 'tag', disabled: !canEdit(), run: () => { insertText(row.entity || `&#${code};`); refocusAfterInsert(); } },
    'sep',
    { label: t('ctx.copyText'), icon: 'copy', run: () => copied(row.char) },
    { label: t('ascii.copyCode', { dec: code, hex: row.hex }), icon: 'copy', run: () => copied(`${code} 0x${row.hex}`) },
  ], point);
}

function projectMenu(id, point) {
  const p = projectById(id);
  if (!p) return;
  showMenu([
    { label: t('project.openAll'), icon: 'folderOpen', disabled: !p.items.some((i) => !i.dir), run: () => openProjectFiles(id) },
    'sep',
    { label: t('project.addActive'), icon: 'plus', disabled: !(activeDoc()?.path && !activeDoc().web), run: () => addOpenDocsToProject(id, true) },
    { label: t('project.addOpen'), icon: 'closeAll', run: () => addOpenDocsToProject(id, false) },
    { label: t('project.addFiles'), icon: 'file', disabled: !desktop, run: () => addFilesToProject(id) },
    { label: t('project.addFolder'), icon: 'folder', disabled: !desktop, run: () => addFolderToProject(id) },
    'sep',
    { label: t('project.rename'), icon: 'edit', run: () => renameProject(id) },
    { label: t('project.export'), icon: 'exportFile', run: () => exportProject(id) },
    { label: t('project.remove'), icon: 'trash', danger: true, run: () => removeProject(id) },
  ], point);
}

function projectItemMenu(projectId, path, dir, point) {
  showMenu([
    { label: t(dir ? 'ctx.showInExplorer' : 'action.open'), icon: dir ? 'explorer' : 'folderOpen', run: () => openProjectItem(path, dir) },
    { label: t('ctx.openInSystem'), icon: 'folder', disabled: !desktop, run: () => native.openExternal(dir ? path : dirName(path)).catch(showError) },
    'sep',
    { label: t('tabs.copyPath'), icon: 'copy', run: () => copied(path) },
    { label: t('project.removeItem'), icon: 'trash', run: () => updateProject(projectId, (p) => removeFromProject(p, path)) },
  ], point);
}

function projectsAreaMenu(point) {
  showMenu([
    { label: t('project.new'), icon: 'plus', run: () => createProject() },
    { label: t('project.import'), icon: 'folderOpen', run: () => importProject() },
  ], point);
}

/** Routes a right press to the menu of the panel it landed in; true when one was shown. */
function panelContextMenu(event) {
  const target = event.target;
  const point = { left: event.clientX, top: event.clientY };
  const pick = (sel) => target.closest(sel);
  let el;
  if ((el = pick('[data-find-hit]'))) findResultMenu(el, point);
  else if ((el = pick('[data-clip]'))) clipMenu(Number(el.dataset.clip), point);
  else if ((el = pick('[data-ascii]'))) asciiMenu(Number(el.dataset.ascii), point);
  else if ((el = pick('[data-project-item]'))) projectItemMenu(el.dataset.projectOf, el.dataset.projectItem, el.dataset.dir === 'true', point);
  else if ((el = pick('[data-project-id]'))) projectMenu(el.dataset.projectId, point);
  else if (pick('.project-tree') || (pick('#left-panel .panel-body') && state.settings.leftTab === 'projects')) projectsAreaMenu(point);
  else if ((el = pick('[data-emoji]'))) paletteCharMenu('emoji', el.dataset.emoji, point);
  else if ((el = pick('[data-symbol]'))) paletteCharMenu('symbol', el.dataset.symbol, point);
  else if ((el = pick('.palette-dock'))) paletteAreaMenu(el.dataset.palette, point);
  else if ((el = pick('[data-tree-file]'))) explorerFileMenu(el.dataset.treeFile, point);
  else if ((el = pick('[data-tree-dir]'))) explorerFolderMenu(el.dataset.treeDir, point);
  else if (pick('.explorer-body')) explorerAreaMenu(point);
  else if ((el = pick('[data-problem-index]'))) problemMenu(state.problems[Number(el.dataset.problemIndex)], point);
  else if (pick('.problem-list') || (pick('#bottom-panel .panel-body') && state.settings.bottomTab === 'problems')) problemsAreaMenu(point);
  else if ((el = pick('[data-log-index]'))) logMenu(state.log[Number(el.dataset.logIndex)], point);
  else if (pick('.log-list') || (pick('#bottom-panel .panel-body') && state.settings.bottomTab === 'log')) logMenu(null, point);
  else if ((el = pick('[data-bookmark]'))) bookmarkMenu(Number(el.dataset.bookmark), point);
  else if ((el = pick('[data-outline-line], .structure-item[data-goto-line]'))) outlineMenu(el, point);
  else if ((el = pick('[data-search-hit]'))) searchHitMenu(el, point);
  else if (pick('.info-row, .hash-row, .line-counter') || (pick('#right-panel .panel-body') && state.settings.rightTab === 'info')) infoMenu(pick('.info-row, .hash-row'), point);
  else if (pick('.tab-strip')) tabStripMenu(point);
  else return false;
  return true;
}

// ───────────────────────── events

// The keys the editor handles itself (undo, clipboard, comment, indent): the app leaves them alone
// unless the user gave such a key to another command.
const EDITOR_KEYS = /^(Ctrl\+[ZYXCVA]|Alt\+F4|Shift\+Alt\+↓|Ctrl\+\/|Ctrl\+\]|Ctrl\+\[)$/;
const buildShortcuts = () => Object.entries(commands).filter(([id, c]) => c.key && !(EDITOR_KEYS.test(c.key) && c.key === DEFAULT_KEYS[id])).map(([id, c]) => [id, c.key]);
let SHORTCUTS = buildShortcuts();

/** Settings › Shortcuts (the shortcut mapper) saved new keys: { id: key | '' } for every command. */
function setShortcuts(keys) {
  const overrides = overridesOf(keys, DEFAULT_KEYS);
  storeShortcutOverrides(store, overrides);
  applyShortcutKeys(overrides);
  SHORTCUTS = buildShortcuts();
  renderAll();
  notify('success', t('notice.shortcutsSaved', { n: Object.keys(overrides).length }));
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
  // In WYSIWYG the page's own undo, redo and select all.
  if (inWysiwyg() && /^Ctrl\+(Z|Y|A|Shift\+Z)$/.test(key)) return false;
  const hit = SHORTCUTS.find(([, k]) => matches(k, key));
  if (!hit) {
    const own = canEdit() ? pluginForKey(key) : null;
    if (!own) return false;
    event.preventDefault();
    runPlugin(own.plugin, own.command);
    return true;
  }
  const [id] = hit;
  if (!commandEnabled(id)) { if (['bold', 'italic', 'link'].includes(id)) { event.preventDefault(); return true; } return false; }
  event.preventDefault();
  run(id);
  return true;
}

function wireEvents() {
  root.addEventListener('click', (event) => {
    const target = event.target;
    const start = target.closest('[data-start]');
    if (start && root.querySelector('#start-page').contains(start)) { onStartAction(start).catch(showError); return; }
    const tabClose = target.closest('[data-tab-close]');
    if (tabClose) { event.stopPropagation(); closeDocument(state.docs.find((doc) => doc.id === Number(tabClose.dataset.tabClose))); return; }
    const tab = target.closest('[data-tab]');
    if (tab) { activate(state.docs.find((doc) => doc.id === Number(tab.dataset.tab))); return; }
    if (target.closest('[data-tab-add]')) { run('new'); return; }
    const scroll = target.closest('[data-tab-scroll]');
    if (scroll) { const strip = root.querySelector('.tab-strip'); strip.scrollBy({ left: Number(scroll.dataset.tabScroll) * Math.max(160, strip.clientWidth * 0.6) }); setTimeout(updateTabNav, 50); return; }
    const menu = target.closest('[data-menu]');
    if (menu) { if (menuKey() === menu.dataset.menu) closeMenu(); else openMenubarMenu(menu.dataset.menu); return; }
    // panels
    const panelTab = target.closest('[data-panel-tab]') ?? target.closest('[data-panel-open]');
    if (panelTab) { const [side, tabId] = (panelTab.dataset.panelTab ?? panelTab.dataset.panelOpen).split(':'); openPanelTab(side, tabId); return; }
    const collapse = target.closest('[data-panel-collapse]');
    if (collapse) { updateSettings({ [`${collapse.dataset.panelCollapse}Open`]: false }); return; }
    const expand = target.closest('[data-panel-expand]');
    if (expand) { updateSettings({ [`${expand.dataset.panelExpand}Open`]: true }); return; }
    const place = target.closest('[data-explorer-root]');
    if (place) { setExplorerRoot(place.dataset.explorerRoot); return; }
    const ex = target.closest('[data-explorer]');
    if (ex) { explorerAction(ex.dataset.explorer); return; }
    const findHit = target.closest('[data-find-hit]');
    if (findHit) { goToFindHit(Number(findHit.dataset.findHit), Number(findHit.dataset.hit)); return; }
    if (target.closest('[data-results="clear"]')) { state.findResults = null; renderBottomPanel(); return; }
    const clip = target.closest('[data-clip]');
    if (clip) { typeClip(Number(clip.dataset.clip)); return; }
    if (target.closest('[data-clip-clear]')) { state.clipHistory = []; renderRightPanel(); return; }
    const ascii = target.closest('[data-ascii]');
    if (ascii) { typeAscii(Number(ascii.dataset.ascii)); return; }
    const projectTool = target.closest('[data-project]');
    if (projectTool) { const a = projectTool.dataset.project; if (a === 'new') createProject(); else if (a === 'import') importProject(); else { state.projects = state.projects.map((p) => ({ ...p, open: false })); saveProjects(); } return; }
    const projectItem = target.closest('[data-project-item]');
    if (projectItem) { openProjectItem(projectItem.dataset.projectItem, projectItem.dataset.dir === 'true'); return; }
    const projectRow = target.closest('[data-project-id]');
    if (projectRow) { updateProject(projectRow.dataset.projectId, (p) => ({ ...p, open: !p.open })); return; }
    const emoji = target.closest('[data-emoji]');
    if (emoji) { typeEmoji(emoji.dataset.emoji); return; }
    const emojiTab = target.closest('[data-emoji-tab]');
    if (emojiTab) { updateSettings({ emojiTab: emojiTab.dataset.emojiTab }); return; }
    if (target.closest('[data-emoji-toggle]')) { updateSettings({ emojiOpen: !state.settings.emojiOpen }); return; }
    const symbol = target.closest('[data-symbol]');
    if (symbol) { typePaletteChar('symbol', symbol.dataset.symbol); return; }
    const symbolTab = target.closest('[data-symbol-tab]');
    if (symbolTab) { updateSettings({ symbolTab: symbolTab.dataset.symbolTab }); return; }
    if (target.closest('[data-symbol-toggle]')) { updateSettings({ symbolOpen: !state.settings.symbolOpen }); return; }
    const dir = target.closest('[data-tree-dir]');
    if (dir) { const path = dir.dataset.treeDir; if (state.explorer.expanded.has(path)) state.explorer.expanded.delete(path); else state.explorer.expanded.add(path); renderLeftPanel(); return; }
    const file = target.closest('[data-tree-file]');
    if (file) { openFile({ path: file.dataset.treeFile }); return; }
    const info = target.closest('[data-info]');
    if (info) { if (info.dataset.info === 'hashes') computeHashes(); else copyAllInfo(); return; }
    const copy = target.closest('[data-copy]');
    if (copy) { copyText(copy.dataset.copy).then(() => notify('success', t('notice.copied'))); return; }
    const hit = target.closest('[data-search-hit]');
    if (hit) { openAt(hit.dataset.searchHit, Number(hit.dataset.line), Number(hit.dataset.col)); return; }
    if (target.closest('[data-search="replaceAll"]')) { replaceInFiles(); return; }
    if (target.closest('[data-search="chooseDir"]')) { native.chooseFolder(state.search.dir || state.explorer.root).then((d) => { if (d) { state.search.dir = d; renderRightPanel(); } }); return; }
    const mdTag = target.closest('[data-md-tag]');
    if (mdTag) { applyMdTag(mdTag.dataset.mdTag); return; }
    const gotoLine = target.closest('[data-goto-line]');
    if (gotoLine) { leaveWysiwyg(); editor.goToLine(Number(gotoLine.dataset.gotoLine), Number(gotoLine.dataset.gotoCol) || 1); return; }
    if (target.closest('[data-log="clear"]')) { state.log = []; renderBottomPanel(); return; }
    const command = target.closest('[data-command]');
    if (command) { run(command.dataset.command, command); return; }
    const status = target.closest('[data-status]');
    if (status) { statusMenu(status.dataset.status, status); return; }
    const outline = target.closest('[data-outline-line]');
    if (outline) {
      if (inWysiwyg()) wysiwyg.scrollToHeading(Number(outline.dataset.outlineIndex));
      else { editor.goToLine(Number(outline.dataset.outlineLine)); syncFromEditor(true); }
      return;
    }
    const win = target.closest('[data-window]');
    if (win) { if (win.dataset.window === 'close') requestExit(); else native.windowCommand(win.dataset.window); }
  });
  root.addEventListener('submit', (event) => {
    if (event.target.matches('[data-search-form]')) { event.preventDefault(); runSearch(event.target); }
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
    // Each panel has its own menu (explorer, problems, log, outline, bookmarks, search, info, tab strip).
    if (!event.target.closest('input, textarea') && panelContextMenu(event)) { event.preventDefault(); return; }
    if (event.target.closest('#large-host .cm-editor')) { event.preventDefault(); showMenu(menuItems(['undo', 'redo', 'sep', 'cut', 'copy', 'paste', 'sep', 'find', 'replace', 'gotoLine', 'sep', 'save', 'reload']), { left: event.clientX, top: event.clientY }); return; }
    if (event.target.closest('#editor-host')) { event.preventDefault(); editorContextMenu(event); return; }
    if (!event.target.closest('input, textarea')) event.preventDefault();
  });
  root.addEventListener('dblclick', (event) => {
    // (The title bar's double-click is matched in native.titleBarPress: the window move takes the mouse.)
    if (event.target.closest('[data-window-drag]') && !desktop) return;
    if (event.target.closest('.tab-strip') && !event.target.closest('[data-tab]')) run('new');
  });
  // The tag bar's buttons do not take the focus: the selection in the WYSIWYG page stays where it is.
  root.addEventListener('mousedown', (event) => { if (event.target.closest('.md-tag, .palette-cell, .palette-tab')) event.preventDefault(); });
  root.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (event.target.closest('[data-window-drag]') && desktop) { native.titleBarPress(event); return; }
    if (event.target.closest('[data-resize-grip]')) { event.preventDefault(); native.windowDrag('SouthEast'); return; }
    const split = event.target.closest('.splitter[data-split]');
    if (split) startSplit(event, split.dataset.split);
  });
  root.addEventListener('change', (event) => {
    const el = event.target;
    if (el.matches('[data-start-toggle]')) updateSettings({ showStartPage: el.checked });
    else if (el.matches('[data-start-random]')) updateSettings({ animationRandom: el.checked });
    else if (el.matches('[data-start-interval]')) updateSettings({ animationInterval: Number(el.value) });
    else if (el.id === 'font-size-value') setEditorFontSize(parseInt(el.value, 10) || state.settings.editorFontSize);
  });
  root.addEventListener('input', (event) => {
    const el = event.target;
    if (el.matches('[data-start-speed]')) { state.settings.animationSpeed = Number(el.value); el.nextElementSibling.textContent = `${el.value}%`; storeSettings(store, state.settings); }
    else if (el.matches('[data-start-opacity]')) { state.settings.startCardOpacity = Number(el.value); el.nextElementSibling.textContent = `${el.value}%`; root.querySelector('.start-inner')?.style.setProperty('--start-card-alpha', `${el.value}%`); storeSettings(store, state.settings); }
  });
  root.addEventListener('keydown', (event) => {
    if (event.target.id === 'font-size-value' && event.key === 'Enter') event.target.blur();
  });
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;
    if (event.key === 'Alt' || event.key === 'F10') return;
    if (event.key === 'Escape' && state.focusMode && !dialogOpen() && !menuOpen()) { toggleFocusMode(); return; }
    if (event.target.closest?.('.cm-editor') || event.target.closest?.('.hex-scroll')) {
      if (event.target.closest?.('.hex-scroll')) handleShortcut(event);
      return;
    }
    handleShortcut(event);
  });
  // Alt alone opens the File menu (like a native menu bar).
  let altAlone = false;
  document.addEventListener('keydown', (event) => { altAlone = event.key === 'Alt' && !event.repeat; if (event.key !== 'Alt') altAlone = false; }, true);
  document.addEventListener('keyup', (event) => {
    if (event.key === 'Alt' && altAlone && !dialogOpen()) { event.preventDefault(); if (menuOpen()) closeMenu(); else openMenubarMenu('file'); }
    altAlone = false;
  });
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (state.settings.theme === 'system') updateSettings({ theme: 'system' }, { quiet: true }); });
  window.addEventListener('resize', () => updateTabNav());
  window.addEventListener('focus', () => checkOutsideChanges());
  setInterval(() => autoSave(), 5000);
  window.addEventListener('beforeunload', () => saveSessionNow());
}

function startSplit(event, which) {
  event.preventDefault();
  const area = root.querySelector('#editor-area');
  const startX = event.clientX;
  const startY = event.clientY;
  const s = state.settings;
  const palette = which === 'emoji' || which === 'symbol';
  const dock = palette ? root.querySelector(`#left-panel .${which}-dock`) : null;
  // A palette starts from its drawn height (a short window may have squeezed it) and keeps at least 110 px;
  // the panel above keeps at least 120 px, besides the other palette (open or folded) and its splitter.
  const start = palette ? Math.round(dock.getBoundingClientRect().height) : { left: s.outlineWidth, right: s.rightWidth, bottom: s.bottomHeight, preview: s.splitRatio }[which];
  const others = palette ? [...root.querySelectorAll('#left-panel > .palette-dock, #left-panel > .palette-split')].filter((el) => el !== dock && el.dataset.split !== which).reduce((sum, el) => sum + el.getBoundingClientRect().height, 0) : 0;
  const dockMax = dock ? Math.max(110, root.querySelector('#left-panel').getBoundingClientRect().height - 120 - 40 - others) : 0;
  const width = area.getBoundingClientRect().width;
  document.body.classList.add(which === 'bottom' || palette ? 'splitting-v' : 'splitting');
  const move = (e) => {
    if (which === 'left') { s.outlineWidth = Math.max(180, Math.min(560, start + e.clientX - startX)); root.style.setProperty('--outline-width', `${s.outlineWidth}px`); }
    else if (which === 'right') { s.rightWidth = Math.max(240, Math.min(560, start - (e.clientX - startX))); root.style.setProperty('--right-width', `${s.rightWidth}px`); }
    else if (palette) { const h = Math.round(Math.max(110, Math.min(dockMax, start - (e.clientY - startY)))); s[`${which}Height`] = h; dock.style.height = `${h}px`; }
    else if (which === 'bottom') { s.bottomHeight = Math.max(90, Math.min(600, start - (e.clientY - startY))); root.style.setProperty('--bottom-height', `${s.bottomHeight}px`); }
    else { s.splitRatio = Math.max(0.15, Math.min(0.85, start + (e.clientX - startX) / width)); area.style.setProperty('--split', String(s.splitRatio)); }
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    document.body.classList.remove('splitting', 'splitting-v');
    storeSettings(store, state.settings);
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
    for (const doc of state.docs.filter((d) => d.path && !d.web && d.mtime && (isTextKind(d.kind) || d.kind === 'large') && !state.monitor.has(d.id))) {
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
    if (!isDirty(doc) || !doc.path || doc.web || doc.readOnly || !isTextKind(doc.kind)) continue;
    try {
      const stat = await native.writeFile(doc, encodeText(editor.text(doc), { eol: doc.eol, strayCr: doc.strayCr }));
      doc.mtime = stat?.mtime ?? Date.now();
      doc.savedDoc = doc.state.doc;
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
  defaultKeys: () => DEFAULT_KEYS,
  reopenAs: (encoding) => reopenWithCharset(activeDoc(), encoding),
  setShortcuts,
  commandTip,
  activeDoc,
  isDirty,
  editor: () => editor,
  largeEditor: () => largeEditor,
  hexEditor: () => hexEditor,
  saveDocument: (doc = activeDoc()) => saveDocument(doc),
  closeDocument: (doc = activeDoc()) => closeDocument(doc),
  stats: (doc) => textStats(editor.text(doc)),
  encodingLabel,
  appInfo: () => native.appInfo(),
  showStartPage,
  newDocument,
  openSample,
  openFile,
  loadDir,
  loadDetails,
  docInfo,
  bookmarkLines: bookmarkLinesOfActive,
  userWords: () => state.userWords,
  setUserDictionary,
  addToDictionary,
  removeFromDictionary,
  root,
  // For the tests: the split view, the plugins, Run's variables.
  split: () => split,
  plugins: () => plugins,
  runPlugin: (pluginName, commandId) => { const p = plugins.find((x) => x.name === pluginName); const c = p?.commands.find((x) => x.id === commandId); return p && c ? runPlugin(p, c) : null; },
  runVariables: () => runVariables(),
  documentMeta: (doc = activeDoc()) => metaOf(doc),
  decorFor: (doc = activeDoc()) => decorFor(doc),
  printablePage: (doc = activeDoc()) => printablePage(doc),
  expandRunVariables: (command) => expandRunVariables(command, runVariables()),
};
globalThis.__mytextmaster = appApi; // tests reach the app through this

// ───────────────────────── start

async function boot() {
  applyTheme(resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme));
  renderShell();
  wireEvents();
  watchClipboard();
  if (desktop) {
    state.maximized = await native.isMaximized();
    native.onWindowResized(async () => {
      const maximized = await native.isMaximized();
      if (maximized !== state.maximized) { state.maximized = maximized; renderMenubar(); }
    });
    native.onCloseRequested(() => requestExit().then(() => false));
    if (state.settings.alwaysOnTop) native.setAlwaysOnTop(true).catch(() => {});
    loadPlaces();
    // Dialog windows (settings, the user dictionary) send their changes here: applied and stored by this window.
    const allowed = new Set(['updateSettings', 'notify', 'setUserDictionary']);
    import('@tauri-apps/api/event').then(({ listen }) => listen('app-call', (event) => {
      const { method, args } = event.payload ?? {};
      if (allowed.has(method)) appApi[method](...(args ?? []));
    }));
  } else {
    const guard = () => false;
    guard.hasUnsaved = () => { flushGrid(); return state.docs.some(isDirty); };
    native.onCloseRequested(guard);
  }
  native.onFileDrop(async (files, at) => {
    // Pictures dropped on a Markdown / HTML document go into it; anything else opens.
    const doc = activeDoc();
    const pictures = files.filter((f) => isImageFile(f.path, f.file?.type));
    if (doc && !state.showStart && ['markdown', 'html'].includes(doc.kind) && !doc.readOnly && pictures.length === files.length && files.length) {
      await insertImageFiles(files, null, at);
      return;
    }
    for (const file of files) await openFile(file);
  }, (on) => root.querySelector('.drop-overlay')?.classList.toggle('visible', on));
  const restored = await restoreSession().catch(() => false);
  const startup = await native.startupFiles().catch(() => []);
  for (const path of startup) await openFile({ path });
  // Explorer › "Open folder in MyTextMaster": the folder in the Explorer panel.
  const folder = await native.startupFolder().catch(() => null);
  if (folder) { setExplorerRoot(folder); updateSettings({ leftOpen: true, leftTab: 'explorer' }, { quiet: true }); }
  if (desktop) {
    const { listen } = await import('@tauri-apps/api/event');
    listen('open-files', async (event) => { for (const path of event.payload ?? []) await openFile({ path }); });
  }
  state.showStart = startup.length ? false : (state.settings.showStartPage || !state.docs.length);
  if (!state.showStart && !activeDoc() && state.docs.length) state.activeId = state.docs[0].id;
  if (!state.showStart && activeDoc()) mountDocument(activeDoc());
  renderAll();
  requestAnimationFrame(() => native.showWindow());
  if (restored) notify('info', t('notice.restored', { n: state.docs.length }));
  log('info', `MyTextMaster v${VERSION} — ${desktop ? t('status.desktop') : t('status.web')}`);
}

boot().catch((error) => {
  console.error(error);
  native.showWindow();
  root.innerHTML = `<pre class="boot-error">${escapeHtml(String(error?.stack ?? error))}</pre>`;
});
