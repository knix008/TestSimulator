// MySourceEditor main window. The shell is MyHexaMaster's: the menu bar (also the title bar), the toolbar that folds
// into », side panels that collapse to rails, the bottom panel, the status bar, the start page of movable cards over
// a moving background, every popup an OS window of its own.
//
// Inside: documents in tabs (editor/documents.js) shown by the source editor (editor/source.js; CodeMirror 6), a hex
// view (hex mode), a compare view or a preview. The left panel is the explorer (project files, folders, open
// documents), the right one Source Insight's symbol and relation windows, bookmarks, clips and file information,
// the bottom one messages, search results, the context window and tool output. Tools (find, find in files, go to,
// symbols, project, compare, sort, columns, encoding, statistics, character map, checksums, macros, scripts, user
// tools, smart rename, snippets) are toolbar buttons that open windows of their own (tools/toolwin.js ↔ tools/host.js).
// Everything that understands source code — the symbol database, search in files, text operations, encodings — is
// the Rust core (crates/srccore).
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { EditorSelection } from '@codemirror/state';
import { runScopeHandlers } from '@codemirror/view';
import {
  blockComment, copyLineDown, copyLineUp, cursorMatchingBracket, deleteLine, indentLess, indentMore, indentSelection, moveLineDown, moveLineUp,
  selectLine, selectMatchingBracket, selectParentSyntax, toggleBlockComment, toggleComment, insertBlankLine,
} from '@codemirror/commands';
import { foldAll, foldCode, unfoldAll, unfoldCode } from '@codemirror/language';
import { selectNextOccurrence, selectSelectionMatches } from '@codemirror/search';
import { startCompletion } from '@codemirror/autocomplete';
import APP_ICON from '../assets/icon-256.png';
import { animationPace, ANIMATIONS, PANEL_MIN, RECENT_KEY, RECENT_DIRS_KEY, SESSION_KEY, STORAGE_KEY, TEMPLATES_KEY, TOOLS_KEY, loadList, loadSettings, storeSettings } from './domain/settings.js';
import { addRecent, removeRecent } from './domain/recent.js';
import { SAMPLES, samplePath, SAMPLE_ROOT } from './domain/samples.js';
import { switchFlag } from './flags.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { langIcon } from './icons-lang.js';
import { encIcon } from './icons-enc.js';
import { syntaxPaletteIcon } from './icons-items.js';
import * as native from './platform/native.js';
import { PopupHost } from './platform/popups.js';
import { applyFont, applyTheme, customTheme, DARK_THEMES, LIGHT_THEMES, randomThemeId, resolveTheme, themeName } from './themes.js';
import { escapeHtml, frameThrottle, isMac, keyLabel, pointerDrag } from './ui/dom.js';
import { AnimatedBackground } from './ui/background.js';
import { startPageHtml } from './ui/startpage.js';
import { startBoard } from './ui/startboard.js';
import { Tutorial } from './ui/tutorial.js';
import { DOC_KINDS, docLabel, docUrl, docWindowTitle, printableHelpPage } from './domain/helpdocs.js';
import { call as core, fromBase64, loadWasm, onCoreProgress, setLongCallHook, toBase64 } from './core/core.js';
import { openSuggest, isOpen as paletteOpen, promptText, useWindows, fuzzy } from './ui/palette.js';
import { createExplorer } from './panels/explorer.js';
import { createRight, RIGHT_ICONS } from './panels/right.js';
import { createBottom, BOTTOM_ICONS } from './panels/bottom.js';
import { createDocuments, baseName, dirName, EOL_TEXT } from './editor/documents.js';
import { createHexView } from './editor/hexview.js';
import { createCompareView } from './editor/compare.js';
import { highlightLines } from './editor/highlight.js';
import { highlightStyle } from './editor/source.js';
import { applyEditorFont, applyPalette, PALETTE_IDS, PALETTES } from './editor/palettes.js';
import { POPULAR } from './editor/languages.js';
import { createProjects } from './project/project.js';
import { createCodeIntel, kindIcon } from './codeintel.js';
import { createToolHost } from './tools/host.js';
import { createRemote } from './remote/remote.js';
import { createConsolePanel } from './remote/console.js';
import { createGit } from './git/git.js';
import { createUserLanguages } from './domain/userlangs.js';
import { registerUserLanguages } from './editor/languages.js';
import { fileListText, parseSiProject } from './project/siproject.js';
import { createRecorder, describeSteps, loadMacros, putMacro, saveMacros } from './domain/macro.js';
import { configurePlatform, printDirect, printDocument, printToPdfFile } from './lib/platform.js';
import './editor/editor.css';
import './app.css';

const root = document.querySelector('#app');
const desktop = native.isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const popups = new PopupHost();
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0';
const APP_NAME = 'MySourceEditor';
const h = escapeHtml;

const loadJson = (key, fallback) => { try { return JSON.parse(globalThis.localStorage?.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; } };
const saveJson = (key, value) => { try { globalThis.localStorage?.setItem(key, JSON.stringify(value)); } catch { /* full or private */ } };

const state = {
  settings: loadSettings(globalThis.localStorage),
  recent: loadJson(RECENT_KEY, []),
  recentDirs: loadJson(RECENT_DIRS_KEY, []),
  notice: null,
  info: null,
  openMenu: null,
  lastMenuClose: { name: null, at: 0 },
  quitting: false,
  dropActive: false,
  minWidth: 0,
  maximized: false,
  showStart: true,
  log: [],
  toolbarHidden: [],
  backgroundUrl: null,
  languages: [],
  encodings: [],
  columnMode: false,
  clipboardRing: [],
};
const settings = () => state.settings;
const onStart = () => Boolean(state.showStart);

// ───────────────────────── notices & errors

let noticeTimer = 0;
function notify(kind, message, detail = '') {
  state.notice = { kind, text: message, at: Date.now() };
  state.log.unshift({ kind, text: message, detail, at: new Date() });
  if (state.log.length > 500) state.log.length = 500;
  if (settings().bottomTab === 'messages') renderBottom();
  renderStatus();
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderStatus(); }, kind === 'error' ? 12000 : 6000);
}

function showError(titleKey, error, context = '') {
  const message = native.errorText(error);
  if (/^cancelled$/i.test(message)) { notify('info', t('notice.cancelled')); return undefined; }
  const detail = error?.stack && !String(error.stack).startsWith(message) ? error.stack : '';
  console.error(titleKey, error);
  notify('error', `${t(titleKey)}: ${message}`, [context, detail].filter(Boolean).join('\n'));
  const info = state.info;
  return popups.open('error', { title: t(titleKey), message, detail, context, time: new Date().toLocaleString(), app: info ? `${info.name} ${info.version} (${info.web ? 'web' : `${info.os}/${info.arch}`}, ${info.commit})` : `${APP_NAME} ${VERSION}` });
}

window.addEventListener('error', (event) => { if (/^ResizeObserver loop/.test(String(event.message ?? ''))) return; if (event.error || event.message) showError('error.unexpected', event.error ?? event.message, event.filename ? `${event.filename}:${event.lineno}` : ''); });
window.addEventListener('unhandledrejection', (event) => { if (/cancel|abort/i.test(String(event.reason?.message ?? event.reason))) return; showError('error.unexpected', event.reason); });

// ───────────────────────── documents, the project, code intelligence, panels

const docs = createDocuments({
  settings, notify, showError,
  updateSettings: (patch, options) => updateSettings(patch, options),
  ask: (params) => ask(params),
  withProgress: (...args) => withProgress(...args),
  stack: () => root.querySelector('#doc-stack'),
  structure: () => scheduleStructure(),
  activated: (tab) => tabActivated(tab),
  changed: (tab, update) => docChanged(tab, update),
  cursor: (tab) => cursorMoved(tab),
  focused: () => {},
  editorOptions: (tab) => ({
    complete: (prefix) => intel.complete(tab, prefix),
    hover: (word) => intel.hover(tab, word),
    jump: (word) => intel.jump(tab, word),
    contextMenu: (event) => editorContextMenu(event, tab),
    overwrite: () => settings().overwrite,
    columnMode: () => state.columnMode,
    snippets: () => loadList(TEMPLATES_KEY),
    insertSnippet: (view, snip, from, to) => insertSnippet(snip, { from, to, tab }),
  }),
  saved: (tab) => documentSaved(tab),
  closed: (tab) => documentClosed(tab),
  mountHex: (tab) => mountHexTab(tab),
  mountCompare: (tab) => mountCompareTab(tab),
  mountPreview: (tab) => mountPreviewTab(tab),
  saveHex: (tab, o) => saveHexTab(tab, o),
  askPassword: (o) => askPassword(o),
  remoteWrite: (doc, bytes) => remote.write(doc, bytes),
  remoteRead: (doc) => remote.read(doc),
  userLanguageFor: (path) => userLangs.languageIdFor(path),
});
const activeTab = () => docs.active();
const activeDoc = () => docs.activeDoc();
const activeEditor = () => docs.activeEditor();
const isText = () => activeTab()?.kind === 'text' && !activeTab()?.hexMode;
const writable = () => isText() && !activeDoc().readonly;
const hasSelection = () => isText() && !activeEditor().selection().empty;

// remote files and consoles, git, the user's languages
const remote = createRemote({
  settings, notify, ask: (p) => ask(p), askForm: (p) => askForm(p), docs, structure: () => scheduleStructure(),
  changed: () => { if (settings().bottomTab === 'console') renderBottom(); renderStatus(); },
  showConsole: (session) => { consolePanel.show(session); showBottomTab('console'); },
});
const consolePanel = createConsolePanel(remote, { settings, openTool: (kind, params) => openTool(kind, params), rerender: () => renderBottom() });
const git = createGit({ docs, activeTab: () => docs.active(), notify, openCompare: (a, b, o) => openCompare(a, b, o), settings });
const userLangs = createUserLanguages((defs) => applyUserLanguages(defs));

/** The user's languages go to the editor (highlighting), the language list and the menus. */
function applyUserLanguages(defs = userLangs.defs()) {
  registerUserLanguages(defs);
  state.languages = [...state.languages.filter((l) => !l.user), ...userLangs.menuEntries()];
  addDynamicCommands();
  for (const tab of docs.tabs) if (tab.kind === 'text' && String(tab.doc.lang).startsWith('user:')) { tab.editor.setLanguage(tab.doc.lang); intel.refreshOutline(tab, { now: true }); }
}

const projects = createProjects({
  settings, notify, showError, withProgress: (...a) => withProgress(...a),
  changed: () => { renderLeft(); renderStatus(); renderMenubar(); for (const tab of docs.tabs) if (tab.kind === 'text') intel.refreshColors(tab); },
});

/** The name a document has in the symbol database: its path, its project path (web), samples/…, or untitled/…. */
function indexKey(tab) {
  if (!tab?.doc) return null;
  const d = tab.doc;
  return d.indexKey ?? (d.path ? d.path.replace(/\\/g, '/') : `untitled/${d.name}`);
}

const intel = createCodeIntel({
  docs, projects, settings, notify, indexKey, activeTab,
  openIndexed: (path, at) => openIndexed(path, at),
  openSuggest: (o) => openSuggest(o),
  changed: (what) => { if (what === 'outline') { if (settings().rightTab === 'symbols') renderRightSoon(); renderStatus(); } else if (what === 'context') { if (settings().bottomTab === 'context') renderBottom(); } },
});

const right = createRight({
  activeTab, docs, intel, settings, projects, indexKey, notify,
  updateSettings: (patch, options) => updateSettings(patch, options),
  rerender: (o) => renderRight(o), openIndexed: (path, at) => openIndexed(path, at), insertSnippet: (s) => insertSnippet(s),
  openTool: (kind, params) => openTool(kind, params), copyText: (text) => copyText(text), run: (id) => run(id),
  showReferences: (name) => showReferences(name), showRightTab: (id) => showRightTab(id),
  languageName: (id) => languageName(id),
});

const bottom = createBottom({
  consoleHtml: () => consolePanel.html(), consoleClick: (target) => consolePanel.click(target),
  state, settings, intel, openIndexed: (path, at) => openIndexed(path, at), copyText: (text) => copyText(text),
  rerender: () => renderBottom(), info: () => infoRows(), killTool: (op) => native.invoke('src_kill_tool', { op }).catch(() => {}),
  clearMarks: () => activeEditor()?.setMarks([]),
  showContextDefinition: async (d) => { await intel.updateContext(activeTab(), d.name); renderBottom(); },
});

const toolHostApp = {
  docs, projects, intel, settings, notify, popups, desktop, core, indexKey, activeTab, activeEditor,
  ask: (p) => ask(p), updateSettings: (patch, options) => updateSettings(patch, options),
  withProgress: (...a) => withProgress(...a), copyText: (text) => copyText(text),
  openIndexed: (path, at) => openIndexed(path, at), showResults: (r) => showResults(r), openCompare: (a, b, o) => openCompare(a, b, o),
  run: (id, c) => run(id, c), openDocWindow: (kind) => openDocWindow(kind), insertText: (text) => insertText(text),
  startOutput: (title, op) => { bottom.startOutput(title, op); showBottomTab('output'); }, appendOutput: (text) => { bottom.appendOutput(text); if (settings().bottomTab === 'output') renderOutputSoon(); },
  endOutput: (code) => { bottom.endOutput(code); renderBottom(); }, playMacro: (steps, n) => playMacro(steps, n), recorder: () => recorder,
  lastMacro: () => lastMacro, setLastMacro: (steps) => { lastMacro = steps; renderToolbarState(); }, languages: () => state.languages, encodings: () => state.encodings,
  renderAll: () => renderAll(), enterProject: () => enterProject(), languageName: (id) => languageName(id), openPreview: () => openPreview(), insertSnippet: (s) => insertSnippet(s),
  remote, git, promptText: (o) => promptText(o), openFile: (path, o) => openFile(path, o), pickTextFile: (exts) => pickTextFile(exts),
  userLangs: { list: () => userLangs.list(), text: (id) => userLangs.text(id), save: (id, text) => userLangs.save(id, text), remove: (id) => userLangs.remove(id), use: (id) => useUserLanguage(id) },
};
const toolHost = createToolHost(toolHostApp);

let outputTimer = 0;
function renderOutputSoon() { clearTimeout(outputTimer); outputTimer = setTimeout(() => { renderBottom(); const pre = root.querySelector('[data-out-text]'); if (pre) pre.scrollTop = pre.scrollHeight; }, 80); }

// ───────────────────────── reacting to the documents

let structureTimer = 0;
function scheduleStructure() {
  cancelAnimationFrame(structureTimer);
  structureTimer = requestAnimationFrame(() => {
    if (docs.tabs.length && onStart()) { state.showStart = false; renderAll(); return; }
    renderTabs(); renderDocBar(); renderToolbarState(); renderStatus(); renderLeft(); saveSession();
  });
}

function tabActivated(tab) {
  state.columnMode = false;
  if (tab?.kind === 'text') {
    if (!tab.outline) intel.refreshOutline(tab, { now: true });
    else intel.refreshColors(tab);
    intel.scheduleContext(tab);
  }
  renderDocBar();
  renderRightSoon();
  renderStatus();
  renderTitleProject();
}

let indexTimers = new Map();
function docChanged(tab) {
  intel.refreshOutline(tab);
  if (settings().autoIndex) {
    clearTimeout(indexTimers.get(tab.id));
    indexTimers.set(tab.id, setTimeout(() => projects.indexText(indexKey(tab), tab.editor.text(), tab.doc.lang), 1500));
  }
  if (tab.previewTab) schedulePreview(tab.previewTab);
  scheduleStatus();
}

let statusTimer = 0;
function scheduleStatus() { cancelAnimationFrame(statusTimer); statusTimer = requestAnimationFrame(() => { renderStatus(); renderToolbarState(); }); }

let symCurrent = null;
function cursorMoved(tab) {
  if (tab !== activeTab()) return;
  scheduleStatus();
  intel.scheduleContext(tab);
  right.caretMoved(tab);
  if (settings().rightTab === 'symbols' && settings().showRightPanel) {
    const cur = intel.symbolAt(tab, tab.editor.cursor().line);
    const key = cur ? `${cur.name}:${cur.line}` : '';
    if (key !== symCurrent) { symCurrent = key; markCurrentSymbol(cur); }
  }
}

function markCurrentSymbol(cur) {
  const body = root.querySelector('#right-panel .right-body');
  if (!body) return;
  for (const el of body.querySelectorAll('.sym-row.active')) el.classList.remove('active');
  if (!cur) return;
  const el = body.querySelector(`.sym-row[data-sym-line="${cur.line}"][data-sym-name="${CSS.escape(cur.name)}"]`);
  if (el) { el.classList.add('active'); el.scrollIntoView({ block: 'nearest' }); }
}

function documentSaved(tab) {
  rememberRecent(tab);
  if (tab.kind === 'text') projects.indexText(indexKey(tab), tab.editor.text(), tab.doc.lang).then(() => intel.refreshColors(tab));
  if (tab.doc.path && projects.inProject(tab.doc.path)) projects.refreshFiles();
}

function documentClosed(tab) {
  const key = indexKey(tab);
  if (tab.kind === 'text' && key && !projects.inProject(key) && !key.startsWith(`${SAMPLE_ROOT}/`)) core('indexRemove', { path: key }).catch(() => {});
  if (tab.previewOf) tab.previewOf.previewTab = null;
  saveSession();
  renderRightSoon();
}

function rememberRecent(tab) {
  const d = tab?.doc;
  if (!d?.path) return;
  state.recent = addRecent(state.recent, { path: d.path, title: d.name, kind: 'file', size: d.size, at: Date.now() }, 20);
  saveJson(RECENT_KEY, state.recent);
}

function saveSession() {
  const files = docs.tabs.filter((x) => x.kind === 'text' && x.doc.path).map((x) => ({ path: x.doc.path, active: x.id === docs.activeId }));
  saveJson(SESSION_KEY, { files, project: projects.current?.id ?? null, at: Date.now() });
}

// ───────────────────────── opening

async function openFileDialog() {
  try {
    if (desktop) {
      const paths = await native.chooseAnyFiles(settings().lastDirectory, true);
      let last = null;
      for (const path of paths) last = await openFile(path);
      if (paths[0]) updateSettings({ lastDirectory: dirName(paths[0]) }, { quiet: true });
      return last;
    }
    const picked = await native.pickOpenWeb(true);
    let last = null;
    for (const { file, handle } of picked) last = await withProgress('progress.open', file.name, () => docs.openWebFile(file, handle), { delay: 200 });
    for (const tab of docs.tabs) if (tab.kind === 'text' && !tab.indexedOnce) { tab.indexedOnce = true; projects.indexText(indexKey(tab), tab.editor.text(), tab.doc.lang); }
    return last;
  } catch (error) { showError('error.open', error); return null; }
}

async function openFile(path, options = {}) {
  try {
    const tab = await withProgress('progress.open', baseName(path), () => docs.openPath(path, options), { delay: 250 });
    if (tab) {
      rememberRecent(tab);
      if (tab.kind === 'text' && !tab.indexedOnce) { tab.indexedOnce = true; projects.indexText(indexKey(tab), tab.editor.text(), tab.doc.lang); }
    }
    return tab;
  } catch (error) { showError('error.open', error, path); return null; }
}

/** Opens a file the symbol database knows (results, references, relations, the context window) at a place. */
async function openIndexed(path, at = {}) {
  const want = String(path).replace(/\\/g, '/').toLowerCase();
  let tab = docs.tabs.find((x) => x.kind === 'text' && indexKey(x)?.toLowerCase() === want);
  if (!tab) {
    if (want.startsWith(`${SAMPLE_ROOT}/`)) tab = await openSample(SAMPLES.find((s) => samplePath(s).toLowerCase() === want)?.id, { index: false });
    else if (!desktop) {
      const handle = projects.webFile(path);
      if (handle) { const file = await handle.getFile(); tab = await docs.openWebFile(file, handle); if (tab) tab.doc.indexKey = path; }
    } else tab = await openFile(path);
  } else docs.activate(tab.id);
  if (!tab) { notify('warning', t('open.cannot', { path })); return null; }
  if (tab.kind === 'text') {
    const go = () => { if (at.from != null && at.from <= tab.editor.length()) tab.editor.select(at.from, at.from + (at.len ?? 0)); else if (at.line) tab.editor.gotoLine(at.line, at.col ?? 1, at.len ?? 0); };
    go();
    requestAnimationFrame(go);
  }
  return tab;
}

async function openRecent(entry) {
  if (!desktop) { notify('info', t('recent.webReopen')); return openFileDialog(); }
  if (entry.kind === 'project') return projects.open(entry.path).catch((e) => showError('error.project', e));
  return openFile(entry.path);
}

function forgetRecent(path) { state.recent = removeRecent(state.recent, path); saveJson(RECENT_KEY, state.recent); renderStartPage(); }
function clearRecentAll() { state.recent = []; saveJson(RECENT_KEY, []); notify('success', t('notice.recentCleared')); renderStartPage(); }

/** A sample file (start page): all samples go into the index as "samples/…", the chosen one opens. */
async function openSample(id, { index = true } = {}) {
  try {
    const sample = SAMPLES.find((x) => x.id === id) ?? SAMPLES[0];
    if (index) await core('indexFiles', { files: SAMPLES.map((s) => ({ path: samplePath(s), text: s.text })) });
    await projects.refreshFiles();
    const open = docs.tabs.find((x) => x.doc.indexKey === samplePath(sample));
    if (open) { docs.activate(open.id); return open; }
    const tab = await docs.openText(sample.text, sample.file);
    tab.doc.indexKey = samplePath(sample);
    intel.refreshColors(tab);
    return tab;
  } catch (error) { showError('error.open', error, id); return null; }
}

async function newFile(lang = 'plaintext') {
  try { return await docs.newDocument({ lang }); } catch (error) { showError('error.open', error); return null; }
}

async function newFileOfLanguage() {
  const item = await openSuggest({ placeholder: t('lang.choose'), icon: 'languageMenu', items: (q) => state.languages.map((l) => ({ id: l.id, label: l.name, icon: langIcon(l.id), kbd: l.exts.slice(0, 3).map((e) => `.${e}`).join(' '), positions: fuzzy(q, l.name) })).filter((x) => x.positions) });
  if (item) return newFile(item.id);
  return null;
}

// ───────────────────────── projects

// ───────────────────────── passwords, encryption

async function askForm(params) { const r = await popups.open('form', params); return r?.values ?? null; }

async function askPassword({ name, retry = false, confirm = false }) {
  const fields = [{ key: 'password', type: 'password', label: t('crypt.password'), icon: 'password' }];
  if (confirm) fields.push({ key: 'again', type: 'password', label: t('crypt.again'), icon: 'passwordAgain' });
  for (;;) {
    const cryptGlyph = confirm
      ? 'encrypt' : 'decrypt';
    const v = await askForm({ title: t(confirm ? 'crypt.encryptTitle' : 'crypt.openTitle'), icon: cryptGlyph, message: retry ? t('crypt.wrong', { name }) : t(confirm ? 'crypt.encryptMessage' : 'crypt.openMessage', { name }), fields, okLabel: t(confirm ? 'crypt.encrypt' : 'crypt.decryptOk'), okIcon: cryptGlyph });
    if (!v) return null;
    if (!v.password) { notify('warning', t('crypt.empty')); continue; }
    if (confirm && v.password !== v.again) { notify('warning', t('crypt.mismatch')); continue; }
    return v.password;
  }
}

/** Encrypts the document (it is saved encrypted from now on; UltraEdit "Encrypt file"). */
async function encryptDocument({ change = false } = {}) {
  const tab = activeTab();
  const password = await askPassword({ name: tab.doc.name, confirm: true });
  if (!password) return false;
  tab.doc.encrypted = { password };
  tab.doc.modified = true;
  scheduleStructure();
  const ok = await docs.save(tab);
  if (ok) notify('success', t(change ? 'crypt.changed' : 'crypt.encrypted', { name: tab.doc.name }));
  return ok;
}

