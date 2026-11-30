// MyConcept main window: an all-in-one workspace in the style of Notion, with the MyUMLMaker shell —
// menu bar row (brand, menus, window buttons), icon toolbar, sidebar (page tree), page tabs, the page
// editor (src/ui/editor.js) with database views (src/ui/dbview.js), a right panel (outline, comments,
// backlinks, page info), a status bar and a card-board start page. Popups (settings, search, emoji,
// templates, print …) are OS windows on the desktop and frames on the web (src/popup.js).
//
// The workspace (src/domain/workspace.js) is saved automatically a moment after every change: to
// Documents/MyConcept/workspace.myconcept on the desktop (with timed backups beside it), to the
// browser's IndexedDB on the web.
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import APP_ICON from '../assets/icon-256.png';
import { Workspace, emptyWorkspaceData } from './domain/workspace.js';
import { BLOCK_TYPES, createBlock, findBlock, headings, TURN_TYPES } from './domain/blocks.js';
import { TEMPLATES, TEMPLATE_CATEGORIES, installTemplate, seedWorkspace } from './domain/templates.js';
import { databaseCsv, guessColumnTypes, htmlToBlocks, markdownToBlocks, pageToHtml, pageToMarkdown, pageToText, parseCsv, rowFromCsv } from './domain/markdown.js';
import { createDatabase, createForm, createProperty, option } from './domain/database.js';
import { submitForm } from './domain/dbactions.js';
import { formatDate, timeAgo } from './domain/dates.js';
import { countWords, escapeHtml, plainText } from './domain/richtext.js';
import { newId } from './domain/ids.js';
import { addRecent, loadRecent, storeRecent } from './domain/recent.js';
import { ANIMATIONS, dbDescribe, dbProblems, usesDbServer, loadSettings, PRINT_KEY, RECENT_KEY, STORAGE_KEY, storeSettings, TABS_KEY, ZOOM, zoomStep } from './domain/settings.js';
import { DOC_KINDS, docLabel, docWindowTitle } from './domain/helpdocs.js';
import { switchFlag } from './flags.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import * as native from './platform/native.js';
import { Storage } from './platform/storage.js';
import { PopupHost } from './platform/popups.js';
import { applyFont, applyTheme, DARK_THEMES, LIGHT_THEMES, randomThemeId, resolveTheme, themeName } from './themes.js';
import { frameThrottle, isMac, keyLabel, pointerDrag } from './ui/dom.js';
import { AnimatedBackground } from './ui/background.js';
import { startPageHtml } from './ui/startpage.js';
import { startBoard } from './ui/startboard.js';
import { Sidebar } from './ui/sidebar.js';
import { PageEditor } from './ui/editor.js';
import * as Menus from './ui/editor-menus.js';
import { pageIconHtml } from './ui/blocks-render.js';
import { closeAllPopovers, escapePopover, openPopover, popoverOpen } from './ui/popover.js';
import { setContextMenuHandler, textEditItems } from './ui/contextmenu.js';
import { createFullPageDatabase, rememberView } from './ui/dbview.js';
import { bytesToBase64, zip } from './export/files.js';
import { importNotionExport } from './domain/notionimport.js';
import * as Collab from './domain/collab.js';
import { AiController } from './ui/ai.js';
import * as Features from './ui/features.js';
import { CalendarView, refreshSubscribedIcs } from './ui/calendar.js';
import './features.css';
import './mobile.css';
import { Tutorial } from './ui/tutorial.js';
import { docPrintHtml } from './ui/docprint.js';

const root = document.querySelector('#app');
const desktop = native.isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const popups = new PopupHost();
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0';
const esc = escapeHtml;
const WEB_WORKSPACE_KEY = 'workspace';

const state = {
  settings: loadSettings(globalThis.localStorage),
  ws: null,
  /** Desktop: the workspace file. Web: null (IndexedDB). */
  wsPath: null,
  readOnly: false,
  save: { state: 'saved', timer: 0, at: null, error: null, running: null },
  tabs: [],
  active: null,
  showStart: false,
  peek: null,
  notice: null,
  maximized: false,
  minWidth: 0,
  openMenu: null,
  lastMenuClose: { name: null, at: 0 },
  recentFiles: loadRecent(globalThis.localStorage),
  editor: null,
  peekEditor: null,
  backgroundUrl: null,
  info: null,
  quitting: false,
  /** The workspace calendar view (over the page area) while it is open. */
  calendar: null,
  /** Pages being edited in "Suggest edits" mode. */
  suggesting: new Set(),
};

const activeTab = () => state.tabs.find((tab) => tab.id === state.active) ?? null;
const currentPageId = () => (state.showStart ? null : activeTab()?.pageId ?? null);
const currentPage = () => state.ws?.page(currentPageId()) ?? null;
const lang = () => getLanguage();
const untitled = () => t('common.untitled');
const titleOf = (id) => state.ws.title(id, untitled());

// ───────────────────────── notices & errors

let noticeTimer = 0;
function notify(kind, text) {
  state.notice = { kind, text, at: Date.now() };
  renderStatus();
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderStatus(); }, kind === 'error' ? 12000 : 5000);
}

function formatError(error) {
  const text = native.errorText(error);
  if (/^[a-z]+\.[a-zA-Z.]+$/.test(text) && t(text) !== text) return { message: t(text), detail: error?.detail ?? '' };
  return { message: text, detail: error?.stack && !String(error.stack).startsWith(text) ? error.stack : error?.stack?.split('\n').slice(1).join('\n') ?? '' };
}

function showError(titleKey, error, context = '') {
  const { message, detail } = formatError(error);
  console.error(titleKey, error);
  notify('error', `${t(titleKey)}: ${message}`);
  const info = state.info;
  return popups.open('error', {
    title: t(titleKey), message, detail: detail ?? '', context, time: new Date().toLocaleString(),
    app: info ? `${info.name} ${info.version} (${info.web ? 'web' : `${info.os}/${info.arch}`}, ${info.commit})` : `MyConcept ${VERSION}`,
  });
}

window.addEventListener('error', (event) => { if (event.error || event.message) showError('error.unexpected', event.error ?? event.message, event.filename ? `${event.filename}:${event.lineno}` : ''); });
window.addEventListener('unhandledrejection', (event) => showError('error.unexpected', event.reason));

// ───────────────────────── the workspace: load, save, backups

async function loadWorkspace() {
  if (desktop) activateDatabase(state.settings);
  for (let attempt = 0; desktop && !state.ws; attempt++) {
    try {
      state.ws = await storage.open();
      break;
    } catch (error) {
      const settings = storage.activeSettings();
      // A server database whose password is not kept: ask for it (this run only).
      if (attempt < 3 && usesDbServer(settings.dbKind) && !settings.dbSavePassword) {
        const password = await promptDbPassword(settings, attempt ? native.errorText(error) : '');
        if (password != null) { state.dbPassword = password; activateDatabase(state.settings); continue; }
      }
      const where = await storage.describe().catch(() => '');
      if (state.storageFallback || (settings.dbKind === 'sqlite' && !settings.dbFile)) {
        state.storageError = native.errorText(error);
        showError('error.loadWorkspace', error, where);
        break;
      }
      // The database cannot be reached: this run works in the default SQLite file, and says so.
      storage.useSettings({ ...settings, dbKind: 'sqlite', dbFile: null, dbWorkspace: null });
      state.storageFallback = where;
      showError('storage.unreachable', error, where);
    }
  }
  if (!desktop) {
    try { state.ws = await storage.open(); } catch (error) { state.storageError = native.errorText(error); showError('error.loadWorkspace', error, 'IndexedDB'); }
  }
  // The first start with a database: the workspace file of earlier versions moves in (the file stays).
  if (!state.ws && desktop && !state.storageError) state.ws = await migrateLegacyFile();
  if (!state.ws) {
    state.ws = seededWorkspace();
    storage.attach(state.ws, { loaded: false });
    state.ws.dirty = true;
    if (!state.storageError) scheduleSave(10);
  }
  state.wsPath = await storage.describe().catch(() => null);
  if (desktop && !state.storageFallback) updateSettings({ dbWorkspace: state.ws.data.id }, { quiet: true });
  attachWorkspace();
  startSync();
}

function attachWorkspace() {
  const ws = state.ws;
  ws.historyMinutes = state.settings.historyMinutes;
  // Sharing settings decide what the current member may change (src/domain/collab.js).
  ws.permission = Collab.permissionHook(ws);
  ws.on((event) => onWorkspaceChange(event));
}

function onWorkspaceChange(event) {
  if (event.type === 'readonly') { notify('warn', t('notice.readOnly')); return; }
  if (event.type === 'denied') { notify('warn', t('notice.noPermission', { page: titleOf(event.page) })); return; }
  if (event.type === 'notification') { inboxChanged(); return; }
  if (event.type === 'change') afterChange(event);
  // Changes from other windows / people (sync) are already stored.
  if (event.type !== 'remote') scheduleSave();
  state.editor?.update(event);
  state.peekEditor?.update(event);
  // Typing in a block changes nothing the sidebar, tabs or top bar show: only the counts and the outline.
  if (event.label === 'op.typing') { renderStatusSoon(); if (state.settings.showRightPanel) renderRightSoon(); return; }
  sidebar?.update();
  renderTabsSoon();
  renderTopbarSoon();
  renderRightSoon();
  renderBottomSoon();
  renderStatusSoon();
  renderToolbarStateSoon();
  if (state.showStart) renderStartSoon();
}

/** After a change: mentions and comments notify people, edits count in page analytics, the calendar and the subscribed .ics follow. */
let icsTimer = 0;
function afterChange(event) {
  const ws = state.ws;
  for (const id of event.pages ?? []) {
    if (!ws.page(id)) continue;
    if (event.kind !== 'system') Collab.recordEdit(ws, id);
    if (event.before?.has(id)) Collab.notifyChange(ws, id, event.before.get(id));
  }
  if (state.calendar) state.calendar.render();
  clearTimeout(icsTimer);
  icsTimer = setTimeout(() => refreshSubscribedIcs(app), 3000);
}

function inboxChanged() {
  sidebar?.update();
  scheduleSave(3000);
}

/** "View as": the workspace as another member sees it (their access, their inbox). */
function viewAs(memberId) {
  state.ws.viewAs = memberId && memberId !== state.ws.data.me ? memberId : null;
  notify('info', state.ws.viewAs ? t('members.viewingAs', { name: state.ws.memberName(state.ws.viewAs) }) : t('members.backToSelf'));
  state.editor?.render();
  renderAll();
}

/** Saves a moment later; a save already due sooner keeps its time (a later request never delays it). */
function scheduleSave(delay = 900) {
  state.save.state = 'dirty';
  const due = Date.now() + delay;
  if (state.save.timer && state.save.due <= due) { renderStatusSoon(); return; }
  clearTimeout(state.save.timer);
  state.save.due = due;
  state.save.timer = setTimeout(() => { state.save.timer = 0; saveNow().catch(() => {}); }, delay);
  renderStatusSoon();
}

/** Writes the workspace now (also at exit). Serialized: a save waits for the one running. */
async function saveNow() {
  if (!state.ws) return true;
  clearTimeout(state.save.timer);
  state.save.timer = 0;
  if (state.save.running) await state.save.running;
  const run = (async () => {
    state.save.state = 'saving';
    renderStatusSoon();
    try {
      await storage.save(state.ws);
      state.ws.dirty = false;
      state.save.state = 'saved';
      state.save.at = Date.now();
      state.save.error = null;
      state.save.errorShown = false;
      maybeBackup();
      return true;
    } catch (error) {
      state.save.state = 'error';
      state.save.error = native.errorText(error);
      // One error window per failure streak; the status bar keeps saying it, and it tries again later.
      if (!state.save.errorShown) { state.save.errorShown = true; showError('error.saveWorkspace', error, state.wsPath ?? ''); }
      else notify('error', `${t('error.saveWorkspace')}: ${state.save.error}`);
      setTimeout(() => scheduleSave(10000), 0);
      return false;
    } finally {
      renderStatusSoon();
    }
  })();
  state.save.running = run;
  const ok = await run;
  state.save.running = null;
  return ok;
}

/**
 * Opens another workspace: `id` one stored in the database (desktop), or `path` / `content` a
 * .myconcept file, which comes into the database as a workspace of its own (web: replaces the stored one).
 */
async function switchWorkspace({ id = null, path = null, content = null, name = '', keepId = false } = {}) {
  await saveNow();
  let ws;
  try {
    if (id) {
      ws = await storage.open(id);
      if (!ws) throw Object.assign(new Error('storage.notFound'), { code: 'storage.notFound' });
    } else {
      const text = content ?? (await native.readTextFile(path, 'workspace'));
      ws = Workspace.load(text);
      if (desktop && (!keepId || !ws.data.id)) ws.data.id = newId();
      storage.attach(ws, { loaded: false });
    }
  } catch (error) { showError('error.loadWorkspace', error, path ?? name ?? id); return false; }
  await adoptWorkspace(ws, { fresh: !id });
  if (path) rememberRecent(path, ws.data.name);
  notify('success', t('notice.workspaceOpened', { name: ws.data.name }));
  return true;
}

async function newWorkspace() {
  if (!desktop) {
    const choice = await ask({ icon: 'workspace', title: t('workspace.newTitle'), message: t('workspace.newWebMessage'), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'ok', label: t('workspace.create'), icon: 'plus', primary: true, danger: true }] });
    if (choice !== 'ok') return;
    await switchWorkspace({ content: seededWorkspace().serialize() });
    return;
  }
  const name = await prompt({ title: t('workspace.newTitle'), label: t('storage.workspaceName'), value: t('workspace.defaultName'), icon: 'workspace' });
  if (name == null) return;
  await saveNow();
  const ws = seededWorkspace(name.trim() || t('workspace.defaultName'));
  storage.attach(ws, { loaded: false });
  await adoptWorkspace(ws, { fresh: true });
  notify('success', t('notice.workspaceOpened', { name: ws.data.name }));
}

async function openWorkspaceDialog() {
  if (desktop) {
    const [path] = await native.chooseFilesToOpen(state.settings.lastDirectory, [{ name: 'MyConcept Workspace (*.myconcept)', extensions: ['myconcept'] }]);
    if (path) await switchWorkspace({ path });
  } else {
    const [file] = await native.pickWithInput('.myconcept,application/json');
    if (!file) return;
    const choice = await ask({ icon: 'workspace', title: t('workspace.openTitle'), message: t('workspace.openWebMessage', { name: file.name }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'ok', label: t('common.open'), icon: 'folderOpen', primary: true }] });
    if (choice === 'ok') await switchWorkspace({ content: await file.text(), name: file.name });
  }
}

/** A copy of the whole workspace as a .myconcept file (export; the database stays where it is). */
async function saveWorkspaceAs() {
  const name = `${fileSafe(state.ws.data.name) || 'workspace'}.myconcept`;
  await saveNow();
  if (desktop) {
    const path = await native.chooseSavePath(name, ['myconcept']);
    if (!path) return;
    try { await native.writeTextFile(path, state.ws.serialize({ pretty: false }), 'workspace'); } catch (error) { showError('error.saveWorkspace', error, path); return; }
    rememberRecent(path, state.ws.data.name);
    notify('success', t('notice.savedAs', { path }));
  } else {
    await native.saveFileWeb(state.ws.serialize(), { name, saveAs: true, mime: 'application/json' });
  }
}

function rememberRecent(path, title) {
  state.recentFiles = addRecent(state.recentFiles, { path, title });
  storeRecent(globalThis.localStorage, state.recentFiles);
}

/** Puts a backup back: the open workspace becomes the backup's content (same workspace, so others see it too). */
async function restoreBackup(path) {
  const choice = await ask({ icon: 'backup', title: t('backup.restoreTitle'), message: t('backup.restoreMessage', { when: path }), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'ok', label: t('backup.restore'), icon: 'restore', primary: true }] });
  if (choice !== 'ok') return;
  try {
    await backupNow({ quiet: true });
    const ws = Workspace.load(await native.readTextFile(path, 'workspace'));
    ws.data.id = state.ws.data.id;
    storage.attach(ws, { loaded: false });
    await adoptWorkspace(ws, { fresh: true });
    notify('success', t('notice.backupRestored'));
  } catch (error) { showError('error.loadWorkspace', error, path); }
}

async function backupNow({ quiet = false } = {}) {
  if (!desktop) return;
  await saveNow();
  try {
    await native.writeBackup(state.ws.serialize(), state.settings.backupKeep);
    state.lastBackup = Date.now();
    if (!quiet) notify('success', t('notice.backupMade'));
  } catch (error) { showError('error.saveWorkspace', error); }
  postWorkspaceInfo();
}

// ───────────────────────── storage: database, sync, presence, backups, API (platform/storage.js)

// The database the open workspace lives in is the settings of the last connect (storage.useSettings):
// editing Settings › Database does not move the workspace; Connect / Move does.
const storage = new Storage({ settings: () => state.settings, password: () => state.dbPassword ?? '' });

/** Makes `settings` the database in use; the snapshot keeps this run's password with it. */
function activateDatabase(settings) {
  storage.useSettings({ ...settings, dbSavePassword: true, dbPassword: settings.dbSavePassword ? settings.dbPassword : (state.dbPassword ?? '') });
}

/** Settings sent by the settings window with a button press (it may be ahead of ours), with its password. */
function popupDbSettings(data) {
  const settings = data?.settings ? { ...state.settings, ...data.settings } : state.settings;
  if (data?.password != null && !settings.dbSavePassword) state.dbPassword = String(data.password);
  return settings;
}

async function promptDbPassword(settings, problem = '') {
  return prompt({ title: t('storage.passwordTitle'), label: t('storage.password'), icon: 'lockOn', password: true, okLabel: t('storage.connect'), hint: [dbDescribe(settings), problem].filter(Boolean).join('\n') });
}

function seededWorkspace(name = t('workspace.defaultName')) {
  const ws = new Workspace(emptyWorkspaceData({ name, userName: t('workspace.defaultUser'), language: lang() }));
  ws.data.id = newId();
  seedWorkspace(ws, lang());
  return ws;
}

async function migrateLegacyFile() {
  const path = state.settings.workspacePath ?? (await native.defaultWorkspacePath().catch(() => null));
  if (!path) return null;
  const [exists] = await native.pathsExist([path]).catch(() => [false]);
  if (!exists) return null;
  try {
    const ws = Workspace.load(await native.readTextFile(path, 'workspace'));
    if (!ws.data.id) ws.data.id = newId();
    storage.attach(ws, { loaded: false });
    await storage.save(ws);
    notify('success', t('storage.migrated', { path }));
    return ws;
  } catch (error) { showError('error.loadWorkspace', error, path); return null; }
}

/** Makes `ws` the open workspace (`fresh`: it is written whole to the storage first). */
async function adoptWorkspace(ws, { fresh = false } = {}) {
  if (state.ws && state.ws !== ws) storage.leave(state.ws).catch(() => {});
  state.editor?.destroy(); state.editor = null;
  closePeek();
  state.ws = ws;
  state.presence = [];
  if (desktop && !state.storageFallback) updateSettings({ dbWorkspace: ws.data.id }, { quiet: true });
  state.wsPath = await storage.describe().catch(() => null);
  attachWorkspace();
  state.tabs = [];
  state.active = null;
  if (fresh) { ws.dirty = true; await saveNow(); }
  const first = ws.data.recent?.find((id) => ws.page(id) && !ws.isDeleted(id)) ?? ws.rootPages('private')[0]?.id ?? ws.rootPages('teamspace')[0]?.id;
  if (first) openPage(first); else showStartPage(true);
  renderAll();
  postWorkspaceInfo();
}

async function backupList() {
  if (!desktop) return [];
  return native.listBackups(await native.defaultWorkspacePath().catch(() => '')).catch(() => []);
}

/** A backup file every Settings › Workspace › backup interval, whatever the database. */
function maybeBackup() {
  if (!desktop || !state.settings.backupMinutes) return;
  if (state.lastBackup && Date.now() - state.lastBackup < state.settings.backupMinutes * 60000) return;
  state.lastBackup = Date.now();
  native.writeBackup(state.ws.serialize(), state.settings.backupKeep).catch(() => {});
}

// Live sync: other windows and other people on the same database.
let syncStarted = false;
let syncBusy = false;
let lastSync = 0;
let lastPresence = 0;
let syncFailures = 0;
function startSync() {
  if (syncStarted) return;
  syncStarted = true;
  bindStoragePopupActions();
  setInterval(syncTick, 500);
  setInterval(() => { applyApi().catch(() => {}); }, 1500);
  if (desktop) window.addEventListener('beforeunload', () => storage.leave(state.ws));
  if (desktop) native.listen('api-form', (submission) => { answerApiForm(submission).catch(() => {}); });
  applyApi();
}

async function syncTick() {
  const s = state.settings;
  if (!desktop || !state.ws || syncBusy || !s.syncEnabled) return;
  const now = Date.now();
  if (now - lastSync < s.syncSeconds * 1000 * Math.min(8, 2 ** syncFailures)) return;
  syncBusy = true;
  lastSync = now;
  try {
    // Our own pending changes go first, so a remote copy never meets an unsaved one for long.
    if (state.save.state === 'dirty' && !state.save.running) await saveNow();
    const result = await storage.poll(state.ws);
    syncFailures = 0;
    if (result?.gone) notify('warn', t('sync.gone'));
    else if (result?.conflicts?.length) notify('warn', t('sync.conflict', { count: result.conflicts.length }));
    if (now - lastPresence > 5000) {
      lastPresence = now;
      state.presence = await storage.presence(state.ws, currentPageId() ?? '').catch(() => state.presence ?? []);
      renderTopbarSoon();
    }
  } catch (error) {
    syncFailures = Math.min(syncFailures + 1, 3);
    if (syncFailures === 1) notify('error', `${t('sync.failed')}: ${native.errorText(error)}`);
  } finally {
    syncBusy = false;
  }
}

/** Avatars of the other people (windows) in this workspace; the ones on this page are ringed. */
function presenceHtml() {
  const others = state.presence ?? [];
  if (!others.length) return '';
  const here = currentPageId();
  const seen = new Map();
  for (const p of others) if (!seen.has(p.member || p.client) || p.page === here) seen.set(p.member || p.client, p);
  return `<span class="presence" title="${esc(t('sync.presence', { count: seen.size }))}">${[...seen.values()].slice(0, 6).map((p) => `<span class="presence-avatar ${p.page === here ? 'here' : ''}" style="background:${esc(p.color || '#888')}" title="${esc(`${p.name || '?'}${p.page && state.ws.page(p.page) ? ` · ${titleOf(p.page)}` : ''}`)}">${esc((p.name || '?').trim().slice(0, 1).toUpperCase())}</span>`).join('')}${seen.size > 6 ? `<span class="presence-more">+${seen.size - 6}</span>` : ''}</span>`;
}

/** What Settings › Database shows. */
async function dbInfo(settings = state.settings) {
  if (!desktop) return { desktop: false };
  const info = { desktop: true, defaultFile: await storage.defaultFile().catch(() => ''), active: await storage.describe().catch(() => ''), current: state.ws?.data.id ?? null, candidate: dbDescribe(settings, await storage.defaultFile().catch(() => '')), workspaces: null, error: null, sameAsActive: JSON.stringify(await storage.config(settings)) === JSON.stringify(await storage.config()) };
  try { info.workspaces = await storage.list(settings); } catch (error) { info.error = native.errorText(error); }
  return info;
}

