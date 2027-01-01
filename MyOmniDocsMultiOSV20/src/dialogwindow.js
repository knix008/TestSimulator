// A dialog in a window of its own (desktop). Rust opened this window with
// window.__MYOMNIDOCS_DIALOG__ = { id, kind, params, owner, width, height, fixed }: this page draws
// that dialog filling the window, sizes the window to it and shows it, and when the dialog is done
// sends its answer to the owner window ("dialog-result") and closes. Changes the settings and the
// user dictionary make are sent to the main window ("app-call"), which applies and stores them.
import { drawInWindow, renderAlert, renderConfirm, renderForm } from './ui/dialog.js';
import { renderAbout, renderSettings, renderShortcuts, renderTutorialAsk } from './ui/appdialogs.js';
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
import { renderSlideTableStyles } from './slide/tablestylewindow.js';
import { renderPictureStyles } from './ui/picturewindows.js';
import { renderProofSigns } from './ui/reviewwindows.js';
import { renderMacroEditor } from './extras/macroeditor.js';
import { renderInput, renderMessage } from './extras/vbaboxes.js';
import { renderPermit } from './extras/permitwindow.js';
import { renderCloudBrowser } from './extras/cloud.js';
import { renderLatexWindow } from './latex/windows.js';
import { load as latexSettings, normalize as latexNormal } from './latex/settings.js';
import { ask as latexEngine, start as startLatex } from './latex/engine.js';
import { renderCustomize } from './suite/customize.js';
import { setLanguage } from './i18n.js';
import { applyFont, applyTheme, themeNow, watchSystemLook } from './themes.js';
import { applyUiZoom, fittingZoom, uiZoom } from './uizoom.js';
import { loadSettings, normalizeSettings } from './domain/settings.js';
import * as native from './platform/native.js';
import { tauriApi } from './platform/tauriapi.js';

const spec = window.__MYOMNIDOCS_DIALOG__;
let settings = loadSettings(globalThis.localStorage);

function applyLook() {
  setLanguage(settings.language);
  applyTheme(themeNow(settings));
  applyFont(settings);
}

// The box the dialog is drawn in, once it is there.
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
  // (The width first: the text of a box as wide as its window wraps at that width.)
  await native.fitDialogWindow(spec.owner, spec.width * z, (await heightOf()) * z).catch(() => {});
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
    if ('uiZoom' in patch) fitWindow();
    callMain('updateSettings', patch, options);
  },
  notify: (kind, text) => callMain('notify', kind, text),
  version: () => spec.params?.version ?? '',
  // A command of the extras run in the main window (Settings → Macros: the macro editor).
  extrasRun: (id) => callMain('extrasRun', id),
};

/** What the windows of the LaTeX editor see as the program; the main window keeps the settings and the text. */
let latexOwn = null;
const latexHost = {
  settings: () => { latexOwn ??= latexSettings(); return { ...latexOwn, author: settings.author }; },
  update(patch) { latexOwn = latexNormal({ ...latexHost.settings(), ...patch }); callMain('latexCall', 'update', patch); },
  notify: (text, kind = 'info') => callMain('notify', kind, text),
  formula: (answer) => callMain('latexCall', 'formula', answer),
  engine: async (method, args = {}, bytes = null) => { await startLatex(); return latexEngine(method, args, bytes); },
};

let sent = false;
async function finish(result) {
  if (sent) return;
  sent = true;
  const [{ emitTo }, { getCurrentWindow }] = await Promise.all([tauriApi('event'), tauriApi('window')]);
  // The program itself waits for the answer of a permission window, not the page that asked.
  if (spec.kind === 'permit') await native.invokeCommand('permit_answer', { choice: String(result ?? 'refuse') }).catch(() => {});
  else await emitTo(spec.owner, 'dialog-result', { id: spec.id, result: result ?? null }).catch(() => {});
  await getCurrentWindow().destroy();
}

async function main() {
  document.documentElement.classList.add('is-dialog-window');
  applyLook();
  watchSystemLook(applyLook);
  // Alt+F4 or the taskbar: the same as Cancel (only a question answers with a word).
  const { getCurrentWindow } = await tauriApi('window');
  getCurrentWindow().onCloseRequested((event) => { event.preventDefault(); finish(['confirm', 'print', 'vbaMessage'].includes(spec.kind) ? 'cancel' : null); });
  drawInWindow({
    drag: () => native.windowDrag(),
    // Fixed dialogs keep their size; the others take the height of their content.
    ready: (box) => { drawn = box; fitWindow(); },
  });
  const p = spec.params ?? {};
  const run = {
    confirm: () => renderConfirm(p),
    alert: () => renderAlert(p),
    form: () => renderForm(p),
    settings: () => renderSettings(app, p.tab),
    about: () => renderAbout(p),
    tutorialAsk: () => renderTutorialAsk(p),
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
    slidetablestyles: () => renderSlideTableStyles(p),
    picturestyles: () => renderPictureStyles(p),
    proofsigns: () => renderProofSigns(p),
    // The extras: the macro editor (stays open) and the cloud drive's file browser.
    macroEditor: () => renderMacroEditor(p),
    vbaMessage: () => renderMessage(p),
    vbaInput: () => renderInput(p),
    permit: () => renderPermit(p),
    cloud: () => renderCloudBrowser(p),
    customize: () => renderCustomize(p),
    // (One that stays open is closed by the main window too.)
    latex: async () => { getCurrentWindow().listen('dialog-close', () => finish(null)); await startLatex(); return renderLatexWindow(p, latexHost); },
    // Stays open: Insert sends the TeX to the main window; the main window sends the next one to edit.
    equation: () => renderEquation(p, {
      insert: (tex, editing) => callMain('insertEquationTex', tex, editing),
      listen: (load) => getCurrentWindow().listen('equation-load', (event) => load(event.payload?.tex ?? '', event.payload?.editing, event.payload?.pad)),
    }),
  }[spec.kind];
  if (!run) { await finish(null); return; }
  await finish(await run());
}

main().catch((error) => {
  console.error(error);
  finish('cancel');
});
