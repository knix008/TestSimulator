// The data window: the active chart's table as a spreadsheet in a window of its own, much like Excel.
//
// Desktop: an OS window "doc-sheet" (lib.rs open_doc_window) with its own taskbar button. Web: a browser window
// at index.html?viewer=sheet&ch=<channel>. The main window owns the data: it sends the active chart's table
// and sheet extras ({ type: 'doc' }), and this window sends every change back ({ type: 'edit' }), so the chart
// redraws at once and undo / redo stay one history (Ctrl+Z here undoes in the chart). Messages go through Tauri
// events ("sheet-to-window" / "sheet-to-main") on the desktop and a BroadcastChannel on the web.
//
// The sheet: row 1 holds the column names, the data starts at row 2. Formulas (=SUM(B2:B9) …, domain/data/
// formula.js), number formats, bold / italic / colours / alignment, column widths, fill handle, sort, filter,
// find & replace, copy & paste with Excel (tab-separated text, formulas kept inside the program), open and save
// (Excel, CSV, TSV, JSON, Markdown, HTML, .mychart), and printing through the program's print window.
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { loadSettings, STORAGE_KEY } from './domain/settings.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import * as native from './platform/native.js';
import { applyFont, applyTheme, resolveTheme } from './themes.js';
import { cellText, columnLetter } from './domain/data/table.js';
import { clipboardText, detectFormat, decodeText, importData, IMPORT_EXTENSIONS, splitDelimited } from './domain/data/importers.js';
import { exportData, toXlsx } from './domain/data/exporters.js';
import { addressOf, formatValue, formulaRanges, FUNCTION_CATEGORIES, FUNCTION_NAMES, isFormula, isValidName, parseRange, rangeAddress, recalc } from './domain/data/formula.js';

const recalcCells = (cells, sheet) => recalcSheet(cells, sheet);
import {
  blockText, boxStats, cellKey, clearBox, cloneSheet, copyBlock, deleteCells, emptySheet, fillBox, findCells, formatBox, inputText,
  insertCells, jumpEdge, normalizeSheet, parseInput, pasteBlock, recalcSheet, replaceIn, setInput, sheetCells, sortBox, tableFromCells, textBlock, usedSize,
} from './domain/data/sheet.js';
import {
  boxLocked, CELL_STYLES, dependents, expandToMerges, fillSeries, FILTER_OPS, filterStats, goalSeek, invalidCells, linkTarget, listItems, lockedAt,
  mergeAt, mergeCells, passesFilter, passesRule, PIVOT_AGGREGATES, pivotTable, precedents, setCellText, setHidden, setSizes, setValidation,
  shiftCells, sortByKeys, STYLE_KEYS, SUBTOTAL_FUNCTIONS, subtotals, unmergeCells, validationAt,
} from './domain/data/sheet-excel.js';
import { createPanels } from './sheet-panels.js';
import { bindSteppers } from './stepper.js';
import { escapeHtml, keyLabel } from './ui/dom.js';
import { bindSheetTabs, renderSheetTabs } from './ui/sheettabs.js';
import { acceptDroppedFiles } from './ui/dropfiles.js';
import { formatCode, FORMAT_PRESETS } from './domain/data/numfmt.js';
import { borderBox, borderShadow, clearCond, condBox, condStats, condStyle, hasCond, removeDuplicates, SPLIT_DELIMITERS, tableStyleBox, textToColumns, transformText, transposeBlock } from './domain/data/sheet-tools.js';
import './sheet.css';

const params = new URLSearchParams(location.search);
// Embedded: the sheet inside the main window's data panel (an iframe, ?embed=1) — no window of its own, no tabs
// (the main window has them); a button pops it out into the separate data window.
const embed = params.get('embed') === '1';
// The frame borrows the main window's Tauri bridge (same origin) for the file dialogs.
if (embed && !globalThis.__TAURI_INTERNALS__) { try { if (window.parent !== window && window.parent.__TAURI_INTERNALS__) globalThis.__TAURI_INTERNALS__ = window.parent.__TAURI_INTERNALS__; } catch { /* another origin */ } }
const desktop = native.isDesktop() && !params.has('viewer');
const nativeFiles = desktop || (embed && native.isDesktop());
const appWindow = desktop ? getCurrentWindow() : null;
const channel = params.get('ch') ?? '';
const root = document.querySelector('#app');
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.2';
const MAC = /Mac/i.test(globalThis.navigator?.platform ?? '');

document.documentElement.classList.add('is-viewer', 'is-sheet');
if (embed) document.documentElement.classList.add('is-embed');

// ───────────────────────── link to the main window

const bc = !desktop && typeof BroadcastChannel === 'function' ? new BroadcastChannel(`mychartmaster-sheet-${channel}`) : null;
function send(message) {
  if (desktop) return native.emitTo('main', 'sheet-to-main', message).catch(() => {});
  bc?.postMessage(message);
  return Promise.resolve();
}

// ───────────────────────── state

let settings = loadSettings(globalThis.localStorage);
const S = {
  connected: false,
  waiting: true,
  docId: null,
  name: '',
  title: '',
  docs: [],
  canUndo: false,
  canRedo: false,
  cells: [[]],
  sheet: emptySheet(),
  autoWidths: {},
  active: { r: 1, c: 0 },
  anchor: { r: 1, c: 0 },
  editing: null,
  clip: null,
  zoom: 1,
  frozen: true,
  gridlines: true,
  formulaBar: true,
  showFormulas: false,
  view: { rows: 200, cols: 26 },
  colX: [0],
  vis: null,
  filter: { on: false, hidden: {}, cond: {} },
  filtered: false,
  rowY: null,
  painter: null,
  trace: null,
  circles: null,
  showNotes: false,
  files: {},
  find: { open: false, replace: false, query: '', with: '', matchCase: false, whole: false },
  menu: null,
  mode: 'ready',
};
/** The selection; a merged area it touches is taken whole, as in Excel. */
const sel = () => {
  const box = { r0: Math.min(S.anchor.r, S.active.r), r1: Math.max(S.anchor.r, S.active.r), c0: Math.min(S.anchor.c, S.active.c), c1: Math.max(S.anchor.c, S.active.c) };
  return S.sheet?.merges?.length ? expandToMerges(S.sheet, box) : box;
};
const lang = () => getLanguage();

function applyLook() {
  setLanguage(settings.language);
  const theme = resolveTheme(settings.theme, prefersDark(), settings.customTheme);
  applyTheme(theme);
  applyFont(settings);
  appWindow?.setTheme(theme.dark ? 'dark' : 'light').catch(() => {});
  setTitle();
}

function setTitle() {
  const title = `${t('sheet.title')}${S.name ? ` — ${S.name}` : ''} — MyChartMaster v${VERSION}`;
  document.title = title;
  appWindow?.setTitle(title).catch(() => {});
}

// ───────────────────────── geometry

const DEF_H = 22;
const RH = () => Math.round(DEF_H * S.zoom);
const HEAD_W = () => Math.round(50 * S.zoom);
const units = (text) => [...String(text)].reduce((a, ch) => a + (/[ᄀ-ᇿ⺀-鿿가-힯＀-￯]/.test(ch) ? 1.85 : 1), 0);
const baseWidth = (c) => S.sheet?.widths?.[c] ?? S.autoWidths[c] ?? 88;
const colHidden = (c) => Boolean(S.sheet?.hiddenCols?.[c]);
const widthOf = (c) => (colHidden(c) ? 0 : Math.round(baseWidth(c) * S.zoom));
const heightOf = (r) => Math.round((S.sheet?.heights?.[r] ?? DEF_H) * S.zoom);
/** Rows (from the top) and columns (from the left) that stay in view: Freeze panes, or the top row by default. */
const frozenRows = () => (S.sheet?.freeze ? S.sheet.freeze.rows : S.frozen ? 1 : 0);
const frozenCols = () => S.sheet?.freeze?.cols ?? 0;
/** The top of a row position (rows of their own height add up; otherwise every row is RH()). */
const yOf = (p) => (S.rowY ? S.rowY[Math.max(0, Math.min(p, S.rowY.length - 1))] : p * RH());
/** The row position at a height (content coordinates). */
function posAtY(y) {
  if (!S.rowY) return Math.max(0, Math.floor(y / RH()));
  let lo = 0;
  let hi = S.rowY.length - 2;
  if (hi < 0) return 0;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (S.rowY[mid] <= y) lo = mid; else hi = mid - 1; }
  return lo;
}
/** Heights of the rows shown, added up (only when some row has a height of its own). */
function buildRows() {
  if (!S.sheet?.heights || !Object.keys(S.sheet.heights).length) { S.rowY = null; return; }
  const n = rowCount();
  const y = new Float64Array(n + 1);
  for (let p = 0; p < n; p++) y[p + 1] = y[p] + heightOf(rowAt(p));
  S.rowY = y;
}

function computeAutoWidths() {
  const out = {};
  const cols = Math.max(0, ...S.cells.slice(0, 1).map((r) => r.length), ...S.cells.slice(0, 150).map((r) => r.length));
  for (let c = 0; c < cols; c++) {
    let u = 0;
    for (let r = 0; r < Math.min(S.cells.length, 150); r++) u = Math.max(u, units(display(r, c)));
    out[c] = Math.max(72, Math.min(260, Math.round(26 + 7.4 * u)));
  }
  S.autoWidths = out;
}

function layout() {
  const used = usedSize(S.cells, S.sheet);
  S.view.rows = Math.max(S.view.rows, used.rows + 60, 200);
  S.view.cols = Math.max(S.view.cols, used.cols + 8, 26);
  S.colX = [0];
  for (let c = 0; c < S.view.cols; c++) S.colX.push(S.colX[c] + widthOf(c));
  updateVisible();
  buildRows();
}

/**
 * Rows shown (null: all) — the filter hides rows (unticked values and conditions; the header row always shows) and
 * so do hidden rows (Format › Hide rows).
 */
function updateVisible() {
  const hidden = S.filter.on ? S.filter.hidden : {};
  const cols = Object.keys(hidden).filter((c) => hidden[c]?.length);
  const conds = S.filter.on ? Object.entries(S.filter.cond ?? {}).filter(([, v]) => v?.op) : [];
  const hiddenRows = S.sheet?.hiddenRows ?? {};
  const anyHidden = Object.keys(hiddenRows).length > 0;
  S.filtered = cols.length > 0 || conds.length > 0;
  if (!S.filtered && !anyHidden) { S.vis = null; return; }
  const used = usedSize(S.cells, S.sheet).rows;
  const sets = cols.map((c) => [Number(c), new Set(hidden[c])]);
  const tests = conds.map(([c, cond]) => { const col = Number(c); const values = []; for (let r = 1; r < used; r++) values.push(S.cells[r]?.[col] ?? null); return [col, cond, filterStats(values)]; });
  S.vis = [];
  for (let r = 0; r < S.view.rows; r++) {
    if (hiddenRows[r]) continue;
    if (r > 0 && sets.some(([c, set]) => set.has(display(r, c)))) continue;
    if (r > 0 && r < used && tests.some(([c, cond, st]) => !passesFilter(cond, S.cells[r]?.[c] ?? null, display(r, c), st))) continue;
    S.vis.push(r);
  }
}
const rowCount = () => (S.vis ? S.vis.length : S.view.rows);
const rowAt = (p) => (S.vis ? S.vis[Math.max(0, Math.min(S.vis.length - 1, p))] : p);
function posOf(r) {
  if (!S.vis) return r;
  let lo = 0;
  let hi = S.vis.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (S.vis[mid] < r) lo = mid + 1; else hi = mid; }
  return lo;
}
function colAt(x) {
  let lo = 0;
  let hi = S.view.cols - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (S.colX[mid] <= x) lo = mid; else hi = mid - 1; }
  return lo;
}

// ───────────────────────── values

const fmtOf = (r, c) => S.sheet?.formats?.[cellKey(r, c)] ?? null;
const formulaOf = (r, c) => S.sheet?.formulas?.[cellKey(r, c)] ?? null;
function display(r, c) {
  if (S.showFormulas && formulaOf(r, c)) return formulaOf(r, c);
  const v = S.cells[r]?.[c] ?? null;
  const f = fmtOf(r, c);
  if (f?.fmt === 'custom') return formatCode(v, f.code ?? 'General').text;
  return f?.fmt ? formatValue(v, { type: f.fmt, decimals: f.dec, symbol: f.sym }, lang()) : cellText(v);
}

// ───────────────────────── shell

const cmdButton = (id, glyph, extra = '') => `<button type="button" class="sx-tool ${extra}" data-cmd="${id}" title="${escapeHtml(tipOf(id))}" aria-label="${escapeHtml(labelOf(id))}">${icon(glyph)}</button>`;

function renderShell() {
  root.innerHTML = `<div class="sx" role="application" aria-label="${escapeHtml(t('sheet.title'))}">
    <header class="sx-menubar">
      <span class="sx-brand">${icon('sheetWindow')}<b>${escapeHtml(t('sheet.title'))}</b></span>
      <nav class="sx-menus" role="menubar">${Object.keys(MENUS).map((m) => `<button type="button" class="sx-menu-button" data-menu="${m}" role="menuitem" aria-haspopup="true">${icon(MENU_ICONS[m])}<span>${escapeHtml(t(`sheet.menu.${m}`))}</span></button>`).join('')}</nav>
      <span class="grow"></span>
      <span class="sx-link" data-link></span>
      ${embed
    ? `<button type="button" class="sx-dock button" data-cmd="detach" title="${escapeHtml(tipOf('detach'))}">${icon('detachWindow')}<span>${escapeHtml(t('sheet.detach'))}</span></button>`
    : `<button type="button" class="sx-dock button" data-cmd="dock" title="${escapeHtml(tipOf('dock'))}">${icon('attachWindow')}<span>${escapeHtml(t('sheet.dock'))}</span></button>`}
    </header>
    <div class="sx-toolbar" role="toolbar"></div>
    <div class="sx-tabs" role="tablist"></div>
    <div class="sx-fbar">
      <input class="sx-namebox" type="text" spellcheck="false" autocomplete="off" title="${escapeHtml(t('sheet.nameBoxTip'))}" aria-label="${escapeHtml(t('sheet.nameBox'))}" />
      <span class="sx-fbar-buttons">
        <button type="button" class="sx-tool small" data-cmd="cancelEdit" title="${escapeHtml(t('sheet.cancelEdit'))}" aria-label="${escapeHtml(t('sheet.cancelEdit'))}">${icon('close')}</button>
        <button type="button" class="sx-tool small" data-cmd="commitEdit" title="${escapeHtml(t('sheet.commitEdit'))}" aria-label="${escapeHtml(t('sheet.commitEdit'))}">${icon('check')}</button>
        <button type="button" class="sx-tool small" data-cmd="insertFunction" title="${escapeHtml(tipOf('insertFunction'))}" aria-label="${escapeHtml(labelOf('insertFunction'))}">${icon('functionIcon')}</button>
      </span>
      <input class="sx-formula" type="text" spellcheck="false" autocomplete="off" aria-label="${escapeHtml(t('sheet.formulaBar'))}" title="${escapeHtml(t('sheet.formulaBarTip'))}" />
    </div>
    <div class="sx-main">
    <aside class="sx-panel sx-panel-left" data-panel="left" aria-label="${escapeHtml(t('sheet.panel.workbook'))}"></aside>
    <div class="sx-split" data-split="left" title="${escapeHtml(t('tip.splitter'))}"></div>
    <div class="sx-gridwrap">
      <div class="sx-corner" title="${escapeHtml(t('sheet.selectAll'))}"></div>
      <div class="sx-colhead"><div class="sx-colhead-in"></div></div>
      <div class="sx-rowhead"><div class="sx-rowhead-in"></div></div>
      <div class="sx-body">
        <div class="sx-space"></div>
        <div class="sx-layer"></div>
        <div class="sx-overlay"></div>
        <textarea class="sx-editor" spellcheck="false" autocomplete="off" aria-label="${escapeHtml(t('sheet.cellEditor'))}" rows="1"></textarea>
        <div class="sx-ac" hidden role="listbox"></div>
      </div>
      <div class="sx-cover" hidden></div>
    </div>
    <div class="sx-split" data-split="right" title="${escapeHtml(t('tip.splitter'))}"></div>
    <aside class="sx-panel sx-panel-right" data-panel="right" aria-label="${escapeHtml(t('sheet.panel.cell'))}"></aside>
    </div>
    <footer class="sx-foot">
      <div class="sheet-tabs sx-sheet-tabs" ${embed ? 'hidden' : ''}></div>
      <div class="sx-status"></div>
    </footer>
    <div class="sx-find" hidden></div>
    <div class="sx-pop" hidden></div>
    <div class="sx-modal" hidden></div>
    <div class="sx-toast" aria-live="polite"></div>
  </div>`;
  el = {
    sx: root.querySelector('.sx'),
    toolbar: root.querySelector('.sx-toolbar'),
    link: root.querySelector('[data-link]'),
    namebox: root.querySelector('.sx-namebox'),
    formula: root.querySelector('.sx-formula'),
    fbar: root.querySelector('.sx-fbar'),
    corner: root.querySelector('.sx-corner'),
    colhead: root.querySelector('.sx-colhead-in'),
    rowhead: root.querySelector('.sx-rowhead-in'),
    body: root.querySelector('.sx-body'),
    space: root.querySelector('.sx-space'),
    layer: root.querySelector('.sx-layer'),
    overlay: root.querySelector('.sx-overlay'),
    editor: root.querySelector('.sx-editor'),
    ac: root.querySelector('.sx-ac'),
    cover: root.querySelector('.sx-cover'),
    tabs: root.querySelector('.sx-tabs'),
    status: root.querySelector('.sx-status'),
    sheetTabs: root.querySelector('.sx-sheet-tabs'),
    find: root.querySelector('.sx-find'),
    pop: root.querySelector('.sx-pop'),
    modal: root.querySelector('.sx-modal'),
    toast: root.querySelector('.sx-toast'),
    left: root.querySelector('.sx-panel-left'),
    right: root.querySelector('.sx-panel-right'),
  };
  renderToolbar();
  bind();
  panels = createPanels(panelApi());
  panels.bind();
  panels.layout();
}
let el = null;
let panels = null;

/** What the panels beside the cells need from the editor. */
function panelApi() {
  return {
    S, el: () => el, t, icon, escapeHtml, settings: () => settings, sendSettings, embed,
    sel, fmtOf, formulaOf, display, inputText: (r, c) => inputText(S.cells, S.sheet, r, c), usedSize: () => usedSize(S.cells, S.sheet),
    run, enabled, labelOf, tipOf, commands: () => COMMANDS, select, selectBox, setFormat, changeSheet, apply, toast, focusGrid,
    sheetAction, insertFunction, goToName, setName, swatchStyle, boxStats: (box) => boxStats(S.cells, box), keyLabel,
    baseWidth, heightOf: (r) => S.sheet?.heights?.[r] ?? DEF_H, colHidden, defaultHeight: DEF_H,
    functionCategories: FUNCTION_CATEGORIES, cellStyles: CELL_STYLES, numberFormats: NUMBER_FORMATS,
    setNumberFormat, setValidationRule: (box, rule) => changeSheet(setValidation(S.sheet, box, rule), 'validation'), validationAt: (r, c) => validationAt(S.sheet, r, c),
    setNote: (box, text) => changeSheet(setCellText(S.sheet, 'notes', box, text), 'note'), setLink: (box, url) => changeSheet(setCellText(S.sheet, 'links', box, url), 'link'),
    setSize: (key, list, px) => changeSheet(setSizes(S.sheet, key, list, px), key === 'heights' ? 'height' : 'width'), openLink, layoutGrid: () => { layout(); draw(); },
    addressOf, rangeAddress, columnLetter, formatCode, formatValue, lang,
  };
}

const NUMBER_FORMATS = ['general', 'number', 'thousands', 'currency', 'percent', 'scientific', 'date', 'text', 'custom'];
function renderToolbar() {
  const f = fmtOf(S.active.r, S.active.c) ?? {};
  const group = (html) => `<div class="sx-group">${html}</div>`;
  el.toolbar.innerHTML = [
    group(['newSheet', 'openFile', 'saveFile', 'print'].map((id) => cmdButton(id, COMMANDS[id].icon)).join('')),
    group(['undo', 'redo'].map((id) => cmdButton(id, COMMANDS[id].icon)).join('')),
    group(['cut', 'copy', 'paste', 'formatPainter'].map((id) => cmdButton(id, COMMANDS[id].icon, id === 'formatPainter' && S.painter ? 'on' : '')).join('')),
    group(['bold', 'italic', 'underline'].map((id) => cmdButton(id, COMMANDS[id].icon, f[{ bold: 'b', italic: 'i', underline: 'u', strike: 's' }[id]] ? 'on' : '')).join('')
      + `<label class="sx-tool sx-color" title="${escapeHtml(t('sheet.cmd.textColor'))}">${icon('textColor')}<i style="background:${escapeHtml(f.color ?? 'var(--text)')}"></i><input type="color" data-color="color" value="${escapeHtml(f.color ?? '#c00000')}" aria-label="${escapeHtml(t('sheet.cmd.textColor'))}" /></label>`
      + `<label class="sx-tool sx-color" title="${escapeHtml(t('sheet.cmd.fillColor'))}">${icon('fillColor')}<i style="background:${escapeHtml(f.fill ?? 'transparent')}"></i><input type="color" data-color="fill" value="${escapeHtml(f.fill ?? '#fff2a8')}" aria-label="${escapeHtml(t('sheet.cmd.fillColor'))}" /></label>`),
    group(['alignLeft', 'alignCenter', 'alignRight'].map((id) => cmdButton(id, COMMANDS[id].icon, f.align === { alignLeft: 'left', alignCenter: 'center', alignRight: 'right' }[id] ? 'on' : '')).join('')
      + cmdButton('wrapText', COMMANDS.wrapText.icon, f.wrap ? 'on' : '') + cmdButton('mergeCenter', COMMANDS.mergeCenter.icon)),
    group(['borderMenu', 'condMenu', 'tableMenu', 'cellStyleMenu'].map((id) => cmdButton(id, COMMANDS[id].icon, 'drop')).join('')),
    group(`<select class="sx-select" data-number-format title="${escapeHtml(t('sheet.numberFormat'))}" aria-label="${escapeHtml(t('sheet.numberFormat'))}" data-icon="numberFormat">${NUMBER_FORMATS.map((k) => `<option value="${k}" ${(f.fmt ?? 'general') === k ? 'selected' : ''}>${escapeHtml(t(`sheet.fmt.${k}`))}</option>`).join('')}</select>`
      + ['formatCurrency', 'formatPercent', 'formatThousands', 'decimalMore', 'decimalLess'].map((id) => cmdButton(id, COMMANDS[id].icon)).join('')),
    group(['insertRows', 'deleteRows', 'insertColumns', 'deleteColumns'].map((id) => cmdButton(id, COMMANDS[id].icon)).join('')),
    group(['sortAsc', 'sortDesc', 'filter', 'find'].map((id) => cmdButton(id, COMMANDS[id].icon, id === 'filter' && S.filter.on ? 'on' : '')).join('')),
    group(['autoSum', 'insertFunction'].map((id) => cmdButton(id, COMMANDS[id].icon)).join('')),
    group(`<button type="button" class="sx-tool sx-make-chart" data-cmd="makeChart" title="${escapeHtml(tipOf('makeChart'))}" aria-label="${escapeHtml(labelOf('makeChart'))}">${icon('newChart')}<span>${escapeHtml(t('sheet.makeChartShort'))}</span></button>`),
  ].join('<span class="sx-sep" aria-hidden="true"></span>');
  updateToolbarState();
  keepToolbarWhole();
}

function updateToolbarState() {
  if (!el) return;
  for (const b of el.toolbar.querySelectorAll('[data-cmd]')) b.disabled = !enabled(b.dataset.cmd);
  el.toolbar.classList.toggle('disabled', !S.docId);
  publishUi();
}

// ── One menu bar and one toolbar: in the data editor layout the main window shows the sheet's menus and tools in
// its own (the sheet's rows are hidden). The sheet tells it what there is and what is on / enabled; the main
// window sends the commands back.
const inChartWindow = params.get('host') === 'chart';
const unified = () => embed && !inChartWindow && Boolean(settings.workbook);
const UI_SKIP = new Set(['dock', 'closeWindow', 'detach']);
let uiQueued = false;
let uiCatalogLang = null;
function publishUi() {
  if (!unified() || uiQueued) return;
  uiQueued = true;
  requestAnimationFrame(() => {
    uiQueued = false;
    if (!unified()) return;
    const ids = Object.keys(COMMANDS).filter((id) => !UI_SKIP.has(id));
    const msg = { type: 'sheet-ui', id: S.docId, enabled: {}, checked: {} };
    for (const id of ids) {
      msg.enabled[id] = enabled(id);
      if (COMMANDS[id].checked) msg.checked[id] = Boolean(COMMANDS[id].checked());
    }
    const f = fmtOf(S.active.r, S.active.c) ?? {};
    msg.fmt = { fmt: f.fmt ?? 'general', color: f.color ?? null, fill: f.fill ?? null, painter: Boolean(S.painter), filter: Boolean(S.filter.on) };
    if (uiCatalogLang !== lang()) {
      uiCatalogLang = lang();
      msg.catalog = {
        ids,
        icons: Object.fromEntries(ids.map((id) => [id, COMMANDS[id].icon ?? (COMMANDS[id].swatch ? 'cellStyles' : 'menu')])),
        keys: Object.fromEntries(ids.filter((id) => COMMANDS[id].key).map((id) => [id, COMMANDS[id].key])),
        menus: MENUS,
        drops: { borderMenu: BORDER_ITEMS, condMenu: COND_ITEMS, tableMenu: TABLE_ITEMS, cellStyleMenu: CELL_STYLE_ITEMS },
        numberFormats: NUMBER_FORMATS,
      };
    }
    send(msg);
  });
}
function applyUnified() {
  if (!el) return;
  el.sx.classList.toggle('unified', unified());
  // In the chart window's bottom panel the sheet is a plain data editor: the formula bar and the cells (its commands
  // are in the right-click menus and the keys), without the menu bar, the toolbar or the side panels.
  el.sx.classList.toggle('simple', inChartWindow);
  // The side panels start right under the main window's toolbar: the file tabs and the formula bar go into the
  // middle column, over the cells.
  const main = el.sx.querySelector('.sx-main');
  const wrap = main?.querySelector(':scope > .sx-gridwrap');
  if (unified() && wrap) {
    const center = document.createElement('div');
    center.className = 'sx-center';
    main.insertBefore(center, wrap);
    center.append(el.tabs, el.fbar, wrap);
  }
  el.sx.style.setProperty('--sx-bottom-gap', `${unified() ? S.bottomGap ?? 0 : 0}px`);
  watchFrame();
  if (unified()) publishUi();
}
// The main window lays its chart panel over the bottom of this frame, between the sheet's own panels: it is told
// where the cells are, and it tells how much room to keep free under them.
let frameObserver = null;
function watchFrame() {
  frameObserver?.disconnect();
  frameObserver = null;
  const wrap = el?.sx.querySelector('.sx-main > .sx-center');
  if (!wrap || !unified() || typeof ResizeObserver !== 'function') return;
  let last = '';
  const post = () => {
    const r = wrap.getBoundingClientRect();
    const main = wrap.parentElement.getBoundingClientRect();
    const frame = { left: Math.round(r.left), right: Math.round(document.documentElement.clientWidth - r.right), bottom: Math.round(document.documentElement.clientHeight - main.bottom) };
    const key = `${frame.left},${frame.right},${frame.bottom}`;
    if (key === last) return;
    last = key;
    send({ type: 'sheet-frame', ...frame });
  };
  frameObserver = new ResizeObserver(post);
  frameObserver.observe(wrap);
  frameObserver.observe(document.documentElement);
  for (const p of el.sx.querySelectorAll('.sx-main > .sx-panel')) frameObserver.observe(p);
  frameObserver.observe(el.sx.querySelector('.sx-main'));
  post();
}

