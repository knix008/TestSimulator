// Main window: title row (icon · name · version, Home and the menus, the host name, panel toggles,
// window buttons), toolbar, Navigation (left), the page (centre: Dashboard, Clients, the settings
// pages), Details (right), Log · Chat · Transfers (bottom), status bar; and the start page.
// The same page runs in the desktop app (Tauri) and as the browser admin console (/admin).
import { getCurrentWindow, listen as listenEvent } from './platform/tauriapi.js';
import { ApiError, call, hasToken, host, isDesktop, login, logout, onEvent } from './platform/api.js';
import { switchFlag } from './flags.js';
import { getLanguage, setLanguage, t, formatBytes } from './i18n.js';
import { icon } from './icons.js';
import { bindSteppers } from './stepper.js';
import { applyFont, applyTheme, CUSTOM, DARK_THEMES, LIGHT_THEMES, randomThemeId, resolveTheme, SYSTEM, themeName } from './themes.js';
import { ANIMATIONS, defaultSettings, loadSettings, motionFactor, normalizeSettings, PANEL_MAX, PANEL_MIN, storeSettings, BOTTOM_MAX_SHARE } from './settings.js';
import { escapeHtml, isMac, keyLabel, pointerDrag } from './ui/dom.js';
import { AnimatedBackground } from './ui/background.js';
import { paintImage, pickImage, storedImage } from './ui/bgimage.js';
import { startBoard } from './ui/startboard.js';
import { captureScreen, dropCapture, playScreen, popupOptions, screenOptions } from './ui/transition.js';
import { closeMenu, closeTop, confirmPopup, findPopup, openPopup, setPopupEffect, showMenu } from './ui/popups.js';
import { clientsTable, ENCODING_NAMES, getPath, identityHtml, isSettingsPage, pageById, pageHtml, PAGES, setPath, uptime } from './pages.js';
import { refreshStartCards, startPageHtml } from './startpage.js';
import * as D from './dialogs.js';

const root = document.querySelector('#app');
const desktop = isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const VERSION = globalThis.__MYVNC_BUILD__?.version ?? '1.0.0';
const APP_ICON = new URL('../assets/icon-256.png', import.meta.url).href;
const h = escapeHtml;
const clone = (value) => JSON.parse(JSON.stringify(value));
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);

const state = {
  settings: loadSettings(),
  status: null,
  config: null,
  draft: null,
  dirty: false,
  clients: [],
  logs: [],
  chat: [],
  transfers: [],
  blocklist: [],
  displays: [],
  preview: null,
  selectedClient: null,
  showStart: false,
  maximized: false,
  minWidth: 0,
  online: true,
  logFilter: { level: 'all', text: '' },
  notice: null,
};
state.showStart = state.settings.showStartPage;
globalThis.__closeLabel = t('window.close');
setPopupEffect((kind) => popupOptions(state.settings, kind));

// ───────────────────────── small helpers

let noticeTimer = 0;
function notify(kind, text) {
  state.notice = { kind, text };
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderStatus(); }, 6000);
  renderStatus();
}

function errorText(error) {
  const code = error?.code ?? error?.message ?? String(error);
  return t(`error.${code}`, null, code);
}

function primaryAddress() {
  // A server that listens on one address (or only on this computer) is reached there.
  if (state.config?.loopbackOnly) return '127.0.0.1';
  const fixed = state.config?.listenAddress?.trim();
  if (fixed && fixed !== '0.0.0.0' && fixed !== '::') return fixed.includes(':') ? `[${fixed}]` : fixed;
  const list = (state.status?.addresses ?? []).filter((a) => !a.loopback);
  const v4 = list.find((a) => !a.ipv6) ?? list[0];
  return v4 ? (v4.ipv6 ? `[${v4.ip}]` : v4.ip) : 'localhost';
}

const chatListeners = new Set();

/** What the dialogs and pages need of the window. */
const app = {
  state,
  desktop,
  version: VERSION,
  call,
  notify,
  errorText,
  primaryAddress,
  updateSettings,
  resetSettings,
  testAddress,
  refreshBlocklist,
  onChat(fn) { chatListeners.add(fn); return () => chatListeners.delete(fn); },
  sendChat(id, text) {
    call('chat', { id, text }).catch((e) => notify('error', errorText(e)));
    state.chat.push({ client: id, name: '', text, incoming: false, at: Date.now() });
    chatChanged();
  },
  async saveConfigQuiet(patch) {
    if (!state.config) return;
    const next = { ...clone(state.config), ...patch };
    try { state.config = await call('setConfig', { config: next }); if (!state.dirty) state.draft = clone(state.config); } catch { /* not important */ }
  },
  withLanguage(lang, fn) { updateSettings({ language: lang }); fn(); },
};

// ───────────────────────── settings of this window

function updateSettings(patch) {
  const before = state.settings;
  state.settings = normalizeSettings({ ...state.settings, ...patch });
  storeSettings(state.settings);
  if (patch.language && patch.language !== before.language) {
    setLanguage(state.settings.language);
    globalThis.__closeLabel = t('window.close');
    host('set_language', { language: state.settings.language }).catch(() => {});
    renderAll(true);
    D.refreshWindowContents(app, shortcutList());
    return;
  }
  if ('theme' in patch || 'customTheme' in patch) applyTheme(resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme));
  if (['theme', 'customTheme', 'fontSize'].some((k) => k in patch)) D.refreshWindowContents(app, shortcutList());
  if ('fontSize' in patch) applyFont({ fontWeight: 400, fontStyle: 'normal', ...state.settings });
  if ('previewSeconds' in patch) schedulePreview();
  updateBackgroundState();
  if (['animation', 'backgroundKind', 'screenTransition', 'animationRandom', 'animationInterval', 'startCardOpacity', 'screenTransitionBack', 'showStartPage'].some((k) => k in patch) && state.showStart) renderStartPage();
  renderShellClasses();
  renderStatus();
  renderToolbarState();
}

function resetSettings() {
  const keep = { language: state.settings.language, startLayout: null };
  state.settings = normalizeSettings({ ...defaultSettings(keep.language), ...keep });
  storeSettings(state.settings);
  applyTheme(resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme));
  applyFont({ fontWeight: 400, fontStyle: 'normal', ...state.settings });
  renderAll(true);
}

// ───────────────────────── server data

async function refreshStatus() {
  try {
    state.status = await call('status');
    state.online = true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return needLogin();
    state.online = false;
  }
}

async function refreshConfig() {
  state.config = await call('getConfig');
  if (!state.dirty) state.draft = clone(state.config);
}

async function refreshClients() {
  try { state.clients = await call('clients'); } catch { /* offline */ }
}

async function refreshBlocklist() {
  try { state.blocklist = await call('blocklist'); } catch { state.blocklist = []; }
}

async function refreshLogs() {
  try {
    const after = state.logs.length ? state.logs[state.logs.length - 1].id : 0;
    const more = await call('logs', { after });
    state.logs.push(...more);
    if (state.logs.length > 2000) state.logs.splice(0, state.logs.length - 2000);
  } catch { /* offline */ }
}

let previewTimer = 0;
let previewBusy = false;
async function refreshPreview() {
  if (previewBusy || document.hidden) return;
  if (!state.status?.running) { state.preview = null; return; }
  previewBusy = true;
  try { state.preview = await call('preview', { width: 640 }); } catch { state.preview = null; }
  previewBusy = false;
  renderPreviewOnly();
}

function schedulePreview() {
  clearInterval(previewTimer);
  if (state.settings.previewSeconds > 0) previewTimer = setInterval(() => { if (wantsPreview()) refreshPreview(); }, state.settings.previewSeconds * 1000);
}

const wantsPreview = () => state.showStart || state.settings.page === 'dashboard';

function renderPreviewOnly() {
  for (const box of root.querySelectorAll('.preview-box')) {
    const p = state.preview;
    if (!p) continue;
    let img = box.querySelector('img');
    if (!img) { box.innerHTML = `<img alt="${h(t('card.preview'))}" /><span class="preview-size"></span>`; img = box.querySelector('img'); }
    img.src = `data:image/jpeg;base64,${p.jpeg}`;
    box.querySelector('.preview-size').textContent = `${p.width}×${p.height}`;
  }
}

// ───────────────────────── server events

function onServerEvent(event) {
  switch (event.type) {
    case 'log':
      state.logs.push(event);
      if (state.logs.length > 2000) state.logs.shift();
      appendLog(event);
      break;
    case 'status':
      state.status = event.status;
      renderLive();
      break;
    case 'clients':
      state.clients = event.clients;
      if (state.selectedClient && !state.clients.some((c) => c.id === state.selectedClient)) state.selectedClient = null;
      renderLive();
      break;
    case 'query':
      D.queryPopup(app, event);
      if (desktop) host('show_window').catch(() => {});
      break;
    case 'queryDone':
      findPopup(`query-${event.id}`)?.close('done');
      break;
    case 'chat':
      // What this window sent is already in the log (sendChat); the server repeats it per viewer.
      if (!event.incoming) break;
      state.chat.push(event);
      chatChanged();
      if (event.incoming && !findPopup('chat')) notify('info', t('notice.chat', { name: event.name, text: event.text }));
      break;
    case 'chatState':
      break;
    case 'transfer': {
      const key = `${event.client}:${event.name}`;
      const index = state.transfers.findIndex((x) => x.key === key && !x.finished);
      const item = { ...event, key, at: Date.now() };
      if (index >= 0) state.transfers[index] = item; else state.transfers.unshift(item);
      state.transfers.splice(200);
      if (state.settings.bottomTab === 'transfers') renderBottom();
      break;
    }
    case 'notify':
      notify('info', t(event.key, event.args));
      break;
    case 'connection':
      state.online = event.online;
      renderStatus();
      if (event.online && event.retry) reloadAll();
      break;
    default:
      break;
  }
}

