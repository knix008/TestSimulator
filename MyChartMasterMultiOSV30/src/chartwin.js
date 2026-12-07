// The chart window: the active chart in a window of its own, with everything a chart needs — the chart types
// (left), the chart on its stage, the properties panel (right) and a toolbar of chart commands (undo, type, labels,
// legend, grid, trend line, palette, style, copy, export, print, save).
//
// Desktop: an OS window "doc-chart" (lib.rs open_doc_window). Web: a browser window at index.html?viewer=chart&ch=…
// (a frame of the page while popups are frames: the tutorial and the tests). The main window owns the document: it
// sends the active chart ({ type: 'doc' }) whenever it changes, and this window sends every action back — a view or
// panel callback ({ type: 'call', scope, name, args }) or a command ({ type: 'run', id }) — which the main window
// carries out with its own code, so undo / redo stay one history and the chart in both windows is the same. Messages
// go through Tauri events ("chart-to-window" / "chart-to-main") on the desktop and a BroadcastChannel on the web.
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { loadSettings } from './domain/settings.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { bindFieldMenu } from './ui/fieldmenu.js';
import * as native from './platform/native.js';
import { applyFont, applyTheme, resolveTheme } from './themes.js';
import { escapeHtml } from './ui/dom.js';
import { cellText } from './domain/data/table.js';
import { palette } from './domain/chart/palettes.js';
import { ChartView } from './views/chartview.js';
import { acceptDroppedFiles } from './ui/dropfiles.js';
import { clipboardText } from './domain/data/importers.js';

const params = new URLSearchParams(location.search);
const desktop = native.isDesktop() && !params.has('viewer');
const appWindow = desktop ? getCurrentWindow() : null;
const channel = params.get('ch') ?? '';
const root = document.querySelector('#app');
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);

document.documentElement.classList.add('is-viewer', 'is-chartwin');

// ───────────────────────── link to the main window

const bc = !desktop && typeof BroadcastChannel === 'function' ? new BroadcastChannel(`mychartmaster-chart-${channel}`) : null;
function send(message) {
  if (desktop) return native.emitTo('main', 'chart-to-main', message).catch(() => {});
  bc?.postMessage(message);
  return Promise.resolve();
}

/** The toolbar: commands carried out by the main window on this chart (its tips and states come from there). */
export const CHART_WINDOW_TOOLS = [
  ['undo', 'redo'],
  ['prevType', 'nextType'],
  ['editTitle', 'toggleLabels', 'cycleLegend', 'toggleGrid', 'toggleTrend'],
  ['paletteMenu', 'resetStyle', 'duplicateChart'],
  ['copyImage', 'copySvg', 'exportChart', 'print', 'save'],
];
const TOOL_ICONS = {
  undo: 'undo', redo: 'redo', prevType: 'chevronLeft', nextType: 'chevronRight', editTitle: 'chartTitle', toggleLabels: 'dataLabelsToggle',
  cycleLegend: 'legendIcon', toggleGrid: 'grid', toggleTrend: 'trendline', paletteMenu: 'palette', resetStyle: 'clearFormat',
  duplicateChart: 'duplicate', copyImage: 'copyImage', copySvg: 'svgFile', exportChart: 'exportChart', print: 'print', save: 'save',
};

// ───────────────────────── state

const W = {
  connected: false,
  waiting: true,
  doc: null,
  settings: loadSettings(globalThis.localStorage),
  tab: 'data',
  tips: {},
  enabled: {},
  checked: {},
  panels: { left: true, right: true, bottom: true },
  sheetUrl: '',
  look: '',
};
let view = null;