/** Saves the document as plain text again (UltraEdit "Decrypt file"). */
async function decryptDocument() {
  const tab = activeTab();
  const choice = await ask({ kind: 'decrypt', icon: 'decrypt', title: t('crypt.decrypt'), message: t('crypt.decryptAsk', { name: tab.doc.name }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'ok', label: t('crypt.decryptOk'), icon: 'decrypt', primary: true }] });
  if (choice !== 'ok') return false;
  const keep = tab.doc.encrypted;
  tab.doc.encrypted = null;
  tab.doc.modified = true;
  const ok = await docs.save(tab);
  if (!ok) tab.doc.encrypted = keep; else notify('success', t('crypt.decrypted', { name: tab.doc.name }));
  scheduleStructure();
  return ok;
}

// ───────────────────────── compare with the saved version, the backup

async function compareWithSaved() {
  const tab = activeTab();
  const saved = await docs.openText(tab.doc.savedDoc?.toString() ?? '', `${tab.doc.name} (${t('compare.savedName')})`, { lang: tab.doc.lang, readonly: true });
  return openCompare(saved, tab, {});
}

async function compareWithBackup() {
  const tab = activeTab();
  const bak = `${tab.doc.path}.bak`;
  const [exists] = await native.pathsExist([bak]);
  if (!exists) { notify('warning', t('compare.noBackup', { name: baseName(bak) })); return null; }
  const left = await docs.openPath(bak, { readonly: true, activate: false });
  if (!left) return null;
  return openCompare(left, tab, {});
}

// ───────────────────────── the user's languages

function useUserLanguage(id) {
  const def = userLangs.defs().find((d) => d.id === id) ?? userLangs.defs().find((d) => userLangs.list().find((x) => x.id === id && x.langId === d.id));
  if (!def) throw new Error(t('ulang.missing'));
  if (isText()) setDocLanguage(def.id);
  return def.name;
}

/** A text file chosen by the user (desktop: a path; web: a picker): { name, text }. */
async function pickTextFile(exts = ['txt']) {
  if (desktop) {
    const [path] = await native.chooseAnyFiles(settings().lastDirectory, false);
    if (!path) return null;
    const bytes = fromBase64(await native.readBase64File(path));
    const d = await core('decode', { data: toBase64(bytes), encoding: 'auto', fallback: settings().fallbackEncoding });
    return { name: baseName(path), path, text: d.text, bytes };
  }
  const [file] = await native.pickWithInput(exts.map((e) => `.${e}`).join(','), false);
  if (!file) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const d = await core('decode', { data: toBase64(bytes), encoding: 'auto', fallback: settings().fallbackEncoding });
  return { name: file.name, text: d.text, bytes };
}

/** A file from a path (desktop) as pickTextFile gives it. */
async function textFileAt(path) {
  const bytes = fromBase64(await native.readBase64File(path));
  const d = await core('decode', { data: toBase64(bytes), encoding: 'auto', fallback: settings().fallbackEncoding });
  return { name: baseName(path), path, text: d.text, bytes };
}

async function importWordfile({ path = null } = {}) {
  const f = path ? await textFileAt(path) : await pickTextFile(['uew', 'txt']);
  if (!f) return null;
  const r = userLangs.save(null, f.text);
  notify('success', t('ulang.saved', { names: r.names.join(', ') }));
  return r;
}

// ───────────────────────── Source Insight projects

/** Imports a Source Insight project (.siproj, .PR) or a file list as a project and indexes it. */
async function importSourceInsight({ path = null } = {}) {
  const f = path ? await textFileAt(path) : await pickTextFile(['siproj', 'pr', 'txt', 'lst']);
  if (!f) return null;
  const parsed = parseSiProject(f.name, f.bytes, f.path ? dirName(f.path) : '');
  if (!parsed.files.length && !parsed.root) { notify('warning', t('project.importEmpty', { name: f.name })); return null; }
  let handle = null;
  if (!desktop) {
    notify('info', t('project.importPickRoot', { root: parsed.root || parsed.name }));
    if (typeof globalThis.showDirectoryPicker !== 'function') return notify('warning', t('project.webNeedsChrome'));
    handle = await globalThis.showDirectoryPicker({ id: 'mysrc-project', mode: 'read' }).catch(() => null);
    if (!handle) return null;
  }
  const root = parsed.root || (parsed.files[0] ? dirName(parsed.files[0]) : '');
  const rel = (p) => (root && p.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? p.slice(root.length + 1) : p);
  const project = await projects.create({ name: parsed.name, roots: desktop ? [root] : [], handle, files: desktop ? parsed.files : parsed.files.map(rel), source: { kind: parsed.kind, file: f.path ?? f.name } });
  enterProject();
  notify('success', t('project.imported', { name: project.name, kind: t(`project.kind.${parsed.kind}`), n: parsed.files.length }));
  renderAll();
  return project;
}

/** Writes the project's file list (Source Insight "Add from list" format). */
async function exportFileList() {
  const text = fileListText(projects.files.map((f) => f.path));
  const name = `${projects.current?.name ?? 'project'}-files.txt`;
  if (desktop) {
    const path = await native.chooseSavePath(`${settings().lastDirectory ?? ''}/${name}`, ['txt']);
    if (!path) return false;
    await native.invoke('src_write', { path, text, encoding: 'utf-8', bom: false, eol: 'crlf', backup: false });
  } else {
    await native.saveFileWeb(new Blob([text], { type: 'text/plain' }), { name, handle: null, saveAs: true, mime: 'text/plain' });
  }
  notify('success', t('project.listSaved', { n: projects.files.length }));
  return true;
}

async function newProject() {
  try {
    if (desktop) {
      const dir = await native.chooseFolder(settings().lastDirectory);
      if (!dir) return;
      const name = await promptText({ title: t('project.name'), value: baseName(dir), glyph: 'nameField' });
      if (name == null) return;
      await projects.create({ name: name || baseName(dir), roots: [dir] });
    } else {
      if (typeof globalThis.showDirectoryPicker !== 'function') return notify('warning', t('project.webNeedsChrome'));
      const handle = await globalThis.showDirectoryPicker({ id: 'mysrc-project', mode: 'read' }).catch((e) => { if (e?.name === 'AbortError') return null; throw e; });
      if (!handle) return;
      await projects.create({ name: handle.name, handle });
    }
    enterProject();
  } catch (error) { showError('error.project', error); }
}

/** After a project is created or opened: the main window with the project in the explorer (not the start page). */
function enterProject() {
  rememberProject();
  state.showStart = false;
  if (!settings().showLeftPanel) updateSettings({ showLeftPanel: true }, { quiet: true });
  renderAll();
  if (desktop) appWindow.setFocus().catch(() => {});
}

function rememberProject() {
  const p = projects.current;
  if (!p) return;
  state.recentDirs = addRecent(state.recentDirs, { path: p.id, title: p.name, kind: 'project', at: Date.now() }, 20);
  saveJson(RECENT_DIRS_KEY, state.recentDirs);
}

// ───────────────────────── editing helpers

/** The range a text operation works on: the selected lines (whole lines), the selection, or the whole document. */
function opRange({ lines = false, whole = true } = {}) {
  const ed = activeEditor();
  const sel = ed.view.state.selection.main;
  if (sel.empty) return whole ? { from: 0, to: ed.length(), whole: true } : { from: sel.from, to: sel.to };
  if (!lines) return { from: sel.from, to: sel.to };
  const d = ed.doc();
  const a = d.lineAt(sel.from);
  const b = d.lineAt(sel.to > sel.from && d.lineAt(sel.to).from === sel.to ? sel.to - 1 : sel.to);
  return { from: a.from, to: b.to };
}

/** Runs a core text operation on the selection (or the whole document) as one undo step. */
async function textOp(op, options = {}, { lines = true } = {}) {
  const ed = activeEditor();
  if (!ed) return;
  const r = opRange({ lines });
  const text = ed.view.state.sliceDoc(r.from, r.to);
  try {
    const res = await core('textOp', { op, text, options: { tabSize: settings().tabSize, lang: activeDoc().lang, ...options } });
    if (res.text === text) { notify('info', t('textop.unchanged')); return; }
    ed.replaceRange(r.from, r.to, res.text, !r.whole);
    notify('success', t('textop.done', { name: t(`textop.${op}`) }));
  } catch (error) { notify('warning', `${t('error.textop')}: ${native.errorText(error)}`); }
}

/** Upper/lower case of the selection, or of the word at the caret (UltraEdit). */
function caseOp(op) {
  const ed = activeEditor();
  const sel = ed.view.state.selection.main;
  if (sel.empty) {
    const w = ed.wordAtCursor();
    if (!w) return;
    ed.view.dispatch({ selection: EditorSelection.single(w.from, w.to) });
  }
  return textOp(op, {}, { lines: false });
}

async function formatOp(kind) {
  const ed = activeEditor();
  const r = opRange();
  const text = ed.view.state.sliceDoc(r.from, r.to);
  try {
    const indent = settings().indentSize;
    const res = kind === 'jsonFormat' ? await core('formatJson', { text, indent }) : kind === 'jsonMinify' ? await core('formatJson', { text, minify: true }) : kind === 'jsonSort' ? await core('formatJson', { text, indent, sortKeys: true })
      : kind === 'xmlFormat' ? await core('formatXml', { text, indent }) : kind === 'xmlMinify' ? await core('formatXml', { text, minify: true }) : await core('reindent', { text, lang: activeDoc().lang, indent, useTabs: settings().useTabs });
    ed.replaceRange(r.from, r.to, res.text, !r.whole);
    notify('success', t('format.done'));
  } catch (error) { notify('warning', `${t('error.format')}: ${native.errorText(error)}`); }
}

function insertText(text) {
  const ed = activeEditor();
  if (!ed || activeDoc().readonly) return;
  ed.view.dispatch(ed.view.state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true });
  ed.focus();
}

/** A clip / template: $SELECTION$, $DATE$, $TIME$, $FILE$, $CURSOR$ (UltraEdit template variables). */
function insertSnippet(snippet, { from = null, to = null, tab = activeTab() } = {}) {
  const ed = tab?.editor;
  if (!ed) return;
  const view = ed.view;
  const sel = view.state.selection.main;
  const a = from ?? sel.from;
  const b = to ?? sel.to;
  const now = new Date();
  let text = String(snippet.text ?? '')
    .replace(/\$SELECTION\$/g, view.state.sliceDoc(sel.from, sel.to))
    .replace(/\$DATE\$/g, now.toLocaleDateString())
    .replace(/\$TIME\$/g, now.toLocaleTimeString())
    .replace(/\$FILE\$/g, tab.doc.name)
    .replace(/\$PATH\$/g, tab.doc.path ?? tab.doc.name);
  const cursor = text.indexOf('$CURSOR$');
  text = text.replace('$CURSOR$', '');
  view.dispatch({ changes: { from: a, to: b, insert: text }, selection: { anchor: a + (cursor >= 0 ? cursor : text.length) }, userEvent: 'input.paste', scrollIntoView: true });
  ed.focus();
}

function formatDate(date, pattern) {
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return pattern.replace(/yyyy|MM|dd|HH|mm|ss|yy/g, (k) => ({ yyyy: date.getFullYear(), yy: pad(date.getFullYear() % 100), MM: pad(date.getMonth() + 1), dd: pad(date.getDate()), HH: pad(date.getHours()), mm: pad(date.getMinutes()), ss: pad(date.getSeconds()) })[k]);
}

/** Carets on the lines above or below every caret (same column). */
function addCursor(dir) {
  const ed = activeEditor();
  const st = ed.view.state;
  const ranges = [...st.selection.ranges];
  for (const r of st.selection.ranges) {
    const line = st.doc.lineAt(r.head);
    const n = line.number + dir;
    if (n < 1 || n > st.doc.lines) continue;
    const target = st.doc.line(n);
    ranges.push(EditorSelection.cursor(Math.min(target.to, target.from + (r.head - line.from))));
  }
  ed.view.dispatch({ selection: EditorSelection.create(ranges, ranges.length - 1), scrollIntoView: true });
}

/** A caret at the end of every selected line (UltraEdit/VS Code: split the selection into lines). */
function splitSelectionLines() {
  const ed = activeEditor();
  const st = ed.view.state;
  const out = [];
  for (const r of st.selection.ranges) {
    const a = st.doc.lineAt(r.from).number;
    const b = st.doc.lineAt(r.to).number;
    for (let n = a; n <= b; n += 1) { const l = st.doc.line(n); out.push(EditorSelection.range(Math.max(l.from, r.from), Math.min(l.to, r.to))); }
  }
  if (out.length) ed.view.dispatch({ selection: EditorSelection.create(out) });
}

function joinLines() {
  const ed = activeEditor();
  const st = ed.view.state;
  const sel = st.selection.main;
  const a = st.doc.lineAt(sel.from);
  const b = sel.empty ? (a.number < st.doc.lines ? st.doc.line(a.number + 1) : a) : st.doc.lineAt(sel.to);
  if (a.number === b.number) return;
  const text = st.sliceDoc(a.from, b.to).split('\n').map((l, i) => (i ? l.trim() : l.trimEnd())).join(' ');
  ed.replaceRange(a.from, b.to, text);
}

function cmd(command) { return () => { const ed = activeEditor(); if (ed) { command(ed.view); ed.focus(); } }; }

// ───────────────────────── hex mode, compare, preview

async function toggleHexMode() {
  const tab = activeTab();
  if (tab?.kind !== 'text') return;
  const body = tab.pane.querySelector('.doc-body');
  if (!tab.hexMode) {
    const r = await core('encode', { text: tab.editor.text().replace(/\n/g, EOL_TEXT[tab.doc.eol] ?? '\n'), encoding: tab.doc.encoding, bom: tab.doc.bom });
    const bytes = fromBase64(r.data);
    tab.hexStart = bytes;
    const host = document.createElement('div');
    host.className = 'hx-host';
    body.append(host);
    body.querySelector('.ed-main').hidden = true;
    body.querySelector('.ed-twin')?.setAttribute('hidden', '');
    tab.hexMode = true;
    tab.hex = createHexView(host, { bytes, readonly: tab.doc.readonly, insert: () => !settings().overwrite, onCaret: () => scheduleStatus(), onChange: () => { tab.doc.modified = true; scheduleStructure(); }, contextMenu: (e) => showMenu(menuItems(['hexMode', '-', 'undo', 'redo']), anchorAt(e)) });
    tab.hex.focus();
  } else {
    const bytes = tab.hex.bytes;
    const changed = bytes.length !== tab.hexStart.length || bytes.some((b, i) => b !== tab.hexStart[i]);
    if (changed) {
      const d = await core('decode', { data: toBase64(bytes), encoding: tab.doc.encoding, fallback: settings().fallbackEncoding });
      tab.editor.setText(d.text.replace(/\r\n?/g, '\n'), { userEvent: 'input.hex' });
      if (d.lossy) notify('warning', t('hex.lossy', { encoding: tab.doc.encoding }));
    }
    tab.hex.destroy();
    tab.hex = null;
    body.querySelector('.hx-host')?.remove();
    body.querySelector('.ed-main').hidden = false;
    body.querySelector('.ed-twin')?.removeAttribute('hidden');
    tab.hexMode = false;
    tab.doc.modified = docs.modifiedOf(tab);
    tab.editor.measure();
    tab.editor.focus();
  }
  scheduleStructure();
}

function mountHexTab(tab) {
  const host = document.createElement('div');
  host.className = 'hx-host';
  tab.pane.querySelector('.doc-body').innerHTML = '';
  tab.pane.querySelector('.doc-body').append(host);
  tab.hex = createHexView(host, { bytes: tab.doc.bytes, readonly: tab.doc.readonly, insert: () => !settings().overwrite, onCaret: () => scheduleStatus(), onChange: (b) => { tab.doc.bytes = b; tab.doc.modified = true; scheduleStructure(); } });
}

async function saveHexTab(tab, { as = false } = {}) {
  const doc = tab.doc;
  try {
    if (desktop) {
      let path = doc.path;
      if (!path || as) { path = await native.chooseSavePath(doc.path ?? doc.name, ['all', 'bin']); if (!path) return false; }
      const r = await native.invoke('src_write_bytes', { path, data: toBase64(tab.hex.bytes), backup: settings().backupOnSave });
      Object.assign(doc, { path, name: baseName(path), size: r.size, mtime: r.mtime });
    } else {
      const saved = await native.saveFileWeb(new Blob([tab.hex.bytes]), { name: doc.name, handle: doc.handle, saveAs: as || !doc.handle, mime: 'application/octet-stream' });
      if (!saved) return false;
      Object.assign(doc, { name: saved.name ?? doc.name, handle: saved.handle ?? doc.handle });
    }
    doc.modified = false;
    notify('success', t('notice.saved', { name: doc.name }));
    scheduleStructure();
    return true;
  } catch (error) { showError('error.save', error); return false; }
}

/** Compare two text tabs (or a tab and a file) side by side. */
async function openCompare(a, b, options = {}) {
  const side = (tab) => ({ name: tab.doc.name, text: tab.editor.text(), lang: tab.doc.lang, tabId: tab.id, readonly: tab.doc.readonly });
  return docs.openCompare(a.text != null ? a : side(a), b.text != null ? b : side(b), options);
}

async function mountCompareTab(tab) {
  const body = tab.pane.querySelector('.doc-body');
  body.innerHTML = '<div class="cmp-host"></div>';
  const s = settings();
  tab.merge = await createCompareView(body.querySelector('.cmp-host'), tab.left, tab.right, { collapse: tab.options.collapse ?? false, wrap: s.wordWrap, onChange: () => { tab.compareDirty = true; } });
  const stats = await core('diff', { a: tab.left.text, b: tab.right.text, ignoreCase: s.compareIgnoreCase, ignoreSpace: s.compareIgnoreSpace }).catch(() => null);
  tab.stats = stats;
  notify(stats?.equal ? 'success' : 'info', stats?.equal ? t('compare.equal') : t('compare.found', { n: stats?.hunks.length ?? tab.merge.chunks().length, added: stats?.added ?? 0, removed: stats?.removed ?? 0 }));
  renderDocBar();
}

function stepDiff(step) {
  const tab = activeTab();
  if (tab?.kind !== 'compare' || !tab.merge) return;
  const r = step > 0 ? tab.merge.next() : tab.merge.prev();
  if (!r) notify('info', t('compare.equal'));
  renderDocBar();
}

/** Writes one side of a compare back into its tab. */
function applyCompareSide(side) {
  const tab = activeTab();
  if (tab?.kind !== 'compare') return;
  const info = side === 'a' ? tab.left : tab.right;
  const target = docs.tabs.find((x) => x.id === info.tabId);
  if (!target) return notify('warning', t('compare.noTab'));
  target.editor.setText(tab.merge.texts()[side]);
  notify('success', t('compare.applied', { name: target.doc.name }));
}

function openPreview() {
  const tab = activeTab();
  if (tab?.kind !== 'text') return;
  if (!['html', 'markdown', 'xml', 'plaintext'].includes(tab.doc.lang) && !/\.(html?|md|markdown|svg)$/i.test(tab.doc.name)) notify('info', t('preview.asText'));
  const pv = docs.openPreview(tab);
  tab.previewTab = pv;
  pv.previewOf = tab;
}

async function previewHtml(source) {
  const text = source.editor.text();
  const lang = source.doc.lang;
  if (lang === 'markdown' || /\.(md|markdown)$/i.test(source.doc.name)) {
    const [{ marked }, { default: DOMPurify }] = await Promise.all([import('marked'), import('dompurify')]);
    const body = DOMPurify.sanitize(marked.parse(text, { gfm: true }));
    return `<!doctype html><html><head><meta charset="utf-8"><style>body{font:15px/1.6 system-ui,sans-serif;max-width:900px;margin:24px auto;padding:0 20px;color:#222}pre,code{font-family:Consolas,monospace;background:#f4f4f4}pre{padding:10px;overflow:auto}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}img{max-width:100%}</style></head><body>${body}</body></html>`;
  }
  if (lang === 'html' || lang === 'xml' || /\.(html?|svg)$/i.test(source.doc.name)) return text;
  return `<!doctype html><pre style="white-space:pre-wrap;font:13px Consolas,monospace">${h(text)}</pre>`;
}

function mountPreviewTab(tab) {
  const body = tab.pane.querySelector('.doc-body');
  body.innerHTML = '<iframe class="preview-frame" sandbox="allow-scripts allow-popups" title="preview"></iframe>';
  schedulePreview(tab, 0);
}

const previewTimers = new Map();
function schedulePreview(tab, delay = 400) {
  clearTimeout(previewTimers.get(tab.id));
  previewTimers.set(tab.id, setTimeout(async () => {
    if (!tab.source || !docs.tabs.includes(tab.source)) return;
    const frame = tab.pane?.querySelector('.preview-frame');
    if (frame) frame.srcdoc = await previewHtml(tab.source);
  }, delay));
}

// ───────────────────────── split view

function toggleSplit() {
  const tab = activeTab();
  if (tab?.kind !== 'text') return;
  const body = tab.pane.querySelector('.doc-body');
  if (tab.split) {
    tab.editor.closeTwin();
    body.querySelector('.ed-twin')?.remove();
    body.querySelector('.ed-split-bar')?.remove();
    body.classList.remove('split');
    tab.split = false;
  } else {
    const bar = document.createElement('div');
    bar.className = 'ed-split-bar';
    const host = document.createElement('div');
    host.className = 'ed-host ed-twin';
    body.append(bar, host);
    body.classList.add('split');
    tab.editor.openTwin(host);
    tab.split = true;
  }
  tab.editor.measure();
  renderDocBar();
  renderToolbarState();
}

// ───────────────────────── search results, references

function showResults(r) {
  bottom.setResults(r);
  showBottomTab('results');
}

async function showReferences(name) {
  try {
    const r = await intel.references(activeTab(), name);
    if (!r) return notify('info', t('nav.noWord'));
    showResults({ ...r, icon: 'references' });
    const tab = activeTab();
    if (tab?.kind === 'text') {
      const mine = r.files.find((f) => f.path === indexKey(tab));
      if (mine) tab.editor.setMarks(mine.matches.map((m) => { const p = tab.editor.posOf(m.line, m.col + 1); return { from: p, to: p + m.len }; }));
    }
  } catch (error) { showError('error.references', error); }
}

// ───────────────────────── export, print