function chatChanged() {
  for (const fn of chatListeners) fn();
  if (state.settings.bottomTab === 'chat') renderBottom();
}

// ───────────────────────── commands

const openUrl = (url) => (desktop ? host('open_url', { url }) : Promise.resolve(window.open(url, '_blank', 'noopener')));
const copyText = async (text) => {
  try { await navigator.clipboard.writeText(text); notify('success', t('notice.copied', { text })); } catch { notify('error', t('notice.copyFailed')); }
};

async function startServer() {
  try { await call('start'); notify('success', t('notice.started')); } catch (e) { notify('error', t('notice.startFailed', { error: errorText(e) })); }
  await refreshStatus();
  renderLive();
  refreshPreview();
}

async function stopServer() {
  if (state.clients.length && state.settings.confirmDisconnect) {
    const ok = await confirmPopup({ title: t('confirm.stopTitle'), message: t('confirm.stop', { n: state.clients.length }), ok: t('action.stop'), cancel: t('action.cancel'), danger: true, glyph: 'serverStop' });
    if (!ok) return;
  }
  await call('stop').catch((e) => notify('error', errorText(e)));
  notify('info', t('notice.stopped'));
  await refreshStatus();
  state.preview = null;
  renderLive();
}

async function restartServer() {
  try { await call('restart'); notify('success', t('notice.restarted')); } catch (e) { notify('error', errorText(e)); }
  await refreshStatus();
  renderLive();
}

async function applyDraft() {
  if (!state.dirty || !state.draft) return;
  try {
    state.config = await call('setConfig', { config: state.draft });
    state.draft = clone(state.config);
    state.dirty = false;
    notify('success', t('notice.applied'));
    await refreshStatus();
  } catch (e) {
    notify('error', t('notice.applyFailed', { error: errorText(e) }));
  }
  renderAll();
}

function revertDraft() {
  state.draft = clone(state.config);
  state.dirty = false;
  renderAll();
  notify('info', t('notice.reverted'));
}

async function defaultsForPage() {
  const page = state.settings.page;
  if (!isSettingsPage(page)) return;
  const ok = await confirmPopup({ title: t('action.defaultsPage'), message: t('confirm.defaults', { page: t(`page.${page}`) }), ok: t('action.defaultsPage'), cancel: t('action.cancel'), glyph: 'refresh' });
  if (!ok) return;
  const defaults = await call('defaults');
  const KEYS = {
    connection: ['startListening', 'port', 'loopbackOnly', 'ipv6', 'listenAddress', 'extraPorts', 'repeater'],
    security: ['auth', 'encryption', 'secRsaAes', 'secVencrypt', 'secTight', 'secVnc', 'blacklist', 'blacklistThreshold', 'blacklistSeconds', 'protectSettings'],
    users: [],
    access: ['accessRules', 'defaultAction', 'queryConnect', 'querySeconds', 'queryDefault', 'queryViewOnlyButton'],
    sharing: ['shareMode', 'nonshared', 'maxClients', 'idleSeconds', 'disconnectAction', 'notifyConnect'],
    input: ['viewOnly', 'allowKeyboard', 'allowPointer', 'rawKeyboard', 'blockRemoteOnLocal', 'localInactivitySeconds', 'blockLocalInput', 'clipboardToClient', 'clipboardFromClient'],
    display: ['display', 'capture', 'desktopName', 'removeWallpaper', 'region', 'pollMs', 'maxFps', 'cursorShape', 'drawCursor'],
    encodings: ['encodings', 'jpeg', 'defaultQuality', 'defaultCompress'],
    files: ['fileTransfer', 'fileUpload', 'fileDownload', 'fileRoot', 'chat'],
    web: ['httpEnabled', 'httpPort', 'webViewer', 'webAdmin', 'webHttps'],
    logging: ['logLevel', 'logToFile', 'logFile'],
    startup: ['startListening'],
  }[page] ?? [];
  for (const key of KEYS) state.draft[key] = clone(defaults[key]);
  markDirty();
  renderCenter();
}

async function disconnectClient(id) {
  const c = state.clients.find((x) => x.id === id);
  if (state.settings.confirmDisconnect) {
    const ok = await confirmPopup({ title: t('action.disconnect'), message: t('confirm.disconnect', { address: c?.address ?? id }), ok: t('action.disconnect'), cancel: t('action.cancel'), danger: true, glyph: 'disconnect' });
    if (!ok) return;
  }
  await call('disconnect', { id }).catch((e) => notify('error', errorText(e)));
}

async function disconnectAll() {
  if (!state.clients.length) return;
  if (state.settings.confirmDisconnect) {
    const ok = await confirmPopup({ title: t('action.disconnectAll'), message: t('confirm.disconnectAll', { n: state.clients.length }), ok: t('action.disconnectAll'), cancel: t('action.cancel'), danger: true, glyph: 'disconnectAll' });
    if (!ok) return;
  }
  await call('disconnectAll').catch((e) => notify('error', errorText(e)));
}

async function setPassword(kind) {
  const password = await D.passwordPopup(app, kind);
  if (password == null) return;
  try {
    state.status = await call('setPassword', { kind, password });
    await refreshConfig();
    notify('success', t('notice.passwordSaved'));
  } catch (e) { notify('error', errorText(e)); }
  renderAll();
}

async function clearPassword(kind) {
  const ok = await confirmPopup({ title: t('password.clear'), message: t('confirm.clearPassword', { kind: t(`password.${kind}`) }), ok: t('password.clear'), cancel: t('action.cancel'), danger: true, glyph: 'trash' });
  if (!ok) return;
  state.status = await call('setPassword', { kind, password: '' }).catch(() => state.status);
  renderAll();
}

function goPage(id) {
  closeMenu();
  if (state.showStart) showStartPage(false);
  updateSettings({ page: id });
  renderAll();
  if (id === 'dashboard') refreshPreview();
  if (id === 'security') refreshBlocklist().then(renderCenter);
}

function shuffleBackground() {
  const kinds = ANIMATIONS.filter((k) => k !== state.settings.animation);
  updateSettings({ animation: kinds[Math.floor(Math.random() * kinds.length)], backgroundKind: 'animated' });
}

/** A picture of one's own behind the start page (ui/bgimage.js); a moving background tile takes it away. */
async function chooseStartImage() {
  try {
    const picked = await pickImage();
    if (!picked) return;
    if (state.settings.backgroundKind === 'image') renderStartPage();
    else updateSettings({ backgroundKind: 'image' });
    notify('success', t('notice.background', { name: picked.name }));
  } catch {
    notify('error', t('error.background'));
  }
}

/** "Random at start": each start of the program shows another moving background. */
function randomStartBackground() {
  if (!state.settings.animationRandom || state.settings.backgroundKind !== 'animated') return;
  const kinds = ANIMATIONS.filter((k) => k !== state.settings.animation);
  state.settings.animation = kinds[Math.floor(Math.random() * kinds.length)];
  storeSettings(state.settings);
}

async function exitApp() {
  if (desktop) {
    if (state.clients.length && state.settings.confirmDisconnect) {
      const ok = await confirmPopup({ title: t('confirm.exitTitle'), message: t('confirm.exit', { n: state.clients.length }), ok: t('action.exit'), cancel: t('action.cancel'), danger: true, glyph: 'exit' });
      if (!ok) return;
    }
    host('app_exit').catch(() => {});
  } else {
    logout();
    location.reload();
  }
}

/** The settings (without passwords) as a JSON file. */
async function exportSettings() {
  const text = JSON.stringify(state.config, null, 2);
  if (desktop) {
    const path = await host('save_text_file', { text, name: 'myvncserver-settings.json' });
    if (path) notify('success', t('notice.exported', { path }));
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: 'myvncserver-settings.json' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Reads a settings file into the draft (Apply sends it; passwords stay as they are). */
function importSettings() {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data || typeof data !== 'object' || !('port' in data)) throw new Error('format');
      const defaults = await call('defaults');
      state.draft = { ...clone(defaults), ...data, users: (data.users ?? []).map((u) => ({ ...u, salt: '', hash: '' })) };
      markDirty();
      if (state.showStart) showStartPage(false);
      renderAll();
      notify('success', t('notice.imported', { name: file.name }));
    } catch {
      notify('error', t('notice.importFailed', { name: file.name }));
    }
  });
  input.click();
}

