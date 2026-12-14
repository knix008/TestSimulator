// MyChartMaster main window: the shell (title row with menus, toolbar, tabs, status bar, start page) in
// MyNetManager's style, and the chart tabs (views/chartview.js). Commands are one table used by the menus,
// the toolbar, the shortcuts, the context menus and the tutorial.
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import APP_ICON from '../assets/icon-256.png';
import { ChartDoc, cleanBook, newChartOptions } from './domain/chart/doc.js';
import { blankTable, SAMPLE_GROUPS, SAMPLES, starterFor } from './domain/chart/samples.js';
import { CHART_GROUPS, CHART_IDS, chartName, chartType } from './domain/chart/types.js';
import { chartDataTable, normalizeChart, renderChart } from './domain/chart/render.js';
import { CHART_THEMES, chartTheme, CUSTOM_THEME_KEYS, palette, PALETTES } from './domain/chart/palettes.js';
import { cellText, createTable, columnStats, deleteColumns, deleteRows, insertColumn, insertRow, matchingRows, parseNumber, renameColumn, setCell, sortRows, transpose, cloneTable, inferTypes, normalizeCell, columnLetter } from './domain/data/table.js';
import { clipboardText, detectFormat, importData, importPasted, importSheets, IMPORT_EXTENSIONS, splitDelimited } from './domain/data/importers.js';
import { DATA_FORMATS, exportData, toXlsx, toXlsxBook } from './domain/data/exporters.js';
import { isFormula, setWorkbook } from './domain/data/formula.js';
import { startExternal } from './external-data.js';
import { linkRows } from './domain/data/office.js';
import { cellKey, clearBox, cloneSheet, hasFormulas, hasSheet, normalizeSheet, recalcTable, setInput, sheetCells, shiftSheet, sortBox, tableFromCells } from './domain/data/sheet.js';
import { chartSvg, CHART_FORMATS, exportChart } from './domain/export/chartexport.js';
import { addRecent, loadRecent, loadRecentDirs, removeRecent, storeRecent, storeRecentDirs } from './domain/recent.js';
import { ANIMATIONS, loadSettings, SESSION_KEY, storeSettings, zoomStep } from './domain/settings.js';
import { DOC_KINDS, docLabel, docWindowTitle } from './domain/helpdocs.js';
import { switchFlag } from './flags.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import * as native from './platform/native.js';
import { PopupHost } from './platform/popups.js';
import { applyFont, applyTheme, randomThemeId, resolveTheme, themeName } from './themes.js';
// MyOfficeWorks: the program switcher, the shared theme / language / recent files (nothing outside it).
import * as suite from './suite/suite.js';
import { escapeHtml, isMac, keyLabel } from './ui/dom.js';
import { bindSteppers } from './stepper.js';
import { AnimatedBackground } from './ui/background.js';
import { dropPoint, imageType } from './ui/dropfiles.js';
import { sampleIcon, startPageHtml } from './ui/startpage.js';
import { startBoard } from './ui/startboard.js';
import { editField, fieldItems, isTextField } from './ui/fieldmenu.js';
import { STEPS as TUTORIAL_STEPS, Tutorial } from './ui/tutorial.js';
import { ChartView } from './views/chartview.js';

const root = document.querySelector('#app');
const desktop = native.isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const popups = new PopupHost();
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.3';

const state = {
  settings: loadSettings(globalThis.localStorage),
  recent: loadRecent(globalThis.localStorage),
  recentDirs: loadRecentDirs(globalThis.localStorage),
  docs: [],
  active: null,
  notice: null,
  info: null,
  openMenu: null,
  lastMenuClose: { name: null, at: 0 },
  quitting: false,
  minWidth: 0,
  maximized: false,
  showStart: false,
  view: null,
  inspectorTab: 'data',
  pendingImport: null,
  untitled: 0,
  log: [],
};

const activeDoc = () => state.docs.find((doc) => doc.id === state.active) ?? null;
const lang = () => getLanguage();
const baseName = (path) => String(path ?? '').split(/[\\/]/).pop() ?? '';
const directoryOf = (path) => { const p = String(path ?? ''); const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')); return i > 0 ? p.slice(0, i) : ''; };
const stripExtension = (name) => String(name).replace(/\.[a-z0-9]{1,8}$/i, '');
const fileSafe = (text) => String(text ?? '').replace(/[\\/:*?"<>|]/g, '_').trim() || 'chart';

// ───────────────────────── log, notices & errors

function addLog(level, text) {
  state.log.push({ time: Date.now(), level, text: String(text) });
  if (state.log.length > 2000) state.log.splice(0, state.log.length - 2000);
}

let noticeTimer = 0;
function notify(kind, text) {
  state.notice = { kind, text, at: Date.now() };
  addLog(kind, text);
  renderStatus();
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderStatus(); }, kind === 'error' ? 12000 : 6000);
}

function formatError(error) {
  const text = native.errorText(error);
  if (/^[a-z]+\.[a-zA-Z.]+$/.test(text) && t(`error.${text}`, null, '') ) return { message: t(`error.${text}`), detail: '' };
  return { message: text, detail: error?.stack && !String(error.stack).startsWith(text) ? error.stack : error?.stack?.split('\n').slice(1).join('\n') ?? '' };
}

function showError(titleKey, error, context = '') {
  const { message, detail } = formatError(error);
  console.error(titleKey, error);
  notify('error', `${t(titleKey)}: ${message.split('\n')[0]}`);
  const info = state.info;
  return popups.open('error', {
    title: t(titleKey), message, detail: detail ?? '', context, time: new Date().toLocaleString(),
    app: info ? `${info.name} ${info.version} (${info.web ? 'web' : `${info.os}/${info.arch}`}, ${info.commit})` : `MyOfficeWorks ${VERSION}`,
  });
}

// 'ResizeObserver loop …' is the browser noting that a layout settled one frame later (start page cards): not an error.
const benign = (event) => /ResizeObserver loop/.test(String(event.message ?? ''));
window.addEventListener('error', (event) => { if (benign(event)) return; showError('error.unexpected', event.error ?? event.message, event.filename ? `${event.filename}:${event.lineno}` : ''); });
window.addEventListener('unhandledrejection', (event) => { if (!event.reason?.cancelled) showError('error.unexpected', event.reason); });

// ───────────────────────── chart tabs

function themeColors() {
  return resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme).colors;
}

function addDoc(doc) {
  state.docs.push(doc);
  activate(doc.id);
  return doc;
}

function activate(id) {
  state.active = id;
  state.showStart = false;
  mountView();
  renderAll();
  persistSession();
}

function mountView() {
  const host = root.querySelector('#view-host');
  if (!activeDoc() || state.showStart) { state.view?.destroy(); state.view = null; host.hidden = true; return; }
  host.hidden = false;
  if (!state.view) state.view = new ChartView(host, viewApi);
  state.view.animateNext = true;
  // No refresh here: both callers (activate, showStartPage) run renderAll next, which refreshes the view — drawing
  // twice cost seconds on a chart of 150 000 rows.
}

function refreshView(options) {
  if (!state.view || state.showStart) return;
  if (options) state.view.update(options); else state.view.refresh();
  renderTabs();
  renderStatus();
  renderToolbarState();
  syncSheet();
}

function persistSession() {
  try {
    globalThis.localStorage?.setItem(SESSION_KEY, JSON.stringify({ files: state.docs.filter((doc) => doc.path && /\.mychart$/i.test(doc.path)).map((doc) => doc.path) }));
  } catch { /* private mode */ }
}

const importOptions = (extra = {}) => ({
  header: state.settings.importHeader, delimiter: state.settings.importDelimiter, encoding: state.settings.importEncoding,
  decimal: state.settings.importDecimal, ...extra,
});

/** A new chart for a table: the type guessed from the data unless given. */
function chartForTable(table, name, { type = null, title = '' } = {}) {
  const numbers = table.columns.filter((c) => c.type === 'number').length;
  const texts = table.columns.length - numbers;
  const guess = type ?? (texts === 0 && numbers >= 2 ? 'scatter' : table.rows.length > 24 && texts ? 'line' : numbers === 1 && table.rows.length <= 8 ? 'pie' : 'column');
  return { type: guess, title: title || stripExtension(name), options: newChartOptions(state.settings) };
}

/** Opens bytes as a chart: .mychart as it was saved, a data file as a new chart of its table. */
async function openBytes(name, bytes, { path = null, handle = null, quiet = false } = {}) {
  const already = path && state.docs.find((doc) => doc.path && doc.path.replace(/\\/g, '/').toLowerCase() === path.replace(/\\/g, '/').toLowerCase());
  if (already) { activate(already.id); return already; }
  let doc;
  try {
    const result = await importData(bytes, name, importOptions());
    if (result.document) doc = ChartDoc.fromJSON(result.document, { name, path, handle });
    else {
      // A workbook (xlsx, xls, ods) or a page of several tables: every sheet with data becomes a sheet tab of the
      // file, each with its own chart.
      const sheets = await importSheets(bytes, name, importOptions(), result);
      if (sheets && sheets.length > 1) {
        doc = ChartDoc.fromSheets(sheets.map((x) => ({ name: x.name, table: x.table, chart: chartForTable(x.table, name, { title: x.name }), sheet: normalizeSheet(x.extras), color: x.color ?? null, hidden: Boolean(x.hidden) })), { name: `${stripExtension(name)}.mychart`, active: Math.max(0, sheets.findIndex((x) => x.name === result.sheets?.[result.sheet ?? 0])) });
      } else {
        const only = sheets?.[0] ?? { name: null, table: result.table, extras: result.extras };
        if (!only.table.rows.length) throw new Error('import.empty');
        doc = new ChartDoc({ name: `${stripExtension(name)}.mychart`, table: only.table, chart: chartForTable(only.table, name) });
        doc.sheet = normalizeSheet(only.extras);
        if (only.name) doc.pages[0].name = only.name;
        if (only.color ?? result.sheetMeta?.[result.sheet ?? 0]?.color) doc.setPageColor(0, only.color ?? result.sheetMeta[result.sheet ?? 0].color);
      }
      // The workbook's own parts this program saved in the file (macros, queries, data model …).
      if (result.book) doc.book = cleanBook(result.book);
      doc.dirty = true;
      doc.source = { name, path, sheets: result.sheets ?? null };
    }
  } catch (error) {
    if (!quiet) showError('error.open', error, path ?? name);
    return null;
  }
  addDoc(doc);
  if (path) rememberRecent({ path });
  else if (handle) { rememberRecent({ path: name, web: true }); native.storeWebHandle(name, handle); }
  if (!quiet) notify('success', t(doc.source ? 'notice.imported' : 'notice.opened', { name, rows: doc.table.rows.length, cols: doc.table.columns.length }));
  if (doc.pages.length > 1) notify('info', t('notice.sheetTabs', { count: doc.pages.length }));
  return doc;
}

async function openPath(path, { quiet = false } = {}) {
  try {
    const bytes = await withProgress('progress.read', baseName(path), (op) => native.readBinaryFile(path, op));
    return await openBytes(baseName(path), bytes, { path, quiet });
  } catch (error) {
    if (!quiet) showError('error.open', error, path);
    return null;
  }
}

async function openWithDialog(directory = null) {
  try {
    if (desktop) {
      const paths = await native.chooseFilesToOpen(directory ?? state.settings.lastDirectory);
      for (const path of paths) await openPath(path);
    } else {
      for (const file of await native.pickFilesWeb()) await openBytes(file.name, file.content, { handle: file.handle });
    }
  } catch (error) {
    showError('error.open', error);
  }
}

async function openRecent(path) {
  const item = state.recent.find((entry) => entry.path === path);
  if (item?.web || !desktop) {
    const handle = await native.loadWebHandle(path);
    if (handle?.getFile) {
      try {
        if ((await handle.queryPermission?.({ mode: 'read' })) !== 'granted') await handle.requestPermission?.({ mode: 'read' });
        const file = await handle.getFile();
        return openBytes(file.name, new Uint8Array(await file.arrayBuffer()), { handle });
      } catch (error) {
        return showError('error.open', error, path);
      }
    }
    return notify('info', t('notice.webRecent'));
  }
  const [exists] = await native.pathsExist([path]);
  if (!exists) {
    const choice = await ask({
      icon: 'warning', title: t('recent.missingTitle'), message: t('recent.missingMessage', { path }),
      buttons: [{ id: 'keep', label: t('recent.keep') }, { id: 'remove', label: t('recent.removeEntry'), icon: 'trash', primary: true }],
    });
    if (choice === 'remove') { state.recent = removeRecent(state.recent, path); storeRecent(globalThis.localStorage, state.recent); renderAll(); }
    return null;
  }
  return openPath(path);
}

function openSample(id) {
  const sample = SAMPLES.find((s) => s.id === id) ?? SAMPLES[0];
  if (!sample) return null;
  const built = sample.build(lang());
  const doc = new ChartDoc({ name: built.name, table: built.table, chart: { ...built.chart, options: { ...newChartOptions(state.settings), ...built.chart.options } }, sample: sample.id });
  addDoc(doc);
  notify('success', t('notice.sampleOpened', { name: sample[lang()]?.[0] ?? id }));
  return doc;
}

/** A new chart: of a type, with that type's starter data (or an empty grid). */
function newChart(type = 'column', { blank = false } = {}) {
  state.untitled += 1;
  const L = lang();
  const starter = blank ? { table: blankTable(L), chart: { type, title: '', options: {} } } : starterFor(type, L);
  const name = `${t('chart.untitled')} ${state.untitled}.mychart`;
  const doc = new ChartDoc({ name, table: starter.table, chart: { ...starter.chart, type, options: { ...newChartOptions(state.settings), ...starter.chart.options } } });
  // Untouched, it is no work to lose (the same starter is one click away): leaving does not ask to save it.
  doc.dirty = false;
  addDoc(doc);
  if (blank) setTimeout(() => state.view?.grid.focus(), 50);
  return doc;
}

function rememberRecent(entry) {
  state.recent = addRecent(loadRecent(globalThis.localStorage), entry);
  storeRecent(globalThis.localStorage, state.recent);
  if (!entry.web) { rememberDirectory(directoryOf(entry.path)); suite.addRecent(entry.path); }
}

function rememberDirectory(dir) {
  if (!dir) return;
  state.recentDirs = addRecent(loadRecentDirs(globalThis.localStorage), { path: dir });
  storeRecentDirs(globalThis.localStorage, state.recentDirs);
  if (state.settings.lastDirectory !== dir) updateSettings({ lastDirectory: dir }, { quiet: true });
}

/** Saves the chart (.mychart: the data and the chart together). */
async function saveDoc(doc, { saveAs = false } = {}) {
  if (!doc) return false;
  try {
    const text = doc.serialize();
    if (desktop) {
      let path = !saveAs && doc.path && /\.mychart$/i.test(doc.path) ? doc.path : null;
      if (!path) {
        path = await native.chooseSavePath(`${state.settings.lastDirectory ? `${state.settings.lastDirectory}/` : ''}${fileSafe(stripExtension(doc.name))}.mychart`, ['mychart']);
        if (!path) return false;
      }
      await withProgress('progress.save', baseName(path), (op) => native.writeTextFile(path, text, op));
      doc.path = path;
      doc.name = baseName(path);
      rememberRecent({ path });
    } else {
      const saved = await native.saveFileWeb(new Blob([text], { type: 'application/json' }), { name: `${fileSafe(stripExtension(doc.name))}.mychart`, handle: saveAs ? null : doc.handle, saveAs, mime: 'application/json' });
      if (!saved) return false;
      doc.handle = saved.handle;
      doc.name = saved.name;
    }
    doc.dirty = false;
    doc.source = null;
    renderAll();
    persistSession();
    notify('success', t('notice.saved', { name: doc.name }));
    return true;
  } catch (error) {
    showError('error.save', error, doc.name);
    return false;
  }
}

/** Saves an export (text or bytes) where the user chooses. */
async function saveExport(name, type, content, mime = 'text/plain') {
  try {
    if (desktop) {
      const path = await native.chooseSavePath(`${state.settings.lastDirectory ? `${state.settings.lastDirectory}/` : ''}${fileSafe(name)}`, [type, 'any'].filter((x, i, a) => native.SAVE_TYPES[x] && a.indexOf(x) === i));
      if (!path) return false;
      if (content instanceof Uint8Array) await withProgress('progress.save', baseName(path), (op) => native.writeBinaryFile(path, content, op));
      else await withProgress('progress.save', baseName(path), (op) => native.writeTextFile(path, content, op));
      rememberDirectory(directoryOf(path));
      notify('success', t('notice.exported', { name: baseName(path) }));
    } else {
      const saved = await native.saveFileWeb(new Blob([content], { type: mime }), { name, saveAs: true, mime });
      if (saved) notify('success', t('notice.exported', { name: saved.name }));
    }
    return true;
  } catch (error) {
    showError('error.export', error, name);
    return false;
  }
}

async function closeDoc(doc, { force = false } = {}) {
  if (!doc) return true;
  if (doc.dirty && !force && !doc.tourSample) {
    const choice = await ask({
      icon: 'save', title: t('confirm.unsavedTitle'), message: t('confirm.unsavedChart', { name: doc.name }),
      buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'discard', label: t('confirm.discard'), icon: 'trash', danger: true }, { id: 'save', label: t('confirm.save'), icon: 'save', primary: true }],
    });
    if (choice === 'cancel') return false;
    if (choice === 'save' && !(await saveDoc(doc))) return false;
  }
  const index = state.docs.indexOf(doc);
  if (index < 0) return true;
  state.docs.splice(index, 1);
  // The last chart closed: in MyOfficeWorks its start screen, not this function's own start page.
  if (!state.docs.length && suite.goHome()) { persistSession(); return true; }
  if (state.active === doc.id) {
    const next = state.docs[Math.min(index, state.docs.length - 1)];
    state.active = next?.id ?? null;
    state.view?.destroy();
    state.view = null;
    if (next) activate(next.id); else { state.showStart = true; renderAll(); }
  } else renderAll();
  persistSession();
  return true;
}

async function closeAll() {
  for (const doc of [...state.docs]) if (!(await closeDoc(doc))) return false;
  return true;
}

// ───────────────────────── editing the data and the chart

/** Formulas reading other sheets ("Sheet2!B3", "'My data'!A1:C9") read them from the chart being changed. */
function bindWorkbook(doc) {
  setWorkbook((name) => doc?.bookRows(name) ?? null, () => (doc ? { names: doc.sheetNames(), current: doc.activePage, language: getLanguage(), model: doc.book?.model ?? null, tables: doc.allTables().map((t) => (t.sheet === doc.sheetNames()[doc.activePage] ? { ...t, sheet: null } : t)), links: linkRows(doc.book?.links) } : {}));
}
// Web data in formulas (WEBSERVICE …): when an answer arrives the active chart's formulas are worked out again.
startExternal(() => {
  const doc = activeDoc();
  if (!doc || !hasFormulas(doc.sheet)) return;
  bindWorkbook(doc);
  doc.table = recalcTable(doc.table, doc.sheet);
  refreshView({});
});

/** Applies a new table to the active chart (one undo step). */
function changeTable(table, { merge = null, message = null, sheet } = {}) {
  const doc = activeDoc();
  if (!doc) return;
  bindWorkbook(doc);
  // The data window's formulas are calculated again after every change (sheet: new extras, null drops them).
  const extras = sheet === undefined ? doc.sheet : sheet;
  doc.setTable(recalcTable(table, extras), { merge, sheet: extras });
  refreshView({});
  if (message) notify('info', message);
}

function setOption(key, value, merge = null, live = false) {
  const doc = activeDoc();
  if (!doc) return;
  doc.setChart({ options: { [key]: value } }, { merge: merge ?? `opt:${key}` });
  refreshView({ inspector: !live, grid: key === 'colors' || key === 'hidden' });
}

/** A chart theme for the active chart: its look and its palette (the program's theme is left alone). */
/** The picked element: outlined on the chart, its properties at the top of the panel (shown if folded). */
function showPicked() {
  if (!state.view) return;
  if (activeDoc()?.selection.part && !state.settings.showRightPanel) updateSettings({ showRightPanel: true });
  state.view.drawChart();
  state.view.inspector.render();
}

/** One property of the picked data point ({ fill, stroke, strokeWidth, opacity }; '' takes it back). */
function setPointStyle(key, value, live = false) {
  const doc = activeDoc();
  const part = doc?.selection.part;
  if (!doc || part?.kind !== 'mark') return;
  const id = `${part.series}:${part.row}`;
  const styles = { ...(doc.chart.options.pointStyles ?? {}) };
  const own = { ...(styles[id] ?? {}) };
  if (value === '' || value == null) delete own[key]; else own[key] = value;
  if (Object.keys(own).length) styles[id] = own; else delete styles[id];
  setOption('pointStyles', styles, `point:${id}:${key}`, live);
}

function setChartTheme(id) {
  const doc = activeDoc();
  if (!doc) return;
  // The custom theme starts from the theme the chart had, so choosing it changes nothing until it is edited.
  const o = doc.chart.options;
  const customTheme = id === 'custom' && !o.customTheme ? Object.fromEntries(CUSTOM_THEME_KEYS.map((key) => [key, chartTheme(o.chartTheme, o)[key] ?? ''])) : o.customTheme;
  const theme = chartTheme(id, { ...o, customTheme });
  doc.setChart({ options: { chartTheme: theme.id, palette: theme.palette, colors: {}, ...(customTheme ? { customTheme } : {}) } }, { merge: 'chart-theme' });
  refreshView({ inspector: true, grid: true });
  notify('info', t('notice.chartTheme', { name: theme.id === 'custom' ? t('chartTheme.custom') : t(`chartTheme.${theme.id}`) }));
}

/**
 * The chart draws only the cells chosen with the mouse in the grid (or, with newChart, a new chart is made from them).
 * One selected cell is not enough: the whole column(s) of that cell are meant then.
 */
function chartFromSelection({ newChart: asNew = false, window: inWindow = false } = {}) {
  const doc = activeDoc();
  if (!doc) return;
  const sel = gridSel();
  const single = sel.r0 === sel.r1 && sel.c0 === sel.c1;
  // The data editor layout: a single cell charts the whole sheet (as the sheet's F11 does); the chart shows in the
  // bottom panel, or in the chart window when it is open or asked for.
  if ((inWindow || workbookMode()) && !asNew) {
    if (!single) doc.setDataView({ dataRange: { r0: sel.r0, r1: sel.r1, c0: sel.c0, c1: sel.c1 } });
    refreshView({ grid: true });
    showChartOf(inWindow);
    if (!single) notify('info', t('notice.chartFromSelection', { range: rangeName(doc.chart.dataRange) }));
    return;
  }
  if (single) { notify('warn', t('notice.selectCells')); return; }
  if (asNew) {
    const cols = doc.table.columns.slice(sel.c0, sel.c1 + 1);
    const rows = doc.table.rows.slice(sel.r0, sel.r1 + 1).map((r) => r.slice(sel.c0, sel.c1 + 1));
    const table = inferTypes(createTable(cols.map((c) => c.name), rows));
    const created = new ChartDoc({ name: `${stripExtension(doc.name)} (${t('grid.selectionShort')}).mychart`, table, chart: { type: doc.chart.type, title: doc.chart.title, options: { ...doc.chart.options, hidden: [], seriesTypes: {}, seriesAxis: {} } } });
    addDoc(created);
    notify('info', t('notice.newFromSelection', { rows: rows.length, cols: cols.length }));
    return;
  }
  doc.setDataView({ dataRange: { r0: sel.r0, r1: sel.r1, c0: sel.c0, c1: sel.c1 } });
  refreshView({ grid: true });
  notify('info', t('notice.chartFromSelection', { range: rangeName(doc.chart.dataRange) }));
}