/** The window is never narrower than its toolbar (no button is ever hidden). */
let minWidthDone = 0;
function keepToolbarWhole() {
  if (!el) return;
  // In the main window's panel the toolbar wraps onto more rows instead (a panel's tool rows may wrap).
  if (embed) { el.sx.style.minWidth = ''; return; }
  const style = getComputedStyle(el.toolbar);
  // The toolbar does not wrap: its last group's right edge is where its buttons end (also when it is cut off).
  const last = el.toolbar.lastElementChild;
  const toolbar = last ? last.getBoundingClientRect().right - el.toolbar.getBoundingClientRect().left + parseFloat(style.paddingRight) : 0;
  const menubar = [...el.sx.querySelector('.sx-menubar').children].reduce((w, c) => w + (c.classList.contains('sx-link') ? 0 : c.getBoundingClientRect().width), 0) + 60;
  const need = Math.ceil(Math.max(toolbar, menubar) + 2);
  void style;
  if (Math.abs(need - minWidthDone) < 2) return;
  minWidthDone = need;
  // A browser window can be narrower: the page scrolls sideways then (the toolbar is never cut).
  el.sx.style.minWidth = `${Math.max(760, need)}px`;
  if (!desktop) return;
  native.setMinimumSize(Math.max(760, need), 480).catch(() => {});
}

// ───────────────────────── drawing

const ERROR_RE = /^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|CIRC!)$/;
/** The conditional formats' statistics, made again only when the cells or the sheet changed. */
let condMemo = { cells: null, sheet: null, stats: null };
function condCache() {
  if (condMemo.cells === S.cells && condMemo.sheet === S.sheet) return condMemo.stats;
  condMemo = { cells: S.cells, sheet: S.sheet, stats: hasCond(S.sheet) ? condStats(S.cells, S.sheet) : null };
  return condMemo.stats;
}
let drawQueued = false;
const queueDraw = () => { if (drawQueued) return; drawQueued = true; requestAnimationFrame(() => { drawQueued = false; draw(); }); };

function draw() {
  if (!el) return;
  const body = el.body;
  const rh = RH();
  const st = body.scrollTop;
  const sl = body.scrollLeft;
  const vh = body.clientHeight;
  const vw = body.clientWidth;
  // The sheet grows as it is scrolled towards its end.
  if (!S.filtered && posAtY(st + vh) > S.view.rows - 30) { S.view.rows += 200; layout(); }
  if (sl + vw > S.colX[S.view.cols] - 300) { S.view.cols += 10; layout(); }
  const n = rowCount();
  el.sx.style.setProperty('--rh', `${rh}px`);
  el.sx.style.setProperty('--head-w', `${HEAD_W()}px`);
  el.sx.style.setProperty('--zoom', S.zoom);
  const totalW = S.colX[S.view.cols];
  const totalH = yOf(n);
  el.space.style.width = `${totalW}px`;
  el.space.style.height = `${totalH}px`;
  // Frozen panes: the first rows / columns are drawn again over the scrolled cells, where the view is.
  const fr = frozenRows();
  const fc = Math.min(frozenCols(), S.view.cols);
  const FP = Math.min(n, fr > 0 ? posOf(fr) : 0);
  const FH = yOf(FP);
  const FW = S.colX[fc] ?? 0;
  const p0 = Math.max(FP, posAtY(st + FH));
  const p1 = Math.min(n - 1, posAtY(st + vh));
  const c0 = Math.max(fc, colAt(sl + FW));
  const c1 = colAt(sl + vw);
  const html = [];
  const cstats = condCache();
  const lineColor = getComputedStyle(el.sx).getPropertyValue('--text').trim() || '#1f2328';
  const merges = S.sheet?.merges ?? [];
  const covered = new Set();
  for (const m of merges) for (let r = m.r0; r <= m.r1; r++) for (let c = m.c0; c <= m.c1; c++) covered.add(`${r},${c}`);
  const cell = (r, c, x, y, w, h, extra = '') => {
    const v = S.cells[r]?.[c] ?? null;
    const f = fmtOf(r, c);
    const key = cellKey(r, c);
    const formula = formulaOf(r, c);
    const text = display(r, c);
    const num = typeof v === 'number' && !(S.showFormulas && formula);
    const cls = ['sx-cell'];
    if (extra) cls.push(extra);
    if (r === 0) cls.push('head');
    if (num) cls.push('num');
    if (typeof v === 'string' && ERROR_RE.test(v)) cls.push('err');
    if (f?.b) cls.push('b');
    if (f?.i) cls.push('i');
    if (f?.u) cls.push('u');
    if (f?.s) cls.push('s');
    if (f?.align) cls.push(`al-${f.align}`);
    if (f?.wrap) cls.push('wrap');
    if (f?.va) cls.push(`va-${f.va}`);
    if (formula) cls.push('fx');
    const note = S.sheet?.notes?.[key];
    const link = S.sheet?.links?.[key];
    if (note) cls.push('has-note');
    if (link) cls.push('link');
    const codeColor = f?.fmt === 'custom' && !f.color ? formatCode(v, f.code ?? 'General').color : null;
    // Conditional formats paint over the cell's own fill and colour; a data bar is a gradient behind the text.
    const cond = f?.cf && cstats ? condStyle(f.cf, v, cstats[f.cf.g]) : null;
    const fill = cond?.fill ?? f?.fill;
    const color = cond?.color ?? (f?.color || codeColor);
    const bar = cond?.bar != null ? `background:linear-gradient(90deg, ${cond.barColor}b0 0, ${cond.barColor}55 ${Math.round(cond.bar * 100)}%, ${fill ?? 'var(--surface)'} ${Math.round(cond.bar * 100)}%);` : '';
    const shadow = f?.bd ? `box-shadow:${borderShadow(f, lineColor)};` : '';
    const font = `${f?.fs ? `font-size:${Math.round(f.fs * S.zoom * 10) / 10}px;` : ''}${f?.ff ? `font-family:${escapeHtml(f.ff)};` : ''}${f?.ind ? `padding-left:${Math.round((5 + f.ind * 10) * S.zoom)}px;` : ''}`;
    const style = `left:${x}px;top:${y}px;width:${w}px;height:${h}px;${color ? `color:${color};` : ''}${bar || (fill ? `background:${fill};` : '')}${shadow}${font}`;
    const filter = r === 0 && S.filter.on && c < usedSize(S.cells, S.sheet).cols ? `<button type="button" class="sx-fbtn ${S.filter.hidden[c]?.length || S.filter.cond?.[c]?.op ? 'active' : ''}" data-filter-col="${c}" title="${escapeHtml(t('sheet.filterTip'))}" aria-label="${escapeHtml(t('sheet.filterTip'))}">${icon(S.filter.hidden[c]?.length || S.filter.cond?.[c]?.op ? 'filter' : 'caretDown')}</button>` : '';
    const tip = [formula, note ? `${t('sheet.noteTip')}: ${note}` : '', link ? `${t('sheet.linkTip')}: ${link}` : ''].filter(Boolean).join('\n');
    return `<div class="${cls.join(' ')}" style="${style}" data-r="${r}" data-c="${c}"${tip ? ` title="${escapeHtml(tip)}"` : ''}><span>${escapeHtml(text)}</span>${filter}</div>`;
  };
  // One region of cells (rows by position, columns) at an offset; merged areas are drawn after, whole.
  const region = (pa, pb, ca, cb, dx, dy, extra) => {
    for (let p = pa; p <= pb; p++) {
      const r = rowAt(p);
      const y = yOf(p) + dy;
      const h = yOf(p + 1) - yOf(p);
      for (let c = ca; c <= cb; c++) {
        const w = widthOf(c);
        if (!w || covered.has(`${r},${c}`)) continue;
        html.push(cell(r, c, S.colX[c] + dx, y, w, h, extra(r, c)));
      }
    }
  };
  const edge = (r, c) => [r < fr ? 'frozen' : '', r === fr - 1 ? 'frozen-edge' : '', c < fc ? 'frozen-c' : '', c === fc - 1 ? 'frozen-c-edge' : ''].filter(Boolean).join(' ');
  region(p0, p1, c0, c1, 0, 0, edge);
  if (FP > 0) {
    html.push(`<div class="sx-frozen-bg" style="top:${st}px;height:${FH}px;width:${totalW}px"></div>`);
    region(0, FP - 1, c0, c1, 0, st, edge);
  }
  if (fc > 0) {
    html.push(`<div class="sx-frozen-bg col" style="left:${sl}px;width:${FW}px;height:${totalH}px"></div>`);
    region(p0, p1, 0, fc - 1, sl, 0, edge);
    if (FP > 0) region(0, FP - 1, 0, fc - 1, sl, st, edge);
  }
  // Merged areas: their first cell drawn over the whole area.
  for (const m of merges) {
    const pa = posOf(m.r0);
    const pb = posOf(m.r1);
    const pinnedR = m.r0 < fr;
    const pinnedC = m.c0 < fc;
    const y = yOf(pa) + (pinnedR ? st : 0);
    const h = yOf(Math.min(n, pb + (rowAt(pb) === m.r1 ? 1 : 0))) - yOf(pa);
    const x = S.colX[m.c0] + (pinnedC ? sl : 0);
    const w = S.colX[Math.min(m.c1 + 1, S.view.cols)] - S.colX[m.c0];
    if (h <= 0 || w <= 0) continue;
    if (!pinnedR && (y + h < st + FH || y > st + vh)) continue;
    if (!pinnedC && (x + w < sl + FW || x > sl + vw)) continue;
    html.push(cell(m.r0, m.c0, x, y, w, h, `merged ${edge(m.r1, m.c1)}`));
  }
  el.layer.innerHTML = html.join('');
  el.sx.classList.toggle('no-grid', !S.gridlines);
  el.sx.classList.toggle('no-fbar', !S.formulaBar);
  el.sx.classList.toggle('painting', Boolean(S.painter));
  // Column letters and row numbers follow the scroll.
  const s = sel();
  const fullRows = s.c0 === 0 && s.c1 >= S.view.cols - 1;
  const fullCols = s.r0 === 0 && s.r1 >= S.view.rows - 1;
  const heads = [];
  const colHead = (c, dx, extra) => { const w = widthOf(c); if (!w) return; heads.push(`<div class="sx-ch ${c >= s.c0 && c <= s.c1 ? (fullCols ? 'all' : 'on') : ''} ${extra} ${colHidden(c + 1) ? 'before-hidden' : ''}" style="left:${S.colX[c] + dx}px;width:${w}px" data-col="${c}">${columnLetter(c)}<i class="sx-resize" data-resize="${c}"></i></div>`); };
  for (let c = c0; c <= c1; c++) colHead(c, 0, '');
  for (let c = 0; c < fc; c++) colHead(c, sl, `frozen ${c === fc - 1 ? 'frozen-c-edge' : ''}`);
  el.colhead.innerHTML = heads.join('');
  el.colhead.style.transform = `translateX(${-sl}px)`;
  el.colhead.style.width = `${totalW}px`;
  const rows = [];
  const rowHead = (p, dy, extra) => { const r = rowAt(p); const h = yOf(p + 1) - yOf(p); rows.push(`<div class="sx-rh ${r >= s.r0 && r <= s.r1 ? (fullRows ? 'all' : 'on') : ''} ${S.filtered && r > 0 ? 'filtered' : ''} ${extra} ${S.sheet?.hiddenRows?.[r + 1] ? 'before-hidden' : ''}" style="top:${yOf(p) + dy}px;height:${h}px" data-row="${r}">${r + 1}<i class="sx-rresize" data-rresize="${r}"></i></div>`); };
  for (let p = p0; p <= p1; p++) rowHead(p, 0, '');
  for (let p = 0; p < FP; p++) rowHead(p, st, `frozen ${p === FP - 1 ? 'frozen-edge' : ''}`);
  el.rowhead.innerHTML = rows.join('');
  el.rowhead.style.transform = `translateY(${-st}px)`;
  drawOverlay();
}

function rectOf(box) {
  const st = el.body.scrollTop;
  const sl = el.body.scrollLeft;
  const fr = frozenRows();
  const fc = frozenCols();
  const top = (r) => yOf(posOf(r)) + (r < fr ? st : 0);
  const bottom = (r) => { const p = posOf(r); return yOf(rowAt(p) === r ? p + 1 : p) + (r < fr ? st : 0); };
  const left = (c) => (S.colX[Math.min(c, S.view.cols)] ?? 0) + (c < fc ? sl : 0);
  const right = (c) => (S.colX[Math.min(c + 1, S.view.cols)] ?? 0) + (c < fc ? sl : 0);
  const y0 = top(box.r0);
  const x0 = left(box.c0);
  return { x: x0, y: y0, w: Math.max(0, right(box.c1) - x0), h: Math.max(2, bottom(box.r1) - y0) };
}

const REF_COLORS = ['#2f6fdf', '#d9480f', '#2b8a3e', '#ae3ec9', '#c2255c', '#0c8599'];
function drawOverlay() {
  const parts = [];
  const box = (b, cls, extra = '') => { const r = rectOf(b); return `<div class="${cls}" style="left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;${extra}"></div>`; };
  // References of the formula being typed, each in its colour.
  const text = S.editing ? S.editing.text : null;
  if (text && isFormula(text)) formulaRanges(text, { rows: S.view.rows, cols: S.view.cols }).forEach((b, i) => parts.push(box(b, 'sx-ref', `--ref:${REF_COLORS[i % REF_COLORS.length]}`)));
  if (S.clip?.marquee) parts.push(box(S.clip.marquee, 'sx-marquee'));
  const s = sel();
  if (s.r0 !== s.r1 || s.c0 !== s.c1) parts.push(box(s, 'sx-sel'));
  if (S.fillDrag) parts.push(box(S.fillDrag, 'sx-filltarget'));
  const activeBox = mergeAt(S.sheet, S.active.r, S.active.c) ?? { r0: S.active.r, r1: S.active.r, c0: S.active.c, c1: S.active.c };
  parts.push(box(activeBox, 'sx-active'));
  if (!S.editing) { const r = rectOf(s); parts.push(`<div class="sx-handle" data-fill-handle style="left:${r.x + r.w - 4}px;top:${r.y + r.h - 4}px" title="${escapeHtml(t('sheet.fillHandle'))}"></div>`); }
  // A list rule on the active cell: its drop-down button (Alt+↓ opens it too).
  const rule = !S.editing && validationAt(S.sheet, S.active.r, S.active.c);
  if (rule?.type === 'list' && rule.dropdown !== false) { const r = rectOf(activeBox); parts.push(`<button type="button" class="sx-dd" data-valid-dd style="left:${r.x + r.w + 1}px;top:${r.y}px;height:${r.h}px" title="${escapeHtml(t('sheet.valid.pick'))}" aria-label="${escapeHtml(t('sheet.valid.pick'))}">${icon('caretDown')}</button>`); }
  // Data › Circle invalid data.
  for (const c of S.circles ?? []) parts.push(box({ r0: c.r, r1: c.r, c0: c.c, c1: c.c }, 'sx-circle'));
  // Formulas › Trace precedents / dependents: the cells in a dashed box, an arrow to (or from) the active cell.
  if (S.trace) {
    const to = rectOf({ r0: S.trace.r, r1: S.trace.r, c0: S.trace.c, c1: S.trace.c });
    const lines = [];
    for (const b of S.trace.boxes) {
      const r = rectOf(b);
      parts.push(`<div class="sx-trace ${S.trace.kind}" style="left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px"></div>`);
      const a = { x: r.x + Math.min(r.w, 40) / 2, y: r.y + Math.min(r.h, 22) / 2 };
      const z = { x: to.x + 8, y: to.y + to.h / 2 };
      lines.push(S.trace.kind === 'dep' ? [z, a] : [a, z]);
    }
    const W = S.colX[S.view.cols];
    const H = yOf(rowCount());
    parts.push(`<svg class="sx-arrows" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs><marker id="sx-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z"/></marker></defs>${lines.map(([a, z]) => `<circle cx="${a.x}" cy="${a.y}" r="3"/><line x1="${a.x}" y1="${a.y}" x2="${z.x}" y2="${z.y}" marker-end="url(#sx-arrow)"/>`).join('')}</svg>`);
  }
  // Review › Show all notes.
  if (S.showNotes) {
    for (const [key, text] of Object.entries(S.sheet?.notes ?? {})) {
      const [r, c] = key.split(',').map(Number);
      const rr = rectOf({ r0: r, r1: r, c0: c, c1: c });
      parts.push(`<div class="sx-note-box" style="left:${rr.x + rr.w + 6}px;top:${rr.y}px">${escapeHtml(text)}</div>`);
    }
  }
  el.overlay.innerHTML = parts.join('');
  placeEditor();
}

function placeEditor() {
  const e = S.editing;
  const er = e?.r ?? S.active.r;
  const ec = e?.c ?? S.active.c;
  const r = rectOf(mergeAt(S.sheet, er, ec) ?? { r0: er, r1: er, c0: ec, c1: ec });
  const ed = el.editor;
  ed.style.left = `${r.x}px`;
  ed.style.top = `${r.y}px`;
  ed.style.minWidth = `${r.w}px`;
  ed.style.height = `${e ? Math.max(r.h, Math.min(220, ed.scrollHeight)) : r.h}px`;
  if (e) {
    ed.style.width = `${Math.max(r.w, Math.min(560, 18 + textWidthOf(ed.value)))}px`;
  } else ed.style.width = `${r.w}px`;
  el.sx.classList.toggle('editing', Boolean(e));
}
function textWidthOf(text) {
  const canvas = textWidthOf.canvas ?? (textWidthOf.canvas = document.createElement('canvas'));
  const context = canvas.getContext('2d');
  context.font = getComputedStyle(el.editor).font;
  return Math.max(...String(text).split('\n').map((line) => context.measureText(line).width));
}

function renderFormulaBar() {
  publishUi();
  if (!el) return;
  el.namebox.value = S.dragInfo ?? (sel().r0 !== sel().r1 || sel().c0 !== sel().c1 ? `${addressOf(S.active.r, S.active.c)}` : addressOf(S.active.r, S.active.c));
  if (document.activeElement !== el.formula) el.formula.value = S.editing ? S.editing.text : inputText(S.cells, S.sheet, S.active.r, S.active.c);
}

function renderStatus() {
  if (!el) return;
  const s = sel();
  const stats = s.r0 !== s.r1 || s.c0 !== s.c1 ? boxStats(S.cells, s) : null;
  const nf = (x) => (x == null ? '' : Number.isInteger(x) ? x.toLocaleString(lang() === 'en' ? 'en-US' : 'ko-KR') : x.toLocaleString(lang() === 'en' ? 'en-US' : 'ko-KR', { maximumFractionDigits: 6 }));
  const items = stats ? [
    stats.numbers ? `<span title="${escapeHtml(t('sheet.stat.average'))}">${escapeHtml(t('sheet.stat.average'))}: <b>${escapeHtml(nf(stats.average))}</b></span>` : '',
    `<span>${escapeHtml(t('sheet.stat.count'))}: <b>${stats.count}</b></span>`,
    stats.numbers ? `<span>${escapeHtml(t('sheet.stat.sum'))}: <b>${escapeHtml(nf(stats.sum))}</b></span>` : '',
    stats.numbers > 1 ? `<span>${escapeHtml(t('sheet.stat.min'))}: <b>${escapeHtml(nf(stats.min))}</b></span><span>${escapeHtml(t('sheet.stat.max'))}: <b>${escapeHtml(nf(stats.max))}</b></span>` : '',
  ].filter(Boolean).join('') : '';
  const used = usedSize(S.cells, S.sheet);
  el.status.innerHTML = `<span class="sx-mode">${escapeHtml(t(`sheet.mode.${S.mode}`))}</span>
    ${S.filtered && S.vis ? `<span class="sx-filtered">${icon('filter')}${escapeHtml(t('sheet.filtered', { shown: S.vis.filter((r) => r > 0 && r < used.rows).length, total: Math.max(0, used.rows - 1) }))}</span>` : ''}
    <span class="grow"></span><span class="sx-stats">${items}</span>
    <span class="sx-size">${escapeHtml(t('sheet.size', { rows: Math.max(0, used.rows - 1), cols: used.cols }))}</span>
    <span class="sx-zoom">${cmdButton('zoomOut', 'zoomOut', 'small')}<input type="range" min="50" max="200" step="10" value="${Math.round(S.zoom * 100)}" data-zoom aria-label="${escapeHtml(t('sheet.zoom'))}" title="${escapeHtml(t('sheet.zoom'))}" /><button type="button" class="sx-zoom-value" data-cmd="zoom100" title="${escapeHtml(tipOf('zoom100'))}">${Math.round(S.zoom * 100)}%</button>${cmdButton('zoomIn', 'zoomIn', 'small')}</span>`;
}

