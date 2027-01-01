// A slide's chart between the presentation model and the chart renderer. The model keeps a base kind with flags
// ({ kind: 'column', stacked, percent }), axis titles and ends as fields of their own, and what only some charts say
// as extra keys (seriesOptions, axes, labels, fill, plotFill, pointColors, binning, box, totals, markers); the
// renderer and the chart dialogs take the spreadsheet's form (type 'columnStacked', axes, dataLabels).
import { niceAxis } from '../office/chart.js';

const NAMED = /(Stacked|Percent|Markers)$/;

/** The chart's kind as the galleries name it. */
export function chartKind(chart) {
  const raw = chart?.kind || 'column';
  const end = NAMED.exec(raw)?.[1];
  const base = raw.replace(NAMED, '');
  const percent = chart?.percent || end === 'Percent';
  const stacked = chart?.stacked || end === 'Stacked';
  if (!['column', 'bar', 'line', 'area'].includes(base)) return base;
  if (percent) return `${base}Percent`;
  if (stacked) return `${base}Stacked`;
  return base === 'line' && (end === 'Markers' || chart?.markers) ? 'lineMarkers' : base;
}

/** Gives the chart another kind, named as in the galleries. */
export function setChartKind(chart, kind) {
  const end = NAMED.exec(kind)?.[1];
  chart.kind = kind.replace(NAMED, '');
  chart.stacked = end === 'Stacked' || end === 'Percent';
  if (end === 'Percent') chart.percent = true; else delete chart.percent;
  if (end === 'Markers') chart.markers = true; else delete chart.markers;
  return chart;
}

const isPie = (kind) => /^(pie|doughnut)/.test(kind);
const isXY = (kind) => kind === 'scatter' || kind === 'bubble';

/** The categories as they are edited: the x values of a scatter or bubble chart. */
export const chartCategories = (chart) => (isXY(chart.kind) && !chart.categories?.length ? (chart.series?.find((s) => s.xValues?.length)?.xValues ?? []).map(String) : chart.categories ?? []);

/** Puts categories and series typed by hand into a chart (the first column is x where the chart has one). */
export function setChartData(chart, categories, series) {
  chart.categories = categories;
  chart.series = series.map(({ xValues, ...s }) => { void xValues; return s; });
  return chart;
}

const numbers = (list) => String(list ?? '').split(/[,;]/).map((x) => Number(x)).filter(Number.isFinite);

/** The chart in the renderer's form; `part` { by, n } shows only the first stages (a chart that builds). */
export function rendered(chart, part) {
  const kind = chartKind(chart);
  const { xTitle, yTitle, yMin, yMax, noGrid, labels, axes, ...rest } = chart;
  const out = { ...rest, kind, type: kind, categories: chartCategories(chart) };
  const some = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const value = { ...some({ title: yTitle, min: yMin, max: yMax, gridlines: noGrid ? false : undefined }), ...(axes?.value ?? {}) };
  const category = { ...some({ title: xTitle }), ...(axes?.category ?? {}) };
  const all = some({ value: Object.keys(value).length ? value : undefined, category: Object.keys(category).length ? category : undefined, secondary: axes?.secondary });
  if (Object.keys(all).length) out.axes = all;
  if (labels) out.dataLabels = labels;
  if (kind === 'treemap' || kind === 'sunburst') {
    const rows = out.categories.map((c) => String(c).split(' > '));
    const depth = Math.max(1, ...rows.map((r) => r.length));
    out.computed = { levels: Array.from({ length: depth }, (_, l) => rows.map((r) => r[l] ?? '')) };
  }
  const errors = {};
  (chart.seriesOptions ?? []).forEach((o, i) => { if (o?.errorBars?.type === 'custom') errors[i] = { plus: numbers(o.errorBars.plus), minus: numbers(o.errorBars.minus) }; });
  if (Object.keys(errors).length) out.computed = { ...(out.computed ?? {}), errors };
  return part ? staged(out, part) : out;
}

/** The first stages of a chart that builds: the axes stay as they will be. */
function staged(out, part) {
  const pie = isPie(out.kind);
  const rows = out.series?.length ?? 0;
  const count = Math.max(out.categories.length, ...(out.series ?? []).map((s) => s.values.length), 0);
  const shown = (s, i) => {
    if (pie) return part.by === 'series' ? part.n > 0 : i < part.n;
    return { series: s < part.n, category: i < part.n, seriesPoint: s * count + i < part.n, categoryPoint: i * rows + s < part.n }[part.by] ?? part.n > 0;
  };
  if (pie) return { ...out, axes: out.axes ?? {}, hidden: Array.from({ length: count }, (_, i) => !shown(0, i)) };
  const stacked = /Stacked$/.test(out.kind); const percent = /Percent$/.test(out.kind);
  const num = (v) => Number(v) || 0;
  const sums = stacked ? Array.from({ length: count }, (_, i) => out.series.reduce((a, s) => a + Math.max(0, num(s.values[i])), 0)) : out.series.flatMap((s) => s.values.map(num));
  const range = percent ? [0, 100] : niceAxis(Math.min(0, ...sums), Math.max(0, ...sums));
  return {
    ...out,
    axes: { ...(out.axes ?? {}), value: { min: range[0], max: range[1], ...(out.axes?.value ?? {}) } },
    series: out.series.map((s, k) => ({ ...s, values: s.values.map((v, i) => (shown(k, i) ? v : null)) })),
  };
}

/** Takes a change made in the spreadsheet's form (a chart dialog) into the model. */
export function applyRendered(chart, patch) {
  const set = (k, v) => { if (v === undefined || v === null || v === '') delete chart[k]; else chart[k] = v; };
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'type') setChartKind(chart, value || 'column');
    else if (key === 'dataLabels') {
      const o = value && typeof value === 'object' ? value : null;
      if (value) chart.dataLabels = true; else delete chart.dataLabels;
      set('labels', o && Object.keys(o).some((k) => k !== 'value') ? o : undefined);
    } else if (key === 'axes') {
      const { title, min, max, gridlines, ...v } = value?.value ?? {};
      const { title: across, ...c } = value?.category ?? {};
      set('yTitle', title); set('yMin', min); set('yMax', max); set('noGrid', gridlines === false ? true : undefined); set('xTitle', across);
      const rest = {};
      for (const [k, o] of [['value', v], ['category', c], ['secondary', value?.secondary ?? {}]]) if (Object.keys(o).length) rest[k] = o;
      set('axes', Object.keys(rest).length ? rest : undefined);
    } else set(key, value);
  }
  return chart;
}

const dark = (hex) => { const n = parseInt(String(hex).slice(1), 16); return `#${[n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v * 0.6).toString(16).padStart(2, '0')).join('')}`; };

/** Colours in the order the renderer takes them: of the slices, or of the series. */
export function chartColors(chart, accent) {
  if (isPie(chart.kind ?? '')) {
    const n = Math.max(chart.categories?.length ?? 0, chart.series?.[0]?.values?.length ?? 0);
    return Array.from({ length: n }, (_, i) => chart.pointColors?.[i] || (i % 12 >= 6 ? dark(accent(i)) : accent(i)));
  }
  if (chart.kind === 'treemap' || chart.kind === 'sunburst') return Array.from({ length: 12 }, (_, i) => (i >= 6 ? dark(accent(i)) : accent(i)));
  return (chart.series ?? []).map((s, i) => s.color ?? accent(i));
}
