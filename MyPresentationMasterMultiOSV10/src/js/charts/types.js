// package charts: the chart type catalogue (PowerPoint's Insert Chart gallery), sample data per
// type, the defaults of the chart model and its normalisation (legacy fields ↔ new fields).
// Model reference: Architecture.md § Extension: charts.
import { histogramBins } from './stats.js';

/** Base chart kinds (chart.kind). */
export const CHART_KINDS = [
  { id: 'column', ko: '세로 막대형', en: 'Column' },
  { id: 'bar', ko: '가로 막대형', en: 'Bar' },
  { id: 'line', ko: '꺾은선형', en: 'Line' },
  { id: 'area', ko: '영역형', en: 'Area' },
  { id: 'pie', ko: '원형', en: 'Pie' },
  { id: 'doughnut', ko: '도넛형', en: 'Doughnut' },
  { id: 'scatter', ko: '분산형', en: 'Scatter' },
  { id: 'radar', ko: '방사형', en: 'Radar' },
  { id: 'ofPie', ko: '원형 대 원형/가로 막대', en: 'Pie of Pie / Bar of Pie' },
  { id: 'bubble', ko: '거품형', en: 'Bubble' },
  { id: 'stock', ko: '주식형', en: 'Stock' },
  { id: 'surface', ko: '표면형', en: 'Surface' },
  { id: 'combo', ko: '콤보', en: 'Combo' },
  { id: 'histogram', ko: '히스토그램', en: 'Histogram' },
  { id: 'pareto', ko: '파레토', en: 'Pareto' },
  { id: 'boxWhisker', ko: '상자 수염', en: 'Box & Whisker' },
  { id: 'waterfall', ko: '폭포', en: 'Waterfall' },
  { id: 'funnel', ko: '깔때기형', en: 'Funnel' },
  { id: 'treemap', ko: '트리맵', en: 'Treemap' },
  { id: 'sunburst', ko: '선버스트', en: 'Sunburst' },
  { id: 'map', ko: '지도', en: 'Map' },
];
export const KIND_IDS = new Set(CHART_KINDS.map((k) => k.id));

/** Kinds stored as Office 2016 chartex parts (cx:) in PPTX. */
export const CHARTEX_KINDS = new Set(['histogram', 'pareto', 'boxWhisker', 'waterfall', 'funnel', 'treemap', 'sunburst', 'map']);
/** Kinds with a category axis + value axis (cartesian plots). */
export const CARTESIAN = new Set(['column', 'bar', 'line', 'area', 'scatter', 'bubble', 'stock', 'combo', 'histogram', 'pareto', 'boxWhisker', 'waterfall']);
/** Kinds that can be drawn in 3-D. */
export const THREE_D = new Set(['column', 'bar', 'line', 'area', 'pie', 'surface', 'bubble']);
/** Kinds whose points (not series) carry the colours and the legend. */
export const PIE_LIKE = new Set(['pie', 'doughnut', 'ofPie', 'funnel', 'treemap', 'sunburst']);

