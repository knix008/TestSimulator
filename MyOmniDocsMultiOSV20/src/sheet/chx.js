// Charts beyond the basic kinds: the kind gallery, per-series options (type, secondary axis, colour, markers,
// smoothing), trendlines, error bars, data labels, axis options, fills and kind options (bins, quartiles, totals),
// and pivot charts. The options live on the chart as extra keys (the core keeps them as they are);
// src/office/chartx.js draws them and crates/sheetcore/src/chartx.rs computes what they need from the cells.

import { LINE_DASHES } from '../office/chartx.js';
import { stripComputed } from './sheeteditor.js';
import { CHART_KINDS, CHART_COLORS } from '../office/chart.js';
import { SURFACE_VIEW } from '../office/surface.js';
import { SHEET_CHART_KINDS, TRENDLINES, ERROR_BARS, KINDS_3D } from '../office/chartx.js';
import { CHART_STYLES, QUICK_LAYOUTS, stylePatch, layoutPatch, chartLook, view3dOf } from '../office/chartplus.js';
import { chartSvg } from '../office/chart.js';
import { writeData } from '../editor/clipboard.js';
import * as native from '../platform/native.js';
import { section, row, select, toggle, color, buttons } from '../office/panel.js';
import { bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { escapeHtml } from '../ui/dom.js';
import { showMenu } from '../ui/menu.js';
import { parseRange } from './refs.js';
import { chartSheetName, chartSheetOps, isChartSheet, namedRefs } from './chartsheet.js';
import { icon } from '../icons.js';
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

/** Colours that go together. */
export const PALETTES = {
  blue: ['#1f4e79', '#2e75b6', '#5b9bd5', '#9dc3e6', '#bdd7ee', '#deebf7'], green: ['#385723', '#548235', '#70ad47', '#a9d18e', '#c5e0b4', '#e2f0d9'],
  orange: ['#843c0c', '#c55a11', '#ed7d31', '#f4b183', '#f8cbad', '#fbe5d6'], gray: ['#262626', '#595959', '#7f7f7f', '#a6a6a6', '#bfbfbf', '#d9d9d9'],
  vivid: ['#e63946', '#f4a261', '#2a9d8f', '#264653', '#e9c46a', '#8338ec'], soft: ['#8dd3c7', '#fdb462', '#bebada', '#fb8072', '#80b1d3', '#b3de69'],
  // Told apart also by those who see colours differently.
  safe: ['#0072b2', '#e69f00', '#009e73', '#cc79a7', '#56b4e9', '#d55e00', '#f0e442', '#000000'],
};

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
  // (The slides have these dialogs too, with their own way to the chart.)
  const id = (name) => `${ctx.prefix ?? 'sh.'}${name}`;
  const chartOf = ctx.chartOf ?? (() => { const o = has() ? ed().selectedObject : null; return o?.kind === 'chart' ? (ed().sheet.charts ?? []).find((c) => c.id === o.id) ?? null : null; });
  const isChart = () => Boolean(chartOf());
  const seriesNames = (c) => (c?.series ?? []).map((s, i) => s.name || t('sheet.chx.seriesN', { n: i + 1 }));
  /** Applies a change to the selected chart (keys set to undefined go away). */
  const update = ctx.update ?? ((label, patch) => {
    const c = chartOf();
    if (!c) return null;
    const next = { ...stripComputed(c), ...patch };
    for (const [k, v] of Object.entries(next)) if (v === undefined || v === null) delete next[k];
    return ed().apply(label, [{ op: 'chart', sheet: S(), id: c.id, chart: next }]);
  });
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
        formRow('table', t('sheet.chx.errPlus'), textIn('data-chx-e="plus"', cur.plus, ctx.errorHint ?? 'D2:D9')),
        formRow('table', t('sheet.chx.errMinus'), textIn('data-chx-e="minus"', cur.minus, ctx.errorHint ?? 'E2:E9')),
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
    const op = c.ofPie ?? {}; const mp = c.map ?? {};
    if (kind === 'pieOfPie' || kind === 'barOfPie') {
      rows.push(
        formRow('shChxPieOfPie', t('sheet.chx.splitBy'), `<select data-chx-o="split">${['pos', 'val', 'percent'].map((k) => opt(k, t(`sheet.chx.split.${k}`), op.split ?? 'pos')).join('')}</select>`),
        formRow('shCount', t('sheet.chx.splitValue'), numIn('data-chx-o="splitValue"', op.value, 'step="any" min="0"')),
        formRow('resetSize', t('sheet.chx.secondSize'), numIn('data-chx-o="second"', op.second ?? 75, 'min="5" max="200" step="5"')),
        formRow('shChxBarOfPie', t('sheet.chx.gapWidth'), numIn('data-chx-o="ofGap"', op.gap ?? 100, 'min="0" max="500" step="10"')),
      );
    }
    if (kind === 'filledMap') {
      rows.push(
        formRow('shChxFilledMap', t('sheet.chx.mapArea'), `<select data-chx-o="mapArea">${['auto', 'world', 'korea'].map((k) => opt(k, t(`sheet.chx.map.${k}`), mp.area ?? 'auto')).join('')}</select>`),
        formRow('zoomIn', t('sheet.chx.mapExtent'), `<select data-chx-o="mapExtent">${['auto', 'data', 'all'].map((k) => opt(k, t(`sheet.chx.extent.${k}`), mp.extent ?? 'auto')).join('')}</select>`),
        formRow('fillColor', t('sheet.chx.mapLow'), `<input type="color" data-chx-o="mapLow" value="${mp.low ?? '#deebf7'}"/>`),
        formRow('fillColor', t('sheet.chx.mapHigh'), `<input type="color" data-chx-o="mapHigh" value="${mp.high ?? '#1f4e79'}"/>`),
      );
    }
    const columns = /^(column|bar|combo)/.test(kind); const lines = /^(line|area|combo)/.test(kind);
    const turns = kind === 'surface' || kind === 'surfaceWire';
    if (turns) rows.push(...['rotX', 'rotY'].map((k) => formRow(k === 'rotX' ? 'shChxSurface' : 'rotateRight', t(`sheet.chx.${k}`), numIn(`data-chx-o="${k}"`, c.view3d?.[k] ?? SURFACE_VIEW[k], k === 'rotX' ? 'min="0" max="90" step="5"' : 'min="-180" max="360" step="10"'))));
    if (columns || lines) rows.push(formRow('table', t('sheet.chx.dataTable'), sw('data-chx-o="dataTable"', c.dataTable)));
    if (/^(column|bar|pie)/.test(kind)) rows.push(formRow('shChxDepth', t('sheet.chx.depth'), sw('data-chx-o="depth"', c.depth)));
    if (columns) rows.push(formRow('resetSize', t('sheet.chx.gapWidth'), numIn('data-chx-o="gapWidth"', c.gapWidth, 'min="0" max="500" step="10" placeholder="%"')), formRow('shChxColumnStacked', t('sheet.chx.overlap'), numIn('data-chx-o="overlap"', c.overlap, 'min="-100" max="100" step="10" placeholder="%"')));
    if (lines) rows.push(...['dropLines', 'hiLowLines', 'upDownBars'].map((k) => formRow('lineWeight', t(`sheet.chx.${k}`), sw(`data-chx-o="${k}"`, c[k]))));
    const v = await bodyDialog({
      title: t('sheet.chx.options'), glyph: 'shChxOptions', width: 480, body: formRows(rows, 160),
      read: (box) => {
        const g = (k) => box.querySelector(`[data-chx-o="${k}"]`);
        const out = { legend: g('legend').value, fill: g('fillOn').checked ? g('fill').value : undefined, plotFill: g('plotFillOn').checked ? g('plotFill').value : undefined };
        for (const k of ['dataTable', 'depth', 'dropLines', 'hiLowLines', 'upDownBars']) if (g(k)) out[k] = g(k).checked || undefined;
        for (const k of ['gapWidth', 'overlap']) if (g(k)) out[k] = numOr(g(k).value);
        if (g('binMode')) out.binning = tidy({ mode: g('binMode').value === 'auto' ? '' : g('binMode').value, width: numOr(g('binWidth').value), count: numOr(g('binCount').value), overflow: numOr(g('overflow').value), underflow: numOr(g('underflow').value) });
        if (turns) out.view3d = { rotX: numOr(g('rotX').value) ?? SURFACE_VIEW.rotX, rotY: numOr(g('rotY').value) ?? SURFACE_VIEW.rotY };
        if (g('quartiles')) out.box = { quartiles: g('quartiles').value, mean: g('mean').checked, outliers: g('outliers').checked };
        if (g('split')) out.ofPie = tidy({ split: g('split').value, value: numOr(g('splitValue').value), second: numOr(g('second').value), gap: numOr(g('ofGap').value) });
        if (g('mapArea')) out.map = tidy({ area: g('mapArea').value === 'auto' ? '' : g('mapArea').value, extent: g('mapExtent').value === 'auto' ? '' : g('mapExtent').value, low: g('mapLow').value, high: g('mapHigh').value });
        for (const k of ['ofPie', 'map']) if (out[k] && !Object.keys(out[k]).length) out[k] = undefined;
        if (g('totals')) out.totals = g('totals').value.split(/[,;\s]+/).map((s) => Number(s) - 1).filter((n) => Number.isInteger(n) && n >= 0);
        for (const k of ['binning', 'totals']) if (out[k] && !Object.keys(out[k]).length) out[k] = undefined;
        return out;
      },
    });
    if (v) await update('chartOptions', v);
  }

  /** The line of a series and the colours of single points. */
  async function pointsDialog() {
    const c = chartOf();
    const names = seriesNames(c);
    if (!names.length) { app.notify('info', t('sheet.chx.noSeries')); return; }
    const list = seriesOptions(c).map((o) => ({ ...o, points: { ...(o.points ?? {}) } }));
    let now = 0;
    const count = Math.min(200, Math.max(0, ...(c.series ?? []).map((s) => s.values?.length ?? 0)));
    const pie = /^(pie|doughnut)/.test(c.type ?? '');
    const usual = (i) => list[now].color || c.colors?.[pie ? i : now] || CHART_COLORS[(pie ? i : now) % CHART_COLORS.length];
    const pointRows = () => Array.from({ length: count }, (_, i) => `<label class="check-row"><input type="checkbox" data-chx-p="on" data-i="${i}" ${list[now].points[i] ? 'checked' : ''}/><span>${escapeHtml(String(c.categories?.[i] ?? '') || String(i + 1))}</span><input type="color" data-chx-p="color" data-i="${i}" value="${list[now].points[i] ?? usual(i)}" aria-label="${escapeHtml(t('sheet.chx.pointColor'))}"/></label>`).join('');
    const v = await bodyDialog({
      title: t('sheet.chx.pointsTitle'), glyph: 'shChxPoints', width: 480,
      body: `${formRows([
        formRow('list', t('sheet.chx.series'), `<select data-chx-p="series">${names.map((n, i) => opt(String(i), n, '0')).join('')}</select>`),
        formRow('lineWeight', t('sheet.chx.lineWidth'), numIn('data-chx-p="width"', list[0].width, 'min="0.5" max="20" step="0.5" placeholder="2.4"')),
        formRow('lineStyle', t('sheet.chx.lineDash'), `<select data-chx-p="dash">${LINE_DASHES.map((k) => opt(k, t(`sheet.chx.dash.${k}`), list[0].dash ?? 'solid')).join('')}</select>`),
      ], 150)}<h4 class="dialog-section">${escapeHtml(t('sheet.chx.pointColors'))}</h4><div class="filter-values chx-points">${pointRows()}</div>`,
      onMount: (box) => {
        const q = (k) => box.querySelector(`[data-chx-p="${k}"]`);
        const keep = () => {
          const w = numOr(q('width').value);
          if (w > 0) list[now].width = w; else delete list[now].width;
          if (q('dash').value === 'solid') delete list[now].dash; else list[now].dash = q('dash').value;
          box.querySelectorAll('[data-chx-p="on"]').forEach((el) => { if (el.checked) list[now].points[el.dataset.i] = box.querySelector(`[data-chx-p="color"][data-i="${el.dataset.i}"]`).value; else delete list[now].points[el.dataset.i]; });
        };
        box.addEventListener('input', (ev) => {
          if (ev.target.matches('[data-chx-p="color"]')) box.querySelector(`[data-chx-p="on"][data-i="${ev.target.dataset.i}"]`).checked = true;
          if (!ev.target.matches('[data-chx-p="series"]')) keep();
        });
        box.addEventListener('change', (ev) => {
          if (!ev.target.matches('[data-chx-p="series"]')) { keep(); return; }
          now = Number(ev.target.value);
          q('width').value = list[now].width ?? ''; q('dash').value = list[now].dash ?? 'solid';
          box.querySelector('.chx-points').innerHTML = pointRows();
        });
      },
      read: () => list,
    });
    if (v) await update('chartSeries', { seriesOptions: cleanSeries(v) });
  }

  /** The cells of each series: names, category labels and values, in any place of the book. */
  async function dataDialog() {
    const e = ed();
    const c = chartOf();
    const refs = await app.core('sheet.chartRefs', { id: e.id, sheet: S(), chart: c.id });
    const list = refs.map((o) => ({ name: o.nameRef ?? o.name ?? '', cats: o.cats ?? (o.catsList ?? []).join(', '), values: o.values ?? (o.valuesList ?? []).map((x) => x ?? '').join(', '), options: seriesOptions(c)[refs.indexOf(o)] ?? {}, color: c.colors?.[refs.indexOf(o)] }));
    const isRange = (text) => Boolean(parseRange(text.split('!').pop()));
    const btn = (what, i, glyph, label, off) => `<button type="button" class="icon-button" data-chx-d="${what}" data-i="${i}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${off ? 'disabled' : ''}>${icon(glyph)}</button>`;
    const rows = () => `<div class="chx-data-row chx-data-head"><span>${escapeHtml(t('sheet.chx.dataName'))}</span><span>${escapeHtml(t('sheet.chx.dataCats'))}</span><span>${escapeHtml(t('sheet.chx.dataValues'))}</span></div>${list.map((o, i) => `<div class="chx-data-row">${['name', 'cats', 'values'].map((k) => `<input type="text" data-chx-d="${k}" data-i="${i}" value="${escapeHtml(o[k])}" spellcheck="false" aria-label="${escapeHtml(t(`sheet.chx.data${k[0].toUpperCase()}${k.slice(1)}`))}"/>`).join('')}${btn('up', i, 'moveUp', t('sheet.chx.dataUp'), !i)}${btn('down', i, 'moveDown', t('sheet.chx.dataDown'), i === list.length - 1)}${btn('remove', i, 'trash', t('sheet.chx.dataRemove'), list.length < 2)}</div>`).join('')}`;
    const v = await bodyDialog({
      title: t('sheet.chx.dataTitle'), glyph: 'shChxData', width: 720,
      body: `<p class="muted">${escapeHtml(t('sheet.chx.dataHint'))}</p><div class="chx-data">${rows()}</div><div class="chx-data-add"><button type="button" class="button" data-chx-d="add">${icon('plus')}<span>${escapeHtml(t('sheet.chx.dataAdd'))}</span></button></div>`,
      onMount: (box) => {
        const redraw = () => { box.querySelector('.chx-data').innerHTML = rows(); };
        box.addEventListener('input', (ev) => { const { chxD, i } = ev.target.dataset; if (chxD && i !== undefined && chxD in list[i]) list[i][chxD] = ev.target.value; });
        box.addEventListener('click', (ev) => {
          const b = ev.target.closest('button[data-chx-d]');
          if (!b) return;
          const i = Number(b.dataset.i);
          if (b.dataset.chxD === 'add') list.push({ name: '', cats: list.at(-1)?.cats ?? '', values: '', options: {} });
          else if (b.dataset.chxD === 'remove') list.splice(i, 1);
          else { const j = i + (b.dataset.chxD === 'up' ? -1 : 1); [list[i], list[j]] = [list[j], list[i]]; }
          redraw();
        });
      },
      read: () => {
        const ok = list.every((o) => isRange(o.values) || (o.values.trim() && o.values.split(/[,;]/).every((x) => !x.trim() || Number.isFinite(Number(x)))));
        if (ok) return list;
        app.notify('warning', t('sheet.chx.dataBad'));
        return null;
      },
    });
    if (!v) return;
    const numbers = (text) => text.split(/[,;]/).map((x) => (x.trim() ? Number(x) : null));
    const seriesRefs = v.map((o) => ({
      ...(isRange(o.name) && /[$!:]|^[A-Z]{1,3}\d+$/.test(o.name) ? { nameRef: o.name.trim() } : o.name.trim() ? { name: o.name.trim() } : {}),
      ...(isRange(o.cats) ? { cats: o.cats.trim() } : o.cats.trim() ? { catsList: o.cats.split(',').map((x) => x.trim()) } : {}),
      ...(isRange(o.values) ? { values: o.values.trim() } : { valuesList: numbers(o.values) }),
    }));
    if (JSON.stringify(seriesRefs) === JSON.stringify(refs)) return;
    await update('chartData', { seriesRefs, seriesOptions: cleanSeries(v.map((o) => o.options)), ...(c.colors ? { colors: v.map((o, i) => o.color ?? c.colors[i] ?? CHART_COLORS[i % CHART_COLORS.length]) } : {}) });
  }

  /** Series from rows instead of columns, and back. */
  const swap = () => update('chartSwap', { seriesInRows: !chartOf().seriesInRows });

  /** The colours of the series: a palette, or the usual ones. */
  function colorsMenu(anchor) {
    const c = chartOf();
    const now = JSON.stringify(c.colors ?? null);
    showMenu([
      { label: t('sheet.chx.pal.usual'), icon: 'shChxColors', checked: c.colors ? undefined : true, run: () => update('chartColors', { colors: undefined }) }, 'sep',
      ...Object.entries(PALETTES).map(([name, colors]) => ({ label: t(`sheet.chx.pal.${name}`), swatches: colors, icon: 'shChxColors', checked: now === JSON.stringify(colors) ? true : undefined, run: () => update('chartColors', { colors }) })),
    ], anchor ?? app.anchor('sh.chartColors'));
  }

  /** Takes the chart to another sheet, or to a new one that it fills. */
  async function moveDialog() {
    const e = ed();
    const c = chartOf();
    const others = e.book.sheets.map((s, i) => [i, s]).filter(([i, s]) => i !== S() && !s.hidden && !isChartSheet(s));
    const v = await bodyDialog({
      title: t('sheet.chx.moveTitle'), glyph: 'shChxMove', width: 420,
      body: formRows([formRow('table', t('sheet.chx.moveTo'), `<select data-chx-m="to">${isChartSheet(e.sheet) ? '' : opt('own', t('sheet.chx.moveOwn'), 'own')}${opt('new', t('sheet.chx.moveNew'), '')}${others.map(([i, s]) => opt(String(i), s.name, '')).join('')}</select>`)], 130),
      read: (box) => ({ to: box.querySelector('[data-chx-m="to"]').value }),
    });
    if (!v) return;
    const from = S();
    // Everything that names cells says now which sheet they are on.
    const next = namedRefs({ ...stripComputed(c), id: `c${Date.now().toString(36)}` }, e.quotedSheet(e.sheet.name), (r) => Boolean(parseRange(r)));
    const at = ['own', 'new'].includes(v.to) ? e.book.sheets.length : Number(v.to);
    const there = v.to === 'own' ? chartSheetOps(at, chartSheetName(e.book, t('sheet.chx.sheetWord')), next)
      : [...(v.to === 'new' ? [{ op: 'addSheet', at }, { op: 'gridlines', sheet: at, show: false }] : []), { op: 'chart', sheet: at, id: next.id, chart: { ...next, ...(v.to === 'new' || isChartSheet(e.sheet) ? { x: 20, y: 20, w: 900, h: 520 } : {}) } }];
    // A chart sheet goes with its chart.
    const away = isChartSheet(e.sheet) ? { op: 'deleteSheet', sheet: from } : { op: 'chart', sheet: from, id: c.id, chart: null };
    if (!await e.apply('chartMove', [...there, away])) return;
    const home = away.op === 'deleteSheet' && at > from ? at - 1 : at;
    e.showSheet(home);
    e.selectObject({ kind: 'chart', id: next.id });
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

  // ───────────────────────── styles, layouts, 3-D, templates, pictures

  /** The chart as the renderer takes it, with a change. */
  const drawable = (c, patch = {}) => {
    const next = { ...c, ...patch };
    for (const [k, v] of Object.entries(patch)) if (v === undefined) delete next[k];
    return { ...next, kind: next.type ?? next.kind };
  };
  const preview = (c, patch, w = 168, h = 112) => chartSvg(drawable(c, patch), w, h, { background: '#ffffff', fontSize: 7 });

  /** A gallery of pictures to pick one from; resolves to the id picked or null. */
  async function gallery({ title, glyph, items, current, width = 640 }) {
    let chosen = current ?? items[0]?.id;
    return bodyDialog({
      title, glyph, width,
      body: `<div class="chx-gallery">${items.map((it) => `<button type="button" class="chx-gallery-item ${it.id === chosen ? 'active' : ''}" data-chx-g="${escapeHtml(String(it.id))}" title="${escapeHtml(it.label)}" aria-label="${escapeHtml(it.label)}">${it.svg}<span>${escapeHtml(it.label)}</span></button>`).join('')}</div>`,
      onMount: (box) => {
        box.addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-chx-g]');
          if (!b) return;
          chosen = b.dataset.chxG;
          box.querySelectorAll('[data-chx-g]').forEach((x) => x.classList.toggle('active', x === b));
        });
        box.addEventListener('dblclick', (ev) => { if (ev.target.closest('[data-chx-g]')) box.closest('.dialog')?.querySelector('[data-dialog-button="ok"]')?.click(); });
      },
      read: () => chosen,
    });
  }

  async function stylesDialog() {
    const c = chartOf();
    if (!c) return;
    const items = CHART_STYLES.map((st) => ({ id: String(st.id), label: t('sheet.chx.styleN', { n: st.id }), svg: preview(c, stylePatch(c, st.id)) }));
    const v = await gallery({ title: t('sheet.chx.styles'), glyph: 'shChxStyles', items, current: String(c.style ?? 1) });
    if (v) await update('chartStyle', stylePatch(chartOf(), Number(v)));
  }

  const layoutWords = () => ({ title: t('sheet.chx.chartTitleWord'), axisTitle: t('sheet.chx.axisTitleWord') });
  async function quickLayoutDialog() {
    const c = chartOf();
    if (!c) return;
    const items = QUICK_LAYOUTS.map((l) => ({ id: String(l.id), label: t('sheet.chx.layoutN', { n: l.id }), svg: preview(c, layoutPatch(c, l.id, layoutWords())) }));
    const v = await gallery({ title: t('sheet.chx.quickLayout'), glyph: 'shChxQuickLayout', items, current: String(c.layout ?? 1) });
    if (v) await update('chartLayout', layoutPatch(chartOf(), Number(v), layoutWords()));
  }

  const SHAPES = ['box', 'cylinder', 'cone', 'pyramid'];
  async function rotationDialog() {
    const c = chartOf();
    if (!c) return;
    const kind = c.type ?? c.kind ?? 'column';
    const is3d = KINDS_3D.includes(kind);
    const v3 = view3dOf({ ...c, kind });
    const rows = [
      formRow('shChx3D', t('sheet.chx.kind3d'), `<select data-chx-3="kind">${['column3D', 'bar3D', 'line3D', 'area3D', 'pie3D'].map((k) => opt(k, chxKindLabel(k), is3d ? kind : /^bar/.test(kind) ? 'bar3D' : /^line/.test(kind) ? 'line3D' : /^area/.test(kind) ? 'area3D' : /^(pie|doughnut)/.test(kind) ? 'pie3D' : 'column3D')).join('')}</select>`),
      formRow('shChxSurface', t('sheet.chx.rotX'), numIn('data-chx-3="rotX"', v3.rotX, 'min="-90" max="90" step="5"')),
      formRow('rotateRight', t('sheet.chx.rotY'), numIn('data-chx-3="rotY"', v3.rotY, 'min="0" max="359" step="10"')),
      formRow('zoomIn', t('sheet.chx.perspective'), numIn('data-chx-3="perspective"', c.view3d?.perspective ?? 30, 'min="0" max="120" step="5"')),
      formRow('shChxColumn3D', t('sheet.chx.rightAngle'), sw('data-chx-3="rightAngle"', v3.rightAngle)),
      formRow('resetSize', t('sheet.chx.depthPct'), numIn('data-chx-3="depth"', v3.depth, 'min="20" max="2000" step="10"')),
      formRow('shChxPie3D', t('sheet.chx.heightPct'), numIn('data-chx-3="height"', v3.height, 'min="5" max="500" step="5"')),
      formRow('shChxBar3D', t('sheet.chx.shape'), `<select data-chx-3="shape">${SHAPES.map((k) => opt(k, t(`sheet.chx.shape.${k}`), c.shape ?? 'box')).join('')}</select>`),
    ];
    const v = await bodyDialog({
      title: t('sheet.chx.rotation3d'), glyph: 'shChx3D', width: 560,
      body: `<div class="chx-rotation">${formRows(rows, 170)}<div class="chx-rotation-preview" data-chx-3p>${preview(c, { type: is3d ? kind : 'column3D' }, 220, 150)}</div></div>`,
      onMount: (box) => {
        const g = (k) => box.querySelector(`[data-chx-3="${k}"]`);
        const redraw = () => {
          const k = g('kind').value;
          box.querySelector('[data-chx-3p]').innerHTML = preview(c, { type: k, view3d: { rotX: numOr(g('rotX').value), rotY: numOr(g('rotY').value), perspective: numOr(g('perspective').value), rightAngle: g('rightAngle').checked, depth: numOr(g('depth').value), height: numOr(g('height').value) }, shape: g('shape').value }, 220, 150);
        };
        box.addEventListener('input', redraw);
        box.addEventListener('change', redraw);
        redraw();
      },
      read: (box) => {
        const g = (k) => box.querySelector(`[data-chx-3="${k}"]`);
        const k = g('kind').value;
        const view3d = tidy({ rotX: numOr(g('rotX').value), rotY: numOr(g('rotY').value), perspective: numOr(g('perspective').value), rightAngle: g('rightAngle').checked, depth: numOr(g('depth').value), height: numOr(g('height').value) });
        return { type: k, view3d: Object.keys(view3d).length ? view3d : undefined, shape: (k === 'column3D' || k === 'bar3D') && g('shape').value !== 'box' ? g('shape').value : undefined };
      },
    });
    if (v) await update('chart3d', v);
  }

  // Templates: kept on this computer (by name) and as .crtx files.
  const TEMPLATE_STORE = 'myomnidocs.chartTemplates';
  const storedTemplates = () => { try { return JSON.parse(globalThis.localStorage?.getItem(TEMPLATE_STORE) ?? '[]'); } catch { return []; } };
  const storeTemplates = (list) => { try { globalThis.localStorage?.setItem(TEMPLATE_STORE, JSON.stringify(list.slice(-40))); } catch { /* private mode */ } };
  const plainSeries = (c) => (c.series ?? []).map((s) => ({ name: String(s.name ?? ''), values: (s.values ?? []).map((v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null)) }));

  async function saveTemplate() {
    const c = chartOf();
    if (!c) return;
    const v = await bodyDialog({
      title: t('sheet.chx.saveTemplate'), glyph: 'shChxTemplateSave', width: 440,
      body: formRows([formRow('tag', t('sheet.chx.templateName'), textIn('data-chx-t="name"', c.title || t('sheet.chx.templateDefault')))], 130),
      read: (box) => { const name = box.querySelector('[data-chx-t="name"]').value.trim(); return name || null; },
    });
    if (!v) return;
    const look = chartLook(c);
    storeTemplates([...storedTemplates().filter((x) => x.name !== v), { name: v, look }]);
    const data = await app.core('sheet.chartTemplate', { look, title: c.title ?? '', categories: (c.categories ?? []).map(String), series: plainSeries(c) });
    await app.saveBytesAs(`${v.replace(/[\\/:*?"<>|]+/g, '_')}.crtx`, data, [{ name: t('sheet.chx.templateFile'), extensions: ['crtx'] }]);
    app.notify('success', t('sheet.chx.templateSaved', { name: v }));
  }

  /** The look a .crtx file gives. */
  const readTemplate = async (file) => (await app.core('sheet.readChartTemplate', { data: file.data })).look;

  async function applyTemplate() {
    const c = chartOf();
    if (!c) return;
    let list = storedTemplates();
    let picked = list.length ? 0 : -1;
    let fromFile = null;
    const draw = (box) => {
      box.querySelector('[data-chx-tl]').innerHTML = list.length || fromFile
        ? `${fromFile ? `<button type="button" class="chx-gallery-item ${picked === 'file' ? 'active' : ''}" data-chx-tp="file" title="${escapeHtml(fromFile.name)}">${preview(c, fromFile.look)}<span>${escapeHtml(fromFile.name)}</span></button>` : ''}${list.map((x, i) => `<span class="chx-gallery-cell"><button type="button" class="chx-gallery-item ${picked === i ? 'active' : ''}" data-chx-tp="${i}" title="${escapeHtml(x.name)}">${preview(c, x.look)}<span>${escapeHtml(x.name)}</span></button><button type="button" class="icon-button chx-gallery-remove" data-chx-tr="${i}" title="${escapeHtml(t('sheet.chx.templateRemove'))}" aria-label="${escapeHtml(t('sheet.chx.templateRemove'))}">${icon('trash')}</button></span>`).join('')}`
        : `<div class="insp-note muted">${escapeHtml(t('sheet.chx.noTemplates'))}</div>`;
    };
    const v = await bodyDialog({
      title: t('sheet.chx.applyTemplate'), glyph: 'shChxTemplateApply', width: 660,
      body: `<div class="chx-gallery" data-chx-tl></div><div class="chx-data-add"><button type="button" class="button" data-chx-tb>${icon('folderOpen')}<span>${escapeHtml(t('sheet.chx.templateBrowse'))}</span></button></div>`,
      onMount: (box) => {
        draw(box);
        box.addEventListener('click', async (ev) => {
          const pick = ev.target.closest('[data-chx-tp]');
          const rm = ev.target.closest('[data-chx-tr]');
          if (rm) { list.splice(Number(rm.dataset.chxTr), 1); storeTemplates(list); list = storedTemplates(); picked = list.length ? 0 : fromFile ? 'file' : -1; draw(box); return; }
          if (pick) { picked = pick.dataset.chxTp === 'file' ? 'file' : Number(pick.dataset.chxTp); draw(box); return; }
          if (ev.target.closest('[data-chx-tb]')) {
            const file = await app.chooseFile(['crtx']);
            if (!file) return;
            try { fromFile = { name: file.name.replace(/\.crtx$/i, ''), look: await readTemplate(file) }; picked = 'file'; draw(box); } catch (err) { app.notify('warning', t('sheet.chx.templateBad', { error: String(err?.message ?? err) })); }
          }
        });
      },
      read: () => (picked === 'file' ? fromFile?.look : list[picked]?.look) ?? null,
    });
    if (!v) return;
    const patch = { ...v };
    // What the template does not set goes back to the usual.
    for (const k of Object.keys(chartLook(c))) if (!(k in patch)) patch[k] = undefined;
    if (c.axes) {
      // Axis titles stay with the chart.
      const axes = JSON.parse(JSON.stringify(patch.axes ?? {}));
      for (const [k, o] of Object.entries(c.axes)) if (o?.title) axes[k] = { ...(axes[k] ?? {}), title: o.title };
      patch.axes = Object.keys(axes).length ? axes : undefined;
    }
    await update('chartTemplate', patch);
  }

  async function copyPicture() {
    const c = chartOf();
    if (!c) return;
    const v = await bodyDialog({
      title: t('sheet.chx.copyPicture'), glyph: 'shChxCopyPicture', width: 420,
      body: formRows([
        formRow('shChxCopyPicture', t('sheet.chx.pictureFormat'), `<select data-chx-p="format">${opt('png', t('sheet.chx.pictureBitmap'), 'png')}${opt('svg', t('sheet.chx.pictureVector'), 'png')}</select>`),
        formRow('zoomIn', t('sheet.chx.pictureScale'), `<select data-chx-p="scale">${['1', '2', '3'].map((k) => opt(k, `${k}×`, '2')).join('')}</select>`),
      ], 130),
      read: (box) => ({ format: box.querySelector('[data-chx-p="format"]').value, scale: Number(box.querySelector('[data-chx-p="scale"]').value) || 1 }),
    });
    if (!v) return;
    const w = Math.max(120, Math.round(c.w || 480)); const h = Math.max(80, Math.round(c.h || 300));
    const svg = chartSvg(drawable(c), w, h, { background: c.fill || '#ffffff' });
    const img = new Image();
    img.width = w * v.scale; img.height = h * v.scale;
    const sized = svg.replace(/width="[\d.]+" height="[\d.]+"/, `width="${w * v.scale}" height="${h * v.scale}"`);
    img.src = `data:image/svg+xml;base64,${native.toBase64(new TextEncoder().encode(sized))}`;
    await img.decode().catch(() => {});
    // A bitmap of it, so programs without the vector form paste it too.
    const canvas = document.createElement('canvas');
    canvas.width = w * v.scale; canvas.height = h * v.scale;
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = new Image();
    png.src = canvas.toDataURL('image/png');
    await png.decode().catch(() => {});
    const ok = await writeData({ html: `<img src="${png.src}" width="${w}" height="${h}" alt="${escapeHtml(c.title ?? '')}"/>`, text: c.title ?? '', img: png, svg: v.format === 'svg' ? sized : undefined });
    app.notify(ok ? 'success' : 'warning', t(ok ? 'sheet.chx.pictureCopied' : 'sheet.chx.pictureFailed'));
  }

  const commands = {
    [id('pivotChart')]: C('sheet.chx.pivotChart', 'shChxPivotChart', () => pivotChart(), { enabled: () => has() && Boolean(pivotAt?.()) }),
    [id('chartSeries')]: C('sheet.chx.seriesOptions', 'shChxSeries', () => seriesDialog(), { enabled: () => has() && isChart() }),
    [id('chartTrendline')]: C('sheet.chx.trendline', 'shChxTrendline', () => trendlineDialog(), { enabled: () => has() && isChart() }),
    [id('chartErrorBars')]: C('sheet.chx.errorBars', 'shChxErrorBars', () => errorBarsDialog(), { enabled: () => has() && isChart() }),
    [id('chartDataLabels')]: C('sheet.chx.dataLabels', 'shChxDataLabels', () => dataLabelsDialog(), { enabled: () => has() && isChart(), checked: () => has() && Boolean(chartOf()?.dataLabels) }),
    [id('chartAxes')]: C('sheet.chx.axes', 'shChxAxes', () => axesDialog(), { enabled: () => has() && isChart() }),
    [id('chartOptions')]: C('sheet.chx.options', 'shChxOptions', () => optionsDialog(), { enabled: () => has() && isChart() }),
    [id('chartStyles')]: C('sheet.chx.styles', 'shChxStyles', () => stylesDialog(), { enabled: () => has() && isChart() }),
    [id('chart3D')]: C('sheet.chx.rotation3d', 'shChx3D', () => rotationDialog(), { enabled: () => has() && isChart() }),
    [id('chartSaveTemplate')]: C('sheet.chx.saveTemplate', 'shChxTemplateSave', () => saveTemplate(), { enabled: () => has() && isChart() }),
    [id('chartApplyTemplate')]: C('sheet.chx.applyTemplate', 'shChxTemplateApply', () => applyTemplate(), { enabled: () => has() && isChart() }),
    [id('chartCopyPicture')]: C('sheet.chx.copyPicture', 'shChxCopyPicture', () => copyPicture(), { enabled: () => has() && isChart() }),
  };
  // The slides' charts have a small sheet of their own in place of these.
  if (!ctx.prefix) {
    const on = { enabled: () => has() && isChart() };
    Object.assign(commands, {
      'sh.chartData': C('sheet.chx.data', 'shChxData', () => dataDialog(), { enabled: () => has() && isChart() && !chartOf().pivot }),
      'sh.chartPoints': C('sheet.chx.points', 'shChxPoints', () => pointsDialog(), on),
      'sh.chartSwap': C('sheet.chx.swap', 'shChxSwap', () => swap(), { enabled: () => has() && isChart() && !chartOf().pivot, checked: () => has() && Boolean(chartOf()?.seriesInRows) }),
      'sh.chartColors': C('sheet.chx.colors', 'shChxColors', (arg) => colorsMenu(arg instanceof Element ? arg : undefined), on),
      'sh.chartMove': C('sheet.chx.move', 'shChxMove', () => moveDialog(), on),
      'sh.chartQuickLayout': C('sheet.chx.quickLayout', 'shChxQuickLayout', () => quickLayoutDialog(), on),
    });
  }
  const OPTION_COMMANDS = ['chartSeries', 'chartTrendline', 'chartErrorBars', 'chartDataLabels', 'chartAxes', 'chartOptions', 'chartStyles', 'chart3D', 'chartSaveTemplate', 'chartApplyTemplate', 'chartCopyPicture'].map(id).concat(ctx.prefix ? [] : ['sh.chartData', 'sh.chartPoints', 'sh.chartSwap', 'sh.chartColors', 'sh.chartMove', 'sh.chartQuickLayout']);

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
