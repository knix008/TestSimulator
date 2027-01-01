// Charts in the word processor: a chart is a picture that keeps its data (data-graphic="chart",
// data-graphic-data) in the presentation model's form (src/slide/chartdata.js), so every kind and option
// of the spreadsheet's chart engine (src/office/chartx.js) is drawn, and the files get the chart itself
// (crates/omnicore/src/graphics.rs). Here: the chart dialog (kind gallery, a data sheet to type in, a
// preview), editing the data again, chart elements, styles, colours, quick layouts, rows and columns
// swapped, another kind, and a chart made from the table at the caret.
import { chartsPart, chxIconOf, chxKindLabel, SHEET_CHART_KINDS, PALETTES } from './sheet/chx.js';
import { chartSvg, CHART_COLORS } from './office/chart.js';
import { TRENDLINES } from './office/chartx.js';
import { applyRendered, chartCategories, chartColors, chartKind, rendered, setChartData, setChartKind } from './slide/chartdata.js';
import { openDialog } from './ui/dialog.js';
import { showMenu } from './ui/menu.js';
import { escapeHtml } from './ui/dom.js';
import { icon } from './icons.js';
import { t, getLanguage } from './i18n.js';
import { svgToPng } from './wordtools.js';

const PREFIX = 'wd.';
const LEGENDS = ['right', 'bottom', 'top', 'left', 'none'];
const clone = (o) => JSON.parse(JSON.stringify(o ?? null));
const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) ? arg : null);

/** The chart as the renderer draws it, with the colours the model gives its series or slices. */
export function drawable(chart) {
  return { ...rendered(chart), colors: chart.colors ?? chartColors(chart, (i) => CHART_COLORS[i % CHART_COLORS.length]) };
}

/** The chart as an SVG string of w × h px. */
export const chartSvgOf = (chart, w, h, opts = {}) => chartSvg(drawable(chart), w, h, { font: 'Segoe UI, Malgun Gothic, sans-serif', ...opts });

/** The chart as a PNG data URL of w × h px (drawn at twice that). */
export async function chartPicture(chart, w = 560, h = 340) {
  const svg = chartSvgOf(chart, w, h);
  return svgToPng(svg.includes('xmlns=') ? svg : svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'), { scale: 2 });
}

/** A new chart's data: three series over four quarters. */
export function sampleChart() {
  const ko = getLanguage() === 'ko';
  return {
    kind: 'column', title: ko ? '차트 제목' : 'Chart title', legend: 'bottom',
    categories: ko ? ['1분기', '2분기', '3분기', '4분기'] : ['Q1', 'Q2', 'Q3', 'Q4'],
    series: [1, 2, 3].map((n, i) => ({ name: ko ? `계열 ${n}` : `Series ${n}`, values: [[4.3, 2.5, 3.5, 4.5], [2.4, 4.4, 1.8, 2.8], [2, 2, 3, 5]][i] })),
  };
}

/** A number as typed in a table cell or the data sheet ("1,234", "12%", "₩5,000", "(3)"); null when it is none. */
export function cellNumber(text) {
  let s = String(text ?? '').trim();
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s);
  s = s.replace(/^\(|\)$/g, '').replace(/[,\s$€£¥₩%]/g, '').replace(/[−–]/g, '-');
  const n = Number(s);
  return Number.isFinite(n) && s !== '' ? (negative ? -n : n) : null;
}

/** A chart from a table's text: the first row names the series, the first column the categories. */
export function chartFromRows(rows, title = '') {
  const clean = rows.map((r) => r.map((c) => String(c ?? '').trim())).filter((r) => r.some(Boolean));
  if (clean.length < 2 || clean[0].length < 2) return null;
  const [head, ...body] = clean;
  // A first row of numbers is data, not names, unless its corner holds a label (Fruit | 2024 | 2025).
  const named = head.slice(1).some((c) => cellNumber(c) === null) || (head[0] !== '' && cellNumber(head[0]) === null);
  const data = named ? body : clean;
  const width = Math.max(...clean.map((r) => r.length));
  const series = Array.from({ length: width - 1 }, (_, i) => ({
    name: named ? head[i + 1] || `${i + 1}` : `${t('wdchart.series')} ${i + 1}`,
    values: data.map((r) => cellNumber(r[i + 1]) ?? 0),
  })).filter((s, i) => data.some((r) => cellNumber(r[i + 1]) !== null));
  if (!series.length) return null;
  return { kind: 'column', title, categories: data.map((r) => r[0]), series, legend: series.length > 1 ? 'bottom' : 'none' };
}

