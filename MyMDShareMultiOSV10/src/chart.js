// Chart windows: a chart of a table or of selected text, each in a window of its own; as many as wanted.
//
// Desktop: an OS window labelled "chart-<id>" (lib.rs open_chart_window) with the system title bar.
// Web, and while the tutorial runs: a frame in the main window (index.html?chart=<id>) that is moved
// by its bar and resized by its corner.
//
// The chart's data and its look live in localStorage (`mymdshare.chart.<id>`): the main window writes
// them before opening the window, the window keeps them up to date (a reload shows the same chart).
// Print goes to the main window's print window, as everywhere else in the program.
import { getCurrentWindow } from './platform/tauriapi.js';
import { loadSettings, STORAGE_KEY } from './domain/settings.js';
import { chartDataFromText, dataToMarkdown, dataToTsv, sortChartData } from './domain/datatable.js';
import { CHART_TYPES, formatValue, renderChart } from './domain/chartsvg.js';
import { setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import * as native from './platform/native.js';
import { applyFont, applyTheme, resolveTheme } from './themes.js';

export const chartKey = (id) => `mymdshare.chart.${id}`;

const params = new URLSearchParams(location.search);
const desktop = native.isDesktop();
const osWindow = desktop && !params.has('chart');
const appWindow = osWindow ? getCurrentWindow() : null;
const id = String(params.get('chart') ?? (appWindow?.label ?? '').replace(/^chart-/, '')).replace(/[^A-Za-z0-9_-]/g, '');
const kind = `chart-${id}`;
const inFrame = window.parent !== window;
const root = document.querySelector('#app');

const TYPE_ICONS = { bar: 'chartBar', hbar: 'chartHBar', line: 'chartLine', area: 'chartArea', pie: 'chartPie', scatter: 'chartScatter' };
const SORTS = ['source', 'labelAsc', 'labelDesc', 'valueAsc', 'valueDesc'];
const STACKABLE = new Set(['bar', 'hbar', 'area']);

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);

let settings = loadSettings(globalThis.localStorage);

/** The chart: { title, data, type, stacked, legend, values, sort, hidden, dataPanel, source }. */
const chart = {
  title: '', data: null, type: 'bar', stacked: false, legend: true, values: false, sort: 'source', hidden: [], dataPanel: false, source: '',
  ...readStored(),
};
const ui = { text: chart.data ? dataToTsv(chart.data) : '', textError: false, status: '', statusTimer: 0, svgSize: { width: 0, height: 0 } };

function readStored() {
  try { return JSON.parse(globalThis.localStorage?.getItem(chartKey(id)) ?? '{}') ?? {}; } catch { return {}; }
}

let storeTimer = 0;
function store() {
  clearTimeout(storeTimer);
  storeTimer = setTimeout(() => {
    try {
      globalThis.localStorage?.setItem(chartKey(id), JSON.stringify({ ...chart, at: Date.now() }));
    } catch { /* full: the chart still shows */ }
  }, 150);
}

document.documentElement.classList.add('is-viewer', 'is-chart');

function theme() {
  return resolveTheme(settings.theme, prefersDark(), settings.customTheme);
}

function windowTitle() {
  return `${chart.title || t('chart.untitled')} - ${t('chart.window')}`;
}

function applyLook() {
  setLanguage(settings.language);
  applyTheme(theme());
  applyFont(settings);
  document.title = osWindow ? kind : windowTitle();
  if (appWindow) {
    appWindow.setTitle(windowTitle()).catch(() => {});
    appWindow.setTheme(theme().dark ? 'dark' : 'light').catch(() => {});
  }
}

/** Messages to the main window: an event (OS window) or a message (frame). */
function toHost(type, data) {
  const message = { kind, type, data };
  if (osWindow) { native.emitTo('main', 'popup-message', message).catch(() => {}); return; }
  if (inFrame) globalThis.parent?.postMessage({ mymdshare: true, ...message }, location.origin);
}
const action = (name, data = {}) => toHost('action', { action: name, ...data });

// ───────────────────────── page

const button = (act, glyph, label, { text = false, active = null, disabled = false, tip = label } = {}) => `<button class="${text ? 'button' : 'icon-button'}${active ? ' active' : ''}" data-chart-act="${act}" title="${escapeHtml(tip)}" aria-label="${escapeHtml(label)}"${active != null ? ` aria-pressed="${Boolean(active)}"` : ''}${disabled ? ' disabled' : ''}>${icon(glyph)}${text ? `<span>${escapeHtml(label)}</span>` : ''}</button>`;