async function postDbInfo(settings = state.settings) {
  if (!popups.isOpen('settings')) return;
  popups.post('settings', { type: 'db', db: await dbInfo(settings), api: await apiInfo() });
}

/** Switches the storage to the database in the settings (Settings › Database › Connect). */
async function connectDatabase({ move = false, settings = { ...state.settings } } = {}) {
  const problems = dbProblems(settings);
  if (problems.length) { notify('error', problems.map((k) => t(k)).join(' · ')); return; }
  await saveNow();
  const previous = storage.active;
  const fallback = state.storageFallback;
  try {
    if (move) {
      await storage.copyTo(state.ws, settings);
      await native.dbForget(await storage.config(settings)).catch(() => {});
      activateDatabase(settings);
      state.storageFallback = null;
      await switchWorkspace({ id: state.ws.data.id });
      notify('success', t('storage.moved', { where: await storage.describe() }));
    } else {
      const list = await storage.list(settings);
      if (list.length) {
        activateDatabase(settings);
        state.storageFallback = null;
        await switchWorkspace({ id: list.find((w) => w.id === settings.dbWorkspace)?.id ?? list[0].id });
      } else {
        const choice = await ask({ icon: 'database', title: t('storage.emptyTitle'), message: t('storage.emptyMessage'), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'new', label: t('storage.createNew'), icon: 'plus' }, { id: 'move', label: t('storage.moveHere'), icon: 'database', primary: true }] });
        if (choice === 'move') return connectDatabase({ move: true, settings });
        if (choice === 'new') {
          activateDatabase(settings);
          state.storageFallback = null;
          const ws = seededWorkspace();
          storage.attach(ws, { loaded: false });
          await adoptWorkspace(ws, { fresh: true });
        }
      }
    }
  } catch (error) {
    storage.useSettings(previous);
    state.storageFallback = fallback;
    showError('storage.connectFailed', error, dbDescribe(settings, await storage.defaultFile().catch(() => '')));
  }
  if (!state.storageFallback && JSON.stringify(await storage.config(settings)) === JSON.stringify(await storage.config())) updateSettings({ dbWorkspace: state.ws.data.id }, { quiet: true });
  postDbInfo(settings);
}

// Local REST API (Settings › API).
let apiApplied = '';
async function apiInfo() {
  const status = await native.apiStatus().catch(() => ({ running: false }));
  return { desktop, ...status, token: state.settings.apiToken, port: state.settings.apiPort, enabled: state.settings.apiEnabled, workspace: state.ws?.data.id ?? '' };
}

async function applyApi() {
  if (!desktop || !state.ws) return;
  const s = state.settings;
  // A token is made the first time the API is turned on.
  if (s.apiEnabled && !s.apiToken) { updateSettings({ apiToken: newToken() }, { quiet: true }); return; }
  // Shared form pages post to the API: they get its address (17650 is what they assume by default).
  const endpoint = s.apiPort === 17650 ? '' : `http://127.0.0.1:${s.apiPort}`;
  if (s.formEndpoint !== endpoint && (!s.formEndpoint || /^http:\/\/127\.0\.0\.1:\d+$/.test(s.formEndpoint))) updateSettings({ formEndpoint: endpoint }, { quiet: true });
  const want = s.apiEnabled ? JSON.stringify([s.apiPort, s.apiToken, state.ws.data.id, await storage.config()]) : 'off';
  if (want === apiApplied) return;
  apiApplied = want;
  try {
    if (!s.apiEnabled) await native.apiStop();
    else await native.apiStart({ db: await storage.config(), workspace: state.ws.data.id, port: s.apiPort, token: s.apiToken });
  } catch (error) {
    apiApplied = '';
    showError('api.startFailed', error);
  }
  postDbInfo();
}

/** The form of a database view: the database's own views, else a linked view's (its block keeps the view). */
function findForm(dbId, viewId) {
  const db = state.ws.page(dbId);
  if (!db?.database) return null;
  const own = db.database.views.find((v) => v.id === viewId);
  if (own) return own.form ?? createForm(db, lang());
  const scan = (blocks) => {
    for (const block of blocks ?? []) {
      if (block.type === 'linkedDb' && (block.props?.pageId ?? dbId) === dbId) {
        const view = (block.props?.views ?? []).find((v) => v.id === viewId);
        if (view) return view.form ?? createForm(db, lang());
      }
      const inner = scan(block.children);
      if (inner) return inner;
    }
    return null;
  };
  for (const page of Object.values(state.ws.pages)) {
    const found = scan(page.blocks);
    if (found) return found;
  }
  return null;
}

/** A shared form's answers that reached the local API (POST /v1/forms/<db>/<view>): a new row. */
async function answerApiForm({ request, database, view, answers }) {
  let result;
  try {
    const form = state.ws && !state.ws.isDeleted(database) ? findForm(database, view) : null;
    if (!form) result = { ok: false, error: 'form.notFound' };
    else {
      const out = submitForm(state.ws, database, form, answers ?? {}, { language: lang() });
      result = out.ok ? { ok: true, id: out.row.id } : { ok: false, missing: out.missing ?? [], error: out.error ?? 'form.missing' };
      if (out.ok) {
        await saveNow();
        notify('success', t('api.formReceived', { name: titleOf(database) }));
      }
    }
  } catch (error) {
    result = { ok: false, error: native.errorText(error) };
  }
  await native.apiFormResult(request, result).catch(() => {});
}

function newToken() {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function bindStoragePopupActions() {
  popups.on('db-password', (data) => { state.dbPassword = String(data.password ?? ''); });
  popups.on('db-test', async (data, kind) => {
    const settings = popupDbSettings(data);
    const problems = dbProblems(settings);
    if (problems.length) { popups.post(kind, { type: 'db-result', ok: false, text: problems.map((k) => t(k)).join(' · ') }); return; }
    try {
      const version = await native.dbTest(await storage.config(settings));
      popups.post(kind, { type: 'db-result', ok: true, text: t('storage.testOk', { version }) });
    } catch (error) {
      popups.post(kind, { type: 'db-result', ok: false, text: native.errorText(error) });
    }
    postDbInfo(settings);
  });
  popups.on('db-create', async (data, kind) => {
    const settings = popupDbSettings(data);
    const problems = dbProblems(settings);
    if (problems.length) { popups.post(kind, { type: 'db-result', ok: false, text: problems.map((k) => t(k)).join(' · ') }); return; }
    try {
      await native.dbCreateDatabase(await storage.config(settings));
      const version = await native.dbTest(await storage.config(settings));
      popups.post(kind, { type: 'db-result', ok: true, text: t('storage.created', { name: settings.dbName, version }) });
    } catch (error) {
      popups.post(kind, { type: 'db-result', ok: false, text: native.errorText(error) });
    }
    postDbInfo(settings);
  });
  popups.on('db-browse', async (data) => {
    const settings = popupDbSettings(data);
    const path = await native.chooseDatabaseFile(settings.dbFile ?? (await storage.defaultFile().catch(() => null)));
    if (path) { updateSettings({ dbFile: path }, { quiet: true }); popups.post('settings', { type: 'settings-changed' }); postDbInfo({ ...settings, dbFile: path }); }
  });
  popups.on('db-refresh', (data) => postDbInfo(popupDbSettings(data)));
  popups.on('db-connect', (data) => connectDatabase({ settings: popupDbSettings(data) }));
  popups.on('db-move', (data) => connectDatabase({ move: true, settings: popupDbSettings(data) }));
  popups.on('db-open', async (data) => {
    const settings = popupDbSettings(data);
    const previous = storage.active;
    const fallback = state.storageFallback;
    const other = JSON.stringify(await storage.config(settings)) !== JSON.stringify(await storage.config());
    if (other) { await saveNow(); activateDatabase(settings); state.storageFallback = null; }
    if (!(await switchWorkspace({ id: data.id })) && other) { storage.useSettings(previous); state.storageFallback = fallback; }
    else if (!state.storageFallback) updateSettings({ dbWorkspace: state.ws.data.id }, { quiet: true });
    postDbInfo(settings);
  });
  popups.on('db-delete', async (data) => {
    const settings = popupDbSettings(data);
    const same = JSON.stringify(await storage.config(settings)) === JSON.stringify(await storage.config());
    if (same && data.id === state.ws.data.id) { notify('warn', t('storage.cannotDeleteOpen')); return; }
    if (!(await confirmDelete([data.title || data.id], 'forever'))) return;
    try { await storage.remove(data.id, settings); notify('success', t('storage.deleted', { name: data.title || data.id })); } catch (error) { showError('error.saveWorkspace', error); }
    postDbInfo(settings);
  });
  popups.on('db-new', () => newWorkspace());
  popups.on('db-import', () => openWorkspaceDialog());
  popups.on('db-export', () => saveWorkspaceAs());
  popups.on('api-apply', () => applyApi());
  popups.on('api-token', () => {
    updateSettings({ apiToken: newToken() }, { quiet: true });
    popups.post('settings', { type: 'settings-changed' });
    applyApi();
  });
  popups.on('api-copy', (data) => copyText(String(data.text ?? '')).then(() => notify('success', t('notice.linkCopied'))));
  // "This is me" belongs to this computer (others sharing the database keep theirs).
  popups.on('member-me', (data) => {
    state.ws.data.me = data.id;
    import('./platform/storage.js').then(({ storePersonal }) => storePersonal(state.ws.data));
    postWorkspaceInfo();
    renderAll();
  });
}

// ───────────────────────── tabs and navigation

/**
 * Opens a page in the current tab (or a new one). Database rows open in the peek panel when the
 * setting asks for it and `full` is not set.
 */
function openPage(id, { newTab = false, blockId = null, focusTitle = false, replace = false, fromHistory = false } = {}) {
  const ws = state.ws;
  if (!ws.page(id)) { notify('warn', t('notice.pageGone')); return; }
  closePeek();
  closeAllPopovers();
  let tab = activeTab();
  if (!tab || newTab) {
    tab = { id: newId(8), pageId: id, back: [], forward: [] };
    const index = state.tabs.indexOf(activeTab());
    state.tabs.splice(index >= 0 ? index + 1 : state.tabs.length, 0, tab);
  } else if (tab.pageId !== id) {
    if (!fromHistory && !replace && tab.pageId) { tab.back.push(tab.pageId); tab.forward = []; }
    tab.pageId = id;
  }
  state.active = tab.id;
  state.showStart = false;
  closeCalendar({ render: false });
  if (isNarrow()) toggleDrawer(false);
  ws.visit(id);
  Collab.recordView(ws, id);
  scheduleSave(3000);
  mountEditor();
  renderAll();
  persistTabs();
  if (blockId) requestAnimationFrame(() => state.editor?.scrollToBlock(blockId));
  if (focusTitle) requestAnimationFrame(() => state.editor?.focusTitle());
}

/** The main view when no page is open: centred program icon, name, description and the main actions. */
function emptyMainHtml() {
  const b = (start, glyph, label, cls = '') => `<button class="button big ${cls}" data-start="${start}" title="${esc(label)}">${icon(glyph)}<span>${esc(label)}</span></button>`;
  return `<div class="empty-main" role="region" aria-label="MyConcept">
    <img class="empty-main-icon" src="${APP_ICON}" alt="" />
    <h2 class="empty-main-title">MyConcept <span class="muted">v${esc(VERSION)}</span></h2>
    <p class="empty-main-desc">${esc(t('start.tagline'))}</p>
    <p class="empty-main-hint muted">${esc(t('editor.noPageOpen'))}</p>
    <div class="empty-main-buttons">
      ${b('new-page', 'newPage', t('action.newPage'), 'primary')}${b('templates', 'templates', t('action.templates'))}${b('search', 'quickFind', t('action.search'))}
      ${b('import', 'importPage', t('action.import'))}${b('open-workspace', 'workspaceSwitch', t('action.switchWorkspace'))}<button class="button big" data-home title="${esc(t('tip.home'))}">${icon('home')}<span>${esc(t('menu.home'))}</span></button>
    </div>
  </div>`;
}

function mountEditor() {
  const host = root.querySelector('#page-host');
  if (!host) return;
  const id = currentPageId();
  if (state.editor && state.editor.pageId === id) { state.editor.update(); return; }
  state.editor?.destroy();
  state.editor = null;
  host.innerHTML = '';
  if (!id) { if (!state.showStart) host.innerHTML = emptyMainHtml(); return; }
  const el = document.createElement('div');
  el.className = 'editor-root';
  host.append(el);
  state.editor = new PageEditor(app, el, id);
  state.editor.render();
}

function closeTab(tabId = state.active) {
  const index = state.tabs.findIndex((tab) => tab.id === tabId);
  if (index < 0) return;
  state.tabs.splice(index, 1);
  if (state.active === tabId) {
    const next = state.tabs[Math.min(index, state.tabs.length - 1)];
    state.active = next?.id ?? null;
    mountEditor();
  }
  persistTabs();
  renderAll();
}

/** A page that went to the trash or was deleted closes in every tab (the tab goes back, or closes). */
function closePage(pageId) {
  for (const tab of [...state.tabs]) {
    if (tab.pageId !== pageId) continue;
    const back = tab.back.filter((id) => state.ws.page(id) && !state.ws.isDeleted(id)).pop();
    if (back) { tab.pageId = back; tab.back = tab.back.slice(0, tab.back.lastIndexOf(back)); }
    else { state.active === tab.id ? closeTab(tab.id) : state.tabs.splice(state.tabs.indexOf(tab), 1); }
  }
  mountEditor();
  renderAll();
}

function goBack() {
  const tab = activeTab();
  if (!tab?.back.length) return;
  tab.forward.push(tab.pageId);
  openPage(tab.back.pop(), { fromHistory: true });
}

function goForward() {
  const tab = activeTab();
  if (!tab?.forward.length) return;
  tab.back.push(tab.pageId);
  openPage(tab.forward.pop(), { fromHistory: true });
}

function cycleTab(direction) {
  if (!state.tabs.length) return;
  const index = state.tabs.findIndex((tab) => tab.id === state.active);
  const next = state.tabs[(index + direction + state.tabs.length) % state.tabs.length];
  state.active = next.id;
  state.showStart = false;
  mountEditor();
  renderAll();
}

function persistTabs() {
  try { globalThis.localStorage?.setItem(TABS_KEY, JSON.stringify({ tabs: state.tabs.map((tab) => tab.pageId), active: activeTab()?.pageId ?? null })); } catch { /* storage blocked */ }
}

function restoreTabs() {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(TABS_KEY) ?? 'null');
    const ids = (saved?.tabs ?? []).filter((id) => state.ws.page(id) && !state.ws.isDeleted(id));
    if (!ids.length) return false;
    state.tabs = ids.map((pageId) => ({ id: newId(8), pageId, back: [], forward: [] }));
    state.active = (state.tabs.find((tab) => tab.pageId === saved.active) ?? state.tabs[0]).id;
    return true;
  } catch { return false; }
}

// ───────────────────────── peek (database rows beside / over the page)

function peek(id, { mode = state.settings.peekMode } = {}) {
  if (!state.ws.page(id)) return;
  if (mode === 'full') { openPage(id); return; }
  state.peek = { id, mode };
  renderPeek();
}

function closePeek() {
  if (!state.peek) return;
  state.peek = null;
  state.peekEditor?.destroy();
  state.peekEditor = null;
  root.querySelector('#peek')?.replaceChildren();
  root.querySelector('#peek')?.setAttribute('hidden', '');
}

function renderPeek() {
  const layer = root.querySelector('#peek');
  if (!layer || !state.peek) return;
  const { id, mode } = state.peek;
  layer.hidden = false;
  layer.className = `peek peek-${mode}`;
  layer.innerHTML = `<div class="peek-shade" data-peek="close"></div><div class="peek-panel">
    <div class="peek-bar">
      <button class="icon-button x-close" data-peek="close" title="${esc(t('peek.close'))} (Esc)" aria-label="${esc(t('peek.close'))}">${icon('close')}</button>
      <button class="icon-button" data-peek="full" title="${esc(t('peek.openFull'))}">${icon('pageFull')}</button>
      <button class="icon-button" data-peek="mode" title="${esc(t(mode === 'side' ? 'peek.toCenter' : 'peek.toSide'))}">${icon(mode === 'side' ? 'peekCenter' : 'peekSide')}</button>
      <span class="peek-path">${esc(state.ws.path(id).slice(0, -1).map((p) => titleOf(p.id)).join(' / '))}</span><span class="grow"></span>
      <button class="icon-button" data-peek="menu" title="${esc(t('page.menu'))}">${icon('menu')}</button>
    </div><div class="peek-body"></div></div>`;
  state.peekEditor?.destroy();
  state.peekEditor = new PageEditor(app, layer.querySelector('.peek-body'), id, { peek: true });
  state.peekEditor.render();
}

// ───────────────────────── page actions

function newPage({ parent = null, title = '', open = true, icon: pageIcon = null } = {}) {
  const target = parent ?? { type: 'workspace', section: 'private' };
  const page = state.ws.createPage({ parent: target, title, icon: pageIcon, fields: { font: state.settings.defaultFont, smallText: state.settings.defaultSmallText, fullWidth: state.settings.defaultFullWidth } });
  if (open) openPage(page.id, { focusTitle: true });
  return page;
}

async function renamePage(id) {
  const value = await prompt({ title: t('page.rename'), label: t('page.title'), value: state.ws.page(id)?.title ?? '', icon: 'edit' });
  if (value != null) state.ws.updatePage(id, { title: value.trim() }, { label: 'op.rename' });
}

async function deletePage(id) {
  if (!state.ws.page(id)) return;
  const children = state.ws.descendants(id).filter((p) => !p.deletedAt).length;
  if (state.settings.confirmDelete && children > 0 && !(await confirmDelete([titleOf(id)], 'page', children))) return;
  state.ws.deletePage(id);
  if (state.peek?.id === id) closePeek();
  closePage(id);
  notify('success', t('notice.movedToTrash', { name: titleOf(id) }));
}

function duplicatePage(id) {
  const copy = state.ws.duplicatePage(id, { title: t('page.copyOf', { name: titleOf(id) }) });
  if (copy) openPage(copy.id);
}

async function movePageDialog(id, anchor) {
  const editor = state.editor ?? { ws: state.ws, t, app, ctx: () => ({ ws: state.ws, t, lang: lang(), settings: state.settings }) };
  Menus.openPagePicker({ ...editor, ws: state.ws, t, app, ctx: () => ({ ws: state.ws, t, lang: lang(), settings: state.settings }) }, anchor ?? root.querySelector('#topbar') ?? root, {
    exclude: id, title: t('page.moveTo'),
    onPick: (target) => { if (!state.ws.movePage(id, { type: 'page', id: target })) notify('warn', t('notice.cannotMove')); else notify('success', t('notice.moved', { name: titleOf(id), target: titleOf(target) })); },
  });
}

function copyPageLink(id) {
  copyText(`myconcept://page/${id}`).then(() => notify('success', t('notice.linkCopied')));
}

/** The ⋯ menu of a page (sidebar rows, the top bar, peek). */
function pageMenu(id, anchor) {
  const ws = state.ws;
  const page = ws.page(id);
  if (!page) return;
  const fav = ws.isFavorite(id);
  const items = [
    { label: t(fav ? 'page.unfavorite' : 'page.favorite'), icon: fav ? 'favoriteOn' : 'favorite', run: () => ws.toggleFavorite(id) },
    { label: t('page.openNewTab'), icon: 'openPage', run: () => openPage(id, { newTab: true }) },
    { separator: true },
    { label: t('page.duplicate'), icon: 'duplicatePage', shortcut: '', run: () => duplicatePage(id) },
    { label: t('page.rename'), icon: 'edit', run: () => renamePage(id) },
    { label: t('page.moveTo'), icon: 'moveTo', run: () => movePageDialog(id, anchor instanceof Element ? anchor : null) },
    { label: t('page.moveToSection'), icon: 'workspace', children: [
      ...Collab.visibleTeamspaces(ws).map((ts) => ({ label: `${ts.icon ? `${ts.icon} ` : ''}${Features.teamspaceName(app, ts)}`, icon: 'teamspace', run: () => ws.movePage(id, { type: 'workspace', section: ts.id }) })),
      { label: t('sidebar.private'), icon: 'lockOn', run: () => ws.movePage(id, { type: 'workspace', section: 'private' }) },
    ] },
    { separator: true },
    { label: t('share.title'), icon: 'share', run: () => Features.openShare(app, id, anchor instanceof Element ? anchor : root.querySelector('[data-command="share"]')) },
    { label: t('publish.title'), icon: 'publishWeb', run: () => Features.openShare(app, id, anchor instanceof Element ? anchor : root.querySelector('[data-command="share"]'), { tab: 'publish' }) },
    { label: t(Collab.isFollowing(ws, id) ? 'share.unfollow' : 'share.follow'), icon: 'follow', run: () => Collab.follow(ws, id, ws.me, !Collab.isFollowing(ws, id)) },
    { label: t('verify.title'), icon: 'verified', children: Features.verifyMenuItems(app, id) },
    { label: t('customize.title'), icon: 'customize', run: () => Features.openCustomize(app, id, anchor instanceof Element ? anchor : root.querySelector('[data-command="pageMenu"]')) },
    { label: t('suggest.mode'), icon: 'suggest', checked: state.suggesting.has(id), run: () => toggleSuggest(id) },
    ...((page.suggestions ?? []).length ? [{ label: t('suggest.acceptAll', { count: page.suggestions.length }), icon: 'accept', run: () => resolveAllSuggestions(id, true) }, { label: t('suggest.rejectAll'), icon: 'reject', run: () => resolveAllSuggestions(id, false) }] : []),
    { label: t('mail.send'), icon: 'mail', run: () => Features.sendPageByMail(app, id) },
    { label: t('page.copyLink'), icon: 'copyLink', run: () => copyPageLink(id) },
    { separator: true },
    { label: t('page.export'), icon: 'exportPage', run: () => exportPage(id) },
    { label: t('page.print'), icon: 'print', run: () => openPrint(id) },
    { label: t('page.history'), icon: 'history', run: () => openHistory(id) },
    { separator: true },
    { label: t('page.delete'), icon: 'trashPage', danger: true, run: () => deletePage(id) },
  ];
  return menu(anchor, items, { title: titleOf(id), icon: 'blkPage' });
}

/** Suggest edits on or off for a page (always on for members who may only comment). */
function toggleSuggest(id) {
  if (state.suggesting.has(id)) state.suggesting.delete(id); else state.suggesting.add(id);
  notify('info', t(state.suggesting.has(id) ? 'suggest.on' : 'suggest.off'));
  state.editor?.render();
  renderTopbar();
}

function resolveAllSuggestions(id, accept) {
  const ws = state.ws;
  for (const s of [...(ws.page(id)?.suggestions ?? [])]) (accept ? Collab.acceptSuggestion : Collab.rejectSuggestion)(ws, id, s.id, findBlock);
}

function workspaceMenu(anchor) {
  const items = [
    { label: t('workspace.settings'), icon: 'gear', run: () => openSettings('workspace') },
    { label: t('members.title'), icon: 'members', run: () => Features.openMembers(app, anchor instanceof Element ? anchor : null) },
    { label: t('teamspace.new'), icon: 'teamspaceAdd', run: () => Features.newTeamspace(app) },
    { label: t('teamspace.archived'), icon: 'archive', run: () => Features.openArchivedTeamspaces(app, anchor) },
    { label: t('ai.settings'), icon: 'key', run: () => openSettings('ai') },
    { separator: true },
    { label: t('workspace.switch'), icon: 'workspaceSwitch', run: () => openWorkspaceSwitcher() },
    { label: t('workspace.new'), icon: 'plus', run: () => newWorkspace() },
    { label: t('workspace.open'), icon: 'folderOpen', run: () => openWorkspaceDialog() },
    { label: t('workspace.saveAs'), icon: 'saveAs', run: () => saveWorkspaceAs() },
    { separator: true },
    { label: t('workspace.exportAll'), icon: 'zipFile', run: () => exportEverything() },
  ];
  return menu(anchor, items, { title: state.ws.data.name, icon: 'workspace' });
}