/** Families and subtypes of the Insert / Change Chart Type dialog. */
export const CHART_FAMILIES = [
  { id: 'column', ko: '세로 막대형', en: 'Column', types: [
    ['column.clustered', '묶은 세로 막대형', 'Clustered Column', { kind: 'column', grouping: 'clustered' }],
    ['column.stacked', '누적 세로 막대형', 'Stacked Column', { kind: 'column', grouping: 'stacked' }],
    ['column.percent', '100% 기준 누적 세로 막대형', '100% Stacked Column', { kind: 'column', grouping: 'percent' }],
    ['column.3dClustered', '3차원 묶은 세로 막대형', '3-D Clustered Column', { kind: 'column', grouping: 'clustered', threeD: true }],
    ['column.3dStacked', '3차원 누적 세로 막대형', '3-D Stacked Column', { kind: 'column', grouping: 'stacked', threeD: true }],
    ['column.3dPercent', '3차원 100% 기준 누적 세로 막대형', '3-D 100% Stacked Column', { kind: 'column', grouping: 'percent', threeD: true }],
    ['column.3d', '3차원 세로 막대형', '3-D Column', { kind: 'column', grouping: 'standard', threeD: true }],
  ] },
  { id: 'line', ko: '꺾은선형', en: 'Line', types: [
    ['line.line', '꺾은선형', 'Line', { kind: 'line', grouping: 'standard', markers: false }],
    ['line.stacked', '누적 꺾은선형', 'Stacked Line', { kind: 'line', grouping: 'stacked', markers: false }],
    ['line.percent', '100% 기준 누적 꺾은선형', '100% Stacked Line', { kind: 'line', grouping: 'percent', markers: false }],
    ['line.markers', '표식이 있는 꺾은선형', 'Line with Markers', { kind: 'line', grouping: 'standard', markers: true }],
    ['line.stackedMarkers', '표식이 있는 누적 꺾은선형', 'Stacked Line with Markers', { kind: 'line', grouping: 'stacked', markers: true }],
    ['line.percentMarkers', '표식이 있는 100% 기준 누적 꺾은선형', '100% Stacked Line with Markers', { kind: 'line', grouping: 'percent', markers: true }],
    ['line.3d', '3차원 꺾은선형', '3-D Line', { kind: 'line', grouping: 'standard', threeD: true, markers: false }],
  ] },
  { id: 'pie', ko: '원형', en: 'Pie', types: [
    ['pie.pie', '원형', 'Pie', { kind: 'pie' }],
    ['pie.3d', '3차원 원형', '3-D Pie', { kind: 'pie', threeD: true }],
    ['pie.ofPie', '원형 대 원형', 'Pie of Pie', { kind: 'ofPie', ofPie: { type: 'pie' } }],
    ['pie.ofBar', '원형 대 가로 막대형', 'Bar of Pie', { kind: 'ofPie', ofPie: { type: 'bar' } }],
    ['pie.doughnut', '도넛형', 'Doughnut', { kind: 'doughnut' }],
  ] },
  { id: 'bar', ko: '가로 막대형', en: 'Bar', types: [
    ['bar.clustered', '묶은 가로 막대형', 'Clustered Bar', { kind: 'bar', grouping: 'clustered' }],
    ['bar.stacked', '누적 가로 막대형', 'Stacked Bar', { kind: 'bar', grouping: 'stacked' }],
    ['bar.percent', '100% 기준 누적 가로 막대형', '100% Stacked Bar', { kind: 'bar', grouping: 'percent' }],
    ['bar.3dClustered', '3차원 묶은 가로 막대형', '3-D Clustered Bar', { kind: 'bar', grouping: 'clustered', threeD: true }],
    ['bar.3dStacked', '3차원 누적 가로 막대형', '3-D Stacked Bar', { kind: 'bar', grouping: 'stacked', threeD: true }],
    ['bar.3dPercent', '3차원 100% 기준 누적 가로 막대형', '3-D 100% Stacked Bar', { kind: 'bar', grouping: 'percent', threeD: true }],
  ] },
  { id: 'area', ko: '영역형', en: 'Area', types: [
    ['area.area', '영역형', 'Area', { kind: 'area', grouping: 'standard' }],
    ['area.stacked', '누적 영역형', 'Stacked Area', { kind: 'area', grouping: 'stacked' }],
    ['area.percent', '100% 기준 누적 영역형', '100% Stacked Area', { kind: 'area', grouping: 'percent' }],
    ['area.3d', '3차원 영역형', '3-D Area', { kind: 'area', grouping: 'standard', threeD: true }],
    ['area.3dStacked', '3차원 누적 영역형', '3-D Stacked Area', { kind: 'area', grouping: 'stacked', threeD: true }],
    ['area.3dPercent', '3차원 100% 기준 누적 영역형', '3-D 100% Stacked Area', { kind: 'area', grouping: 'percent', threeD: true }],
  ] },
  { id: 'scatter', ko: '분산형(X, Y)', en: 'X Y (Scatter)', types: [
    ['scatter.marker', '분산형', 'Scatter', { kind: 'scatter', scatterStyle: 'marker' }],
    ['scatter.smoothMarker', '곡선 및 표식이 있는 분산형', 'Scatter with Smooth Lines and Markers', { kind: 'scatter', scatterStyle: 'smoothMarker' }],
    ['scatter.smooth', '곡선이 있는 분산형', 'Scatter with Smooth Lines', { kind: 'scatter', scatterStyle: 'smooth' }],
    ['scatter.lineMarker', '직선 및 표식이 있는 분산형', 'Scatter with Straight Lines and Markers', { kind: 'scatter', scatterStyle: 'lineMarker' }],
    ['scatter.line', '직선이 있는 분산형', 'Scatter with Straight Lines', { kind: 'scatter', scatterStyle: 'line' }],
    ['scatter.bubble', '거품형', 'Bubble', { kind: 'bubble' }],
    ['scatter.bubble3d', '3차원 거품형', '3-D Bubble', { kind: 'bubble', threeD: true }],
  ] },
  { id: 'map', ko: '지도', en: 'Map', types: [
    ['map.filled', '등치 지역도', 'Filled Map', { kind: 'map' }],
  ] },
  { id: 'stock', ko: '주식형', en: 'Stock', types: [
    ['stock.hlc', '고가-저가-종가', 'High-Low-Close', { kind: 'stock', stockStyle: 'hlc' }],
    ['stock.ohlc', '시가-고가-저가-종가', 'Open-High-Low-Close', { kind: 'stock', stockStyle: 'ohlc' }],
    ['stock.vhlc', '거래량-고가-저가-종가', 'Volume-High-Low-Close', { kind: 'stock', stockStyle: 'vhlc' }],
    ['stock.vohlc', '거래량-시가-고가-저가-종가', 'Volume-Open-High-Low-Close', { kind: 'stock', stockStyle: 'vohlc' }],
  ] },
  { id: 'surface', ko: '표면형', en: 'Surface', types: [
    ['surface.3d', '3차원 표면형', '3-D Surface', { kind: 'surface', surfaceStyle: 'surface' }],
    ['surface.wireframe', '3차원 표면형(골격형)', 'Wireframe 3-D Surface', { kind: 'surface', surfaceStyle: 'wireframe' }],
    ['surface.contour', '표면형(위쪽 보기)', 'Contour', { kind: 'surface', surfaceStyle: 'contour' }],
    ['surface.contourWire', '표면형(골격형 위쪽 보기)', 'Wireframe Contour', { kind: 'surface', surfaceStyle: 'contourWireframe' }],
  ] },
  { id: 'radar', ko: '방사형', en: 'Radar', types: [
    ['radar.standard', '방사형', 'Radar', { kind: 'radar', radarStyle: 'standard' }],
    ['radar.marker', '표식이 있는 방사형', 'Radar with Markers', { kind: 'radar', radarStyle: 'marker' }],
    ['radar.filled', '채워진 방사형', 'Filled Radar', { kind: 'radar', radarStyle: 'filled' }],
  ] },
  { id: 'treemap', ko: '트리맵', en: 'Treemap', types: [['treemap.treemap', '트리맵', 'Treemap', { kind: 'treemap' }]] },
  { id: 'sunburst', ko: '선버스트', en: 'Sunburst', types: [['sunburst.sunburst', '선버스트', 'Sunburst', { kind: 'sunburst' }]] },
  { id: 'histogram', ko: '히스토그램', en: 'Histogram', types: [
    ['histogram.histogram', '히스토그램', 'Histogram', { kind: 'histogram' }],
    ['histogram.pareto', '파레토', 'Pareto', { kind: 'pareto' }],
  ] },
  { id: 'boxWhisker', ko: '상자 수염', en: 'Box & Whisker', types: [['boxWhisker.box', '상자 수염', 'Box and Whisker', { kind: 'boxWhisker' }]] },
  { id: 'waterfall', ko: '폭포', en: 'Waterfall', types: [['waterfall.waterfall', '폭포', 'Waterfall', { kind: 'waterfall' }]] },
  { id: 'funnel', ko: '깔때기형', en: 'Funnel', types: [['funnel.funnel', '깔때기형', 'Funnel', { kind: 'funnel' }]] },
  { id: 'combo', ko: '콤보', en: 'Combo', types: [
    ['combo.columnLine', '묶은 세로 막대형 - 꺾은선형', 'Clustered Column - Line', { kind: 'combo', combo: ['column', 'column', 'line'] }],
    ['combo.columnLine2', '묶은 세로 막대형 - 꺾은선형, 보조 축', 'Clustered Column - Line on Secondary Axis', { kind: 'combo', combo: ['column', 'column', 'line2'] }],
    ['combo.areaColumn', '누적 영역형 - 묶은 세로 막대형', 'Stacked Area - Clustered Column', { kind: 'combo', combo: ['stackedArea', 'stackedArea', 'column'] }],
    ['combo.custom', '사용자 지정 조합', 'Custom Combination', { kind: 'combo', combo: ['column', 'lineMarkers', 'area'] }],
  ] },
].map((f) => ({ ...f, types: f.types.map(([id, ko, en, set]) => ({ id, family: f.id, ko, en, set })) }));
export const CHART_TYPES = CHART_FAMILIES.flatMap((f) => f.types);
export const typeById = (id) => CHART_TYPES.find((t) => t.id === id) || null;