/** The data sheet: categories down, series across (the first row names them). */
const sheetHtml = (c) => {
  const cats = chartCategories(c);
  const cell = (attr, value, num = false) => `<td><input type="${num ? 'number' : 'text'}" ${num ? 'step="any"' : 'spellcheck="false"'} ${attr} value="${escapeHtml(value ?? '')}"/></td>`;
  return `<table class="data-sheet wdc-sheet"><thead><tr><th class="wdc-corner"></th>${c.series.map((s, i) => `<th><input type="text" spellcheck="false" data-wdc-name="${i}" value="${escapeHtml(s.name ?? '')}" aria-label="${escapeHtml(t('wdchart.seriesName'))}"/></th>`).join('')}</tr></thead><tbody>${cats.map((cat, j) => `<tr><th><input type="text" spellcheck="false" data-wdc-cat="${j}" value="${escapeHtml(cat)}" aria-label="${escapeHtml(t('wdchart.category'))}"/></th>${c.series.map((s, i) => cell(`data-wdc-v="${i}:${j}"`, s.values?.[j] ?? '', true)).join('')}</tr>`).join('')}</tbody></table>`;
};

/** Reads the data sheet back into `base` (a copy). */
function readSheet(box, base) {
  const c = clone(base);
  const cats = [...box.querySelectorAll('[data-wdc-cat]')].map((x) => x.value);
  const series = [...box.querySelectorAll('[data-wdc-name]')].map((x, i) => ({
    ...(base.series?.[i] ?? {}),
    name: x.value,
    values: cats.map((_, j) => { const v = box.querySelector(`[data-wdc-v="${i}:${j}"]`)?.value; return v === '' || v === undefined ? 0 : Number(v) || 0; }),
  }));
  return setChartData(c, cats, series);
}

const sheetButtons = () => `<div class="insp-buttons wdc-sheet-buttons">${[
  ['addSeries', 'colRight', t('wdchart.addSeries')], ['addCategory', 'rowBelow', t('wdchart.addCategory')],
  ['removeSeries', 'colDelete', t('wdchart.removeSeries')], ['removeCategory', 'rowDelete', t('wdchart.removeCategory')],
].map(([id, glyph, label]) => `<button type="button" class="insp-cmd insp-button" data-wdc-sheet="${id}" title="${escapeHtml(label)}">${icon(glyph)}<span>${escapeHtml(label)}</span></button>`).join('')}</div>`;

/** Wires a data sheet in `box`: its buttons, pasted rows of a table, and `changed` after each change. */
function wireSheet(box, get, set, changed) {
  const redraw = () => { box.querySelector('[data-wdc-grid]').innerHTML = sheetHtml(get()); changed(); };
  box.addEventListener('click', (event) => {
    const b = event.target.closest('[data-wdc-sheet]');
    if (!b) return;
    const c = readSheet(box, get());
    const cats = chartCategories(c);
    const what = b.dataset.wdcSheet;
    if (what === 'addSeries') c.series.push({ name: `${t('wdchart.series')} ${c.series.length + 1}`, values: cats.map(() => 0) });
    else if (what === 'addCategory') { cats.push(`${t('wdchart.category')} ${cats.length + 1}`); c.series.forEach((s) => s.values.push(0)); setChartData(c, cats, c.series); }
    else if (what === 'removeSeries' && c.series.length > 1) c.series.pop();
    else if (what === 'removeCategory' && cats.length > 1) { cats.pop(); c.series.forEach((s) => s.values.splice(cats.length)); setChartData(c, cats, c.series); }
    set(c);
    redraw();
  });
  // Rows copied from a table or a sheet fill the data sheet from the cell they are pasted in.
  box.addEventListener('paste', (event) => {
    const input = event.target.closest?.('[data-wdc-grid] input');
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (!input || !/[\t\n]/.test(text.trim())) return;
    event.preventDefault();
    const rows = text.replace(/\r/g, '').split('\n').filter((l) => l.length).map((l) => l.split('\t'));
    const c = readSheet(box, get());
    const cats = chartCategories(c);
    // Where it goes: the corner is (-1, -1), names are row -1, categories column -1.
    const at = input.dataset.wdcName !== undefined ? [Number(input.dataset.wdcName), -1] : input.dataset.wdcCat !== undefined ? [-1, Number(input.dataset.wdcCat)] : input.dataset.wdcV.split(':').map(Number);
    const [col0, row0] = at;
    rows.forEach((r, dy) => r.forEach((value, dx) => {
      const [col, row] = [col0 + dx, row0 + dy];
      while (col >= c.series.length) c.series.push({ name: `${t('wdchart.series')} ${c.series.length + 1}`, values: cats.map(() => 0) });
      while (row >= cats.length) { cats.push(''); c.series.forEach((s) => s.values.push(0)); }
      if (col < 0 && row >= 0) cats[row] = value.trim();
      else if (row < 0 && col >= 0) c.series[col].name = value.trim();
      else if (col >= 0 && row >= 0) c.series[col].values[row] = cellNumber(value) ?? 0;
    }));
    set(setChartData(c, cats, c.series));
    redraw();
  });
}

