// A dialog in a window of its own (desktop). The program opened this window with
// window.__MYLATEX_DIALOG__ = { id, kind, params, owner, width, height, fixed }: this page draws that
// dialog filling the window, sizes the window to it, and when it is done sends its answer to the owner
// ("dialog-result") and closes. What it needs of the engine or the settings it asks of the main window.
import { drawInWindow, renderAlert, renderConfirm, renderForm } from './ui/dialog.js';
import { WINDOWS } from './windows.js';
import { setLanguage } from './i18n.js';
import { applyFont, applyTheme, themeNow, watchSystemLook } from './themes.js';
import { applyUiZoom, fittingZoom, uiZoom } from './uizoom.js';
import { loadSettings, normalizeSettings } from './domain/settings.js';
import * as native from './platform/native.js';
import { listen } from './platform/backend.js';
import { tauriApi } from './platform/tauriapi.js';

const spec = window.__MYLATEX_DIALOG__;
let settings = loadSettings(globalThis.localStorage);
function applyLook() { setLanguage(settings.language); applyTheme(themeNow(settings)); applyFont(settings); }

let drawn = null;
/** The window takes the dialog's size at the interface size (a smaller one where the screen has no room for it). */
async function fitWindow() {
  if (!drawn) return;
  const heightOf = async () => {
    if (spec.fixed) return spec.height;
    // As high as its content is at the width the window will have.
    await new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); setTimeout(done, 150); });
    drawn.style.setProperty('width', `${spec.width}px`, 'important');
    const height = Math.ceil(drawn.getBoundingClientRect().height);
    drawn.style.removeProperty('width');
    return height;
  };
  await applyUiZoom(fittingZoom(settings.uiZoom, spec.width, await heightOf()) * 100);
  const z = uiZoom();
  await native.fitDialogWindow(spec.owner, spec.width * z, (await heightOf()) * z).catch(() => {});
}

// Questions to the main window, each with a number; the answers come back with it.
let asked = 0;
const waiting = new Map();
async function main(method, args, data = null) {
  const { emitTo } = await tauriApi('event');
  asked += 1;
  const id = asked;
  const answer = new Promise((done, failed) => waiting.set(id, { done, failed }));
  await emitTo('main', 'window-asks', { id, from: spec.label ?? (await tauriApi('webviewWindow')).getCurrentWebviewWindow().label, method, args, data: data ? native.toBase64(data) : null });
  return answer;
}
const host = {
  settings: () => settings,
  update(patch) {
    settings = normalizeSettings({ ...settings, ...patch });
    applyLook();
    if ('uiZoom' in patch) fitWindow();
    return main('update', patch);
  },
  async engine(method, args = {}, bytes = null) {
    const r = await main('engine', { method, args }, bytes);
    return { value: r.value, data: r.data ? native.fromBase64(r.data) : null };
  },
  formula: (answer) => main('formula', answer),
  notify: (text, kind) => main('notify', { text, kind }),
};

let sent = false;
async function finish(result) {
  if (sent) return;
  sent = true;
  const [{ emitTo }, { getCurrentWindow }] = await Promise.all([tauriApi('event'), tauriApi('window')]);
  await emitTo(spec.owner, 'dialog-result', { id: spec.id, result: result ?? null }).catch(() => {});
  await getCurrentWindow().destroy();
}

async function start() {
  document.documentElement.classList.add('is-dialog-window');
  applyLook();
  watchSystemLook(applyLook); await listen();
  const { getCurrentWebviewWindow } = await tauriApi('webviewWindow');
  const win = getCurrentWebviewWindow();
  await win.listen('window-answer', ({ payload: p }) => { const w = waiting.get(p.id); waiting.delete(p.id); if (p.error) w?.failed(new Error(p.error)); else w?.done(p); });
  await win.listen('dialog-close', () => finish(null));
  // Alt+F4 or the taskbar: the same as Cancel.
  win.onCloseRequested((event) => { event.preventDefault(); finish(spec.kind === 'confirm' ? 'cancel' : null); });
  drawInWindow({ drag: () => native.windowDrag(), resize: spec.resizable ? () => native.windowDrag('SouthEast') : null, ready: (box) => { drawn = box; fitWindow(); } });
  const p = spec.params ?? {};
  const own = { confirm: renderConfirm, alert: renderAlert, form: renderForm }[spec.kind];
  if (own) { await finish(await own(p)); return; }
  const w = WINDOWS[spec.kind];
  await finish(w ? await (await w.load())(p, host, w) : null);
}
start().catch((error) => { console.error(error); finish('cancel'); });
