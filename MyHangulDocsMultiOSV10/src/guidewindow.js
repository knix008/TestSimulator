// The user's guide in a window of its own (desktop: the Tauri window "guide"; browser: a separate
// window opened with ?view=guide). Same look as the main window: its own title row with the icon,
// the name and the window buttons, a status bar with the dotted resize marker (a triangle of six
// dots) at the bottom right, the app's theme.
// The guide itself (contents, text size, language, Print) is ui/guide.js. Settings are shared with the
// main window through localStorage: a theme picked there shows here at once (storage event).
import { showGuide } from './ui/guide.js';
import { start } from './engine.js';
import { helpText, loadHelp } from './help.js';
import { escapeHtml } from './ui/dom.js';
import { icon } from './icons.js';
import { t, T, setLanguage, getLanguage } from './i18n.js';
import { applyFont, applyTheme, themeNow, watchSystemLook } from './themes.js';
import { applyUiZoom } from './uizoom.js';
import { loadSettings, storeSettings } from './domain/settings.js';
import * as native from './platform/native.js';
import { tauriApi } from './platform/tauriapi.js';

// The app icon, served next to index.html (assets/).
const appIconUrl = 'assets/icon-256.png';

const root = document.querySelector('#app');
// Which document this window shows: the user's guide or the tutorial.
const docKind = (globalThis.window?.__MYHANGULDOCS_DOC__ ?? new URLSearchParams(location.search).get('doc')) === 'tutorial' ? 'tutorial' : 'guide';
const docTitle = () => (docKind === 'tutorial' ? T('튜토리얼', 'Tutorial') : T('사용 설명서', "User's guide"));
const docGlyph = docKind === 'tutorial' ? 'tutorial' : 'userGuide';
const desktop = native.desktop;
let settings = loadSettings(globalThis.localStorage);
let guide = null;
const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';

const isDark = () => themeNow(settings).dark;

function render() {
  root.className = 'guide-window';
  root.dataset.doc = docKind;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`;
  root.innerHTML = `
    <header class="guide-titlebar" data-window-drag>
      <img class="app-brand-icon" src="${appIconUrl}" alt="" data-window-drag />
      <span class="app-brand-name" data-window-drag>MyHangulDocs</span>
      <span class="guide-titlebar-sep" data-window-drag>—</span>
      <span class="guide-titlebar-title" data-window-drag>${escapeHtml(docTitle())}</span>
      <span class="grow" data-window-drag></span>
      ${desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : ''}
    </header>
    <div id="guide-host"></div>
    <footer class="guide-statusbar"><span class="guide-status-text">${icon(docGlyph)}<span>${escapeHtml(docTitle())}</span></span><span class="grow"></span>
      <div class="resize-grip in-bar ${desktop ? '' : 'static'}" ${desktop ? 'data-resize-grip' : 'aria-hidden="true"'} title="${escapeHtml(t('tip.resize'))}">${GRIP}</div></footer>`;
  guide = showGuide(root.querySelector('#guide-host'), {
    text: (language) => helpText(docKind, language),
    title: docTitle,
    printTip: () => (docKind === 'tutorial' ? t('guide.printTutorialTip') : t('guide.printTip')),
    glyph: docGlyph,
    settings: () => ({ ...settings, guideLanguage: settings.guideLanguage || getLanguage() }),
    update: (patch) => {
      // Only the guide's own keys: everything else belongs to the main window.
      settings = { ...loadSettings(globalThis.localStorage), ...patch };
      storeSettings(globalThis.localStorage, settings);
      // The guide's language is the whole window's: its title, buttons and labels follow.
      if (patch.guideLanguage) { setLanguage(patch.guideLanguage); setTimeout(render, 0); }
    },
    dark: () => isDark(),
    print: (markdown, title) => { const line = new BroadcastChannel('myhanguldocs-print'); line.postMessage({ markdown, title }); line.close(); },
    openLink: (href) => (/^(https?:|mailto:)/i.test(href) ? native.openExternal(href).catch(() => {}) : undefined),
  });
  document.title = `MyHangulDocs — ${docTitle()}`;
  native.setWindowTitle(document.title);
}

/** The window's language: the guide's own when one was picked, else the app's. */
const windowLanguage = () => settings.guideLanguage || settings.language;

function applyLook() {
  setLanguage(windowLanguage());
  applyTheme(themeNow(settings));
  applyFont(settings);
  applyUiZoom(settings.uiZoom);
}

root.addEventListener('click', async (event) => {
  const win = event.target.closest('[data-window]');
  if (!win) return;
  if (win.dataset.window === 'close') {
    if (desktop) (await tauriApi('window')).getCurrentWindow().close();
    else globalThis.close();
  } else native.windowCommand(win.dataset.window);
});
root.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !desktop) return;
  if (event.target.closest('[data-window-drag]') && !event.target.closest('button')) native.windowDrag();
  else if (event.target.closest('[data-resize-grip]')) { event.preventDefault(); native.windowDrag('SouthEast'); }
});
root.addEventListener('dblclick', (event) => { if (event.target.closest('[data-window-drag]')) native.windowCommand('maximize'); });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !desktop) globalThis.close();
});

// The main window changed the theme, the colours or the language: follow it.
globalThis.addEventListener('storage', (event) => {
  if (event.key !== 'myhanguldocs.settings') return;
  const next = loadSettings(globalThis.localStorage);
  // A new language in the main window is the guide's new language too.
  if (next.language !== settings.language && next.guideLanguage !== next.language) {
    next.guideLanguage = next.language;
    storeSettings(globalThis.localStorage, next);
  }
  const redraw = next.language !== settings.language || next.guideLanguage !== settings.guideLanguage || next.theme !== settings.theme || next.followContrast !== settings.followContrast || JSON.stringify(next.customTheme) !== JSON.stringify(settings.customTheme);
  settings = next;
  applyLook();
  if (redraw) render();
});

watchSystemLook(() => { applyLook(); render(); });
applyLook();
await Promise.all([loadHelp(docKind), start()]);
render();
globalThis.__myhanguldocsGuide = { redraw: () => guide?.redraw() };