const commands = {
  home: { glyph: 'home', label: 'menu.home', run: () => showStartPage(!state.showStart) },
  start: { glyph: 'serverStart', label: 'action.start', key: 'F5', enabled: () => state.status && !state.status.running, run: startServer },
  stop: { glyph: 'serverStop', label: 'action.stop', key: 'Shift+F5', enabled: () => Boolean(state.status?.running), run: stopServer },
  restart: { glyph: 'serverRestart', label: 'action.restart', key: 'Ctrl+Shift+F5', enabled: () => Boolean(state.status?.running), run: restartServer },
  apply: { glyph: 'save', label: 'action.apply', key: 'Ctrl+S', enabled: () => state.dirty, run: applyDraft },
  revert: { glyph: 'undo', label: 'action.revert', key: 'Ctrl+Z', enabled: () => state.dirty, run: revertDraft },
  defaultsPage: { glyph: 'refresh', label: 'action.defaultsPage', enabled: () => isSettingsPage(state.settings.page) && !state.showStart, run: defaultsForPage },
  exportSettings: { glyph: 'exportFile', label: 'action.exportSettings', enabled: () => Boolean(state.config), run: exportSettings },
  importSettings: { glyph: 'importFile', label: 'action.importSettings', run: importSettings },
  disconnectAll: { glyph: 'disconnectAll', label: 'action.disconnectAll', enabled: () => state.clients.length > 0, run: disconnectAll },
  reverse: { glyph: 'reverseConnect', label: 'action.reverse', key: 'Ctrl+R', enabled: () => Boolean(state.status?.running), run: () => D.reversePopup(app) },
  chatAll: { glyph: 'chat', label: 'action.chatAll', enabled: () => state.clients.length > 0, run: () => D.chatPopup(app, 0) },
  password: { glyph: 'password', label: 'action.setPassword', run: () => setPassword('full') },
  viewPassword: { glyph: 'viewOnly', label: 'action.setViewPassword', run: () => setPassword('view') },
  adminPassword: { glyph: 'admin', label: 'action.setAdminPassword', run: () => setPassword('admin') },
  clearBlocklist: { glyph: 'ban', label: 'action.clearBlocklist', run: async () => { await call('clearBlocklist'); await refreshBlocklist(); notify('success', t('notice.blocklistCleared')); renderCenter(); } },
  webViewer: { glyph: 'webViewer', label: 'link.webViewer', enabled: () => Boolean(state.status?.running && state.status?.bound?.httpPort && state.config?.webViewer), run: () => openUrl(`http://localhost:${state.status.bound.httpPort}/`) },
  webAdmin: { glyph: 'webAdmin', label: 'link.webAdmin', enabled: () => Boolean(state.status?.running && state.status?.bound?.httpPort && state.config?.webAdmin), run: () => openUrl(`http://localhost:${state.status.bound.httpPort}/admin`) },
  copyAddress: { glyph: 'copyAddress', label: 'action.copyAddress', run: () => copyText(`${primaryAddress()}:${state.status?.bound?.rfbPort || state.config?.port || 5900}`) },
  refreshPreview: { glyph: 'refresh', label: 'action.refreshPreview', enabled: () => Boolean(state.status?.running), run: refreshPreview },
  testAddress: { glyph: 'search', label: 'action.testAddress', run: () => D.testAddressPopup(app) },
  leftPanel: { glyph: 'panelLeft', label: 'action.leftPanel', key: 'Ctrl+1', checked: () => state.settings.showLeftPanel, enabled: () => !state.showStart, run: () => updateSettings({ showLeftPanel: !state.settings.showLeftPanel }) },
  bottomPanel: { glyph: 'panelBottom', label: 'action.bottomPanel', key: 'Ctrl+J', checked: () => state.settings.showBottomPanel, enabled: () => !state.showStart, run: () => updateSettings({ showBottomPanel: !state.settings.showBottomPanel }) },
  rightPanel: { glyph: 'panelRight', label: 'action.rightPanel', key: 'Ctrl+2', checked: () => state.settings.showRightPanel, enabled: () => !state.showStart, run: () => updateSettings({ showRightPanel: !state.settings.showRightPanel }) },
  statusBar: { glyph: 'statusBar', label: 'action.statusBar', checked: () => state.settings.showStatusBar, run: () => updateSettings({ showStatusBar: !state.settings.showStatusBar }) },
  theme: { glyph: 'palette', label: 'action.themeRandom', run: () => { const id = randomThemeId(state.settings.theme); updateSettings({ theme: id }); notify('info', t('notice.theme', { name: themeName(id, getLanguage()) })); } },
  themeMenu: { glyph: 'chevronDown', label: 'action.themeChoose', run: (ctx) => themeMenu(ctx?.anchor ?? root.querySelector('[data-command="themeMenu"]')) },
  language: { glyph: 'globe', label: 'action.language', key: 'Ctrl+L', run: () => updateSettings({ language: getLanguage() === 'ko' ? 'en' : 'ko' }) },
  preferences: { glyph: 'gear', label: 'action.preferences', key: 'Ctrl+,', run: () => D.preferencesPopup(app) },
  about: { glyph: 'info', label: 'action.about', run: () => D.aboutPopup(app) },
  guide: { glyph: 'userGuide', label: 'action.userGuide', key: 'F1', run: () => D.docPopup(app, 'UsersGuide') },
  tutorial: { glyph: 'tutorialDoc', label: 'action.tutorialDoc', run: () => D.docPopup(app, 'Tutorial') },
  welcome: { glyph: 'bulb', label: 'welcome.title', enabled: () => state.showStart, run: openWelcome },
  shortcuts: { glyph: 'keyboard', label: 'action.shortcuts', run: () => D.shortcutsPopup(app, shortcutList()) },
  exit: { glyph: 'exit', label: () => (desktop ? 'action.exit' : 'action.logout'), run: exitApp },
  hide: { glyph: 'tray', label: 'action.hideToTray', enabled: () => desktop, run: () => host('hide_window') },
};
for (const page of PAGES) commands[`page:${page.id}`] = { glyph: page.glyph, label: `page.${page.id}`, key: page.key ? `Alt+${page.key}` : '', checked: () => !state.showStart && state.settings.page === page.id, run: () => goPage(page.id) };

const labelOf = (id) => { const l = commands[id]?.label; return t(typeof l === 'function' ? l() : l); };
const commandEnabled = (id) => (commands[id]?.enabled ? commands[id].enabled() : true);
function commandTip(id) {
  const c = commands[id];
  if (!c) return '';
  const key = c.key ? ` (${keyLabel(c.key)})` : '';
  return `${labelOf(id)}${key}`;
}

async function run(id, context) {
  const c = commands[id];
  if (!c || !commandEnabled(id)) return;
  closeMenu();
  try { await c.run(context); } catch (e) { notify('error', errorText(e)); }
  renderToolbarState();
}

function shortcutList() {
  return Object.entries(commands).filter(([, c]) => c.key).map(([id, c]) => [keyLabel(c.key), typeof c.label === 'function' ? c.label() : c.label, c.glyph]).concat([['Esc', 'shortcut.escape', 'close']]);
}

// ───────────────────────── menus and toolbar

const MENUS = {
  server: ['start', 'stop', 'restart', '-', 'apply', 'revert', 'defaultsPage', '-', 'exportSettings', 'importSettings', '-', 'hide', 'exit'],
  clients: ['page:clients', '-', 'reverse', 'chatAll', 'disconnectAll', '-', 'clearBlocklist'],
  view: [...PAGES.map((p) => `page:${p.id}`), '-', 'leftPanel', 'bottomPanel', 'rightPanel', 'statusBar'],
  tools: ['password', 'viewPassword', 'adminPassword', '-', 'testAddress', 'copyAddress', 'webViewer', 'webAdmin', '-', 'preferences'],
  help: ['guide', 'tutorial', 'welcome', 'shortcuts', '-', 'about'],
};
const MENU_ICONS = { server: 'monitorShare', clients: 'users', view: 'eye', tools: 'key', help: 'question' };

const TOOLBAR = [
  ['start', 'stop', 'restart'],
  ['apply', 'revert'],
  ['page:dashboard', 'page:clients', 'page:security', 'page:access'],
  ['reverse', 'chatAll', 'disconnectAll'],
  ['password', 'copyAddress', 'webViewer'],
];
const TOOLBAR_RIGHT = ['themeSplit', 'language', 'preferences', 'about'];
const TITLE_PANEL_TOGGLES = ['leftPanel', 'bottomPanel', 'rightPanel'];

function menuItems(ids) {
  return ids.filter((id, i) => id !== '-' || (i > 0 && ids[i - 1] !== '-')).map((id) => (id === '-' ? '-' : {
    label: labelOf(id),
    glyph: commands[id].glyph,
    key: commands[id].key ? keyLabel(commands[id].key) : '',
    disabled: !commandEnabled(id),
    checked: commands[id].checked ? commands[id].checked() : undefined,
    danger: id === 'exit' || id === 'disconnectAll',
    run: () => run(id),
  }));
}

function openMenu(name, anchor) {
  const button = anchor ?? root.querySelector(`[data-menu="${name}"]`);
  button?.classList.add('open');
  showMenu(menuItems(MENUS[name]), button, { onClose: () => button?.classList.remove('open') });
}

function themeMenu(anchor) {
  const L = getLanguage();
  const swatch = (th) => `<span class="theme-swatch">${th.swatch.map((c) => `<i style="background:${c}"></i>`).join('')}</span>`;
  const item = (th) => ({ label: themeName(th.id, L), html: swatch(th), checked: state.settings.theme === th.id, run: () => updateSettings({ theme: th.id }) });
  showMenu([
    { label: themeName(SYSTEM, L), glyph: 'sun', checked: state.settings.theme === SYSTEM, run: () => updateSettings({ theme: SYSTEM }) },
    { label: themeName(CUSTOM, L), glyph: 'palette', checked: state.settings.theme === CUSTOM, run: () => updateSettings({ theme: CUSTOM }) },
    '-',
    { grid: true, title: t('pref.darkThemes'), glyph: 'moon', columns: 2, items: DARK_THEMES.map(item) },
    { grid: true, title: t('pref.lightThemes'), glyph: 'sun', columns: 2, items: LIGHT_THEMES.map(item) },
    '-',
    { label: t('action.themeRandom'), glyph: 'dice', run: () => run('theme') },
    { label: t('action.themeSettings'), glyph: 'gear', run: () => D.preferencesPopup(app, 'appearance') },
  ], anchor, { className: 'theme-menu' });
}