/** "B2:D7"-style name of a data range (row 1 is the header row, as in a spreadsheet). */
function rangeName(r) {
  if (!r) return '';
  const col = (c) => { let s = ''; let n = c + 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  return `${col(r.c0)}${r.r0 + 2}:${col(r.c1)}${r.r1 + 2}`;
}

function setSeriesIn(seriesIn) {
  const doc = activeDoc();
  if (!doc || (doc.chart.seriesIn ?? 'columns') === seriesIn) return;
  doc.setDataView({ seriesIn });
  refreshView({ grid: true });
  notify('info', t(seriesIn === 'rows' ? 'notice.seriesInRows' : 'notice.seriesInColumns'));
}

function setChartType(type) {
  const doc = activeDoc();
  if (!doc || !CHART_IDS.includes(type)) return;
  if (doc.setType(type)) {
    if (state.view) state.view.animateNext = true;
    refreshView({});
    notify('info', t('notice.type', { name: chartName(type, lang()) }));
  }
}

function setMapping(patch) {
  const doc = activeDoc();
  if (!doc) return;
  doc.setChart({ mapping: patch, options: { hidden: [] } });
  refreshView({});
}

function setInspectorTab(tab) {
  state.inspectorTab = tab;
  state.view?.inspector.render();
  scheduleChartSync();
}

function cycleType(direction) {
  const doc = activeDoc();
  if (!doc) return;
  const i = CHART_IDS.indexOf(doc.chart.type);
  setChartType(CHART_IDS[(i + direction + CHART_IDS.length) % CHART_IDS.length]);
}

// ───────────────────────── sheets of one file (tabs under the data, each with its own chart)

/** Shows sheet i of the active file: its data, its chart, its undo history. */
function selectSheet(i) {
  const doc = activeDoc();
  if (!doc || state.showStart) return false;
  state.view?.grid.commit?.();
  bindWorkbook(doc);
  if (!doc.selectPage(i)) return false;
  doc.gridFilter = null;
  if (state.view) state.view.animateNext = true;
  refreshView({});
  state.view?.grid.setActive?.(doc.selection.row ?? 0, doc.selection.col ?? 0, { reveal: true });
  syncSheet(true);
  return true;
}

function stepSheet(direction) {
  const doc = activeDoc();
  if (!doc || doc.pages.length < 2) return;
  selectSheet((doc.activePage + direction + doc.pages.length) % doc.pages.length);
}

/** Review › Protect workbook: sheets are not added, removed, renamed, moved, hidden or coloured (a notice says why). */
function structureLocked(doc) {
  if (!doc?.structureLocked()) return false;
  notify('error', t('notice.bookProtected'));
  syncSheet(true);
  return true;
}

/**
 * A shared workbook merged with what others saved: the sheets (by position: { name, table, sheet }) and the workbook
 * parts at once, one undo step. Sheets past the end are added, missing ones removed.
 */
function replaceBookPages(doc, pages, workbook) {
  doc.remember();
  pages.forEach((p, i) => {
    const table = messageTable(p.table);
    const sheet = normalizeSheet(p.sheet);
    if (i === doc.activePage) { doc.table = table; doc.sheet = sheet; doc.chart = normalizeChart(doc.chart, table); }
    else if (doc.pages[i]) { doc.pages[i].table = table; doc.pages[i].sheet = sheet; }
    else doc.addPage({ name: doc.uniqueSheetName(String(p.name ?? 'Sheet')), table, chart: chartForTable(table, String(p.name ?? 'Sheet')), sheet }, { at: i, select: false });
    if (doc.pages[i] && p.name && doc.pages[i].name !== p.name) doc.renamePage(i, String(p.name));
  });
  while (doc.pages.length > Math.max(1, pages.length)) { if (doc.activePage === doc.pages.length - 1) doc.selectPage(0); doc.pages.pop(); }
  if (workbook !== undefined) doc.book = cleanBook(workbook);
  doc.dirty = true;
}

/** A new, empty sheet after the active one (a small table to fill in, a column chart). */
function addSheet() {
  const doc = activeDoc();
  if (structureLocked(doc)) return;
  if (!doc) return;
  state.view?.grid.commit?.();
  const table = blankTable(lang());
  const name = doc.uniqueSheetName(`Sheet${doc.pages.length + 1}`);
  doc.addPage({ name, table, chart: { type: 'column', title: name, options: newChartOptions(state.settings) } });
  refreshView({});
  syncSheet(true);
  notify('info', t('notice.sheetAdded', { name }));
  setTimeout(() => state.view?.grid.focus?.(), 50);
}

function duplicateSheet(i = activeDoc()?.activePage) {
  const doc = activeDoc();
  if (structureLocked(doc)) return;
  if (!doc || i == null) return;
  doc.duplicatePage(i);
  refreshView({});
  syncSheet(true);
}

async function renameSheet(i = activeDoc()?.activePage) {
  const doc = activeDoc();
  if (structureLocked(doc)) return;
  if (!doc || i == null || !doc.pages[i]) return;
  const old = doc.pages[i].name;
  const result = await popups.open('prompt', { icon: 'edit', title: t('sheets.rename'), label: t('sheets.name'), value: old });
  const name = result?.value?.trim();
  if (!name || name === old) return;
  if (!doc.renamePage(i, name)) { notify('error', t('sheets.nameTaken', { name })); return; }
  refreshView({});
  syncSheet(true);
}

async function deleteSheet(i = activeDoc()?.activePage) {
  const doc = activeDoc();
  if (structureLocked(doc)) return;
  if (!doc || i == null || doc.pages.length < 2) return;
  const name = doc.pages[i].name;
  const choice = await ask({ icon: 'warning', title: t('sheets.delete'), message: t('sheets.deleteAsk', { name }), buttons: [{ id: 'cancel', label: t('confirm.cancel'), primary: true }, { id: 'delete', label: t('sheets.delete'), icon: 'trash', danger: true }] });
  if (choice !== 'delete') return;
  doc.removePage(i);
  refreshView({});
  syncSheet(true);
  notify('info', t('notice.sheetDeleted', { name }));
}

/** Sheet tab colours (sheet menu › Tab colour), the standard spreadsheet colours. */
export const TAB_COLORS = { red: '#c00000', orange: '#ed7d31', yellow: '#ffc000', green: '#70ad47', teal: '#4bacc6', blue: '#4472c4', purple: '#7030a0', gray: '#7f7f7f' };

function colorSheet(i, color) {
  const doc = activeDoc();
  if (structureLocked(doc)) return;
  if (!doc || i == null || !doc.setPageColor(i, color)) return;
  refreshView({});
  syncSheet(true);
}

function hideSheet(i = activeDoc()?.activePage) {
  const doc = activeDoc();
  if (structureLocked(doc)) return;
  if (!doc || i == null) return;
  if (!doc.setPageHidden(i, true)) { notify('error', t('sheets.lastVisible')); return; }
  refreshView({});
  syncSheet(true);
  notify('info', t('notice.sheetHidden', { name: doc.pages[i].name }));
}

/** Shows a hidden sheet: the one named, or (several hidden) the one picked from a list. */
async function unhideSheet(target = null) {
  const doc = activeDoc();
  if (structureLocked(doc)) return;
  if (!doc) return;
  const hidden = doc.hiddenPages();
  if (!hidden.length) { notify('info', t('sheets.noneHidden')); return; }
  let i = target ?? (hidden.length === 1 ? hidden[0] : null);
  if (i == null) {
    const picked = await popups.open('menu', { items: hidden.map((k) => ({ id: `unhide:${k}`, label: doc.pages[k].name, icon: 'sheetWindow' })), name: 'unhide', header: { icon: 'eye', title: t('sheets.unhide') } }, { anchor: { x: 200, y: 200 } });
    const id = typeof picked === 'string' ? picked : picked?.id;
    if (!id || !String(id).startsWith('unhide:')) return;
    i = Number(String(id).slice(7));
  }
  if (!doc.setPageHidden(i, false)) return;
  selectSheet(i);
  refreshView({});
  syncSheet(true);
}

function moveSheet(direction, i = activeDoc()?.activePage) {
  const doc = activeDoc();
  if (structureLocked(doc)) return;
  if (!doc || i == null || !doc.movePage(i, direction)) return;
  refreshView({});
  syncSheet(true);
}

/**
 * A sheet tab dragged between tabs: `slot` is the place among the tabs as they were (0 = before the first, n = after
 * the last). With `copy` (Ctrl held) a copy of the sheet goes there and the sheet itself stays.
 */
function dragSheet(i, slot, copy = false) {
  const doc = activeDoc();
  if (!doc || structureLocked(doc) || !doc.pages[i] || !Number.isFinite(slot)) return;
  const n = doc.pages.length;
  const place = Math.max(0, Math.min(n, slot));
  let from = i;
  if (copy) { from = doc.duplicatePage(i); if (from < 0) return; }
  const target = copy ? place : place > i ? place - 1 : place;
  if (!copy && from === target) return;
  while (from < target && doc.movePage(from, 1)) from += 1;
  while (from > target && doc.movePage(from, -1)) from -= 1;
  refreshView({});
  syncSheet(true);
}

/** The menu of a sheet tab (or of the empty bar: i null). */
function sheetMenu(event, i) {
  const doc = activeDoc();
  if (!doc) return undefined;
  if (i != null && i !== doc.activePage) selectSheet(i);
  const k = i ?? doc.activePage;
  const point = toScreen(event.clientX, event.clientY);
  const handlers = {
    'custom:add': () => addSheet(), 'custom:rename': () => renameSheet(k), 'custom:duplicate': () => duplicateSheet(k), 'custom:delete': () => deleteSheet(k),
    'custom:left': () => moveSheet(-1, k), 'custom:right': () => moveSheet(1, k),
    'custom:hide': () => hideSheet(k), 'custom:unhide': () => unhideSheet(), 'custom:color:none': () => colorSheet(k, null),
    ...Object.fromEntries(Object.entries(TAB_COLORS).map(([name, hex]) => [`custom:color:${name}`, () => colorSheet(k, hex)])),
  };
  return showMenu([
    { id: 'custom:add', label: t('sheets.add'), icon: 'plus' },
    { id: 'custom:rename', label: t('sheets.rename'), icon: 'edit' },
    { id: 'custom:duplicate', label: t('sheets.duplicate'), icon: 'duplicate' },
    { id: 'submenu:tabColor', label: t('sheets.tabColor'), icon: 'palette', submenu: true, children: [
      ...Object.entries(TAB_COLORS).map(([name, hex]) => ({ id: `custom:color:${name}`, label: t(`sheets.color.${name}`), icon: 'dot', checked: doc.pages[k]?.color === hex })),
      { separator: true }, { id: 'custom:color:none', label: t('sheets.color.none'), icon: 'close', checked: !doc.pages[k]?.color },
    ] },
    { id: 'custom:hide', label: t('sheets.hide'), icon: 'eye', disabled: doc.pages.filter((p) => !p.hidden).length < 2 },
    { id: 'custom:unhide', label: t('sheets.unhide'), icon: 'eye', disabled: !doc.hiddenPages().length },
    { separator: true },
    { id: 'custom:left', label: t('sheets.moveLeft'), icon: 'chevronLeft', disabled: k <= 0 },
    { id: 'custom:right', label: t('sheets.moveRight'), icon: 'chevronRight', disabled: k >= doc.pages.length - 1 },
    { separator: true },
    { id: 'custom:delete', label: t('sheets.delete'), icon: 'trash', disabled: doc.pages.length < 2 },
  ], { x: point.x + 1, y: point.y + 1, flipY: point.y }, 'context', { handlers, header: { icon: 'sheetWindow', title: doc.pages[k]?.name ?? '' } });
}

function undo() {
  const doc = activeDoc();
  if (doc?.undo()) { refreshView({}); notify('info', t('notice.undone')); }
}

function redo() {
  const doc = activeDoc();
  if (doc?.redo()) { refreshView({}); notify('info', t('notice.redone')); }
}

const gridSel = () => state.view?.grid.selection() ?? { r0: 0, r1: 0, c0: 0, c1: 0 };
/** The data panel shows the embedded spreadsheet sheet (not the simple table). */
// The workbook layout always edits in the sheet.
const sheetMode = () => state.settings.gridStyle === 'sheet' || Boolean(state.settings.workbook);
/** The data takes the main area and the chart the panel — not while the data is in its own window (the chart comes back to the middle), nor in "chart only". */
const dataMainShown = () => (state.settings.dataMain || workbookMode()) && (workbookMode() || state.settings.paneLayout !== 'chart-only') && !sheetLink.open;

function addRow() {
  const doc = activeDoc();
  if (!doc) return;
  const at = Math.min(doc.table.rows.length, gridSel().r1 + 1);
  changeTable(insertRow(doc.table, at), { sheet: shiftSheet(doc.sheet, { axis: 'row', at: at + 1, count: 1 }) });
  state.view?.grid.setActive(at, gridSel().c0);
}

function addColumn() {
  const doc = activeDoc();
  if (!doc) return;
  const at = Math.min(doc.table.columns.length, gridSel().c1 + 1);
  changeTable(insertColumn(doc.table, at, `${t('grid.newColumn')} ${columnLetter(at)}`), { sheet: shiftSheet(doc.sheet, { axis: 'col', at, count: 1 }) });
  state.view?.grid.setActive(gridSel().r0, at);
}

function deleteSelectedRows() {
  const doc = activeDoc();
  if (!doc || !doc.table.rows.length) return;
  const s = gridSel();
  const rows = [];
  for (let r = s.r0; r <= Math.min(s.r1, doc.table.rows.length - 1); r++) rows.push(r);
  if (!rows.length) return;
  changeTable(deleteRows(doc.table, rows), { message: t('notice.rowsDeleted', { count: rows.length }), sheet: shiftSheet(doc.sheet, { axis: 'row', at: rows[0] + 1, count: -rows.length }) });
}

function deleteSelectedColumns() {
  const doc = activeDoc();
  if (!doc) return;
  const s = gridSel();
  const cols = [];
  for (let c = s.c0; c <= s.c1; c++) cols.push(c);
  if (cols.length >= doc.table.columns.length) { notify('error', t('notice.lastColumn')); return; }
  changeTable(deleteColumns(doc.table, cols), { message: t('notice.columnsDeleted', { count: cols.length }), sheet: shiftSheet(doc.sheet, { axis: 'col', at: cols[0], count: -cols.length }) });
}

function sortBy(direction) {
  const doc = activeDoc();
  if (!doc) return;
  const c = gridSel().c0;
  const message = t('notice.sorted', { name: doc.table.columns[c]?.name ?? '' });
  if (hasSheet(doc.sheet)) {
    // Formulas and formats move with their rows (as in the data window).
    const out = sortBox(sheetCells(doc.table), doc.sheet, { r0: 1, r1: doc.table.rows.length, c0: 0, c1: doc.table.columns.length - 1 }, c, direction, lang());
    changeTable(tableFromCells(out.cells, out.sheet), { message, sheet: out.sheet });
    return;
  }
  changeTable(sortRows(doc.table, c, direction, lang()), { message });
}

function clearCells(sel) {
  const doc = activeDoc();
  if (!doc) return;
  const table = cloneTable(doc.table);
  for (let r = sel.r0; r <= Math.min(sel.r1, table.rows.length - 1); r++) for (let c = sel.c0; c <= sel.c1; c++) table.rows[r][c] = null;
  changeTable(inferTypes(table), hasFormulas(doc.sheet) ? { sheet: clearBox(sheetCells(doc.table), doc.sheet, { r0: sel.r0 + 1, r1: sel.r1 + 1, c0: sel.c0, c1: sel.c1 }).sheet } : {});
}

/** A tab-separated block (copied from a spreadsheet) written into the grid from (r, c), growing it as needed. */
function pasteBlock(r, c, text) {
  const doc = activeDoc();
  if (!doc) return;
  const block = splitDelimited(String(text).replace(/\r?\n$/, ''), text.includes('\t') ? '\t' : ',');
  if (!block.length) return;
  const table = cloneTable(doc.table);
  const width = block.reduce((m, row) => Math.max(m, row.length), 0);
  while (table.columns.length < c + width) { table.columns.push({ name: columnLetter(table.columns.length), type: 'text' }); for (const row of table.rows) row.push(null); }
  block.forEach((cells, k) => {
    const rr = r + k;
    while (table.rows.length <= rr) table.rows.push(Array(table.columns.length).fill(null));
    cells.forEach((v, j) => { const n = parseNumber(v); table.rows[rr][c + j] = v === '' ? null : n != null && /^[\s+\-−(]*[$€£¥₩]?[\d.,\s]+%?[)]?$/.test(v) ? n : normalizeCell(v); });
  });
  // Pasted values replace the formulas that were in those cells.
  const sheet = hasFormulas(doc.sheet) ? clearBox(sheetCells(doc.table), doc.sheet, { r0: r + 1, r1: r + block.length, c0: c, c1: c + width - 1 }).sheet : undefined;
  changeTable(inferTypes(table), { message: t('notice.pasted', { rows: block.length, cols: width }), sheet });
}

async function editText(which, axis = null) {
  const doc = activeDoc();
  if (!doc) return;
  if (which === 'axis') {
    // Double-click on an axis title: type its new text (empty brings back the automatic one).
    const key = { x: 'xTitle', y: 'yTitle', y2: 'y2Title' }[axis];
    if (!key) { setInspectorTab('axes'); if (!state.settings.showRightPanel) updateSettings({ showRightPanel: true }); return; }
    const shown = state.view?.canvas?.querySelector(`.axis-title[data-axis="${axis}"]`)?.textContent ?? '';
    const result = await popups.open('prompt', { icon: 'axisIcon', title: t(`inspector.${key}`), label: t(`inspector.${key}`), value: doc.chart.options[key] || shown });
    if (result?.value == null) return;
    setOption(key, result.value.trim());
    return;
  }
  const result = await popups.open('prompt', { icon: 'chartTitle', title: t(which === 'subtitle' ? 'inspector.subtitle' : 'inspector.title'), label: t(which === 'subtitle' ? 'inspector.subtitle' : 'inspector.title'), value: doc.chart[which] ?? '' });
  if (result?.value == null) return;
  doc.setChart({ [which]: result.value });
  refreshView({});
}

async function renameColumnPrompt(c) {
  const doc = activeDoc();
  if (!doc || c == null) return;
  const result = await popups.open('prompt', { icon: 'edit', title: t('action.renameColumn'), label: t('grid.columnName'), value: doc.table.columns[c].name });
  if (result?.value?.trim()) changeTable(renameColumn(doc.table, c, result.value.trim()));
}

function setColumnType(c, type) {
  const doc = activeDoc();
  if (!doc) return;
  const table = cloneTable(doc.table);
  table.columns[c].type = type;
  if (type === 'number') for (const row of table.rows) { const n = parseNumber(row[c]); if (n != null) row[c] = n; }
  if (type !== 'number') for (const row of table.rows) if (typeof row[c] === 'number') row[c] = cellText(row[c]);
  doc.setTable(table);
  doc.table.columns[c].type = type;
  refreshView({});
}

// ───────────────────────── import

/** Starts an import from bytes: the import window shows a preview with the choices. */
async function startImport(name, bytes, { path = null, replace = false } = {}) {
  let first;
  try {
    first = await importData(bytes, name, importOptions({ maxRows: 1 }));
  } catch (error) {
    return showError('error.import', error, name);
  }
  if (first.document) return openBytes(name, bytes, { path });
  state.pendingImport = { name, bytes, path };
  const result = await popups.open('import', { name, format: first.format, sheets: first.sheets ?? [], canReplace: Boolean(activeDoc()) && !state.showStart, mode: replace ? 'replace' : 'new' });
  if (!result) { state.pendingImport = null; return null; }
  try {
    const out = await importData(bytes, name, importOptions({ header: result.header, delimiter: result.delimiter, encoding: result.encoding, decimal: result.decimal, sheet: result.sheet }));
    if (!out.table.rows.length) throw new Error('import.empty');
    if (path) rememberDirectory(directoryOf(path));
    if (result.mode === 'replace' && activeDoc()) {
      changeTable(out.table, { message: t('notice.dataReplaced', { name, rows: out.table.rows.length }), sheet: out.extras ?? null });
      return activeDoc();
    }
    const label = out.sheets?.length > 1 ? `${stripExtension(name)} - ${out.sheets[out.sheet]}` : stripExtension(name);
    const doc = new ChartDoc({ name: `${label}.mychart`, table: out.table, chart: chartForTable(out.table, label) });
    doc.sheet = normalizeSheet(out.extras);
    doc.dirty = true;
    addDoc(doc);
    notify('success', t('notice.imported', { name, rows: out.table.rows.length, cols: out.table.columns.length }));
    return doc;
  } catch (error) {
    return showError('error.import', error, name);
  } finally {
    state.pendingImport = null;
  }
}

async function importWithDialog({ replace = false } = {}) {
  try {
    if (desktop) {
      const [path] = await native.chooseFiles(state.settings.lastDirectory, [{ name: 'Data (*.csv, *.tsv, *.txt, *.xlsx, *.xls, *.ods, *.json, *.xml, *.html, *.md)', extensions: IMPORT_EXTENSIONS.filter((x) => x !== 'mychart') }, { name: 'All files (*.*)', extensions: ['*'] }], false);
      if (!path) return null;
      const bytes = await withProgress('progress.read', baseName(path), (op) => native.readBinaryFile(path, op));
      return startImport(baseName(path), bytes, { path, replace });
    }
    const [file] = await native.pickFilesWeb();
    if (!file) return null;
    return startImport(file.name, file.content, { replace });
  } catch (error) {
    return showError('error.import', error);
  }
}

/** Text as an import (the tutorial, pasted text): the same window as a file. */
function importText(text, name = 'data.csv') {
  return startImport(name, new TextEncoder().encode(text));
}

async function pasteData(given = null) {
  let text = given ?? '';
  if (given == null) { try { text = await native.clipboardRead(); } catch (error) { return showError('error.paste', error); } }
  if (!String(text ?? '').trim()) return notify('info', t('notice.clipboardEmpty'));
  try {
    const out = await importPasted(text, importOptions());
    const doc = new ChartDoc({ name: `${t('chart.pasted')}.mychart`, table: out.table, chart: chartForTable(out.table, t('chart.pasted')) });
    doc.dirty = true;
    addDoc(doc);
    return notify('success', t('notice.imported', { name: t('chart.pasted'), rows: out.table.rows.length, cols: out.table.columns.length }));
  } catch (error) {
    return showError('error.import', error);
  }
}

// ───────────────────────── export, copy, print

const exportBase = (doc) => fileSafe(doc.chart.title || stripExtension(doc.name));

async function exportChartAs(choice) {
  const doc = activeDoc();
  if (!doc || !choice) return undefined;
  try {
    const out = await exportChart(doc, choice.format, { ...choice, language: lang(), theme: themeColors(), avif: desktop ? native.encodeAvif : null });
    return saveExport(`${exportBase(doc)}.${out.ext}`, out.ext === 'md' ? 'md' : out.ext, out.content, out.mime);
  } catch (error) {
    return showError('error.export', error, choice.format);
  }
}

async function openExport(format = null) {
  const doc = activeDoc();
  if (!doc) return undefined;
  const choice = await popups.open('export', { name: doc.name, width: doc.chart.options.width, height: doc.chart.options.height, ...(format ? { format } : {}) });
  return exportChartAs(choice);
}

async function exportDataAs(format) {
  const doc = activeDoc();
  if (!doc) return undefined;
  const [ext, , mime] = DATA_FORMATS[format] ?? DATA_FORMATS.csv;
  try {
    // xlsm: the workbook with its macro module as a macro project the spreadsheet program runs.
    const macros = format === 'xlsm';
    const content = format !== 'xlsx' && !macros ? exportData(doc.table, format, { title: doc.chart.title })
      : doc.pages.length > 1 ? await toXlsxBook(doc.allPages().map((p) => ({ name: p.name, table: p.table, sheet: p.sheet, color: p.color ?? null, hidden: Boolean(p.hidden) })), { book: doc.book, macros })
        : await toXlsx(doc.table, { sheetName: doc.chart.title || 'Data', sheet: doc.sheet, color: doc.pages[0]?.color ?? null, book: doc.book, macros });
    return saveExport(`${exportBase(doc)}-data.${ext}`, ext, content, mime);
  } catch (error) {
    return showError('error.export', error);
  }
}

async function copyImage(choice = {}) {
  const doc = activeDoc();
  if (!doc) return;
  try {
    const out = await exportChart(doc, 'png', { scale: choice.scale ?? 2, width: choice.width, height: choice.height, background: choice.background, language: lang(), theme: themeColors() });
    if (globalThis.ClipboardItem && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([out.content], { type: 'image/png' }) })]);
      notify('success', t('notice.copied', { what: t('copy.image') }));
      return;
    }
    throw new Error('no image clipboard');
  } catch {
    try {
      await native.clipboardWrite(chartSvg(doc, { language: lang(), theme: themeColors() }));
      notify('success', t('notice.copied', { what: 'SVG' }));
    } catch (error) {
      showError('error.copy', error);
    }
  }
}

/**
 * Ctrl+C / Ctrl+V outside the data grid and the text boxes (on the chart, the panels, the start page; and in the
 * chart window): copy puts the chart's picture on the system clipboard; paste brings a table in — into the data at
 * the grid's active cell when a chart is open, else as a new chart.
 */
function isTextTarget(target) {
  return Boolean(target?.closest?.('input, textarea, select, [contenteditable="true"], .dg-wrap, .ch-sheet-frame'));
}

function copyOutside(event) {
  if (event.defaultPrevented || isTextTarget(event.target) || String(globalThis.getSelection?.() ?? '').trim()) return;
  if (!hasDoc()) return;
  event.preventDefault();
  copyImage();
}

function pasteOutside(event) {
  if (event.defaultPrevented || isTextTarget(event.target)) return;
  const text = clipboardText(event.clipboardData?.getData('text/plain') ?? '', event.clipboardData?.getData('text/html') ?? '');
  if (!text.trim()) return;
  event.preventDefault();
  pasteTextIn(text);
}

/** Pasted text: into the active chart's data at the grid's active cell, or a new chart when none is open. */
function pasteTextIn(text) {
  if (!hasDoc()) { pasteData(text); return; }
  const s = gridSel();
  pasteBlock(s.r0, s.c0, text);
}

async function copyText(text, what = '') {
  try {
    await native.clipboardWrite(text);
    notify('success', t('notice.copied', { what: what || t('copy.text') }));
  } catch (error) {
    showError('error.copy', error);
  }
}

function printChart() {
  const doc = activeDoc();
  if (!doc) return undefined;
  return popups.open('print', { name: doc.name });
}

async function openPalette(anchor = null) {
  const doc = activeDoc();
  if (!doc) return;
  const result = await popups.open('palette', { current: doc.chart.options.palette }, anchor ? { anchor: anchorBelow(anchor) } : {});
  if (result?.palette) { setOption('palette', result.palette); setOption('colors', {}); notify('info', t('notice.palette', { name: palette(result.palette)[lang()] })); }
}

function cycleLegend() {
  const doc = activeDoc();
  if (!doc) return;
  const order = ['bottom', 'right', 'top', 'left', 'none'];
  setOption('legend', order[(order.indexOf(doc.chart.options.legend) + 1) % order.length]);
}

function zoom(direction) {
  if (direction === 0) return updateSettings({ textZoom: 0 });
  const current = state.settings.textZoom || Math.round((state.view?.scale ?? 1) * 100);
  return updateSettings({ textZoom: zoomStep(current, direction) });
}

// ───────────────────────── panels

const FOLD_SETTING = { left: 'showLeftPanel', right: 'showRightPanel', bottom: 'showBottomPanel' };
function togglePanel(which) {
  const key = FOLD_SETTING[which];
  if (key) updateSettings({ [key]: !state.settings[key] });
}

// ───────────────────────── commands

