// Main window: title row (icon · name · version, Home and the menus, the computer's name, panel toggles,
// window buttons), toolbar, Navigation (left), the page (centre: Dashboard, Programs, Connect, the settings
// pages), Details (right), Log (bottom), status bar; and the start page.
import { getCurrentWindow, listen as listenEvent } from './platform/tauriapi.js';
import { call, host, isDesktop, onConnection, onEvent } from './platform/api.js';
import { switchFlag } from './flags.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { bindSteppers } from './stepper.js';
import { applyFont, applyTheme, CUSTOM, DARK_THEMES, LIGHT_THEMES, programColors, randomThemeId, resolveTheme, SYSTEM, themeName } from './themes.js';
import { ANIMATIONS, defaultSettings, loadSettings, motionFactor, normalizeSettings, PANEL_MAX, PANEL_MIN, storeSettings, BOTTOM_MAX_SHARE } from './settings.js';
import { escapeHtml, isMac, keyLabel, pointerDrag } from './ui/dom.js';
import { AnimatedBackground } from './ui/background.js';
import { paintImage, pickImage, storedImage } from './ui/bgimage.js';
import { startBoard } from './ui/startboard.js';
import { captureScreen, dropCapture, playScreen, popupOptions, screenOptions } from './ui/transition.js';
import { closeMenu, closeTop, confirmPopup, findPopup, openPopup, setPopupEffect, showMenu } from './ui/popups.js';
import { isSettingsPage, PAGE_KEYS, pageHtml, PAGES, programName, setPath, uptime } from './pages.js';
import { bindDesktops, loadDesktops, onDesk, onDeskEvent, onDeskField, onDeskForm } from './desktops.js';
import { bindReach, loadSystems, onReach, onReachEvent, onReachForm } from './reach.js';
import { refreshStartCards, startPageHtml } from './startpage.js';
import * as D from './dialogs.js';
import { startDesk } from './xwin/desk.js';

const root = document.querySelector('#app');
const desktop = isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const VERSION = globalThis.__MYX_BUILD__?.version ?? '1.0.0';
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
  selectedClient: null,
  showStart: false,
  maximized: false,
  minWidth: 0,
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

/** Where programs reach this server: the network address when other computers may connect. */
function primaryAddress() {
  const list = state.status?.remote ? (state.status.addresses ?? []).filter((a) => !a.loopback) : [];
  const address = list.find((a) => !a.ipv6) ?? list[0];
  return address ? (address.ipv6 ? `[${address.ip}]` : address.ip) : '127.0.0.1';
}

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
  withLanguage(lang, fn) { updateSettings({ language: lang }); fn(); },
};

// ───────────────────────── settings of this window

/** Shows the chosen theme here, and gives its colours to the X programs and their windows. */
function showTheme() {
  const theme = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme);
  applyTheme(theme);
  call('setTheme', { ...programColors(theme), system: state.settings.theme === SYSTEM }).catch(() => {});
}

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
  if ('theme' in patch || 'customTheme' in patch) showTheme();
  if (['theme', 'customTheme', 'fontSize'].some((k) => k in patch)) D.refreshWindowContents(app, shortcutList());
  if ('fontSize' in patch) applyFont({ fontWeight: 400, fontStyle: 'normal', ...state.settings });
  updateBackgroundState();
  if (['animation', 'backgroundKind', 'screenTransition', 'animationRandom', 'animationInterval', 'startCardOpacity', 'screenTransitionBack', 'showStartPage'].some((k) => k in patch) && state.showStart) renderStartPage();
  renderShellClasses();
  // A folded panel shows something else: icons, or its tabs only.
  if ('showLeftPanel' in patch) renderLeft();
  if ('showRightPanel' in patch) renderRight();
  if ('showBottomPanel' in patch) renderBottom();
  renderStatus();
  renderToolbarState();
}

