// Main window: the title row with the menus, the toolbar, the side panels (files, search, bookmarks,
// tags | backlinks, outgoing links, outline, properties, local graph), the workspace with its panes
// and tabs (notes, canvases, graphs, files), the status bar and the start page. A vault is a folder
// of Markdown notes (desktop: a folder on disk; web: a folder the browser may use, or the browser's
// own storage). notes/*.js hold the views and the vault session; this file wires them together.
import { getCurrentWebview, getCurrentWindow } from './platform/tauriapi.js';
import { addRecent, loadRecent, removeRecent, storeRecent } from './domain/recent.js';
import {
  ANIMATIONS, CORE_PLUGINS, loadSettings, motionFactor, PANEL_MAX, PANEL_MIN, BOTTOM_MAX, RECENT_DIRS_KEY, RECENT_KEY, SESSION_KEY, STORAGE_KEY, storeSettings, VAULTS_KEY, ZOOM,
} from './domain/settings.js';
import { switchFlag } from './flags.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import * as native from './platform/native.js';
import { PopupHost } from './platform/popups.js';
import { appDiagramPalette, applyFont, applyTheme, CUSTOM, DARK_THEMES, LIGHT_THEMES, randomThemeId, resolveTheme, SYSTEM, themeName } from './themes.js';
import { canvasSvg } from './domain/canvasimage.js';
import { escapeHtml, frameThrottle, keyLabel, pointerDrag } from './ui/dom.js';
import { AnimatedBackground } from './ui/background.js';
import { startPageHtml } from './ui/startpage.js';
import { startBoard } from './ui/startboard.js';
import { captureScreen, dropCapture, playScreen, popupOptions, screenChanging, screenOptions } from './ui/transition.js';
import { STEPS as TUTORIAL_STEPS, Tutorial } from './ui/tutorial.js';
import { DOC_KINDS, docLabel, docWindowTitle } from './domain/helpdocs.js';
import { DesktopVault, BrowserVault, FolderVault, hasFolderAccess } from './platform/vault.js';
import { VaultSession, isConfigPath } from './notes/session.js';
import { Workspace } from './notes/workspace.js';
import { openPopoutWindow } from './notes/popout.js';
import { Panes, LEFT_PANES, RIGHT_PANES, propertyValue, PROPERTY_TYPES, fileIcon as fileIconOf } from './notes/panes.js';
import { HoverPreview } from './notes/hover.js';
import { Slides } from './notes/slides.js';
import { AudioRecorder, canRecord } from './notes/recorder.js';
import { normalizeGraphSettings } from './notes/graphview.js';
import { BASE_TEMPLATE } from './notes/baseview.js';
import { buildSite, EXPORT_CSS, htmlToPdf, noteHtmlDocument, notesPrintHtml } from './notes/publish.js';
import { parseWikiTarget } from './domain/markdown.js';
import { splitFrontmatter } from './domain/frontmatter.js';
import { formatDate, applyTemplate, addDays } from './domain/dates.js';
import { basename, cleanName, dirname, extname, IMAGE_EXTENSIONS, isBase, isCanvas, isImage, isAudio, isVideo, isPdf, isNote, join, normalize, stem, uniquePath } from './domain/paths.js';
import { fuzzy } from './domain/search.js';
import { normalizeKey, keyFromEvent, effectiveKeys } from './domain/hotkeys.js';
import { buildSampleVault, sampleStartNote, SAMPLE_VAULTS } from './domain/samples.js';
import { zip } from './export/files.js';
import { blockAround, chartDataFromTable, chartDataFromText, dataToMarkdown, findTable, LINE_SORTS, plainCell, sortLines, sortTableRows } from './domain/datatable.js';

const root = document.querySelector('#app');
const desktop = native.isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const popups = new PopupHost();
popups.effect = (kind) => popupOptions(state.settings, kind);
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const VERSION = native.BUILD.version;
const APP_ICON = new URL('../assets/icon-256.png', import.meta.url).href;
const lang = () => getLanguage();

const loadVaultList = () => { try { const list = JSON.parse(globalThis.localStorage?.getItem(VAULTS_KEY) ?? '[]'); return Array.isArray(list) ? list.filter((v) => v && v.id && v.kind) : []; } catch { return []; } };
const storeVaultList = (list) => { try { globalThis.localStorage?.setItem(VAULTS_KEY, JSON.stringify(list.slice(0, 40))); } catch { /* storage full */ } };

const state = {
  settings: loadSettings(globalThis.localStorage),
  recent: loadRecent(globalThis.localStorage),
  vaults: loadVaultList(),
  notice: null,
  /** what the app reported, newest last: { kind, text, at } — shown in the bottom panel's log */
  log: [],
  info: null,
  openMenu: null,
  lastMenuClose: { name: null, at: 0 },
  quitting: false,
  dropActive: false,
  minWidth: 0,
  maximized: false,
  showStart: true,
  session: null,
  vaultEntry: null,
  dynamicMenus: new Map(),
  loading: null,
};

const panes = new Panes(null);
let workspace = null;
let hover = null;
let slides = null;
const recorder = new AudioRecorder();

const session = () => state.session;
const hasVault = () => Boolean(state.session);
const activeView = () => (state.showStart ? null : workspace?.activeView ?? null);
const activePath = () => activeView()?.path ?? null;
const noteView = () => { const v = activeView(); return v?.type === 'note' ? v : null; };
const editorOf = () => { const v = noteView(); return v && v.mode !== 'reading' ? v.editor : null; };
const plugin = (id) => state.settings.plugins?.[id] !== false;

// ───────────────────────── notices & errors

let noticeTimer = 0;
function notify(kind, text) {
  state.notice = { kind, text, at: Date.now() };
  state.log.push(state.notice);
  if (state.log.length > 300) state.log.splice(0, state.log.length - 300);
  renderStatus();
  if (state.settings.showBottomPanel && state.settings.bottomPane === 'log') renderBottom();
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderStatus(); }, kind === 'error' ? 12000 : 6000);
}

function formatError(error) {
  const text = native.errorText(error);
  if (/^[a-z]+\.[a-zA-Z.]+$/.test(text) && t(text) !== text) return { message: t(text), detail: error?.detail ?? '' };
  return { message: text, detail: error?.stack && !String(error.stack).startsWith(text) ? error.stack : error?.stack?.split('\n').slice(1).join('\n') ?? '' };
}

/** Shows an error in its own popup (details can be copied) and in the status bar. */
function showError(titleKey, error, context = '') {
  const { message, detail } = formatError(error);
  console.error(titleKey, error);
  notify('error', `${t(titleKey)}: ${message}`);
  const info = state.info;
  return popups.open('error', {
    title: t(titleKey), message, detail: detail ?? '', context, time: new Date().toLocaleString(),
    app: info ? `${info.name} ${info.version} (${info.web ? 'web' : `${info.os}/${info.arch}`}, ${info.commit})` : `MyMDShare ${VERSION}`,
  });
}

window.addEventListener('error', (event) => showError('error.unexpected', event.error ?? event.message, event.filename ? `${event.filename}:${event.lineno}` : ''));
window.addEventListener('unhandledrejection', (event) => showError('error.unexpected', event.reason));

// ───────────────────────── vaults

function rememberVault(entry) {
  const list = loadVaultList().filter((v) => v.id !== entry.id);
  state.vaults = [{ ...entry, opened: Date.now() }, ...list];
  storeVaultList(state.vaults);
}

function forgetVault(id) {
  state.vaults = loadVaultList().filter((v) => v.id !== id);
  storeVaultList(state.vaults);
  if (id.startsWith('folder:')) native.forgetWebHandle(id);
  if (state.showStart) renderStartPage();
}

async function vaultFor(entry) {
  if (entry.vault) return entry.vault;
  if (entry.kind === 'desktop') return new DesktopVault(entry.path);
  if (entry.kind === 'browser') return new BrowserVault(entry.key, entry.name);
  if (entry.kind === 'folder') {
    const handle = entry.handle ?? (await native.loadWebHandle(entry.id));
    if (!handle) throw new Error(t('vault.handleLost'));
    return new FolderVault(handle);
  }
  throw new Error(`Unknown vault kind: ${entry.kind}`);
}

/** Opens a vault (a registry entry: { id, kind, name, path | key | handle }). */
async function openVaultEntry(entry, { start = null } = {}) {
  if (state.loading) return false;
  const vault = await vaultFor(entry);
  if (state.session && state.session.id !== vault.id) await closeVault({ keepStart: true });
  if (state.session?.id === vault.id) { showStartPage(false); return true; }
  state.loading = { name: entry.name, done: 0, total: 0 };
  renderStatus();
  const next = new VaultSession(vault, {
    settings: () => state.settings,
    events: {
      changed: (paths, kind) => sessionChanged(paths, kind),
      progress: (done, total) => { state.loading = { name: entry.name, done, total }; renderStatus(); },
    },
  });
  try {
    await next.load();
  } catch (error) {
    state.loading = null;
    renderStatus();
    throw error;
  }
  state.loading = null;
  state.session = next;
  state.vaultEntry = entry;
  panes.app = appApi;
  if (!entry.temporary) {
    // The registry keeps how to find the vault again (not the vault object or the folder handle).
    const { handle, vault: own, ...saved } = entry;
    void handle; void own;
    rememberVault({ ...saved, name: vault.name || entry.name });
    // Only the first copy keeps the session: a later window must not change what the next start reopens.
    if (!state.instance || state.instance.first) try { globalThis.localStorage?.setItem(SESSION_KEY, JSON.stringify({ vault: entry.id })); } catch { /* ignore */ }
  }
  stopWatch = vault.onChange((paths) => scheduleRefresh(paths));
  beginScreenChange('main');
  state.showStart = false;
  renderAll();
  const layout = next.config.app.layout;
  if (layout && !start) await workspace.restore(layout);
  if (!workspace.activeTab || start) {
    const first = start ?? next.index.notes.find((p) => /^(readme|index|home|start here|welcome|시작하기|색인)\.md$/i.test(basename(p))) ?? next.index.notes[0];
    if (first) await openFile(first); else await workspace.open({ type: 'empty' });
  }
  if (state.settings.openDailyOnStart && plugin('dailyNotes')) await openDaily();
  notify('success', t('notice.vaultOpened', { name: next.name, count: next.index.notes.length }));
  renderAll();
  return true;
}

let stopWatch = () => {};

async function closeVault({ keepStart = false } = {}) {
  if (!state.session) return;
  await saveLayoutNow();
  for (const view of workspace.views()) await view.save?.();
  stopWatch();
  stopWatch = () => {};
  hover?.closeAll();
  panes.localGraph?.destroy();
  panes.localGraph = null;
  await workspace.closeAll();
  state.session = null;
  state.vaultEntry = null;
  if (!keepStart) showStartPage(true);
}

/** Opens a folder as a vault (desktop: any folder; web: a folder the browser may use). */
async function openFolderVault(path = null) {
  if (desktop) {
    const folder = path ?? (await native.chooseFolder(state.settings.lastDirectory));
    if (!folder) return false;
    updateSettings({ lastDirectory: folder }, { quiet: true });
    return openVaultEntry({ id: String(folder), kind: 'desktop', path: String(folder), name: basename(String(folder).replace(/\\/g, '/')) });
  }
  if (!hasFolderAccess()) {
    notify('info', t('vault.noFolderAccess'));
    return createVaultAsk();
  }
  let handle;
  try { handle = await globalThis.showDirectoryPicker({ mode: 'readwrite' }); } catch { return false; }
  const id = `folder:${handle.name}`;
  await native.storeWebHandle(id, handle);
  return openVaultEntry({ id, kind: 'folder', name: handle.name, handle });
}

async function openVaultById(id) {
  const entry = loadVaultList().find((v) => v.id === id);
  if (!entry) return false;
  if (entry.kind === 'desktop') {
    const [exists] = await native.pathsExist([entry.path]);
    if (!exists) { notify('error', t('vault.missing', { path: entry.path })); forgetVault(id); return false; }
  }
  try { return await openVaultEntry(entry); } catch (error) { showError('error.openVault', error, entry.path ?? entry.name); return false; }
}

/** A new, empty vault: on the desktop a folder under Documents/MyMDShare (or one chosen), on the web in the browser. */
async function createVault(name, where = desktop ? 'desktop' : 'browser') {
  const clean = cleanName(name) || 'Vault';
  if (where === 'desktop' || (desktop && where !== 'browser')) {
    const base = String(await native.invoke('default_vault_root'));
    let path = `${base}${base.includes('\\') ? '\\' : '/'}${clean}`;
    for (let n = 2; (await native.pathsExist([path]))[0]; n++) path = `${base}${base.includes('\\') ? '\\' : '/'}${clean} ${n}`;
    await native.invoke('create_folder', { path });
    return openVaultEntry({ id: path, kind: 'desktop', path, name: basename(path.replace(/\\/g, '/')) });
  }
  if (where === 'folder') return openFolderVault();
  const key = `${clean}-${Date.now().toString(36)}`;
  return openVaultEntry({ id: `browser:${key}`, kind: 'browser', key, name: clean });
}

async function createVaultAsk() {
  const name = await prompt(t('vaults.namePrompt'), '', { title: t('action.newVault'), icon: 'vault' });
  if (!name) return false;
  try { return await createVault(name); } catch (error) { showError('error.openVault', error, name); return false; }
}

/** A sample vault: written once (desktop: Documents/MyMDShare/<name>; web: the browser) and opened. */
async function openSampleVault(id = 'guide') {
  const L = lang();
  const { name, files } = buildSampleVault(id, L);
  const start = sampleStartNote(id, L);
  try {
    if (desktop) {
      const base = String(await native.invoke('default_vault_root'));
      const sep = base.includes('\\') ? '\\' : '/';
      const path = `${base}${sep}${name}`;
      const [exists] = await native.pathsExist([path]);
      const vault = new DesktopVault(path);
      if (!exists) {
        await native.invoke('create_folder', { path });
        for (const [file, text] of Object.entries(files)) await vault.write(file, text);
      }
      return await openVaultEntry({ id: path, kind: 'desktop', path, name }, { start: exists ? null : start });
    }
    const key = `sample-${id}-${L}`;
    const vault = new BrowserVault(key, name);
    const entries = await vault.open();
    const fresh = !entries.some((e) => !e.dir);
    if (fresh) for (const [file, text] of Object.entries(files)) await vault.write(file, text);
    return await openVaultEntry({ id: `browser:${key}`, kind: 'browser', key, name }, { start: fresh ? start : null });
  } catch (error) {
    return showError('error.openVault', error, name);
  }
}

async function manageVaults() {
  const result = await popups.open('vaults', {
    vaults: loadVaultList(), current: state.session?.id ?? null, web: !desktop, folderAccess: hasFolderAccess(),
  });
  if (!result) return;
  if (result.open) await openVaultById(result.open);
  else if (result.openFolder) await openFolderVault();
  else if (result.sample) await sampleMenu();
  else if (result.create) { try { await createVault(result.create.name, result.create.where); } catch (error) { showError('error.openVault', error, result.create.name); } }
}

function sampleMenu(anchor = null) {
  const handlers = Object.fromEntries(SAMPLE_VAULTS.map((s) => [`custom:sample:${s.id}`, () => openSampleVault(s.id)]));
  return showMenu(SAMPLE_VAULTS.map((s) => ({ id: `custom:sample:${s.id}`, label: s[lang()][0], icon: s.icon })), anchor ?? anchorBelow(root.querySelector('[data-menu="file"]')), 'context', { handlers, header: { icon: 'sample', title: t('start.samples') } });
}

// ───────────────────────── changes

let refreshTimer = 0;
let pendingPaths = new Set();
function scheduleRefresh(paths) {
  for (const p of paths ?? []) pendingPaths.add(p);
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    const s = state.session;
    if (!s) return;
    const list = [...pendingPaths];
    pendingPaths = new Set();
    let changed;
    try { changed = await s.refresh(list); } catch { return; }
    if (!changed.length || s !== state.session) return;
    for (const path of changed) {
      if (!s.exists(path)) { await workspace.fileDeleted(path); continue; }
      for (const tab of workspace.tabsOf(path)) tab.view?.externalChange?.();
    }
    afterVaultChange();
  }, 250);
}

let changeTimer = 0;
/** The session wrote, created, renamed or deleted something: panels and other views catch up (once per burst). */
function sessionChanged() {
  clearTimeout(changeTimer);
  changeTimer = setTimeout(afterVaultChange, 300);
}

function afterVaultChange() {
  const current = activeView();
  for (const view of workspace?.views() ?? []) if (view !== current || view.type !== 'note') view.vaultChanged?.();
  panes.vaultChanged();
  refreshPanels();
  renderStatus();
}

function refreshPanels() {
  renderLeft();
  renderRight();
  renderBottom();
}

let layoutTimer = 0;
function saveVaultState() {
  clearTimeout(layoutTimer);
  layoutTimer = setTimeout(saveLayoutNow, 800);
}

async function saveLayoutNow() {
  clearTimeout(layoutTimer);
  const s = state.session;
  if (!s || !workspace) return;
  s.config.app.layout = workspace.toJSON();
  await s.saveConfig('app');
}

// ───────────────────────── opening files and links

function stateFor(path, extra = {}) {
  if (isCanvas(path)) return { type: 'canvas', path, ...extra };
  if (isBase(path)) return { type: 'base', path, ...extra };
  if (isNote(path)) return { type: 'note', path, ...extra };
  return { type: 'file', path, ...extra };
}

async function openFile(path, { newLeaf = false, line = null, sub = null, mode = null, where = null } = {}) {
  if (!state.session || !path) return null;
  if (state.showStart) showStartPage(false);
  const extra = {};
  if (line != null) extra.line = line;
  if (sub) extra.sub = sub;
  if (mode) extra.mode = mode;
  const view = await workspace.open(stateFor(path, extra), { where: where ?? (newLeaf ? 'tab' : false) });
  if (line != null && view?.revealLine) view.revealLine(line);
  if (sub && view?.revealSub) view.revealSub(sub);
  rememberRecentNote(path);
  return view;
}

function rememberRecentNote(path) {
  const s = state.session;
  if (!s || state.vaultEntry?.temporary || (!isNote(path) && !isCanvas(path))) return;
  const key = `${s.id}::${path}`;
  const list = loadRecent(globalThis.localStorage).filter((item) => item.path !== key);
  state.recent = [{ path: key, key, vaultId: s.id, vaultName: s.name, title: stem(path), at: Date.now(), web: !desktop, notePath: path }, ...list].slice(0, 10);
  storeRecent(globalThis.localStorage, state.recent);
}

async function openRecent(key) {
  const item = loadRecent(globalThis.localStorage).find((r) => r.path === key);
  if (!item) return;
  const [vaultId, path] = key.split('::');
  if (state.session?.id !== vaultId && !(await openVaultById(vaultId))) return;
  if (state.session.exists(path)) await openFile(path);
  else notify('error', t('notice.fileMissing', { name: path }));
}

const EXTERNAL = /^[a-z][a-z0-9+.-]*:/i;

/** A link clicked in a note: an external address, another note (made when it does not exist yet), a heading or block. */
async function openLink(href, from = '', { newLeaf = false } = {}) {
  const s = state.session;
  if (!s || !href) return;
  const raw = String(href);
  if (EXTERNAL.test(raw) && !/^file:/i.test(raw)) {
    // Web pages open in a tab of their own when the web viewer is on and set to take links.
    if (/^https?:/i.test(raw) && plugin('webViewer') && state.settings.webLinksInApp) { await workspace.open({ type: 'web', url: raw }, { where: newLeaf ? 'split' : 'tab' }); return; }
    native.openExternal(raw);
    return;
  }
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch { /* keep */ }
  const { path: linkPath, sub } = parseWikiTarget(decoded);
  if (!linkPath && sub) { const view = activeView(); view?.revealSub?.(sub); return; }
  let target = s.index.resolve(linkPath, from);
  // A linked file that is not a note: its own program, or a download on the web.
  if (target && !isNote(target) && !isCanvas(target) && !isBase(target)) { await openAttachment(target); return; }
  if (!target) {
    const name = linkPath.includes('.') && !/\.md$/i.test(linkPath) && extname(linkPath) ? linkPath : `${linkPath.replace(/\.md$/i, '')}.md`;
    const folder = name.includes('/') ? '' : s.newNoteFolder(from);
    try { target = await s.create(join(folder, name), ''); } catch (error) { showError('error.save', error, name); return; }
    notify('success', t('notice.noteCreated', { name: stem(target) }));
  }
  await openFile(target, { newLeaf, sub });
}

/** The web viewer: a page (asked for) in a new tab. */
async function openWebViewer(url = null) {
  const address = url ?? await prompt(t('web.prompt'), 'https://');
  if (!address || !address.trim() || address.trim() === 'https://') return;
  await workspace.open({ type: 'web', url: address.trim() }, { where: 'tab' });
}

/** A web page kept as a note: its title and a link to it. */
async function webToNote(url, title) {
  const s = state.session;
  if (!s) return;
  const name = cleanName(title || 'web') || 'web';
  const path = await s.create(join(s.newNoteFolder(activePath() ?? ''), `${name}.md`), `---\nsource: ${url}\ncreated: ${formatDate(new Date(), 'YYYY-MM-DD')}\n---\n# ${name}\n\n[${url}](${url})\n`);
  notify('success', t('notice.noteCreated', { name: stem(path) }));
  await openFile(path, { newLeaf: true });
}

function openExternal(url) { native.openExternal(url).catch((error) => showError('error.openExternal', error, url)); }

async function openWithDefault(path) {
  const s = state.session;
  if (!s) return;
  if (desktop && s.vault.root) {
    const sep = String(s.vault.root).includes('\\') ? '\\' : '/';
    native.openExternal(`${s.vault.root}${sep}${path.split('/').join(sep)}`).catch((error) => showError('error.openExternal', error, path));
  } else {
    const url = await s.url(path);
    globalThis.open(url, '_blank', 'noopener');
  }
}

// ───────────────────────── notes: create, rename, move, delete

async function newNote({ where = null, folder = null, name = null, text = '' } = {}) {
  const s = state.session;
  if (!s) return null;
  const base = folder ?? s.newNoteFolder(activePath() ?? '');
  const path = await s.create(join(base, `${name ?? t('note.untitled')}.md`), text);
  const view = await openFile(path, { where: where ?? false, newLeaf: !where && Boolean(activeView()?.dirty) });
  // A new note's title is selected for typing its name.
  view?.el.querySelector('[data-inline-title]')?.focus();
  selectAllIn(view?.el.querySelector('[data-inline-title]'));
  return path;
}

function selectAllIn(element) {
  if (!element) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  const sel = globalThis.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

async function newCanvas(folder = null) {
  const s = state.session;
  if (!s) return;
  const path = await s.create(join(folder ?? s.newNoteFolder(activePath() ?? ''), `${t('canvas.untitled')}.canvas`), JSON.stringify({ nodes: [], edges: [] }, null, '\t'));
  await openFile(path);
}

/** A new base (database view of notes) in the folder, opened. */
async function newBase(folder = null) {
  const s = state.session;
  if (!s) return;
  const name = t('bases.untitled');
  const path = await s.create(join(folder ?? s.newNoteFolder(activePath() ?? ''), `${name}.base`), BASE_TEMPLATE(t('bases.type.table')));
  await openFile(path);
}

async function newFolder(parent = null) {
  const s = state.session;
  if (!s) return;
  const base = parent ?? (panes.selectedFolder || s.folderOf(activePath() ?? ''));
  const path = await s.createFolder(join(base, t('files.newFolderName')));
  panes.revealPath(join(path, 'x'));
  panes.renaming = path;
  showLeft('files');
}

/** Renames a file or folder (name only; links to it follow when Settings › Files says so). */
async function renameFile(path, newName) {
  const s = state.session;
  if (!s) return null;
  const name = cleanName(newName);
  if (!name) return null;
  const target = join(dirname(path), name);
  if (target === path) return path;
  if (s.taken(target) && target.toLowerCase() !== path.toLowerCase()) { notify('error', t('notice.nameTaken', { name })); throw new Error('taken'); }
  return movePath(path, target);
}

async function movePath(from, to) {
  const s = state.session;
  try {
    await activeViewFor(from)?.save?.();
    const result = await s.rename(from, to);
    workspace.fileRenamed(result.moved);
    for (const changed of result.changed ?? []) for (const tab of workspace.tabsOf(changed)) tab.view?.externalChange?.();
    if (result.changed?.length) notify('info', t('notice.linksUpdated', { count: result.changed.length }));
    refreshPanels();
    return result.path;
  } catch (error) {
    showError('error.rename', error, from);
    return null;
  }
}

const activeViewFor = (path) => workspace?.tabsOf(path)[0]?.view ?? null;

async function moveFileAsk(path = activePath()) {
  const s = state.session;
  if (!s || !path) return;
  const folders = ['', ...s.index.folders.filter((f) => !f.startsWith('.') && f !== path && !f.startsWith(`${path}/`))];
  const result = await popups.open('switcher', { mode: 'folder', files: folders.map((f) => ({ path: f })), title: t('action.moveFile') });
  if (result?.path == null) return;
  const target = uniquePath(join(result.path, basename(path)), (p) => s.taken(p));
  await movePath(path, target);
}

async function duplicateFile(path = activePath()) {
  const s = state.session;
  if (!s || !path) return;
  await activeViewFor(path)?.save?.();
  const copy = await s.copy(path);
  await openFile(copy);
}

async function deleteFile(path = activePath()) {
  const s = state.session;
  if (!s || !path) return;
  const folder = s.index.isFolder(path);
  if (state.settings.confirmDelete) {
    const mode = state.settings.deleteMode;
    const choice = await ask({
      icon: 'trash', title: t(folder ? 'confirm.deleteFolderTitle' : 'confirm.deleteFileTitle'), message: t(`confirm.deleteMode.${mode}`, { name: basename(path) }), items: [path],
      buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'delete', label: t('confirm.delete'), icon: 'trash', danger: true, primary: true }],
    });
    if (choice !== 'delete') return;
  }
  try {
    await workspace.fileDeleted(path);
    await s.delete(path);
    notify('success', t('notice.deleted', { name: basename(path) }));
    refreshPanels();
  } catch (error) {
    showError('error.delete', error, path);
  }
}

async function revealInSystem(path = activePath()) {
  const s = state.session;
  if (!s?.vault.canReveal) return;
  await s.vault.reveal(path ?? '').catch((error) => showError('error.openExternal', error, path));
}

function copyPath(path = activePath()) {
  if (path) copyText(path);
}

async function copyText(text) {
  try { await native.clipboardWrite(String(text ?? '')); notify('success', t('notice.copied')); } catch (error) { showError('error.clipboard', error); }
}

// ───────────────────────── daily notes, unique notes, random note, templates

async function openDaily(offset = 0) {
  const s = state.session;
  if (!s) return;
  if (offset) {
    const days = s.dailyNotes();
    const current = activePath();
    const at = days.indexOf(current);
    const next = at < 0 ? (offset < 0 ? days[days.length - 1] : null) : days[at + offset];
    if (next) await openFile(next); else notify('info', t('notice.noDaily'));
    return;
  }
  try { await openFile(await s.daily(new Date())); } catch (error) { showError('error.save', error, s.dailyPath()); }
}