const viewSettings = () => ({ ...W.settings, paneLayout: 'chart-only', dataMain: false, showBottomPanel: true, showLeftPanel: W.panels.left, showRightPanel: W.panels.right });
const call = (scope, name, ...args) => send({ type: 'call', scope, name, args: JSON.parse(JSON.stringify(args ?? [])) });
const rangeName = (r) => {
  if (!r) return '';
  const col = (c) => { let s = ''; let n = c + 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  return `${col(r.c0)}${r.r0 + 2}:${col(r.c1)}${r.r1 + 2}`;
};

/** The same callbacks the main window gives its chart view; the ones that change the chart go to the main window. */
const api = {
  t,
  language: () => getLanguage(),
  settings: viewSettings,
  // Panel widths dragged here stay this window's.
  updateSettings: (patch) => { Object.assign(W.settings, patch); },
  doc: () => W.doc,
  theme: () => resolveTheme(W.settings.theme, prefersDark(), W.settings.customTheme).colors,
  tip: (id) => W.tips[id] ?? '',
  enabled: (id) => W.enabled[id] !== false,
  onFold: (which) => { if (which in W.panels) { W.panels[which] = !W.panels[which]; applyData(); view?.applyLayout(); view?.fit(); renderBar(); } },
  onType: (id) => call('view', 'onType', id),
  onLegend: (i) => call('view', 'onLegend', i),
  onMark: (mark) => call('view', 'onMark', mark),
  onEditText: (which, axis) => call('view', 'onEditText', which, axis),
  onPick: (part) => call('view', 'onPick', part),
  onLegendMove: (x, y) => call('view', 'onLegendMove', x, y),
  onZoom: (direction) => call('view', 'onZoom', direction),
  // The main window shows the menu (its commands run there) at the pointer: screen point, or the frame's place.
  onContext: (event, kind, payload) => send({ type: 'context', kind, payload, screen: { x: event.screenX, y: event.screenY }, client: { x: event.clientX, y: event.clientY } }),
  gridFilter: () => '',
  onGridFilter: () => {},
  onLayoutChanged: () => view?.fit(),
  chartWindow: true,
  grid: { detached: () => false, dataMain: () => false, sheetMode: () => false, chartDetached: () => false, embedUrl: () => '', onEmbedGone: () => {}, focusSheet: () => false },
  inspector: {
    t,
    language: () => getLanguage(),
    doc: () => W.doc,
    tab: () => W.tab,
    onTab: (id) => { W.tab = id; view?.inspector.render(); call('inspector', 'onTab', id); },
    onType: (id) => call('inspector', 'onType', id),
    onOption: (key, value, merge, live) => call('inspector', 'onOption', key, value, merge ?? null, Boolean(live)),
    rangeName,
    onCannotMix: (type) => call('inspector', 'onCannotMix', type),
    onLegendMove: (x, y) => call('inspector', 'onLegendMove', x, y),
    onChart: (patch, merge) => call('inspector', 'onChart', patch, merge ?? null),
    onMapping: (patch) => call('inspector', 'onMapping', patch),
    onRename: (c, name) => call('inspector', 'onRename', c, name),
    onPalette: () => send({ type: 'run', id: 'paletteMenu' }),
    onChartTheme: (id) => call('inspector', 'onChartTheme', id),
    onPick: (part) => call('inspector', 'onPick', part),
    onPointStyle: (key, value, live) => call('inspector', 'onPointStyle', key, value, Boolean(live)),
    onCustomTheme: (key, value, live) => call('inspector', 'onCustomTheme', key, value, Boolean(live)),
    seriesName: (k) => view?.last?.legend?.[k]?.name ?? '',
    categoryName: (r) => {
      const doc = W.doc;
      if (!doc) return '';
      const c = doc.chart.mapping.category;
      const range = doc.chart.dataRange;
      return c == null ? '' : cellText(doc.table.rows[(range?.r0 ?? 0) + r]?.[(range?.c0 ?? 0) + c]);
    },
    seriesColor: (k) => {
      const doc = W.doc;
      if (!doc) return '#3b82f6';
      const own = doc.chart.options.colors?.[k];
      if (own) return own;
      const colors = palette(doc.chart.options.palette).colors;
      return colors[k % colors.length];
    },
    onMinWidth: () => view?.applyLayout(),
  },
};

// ───────────────────────── drawing

function applyLook() {
  const s = W.settings;
  const look = JSON.stringify([s.theme, s.customTheme, s.fontFamily, s.fontSize, s.fontWeight, s.fontStyle, s.zoom, prefersDark()]);
  if (look === W.look) return false;
  W.look = look;
  applyTheme(resolveTheme(s.theme, prefersDark(), s.customTheme));
  applyFont(s);
  return true;
}

function renderShell() {
  root.innerHTML = `<div class="cw-window">
    <div class="cw-bar" role="toolbar" aria-label="${escapeHtml(t('chartwin.toolbar'))}"></div>
    <div class="cw-host"></div>
    <div class="cw-empty" hidden></div>
    <div class="cw-split" data-cw-split title="${escapeHtml(t('action.bottomPanel'))}"></div>
    <section class="cw-data" aria-label="${escapeHtml(t('chartwin.dataPanel'))}">
      <div class="pane-head cw-data-head">${icon('dataGrid')}<span class="pane-title">${escapeHtml(t('chartwin.dataPanel'))}</span><span class="grow"></span><button class="icon-button pane-fold" data-cw-fold>${icon('panelBottom')}</button></div>
      <div class="cw-data-body"></div>
    </section>
  </div>`;
  applyData();
  view?.destroy();
  view = new ChartView(root.querySelector('.cw-host'), api);
  // The data editor lies under the chart, between the chart types panel and the properties panel.
  const center = root.querySelector('.ch-center');
  if (center) center.append(root.querySelector('.cw-split'), root.querySelector('.cw-data'));
  // With no chart the window keeps its panels and bars; the middle offers what can be done.
  root.querySelector('.ch-stage-wrap')?.append(root.querySelector('.cw-empty'));
}

function renderBar() {
  const bar = root.querySelector('.cw-bar');
  if (!bar) return;
  const tool = (id) => {
    const tip = W.tips[id] || id;
    return `<button class="tool-button ${W.checked[id] ? 'active' : ''}" data-command="${id}" title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}" ${W.doc && W.enabled[id] !== false ? '' : 'disabled'}>${icon(TOOL_ICONS[id])}</button>`;
  };
  // The bar's panel buttons say what pressing does: hide or show that panel.
  const panel = (which, glyph, label) => {
    const tip = t(W.panels[which] ? 'tip.hidePanel' : 'tip.showPanel', { name: t(label) });
    return `<button class="tool-button panel-toggle ${W.panels[which] ? 'active' : ''}" data-fold="${which}" title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}" aria-pressed="${W.panels[which]}">${icon(glyph)}</button>`;
  };
  const name = W.doc ? W.doc.name : t('chartwin.title');
  bar.innerHTML = `<span class="cw-name" title="${escapeHtml(name)}">${icon('chartColumn')}<b>${escapeHtml(name)}</b>${W.doc?.dirty ? '<span class="cw-dirty">●</span>' : ''}</span>
    ${CHART_WINDOW_TOOLS.map((group) => `<span class="cw-group">${group.map(tool).join('')}</span>`).join('<span class="tool-sep"></span>')}
    <span class="grow"></span>
    ${panel('left', 'panelLeft', 'action.leftPanel')}${panel('bottom', 'panelBottom', 'chartwin.dataPanel')}${panel('right', 'panelRight', 'action.rightPanel')}
    <button class="button primary cw-dock" data-command="attachChart" title="${escapeHtml(W.tips.attachChart || t('action.attachChart'))}">${icon('attachWindow')}<span>${escapeHtml(t('action.attachChart'))}</span></button>`;
}

/** The bottom panel: the data editor (the main window's sheet page, in a frame of this window). */
function applyData() {
  const box = root.querySelector('.cw-data');
  const split = root.querySelector('.cw-split');
  if (!box || !split) return;
  // Folded, the panel keeps its head (title and the unfold button) at the bottom of the window.
  const there = true;
  const open = W.panels.bottom;
  const body = box.querySelector('.cw-data-body');
  box.hidden = !there;
  box.classList.toggle('folded', !open);
  split.hidden = !there || !open;
  body.hidden = !open;
  const height = Math.max(140, Math.min(Number(W.settings.chartWindowDataHeight) || 300, Math.max(160, window.innerHeight - 220)));
  box.style.height = open ? `${height}px` : '';
  const fold = box.querySelector('[data-cw-fold]');
  const tip = t(open ? 'tip.foldPanel' : 'tip.unfoldPanel', { name: t('chartwin.dataPanel') });
  fold.title = tip;
  fold.setAttribute('aria-label', tip);
  fold.setAttribute('aria-expanded', String(open));
  // The sheet stays loaded while folded (its selection and scroll are kept).
  const frame = body.querySelector('iframe');
  if (W.sheetUrl && (!frame || frame.dataset.src !== W.sheetUrl)) {
    body.innerHTML = `<iframe class="cw-data-frame" aria-label="${escapeHtml(t('chartwin.dataPanel'))}"></iframe>`;
    const f = body.querySelector('iframe');
    f.dataset.src = W.sheetUrl;
    f.src = W.sheetUrl;
  }
}

function renderEmpty() {
  const box = root.querySelector('.cw-empty');
  if (!box) return;
  const empty = !W.doc;
  box.hidden = !empty;
  if (!empty) return;
  // The commands run in the main window (a new chart, a chart or data file); the last one closes this window.
  const action = (id, glyph, label, extra = '') => `<button type="button" class="button ${extra}" data-command="${id}" ${W.connected || id === 'attachChart' ? '' : 'disabled'}>${icon(glyph)}<span>${escapeHtml(t(label))}</span></button>`;
  box.innerHTML = `<div class="cw-empty-card">
    <div class="cw-empty-title">${icon('chartColumn')}<b>${escapeHtml(W.connected ? t('chartwin.noChart') : W.waiting ? t('chartwin.waiting') : t('chartwin.noMain'))}</b></div>
    <div class="cw-empty-actions">
      ${action('newChart', 'newChart', 'action.newChart', 'primary')}${action('open', 'folderOpen', 'chartwin.openFile')}${action('importData', 'importData', 'action.importData')}
    </div>
    <div class="cw-empty-actions">${action('attachChart', 'close', 'chartwin.closeWindow')}</div>
  </div>`;
}

function renderAll() {
  applyLook();
  renderBar();
  renderEmpty();
  applyData();
  view?.refresh();
  document.title = `${W.doc ? `${W.doc.name} — ` : ''}${t('chartwin.title')} — MyChartMaster`;
}

// ───────────────────────── messages from the main window

function receive(m) {
  if (!m || typeof m !== 'object') return;
  switch (m.type) {
    case 'doc': {
      W.connected = true;
      W.waiting = false;
      const before = W.doc;
      let relang = false;
      if (m.settings) {
        relang = m.settings.language !== W.settings.language;
        W.settings = { ...W.settings, ...m.settings };
        if (relang) setLanguage(W.settings.language);
      }
      if (m.tab) W.tab = m.tab;
      if (m.sheetUrl) W.sheetUrl = String(m.sheetUrl);
      if (m.tips) W.tips = m.tips;
      if (m.enabled) W.enabled = m.enabled;
      if (m.checked) W.checked = m.checked;
      if (m.doc) {
        const table = m.doc.table ?? (before && before.id === m.doc.id ? before.table : null);
        W.doc = table ? { ...m.doc, table } : null;
        // A doc without its table (only the chart changed) for a chart this window has not seen: ask again.
        if (!table) send({ type: 'hello' });
      } else W.doc = null;
      const looked = applyLook();
      if (relang) { renderShell(); renderAll(); return; }
      renderBar();
      renderEmpty();
      applyData();
      if (!view) return;
      if (!before || !W.doc || before.id !== W.doc.id || looked || m.full) { view.animateNext = !before || before.id !== W.doc?.id; view.refresh(); }
      else {
        // While a field of the properties panel is being typed in or dragged, the panel is left as it is.
        const active = document.activeElement;
        const typing = active && active.closest?.('.ch-inspector') && /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName);
        view.update({ inspector: !typing, grid: false });
      }
      document.title = `${W.doc ? `${W.doc.name} — ` : ''}${t('chartwin.title')} — MyChartMaster`;
      return;
    }
    case 'close':
      closeWindow(false);
      return;
    case 'ping':
      send({ type: 'hello' });
      return;
    default:
  }
}

