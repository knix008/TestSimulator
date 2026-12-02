// package charts: the chart UI — Task Pane sections (Chart Design, Chart Elements, Format with a
// target picked in the pane or by clicking a part of the selected chart), and the dialogs: Insert /
// Change Chart Type (with the combo editor and templates), Select Data, Chart Filters, Edit Data
// (spreadsheet grid with formulas), Save as Template.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, L } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { resolveColor } from '../core/model.js';
import { h, section, row, numField, select, check, ibtn, colorButton, fontSelect } from '../editor/controls.js';
import { openDialog, popover, promptBox, toast } from '../editor/dialogs.js';
import { icon } from '../editor/uiIcons.js';
import * as ops from '../editor/ops.js';
import { renderChart } from './render.js';
import { CHART_FAMILIES, CHART_TYPES, COMBO_TYPES, typeById, typeOfChart, sampleChart, resolveChart, normalizeChart, CARTESIAN, PIE_LIKE, THREE_D } from './types.js';
import { COLOR_SETS, CHART_STYLES, QUICK_LAYOUTS, paletteFor, applyQuickLayout, styleOf } from './styles.js';
import { NUM_FORMATS } from './util.js';
import { MARKERS } from './cartesian.js';
import { chartToSheet, sheetToChart, evalSheet, switchRowColumn, colName } from './sheet.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const themeOpts = () => {
  const c = store.doc?.theme?.colors || {};
  return { palette: [c.accent1, c.accent2, c.accent3, c.accent4, c.accent5, c.accent6].filter(Boolean), textColor: c.text || '#333', fontSize: 12 };
};
const thumb = (chart, w, h, id) => renderChart(chart, w, h, { ...themeOpts(), idPrefix: id, fontSize: Math.max(6, h / 9) });

/** Keep the legacy fields (stacked / labels / gridlines) in step with the new ones. */
export function syncLegacy(c) {
  if (c.grouping) c.stacked = c.grouping === 'stacked';
  if (c.dataLabels) c.labels = !!c.dataLabels.show;
  if (c.axes?.y && c.axes.y.majorGrid !== undefined) c.gridlines = !!c.axes.y.majorGrid;
  return c;
}
function upd(e, label, fn) {
  ops.updateEl(e.id, label, (x) => { if (x.chart) { fn(x.chart); syncLegacy(x.chart); } });
  // the pane shows rows that depend on the values (label contents, axis options …): draw it again
  // after the change (the inspector skips refreshes while one of its controls has the focus)
  refreshSoon();
}
let _rt = 0;
function refreshSoon() { clearTimeout(_rt); _rt = setTimeout(() => import('../editor/inspector.js').then((m) => m.refreshInspector()), 30); }
const selChart = () => store.selected().find((x) => x.type === 'chart') || null;
/** The current object of an element (the pane may hold one from before the last change). */
const live = (e) => (e && (store.selected().find((x) => x.id === e.id) || store.slide?.elements?.find((x) => x.id === e.id))) || e || selChart();
export const hasChart = () => !!store.doc && !!selChart();

// ── sub-selection: clicking a part of the selected chart picks the Format target ──
export const chartSel = { id: null, target: 'chartArea' };
let _subInit = false;
export function initChartSubSelection() {
  if (_subInit || typeof document === 'undefined') return;
  _subInit = true;
  document.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    // the canvas lays its selection frame over the element: look through it
    const stack = typeof document.elementsFromPoint === 'function' ? document.elementsFromPoint(ev.clientX, ev.clientY) : [ev.target];
    const under = stack.find((n) => n.closest?.('#canvas-slide-host .el-chart[data-id]'));
    const host = under?.closest('.el-chart[data-id]');
    if (!host || !store.selection.includes(host.dataset.id)) return;
    const prev = { ...chartSel };
    const part = under.closest('[data-s],[data-part]');
    let target = 'chartArea';
    if (part?.dataset.s != null) {
      const s = +part.dataset.s, c = part.dataset.c;
      target = prev.id === host.dataset.id && prev.target === `series:${s}` && c != null && /^\d+$/.test(c) ? `point:${s}:${c}` : `series:${s}`;
    } else if (part?.dataset.part) {
      const p = part.dataset.part;
      target = p === 'title' ? 'title' : p === 'legend' ? 'legend' : p.startsWith('axis-') ? p.slice(5) : p === 'plotArea' || p === 'gridlines' || p === 'walls' ? 'plotArea' : 'chartArea';
    }
    chartSel.id = host.dataset.id;
    chartSel.target = target;
    if (prev.target !== target || prev.id !== chartSel.id) import('../editor/inspector.js').then((m) => m.refreshInspector());
  }, true);
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// Task Pane

/** The chart sections of the Format tab. */
export function chartSections(e) {
  initChartSubSelection();
  if (chartSel.id !== e.id) { chartSel.id = e.id; chartSel.target = 'chartArea'; }
  return [designSection(e), elementsSection(e), formatSection(e)];
}

function designSection(e) {
  const c = e.chart;
  const ty = typeOfChart(c);
  const typeBtn = ibtn('chartType', ty ? L(ty) : t('cmd.chartChangeType'), () => changeTypeDialog(e), { title: t('cmd.chartChangeType') });
  typeBtn.dataset.chart = 'type';
  typeBtn.dataset.el = e.id;
  const qlBtn = ibtn('chartQuickLayout', t('cmd.chartQuickLayout'), (ev) => quickLayoutPicker(e, ev.currentTarget));
  qlBtn.dataset.chart = 'quickLayout';
  const stBtn = ibtn('chartStyles', `${t('ch.style')} ${resolveChart(c).style}`, (ev) => stylePicker(e, ev.currentTarget), { title: t('cmd.chartStyles') });
  stBtn.dataset.chart = 'styles';
  const coBtn = ibtn('chartColors', t('cmd.chartColors'), (ev) => colorPicker(e, ev.currentTarget));
  coBtn.dataset.chart = 'colors';
  const b = (ic, key, fn, id) => { const x = ibtn(ic, t(key), fn); x.dataset.chart = id; return x; };
  // quick Stacked toggle for the kinds with a grouping (same as picking the stacked subtype)
  const r0 = resolveChart(c);
  const stackRow = ['column', 'bar', 'line', 'area'].includes(r0.kind)
    ? row('', (() => { const x = check(t('i.stacked'), r0.grouping === 'stacked', (v) => upd(e, t('i.stacked'), (q) => { q.grouping = v ? 'stacked' : (q.kind === 'column' || q.kind === 'bar' ? 'clustered' : 'standard'); delete q.overlap; })); x.dataset.chart = 'stacked'; return x; })())
    : null;
  return section(t('ch.design'), 'chartDesign',
    row(t('ch.type'), typeBtn), stackRow,
    row(t('ch.layout'), qlBtn),
    row(t('ch.style'), stBtn),
    row(t('ch.colors'), coBtn),
    row(t('ch.data'), b('chartSwitch', 'cmd.chartSwitchRowCol', () => switchRowCol(e), 'switch')),
    row('', b('chartSelectData', 'cmd.chartSelectData', () => selectDataDialog(e), 'selectData')),
    row('', b('chartEditData', 'cmd.chartEditData', () => editDataDialog(e), 'editData')),
    row('', b('chartFilter', 'cmd.chartFilters', () => filtersDialog(e), 'filters')),
    row(t('ch.template'), b('chartSaveTemplate', 'cmd.chartSaveTemplate', () => saveTemplateDialog(e), 'saveTemplate')),
    row('', b('chartTemplate', 'ch.applyTemplate', (ev) => templateMenu(e, ev.currentTarget), 'applyTemplate')),
  );
}