async function openUniqueNote() {
  const s = state.session;
  if (!s) return;
  try { await openFile(await s.uniqueNote()); } catch (error) { showError('error.save', error); }
}

async function openRandomNote() {
  const s = state.session;
  const notes = s?.index.notes.filter((p) => p !== activePath()) ?? [];
  if (!notes.length) { notify('info', t('notice.noNotes')); return; }
  await openFile(notes[Math.floor(Math.random() * notes.length)]);
}

async function insertTemplate() {
  const s = state.session;
  const editor = editorOf();
  if (!s || !editor) { notify('info', t('notice.editNoteFirst')); return; }
  const result = await popups.open('templates', { templates: s.templates(), folder: state.settings.templatesFolder });
  if (!result?.template) return;
  const template = await s.read(result.template);
  const view = noteView();
  const text = applyTemplate(template, { title: stem(view.path), dateFormat: state.settings.templateDateFormat, timeFormat: state.settings.templateTimeFormat, language: lang() });
  // A template's front matter joins the note's (the note's own values win).
  const tpl = splitFrontmatter(text);
  const own = splitFrontmatter(view.editor.value);
  if (tpl.frontmatter && Object.keys(tpl.frontmatter).length) {
    const { setFrontmatter } = await import('./domain/frontmatter.js');
    const merged = setFrontmatter(view.editor.value, { ...tpl.frontmatter, ...(own.frontmatter ?? {}) });
    view.editor.setValue(merged, { keepHistory: true });
    view.changed(merged);
    view.editor.replaceSelection(tpl.body);
  } else editor.replaceSelection(text);
}

// ───────────────────────── note composer (merge, extract)

async function mergeNote(path = activePath()) {
  const s = state.session;
  if (!s || !path || !isNote(path)) return;
  const files = s.index.notes.filter((p) => p !== path).map((p) => ({ path: p, mtime: s.index.files.get(p)?.mtime }));
  const result = await popups.open('switcher', { mode: 'merge', files, title: t('action.mergeNote') });
  if (!result?.path) return;
  await activeViewFor(path)?.save?.();
  const into = result.path;
  const text = splitFrontmatter(await s.read(path)).body;
  const target = await s.read(into);
  await s.write(into, `${target.replace(/\s*$/, '')}\n\n${text.trim()}\n`);
  const moved = await s.rename(path, into).catch(() => null);
  void moved;
  // The merged note is gone; links to it now point at the note it went into (rename rewrote them).
  if (s.exists(path)) await s.delete(path);
  await workspace.fileDeleted(path);
  for (const tab of workspace.tabsOf(into)) tab.view?.externalChange?.();
  await openFile(into);
  notify('success', t('notice.merged', { from: stem(path), into: stem(into) }));
}