/** Combo series plot types (series.type). */
export const COMBO_TYPES = ['column', 'stackedColumn', 'line', 'lineMarkers', 'stackedLine', 'area', 'stackedArea'];

/** The gallery subtype a chart currently is (best match). */
export function typeOfChart(c) {
  const r = resolveChart(c);
  let best = null, score = -1;
  for (const t of CHART_TYPES) {
    if (t.set.kind !== r.kind) continue;
    let s = 1;
    for (const [k, v] of Object.entries(t.set)) {
      if (k === 'kind' || k === 'combo') continue;
      if (k === 'ofPie') { if (r.ofPie.type === v.type) s += 2; continue; }
      const cur = k === 'grouping' ? normGrouping(r) : r[k];
      if ((cur ?? false) === v) s += 2; else s -= 3;
    }
    if (!!r.threeD !== !!t.set.threeD) s -= 3;
    if (s > score) { score = s; best = t; }
  }
  return best;
}
const normGrouping = (r) => (r.kind === 'column' || r.kind === 'bar') && r.grouping === 'standard' && !r.threeD ? 'clustered' : r.grouping;

// ── defaults ────────────────────────────────────────────────────────────────────────────────

export const AXIS_DEFAULT = {
  show: true, title: '', min: null, max: null, major: null, minor: null, logBase: null, reverse: false, numFmt: 'General',
  crosses: 'auto', labelPos: 'nextTo', majorGrid: false, minorGrid: false, majorTick: 'out', minorTick: 'none',
};
export const LABELS_DEFAULT = { show: false, value: true, category: false, series: false, percent: false, bubbleSize: false, legendKey: false, leaderLines: true, position: 'auto', sep: ', ', numFmt: '' };