function resetSettings() {
  const keep = { language: state.settings.language, startLayout: null };
  state.settings = normalizeSettings({ ...defaultSettings(keep.language), ...keep });
  storeSettings(state.settings);
  showTheme();
  applyFont({ fontWeight: 400, fontStyle: 'normal', ...state.settings });
  renderAll(true);
}

// ───────────────────────── server data

async function refreshStatus() {
  state.status = await call('status').catch(() => state.status);
}

async function refreshConfig() {
  state.config = await call('getConfig');
  if (!state.dirty) state.draft = clone(state.config);
}

async function refreshClients() {
  try { state.clients = await call('clients'); } catch { /* offline */ }
}

async function refreshLogs() {
  try {
    const after = state.logs.length ? state.logs[state.logs.length - 1].id : 0;
    const more = await call('logs', { after });
    state.logs.push(...more);
    if (state.logs.length > 2000) state.logs.splice(0, state.logs.length - 2000);
  } catch { /* offline */ }
}

// ───────────────────────── server events

function onServerEvent(event) {
  if (onReachEvent(event) || onDeskEvent(event)) return;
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
    default:
      break;
  }
}

// ───────────────────────── commands

/** A page that came over plain HTTP from another computer has no clipboard of its own: the old way then. */
const writeClipboard = async (text) => {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const field = document.body.appendChild(document.createElement('textarea'));
  field.value = text;
  field.style.cssText = 'position:fixed;opacity:0';
  field.select();
  const ok = document.execCommand('copy');
  field.remove();
  if (!ok) throw new Error('copy');
  return undefined;
};
const copyText = async (text) => {
  try { await writeClipboard(text); notify('success', t('notice.copied', { text })); } catch { notify('error', t('notice.copyFailed')); }
};

async function startServer() {
  try { await call('start'); notify('success', t('notice.started')); } catch (e) { notify('error', t('notice.startFailed', { error: errorText(e) })); }
  await refreshStatus();
  renderLive();
}

async function stopServer() {
  if (state.clients.length && state.settings.confirmDisconnect) {
    const ok = await confirmPopup({ title: t('confirm.stopTitle'), message: t('confirm.stop', { n: state.clients.length }), ok: t('action.stop'), cancel: t('action.cancel'), danger: true, glyph: 'serverStop' });
    if (!ok) return;
  }
  await call('stop').catch((e) => notify('error', errorText(e)));
  notify('info', t('notice.stopped'));
  await refreshStatus();
  renderLive();
}

async function restartServer() {
  if (state.clients.length && state.settings.confirmDisconnect) {
    const ok = await confirmPopup({ title: t('confirm.restartTitle'), message: t('confirm.restart', { n: state.clients.length }), ok: t('action.restart'), cancel: t('action.cancel'), danger: true, glyph: 'serverRestart' });
    if (!ok) return;
  }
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
  for (const key of PAGE_KEYS[page]) state.draft[key] = clone(defaults[key]);
  markDirty();
  renderCenter();
}

