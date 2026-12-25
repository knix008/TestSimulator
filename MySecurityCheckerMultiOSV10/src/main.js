// One page for every window: the main window (start page and results), a dialog, a menu, or the
// user's guide. Which one is set by Rust before the page loads (window.__MYSECCHECK_VIEW__) or, in a browser,
// by ?view=. The style sheets are linked in index.html.
import { loadSettings, resetForNewInstall, applyInstallLanguage } from './domain/settings.js';
import { setLanguage } from './i18n.js';
import { applyFont, applyTheme, resolveTheme } from './themes.js';
import { installTooltips } from './ui/tooltip.js';
import { installNumericControls } from './ui/numeric.js';
import { installIconSelects } from './ui/selects.js';
import { installColorDots } from './ui/formkit.js';
import { installTextMenus } from './ui/textmenu.js';

const store = globalThis.localStorage;
const view = window.__MYSECCHECK_VIEW__ ?? new URLSearchParams(location.search).get('view');
if (!view) {
  // The installer's marks: a fresh install starts with the default settings, in the chosen language.
  resetForNewInstall(store, window.__MYSECCHECK_INSTALL_RESET__);
  applyInstallLanguage(store, window.__MYSECCHECK_INSTALL_LANGUAGE__);
}
const settings = loadSettings(store);
setLanguage(settings.language);
// Before the first paint, so the window does not flash in the wrong colours.
applyTheme(resolveTheme(settings.theme, globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches, settings.customTheme));
applyFont(settings);
// Every title shows at once, not after the browser's long wait.
installTooltips(document);
// Every number field gets its − and + buttons; every drop-down list is drawn with icons.
installNumericControls(document);
installIconSelects(document);
installColorDots(document);
// Cut, copy and paste under the right button of every text field (the code window has a menu of its own).
if (view !== 'menu' && view !== 'code') installTextMenus();

if (view === 'guide') {
  document.documentElement.classList.add('is-guide');
  import('./guidewindow.js');
} else if (view === 'code') {
  // The code of a finding, to read and edit.
  document.documentElement.classList.add('is-guide');
  import('./codewindow.js');
} else if (view === 'menu') {
  // Menus in a transparent window of their own (Windows desktop), so they can reach past the app's window.
  import('./menuwindow.js');
} else if (view === 'dialog') {
  // A dialog (settings, about, a question, printing) in a window of its own.
  import('./dialogwindow.js');
} else if (view === 'print') {
  // The print window of the web version.
  import('./printpage.js');
} else {
  // A browser window can be narrower than the app's minimum width (a desktop window cannot): scroll sideways then.
  if (!window.__TAURI_INTERNALS__) document.documentElement.classList.add('is-web');
  import('./app.js');
}