function barHtml() {
  const drag = inFrame ? ' data-drag-region' : '';
  return `<div class="cw-row cw-row-head"${drag}>
      <span class="cw-glyph">${icon('chart')}</span>
      <input class="cw-title" data-chart-title value="${escapeHtml(chart.title)}" placeholder="${escapeHtml(t('chart.untitled'))}" title="${escapeHtml(t('chart.titleTip'))}" aria-label="${escapeHtml(t('chart.titleTip'))}" spellcheck="false" />
      <span class="grow"${drag}></span>
      ${button('new', 'chartNew', t('chart.newWindow'), { text: true, tip: t('chart.newWindowTip') })}
      ${button('copy', 'copy', t('chart.copyImage'), { tip: t('chart.copyImageTip') })}
      ${button('png', 'exportImage', t('chart.savePng'), { tip: t('chart.savePngTip') })}
      ${button('svg', 'save', t('chart.saveSvg'), { tip: t('chart.saveSvgTip') })}
      ${button('print', 'print', t('chart.print'), { tip: t('chart.printTip') })}
      ${inFrame ? button('close', 'close', t('common.close')) : ''}
    </div>
    ${toolsRowHtml()}`;
}

function toolsRowHtml() {
  const types = CHART_TYPES.map((type) => `<button class="segment ${chart.type === type ? 'active' : ''}" data-chart-type="${type}" role="radio" aria-checked="${chart.type === type}" title="${escapeHtml(t(`chart.type.${type}`))}" aria-label="${escapeHtml(t(`chart.type.${type}`))}">${icon(TYPE_ICONS[type])}</button>`).join('');
  const sorts = SORTS.map((s) => `<option value="${s}" data-icon="${s === 'source' ? 'reverse' : s.startsWith('label') ? 'sortAZ' : s === 'valueAsc' ? 'sortAsc' : 'sortDesc'}"${chart.sort === s ? ' selected' : ''}>${escapeHtml(t(`chart.sort.${s}`))}</option>`).join('');
  return `<div class="cw-row cw-row-tools">
      <span class="segmented" role="radiogroup" aria-label="${escapeHtml(t('chart.type'))}" title="${escapeHtml(t('chart.type'))}">${types}</span>
      <span class="cw-sep"></span>
      ${button('stacked', 'chartStack', t('chart.stacked'), { active: chart.stacked && STACKABLE.has(chart.type), disabled: !STACKABLE.has(chart.type) })}
      ${button('legend', 'chartLegend', t('chart.legend'), { active: chart.legend })}
      ${button('values', 'chartValues', t('chart.values'), { active: chart.values, disabled: chart.type === 'pie' || chart.type === 'scatter' })}
      <span class="cw-sep"></span>
      <label class="cw-sort" title="${escapeHtml(t('chart.sortTip'))}">${icon('sort')}<select data-chart-sort data-icon="sort" aria-label="${escapeHtml(t('chart.sortTip'))}">${sorts}</select></label>
      <span class="grow"></span>
      ${button('data', 'chartData', t('chart.dataPanel'), { text: true, active: chart.dataPanel, tip: t('chart.dataPanelTip') })}
    </div>`;
}

function seriesListHtml() {
  return (chart.data?.series ?? []).map((s, i) => {
    const on = !chart.hidden.includes(i);
    return `<label class="cw-series${on ? '' : ' off'}"><input type="checkbox" data-chart-series="${i}"${on ? ' checked' : ''} /><span class="cw-swatch" style="--swatch:${seriesColor(i)}"></span><span class="cw-series-name">${escapeHtml(s.name || t('chart.seriesN', { n: i + 1 }))}</span></label>`;
  }).join('') || `<p class="cw-hint">${escapeHtml(t('chart.noSeries'))}</p>`;
}