async function extractSelection() {
  const s = state.session;
  const view = noteView();
  const editor = editorOf();
  if (!s || !editor) return;
  const text = editor.selectedText();
  if (!text.trim()) { notify('info', t('notice.selectText')); return; }
  const firstLine = text.trim().split('\n')[0].replace(/^#+\s*/, '').slice(0, 60);
  const name = await prompt(t('composer.extractPrompt'), cleanName(firstLine) || t('note.untitled'), { title: t('action.extractSelection'), icon: 'extract' });
  if (!name) return;
  const path = await s.create(join(s.newNoteFolder(view.path), `${cleanName(name)}.md`), `${text.trim()}\n`);
  editor.replaceSelection(s.linkTo(path, view.path));
  notify('success', t('notice.extracted', { name: stem(path) }));
}

/** Note composer: the heading at (or above) the cursor and everything under it become a note of their own. */
async function extractHeading() {
  const s = state.session;
  const view = noteView();
  const editor = editorOf();
  if (!s || !editor) return;
  const lines = editor.lines;
  let start = editor.cursor().line;
  while (start >= 0 && !/^#{1,6}\s/.test(lines[start])) start--;
  if (start < 0) { notify('info', t('notice.noHeading')); return; }
  const level = /^(#+)/.exec(lines[start])[1].length;
  let end = start + 1;
  while (end < lines.length && !(/^(#{1,6})\s/.test(lines[end]) && /^(#+)/.exec(lines[end])[1].length <= level)) end++;
  const title = lines[start].replace(/^#+\s*/, '').trim();
  const name = await prompt(t('composer.extractPrompt'), cleanName(title) || t('note.untitled'), { title: t('action.extractHeading'), icon: 'extractHeading' });
  if (!name) return;
  const body = lines.slice(start + 1, end).join('\n').replace(/^\n+|\n+$/g, '');
  const path = await s.create(join(s.newNoteFolder(view.path), `${cleanName(name)}.md`), `${body}\n`);
  // The heading stays; what was under it becomes a link to the new note.
  const keep = `${lines[start]}\n${s.linkTo(path, view.path)}`;
  const last = end - 1;
  editor.replaceRange(end < lines.length ? `${keep}\n` : keep, { line: start, ch: 0 }, end < lines.length ? { line: end, ch: 0 } : { line: last, ch: lines[last].length });
  notify('success', t('notice.extracted', { name: stem(path) }));
}

/** Ctrl+S: the active file is written now (it is also saved on its own as you type). */
async function saveActive() {
  const view = activeView();
  if (!view?.save) return;
  await view.save();
  notify('success', t('notice.fileSaved', { name: view.title?.() ?? '' }));
}

/** Add file property: the properties pane opens with its name field ready. */
function addPropertyCommand() {
  showRight('properties');
  setTimeout(() => root.querySelector('[data-prop-new]')?.focus(), 60);
}

/** Clear file properties: the front matter of the active note goes (after asking). */
async function clearProperties() {
  const view = noteView();
  if (!view) return;
  const { frontmatter, body } = splitFrontmatter(view.text);
  if (!frontmatter) return;
  const choice = await ask({
    icon: 'propertyClear', title: t('action.clearProperties'), message: t('properties.clearConfirm', { name: stem(view.path) }),
    buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'clear', label: t('action.clearProperties'), icon: 'propertyClear', danger: true, primary: true }],
  });
  if (choice !== 'clear') return;
  view.setText(body.replace(/^\n+/, ''));
  notify('success', t('notice.propertiesCleared'));
}

/** Alt+Enter: the link, embed, web address or tag at the cursor is opened (Ctrl+Alt+Enter: in a new tab). */
function followLinkAtCursor(newTab) {
  const view = noteView();
  const editor = editorOf();
  if (!view || !editor) return;
  const { line, ch } = editor.cursor();
  const text = editor.lines[line] ?? '';
  const patterns = [
    [/!?\[\[([^\]\n]+)\]\]/g, (m) => ({ href: m[1].split('|')[0] })],
    [/!?\[[^\]\n]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (m) => ({ href: m[1] })],
    [/<?(https?:\/\/[^\s<>)\]]+)>?/g, (m) => ({ href: m[1] })],
    [/(^|\s)#([\p{L}\p{N}_/-]+)/gu, (m) => ({ tag: m[2] })],
  ];
  for (const [re, pick] of patterns) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      if (ch >= m.index && ch <= m.index + m[0].length) {
        const found = pick(m);
        if (found.tag) { searchTag(found.tag); return; }
        let href = found.href;
        try { href = decodeURI(href); } catch { /* keep */ }
        openLink(href, view.path, { newLeaf: newTab });
        return;
      }
    }
  }
  notify('info', t('notice.noLinkAtCursor'));
}

/** Link with tab…: picks the tab the given one follows (and is followed by). */
async function linkTabAsk(tabId, anchor) {
  const tab = workspace.allTabs().find((x) => x.id === tabId);
  if (!tab) return;
  const others = workspace.allTabs().filter((x) => x !== tab);
  if (!others.length) return;
  const items = others.map((x) => ({ id: `tab:${x.id}`, label: `${x.view?.title?.() ?? x.state?.path ?? t('tabs.newTab')}${x.link && x.link === tab.link ? ` (${t('tabs.linked')})` : ''}`, icon: x.view?.icon?.() ?? 'note' }));
  const picked = await appApi.pickMenu(items, anchor ?? anchorBelow(root.querySelector(`[data-tab="${tabId}"]`) ?? root.querySelector('#view-host')), { icon: 'linkTab', title: t('tabs.pickLink') });
  if (!picked) return;
  workspace.linkTabs(tabId, picked.slice(4));
  notify('success', t('notice.tabsLinked'));
}

/** Open in new window (copy) / Move to new window. */
async function popOutTab(tabId, copy) {
  if (!tabId) return;
  const view = await workspace.popOut(tabId, { copy });
  if (!view) notify('error', t('notice.popoutBlocked'));
}

/** A window of its own for tabs (workspace.js asks): the page, its keys, menus and clicks. */
function openPopout(options) {
  const popout = openPopoutWindow({
    ...options,
    onKey: (event) => { if (slides?.active && slides.onKey(event)) { event.stopPropagation(); return; } onKeyDown(event); },
  });
  if (!popout) return null;
  // The same delegated events as the main page (commands, properties, links, context menus).
  const page = popout.host.parentElement;
  for (const [type, fn, opts] of rootListeners) page.addEventListener(type, fn, opts);
  return popout;
}

/** Bookmark all tabs: a group of bookmarks with every tab of a pane. */
function bookmarkAllTabs(leaf = workspace?.activeLeaf) {
  const s = state.session;
  if (!s || !leaf) return;
  const items = leaf.tabs.map((x) => x.view?.state?.() ?? x.state).filter((st) => st?.path).map((st) => ({ type: 'file', path: st.path }));
  if (!items.length) return;
  s.addBookmarkGroup(t('bookmarks.tabsGroup', { date: formatDate(new Date(), 'YYYY-MM-DD HH:mm') }), items);
  notify('success', t('notice.tabsBookmarked', { n: items.length }));
  renderLeft();
}

/** A bookmark group: each bookmark in a tab of its own. */
async function openBookmarkGroup(group) {
  if (!group?.items?.length) return;
  for (const b of state.session.allBookmarks(group.items)) {
    if (b.path && state.session.exists(b.path) && b.type !== 'folder') await openFile(b.path, { newLeaf: true, sub: b.sub ?? null });
  }
}

/** Vim's Ex commands (:w, :q, :e …) as the program's own. */
async function vimCommand(view, name, arg) {
  const tab = workspace.allTabs().find((x) => x.view === view);
  switch (name) {
    case 'save': await view.save?.(); notify('success', t('notice.fileSaved', { name: view.title?.() ?? '' })); return;
    case 'saveAll': for (const v of workspace.views()) await v.save?.(); notify('success', t('notice.allSaved')); return;
    case 'close': if (tab) await workspace.close(tab.id); return;
    case 'open': {
      const target = state.session?.index.resolve(arg, view.path);
      if (target) await openFile(target);
      else await newNote({ name: cleanName(arg.replace(/\.md$/i, '')) });
      return;
    }
    case 'split': await workspace.splitActive('column'); return;
    case 'vsplit': await workspace.splitActive('row'); return;
    case 'tabnew': if (arg) await vimCommand(view, 'open', arg); else await workspace.open({ type: 'empty' }, { where: 'tab' }); return;
    case 'bn': workspace.cycle(1); return;
    case 'bp': workspace.cycle(-1); return;
    case 'follow': followLinkAtCursor(false); return;
    default:
  }
}

// ───────────────────────── attachments

async function saveAttachmentFile(file, fromNote) {
  const s = state.session;
  const name = file.name && file.name !== 'image.png' ? file.name : `${t('attach.pasted')} ${formatDate(new Date(), 'YYYYMMDDHHmmss')}.${(file.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/\+.*$/, '')}`;
  const path = s.attachmentPath(name, fromNote);
  await s.writeBinary(path, new Uint8Array(await file.arrayBuffer()));
  return path;
}

/** Pasted or dropped files: saved as attachments; the embeds to put in the note. */
async function saveAttachments(files, fromNote) {
  const s = state.session;
  if (!s) return '';
  const links = [];
  for (const file of files) {
    try {
      const path = await saveAttachmentFile(file, fromNote);
      links.push(attachmentText(path, fromNote));
    } catch (error) {
      showError('error.attach', error, file.name);
    }
  }
  return links.join('\n');
}

/**
 * The text an attachment goes into a note with: a picture is shown (![[pic.png]]), any other file is a link
 * ([[report.pdf]]) that opens in its own program on the desktop or downloads on the web.
 */
function attachmentText(path, fromNote) {
  return state.session.linkTo(path, fromNote, { embed: isImage(path) });
}

/** Files picked from the disk (desktop paths) copied into the vault; their links. */
async function attachPaths(paths, fromNote) {
  const s = state.session;
  const links = [];
  for (const p of paths) {
    try {
      const data = await native.readBase64File(p, `op-${Date.now()}`);
      const target = s.attachmentPath(basename(String(p).replace(/\\/g, '/')), fromNote);
      await s.writeBinary(target, Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
      links.push(attachmentText(target, fromNote));
    } catch (error) {
      showError('error.attach', error, p);
    }
  }
  return links;
}

/** Attach a file… (any file: a link) or Insert a picture… (pictures only: shown in the note). */
async function attachFile({ images = false } = {}) {
  const s = state.session;
  const editor = editorOf();
  if (!s || !editor) { notify('info', t('notice.editNoteFirst')); return; }
  const from = noteView().path;
  let text = '';
  if (desktop) {
    const paths = await native.chooseFiles(state.settings.lastDirectory, images ? [{ name: t('attach.images'), extensions: IMAGE_EXTENSIONS }] : [], true);
    if (!paths?.length) return;
    text = (await attachPaths(paths, from)).join('\n');
  } else {
    const files = await native.pickWithInput(images ? 'image/*' : '*/*', true);
    if (!files?.length) return;
    text = await saveAttachments(files, from);
  }
  if (!text) return;
  editor.focus();
  editor.replaceSelection(blockText(editor, text));
}

/** Pictures go on lines of their own: a line break before and after where needed. */
function blockText(editor, text) {
  if (!/^!\[/.test(text)) return text;
  const { from, to } = editor.selectionRange();
  const before = editor.lines[from.line].slice(0, from.ch);
  const after = editor.lines[to.line].slice(to.ch);
  return `${before.trim() ? '\n' : ''}${text}${after.trim() ? '\n' : ''}`;
}

/** An attachment link followed: its own program (desktop) or a download (web). */
async function openAttachment(path) {
  const s = state.session;
  if (!s) return;
  if (desktop && s.vault.root) { await openWithDefault(path); return; }
  try {
    const url = await s.url(path);
    const a = document.createElement('a');
    a.href = url;
    a.download = basename(path);
    document.body.append(a);
    a.click();
    a.remove();
    notify('info', t('notice.downloaded', { name: basename(path) }));
  } catch (error) {
    showError('error.openExternal', error, path);
  }
}

// ───────────────────────── audio recorder

let recordTimer = 0;
async function toggleRecording() {
  const s = state.session;
  if (!s) return;
  if (!recorder.recording) {
    if (!canRecord()) { notify('error', t('recorder.unsupported')); return; }
    try { await recorder.start(); } catch (error) { showError('error.recorder', error); return; }
    notify('info', t('recorder.started'));
    recordTimer = setInterval(() => { renderStatus(); renderToolbarState(); }, 1000);
    renderToolbarState();
    renderStatus();
    return;
  }
  clearInterval(recordTimer);
  try {
    const result = await recorder.stop(state.settings.audioFormat);
    const from = noteView()?.path ?? '';
    const path = s.attachmentPath(`${t('recorder.name')} ${formatDate(new Date(), 'YYYYMMDDHHmmss')}.${result.extension}`, from);
    await s.writeBinary(path, result.bytes);
    const editor = editorOf();
    if (editor) editor.replaceSelection(`${s.linkTo(path, from, { embed: true })}\n`);
    notify('success', t('recorder.saved', { name: basename(path) }));
  } catch (error) {
    showError('error.recorder', error);
  }
  renderToolbarState();
  renderStatus();
}

// ───────────────────────── editing commands (the active note's editor)

function withEditor(fn) {
  const view = noteView();
  if (!view) { notify('info', t('notice.openNoteFirst')); return undefined; }
  if (view.mode === 'reading') view.setMode(state.settings.noteMode === 'reading' ? 'live' : state.settings.noteMode);
  const editor = view.editor;
  if (!editor) return undefined;
  const result = fn(editor, view);
  editor.focus();
  return result;
}

const wrap = (before, after = before) => () => withEditor((e) => e.toggleWrap(before, after));
const prefix = (kind) => () => withEditor((e) => e.setLinePrefix(kind));
const insertBlock = (text, back = 0) => () => withEditor((e) => {
  const cursor = e.cursor();
  const line = e.lines[cursor.line] ?? '';
  const lead = line.trim() ? '\n\n' : '';
  e.replaceSelection(`${lead}${text}`);
  if (back) { const c = e.cursor(); e.setSelection({ line: c.line, ch: Math.max(0, c.ch - back) }); }
});

/** [text](https://) around the selection, with the address selected to type over. */
function insertMdLink() {
  return withEditor((e) => {
    const selected = e.selectedText();
    const url = /^https?:\/\//.test(selected) ? selected : 'https://';
    const text = url === selected ? '' : selected;
    e.replaceSelection(`[${text}](${url})`);
    const c = e.cursor();
    if (!text) e.setSelection({ line: c.line, ch: c.ch - url.length - 3 });
    else e.setSelection({ line: c.line, ch: c.ch - 1 - url.length }, { line: c.line, ch: c.ch - 1 });
  });
}

/** "#" before the selection (spaces become "-"), or a "#" to type a tag after, which opens the tag list. */
function insertTagText() {
  return withEditor((e) => {
    const selected = e.selectedText().trim();
    const c = e.cursor();
    const before = (e.lines[c.line] ?? '').slice(0, c.ch);
    const space = before && !/\s$/.test(before) && !selected ? ' ' : '';
    e.replaceSelection(selected ? `#${selected.replace(/^#/, '').replace(/\s+/g, '-')}` : `${space}#`);
  });
}

function insertLink() {
  return withEditor((e) => {
    const selected = e.selectedText();
    if (selected) { e.replaceSelection(state.settings.useWikiLinks !== false ? `[[${selected}]]` : `[${selected}](${encodeURI(selected)}.md)`); return; }
    e.replaceSelection('[[]]');
    const c = e.cursor();
    e.setSelection({ line: c.line, ch: c.ch - 2 });
  });
}

function insertFootnote() {
  return withEditor((e) => {
    const used = [...e.value.matchAll(/\[\^(\d+)\]/g)].map((m) => Number(m[1]));
    const n = (used.length ? Math.max(...used) : 0) + 1;
    e.replaceSelection(`[^${n}]`);
    const end = { line: e.lines.length - 1, ch: e.lines[e.lines.length - 1].length };
    e.replaceRange(`${e.lines[end.line].trim() ? '\n' : ''}\n[^${n}]: `, end, end);
  });
}

async function insertEmbed() {
  const view = noteView();
  if (!view) return;
  const path = await pickFile({ title: t('action.embedFile') });
  if (path) withEditor((e) => e.replaceSelection(state.session.linkTo(path, view.path, { embed: true })));
}

const insertDate = () => withEditor((e) => e.replaceSelection(formatDate(new Date(), state.settings.templateDateFormat || 'YYYY-MM-DD', lang())));
const insertTime = () => withEditor((e) => e.replaceSelection(formatDate(new Date(), state.settings.templateTimeFormat || 'HH:mm', lang())));

const TABLE_TEXT = () => `| ${t('insert.column')} 1 | ${t('insert.column')} 2 | ${t('insert.column')} 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n`;

// ───────────────────────── find, search

function showLeft(pane) {
  if (!state.settings.showLeftPanel || state.settings.leftPane !== pane) updateSettings({ showLeftPanel: true, leftPane: pane });
  else renderLeft();
}

function showRight(pane) {
  if (!state.settings.showRightPanel || state.settings.rightPane !== pane) updateSettings({ showRightPanel: true, rightPane: pane });
  else renderRight();
}

function showSearch(query = null) {
  if (query != null) panes.searchQuery = query;
  showLeft('search');
  requestAnimationFrame(() => { const input = root.querySelector('[data-search-input]'); input?.focus(); input?.select?.(); });
}

function searchTag(tag) { showSearch(`tag:#${String(tag).replace(/^#/, '')}`); }

function findInNote(replace = false) {
  const view = activeView();
  if (view?.openFind) view.openFind(replace);
}

// ───────────────────────── bookmarks, workspaces

function bookmarkActive() {
  const s = state.session;
  const path = activePath();
  if (!s || !path) return;
  const added = s.toggleBookmark({ type: 'file', path });
  notify('success', t(added ? 'notice.bookmarked' : 'notice.unbookmarked', { name: stem(path) }));
  renderLeft();
  renderToolbarState();
}

async function saveWorkspaceAs() {
  const s = state.session;
  if (!s) return;
  const name = await prompt(t('workspace.namePrompt'), s.config.app.lastWorkspace ?? '', { title: t('action.workspaceSave'), icon: 'workspaceSave' });
  if (!name) return;
  s.config.workspaces[name] = { layout: workspace.toJSON(), left: state.settings.leftPane, right: state.settings.rightPane, showLeft: state.settings.showLeftPanel, showRight: state.settings.showRightPanel, saved: Date.now() };
  s.config.app.lastWorkspace = name;
  await s.saveConfig('workspaces');
  await s.saveConfig('app');
  notify('success', t('notice.workspaceSaved', { name }));
}

async function loadWorkspace(name) {
  const s = state.session;
  const saved = s?.config.workspaces[name];
  if (!saved) return;
  await workspace.restore(saved.layout);
  updateSettings({ leftPane: saved.left ?? state.settings.leftPane, rightPane: saved.right ?? state.settings.rightPane, showLeftPanel: saved.showLeft ?? true, showRightPanel: saved.showRight ?? true });
  s.config.app.lastWorkspace = name;
  s.saveConfig('app');
  notify('success', t('notice.workspaceLoaded', { name }));
}

function workspaceMenu(anchor) {
  const s = state.session;
  if (!s) return undefined;
  const names = Object.keys(s.config.workspaces).sort();
  const handlers = { 'custom:ws-save': () => saveWorkspaceAs() };
  const items = [{ id: 'custom:ws-save', label: t('action.workspaceSave'), icon: 'workspaceSave' }, { separator: true }];
  for (const name of names) {
    handlers[`custom:ws:${name}`] = () => loadWorkspace(name);
    items.push({ id: `custom:ws:${name}`, label: name, icon: 'workspace', checked: s.config.app.lastWorkspace === name });
  }
  if (names.length) {
    items.push({ separator: true });
    for (const name of names) {
      handlers[`custom:ws-del:${name}`] = async () => { delete s.config.workspaces[name]; await s.saveConfig('workspaces'); notify('info', t('notice.workspaceDeleted', { name })); };
      items.push({ id: `custom:ws-del:${name}`, label: t('workspace.delete', { name }), icon: 'trash' });
    }
  } else items.push({ id: 'custom:none', label: t('workspace.none'), icon: 'info', disabled: true });
  return showMenu(items, anchor ?? anchorFor('workspaceMenu'), 'context', { handlers, header: { icon: 'workspace', title: t('action.workspaceMenu') } });
}

// ───────────────────────── graph

async function openGraph(where = 'tab') {
  if (!state.session) return;
  if (state.showStart) showStartPage(false);
  const existing = workspace.allTabs().find((tab) => tab.state?.type === 'graph');
  if (existing) { await workspace.activate(existing.id); return; }
  await workspace.open({ type: 'graph' }, { where });
}

async function openLocalGraph() {
  const path = activePath();
  if (!path) return;
  await workspace.open({ type: 'localgraph', path }, { where: 'split' });
}

let graphPopupLocal = false;
function openGraphSettings(local = false) {
  graphPopupLocal = local;
  return popups.open('graphsettings', { local, settings: normalizeGraphSettings(state.session?.config.graph) });
}

let graphSaveTimer = 0;
function applyGraphSettings(settings) {
  const s = state.session;
  if (!s) return;
  s.config.graph = normalizeGraphSettings(settings);
  for (const view of workspace.views()) if (view.type === 'graph' || view.type === 'localgraph') view.rebuild();
  panes.localGraph?.rebuild();
  clearTimeout(graphSaveTimer);
  graphSaveTimer = setTimeout(() => s.saveConfig('graph'), 500);
}

// ───────────────────────── file recovery

const lastSnapshot = new Map();
function snapshotNote(view) {
  const s = state.session;
  if (!s || !plugin('fileRecovery') || !s.vault.snapshot) return;
  const now = Date.now();
  const key = `${s.id}::${view.path}`;
  if (now - (lastSnapshot.get(key) ?? 0) < state.settings.recoveryMinutes * 60000) return;
  lastSnapshot.set(key, now);
  s.vault.snapshot(view.path, view.text, state.settings.recoveryDays).catch(() => {});
}

async function openRecovery() {
  const s = state.session;
  if (!s) return;
  // The open notes get a snapshot first (so the newest state is in the list).
  for (const view of workspace.views()) if (view.type === 'note') await s.vault.snapshot(view.path, view.text, state.settings.recoveryDays).catch(() => {});
  const files = await s.vault.recoveredFiles().catch(() => []);
  const result = await popups.open('recovery', { notes: files.map((f) => ({ path: f.path, count: f.count, last: f.newest })), path: activePath() });
  if (!result?.restore) return;
  const { path, time } = result.restore;
  const text = await s.vault.snapshotText(path, time);
  const view = activeViewFor(path);
  if (view?.setText) view.setText(text); else await s.write(path, text);
  if (!view) await openFile(path);
  notify('success', t('notice.restored', { name: stem(path) }));
}

// ───────────────────────── export, print, share

const MIMES = { md: 'text/markdown', html: 'text/html', pdf: 'application/pdf', zip: 'application/zip', canvas: 'application/json', json: 'application/json', png: 'image/png', svg: 'image/svg+xml' };

/** Canvas › Save as image: the whole canvas as a PNG or SVG picture in the colours of the theme. */
async function exportCanvasImage(format, view = activeView()) {
  if (view?.type !== 'canvas') return;
  const s = state.session;
  const p = appDiagramPalette();
  const nodes = view.data.nodes.map((n) => {
    if (n.type !== 'file' || !n.file || !isNote(n.file)) return n;
    const text = s?.index.texts.get(n.file) ?? '';
    return { ...n, preview: splitFrontmatter(text).body.slice(0, 1200) };
  });
  const { svg, width, height } = canvasSvg({ nodes, edges: view.data.edges }, {
    theme: { bg: p.background, card: p.fill, text: p.color, muted: p.gridMajor, border: p.gridMajor, edge: p.line },
    title: (n) => stem(n.file ?? ''),
  });
  const name = `${stem(view.path)}.${format}`;
  try {
    const saved = format === 'svg' ? await saveOutput(name, 'svg', svg) : await saveOutput(name, 'png', await svgToPng(svg, width, height));
    if (saved) notify('success', t('notice.exported', { name: basename(String(saved)) }));
  } catch (error) { showError('error.export', error, name); }
}

/** An SVG drawn into a PNG (twice the size, at most 12000 pixels a side). */
async function svgToPng(svg, width, height) {
  const scale = Math.max(0.25, Math.min(2, 12000 / Math.max(width, height)));
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = Math.round(width * scale);
  c.height = Math.round(height * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

async function saveOutput(name, type, content) {
  if (desktop) {
    const dir = state.settings.lastDirectory;
    const path = await native.chooseSavePath(dir ? `${dir}${dir.includes('\\') ? '\\' : '/'}${name}` : name, [type]);
    if (!path) return null;
    if (typeof content === 'string') await native.writeTextFile(path, content, `op-${Date.now()}`);
    else await native.writeBase64File(path, bytesToB64(content), `op-${Date.now()}`);
    updateSettings({ lastDirectory: dirname(String(path).replace(/\\/g, '/')) }, { quiet: true });
    return path;
  }
  await native.saveFileWeb(content, { name, mime: MIMES[type] ?? 'application/octet-stream', saveAs: true });
  return name;
}

function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function exportScope(scope, path = activePath()) {
  const s = state.session;
  if (!s) return [];
  if (scope === 'note') return path && isNote(path) ? [path] : [];
  if (scope === 'linked') {
    if (!path) return [];
    const out = new Set([path]);
    for (const l of s.index.outgoing(path)) if (l.resolved && isNote(l.resolved)) out.add(l.resolved);
    for (const b of s.index.backlinks(path)) if (isNote(b.source)) out.add(b.source);
    return [...out];
  }
  if (scope === 'folder') { const folder = dirname(path ?? ''); return s.index.notes.filter((p) => dirname(p) === folder || (folder && p.startsWith(`${folder}/`)) || (!folder && !p.includes('/'))); }
  return s.index.notes.filter((p) => !p.startsWith(`${state.settings.templatesFolder}/`));
}

async function openExport(format = null) {
  const s = state.session;
  if (!s) return;
  await activeView()?.save?.();
  const path = activePath() && isNote(activePath()) ? activePath() : null;
  const counts = Object.fromEntries(['note', 'linked', 'folder', 'vault'].map((k) => [k, exportScope(k, path).length]));
  const result = await popups.open('export', { path, vaultName: s.name, counts, format });
  if (!result?.export) return;
  await runExport(result.export, path);
}

const MARGIN_PT = { none: 0, narrow: 24, normal: 48, wide: 72 };

async function runExport(options, path = activePath()) {
  const s = state.session;
  const paths = exportScope(options.scope, path);
  if (!paths.length) { notify('info', t('notice.nothingToExport')); return; }
  const baseName = paths.length === 1 ? stem(paths[0]) : options.scope === 'vault' ? s.name : `${stem(path ?? s.name)}+${paths.length - 1}`;
  try {
    let saved = null;
    if (options.format === 'md') {
      if (paths.length === 1) saved = await saveOutput(`${baseName}.md`, 'md', await s.read(paths[0]));
      else saved = await saveOutput(`${baseName}.zip`, 'zip', zip(await Promise.all(paths.map(async (p) => ({ name: p, data: await s.read(p) })))));
    } else if (options.format === 'html') {
      if (paths.length === 1) saved = await saveOutput(`${baseName}.html`, 'html', await noteHtmlDocument(s, paths[0], { lang: lang(), strictLineBreaks: state.settings.strictLineBreaks }));
      else saved = await saveOutput(`${baseName}.zip`, 'zip', zip(await Promise.all(paths.map(async (p) => ({ name: p.replace(/\.md$/, '.html'), data: await noteHtmlDocument(s, p, { lang: lang() }) })))));
    } else if (options.format === 'site') {
      const entries = await buildSite(s, paths, { title: options.title || s.name, lang: lang(), labels: { backlinks: t('pane.backlinks'), search: t('search.placeholder'), count: t('export.siteCount', { n: paths.length }) }, strictLineBreaks: state.settings.strictLineBreaks });
      saved = await saveOutput(`${cleanName(options.title || s.name)}-site.zip`, 'zip', zip(entries));
    } else {
      const html = await notesPrintHtml(s, paths, { strictLineBreaks: state.settings.strictLineBreaks, titles: options.showTitle !== false });
      const bytes = await withBusy(t('export.pdfBusy'), () => htmlToPdf(html, { paper: options.paper ?? 'A4', margin: MARGIN_PT[options.margin] ?? 48, title: baseName }));
      saved = await saveOutput(`${baseName}.pdf`, 'pdf', bytes);
    }
    if (saved) notify('success', t('notice.exported', { name: basename(String(saved).replace(/\\/g, '/')) }));
  } catch (error) {
    showError('error.export', error, baseName);
  }
}

async function withBusy(text, task) {
  notify('info', text);
  root.classList.add('busy');
  try { return await task(); } finally { root.classList.remove('busy'); }
}

async function openPrint(paths = null) {
  const s = state.session;
  if (!s) return;
  await activeView()?.save?.();
  const list = paths ?? exportScope('note');
  if (!list.length) { notify('info', t('notice.openNoteFirst')); return; }
  const html = await notesPrintHtml(s, list, { strictLineBreaks: state.settings.strictLineBreaks, titles: false });
  popups.open('print', { title: list.length === 1 ? stem(list[0]) : s.name, html, css: EXPORT_CSS.replace(/body\s*\{[^}]*\}/, ''), count: list.length });
}

// ───────────────────────── slides

async function startSlides() {
  const view = noteView();
  if (!view) { notify('info', t('notice.openNoteFirst')); return; }
  await view.save();
  slides ??= new Slides(appApi, root.querySelector('#presentation'));
  await slides.start(view.path, view.editor?.value ?? view.text);
}

// ───────────────────────── popups: prompt, pick a file

async function prompt(label, value = '', { title = label, icon: glyph = 'edit' } = {}) {
  const result = await popups.open('prompt', { title, label, value, icon: glyph });
  return result?.value?.trim() ? result.value.trim() : null;
}

async function pickFile({ notes = false, media = false, title = '' } = {}) {
  const s = state.session;
  if (!s) return null;
  const files = s.index.allFiles.filter((p) => !isConfigPath(p) && !p.startsWith('.') && (notes ? isNote(p) || isCanvas(p) || isBase(p) : media ? isImage(p) || isAudio(p) || isVideo(p) || isPdf(p) : true))
    .map((p) => ({ path: p, mtime: s.index.files.get(p)?.mtime }));
  const result = await popups.open('switcher', { mode: 'pick', files, title: title || t('switcher.pickTitle') });
  return result?.path ?? null;
}

async function quickSwitcher() {
  const s = state.session;
  if (!s) { notify('info', t('notice.openVaultFirst')); return; }
  const files = s.index.allFiles.filter((p) => !p.startsWith('.') && !s.index.isFolder(p) && (state.settings.showAllFiles || isNote(p) || isCanvas(p) || isBase(p)))
    .map((p) => ({ path: p, mtime: s.index.files.get(p)?.mtime, aliases: s.index.meta.get(p)?.aliases ?? [] }));
  const recent = loadRecent(globalThis.localStorage).filter((r) => r.vaultId === s.id).map((r) => r.notePath);
  const result = await popups.open('switcher', { mode: 'open', files, recent });
  if (!result) return;
  if (result.create) { await newNote({ name: cleanName(result.create.split('/').pop()), folder: result.create.includes('/') ? dirname(result.create) : null, where: result.newTab ? 'tab' : false }); return; }
  if (result.path) await openFile(result.path, { newLeaf: result.newTab });
}

function publishCatalog() {
  const keys = effectiveKeys(Object.entries(commands).map(([id, c]) => ({ id, defaultKey: c.key ?? '' })), state.settings.hotkeys);
  const list = Object.entries(commands).filter(([, c]) => !c.hidden).map(([id, c]) => ({ id, label: t(c.label), icon: c.icon, key: keys[id], defaultKey: c.key ?? '' }));
  try { globalThis.localStorage?.setItem('mymdshare.commands', JSON.stringify(list)); } catch { /* ignore */ }
  hotkeyMap = new Map();
  for (const [id, key] of Object.entries(keys)) if (key && !hotkeyMap.has(key)) hotkeyMap.set(key, id);
}

async function commandPalette() {
  publishCatalog();
  const enabled = Object.keys(commands).filter((id) => !commands[id].hidden && commandEnabled(id));
  const result = await popups.open('palette', { enabled });
  if (result?.command) await run(result.command);
}

/** "/" in a note: the formatting and insert commands that fit the typed text. */
function slashCommands(query) {
  const ids = ['heading1', 'heading2', 'heading3', 'bulleted', 'numbered', 'checklist', 'quote', 'codeBlock', 'mathBlock', 'table', 'callout', 'hr', 'footnote', 'mermaid', 'queryBlock',
    'insertLink', 'embedFile', 'insertDate', 'insertTime', 'insertTemplate', 'attachFile', 'insertImage', 'audioRecord', 'bold', 'italic', 'strike', 'highlight', 'codeInline', 'extractSelection'];
  return ids.filter((id) => commands[id] && commandEnabled(id)).map((id) => ({ id, label: t(commands[id].label), ...fuzzy(query, t(commands[id].label)) }))
    .filter((x) => x.score >= 0).sort((a, b) => (query ? b.score - a.score : 0)).slice(0, 20)
    .map((x) => ({ label: x.label, detail: commands[x.id].key ? keyLabel(commands[x.id].key) : '', icon: icon(commands[x.id].icon), run: () => setTimeout(() => run(x.id), 0) }));
}

// ───────────────────────── commands

const isNoteOpen = () => Boolean(noteView());
const isEditing = () => Boolean(noteView()) && noteView().mode !== 'reading';
const hasPath = () => Boolean(activePath());
const toggleSetting = (key) => updateSettings({ [key]: !state.settings[key] });

const commands = {
  // file
  newNote: { icon: 'noteNew', label: 'action.newNote', key: 'Ctrl+N', enabled: hasVault, run: () => newNote() },
  newNoteSplit: { icon: 'splitRight', label: 'action.newNoteSplit', enabled: hasVault, run: () => newNote({ where: 'split' }) },
  newCanvas: { icon: 'canvasNew', label: 'action.newCanvas', enabled: () => hasVault() && plugin('canvas'), run: () => newCanvas() },
  newBase: { icon: 'database', label: 'action.newBase', enabled: () => hasVault() && plugin('bases'), run: () => newBase() },
  newFolder: { icon: 'folderNew', label: 'action.newFolder', enabled: hasVault, run: () => newFolder() },
  uniqueNote: { icon: 'unique', label: 'action.uniqueNote', enabled: () => hasVault() && plugin('uniqueNote'), run: () => openUniqueNote() },
  openVault: { icon: 'folderOpen', label: 'action.openVault', key: 'Ctrl+Shift+O', run: () => openFolderVault() },
  newVault: { icon: 'vault', label: 'action.newVault', run: () => createVaultAsk() },
  manageVaults: { icon: 'vaultSwitch', label: 'action.manageVaults', run: () => manageVaults() },
  openSample: { icon: 'sample', label: 'action.openSample', run: (context) => sampleMenu(context?.anchor) },
  closeVault: { icon: 'close', label: 'action.closeVault', enabled: hasVault, run: () => closeVault() },
  startPage: { icon: 'home', label: 'action.startPage', key: 'Ctrl+Shift+H', checked: () => state.showStart, run: () => showStartPage(!state.showStart || !hasVault()) },
  renameFile: { icon: 'rename', label: 'action.renameFile', key: 'F2', enabled: hasPath, run: () => startRename(activePath()) },
  moveFile: { icon: 'move', label: 'action.moveFile', enabled: hasPath, run: () => moveFileAsk() },
  duplicateFile: { icon: 'duplicate', label: 'action.duplicateFile', enabled: hasPath, run: () => duplicateFile() },
  deleteFile: { icon: 'trash', label: 'action.deleteFile', enabled: hasPath, run: () => deleteFile() },
  revealInSystem: { icon: 'openExternal', label: desktop ? 'action.revealInSystem' : 'action.revealInSystemWeb', enabled: () => hasVault() && Boolean(state.session?.vault.canReveal), run: () => revealInSystem() },
  openWithDefault: { icon: 'openExternal', label: 'action.openWithDefault', enabled: hasPath, run: () => openWithDefault(activePath()) },
  copyPath: { icon: 'copyPath', label: 'action.copyPath', enabled: hasPath, run: () => copyPath() },
  setItemIcon: { icon: 'emojiTool', label: 'action.setItemIcon', enabled: hasPath, run: () => chooseItemIcon() },
  exportMenu: { icon: 'share', label: 'action.exportMenu', enabled: hasVault, run: (context) => showMenu(menuItems(SUBMENUS.exportTo.items), context?.anchor ?? anchorFor('exportMenu'), 'context', { header: { icon: 'share', title: t('submenu.exportTo') } }) },
  exportPdf: { icon: 'pdfExport', label: 'action.exportPdf', enabled: hasVault, run: () => openExport('pdf') },
  exportHtml: { icon: 'share', label: 'action.exportHtml', enabled: hasVault, run: () => openExport('html') },
  exportSite: { icon: 'website', label: 'action.exportSite', enabled: () => hasVault() && plugin('share'), run: () => openExport('site') },
  exportMarkdown: { icon: 'note', label: 'action.exportMarkdown', enabled: hasVault, run: () => openExport('md') },
  exportCanvasPng: { icon: 'exportImage', label: 'canvas.exportPng', enabled: () => activeView()?.type === 'canvas', run: () => exportCanvasImage('png') },
  exportCanvasSvg: { icon: 'svgFile', label: 'canvas.exportSvg', enabled: () => activeView()?.type === 'canvas', run: () => exportCanvasImage('svg') },
  print: { icon: 'print', label: 'action.print', enabled: isNoteOpen, run: () => openPrint() },
  save: { icon: 'save', label: 'action.save', key: 'Ctrl+S', enabled: () => Boolean(activeView()?.save) && !state.showStart, run: () => saveActive() },
  closeTab: { icon: 'close', label: 'action.closeTab', key: 'Ctrl+W', enabled: () => Boolean(workspace?.activeTab) && !state.showStart, run: () => workspace.close() },
  exit: { icon: 'exit', label: 'action.exit', key: 'Ctrl+Q', enabled: () => desktop, run: () => requestExit() },
  // edit
  undo: { icon: 'undo', label: 'action.undo', enabled: isEditing, run: () => withEditor((e) => e.undo()) },
  redo: { icon: 'redo', label: 'action.redo', enabled: isEditing, run: () => withEditor((e) => e.redo()) },
  find: { icon: 'search', label: 'action.find', key: 'Ctrl+F', enabled: isNoteOpen, run: () => findInNote(false) },
  replace: { icon: 'edit', label: 'action.replace', key: 'Ctrl+H', enabled: isEditing, run: () => findInNote(true) },
  searchVault: { icon: 'searchPane', label: 'action.searchVault', key: 'Ctrl+Shift+F', enabled: () => hasVault() && plugin('search'), run: () => showSearch(editorOf()?.selectedText() || null) },
  selectAll: { icon: 'selectAll', label: 'action.selectAll', enabled: isEditing, run: () => withEditor((e) => e.selectAll()) },
  toggleTask: { icon: 'checklist', label: 'action.toggleTask', key: 'Ctrl+L', enabled: isEditing, run: () => withEditor((e) => e.setLinePrefix('task')) },
  toggleFold: { icon: 'fold', label: 'action.toggleFold', enabled: isEditing, run: () => withEditor((e) => e.toggleFold()) },
  foldAll: { icon: 'collapseAll', label: 'action.foldAll', enabled: isEditing, run: () => withEditor((e) => e.foldAll(true)) },
  unfoldAll: { icon: 'expandAll', label: 'action.unfoldAll', enabled: isEditing, run: () => withEditor((e) => e.foldAll(false)) },
  moveLineUp: { icon: 'arrowUp', label: 'action.moveLineUp', enabled: isEditing, run: () => withEditor((e) => e.moveLines(-1)) },
  moveLineDown: { icon: 'arrowDown', label: 'action.moveLineDown', enabled: isEditing, run: () => withEditor((e) => e.moveLines(1)) },
  duplicateLine: { icon: 'duplicate', label: 'action.duplicateLine', enabled: isEditing, run: () => withEditor((e) => e.duplicateLines()) },
  deleteLine: { icon: 'trash', label: 'action.deleteLine', key: 'Ctrl+Shift+K', enabled: isEditing, run: () => withEditor((e) => e.deleteLines()) },
  mergeNote: { icon: 'merge', label: 'action.mergeNote', enabled: () => isNoteOpen() && plugin('noteComposer'), run: () => mergeNote() },
  extractSelection: { icon: 'extract', label: 'action.extractSelection', enabled: () => isEditing() && plugin('noteComposer'), run: () => extractSelection() },
  extractHeading: { icon: 'extractHeading', label: 'action.extractHeading', enabled: () => isEditing() && plugin('noteComposer'), run: () => extractHeading() },
  // several cursors
  addCursorAbove: { icon: 'cursorUp', label: 'action.addCursorAbove', key: 'Ctrl+Alt+Up', enabled: isEditing, run: () => withEditor((e) => e.addCursor(-1)) },
  addCursorBelow: { icon: 'cursorDown', label: 'action.addCursorBelow', key: 'Ctrl+Alt+Down', enabled: isEditing, run: () => withEditor((e) => e.addCursor(1)) },
  selectNextOccurrence: { icon: 'selectNext', label: 'action.selectNextOccurrence', key: 'Ctrl+D', enabled: isEditing, run: () => withEditor((e) => e.selectNextOccurrence()) },
  selectAllOccurrences: { icon: 'selectMatches', label: 'action.selectAllOccurrences', key: 'Ctrl+Shift+D', enabled: isEditing, run: () => withEditor((e) => e.selectAllOccurrences()) },
  // properties
  addProperty: { icon: 'propertyAdd', label: 'action.addProperty', key: 'Ctrl+;', enabled: () => isNoteOpen() && plugin('properties'), run: () => addPropertyCommand() },
  clearProperties: { icon: 'propertyClear', label: 'action.clearProperties', enabled: () => isNoteOpen() && Boolean(noteView()?.text?.startsWith('---')), run: () => clearProperties() },
  // insert / format
  bold: { icon: 'bold', label: 'action.bold', key: 'Ctrl+B', enabled: isNoteOpen, run: wrap('**') },
  italic: { icon: 'italic', label: 'action.italic', key: 'Ctrl+I', enabled: isNoteOpen, run: wrap('*') },
  strike: { icon: 'strike', label: 'action.strike', enabled: isNoteOpen, run: wrap('~~') },
  highlight: { icon: 'highlight', label: 'action.highlight', enabled: isNoteOpen, run: wrap('==') },
  codeInline: { icon: 'codeInline', label: 'action.codeInline', enabled: isNoteOpen, run: wrap('`') },
  comment: { icon: 'hide', label: 'action.comment', key: 'Ctrl+/', enabled: isNoteOpen, run: wrap('%%') },
  mathInline: { icon: 'mathBlock', label: 'action.mathInline', enabled: isNoteOpen, run: wrap('$') },
  insertLink: { icon: 'wikilink', label: 'action.insertLink', key: 'Ctrl+K', enabled: isNoteOpen, run: () => insertLink() },
  mdLink: { icon: 'hyperlink', label: 'action.mdLink', enabled: isNoteOpen, run: () => insertMdLink() },
  insertTag: { icon: 'tag', label: 'action.insertTag', enabled: isNoteOpen, run: () => insertTagText() },
  markdownBar: { icon: 'codeInline', label: 'action.markdownBar', checked: () => state.settings.markdownBar !== 'off', run: () => updateSettings({ markdownBar: state.settings.markdownBar === 'off' ? 'full' : 'off' }) },
  headingMenu: { icon: 'heading', label: 'action.headingMenu', enabled: isNoteOpen, run: (context) => showMenu(menuItems(SUBMENUS.heading.items), context?.anchor ?? anchorForBar('headingMenu'), 'context', { header: { icon: 'heading', title: t('submenu.heading') } }) },
  heading1: { icon: 'heading', label: 'action.heading1', key: 'Ctrl+1', enabled: isNoteOpen, run: prefix('h1') },
  heading2: { icon: 'heading', label: 'action.heading2', key: 'Ctrl+2', enabled: isNoteOpen, run: prefix('h2') },
  heading3: { icon: 'heading', label: 'action.heading3', key: 'Ctrl+3', enabled: isNoteOpen, run: prefix('h3') },
  heading4: { icon: 'heading', label: 'action.heading4', key: 'Ctrl+4', enabled: isNoteOpen, run: prefix('h4') },
  heading0: { icon: 'note', label: 'action.heading0', enabled: isNoteOpen, run: prefix('h0') },
  bulleted: { icon: 'bulleted', label: 'action.bulleted', enabled: isNoteOpen, run: prefix('bullet') },
  numbered: { icon: 'numbered', label: 'action.numbered', enabled: isNoteOpen, run: prefix('number') },
  checklist: { icon: 'checklist', label: 'action.checklist', enabled: isNoteOpen, run: prefix('task') },
  quote: { icon: 'quoteBlock', label: 'action.quote', enabled: isNoteOpen, run: prefix('quote') },
  insertMenu: { icon: 'plus', label: 'action.insertMenu', enabled: isNoteOpen, run: (context) => showMenu(menuItems(MENUS.insert.filter((id) => typeof id !== 'object')), context?.anchor ?? anchorForBar('insertMenu'), 'context', { header: { icon: 'plus', title: t('menu.insert') } }) },
  codeBlock: { icon: 'codeBlock', label: 'action.codeBlock', enabled: isNoteOpen, run: () => withEditor((e) => { const sel = e.selectedText(); e.replaceSelection(`\`\`\`\n${sel}\n\`\`\``); if (!sel) { const c = e.cursor(); e.setSelection({ line: c.line - 1, ch: 0 }); } }) },
  mathBlock: { icon: 'mathBlock', label: 'action.mathBlock', enabled: isNoteOpen, run: insertBlock('$$\n\n$$\n', 4) },
  table: { icon: 'tableInsert', label: 'action.table', enabled: isNoteOpen, run: () => insertBlock(TABLE_TEXT())() },
  callout: { icon: 'calloutInsert', label: 'action.callout', enabled: isNoteOpen, run: () => insertBlock(`> [!note] ${t('insert.calloutTitle')}\n> `)() },
  hr: { icon: 'hr', label: 'action.hr', enabled: isNoteOpen, run: insertBlock('---\n') },
  footnote: { icon: 'footnote', label: 'action.footnote', enabled: isNoteOpen, run: () => insertFootnote() },
  mermaid: { icon: 'mermaid', label: 'action.mermaid', enabled: isNoteOpen, run: insertBlock('```mermaid\nflowchart LR\n  A --> B\n```\n') },
  queryBlock: { icon: 'query', label: 'action.queryBlock', enabled: isNoteOpen, run: insertBlock('```query\n\n```\n', 5) },
  embedFile: { icon: 'embed', label: 'action.embedFile', enabled: isNoteOpen, run: () => insertEmbed() },
  attachFile: { icon: 'attach', label: 'action.attachFile', enabled: isNoteOpen, run: () => attachFile() },
  insertImage: { icon: 'imageNote', label: 'action.insertImage', enabled: isNoteOpen, run: () => attachFile({ images: true }) },
  insertDate: { icon: 'insertDate', label: 'action.insertDate', enabled: isNoteOpen, run: insertDate },
  insertTime: { icon: 'insertTime', label: 'action.insertTime', enabled: isNoteOpen, run: insertTime },
  insertTemplate: { icon: 'templates', label: 'action.insertTemplate', key: 'Alt+T', enabled: () => isNoteOpen() && plugin('templates'), run: () => insertTemplate() },
  // view
  toggleReading: { icon: 'readingView', label: 'action.toggleReading', key: 'Ctrl+E', enabled: isNoteOpen, checked: () => noteView()?.mode === 'reading', run: () => noteView()?.toggleReading() },
  toggleSource: { icon: 'sourceMode', label: 'action.sourceMode', enabled: () => isNoteOpen() && noteView().mode !== 'reading', checked: () => noteView()?.mode === 'source', run: () => noteView()?.toggleSource() },
  splitRight: { icon: 'splitRight', label: 'action.splitRight', enabled: () => hasVault() && !state.showStart, run: () => workspace.splitActive('row') },
  splitDown: { icon: 'splitDown', label: 'action.splitDown', enabled: () => hasVault() && !state.showStart, run: () => workspace.splitActive('column') },
  newTab: { icon: 'newTab', label: 'action.newTab', key: 'Ctrl+T', enabled: () => hasVault() && !state.showStart, run: () => workspace.open({ type: 'empty' }, { where: 'tab' }) },
  togglePin: { icon: 'pin', label: 'action.togglePin', enabled: () => Boolean(workspace?.activeTab), checked: () => Boolean(workspace?.activeTab?.pinned), run: () => workspace.togglePin() },
  toggleStack: { icon: 'stackTabs', label: 'action.toggleStack', enabled: () => hasVault() && !state.showStart, checked: () => Boolean(workspace?.activeLeaf?.stacked), run: () => workspace.toggleStack() },
  linkTab: { icon: 'linkTab', label: 'action.linkTab', enabled: () => (workspace?.allTabs().length ?? 0) > 1 && Boolean(workspace?.activeTab), run: (context) => linkTabAsk(workspace.activeTab?.id, context?.anchor) },
  unlinkTab: { icon: 'unlink', label: 'action.unlinkTab', enabled: () => Boolean(workspace?.activeTab?.link), run: () => workspace.unlinkTab(workspace.activeTab.id) },
  bookmarkAllTabs: { icon: 'bookmarkAdd', label: 'action.bookmarkAllTabs', enabled: () => Boolean(state.session) && plugin('bookmarks') && (workspace?.activeLeaf?.tabs ?? []).some((x) => (x.view?.state?.() ?? x.state)?.path), run: () => bookmarkAllTabs() },
  openInNewWindow: { icon: 'newWindow', label: 'action.openInNewWindow', enabled: () => Boolean(workspace?.activeTab) && !state.showStart, run: () => popOutTab(workspace.activeTab?.id, true) },
  moveToNewWindow: { icon: 'windowMove', label: 'action.moveToNewWindow', enabled: () => Boolean(workspace?.activeTab) && !state.showStart, run: () => popOutTab(workspace.activeTab?.id, false) },
  moveToMainWindow: { icon: 'windowMerge', label: 'action.moveToMainWindow', enabled: () => Boolean(workspace?.activeLeaf && workspace.windowOf(workspace.activeLeaf)), run: () => { const w = workspace.windowOf(workspace.activeLeaf); if (w) workspace.mergeWindow(w); } },
  reopenClosedTab: { icon: 'reopenTab', label: 'action.reopenClosedTab', key: 'Ctrl+Shift+T', enabled: () => (workspace?.closed.length ?? 0) > 0 && hasVault(), run: () => workspace.reopenClosed() },
  closeOtherTabs: { icon: 'closeAll', label: 'tabs.closeOthers', enabled: () => (workspace?.activeLeaf?.tabs.length ?? 0) > 1, run: () => workspace.closeOthers(workspace.activeTab.id) },
  closeTabsRight: { icon: 'closeRight', label: 'action.closeTabsRight', enabled: () => { const l = workspace?.activeLeaf; return Boolean(l) && l.tabs.findIndex((x) => x.id === l.active) < l.tabs.length - 1; }, run: () => workspace.closeRight(workspace.activeTab.id) },
  ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [`goToTab${n}`, { icon: 'tabGo', label: `action.goToTab${n}`, key: `Alt+${n}`, enabled: () => (workspace?.activeLeaf?.tabs.length ?? 0) >= n, run: () => workspace.goToTab(n) }])),
  goToLastTab: { icon: 'tabLast', label: 'action.goToLastTab', key: 'Alt+9', enabled: () => (workspace?.activeLeaf?.tabs.length ?? 0) > 0, run: () => workspace.goToTab(9) },
  nextTab: { icon: 'chevronRight', label: 'action.nextTab', key: 'Ctrl+Tab', enabled: () => hasVault(), run: () => workspace.cycle(1) },
  closePane: { icon: 'closePane', label: 'tabs.closePane', enabled: () => (workspace?.leaves().length ?? 0) > 1, run: () => workspace.closeLeaf() },
  prevTab: { icon: 'chevronLeft', label: 'action.prevTab', key: 'Ctrl+Shift+Tab', enabled: () => hasVault(), run: () => workspace.cycle(-1) },
  navBack: { icon: 'navBack', label: 'action.navBack', key: 'Alt+Left', enabled: () => Boolean(workspace?.canGo(-1)), run: () => workspace.navigate(-1) },
  navForward: { icon: 'navForward', label: 'action.navForward', key: 'Alt+Right', enabled: () => Boolean(workspace?.canGo(1)), run: () => workspace.navigate(1) },
  followLink: { icon: 'linkFollow', label: 'action.followLink', key: 'Alt+Enter', enabled: isEditing, run: () => followLinkAtCursor(false) },
  followLinkNewTab: { icon: 'newTab', label: 'action.followLinkNewTab', key: 'Ctrl+Alt+Enter', enabled: isEditing, run: () => followLinkAtCursor(true) },
  leftPanel: { icon: 'panelLeft', label: 'action.leftPanel', key: 'Ctrl+Shift+1', checked: () => state.settings.showLeftPanel, run: () => toggleSetting('showLeftPanel') },
  rightPanel: { icon: 'panelRight', label: 'action.rightPanel', key: 'Ctrl+Shift+2', checked: () => state.settings.showRightPanel, run: () => toggleSetting('showRightPanel') },
  chartSelection: { icon: 'chart', label: 'action.chartSelection', key: 'Ctrl+Alt+C', enabled: isNoteOpen, run: () => chartFromView(noteView()) },
  newChartWindow: { icon: 'chartNew', label: 'action.newChartWindow', run: () => openChartWindow({ title: '', data: null, dataPanel: true }) },
  sortAsc: { icon: 'sortAsc', label: 'action.sortAsc', enabled: isNoteOpen, run: () => sortAtCursor(noteView(), 'asc') },
  sortDesc: { icon: 'sortDesc', label: 'action.sortDesc', enabled: isNoteOpen, run: () => sortAtCursor(noteView(), 'desc') },
  bottomPanel: { icon: 'panelBottom', label: 'action.bottomPanel', key: 'Ctrl+Shift+3', checked: () => state.settings.showBottomPanel, run: () => toggleSetting('showBottomPanel') },
  showTasks: { icon: 'tasks', label: 'action.showTasks', run: () => showBottom('tasks') },
  statusBar: { icon: 'statusBar', label: 'action.statusBar', checked: () => state.settings.showStatusBar, run: () => toggleSetting('showStatusBar') },
  lineNumbers: { icon: 'lineNumbers', label: 'action.lineNumbers', checked: () => state.settings.showLineNumbers, run: () => toggleSetting('showLineNumbers') },
  readableWidth: { icon: 'readableWidth', label: 'action.readableWidth', checked: () => state.settings.readableLineLength, run: () => toggleSetting('readableLineLength') },
  spellcheck: { icon: 'spellcheck', label: 'action.spellcheck', checked: () => state.settings.spellcheck, run: () => toggleSetting('spellcheck') },
  vimMode: { icon: 'vimKeys', label: 'action.vimMode', checked: () => state.settings.vimMode, run: () => { toggleSetting('vimMode'); notify('info', t(state.settings.vimMode ? 'notice.vimOn' : 'notice.vimOff')); } },
  backlinksInDocument: { icon: 'backlinksDoc', label: 'action.backlinksInDocument', enabled: () => plugin('backlinks'), checked: () => state.settings.backlinksInDocument, run: () => toggleSetting('backlinksInDocument') },
  zoomIn: { icon: 'zoomIn', label: 'action.zoomIn', key: 'Ctrl+=', run: () => setUiZoom(state.settings.zoom + ZOOM.step) },
  zoomOut: { icon: 'zoomOut', label: 'action.zoomOut', key: 'Ctrl+-', run: () => setUiZoom(state.settings.zoom - ZOOM.step) },
  zoomReset: { icon: 'zoomFit', label: 'action.zoomReset', key: 'Ctrl+0', hidden: true, run: () => setUiZoom(100) },
  theme: { icon: 'dice', label: 'action.theme', run: () => updateSettings({ theme: randomThemeId(state.settings.theme) }) },
  themeMenu: { icon: 'palette', label: 'action.themeChoose', run: (context) => openThemePicker(context?.anchor) },
  language: { icon: 'globe', label: 'action.language', key: 'Ctrl+Shift+L', run: () => updateSettings({ language: getLanguage() === 'ko' ? 'en' : 'ko' }) },
  shuffleBackground: { icon: 'dice', label: 'action.shuffleBackground', key: 'Ctrl+Shift+B', run: () => shuffleBackground() },
  backgroundImage: { icon: 'imageBg', label: 'action.backgroundImage', run: () => chooseBackground() },
  clearBackground: { icon: 'imageClear', label: 'action.clearBackground', enabled: () => Boolean(state.settings.backgroundImage) || state.settings.backgroundKind !== 'none', run: () => removeBackground() },
  // go
  quickSwitcher: { icon: 'switcher', label: 'action.quickSwitcher', key: 'Ctrl+O', enabled: () => hasVault() && plugin('quickSwitcher'), run: () => quickSwitcher() },
  commandPalette: { icon: 'commandPalette', label: 'action.commandPalette', key: 'Ctrl+P', enabled: () => plugin('commandPalette'), run: () => commandPalette() },
  openGraph: { icon: 'graph', label: 'action.openGraph', key: 'Ctrl+G', enabled: () => hasVault() && plugin('graph'), run: () => openGraph() },
  openWebViewer: { icon: 'globe', label: 'action.openWebViewer', enabled: () => hasVault() && plugin('webViewer'), run: () => openWebViewer() },
  openLocalGraph: { icon: 'graphLocal', label: 'action.openLocalGraph', enabled: () => hasPath() && plugin('graph'), run: () => openLocalGraph() },
  dailyNote: { icon: 'daily', label: 'action.dailyNote', key: 'Alt+D', enabled: () => hasVault() && plugin('dailyNotes'), run: () => openDaily(0) },
  prevDaily: { icon: 'dailyPrev', label: 'action.prevDaily', enabled: () => hasVault() && plugin('dailyNotes'), run: () => openDaily(-1) },
  nextDaily: { icon: 'dailyNext', label: 'action.nextDaily', enabled: () => hasVault() && plugin('dailyNotes'), run: () => openDaily(1) },
  randomNote: { icon: 'random', label: 'action.randomNote', enabled: () => hasVault() && plugin('randomNote'), run: () => openRandomNote() },
  showFiles: { icon: 'files', label: 'action.showFiles', key: 'Ctrl+Shift+E', enabled: () => plugin('fileExplorer'), run: () => showLeft('files') },
  showSearchPane: { icon: 'searchPane', label: 'action.showSearch', enabled: () => plugin('search'), run: () => showSearch() },
  showBookmarks: { icon: 'bookmark', label: 'action.showBookmarks', enabled: () => plugin('bookmarks'), run: () => showLeft('bookmarks') },
  showTags: { icon: 'tagPane', label: 'action.showTags', enabled: () => plugin('tags'), run: () => showLeft('tags') },
  showBacklinks: { icon: 'backlinks', label: 'action.showBacklinks', enabled: () => plugin('backlinks'), run: () => showRight('backlinks') },
  showOutgoing: { icon: 'outgoing', label: 'action.showOutgoing', enabled: () => plugin('outgoing'), run: () => showRight('outgoing') },
  showOutline: { icon: 'outline', label: 'action.showOutline', enabled: () => plugin('outline'), run: () => showRight('outline') },
  showProperties: { icon: 'properties', label: 'action.showProperties', enabled: () => plugin('properties'), run: () => showRight('properties') },
  showFootnotes: { icon: 'footnote', label: 'action.showFootnotes', enabled: () => plugin('footnotes'), run: () => showRight('footnotes') },
  showAllProperties: { icon: 'columns', label: 'action.showAllProperties', enabled: () => plugin('allProperties'), run: () => showLeft('allprops') },
  showInspector: { icon: 'formatShape', label: 'action.showInspector', run: () => showRight('inspector') },
  showLocalGraph: { icon: 'graphLocal', label: 'action.showLocalGraph', enabled: () => plugin('graph'), run: () => showRight('localgraph') },
  revealActive: { icon: 'reveal', label: 'action.revealActive', enabled: hasPath, run: () => revealActiveFile() },
  bookmarkActive: { icon: 'bookmarkAdd', label: 'action.bookmarkActive', enabled: () => hasPath() && plugin('bookmarks'), checked: () => Boolean(activePath() && state.session?.isBookmarked(activePath())), run: () => bookmarkActive() },
  // tools
  slides: { icon: 'slides', label: 'action.slides', key: 'F5', enabled: () => isNoteOpen() && plugin('slides'), run: () => startSlides() },
  audioRecord: { icon: 'audioRecord', label: 'action.audioRecord', enabled: () => hasVault() && plugin('audioRecorder'), checked: () => recorder.recording, run: () => toggleRecording() },
  recovery: { icon: 'recovery', label: 'action.recovery', enabled: () => hasVault() && plugin('fileRecovery'), run: () => openRecovery() },
  workspaceMenu: { icon: 'workspace', label: 'action.workspaceMenu', enabled: () => hasVault() && plugin('workspaces'), run: (context) => workspaceMenu(context?.anchor) },
  workspaceSave: { icon: 'workspaceSave', label: 'action.workspaceSave', enabled: () => hasVault() && plugin('workspaces'), run: () => saveWorkspaceAs() },
  graphSettings: { icon: 'gear', label: 'action.graphSettings', enabled: hasVault, run: () => openGraphSettings(false) },
  plugins: { icon: 'puzzle', label: 'action.plugins', run: () => popups.open('settings', { tab: 'plugins' }) },
  hotkeys: { icon: 'hotkeys', label: 'action.hotkeys', run: () => openHotkeys() },
  settings: { icon: 'gear', label: 'action.settings', key: 'Ctrl+,', run: () => popups.open('settings', { tab: 'general' }) },
  // help
  tutorial: { icon: 'tutorial', label: 'action.tutorial', key: 'F11', run: () => startTutorial() },
  userGuide: { icon: 'userGuide', label: 'action.userGuide', run: () => openDocWindow('guide') },
  tutorialDoc: { icon: 'tutorialDoc', label: 'action.tutorialDoc', run: () => openDocWindow('tutorial') },
  welcome: { icon: 'bulb', label: 'action.welcome', run: () => openWelcome() },
  about: { icon: 'info', label: 'action.about', key: 'F1', run: () => popups.open('about') },
  viewMenu: { icon: 'more', label: 'action.moreOptions', hidden: true, run: (context) => viewMenu(context?.anchor) },
};

let hotkeyMap = new Map();

function commandEnabled(id) {
  const command = commands[id];
  return Boolean(command) && (command.enabled ? Boolean(command.enabled()) : true);
}

function commandKey(id) {
  const own = state.settings.hotkeys ?? {};
  return normalizeKey(Object.hasOwn(own, id) ? own[id] : commands[id]?.key ?? '');
}

function commandTip(id) {
  const command = commands[id];
  if (!command) return id;
  const label = t(command.label);
  const tip = t(`tip.${id}`, null, '');
  const key = commandKey(id);
  return `${label}${key ? ` (${keyLabel(key)})` : ''}${tip && tip !== `tip.${id}` ? ` — ${tip}` : ''}`;
}

async function run(id, context) {
  const command = commands[id];
  if (!command) return undefined;
  if (!commandEnabled(id)) return undefined;
  try {
    const result = await command.run(context);
    renderToolbarState();
    return result;
  } catch (error) {
    return showError('error.command', error, t(command.label));
  }
}

function openHotkeys() {
  publishCatalog();
  return popups.open('hotkeys', {});
}

// ───────────────────────── layout

const SUBMENUS = {
  newMenu: { icon: 'noteNew', items: ['newNote', 'newNoteSplit', 'newCanvas', 'newBase', 'newFolder', 'uniqueNote', 'dailyNote'] },
  vault: { icon: 'vault', items: ['openVault', 'newVault', 'manageVaults', 'openSample', '-', 'closeVault'] },
  exportTo: { icon: 'share', items: ['exportPdf', 'exportHtml', 'exportSite', 'exportMarkdown', 'exportCanvasPng', 'exportCanvasSvg', '-', 'print'] },
  fileOps: { icon: 'file', items: ['renameFile', 'moveFile', 'duplicateFile', 'deleteFile', '-', 'setItemIcon', 'copyPath', 'openWithDefault', 'revealInSystem'] },
  cursors: { icon: 'cursorDown', items: ['addCursorAbove', 'addCursorBelow', 'selectNextOccurrence', 'selectAllOccurrences'] },
  properties: { icon: 'properties', items: ['addProperty', 'clearProperties'] },
  windows: { icon: 'newWindow', items: ['openInNewWindow', 'moveToNewWindow', 'moveToMainWindow'] },
  heading: { icon: 'heading', items: ['heading1', 'heading2', 'heading3', 'heading4', 'heading0'] },
  lines: { icon: 'bulleted', items: ['moveLineUp', 'moveLineDown', 'duplicateLine', 'deleteLine', '-', 'toggleTask'] },
  fold: { icon: 'fold', items: ['toggleFold', 'foldAll', 'unfoldAll'] },
  format: { icon: 'bold', items: ['bold', 'italic', 'strike', 'highlight', 'codeInline', 'mathInline', 'comment'] },
  blocks: { icon: 'codeBlock', items: ['codeBlock', 'mathBlock', 'table', 'callout', 'mermaid', 'queryBlock', 'hr', 'footnote'] },
  panes: { icon: 'panelLeft', items: ['showFiles', 'showSearchPane', 'showBookmarks', 'showTags', 'showAllProperties', '-', 'showBacklinks', 'showOutgoing', 'showOutline', 'showProperties', 'showFootnotes', 'showLocalGraph', 'showInspector', '-', 'showTasks'] },
  show: { icon: 'eye', items: ['leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', '-', 'markdownBar', 'lineNumbers', 'readableWidth', 'spellcheck', 'backlinksInDocument', '-', 'vimMode'] },
  tabs: { icon: 'newTab', items: ['newTab', 'reopenClosedTab', 'togglePin', 'nextTab', 'prevTab', 'goToLastTab', '-', 'toggleStack', 'linkTab', 'unlinkTab', 'bookmarkAllTabs', '-', 'closeTab', 'closeOtherTabs', 'closeTabsRight', 'closePane'] },
  zoom: { icon: 'zoomIn', items: ['zoomIn', 'zoomOut', 'zoomReset'] },
  appearance: { icon: 'sparkles', items: ['theme', 'themeMenu', 'language', '-', 'shuffleBackground', 'backgroundImage', 'clearBackground'] },
  daily: { icon: 'daily', items: ['dailyNote', 'prevDaily', 'nextDaily'] },
  sortData: { icon: 'sort', items: ['sortAsc', 'sortDesc'] },
};
const sub = (key) => ({ sub: key });
const MENUS = {
  file: [sub('newMenu'), sub('vault'), 'startPage', '-', 'quickSwitcher', '-', 'save', sub('fileOps'), '-', sub('exportTo'), 'print', '-', 'closeTab', ...(desktop ? ['-', 'exit'] : [])],
  edit: ['undo', 'redo', '-', 'find', 'replace', 'searchVault', '-', 'selectAll', sub('cursors'), sub('lines'), sub('fold'), sub('sortData'), sub('properties'), '-', 'mergeNote', 'extractSelection', 'extractHeading'],
  insert: ['insertLink', 'mdLink', 'embedFile', 'insertTag', 'insertImage', 'attachFile', '-', sub('heading'), sub('format'), 'bulleted', 'numbered', 'checklist', 'quote', '-', sub('blocks'), '-', 'insertDate', 'insertTime', 'insertTemplate'],
  view: ['toggleReading', 'toggleSource', '-', 'splitRight', 'splitDown', 'closePane', sub('tabs'), sub('windows'), '-', sub('panes'), sub('show'), sub('zoom'), '-', sub('appearance')],
  go: ['quickSwitcher', 'commandPalette', '-', 'navBack', 'navForward', 'followLink', 'followLinkNewTab', '-', 'openGraph', 'openLocalGraph', sub('daily'), 'randomNote', '-', 'revealActive', 'bookmarkActive'],
  tools: ['slides', 'audioRecord', 'openWebViewer', '-', 'chartSelection', 'newChartWindow', '-', 'recovery', 'workspaceMenu', 'workspaceSave', '-', 'graphSettings', 'plugins', 'hotkeys', '-', 'settings'],
  help: ['tutorial', 'tutorialDoc', 'userGuide', 'hotkeys', 'welcome', '-', 'settings', 'about'],
};
const MENU_ICONS = { file: 'file', edit: 'edit', insert: 'plus', view: 'eye', go: 'navForward', tools: 'tools', help: 'question' };

const TOOLBAR = [
  ['newNote', 'newCanvas', 'openVault', 'print', 'quickSwitcher', 'commandPalette'],
  ['navBack', 'navForward'],
  ['undo', 'redo'],
  ['toggleReading', 'splitRight'],
  ['openGraph', 'dailyNote', 'randomNote', 'slides', 'audioRecord', 'exportSplit'],
  ['searchVault', 'bookmarkActive'],
];
const TITLE_PANEL_TOGGLES = ['leftPanel', 'bottomPanel', 'rightPanel'];
const TOOLBAR_RIGHT = ['tutorial', 'themeSplit', 'language', 'settings', 'about'];

function renderShell() {
  root.innerHTML = `
    <div class="app-bg" aria-hidden="true"><canvas class="anim-bg"></canvas><div class="image-bg"></div></div>
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <aside id="left-panel" class="side-panel" aria-label="${escapeHtml(t('panel.left'))}"></aside>
      <div class="splitter vertical panel-split" data-split="left" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <section id="center">
        <div id="center-body">
          <div id="view-host" class="view-host ws-host"></div>
          <div id="start-page" hidden></div>
          <div class="drop-overlay" aria-hidden="true"><div>${icon('drop')}<span></span></div></div>
        </div>
        <div class="splitter horizontal panel-split" data-split="bottom" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="horizontal"></div>
        <aside id="bottom-panel" class="side-panel bottom-panel" aria-label="${escapeHtml(t('panel.bottom'))}"></aside>
      </section>
      <div class="splitter vertical panel-split" data-split="right" title="${escapeHtml(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <aside id="right-panel" class="side-panel" aria-label="${escapeHtml(t('panel.right'))}"></aside>
    </main>
    <footer id="statusbar" role="status"></footer>
    ${desktop ? `<div class="resize-grip" data-resize-grip title="${escapeHtml(t('tip.resize'))}" aria-label="${escapeHtml(t('tip.resize'))}" role="separator">${icon('grip')}</div>` : `<div class="resize-grip static" title="${escapeHtml(t('tip.resize'))}" aria-hidden="true">${icon('grip')}</div>`}
    <div id="presentation" hidden></div>
    <div id="tutorial-layer"></div>`;
  workspace = new Workspace(appApi, root.querySelector('#view-host'));
  workspace.bind();
  hover = new HoverPreview(appApi);
}

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  const onStart = state.showStart;
  const home = `<button class="menubar-item menubar-home ${onStart ? 'current' : ''}" data-home title="${escapeHtml(t('tip.home'))}" aria-label="${escapeHtml(t('menu.home'))}" aria-pressed="${onStart}">${icon('home')}<span>${escapeHtml(t('menu.home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  const brand = `<div class="app-brand" data-window-drag title="${escapeHtml(`MyMDShare v${VERSION}`)}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyMDShare</span><span class="app-brand-version" data-window-drag>v${escapeHtml(VERSION)}</span></div>`;
  const project = `<span class="app-brand-project" data-window-drag><span class="app-brand-project-name" data-window-drag></span><span class="app-brand-dirty" data-window-drag>●</span></span>`;
  const panels = `<div class="title-panel-toggles" role="group" aria-label="${escapeHtml(t('menu.view'))}">${TITLE_PANEL_TOGGLES.map((id) => `<button class="tool-button title-toggle" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(commands[id].label))}">${icon(commands[id].icon)}</button>`).join('')}</div>`;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : '';
  menubar.innerHTML = brand + home + Object.keys(MENUS).map((name) => `
    <button class="menubar-item ${state.openMenu === name ? 'open' : ''}" data-menu="${name}" role="menuitem" aria-haspopup="true" title="${escapeHtml(t(`menu.${name}`))}">${icon(MENU_ICONS[name])}<span>${escapeHtml(t(`menu.${name}`))}</span></button>`).join('')
    + `${project}<div class="menubar-drag" data-window-drag></div>${panels}${controls}`;
  renderTitleProject();
  renderToolbarState();
}

