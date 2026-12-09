// The prototype player in a window of its own: an OS window labelled "player" on the desktop
// (lib.rs open_player_window: frameless like the main window, moved and sized on its own), a browser
// window at index.html?player=1 on the web. It looks like the main window: a title row with the program's
// icon, name and version, the design's name and the minimize / maximize / close buttons; the player's
// tool bar; the stage; the status bar with the resize grip; all in the app's theme.
//
// The main window sends the design over a BroadcastChannel (PLAYER_CHANNEL): "show" starts presenting
// it, "update" swaps in an edited version where the player is, "close" closes this window. This window
// asks for the design with "request" when it opens and says "closed" when it goes away.
import { parse } from './design/format.js';
import { canvasMeasure } from './design/text.js';
import { loadSettings, STORAGE_KEY } from './domain/settings.js';
import { openPlayer, PLAYER_CHANNEL } from './editor/player.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import * as native from './platform/native.js';
import { getCurrentWindow } from './platform/tauriapi.js';
import { applyFont, applyTheme, resolveTheme } from './themes.js';
import { playPopup, popupOptions } from './ui/transition.js';

const desktop = native.isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const root = document.querySelector('#app');
const channel = new BroadcastChannel(PLAYER_CHANNEL);
const measure = canvasMeasure();
const VERSION = native.BUILD.version;
const APP_ICON = new URL('../assets/icon-256.png', import.meta.url).href;
let player = null;
let shown = false;
let docTitle = '';
let maximized = false;

document.documentElement.classList.add('is-player-window');
// Found by the tests (the OS title, for the taskbar and Alt+Tab, is set below).
document.title = 'player';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The main window's theme, font and language (its saved settings). Returns true when the language changed. */
function applyLook() {
  const settings = loadSettings(globalThis.localStorage);
  const changed = settings.language !== getLanguage();
  setLanguage(settings.language);
  const theme = resolveTheme(settings.theme, globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches, settings.customTheme);
  applyTheme(theme);
  applyFont(settings);
  native.setWindowTheme(theme.dark);
  return changed;
}

/** The main window changed its look: this window follows (texts in the new language, the minimum measured again). */
function followLook() {
  const changed = applyLook();
  renderTitle();
  if (changed) {
    const empty = root.querySelector('.player-host .dz-player-empty');
    if (empty && !player) empty.textContent = t('player.waiting');
    player?.relabel();
  }
  // The title row's widths changed with the texts and the font.
  requestAnimationFrame(updateMinimum);
}

/** The narrowest and shortest this window may be: every button of the title row and of the player's bar
 *  shows (the bar with icons only), and a little of the stage. Set as the OS minimum on the desktop. */
let barNeed = 0;
let minimum = '';
function updateMinimum() {
  if (!desktop) return;
  const bar = root.querySelector('#menubar');
  const part = (selector) => bar?.querySelector(selector)?.getBoundingClientRect().width ?? 0;
  // The brand, the window buttons, the drag area and the start of the design's name (the rest gives way).
  const titleNeed = Math.ceil(part('.app-brand') + part('.window-controls') + 24 + 110);
  const width = Math.max(480, barNeed, titleNeed);
  const fixed = ['#menubar', '.dz-player-bar', '.dz-player-status'].reduce((sum, selector) => sum + (root.querySelector(selector)?.getBoundingClientRect().height ?? 0), 0);
  const height = Math.max(360, Math.ceil(fixed + 220));
  const key = `${width}x${height}`;
  if (key === minimum) return;
  minimum = key;
  native.setMinimumSize(width, height).catch(() => {});
}