async function closeWindow(tell = true) {
  if (tell) await send({ type: 'dock' });
  if (desktop) { await getCurrentWebviewWindow().close().catch(() => {}); return; }
  // A frame of the main page (popups as frames) is taken away by the main window; a browser window closes.
  if (window.parent === window) window.close();
}

// ───────────────────────── events

// Fold buttons outside the chart view (the bar's panel toggles, the data panel's head).
root.addEventListener('click', (event) => {
  const fold = event.target.closest('[data-cw-fold], .cw-bar [data-fold]');
  if (!fold) return;
  event.preventDefault();
  event.stopPropagation();
  api.onFold(fold.dataset.fold ?? 'bottom');
}, true);
root.addEventListener('click', (event) => {
  const button = event.target.closest('[data-command]');
  if (!button || button.disabled) return;
  // The chart view's own bar sends its commands too (labels, legend, palette, copy, export, zoom).
  const id = button.dataset.command;
  event.preventDefault();
  event.stopPropagation();
  if (id === 'attachChart' || id === 'detachChart') { closeWindow(true); return; }
  send({ type: 'run', id });
}, true);

document.addEventListener('keydown', (event) => {
  const ctrl = event.ctrlKey || event.metaKey;
  const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(event.target?.tagName ?? '');
  if (!ctrl || event.altKey) return;
  const key = event.key.toLowerCase();
  const map = { z: event.shiftKey ? 'redo' : 'undo', y: 'redo', s: event.shiftKey ? 'saveAs' : 'save', p: 'print', e: 'exportChart' };
  const id = map[key];
  if (!id || (typing && (key === 'z' || key === 'y'))) return;
  event.preventDefault();
  send({ type: 'run', id });
});
document.addEventListener('contextmenu', (event) => event.preventDefault());
// The splitter over the data panel: drag to resize it (kept for this window).
root.addEventListener('pointerdown', (event) => {
  const split = event.target.closest('[data-cw-split]');
  const box = root.querySelector('.cw-data');
  if (!split || !box || event.button !== 0) return;
  event.preventDefault();
  const y0 = event.clientY;
  const h0 = box.offsetHeight;
  document.documentElement.classList.add('cw-resizing');
  const move = (e) => { W.settings.chartWindowDataHeight = Math.round(h0 - (e.clientY - y0)); applyData(); view?.fit(); };
  const up = () => { document.documentElement.classList.remove('cw-resizing'); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
});
window.addEventListener('resize', () => applyData());
root.addEventListener('dblclick', (event) => { if (event.target.closest('.cw-data-head') && !event.target.closest('button')) api.onFold('bottom'); });
bindFieldMenu();
globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (applyLook()) view?.refresh(); });