const LEGEND_POS = ['none', 'right', 'top', 'left', 'bottom', 'topRight'];
function elementsSection(e) {
  const c = e.chart;
  const r = resolveChart(c);
  const C = (label, fn) => upd(e, label, fn);
  const k = r.kind;
  const cart = CARTESIAN.has(k) || (r.threeD && k !== 'pie') || k === 'radar' || k === 'surface';
  const lineLike = ['line', 'stock', 'combo'].includes(k) || (k === 'area');
  const rows = [];
  const chk = (label, val, fn, id) => { const x = check(label, val, fn); x.dataset.chart = id; return x; };
  rows.push(row(t('ch.chartTitle'), chk('', !!r.title, (v) => C(t('ch.chartTitle'), (x) => { x.title = v ? (x.title || t('ch.chartTitle')) : ''; }), 'el-title'),
    h('input', { type: 'text', value: r.title || '', 'data-chart': 'title-text', onchange: (ev) => C(t('ch.chartTitle'), (x) => { x.title = ev.target.value; }), onkeydown: (ev) => ev.stopPropagation() })));
  if (cart) {
    rows.push(row(t('ch.axes'), chk(t('ch.primaryH'), r.axes.x.show !== false, (v) => C(t('ch.axes'), (x) => { ax(x, 'x').show = v; }), 'el-axis-x'), chk(t('ch.primaryV'), r.axes.y.show !== false, (v) => C(t('ch.axes'), (x) => { ax(x, 'y').show = v; }), 'el-axis-y')));
    rows.push(row(t('ch.axisTitles'), chk(t('ch.primaryH'), !!r.axes.x.title, (v) => C(t('ch.axisTitles'), (x) => { ax(x, 'x').title = v ? t('ch.ax.title') : ''; }), 'el-axtitle-x'), chk(t('ch.primaryV'), !!r.axes.y.title, (v) => C(t('ch.axisTitles'), (x) => { ax(x, 'y').title = v ? t('ch.ax.title') : ''; }), 'el-axtitle-y')));
    rows.push(row(t('ch.gridlines'), chk(t('ch.majorH'), !!r.axes.y.majorGrid, (v) => C(t('ch.gridlines'), (x) => { ax(x, 'y').majorGrid = v; }), 'el-grid-major'), chk(t('ch.minorH'), !!r.axes.y.minorGrid, (v) => C(t('ch.gridlines'), (x) => { ax(x, 'y').minorGrid = v; }), 'el-grid-minor')));
    rows.push(row('', chk(t('ch.majorV'), !!r.axes.x.majorGrid, (v) => C(t('ch.gridlines'), (x) => { ax(x, 'x').majorGrid = v; }), 'el-grid-xmajor'), chk(t('ch.minorV'), !!r.axes.x.minorGrid, (v) => C(t('ch.gridlines'), (x) => { ax(x, 'x').minorGrid = v; }), 'el-grid-xminor')));
  }
  const dl = r.dataLabels;
  const posOpts = PIE_LIKE.has(k) ? ['auto', 'ctr', 'inEnd', 'outEnd', 'bestFit'] : /line|scatter|bubble|radar|stock/.test(k) ? ['auto', 'ctr', 'l', 'r', 't', 'b'] : ['auto', 'ctr', 'inEnd', 'inBase', 'outEnd'];
  const pos = select(posOpts.map((p) => ({ value: p, label: t(`ch.pos.${p}`) })), dl.position, (v) => C(t('ch.dataLabels'), (x) => { lbl(x).position = v; }));
  pos.dataset.chart = 'el-label-pos';
  rows.push(row(t('ch.dataLabels'), chk('', !!dl.show, (v) => C(t('ch.dataLabels'), (x) => { lbl(x).show = v; }), 'el-labels'), pos));
  if (dl.show) {
    const kinds = ['value', 'category', 'series', ...(PIE_LIKE.has(k) ? ['percent'] : []), ...(k === 'bubble' ? ['bubbleSize'] : []), 'legendKey'];
    rows.push(row(t('ch.lbl.contents'), h('div', { class: 'insp-grid2' }, ...kinds.map((q) => chk(t(`ch.lbl.${q}`), !!dl[q], (v) => C(t('ch.dataLabels'), (x) => { lbl(x)[q] = v; }), `el-lbl-${q}`)))));
  }
  if (cart && !['histogram', 'pareto', 'boxWhisker', 'waterfall', 'surface', 'radar'].includes(k) && !r.threeD && !['scatter', 'bubble'].includes(k)) rows.push(row(t('ch.dataTable'), chk('', !!r.dataTable.show, (v) => C(t('ch.dataTable'), (x) => { x.dataTable = { ...(x.dataTable || {}), show: v }; }), 'el-datatable'), chk(t('ch.legendKeys'), r.dataTable.legendKeys !== false, (v) => C(t('ch.dataTable'), (x) => { x.dataTable = { ...(x.dataTable || {}), legendKeys: v }; }), 'el-datatable-keys')));
  if (CARTESIAN.has(k) && !r.threeD && !['histogram', 'pareto', 'boxWhisker', 'waterfall'].includes(k)) {
    const cur = r.series.find((s) => s.errorBars?.type)?.errorBars?.type || 'none';
    const s1 = select(['none', 'stdErr', 'percent', 'stdDev', 'fixed'].map((v) => ({ value: v, label: t(`ch.err.${v}`) })), cur, (v) => C(t('ch.errorBars'), (x) => { for (const s of x.series) { if (v === 'none') delete s.errorBars; else s.errorBars = { dir: 'both', endCap: true, ...(s.errorBars || {}), type: v, value: v === 'percent' ? 5 : v === 'stdDev' ? 1 : v === 'fixed' ? 1 : undefined }; } }));
    s1.dataset.chart = 'el-errorbars';
    rows.push(row(t('ch.errorBars'), s1));
    const tcur = r.series[0]?.trendlines?.[0]?.type || 'none';
    const s2 = select(['none', 'linear', 'exp', 'log', 'poly', 'power', 'movingAvg'].map((v) => ({ value: v, label: t(`ch.tr.${v}`) })), tcur, (v) => C(t('ch.trendline'), (x) => { const tgt = targetSeries(x); for (const s of tgt) { if (v === 'none') delete s.trendlines; else s.trendlines = [{ ...(s.trendlines?.[0] || {}), type: v }]; } }));
    s2.dataset.chart = 'el-trendline';
    rows.push(row(t('ch.trendline'), s2));
  }
  const lg = select(LEGEND_POS.map((p) => ({ value: p, label: t(`ch.legend.${p}`) })), r.legend, (v) => C(t('ch.legend'), (x) => { x.legend = v; }));
  lg.dataset.chart = 'el-legend';
  rows.push(row(t('ch.legend'), lg), row('', chk(t('ch.overlay'), r.legendOverlay, (v) => C(t('ch.legend'), (x) => { x.legendOverlay = v; }), 'el-legend-overlay')));
  if (lineLike || (k === 'column' || k === 'bar') && r.grouping !== 'clustered') {
    const items = [];
    if (k === 'line' || k === 'area' || k === 'combo') items.push(chk(t('ch.dropLines'), r.dropLines, (v) => C(t('ch.lines'), (x) => { x.dropLines = v; }), 'el-droplines'));
    if (k === 'line' || k === 'stock' || k === 'combo') items.push(chk(t('ch.hiLowLines'), r.hiLowLines, (v) => C(t('ch.lines'), (x) => { x.hiLowLines = v; }), 'el-hilow'));
    if ((k === 'column' || k === 'bar') && r.grouping !== 'clustered') items.push(chk(t('ch.seriesLines'), r.seriesLines, (v) => C(t('ch.lines'), (x) => { x.seriesLines = v; }), 'el-serieslines'));
    if (items.length) rows.push(row(t('ch.lines'), ...items));
    if (k === 'line' || k === 'stock' || k === 'combo') rows.push(row(t('ch.upDownBars'), chk('', r.upDownBars, (v) => C(t('ch.upDownBars'), (x) => { x.upDownBars = v; }), 'el-updown')));
  }
  if (k === 'ofPie') rows.push(row(t('ch.lines'), chk(t('ch.seriesLines'), r.seriesLines !== false, (v) => C(t('ch.lines'), (x) => { x.seriesLines = v; }), 'el-serieslines')));
  return section(t('ch.elements'), 'chartElements', ...rows);
}
function ax(x, k) { x.axes ||= {}; x.axes[k] ||= {}; if (k === 'y' && x.axes.y.majorGrid === undefined) x.axes.y.majorGrid = x.gridlines !== false; return x.axes[k]; }
function lbl(x) { x.dataLabels ||= { show: !!x.labels }; return x.dataLabels; }
function targetSeries(x) {
  const m = /^(?:series|point):(\d+)/.exec(chartSel.target || '');
  const vis = x.series.filter((s) => !s.hidden);
  return m && vis[+m[1]] ? [vis[+m[1]]] : vis.slice(0, 1);
}

// ── Format ──
function formatTargets(r) {
  const out = [{ value: 'chartArea', label: t('ch.t.chartArea') }, { value: 'plotArea', label: t('ch.t.plotArea') }];
  if (r.title) out.push({ value: 'title', label: t('ch.t.title') });
  if (r.legend !== 'none') out.push({ value: 'legend', label: t('ch.t.legend') });
  if (CARTESIAN.has(r.kind) || r.threeD || r.kind === 'radar' || r.kind === 'surface') { out.push({ value: 'x', label: t('ch.t.x') }, { value: 'y', label: t('ch.t.y') }); if (r.series.some((s) => s.secondary) || r.kind === 'pareto' || r.kind === 'stock') out.push({ value: 'y2', label: t('ch.t.y2') }); }
  r.series.filter((s) => !s.hidden).forEach((s, i) => out.push({ value: `series:${i}`, label: t('ch.t.series', { name: s.name || i + 1 }) }));
  const pm = /^point:(\d+):(\d+)$/.exec(chartSel.target || '');
  if (pm) out.push({ value: chartSel.target, label: `${t('ch.t.series', { name: r.series.filter((s) => !s.hidden)[+pm[1]]?.name || +pm[1] + 1 })} · ${t('ch.t.point', { n: +pm[2] + 1 })}` });
  return out;
}

function formatSection(e) {
  const c = e.chart;
  const r = resolveChart(c);
  const targets = formatTargets(r);
  if (!targets.some((x) => x.value === chartSel.target)) chartSel.target = 'chartArea';
  const tsel = select(targets, chartSel.target, (v) => { chartSel.target = v; import('../editor/inspector.js').then((m) => m.refreshInspector()); });
  tsel.dataset.chart = 'format-target';
  const rows = [row(t('ch.target'), tsel)];
  const C = (label, fn) => upd(e, label, fn);
  const tg = chartSel.target;
  const num = (v, o, fn) => numField(v ?? undefined, { ...o, onChange: (x) => fn(x) });
  const col = (v, fn, allowNone = true) => colorButton(v || null, (x) => fn(x ? resolveColor(x, store.doc.theme) : null), { allowNone });
  const lineRows = (get, set) => {
    const ln = get() || {};
    rows.push(row(t('ch.border'), col(ln.color, (v) => set({ ...ln, color: v })), num(ln.width ?? 1, { min: 0, max: 20, step: 0.5, decimals: 1, width: 90 }, (v) => set({ ...ln, width: v }))));
  };
  if (tg === 'chartArea' || tg === 'plotArea') {
    const key = tg;
    rows.push(row(t('ch.fill'), col(r[key].fill, (v) => C(t('ch.fill'), (x) => { x[key] = { ...(x[key] || {}), fill: v }; }))));
    lineRows(() => r[key].line, (v) => C(t('ch.border'), (x) => { x[key] = { ...(x[key] || {}), line: v?.color ? v : null }; }));
    if (key === 'chartArea') {
      rows.push(row('', check(t('ch.rounded'), r.chartArea.round, (v) => C(t('ch.rounded'), (x) => { x.chartArea = { ...(x.chartArea || {}), round: v }; }))));
      rows.push(row(t('ch.font'), fontSelect(r.font.family || '', [], (v) => C(t('ch.font'), (x) => { x.font = { ...(x.font || {}), family: v }; }))));
      rows.push(row(t('ch.fontSize'), num(r.font.size, { min: 4, max: 72, step: 1, width: 90 }, (v) => C(t('ch.fontSize'), (x) => { x.font = { ...(x.font || {}), size: v }; })), col(r.font.color, (v) => C(t('ch.textColor'), (x) => { x.font = { ...(x.font || {}), color: v }; }))));
      rows.push(row('', check(t('ch.bold'), r.font.b, (v) => C(t('ch.bold'), (x) => { x.font = { ...(x.font || {}), b: v }; })), check(t('ch.italic'), r.font.i, (v) => C(t('ch.italic'), (x) => { x.font = { ...(x.font || {}), i: v }; }))));
      if (THREE_D.has(r.kind) && r.threeD) rotationRows(rows, r, C);
      if (r.kind === 'surface') rotationRows(rows, r, C);
    }
  } else if (tg === 'title') {
    rows.push(row(t('ch.chartTitle'), h('input', { type: 'text', value: r.title, onchange: (ev) => C(t('ch.chartTitle'), (x) => { x.title = ev.target.value; }), onkeydown: (ev) => ev.stopPropagation() })));
    rows.push(row(t('ch.fontSize'), num(r.titleFont.size, { min: 4, max: 96, width: 90 }, (v) => C(t('ch.fontSize'), (x) => { x.titleFont = { ...(x.titleFont || {}), size: v }; })), col(r.titleFont.color, (v) => C(t('ch.textColor'), (x) => { x.titleFont = { ...(x.titleFont || {}), color: v }; }))));
    rows.push(row('', check(t('ch.bold'), r.titleFont.b !== false, (v) => C(t('ch.bold'), (x) => { x.titleFont = { ...(x.titleFont || {}), b: v }; })), check(t('ch.italic'), r.titleFont.i, (v) => C(t('ch.italic'), (x) => { x.titleFont = { ...(x.titleFont || {}), i: v }; }))));
    rows.push(row('', check(t('ch.overlay'), r.titleOverlay, (v) => C(t('ch.overlay'), (x) => { x.titleOverlay = v; }))));
  } else if (tg === 'legend') {
    rows.push(row(t('ch.legend'), select(LEGEND_POS.map((p) => ({ value: p, label: t(`ch.legend.${p}`) })), r.legend, (v) => C(t('ch.legend'), (x) => { x.legend = v; }))));
    rows.push(row('', check(t('ch.overlay'), r.legendOverlay, (v) => C(t('ch.overlay'), (x) => { x.legendOverlay = v; }))));
  } else if (tg === 'x' || tg === 'y' || tg === 'y2') axisRows(rows, r, tg, C);
  else if (tg.startsWith('series:')) seriesRows(rows, r, +tg.split(':')[1], C, e);
  else if (tg.startsWith('point:')) { const [, s, k] = tg.split(':'); pointRows(rows, r, +s, +k, C); }
  // chart-wide options of the kind
  kindRows(rows, r, C, tg);
  return section(t('ch.format'), 'chartFormat', ...rows);
}