const hasDoc = () => Boolean(activeDoc()) && !state.showStart;
// Is this function's own start page on screen? Inside MyOfficeWorks never by itself (its start screen is the
// only one): only when asked for in so many words (the tutorial's tour of it). No chart there is an empty desk.
const onStartPage = () => state.showStart || (!activeDoc() && !suite.inSuite());
const toggle = (key) => updateSettings({ [key]: !state.settings[key] });
const opt = (key) => activeDoc()?.chart.options[key];

const commands = {
  // File
  newChart: { icon: 'newChart', label: 'action.newChart', key: 'Ctrl+N', run: () => newChart('column') },
  newBlank: { icon: 'fileNew', label: 'action.newBlank', run: () => newChart('column', { blank: true }) },
  open: { icon: 'folderOpen', label: 'action.open', key: 'Ctrl+O', run: () => openWithDialog() },
  recent: { icon: 'recent', label: 'action.recent', run: () => popups.open('recent', {}) },
  closeTab: { icon: 'closeTab', label: 'action.closeTab', key: 'Ctrl+W', enabled: () => Boolean(activeDoc()), run: () => closeDoc(activeDoc()) },
  closeAll: { icon: 'closeAll', label: 'action.closeAll', enabled: () => state.docs.length > 0, run: () => closeAll() },
  save: { icon: 'save', label: 'action.save', key: 'Ctrl+S', enabled: hasDoc, run: () => saveDoc(activeDoc()) },
  saveAs: { icon: 'saveAs', label: 'action.saveAs', key: 'Ctrl+Shift+S', enabled: hasDoc, run: () => saveDoc(activeDoc(), { saveAs: true }) },
  exportChart: { icon: 'exportChart', label: 'action.exportChart', key: 'Ctrl+E', enabled: hasDoc, run: () => openExport() },
  ...Object.fromEntries(Object.keys(CHART_FORMATS).map((f) => [`export:${f}`, { icon: { svg: 'svgFile', pdf: 'pdfFile', html: 'htmlFile', docx: 'reportWord', markdown: 'reportMarkdown' }[f] ?? 'imageFormat', label: `format.${f}`, enabled: hasDoc, run: () => openExport(f) }])),
  ...Object.fromEntries(Object.keys(DATA_FORMATS).map((f) => [`exportData:${f}`, { icon: f === 'xlsx' || f === 'xlsm' ? 'xlsxFile' : f === 'json' ? 'jsonFile' : 'csvFile', label: `dataFormat.${f}`, enabled: hasDoc, run: () => exportDataAs(f) }])),
  print: { icon: 'print', label: 'action.print', key: 'Ctrl+P', enabled: hasDoc, run: () => printChart() },
  startPage: { icon: 'home', label: 'action.startPage', key: 'Ctrl+Shift+H', run: () => suite.goHome() || showStartPage(true) },
  exit: { icon: 'exit', label: 'action.exit', key: 'Ctrl+Q', run: () => requestExit() },
  // Edit
  undo: { icon: 'undo', label: 'action.undo', key: 'Ctrl+Z', enabled: () => hasDoc() && activeDoc().canUndo(), run: () => undo() },
  redo: { icon: 'redo', label: 'action.redo', key: 'Ctrl+Y', enabled: () => hasDoc() && activeDoc().canRedo(), run: () => redo() },
  copyImage: { icon: 'copyImage', label: 'action.copyImage', key: 'Ctrl+Shift+C', enabled: hasDoc, run: () => copyImage() },
  copySvg: { icon: 'svgFile', label: 'action.copySvg', enabled: hasDoc, run: () => copyText(chartSvg(activeDoc(), { language: lang(), theme: themeColors() }), 'SVG') },
  copyData: { icon: 'copy', label: 'action.copyData', enabled: hasDoc, run: () => copyText(exportData(activeDoc().table, 'tsv'), t('copy.data')) },
  copyCells: { icon: 'copy', label: 'action.copyCells', enabled: hasDoc, run: () => copyText(state.view?.grid.selectionText() ?? '', t('copy.cells')) },
  pasteCells: { icon: 'paste', label: 'action.pasteCells', enabled: hasDoc, run: async () => { const text = await native.clipboardRead().catch(() => ''); if (text) { const s = gridSel(); pasteBlock(s.r0, s.c0, text); } } },
  settings: { icon: 'gear', label: 'action.settings', key: 'Ctrl+Shift+P', run: () => popups.open('settings', { tab: 'general' }) },
  // Data
  importData: { icon: 'importData', label: 'action.importData', key: 'Ctrl+I', run: () => importWithDialog() },
  replaceData: { icon: 'refresh', label: 'action.replaceData', enabled: hasDoc, run: () => importWithDialog({ replace: true }) },
  pasteData: { icon: 'pasteData', label: 'action.pasteData', key: 'Ctrl+Shift+V', run: () => pasteData() },
  addRow: { icon: 'addRow', label: 'action.addRow', key: 'Ctrl+Enter', enabled: hasDoc, run: () => addRow() },
  addColumn: { icon: 'addColumn', label: 'action.addColumn', key: 'Ctrl+Shift+Enter', enabled: hasDoc, run: () => addColumn() },
  deleteRows: { icon: 'deleteRow', label: 'action.deleteRows', enabled: () => hasDoc() && activeDoc().table.rows.length > 0, run: () => deleteSelectedRows() },
  deleteColumns: { icon: 'deleteColumn', label: 'action.deleteColumns', enabled: () => hasDoc() && activeDoc().table.columns.length > 1, run: () => deleteSelectedColumns() },
  renameColumn: { icon: 'edit', label: 'action.renameColumn', enabled: hasDoc, run: () => renameColumnPrompt(gridSel().c0) },
  sortAsc: { icon: 'sortAsc', label: 'action.sortAsc', enabled: () => hasDoc() && activeDoc().table.rows.length > 1, run: () => sortBy(1) },
  sortDesc: { icon: 'sortDesc', label: 'action.sortDesc', enabled: () => hasDoc() && activeDoc().table.rows.length > 1, run: () => sortBy(-1) },
  chartFromSelection: { icon: 'chartRange', label: 'action.chartFromSelection', key: 'Ctrl+Shift+R', enabled: hasDoc, run: () => chartFromSelection() },
  newChartFromSelection: { icon: 'newChart', label: 'action.newChartFromSelection', enabled: hasDoc, run: () => chartFromSelection({ newChart: true }) },
  clearDataRange: { icon: 'dataGrid', label: 'action.clearDataRange', enabled: () => Boolean(activeDoc()?.chart.dataRange), run: () => { activeDoc().setDataView({ dataRange: null }); refreshView({ grid: true }); notify('info', t('notice.wholeTable')); } },
  seriesInColumns: { icon: 'seriesIcon', label: 'action.seriesInColumns', enabled: hasDoc, checked: () => activeDoc()?.chart.seriesIn !== 'rows', run: () => setSeriesIn('columns') },
  seriesInRows: { icon: 'transpose', label: 'action.seriesInRows', enabled: hasDoc, checked: () => activeDoc()?.chart.seriesIn === 'rows', run: () => setSeriesIn('rows') },
  transpose: { icon: 'transpose', label: 'action.transpose', key: 'Ctrl+Shift+T', enabled: () => hasDoc() && activeDoc().table.columns.length > 1, run: () => changeTable(transpose(activeDoc().table), { message: t('notice.transposed'), sheet: null }) },
  clearCells: { icon: 'clear', label: 'action.clearCells', enabled: hasDoc, run: () => clearCells(gridSel()) },
  dataStats: { icon: 'dataStats', label: 'action.dataStats', key: 'Ctrl+Shift+I', enabled: hasDoc, run: () => popups.open('datastats', { name: activeDoc().name }) },
  detachChart: { icon: 'chartWindow', label: 'action.detachChart', key: 'Ctrl+Alt+D', checked: () => chartLink.open, run: () => openChartWindow() },
  attachChart: { icon: 'attachWindow', label: 'action.attachChart', enabled: () => chartLink.open, run: () => closeChartWindow() },
  detachData: { icon: 'detachWindow', label: 'action.detachData', key: 'Ctrl+Shift+D', checked: () => sheetLink.open, run: () => openSheetWindow() },
  attachData: { icon: 'attachWindow', label: 'action.attachData', enabled: () => sheetLink.open, run: () => closeSheetWindow() },
  ...Object.fromEntries(['number', 'text', 'date'].map((type) => [`colType:${type}`, { icon: { number: 'typeNumber', text: 'typeText', date: 'typeDate' }[type], label: `type.${type}`, enabled: hasDoc, checked: () => activeDoc()?.table.columns[gridSel().c0]?.type === type, run: () => setColumnType(gridSel().c0, type) }])),
  // Chart
  ...Object.fromEntries(CHART_IDS.map((id) => [`type:${id}`, { icon: chartType(id).icon, label: `chartType.${id}`, enabled: hasDoc, checked: () => activeDoc()?.chart.type === id, run: () => setChartType(id) }])),
  prevType: { icon: 'chevronLeft', label: 'action.prevType', key: 'Ctrl+[', enabled: hasDoc, run: () => cycleType(-1) },
  nextType: { icon: 'chevronRight', label: 'action.nextType', key: 'Ctrl+]', enabled: hasDoc, run: () => cycleType(1) },
  editTitle: { icon: 'chartTitle', label: 'action.editTitle', enabled: hasDoc, run: () => editText('title') },
  toggleLabels: { icon: 'dataLabelsToggle', label: 'action.toggleLabels', key: 'Ctrl+L', enabled: hasDoc, checked: () => Boolean(opt('dataLabels')), run: () => setOption('dataLabels', !opt('dataLabels')) },
  cycleLegend: { icon: 'legendIcon', label: 'action.cycleLegend', key: 'Ctrl+Shift+G', enabled: hasDoc, run: () => cycleLegend() },
  ...Object.fromEntries(['top', 'bottom', 'left', 'right', 'custom', 'none'].map((p) => [`legend:${p}`, { icon: 'legendIcon', label: `pos.${p}`, enabled: hasDoc, checked: () => opt('legend') === p, run: () => setOption('legend', p) }])),
  toggleGrid: { icon: 'grid', label: 'action.toggleGrid', enabled: hasDoc, checked: () => Boolean(opt('gridLines')), run: () => setOption('gridLines', !opt('gridLines')) },
  toggleTrend: { icon: 'trendline', label: 'action.toggleTrend', enabled: hasDoc, checked: () => Boolean(opt('trendline')), run: () => setOption('trendline', !opt('trendline')) },
  paletteMenu: { icon: 'palette', label: 'action.paletteMenu', key: 'Ctrl+K', enabled: hasDoc, run: (context) => openPalette(context?.element) },
  ...Object.fromEntries(CHART_THEMES.map((c) => [`chartTheme:${c.id}`, { icon: 'chartTheme', label: `chartTheme.${c.id}`, enabled: hasDoc, checked: () => (opt('chartTheme') ?? 'classic') === c.id, run: () => setChartTheme(c.id) }])),
  ...Object.fromEntries(PALETTES.slice(0, 12).map((p) => [`palette:${p.id}`, { icon: 'palette', label: `palette.${p.id}`, enabled: hasDoc, checked: () => opt('palette') === p.id, run: () => { setOption('palette', p.id); setOption('colors', {}); } }])),
  ...Object.fromEntries(['theme', 'chart', 'white', 'transparent'].map((b) => [`bg:${b}`, { icon: { white: 'whiteBg', theme: 'palette', chart: 'chartTheme', transparent: 'transparentBg' }[b], label: `bg.${b}`, enabled: hasDoc, checked: () => opt('background') === b, run: () => setOption('background', b) }])),
  resetStyle: { icon: 'clearFormat', label: 'action.resetStyle', enabled: hasDoc, run: () => { const doc = activeDoc(); const keep = { width: doc.chart.options.width, height: doc.chart.options.height }; doc.setChart({ options: { ...newChartOptions(state.settings), ...keep, colors: {}, hidden: [] } }); refreshView({}); } },
  sheetAdd: { icon: 'plus', label: 'sheets.add', key: 'Shift+F11', enabled: hasDoc, run: () => addSheet() },
  sheetRename: { icon: 'edit', label: 'sheets.rename', enabled: hasDoc, run: () => renameSheet() },
  sheetDuplicate: { icon: 'duplicate', label: 'sheets.duplicate', enabled: hasDoc, run: () => duplicateSheet() },
  sheetDelete: { icon: 'trash', label: 'sheets.delete', enabled: () => hasDoc() && activeDoc().pages.length > 1, run: () => deleteSheet() },
  sheetNext: { icon: 'chevronRight', label: 'sheets.next', key: 'Ctrl+PageDown', enabled: () => hasDoc() && activeDoc().pages.length > 1, run: () => stepSheet(1) },
  sheetPrev: { icon: 'chevronLeft', label: 'sheets.prev', key: 'Ctrl+PageUp', enabled: () => hasDoc() && activeDoc().pages.length > 1, run: () => stepSheet(-1) },
  duplicateChart: { icon: 'duplicate', label: 'action.duplicateChart', enabled: hasDoc, run: () => { const doc = activeDoc(); const copy = ChartDoc.fromJSON(doc.toJSON(), { name: `${stripExtension(doc.name)} (2).mychart` }); copy.dirty = true; addDoc(copy); } },
  showInspector: { icon: 'inspector', label: 'action.inspector', run: () => { if (!state.settings.showRightPanel) updateSettings({ showRightPanel: true }); } },
  // View
  // In the workbook layout the side panels are the sheet's (workbook left, cell properties right).
  leftPanel: { icon: 'panelLeft', get label() { return workbookMode() ? 'action.workbookPanel' : 'action.leftPanel'; }, key: 'Ctrl+Shift+1', checked: () => (workbookMode() ? state.settings.sheetLeftPanel : state.settings.showLeftPanel), run: () => (workbookMode() ? toggle('sheetLeftPanel') : togglePanel('left')) },
  rightPanel: { icon: 'panelRight', get label() { return workbookMode() ? 'action.propertiesPanel' : 'action.rightPanel'; }, key: 'Ctrl+Shift+2', checked: () => (workbookMode() ? state.settings.sheetRightPanel : state.settings.showRightPanel), run: () => (workbookMode() ? toggle('sheetRightPanel') : togglePanel('right')) },
  workbook: { icon: 'sheetWindow', label: 'layout.workbook', checked: () => state.settings.workbook, run: () => updateSettings({ workbook: !state.settings.workbook }) },
  chartWindowFromSelection: { icon: 'chartRange', label: 'action.chartWindowFromSelection', enabled: hasDoc, run: () => chartFromSelection({ window: true }) },
  // With the data in the main area the bottom (or side) panel holds the chart.
  bottomPanel: { icon: 'panelBottom', get label() { return dataMainShown() ? 'action.chartPanel' : 'action.bottomPanel'; }, key: 'Ctrl+J', checked: () => state.settings.showBottomPanel, run: () => togglePanel('bottom') },
  dataMain: { icon: 'swapPanes', label: 'layout.dataMain', checked: () => state.settings.dataMain, run: () => updateSettings({ dataMain: !state.settings.dataMain, ...(state.settings.paneLayout === 'chart-only' ? { paneLayout: 'grid-bottom' } : {}), showBottomPanel: true }) },
  statusBar: { icon: 'statusBar', label: 'action.statusBar', checked: () => state.settings.showStatusBar, run: () => toggle('showStatusBar') },
  ...Object.fromEntries(['sheet', 'simple'].map((g) => [`gridStyle:${g}`, { icon: g === 'sheet' ? 'sheetWindow' : 'dataGrid', label: g === 'sheet' ? 'layout.gridSheet' : 'layout.gridSimple', checked: () => state.settings.gridStyle === g, run: () => updateSettings({ gridStyle: g }) }])),
  ...Object.fromEntries(['grid-bottom', 'grid-right', 'chart-only'].map((l) => [`layout:${l}`, { icon: { 'grid-bottom': 'panelBottom', 'grid-right': 'panelRight', 'chart-only': 'chartColumn' }[l], get label() { return dataMainShown() && l !== 'chart-only' ? (l === 'grid-right' ? 'layout.chartRight' : 'layout.chartBelow') : `layout.${l}`; }, checked: () => state.settings.paneLayout === l, run: () => updateSettings({ paneLayout: l }) }])),
  zoomIn: { icon: 'zoomIn', label: 'action.zoomIn', key: 'Ctrl+=', enabled: hasDoc, run: () => zoom(1) },
  zoomOut: { icon: 'zoomOut', label: 'action.zoomOut', key: 'Ctrl+-', enabled: hasDoc, run: () => zoom(-1) },
  zoomFit: { icon: 'fitView', label: 'action.zoomFit', key: 'Ctrl+0', enabled: hasDoc, checked: () => !state.settings.textZoom, run: () => zoom(0) },
  zoom100: { icon: 'zoomReset', label: 'action.zoom100', enabled: hasDoc, run: () => updateSettings({ textZoom: 100 }) },
  toggleTooltips: { icon: 'info', label: 'settings.showTooltips', checked: () => state.settings.showTooltips, run: () => toggle('showTooltips') },
  toggleAnimation: { icon: 'sparkles', label: 'settings.animateCharts', checked: () => state.settings.animateCharts, run: () => toggle('animateCharts') },
  theme: { icon: 'palette', label: 'action.theme', run: () => updateSettings({ theme: randomThemeId(state.settings.theme) }) },
  themeMenu: { icon: 'palette', label: 'action.themeChoose', run: (context) => openThemePicker(context?.anchor) },
  language: { icon: 'globe', label: 'action.language', key: 'Ctrl+Shift+L', run: () => updateSettings({ language: lang() === 'ko' ? 'en' : 'ko' }) },
  shuffleBackground: { icon: 'dice', label: 'action.shuffleBackground', run: () => shuffleBackground() },
  // Help
  welcome: { icon: 'bulb', label: 'action.welcome', run: () => openWelcome() },
  tutorial: { icon: 'tutorial', label: 'action.tutorial', key: 'F11', run: () => startTutorial() },
  tutorialDoc: { icon: 'tutorialDoc', label: 'action.tutorialDoc', run: () => openDocWindow('tutorial') },
  userGuide: { icon: 'userGuide', label: 'action.userGuide', run: () => openDocWindow('guide') },
  shortcuts: { icon: 'keyboard', label: 'action.shortcuts', run: () => popups.open('settings', { tab: 'shortcuts' }) },
  about: { icon: 'info', label: 'action.about', key: 'F1', run: () => (suite.inSuite() ? suite.showAbout() : popups.open('about', {})) },
  sampleMenu: { icon: 'samples', label: 'action.samples', run: (context) => sampleMenu(context?.anchor) },
};

function commandEnabled(id) {
  const command = commands[id];
  return Boolean(command) && (command.enabled ? command.enabled() : true);
}

function commandTip(id) {
  const command = commands[id];
  if (!command) return '';
  const label = t(command.label);
  return command.key ? `${label} (${keyLabel(command.key)})` : label;
}

async function run(id, context) {
  const command = commands[id];
  if (!command) return undefined;
  if (!commandEnabled(id)) return undefined;
  try {
    return await command.run(context);
  } catch (error) {
    if (!error?.cancelled) showError('error.command', error, id);
    return undefined;
  } finally {
    renderToolbarState();
  }
}

// ───────────────────────── menus

const SUBMENUS = {
  exportAs: { icon: 'exportChart', items: Object.keys(CHART_FORMATS).map((f) => `export:${f}`) },
  exportData: { icon: 'csvFile', items: Object.keys(DATA_FORMATS).map((f) => `exportData:${f}`) },
  copyAs: { icon: 'copy', items: ['copyImage', 'copySvg', 'copyData', 'copyCells'] },
  columnType: { icon: 'typeNumber', items: ['colType:number', 'colType:text', 'colType:date'] },
  ...Object.fromEntries(CHART_GROUPS.map((g) => [`types:${g.id}`, { icon: g.icon, items: CHART_IDS.filter((id) => chartType(id).group === g.id).map((id) => `type:${id}`) }])),
  legend: { icon: 'legendIcon', items: ['legend:top', 'legend:bottom', 'legend:left', 'legend:right', 'legend:custom', 'legend:none'] },
  chartThemes: { icon: 'chartTheme', items: CHART_THEMES.map((c) => `chartTheme:${c.id}`) },
  palettes: { icon: 'palette', items: [...PALETTES.slice(0, 12).map((p) => `palette:${p.id}`), '-', 'paletteMenu'] },
  chartBackground: { icon: 'fillColor', items: ['bg:theme', 'bg:chart', 'bg:white', 'bg:transparent'] },
  panels: { icon: 'panelLeft', items: ['leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', '-', 'detachData', 'attachData', 'detachChart', 'attachChart', '-', 'dataMain', 'gridStyle:sheet', 'gridStyle:simple', '-', 'layout:grid-bottom', 'layout:grid-right', 'layout:chart-only'] },
  zoom: { icon: 'zoomIn', items: ['zoomIn', 'zoomOut', 'zoomFit', 'zoom100'] },
  appearance: { icon: 'palette', items: ['theme', 'themeMenu', 'language', '-', 'shuffleBackground'] },
};
const sub = (key) => ({ sub: key });
SUBMENUS.sheets = { icon: 'sheetWindow', items: ['sheetAdd', 'sheetRename', 'sheetDuplicate', 'sheetDelete', '-', 'sheetPrev', 'sheetNext'] };
const MENUS = {
  file: ['newChart', 'newBlank', 'open', 'recent', sub('sampleList'), '-', 'closeTab', 'closeAll', '-', 'save', 'saveAs', '-', 'exportChart', sub('exportAs'), sub('exportData'), '-', 'print', '-', 'startPage', 'exit'],
  edit: ['undo', 'redo', '-', sub('copyAs'), 'pasteCells', 'clearCells', '-', 'duplicateChart', '-', 'settings'],
  view: [sub('panels'), sub('zoom'), '-', 'toggleTooltips', 'toggleAnimation', '-', sub('appearance')],
  data: ['detachData', 'attachData', '-', sub('sheets'), '-', 'importData', 'replaceData', 'pasteData', '-', 'chartFromSelection', 'newChartFromSelection', 'clearDataRange', 'seriesInColumns', 'seriesInRows', '-', 'addRow', 'addColumn', 'deleteRows', 'deleteColumns', 'renameColumn', sub('columnType'), '-', 'sortAsc', 'sortDesc', 'transpose', '-', 'dataStats', sub('exportData')],
  chart: [...CHART_GROUPS.map((g) => sub(`types:${g.id}`)), 'prevType', 'nextType', '-', 'editTitle', 'toggleLabels', sub('legend'), 'toggleGrid', 'toggleTrend', '-', sub('chartThemes'), sub('palettes'), sub('chartBackground'), 'resetStyle', '-', 'showInspector'],
  help: ['welcome', 'tutorial', 'tutorialDoc', 'userGuide', 'shortcuts', '-', 'settings', 'about'],
};
const MENU_ICONS = { file: 'file', edit: 'edit', view: 'eye', insert: 'insertCells', draw: 'oPen', pageLayout: 'pageSetup', format: 'fillColor', formulas: 'functionIcon', data: 'dataGrid', review: 'noteAdd', developer: 'macros', chart: 'chartColumn', help: 'question' };

// The workbook layout: the main window is the data editor. Its one menu bar and one toolbar hold the program's
// commands and the sheet's (the sheet's own rows are hidden): sheet commands are "sx:<id>", sent to the sheet.
const sheetUi = { catalog: null, enabled: {}, checked: {}, fmt: {} };
const SHEET_DROPS = ['alignMenu', 'sortFilterMenu', 'borderMenu', 'condMenu', 'tableMenu', 'cellStyleMenu'];
/** The sheet's commands as main-window commands (label, icon and shortcut from the sheet; run in the sheet). */
function installSheetCommands(catalog) {
  sheetUi.catalog = catalog;
  for (const id of catalog.ids ?? []) {
    commands[`sx:${id}`] = {
      icon: catalog.icons?.[id] ?? 'menu',
      label: `sheet.cmd.${id}`,
      ...(catalog.keys?.[id] ? { key: catalog.keys[id] } : {}),
      enabled: () => embedShown() && Boolean(sheetUi.enabled[id]),
      checked: () => sheetUi.checked[id],
      run: (context) => sheetCommand(id, context),
    };
  }
}
function sheetCommand(id, context) {
  if (SHEET_DROPS.includes(id)) {
    // A drop-down of the sheet (borders, conditional formats …) opens as a menu of the main window.
    const items = (sheetUi.catalog?.drops?.[id] ?? []).map((x) => (x === '-' ? '-' : `sx:${x}`));
    const element = context?.element ?? root.querySelector(`#toolbar [data-command="sx:${id}"]`) ?? root.querySelector('#toolbar');
    return showMenu(menuItems(items), context?.anchor ?? anchorBelow(element), `sx-${id}`, { header: { icon: sheetUi.catalog?.icons?.[id] ?? 'menu', title: t(`sheet.cmd.${id}`) } });
  }
  embedPost({ type: 'run', id });
  return undefined;
}
/** The sheet's menu `name` as main-window ids, without the items listed in `skip`. */
const sheetMenuIds = (name, skip = []) => (sheetUi.catalog?.menus?.[name] ?? []).filter((id) => !skip.includes(id)).map((id) => (id === '-' ? '-' : `sx:${id}`));
function workbookMenus() {
  return {
    file: ['newBlank', 'newChart', 'open', 'recent', sub('sampleList'), '-', 'sx:importReplace', '-', 'closeTab', 'closeAll', '-', 'save', 'saveAs', 'sx:saveFile', 'sx:saveFileAs', sub('exportData'), '-', 'sx:print', 'sx:printSelection', '-', 'sx:docProperties', 'sx:inspectDocument', '-', 'startPage', 'exit'],
    edit: ['undo', 'redo', '-', ...sheetMenuIds('edit', ['undo', 'redo'])],
    view: ['leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', '-', ...sheetMenuIds('view', ['workbookPanel', 'propertiesPanel']), '-', 'detachData', 'attachData', 'workbook', '-', 'toggleTooltips', sub('appearance')],
    insert: sheetMenuIds('insert'),
    draw: sheetMenuIds('draw'),
    pageLayout: sheetMenuIds('pageLayout'),
    format: sheetMenuIds('format'),
    formulas: sheetMenuIds('formulas'),
    data: [...sheetMenuIds('data', ['makeChart', 'chartRange', 'importReplace']), '-', sub('sheets'), 'importData', 'replaceData', 'pasteData', 'dataStats'],
    review: sheetMenuIds('review'),
    developer: sheetMenuIds('developer'),
    chart: ['sx:makeChart', 'detachChart', 'chartWindowFromSelection', 'newChartFromSelection', 'clearDataRange', '-', 'seriesInColumns', 'seriesInRows', '-', 'exportChart', sub('exportAs'), 'copyImage'],
    help: MENUS.help,
  };
}
// One toolbar: the commands used most; everything else is in the menus.
const WORKBOOK_TOOLBAR = [
  ['newBlank', 'open', 'save', 'sx:print'],
  ['undo', 'redo'],
  ['sx:cut', 'sx:copy', 'sx:paste', 'sx:formatPainter'],
  ['sx:bold', 'sx:italic', 'sx:underline', 'sx:textColor', 'sx:fillColor'],
  ['sx:alignMenu', 'sx:wrapText', 'sx:mergeCenter'],
  ['sx:borderMenu', 'sx:condMenu', 'sx:cellStyleMenu'],
  ['sx:numberFormat', 'sx:decimalMore', 'sx:decimalLess'],
  ['sx:sortFilterMenu', 'sx:find'],
  ['sx:autoSum', 'sx:insertFunction'],
  ['sx:makeChart', 'detachChart'],
];
const workbookMode = () => Boolean(state.settings.workbook);
const menusNow = () => (workbookMode() ? workbookMenus() : MENUS);
const toolbarNow = () => (workbookMode() ? WORKBOOK_TOOLBAR : TOOLBAR);
/** The sheet's state for the main window's controls; a new command list rebuilds the toolbar. */
function receiveSheetUi(m) {
  if (m.catalog) installSheetCommands(m.catalog);
  sheetUi.enabled = m.enabled ?? {};
  sheetUi.checked = m.checked ?? {};
  sheetUi.fmt = m.fmt ?? {};
  if (!workbookMode()) return;
  if (m.catalog) renderToolbar();
  else renderToolbarState();
}

