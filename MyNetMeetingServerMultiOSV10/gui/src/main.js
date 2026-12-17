// The page of the desktop window and of the browser admin console (/admin): the window's own
// preferences first (language, theme, font, before the first paint), then the main window (app.js) —
// or, opened as one of the windows of their own (about, shortcuts, the documents, print), that window
// (helpwin.js). The browser loads the ES modules itself (no bundler); index.html links styles.css and buildinfo.js.
import { loadSettings } from './settings.js';
import { setLanguage } from './i18n.js';
import { applyFont, applyTheme, resolveTheme } from './themes.js';
import { installDropdowns } from './ui/dropdown.js';
import { installTooltips } from './ui/tooltip.js';
import { installContextMenus } from './ui/contextmenu.js';
import { bootWindow, windowKind } from './helpwin.js';

const settings = loadSettings();
setLanguage(settings.language);
applyTheme(resolveTheme(settings.theme, globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches, settings.customTheme));
applyFont({ fontWeight: 400, fontStyle: 'normal', ...settings });
installDropdowns(document);
installTooltips(document);
installContextMenus(document);
// A browser window can be narrower than the app's minimum width (a desktop window cannot): scroll sideways then.
if (!window.__TAURI_INTERNALS__) document.documentElement.classList.add('is-web');
const kind = windowKind();
if (kind) bootWindow(kind);
else import('./app.js').then(({ boot }) => boot());