/** The title row, as the main window's: brand, the design's name, a drag area, the window buttons. */
function titleRow() {
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${esc(t(key))}" aria-label="${esc(t(key))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : '';
  const name = docTitle ? t('player.windowTitle', { name: docTitle }) : t('action.play');
  return `<div class="app-brand" data-window-drag title="${esc(`MyAppDesigner v${VERSION}`)}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyAppDesigner</span><span class="app-brand-version" data-window-drag>v${esc(VERSION)}</span></div>`
    + `<span class="app-brand-project player-project" data-window-drag title="${esc(name)}">${icon('play')}<span class="app-brand-project-name" data-window-drag>${esc(name)}</span></span>`
    + `<div class="menubar-drag" data-window-drag></div>${controls}`;
}

function renderTitle() {
  const bar = root.querySelector('#menubar');
  if (bar) bar.innerHTML = titleRow();
  const title = docTitle ? t('player.windowTitle', { name: docTitle }) : t('action.play');
  if (appWindow) appWindow.setTitle(title).catch(() => {});
}

function renderShell() {
  root.innerHTML = `<header id="menubar" role="banner"></header><div class="player-host"><div class="dz-player windowed"><div class="dz-player-stage"><div class="dz-player-empty">${esc(t('player.waiting'))}</div></div></div></div>`;
  renderTitle();
}

// The popup show effect (Settings › Popups, "Player window"), as the popup windows have it: the window is
// transparent and without its shadow while the page turns in (the window itself seems to move), and gets
// its shadow back once in place; closing plays it backwards. Desktop only (a browser window stays put).
const fx = () => (desktop ? popupOptions(loadSettings(globalThis.localStorage), 'player') : { kind: 'none' });
const osShadow = (on) => appWindow?.setShadow?.(on)?.catch?.(() => {});
let leaving = null;

function showEffect() {
  const options = fx();
  if (options.kind === 'none') { osShadow(true); return; }
  osShadow(false);
  document.documentElement.classList.add('popup-showing');
  // A short delay: the first frame of the movement is in place before the window appears.
  playPopup(root, { ...options, delay: 20 }).catch(() => {})
    .finally(() => { document.documentElement.classList.remove('popup-showing'); osShadow(true); });
}

function exitEffect() {
  const options = fx();
  if (options.kind === 'none' || maximized) return Promise.resolve();
  osShadow(false);
  document.documentElement.classList.add('popup-showing');
  leaving ??= playPopup(root, { ...options, duration: Math.round(options.duration * 0.8), exit: true }).catch(() => {});
  return leaving;
}

async function closeWindow() {
  channel.postMessage({ type: 'closed' });
  if (!appWindow) { globalThis.close(); return; }
  await exitEffect();
  appWindow.destroy().catch(() => appWindow.close().catch(() => {}));
}

function reveal() {
  if (shown) return;
  shown = true;
  if (!desktop) return;
  showEffect();
  native.invoke('popup_ready').catch(() => {});
}

function show({ doc: text, pageId, startId, name }) {
  let doc;
  try { doc = parse(text); } catch (error) { root.querySelector('.player-host').innerHTML = `<div class="dz-player windowed"><div class="dz-player-stage"><div class="dz-player-empty">${esc(error?.message ?? error)}</div></div></div>`; reveal(); return; }
  if (player) { const old = player; player = null; old.close(); }
  const host = root.querySelector('.player-host');
  host.innerHTML = '';
  docTitle = name ?? doc.name ?? '';
  renderTitle();
  player = openPlayer(host, {
    doc, pageId, startId, t, measure, windowed: true,
    openUrl: (href) => native.openExternal(href).catch(() => {}),
    onNeed: (width) => { barNeed = width; updateMinimum(); },
    onGrip: desktop ? () => native.invoke('window_drag', { edge: 'SouthEast' }).catch(() => appWindow?.startResizeDragging('SouthEast').catch(() => {})) : null,
    // Close (or Esc) closes the window; a newer design replacing this one does not.
    onClose: () => { if (player) { player = null; closeWindow(); } },
  });
  reveal();
}

// ───────────────────────── window

root.addEventListener('click', (event) => {
  const id = event.target.closest?.('[data-window]')?.dataset.window;
  if (!id || !appWindow) return;
  if (id === 'minimize') appWindow.minimize().catch(() => {});
  else if (id === 'maximize') appWindow.toggleMaximize().catch(() => {});
  else if (id === 'close') { if (player) { const old = player; player = null; old.close(); } closeWindow(); }
});

// The title row moves the window (a double click maximizes or restores it), as in the main window.
root.addEventListener('mousedown', (event) => {
  if (!desktop || event.button !== 0 || !event.target.closest?.('[data-window-drag]')) return;
  event.preventDefault();
  if (event.detail === 2) appWindow?.toggleMaximize().catch(() => {});
  else native.invoke('window_drag', {}).catch(() => {});
});

async function trackMaximized() {
  if (!appWindow) return;
  const update = async () => {
    const now = await appWindow.isMaximized().catch(() => false);
    if (now !== maximized) { maximized = now; renderTitle(); }
  };
  await update();
  window.addEventListener('resize', () => { update(); });
}

// ───────────────────────── messages

channel.addEventListener('message', (event) => {
  const message = event.data ?? {};
  if (message.type === 'show') show(message);
  else if (message.type === 'update' && player) { try { player.setDoc(parse(message.doc)); } catch { /* keeps the version it has */ } }
  else if (message.type === 'look') followLook();
  else if (message.type === 'close') { if (player) { const old = player; player = null; old.close(); } closeWindow(); }
});

// Theme, font and language changed in the main window's settings: this window follows.
window.addEventListener('storage', (event) => { if (event.key === STORAGE_KEY) followLook(); });
globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => followLook());
window.addEventListener('beforeunload', () => channel.postMessage({ type: 'closed' }));

applyLook();
renderShell();
trackMaximized();
channel.postMessage({ type: 'request' });
// A window opened without a main window to answer (an old link): shown anyway.
setTimeout(reveal, 3000);

// Test hook (E2E): the player in this window.
window.__myappdesignerPlayer = { player: () => player };