function renderTabs() {
  if (!el) return;
  const keep = el.tabs.querySelector('.sx-tabs-strip')?.scrollLeft ?? 0;
  el.tabs.innerHTML = `<div class="sx-tabs-strip">${S.docs.map((d) => `<div class="sx-tab ${d.id === S.docId ? 'active' : ''}" data-tab="${escapeHtml(d.id)}" role="tab" aria-selected="${d.id === S.docId}" title="${escapeHtml(t('sheet.tabTip', { name: d.name }))}">${icon('sheetWindow')}<span>${escapeHtml(d.name.replace(/\.mychart$/i, ''))}${d.dirty ? ' •' : ''}</span><button type="button" class="sx-tab-close" data-tab-close="${escapeHtml(d.id)}" title="${escapeHtml(t('sheet.closeTab', { name: d.name }))}" aria-label="${escapeHtml(t('sheet.closeTab', { name: d.name }))}">${icon('close')}</button></div>`).join('')}
    <button type="button" class="sx-tab-add" data-cmd="newSheet" title="${escapeHtml(tipOf('newSheet'))}" aria-label="${escapeHtml(labelOf('newSheet'))}">${icon('plus')}</button></div>
    <span class="sx-tabs-nav">
      <button type="button" class="sx-tabs-scroll" data-tabs-scroll="-1" title="${escapeHtml(t('tabs.left'))}" aria-label="${escapeHtml(t('tabs.left'))}">${icon('chevronLeft')}</button>
      <button type="button" class="sx-tabs-scroll" data-tabs-scroll="1" title="${escapeHtml(t('tabs.right'))}" aria-label="${escapeHtml(t('tabs.right'))}">${icon('chevronRight')}</button>
    </span>`;
  const strip = el.tabs.querySelector('.sx-tabs-strip');
  strip.scrollLeft = keep;
  strip.addEventListener('scroll', updateTabsNav, { passive: true });
  // The active tab is always in view.
  const active = strip.querySelector('.sx-tab.active');
  if (active) {
    if (active.offsetLeft < strip.scrollLeft) strip.scrollLeft = active.offsetLeft;
    else if (active.offsetLeft + active.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = active.offsetLeft + active.offsetWidth - strip.clientWidth;
  }
  updateTabsNav();
}

/** "<" ">" at the right end of the tab row: on only when there are tabs out of view on that side. */
function updateTabsNav() {
  const strip = el?.tabs.querySelector('.sx-tabs-strip');
  if (!strip) return;
  const [left, right] = el.tabs.querySelectorAll('[data-tabs-scroll]');
  left.disabled = strip.scrollLeft <= 0;
  right.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
}

function scrollTabs(direction) {
  const strip = el.tabs.querySelector('.sx-tabs-strip');
  strip.scrollLeft += direction * Math.max(140, strip.clientWidth * 0.6);
  updateTabsNav();
}

function renderLink() {
  if (!el) return;
  el.link.innerHTML = S.connected
    ? `${icon('link')}<span>${escapeHtml(S.docId ? t('sheet.linked', { name: S.name }) : t('sheet.noChart'))}</span>`
    : `${icon('unlink')}<span>${escapeHtml(t('sheet.notLinked'))}</span>`;
  el.link.classList.toggle('off', !S.connected);
  el.cover.hidden = Boolean(S.docId) && S.connected;
  if (!el.cover.hidden) {
    el.cover.innerHTML = `<div class="sx-cover-card">${icon(S.connected ? 'sheetWindow' : 'unlink')}<p>${escapeHtml(S.connected ? t('sheet.noChartText') : S.waiting ? t('sheet.connecting') : t('sheet.notLinkedText'))}</p>
      <div class="sx-cover-buttons">${S.connected ? `<button type="button" class="button primary" data-cmd="newSheet">${icon('plus')}<span>${escapeHtml(labelOf('newSheet'))}</span></button><button type="button" class="button" data-cmd="openFile">${icon('folderOpen')}<span>${escapeHtml(labelOf('openFile'))}</span></button>` : `<button type="button" class="button" data-cmd="reconnect">${icon('refresh')}<span>${escapeHtml(t('sheet.reconnect'))}</span></button>`}</div></div>`;
  }
}

function renderAll() {
  if (!el) return;
  layout();
  draw();
  renderFormulaBar();
  renderStatus();
  renderTabs();
  renderSheetBar();
  renderLink();
  renderToolbar();
  panels?.render();
  setTitle();
}

/** The sheets of the file (tabs under the cells; in the main window's data panel the panel shows them instead). */
function renderSheetBar() {
  if (embed || !el.sheetTabs) return;
  el.sheetTabs.hidden = !S.sheets || !S.docId;
  if (S.sheets && S.docId) renderSheetTabs(el.sheetTabs, S.sheets, t);
}
const sheetAction = (action, index = S.sheets?.active ?? 0) => { if (S.editing) commitEdit(); send({ type: 'sheet', id: S.docId, action, index }); };

function refreshSelection() {
  drawOverlay();
  // Headers mark the selected rows and columns.
  draw();
  renderFormulaBar();
  renderStatus();
  renderToolbar();
  panels?.renderRight();
  reportSelection();
}

/** Embedded: the main window learns the selection (its row and column commands act on it). */
function reportSelection() {
  if (!embed || !S.docId) return;
  clearTimeout(reportSelection.timer);
  reportSelection.timer = setTimeout(() => send({ type: 'selection', id: S.docId, active: S.active, box: sel() }), 40);
}

// ───────────────────────── selection and scrolling

function select(r, c, { extend = false, reveal = true } = {}) {
  r = Math.max(0, r);
  c = Math.max(0, c);
  while (colHidden(c) && c < S.view.cols + 50) c++;
  if (S.sheet?.hiddenRows?.[r]) { const p = posOf(r); r = rowAt(Math.min(rowCount() - 1, p)); }
  if (!extend) { const m = mergeAt(S.sheet, r, c); if (m) { r = m.r0; c = m.c0; } }
  if (r >= S.view.rows - 1 || c >= S.view.cols - 1) { S.view.rows = Math.max(S.view.rows, r + 60); S.view.cols = Math.max(S.view.cols, c + 8); layout(); }
  S.active = { r, c };
  if (!extend) S.anchor = { r, c };
  S.dragInfo = null;
  if (reveal) revealCell(r, c);
  refreshSelection();
}

function selectBox(box, active = { r: box.r0, c: box.c0 }) {
  S.anchor = { r: box.r0 === active.r ? box.r1 : box.r0, c: box.c0 === active.c ? box.c1 : box.c0 };
  S.active = { ...active };
  if (box.r0 === box.r1 && box.c0 === box.c1) S.anchor = { ...active };
  revealCell(active.r, active.c);
  refreshSelection();
}

function revealCell(r, c) {
  const body = el.body;
  const fr = frozenRows();
  const fc = frozenCols();
  const FH = fr > 0 ? yOf(posOf(fr)) : 0;
  const FW = S.colX[Math.min(fc, S.view.cols)] ?? 0;
  if (r >= fr) {
    const p = posOf(r);
    const y = yOf(p);
    const h = yOf(p + 1) - y;
    if (y < body.scrollTop + FH) body.scrollTop = Math.max(0, y - FH);
    else if (y + h > body.scrollTop + body.clientHeight) body.scrollTop = y + h - body.clientHeight;
  }
  if (c >= fc) {
    const x = S.colX[c] ?? 0;
    const w = widthOf(c);
    if (x < body.scrollLeft + FW) body.scrollLeft = Math.max(0, x - FW);
    else if (x + w > body.scrollLeft + body.clientWidth) body.scrollLeft = x + w - body.clientWidth;
  }
}

/** The cell under a point of the window (frozen panes first; a merged area answers with its first cell). */
function cellAt(clientX, clientY) {
  const box = el.body.getBoundingClientRect();
  const st = el.body.scrollTop;
  const sl = el.body.scrollLeft;
  const fr = frozenRows();
  const fc = frozenCols();
  const FH = fr > 0 ? yOf(posOf(fr)) : 0;
  const FW = S.colX[Math.min(fc, S.view.cols)] ?? 0;
  const xv = Math.max(0, clientX - box.left);
  const yv = clientY - box.top;
  const c = fc && xv < FW ? colAt(xv) : colAt(xv + sl);
  const y = fr && yv >= 0 && yv < FH ? yv : Math.max(0, yv) + st;
  const r = rowAt(Math.min(rowCount() - 1, posAtY(y)));
  const m = mergeAt(S.sheet, r, c);
  return m ? { r: m.r0, c: m.c0 } : { r, c };
}

// ───────────────────────── editing

function beginEdit(mode = 'enter', text = null, { bar = false } = {}) {
  if (!S.docId) return;
  const m = mergeAt(S.sheet, S.active.r, S.active.c);
  if (m) S.active = { r: m.r0, c: m.c0 };
  const { r, c } = S.active;
  if (lockedAt(S.sheet, r, c)) { toast(t('sheet.protected'), 'error'); if (bar) el.formula.blur(); return; }
  const original = inputText(S.cells, S.sheet, r, c);
  S.editing = { r, c, mode, original, text: text ?? original, bar };
  S.mode = mode === 'enter' ? 'enter' : 'edit';
  el.editor.value = S.editing.text;
  if (!bar) {
    el.editor.focus({ preventScroll: true });
    const end = el.editor.value.length;
    el.editor.setSelectionRange(end, end);
  }
  renderFormulaBar();
  drawOverlay();
  renderStatus();
}

function editText(text, from) {
  if (!S.editing) return;
  S.editing.text = text;
  if (from !== el.editor) el.editor.value = text;
  if (from !== el.formula) el.formula.value = text;
  S.pointing = null;
  drawOverlay();
  updateAutocomplete(from);
}

function commitEdit({ move = null } = {}) {
  const e = S.editing;
  if (!e) return;
  S.editing = null;
  S.mode = 'ready';
  hideAutocomplete();
  el.editor.value = '';
  const text = e.text;
  if (text !== e.original) {
    // An unfinished formula gets its closing brackets, as in Excel.
    let input = text;
    if (isFormula(input)) { const open = (input.match(/\(/g) ?? []).length - (input.match(/\)/g) ?? []).length; if (open > 0) input += ')'.repeat(open); }
    // Data validation: a stop rule keeps the entry open (Retry) or drops it (Cancel); a warning only tells.
    const rule = e.r > 0 && !isFormula(input) ? validationAt(S.sheet, e.r, e.c) : null;
    if (rule && !passesRule(rule, parseInput(input), { cells: S.cells, sheet: S.sheet, at: { r: e.r, c: e.c } })) {
      const message = rule.msg || t(`sheet.valid.bad.${rule.type}`, { a: rule.a ?? '', b: rule.b ?? '', list: listItems(rule, S.cells, S.sheet).join(', ') });
      if (rule.strict !== false) {
        S.editing = e;
        S.mode = e.mode === 'enter' ? 'enter' : 'edit';
        el.editor.value = text;
        dialog({ title: t('sheet.valid.title'), glyph: 'dataValidation', body: `<p class="sx-dialog-note sx-valid-stop">${icon('error')}<span>${escapeHtml(message)}</span></p>`, ok: () => { setTimeout(() => { el.editor.focus({ preventScroll: true }); el.editor.select(); }, 0); return true; }, cancel: () => setTimeout(() => cancelEdit(), 0), okLabel: t('sheet.valid.retry') });
        drawOverlay();
        return;
      }
      toast(message, 'error');
    }
    apply(setInput(S.cells, S.sheet, e.r, e.c, input), e.r === 0 ? 'rename' : 'edit');
  }
  if (move) select(e.r + move[0], e.c + move[1]);
  else refreshSelection();
  focusGrid();
}

function cancelEdit() {
  if (!S.editing) return;
  S.editing = null;
  S.mode = 'ready';
  hideAutocomplete();
  el.editor.value = '';
  refreshSelection();
  focusGrid();
}

const focusGrid = () => el?.editor.focus({ preventScroll: true });

/** While a formula is typed, a click (or drag) on cells puts their address into it. */
function canPoint() {
  const e = S.editing;
  if (!e || !isFormula(e.text)) return false;
  const input = e.bar ? el.formula : el.editor;
  const before = e.text.slice(0, input.selectionStart ?? e.text.length).trimEnd();
  return S.pointing != null || /[=(,;+\-*/^&<>:]$/.test(before);
}
function pointAt(box) {
  const e = S.editing;
  const input = e.bar ? el.formula : el.editor;
  const ref = rangeAddress(box);
  if (!S.pointing) {
    const at = input.selectionStart ?? e.text.length;
    S.pointing = { start: at, end: at };
  }
  const { start, end } = S.pointing;
  const text = e.text.slice(0, start) + ref + e.text.slice(end);
  S.pointing = { start, end: start + ref.length };
  e.text = text;
  el.editor.value = text;
  el.formula.value = text;
  input.setSelectionRange(start + ref.length, start + ref.length);
  S.mode = 'point';
  drawOverlay();
  renderStatus();
}

// ── function names while typing a formula
function updateAutocomplete(input) {
  const e = S.editing;
  if (!e || !isFormula(e.text)) return hideAutocomplete();
  const target = input ?? el.editor;
  const before = e.text.slice(0, target.selectionStart ?? e.text.length);
  const m = /([A-Za-z][A-Za-z0-9.]*)$/.exec(before);
  if (!m || /[A-Za-z]{1,3}\d+$/.test(before)) return hideAutocomplete();
  const word = m[1].toUpperCase();
  const list = FUNCTION_NAMES.filter((n) => n.startsWith(word)).slice(0, 10);
  if (!list.length) return hideAutocomplete();
  S.ac = { word, list, index: 0, target };
  const r = rectOf({ r0: e.r, r1: e.r, c0: e.c, c1: e.c });
  el.ac.hidden = false;
  el.ac.style.left = `${r.x}px`;
  el.ac.style.top = `${r.y + r.h + 2}px`;
  drawAutocomplete();
  return undefined;
}
function drawAutocomplete() {
  el.ac.innerHTML = S.ac.list.map((n, i) => `<div class="sx-ac-item ${i === S.ac.index ? 'on' : ''}" data-ac="${n}" role="option" aria-selected="${i === S.ac.index}">${icon('functionIcon')}<b>${n}</b><span>${escapeHtml(t(`sheet.fn.${n}`, null, ''))}</span></div>`).join('');
}
function hideAutocomplete() { S.ac = null; if (el) el.ac.hidden = true; }
function acceptAutocomplete(name = S.ac?.list[S.ac.index]) {
  const e = S.editing;
  if (!e || !name) return;
  const input = S.ac?.target ?? el.editor;
  const at = input.selectionStart ?? e.text.length;
  const before = e.text.slice(0, at).replace(/[A-Za-z][A-Za-z0-9.]*$/, '');
  const text = `${before}${name}(${e.text.slice(at)}`;
  const caret = before.length + name.length + 1;
  hideAutocomplete();
  editText(text, null);
  input.focus({ preventScroll: true });
  input.setSelectionRange(caret, caret);
  hideAutocomplete();
}

// ───────────────────────── changes (all go to the main window)

/** Takes a new state of the sheet: normalizes it through the table, redraws, and sends it to the chart. */
function apply({ cells, sheet }, label = 'edit', { quiet = false } = {}) {
  if (!S.docId) return;
  const extras = normalizeSheet(sheet);
  const table = tableFromCells(cells, extras);
  S.cells = sheetCells(table);
  // Formula cells outside the table still show their results.
  for (const key of Object.keys(extras?.formulas ?? {})) { const [r, c] = key.split(',').map(Number); if (cells[r]?.[c] != null) { while (S.cells.length <= r) S.cells.push([]); S.cells[r][c] = cells[r][c]; } }
  S.sheet = extras ?? emptySheet();
  S.canUndo = true;
  send({ type: 'edit', id: S.docId, page: S.page ?? 0, table, sheet: extras, label });
  layout();
  updateVisible();
  draw();
  renderFormulaBar();
  renderStatus();
  panels?.render();
  if (!quiet) updateToolbarState();
}

/** A message from the main window. */
function receive(m) {
  if (!m || typeof m !== 'object') return;
  switch (m.type) {
    case 'doc': {
      // Another chart, or another sheet of the same file: the view starts again at A1.
      const changedDoc = m.id !== S.docId || (m.page ?? 0) !== (S.page ?? 0);
      S.page = m.page ?? 0;
      S.sheets = m.sheets ?? null;
      S.connected = true;
      S.waiting = false;
      S.docId = m.id;
      S.name = m.name ?? '';
      S.title = m.title ?? '';
      S.docs = Array.isArray(m.docs) ? m.docs : [];
      S.canUndo = Boolean(m.canUndo);
      S.canRedo = Boolean(m.canRedo);
      const table = m.table && Array.isArray(m.table.columns) && Array.isArray(m.table.rows) ? m.table : { columns: [{ name: 'A' }], rows: [] };
      S.cells = sheetCells({ columns: table.columns.map((c) => ({ name: String(c?.name ?? '') })), rows: table.rows.map((r) => (Array.isArray(r) ? r : [])) });
      S.sheet = normalizeSheet(m.sheet) ?? emptySheet();
      if (S.editing && (changedDoc || inputText(S.cells, S.sheet, S.editing.r, S.editing.c) !== S.editing.original)) cancelEdit();
      if (changedDoc) {
        S.active = { r: 1, c: 0 };
        S.anchor = { r: 1, c: 0 };
        S.clip = S.clip && { ...S.clip, marquee: null };
        S.filter = { on: false, hidden: {}, cond: {} };
        S.trace = null;
        S.circles = null;
        S.painter = null;
        S.view = { rows: 200, cols: 26 };
        computeAutoWidths();
        if (el) { el.body.scrollTop = 0; el.body.scrollLeft = 0; }
      } else if (!Object.keys(S.autoWidths).length) computeAutoWidths();
      renderAll();
      return;
    }
    case 'select': {
      // Carry on from the cells selected in the main window's grid.
      if (m.id !== S.docId || !m.active) return;
      const b = m.box ?? { r0: m.active.r, r1: m.active.r, c0: m.active.c, c1: m.active.c };
      selectBox({ r0: Math.max(0, b.r0), r1: Math.max(0, b.r1), c0: Math.max(0, b.c0), c1: Math.max(0, b.c1) }, { r: Math.max(0, m.active.r), c: Math.max(0, m.active.c) }, { quiet: true });
      if (m.focus !== false) focusGrid();
      return;
    }
    case 'focus':
      focusGrid();
      return;
    case 'bottom-gap':
      S.bottomGap = Math.max(0, Math.round(Number(m.px) || 0));
      el?.sx.style.setProperty('--sx-bottom-gap', `${unified() ? S.bottomGap : 0}px`);
      return;
    case 'ui-hello':
      // The main window (again) wants the list of commands.
      uiCatalogLang = null;
      publishUi();
      return;
    case 'run':
      // A command from the main window's menu bar or toolbar.
      if (m.id && COMMANDS[m.id] && !UI_SKIP.has(m.id)) { closePop(); run(m.id); }
      return;
    case 'set-format':
      if (m.key === 'fmt') setNumberFormat(String(m.value));
      else if (['color', 'fill'].includes(m.key)) setFormat({ [m.key]: m.value || null });
      focusGrid();
      return;
    case 'commit':
      if (S.editing) commitEdit();
      return;
    case 'reset': {
      resetView();
      return;
      return;
    }
    case 'state':
      S.connected = true;
      if (m.sheets) S.sheets = m.sheets;
      S.waiting = false;
      S.canUndo = Boolean(m.canUndo);
      S.canRedo = Boolean(m.canRedo);
      if (Array.isArray(m.docs)) S.docs = m.docs;
      if (m.name) S.name = m.name;
      renderTabs();
      renderLink();
      updateToolbarState();
      setTitle();
      return;
    case 'none':
      S.connected = true;
      S.waiting = false;
      S.docId = null;
      S.name = '';
      S.docs = [];
      S.cells = [[]];
      S.sheet = emptySheet();
      cancelEdit();
      renderAll();
      return;
    case 'ping':
      send({ type: 'hello' });
      return;
    case 'close':
      closeWindow(false);
      return;
    case 'bye':
      S.connected = false;
      S.waiting = false;
      renderLink();
      return;
    case 'notice':
      toast(m.text ?? '', m.kind ?? 'info');
      return;
    default:
  }
}

async function closeWindow(tell = true) {
  if (embed) return;
  if (tell) { if (S.editing) commitEdit(); await send({ type: 'closed', id: S.docId, active: S.active, box: sel() }); }
  if (desktop) await appWindow.destroy().catch(() => appWindow.close().catch(() => {}));
  else globalThis.close();
}

function toast(text, kind = 'info') {
  if (!el || !text) return;
  const item = document.createElement('div');
  item.className = `sx-toast-item ${kind}`;
  item.innerHTML = `${icon(kind === 'error' ? 'error' : kind === 'success' ? 'check' : 'info')}<span>${escapeHtml(text)}</span>`;
  el.toast.append(item);
  setTimeout(() => item.classList.add('out'), 2600);
  setTimeout(() => item.remove(), 3100);
}

function reportError(error, context = '') {
  const message = native.errorText(error);
  const known = /^[a-z]+\.[a-zA-Z]+$/.test(message) ? t(`error.${message}`, null, message) : message;
  toast(known, 'error');
  send({ type: 'error', message: known, detail: String(error?.stack ?? ''), context });
}

// ───────────────────────── clipboard

function clipFor(box, cut) {
  const block = copyBlock(S.cells, S.sheet, box);
  // Hidden (filtered) rows are left out of a copy, as in Excel.
  if (S.vis) {
    const keep = [];
    for (let r = box.r0; r <= box.r1; r++) if (posOf(r) < S.vis.length && S.vis[posOf(r)] === r) keep.push(r - box.r0);
    block.values = keep.map((k) => block.values[k]);
    block.rows = keep.length;
  }
  const text = blockText(block);
  S.clip = { block, text, cut: cut ? { ...box } : null, marquee: { ...box } };
  return text;
}

function htmlOf(block) {
  return `<table>${block.values.map((row) => `<tr>${row.map((v) => `<td>${escapeHtml(cellText(v))}</td>`).join('')}</tr>`).join('')}</table>`;
}

async function copyCells(cut = false) {
  const text = clipFor(sel(), cut);
  try { await native.clipboardWrite(text); } catch { /* the in-program copy still works */ }
  drawOverlay();
  toast(t(cut ? 'sheet.cutDone' : 'sheet.copied', { range: rangeAddress(sel()) }));
}

const sameText = (a, b) => String(a ?? '').replace(/\r\n/g, '\n').replace(/\n$/, '') === String(b ?? '').replace(/\r\n/g, '\n').replace(/\n$/, '');

function pasteText(text, mode = 'all') {
  if (!S.docId) return;
  if (boxLocked(S.sheet, sel())) { toast(t('sheet.protected'), 'error'); return; }
  let block;
  const internal = S.clip && sameText(text, S.clip.text);
  if (internal) block = S.clip.block;
  else if (text != null && String(text).length) block = textBlock(text, splitDelimited);
  else if (S.clip) block = S.clip.block;
  if (!block) { toast(t('sheet.clipboardEmpty')); return; }
  if (mode === 'transpose') { block = transposeBlock(block); mode = 'all'; }
  let state = { cells: S.cells, sheet: S.sheet };
  if (internal && S.clip.cut) {
    state = clearBox(state.cells, state.sheet, S.clip.cut, { values: true, formats: true });
  }
  const s = sel();
  const target = s.r0 === s.r1 && s.c0 === s.c1 ? { r0: s.r0, c0: s.c0 } : s;
  if (target.r0 === 0 && mode !== 'formats' && block.rows > 1 && !internal) {
    // Pasting a range with its header row onto the header row: the names go into row 1, as in Excel.
  }
  const out = pasteBlock(state.cells, state.sheet, block, target, mode);
  apply(out, 'paste');
  if (internal && S.clip.cut) S.clip = null;
  else if (S.clip) S.clip.marquee = null;
  selectBox(out.box, { r: out.box.r0, c: out.box.c0 });
  toast(t('sheet.pasted', { rows: out.box.r1 - out.box.r0 + 1, cols: out.box.c1 - out.box.c0 + 1 }));
}

async function pasteFromClipboard(mode = 'all') {
  let text = '';
  try { text = await native.clipboardRead(); } catch { text = S.clip?.text ?? ''; }
  pasteText(text, mode);
}

// ───────────────────────── commands

const wholeColumns = (s) => s.r0 <= 1 && s.r1 >= Math.max(1, usedSize(S.cells, S.sheet).rows - 1);

function insertRowsCmd(below = false) {
  const s = sel();
  const count = s.r1 - s.r0 + 1;
  const at = Math.max(1, below ? s.r1 + 1 : s.r0);
  apply(insertCells(S.cells, S.sheet, 'row', at, count), 'insert');
  select(at, s.c0);
  S.anchor = { r: at + count - 1, c: s.c1 };
  refreshSelection();
}
function deleteRowsCmd() {
  const s = sel();
  const from = Math.max(1, s.r0);
  if (s.r1 < 1) { toast(t('sheet.headerStays'), 'error'); return; }
  apply(deleteCells(S.cells, S.sheet, 'row', from, s.r1 - from + 1), 'delete');
  select(from, s.c0);
}
function insertColumnsCmd(right = false) {
  const s = sel();
  const count = s.c1 - s.c0 + 1;
  const at = right ? s.c1 + 1 : s.c0;
  const out = insertCells(S.cells, S.sheet, 'col', at, count);
  for (let k = 0; k < count; k++) out.cells[0][at + k] = `${t('grid.newColumn')} ${columnLetter(at + k)}`;
  apply(out, 'insert');
  S.autoWidths = Object.fromEntries(Object.entries(S.autoWidths).map(([c, w]) => [Number(c) >= at ? Number(c) + count : c, w]));
  select(s.r0, at);
}
function deleteColumnsCmd() {
  const s = sel();
  const used = usedSize(S.cells, S.sheet).cols;
  if (s.c1 - s.c0 + 1 >= used && s.c0 === 0) { toast(t('notice.lastColumn'), 'error'); return; }
  apply(deleteCells(S.cells, S.sheet, 'col', s.c0, s.c1 - s.c0 + 1), 'delete');
  computeAutoWidths();
  select(s.r0, s.c0);
}

function clearCmd(what) {
  const s = sel();
  apply(clearBox(S.cells, S.sheet, s, { values: what !== 'formats', formats: what !== 'values' }), 'clear');
  if (what !== 'values') renderToolbar();
}

/**
 * Excel number format codes (Format › Custom format, Ctrl+1): the common codes to pick from, a code of your own, and
 * a preview with the active cell's value and with a few sample numbers.
 */
function customFormatDialog(initial = null) {
  if (!S.docId) return;
  const f = fmtOf(S.active.r, S.active.c) ?? {};
  const v = S.cells[S.active.r]?.[S.active.c];
  const sample = typeof v === 'number' || (typeof v === 'string' && v !== '') ? v : 1234.5;
  const current = initial ?? (f.fmt === 'custom' ? f.code : 'General');
  const preview = (code) => [sample, -1234.5, 0, 0.256, 45352].map((x) => { const out = formatCode(x, code); return `<span class="sx-fmt-sample" ${out.color ? `style="color:${out.color}"` : ''}><small>${escapeHtml(typeof x === 'number' ? String(x) : x)}</small><b>${escapeHtml(out.text)}</b></span>`; }).join('');
  dialog({
    title: t('sheet.cmd.formatCustom'), glyph: 'numberFormat',
    body: `<label class="sx-field"><span>${escapeHtml(t('sheet.formatCode'))}</span><input type="text" data-dialog-input data-format-code value="${escapeHtml(current)}" spellcheck="false" /></label>
      <div class="sx-fmt-preview" data-format-preview>${preview(current)}</div>
      <div class="sx-fmt-presets" role="listbox" aria-label="${escapeHtml(t('sheet.formatPresets'))}">${FORMAT_PRESETS.map((code) => `<button type="button" class="sx-fmt-preset ${code === current ? 'on' : ''}" data-format-preset="${escapeHtml(code)}" role="option" aria-selected="${code === current}"><code>${escapeHtml(code)}</code><span>${escapeHtml(formatCode(typeof sample === 'number' ? sample : 1234.5, code).text)}</span></button>`).join('')}</div>
      <p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.formatHelp'))}</span></p>`,
    ok: (box) => {
      const code = box.querySelector('[data-format-code]').value.trim() || 'General';
      setFormat(/^general$/i.test(code) ? { fmt: null, code: null, dec: null, sym: null } : { fmt: 'custom', code, dec: null, sym: null });
      return true;
    },
  });
  S.formatPreview = preview;
}

function setFormat(patch) {
  if (!S.docId) return;
  apply({ cells: S.cells, sheet: formatBox(S.sheet, sel(), patch) }, 'format');
  renderToolbar();
}
function toggleFormat(key) {
  const current = fmtOf(S.active.r, S.active.c)?.[key];
  setFormat({ [key]: current ? null : true });
}
function setNumberFormat(type) {
  if (type === 'custom') return customFormatDialog();
  if (type === 'general') return setFormat({ fmt: null, dec: null, sym: null });
  const patch = { fmt: type };
  if (type === 'currency') patch.sym = lang() === 'en' ? '$' : '₩';
  if (type === 'currency' && lang() !== 'en') patch.dec = 0;
  return setFormat(patch);
}
function changeDecimals(delta) {
  const s = sel();
  const f = fmtOf(S.active.r, S.active.c) ?? {};
  const v = S.cells[S.active.r]?.[S.active.c];
  const guess = typeof v === 'number' && !Number.isInteger(v) ? Math.min(2, String(v).split('.')[1]?.length ?? 0) : 0;
  const current = f.dec ?? (f.fmt === 'percent' ? 0 : f.fmt ? 2 : guess);
  const dec = Math.max(0, Math.min(10, current + delta));
  apply({ cells: S.cells, sheet: formatBox(S.sheet, s, { fmt: f.fmt && f.fmt !== 'general' && f.fmt !== 'text' && f.fmt !== 'date' ? f.fmt : 'number', dec }) }, 'format');
  renderToolbar();
}

function sortCmd(direction) {
  const s = sel();
  const used = usedSize(S.cells, S.sheet);
  const single = s.r0 === s.r1 && s.c0 === s.c1;
  const box = single || wholeColumns(s) ? { r0: 1, r1: used.rows - 1, c0: 0, c1: used.cols - 1 } : s;
  if (box.r1 < 1) return;
  apply(sortBox(S.cells, S.sheet, box, S.active.c, direction, lang()), 'sort');
  toast(t('notice.sorted', { name: S.cells[0]?.[S.active.c] ?? columnLetter(S.active.c) }));
}

function fillCmd(direction) {
  const s = sel();
  if (direction === 'down') {
    if (s.r0 === s.r1) { if (s.r0 <= 1) return; apply(fillBox(S.cells, S.sheet, { ...s, r0: s.r0 - 1, r1: s.r0 - 1 }, { ...s, r0: s.r0 - 1 }), 'fill'); return; }
    apply(fillBox(S.cells, S.sheet, { ...s, r1: s.r0 }, s), 'fill');
  } else {
    if (s.c0 === s.c1) { if (s.c0 === 0) return; apply(fillBox(S.cells, S.sheet, { ...s, c0: s.c0 - 1, c1: s.c0 - 1 }, { ...s, c0: s.c0 - 1 }), 'fill'); return; }
    apply(fillBox(S.cells, S.sheet, { ...s, c1: s.c0 }, s), 'fill');
  }
}

/** Σ: a SUM of the numbers above (or to the left of) the cell; over a range, a SUM under each column. */
function autoSum(name = 'SUM') {
  if (!S.docId) return;
  const s = sel();
  const numberAt = (r, c) => typeof S.cells[r]?.[c] === 'number' || Boolean(formulaOf(r, c));
  if (s.r0 !== s.r1 || s.c0 !== s.c1) {
    const target = s.r1 + 1;
    let state = { cells: S.cells, sheet: S.sheet };
    for (let c = s.c0; c <= s.c1; c++) state = setInput(state.cells, state.sheet, target, c, `=${name}(${addressOf(Math.max(1, s.r0), c)}:${addressOf(s.r1, c)})`);
    apply(state, 'sum');
    return;
  }
  const { r, c } = S.active;
  let top = r - 1;
  while (top >= 1 && numberAt(top, c)) top--;
  let formula;
  if (top < r - 1) formula = `=${name}(${addressOf(top + 1, c)}:${addressOf(r - 1, c)})`;
  else {
    let left = c - 1;
    while (left >= 0 && numberAt(r, left)) left--;
    formula = left < c - 1 ? `=${name}(${addressOf(r, left + 1)}:${addressOf(r, c - 1)})` : `=${name}()`;
  }
  beginEdit('edit', formula);
  if (formula.endsWith('()')) el.editor.setSelectionRange(formula.length - 1, formula.length - 1);
}

function insertFunction(name) {
  if (!name) return;
  if (!S.editing) beginEdit('edit', `=${name}(`);
  else {
    const input = S.editing.bar ? el.formula : el.editor;
    const at = input.selectionStart ?? S.editing.text.length;
    const text = S.editing.text || '=';
    const head = text.slice(0, at) || '=';
    editText(`${head}${name}(${text.slice(at)}`, null);
    input.focus({ preventScroll: true });
    input.setSelectionRange(head.length + name.length + 1, head.length + name.length + 1);
  }
}

function autofit(cols) {
  const widths = { ...(S.sheet.widths ?? {}) };
  const probe = el.layer.querySelector('.sx-cell') ?? el.editor;
  const context = (textWidthOf.canvas ?? (textWidthOf.canvas = document.createElement('canvas'))).getContext('2d');
  context.font = getComputedStyle(probe).font;
  const used = usedSize(S.cells, S.sheet);
  for (const c of cols) {
    let w = 40;
    for (let r = 0; r < used.rows; r++) w = Math.max(w, context.measureText(display(r, c)).width / S.zoom + (r === 0 ? 34 : 18));
    widths[c] = Math.round(Math.min(600, w));
  }
  apply({ cells: S.cells, sheet: { ...cloneSheet(S.sheet) ?? emptySheet(), widths } }, 'width');
}

// ───────────────────────── more of Excel: borders, conditional formats, table styles, data tools

/** The box a data tool works on: the selection, or the whole used range when only one cell is selected. */
function toolBox() {
  const s = sel();
  if (s.r0 !== s.r1 || s.c0 !== s.c1) return s;
  const u = usedSize(S.cells, S.sheet);
  return { r0: 0, c0: 0, r1: Math.max(0, u.rows - 1), c1: Math.max(0, u.cols - 1) };
}

function borderCmd(kind) {
  if (!S.docId) return;
  apply({ cells: S.cells, sheet: borderBox(S.sheet, sel(), kind) }, 'format');
  S.lastBorder = kind;
  renderToolbar();
}

function condCmd(kind) {
  if (!S.docId) return;
  const box = toolBox();
  apply({ cells: S.cells, sheet: condBox(S.sheet, box, kind) }, 'format');
  if (box !== sel()) selectBox(box, { r: Math.max(1, box.r0), c: box.c0 });
  toast(t('sheet.condApplied', { range: rangeAddress({ ...box, r0: Math.max(1, box.r0) }) }), 'success');
}

function condClearCmd(all) {
  if (!S.docId) return;
  apply({ cells: S.cells, sheet: clearCond(S.sheet, all ? null : sel()) }, 'format');
}

function tableStyleCmd(style) {
  if (!S.docId) return;
  const box = toolBox();
  apply({ cells: S.cells, sheet: tableStyleBox(S.sheet, box, style) }, 'format');
  selectBox(box, { r: box.r0, c: box.c0 });
}

function removeDuplicatesCmd() {
  if (!S.docId) return;
  if (S.editing) commitEdit();
  const box = toolBox();
  const out = removeDuplicates(S.cells, S.sheet, box);
  if (out.removed) apply(out, 'edit');
  toast(out.removed ? t('sheet.duplicatesRemoved', { count: out.removed }) : t('sheet.noDuplicates'), out.removed ? 'success' : 'info');
}

function textToolCmd(tool) {
  if (!S.docId) return;
  if (S.editing) commitEdit();
  const out = transformText(S.cells, S.sheet, toolBox(), tool);
  if (out.changed) apply(out, 'edit');
  toast(t('sheet.textChanged', { count: out.changed }), out.changed ? 'success' : 'info');
}

function textToColumnsCmd() {
  if (!S.docId) return;
  if (S.editing) commitEdit();
  const s = sel();
  const box = s.r0 === s.r1 ? { ...s, r0: 1, r1: Math.max(1, usedSize(S.cells, S.sheet).rows - 1) } : s;
  dialog({
    title: t('sheet.cmd.textToColumns'), glyph: 'textToColumns',
    body: `<p class="sx-dialog-note">${escapeHtml(t('sheet.splitNote', { column: rangeAddress({ r0: box.r0, r1: box.r1, c0: box.c0, c1: box.c0 }) }))}</p>
      <div class="sx-sheet-list" role="radiogroup">${Object.keys(SPLIT_DELIMITERS).map((k, i) => `<label><input type="radio" name="delim" value="${k}" ${i === 0 ? 'checked' : ''} /><span>${icon('textToColumns')}${escapeHtml(t(`sheet.delim.${k}`))}</span></label>`).join('')}
      <label><input type="radio" name="delim" value="other" /><span>${icon('edit')}${escapeHtml(t('sheet.delim.other'))}</span><input type="text" data-delim-other maxlength="3" size="4" spellcheck="false" /></label></div>`,
    ok: (dlg) => {
      const pick = dlg.querySelector('input[name="delim"]:checked')?.value;
      const delimiter = pick === 'other' ? dlg.querySelector('[data-delim-other]').value : SPLIT_DELIMITERS[pick];
      if (!delimiter) { toast(t('sheet.delimMissing'), 'error'); return false; }
      const out = textToColumns(S.cells, S.sheet, box, delimiter);
      if (out.cols < 2) { toast(t('sheet.nothingSplit'), 'info'); return true; }
      apply(out, 'edit');
      computeAutoWidths();
      renderAll();
      toast(t('sheet.splitDone', { cols: out.cols }), 'success');
      return true;
    },
  });
}

/** Ctrl+; and Ctrl+Shift+; : today's date or the time now, into the cell (or the entry being typed). */
function insertNowCmd(kind) {
  if (!S.docId) return;
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const text = kind === 'date' ? `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` : `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  if (S.editing) {
    const ed = S.editing.bar ? el.formula : el.editor;
    const at = ed.selectionStart ?? ed.value.length;
    editText(`${ed.value.slice(0, at)}${text}${ed.value.slice(ed.selectionEnd ?? at)}`, null);
    ed.setSelectionRange(at + text.length, at + text.length);
    return;
  }
  beginEdit('enter', text);
  commitEdit();
}

/** Ctrl+Enter while typing: the entry goes into every selected cell (formulas move with each cell). */
function fillSelectionWith() {
  const s = sel();
  const text = S.editing?.text ?? '';
  const single = s.r0 === s.r1 && s.c0 === s.c1;
  commitEdit();
  if (single || !S.docId) return;
  const block = copyBlock(S.cells, S.sheet, { r0: S.active.r, r1: S.active.r, c0: S.active.c, c1: S.active.c });
  const out = pasteBlock(S.cells, S.sheet, block, s, 'all');
  apply(out, 'edit');
  selectBox(s, { r: s.r0, c: s.c0 });
  void text;
}

function goToCmd() {
  dialog({
    title: t('sheet.cmd.goTo'), glyph: 'goToCell',
    body: `<label class="sx-field"><span>${escapeHtml(t('sheet.goToLabel'))}</span><input type="text" data-dialog-input value="${escapeHtml(rangeAddress(sel()))}" spellcheck="false" /></label>`,
    ok: (box) => { const b = parseRange(box.querySelector('[data-dialog-input]').value); if (!b) { toast(t('sheet.badAddress'), 'error'); return false; } selectBox(b); return true; },
  });
}

/** A new chart (a new tab in the main window) from the selected cells, or from the whole sheet when one cell is selected. */
function makeChart() {
  if (S.editing) commitEdit();
  if (settings.workbook) {
    const s0 = sel();
    const single = s0.r0 === s0.r1 && s0.c0 === s0.c1;
    send({ type: 'chart-window', id: S.docId, box: single ? null : { r0: Math.max(0, s0.r0 - 1), r1: Math.max(0, s0.r1 - 1), c0: s0.c0, c1: s0.c1 } });
    return;
  }
  const s = sel();
  const used = usedSize(S.cells, S.sheet);
  const single = s.r0 === s.r1 && s.c0 === s.c1;
  const box = single ? { r0: 0, r1: Math.max(0, used.rows - 1), c0: 0, c1: Math.max(0, used.cols - 1) } : { ...s, r1: Math.min(s.r1, Math.max(0, used.rows - 1)), c1: Math.min(s.c1, Math.max(0, used.cols - 1)) };
  // The first row of the block names the series (the header row, or the selection's own first row).
  const rows = [];
  for (let r = box.r0; r <= box.r1; r++) {
    if (S.vis && S.vis[posOf(r)] !== r) continue;
    const row = [];
    for (let c = box.c0; c <= box.c1; c++) row.push(S.cells[r]?.[c] ?? null);
    rows.push(row);
  }
  if (rows.length < 2) { toast(t('sheet.chartNeedsRows'), 'error'); return; }
  send({ type: 'make-chart', id: S.docId, names: rows[0].map((v, i) => (v == null || v === '' ? columnLetter(box.c0 + i) : String(v))), rows: rows.slice(1), range: rangeAddress(box) });
}

function chartRange() {
  const s = sel();
  if (s.r0 === s.r1 && s.c0 === s.c1) { toast(t('notice.selectCells'), 'error'); return; }
  send({ type: 'chart-range', id: S.docId, box: { r0: Math.max(0, s.r0 - 1), r1: Math.max(0, s.r1 - 1), c0: s.c0, c1: s.c1 } });
}

// ── filter
function toggleFilter() {
  S.filter = S.filter.on ? { on: false, hidden: {}, cond: {} } : { on: true, hidden: {}, cond: {} };
  updateVisible();
  renderAll();
}
function openFilterMenu(c, anchor) {
  if (!S.filter.on) { S.filter.on = true; }
  const used = usedSize(S.cells, S.sheet);
  const values = new Map();
  for (let r = 1; r < used.rows; r++) { const d = display(r, c); values.set(d, (values.get(d) ?? 0) + 1); }
  const list = [...values.keys()].sort((a, b) => a.localeCompare(b, lang(), { numeric: true }));
  const hidden = new Set(S.filter.hidden[c] ?? []);
  const rect = anchor.getBoundingClientRect();
  el.pop.hidden = false;
  el.pop.className = 'sx-pop sx-filter-pop';
  el.pop.style.left = `${Math.max(4, Math.min(rect.left, window.innerWidth - 300))}px`;
  el.pop.style.top = `${rect.bottom + 2}px`;
  el.pop.innerHTML = `<div class="sx-fp-head">${icon('filter')}<b>${escapeHtml(String(S.cells[0]?.[c] ?? columnLetter(c)))}</b></div>
    <div class="sx-fp-sort"><button type="button" class="button" data-fp="asc">${icon('sortAsc')}<span>${escapeHtml(labelOf('sortAsc'))}</span></button><button type="button" class="button" data-fp="desc">${icon('sortDesc')}<span>${escapeHtml(labelOf('sortDesc'))}</span></button></div>
    <input type="search" class="sx-fp-search" placeholder="${escapeHtml(t('sheet.filterSearch'))}" aria-label="${escapeHtml(t('sheet.filterSearch'))}" />
    <div class="sx-fp-cond"><select data-fp-op aria-label="${escapeHtml(t('sheet.filterCond'))}" title="${escapeHtml(t('sheet.filterCond'))}"><option value="">${escapeHtml(t('sheet.filterCondNone'))}</option>${FILTER_OPS.map((op) => `<option value="${op}" ${S.filter.cond?.[c]?.op === op ? 'selected' : ''}>${escapeHtml(t(`sheet.fop.${op}`))}</option>`).join('')}</select>
      <input type="text" data-fp-a value="${escapeHtml(S.filter.cond?.[c]?.a ?? '')}" placeholder="${escapeHtml(t('sheet.filterValue'))}" aria-label="${escapeHtml(t('sheet.filterValue'))}" spellcheck="false" /><input type="text" data-fp-b value="${escapeHtml(S.filter.cond?.[c]?.b ?? '')}" placeholder="${escapeHtml(t('sheet.filterValue2'))}" aria-label="${escapeHtml(t('sheet.filterValue2'))}" spellcheck="false" /></div>
    <div class="sx-fp-list"><label class="sx-fp-all"><input type="checkbox" data-fp-all ${hidden.size ? '' : 'checked'} /><span>${escapeHtml(t('sheet.filterAll'))}</span></label>${list.map((v) => `<label><input type="checkbox" data-fp-value="${escapeHtml(v)}" ${hidden.has(v) ? '' : 'checked'} /><span>${escapeHtml(v === '' ? t('sheet.blank') : v)}</span><small>${values.get(v)}</small></label>`).join('')}</div>
    <div class="sx-fp-foot"><button type="button" class="button" data-fp="clear">${icon('filterClear')}<span>${escapeHtml(t('sheet.filterClear'))}</span></button><span class="grow"></span><button type="button" class="button primary" data-fp="ok">${escapeHtml(t('common.ok'))}</button><button type="button" class="button" data-fp="cancel">${escapeHtml(t('common.cancel'))}</button></div>`;
  // The whole list shows, also in a short window: moved up when it would run off the bottom.
  const h = el.pop.offsetHeight;
  if (rect.bottom + 2 + h > window.innerHeight - 4) el.pop.style.top = `${Math.max(4, Math.min(rect.top - 2 - h, window.innerHeight - h - 4))}px`;
  S.menu = { kind: 'filter', col: c };
  el.pop.querySelector('.sx-fp-search').focus();
}
function filterPopClick(target) {
  const c = S.menu?.col;
  const action = target.closest('[data-fp]')?.dataset.fp;
  if (!action) return;
  if (action === 'asc' || action === 'desc') { closePop(); S.active = { r: S.active.r, c }; sortCmd(action === 'asc' ? 1 : -1); return; }
  if (action === 'cancel') { closePop(); return; }
  if (action === 'clear') { delete S.filter.hidden[c]; delete S.filter.cond?.[c]; closePop(); updateVisible(); renderAll(); return; }
  const off = [...el.pop.querySelectorAll('[data-fp-value]')].filter((x) => !x.checked).map((x) => x.dataset.fpValue);
  if (off.length) S.filter.hidden[c] = off; else delete S.filter.hidden[c];
  const op = el.pop.querySelector('[data-fp-op]')?.value ?? '';
  S.filter.cond = S.filter.cond ?? {};
  if (op) S.filter.cond[c] = { op, a: el.pop.querySelector('[data-fp-a]').value, b: el.pop.querySelector('[data-fp-b]').value }; else delete S.filter.cond[c];
  closePop();
  updateVisible();
  el.body.scrollTop = 0;
  renderAll();
}

// ── find and replace
function openFind(replace = false) {
  S.find.open = true;
  S.find.replace = replace;
  const f = S.find;
  el.find.hidden = false;
  el.find.innerHTML = `<div class="sx-find-row">${icon('search')}<input type="search" data-find="query" value="${escapeHtml(f.query)}" placeholder="${escapeHtml(t('sheet.findWhat'))}" aria-label="${escapeHtml(t('sheet.findWhat'))}" spellcheck="false" />
      <button type="button" class="sx-tool small" data-find-act="prev" title="${escapeHtml(t('sheet.findPrev'))}" aria-label="${escapeHtml(t('sheet.findPrev'))}">${icon('chevronUp')}</button>
      <button type="button" class="sx-tool small" data-find-act="next" title="${escapeHtml(t('sheet.findNext'))}" aria-label="${escapeHtml(t('sheet.findNext'))}">${icon('chevronDown')}</button>
      <output data-find-count></output>
      <button type="button" class="sx-tool small" data-find-act="toggle" title="${escapeHtml(t('sheet.cmd.replace'))}" aria-label="${escapeHtml(t('sheet.cmd.replace'))}">${icon('replace')}</button>
      <button type="button" class="sx-tool small" data-find-act="close" title="${escapeHtml(t('common.close'))}" aria-label="${escapeHtml(t('common.close'))}">${icon('close')}</button></div>
    ${replace ? `<div class="sx-find-row">${icon('replace')}<input type="text" data-find="with" value="${escapeHtml(f.with)}" placeholder="${escapeHtml(t('sheet.replaceWith'))}" aria-label="${escapeHtml(t('sheet.replaceWith'))}" spellcheck="false" />
      <button type="button" class="button" data-find-act="replace">${escapeHtml(t('sheet.replaceOne'))}</button><button type="button" class="button" data-find-act="replaceAll">${escapeHtml(t('sheet.replaceAll'))}</button></div>` : ''}
    <div class="sx-find-row sx-find-options"><label><input type="checkbox" data-find-opt="matchCase" ${f.matchCase ? 'checked' : ''} /><span>${escapeHtml(t('sheet.matchCase'))}</span></label><label><input type="checkbox" data-find-opt="whole" ${f.whole ? 'checked' : ''} /><span>${escapeHtml(t('sheet.wholeCell'))}</span></label></div>`;
  const input = el.find.querySelector('[data-find="query"]');
  input.focus();
  input.select();
  updateFindCount();
}
function findHits() { return findCells(S.cells, S.sheet, S.find.query, { matchCase: S.find.matchCase, whole: S.find.whole }); }
function updateFindCount() {
  const out = el.find.querySelector('[data-find-count]');
  if (out) out.textContent = S.find.query ? t('sheet.found', { n: findHits().length }) : '';
}
function findStep(direction = 1) {
  const hits = findHits();
  if (!hits.length) { toast(t('sheet.notFound', { text: S.find.query })); return; }
  const { r, c } = S.active;
  const after = (h) => h.r > r || (h.r === r && h.c > c);
  const before = (h) => h.r < r || (h.r === r && h.c < c);
  const next = direction > 0 ? hits.find(after) ?? hits[0] : [...hits].reverse().find(before) ?? hits[hits.length - 1];
  select(next.r, next.c);
}
function replaceCmd(all) {
  const opts = { matchCase: S.find.matchCase, whole: S.find.whole };
  const targets = all ? findHits() : [S.active];
  let state = { cells: S.cells, sheet: S.sheet };
  let n = 0;
  for (const h of targets) {
    const now = replaceIn(inputText(state.cells, state.sheet, h.r, h.c), S.find.query, S.find.with, opts);
    if (now == null) continue;
    state = setInput(state.cells, state.sheet, h.r, h.c, now);
    n++;
  }
  if (n) apply(state, 'replace');
  toast(t('sheet.replaced', { n }));
  if (!all) findStep(1);
  updateFindCount();
}
function closeFind() { S.find.open = false; el.find.hidden = true; focusGrid(); }


// ───────────────────────── more of Excel: merge, text layout, rows and columns, notes, links, validation,
// sorting and filtering, analysis (subtotals, pivot table, goal seek), formula auditing, names, protection

const lines = (a, b) => { const out = []; for (let i = a; i <= b; i++) out.push(i); return out; };
const single = (s) => s.r0 === s.r1 && s.c0 === s.c1;
const field = (label, html) => `<label class="sx-field"><span>${escapeHtml(label)}</span>${html}</label>`;
const options = (list, current, label = (x) => x) => list.map((x) => `<option value="${escapeHtml(x)}" ${String(current) === String(x) ? 'selected' : ''}>${escapeHtml(label(x))}</option>`).join('');
const columnName = (c) => { const v = S.cells[0]?.[c]; return `${columnLetter(c)}${v != null && v !== '' ? ` — ${v}` : ''}`; };
const numberStepper = (key, value, min, max, step, unit, label) => `<span class="stepper" data-stepper="${key}" data-min="${min}" data-max="${max}" data-step="${step}" data-unit="${escapeHtml(unit)}" title="${escapeHtml(label)}"><button type="button" class="stepper-button" data-step-dir="-1" title="${escapeHtml(`${label} −`)}" aria-label="${escapeHtml(`${label} −`)}">${icon('minus')}</button><input class="stepper-value" type="text" inputmode="decimal" value="${escapeHtml(String(value))}" aria-label="${escapeHtml(label)}" data-dialog-input />${unit ? `<span class="stepper-unit">${escapeHtml(unit)}</span>` : ''}<button type="button" class="stepper-button" data-step-dir="1" title="${escapeHtml(`${label} +`)}" aria-label="${escapeHtml(`${label} +`)}">${icon('plus')}</button></span>`;
function changeSheet(sheet, label = 'format') {
  if (!S.docId) return;
  apply({ cells: S.cells, sheet }, label);
  renderToolbar();
}

function mergeCmd(mode) {
  if (S.editing) commitEdit();
  const s = sel();
  if (single(s)) { toast(t('sheet.mergeNeedsCells'), 'error'); return; }
  const out = mergeCells(S.cells, S.sheet, s, { across: mode === 'across', center: mode === 'center' });
  apply(out, 'merge');
  if (out.lost) toast(t('sheet.mergeLost', { n: out.lost }));
  S.active = { r: s.r0, c: s.c0 };
  S.anchor = { r: s.r1, c: s.c1 };
  refreshSelection();
}

const FONT_SIZES = [8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 36, 48, 72];
function fontStep(delta) {
  const now = fmtOf(S.active.r, S.active.c)?.fs ?? 13;
  const i = FONT_SIZES.findIndex((x) => x >= now);
  const next = FONT_SIZES[Math.max(0, Math.min(FONT_SIZES.length - 1, (i < 0 ? FONT_SIZES.length - 1 : FONT_SIZES[i] === now ? i : delta > 0 ? i - 1 : i) + delta))];
  setFormat({ fs: next === 13 ? null : next });
}
function indentStep(delta) {
  const now = fmtOf(S.active.r, S.active.c)?.ind ?? 0;
  setFormat({ ind: Math.max(0, Math.min(15, now + delta)) || null, ...(delta > 0 && !fmtOf(S.active.r, S.active.c)?.align ? { align: 'left' } : {}) });
}
function cellStyleCmd(id) {
  const reset = Object.fromEntries(STYLE_KEYS.map((k) => [k, null]));
  setFormat({ ...reset, ...(CELL_STYLES[id] ?? {}) });
}

// ── rows and columns
function hideCmd(axis, hide) {
  if (S.editing) commitEdit();
  const s = sel();
  const key = axis === 'row' ? 'hiddenRows' : 'hiddenCols';
  let list = axis === 'row' ? lines(s.r0, s.r1) : lines(s.c0, s.c1);
  if (!hide && single(s)) list = Object.keys(S.sheet?.[key] ?? {}).map(Number);
  if (hide && axis === 'row' && list.length >= S.view.rows - 1) { toast(t('sheet.cannotHideAll'), 'error'); return; }
  changeSheet(setHidden(S.sheet, key, list, hide), 'hide');
  if (hide) {
    // The cursor moves off what was hidden.
    if (axis === 'row') { const r = rowAt(Math.min(rowCount() - 1, posOf(s.r1 + 1))); S.anchor = S.active = { r, c: S.active.c }; }
    else { let c = s.c1 + 1; while (colHidden(c)) c++; S.anchor = S.active = { r: S.active.r, c }; }
    refreshSelection();
  }
  toast(t(hide ? 'sheet.hiddenDone' : 'sheet.shownDone', { n: list.length }));
}
function sizeDialog(axis) {
  const s = sel();
  const row = axis === 'row';
  const current = row ? (S.sheet?.heights?.[S.active.r] ?? DEF_H) : Math.round(baseWidth(S.active.c));
  dialog({
    title: t(row ? 'sheet.cmd.rowHeight' : 'sheet.cmd.columnWidth'), glyph: row ? 'rowHeight' : 'columnWidth', kind: row ? 'rowHeight' : 'columnWidth',
    body: field(t(row ? 'sheet.rowHeightLabel' : 'sheet.columnWidthLabel'), numberStepper('size', current, row ? 8 : 24, row ? 400 : 1200, row ? 2 : 8, 'px', t(row ? 'sheet.rowHeightLabel' : 'sheet.columnWidthLabel'))),
    ok: (box) => {
      const v = Number(box.querySelector('.stepper-value').value);
      if (!Number.isFinite(v) || v < (row ? 8 : 24)) { toast(t('sheet.badNumber'), 'error'); return false; }
      if (row) changeSheet(setSizes(S.sheet, 'heights', lines(s.r0, s.r1), v === DEF_H ? null : v), 'height');
      else changeSheet(setSizes(S.sheet, 'widths', lines(s.c0, s.c1), v), 'width');
      return true;
    },
  });
}
/** Row heights that fit their text: wrapped text by its lines, larger fonts by their size. */
function autofitRows(list) {
  const context = (textWidthOf.canvas ?? (textWidthOf.canvas = document.createElement('canvas'))).getContext('2d');
  const base = getComputedStyle(el.layer.querySelector('.sx-cell') ?? el.editor);
  let heights = { ...(S.sheet?.heights ?? {}) };
  const used = usedSize(S.cells, S.sheet);
  for (const r of list) {
    let h = DEF_H;
    for (let c = 0; c < used.cols; c++) {
      const f = fmtOf(r, c);
      const size = f?.fs ?? 13;
      const text = display(r, c);
      if (!text) continue;
      const lineH = Math.round(size * 1.35);
      let count = text.split('\n').length;
      if (f?.wrap) {
        context.font = `${f.b ? 'bold ' : ''}${size}px ${f.ff ?? base.fontFamily}`;
        const width = Math.max(10, baseWidth(c) - 10);
        count = text.split('\n').reduce((n, part) => n + Math.max(1, Math.ceil(context.measureText(part).width / width)), 0);
      }
      h = Math.max(h, count * lineH + 6);
    }
    if (h === DEF_H) delete heights[r]; else heights[r] = Math.min(400, h);
  }
  if (!Object.keys(heights).length) heights = null;
  changeSheet({ ...(cloneSheet(S.sheet) ?? emptySheet()), heights: heights ?? undefined }, 'height');
}

// ── cells shifted
function shiftCmd(dir) {
  if (S.editing) commitEdit();
  const s = sel();
  if (s.r0 === 0 && (dir === 'down' || dir === 'up')) { toast(t('sheet.headerStays'), 'error'); return; }
  apply(shiftCells(S.cells, S.sheet, s, dir), dir === 'down' || dir === 'right' ? 'insert' : 'delete');
  refreshSelection();
}

// ── notes
function noteDialog() {
  const { r, c } = S.active;
  const current = S.sheet?.notes?.[cellKey(r, c)] ?? '';
  dialog({
    title: t(current ? 'sheet.cmd.editNote' : 'sheet.cmd.insertNote'), glyph: 'noteAdd', kind: 'note',
    body: `<p class="sx-dialog-note">${escapeHtml(t('sheet.noteFor', { cell: addressOf(r, c) }))}</p><textarea class="sx-note-input" data-dialog-input rows="5" spellcheck="false">${escapeHtml(current)}</textarea>`,
    ok: (box) => { changeSheet(setCellText(S.sheet, 'notes', sel(), box.querySelector('textarea').value.trim()), 'note'); return true; },
  });
}
function stepNote(direction) {
  const keys = Object.keys(S.sheet?.notes ?? {}).map((k) => k.split(',').map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (!keys.length) { toast(t('sheet.noNotes')); return; }
  const { r, c } = S.active;
  const next = direction > 0 ? keys.find(([a, b]) => a > r || (a === r && b > c)) ?? keys[0] : [...keys].reverse().find(([a, b]) => a < r || (a === r && b < c)) ?? keys[keys.length - 1];
  select(next[0], next[1]);
}

// ── links
function linkDialog() {
  const { r, c } = S.active;
  const current = S.sheet?.links?.[cellKey(r, c)] ?? '';
  const shown = display(r, c);
  dialog({
    title: t('sheet.cmd.insertLink'), glyph: 'linkInsert', kind: 'link',
    body: field(t('sheet.linkAddress'), `<input type="text" data-dialog-input data-link-url value="${escapeHtml(current)}" placeholder="https://… / mailto:… / B12" spellcheck="false" />`)
      + field(t('sheet.linkText'), `<input type="text" data-link-text value="${escapeHtml(shown)}" spellcheck="false" />`),
    ok: (box) => {
      const url = box.querySelector('[data-link-url]').value.trim();
      if (url && !linkTarget(url)) { toast(t('sheet.badLink'), 'error'); return false; }
      const text = box.querySelector('[data-link-text]').value;
      let state = { cells: S.cells, sheet: setCellText(S.sheet, 'links', { r0: r, r1: r, c0: c, c1: c }, url) };
      if (url && (text || !shown) && text !== shown) state = setInput(state.cells, state.sheet, r, c, text || url);
      apply(state, 'link');
      return true;
    },
  });
}
function openLink(r = S.active.r, c = S.active.c) {
  const target = linkTarget(S.sheet?.links?.[cellKey(r, c)]);
  if (!target) { toast(t('sheet.noLink')); return; }
  if (target.kind === 'cell') { selectBox(target.box); return; }
  send({ type: 'open-link', url: target.url });
}

// ── data validation
function validationDialog() {
  const s = sel();
  const box = single(s) ? s : s;
  const rule = validationAt(S.sheet, S.active.r, S.active.c) ?? { type: 'list', op: 'between', strict: true };
  const types = ['list', 'whole', 'decimal', 'date', 'textLength', 'custom'];
  const ops = ['between', 'notBetween', 'eq', 'ne', 'gt', 'lt', 'ge', 'le'];
  dialog({
    title: t('sheet.cmd.dataValidation'), glyph: 'dataValidation', kind: 'validation', wide: true,
    body: `<p class="sx-dialog-note">${escapeHtml(t('sheet.valid.range', { range: rangeAddress(box) }))}</p>
      <div class="sx-form">
      ${field(t('sheet.valid.type'), `<select data-v="type">${options(types, rule.type, (x) => t(`sheet.valid.t.${x}`))}</select>`)}
      ${field(t('sheet.valid.op'), `<select data-v="op">${options(ops, rule.op ?? 'between', (x) => t(`sheet.valid.o.${x}`))}</select>`)}
      ${field(t('sheet.valid.a'), `<input type="text" data-v="a" value="${escapeHtml(rule.a ?? '')}" spellcheck="false" />`)}
      ${field(t('sheet.valid.b'), `<input type="text" data-v="b" value="${escapeHtml(rule.b ?? '')}" spellcheck="false" />`)}
      ${field(t('sheet.valid.list'), `<input type="text" data-v="list" value="${escapeHtml(rule.list ?? '')}" placeholder="${escapeHtml(t('sheet.valid.listHint'))}" spellcheck="false" />`)}
      ${field(t('sheet.valid.formula'), `<input type="text" data-v="formula" value="${escapeHtml(rule.formula ?? '')}" placeholder="=B2>0" spellcheck="false" />`)}
      ${field(t('sheet.valid.style'), `<select data-v="strict">${options(['stop', 'warning'], rule.strict === false ? 'warning' : 'stop', (x) => t(`sheet.valid.s.${x}`))}</select>`)}
      ${field(t('sheet.valid.msg'), `<input type="text" data-v="msg" value="${escapeHtml(rule.msg ?? '')}" spellcheck="false" />`)}
      <label class="sx-check"><input type="checkbox" data-v="noBlank" ${rule.noBlank ? 'checked' : ''} /><span>${escapeHtml(t('sheet.valid.noBlank'))}</span></label>
      </div>`,
    ok: (dlg) => {
      const v = (k) => dlg.querySelector(`[data-v="${k}"]`);
      const next = { type: v('type').value, op: v('op').value, a: v('a').value.trim(), b: v('b').value.trim(), list: v('list').value.trim(), formula: v('formula').value.trim(), strict: v('strict').value !== 'warning', msg: v('msg').value.trim(), noBlank: v('noBlank').checked };
      if (next.type === 'list' && !next.list) { toast(t('sheet.valid.needList'), 'error'); return false; }
      if (next.type === 'custom' && !isFormula(next.formula)) { toast(t('sheet.valid.needFormula'), 'error'); return false; }
      for (const k of Object.keys(next)) if (next[k] === '' || next[k] === false) delete next[k];
      if (next.strict === undefined) next.strict = false;
      changeSheet(setValidation(S.sheet, box, next), 'validation');
      toast(t('sheet.valid.set', { range: rangeAddress(box) }), 'success');
      return true;
    },
  });
}
function openValidList() {
  const rule = validationAt(S.sheet, S.active.r, S.active.c);
  if (rule?.type !== 'list') return;
  const items = listItems(rule, S.cells, S.sheet);
  const button = el.overlay.querySelector('[data-valid-dd]');
  const r = (button ?? el.body).getBoundingClientRect();
  el.pop.hidden = false;
  el.pop.className = 'sx-pop sx-menu-pop sx-valid-pop';
  el.pop.innerHTML = items.length ? items.map((x) => `<button type="button" class="sx-mi" data-valid-item="${escapeHtml(x)}" role="option">${icon('check', 'icon dim')}<span>${escapeHtml(x)}</span></button>`).join('') : `<p class="sx-hint">${escapeHtml(t('sheet.valid.empty'))}</p>`;
  const w = el.pop.offsetWidth;
  const h = el.pop.offsetHeight;
  el.pop.style.left = `${Math.max(4, Math.min(r.right - w, window.innerWidth - w - 4))}px`;
  el.pop.style.top = `${r.bottom + h > window.innerHeight - 4 ? Math.max(4, r.top - h - 2) : r.bottom + 2}px`;
  S.menu = { kind: 'valid' };
}
function pickValidItem(value) {
  closePop();
  const { r, c } = S.active;
  if (lockedAt(S.sheet, r, c)) { toast(t('sheet.protected'), 'error'); return; }
  apply(setInput(S.cells, S.sheet, r, c, value), 'edit');
  refreshSelection();
  focusGrid();
}

// ── sort and filter
function sortDialog() {
  if (S.editing) commitEdit();
  const box = toolBox();
  const used = usedSize(S.cells, S.sheet);
  const cols = lines(box.c0, Math.min(box.c1, used.cols - 1));
  const level = (i) => `<div class="sx-sort-level" data-level="${i}"><b>${escapeHtml(t(i ? 'sheet.sort.then' : 'sheet.sort.by'))}</b><select data-sort-col aria-label="${escapeHtml(t('sheet.sort.column'))}">${i ? `<option value="">${escapeHtml(t('sheet.sort.none'))}</option>` : ''}${cols.map((c) => `<option value="${c}" ${!i && c === S.active.c ? 'selected' : ''}>${escapeHtml(columnName(c))}</option>`).join('')}</select><select data-sort-dir aria-label="${escapeHtml(t('sheet.sort.order'))}"><option value="1">${escapeHtml(t('sheet.sort.asc'))}</option><option value="-1">${escapeHtml(t('sheet.sort.desc'))}</option></select></div>`;
  dialog({
    title: t('sheet.cmd.sortCustom'), glyph: 'sortCustom', kind: 'sort', wide: true,
    body: `<p class="sx-dialog-note">${escapeHtml(t('sheet.sort.range', { range: rangeAddress({ ...box, r0: Math.max(1, box.r0) }) }))}</p>${[0, 1, 2].map(level).join('')}`,
    ok: (dlg) => {
      const keys = [...dlg.querySelectorAll('[data-level]')].map((x) => ({ c: x.querySelector('[data-sort-col]').value, dir: Number(x.querySelector('[data-sort-dir]').value) })).filter((k) => k.c !== '').map((k) => ({ c: Number(k.c), dir: k.dir }));
      apply(sortByKeys(S.cells, S.sheet, box, keys, lang()), 'sort');
      toast(t('sheet.sort.done', { n: keys.length }), 'success');
      return true;
    },
  });
}
function filterBySelection() {
  const { r, c } = S.active;
  if (r < 1) { toast(t('notice.selectCells'), 'error'); return; }
  const value = display(r, c);
  S.filter.on = true;
  S.filter.cond = { ...(S.filter.cond ?? {}), [c]: { op: 'eq', a: value } };
  updateVisible();
  renderAll();
  toast(t('sheet.filteredBy', { value: value || t('sheet.blank') }));
}

// ── fill series, subtotals, pivot table, goal seek
function seriesDialog() {
  const s = sel();
  const down = s.r1 - s.r0 >= s.c1 - s.c0;
  dialog({
    title: t('sheet.cmd.fillSeries'), glyph: 'fillSeries', kind: 'series',
    body: `<div class="sx-form">
      ${field(t('sheet.series.direction'), `<select data-s="direction">${options(['cols', 'rows'], down ? 'cols' : 'rows', (x) => t(`sheet.series.${x}`))}</select>`)}
      ${field(t('sheet.series.type'), `<select data-s="type">${options(['linear', 'growth', 'date'], 'linear', (x) => t(`sheet.series.${x}`))}</select>`)}
      ${field(t('sheet.series.unit'), `<select data-s="unit">${options(['day', 'weekday', 'month', 'year'], 'day', (x) => t(`sheet.series.u.${x}`))}</select>`)}
      ${field(t('sheet.series.step'), `<input type="text" data-s="step" value="1" inputmode="decimal" />`)}
      ${field(t('sheet.series.stop'), `<input type="text" data-s="stop" value="" spellcheck="false" />`)}</div>`,
    ok: (dlg) => {
      const v = (k) => dlg.querySelector(`[data-s="${k}"]`).value;
      const step = Number(v('step'));
      if (!Number.isFinite(step)) { toast(t('sheet.badNumber'), 'error'); return false; }
      apply(fillSeries(S.cells, S.sheet, s, { direction: v('direction'), type: v('type'), unit: v('unit'), step, stop: v('stop').trim() === '' ? null : v('stop').trim() }), 'fill');
      return true;
    },
  });
}
function subtotalDialog() {
  if (S.editing) commitEdit();
  const box = toolBox();
  const used = usedSize(S.cells, S.sheet);
  const cols = lines(box.c0, Math.min(box.c1, used.cols - 1));
  const numeric = cols.filter((c) => S.cells.slice(1, 50).some((row) => typeof row?.[c] === 'number'));
  dialog({
    title: t('sheet.cmd.subtotal'), glyph: 'subtotal', kind: 'subtotal', wide: true,
    body: `<div class="sx-form">${field(t('sheet.subtotal.by'), `<select data-st="by">${cols.map((c) => `<option value="${c}" ${c === S.active.c ? 'selected' : ''}>${escapeHtml(columnName(c))}</option>`).join('')}</select>`)}
      ${field(t('sheet.subtotal.fn'), `<select data-st="fn">${options(Object.keys(SUBTOTAL_FUNCTIONS), 'sum', (x) => t(`sheet.agg.${x}`))}</select>`)}</div>
      <p class="sx-dialog-note">${escapeHtml(t('sheet.subtotal.cols'))}</p>
      <div class="sx-sheet-list sx-check-list">${cols.map((c) => `<label><input type="checkbox" data-st-col="${c}" ${numeric.includes(c) && c !== S.active.c ? 'checked' : ''} /><span>${icon('sheetWindow')}${escapeHtml(columnName(c))}</span></label>`).join('')}</div>
      <p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.subtotal.hint'))}</span></p>`,
    ok: (dlg) => {
      const by = Number(dlg.querySelector('[data-st="by"]').value);
      const targets = [...dlg.querySelectorAll('[data-st-col]:checked')].map((x) => Number(x.dataset.stCol));
      if (!targets.length) { toast(t('sheet.subtotal.need'), 'error'); return false; }
      const out = subtotals(S.cells, S.sheet, box, { by, fn: dlg.querySelector('[data-st="fn"]').value, cols: targets, label: t('sheet.subtotal.label'), grand: t('sheet.subtotal.grand') });
      apply(out, 'subtotal');
      toast(t('sheet.subtotal.done', { n: out.groups }), 'success');
      return true;
    },
  });
}
function pivotDialog() {
  if (S.editing) commitEdit();
  const used = usedSize(S.cells, S.sheet);
  const s = sel();
  const box = single(s) ? { r0: 0, c0: 0, r1: used.rows - 1, c1: used.cols - 1 } : s;
  const cols = lines(box.c0, Math.min(box.c1, used.cols - 1));
  const name = (c) => String(S.cells[box.r0]?.[c] ?? columnLetter(c));
  const numeric = cols.find((c) => S.cells.slice(box.r0 + 1, box.r0 + 50).some((row) => typeof row?.[c] === 'number')) ?? cols[cols.length - 1];
  const textCol = cols.find((c) => c !== numeric) ?? cols[0];
  const pick = (key, current, none = false) => `<select data-pv="${key}">${none ? `<option value="">${escapeHtml(t('sheet.pivot.none'))}</option>` : ''}${cols.map((c) => `<option value="${c}" ${c === current ? 'selected' : ''}>${escapeHtml(`${columnLetter(c)} — ${name(c)}`)}</option>`).join('')}</select>`;
  dialog({
    title: t('sheet.cmd.pivotTable'), glyph: 'pivotTable', kind: 'pivot', wide: true,
    body: `<p class="sx-dialog-note">${escapeHtml(t('sheet.pivot.range', { range: rangeAddress(box) }))}</p><div class="sx-form">
      ${field(t('sheet.pivot.rows'), pick('rows', textCol))}${field(t('sheet.pivot.cols'), pick('cols', null, true))}${field(t('sheet.pivot.value'), pick('value', numeric))}
      ${field(t('sheet.pivot.agg'), `<select data-pv="agg">${options(PIVOT_AGGREGATES, 'sum', (x) => t(`sheet.agg.${x}`))}</select>`)}</div>
      <p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.pivot.hint'))}</span></p>`,
    ok: (dlg) => {
      const v = (k) => dlg.querySelector(`[data-pv="${k}"]`).value;
      const table = pivotTable(S.cells, box, { rows: Number(v('rows')), cols: v('cols') === '' ? null : Number(v('cols')), value: Number(v('value')), agg: v('agg'), total: t('sheet.pivot.total'), locale: lang() });
      send({ type: 'add-sheet-table', id: S.docId, name: t('sheet.pivot.sheetName'), names: table.names, rows: table.rows });
      toast(t('sheet.pivot.done', { rows: table.rows.length }), 'success');
      return true;
    },
  });
}
function goalSeekDialog() {
  if (S.editing) commitEdit();
  const formula = formulaOf(S.active.r, S.active.c);
  dialog({
    title: t('sheet.cmd.goalSeek'), glyph: 'goalSeek', kind: 'goalSeek',
    body: `<div class="sx-form">${field(t('sheet.goal.set'), `<input type="text" data-g="set" value="${escapeHtml(formula ? addressOf(S.active.r, S.active.c) : '')}" spellcheck="false" />`)}
      ${field(t('sheet.goal.to'), `<input type="text" data-g="to" value="" inputmode="decimal" data-dialog-input />`)}
      ${field(t('sheet.goal.by'), `<input type="text" data-g="by" value="" spellcheck="false" />`)}</div>`,
    ok: (dlg) => {
      const target = parseRange(dlg.querySelector('[data-g="set"]').value);
      const changing = parseRange(dlg.querySelector('[data-g="by"]').value);
      const goal = Number(dlg.querySelector('[data-g="to"]').value);
      if (!target || !changing || !Number.isFinite(goal)) { toast(t('sheet.goal.bad'), 'error'); return false; }
      const out = goalSeek(S.cells, S.sheet, { r: target.r0, c: target.c0 }, goal, { r: changing.r0, c: changing.c0 });
      if (out.reason) { toast(t(`sheet.goal.${out.reason}`), 'error'); return false; }
      apply({ cells: out.cells, sheet: out.sheet }, 'goalSeek');
      toast(out.ok ? t('sheet.goal.found', { cell: addressOf(changing.r0, changing.c0), value: out.value }) : t('sheet.goal.notFound'), out.ok ? 'success' : 'error');
      return true;
    },
  });
}