const TOOLBAR = [
  ['newChart', 'open', 'save', 'closeTab', 'print'],
  ['undo', 'redo'],
  ['importData', 'pasteData', 'exportChart', 'copyImage'],
  ['detachData', 'addRow', 'addColumn', 'sortAsc', 'sortDesc', 'transpose', 'dataStats'],
  ['prevType', 'nextType', 'toggleLabels', 'cycleLegend', 'paletteMenu'],
  ['zoomOut', 'zoomIn', 'zoomFit'],
];
// The tutorial is in the Help menu; About stays on the toolbar (and in Help).
const TOOLBAR_RIGHT = ['themeSplit', 'language', 'settings', 'about'];

function renderShell() {
  root.innerHTML = `
    <div class="app-bg" aria-hidden="true"><canvas class="anim-bg"></canvas><div class="image-bg"></div></div>
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <section id="center">
        <div id="tabs"></div>
        <div id="center-body">
          <div id="view-host" class="view-host" hidden></div>
          <div id="start-page" hidden></div>
          <div class="drop-overlay" aria-hidden="true"><div>${icon('drop')}<span></span></div></div>
        </div>
      </section>
    </main>
    <footer id="statusbar" role="status"></footer>
    ${desktop ? `<div class="resize-grip" data-resize-grip title="${escapeHtml(t('tip.resize'))}" aria-label="${escapeHtml(t('tip.resize'))}" role="separator">${icon('grip')}</div>` : `<div class="resize-grip static" title="${escapeHtml(t('tip.resize'))}" aria-hidden="true">${icon('grip')}</div>`}
    <div id="tutorial-layer"></div>`;
}

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  const onStart = onStartPage();
  const home = `<button class="menubar-item menubar-home ${onStart ? 'current' : ''}" data-home title="${escapeHtml(t('tip.home'))}" aria-label="${escapeHtml(t('menu.home'))}" aria-pressed="${onStart}">${icon('home')}<span>${escapeHtml(t('menu.home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  // In MyOfficeWorks the icon and the name open the program switcher (the rest of the row still moves the window).
  const brand = suite.inSuite()
    ? `<div class="app-brand" ${suite.switcherAttributes()}><img class="app-brand-icon" src="${APP_ICON}" alt="" /><span class="app-brand-name">MyOfficeWorks</span><span class="app-brand-version">v${escapeHtml(VERSION)}</span></div>`
    : `<div class="app-brand" data-window-drag title="${escapeHtml(`MyOfficeWorks v${VERSION}`)}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyOfficeWorks</span><span class="app-brand-version" data-window-drag>v${escapeHtml(VERSION)}</span></div>`;
  const project = `<span class="app-brand-project" data-window-drag><span class="app-brand-project-name" data-window-drag></span><span class="app-brand-dirty" data-window-drag>●</span></span>`;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`;
  const onChart = !state.showStart && Boolean(activeDoc());
  // The title bar's panel buttons say what pressing does: hide or show that panel (and the key).
  const panelTip = (command) => {
    const c = commands[command];
    const text = t(c.checked() ? 'tip.hidePanel' : 'tip.showPanel', { name: t(c.label) });
    return c.key ? `${text} (${keyLabel(c.key)})` : text;
  };
  const panelButton = (command) => `<button class="window-button panel-toggle ${commands[command].checked() ? 'active' : ''}" data-command="${command}" title="${escapeHtml(panelTip(command))}" aria-label="${escapeHtml(t(commands[command].label))}" aria-pressed="${commands[command].checked()}" ${onChart ? '' : 'disabled'}>${icon(commands[command].icon)}</button>`;
  // The workbook layout has the sheet's two side panels only.
  const panels = `<div class="panel-toggles">${(workbookMode() ? ['leftPanel', 'bottomPanel', 'rightPanel'] : ['leftPanel', 'bottomPanel', 'rightPanel']).map(panelButton).join('')}</div>`;
  const controls = desktop ? `${panels}<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : panels;
  menubar.innerHTML = brand + home + Object.keys(menusNow()).map((name) => `
    <button class="menubar-item ${state.openMenu === name ? 'open' : ''}" data-menu="${name}" role="menuitem" aria-haspopup="true" title="${escapeHtml(t(`menu.${name}`))}">${icon(MENU_ICONS[name])}<span>${escapeHtml(t(`menu.${name}`))}</span></button>`).join('')
    + `${project}<div class="menubar-drag" data-window-drag></div>${controls}`;
  renderTitleProject();
  updateMinimumWidth();
}

function renderTitleProject() {
  const box = root.querySelector('.app-brand-project');
  if (!box) return;
  const doc = state.showStart ? null : activeDoc();
  box.classList.toggle('empty', !doc);
  box.classList.toggle('dirty', Boolean(doc?.dirty));
  box.querySelector('.app-brand-project-name').textContent = doc ? doc.name : '';
  box.title = doc ? `${doc.path ?? doc.name}${doc.dirty ? ` (${t('status.modified')})` : ''}` : '';
}

function windowButton(id) {
  if (!desktop) return;
  if (id === 'minimize') appWindow.minimize().catch(() => {});
  else if (id === 'maximize') appWindow.toggleMaximize().catch(() => {});
  else if (id === 'close') requestExit();
}

async function trackMaximized() {
  if (!desktop) return;
  const update = async () => {
    const maximized = await appWindow.isMaximized().catch(() => false);
    if (maximized !== state.maximized) { state.maximized = maximized; renderMenubar(); }
    if (!maximized) native.applyPendingMinimumSize().catch(() => {});
  };
  await update();
  appWindow.onResized(() => update()).catch(() => {});
  const mark = (key) => { try { globalThis.localStorage?.setItem(key, String(Date.now())); } catch { /* private mode */ } };
  for (const type of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(type, () => mark('mychartmaster.main.input'), { capture: true, passive: true });
  window.addEventListener('focus', () => mark('mychartmaster.main.focus'));
  window.addEventListener('focus', () => { chartLink.lastUsed = false; });
}

const zoomLabel = () => (state.settings.textZoom ? `${state.settings.textZoom}%` : t('zoom.fit'));

function renderToolbar() {
  const toolbar = root.querySelector('#toolbar');
  const plain = (id, extra = '') => {
    const command = commands[id];
    const glyph = id === 'language' ? switchFlag(getLanguage()) : icon(command.icon);
    return `<button class="tool-button ${extra}" data-command="${id}" title="${escapeHtml(commandTip(id))}" aria-label="${escapeHtml(t(command.label))}">${glyph}</button>`;
  };
  const button = (id) => {
    // The sheet's controls (data editor layout): colours and the number format act on the selected cells.
    if (id === 'sx:textColor' || id === 'sx:fillColor') {
      if (!sheetUi.catalog) return '';
      const key = id === 'sx:textColor' ? 'color' : 'fill';
      const tip = t(`sheet.cmd.${id.slice(3)}`);
      return `<label class="tool-button tool-color" title="${escapeHtml(tip)}" data-sheet-swatch="${key}">${icon(id.slice(3))}<i></i><input type="color" data-sheet-format="${key}" value="${key === 'color' ? '#c00000' : '#fff2a8'}" aria-label="${escapeHtml(tip)}" /></label>`;
    }
    if (id === 'sx:numberFormat') {
      if (!sheetUi.catalog) return '';
      return `<select class="tool-select" data-sheet-format="fmt" title="${escapeHtml(t('sheet.numberFormat'))}" aria-label="${escapeHtml(t('sheet.numberFormat'))}">${(sheetUi.catalog.numberFormats ?? []).map((k) => `<option value="${k}">${escapeHtml(t(`sheet.fmt.${k}`))}</option>`).join('')}</select>`;
    }
    if (id !== 'themeSplit' && !commands[id]) return '';
    if (id.startsWith('sx:') && SHEET_DROPS.includes(id.slice(3))) return plain(id, 'tool-drop');
    if (id === 'sx:makeChart') return plain(id, 'tool-new');
    if (id === 'themeSplit') return `<span class="split-button">${plain('theme')}<button class="tool-button split-arrow" data-command="themeMenu" title="${escapeHtml(commandTip('themeMenu'))}" aria-label="${escapeHtml(t('action.themeChoose'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>`;
    // Icons only (the name is the tooltip); the two commands everybody looks for keep their colour.
    if (id === 'newChart') return plain(id, 'tool-new');
    if (id === 'exportChart') return plain(id, 'tool-export');
    return plain(id);
  };
  toolbar.innerHTML = `<div class="toolbar-inner">
    <div class="toolbar-left">${toolbarNow().map((group) => group.map(button).join('')).filter(Boolean).map((html) => `<div class="tool-group">${html}</div>`).join('<span class="tool-sep" aria-hidden="true"></span>')}</div>
    <span class="grow"></span>
    <div class="toolbar-right tool-group">${TOOLBAR_RIGHT.map(button).join('')}</div>
  </div>`;
  renderToolbarState();
  updateMinimumWidth();
}

function renderToolbarState() {
  scheduleChartSync();
  for (const element of root.querySelectorAll('#toolbar [data-command], .ch-grid-tools [data-command], .ch-stage-bar [data-command]')) {
    const id = element.dataset.command;
    element.disabled = !commandEnabled(id);
    element.title = element.dataset.tipState ? `${commandTip(id)} — ${element.dataset.tipState}` : commandTip(id);
    const checked = commands[id]?.checked?.();
    element.classList.toggle('active', Boolean(checked));
    if (checked !== undefined) element.setAttribute('aria-pressed', String(Boolean(checked)));
  }
  // The sheet's colour and number-format controls show the selected cell's.
  const live = embedShown() && Boolean(sheetUi.catalog);
  for (const control of root.querySelectorAll('#toolbar [data-sheet-format]')) {
    control.disabled = !live;
    if (control.dataset.sheetFormat === 'fmt') control.value = sheetUi.fmt.fmt ?? 'general';
  }
  for (const swatch of root.querySelectorAll('#toolbar [data-sheet-swatch]')) {
    const value = sheetUi.fmt[swatch.dataset.sheetSwatch];
    swatch.classList.toggle('disabled', !live);
    swatch.querySelector('i').style.background = value ?? (swatch.dataset.sheetSwatch === 'color' ? 'var(--text)' : 'transparent');
  }
}

/** The window can never be so narrow that toolbar buttons or menus are hidden. */
function updateMinimumWidth() {
  const left = root.querySelector('.toolbar-left');
  const right = root.querySelector('.toolbar-right');
  if (!left || !right) return;
  requestAnimationFrame(() => {
    const natural = (row) => {
      if (!row) return 0;
      const before = row.style.width;
      const flexBefore = row.style.flex;
      row.style.width = 'max-content';
      row.style.flex = 'none';
      const w = row.getBoundingClientRect().width;
      row.style.width = before;
      row.style.flex = flexBefore;
      return w;
    };
    const toolbar = root.querySelector('#toolbar');
    const ts = getComputedStyle(toolbar);
    const tools = natural(root.querySelector('.toolbar-inner')) + parseFloat(ts.paddingLeft) + parseFloat(ts.paddingRight) + parseFloat(ts.borderLeftWidth) + parseFloat(ts.borderRightWidth);
    // The menu bar is "tight" (no program name or version, less spacing) when the full one does not fit; menu
    // icons and names always show, and the window's minimum width is the tight bar's.
    const menubar = root.querySelector('#menubar');
    menubar.classList.remove('tight');
    const full = natural(menubar);
    menubar.classList.add('tight');
    const menus = natural(menubar);
    menubar.classList.toggle('tight', full > window.innerWidth);
    const width = Math.ceil(Math.max(menus, tools, 900) + 4);
    if (Math.abs(width - state.minWidth) < 1) return;
    state.minWidth = width;
    document.documentElement.style.setProperty('--min-width', `${width}px`);
    native.setMinimumSize(width, 640).catch(() => {});
  });
}

// ───────────────────────── tabs (one per chart)

function renderTabs() {
  renderTitleProject();
  const tabs = root.querySelector('#tabs');
  if (!tabs) return;
  // The data editor layout: the file tabs are the sheet's, over the cells (between its side panels).
  tabs.hidden = !state.docs.length || state.showStart || (workbookMode() && !sheetLink.open);
  const keep = tabs.querySelector('.tab-strip')?.scrollLeft ?? 0;
  tabs.innerHTML = `<div class="tab-strip"><div class="tab-list" role="tablist">${state.docs.map((doc) => `
    <div class="tab ${doc.id === state.active ? 'active' : ''} ${doc.dirty ? 'dirty' : ''}" data-tab="${doc.id}" role="tab" aria-selected="${doc.id === state.active}" title="${escapeHtml(doc.path ?? doc.name)}">
      ${icon(chartType(doc.chart.type).icon)}<span class="tab-name">${escapeHtml(doc.name)}</span><span class="tab-dirty">●</span>
      <button class="tab-close" data-tab-close="${doc.id}" title="${escapeHtml(t('action.closeTab'))}" aria-label="${escapeHtml(t('action.closeTab'))}">${icon('close')}</button>
    </div>`).join('')}</div></div>
    <button class="tab-add" data-command="newChart" title="${escapeHtml(commandTip('newChart'))}" aria-label="${escapeHtml(t('action.newChart'))}">${icon('plus')}</button>
    <span class="tab-nav">
      <button class="tab-scroll" data-tabs-scroll="-1" title="${escapeHtml(t('tabs.left'))}" aria-label="${escapeHtml(t('tabs.left'))}">${icon('chevronLeft')}</button>
      <button class="tab-scroll" data-tabs-scroll="1" title="${escapeHtml(t('tabs.right'))}" aria-label="${escapeHtml(t('tabs.right'))}">${icon('chevronRight')}</button>
    </span>`;
  // Any number of charts: the row scrolls, "<" ">" at its right end move it, the active tab is kept in view.
  const strip = tabs.querySelector('.tab-strip');
  strip.scrollLeft = keep;
  strip.addEventListener('scroll', updateTabNav, { passive: true });
  const active = strip.querySelector('.tab.active');
  if (active) {
    if (active.offsetLeft < strip.scrollLeft) strip.scrollLeft = active.offsetLeft;
    else if (active.offsetLeft + active.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = active.offsetLeft + active.offsetWidth - strip.clientWidth;
  }
  updateTabNav();
}

/** "<" ">" of the chart tabs: on only when tabs are out of view on that side. */
function updateTabNav() {
  const tabs = root.querySelector('#tabs');
  const strip = tabs?.querySelector('.tab-strip');
  if (!strip) return;
  const [left, right] = tabs.querySelectorAll('[data-tabs-scroll]');
  left.disabled = strip.scrollLeft <= 0;
  right.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
  tabs.classList.toggle('overflow', strip.scrollWidth > strip.clientWidth + 1);
}

function scrollTabRow(direction) {
  const strip = root.querySelector('#tabs .tab-strip');
  if (!strip) return;
  strip.scrollLeft += direction * Math.max(160, strip.clientWidth * 0.6);
  updateTabNav();
}

function cycleTab(direction) {
  if (state.docs.length < 2) return;
  const index = state.docs.findIndex((doc) => doc.id === state.active);
  activate(state.docs[(index + direction + state.docs.length) % state.docs.length].id);
}

// ───────────────────────── status bar

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const doc = state.showStart ? null : activeDoc();
  const s = state.settings;
  const notice = state.notice;
  const items = [];
  items.push(`<span class="status-notice ${notice?.kind ?? ''}" title="${escapeHtml(notice?.text ?? t('status.ready'))}">${icon(notice?.kind === 'error' ? 'error' : notice?.kind === 'success' ? 'check' : 'info')}<span>${escapeHtml(notice?.text ?? t('status.ready'))}</span></span>`);
  if (doc) {
    const type = chartType(doc.chart.type);
    items.push(`<button class="status-item" data-command="showInspector" title="${escapeHtml(t('status.typeTip'))}">${icon(type.icon)}<span>${escapeHtml(type[lang()])}</span></button>`);
    items.push(`<span class="status-item" title="${escapeHtml(t('status.dataTip'))}">${icon('dataGrid')}<span>${escapeHtml(t('status.data', { rows: doc.table.rows.length, cols: doc.table.columns.length }))}</span></span>`);
    items.push(`<span class="status-item" title="${escapeHtml(t('inspector.size'))}">${icon('chartSize')}<span>${doc.chart.options.width} × ${doc.chart.options.height}</span></span>`);
    items.push(`<button class="status-item" data-command="zoomFit" title="${escapeHtml(t('status.zoomTip'))}">${icon('zoomIn')}<span>${escapeHtml(zoomLabel())}</span></button>`);
    if (doc.dirty) items.push(`<span class="status-item" title="${escapeHtml(t('status.modified'))}">${icon('edit')}<span>${escapeHtml(t('status.modified'))}</span></span>`);
  }
  items.push(`<button class="status-item" data-command="themeMenu" title="${escapeHtml(t('status.theme', { name: themeName(s.theme, getLanguage()) }))}">${icon('palette')}<span>${escapeHtml(themeName(s.theme, getLanguage()))}</span></button>`);
  items.push(`<button class="status-item" data-command="language" title="${escapeHtml(t('action.language'))}">${icon('globe')}<span>${escapeHtml(t('status.language'))}</span></button>`);
  if (s.statusClock) items.push(`<span class="status-item clock" title="${escapeHtml(t('status.clock'))}">${icon('clock')}<span id="status-clock">${escapeHtml(new Date().toLocaleTimeString(getLanguage() === 'en' ? 'en-US' : 'ko-KR', { hour: 'numeric', minute: '2-digit' }))}</span></span>`);
  bar.innerHTML = items.join('');
}

function renderAll() {
  root.classList.toggle('no-status', !state.settings.showStatusBar);
  root.classList.toggle('on-start', onStartPage());
  root.querySelector('#start-page').hidden = !onStartPage();
  root.querySelector('#view-host').hidden = state.showStart || !activeDoc();
  if (onStartPage()) renderStartPage();
  renderMenubar();
  renderToolbar();
  renderTabs();
  renderStatus();
  updateBackgroundState();
  if (state.view && !state.showStart) state.view.refresh();
  renderToolbarState();
  if (!suite.inSuite() && !onStartPage() && popups.isOpen('welcome')) popups.close('welcome');
  syncSheet();
}

// ───────────────────────── start page

let startCards = null;

function renderStartPage() {
  const host = root.querySelector('#start-page');
  const scrollTop = host.querySelector('.start-scroll')?.scrollTop ?? 0;
  startCards?.destroy();
  host.innerHTML = startPageHtml(appApi);
  startCards = startBoard(host.querySelector('.start-board'), {
    saved: state.settings.startLayout,
    reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    onSave: (layout) => { state.settings.startLayout = layout; storeSettings(globalThis.localStorage, state.settings); },
  });
  host.querySelector('.start-scroll').scrollTop = scrollTop;
  const canvas = host.querySelector('.start-bg');
  startBackground?.destroy();
  startBackground = new AnimatedBackground(canvas, { colors: backgroundColors, speed: () => state.settings.animationSpeed / 100, kind: state.settings.animation, vivid: true });
  if (state.settings.backgroundKind === 'animated') startBackground.start();
  else startBackground.draw();
  canvas.classList.toggle('static', state.settings.backgroundKind !== 'animated');
  host.querySelector('.start-scroll').style.setProperty('--start-image', state.backgroundUrl && state.settings.backgroundKind === 'image' ? `url("${state.backgroundUrl}")` : 'none');
  host.classList.toggle('with-image', Boolean(state.backgroundUrl) && state.settings.backgroundKind === 'image');
}

function showStartPage(show = true) {
  state.showStart = show && true;
  if (!show && !activeDoc()) state.showStart = true;
  if (state.showStart) { state.view?.destroy(); state.view = null; }
  else mountView();
  renderAll();
}

async function onStartAction(target) {
  const value = target.dataset.value;
  switch (target.dataset.start) {
    case 'open': return openWithDialog();
    case 'open-recent': return openRecent(value);
    case 'remove-recent': state.recent = removeRecent(state.recent, value); storeRecent(globalThis.localStorage, state.recent); return renderStartPage();
    case 'clear-recent': state.recent = []; storeRecent(globalThis.localStorage, []); notify('success', t('notice.recentCleared')); return renderStartPage();
    case 'open-folder': return openWithDialog(value);
    case 'remove-folder': state.recentDirs = removeRecent(state.recentDirs, value); storeRecentDirs(globalThis.localStorage, state.recentDirs); return renderStartPage();
    case 'clear-folders': state.recentDirs = []; storeRecentDirs(globalThis.localStorage, []); return renderStartPage();
    case 'sample': return openSample(value);
    case 'new-chart': return newChart(value);
    case 'new-blank': return newChart('column', { blank: true });
    case 'import': return importWithDialog();
    case 'paste': return pasteData();
    case 'arrange': return startCards?.arrange();
    case 'pick-theme': return updateSettings({ theme: value });
    case 'theme-settings': return suite.openCommonSettings();
    case 'start-settings': return suite.openCommonSettings();
    case 'settings': return run('settings');
    case 'language': return run('language');
    case 'about': return run('about');
    case 'exit': return run('exit');
    case 'data-editor': return run('detachData');
    case 'shortcuts': return run('shortcuts');
    case 'welcome': return run('welcome');
    case 'help-menu': return showMenu(menuItems(menusNow().help), anchorBelow(target), 'help');
    case 'tutorial': return startTutorial();
    case 'guide': return openDocWindow('guide');
    case 'tutorial-doc': return openDocWindow('tutorial');
    case 'animation': updateSettings({ animation: value, backgroundKind: 'animated' }); return notify('info', t('notice.animation', { name: t(`animation.${value}`) }));
    case 'shuffle': return shuffleBackground();
    case 'background-image': return chooseBackground();
    default: return undefined;
  }
}

function sampleItems() {
  // Thirty samples are too many for one panel: one submenu per subject (business, finance, …).
  const item = (s) => ({ id: `custom:sample:${s.id}`, label: s[lang()]?.[0] ?? s.id, icon: sampleIcon(s) });
  const items = SAMPLE_GROUPS.map((g) => {
    const list = SAMPLES.filter((s) => s.group === g.id);
    return { id: `submenu:samples-${g.id}`, label: g[lang()] ?? g.en, icon: list[0] ? sampleIcon(list[0]) : 'samples', submenu: true, children: list.map(item) };
  }).filter((g) => g.children.length);
  const loose = SAMPLES.filter((s) => !SAMPLE_GROUPS.some((g) => g.id === s.group)).map(item);
  const handlers = Object.fromEntries(SAMPLES.map((s) => [`custom:sample:${s.id}`, () => openSample(s.id)]));
  return { items: [...items, ...loose], handlers, header: { icon: 'samples', title: t('submenu.sampleList') } };
}

function sampleMenu(anchor) {
  const { items, handlers } = sampleItems();
  return showMenu(items, anchor ?? anchorBelow(root.querySelector('[data-menu="file"]')), 'context', { handlers, header: { icon: 'samples', title: t('action.samples') } });
}

// ───────────────────────── background (animated / image)

let appBackground = null;
let startBackground = null;

function backgroundColors() {
  const theme = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme);
  return { bg: theme.colors.bg, accent: theme.colors.accent, text: theme.colors.text, dark: theme.dark, danger: '#e5484d' };
}

