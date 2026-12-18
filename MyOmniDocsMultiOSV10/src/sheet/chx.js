// Charts beyond the basic kinds: the kind gallery, per-series options (type, secondary axis, colour, markers,
// smoothing), trendlines, error bars, data labels, axis options, fills and kind options (bins, quartiles, totals),
// and pivot charts. The options live on the chart as extra keys (the core keeps them as they are);
// src/office/chartx.js draws them and crates/sheetcore/src/chartx.rs computes what they need from the cells.

import { stripComputed } from './sheeteditor.js';
import { CHART_KINDS } from '../office/chart.js';
import { SHEET_CHART_KINDS, TRENDLINES, ERROR_BARS } from '../office/chartx.js';
import { section, row, select, toggle, color, buttons } from '../office/panel.js';
import { bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';

export { SHEET_CHART_KINDS };

const BASIC_ICONS = { column: 'shChartColumn', columnStacked: 'shChartColumnStacked', bar: 'shChartBar', barStacked: 'shChartBarStacked', line: 'shChartLine', lineMarkers: 'shChartLineMarkers', area: 'shChartArea', areaStacked: 'shChartAreaStacked', pie: 'shChartPie', doughnut: 'shChartDoughnut', scatter: 'shChartScatter', radar: 'shChartRadar' };

/** The icon of a chart kind. */
export function chxIconOf(kind) {
  if (BASIC_ICONS[kind]) return BASIC_ICONS[kind];
  if (SHEET_CHART_KINDS.includes(kind)) return `shChx${kind[0].toUpperCase()}${kind.slice(1)}`;
  return 'chartIcon';
}

/** The name of a chart kind. */
export const chxKindLabel = (kind) => (CHART_KINDS.includes(kind) ? t(`chart.${kind}`) : t(`sheet.chx.kind.${kind}`, null, kind));

const LEGENDS = ['right', 'bottom', 'top', 'left', 'none'];
const SERIES_TYPES = ['auto', 'column', 'line', 'area'];
const LABEL_POS = ['auto', 'center', 'inside', 'outside', 'above', 'below'];

const yes = (v) => (v ? 'checked' : '');
const sw = (attr, on) => `<label class="switch-wrap"><input type="checkbox" ${attr} ${yes(on)}/><span class="switch"></span></label>`;
const numIn = (attr, value, extra = '') => `<input type="number" ${attr} value="${value ?? ''}" ${extra}/>`;
const textIn = (attr, value, ph = '') => `<input type="text" ${attr} value="${escapeHtml(value ?? '')}" placeholder="${escapeHtml(ph)}" spellcheck="false"/>`;
const numOr = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? undefined : Number(v));
/** A copy without the keys whose value is empty. */
const tidy = (o) => {
  const out = {};
  for (const [k, v] of Object.entries(o ?? {})) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    if (typeof v === 'object' && !Array.isArray(v)) { const inner = tidy(v); if (Object.keys(inner).length) out[k] = inner; } else out[k] = v;
  }
  return out;
};