// ── formula auditing
function traceCmd(kind) {
  const { r, c } = S.active;
  const boxes = kind === 'pre' ? precedents(S.sheet, r, c) : dependents(S.sheet, r, c).map((d) => ({ r0: d.r, r1: d.r, c0: d.c, c1: d.c }));
  if (!boxes.length) { S.trace = null; drawOverlay(); toast(t(kind === 'pre' ? 'sheet.trace.noPre' : 'sheet.trace.noDep')); return; }
  S.trace = { kind, r, c, boxes };
  drawOverlay();
}
function goToError(direction = 1) {
  const used = usedSize(S.cells, S.sheet);
  const hits = [];
  for (let r = 0; r < used.rows; r++) for (let c = 0; c < (S.cells[r]?.length ?? 0); c++) { const v = S.cells[r][c]; if (typeof v === 'string' && ERROR_RE.test(v)) hits.push({ r, c }); }
  if (!hits.length) { toast(t('sheet.noErrors'), 'success'); return; }
  const { r, c } = S.active;
  const next = direction > 0 ? hits.find((h) => h.r > r || (h.r === r && h.c > c)) ?? hits[0] : hits[hits.length - 1];
  select(next.r, next.c);
}
function calculateNow() {
  if (!S.docId) return;
  if (S.editing) commitEdit();
  apply({ cells: recalcCells(S.cells, S.sheet), sheet: S.sheet }, 'calc', { quiet: true });
  toast(t('sheet.calculated'));
}
/** Ctrl+Shift+8: the block of filled cells around the active cell. */
function currentRegion() {
  const filled = (r, c) => r >= 0 && c >= 0 && S.cells[r]?.[c] != null && S.cells[r][c] !== '';
  let b = { r0: S.active.r, r1: S.active.r, c0: S.active.c, c1: S.active.c };
  let grown = true;
  while (grown) {
    grown = false;
    const tryGrow = (nb) => { if (nb.r0 !== b.r0 || nb.r1 !== b.r1 || nb.c0 !== b.c0 || nb.c1 !== b.c1) { b = nb; grown = true; } };
    for (let c = b.c0 - 1; c <= b.c1 + 1; c++) { if (filled(b.r0 - 1, c)) tryGrow({ ...b, r0: b.r0 - 1 }); if (filled(b.r1 + 1, c)) tryGrow({ ...b, r1: b.r1 + 1 }); }
    for (let r = b.r0 - 1; r <= b.r1 + 1; r++) { if (filled(r, b.c0 - 1)) tryGrow({ ...b, c0: b.c0 - 1 }); if (filled(r, b.c1 + 1)) tryGrow({ ...b, c1: b.c1 + 1 }); }
  }
  // The selection runs from corner to corner (anchor and active cell): the region's first cell is the active one.
  selectBox(b);
}

