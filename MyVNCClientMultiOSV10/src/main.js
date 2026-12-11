// The page of the desktop window and of the browser edition: the window's own preferences first
// (language, theme, font, before the first paint), then the main window (app.js). The browser loads
// the ES modules itself (no bundler); index.html links the styles and buildinfo.js. Opened as one of the
// windows of their own (about, shortcuts, the documents, print), the page is that window (helpwin.js).
import { loadSettings } from './settings.js';
import { setLanguage } from './i18n.js';
import { applyFont, applyTheme, resolveTheme } from './themes.js';
import { installDropdowns } from './ui/dropdown.js';
import { installTooltips } from './ui/tooltip.js';
import { bootWindow, windowKind } from './helpwin.js';

const settings = loadSettings();
setLanguage(settings.language);
applyTheme(resolveTheme(settings.theme, globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches, settings.customTheme));
applyFont({ fontWeight: 400, fontStyle: 'normal', ...settings });
installDropdowns(document);
installTooltips(document);
// A browser window can be narrower than the app's minimum width (a desktop window cannot): scroll sideways then.
if (!window.__TAURI_INTERNALS__) document.documentElement.classList.add('is-web');
const kind = windowKind();
if (kind) bootWindow(kind);
else import('./app.js').then(({ boot }) => boot());
