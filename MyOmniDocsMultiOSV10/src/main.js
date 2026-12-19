// One page for every window: the main window (start page and editor), a dialog, a menu or the user's
// guide. Which one is set by Rust before the page loads (window.__MYOMNIDOCS_VIEW__) or, in a browser,
// by ?view=. The style sheets are linked in index.html.
import { loadSettings, resetForNewInstall, applyInstallLanguage } from './domain/settings.js';
import { setLanguage } from './i18n.js';
import { applyFont, applyTheme, themeNow } from './themes.js';
import { applyUiZoom } from './uizoom.js';
import { installTooltips } from './ui/tooltip.js';
import { installNumericControls } from './ui/numeric.js';
import { installIconSelects } from './ui/selects.js';
import { installFieldMenu } from './ui/fieldmenu.js';

const store = globalThis.localStorage;
const view = window.__MYOMNIDOCS_VIEW__ ?? new URLSearchParams(location.search).get('view');
if (!view) {
  // The installer's marks: a fresh install starts with the default settings, in the chosen language.
  resetForNewInstall(store, window.__MYOMNIDOCS_INSTALL_RESET__);
  applyInstallLanguage(store, window.__MYOMNIDOCS_INSTALL_LANGUAGE__);
}
const settings = loadSettings(store);
setLanguage(settings.language);
// Before the first paint, so the window does not flash in the wrong colours.
applyTheme(themeNow(settings));
applyFont(settings);
// The interface at another size. In a browser the app then runs in a frame that is zoomed (uiframe.js).
const framed = !window.__TAURI_INTERNALS__ && settings.uiZoom !== 100 && window.self === window.top;
// (A dialog's window sets its own with its size.)
if (!framed && view !== 'dialog') applyUiZoom(settings.uiZoom);
// Every title shows at once, not after the browser's long wait.
installTooltips(document);
// Every number field gets its − and + buttons; every drop-down list is drawn with icons.
installNumericControls(document);
installIconSelects(document);
// A right click in a text field: the text commands as a strip of icons, in every window.
if (view !== 'menu') installFieldMenu(document);

if (framed) {
  import('./uiframe.js').then(({ runInFrame }) => runInFrame(settings.uiZoom));
} else if (view === 'guide') {
  document.documentElement.classList.add('is-guide');
  import('./guidewindow.js');
} else if (view === 'menu') {
  // Menus in a transparent window of their own (Windows desktop), so they can reach past the app's window.
  import('./menuwindow.js');
} else if (view === 'dialog') {
  // A dialog (settings, about, a question, printing) in a window of its own.
  import('./dialogwindow.js');
} else {
  // A browser window can be as narrow as it likes: the bars go on in a further row (suite.css).
  if (!window.__TAURI_INTERNALS__) document.documentElement.classList.add('is-web');
  import('./app.js');
}