// ── names
function defineNameDialog(initialName = '') {
  const s = sel();
  const ref = rangeAddress(s).split(':').map((a) => a.replace(/^([A-Z]+)(\d+)$/, '$$$1$$$2')).join(':');
  dialog({
    title: t('sheet.cmd.defineName'), glyph: 'nameDefine', kind: 'defineName',
    body: `<div class="sx-form">${field(t('sheet.name.name'), `<input type="text" data-dialog-input data-n="name" value="${escapeHtml(initialName)}" spellcheck="false" />`)}${field(t('sheet.name.refers'), `<input type="text" data-n="ref" value="${escapeHtml(ref)}" spellcheck="false" />`)}</div><p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.name.hint'))}</span></p>`,
    ok: (dlg) => {
      const name = dlg.querySelector('[data-n="name"]').value.trim();
      const def = dlg.querySelector('[data-n="ref"]').value.trim().replace(/^=/, '');
      if (!isValidName(name)) { toast(t('sheet.name.bad'), 'error'); return false; }
      if (!def) { toast(t('sheet.name.badRef'), 'error'); return false; }
      setName(name, def);
      return true;
    },
  });
}
function setName(name, def) {
  const s = cloneSheet(S.sheet) ?? emptySheet();
  const names = { ...(s.names ?? {}) };
  for (const k of Object.keys(names)) if (k.toUpperCase() === name.toUpperCase()) delete names[k];
  if (def != null) names[name] = def;
  s.names = Object.keys(names).length ? names : undefined;
  apply({ cells: recalcCells(S.cells, s), sheet: s }, 'name');
  panels?.render();
  if (def != null) toast(t('sheet.name.defined', { name, ref: def }), 'success');
}
function nameManager() {
  const names = Object.entries(S.sheet?.names ?? {});
  dialog({
    title: t('sheet.cmd.nameManager'), glyph: 'nameManager', kind: 'nameManager', wide: true, okLabel: t('common.close'),
    body: names.length ? `<table class="sx-names"><thead><tr><th>${escapeHtml(t('sheet.name.name'))}</th><th>${escapeHtml(t('sheet.name.refers'))}</th><th></th></tr></thead><tbody>${names.map(([k, v]) => `<tr><td><b>${escapeHtml(k)}</b></td><td><code>${escapeHtml(v)}</code></td><td><button type="button" class="sx-tool small" data-name-go="${escapeHtml(k)}" title="${escapeHtml(t('sheet.name.go'))}" aria-label="${escapeHtml(t('sheet.name.go'))}">${icon('goToCell')}</button><button type="button" class="sx-tool small danger" data-name-del="${escapeHtml(k)}" title="${escapeHtml(t('sheet.name.delete'))}" aria-label="${escapeHtml(t('sheet.name.delete'))}">${icon('trash')}</button></td></tr>`).join('')}</tbody></table>` : `<p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.name.none'))}</span></p>`,
    ok: () => true,
  });
}
function goToName(name) {
  const def = Object.entries(S.sheet?.names ?? {}).find(([k]) => k.toUpperCase() === String(name).toUpperCase())?.[1];
  const box = def ? parseRange(def.replace(/\$/g, '')) : null;
  if (box) selectBox(box);
  return Boolean(box);
}

// ── protection
function protectCmd() {
  if (S.sheet?.protect?.on) {
    const unprotect = () => { const s = cloneSheet(S.sheet); delete s.protect; changeSheet(s, 'protect'); toast(t('sheet.unprotected')); };
    if (!S.sheet.protect.password) { unprotect(); return; }
    dialog({ title: t('sheet.cmd.protectSheet'), glyph: 'protectSheet', kind: 'unprotect', body: field(t('sheet.password'), '<input type="password" data-dialog-input autocomplete="off" />'), ok: (box) => { if (box.querySelector('input').value !== S.sheet.protect.password) { toast(t('sheet.wrongPassword'), 'error'); return false; } unprotect(); return true; } });
    return;
  }
  dialog({
    title: t('sheet.cmd.protectSheet'), glyph: 'protectSheet', kind: 'protect',
    body: `<p class="sx-dialog-note">${escapeHtml(t('sheet.protectNote'))}</p>${field(t('sheet.passwordOptional'), '<input type="password" data-dialog-input autocomplete="off" />')}`,
    ok: (box) => { const s = cloneSheet(S.sheet) ?? emptySheet(); const pw = box.querySelector('input').value; s.protect = { on: true, ...(pw ? { password: pw } : {}) }; changeSheet(s, 'protect'); toast(t('sheet.protectedOn'), 'success'); return true; },
  });
}

// ── format painter: the selection's formats go onto the next cells picked
function formatPainterCmd() {
  if (S.painter) { S.painter = null; draw(); return; }
  S.painter = copyBlock(S.cells, S.sheet, sel());
  draw();
  toast(t('sheet.painterPick'));
}
function paintFormats() {
  const block = S.painter;
  S.painter = null;
  if (!block) return;
  const s = sel();
  if (boxLocked(S.sheet, s)) { toast(t('sheet.protected'), 'error'); draw(); return; }
  const out = pasteBlock(S.cells, S.sheet, block, single(s) ? { r0: s.r0, c0: s.c0 } : s, 'formats');
  apply(out, 'format');
  selectBox(out.box, { r: out.box.r0, c: out.box.c0 });
}

/** The panels beside the cells (workbook and cell properties) ask the program for a setting change. */
const sendSettings = (patch) => {
  settings = { ...settings, ...patch };
  send({ type: 'settings', patch });
};

// ───────────────────────── files

const SAVE_FORMATS = { xlsx: 'xlsx', csv: 'csv', tsv: 'tsv', json: 'json', md: 'markdown', html: 'html' };
const baseName = (path) => String(path ?? '').split(/[\\/]/).pop() ?? '';
const stripExt = (name) => String(name).replace(/\.[a-z0-9]{1,8}$/i, '');

async function readChosenFile() {
  if (nativeFiles) {
    const [path] = await native.chooseFiles(settings.lastDirectory, [
      { name: t('sheet.openFilter'), extensions: [...IMPORT_EXTENSIONS] },
      { name: 'Excel (*.xlsx, *.xls)', extensions: ['xlsx', 'xlsm', 'xls'] }, { name: 'CSV / TSV (*.csv, *.tsv, *.txt)', extensions: ['csv', 'tsv', 'tab', 'txt'] },
      { name: 'All files (*.*)', extensions: ['*'] },
    ], false);
    if (!path) return null;
    return { name: baseName(path), path, bytes: await native.readBinaryFile(path) };
  }
  const [file] = await native.pickFilesWeb();
  return file ? { name: file.name, path: null, handle: file.handle, bytes: file.content } : null;
}

/** Excel / ODS / HTML files with more than one sheet: which one. */
function chooseSheet(names) {
  return new Promise((resolve) => {
    dialog({
      title: t('sheet.chooseSheet'), glyph: 'sheetWindow',
      body: `<div class="sx-sheet-list" role="radiogroup">${names.map((n, i) => `<label><input type="radio" name="sheet" value="${i}" ${i === 0 ? 'checked' : ''} /><span>${icon('sheetWindow')}${escapeHtml(n)}</span></label>`).join('')}</div>`,
      ok: (box) => { resolve(Number(box.querySelector('input[name="sheet"]:checked')?.value ?? 0)); return true; },
      cancel: () => resolve(null),
    });
  });
}

/** Open: a data file (or a .mychart) as a new sheet — a new chart tab in the main window. `replace`: into this sheet. */
async function openFileCmd({ replace = false } = {}) {
  try {
    const file = await readChosenFile();
    if (!file) return;
    const format = detectFormat(file.name, file.bytes);
    if (format === 'mychart') {
      if (replace) { toast(t('sheet.notData'), 'error'); return; }
      send({ type: 'open-chart', name: file.name, path: file.path, text: decodeText(file.bytes) });
      return;
    }
    let out = await importData(file.bytes, file.name, {});
    if (out.sheets?.length > 1) {
      const index = await chooseSheet(out.sheets);
      if (index == null) return;
      if (index !== out.sheet) out = await importData(file.bytes, file.name, { sheet: index });
    }
    if (!out.table.rows.length && out.table.columns.length <= 1) throw new Error('import.empty');
    const label = out.sheets?.length > 1 ? `${stripExt(file.name)} - ${out.sheets[out.sheet]}` : stripExt(file.name);
    const ext = (/\.([a-z0-9]+)$/i.exec(file.name)?.[1] ?? '').toLowerCase();
    const remember = SAVE_FORMATS[ext] ? { path: file.path, handle: file.handle ?? null, name: file.name, ext } : null;
    if (replace) {
      apply({ cells: sheetCells(out.table), sheet: out.extras ?? emptySheet() }, 'open');
      computeAutoWidths();
      if (remember) S.files[S.docId] = remember;
      renderAll();
      toast(t('notice.dataReplaced', { name: file.name, rows: out.table.rows.length }), 'success');
    } else {
      S.pendingFile = remember;
      send({ type: 'open-data', name: label, path: file.path, table: out.table, sheet: out.extras ?? null });
    }
  } catch (error) {
    reportError(error, 'open');
  }
}

