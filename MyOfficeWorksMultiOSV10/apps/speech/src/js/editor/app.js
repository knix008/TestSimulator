// MySpeechMaster — main window entry point.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
// MyOfficeWorks: the program switcher, the shared theme / language / recent files (nothing outside it).
import * as suite from '../suite/suite.js';
import { mix as mixColor, resolveTheme as resolveSuiteTheme } from '../suite/themes.js';
import { setLang, t, applyI18n, onLang } from '../core/i18n.js';
import { applyIcons, icon } from './uiIcons.js';
import { canvas } from './canvas.js';
import { ui, bindStoreToUi } from './ui.js';
import { buildMenubar, elementMenu, canvasMenu } from './menus.js';
import { buildToolbar, updateToolbar } from './toolbar.js';
import { initSlidesPanel } from './slidesPanel.js';
import { initInspector } from './inspector.js';
import { initTextPackage } from './textPackage.js';   // package text
import { run, matchKey } from './commands.js';
import { dialogOpen } from './dialogs.js';
import { chartDataDialog } from './insertDialogs.js';
import * as ops from './ops.js';
import * as files from '../io/files.js';
import * as P from '../io/platform.js';
import { debounce } from '../core/util.js';
import { showActive } from '../show/launch.js';
import { initCollab } from '../db/collab.js';   // package collab
import { sessions } from '../core/sessions.js';            // package tabs
import { initDocTabs, isTabCommand } from './docTabs.js';   // package tabs
import { initPictures } from '../pictures/picCommands.js';   // package pictures
import { EDITWIN } from '../limits/editWindow.js';   // package limits: a second editing window (New Window)

function desktopBridge() {
  if (!P.isDesktop || EDITWIN) return;   // package limits: a second window draws its menus in the page
  const T = window.__TAURI__;
  // contextMenu.js draws menus in the menu overlay window through these
  window.electronAPI = {
    popupMenu: (data) => T.core.invoke('popup_menu_show', { payload: data }),
    popupMenuHide: () => T.core.invoke('popup_menu_hide'),
    popupMenuRefresh: (data) => T.core.invoke('popup_menu_refresh', { payload: data }),
    popupMenuVisible: () => T.core.invoke('popup_menu_visible'),
    onPopupMenuEvent: (cb) => { T.event.listen('popup-menu-event', (e) => cb(e.payload)); },
  };
}