/** Copy of the chart with every field filled (legacy fields mapped). Never mutates. */
export function resolveChart(c0) {
  const c = c0 && typeof c0 === 'object' ? c0 : {};
  const kind = KIND_IDS.has(c.kind) ? c.kind : 'column';
  let grouping = c.grouping || (c.stacked ? 'stacked' : null);
  if (!grouping) grouping = kind === 'column' || kind === 'bar' ? 'clustered' : 'standard';
  if (!['clustered', 'stacked', 'percent', 'standard'].includes(grouping)) grouping = 'standard';
  const ax = c.axes || {};
  const axis = (a, extra = {}) => ({ ...AXIS_DEFAULT, ...extra, ...(a || {}) });
  const yGrid = c.gridlines === undefined ? true : c.gridlines !== false;
  const dl = { ...LABELS_DEFAULT, ...(c.dataLabels || {}) };
  if (!c.dataLabels && c.labels) dl.show = true;
  if (['pie', 'doughnut', 'ofPie'].includes(kind) && !c.dataLabels) { dl.value = false; dl.percent = true; }
  const scatterX = kind === 'scatter' || kind === 'bubble';
  return {
    ...c,
    kind,
    grouping,
    stacked: grouping === 'stacked',
    threeD: !!c.threeD && THREE_D.has(kind),
    shape3d: c.shape3d || 'box',
    view3d: { rotX: kind === 'pie' ? 30 : 15, rotY: kind === 'pie' ? 0 : 20, perspective: 30, depthPercent: 100, rightAngleAxes: kind === 'column' || kind === 'bar', ...(c.view3d || {}) },
    markers: c.markers !== undefined ? !!c.markers : kind === 'line' ? true : undefined,
    scatterStyle: c.scatterStyle || 'marker',
    radarStyle: c.radarStyle || 'marker',
    stockStyle: c.stockStyle || 'hlc',
    surfaceStyle: c.surfaceStyle || 'surface',
    ofPie: { type: 'pie', splitType: 'pos', splitPos: 2, secondSize: 75, gapWidth: 100, ...(c.ofPie || {}) },
    bubbleScale: Number.isFinite(+c.bubbleScale) && +c.bubbleScale > 0 ? +c.bubbleScale : 100,
    showNegBubbles: !!c.showNegBubbles,
    gapWidth: Number.isFinite(+c.gapWidth) ? +c.gapWidth : ['histogram', 'pareto'].includes(kind) ? 0 : kind === 'funnel' ? 6 : 150,
    overlap: Number.isFinite(+c.overlap) ? +c.overlap : grouping === 'stacked' || grouping === 'percent' ? 100 : 0,
    varyColors: c.varyColors !== undefined ? !!c.varyColors : ['pie', 'doughnut', 'ofPie'].includes(kind),
    firstSliceAngle: Number.isFinite(+c.firstSliceAngle) ? +c.firstSliceAngle : 0,
    holeSize: Number.isFinite(+c.holeSize) ? Math.min(90, Math.max(10, +c.holeSize)) : 50,
    categories: Array.isArray(c.categories) ? c.categories : [],
    catLevels: Array.isArray(c.catLevels) ? c.catLevels : [],
    series: Array.isArray(c.series) ? c.series : [],
    title: c.title ?? '',
    titleOverlay: !!c.titleOverlay,
    legend: ['bottom', 'right', 'top', 'left', 'topRight', 'none'].includes(c.legend) ? c.legend : c.legend === false ? 'none' : 'bottom',
    legendOverlay: !!c.legendOverlay,
    dataLabels: dl,
    labels: dl.show,
    dataTable: { show: false, legendKeys: true, hBorder: true, vBorder: true, outline: true, ...(c.dataTable || {}) },
    axes: {
      x: axis(ax.x, { majorGrid: scatterX ? false : false }),
      y: axis(ax.y, { majorGrid: yGrid }),
      x2: axis(ax.x2, { show: false }),
      y2: axis(ax.y2),
    },
    gridlines: ax.y ? ax.y.majorGrid !== false && (ax.y.majorGrid ?? yGrid) : yGrid,
    upDownBars: !!c.upDownBars, hiLowLines: !!c.hiLowLines, dropLines: !!c.dropLines, seriesLines: !!c.seriesLines,
    style: Number.isFinite(+c.style) ? Math.min(16, Math.max(1, Math.round(+c.style))) : 2,
    colors: c.colors || 'colorful1',
    chartArea: { fill: null, line: null, round: false, ...(c.chartArea || {}) },
    plotArea: { fill: null, line: null, ...(c.plotArea || {}) },
    font: { family: null, size: null, color: null, b: false, i: false, ...(c.font || {}) },
    titleFont: { size: null, color: null, b: true, i: false, ...(c.titleFont || {}) },
    hiddenCats: Array.isArray(c.hiddenCats) ? c.hiddenCats.map(Number) : [],
    hist: { mode: 'auto', width: null, count: null, overflow: null, underflow: null, ...(c.hist || {}) },
    box: { quartile: 'exclusive', mean: true, meanLine: false, outliers: true, inner: false, ...(c.box || {}) },
    waterfall: { totals: [], connectors: true, ...(c.waterfall || {}) },
    map: { region: 'auto', labels: 'none', projection: 'miller', ...(c.map || {}) },
    formulas: c.formulas && typeof c.formulas === 'object' ? c.formulas : {},
  };
}