function rotationRows(rows, r, C) {
  const v = r.view3d;
  const set = (k) => (x) => C(t('ch.3d'), (c) => { c.view3d = { ...(c.view3d || {}), [k]: x }; });
  rows.push(row(t('ch.rotX'), numField(v.rotX, { min: r.kind === 'pie' ? 0 : -90, max: 90, step: 5, unit: '°', onChange: set('rotX') })));
  rows.push(row(t('ch.rotY'), numField(v.rotY, { min: 0, max: 359, step: 5, unit: '°', onChange: set('rotY') })));
  rows.push(row(t('ch.perspective'), numField(v.perspective, { min: 0, max: 240, step: 5, unit: '°', onChange: set('perspective') })));
  rows.push(row(t('ch.depth'), numField(v.depthPercent, { min: 20, max: 2000, step: 10, unit: '%', onChange: set('depthPercent') })));
  if (r.kind !== 'pie') rows.push(row('', check(t('ch.rightAngle'), v.rightAngleAxes, set('rightAngleAxes'))));
  if (r.kind === 'column' || r.kind === 'bar') rows.push(row(t('ch.shape3d'), select(['box', 'cylinder', 'cone', 'pyramid'].map((s) => ({ value: s, label: t(`ch.sh.${s}`) })), r.shape3d, (s) => C(t('ch.shape3d'), (c) => { c.shape3d = s; }))));
}

function axisRows(rows, r, k, C) {
  const a = r.axes[k];
  const A = (label, fn) => C(label, (x) => fn(ax(x, k)));
  const valueAxis = k !== 'x' || r.kind === 'scatter' || r.kind === 'bubble';
  rows.push(row('', check(t('ch.ax.show'), a.show !== false, (v) => A(t('ch.ax.show'), (q) => { q.show = v; }))));
  rows.push(row(t('ch.ax.title'), h('input', { type: 'text', value: a.title || '', 'data-chart': `axis-title-${k}`, onchange: (ev) => A(t('ch.ax.title'), (q) => { q.title = ev.target.value; }), onkeydown: (ev) => ev.stopPropagation() })));
  const nf = (key, label) => { const inp = h('input', { type: 'number', value: a[key] ?? '', placeholder: t('ch.auto'), 'data-chart': `axis-${key}-${k}`, onchange: (ev) => A(label, (q) => { q[key] = ev.target.value === '' ? null : +ev.target.value; }), onkeydown: (ev) => ev.stopPropagation() }); return inp; };
  if (valueAxis) {
    rows.push(row(t('ch.ax.min'), nf('min', t('ch.ax.min'))), row(t('ch.ax.max'), nf('max', t('ch.ax.max'))));
    rows.push(row(t('ch.ax.major'), nf('major', t('ch.ax.major'))), row(t('ch.ax.minor'), nf('minor', t('ch.ax.minor'))));
    const lb = h('input', { type: 'number', value: a.logBase || 10, min: 2, 'data-chart': `axis-logbase-${k}`, onchange: (ev) => A(t('ch.ax.log'), (q) => { if (q.logBase) q.logBase = Math.max(2, +ev.target.value || 10); }), onkeydown: (ev) => ev.stopPropagation() });
    const lc = check(t('ch.ax.log'), !!a.logBase, (v) => A(t('ch.ax.log'), (q) => { q.logBase = v ? Math.max(2, +lb.value || 10) : null; }));
    lc.dataset.chart = `axis-log-${k}`;
    rows.push(row('', lc, lb));
  }
  const rc = check(valueAxis ? t('ch.ax.reverse') : t('ch.ax.reverseCat'), !!a.reverse, (v) => A(t('ch.ax.reverse'), (q) => { q.reverse = v; }));
  rc.dataset.chart = `axis-reverse-${k}`;
  rows.push(row('', rc));
  const fmts = NUM_FORMATS.map((f) => ({ value: f.code, label: L(f) }));
  if (a.numFmt && !fmts.some((f) => f.value === a.numFmt)) fmts.push({ value: a.numFmt, label: a.numFmt });
  rows.push(row(t('ch.ax.numFmt'), select(fmts, a.numFmt || 'General', (v) => A(t('ch.ax.numFmt'), (q) => { q.numFmt = v; }))));
  rows.push(row(t('ch.ax.custom'), h('input', { type: 'text', value: a.numFmt || 'General', 'data-chart': `axis-fmt-${k}`, onchange: (ev) => A(t('ch.ax.numFmt'), (q) => { q.numFmt = ev.target.value || 'General'; }), onkeydown: (ev) => ev.stopPropagation() })));
  // crossing: on the category axis it is the value where it crosses; on the value axis the category
  const cr = a.crosses;
  const crMode = cr === 'min' || cr === 'max' || cr === 'auto' || cr == null || cr === '' ? (cr || 'auto') : 'value';
  const crVal = h('input', { type: 'number', value: crMode === 'value' ? cr : '', 'data-chart': `axis-crossval-${k}`, onchange: (ev) => A(t('ch.ax.crosses'), (q) => { q.crosses = ev.target.value === '' ? 'auto' : +ev.target.value; }), onkeydown: (ev) => ev.stopPropagation() });
  rows.push(row(k === 'x' ? t('ch.ax.crosses') : t('ch.ax.crossesCat'), select(['auto', 'min', 'max', 'value'].map((m) => ({ value: m, label: t(`ch.cr.${m}`) })), crMode, (v) => A(t('ch.ax.crosses'), (q) => { q.crosses = v === 'value' ? (+crVal.value || 0) : v; })), crVal));
  rows.push(row(t('ch.ax.labelPos'), select(['nextTo', 'low', 'high', 'none'].map((m) => ({ value: m, label: t(`ch.lp.${m}`) })), a.labelPos || 'nextTo', (v) => A(t('ch.ax.labelPos'), (q) => { q.labelPos = v; }))));
  const ticks = ['none', 'out', 'in', 'cross'].map((m) => ({ value: m, label: t(`ch.tk.${m}`) }));
  rows.push(row(t('ch.ax.majorTick'), select(ticks, a.majorTick || 'out', (v) => A(t('ch.ax.majorTick'), (q) => { q.majorTick = v; }))));
  rows.push(row(t('ch.ax.minorTick'), select(ticks, a.minorTick || 'none', (v) => A(t('ch.ax.minorTick'), (q) => { q.minorTick = v; }))));
  rows.push(row(t('ch.gridlines'), check(t('ch.major'), !!a.majorGrid, (v) => A(t('ch.gridlines'), (q) => { q.majorGrid = v; })), check(t('ch.minor'), !!a.minorGrid, (v) => A(t('ch.gridlines'), (q) => { q.minorGrid = v; }))));
  rows.push(row(t('ch.axLine'), colorButton(a.line?.color || null, (v) => A(t('ch.axLine'), (q) => { q.line = v ? { color: resolveColor(v, store.doc.theme), width: 1 } : null; }))));
}