function keyboard() {
  document.addEventListener('keydown', (e) => {
    if (showActive() && document.getElementById('inline-show')) return;
    if (dialogOpen() && !e.target.closest?.('#app')) return;
    if (dialogOpen()) return;
    const inField = e.target.closest?.('input, textarea, select, [contenteditable="true"]');
    const editing = !!canvas.editing;
    const id = matchKey(e);
    if (editing) {
      // inside text: formatting shortcuts go through the app (consistent markup), the rest is typing
      if (id && ['bold', 'italic', 'underline', 'sup', 'sub', 'bigger', 'smaller', 'alignTextL', 'alignTextC', 'alignTextR', 'alignTextJ', 'link', 'save', 'saveAs', 'print', 'playStart', 'playCurrent', 'find', 'replace', 'clearFormat', 'pasteSpecial', 'inlineEquation'].includes(id) || isTabCommand(id)) { e.preventDefault(); run(id); }
      return;
    }
    if (inField && !e.target.closest('#canvas-scroll')) {
      if (id && (['save', 'saveAs', 'print', 'new', 'open'].includes(id) || isTabCommand(id))) { e.preventDefault(); run(id); }
      return;
    }
    if (ui.homeOpen) { if (id && ['new', 'open', 'settings', 'guide', 'library', 'newFromTemplate'].includes(id) || isTabCommand(id)) { e.preventDefault(); run(id); } return; }
    if (!store.doc) { if (id) { e.preventDefault(); run(id); } return; }
    const sel = store.selected();
    const typingStart = sel.length === 1 && sel[0].text && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
    // single-letter tools only with no modifier and nothing to type into
    // Ctrl+V: the webview's own paste event brings everything the system clipboard holds (pictures and files from
    // other programs too); the command reads the clipboard itself only when no paste event comes
    if (id === 'paste') { keyPasteAt = performance.now(); setTimeout(() => { if (keyPasteAt) { keyPasteAt = 0; run('paste'); } }, 80); return; }
    if (id && !(id === 'textBox' || id === 'line' || id === 'pen')) { e.preventDefault(); run(id); return; }
    if (typingStart) {
      canvas.beginEdit(sel[0].id);
      const r = document.createRange(); r.selectNodeContents(canvas.editing.el); r.collapse(false);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      return;
    }
    if (id && (e.key.length === 1) && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); run(id); return; }
    const step = e.shiftKey ? 10 : settings.get('nudge') || 1;
    switch (e.key) {
      case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown':
        if (sel.length) {
          e.preventDefault();
          const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
          ops.updateSel(t('i.position'), (x) => { if (!x.locked) ops.moveEl(x, dx, dy); }, 'nudge');
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { const s = store.doc.slides[store.slideIndex + 1]; if (s) store.goto(s.id); }
        else { const s = store.doc.slides[store.slideIndex - 1]; if (s) store.goto(s.id); }
        break;
      case 'PageDown': { e.preventDefault(); const s = store.doc.slides[store.slideIndex + 1]; if (s) store.goto(s.id); break; }
      case 'PageUp': { e.preventDefault(); const s = store.doc.slides[store.slideIndex - 1]; if (s) store.goto(s.id); break; }
      case 'Backspace': if (sel.length) { e.preventDefault(); ops.deleteSelection(); } break;
      case 'Escape':
        if (canvas.tool) canvas.setTool(null);
        else if (canvas.cropping) { canvas.cropping = null; canvas.drawOverlay(); }
        else if (store.editingMaster) ui.toggleMaster();
        else if (store.view !== 'normal') ui.setView('normal');
        else store.select([]);
        break;
      case 'Tab': {
        e.preventDefault();
        const list = store.slide.elements;
        if (!list.length) break;
        const i = list.findIndex((x) => x.id === store.selection[0]);
        const n = (i + (e.shiftKey ? -1 : 1) + list.length) % list.length;
        store.select([list[n].id]);
        break;
      }
      case 'Enter': case 'F2':
        if (sel.length === 1 && (sel[0].text || sel[0].type === 'shape')) { e.preventDefault(); canvas.beginEdit(sel[0].id); }
        break;
      default:
        // typing on a selected text object starts editing with that character
        if (sel.length === 1 && sel[0].text && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          canvas.beginEdit(sel[0].id);
          const r = document.createRange(); r.selectNodeContents(canvas.editing.el); r.collapse(false);
          const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        }
    }
  });
}

let keyPasteAt = 0;   // Ctrl+V pressed: its paste event is on the way

function clipboardAndDrop() {
  document.addEventListener('paste', async (e) => {
    const fromKey = keyPasteAt; keyPasteAt = 0;
    if (canvas.editing || dialogOpen() || e.target.closest?.('input, textarea, [contenteditable="true"]') || !store.doc || ui.homeOpen) return;
    if (!fromKey && !e.isTrusted) return;
    e.preventDefault();
    // package dnd: pasted files go through the drop pipeline (every picture format, files as objects);
    // the app's own copy wins only while the system clipboard still holds it (textmore/paste.js smartPaste)
    const cd = e.clipboardData;
    run('paste', { files: [...(cd?.files || [])], html: cd?.getData('text/html') || '', text: cd?.getData('text/plain') || '' });
  });
  // package dnd: drops from outside (files, web pages, other programs) on the slide, the slide list and the window
  import('../dnd/dnd.js').then((m) => m.initDnd(canvas));
  if (P.isDesktop) {
    // the OS drop gives paths (webview drag & drop is handled by Tauri on the desktop)
    window.__TAURI__.event.listen('tauri://drag-drop', async (ev) => {
      for (const p of ev.payload?.paths || []) {
        if (/\.(spch|myspeech|pptx|ppsx|potx|pptm|ppsm|potm|odp|otp|ppt|pps|pot)$/i.test(p)) { await files.openPath(p); continue; }   // one tab each
        if (!store.doc) continue;
        const bytes = await P.readFile(p);
        await files.handleDrop([new File([bytes], p.split(/[\\/]/).pop())], null);
      }
    }).catch(() => {});
  }
}

