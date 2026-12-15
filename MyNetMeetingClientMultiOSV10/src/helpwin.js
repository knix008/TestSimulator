// The windows of their own besides the main window: 정보 (about), 바로 가기 키 (shortcuts), 설정 (the
// preferences, ui/prefswin.js), the user's guide and the tutorial (ui/docwin.js), a document's print
// window (ui/printwin.js), and the meeting's chat (ui/chatwin.js; browser: a popup window of its own).
//
// Desktop: each is an OS window of its own (src-tauri/src/helpwin.rs, label win-<kind>; the kind comes as
// globalThis.__MYMEET_WIN__), frameless like the main window: this page draws the title row with the window
// buttons. Browser: the documents and the print window open in a tab of their own (index.html?win=<kind>);
// about, shortcuts and the preferences stay popups inside the page there.
//
// What a window shows comes from the window that opened it, through localStorage (shared by every window of
// the app): `mymeet.win.<kind>`. A `win-refresh` event (desktop) or a change of that entry or of the settings
// (browser tabs) draws the window again: the main window's language or theme changed, or it asked again.
import { loadSettings, STORAGE_KEY } from './settings.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml as h } from './ui/dom.js';
import { applyFont, applyTheme, resolveTheme } from './themes.js';
import { getCurrentWindow, invoke, listen } from './platform/tauriapi.js';

export const APP_ICON = new URL('../assets/icon-256.png', import.meta.url).href;
/** This page is in an OS window of its own (not a browser's tab, nor a phone's one screen). */
export const desktop = () => Boolean(globalThis.__TAURI_INTERNALS__) && !globalThis.__MYMEET_MOBILE__ && globalThis.parent === globalThis;
export const WIN_KINDS = ['about', 'shortcuts', 'preferences', 'guide', 'tutorial', 'print', 'chat'];
export const winKey = (kind) => `mymeet.win.${kind}`;

/** The kind of window this page is, or null for the main window. */
export function windowKind() {
  const kind = globalThis.__MYMEET_WIN__ ?? new URLSearchParams(globalThis.location?.search ?? '').get('win');
  return WIN_KINDS.includes(kind) ? kind : null;
}

export function readParams(kind) {
  try { return JSON.parse(globalThis.localStorage?.getItem(winKey(kind)) ?? '{}') ?? {}; } catch { return {}; }
}

export function writeParams(kind, params) {
  try { globalThis.localStorage?.setItem(winKey(kind), JSON.stringify({ ...params, at: Date.now() })); } catch { /* the window shows its defaults */ }
}

const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);

/** The app's look in this window: theme, font, language (the documents may show another language). */
export function applyLook() {
  const settings = loadSettings();
  setLanguage(settings.language);
  const theme = resolveTheme(settings.theme, prefersDark(), settings.customTheme);
  applyTheme(theme);
  applyFont({ fontWeight: 400, fontStyle: 'normal', ...settings });
  return { settings, theme };
}

/** The sizes the main window opens each window with (logical px). */
export const WIN_SIZES = { about: [640, 560], shortcuts: [560, 600], preferences: [900, 600], guide: [1180, 820], tutorial: [1180, 820], print: [1240, 840], chat: [460, 720] };

/**
 * The main window opens (or brings back) a window of its own. `params` go through localStorage first.
 * Browser: a new tab for the documents and the print window; false for about / shortcuts (popups there).
 */
export async function openWindow(kind, params = {}, { title = '', owner = null } = {}) {
  writeParams(kind, params);
  if (desktop()) {
    const [width, height] = WIN_SIZES[kind];
    await invoke('open_window', { kind, title: title || document.title, width, height, owner, dark: document.documentElement.dataset.mode === 'dark' });
    return true;
  }
  if (kind === 'about' || kind === 'shortcuts' || kind === 'preferences') return false;
  const url = new URL(location.href);
  url.search = `?win=${kind}`;
  url.hash = '';
  if (globalThis.__MYMEET_MOBILE__ && globalThis.__TAURI_INTERNALS__) {
    // A phone's program has one screen: the document is shown over the page, and its links go outside.
    const { openPopup } = await import('./ui/popups.js');
    openPopup({
      kind: `win-${kind}`, title, glyph: { chat: 'chat', tutorial: 'tutorialDoc' }[kind] ?? 'userGuide', width: WIN_SIZES[kind][0], height: 2000, className: 'doc-sheet',
      body: `<iframe class="doc-sheet-page" src="${h(url.href)}" title="${h(title)}"></iframe>`,
      onMount: (el) => {
        const frame = el.querySelector('iframe');
        frame.addEventListener('load', () => frame.contentDocument?.addEventListener('click', (event) => {
          const link = event.target.closest?.('a[href^="http"]');
          if (link && new URL(link.href).origin !== location.origin) { event.preventDefault(); invoke('open_url', { url: link.href }).catch(() => {}); }
        }, true));
      },
    });
    return true;
  }
  const [width, height] = WIN_SIZES[kind];
  const tab = kind === 'chat' ? globalThis.open(url.href, `mymeet-chat-${params.owner ?? ''}`, `popup,width=${width},height=${height}`) : globalThis.open(url.href, `mymeet-${kind}`);
  tab?.focus?.();
  return true;
}

/** The main window's language or theme changed: the open windows draw themselves again. */
export function refreshWindows() {
  if (desktop()) invoke('refresh_windows').catch(() => {});
}

// ───────────────────────── the window's frame

/**
 * The title row: the app's icon, the window's title, and its buttons (minimize · maximize · close).
 * `buttons`: which of them; the row is the window's drag area.
 */