export function chartsPart(ctx) {
  const { app, ed, S, has, C, pivotAt } = ctx;
  const chartOf = () => { const o = has() ? ed().selectedObject : null; return o?.kind === 'chart' ? (ed().sheet.charts ?? []).find((c) => c.id === o.id) ?? null : null; };
  const isChart = () => Boolean(chartOf());
  const seriesNames = (c) => (c?.series ?? []).map((s, i) => s.name || t('sheet.chx.seriesN', { n: i + 1 }));
  /** Applies a change to the selected chart (keys set to undefined go away). */
  const update = (label, patch) => {
    const c = chartOf();
    if (!c) return null;
    const next = { ...stripComputed(c), ...patch };
    for (const [k, v] of Object.entries(next)) if (v === undefined || v === null) delete next[k];
    return ed().apply(label, [{ op: 'chart', sheet: S(), id: c.id, chart: next }]);
  };
  const seriesOptions = (c) => { const n = Math.max((c.series ?? []).length, (c.seriesOptions ?? []).length); return Array.from({ length: n }, (_, i) => ({ ...(c.seriesOptions?.[i] ?? {}) })); };
  const cleanSeries = (list) => { const out = list.map((o) => tidy(o)); while (out.length && !Object.keys(out[out.length - 1]).length) out.pop(); return out.length ? out : undefined; };
  const seriesPick = (c, attr) => `<select ${attr}>${opt('all', t('sheet.chx.allSeries'), 'all')}${seriesNames(c).map((n, i) => opt(String(i), n, '')).join('')}</select>`;
  const appliesTo = (box, attr, n) => { const v = box.querySelector(`[${attr}]`).value; return v === 'all' ? Array.from({ length: n }, (_, i) => i) : [Number(v)]; };

  // ───────────────────────── dialogs

  async function seriesDialog() {
    const c = chartOf();
    if (!c) return;
    const list = seriesOptions(c);
    const names = seriesNames(c);
    if (!names.length) { app.notify('info', t('sheet.chx.noSeries')); return; }
    const body = `<div class="chx-series"><div class="chx-series-head"><span>${escapeHtml(t('sheet.chx.series'))}</span><span>${escapeHtml(t('sheet.chx.seriesType'))}</span><span>${escapeHtml(t('sheet.chx.secondary'))}</span><span>${escapeHtml(t('sheet.chx.color'))}</span><span>${escapeHtml(t('sheet.chx.marker'))}</span><span>${escapeHtml(t('sheet.chx.smooth'))}</span></div>${names.map((n, i) => {
      const o = list[i] ?? {};
      return `<div class="chx-series-row" data-chx-ser="${i}"><span class="chx-series-name" title="${escapeHtml(n)}">${escapeHtml(n)}</span>
        <select data-chx-s="type">${SERIES_TYPES.map((k) => opt(k, t(`sheet.chx.type.${k}`), o.type || 'auto')).join('')}</select>
        ${sw('data-chx-s="secondary"', o.secondary)}
        <input type="color" data-chx-s="color" value="${/^#[0-9a-f]{6}$/i.test(o.color ?? '') ? o.color : (c.colors?.[i] ?? ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47'][i % 6])}" data-set="${o.color ? '1' : ''}"/>
        <select data-chx-s="marker">${[['auto', t('sheet.chx.auto')], ['on', t('sheet.chx.on')], ['off', t('sheet.chx.off')]].map(([k, l]) => opt(k, l, o.marker === true ? 'on' : o.marker === false ? 'off' : 'auto')).join('')}</select>
        ${sw('data-chx-s="smooth"', o.smooth)}</div>`;
    }).join('')}</div><p class="insp-note muted">${escapeHtml(t('sheet.chx.seriesNote'))}</p>`;
    const v = await bodyDialog({
      title: t('sheet.chx.seriesOptions'), glyph: 'shChxSeries', width: 620, body,
      onMount: (box) => box.addEventListener('input', (ev) => { if (ev.target.matches('[data-chx-s="color"]')) ev.target.dataset.set = '1'; }),
      read: (box) => [...box.querySelectorAll('[data-chx-ser]')].map((r) => {
        const g = (k) => r.querySelector(`[data-chx-s="${k}"]`);
        const m = g('marker').value;
        return { type: g('type').value === 'auto' ? undefined : g('type').value, secondary: g('secondary').checked || undefined, color: g('color').dataset.set ? g('color').value : undefined, marker: m === 'on' ? true : m === 'off' ? false : undefined, smooth: g('smooth').checked || undefined };
      }),
    });
    if (!v) return;
    const next = seriesOptions(c).map((o, i) => { const x = { ...o, ...v[i] }; for (const k of ['type', 'secondary', 'color', 'marker', 'smooth']) if (v[i] && v[i][k] === undefined) delete x[k]; return x; });
    // A combo of series types on a basic kind becomes a combo chart.
    const mixed = v.some((o) => o.type) || v.some((o) => o.secondary);
    const kind = c.type ?? 'column';
    const keep = ['column', 'columnStacked', 'line', 'lineMarkers', 'area', 'areaStacked', 'combo', 'bar', 'barStacked', 'scatter'].includes(kind);
    const toCombo = mixed && keep && !['combo', 'scatter'].includes(kind);
    // Series left "as the chart" keep drawing as the old kind did.
    if (toCombo) { const base = kind.startsWith('line') ? 'line' : kind.startsWith('area') ? 'area' : 'column'; next.forEach((o) => { if (!o.type) o.type = base; }); }
    await update('chartSeries', { seriesOptions: cleanSeries(next), type: toCombo ? 'combo' : kind });
  }

  async function trendlineDialog() {
    const c = chartOf();
    if (!c) return;
    const list = seriesOptions(c);
    const cur = list.find((o) => o.trendline)?.trendline ?? {};
    const v = await bodyDialog({
      title: t('sheet.chx.trendline'), glyph: 'shChxTrendline', width: 480,
      body: formRows([
        formRow('list', t('sheet.chx.series'), seriesPick(c, 'data-chx-t="series"')),
        formRow('shChxTrendline', t('sheet.chx.trendType'), `<select data-chx-t="type">${opt('', t('sheet.chx.none'), cur.type ?? 'linear')}${TRENDLINES.map((k) => opt(k, t(`sheet.chx.trend.${k}`), cur.type ?? 'linear')).join('')}</select>`),
        formRow('shChxPolynomial', t('sheet.chx.order'), numIn('data-chx-t="order"', cur.order ?? 2, 'min="2" max="6" step="1"')),
        formRow('shChxMovingAverage', t('sheet.chx.period'), numIn('data-chx-t="period"', cur.period ?? 2, 'min="2" max="255" step="1"')),
        formRow('pageNext', t('sheet.chx.forward'), numIn('data-chx-t="forward"', cur.forward ?? 0, 'min="0" step="1"')),
        formRow('pagePrev', t('sheet.chx.backward'), numIn('data-chx-t="backward"', cur.backward ?? 0, 'min="0" step="1"')),
        formRow('shFunction', t('sheet.chx.showEquation'), sw('data-chx-t="eq"', cur.showEquation)),
        formRow('shChxR2', t('sheet.chx.showR2'), sw('data-chx-t="r2"', cur.showR2)),
      ], 150),
      read: (box) => {
        const g = (k) => box.querySelector(`[data-chx-t="${k}"]`);
        return { at: appliesTo(box, 'data-chx-t="series"', list.length), trendline: g('type').value ? tidy({ type: g('type').value, order: g('type').value === 'polynomial' ? numOr(g('order').value) : undefined, period: g('type').value === 'movingAverage' ? numOr(g('period').value) : undefined, forward: numOr(g('forward').value) || undefined, backward: numOr(g('backward').value) || undefined, showEquation: g('eq').checked, showR2: g('r2').checked }) : null };
      },
    });
    if (!v) return;
    for (const i of v.at) { if (v.trendline) list[i].trendline = v.trendline; else delete list[i].trendline; }
    await update('chartTrendline', { seriesOptions: cleanSeries(list) });
  }

  async function errorBarsDialog() {
    const c = chartOf();
    if (!c) return;
    const list = seriesOptions(c);
    const cur = list.find((o) => o.errorBars)?.errorBars ?? {};
    const v = await bodyDialog({
      title: t('sheet.chx.errorBars'), glyph: 'shChxErrorBars', width: 480,
      body: formRows([
        formRow('list', t('sheet.chx.series'), seriesPick(c, 'data-chx-e="series"')),
        formRow('shChxErrorBars', t('sheet.chx.errType'), `<select data-chx-e="type">${opt('', t('sheet.chx.none'), cur.type ?? 'fixed')}${ERROR_BARS.map((k) => opt(k, t(`sheet.chx.err.${k}`), cur.type ?? 'fixed')).join('')}</select>`),
        formRow('shNumber', t('sheet.chx.errValue'), numIn('data-chx-e="value"', cur.value ?? 1, 'step="any"')),
        formRow('table', t('sheet.chx.errPlus'), textIn('data-chx-e="plus"', cur.plus, 'D2:D9')),
        formRow('table', t('sheet.chx.errMinus'), textIn('data-chx-e="minus"', cur.minus, 'E2:E9')),
        formRow('shChxErrorBars', t('sheet.chx.direction'), `<select data-chx-e="direction">${['both', 'plus', 'minus'].map((k) => opt(k, t(`sheet.chx.dir.${k}`), cur.direction ?? 'both')).join('')}</select>`),
      ], 150),
      read: (box) => {
        const g = (k) => box.querySelector(`[data-chx-e="${k}"]`);
        const type = g('type').value;
        return { at: appliesTo(box, 'data-chx-e="series"', list.length), bars: type ? tidy({ type, value: type === 'custom' || type === 'stdErr' ? undefined : numOr(g('value').value), plus: type === 'custom' ? g('plus').value.trim() : undefined, minus: type === 'custom' ? g('minus').value.trim() : undefined, direction: g('direction').value === 'both' ? undefined : g('direction').value }) : null };
      },
    });
    if (!v) return;
    for (const i of v.at) { if (v.bars) list[i].errorBars = v.bars; else delete list[i].errorBars; }
    await update('chartErrorBars', { seriesOptions: cleanSeries(list) });
  }

  async function dataLabelsDialog() {
    const c = chartOf();
    if (!c) return;
    const cur = c.dataLabels && typeof c.dataLabels === 'object' ? c.dataLabels : c.dataLabels ? { value: true } : {};
    const v = await bodyDialog({
      title: t('sheet.chx.dataLabels'), glyph: 'shChxDataLabels', width: 460,
      body: formRows([
        formRow('shChxDataLabels', t('sheet.chx.showLabels'), sw('data-chx-l="on"', Boolean(c.dataLabels))),
        formRow('shNumber', t('sheet.chx.lblValue'), sw('data-chx-l="value"', cur.value ?? true)),
        formRow('list', t('sheet.chx.lblCategory'), sw('data-chx-l="category"', cur.category)),
        formRow('textTool', t('sheet.chx.lblSeries'), sw('data-chx-l="series"', cur.series)),
        formRow('percent', t('sheet.chx.lblPercent'), sw('data-chx-l="percent"', cur.percent)),
        formRow('position', t('sheet.chx.lblPosition'), `<select data-chx-l="position">${LABEL_POS.map((k) => opt(k, t(`sheet.chx.pos.${k}`), cur.position ?? 'auto')).join('')}</select>`),
        formRow('shNumGeneral', t('sheet.chx.numFmt'), textIn('data-chx-l="numFmt"', cur.numFmt, '#,##0.0')),
      ], 150),
      read: (box) => {
        const g = (k) => box.querySelector(`[data-chx-l="${k}"]`);
        if (!g('on').checked) return { labels: null };
        return { labels: { value: g('value').checked, ...tidy({ category: g('category').checked, series: g('series').checked, percent: g('percent').checked, position: g('position').value === 'auto' ? '' : g('position').value, numFmt: g('numFmt').value.trim() }) } };
      },
    });
    if (v) await update('chartDataLabels', { dataLabels: v.labels ?? undefined });
  }

  async function axesDialog() {
    const c = chartOf();
    if (!c) return;
    const a = c.axes ?? {};
    const axisRows = (key, o, full) => [
      formRow('shMin', t('sheet.chx.min'), numIn(`data-chx-a="${key}.min"`, o.min, 'step="any"')),
      formRow('shMax', t('sheet.chx.max'), numIn(`data-chx-a="${key}.max"`, o.max, 'step="any"')),
      ...(full ? [formRow('shChxMajorUnit', t('sheet.chx.major'), numIn(`data-chx-a="${key}.major"`, o.major, 'step="any" min="0"')), formRow('shChxLogScale', t('sheet.chx.logBase'), numIn(`data-chx-a="${key}.log"`, o.log === true ? 10 : o.log, 'step="1" min="0"'))] : []),
      formRow('shNumGeneral', t('sheet.chx.numFmt'), textIn(`data-chx-a="${key}.numFmt"`, o.numFmt, '0.0')),
      formRow('textTool', t('sheet.chx.axisTitle'), textIn(`data-chx-a="${key}.title"`, o.title)),
      formRow('shChxReverse', t('sheet.chx.reverse'), sw(`data-chx-a="${key}.reverse"`, o.reverse)),
      formRow('tableBorders', t('sheet.chx.gridlines'), sw(`data-chx-a="${key}.gridlines"`, o.gridlines ?? key === 'value')),
    ];
    const v = await bodyDialog({
      title: t('sheet.chx.axes'), glyph: 'shChxAxes', width: 520,
      body: `<div class="chx-axes"><h4>${escapeHtml(t('sheet.chx.valueAxis'))}</h4>${formRows(axisRows('value', a.value ?? {}, true), 150)}
        <h4>${escapeHtml(t('sheet.chx.categoryAxis'))}</h4>${formRows(axisRows('category', a.category ?? {}, c.type === 'scatter' || c.type === 'bubble'), 150)}
        <h4>${escapeHtml(t('sheet.chx.secondaryAxis'))}</h4>${formRows(axisRows('secondary', a.secondary ?? {}, true), 150)}</div>`,
      read: (box) => {
        const out = { value: {}, category: {}, secondary: {} };
        box.querySelectorAll('[data-chx-a]').forEach((el) => {
          const [ax, k] = el.dataset.chxA.split('.');
          if (el.type === 'checkbox') { if (k === 'gridlines') { if (el.checked !== (ax === 'value')) out[ax][k] = el.checked; } else if (el.checked) out[ax][k] = true; } else if (el.type === 'number') { const n = numOr(el.value); if (n !== undefined && !(k === 'log' && n < 2) && !(k === 'major' && n <= 0)) out[ax][k] = n; } else if (el.value.trim()) out[ax][k] = el.value.trim();
        });
        for (const k of Object.keys(out)) if (!Object.keys(out[k]).length) delete out[k];
        return out;
      },
    });
    if (v) await update('chartAxes', { axes: Object.keys(v).length ? v : undefined });
  }

  async function optionsDialog() {
    const c = chartOf();
    if (!c) return;
    const kind = c.type ?? 'column';
    const bn = c.binning ?? {}; const bx = c.box ?? {};
    const rows = [
      formRow('list', t('sheet.chartLegend'), `<select data-chx-o="legend">${LEGENDS.map((id) => opt(id, t(`chart.legend.${id}`), c.legend ?? 'right')).join('')}</select>`),
      formRow('fillColor', t('sheet.chx.chartFill'), `<input type="color" data-chx-o="fill" value="${c.fill ?? '#ffffff'}"/>${sw('data-chx-o="fillOn"', Boolean(c.fill))}`),
      formRow('fillColor', t('sheet.chx.plotFill'), `<input type="color" data-chx-o="plotFill" value="${c.plotFill ?? '#ffffff'}"/>${sw('data-chx-o="plotFillOn"', Boolean(c.plotFill))}`),
    ];
    if (kind === 'histogram' || kind === 'pareto') {
      rows.push(
        formRow('shChxHistogram', t('sheet.chx.bins'), `<select data-chx-o="binMode">${['auto', 'width', 'count'].map((k) => opt(k, t(`sheet.chx.bin.${k}`), bn.mode ?? 'auto')).join('')}</select>`),
        formRow('resetSize', t('sheet.chx.binWidth'), numIn('data-chx-o="binWidth"', bn.width, 'step="any" min="0"')),
        formRow('shCount', t('sheet.chx.binCount'), numIn('data-chx-o="binCount"', bn.count, 'step="1" min="1"')),
        formRow('shMax', t('sheet.chx.overflow'), numIn('data-chx-o="overflow"', bn.overflow, 'step="any"')),
        formRow('shMin', t('sheet.chx.underflow'), numIn('data-chx-o="underflow"', bn.underflow, 'step="any"')),
      );
    }
    if (kind === 'boxWhisker') {
      rows.push(
        formRow('shChxBoxWhisker', t('sheet.chx.quartiles'), `<select data-chx-o="quartiles">${['inclusive', 'exclusive'].map((k) => opt(k, t(`sheet.chx.q.${k}`), bx.quartiles ?? 'inclusive')).join('')}</select>`),
        formRow('shAverage', t('sheet.chx.meanMarkers'), sw('data-chx-o="mean"', bx.mean !== false)),
        formRow('shChxScatterDot', t('sheet.chx.outliers'), sw('data-chx-o="outliers"', bx.outliers !== false)),
      );
    }
    if (kind === 'waterfall') rows.push(formRow('shSum', t('sheet.chx.totals'), textIn('data-chx-o="totals"', (c.totals ?? []).map((i) => i + 1).join(', '), '1, 5')));
    const v = await bodyDialog({
      title: t('sheet.chx.options'), glyph: 'shChxOptions', width: 480, body: formRows(rows, 160),
      read: (box) => {
        const g = (k) => box.querySelector(`[data-chx-o="${k}"]`);
        const out = { legend: g('legend').value, fill: g('fillOn').checked ? g('fill').value : undefined, plotFill: g('plotFillOn').checked ? g('plotFill').value : undefined };
        if (g('binMode')) out.binning = tidy({ mode: g('binMode').value === 'auto' ? '' : g('binMode').value, width: numOr(g('binWidth').value), count: numOr(g('binCount').value), overflow: numOr(g('overflow').value), underflow: numOr(g('underflow').value) });
        if (g('quartiles')) out.box = { quartiles: g('quartiles').value, mean: g('mean').checked, outliers: g('outliers').checked };
        if (g('totals')) out.totals = g('totals').value.split(/[,;\s]+/).map((s) => Number(s) - 1).filter((n) => Number.isInteger(n) && n >= 0);
        for (const k of ['binning', 'totals']) if (out[k] && !Object.keys(out[k]).length) out[k] = undefined;
        return out;
      },
    });
    if (v) await update('chartOptions', v);
  }

  async function pivotChart() {
    const e = ed();
    const p = pivotAt?.();
    if (!p) { app.notify('info', t('sheet.chx.notInPivot')); return; }
    const rg = p.range ?? { r1: p.r, c1: p.c, r2: p.r, c2: p.c };
    const g = e.geo;
    const x = Math.round((g.x(rg.c2 + 1) + 16) / e.zoom);
    const y = Math.round(g.y(rg.r1) / e.zoom);
    const id = `c${Date.now().toString(36)}`;
    await e.apply('pivotChart', [{ op: 'chart', sheet: S(), id, chart: { id, type: 'column', title: p.name ?? '', pivot: p.id, legend: 'right', headers: true, x, y, w: 480, h: 290 } }]);
    e.selectObject({ kind: 'chart', id });
  }

  const commands = {
    'sh.pivotChart': C('sheet.chx.pivotChart', 'shChxPivotChart', () => pivotChart(), { enabled: () => has() && Boolean(pivotAt?.()) }),
    'sh.chartSeries': C('sheet.chx.seriesOptions', 'shChxSeries', () => seriesDialog(), { enabled: () => has() && isChart() }),
    'sh.chartTrendline': C('sheet.chx.trendline', 'shChxTrendline', () => trendlineDialog(), { enabled: () => has() && isChart() }),
    'sh.chartErrorBars': C('sheet.chx.errorBars', 'shChxErrorBars', () => errorBarsDialog(), { enabled: () => has() && isChart() }),
    'sh.chartDataLabels': C('sheet.chx.dataLabels', 'shChxDataLabels', () => dataLabelsDialog(), { enabled: () => has() && isChart(), checked: () => has() && Boolean(chartOf()?.dataLabels) }),
    'sh.chartAxes': C('sheet.chx.axes', 'shChxAxes', () => axesDialog(), { enabled: () => has() && isChart() }),
    'sh.chartOptions': C('sheet.chx.options', 'shChxOptions', () => optionsDialog(), { enabled: () => has() && isChart() }),
  };
  const OPTION_COMMANDS = ['sh.chartSeries', 'sh.chartTrendline', 'sh.chartErrorBars', 'sh.chartDataLabels', 'sh.chartAxes', 'sh.chartOptions'];

  /** The context menu items of a selected chart. */
  function objectMenuItems(e) {
    const obj = e.selectedObject;
    if (obj?.kind !== 'chart') return [];
    const setKind = (k) => { const c = e.sheet.charts.find((x) => x.id === obj.id); if (c) e.apply('chart', [{ op: 'chart', sheet: S(), id: obj.id, chart: { ...stripComputed(c), type: k } }]); };
    return [
      ...app.menuItems(['sh.editChart']),
      { label: t('sheet.chartType'), icon: 'chartIcon', items: SHEET_CHART_KINDS.map((k) => ({ label: chxKindLabel(k), icon: chxIconOf(k), run: () => setKind(k) })) },
      { label: t('sheet.chx.elements'), icon: 'shChxOptions', items: app.menuItems(OPTION_COMMANDS) },
      'sep',
    ];
  }

  /** The kind gallery of the chart dialog. */
  const kindButtons = () => SHEET_CHART_KINDS.map((k) => ({ k, label: chxKindLabel(k), glyph: chxIconOf(k) }));

  /** The chart section of the object panel: kind select and the chart's elements. */
  function panelRows(chart) {
    const o = seriesOptions(chart);
    const trend = o.find((x) => x.trendline)?.trendline?.type ?? '';
    const err = o.find((x) => x.errorBars)?.errorBars?.type ?? '';
    return {
      kindRow: row('chartIcon', t('sheet.chartType'), select('chartType', chart.type ?? 'column', SHEET_CHART_KINDS.map((k) => [k, chxKindLabel(k), chxIconOf(k)]), chxIconOf(chart.type ?? 'column'))),
      section: section('shChxOptions', t('sheet.chx.elements'), [
        row('shChxDataLabels', t('sheet.chx.dataLabels'), toggle('chxLabels', Boolean(chart.dataLabels))),
        row('shChxTrendline', t('sheet.chx.trendline'), select('chxTrend', trend, [['', t('sheet.chx.none')], ...TRENDLINES.map((k) => [k, t(`sheet.chx.trend.${k}`)])])),
        row('shChxErrorBars', t('sheet.chx.errorBars'), select('chxErr', err, [['', t('sheet.chx.none')], ...ERROR_BARS.filter((k) => k !== 'custom').map((k) => [k, t(`sheet.chx.err.${k}`)])])),
        row('shChxSmooth', t('sheet.chx.smooth'), toggle('chxSmooth', o.some((x) => x.smooth))),
        row('tableBorders', t('sheet.chx.gridlines'), toggle('chxGrid', chart.axes?.value?.gridlines !== false)),
        row('fillColor', t('sheet.chx.chartFill'), color('chxFill', chart.fill ?? '', '#ffffff')),
        row('fillColor', t('sheet.chx.plotFill'), color('chxPlotFill', chart.plotFill ?? '', '#ffffff')),
        buttons(OPTION_COMMANDS.map((id) => [id, commands[id].icon, t(commands[id].label)])),
      ].join('')),
    };
  }

  /** Panel fields with the chx prefix; true when handled. */
  function onField(key, value, el) {
    if (!key.startsWith('chx')) return false;
    const c = chartOf();
    if (!c) return true;
    const list = seriesOptions(c);
    const all = (f) => { list.forEach(f); return cleanSeries(list); };
    switch (key) {
      case 'chxLabels': update('chartDataLabels', { dataLabels: el.checked ? { value: true } : undefined }); break;
      case 'chxTrend': update('chartTrendline', { seriesOptions: all((o) => { if (value) o.trendline = { ...(o.trendline ?? {}), type: value }; else delete o.trendline; }) }); break;
      case 'chxErr': update('chartErrorBars', { seriesOptions: all((o) => { if (value) o.errorBars = { type: value, value: value === 'percent' ? 5 : 1 }; else delete o.errorBars; }) }); break;
      case 'chxSmooth': update('chartSeries', { seriesOptions: all((o) => { if (el.checked) o.smooth = true; else delete o.smooth; }) }); break;
      case 'chxGrid': { const axes = { ...(c.axes ?? {}), value: { ...(c.axes?.value ?? {}) } }; if (el.checked) delete axes.value.gridlines; else axes.value.gridlines = false; if (!Object.keys(axes.value).length) delete axes.value; update('chartAxes', { axes: Object.keys(axes).length ? axes : undefined }); break; }
      case 'chxFill': update('chartOptions', { fill: value }); break;
      case 'chxPlotFill': update('chartOptions', { plotFill: value }); break;
      default: break;
    }
    return true;
  }

  /** Panel actions (clearing a fill); true when handled. */
  function onAct(kind, arg) {
    if (kind === 'clear' && (arg === 'chxFill' || arg === 'chxPlotFill')) { update('chartOptions', { [arg === 'chxFill' ? 'fill' : 'plotFill']: undefined }); return true; }
    return false;
  }

  return { commands, objectMenuItems, kindButtons, panelRows, onField, onAct };
}