function renderShell() {
  root.innerHTML = `
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <aside id="left-panel" class="side-panel" aria-label="${h(t('panel.navigation'))}"></aside>
      <div class="splitter vertical panel-split" data-split="left" title="${h(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <section id="center">
        <div id="center-body">
          <div id="view-host" class="view-host"></div>
          <div id="start-page" hidden></div>
        </div>
        <div class="splitter horizontal bottom-split" data-split="bottom" title="${h(t('tip.bottomSplitter'))}" role="separator" aria-orientation="horizontal"></div>
        <section id="bottom-panel" aria-label="${h(t('panel.bottom'))}"></section>
      </section>
      <div class="splitter vertical panel-split" data-split="right" title="${h(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <aside id="right-panel" class="side-panel" aria-label="${h(t('panel.details'))}"></aside>
    </main>
    <footer id="statusbar" role="status"></footer>
    ${desktop ? `<div class="resize-grip" data-resize-grip title="${h(t('tip.resize'))}" aria-label="${h(t('tip.resize'))}" role="separator">${icon('grip')}</div>` : `<div class="resize-grip static" aria-hidden="true">${icon('grip')}</div>`}`;
}

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  const home = `<button class="menubar-item menubar-home ${state.showStart ? 'current' : ''}" data-command="home" title="${h(t('tip.home'))}" aria-label="${h(t('menu.home'))}" aria-pressed="${state.showStart}">${icon('home')}<span>${h(t('menu.home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  const brand = `<div class="app-brand" data-window-drag title="${h(`MyVNCServer v${VERSION}`)}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyVNCServer</span><span class="app-brand-version" data-window-drag>v${h(VERSION)}</span></div>`;
  const s = state.status;
  const project = `<span class="app-brand-project ${s ? '' : 'empty'} ${state.dirty ? 'dirty' : ''}" data-window-drag title="${h(s ? `${s.host} · ${t(s.running ? 'status.running' : 'status.stopped')}${state.dirty ? ` (${t('settings.unsaved')})` : ''}` : '')}"><i class="run-dot ${s?.running ? 'on' : 'off'}" data-window-drag></i><span class="app-brand-project-name" data-window-drag>${h(s?.host ?? '')}</span><span class="app-brand-dirty" data-window-drag>●</span></span>`;
  const panels = `<div class="title-panel-toggles" role="group" aria-label="${h(t('menu.view'))}">${TITLE_PANEL_TOGGLES.map((id) => `<button class="tool-button title-toggle" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${icon(commands[id].glyph)}</button>`).join('')}</div>`;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${h(t(key))}" aria-label="${h(t(key))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : '';
  menubar.innerHTML = brand + home + Object.keys(MENUS).map((name) => `<button class="menubar-item" data-menu="${name}" role="menuitem" aria-haspopup="true" title="${h(t(`menu.${name}`))}">${icon(MENU_ICONS[name])}<span>${h(t(`menu.${name}`))}</span></button>`).join('')
    + `${project}<div class="menubar-drag" data-window-drag></div>${panels}${controls}`;
}

let toolbarLanguage = null;
function renderToolbar() {
  const toolbar = root.querySelector('#toolbar');
  toolbarLanguage = getLanguage();
  const plain = (id) => {
    const glyph = id === 'language' ? switchFlag(getLanguage()) : icon(commands[id].glyph);
    return `<button class="tool-button" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${glyph}</button>`;
  };
  const button = (id) => {
    if (id === 'themeSplit') return `<span class="split-button">${plain('theme')}<button class="tool-button split-arrow" data-command="themeMenu" title="${h(commandTip('themeMenu'))}" aria-label="${h(t('action.themeChoose'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    if (id === 'start' || id === 'stop') return `<button class="tool-button tool-labeled" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(labelOf(id))}">${icon(commands[id].glyph)}<span>${h(labelOf(id))}</span></button>`;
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
    element.title = id === 'home' ? t('tip.home') : commandTip(id);
    const checked = commands[id]?.checked?.();
    element.classList.toggle('active', Boolean(checked));
    if (checked !== undefined) element.setAttribute('aria-pressed', String(Boolean(checked)));
  }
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

/** The window is never narrower than the title row or the toolbar (measured as laid out). */
function updateMinimumWidth() {
  requestAnimationFrame(() => {
    const toolbar = root.querySelector('#toolbar');
    if (!toolbar) return;
    const style = getComputedStyle(toolbar);
    const tools = rowNeed(root.querySelector('.toolbar-inner')) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const width = Math.ceil(Math.max(rowNeed(root.querySelector('#menubar')), tools, 960));
    if (Math.abs(width - state.minWidth) < 1) return;
    state.minWidth = width;
    document.documentElement.style.setProperty('--min-width', `${width}px`);
    host('set_min_size', { width, height: 640 }).catch(() => {});
  });
}

// ───────────────────────── left: navigation

function panelHeader(glyph, title, fold) {
  return `<div class="panel-header">${icon(glyph)}<span>${h(title)}</span><button class="icon-button panel-fold" data-command="${fold}" title="${h(commandTip(fold))}" aria-label="${h(labelOf(fold))}">${icon(commands[fold].glyph)}</button></div>`;
}

function renderLeft() {
  const panel = root.querySelector('#left-panel');
  if (!state.settings.showLeftPanel) {
    panel.innerHTML = `<div class="panel-rail"><button class="rail-button panel-fold expand" data-command="leftPanel" title="${h(commandTip('leftPanel'))}" aria-label="${h(labelOf('leftPanel'))}">${icon('panelLeft')}</button>
      ${PAGES.map((p) => `<button class="rail-button ${state.settings.page === p.id ? 'active' : ''}" data-command="page:${p.id}" title="${h(t(`page.${p.id}`))}" aria-label="${h(t(`page.${p.id}`))}">${icon(p.glyph)}<span class="rail-label">${h(t(`page.${p.id}`))}</span></button>`).join('')}</div>`;
    return;
  }
  const group = (name) => `<div class="panel-section"><h3>${icon(name === 'overview' ? 'dashboard' : 'gear')}<span>${h(t(`nav.${name}`))}</span></h3><div class="view-list">
    ${PAGES.filter((p) => p.group === name).map((p) => `<button class="view-button ${state.settings.page === p.id ? 'active' : ''}" data-command="page:${p.id}" title="${h(t(`page.${p.id}.desc`))}">${icon(p.glyph)}<span>${h(t(`page.${p.id}`))}</span>${p.id === 'clients' ? `<span class="nav-count">${state.clients.length}</span>` : ''}${p.id === 'access' && state.blocklist.length ? `<span class="nav-count warn">${state.blocklist.length}</span>` : ''}</button>`).join('')}</div></div>`;
  panel.innerHTML = `${panelHeader('menu', t('panel.navigation'), 'leftPanel')}${group('overview')}${group('settings')}
    <div class="panel-hint">${icon('info')}<span>${h(t(state.dirty ? 'nav.hintDirty' : 'nav.hint'))}</span></div>`;
}

// ───────────────────────── centre: the page

function renderCenter() {
  const hostEl = root.querySelector('#view-host');
  if (state.showStart) { hostEl.innerHTML = ''; return; }
  const scroll = hostEl.querySelector('.page-scroll')?.scrollTop ?? 0;
  const samePage = hostEl.querySelector('.page')?.dataset.page === state.settings.page;
  hostEl.innerHTML = pageHtml(app, state.settings.page);
  if (samePage) hostEl.querySelector('.page-scroll').scrollTop = scroll;
  bindSteppers(hostEl, (key, value) => setDraft(key, value));
}

function markDirty() {
  state.dirty = JSON.stringify(state.draft) !== JSON.stringify(state.config);
  renderLeft();
  renderToolbarState();
  renderMenubar();
  renderToolbarState();
  const foot = root.querySelector('.page-foot');
  if (foot) {
    foot.classList.toggle('dirty', state.dirty);
    foot.querySelector('.page-foot-text').innerHTML = `${icon(state.dirty ? 'edit' : 'check')}<span>${h(t(state.dirty ? 'settings.unsaved' : 'settings.saved'))}</span>`;
    for (const b of foot.querySelectorAll('[data-command="apply"], [data-command="revert"]')) b.disabled = !state.dirty;
  }
}

/** A change on a settings page: into the draft; rows that depend on it are drawn again. */
function setDraft(path, value, { redraw = true } = {}) {
  if (!state.draft) return;
  setPath(state.draft, path, value);
  markDirty();
  if (redraw) renderCenter();
}

function onFieldChange(target) {
  const path = target.dataset.field;
  if (!path) return;
  let value;
  if (target.dataset.kind === 'bool') value = target.checked;
  else if (target.dataset.kind === 'number') value = Number(target.value) || 0;
  else value = target.value;
  if (target.dataset.validate === 'rule') {
    call('validRule', { pattern: value }).then((ok) => target.classList.toggle('invalid', !ok)).catch(() => {});
  }
  setDraft(path, value, { redraw: target.tagName === 'SELECT' || target.type === 'checkbox' });
}

function testAddress(address) {
  const rules = state.draft?.accessRules ?? [];
  const ip = parseIp(address);
  if (!ip) return null;
  for (let i = 0; i < rules.length; i += 1) {
    const r = rules[i];
    if (r.enabled && ruleMatches(r.pattern, ip)) return { action: r.action, rule: i + 1, pattern: r.pattern };
  }
  return { action: state.draft?.defaultAction ?? 'allow', rule: 0 };
}

