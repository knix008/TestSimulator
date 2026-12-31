// One page for every window: the main window (start page and editor), a dialog, a menu or the user's
// guide. Which one is set by the program before the page loads (window.__MYLATEX_VIEW__) or, in a
// browser, by ?view=.
import { loadSettings, resetForNewInstall, applyInstallLanguage } from './domain/settings.js';
import { setLanguage } from './i18n.js';
import { applyFont, applyTheme, themeNow } from './themes.js';
import { applyUiZoom } from './uizoom.js';
import { installTooltips } from './ui/tooltip.js';
import { installNumericControls } from './ui/numeric.js';
import { installIconSelects } from './ui/selects.js';
import { installFieldMenu } from './ui/fieldmenu.js';

const store = globalThis.localStorage;
const view = window.__MYLATEX_VIEW__ ?? new URLSearchParams(location.search).get('view');
if (!view) {
  // The installer's marks: a fresh install starts with the default settings, in the chosen language.
  resetForNewInstall(store, window.__MYLATEX_INSTALL_RESET__);
  applyInstallLanguage(store, window.__MYLATEX_INSTALL_LANGUAGE__);
}
const settings = loadSettings(store);
setLanguage(settings.language);
document.documentElement.lang = settings.language;
// Before the first paint, so the window does not flash in the wrong colours.
applyTheme(themeNow(settings));
applyFont(settings);
// The interface at another size: in a browser the app then runs in a frame that is zoomed (uiframe.js).
const framed = !window.__TAURI_INTERNALS__ && settings.uiZoom !== 100 && window.self === window.top;
if (!framed && view !== 'dialog') applyUiZoom(settings.uiZoom);
installTooltips(document);
installNumericControls(document);
installIconSelects(document);
if (view !== 'menu') installFieldMenu(document);

if (framed) import('./uiframe.js').then(({ runInFrame }) => runInFrame(settings.uiZoom));
else if (view === 'guide') { document.documentElement.classList.add('is-guide'); import('./guidewindow.js'); }
else if (view === 'preview') import('./previewwindow.js').then(({ openPreviewWindow }) => openPreviewWindow());
else if (view === 'menu') import('./menuwindow.js');
else if (view === 'dialog') import('./dialogwindow.js');
else {
  if (!window.__TAURI_INTERNALS__) document.documentElement.classList.add('is-web');
  import('./app.js');
}
