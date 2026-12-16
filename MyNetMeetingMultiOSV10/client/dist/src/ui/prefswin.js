// 설정 (the preferences) as a window of its own on the desktop (helpwin.js, label win-preferences): the
// same tabs and fields as the browser's popup (preferencesView in dialogs.js). The settings are shared through
// localStorage; every change goes to the main window ('prefs-change'), which applies and stores it as
// before. When the language, the theme or the font changed, or the settings were reset, the main window
// asks this window to draw itself again (win-refresh); the tab shown is kept.
import { loadSettings, normalizeSettings } from '../settings.js';
import { applyLook, bindTitleRow, closeWindow, onRefresh, readParams, ready, titleRowHtml } from '../helpwin.js';
import { emitTo } from '../platform/tauriapi.js';
import { preferencesView } from '../dialogs.js';

function send(message) {
  try { Promise.resolve(emitTo('main', 'prefs-change', message)).catch(() => {}); } catch { /* the main window is gone */ }
}

export function mountPrefsWindow(root) {
  let settings = loadSettings();
  let params = readParams('preferences');
  let tab = params.tab ?? 'general';
  let view = null;
  const ctx = {
    desktop: true,
    settings: () => settings,
    update(patch) {
      settings = normalizeSettings({ ...settings, ...patch });
      send({ op: 'update', patch });
    },
    reset() { send({ op: 'reset' }); },
    // The main window's refresh draws the window again (in the new language, after a reset).
    redraw(next) { tab = next; },
    // The profile (the name others see) is kept by the main window (data.json); it sends it in the params.
    profileName: () => readParams('preferences').name ?? '',
    setProfileName(name) { send({ op: 'profile', name }); },
  };
  const draw = () => {
    if (view) tab = view.tab;
    const next = readParams('preferences');
    // Asked again from the main window (another tab, perhaps).
    if (next.ask && next.ask !== params.ask) tab = next.tab ?? tab;
    params = next;
    applyLook();
    settings = loadSettings();
    view = preferencesView(ctx, tab);
    document.title = view.title;
    root.innerHTML = `<div class="hw-frame popup prefs hw-prefs">${titleRowHtml(view.title, 'gear')}<div class="popup-body">${view.body}</div><div class="popup-foot">${view.foot}</div></div>`;
    view.bind(root.querySelector('.popup'));
  };
  draw();
  bindTitleRow(root);
  root.addEventListener('click', (event) => {
    if (event.target.closest('[data-action="close"]') && !event.target.closest('[data-win]')) closeWindow();
  });
  addEventListener('keydown', (event) => { if (event.key === 'Escape' && !event.defaultPrevented) closeWindow(); });
  onRefresh('preferences', draw);
  requestAnimationFrame(() => ready());
}