function dataPanelHtml() {
  return `<div class="cw-pane-title">${icon('chartLegend')}<span>${escapeHtml(t('chart.series'))}</span></div>
    <div class="cw-series-list">${seriesListHtml()}</div>
    <div class="cw-pane-title">${icon('table')}<span>${escapeHtml(t('chart.data'))}</span></div>
    <textarea class="cw-text${ui.textError ? ' invalid' : ''}" data-chart-text spellcheck="false" placeholder="${escapeHtml(t('chart.dataPlaceholder'))}" aria-label="${escapeHtml(t('chart.data'))}">${escapeHtml(ui.text)}</textarea>
    <p class="cw-hint" data-chart-hint>${escapeHtml(ui.textError ? t('chart.dataInvalid') : t('chart.dataHint'))}</p>
    <div class="cw-pane-actions">
      ${button('copyTable', 'copy', t('chart.copyTable'), { text: true, tip: t('chart.copyTableTip') })}
      ${button('insert', 'tableInsert', t('chart.insertNote'), { text: true, tip: t('chart.insertNoteTip') })}
    </div>`;
}

function statusText() {
  const data = chart.data;
  const parts = data ? [t('chart.rows', { n: data.labels.length }), t('chart.seriesCount', { n: data.series.length })] : [];
  if (chart.source) parts.push(chart.source);
  return parts.join(' · ');
}

function render() {
  root.innerHTML = `<div class="chart-window${chart.dataPanel ? ' with-data' : ''}">
    <header class="cw-bar">${barHtml()}</header>
    <div class="cw-body">
      <main class="cw-plot" data-chart-plot><div class="cw-svg"></div><div class="cw-tip" hidden></div></main>
      <aside class="cw-data">${dataPanelHtml()}</aside>
    </div>
    <footer class="cw-status"><span data-chart-status-text>${escapeHtml(statusText())}</span><span class="grow"></span><output data-chart-note>${escapeHtml(ui.status)}</output></footer>
  </div>`;
  observePlot();
  draw();
}

function refreshBar() {
  const bar = root.querySelector('.cw-bar');
  if (!bar) return;
  const focused = document.activeElement?.matches?.('[data-chart-title]');
  if (focused) {
    // Keep typing in the title: only the tool row changes.
    bar.querySelector('.cw-row-tools').outerHTML = toolsRowHtml();
  } else bar.innerHTML = barHtml();
}

function refreshDataPanel({ keepText = false } = {}) {
  const pane = root.querySelector('.cw-data');
  if (!pane) return;
  if (keepText) {
    pane.querySelector('.cw-series-list').innerHTML = seriesListHtml();
    const hint = pane.querySelector('[data-chart-hint]');
    if (hint) hint.textContent = ui.textError ? t('chart.dataInvalid') : t('chart.dataHint');
    pane.querySelector('[data-chart-text]')?.classList.toggle('invalid', ui.textError);
  } else pane.innerHTML = dataPanelHtml();
  root.querySelector('.chart-window')?.classList.toggle('with-data', chart.dataPanel);
  const status = root.querySelector('[data-chart-status-text]');
  if (status) status.textContent = statusText();
}

// ───────────────────────── chart

function cssColor(name, fallback) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function seriesColor(i) {
  const palette = theme().dark ? ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'] : ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
  return palette[i] ?? (theme().dark ? '#6f6f6f' : '#9a9a9a');
}

function shownData() {
  return chart.data ? sortChartData(chart.data, chart.sort, firstShown()) : null;
}

function firstShown() {
  const n = chart.data?.series.length ?? 0;
  for (let i = 0; i < n; i++) if (!chart.hidden.includes(i)) return i;
  return 0;
}

function chartSvg({ width, height, forExport = false, dark = theme().dark } = {}) {
  const colors = forExport && !dark
    ? { surface: '#ffffff', text: '#191919', muted: '#666666', grid: '#e6e6e6', axis: '#9a9a9a' }
    : forExport ? undefined
      : { surface: cssColor('--surface', dark ? '#1f1f1f' : '#ffffff'), text: cssColor('--text', dark ? '#efefef' : '#191919'), muted: cssColor('--muted', dark ? '#9c9c9c' : '#666666') };
  return renderChart({ ...shownData(), title: chart.title }, {
    type: chart.type, width, height, dark, stacked: chart.stacked && STACKABLE.has(chart.type), legend: chart.legend, values: chart.values,
    hidden: chart.hidden, colors, locale: settings.language === 'en' ? 'en' : 'ko', font: getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif',
    background: forExport, names: { series: (i) => t('chart.seriesN', { n: i + 1 }), other: t('chart.other'), total: t('chart.total'), empty: t('chart.empty') },
  });
}