/**
 * Normalise a chart model in place (document load): legacy `stacked` / `labels` / `gridlines`
 * become `grouping` / `dataLabels.show` / `axes.y.majorGrid`, arrays exist, and the legacy
 * fields are written back so older readers keep working.
 */
export function normalizeChart(c) {
  if (!c || typeof c !== 'object') return c;
  c.kind = KIND_IDS.has(c.kind) ? c.kind : 'column';
  c.categories = Array.isArray(c.categories) ? c.categories : [];
  c.series = Array.isArray(c.series) ? c.series : [];
  for (const s of c.series) { s.values = Array.isArray(s.values) ? s.values : []; s.name ??= ''; }
  if (!c.grouping) c.grouping = c.stacked ? 'stacked' : c.kind === 'column' || c.kind === 'bar' ? 'clustered' : 'standard';
  c.stacked = c.grouping === 'stacked';
  if (c.dataLabels) c.labels = !!c.dataLabels.show;
  else c.labels = !!c.labels;
  if (c.axes?.y && c.axes.y.majorGrid !== undefined) c.gridlines = !!c.axes.y.majorGrid;
  else c.gridlines = c.gridlines !== false;
  c.title ??= '';
  c.legend ??= 'bottom';
  return c;
}

/** Visible series (filters) with their original index. */
export function visibleSeries(r) {
  return r.series.map((s, i) => ({ s, i })).filter(({ s }) => s && !s.hidden);
}
/** Visible category indices (filters). */
export function visibleCats(r) {
  const n = Math.max(r.categories.length, ...r.series.map((s) => (Array.isArray(s?.values) ? s.values.length : 0)), 0);
  const hid = new Set(r.hiddenCats);
  const out = [];
  for (let i = 0; i < n; i++) if (!hid.has(i)) out.push(i);
  return out;
}