function updateBackgroundState() {
  const s = state.settings;
  const layer = root.querySelector('.app-bg');
  if (!layer) return;
  if (!appBackground) appBackground = new AnimatedBackground(layer.querySelector('.anim-bg'), { colors: backgroundColors, speed: () => s.animationSpeed / 100, kind: s.animation });
  appBackground.speed = () => state.settings.animationSpeed / 100;
  appBackground.setKind(s.animation);
  startBackground?.setKind(s.animation);
  const showStart = state.showStart || !activeDoc();
  const animated = s.backgroundKind === 'animated' && !showStart && !s.animationOnStartOnly && s.backgroundOpacity > 0;
  layer.classList.toggle('animated', animated);
  layer.classList.toggle('image', s.backgroundKind === 'image' && Boolean(state.backgroundUrl));
  layer.style.setProperty('--bg-opacity', String(s.backgroundOpacity / 100));
  const image = layer.querySelector('.image-bg');
  image.style.backgroundImage = state.backgroundUrl && s.backgroundKind === 'image' ? `url("${state.backgroundUrl}")` : 'none';
  image.style.backgroundSize = { cover: 'cover', contain: 'contain', tile: 'auto', center: 'auto', stretch: '100% 100%' }[s.backgroundFit];
  image.style.backgroundRepeat = s.backgroundFit === 'tile' ? 'repeat' : 'no-repeat';
  if (animated) appBackground.start(); else appBackground.stop();
  if (showStart && startBackground) {
    if (s.backgroundKind === 'animated') startBackground.start(); else { startBackground.stop(); startBackground.draw(); }
  } else startBackground?.stop();
}

let startBackgroundChangedAt = Date.now();
const randomAnimation = (current) => { const others = ANIMATIONS.filter((kind) => kind !== current); return others[Math.floor(Math.random() * others.length)]; };

function tickStartBackground() {
  const s = state.settings;
  const showing = (state.showStart || !activeDoc()) && s.backgroundKind === 'animated' && s.animationInterval > 0 && !document.hidden && !tutorial?.state?.().active;
  if (!showing) { startBackgroundChangedAt = Date.now(); return; }
  if (Date.now() - startBackgroundChangedAt < s.animationInterval * 1000) return;
  startBackgroundChangedAt = Date.now();
  const canvas = root.querySelector('#start-page .start-bg');
  canvas?.classList.add('fading');
  setTimeout(() => { updateSettings({ animation: randomAnimation(s.animation) }, { quiet: true }); updateBackgroundState(); root.querySelector('#start-page .start-bg')?.classList.remove('fading'); }, 450);
}

function shuffleBackground() {
  const next = (startBackground ?? appBackground)?.shuffle() ?? 'bars';
  updateSettings({ animation: next, backgroundKind: 'animated' });
  notify('info', t('notice.animation', { name: t(`animation.${next}`) }));
}

async function loadBackground() {
  try { state.backgroundUrl = await native.backgroundUrl(state.settings); } catch { state.backgroundUrl = null; }
  updateBackgroundState();
  if (state.showStart || !activeDoc()) renderStartPage();
}

async function chooseBackground() {
  try {
    if (desktop) {
      const path = await native.chooseImage(state.settings.lastDirectory);
      if (!path) return;
      const stored = await withProgress('progress.background', baseName(path), (op) => native.importBackground(path, op));
      updateSettings({ backgroundImage: stored, backgroundName: baseName(path), backgroundKind: 'image' });
    } else {
      const [file] = await native.pickWithInput('image/*');
      if (!file) return;
      await native.storeWebBackground(file);
      updateSettings({ backgroundImage: `web:${file.name}:${Date.now()}`, backgroundName: file.name, backgroundKind: 'image' });
    }
    await loadBackground();
    notify('success', t('notice.background'));
  } catch (error) {
    showError('error.background', error);
  }
}

async function removeBackground() {
  await native.clearBackground();
  state.backgroundUrl = null;
  updateSettings({ backgroundImage: null, backgroundName: '', backgroundKind: state.settings.backgroundKind === 'image' ? 'animated' : 'none' });
  notify('success', t('notice.backgroundCleared'));
}

// ───────────────────────── settings, theme

function updateSettings(patch, { quiet = false } = {}) {
  const previous = state.settings;
  state.settings = { ...state.settings, ...patch };
  storeSettings(globalThis.localStorage, state.settings);
  // MyOfficeWorks: the start screen and the other programs follow this program's theme and language.
  const s = state.settings;
  if (s.theme !== previous.theme || s.language !== previous.language) {
    suite.savePrefs({ theme: s.theme !== previous.theme && s.theme !== 'custom' ? s.theme : null, language: s.language !== previous.language ? s.language : null });
  }
  if (quiet) return;
  applySettings(previous);
}

function applySettings(previous = {}) {
  const s = state.settings;
  const theme = resolveTheme(s.theme, prefersDark(), s.customTheme);
  applyTheme(theme);
  applyFont(s);
  native.setWindowTheme(theme.dark);
  if (s.language !== getLanguage()) {
    setLanguage(s.language);
    native.setBackendLanguage(s.language);
    if (previous.language) notify('info', t('notice.language'));
  }
  if (s.backgroundImage !== previous.backgroundImage) loadBackground();
  if (s.theme !== previous.theme && previous.theme) notify('info', t('notice.theme', { name: themeName(s.theme, getLanguage()) }));
  renderAll();
  updateMinimumWidth();
}

async function openThemePicker(anchor) {
  const element = root.querySelector('.split-button [data-command="themeMenu"]')?.closest('.split-button') ?? root.querySelector('[data-command="themeMenu"]');
  const result = await popups.open('theme', { current: state.settings.theme }, { anchor: anchor ?? anchorBelow(element) });
  if (result?.theme) updateSettings({ theme: result.theme });
}

// ───────────────────────── progress popup for file reads and writes

let opCount = 0;
async function withProgress(titleKey, name, task) {
  const op = `op-${Date.now()}-${++opCount}`;
  let shown = false;
  let last = null;
  const timer = setTimeout(() => { shown = true; popups.open('progress', { title: t(titleKey), name, op, last }); }, 400);
  const unlisten = await native.listen('io-progress', (progress) => {
    if (progress.op !== op) return;
    last = progress;
    if (shown) popups.post('progress', { type: 'progress', ...progress });
  });
  try {
    return await task(op);
  } finally {
    clearTimeout(timer);
    unlisten();
    if (shown) { popups.post('progress', { type: 'done' }); setTimeout(() => popups.close('progress'), 300); }
  }
}

// ───────────────────────── confirmation & exit

async function ask(params) {
  const result = await popups.open('confirm', params);
  return result?.choice ?? 'cancel';
}

async function requestExit() {
  if (desktop) return appWindow.close();
  return undefined;
}

async function confirmExit() {
  const dirty = state.docs.filter((doc) => doc.dirty && !doc.tourSample);
  if (!dirty.length) return true;
  const choice = await ask({
    kind: 'exit', icon: 'save', title: t('confirm.exitTitle'), message: t('confirm.exitMessage'), items: dirty.map((doc) => doc.name),
    buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'discard', label: t('confirm.discard'), icon: 'trash', danger: true }, { id: 'save', label: t('confirm.save'), icon: 'save', primary: true }],
  });
  if (choice === 'save') { for (const doc of dirty) if (!(await saveDoc(doc))) return false; return true; }
  return choice === 'discard';
}

// ───────────────────────── menus (popup windows)

const screenOffset = { x: 0, y: 0, measured: false };
function estimateOffset() {
  if (screenOffset.measured) return;
  const border = Math.max(0, (window.outerWidth - window.innerWidth) / 2);
  screenOffset.x = window.screenX + border;
  screenOffset.y = window.screenY + Math.max(0, window.outerHeight - window.innerHeight - border);
}
window.addEventListener('pointermove', (event) => {
  if (!event.isTrusted) return;
  screenOffset.x = event.screenX - event.clientX;
  screenOffset.y = event.screenY - event.clientY;
  screenOffset.measured = true;
}, { passive: true });

function toScreen(x, y) {
  if (popups.useFrames) return { x: window.screenX + x, y: window.screenY + y };
  estimateOffset();
  return { x: screenOffset.x + x, y: screenOffset.y + y };
}

function anchorBelow(element) {
  const rect = element.getBoundingClientRect();
  const point = toScreen(rect.left, rect.bottom + 2);
  return { ...point, flipY: toScreen(rect.left, rect.top - 2).y };
}

function menuItems(ids) {
  // Commands not there (the sheet's, before it has told its list) are left out, and so are separators they leave.
  ids = ids.filter((id) => id === '-' || typeof id === 'object' || commands[id]).filter((id, i, list) => id !== '-' || (i > 0 && list[i - 1] !== '-' && i < list.length - 1));
  return ids.map((id) => (id === '-' ? { separator: true } : typeof id === 'object' ? {
    id: `submenu:${id.sub}`, label: t(`submenu.${id.sub}`), icon: SUBMENUS[id.sub]?.icon ?? (id.sub === 'sampleList' ? 'samples' : 'menu'), submenu: true,
    disabled: SUBMENUS[id.sub] ? !SUBMENUS[id.sub].items.some((item) => item !== '-' && commandEnabled(item)) : false,
  } : {
    id, label: t(commands[id].label), icon: commands[id].icon, shortcut: commands[id].key ? keyLabel(commands[id].key) : '', disabled: !commandEnabled(id), checked: commands[id].checked?.(),
  }));
}

function withChildren(items, handlers, depth = 0) {
  return items.map((item) => {
    if (!item.submenu || item.children || depth > 3) return item;
    const key = item.id.slice('submenu:'.length);
    const dynamic = key === 'sampleList' ? sampleItems() : null;
    if (dynamic) Object.assign(handlers, dynamic.handlers);
    const children = dynamic ? dynamic.items : SUBMENUS[key] ? menuItems(SUBMENUS[key].items) : null;
    return children ? { ...item, children: withChildren(children, handlers, depth + 1) } : item;
  });
}

async function showMenu(items, anchor, name = 'context', context = {}) {
  state.openMenu = name;
  renderMenubar();
  const header = context.header ?? (menusNow()[name] ? { icon: MENU_ICONS[name], title: t(`menu.${name}`) } : { icon: 'chartColumn', title: 'MyOfficeWorks' });
  context = { ...context, handlers: { ...context.handlers } };
  items = withChildren(items, context.handlers);
  // A menu asked for from the chart window belongs to it (owner): showing it does not bring the main window forward.
  const result = await popups.open('menu', { items, name, header }, { anchor, owner: context.owner ?? null });
  if (state.openMenu === name) {
    state.openMenu = null;
    state.lastMenuClose = { name, at: Date.now() };
    renderMenubar();
  }
  if (result?.step && menusNow()[name] && name !== 'context') {
    const names = [...root.querySelectorAll('#menubar [data-menu]')].map((b) => b.dataset.menu);
    const at = names.indexOf(name);
    if (at >= 0) openMenubarMenu(names[(at + result.step + names.length) % names.length]);
    return undefined;
  }
  const id = result?.id;
  if (!id) return undefined;
  if (id.startsWith('submenu:')) {
    const key = id.slice('submenu:'.length);
    const at = result.at ?? anchor;
    const where = { x: at.x, y: at.y, flipY: at.flipY ?? at.y };
    if (key === 'sampleList') { const dynamic = sampleItems(); return showMenu(dynamic.items, where, name, { ...context, handlers: { ...context.handlers, ...dynamic.handlers }, header: dynamic.header }); }
    if (key.startsWith('samples-')) {
      const dynamic = sampleItems();
      const group = dynamic.items.find((x) => x.id === id);
      return group ? showMenu(group.children, where, name, { ...context, handlers: { ...context.handlers, ...dynamic.handlers }, header: { icon: group.icon, title: group.label } }) : undefined;
    }
    if (!SUBMENUS[key]) return undefined;
    return showMenu(menuItems(SUBMENUS[key].items), where, name, { ...context, header: { icon: SUBMENUS[key].icon, title: t(`submenu.${key}`) } });
  }
  if (id.startsWith('custom:')) return context.handlers?.[id]?.();
  return run(id, context);
}

// The data layout's menus are long: their sections are named submenus (opening beside the menu), so every menu
// fits on the screen whole. The lists stay flat (menusNow); groups are made when a menu is shown.
const MENU_GROUPS = {
  file: [['fileSheet', ['sx:saveFile', 'sx:saveFileAs']], ['fileInfo', ['sx:docProperties', 'sx:inspectDocument']]],
  edit: [['editPaste', ['sx:pasteValues', 'sx:pasteFormats', 'sx:pasteTranspose', 'sx:pasteSpecial']], ['editFill', ['sx:fillDown', 'sx:fillRight', 'sx:fillSeries', 'sx:flashFill']], ['editClear', ['sx:clearContents', 'sx:clearFormats', 'sx:clearAll']], ['editSelect', ['sx:selectAll', 'sx:selectRegion', 'sx:selectRow', 'sx:selectColumn']], ['editGoTo', ['sx:goTo', 'sx:goToSpecial']]],
  view: [['viewPanels', ['leftPanel', 'rightPanel', 'bottomPanel', 'statusBar']], ['viewZoom', ['sx:zoomIn', 'sx:zoomOut', 'sx:zoom100', 'sx:zoomSelection']], ['viewFreeze', ['sx:freezePanes', 'sx:freezeTop', 'sx:freezeFirstColumn', 'sx:unfreezePanes']], ['viewShow', ['sx:gridlines', 'sx:headings', 'sx:formulaBar', 'sx:showFormulas', 'sx:showNotes']], ['viewModes', ['sx:normalView', 'sx:pageBreakPreview', 'sx:pageLayoutView', 'sx:customViews']], ['viewWindows', ['sx:newWindow', 'sx:arrangeWindows', 'sx:syncScroll', 'sx:splitWindow', 'sx:hideWindow', 'sx:unhideWindow', 'sx:viewSideBySide', 'sx:switchWindow', 'sx:focusCell']], ['viewLayout', ['detachData', 'attachData', 'workbook']]],
  insert: [['insCells', ['sx:insertRows', 'sx:insertRowsBelow', 'sx:insertColumns', 'sx:insertColumnsRight', 'sx:insertCellsDown', 'sx:insertCellsRight', 'sx:deleteCellsUp', 'sx:deleteCellsLeft', 'sx:deleteRows', 'sx:deleteColumns']], ['insObjects', ['sx:insertPicture', 'sx:shapeMenu', 'sx:insertTextBox', 'sx:insertDiagram', 'sx:insertIcon', 'sx:insertModel3d', 'sx:insertScreenshot', 'sx:insertArtText', 'sx:insertSignature', 'sx:insertObjectFile']], ['insSpark', ['sx:sparkLine', 'sx:sparkColumn', 'sx:sparkWinLoss', 'sx:sparkClear']], ['insCharts', ['sx:insertSheetChart', 'sx:pivotChart', 'sx:map3d']], ['insFilters', ['sx:insertSlicer', 'sx:insertTimeline']], ['insControls', ['sx:controlMenu', 'sx:insertCheckbox', 'sx:removeCheckbox']], ['insText', ['sx:insertDate', 'sx:insertTime', 'sx:insertEquation', 'sx:insertSymbol']]],
  pageLayout: [['plOrient', ['sx:orientPortrait', 'sx:orientLandscape']], ['plMargins', ['sx:marginsNormal', 'sx:marginsWide', 'sx:marginsNarrow']], ['plPrintArea', ['sx:setPrintArea', 'sx:clearPrintArea', 'sx:printTitles', 'sx:headerFooter']], ['plBreaks', ['sx:insertPageBreak', 'sx:removePageBreak', 'sx:resetPageBreaks']], ['plPrint', ['sx:printGridlines', 'sx:printHeadings']], ['viewModes', ['sx:pageBreakPreview', 'sx:pageLayoutView', 'sx:normalView']], ['plTheme', ['sx:themes', 'sx:themeFonts', 'sx:sheetBackground', 'sx:deleteBackground']]],
  format: [['fmtFont', ['sx:bold', 'sx:italic', 'sx:underline', 'sx:doubleUnderline', 'sx:strike', 'sx:superscript', 'sx:subscript', 'sx:fontBigger', 'sx:fontSmaller']], ['fmtAlign', ['sx:alignLeft', 'sx:alignCenter', 'sx:alignRight', 'sx:alignJustify', 'sx:alignDistributed', 'sx:alignTop', 'sx:alignMiddle', 'sx:alignBottom', 'sx:indentMore', 'sx:indentLess', 'sx:wrapText', 'sx:shrinkToFit', 'sx:orientMenu']], ['fmtMerge', ['sx:mergeCenter', 'sx:mergeAcross', 'sx:mergeCells', 'sx:unmergeCells']], ['fmtNumber', ['sx:formatGeneral', 'sx:formatThousands', 'sx:formatCurrency', 'sx:formatPercent', 'sx:decimalMore', 'sx:decimalLess', 'sx:formatCustom']], ['fmtBorder', ['sx:borderAll', 'sx:borderOutline', 'sx:borderThickBottom', 'sx:borderNone']], ['fmtRows', ['sx:rowHeight', 'sx:autofitRows', 'sx:hideRows', 'sx:unhideRows']], ['fmtCols', ['sx:columnWidth', 'sx:autofit', 'sx:hideColumns', 'sx:unhideColumns']]],
  formulas: [['fxNames', ['sx:defineName', 'sx:createFromSelection', 'sx:nameManager']], ['fxAudit', ['sx:tracePrecedents', 'sx:traceDependents', 'sx:removeArrows', 'sx:showFormulas', 'sx:goToError', 'sx:evaluateFormula']], ['fxCalc', ['sx:calcAutomatic', 'sx:calcManual', 'sx:iterativeCalc', 'sx:calculateNow', 'sx:calculateSheet']]],
  data: [['dataSort', ['sx:sortAsc', 'sx:sortDesc', 'sx:sortCustom', 'sx:filter', 'sx:filterBySelection', 'sx:clearFilter', 'sx:advancedFilter', 'sx:showAllRows']], ['dataValid', ['sx:dataValidation', 'sx:clearValidation', 'sx:circleInvalid', 'sx:clearCircles']], ['dataTools', ['sx:removeDuplicates', 'sx:textToColumns', 'sx:flashFill', 'sx:trimSpaces', 'sx:upperCase', 'sx:lowerCase', 'sx:properCase']], ['dataOutline', ['sx:groupRows', 'sx:ungroupRows', 'sx:groupColumns', 'sx:ungroupColumns', 'sx:hideDetail', 'sx:showDetail', 'sx:clearOutline']], ['dataSummary', ['sx:subtotal', 'sx:consolidate', 'sx:pivotTable']], ['dataWhatIf', ['sx:goalSeek', 'sx:scenarioManager', 'sx:dataTable']], ['dataGet', ['sx:getDataMenu', 'sx:queriesPane', 'sx:refreshAll']], ['dataTypes', ['sx:typeStock', 'sx:typeCurrency', 'sx:typeGeo', 'sx:insertField', 'sx:refreshTypes']], ['dataModel', ['sx:dataModel', 'sx:modelPivot']], ['dataAnalyze', ['sx:solver', 'sx:dataAnalysis', 'sx:forecastSheet']], ['insFilters', ['sx:insertSlicer', 'sx:insertTimeline']], ['dataImport', ['importData', 'replaceData', 'pasteData']]],
  review: [['revProof', ['sx:spelling', 'sx:thesaurus', 'sx:workbookStats']], ['revNotes', ['sx:insertNote', 'sx:deleteNote', 'sx:prevNote', 'sx:nextNote', 'sx:showNotes']], ['revLinks', ['sx:insertLink', 'sx:openLink', 'sx:removeLink']], ['revProtect', ['sx:lockCells', 'sx:hideFormula', 'sx:protectSheet', 'sx:protectBook', 'sx:allowEditRanges', 'sx:unlockEditRange']], ['revComments', ['sx:newComment', 'sx:deleteComment', 'sx:resolveComment', 'sx:prevComment', 'sx:nextComment', 'sx:showComments', 'sx:notesToComments']], ['revChanges', ['sx:trackChanges', 'sx:acceptChanges', 'sx:compareSheets']], ['revShare', ['sx:checkAccessibility', 'sx:translate', 'sx:shareWorkbook']]],
};
function groupedMenu(name, list) {
  const groups = workbookMode() ? MENU_GROUPS[name] : null;
  if (!groups) return list;
  const out = [];
  const placed = new Set();
  for (const id of list) {
    const group = typeof id === 'string' ? groups.find(([, ids]) => ids.includes(id)) : null;
    if (!group) { out.push(id); continue; }
    const [key, ids] = group;
    if (placed.has(key)) continue;
    placed.add(key);
    const items = ids.filter((x) => list.includes(x) && commands[x]);
    if (items.length < 2) { out.push(...items); continue; }
    SUBMENUS[key] = { icon: commands[items[0]].icon ?? 'menu', items };
    out.push(sub(key));
  }
  return out;
}

function openMenubarMenu(name) {
  const element = root.querySelector(`[data-menu="${name}"]`);
  if (!element) return;
  showMenu(menuItems(groupedMenu(name, menusNow()[name])), anchorBelow(element), name);
}