// ───────────────────────── popups (OS windows / frames)

const screenOffset = { x: 0, y: 0, measured: false };
window.addEventListener('pointermove', (event) => {
  if (!event.isTrusted) return;
  screenOffset.x = event.screenX - event.clientX;
  screenOffset.y = event.screenY - event.clientY;
  screenOffset.measured = true;
}, { passive: true });

function toScreen(x, y) {
  const zoom = state.settings.zoom / 100;
  if (popups.useFrames) return { x: window.screenX + x * zoom, y: window.screenY + y * zoom };
  if (!screenOffset.measured) {
    const border = Math.max(0, (window.outerWidth - window.innerWidth) / 2);
    screenOffset.x = window.screenX + border;
    screenOffset.y = window.screenY + Math.max(0, window.outerHeight - window.innerHeight - border);
  }
  return { x: screenOffset.x + x, y: screenOffset.y + y };
}

/** A screen anchor for a popup: below an element, at a pointer event, at a client point or rect. */
function screenAnchor(anchor) {
  if (!anchor) return null;
  if (anchor instanceof Element) {
    const rect = anchor.getBoundingClientRect();
    return { ...toScreen(rect.left, rect.bottom + 2), flipY: toScreen(rect.left, rect.top - 2).y };
  }
  if ('clientX' in anchor) { const p = toScreen(anchor.clientX, anchor.clientY); return { x: p.x + 1, y: p.y + 1, flipY: p.y }; }
  if ('left' in anchor) { const p = toScreen(anchor.left, anchor.bottom); return { ...p, flipY: toScreen(anchor.left, anchor.top).y }; }
  const p = toScreen(anchor.x, anchor.y);
  return { x: p.x + 1, y: p.y + 1, flipY: p.y };
}

/** An OS popup menu: items [{ label, icon, shortcut, danger, disabled, checked, run, children }]. */
async function menu(anchor, items, { title = 'MyConcept', icon: glyph = 'workspace', name = 'context' } = {}) {
  const handlers = {};
  let n = 0;
  const convert = (list) => list.map((item) => {
    if (item.separator) return { separator: true };
    const id = `custom:${n++}`;
    if (item.run) handlers[id] = item.run;
    return { id, label: item.label, icon: item.icon ?? 'dot', shortcut: item.shortcut ? keyLabel(item.shortcut) : '', danger: item.danger, disabled: item.disabled, checked: item.checked, flag: item.flag, ...(item.children ? { submenu: true, children: convert(item.children) } : {}) };
  });
  const converted = convert(items);
  // Measure the anchor before the menu bar is drawn again: a detached button measures 0,0 and the
  // menu would open over the menu bar instead of below its button.
  const where = screenAnchor(anchor) ?? screenAnchor(root.querySelector('#toolbar'));
  state.openMenu = name;
  if (name !== 'context') renderMenubar();
  const result = await popups.open('menu', { items: converted, name, header: { icon: glyph, title } }, { anchor: where });
  if (state.openMenu === name) { state.openMenu = null; state.lastMenuClose = { name, at: Date.now() }; if (name !== 'context') renderMenubar(); }
  const id = result?.id;
  if (id && handlers[id]) await handlers[id]();
}

async function ask(params) {
  const result = await popups.open('confirm', params);
  return result?.choice ?? 'cancel';
}

async function confirmDelete(names, kind = 'page', children = 0) {
  if (kind !== 'forever' && !state.settings.confirmDelete) return true;
  const choice = await ask({
    icon: 'trashPage', title: t(`confirm.delete.${kind}Title`), message: t(`confirm.delete.${kind}`, { count: names.length, children }), items: names,
    buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'delete', label: t(kind === 'forever' ? 'confirm.deleteForever' : 'common.delete'), icon: 'trash', danger: true, primary: true }],
  });
  return choice === 'delete';
}

async function prompt({ title, label, value = '', icon: glyph = 'edit', placeholder = '', ...more }) {
  const result = await popups.open('prompt', { title, label, value, icon: glyph, placeholder, ...more });
  return result ? String(result.value ?? '') : null;
}

async function pickEmoji(anchor) {
  const page = currentPage();
  const result = await popups.open('emoji', { current: page?.icon ?? '', canRemove: true, canUpload: true, anchor: screenAnchor(anchor) }, { anchor: screenAnchor(anchor) });
  if (!result) return null;
  if (result.remove) return '';
  if (result.upload) {
    const [file] = await chooseFiles({ accept: 'image/*', multiple: false });
    return file ? addFile(file) : null;
  }
  return result.emoji ?? null;
}

async function pickCover(anchor) {
  const result = await popups.open('cover', { current: currentPage()?.cover ?? null, anchor: screenAnchor(anchor) }, { anchor: screenAnchor(anchor) });
  if (!result) return null;
  if (result.remove) return '';
  if (result.upload) {
    const [file] = await chooseFiles({ accept: 'image/*', multiple: false });
    return file ? { type: 'image', value: addFile(file), position: 50 } : null;
  }
  return result.cover ? { ...result.cover, position: 50 } : null;
}

/** Files the user picks, read as data URLs: [{ name, type, size, data }]. */
async function chooseFiles({ accept = '*', multiple = false } = {}) {
  const extensions = { 'image/*': ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif'], 'video/*': ['mp4', 'webm', 'mov', 'm4v', 'ogv'], 'audio/*': ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'], '.csv': ['csv', 'tsv'] }[accept];
  if (desktop) {
    const paths = await native.chooseFiles(state.settings.lastDirectory, extensions ? [{ name: accept, extensions }] : [{ name: '*', extensions: ['*'] }], multiple);
    const out = [];
    for (const path of paths) {
      try {
        const base64 = await native.readBase64File(path, 'file');
        const name = baseName(path);
        const type = mimeOf(name);
        out.push({ name, type, size: Math.floor((base64.length * 3) / 4), data: `data:${type};base64,${base64}` });
        updateSettings({ lastDirectory: directoryOf(path) }, { quiet: true });
      } catch (error) { showError('error.readFile', error, path); }
    }
    return out;
  }
  const files = await native.pickWithInput(accept === '*' ? '' : accept, multiple);
  return Promise.all(files.map((file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, type: file.type || mimeOf(file.name), size: file.size, data: reader.result });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  })));
}

function mimeOf(name) {
  const ext = String(name).split('.').pop().toLowerCase();
  return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4', ogv: 'video/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac', aac: 'audio/aac', pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', html: 'text/html', json: 'application/json', zip: 'application/zip' }[ext] ?? 'application/octet-stream';
}

const addFile = (file) => state.ws.addFile(file);

async function copyText(text) {
  try { await native.clipboardWrite(String(text ?? '')); } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
}

/** myconcept://page/<id>[#<block>][&view=<view>] or #view=<view>: the page, scrolled to the block, showing that database view. */
function openAppLink(url) {
  const [id, hash = ''] = String(url).slice(17).split('#');
  const params = hash.split('&');
  const view = params.find((p) => p.startsWith('view='))?.slice(5) ?? null;
  const blockId = params.find((p) => p && !p.includes('=')) ?? null;
  if (view) rememberView(blockId ?? id, view, { block: Boolean(blockId) });
  openPage(id, { blockId });
}

function openExternal(url) {
  if (String(url).startsWith('myconcept://page/')) { openAppLink(url); return; }
  native.openExternal(url).catch((error) => showError('error.openLink', error, url));
}

/** Exports text to a file: a save dialog (desktop) or a download (web). */
async function saveText(name, text, mime = 'text/plain') {
  const ext = String(name).split('.').pop().toLowerCase();
  if (desktop) {
    const path = await native.chooseSavePath(name, [native.SAVE_TYPES[ext] ? ext : 'any']);
    if (!path) return false;
    try { await native.writeTextFile(path, text, 'export'); } catch (error) { showError('error.export', error, path); return false; }
    updateSettings({ lastDirectory: directoryOf(path) }, { quiet: true });
    notify('success', t('notice.exported', { path }));
    return true;
  }
  await native.saveFileWeb(text, { name, saveAs: true, mime });
  return true;
}

async function saveBytes(name, bytes, mime = 'application/octet-stream') {
  const ext = String(name).split('.').pop().toLowerCase();
  if (desktop) {
    const path = await native.chooseSavePath(name, [native.SAVE_TYPES[ext] ? ext : 'any']);
    if (!path) return false;
    try { await native.writeBase64File(path, bytesToBase64(bytes), 'export'); } catch (error) { showError('error.export', error, path); return false; }
    notify('success', t('notice.exported', { path }));
    return true;
  }
  await native.saveFileWeb(new Blob([bytes], { type: mime }), { name, saveAs: true, mime });
  return true;
}

/** A file kept in the workspace (data URL) saved to disk. */
async function saveDataUrl(name, dataUrl) {
  const match = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(dataUrl ?? '');
  if (!match) { openExternal(dataUrl); return; }
  const bytes = match[2] ? Uint8Array.from(atob(match[3]), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(match[3]));
  await saveBytes(name, bytes, match[1] || 'application/octet-stream');
}

// ───────────────────────── search, templates, trash, history, settings popups

function searchResult(page) {
  const ws = state.ws;
  const isFile = /^(file:|https?:|data:)/.test(page.icon ?? '');
  return { id: page.id, title: titleOf(page.id), icon: isFile ? null : page.icon, iconUrl: isFile ? ws.fileUrl(page.icon) : null, path: ws.path(page.id).slice(0, -1).map((p) => titleOf(p.id)).join(' / '), updatedAt: page.updatedAt, kind: page.database ? 'db' : page.parent?.type === 'database' ? 'row' : 'page' };
}

async function openSearch(query = '') {
  const ws = state.ws;
  const recent = ws.data.recent.map((id) => ws.page(id)).filter((p) => p && !ws.isDeleted(p.id)).slice(0, 10).map(searchResult);
  const result = await popups.open('search', { query, recent });
  if (!result) return;
  if (result.create != null) { newPage({ title: result.create }); return; }
  if (result.id) openPage(result.id, { newTab: Boolean(result.newTab) });
}

function templateList() {
  return TEMPLATES.map((tpl) => ({ id: tpl.id, icon: tpl.icon, title: lang() === 'ko' ? tpl.ko : tpl.en, desc: lang() === 'ko' ? tpl.descKo : tpl.descEn, category: tpl.category }));
}

async function openTemplates(selected = null) {
  const page = currentPage();
  const result = await popups.open('templates', { templates: templateList(), categories: TEMPLATE_CATEGORIES.map((id) => ({ id, label: t(`templates.cat.${id}`) })), canInsertHere: Boolean(page && !page.database && !page.locked), selected });
  if (result?.id) useTemplate(result.id, result.where);
}

function useTemplate(id, where = 'new') {
  const template = TEMPLATES.find((tpl) => tpl.id === id);
  if (!template) return;
  const page = currentPage();
  const parent = where === 'here' && page && !page.database && !page.locked ? { type: 'page', id: page.id } : { type: 'workspace', section: 'private' };
  try {
    const top = installTemplate(state.ws, template, { parent, language: lang() });
    openPage(top.id);
    notify('success', t('notice.templateUsed', { name: lang() === 'ko' ? template.ko : template.en }));
  } catch (error) { showError('error.template', error); }
}

function templatePreview(id) {
  const template = TEMPLATES.find((tpl) => tpl.id === id);
  if (!template) return '';
  const ws = new Workspace(emptyWorkspaceData({ name: 'preview', userName: state.ws.memberName(state.ws.me) || 'Me' }));
  const top = installTemplate(ws, template, { language: lang() });
  return pageToHtml(ws, top, { language: lang() });
}

function trashItems() {
  const ws = state.ws;
  return ws.trash().map((page) => ({ id: page.id, title: titleOf(page.id), icon: /^(file:|https?:|data:)/.test(page.icon ?? '') ? null : page.icon, deletedAt: page.deletedAt, path: ws.path(page.id).slice(0, -1).map((p) => titleOf(p.id)).join(' / ') }));
}

function openTrash() {
  popups.open('trash', { items: trashItems() });
}

function openHistory(id = currentPageId()) {
  const ws = state.ws;
  const page = ws.page(id);
  if (!page) return;
  const versions = ws.historyOf(id).map((v) => ({ at: v.at, by: ws.memberName(v.by), title: v.title || untitled(), preview: pageToHtml(ws, { ...page, title: v.title, icon: v.icon, blocks: v.blocks, props: v.props }, { language: lang() }) }));
  if (!versions.length) { notify('info', t('notice.noHistory')); return; }
  popups.open('history', { pageTitle: titleOf(id), versions }).then((result) => {
    if (result?.restore && ws.restoreVersion(id, result.restore)) notify('success', t('notice.versionRestored', { when: formatDate(result.restore, { language: lang() }) }));
  });
}

async function workspaceInfo() {
  const ws = state.ws;
  return {
    name: ws.data.name, icon: ws.data.icon, path: (await storage.describe().catch(() => '')) || 'IndexedDB', members: ws.data.members, me: ws.data.me,
    pageCount: Object.values(ws.pages).filter((p) => !p.deletedAt).length, fileSize: ws.serialize().length, desktop, id: ws.data.id,
  };
}

async function postWorkspaceInfo() {
  popups.post('settings', { type: 'workspace', workspace: await workspaceInfo(), backups: await backupList() });
  postDbInfo();
}

async function openSettings(tab = 'general') {
  popups.open('settings', { tab, workspace: await workspaceInfo(), backups: await backupList(), db: await dbInfo(), api: await apiInfo() });
}

async function openWorkspaceSwitcher() {
  let recent = state.recentFiles;
  if (desktop) {
    const list = await storage.list(storage.activeSettings()).catch(() => []);
    recent = list.filter((w) => w.id !== state.ws.data.id).map((w) => ({ path: w.id, title: w.name, at: w.updated * 1000, detail: t('storage.workspaceRow', { pages: w.pages, when: new Date(w.updated * 1000).toLocaleString(lang() === 'ko' ? 'ko-KR' : 'en-US') }) }));
  }
  const result = await popups.open('workspace', { current: { name: state.ws.data.name, path: state.wsPath ?? 'IndexedDB' }, recent, inDatabase: desktop });
  if (!result) return;
  if (result.open) await (desktop ? switchWorkspace({ id: result.open }) : switchWorkspace({ path: result.open }));
  else if (result.browse) await openWorkspaceDialog();
  else if (result.create) await newWorkspace();
}

// ───────────────────────── import

async function openImport() {
  const result = await popups.open('import', {});
  if (result?.kind) importKind(result.kind);
}

async function importKind(kind) {
  const accept = { markdown: '.md,.markdown', text: '.txt', html: '.html,.htm', csv: '.csv,.tsv', zip: '.zip', workspace: '.myconcept,.mctpl' }[kind];
  const filters = { markdown: ['md', 'markdown'], text: ['txt'], html: ['html', 'htm'], csv: ['csv', 'tsv'], zip: ['zip'], workspace: ['myconcept', 'mctpl'] }[kind];
  let files = [];
  if (desktop) {
    const paths = await native.chooseFilesToOpen(state.settings.lastDirectory, [{ name: kind, extensions: filters }]);
    for (const path of paths) {
      try {
        if (kind === 'zip') files.push({ name: baseName(path), bytes: Uint8Array.from(atob(await native.readBase64File(path, 'import')), (c) => c.charCodeAt(0)) });
        else files.push({ name: baseName(path), text: await native.readTextFile(path, 'import') });
        updateSettings({ lastDirectory: directoryOf(path) }, { quiet: true });
      } catch (error) { showError('error.import', error, path); }
    }
  } else {
    const picked = await native.pickWithInput(accept, true);
    files = await Promise.all(picked.map(async (file) => (kind === 'zip' ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } : { name: file.name, text: await file.text() })));
  }
  if (!files.length) return;
  try {
    let last = null;
    state.ws.change('op.import', () => {
      for (const file of files) last = importFile(kind, file) ?? last;
    });
    if (last) openPage(last.id);
    notify('success', t('notice.imported', { count: files.length }));
  } catch (error) { showError('error.import', error); }
}

const stripExt = (name) => String(name).replace(/\.[^.]+$/, '').replace(/\s[0-9a-f]{32}$/i, '');

/** One imported file → pages (inside the running change). */
function importFile(kind, file, parent = { type: 'workspace', section: 'private' }) {
  const ws = state.ws;
  if (kind === 'markdown' || kind === 'text') {
    const { title, blocks } = kind === 'markdown' ? markdownToBlocks(file.text, { takeTitle: true }) : { title: null, blocks: file.text.split(/\r?\n/).map((line) => createBlock('text', esc(line))) };
    return ws.createPage({ parent, title: title ?? stripExt(file.name), blocks });
  }
  if (kind === 'html') {
    const titleMatch = /<title[^>]*>([^<]*)<\/title>/i.exec(file.text);
    const blocks = htmlToBlocks(file.text);
    let title = titleMatch?.[1]?.trim();
    if (!title && blocks[0]?.type === 'h1') { title = plainText(blocks[0].text); blocks.shift(); }
    return ws.createPage({ parent, title: title || stripExt(file.name), blocks });
  }
  if (kind === 'csv') return importCsv(file.text, stripExt(file.name), parent);
  if (kind === 'workspace') return mergeWorkspace(file.text, stripExt(file.name));
  if (kind === 'zip') return importZip(file.bytes, stripExt(file.name));
  return null;
}

function importCsv(text, title, parent) {
  const ws = state.ws;
  const rows = parseCsv(text);
  if (!rows.length) return null;
  const [header, ...body] = rows;
  const types = guessColumnTypes(header, body);
  const database = createDatabase({ language: lang(), properties: [] });
  database.properties.title.name = header[0] || database.properties.title.name;
  const props = [database.properties.title];
  header.slice(1).forEach((name, i) => {
    const prop = createProperty(types[i + 1], name || `${t('db.column')} ${i + 2}`, { language: lang() });
    database.properties[prop.id] = prop;
    database.propertyOrder.push(prop.id);
    props.push(prop);
  });
  const page = ws.createPage({ parent, title, database, icon: '🗃️' });
  for (const cells of body) {
    const values = rowFromCsv(ws, props, cells, lang());
    ws.createPage({ parent: { type: 'database', id: page.id }, title: values.title, props: values.props });
  }
  return page;
}

/** Pages of another workspace file come in under one new page (new ids, so nothing collides). */
function mergeWorkspace(text, name) {
  const ws = state.ws;
  const other = Workspace.load(text);
  const map = new Map(Object.keys(other.pages).map((id) => [id, newId()]));
  const fileMap = new Map(Object.keys(other.data.files).map((id) => [id, newId(16)]));
  let json = JSON.stringify(other.data.pages);
  json = json.replace(/[a-z0-9]{12,16}/g, (m) => map.get(m) ?? (fileMap.has(m) ? fileMap.get(m) : m));
  const pages = JSON.parse(json);
  for (const [id, file] of Object.entries(other.data.files)) ws.data.files[fileMap.get(id)] = file;
  const holder = ws.createPage({ title: other.data.name || name, icon: other.data.icon ?? '📦' });
  for (const page of Object.values(pages)) {
    ws.touch(page.id);
    if (page.parent?.type === 'workspace') page.parent = { type: 'page', id: holder.id };
    ws.data.pages[page.id] = page;
  }
  const host = ws.touch(holder.id);
  for (const id of [...other.data.sections.teamspace, ...other.data.sections.private]) {
    const page = ws.data.pages[map.get(id)];
    if (page) host.blocks.push(createBlock(page.database?.inline ? 'database' : 'page', '', { pageId: page.id }));
  }
  return holder;
}

/**
 * A ZIP of Markdown / CSV / HTML files — Notion's export in full (src/domain/notionimport.js):
 * nested folders and ZIPs, databases with their row pages, relations, pictures, files and links.
 */
function importZip(bytes, name) {
  return importNotionExport(state.ws, [{ name: `${name}.zip`, data: bytes }], { name, language: lang() });
}

// ───────────────────────── export

async function exportPage(id = currentPageId()) {
  const ws = state.ws;
  const page = ws.page(id);
  if (!page) return;
  const result = await popups.open('export', { title: titleOf(id), isDatabase: Boolean(page.database), hasSubpages: ws.descendants(id).some((p) => !p.deletedAt && p.parent?.type === 'page') });
  if (!result?.format) return;
  try { await exportAs(id, result); } catch (error) { showError('error.export', error); }
}

async function exportAs(id, { format, subpages = false, files = true }) {
  const ws = state.ws;
  const page = ws.page(id);
  const name = fileSafe(titleOf(id)) || 'page';
  const L = lang();
  if (format === 'pdf') { openPrint(id); return; }
  if (format === 'workspace') { await saveWorkspaceAs({ switchTo: false }); return; }
  if (format === 'csv' && page.database) { await saveText(`${name}.csv`, databaseCsv(ws, page, ws.rows(page.id), { language: L }), 'text/csv'); return; }
  if (!subpages) {
    if (format === 'markdown') await saveText(`${name}.md`, pageToMarkdown(ws, page, { language: L }), 'text/markdown');
    else if (format === 'html') await saveText(`${name}.html`, pageToHtml(ws, page, { language: L }), 'text/html');
    else if (format === 'text') await saveText(`${name}.txt`, pageToText(ws, page, L), 'text/plain');
    else if (format === 'csv') await saveText(`${name}.csv`, databaseCsv(ws, page, ws.rows(page.id), { language: L }), 'text/csv');
    return;
  }
  const entries = exportTree(id, format, files);
  await saveBytes(`${name}.zip`, zip(entries), 'application/zip');
}

/** Files of a page and everything under it, for a ZIP: page.md / page/child.md / files/… */
function exportTree(rootId, format, withFiles) {
  const ws = state.ws;
  const L = lang();
  const ext = { markdown: 'md', html: 'html', text: 'txt', csv: 'md' }[format] ?? 'md';
  const paths = new Map();
  const used = new Set();
  const unique = (base) => { let candidate = base; let n = 2; while (used.has(candidate.toLowerCase())) candidate = `${base} ${n++}`; used.add(candidate.toLowerCase()); return candidate; };
  const assign = (id, folder) => {
    const page = ws.page(id);
    if (!page || page.deletedAt) return;
    const file = unique(`${folder}${fileSafe(titleOf(id)) || 'page'}`);
    paths.set(id, file);
    for (const child of ws.childPages(id)) assign(child.id, `${file}/`);
    if (page.database) for (const row of ws.rows(id)) assign(row.id, `${file}/`);
  };
  assign(rootId, '');
  const fileEntries = [];
  const fileNames = new Map();
  const fileLink = (fromPath) => (src) => {
    if (!String(src).startsWith('file:')) return src;
    if (!withFiles) return ws.fileUrl(src);
    if (!fileNames.has(src)) {
      const info = ws.fileInfo(src);
      const fname = unique(`files/${fileSafe(info?.name ?? 'file')}`);
      fileNames.set(src, fname);
      const match = /^data:[^;,]*(;base64)?,(.*)$/s.exec(info?.data ?? '');
      if (match) fileEntries.push({ name: fname, data: match[1] ? Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(match[2])) });
    }
    return relative(fromPath, fileNames.get(src));
  };
  const entries = [];
  for (const [id, path] of paths) {
    const page = ws.page(id);
    const pageLink = (target) => (paths.has(target) ? encodeURI(relative(path, `${paths.get(target)}.${ext}`)) : '#');
    let text;
    if (format === 'html') text = pageToHtml(ws, page, { language: L, pageLink, fileLink: fileLink(path) });
    else if (format === 'text') text = pageToText(ws, page, L);
    else text = pageToMarkdown(ws, page, { language: L, pageLink, fileLink: fileLink(path) });
    entries.push({ name: `${path}.${ext}`, data: text });
    if (page.database) entries.push({ name: `${path}.csv`, data: databaseCsv(ws, page, ws.rows(page.id), { language: L }) });
  }
  return [...entries, ...fileEntries];
}

