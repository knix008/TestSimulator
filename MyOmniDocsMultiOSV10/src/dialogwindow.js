// A dialog in a window of its own (desktop). Rust opened this window with
// window.__MYOMNIDOCS_DIALOG__ = { id, kind, params, owner, width, height, fixed }: this page draws
// that dialog filling the window, sizes the window to it and shows it, and when the dialog is done
// sends its answer to the owner window ("dialog-result") and closes. Changes the settings and the
// user dictionary make are sent to the main window ("app-call"), which applies and stores them.
import { drawInWindow, renderAlert, renderConfirm, renderForm } from './ui/dialog.js';
import { renderAbout, renderSettings, renderShortcuts } from './ui/appdialogs.js';
import { renderPrint } from './ui/printwindow.js';
import { renderSpelling } from './ui/spellwindow.js';
import { useSettings as spellSettings } from './ui/spell.js';
import { renderSymbols } from './ui/symbolwindow.js';
import { renderEquation } from './ui/equationwindow.js';
import { renderTabs } from './ui/tabswindow.js';
import { renderSources } from './ui/sourceswindow.js';
import { renderDrawing } from './ui/wordwindows.js';
import { renderWordArt, renderTextEffects } from './ui/wordartwindow.js';
import { renderHanja, renderThesaurus, renderGallery, renderEnclose } from './ui/pluswindows.js';
import { renderTableStyles } from './ui/tablewindows.js';
import { renderPictureStyles } from './ui/picturewindows.js';
import { renderProofSigns } from './ui/reviewwindows.js';
import { renderMacroEditor } from './extras/macroeditor.js';
import { renderInput, renderMessage } from './extras/vbaboxes.js';
import { renderCloudBrowser } from './extras/cloud.js';
import { renderCustomize } from './suite/customize.js';
import { setLanguage } from './i18n.js';
import { applyFont, applyTheme, resolveTheme } from './themes.js';
import { loadSettings, normalizeSettings } from './domain/settings.js';
import * as native from './platform/native.js';
import { tauriApi } from './platform/tauriapi.js';

const spec = window.__MYOMNIDOCS_DIALOG__;
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
let settings = loadSettings(globalThis.localStorage);

function applyLook() {
  setLanguage(settings.language);
  applyTheme(resolveTheme(settings.theme, prefersDark(), settings.customTheme));
  applyFont(settings);
}

async function callMain(method, ...args) {
  const { emitTo } = await tauriApi('event');
  await emitTo('main', 'app-call', { method, args });
}

/** What the settings and dictionary dialogs see as "the app" here. */
const app = {
  settings: () => settings,
  updateSettings(patch, options) {
    settings = normalizeSettings({ ...settings, ...patch });
    applyLook();
    callMain('updateSettings', patch, options);
  },
  notify: (kind, text) => callMain('notify', kind, text),
  version: () => spec.params?.version ?? '',
  // A command of the extras run in the main window (Settings → Macros: the macro editor).
  extrasRun: (id) => callMain('extrasRun', id),
};

let sent = false;
async function finish(result) {
  if (sent) return;
  sent = true;
  const [{ emitTo }, { getCurrentWindow }] = await Promise.all([tauriApi('event'), tauriApi('window')]);
  await emitTo(spec.owner, 'dialog-result', { id: spec.id, result: result ?? null }).catch(() => {});
  await getCurrentWindow().destroy();
}

async function main() {
  document.documentElement.classList.add('is-dialog-window');
  applyLook();
  // Alt+F4 or the taskbar: the same as Cancel.
  const { getCurrentWindow } = await tauriApi('window');
  getCurrentWindow().onCloseRequested((event) => { event.preventDefault(); finish('cancel'); });
  drawInWindow({
    drag: () => native.windowDrag(),
    // Fixed dialogs keep their size; the others take the height of their content.
    ready: (box) => {
      const height = spec.fixed ? spec.height : Math.ceil(box.getBoundingClientRect().height);
      native.fitDialogWindow(spec.owner, spec.width, height).catch(() => {});
    },
  });
  const p = spec.params ?? {};
  const run = {
    confirm: () => renderConfirm(p),
    alert: () => renderAlert(p),
    form: () => renderForm(p),
    settings: () => renderSettings(app, p.tab),
    about: () => renderAbout(p),
    shortcuts: () => renderShortcuts(p),
    print: () => renderPrint(p),
    symbols: () => renderSymbols(),
    spelling: () => { spellSettings(() => settings); return renderSpelling(p); },
    tabs: () => renderTabs(p),
    sources: () => renderSources(p),
    drawing: () => renderDrawing(p),
    wordart: () => renderWordArt(p),
    texteffects: () => renderTextEffects(p),
    hanja: () => renderHanja(p),
    thesaurus: () => renderThesaurus(p),
    gallery: () => renderGallery(p),
    enclose: () => renderEnclose(p),
    tablestyles: () => renderTableStyles(p),
    picturestyles: () => renderPictureStyles(p),
    proofsigns: () => renderProofSigns(p),
    // The extras: the macro editor (stays open) and the cloud drive's file browser.
    macroEditor: () => renderMacroEditor(p),
    vbaMessage: () => renderMessage(p),
    vbaInput: () => renderInput(p),
    cloud: () => renderCloudBrowser(p),
    customize: () => renderCustomize(p),
    // Stays open: Insert sends the TeX to the main window; the main window sends the next one to edit.
    equation: () => renderEquation(p, {
      insert: (tex, editing) => callMain('insertEquationTex', tex, editing),
      listen: (load) => getCurrentWindow().listen('equation-load', (event) => load(event.payload?.tex ?? '', event.payload?.editing)),
    }),
  }[spec.kind];
  if (!run) { await finish(null); return; }
  await finish(await run());
}

main().catch((error) => {
  console.error(error);
  finish('cancel');
});