function waitForMain() {
  clearTimeout(waitForMain.timer);
  waitForMain.timer = setTimeout(() => { if (!W.connected) { W.waiting = false; renderEmpty(); } }, 2500);
}

async function start() {
  setLanguage(W.settings.language);
  applyLook();
  renderShell();
  renderAll();
  // The system clipboard: Ctrl+C copies the chart's picture, Ctrl+V brings a table into the chart's data (the main
  // window pastes it at its grid's active cell). Text boxes keep their own copy and paste.
  const typing = (target) => Boolean(target?.closest?.('input, textarea, select, [contenteditable="true"]'));
  document.addEventListener('copy', (event) => { if (typing(event.target) || String(getSelection?.() ?? '').trim()) return; event.preventDefault(); send({ type: 'run', id: 'copyImage' }); });
  document.addEventListener('paste', (event) => {
    if (typing(event.target)) return;
    const text = clipboardText(event.clipboardData?.getData('text/plain') ?? '', event.clipboardData?.getData('text/html') ?? '');
    if (!text.trim()) return;
    event.preventDefault();
    send({ type: 'paste-text', text });
  });
  // Files dropped here open as charts in the main window (CSV, Excel, … as on the main window).
  acceptDroppedFiles(desktop ? getCurrentWebviewWindow() : null, { paths: (paths) => send({ type: 'drop-paths', paths }), files: (files) => send({ type: 'drop-files', files }) });
  if (desktop) {
    await getCurrentWebviewWindow().listen('chart-to-window', (message) => receive(message.payload));
    // Closing the window with its title bar: the chart comes back into the main window.
    await appWindow.onCloseRequested(async () => { await send({ type: 'closed' }); });
  } else if (bc) {
    bc.onmessage = (event) => receive(event.data);
    window.addEventListener('pagehide', () => bc.postMessage({ type: 'closed' }));
  }
  send({ type: 'hello' });
  // The main window opens this window's dialogs and menus over it while it is the one in use.
  window.addEventListener('focus', () => send({ type: 'focus' }));
  if (document.hasFocus()) send({ type: 'focus' });
  waitForMain();
  if (desktop) native.invoke('popup_ready').catch(() => {});
}

// For the tests: the window's state and view.
globalThis.__mychartmasterChart = { W, view: () => view, send, receive, closeWindow };

start();