/** The vault and note in the title row, after the program name: … when longer, ● while a change is not saved yet. */
function renderTitleProject() {
  const box = root.querySelector('.app-brand-project');
  if (!box) return;
  const s = state.session;
  const view = activeView();
  box.classList.toggle('empty', !s);
  box.classList.toggle('dirty', Boolean(view?.dirty));
  const name = s ? `${s.name}${view?.title ? ` › ${view.title()}` : ''}` : '';
  box.querySelector('.app-brand-project-name').textContent = name;
  box.title = s ? `${s.vault.root ?? s.name}${view?.path ? ` › ${view.path}` : ''}` : '';
  document.title = s ? `${view?.title ? `${view.title()} — ` : ''}${s.name} — MyMDShare` : `MyMDShare v${state.info?.version ?? VERSION}`;
}

function windowButton(id) {
  if (!desktop) return;
  if (id === 'minimize') appWindow.minimize().catch(() => {});
  else if (id === 'maximize') appWindow.toggleMaximize().catch(() => {});
  else if (id === 'close') requestExit();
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
  for (const type of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(type, () => mark('mymdshare.main.input'), { capture: true, passive: true });
  window.addEventListener('focus', () => mark('mymdshare.main.focus'));
}

let toolbarLanguage = null;

function renderToolbar() {
  const toolbar = root.querySelector('#toolbar');
  toolbarLanguage = getLanguage();
  const plain = (id, extra = '') => {
    const command = commands[id];
    const glyph = id === 'language' ? switchFlag(getLanguage()) : icon(command.icon);
    return `<button class="tool-button ${extra}" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(command.label))}">${glyph}</button>`;
  };
  const button = (id) => {
    if (id === 'exportSplit') return `<span class="split-button">${plain('exportPdf')}<button class="tool-button split-arrow" data-command="exportMenu" title="${escapeHtml(commandTip('exportMenu'))}" aria-label="${escapeHtml(t('action.exportMenu'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    if (id === 'themeSplit') return `<span class="split-button">${plain('theme')}<button class="tool-button split-arrow" data-command="themeMenu" title="${escapeHtml(commandTip('themeMenu'))}" aria-label="${escapeHtml(t('action.themeChoose'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    if (id === 'headingMenu' || id === 'insertMenu') return `<button class="tool-button with-arrow" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(commands[id].label))}" aria-haspopup="true">${icon(commands[id].icon)}${icon('chevronDown', 'icon tiny')}</button>`;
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
  for (const element of root.querySelectorAll('#toolbar [data-command], #menubar [data-command]')) {
    const id = element.dataset.command;
    element.disabled = !commandEnabled(id);
    element.title = commandTip(id);
    const checked = commands[id]?.checked?.();
    element.classList.toggle('active', Boolean(checked));
    if (checked !== undefined) element.setAttribute('aria-pressed', String(Boolean(checked)));
  }
  const rec = root.querySelector('#toolbar [data-command="audioRecord"]');
  rec?.classList.toggle('recording', recorder.recording);
  for (const view of workspace?.views() ?? []) view.updateBar?.();
}

function rowNeed(row) {
  if (!row) return 0;
  const style = getComputedStyle(row);
  const kids = [...row.children].filter((el) => getComputedStyle(el).display !== 'none' && !el.hidden);
  const sum = kids.reduce((total, el) => {
    const s = getComputedStyle(el);
    const grows = parseFloat(s.flexGrow) > 0;
    const width = grows ? parseFloat(s.minWidth) || 0 : Math.max(el.offsetWidth, el.scrollWidth);
    return total + width + (parseFloat(s.marginLeft) || 0) + (parseFloat(s.marginRight) || 0);
  }, 0);
  const gap = parseFloat(style.columnGap) || 0;
  return sum + gap * Math.max(0, kids.length - 1) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
}

/** The window is never so narrow that toolbar buttons or menus are hidden. */
function updateMinimumWidth() {
  const left = root.querySelector('.toolbar-left');
  const right = root.querySelector('.toolbar-right');
  if (!left || !right) return;
  requestAnimationFrame(() => {
    const toolbar = root.querySelector('#toolbar');
    const style = getComputedStyle(toolbar);
    const inner = root.querySelector('.toolbar-inner');
    const tools = rowNeed(inner) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
    const width = Math.ceil(Math.max(rowNeed(root.querySelector('#menubar')), tools, 1000));
    if (Math.abs(width - state.minWidth) < 1) return;
    state.minWidth = width;
    document.documentElement.style.setProperty('--min-width', `${width}px`);
    native.setMinimumSize(width, 600).catch(() => {});
  });
}

// ───────────────────────── side panels

function sidePane(side) {
  const list = (side === 'left' ? LEFT_PANES : RIGHT_PANES).filter(([, , p]) => plugin(p));
  const wanted = side === 'left' ? state.settings.leftPane : state.settings.rightPane;
  return list.some(([id]) => id === wanted) ? wanted : list[0]?.[0] ?? null;
}

/** The lower pane of a split side panel, or null when the panel shows one pane. */
function sidePane2(side) {
  const list = (side === 'left' ? LEFT_PANES : RIGHT_PANES).filter(([, , p]) => plugin(p));
  const wanted = state.settings[`${side}Split`];
  return wanted && wanted !== sidePane(side) && list.some(([id]) => id === wanted) ? wanted : null;
}

/** A side panel's pane, or its two panes one above the other with a bar between them to drag. */
function renderSide(side, panel, pane) {
  const second = sidePane2(side);
  if (!second) { panel.classList.remove('is-split'); panes.render(side, panel, pane); return; }
  let stack = panel.querySelector(':scope > .pane-stack');
  if (!stack) {
    panel.innerHTML = `<div class="pane-stack"><div class="pane-half" data-half="1"></div><div class="pane-split-bar" data-pane-splitter="${side}" role="separator" aria-orientation="horizontal"></div><div class="pane-half" data-half="2"></div></div>`;
    stack = panel.querySelector('.pane-stack');
  }
  panel.classList.add('is-split');
  stack.style.setProperty('--split', String(state.settings[`${side}SplitRatio`]));
  panes.render(side, stack.querySelector('[data-half="1"]'), pane);
  panes.render(side, stack.querySelector('[data-half="2"]'), second, '2');
}

/** The lower pane of a side panel: opened with the first pane not shown above, chosen, or closed. */
function setSidePane2(side, id) {
  if (id === null) return updateSettings({ [`${side}Split`]: '' });
  const list = (side === 'left' ? LEFT_PANES : RIGHT_PANES).filter(([, , p]) => plugin(p)).map(([x]) => x);
  const top = sidePane(side);
  const pick = id || list.find((x) => x !== top);
  if (!pick) return undefined;
  // The pane shown above, chosen below: the two change places.
  if (pick === top) return updateSettings({ [`${side}Pane`]: state.settings[`${side}Split`] || list.find((x) => x !== top), [`${side}Split`]: top });
  return updateSettings({ [`${side}Split`]: pick, [side === 'left' ? 'showLeftPanel' : 'showRightPanel']: true });
}

/** Dragging the bar between the two panes of a side panel. */
function dragPaneSplit(bar, e) {
  const side = bar.dataset.paneSplitter;
  const stack = bar.closest('.pane-stack');
  const box = stack.getBoundingClientRect();
  e.preventDefault();
  bar.setPointerCapture?.(e.pointerId);
  let ratio = state.settings[`${side}SplitRatio`];
  const move = (ev) => {
    ratio = Math.min(0.85, Math.max(0.15, (ev.clientY - box.top) / Math.max(1, box.height)));
    stack.style.setProperty('--split', String(ratio));
  };
  const up = () => {
    bar.removeEventListener('pointermove', move);
    bar.removeEventListener('pointerup', up);
    bar.removeEventListener('pointercancel', up);
    updateSettings({ [`${side}SplitRatio`]: Math.round(ratio * 1000) / 1000 });
  };
  bar.addEventListener('pointermove', move);
  bar.addEventListener('pointerup', up);
  bar.addEventListener('pointercancel', up);
}

function railHtml(side) {
  const list = (side === 'left' ? LEFT_PANES : RIGHT_PANES).filter(([, , p]) => plugin(p));
  const fold = side === 'left' ? 'leftPanel' : 'rightPanel';
  return `<div class="panel-rail">
    <button class="icon-button" data-command="${fold}" title="${escapeHtml(commandTip(fold))}" aria-label="${escapeHtml(t(commands[fold].label))}">${icon(side === 'left' ? 'panelLeft' : 'panelRight')}</button>
    ${list.map(([id, glyph]) => `<button class="icon-button" data-pane-tab="${side}:${id}" title="${escapeHtml(t(`pane.${id}`))}" aria-label="${escapeHtml(t(`pane.${id}`))}">${icon(glyph)}</button>`).join('')}</div>`;
}

function renderLeft() {
  const panel = root.querySelector('#left-panel');
  if (!panel) return;
  if (!state.settings.showLeftPanel) { panel.innerHTML = railHtml('left'); return; }
  const pane = sidePane('left');
  if (!pane) { panel.innerHTML = ''; return; }
  renderSide('left', panel, pane);
  if (panes.renaming) panes.renaming = panel.querySelector('[data-rename-input]') ? panes.renaming : null;
}

function renderRight() {
  const panel = root.querySelector('#right-panel');
  if (!panel) return;
  if (!state.settings.showRightPanel) { panel.innerHTML = railHtml('right'); return; }
  const pane = sidePane('right');
  if (!pane) { panel.innerHTML = ''; return; }
  renderSide('right', panel, pane);
}

// ───────────────────────── inspector pane (right panel)

const inspectorShown = () => state.settings.showRightPanel && (sidePane('right') === 'inspector' || sidePane2('right') === 'inspector');

/** Redraws the inspector a moment after the caret or the canvas selection moves; never while it is being typed in. */
function scheduleInspector() {
  if (!inspectorShown()) return;
  clearTimeout(scheduleInspector.timer);
  scheduleInspector.timer = setTimeout(() => {
    if (root.querySelector('#right-panel')?.contains(document.activeElement) && document.activeElement.matches('[data-inspect]')) return;
    renderRight();
  }, 120);
}

/** Writes section `index` of the inspector back to the note or canvas (or runs one of its actions). */
function applyInspector(index, action = null) {
  const view = activeView();
  const panel = root.querySelector('#right-panel');
  if (!view?.applyInspect || !panel) return;
  const values = action ? {} : panes.inspectValues(panel, index);
  view.applyInspect(index, values, action);
  renderRight();
}

function renderBottom() {
  const panel = root.querySelector('#bottom-panel');
  if (!panel) return;
  if (!state.settings.showBottomPanel) { panel.innerHTML = ''; return; }
  panes.render('bottom', panel, state.settings.bottomPane);
}

function showBottom(pane) {
  if (!state.settings.showBottomPanel || state.settings.bottomPane !== pane) updateSettings({ showBottomPanel: true, bottomPane: pane });
  else renderBottom();
}

/** Ticks or unticks the task on `line` of `path`, in the open editor when the note is open. */
async function toggleTaskAt(path, line) {
  const s = state.session;
  if (!s) return;
  const view = activeViewFor(path);
  const text = view?.type === 'note' ? (view.editor?.value ?? view.text) : await s.read(path);
  const lines = text.split('\n');
  const m = /^(\s*(?:[-*+]|\d+[.)])\s+\[)(.)(\].*)$/.exec(lines[line] ?? '');
  if (!m) return;
  lines[line] = `${m[1]}${m[2] === ' ' ? 'x' : ' '}${m[3]}`;
  const next = lines.join('\n');
  if (view?.setText) view.setText(next); else await s.write(path, next);
  refreshPanels();
}

function startRename(path) {
  if (!path) return;
  panes.renaming = path;
  panes.revealPath(path);
  showLeft('files');
  renderLeft();
}

async function finishRename(input, commit = true) {
  const path = panes.renaming;
  panes.renaming = null;
  if (!path || !input) { renderLeft(); return; }
  const value = input.value.trim();
  const folder = state.session?.index.isFolder(path);
  const ext = !folder && isNote(path) ? '.md' : '';
  if (commit && value && `${value}${ext}` !== basename(path)) {
    try { await renameFile(path, `${value}${ext}`); } catch { /* reported */ }
  }
  renderLeft();
}

// ───────────────────────── status bar

let countTimer = 0;
function scheduleCounts() {
  clearTimeout(countTimer);
  countTimer = setTimeout(renderStatus, 250);
}

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const s = state.settings;
  const notice = state.notice;
  const items = [];
  items.push(`<span class="status-notice ${notice?.kind ?? ''}" title="${escapeHtml(notice?.text ?? t('status.ready'))}">${icon(notice?.kind === 'error' ? 'error' : notice?.kind === 'success' ? 'check' : 'info')}<span>${escapeHtml(notice?.text ?? t('status.ready'))}</span></span>`);
  if (state.loading) items.push(`<span class="status-item warn">${icon('hourglass')}<span>${escapeHtml(t('status.loading', { name: state.loading.name, done: state.loading.done, total: state.loading.total }))}</span></span>`);
  if (recorder.recording) items.push(`<button class="status-item error-count" data-command="audioRecord" title="${escapeHtml(t('recorder.stopTip'))}">${icon('audioRecord')}<span>${escapeHtml(t('recorder.recording', { s: recorder.seconds }))}</span></button>`);
  const vault = state.session;
  if (vault) {
    items.push(`<button class="status-item" data-command="manageVaults" title="${escapeHtml(t('status.vaultTip'))}">${icon('vault')}<span>${escapeHtml(vault.name)}</span></button>`);
    const view = activeView();
    if (view && !state.showStart) {
      if (view.type === 'note') {
        if (plugin('backlinks')) {
          const n = vault.index.backlinks(view.path).length;
          items.push(`<button class="status-item" data-command="showBacklinks" title="${escapeHtml(t('status.backlinksTip'))}">${icon('backlinks')}<span>${escapeHtml(t('status.backlinks', { n }))}</span></button>`);
        }
        if (plugin('wordCount')) {
          const c = view.counts();
          items.push(`<span class="status-item" title="${escapeHtml(t(c.selection ? 'status.countSelTip' : 'status.countTip'))}">${icon('wordCount')}<span>${escapeHtml(t('status.counts', { words: c.words, chars: c.characters ?? c.chars ?? 0 }))}</span></span>`);
        }
        const vim = view.editor?.vim && view.mode !== 'reading' ? state.vim?.mode ?? view.editor.vim.mode : null;
        if (vim) items.push(`<button class="status-item vim-mode is-${vim}" data-command="vimMode" title="${escapeHtml(t('action.vimMode'))}">${icon('vimKeys')}<span>${escapeHtml(t(`vim.mode.${vim}`))}</span></button>`);
        items.push(`<button class="status-item" data-command="toggleReading" title="${escapeHtml(commandTip('toggleReading'))}">${icon(view.mode === 'reading' ? 'readingView' : view.mode === 'source' ? 'sourceMode' : 'livePreview')}<span>${escapeHtml(t(`mode.${view.mode}`))}</span></button>`);
        items.push(`<span class="status-item ${view.dirty ? 'modified' : 'saved'}" title="${escapeHtml(view.path)}">${icon(view.dirty ? 'edit' : 'check')}<span>${escapeHtml(t(view.dirty ? 'status.modified' : 'status.saved'))}</span></span>`);
      } else items.push(`<span class="status-item">${icon(view.icon?.() ?? 'file')}<span>${escapeHtml(view.title?.() ?? '')}</span></span>`);
    }
  }
  items.push(`<span class="status-item" title="${escapeHtml(t('status.theme', { name: themeName(s.theme, getLanguage()) }))}">${icon('palette')}<span>${escapeHtml(themeName(s.theme, getLanguage()))}</span></span>`);
  items.push(`<span class="status-item" title="${escapeHtml(t('status.language'))}">${icon('globe')}<span>${escapeHtml(t('status.language'))}</span></span>`);
  if (s.statusClock) items.push(`<span class="status-item clock" title="${escapeHtml(t('status.clock'))}">${icon('clock')}<span id="status-clock">${escapeHtml(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</span></span>`);
  bar.innerHTML = items.join('');
}

function renderAll() {
  const screen = currentScreen();
  beginScreenChange(screen);
  root.classList.toggle('no-status', !state.settings.showStatusBar);
  root.classList.toggle('no-left', !state.settings.showLeftPanel);
  root.classList.toggle('no-right', !state.settings.showRightPanel);
  root.classList.toggle('no-bottom', !state.settings.showBottomPanel);
  root.style.setProperty('--bottom-height', `${state.settings.bottomHeight}px`);
  root.classList.toggle('on-start', state.showStart);
  root.style.setProperty('--left-width', `${state.settings.leftWidth}px`);
  root.style.setProperty('--right-width', `${state.settings.rightWidth}px`);
  root.style.setProperty('--zoom', String(state.settings.zoom / 100));
  applyEditorLook();
  renderMenubar();
  if (toolbarLanguage !== getLanguage()) renderToolbar(); else renderToolbarState();
  const host = root.querySelector('#view-host');
  const start = root.querySelector('#start-page');
  host.hidden = state.showStart;
  start.hidden = !state.showStart;
  if (state.showStart) renderStartPage(); else { startCards?.destroy(); startCards = null; startBackground?.destroy(); startBackground = null; start.innerHTML = ''; }
  renderLeft();
  renderRight();
  renderBottom();
  renderStatus();
  updateBackgroundState();
  finishScreenChange(screen);
}

/** The editor's font, size and line height (Settings › Editor) as CSS variables. */
function applyEditorLook() {
  const s = state.settings;
  root.style.setProperty('--editor-font-size', `${s.editorFontSize}px`);
  root.style.setProperty('--editor-line-height', String(s.lineHeight));
  root.style.setProperty('--editor-font', s.editorFontFamily ? `"${s.editorFontFamily.replace(/"/g, '')}", var(--font)` : 'var(--font)');
  root.classList.toggle('readable-width', s.readableLineLength);
  root.classList.toggle('indent-guides', s.showIndentGuides);
}

// ───────────────────────── screen change (3D, Settings › Screen change)

const currentScreen = () => (state.showStart ? 'start' : 'main');
let shownScreen = null;
let screenCapture = null;

function beginScreenChange(target) {
  if (screenCapture || shownScreen === null || target === shownScreen || document.hidden) return;
  const options = screenOptions(state.settings, target === 'start');
  if (options.kind === 'none' || (target === 'start' && !state.settings.screenTransitionBack)) return;
  screenCapture = captureScreen(root.querySelector('#workspace'), root);
  if (screenCapture) screenCapture.target = target;
}

function finishScreenChange(screen) {
  const capture = screenCapture;
  screenCapture = null;
  const from = shownScreen;
  shownScreen = screen;
  if (!capture) return;
  if (screen === from) { dropCapture(capture); return; }
  playScreen(capture.layer, root.querySelector('#workspace'), screenOptions(state.settings, screen === 'start'))
    .catch(() => {})
    .finally(() => dropCapture(capture));
}

// ───────────────────────── start page

let startCards = null;

function renderStartPage() {
  const host = root.querySelector('#start-page');
  const scrollTop = host.querySelector('.start-scroll')?.scrollTop ?? 0;
  startCards?.destroy();
  host.innerHTML = startPageHtml(appApi);
  startCards = startBoard(host.querySelector('.start-board'), {
    saved: state.settings.startLayout,
    reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    onSave: (layout) => { state.settings.startLayout = layout; storeSettings(globalThis.localStorage, state.settings); },
  });
  host.querySelector('.start-scroll').scrollTop = scrollTop;
  const canvas = host.querySelector('.start-bg');
  startBackground?.destroy();
  startBackground = new AnimatedBackground(canvas, { colors: backgroundColors, speed: () => motionFactor(state.settings.motionSpeed), kind: state.settings.animation, vivid: true });
  if (state.settings.backgroundKind === 'animated') startBackground.start();
  else startBackground.draw();
  canvas.classList.toggle('static', state.settings.backgroundKind !== 'animated');
  host.querySelector('.start-scroll').style.setProperty('--start-image', state.backgroundUrl && state.settings.backgroundKind === 'image' ? `url("${state.backgroundUrl}")` : 'none');
  host.classList.toggle('with-image', Boolean(state.backgroundUrl) && state.settings.backgroundKind === 'image');
}

function showStartPage(show = true) {
  if (!show && !state.session) show = true;
  beginScreenChange(show ? 'start' : 'main');
  state.showStart = show;
  hover?.closeAll();
  renderAll();
  if (!show) { workspace.render(); activeView()?.focus?.(); }
}

async function onStartAction(target) {
  const value = target.dataset.value;
  switch (target.dataset.start) {
    case 'open-vault': return openFolderVault();
    case 'new-vault': return createVaultAsk();
    case 'vaults': return manageVaults();
    case 'back': return showStartPage(false);
    case 'browser-vault': return createVaultAsk();
    case 'open-vault-id': return openVaultById(value);
    case 'forget-vault': return forgetVault(value);
    case 'open-recent': return openRecent(value);
    case 'remove-recent': state.recent = removeRecent(loadRecent(globalThis.localStorage), value); storeRecent(globalThis.localStorage, state.recent); return renderStartPage();
    case 'clear-recent': state.recent = []; storeRecent(globalThis.localStorage, []); notify('success', t('notice.recentCleared')); return renderStartPage();
    case 'sample': return openSampleVault(value);
    case 'arrange': return startCards?.arrange();
    case 'theme-settings': return popups.open('settings', { tab: 'appearance' });
    case 'start-settings': return popups.open('settings', { tab: 'start' });
    case 'screen-fx': updateSettings({ screenTransition: value }); return notify('info', t('notice.screenFx', { name: t(`fx.kind.${value}`) }));
    case 'fx-settings': return popups.open('settings', { tab: 'screenFx' });
    case 'settings': return run('settings');
    case 'language': return run('language');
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

// ───────────────────────── background (animated / image)

let appBackground = null;
let startBackground = null;

function backgroundColors() {
  const theme = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme);
  return { bg: theme.colors.bg, accent: theme.colors.accent, text: theme.colors.text, dark: theme.dark, danger: '#e5484d' };
}

function updateBackgroundState() {
  const s = state.settings;
  const layer = root.querySelector('.app-bg');
  if (!layer) return;
  if (!appBackground) appBackground = new AnimatedBackground(layer.querySelector('.anim-bg'), { colors: backgroundColors, speed: () => motionFactor(s.motionSpeed), kind: s.animation });
  appBackground.speed = () => motionFactor(state.settings.motionSpeed);
  appBackground.setKind(s.animation);
  if (startBackground && startBackground.kind !== s.animation) startBackgroundChangedAt = Date.now();
  startBackground?.setKind(s.animation);
  const showStart = state.showStart;
  const animated = s.backgroundKind === 'animated' && !showStart && !s.animationOnStartOnly && s.backgroundOpacity > 0;
  layer.classList.toggle('animated', animated);
  layer.classList.toggle('image', s.backgroundKind === 'image' && Boolean(state.backgroundUrl));
  layer.style.setProperty('--bg-opacity', String(s.backgroundOpacity / 100));
  const image = layer.querySelector('.image-bg');
  const fit = s.backgroundFit;
  image.style.backgroundImage = state.backgroundUrl && s.backgroundKind === 'image' ? `url("${state.backgroundUrl}")` : 'none';
  image.style.backgroundSize = { cover: 'cover', contain: 'contain', tile: 'auto', center: 'auto', stretch: '100% 100%' }[fit];
  image.style.backgroundRepeat = fit === 'tile' ? 'repeat' : 'no-repeat';
  if (animated) appBackground.start(); else appBackground.stop();
  if (showStart && startBackground) {
    if (s.backgroundKind === 'animated') startBackground.start(); else { startBackground.stop(); startBackground.draw(); }
  }
}

let startBackgroundChangedAt = Date.now();

function randomAnimation(current) {
  const others = ANIMATIONS.filter((kind) => kind !== current);
  return others[Math.floor(Math.random() * others.length)];
}

function rotateStartBackground() {
  startBackgroundChangedAt = Date.now();
  const next = randomAnimation(state.settings.animation);
  const canvas = root.querySelector('#start-page .start-bg');
  if (!canvas) return updateSettings({ animation: next }, { quiet: true });
  canvas.classList.add('fading');
  setTimeout(() => {
    updateSettings({ animation: next }, { quiet: true });
    startBackground?.setKind(next);
    root.querySelector('#start-page .start-bg')?.classList.remove('fading');
  }, 450);
  return undefined;
}

function tickStartBackground() {
  const s = state.settings;
  const showing = state.showStart && s.backgroundKind === 'animated' && s.animationInterval > 0 && !document.hidden && !tutorial?.state().active;
  if (!showing) { startBackgroundChangedAt = Date.now(); return; }
  if (Date.now() - startBackgroundChangedAt >= s.animationInterval * 1000) rotateStartBackground();
}

function shuffleBackground() {
  const next = (startBackground ?? appBackground)?.shuffle() ?? ANIMATIONS[0];
  updateSettings({ animation: next, backgroundKind: 'animated' });
  notify('info', t('notice.animation', { name: t(`animation.${next}`) }));
}

async function loadBackground() {
  try {
    state.backgroundUrl = await native.backgroundUrl(state.settings);
  } catch (error) {
    state.backgroundUrl = null;
    showError('error.background', error);
  }
  updateBackgroundState();
  if (state.showStart) renderStartPage();
}

async function chooseBackground() {
  try {
    if (desktop) {
      const path = await native.chooseImage(state.settings.lastDirectory);
      if (path) await setBackgroundFromPath(path);
    } else {
      const [file] = await native.pickWithInput('image/*');
      if (file) await setBackgroundFromFile(file);
    }
  } catch (error) {
    showError('error.background', error);
  }
}

async function setBackgroundFromPath(path) {
  const stored = await withProgress('progress.background', basename(String(path).replace(/\\/g, '/')), (op) => native.importBackground(path, op));
  updateSettings({ backgroundImage: stored, backgroundName: basename(String(path).replace(/\\/g, '/')), backgroundKind: 'image' });
  await loadBackground();
  notify('success', t('notice.background'));
}

async function setBackgroundFromFile(file) {
  await native.storeWebBackground(file);
  updateSettings({ backgroundImage: `web:${file.name}:${Date.now()}`, backgroundName: file.name, backgroundKind: 'image' });
  await loadBackground();
  notify('success', t('notice.background'));
}

async function removeBackground() {
  await native.clearBackground();
  state.backgroundUrl = null;
  updateSettings({ backgroundImage: null, backgroundName: '', backgroundKind: state.settings.backgroundKind === 'image' ? 'animated' : 'none' });
  notify('success', t('notice.backgroundCleared'));
}

// ───────────────────────── settings, theme

function updateSettings(patch, { quiet = false } = {}) {
  const previous = state.settings;
  state.settings = { ...state.settings, ...patch };
  storeSettings(globalThis.localStorage, state.settings);
  if (quiet) return;
  applySettings(previous);
}

const EDITOR_KEYS = ['markdownBar', 'vimMode', 'backlinksInDocument', 'spellcheck', 'autoPair', 'tabSize', 'indentWithTabs', 'showLineNumbers', 'readableLineLength', 'smartLists', 'foldHeading', 'foldIndent', 'propertyDisplay', 'strictLineBreaks', 'showInlineTitle', 'editorFontSize', 'lineHeight', 'editorFontFamily', 'language'];

/** The CSS snippets that are on, in one style element after the program's own. */
function applySnippets(s) {
  let style = document.getElementById('user-snippets');
  if (!style) { style = document.createElement('style'); style.id = 'user-snippets'; document.head.append(style); }
  const css = (s.cssSnippets ?? []).filter((x) => x.on && x.css.trim()).map((x) => `/* ${x.name.replace(/\*\//g, '')} */\n${x.css}`).join('\n\n');
  if (style.textContent !== css) style.textContent = css;
}

function applySettings(previous = {}) {
  const s = state.settings;
  const theme = resolveTheme(s.theme, prefersDark(), s.customTheme);
  applyTheme(theme);
  applyFont(s);
  applySnippets(s);
  native.setWindowTheme(theme.dark);
  if (s.language !== getLanguage()) {
    setLanguage(s.language);
    native.setBackendLanguage(s.language);
    if (previous.language) notify('info', t('notice.language'));
    publishCatalog();
  }
  if (s.backgroundImage !== previous.backgroundImage) loadBackground();
  if (s.theme !== previous.theme && previous.theme) notify('info', t('notice.theme', { name: themeName(s.theme, getLanguage()) }));
  if (EDITOR_KEYS.some((key) => s[key] !== previous[key])) for (const view of workspace?.views() ?? []) view.settingsChanged?.();
  if (s.theme !== previous.theme || s.customTheme !== previous.customTheme) for (const view of workspace?.views() ?? []) if (view.type === 'graph' || view.type === 'localgraph') view.draw?.();
  if (s.hotkeys !== previous.hotkeys) publishCatalog();
  if (JSON.stringify(s.plugins) !== JSON.stringify(previous.plugins)) renderToolbar();
  if (s.language !== previous.language && previous.language) { renderToolbar(); workspace?.renderHeaders(); }
  renderAll();
  updateMinimumWidth();
}

function setUiZoom(value) {
  updateSettings({ zoom: Math.max(ZOOM.min, Math.min(ZOOM.max, Math.round(value))) });
  notify('info', t('notice.zoom', { value: state.settings.zoom }));
}

function openThemePicker(anchor) {
  const element = root.querySelector('.split-button [data-command="themeMenu"]')?.closest('.split-button') ?? root.querySelector('[data-command="themeMenu"]');
  const current = state.settings.theme;
  const L = getLanguage();
  const handlers = {
    'custom:theme-custom': () => updateSettings({ theme: CUSTOM }),
    'custom:theme-custom-settings': () => popups.open('settings', { tab: 'appearance', themeGroup: 'custom' }),
    'custom:theme-system': () => updateSettings({ theme: SYSTEM }),
  };
  const themeItems = (list) => list.map((theme) => {
    handlers[`custom:theme:${theme.id}`] = () => updateSettings({ theme: theme.id });
    return { id: `custom:theme:${theme.id}`, label: themeName(theme.id, L), swatch: theme.swatch, checked: current === theme.id };
  });
  const dark = themeItems(DARK_THEMES);
  const light = themeItems(LIGHT_THEMES);
  const custom = resolveTheme(CUSTOM, prefersDark(), state.settings.customTheme);
  const group = (key, glyph, title, children) => ({ id: `grid:${key}`, grid: true, columns: 2, label: title, icon: glyph, items: children });
  const items = [
    { id: 'custom:theme-custom', label: t('theme.customUse'), swatch: custom.swatch, checked: current === CUSTOM },
    { id: 'custom:theme-custom-settings', label: t('theme.customSettings'), icon: 'gear' },
    { separator: true },
    { id: 'custom:theme-system', label: themeName(SYSTEM, L), icon: 'sun', checked: current === SYSTEM },
    group('themesDark', 'moon', t('theme.darkGroup', { count: DARK_THEMES.length }), dark),
    group('themesLight', 'sun', t('theme.lightGroup', { count: LIGHT_THEMES.length }), light),
    { separator: true },
    ...menuItems(['theme']),
  ];
  return showMenu(items, anchor ?? anchorBelow(element), 'theme', { handlers, header: { icon: 'palette', title: t('theme.pickTitle') } });
}

// ───────────────────────── progress

let opCounter = 0;
async function withProgress(titleKey, name, task) {
  const op = `op-${Date.now().toString(36)}-${opCounter++}`;
  let shown = false;
  let last = null;
  const timer = setTimeout(() => {
    shown = true;
    popups.open('progress', { title: t(titleKey), name, op, last });
  }, 250);
  const unlisten = await native.listen('io-progress', (progress) => {
    if (progress.op !== op) return;
    last = progress;
    if (shown) popups.post('progress', { type: 'progress', ...progress });
  });
  try {
    return await task(op);
  } finally {
    clearTimeout(timer);
    unlisten();
    if (shown) {
      popups.post('progress', { type: 'done' });
      setTimeout(() => popups.close('progress'), 300);
    }
  }
}

// ───────────────────────── confirmation & exit

async function ask(params) {
  const result = await popups.open('confirm', params);
  return result?.choice ?? 'cancel';
}

async function requestExit() {
  if (desktop) return appWindow.close();
  return undefined;
}

/** Before the window closes: every note is saved (notes save themselves; this catches the last edit). */
async function confirmExit() {
  try {
    for (const view of workspace?.views() ?? []) await view.save?.();
    await saveLayoutNow();
  } catch (error) {
    const choice = await ask({
      icon: 'warning', title: t('confirm.exitTitle'), message: t('confirm.exitSaveFailed', { error: native.errorText(error) }),
      buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'quit', label: t('confirm.quitAnyway'), icon: 'exit', danger: true, primary: true }],
    });
    return choice === 'quit';
  }
  if (recorder.recording) recorder.cancel();
  return true;
}

// ───────────────────────── menus (popup windows)

const screenOffset = { x: 0, y: 0, measured: false };
function estimateOffset() {
  if (screenOffset.measured) return;
  const border = Math.max(0, (window.outerWidth - window.innerWidth) / 2);
  screenOffset.x = window.screenX + border;
  screenOffset.y = window.screenY + Math.max(0, window.outerHeight - window.innerHeight - border);
}
window.addEventListener('pointermove', (event) => {
  if (!event.isTrusted) return;
  screenOffset.x = event.screenX - event.clientX;
  screenOffset.y = event.screenY - event.clientY;
  screenOffset.measured = true;
}, { passive: true });

function toScreen(x, y) {
  if (popups.useFrames) return { x: window.screenX + x, y: window.screenY + y };
  estimateOffset();
  return { x: screenOffset.x + x, y: screenOffset.y + y };
}

function anchorBelow(element) {
  const rect = element.getBoundingClientRect();
  const point = toScreen(rect.left, rect.bottom + 2);
  return { ...point, flipY: toScreen(rect.left, rect.top - 2).y };
}

/** Below a Markdown bar button of the active note, else below the toolbar. */
const anchorForBar = (id) => anchorBelow(noteView()?.el?.querySelector(`.md-bar:not([hidden]) [data-md="${id}"]`) ?? root.querySelector('#toolbar'));
const anchorFor = (command) => anchorBelow(root.querySelector(`[data-command="${command}"]`) ?? root.querySelector('#toolbar'));
const anchorAt = (event) => {
  // A pop-out window: from its own place on the screen.
  const view = event.view;
  if (view && view !== window && !view.closed) {
    const border = Math.max(0, (view.outerWidth - view.innerWidth) / 2);
    const x = view.screenX + border + event.clientX;
    const y = view.screenY + Math.max(0, view.outerHeight - view.innerHeight - border) + event.clientY;
    if (popups.useFrames) {
      // Menus of the web version are drawn in the main page: as near as it can.
      const p = toScreen(0, 0);
      return { x: Math.max(4, x - p.x), y: Math.max(4, y - p.y), flipY: Math.max(4, y - p.y) };
    }
    return { x: x + 1, y: y + 1, flipY: y };
  }
  const p = toScreen(event.clientX, event.clientY);
  return { x: p.x + 1, y: p.y + 1, flipY: p.y };
};

function menuItems(ids) {
  return ids.map((id) => (id === '-' ? { separator: true } : typeof id === 'object' ? {
    id: `submenu:${id.sub}`, label: t(`submenu.${id.sub}`), icon: SUBMENUS[id.sub].icon, submenu: true,
    disabled: !SUBMENUS[id.sub].items.some((item) => item !== '-' && commandEnabled(item)),
  } : {
    id, label: t(commands[id].label), icon: commands[id].icon, shortcut: commandKey(id) ? keyLabel(commandKey(id)) : '', disabled: !commandEnabled(id), checked: commands[id].checked?.(),
  }));
}

function withChildren(items, handlers, depth = 0) {
  return items.map((item) => {
    if (!item.submenu || item.children || depth > 3) return item;
    const key = item.id.slice('submenu:'.length);
    const dynamic = state.dynamicMenus.get(key);
    if (dynamic) Object.assign(handlers, dynamic.handlers);
    const children = dynamic ? dynamic.items : SUBMENUS[key] ? menuItems(SUBMENUS[key].items) : null;
    return children ? { ...item, children: withChildren(children, handlers, depth + 1) } : item;
  });
}

async function showMenu(items, anchor, name = 'context', context = {}) {
  state.openMenu = name;
  renderMenubar();
  const header = context.header ?? (MENUS[name] ? { icon: MENU_ICONS[name], title: t(`menu.${name}`) } : { icon: 'note', title: 'MyMDShare' });
  context = { ...context, handlers: { ...context.handlers } };
  items = withChildren(items, context.handlers);
  const result = await popups.open('menu', { items, name, header }, { anchor });
  if (state.openMenu === name) {
    state.openMenu = null;
    state.lastMenuClose = { name, at: Date.now() };
    renderMenubar();
  }
  const id = result?.id;
  if (!id) return undefined;
  if (id.startsWith('submenu:')) {
    const key = id.slice('submenu:'.length);
    const at = result.at ?? anchor;
    const where = { x: at.x, y: at.y, flipY: at.flipY ?? at.y };
    const dynamic = state.dynamicMenus.get(key);
    if (dynamic) return showMenu(dynamic.items, where, name, { ...context, handlers: { ...context.handlers, ...dynamic.handlers }, header: dynamic.header });
    // A group with its rows given in place (the data menu's columns): opened again on its own.
    const inline = findMenuItem(items, id);
    if (inline?.children) return showMenu(inline.children, where, name, { ...context, header: { icon: inline.icon, title: inline.label } });
    if (!SUBMENUS[key]) return undefined;
    return showMenu(menuItems(SUBMENUS[key].items), where, name, { ...context, header: { icon: SUBMENUS[key].icon, title: t(`submenu.${key}`) } });
  }
  if (id.startsWith('custom:')) return context.handlers?.[id]?.();
  return run(id, context);
}

function findMenuItem(items, id) {
  for (const item of items ?? []) {
    if (item.id === id) return item;
    const inner = findMenuItem(item.children, id);
    if (inner) return inner;
  }
  return null;
}

const MENU_HOVER_MS = 140;

function openMenubarMenu(name) {
  const element = root.querySelector(`[data-menu="${name}"]`);
  if (!element) return;
  showMenu(menuItems(MENUS[name]), anchorBelow(element), name);
}

/** The "⋯" of a view's header: what can be done with the file shown. */
function viewMenu(anchor) {
  const view = activeView();
  const path = view?.path;
  const ids = view?.type === 'note'
    ? ['toggleReading', 'toggleSource', '-', 'splitRight', 'splitDown', 'closePane', 'togglePin', 'toggleStack', 'linkTab', 'openInNewWindow', 'moveToNewWindow', '-', 'renameFile', 'moveFile', 'duplicateFile', 'bookmarkActive', '-', 'openLocalGraph', 'slides', 'print', 'exportPdf', '-', 'copyPath', 'openWithDefault', 'revealInSystem', '-', 'deleteFile', 'closeTab']
    : path ? ['splitRight', 'splitDown', 'closePane', 'togglePin', 'toggleStack', 'linkTab', 'openInNewWindow', 'moveToNewWindow', '-', 'renameFile', 'moveFile', 'duplicateFile', 'bookmarkActive', '-', 'copyPath', 'openWithDefault', 'revealInSystem', '-', 'deleteFile', 'closeTab']
      : ['splitRight', 'splitDown', 'closePane', 'togglePin', 'toggleStack', 'openInNewWindow', 'moveToNewWindow', '-', 'closeTab'];
  return showMenu(menuItems(ids), anchor, 'context', { header: { icon: view?.icon?.() ?? 'note', title: view?.title?.() ?? '' } });
}

/** Lets the user give a file or folder its own icon or emoji (left panel, bookmarks, tabs). */
async function chooseItemIcon(path = activePath()) {
  const s = state.session;
  if (!s || !path) return;
  const icons = s.config.app.itemIcons ?? {};
  const folder = s.index.isFolder(path);
  const result = await popups.open('iconpicker', { path, title: basename(path), current: icons[path] ?? null, fallback: folder ? 'folder' : fileIconOf(path) });
  if (!result || (!result.pick && !result.reset)) return;
  const next = { ...icons };
  if (result.reset) delete next[path]; else next[path] = result.pick;
  s.config.app.itemIcons = next;
  await s.saveConfig('app');
  renderLeft();
  workspace?.renderHeaders?.();
}

/** The menu of a file or folder (file list, graph, search results, tabs). */
function fileMenu(event, path) {
  const s = state.session;
  if (!s || path == null) return undefined;
  const folder = path === '' || s.index.isFolder(path);
  const anchor = anchorAt(event);
  const handlers = {
    'custom:open': () => openFile(path),
    'custom:openTab': () => openFile(path, { newLeaf: true }),
    'custom:openSplit': () => openFile(path, { where: 'split' }),
    'custom:rename': () => startRename(path),
    'custom:move': () => moveFileAsk(path),
    'custom:duplicate': () => duplicateFile(path),
    'custom:delete': () => deleteFile(path),
    'custom:bookmark': () => { s.toggleBookmark(folder ? { type: 'folder', path } : { type: 'file', path }); renderLeft(); },
    'custom:copyPath': () => copyPath(path),
    'custom:reveal': () => revealInSystem(path),
    'custom:default': () => openWithDefault(path),
    'custom:newNote': () => newNote({ folder: path }),
    'custom:newCanvas': () => newCanvas(path),
    'custom:newBase': () => newBase(path),
    'custom:newFolder': () => newFolder(path),
    'custom:merge': () => mergeNote(path),
    'custom:print': () => openPrint([path]),
    'custom:searchIn': () => showSearch(`path:"${path}" `),
    'custom:localGraph': () => workspace.open({ type: 'localgraph', path }, { where: 'split' }),
    'custom:icon': () => chooseItemIcon(path),
  };
  const items = folder ? [
    { id: 'custom:newNote', label: t('action.newNote'), icon: 'noteNew' },
    { id: 'custom:newCanvas', label: t('action.newCanvas'), icon: 'canvasNew', disabled: !plugin('canvas') },
    { id: 'custom:newBase', label: t('action.newBase'), icon: 'database', disabled: !plugin('bases') },
    { id: 'custom:newFolder', label: t('action.newFolder'), icon: 'folderNew' },
    { separator: true },
    { id: 'custom:searchIn', label: t('files.searchIn'), icon: 'searchPane' },
    { id: 'custom:bookmark', label: t('action.bookmarkActive'), icon: 'bookmarkAdd' },
    ...(path ? [{ id: 'custom:icon', label: t('action.setItemIcon'), icon: 'emojiTool' }] : []),
    ...(path ? [{ separator: true }, { id: 'custom:rename', label: t('action.renameFile'), icon: 'rename', shortcut: 'F2' }, { id: 'custom:move', label: t('action.moveFile'), icon: 'move' }, { id: 'custom:delete', label: t('action.deleteFile'), icon: 'trash' }] : []),
    { separator: true },
    { id: 'custom:copyPath', label: t('action.copyPath'), icon: 'copyPath' },
    ...(s.vault.canReveal ? [{ id: 'custom:reveal', label: t('action.revealInSystem'), icon: 'openExternal' }] : []),
  ] : [
    { id: 'custom:open', label: t('files.open'), icon: 'folderOpen' },
    { id: 'custom:openTab', label: t('files.openTab'), icon: 'newTab' },
    { id: 'custom:openSplit', label: t('files.openSplit'), icon: 'splitRight' },
    { separator: true },
    { id: 'custom:rename', label: t('action.renameFile'), icon: 'rename', shortcut: 'F2' },
    { id: 'custom:move', label: t('action.moveFile'), icon: 'move' },
    { id: 'custom:duplicate', label: t('action.duplicateFile'), icon: 'duplicate' },
    ...(isNote(path) && plugin('noteComposer') ? [{ id: 'custom:merge', label: t('action.mergeNote'), icon: 'merge' }] : []),
    { id: 'custom:bookmark', label: t(s.isBookmarked(path) ? 'bookmarks.remove' : 'action.bookmarkActive'), icon: 'bookmarkAdd' },
    { id: 'custom:icon', label: t('action.setItemIcon'), icon: 'emojiTool' },
    ...(isNote(path) ? [{ id: 'custom:localGraph', label: t('action.openLocalGraph'), icon: 'graphLocal' }, { id: 'custom:print', label: t('action.print'), icon: 'print' }] : []),
    { separator: true },
    { id: 'custom:copyPath', label: t('action.copyPath'), icon: 'copyPath' },
    { id: 'custom:default', label: t('action.openWithDefault'), icon: 'openExternal' },
    ...(s.vault.canReveal ? [{ id: 'custom:reveal', label: t('action.revealInSystem'), icon: 'openExternal' }] : []),
    { separator: true },
    { id: 'custom:delete', label: t('action.deleteFile'), icon: 'trash' },
  ];
  return showMenu(items, anchor, 'context', { handlers, header: { icon: folder ? 'folder' : isCanvas(path) ? 'canvas' : 'note', title: path ? basename(path) : s.name } });
}

function contextMenu(event, kind, payload = {}) {
  const anchor = anchorAt(event);
  if (kind === 'file') return fileMenu(event, payload.path);
  if (kind === 'tab') {
    const tab = workspace.allTabs().find((x) => x.id === payload.tabId);
    const handlers = {
      'custom:close': () => workspace.close(payload.tabId),
      'custom:closeOthers': () => workspace.closeOthers(payload.tabId),
      'custom:pin': () => workspace.togglePin(payload.tabId),
      'custom:split': async () => { await workspace.activate(payload.tabId); await workspace.splitActive('row'); },
      'custom:splitDown': async () => { await workspace.activate(payload.tabId); await workspace.splitActive('column'); },
      'custom:reveal': () => { if (tab?.state?.path) { panes.revealPath(tab.state.path); showLeft('files'); } },
      'custom:rename': () => tab?.state?.path && startRename(tab.state.path),
      'custom:copyPath': () => tab?.state?.path && copyPath(tab.state.path),
      'custom:closeRight': () => workspace.closeRight(payload.tabId),
      'custom:stack': () => workspace.toggleStack(workspace.leafOfTab(payload.tabId)?.id),
      'custom:link': () => linkTabAsk(payload.tabId, anchor),
      'custom:unlink': () => workspace.unlinkTab(payload.tabId),
      'custom:popCopy': () => popOutTab(payload.tabId, true),
      'custom:popMove': () => popOutTab(payload.tabId, false),
      'custom:toMain': () => { const w = workspace.windowOfTab(payload.tabId); if (w) workspace.mergeWindow(w); },
      'custom:bookmarkAll': () => bookmarkAllTabs(workspace.leafOfTab(payload.tabId)),
    };
    const leaf = workspace.leafOfTab(payload.tabId);
    const inWindow = Boolean(workspace.windowOfTab(payload.tabId));
    return showMenu([
      { id: 'custom:close', label: t('tabs.close'), icon: 'close', shortcut: keyLabel('Ctrl+W') },
      { id: 'custom:closeOthers', label: t('tabs.closeOthers'), icon: 'closeAll' },
      { id: 'custom:closeRight', label: t('action.closeTabsRight'), icon: 'closeRight', disabled: !leaf || leaf.tabs.findIndex((x) => x.id === payload.tabId) >= leaf.tabs.length - 1 },
      { id: 'custom:pin', label: t(tab?.pinned ? 'tabs.unpin' : 'tabs.pin'), icon: 'pin' },
      { separator: true },
      { id: 'custom:stack', label: t('action.toggleStack'), icon: 'stackTabs', checked: Boolean(leaf?.stacked) },
      tab?.link ? { id: 'custom:unlink', label: t('action.unlinkTab'), icon: 'unlink' } : { id: 'custom:link', label: t('action.linkTab'), icon: 'linkTab', disabled: workspace.allTabs().length < 2 },
      ...(plugin('bookmarks') ? [{ id: 'custom:bookmarkAll', label: t('action.bookmarkAllTabs'), icon: 'bookmarkAdd' }] : []),
      { separator: true },
      { id: 'custom:popCopy', label: t('action.openInNewWindow'), icon: 'newWindow' },
      { id: 'custom:popMove', label: t('action.moveToNewWindow'), icon: 'windowMove' },
      ...(inWindow ? [{ id: 'custom:toMain', label: t('action.moveToMainWindow'), icon: 'windowMerge' }] : []),
      { separator: true },
      { id: 'custom:split', label: t('action.splitRight'), icon: 'splitRight' },
      { id: 'custom:splitDown', label: t('action.splitDown'), icon: 'splitDown' },
      ...(tab?.state?.path ? [{ separator: true }, { id: 'custom:reveal', label: t('action.revealActive'), icon: 'reveal' }, { id: 'custom:rename', label: t('action.renameFile'), icon: 'rename' }, { id: 'custom:copyPath', label: t('action.copyPath'), icon: 'copyPath' }] : []),
    ], anchor, 'context', { handlers, header: { icon: tab?.view?.icon?.() ?? 'note', title: tab?.view?.title?.() ?? '' } });
  }
  if (kind === 'canvas') {
    const view = payload.view;
    const p = payload.point;
    const handlers = {
      'custom:text': () => view.addNode({ type: 'text', text: '', width: 260, height: 140 }, p),
      'custom:note': async () => { const path = await pickFile({ notes: true }); if (path) view.addNode({ type: 'file', file: path, width: 400, height: 400 }, p); },
      'custom:media': async () => { const path = await pickFile({ media: true }); if (path) view.addNode({ type: 'file', file: path, width: 400, height: 300 }, p); },
      'custom:link': async () => { const url = await prompt(t('canvas.linkPrompt'), 'https://'); if (url) view.addNode({ type: 'link', url, width: 400, height: 300 }, p); },
      'custom:group': () => view.addNode({ type: 'group', label: '', width: 500, height: 400 }, p),
      'custom:fit': () => view.fit(),
      'custom:png': () => exportCanvasImage('png', view),
      'custom:svg': () => exportCanvasImage('svg', view),
    };
    return showMenu([
      { id: 'custom:text', label: t('canvas.addText'), icon: 'cardText' },
      { id: 'custom:note', label: t('canvas.addNote'), icon: 'cardNote' },
      { id: 'custom:media', label: t('canvas.addMedia'), icon: 'imageNote' },
      { id: 'custom:link', label: t('canvas.addLink'), icon: 'cardLink' },
      { id: 'custom:group', label: t('canvas.addGroup'), icon: 'group' },
      { separator: true },
      { id: 'custom:fit', label: t('canvas.fit'), icon: 'zoomFit' },
      { separator: true },
      { id: 'custom:png', label: t('canvas.exportPng'), icon: 'exportImage' },
      { id: 'custom:svg', label: t('canvas.exportSvg'), icon: 'svgFile' },
    ], anchor, 'context', { handlers, header: { icon: 'canvas', title: view.title() } });
  }
  if (kind === 'panel') return showMenu(menuItems(['leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', '-', sub('panes'), '-', 'settings']), anchor, 'context', { header: { icon: 'panelLeft', title: t('menu.view') } });
  if (kind === 'start') return showMenu(menuItems(['openVault', 'newVault', 'manageVaults', 'openSample', '-', 'shuffleBackground', 'backgroundImage', '-', 'tutorial', 'about']), anchor, 'context', { header: { icon: 'home', title: t('action.startPage') } });
  if (kind === 'status') return showMenu(menuItems(['statusBar', '-', 'zoomIn', 'zoomOut', 'zoomReset', '-', 'theme', 'language']), anchor, 'context', { header: { icon: 'statusBar', title: t('action.statusBar') } });
  return showMenu(menuItems(['newNote', 'quickSwitcher', 'commandPalette', '-', 'settings', 'about']), anchor, 'context', { header: { icon: 'note', title: 'MyMDShare' } });
}

function textContextMenu(element, event) {
  const anchor = anchorAt(event);
  const handlers = {
    'custom:cut': () => { element.focus(); document.execCommand('cut'); },
    'custom:copy': () => { element.focus(); document.execCommand('copy'); },
    'custom:paste': async () => { element.focus(); const text = await native.clipboardRead().catch(() => ''); document.execCommand('insertText', false, text ?? ''); },
    'custom:selectAll': () => { element.focus(); element.select?.(); },
    'custom:undo': () => { element.focus(); document.execCommand('undo'); },
  };
  const hasSel = element.selectionStart !== element.selectionEnd;
  return showMenu([
    { id: 'custom:undo', label: t('action.undoText'), icon: 'undo', shortcut: keyLabel('Ctrl+Z') }, { separator: true },
    { id: 'custom:cut', label: t('action.cut'), icon: 'cut', shortcut: keyLabel('Ctrl+X'), disabled: !hasSel },
    { id: 'custom:copy', label: t('action.copy'), icon: 'copy', shortcut: keyLabel('Ctrl+C'), disabled: !hasSel },
    { id: 'custom:paste', label: t('action.paste'), icon: 'paste', shortcut: keyLabel('Ctrl+V') }, { separator: true },
    { id: 'custom:selectAll', label: t('action.selectText'), icon: 'selectAll', shortcut: keyLabel('Ctrl+A') },
  ], anchor, 'context', { handlers, header: { icon: 'edit', title: t('menu.edit') } });
}

/** The editor's own menu: cut / copy / paste, formatting, and what the word under the pointer is (a link). */
function editorContextMenu(event, view) {
  const anchor = anchorAt(event);
  const editor = view.editor;
  const link = event.target.closest('[data-href], a.internal-link');
  const handlers = {
    'custom:cut': () => { editor.focus(); document.execCommand('cut'); },
    'custom:copy': () => { editor.focus(); document.execCommand('copy'); },
    'custom:paste': async () => { editor.focus(); const text = await native.clipboardRead().catch(() => ''); editor.replaceSelection(text ?? ''); },
    'custom:openLink': () => openLink(link.dataset.href, view.path),
    'custom:openLinkTab': () => openLink(link.dataset.href, view.path, { newLeaf: true }),
  };
  const hasSel = Boolean(editor?.selectedText());
  const items = [
    ...(link ? [{ id: 'custom:openLink', label: t('editor.openLink'), icon: 'wikilink' }, { id: 'custom:openLinkTab', label: t('files.openTab'), icon: 'newTab' }, { separator: true }] : []),
    { id: 'custom:cut', label: t('action.cut'), icon: 'cut', shortcut: keyLabel('Ctrl+X'), disabled: !hasSel },
    { id: 'custom:copy', label: t('action.copy'), icon: 'copy', shortcut: keyLabel('Ctrl+C'), disabled: !hasSel },
    { id: 'custom:paste', label: t('action.paste'), icon: 'paste', shortcut: keyLabel('Ctrl+V') },
    { separator: true },
    ...dataMenuItems(view, handlers, editorTableTarget(view, event)),
    { separator: true },
    ...menuItems([sub('format'), sub('heading'), 'insertLink', 'bulleted', 'numbered', 'checklist', 'quote', '-', sub('blocks'), 'embedFile', 'insertTemplate', '-', 'extractSelection', 'searchVault']),
  ];
  return showMenu(items, anchor, 'context', { handlers, header: { icon: 'edit', title: view.title() } });
}

/** "Reveal in the file list": the active file's folders open, its row in sight and flashing. */
function revealActiveFile() {
  const path = activePath();
  if (!path) return notify('info', t('files.revealNothing'));
  panes.revealPath(path);
  showLeft('files');
  requestAnimationFrame(() => {
    const row = [...root.querySelectorAll('#left-panel .nav-row[data-nav]')].find((r) => r.dataset.nav === path) ?? root.querySelector('#left-panel .nav-row.is-active');
    if (!row) return;
    row.scrollIntoView({ block: 'center' });
    row.classList.remove('reveal-flash');
    void row.offsetWidth;
    row.classList.add('reveal-flash');
  });
  return undefined;
}

// ───────────────────────── data: sorting tables and lines, charts of a selection

/** The source lines of a note view (the editor's while editing, the saved text while reading). */
function viewLines(view) {
  return view.mode !== 'reading' && view.editor ? view.editor.lines : String(view.text ?? '').split('\n');
}

/** Replaces source lines from…to (inclusive) of a note view with `next`, as one undo step while editing. */
function replaceViewLines(view, from, to, next) {
  if (view.mode !== 'reading' && view.editor) {
    const ed = view.editor;
    ed.replaceRange(next.join('\n'), { line: from, ch: 0 }, { line: to, ch: ed.lines[to].length }, { select: 'around' });
    return;
  }
  const lines = String(view.text ?? '').split('\n');
  lines.splice(from, to - from + 1, ...next);
  view.setText(lines.join('\n'));
}

/**
 * What the pointer or the cursor is on: { table, col, rows: [from, to] | null } for a table
 * (a table drawn in the editor, the source lines of one, or a table of the reading view), else null.
 */
function editorTableTarget(view, event = null) {
  const lines = viewLines(view);
  const drawn = event?.target?.closest?.('.w-region-table, .markdown-reading .table-wrap, .reading-view .table-wrap');
  if (drawn) {
    const start = Number(drawn.dataset.from ?? drawn.dataset.line);
    const table = Number.isFinite(start) ? findTable(lines, start) : null;
    if (!table) return null;
    const cell = event.target.closest('td, th');
    return { table, col: cell ? cell.cellIndex : 0, rows: selectedTableRows(drawn, table) };
  }
  const ed = view.mode !== 'reading' ? view.editor : null;
  if (!ed) return null;
  const { from, to } = ed.selectionRange();
  const table = findTable(lines, from.line) ?? findTable(lines, ed.cursor().line);
  if (!table) return null;
  const line = lines[ed.cursor().line] ?? '';
  const before = line.slice(0, ed.cursor().ch).replace(/\\\|/g, '');
  const pipes = (before.match(/\|/g) ?? []).length;
  const col = Math.max(0, Math.min(table.header.length - 1, line.trim().startsWith('|') ? pipes - 1 : pipes));
  const rows = to.line > from.line || from.ch !== to.ch ? [Math.max(from.line, table.sep + 1), Math.min(to.line, table.end)] : null;
  return { table, col, rows: rows && rows[0] <= rows[1] ? rows : null };
}

/** The rows of a drawn table the page selection touches, as source lines [from, to]; null without one. */
function selectedTableRows(element, table) {
  const selection = globalThis.getSelection?.();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const picked = [...element.querySelectorAll('tbody tr')].map((tr, k) => (range.intersectsNode(tr) ? k : -1)).filter((k) => k >= 0);
  if (!picked.length) return null;
  return [table.rows[picked[0]]?.line ?? table.sep + 1, table.rows[picked[picked.length - 1]]?.line ?? table.end];
}

const columnName = (table, c) => plainCell(table.header[c]) || t('sort.columnN', { n: c + 1 });

function sortTableBy(view, table, col, dir) {
  if (!table.rows.length) return;
  replaceViewLines(view, table.sep + 1, table.end, sortTableRows(viewLines(view), table, col, dir));
  notify('success', t('sort.tableDone', { name: columnName(table, col) }));
}

/** The lines "sort" works on: the selected lines, else the paragraph or list at the cursor. */
function sortScope(view) {
  const ed = view.mode !== 'reading' ? view.editor : null;
  if (!ed) return null;
  const { from, to } = ed.selectionRange();
  let last = to.line;
  if (to.ch === 0 && last > from.line) last--;
  if (last > from.line) return { from: from.line, to: last, selection: true };
  const block = blockAround(ed.lines, ed.cursor().line);
  return block.to > block.from ? { ...block, selection: false } : null;
}

function sortLinesIn(view, scope, mode) {
  const lines = viewLines(view).slice(scope.from, scope.to + 1);
  replaceViewLines(view, scope.from, scope.to, sortLines(lines, mode));
  notify('success', t('sort.linesDone', { n: lines.length }));
}

/** Sort ascending / descending: the table column at the cursor, else the selected lines or the block. */
function sortAtCursor(view, dir) {
  if (!view) return undefined;
  const target = editorTableTarget(view);
  if (target) return sortTableBy(view, target.table, target.col, dir);
  const scope = sortScope(view);
  if (!scope) return notify('info', t('sort.nothing'));
  return sortLinesIn(view, scope, dir === 'desc' ? 'desc' : 'asc');
}

/** The heading above a line (a chart's title), or ''. */
function headingAbove(lines, line) {
  for (let i = line - 1; i >= 0; i--) {
    const m = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(lines[i]);
    if (m) return plainCell(m[1]);
  }
  return '';
}

/** "Chart from selection": the selected text, else the table at the cursor. */
function chartFromView(view, target = undefined) {
  if (!view) return undefined;
  const lines = viewLines(view);
  target ??= editorTableTarget(view);
  const ed = view.mode !== 'reading' ? view.editor : null;
  const selected = ed?.selectedText() ?? '';
  let data = null;
  let title = '';
  if (target && (!selected || target.rows)) {
    data = chartDataFromTable(target.table, target.rows ? { from: target.rows[0], to: target.rows[1] } : {});
    title = headingAbove(lines, target.table.start);
  } else if (selected.trim()) {
    data = chartDataFromText(selected);
    title = headingAbove(lines, ed.selectionRange().from.line);
  }
  if (!data) return notify('info', t('chart.noData'));
  return openChartWindow({ title: title || view.title?.() || '', data, source: view.path ?? '' });
}

/** The context menu's data items: sorting (a table's columns, or lines) and charts. */
function dataMenuItems(view, handlers, target) {
  const items = [];
  if (target) {
    const { table, col } = target;
    const name = columnName(table, col);
    handlers['custom:sortColAsc'] = () => sortTableBy(view, table, col, 'asc');
    handlers['custom:sortColDesc'] = () => sortTableBy(view, table, col, 'desc');
    const columns = table.header.map((_, c) => {
      handlers[`custom:sortCol:${c}:asc`] = () => sortTableBy(view, table, c, 'asc');
      handlers[`custom:sortCol:${c}:desc`] = () => sortTableBy(view, table, c, 'desc');
      return {
        id: `submenu:sortCol${c}`, label: columnName(table, c), icon: c === col ? 'tableTool' : 'table', submenu: true,
        children: [{ id: `custom:sortCol:${c}:asc`, label: t('sort.asc'), icon: 'sortAsc' }, { id: `custom:sortCol:${c}:desc`, label: t('sort.desc'), icon: 'sortDesc' }],
      };
    });
    items.push({
      id: 'submenu:sortDataTable', label: t('submenu.sortData'), icon: 'sort', submenu: true,
      children: [
        { id: 'custom:sortColAsc', label: `${t('table.sortBy', { name })} · ${t('sort.asc')}`, icon: 'sortAsc' },
        { id: 'custom:sortColDesc', label: `${t('table.sortBy', { name })} · ${t('sort.desc')}`, icon: 'sortDesc' },
        { separator: true },
        ...columns,
      ],
    });
    if (target.rows) {
      handlers['custom:chartRows'] = () => chartFromView(view, target);
      items.push({ id: 'custom:chartRows', label: t('table.chartRows'), icon: 'chart' });
    }
    handlers['custom:chartTable'] = () => chartFromView(view, { ...target, rows: null });
    items.push({ id: 'custom:chartTable', label: t('table.chart'), icon: 'chart', shortcut: target.rows ? '' : keyLabel(commandKey('chartSelection')) });
    return items;
  }
  const scope = sortScope(view);
  const lineItems = LINE_SORTS.map((mode) => {
    handlers[`custom:sortLines:${mode}`] = () => sortLinesIn(view, scope, mode);
    return { id: `custom:sortLines:${mode}`, label: t(`sort.lines.${mode}`), icon: { asc: 'sortAZ', desc: 'sortZA', numAsc: 'sortNumAsc', numDesc: 'sortNumDesc', length: 'sortLength', reverse: 'reverse', unique: 'unique' }[mode] };
  });
  items.push({
    id: 'submenu:sortDataLines', label: t('submenu.sortData'), icon: 'sort', submenu: true, disabled: !scope,
    children: scope ? [{ id: 'custom:sortScope', label: t(scope.selection ? 'sort.selectionScope' : 'sort.blockScope', { n: scope.to - scope.from + 1 }), icon: 'selectAll', disabled: true }, { separator: true }, ...lineItems] : [],
  });
  const ed = view.mode !== 'reading' ? view.editor : null;
  handlers['custom:chartSelection'] = () => chartFromView(view, null);
  items.push({ id: 'custom:chartSelection', label: t('action.chartSelection'), icon: 'chart', shortcut: keyLabel(commandKey('chartSelection')), disabled: !ed?.selectedText().trim() });
  return items;
}

/** A table of the reading view: sorting by its columns and charts. */
function readingTableMenu(event, view) {
  const target = editorTableTarget(view, event);
  if (!target) return viewMenu(anchorAt(event));
  const handlers = {};
  return showMenu([...dataMenuItems(view, handlers, target), { separator: true }, ...menuItems(['toggleReading', 'print'])], anchorAt(event), 'context', { handlers, header: { icon: 'table', title: view.title() } });
}

/** The table row of a note that holds `text`: { target, element } with the editor's cursor on it (tutorial). */
function tableRowOf(view, text) {
  const lines = viewLines(view);
  const line = lines.findIndex((l) => l.includes('|') && l.includes(text));
  if (line < 0 || !view.editor) return null;
  view.editor.setSelection({ line, ch: lines[line].indexOf(text) + 1 }, undefined, { scroll: true });
  const target = editorTableTarget(view);
  return target ? { target, element: view.editor.el.querySelector(`.ln[data-i="${line}"]`) } : null;
}

/** The data menu of the table row holding `text`, its sort items in front (tutorial). */
function dataMenuAt(view, text) {
  const found = tableRowOf(view, text);
  if (!found) return undefined;
  const handlers = {};
  const [sortGroup, ...rest] = dataMenuItems(view, handlers, found.target);
  const box = found.element?.getBoundingClientRect();
  const anchor = box ? { ...toScreen(box.left + 60, box.bottom + 2), flipY: toScreen(box.left, box.top - 2).y } : anchorForBar('insertMenu');
  return showMenu([...sortGroup.children, { separator: true }, ...rest], anchor, 'context', { handlers, header: { icon: 'sort', title: t('submenu.sortData') } });
}

/** A chart window of the table holding `text` (tutorial). */
function chartOfTable(view, text) {
  const found = tableRowOf(view, text);
  return found ? chartFromView(view, { ...found.target, rows: null }) : undefined;
}

// ───────────────────────── chart windows

const CHART_PREFIX = 'mymdshare.chart.';
let chartCount = 0;

/** Opens a new chart window for `chart` ({ title, data, type, … }); every call makes another window. */
async function openChartWindow(chart) {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  pruneCharts();
  try {
    globalThis.localStorage?.setItem(`${CHART_PREFIX}${id}`, JSON.stringify({ type: 'bar', legend: true, ...chart, at: Date.now() }));
  } catch (error) { showError('error.chartWindow', error); return undefined; }
  const step = (chartCount++ % 8) * 28;
  const title = `${chart.title || t('chart.untitled')} - ${t('chart.window')}`;
  if (popups.useFrames) {
    openChartFrame(id, step);
  } else {
    const dark = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme).dark;
    const width = 1000;
    const height = 640;
    const x = Math.round(window.screenX + Math.max(20, (window.outerWidth - width) / 2) + step - 98);
    const y = Math.round(window.screenY + Math.max(40, (window.outerHeight - height) / 2) + step - 98);
    try {
      await native.invoke('open_chart_window', { id, title, x: Math.max(0, x), y: Math.max(0, y), width, height, dark });
    } catch (error) { showError('error.chartWindow', error); return undefined; }
  }
  notify('success', t('chart.opened', { title: chart.title || t('chart.untitled') }));
  return id;
}