// IPv4 only for the quick test in the window (the server checks IPv6 too).
function parseIp(text) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text.trim());
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : null;
}
const ipNum = (p) => ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
function ruleMatches(pattern, ip) {
  const p = pattern.trim();
  if (p === '*' || p === '') return true;
  if (p.includes('/')) {
    const [base, bits] = p.split('/');
    const b = parseIp(base);
    const n = Number(bits);
    if (!b || !(n >= 0 && n <= 32)) return false;
    const mask = n === 0 ? 0 : (0xffffffff << (32 - n)) >>> 0;
    return ((ipNum(b) & mask) >>> 0) === ((ipNum(ip) & mask) >>> 0);
  }
  if (p.includes('-')) {
    const [a, b] = p.split('-').map((x) => parseIp(x));
    return Boolean(a && b) && ipNum(ip) >= ipNum(a) && ipNum(ip) <= ipNum(b);
  }
  const parts = p.split('.');
  return parts.length === 4 && parts.every((part, i) => part === '*' || Number(part) === ip[i]);
}

async function onPageAction(target) {
  const action = target.dataset.pageAction;
  const value = target.dataset.value;
  const d = state.draft;
  switch (action) {
    case 'password': return setPassword(value);
    case 'password-clear': return clearPassword(value);
    case 'copy': return copyText(value);
    case 'open-url': return openUrl(value);
    case 'add-extra-port':
      d.extraPorts.push({ port: Math.max(5901, ...d.extraPorts.map((p) => p.port + 1)), x: 0, y: 0, width: 800, height: 600, enabled: true });
      return setDraft('extraPorts', d.extraPorts);
    case 'remove-extra-port': d.extraPorts.splice(Number(value), 1); return setDraft('extraPorts', d.extraPorts);
    case 'add-user': {
      const user = await D.userPopup(app);
      if (!user) return undefined;
      d.users.push({ name: user.name, permissions: user.permissions, enabled: true, salt: '', hash: '' });
      // The password is stored by the server: apply first, then set it.
      setDraft('users', d.users);
      await applyDraft();
      await call('setUserPassword', { name: user.name, password: user.password }).catch((e) => notify('error', errorText(e)));
      return notify('success', t('notice.userAdded', { name: user.name }));
    }
    case 'remove-user': {
      const u = d.users[Number(value)];
      const ok = await confirmPopup({ title: t('action.remove'), message: t('confirm.removeUser', { name: u.name }), ok: t('action.remove'), cancel: t('action.cancel'), danger: true, glyph: 'trash' });
      if (!ok) return undefined;
      d.users.splice(Number(value), 1);
      return setDraft('users', d.users);
    }
    case 'user-password': {
      const u = d.users[Number(value)];
      const password = await D.passwordPopup(app, 'user', { name: u.name });
      if (password == null) return undefined;
      if (state.dirty) await applyDraft();
      await call('setUserPassword', { name: u.name, password }).then(() => notify('success', t('notice.passwordSaved'))).catch((e) => notify('error', errorText(e)));
      return undefined;
    }
    case 'use-users': return setDraft('auth', 'users');
    case 'add-rule': d.accessRules.push({ pattern: '192.168.0.0/16', action: 'allow', enabled: true, note: '' }); return setDraft('accessRules', d.accessRules);
    case 'remove-rule': d.accessRules.splice(Number(value), 1); return setDraft('accessRules', d.accessRules);
    case 'rule-up': case 'rule-down': {
      const i = Number(value);
      const j = action === 'rule-up' ? i - 1 : i + 1;
      [d.accessRules[i], d.accessRules[j]] = [d.accessRules[j], d.accessRules[i]];
      return setDraft('accessRules', d.accessRules);
    }
    case 'test-rule': return D.testAddressPopup(app);
    case 'service-install': case 'service-uninstall': case 'service-start': case 'service-stop': case 'service-copy-settings': {
      const verb = action.slice(8);
      if (verb === 'uninstall') {
        const ok = await confirmPopup({ title: t('service.uninstall'), message: t('confirm.serviceUninstall'), ok: t('service.uninstall'), cancel: t('action.cancel'), danger: true, glyph: 'trash' });
        if (!ok) return undefined;
      }
      state.serviceBusy = verb;
      renderAll();
      try {
        await host('service_action', { action: verb });
        notify('success', t(`notice.service.${verb}`));
      } catch (e) {
        if (String(e?.message ?? e) !== 'cancelled') notify('error', t('notice.serviceFailed', { error: errorText(e) }));
      } finally {
        state.serviceBusy = '';
        await refreshService();
        renderAll();
      }
      return undefined;
    }
    case 'show-blocklist': await refreshBlocklist(); return D.blocklistPopup(app);
    case 'clear-blocklist': return run('clearBlocklist');
    case 'enc-up': case 'enc-down': {
      const list = d.encodings;
      const i = list.indexOf(value);
      const j = action === 'enc-up' ? i - 1 : i + 1;
      if (i < 0 || j < 0 || j >= list.length) return undefined;
      [list[i], list[j]] = [list[j], list[i]];
      return setDraft('encodings', list);
    }
    default: return undefined;
  }
}

// ───────────────────────── right: details

function renderRight() {
  const panel = root.querySelector('#right-panel');
  if (!state.settings.showRightPanel) {
    panel.innerHTML = `<div class="panel-rail"><button class="rail-button panel-fold expand" data-command="rightPanel" title="${h(commandTip('rightPanel'))}" aria-label="${h(labelOf('rightPanel'))}">${icon('panelRight')}</button>
      <button class="rail-button" data-command="page:dashboard" title="${h(t('panel.server'))}">${icon('monitorShare')}</button>
      <button class="rail-button" data-command="page:clients" title="${h(t('card.clients'))}">${icon('users')}<span class="rail-label">${state.clients.length}</span></button></div>`;
    return;
  }
  const c = state.clients.find((x) => x.id === state.selectedClient);
  const s = state.status ?? {};
  let body;
  if (c) {
    body = `<div class="panel-section"><h3>${icon('monitor')}<span>${h(t('details.client'))}</span></h3>
      <dl class="about-table details">
        <dt>${icon('ipAddress')}<span>${h(t('col.address'))}</span></dt><dd class="mono" title="${h(c.address)}">${h(c.address)}</dd>
        <dt>${icon('user')}<span>${h(t('col.user'))}</span></dt><dd>${h(c.user || '—')}</dd>
        <dt>${icon('shieldLock')}<span>${h(t('col.method'))}</span></dt><dd>${h(c.method)}${c.encrypted ? ` · ${h(t('details.encrypted'))}` : ''}</dd>
        <dt>${icon('network')}<span>${h(t('details.via'))}</span></dt><dd>${h(t(`via.${c.via}`))}${c.websocket ? ' · WebSocket' : ''}</dd>
        <dt>${icon('encodings')}<span>${h(t('details.protocol'))}</span></dt><dd>${h(c.protocol)}</dd>
        <dt>${icon('encodings')}<span>${h(t('col.encoding'))}</span></dt><dd title="${h(c.encodings.join(', '))}">${h(c.encoding || '—')}</dd>
        <dt>${icon('monitor')}<span>${h(t('details.size'))}</span></dt><dd>${c.width}×${c.height}</dd>
        <dt>${icon('frameRate')}<span>${h(t('col.fps'))}</span></dt><dd>${c.fps.toFixed(1)} · ${h(t('details.updates', { n: c.updates }))}</dd>
        <dt>${icon('download')}<span>${h(t('details.in'))}</span></dt><dd>${h(formatBytes(c.bytesIn))}</dd>
        <dt>${icon('upload')}<span>${h(t('details.out'))}</span></dt><dd>${h(formatBytes(c.bytesOut))}</dd>
        <dt>${icon('clock')}<span>${h(t('col.time'))}</span></dt><dd>${c.connectedAt ? uptime(c.connectedAt) : '—'}</dd>
        <dt>${icon('sharing')}<span>${h(t('details.shared'))}</span></dt><dd>${h(t(c.shared ? 'answer.yes' : 'answer.no'))}</dd>
      </dl></div>
      <div class="panel-section"><h3>${icon('shield')}<span>${h(t('user.permissions'))}</span></h3><div class="chips">${['keyboard', 'pointer', 'clipboard', 'fileTransfer', 'chat'].map((p) => `<span class="chip ${c.permissions[p] && !c.viewOnly ? 'on' : 'off'}">${h(t(`perm.${p}`))}</span>`).join('')}</div></div>
      <div class="panel-section details-actions">
        <button class="button" data-client-action="viewOnly" data-value="${c.id}">${icon(c.viewOnly ? 'control' : 'viewOnly')}<span>${h(t(c.viewOnly ? 'action.allowControl' : 'action.makeViewOnly'))}</span></button>
        <button class="button" data-client-action="chat" data-value="${c.id}">${icon('chat')}<span>${h(t('action.chatWith'))}</span></button>
        <button class="button danger" data-client-action="disconnect" data-value="${c.id}">${icon('disconnect')}<span>${h(t('action.disconnect'))}</span></button>
      </div>`;
  } else {
    body = `<div class="panel-section"><h3>${icon('monitorShare')}<span>${h(t('panel.server'))}</span></h3>
      <dl class="about-table details">
        <dt>${icon(s.running ? 'serverStart' : 'serverStop')}<span>${h(t('col.state'))}</span></dt><dd><span class="badge ${s.running ? 'ok' : 'warn'}">${h(t(s.running ? 'status.running' : 'status.stopped'))}</span></dd>
        <dt>${icon('hostName')}<span>${h(t('about.host'))}</span></dt><dd title="${h(s.host ?? '')}">${h(s.host ?? '—')}</dd>
        <dt>${icon('user')}<span>${h(t('details.account'))}</span></dt><dd>${h(s.user ?? '—')}</dd>
        <dt>${icon('osInfo')}<span>${h(t('about.os'))}</span></dt><dd title="${h(s.os ?? '')}">${h(s.os ?? '—')}</dd>
        <dt>${icon('port')}<span>${h(t('dash.vncPort'))}</span></dt><dd>${s.running ? h(String(s.bound?.rfbPort ?? '')) : '—'}</dd>
        <dt>${icon('web')}<span>${h(t('dash.webPort'))}</span></dt><dd>${s.running && s.bound?.httpPort ? h(String(s.bound.httpPort)) : '—'}</dd>
        <dt>${icon('users')}<span>${h(t('dash.clients'))}</span></dt><dd>${state.clients.length}</dd>
      </dl></div>
      <div class="panel-section"><h3>${icon('fingerprint')}<span>${h(t('card.identity'))}</span></h3>${identityHtml(s)}</div>
      <div class="panel-hint">${icon('info')}<span>${h(t('details.hint'))}</span></div>`;
  }
  panel.innerHTML = `${panelHeader(c ? 'monitor' : 'info', t('panel.details'), 'rightPanel')}${body}`;
}