async function closeGuard() {
  // every open tab counts, not only the one in front
  window.addEventListener('beforeunload', (e) => { if ((store.dirty || sessions.dirtyList().length) && !P.isDesktop) { e.preventDefault(); e.returnValue = ''; } });
  if (!P.isDesktop) return;
  const w = window.__TAURI__.window.getCurrentWindow();
  if (EDITWIN) { await w.onCloseRequested(() => { w.destroy(); }); return; }   // package limits: the main window owns the document
  await w.onCloseRequested(async (e) => {
    e.preventDefault();
    await ui.savePlace();
    if (await files.confirmCloseAll()) { for (const s of sessions.list) s.patch({ dirty: false }); store.setDirty(false); files.saveOpenTabs(); w.destroy(); }
  });
}

/** MyOfficeWorks: the theme and the language chosen on the start screen or in another program, and back. */
/** MyOfficeWorks: an example from samples/ as an untitled presentation in a new tab (Save asks
 *  where; the example stays as it is) — as the program's own sample opener (content/sampleFiles.js). */
async function openSuiteSample(path) {
  const [D, F, { uid }, { loadIntoTab }] = await Promise.all([import('../io/document.js'), import('../io/formats.js'), import('../core/util.js'), import('../io/files.js')]);
  const bundle = await P.openDocumentPath(path);
  const { doc, media } = D.bundleToDoc(bundle);
  F.takeSource(doc);
  const now = new Date().toISOString();
  doc.id = uid('d');
  doc.created = now;
  doc.modified = now;
  const name = await suite.exampleName(path);   // the start screen's name for it, as in every function
  if (name) doc.title = name;
  await loadIntoTab(doc, { origin: 'built', media });
}

function joinSuite() {
  if (!suite.inSuite()) return;
  const theme = suite.suiteTheme();
  const lang = suite.suiteLanguage();
  // This program's own theme stays when it is already the nearest one to the suite's.
  if (theme && theme !== 'custom' && suite.suiteThemeForSpeech(settings.get('uiTheme')) !== theme) {
    const mine = suite.SPEECH_THEME[theme];
    if (mine) settings.set('uiTheme', mine);
  }
  if (lang && lang !== settings.get('lang')) settings.set('lang', lang);
  settings.on('change', (key, value) => {
    if (key === 'uiTheme' && value !== 'custom') suite.savePrefs({ theme: suite.suiteThemeForSpeech(value) });
    if (key === 'lang') suite.savePrefs({ language: value });
  });
  const addRecent = settings.addRecent.bind(settings);
  settings.addRecent = (entry) => { addRecent(entry); if (entry?.path) suite.addRecent(entry.path); };
  suite.onLeave(async () => {
    await ui.savePlace();
    if (!(await files.confirmCloseAll())) return false;
    for (const s of sessions.list) s.patch({ dirty: false });
    store.setDirty(false);
    files.saveOpenTabs();
    return true;
  });
  suite.installSwitcher({ getLanguage: () => settings.get('lang') });
  // The window buttons: the program's pictures and colours (as in the other functions).
  const winIcon = (name, cls = '') => icon(name).replace('class="icon"', `class="icon${cls ? ` ${cls}` : ''}"`);
  const winButton = (id, html) => { const button = document.getElementById(id); if (button && html) button.innerHTML = html; };
  winButton('win-min', winIcon('winMinimize'));
  winButton('win-max', winIcon('winMaximize', 'win-max-icon') + winIcon('winRestore', 'win-restore-icon'));
  winButton('win-close', winIcon('winClose'));
  suite.markSwitcher(document.getElementById('app-brand'));
  // One palette for the whole program: this function's own theme list picks the nearest suite theme, and
  // the window is painted with that suite theme's colours (as the start screen and the other functions are).
  const dark = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
  const paint = () => paintSuitePalette(settings.get('uiTheme') === 'custom' ? null : (suite.suiteTheme() || 'system'), dark?.matches ?? false);
  // setUiTheme clears the inline colours each time it applies a theme: paint again after it
  const setUiTheme = ui.setUiTheme;
  ui.setUiTheme = function (...args) { const result = setUiTheme.apply(this, args); paint(); return result; };
  paint();
  settings.on('change', (key) => { if (key === 'uiTheme') paint(); });
  dark?.addEventListener?.('change', () => setTimeout(paint));
}