export function titleRowHtml(title, glyph, { minimize = false, maximize = false } = {}) {
  const button = (id, g, key, extra = '') => `<button class="window-button ${extra}" data-win="${id}" ${id === 'close' ? 'data-action="close"' : ''} title="${h(t(key))}" aria-label="${h(t(key))}">${icon(g)}</button>`;
  const controls = desktop()
    ? `<div class="window-controls">${minimize ? button('minimize', 'winMinimize', 'window.minimize') : ''}${maximize ? button('maximize', 'winMaximize', 'window.maximize') : ''}${button('close', 'winClose', 'window.close', 'close')}</div>`
    : '';
  return `<header class="hw-title" data-window-drag>
    <img class="hw-icon" src="${APP_ICON}" alt="" data-window-drag />
    <span class="hw-glyph" data-window-drag>${icon(glyph)}</span>
    <span class="hw-name" data-window-drag>${h(title)}</span>
    <span class="grow" data-window-drag></span>${controls}</header>`;
}

export function closeWindow() {
  if (desktop()) invoke('window_close').catch(() => globalThis.close());
  else globalThis.close();
}

/** Wires the title row: dragging moves the window, a double click maximizes a resizable one, the buttons. */
export function bindTitleRow(root, { maximize = false } = {}) {
  const win = desktop() ? getCurrentWindow() : null;
  root.addEventListener('pointerdown', (event) => {
    if (!win || event.button !== 0 || !event.target.closest('[data-window-drag]') || event.target.closest('button')) return;
    if (event.detail >= 2) return;
    invoke('window_drag', {}).catch(() => {});
  });
  root.addEventListener('dblclick', (event) => {
    if (win && maximize && event.target.closest('[data-window-drag]') && !event.target.closest('button')) win.toggleMaximize().catch(() => {});
  });
  root.addEventListener('click', (event) => {
    const button = event.target.closest('[data-win]');
    if (!button) return;
    if (button.dataset.win === 'close') closeWindow();
    else if (button.dataset.win === 'minimize') win?.minimize().catch(() => {});
    else if (button.dataset.win === 'maximize') win?.toggleMaximize().catch(() => {});
  });
  if (win && maximize) {
    const update = async () => {
      const max = await win.isMaximized().catch(() => false);
      const b = root.querySelector('[data-win="maximize"]');
      if (!b) return;
      b.innerHTML = icon(max ? 'winRestore' : 'winMaximize');
      b.title = t(max ? 'window.restore' : 'window.maximize');
      document.documentElement.classList.toggle('hw-maximized', max);
    };
    update();
    addEventListener('resize', update);
  }
}

/** Tells the host this window is drawn (it shows it then); the small windows pass their measured size. */
export function ready(size = null) {
  if (!desktop()) return;
  invoke('window_ready', size ? { width: Math.ceil(size.width), height: Math.ceil(size.height) } : {}).catch(() => {});
}

/** Runs `redraw` when the window should draw itself again (see the top of this file). */
export function onRefresh(kind, redraw) {
  if (desktop()) listen('win-refresh', () => redraw()).catch(() => {});
  addEventListener('storage', (event) => { if (event.key === winKey(kind) || event.key === STORAGE_KEY) redraw(); });
}

// ───────────────────────── about and shortcuts: the popup the main window built, in a window

function mountHtmlWindow(root, kind) {
  const draw = () => {
    applyLook();
    const p = readParams(kind);
    document.title = p.title ?? document.title;
    root.innerHTML = `<div class="hw-frame hw-html popup-kind-${kind}">
      ${titleRowHtml(p.title ?? '', p.glyph ?? 'info')}
      <div class="hw-content popup-body">${p.body ?? ''}</div>
      ${p.foot ? `<div class="popup-foot">${p.foot}</div>` : ''}</div>`;
  };
  draw();
  bindTitleRow(root);
  root.addEventListener('click', (event) => { if (event.target.closest('[data-action="close"]') && !event.target.closest('[data-win]')) closeWindow(); });
  addEventListener('keydown', (event) => { if (event.key === 'Escape') closeWindow(); });
  const fit = () => {
    const frame = root.querySelector('.hw-frame');
    const width = readParams(kind).width ?? WIN_SIZES[kind][0];
    frame.style.width = `${width}px`;
    const height = Math.min(Math.ceil(frame.getBoundingClientRect().height), Math.round(screen.availHeight * 0.9));
    frame.style.width = '';
    return { width, height };
  };
  requestAnimationFrame(() => ready(fit()));
  onRefresh(kind, () => { draw(); if (desktop()) requestAnimationFrame(() => ready(fit())); });
}

/** Draws this page as the window of `kind` (main.js calls it instead of the main window's boot). */
export async function bootWindow(kind) {
  const root = document.querySelector('#app');
  document.documentElement.classList.add('helpwin', `helpwin-${kind}`);
  // Shown over a phone's page: the sheet has the title and the closing button already.
  if (globalThis.parent !== globalThis) document.documentElement.classList.add('in-sheet');
  applyLook();
  globalThis.__closeLabel = t('window.close');
  if (kind === 'about' || kind === 'shortcuts') return mountHtmlWindow(root, kind);
  if (kind === 'preferences') return (await import('./ui/prefswin.js')).mountPrefsWindow(root);
  if (kind === 'print') return (await import('./ui/printwin.js')).mountPrintWindow(root);
  if (kind === 'chat') return (await import('./ui/chatwin.js')).mountChatWindow(root);
  return (await import('./ui/docwin.js')).mountDocWindow(root, kind);
}

export { getLanguage };