/** Counts of the animated parts (show package: chart builds by series / category). */
export function chartPartCounts(chart) {
  const r = resolveChart(chart);
  const nS = visibleSeries(r).length, nC = visibleCats(r).length;
  const pie = PIE_LIKE.has(r.kind) || (r.kind === 'map');
  if (r.kind === 'histogram' || r.kind === 'pareto') {
    const s0 = visibleSeries(r)[0]?.s;
    const cats = visibleCats(r).map((i) => String(r.categories[i] ?? ''));
    const vals = visibleCats(r).map((i) => s0?.values?.[i]);
    const byCat = r.hist.mode === 'category' || (r.kind === 'pareto' && r.hist.mode === 'auto' && !cats.every((c) => c !== '' && Number.isFinite(+c)));
    const n = byCat ? new Set(cats).size : histogramBins(vals, r.hist).length;
    return { nS: 1, nC: Math.max(1, n), pie: false };
  }
  if (r.kind === 'boxWhisker') { const labels = new Set(visibleCats(r).map((i) => String(r.categories[i] ?? ''))); return { nS, nC: labels.size < nC ? labels.size : 1, pie: false }; }
  if (r.kind === 'waterfall') return { nS: 1, nC, pie: false };
  return { nS, nC, pie };
}

// ── sample data ─────────────────────────────────────────────────────────────────────────────

const Q = ['Q1', 'Q2', 'Q3', 'Q4'];
const S3 = (a, b, c) => [{ name: 'Series 1', values: a }, { name: 'Series 2', values: b }, { name: 'Series 3', values: c }];