function contextMenu(event, kind, payload = {}) {
  const point = event.screenPoint ?? toScreen(event.clientX, event.clientY);
  const anchor = { x: point.x + 1, y: point.y + 1, flipY: point.y };
  const doc = activeDoc();
  if (kind === 'chart') {
    const part = payload.part ?? 'plot';
    const o = doc?.chart.options ?? {};
    const panel = (tab) => () => { setInspectorTab(tab); if (!state.settings.showRightPanel) updateSettings({ showRightPanel: true }); };
    const toggleOpt = (key, on) => setOption(key, !on);
    const custom = (id, label, glyph, extra = {}) => ({ id: `custom:${id}`, label, icon: glyph, ...extra });
    // The part's own commands first …
    let own = [];
    if (part === 'legend') {
      own = [
        ...(payload.series != null ? [custom('hide', t('context.hideSeries'), 'deselect'), custom('series', t('context.seriesColor'), 'fillColor'), { separator: true }] : []),
        ...menuItems([sub('legend')]),
        custom('legendBox', t('inspector.legendBox'), 'stop', { checked: Boolean(o.legendBox) }),
        custom('legendStyle', t('context.legendSettings'), 'legendIcon'),
      ];
    } else if (part === 'axisTitle') {
      own = [custom('editAxis', t('context.editAxisTitle'), 'edit'), custom('hideAxisTitles', t('inspector.showAxisTitles'), 'axisIcon', { checked: o.showAxisTitles !== false }), custom('axisSettings', t('context.axisSettings'), 'gear')];
    } else if (part === 'axis') {
      own = [custom('axisSettings', t('context.axisSettings'), 'axisIcon'), ...menuItems(['toggleGrid']), custom('xLabels', t('inspector.showXLabels'), 'axisIcon', { checked: o.showXLabels !== false }), custom('yLabels', t('inspector.showYLabels'), 'axisIcon', { checked: o.showYLabels !== false })];
    } else if (part === 'title') {
      own = [...menuItems(['editTitle']), custom('titleStyle', t('context.titleSettings'), 'chartTitle')];
    } else if (part === 'mark' && payload.series != null) {
      own = [custom('hide', t('context.hideSeries'), 'deselect'), custom('series', t('context.seriesColor'), 'fillColor'), custom('mix', t('context.drawSeriesAs'), 'chartCombo'), ...menuItems(['toggleLabels', 'toggleTrend'])];
    } else {
      own = menuItems(['editTitle', 'toggleLabels', sub('legend'), 'toggleGrid', 'toggleTrend', '-', sub('chartThemes'), sub('palettes'), sub('chartBackground'), 'resetStyle', '-', 'prevType', 'nextType']);
    }
    // … then always what can be done with the picture: copy, export, print.
    const items = [...own, { separator: true }, ...menuItems(['copyImage', 'copySvg', 'exportChart', sub('exportAs'), 'print'])];
    const handlers = {
      'custom:hide': () => { const hidden = new Set(doc.chart.options.hidden.map(Number)); hidden.add(payload.series); setOption('hidden', [...hidden]); },
      'custom:series': panel('series'),
      'custom:mix': panel('series'),
      'custom:legendBox': () => toggleOpt('legendBox', o.legendBox),
      'custom:legendStyle': panel('style'),
      'custom:titleStyle': panel('style'),
      'custom:editAxis': () => editText('axis', payload.axis),
      'custom:hideAxisTitles': () => toggleOpt('showAxisTitles', o.showAxisTitles !== false),
      'custom:axisSettings': panel('axes'),
      'custom:xLabels': () => toggleOpt('showXLabels', o.showXLabels !== false),
      'custom:yLabels': () => toggleOpt('showYLabels', o.showYLabels !== false),
    };
    const titles = { legend: t('inspector.legend'), axisTitle: t('context.axisTitle'), axis: t('context.axis'), title: t('inspector.title'), mark: doc?.chart.mapping?.values?.length ? t('context.series') : null };
    return showMenu(items, anchor, 'context', { handlers, owner: event.owner, header: { icon: chartType(doc?.chart.type).icon, title: (part !== 'plot' && titles[part]) || doc?.chart.title || chartName(doc?.chart.type, lang()) } });
  }
  if (kind === 'grid') {
    const c = payload.col;
    const name = doc?.table.columns[c]?.name ?? '';
    const roleItems = doc ? [
      { id: 'custom:asCategory', label: t('context.useAsCategory', { name }), icon: 'typeText' },
      { id: 'custom:asSeries', label: t(doc.chart.mapping.values?.includes(c) ? 'context.removeSeries' : 'context.addSeries', { name }), icon: 'seriesIcon', disabled: doc.table.columns[c]?.type !== 'number' },
      { separator: true },
    ] : [];
    const handlers = {
      'custom:asCategory': () => setMapping({ category: c }),
      'custom:asSeries': () => { const values = new Set(doc.chart.mapping.values ?? []); if (values.has(c)) values.delete(c); else values.add(c); setMapping({ values: [...values].sort((a, b) => a - b) }); },
    };
    return showMenu([...roleItems, ...menuItems(['chartFromSelection', 'newChartFromSelection', 'clearDataRange', '-', 'copyCells', 'pasteCells', 'clearCells', '-', 'addRow', 'addColumn', 'deleteRows', 'deleteColumns', '-', 'renameColumn', sub('columnType'), 'sortAsc', 'sortDesc', '-', 'transpose', 'dataStats', '-', sub('exportData'), 'exportChart', 'print'])], anchor, 'context', { handlers, header: { icon: 'dataGrid', title: payload.header ? name : `${columnLetter(c ?? 0)}${(payload.row ?? 0) + 1}` } });
  }
  if (kind === 'field') {
    // A text field: cut, copy, paste, delete, select all.
    const field = payload.field;
    const handlers = {};
    const items = fieldItems(field).map((item) => {
      if (!item) return { separator: true };
      handlers[`custom:${item[0]}`] = () => editField(field, item[0]);
      return { id: `custom:${item[0]}`, label: t(item[1]), icon: item[2], disabled: !item[3] };
    });
    return showMenu(items, anchor, 'context', { handlers, header: { icon: 'edit', title: t('context.textField') } });
  }
  const panels = ['leftPanel', 'bottomPanel', 'rightPanel', 'statusBar'];
  if (kind === 'toolbar') {
    // The button pressed first, then the window's panels.
    const id = payload.id && commands[payload.id] && !/^(themeSplit|themeMenu)$/.test(payload.id) ? payload.id : null;
    return showMenu(menuItems([...(id ? [id, '-'] : []), ...panels, '-', sub('appearance'), 'settings']), anchor, 'context', { header: { icon: 'menu', title: t('context.toolbar') } });
  }
  if (kind === 'status') return showMenu(menuItems(['statusBar', '-', 'zoomIn', 'zoomOut', 'zoomFit', '-', 'language', sub('appearance'), 'settings']), anchor, 'context', { header: { icon: 'statusBar', title: t('action.statusBar') } });
  if (kind === 'tabs') return showMenu(menuItems(['newBlank', 'newChart', 'open', '-', 'closeAll']), anchor, 'context', { header: { icon: 'closeTab', title: t('context.tabs') } });
  if (kind === 'chrome') return showMenu(menuItems([...panels, '-', 'workbook', '-', sub('appearance'), 'language', 'settings', '-', 'about']), anchor, 'context', { header: { icon: 'chartColumn', title: 'MyOfficeWorks' } });
  if (kind === 'type') {
    const type = chartType(payload.id);
    const handlers = { 'custom:use': () => setChartType(type.id), 'custom:new': () => newChart(type.id) };
    return showMenu([{ id: 'custom:use', label: t('context.useType'), icon: type.icon, disabled: !doc }, { id: 'custom:new', label: t('context.newOfType'), icon: 'newChart' }], anchor, 'context', { handlers, owner: event.owner, header: { icon: type.icon, title: type[lang()] } });
  }
  if (kind === 'tab') {
    const target = state.docs.find((d) => d.id === payload.id);
    if (target && target !== activeDoc()) activate(target.id);
    const handlers = { 'custom:close': () => closeDoc(target), 'custom:others': async () => { for (const d of state.docs.filter((x) => x !== target)) if (!(await closeDoc(d))) return; } };
    return showMenu([{ id: 'custom:close', label: t('action.closeTab'), icon: 'closeTab' }, { id: 'custom:others', label: t('tabs.closeOthers'), icon: 'closeAll', disabled: state.docs.length < 2 }, { separator: true }, ...menuItems(['save', 'saveAs', 'duplicateChart', 'exportChart', 'print'])], anchor, 'context', { handlers, header: { icon: 'fileChart', title: target?.name ?? '' } });
  }
  if (kind === 'start-sample') {
    const sample = SAMPLES.find((s) => s.id === payload.id);
    if (!sample) return undefined;
    const handlers = { 'custom:open': () => openSample(sample.id), 'custom:copyName': () => copyText(`${sample.id}.mychart`, t('context.fileName')) };
    return showMenu([
      { id: 'custom:open', label: t('context.openSample'), icon: 'folderOpen' },
      { id: 'custom:copyName', label: t('context.copyFileName'), icon: 'copy' },
      { separator: true },
      ...menuItems(['open', sub('sampleList')]),
    ], anchor, 'context', { handlers, header: { icon: sample.icon, title: sample[lang()]?.[0] ?? sample.id } });
  }
  if (kind === 'start-recent') {
    const { path, folder } = payload;
    const handlers = {
      'custom:open': () => (folder ? openWithDialog(path) : openRecent(path)),
      'custom:copy': () => copyText(path, t('context.path')),
      'custom:remove': () => onStartAction({ dataset: { start: folder ? 'remove-folder' : 'remove-recent', value: path } }),
    };
    return showMenu([
      { id: 'custom:open', label: t(folder ? 'context.openInFolder' : 'context.openFile'), icon: folder ? 'folder' : 'folderOpen' },
      { id: 'custom:copy', label: t('context.copyPath'), icon: 'copy' },
      { separator: true },
      { id: 'custom:remove', label: t(folder ? 'recent.removeFolder' : 'recent.remove'), icon: 'close' },
    ], anchor, 'context', { handlers, header: { icon: folder ? 'recentFolder' : 'recent', title: baseName(path) || path } });
  }
  if (kind === 'start') {
    const handlers = {
      'custom:arrange': () => startCards?.arrange(),
      'custom:startSettings': () => suite.openCommonSettings(),
      'custom:shuffle': () => shuffleBackground(),
      'custom:theme': () => suite.openCommonSettings(),
    };
    return showMenu([
      ...menuItems(['newChart', 'open', 'importData', 'pasteData']),
      { separator: true },
      { id: 'custom:arrange', label: t('start.arrange'), icon: 'launcher' },
      { id: 'custom:shuffle', label: t('context.shuffleBackground'), icon: 'sparkles' },
      { id: 'custom:theme', label: t('start.themeSettings'), icon: 'palette' },
      { id: 'custom:startSettings', label: t('start.settings'), icon: 'gear' },
      { separator: true },
      ...menuItems(['tutorial', 'about']),
    ], anchor, 'context', { handlers, header: { icon: 'home', title: t('menu.home') } });
  }
  return undefined;
}

// ───────────────────────── document windows (user's guide, tutorial document)

async function openDocWindow(kind) {
  const info = DOC_KINDS[kind];
  if (!info) return undefined;
  popups.hideMenu();
  const url = `${location.pathname}?viewer=${kind}&lang=${getLanguage() === 'en' ? 'en' : 'ko'}`;
  if (popups.inline || !desktop) {
    const opened = globalThis.open(url, `mychartmaster-${docLabel(kind)}`);
    opened?.focus?.();
    return undefined;
  }
  const dark = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme).dark;
  try {
    await native.invoke('open_doc_window', { kind, title: docWindowTitle(t(info.title)), width: info.width, height: info.height, dark });
  } catch (error) {
    showError('error.docWindow', error);
  }
  return undefined;
}

// ───────────────────────── drag & drop of files

async function handleDroppedPaths(paths) {
  for (const path of paths) {
    const ext = (/\.([^.\\/]+)$/.exec(path)?.[1] ?? '').toLowerCase();
    if (IMPORT_EXTENSIONS.includes(ext)) await openPath(path);
    else notify('error', t('notice.unsupportedDrop', { name: baseName(path) }));
  }
}

/** Files dropped on another window of the program (their contents read there): [{ name, bytes }]. */
async function handleDroppedBytes(files) {
  for (const file of files) {
    const name = String(file?.name ?? 'data');
    const ext = (/\.([^.\\/]+)$/.exec(name)?.[1] ?? '').toLowerCase();
    if (ext && !IMPORT_EXTENSIONS.includes(ext) && ext !== 'mychart') { notify('error', t('notice.unsupportedDrop', { name })); continue; }
    try {
      await openBytes(name, file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes ?? []));
    } catch (error) {
      showError('error.drop', error, name);
    }
  }
}

async function handleDroppedFiles(files) {
  for (const file of files) {
    try {
      await openBytes(file.name, new Uint8Array(await file.arrayBuffer()));
    } catch (error) {
      showError('error.drop', error, file.name);
    }
  }
}

function setDropActive(active) {
  const overlay = root.querySelector('.drop-overlay');
  overlay.classList.toggle('visible', active);
  overlay.querySelector('span').textContent = t('drop.hint');
}

// ───────────────────────── the data window (sheet.js)

/**
 * The detached data editor: a window of its own that edits the active chart's table like a spreadsheet. This
 * window keeps the data (and the undo history); the data window gets the table and sends back every change.
 * Desktop: an OS window "doc-sheet" and Tauri events; web (and the tutorial's frames): a browser window and a
 * BroadcastChannel named for this main window.
 */
const sheetLink = { open: false, sent: null, channel: Math.random().toString(36).slice(2, 10), bc: null };
const sheetByTauri = () => desktop && !popups.inline;

function sheetPost(message) {
  if (sheetByTauri()) return native.emitTo('doc-sheet', 'sheet-to-window', message).catch(() => {});
  sheetLink.bc?.postMessage(message);
  return Promise.resolve();
}

const sheetDocs = () => state.docs.map((d) => ({ id: d.id, name: d.name, dirty: d.dirty }));

/**
 * The sheet embedded in the data panel (?viewer=sheet&embed=1, an iframe of the chart view): it talks over its own
 * BroadcastChannel, on the desktop too. It shows the data while the data window is not open.
 */
const embedLink = { ready: false, sent: null, channel: `e${Math.random().toString(36).slice(2, 10)}`, bc: null, selection: null };
const embedShown = () => sheetMode() && !sheetLink.open && Boolean(state.view?.sheetFrame) && !state.showStart;
function embedPost(message) {
  embedLink.bc?.postMessage(message);
}
/** The address the chart view loads into its data panel's frame. */
function embedUrl() {
  if (!embedLink.bc && typeof BroadcastChannel === 'function') {
    embedLink.bc = new BroadcastChannel(`mychartmaster-sheet-${embedLink.channel}`);
    embedLink.bc.onmessage = (event) => onEmbedMessage(event.data);
  }
  embedLink.ready = false;
  embedLink.sent = null;
  return `${location.pathname}?viewer=sheet&embed=1&ch=${embedLink.channel}`;
}

function onEmbedMessage(m) {
  if (!m || typeof m !== 'object') return;
  switch (m.type) {
    case 'hello':
      embedLink.ready = true;
      embedLink.sent = null;
      syncSheet();
      if (workbookMode()) embedPost({ type: 'ui-hello' });
      if (embedLink.gap != null) embedPost({ type: 'bottom-gap', px: embedLink.gap });
      return;
    case 'selection': {
      // The main window's row and column commands (and the data window, when it opens) act on it.
      embedLink.selection = { active: m.active, box: m.box };
      const grid = state.view?.grid;
      const doc = activeDoc();
      if (!grid || !doc || m.id !== doc.id || !m.active || !m.box) return;
      const row = (r) => Math.max(0, Math.min(doc.table.rows.length, r - 1));
      const col = (c) => Math.max(0, Math.min(Math.max(0, doc.table.columns.length - 1), c));
      grid.active = { row: row(m.active.r), col: col(m.active.c) };
      const far = { row: m.active.r === m.box.r0 ? row(m.box.r1) : row(m.box.r0), col: m.active.c === m.box.c0 ? col(m.box.c1) : col(m.box.c0) };
      grid.anchor = far.row === grid.active.row && far.col === grid.active.col ? null : far;
      doc.selection.row = grid.active.row;
      doc.selection.col = grid.active.col;
      renderToolbarState();
      return;
    }
    case 'detach':
      embedLink.selection = { active: m.active, box: m.box };
      openSheetWindow({ fromEmbed: true });
      return;
    case 'closed':
    case 'dock':
      return;
    default:
      onSheetMessage(m, embedLink);
  }
}

/**
 * The data editor at the bottom of the chart window: the same sheet page in a frame of that window, on its own
 * BroadcastChannel. It edits the active chart's data like the main window's sheet; both are kept in step.
 */
const chartSheetLink = { ready: false, sent: null, channel: `w${Math.random().toString(36).slice(2, 10)}`, bc: null, selection: null };
function chartSheetPost(message) {
  chartSheetLink.bc?.postMessage(message);
}
function chartSheetUrl() {
  if (!chartSheetLink.bc && typeof BroadcastChannel === 'function') {
    chartSheetLink.bc = new BroadcastChannel(`mychartmaster-sheet-${chartSheetLink.channel}`);
    chartSheetLink.bc.onmessage = (event) => onChartSheetMessage(event.data);
  }
  return `${location.pathname}?viewer=sheet&embed=1&host=chart&ch=${chartSheetLink.channel}`;
}
function onChartSheetMessage(m) {
  if (!m || typeof m !== 'object') return;
  switch (m.type) {
    case 'hello':
      chartSheetLink.ready = true;
      chartSheetLink.sent = null;
      syncSheet();
      return;
    case 'selection':
      chartSheetLink.selection = { active: m.active, box: m.box };
      return;
    case 'detach':
      openSheetWindow();
      return;
    // The main window's own layout is not the chart window sheet's to change.
    case 'closed':
    case 'dock':
    case 'sheet-ui':
    case 'sheet-frame':
    case 'settings':
      return;
    case 'chart-window':
      onSheetMessage({ ...m, window: true }, chartSheetLink);
      return;
    default:
      onSheetMessage(m, chartSheetLink);
  }
}

/** Sends the active chart's data to the data window — or to the embedded sheet — when it changed (force: always). */
function syncSheet(force = false) {
  if (sheetLink.open) syncLink(sheetLink, sheetPost, force);
  else if (embedLink.ready && embedShown()) syncLink(embedLink, embedPost, force);
  if (chartLink.open && chartSheetLink.ready) syncLink(chartSheetLink, chartSheetPost, force);
}

function syncLink(link, post, force) {
  const doc = activeDoc();
  const s = link.sent;
  if (!doc) {
    if (force || s?.id !== null) { link.sent = { id: null }; post({ type: 'none' }); }
    return;
  }
  const shareFile = doc.path ? doc.path.split(/[\\/]/).pop() : doc.handle?.name ?? null;
  const names = `${state.docs.map((d) => `${d.id}:${d.name}:${d.dirty ? 1 : 0}`).join('|')}#${doc.activePage}:${JSON.stringify(doc.sheetTabs())}#${shareFile ?? ''}`;
  const same = !force && s && s.id === doc.id && s.table === doc.table && s.sheet === doc.sheet && s.book === doc.book;
  if (same && s.names === names && s.undo === doc.canUndo() && s.redo === doc.canRedo()) return;
  link.sent = { id: doc.id, table: doc.table, sheet: doc.sheet, book: doc.book, names, undo: doc.canUndo(), redo: doc.canRedo() };
  const common = { name: doc.name, docs: sheetDocs(), canUndo: doc.canUndo(), canRedo: doc.canRedo(), sheets: doc.sheetTabs(), shareFile };
  if (same) post({ type: 'state', ...common });
  else post({ type: 'doc', id: doc.id, page: doc.activePage, title: doc.chart.title, table: doc.table, sheet: doc.sheet, book: doc.pages.length > 1 ? doc.otherSheets() : null, tables: doc.allTables(), workbook: doc.book, path: doc.path ?? null, macroOpened: Boolean(doc.macroOpened), ...common });
}

/** The selection of the main window's grid (a chart mark picked, a row added …) shown in the embedded sheet too. */
function selectInEmbed(cell) {
  if (!embedShown() || !embedLink.ready) return;
  const doc = activeDoc();
  const grid = state.view?.grid;
  if (!doc || !grid) return;
  const s = grid.selection();
  syncSheet();
  embedPost({ type: 'select', id: doc.id, focus: false, active: { r: grid.active.row + 1, c: grid.active.col }, box: { r0: s.r0 + 1, r1: s.r1 + 1, c0: s.c0, c1: s.c1 } });
  void cell;
}

/** The grid's selection in sheet rows (row 0 is the names row), for the data window to start from. */
function gridSelectionForSheet() {
  if (sheetMode() && embedLink.selection?.active) return { active: embedLink.selection.active, box: embedLink.selection.box };
  const grid = state.view?.grid;
  if (!grid) return null;
  const s = grid.selection();
  return { active: { r: grid.active.row + 1, c: grid.active.col }, box: { r0: s.r0 + 1, r1: s.r1 + 1, c0: s.c0, c1: s.c1 } };
}

/** The data window's selection back in the grid (after docking). */
function selectInGrid(selection) {
  const grid = state.view?.grid;
  const doc = activeDoc();
  if (!grid || !doc || !selection?.active) return;
  const row = (r) => Math.max(0, Math.min(doc.table.rows.length, r - 1));
  const col = (c) => Math.max(0, Math.min(doc.table.columns.length - 1, c));
  const b = selection.box ?? { r0: selection.active.r, r1: selection.active.r, c0: selection.active.c, c1: selection.active.c };
  grid.setActive(row(selection.active.r), col(selection.active.c));
  if (b.r0 !== b.r1 || b.c0 !== b.c1) {
    const far = { row: selection.active.r === b.r0 ? row(b.r1) : row(b.r0), col: selection.active.c === b.c0 ? col(b.c1) : col(b.c0) };
    grid.anchor = far;
    grid.drawRows(true);
  }
}

/**
 * Opens the data window on the work in progress: the active chart, the cells selected in the grid, and a cell being
 * typed in is kept first. With no chart open (or only the start page showing none), a new blank chart is made.
 */
async function openSheetWindow() {
  popups.hideMenu();
  state.view?.grid.commit();
  if (embedShown()) embedPost({ type: 'commit' });
  if (!activeDoc()) newChart('column', { blank: true });
  else if (state.showStart) activate(activeDoc().id);
  const doc = activeDoc();
  if (!doc) return;
  sheetLink.selection = gridSelectionForSheet();
  if (sheetByTauri()) {
    const dark = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme).dark;
    try {
      await native.invoke('open_doc_window', { kind: 'sheet', title: `${t('sheet.title')} — MyOfficeWorks`, width: 1500, height: 820, dark });
    } catch (error) {
      showError('error.docWindow', error);
      return;
    }
  } else if (popups.inline) {
    // The tutorial: the editor shows as a frame in the main window, so a screen recording shows it.
    sheetLink.bc ??= new BroadcastChannel(`mychartmaster-sheet-${sheetLink.channel}`);
    sheetLink.bc.onmessage = (event) => onSheetMessage(event.data);
    if (!document.querySelector('.web-sheet')) {
      const frame = document.createElement('div');
      frame.className = 'web-sheet';
      frame.innerHTML = `<iframe aria-label="${escapeHtml(t('sheet.title'))}" src="${location.pathname}?viewer=sheet&ch=${sheetLink.channel}"></iframe>`;
      document.body.append(frame);
    }
  } else {
    sheetLink.bc ??= new BroadcastChannel(`mychartmaster-sheet-${sheetLink.channel}`);
    sheetLink.bc.onmessage = (event) => onSheetMessage(event.data);
    const w = globalThis.open(`${location.pathname}?viewer=sheet&ch=${sheetLink.channel}`, `mychartmaster-sheet-${sheetLink.channel}`, 'popup,width=1500,height=820');
    w?.focus?.();
  }
  // The grid panel shows at once that the data is edited elsewhere; the window says hello when it is up.
  if (!sheetLink.open) { sheetLink.open = true; sheetLink.sent = null; state.view?.refresh(); renderToolbarState(); }
  syncSheet(true);
  sendSelection();
}

/** The window is (back) on the active chart: it gets the grid's selection once. */
function sendSelection() {
  if (!sheetLink.selection || !activeDoc()) return;
  sheetPost({ type: 'select', id: activeDoc().id, ...sheetLink.selection });
}

/**
 * The data comes back into the main window's data panel (the editor window was closed or docked): the panel is
 * shown even when it was folded or the layout was chart-only, and the grid carries on from the editor's selection.
 */
function returnDataToGrid(selection = null) {
  document.querySelector('.web-sheet')?.remove();
  sheetLink.open = false;
  sheetLink.sent = null;
  sheetLink.selection = null;
  const patch = {};
  if (!state.settings.showBottomPanel) patch.showBottomPanel = true;
  if (state.settings.paneLayout === 'chart-only') patch.paneLayout = 'grid-bottom';
  if (Object.keys(patch).length) updateSettings(patch);
  if (activeDoc() && state.showStart) activate(activeDoc().id);
  state.view?.refresh();
  if (selection && selection.id === state.active) selectInGrid(selection);
  renderToolbarState();
  // The embedded sheet carries on from the window's selection (it shows the data again, sent anew).
  if (embedShown()) {
    embedLink.sent = null;
    syncSheet(true);
    if (selection?.active && selection.id === state.active) { embedLink.selection = { active: selection.active, box: selection.box }; embedPost({ type: 'select', id: selection.id, active: selection.active, box: selection.box }); }
    else embedPost({ type: 'focus' });
    return;
  }
  state.view?.grid.focus();
}

/** Brings the data back into the main window: the data window closes. */
function closeSheetWindow() {
  if (!sheetLink.open) return;
  sheetPost({ type: 'close' });
  returnDataToGrid();
}

// ───────────────────────── the chart window (chartwin.js)

/**
 * The chart in a window of its own (desktop: OS window "doc-chart"; web: a browser window, or a frame of the page
 * while popups are frames). It shows the active chart; whatever is done there comes back here as a view or panel
 * callback ('call') or a command ('run') and is carried out on the active chart, so both windows share one undo.
 */
const chartLink = { open: false, channel: `c${Math.random().toString(36).slice(2, 10)}`, bc: null, sentTable: null, sentId: null, timer: 0 };
const chartByTauri = () => desktop && !popups.inline;
function chartPost(message) {
  if (chartByTauri()) return native.emitTo('doc-chart', 'chart-to-window', message).catch(() => {});
  chartLink.bc?.postMessage(message);
  return Promise.resolve();
}
// What the window's toolbar and the chart view's bar show (tips, states).
const CHART_WINDOW_COMMANDS = ['undo', 'redo', 'prevType', 'nextType', 'editTitle', 'toggleLabels', 'cycleLegend', 'toggleGrid', 'toggleTrend', 'paletteMenu', 'resetStyle', 'duplicateChart',
  'copyImage', 'copySvg', 'exportChart', 'print', 'save', 'zoomIn', 'zoomOut', 'zoomFit', 'attachChart', 'detachChart'];
// The settings the window needs to draw like the main window.
const CHART_WINDOW_SETTINGS = ['language', 'theme', 'customTheme', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'zoom', 'textZoom', 'animateCharts', 'showTooltips', 'leftWidth', 'rightWidth', 'rowHeight'];

function scheduleChartSync() {
  if (!chartLink.open || chartLink.timer) return;
  chartLink.timer = setTimeout(() => { chartLink.timer = 0; syncChart(); }, 0);
}

/** The active chart to the window; the table only when it changed (it can be large). */
function syncChart(full = false) {
  if (!chartLink.open) return;
  const doc = state.showStart ? null : activeDoc();
  const message = {
    type: 'doc',
    full,
    tab: state.inspectorTab,
    sheetUrl: chartSheetUrl(),
    settings: Object.fromEntries(CHART_WINDOW_SETTINGS.map((k) => [k, state.settings[k]])),
    tips: Object.fromEntries(CHART_WINDOW_COMMANDS.map((id) => [id, commandTip(id)])),
    enabled: Object.fromEntries(CHART_WINDOW_COMMANDS.map((id) => [id, commandEnabled(id)])),
    checked: Object.fromEntries(CHART_WINDOW_COMMANDS.map((id) => [id, Boolean(commands[id]?.checked?.())])),
    doc: null,
  };
  if (doc) {
    const sendTable = full || chartLink.sentTable !== doc.table || chartLink.sentId !== doc.id;
    message.doc = { id: doc.id, name: doc.name, dirty: doc.dirty, chart: doc.chart, selection: { ...doc.selection }, ...(sendTable ? { table: doc.table } : {}) };
    chartLink.sentTable = doc.table;
    chartLink.sentId = doc.id;
  } else { chartLink.sentTable = null; chartLink.sentId = null; }
  chartPost(JSON.parse(JSON.stringify(message)));
}

/** Opens the chart window on the active chart (a new chart when none is open). */
async function openChartWindow() {
  popups.hideMenu();
  if (!activeDoc()) newChart('column');
  else if (state.showStart) activate(activeDoc().id);
  if (!activeDoc()) return;
  if (chartByTauri()) {
    const dark = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme).dark;
    try {
      await native.invoke('open_doc_window', { kind: 'chart', title: `${t('chartwin.title')} — MyOfficeWorks`, width: 1280, height: 820, dark });
    } catch (error) {
      showError('error.docWindow', error);
      return;
    }
  } else {
    chartLink.bc ??= new BroadcastChannel(`mychartmaster-chart-${chartLink.channel}`);
    chartLink.bc.onmessage = (event) => onChartMessage(event.data);
    const url = `${location.pathname}?viewer=chart&ch=${chartLink.channel}`;
    if (popups.inline) {
      // The tutorial and the tests: the window shows as a frame of the page.
      if (!document.querySelector('.web-chart')) {
        const frame = document.createElement('div');
        frame.className = 'web-chart';
        frame.innerHTML = `<iframe aria-label="${escapeHtml(t('chartwin.title'))}" src="${url}"></iframe>`;
        document.body.append(frame);
      }
    } else {
      const w = globalThis.open(url, `mychartmaster-chart-${chartLink.channel}`, 'popup,width=1280,height=820');
      w?.focus?.();
    }
  }
  // The main window gives the chart's room to the data at once; the window says hello when it is up.
  if (!chartLink.open) { chartLink.open = true; state.view?.refresh(); renderToolbarState(); }
  syncChart(true);
}