function relative(from, to) {
  const a = from.split('/').slice(0, -1);
  const b = to.split('/');
  while (a.length && b.length > 1 && a[0] === b[0]) { a.shift(); b.shift(); }
  return [...a.map(() => '..'), ...b].join('/');
}

async function exportEverything() {
  const ws = state.ws;
  const entries = [];
  for (const section of ['teamspace', 'private']) for (const page of ws.rootPages(section)) entries.push(...exportTree(page.id, 'markdown', true).map((e) => ({ ...e, name: `${t(`sidebar.${section}`)}/${e.name}` })));
  entries.push({ name: `${fileSafe(ws.data.name) || 'workspace'}.myconcept`, data: ws.serialize() });
  await saveBytes(`${fileSafe(ws.data.name) || 'workspace'}-export.zip`, zip(entries), 'application/zip');
}

async function saveAsTemplate(id = currentPageId()) {
  const ws = state.ws;
  const page = ws.page(id);
  if (!page) return;
  const pages = [page, ...ws.descendants(id).filter((p) => !p.deletedAt)];
  const data = { format: 'myconcept', kind: 'template', version: 1, name: titleOf(id), root: id, pages: Object.fromEntries(pages.map((p) => [p.id, p])), files: {} };
  const scan = JSON.stringify(data.pages);
  for (const match of scan.matchAll(/file:([a-z0-9]{16})/g)) if (ws.data.files[match[1]]) data.files[match[1]] = ws.data.files[match[1]];
  await saveText(`${fileSafe(titleOf(id)) || 'template'}.mctpl`, JSON.stringify(data), 'application/json');
}

/** A .mctpl file: its pages come in as a new page tree (new ids). */
function importTemplateFile(text) {
  const ws = state.ws;
  const data = JSON.parse(text);
  if (data.kind !== 'template' || !data.pages) throw Object.assign(new Error('format.notTemplate'), { code: 'format.notTemplate' });
  const map = new Map(Object.keys(data.pages).map((id) => [id, newId()]));
  let json = JSON.stringify(data.pages).replace(/[a-z0-9]{12}/g, (m) => map.get(m) ?? m);
  const pages = JSON.parse(json);
  for (const [id, file] of Object.entries(data.files ?? {})) ws.data.files[id] = file;
  let top = null;
  ws.change('op.import', () => {
    for (const page of Object.values(pages)) {
      ws.touch(page.id);
      if (page.id === map.get(data.root)) { page.parent = { type: 'workspace', section: 'private' }; top = page; ws.touchMeta(); ws.data.sections.private.push(page.id); }
      ws.data.pages[page.id] = page;
    }
  });
  return top;
}

// ───────────────────────── print

function openPrint(id = currentPageId()) {
  const page = state.ws.page(id);
  if (!page) return;
  let setup = {};
  try { setup = JSON.parse(globalThis.localStorage?.getItem(PRINT_KEY) ?? '{}'); } catch { setup = {}; }
  popups.open('print', { title: titleOf(id), html: pageToHtml(state.ws, page, { language: lang() }), setup });
}

// ───────────────────────── document windows (user's guide, tutorial)

async function openDocWindow(kind) {
  const info = DOC_KINDS[kind];
  if (!info) return;
  popups.hideMenu();
  const url = `${location.pathname}?viewer=${kind}&lang=${getLanguage() === 'en' ? 'en' : 'ko'}`;
  if (!desktop) { globalThis.open(url, `myconcept-${docLabel(kind)}`)?.focus?.(); return; }
  const dark = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme).dark;
  try { await native.invoke('open_doc_window', { kind, title: docWindowTitle(t(info.title)), width: info.width, height: info.height, dark }); } catch (error) { showError('error.docWindow', error); }
}

// ───────────────────────── commands

const editor = () => (state.peekEditor && root.querySelector('#peek')?.contains(document.activeElement) ? state.peekEditor : state.editor);
/** The editable field with the caret (for the Format commands). */
const focusedField = () => document.activeElement?.closest?.('[data-field="text"], [data-field="caption"], [data-cell]') ?? null;

function insertBlock(type) {
  const ed = editor();
  if (!ed || !ed.editable) return;
  const page = ed.page;
  if (page.database && !page.database.inline) { notify('info', t('notice.fullDbNoBlocks')); return; }
  const focus = ed.currentFocus();
  let blockId = focus?.blockId ?? ed.selectedIds().at(-1) ?? null;
  let field = blockId ? ed.fieldOf(blockId) : null;
  if (!blockId) {
    const last = page.blocks.at(-1);
    if (last && last.type === 'text' && !plainText(last.text).trim() && !last.children?.length) blockId = last.id;
    else {
      const block = createBlock('text');
      ed.ws.editBlocks(ed.pageId, 'op.addBlock', (p) => p.blocks.push(block));
      blockId = block.id;
    }
    field = ed.fieldOf(blockId);
  }
  Menus.applySlash(ed, blockId, type, field ?? ed.fieldOf(blockId) ?? document.createElement('div'));
}

function formatCommand(cmd) {
  const ed = editor();
  const field = focusedField();
  if (!ed || !field) { notify('info', t('notice.selectText')); return; }
  switch (cmd) {
    case 'bold': document.execCommand('bold'); break;
    case 'italic': document.execCommand('italic'); break;
    case 'underline': document.execCommand('underline'); break;
    case 'strike': document.execCommand('strikeThrough'); break;
    case 'inlineCode': Menus.toggleInlineCode(ed, field); return;
    case 'link': Menus.openLinkEditor(ed, field); return;
    case 'clearFormat': document.execCommand('removeFormat'); break;
    default: break;
  }
  ed.storeField(field);
}

const hasPage = () => Boolean(currentPage());
const pageFlag = (key) => () => Boolean(currentPage()?.[key]);
const togglePage = (key, label) => () => { const page = currentPage(); if (page) state.ws.updatePage(page.id, { [key]: !page[key] }, { label }); };
const setFont = (font) => () => { const page = currentPage(); if (page) state.ws.updatePage(page.id, { font }, { label: 'op.font' }); };

const commands = {
  // File
  newPage: { icon: 'newPage', label: 'action.newPage', key: 'Ctrl+N', run: () => newPage() },
  newSubPage: { icon: 'blkPage', label: 'action.newSubPage', enabled: hasPage, run: () => newPage({ parent: { type: 'page', id: currentPageId() } }) },
  newDatabase: { icon: 'dbFull', label: 'action.newDatabase', run: () => { const db = createFullPageDatabase(app, { type: 'workspace', section: 'private' }, 'table'); openPage(db.id, { focusTitle: true }); } },
  openWorkspace: { icon: 'folderOpen', label: 'action.openWorkspace', key: 'Ctrl+O', run: () => openWorkspaceDialog() },
  newWorkspace: { icon: 'workspace', label: 'action.newWorkspace', run: () => newWorkspace() },
  switchWorkspace: { icon: 'workspaceSwitch', label: 'action.switchWorkspace', run: () => openWorkspaceSwitcher() },
  saveNow: { icon: 'save', label: 'action.saveNow', key: 'Ctrl+S', run: async () => { state.ws.dirty = true; if (await saveNow()) notify('success', t('notice.saved')); } },
  saveWorkspaceAs: { icon: 'saveAs', label: 'action.saveWorkspaceAs', key: 'Ctrl+Shift+S', run: () => saveWorkspaceAs() },
  saveAsTemplate: { icon: 'pageTemplate', label: 'action.saveAsTemplate', enabled: hasPage, run: () => saveAsTemplate() },
  import: { icon: 'importPage', label: 'action.import', run: () => openImport() },
  export: { icon: 'exportPage', label: 'action.export', enabled: hasPage, run: () => exportPage() },
  exportMenu: { icon: 'chevronDown', label: 'action.exportMenu', enabled: hasPage, run: (ctx) => menu(ctx?.anchor ?? root.querySelector('[data-command="exportMenu"]'), [
    { label: t('export.markdown'), icon: 'markdownFile', run: () => exportAs(currentPageId(), { format: 'markdown' }) },
    { label: t('export.html'), icon: 'htmlFile', run: () => exportAs(currentPageId(), { format: 'html' }) },
    { label: t('export.text'), icon: 'textFile', run: () => exportAs(currentPageId(), { format: 'text' }) },
    { label: t('export.pdf'), icon: 'pdfFile', run: () => openPrint() },
    ...(currentPage()?.database ? [{ label: t('export.csv'), icon: 'csvFile', run: () => exportAs(currentPageId(), { format: 'csv' }) }] : []),
    { separator: true },
    { label: t('export.zip'), icon: 'zipFile', run: () => exportAs(currentPageId(), { format: 'markdown', subpages: true, files: true }) },
    { label: t('export.more'), icon: 'exportPage', run: () => exportPage() },
  ], { title: t('action.export'), icon: 'exportPage' }) },
  exportAll: { icon: 'zipFile', label: 'action.exportAll', run: () => exportEverything() },
  importEml: { icon: 'mailImport', label: 'mail.import', run: () => importEml() },
  sendMail: { icon: 'mail', label: 'mail.send', enabled: hasPage, run: () => Features.sendPageByMail(app, currentPageId()) },
  share: { icon: 'share', label: 'share.title', enabled: hasPage, run: (ctx) => Features.openShare(app, currentPageId(), ctx?.anchor ?? root.querySelector('[data-command="share"]')) },
  publish: { icon: 'publishWeb', label: 'publish.title', enabled: hasPage, run: (ctx) => Features.openShare(app, currentPageId(), ctx?.anchor ?? root.querySelector('[data-command="share"]'), { tab: 'publish' }) },
  inbox: { icon: 'inbox', label: 'inbox.title', key: 'Ctrl+Alt+U', run: (ctx) => Features.openInbox(app, ctx?.anchor ?? root.querySelector('#sidebar [data-act="inbox"]') ?? root.querySelector('#topbar')) },
  calendar: { icon: 'calendarMonth', label: 'calendar.title', key: 'Ctrl+Alt+C', checked: () => Boolean(state.calendar), run: () => (state.calendar ? closeCalendar() : openCalendar()) },
  askAi: { icon: 'aiSparkle', label: 'ai.askAi', key: 'Ctrl+J', run: (ctx) => askAi(ctx?.anchor) },
  askWorkspace: { icon: 'aiAsk', label: 'ai.askWorkspace', run: (ctx) => app.ai.openAsk(ctx?.anchor ?? null) },
  aiSettings: { icon: 'key', label: 'ai.settings', run: () => openSettings('ai') },
  members: { icon: 'members', label: 'members.title', run: (ctx) => Features.openMembers(app, ctx?.anchor ?? null) },
  newTeamspace: { icon: 'teamspaceAdd', label: 'teamspace.new', run: () => Features.newTeamspace(app) },
  customizePage: { icon: 'customize', label: 'customize.title', enabled: hasPage, run: (ctx) => Features.openCustomize(app, currentPageId(), ctx?.anchor ?? root.querySelector('[data-command="pageMenu"]')) },
  suggestMode: { icon: 'suggest', label: 'suggest.mode', enabled: hasPage, checked: () => state.suggesting.has(currentPageId()), run: () => toggleSuggest(currentPageId()) },
  verifyPage: { icon: 'verified', label: 'verify.title', enabled: hasPage, run: (ctx) => menu(ctx?.anchor ?? root.querySelector('[data-command="pageMenu"]'), Features.verifyMenuItems(app, currentPageId()), { title: t('verify.title'), icon: 'verified' }) },
  print: { icon: 'print', label: 'action.print', key: 'Ctrl+Alt+P', enabled: hasPage, run: () => openPrint() },
  settings: { icon: 'gear', label: 'action.settings', key: 'Ctrl+,', run: () => openSettings() },
  settingsDatabase: { icon: 'database', label: 'settings.database', run: () => openSettings('database') },
  exit: { icon: 'exit', label: 'action.exit', run: () => requestExit() },
  // Edit
  undo: { icon: 'undo', label: 'action.undo', key: 'Ctrl+Z', enabled: () => state.ws?.canUndo(), run: () => undo() },
  redo: { icon: 'redo', label: 'action.redo', key: 'Ctrl+Y', enabled: () => state.ws?.canRedo(), run: () => redo() },
  cut: { icon: 'cut', label: 'action.cut', key: 'Ctrl+X', run: () => document.execCommand('cut') },
  copy: { icon: 'copy', label: 'action.copy', key: 'Ctrl+C', run: () => document.execCommand('copy') },
  paste: { icon: 'paste', label: 'action.paste', key: 'Ctrl+V', run: async () => { const text = await native.clipboardRead().catch(() => ''); if (focusedField()) document.execCommand('insertText', false, text); } },
  duplicateBlock: { icon: 'duplicate', label: 'action.duplicateBlock', key: 'Ctrl+D', enabled: hasPage, run: () => { const ed = editor(); const ids = ed?.selectedIds().length ? ed.selectedIds() : [ed?.currentFocus()?.blockId].filter(Boolean); if (ids.length) ed.duplicateBlocks(ids); } },
  deleteBlock: { icon: 'trash', label: 'action.deleteBlock', enabled: hasPage, run: () => { const ed = editor(); const ids = ed?.selectedIds().length ? ed.selectedIds() : [ed?.currentFocus()?.blockId].filter(Boolean); if (ids.length) ed.deleteBlocks(ids); } },
  selectAll: { icon: 'selectAll', label: 'action.selectAll', enabled: hasPage, run: () => { const ed = editor(); ed?.selectBlocks(ed.orderedBlockEls().filter((el) => !el.parentElement.closest('.block')).map((el) => el.dataset.id)); } },
  search: { icon: 'quickFind', label: 'action.search', key: 'Ctrl+P', run: () => openSearch() },
  findInPage: { icon: 'search', label: 'action.findInPage', key: 'Ctrl+F', enabled: hasPage, run: () => findInPage() },
  // Insert
  insertMenu: { icon: 'plus', label: 'action.insertMenu', enabled: hasPage, run: (ctx) => insertMenu(ctx?.anchor) },
  // Format
  bold: { icon: 'bold', label: 'action.bold', key: 'Ctrl+B', run: () => formatCommand('bold') },
  italic: { icon: 'italic', label: 'action.italic', key: 'Ctrl+I', run: () => formatCommand('italic') },
  underline: { icon: 'underline', label: 'action.underline', key: 'Ctrl+U', run: () => formatCommand('underline') },
  strike: { icon: 'strike', label: 'action.strike', key: 'Ctrl+Shift+S', run: () => formatCommand('strike') },
  inlineCode: { icon: 'blkCode', label: 'action.inlineCode', key: 'Ctrl+E', run: () => formatCommand('inlineCode') },
  link: { icon: 'link', label: 'action.link', key: 'Ctrl+K', run: () => formatCommand('link') },
  textColor: { icon: 'colorText', label: 'action.textColor', run: (ctx) => { const ed = editor(); const field = focusedField(); if (!ed) return; const ids = ed.selectedIds(); if (ids.length) Menus.openColorMenu(ed, ctx?.anchor ?? root.querySelector('[data-command="textColor"]'), (c) => ed.setColor(ids, c)); else if (field) { const range = document.getSelection()?.rangeCount ? document.getSelection().getRangeAt(0).cloneRange() : null; Menus.openColorMenu(ed, ctx?.anchor ?? root.querySelector('[data-command="textColor"]'), (c) => Menus.applyInlineColor(ed, field, c, range)); } else notify('info', t('notice.selectText')); } },
  clearFormat: { icon: 'clearFormat', label: 'action.clearFormat', run: () => formatCommand('clearFormat') },
  turnInto: { icon: 'turnInto', label: 'action.turnInto', enabled: hasPage, run: (ctx) => { const ed = editor(); const ids = ed?.selectedIds().length ? ed.selectedIds() : [ed?.currentFocus()?.blockId].filter(Boolean); if (ids.length) Menus.openTurnInto(ed, ids, ctx?.anchor ?? root.querySelector('[data-command="turnInto"]')); } },
  // Page
  pageIcon: { icon: 'iconAdd', label: 'action.pageIcon', enabled: hasPage, run: (ctx) => state.editor?.chooseIcon(ctx?.anchor ?? root.querySelector('.page-title')) },
  pageCover: { icon: 'coverAdd', label: 'action.pageCover', enabled: hasPage, run: (ctx) => state.editor?.chooseCover(ctx?.anchor ?? root.querySelector('.page-title')) },
  fullWidth: { icon: 'fullWidth', label: 'action.fullWidth', enabled: hasPage, checked: pageFlag('fullWidth'), run: togglePage('fullWidth', 'op.fullWidth') },
  smallText: { icon: 'smallText', label: 'action.smallText', enabled: hasPage, checked: pageFlag('smallText'), run: togglePage('smallText', 'op.smallText') },
  'font:default': { icon: 'fontDefault', label: 'action.fontDefault', enabled: hasPage, checked: () => (currentPage()?.font ?? 'default') === 'default', run: setFont('default') },
  'font:serif': { icon: 'fontSerif', label: 'action.fontSerif', enabled: hasPage, checked: () => currentPage()?.font === 'serif', run: setFont('serif') },
  'font:mono': { icon: 'fontMono', label: 'action.fontMono', enabled: hasPage, checked: () => currentPage()?.font === 'mono', run: setFont('mono') },
  lockPage: { icon: 'lockOn', label: 'action.lockPage', enabled: hasPage, checked: pageFlag('locked'), run: togglePage('locked', 'op.lock') },
  favorite: { icon: 'favorite', label: 'action.favorite', key: 'Ctrl+Shift+F', enabled: hasPage, checked: () => Boolean(currentPageId() && state.ws.isFavorite(currentPageId())), run: () => state.ws.toggleFavorite(currentPageId()) },
  duplicatePage: { icon: 'duplicatePage', label: 'action.duplicatePage', enabled: hasPage, run: () => duplicatePage(currentPageId()) },
  movePage: { icon: 'moveTo', label: 'action.movePage', enabled: hasPage, run: (ctx) => movePageDialog(currentPageId(), ctx?.anchor) },
  renamePage: { icon: 'edit', label: 'action.renamePage', enabled: hasPage, run: () => renamePage(currentPageId()) },
  copyLink: { icon: 'copyLink', label: 'action.copyLink', enabled: hasPage, run: () => copyPageLink(currentPageId()) },
  history: { icon: 'history', label: 'action.history', enabled: hasPage, run: () => openHistory() },
  comments: { icon: 'comment', label: 'action.comments', key: 'Ctrl+Shift+M', enabled: hasPage, checked: () => state.settings.showRightPanel && state.settings.rightTab === 'comments', run: () => showRightTab('comments') },
  backlinks: { icon: 'backlinks', label: 'action.backlinks', enabled: hasPage, run: () => showRightTab('backlinks') },
  pageInfo: { icon: 'info', label: 'action.pageInfo', enabled: hasPage, run: () => showRightTab('info') },
  deletePage: { icon: 'trashPage', label: 'action.deletePage', enabled: hasPage, run: () => deletePage(currentPageId()) },
  pageMenu: { icon: 'menu', label: 'action.pageMenu', enabled: hasPage, run: (ctx) => pageMenu(currentPageId(), ctx?.anchor ?? root.querySelector('[data-command="pageMenu"]')) },
  // Go
  back: { icon: 'chevronLeft', label: 'action.back', key: 'Ctrl+[', enabled: () => Boolean(activeTab()?.back.length), run: () => goBack() },
  forward: { icon: 'chevronRight', label: 'action.forward', key: 'Ctrl+]', enabled: () => Boolean(activeTab()?.forward.length), run: () => goForward() },
  closeTab: { icon: 'closeTab', label: 'action.closeTab', key: 'Ctrl+W', enabled: () => Boolean(activeTab()), run: () => closeTab() },
  nextTab: { icon: 'chevronRight', label: 'action.nextTab', key: 'Ctrl+Tab', run: () => cycleTab(1) },
  templates: { icon: 'templates', label: 'action.templates', run: () => openTemplates() },
  trash: { icon: 'trashPage', label: 'action.trash', run: () => openTrash() },
  recentPages: { icon: 'recent', label: 'action.recentPages', run: (ctx) => recentPagesMenu(ctx?.anchor) },
  // View
  startPage: { icon: 'home', label: 'action.startPage', key: 'Alt+Home', run: () => showStartPage(true) },
  leftPanel: { icon: 'panelLeft', label: 'action.leftPanel', key: 'Ctrl+\\', checked: () => state.settings.showLeftPanel, run: () => (isNarrow() ? toggleDrawer() : updateSettings({ showLeftPanel: !state.settings.showLeftPanel })) },
  bottomPanel: { icon: 'panelBottom', label: 'action.bottomPanel', key: 'Ctrl+Alt+J', checked: () => state.settings.showBottomPanel, run: () => updateSettings({ showBottomPanel: !state.settings.showBottomPanel }) },
  rightPanel: { icon: 'panelRight', label: 'action.rightPanel', key: 'Ctrl+Alt+\\', checked: () => state.settings.showRightPanel, run: () => updateSettings({ showRightPanel: !state.settings.showRightPanel }) },
  outline: { icon: 'outline', label: 'action.outline', enabled: hasPage, checked: () => state.settings.showRightPanel && state.settings.rightTab === 'outline', run: () => showRightTab('outline') },
  statusBar: { icon: 'statusBar', label: 'action.statusBar', checked: () => state.settings.showStatusBar, run: () => updateSettings({ showStatusBar: !state.settings.showStatusBar }) },
  zoomIn: { icon: 'zoomIn', label: 'action.zoomIn', key: 'Ctrl+=', run: () => setZoom(zoomStep(state.settings.zoom, 1)) },
  zoomOut: { icon: 'zoomOut', label: 'action.zoomOut', key: 'Ctrl+-', run: () => setZoom(zoomStep(state.settings.zoom, -1)) },
  zoomReset: { icon: 'zoomReset', label: 'action.zoomReset', key: 'Ctrl+0', run: () => setZoom(100) },
  fullscreen: { icon: 'fullscreen', label: 'action.fullscreen', key: 'F11', enabled: () => desktop, run: async () => { if (desktop) appWindow.setFullscreen(!(await appWindow.isFullscreen())); } },
  theme: { icon: 'palette', label: 'action.theme', key: 'Ctrl+Shift+L', run: () => toggleTheme() },
  themeRandom: { icon: 'dice', label: 'action.themeRandom', run: () => updateSettings({ theme: randomThemeId(state.settings.theme) }) },
  themeMenu: { icon: 'chevronDown', label: 'action.themeChoose', run: (ctx) => themeDropdown(ctx?.anchor ?? root.querySelector('[data-command="themeMenu"]')) },
  language: { icon: 'globe', label: 'action.language', key: 'Ctrl+Shift+K', run: () => updateSettings({ language: lang() === 'ko' ? 'en' : 'ko' }) },
  shuffleBackground: { icon: 'dice', label: 'action.shuffleBackground', run: () => shuffleBackground() },
  backgroundImage: { icon: 'imageBg', label: 'action.backgroundImage', run: () => chooseBackground() },
  // Help
  welcome: { icon: 'sparkles', label: 'action.welcome', run: () => openWelcome() },
  tutorial: { icon: 'tutorial', label: 'action.tutorial', key: 'F11', run: () => startTutorial() },
  tutorialDoc: { icon: 'tutorialDoc', label: 'action.tutorialDoc', run: () => openDocWindow('tutorial') },
  userGuide: { icon: 'userGuide', label: 'action.userGuide', key: 'F1', run: () => openDocWindow('guide') },
  shortcuts: { icon: 'keyboard', label: 'action.shortcuts', key: 'Ctrl+/', run: () => popups.open('shortcuts', {}) },
  about: { icon: 'info', label: 'action.about', run: () => popups.open('about', {}) },
};
commands.fullscreen.key = '';
// Block insert commands (Insert menu and the toolbar).
for (const [type, def] of Object.entries(BLOCK_TYPES)) {
  commands[`insert:${type}`] = { icon: def.icon, label: `block.${type}`, labelText: () => (lang() === 'ko' ? def.ko : def.en), enabled: hasPage, run: () => insertBlock(type) };
}