async function documentHtml(tab, { forPrint = false } = {}) {
  const text = tab.editor.text();
  const lines = await highlightLines(text, tab.doc.lang, { tabSize: settings().tabSize });
  const palette = PALETTES[settings().syntaxPalette]?.light ?? PALETTES.default.light;
  const vars = Object.entries(palette).filter(([k]) => !/Weight|Style$/.test(k)).map(([k, v]) => `--syn-${k}:${v}`).join(';');
  const css = highlightStyle.module?.getRules?.() ?? '';
  const numbers = settings().printLineNumbers;
  const wrap = settings().printWrap;
  const body = lines.map((l, i) => `<div class="ln">${numbers ? `<span class="no">${i + 1}</span>` : ''}<span class="code">${l || ' '}</span></div>`).join('');
  const title = h(tab.doc.name);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>
    :root{${vars};--syn-function-weight:${palette.functionWeight ?? 600};--syn-keyword-weight:${palette.keywordWeight ?? 600};--syn-comment-style:${palette.commentStyle ?? 'italic'}}
    @page { size: A4; margin: 14mm 12mm; } body { font: 9pt/1.4 "Cascadia Mono", Consolas, "D2Coding", monospace; color: #111; margin: 0; }
    h1 { font: 600 11pt "Segoe UI", sans-serif; margin: 0 0 4pt; } p.meta { font: 8pt "Segoe UI", sans-serif; color: #666; margin: 0 0 8pt; }
    .ln { display: flex; ${wrap ? 'white-space: pre-wrap; word-break: break-all;' : 'white-space: pre;'} tab-size: ${settings().tabSize}; }
    .no { flex: none; width: 4.2em; color: #999; text-align: right; padding-right: 1em; user-select: none; } .code { flex: 1; min-width: 0; }
    ${css}
  </style></head><body>${forPrint ? `<h1>${title}</h1><p class="meta">${h(`${tab.doc.path ?? ''} · ${new Date().toLocaleString()} · ${APP_NAME} v${VERSION}`)}</p>` : ''}<div class="src">${body}</div></body></html>`;
}

async function exportHtml() {
  const tab = activeTab();
  if (tab?.kind !== 'text') return;
  try {
    const html = await documentHtml(tab);
    const name = `${tab.doc.name}.html`;
    if (desktop) { const path = await native.chooseSavePath(name, ['html', 'all']); if (!path) return; await native.writeTextFile(path, html, ''); notify('success', t('notice.exported', { name: baseName(path) })); }
    else await native.saveFileWeb(new Blob([html], { type: 'text/html' }), { name, saveAs: true, mime: 'text/html' });
  } catch (error) { showError('error.export', error); }
}

let printJobHtml = null;
let printJobName = '';
let printing = false;
async function printSource() {
  try {
    const tab = activeTab();
    if (tab?.kind !== 'text') return;
    printJobHtml = await documentHtml(tab, { forPrint: true });
    printJobName = tab.doc.name;
    await popups.open('print', { title: printJobName });
  } catch (error) { showError('error.print', error); }
}

async function printHelpDoc({ doc, lang }) {
  try {
    const url = docUrl(DOC_KINDS[doc] ? doc : 'guide', lang === 'en' ? 'en' : 'ko');
    if (!url) return;
    const absolute = new URL(url, location.href).href;
    const page = await (await fetch(absolute)).text();
    printJobHtml = printableHelpPage(page, absolute);
    printJobName = (/<title>([^<]*)<\/title>/i.exec(page)?.[1] ?? docLabel?.(doc) ?? doc).trim();
    await popups.open('print', { title: printJobName });
  } catch (error) { showError('error.print', error); }
}
async function sendPrintContent() {
  const printers = await native.listPrinters().catch(() => ({ printers: [], defaultPrinter: '', filePrinters: [] }));
  popups.post('print', { type: 'print-content', html: printJobHtml ?? '<p></p>', printers });
}
/**
 * The print window's buttons: "Print" sends the pages straight to the chosen printer (no second dialog), a file
 * printer (PDF, XPS) or "Save as PDF" asks for the file, "System dialog" opens the OS dialog.
 */
async function runPrint(job) {
  if (printing) return;
  printing = true;
  try {
    const body = printJobHtml ?? '<p></p>';
    const html = body.includes('</head>') ? body.replace('</head>', `${job.css ?? ''}</head>`) : `${job.css ?? ''}${body}`;
    const printers = await native.listPrinters().catch(() => ({ printers: [], defaultPrinter: '', filePrinters: [] }));
    let mode = job.mode ?? 'direct';
    if (!desktop) mode = 'dialog';
    else if (mode === 'direct' && (!printers.printers.length || !job.printer)) mode = 'dialog';
    else if (mode === 'direct' && ((printers.filePrinters ?? []).includes(job.printer) || /pdf|xps/i.test(job.printer))) mode = 'pdf';
    if (mode === 'pdf') {
      const path = await native.chooseSavePath(`${String(printJobName || 'source').replace(/[\\/:*?"<>|]+/g, '_')}.pdf`, ['pdf']);
      if (!path) { popups.post('print', { type: 'print-done', ok: false, error: t('common.cancel'), keep: true }); return; }
      await printToPdfFile({ html, path, widthMm: job.widthMm, heightMm: job.heightMm });
      notify('success', t('notice.exported', { name: baseName(path) }));
    } else if (mode === 'dialog') {
      await printDocument({ html });
    } else {
      await printDirect({ html, printer: job.printer, copies: job.copies, widthMm: job.widthMm, heightMm: job.heightMm, pageRanges: job.pageRanges });
      notify('success', t('print.sent', { printer: job.printer }));
    }
    popups.post('print', { type: 'print-done', ok: true });
  } catch (error) {
    popups.post('print', { type: 'print-done', ok: false, error: native.errorText(error), keep: true });
    showError('error.print', error);
  } finally { printing = false; }
}

// ───────────────────────── keystroke macros (UltraEdit)

const recorder = createRecorder();
let playing = false;
let lastMacro = [];

function toggleRecording() {
  if (recorder.recording) {
    lastMacro = recorder.stop();
    const n = describeSteps(lastMacro);
    notify('success', t('macro.recorded', { keys: n.key, texts: n.text, commands: n.command }));
  } else {
    recorder.start();
    notify('info', t('macro.recording'));
  }
  renderToolbarState();
  renderStatus();
}

/** Plays steps into the active editor: text as if typed, keys through the editor's key bindings, commands as chosen. */
async function playSteps(steps) {
  const ed = activeEditor();
  if (!ed || !steps?.length) return false;
  playing = true;
  try {
    for (const step of steps) {
      const view = activeEditor()?.view;
      if (!view) break;
      if (step.type === 'text') view.dispatch(view.state.replaceSelection(step.text), { userEvent: 'input.type', scrollIntoView: true });
      else if (step.type === 'key') {
        const event = new KeyboardEvent('keydown', { key: step.key, code: step.code ?? '', ctrlKey: step.ctrl, metaKey: step.meta, altKey: step.alt, shiftKey: step.shift, bubbles: true, cancelable: true });
        const mod = step.ctrl || step.meta;
        const appShortcut = mod && SHORTCUTS.find(([k, shift, alt]) => k === step.key.toLowerCase() && shift === step.shift && alt === step.alt);
        if (appShortcut) await run(appShortcut[3]);
        else if (!runScopeHandlers(view, event, 'editor') && step.key === 'Enter') view.dispatch(view.state.replaceSelection('\n'));
      } else if (step.type === 'command') await run(step.id);
    }
  } finally { playing = false; }
  return true;
}

async function playMacro(steps = lastMacro, times = 1) {
  if (recorder.recording) toggleRecording();
  if (!steps?.length) { notify('warning', t('macro.empty')); return; }
  const ed = activeEditor();
  if (!ed) return;
  if (times === Infinity) {
    // until the end of the document (the caret stops moving forward)
    let n = 0;
    for (; n < 100000; n += 1) {
      const before = ed.cursor().pos;
      await playSteps(steps);
      const after = ed.cursor().pos;
      if (after <= before || after >= ed.length()) { n += 1; break; }
    }
    notify('success', t('macro.played', { n }));
    return;
  }
  for (let i = 0; i < times; i += 1) await playSteps(steps);
  if (times > 1) notify('success', t('macro.played', { n: times }));
}

async function repeatMacro() {
  if (!lastMacro.length) { notify('warning', t('macro.empty')); return; }
  const r = await popups.open('form', { title: t('macro.repeat'), icon: 'repeat', fields: [
    { key: 'mode', type: 'segmented', label: t('macro.repeatMode'), value: 'count', options: [['count', t('macro.times')], ['end', t('macro.untilEnd')]] },
    { key: 'count', type: 'text', label: t('macro.count'), value: '10', icon: 'macroCount', when: { mode: ['count'] } },
  ], okLabel: t('macro.play'), okIcon: 'play' });
  if (!r?.values) return;
  await playMacro(lastMacro, r.values.mode === 'end' ? Infinity : Math.max(1, Math.min(100000, Number.parseInt(r.values.count, 10) || 1)));
}

async function saveMacro() {
  if (!lastMacro.length) { notify('warning', t('macro.empty')); return; }
  const name = await promptText({ title: t('macro.save'), value: 'macro', glyph: 'macroSave' });
  if (!name) return;
  saveMacros(putMacro(loadMacros(), name, lastMacro));
  notify('success', t('notice.saved', { name }));
}

// ───────────────────────── the user's tools

async function runUserTool(toolId) {
  const tool = loadList(TOOLS_KEY).find((x) => x.id === toolId);
  if (!tool) return;
  return toolHost.ops.runUserTool({ id: tool.id });
}

async function userToolsMenu(anchor) {
  const list = loadList(TOOLS_KEY);
  const handlers = {};
  const items = list.map((x) => { handlers[`custom:tool:${x.id}`] = () => runUserTool(x.id); return { id: `custom:tool:${x.id}`, label: x.name, icon: 'terminal', disabled: !desktop }; });
  if (items.length) items.push({ separator: true });
  items.push({ id: 'usertools', label: t('tool.usertools'), icon: 'toolConfig' });
  return showMenu(items, anchor ?? anchorBelow(root.querySelector('[data-command="runTools"]') ?? root.querySelector('#toolbar')), 'context', { handlers, header: { icon: 'terminal', title: t('tool.runTools') } });
}

// ───────────────────────── commands

const toggle = (key) => updateSettings({ [key]: !settings()[key] });
const tool = (kind, params = {}) => () => openTool(kind, params);
const T = (op, glyph, extra = {}) => ({ icon: glyph, label: `textop.${op}`, enabled: writable, run: () => textOp(op, extra.options ?? {}, { lines: extra.lines ?? true }) });
const isCompare = () => activeTab()?.kind === 'compare';
const languageName = (id) => state.languages.find((l) => l.id === id)?.name ?? id ?? '';

const commands = {
  // file
  newFile: { icon: 'fileNew', label: 'action.newFile', key: 'Ctrl+N', run: () => newFile() },
  newOfLanguage: { icon: 'fileCode', label: 'action.newOfLanguage', key: 'Ctrl+Alt+N', run: () => newFileOfLanguage() },
  open: { icon: 'folderOpen', label: 'action.open', key: 'Ctrl+O', run: () => openFileDialog() },
  openReadonly: { icon: 'lock', label: 'action.openReadonly', hidden: !desktop, run: async () => { const [p] = await native.chooseAnyFiles(settings().lastDirectory, false); if (p) openFile(p, { readonly: true }); } },
  recentFiles: { icon: 'recent', label: 'action.recentFiles', run: () => popups.open('recent') },
  save: { icon: 'save', label: 'action.save', key: 'Ctrl+S', enabled: () => Boolean(activeTab()) && ['text', 'hex'].includes(activeTab().kind), run: () => docs.save() },
  saveAs: { icon: 'saveAs', label: 'action.saveAs', key: 'Ctrl+Shift+S', enabled: () => ['text', 'hex'].includes(activeTab()?.kind), run: () => docs.save(activeTab(), { as: true }) },
  saveAll: { icon: 'saveAll', label: 'action.saveAll', key: 'Ctrl+Alt+S', enabled: () => docs.tabs.some((x) => x.doc.modified), run: () => docs.saveAll() },
  reload: { icon: 'reload', label: 'action.reload', hidden: !desktop, enabled: () => isText() && Boolean(activeDoc().path), run: () => docs.reload() },
  close: { icon: 'closeTab', label: 'action.close', key: 'Ctrl+W', enabled: () => Boolean(activeTab()), run: () => docs.close() },
  closeAll: { icon: 'closeAll', label: 'action.closeAll', enabled: () => docs.tabs.length > 0, run: () => docs.closeAll() },
  closeOthers: { icon: 'closeOthers', label: 'tab.closeOthers', enabled: () => docs.tabs.length > 1, run: () => docs.closeAll({ except: activeTab() }) },
  exportHtml: { icon: 'htmlFile', label: 'action.exportHtml', enabled: isText, run: () => exportHtml() },
  // remote files and consoles (UltraEdit FTP / SFTP / SSH / Telnet)
  remote: { icon: 'remote', label: 'tool.remote', key: 'Ctrl+Alt+F', run: tool('remote') },
  remoteSave: { icon: 'remoteSave', label: 'remote.saveAs', enabled: isText, run: () => openTool('remote', { upload: true }) },
  console: { icon: 'console', label: 'tool.console', key: 'Ctrl+Alt+T', run: () => (remote.consoles.length ? showBottomTab('console') : openTool('remote', { console: true })) },
  // encryption (UltraEdit "Encrypt file / Decrypt file")
  encryptFile: { icon: 'encrypt', label: 'crypt.encrypt', enabled: () => isText() && !activeDoc().encrypted, run: () => encryptDocument() },
  decryptFile: { icon: 'decrypt', label: 'crypt.decrypt', enabled: () => isText() && Boolean(activeDoc().encrypted), run: () => decryptDocument() },
  changePassword: { icon: 'key', label: 'crypt.changePassword', enabled: () => isText() && Boolean(activeDoc().encrypted), run: () => encryptDocument({ change: true }) },
  print: { icon: 'print', label: 'action.print', key: 'Ctrl+P', enabled: isText, run: () => printSource() },
  revealSystem: { icon: 'revealFolder', label: 'file.revealSystem', hidden: !desktop, enabled: () => Boolean(activeDoc()?.path), run: () => native.openExternal(dirName(activeDoc().path)) },
  copyPath: { icon: 'copyPath', label: 'file.copyPath', enabled: () => Boolean(activeDoc()), run: () => copyText(activeDoc().path ?? activeDoc().name) },
  copyName: { icon: 'copyName', label: 'file.copyName', enabled: () => Boolean(activeDoc()), run: () => copyText(activeDoc().name) },
  startPage: { icon: 'home', label: 'action.startPage', checked: onStart, run: () => toggleStart() },
  exit: { icon: 'exit', label: 'action.exit', key: isMac ? 'Ctrl+Q' : 'Alt+F4', hidden: !desktop, run: () => requestExit() },
  // project
  projectNew: { icon: 'projectNew', label: 'project.new', run: () => newProject() },
  projectOpen: { icon: 'project', label: 'project.open', run: tool('project') },
  projectRebuild: { icon: 'rebuildIndex', label: 'project.rebuild', enabled: () => Boolean(projects.current) && !projects.indexing, run: () => projects.rebuild() },
  projectClose: { icon: 'projectClose', label: 'project.close', enabled: () => Boolean(projects.current), run: () => projects.close() },
  projectFiles: { icon: 'projectFiles', label: 'project.files', key: 'Ctrl+Shift+O', run: () => quickOpen() },
  symbolBrowse: { icon: 'symbolBrowse', label: 'tool.symbols', key: 'Ctrl+T', run: tool('symbols') },
  symbolInFile: { icon: 'symbolInFile', label: 'nav.symbolInFile', key: 'Ctrl+R', enabled: isText, run: () => symbolInFile() },
  sampleProject: { icon: 'samples', label: 'project.samples', run: () => openSample('c') },
  projectImportSI: { icon: 'siImport', label: 'project.importSI', run: () => importSourceInsight() },
  projectExportList: { icon: 'fileList', label: 'project.exportList', enabled: () => projects.files.length > 0, run: () => exportFileList() },
  // edit
  undo: { icon: 'undo', label: 'action.undo', key: 'Ctrl+Z', enabled: () => (isText() ? activeEditor().canUndo() : activeTab()?.hex?.canUndo() ?? false), run: () => (isText() ? activeEditor().undo() : activeTab()?.hex?.undo()) },
  redo: { icon: 'redo', label: 'action.redo', key: 'Ctrl+Y', enabled: () => (isText() ? activeEditor().canRedo() : activeTab()?.hex?.canRedo() ?? false), run: () => (isText() ? activeEditor().redo() : activeTab()?.hex?.redo()) },
  cut: { icon: 'cut', label: 'action.cut', key: 'Ctrl+X', enabled: writable, run: () => clipboardCut() },
  copy: { icon: 'copy', label: 'action.copy', key: 'Ctrl+C', enabled: isText, run: () => clipboardCopy() },
  copyAppend: { icon: 'copyAppend', label: 'action.copyAppend', enabled: hasSelection, run: () => clipboardCopy({ append: true }) },
  paste: { icon: 'paste', label: 'action.paste', key: 'Ctrl+V', enabled: writable, run: () => clipboardPaste() },
  pasteHistory: { icon: 'clipboardHistory', label: 'action.pasteHistory', key: 'Ctrl+Shift+V', enabled: () => writable() && state.clipboardRing.length > 0, run: () => pasteFromHistory() },
  selectAll: { icon: 'selectAll', label: 'action.selectAll', key: 'Ctrl+A', enabled: isText, run: () => { const ed = activeEditor(); ed.view.dispatch({ selection: EditorSelection.single(0, ed.length()) }); ed.focus(); } },
  selectLine: { icon: 'selectLine', label: 'edit.selectLine', key: 'Ctrl+L', enabled: isText, run: cmd(selectLine) },
  selectWord: { icon: 'selectWord', label: 'edit.selectWord', enabled: isText, run: () => { const ed = activeEditor(); const w = ed.wordAtCursor(); if (w) ed.select(w.from, w.to, { center: false }); } },
  expandSelection: { icon: 'selectBlock', label: 'edit.expandSelection', key: 'Ctrl+I', enabled: isText, run: cmd(selectParentSyntax) },
  selectNext: { icon: 'selectNext', label: 'edit.selectNext', key: 'Ctrl+D', enabled: isText, run: cmd(selectNextOccurrence) },
  selectAllMatches: { icon: 'selectAllMatches', label: 'edit.selectAllMatches', key: 'Ctrl+Shift+L', enabled: isText, run: cmd(selectSelectionMatches) },
  cursorAbove: { icon: 'arrowUp', label: 'edit.cursorAbove', key: 'Ctrl+Alt+Up', enabled: isText, run: () => addCursor(-1) },
  cursorBelow: { icon: 'arrowDown', label: 'edit.cursorBelow', key: 'Ctrl+Alt+Down', enabled: isText, run: () => addCursor(1) },
  splitLines: { icon: 'splitLines', label: 'edit.splitLines', key: 'Alt+Shift+I', enabled: isText, run: () => splitSelectionLines() },
  columnMode: { icon: 'columnMode', label: 'edit.columnMode', key: 'Alt+C', enabled: isText, checked: () => state.columnMode, run: () => { state.columnMode = !state.columnMode; notify('info', t(state.columnMode ? 'edit.columnOn' : 'edit.columnOff')); renderToolbarState(); renderStatus(); renderDocBar(); } },
  overwrite: { icon: 'overwrite', label: 'edit.overwrite', key: 'Insert', checked: () => settings().overwrite, run: () => { toggle('overwrite'); for (const tab of docs.tabs) tab.editor?.view.dispatch({}); } },
  readonly: { icon: 'lock', label: 'action.readonly', enabled: () => ['text', 'hex'].includes(activeTab()?.kind), checked: () => Boolean(activeDoc()?.readonly), run: () => { const d = activeDoc(); d.readonly = !d.readonly; activeTab().editor?.setReadonly(d.readonly); scheduleStructure(); } },
  duplicateLine: { icon: 'duplicate', label: 'edit.duplicateLine', key: 'Ctrl+Shift+D', enabled: writable, run: cmd(copyLineDown) },
  duplicateLineUp: { icon: 'duplicateLineUp', label: 'edit.duplicateLineUp', enabled: writable, run: cmd(copyLineUp) },
  deleteLine: { icon: 'deleteLine', label: 'edit.deleteLine', key: 'Ctrl+Shift+K', enabled: writable, run: cmd(deleteLine) },
  moveLineUp: { icon: 'moveUp', label: 'edit.moveLineUp', key: 'Alt+Up', enabled: writable, run: cmd(moveLineUp) },
  moveLineDown: { icon: 'moveDown', label: 'edit.moveLineDown', key: 'Alt+Down', enabled: writable, run: cmd(moveLineDown) },
  insertLineBelow: { icon: 'insert', label: 'edit.insertLine', key: 'Ctrl+Enter', enabled: writable, run: cmd(insertBlankLine) },
  joinLines: { icon: 'joinLines', label: 'textop.joinLines', key: 'Ctrl+Shift+J', enabled: writable, run: () => joinLines() },
  toggleComment: { icon: 'lineComment', label: 'edit.toggleComment', key: 'Ctrl+/', enabled: writable, run: cmd(toggleComment) },
  blockComment: { icon: 'blockComment', label: 'edit.blockComment', key: 'Shift+Alt+A', enabled: writable, run: cmd(toggleBlockComment) },
  addBlockComment: { icon: 'addBlockComment', label: 'edit.addBlockComment', enabled: writable, run: cmd(blockComment) },
  indent: { icon: 'indent', label: 'edit.indent', key: 'Ctrl+]', enabled: writable, run: cmd(indentMore) },
  outdent: { icon: 'outdent', label: 'edit.outdent', key: 'Ctrl+[', enabled: writable, run: cmd(indentLess) },
  autoIndent: { icon: 'autoIndent', label: 'edit.autoIndent', enabled: writable, run: cmd(indentSelection) },
  gotoBracket: { icon: 'brackets', label: 'edit.gotoBracket', key: 'Ctrl+B', enabled: isText, run: cmd(cursorMatchingBracket) },
  selectBracket: { icon: 'selectBracket', label: 'edit.selectBracket', key: 'Ctrl+Shift+B', enabled: isText, run: cmd(selectMatchingBracket) },
  fold: { icon: 'fold', label: 'edit.fold', key: 'Ctrl+Shift+[', enabled: isText, run: cmd(foldCode) },
  unfold: { icon: 'unfold', label: 'edit.unfold', key: 'Ctrl+Shift+]', enabled: isText, run: cmd(unfoldCode) },
  foldAll: { icon: 'collapseAll', label: 'edit.foldAll', key: 'Ctrl+Alt+[', enabled: isText, run: cmd(foldAll) },
  unfoldAll: { icon: 'expandAll', label: 'edit.unfoldAll', key: 'Ctrl+Alt+]', enabled: isText, run: cmd(unfoldAll) },
  complete: { icon: 'complete', label: 'edit.complete', key: 'Ctrl+Space', enabled: writable, run: cmd(startCompletion) },
  insertDateTime: { icon: 'clock', label: 'edit.insertDateTime', key: 'F7', enabled: writable, run: () => insertText(formatDate(new Date(), settings().dateTimeFormat)) },
  insertFile: { icon: 'importFile', label: 'edit.insertFile', enabled: writable, run: () => toolHost.ops.insertFile() },
  // format
  upper: { icon: 'caseUpper', label: 'textop.upper', key: 'Ctrl+U', enabled: writable, run: () => caseOp('upper') },
  lower: { icon: 'caseLower', label: 'textop.lower', key: 'Ctrl+Shift+U', enabled: writable, run: () => caseOp('lower') },
  ...Object.fromEntries(['title', 'sentence', 'invert', 'camel', 'pascal', 'snake', 'kebab', 'constant'].map((op) => [`case:${op}`, { icon: `case${op[0].toUpperCase()}${op.slice(1)}`, label: `textop.${op}`, enabled: writable, run: () => caseOp(op) }])),
  trimTrailing: T('trimTrailing', 'trimTrailing'), trimLeading: T('trimLeading', 'trimLeading'), trimBoth: T('trimBoth', 'trimBoth'),
  removeBlank: T('removeBlank', 'removeBlank'), collapseBlank: T('collapseBlank', 'collapseBlank'),
  tabsToSpaces: T('tabsToSpaces', 'tabsToSpaces'), spacesToTabs: T('spacesToTabs', 'spacesToTabs'), leadingSpacesToTabs: T('leadingSpacesToTabs', 'leadingTabs'),
  uniqueLines: T('uniqueLines', 'uniqueLines'), uniqueAdjacent: T('uniqueAdjacent', 'uniqueAdjacent'), duplicatesOnly: T('duplicatesOnly', 'duplicatesOnly'),
  sortAscQuick: { ...T('sortAsc', 'sortAsc'), label: 'textop.sortAsc' }, sortDescQuick: { ...T('sortDesc', 'sortDesc'), label: 'textop.sortDesc' },
  reverseLines: T('sortReverse', 'reverse'), shuffleLines: T('shuffle', 'shuffleLines', { options: { seed: Date.now() } }),
  numberLines: T('numberLines', 'numbering'), unnumberLines: T('unnumberLines', 'unnumberLines'), reverseChars: T('reverseChars', 'reverseChars'),
  wrapLines: { icon: 'wrapLines', label: 'textop.wrap', enabled: writable, run: async () => { const w = await promptText({ title: t('textop.wrapWidth'), value: String(settings().rulers?.[0] ?? 80), glyph: 'wrapLines' }); if (w) textOp('wrap', { width: Number(w) || 80 }); } },
  ...Object.fromEntries([['base64Encode', 'base64Encode'], ['base64Decode', 'base64Decode'], ['urlEncode', 'urlEncode'], ['urlDecode', 'urlDecode'], ['htmlEscape', 'htmlEscape'], ['htmlUnescape', 'htmlUnescape'], ['jsonEscape', 'jsonEscape'], ['jsonUnescape', 'jsonUnescape'],
    ['cEscape', 'cEscape'], ['cUnescape', 'cUnescape'], ['hexEncode', 'hexEncode'], ['hexDecode', 'hexDecode'], ['rot13', 'rot13'], ['toFullwidth', 'toFullwidth'], ['toHalfwidth', 'toHalfwidth'], ['toAsciiOnly', 'toAsciiOnly'],
    ['csvToTsv', 'csvToTsv'], ['tsvToCsv', 'tsvToCsv'], ['alignColumns', 'alignTextLeft']].map(([op, g]) => [`tx:${op}`, { icon: g, label: `textop.${op}`, enabled: writable, run: () => textOp(op, {}, { lines: !['base64Decode', 'urlDecode', 'hexDecode'].includes(op) && !op.endsWith('Escape') && !op.endsWith('Unescape') && !op.endsWith('Encode') }) }])),
  ...Object.fromEntries([['jsonFormat', 'jsonFormat'], ['jsonMinify', 'jsonMinify'], ['jsonSort', 'jsonSort'], ['xmlFormat', 'xmlFormat'], ['xmlMinify', 'xmlMinify'], ['reindent', 'reindent']].map(([k, g]) => [`fmt:${k}`, { icon: g, label: `format.${k}`, enabled: writable, run: () => formatOp(k) }])),
  ...Object.fromEntries(['crlf', 'lf', 'cr'].map((eol) => [`eol:${eol}`, { icon: `eol${eol[0].toUpperCase()}${eol.slice(1)}`, label: `eol.${eol}`, enabled: () => isText(), checked: () => activeDoc()?.eol === eol, run: () => { const d = activeDoc(); if (d.eol === eol) return; d.eol = eol; d.modified = true; activeEditor().refreshEol(); scheduleStructure(); notify('success', t('eol.converted', { eol: eol.toUpperCase() })); } }])),
  bom: { icon: 'bom', label: 'encoding.bom', enabled: () => isText() && /^utf-/.test(activeDoc().encoding), checked: () => Boolean(activeDoc()?.bom), run: () => { const d = activeDoc(); d.bom = !d.bom; d.modified = true; scheduleStructure(); } },
  // search
  find: { icon: 'search', label: 'tool.find', key: 'Ctrl+F', enabled: () => Boolean(activeTab()), run: () => openTool('find', { value: selectionForFind() }) },
  replace: { icon: 'replace', label: 'action.replace', key: 'Ctrl+H', enabled: writable, run: () => openTool('find', { replace: true, value: selectionForFind() }) },
  findNext: { icon: 'findNext', label: 'action.findNext', key: 'F3', enabled: () => isText(), run: () => toolHost.ops.findStep({ backwards: false }).then((r) => r && notify(r.found ? 'info' : 'warning', r.message)) },
  findPrev: { icon: 'findPrev', label: 'action.findPrev', key: 'Shift+F3', enabled: () => isText(), run: () => toolHost.ops.findStep({ backwards: true }).then((r) => r && notify(r.found ? 'info' : 'warning', r.message)) },
  findWordNext: { icon: 'findWordNext', label: 'action.findWordNext', key: 'Ctrl+F3', enabled: isText, run: () => toolHost.ops.findWord({ backwards: false }) },
  findWordPrev: { icon: 'findWordPrev', label: 'action.findWordPrev', key: 'Ctrl+Shift+F3', enabled: isText, run: () => toolHost.ops.findWord({ backwards: true }) },
  findInFiles: { icon: 'findInFiles', label: 'tool.findfiles', key: 'Ctrl+Shift+F', run: () => openTool('findfiles', { value: selectionForFind() }) },
  replaceInFiles: { icon: 'replaceInFiles', label: 'action.replaceInFiles', key: 'Ctrl+Shift+H', run: () => openTool('findfiles', { replace: true, value: selectionForFind() }) },
  clearMarks: { icon: 'clear', label: 'find.clearMarks', enabled: isText, run: () => activeEditor().setMarks([]) },
  goto: { icon: 'goto', label: 'tool.goto', key: 'Ctrl+G', enabled: () => isText() || activeTab()?.kind === 'hex', run: tool('goto') },
  bookmarkToggle: { icon: 'bookmarkAdd', label: 'bookmark.toggle', key: 'Ctrl+F2', enabled: isText, run: () => { activeEditor().toggleBookmark(); renderRightSoon(); } },
  bookmarkNext: { icon: 'bookmarkNext', label: 'bookmark.next', key: 'F2', enabled: isText, run: () => stepBookmark(1) },
  bookmarkPrev: { icon: 'bookmarkPrev', label: 'bookmark.prev', key: 'Shift+F2', enabled: isText, run: () => stepBookmark(-1) },
  bookmarksClear: { icon: 'bookmarkClear', label: 'bookmark.clear', key: 'Ctrl+Shift+F2', enabled: isText, run: () => { activeEditor().setBookmarks([]); renderRightSoon(); } },
  bookmarks: { icon: 'bookmark', label: 'panel.bookmarks', run: () => showRightTab('bookmarks') },
  // navigate (Source Insight)
  jumpDefinition: { icon: 'jumpDefinition', label: 'nav.jumpDefinition', key: 'F12', enabled: isText, run: () => intel.jump(activeTab()) },
  references: { icon: 'references', label: 'nav.references', key: 'Shift+F12', enabled: isText, run: () => showReferences() },
  callers: { icon: 'callers', label: 'relations.callers', enabled: isText, run: () => { right.setRelationMode('callers'); showRightTab('relations'); right.loadRelation(); } },
  callees: { icon: 'callees', label: 'relations.callees', enabled: isText, run: () => { right.setRelationMode('callees'); showRightTab('relations'); right.loadRelation(); } },
  classTree: { icon: 'classTree', label: 'relations.types', enabled: isText, run: () => { right.setRelationMode('types'); showRightTab('relations'); right.loadRelation(); } },
  navBack: { icon: 'navBack', label: 'nav.back', key: 'Alt+Left', enabled: () => intel.canBack, run: () => intel.back() },
  navForward: { icon: 'navForward', label: 'nav.forward', key: 'Alt+Right', enabled: () => intel.canForward, run: () => intel.forward() },
  smartRename: { icon: 'rename', label: 'tool.rename', key: 'Ctrl+Shift+R', enabled: isText, run: () => openTool('rename', { name: activeEditor()?.wordAtCursor()?.text ?? '' }) },
  contextWindow: { icon: 'contextWindow', label: 'bottom.context', checked: () => settings().showBottomPanel && settings().bottomTab === 'context', run: () => showBottomTab('context') },
  toggleContext: { icon: 'contextFollow', label: 'context.toggle', checked: () => settings().contextWindow, run: () => toggle('contextWindow') },
  symbolWindow: { icon: 'symbolWindow', label: 'panel.symbols', run: () => showRightTab('symbols') },
  relationWindow: { icon: 'relationWindow', label: 'panel.relations', key: 'Ctrl+Shift+E', run: () => { showRightTab('relations'); right.loadRelation(); } },
  // view
  wordWrap: { icon: 'wrapText', label: 'view.wordWrap', key: 'Alt+Z', checked: () => settings().wordWrap, run: () => toggle('wordWrap') },
  lineNumbers: { icon: 'lineNumbers', label: 'view.lineNumbers', checked: () => settings().lineNumbers, run: () => toggle('lineNumbers') },
  showWhitespace: { icon: 'whitespace', label: 'view.showWhitespace', key: 'Ctrl+Shift+8', checked: () => settings().showWhitespace, run: () => toggle('showWhitespace') },
  showLineEnds: { icon: 'eol', label: 'view.showLineEnds', checked: () => settings().showLineEnds, run: () => toggle('showLineEnds') },
  indentGuides: { icon: 'indentGuides', label: 'view.indentGuides', checked: () => settings().indentGuides, run: () => toggle('indentGuides') },
  highlightLine: { icon: 'highlightLine', label: 'view.highlightLine', checked: () => settings().highlightLine, run: () => toggle('highlightLine') },
  symbolColors: { icon: 'symbolColors', label: 'view.symbolColors', checked: () => settings().symbolColors, run: () => toggle('symbolColors') },
  folding: { icon: 'folding', label: 'view.folding', checked: () => settings().folding, run: () => toggle('folding') },
  spellcheck: { icon: 'spellcheck', label: 'view.spellcheck', checked: () => settings().spellcheck, run: () => toggle('spellcheck') },
  changeBar: { icon: 'changeBar', label: 'view.changeBar', checked: () => settings().changeBar !== false, run: () => toggle('changeBar') },
  minimap: { icon: 'minimap', label: 'view.minimap', checked: () => settings().minimap !== false, run: () => toggle('minimap') },
  overview: { icon: 'overview', label: 'view.overview', checked: () => Boolean(settings().overview), run: () => toggle('overview') },
  splitView: { icon: 'splitView', label: 'view.splitView', key: 'Ctrl+\\', enabled: isText, checked: () => Boolean(activeTab()?.split), run: () => toggleSplit() },
  hexMode: { icon: 'hexCode', label: 'view.hexMode', key: 'Ctrl+Shift+X', enabled: () => activeTab()?.kind === 'text', checked: () => Boolean(activeTab()?.hexMode), run: () => toggleHexMode() },
  preview: { icon: 'preview', label: 'view.preview', key: 'Ctrl+Shift+W', enabled: isText, run: () => openPreview() },
  ...Object.fromEntries(PALETTE_IDS.map((p) => [`palette:${p}`, { icon: syntaxPaletteIcon(p), label: `palette.${p}`, checked: () => settings().syntaxPalette === p, run: () => updateSettings({ syntaxPalette: p }) }])),
  ...Object.fromEntries([2, 3, 4, 8].map((n) => [`tab:${n}`, { icon: `tabSize${n}`, label: 'view.tabSizeN', labelArgs: { n }, checked: () => settings().tabSize === n, run: () => updateSettings({ tabSize: n, indentSize: n }) }])),
  useTabs: { icon: 'tabs', label: 'view.useTabs', checked: () => settings().useTabs, run: () => toggle('useTabs') },
  leftPanel: { icon: 'panelLeft', label: 'action.leftPanel', key: 'Ctrl+Shift+1', checked: () => settings().showLeftPanel, run: () => toggle('showLeftPanel') },
  rightPanel: { icon: 'panelRight', label: 'action.rightPanel', key: 'Ctrl+Shift+2', checked: () => settings().showRightPanel, run: () => toggle('showRightPanel') },
  bottomPanel: { icon: 'panelBottom', label: 'action.bottomPanel', key: 'Ctrl+J', checked: () => settings().showBottomPanel, run: () => toggle('showBottomPanel') },
  statusBar: { icon: 'statusBar', label: 'action.statusBar', checked: () => settings().showStatusBar, run: () => toggle('showStatusBar') },
  ...Object.fromEntries(Object.entries(RIGHT_ICONS).map(([id, glyph]) => [`right:${id}`, { icon: glyph, label: `panel.${id}`, checked: () => settings().showRightPanel && settings().rightTab === id, run: () => showRightTab(id) }])),
  ...Object.fromEntries(Object.entries(BOTTOM_ICONS).map(([id, glyph]) => [`bottom:${id}`, { icon: glyph, label: `bottom.${id}`, checked: () => settings().showBottomPanel && settings().bottomTab === id, run: () => showBottomTab(id) }])),
  nextTab: { icon: 'chevronRight', label: 'tab.next', key: 'Ctrl+Tab', hidden: true, run: () => cycleTab(1) },
  prevTab: { icon: 'chevronLeft', label: 'tab.prev', key: 'Ctrl+Shift+Tab', hidden: true, run: () => cycleTab(-1) },
  zoomIn: { icon: 'zoomIn', label: 'action.zoomIn', key: 'Ctrl+=', run: () => updateSettings({ editorFontSize: Math.min(40, settings().editorFontSize + 1) }) },
  zoomOut: { icon: 'zoomOut', label: 'action.zoomOut', key: 'Ctrl+-', run: () => updateSettings({ editorFontSize: Math.max(8, settings().editorFontSize - 1) }) },
  zoomReset: { icon: 'zoomReset', label: 'action.zoomReset', key: 'Ctrl+0', run: () => updateSettings({ editorFontSize: 14 }) },
  fullscreen: { icon: 'fullscreen', label: 'view.fullscreen', key: 'F11', run: () => toggleFullscreen() },
  commandPalette: { icon: 'command', label: 'action.commandPalette', key: 'Ctrl+Shift+P', run: () => commandPalette() },
  // tools (toolbar buttons; each opens its window)
  toolFind: { icon: 'search', label: 'tool.find', enabled: () => Boolean(activeTab()), run: () => commands.find.run() },
  compare: { icon: 'compare', label: 'tool.compare', key: 'Ctrl+K', run: tool('compare') },
  foldercompare: { icon: 'compareFolders', label: 'tool.foldercompare', hidden: !desktop, run: tool('foldercompare') },
  diffNext: { icon: 'diffNext', label: 'compare.next', key: 'F8', enabled: isCompare, run: () => stepDiff(1) },
  diffPrev: { icon: 'diffPrev', label: 'compare.prev', key: 'Shift+F8', enabled: isCompare, run: () => stepDiff(-1) },
  sort: { icon: 'sortTool', label: 'tool.sort', enabled: writable, run: tool('sort') },
  columns: { icon: 'columns', label: 'tool.columns', enabled: writable, run: tool('columns') },
  encoding: { icon: 'encodingTool', label: 'tool.encoding', enabled: isText, run: tool('encoding') },
  stats: { icon: 'wordCount', label: 'tool.stats', enabled: isText, run: tool('stats') },
  charmap: { icon: 'charmap', label: 'tool.charmap', run: tool('charmap') },
  hash: { icon: 'hash', label: 'tool.hash', enabled: () => isText() || activeTab()?.kind === 'hex', run: tool('hash') },
  macros: { icon: 'macro', label: 'tool.macros', run: tool('macros') },
  macroRecord: { icon: 'record', label: 'macro.record', key: 'Ctrl+Shift+M', enabled: isText, checked: () => recorder.recording, run: () => toggleRecording() },
  macroPlay: { icon: 'play', label: 'macro.play', key: 'Ctrl+Shift+G', enabled: () => isText() && lastMacro.length > 0, run: () => playMacro() },
  macroRepeat: { icon: 'repeat', label: 'macro.repeatMenu', enabled: () => isText() && lastMacro.length > 0, run: () => repeatMacro() },
  macroSave: { icon: 'macroSave', label: 'macro.save', enabled: () => lastMacro.length > 0, run: () => saveMacro() },
  script: { icon: 'script', label: 'tool.script', key: 'Ctrl+Shift+Y', run: tool('script') },
  usertools: { icon: 'toolConfig', label: 'tool.usertools', run: tool('usertools') },
  runTools: { icon: 'terminal', label: 'tool.runTools', run: (c) => userToolsMenu(c?.anchor) },
  snippets: { icon: 'clips', label: 'tool.snippets', run: tool('snippets') },
  languages: { icon: 'userLanguage', label: 'tool.languages', run: tool('languages') },
  importWordfile: { icon: 'wordfile', label: 'ulang.importMenu', run: () => importWordfile() },
  git: { icon: 'gitBranch', label: 'tool.git', hidden: !desktop, run: tool('git') },
  gitCompareHead: { icon: 'gitCompare', label: 'git.compareHead', hidden: !desktop, enabled: () => isText() && Boolean(activeDoc().path), run: () => git.compareWith(activeTab(), 'HEAD') },
  gitBlame: { icon: 'gitBlame', label: 'git.blame', hidden: !desktop, enabled: () => isText() && Boolean(activeDoc().path), run: () => openTool('git', { tab: 'blame' }) },
  gitLog: { icon: 'gitLog', label: 'git.log', hidden: !desktop, enabled: () => isText() && Boolean(activeDoc().path), run: () => openTool('git', { tab: 'log' }) },
  gitCommit: { icon: 'gitCommit', label: 'git.commit', hidden: !desktop, run: () => openTool('git', { tab: 'commit' }) },
  compareSaved: { icon: 'compareSaved', label: 'compare.saved', enabled: () => isText() && activeDoc().modified, run: () => compareWithSaved() },
  compareBackup: { icon: 'compareBackup', label: 'compare.backup', hidden: !desktop, enabled: () => isText() && Boolean(activeDoc().path), run: () => compareWithBackup() },
  // appearance, help
  theme: { icon: 'themeRandom', label: 'action.themeRandom', run: () => updateSettings({ theme: randomThemeId(settings().theme) }) },
  themeMenu: { icon: 'palette', label: 'action.themeChoose', run: (c) => openThemePicker(c?.anchor) },
  language: { get icon() { return getLanguage() === 'ko' ? 'flagUk' : 'flagKr'; }, label: 'action.language', key: 'Ctrl+Alt+L', run: () => updateSettings({ language: getLanguage() === 'ko' ? 'en' : 'ko' }) },
  shuffleBackground: { icon: 'dice', label: 'action.shuffleBackground', run: () => shuffleBackground() },
  backgroundImage: { icon: 'imageBg', label: 'action.backgroundImage', run: () => chooseBackground() },
  clearBackground: { icon: 'imageClear', label: 'action.clearBackground', enabled: () => Boolean(settings().backgroundImage) || settings().backgroundKind !== 'none', run: () => removeBackground() },
  showMessages: { icon: 'messages', label: 'action.showMessages', run: () => showBottomTab('messages') },
  clearMessages: { icon: 'clearMessages', label: 'action.clearMessages', enabled: () => state.log.length > 0, run: () => { state.log = []; renderBottom(); } },
  welcome: { icon: 'bulb', label: 'action.welcome', run: () => openWelcome() },
  tutorial: { icon: 'tutorial', label: 'action.tutorial', key: 'Shift+F1', run: () => startTutorial() },
  userGuide: { icon: 'userGuide', label: 'action.userGuide', run: () => openDocWindow('guide') },
  tutorialDoc: { icon: 'tutorialDoc', label: 'action.tutorialDoc', run: () => openDocWindow('tutorial') },
  shortcuts: { icon: 'keyboard', label: 'action.shortcuts', run: () => popups.open('settings', { tab: 'shortcuts' }) },
  settings: { icon: 'gear', label: 'action.settings', key: 'Ctrl+,', run: () => popups.open('settings', { tab: 'general' }) },
  about: { icon: 'about', label: 'action.about', key: 'F1', run: () => popups.open('about') },
};

/** Language and encoding commands, made once the core's lists are loaded. */
function addDynamicCommands() {
  for (const l of state.languages) {
    commands[`lang:${l.id}`] = { icon: langIcon(l.id), label: 'lang.name', plain: l.name, enabled: isText, checked: () => activeDoc()?.lang === l.id, run: () => setDocLanguage(l.id) };
  }
  for (const e of state.encodings) {
    commands[`enc:${e.id}`] = { icon: encIcon(e.id), label: 'encoding.name', plain: e.label, enabled: isText, checked: () => activeDoc()?.encoding === e.id, run: () => { const d = activeDoc(); d.encoding = e.id; if (!/^utf-/.test(e.id)) d.bom = false; d.modified = true; scheduleStructure(); notify('success', t('encoding.converted', { encoding: e.label })); } };
    commands[`reenc:${e.id}`] = { icon: encIcon(e.id), label: 'encoding.name', plain: e.label, enabled: isText, run: () => docs.reinterpret(activeTab(), e.id).then(() => notify('success', t('encoding.reopened', { encoding: e.label }))) };
  }
  SUBMENUS.languages.items = [...POPULAR.filter((id) => commands[`lang:${id}`]).map((id) => `lang:${id}`), '-', { sub: 'languagesAll' }];
  SUBMENUS.languagesAll.items = state.languages.map((l) => `lang:${l.id}`);
  SUBMENUS.encodings.items = state.encodings.map((e) => `enc:${e.id}`);
  SUBMENUS.reopenAs.items = state.encodings.map((e) => `reenc:${e.id}`);
}

function setDocLanguage(id) {
  const tab = activeTab();
  if (tab?.kind !== 'text') return;
  tab.doc.lang = id;
  tab.doc.langPinned = true;
  tab.editor.setLanguage(id);
  docs.setFilePrefs(tab.doc, { lang: id });
  intel.refreshOutline(tab, { now: true });
  scheduleStructure();
}

const labelOf = (id) => { const c = commands[id]; return c.plain ?? t(c.label, c.labelArgs ?? null); };
function commandEnabled(id) { const c = commands[id]; return Boolean(c) && (c.enabled ? Boolean(c.enabled()) : true); }
function commandTip(id) {
  const c = commands[id];
  if (!c) return id;
  const tip = t(`tip.${id.replace(':', '.')}`, null, '');
  const on = c.checked && !id.includes(':') && id !== 'startPage' ? ` — ${t(c.checked() ? 'opts.on' : 'opts.off')}` : '';
  return `${labelOf(id)}${c.key ? ` (${keyLabel(c.key)})` : ''}${on}${tip ? ` — ${tip}` : ''}`;
}
async function run(id, context) {
  const c = commands[id];
  if (!c || !commandEnabled(id)) return undefined;
  if (!playing) recorder.command(id);
  try { const result = await c.run(context); renderToolbarState(); return result; } catch (error) { return showError('error.command', error, labelOf(id)); }
}

function cycleTab(step) {
  const list = docs.tabs;
  if (list.length < 2) return;
  const i = list.findIndex((x) => x.id === docs.activeId);
  docs.activate(list[(i + step + list.length) % list.length].id);
}

async function toggleFullscreen() {
  if (desktop) { const on = await appWindow.isFullscreen(); await appWindow.setFullscreen(!on); return; }
  if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen?.();
}

function selectionForFind() {
  const ed = activeEditor();
  if (!ed) return undefined;
  const sel = ed.selection();
  if (!sel.empty && sel.text.length <= 200 && !sel.text.includes('\n')) return sel.text;
  return ed.wordAtCursor()?.text;
}

function stepBookmark(step) {
  const ed = activeEditor();
  const lines = ed.bookmarks();
  if (!lines.length) return notify('info', t('bookmark.none'));
  const cur = ed.cursor().line;
  const next = step > 0 ? lines.find((l) => l > cur) ?? lines[0] : [...lines].reverse().find((l) => l < cur) ?? lines.at(-1);
  ed.gotoLine(next);
}

// clipboard with a history (UltraEdit's multiple clipboards)
function remember(text) {
  if (!text) return;
  state.clipboardRing = [text, ...state.clipboardRing.filter((x) => x !== text)].slice(0, 20);
}
async function clipboardCopy({ append = false } = {}) {
  const ed = activeEditor();
  let text = ed.selectedText();
  if (!text) { const line = ed.doc().lineAt(ed.cursor().pos); text = `${line.text}\n`; }
  if (append) text = (state.clipboardRing[0] ?? '') + text;
  remember(text);
  await native.clipboardWrite(text).catch(() => navigator.clipboard?.writeText?.(text));
  if (append) notify('success', t('notice.appended'));
}
async function clipboardCut() {
  const ed = activeEditor();
  await clipboardCopy();
  const sel = ed.view.state.selection.main;
  if (sel.empty) { const line = ed.doc().lineAt(sel.head); ed.view.dispatch({ changes: { from: line.from, to: Math.min(ed.length(), line.to + 1) }, userEvent: 'delete.cut' }); }
  else ed.view.dispatch(ed.view.state.replaceSelection(''), { userEvent: 'delete.cut' });
}
async function clipboardPaste() {
  const text = await native.clipboardRead().catch(() => navigator.clipboard?.readText?.() ?? '');
  if (text == null) return;
  remember(text);
  const ed = activeEditor();
  const ranges = ed.view.state.selection.ranges;
  // as many lines as carets: one line per caret (column paste)
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  if (ranges.length > 1 && lines.length === ranges.length) ed.view.dispatch(ed.view.state.changeByRange((r) => { const i = ranges.indexOf(r); return { changes: { from: r.from, to: r.to, insert: lines[i] }, range: EditorSelection.cursor(r.from + lines[i].length) }; }), { userEvent: 'input.paste' });
  else insertText(text.replace(/\r\n?/g, '\n'));
}
async function pasteFromHistory() {
  const item = await openSuggest({ placeholder: t('action.pasteHistory'), icon: 'clipboardHistory', items: (q) => state.clipboardRing.map((text, i) => ({ id: String(i), label: text.replace(/\s+/g, ' ').slice(0, 120), icon: 'clipboardHistory', kbd: `${text.length}`, positions: fuzzy(q, text.slice(0, 120)) })).filter((x) => !q || x.positions) });
  if (item) insertText(state.clipboardRing[Number(item.id)]);
}

function openTool(kind, params = {}) {
  popups.hideMenu();
  return popups.open(kind, params);
}

async function commandPalette() {
  const items = Object.keys(commands).filter((id) => !commands[id].hidden && commandEnabled(id)).map((id) => ({ id, label: labelOf(id), icon: commands[id].icon, kbd: commands[id].key ? keyLabel(commands[id].key) : '' }));
  const item = await openSuggest({ placeholder: t('palette.commands'), icon: 'command', items: (q) => items.map((x) => ({ ...x, positions: fuzzy(q, x.label) })).filter((x) => x.positions) });
  if (item) run(item.id);
}

/** Quick open: the project's files and the recent ones (Source Insight's file list, Ctrl+Shift+O). */
async function quickOpen() {
  const files = projects.files.map((f) => f.path);
  const recent = state.recent.map((r) => r.path.replace(/\\/g, '/'));
  const all = [...new Set([...files, ...recent])];
  if (!all.length) return notify('info', t('project.noFiles'));
  const item = await openSuggest({ placeholder: t('project.filesFind'), icon: 'projectFiles', items: (q) => all.map((p) => { const name = baseName(p); return { id: p, label: name, detail: p, icon: 'file', positions: fuzzy(q, name), kbd: dirName(p).split('/').slice(-2).join('/') }; }).filter((x) => !q || x.positions).slice(0, 300) });
  if (item) openIndexed(item.id);
}

async function symbolInFile() {
  const tab = activeTab();
  const list = tab.outline ?? [];
  const item = await openSuggest({ placeholder: t('nav.symbolInFile'), icon: 'symbolInFile', items: (q) => list.map((s, i) => ({ id: String(i), label: s.name, detail: s.signature, icon: kindIcon(s.kind), kbd: String(s.line), positions: fuzzy(q, s.name) })).filter((x) => !q || x.positions) });
  if (item) { const s = list[Number(item.id)]; intel.pushHistory(); tab.editor.gotoLine(s.line, s.col + 1, s.name.length); }
}

// ───────────────────────── menus

const SUBMENUS = {
  openMore: { icon: 'openMore', items: ['openReadonly', 'newOfLanguage', 'recentFiles', 'sampleProject'] },
  exportAs: { icon: 'exportFile', items: ['exportHtml', 'print'] },
  projectMenu: { icon: 'menuProject', items: ['projectNew', 'projectOpen', 'projectRebuild', 'projectClose', '-', 'projectImportSI', 'projectExportList', '-', 'projectFiles', 'symbolBrowse', 'sampleProject'] },
  remoteMenu: { icon: 'remoteMenu', items: ['remote', 'remoteSave', 'console'] },
  cryptMenu: { icon: 'cryptMenu', items: ['encryptFile', 'decryptFile', 'changePassword'] },
  gitMenu: { icon: 'gitMenu', items: ['git', 'gitCompareHead', 'gitBlame', 'gitLog', 'gitCommit'] },
  compareMore: { icon: 'compareMore', items: ['compareSaved', 'compareBackup'] },
  selection: { icon: 'selectionMenu', items: ['selectLine', 'selectWord', 'expandSelection', 'selectBracket', '-', 'selectNext', 'selectAllMatches', 'cursorAbove', 'cursorBelow', 'splitLines', '-', 'columnMode'] },
  lines: { icon: 'linesMenu', items: ['duplicateLine', 'duplicateLineUp', 'deleteLine', 'moveLineUp', 'moveLineDown', 'insertLineBelow', 'joinLines'] },
  comment: { icon: 'comment', items: ['toggleComment', 'blockComment', 'addBlockComment'] },
  folding: { icon: 'foldMenu', items: ['fold', 'unfold', 'foldAll', 'unfoldAll'] },
  case: { icon: 'caseMenu', items: ['upper', 'lower', 'case:title', 'case:sentence', 'case:invert', '-', 'case:camel', 'case:pascal', 'case:snake', 'case:kebab', 'case:constant'] },
  whitespace: { icon: 'whitespaceMenu', items: ['trimTrailing', 'trimLeading', 'trimBoth', 'removeBlank', 'collapseBlank', '-', 'tabsToSpaces', 'spacesToTabs', 'leadingSpacesToTabs'] },
  lineOps: { icon: 'lineOps', items: ['sort', 'sortAscQuick', 'sortDescQuick', 'reverseLines', 'shuffleLines', '-', 'uniqueLines', 'uniqueAdjacent', 'duplicatesOnly', '-', 'numberLines', 'unnumberLines', 'wrapLines', 'joinLines', 'reverseChars'] },
  encode: { icon: 'encode', items: ['tx:base64Encode', 'tx:base64Decode', 'tx:urlEncode', 'tx:urlDecode', 'tx:htmlEscape', 'tx:htmlUnescape', 'tx:jsonEscape', 'tx:jsonUnescape', 'tx:cEscape', 'tx:cUnescape', 'tx:hexEncode', 'tx:hexDecode', 'tx:rot13', '-', 'tx:toFullwidth', 'tx:toHalfwidth', 'tx:toAsciiOnly'] },
  formatting: { icon: 'formatMenu', items: ['fmt:reindent', 'autoIndent', '-', 'fmt:jsonFormat', 'fmt:jsonMinify', 'fmt:jsonSort', 'fmt:xmlFormat', 'fmt:xmlMinify', '-', 'tx:csvToTsv', 'tx:tsvToCsv', 'tx:alignColumns'] },
  eols: { icon: 'eolMenu', items: ['eol:crlf', 'eol:lf', 'eol:cr'] },
  encodings: { icon: 'encodingMenu', items: [] },
  reopenAs: { icon: 'reopenAs', items: [] },
  languages: { icon: 'languageMenu', items: [] },
  languagesAll: { icon: 'languageMenu', items: [] },
  palettes: { icon: 'syntaxPalette', items: PALETTE_IDS.map((p) => `palette:${p}`) },
  tabsize: { icon: 'tabSizeMenu', items: ['tab:2', 'tab:3', 'tab:4', 'tab:8', '-', 'useTabs'] },
  display: { icon: 'display', items: ['wordWrap', 'minimap', 'lineNumbers', 'showWhitespace', 'showLineEnds', 'indentGuides', 'highlightLine', 'folding', 'symbolColors', 'spellcheck', '-', 'changeBar', 'overview'] },
  bookmarksMenu: { icon: 'bookmark', items: ['bookmarkToggle', 'bookmarkNext', 'bookmarkPrev', 'bookmarksClear', 'bookmarks'] },
  rightTabs: { icon: 'rightTabs', items: Object.keys(RIGHT_ICONS).map((id) => `right:${id}`) },
  bottomTabs: { icon: 'bottomTabs', items: ['bottomPanel', '-', ...Object.keys(BOTTOM_ICONS).map((id) => `bottom:${id}`), '-', 'clearMessages'] },
  zoom: { icon: 'zoomMenu', items: ['zoomIn', 'zoomOut', 'zoomReset'] },
  appearance: { icon: 'appearance', items: ['theme', 'themeMenu', 'language', '-', 'shuffleBackground', 'backgroundImage', 'clearBackground'] },
  macroMenu: { icon: 'macroMenu', items: ['macroRecord', 'macroPlay', 'macroRepeat', 'macroSave', 'macros'] },
  relationsMenu: { icon: 'relationsMenu', items: ['callers', 'callees', 'classTree', 'relationWindow'] },
};
const sub = (key) => ({ sub: key });
const MENUS = {
  file: ['newFile', 'open', sub('openMore'), '-', 'save', 'saveAs', 'saveAll', 'reload', sub('reopenAs'), '-', sub('remoteMenu'), sub('cryptMenu'), '-', sub('exportAs'), 'print', '-', 'revealSystem', 'copyPath', 'copyName', '-', 'close', 'closeOthers', 'closeAll', '-', 'startPage', 'exit'],
  edit: ['undo', 'redo', '-', 'cut', 'copy', 'copyAppend', 'paste', 'pasteHistory', '-', 'selectAll', sub('selection'), sub('lines'), sub('comment'), '-', 'indent', 'outdent', 'gotoBracket', sub('folding'), '-', 'complete', 'insertDateTime', 'insertFile', 'charmap', '-', 'overwrite', 'columnMode', 'readonly'],
  search: ['find', 'replace', 'findNext', 'findPrev', 'findWordNext', 'findWordPrev', '-', 'findInFiles', 'replaceInFiles', 'clearMarks', '-', 'goto', 'symbolInFile', sub('bookmarksMenu')],
  project: ['projectNew', 'projectOpen', 'projectRebuild', 'projectClose', '-', 'projectImportSI', 'projectExportList', '-', 'projectFiles', 'symbolBrowse', '-', 'jumpDefinition', 'references', sub('relationsMenu'), 'navBack', 'navForward', 'smartRename', '-', 'symbolWindow', 'contextWindow', 'toggleContext', '-', 'sampleProject'],
  format: [sub('case'), sub('whitespace'), sub('lineOps'), sub('encode'), sub('formatting'), '-', 'columns', 'sort', '-', sub('eols'), sub('encodings'), 'bom', 'encoding'],
  view: ['wordWrap', 'minimap', sub('display'), sub('languages'), sub('palettes'), sub('tabsize'), '-', 'splitView', 'hexMode', 'preview', '-', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', sub('rightTabs'), sub('bottomTabs'), '-', sub('zoom'), sub('appearance'), 'fullscreen'],
  tools: ['toolFind', 'findInFiles', 'goto', 'symbolBrowse', '-', 'compare', 'foldercompare', sub('compareMore'), 'diffNext', 'diffPrev', '-', 'remote', 'console', sub('gitMenu'), 'languages', '-', 'sort', 'columns', 'encoding', 'stats', 'charmap', 'hash', '-', sub('macroMenu'), 'script', 'snippets', '-', 'runTools', 'usertools', '-', 'commandPalette'],
  help: ['welcome', 'tutorial', 'tutorialDoc', 'userGuide', 'shortcuts', '-', 'settings', 'about'],
};
const MENU_ICONS = { file: 'file', edit: 'menuEdit', search: 'menuSearch', project: 'menuProject', format: 'textMode', view: 'eye', tools: 'tools', help: 'question' };

// Tools are toolbar buttons (the user's rule): every tool window has its button.
const TOOLBAR = [
  ['newFile', 'open', 'save', 'saveAll', 'print'],
  ['undo', 'redo'],
  ['cut', 'copy', 'paste'],
  // the view toggles stay early in the row: the last groups are the first to go under » in a narrow window
  ['columnMode', 'wordWrap', 'minimap', 'showWhitespace', 'splitView', 'hexMode', 'preview'],
  ['toolFind', 'replace', 'findInFiles', 'goto', 'bookmarkToggle'],
  ['jumpDefinition', 'references', 'navBack', 'navForward', 'symbolBrowse', 'smartRename'],
  ['projectOpen', 'compare', 'sort', 'columns', 'encoding', 'stats', 'charmap', 'hash', 'macros', 'script', 'snippets', 'runTools'],
  ['remote', 'console', 'git', 'languages'],
];
const MENUBAR_PANELS = ['leftPanel', 'bottomPanel', 'rightPanel'];
const TOOLBAR_RIGHT = ['tutorial', 'themeSplit', 'language', 'settings', 'about'];
const TOOLBAR_MAIN = { themeSplit: 'theme' };

// ───────────────────────── shell

function renderShell() {
  root.innerHTML = `
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="shell">
      <aside id="left-panel" class="side-panel" aria-label="${h(t('panel.left'))}"></aside>
      <div class="splitter vertical panel-split" data-split="left" role="separator" aria-orientation="vertical"></div>
      <section id="center">
        <div id="center-body">
          <div id="workspace" class="ws-root src-workspace">
            <div class="ws-leaf is-active src-leaf"><div class="ws-tabs"><div class="ws-tab-list" role="tablist"></div>
              <button class="icon-button" data-tab-step="-1" title="${h(t('tabs.left'))}" aria-label="${h(t('tabs.left'))}">${icon('chevronLeft')}</button>
              <button class="icon-button" data-tab-step="1" title="${h(t('tabs.right'))}" aria-label="${h(t('tabs.right'))}">${icon('chevronRight')}</button>
              <button class="icon-button" data-command="newFile" data-tab-new title="${h(t('action.newFile'))}">${icon('fileNew')}</button>
              <button class="icon-button" data-command="open" data-tab-open title="${h(t('action.open'))}">${icon('folderOpen')}</button></div>
              <div class="ws-leaf-body src-body"><div id="doc-stack"></div><div class="src-empty" hidden></div></div></div>
          </div>
          <div id="start-page" hidden></div>
          <div class="drop-overlay" aria-hidden="true"><div>${icon('drop')}<span>${h(t('drop.hint'))}</span></div></div>
        </div>
        <div class="splitter horizontal bottom-split" data-split="bottom" title="${h(t('bottom.splitter'))}" role="separator" aria-orientation="horizontal"></div>
        <section id="bottom-panel" aria-label="${h(t('bottom.title'))}"></section>
      </section>
      <div class="splitter vertical panel-split" data-split="right" role="separator" aria-orientation="vertical"></div>
      <aside id="right-panel" class="side-panel" aria-label="${h(t('panel.right'))}"></aside>
    </main>
    <footer id="statusbar" role="status"></footer>
    ${desktop ? `<div class="resize-grip" data-resize-grip title="${h(t('tip.resize'))}" role="separator">${icon('grip')}</div>` : `<div class="resize-grip static" aria-hidden="true">${icon('grip')}</div>`}
    <div id="tutorial-layer"></div>`;
}

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  if (!menubar) return;
  const start = onStart();
  const home = `<button class="menubar-item menubar-home ${start ? 'current' : ''}" data-home title="${h(t('tip.home'))}" aria-pressed="${start}">${icon('home')}<span>${h(t('menu.home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  const brand = `<div class="app-brand" data-window-drag title="${h(`${APP_NAME} v${VERSION}`)}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>${APP_NAME}</span><span class="app-brand-version" data-window-drag>v${h(VERSION)}</span></div>`;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${h(t(key))}" aria-label="${h(t(key))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : '';
  const project = '<span class="menubar-project" data-window-drag><span class="app-brand-project-name" data-window-drag></span><span class="app-brand-dirty" data-window-drag>●</span></span>';
  const panels = `<div class="menubar-panels" role="group">${MENUBAR_PANELS.map((id) => `<button class="tool-button mini menubar-panel" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}" aria-pressed="${Boolean(commands[id].checked())}">${icon(commands[id].icon)}</button>`).join('')}</div>`;
  menubar.innerHTML = brand + home + Object.keys(MENUS).map((name) => `<button class="menubar-item ${state.openMenu === name ? 'open' : ''}" data-menu="${name}" role="menuitem" aria-haspopup="true" title="${h(t(`menu.${name}`))}">${icon(MENU_ICONS[name])}<span>${h(t(`menu.${name}`))}</span></button>`).join('') + project + `<div class="menubar-drag" data-window-drag></div>${panels}${controls}`;
  renderTitleProject();
}

function renderTitleProject() {
  const box = root.querySelector('.menubar-project');
  if (!box) return;
  const doc = onStart() ? null : activeDoc();
  const p = projects.current;
  box.classList.toggle('empty', !doc && !p);
  box.classList.toggle('dirty', Boolean(doc?.modified));
  box.querySelector('.app-brand-project-name').textContent = [p ? `[${p.name}]` : '', doc ? doc.name : ''].filter(Boolean).join(' ');
  box.title = doc ? doc.path ?? doc.name : p?.name ?? '';
  const title = `${doc ? `${doc.modified ? '● ' : ''}${doc.name} — ` : ''}${p ? `${p.name} — ` : ''}${APP_NAME} v${state.info?.version ?? VERSION}`;
  if (document.title !== title) { document.title = title; if (desktop) appWindow.setTitle(title).catch(() => {}); }
}

function windowButton(id) {
  if (!desktop) return;
  if (id === 'minimize') appWindow.minimize().catch(() => {});
  else if (id === 'maximize') appWindow.toggleMaximize().catch(() => {});
  else if (id === 'close') requestExit();
}

async function trackMaximized() {
  if (!desktop) return;
  const update = async () => { const maximized = await appWindow.isMaximized().catch(() => false); if (maximized !== state.maximized) { state.maximized = maximized; renderMenubar(); } };
  await update();
  appWindow.onResized(() => update()).catch(() => {});
  const markTime = (key) => { try { globalThis.localStorage?.setItem(key, String(Date.now())); } catch { /* private mode */ } };
  for (const type of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(type, () => markTime('mysrc.main.input'), { capture: true, passive: true });
  window.addEventListener('focus', () => { markTime('mysrc.main.focus'); docs.checkChanged(); });
}

let toolbarLanguage = null;
function renderToolbar() {
  const toolbar = root.querySelector('#toolbar');
  toolbarLanguage = getLanguage();
  const plain = (id, extra = '') => `<button class="tool-button ${extra}" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${id === 'language' ? switchFlag(getLanguage()) : icon(commands[id].icon)}</button>`;
  const split = (main, arrow, label) => `<span class="split-button">${plain(main)}<button class="tool-button split-arrow" data-command="${arrow}" title="${h(commandTip(arrow))}" aria-label="${h(t(label))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
  const button = (id) => (id === 'themeSplit' ? split('theme', 'themeMenu', 'action.themeChoose') : plain(id));
  toolbar.innerHTML = `<div class="toolbar-inner">
    <div class="toolbar-left">${TOOLBAR.map((group, i) => `${i ? `<span class="tool-sep" data-group-sep="${i}" aria-hidden="true"></span>` : ''}<div class="tool-group" data-group="${i}">${group.map(button).join('')}</div>`).join('')}<button class="tool-button toolbar-more" data-toolbar-more hidden title="${h(t('toolbar.more'))}" aria-label="${h(t('toolbar.more'))}" aria-haspopup="true">${icon('toolbarMore')}</button></div>
    <span class="grow"></span>
    <div class="toolbar-right tool-group">${TOOLBAR_RIGHT.map(button).join('')}</div>
  </div>`;
  renderToolbarState();
  updateMinimumWidth();
  fitToolbar();
}

function fitToolbar() {
  const inner = root.querySelector('.toolbar-inner');
  const left = root.querySelector('.toolbar-left');
  const right2 = root.querySelector('.toolbar-right');
  const more = root.querySelector('[data-toolbar-more]');
  if (!inner || !left || !right2 || !more) return;
  const groups = [...left.querySelectorAll('[data-group]')];
  for (const el of left.querySelectorAll('[data-group], [data-group-sep]')) el.hidden = false;
  more.hidden = true;
  const room = inner.clientWidth - right2.offsetWidth - 12;
  if (left.scrollWidth <= room) { state.toolbarHidden = []; return; }
  more.hidden = false;
  const limit = room - more.offsetWidth - 6;
  const start = left.getBoundingClientRect().left;
  let cut = groups.length;
  for (const [i, g] of groups.entries()) if (g.getBoundingClientRect().right - start > limit) { cut = Math.max(1, i); break; }
  for (const el of left.querySelectorAll('[data-group], [data-group-sep]')) el.hidden = Number(el.dataset.group ?? el.dataset.groupSep) >= cut;
  state.toolbarHidden = TOOLBAR.slice(cut);
}

function showToolbarMore(button) {
  const ids = state.toolbarHidden.flatMap((group, i) => [...(i ? ['-'] : []), ...group.map((id) => TOOLBAR_MAIN[id] ?? id)]).filter((id) => id === '-' || commands[id]);
  if (ids.length) showMenu(menuItems(ids), anchorBelow(button));
}

function renderToolbarState() {
  for (const el of root.querySelectorAll('#toolbar [data-command], #menubar [data-command]')) {
    const id = el.dataset.command;
    el.disabled = !commandEnabled(id);
    const checked = commands[id]?.checked?.();
    el.classList.toggle('active', Boolean(checked));
    if (checked !== undefined) el.setAttribute('aria-pressed', String(Boolean(checked)));
  }
  root.querySelector('#toolbar [data-command="save"]')?.classList.toggle('dirty', Boolean(activeDoc()?.modified));
  root.querySelector('#toolbar [data-command="macroRecord"]')?.classList.toggle('recording', recorder.recording);
  renderTitleProject();
}

function updateMinimumWidth() {
  const right2 = root.querySelector('.toolbar-right');
  if (!right2) return;
  requestAnimationFrame(() => {
    const menus = [...root.querySelectorAll('.app-brand, .menubar-item, .menubar-panels, .window-controls')].reduce((sum, el) => sum + el.offsetWidth + 2, 48);
    // Every toolbar button stays visible: the window is never narrower than the whole toolbar.
    const left = root.querySelector('.toolbar-left');
    const inner = root.querySelector('.toolbar-inner');
    let tools = right2.scrollWidth + 360;
    if (left && inner) {
      const hiddenEls = [...left.querySelectorAll('[data-group], [data-group-sep]')].filter((el) => el.hidden);
      for (const el of hiddenEls) el.hidden = false;
      const more = left.querySelector('[data-toolbar-more]'); const moreHidden = more?.hidden; if (more) more.hidden = true;
      const pad = inner.offsetWidth - inner.clientWidth + parseFloat(getComputedStyle(inner).paddingLeft) + parseFloat(getComputedStyle(inner).paddingRight);
      tools = left.scrollWidth + right2.offsetWidth + 24 + pad;
      for (const el of hiddenEls) el.hidden = true;
      if (more) more.hidden = moreHidden;
    }
    const min = Math.min(window.screen?.availWidth || Infinity, Math.max(Math.ceil(Math.max(menus, tools)), 900));
    if (Math.abs(min - state.minWidth) < 1) return;
    state.minWidth = min;
    document.documentElement.style.setProperty('--min-width', `${min}px`);
    native.setMinimumSize(min, 600).catch(() => {});
  });
}

// ───────────────────────── the centre: tabs and documents

const TAB_ICON = { text: 'file', hex: 'hexCode', compare: 'compare', preview: 'preview' };
const tabIcon = (tab) => (tab.kind === 'text' ? (tab.hexMode ? 'hexCode' : langIcon(tab.doc.lang)) : TAB_ICON[tab.kind] ?? 'file');

function renderCenter() {
  const ws = root.querySelector('#workspace');
  if (!ws || onStart()) return;
  renderTabs();
  renderDocBar();
}

function renderTabs() {
  const list = root.querySelector('.ws-tab-list');
  if (!list) return;
  const scroll = list.scrollLeft;
  list.innerHTML = docs.tabs.map((tab) => `<div class="ws-tab ${tab.id === docs.activeId ? 'active' : ''} ${tab.doc.missing ? 'missing' : ''}" data-tab="${tab.id}" role="tab" title="${h(tab.doc.path ?? tab.doc.name)}" draggable="true">${icon(tabIcon(tab))}<span class="ws-tab-title ${tab.doc.modified ? 'dirty' : ''}">${h(tab.doc.name)}</span>${tab.doc.readonly ? icon('lock', 'icon tiny') : ''}<button class="ws-tab-close" data-tab-close="${tab.id}" title="${h(t('action.close'))}" aria-label="${h(t('action.close'))}">${icon('close')}</button></div>`).join('');
  list.scrollLeft = scroll;
  list.querySelector('.ws-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const [back, fwd] = root.querySelectorAll('[data-tab-step]');
  if (back) { back.disabled = list.scrollLeft <= 0; fwd.disabled = list.scrollLeft + list.clientWidth >= list.scrollWidth - 1; }
  const empty = root.querySelector('.src-empty');
  if (empty) {
    empty.hidden = docs.tabs.length > 0;
    if (!docs.tabs.length) empty.innerHTML = `<div class="hint">${icon('noDocument')}<b>${h(t('empty.title'))}</b><span>${h(t('empty.hint'))}</span>
      <div class="tw-line"><button class="button primary" data-command="open">${icon('folderOpen')}<span>${h(t('action.open'))}</span></button><button class="button" data-command="newFile">${icon('fileNew')}<span>${h(t('action.newFile'))}</span></button><button class="button" data-command="projectNew">${icon('projectNew')}<span>${h(t('project.new'))}</span></button><button class="button" data-command="sampleProject">${icon('samples')}<span>${h(t('project.samples'))}</span></button></div></div>`;
  }
}

/** The bar above a document: its language, encoding, line ending, modes; compare and hex controls. */
function renderDocBar() {
  const tab = activeTab();
  if (!tab?.pane) return;
  const bar = tab.pane.querySelector('.doc-bar');
  if (!bar) return;
  const d = tab.doc;
  const chips = [];
  if (tab.kind === 'text') {
    chips.push(`<button class="chip" data-menu-sub="languages" title="${h(t('status.language'))}">${icon(langIcon(d.lang))}${h(languageName(d.lang))}</button>`);
    chips.push(`<button class="chip" data-menu-sub="encodings" title="${h(t('status.encoding'))}">${icon(encIcon(d.encoding))}${h(d.encoding.toUpperCase())}${d.bom ? ' BOM' : ''}</button>`);
    chips.push(`<button class="chip" data-menu-sub="eols" title="${h(t('status.eol'))}">${icon('eolMenu')}${h(d.eol.toUpperCase())}</button>`);
    chips.push(`<button class="chip" data-menu-sub="tabsize" title="${h(t('status.indent'))}">${icon('tabSizeMenu')}${h(settings().useTabs ? t('status.tabs', { n: settings().tabSize }) : t('status.spaces', { n: settings().indentSize }))}</button>`);
    if (state.columnMode) chips.push(`<button class="chip warn" data-command="columnMode">${icon('columnMode')}${h(t('edit.columnShort'))}</button>`);
    if (settings().overwrite) chips.push(`<button class="chip warn" data-command="overwrite">${icon('overwrite')}${h(t('edit.overwriteShort'))}</button>`);
    if (d.readonly) chips.push(`<button class="chip warn" data-command="readonly">${icon('lock')}${h(t('edit.readonlyShort'))}</button>`);
    if (d.large) chips.push(`<span class="chip warn">${icon('warning')}${h(t('doc.large'))}</span>`);
    if (d.missing) chips.push(`<span class="chip danger">${icon('warning')}${h(t('doc.missing'))}</span>`);
    if (tab.hexMode) chips.push(`<button class="button small primary" data-command="hexMode">${icon('hexCode')}<span>${h(t('hex.back'))}</span></button>`);
    if (tab.split) chips.push(`<button class="chip" data-command="splitView">${icon('splitView')}${h(t('view.splitShort'))}</button>`);
    chips.push('<span class="grow"></span>');
    const sym = intel.symbolAt(tab, tab.editor.cursor().line);
    chips.push(`<span class="chip sym-chip" data-doc-symbol title="${h(sym?.signature ?? '')}">${icon(sym ? kindIcon(sym.kind) : 'docSymbol')}${h(sym ? sym.name : t('doc.noSymbol'))}</span>`);
  } else if (tab.kind === 'compare') {
    const n = tab.merge?.chunks().length ?? 0;
    chips.push(`<span class="chip ${n ? 'warn' : ''}">${icon('compare')}${h(n ? t('compare.chip', { n, i: (tab.merge?.index ?? -1) + 1 }) : t('compare.equal'))}</span>`);
    if (tab.stats) chips.push(`<span class="chip">${h(t('compare.stats', { added: tab.stats.added, removed: tab.stats.removed, changed: tab.stats.changed }))}</span>`);
    chips.push(`<button class="icon-button" data-command="diffPrev" title="${h(commandTip('diffPrev'))}">${icon('diffPrev')}</button><button class="icon-button" data-command="diffNext" title="${h(commandTip('diffNext'))}">${icon('diffNext')}</button>`);
    chips.push('<span class="grow"></span>');
    if (tab.left.tabId) chips.push(`<button class="button small" data-compare-apply="a">${icon('applyLeft')}<span>${h(t('compare.applyLeft', { name: tab.left.name }))}</span></button>`);
    if (tab.right.tabId) chips.push(`<button class="button small" data-compare-apply="b">${icon('applyRight')}<span>${h(t('compare.applyRight', { name: tab.right.name }))}</span></button>`);
  } else if (tab.kind === 'hex') {
    chips.push(`<span class="chip">${icon('hexCode')}${h(t('hex.binary'))}</span><span class="chip">${icon('fileSize')}${h((tab.hex?.bytes.length ?? 0).toLocaleString())} B</span>`);
  } else if (tab.kind === 'preview') {
    chips.push(`<span class="chip">${icon('preview')}${h(t('preview.of', { name: tab.source?.doc.name ?? '' }))}</span><span class="grow"></span><button class="button small" data-preview-refresh>${icon('refresh')}<span>${h(t('preview.refresh'))}</span></button>`);
  }
  bar.innerHTML = chips.join('');
}

// ───────────────────────── panels

const explorer = createExplorer({
  desktop, native, settings: () => settings(), updateSettings: (patch, options) => updateSettings(patch, options),
  openFile: (path, options) => openFile(path, options), copyText: (text) => copyText(text),
  notify: (kind, text) => notify(kind, text), redraw: () => renderLeft(),
  isOpen: (path) => Boolean(docs.findOpen(path)), hasActive: () => isText(), compareWith: (path) => toolHost.ops.compareWithFile({ path }),
  activateTab: (id) => docs.activate(id),
  openDocs: () => docs.tabs.map((x) => ({ tab: x.id, name: x.doc.name, path: x.doc.path, len: x.doc.size || null, modified: x.doc.modified, active: x.id === docs.activeId, icon: tabIcon(x) })),
  project: () => ({ current: projects.current, files: projects.files, indexing: projects.indexing, stats: projects.stats }),
  openIndexed: (path) => openIndexed(path),
  newProjectAt: async (dir) => { await projects.create({ name: baseName(dir), roots: [dir] }); enterProject(); },
  addToProject: (dir) => { const p = projects.current; if (!p) return; projects.update({ ...p, roots: [...new Set([...p.roots, dir])] }); projects.rebuild(); },
  findInFolder: (dir) => openTool('findfiles', { scope: 'folder', folder: dir }),
  run: (id) => run(id),
});

function railHtml(side) {
  const key = side === 'left' ? 'leftPanel' : 'rightPanel';
  const tabs = side === 'left' ? [['explorer', 'folderOpen']] : Object.entries(RIGHT_ICONS);
  return `<div class="panel-rail"><button class="rail-button expand" data-command="${key}" title="${h(t(`panel.expand${side === 'left' ? 'Left' : 'Right'}`))}">${icon(side === 'left' ? 'panelLeftOpen' : 'panelRightOpen')}<span class="rail-label">${h(t('panel.expand'))}</span></button>
    ${tabs.map(([id, glyph]) => `<button class="rail-button" data-${side}-tab="${id}" title="${h(t(`panel.${id}`))}">${icon(glyph)}</button>`).join('')}</div>`;
}

function renderLeft() {
  const panel = root.querySelector('#left-panel');
  if (!panel || onStart()) return;
  if (!settings().showLeftPanel) { panel.innerHTML = railHtml('left'); return; }
  const scroll = panel.querySelector('.panel-body')?.scrollTop ?? 0;
  panel.innerHTML = `<div class="panel-header">${icon('panelLeft')}<span class="panel-vault">${h(t('panel.explorer'))}</span>
      <button class="icon-button" data-command="projectNew" title="${h(t('project.new'))}">${icon('projectNew')}</button>
      <button class="icon-button" data-command="leftPanel" title="${h(t('panel.collapseLeft'))}">${icon('panelLeftClose')}</button></div>
    <div class="panel-body left-explorer">${explorer.html()}</div>`;
  panel.querySelector('.panel-body').scrollTop = scroll;
}

function renderRight({ keepFocus = false } = {}) {
  const panel = root.querySelector('#right-panel');
  if (!panel || onStart()) return;
  if (!settings().showRightPanel) { panel.innerHTML = railHtml('right'); return; }
  const tab = settings().rightTab;
  const focused = document.activeElement;
  const focusKey = keepFocus && focused && panel.contains(focused) ? [...Object.keys(focused.dataset)][0] : null;
  const caret = focused?.selectionStart;
  if (!keepFocus && focused && panel.contains(focused) && focused.matches('input, select, textarea')) { clearTimeout(renderRight.timer); renderRight.timer = setTimeout(() => { if (!panel.contains(document.activeElement)) renderRight(); }, 500); return; }
  if (!panel.querySelector('.right-shell')) {
    panel.innerHTML = `<div class="right-shell"><div class="panel-header">${icon('panelRight')}<span data-right-title></span><button class="icon-button" data-command="rightPanel" title="${h(t('panel.collapseRight'))}">${icon('panelRightClose')}</button></div>
      <div class="editor-tabs icon-tabs" role="tablist" data-right-tabs></div><div class="panel-body right-body"></div></div>`;
  }
  panel.querySelector('[data-right-title]').textContent = t(`panel.${tab}`);
  panel.querySelector('[data-right-tabs]').innerHTML = Object.entries(RIGHT_ICONS).map(([id, glyph]) => `<button class="editor-tab ${tab === id ? 'active' : ''}" data-right-tab="${id}" role="tab" title="${h(t(`panel.${id}`))}">${icon(glyph)}<span>${h(t(`panel.${id}Short`))}</span></button>`).join('');
  const body = panel.querySelector('.right-body');
  const scroll = body.scrollTop;
  body.innerHTML = right.html(tab);
  body.scrollTop = scroll;
  if (focusKey) { const el = body.querySelector(`[data-${focusKey.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}]`); if (el) { el.focus(); try { el.setSelectionRange(caret, caret); } catch { /* not text */ } } }
  if (tab === 'symbols') { symCurrent = null; const a = activeTab(); if (a?.kind === 'text') markCurrentSymbol(intel.symbolAt(a, a.editor.cursor().line)); }
}
let rightTimer = 0;
function renderRightSoon() { clearTimeout(rightTimer); rightTimer = setTimeout(() => renderRight(), 80); }

function showRightTab(tab) { updateSettings({ rightTab: tab, showRightPanel: true }); if (tab === 'relations' && !right.relation.word) right.loadRelation(); }
function showBottomTab(tab) { updateSettings({ bottomTab: tab, showBottomPanel: true }); if (tab === 'context') intel.updateContext(activeTab()); }

function infoRows() {
  const info = state.info;
  const d = activeDoc();
  const stats = projects.stats;
  return [[t('info.app'), `${APP_NAME} ${info?.version ?? VERSION}`], [t('info.platform'), info ? (info.web ? 'Web' : `${info.os} / ${info.arch}`) : desktop ? 'Desktop' : 'Web'], [t('info.core'), desktop ? t('info.coreNative') : t('info.coreWasm')],
    [t('info.documents'), String(docs.tabs.length)], [t('info.project'), projects.current?.name ?? '—'], [t('info.indexFiles'), stats ? stats.files.toLocaleString() : '—'], [t('info.indexSymbols'), stats ? stats.symbols.toLocaleString() : '—'],
    [t('info.languages'), String(state.languages.length)], [t('info.name'), d?.name ?? '—'], [t('info.encoding'), d?.encoding ?? '—']];
}

function renderBottom() {
  const host = root.querySelector('#bottom-panel');
  if (!host) return;
  const tab = settings().bottomTab;
  const counts = { messages: state.log.length, results: bottom.results?.total ?? 0 };
  const tabs = Object.entries(BOTTOM_ICONS).map(([id, glyph]) => `<button class="editor-tab ${tab === id ? 'active' : ''}" data-bottom-tab="${id}">${icon(glyph)}<span>${h(t(`bottom.${id}`))}</span>${counts[id] ? `<span class="badge">${counts[id] > 99999 ? '99k+' : counts[id]}</span>` : ''}</button>`).join('');
  const open = settings().showBottomPanel;
  const tip = t(open ? 'bottom.fold' : 'bottom.unfold');
  const scroll = host.querySelector('.problems-list')?.scrollTop ?? 0;
  host.innerHTML = `<div class="problems-header">${tabs}<span class="grow"></span><button class="icon-button bottom-fold" data-command="bottomPanel" title="${h(tip)}" aria-label="${h(tip)}" aria-expanded="${open}">${icon(open ? 'panelBottomClose' : 'panelBottomOpen')}</button></div><div class="problems-list bottom-${tab}">${bottom.html(tab)}</div>`;
  if (tab !== 'output') host.querySelector('.problems-list').scrollTop = scroll;
  if (tab === 'console' && open) consolePanel.mount(host);
}

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const s = settings();
  const notice = state.notice;
  const hint = notice?.text ?? t('status.ready');
  const items = [`<span class="status-notice ${notice?.kind ?? 'hint'}" title="${h(hint)}">${icon(notice?.kind === 'error' ? 'error' : notice?.kind === 'success' ? 'check' : 'info')}<span>${h(hint)}</span></span>`];
  const tab = activeTab();
  if (tab && !onStart()) {
    const d = tab.doc;
    if (tab.kind === 'text' && !tab.hexMode) {
      const c = tab.editor.cursor();
      items.push(`<button class="status-item" data-command="goto" title="${h(t('status.position'))}">${icon('locate')}<span>${h(t('status.lineCol', { line: c.line.toLocaleString(), col: c.vcol }))}</span></button>`);
      if (c.selChars) items.push(`<span class="status-item" title="${h(t('status.selection'))}">${icon('selectionSize')}<span>${h(t('status.sel', { n: c.selChars.toLocaleString(), lines: c.selLines }))}</span></span>`);
      if (c.cursors > 1) items.push(`<span class="status-item warn">${icon('multiCursor')}<span>${h(t('status.cursors', { n: c.cursors }))}</span></span>`);
      items.push(`<span class="status-item">${icon('lineCount')}<span>${h(t('status.lines', { n: c.lines.toLocaleString() }))}</span></span>`);
      items.push(`<button class="status-item" data-menu-sub="languages" title="${h(t('status.language'))}">${icon(langIcon(d.lang))}<span>${h(languageName(d.lang))}</span></button>`);
      items.push(`<button class="status-item" data-menu-sub="encodings" title="${h(t('status.encoding'))}">${icon(encIcon(d.encoding))}<span>${h(`${d.encoding.toUpperCase()}${d.bom ? ' BOM' : ''}`)}</span></button>`);
      items.push(`<button class="status-item" data-menu-sub="eols" title="${h(t('status.eol'))}">${icon('eolMenu')}<span>${h(d.eol.toUpperCase())}</span></button>`);
      items.push(`<button class="status-item ${s.overwrite ? 'warn' : ''}" data-command="overwrite" title="${h(commandTip('overwrite'))}"><span>${h(t(s.overwrite ? 'edit.overwriteShort' : 'edit.insertShort'))}</span></button>`);
      if (state.columnMode) items.push(`<button class="status-item warn" data-command="columnMode"><span>${h(t('edit.columnShort'))}</span></button>`);
    } else if (tab.hex) {
      const sel = tab.hex.selection();
      items.push(`<button class="status-item" data-command="goto">${icon('caretOffset')}<span>${h(t('status.offset', { hex: tab.hex.caret.toString(16).toUpperCase(), dec: tab.hex.caret.toLocaleString() }))}</span></button>`);
      if (sel.end > sel.start) items.push(`<span class="status-item">${icon('selectionSize')}<span>${h(t('status.bytes', { n: (sel.end - sel.start).toLocaleString() }))}</span></span>`);
    }
    if (d.readonly) items.push(`<span class="status-item warn">${icon('lock')}<span>${h(t('edit.readonlyShort'))}</span></span>`);
    items.push(d.modified ? `<span class="status-item warn" title="${h(t('doc.unsaved'))}">${icon('unsaved')}<span>${h(t('doc.unsavedShort'))}</span></span>` : `<span class="status-item">${icon('check')}<span>${h(t('status.savedShort'))}</span></span>`);
  }
  if (projects.current) items.push(`<button class="status-item" data-command="projectOpen" title="${h(t('project.status', { files: projects.stats?.files ?? 0, symbols: projects.stats?.symbols ?? 0 }))}">${icon(projects.indexing ? 'hourglass' : 'project')}<span>${h(projects.current.name)}</span></button>`);
  items.push(`<span class="status-item">${icon('palette')}<span>${h(themeName(s.theme, getLanguage()))}</span></span>`);
  if (recorder.recording) items.push(`<span class="status-item status-recording" data-command="macroRecord">${icon('record')}<span>${h(t('status.recording'))}</span></span>`);
  items.push(`<span class="status-item">${icon(getLanguage() === 'ko' ? 'flagKr' : 'flagUk')}<span>${h(t('status.uiLanguage'))}</span></span>`);
  if (s.statusClock) items.push(`<span class="status-item clock">${icon('clock')}<span id="status-clock">${h(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</span></span>`);
  bar.innerHTML = items.join('');
}

function renderAll() {
  const s = settings();
  root.classList.toggle('no-status', !s.showStatusBar);
  root.classList.toggle('no-left', !s.showLeftPanel);
  root.classList.toggle('no-right', !s.showRightPanel);
  root.classList.toggle('on-start', onStart());
  // The welcome window asks about the tutorial on the start page only: a document or project shown instead closes it.
  if (!onStart() && popups.isOpen('welcome')) popups.close('welcome');
  root.classList.toggle('no-bottom', !s.showBottomPanel);
  root.style.setProperty('--bottom-height', `${s.bottomHeight}px`);
  root.style.setProperty('--left-width', `${s.leftWidth}px`);
  root.style.setProperty('--right-width', `${s.rightWidth}px`);
  renderMenubar();
  if (toolbarLanguage !== getLanguage()) renderToolbar(); else renderToolbarState();
  const startHost = root.querySelector('#start-page');
  startHost.hidden = !onStart();
  root.querySelector('#workspace').hidden = onStart();
  if (!onStart()) { renderCenter(); renderLeft(); renderRight(); for (const tab of docs.tabs) tab.editor?.measure(); }
  renderBottom();
  renderStatus();
  if (onStart()) renderStartPage(); else { startCards?.destroy(); startCards = null; startBackground?.destroy(); startBackground = null; startHost.innerHTML = ''; }
  updateBackgroundState();
}

// ───────────────────────── start page and background

let startCards = null;
let startBackground = null;
function renderStartPage() {
  const host = root.querySelector('#start-page');
  if (!host || host.hidden) return;
  const scrollTop = host.querySelector('.start-scroll')?.scrollTop ?? 0;
  startCards?.destroy();
  host.innerHTML = startPageHtml({ state, settings, version: () => state.info?.version ?? VERSION, desktop, docs: docs.tabs, projects: projects.all() });
  startCards = startBoard(host.querySelector('.start-board'), { saved: settings().startLayout, reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches), onSave: (layout) => { state.settings.startLayout = layout; storeSettings(globalThis.localStorage, state.settings); } });
  host.querySelector('.start-scroll').scrollTop = scrollTop;
  for (const holder of host.querySelectorAll('.start-speed')) syncSliderSteps(holder);
  const canvas = host.querySelector('.start-bg');
  const carry = startBackground ? { time: startBackground.time, kind: startBackground.kind } : null;
  startBackground?.destroy();
  startBackground = new AnimatedBackground(canvas, { colors: backgroundColors, speed: () => animationPace(settings().animationSpeed), kind: settings().animation, vivid: true });
  if (carry && carry.kind === startBackground.kind) startBackground.time = carry.time;
  if (settings().backgroundKind === 'animated') startBackground.start(); else startBackground.draw();
  canvas.classList.toggle('static', settings().backgroundKind !== 'animated');
  host.querySelector('.start-scroll').style.setProperty('--start-image', state.backgroundUrl && settings().backgroundKind === 'image' ? `url("${state.backgroundUrl}")` : 'none');
  host.classList.toggle('with-image', Boolean(state.backgroundUrl) && settings().backgroundKind === 'image');
}

function syncSliderSteps(holder) {
  const input = holder?.querySelector('input[type="range"]');
  if (!input) return;
  for (const button of holder.querySelectorAll('[data-slider-step]')) button.disabled = Number(button.dataset.sliderStep) < 0 ? Number(input.value) <= Number(input.min) : Number(input.value) >= Number(input.max);
}

function showStartPage(show = true) { state.showStart = Boolean(show); renderAll(); }
function toggleStart() { return showStartPage(!onStart()); }

async function onStartAction(target) {
  const value = target.dataset.value;
  switch (target.dataset.start) {
    case 'open': return openFileDialog();
    case 'new': return newFile();
    case 'new-language': return newFileOfLanguage();
    case 'project-new': return newProject();
    case 'project-open': return projects.open(value).then(() => enterProject()).catch((e) => showError('error.project', e));
    case 'projects': return openTool('project');
    case 'compare': return openTool('compare');
    case 'find-files': return openTool('findfiles');
    case 'tool': return run(value);
    case 'sample': return openSample(value);
    case 'open-recent': { const entry = state.recent.find((x) => x.path === value); return entry ? openRecent(entry) : undefined; }
    case 'remove-recent': return forgetRecent(value);
    case 'clear-recent': return clearRecentAll();
    case 'arrange': return startCards?.arrange();
    case 'start-settings': return popups.open('settings', { tab: 'start' });
    case 'settings': return run('settings');
    case 'continue': return docs.tabs.length ? showStartPage(false) : state.recent[0] ? openRecent(state.recent[0]) : openFileDialog();
    case 'about': return run('about');
    case 'exit': return run('exit');
    case 'help-menu': return showMenu(menuItems(MENUS.help), anchorBelow(target), 'help');
    case 'tutorial': return startTutorial();
    case 'guide': return openDocWindow('guide');
    case 'tutorial-doc': return openDocWindow('tutorial');
    case 'animation': updateSettings({ animation: value, backgroundKind: 'animated' }); return notify('info', t('notice.animation', { name: t(`animation.${value}`) }));
    case 'shuffle': return shuffleBackground();
    case 'background-image': return chooseBackground();
    default: return undefined;
  }
}

function backgroundColors() { const theme = resolveTheme(settings().theme, prefersDark(), settings().customTheme); return { bg: theme.colors.bg, accent: theme.colors.accent, text: theme.colors.text, dark: theme.dark, danger: '#e5484d' }; }
function updateBackgroundState() {
  const s = settings();
  startBackground?.setKind(s.animation);
  if (onStart() && startBackground) { if (s.backgroundKind === 'animated') startBackground.start(); else { startBackground.stop(); startBackground.draw(); } } else startBackground?.stop();
}
let startBackgroundChangedAt = Date.now();
function randomAnimation(current) { const others = ANIMATIONS.filter((k) => k !== current); return others[Math.floor(Math.random() * others.length)]; }
function tickStartBackground() {
  const s = settings();
  const showing = onStart() && s.backgroundKind === 'animated' && s.animationInterval > 0 && !document.hidden && !tutorial?.state().active;
  if (!showing) { startBackgroundChangedAt = Date.now(); return; }
  if (Date.now() - startBackgroundChangedAt >= s.animationInterval * 1000) { startBackgroundChangedAt = Date.now(); updateSettings({ animation: randomAnimation(s.animation) }, { quiet: true }); startBackground?.setKind(settings().animation); }
}
function shuffleBackground() { const next = startBackground?.shuffle() ?? randomAnimation(settings().animation); updateSettings({ animation: next, backgroundKind: 'animated' }); notify('info', t('notice.animation', { name: t(`animation.${next}`) })); }
async function loadBackground() { try { state.backgroundUrl = await native.backgroundUrl(settings()); } catch (error) { state.backgroundUrl = null; showError('error.background', error); } if (onStart()) renderStartPage(); }
async function chooseBackground() {
  try {
    if (desktop) { const path = await native.chooseImage(settings().lastDirectory); if (path) { const stored = await withProgress('progress.background', baseName(path), (op) => native.importBackground(path, op)); updateSettings({ backgroundImage: stored, backgroundName: baseName(path), backgroundKind: 'image' }); await loadBackground(); } }
    else { const [file] = await native.pickWithInput('image/*'); if (file) { await native.storeWebBackground(file); updateSettings({ backgroundImage: `web:${file.name}:${Date.now()}`, backgroundName: file.name, backgroundKind: 'image' }); await loadBackground(); } }
  } catch (error) { showError('error.background', error); }
}
async function removeBackground() { await native.clearBackground(); state.backgroundUrl = null; updateSettings({ backgroundImage: null, backgroundName: '', backgroundKind: settings().backgroundKind === 'image' ? 'animated' : 'none' }); }

// ───────────────────────── settings, theme

function updateSettings(patch, { quiet = false } = {}) {
  const previous = state.settings;
  state.settings = { ...state.settings, ...patch };
  storeSettings(globalThis.localStorage, state.settings);
  if (quiet) return;
  applySettings(previous);
}

const EDITOR_KEYS = ['changeBar', 'overview', 'minimap', 'tabSize', 'indentSize', 'useTabs', 'wordWrap', 'lineNumbers', 'bookmarkGutter', 'folding', 'highlightLine', 'showWhitespace', 'showTrailing', 'showLineEnds', 'indentGuides', 'rulers', 'autoClose', 'bracketMatching', 'highlightMatches', 'autoComplete', 'spellcheck', 'symbolColors', 'cursorBlink'];

function applySettings(previous = {}) {
  const s = settings();
  const theme = resolveTheme(s.theme, prefersDark(), s.customTheme);
  applyTheme(theme);
  applyFont(s);
  applyEditorFont(s);
  applyPalette(s.syntaxPalette, theme.dark);
  native.setWindowTheme(theme.dark);
  const languageChanged = s.language !== getLanguage();
  if (languageChanged) {
    setLanguage(s.language);
    native.setBackendLanguage(s.language);
    if (previous.language) notify('info', t('notice.language'));
    toolbarLanguage = null;
    const r = root.querySelector('#right-panel');
    if (r) r.innerHTML = '';
  }
  if (s.backgroundImage !== previous.backgroundImage) loadBackground();
  if (s.theme !== previous.theme && previous.theme) notify('info', t('notice.theme', { name: themeName(s.theme, getLanguage()) }));
  if (EDITOR_KEYS.some((k) => JSON.stringify(previous[k]) !== JSON.stringify(s[k]))) for (const tab of docs.tabs) tab.editor?.applySettings();
  if (s.symbolColors !== previous.symbolColors) for (const tab of docs.tabs) if (tab.kind === 'text') intel.refreshColors(tab);
  renderMenubar();
  if (toolbarLanguage !== getLanguage()) renderToolbar(); else renderToolbarState();
  root.classList.toggle('no-status', !s.showStatusBar);
  root.classList.toggle('no-left', !s.showLeftPanel);
  root.classList.toggle('no-right', !s.showRightPanel);
  root.classList.toggle('no-bottom', !s.showBottomPanel);
  root.style.setProperty('--bottom-height', `${s.bottomHeight}px`);
  root.style.setProperty('--left-width', `${s.leftWidth}px`);
  root.style.setProperty('--right-width', `${s.rightWidth}px`);
  if (languageChanged || onStart() !== Boolean(root.classList.contains('on-start'))) renderAll();
  else { if (!onStart()) { renderDocBar(); renderLeft(); renderRight(); for (const tab of docs.tabs) tab.editor?.measure(); } else renderStartPage(); renderBottom(); renderStatus(); updateBackgroundState(); }
  updateMinimumWidth();
  setupAutoSave();
}

let autoSaveTimer = 0;
function setupAutoSave() {
  clearInterval(autoSaveTimer);
  const sec = settings().autoSave;
  if (!sec || !desktop) return;
  autoSaveTimer = setInterval(() => { for (const tab of docs.tabs) if (tab.kind === 'text' && tab.doc.modified && tab.doc.path && !tab.doc.readonly) docs.save(tab); }, sec * 1000);
}

async function openThemePicker(anchor) {
  const element = root.querySelector('.split-button [data-command="themeMenu"]')?.closest('.split-button') ?? root.querySelector('[data-command="themeMenu"]');
  const current = settings().theme;
  const handlers = {};
  const item = (theme, glyph = null) => { const id = `custom:theme:${theme.id ?? theme}`; handlers[id] = () => updateSettings({ theme: theme.id ?? theme }); return { id, label: themeName(theme.id ?? theme, getLanguage()), icon: glyph ?? 'palette', swatch: theme.swatch ?? null, checked: current === (theme.id ?? theme) }; };
  handlers['custom:theme-edit'] = () => popups.open('settings', { tab: 'appearance', themeGroup: 'custom' });
  handlers['custom:theme-random'] = () => updateSettings({ theme: randomThemeId(current) });
  const items = [
    { columns: [[item(customTheme(settings().customTheme), 'customTheme')], [{ id: 'custom:theme-edit', label: t('theme.customSettings'), icon: 'themeCustom' }]], row: true }, { separator: true },
    { columns: [DARK_THEMES.map((x) => item(x)), LIGHT_THEMES.map((x) => item(x))], heads: [t('theme.darkGroup', { count: DARK_THEMES.length }), t('theme.lightGroup', { count: LIGHT_THEMES.length })],
      headIcons: ['moon', 'sun'] },
    { separator: true }, { id: 'custom:theme-random', label: t('action.themeRandom'), icon: 'themeRandom' },
  ];
  await showMenu(items, anchor ?? anchorBelow(element), 'theme', { handlers, header: { icon: 'palette', title: t('action.themeChoose') } });
}

// ───────────────────────── progress, confirmation, clipboard

const progressJobs = [];
let progressSeq = 0;
async function withProgress(titleKey, name, task, { delay = 250, cancellable = false } = {}) {
  const op = `op-${Date.now().toString(36)}-${(progressSeq += 1)}`;
  let shown = false;
  let last = null;
  const signal = { cancelled: false };
  const job = { op, reopen: null };
  const show = (wait = 0) => { shown = true; popups.open('progress', { title: t(titleKey), name, op, last, cancellable, delay: wait }, { delay: wait }).then((r) => { if (r?.cancel) signal.cancelled = true; }); };
  job.reopen = () => show(0);
  progressJobs.push(job);
  let timer = null;
  if (desktop && !popups.useFrames) show(delay); else timer = setTimeout(() => show(0), delay);
  popups.actions.set(`cancel:${op}`, () => { signal.cancelled = true; native.invoke('core_cancel', { op }).catch(() => {}); });
  const onProgress = (progress) => { if (progress.op !== op) return; last = progress; if (shown) popups.post('progress', { type: 'progress', ...progress }); };
  const unlisten = await native.listen('io-progress', onProgress);
  const unlistenWeb = onCoreProgress(onProgress);
  try {
    return await task(op, (progress) => { last = { op, done: Math.round((progress.fraction ?? 0) * 1000), total: 1000, text: progress.text ?? '' }; if (shown) popups.post('progress', { type: 'progress', ...last }); }, signal);
  } finally {
    clearTimeout(timer);
    unlisten();
    unlistenWeb();
    popups.actions.delete(`cancel:${op}`);
    progressJobs.splice(progressJobs.indexOf(job), 1);
    if (shown || (desktop && !popups.useFrames)) {
      popups.post('progress', { type: 'done' });
      const outer = progressJobs.at(-1);
      setTimeout(() => { if (progressJobs.at(-1) !== outer) return; if (outer) outer.reopen(); else popups.hide('progress'); }, shown ? 400 : 0);
    }
  }
}

async function ask(params) { const result = await popups.open('confirm', params); return result?.choice ?? 'cancel'; }
async function requestExit() { if (desktop) return appWindow.close(); return undefined; }
async function confirmExit() {
  const dirty = docs.tabs.filter((x) => (x.kind === 'text' || x.kind === 'hex') && x.doc.modified);
  if (!dirty.length) { saveSession(); return true; }
  const choice = await ask({ kind: 'exit', icon: 'exit', title: t('confirm.exitTitle'), message: t('confirm.exitUnsaved', { n: dirty.length, names: dirty.map((x) => x.doc.name).join(', ') }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'discard', label: t('confirm.exitDiscard'), icon: 'quitDiscard', danger: true }, { id: 'save', label: t('action.saveAll'), icon: 'saveAll', primary: true }] });
  if (choice === 'save') { const ok = await docs.saveAll(); if (ok) saveSession(); return ok; }
  if (choice === 'discard') { saveSession(); return true; }
  return false;
}

async function copyText(value) {
  try { await native.clipboardWrite(value); } catch { notify('warning', t('notice.clipboardRefused')); return; }
  notify('success', t('notice.copiedText'));
}

// ───────────────────────── menus (popup windows)

const screenOffset = { x: 0, y: 0, measured: false };
function estimateOffset() { if (screenOffset.measured) return; const border = Math.max(0, (window.outerWidth - window.innerWidth) / 2); screenOffset.x = window.screenX + border; screenOffset.y = window.screenY + Math.max(0, window.outerHeight - window.innerHeight - border); }
window.addEventListener('pointermove', (event) => { if (!event.isTrusted) return; screenOffset.x = event.screenX - event.clientX; screenOffset.y = event.screenY - event.clientY; screenOffset.measured = true; }, { passive: true });
function toScreen(x, y) { if (popups.useFrames) return { x: window.screenX + x, y: window.screenY + y }; estimateOffset(); return { x: screenOffset.x + x, y: screenOffset.y + y }; }
function anchorBelow(element) { const rect = element.getBoundingClientRect(); const point = toScreen(rect.left, rect.bottom + 2); return { ...point, flipY: toScreen(rect.left, rect.top - 2).y }; }
const anchorAt = (event) => { const point = toScreen(event.clientX, event.clientY); return { x: point.x + 1, y: point.y + 1, flipY: point.y }; };

function menuItems(ids) {
  return ids.filter((id) => id === '-' || typeof id === 'object' || (commands[id] && !commands[id].hidden)).map((id) => (id === '-' ? { separator: true } : typeof id === 'object' ? {
    id: `submenu:${id.sub}`, label: t(`submenu.${id.sub}`), icon: SUBMENUS[id.sub].icon, submenu: true,
    disabled: !SUBMENUS[id.sub].items.some((item) => item !== '-' && (typeof item === 'object' || commandEnabled(item))),
  } : { id, label: labelOf(id), icon: commands[id].icon, shortcut: commands[id].key ? keyLabel(commands[id].key) : '', disabled: !commandEnabled(id), checked: commands[id].checked?.() }));
}

function withChildren(items, depth = 0) {
  return items.map((item) => {
    if (!item.submenu || depth > 3) return item;
    if (item.children) return { ...item, children: withChildren(item.children, depth + 1) };
    const key = item.id.slice('submenu:'.length);
    return SUBMENUS[key] ? { ...item, children: withChildren(menuItems(SUBMENUS[key].items), depth + 1) } : item;
  });
}

async function showMenu(items, anchor, name = 'context', context = {}) {
  state.openMenu = name;
  renderMenubar();
  const APP_HEADER = {
    icon: 'code', title: APP_NAME };
  const header = context.header ?? (MENUS[name] ? { icon: MENU_ICONS[name], title: t(`menu.${name}`) } : APP_HEADER);
  const result = await popups.open('menu', { items: withChildren(items), name, header }, { anchor });
  if (state.openMenu === name) { state.openMenu = null; state.lastMenuClose = { name, at: Date.now() }; renderMenubar(); }
  const id = result?.id;
  if (!id) return undefined;
  if (id.startsWith('submenu:')) {
    const key = id.slice('submenu:'.length);
    if (!SUBMENUS[key]) return undefined;
    const at = result.at ?? anchor;
    return showMenu(menuItems(SUBMENUS[key].items), { x: at.x, y: at.y, flipY: at.flipY ?? at.y }, name, { ...context, header: { icon: SUBMENUS[key].icon, title: t(`submenu.${key}`) } });
  }
  await popups.whenHidden('menu');
  if (id.startsWith('custom:')) return context.handlers?.[id]?.();
  return run(id, context);
}

function openMenubarMenu(name) { const el = root.querySelector(`[data-menu="${name}"]`); if (el) showMenu(menuItems(MENUS[name]), anchorBelow(el), name); }

function editorContextMenu(event, tab) {
  const w = tab.editor.wordAtCursor();
  const pos = tab.editor.view.posAtCoords({ x: event.clientX, y: event.clientY });
  // a right-click outside the selection moves the caret there first
  const sel = tab.editor.view.state.selection.main;
  if (pos != null && (pos < sel.from || pos > sel.to)) tab.editor.view.dispatch({ selection: { anchor: pos } });
  const word = tab.editor.wordAtCursor()?.text ?? w?.text;
  return showMenu([
    ...menuItems(['jumpDefinition', 'references', { sub: 'relationsMenu' }, 'smartRename', '-', 'cut', 'copy', 'paste', 'pasteHistory', '-', 'selectAll', { sub: 'selection' }, { sub: 'lines' }, { sub: 'comment' }]),
    { separator: true }, ...menuItems([{ sub: 'case' }, { sub: 'whitespace' }, { sub: 'lineOps' }, { sub: 'encode' }, { sub: 'formatting' }, '-', 'bookmarkToggle', 'toolFind', 'findInFiles', '-', 'splitView', 'hexMode', 'preview']),
  ], anchorAt(event), 'context', { header: { icon: 'code', title: word ?? tab.doc.name } });
}

function tabMenu(event, tabId) {
  const tab = docs.tabs.find((x) => x.id === tabId);
  if (!tab) return undefined;
  const handlers = {
    'custom:close': () => docs.close(tab),
    'custom:others': () => docs.closeAll({ except: tab }),
    'custom:copyPath': () => copyText(tab.doc.path ?? tab.doc.name),
    'custom:reveal': () => native.openExternal(dirName(tab.doc.path)),
    'custom:compareActive': () => { const a = activeTab(); if (a && a !== tab && a.kind === 'text' && tab.kind === 'text') openCompare(a, tab); },
  };
  return showMenu([
    { id: 'custom:close', label: t('action.close'), icon: 'closeTab' }, { id: 'custom:others', label: t('tab.closeOthers'), icon: 'closeOthers' }, { separator: true },
    ...menuItems(['save', 'saveAs', 'reload', 'print']), { separator: true },
    { id: 'custom:compareActive', label: t('tab.compareActive'), icon: 'compare', disabled: !(activeTab() && activeTab() !== tab && tab.kind === 'text') },
    { id: 'custom:copyPath', label: t('file.copyPath'), icon: 'copyPath' }, ...(desktop && tab.doc.path ? [{ id: 'custom:reveal', label: t('file.revealSystem'), icon: 'revealFolder' }] : []),
  ], anchorAt(event), 'context', { handlers, header: { icon: tabIcon(tab), title: tab.doc.name } });
}

function textContextMenu(element, event) {
  const handlers = {
    'custom:cut': () => { element.focus(); document.execCommand('cut'); }, 'custom:copy': () => { element.focus(); document.execCommand('copy'); },
    'custom:paste': async () => { element.focus(); const value = await native.clipboardRead().catch(() => ''); document.execCommand('insertText', false, value ?? ''); },
    'custom:selectAll': () => { element.focus(); element.select?.(); },
  };
  const hasSel = element.selectionStart !== element.selectionEnd;
  return showMenu([{ id: 'custom:cut', label: t('action.cut'), icon: 'cut', disabled: !hasSel }, { id: 'custom:copy', label: t('action.copy'), icon: 'copy', disabled: !hasSel }, { id: 'custom:paste', label: t('action.paste'), icon: 'paste' }, { separator: true }, { id: 'custom:selectAll', label: t('action.selectText'), icon: 'selectAll' }], anchorAt(event), 'context', { handlers, header: { icon: 'menuEdit', title: t('menu.edit') } });
}

// ───────────────────────── documents (help windows)

async function openDocWindow(kind) {
  const info = DOC_KINDS[kind];
  if (!info) return undefined;
  popups.hideMenu();
  const url = `${location.pathname}?viewer=${kind}&lang=${getLanguage() === 'en' ? 'en' : 'ko'}`;
  if (popups.inline) {
    const key = docLabel(kind);
    let frame = popups.frames.get(key);
    if (!frame) { frame = document.createElement('div'); frame.className = `web-popup web-popup-doc web-popup-${key}`; frame.dataset.kind = key; frame.innerHTML = `<iframe title="${h(key)}" src="${h(url)}"></iframe>`; document.body.append(frame); popups.frames.set(key, frame); }
    return frame;
  }
  if (!desktop) { globalThis.open(url, `mysrc-${docLabel(kind)}`)?.focus?.(); return undefined; }
  const dark = resolveTheme(settings().theme, prefersDark(), settings().customTheme).dark;
  try { await native.invoke('open_doc_window', { kind, title: docWindowTitle(t(info.title)), width: info.width, height: info.height, dark }); } catch (error) { showError('error.docWindow', error); }
  return undefined;
}
function closeDocFrames() { for (const kind of Object.keys(DOC_KINDS)) if (popups.frames.has(docLabel(kind))) popups.close(docLabel(kind)); }

// ───────────────────────── drag & drop (files from the system)

function setDropActive(active) { if (state.dropActive === active) return; state.dropActive = active; root.classList.toggle('drop-active', active); }

async function handleDroppedPaths(paths) {
  for (const p of paths) {
    const [isFile] = await native.invoke('src_is_file', { paths: [p] }).catch(() => [true]);
    if (isFile) await openFile(p);
    else if (await ask({ kind: 'folder', icon: 'folder', title: t('drop.folderTitle'), message: t('drop.folder', { name: baseName(p) }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'project', label: t('project.new'), icon: 'projectNew', primary: true }] }) === 'project') { await projects.create({ name: baseName(p), roots: [p] }); enterProject(); }
  }
}

// ───────────────────────── events

function bindShellEvents() {
  root.querySelectorAll('[data-split="left"], [data-split="right"]').forEach((splitter) => splitter.addEventListener('pointerdown', (event) => {
    const side = splitter.dataset.split;
    if ((side === 'left' && !settings().showLeftPanel) || (side === 'right' && !settings().showRightPanel)) return;
    event.preventDefault();
    const key = side === 'left' ? 'leftWidth' : 'rightWidth';
    const startWidth = settings()[key];
    pointerDrag(event, {
      cursor: 'col-resize',
      move: (dx) => { const width = Math.max(side === 'left' ? PANEL_MIN.left : PANEL_MIN.right, Math.min(900, startWidth + (side === 'left' ? dx : -dx))); root.style.setProperty(side === 'left' ? '--left-width' : '--right-width', `${width}px`); state.settings[key] = width; },
      end: (e, moved) => { if (moved) { updateSettings({ [key]: settings()[key] }, { quiet: true }); fitToolbar(); renderRight(); for (const tab of docs.tabs) tab.editor?.measure(); } },
    });
  }));
  root.querySelector('[data-split="bottom"]')?.addEventListener('pointerdown', (event) => {
    if (!settings().showBottomPanel) return;
    event.preventDefault();
    const startH = settings().bottomHeight;
    pointerDrag(event, { cursor: 'row-resize', move: (dx, dy) => { const hgt = Math.max(PANEL_MIN.bottom, Math.min(window.innerHeight * 0.6, startH - dy)); root.style.setProperty('--bottom-height', `${hgt}px`); state.settings.bottomHeight = Math.round(hgt); }, end: (e, moved) => { if (moved) { updateSettings({ bottomHeight: settings().bottomHeight }, { quiet: true }); for (const tab of docs.tabs) tab.editor?.measure(); } } });
  });
  root.querySelector('#menubar')?.addEventListener('mousedown', (event) => {
    if (!desktop || event.button !== 0 || !event.target.closest?.('[data-window-drag]')) return;
    event.preventDefault();
    if (event.detail === 2) appWindow?.toggleMaximize().catch(() => {}); else native.invoke('window_drag', {}).catch(() => {});
  });
  root.querySelector('[data-resize-grip]')?.addEventListener('pointerdown', (event) => { if (event.button !== 0) return; event.preventDefault(); native.invoke('window_drag', { edge: 'SouthEast' }).catch(() => appWindow?.startResizeDragging('SouthEast').catch(() => {})); });
  // tabs can be reordered by dragging
  const list = root.querySelector('.ws-tab-list');
  let dragId = null;
  list.addEventListener('dragstart', (e) => { const el = e.target.closest('.ws-tab'); dragId = el?.dataset.tab ?? null; e.dataTransfer?.setData('text/x-mysrc-tab', dragId ?? ''); });
  list.addEventListener('dragover', (e) => { if (dragId) e.preventDefault(); });
  list.addEventListener('drop', (e) => {
    const el = e.target.closest('.ws-tab');
    if (!dragId || !el || el.dataset.tab === dragId) return;
    e.preventDefault();
    const from = docs.tabs.findIndex((x) => x.id === dragId);
    const to = docs.tabs.findIndex((x) => x.id === el.dataset.tab);
    const [moved] = docs.tabs.splice(from, 1);
    docs.tabs.splice(to, 0, moved);
    dragId = null;
    renderTabs();
  });
}

function bindEvents() {
  root.addEventListener('click', async (event) => {
    const target = event.target;
    const menu = target.closest('[data-menu]');
    if (menu) { const name = menu.dataset.menu; if (state.lastMenuClose.name === name && Date.now() - state.lastMenuClose.at < 300) return undefined; return openMenubarMenu(name); }
    const subChip = target.closest('[data-menu-sub]');
    if (subChip) return showMenu(menuItems(SUBMENUS[subChip.dataset.menuSub].items), anchorBelow(subChip), 'context', { header: { icon: SUBMENUS[subChip.dataset.menuSub].icon, title: t(`submenu.${subChip.dataset.menuSub}`) } });
    if (target.closest('[data-home]')) return toggleStart();
    const start = target.closest('[data-start]');
    if (start && !start.disabled) return onStartAction(start);
    if (target.closest('[data-toolbar-more]')) return showToolbarMore(target.closest('[data-toolbar-more]'));
    const apply = target.closest('[data-compare-apply]');
    if (apply) return applyCompareSide(apply.dataset.compareApply);
    if (target.closest('[data-preview-refresh]')) { const tb = activeTab(); if (tb?.kind === 'preview') schedulePreview(tb, 0); return undefined; }
    if (target.closest('[data-doc-symbol]')) return run('symbolInFile');
    if (target.closest('#right-panel .right-body') && await right.click(target, event)) return undefined;
    if (target.closest('#bottom-panel .problems-list') && await bottom.click(target, event)) return undefined;
    const command = target.closest('[data-command]');
    if (command && !command.disabled) { const id = command.dataset.command; const anchored = ['themeMenu', 'runTools'].includes(id); return run(id, { anchor: anchored ? anchorBelow(command.closest('.split-button') ?? command) : undefined }); }
    const windowControl = target.closest('[data-window]');
    if (windowControl) return windowButton(windowControl.dataset.window);
    const leftTab = target.closest('[data-left-tab]');
    if (leftTab) return updateSettings({ showLeftPanel: true });
    const rightTab = target.closest('[data-right-tab]');
    if (rightTab) return showRightTab(rightTab.dataset.rightTab);
    const bottomTab = target.closest('[data-bottom-tab]');
    if (bottomTab) return showBottomTab(bottomTab.dataset.bottomTab);
    const tabStep = target.closest('[data-tab-step]');
    if (tabStep) { const l = root.querySelector('.ws-tab-list'); l.scrollBy({ left: Number(tabStep.dataset.tabStep) * Math.max(160, l.clientWidth * 0.6) }); setTimeout(() => renderTabs(), 350); return undefined; }
    const tabClose = target.closest('[data-tab-close]');
    if (tabClose) { event.stopPropagation(); const tab = docs.tabs.find((x) => x.id === tabClose.dataset.tabClose); return tab ? docs.close(tab) : undefined; }
    const tabEl = target.closest('.ws-tab');
    if (tabEl) { if (tabEl.dataset.tab !== docs.activeId) docs.activate(tabEl.dataset.tab); return undefined; }
    if (target.closest('#left-panel .left-explorer') && explorer.click(target)) return undefined;
    const log = target.closest('[data-log]');
    if (log) { const e = state.log[Number(log.dataset.log)]; if (e?.detail) copyText(`${e.text}\n${e.detail}`); return undefined; }
    return undefined;
  });
  root.addEventListener('dblclick', (event) => {
    if (event.target.closest('#left-panel .left-explorer') && explorer.dblclick(event.target)) return;
    if (event.target.closest('#right-panel .right-body') && right.dblclick(event.target)) return;
    if (event.target.closest('.ws-tabs') && !event.target.closest('.ws-tab, button')) newFile();
  });
  root.addEventListener('auxclick', (event) => { const tabEl = event.target.closest('.ws-tab'); if (event.button === 1 && tabEl) { event.preventDefault(); const tab = docs.tabs.find((x) => x.id === tabEl.dataset.tab); if (tab) docs.close(tab); } });

  root.addEventListener('input', (event) => {
    const target = event.target;
    if (target.closest('#right-panel') && right.input(target)) return;
    if (target.closest('#left-panel') && explorer.input(target)) return;
    if ('startSpeed' in target.dataset) { target.parentElement.querySelector('output').textContent = `${target.value}`; state.settings.animationSpeed = Number(target.value); }
    if ('startOpacity' in target.dataset) { target.parentElement.querySelector('output').textContent = `${target.value}%`; root.querySelector('.start-inner')?.style.setProperty('--start-card-alpha', `${target.value}%`); }
    if (target.matches?.('.start-speed input[type="range"]')) syncSliderSteps(target.parentElement);
  });
  root.addEventListener('change', (event) => {
    const target = event.target;
    if ('startToggle' in target.dataset) return updateSettings({ showStartPage: target.checked }, { quiet: true });
    if ('startSpeed' in target.dataset) return updateSettings({ animationSpeed: Number(target.value) }, { quiet: true });
    if ('startOpacity' in target.dataset) return updateSettings({ startCardOpacity: Number(target.value) }, { quiet: true });
    if ('startRandom' in target.dataset) return updateSettings({ animationRandom: target.checked }, { quiet: true });
    if ('startInterval' in target.dataset) { startBackgroundChangedAt = Date.now(); return updateSettings({ animationInterval: Number(target.value) }, { quiet: true }); }
    return undefined;
  });

  const sliderStep = (button) => {
    const input = button.parentElement.querySelector('input[type="range"]');
    if (!input) return false;
    const before = input.value;
    input.value = String(Math.max(Number(input.min), Math.min(Number(input.max), Number(input.value) + Number(button.dataset.sliderStep) * Number(input.step || 1))));
    if (input.value === before) return false;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  root.addEventListener('pointerdown', (event) => {
    const step = event.target.closest?.('[data-slider-step]');
    if (step && event.button === 0 && !step.disabled) {
      event.preventDefault();
      if (!sliderStep(step)) return;
      let timer = setTimeout(function again() { if (sliderStep(step)) timer = setTimeout(again, 90); }, 420);
      const stop = () => { clearTimeout(timer); window.removeEventListener('pointerup', stop, true); };
      window.addEventListener('pointerup', stop, true);
    }
  });

  root.addEventListener('contextmenu', (event) => {
    if (event.target.closest('.cm-editor, .hx-view')) return undefined;
    const editable = event.target.closest('input:not([type="range"]):not([type="checkbox"]), textarea');
    if (editable) { event.preventDefault(); return textContextMenu(editable, event); }
    event.preventDefault();
    const xpMenu = event.target.closest('#left-panel .left-explorer') ? explorer.menu(event.target) : null;
    if (xpMenu) return showMenu(xpMenu.items, anchorAt(event), 'context', { handlers: xpMenu.handlers, header: xpMenu.header });
    const symMenu = event.target.closest('#right-panel') ? right.menu(event.target) : null;
    if (symMenu) return showMenu(symMenu.items, anchorAt(event), 'context', { handlers: symMenu.handlers, header: symMenu.header });
    const tabEl = event.target.closest('.ws-tab');
    if (tabEl) return tabMenu(event, tabEl.dataset.tab);
    if (event.target.closest('#bottom-panel')) return showMenu(menuItems(['showMessages', 'bottom:results', 'bottom:context', 'bottom:output', 'clearMessages', '-', 'bottomPanel']), anchorAt(event), 'context', { header: { icon: 'panelBottom', title: t('bottom.title') } });
    if (event.target.closest('#start-page')) return showMenu(menuItems(['open', 'newFile', 'projectNew', 'sampleProject', '-', 'shuffleBackground', 'backgroundImage', '-', 'tutorial', 'about']), anchorAt(event), 'context', { header: { icon: 'home', title: t('action.startPage') } });
    if (event.target.closest('#statusbar')) return showMenu(menuItems(['statusBar', 'overwrite', 'goto', '-', { sub: 'eols' }, { sub: 'encodings' }, { sub: 'languages' }, '-', 'theme', 'language']), anchorAt(event), 'context', { header: { icon: 'statusBar', title: t('action.statusBar') } });
    return showMenu(menuItems(['newFile', 'open', 'commandPalette', '-', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', '-', 'settings', 'about']), anchorAt(event), 'context', { header: { icon: 'code', title: APP_NAME } });
  });

  window.addEventListener('resize', frameThrottle(() => { fitToolbar(); if (desktop && state.minWidth && window.innerWidth < state.minWidth - 1) native.setMinimumSize(state.minWidth, 600).catch(() => {}); }));
  document.addEventListener('keydown', onKeyDown, true);
  // Macro recording: what is typed into the editor (before the editor handles it).
  document.addEventListener('keydown', (event) => { if (recorder.recording && !playing && event.target.closest?.('.cm-editor') && !event.isComposing) recorder.key(event); }, true);
  document.addEventListener('compositionend', (event) => { if (recorder.recording && !playing && event.target.closest?.('.cm-editor')) recorder.text(event.data); }, true);
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) { const previous = state.settings; state.settings = loadSettings(globalThis.localStorage); applySettings(previous); }
    else if (event.key === RECENT_KEY) { state.recent = loadJson(RECENT_KEY, []); if (onStart()) renderStartPage(); }
    else if (event.key === TEMPLATES_KEY) renderRightSoon();
  });
  window.addEventListener('beforeunload', (event) => { saveSession(); if (!desktop && docs.tabs.some((x) => x.doc.modified)) { event.preventDefault(); event.returnValue = ''; } });
  if (!desktop) {
    let depth = 0;
    const hasFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');
    document.addEventListener('dragenter', (event) => { if (hasFiles(event)) { depth += 1; setDropActive(true); event.preventDefault(); } });
    document.addEventListener('dragover', (event) => { if (hasFiles(event)) event.preventDefault(); });
    document.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) setDropActive(false); });
    document.addEventListener('drop', async (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault(); depth = 0; setDropActive(false);
      const items = [...(event.dataTransfer?.items ?? [])];
      const files = [...(event.dataTransfer?.files ?? [])];
      for (const [i, file] of files.entries()) {
        const handle = await items[i]?.getAsFileSystemHandle?.().catch(() => null);
        if (handle?.kind === 'directory') { await projects.create({ name: handle.name, handle }).catch((e) => showError('error.project', e)); continue; }
        const tab = await withProgress('progress.open', file.name, () => docs.openWebFile(file, handle?.kind === 'file' ? handle : null), { delay: 150 }).catch((error) => showError('error.open', error, file.name));
        if (tab?.kind === 'text') projects.indexText(indexKey(tab), tab.editor.text(), tab.doc.lang);
      }
    });
  }
  setInterval(() => { const clock = root.querySelector('#status-clock'); if (clock) clock.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }, 15000);
}

/** Ctrl+key: [key, shift, alt, command]. Keys the editor itself handles (Ctrl+D, Ctrl+/, Ctrl+] …) also run here, the same command. */
const SHORTCUTS = [
  ['n', false, false, 'newFile'], ['n', false, true, 'newOfLanguage'], ['o', false, false, 'open'], ['s', false, false, 'save'], ['s', true, false, 'saveAs'], ['s', false, true, 'saveAll'], ['w', false, false, 'close'],
  ['z', false, false, 'undo'], ['y', false, false, 'redo'], ['z', true, false, 'redo'], ['x', false, false, 'cut'], ['c', false, false, 'copy'], ['v', false, false, 'paste'], ['v', true, false, 'pasteHistory'],
  ['a', false, false, 'selectAll'], ['l', false, false, 'selectLine'], ['d', false, false, 'selectNext'], ['l', true, false, 'selectAllMatches'], ['d', true, false, 'duplicateLine'], ['k', true, false, 'deleteLine'],
  ['f', false, false, 'find'], ['h', false, false, 'replace'], ['f', true, false, 'findInFiles'], ['h', true, false, 'replaceInFiles'], ['g', false, false, 'goto'], ['r', false, false, 'symbolInFile'], ['t', false, false, 'symbolBrowse'],
  ['o', true, false, 'projectFiles'], ['r', true, false, 'smartRename'], ['e', true, false, 'relationWindow'], ['b', false, false, 'gotoBracket'], ['b', true, false, 'selectBracket'], ['u', false, false, 'upper'], ['u', true, false, 'lower'],
  ['k', false, false, 'compare'], ['x', true, false, 'hexMode'], ['w', true, false, 'preview'], ['\\', false, false, 'splitView'], ['j', true, false, 'joinLines'], ['m', true, false, 'macroRecord'], ['g', true, false, 'macroPlay'], ['y', true, false, 'script'],
  ['p', false, false, 'print'], ['p', true, false, 'commandPalette'], [',', false, false, 'settings'], ['l', false, true, 'language'], ['/', false, false, 'toggleComment'], [']', false, false, 'indent'], ['[', false, false, 'outdent'],
  ['!', true, false, 'leftPanel'], ['1', true, false, 'leftPanel'], ['@', true, false, 'rightPanel'], ['2', true, false, 'rightPanel'], ['j', false, false, 'bottomPanel'], ['*', true, false, 'showWhitespace'], ['8', true, false, 'showWhitespace'],
  ['f', false, true, 'remote'], ['t', false, true, 'console'],
  ['=', false, false, 'zoomIn'], ['+', false, false, 'zoomIn'], ['-', false, false, 'zoomOut'], ['0', false, false, 'zoomReset'], ['i', false, false, 'expandSelection'],
  ['tab', false, false, 'nextTab'], ['tab', true, false, 'prevTab'], ['q', false, false, 'exit'], ['f2', false, false, 'bookmarkToggle'], ['f2', true, false, 'bookmarksClear'], ['f3', false, false, 'findWordNext'], ['f3', true, false, 'findWordPrev'],
];
/** Ctrl+key the editor keeps (its own key bindings do the same and know about several carets). */
const EDITOR_OWN = new Set(['d', 'l', '/', ']', '[', 'i', 'enter', ' ', 'arrowup', 'arrowdown', 'home', 'end', 'arrowleft', 'arrowright', 'backspace', 'delete']);

function onKeyDown(event) {
  const key = event.key.toLowerCase();
  if (tutorial?.active && key === 'escape') { event.preventDefault(); tutorial.stop(); return; }
  if (paletteOpen() || event.isComposing) return;
  const inEditor = Boolean(event.target.closest?.('.cm-editor'));
  const inHex = Boolean(event.target.closest?.('.hx-view'));
  const editing = !inEditor && !inHex && event.target.closest?.('input, textarea, select, [contenteditable="true"]');
  const mod = event.ctrlKey || event.metaKey;
  if (mod && event.altKey && !event.shiftKey && (key === 'arrowup' || key === 'arrowdown')) { if (inEditor) { event.preventDefault(); run(key === 'arrowup' ? 'cursorAbove' : 'cursorBelow'); } return; }
  if (mod) {
    if (editing && ['x', 'c', 'v', 'z', 'y', 'a'].includes(key)) return;
    if (inHex && ['z', 'y', 'a'].includes(key)) return;
    if (inEditor && EDITOR_OWN.has(key) && !event.shiftKey) { if (!event.altKey && key === 'd' && !playing) recorder.command('selectNext'); return; }
    const k = event.code === 'Backslash' ? '\\' : key;
    const shortcut = SHORTCUTS.find(([kk, shift, alt]) => kk === k && shift === event.shiftKey && alt === event.altKey);
    if (shortcut) { event.preventDefault(); event.stopPropagation(); run(shortcut[3]); }
    return;
  }
  // Alt+C: column mode, Alt+Z: word wrap, Alt+←/→: back/forward, Alt+Shift+I: carets on lines (by key position, so other layouts work too)
  if (event.altKey && !event.shiftKey && event.code === 'KeyC') { event.preventDefault(); run('columnMode'); return; }
  if (event.altKey && !event.shiftKey && event.code === 'KeyZ') { event.preventDefault(); run('wordWrap'); return; }
  if (event.altKey && event.shiftKey && event.code === 'KeyI') { event.preventDefault(); run('splitLines'); return; }
  if (event.altKey && event.shiftKey && event.code === 'KeyA' && inEditor) { event.preventDefault(); run('blockComment'); return; }
  if (event.altKey && !event.shiftKey && (key === 'arrowleft' || key === 'arrowright')) { event.preventDefault(); run(key === 'arrowleft' ? 'navBack' : 'navForward'); return; }
  if (key === 'insert' && (inEditor || inHex)) { event.preventDefault(); run('overwrite'); return; }
  const fkeys = { f1: event.shiftKey ? 'tutorial' : 'about', f2: event.shiftKey ? 'bookmarkPrev' : 'bookmarkNext', f3: event.shiftKey ? 'findPrev' : 'findNext', f7: 'insertDateTime', f8: event.shiftKey ? 'diffPrev' : 'diffNext', f11: 'fullscreen', f12: event.shiftKey ? 'references' : 'jumpDefinition' };
  if (fkeys[key] && !event.altKey) { event.preventDefault(); run(fkeys[key]); return; }
  if (editing && key === 'escape') event.target.blur();
  if (inEditor && key === 'escape' && !event.defaultPrevented) { const ed = activeEditor(); if (ed && ed.view.state.selection.ranges.length > 1) { ed.view.dispatch({ selection: EditorSelection.single(ed.view.state.selection.main.head) }); } }
}

// ───────────────────────── popup actions

function bindPopupActions() {
  popups.on('error', (error) => showError('error.unexpected', error));
  popups.on('report-error', (data) => showError(data.titleKey ?? 'error.unexpected', Object.assign(new Error(data.message), { stack: data.detail ?? '' }), data.context ?? ''));
  popups.on('choose-background', () => chooseBackground());
  popups.on('clear-background', () => removeBackground());
  popups.on('shuffle-background', () => shuffleBackground());
  popups.on('open-recent', (data) => { const entry = state.recent.find((x) => x.path === data.path); if (entry) openRecent(entry); else if (desktop) openFile(data.path); });
  popups.on('notice', (data) => notify(data.kind ?? 'info', data.text));
  popups.on('open-settings', (data) => popups.open('settings', { tab: data.tab ?? 'general', themeGroup: data.themeGroup }));
  popups.on('start-tutorial', () => startTutorial());
  popups.on('show-start', () => showStartPage(true));
  popups.on('progress-cancel', (data) => { popups.actions.get(`cancel:${data.op}`)?.(); });
  popups.on('open-external', (data) => native.openExternal(data.url));
  popups.on('print-content', () => sendPrintContent());
  popups.on('print-run', (job) => runPrint(job));
  popups.on('doc-print', (data) => printHelpDoc(data));
  popups.on('tool', (data) => toolHost.handle(data));
  popups.on('raise-test-panic', () => native.invoke('raise_test_panic').catch((error) => showError('error.unexpected', error)));
}

// ───────────────────────── tutorial, welcome

let tutorial = null;
async function startTutorial(options = {}) {
  tutorial ??= new Tutorial(appApi, root.querySelector('#tutorial-layer'));
  state.tutorial = tutorial;
  updateSettings({ tutorialOffered: true }, { quiet: true });
  await tutorial.start(options);
}

/** The welcome window (start the tutorial?) belongs to the start page: it opens over it, and leaving it closes the window (renderAll). */
async function openWelcome() {
  if (!onStart()) showStartPage(true);
  updateSettings({ tutorialOffered: true }, { quiet: true });
  const result = await popups.open('welcome', {});
  if (result?.choice === 'tutorial') startTutorial();
  else if (result?.choice === 'sample') openSample('c');
}

// ───────────────────────── start-up

/** What the tutorial and the tests use. */
const appApi = {
  state, t, run, commands, popups, notify, showError, ask, settings, updateSettings, renderAll, copyText, withProgress, showStartPage,
  core, isDesktop: desktop, docs, projects, intel, right, bottom, toolHost, activeTab, activeDoc, activeEditor, indexKey,
  openSample, openFile, openIndexed, openCompare, openTool, anchorBelow, importSourceInsight, importWordfile, encryptDocument, decryptDocument, compareWithSaved, compareWithBackup, askPassword, openMenubarMenu, showMenu, openDocWindow, closeDocFrames, showReferences,
  version: () => state.info?.version ?? VERSION,
  setRightTab: showRightTab, setBottomTab: showBottomTab,
  takeDoc: () => docs.tabs.map((x) => x.id),
  putDoc: async (saved) => { for (const tab of [...docs.tabs]) if (!(saved ?? []).includes(tab.id)) await docs.close(tab, { force: true }); renderAll(); },
};

async function start() {
  renderShell();
  bindShellEvents();
  bindEvents();
  bindPopupActions();
  useWindows(popups);
  // Every long core call (indexing, find in files, references …) shows the progress popup when it is still running after a moment.
  setLongCallHook((method, args, exec) => withProgress(`progress.method.${method}`, activeDoc()?.name ?? '', (op) => exec(op), { delay: 500, cancellable: true }));
  configurePlatform({ defaultDir: () => settings().lastDirectory, dark: () => resolveTheme(settings().theme, prefersDark(), settings().customTheme).dark, title: () => `${activeDoc()?.name ?? 'source'} — ${APP_NAME}` });
  await popups.init();
  const welcomeLikely = desktop && settings().showWelcome && settings().showStartPage !== false && !globalThis.__MYSRC_NO_WELCOME && !new URLSearchParams(location.search).has('nowelcome');
  if (welcomeLikely) popups.prewarm('welcome');
  state.info = await native.appInfo().catch(() => null);
  state.instance = await native.instanceInfo().catch(() => ({ first: true, others: 0 }));
  if (settings().animationRandom) updateSettings({ animation: randomAnimation(settings().animation) }, { quiet: true });
  setInterval(tickStartBackground, 1000);
  native.setBackendLanguage(settings().language);
  state.showStart = true;
  applySettings({});
  await loadBackground();
  if (!desktop) await loadWasm().catch((error) => showError('error.core', error));
  state.languages = await core('languages').catch(() => []);
  state.encodings = await core('encodings').catch(() => []);
  applyUserLanguages();

  if (desktop) {
    appWindow.onCloseRequested(async (event) => {
      if (state.quitting) return;
      event.preventDefault();
      if (await confirmExit()) { state.quitting = true; await native.quitApp(); }
    });
    getCurrentWebview().onDragDropEvent((event) => {
      const { type } = event.payload;
      if (type === 'enter' || type === 'over') setDropActive(true);
      else if (type === 'leave') setDropActive(false);
      else if (type === 'drop') { setDropActive(false); handleDroppedPaths(event.payload.paths ?? []); }
    });
    native.listen('fatal-error', (fatal) => { const error = new Error(fatal.message); error.stack = [fatal.location, fatal.backtrace].join('\n'); showError('error.fatal', error, fatal.location); });
    native.listen('tool-output', (data) => { if (data.op === bottom.output.running) toolHostApp.appendOutput(data.text); });
  }

  trackMaximized();
  if (desktop) await appWindow.show();
  // Files on the command line ("Open with"), else the files (and the project) open last time.
  const startup = await native.startupFiles().catch(() => []);
  const session = loadJson(SESSION_KEY, null);
  if (startup.length) await handleDroppedPaths(startup);
  else if (desktop && settings().restoreSession && (state.instance?.first ?? true) && !settings().showStartPage) {
    if (session?.project) await projects.open(session.project).catch(() => {});
    const files = (session?.files ?? []).map((f) => (typeof f === 'string' ? { path: f } : f));
    const exists = await native.pathsExist(files.map((f) => f.path)).catch(() => []);
    let active = null;
    for (const [i, f] of files.entries()) if (exists[i]) { const tab = await openFile(f.path).catch(() => null); if (f.active) active = tab; }
    if (active) docs.activate(active.id);
  }
  state.showStart = !docs.tabs.length;
  renderAll();
  setupAutoSave();
  const welcome = settings().showWelcome && onStart() && !globalThis.__MYSRC_NO_WELCOME && !new URLSearchParams(location.search).has('nowelcome');
  if (welcome) openWelcome(); else if (welcomeLikely) popups.close('welcome');
  if (desktop) {
    if (!welcome) await appWindow.setFocus();
    const warm = () => { popups.prewarm('menu').then(() => popups.prewarm('progress', { warm: true })); };
    if (welcome) popups.whenDrawn('welcome', 1500).then(() => setTimeout(warm, 200)); else setTimeout(warm, 400);
  }
}

// Test hook: E2E suites and the smoke script drive the app through this.
window.__mysrc = {
  state, t, commands, popups, run, core, docs, projects, intel, right, bottom, toolHost, remote, git, userLangs, consolePanel,
  menus: { MENUS, SUBMENUS, TOOLBAR, enabled: (id) => commandEnabled(id) },
  app: appApi,
  tutorial: () => tutorial,
  startBackground: () => startBackground,
};

start()
  .catch((error) => showError('error.unexpected', error, 'start'))
  .finally(() => { if (desktop) appWindow.show().then(() => appWindow.setFocus()).catch(() => {}); });