function seriesRows(rows, r, vi, C, e) {
  const vis = r.series.map((s, i) => ({ s, i })).filter((x) => !x.s.hidden);
  const ent = vis[vi];
  if (!ent) return;
  const si = ent.i, s = ent.s;
  const S = (label, fn) => C(label, (x) => { if (x.series[si]) fn(x.series[si], x); });
  const opts = themeOpts();
  const pal = paletteFor(r.colors, opts.palette, Math.max(6, r.series.length));
  const k = r.kind;
  const bars = ['column', 'bar', 'histogram', 'pareto', 'waterfall', 'funnel', 'boxWhisker'].includes(k) || (k === 'combo' && /column/i.test(s.type || 'column'));
  const lines = ['line', 'scatter', 'radar', 'stock'].includes(k) || (k === 'combo' && /line/i.test(s.type || ''));
  rows.push(row(t('ch.seriesName'), h('input', { type: 'text', value: s.name || '', onchange: (ev) => S(t('ch.seriesName'), (q) => { q.name = ev.target.value; }), onkeydown: (ev) => ev.stopPropagation() })));
  const fb = colorButton(s.color || pal[si % pal.length], (v) => S(t('ch.fill'), (q) => { q.color = v ? resolveColor(v, store.doc.theme) : undefined; }), { allowNone: false });
  fb.dataset.chart = 'series-color';
  rows.push(row(t('ch.fill'), fb));
  if (!lines) {
    rows.push(row(t('ch.fillType'), select(['solid', 'gradient', 'pattern', 'none'].map((v) => ({ value: v, label: t(`ch.fill.${v}`) })), s.fillType || 'solid', (v) => S(t('ch.fillType'), (q) => { q.fillType = v; }))));
    if (s.fillType === 'gradient') rows.push(row(t('ch.fill2'), colorButton(s.color2 || null, (v) => S(t('ch.fill2'), (q) => { q.color2 = v ? resolveColor(v, store.doc.theme) : null; }))));
  }
  const ln = s.line || {};
  rows.push(row(lines ? t('ch.border') : t('ch.border'), colorButton(ln.color || null, (v) => S(t('ch.border'), (q) => { q.line = { ...(q.line || {}), color: v ? resolveColor(v, store.doc.theme) : null }; })), numField(ln.width ?? (lines ? 2.25 : 0), { min: 0, max: 20, step: 0.25, decimals: 2, width: 90, onChange: (v) => S(t('ch.width'), (q) => { q.line = { ...(q.line || {}), width: v }; }) })));
  rows.push(row(t('ch.dash'), select(['solid', 'dash', 'dot', 'dashDot', 'longDash'].map((v) => ({ value: v, label: t(`ch.dash.${v}`) })), ln.dash || 'solid', (v) => S(t('ch.dash'), (q) => { q.line = { ...(q.line || {}), dash: v === 'solid' ? null : v }; }))));
  if (lines || k === 'combo') {
    const mk = s.marker || {};
    const ms = select(MARKERS.map((m) => ({ value: m, label: t(`ch.mk.${m}`) })), mk.symbol || 'auto', (v) => S(t('ch.marker'), (q) => { q.marker = { ...(q.marker || {}), symbol: v }; }));
    ms.dataset.chart = 'series-marker';
    rows.push(row(t('ch.marker'), ms, numField(mk.size || 7, { min: 2, max: 72, width: 90, onChange: (v) => S(t('ch.markerSize'), (q) => { q.marker = { ...(q.marker || {}), size: v }; }) })));
    rows.push(row(t('ch.markerFill'), colorButton(mk.fill || null, (v) => S(t('ch.markerFill'), (q) => { q.marker = { ...(q.marker || {}), fill: v ? resolveColor(v, store.doc.theme) : null }; }))));
    rows.push(row('', check(t('ch.smooth'), !!s.smooth, (v) => S(t('ch.smooth'), (q) => { q.smooth = v; }))));
  }
  if (CARTESIAN.has(k) && !['histogram', 'pareto', 'boxWhisker', 'waterfall', 'stock'].includes(k) && !r.threeD) {
    const sc = check(t('ch.secondary'), !!s.secondary, (v) => S(t('ch.secondary'), (q) => { q.secondary = v; }));
    sc.dataset.chart = 'series-secondary';
    rows.push(row('', sc));
  }
  if (k === 'combo') rows.push(row(t('ch.plotType'), select(COMBO_TYPES.map((v) => ({ value: v, label: comboLabel(v) })), s.type || 'column', (v) => S(t('ch.plotType'), (q) => { q.type = v; }))));
  if (bars) {
    rows.push(row(t('ch.gapWidth'), numField(r.gapWidth, { min: 0, max: 500, step: 10, unit: '%', onChange: (v) => C(t('ch.gapWidth'), (x) => { x.gapWidth = v; }) })));
    if (['column', 'bar', 'combo'].includes(k)) rows.push(row(t('ch.overlapPct'), numField(r.overlap, { min: -100, max: 100, step: 10, unit: '%', onChange: (v) => C(t('ch.overlapPct'), (x) => { x.overlap = v; }) })));
    if (['column', 'bar'].includes(k)) rows.push(row('', check(t('ch.invertNeg'), !!s.invertIfNegative, (v) => S(t('ch.invertNeg'), (q) => { q.invertIfNegative = v; }))));
  }
  if (['column', 'bar', 'line', 'pie', 'doughnut', 'radar', 'scatter', 'bubble', 'area'].includes(k) && r.series.length === 1 || PIE_LIKE.has(k)) {
    rows.push(row('', check(t('ch.varyColors'), r.varyColors, (v) => C(t('ch.varyColors'), (x) => { x.varyColors = v; }))));
  }
  if (['pie', 'doughnut', 'ofPie'].includes(k)) {
    rows.push(row(t('ch.explosion'), numField(+s.explosion || 0, { min: 0, max: 400, step: 5, unit: '%', onChange: (v) => S(t('ch.explosion'), (q) => { q.explosion = v; }) })));
    rows.push(row(t('ch.firstSlice'), numField(r.firstSliceAngle, { min: 0, max: 360, step: 10, unit: '°', onChange: (v) => C(t('ch.firstSlice'), (x) => { x.firstSliceAngle = v; }) })));
  }
  if (k === 'doughnut') rows.push(row(t('ch.holeSize'), numField(r.holeSize, { min: 10, max: 90, step: 5, unit: '%', onChange: (v) => C(t('ch.holeSize'), (x) => { x.holeSize = v; }) })));
  // effects
  rows.push(row(t('ch.effects'), check(t('ch.shadow'), !!s.shadow, (v) => S(t('ch.shadow'), (q) => { q.shadow = v; })), check(t('ch.glow'), !!s.glow, (v) => S(t('ch.glow'), (q) => { q.glow = v ? { color: q.color || pal[si % pal.length], size: 4 } : null; }))));
  rows.push(row(t('ch.softEdges'), numField(+s.softEdges || 0, { min: 0, max: 25, step: 1, unit: 'px', onChange: (v) => S(t('ch.softEdges'), (q) => { q.softEdges = v; }) })));
  // labels of this series
  const sl = s.labels?.show ?? r.dataLabels.show;
  rows.push(row(t('ch.dataLabels'), check(t('ch.labelsOn'), !!sl, (v) => S(t('ch.dataLabels'), (q) => { q.labels = { ...(q.labels || {}), show: v }; }))));
  // trendline and error bars of this series
  if (CARTESIAN.has(k) && !r.threeD && !['histogram', 'pareto', 'boxWhisker', 'waterfall'].includes(k)) {
    const tl = s.trendlines?.[0];
    const ts = select(['none', 'linear', 'exp', 'log', 'poly', 'power', 'movingAvg'].map((v) => ({ value: v, label: t(`ch.tr.${v}`) })), tl?.type || 'none', (v) => S(t('ch.trendline'), (q) => { if (v === 'none') delete q.trendlines; else q.trendlines = [{ ...(q.trendlines?.[0] || {}), type: v }]; }));
    ts.dataset.chart = 'series-trend';
    rows.push(row(t('ch.trendline'), ts));
    if (tl) {
      const T = (label, fn) => S(label, (q) => { q.trendlines = [{ ...(q.trendlines?.[0] || {}) }]; fn(q.trendlines[0]); });
      if (tl.type === 'poly') rows.push(row(t('ch.order'), numField(tl.order || 2, { min: 2, max: 6, onChange: (v) => T(t('ch.order'), (q) => { q.order = v; }) })));
      if (tl.type === 'movingAvg') rows.push(row(t('ch.period'), numField(tl.period || 2, { min: 2, max: 255, onChange: (v) => T(t('ch.period'), (q) => { q.period = v; }) })));
      else {
        rows.push(row(t('ch.forward'), numField(tl.forward || 0, { min: 0, max: 1e6, step: 0.5, decimals: 2, onChange: (v) => T(t('ch.forward'), (q) => { q.forward = v; }) })));
        rows.push(row(t('ch.backward'), numField(tl.backward || 0, { min: 0, max: 1e6, step: 0.5, decimals: 2, onChange: (v) => T(t('ch.backward'), (q) => { q.backward = v; }) })));
        if (['linear', 'poly', 'exp'].includes(tl.type)) rows.push(row(t('ch.intercept'), h('input', { type: 'number', value: tl.intercept ?? '', placeholder: t('ch.auto'), onchange: (ev) => T(t('ch.intercept'), (q) => { q.intercept = ev.target.value === '' ? null : +ev.target.value; }), onkeydown: (ev) => ev.stopPropagation() })));
        const eq = check(t('ch.showEq'), !!tl.showEq, (v) => T(t('ch.showEq'), (q) => { q.showEq = v; }));
        eq.dataset.chart = 'trend-eq';
        const r2 = check(t('ch.showR2'), !!tl.showR2, (v) => T(t('ch.showR2'), (q) => { q.showR2 = v; }));
        r2.dataset.chart = 'trend-r2';
        rows.push(row('', eq, r2));
      }
    }
    const eb = s.errorBars;
    rows.push(row(t('ch.errorBars'), select(['none', 'stdErr', 'percent', 'stdDev', 'fixed', 'custom'].map((v) => ({ value: v, label: t(`ch.err.${v}`) })), eb?.type || 'none', (v) => S(t('ch.errorBars'), (q) => { if (v === 'none') delete q.errorBars; else q.errorBars = { dir: 'both', endCap: true, ...(q.errorBars || {}), type: v }; }))));
    if (eb?.type) {
      const E = (label, fn) => S(label, (q) => { q.errorBars = { ...(q.errorBars || {}) }; fn(q.errorBars); });
      rows.push(row(t('ch.errDir'), select(['both', 'plus', 'minus'].map((v) => ({ value: v, label: t(`ch.err.${v}`) })), eb.dir || 'both', (v) => E(t('ch.errDir'), (q) => { q.dir = v; }))));
      rows.push(row('', check(t('ch.endCap'), eb.endCap !== false, (v) => E(t('ch.endCap'), (q) => { q.endCap = v; }))));
      if (['percent', 'stdDev', 'fixed'].includes(eb.type)) rows.push(row(t('ch.errAmount'), numField(eb.value ?? (eb.type === 'percent' ? 5 : 1), { min: 0, max: 1e9, step: eb.type === 'percent' ? 1 : 0.1, decimals: 2, unit: eb.type === 'percent' ? '%' : '', onChange: (v) => E(t('ch.errAmount'), (q) => { q.value = v; }) })));
      if (eb.type === 'custom') {
        const list = (key, label) => h('input', { type: 'text', value: (eb[key] || []).join(', '), onchange: (ev) => E(label, (q) => { q[key] = ev.target.value.split(/[,;\s]+/).filter(Boolean).map(Number); }), onkeydown: (ev) => ev.stopPropagation() });
        rows.push(row(t('ch.errPlus'), list('plus', t('ch.errPlus'))), row(t('ch.errMinus'), list('minus', t('ch.errMinus'))));
      }
    }
  }
  void e;
}