// ───────────────────────── bottom: log, chat, transfers

const BOTTOM_TABS = [['log', 'log'], ['chat', 'chat'], ['transfers', 'fileTransfer']];
const LEVEL_ICON = { error: 'error', warn: 'warning', info: 'info', debug: 'bug' };

function logText(entry) {
  return entry.key && entry.key.startsWith('log.') ? t(entry.key, entry.args, entry.text) : entry.text;
}

function logRow(e) {
  const time = new Date(e.at).toLocaleTimeString(getLanguage());
  return `<div class="log-row level-${e.level}" data-level="${e.level}"><span class="log-time">${h(time)}</span><span class="log-level">${icon(LEVEL_ICON[e.level] ?? 'dot')}</span><span class="log-text" title="${h(e.text)}">${h(logText(e))}</span></div>`;
}

const logVisible = (e) => (state.logFilter.level === 'all' || e.level === state.logFilter.level) && (!state.logFilter.text || logText(e).toLowerCase().includes(state.logFilter.text.toLowerCase()));

function renderBottom() {
  const panel = root.querySelector('#bottom-panel');
  const tab = state.settings.bottomTab;
  const counts = { log: state.logs.length, chat: state.chat.length, transfers: state.transfers.length };
  const tabs = `<div class="bottom-tabbar">${BOTTOM_TABS.map(([id, glyph]) => `<button class="bottom-tab ${tab === id && state.settings.showBottomPanel ? 'problems-title' : ''}" data-bottom-tab="${id}" title="${h(t(`bottom.${id}`))}">${icon(glyph)}<span>${h(t(`bottom.${id}`))}</span><span class="problem-count">${counts[id]}</span></button>`).join('')}
    <span class="grow"></span>
    ${state.settings.showBottomPanel && tab === 'log' ? `<select data-log-level data-icon="filter" aria-label="${h(t('log.level'))}">${['all', 'error', 'warn', 'info', 'debug'].map((l) => `<option value="${l}" ${state.logFilter.level === l ? 'selected' : ''} data-icon="${LEVEL_ICON[l] ?? 'list'}">${h(t(`level.${l}`))}</option>`).join('')}</select>
      <span class="search-box compact">${icon('search')}<input type="search" data-log-search value="${h(state.logFilter.text)}" placeholder="${h(t('log.search'))}" aria-label="${h(t('log.search'))}" /></span>
      <button class="icon-button" data-bottom-action="copy-log" title="${h(t('log.copy'))}" aria-label="${h(t('log.copy'))}">${icon('copy')}</button>
      <button class="icon-button danger" data-bottom-action="clear-log" title="${h(t('log.clear'))}" aria-label="${h(t('log.clear'))}">${icon('logClear')}</button>` : ''}
    ${state.settings.showBottomPanel && tab === 'chat' ? `<button class="icon-button" data-command="chatAll" title="${h(t('action.chatAll'))}" aria-label="${h(t('action.chatAll'))}">${icon('send')}</button>` : ''}
    <button class="icon-button panel-fold" data-command="bottomPanel" title="${h(commandTip('bottomPanel'))}" aria-label="${h(labelOf('bottomPanel'))}">${icon('panelBottom')}</button></div>`;
  if (!state.settings.showBottomPanel) { panel.innerHTML = tabs; return; }
  let body = '';
  if (tab === 'log') {
    const rows = state.logs.filter(logVisible).slice(-600);
    body = `<div class="log-list" data-log-list>${rows.map(logRow).join('') || `<div class="row empty">${h(t('log.empty'))}</div>`}</div>`;
  } else if (tab === 'chat') {
    body = `<div class="log-list chat-list">${state.chat.map((m) => `<div class="log-row ${m.incoming ? 'in' : 'out'}"><span class="log-time">${h(new Date(m.at).toLocaleTimeString(getLanguage()))}</span><span class="log-level">${icon(m.incoming ? 'chat' : 'send')}</span><span class="log-text"><b>${h(m.incoming ? m.name : `${t('chat.me')} → ${m.client ? (state.clients.find((c) => c.id === m.client)?.address ?? m.client) : t('chat.everyone')}`)}</b> ${h(m.text)}</span></div>`).join('') || `<div class="row empty">${h(t('chat.empty'))}</div>`}</div>`;
  } else {
    body = `<div class="log-list">${state.transfers.map((x) => `<div class="log-row ${x.error ? 'level-error' : ''}"><span class="log-time">${h(new Date(x.at).toLocaleTimeString(getLanguage()))}</span><span class="log-level">${icon(x.upload ? 'upload' : 'download')}</span><span class="log-text">${h(x.name)}</span><span class="transfer-bar"><i style="width:${x.total ? Math.min(100, (x.done / x.total) * 100) : x.finished ? 100 : 0}%"></i></span><span class="muted transfer-size">${h(formatBytes(x.done))}${x.total ? ` / ${h(formatBytes(x.total))}` : ''}${x.error ? ` · ${h(x.error)}` : x.finished ? ` · ${h(t('transfer.done'))}` : ''}</span></div>`).join('') || `<div class="row empty">${h(t('transfer.empty'))}</div>`}</div>`;
  }
  panel.innerHTML = tabs + body;
  const list = panel.querySelector('.log-list');
  if (list) list.scrollTop = list.scrollHeight;
}

function appendLog(entry) {
  if (!state.settings.showBottomPanel || state.settings.bottomTab !== 'log' || state.showStart) {
    const count = root.querySelector('[data-bottom-tab="log"] .problem-count');
    if (count) count.textContent = String(state.logs.length);
    return;
  }
  const list = root.querySelector('[data-log-list]');
  if (!list) return;
  list.querySelector('.row.empty')?.remove();
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 30;
  if (logVisible(entry)) list.insertAdjacentHTML('beforeend', logRow(entry));
  while (list.children.length > 600) list.firstElementChild.remove();
  if (atEnd) list.scrollTop = list.scrollHeight;
  const count = root.querySelector('[data-bottom-tab="log"] .problem-count');
  if (count) count.textContent = String(state.logs.length);
}

// ───────────────────────── status bar

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const s = state.status ?? {};
  const notice = state.notice;
  const enc = s.encryption ? t(`encryption.${s.encryption}`) : '';
  bar.innerHTML = `
    <button class="status-item ${s.running ? 'saved' : 'warn'}" data-command="${s.running ? 'stop' : 'start'}" title="${h(t(s.running ? 'tip.statusRunning' : 'tip.statusStopped'))}">${icon(s.running ? 'serverStart' : 'serverStop')}<span>${h(t(s.running ? 'status.running' : 'status.stopped'))}</span></button>
    <span class="status-item" title="${h(t('dash.vncPort'))}">${icon('port')}<span>${h(s.running ? `${t('status.port')} ${s.bound?.rfbPort ?? ''}` : '—')}</span></span>
    <span class="status-item" title="${h(t('dash.webPort'))}">${icon('web')}<span>${h(s.running && s.bound?.httpPort ? `${t('status.web')} ${s.bound.httpPort}` : '—')}</span></span>
    <button class="status-item" data-command="page:clients" title="${h(t('card.clients'))}">${icon('users')}<span>${h(t('status.clients', { n: state.clients.length }))}</span></button>
    <span class="status-item" title="${h(t('dash.auth'))}">${icon('shieldLock')}<span>${h(enc)}</span></span>
    ${state.dirty ? `<button class="status-item modified" data-command="apply" title="${h(commandTip('apply'))}">${icon('edit')}<span>${h(t('settings.unsaved'))}</span></button>` : ''}
    ${state.online ? '' : `<span class="status-item warn">${icon('unlink')}<span>${h(t('status.offline'))}</span></span>`}
    <span class="status-notice ${notice?.kind ?? ''}" title="${h(notice?.text ?? '')}">${notice ? icon(notice.kind === 'error' ? 'error' : notice.kind === 'success' ? 'check' : 'info') : ''}<span>${h(notice?.text ?? '')}</span></span>
    <button class="status-item" data-command="language" title="${h(commandTip('language'))}">${switchFlag(getLanguage())}<span>${getLanguage() === 'ko' ? 'English' : '한국어'}</span></button>
    ${state.settings.statusClock ? `<span class="status-item clock">${icon('clock')}<span data-clock>${h(new Date().toLocaleTimeString(getLanguage()))}</span></span>` : ''}`;
}

// ───────────────────────── start page and the screen change

let startCards = null;
let startBackground = null;
let shownScreen = null;
let screenCapture = null;
let bgTimer = 0;

function backgroundColors() {
  const theme = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme);
  return { bg: theme.colors.bg, accent: theme.colors.accent, text: theme.colors.text, dark: theme.dark, danger: '#e5484d' };
}