/** A sample chart for a kind id or a gallery type id ('column.stacked'). */
export function sampleChart(id = 'column') {
  const t = typeById(id);
  const set = t ? t.set : { kind: KIND_IDS.has(id) ? id : 'column' };
  const kind = set.kind;
  const base = { kind, title: '', legend: 'bottom', labels: false, stacked: false, gridlines: true };
  let c;
  switch (kind) {
    case 'pie': case 'doughnut':
      c = { ...base, legend: 'right', labels: true, categories: [...Q], series: [{ name: 'Sales', values: [8.2, 3.2, 1.4, 1.2] }] }; break;
    case 'ofPie':
      c = { ...base, legend: 'right', labels: true, categories: ['A', 'B', 'C', 'D', 'E', 'F'], series: [{ name: 'Sales', values: [42, 25, 16, 8, 5, 4] }] }; break;
    case 'scatter':
      c = { ...base, categories: [1, 2, 3, 4], series: [{ name: 'Series 1', values: [2.4, 4.1, 3.3, 5.6] }, { name: 'Series 2', values: [1.2, 2.8, 4.6, 3.9] }, { name: 'Series 3', values: [3.6, 1.9, 2.5, 4.4] }] }; break;
    case 'bubble':
      c = { ...base, categories: [1, 2.5, 4, 5.5], series: [{ name: 'Series 1', values: [2.4, 4.1, 3.3, 5.6], sizes: [10, 4, 7, 12] }, { name: 'Series 2', values: [1.2, 2.8, 4.6, 3.9], sizes: [6, 9, 3, 5] }] }; break;
    case 'stock': {
      const cats = ['1/5', '1/6', '1/7', '1/8', '1/9'];
      const V = { name: 'Volume', values: [70, 120, 150, 135, 148] }, O = { name: 'Open', values: [44, 25, 38, 50, 34] };
      const H = { name: 'High', values: [55, 57, 57, 58, 58] }, L = { name: 'Low', values: [11, 12, 13, 11, 25] }, C = { name: 'Close', values: [25, 38, 50, 35, 43] };
      const st = set.stockStyle || 'hlc';
      c = { ...base, categories: cats, series: st === 'ohlc' ? [O, H, L, C] : st === 'vhlc' ? [V, H, L, C] : st === 'vohlc' ? [V, O, H, L, C] : [H, L, C] }; break;
    }
    case 'surface':
      c = { ...base, categories: ['A', 'B', 'C', 'D', 'E'], series: [
        { name: 'R1', values: [10, 20, 30, 25, 15] }, { name: 'R2', values: [20, 40, 55, 45, 25] }, { name: 'R3', values: [25, 50, 70, 55, 30] },
        { name: 'R4', values: [20, 40, 50, 40, 22] }, { name: 'R5', values: [12, 22, 28, 24, 14] }] }; break;
    case 'histogram': case 'boxWhisker': {
      const vals = [62, 71, 74, 58, 81, 66, 77, 69, 85, 73, 64, 79, 70, 92, 68, 75, 60, 83, 72, 67];
      c = kind === 'histogram'
        ? { ...base, legend: 'none', categories: vals.map((_, i) => `${i + 1}`), series: [{ name: 'Score', values: vals }] }
        : { ...base, categories: vals.map((_, i) => ['Class A', 'Class B', 'Class C'][i % 3]), series: [{ name: '2025', values: vals }, { name: '2026', values: vals.map((v, i) => v + ((i * 7) % 11) - 3) }] };
      break;
    }
    case 'pareto':
      c = { ...base, categories: ['Late', 'Damaged', 'Wrong item', 'Missing', 'Other', 'Late', 'Damaged', 'Late'], series: [{ name: 'Complaints', values: [32, 18, 11, 7, 4, 9, 6, 12] }] }; break;
    case 'waterfall':
      c = { ...base, categories: ['Start', 'Sales', 'Services', 'Costs', 'Tax', 'End'], series: [{ name: 'Cash', values: [100, 60, 25, -40, -15, 130] }], waterfall: { totals: [0, 5], connectors: true } }; break;
    case 'funnel':
      c = { ...base, legend: 'none', labels: true, dataLabels: { show: true }, categories: ['Visits', 'Leads', 'Qualified', 'Proposals', 'Won'], series: [{ name: 'Pipeline', values: [5000, 2400, 1200, 520, 210] }] }; break;
    case 'treemap': case 'sunburst':
      c = { ...base, legend: kind === 'treemap' ? 'top' : 'none', labels: true, dataLabels: { show: true, value: false, category: true },
        catLevels: [['Asia', 'Asia', 'Asia', 'Europe', 'Europe', 'Americas', 'Americas', 'Americas']],
        categories: ['Korea', 'Japan', 'India', 'Germany', 'France', 'USA', 'Brazil', 'Canada'], series: [{ name: 'Sales', values: [42, 30, 18, 25, 16, 50, 12, 9] }] }; break;
    case 'map':
      c = { ...base, legend: 'right', categories: ['Korea', 'Japan', 'China', 'United States', 'Germany', 'Brazil', 'Australia', 'India'], series: [{ name: 'Users', values: [52, 38, 70, 90, 30, 25, 18, 60] }] }; break;
    case 'radar':
      c = { ...base, categories: ['Speed', 'Power', 'Range', 'Cost', 'Safety'], series: S3([4, 3, 5, 2, 4], [3, 5, 2, 4, 3], [5, 2, 3, 3, 5]) }; break;
    case 'combo': {
      const types = set.combo || ['column', 'column', 'line'];
      c = { ...base, categories: [...Q], series: S3([4.3, 2.5, 3.5, 4.5], [2.4, 4.4, 1.8, 2.8], [2, 2, 3, 5]).map((s, i) => {
        const tp = types[i] || 'column';
        return { ...s, type: tp.replace(/2$/, ''), ...(tp.endsWith('2') ? { secondary: true, values: s.values.map((v) => v * 10) } : {}) };
      }) };
      break;
    }
    default:
      c = { ...base, categories: [...Q], series: S3([4.3, 2.5, 3.5, 4.5], [2.4, 4.4, 1.8, 2.8], [2, 2, 3, 5]) };
  }
  const { combo, ...rest } = set;
  void combo;
  Object.assign(c, JSON.parse(JSON.stringify(rest)));
  if (c.grouping) c.stacked = c.grouping === 'stacked';
  if (kind === 'line' && set.markers === undefined) c.markers = true;
  return c;
}