function pointRows(rows, r, vi, k, C) {
  const vis = r.series.map((s, i) => ({ s, i })).filter((x) => !x.s.hidden);
  const ent = vis[vi];
  if (!ent) return;
  const si = ent.i;
  const ci = (() => { const hid = new Set(r.hiddenCats); let n = -1; for (let i = 0; ; i++) { if (!hid.has(i)) n++; if (n === k) return i; if (i > 10000) return k; } })();
  const p = ent.s.points?.[ci] || {};
  const P = (label, fn) => C(label, (x) => { const s = x.series[si]; s.points ||= {}; s.points[ci] = { ...(s.points[ci] || {}) }; fn(s.points[ci]); });
  const pc = colorButton(p.color || null, (v) => P(t('ch.fill'), (q) => { q.color = v ? resolveColor(v, store.doc.theme) : undefined; }));
  pc.dataset.chart = 'point-color';
  rows.push(row(t('ch.fill'), pc));
  if (['pie', 'doughnut', 'ofPie'].includes(r.kind)) rows.push(row(t('ch.explosion'), numField(+p.explosion || 0, { min: 0, max: 400, step: 5, unit: '%', onChange: (v) => P(t('ch.explosion'), (q) => { q.explosion = v; }) })));
  rows.push(row(t('ch.dataLabels'), check(t('ch.labelsOn'), p.label?.show ?? !!(ent.s.labels?.show ?? r.dataLabels.show), (v) => P(t('ch.dataLabels'), (q) => { q.label = { ...(q.label || {}), show: v }; }))));
  if (r.kind === 'waterfall') {
    const tot = check(t('ch.setTotal'), (r.waterfall.totals || []).map(Number).includes(ci), (v) => C(t('ch.setTotal'), (x) => { x.waterfall = { ...(x.waterfall || {}) }; const set = new Set((x.waterfall.totals || []).map(Number)); if (v) set.add(ci); else set.delete(ci); x.waterfall.totals = [...set].sort((a, b) => a - b); }));
    tot.dataset.chart = 'point-total';
    rows.push(row('', tot));
  }
}

function kindRows(rows, r, C, tg) {
  const k = r.kind;
  if (!(tg === 'chartArea' || tg.startsWith('series:'))) return;
  if (k === 'ofPie') {
    const o = r.ofPie;
    const O = (label, fn) => C(label, (x) => { x.ofPie = { ...(x.ofPie || {}) }; fn(x.ofPie); });
    rows.push(row(t('ch.splitBy'), select(['pos', 'val', 'percent'].map((v) => ({ value: v, label: t(`ch.split.${v}`) })), o.splitType, (v) => O(t('ch.splitBy'), (q) => { q.splitType = v; }))));
    rows.push(row(t('ch.splitPos'), numField(o.splitPos, { min: 0, max: 1e9, step: 1, decimals: 2, onChange: (v) => O(t('ch.splitPos'), (q) => { q.splitPos = v; }) })));
    rows.push(row(t('ch.secondSize'), numField(o.secondSize, { min: 5, max: 200, step: 5, unit: '%', onChange: (v) => O(t('ch.secondSize'), (q) => { q.secondSize = v; }) })));
    rows.push(row(t('ch.ofGap'), numField(o.gapWidth, { min: 0, max: 500, step: 10, unit: '%', onChange: (v) => O(t('ch.ofGap'), (q) => { q.gapWidth = v; }) })));
  }
  if (k === 'bubble') {
    rows.push(row(t('ch.bubbleScale'), numField(r.bubbleScale, { min: 0, max: 300, step: 10, unit: '%', onChange: (v) => C(t('ch.bubbleScale'), (x) => { x.bubbleScale = v; }) })));
    rows.push(row('', check(t('ch.negBubbles'), r.showNegBubbles, (v) => C(t('ch.negBubbles'), (x) => { x.showNegBubbles = v; }))));
  }
  if (k === 'histogram' || k === 'pareto') {
    const H = (label, fn) => C(label, (x) => { x.hist = { ...(x.hist || {}) }; fn(x.hist); });
    const bm = select(['auto', 'category', 'width', 'count'].map((v) => ({ value: v, label: t(`ch.bin.${v}`) })), r.hist.mode, (v) => H(t('ch.bins'), (q) => { q.mode = v; }));
    bm.dataset.chart = 'hist-mode';
    rows.push(row(t('ch.bins'), bm));
    if (r.hist.mode === 'width') rows.push(row(t('ch.bin.width'), numField(r.hist.width || 10, { min: 0.0001, max: 1e9, step: 1, decimals: 4, onChange: (v) => H(t('ch.bin.width'), (q) => { q.width = v; }) })));
    if (r.hist.mode === 'count') rows.push(row(t('ch.bin.count'), numField(r.hist.count || 5, { min: 1, max: 500, onChange: (v) => H(t('ch.bin.count'), (q) => { q.count = v; }) })));
    const ofl = (key, label) => h('input', { type: 'number', value: r.hist[key] ?? '', placeholder: t('ch.auto'), onchange: (ev) => H(label, (q) => { q[key] = ev.target.value === '' ? null : +ev.target.value; }), onkeydown: (ev) => ev.stopPropagation() });
    rows.push(row(t('ch.overflow'), ofl('overflow', t('ch.overflow'))), row(t('ch.underflow'), ofl('underflow', t('ch.underflow'))));
  }
  if (k === 'boxWhisker') {
    const B = (label, fn) => C(label, (x) => { x.box = { ...(x.box || {}) }; fn(x.box); });
    rows.push(row(t('ch.quartile'), select(['exclusive', 'inclusive'].map((v) => ({ value: v, label: t(`ch.q.${v}`) })), r.box.quartile, (v) => B(t('ch.quartile'), (q) => { q.quartile = v; }))));
    rows.push(row('', check(t('ch.showMean'), r.box.mean, (v) => B(t('ch.showMean'), (q) => { q.mean = v; })), check(t('ch.meanLine'), r.box.meanLine, (v) => B(t('ch.meanLine'), (q) => { q.meanLine = v; }))));
    rows.push(row('', check(t('ch.showOutliers'), r.box.outliers, (v) => B(t('ch.showOutliers'), (q) => { q.outliers = v; })), check(t('ch.innerPoints'), r.box.inner, (v) => B(t('ch.innerPoints'), (q) => { q.inner = v; }))));
  }
  if (k === 'waterfall') rows.push(row('', check(t('ch.connectors'), r.waterfall.connectors !== false, (v) => C(t('ch.connectors'), (x) => { x.waterfall = { ...(x.waterfall || {}), connectors: v }; }))));
  if (k === 'map') {
    const M = (label, fn) => C(label, (x) => { x.map = { ...(x.map || {}) }; fn(x.map); });
    rows.push(row(t('ch.mapRegion'), select(['auto', 'world', 'korea'].map((v) => ({ value: v, label: t(`ch.map.${v}`) })), r.map.region, (v) => M(t('ch.mapRegion'), (q) => { q.region = v; }))));
    rows.push(row(t('ch.mapLabels'), select(['none', 'best'].map((v) => ({ value: v, label: t(`ch.ml.${v}`) })), r.map.labels, (v) => M(t('ch.mapLabels'), (q) => { q.labels = v; }))));
    rows.push(row(t('ch.minColor'), colorButton(r.map.minColor || null, (v) => M(t('ch.minColor'), (q) => { q.minColor = v ? resolveColor(v, store.doc.theme) : null; }))), row(t('ch.maxColor'), colorButton(r.map.maxColor || null, (v) => M(t('ch.maxColor'), (q) => { q.maxColor = v ? resolveColor(v, store.doc.theme) : null; }))));
  }
  if (k === 'treemap') rows.push(row(t('ch.treemapLabels'), select(['banner', 'overlap'].map((v) => ({ value: v, label: t(`ch.tm.${v}`) })), r.treemapLabels || 'banner', (v) => C(t('ch.treemapLabels'), (x) => { x.treemapLabels = v; }))));
  if (['line', 'scatter', 'area', 'combo', 'radar'].includes(k) && tg === 'chartArea') rows.push(row(t('ch.blanks'), select(['gap', 'zero', 'span'].map((v) => ({ value: v, label: t(`ch.bl.${v}`) })), r.blanks || 'gap', (v) => C(t('ch.blanks'), (x) => { x.blanks = v; }))));
}
const comboLabel = (v) => ({ column: L({ ko: '묶은 세로 막대형', en: 'Clustered Column' }), stackedColumn: L({ ko: '누적 세로 막대형', en: 'Stacked Column' }), line: L({ ko: '꺾은선형', en: 'Line' }), lineMarkers: L({ ko: '표식이 있는 꺾은선형', en: 'Line with Markers' }), stackedLine: L({ ko: '누적 꺾은선형', en: 'Stacked Line' }), area: L({ ko: '영역형', en: 'Area' }), stackedArea: L({ ko: '누적 영역형', en: 'Stacked Area' }) }[v] || v);

// ─────────────────────────────────────────────────────────────────────────────────────────────
// galleries (Quick Layout, Styles, Colors)