/**
 * The chart dialog: the kinds, the title, the legend, the data sheet and a preview. `old`: a chart to
 * edit (its data in the model's form). Resolves to the chart, or null.
 */
export async function chartDialog(old = null, { title = '' } = {}) {
  let base = clone(old?.series?.length ? old : sampleChart());
  if (!old) base = setChartKind(base, 'column');
  const legend = typeof base.legend === 'string' ? base.legend : base.legend === false ? 'none' : 'bottom';
  let kind = chartKind(base);
  const kinds = SHEET_CHART_KINDS.map((k) => `<button type="button" class="chart-kind ${k === kind ? 'active' : ''}" data-kind="${k}" title="${escapeHtml(chxKindLabel(k))}" aria-label="${escapeHtml(chxKindLabel(k))}">${icon(chxIconOf(k))}</button>`).join('');
  const row = (glyph, label, control) => `<div class="row"><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${control}</span></div>`;
  const body = `<div class="chart-dialog many wdc-dialog"><div class="chart-kinds">${kinds}</div><div class="chart-dialog-body">
    <div class="chart-preview" data-wdc-preview>${chartSvgOf(base, 360, 200, { fontSize: 10 })}</div>
    <div class="form-rows" style="--label-col:110px">${row('textTool', t('sheet.chartTitle'), `<input type="text" data-wdc="title" value="${escapeHtml(base.title ?? '')}"/>`)}${row('list', t('sheet.chartLegend'), `<select data-wdc="legend" data-icon="list">${LEGENDS.map((id) => `<option value="${id}" ${id === legend ? 'selected' : ''}>${escapeHtml(t(`chart.legend.${id}`))}</option>`).join('')}</select>`)}</div>
    <label class="field-label">${escapeHtml(t('wdchart.dataSheet'))}</label><div class="data-sheet-box" data-wdc-grid>${sheetHtml(base)}</div>${sheetButtons()}
    <p class="dialog-note">${escapeHtml(t('wdchart.sheetNote'))}</p></div></div>`;
  let result = null;
  const read = (box) => {
    const c = readSheet(box, base);
    setChartKind(c, kind);
    c.title = box.querySelector('[data-wdc="title"]').value;
    c.legend = box.querySelector('[data-wdc="legend"]').value;
    return c;
  };
  const answer = await openDialog({
    id: 'wdchart', title: title || t(old ? 'wdchart.editTitle' : 'cmd.insertChart'), icon: 'docChart', width: 780, body,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
    onMount: (box) => {
      const redraw = () => { box.querySelector('[data-wdc-preview]').innerHTML = chartSvgOf(read(box), 360, 200, { fontSize: 10 }); };
      wireSheet(box, () => base, (c) => { base = c; }, redraw);
      box.addEventListener('click', (event) => {
        const b = event.target.closest('[data-kind]');
        if (!b) return;
        kind = b.dataset.kind;
        box.querySelectorAll('.chart-kind').forEach((x) => x.classList.toggle('active', x === b));
        redraw();
      });
      box.addEventListener('input', redraw);
      box.addEventListener('change', redraw);
      box.readChart = () => read(box);
    },
    onButton: (id, box) => {
      if (id !== 'ok') return true;
      const c = box.readChart();
      if (!c.series.length || !chartCategories(c).length) return false;
      result = c;
      return true;
    },
  });
  return answer === 'ok' ? result : null;
}

// ───────────────────────── styles and layouts