/** The chart comes back into the main window. */
function returnChartToView() {
  document.querySelector('.web-chart')?.remove();
  chartLink.lastUsed = false;
  chartSheetLink.ready = false;
  chartSheetLink.sent = null;
  if (!chartLink.open) return;
  chartLink.open = false;
  chartLink.sentTable = null;
  chartLink.sentId = null;
  if (state.view) { state.view.animateNext = true; state.view.refresh(); }
  renderToolbarState();
}

function closeChartWindow() {
  if (!chartLink.open) return;
  chartPost({ type: 'close' });
  returnChartToView();
}

// What the window may call: the chart view's and the properties panel's callbacks (see viewApi).
const CHART_WINDOW_CALLS = {
  view: ['onType', 'onLegend', 'onMark', 'onEditText', 'onPick', 'onLegendMove', 'onZoom'],
  inspector: ['onTab', 'onType', 'onOption', 'onCannotMix', 'onLegendMove', 'onChart', 'onMapping', 'onRename', 'onChartTheme', 'onPick', 'onPointStyle', 'onCustomTheme'],
};

// Popups follow the window in use: the chart window when it was used last (desktop OS windows only).
popups.ownerOf = () => (chartByTauri() && chartLink.open && chartLink.lastUsed ? 'doc-chart' : null);

function onChartMessage(m) {
  if (!m || typeof m !== 'object') return;
  switch (m.type) {
    case 'paste-text':
      pasteTextIn(String(m.text ?? ''));
      return;
    case 'drop-paths':
      handleDroppedPaths(Array.isArray(m.paths) ? m.paths.map(String) : []);
      return;
    case 'drop-files':
      handleDroppedBytes(Array.isArray(m.files) ? m.files : []);
      return;
    case 'hello':
      if (!chartLink.open) { chartLink.open = true; state.view?.refresh(); renderToolbarState(); }
      syncChart(true);
      return;
    case 'focus':
      // The chart window is the one in use: dialogs and menus of its commands open over it, not over this window.
      chartLink.lastUsed = true;
      return;
    case 'closed':
    case 'dock':
      returnChartToView();
      return;
    case 'call': {
      if (!CHART_WINDOW_CALLS[m.scope]?.includes(m.name) || !activeDoc()) return;
      if (state.showStart) activate(activeDoc().id);
      const target = m.scope === 'inspector' ? viewApi.inspector : viewApi;
      target[m.name](...(Array.isArray(m.args) ? m.args : []));
      scheduleChartSync();
      return;
    }
    case 'context': {
      // A right-click in the chart window: its menu, shown at the pointer (an OS window on the desktop; in a page frame, over it).
      if (!['chart', 'type'].includes(m.kind) || !activeDoc()) return;
      if (state.showStart) activate(activeDoc().id);
      const frame = document.querySelector('.web-chart iframe');
      const x = Number(m.client?.x) || 0;
      const y = Number(m.client?.y) || 0;
      let screenPoint;
      if (frame) { const r = frame.getBoundingClientRect(); screenPoint = toScreen(r.left + x, r.top + y); }
      else if (!popups.useFrames) screenPoint = { x: Number(m.screen?.x) || 0, y: Number(m.screen?.y) || 0 };
      else screenPoint = toScreen(Math.min(x, window.innerWidth - 40), Math.min(y, window.innerHeight - 40));
      contextMenu({ screenPoint, clientX: 0, clientY: 0, owner: chartByTauri() ? 'doc-chart' : null }, m.kind, m.payload && typeof m.payload === 'object' ? m.payload : {});
      return;
    }
    case 'run':
      if (!commands[m.id] || !commandEnabled(m.id)) return;
      if (m.id === 'attachChart' || m.id === 'detachChart') { closeChartWindow(); return; }
      run(m.id);
      scheduleChartSync();
      return;
    default:
  }
}

/** Shows the chart of the data editor layout: in the chart window (when open or asked for) or the bottom panel. */
function showChartOf(inWindow) {
  if (!state.settings.showBottomPanel) updateSettings({ showBottomPanel: true });
  if (inWindow || chartLink.open) openChartWindow();
}

function sheetDoc(id) {
  return state.docs.find((d) => d.id === id) ?? null;
}

/** A table that came in a message, made safe (any shape) and typed. */
function messageTable(raw) {
  const columns = Array.isArray(raw?.columns) ? raw.columns.map((c, i) => ({ name: String(c?.name ?? columnLetter(i)) })) : [{ name: 'A' }];
  const rows = Array.isArray(raw?.rows) ? raw.rows.map((r) => (Array.isArray(r) ? r : [])) : [];
  const table = createTable(columns.map((c) => c.name), rows);
  return table;
}

/** The settings the data editor may change (its panels). */
const SHEET_SETTING_KEYS = ['sheetLeftPanel', 'sheetRightPanel', 'sheetLeftWidth', 'sheetRightWidth'];

function onSheetMessage(m, link = sheetLink) {
  if (!m || typeof m !== 'object') return;
  switch (m.type) {
    case 'hello':
      if (!sheetLink.open) { sheetLink.open = true; state.view?.refresh(); renderToolbarState(); }
      syncSheet(true);
      sendSelection();
      return;
    case 'closed':
    case 'dock':
      // Closing or docking the editor: the data goes back into the main window's data panel.
      if (!sheetLink.open) return;
      if (m.type === 'dock') sheetPost({ type: 'close' });
      returnDataToGrid(m);
      return;
    case 'edit': {
      const doc = sheetDoc(m.id);
      if (!doc) return;
      // An edit made on a sheet that is no longer the one shown (the tab changed meanwhile) is not put on another.
      if (m.page != null && m.page !== doc.activePage) { syncSheet(true); return; }
      doc.setTable(messageTable(m.table), { sheet: m.sheet ?? null });
      if (m.workbook !== undefined) doc.book = cleanBook(m.workbook);
      // The data window has this state already: only the undo buttons and tabs are sent back.
      if (link.sent?.id === doc.id) link.sent = { ...link.sent, table: doc.table, sheet: doc.sheet, book: doc.book };
      if (doc.id === state.active && !state.showStart) refreshView({}); else { renderTabs(); syncSheet(); }
      return;
    }
    case 'undo':
    case 'redo': {
      const doc = sheetDoc(m.id);
      if (!doc) return;
      if (doc[m.type]()) notify('info', t(m.type === 'undo' ? 'notice.undone' : 'notice.redone'));
      if (doc.id === state.active && !state.showStart) refreshView({}); else renderTabs();
      syncSheet(true);
      return;
    }
    case 'activate':
      if (sheetDoc(m.id)) activate(m.id);
      return;
    case 'drop-paths':
      handleDroppedPaths(Array.isArray(m.paths) ? m.paths.map(String) : []);
      return;
    case 'drop-files':
      handleDroppedBytes(Array.isArray(m.files) ? m.files : []);
      return;
    case 'sheet': {
      // The sheet tabs of the data window (and the keys Ctrl+PageUp / PageDown in the embedded sheet).
      const doc = sheetDoc(m.id);
      if (!doc) return;
      if (doc.id !== state.active) activate(doc.id);
      const i = m.index ?? doc.activePage;
      const act = { select: () => (doc.pages[i]?.hidden ? unhideSheet(i) : selectSheet(i)), add: () => addSheet(), rename: () => renameSheet(i), duplicate: () => duplicateSheet(i), delete: () => deleteSheet(i), left: () => moveSheet(-1, i), right: () => moveSheet(1, i), moveTo: () => dragSheet(i, Number(m.to), Boolean(m.copy)), next: () => stepSheet(1), prev: () => stepSheet(-1),
        color: () => colorSheet(i, m.color ?? null), hide: () => hideSheet(i), unhide: () => unhideSheet(m.target ?? (doc.pages[i]?.hidden ? i : null)) }[m.action];
      act?.();
      return;
    }
    case 'close-tab': {
      // A tab closed in the data window closes that chart (asking to save first); the window always keeps a sheet.
      const doc = sheetDoc(m.id);
      if (!doc) return;
      closeDoc(doc).then((closed) => { if (closed && !state.docs.length && sheetLink.open) newChart('column', { blank: true }); syncSheet(true); });
      return;
    }
    case 'new-chart':
      newChart('column', { blank: true });
      return;
    case 'open-data': {
      const table = messageTable(m.table);
      const name = String(m.name ?? 'data');
      const doc = new ChartDoc({ name: `${stripExtension(name)}.mychart`, table, chart: chartForTable(table, name) });
      doc.sheet = normalizeSheet(m.sheet);
      if (m.book) doc.book = cleanBook(m.book);
      doc.dirty = true;
      doc.source = { name, path: m.path ?? null };
      addDoc(doc);
      if (m.path) rememberRecent({ path: m.path });
      notify('success', t('notice.imported', { name, rows: table.rows.length, cols: table.columns.length }));
      return;
    }
    case 'open-chart': {
      try {
        const doc = ChartDoc.fromJSON(String(m.text ?? ''), { name: String(m.name ?? 'chart.mychart'), path: m.path ?? null });
        addDoc(doc);
        if (m.path) rememberRecent({ path: m.path });
        notify('success', t('notice.opened', { name: doc.name }));
      } catch (error) {
        showError('error.open', error, m.name ?? '');
      }
      return;
    }
    case 'make-chart': {
      const source = sheetDoc(m.id);
      const table = inferTypes(createTable((m.names ?? []).map((n) => String(n ?? '')), Array.isArray(m.rows) ? m.rows : []));
      const base = source ? stripExtension(source.name) : t('sheet.title');
      const chart = source && m.range ? { type: source.chart.type, title: source.chart.title, options: { ...source.chart.options, hidden: [], seriesTypes: {}, seriesAxis: {} } } : chartForTable(table, base);
      const doc = new ChartDoc({ name: `${base} (${m.range ?? ''}).mychart`, table, chart });
      if (!CHART_IDS.includes(doc.chart.type)) doc.setType('column');
      doc.dirty = true;
      addDoc(doc);
      notify('success', t('notice.chartFromSheet', { range: m.range ?? '', rows: table.rows.length, cols: table.columns.length }));
      return;
    }
    case 'sheet-ui':
      receiveSheetUi(m);
      return;
    case 'book': {
      // The workbook's own parts changed in the data window (data model, macros, queries, protection, sharing …).
      const doc = sheetDoc(m.id);
      if (!doc) return;
      doc.setBook(m.workbook ?? null);
      renderTabs();
      syncSheet(true);
      return;
    }
    case 'table-renamed': {
      // A table renamed in the data window: formulas on the workbook's other sheets follow it.
      const doc = sheetDoc(m.id);
      if (doc && doc.renameTableElsewhere(String(m.from ?? ''), String(m.to ?? ''))) { renderTabs(); syncSheet(true); }
      return;
    }
    case 'macro-book-get': {
      // A macro is about to run: the data window gets every sheet of the file (cells, extras, tab colour, hidden).
      const doc = sheetDoc(m.id);
      const post = link === embedLink ? embedPost : link === chartSheetLink ? chartSheetPost : sheetPost;
      const pages = doc ? doc.allPages().map((p) => ({ name: p.name, cells: sheetCells(p.table), sheet: p.sheet ?? null, ...(p.color ? { color: p.color } : {}), ...(p.hidden ? { hidden: true } : {}) })) : null;
      post({ type: 'macro-book', req: m.req, id: m.id, pages, active: doc?.activePage ?? 0, name: doc?.name ?? '', path: doc?.path ?? null });
      return;
    }
    case 'macro-pages': {
      // What a macro left: every sheet (added, removed, renamed, moved, hidden, coloured, changed) in one undo step.
      const doc = sheetDoc(m.id);
      if (!doc || !Array.isArray(m.pages) || !m.pages.length) return;
      if (doc.id !== state.active) activate(doc.id);
      const list = m.pages.map((p) => {
        const sheet = p.sheet ? normalizeSheet(p.sheet) : null;
        const cells = Array.isArray(p.cells) ? p.cells.map((r) => (Array.isArray(r) ? r : [])) : null;
        return { name: String(p.name ?? ''), from: Number.isInteger(p.from) ? p.from : null, table: cells ? tableFromCells(cells, sheet) : undefined, sheet, color: p.color ?? null, hidden: Boolean(p.hidden) };
      });
      doc.setPages(list, m.active ?? 0);
      if (m.protectStructure !== undefined) {
        const b = doc.book ?? {};
        doc.book = cleanBook({ ...b, protect: { ...(b.protect ?? {}), structure: Boolean(m.protectStructure) } });
      }
      if (doc.id === state.active && !state.showStart) refreshView({}); else renderTabs();
      syncSheet(true);
      // The selection the macro left, on the sheet it left shown.
      const b = m.select?.box;
      if (b && String(m.select.sheet ?? '').toUpperCase() === String(doc.pages[doc.activePage]?.name ?? '').toUpperCase()) {
        const post = link === embedLink ? embedPost : link === chartSheetLink ? chartSheetPost : sheetPost;
        post({ type: 'select', id: doc.id, active: m.select.active ?? { r: b.r0, c: b.c0 }, box: b, focus: false });
      }
      return;
    }
    case 'share-read': {
      // Share Workbook: the saved file again (its path on the desktop, its handle on the web), every sheet of it,
      // when it changed since the stamp the data window last saw.
      const doc = sheetDoc(m.id);
      const post = link === embedLink ? embedPost : link === chartSheetLink ? chartSheetPost : sheetPost;
      const reply = (x) => post({ type: 'share-file', req: m.req, id: m.id, ...x });
      const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a[0] === b[0] && a[1] === b[1];
      const pagesOf = (text, name) => {
        const other = ChartDoc.fromJSON(text, { name });
        return other.allPages().map((p) => ({ name: p.name, cells: sheetCells(p.table), sheet: p.sheet ?? null }));
      };
      (async () => {
        if (doc?.path && native.isDesktop()) {
          const stamp = await native.fileStamp(doc.path);
          if (!stamp || same(stamp, m.stamp)) { reply({ stamp }); return; }
          reply({ stamp, pages: pagesOf(await native.readTextFile(doc.path, 'share'), doc.name) });
          return;
        }
        if (typeof doc?.handle?.getFile === 'function') {
          const file = await doc.handle.getFile();
          const stamp = [file.lastModified, file.size];
          if (same(stamp, m.stamp)) { reply({ stamp }); return; }
          reply({ stamp, pages: pagesOf(await file.text(), file.name) });
          return;
        }
        reply({});
      })().catch(() => reply({}));
      return;
    }
    case 'modal':
      // A dialog or menu of the sheet inside this window: the chart over its lower part steps aside meanwhile.
      if (link === embedLink) root.querySelector('.ch-view')?.classList.toggle('sheet-modal', Boolean(m.open));
      return;
    case 'macro-opened': {
      // Workbook_Open ran (or was offered) for this file: not again while it stays open.
      const doc = sheetDoc(m.id);
      if (doc) doc.macroOpened = true;
      return;
    }
    case 'replace-book': {
      // A shared workbook merged with what others saved: every sheet and the workbook parts at once (one undo step).
      const doc = sheetDoc(m.id);
      if (!doc || !Array.isArray(m.pages)) return;
      replaceBookPages(doc, m.pages, m.workbook);
      if (doc.id === state.active && !state.showStart) refreshView({}); else renderTabs();
      syncSheet(true);
      return;
    }
    case 'sheet-frame': {
      // Where the sheet's cells are (between its own panels): the chart panel lies there.
      const view = root.querySelector('.ch-view');
      if (!view || link !== embedLink) return;
      view.style.setProperty('--wb-left', `${Math.max(0, Number(m.left) || 0)}px`);
      view.style.setProperty('--wb-right', `${Math.max(0, Number(m.right) || 0)}px`);
      view.style.setProperty('--wb-bottom', `${Math.max(0, Number(m.bottom) || 0)}px`);
      return;
    }
    case 'chart-window': {
      // F11 / Insert › Chart in the workbook layout: the selection becomes the chart's range, in the chart window.
      const doc = sheetDoc(m.id);
      if (!doc) return;
      if (doc.id !== state.active) activate(doc.id);
      const b = m.box;
      if (b) doc.setDataView({ dataRange: { r0: Math.max(0, b.r0), r1: Math.max(0, Math.min(b.r1, doc.table.rows.length - 1)), c0: Math.max(0, b.c0), c1: Math.max(0, Math.min(b.c1, doc.table.columns.length - 1)) } });
      refreshView({ grid: true });
      showChartOf(Boolean(m.window));
      return;
    }
    case 'settings': {
      // The sheet's panels (shown or not, their widths): only those settings are taken from it.
      const patch = Object.fromEntries(Object.entries(m.patch ?? {}).filter(([k]) => SHEET_SETTING_KEYS.includes(k)));
      if (Object.keys(patch).length) updateSettings(patch);
      return;
    }
    case 'add-sheet-table': {
      // A pivot table (or another result) as a new sheet of the file.
      const doc = sheetDoc(m.id);
      if (!doc) return;
      if (doc.id !== state.active) activate(doc.id);
      const table = inferTypes(createTable((m.names ?? []).map((n) => String(n ?? '')), Array.isArray(m.rows) ? m.rows : []));
      const name = doc.uniqueSheetName(String(m.name ?? 'Sheet'));
      if (doc.structureLocked()) { notify('error', t('notice.bookProtected')); return; }
      // A pivot chart: the new sheet's chart is of the type asked for, over the pivot table.
      const chart = { ...chartForTable(table, name), title: name, ...(m.chart && CHART_IDS.includes(m.chart) ? { type: m.chart } : {}) };
      const extras = m.sheet ? normalizeSheet(m.sheet) : null;
      // Formulas of the new sheet (CUBE… over the data model) are worked out here, where the workbook is.
      bindWorkbook(doc);
      doc.addPage({ name, table: extras && hasFormulas(extras) ? recalcTable(table, extras) : table, chart, sheet: extras });
      if (m.chart) showChartOf(false);
      refreshView({});
      syncSheet(true);
      notify('info', t('notice.sheetAdded', { name }));
      return;
    }
    case 'set-sheet-table': {
      // A query refreshed into its sheet: that sheet's table is replaced (one undo step on that sheet).
      const doc = sheetDoc(m.id);
      if (!doc) return;
      const i = doc.pages.findIndex((p) => p.name.toUpperCase() === String(m.name ?? '').toUpperCase());
      if (i < 0) return;
      const table = inferTypes(createTable((m.names ?? []).map((n) => String(n ?? '')), Array.isArray(m.rows) ? m.rows : []));
      if (i === doc.activePage) doc.setTable(table, { sheet: doc.sheet });
      else { doc.pages[i].table = table; doc.pages[i].chart = normalizeChart(doc.pages[i].chart ?? {}, table); doc.dirty = true; }
      if (doc.id === state.active && !state.showStart) refreshView({}); else renderTabs();
      syncSheet(true);
      return;
    }
    case 'open-link': {
      const url = String(m.url ?? '');
      if (/^(https?:|mailto:)/i.test(url)) native.openExternal(url).catch((error) => showError('error.command', error, url));
      return;
    }
    case 'chart-range': {
      const doc = sheetDoc(m.id);
      const b = m.box;
      if (!doc || !b) return;
      if (doc.id !== state.active) activate(doc.id);
      doc.setDataView({ dataRange: { r0: Math.max(0, b.r0), r1: Math.max(0, Math.min(b.r1, doc.table.rows.length - 1)), c0: Math.max(0, b.c0), c1: Math.max(0, Math.min(b.c1, doc.table.columns.length - 1)) } });
      refreshView({ grid: true });
      notify('info', t('notice.chartFromSelection', { range: rangeName(doc.chart.dataRange) }));
      return;
    }
    case 'save-chart': {
      const doc = sheetDoc(m.id);
      if (doc) saveDoc(doc);
      return;
    }
    case 'saved-data':
      if (m.path) rememberRecent({ path: m.path });
      return;
    case 'print':
      state.sheetPrint = m.data ?? null;
      popups.open('print', { sheet: true, name: m.data?.title ?? '' });
      return;
    case 'error':
      addLog('error', `${m.context ?? 'sheet'}: ${m.message ?? ''}`);
      return;
    default:
  }
}

// ───────────────────────── the chart view's link to the app

/** The role a column plays in the active chart (the grid's header badge). */
function roleOf(col) {
  const doc = activeDoc();
  if (!doc) return null;
  // Roles are columns of the chart's view: none when the series run along rows, shifted by a data range.
  if (doc.chart.seriesIn === 'rows') return null;
  const range = doc.chart.dataRange;
  if (range && (col < range.c0 || col > range.c1)) return null;
  const c = range ? col - range.c0 : col;
  const m = doc.chart.mapping;
  const k = (m.values ?? []).indexOf(c);
  if (k >= 0) return { label: t('role.series', { n: k + 1 }), short: `Y${(m.values?.length ?? 0) > 1 ? k + 1 : ''}`, color: renderColor(doc, k) };
  for (const role of ['category', 'x', 'y', 'size', 'label', 'group', 'open', 'high', 'low', 'close', 'source', 'target']) {
    if (m[role] === c) return { label: t(`role.${role}`), short: { category: 'X', x: 'X', y: 'Y', size: 'S', label: 'L', group: 'G', open: 'O', high: 'H', low: 'L', close: 'C', source: '→', target: '⇥' }[role], color: null };
  }
  return null;
}

const renderColor = (doc, k) => {
  const own = doc.chart.options.colors?.[k];
  if (own) return own;
  const colors = palette(doc.chart.options.palette).colors;
  return colors[k % colors.length];
};

const viewApi = {
  t,
  language: () => lang(),
  settings: () => state.settings,
  updateSettings: (patch, o) => updateSettings(patch, o),
  doc: () => activeDoc(),
  theme: () => themeColors(),
  tip: (id) => commandTip(id),
  enabled: (id) => commandEnabled(id),
  onFold: (which) => togglePanel(which),
  onType: (id) => setChartType(id),
  onLegend: (i) => { const doc = activeDoc(); const hidden = new Set((doc.chart.options.hidden ?? []).map(Number)); if (hidden.has(i)) hidden.delete(i); else hidden.add(i); setOption('hidden', [...hidden]); },
  onMark: (mark) => {
    const doc = activeDoc();
    if (!doc) return;
    doc.selection.series = mark?.series ?? null;
    // One data point is picked: the panel shows its own properties (colour, outline, opacity).
    doc.selection.part = mark && mark.series != null && mark.row != null ? { kind: 'mark', series: mark.series, row: mark.row } : mark && mark.series != null ? { kind: 'series', series: mark.series } : null;
    showPicked();
    if (mark?.row != null) state.view?.grid.setActive(mark.row, doc.chart.mapping.values?.[mark.series ?? 0] ?? 0);
    state.view?.drawChart();
  },
  onEditText: (which, axis) => editText(which, axis),
  onPick: (part) => { const doc = activeDoc(); if (!doc) return; doc.selection.part = part; doc.selection.series = null; showPicked(); },
  onLegendMove: (x, y) => { const doc = activeDoc(); if (!doc) return; doc.setChart({ options: { legend: 'custom', legendX: x, legendY: y } }, { merge: 'legend-move' }); refreshView({ inspector: true }); },
  onZoom: (direction) => zoom(direction),
  onContext: (event, kind, payload) => contextMenu(event, kind, payload),
  gridFilter: () => activeDoc()?.gridFilter ?? '',
  onGridFilter: (text) => { const doc = activeDoc(); if (!doc) return; doc.gridFilter = text; state.view?.grid.refresh(); },
  onLayoutChanged: () => { state.view?.fit(); state.view?.grid.drawRows(true); },
  grid: {
    t,
    doc: () => activeDoc(),
    settings: () => state.settings,
    rows: () => { const doc = activeDoc(); return doc ? matchingRows(doc.table, doc.gridFilter) : []; },
    roleOf,
    inChart: (row, col) => { const r = activeDoc()?.chart.dataRange; return !r || (row >= r.r0 && row <= r.r1 && col >= r.c0 && col <= r.c1); },
    hasRange: () => Boolean(activeDoc()?.chart.dataRange),
    onEdit: (r, c, text) => {
      const doc = activeDoc();
      if (!doc) return;
      if (isFormula(text)) { const out = setInput(sheetCells(doc.table), doc.sheet, r + 1, c, text); changeTable(tableFromCells(out.cells, out.sheet), { sheet: out.sheet }); return; }
      const key = cellKey(r + 1, c);
      if (doc.sheet?.formulas?.[key]) { const sheet = cloneSheet(doc.sheet); delete sheet.formulas[key]; changeTable(setCell(doc.table, r, c, text), { sheet }); }
      else changeTable(setCell(doc.table, r, c, text));
    },
    formulaAt: (r, c) => activeDoc()?.sheet?.formulas?.[cellKey(r + 1, c)] ?? null,
    detached: () => sheetLink.open,
    dataMain: () => dataMainShown(),
    chartDetached: () => chartLink.open,
    // The data editor layout: room the sheet keeps free under its cells for the chart panel.
    bottomGap: (px) => { embedLink.gap = px; embedPost({ type: 'bottom-gap', px }); },
    workbook: () => workbookMode(),
    sheetMode: () => sheetMode(),
    embedUrl: () => embedUrl(),
    onEmbedGone: () => { embedLink.ready = false; embedLink.sent = null; },
    focusSheet: () => { if (!embedShown()) return false; embedPost({ type: 'focus' }); return true; },
    onRename: (c, name) => { const doc = activeDoc(); if (doc) changeTable(renameColumn(doc.table, c, name)); },
    onPaste: (r, c, text) => pasteBlock(r, c, text),
    onClear: (sel) => clearCells(sel),
    onSelect: (cell) => { const doc = activeDoc(); if (doc) { doc.selection.row = cell.row; doc.selection.col = cell.col; } renderToolbarState(); if (sheetMode()) selectInEmbed(cell); },
    onContext: (event, info) => contextMenu(event, 'grid', info),
    onAction: (id) => run(id),
    sheets: () => { const doc = activeDoc(); return doc ? doc.sheetTabs() : null; },
    selectSheet: (i) => selectSheet(i),
    renameSheet: (i) => renameSheet(i),
    sheetMenu: (event, i) => sheetMenu(event, i),
    addSheet: () => addSheet(),
    dragSheet: (i, to, copy) => dragSheet(i, to, copy),
  },
  inspector: {
    t,
    language: () => lang(),
    doc: () => activeDoc(),
    tab: () => state.inspectorTab,
    onTab: (id) => setInspectorTab(id),
    onType: (id) => setChartType(id),
    onOption: (key, value, merge, live) => setOption(key, value, merge, live),
    rangeName: (r) => rangeName(r),
    onCannotMix: (type) => ask({ icon: 'info', title: t('mix.title'), message: t('mix.refused', { name: chartName(type, lang()) }), buttons: [{ id: 'ok', label: t('common.ok'), primary: true }] }),
    onLegendMove: (x, y) => { const doc = activeDoc(); if (!doc) return; doc.setChart({ options: { legend: 'custom', legendX: x, legendY: y } }, { merge: 'legend-move' }); refreshView({ inspector: true }); },
    onChart: (patch, merge) => { const doc = activeDoc(); if (!doc) return; doc.setChart(patch, { merge }); refreshView({ inspector: !merge }); },
    onMapping: (patch) => setMapping(patch),
    onRename: (c, name) => { const doc = activeDoc(); if (doc && name.trim()) changeTable(renameColumn(doc.table, c, name.trim())); },
    onPalette: (element) => openPalette(element),
    onChartTheme: (id) => setChartTheme(id),
    onPick: (part) => { const doc = activeDoc(); if (!doc) return; doc.selection.part = part; if (!part) doc.selection.series = null; showPicked(); },
    onPointStyle: (key, value, live) => setPointStyle(key, value, live),
    // One colour (or the palette / font) of the chart's custom theme; the chart switches to it.
    onCustomTheme: (key, value, live) => {
      const doc = activeDoc();
      if (!doc) return;
      const o = doc.chart.options;
      const base = o.customTheme ?? Object.fromEntries(CUSTOM_THEME_KEYS.map((k) => [k, chartTheme(o.chartTheme, o)[k] ?? '']));
      const customTheme = { ...base, [key]: value };
      doc.setChart({ options: { chartTheme: 'custom', customTheme, ...(key === 'palette' ? { palette: value, colors: {} } : {}) } }, { merge: live ? `custom-theme:${key}` : null });
      refreshView({ inspector: !live });
    },
    seriesName: (k) => state.view?.last?.legend?.[k]?.name ?? '',
    categoryName: (r) => { const doc = activeDoc(); if (!doc) return ''; const c = doc.chart.mapping.category; const range = doc.chart.dataRange; return c == null ? '' : cellText(doc.table.rows[(range?.r0 ?? 0) + r]?.[(range?.c0 ?? 0) + c]); },
    seriesColor: (k) => { const doc = activeDoc(); return doc ? renderColor(doc, k) : '#3b82f6'; },
    // The panel is at least as wide as its rows need (the main window's minimum width follows).
    onMinWidth: () => { state.view?.applyLayout(); updateMinimumWidth(); },
  },
};