function galleryPop(anchor, items, cols, onPick, tw = 84, th = 56) {
  const grid = h('div', { class: 'chart-gallery', style: `display:grid;grid-template-columns:repeat(${cols},${tw + 6}px);gap:6px;padding:8px;max-height:70vh;overflow:auto` });
  const p = popover(anchor, grid);
  for (const it of items) {
    const b = h('button', { type: 'button', class: 'chart-gal-item', title: it.title, 'data-gal': it.id, style: `width:${tw + 6}px;height:${th + 6}px;padding:2px;border:1px solid var(--border, #8884);border-radius:4px;background:#fff;cursor:pointer` });
    b.innerHTML = it.svg;
    b.addEventListener('mousedown', (ev) => ev.preventDefault());
    b.addEventListener('click', () => { p.close(); onPick(it.id); });
    grid.appendChild(b);
  }
  return p;
}
export function quickLayoutPicker(e, anchor) {
  const items = QUICK_LAYOUTS.map((q) => { const c = applyQuickLayout(clone(e.chart), q.id, t('ch.chartTitle')); return { id: q.id, title: L(q), svg: thumb(c, 84, 56, `ql${q.id}`) }; });
  return galleryPop(anchor, items, 4, (id) => upd(e, t('cmd.chartQuickLayout'), (x) => applyQuickLayout(x, id, t('ch.chartTitle'))));
}
/** Apply a Chart Style: the look plus its element defaults (labels, gridlines, gap). */
export function applyStyle(x, n) {
  const st = styleOf(n);
  x.style = st.id;
  x.dataLabels = { ...(x.dataLabels || {}), show: !!st.labels };
  x.axes ||= {};
  x.axes.y = { ...(x.axes.y || {}), majorGrid: st.grid !== 'none', minorGrid: st.grid === 'minor' };
  if (st.gap != null) x.gapWidth = st.gap; else delete x.gapWidth;
  for (const s of x.series || []) { delete s.fillType; delete s.shadow; delete s.glow; }
  x.chartArea = { ...(x.chartArea || {}), fill: null };
  return syncLegacy(x);
}
export function stylePicker(e, anchor) {
  const items = CHART_STYLES.filter(Boolean).map((s) => ({ id: s.id, title: `${t('ch.style')} ${s.id}`, svg: thumb(applyStyle(clone(e.chart), s.id), 84, 56, `cs${s.id}`) }));
  return galleryPop(anchor, items, 4, (id) => upd(e, t('cmd.chartStyles'), (x) => applyStyle(x, id)));
}
export function colorPicker(e, anchor) {
  const acc = themeOpts().palette;
  const box = h('div', { class: 'chart-colors', style: 'padding:6px;display:flex;flex-direction:column;gap:2px;max-height:70vh;overflow:auto' });
  const p = popover(anchor, box);
  for (const set of COLOR_SETS) {
    const cols = paletteFor(set.id, acc, 6);
    const b = h('button', { type: 'button', class: 'ctx-item', 'data-gal': set.id, title: L(set), style: 'display:flex;align-items:center;gap:6px;padding:3px 6px;border:0;background:none;cursor:pointer;color:inherit;text-align:left' },
      h('span', { style: 'display:flex' }, ...cols.map((c) => h('i', { style: `display:inline-block;width:14px;height:14px;background:${c}` }))), h('span', { text: L(set), style: 'font-size:12px;white-space:nowrap' }));
    b.addEventListener('mousedown', (ev) => ev.preventDefault());
    b.addEventListener('click', () => { p.close(); upd(e, t('cmd.chartColors'), (x) => { x.colors = set.id; for (const s of x.series || []) delete s.color; }); });
    box.appendChild(b);
  }
  return p;
}

export function switchRowCol(e) { upd(e, t('cmd.chartSwitchRowCol'), (x) => switchRowColumn(x)); }

// ─────────────────────────────────────────────────────────────────────────────────────────────
// Change Chart Type / Insert Chart

/** Convert a chart model to a gallery type (keeps the data and the formatting that still fits). */
export function applyType(x, typeId) {
  const ty = typeById(typeId);
  if (!ty) return x;
  const set = clone(ty.set);
  const combo = set.combo; delete set.combo;
  const wasCombo = x.kind === 'combo';
  for (const k of ['grouping', 'threeD', 'markers', 'scatterStyle', 'radarStyle', 'stockStyle', 'surfaceStyle']) delete x[k];
  Object.assign(x, set);
  if (set.ofPie) x.ofPie = { ...(x.ofPie || {}), ...set.ofPie };
  if (x.kind === 'combo') {
    (x.series || []).forEach((s, i) => { if (!s.type || !wasCombo) { const tp = combo?.[i] ?? combo?.[combo.length - 1] ?? 'column'; s.type = tp.replace(/2$/, ''); s.secondary = tp.endsWith('2'); } });
  } else if (wasCombo) for (const s of x.series || []) delete s.type;
  if (x.kind === 'pie' || x.kind === 'doughnut' || x.kind === 'ofPie') delete x.varyColors;
  x.stacked = x.grouping === 'stacked';
  return x;
}

export function insertChartDialog() { return chartTypeDialog(null); }
export function changeTypeDialog(e) { return chartTypeDialog(live(e)); }