/** The style gallery: the chart's and the plot's fill, the series' colours, the text colour, gridlines. */
export const CHART_STYLES = [
  { id: 'plain' },
  { id: 'soft', plotFill: '#f2f2f2', palette: 'blue' },
  { id: 'paper', fill: '#fdf6e3', plotFill: '#eee8d5', palette: 'orange' },
  { id: 'mint', fill: '#f1f8f3', plotFill: '#ffffff', palette: 'green' },
  { id: 'mono', palette: 'gray', noGrid: true },
  { id: 'vivid', palette: 'vivid', labels: true },
  { id: 'pastel', fill: '#fbfbfe', palette: 'soft' },
  { id: 'night', fill: '#1f2430', plotFill: '#262c3a', palette: 'soft', text: '#e8e8e8' },
  { id: 'ink', fill: '#262626', plotFill: '#333333', palette: 'vivid', text: '#f2f2f2', noGrid: true },
  { id: 'safe', palette: 'safe' },
  { id: 'ocean', fill: '#eaf2fb', plotFill: '#ffffff', palette: 'blue', labels: true },
  { id: 'clean', palette: 'safe', noGrid: true, labels: true },
];

/** The chart with a style of the gallery on it. */
export function withStyle(chart, id) {
  const s = CHART_STYLES.find((x) => x.id === id);
  if (!s) return chart;
  const c = clone(chart);
  for (const k of ['fill', 'plotFill']) { if (s[k]) c[k] = s[k]; else delete c[k]; }
  const colors = s.palette ? PALETTES[s.palette] : null;
  (c.seriesOptions ?? []).forEach((o) => { if (o) delete o.color; });
  c.series.forEach((x, i) => { if (colors) x.color = colors[i % colors.length]; else delete x.color; });
  if (colors && /^(pie|doughnut)/.test(c.kind)) c.pointColors = chartCategories(c).map((_, i) => colors[i % colors.length]); else delete c.pointColors;
  delete c.colors;
  if (s.text) c.fonts = { ...(c.fonts ?? {}), all: { ...(c.fonts?.all ?? {}), color: s.text } };
  else if (c.fonts?.all) { delete c.fonts.all.color; if (!Object.keys(c.fonts.all).length) delete c.fonts.all; if (!Object.keys(c.fonts).length) delete c.fonts; }
  if (s.noGrid) c.noGrid = true; else delete c.noGrid;
  if (s.labels) c.dataLabels = true; else { delete c.dataLabels; delete c.labels; }
  c.style = s.id;
  return c;
}

/** Colour sets: the usual one, and the palettes of the spreadsheet's charts. */
export const COLOR_SETS = ['usual', ...Object.keys(PALETTES)];
export function withColors(chart, id) {
  const c = clone(chart);
  const colors = PALETTES[id] ?? null;
  (c.seriesOptions ?? []).forEach((o) => { if (o) delete o.color; });
  c.series.forEach((x, i) => { if (colors) x.color = colors[i % colors.length]; else delete x.color; });
  if (colors && /^(pie|doughnut)/.test(c.kind)) c.pointColors = chartCategories(c).map((_, i) => colors[i % colors.length]); else delete c.pointColors;
  delete c.colors;
  return c;
}

/** Quick layouts: which elements show. */
export const LAYOUTS = [
  { id: 'plain', legend: 'bottom' },
  { id: 'labels', legend: 'bottom', dataLabels: true },
  { id: 'side', legend: 'right', titles: true },
  { id: 'clean', legend: 'none', dataLabels: true, noGrid: true },
  { id: 'full', legend: 'top', dataLabels: true, titles: true },
  { id: 'bare', legend: 'none', noGrid: true },
];
export function withLayout(chart, id) {
  const l = LAYOUTS.find((x) => x.id === id);
  if (!l) return chart;
  const c = clone(chart);
  c.legend = l.legend;
  if (l.dataLabels) c.dataLabels = true; else { delete c.dataLabels; delete c.labels; }
  if (l.noGrid) c.noGrid = true; else delete c.noGrid;
  if (l.titles) { c.xTitle ||= t('wdchart.across'); c.yTitle ||= t('wdchart.up'); } else { delete c.xTitle; delete c.yTitle; }
  return c;
}

/** Series become categories and categories series. */
export function swapped(chart) {
  const c = clone(chart);
  const heads = chartCategories(c);
  const names = c.series.map((s) => s.name);
  c.series = heads.map((name, i) => ({ name: String(name), values: chart.series.map((s) => s.values?.[i] ?? 0) }));
  c.categories = names;
  delete c.seriesOptions; delete c.pointColors; delete c.colors;
  return c;
}