const commandLabel = (id) => commands[id]?.labelText?.() ?? t(commands[id]?.label ?? id);
const commandEnabled = (id) => !commands[id]?.enabled || Boolean(commands[id].enabled());
function commandTip(id) {
  const command = commands[id];
  if (!command) return id;
  return command.key ? `${commandLabel(id)} (${keyLabel(command.key)})` : commandLabel(id);
}

async function run(id, context = {}) {
  const command = commands[id];
  if (!command || !commandEnabled(id)) return undefined;
  try { return await command.run(context); } catch (error) { return showError('error.command', error, id); }
}

function undo() {
  const step = state.ws.undo();
  if (step) notify('info', t('notice.undone', { what: t(step.label, null, step.label) }));
}

function redo() {
  const step = state.ws.redo();
  if (step) notify('info', t('notice.redone', { what: t(step.label, null, step.label) }));
}

function insertMenu(anchor) {
  const groups = ['basic', 'media', 'database', 'advanced'];
  const items = groups.map((group) => ({ label: t(`editor.slash.${group}`), icon: { basic: 'blkText', media: 'blkImage', database: 'dbTable', advanced: 'blkColumns2' }[group], children: Object.entries(BLOCK_TYPES).filter(([, def]) => def.group === group).map(([type, def]) => ({ label: lang() === 'ko' ? def.ko : def.en, icon: def.icon, run: () => insertBlock(type) })) }));
  return menu(anchor ?? root.querySelector('[data-command="insertMenu"]'), items, { title: t('action.insertMenu'), icon: 'plus' });
}

function recentPagesMenu(anchor) {
  const ws = state.ws;
  const pages = ws.data.recent.map((id) => ws.page(id)).filter((p) => p && !ws.isDeleted(p.id)).slice(0, 15);
  if (!pages.length) { notify('info', t('start.noRecent')); return undefined; }
  return menu(anchor ?? root.querySelector('#sidebar'), pages.map((page) => ({ label: `${titleOf(page.id)} · ${timeAgo(page.updatedAt, lang())}`, icon: page.database ? 'dbTable' : 'blkPage', run: () => openPage(page.id) })), { title: t('action.recentPages'), icon: 'recent' });
}

function showRightTab(tab) {
  updateSettings({ showRightPanel: true, rightTab: tab });
}

function setZoom(value) {
  updateSettings({ zoom: Math.max(ZOOM.min, Math.min(ZOOM.max, value)) });
  notify('info', t('notice.zoom', { value: state.settings.zoom }));
}

/** The theme dropdown: a list under its button in the window (not a popup window). */
function themeDropdown(anchor) {
  const L = lang();
  const current = state.settings.theme;
  const item = (theme) => `<button class="pop-item theme-item ${theme.id === current ? 'active' : ''}" data-theme-pick="${theme.id}" title="${esc(theme.name[L])}"><span class="theme-chip" style="background:${theme.swatch[0]};border-color:${theme.swatch[2]}"><i style="background:${theme.swatch[1]}"></i><i style="background:${theme.swatch[2]}"></i></span><span class="pop-label">${esc(theme.name[L])}</span>${theme.id === current ? icon('check') : ''}</button>`;
  // Light and dark side by side, each one column top to bottom. No scrolling: the rows shrink so the
  // whole list fits the window height, and the columns are as wide as their longest name.
  const column = (glyph, key, list, cls) => `<div class="theme-column ${cls}"><div class="pop-section">${icon(glyph)} ${esc(t(key))}</div><div class="theme-list">${list.map(item).join('')}</div></div>`;
  const rows = Math.max(LIGHT_THEMES.length, DARK_THEMES.length);
  const chrome = 112; // section titles, footer, padding and the gap to the window edges
  const rowHeight = Math.max(14, Math.min(28, Math.floor((window.innerHeight - chrome) / rows)));
  const pop = openPopover({
    anchor, className: 'theme-dropdown', navigable: true,
    html: `<div class="theme-columns" style="--theme-row:${rowHeight}px">${column('sun', 'start.themeLight', LIGHT_THEMES, 'light')}${column('moon', 'start.themeDark', DARK_THEMES, 'dark')}</div>
      <div class="pop-foot theme-foot"><button class="button small" data-theme-pick="system">${icon('globe')}<span>${esc(t('theme.system'))}</span></button><button class="button small" data-theme-pick="random">${icon('dice')}<span>${esc(t('action.themeRandom'))}</span></button><span class="grow"></span><button class="button small" data-theme-pick="settings">${icon('gear')}<span>${esc(t('start.themeSettings'))}</span></button></div>`,
    onClick: (target, e, pop) => {
      const id = target.dataset.themePick;
      if (!id) return;
      pop.close();
      if (id === 'settings') openSettings('appearance');
      else if (id === 'random') updateSettings({ theme: randomThemeId(state.settings.theme) });
      else updateSettings({ theme: id });
    },
  });
  // Below the button when it fits there, otherwise as high as needed: never past the window edges.
  const el = pop?.el;
  if (el) {
    const r = el.getBoundingClientRect();
    if (r.bottom > window.innerHeight - 6) el.style.top = `${Math.max(6, window.innerHeight - 6 - r.height)}px`;
    if (r.right > window.innerWidth - 6) el.style.left = `${Math.max(6, window.innerWidth - 6 - r.width)}px`;
  }
}

function toggleTheme() {
  const current = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme);
  updateSettings({ theme: current.dark ? 'light' : 'dark' });
}

/** Ctrl+F: highlights matches in the page (the browser's own search marks). */
function findInPage() {
  const ed = editor();
  if (!ed) return;
  const box = document.createElement('div');
  box.className = 'find-bar';
  box.innerHTML = `${icon('search')}<input type="search" placeholder="${esc(t('find.placeholder'))}" /><span class="find-count"></span><button class="icon-button" data-find="prev" title="${esc(t('find.prev'))}">${icon('chevronUp')}</button><button class="icon-button" data-find="next" title="${esc(t('find.next'))}">${icon('chevronDown')}</button><button class="icon-button x-close" data-find="close" title="${esc(t('common.close'))}">${icon('close')}</button>`;
  root.querySelector('.find-bar')?.remove();
  root.querySelector('#center-body').append(box);
  const input = box.querySelector('input');
  let hits = [];
  let index = -1;
  const clear = () => { for (const mark of ed.host.querySelectorAll('mark.find-hit')) mark.replaceWith(...mark.childNodes); ed.host.normalize(); };
  const search = () => {
    clear();
    hits = [];
    const q = input.value.trim().toLowerCase();
    if (q) {
      const walker = document.createTreeWalker(ed.host.querySelector('.page-frame') ?? ed.host, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) if (walker.currentNode.data.toLowerCase().includes(q) && !walker.currentNode.parentElement.closest('textarea, .db-host')) nodes.push(walker.currentNode);
      for (const node of nodes) {
        let at = node.data.toLowerCase().indexOf(q);
        let current = node;
        while (at >= 0) {
          const range = document.createRange();
          range.setStart(current, at);
          range.setEnd(current, at + q.length);
          const mark = document.createElement('mark');
          mark.className = 'find-hit';
          range.surroundContents(mark);
          hits.push(mark);
          current = mark.nextSibling;
          if (!current || current.nodeType !== 3) break;
          at = current.data.toLowerCase().indexOf(q);
        }
      }
    }
    index = hits.length ? 0 : -1;
    show();
  };
  const show = () => {
    for (const hit of hits) hit.classList.remove('current');
    box.querySelector('.find-count').textContent = hits.length ? `${index + 1} / ${hits.length}` : input.value ? t('find.none') : '';
    if (index >= 0) { hits[index].classList.add('current'); hits[index].scrollIntoView({ block: 'center' }); }
  };
  const close = () => { clear(); box.remove(); };
  input.addEventListener('input', search);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (hits.length) { index = (index + (e.shiftKey ? -1 : 1) + hits.length) % hits.length; show(); } } if (e.key === 'Escape') { e.preventDefault(); close(); } });
  box.addEventListener('click', (e) => { const b = e.target.closest('[data-find]'); if (!b) return; if (b.dataset.find === 'close') close(); else if (hits.length) { index = (index + (b.dataset.find === 'prev' ? -1 : 1) + hits.length) % hits.length; show(); } });
  input.focus();
}

// ───────────────────────── menus and toolbar

const sub = (key, items, glyph) => ({ sub: key, items, icon: glyph });
const MENUS = {
  file: ['newPage', 'newSubPage', 'newDatabase', 'newTeamspace', '-', 'openWorkspace', 'switchWorkspace', 'newWorkspace', 'saveNow', 'saveWorkspaceAs', '-', 'import', 'importEml', 'export', 'exportAll', 'saveAsTemplate', '-', 'share', 'publish', 'sendMail', '-', 'print', '-', 'members', 'aiSettings', 'settings', '-', 'exit'],
  edit: ['undo', 'redo', '-', 'cut', 'copy', 'paste', '-', 'duplicateBlock', 'deleteBlock', 'selectAll', '-', 'search', 'findInPage'],
  insert: [sub('basic', ['insert:text', 'insert:h1', 'insert:h2', 'insert:h3', 'insert:todo', 'insert:bulleted', 'insert:numbered', 'insert:toggle', 'insert:quote', 'insert:callout', 'insert:divider', 'insert:table', 'insert:page', 'insert:link'], 'blkText'),
    sub('media', ['insert:image', 'insert:video', 'insert:audio', 'insert:file', 'insert:code', 'insert:bookmark', 'insert:embed'], 'blkImage'),
    sub('database', ['insert:dbTable', 'insert:dbBoard', 'insert:dbList', 'insert:dbGallery', 'insert:dbCalendar', 'insert:dbTimeline', 'insert:dbChart', 'insert:linkedDb', 'insert:fullDb'], 'dbTable'),
    sub('advanced', ['insert:toc', 'insert:equation', 'insert:columns2', 'insert:columns3', 'insert:columns4', 'insert:breadcrumb', 'insert:button', 'insert:synced', 'insert:ai', 'insert:toggleH1', 'insert:toggleH2', 'insert:toggleH3'], 'blkColumns2')],
  format: ['bold', 'italic', 'underline', 'strike', 'inlineCode', 'link', '-', 'textColor', 'turnInto', 'clearFormat'],
  page: ['pageIcon', 'pageCover', '-', 'fullWidth', 'smallText', sub('font', ['font:default', 'font:serif', 'font:mono'], 'fontDefault'), 'lockPage', 'customizePage', '-', 'favorite', 'renamePage', 'duplicatePage', 'movePage', 'copyLink', '-', 'share', 'publish', 'verifyPage', 'suggestMode', '-', 'askAi', 'askWorkspace', '-', 'history', 'comments', 'backlinks', 'pageInfo', '-', 'deletePage'],
  view: ['startPage', 'inbox', 'calendar', '-', 'leftPanel', 'bottomPanel', 'rightPanel', 'outline', 'statusBar', '-', 'back', 'forward', 'closeTab', '-', 'zoomIn', 'zoomOut', 'zoomReset', 'fullscreen', '-', 'theme', 'themeRandom', 'language', '-', 'templates', 'trash', 'recentPages'],
  help: ['welcome', 'tutorial', 'tutorialDoc', 'userGuide', 'shortcuts', '-', 'settings', 'about'],
};
const MENU_ICONS = { file: 'file', edit: 'edit', insert: 'plus', format: 'colorText', page: 'blkPage', view: 'eye', help: 'question' };

function menuItemsOf(ids) {
  return ids.map((id) => {
    if (id === '-') return { separator: true };
    if (typeof id === 'object') return { label: t(`menu.sub.${id.sub}`), icon: id.icon, children: menuItemsOf(id.items) };
    const command = commands[id];
    if (!command) return null;
    return { label: commandLabel(id), icon: command.icon, shortcut: command.key ?? '', disabled: !commandEnabled(id), checked: command.checked?.(), run: () => run(id), flag: id === 'language' ? (lang() === 'ko' ? 'en' : 'ko') : undefined };
  }).filter(Boolean);
}

function openMenubarMenu(name) {
  const element = root.querySelector(`[data-menu="${name}"]`);
  if (!element) return;
  menu(element, menuItemsOf(MENUS[name]), { title: t(`menu.${name}`), icon: MENU_ICONS[name], name });
}

const TOOLBAR = [
  ['newPage', 'exportSplit', 'print'],
  ['undo', 'redo'],
  ['search', 'templates'],
  ['insert:text', 'insert:h1', 'insert:h2', 'insert:todo', 'insert:bulleted', 'insert:numbered', 'insert:code', 'insert:image', 'insert:dbTable', 'insertMenu'],
  ['bold', 'italic', 'underline', 'strike', 'inlineCode', 'link', 'textColor'],
  ['favorite', 'comments'],
];
const TOOLBAR_RIGHT = ['tutorial', 'themeSplit', 'language', 'settings', 'about'];

// ───────────────────────── rendering

let sidebar = null;

function renderShell() {
  root.innerHTML = `
    <div class="app-bg" aria-hidden="true"><canvas class="anim-bg"></canvas><div class="image-bg"></div></div>
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <aside id="sidebar" class="side-panel" aria-label="${esc(t('sidebar.title'))}"></aside>
      <div class="splitter vertical panel-split" data-split="left" title="${esc(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <section id="center">
        <div id="tabs"></div>
        <div id="topbar"></div>
        <div id="center-body">
          <div id="page-host"></div>
          <div id="start-page" hidden></div>
          <div id="peek" hidden></div>
          <div id="calendar-view" hidden></div>
          <button class="drawer-shade" data-drawer-close aria-label="${esc(t('sidebar.collapse'))}"></button>
          <button class="drawer-button" data-drawer-open title="${esc(t('sidebar.title'))}">${icon('sidebar')}</button>
        </div>
        <div class="splitter horizontal bottom-split" data-split="bottom" title="${esc(t('tip.panelSplitter'))}" role="separator" aria-orientation="horizontal"></div>
        <section id="bottom-panel" aria-label="${esc(t('bottom.title'))}"></section>
      </section>
      <div class="splitter vertical panel-split" data-split="right" title="${esc(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <aside id="right-panel" class="side-panel" aria-label="${esc(t('right.title'))}"></aside>
    </main>
    <footer id="statusbar" role="status"></footer>
    ${desktop ? `<div class="resize-grip" data-resize-grip title="${esc(t('tip.resize'))}" role="separator">${icon('grip')}</div>` : `<div class="resize-grip static" aria-hidden="true">${icon('grip')}</div>`}
    <div id="tutorial-layer"></div>`;
  sidebar = new Sidebar(app, root.querySelector('#sidebar'));
}

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  const onStart = state.showStart;
  // Home sits right after the version, inside the brand.
  const home = `<button class="menubar-item menubar-home ${onStart ? 'current' : ''}" data-home title="${esc(t('tip.home'))}" aria-pressed="${onStart}">${icon('home')}<span>${esc(t('menu.home'))}</span></button>`;
  const page = currentPage();
  const brand = `<div class="app-brand" data-window-drag title="${esc(`MyConcept v${VERSION}`)}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyConcept</span><span class="app-brand-version" data-window-drag>v${esc(VERSION)}</span>${home}</div>`;
  // The workspace name follows the menus (File … Help sit right after Home).
  const project = `<span class="app-brand-project ${page ? '' : 'empty'} ${state.save.state === 'dirty' || state.save.state === 'saving' ? 'dirty' : ''}" data-window-drag title="${esc(state.wsPath ?? '')}"><span class="app-brand-project-name" data-window-drag>${esc(state.ws?.data.name ?? '')}</span><span class="app-brand-dirty" data-window-drag>●</span></span>`;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${esc(t(key))}" aria-label="${esc(t(key))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : '';
  // Fold / unfold the left, bottom and right panels: just left of the window buttons.
  const panes = `<div class="pane-toggles">${['leftPanel', 'bottomPanel', 'rightPanel'].map((id) => `<button class="window-button pane-toggle ${commands[id].checked() ? 'on' : ''}" data-command="${id}" title="${esc(commandTip(id))}" aria-pressed="${commands[id].checked()}">${icon({ leftPanel: commands[id].checked() ? 'paneLeftHide' : 'paneLeftShow', bottomPanel: commands[id].checked() ? 'paneBottomHide' : 'paneBottomShow', rightPanel: commands[id].checked() ? 'paneRightHide' : 'paneRightShow' }[id])}</button>`).join('')}</div>`;
  menubar.innerHTML = brand + Object.keys(MENUS).map((name) => `<button class="menubar-item ${state.openMenu === name ? 'open' : ''}" data-menu="${name}" role="menuitem" aria-haspopup="true" title="${esc(t(`menu.${name}`))}">${icon(MENU_ICONS[name])}<span>${esc(t(`menu.${name}`))}</span></button>`).join('') + `${project}<div class="menubar-drag" data-window-drag></div>${panes}${controls}`;
}

let toolbarLanguage = null;