async function contentFor(ext) {
  const table = tableFromCells(S.cells, S.sheet);
  if (ext === 'xlsx') return toXlsx(table, { sheetName: S.title || stripExt(S.name) || 'Data', sheet: normalizeSheet(S.sheet) });
  return exportData(table, SAVE_FORMATS[ext] ?? 'csv', { title: S.title });
}

async function saveFileCmd({ saveAs = false } = {}) {
  if (!S.docId) return;
  if (S.editing) commitEdit();
  const known = S.files[S.docId];
  try {
    if (nativeFiles) {
      let path = !saveAs && known?.path ? known.path : null;
      if (!path) {
        const base = `${settings.lastDirectory ? `${settings.lastDirectory}/` : ''}${stripExt(known?.name ?? S.name) || 'data'}.${known?.ext ?? 'xlsx'}`;
        path = await native.chooseSavePath(base, [known?.ext ?? 'xlsx', ...['xlsx', 'csv', 'tsv', 'json', 'md', 'html'].filter((x) => x !== (known?.ext ?? 'xlsx'))]);
        if (!path) return;
      }
      let ext = (/\.([a-z0-9]+)$/i.exec(path)?.[1] ?? '').toLowerCase();
      if (!SAVE_FORMATS[ext]) { ext = 'xlsx'; path = `${path}.xlsx`; }
      const content = await contentFor(ext);
      if (content instanceof Uint8Array) await native.writeBinaryFile(path, content);
      else await native.writeTextFile(path, content, '');
      S.files[S.docId] = { path, name: baseName(path), ext };
      toast(t('notice.saved', { name: baseName(path) }), 'success');
      send({ type: 'saved-data', id: S.docId, path });
      return;
    }
    let ext = known?.ext;
    if (saveAs || !known?.handle) {
      ext = await chooseFormat(ext ?? 'xlsx');
      if (!ext) return;
    }
    const content = await contentFor(ext);
    const mime = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', tsv: 'text/tab-separated-values', json: 'application/json', md: 'text/markdown', html: 'text/html' }[ext];
    const saved = await native.saveFileWeb(new Blob([content], { type: mime }), { name: `${stripExt(known?.name ?? S.name) || 'data'}.${ext}`, handle: saveAs || known?.ext !== ext ? null : known?.handle, saveAs: saveAs || !known?.handle, mime });
    if (!saved) return;
    S.files[S.docId] = { path: null, handle: saved.handle, name: saved.name, ext };
    toast(t('notice.saved', { name: saved.name }), 'success');
  } catch (error) {
    reportError(error, 'save');
  }
}

function chooseFormat(current) {
  return new Promise((resolve) => {
    dialog({
      title: t('sheet.cmd.saveFileAs'), glyph: 'saveAs',
      body: `<div class="sx-sheet-list" role="radiogroup">${Object.keys(SAVE_FORMATS).map((x) => `<label><input type="radio" name="fmt" value="${x}" ${x === current ? 'checked' : ''} /><span>${icon(x === 'xlsx' ? 'xlsxFile' : x === 'json' ? 'jsonFile' : x === 'html' ? 'htmlFile' : x === 'md' ? 'reportMarkdown' : 'csvFile')}${escapeHtml(t(`sheet.format.${x}`))}</span></label>`).join('')}</div>`,
      ok: (box) => { resolve(box.querySelector('input[name="fmt"]:checked')?.value ?? null); return true; },
      cancel: () => resolve(null),
    });
  });
}

// ── print: the sheet's cells as the print window lays them out (header and page choices are there)
function printCmd(selection = false) {
  if (!S.docId) return;
  if (S.editing) commitEdit();
  const used = usedSize(S.cells, S.sheet);
  const s = sel();
  const box = selection && (s.r0 !== s.r1 || s.c0 !== s.c1) ? s : { r0: 0, r1: Math.max(0, used.rows - 1), c0: 0, c1: Math.max(0, used.cols - 1) };
  const rows = [];
  const styles = [];
  const numbers = [];
  for (let r = box.r0; r <= box.r1; r++) {
    if (S.vis && S.vis[posOf(r)] !== r) continue;
    const row = [];
    const st = [];
    const nm = [];
    for (let c = box.c0; c <= box.c1; c++) {
      if (colHidden(c)) continue;
      row.push(display(r, c));
      const f = fmtOf(r, c);
      st.push(f ? { b: f.b, i: f.i, u: f.u, s: f.s, align: f.align, color: f.color, fill: f.fill } : null);
      nm.push(typeof S.cells[r]?.[c] === 'number');
    }
    rows.push({ n: r + 1, cells: row, styles: st, numbers: nm, head: r === 0 });
  }
  const widths = [];
  const letters = [];
  for (let c = box.c0; c <= box.c1; c++) { if (colHidden(c)) continue; widths.push(baseWidth(c)); letters.push(columnLetter(c)); }
  send({ type: 'print', id: S.docId, data: { title: S.title || stripExt(S.name), range: rangeAddress(box), rows, widths, letters, gridlines: S.gridlines } });
}

// ───────────────────────── small windows inside the page (dialogs, menus)

function dialog({ title, glyph, body, ok, cancel = () => {}, okLabel = null, wide = false, kind = '' }) {
  el.modal.hidden = false;
  el.modal.innerHTML = `<div class="sx-dialog ${wide ? 'wide' : ''}" role="dialog" aria-label="${escapeHtml(title)}" data-dialog-kind="${escapeHtml(kind)}"><header>${icon(glyph)}<b>${escapeHtml(title)}</b><span class="grow"></span><button type="button" class="window-button" data-dialog="cancel" title="${escapeHtml(t('common.close'))}" aria-label="${escapeHtml(t('common.close'))}">${icon('close')}</button></header>
    <div class="sx-dialog-body">${body}</div>
    <footer><span class="grow"></span><button type="button" class="button primary" data-dialog="ok">${icon('check')}<span>${escapeHtml(okLabel ?? t('common.ok'))}</span></button><button type="button" class="button" data-dialog="cancel">${icon('close')}<span>${escapeHtml(t('common.cancel'))}</span></button></footer></div>`;
  S.dialog = { ok, cancel };
  if (el.modal.querySelector('.stepper')) bindSteppers(el.modal, () => {});
  (el.modal.querySelector('[data-dialog-input]') ?? el.modal.querySelector('input') ?? el.modal.querySelector('[data-dialog="ok"]'))?.focus();
  el.modal.querySelector('[data-dialog-input]')?.select?.();
}
function closeDialog(accept) {
  const d = S.dialog;
  if (!d) return;
  if (accept) { if (d.ok(el.modal) === false) return; } else d.cancel();
  S.dialog = null;
  el.modal.hidden = true;
  el.modal.innerHTML = '';
  focusGrid();
}

function openMenu(items, x, y, kind = 'menu') {
  el.pop.hidden = false;
  el.pop.className = `sx-pop sx-menu-pop sx-${kind}`;
  el.pop.innerHTML = items.map((id) => {
    if (id === '-') return '<hr />';
    const c = COMMANDS[id];
    const on = c.checked?.() ? 'checked' : '';
    const glyph = c.swatch ? `<i class="sx-style-swatch" style="${swatchStyle(c.swatch)}">Aa</i>` : icon(c.icon);
    return `<button type="button" class="sx-mi ${on}" data-cmd="${id}" ${enabled(id) ? '' : 'disabled'} role="menuitem">${glyph}<span>${escapeHtml(labelOf(id))}</span><span class="sx-key">${escapeHtml(c.key ? keyLabel(c.key) : '')}</span>${on ? icon('check', 'icon mark') : ''}</button>`;
  }).join('');
  const w = el.pop.offsetWidth;
  const h = el.pop.offsetHeight;
  el.pop.style.left = `${Math.max(4, Math.min(x, window.innerWidth - w - 4))}px`;
  el.pop.style.top = `${Math.max(4, y + h > window.innerHeight - 4 ? Math.max(4, window.innerHeight - h - 4) : y)}px`;
  S.menu = { kind };
}
/** A cell style's look for its swatch (menu and panel). */
function swatchStyle(id) {
  const f = CELL_STYLES[id] ?? {};
  return `${f.fill ? `background:${f.fill};` : ''}${f.color ? `color:${f.color};` : ''}${f.b ? 'font-weight:700;' : ''}${f.i ? 'font-style:italic;' : ''}${f.bd ? `box-shadow:${borderShadow(f, f.bc ?? 'currentColor')};` : ''}`;
}
function closePop() {
  if (!el || el.pop.hidden) return;
  el.pop.hidden = true;
  el.pop.innerHTML = '';
  S.menu = null;
  for (const b of root.querySelectorAll('.sx-menu-button.open')) b.classList.remove('open');
}

// ───────────────────────── command table

const has = () => Boolean(S.docId);
const COMMANDS = {
  // File
  newSheet: { icon: 'fileNew', key: 'Ctrl+N', run: () => send({ type: 'new-chart' }) },
  openFile: { icon: 'folderOpen', key: 'Ctrl+O', run: () => openFileCmd() },
  importReplace: { icon: 'importData', enabled: has, run: () => openFileCmd({ replace: true }) },
  saveFile: { icon: 'save', key: 'Ctrl+S', enabled: has, run: () => saveFileCmd() },
  saveFileAs: { icon: 'saveAs', key: 'Ctrl+Shift+S', enabled: has, run: () => saveFileCmd({ saveAs: true }) },
  saveChart: { icon: 'saveChart', enabled: has, run: () => send({ type: 'save-chart', id: S.docId }) },
  print: { icon: 'print', key: 'Ctrl+P', enabled: has, run: () => printCmd(false) },
  printSelection: { icon: 'sheetPrint', enabled: has, run: () => printCmd(true) },
  detach: { icon: 'detachWindow', key: 'Ctrl+Shift+D', run: async () => { if (S.editing) commitEdit(); await send({ type: 'detach', id: S.docId, active: S.active, box: sel() }); } },
  dock: { icon: 'attachWindow', run: async () => { if (S.editing) commitEdit(); await send({ type: 'dock', id: S.docId, active: S.active, box: sel() }); closeWindow(false); } },
  closeWindow: { icon: 'exit', key: 'Ctrl+W', run: () => closeWindow(true) },
  // Edit
  sheetAdd: { icon: 'plus', key: 'Shift+F11', enabled: has, run: () => sheetAction('add') },
  sheetRename: { icon: 'edit', enabled: has, run: () => sheetAction('rename', S.menuSheet) },
  sheetDuplicate: { icon: 'duplicate', enabled: has, run: () => sheetAction('duplicate', S.menuSheet) },
  sheetLeft: { icon: 'chevronLeft', enabled: () => has() && (S.menuSheet ?? 0) > 0, run: () => sheetAction('left', S.menuSheet) },
  sheetRight: { icon: 'chevronRight', enabled: () => has() && (S.menuSheet ?? 0) < (S.sheets?.names.length ?? 1) - 1, run: () => sheetAction('right', S.menuSheet) },
  sheetDelete: { icon: 'trash', enabled: () => has() && (S.sheets?.names.length ?? 1) > 1, run: () => sheetAction('delete', S.menuSheet) },
  undo: { icon: 'undo', key: 'Ctrl+Z', enabled: () => has() && S.canUndo, run: () => { if (S.editing) cancelEdit(); send({ type: 'undo', id: S.docId }); } },
  redo: { icon: 'redo', key: 'Ctrl+Y', enabled: () => has() && S.canRedo, run: () => send({ type: 'redo', id: S.docId }) },
  cut: { icon: 'cut', key: 'Ctrl+X', enabled: has, run: () => copyCells(true) },
  copy: { icon: 'copy', key: 'Ctrl+C', enabled: has, run: () => copyCells(false) },
  paste: { icon: 'paste', key: 'Ctrl+V', enabled: has, run: () => pasteFromClipboard('all') },
  pasteValues: { icon: 'pasteValues', key: 'Ctrl+Shift+V', enabled: has, run: () => pasteFromClipboard('values') },
  pasteFormats: { icon: 'formatPainter', enabled: () => has() && Boolean(S.clip), run: () => pasteText(S.clip?.text, 'formats') },
  clearContents: { icon: 'clear', key: 'Delete', enabled: has, run: () => clearCmd('values') },
  clearFormats: { icon: 'clearFormat', enabled: has, run: () => clearCmd('formats') },
  clearAll: { icon: 'clearAll', enabled: has, run: () => clearCmd('all') },
  selectAll: { icon: 'selectAll', key: 'Ctrl+A', enabled: has, run: () => { const u = usedSize(S.cells, S.sheet); selectBox({ r0: 0, c0: 0, r1: Math.max(0, u.rows - 1), c1: Math.max(0, u.cols - 1) }, { r: 0, c: 0 }); } },
  find: { icon: 'search', key: 'Ctrl+F', enabled: has, run: () => openFind(false) },
  replace: { icon: 'replace', key: 'Ctrl+H', enabled: has, run: () => openFind(true) },
  goTo: { icon: 'goToCell', key: 'Ctrl+G', enabled: has, run: () => goToCmd() },
  fillDown: { icon: 'fillDown', key: 'Ctrl+D', enabled: has, run: () => fillCmd('down') },
  fillRight: { icon: 'fillRight', key: 'Ctrl+R', enabled: has, run: () => fillCmd('right') },
  pasteTranspose: { icon: 'pasteTranspose', enabled: has, run: async () => { let text = ''; try { text = await native.clipboardRead(); } catch { text = S.clip?.text ?? ''; } pasteText(text, 'transpose'); } },
  insertDate: { icon: 'insertDate', key: 'Ctrl+;', enabled: has, run: () => insertNowCmd('date') },
  insertTime: { icon: 'insertTime', key: 'Ctrl+Shift+;', enabled: has, run: () => insertNowCmd('time') },
  selectColumn: { icon: 'selectColumn', key: 'Ctrl+Space', enabled: has, run: () => { const s = sel(); S.anchor = { r: S.view.rows - 1, c: s.c0 }; S.active = { r: 0, c: s.c1 }; refreshSelection(); } },
  selectRow: { icon: 'selectRow', key: 'Shift+Space', enabled: has, run: () => { const s = sel(); S.anchor = { r: s.r0, c: S.view.cols - 1 }; S.active = { r: s.r1, c: 0 }; refreshSelection(); } },
  // View
  zoomIn: { icon: 'zoomIn', run: () => setZoom(S.zoom + 0.1) },
  zoomOut: { icon: 'zoomOut', run: () => setZoom(S.zoom - 0.1) },
  zoom100: { icon: 'zoomReset', run: () => setZoom(1) },
  freezeTop: { icon: 'freezeRow', checked: () => S.frozen && !S.sheet?.freeze, run: () => { S.frozen = !S.frozen; if (S.sheet?.freeze) { const s = cloneSheet(S.sheet); delete s.freeze; apply({ cells: S.cells, sheet: s }, 'freeze'); } renderAll(); } },
  freezePanes: { icon: 'freezePanes', enabled: has, checked: () => Boolean(S.sheet?.freeze && (S.sheet.freeze.rows || S.sheet.freeze.cols)), run: () => { const s = cloneSheet(S.sheet) ?? emptySheet(); const { r, c } = S.active; s.freeze = { rows: r, cols: c }; if (!r && !c) s.freeze = { rows: 0, cols: 0, none: true }; apply({ cells: S.cells, sheet: s }, 'freeze'); renderAll(); } },
  freezeFirstColumn: { icon: 'freezeColumn', enabled: has, checked: () => S.sheet?.freeze?.cols === 1 && !S.sheet.freeze.rows, run: () => { const s = cloneSheet(S.sheet) ?? emptySheet(); s.freeze = { rows: 0, cols: 1 }; apply({ cells: S.cells, sheet: s }, 'freeze'); renderAll(); } },
  unfreezePanes: { icon: 'unfreeze', enabled: () => has() && (frozenRows() > 0 || frozenCols() > 0), run: () => { const s = cloneSheet(S.sheet) ?? emptySheet(); s.freeze = { rows: 0, cols: 0, none: true }; S.frozen = false; apply({ cells: S.cells, sheet: s }, 'freeze'); renderAll(); } },
  gridlines: { icon: 'grid', checked: () => S.gridlines, run: () => { S.gridlines = !S.gridlines; draw(); } },
  formulaBar: { icon: 'functionIcon', checked: () => S.formulaBar, run: () => { S.formulaBar = !S.formulaBar; draw(); } },
  showFormulas: { icon: 'textTool', key: 'Ctrl+`', checked: () => S.showFormulas, run: () => { S.showFormulas = !S.showFormulas; draw(); } },
  // Insert
  insertRows: { icon: 'addRow', key: 'Ctrl+Shift+=', enabled: has, run: () => insertRowsCmd(false) },
  insertRowsBelow: { icon: 'insertCells', enabled: has, run: () => insertRowsCmd(true) },
  insertColumns: { icon: 'addColumn', enabled: has, run: () => insertColumnsCmd(false) },
  insertColumnsRight: { icon: 'insertCells', enabled: has, run: () => insertColumnsCmd(true) },
  deleteRows: { icon: 'deleteRow', key: 'Ctrl+-', enabled: has, run: () => deleteRowsCmd() },
  deleteColumns: { icon: 'deleteColumn', enabled: has, run: () => deleteColumnsCmd() },
  autoSum: { icon: 'autoSum', key: 'Alt+=', enabled: has, run: () => autoSum('SUM') },
  insertFunction: { icon: 'functionIcon', key: 'Shift+F3', enabled: has, run: () => functionPicker() },
  // Format
  bold: { icon: 'bold', key: 'Ctrl+B', enabled: has, checked: () => Boolean(fmtOf(S.active.r, S.active.c)?.b), run: () => toggleFormat('b') },
  italic: { icon: 'italic', key: 'Ctrl+I', enabled: has, checked: () => Boolean(fmtOf(S.active.r, S.active.c)?.i), run: () => toggleFormat('i') },
  underline: { icon: 'underline', key: 'Ctrl+U', enabled: has, checked: () => Boolean(fmtOf(S.active.r, S.active.c)?.u), run: () => toggleFormat('u') },
  strike: { icon: 'strike', key: 'Ctrl+5', enabled: has, checked: () => Boolean(fmtOf(S.active.r, S.active.c)?.s), run: () => toggleFormat('s') },
  alignLeft: { icon: 'textAlignLeft', enabled: has, checked: () => fmtOf(S.active.r, S.active.c)?.align === 'left', run: () => setFormat({ align: fmtOf(S.active.r, S.active.c)?.align === 'left' ? null : 'left' }) },
  alignCenter: { icon: 'textAlignCenter', enabled: has, checked: () => fmtOf(S.active.r, S.active.c)?.align === 'center', run: () => setFormat({ align: fmtOf(S.active.r, S.active.c)?.align === 'center' ? null : 'center' }) },
  alignRight: { icon: 'textAlignRight', enabled: has, checked: () => fmtOf(S.active.r, S.active.c)?.align === 'right', run: () => setFormat({ align: fmtOf(S.active.r, S.active.c)?.align === 'right' ? null : 'right' }) },
  formatCurrency: { icon: 'formatCurrency', enabled: has, run: () => setNumberFormat('currency') },
  formatPercent: { icon: 'formatPercent', key: 'Ctrl+Shift+5', enabled: has, run: () => setNumberFormat('percent') },
  formatThousands: { icon: 'formatThousands', enabled: has, run: () => setNumberFormat('thousands') },
  formatGeneral: { icon: 'numberFormat', enabled: has, run: () => setNumberFormat('general') },
  formatCustom: { icon: 'numberFormat', key: 'Ctrl+1', enabled: has, run: () => customFormatDialog() },
  decimalMore: { icon: 'decimalMore', enabled: has, run: () => changeDecimals(1) },
  decimalLess: { icon: 'decimalLess', enabled: has, run: () => changeDecimals(-1) },
  borderMenu: { icon: 'borderMenu', enabled: has, run: () => openToolMenu('borderMenu', BORDER_ITEMS) },
  ...Object.fromEntries([['borderAll', 'all'], ['borderOutline', 'outline'], ['borderTop', 'top'], ['borderBottom', 'bottom'], ['borderLeft', 'left'], ['borderRight', 'right'], ['borderThickBottom', 'thickBottom'], ['borderNone', 'none']]
    .map(([id, kind]) => [id, { icon: id, enabled: has, run: () => borderCmd(kind) }])),
  condMenu: { icon: 'condFormat', enabled: has, run: () => openToolMenu('condMenu', COND_ITEMS) },
  ...Object.fromEntries([['condBar', 'bar'], ['condScale', 'scale'], ['condScale2', 'scale2'], ['condAbove', 'above'], ['condBelow', 'below'], ['condTop', 'top'], ['condBottom', 'bottom'], ['condDup', 'dup'], ['condUnique', 'unique'], ['condNeg', 'neg']]
    .map(([id, kind]) => [id, { icon: id, enabled: has, run: () => condCmd(kind) }])),
  condClear: { icon: 'condClear', enabled: () => has() && hasCond(S.sheet), run: () => condClearCmd(false) },
  condClearAll: { icon: 'condClearAll', enabled: () => has() && hasCond(S.sheet), run: () => condClearCmd(true) },
  tableMenu: { icon: 'tableStyle', enabled: has, run: () => openToolMenu('tableMenu', TABLE_ITEMS) },
  ...Object.fromEntries(['blue', 'green', 'orange', 'gray'].map((k) => [`table${k[0].toUpperCase()}${k.slice(1)}`, { icon: `table${k[0].toUpperCase()}${k.slice(1)}`, enabled: has, run: () => tableStyleCmd(k) }])),
  autofit: { icon: 'fitWidth', enabled: has, run: () => { const s = sel(); autofit(Array.from({ length: s.c1 - s.c0 + 1 }, (_, i) => s.c0 + i)); } },
  autofitRows: { icon: 'fitHeight', enabled: has, run: () => { const s = sel(); autofitRows(lines(s.r0, s.r1)); } },
  rowHeight: { icon: 'rowHeight', enabled: has, run: () => sizeDialog('row') },
  columnWidth: { icon: 'columnWidth', enabled: has, run: () => sizeDialog('col') },
  hideRows: { icon: 'hideRows', key: 'Ctrl+9', enabled: has, run: () => hideCmd('row', true) },
  unhideRows: { icon: 'unhideRows', key: 'Ctrl+Shift+9', enabled: () => has() && Boolean(S.sheet?.hiddenRows), run: () => hideCmd('row', false) },
  hideColumns: { icon: 'hideColumns', key: 'Ctrl+0', enabled: has, run: () => hideCmd('col', true) },
  unhideColumns: { icon: 'unhideColumns', key: 'Ctrl+Shift+0', enabled: () => has() && Boolean(S.sheet?.hiddenCols), run: () => hideCmd('col', false) },
  mergeCenter: { icon: 'mergeCenter', enabled: has, run: () => mergeCmd('center') },
  mergeAcross: { icon: 'mergeAcross', enabled: has, run: () => mergeCmd('across') },
  mergeCells: { icon: 'mergeCells', enabled: has, run: () => mergeCmd('merge') },
  unmergeCells: { icon: 'unmergeCells', enabled: () => has() && Boolean(S.sheet?.merges?.length), run: () => changeSheet(unmergeCells(S.sheet, sel()), 'merge') },
  wrapText: { icon: 'wrapText', enabled: has, checked: () => Boolean(fmtOf(S.active.r, S.active.c)?.wrap), run: () => toggleFormat('wrap') },
  alignTop: { icon: 'alignTop', enabled: has, checked: () => fmtOf(S.active.r, S.active.c)?.va === 'top', run: () => setFormat({ va: fmtOf(S.active.r, S.active.c)?.va === 'top' ? null : 'top' }) },
  alignMiddle: { icon: 'alignMiddle', enabled: has, checked: () => (fmtOf(S.active.r, S.active.c)?.va ?? 'middle') === 'middle', run: () => setFormat({ va: null }) },
  alignBottom: { icon: 'alignBottom', enabled: has, checked: () => fmtOf(S.active.r, S.active.c)?.va === 'bottom', run: () => setFormat({ va: fmtOf(S.active.r, S.active.c)?.va === 'bottom' ? null : 'bottom' }) },
  indentMore: { icon: 'indentMore', enabled: has, run: () => indentStep(1) },
  indentLess: { icon: 'indentLess', enabled: has, run: () => indentStep(-1) },
  fontBigger: { icon: 'fontBigger', key: 'Ctrl+Shift+.', enabled: has, run: () => fontStep(1) },
  fontSmaller: { icon: 'fontSmaller', key: 'Ctrl+Shift+,', enabled: has, run: () => fontStep(-1) },
  formatPainter: { icon: 'painterBrush', enabled: has, checked: () => Boolean(S.painter), run: () => formatPainterCmd() },
  cellStyleMenu: { icon: 'cellStyles', enabled: has, run: () => openToolMenu('cellStyleMenu', CELL_STYLE_ITEMS) },
  ...Object.fromEntries(Object.keys(CELL_STYLES).map((k) => [`cellStyle:${k}`, { icon: 'cellStyles', swatch: k, enabled: has, run: () => cellStyleCmd(k) }])),
  insertCellsDown: { icon: 'shiftDown', enabled: has, run: () => shiftCmd('down') },
  insertCellsRight: { icon: 'shiftRight', enabled: has, run: () => shiftCmd('right') },
  deleteCellsUp: { icon: 'shiftUp', enabled: has, run: () => shiftCmd('up') },
  deleteCellsLeft: { icon: 'shiftLeft', enabled: has, run: () => shiftCmd('left') },
  // Data
  sortAsc: { icon: 'sortAsc', enabled: has, run: () => sortCmd(1) },
  sortDesc: { icon: 'sortDesc', enabled: has, run: () => sortCmd(-1) },
  filter: { icon: 'filter', key: 'Ctrl+Shift+L', enabled: has, checked: () => S.filter.on, run: () => toggleFilter() },
  clearFilter: { icon: 'filterClear', enabled: () => S.filter.on && S.filtered, run: () => { S.filter.hidden = {}; S.filter.cond = {}; updateVisible(); renderAll(); } },
  chartRange: { icon: 'chartRange', enabled: has, run: () => chartRange() },
  removeDuplicates: { icon: 'removeDup', enabled: has, run: () => removeDuplicatesCmd() },
  textToColumns: { icon: 'textToColumns', enabled: has, run: () => textToColumnsCmd() },
  trimSpaces: { icon: 'trimSpaces', enabled: has, run: () => textToolCmd('trim') },
  upperCase: { icon: 'upperCase', enabled: has, run: () => textToolCmd('upper') },
  lowerCase: { icon: 'lowerCase', enabled: has, run: () => textToolCmd('lower') },
  properCase: { icon: 'properCase', enabled: has, run: () => textToolCmd('proper') },
  makeChart: { icon: 'newChart', key: 'F11', enabled: has, run: () => makeChart() },
  sortCustom: { icon: 'sortCustom', enabled: has, run: () => sortDialog() },
  filterBySelection: { icon: 'filterSelection', enabled: has, run: () => filterBySelection() },
  dataValidation: { icon: 'dataValidation', enabled: has, run: () => validationDialog() },
  clearValidation: { icon: 'validationClear', enabled: () => has() && Boolean(S.sheet?.valid?.length), run: () => changeSheet(setValidation(S.sheet, sel(), null), 'validation') },
  circleInvalid: { icon: 'circleInvalid', enabled: () => has() && Boolean(S.sheet?.valid?.length), run: () => { S.circles = invalidCells(S.cells, S.sheet); drawOverlay(); toast(t('sheet.valid.circled', { n: S.circles.length }), S.circles.length ? 'error' : 'success'); } },
  clearCircles: { icon: 'circleClear', enabled: () => Boolean(S.circles?.length), run: () => { S.circles = null; drawOverlay(); } },
  fillSeries: { icon: 'fillSeries', enabled: has, run: () => seriesDialog() },
  subtotal: { icon: 'subtotal', enabled: has, run: () => subtotalDialog() },
  pivotTable: { icon: 'pivotTable', enabled: has, run: () => pivotDialog() },
  goalSeek: { icon: 'goalSeek', enabled: has, run: () => goalSeekDialog() },
  // Formulas
  tracePrecedents: { icon: 'tracePrecedents', enabled: has, run: () => traceCmd('pre') },
  traceDependents: { icon: 'traceDependents', enabled: has, run: () => traceCmd('dep') },
  removeArrows: { icon: 'removeArrows', enabled: () => Boolean(S.trace), run: () => { S.trace = null; drawOverlay(); } },
  goToError: { icon: 'goToError', enabled: has, run: () => goToError(1) },
  calculateNow: { icon: 'calculateNow', key: 'F9', enabled: has, run: () => calculateNow() },
  defineName: { icon: 'nameDefine', enabled: has, run: () => defineNameDialog() },
  nameManager: { icon: 'nameManager', key: 'Ctrl+F3', enabled: has, run: () => nameManager() },
  selectRegion: { icon: 'selectRegion', key: 'Ctrl+Shift+8', enabled: has, run: () => currentRegion() },
  // Review
  insertNote: { icon: 'noteAdd', key: 'Shift+F2', enabled: has, run: () => noteDialog() },
  deleteNote: { icon: 'noteDelete', enabled: () => has() && Boolean(S.sheet?.notes), run: () => changeSheet(setCellText(S.sheet, 'notes', sel(), null), 'note') },
  showNotes: { icon: 'notesShow', checked: () => S.showNotes, run: () => { S.showNotes = !S.showNotes; drawOverlay(); } },
  nextNote: { icon: 'noteNext', enabled: () => has() && Boolean(S.sheet?.notes), run: () => stepNote(1) },
  prevNote: { icon: 'notePrev', enabled: () => has() && Boolean(S.sheet?.notes), run: () => stepNote(-1) },
  insertLink: { icon: 'linkInsert', key: 'Ctrl+K', enabled: has, run: () => linkDialog() },
  removeLink: { icon: 'linkRemove', enabled: () => has() && Boolean(S.sheet?.links), run: () => changeSheet(setCellText(S.sheet, 'links', sel(), null), 'link') },
  openLink: { icon: 'linkOpen', enabled: () => has() && Boolean(S.sheet?.links?.[cellKey(S.active.r, S.active.c)]), run: () => openLink() },
  protectSheet: { icon: 'protectSheet', checked: () => Boolean(S.sheet?.protect?.on), enabled: has, run: () => protectCmd() },
  lockCells: { icon: 'lockCell', checked: () => !fmtOf(S.active.r, S.active.c)?.unlocked, enabled: () => has() && !S.sheet?.protect?.on, run: () => setFormat({ unlocked: fmtOf(S.active.r, S.active.c)?.unlocked ? null : true }) },
  // Panels beside the cells (the workbook and the cell's properties)
  workbookPanel: { icon: 'panelLeft', checked: () => settings.sheetLeftPanel !== false, run: () => { sendSettings({ sheetLeftPanel: settings.sheetLeftPanel === false }); panels?.layout(); } },
  propertiesPanel: { icon: 'panelRight', checked: () => settings.sheetRightPanel !== false, run: () => { sendSettings({ sheetRightPanel: settings.sheetRightPanel === false }); panels?.layout(); } },
  // Window
  reconnect: { icon: 'refresh', run: () => { S.waiting = true; renderLink(); send({ type: 'hello' }); waitForMain(); } },
  cancelEdit: { icon: 'close', run: () => cancelEdit() },
  commitEdit: { icon: 'check', run: () => (S.editing ? commitEdit() : undefined) },
};
// ── Commands of the right-click menus that act on what was clicked (a text field, a name, a function, a tab …).
function textTarget() {
  const f = S.textTarget;
  return f && f.isConnected ? f : null;
}
function textEdit(kind) {
  const f = textTarget();
  if (!f) return;
  f.focus();
  const a = f.selectionStart ?? 0;
  const b = f.selectionEnd ?? a;
  const put = (text) => { f.setRangeText(text, f.selectionStart ?? a, f.selectionEnd ?? b, 'end'); f.dispatchEvent(new Event('input', { bubbles: true })); };
  if (kind === 'selectAll') { f.select(); return; }
  const chosen = f.value.slice(a, b);
  if (kind === 'copy' || kind === 'cut') { if (chosen) navigator.clipboard?.writeText(chosen).catch(() => {}); if (kind === 'cut' && !f.readOnly) put(''); return; }
  if (kind === 'delete' && !f.readOnly) { put(''); return; }
  if (kind === 'paste' && !f.readOnly) navigator.clipboard?.readText().then((text) => put(text)).catch(() => {});
}
const editable = () => { const f = textTarget(); return Boolean(f) && !f.readOnly && !f.disabled; };
const chosenText = () => { const f = textTarget(); return Boolean(f) && (f.selectionEnd ?? 0) > (f.selectionStart ?? 0); };
Object.assign(COMMANDS, {
  textCut: { icon: 'cut', enabled: () => editable() && chosenText(), run: () => textEdit('cut') },
  textCopy: { icon: 'copy', enabled: chosenText, run: () => textEdit('copy') },
  textPaste: { icon: 'paste', enabled: editable, run: () => textEdit('paste') },
  textDelete: { icon: 'clear', enabled: () => editable() && chosenText(), run: () => textEdit('delete') },
  textSelectAll: { icon: 'selectAll', enabled: () => Boolean(textTarget()?.value), run: () => textEdit('selectAll') },
  nameGo: { icon: 'goTo', enabled: () => Boolean(S.menuTarget?.name), run: () => { goToName(S.menuTarget.name); focusGrid(); } },
  nameDelete: { icon: 'trash', enabled: () => has() && Boolean(S.menuTarget?.name), run: () => setName(S.menuTarget.name, null) },
  fnInsert: { icon: 'functionIcon', enabled: () => has() && Boolean(S.menuTarget?.fn), run: () => insertFunction(S.menuTarget.fn) },
  objectGo: { icon: 'goToCell', enabled: () => S.menuTarget?.obj != null, run: () => { const b = panels?.objectBox(S.menuTarget.obj); if (b) { selectBox(b); focusGrid(); } } },
  tabClose: { icon: 'closeTab', enabled: () => Boolean(S.menuDoc), run: () => send({ type: 'close-tab', id: S.menuDoc }) },
  tabActivate: { icon: 'sheetWindow', enabled: () => Boolean(S.menuDoc) && S.menuDoc !== S.docId, run: () => { if (S.editing) commitEdit(); send({ type: 'activate', id: S.menuDoc }); } },
});
const TEXT_ITEMS = ['textCut', 'textCopy', 'textPaste', 'textDelete', '-', 'textSelectAll'];
const SHEET_ITEMS = ['sheetAdd', 'sheetRename', 'sheetDuplicate', '-', 'sheetLeft', 'sheetRight', '-', 'sheetDelete'];
/** What a right-click shows: the menu of the thing under the pointer (never the browser's). */
function contextItems(target) {
  if (target.closest('input:not([type=checkbox]):not([type=radio]):not([type=color]):not([type=range]), textarea')) {
    S.textTarget = target.closest('input, textarea');
    return TEXT_ITEMS;
  }
  if (target.closest('.sx-modal')) return null;
  const sheet = target.closest('[data-psheet]');
  if (sheet) { S.menuSheet = Number(sheet.dataset.psheet); return SHEET_ITEMS; }
  const name = target.closest('[data-pname]');
  if (name) { S.menuTarget = { name: name.dataset.pname }; return ['nameGo', 'nameDelete', '-', 'defineName', 'nameManager']; }
  const fn = target.closest('[data-pfn]');
  if (fn) { S.menuTarget = { fn: fn.dataset.pfn }; return ['fnInsert', '-', 'insertFunction', 'autoSum']; }
  const obj = target.closest('[data-pobj]');
  if (obj) { S.menuTarget = { obj: Number(obj.dataset.pobj) }; return ['objectGo', '-', 'deleteNote', 'removeLink', 'clearValidation', 'unmergeCells']; }
  if (target.closest('.sx-panel-left')) { S.menuSheet = S.sheets?.active ?? 0; return ['workbookPanel', '-', 'sheetAdd', 'sheetRename', '-', 'defineName', 'nameManager', 'insertFunction']; }
  if (target.closest('.sx-panel-right')) return ['propertiesPanel', '-', 'bold', 'italic', 'underline', '-', 'alignLeft', 'alignCenter', 'alignRight', 'wrapText', '-', 'formatCustom', 'formatPainter', 'clearFormats'];
  const tab = target.closest('[data-tab]');
  if (tab) { S.menuDoc = tab.dataset.tab; return ['tabActivate', 'tabClose', '-', 'newSheet', 'openFile', 'saveFile']; }
  if (target.closest('.sx-tabs')) return ['newSheet', 'openFile'];
  if (target.closest('.sx-status')) return ['zoomIn', 'zoomOut', 'zoom100', '-', 'formulaBar', 'gridlines', 'showFormulas'];
  if (target.closest('.sx-fbar')) return ['insertFunction', 'autoSum', 'defineName', '-', 'formulaBar'];
  if (target.closest('.sx-corner')) return ['selectAll', '-', 'clearFormats', 'clearAll'];
  return CONTEXT;
}
let contextBound = false;
function bindContextMenus() {
  if (contextBound) return;
  contextBound = true;
  document.addEventListener('contextmenu', (event) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    const items = contextItems(event.target);
    if (items) openMenu(items, event.clientX, event.clientY, 'context');
  });
}