const SUITE_VARS = ['--t-bg0', '--t-bg1', '--t-bg2', '--t-bar', '--t-side', '--t-border', '--t-text', '--t-text2', '--t-muted', '--t-accent', '--t-link', '--t-selected', '--t-selected-inactive', '--t-status', '--t-viewer'];
/** Sets this window's colour variables from a suite theme (null: back to this function's own theme). */
function paintSuitePalette(id, prefersDark) {
  const root = document.documentElement;
  if (!id) { for (const name of [...SUITE_VARS, ...SHARED_NAMES, '--btn-hover', '--btn-active']) root.style.removeProperty(name); delete root.dataset.owIcons; return; }
  const theme = resolveSuiteTheme(id, prefersDark);
  const c = theme.colors;
  const values = [c.bg, c.panel, c.surface2, c.toolbar, c.panel, c.border, c.text, c.muted, c.muted, c.accent, c.accent, mixColor(c.accent, c.surface, 0.3), c.hover, c.status, c.bg];
  SUITE_VARS.forEach((name, i) => root.style.setProperty(name, values[i]));
  // The buttons' hover and pressed colours and the icons' shades, as in the other functions.
  root.style.setProperty('--btn-hover', c.hover);
  root.style.setProperty('--btn-active', mixColor(c.accent, c.surface, 0.22));
  root.dataset.owIcons = theme.dark ? 'dark' : 'light';
  // The other functions' names for the same colours: the program's shared parts (status bar, about window) read them.
  [c.surface, c.status, c.panel].forEach((value, i) => root.style.setProperty(SHARED_NAMES[i], value));
}
const SHARED_NAMES = ['--surface', '--status', '--panel'];