function renderToolbar() {
  const toolbar = root.querySelector('#toolbar');
  toolbarLanguage = getLanguage();
  const plain = (id, extra = '') => {
    const command = commands[id];
    const glyph = id === 'language' ? switchFlag(getLanguage()) : icon(command.icon);
    return `<button class="tool-button ${extra}" data-command="${id}" title="${esc(commandTip(id))}" aria-label="${esc(commandLabel(id))}">${glyph}</button>`;
  };
  const button = (id) => {
    if (id === 'exportSplit') return `<span class="split-button">${plain('export')}<button class="tool-button split-arrow" data-command="exportMenu" title="${esc(commandTip('exportMenu'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    if (id === 'themeSplit') return `<span class="split-button">${plain('theme')}<button class="tool-button split-arrow" data-command="themeMenu" title="${esc(commandTip('themeMenu'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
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
  for (const element of root.querySelectorAll('#toolbar [data-command]')) {
    const id = element.dataset.command;
    element.disabled = !commandEnabled(id);
    element.title = commandTip(id);
    const checked = commands[id]?.checked?.();
    element.classList.toggle('active', Boolean(checked));
    if (checked !== undefined) element.setAttribute('aria-pressed', String(Boolean(checked)));
  }
  const fav = root.querySelector('#toolbar [data-command="favorite"]');
  if (fav) fav.innerHTML = icon(commands.favorite.checked() ? 'favoriteOn' : 'favorite');
}

/** The window can never be so narrow that toolbar buttons or menus are hidden. */
function updateMinimumWidth() {
  const left = root.querySelector('.toolbar-left');
  const right = root.querySelector('.toolbar-right');
  if (!left || !right) return;
  requestAnimationFrame(() => {
    const toolbar = root.querySelector('#toolbar');
    const style = getComputedStyle(toolbar);
    const zoom = state.settings.zoom / 100;
    const menus = [...root.querySelectorAll('.app-brand, .menubar-item, .window-controls')].reduce((sum, el) => sum + el.offsetWidth + 2, 48);
    const width = Math.ceil(Math.max(menus, left.scrollWidth + right.scrollWidth + 24 + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 2) * zoom);
    if (Math.abs(width - state.minWidth) < 1) return;
    state.minWidth = width;
    document.documentElement.style.setProperty('--min-width', `${width}px`);
    native.setMinimumSize(width, 600).catch(() => {});
  });
}

function renderTabs() {
  const host = root.querySelector('#tabs');
  if (!host) return;
  const scroll = host.querySelector('.tab-strip')?.scrollLeft ?? 0;
  host.hidden = !state.tabs.length;
  host.innerHTML = `<div class="tab-strip"><div class="tab-list" role="tablist">
    ${state.tabs.map((tab) => { const page = state.ws.page(tab.pageId); return `<div class="tab ${tab.id === state.active && !state.showStart ? 'active' : ''}" role="tab" data-tab="${tab.id}" title="${esc(page ? titleOf(page.id) : '')}">${pageIconHtml(page, { ws: state.ws }, 'tab-icon')}<span class="tab-name">${esc(page ? titleOf(page.id) : t('editor.deletedPage'))}</span><button class="tab-close" data-tab-close="${tab.id}" title="${esc(t('action.closeTab'))}">${icon('close')}</button></div>`; }).join('')}
  </div></div>
  <button class="tab-add" data-command="newPage" title="${esc(commandTip('newPage'))}">${icon('plus')}</button>
  <span class="tab-nav"><button class="tab-scroll" data-tab-scroll="-1" title="${esc(t('tabs.left'))}" aria-label="${esc(t('tabs.left'))}">${icon('chevronLeft')}</button><button class="tab-scroll" data-tab-scroll="1" title="${esc(t('tabs.right'))}" aria-label="${esc(t('tabs.right'))}">${icon('chevronRight')}</button></span>`;
  const strip = host.querySelector('.tab-strip');
  strip.scrollLeft = scroll;
  strip.addEventListener('scroll', () => updateTabScroll(host), { passive: true });
  host.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  updateTabScroll(host);
}

/** The < > buttons at the right of the tab bar: enabled while there are hidden tabs that way. */
function updateTabScroll(host = root.querySelector('#tabs')) {
  const strip = host?.querySelector('.tab-strip');
  if (!strip) return;
  const max = strip.scrollWidth - strip.clientWidth;
  host.classList.toggle('overflow', max > 1);
  const [left, right] = host.querySelectorAll('[data-tab-scroll]');
  if (left) left.disabled = strip.scrollLeft <= 1;
  if (right) right.disabled = strip.scrollLeft >= max - 1;
}

/** Scrolls the tab bar so the next hidden tab that way comes fully into view. */
function scrollTabs(direction) {
  const strip = root.querySelector('#tabs .tab-strip');
  if (!strip) return;
  const box = strip.getBoundingClientRect();
  const tabs = [...strip.querySelectorAll('.tab')];
  const target = direction > 0
    ? tabs.find((tab) => tab.getBoundingClientRect().right > box.right + 1)
    : tabs.reverse().find((tab) => tab.getBoundingClientRect().left < box.left - 1);
  if (!target) return;
  const r = target.getBoundingClientRect();
  strip.scrollLeft += direction > 0 ? r.right - box.right : r.left - box.left;
  updateTabScroll();
}

function renderTopbar() {
  const bar = root.querySelector('#topbar');
  if (!bar) return;
  const page = currentPage();
  bar.hidden = !page;
  if (!page) { bar.innerHTML = ''; return; }
  const ws = state.ws;
  const path = ws.path(page.id);
  const tab = activeTab();
  const fav = ws.isFavorite(page.id);
  const editedBy = ws.memberName(page.updatedBy);
  bar.innerHTML = `
    <button class="icon-button" data-command="back" ${tab?.back.length ? '' : 'disabled'} title="${esc(commandTip('back'))}">${icon('chevronLeft')}</button>
    <button class="icon-button" data-command="forward" ${tab?.forward.length ? '' : 'disabled'} title="${esc(commandTip('forward'))}">${icon('chevronRight')}</button>
    <nav class="crumbs">${path.map((p, i) => `${i ? '<span class="crumb-sep">/</span>' : ''}<button class="crumb ${i === path.length - 1 ? 'current' : ''}" data-open="${p.id}" title="${esc(titleOf(p.id))}">${pageIconHtml(p, { ws }, 'crumb-icon')}<span>${esc(titleOf(p.id))}</span></button>`).join('')}</nav>
    <span class="grow"></span>${presenceHtml()}
    ${page.locked ? `<span class="topbar-badge">${icon('lockOn')}<span>${esc(t('page.locked'))}</span></span>` : ''}
    <span class="topbar-edited" title="${esc(formatDate(page.updatedAt, { language: lang() }))}">${esc(t('page.edited', { when: timeAgo(page.updatedAt, lang()) }))}${editedBy ? ` · ${esc(editedBy)}` : ''}</span>
    ${Features.verifiedBadge(app, page)}
    ${app.suggestMode(page.id) ? `<button class="topbar-badge suggesting" data-command="suggestMode" title="${esc(t('suggest.offTip'))}">${icon('suggest')}<span>${esc(t('suggest.badge'))}</span></button>` : ''}
    ${Collab.canEdit(ws, page.id) || page.locked ? '' : `<span class="topbar-badge readonly" title="${esc(t('share.readOnlyTip'))}">${icon('eye')}<span>${esc(t(`share.level.${Collab.accessOf(ws, page.id)}`))}</span></span>`}
    <button class="button small topbar-share" data-command="share" title="${esc(commandTip('share'))}">${icon('share')}<span>${esc(t('share.button'))}</span>${page.publish?.on ? `<span class="dot-on" title="${esc(t('publish.isOn'))}"></span>` : ''}</button>
    <button class="icon-button" data-command="askAi" title="${esc(commandTip('askAi'))}">${icon('aiSparkle')}</button>
    <button class="icon-button" data-command="comments" title="${esc(commandTip('comments'))}">${icon('comment')}</button>
    <button class="icon-button" data-command="history" title="${esc(commandTip('history'))}">${icon('history')}</button>
    <button class="icon-button ${fav ? 'active' : ''}" data-command="favorite" title="${esc(commandTip('favorite'))}">${icon(fav ? 'favoriteOn' : 'favorite')}</button>
    <button class="icon-button" data-command="pageMenu" title="${esc(commandTip('pageMenu'))}">${icon('menu')}</button>`;
}

function renderRight() {
  const panel = root.querySelector('#right-panel');
  if (!panel) return;
  if (!state.settings.showRightPanel) { panel.innerHTML = panelRail('right'); return; }
  const tabs = [['outline', 'outline'], ['comments', 'comment'], ['backlinks', 'backlinks'], ['info', 'info']];
  const page = currentPage();
  const tab = state.settings.rightTab;
  let body = `<p class="panel-hint">${icon('info')}<span>${esc(t('right.noPage'))}</span></p>`;
  if (page) {
    if (tab === 'outline') {
      const items = headings(page.blocks);
      body = items.length ? `<nav class="outline-list">${items.map((h) => `<button class="outline-row level-${h.level}" data-outline="${h.id}" title="${esc(h.text)}">${esc(h.text || t('editor.ph.h1'))}</button>`).join('')}</nav>` : `<p class="panel-hint">${icon('info')}<span>${esc(t('right.noHeadings'))}</span></p>`;
    } else if (tab === 'comments') {
      const threads = page.comments ?? [];
      body = threads.length ? `<div class="right-comments">${threads.map((c) => { const author = state.ws.member(c.author); const block = c.blockId ? findBlock(page.blocks, c.blockId)?.block : null; return `<button class="right-comment ${c.resolved ? 'resolved' : ''}" data-comment-block="${c.blockId ?? ''}"><span class="avatar" style="background:${esc(author?.color ?? '#999')}">${esc((author?.name ?? '?').slice(0, 1).toUpperCase())}</span><span class="rc-body"><b>${esc(author?.name ?? '?')}</b> <small>${esc(timeAgo(c.at, lang()))}${c.resolved ? ` · ${esc(t('editor.comment.resolved'))}` : ''}</small><span class="rc-text">${esc(plainText(c.text))}</span>${block ? `<small class="rc-where">${esc(plainText(block.text).slice(0, 60) || t(`block.${block.type}`, null, block.type))}</small>` : `<small class="rc-where">${esc(t('right.pageComment'))}</small>`}${(c.replies ?? []).length ? `<small>${esc(t('right.replies', { count: c.replies.length }))}</small>` : ''}</span></button>`; }).join('')}</div>` : `<p class="panel-hint">${icon('info')}<span>${esc(t('right.noComments'))}</span></p>`;
    } else if (tab === 'backlinks') {
      const links = state.ws.backlinks(page.id);
      body = links.length ? `<div class="right-links">${links.map(({ page: p, text }) => `<button class="right-link" data-open="${p.id}">${pageIconHtml(p, { ws: state.ws }, 'rl-icon')}<span><b>${esc(titleOf(p.id))}</b><small>${esc(text.slice(0, 90))}</small></span></button>`).join('')}</div>` : `<p class="panel-hint">${icon('info')}<span>${esc(t('right.noBacklinks'))}</span></p>`;
    } else {
      const stats = state.ws.stats(page.id);
      const row = (glyph, label, value) => `<div class="info-row">${icon(glyph)}<span class="info-label">${esc(label)}</span><span class="info-value">${esc(value)}</span></div>`;
      body = `<div class="info-list">
        ${row('wordCount', t('right.words'), String(countWords(stats.text)))}
        ${row('textBox', t('right.characters'), String(stats.characters))}
        ${row('blkText', t('right.blocks'), String(stats.blocks))}
        ${row('propCreatedTime', t('right.created'), formatDate(page.createdAt, { language: lang() }))}
        ${row('propCreatedBy', t('right.createdBy'), state.ws.memberName(page.createdBy) || '—')}
        ${row('propEditedTime', t('right.edited'), formatDate(page.updatedAt, { language: lang() }))}
        ${row('propEditedBy', t('right.editedBy'), state.ws.memberName(page.updatedBy) || '—')}
        ${row('history', t('right.versions'), String(state.ws.historyOf(page.id).length))}
        ${row('blkPage', t('right.subpages'), String(state.ws.childPages(page.id).length))}
        ${row('propId', 'ID', page.id)}
      </div>${Features.analyticsHtml(app, page.id)}`;
    }
  }
  panel.innerHTML = `${panelHeader('right')}
    <div class="editor-tabs right-tabs" role="tablist">${tabs.map(([id, glyph]) => `<button class="editor-tab ${tab === id ? 'active' : ''}" data-right-tab="${id}" role="tab" title="${esc(t(`right.${id}`))}">${icon(glyph)}<span>${esc(t(`right.${id}`))}</span></button>`).join('')}</div>
    <div class="right-body">${body}</div>`;
}

/** Every panel: an icon, a title and a fold button (an icon of the panel, not < >). */
const PANELS = {
  left: { glyph: 'sidebar', title: 'sidebar.title', command: 'leftPanel', hide: 'paneLeftHide', show: 'paneLeftShow' },
  right: { glyph: 'panelRight', title: 'right.title', command: 'rightPanel', hide: 'paneRightHide', show: 'paneRightShow' },
  bottom: { glyph: 'panelBottom', title: 'bottom.title', command: 'bottomPanel', hide: 'paneBottomHide', show: 'paneBottomShow' },
};

function panelHeader(side, extra = '') {
  const p = PANELS[side];
  return `<div class="panel-header pane-head pane-head-${side}">${icon(p.glyph)}<span class="pane-title">${esc(t(p.title))}</span>${extra}<span class="grow"></span><button class="icon-button pane-fold" data-command="${p.command}" title="${esc(t('panel.collapse'))} (${esc(keyLabel(commands[p.command].key))})" aria-label="${esc(t('panel.collapse'))}">${icon(p.hide)}</button></div>`;
}

/** A folded panel: a strip with the unfold button, the panel's icon and its title (vertical at the sides). */
function panelRail(side) {
  const p = PANELS[side];
  return `<div class="pane-rail pane-rail-${side}" data-command="${p.command}" title="${esc(t('panel.expand'))}: ${esc(t(p.title))}"><button class="icon-button pane-fold" data-command="${p.command}" aria-label="${esc(t('panel.expand'))}">${icon(p.show)}</button><span class="pane-rail-icon">${icon(p.glyph)}</span><span class="pane-rail-title">${esc(t(p.title))}</span></div>`;
}

/** The bottom panel: recent activity across the workspace, the inbox, and the undo history. */
function renderBottom() {
  const panel = root.querySelector('#bottom-panel');
  if (!panel) return;
  const ws = state.ws;
  const tab = state.settings.bottomTab;
  const tabs = [['activity', 'activity'], ['inbox', 'inbox'], ['history', 'history']];
  const p = PANELS.bottom;
  const open = state.settings.showBottomPanel;
  // The bottom panel has no icon or title of its own: only its tabs, and the fold button at the right end.
  const tabsHtml = `<div class="bottom-tabs" role="tablist">${tabs.map(([id, glyph]) => `<button class="editor-tab ${open && tab === id ? 'active' : ''}" data-bottom-tab="${id}" role="tab" title="${esc(t(`bottom.${id}`))}">${icon(glyph)}<span>${esc(t(`bottom.${id}`))}</span></button>`).join('')}</div>`;
  const foldKey = open ? 'panel.collapse' : 'panel.expand';
  const head = `<div class="panel-header pane-head pane-head-bottom ${open ? '' : 'pane-rail pane-rail-bottom'}">${tabsHtml}<span class="grow"></span><button class="icon-button pane-fold" data-command="${p.command}" title="${esc(t(foldKey))} (${esc(keyLabel(commands[p.command].key))})" aria-label="${esc(t(foldKey))}">${icon(open ? p.hide : p.show)}</button></div>`;
  if (!open) { panel.innerHTML = head; return; }
  const hint = (key) => `<p class="panel-hint">${icon('info')}<span>${esc(t(key))}</span></p>`;
  let body = '';
  if (tab === 'activity') {
    const pages = Object.values(ws.pages).filter((p) => !ws.isDeleted(p.id) && !p.isTemplate).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 40);
    body = pages.length ? `<div class="bottom-list">${pages.map((p) => `<button class="bottom-row" data-open="${p.id}" title="${esc(titleOf(p.id))}">${pageIconHtml(p, { ws }, 'rl-icon')}<b>${esc(titleOf(p.id))}</b><span class="bottom-path">${esc(ws.path(p.id).slice(0, -1).map((x) => titleOf(x.id)).join(' / '))}</span><span class="grow"></span><small>${esc(ws.memberName(p.updatedBy) || '')}</small><small>${esc(timeAgo(p.updatedAt, lang()))}</small></button>`).join('')}</div>` : hint('bottom.noActivity');
  } else if (tab === 'inbox') {
    const me = ws.data.me;
    const list = (ws.data.notifications ?? []).filter((n) => !n.archived && (!n.to || n.to === me)).sort((a, b) => b.at - a.at).slice(0, 60);
    const glyph = { mention: 'mentionUser', comment: 'comment', reply: 'comment', reminder: 'clock', automation: 'sparkles' };
    body = list.length ? `<div class="bottom-list">${list.map((n) => `<button class="bottom-row ${n.read ? '' : 'unread'}" data-note="${esc(n.id)}" title="${esc(plainText(n.text ?? ''))}">${icon(glyph[n.kind] ?? 'inbox')}<b>${esc(n.pageId && ws.page(n.pageId) ? titleOf(n.pageId) : '')}</b><span class="bottom-path">${esc(plainText(n.text ?? ''))}</span><span class="grow"></span><small>${esc(timeAgo(n.at, lang()))}</small></button>`).join('')}</div>` : hint('bottom.noInbox');
  } else {
    const steps = [...ws.undoStack].reverse().slice(0, 60);
    body = steps.length ? `<div class="bottom-list">${steps.map((step, i) => `<button class="bottom-row" data-undo-to="${i + 1}" title="${esc(t('bottom.undoTo'))}">${icon('undo')}<b>${esc(t(step.label, null, step.label))}</b><span class="grow"></span><small>${esc(new Date(step.at).toLocaleTimeString(lang() === 'ko' ? 'ko-KR' : 'en-US'))}</small></button>`).join('')}</div>` : hint('bottom.noHistory');
  }
  panel.innerHTML = `${head}<div class="bottom-body">${body}</div>`;
}

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const s = state.settings;
  const notice = state.notice;
  const items = [];
  items.push(`<span class="status-notice ${notice?.kind ?? ''}" title="${esc(notice?.text ?? t('status.ready'))}">${icon(notice?.kind === 'error' ? 'error' : notice?.kind === 'success' ? 'check' : notice?.kind === 'warn' ? 'warning' : 'info')}<span>${esc(notice?.text ?? t('status.ready'))}</span></span>`);
  const page = currentPage();
  if (page) {
    const stats = state.ws.stats(page.id);
    items.push(`<span class="status-item" title="${esc(t('status.countsTip'))}">${icon('wordCount')}<span>${esc(t('status.counts', { words: countWords(stats.text), chars: stats.characters, blocks: stats.blocks }))}</span></span>`);
    const sel = editor()?.selection?.size ?? 0;
    if (sel) items.push(`<span class="status-item">${icon('selectAll')}<span>${esc(t('status.selected', { count: sel }))}</span></span>`);
  }
  const saveGlyph = { saved: 'check', dirty: 'edit', saving: 'hourglass', error: 'error' }[state.save.state] ?? 'save';
  items.push(`<button class="status-item save-${state.save.state}" data-command="saveNow" title="${esc(state.wsPath ?? t('status.webStorage'))}${state.save.at ? ` · ${esc(new Date(state.save.at).toLocaleTimeString(lang() === 'ko' ? 'ko-KR' : 'en-US'))}` : ''}">${icon(saveGlyph)}<span>${esc(t(`status.save.${state.save.state}`))}</span></button>`);
  if (state.storageFallback) items.push(`<button class="status-item warn" data-command="settingsDatabase" title="${esc(t('storage.fallbackTip', { where: state.storageFallback }))}">${icon('database')}<span>${esc(t('storage.fallback'))}</span></button>`);
  items.push(`<button class="status-item" data-command="switchWorkspace" title="${esc(state.wsPath ?? 'IndexedDB')}">${icon('workspace')}<span>${esc(state.ws?.data.name ?? '')}</span></button>`);
  items.push(`<button class="status-item" data-command="themeMenu" title="${esc(t('status.theme', { name: themeName(s.theme, getLanguage()) }))}">${icon('palette')}<span>${esc(themeName(s.theme, getLanguage()))}</span></button>`);
  items.push(`<button class="status-item" data-command="language" title="${esc(t('status.languageTip'))}"><span class="flag-slot">${switchFlag(lang() === 'ko' ? 'en' : 'ko')}</span><span>${esc(lang() === 'ko' ? '한국어' : 'English')}</span></button>`);
  items.push(`<span class="status-item zoom-box" title="${esc(t('status.zoomTip'))}"><button class="icon-button tiny" data-command="zoomOut">${icon('minus')}</button><span>${s.zoom}%</span><button class="icon-button tiny" data-command="zoomIn">${icon('plus')}</button></span>`);
  if (s.statusClock) items.push(`<span class="status-item clock" title="${esc(t('status.clock'))}">${icon('clock')}<span id="status-clock">${esc(new Date().toLocaleTimeString(lang() === 'ko' ? 'ko-KR' : 'en-US', { hour: '2-digit', minute: '2-digit' }))}</span></span>`);
  bar.innerHTML = items.join('');
}

const soon = (fn) => { let pending = false; return () => { if (pending) return; pending = true; requestAnimationFrame(() => { pending = false; fn(); }); }; };
const renderTabsSoon = soon(() => renderTabs());
const renderTopbarSoon = soon(() => renderTopbar());
const renderRightSoon = soon(() => renderRight());
const renderBottomSoon = soon(() => renderBottom());
const renderStatusSoon = soon(() => { renderStatus(); renderMenubar(); });
const renderToolbarStateSoon = soon(() => renderToolbarState());
const renderStartSoon = soon(() => renderStartPage());

function renderAll() {
  const s = state.settings;
  root.classList.toggle('no-status', !s.showStatusBar);
  root.classList.toggle('no-left', !s.showLeftPanel);
  root.classList.toggle('no-right', !s.showRightPanel);
  root.classList.toggle('no-bottom', !s.showBottomPanel);
  root.style.setProperty('--bottom-height', `${s.bottomHeight}px`);
  root.style.setProperty('--left-width', `${s.leftWidth}px`);
  root.style.setProperty('--right-width', `${s.rightWidth}px`);
  root.style.zoom = String(s.zoom / 100);
  renderMenubar();
  if (toolbarLanguage !== getLanguage()) renderToolbar(); else renderToolbarState();
  sidebar?.render();
  renderTabs();
  renderTopbar();
  const showStart = state.showStart;
  if (showStart) offerWelcomeOnStart();
  // The start page fills the window: no side or bottom panels there.
  root.classList.toggle('on-start', showStart);
  root.querySelector('#start-page').hidden = !showStart;
  root.querySelector('#page-host').hidden = showStart;
  if (showStart) renderStartPage();
  else { startBackground?.stop(); }
  renderRight();
  renderBottom();
  renderStatus();
  updateBackgroundState();
}

// ───────────────────────── start page and background

let startCards = null;
let appBackground = null;
let startBackground = null;
let startBackgroundChangedAt = Date.now();

function renderStartPage() {
  const host = root.querySelector('#start-page');
  if (!host || host.hidden) return;
  const scrollTop = host.querySelector('.start-scroll')?.scrollTop ?? 0;
  startCards?.destroy();
  host.innerHTML = startPageHtml(app);
  startCards = startBoard(host.querySelector('.start-board'), {
    saved: state.settings.startLayout,
    reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    onSave: (layout) => { state.settings.startLayout = layout; storeSettings(globalThis.localStorage, state.settings); },
  });
  host.querySelector('.start-scroll').scrollTop = scrollTop;
  const canvas = host.querySelector('.start-bg');
  startBackground?.destroy();
  startBackground = new AnimatedBackground(canvas, { colors: backgroundColors, speed: () => state.settings.animationSpeed / 100, kind: state.settings.animation, vivid: true });
  if (state.settings.backgroundKind === 'animated') startBackground.start(); else startBackground.draw();
  canvas.classList.toggle('static', state.settings.backgroundKind !== 'animated');
  host.querySelector('.start-scroll').style.setProperty('--start-image', state.backgroundUrl && state.settings.backgroundKind === 'image' ? `url("${state.backgroundUrl}")` : 'none');
  host.classList.toggle('with-image', Boolean(state.backgroundUrl) && state.settings.backgroundKind === 'image');
}

function showStartPage(show = true) {
  closePeek();
  state.showStart = show;
  // Leaving the start page closes the tutorial offer (it is shown on the start page only).
  if (!show && popups.isOpen('welcome')) popups.close('welcome');
  if (show) { state.editor?.destroy(); state.editor = null; root.querySelector('#page-host').innerHTML = ''; } else mountEditor();
  renderAll();
}

async function onStartAction(target) {
  const value = target.dataset.value;
  switch (target.dataset.start) {
    case 'new-page': return newPage();
    case 'search': return openSearch();
    case 'templates': return openTemplates();
    case 'template': return useTemplate(value, 'new');
    case 'import': return openImport();
    case 'open-workspace': return openWorkspaceSwitcher();
    case 'trash': return openTrash();
    case 'open-page': return openPage(value);
    case 'open-recent': return switchWorkspace({ path: value });
    case 'clear-recent': state.recentFiles = []; storeRecent(globalThis.localStorage, []); return renderStartPage();
    case 'arrange': return startCards?.arrange();
    case 'pick-theme': return updateSettings({ theme: value });
    case 'theme-settings': return openSettings('appearance');
    case 'start-settings': return openSettings('start');
    case 'settings': return run('settings');
    case 'language': return run('language');
    case 'about': return run('about');
    case 'exit': return run('exit');
    case 'tutorial': return startTutorial();
    case 'guide': return openDocWindow('guide');
    case 'tutorial-doc': return openDocWindow('tutorial');
    case 'animation': updateSettings({ animation: value, backgroundKind: 'animated' }); return notify('info', t('notice.animation', { name: t(`animation.${value}`) }));
    case 'shuffle': return shuffleBackground();
    case 'background-image': return chooseBackground();
    default: return undefined;
  }
}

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
  // Behind pages the background stays still (pages are for reading); only the start page moves.
  appBackground.stop();
  layer.classList.remove('animated');
  const showStart = state.showStart;
  if (showStart && startBackground) { if (s.backgroundKind === 'animated') startBackground.start(); else { startBackground.stop(); startBackground.draw(); } }
}

const randomAnimation = (current) => { const others = ANIMATIONS.filter((kind) => kind !== current); return others[Math.floor(Math.random() * others.length)]; };

function tickStartBackground() {
  const s = state.settings;
  const showing = state.showStart && s.backgroundKind === 'animated' && s.animationInterval > 0 && !document.hidden && !tutorial?.active;
  if (!showing) { startBackgroundChangedAt = Date.now(); return; }
  if (Date.now() - startBackgroundChangedAt < s.animationInterval * 1000) return;
  startBackgroundChangedAt = Date.now();
  const canvas = root.querySelector('#start-page .start-bg');
  canvas?.classList.add('fading');
  setTimeout(() => { updateSettings({ animation: randomAnimation(state.settings.animation) }, { quiet: true }); updateBackgroundState(); root.querySelector('#start-page .start-bg')?.classList.remove('fading'); }, 450);
}

function shuffleBackground() {
  const next = (startBackground ?? appBackground)?.shuffle() ?? 'aurora';
  updateSettings({ animation: next, backgroundKind: 'animated' });
  notify('info', t('notice.animation', { name: t(`animation.${next}`) }));
}

async function loadBackground() {
  try { state.backgroundUrl = await native.backgroundUrl(state.settings); } catch { state.backgroundUrl = null; }
  updateBackgroundState();
  if (state.showStart) renderStartPage();
}

async function chooseBackground() {
  try {
    if (desktop) {
      const path = await native.chooseImage(state.settings.lastDirectory);
      if (!path) return;
      const stored = await native.importBackground(path, 'background');
      updateSettings({ backgroundImage: stored, backgroundName: baseName(path), backgroundKind: 'image', lastDirectory: directoryOf(path) });
    } else {
      const [file] = await native.pickWithInput('image/*');
      if (!file) return;
      await native.storeWebBackground(file);
      updateSettings({ backgroundImage: `web:${file.name}:${Date.now()}`, backgroundName: file.name, backgroundKind: 'image' });
    }
    await loadBackground();
    notify('success', t('notice.background'));
  } catch (error) { showError('error.background', error); }
}