function renderStartPage() {
  const hostEl = root.querySelector('#start-page');
  const scrollTop = hostEl.querySelector('.start-scroll')?.scrollTop ?? 0;
  startCards?.destroy();
  hostEl.innerHTML = startPageHtml(app);
  startCards = startBoard(hostEl.querySelector('.start-board'), {
    saved: state.settings.startLayout,
    reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    onSave: (layout) => { state.settings.startLayout = layout; storeSettings(state.settings); },
  });
  hostEl.querySelector('.start-scroll').scrollTop = scrollTop;
  const canvas = hostEl.querySelector('.start-bg');
  startBackground?.destroy();
  startBackground = new AnimatedBackground(canvas, { colors: backgroundColors, speed: () => motionFactor(state.settings.motionSpeed), kind: state.settings.animation, vivid: true });
  // A picture of one's own when there is one (and it is chosen); the moving background otherwise.
  const picture = state.settings.backgroundKind === 'image' && Boolean(storedImage());
  paintImage(canvas, picture);
  if (picture) startBackground.stop();
  else if (state.settings.backgroundKind !== 'none') startBackground.start();
  else startBackground.draw();
}

function updateBackgroundState() {
  // The moving background is the start page's only (the main window has none); its strength is a setting.
  root.style.setProperty('--start-bg-opacity', String(state.settings.startBgOpacity / 100));
  if (startBackground) {
    startBackground.setKind(state.settings.animation);
    if (state.showStart && state.settings.backgroundKind === 'animated') startBackground.start(); else startBackground.stop();
  }
  clearInterval(bgTimer);
  // "Auto change": another moving background every so often while the start page shows.
  if (state.settings.animationInterval > 0 && state.settings.backgroundKind === 'animated') bgTimer = setInterval(() => { if (!document.hidden && state.showStart) shuffleBackground(); }, state.settings.animationInterval * 1000);
}

function showStartPage(show = true) {
  beginScreenChange(show ? 'start' : 'main');
  state.showStart = show;
  renderAll();
  if (show) refreshPreview();
}

function beginScreenChange(target) {
  if (screenCapture || shownScreen === null || target === shownScreen || document.hidden) return;
  const options = screenOptions(state.settings, target === 'start');
  if (options.kind === 'none' || (target === 'start' && !state.settings.screenTransitionBack)) return;
  screenCapture = captureScreen(root.querySelector('#workspace'), root);
}

function finishScreenChange(screen) {
  const capture = screenCapture;
  screenCapture = null;
  const from = shownScreen;
  shownScreen = screen;
  if (!capture) return;
  if (screen === from) { dropCapture(capture); return; }
  playScreen(capture.layer, root.querySelector('#workspace'), screenOptions(state.settings, screen === 'start')).catch(() => {}).finally(() => dropCapture(capture));
}

async function onStartAction(target) {
  const value = target.dataset.value;
  switch (target.dataset.start) {
    case 'start': return startServer().then(() => refreshStartCards(app, root));
    case 'stop': return stopServer().then(() => refreshStartCards(app, root));
    case 'open-main': return showStartPage(false);
    case 'copy-address': return copyText(value);
    case 'dashboard': return goPage('dashboard');
    case 'security': return goPage('security');
    case 'access': return goPage('access');
    case 'password': return setPassword('full');
    case 'reverse': return run('reverse');
    case 'web-viewer': return run('webViewer');
    case 'guide': return run('guide');
    case 'tutorial': return run('tutorial');
    case 'preferences': return run('preferences');
    case 'effects': return D.preferencesPopup(app, 'effects');
    case 'language': return run('language');
    case 'about': return run('about');
    case 'exit': return run('exit');
    case 'client': state.selectedClient = Number(value); return goPage('clients');
    case 'disconnect': return disconnectClient(Number(value));
    case 'arrange': return startCards?.arrange();
    case 'screen-fx': updateSettings({ screenTransition: value }); return notify('info', t('notice.screenFx', { name: t(`fx.kind.${value}`) }));
    case 'animation': updateSettings({ animation: value, backgroundKind: 'animated' }); return notify('info', t('notice.animation', { name: t(`animation.${value}`) }));
    case 'shuffle': return shuffleBackground();
    case 'background-image': return chooseStartImage();
    default: return undefined;
  }
}

// ───────────────────────── everything

function renderShellClasses() {
  root.classList.toggle('no-status', !state.settings.showStatusBar);
  root.classList.toggle('no-left', !state.settings.showLeftPanel);
  root.classList.toggle('no-right', !state.settings.showRightPanel);
  root.classList.toggle('no-bottom', !state.settings.showBottomPanel);
  root.classList.toggle('on-start', state.showStart);
  root.style.setProperty('--bottom-height', `${state.settings.bottomHeight}px`);
  root.style.setProperty('--left-width', `${state.settings.sideWidth}px`);
  root.style.setProperty('--right-width', `${state.settings.sideWidth}px`);
}

function renderAll(full = false) {
  const screen = state.showStart ? 'start' : 'main';
  beginScreenChange(screen);
  if (full) renderShell();
  renderShellClasses();
  renderMenubar();
  if (full || toolbarLanguage !== getLanguage()) renderToolbar(); else renderToolbarState();
  const start = root.querySelector('#start-page');
  const view = root.querySelector('#view-host');
  start.hidden = !state.showStart;
  view.hidden = state.showStart;
  // The tutorial offer belongs to the start page: leaving it closes the offer.
  if (!state.showStart) findPopup('welcome')?.close(null);
  if (state.showStart) renderStartPage(); else { startCards?.destroy(); startCards = null; startBackground?.destroy(); startBackground = null; start.innerHTML = ''; }
  renderLeft();
  renderCenter();
  renderRight();
  renderBottom();
  renderStatus();
  renderToolbarState();
  updateBackgroundState();
  updateMinimumWidth();
  finishScreenChange(screen);
}

/** The parts that follow the server (status, clients) without disturbing what is being edited. */
function renderLive() {
  renderMenubar();
  renderToolbarState();
  if (state.showStart) { refreshStartCards(app, root); } else {
    const page = state.settings.page;
    if (page === 'dashboard' || page === 'clients') renderCenter();
    else if (['security', 'web', 'startup'].includes(page) && !root.querySelector('#view-host input:focus')) renderCenter();
  }
  renderLeft();
  renderRight();
  renderStatus();
}

async function refreshService() {
  state.service = await call('serviceStatus').catch(() => null);
}

async function reloadAll() {
  await refreshStatus();
  await Promise.all([refreshService(), refreshConfig().catch(() => {}), refreshClients(), refreshLogs(), refreshBlocklist(), call('displays').then((d) => { state.displays = d; }).catch(() => {})]);
  renderAll();
  refreshPreview();
}

// ───────────────────────── input

