// One bundle serves every window: the main app, and the popup windows
// ("popup-settings", "popup-menu", …) — OS windows on the desktop, frames
// (index.html?popup=<kind>) in the web build.
import './styles.css';
import { loadSettings } from './domain/settings.js';
import { setLanguage } from './i18n.js';
import { applyFont, applyTheme, resolveTheme } from './themes.js';

const settings = loadSettings(globalThis.localStorage);
setLanguage(settings.language);
// Before the first paint, so no window flashes in the wrong colours.
applyTheme(resolveTheme(settings.theme, globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches, settings.customTheme));
applyFont(settings);

const label = window.__TAURI_INTERNALS__?.metadata?.currentWindow?.label
  ?? (new URLSearchParams(location.search).get('popup') ? `popup-${new URLSearchParams(location.search).get('popup')}` : 'main');

if (label.startsWith('popup-')) {
  document.documentElement.classList.add('is-popup');
  import('./popup.js');
} else if (label.startsWith('doc-') || new URLSearchParams(location.search).has('viewer')) {
  // The user's guide and the tutorial document: windows of their own (src/viewer.js).
  import('./viewer.js');
} else {
  import('./app.js');
}