async function removeBackground() {
  await native.clearBackground();
  state.backgroundUrl = null;
  updateSettings({ backgroundImage: null, backgroundName: '', backgroundKind: state.settings.backgroundKind === 'image' ? 'animated' : 'none' });
  notify('success', t('notice.backgroundCleared'));
}

// ───────────────────────── settings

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
  applyTheme(theme);
  applyFont(s);
  native.setWindowTheme(theme.dark);
  if (s.language !== getLanguage()) {
    setLanguage(s.language);
    native.setBackendLanguage(s.language);
    if (previous.language) notify('info', t('notice.language'));
    state.editor?.render();
  }
  if (state.ws) state.ws.historyMinutes = s.historyMinutes;
  if (s.backgroundImage !== previous.backgroundImage) loadBackground();
  if (s.theme !== previous.theme && previous.theme) notify('info', t('notice.theme', { name: themeName(s.theme, getLanguage()) }));
  const editorKeys = ['spellcheck', 'showBacklinks', 'showComments', 'dateStyle', 'weekStart', 'markdownShortcuts'];
  if (editorKeys.some((key) => s[key] !== previous[key]) && previous.language) { state.editor?.render(); state.peekEditor?.render(); }
  renderAll();
  updateMinimumWidth();
}

// ───────────────────────── exit

async function requestExit() {
  if (desktop) return appWindow.close();
  return undefined;
}

// ───────────────────────── welcome and tutorial

let welcomePending = false;
let welcomeTimer = null;

/** Offers the tutorial (welcome popup) once the start page is on screen. */
function offerWelcomeOnStart() {
  if (!welcomePending || !state.showStart || welcomeTimer) return;
  welcomeTimer = setTimeout(() => {
    welcomeTimer = null;
    if (!welcomePending || !state.showStart) return;
    welcomePending = false;
    openWelcome();
  }, 700);
}

/** The welcome popup asks whether to run the tutorial: it belongs to the start page only. */
async function openWelcome() {
  if (!state.showStart) showStartPage(true);
  updateSettings({ tutorialOffered: true }, { quiet: true });
  const result = await popups.open('welcome', {});
  if (result?.choice === 'tutorial') startTutorial();
  else if (result?.choice === 'templates') openTemplates();
}

let tutorial = null;
function startTutorial() {
  tutorial?.stop();
  tutorial = new Tutorial(app, root.querySelector('#tutorial-layer'), { onDone: () => updateSettings({ tutorialDone: true }, { quiet: true }) });
  tutorial.start();
}

// ───────────────────────── context menus (right-click)

/** The editor a node belongs to (the page, or the page in the peek). */
const editorOf = (node) => (node?.closest?.('#peek') ? state.peekEditor : state.editor);

/** Each item's action first puts the text selection back (a format command acts on it). */
function withRestore(list, restore) {
  return list.map((item) => (item.separator ? item : { ...item, run: item.run && (() => { restore(); return item.run(); }), children: item.children && withRestore(item.children, restore) }));
}

/** Text fields: cut / copy / paste / select all; in a page also format, AI, comment and the block menu. */
function textMenu(event, field, at) {
  const items = textEditItems(field);
  const restore = items.restore;
  const extra = [];
  const link = event.target.closest?.('a[href]');
  if (link) extra.push({ separator: true }, { label: t('ctx.openLink'), icon: 'readerExternal', run: () => openExternal(link.href) }, { label: t('ctx.copyLinkAddress'), icon: 'copyLink', run: () => copyText(link.getAttribute('href')) });
  const ed = editorOf(field);
  if (ed && field.closest('.editor-root') && field.isContentEditable) {
    const block = field.closest('.block');
    if (field.closest('.page-title')) {
      extra.push({ separator: true }, { label: t('ctx.changeIcon'), icon: 'iconAdd', disabled: !ed.editable, run: () => ed.chooseIcon(field) }, { label: t('action.pageCover'), icon: 'coverAdd', disabled: !ed.editable, run: () => ed.chooseCover(field) });
    } else if (block) {
      extra.push({ separator: true }, { label: t('menu.format'), icon: 'colorText', children: withRestore(menuItemsOf(MENUS.format), restore) });
      if (app.ai) extra.push(...withRestore(menuItemsOf(['askAi']), restore));
      extra.push({ label: t('ctx.commentBlock'), icon: 'commentAdd', run: () => Menus.openComments(ed, block.dataset.id, { compose: true }) });
      extra.push({ label: t('ctx.blockMenu'), icon: 'dragHandle', run: () => { ed.selectBlocks([block.dataset.id]); Menus.openBlockMenu(ed, ed.selectedIds(), at); } });
    }
  }
  return menu(at, [...items, ...extra], { title: t('ctx.text'), icon: 'textBox' });
}

/** A panel's header, folded strip or splitter: fold this one, the other panels, its tabs. */
function panelMenu(side, at) {
  const items = menuItemsOf(['leftPanel', 'bottomPanel', 'rightPanel']);
  if (side === 'right') items.push({ separator: true }, ...[['outline', 'outline'], ['comments', 'comment'], ['backlinks', 'backlinks'], ['info', 'info']].map(([id, glyph]) => ({ label: t(`right.${id}`), icon: glyph, checked: state.settings.showRightPanel && state.settings.rightTab === id, run: () => updateSettings({ rightTab: id, showRightPanel: true }) })));
  if (side === 'bottom') items.push({ separator: true }, ...[['activity', 'activity'], ['inbox', 'inbox'], ['history', 'history']].map(([id, glyph]) => ({ label: t(`bottom.${id}`), icon: glyph, checked: state.settings.showBottomPanel && state.settings.bottomTab === id, run: () => updateSettings({ bottomTab: id, showBottomPanel: true }) })));
  if (side === 'left') items.push({ separator: true }, ...menuItemsOf(['newPage', 'search', 'trash']));
  return menu(at, items, { title: t(PANELS[side].title), icon: PANELS[side].glyph });
}

function closeTabs(keep) {
  state.tabs = state.tabs.filter(keep);
  if (!state.tabs.some((tab) => tab.id === state.active)) { state.active = state.tabs.at(-1)?.id ?? null; mountEditor(); }
  persistTabs();
  renderAll();
}

function tabMenu(tabId, at) {
  const tab = state.tabs.find((x) => x.id === tabId);
  if (!tab) return null;
  const index = state.tabs.indexOf(tab);
  const fav = state.ws.isFavorite(tab.pageId);
  return menu(at, [
    { label: t('action.closeTab'), icon: 'closeTab', shortcut: 'Ctrl+W', run: () => closeTab(tabId) },
    { label: t('ctx.closeOthers'), icon: 'close', disabled: state.tabs.length < 2, run: () => { state.active = tabId; closeTabs((x) => x.id === tabId); } },
    { label: t('ctx.closeRight'), icon: 'chevronRight', disabled: index === state.tabs.length - 1, run: () => closeTabs((x) => state.tabs.indexOf(x) <= index) },
    { label: t('ctx.closeAll'), icon: 'trash', run: () => closeTabs(() => false) },
    { separator: true },
    { label: t('ctx.duplicateTab'), icon: 'openPage', run: () => openPage(tab.pageId, { newTab: true }) },
    { label: t('page.copyLink'), icon: 'copyLink', run: () => copyPageLink(tab.pageId) },
    { label: t(fav ? 'page.unfavorite' : 'page.favorite'), icon: fav ? 'favoriteOn' : 'favorite', run: () => state.ws.toggleFavorite(tab.pageId) },
    { separator: true },
    { label: t('page.menu'), icon: 'menu', run: () => pageMenu(tab.pageId, at) },
  ], { title: titleOf(tab.pageId), icon: 'blkPage' });
}

function noteMenu(id, at) {
  const n = (state.ws.data.notifications ?? []).find((x) => x.id === id);
  if (!n) return null;
  const changed = () => { inboxChanged(); renderBottom(); };
  return menu(at, [
    { label: t('ctx.openPage'), icon: 'openPage', disabled: !(n.pageId && state.ws.page(n.pageId)), run: () => { n.read = true; changed(); openPage(n.pageId, { blockId: n.blockId ?? null }); } },
    { label: t(n.read ? 'inbox.markUnread' : 'inbox.markRead'), icon: n.read ? 'bell' : 'check', run: () => { n.read = !n.read; changed(); } },
    { label: t('inbox.archive'), icon: 'archive', run: () => { n.archived = true; n.read = true; changed(); } },
    { separator: true },
    { label: t('inbox.markAllRead'), icon: 'checklist', run: () => { for (const x of state.ws.data.notifications ?? []) x.read = true; changed(); } },
    ...menuItemsOf(['inbox']),
  ], { title: t('bottom.inbox'), icon: 'inbox' });
}

function startMenu(target, at) {
  const el = target.closest('[data-start]');
  const kind = el?.dataset.start;
  const value = el?.dataset.value;
  const general = menuItemsOf(['newPage', 'search', 'templates', 'import', '-', 'shuffleBackground', 'backgroundImage', '-', 'tutorial', 'about']);
  let items = general;
  if (kind === 'template') {
    const page = currentPage();
    items = [
      { label: t('ctx.useTemplate'), icon: 'newPage', run: () => useTemplate(value, 'new') },
      { label: t('ctx.templateHere'), icon: 'blkPage', disabled: !page || page.database || page.locked, run: () => useTemplate(value, 'here') },
      { label: t('ctx.previewTemplate'), icon: 'eye', run: () => openTemplates(value) },
      { separator: true }, ...menuItemsOf(['templates']),
    ];
  } else if (kind === 'open-recent') {
    items = [
      { label: t('ctx.openWorkspace'), icon: 'workspaceSwitch', run: () => onStartAction(el) },
      { label: t('ctx.removeRecent'), icon: 'close', danger: true, run: () => { state.recentFiles = state.recentFiles.filter((f) => f.path !== value); storeRecent(globalThis.localStorage, state.recentFiles); renderStartPage(); } },
      { separator: true }, ...menuItemsOf(['openWorkspace', 'switchWorkspace']),
    ];
  } else if (kind === 'open-page') {
    return pageMenu(value, at);
  } else if (kind === 'animation') {
    items = [
      { label: t('ctx.applyBackground'), icon: 'sparkles', run: () => onStartAction(el) },
      ...menuItemsOf(['shuffleBackground', 'backgroundImage']),
      { separator: true },
      { label: t('start.settings'), icon: 'gear', run: () => openSettings('start') },
    ];
  } else if (el) {
    items = [{ label: el.title || el.textContent.trim() || t('ctx.run'), icon: 'play', run: () => onStartAction(el) }, { separator: true }, ...general];
  } else if (target.closest('[data-card]')) {
    items = [...general, { separator: true }, { label: t('start.arrange'), icon: 'autoArrange', run: () => startCards?.arrange() }, { label: t('start.settings'), icon: 'gear', run: () => openSettings('start') }];
  }
  return menu(at, items, { title: t('action.startPage'), icon: 'home' });
}

/** The page outside its blocks: cover, icon, header, the empty space below. */
function pageAreaMenu(target, at) {
  const ed = editorOf(target);
  if (!ed?.page) return menu(at, menuItemsOf(['newPage', 'search']), { title: t('ctx.page'), icon: 'blkPage' });
  const page = ed.page;
  const editable = ed.editable;
  const cover = target.closest('.page-cover');
  if (cover) {
    return menu(at, [
      { label: t('editor.coverChange'), icon: 'coverAdd', disabled: !editable, run: () => ed.chooseCover(cover) },
      { label: t('editor.coverReposition'), icon: 'moveHandle', disabled: !editable, run: () => Menus.repositionCover(ed, cover) },
      { label: t('ctx.removeCover'), icon: 'trash', danger: true, disabled: !editable, run: () => state.ws.updatePage(ed.pageId, { cover: null }, { label: 'op.cover' }) },
    ], { title: titleOf(ed.pageId), icon: 'coverAdd' });
  }
  const pageIcon = target.closest('.page-icon-big');
  if (pageIcon) {
    return menu(at, [
      { label: t('ctx.changeIcon'), icon: 'iconAdd', disabled: !editable, run: () => ed.chooseIcon(pageIcon) },
      { label: t('ctx.removeIcon'), icon: 'trash', danger: true, disabled: !editable || !page.icon, run: () => state.ws.updatePage(ed.pageId, { icon: null }, { label: 'op.icon' }) },
    ], { title: titleOf(ed.pageId), icon: 'iconAdd' });
  }
  if (target.closest('.page-header')) {
    return menu(at, [
      { label: t(page.icon ? 'ctx.changeIcon' : 'action.pageIcon'), icon: 'iconAdd', disabled: !editable, run: () => ed.chooseIcon(target) },
      { label: t(page.cover ? 'editor.coverChange' : 'action.pageCover'), icon: 'coverAdd', disabled: !editable, run: () => ed.chooseCover(target) },
      { separator: true }, ...menuItemsOf(['comments', 'history', 'pageInfo', '-', 'pageMenu']),
    ], { title: titleOf(ed.pageId), icon: 'blkPage' });
  }
  return menu(at, menuItemsOf(['insertMenu', 'paste', 'selectAll', '-', 'fullWidth', 'smallText', 'lockPage', '-', 'comments', 'history', 'pageMenu']), { title: titleOf(ed.pageId), icon: 'blkPage' });
}

const AREA_MENUS = {
  toolbar: ['leftPanel', 'bottomPanel', 'rightPanel', 'statusBar', '-', 'fullscreen', '-', 'settings'],
  menubar: ['startPage', '-', 'leftPanel', 'bottomPanel', 'rightPanel', '-', 'fullscreen', 'theme', 'language', '-', 'settings', 'about'],
  topbar: ['back', 'forward', '-', 'share', 'askAi', 'comments', 'history', 'favorite', 'copyLink', '-', 'pageMenu'],
  tabs: ['newPage', 'recentPages', 'search', '-', 'closeTab'],
  app: ['newPage', 'search', 'templates', '-', 'undo', 'redo', '-', 'startPage', 'settings'],
};

/**
 * Right-click on whatever the surfaces (sidebar, editor blocks, databases, calendar) did not handle
 * themselves. Always shows a menu with icons (src/ui/contextmenu.js keeps the system menu away).
 */
function contextMenu(event, { field }) {
  const target = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;
  if (!target || !state.ws) return false;
  const at = { x: event.clientX, y: event.clientY };
  const el = (selector) => target.closest(selector);
  let x;
  if (el('.ctx-menu, #tutorial-layer')) return true;
  if (field) { textMenu(event, field, at); return true; }
  // In-window lists (slash menu, pickers): no menu over them.
  if (el('.popover-layer, .popover')) return true;
  if ((x = el('.pane-rail, .pane-head, [data-split]'))) {
    const host = x.closest('#sidebar, #right-panel, #bottom-panel');
    panelMenu(x.dataset.split ?? { sidebar: 'left', 'right-panel': 'right', 'bottom-panel': 'bottom' }[host?.id] ?? 'left', at);
    return true;
  }
  if ((x = el('[data-tab]'))) { tabMenu(x.dataset.tab, at); return true; }
  if (el('#tabs')) { menu(at, [...menuItemsOf(AREA_MENUS.tabs), { label: t('ctx.closeAll'), icon: 'trash', disabled: !state.tabs.length, run: () => closeTabs(() => false) }], { title: t('ctx.tabs'), icon: 'openPage' }); return true; }
  if ((x = el('[data-note]'))) { noteMenu(x.dataset.note, at); return true; }
  if ((x = el('[data-undo-to]'))) {
    const steps = Number(x.dataset.undoTo);
    menu(at, [
      { label: t('bottom.undoTo'), icon: 'undo', run: () => { for (let i = steps; i > 0 && state.ws.canUndo(); i--) state.ws.undo(); } },
      { label: t('ctx.undoOnce'), icon: 'undo', disabled: !state.ws.canUndo(), run: () => run('undo') },
      ...menuItemsOf(['redo']),
    ], { title: t('bottom.history'), icon: 'history' });
    return true;
  }
  if ((x = el('[data-outline]'))) {
    const id = x.dataset.outline;
    menu(at, [
      { label: t('ctx.goToBlock'), icon: 'outline', run: () => state.editor?.scrollToBlock(id) },
      { label: t('ctx.copyText'), icon: 'copy', run: () => copyText(x.textContent.trim()) },
      { separator: true }, ...menuItemsOf(['outline', 'rightPanel']),
    ], { title: t('right.outline'), icon: 'outline' });
    return true;
  }
  if ((x = el('[data-comment-block]'))) {
    const blockId = x.dataset.commentBlock;
    menu(at, [
      { label: t('ctx.goToBlock'), icon: 'outline', disabled: !blockId, run: () => state.editor?.scrollToBlock(blockId) },
      { label: t('ctx.openThread'), icon: 'comment', run: () => x.click() },
      { label: t('ctx.copyText'), icon: 'copy', run: () => copyText(x.querySelector('.rc-text')?.textContent ?? '') },
    ], { title: t('right.comments'), icon: 'comment' });
    return true;
  }
  if (el('#start-page')) { startMenu(target, at); return true; }
  if ((x = el('[data-open]'))) { pageMenu(x.dataset.open, at); return true; }
  if (el('#bottom-panel')) { panelMenu('bottom', at); return true; }
  if (el('#right-panel')) { panelMenu('right', at); return true; }
  if (el('#sidebar')) { panelMenu('left', at); return true; }
  if (el('.peek-bar, .peek-shade') && state.peek) {
    const id = state.peek.id;
    menu(at, [
      { label: t('peek.openFull'), icon: 'pageFull', run: () => { closePeek(); openPage(id); } },
      { label: t(state.peek.mode === 'side' ? 'peek.toCenter' : 'peek.toSide'), icon: state.peek.mode === 'side' ? 'peekCenter' : 'peekSide', run: () => { state.peek.mode = state.peek.mode === 'side' ? 'center' : 'side'; renderPeek(); } },
      { label: t('page.copyLink'), icon: 'copyLink', run: () => copyPageLink(id) },
      { label: t('page.menu'), icon: 'menu', run: () => pageMenu(id, at) },
      { separator: true },
      { label: t('peek.close'), icon: 'close', run: () => closePeek() },
    ], { title: titleOf(id), icon: 'peekSide' });
    return true;
  }
  if (el('.editor-root')) { pageAreaMenu(target, at); return true; }
  if ((x = el('[data-menu]')) && el('#menubar')) { openMenubarMenu(x.dataset.menu); return true; }
  if ((x = el('[data-command]')) && commands[x.dataset.command]) {
    const id = x.dataset.command;
    const area = el('#toolbar') ? 'toolbar' : el('#menubar') ? 'menubar' : el('#topbar') ? 'topbar' : 'app';
    menu(at, [{ label: commandLabel(id), icon: commands[id].icon, shortcut: commands[id].key ?? '', disabled: !commandEnabled(id), run: () => run(id, { anchor: x }) }, { separator: true }, ...menuItemsOf(AREA_MENUS[area])], { title: t(area === 'toolbar' ? 'ctx.toolbar' : area === 'topbar' ? 'ctx.page' : 'ctx.app'), icon: commands[id].icon });
    return true;
  }
  if (el('#statusbar')) {
    menu(at, [
      ...menuItemsOf(['statusBar']),
      { label: t('settings.statusClock'), icon: 'clock', checked: state.settings.statusClock, run: () => updateSettings({ statusClock: !state.settings.statusClock }) },
      { separator: true }, ...menuItemsOf(['zoomIn', 'zoomOut', 'zoomReset', '-', 'saveNow', 'settings']),
    ], { title: t('ctx.statusbar'), icon: 'statusBar' });
    return true;
  }
  const area = el('#toolbar') ? 'toolbar' : el('#menubar') ? 'menubar' : el('#topbar') ? 'topbar' : 'app';
  menu(at, menuItemsOf(AREA_MENUS[area]), { title: t(area === 'toolbar' ? 'ctx.toolbar' : area === 'topbar' ? 'ctx.page' : 'ctx.app'), icon: area === 'toolbar' ? 'customize' : 'workspace' });
  return true;
}

// ───────────────────────── events