const MENUS = {
  file: ['newSheet', 'openFile', 'importReplace', '-', 'saveFile', 'saveFileAs', 'saveChart', '-', 'print', 'printSelection', '-', ...(embed ? ['detach'] : ['dock', 'closeWindow'])],
  edit: ['undo', 'redo', '-', 'cut', 'copy', 'paste', 'pasteValues', 'pasteFormats', 'pasteTranspose', 'formatPainter', '-', 'fillDown', 'fillRight', 'fillSeries', '-', 'clearContents', 'clearFormats', 'clearAll', '-', 'selectAll', 'selectRegion', 'selectRow', 'selectColumn', 'find', 'replace', 'goTo'],
  view: ['workbookPanel', 'propertiesPanel', '-', 'zoomIn', 'zoomOut', 'zoom100', '-', 'freezePanes', 'freezeTop', 'freezeFirstColumn', 'unfreezePanes', '-', 'gridlines', 'formulaBar', 'showFormulas', 'showNotes'],
  insert: ['insertRows', 'insertRowsBelow', 'insertColumns', 'insertColumnsRight', '-', 'insertCellsDown', 'insertCellsRight', 'deleteCellsUp', 'deleteCellsLeft', '-', 'deleteRows', 'deleteColumns', '-', 'pivotTable', 'makeChart', '-', 'insertNote', 'insertLink', '-', 'autoSum', 'insertFunction', '-', 'insertDate', 'insertTime'],
  format: ['bold', 'italic', 'underline', 'strike', 'fontBigger', 'fontSmaller', '-', 'alignLeft', 'alignCenter', 'alignRight', 'alignTop', 'alignMiddle', 'alignBottom', 'indentMore', 'indentLess', 'wrapText', '-', 'mergeCenter', 'mergeAcross', 'mergeCells', 'unmergeCells', '-', 'formatGeneral', 'formatThousands', 'formatCurrency', 'formatPercent', 'decimalMore', 'decimalLess', 'formatCustom', '-', 'borderAll', 'borderOutline', 'borderThickBottom', 'borderNone', '-', 'cellStyleMenu', 'condMenu', 'condClear', 'tableMenu', '-', 'rowHeight', 'autofitRows', 'hideRows', 'unhideRows', '-', 'columnWidth', 'autofit', 'hideColumns', 'unhideColumns', '-', 'clearFormats'],
  formulas: ['autoSum', 'insertFunction', '-', 'defineName', 'nameManager', '-', 'tracePrecedents', 'traceDependents', 'removeArrows', 'showFormulas', 'goToError', '-', 'calculateNow'],
  data: ['sortAsc', 'sortDesc', 'sortCustom', 'filter', 'filterBySelection', 'clearFilter', '-', 'dataValidation', 'clearValidation', 'circleInvalid', 'clearCircles', '-', 'removeDuplicates', 'textToColumns', 'trimSpaces', 'upperCase', 'lowerCase', 'properCase', '-', 'subtotal', 'pivotTable', 'goalSeek', '-', 'makeChart', 'chartRange', 'importReplace'],
  review: ['insertNote', 'deleteNote', 'prevNote', 'nextNote', 'showNotes', '-', 'insertLink', 'openLink', 'removeLink', '-', 'lockCells', 'protectSheet'],
};
const MENU_ICONS = { file: 'file', edit: 'edit', view: 'eye', insert: 'insertCells', format: 'fillColor', formulas: 'functionIcon', data: 'dataGrid', review: 'noteAdd' };
const CELL_STYLE_ITEMS = Object.keys(CELL_STYLES).map((k) => `cellStyle:${k}`);
const BORDER_ITEMS = ['borderAll', 'borderOutline', 'borderTop', 'borderBottom', 'borderLeft', 'borderRight', 'borderThickBottom', '-', 'borderNone'];
const COND_ITEMS = ['condBar', 'condScale', 'condScale2', '-', 'condAbove', 'condBelow', 'condTop', 'condBottom', 'condDup', 'condUnique', 'condNeg', '-', 'condClear', 'condClearAll'];
const TABLE_ITEMS = ['tableBlue', 'tableGreen', 'tableOrange', 'tableGray'];
/** A toolbar button's drop-down list, under the button. */
function openToolMenu(id, items) {
  const b = el.toolbar.querySelector(`[data-cmd="${id}"]`) ?? el.sx.querySelector(`[data-cmd="${id}"]`);
  const r = b?.getBoundingClientRect() ?? { left: 40, bottom: 80 };
  openMenu(items, r.left, r.bottom + 2, `tool-${id}`);
}
const CONTEXT = ['cut', 'copy', 'paste', 'pasteValues', 'pasteTranspose', '-', 'insertRows', 'insertColumns', 'deleteRows', 'deleteColumns', 'insertCellsDown', 'deleteCellsUp', '-', 'clearContents', 'clearFormats', '-', 'sortAsc', 'sortDesc', 'filter', 'filterBySelection', '-', 'insertNote', 'insertLink', 'dataValidation', '-', 'mergeCenter', 'unmergeCells', 'wrapText', '-', 'defineName', 'makeChart', 'chartRange', 'printSelection'];

const labelOf = (id) => t(`sheet.cmd.${id}`);
const tipOf = (id) => { const c = COMMANDS[id]; return c?.key ? `${labelOf(id)} (${keyLabel(c.key)})` : labelOf(id); };
function enabled(id) { const c = COMMANDS[id]; return Boolean(c) && (c.enabled ? c.enabled() : true); }
/** Commands that change cells (refused on locked cells of a protected sheet) and that change the sheet's shape. */
const EDITS = new Set(['cut', 'paste', 'pasteValues', 'pasteFormats', 'pasteTranspose', 'clearContents', 'clearFormats', 'clearAll', 'fillDown', 'fillRight', 'insertDate', 'insertTime', 'autoSum',
  'bold', 'italic', 'underline', 'strike', 'alignLeft', 'alignCenter', 'alignRight', 'formatCurrency', 'formatPercent', 'formatThousands', 'formatGeneral', 'formatCustom', 'decimalMore', 'decimalLess',
  'wrapText', 'alignTop', 'alignMiddle', 'alignBottom', 'indentMore', 'indentLess', 'fontBigger', 'fontSmaller', 'fillSeries', 'trimSpaces', 'upperCase', 'lowerCase', 'properCase', 'removeDuplicates', 'textToColumns',
  'insertNote', 'deleteNote', 'insertLink', 'removeLink', 'dataValidation', 'clearValidation', 'goalSeek',
  ...Object.keys(CELL_STYLES).map((k) => `cellStyle:${k}`), 'borderAll', 'borderOutline', 'borderTop', 'borderBottom', 'borderLeft', 'borderRight', 'borderThickBottom', 'borderNone',
  'condBar', 'condScale', 'condScale2', 'condAbove', 'condBelow', 'condTop', 'condBottom', 'condDup', 'condUnique', 'condNeg', 'condClear', 'condClearAll', 'tableBlue', 'tableGreen', 'tableOrange', 'tableGray']);
const SHAPE = new Set(['insertRows', 'insertRowsBelow', 'insertColumns', 'insertColumnsRight', 'deleteRows', 'deleteColumns', 'sortAsc', 'sortDesc', 'sortCustom', 'subtotal', 'mergeCenter', 'mergeAcross', 'mergeCells', 'unmergeCells',
  'insertCellsDown', 'insertCellsRight', 'deleteCellsUp', 'deleteCellsLeft', 'hideRows', 'unhideRows', 'hideColumns', 'unhideColumns', 'rowHeight', 'columnWidth', 'autofit', 'autofitRows', 'importReplace', 'defineName', 'freezePanes', 'freezeFirstColumn', 'unfreezePanes']);
async function run(id) {
  const c = COMMANDS[id];
  if (!c || !enabled(id)) return;
  if (S.sheet?.protect?.on && (SHAPE.has(id) || (EDITS.has(id) && boxLocked(S.sheet, sel())))) { closePop(); toast(t('sheet.protected'), 'error'); return; }
  closePop();
  try { await c.run(); } catch (error) { reportError(error, id); }
  updateToolbarState();
}

function functionPicker() {
  dialog({
    title: t('sheet.cmd.insertFunction'), glyph: 'functionIcon',
    body: `<input type="search" class="sx-fn-search" data-dialog-input placeholder="${escapeHtml(t('sheet.fnSearch'))}" aria-label="${escapeHtml(t('sheet.fnSearch'))}" spellcheck="false" />
      <div class="sx-fn-list" role="listbox">${FUNCTION_NAMES.map((n, i) => `<label data-fn-row="${n}"><input type="radio" name="fn" value="${n}" ${i === 0 ? 'checked' : ''} /><b>${n}</b><span>${escapeHtml(t(`sheet.fn.${n}`, null, ''))}</span></label>`).join('')}</div>`,
    ok: (box) => { const name = box.querySelector('input[name="fn"]:checked')?.value; setTimeout(() => insertFunction(name), 0); return true; },
  });
}

function setZoom(z) {
  S.zoom = Math.round(Math.max(0.5, Math.min(2, z)) * 10) / 10;
  layout();
  draw();
  renderStatus();
}

// ───────────────────────── events

const SHORTCUTS = Object.entries(COMMANDS).filter(([, c]) => c.key).map(([id, c]) => [id, c.key]);
// Embedded in the main window, the window-wide keys are the main window's: Ctrl+S saves the chart, Ctrl+N makes a
// new one, Ctrl+P prints it … (the menus still offer the sheet's own Save / Print).
const MAIN_KEYS = new Set(['saveFile', 'saveFileAs', 'openFile', 'print', 'newSheet', 'closeWindow']);
/** Embedded: Ctrl keys the sheet does not use, and F1 / F12 …, go on to the main window (Ctrl+Tab, Ctrl+J …). */
function maybeForward(event) {
  if (!embed || event.defaultPrevented) return false;
  const ctrl = MAC ? event.metaKey : event.ctrlKey;
  const own = ['c', 'v', 'x', 'a', 'z', 'y'].includes(event.key.toLowerCase()) && !event.altKey;
  const fkey = /^F\d+$/.test(event.key) && !['F2', 'F4', 'F11'].includes(event.key);
  if (!((ctrl && !own && !['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) || fkey)) return false;
  return forwardToMain(event);
}
function forwardToMain(event) {
  try {
    const P = window.parent;
    if (!P || P === window) return false;
    P.document.dispatchEvent(new P.KeyboardEvent('keydown', { key: event.key, code: event.code, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, altKey: event.altKey, metaKey: event.metaKey, bubbles: true, cancelable: true }));
    return true;
  } catch { return false; }
}
function matchKey(event, key) {
  const parts = key.split('+');
  const main = parts.pop();
  const want = { ctrl: parts.includes('Ctrl'), shift: parts.includes('Shift'), alt: parts.includes('Alt') };
  const ctrl = MAC ? event.metaKey : event.ctrlKey;
  if (ctrl !== want.ctrl || event.altKey !== want.alt) return false;
  const k = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (main === '=' && (event.code === 'Equal' || event.code === 'NumpadAdd') && (event.shiftKey === want.shift || event.code === 'NumpadAdd')) return true;
  if (main === '-' && (event.code === 'Minus' || event.code === 'NumpadSubtract')) return event.shiftKey === want.shift;
  if (main === '`' && event.code === 'Backquote') return true;
  if (main === 'Space' && event.code === 'Space') return event.shiftKey === want.shift;
  if (main === ';' && event.code === 'Semicolon') return event.shiftKey === want.shift;
  if (main === '5' && event.code === 'Digit5') return event.shiftKey === want.shift;
  if (main === '0' && event.code === 'Digit0') return event.shiftKey === want.shift;
  if (main === '9' && event.code === 'Digit9') return event.shiftKey === want.shift;
  if (main === '8' && event.code === 'Digit8') return event.shiftKey === want.shift;
  if (main === '.' && event.code === 'Period') return event.shiftKey === want.shift;
  if (main === ',' && event.code === 'Comma') return event.shiftKey === want.shift;
  if (event.shiftKey !== want.shift) return false;
  return k === main || k === main.toUpperCase();
}

function onGridKey(event) {
  if (S.dialog || !S.docId) return;
  const ctrl = MAC ? event.metaKey : event.ctrlKey;
  // While typing in a cell.
  if (S.editing && !S.editing.bar) {
    if (S.ac) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); S.ac.index = (S.ac.index + (event.key === 'ArrowDown' ? 1 : -1) + S.ac.list.length) % S.ac.list.length; drawAutocomplete(); return; }
      if (event.key === 'Tab') { event.preventDefault(); acceptAutocomplete(); return; }
      if (event.key === 'Escape') { event.preventDefault(); hideAutocomplete(); return; }
    }
    if (event.key === 'Enter' && event.altKey) {
      event.preventDefault();
      const ed = el.editor;
      const at = ed.selectionStart;
      editText(`${ed.value.slice(0, at)}\n${ed.value.slice(ed.selectionEnd)}`, null);
      ed.setSelectionRange(at + 1, at + 1);
      return;
    }
    if (event.key === 'Enter' && ctrl) { event.preventDefault(); fillSelectionWith(); return; }
    if (event.key === ';' && ctrl) { event.preventDefault(); insertNowCmd(event.shiftKey ? 'time' : 'date'); return; }
    if (event.key === 'Enter') { event.preventDefault(); commitEdit({ move: [event.shiftKey ? -1 : 1, 0] }); return; }
    if (event.key === 'Tab') { event.preventDefault(); commitEdit({ move: [0, event.shiftKey ? -1 : 1] }); return; }
    if (event.key === 'Escape') { event.preventDefault(); cancelEdit(); return; }
    if (event.key === 'F2') { event.preventDefault(); S.editing.mode = S.editing.mode === 'enter' ? 'edit' : 'enter'; S.mode = S.editing.mode; renderStatus(); return; }
    const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (arrows[event.key] && S.editing.mode === 'enter' && !event.isComposing) { event.preventDefault(); commitEdit({ move: arrows[event.key] }); return; }
    return;
  }
  if (event.isComposing) return;
  // Ctrl+PageUp / PageDown: the sheet before or after (the main window shows it, with its chart).
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && (event.key === 'PageDown' || event.key === 'PageUp')) {
    event.preventDefault();
    sheetAction(event.key === 'PageDown' ? 'next' : 'prev');
    return;
  }
  for (const [id, key] of SHORTCUTS) {
    if (key === 'Delete') continue;
    if (embed && MAIN_KEYS.has(id)) continue;
    if (matchKey(event, key)) { if (['copy', 'cut', 'paste'].includes(id)) return; /* the copy / cut / paste events do these */ event.preventDefault(); run(id); return; }
  }
  if (maybeForward(event)) { event.preventDefault(); return undefined; }
  const { r, c } = S.active;
  const extend = event.shiftKey;
  const used = usedSize(S.cells, S.sheet);
  const limits = { rows: Math.max(S.view.rows, used.rows), cols: Math.max(S.view.cols, used.cols) };
  const go = (rr, cc) => { event.preventDefault(); select(rr, cc, { extend }); };
  if (event.altKey && event.key === 'ArrowDown' && validationAt(S.sheet, r, c)?.type === 'list') { event.preventDefault(); openValidList(); return undefined; }
  const here = !extend ? mergeAt(S.sheet, r, c) : null;
  const step = (dr) => { const from = here ? (dr > 0 ? here.r1 : here.r0) : r; const p = posOf(from) + (S.vis && S.vis[posOf(from)] !== from && dr > 0 ? dr - 1 : dr); return rowAt(Math.max(0, Math.min(rowCount() - 1, p))); };
  const stepCol = (dc) => { let cc = here ? (dc > 0 ? here.c1 : here.c0) + dc : c + dc; while (cc > 0 && colHidden(cc)) cc += dc > 0 ? 1 : -1; return Math.max(0, cc); };
  const page = Math.max(1, Math.floor(el.body.clientHeight / RH()) - 1);
  switch (event.key) {
    case 'ArrowUp': return ctrl ? go(jumpEdge(S.cells, r, c, -1, 0, limits).r, c) : go(step(-1), c);
    case 'ArrowDown': return ctrl ? go(jumpEdge(S.cells, r, c, 1, 0, limits).r, c) : go(step(1), c);
    case 'ArrowLeft': return ctrl ? go(r, jumpEdge(S.cells, r, c, 0, -1, limits).c) : go(r, stepCol(-1));
    case 'ArrowRight': return ctrl ? go(r, jumpEdge(S.cells, r, c, 0, 1, limits).c) : go(r, stepCol(1));
    case 'PageUp': return go(step(-page), c);
    case 'PageDown': return go(step(page), c);
    case 'Home': return ctrl ? go(0, 0) : go(r, 0);
    case 'End': return ctrl ? go(Math.max(0, used.rows - 1), Math.max(0, used.cols - 1)) : go(r, Math.max(0, (S.cells[r]?.length ?? 1) - 1));
    case 'Tab': event.preventDefault(); return select(r, stepCol(event.shiftKey ? -1 : 1));
    case 'Enter': event.preventDefault(); return select(step(event.shiftKey ? -1 : 1), c);
    case 'F2': event.preventDefault(); return beginEdit('edit');
    case 'Delete': event.preventDefault(); return run('clearContents');
    case 'Backspace': event.preventDefault(); beginEdit('enter', ''); return undefined;
    case 'Escape': if (S.clip?.marquee) { S.clip.marquee = null; drawOverlay(); } closeFind(); return undefined;
    case 'ContextMenu': { event.preventDefault(); const rr = rectOf(sel()); const b = el.body.getBoundingClientRect(); openMenu(CONTEXT, b.left + rr.x - el.body.scrollLeft + 20, b.top + rr.y - el.body.scrollTop + 20, 'context'); return undefined; }
    default:
  }
  // A character starts typing into the cell (replacing it); the key itself lands in the editor.
  if (!ctrl && !event.altKey && event.key.length === 1) beginEdit('enter', '');
  return undefined;
}