/** The chart's elements in one dialog's form: titles, legend, labels, gridlines. */
const elementsOf = (c) => ({
  title: c.title ?? '', legend: typeof c.legend === 'string' ? c.legend : 'bottom', xTitle: c.xTitle ?? '', yTitle: c.yTitle ?? '',
  labels: Boolean(c.dataLabels), grid: !c.noGrid && c.axes?.value?.gridlines !== false, catGrid: Boolean(c.axes?.category?.gridlines),
  trend: (c.seriesOptions ?? []).find((o) => o?.trendline)?.trendline?.type ?? '', errors: Boolean((c.seriesOptions ?? []).find((o) => o?.errorBars)),
});
function withElements(chart, e) {
  let c = clone(chart);
  c.title = e.title ?? c.title;
  c.legend = e.legend ?? c.legend;
  const set = (k, v) => { if (v === '' || v === undefined || v === false) delete c[k]; else c[k] = v; };
  set('xTitle', e.xTitle); set('yTitle', e.yTitle);
  if (e.labels) c.dataLabels = true; else { delete c.dataLabels; delete c.labels; }
  if (e.grid) delete c.noGrid; else c.noGrid = true;
  if (c.axes?.value) delete c.axes.value.gridlines;
  const cat = { ...(c.axes?.category ?? {}) };
  if (e.catGrid) cat.gridlines = true; else delete cat.gridlines;
  c.axes = { ...(c.axes ?? {}), category: cat };
  for (const k of ['value', 'category']) if (c.axes[k] && !Object.keys(c.axes[k]).length) delete c.axes[k];
  if (!Object.keys(c.axes).length) delete c.axes;
  const n = c.series.length;
  const list = Array.from({ length: n }, (_, i) => ({ ...(c.seriesOptions?.[i] ?? {}) }));
  list.forEach((o) => {
    if (e.trend) o.trendline = { ...(o.trendline ?? {}), type: e.trend }; else delete o.trendline;
    if (e.errors) o.errorBars ??= { type: 'stdErr' }; else delete o.errorBars;
  });
  c.seriesOptions = list.some((o) => Object.keys(o).length) ? list : undefined;
  if (!c.seriesOptions) delete c.seriesOptions;

  return c;
}

// ───────────────────────── the part