function openChartFrame(id, step) {
  const kind = `chart-${id}`;
  const frame = document.createElement('div');
  frame.className = 'web-popup web-popup-chart';
  frame.dataset.kind = kind;
  // aria-label, not title: a title would show as a tooltip over the whole window.
  frame.innerHTML = `<iframe aria-label="${escapeHtml(t('chart.window'))}" src="${escapeHtml(`${location.pathname}?chart=${id}`)}"></iframe>`;
  const width = Math.min(1000, window.innerWidth - 40);
  const height = Math.min(640, window.innerHeight - 40);
  Object.assign(frame.style, {
    left: `${Math.max(4, (window.innerWidth - width) / 2 - 98 + step)}px`, top: `${Math.max(4, (window.innerHeight - height) / 2 - 98 + step)}px`,
    width: `${width}px`, height: `${height}px`, visibility: 'hidden',
  });
  document.body.append(frame);
  popups.frames.set(kind, frame);
  popups.frameMessage(kind, 'raise');
  frame.revealTimer = setTimeout(() => popups.reveal(kind, frame), 700);
  return frame;
}

/** Old charts' data goes when there are many (the newest 40 stay). */
function pruneCharts() {
  try {
    const store = globalThis.localStorage;
    const keys = [];
    for (let i = 0; i < store.length; i++) { const key = store.key(i); if (key?.startsWith(CHART_PREFIX)) keys.push(key); }
    if (keys.length < 40) return;
    const at = (key) => { try { return JSON.parse(store.getItem(key))?.at ?? 0; } catch { return 0; } };
    keys.sort((a, b) => at(b) - at(a)).slice(39).forEach((key) => store.removeItem(key));
  } catch { /* nothing to prune */ }
}