function bind() {
  bindContextMenus();
  const body = el.body;
  body.addEventListener('wheel', (event) => { if (!(event.ctrlKey || event.metaKey)) return; event.preventDefault(); setZoom(S.zoom + (event.deltaY < 0 ? 0.1 : -0.1)); }, { passive: false });
  body.addEventListener('scroll', () => { queueDraw(); hideAutocomplete(); }, { passive: true });
  new ResizeObserver(() => { queueDraw(); keepToolbarWhole(); updateTabsNav(); }).observe(body);
  el.tabs.addEventListener('wheel', (event) => { const strip = el.tabs.querySelector('.sx-tabs-strip'); if (!strip || !event.deltaY) return; event.preventDefault(); strip.scrollLeft += event.deltaY; updateTabsNav(); }, { passive: false });

  el.editor.addEventListener('keydown', onGridKey);
  el.editor.addEventListener('compositionstart', () => { if (!S.editing) beginEdit('enter', ''); });
  el.editor.addEventListener('input', () => {
    if (!S.editing) { const v = el.editor.value; beginEdit('enter', ''); el.editor.value = v; }
    editText(el.editor.value, el.editor);
    placeEditor();
  });
  el.editor.addEventListener('copy', (event) => { if (S.editing) return; event.preventDefault(); const text = clipFor(sel(), false); event.clipboardData?.setData('text/plain', text); event.clipboardData?.setData('text/html', htmlOf(S.clip.block)); drawOverlay(); });
  el.editor.addEventListener('cut', (event) => { if (S.editing) return; event.preventDefault(); const text = clipFor(sel(), true); event.clipboardData?.setData('text/plain', text); event.clipboardData?.setData('text/html', htmlOf(S.clip.block)); drawOverlay(); });
  // A table copied from a web page or a document (HTML) is pasted cell by cell too.
  el.editor.addEventListener('paste', (event) => { if (S.editing) return; event.preventDefault(); pasteText(clipboardText(event.clipboardData?.getData('text/plain') ?? '', event.clipboardData?.getData('text/html') ?? ''), 'all'); });

  // The formula bar edits the active cell too.
  el.formula.addEventListener('focus', () => { if (!S.docId) return; if (!S.editing) beginEdit('edit', null, { bar: true }); else S.editing.bar = true; });
  el.formula.addEventListener('input', () => { if (!S.editing) beginEdit('edit', null, { bar: true }); editText(el.formula.value, el.formula); });
  el.formula.addEventListener('keydown', (event) => {
    if (S.ac && (event.key === 'Tab' || event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      if (event.key === 'Tab') acceptAutocomplete(); else { S.ac.index = (S.ac.index + (event.key === 'ArrowDown' ? 1 : -1) + S.ac.list.length) % S.ac.list.length; drawAutocomplete(); }
      return;
    }
    if (event.key === 'Enter') { event.preventDefault(); commitEdit({ move: [event.shiftKey ? -1 : 1, 0] }); }
    else if (event.key === 'Escape') { event.preventDefault(); cancelEdit(); }
    else if (event.key === 'Tab') { event.preventDefault(); commitEdit({ move: [0, event.shiftKey ? -1 : 1] }); }
  });
  // The name box: type an address (B5, A1:C9) to go there.
  el.namebox.addEventListener('focus', () => el.namebox.select());
  el.namebox.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      const text = el.namebox.value.trim();
      const b = parseRange(text.replace(/\$/g, ''));
      if (b) selectBox(b);
      else if (goToName(text)) { /* a defined name */ }
      else if (isValidName(text) && S.docId) setName(text, rangeAddress(sel()).split(':').map((a) => a.replace(/^([A-Z]+)(\d+)$/, '$$$1$$$2')).join(':'));
      else toast(t('sheet.badAddress'), 'error');
      focusGrid();
    }
    else if (event.key === 'Escape') { event.preventDefault(); renderFormulaBar(); focusGrid(); }
  });

  // Mouse on the cells: select (drag for a range), point while typing a formula, fill handle, filter buttons.
  body.addEventListener('pointerdown', (event) => {
    if (event.button === 2) {
      const at = cellAt(event.clientX, event.clientY);
      const s = sel();
      if (!(at.r >= s.r0 && at.r <= s.r1 && at.c >= s.c0 && at.c <= s.c1)) { if (S.editing) commitEdit(); select(at.r, at.c, { reveal: false }); }
      return;
    }
    if (event.button !== 0 || event.target === el.editor && S.editing) return;
    if (event.target.closest('[data-filter-col]')) { event.preventDefault(); return; }
    if (event.target.closest('[data-fill-handle]')) { event.preventDefault(); fillDrag(event); return; }
    if (event.target.closest('[data-valid-dd]')) { event.preventDefault(); if (S.editing) commitEdit(); if (S.menu?.kind === 'valid') closePop(); else openValidList(); return; }
    if (event.target.closest('.sx-ac')) return;
    event.preventDefault();
    const at = cellAt(event.clientX, event.clientY);
    if (S.editing && canPoint()) {
      const start = { ...at };
      pointAt({ r0: at.r, r1: at.r, c0: at.c, c1: at.c });
      dragCells(event, (cur) => pointAt({ r0: Math.min(start.r, cur.r), r1: Math.max(start.r, cur.r), c0: Math.min(start.c, cur.c), c1: Math.max(start.c, cur.c) }));
      return;
    }
    if (S.editing) commitEdit();
    if ((event.ctrlKey || event.metaKey) && S.sheet?.links?.[cellKey(at.r, at.c)]) { select(at.r, at.c, { reveal: false }); openLink(at.r, at.c); return; }
    select(at.r, at.c, { extend: event.shiftKey, reveal: false });
    focusGrid();
    dragCells(event, (cur) => { if (cur.r === S.active.r && cur.c === S.active.c) return; S.active = cur; S.dragInfo = `${Math.abs(cur.r - S.anchor.r) + 1}R × ${Math.abs(cur.c - S.anchor.c) + 1}C`; refreshSelection(); }, () => { S.dragInfo = null; renderFormulaBar(); if (S.painter) paintFormats(); });
  });
  body.addEventListener('click', (event) => {
    const fb = event.target.closest('[data-filter-col]');
    if (fb) { event.stopPropagation(); openFilterMenu(Number(fb.dataset.filterCol), fb); }
  });
  body.addEventListener('dblclick', (event) => {
    if (event.target.closest('[data-filter-col], [data-fill-handle]')) return;
    if (S.editing) return;
    const at = cellAt(event.clientX, event.clientY);
    select(at.r, at.c, { reveal: false });
    beginEdit('edit');
  });
  body.addEventListener('contextmenu', (event) => { event.preventDefault(); openMenu(CONTEXT, event.clientX, event.clientY, 'context'); });
  el.ac.addEventListener('pointerdown', (event) => { const item = event.target.closest('[data-ac]'); if (item) { event.preventDefault(); acceptAutocomplete(item.dataset.ac); } });

  // Column letters: select columns, drag a border to resize, double-click a border to fit.
  root.querySelector('.sx-colhead').addEventListener('pointerdown', (event) => {
    const resize = event.target.closest('[data-resize]');
    if (resize) { event.preventDefault(); resizeColumn(event, Number(resize.dataset.resize)); return; }
    const head = event.target.closest('[data-col]');
    if (!head || event.button !== 0 && event.button !== 2) return;
    event.preventDefault();
    const c = Number(head.dataset.col);
    if (S.editing && canPoint()) { pointAt({ r0: 0, r1: S.view.rows - 1, c0: c, c1: c }); return; }
    if (S.editing) commitEdit();
    const s = sel();
    if (event.button === 2 && c >= s.c0 && c <= s.c1 && s.r0 === 0 && s.r1 >= S.view.rows - 1) return;
    const startC = event.shiftKey ? S.anchor.c : c;
    const apply2 = (cc) => { S.anchor = { r: 0, c: startC }; S.active = { r: S.view.rows - 1, c: cc }; refreshSelection(); };
    apply2(c);
    S.active = { r: 0, c };
    S.anchor = { r: S.view.rows - 1, c: startC };
    refreshSelection();
    focusGrid();
    if (event.button === 0) dragHeads(event, 'col', (cc) => { S.active = { r: 0, c: cc }; S.anchor = { r: S.view.rows - 1, c: startC }; refreshSelection(); });
  });
  root.querySelector('.sx-colhead').addEventListener('dblclick', (event) => {
    const resize = event.target.closest('[data-resize]');
    if (resize) { const c = Number(resize.dataset.resize); const s = sel(); autofit(c >= s.c0 && c <= s.c1 && s.c1 > s.c0 ? Array.from({ length: s.c1 - s.c0 + 1 }, (_, i) => s.c0 + i) : [c]); }
  });
  root.querySelector('.sx-colhead').addEventListener('contextmenu', (event) => { event.preventDefault(); openMenu(['cut', 'copy', 'paste', '-', 'insertColumns', 'insertColumnsRight', 'deleteColumns', '-', 'columnWidth', 'autofit', 'hideColumns', 'unhideColumns', '-', 'sortAsc', 'sortDesc', 'filter', '-', 'freezePanes', 'clearContents'], event.clientX, event.clientY, 'context'); });
  root.querySelector('.sx-rowhead').addEventListener('dblclick', (event) => { const rr = event.target.closest('[data-rresize]'); if (rr) autofitRows([Number(rr.dataset.rresize)]); });
  root.querySelector('.sx-rowhead').addEventListener('pointerdown', (event) => {
    const rresize = event.target.closest('[data-rresize]');
    if (rresize) { event.preventDefault(); resizeRow(event, Number(rresize.dataset.rresize)); return; }
    const head = event.target.closest('[data-row]');
    if (!head || event.button !== 0 && event.button !== 2) return;
    event.preventDefault();
    const r = Number(head.dataset.row);
    if (S.editing && canPoint()) { pointAt({ r0: r, r1: r, c0: 0, c1: S.view.cols - 1 }); return; }
    if (S.editing) commitEdit();
    const s = sel();
    if (event.button === 2 && r >= s.r0 && r <= s.r1 && s.c0 === 0 && s.c1 >= S.view.cols - 1) return;
    const startR = event.shiftKey ? S.anchor.r : r;
    S.active = { r, c: 0 };
    S.anchor = { r: startR, c: S.view.cols - 1 };
    refreshSelection();
    focusGrid();
    if (event.button === 0) dragHeads(event, 'row', (rr) => { S.active = { r: rr, c: 0 }; S.anchor = { r: startR, c: S.view.cols - 1 }; refreshSelection(); });
  });
  root.querySelector('.sx-rowhead').addEventListener('contextmenu', (event) => { event.preventDefault(); openMenu(['cut', 'copy', 'paste', '-', 'insertRows', 'insertRowsBelow', 'deleteRows', '-', 'rowHeight', 'autofitRows', 'hideRows', 'unhideRows', '-', 'freezePanes', 'clearContents', 'clearFormats'], event.clientX, event.clientY, 'context'); });
  el.corner.addEventListener('pointerdown', (event) => { event.preventDefault(); if (S.editing) commitEdit(); S.anchor = { r: 0, c: 0 }; S.active = { r: S.view.rows - 1, c: S.view.cols - 1 }; refreshSelection(); S.active = { r: 0, c: 0 }; S.anchor = { r: S.view.rows - 1, c: S.view.cols - 1 }; refreshSelection(); focusGrid(); });

  // Buttons, menus, tabs, dialogs.
  root.addEventListener('click', (event) => {
    const target = event.target;
    const menuButton = target.closest('[data-menu]');
    if (menuButton) {
      const open = S.menu?.kind === `menu-${menuButton.dataset.menu}`;
      closePop();
      if (!open) {
        const r = menuButton.getBoundingClientRect();
        openMenu(MENUS[menuButton.dataset.menu], r.left, r.bottom + 2, `menu-${menuButton.dataset.menu}`);
        S.menu.kind = `menu-${menuButton.dataset.menu}`;
        menuButton.classList.add('open');
      }
      return;
    }
    if (target.closest('.sx-filter-pop')) { filterPopClick(target); return; }
    const validItem = target.closest('[data-valid-item]');
    if (validItem) { pickValidItem(validItem.dataset.validItem); return; }
    const nameGo = target.closest('[data-name-go]');
    if (nameGo) { closeDialog(true); goToName(nameGo.dataset.nameGo); return; }
    const nameDel = target.closest('[data-name-del]');
    if (nameDel) { setName(nameDel.dataset.nameDel, null); closeDialog(true); nameManager(); return; }
    const cmd = target.closest('[data-cmd]');
    if (cmd && !cmd.disabled) { run(cmd.dataset.cmd); return; }
    const tabsScroll = target.closest('[data-tabs-scroll]');
    if (tabsScroll) { scrollTabs(Number(tabsScroll.dataset.tabsScroll)); return; }
    const closeTab = target.closest('[data-tab-close]');
    if (closeTab) { if (S.editing && S.docId === closeTab.dataset.tabClose) commitEdit(); send({ type: 'close-tab', id: closeTab.dataset.tabClose }); return; }
    const tab = target.closest('[data-tab]');
    if (tab) { if (S.editing) commitEdit(); send({ type: 'activate', id: tab.dataset.tab }); return; }
    const preset = target.closest('[data-format-preset]');
    if (preset) { const input = el.modal.querySelector('[data-format-code]'); input.value = preset.dataset.formatPreset; input.dispatchEvent(new Event('input', { bubbles: true })); for (const b of el.modal.querySelectorAll('[data-format-preset]')) b.classList.toggle('on', b === preset); return; }
    const dlg = target.closest('[data-dialog]');
    if (dlg) { closeDialog(dlg.dataset.dialog === 'ok'); return; }
    const findAct = target.closest('[data-find-act]')?.dataset.findAct;
    if (findAct) {
      if (findAct === 'next') findStep(1);
      else if (findAct === 'prev') findStep(-1);
      else if (findAct === 'close') closeFind();
      else if (findAct === 'toggle') openFind(!S.find.replace);
      else if (findAct === 'replace') replaceCmd(false);
      else if (findAct === 'replaceAll') replaceCmd(true);
      return;
    }
    if (!target.closest('.sx-pop')) closePop();
  });
  root.addEventListener('pointerdown', (event) => { if (!event.target.closest('.sx-pop, [data-menu], [data-valid-dd]')) closePop(); }, true);
  if (el.sheetTabs && !embed) {
    bindSheetTabs(el.sheetTabs, {
      select: (i) => sheetAction('select', i), rename: (i) => sheetAction('rename', i), add: () => sheetAction('add'),
      menu: (event, i) => { S.menuSheet = i ?? S.sheets?.active ?? 0; openMenu(['sheetAdd', 'sheetRename', 'sheetDuplicate', '-', 'sheetLeft', 'sheetRight', '-', 'sheetDelete'], event.clientX, event.clientY - 8, 'context'); },
    });
  }
  root.addEventListener('auxclick', (event) => { const tab = event.button === 1 && event.target.closest('[data-tab]'); if (tab) { event.preventDefault(); send({ type: 'close-tab', id: tab.dataset.tab }); } });
  root.addEventListener('dblclick', (event) => { if (event.target.closest('.sx-fn-list label, [data-format-preset]')) closeDialog(true); });
  root.addEventListener('change', (event) => {
    const target = event.target;
    if (target.matches('[data-number-format]')) { setNumberFormat(target.value); focusGrid(); }
    else if (target.matches('[data-color]')) { setFormat({ [target.dataset.color]: target.value }); focusGrid(); }
    else if (target.matches('[data-find-opt]')) { S.find[target.dataset.findOpt] = target.checked; updateFindCount(); }
    else if (target.matches('[data-fp-all]')) { for (const box of el.pop.querySelectorAll('[data-fp-value]')) if (!box.closest('label').hidden) box.checked = target.checked; }
  });
  root.addEventListener('input', (event) => {
    const target = event.target;
    if (target.matches('[data-find="query"]')) { S.find.query = target.value; updateFindCount(); }
    else if (target.matches('[data-find="with"]')) S.find.with = target.value;
    else if (target.matches('[data-zoom]')) setZoom(Number(target.value) / 100);
    else if (target.matches('[data-format-code]')) { const box = el.modal.querySelector('[data-format-preview]'); if (box && S.formatPreview) box.innerHTML = S.formatPreview(target.value || 'General'); }
    else if (target.matches('.sx-fp-search')) { const q = target.value.toLowerCase(); for (const label of el.pop.querySelectorAll('.sx-fp-list label:not(.sx-fp-all)')) label.hidden = Boolean(q) && !label.textContent.toLowerCase().includes(q); }
    else if (target.matches('.sx-fn-search')) { const q = target.value.toUpperCase(); let first = null; for (const label of el.modal.querySelectorAll('[data-fn-row]')) { label.hidden = Boolean(q) && !label.dataset.fnRow.includes(q) && !label.textContent.toUpperCase().includes(q); if (!label.hidden && !first) first = label; } if (first) first.querySelector('input').checked = true; }
  });
  root.addEventListener('keydown', (event) => {
    if (event.target.matches('[data-find="query"], [data-find="with"]')) {
      if (event.key === 'Enter') { event.preventDefault(); if (event.target.dataset.find === 'with') replaceCmd(false); else findStep(event.shiftKey ? -1 : 1); }
      else if (event.key === 'Escape') { event.preventDefault(); closeFind(); }
      return;
    }
    if (S.dialog) {
      if (event.key === 'Enter') { event.preventDefault(); closeDialog(true); } else if (event.key === 'Escape') { event.preventDefault(); closeDialog(false); }
      return;
    }
    if (!el.pop.hidden && event.key === 'Escape') { event.preventDefault(); closePop(); focusGrid(); }
    if (event.target.matches('.sx-fp-search') && event.key === 'Enter') { event.preventDefault(); filterPopClick(el.pop.querySelector('[data-fp="ok"]')); }
  });
  // Shortcuts that work anywhere in the window (not only in the grid).
  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || S.dialog) return;
    if (event.target === el.editor) return;
    const typing = event.target.matches?.('input, textarea, select');
    for (const id of ['saveFile', 'saveFileAs', 'openFile', 'print', 'find', 'replace', 'goTo', 'newSheet', 'closeWindow', 'undo', 'redo', 'detach']) {
      if (typing && (id === 'undo' || id === 'redo')) continue;
      if (embed && MAIN_KEYS.has(id)) continue;
      if (matchKey(event, COMMANDS[id].key)) { event.preventDefault(); run(id); return; }
    }
    if (maybeForward(event)) event.preventDefault();
  });
  window.addEventListener('blur', () => closePop());
}

/** Drag over cells (selection or pointing): `move(cell)` while the button is held; the grid scrolls at its edges. */
function dragCells(event, move, done = () => {}) {
  let last = null;
  let timer = null;
  let lastEvent = event;
  const step = () => {
    const box = el.body.getBoundingClientRect();
    const e = lastEvent;
    let dx = 0;
    let dy = 0;
    if (e.clientY > box.bottom - 4) dy = Math.min(40, e.clientY - box.bottom + 8);
    else if (e.clientY < box.top + 4) dy = -Math.min(40, box.top - e.clientY + 8);
    if (e.clientX > box.right - 4) dx = Math.min(40, e.clientX - box.right + 8);
    else if (e.clientX < box.left + 4) dx = -Math.min(40, box.left - e.clientX + 8);
    if (dx || dy) { el.body.scrollTop += dy; el.body.scrollLeft += dx; }
    const cur = cellAt(Math.min(Math.max(e.clientX, box.left + 1), box.right - 1), Math.min(Math.max(e.clientY, box.top + 1), box.bottom - 1));
    if (!last || cur.r !== last.r || cur.c !== last.c) { last = cur; move(cur); }
  };
  const onMove = (e) => { lastEvent = e; step(); };
  const onUp = () => { clearInterval(timer); window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); done(); };
  timer = setInterval(step, 60);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

function dragHeads(event, axis, move) {
  const onMove = (e) => {
    const at = cellAt(e.clientX, e.clientY);
    move(axis === 'col' ? at.c : at.r);
  };
  const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

function resizeColumn(event, c) {
  const startX = event.clientX;
  const start = baseWidth(c);
  const s = sel();
  const cols = c >= s.c0 && c <= s.c1 && s.r0 === 0 && s.r1 >= S.view.rows - 1 ? Array.from({ length: s.c1 - s.c0 + 1 }, (_, i) => s.c0 + i) : [c];
  document.body.classList.add('col-resizing');
  let w = start;
  const onMove = (e) => {
    w = Math.max(24, Math.round(start + (e.clientX - startX) / S.zoom));
    S.sheet = { ...(cloneSheet(S.sheet) ?? emptySheet()), widths: { ...(S.sheet.widths ?? {}), ...Object.fromEntries(cols.map((k) => [k, w])) } };
    layout();
    draw();
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    document.body.classList.remove('col-resizing');
    if (w !== start) apply({ cells: S.cells, sheet: S.sheet }, 'width');
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

/** A row's bottom edge dragged: its height (or that of every selected whole row). */
function resizeRow(event, r) {
  const startY = event.clientY;
  const start = S.sheet?.heights?.[r] ?? DEF_H;
  const s = sel();
  const rows = r >= s.r0 && r <= s.r1 && s.c0 === 0 && s.c1 >= S.view.cols - 1 ? lines(s.r0, s.r1) : [r];
  document.body.classList.add('row-resizing');
  let h = start;
  const onMove = (e) => {
    h = Math.max(8, Math.round(start + (e.clientY - startY) / S.zoom));
    S.sheet = { ...(cloneSheet(S.sheet) ?? emptySheet()), heights: { ...(S.sheet.heights ?? {}), ...Object.fromEntries(rows.map((k) => [k, h])) } };
    layout();
    draw();
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    document.body.classList.remove('row-resizing');
    if (h !== start) apply({ cells: S.cells, sheet: S.sheet }, 'height');
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

/** The fill handle: drag down / up / right / left to continue the selection. */
function fillDrag(event) {
  const source = sel();
  const onMove = (e) => {
    const at = cellAt(e.clientX, e.clientY);
    const down = at.r > source.r1 ? at.r - source.r1 : at.r < source.r0 ? source.r0 - at.r : 0;
    const right = at.c > source.c1 ? at.c - source.c1 : at.c < source.c0 ? source.c0 - at.c : 0;
    if (!down && !right) S.fillDrag = null;
    else if (down >= right) S.fillDrag = at.r > source.r1 ? { ...source, r1: at.r } : { ...source, r0: Math.max(1, at.r) };
    else S.fillDrag = at.c > source.c1 ? { ...source, c1: at.c } : { ...source, c0: at.c };
    drawOverlay();
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    let target = S.fillDrag;
    S.fillDrag = null;
    if (target && boxLocked(S.sheet, target)) { toast(t('sheet.protected'), 'error'); target = null; }
    if (target) {
      apply(fillBox(S.cells, S.sheet, source, target), 'fill');
      S.anchor = { r: target.r0 === source.r0 ? target.r1 : target.r0, c: target.c0 === source.c0 ? target.c1 : target.c0 };
      S.active = { r: source.r0 === target.r0 ? source.r0 : source.r1, c: source.c0 === target.c0 ? source.c0 : source.c1 };
    }
    refreshSelection();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

// ───────────────────────── start

window.addEventListener('error', (event) => { if (!/ResizeObserver loop/.test(String(event.message ?? ''))) reportError(event.error ?? event.message, 'sheet'); });
window.addEventListener('unhandledrejection', (event) => reportError(event.reason, 'sheet'));
window.addEventListener('storage', (event) => {
  if (event.key !== STORAGE_KEY) return;
  settings = loadSettings(globalThis.localStorage);
  applyLook();
  renderShell();
  applyUnified();
  renderAll();
});
globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyLook());

function waitForMain() {
  clearTimeout(waitForMain.timer);
  waitForMain.timer = setTimeout(() => { if (!S.connected) { S.waiting = false; renderLink(); } }, 2500);
}

async function start() {
  applyLook();
  renderShell();
  applyUnified();
  renderAll();
  // Files dropped here open as charts in the main window. (On the desktop the sheet in the main window's data
  // panel is part of the main webview, which takes the drop itself.)
  if (!(embed && native.isDesktop())) acceptDroppedFiles(desktop ? getCurrentWebviewWindow() : null, { paths: (paths) => send({ type: 'drop-paths', paths }), files: (files) => send({ type: 'drop-files', files }) });
  if (desktop) {
    await getCurrentWebviewWindow().listen('sheet-to-window', (message) => receive(message.payload));
    // Closing the window with its title bar: the main window shows its grid again.
    await appWindow.onCloseRequested(async () => { if (S.editing) commitEdit(); await send({ type: 'closed', id: S.docId, active: S.active, box: sel() }); });
  } else if (bc) {
    bc.onmessage = (event) => receive(event.data);
    window.addEventListener('pagehide', () => { if (S.editing) commitEdit(); if (!embed) bc.postMessage({ type: 'closed', id: S.docId, active: S.active, box: sel() }); });
  }
  send({ type: 'hello' });
  waitForMain();
  // Embedded, the main window keeps the focus until the sheet is clicked.
  if (!embed) focusGrid();
  if (desktop) native.invoke('popup_ready').catch(() => {});
  keepToolbarWhole();
}

/** Back to a plain view: no menu, find box, dialog, entry, filter or formula view (the tutorial between steps). */
function resetView() {
  closePop();
  if (S.find.open) closeFind();
  if (S.dialog) closeDialog(false);
  cancelEdit();
  S.trace = null;
  S.circles = null;
  S.painter = null;
  S.showNotes = false;
  S.filter = { on: false, hidden: {}, cond: {} };
  S.showFormulas = false;
  S.clip = null;
  updateVisible();
  renderAll();
}

// For the end-to-end tests and the tutorial.
window.__mychartmasterSheet = { resetView,  S, run, select, selectBox, beginEdit, commitEdit, cancelEdit, editText, pasteText, receive, display, sel, enabled, contentFor, openFilterMenu, el: () => el, commands: COMMANDS, menus: MENUS, context: CONTEXT,
  panels: () => panels, openValidList, pickValidItem, rectOf, cellAt, frozenRows, frozenCols, settings: () => settings, paintFormats, cellStyles: CELL_STYLES };

start();