export function wordCharts(ctx) {
  const { C } = ctx;
  const view = () => ctx.view();
  /** The selected chart's picture. */
  const chartImg = () => { const el = ctx.selectedObject(); return el?.matches?.('img[data-graphic="chart"]') && el.isConnected ? el : null; };
  const dataOf = (img) => { try { return JSON.parse(img?.dataset.graphicData || 'null'); } catch { return null; } };
  const has = () => Boolean(chartImg() && dataOf(chartImg()));

  /** Puts a changed chart on its picture (drawn again in the picture's proportions), as one step to undo. */
  async function put(img, chart, label = 'chart') {
    if (!img?.isConnected) return false;
    const w = parseFloat(img.style.width) || img.width * 0.75 || 420;
    const h = parseFloat(img.style.height) || img.height * 0.75 || 255;
    const px = 560;
    const src = await chartPicture(chart, px, Math.max(80, Math.round((px * h) / w)));
    ctx.flushTyping?.();
    ctx.edit(label, () => {
      img.src = src;
      img.alt = chart.title || t('cmd.insertChart');
      img.dataset.graphic = 'chart';
      img.dataset.graphicData = JSON.stringify(chart);
    });
    ctx.renderRightPanel?.();
    return true;
  }
  /** Changes the selected chart with fn(chart) → chart. */
  const change = (label, fn) => { const img = chartImg(); const c = dataOf(img); return c ? put(img, fn(c), label) : Promise.resolve(false); };

  const chx = chartsPart({
    app: { notify: ctx.notify, anchor: () => null, core: (...a) => ctx.core(...a), chooseFile: (...a) => ctx.chooseFile(...a), saveBytesAs: (...a) => ctx.saveBytesAs(...a), menuItems: (ids) => ctx.menuItems?.(ids) ?? [] }, ed: () => null, C, prefix: PREFIX, errorHint: '1, 2, 3', has,
    chartOf: () => { const c = dataOf(chartImg()); return c ? rendered(c) : null; },
    update: (label, patch) => change(label, (c) => applyRendered(c, patch)),
  });
  // (A pivot chart is the spreadsheet's.)
  const shared = Object.fromEntries(Object.entries(chx.commands).filter(([id]) => id !== `${PREFIX}pivotChart`));

  // ── commands

  async function editData(arg) {
    const img = chartImg();
    const c = dataOf(img);
    if (!c) return false;
    const v = given(arg)?.chart ?? await chartDialog(c, { title: t('wdchart.editData') });
    return v ? put(img, v, 'chartData') : false;
  }
  const kindItems = () => SHEET_CHART_KINDS.map((k) => ({ label: chxKindLabel(k), icon: chxIconOf(k), checked: chartKind(dataOf(chartImg()) ?? {}) === k ? true : undefined, run: () => setKind(k) }));
  const setKind = (k) => change('chartType', (c) => setChartKind(c, k));
  const anchorOf = (arg, id) => (arg instanceof Element ? arg : document.querySelector(`[data-command="${id}"]`) ?? null);

  async function stylesDialog(arg) {
    const c = dataOf(chartImg());
    if (!c) return false;
    const pick = given(arg)?.style;
    if (pick) return change('chartStyle', (x) => withStyle(x, pick));
    let chosen = c.style ?? 'plain';
    const cards = CHART_STYLES.map((s) => `<button type="button" class="wdc-style ${s.id === chosen ? 'active' : ''}" data-wdc-style="${s.id}" title="${escapeHtml(t(`wdchart.style.${s.id}`))}"><span class="wdc-style-pic">${chartSvgOf(withStyle(c, s.id), 150, 96, { fontSize: 7 })}</span><span class="wdc-style-name">${escapeHtml(t(`wdchart.style.${s.id}`))}</span></button>`).join('');
    const answer = await openDialog({
      id: 'wdchartstyles', title: t('wdchart.styles'), icon: 'wdChartStyles', width: 720,
      body: `<div class="wdc-styles">${cards}</div>`,
      buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
      onMount: (box) => box.addEventListener('click', (event) => {
        const b = event.target.closest('[data-wdc-style]');
        if (!b) return;
        chosen = b.dataset.wdcStyle;
        box.querySelectorAll('.wdc-style').forEach((x) => x.classList.toggle('active', x === b));
      }),
    });
    return answer === 'ok' ? change('chartStyle', (x) => withStyle(x, chosen)) : false;
  }

  function colorsMenu(arg) {
    const pick = given(arg)?.set;
    if (pick) return change('chartColors', (x) => withColors(x, pick));
    showMenu(COLOR_SETS.map((id) => ({
      label: t(`sheet.chx.pal.${id}`), icon: 'slChartColors',
      flag: `<span class="menu-colors">${(PALETTES[id] ?? CHART_COLORS.slice(0, 6)).map((col) => `<i style="background:${col}"></i>`).join('')}</span>`,
      run: () => change('chartColors', (x) => withColors(x, id)),
    })), anchorOf(arg, `${PREFIX}chartColors`));
    return true;
  }
  function layoutMenu(arg) {
    const pick = given(arg)?.layout;
    if (pick) return change('chartLayout', (x) => withLayout(x, pick));
    showMenu(LAYOUTS.map((l) => ({ label: t(`wdchart.layout.${l.id}`), icon: 'slChartLayout', run: () => change('chartLayout', (x) => withLayout(x, l.id)) })), anchorOf(arg, `${PREFIX}chartLayout`));
    return true;
  }
  function kindMenu(arg) {
    const pick = given(arg)?.kind;
    if (pick) return setKind(pick);
    showMenu(kindItems(), anchorOf(arg, `${PREFIX}chartType`));
    return true;
  }

  async function elementsDialog(arg) {
    const c = dataOf(chartImg());
    if (!c) return false;
    const now = elementsOf(c);
    let v = given(arg)?.elements;
    if (!v) {
      const sw = (k, on) => `<label class="switch-wrap"><input type="checkbox" data-wdc-e="${k}" ${on ? 'checked' : ''}/><span class="switch"></span></label>`;
      const txt = (k, value) => `<input type="text" data-wdc-e="${k}" value="${escapeHtml(value)}" spellcheck="false"/>`;
      const sel = (k, value, options, glyph) => `<select data-wdc-e="${k}" data-icon="${glyph}">${options.map(([id, label]) => `<option value="${id}" ${id === value ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
      const row = (glyph, label, control) => `<div class="row"><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${control}</span></div>`;
      let out = null;
      const answer = await openDialog({
        id: 'wdchartelements', title: t('wdchart.elements'), icon: 'wdChartElements', width: 520,
        body: `<div class="form-rows" style="--label-col:170px">${[
          row('textTool', t('sheet.chartTitle'), txt('title', now.title)),
          row('list', t('sheet.chartLegend'), sel('legend', now.legend, LEGENDS.map((id) => [id, t(`chart.legend.${id}`)]), 'list')),
          row('shChxAxes', t('wdchart.xTitle'), txt('xTitle', now.xTitle)),
          row('shChxAxes', t('wdchart.yTitle'), txt('yTitle', now.yTitle)),
          row('shChxDataLabels', t('sheet.chx.dataLabels'), sw('labels', now.labels)),
          row('tableBorders', t('wdchart.valueGrid'), sw('grid', now.grid)),
          row('tableBorders', t('wdchart.categoryGrid'), sw('catGrid', now.catGrid)),
          row('shChxTrendline', t('sheet.chx.trendline'), sel('trend', now.trend, [['', t('sheet.chx.none')], ...TRENDLINES.map((k) => [k, t(`sheet.chx.trend.${k}`)])], 'shChxTrendline')),
          row('shChxErrorBars', t('sheet.chx.errorBars'), sw('errors', now.errors)),
        ].join('')}</div>`,
        buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
        onButton: (id, box) => {
          if (id !== 'ok') return true;
          const g = (k) => box.querySelector(`[data-wdc-e="${k}"]`);
          out = { title: g('title').value, legend: g('legend').value, xTitle: g('xTitle').value, yTitle: g('yTitle').value, labels: g('labels').checked, grid: g('grid').checked, catGrid: g('catGrid').checked, trend: g('trend').value, errors: g('errors').checked };
          return true;
        },
      });
      if (answer !== 'ok') return false;
      v = out;
    }
    return change('chartElements', (x) => withElements(x, { ...now, ...v }));
  }

  /** Insert → Chart from table: the table at the caret (or the selected one) drawn as a chart below it. */
  async function fromTable(arg) {
    const range = ctx.lastRange?.();
    const v = view();
    const node = range?.startContainer;
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    const table = given(arg)?.table ?? (el && v?.body.contains(el) ? el.closest('table') : null);
    if (!table) { ctx.notify('info', t('wdchart.noTable')); return false; }
    const rows = [...table.rows].map((r) => [...r.cells].map((c) => c.innerText ?? c.textContent));
    const chart = chartFromRows(rows, table.querySelector('caption')?.textContent?.trim() ?? '');
    if (!chart) { ctx.notify('warning', t('wdchart.noNumbers')); return false; }
    const kind = given(arg)?.kind;
    if (kind) setChartKind(chart, kind);
    const src = await chartPicture(chart, 560, 340);
    const attr = (s) => escapeHtml(s);
    ctx.flushTyping?.();
    ctx.edit('chart', () => {
      const p = document.createElement('p');
      p.innerHTML = `<img src="${src}" alt="${attr(chart.title || t('cmd.insertChart'))}" style="width:360pt;height:218.6pt;" data-graphic="chart" data-graphic-data="${attr(JSON.stringify(chart))}">`;
      (table.closest('.table-wrap, figure') ?? table).after(p);
    });
    const img = [...(v.body.querySelectorAll('img[data-graphic="chart"]') ?? [])].find((x) => x.closest('p')?.previousElementSibling?.contains(table) || x.closest('p')?.previousElementSibling === table);
    if (img) v.selectObject?.(img);
    return true;
  }

  const on = { enabled: has };
  const commands = {
    ...shared,
    [`${PREFIX}chartData`]: C('wdchart.editData', 'slChartData', (arg) => editData(arg), on),
    [`${PREFIX}chartType`]: C('sheet.chartType', 'slChartType', (arg) => kindMenu(arg), on),
    [`${PREFIX}chartStyles`]: C('wdchart.styles', 'wdChartStyles', (arg) => stylesDialog(arg), on),
    [`${PREFIX}chartColors`]: C('slide.chartColors', 'slChartColors', (arg) => colorsMenu(arg), on),
    [`${PREFIX}chartLayout`]: C('slide.chartLayout', 'slChartLayout', (arg) => layoutMenu(arg), on),
    [`${PREFIX}chartSwap`]: C('slide.chartSwap', 'slChartSwap', () => change('chartSwap', swapped), on),
    [`${PREFIX}chartElements`]: C('wdchart.elements', 'wdChartElements', (arg) => elementsDialog(arg), on),
    [`${PREFIX}chartFromTable`]: C('wdchart.fromTable', 'wdChartFromTable', (arg) => fromTable(arg), { enabled: () => Boolean(ctx.view()) }),
  };
  const CHART_MENU = [`${PREFIX}chartData`, `${PREFIX}chartType`, `${PREFIX}chartStyles`, `${PREFIX}chartColors`, `${PREFIX}chartLayout`, `${PREFIX}chartElements`, `${PREFIX}chartSwap`];
  const ELEMENTS = Object.keys(shared);
  const items = (ids) => ids.map((id) => ({ label: t(commands[id].label), icon: commands[id].icon, run: () => Promise.resolve(commands[id].run()).catch(ctx.showError) }));

  /** A right click on a chart: its own commands (and its elements' dialogs), in a strip. */
  function contextItems(target) {
    const img = target.closest?.(':is(.doc-body, .doc-notes) img[data-graphic="chart"]');
    if (!img || img !== chartImg()) return [];
    return [...items(CHART_MENU), { label: t('sheet.chx.elements'), icon: 'shChxOptions', inline: true, items: items(ELEMENTS) }];
  }

  /** The right panel's rows of a selected chart (the inspector's kit). */
  function panelRows(el, { row, select, toggle, buttons }) {
    if (!el?.matches?.('img[data-graphic="chart"]')) return '';
    const c = dataOf(el);
    if (!c) return '';
    const e = elementsOf(c);
    return [
      row('docChart', t('sheet.chartType'), select('wdcKind', chartKind(c), SHEET_CHART_KINDS.map((k) => [k, chxKindLabel(k), chxIconOf(k)]), chxIconOf(chartKind(c)))),
      row('list', t('sheet.chartLegend'), select('wdcLegend', e.legend, LEGENDS.map((id) => [id, t(`chart.legend.${id}`)]))),
      row('wdChartStyles', t('wdchart.styles'), select('wdcStyle', c.style ?? 'plain', CHART_STYLES.map((s) => [s.id, t(`wdchart.style.${s.id}`)]))),
      row('shChxDataLabels', t('sheet.chx.dataLabels'), toggle('wdcLabels', e.labels)),
      row('tableBorders', t('wdchart.valueGrid'), toggle('wdcGrid', e.grid)),
      row('shChxTrendline', t('sheet.chx.trendline'), select('wdcTrend', e.trend, [['', t('sheet.chx.none')], ...TRENDLINES.map((k) => [k, t(`sheet.chx.trend.${k}`)])])),
      buttons(CHART_MENU.map((id) => [id, commands[id].icon, t(commands[id].label).replace('…', '')])),
      buttons(ELEMENTS.map((id) => [id, commands[id].icon, t(commands[id].label).replace('…', '')])),
    ].join('');
  }
  function panelChange(key, value, object, event) {
    if (!key?.startsWith('wdc') || !object?.matches?.('img[data-graphic="chart"]')) return false;
    const checked = Boolean(event?.target?.checked);
    const now = elementsOf(dataOf(object) ?? {});
    if (key === 'wdcKind') setKind(value);
    else if (key === 'wdcStyle') change('chartStyle', (x) => withStyle(x, value));
    else if (key === 'wdcLegend') change('chartElements', (x) => withElements(x, { ...now, legend: value }));
    else if (key === 'wdcLabels') change('chartElements', (x) => withElements(x, { ...now, labels: checked }));
    else if (key === 'wdcGrid') change('chartElements', (x) => withElements(x, { ...now, grid: checked }));
    else if (key === 'wdcTrend') change('chartElements', (x) => withElements(x, { ...now, trend: value }));
    return true;
  }

  return {
    commands,
    menus: { chart: CHART_MENU, elements: ELEMENTS, insert: [`${PREFIX}chartFromTable`] },
    contextItems,
    panelRows,
    panelChange,
    api: { chartDialog, editChartData: editData, chartStyles: stylesDialog, chartElements: elementsDialog, chartFromTable: fromTable, chartColorsOf: colorsMenu, chartLayoutOf: layoutMenu, chartKindOf: kindMenu },
  };
}