async function boot() {
  if (!EDITWIN) joinSuite();
  desktopBridge();
  setLang(settings.get('lang'));
  P.setBackendLanguage(settings.get('lang'));
  ui.setUiTheme(settings.get('uiTheme'));
  applyI18n();
  applyIcons();
  window.ContextMenu?.init();
  window.Tooltip?.init?.();
  ui.initWindow();
  buildMenubar();
  buildToolbar();
  import('./formatBar.js').then((m) => m.initFormatBar()).catch((e) => console.error('format bar', e));   // the second tool bar
  document.getElementById('menubar-home-icon').innerHTML = (await import('./uiIcons.js')).icon('home');
  document.getElementById('menubar-home').addEventListener('click', () => ui.toggleHome());
  ui.initPanels();
  for (const id of ['left-tabs', 'right-tabs']) window.TabStrip?.enhance(document.getElementById(id));
  window.TabStrip?.enhance(document.getElementById('bottom-tabs'));
  ui.initStatus();
  // Start screen at startup: draw it now, before the editor packages load, so the window opens
  // on it (index.html already hid the editor). Files given at launch open a document instead.
  const launchList = EDITWIN ? [] : await P.launchFiles();
  const bootHome = document.documentElement.classList.contains('boot-home');
  if (bootHome && !launchList.length) await ui.showHome(true);
  document.documentElement.classList.remove('boot-home');
  ui.initNotes();
  canvas.init();
  import('./panelRails.js').then((m) => m.initPanelRails());   // folded side panels show their parts (icon + vertical label)
  import('./commandSearch.js').then((m) => { const paint = m.initCommandSearch(); if (paint) onLang(paint); });   // the menu bar's command search box (Alt+Q)
  import('./rulerMouse.js').then((m) => m.initRulerMouse(canvas));   // package start: mouse position on the rulers
  await import('../tables/tableCanvas.js').then((m) => m.initTableCanvas()).catch((e) => console.error('tables', e));   // package tables: cells, borders, Draw Table, paste
  initSlidesPanel();
  import('./masterView.js').then((m) => m.initMasterView()).catch((e) => console.error('master view', e));   // package master
  await initInspector();
  initTextPackage();   // package text
  await import('../textmore/tmInit.js').then((m) => m.initTextmore()).catch((e) => console.error('textmore', e));   // package textmore
  initPictures();   // package pictures: picture adjustments engine + styles
  await import('./shapeDock.js').then((m) => m.initShapeDock()).catch((e) => console.error('shape tools', e));   // left panel: shape drawing tools
  await import('../imglib/dock.js').then((m) => m.initImageLibrary()).catch((e) => console.error('image library', e));   // package cliplib: left panel stack + image library
  bindStoreToUi();
  initCollab();   // package collab: versions, co-authoring, comments, compare, protection
  ui.refreshChrome = () => updateToolbar();
  const tb = debounce(updateToolbar, 50);
  store.on('change', tb); store.on('selection', tb); store.on('slide', tb); store.on('doc', tb); store.on('dirty', tb);
  settings.on('change', (k) => { if (['showRulers', 'showGrid', 'showGuides', 'snap', 'smartGuides', '*'].includes(k)) tb(); });   // rulers / grid / guides / snap buttons show on / off
  canvas.on('contextmenu', (e, el) => {
    if (el && !store.selection.includes(el.id)) store.select([el.id]);
    ContextMenu.show(e.clientX, e.clientY, el ? elementMenu(el) : canvasMenu());
  });
  import('./panelMenus.js').then((m) => m.initPanelMenus()).catch((e) => console.error('panel menus', e));   // right-click menus of the left / right / bottom panels
  canvas.on('editChart', (el) => chartDataDialog(el));
  document.getElementById('slides-list').addEventListener('dblclick', (e) => { if (!e.target.closest('.thumb-row')) run('newSlide'); });
  keyboard();
  import('../show/remoteEditor.js').then((m) => m.installEditorRemote(run)).catch((e) => console.error('remote', e));   // package remote: learned start keys, keys forwarded to a desktop show
  clipboardAndDrop();
  closeGuard();
  if (!EDITWIN) files.startAutosave();   // package limits: a second window does not autosave (the main window does)
  ui.updateEmpty();
  ui.updateStatus();
  ui.setAiStatus('unknown');
  initDocTabs();
  // what to show first: last time's tabs and the files given at launch (one tab each),
  // else the start page (or a new document)
  if (EDITWIN) await import('../limits/editWindow.js').then((m) => m.startSecondary());   // package limits: the document comes from the main window
  else {
  let opened = await files.restoreOpenTabs().catch(() => 0);
  for (const f of [...launchList, ...await P.launchFiles()]) if (await files.openPath(f)) opened++;
  // macOS: documents opened from Finder while running (or just after start) arrive as an event
  const openLater = async () => { for (const f of await P.launchFiles()) if (await files.openPath(f)) await ui.showHome(false); };
  if (P.isDesktop) P.listenEvent('open-files', () => { openLater().catch((e) => console.error(e)); }).then(() => openLater()).catch(() => {});
  // MyOfficeWorks: what the start screen asked for ("new": straight to the editor with a new
  // presentation, never this program's own start page; "open": the open dialog).
  const action = await suite.takeAction();
  if (action === 'new') { await files.newDocument(); if (ui.homeOpen) await ui.showHome(false); }
  else if (action?.startsWith('sample:')) {
    // The change into this function plays first, then the example opens.
    if (ui.homeOpen) await ui.showHome(false);
    suite.ready();
    await openSuiteSample(action.slice(7));
  }
  else if (opened) await ui.showHome(false);
  // Inside MyOfficeWorks never this program's own start page: "open" waits for its dialog, anything else is new.
  else if (suite.inSuite()) { if (action !== 'open') await files.newDocument(); }
  else if (settings.get('showStart')) { if (!ui.homeOpen) await ui.showHome(true); }
  else await files.newDocument();
  suite.ready();   // the screen change into this function may play now
  if (action === 'open') {
    await files.openWithDialog().catch((e) => console.error(e));
    // The dialog cancelled with nothing open: back to the start screen it came from.
    if (suite.inSuite() && !sessions.count && !suite.goHome()) await files.newDocument();
  }
  }
  requestAnimationFrame(() => ui.fitWindowMin());
  if (!EDITWIN) setTimeout(() => files.recoverDialog(true), 1200);
  import('../proof/proofInit.js').then((m) => m.initProof()).catch((e) => console.error(e));   // package proof
  await import('../draw/drawInit.js').then((m) => m.initDraw()).catch((e) => console.error('draw', e));   // package draw: Draw tab, ink
  await import('../designfile/dfInit.js').then((m) => m.initDesignfile()).catch((e) => console.error('designfile', e));   // package designfile: colour views, notes page, embedded fonts
  await import('../online/onlineInit.js').then((m) => m.initOnline()).catch((e) => console.error('online', e));   // package online: live polls
  await import('../macros/macroUi.js').then((m) => m.initMacroUi()).catch((e) => console.error('macros', e));   // package macros: security bar
  window.__msm = { store, canvas, ui, run, settings, files, ops, sessions };   // for tests and the docs picture script
  document.body.dataset.ready = '1';
}

boot().catch((e) => { console.error(e); document.body.insertAdjacentHTML('beforeend', `<pre style="position:fixed;left:10px;bottom:30px;color:#f87171;z-index:99999">${String(e.stack || e)}</pre>`); });