function bindEvents() {
  root.addEventListener('click', (event) => {
    if (event.target.closest('[data-drawer-open]')) toggleDrawer(true);
    else if (event.target.closest('[data-drawer-close]')) toggleDrawer(false);
  });
  // Toolbar and buttons keep the editor's caret and selection (formatting acts on them).
  root.querySelector('#toolbar').addEventListener('pointerdown', (event) => { if (event.target.closest('button')) event.preventDefault(); });
  root.addEventListener('click', (event) => {
    const target = event.target;
    const command = target.closest('[data-command]');
    if (command && !command.disabled && !command.closest('.popover-layer')) { run(command.dataset.command, { anchor: command }); return; }
    const menuButton = target.closest('[data-menu]');
    if (menuButton) {
      const name = menuButton.dataset.menu;
      // A second click on an open menu's name closes it.
      if (state.lastMenuClose.name === name && Date.now() - state.lastMenuClose.at < 300) return;
      if (state.openMenu === name) { popups.hideMenu(); return; }
      openMenubarMenu(name);
      return;
    }
    if (target.closest('[data-home]')) { showStartPage(!state.showStart); return; }
    const win = target.closest('[data-window]');
    if (win && desktop) { const id = win.dataset.window; if (id === 'minimize') appWindow.minimize(); else if (id === 'maximize') appWindow.toggleMaximize(); else requestExit(); return; }
    const tabScroll = target.closest('[data-tab-scroll]');
    if (tabScroll) { scrollTabs(Number(tabScroll.dataset.tabScroll)); return; }
    const tabClose = target.closest('[data-tab-close]');
    if (tabClose) { event.stopPropagation(); closeTab(tabClose.dataset.tabClose); return; }
    const tab = target.closest('[data-tab]');
    if (tab) { state.active = tab.dataset.tab; state.showStart = false; closePeek(); mountEditor(); renderAll(); persistTabs(); return; }
    const open = target.closest('[data-open]');
    if (open) { openPage(open.dataset.open, { newTab: event.ctrlKey || event.metaKey }); return; }
    const start = target.closest('[data-start]');
    if (start && !start.matches('select, input')) { onStartAction(start); return; }
    const bottomTab = target.closest('[data-bottom-tab]');
    if (bottomTab) { updateSettings({ bottomTab: bottomTab.dataset.bottomTab, showBottomPanel: true }); return; }
    const undoTo = target.closest('[data-undo-to]');
    if (undoTo) { for (let i = Number(undoTo.dataset.undoTo); i > 0 && state.ws.canUndo(); i--) state.ws.undo(); return; }
    const note = target.closest('[data-note]');
    if (note) { const n = (state.ws.data.notifications ?? []).find((x) => x.id === note.dataset.note); if (n && !n.read) { n.read = true; scheduleSave(); } if (n?.pageId && state.ws.page(n.pageId)) openPage(n.pageId, { blockId: n.blockId ?? null }); renderBottom(); return; }
    const rightTab = target.closest('[data-right-tab]');
    if (rightTab) { updateSettings({ rightTab: rightTab.dataset.rightTab }); return; }
    const outline = target.closest('[data-outline]');
    if (outline) { state.editor?.scrollToBlock(outline.dataset.outline); return; }
    const comment = target.closest('[data-comment-block]');
    if (comment) { if (comment.dataset.commentBlock) { state.editor?.scrollToBlock(comment.dataset.commentBlock); Menus.openComments(state.editor, comment.dataset.commentBlock, { anchor: comment }); } else state.editor?.host.querySelector('.page-comments')?.scrollIntoView({ block: 'center' }); return; }
    const peekAct = target.closest('[data-peek]');
    if (peekAct) {
      const act = peekAct.dataset.peek;
      if (act === 'close') closePeek();
      else if (act === 'full') { const id = state.peek.id; closePeek(); openPage(id); }
      else if (act === 'mode') { state.peek.mode = state.peek.mode === 'side' ? 'center' : 'side'; renderPeek(); }
      else if (act === 'menu') pageMenu(state.peek.id, peekAct);
    }
  });
  root.addEventListener('auxclick', (event) => {
    const tab = event.target.closest('[data-tab]');
    if (tab && event.button === 1) closeTab(tab.dataset.tab);
  });
  root.addEventListener('change', (event) => {
    const target = event.target;
    if ('startToggle' in target.dataset) updateSettings({ showStartPage: target.checked }, { quiet: true });
    if ('startRandom' in target.dataset) updateSettings({ animationRandom: target.checked }, { quiet: true });
    if ('startInterval' in target.dataset) updateSettings({ animationInterval: Number(target.value) }, { quiet: true });
    if ('startSpeed' in target.dataset) updateSettings({ animationSpeed: Number(target.value) }, { quiet: true });
    if ('startOpacity' in target.dataset) updateSettings({ startCardOpacity: Number(target.value) }, { quiet: true });
  });
  root.addEventListener('input', (event) => {
    const target = event.target;
    if ('startSpeed' in target.dataset) { target.parentElement.querySelector('output').textContent = `${target.value}%`; state.settings.animationSpeed = Number(target.value); }
    if ('startOpacity' in target.dataset) { target.parentElement.querySelector('output').textContent = `${target.value}%`; root.querySelector('.start-inner')?.style.setProperty('--start-card-alpha', `${target.value}%`); }
  });
  // Right-click: src/ui/contextmenu.js asks contextMenu() for whatever the surfaces left (the system menu never shows).
  setContextMenuHandler(contextMenu);
  root.addEventListener('wheel', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.defaultPrevented) return;
    event.preventDefault();
    setZoom(zoomStep(state.settings.zoom, event.deltaY < 0 ? 1 : -1));
  }, { passive: false });
  root.querySelector('#tabs').addEventListener('wheel', (event) => {
    const strip = root.querySelector('.tab-strip');
    if (!strip || strip.scrollWidth <= strip.clientWidth) return;
    event.preventDefault();
    strip.scrollLeft += event.deltaY || event.deltaX;
  }, { passive: false });
  root.querySelector('[data-split="bottom"]')?.addEventListener('pointerdown', (event) => {
    if (!state.settings.showBottomPanel) return;
    event.preventDefault();
    const start = state.settings.bottomHeight;
    pointerDrag(event, {
      cursor: 'row-resize',
      move: (dx, dy) => { const h = Math.max(100, Math.min(600, start - dy)); root.style.setProperty('--bottom-height', `${h}px`); state.settings.bottomHeight = h; },
      end: (e, moved) => { if (moved) updateSettings({ bottomHeight: state.settings.bottomHeight }, { quiet: true }); },
    });
  });
  root.querySelectorAll('[data-split="left"], [data-split="right"]').forEach((splitter) => splitter.addEventListener('pointerdown', (event) => {
    const side = splitter.dataset.split;
    if ((side === 'left' && !state.settings.showLeftPanel) || (side === 'right' && !state.settings.showRightPanel)) return;
    event.preventDefault();
    const key = side === 'left' ? 'leftWidth' : 'rightWidth';
    const startWidth = state.settings[key];
    pointerDrag(event, {
      cursor: 'col-resize',
      move: (dx) => {
        const width = Math.max(side === 'left' ? 220 : 260, Math.min(side === 'left' ? 520 : 640, startWidth + (side === 'left' ? dx : -dx)));
        root.style.setProperty(side === 'left' ? '--left-width' : '--right-width', `${width}px`);
        state.settings[key] = width;
      },
      end: (e, moved) => { if (moved) updateSettings({ [key]: state.settings[key] }, { quiet: true }); },
    });
  }));
  root.querySelector('#menubar').addEventListener('mousedown', (event) => {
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
  window.addEventListener('resize', frameThrottle(() => {
    updateTabScroll();
    if (desktop && state.minWidth && window.innerWidth < state.minWidth - 1) native.setMinimumSize(state.minWidth, 600).catch(() => {});
  }));
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('keydown', onKeyDownLate);
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) {
      const previous = state.settings;
      state.settings = loadSettings(globalThis.localStorage);
      applySettings(previous);
    } else if (event.key === RECENT_KEY) {
      state.recentFiles = loadRecent(globalThis.localStorage);
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
  window.addEventListener('beforeunload', () => { if (!desktop && state.ws?.dirty) { saveNow(); } });
  setInterval(() => { const clock = root.querySelector('#status-clock'); if (clock) clock.textContent = new Date().toLocaleTimeString(lang() === 'ko' ? 'ko-KR' : 'en-US', { hour: '2-digit', minute: '2-digit' }); }, 15000);
  setInterval(tickStartBackground, 1000);
  setInterval(() => renderTopbarSoon(), 30000);
}

const KEYMAP = {
  'Ctrl+N': 'newPage', 'Ctrl+P': 'search', 'Ctrl+O': 'openWorkspace', 'Ctrl+S': 'saveNow', 'Ctrl+Shift+S': 'saveWorkspaceAs', 'Ctrl+Alt+P': 'print',
  'Ctrl+,': 'settings', 'Ctrl+\\': 'leftPanel', 'Ctrl+Alt+\\': 'rightPanel', 'Ctrl+Alt+J': 'bottomPanel', 'Ctrl+Shift+L': 'theme', 'Ctrl+Shift+K': 'language', 'Ctrl+[': 'back', 'Ctrl+]': 'forward',
  'Ctrl+W': 'closeTab', 'Ctrl+=': 'zoomIn', 'Ctrl++': 'zoomIn', 'Ctrl+-': 'zoomOut', 'Ctrl+0': 'zoomReset', 'Ctrl+/': 'shortcuts', 'F1': 'userGuide', 'F11': 'tutorial',
  'Alt+Home': 'startPage', 'Ctrl+Shift+F': 'favorite', 'Ctrl+F': 'findInPage', 'Ctrl+Shift+M': 'comments',
  'Ctrl+J': 'askAi', 'Ctrl+Alt+U': 'inbox', 'Ctrl+Alt+C': 'calendar',
};

function keyName(event) {
  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  let key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (event.code === 'Backslash') key = '\\';
  if (event.code === 'BracketLeft') key = '[';
  if (event.code === 'BracketRight') key = ']';
  if (event.code === 'Equal') key = event.shiftKey ? '+' : '=';
  if (event.code === 'Minus') key = '-';
  if (/^Digit\d$/.test(event.code)) key = event.code.slice(5);
  parts.push(key);
  return parts.join('+');
}

/** Capture phase: undo / redo (before contenteditable's own) and tab switching. */
function onKeyDown(event) {
  if (tutorial?.active && event.key === 'Escape') { tutorial.stop(); event.preventDefault(); return; }
  const mod = event.ctrlKey || event.metaKey;
  const plainField = event.target.matches?.('input:not([data-comment-input]), select') || (event.target.matches?.('textarea') && !event.target.matches('.code-input'));
  if (mod && !event.altKey && (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y')) {
    if (plainField || event.target.closest?.('.popover-layer')) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key.toLowerCase() === 'y' || event.shiftKey) redo(); else undo();
    return;
  }
  if (mod && event.key === 'Tab') { event.preventDefault(); cycleTab(event.shiftKey ? -1 : 1); return; }
  if (event.key === 'Escape' && state.peek && !popoverOpen() && !root.querySelector('#peek')?.contains(document.activeElement?.closest?.('[contenteditable="true"]'))) { event.preventDefault(); closePeek(); }
}

/** Bubble phase: shortcuts the editor did not take. */
function onKeyDownLate(event) {
  if (event.defaultPrevented) return;
  if (event.key === 'Escape') { escapePopover(); return; }
  const name = keyName(event);
  const id = KEYMAP[name];
  if (!id) return;
  const inText = event.target.closest?.('[contenteditable="true"], textarea, input');
  // Inside text the editor owns Ctrl+B/I/U/E/K; these app shortcuts still work there.
  if (inText && ['findInPage'].includes(id) && event.target.closest('.db-host')) return;
  event.preventDefault();
  run(id);
}

function bindPopupActions() {
  popups.on('error', (error) => showError('error.unexpected', error));
  popups.on('report-error', (data) => showError(data.titleKey ?? 'error.unexpected', Object.assign(new Error(data.message), { stack: data.detail ?? '' }), data.context ?? ''));
  popups.on('notice', (data) => notify(data.kind ?? 'info', data.text));
  popups.on('printed', () => notify('success', t('notice.printed')));
  popups.on('open-settings', (data) => openSettings(data.tab ?? 'general'));
  popups.on('start-tutorial', () => startTutorial());
  popups.on('show-start', () => showStartPage(true));
  popups.on('choose-background', () => chooseBackground());
  popups.on('clear-background', () => removeBackground());
  popups.on('shuffle-background', () => shuffleBackground());
  popups.on('open-recent', (data) => switchWorkspace({ path: data.path }));
  popups.on('search', (data, kind) => {
    const query = String(data.query ?? '');
    const results = state.ws.search(query, { limit: 40 }).map((r) => ({ ...searchResult(r.page), snippet: r.snippet }));
    popups.post(kind, { type: 'search-results', query, results });
  });
  popups.on('template-preview', (data, kind) => {
    let html = '';
    try { html = templatePreview(data.id); } catch (error) { html = `<p>${esc(native.errorText(error))}</p>`; }
    popups.post(kind, { type: 'template-preview', id: data.id, html });
  });
  popups.on('trash-restore', (data, kind) => { state.ws.restorePage(data.id); popups.post(kind, { type: 'trash', items: trashItems() }); notify('success', t('notice.restored', { name: titleOf(data.id) })); });
  popups.on('trash-delete', async (data, kind) => {
    if (await confirmDelete([titleOf(data.id)], 'forever')) { closePage(data.id); state.ws.destroyPage(data.id); }
    popups.post(kind, { type: 'trash', items: trashItems() });
  });
  popups.on('trash-empty', async (data, kind) => {
    const items = state.ws.trash();
    if (items.length && await confirmDelete(items.map((p) => titleOf(p.id)), 'forever')) { for (const p of items) closePage(p.id); state.ws.emptyTrash(); }
    popups.post(kind, { type: 'trash', items: trashItems() });
  });
  popups.on('trash-open', (data) => openPage(data.id));
  popups.on('ws-rename', (data) => { state.ws.renameWorkspace(data.name); postWorkspaceInfo(); });
  popups.on('ws-icon', async () => { const value = await pickEmoji(null); if (value !== null) { state.ws.renameWorkspace(null, value || null); postWorkspaceInfo(); } });
  popups.on('member-add', (data) => { state.ws.addMember(data.name); postWorkspaceInfo(); });
  popups.on('member-rename', (data) => { state.ws.updateMember(data.id, { name: String(data.name ?? '').trim() || '?' }); postWorkspaceInfo(); });
  popups.on('member-remove', (data) => { if (!state.ws.removeMember(data.id)) notify('warn', t('notice.cannotRemoveMe')); postWorkspaceInfo(); });
  popups.on('member-me', (data) => { state.ws.data.me = data.id; state.ws.dirty = true; scheduleSave(); postWorkspaceInfo(); });
  popups.on('ws-open-folder', async () => {
    if (!desktop) return;
    const file = (await storage.config().catch(() => ({}))).file ?? (await native.defaultWorkspacePath().catch(() => null));
    if (file) native.openExternal(directoryOf(file)).catch((error) => showError('error.openLink', error));
  });
  popups.on('ws-move', () => saveWorkspaceAs().then(postWorkspaceInfo));
  popups.on('ws-open', () => openWorkspaceDialog());
  popups.on('backup-now', () => backupNow());
  popups.on('backup-restore', (data) => restoreBackup(data.path));
  popups.on('export-all', () => exportEverything());
  popups.on('doc-print', async (data) => {
    try {
      const page = await docPrintHtml(DOC_KINDS[data.doc] ? data.doc : 'guide', data.lang === 'en' ? 'en' : 'ko');
      if (page) popups.open('print', page);
    } catch (error) { showError('error.docWindow', error); }
  });
}

// ───────────────────────── helpers

function baseName(path) { return String(path ?? '').split(/[\\/]/).pop(); }
function directoryOf(path) { const parts = String(path ?? '').split(/[\\/]/); parts.pop(); return parts.join(String(path).includes('\\') ? '\\' : '/'); }
function fileSafe(name) { return String(name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80); }

// ───────────────────────── the API the views use

const app = {
  openSettings: (tab) => openSettings(tab),
  panelHeader: (side) => panelHeader(side),
  panelRail: (side) => panelRail(side),
  get ws() { return state.ws; },
  get settings() { return state.settings; },
  get readOnly() { return state.readOnly; },
  t,
  lang,
  version: () => VERSION,
  openPage,
  peek,
  closePeek,
  closePage,
  currentPageId,
  notify,
  showError,
  menu,
  ask,
  confirmDelete,
  prompt,
  pickEmoji,
  pickCover,
  chooseFiles,
  addFile,
  fileUrl: (src) => state.ws.fileUrl(src),
  copyText,
  openExternal,
  saveText,
  saveDataUrl,
  newPage,
  pageMenu,
  menuItemsOf: (ids) => menuItemsOf(ids),
  workspaceMenu,
  renamePage,
  run,
  recentFiles: () => state.recentFiles,
  dragOverSidebar: (event, live) => sidebar?.dragOver(event, live) ?? null,
  selectionChanged: () => renderStatusSoon(),
  blockClipboard: null,
  blockClipboardText: null,
  root,
  popups,
  saveBytes,
  showError,
  canEdit: (pageId) => (state.ws?.page(pageId) ? Collab.canEdit(state.ws, pageId) : true),
  canComment: (pageId) => (state.ws?.page(pageId) ? Collab.canComment(state.ws, pageId) : true),
  /** Suggest edits: on when chosen for the page, and always for members who may comment but not edit. */
  suggestMode: (pageId) => state.suggesting.has(pageId) || (Boolean(state.ws?.page(pageId)) && !Collab.canEdit(state.ws, pageId) && Collab.canComment(state.ws, pageId) && !state.ws.page(pageId).locked),
  aiComplete: (prompt, options = {}) => app.ai.complete(prompt, options),
  ai: null,
  viewAs,
  inboxChanged: () => inboxChanged(),
  openCalendar: () => openCalendar(),
  teamspaceSettings: (id, anchor) => Features.openTeamspaceSettings(app, id, anchor),
  unreadCount: () => (state.ws ? Collab.unreadCount(state.ws) : 0),
  /** Optional local web server for published sites (the platform layer may provide one). */
  siteServer: typeof native.publishSite === 'function' ? { publish: (slug, files) => native.publishSite(slug, files), url: (slug) => native.publishedSiteUrl?.(slug) ?? null } : null,
};
app.ai = new AiController(app);

// ───────────────────────── start

async function trackMaximized() {
  if (!desktop) return;
  const update = async () => {
    const maximized = await appWindow.isMaximized().catch(() => false);
    if (maximized !== state.maximized) { state.maximized = maximized; renderMenubar(); }
  };
  await update();
  appWindow.onResized(() => update()).catch(() => {});
  const mark = (key) => { try { globalThis.localStorage?.setItem(key, String(Date.now())); } catch { /* private mode */ } };
  for (const type of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(type, () => mark('myconcept.main.input'), { capture: true, passive: true });
  window.addEventListener('focus', () => mark('myconcept.main.focus'));
}

async function start() {
  renderShell();
  bindEvents();
  bindPopupActions();
  await popups.init();
  state.info = await native.appInfo().catch(() => null);
  const instance = await native.instanceInfo().catch(() => ({ first: true, others: 0 }));
  if (state.settings.animationRandom) updateSettings({ animation: randomAnimation(state.settings.animation) }, { quiet: true });
  document.title = `MyConcept v${state.info?.version ?? VERSION}`;
  native.setBackendLanguage(state.settings.language);
  await loadWorkspace();
  applySettings({});
  await loadBackground();
  if (desktop) {
    appWindow.onCloseRequested(async (event) => {
      if (state.quitting) return;
      event.preventDefault();
      state.quitting = true;
      await saveNow();
      await native.quitApp();
    });
    getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type !== 'drop') return;
      const paths = event.payload.paths ?? [];
      if (paths.some((p) => /\.(md|markdown|txt|html?|csv|myconcept|mctpl|zip)$/i.test(p)) && !state.editor?.host.matches(':hover')) openPaths(paths);
    });
    native.listen('fatal-error', (fatal) => {
      const error = new Error(fatal.message);
      error.stack = [`${fatal.location}`, fatal.thread, fatal.log ?? '', '', fatal.backtrace].join('\n');
      showError('error.fatal', error, fatal.location);
    });
  }
  trackMaximized();
  const startup = await native.startupFiles().catch(() => []);
  if (startup.length) await openPaths(startup);
  else if (state.settings.restoreSession && restoreTabs() && !state.settings.showStartPage) { state.showStart = false; mountEditor(); }
  else if (!state.settings.showStartPage) {
    const first = state.ws.data.recent.find((id) => state.ws.page(id) && !state.ws.isDeleted(id)) ?? state.ws.rootPages('private')[0]?.id;
    if (first) openPage(first);
  } else {
    if (state.settings.restoreSession) restoreTabs();
    state.showStart = true;
  }
  renderToolbar();
  renderAll();
  reminders = Features.startReminders(app);
  registerWebApp();
  if (state.readOnly) notify('warn', t('notice.readOnlyInstance'));
  if (desktop) {
    await appWindow.show();
    await appWindow.setFocus();
    setTimeout(() => popups.prewarm('menu'), 400);
  }
  // The tutorial offer appears on the start page only: now if the app opened there, otherwise the
  // first time the start page is shown in this run.
  welcomePending = Boolean(state.settings.showWelcome && !globalThis.__MYCONCEPT_NO_WELCOME && !new URLSearchParams(location.search).has('nowelcome'));
  offerWelcomeOnStart();
}

/** The web version installs as an app (manifest + service worker) and works offline after the first visit. */
/** Phones: the sidebar is a drawer over the page (src/mobile.css). */
const isNarrow = () => globalThis.matchMedia?.('(max-width: 899px)').matches ?? false;
function toggleDrawer(open = !document.documentElement.classList.contains('drawer-open')) {
  document.documentElement.classList.toggle('drawer-open', open);
}

let reminders = null;

function registerWebApp() {
  if (desktop || !('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol) || /[?&]nosw\b/.test(location.search)) return;
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// ───────────────────────── calendar, AI, mail

function openCalendar() {
  const host = root.querySelector('#calendar-view');
  if (!host) return;
  closePeek();
  if (!state.calendar) state.calendar = new CalendarView(app, host, { onClose: () => closeCalendar() });
  host.hidden = false;
  root.classList.add('calendar-open');
  state.calendar.render();
  renderToolbarState();
}

function closeCalendar({ render = true } = {}) {
  if (!state.calendar) return;
  state.calendar.destroy();
  state.calendar = null;
  const host = root.querySelector('#calendar-view');
  if (host) host.hidden = true;
  root.classList.remove('calendar-open');
  if (render) renderToolbarState();
}

/** Ctrl+J / the AI button: the selected blocks, the line with the caret, or the page. */
function askAi(anchor = null) {
  const ed = editor();
  if (!ed) { app.ai.openAsk(anchor); return; }
  const ids = ed.selectedIds();
  if (ids.length) { app.ai.openForBlocks(ed, ids, anchor ?? ed.host.querySelector(`.block[data-id="${CSS.escape(ids[0])}"]`)); return; }
  const focus = ed.currentFocus();
  const field = focus?.blockId ? ed.fieldOf(focus.blockId) : null;
  const selection = document.getSelection();
  if (field && selection?.rangeCount && !selection.isCollapsed && field.contains(selection.anchorNode)) { const range = selection.getRangeAt(0).cloneRange(); app.ai.openForSelection(ed, field, range, range.toString()); return; }
  if (focus?.blockId) {
    const block = ed.find(focus.blockId)?.block;
    if (block && !plainText(block.text ?? '').trim()) { app.ai.openAtBlock(ed, focus.blockId, field ?? anchor); return; }
    app.ai.openForBlocks(ed, [focus.blockId], field ?? anchor);
    return;
  }
  const last = ed.page?.blocks.at(-1);
  if (last) app.ai.openAtBlock(ed, last.id, anchor ?? root.querySelector('#topbar [data-command="askAi"]'));
}

async function importEml() {
  const files = await chooseFiles({ accept: '.eml,message/rfc822', multiple: true });
  let last = null;
  for (const file of files) {
    try {
      const m = /^data:[^,]*?(;base64)?,(.*)$/s.exec(file.data ?? '');
      const raw = m ? (m[1] ? new TextDecoder('latin1').decode(Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0))) : decodeURIComponent(m[2])) : '';
      last = Features.emlToPage(app, raw) ?? last;
    } catch (error) { showError('error.import', error, file.name); }
  }
  if (last) { openPage(last.id); notify('success', t('notice.imported', { count: files.length })); }
}

/** Files given on the command line or dropped on the window. */
async function openPaths(paths) {
  for (const path of paths) {
    const ext = String(path).split('.').pop().toLowerCase();
    try {
      if (ext === 'myconcept') { await switchWorkspace({ path }); continue; }
      if (ext === 'mctpl') { const top = importTemplateFile(await native.readTextFile(path, 'import')); if (top) openPage(top.id); continue; }
      const kind = { md: 'markdown', markdown: 'markdown', txt: 'text', html: 'html', htm: 'html', csv: 'csv', tsv: 'csv', zip: 'zip' }[ext];
      if (!kind) continue;
      const file = kind === 'zip' ? { name: baseName(path), bytes: Uint8Array.from(atob(await native.readBase64File(path, 'import')), (c) => c.charCodeAt(0)) } : { name: baseName(path), text: await native.readTextFile(path, 'import') };
      let page = null;
      state.ws.change('op.import', () => { page = importFile(kind, file); });
      if (page) openPage(page.id);
    } catch (error) { showError('error.import', error, path); }
  }
}

// Test hook: the E2E suites drive the app through this (no effect on normal use).
window.__myconcept = {
  state, app, commands, run, popups, t, storage,
  menus: { MENUS, enabled: (id) => commandEnabled(id) },
  actions: { openPage, newPage, closeTab, peek, closePeek, saveNow, switchWorkspace, importFile, exportTree, useTemplate, templatePreview, openSearch, showStartPage, updateSettings, deletePage, duplicatePage, undo, redo, insertBlock, openMenubarMenu, importKind, mergeWorkspace, importTemplateFile },
  editor: () => state.editor,
  peekEditor: () => state.peekEditor,
  tutorial: () => tutorial,
  /** Working-together features for tests: the domain functions and the panels. */
  features: { Collab, Features, openCalendar, closeCalendar, calendar: () => state.calendar, askAi, viewAs, toggleSuggest, checkReminders: () => reminders?.tick() },
};

start()
  .catch((error) => showError('error.unexpected', error, 'start'))
  .finally(() => { if (desktop) appWindow.show().then(() => appWindow.setFocus()).catch(() => {}); });

export { app };