function draw() {
  const host = root.querySelector('.cw-svg');
  if (!host) return;
  const box = host.getBoundingClientRect();
  const width = Math.max(200, Math.floor(box.width));
  const height = Math.max(160, Math.floor(box.height));
  ui.svgSize = { width, height };
  host.innerHTML = chartSvg({ width, height }).svg;
  hideTip();
}

let observer = null;
function observePlot() {
  observer?.disconnect();
  const host = root.querySelector('.cw-svg');
  if (!host || typeof ResizeObserver !== 'function') return;
  let frame = 0;
  observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const box = host.getBoundingClientRect();
      if (Math.floor(box.width) !== ui.svgSize.width || Math.floor(box.height) !== ui.svgSize.height) draw();
    });
  });
  observer.observe(host);
}

function changed({ bar = true, panel = false, keepText = false } = {}) {
  store();
  if (bar) refreshBar();
  if (panel) refreshDataPanel({ keepText });
  draw();
}

// ───────────────────────── hover

function hideTip() {
  const tip = root.querySelector('.cw-tip');
  if (tip) tip.hidden = true;
  root.querySelector('.c-cross')?.setAttribute('visibility', 'hidden');
  for (const el of root.querySelectorAll('.c-mark.hover')) el.classList.remove('hover');
}

function onHover(event) {
  const target = event.target.closest?.('[data-i]');
  const data = shownData();
  if (!target || !data) { hideTip(); return; }
  const i = Number(target.dataset.i);
  const locale = settings.language === 'en' ? 'en' : 'ko';
  const rows = [];
  let head = data.labels[i] ?? '';
  if (target.dataset.pie != null || (chart.type === 'pie' && target.classList.contains('c-mark'))) {
    const s = data.series[Number(target.dataset.s)];
    const total = s.values.reduce((sum, v) => sum + (v > 0 ? v : 0), 0);
    const v = s.values[i];
    rows.push({ color: target.getAttribute('fill'), name: s.name || t('chart.seriesN', { n: Number(target.dataset.s) + 1 }), value: `${formatValue(v, locale)} (${Math.round((v / total) * 1000) / 10}%)` });
  } else if (target.classList.contains('c-mark') && target.dataset.s != null && chart.type !== 'line' && chart.type !== 'area') {
    const k = Number(target.dataset.s);
    const s = data.series[k];
    if (chart.type === 'scatter') head = data.labels[i] ?? '';
    rows.push({ color: seriesColor(k), name: s.name || t('chart.seriesN', { n: k + 1 }), value: formatValue(s.values[i], locale) });
  } else {
    data.series.forEach((s, k) => {
      if (chart.hidden.includes(k)) return;
      rows.push({ color: seriesColor(k), name: s.name || t('chart.seriesN', { n: k + 1 }), value: s.values[i] == null ? '–' : formatValue(s.values[i], locale) });
    });
    const cross = root.querySelector('.c-cross');
    const hit = root.querySelector(`.c-hit[data-i="${i}"]`);
    if (cross && hit) {
      const x = Number(hit.getAttribute('x')) + Number(hit.getAttribute('width')) / 2;
      cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('visibility', 'visible');
    }
  }
  for (const el of root.querySelectorAll('.c-mark.hover')) el.classList.remove('hover');
  for (const el of root.querySelectorAll(`.c-mark[data-i="${i}"]`)) el.classList.add('hover');
  const tip = root.querySelector('.cw-tip');
  tip.innerHTML = `<div class="cw-tip-head">${escapeHtml(head)}</div>${rows.map((r) => `<div class="cw-tip-row"><span class="cw-swatch" style="--swatch:${r.color}"></span><span class="cw-tip-name">${escapeHtml(r.name)}</span><b>${escapeHtml(r.value)}</b></div>`).join('')}`;
  tip.hidden = false;
  const plot = root.querySelector('[data-chart-plot]').getBoundingClientRect();
  const w = tip.offsetWidth; const h = tip.offsetHeight;
  let x = event.clientX - plot.left + 14;
  let y = event.clientY - plot.top + 14;
  if (x + w > plot.width - 6) x = event.clientX - plot.left - w - 14;
  if (y + h > plot.height - 6) y = event.clientY - plot.top - h - 14;
  tip.style.left = `${Math.max(4, x)}px`;
  tip.style.top = `${Math.max(4, y)}px`;
}