function chartTypeDialog(e) {
  const insert = !e;
  const cur = e ? typeOfChart(e.chart) : CHART_TYPES[0];
  let fam = cur?.family || 'column', typeId = cur?.id || 'column.clustered', tpl = null;
  let work = e ? clone(e.chart) : null;   // combo edits
  const famList = h('div', { class: 'chart-fams', style: 'display:flex;flex-direction:column;gap:2px;min-width:170px;max-height:440px;overflow:auto' });
  const subRow = h('div', { class: 'chart-subtypes', style: 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px' });
  const title = h('div', { style: 'font-weight:600;margin:2px 0 6px' });
  const preview = h('div', { class: 'chart-preview', style: 'border:1px solid #8884;border-radius:4px;background:#fff;height:250px;display:flex;align-items:center;justify-content:center' });
  const comboBox = h('div', { class: 'chart-combo', style: 'margin-top:8px' });
  const right = h('div', { style: 'flex:1;min-width:0' }, subRow, title, preview, comboBox);
  const body = h('div', { style: 'display:flex;gap:12px;min-height:440px' }, famList, right);
  const families = [...CHART_FAMILIES, { id: 'templates', ko: '서식 파일', en: 'Templates', types: [] }];
  const chartFor = (id) => {
    if (tpl) return applyTemplate(clone(e ? e.chart : sampleChart(fam === 'templates' ? 'column' : id)), tpl);
    if (!e) return sampleChart(id);
    const c = applyType(clone(work), id);
    return c;
  };
  const draw = () => {
    famList.innerHTML = '';
    for (const f of families) {
      const b = h('button', { type: 'button', class: `ibtn chart-fam${f.id === fam ? ' on' : ''}`, 'data-fam': f.id, style: `justify-content:flex-start;${f.id === fam ? 'outline:2px solid var(--accent, #3b82f6)' : ''}`, html: `${icon(f.id === 'templates' ? 'chartTemplate' : 'chart')}<span>${escapeHtml(L(f))}</span>` });
      b.addEventListener('click', () => { fam = f.id; tpl = null; if (f.types.length) typeId = (f.types.find((x) => x.id === typeId) || f.types[0]).id; draw(); });
      famList.appendChild(b);
    }
    subRow.innerHTML = '';
    comboBox.innerHTML = '';
    if (fam === 'templates') {
      const list = settings.get('chartTemplates') || [];
      if (!list.length) subRow.appendChild(h('div', { class: 'dlg-hint', text: t('ch.noTemplates') }));
      for (const tp of list) {
        const b = h('button', { type: 'button', 'data-tpl': tp.id, title: tp.name, style: `width:96px;height:80px;padding:2px;border:${tpl?.id === tp.id ? '2px solid #3b82f6' : '1px solid #8884'};border-radius:4px;background:#fff;cursor:pointer;display:flex;flex-direction:column;align-items:center` });
        b.innerHTML = thumb(applyTemplate(sampleChart(tp.chart.kind || 'column'), tp), 90, 58, `tp${tp.id}`) + `<span style="font-size:10px;color:#333;max-width:90px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(tp.name)}</span>`;
        b.addEventListener('click', () => { tpl = tp; draw(); });
        subRow.appendChild(b);
      }
      title.textContent = tpl ? tpl.name : '';
    } else {
      const f = families.find((x) => x.id === fam);
      for (const ty of f.types) {
        const b = h('button', { type: 'button', 'data-type': ty.id, title: L(ty), style: `width:76px;height:56px;padding:2px;border:${ty.id === typeId ? '2px solid #3b82f6' : '1px solid #8884'};border-radius:4px;background:#fff;cursor:pointer` });
        b.innerHTML = thumb({ ...sampleChart(ty.id), legend: 'none', title: '', dataLabels: { show: false } }, 70, 50, `st${ty.id.replace('.', '_')}`);
        b.addEventListener('click', () => { typeId = ty.id; if (work && ty.set.kind === 'combo') work = applyType(clone(work), ty.id); draw(); });
        subRow.appendChild(b);
      }
      const ty = typeById(typeId);
      title.textContent = ty ? L(ty) : '';
      if (ty?.set.kind === 'combo' && e) comboEditor();
    }
    const pc = fam === 'templates' && !tpl ? null : chartFor(typeId);
    preview.innerHTML = pc ? thumb(pc, 460, 246, 'chpv') : '';
  };
  const comboEditor = () => {
    if (work.kind !== 'combo') work = applyType(clone(work), typeId);
    comboBox.appendChild(h('div', { style: 'font-weight:600;margin-bottom:4px', text: t('ch.dlg.combo') }));
    const tb = h('table', { class: 'shortcut-table', style: 'width:100%;font-size:12px' });
    tb.appendChild(h('tr', {}, h('th', { text: t('ch.seriesName') }), h('th', { text: t('ch.plotType') }), h('th', { text: t('ch.secondary') })));
    work.series.forEach((s, i) => {
      const sel = select(COMBO_TYPES.map((v) => ({ value: v, label: comboLabel(v) })), s.type || 'column', (v) => { work.series[i].type = v; typeId = 'combo.custom'; draw(); });
      sel.dataset.combo = String(i);
      const cb = h('input', { type: 'checkbox', 'data-combo-sec': String(i) });
      cb.checked = !!s.secondary;
      cb.addEventListener('change', () => { work.series[i].secondary = cb.checked; typeId = 'combo.custom'; draw(); });
      tb.appendChild(h('tr', {}, h('td', { text: s.name || `#${i + 1}` }), h('td', {}, sel), h('td', { style: 'text-align:center' }, cb)));
    });
    comboBox.appendChild(tb);
  };
  draw();
  openDialog({
    id: 'charttype', title: insert ? t('ch.dlg.insert') : t('ch.dlg.change'), icon: 'chartType', size: 'l', body,
    buttons: [{ label: t('btn.cancel'), value: null }, { label: insert ? t('btn.insert') : t('btn.ok'), primary: true, icon: 'chart', action: () => {
      if (fam === 'templates' && !tpl) return false;
      if (insert) { const c = tpl ? applyTemplate(sampleChart(tpl.chart.kind || 'column'), tpl) : sampleChart(typeId); syncLegacy(c); ops.insertChart(c); return undefined; }
      upd(e, t('cmd.chartChangeType'), (x) => {
        if (tpl) { applyTemplate(x, tpl); return; }
        const ty = typeById(typeId);
        if (ty?.set.kind === 'combo') { const keep = work.series.map((s) => ({ type: s.type, secondary: s.secondary })); applyType(x, typeId); x.series.forEach((s, i) => { if (keep[i]) { s.type = keep[i].type; s.secondary = keep[i].secondary; } }); }
        else applyType(x, typeId);
      });
      return undefined;
    } }],
  });
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// templates

const FORMAT_KEYS = ['kind', 'grouping', 'threeD', 'shape3d', 'view3d', 'markers', 'scatterStyle', 'radarStyle', 'stockStyle', 'surfaceStyle', 'ofPie', 'bubbleScale', 'gapWidth', 'overlap', 'varyColors', 'firstSliceAngle', 'holeSize',
  'legend', 'legendOverlay', 'titleOverlay', 'dataLabels', 'dataTable', 'axes', 'upDownBars', 'hiLowLines', 'dropLines', 'seriesLines', 'style', 'colors', 'chartArea', 'plotArea', 'font', 'titleFont', 'hist', 'box', 'map', 'treemapLabels', 'blanks'];
const SERIES_FMT = ['color', 'color2', 'fillType', 'line', 'marker', 'smooth', 'type', 'secondary', 'explosion', 'shadow', 'glow', 'softEdges', 'invertIfNegative', 'labels', 'trendlines', 'errorBars'];
/** The formatting of a chart (no data) for a template. */
export function chartFormatOf(c) {
  const out = {};
  for (const k of FORMAT_KEYS) if (c[k] !== undefined) out[k] = clone(c[k]);
  if (c.title) out.titleOn = true;
  out.series = (c.series || []).map((s) => { const o = {}; for (const k of SERIES_FMT) if (s[k] !== undefined) o[k] = clone(s[k]); return o; });
  return out;
}
/** Apply a template's formatting to a chart (data kept). */
export function applyTemplate(x, tp) {
  const f = tp.chart || tp;
  for (const k of FORMAT_KEYS) { if (f[k] !== undefined) x[k] = clone(f[k]); else if (k !== 'kind') delete x[k]; }
  if (f.titleOn && !x.title) x.title = t('ch.chartTitle');
  (x.series || []).forEach((s, i) => { const sf = f.series?.[i] || f.series?.[f.series.length - 1] || {}; for (const k of SERIES_FMT) { if (sf[k] !== undefined) s[k] = clone(sf[k]); else delete s[k]; } });
  return syncLegacy(x);
}
export async function saveTemplateDialog(e) {
  e = live(e);
  if (!e) return;
  const name = await promptBox(t('ch.templateName'), `${t('ch.template')} ${(settings.get('chartTemplates') || []).length + 1}`, { title: t('cmd.chartSaveTemplate'), icon: 'chartSaveTemplate' });
  if (!name) return;
  const list = (settings.get('chartTemplates') || []).slice();
  list.push({ id: `t${Date.now().toString(36)}`, name: String(name), chart: chartFormatOf(e.chart) });
  settings.set('chartTemplates', list);
  toast(t('ch.templateSaved'));
}
export function templateMenu(e, anchor) {
  const list = settings.get('chartTemplates') || [];
  const items = list.length ? list.map((tp) => ({ label: tp.name, icon: icon('chartTemplate'), action: () => upd(e, t('ch.applyTemplate'), (x) => applyTemplate(x, tp)), remove: { title: t('ch.deleteTemplate'), action: () => settings.set('chartTemplates', (settings.get('chartTemplates') || []).filter((x) => x.id !== tp.id)) } }))
    : [{ label: t('ch.noTemplates'), icon: icon('chartTemplate'), disabled: true }];
  items.push({ separator: true },
    { label: t('ch.crtxOpen'), icon: icon('chartTemplateOpen'), action: () => openTemplateFile(e) },
    { label: t('ch.crtxSave'), icon: icon('chartTemplateSave'), action: () => saveTemplateFile(e) });
  const r = anchor.getBoundingClientRect();
  ContextMenu.show(r.left, r.bottom + 2, items);
}

// ── OOXML chart template files (.crtx) ──
/** The .crtx bytes of a chart (its formatting; this app's template JSON in an extension). */
export async function templateFileBytes(chart, name = 'Chart template') {
  const { core } = await import('../io/platform.js');
  return (await core()).crtxWrite(chart, { name, chart: chartFormatOf(chart) });
}
/** A template object from .crtx bytes (templates saved by other presentation apps too). */
export async function templateFromFile(bytes, name = 'Chart template') {
  const { core } = await import('../io/platform.js');
  const r = (await core()).crtxRead(bytes);
  const fmt = r.template?.chart || chartFormatOf(r.chart);
  return { id: `t${Date.now().toString(36)}`, name: r.template?.name || name, chart: fmt };
}
/** Apply .crtx bytes to a chart element and keep the template in the list. */
export async function applyTemplateFile(e, bytes, name) {
  e = live(e);
  let tp;
  try { tp = await templateFromFile(bytes, name); } catch { toast(t('ch.crtxBad'), { kind: 'error' }); return null; }
  settings.set('chartTemplates', [...(settings.get('chartTemplates') || []).filter((x) => x.name !== tp.name), tp]);
  if (e) upd(e, t('ch.applyTemplate'), (x) => applyTemplate(x, tp));
  return tp;
}
export async function openTemplateFile(e) {
  const { pickFiles } = await import('../io/platform.js');
  const files = await pickFiles({ filters: [{ name: 'Chart Template', extensions: ['crtx'] }] });
  if (!files.length) return;
  await applyTemplateFile(e, files[0].bytes, files[0].name.replace(/\.crtx$/i, ''));
}
export async function saveTemplateFile(e) {
  e = live(e);
  if (!e) return;
  const { pickSavePath, writeFile } = await import('../io/platform.js');
  const target = await pickSavePath('Chart Template.crtx', [{ name: 'Chart Template', extensions: ['crtx'] }]);
  if (!target) return;
  await writeFile(target, await templateFileBytes(e.chart, 'Chart Template'), 'application/vnd.ms-office.chartTemplate');
  toast(t('ch.templateSaved'));
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// Select Data / Chart Filters

export function selectDataDialog(e) {
  e = live(e);
  if (!e) return;
  const c = clone(e.chart);
  c.hiddenCats ||= [];
  const sBox = h('div', { class: 'chart-seriesList', style: 'display:flex;flex-direction:column;gap:3px;max-height:300px;overflow:auto' });
  const cBox = h('div', { class: 'chart-catList', style: 'display:flex;flex-direction:column;gap:3px;max-height:300px;overflow:auto' });
  const prev = h('div', { style: 'border:1px solid #8884;border-radius:4px;background:#fff;height:170px;margin-top:8px' });
  const inp = (v, on, attrs = {}) => { const i = h('input', { type: 'text', value: v ?? '', style: 'flex:1;min-width:0;height:24px', ...attrs }); i.addEventListener('change', () => { on(i.value); draw(); }); i.addEventListener('keydown', (ev) => ev.stopPropagation()); return i; };
  const nCats = () => Math.max(c.categories.length, ...c.series.map((s) => s.values.length), 0);
  const draw = () => {
    sBox.innerHTML = '';
    c.series.forEach((s, i) => {
      const cb = h('input', { type: 'checkbox', 'data-sd-series': String(i), title: t('ch.visible') }); cb.checked = !s.hidden;
      cb.addEventListener('change', () => { s.hidden = !cb.checked; if (!s.hidden) delete s.hidden; draw(); });
      sBox.appendChild(h('div', { style: 'display:flex;gap:4px;align-items:center' }, cb, inp(s.name, (v) => { s.name = v; }, { 'data-sd-name': String(i) }),
        ibtn('chartUp', '', () => { if (i > 0) { [c.series[i - 1], c.series[i]] = [c.series[i], c.series[i - 1]]; draw(); } }, { title: t('ch.up') }),
        ibtn('chartDown', '', () => { if (i < c.series.length - 1) { [c.series[i + 1], c.series[i]] = [c.series[i], c.series[i + 1]]; draw(); } }, { title: t('ch.down') }),
        ibtn('chartRemoveSeries', '', () => { c.series.splice(i, 1); draw(); }, { title: t('ch.remove') })));
    });
    cBox.innerHTML = '';
    for (let i = 0; i < nCats(); i++) {
      const cb = h('input', { type: 'checkbox', 'data-sd-cat': String(i), title: t('ch.visible') }); cb.checked = !c.hiddenCats.includes(i);
      cb.addEventListener('change', () => { c.hiddenCats = cb.checked ? c.hiddenCats.filter((x) => x !== i) : [...c.hiddenCats, i]; draw(); });
      cBox.appendChild(h('div', { style: 'display:flex;gap:4px;align-items:center' }, cb, inp(c.categories[i], (v) => { c.categories[i] = v; }),
        ibtn('chartRemoveSeries', '', () => { c.categories.splice(i, 1); c.series.forEach((s) => { s.values.splice(i, 1); s.sizes?.splice(i, 1); }); c.hiddenCats = c.hiddenCats.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)); draw(); }, { title: t('ch.remove') })));
    }
    prev.innerHTML = thumb(c, 520, 168, 'sdpv');
  };
  draw();
  const body = h('div', {},
    h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:12px' },
      h('div', {}, h('div', { style: 'font-weight:600;margin-bottom:4px', text: t('ch.dlg.seriesList') }), sBox,
        h('div', { class: 'ibtn-row', style: 'margin-top:6px' }, ibtn('chartAddSeries', t('ch.add'), () => { c.series.push({ name: `${t('ch.newSeries')} ${c.series.length + 1}`, values: Array.from({ length: nCats() }, () => 0) }); draw(); }))),
      h('div', {}, h('div', { style: 'font-weight:600;margin-bottom:4px', text: t('ch.dlg.catList') }), cBox,
        h('div', { class: 'ibtn-row', style: 'margin-top:6px' }, ibtn('chartAddSeries', t('ch.add'), () => { c.categories.push(`${t('ch.newCat')} ${nCats() + 1}`); c.series.forEach((s) => s.values.push(null)); draw(); }),
          ibtn('chartSwitch', t('cmd.chartSwitchRowCol'), () => { switchRowColumn(c); draw(); })))),
    h('div', { style: 'display:flex;gap:8px;align-items:center;margin-top:8px' }, h('span', { text: t('ch.blanks') }), select(['gap', 'zero', 'span'].map((v) => ({ value: v, label: t(`ch.bl.${v}`) })), c.blanks || 'gap', (v) => { c.blanks = v; draw(); })),
    prev);
  openDialog({ id: 'chartselectdata', title: t('ch.dlg.selectData'), icon: 'chartSelectData', size: 'l', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.ok'), primary: true, action: () => { ops.updateEl(e.id, t('cmd.chartSelectData'), (x) => { x.chart = syncLegacy(c); }); } }] });
}

export function filtersDialog(e) {
  e = live(e);
  if (!e) return;
  const c = clone(e.chart);
  c.hiddenCats ||= [];
  const n = Math.max(c.categories.length, ...c.series.map((s) => s.values.length), 0);
  const prev = h('div', { style: 'border:1px solid #8884;border-radius:4px;background:#fff;height:170px;margin-top:8px' });
  const redraw = () => { prev.innerHTML = thumb(c, 440, 168, 'flpv'); };
  const sList = h('div', { style: 'display:flex;flex-direction:column;gap:2px' }, ...c.series.map((s, i) => check(s.name || `#${i + 1}`, !s.hidden, (v) => { if (v) delete s.hidden; else s.hidden = true; redraw(); })));
  const cList = h('div', { style: 'display:flex;flex-direction:column;gap:2px;max-height:260px;overflow:auto' }, ...Array.from({ length: n }, (_, i) => check(String(c.categories[i] ?? i + 1), !c.hiddenCats.includes(i), (v) => { c.hiddenCats = v ? c.hiddenCats.filter((x) => x !== i) : [...c.hiddenCats, i]; redraw(); })));
  sList.querySelectorAll('input').forEach((x, i) => { x.dataset.flSeries = String(i); });
  cList.querySelectorAll('input').forEach((x, i) => { x.dataset.flCat = String(i); });
  redraw();
  const body = h('div', {}, h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:12px' },
    h('div', {}, h('div', { style: 'font-weight:600;margin-bottom:4px', text: t('ch.dlg.seriesList') }), sList),
    h('div', {}, h('div', { style: 'font-weight:600;margin-bottom:4px', text: t('ch.dlg.catList') }), cList)), prev);
  openDialog({ id: 'chartfilters', title: t('ch.dlg.filters'), icon: 'chartFilter', size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.apply'), primary: true, action: () => { ops.updateEl(e.id, t('cmd.chartFilters'), (x) => { x.chart.hiddenCats = c.hiddenCats; x.chart.series.forEach((s, i) => { if (c.series[i]?.hidden) s.hidden = true; else delete s.hidden; }); }); } }] });
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// Edit Data: a spreadsheet grid with formulas

export function editDataDialog(e) {
  e = live(e);
  if (!e) return;
  const base = clone(e.chart);
  const sh = chartToSheet(base);
  let cells = sh.cells.map((r) => r.slice());
  const width = () => Math.max(...cells.map((r) => r.length));
  const pad = () => { const w = width(); for (const r of cells) while (r.length < w) r.push(''); };
  let cur = [1, 1];
  const fx = h('input', { type: 'text', class: 'chart-fx', style: 'flex:1;height:26px;font-family:monospace' });
  const ref = h('span', { class: 'chart-ref', style: 'min-width:48px;font-weight:600' });
  const table = h('table', { class: 'chart-sheet', style: 'border-collapse:collapse;font-size:12px' });
  const prev = h('div', { style: 'border:1px solid #8884;border-radius:4px;background:#fff;height:160px;margin-top:8px' });
  const redrawPrev = () => { try { const c = sheetToChart(clone(base), cells, sh.layout, sh.levels); prev.innerHTML = thumb(c, 560, 158, 'edpv'); } catch { /* */ } };
  const draw = () => {
    pad();
    const vals = evalSheet(cells);
    table.innerHTML = '';
    table.appendChild(h('tr', {}, h('th', { style: 'width:28px' }), ...Array.from({ length: width() }, (_, c) => h('th', { text: colName(c), style: 'background:#8882;padding:2px 4px;font-weight:600' }))));
    cells.forEach((rw, r) => {
      const tr = h('tr', {}, h('th', { text: String(r + 1), style: 'background:#8882;padding:2px 4px' }));
      rw.forEach((raw, c) => {
        const isF = typeof raw === 'string' && raw.startsWith('=');
        const shown = isF ? showVal(vals[r][c]) : raw;
        const i = h('input', { type: 'text', value: shown, 'data-cell': `${colName(c)}${r + 1}`, title: isF ? raw : '', style: `width:84px;height:24px;border:1px solid #8885;padding:0 4px;${r === 0 || c <= sh.levels ? 'font-weight:600;' : ''}${isF ? 'color:#1d4ed8;' : ''}${typeof vals[r][c] === 'number' ? 'text-align:right;' : ''}` });
        i.addEventListener('focus', () => { cur = [r, c]; ref.textContent = `${colName(c)}${r + 1}`; fx.value = cells[r][c]; if (isF) i.value = raw; i.select(); });
        i.addEventListener('blur', () => { if (i.value !== cells[r][c]) { cells[r][c] = i.value; draw(); redrawPrev(); } else if (isF) i.value = showVal(vals[r][c]); });
        i.addEventListener('keydown', (ev) => {
          ev.stopPropagation();
          if (ev.key === 'Enter' || ev.key === 'Tab') {
            ev.preventDefault();
            cells[r][c] = i.value;
            const [nr, nc] = ev.key === 'Enter' ? [Math.min(cells.length - 1, r + (ev.shiftKey ? -1 : 1)), c] : [r, Math.min(width() - 1, c + (ev.shiftKey ? -1 : 1))];
            draw(); redrawPrev();
            table.querySelector(`[data-cell="${colName(nc)}${Math.max(0, nr) + 1}"]`)?.focus();
          }
        });
        i.addEventListener('paste', (ev) => {
          const txt = ev.clipboardData?.getData('text') || '';
          if (!/[\t\n]/.test(txt)) return;
          ev.preventDefault();
          const rows = txt.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
          rows.forEach((rr, dr) => rr.forEach((v, dc) => { while (cells.length <= r + dr) cells.push([]); cells[r + dr][c + dc] = v; }));
          draw(); redrawPrev();
        });
        tr.appendChild(h('td', { style: 'padding:0' }, i));
      });
      table.appendChild(tr);
    });
  };
  fx.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); cells[cur[0]][cur[1]] = fx.value; draw(); redrawPrev(); } });
  fx.addEventListener('change', () => { cells[cur[0]][cur[1]] = fx.value; draw(); redrawPrev(); });
  draw(); redrawPrev();
  const body = h('div', {},
    h('div', { style: 'display:flex;gap:6px;align-items:center;margin-bottom:6px' }, ref, h('span', { html: icon('chartFx'), style: 'width:18px;height:18px;display:inline-flex', title: t('ch.dlg.formula') }), fx),
    h('div', { style: 'max-height:320px;overflow:auto;border:1px solid #8884' }, table),
    h('div', { class: 'ibtn-row', style: 'margin:8px 0;display:flex;gap:4px;flex-wrap:wrap' },
      ibtn('chartAddRow', t('ch.addRow'), () => { cells.push(Array.from({ length: width() }, () => '')); draw(); redrawPrev(); }),
      ibtn('chartAddCol', t('ch.addCol'), () => { cells.forEach((r, i) => r.push(i === 0 ? `${t('ch.newSeries')} ${width() - sh.levels}` : '')); draw(); redrawPrev(); }),
      ibtn('chartDelRow', t('ch.delRow'), () => { if (cells.length > 2) { cells.splice(Math.max(1, cur[0]), 1); draw(); redrawPrev(); } }),
      ibtn('chartDelCol', t('ch.delCol'), () => { if (width() > sh.levels + 2) { const c = Math.max(sh.levels + 1, cur[1]); cells.forEach((r) => r.splice(c, 1)); draw(); redrawPrev(); } })),
    prev);
  openDialog({ id: 'chartdata', title: t('ch.dlg.editData'), icon: 'chartEditData', size: 'l', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.apply'), primary: true, action: () => {
    const a = document.activeElement;
    if (a && a.dataset?.cell) a.blur();
    ops.updateEl(e.id, t('i.editData'), (x) => { x.chart = syncLegacy(sheetToChart(clone(x.chart), cells, sh.layout, sh.levels)); });
  } }] });
}

const showVal = (v) => (typeof v === 'number' ? String(+v.toPrecision(12)) : String(v));

// ── commands helpers ──
export function resetToStyle(e) {
  e ||= selChart();
  if (!e) return;
  upd(e, t('cmd.chartReset'), (x) => { for (const s of x.series || []) for (const k of ['color', 'color2', 'fillType', 'line', 'marker', 'shadow', 'glow', 'softEdges', 'points']) delete s[k]; delete x.chartArea; delete x.plotArea; delete x.font; delete x.titleFont; });
}
export function focusChartPane(which) {
  import('../editor/inspector.js').then((m) => {
    m.showTab?.('format');
    if (which === 'format') chartSel.target = chartSel.target || 'chartArea';
    setTimeout(() => {
      const ic = which === 'format' ? 'chartFormat' : 'chartElements';
      const secs = [...document.querySelectorAll('#inspector .insp-sec')];
      const sec = secs.find((s) => s.querySelector('h4')?.innerHTML.includes(icon(ic).slice(0, 60)));
      sec?.scrollIntoView({ block: 'start' });
    }, 80);
  });
}
export { normalizeChart };