let eventsBound = false;
function bindEvents() {
  if (eventsBound) return;
  eventsBound = true;
  root.addEventListener('click', (event) => {
    const command = event.target.closest('[data-command]');
    if (command && !command.disabled) { run(command.dataset.command, { anchor: command }); return; }
    const menu = event.target.closest('[data-menu]');
    if (menu) { openMenu(menu.dataset.menu, menu); return; }
    const win = event.target.closest('[data-window]');
    if (win && appWindow) {
      if (win.dataset.window === 'minimize') appWindow.minimize().catch(() => {});
      else if (win.dataset.window === 'maximize') appWindow.toggleMaximize().catch(() => {});
      // The close button keeps the server running in the tray; the tray's Exit ends it.
      else host('hide_window').catch(() => {});
      return;
    }
    const start = event.target.closest('[data-start]');
    if (start) { onStartAction(start); return; }
    const pageAction = event.target.closest('[data-page-action]');
    if (pageAction && !pageAction.disabled) { onPageAction(pageAction); return; }
    const go = event.target.closest('[data-page-go]');
    if (go) { goPage(go.dataset.pageGo); return; }
    const clientAction = event.target.closest('[data-client-action]');
    if (clientAction) {
      const id = Number(clientAction.dataset.value);
      const c = state.clients.find((x) => x.id === id);
      if (clientAction.dataset.clientAction === 'disconnect') disconnectClient(id);
      else if (clientAction.dataset.clientAction === 'chat') D.chatPopup(app, id);
      else if (c) call('setViewOnly', { id, viewOnly: !c.viewOnly }).then(refreshClients).then(renderLive).catch((e) => notify('error', errorText(e)));
      return;
    }
    const clientRow = event.target.closest('[data-client]');
    if (clientRow) { state.selectedClient = Number(clientRow.dataset.client); if (!state.settings.showRightPanel) updateSettings({ showRightPanel: true }); renderCenter(); renderRight(); return; }
    const bottomTab = event.target.closest('[data-bottom-tab]');
    if (bottomTab) {
      const same = state.settings.bottomTab === bottomTab.dataset.bottomTab && state.settings.showBottomPanel;
      updateSettings({ bottomTab: bottomTab.dataset.bottomTab, showBottomPanel: same ? state.settings.showBottomPanel : true });
      renderBottom();
      return;
    }
    const bottomAction = event.target.closest('[data-bottom-action]');
    if (bottomAction?.dataset.bottomAction === 'clear-log') { call('clearLogs').then(() => { state.logs = []; renderBottom(); }); return; }
    if (bottomAction?.dataset.bottomAction === 'copy-log') { copyText(state.logs.filter(logVisible).map((e) => `${new Date(e.at).toISOString()} ${e.level.toUpperCase()} ${logText(e)}`).join('\n')); }
  });
  root.addEventListener('change', (event) => {
    if (event.target.matches('[data-field]')) { onFieldChange(event.target); return; }
    if (event.target.matches('[data-encoding]')) {
      const name = event.target.dataset.encoding;
      const list = state.draft.encodings.filter((n) => n !== name);
      if (event.target.checked) list.splice(ENCODING_NAMES.indexOf(name) < 0 ? list.length : Math.min(list.length, ENCODING_NAMES.indexOf(name)), 0, name);
      setDraft('encodings', list);
      return;
    }
    if (event.target.matches('[data-page-toggle="autostart"]')) {
      call('setAutostart', { enabled: event.target.checked }).then(() => refreshStatus()).then(renderCenter).catch((e) => notify('error', errorText(e)));
      return;
    }
    if (event.target.matches('[data-pref]')) { updateSettings({ [event.target.dataset.pref]: event.target.checked }); return; }
    if (event.target.matches('[data-log-level]')) { state.logFilter.level = event.target.value; renderBottom(); return; }
    if (event.target.matches('[data-start-toggle]')) { updateSettings({ showStartPage: event.target.checked }); return; }
    if (event.target.matches('[data-start-random]')) { updateSettings({ animationRandom: event.target.checked }); return; }
    if (event.target.matches('[data-start-interval]')) { updateSettings({ animationInterval: Number(event.target.value) }); return; }
    if (event.target.matches('[data-start-fx]')) { updateSettings({ [event.target.dataset.startFx]: Number(event.target.value) || event.target.value }); return; }
    if (event.target.matches('[data-start-fx-back]')) updateSettings({ screenTransitionBack: event.target.checked });
  });
  root.addEventListener('input', (event) => {
    if (event.target.matches('[data-field]') && event.target.type === 'text') onFieldChange(event.target);
    if (event.target.matches('[data-field]') && event.target.type === 'number') onFieldChange(event.target);
    if (event.target.matches('[data-log-search]')) {
      state.logFilter.text = event.target.value;
      const list = root.querySelector('[data-log-list]');
      if (list) list.innerHTML = state.logs.filter(logVisible).slice(-600).map(logRow).join('');
    }
    if (event.target.matches('[data-start-speed]')) {
      event.target.nextElementSibling.textContent = `${event.target.value}%`;
      state.settings.motionSpeed = Number(event.target.value);
      storeSettings(state.settings);
    }
    if (event.target.matches('[data-start-bg-clear]')) {
      // The start page's background transparency: what the slider shows is 100 − the background's opacity.
      event.target.nextElementSibling.textContent = `${event.target.value}%`;
      state.settings.startBgOpacity = 100 - Number(event.target.value);
      root.style.setProperty('--start-bg-opacity', String(state.settings.startBgOpacity / 100));
      storeSettings(state.settings);
    }
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches('[data-client]')) event.target.click();
  });
  // Title row: drag to move, double-click to maximize.
  root.addEventListener('mousedown', (event) => {
    if (!appWindow || event.button !== 0 || !event.target.closest('[data-window-drag]')) return;
    if (event.detail === 2) appWindow.toggleMaximize().catch(() => {}); else host('window_drag', {}).catch(() => {});
  });
  root.addEventListener('pointerdown', (event) => {
    if (event.target.closest('[data-resize-grip]') && appWindow) { host('window_drag', { edge: 'SouthEast' }).catch(() => {}); return; }
    const split = event.target.closest('.splitter');
    if (!split || event.button !== 0) return;
    const which = split.dataset.split;
    if ((which === 'left' && !state.settings.showLeftPanel) || (which === 'right' && !state.settings.showRightPanel)) return;
    event.preventDefault();
    const start = which === 'bottom' ? state.settings.bottomHeight : state.settings.sideWidth;
    pointerDrag(event, {
      cursor: which === 'bottom' ? 'row-resize' : 'col-resize',
      move: (dx, dy) => {
        if (which === 'bottom') {
          const max = Math.round(root.querySelector('#center').clientHeight * BOTTOM_MAX_SHARE);
          state.settings.bottomHeight = Math.max(PANEL_MIN.bottom, Math.min(max, start - dy));
        } else {
          // One width for both side panels, whichever border is dragged.
          state.settings.sideWidth = Math.max(PANEL_MIN.left, Math.min(PANEL_MAX, start + (which === 'left' ? dx : -dx)));
        }
        renderShellClasses();
      },
      end: () => storeSettings(state.settings),
    });
  });
  document.addEventListener('keydown', onKey, true);
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (state.settings.theme === SYSTEM) applyTheme(resolveTheme(SYSTEM, prefersDark())); });
  addEventListener('resize', () => closeMenu());
  setInterval(() => {
    const clock = root.querySelector('[data-clock]');
    if (clock) clock.textContent = new Date().toLocaleTimeString(getLanguage());
    for (const el of root.querySelectorAll('[data-since]')) { const ms = Number(el.dataset.since); if (ms) el.textContent = uptime(ms); }
    const up = root.querySelector('[data-uptime]');
    if (up && state.status?.startedAt) up.textContent = uptime(state.status.startedAt);
    const startUp = root.querySelector('[data-start-uptime]');
    if (startUp && state.status?.running && state.status?.startedAt) startUp.textContent = t('start.uptime', { time: uptime(state.status.startedAt) });
  }, 1000);
  // Client numbers (traffic, frames per second) are fetched now and then; the server sends the rest.
  setInterval(async () => {
    if (document.hidden || !state.clients.length) return;
    await refreshClients();
    if (!state.showStart && state.settings.page === 'clients') renderCenter();
    if (state.selectedClient) renderRight();
  }, 2000);
}

function onKey(event) {
  const ctrl = isMac ? event.metaKey : event.ctrlKey;
  const typing = event.target.closest?.('input, textarea, select');
  if (event.key === 'Escape') { if (closeTop()) event.preventDefault(); return; }
  if (document.querySelector('.popup-shield.modal') && !event.target.closest('.web-popup')) return;
  const combo = `${ctrl ? 'Ctrl+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.altKey ? 'Alt+' : ''}${event.key.length === 1 ? event.key.toUpperCase() : event.key}`;
  if (typing && !ctrl && !/^F\d+$/.test(event.key)) return;
  for (const [id, c] of Object.entries(commands)) {
    if (!c.key) continue;
    const key = c.key.replace(',', ',');
    if (key.toUpperCase() === combo.toUpperCase() || (key === 'Ctrl+,' && ctrl && event.key === ',')) {
      if (id === 'revert' && typing) return;
      event.preventDefault();
      run(id);
      return;
    }
  }
}

// ───────────────────────── start-up

async function trackMaximized() {
  if (!appWindow) return;
  const update = async () => {
    const maximized = await appWindow.isMaximized().catch(() => false);
    if (maximized !== state.maximized) { state.maximized = maximized; renderMenubar(); renderToolbarState(); }
  };
  await update();
  appWindow.onResized(() => update()).catch(() => {});
}

let stopEvents = null;
let started = false;

function needLogin(message = '') {
  stopEvents?.();
  stopEvents = null;
  started = false;
  logout();
  D.loginScreen(root, {
    message,
    onLogin: async (password) => { await login(password); await boot(); },
  });
  const canvas = root.querySelector('.login-screen canvas');
  if (canvas) new AnimatedBackground(canvas, { colors: backgroundColors, speed: () => motionFactor(state.settings.motionSpeed), kind: state.settings.animation, vivid: true }).start();
}

/** The preferences window (ui/prefswin.js) sends its changes here; this window applies and stores them. */
// The tray menu: the window's own commands, the language, and a refresh after a server command from the tray.
function listenTray() {
  listenEvent('tray-command', ({ payload }) => {
    if (payload?.language) { if (payload.language !== state.settings.language) updateSettings({ language: payload.language }); return; }
    if (payload?.refresh) { refreshStatus().then(() => refreshClients()).then(() => renderAll()).catch(() => {}); return; }
    if (payload?.command && commands[payload.command]) commands[payload.command].run();
  }).catch(() => {});
}

function listenPreferences() {
  listenEvent('prefs-change', ({ payload }) => {
    if (payload?.op === 'update') updateSettings(payload.patch ?? {});
    else if (payload?.op === 'reset') { resetSettings(); D.refreshWindowContents(app, shortcutList()); }
    else if (payload?.op === 'autostart') {
      call('setAutostart', { enabled: Boolean(payload.enabled) })
        .then((on) => { if (state.status) state.status.autostart = Boolean(on); })
        .catch(() => {})
        .finally(() => D.refreshPreferences(app));
    }
  }).catch(() => {});
}

export async function boot() {
  randomStartBackground();
  if (!desktop && !hasToken()) { needLogin(); return; }
  if (!desktop) {
    try { await call('status'); } catch (e) {
      if (e.status === 403) { needLogin(t(`login.error.${e.code}`, null, e.code)); return; }
      needLogin();
      return;
    }
  }
  if (started) return;
  started = true;
  renderShell();
  bindEvents();
  stopEvents = onEvent(onServerEvent);
  await reloadAll();
  schedulePreview();
  trackMaximized();
  host('set_language', { language: state.settings.language }).catch(() => {});
  host('frontend_ready').catch(() => {});
  // For the tests and the documents' pictures: run a command, read the state.
  globalThis.__myvnc = { run, state, call };
  if (desktop) { listenPreferences(); listenTray(); }
  document.documentElement.classList.add('ready');
  // The tutorial offer, over the start page only. Runs with their own settings (the tests, the document
  // pictures) are told not to show it (lib.rs welcome_script).
  if (desktop && state.showStart && state.settings.showWelcome && !globalThis.__MYVNC_NO_WELCOME__) openWelcome();
}

/** The start page's tutorial offer (dialogs.js welcomePopup): the tutorial or the guide, in their windows. */
async function openWelcome() {
  if (!state.showStart) return;
  const choice = await D.welcomePopup(app);
  if (choice === 'tutorial') run('tutorial');
  else if (choice === 'guide') run('guide');
}
