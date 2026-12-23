// What a window beside the main one (a dialog) shares with it: the settings and
// their look, the engine's state, and calls to the main window for what only it can do.
import { ctx, loadScan, loadState } from './context.js';
import { errorText } from './core.js';
import { setLanguage, L } from './i18n.js';
import { applyFont, applyTheme, resolveTheme } from './themes.js';
import { loadSettings, normalizeSettings, storeSettings, STORAGE_KEY } from './domain/settings.js';
import { alertDialog } from './ui/dialog.js';
import * as native from './platform/native.js';

const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
let settings = loadSettings(globalThis.localStorage);
export function applyLook() {
  setLanguage(settings.language);
  applyTheme(resolveTheme(settings.theme, prefersDark(), settings.customTheme));
  applyFont(settings);
}
export const callMain = async (method, ...args) => { if (native.desktop) await native.emitTo('main', 'app-call', { method, args }); };

/** Fills in ctx for this window. onLook: the look changed in the main window. */
export async function setupSatellite({ onLook = () => {}, own = {} } = {}) {
  Object.assign(ctx, {
    settings: () => settings,
    updateSettings(patch, options) {
      settings = normalizeSettings({ ...settings, ...patch });
      applyLook();
      if (native.desktop) callMain('updateSettings', patch, options); else storeSettings(globalThis.localStorage, settings);
    },
    notify: (kind, text) => callMain('notify', kind, text),
    fail: async (error) => { console.warn(error); await alertDialog({ title: L('문제가 생겼습니다', 'Something went wrong'), message: errorText(error).split('\n')[0], detail: errorText(error).split('\n').slice(1).join('\n'), error: true }); },
    errorText,
    // What Undo must know of is done by the main window; the engine's news brings it back here.
    done: (step) => callMain('notify', 'success', step.label),
    judgeThere: (list, status, note) => callMain('judge', list, status, note),
    refreshScan: () => (ctx.data ? loadScan(ctx.data.scan.id) : null),
    openScan() {}, openFinding() {}, chooseTarget() {}, selectionChanged() {}, askAi() {},
    run: (command, arg) => callMain('run', command, arg),
    reload: async () => { await loadState(); await callMain('reload'); },
    ...own,
  });
  globalThis.addEventListener('storage', (event) => { if (event.key === STORAGE_KEY) { settings = loadSettings(globalThis.localStorage); applyLook(); onLook(); } });
  applyLook();
  await loadState().catch((error) => console.warn(error));
}