/** A chart window's data, as a Markdown table at the cursor of the current note. */
function insertChartTable(markdown) {
  const view = noteView();
  if (!view) return notify('info', t('chart.noNote'));
  const block = String(markdown ?? '').trim();
  if (!block) return undefined;
  if (view.mode !== 'reading' && view.editor) {
    const ed = view.editor;
    const at = ed.cursor();
    const line = ed.lines[at.line] ?? '';
    const before = line.trim() ? '\n\n' : (ed.lines[at.line - 1] ?? '').trim() ? '\n' : '';
    ed.replaceRange(`${before}${block}\n`, { line: at.line, ch: line.length });
  } else view.setText(`${String(view.text ?? '').replace(/\s*$/, '')}\n\n${block}\n`);
  notify('success', t('chart.inserted'));
  return undefined;
}

// ───────────────────────── document windows (user's guide, tutorial document)

async function openDocWindow(kind) {
  const info = DOC_KINDS[kind];
  if (!info) return undefined;
  popups.hideMenu();
  const url = `${location.pathname}?viewer=${kind}&lang=${getLanguage() === 'en' ? 'en' : 'ko'}`;
  if (popups.inline) return openDocFrame(kind, url);
  if (!desktop) {
    const opened = globalThis.open(url, `mymdshare-${docLabel(kind)}`);
    opened?.focus?.();
    return undefined;
  }
  const dark = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme).dark;
  try {
    await native.invoke('open_doc_window', { kind, title: docWindowTitle(t(info.title)), width: info.width, height: info.height, dark });
  } catch (error) {
    showError('error.docWindow', error);
  }
  return undefined;
}