// ───────────────────────── events

function bindEvents() {
  root.addEventListener('click', (event) => {
    const target = event.target;
    const menu = target.closest('[data-menu]');
    if (menu) {
      const name = menu.dataset.menu;
      if (state.lastMenuClose.name === name && Date.now() - state.lastMenuClose.at < 300) return undefined;
      return openMenubarMenu(name);
    }
    if (target.closest('[data-home]')) return suite.goHome() || showStartPage(!state.showStart || !activeDoc());
    const start = target.closest('[data-start]');
    if (start && !start.disabled) return onStartAction(start);
    const tabClose = target.closest('[data-tab-close]');
    if (tabClose) return closeDoc(state.docs.find((doc) => doc.id === tabClose.dataset.tabClose));
    const tab = target.closest('[data-tab]');
    if (tab) return activate(tab.dataset.tab);
    const win = target.closest('[data-window]');
    if (win) return windowButton(win.dataset.window);
    const tabsScroll = target.closest('#tabs [data-tabs-scroll]');
    if (tabsScroll) { scrollTabRow(Number(tabsScroll.dataset.tabsScroll)); return; }
    const command = target.closest('[data-command]');
    if (command && !command.disabled) {
      const id = command.dataset.command;
      const anchor = ['themeMenu', 'sampleMenu'].includes(id) ? anchorBelow(command.closest('.split-button') ?? command) : undefined;
      return run(id, { anchor, element: command });
    }
    return undefined;
  });
  root.addEventListener('change', (event) => {
    const target = event.target;
    if (target.matches('[data-start-toggle]')) updateSettings({ showStartPage: target.checked }, { quiet: true });
    if (target.matches('[data-start-interval]')) updateSettings({ animationInterval: Number(target.value) }, { quiet: true });
    if (target.matches('[data-start-random]')) updateSettings({ animationRandom: target.checked }, { quiet: true });
    if (target.matches('#toolbar [data-sheet-format]')) embedPost({ type: 'set-format', key: target.dataset.sheetFormat, value: target.value });
  });
  root.addEventListener('dblclick', (event) => {
    if (event.target.closest('[data-window-drag]') && desktop) appWindow.toggleMaximize().catch(() => {});
  });
  root.addEventListener('contextmenu', (event) => {
    const tab = event.target.closest('[data-tab]');
    if (tab) { event.preventDefault(); contextMenu(event, 'tab', { id: tab.dataset.tab }); return; }
    if (event.target.closest('#start-page') && !event.target.closest('input, textarea, select')) {
      event.preventDefault();
      const sample = event.target.closest('[data-start="sample"]');
      if (sample) { contextMenu(event, 'start-sample', { id: sample.dataset.value }); return; }
      const recent = event.target.closest('.start-row')?.querySelector('[data-start="open-recent"], [data-start="open-folder"]');
      if (recent) { contextMenu(event, 'start-recent', { path: recent.dataset.value, folder: recent.dataset.start === 'open-folder' }); return; }
      contextMenu(event, 'start', {});
      return;
    }
    // Everything else has the program's menu for what was clicked (never the browser's).
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (isTextField(event.target)) { contextMenu(event, 'field', { field: event.target.closest('input, textarea') }); return; }
    if (event.target.closest('#toolbar')) { contextMenu(event, 'toolbar', { id: event.target.closest('[data-command]')?.dataset.command }); return; }
    if (event.target.closest('#statusbar')) { contextMenu(event, 'status'); return; }
    if (event.target.closest('#tabs')) { contextMenu(event, 'tabs'); return; }
    contextMenu(event, 'chrome');
  });
  if (desktop) {
    // A press anywhere in the main window closes an open menu window. The menu also closes when it loses the
    // focus, but a menu shown without getting the focus never loses it and stayed on the screen.
    window.addEventListener('pointerdown', () => { if (!popups.useFrames && popups.isOpen('menu')) popups.hideMenu(); }, { capture: true });
    root.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return;
      if (event.target.closest('[data-resize-grip]')) { event.preventDefault(); native.invoke('window_drag', { edge: 'bottomRight' }).catch(() => {}); return; }
      if (!event.target.closest('[data-window-drag]') || event.detail > 1) return;
      event.preventDefault();
      native.invoke('window_drag', {}).catch(() => {});
    });
  }
  bindSteppers(root, (key, value) => {
    // The inspector's numbers (opt:<option>): each step changes the chart at once; steps in a row are one undo step.
    if (key.startsWith('opt:')) { setOption(key.slice(4), value, key, true); return; }
    if (key === 'animationSpeed') updateSettings({ animationSpeed: value }, { quiet: true });
    if (key === 'startCardOpacity') { updateSettings({ startCardOpacity: value }, { quiet: true }); root.querySelector('.start-inner')?.style.setProperty('--start-card-alpha', `${value}%`); }
  });
  document.addEventListener('keydown', onKeyDown);
  // A menu of the menu bar is open: pointing at another menu opens that one (no second click). The web menu's
  // shield lies over the bar, so the item is found under the pointer rather than from the event's target.
  document.addEventListener('pointermove', (event) => {
    const open = state.openMenu;
    if (!open || !menusNow()[open]) return;
    const item = document.elementsFromPoint(event.clientX, event.clientY).find((e) => e.matches?.('#menubar [data-menu]'));
    if (item && item.dataset.menu !== open) openMenubarMenu(item.dataset.menu);
  });
  document.addEventListener('copy', copyOutside);
  document.addEventListener('paste', pasteOutside);
  if (!desktop) {
    window.addEventListener('dragover', (event) => { event.preventDefault(); setDropActive(true); });
    window.addEventListener('dragleave', (event) => { if (!event.relatedTarget) setDropActive(false); });
    window.addEventListener('drop', (event) => { event.preventDefault(); setDropActive(false); handleDroppedFiles([...(event.dataTransfer?.files ?? [])]); });
  }
  window.addEventListener('resize', () => { updateMinimumWidth(); updateTabNav(); });
  setInterval(() => { const clock = root.querySelector('#status-clock'); if (clock) clock.textContent = new Date().toLocaleTimeString(getLanguage() === 'en' ? 'en-US' : 'ko-KR', { hour: 'numeric', minute: '2-digit' }); }, 15000);
}

const SHORTCUTS = [
  ['n', false, false, 'newChart'], ['o', false, false, 'open'], ['s', false, false, 'save'], ['s', true, false, 'saveAs'], ['w', false, false, 'closeTab'], ['p', false, false, 'print'], ['q', false, false, 'exit'],
  ['i', false, false, 'importData'], ['e', false, false, 'exportChart'], ['c', true, false, 'copyImage'], ['z', false, false, 'undo'], ['y', false, false, 'redo'], ['z', true, false, 'redo'],
  ['v', true, false, 'pasteData'], ['r', true, false, 'chartFromSelection'], ['enter', false, false, 'addRow'], ['enter', true, false, 'addColumn'], ['t', true, false, 'transpose'], ['i', true, false, 'dataStats'],
  ['l', false, false, 'toggleLabels'], ['g', true, false, 'cycleLegend'], ['k', false, false, 'paletteMenu'], ['[', false, false, 'prevType'], [']', false, false, 'nextType'],
  ['d', true, false, 'detachData'], ['d', false, true, 'detachChart'], ['pagedown', false, false, 'sheetNext'], ['pageup', false, false, 'sheetPrev'],
  ['=', false, false, 'zoomIn'], ['+', false, false, 'zoomIn'], ['-', false, false, 'zoomOut'], ['0', false, false, 'zoomFit'],
  ['l', true, false, 'language'], ['h', true, false, 'startPage'], ['p', true, false, 'settings'], ['j', false, false, 'bottomPanel'], ['1', true, false, 'leftPanel'], ['!', true, false, 'leftPanel'], ['2', true, false, 'rightPanel'], ['@', true, false, 'rightPanel'],
];

function onKeyDown(event) {
  const key = event.key.toLowerCase();
  if (tutorial?.active && key === 'escape') { event.preventDefault(); tutorial.stop(); return; }
  const editing = event.target.closest?.('input, textarea, select, [contenteditable="true"]');
  const mod = event.ctrlKey || event.metaKey;
  if (mod) {
    if (editing && ['x', 'c', 'v', 'z', 'y', 'a', 'arrowleft', 'arrowright', 'home', 'end', 'enter'].includes(key) && !event.altKey) return;
    if (key === 'tab') { event.preventDefault(); cycleTab(event.shiftKey ? -1 : 1); return; }
    const shortcut = SHORTCUTS.find(([k, shift, alt]) => k === key && shift === event.shiftKey && alt === event.altKey);
    if (shortcut) { event.preventDefault(); event.stopPropagation(); run(shortcut[3]); }
    return;
  }
  if (key === 'f1') { event.preventDefault(); run('about'); return; }
  // F10 (and Alt alone is the system's): the first menu of the menu bar; ← / → then move along the bar.
  if (key === 'f10' && !event.shiftKey && !event.altKey) { event.preventDefault(); const first = root.querySelector('#menubar [data-menu]'); if (first) openMenubarMenu(first.dataset.menu); return; }
  if (key === 'f11' && event.shiftKey) { event.preventDefault(); run('sheetAdd'); return; }
  if (key === 'f11') { event.preventDefault(); run('tutorial'); }
}

// ───────────────────────── popup actions

function bindPopupActions() {
  popups.on('error', (error) => showError('error.unexpected', error));
  popups.on('report-error', (data) => showError(data.titleKey ?? 'error.unexpected', Object.assign(new Error(data.message), { stack: data.detail ?? '' }), data.context ?? ''));
  popups.on('choose-background', () => chooseBackground());
  popups.on('clear-background', () => removeBackground());
  popups.on('shuffle-background', () => shuffleBackground());
  popups.on('open-recent', (data) => openRecent(data.path));
  popups.on('open-folder', (data) => openWithDialog(data.path));
  popups.on('notice', (data) => notify(data.kind ?? 'info', data.text));
  popups.on('open-settings', (data) => popups.open('settings', { tab: data.tab ?? 'general', themeGroup: data.themeGroup }));
  popups.on('start-tutorial', () => startTutorial());
  popups.on('show-start', () => suite.goHome() || showStartPage(true));
  popups.on('copy-text', (data) => copyText(String(data.text ?? ''), data.what));
  popups.on('copy-image', (data) => copyImage(data));
  popups.on('printed', (data) => notify('success', t('notice.printed', { sheets: data.sheets ?? 0 })));
  popups.on('chart-preview', (data, kind) => {
    const doc = activeDoc();
    if (!doc) return;
    const background = data.background && data.background !== 'chart' ? data.background : null;
    popups.post(kind, { type: 'chart-preview', svg: chartSvg(doc, { width: data.width, height: data.height, background, language: lang(), theme: themeColors() }) });
  });
  popups.on('import-preview', async (data, kind) => {
    const pending = state.pendingImport;
    if (!pending) return;
    try {
      const out = await importData(pending.bytes, pending.name, importOptions({ header: data.header, delimiter: data.delimiter, encoding: data.encoding, decimal: data.decimal, sheet: data.sheet }));
      popups.post(kind, { type: 'import-preview', format: out.format, sheets: out.sheets ?? [], sheet: out.sheet ?? 0, total: out.table.rows.length, table: { columns: out.table.columns, rows: out.table.rows.slice(0, 200) } });
    } catch (error) {
      const { message } = formatError(error);
      popups.post(kind, { type: 'import-preview', error: message, format: detectFormat(pending.name, pending.bytes) });
    }
  });
  // Print in the user's guide or the tutorial document (viewer.js): the same separate print window, for that document.
  popups.on('doc-print', (data) => popups.open('print', { doc: { kind: DOC_KINDS[data.doc] ? data.doc : 'guide', lang: data.lang === 'en' ? 'en' : 'ko' } }));
  popups.on('print-request', (data, kind) => {
    if (data.sheet) { popups.post(kind, { type: 'print-data', sheet: state.sheetPrint }); return; }
    const doc = activeDoc();
    if (!doc) return;
    const o = doc.chart.options;
    popups.post(kind, { type: 'print-data', title: doc.chart.title || chartName(doc.chart.type, lang()), width: o.width, height: o.height, svg: chartSvg(doc, { language: lang(), theme: themeColors(), background: o.background === 'transparent' || o.background === 'theme' ? 'white' : null }), table: chartDataTable(doc) });
  });
  popups.on('stats-request', (data, kind) => {
    const doc = activeDoc();
    if (!doc) return;
    const columns = doc.table.columns.map((c, i) => ({ name: c.name, type: c.type, ...columnStats(doc.table, i) }));
    popups.post(kind, { type: 'stats-data', rows: doc.table.rows.length, columns });
  });
}

// ───────────────────────── tutorial

let tutorial = null;

async function startTutorial(options = {}) {
  tutorial ??= new Tutorial(appApi, root.querySelector('#tutorial-layer'));
  updateSettings({ tutorialOffered: true }, { quiet: true });
  await tutorial.start(options);
}

async function openWelcome({ auto = false } = {}) {
  const onStart = state.showStart || !activeDoc();
  if (!onStart && auto) return;
  if (!onStart && !suite.inSuite()) showStartPage(true);   // in MyOfficeWorks it opens over the chart
  updateSettings({ tutorialOffered: true }, { quiet: true });
  const result = await popups.open('welcome', {});
  if (result?.choice === 'tutorial') startTutorial();
  else if (result?.choice === 'sample') openSample(SAMPLES[0]?.id);
}

// ───────────────────────── start-up

async function restoreSession() {
  if (!desktop || !state.settings.restoreSession) return;
  if (state.instance && !state.instance.first) return;
  let files = [];
  try { files = JSON.parse(globalThis.localStorage?.getItem(SESSION_KEY) ?? '{}').files ?? []; } catch { /* none */ }
  if (!files.length) return;
  const exists = await native.pathsExist(files);
  for (const [index, path] of files.entries()) if (exists[index]) await openPath(path, { quiet: true });
}

/** What the start page and the tutorial use. */
const appApi = {
  state,
  t,
  language: () => getLanguage(),
  version: () => (state.info?.version ?? VERSION),
  settings: () => state.settings,
  doc: () => activeDoc(),
  samples: () => SAMPLES,
  sampleGroups: () => SAMPLE_GROUPS,
  run,
  commands,
  popups,
  notify,
  showError,
  showStartPage,
  updateSettings,
  openSample,
  newChart,
  importText,
  setChartType,
  setInspectorTab,
  setOption,
  refreshView: () => refreshView(),
  openMenubarMenu,
  renderAll,
  // Shows an open chart in the work area (its view mounted), as clicking its tab does.
  activate: (id) => activate(id),
  renderToolbarState,
  anchorBelow,
  closeDoc,
  ask,
  openDocWindow,
  openSheetWindow,
  closeSheetWindow,
  sheetOpen: () => sheetLink.open,
  openChartWindow,
  closeChartWindow,
  chartOpen: () => chartLink.open,
  selectSheet: (i) => selectSheet(i),
  /** The "drop files here" hint over the window (the tutorial shows it without a drag). */
  showDropHint: (on) => setDropActive(Boolean(on)),
  /** The data editor's page when it runs in a frame (tutorial): its window, or null. */
  sheetFrame: () => document.querySelector('.web-sheet iframe')?.contentWindow ?? null,
  get view() { return state.view; },
};

/** MyOfficeWorks: the theme and the language chosen on the start screen or in another program. */
function applySuitePrefs() {
  const patch = {};
  const theme = suite.suiteTheme();
  const language = suite.suiteLanguage();
  if (theme && theme !== 'custom' && theme !== state.settings.theme) patch.theme = theme;
  if (language && language !== state.settings.language) patch.language = language;
  if (!Object.keys(patch).length) return;
  state.settings = { ...state.settings, ...patch };
  storeSettings(globalThis.localStorage, state.settings);
  if (patch.language) setLanguage(state.settings.language);
}

/** MyOfficeWorks: before switching to another program, the same question as closing the window. */
async function mayLeave() {
  if (!(await confirmExit())) return false;
  state.quitting = true;
  return true;
}

/** MyOfficeWorks: what the start screen asked for ("new", "open"). */
/** MyOfficeWorks: what the start screen asked for ("new", "open", "sample:<file>"). An example from
 *  samples/ opens as an untitled chart (Save asks where; the example stays as it is). */
async function runSuiteAction(action) {
  try {
    if (action === 'new') newChart('column');
    else if (action === 'open') { suite.ready(); await openWithDialog(); }   // the change plays before the dialog
    else if (action?.startsWith('sample:')) {
      suite.ready();   // the change plays before the example opens
      const path = action.slice(7);
      const bytes = await native.readBinaryFile(path);
      const name = (await suite.exampleName(path)) || baseName(path).replace(/\.(ko|en)\.[^.]+$/, '');
      await openBytes(`${name}.mychart`, bytes, { quiet: true });
    }
  } finally {
    // Nothing opened: the open dialog cancelled goes back to the start screen; no action or a sample that
    // failed gives a new chart. Never an empty desk, never this function's start page.
    if (!state.docs.length && !(action === 'open' && suite.goHome())) newChart('column');
  }
}

async function start() {
  applySuitePrefs();
  suite.onLeave(mayLeave);
  suite.installSwitcher({ getLanguage: () => state.settings.language });
  renderShell();
  bindEvents();
  bindPopupActions();
  await popups.init();
  state.info = await native.appInfo().catch(() => null);
  state.instance = await native.instanceInfo().catch(() => ({ first: true, others: 0 }));
  if (state.settings.animationRandom) updateSettings({ animation: randomAnimation(state.settings.animation) }, { quiet: true });
  setInterval(tickStartBackground, 1000);
  document.title = `MyOfficeWorks v${state.info?.version ?? VERSION}`;
  native.setBackendLanguage(state.settings.language);
  applySettings({});
  await loadBackground();
  if (desktop) {
    appWindow.onCloseRequested(async (event) => {
      if (state.quitting) return;
      event.preventDefault();
      if (await confirmExit()) {
        state.quitting = true;
        await native.quitApp();
      }
    });
    getCurrentWebview().onDragDropEvent((event) => {
      const { type } = event.payload;
      if (type === 'enter' || type === 'over') setDropActive(true);
      else if (type === 'leave') setDropActive(false);
      else if (type === 'drop') {
        setDropActive(false);
        const paths = event.payload.paths ?? [];
        // Pictures dropped on the data panel's cells go into the sheet there.
        const point = dropPoint(event.payload.position);
        const cells = point && paths.length && paths.every((p) => imageType(p)) ? document.elementFromPoint(point.x, point.y)?.closest('.sx-body') : null;
        if (cells) cells.dispatchEvent(new CustomEvent('sheet-drop-paths', { detail: { paths, point } }));
        else handleDroppedPaths(paths);
      }
    });
    native.listen('fatal-error', (fatal) => {
      const error = new Error(fatal.message);
      error.stack = [`${t('error.location')}: ${fatal.location}`, `${t('error.thread')}: ${fatal.thread}`, '', fatal.backtrace].join('\n');
      showError('error.fatal', error, fatal.location);
    });
  }
  if (desktop) {
    await native.listen('sheet-to-main', (message) => onSheetMessage(message));
    await native.listen('chart-to-main', (message) => onChartMessage(message));
    native.emitTo('doc-chart', 'chart-to-window', { type: 'ping' }).catch(() => {});
    // A data window left open from before this page loaded (a reload): it says hello again.
    native.emitTo('doc-sheet', 'sheet-to-window', { type: 'ping' }).catch(() => {});
  }
  window.addEventListener('pagehide', () => sheetLink.bc?.postMessage({ type: 'bye' }));
  window.addEventListener('pagehide', () => embedLink.bc?.close());
  await restoreSession();
  trackMaximized();
  for (const path of await native.startupFiles().catch(() => [])) await openPath(path);
  // ?sample=<id> opens a sample, ?new=<type> a new chart (tests, links in the docs).
  const params = new URLSearchParams(location.search);
  if (params.get('sample')) openSample(params.get('sample'));
  if (params.get('new')) newChart(params.get('new'));
  // Inside MyOfficeWorks the start screen's action decides what opens (never this function's start page), and
  // it is there before the window shows; only "open" waits for the window, its dialog belongs over it.
  state.showStart = !suite.inSuite() && !state.docs.length;
  const suiteAction = suite.inSuite() ? await suite.takeAction().catch(() => null) : null;
  const early = suite.inSuite() && suiteAction !== 'open' && !suiteAction?.startsWith('sample:');   // an example: the change first, then the file
  if (early) await runSuiteAction(suiteAction).catch((error) => showError('error.unexpected', error, 'suite'));
  if (!state.active && state.docs.length) activate(state.docs[0].id);
  else renderAll();
  if (desktop) {
    await appWindow.show();
    await appWindow.setFocus();
    setTimeout(() => popups.prewarm('menu'), 400);
  }
  if (suite.inSuite() && !early) await runSuiteAction(suiteAction).catch((error) => showError('error.unexpected', error, 'suite'));
  suite.ready();   // the screen change into this function may play now
  // Inside MyOfficeWorks the welcome window is the start screen's only (Help › Welcome still opens this one).
  if (!suite.inSuite() && state.settings.showWelcome && !globalThis.__MYCHARTMASTER_NO_WELCOME && !params.has('nowelcome')) setTimeout(() => openWelcome({ auto: true }), 600);
}

// Test hook: the E2E suites drive the app through this (no effect on normal use).
window.__mychartmaster = {
  state,
  t,
  commands,
  popups,
  run,
  menus: { MENUS, SUBMENUS, TOOLBAR, TOOLBAR_RIGHT, SHORTCUTS, workbookMenus, WORKBOOK_TOOLBAR, menusNow, sheetUi, toolbarNow, enabled: (id) => commandEnabled(id) },
  api: appApi,
  view: () => state.view,
  doc: () => activeDoc(),
  actions: {
    openPath, openBytes, openSample, newChart, saveDoc, closeDoc, startImport, importText, pasteBlock, exportChartAs, exportDataAs, copyImage, setChartType, setOption, setMapping,
    updateSettings, showStartPage, showError, undo, redo, contextMenu, openMenubarMenu, startTutorial, toScreen, renderChart,
    openSheetWindow, closeSheetWindow, onSheetMessage, openChartWindow, closeChartWindow, onChartMessage,
  },
  sheetLink,
  chartLink,
  domain: { SAMPLES, CHART_IDS, tutorialSteps: () => TUTORIAL_STEPS.length },
  tutorial: () => tutorial,
  isMac,
};

start()
  .catch((error) => showError('error.unexpected', error, 'start'))
  .finally(() => {
    if (desktop) appWindow.show().then(() => appWindow.setFocus()).catch(() => {});
  });