async function disconnectClient(id) {
  const c = state.clients.find((x) => x.id === id);
  if (state.settings.confirmDisconnect) {
    const ok = await confirmPopup({ title: t('action.disconnect'), message: t('confirm.disconnect', { name: c ? programName(c) : id }), ok: t('action.disconnect'), cancel: t('action.cancel'), danger: true, glyph: 'disconnect' });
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

function goPage(id) {
  closeMenu();
  if (state.showStart) showStartPage(false);
  updateSettings({ page: id });
  renderAll();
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
  if (state.clients.length && state.settings.confirmDisconnect) {
    const ok = await confirmPopup({ title: t('confirm.exitTitle'), message: t('confirm.exit', { n: state.clients.length }), ok: t('action.exit'), cancel: t('action.cancel'), danger: true, glyph: 'exit' });
    if (!ok) return;
  }
  host('app_exit').catch(() => {});
}

/** The settings as a JSON file. The key stays here: whoever has it may draw on this screen. */
async function exportSettings() {
  const { cookie, webPassword, ...rest } = state.config;
  const path = await host('save_text_file', { text: JSON.stringify(rest, null, 2), name: 'myxwindows-settings.json' });
  if (path) notify('success', t('notice.exported', { path }));
}

/** Reads a settings file into the draft (Apply sends it; the key stays as it is). */
function importSettings() {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data || typeof data !== 'object' || !('display' in data)) throw new Error('format');
      const defaults = await call('defaults');
      state.draft = { ...defaults, ...data, cookie: state.config.cookie, webPassword: state.config.webPassword };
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
  copyAddress: { glyph: 'copyAddress', label: 'action.copyAddress', run: () => copyText(`${primaryAddress()}:${state.status?.display ?? 0}`) },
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
  exit: { glyph: 'exit', label: desktop ? 'action.exit' : 'action.signOut', run: desktop ? exitApp : () => host('app_exit') },
  hide: { glyph: 'tray', label: 'action.hideToTray', run: () => host('hide_window') },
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
  server: ['start', 'stop', 'restart', '-', 'apply', 'revert', 'defaultsPage', '-', 'exportSettings', 'importSettings', '-', ...(desktop ? ['hide'] : []), 'exit'],
  programs: ['page:apps', 'page:systems', 'page:desktops', '-', 'page:programs', 'page:connect', '-', 'copyAddress', 'disconnectAll'],
  view: ['page:dashboard', ...PAGES.filter((p) => p.group === 'settings').map((p) => `page:${p.id}`), '-', 'leftPanel', 'bottomPanel', 'rightPanel', 'statusBar'],
  tools: ['theme', 'language', '-', 'preferences'],
  help: ['guide', 'tutorial', 'welcome', 'shortcuts', '-', 'about'],
};
const MENU_ICONS = { server: 'monitorShare', programs: 'programs', view: 'eye', tools: 'toolbox', help: 'question' };

const TOOLBAR = [
  ['start', 'stop', 'restart'],
  ['apply', 'revert'],
  ['page:dashboard', 'page:apps', 'page:systems', 'page:desktops', 'page:programs', 'page:connect'],
  ['page:display', 'page:access', 'page:windows'],
  ['copyAddress', 'disconnectAll'],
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
  const brand = `<div class="app-brand" data-window-drag title="${h(`MyXWindows v${VERSION}`)}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyXWindows</span><span class="app-brand-version" data-window-drag>v${h(VERSION)}</span></div>`;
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
    ${PAGES.filter((p) => p.group === name).map((p) => `<button class="view-button ${state.settings.page === p.id ? 'active' : ''}" data-command="page:${p.id}" title="${h(t(`page.${p.id}.desc`))}">${icon(p.glyph)}<span>${h(t(`page.${p.id}`))}</span>${p.id === 'programs' ? `<span class="nav-count">${state.clients.length}</span>` : ''}</button>`).join('')}</div></div>`;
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
  if (target.dataset.validate === 'address') {
    call('validAddress', { address: value }).then((ok) => target.classList.toggle('invalid', !ok)).catch(() => {});
  }
  setDraft(path, value, { redraw: target.tagName === 'SELECT' || target.type === 'checkbox' });
}

async function onPageAction(target) {
  const action = target.dataset.pageAction;
  const value = target.dataset.value;
  const d = state.draft;
  switch (action) {
    case 'copy': return copyText(value);
    case 'add-allow': d.allow.push({ address: '', enabled: true, note: '' }); return setDraft('allow', d.allow);
    case 'remove-allow': d.allow.splice(Number(value), 1); return setDraft('allow', d.allow);
    case 'web-open': return call('webAddress').then((url) => host('open_url', { url })).catch((e) => notify('error', errorText(e)));
    case 'web-password': {
      const field = target.closest('.row').querySelector('[data-web-password]');
      try { setDraft('webPassword', await call('webHash', { password: field.value })); notify('info', t('web.passwordReady')); } catch (e) { notify('error', errorText(e)); }
      return undefined;
    }
    case 'new-key': return setDraft('cookie', await call('newCookie'));
    default: return undefined;
  }
}

// ───────────────────────── right: details

/** What the folded panel tells as icons: [icon, name, value]. */
function detailRows() {
  const c = state.clients.find((x) => x.id === state.selectedClient);
  if (c) {
    return [['tag', t('col.program'), programName(c)], ['ipAddress', t('col.address'), c.address], ['windowsPage', t('col.windows'), c.windows], ['stats', t('col.requests'), c.requests.toLocaleString()], ['clock', t('col.time'), uptime(c.connectedAt)], ['list', t('details.number'), c.id]];
  }
  const s = state.status ?? {};
  return [[s.running ? 'serverStart' : 'serverStop', t('col.state'), t(s.running ? 'status.running' : 'status.stopped')], ['hostName', t('about.host'), s.host ?? '—'], ['user', t('details.account'), s.user ?? '—'], ['osInfo', t('about.os'), s.os ?? '—'],
    ['displayNumber', t('dash.display'), s.running ? `:${s.display}` : '—'], ['port', t('dash.port'), s.running ? s.port : '—'], ['network', t('dash.reach'), t(s.remote ? 'reach.network' : 'reach.local')], ['programs', t('dash.programs'), state.clients.length]];
}

function renderRight() {
  const panel = root.querySelector('#right-panel');
  if (!state.settings.showRightPanel) {
    panel.innerHTML = `<div class="panel-rail"><button class="rail-button panel-fold expand" data-command="rightPanel" title="${h(commandTip('rightPanel'))}" aria-label="${h(labelOf('rightPanel'))}">${icon('panelRight')}</button>
      ${detailRows().map(([glyph, label, value]) => `<button class="rail-button" data-command="rightPanel" title="${h(`${label}: ${value}`)}" aria-label="${h(`${label}: ${value}`)}">${icon(glyph)}</button>`).join('')}</div>`;
    return;
  }
  const c = state.clients.find((x) => x.id === state.selectedClient);
  const s = state.status ?? {};
  let body;
  if (c) {
    body = `<div class="panel-section"><h3>${icon('programs')}<span>${h(t('details.program'))}</span></h3>
      <dl class="about-table details">
        <dt>${icon('tag')}<span>${h(t('col.program'))}</span></dt><dd title="${h(programName(c))}">${h(programName(c))}</dd>
        <dt>${icon('ipAddress')}<span>${h(t('col.address'))}</span></dt><dd class="mono" title="${h(c.address)}">${h(c.address)}</dd>
        <dt>${icon('windowsPage')}<span>${h(t('col.windows'))}</span></dt><dd>${c.windows}</dd>
        <dt>${icon('stats')}<span>${h(t('col.requests'))}</span></dt><dd>${c.requests.toLocaleString()}</dd>
        <dt>${icon('clock')}<span>${h(t('col.time'))}</span></dt><dd data-since="${c.connectedAt}">${uptime(c.connectedAt)}</dd>
        <dt>${icon('list')}<span>${h(t('details.number'))}</span></dt><dd>${c.id}</dd>
      </dl></div>
      <div class="panel-section details-actions">
        <button class="button danger" data-client-action="disconnect" data-value="${c.id}">${icon('disconnect')}<span>${h(t('action.disconnect'))}</span></button>
      </div>`;
  } else {
    body = `<div class="panel-section"><h3>${icon('monitorShare')}<span>${h(t('panel.server'))}</span></h3>
      <dl class="about-table details">
        <dt>${icon(s.running ? 'serverStart' : 'serverStop')}<span>${h(t('col.state'))}</span></dt><dd><span class="badge ${s.running ? 'ok' : 'warn'}">${h(t(s.running ? 'status.running' : 'status.stopped'))}</span></dd>
        <dt>${icon('hostName')}<span>${h(t('about.host'))}</span></dt><dd title="${h(s.host ?? '')}">${h(s.host ?? '—')}</dd>
        <dt>${icon('user')}<span>${h(t('details.account'))}</span></dt><dd>${h(s.user ?? '—')}</dd>
        <dt>${icon('osInfo')}<span>${h(t('about.os'))}</span></dt><dd title="${h(s.os ?? '')}">${h(s.os ?? '—')}</dd>
        <dt>${icon('displayNumber')}<span>${h(t('dash.display'))}</span></dt><dd>${s.running ? `:${s.display}` : '—'}</dd>
        <dt>${icon('port')}<span>${h(t('dash.port'))}</span></dt><dd>${s.running ? s.port : '—'}</dd>
        <dt>${icon('network')}<span>${h(t('dash.reach'))}</span></dt><dd>${h(t(s.remote ? 'reach.network' : 'reach.local'))}</dd>
        <dt>${icon('programs')}<span>${h(t('dash.programs'))}</span></dt><dd>${state.clients.length}</dd>
      </dl></div>
      <div class="panel-hint">${icon('info')}<span>${h(t('details.hint'))}</span></div>`;
  }
  panel.innerHTML = `${panelHeader(c ? 'programs' : 'info', t('panel.details'), 'rightPanel')}${body}`;
}

// ───────────────────────── bottom: the log

const BOTTOM_TABS = [['log', 'log']];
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
  const counts = { log: state.logs.length };
  const tabs = `<div class="bottom-tabbar">${BOTTOM_TABS.map(([id, glyph]) => `<button class="bottom-tab ${tab === id && state.settings.showBottomPanel ? 'problems-title' : ''}" data-bottom-tab="${id}" title="${h(t(`bottom.${id}`))}">${icon(glyph)}<span>${h(t(`bottom.${id}`))}</span><span class="problem-count">${counts[id]}</span></button>`).join('')}
    <span class="grow"></span>
    ${state.settings.showBottomPanel && tab === 'log' ? `<select data-log-level data-icon="filter" aria-label="${h(t('log.level'))}">${['all', 'error', 'warn', 'info', 'debug'].map((l) => `<option value="${l}" ${state.logFilter.level === l ? 'selected' : ''} data-icon="${LEVEL_ICON[l] ?? 'list'}">${h(t(`level.${l}`))}</option>`).join('')}</select>
      <span class="search-box compact">${icon('search')}<input type="search" data-log-search value="${h(state.logFilter.text)}" placeholder="${h(t('log.search'))}" aria-label="${h(t('log.search'))}" /></span>
      <button class="icon-button" data-bottom-action="copy-log" title="${h(t('log.copy'))}" aria-label="${h(t('log.copy'))}">${icon('copy')}</button>
      <button class="icon-button danger" data-bottom-action="clear-log" title="${h(t('log.clear'))}" aria-label="${h(t('log.clear'))}">${icon('logClear')}</button>` : ''}
    <button class="icon-button panel-fold" data-command="bottomPanel" title="${h(commandTip('bottomPanel'))}" aria-label="${h(labelOf('bottomPanel'))}">${icon('panelBottom')}</button></div>`;
  if (!state.settings.showBottomPanel) { panel.innerHTML = tabs; return; }
  const rows = state.logs.filter(logVisible).slice(-600);
  const body = `<div class="log-list" data-log-list>${rows.map(logRow).join('') || `<div class="row empty">${h(t('log.empty'))}</div>`}</div>`;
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
  bar.innerHTML = `
    <button class="status-item ${s.running ? 'saved' : 'warn'}" data-command="${s.running ? 'stop' : 'start'}" title="${h(t(s.running ? 'tip.statusRunning' : 'tip.statusStopped'))}">${icon(s.running ? 'serverStart' : 'serverStop')}<span>${h(t(s.running ? 'status.running' : 'status.stopped'))}</span></button>
    <span class="status-item" title="${h(t('dash.display'))}">${icon('displayNumber')}<span>${s.running ? `:${s.display}` : '—'}</span></span>
    <span class="status-item" title="${h(t('dash.port'))}">${icon('port')}<span>${s.running ? s.port : '—'}</span></span>
    <button class="status-item" data-command="page:programs" title="${h(t('card.programs'))}">${icon('programs')}<span>${h(t('status.programs', { n: state.clients.length }))}</span></button>
    <button class="status-item" data-command="page:access" title="${h(t('dash.reach'))}">${icon(s.remote ? 'network' : 'lock')}<span>${h(t(s.remote ? 'reach.network' : 'reach.local'))}</span></button>
    ${s.restartNeeded ? `<button class="status-item warn" data-command="restart" title="${h(t('check.restart'))}">${icon('serverRestart')}<span>${h(t('status.restart'))}</span></button>` : ''}
    ${state.dirty ? `<button class="status-item modified" data-command="apply" title="${h(commandTip('apply'))}">${icon('edit')}<span>${h(t('settings.unsaved'))}</span></button>` : ''}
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

/** Turns one of the server's settings over, at once; what is being edited on the pages stays. */
async function switchServer(key) {
  const value = !state.config[key];
  try {
    state.config = await call('setConfig', { config: { ...state.config, [key]: value } });
    state.draft = state.dirty ? { ...state.draft, [key]: value } : clone(state.config);
    notify('info', `${t(`start.sw.${key}`)}: ${t(value ? 'start.on' : 'start.off')}`);
    await refreshStatus();
  } catch (e) {
    notify('error', t('notice.applyFailed', { error: errorText(e) }));
  }
  refreshStartCards(app, root);
}

async function onStartAction(target) {
  const value = target.dataset.value;
  switch (target.dataset.start) {
    case 'start': return startServer().then(() => refreshStartCards(app, root));
    case 'stop': return stopServer().then(() => refreshStartCards(app, root));
    case 'open-main': return showStartPage(false);
    case 'copy-address': return copyText(value);
    case 'run': return run(value);
    case 'programs': return goPage('programs');
    case 'guide': return run('guide');
    case 'tutorial': return run('tutorial');
    case 'effects': return D.preferencesPopup(app, 'effects');
    case 'appearance': return D.preferencesPopup(app, 'appearance');
    case 'refresh': return reloadAll().then(() => refreshStartCards(app, root));
    case 'server-switch': return switchServer(value);
    case 'pref-switch': updateSettings({ [value]: !state.settings[value] }); return refreshStartCards(app, root);
    case 'autostart': return call('setAutostart', { enabled: !state.status?.autostart }).then(refreshStatus).then(() => refreshStartCards(app, root)).catch((e) => notify('error', errorText(e)));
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
    if (!isSettingsPage(page) || !root.querySelector('#view-host input:focus')) renderCenter();
  }
  renderLeft();
  renderRight();
  renderStatus();
}

async function reloadAll() {
  await refreshStatus();
  await Promise.all([refreshConfig().catch(() => {}), refreshClients(), refreshLogs()]);
  renderAll();
  // Looking for the Linux systems takes a moment: the page does not wait for it.
  loadSystems().catch(() => {});
  loadDesktops().catch(() => {});
}

/** The pages of apps and systems, drawn again without taking away what is being typed. */
function renderReach() {
  if (state.showStart) { refreshStartCards(app, root); return; }
  if (!['apps', 'systems', 'desktops'].includes(state.settings.page)) return;
  const typed = document.activeElement?.closest?.('[data-reach-form]') && document.activeElement;
  const place = typed && { form: typed.form.dataset.reachForm, id: typed.form.dataset.value, name: typed.name, value: typed.value, at: typed.selectionStart };
  renderCenter();
  if (!place) return;
  const form = [...root.querySelectorAll(`[data-reach-form="${place.form}"]`)].find((f) => f.dataset.value === place.id);
  const input = form?.elements[place.name];
  if (input) { input.value = place.value; input.focus(); input.setSelectionRange?.(place.at, place.at); }
}
bindReach(app, renderReach);
bindDesktops(app, renderReach);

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
    const reach = event.target.closest('[data-reach]');
    if (reach && !reach.disabled) { onReach(reach, goPage); return; }
    const desk = event.target.closest('[data-desk]');
    if (desk && !desk.disabled) { onDesk(desk); return; }
    const pageAction = event.target.closest('[data-page-action]');
    if (pageAction && !pageAction.disabled) { onPageAction(pageAction); return; }
    const go = event.target.closest('[data-page-go]');
    if (go) { goPage(go.dataset.pageGo); return; }
    const clientAction = event.target.closest('[data-client-action]');
    if (clientAction) {
      const id = Number(clientAction.dataset.value);
      if (clientAction.dataset.clientAction === 'disconnect') disconnectClient(id);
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
    if (event.target.dataset.deskField) { onDeskField(event.target); return; }
    if (event.target.matches('[data-field]')) { onFieldChange(event.target); return; }
    if (event.target.matches('[data-page-toggle="autostart"]')) {
      call('setAutostart', { enabled: event.target.checked }).then(() => refreshStatus()).then(renderCenter).catch((e) => notify('error', errorText(e)));
      return;
    }
    if (event.target.matches('[data-pref]')) { updateSettings({ [event.target.dataset.pref]: event.target.checked }); return; }
    if (event.target.matches('[data-log-level]')) { state.logFilter.level = event.target.value; renderBottom(); return; }
    if (event.target.matches('[data-start-toggle]')) { updateSettings({ showStartPage: event.target.checked }); return; }
    if (event.target.matches('[data-start-interval]')) { updateSettings({ animationInterval: Number(event.target.value) }); return; }
    if (event.target.matches('[data-start-fx]')) { updateSettings({ [event.target.dataset.startFx]: Number(event.target.value) || event.target.value }); return; }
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
  root.addEventListener('submit', (event) => {
    const form = event.target.closest('[data-reach-form]');
    if (form) { event.preventDefault(); (['desktop', 'login'].includes(form.dataset.reachForm) ? onDeskForm : onReachForm)(form); }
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
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (state.settings.theme === SYSTEM) showTheme(); });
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
  // The programs' numbers (windows, requests) are fetched now and then; the server sends the rest.
  setInterval(async () => {
    if (document.hidden || !state.clients.length) return;
    await refreshClients();
    if (!state.showStart && state.settings.page !== 'connect' && !isSettingsPage(state.settings.page)) renderCenter();
    if (state.selectedClient) renderRight();
    renderLeft();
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

let started = false;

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
  if (started) return;
  started = true;
  renderShell();
  bindEvents();
  onEvent(onServerEvent);
  if (!desktop) {
    startDesk();
    let lost = false;
    onConnection((on) => {
      if (!on && !lost) notify('error', t('notice.offline'));
      else if (on && lost) { notify('success', t('notice.online')); showTheme(); reloadAll().then(() => renderAll()); }
      lost = !on;
    });
  }
  showTheme();
  await reloadAll();
  trackMaximized();
  host('set_language', { language: state.settings.language }).catch(() => {});
  host('frontend_ready').catch(() => {});
  // For the tests and the documents' pictures: run a command, read the state.
  globalThis.__myx = { run, state, call, reload: reloadAll };
  if (desktop) { listenPreferences(); listenTray(); }
  document.documentElement.classList.add('ready');
  // The tutorial offer, over the start page only. Runs with their own settings (the tests, the document
  // pictures) are told not to show it (src-tauri/src/lib.rs welcome_script).
  if (desktop && state.showStart && state.settings.showWelcome && !globalThis.__MYX_NO_WELCOME__) openWelcome();
}

/** The start page's tutorial offer (dialogs.js welcomePopup): the tutorial or the guide, in their windows. */
async function openWelcome() {
  if (!state.showStart) return;
  const choice = await D.welcomePopup(app);
  if (choice === 'tutorial') run('tutorial');
  else if (choice === 'guide') run('guide');
}