// ───────────────────────── output

function note(text) {
  ui.status = text;
  const out = root.querySelector('[data-chart-note]');
  if (out) out.textContent = text;
  clearTimeout(ui.statusTimer);
  ui.statusTimer = setTimeout(() => { ui.status = ''; const o = root.querySelector('[data-chart-note]'); if (o) o.textContent = ''; }, 4000);
}

const fileBase = () => (chart.title || t('chart.untitled')).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'chart';

/** The chart as a PNG (base64), at twice the window's size. */
async function pngBase64() {
  const { width, height } = ui.svgSize;
  const { svg } = chartSvg({ width, height, forExport: true });
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const image = await new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = width * 2; canvas.height = height * 2;
    const ctx = canvas.getContext('2d');
    ctx.scale(2, 2);
    ctx.drawImage(image, 0, 0, width, height);
    return canvas.toDataURL('image/png').split(',')[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

const base64Blob = (b64, type) => new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type });

async function savePng() {
  try {
    const data = await pngBase64();
    if (desktop) {
      const path = await native.chooseSavePath(`${fileBase()}.png`, ['png']);
      if (!path) return;
      await native.writeBase64File(path, data, '');
    } else if (!(await native.saveFileWeb(base64Blob(data, 'image/png'), { name: `${fileBase()}.png`, mime: 'image/png' }))) return;
    note(t('chart.saved'));
  } catch (error) { note(`${t('chart.saveFailed')}: ${native.errorText(error)}`); }
}

async function saveSvg() {
  try {
    const { svg } = chartSvg({ ...ui.svgSize, forExport: true });
    const text = `<?xml version="1.0" encoding="UTF-8"?>\n${svg}\n`;
    if (desktop) {
      const path = await native.chooseSavePath(`${fileBase()}.svg`, ['svg']);
      if (!path) return;
      await native.writeTextFile(path, text, '');
    } else if (!(await native.saveFileWeb(new Blob([text], { type: 'image/svg+xml' }), { name: `${fileBase()}.svg`, mime: 'image/svg+xml' }))) return;
    note(t('chart.saved'));
  } catch (error) { note(`${t('chart.saveFailed')}: ${native.errorText(error)}`); }
}

async function copyImage() {
  try {
    const blob = base64Blob(await pngBase64(), 'image/png');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    note(t('chart.copied'));
  } catch (error) { note(`${t('chart.copyFailed')}: ${native.errorText(error)}`); }
}

async function copyTable() {
  if (!chart.data) return;
  try { await native.clipboardWrite(dataToMarkdown(shownData())); note(t('chart.tableCopied')); } catch (error) { note(native.errorText(error)); }
}