function openDocFrame(kind, url) {
  const key = docLabel(kind);
  let frame = popups.frames.get(key);
  if (!frame) {
    frame = document.createElement('div');
    frame.className = `web-popup web-popup-doc web-popup-${key}`;
    frame.dataset.kind = key;
    frame.innerHTML = `<iframe aria-label="${escapeHtml(key)}" src="${escapeHtml(url)}"></iframe>`;
    document.body.append(frame);
    popups.frames.set(key, frame);
  }
  return frame;
}

function closeDocFrames() {
  for (const kind of Object.keys(DOC_KINDS)) if (popups.frames.has(docLabel(kind))) popups.close(docLabel(kind));
}

// ───────────────────────── external drag & drop

/** Files dropped on the window from outside: a folder opens as a vault; files go into the vault (and into the note being edited). */
async function handleDroppedPaths(paths, at = null) {
  const s = state.session;
  if (paths.length === 1) {
    const [isDir] = await native.invoke('paths_are_dirs', { paths }).catch(() => [false]);
    if (isDir) { await openFolderVault(paths[0]); return; }
  }
  if (!s) {
    const md = paths.find((p) => /\.(md|markdown)$/i.test(p));
    if (md) { await openFolderVault(String(md).replace(/[\\/][^\\/]*$/, '')); return; }
    notify('info', t('notice.openVaultFirst'));
    return;
  }
  const from = noteView()?.path ?? '';
  const links = await attachPaths(paths, from);
  const editor = editorOf();
  if (editor && links.length) { if (at) editor.placeAt(at.x, at.y); editor.replaceSelection(blockText(editor, links.join('\n'))); }
  else if (links.length) notify('success', t('notice.imported', { count: links.length }));
}

async function handleDroppedFiles(files) {
  const s = state.session;
  if (!s) { notify('info', t('notice.openVaultFirst')); return; }
  const from = noteView()?.path ?? '';
  const text = await saveAttachments(files, from);
  const editor = editorOf();
  if (editor && text) editor.replaceSelection(text);
  else if (text) notify('success', t('notice.imported', { count: files.length }));
}

function setDropActive(active) {
  state.dropActive = active;
  const overlay = root.querySelector('.drop-overlay');
  overlay.classList.toggle('visible', active);
  overlay.querySelector('span').textContent = t(state.session ? 'drop.hint' : 'drop.hintVault');
}

// ───────────────────────── events

/** The page's own events, given to #app (and to each pop-out window's page as well: openPopout). */
const rootListeners = [];
function onRoot(type, fn, options) {
  rootListeners.push([type, fn, options]);
  root.addEventListener(type, fn, options);
}

function bindEvents() {
  onRoot('click', (event) => {
    const target = event.target;
    if (slides?.onClick(event) && target.closest('#presentation')) return undefined;
    const menu = target.closest('[data-menu]');
    if (menu) {
      const name = menu.dataset.menu;
      if (state.lastMenuClose.name === name && Date.now() - state.lastMenuClose.at < 300) return undefined;
      if (state.openMenu === name) return undefined;
      return openMenubarMenu(name);
    }
    if (target.closest('[data-home]')) return showStartPage(!state.showStart || !hasVault());
    const start = target.closest('[data-start]');
    if (start && !start.disabled) return onStartAction(start);
    const windowControl = target.closest('[data-window]');
    if (windowControl) return windowButton(windowControl.dataset.window);
    if (target.closest('#view-host') && target.closest('[data-view-action], [data-tab], [data-tab-close], [data-tab-pin], [data-tab-new], [data-leaf-close]')) return undefined;
    const command = target.closest('[data-command]');
    if (command && !command.disabled) {
      const id = command.dataset.command;
      const anchor = ['themeMenu', 'exportMenu', 'headingMenu', 'insertMenu', 'workspaceMenu', 'openSample'].includes(id) ? anchorBelow(command.closest('.split-button') ?? command) : undefined;
      return run(id, { anchor });
    }
    if (target.closest('.side-panel')) return onPanelClick(event);
    return undefined;
  });

  onRoot('pointerdown', (event) => {
    const bar = event.button === 0 && event.target.closest?.('[data-pane-splitter]');
    if (bar) dragPaneSplit(bar, event);
  });
  onRoot('dblclick', (event) => {
    const row = event.target.closest('.side-panel [data-nav]');
    if (row && !row.hasAttribute('data-folder')) return undefined;
    if (row) return startRename(row.dataset.nav);
    return undefined;
  });

  onRoot('contextmenu', (event) => {
    const editable = event.target.closest('input:not([type="range"]):not([type="checkbox"]), textarea');
    if (editable) { event.preventDefault(); return textContextMenu(editable, event); }
    if (event.defaultPrevented) return undefined;
    const nav = event.target.closest('.side-panel [data-nav], .side-panel [data-open], .side-panel [data-bookmark]');
    if (nav) {
      event.preventDefault();
      const path = nav.dataset.nav ?? nav.dataset.open ?? state.session?.bookmarkAt(nav.dataset.bookmark)?.item.path;
      if (path != null) return fileMenu(event, path);
    }
    if (event.target.closest('.nav-tree[data-nav-root]')) { event.preventDefault(); return fileMenu(event, ''); }
    const view = activeView();
    const editorEl = event.target.closest('.md-editor, .cm-editor, [contenteditable="true"]');
    if (editorEl && view?.type === 'note' && view.editor && view.el.contains(editorEl)) { event.preventDefault(); return editorContextMenu(event, view); }
    if (event.target.closest('.reading-view, .markdown-reading') && view?.type === 'note') {
      if (event.target.closest('.table-wrap')) { event.preventDefault(); return readingTableMenu(event, view); }
      if (String(globalThis.getSelection?.() ?? '')) return undefined;
      event.preventDefault();
      return viewMenu(anchorAt(event));
    }
    event.preventDefault();
    if (event.target.closest('#start-page')) return contextMenu(event, 'start');
    if (event.target.closest('#statusbar')) return contextMenu(event, 'status');
    if (event.target.closest('.side-panel, #toolbar, #menubar')) return contextMenu(event, 'panel');
    return contextMenu(event, 'default');
  });

  onRoot('change', (event) => {
    const target = event.target;
    if (target.matches('[data-search-sort]')) { panes.searchSort = target.value; return renderLeft(); }
    if (target.matches('[data-prop-value]')) return panes.setProperty(target.dataset.propValue, propertyValue(target));
    if (target.matches('[data-inspect]')) return applyInspector(Number(target.dataset.inspect.split(':')[0]));
    if ('startToggle' in target.dataset) return updateSettings({ showStartPage: target.checked }, { quiet: true });
    if (target.dataset.startFx) return updateSettings({ [target.dataset.startFx]: /Ms$/.test(target.dataset.startFx) ? Number(target.value) : target.value }, { quiet: true });
    if ('startFxBack' in target.dataset) return updateSettings({ screenTransitionBack: target.checked }, { quiet: true });
    if ('startSpeed' in target.dataset) return updateSettings({ motionSpeed: Number(target.value) }, { quiet: true });
    if ('startOpacity' in target.dataset) return updateSettings({ startBackgroundOpacity: Number(target.value) }, { quiet: true });
    if ('startRandom' in target.dataset) return updateSettings({ animationRandom: target.checked }, { quiet: true });
    if ('startInterval' in target.dataset) { startBackgroundChangedAt = Date.now(); return updateSettings({ animationInterval: Number(target.value) }, { quiet: true }); }
    return undefined;
  });

  onRoot('input', (event) => {
    const target = event.target;
    if (target.matches('[data-search-input]')) {
      clearTimeout(bindEvents.searchTimer);
      bindEvents.searchTimer = setTimeout(() => { panes.searchQuery = target.value; renderLeft(); }, 180);
    }
    if (target.matches('[data-backlink-filter]')) { panes.backlinkFilter = target.value; keepFocusRender(renderRight, '[data-backlink-filter]'); }
    if (target.matches('[data-outline-filter]')) { panes.outlineFilter = target.value; keepFocusRender(renderRight, '[data-outline-filter]'); }
    if (target.matches('[data-task-filter]')) { panes.taskFilter = target.value; keepFocusRender(renderBottom, '[data-task-filter]'); }
    if ('startSpeed' in target.dataset) { target.parentElement.querySelector('output').textContent = `${target.value}%`; state.settings.motionSpeed = Number(target.value); }
    if ('startOpacity' in target.dataset) { target.parentElement.querySelector('output').textContent = `${target.value}%`; root.querySelector('.start-bg')?.style.setProperty('--start-bg-alpha', String(Number(target.value) / 100)); }
  });

  onRoot('keydown', (event) => {
    const rename = event.target.closest?.('[data-rename-input]');
    if (rename) {
      if (event.key === 'Enter') { event.preventDefault(); finishRename(rename, true); }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finishRename(rename, false); }
      return;
    }
    if (event.target.matches?.('[data-prop-new]') && event.key === 'Enter') { event.preventDefault(); addProperty(); return; }
    if (event.target.matches?.('[data-prop-value]') && event.key === 'Enter') { event.preventDefault(); event.target.dispatchEvent(new Event('change', { bubbles: true })); }
    if (event.target.matches?.('input[data-inspect]') && event.key === 'Enter') { event.preventDefault(); event.target.dispatchEvent(new Event('change', { bubbles: true })); }
    if (event.target.matches?.('textarea[data-inspect]') && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); event.target.dispatchEvent(new Event('change', { bubbles: true })); }
    if (event.target.matches?.('[data-inspect]') && event.key === 'Escape') { event.preventDefault(); activeView()?.focus?.(); renderRight(); }
    if (event.target.matches?.('[data-search-input]') && event.key === 'Enter') { panes.searchQuery = event.target.value; renderLeft(); }
  });
  onRoot('focusout', (event) => {
    const rename = event.target.closest?.('[data-rename-input]');
    if (rename && panes.renaming) setTimeout(() => { if (panes.renaming && document.activeElement !== rename) finishRename(rename, true); }, 0);
  });

  bindPanelDrag();

  onRoot('wheel', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.defaultPrevented) return;
    if (event.target.closest('.graph-view, .canvas-view')) return;
    event.preventDefault();
    setUiZoom(state.settings.zoom + (event.deltaY < 0 ? ZOOM.step : -ZOOM.step));
  }, { passive: false });

  root.querySelector('[data-split="bottom"]')?.addEventListener('pointerdown', (event) => {
    if (!state.settings.showBottomPanel) return;
    event.preventDefault();
    const startHeight = state.settings.bottomHeight;
    const room = () => Math.max(PANEL_MIN.bottom, Math.min(BOTTOM_MAX, (root.querySelector('#center')?.clientHeight ?? 600) - 160));
    pointerDrag(event, {
      cursor: 'row-resize',
      move: (dx, dy) => {
        const height = Math.round(Math.max(PANEL_MIN.bottom, Math.min(room(), startHeight - dy)));
        root.style.setProperty('--bottom-height', `${height}px`);
        state.settings.bottomHeight = height;
      },
      end: (e, moved) => { if (moved) updateSettings({ bottomHeight: state.settings.bottomHeight }, { quiet: true }); },
    });
  });

  root.querySelectorAll('[data-split="left"], [data-split="right"]').forEach((splitter) => splitter.addEventListener('pointerdown', (event) => {
    const side = splitter.dataset.split;
    if ((side === 'left' && !state.settings.showLeftPanel) || (side === 'right' && !state.settings.showRightPanel)) return;
    event.preventDefault();
    const key = side === 'left' ? 'leftWidth' : 'rightWidth';
    const startWidth = state.settings[key];
    const minimum = PANEL_MIN[side];
    pointerDrag(event, {
      cursor: 'col-resize',
      move: (dx) => {
        const width = Math.max(minimum, Math.min(PANEL_MAX, startWidth + (side === 'left' ? dx : -dx)));
        root.style.setProperty(side === 'left' ? '--left-width' : '--right-width', `${width}px`);
        state.settings[key] = width;
      },
      end: (e, moved) => { if (moved) updateSettings({ [key]: state.settings[key] }, { quiet: true }); },
    });
  }));

  let hoverTimer = 0;
  let hoverName = null;
  let lastPoint = null;
  const menubar = root.querySelector('#menubar');
  const cancelHover = () => { clearTimeout(hoverTimer); hoverTimer = 0; hoverName = null; };
  menubar?.addEventListener('mousemove', (event) => {
    const moved = Boolean(lastPoint) && (lastPoint.x !== event.screenX || lastPoint.y !== event.screenY);
    lastPoint = { x: event.screenX, y: event.screenY };
    const item = event.target.closest?.('[data-menu]');
    if (!item) return cancelHover();
    const name = item.dataset.menu;
    if (!moved || hoverName === name || state.openMenu === name || slides?.active) return;
    cancelHover();
    if (Date.now() - state.lastMenuClose.at < 400) return;
    const open = () => {
      hoverTimer = 0;
      if (!item.isConnected || state.openMenu === name || hoverName !== name) return;
      if (Date.now() - state.lastMenuClose.at < 400) return;
      openMenubarMenu(name);
    };
    hoverName = name;
    if (MENUS[state.openMenu]) open();
    else hoverTimer = setTimeout(open, MENU_HOVER_MS);
  });
  menubar?.addEventListener('mouseleave', () => { cancelHover(); lastPoint = null; });
  menubar?.addEventListener('mousedown', cancelHover);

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

  window.addEventListener('resize', frameThrottle(() => { if (slides?.active) slides.render(); }));
  // Slides take the keys first: the editor under them still has the focus and handles Escape itself.
  document.addEventListener('keydown', (event) => { if (slides?.active && slides.onKey(event)) event.stopPropagation(); }, true);
  document.addEventListener('keydown', onKeyDown);

  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (state.settings.theme !== SYSTEM) return;
    applySettings({ ...state.settings, theme: '' });
  });

  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) {
      const previous = state.settings;
      state.settings = loadSettings(globalThis.localStorage);
      applySettings(previous);
    } else if (event.key === RECENT_KEY || event.key === RECENT_DIRS_KEY || event.key === VAULTS_KEY) {
      state.recent = loadRecent(globalThis.localStorage);
      state.vaults = loadVaultList();
      if (state.showStart) renderStartPage();
    }
  });

  if (!desktop) {
    let depth = 0;
    const external = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');
    document.addEventListener('dragenter', (event) => { if (external(event)) { depth += 1; setDropActive(true); event.preventDefault(); } });
    document.addEventListener('dragover', (event) => { if (external(event)) event.preventDefault(); });
    document.addEventListener('dragleave', (event) => { if (!external(event)) return; depth = Math.max(0, depth - 1); if (!depth) setDropActive(false); });
    document.addEventListener('drop', (event) => {
      if (!external(event)) return;
      depth = 0;
      setDropActive(false);
      // An editor or a canvas takes its own drops.
      if (event.defaultPrevented || event.target.closest?.('.note-view, .canvas-view')) return;
      event.preventDefault();
      handleDroppedFiles([...(event.dataTransfer?.files ?? [])]);
    });
    window.addEventListener('beforeunload', (event) => {
      for (const view of workspace?.views() ?? []) view.save?.();
      saveLayoutNow();
      if (workspace?.views().some((v) => v.dirty)) { event.preventDefault(); event.returnValue = ''; }
    });
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden) { for (const view of workspace?.views() ?? []) view.save?.(); saveLayoutNow(); } });

  setInterval(() => {
    const clock = root.querySelector('#status-clock');
    if (clock) clock.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }, 15000);
}

function keepFocusRender(draw, selector) {
  const active = document.activeElement;
  const caret = active?.selectionStart ?? null;
  draw();
  const input = root.querySelector(selector);
  if (input && active?.matches?.(selector)) { input.focus(); if (caret != null) input.setSelectionRange(caret, caret); }
}

function addProperty() {
  const input = root.querySelector('[data-prop-new]');
  const key = input?.value.trim();
  if (!key) return;
  panes.setProperty(key, '');
}