function printChart() {
  if (!chart.data) return;
  const { svg } = chartSvg({ width: 900, height: 520, forExport: true, dark: false });
  const data = shownData();
  const head = [data.labelName || '#', ...data.series.map((s, i) => s.name || t('chart.seriesN', { n: i + 1 }))];
  const rows = data.labels.map((label, i) => `<tr><td>${escapeHtml(label)}</td>${data.series.map((s) => `<td style="text-align:right">${escapeHtml(formatValue(s.values[i], settings.language === 'en' ? 'en' : 'ko'))}</td>`).join('')}</tr>`).join('');
  const html = `<div class="chart-print">${svg.replace(/width="\d+" height="\d+"/, 'width="100%" style="max-width:100%;height:auto"')}</div><table><thead><tr>${head.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
  const title = chart.title || t('chart.untitled');
  if (osWindow || inFrame) { action('doc-print', { title, html }); return; }
  const opener = (() => { try { return globalThis.opener && !globalThis.opener.closed ? globalThis.opener : null; } catch { return null; } })();
  if (opener) opener.postMessage({ mymdshare: true, kind, type: 'action', data: { action: 'doc-print', title, html } }, location.origin);
  else globalThis.print();
}

/** Another chart window with the same data and look (to compare forms side by side). */
function newWindow() {
  action('chart-open', { chart: { ...chart, dataPanel: chart.dataPanel } });
}

function insertIntoNote() {
  if (!chart.data) return;
  action('chart-insert', { markdown: dataToMarkdown(shownData()) });
  note(t('chart.inserted'));
}

// ───────────────────────── input

function applyText(text) {
  ui.text = text;
  if (!text.trim()) { ui.textError = false; chart.data = null; changed({ bar: false, panel: true, keepText: true }); return; }
  const data = chartDataFromText(text);
  ui.textError = !data;
  if (data) {
    const keepHidden = chart.data && chart.data.series.length === data.series.length;
    chart.data = data;
    if (!keepHidden) chart.hidden = [];
  }
  changed({ bar: false, panel: true, keepText: true });
}

root.addEventListener('click', (event) => {
  const type = event.target.closest('[data-chart-type]');
  if (type) { chart.type = type.dataset.chartType; changed(); return; }
  const legend = event.target.closest('[data-legend]');
  if (legend) { toggleSeries(Number(legend.dataset.legend)); return; }
  const act = event.target.closest('[data-chart-act]');
  if (!act || act.disabled) return;
  switch (act.dataset.chartAct) {
    case 'stacked': chart.stacked = !chart.stacked; changed(); break;
    case 'legend': chart.legend = !chart.legend; changed(); break;
    case 'values': chart.values = !chart.values; changed(); break;
    case 'data': chart.dataPanel = !chart.dataPanel; store(); refreshBar(); refreshDataPanel(); break;
    case 'new': newWindow(); break;
    case 'copy': copyImage(); break;
    case 'png': savePng(); break;
    case 'svg': saveSvg(); break;
    case 'print': printChart(); break;
    case 'copyTable': copyTable(); break;
    case 'insert': insertIntoNote(); break;
    case 'close': toHost('close'); break;
    default: break;
  }
});

function toggleSeries(index) {
  const hidden = new Set(chart.hidden);
  if (hidden.has(index)) hidden.delete(index); else hidden.add(index);
  chart.hidden = [...hidden].sort((a, b) => a - b);
  changed({ bar: false, panel: true, keepText: true });
}

root.addEventListener('change', (event) => {
  const target = event.target;
  if ('chartSort' in target.dataset) { chart.sort = target.value; changed({ bar: false }); }
  if (target.dataset.chartSeries != null) toggleSeries(Number(target.dataset.chartSeries));
});

let textTimer = 0;
root.addEventListener('input', (event) => {
  const target = event.target;
  if ('chartTitle' in target.dataset) { chart.title = target.value; applyLook(); store(); draw(); }
  if ('chartText' in target.dataset) { clearTimeout(textTimer); const value = target.value; textTimer = setTimeout(() => applyText(value), 250); }
});

root.addEventListener('pointermove', (event) => { if (event.target.closest?.('.cw-svg')) onHover(event); else hideTip(); });
root.addEventListener('pointerleave', hideTip);

// Frames: moved by the bar, brought to the front when used.
if (inFrame) {
  root.addEventListener('pointerdown', (event) => {
    toHost('raise');
    const handle = event.target.closest('[data-drag-region]');
    if (!handle || event.target.closest('button, input, select, textarea, label')) return;
    handle.setPointerCapture(event.pointerId);
    const move = (moveEvent) => toHost('drag', { dx: moveEvent.movementX, dy: moveEvent.movementY });
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', () => handle.removeEventListener('pointermove', move), { once: true });
  }, true);
}

window.addEventListener('keydown', (event) => {
  const ctrl = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (ctrl && key === 'p') { event.preventDefault(); printChart(); }
  else if (ctrl && key === 's') { event.preventDefault(); savePng(); }
  else if (ctrl && event.shiftKey && key === 'c') { event.preventDefault(); copyImage(); }
  else if (event.key === 'Escape' && inFrame && !event.target.closest?.('input, textarea')) toHost('close');
});

window.addEventListener('storage', (event) => {
  if (event.key === STORAGE_KEY) {
    settings = loadSettings(globalThis.localStorage);
    applyLook();
    render();
  }
});
globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { applyLook(); draw(); });

window.__mymdshareChart = {
  id, kind, chart, ui, draw, savePng,
  applyText(text) { const box = root.querySelector('[data-chart-text]'); if (box) box.value = text; applyText(text); }, saveSvg, printChart, newWindow, insertIntoNote, toggleSeries,
  svg: () => root.querySelector('.cw-svg svg')?.outerHTML ?? '',
  set(patch) { Object.assign(chart, patch); changed({ panel: true }); },
};

applyLook();
render();
toHost('ready');
if (osWindow) native.invoke('popup_ready').catch(() => {});