async function onPanelClick(event) {
  const target = event.target;
  const s = state.session;
  const paneTab = target.closest('[data-pane-tab]');
  if (paneTab) {
    const [side, id] = paneTab.dataset.paneTab.split(':');
    if (side === 'bottom') return updateSettings({ bottomPane: id, showBottomPanel: true });
    if (side.endsWith('2')) return setSidePane2(side.slice(0, -1), id);
    // The lower pane's id chosen above: the two change places.
    if (state.settings[`${side}Split`] === id) return updateSettings({ [`${side}Split`]: sidePane(side), [`${side}Pane`]: id });
    return updateSettings(side === 'left' ? { leftPane: id, showLeftPanel: true } : { rightPane: id, showRightPanel: true });
  }
  const split = target.closest('[data-pane-split]');
  if (split) return setSidePane2(split.dataset.paneSplit, '');
  const unsplit = target.closest('[data-pane-unsplit]');
  if (unsplit) return setSidePane2(unsplit.dataset.paneUnsplit, null);
  if (!s) return undefined;
  const act = target.closest('[data-pane-act]');
  if (act) return paneAction(act.dataset.paneAct, act);
  const inspectAct = target.closest('[data-inspect-act]');
  if (inspectAct) { const [index, action] = inspectAct.dataset.inspectAct.split(':'); return applyInspector(Number(index), action); }
  const op = target.closest('[data-search-op]');
  if (op) { const input = root.querySelector('[data-search-input]'); panes.searchQuery = `${(input?.value ?? panes.searchQuery).trim()} ${op.dataset.searchOp}`.trim(); renderLeft(); root.querySelector('[data-search-input]')?.focus(); return undefined; }
  const task = target.closest('[data-task-toggle]');
  if (task) { const [path, line] = JSON.parse(task.dataset.taskToggle); return toggleTaskAt(path, line); }
  const mention = target.closest('[data-link-mention]');
  if (mention) return linkMention(JSON.parse(mention.dataset.linkMention));
  const bookmarkRemove = target.closest('[data-bookmark-remove]');
  if (bookmarkRemove) { const at = s.bookmarkAt(bookmarkRemove.dataset.bookmarkRemove); if (at) at.list.splice(at.index, 1); s.saveConfig('bookmarks'); renderLeft(); renderToolbarState(); return undefined; }
  const openAll = target.closest('[data-bookmark-openall]');
  if (openAll) { openBookmarkGroup(s.bookmarkAt(openAll.dataset.bookmarkOpenall)?.item); return undefined; }
  const group = target.closest('[data-bookmark-group]');
  if (group) { const at = s.bookmarkAt(group.dataset.bookmarkGroup); if (at) { at.item.collapsed = !at.item.collapsed; s.saveConfig('bookmarks'); renderLeft(); } return undefined; }
  const bookmark = target.closest('[data-bookmark]');
  if (bookmark) return openBookmark(s.bookmarkAt(bookmark.dataset.bookmark)?.item, event);
  const tagToggle = target.closest('[data-tag-toggle]');
  if (tagToggle) { const set = panes.expanded(); const key = `#${tagToggle.dataset.tagToggle}`; if (set.has(key)) set.delete(key); else set.add(key); panes.setExpanded(set); renderLeft(); return undefined; }
  const propToggle = target.closest('[data-prop-toggle]');
  if (propToggle) { const set = panes.expanded(); const key = `[${propToggle.dataset.propToggle}]`; if (set.has(key)) set.delete(key); else set.add(key); panes.setExpanded(set); renderLeft(); return undefined; }
  const searchQuery = target.closest('[data-search-query]');
  if (searchQuery) { showSearch(searchQuery.dataset.searchQuery); return undefined; }
  const tagRow = target.closest('[data-tag-row]');
  if (tagRow) return searchTag(tagRow.dataset.tagRow);
  const open = target.closest('[data-open]');
  if (open) return openFile(open.dataset.open, { newLeaf: event.ctrlKey || event.metaKey, line: open.dataset.line != null ? Number(open.dataset.line) : null });
  const taskGroup = target.closest('[data-task-group]');
  if (taskGroup && !target.closest('[data-open]')) { const p = taskGroup.dataset.taskGroup; if (panes.tasksCollapsed.has(p)) panes.tasksCollapsed.delete(p); else panes.tasksCollapsed.add(p); renderBottom(); return undefined; }
  const searchToggle = target.closest('[data-search-toggle]');
  if (searchToggle) { const p = searchToggle.dataset.searchToggle; if (panes.searchCollapsed.has(p)) panes.searchCollapsed.delete(p); else panes.searchCollapsed.add(p); renderLeft(); return undefined; }
  const backToggle = target.closest('[data-backlink-toggle]');
  if (backToggle) { const p = backToggle.dataset.backlinkToggle; if (panes.collapsed.backlinks.has(p)) panes.collapsed.backlinks.delete(p); else panes.collapsed.backlinks.add(p); renderRight(); return undefined; }
  const create = target.closest('[data-create-link]');
  if (create) return openLink(create.dataset.createLink, activePath() ?? '');
  const heading = target.closest('[data-heading-line]');
  if (heading) { activeView()?.revealLine?.(Number(heading.dataset.headingLine)); return undefined; }
  const propType = target.closest('[data-prop-type]');
  if (propType) return propertyTypeMenu(propType.dataset.propType, anchorBelow(propType));
  const propRemove = target.closest('[data-prop-remove]');
  if (propRemove) return panes.setProperty(propRemove.dataset.propRemove, null);
  if (target.closest('[data-prop-add]')) return addProperty();
  const propSearch = target.closest('[data-prop-search]');
  if (propSearch) return showSearch(`[${propSearch.dataset.propSearch}]`);
  const nav = target.closest('[data-nav]');
  if (nav && !target.closest('[data-rename-input]')) {
    const path = nav.dataset.nav;
    panes.selected = new Set([path]);
    if (nav.hasAttribute('data-folder')) {
      panes.selectedFolder = path;
      const set = panes.expanded();
      if (set.has(path)) set.delete(path); else set.add(path);
      panes.setExpanded(set);
      renderLeft();
      return undefined;
    }
    panes.selectedFolder = dirname(path);
    return openFile(path, { newLeaf: event.ctrlKey || event.metaKey || event.button === 1 });
  }
  return undefined;
}

function paneAction(id, element) {
  const s = state.session;
  switch (id) {
    case 'sortFiles': {
      const sorts = ['name', 'name-desc', 'modified', 'modified-old', 'created', 'created-old'];
      const handlers = Object.fromEntries(sorts.map((x) => [`custom:sort:${x}`, () => { s.config.app.fileSort = x; saveVaultState(); renderLeft(); }]));
      return showMenu(sorts.map((x) => ({ id: `custom:sort:${x}`, label: t(`search.sort.${x}`), icon: 'sortAZ', checked: (s.config.app.fileSort ?? 'name') === x })), anchorBelow(element), 'context', { handlers, header: { icon: 'sortAZ', title: t('files.sort') } });
    }
    case 'collapseFiles': panes.setExpanded(new Set([...panes.expanded()].filter((k) => k.startsWith('#')))); return renderLeft();
    case 'searchCollapse': {
      const all = (panes.lastResults ?? []).map((r) => r.path);
      if (all.every((p) => panes.searchCollapsed.has(p))) panes.searchCollapsed.clear(); else panes.searchCollapsed = new Set(all);
      return renderLeft();
    }
    case 'searchCopy': return copyText((panes.lastResults ?? []).map((r) => (state.settings.useWikiLinks ? `- [[${stem(r.path)}]]` : `- ${r.path}`)).join('\n'));
    case 'tagSort': panes.tagSort = panes.tagSort === 'count' ? 'name' : 'count'; return renderLeft();
    case 'propSort': panes.propSort = panes.propSort === 'count' ? 'name' : 'count'; return renderLeft();
    case 'outlineCollapse': panes.outlineCollapsed = !panes.outlineCollapsed; return renderRight();
    case 'graphSettings': return openGraphSettings(true);
    case 'searchHelp': return openDocWindow('guide');
    case 'bookmarkSearch': { s.toggleBookmark({ type: 'search', query: panes.searchQuery }); notify('success', t('notice.searchBookmarked')); return renderLeft(); }
    case 'bookmarkGroup': {
      prompt(t('bookmarks.groupPrompt'), t('bookmarks.group'), { title: t('bookmarks.newGroup'), icon: 'bookmark' }).then((name) => { if (name?.trim()) { s.addBookmarkGroup(name.trim()); renderLeft(); } });
      return undefined;
    }
    case 'toggleUnlinked': panes.collapsed.unlinked = !panes.collapsed.unlinked; return renderRight();
    case 'tasksDone': return updateSettings({ showDoneTasks: !state.settings.showDoneTasks });
    case 'tasksCollapse': {
      const all = panes.taskFiles ?? [];
      if (all.every((p) => panes.tasksCollapsed.has(p))) panes.tasksCollapsed.clear(); else panes.tasksCollapsed = new Set(all);
      return renderBottom();
    }
    case 'logCopy': return copyText(state.log.map((e) => `${new Date(e.at).toLocaleTimeString()}  ${e.kind}  ${e.text}`).join('\n'));
    case 'logClear': state.log = []; return renderBottom();
    default: return undefined;
  }
}

function propertyTypeMenu(key, anchor) {
  const s = state.session;
  const types = s.config.app.propertyTypes ?? {};
  const handlers = Object.fromEntries(PROPERTY_TYPES.map((type) => [`custom:ptype:${type}`, () => { s.config.app.propertyTypes = { ...types, [key]: type }; s.saveConfig('app'); renderRight(); }]));
  handlers['custom:prename'] = async () => { const name = await prompt(t('properties.renamePrompt'), key, { icon: 'properties' }); if (name && name !== key) panes.setProperty(key, splitFrontmatter(state.session.text(activePath()) ?? '').frontmatter?.[key] ?? '', name); };
  const icons = { text: 'edit', list: 'bulleted', number: 'numbered', checkbox: 'checklist', date: 'insertDate', datetime: 'insertTime', tags: 'tagPane' };
  return showMenu([
    { id: 'custom:prename', label: t('properties.rename'), icon: 'rename' }, { separator: true },
    ...PROPERTY_TYPES.map((type) => ({ id: `custom:ptype:${type}`, label: t(`properties.type.${type}`), icon: icons[type] ?? 'properties', checked: types[key] === type })),
  ], anchor, 'context', { handlers, header: { icon: 'properties', title: key } });
}

async function openBookmark(b, event) {
  if (!b) return;
  if (b.type === 'search') { showSearch(b.query); return; }
  if (b.type === 'graph') { await openGraph(); return; }
  if (b.type === 'folder') { panes.revealPath(join(b.path, 'x')); showLeft('files'); return; }
  if (b.path && !state.session.exists(b.path)) { notify('error', t('notice.fileMissing', { name: b.path })); return; }
  await openFile(b.path, { newLeaf: event?.ctrlKey || event?.metaKey, sub: b.sub ?? null });
}

/** An unlinked mention made into a link to the active note. */
async function linkMention({ source, line, col, length }) {
  const s = state.session;
  const target = activePath();
  if (!s || !target) return;
  const view = activeViewFor(source);
  const text = view?.type === 'note' ? (view.editor?.value ?? view.text) : await s.read(source);
  const lines = text.split('\n');
  const found = lines[line]?.slice(col, col + length);
  if (found == null) return;
  const link = s.linkTo(target, source, { alias: found !== stem(target) ? found : '' });
  lines[line] = `${lines[line].slice(0, col)}${link}${lines[line].slice(col + length)}`;
  const next = lines.join('\n');
  if (view?.setText) view.setText(next); else await s.write(source, next);
  refreshPanels();
}

/** Files dragged inside the window: onto folders (move), the file list root, notes (link), canvases (card). */
function bindPanelDrag() {
  onRoot('dragstart', (event) => {
    const row = event.target.closest?.('.side-panel [data-nav], .side-panel [data-open], .side-panel .outline-row');
    if (!row) return;
    if (row.classList.contains('outline-row')) {
      const path = activePath();
      event.dataTransfer.setData('text/plain', state.session.linkTo(path, path, { sub: row.dataset.headingText }));
      return;
    }
    const path = row.dataset.nav ?? row.dataset.open;
    event.dataTransfer.effectAllowed = 'copyMove';
    event.dataTransfer.setData('text/x-mymdshare-path', path);
    event.dataTransfer.setData('text/plain', state.session.linkTo(path, activePath() ?? '', { embed: isImage(path) }));
  });
  onRoot('dragover', (event) => {
    const folder = event.target.closest?.('.side-panel [data-folder], .side-panel [data-nav-root]');
    if (!folder || ![...(event.dataTransfer?.types ?? [])].includes('text/x-mymdshare-path')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    for (const el of root.querySelectorAll('.drop-target')) el.classList.remove('drop-target');
    folder.classList.add('drop-target');
  });
  onRoot('dragleave', (event) => event.target.closest?.('.drop-target')?.classList.remove('drop-target'));
  onRoot('drop', async (event) => {
    const folder = event.target.closest?.('.side-panel [data-folder], .side-panel [data-nav-root]');
    const path = event.dataTransfer?.getData('text/x-mymdshare-path');
    for (const el of root.querySelectorAll('.drop-target')) el.classList.remove('drop-target');
    if (!folder || !path) return;
    event.preventDefault();
    event.stopPropagation();
    const into = folder.hasAttribute('data-folder') ? folder.dataset.nav : '';
    if (dirname(path) === into || into === path || into.startsWith(`${path}/`)) return;
    const target = uniquePath(join(into, basename(path)), (p) => state.session.taken(p));
    await movePath(path, target);
  });
}

function onKeyDown(event) {
  if (slides?.onKey(event)) return;
  if (tutorial?.state().active && event.key === 'Escape') { event.preventDefault(); tutorial.stop(); return; }
  if (event.defaultPrevented) return;
  const key = keyFromEvent(event);
  if (!key) return;
  const editing = event.target.closest?.('input, textarea, select, [contenteditable="true"]');
  const inEditor = event.target.closest?.('.note-view [contenteditable="true"]');
  if (editing && !inEditor) {
    // Plain fields keep their keys; only commands with Ctrl (and F-keys) work there.
    if (!/^(Ctrl\+|F\d)/.test(key) || /^Ctrl\+[XCVAZY]$/.test(key)) return;
  }
  if (inEditor && /^Ctrl\+[XCVAZY]$|^Ctrl\+Shift\+Z$/.test(key)) return;
  const id = hotkeyMap.get(key);
  if (id && commands[id]) {
    event.preventDefault();
    event.stopPropagation();
    run(id);
    return;
  }
  if (key === 'Esc') hover?.closeAll();
}

// ───────────────────────── popup actions

function bindPopupActions() {
  popups.on('error', (error) => showError('error.unexpected', error));
  popups.on('report-error', (data) => showError(data.titleKey ?? 'error.unexpected', Object.assign(new Error(data.message), { stack: data.detail ?? '' }), data.context ?? ''));
  popups.on('choose-background', () => chooseBackground());
  popups.on('clear-background', () => removeBackground());
  popups.on('shuffle-background', () => shuffleBackground());
  popups.on('open-recent', (data) => openRecent(data.path));
  popups.on('open-folder', (data) => openFolderVault(data.path));
  popups.on('notice', (data) => notify(data.kind ?? 'info', data.text));
  popups.on('printed', () => notify('success', t('notice.printed')));
  // Print from a document window (user's guide, tutorial document): the same print window as the notes.
  // Chart windows: another window with the same chart, the data into the current note.
  popups.on('chart-open', (data) => openChartWindow(data.chart ?? {}));
  popups.on('chart-insert', (data) => insertChartTable(data.markdown));
  // The print window then belongs to the window that asked (it opens over it; the main window stays behind).
  popups.on('doc-print', (data, kind) => popups.open('print', { title: data.title ?? '', html: String(data.html ?? ''), css: EXPORT_CSS.replace(/body\s*\{[^}]*\}/, ''), count: 1 }, { owner: /^(doc|chart)-/.test(kind ?? '') ? kind : null }));
  popups.on('open-settings', (data) => popups.open('settings', { tab: data.tab ?? 'general', themeGroup: data.themeGroup }));
  popups.on('open-hotkeys', () => openHotkeys());
  popups.on('start-tutorial', () => startTutorial());
  popups.on('show-start', () => showStartPage(true));
  popups.on('graph-settings', (data) => applyGraphSettings(data.settings));
  popups.on('graph-animate', () => { for (const view of workspace.views()) if (view.type === 'graph' || view.type === 'localgraph') view.rebuild(); panes.localGraph?.rebuild(); });
  popups.on('vault-forget', (data) => forgetVault(data.id));
  popups.on('recovery-list', async (data, kind) => {
    const list = await state.session?.vault.snapshots(data.path).catch(() => []) ?? [];
    popups.post(kind, { type: 'recovery-list', path: data.path, snapshots: list.map((x) => ({ time: x.stamp, size: x.size })) });
  });
  popups.on('recovery-text', async (data, kind) => {
    const text = await state.session?.vault.snapshotText(data.path, data.time).catch(() => '') ?? '';
    popups.post(kind, { type: 'recovery-text', path: data.path, time: data.time, text });
  });
  popups.on('recovery-clear', async () => { await state.session?.vault.clearSnapshots?.().catch(() => {}); notify('success', t('notice.recoveryCleared')); });
}

// ───────────────────────── tutorial

let tutorial = null;

async function startTutorial(options = {}) {
  tutorial ??= new Tutorial(appApi, root.querySelector('#tutorial-layer'));
  updateSettings({ tutorialOffered: true }, { quiet: true });
  await tutorial.start(options);
}

// ───────────────────────── start-up

async function restoreSession() {
  if (!state.settings.restoreSession) return false;
  if (state.instance && !state.instance.first) return false;
  let saved = null;
  try { saved = JSON.parse(globalThis.localStorage?.getItem(SESSION_KEY) ?? '{}'); } catch { /* none */ }
  if (!saved?.vault) return false;
  const entry = loadVaultList().find((v) => v.id === saved.vault);
  // A folder on the web asks for permission first (it needs a click): the start page offers it.
  if (!entry || entry.kind === 'folder') return false;
  return openVaultById(entry.id).catch(() => false);
}

/** What the views, panels, start page and tutorial use. */
const appApi = {
  log: () => state.log,
  state,
  t,
  desktop,
  language: () => getLanguage(),
  version: () => (state.info?.version ?? VERSION),
  settings: () => state.settings,
  get session() { return state.session; },
  hasVault,
  vaultName: () => state.session?.name ?? '',
  activePath,
  activeView,
  commandEnabled,
  anchorBelow,
  itemIconHtml: (path, glyph) => panes.itemIcon(path, glyph),
  /** A menu of items; the id of the row picked (or undefined). */
  webToNote,
  pickMenu: (items, anchor, header) => showMenu(items, anchor, 'context', { header, handlers: Object.fromEntries(items.filter((i) => i.id).map((i) => [i.id, () => i.id])) }),
  /** A file changed by a view: the other views showing it read it again. */
  refreshPath: (path, except = null) => { for (const view of workspace?.views() ?? []) if (view !== except && view.path === path) view.externalChange?.(); },
  activeChanged() {
    hover?.closeAll();
    renderTitleProject();
    renderToolbarState();
    renderStatus();
    renderRight();
    if (state.settings.leftPane === 'files') renderLeft();
    saveVaultState();
  },
  viewChanged() { renderToolbarState(); renderStatus(); workspace?.renderHeaders(); scheduleInspector(); },
  viewFocused() {},
  viewScrolled() { if (state.settings.rightPane === 'outline' && state.settings.showRightPanel) { clearTimeout(appApi.outlineTimer); appApi.outlineTimer = setTimeout(renderRight, 150); } },
  selectionChanged() { scheduleCounts(); scheduleInspector(); },
  noteEdited() { scheduleCounts(); scheduleInspector(); if (state.settings.rightPane === 'footnotes' && state.settings.showRightPanel) { clearTimeout(appApi.footTimer); appApi.footTimer = setTimeout(renderRight, 300); } clearTimeout(appApi.headTimer); appApi.headTimer = setTimeout(() => { workspace?.renderHeaders(); renderTitleProject(); }, 120); },
  noteSaved(view) { snapshotNote(view); sessionChanged(); renderTitleProject(); workspace?.renderHeaders(); },
  editorKey() {},
  layoutChanged: saveVaultState,
  saveVaultState,
  refreshPanels,
  commandTip,
  run,
  commands,
  popups,
  notify,
  showError,
  copyText,
  openFile,
  openLink,
  openExternal,
  openWithDefault,
  renameFile,
  hoverPreview: (href, from, el, e, options) => hover?.show(href, from, el, e, options),
  searchTag,
  saveAttachments,
  saveAttachmentFile,
  slashCommands,
  pickFile,
  prompt,
  contextMenu,
  viewAction: (id, element) => (id === 'viewMenu' ? viewMenu(anchorBelow(element)) : run(id)),
  openWindow: (options) => openPopout(options),
  canPopOut: () => hasVault() && !state.showStart,
  restoreWindows: desktop,
  vimMode: (view, mode, message) => { if (view !== activeView()) return; state.vim = mode ? { mode } : null; if (message) notify('warn', message); else renderStatus(); },
  vimCommand: (view, name, arg) => vimCommand(view, name, arg),
  openGraphSettings,
  showStartPage,
  updateSettings,
  openMenubarMenu,
  shuffleBackground,
  renderAll,
  renderToolbarState,
  anchorBelow,
  ask,
  openDocWindow,
  openChartWindow,
  chartFromView,
  dataMenuAt,
  chartOfTable,
  closeDocFrames,
  openSampleVault,
  newNote,
  get workspace() { return workspace; },
  get panes() { return panes; },
};

async function start() {
  renderShell();
  panes.app = appApi;
  bindEvents();
  bindPopupActions();
  publishCatalog();
  await popups.init();
  state.info = await native.appInfo().catch(() => null);
  state.instance = await native.instanceInfo().catch(() => ({ first: true, others: 0 }));
  if (state.settings.animationRandom) updateSettings({ animation: randomAnimation(state.settings.animation) }, { quiet: true });
  setInterval(tickStartBackground, 1000);
  native.setBackendLanguage(state.settings.language);
  applySettings({});
  await loadBackground();

  if (desktop) {
    appWindow.onCloseRequested(async (event) => {
      if (state.quitting) return;
      event.preventDefault();
      if (await confirmExit()) {
        state.quitting = true;
        await native.quitApp();
      }
    });
    getCurrentWebview().onDragDropEvent((event) => {
      const { type } = event.payload;
      if (type === 'enter' || type === 'over') setDropActive(true);
      else if (type === 'leave') setDropActive(false);
      else if (type === 'drop') {
        setDropActive(false);
        // The drop point in page pixels: the attachments go where the pointer is in the note.
        const p = event.payload.position;
        const at = p ? { x: p.x / (globalThis.devicePixelRatio || 1), y: p.y / (globalThis.devicePixelRatio || 1) } : null;
        handleDroppedPaths(event.payload.paths ?? [], at);
      }
    });
    native.listen('fatal-error', (fatal) => {
      const detail = [`${t('error.location')}: ${fatal.location}`, `${t('error.thread')}: ${fatal.thread}`, fatal.log ? `${t('error.log')}: ${fatal.log}` : '', '', fatal.backtrace].join('\n');
      const error = new Error(fatal.message);
      error.stack = detail;
      showError('error.fatal', error, fatal.location);
    });
  }

  trackMaximized();
  const startup = await native.startupFiles().catch(() => []);
  let opened = false;
  for (const path of startup) {
    const p = String(path);
    if (/\.(md|markdown|canvas)$/i.test(p)) { opened = await openFolderVault(p.replace(/[\\/][^\\/]*$/, '')).catch(() => false); if (opened) { const rel = p.replace(/\\/g, '/').split('/').pop(); const hit = state.session.index.allFiles.find((f) => f.endsWith(rel)); if (hit) await openFile(hit); } } else opened = await openFolderVault(p).catch(() => false);
    if (opened) break;
  }
  if (!opened && !state.settings.showStartPage) opened = await restoreSession();
  else if (!opened && state.settings.restoreSession && !state.settings.showStartPage) opened = await restoreSession();
  if (!opened && state.settings.showStartPage && state.settings.restoreSession && !state.instance?.others) {
    // The start page shows first; the last vault is a click away there (Back to the vault).
  }
  state.showStart = !state.session;
  renderAll();
  if (desktop) {
    await appWindow.show();
    await appWindow.setFocus();
    setTimeout(() => popups.prewarm('menu'), 400);
  }
  if (state.settings.showWelcome && state.showStart && !globalThis.__MYMDSHARE_NO_WELCOME && !new URLSearchParams(location.search).has('nowelcome')) setTimeout(openWelcome, 600);
}

/** The welcome popup (at start, over the start page): tutorial, sample, or later. */
async function openWelcome() {
  updateSettings({ tutorialOffered: true }, { quiet: true });
  const result = await popups.open('welcome', {});
  if (result?.choice === 'tutorial') startTutorial();
  else if (result?.choice === 'sample') openSampleVault('guide');
}

// Test hook: the E2E suites drive the app through this (no effect on normal use).
window.__mymdshare = {
  state,
  t,
  commands,
  popups,
  run,
  menus: { MENUS, SUBMENUS, enabled: (id) => commandEnabled(id) },
  api: appApi,
  debug: () => ({ openMenu: state.openMenu, showStart: state.showStart, vault: state.session?.name ?? null, active: activePath(), focus: document.activeElement?.outerHTML?.slice(0, 80) ?? null, pending: [...popups.pending.keys()] }),
  actions: {
    openVaultEntry, chooseItemIcon, openFolderVault, openVaultById, createVault, openSampleVault, closeVault, forgetVault, openFile, openLink, newNote, newCanvas, newFolder, renameFile, movePath, deleteFile, duplicateFile,
    openDaily, openUniqueNote, openRandomNote, mergeNote, extractSelection, saveAttachments, showSearch, searchTag, showLeft, showRight, showBottom, bookmarkActive, saveWorkspaceAs, loadWorkspace,
    openGraph, openLocalGraph, applyGraphSettings, openRecovery, runExport, openExport, openPrint, startSlides, quickSwitcher, commandPalette, updateSettings, showStartPage, contextMenu,
    showError, notify, toScreen, startTutorial, openDocWindow, closeDocFrames, openChartWindow, chartFromView, sortAtCursor, editorTableTarget, dataMenuItems, handleDroppedFiles, handleDroppedPaths, linkMention, startRename, finishRename, withEditor, setUiZoom,
  },
  domain: { SAMPLE_VAULTS, buildSampleVault, CORE_PLUGINS, tutorialSteps: () => TUTORIAL_STEPS.length },
  tutorial: () => tutorial,
  workspace: () => workspace,
  slides: () => slides,
  recorder,
  screenChange: () => ({ running: screenChanging(), shown: shownScreen }),
};

start()
  .catch((error) => showError('error.unexpected', error, 'start'))
  .finally(() => {
    if (desktop) appWindow.show().then(() => appWindow.setFocus()).catch(() => {});
  });

export { addDays, addRecent };
