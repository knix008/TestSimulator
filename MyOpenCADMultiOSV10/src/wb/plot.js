// Plot workbench: charts of numbers in the document — line, scatter, bar, histogram, step and area series on one
// pair of axes, with titles, axis labels, limits, logarithmic scales, grid and legend. A series takes its numbers
// from typed lists, a spreadsheet range (it follows the sheet) or a formula of x. A chart opens in a tab of its
// own, saves as PNG or SVG and prints in the app's own print window. Scripts make charts too: app.plot(…) in
// JavaScript and the Plot module in Python.
import { defineType, P } from '../core/types.js';
import { defineCommand, defineWorkbench } from './registry.js';
import { SERIES_KINDS, LINE_STYLES, MARKERS, LEGEND_POSITIONS, SERIES_COLORS, chartSvg } from '../ui/chart.js';
import { SERIES_SOURCES, seriesData, drawableSeries, chartSpec, plotCall, addSeries, rangeCells } from './plot-lib.js';
import { PlotView, openChart, svgToPng } from '../ui/plot-view.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const isKo = (app) => (app.lang?.() ?? 'ko') === 'ko';
const T = (app, k, e) => (isKo(app) ? k : e);
const labels = (map) => Object.fromEntries(Object.entries(map).map(([k, [ko, en]]) => [k, { ko, en }]));

const KIND_LABELS = labels({ line: ['선', 'Line'], scatter: ['점 (산점도)', 'Scatter'], bar: ['막대', 'Bar'], histogram: ['히스토그램', 'Histogram'], step: ['계단', 'Step'], area: ['영역', 'Area'] });
const SOURCE_LABELS = labels({ values: ['직접 입력한 값', 'Typed values'], sheet: ['스프레드시트 범위', 'Spreadsheet range'], formula: ['x 의 수식', 'Formula of x'] });
const STYLE_LABELS = labels({ solid: ['실선', 'Solid'], dashed: ['파선', 'Dashed'], dotted: ['점선', 'Dotted'], none: ['선 없음', 'No line'] });
const MARKER_LABELS = labels({ none: ['없음', 'None'], circle: ['원', 'Circle'], square: ['사각형', 'Square'], triangle: ['삼각형', 'Triangle'], diamond: ['마름모', 'Diamond'], cross: ['× 표', 'Cross'], plus: ['+ 표', 'Plus'] });
const LEGEND_LABELS = labels({ topRight: ['오른쪽 위', 'Top right'], topLeft: ['왼쪽 위', 'Top left'], bottomRight: ['오른쪽 아래', 'Bottom right'], bottomLeft: ['왼쪽 아래', 'Bottom left'], below: ['그래프 아래', 'Below the chart'] });

defineType('plot.chart', {
  wb: 'plot', icon: 'plotChart', ko: '그래프', en: 'Chart', base: 'Chart', kind: 'data', placement: false,
  tipKo: '계열(선·점·막대·히스토그램…)을 한 좌표축에 그린 그래프: 제목, 축 이름, 범위, 로그 눈금, 격자, 범례. 탭에서 보고 PNG·SVG 로 저장합니다.',
  tipEn: 'Series (lines, points, bars, histograms …) on one pair of axes: title, axis labels, limits, log scales, grid and legend. Shown in a tab, saved as PNG or SVG.',
  props: [
    P('Title', 'string', '', L('제목', 'Title', 'Labels')),
    P('XLabel', 'string', '', L('가로축 이름', 'X axis label', 'Labels')),
    P('YLabel', 'string', '', L('세로축 이름', 'Y axis label', 'Labels')),
    P('AutoX', 'bool', true, L('가로 범위 자동', 'Automatic X range', 'Axes')),
    P('XMin', 'float', 0, L('가로 최소', 'X minimum', 'Axes')),
    P('XMax', 'float', 10, L('가로 최대', 'X maximum', 'Axes')),
    P('XLog', 'bool', false, L('가로 로그 눈금', 'Logarithmic X', 'Axes')),
    P('AutoY', 'bool', true, L('세로 범위 자동', 'Automatic Y range', 'Axes')),
    P('YMin', 'float', 0, L('세로 최소', 'Y minimum', 'Axes')),
    P('YMax', 'float', 10, L('세로 최대', 'Y maximum', 'Axes')),
    P('YLog', 'bool', false, L('세로 로그 눈금', 'Logarithmic Y', 'Axes')),
    P('Grid', 'bool', true, L('격자', 'Grid', 'Axes')),
    P('Legend', 'bool', true, L('범례', 'Legend', 'Legend')),
    P('LegendPosition', 'enum', 'topRight', L('범례 위치', 'Legend position', 'Legend', { options: LEGEND_POSITIONS, optionLabels: LEGEND_LABELS })),
    P('Width', 'int', 800, L('너비 (픽셀)', 'Width (pixels)', 'Picture', { min: 120, max: 8000 })),
    P('Height', 'int', 500, L('높이 (픽셀)', 'Height (pixels)', 'Picture', { min: 90, max: 8000 })),
    P('Background', 'color', '#ffffff', L('배경색', 'Background colour', 'Picture')),
    P('Series', 'linkList', [], L('계열', 'Series', 'Series', { linkTypes: ['plot.series'] })),
  ],
  children: (o) => o.props.Series ?? [],
  centerClass: PlotView,
  onOpen: (o, app) => app.openSheet?.(o.name),
  build: (o, ctx) => {
    const series = (o.props.Series ?? []).map((n) => ctx.result(n)?.series).filter(Boolean);
    const chart = chartSpec(o.props, series);
    return { chart, info: { series: series.length, points: series.reduce((s, x) => s + x.y.length, 0) } };
  },
});

defineType('plot.series', {
  wb: 'plot', icon: 'plotSeries', ko: '계열', en: 'Series', base: 'Series', kind: 'data', placement: false,
  tipKo: '그래프의 데이터 한 줄: 직접 입력한 값, 스프레드시트 범위 또는 x 의 수식. 종류·색·선 모양·표시 기호를 정합니다.',
  tipEn: 'One line of a chart’s data: typed values, a spreadsheet range or a formula of x, with its kind, colour, line style and marker.',
  props: [
    P('Label', 'string', '', L('범례 이름', 'Legend name', 'Series')),
    P('Kind', 'enum', 'line', L('종류', 'Kind', 'Series', { options: SERIES_KINDS, optionLabels: KIND_LABELS })),
    P('Visible', 'bool', true, L('보이기', 'Shown', 'Series')),
    P('Source', 'enum', 'values', L('데이터 원본', 'Data source', 'Data', { options: SERIES_SOURCES, optionLabels: SOURCE_LABELS })),
    P('XValues', 'floatList', [], L('x 값', 'X values', 'Data')),
    P('YValues', 'floatList', [], L('y 값', 'Y values', 'Data')),
    P('Sheet', 'link', null, L('스프레드시트', 'Spreadsheet', 'Data', { linkTypes: ['spreadsheet.sheet'] })),
    P('XRange', 'string', '', L('x 범위 (예: A2:A20)', 'X range (e.g. A2:A20)', 'Data')),
    P('YRange', 'string', '', L('y 범위 (예: B2:B20)', 'Y range (e.g. B2:B20)', 'Data')),
    P('Formula', 'string', 'sin(x)', L('수식 y = f(x)', 'Formula y = f(x)', 'Data')),
    P('XFrom', 'float', 0, L('x 시작', 'X from', 'Data')),
    P('XTo', 'float', 10, L('x 끝', 'X to', 'Data')),
    P('Points', 'int', 100, L('점 수', 'Points', 'Data', { min: 2, max: 100000 })),
    P('Bins', 'int', 10, L('구간 수 (히스토그램)', 'Bins (histogram)', 'Data', { min: 1, max: 1000 })),
    P('Color', 'color', SERIES_COLORS[0], L('색', 'Colour', 'Appearance')),
    P('LineStyle', 'enum', 'solid', L('선 모양', 'Line style', 'Appearance', { options: LINE_STYLES, optionLabels: STYLE_LABELS })),
    P('LineWidth', 'float', 2, L('선 굵기', 'Line width', 'Appearance', { min: 0.25, max: 20, step: 0.25 })),
    P('Marker', 'enum', 'none', L('표시 기호', 'Marker', 'Appearance', { options: MARKERS, optionLabels: MARKER_LABELS })),
    P('MarkerSize', 'float', 8, L('기호 크기', 'Marker size', 'Appearance', { min: 2, max: 40 })),
  ],
  build: (o, ctx) => {
    const values = o.props.Source === 'sheet' && o.props.Sheet ? ctx.result(o.props.Sheet)?.values ?? {} : null;
    if (o.props.Source === 'sheet' && (!o.props.Sheet || !rangeCells(o.props.YRange).length)) ctx.warn?.(ctx.language === 'ko' ? '스프레드시트와 y 범위를 고르세요' : 'Choose a spreadsheet and a Y range');
    let data;
    try { data = seriesData(o.props, values); } catch (error) { throw new Error(String(error?.message ?? error)); }
    const index = Math.max(0, SERIES_COLORS.indexOf(o.props.Color));
    return { series: drawableSeries(o.props, data, index), info: { points: data.y.length } };
  },
});

// ───────────────────────── helpers

const charts = (doc) => doc.list().filter((o) => o.type === 'plot.chart');
/** The chart a command works on: the open chart tab, a selected chart (or the chart of a selected series), else the last one. */
export function activeChart(app) {
  const doc = app.doc?.();
  if (!doc) return null;
  const open = openChart();
  if (open && doc.get(open)?.type === 'plot.chart') return open;
  for (const n of app.selectedObjects?.() ?? []) {
    const o = doc.get(n);
    if (o?.type === 'plot.chart') return n;
    if (o?.type === 'plot.series') { const c = charts(doc).find((x) => (x.props.Series ?? []).includes(n)); if (c) return c.name; }
  }
  return charts(doc).at(-1)?.name ?? null;
}

const sheets = (doc) => doc.list().filter((o) => o.type === 'spreadsheet.sheet');
const colName = (c) => { let s = ''; let n = c + 1; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };

/** The range picked in an open spreadsheet tab: { sheet, columns: ['A2:A9', 'B2:B9', …] } or null. */
function sheetSelection(app) {
  const v = app.centerView?.();
  if (!v?.selectionRect || app.doc()?.get(v.name)?.type !== 'spreadsheet.sheet') return null;
  const { c0, c1, r0, r1 } = v.selectionRect();
  if (r1 <= r0 && c1 <= c0) return null;
  const columns = [];
  for (let c = c0; c <= c1; c++) columns.push(`${colName(c)}${r0}:${colName(c)}${r1}`);
  return { sheet: v.name, columns };
}

async function recomputeShow(app, chart, { open = true } = {}) {
  await app.recompute?.();
  if (open) app.openSheet?.(chart);
  return chart;
}

// ───────────────────────── commands

defineCommand('plot.chart', {
  icon: 'plotNewChart', ko: '새 그래프', en: 'New chart', tipKo: '빈 그래프를 만들고 탭에서 엽니다. 계열 추가나 스프레드시트에서 그래프로 데이터를 넣습니다.', tipEn: 'Makes an empty chart and opens it in a tab. Add data with Add series or Chart from spreadsheet.',
  enabled: (app) => app.hasDoc(),
  run: async (app, context = {}) => {
    const name = await app.create('plot.chart', { task: false, label: context.title || T(app, '그래프', 'Chart'), props: { Title: context.title ?? '' } });
    return recomputeShow(app, name);
  },
});

defineCommand('plot.series', {
  icon: 'plotAddSeries', ko: '계열 추가…', en: 'Add series…', tipKo: '그래프에 데이터 한 줄을 더합니다: 수식(y = f(x)), 쉼표로 쓴 값, 또는 스프레드시트 범위.', tipEn: 'Adds one line of data to the chart: a formula (y = f(x)), comma-separated values or a spreadsheet range.',
  enabled: (app) => app.hasDoc(),
  run: async (app, context = {}) => {
    const doc = app.doc();
    let v = context.source ? context : null;
    if (!v) {
      v = await app.form({
        ko: '계열 추가', en: 'Add series', icon: 'plotAddSeries',
        fields: [
          { key: 'name', kind: 'string', ko: '범례 이름', en: 'Legend name', value: '' },
          { key: 'kind', kind: 'enum', ko: '종류', en: 'Kind', value: 'line', options: SERIES_KINDS.map((k) => ({ value: k, ...KIND_LABELS[k] })) },
          { key: 'source', kind: 'enum', ko: '데이터 원본', en: 'Data source', value: 'formula', options: SERIES_SOURCES.map((k) => ({ value: k, ...SOURCE_LABELS[k] })) },
          { key: 'formula', kind: 'string', ko: '수식 y = f(x)', en: 'Formula y = f(x)', value: 'sin(x)' },
          { key: 'from', kind: 'float', ko: 'x 시작', en: 'X from', value: 0 },
          { key: 'to', kind: 'float', ko: 'x 끝', en: 'X to', value: 10 },
          { key: 'x', kind: 'string', ko: 'x 값 (쉼표로)', en: 'X values (comma-separated)', value: '' },
          { key: 'y', kind: 'string', ko: 'y 값 (쉼표로)', en: 'Y values (comma-separated)', value: '' },
          { key: 'sheet', kind: 'enum', ko: '스프레드시트', en: 'Spreadsheet', value: sheets(doc)[0]?.name ?? '', options: [{ value: '', ko: '(없음)', en: '(none)' }, ...sheets(doc).map((s) => ({ value: s.name, ko: s.label, en: s.label }))] },
          { key: 'xRange', kind: 'string', ko: 'x 범위', en: 'X range', value: '' },
          { key: 'yRange', kind: 'string', ko: 'y 범위', en: 'Y range', value: '' },
        ],
      });
      if (!v) return null;
    }
    const nums = (t) => String(t ?? '').split(/[,;\s]+/).filter(Boolean).map(Number).filter(Number.isFinite);
    let chart = activeChart(app);
    let made = null;
    app.transact(T(app, '계열 추가', 'Add series'), () => {
      if (!chart) chart = doc.addObject('plot.chart', { label: T(app, '그래프', 'Chart') }).name;
      const spec = { chart, name: v.name, kind: v.kind ?? 'line' };
      if (v.source === 'formula') Object.assign(spec, { formula: v.formula || 'x', from: Number(v.from ?? 0), to: Number(v.to ?? 10), points: v.points ?? 200 });
      else if (v.source === 'sheet') Object.assign(spec, { sheet: v.sheet || null, xRange: v.xRange ?? '', yRange: v.yRange ?? '' });
      else Object.assign(spec, Array.isArray(v.y) ? { x: v.x ?? null, y: v.y } : { x: v.x ? nums(v.x) : null, y: nums(v.y) });
      made = addSeries(doc, chart, spec);
    });
    await recomputeShow(app, chart);
    return made;
  },
});

defineCommand('plot.fromSheet', {
  icon: 'plotFromSheet', ko: '스프레드시트에서 그래프…', en: 'Chart from spreadsheet…',
  tipKo: '스프레드시트 범위로 그래프를 만듭니다: 첫 열은 x, 나머지 열은 각각 계열(y). 표 탭에서 범위를 골라 두면 그 범위가 채워집니다. 셀을 바꾸면 그래프가 따라갑니다.',
  tipEn: 'Makes a chart from a spreadsheet range: the first column is x, every other column a series (y). A range picked in the sheet tab fills it in. The chart follows the cells.',
  enabled: (app) => app.hasDoc() && sheets(app.doc()).length > 0,
  run: async (app, context = {}) => {
    const doc = app.doc();
    const picked = sheetSelection(app);
    const sel = (app.selectedObjects?.() ?? []).find((n) => doc.get(n)?.type === 'spreadsheet.sheet');
    let v = context.sheet ? context : null;
    if (!v) {
      const cols = picked?.columns ?? [];
      v = await app.form({
        ko: '스프레드시트에서 그래프', en: 'Chart from spreadsheet', icon: 'plotFromSheet',
        message: { ko: '범위는 A2:A20 처럼 씁니다. y 범위가 여럿이면 쉼표로 나눕니다(계열마다 하나).', en: 'Write ranges like A2:A20. Separate several Y ranges with commas (one series each).' },
        fields: [
          { key: 'sheet', kind: 'enum', ko: '스프레드시트', en: 'Spreadsheet', value: picked?.sheet ?? sel ?? sheets(doc)[0].name, options: sheets(doc).map((s) => ({ value: s.name, ko: s.label, en: s.label })) },
          { key: 'xRange', kind: 'string', ko: 'x 범위 (비우면 1, 2, 3 …)', en: 'X range (empty: 1, 2, 3 …)', value: cols.length > 1 ? cols[0] : '' },
          { key: 'yRange', kind: 'string', ko: 'y 범위', en: 'Y ranges', value: (cols.length > 1 ? cols.slice(1) : cols).join(', ') },
          { key: 'names', kind: 'string', ko: '범례 이름 (쉼표로)', en: 'Legend names (comma-separated)', value: '' },
          { key: 'kind', kind: 'enum', ko: '종류', en: 'Kind', value: 'line', options: SERIES_KINDS.map((k) => ({ value: k, ...KIND_LABELS[k] })) },
          { key: 'title', kind: 'string', ko: '제목', en: 'Title', value: '' },
        ],
      });
      if (!v) return null;
    }
    const yRanges = String(v.yRange ?? '').split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
    if (!yRanges.length) { app.notify?.('error', T(app, 'y 범위를 쓰세요 (예: B2:B20).', 'Write a Y range (e.g. B2:B20).')); return null; }
    const names = String(v.names ?? '').split(',').map((s) => s.trim());
    let chart = null;
    app.transact(T(app, '스프레드시트에서 그래프', 'Chart from spreadsheet'), () => {
      chart = doc.addObject('plot.chart', { label: v.title || T(app, '그래프', 'Chart'), props: { Title: v.title ?? '' } }).name;
      yRanges.forEach((r, i) => addSeries(doc, chart, { sheet: v.sheet, xRange: v.xRange ?? '', yRange: r, kind: v.kind ?? 'line', name: names[i] || r, marker: (v.kind ?? 'line') === 'line' ? 'circle' : null }));
    });
    return recomputeShow(app, chart);
  },
});

defineCommand('plot.show', {
  icon: 'plotShow', ko: '그래프 탭 열기', en: 'Show chart', tipKo: '고른 그래프를 탭에서 엽니다.', tipEn: 'Opens the selected chart in a tab.',
  enabled: (app) => Boolean(activeChart(app)),
  run: (app) => { const n = activeChart(app); if (n) app.openSheet?.(n); return n; },
});

defineCommand('plot.labels', {
  icon: 'plotLabels', ko: '제목과 축 이름…', en: 'Title and labels…', tipKo: '그래프 제목과 가로·세로 축 이름을 씁니다.', tipEn: 'Sets the chart title and the X and Y axis labels.',
  enabled: (app) => Boolean(activeChart(app)),
  run: async (app, context = {}) => {
    const name = activeChart(app); const doc = app.doc(); const p = doc.get(name).props;
    const v = context.title != null ? context : await app.form({ ko: '제목과 축 이름', en: 'Title and labels', icon: 'plotLabels', fields: [
      { key: 'title', kind: 'string', ko: '제목', en: 'Title', value: p.Title },
      { key: 'xLabel', kind: 'string', ko: '가로축 이름', en: 'X axis label', value: p.XLabel },
      { key: 'yLabel', kind: 'string', ko: '세로축 이름', en: 'Y axis label', value: p.YLabel },
    ] });
    if (!v) return null;
    app.transact(T(app, '제목과 축 이름', 'Title and labels'), () => { doc.setProp(name, 'Title', v.title ?? ''); doc.setProp(name, 'XLabel', v.xLabel ?? ''); doc.setProp(name, 'YLabel', v.yLabel ?? ''); });
    return recomputeShow(app, name, { open: false });
  },
});

defineCommand('plot.axes', {
  icon: 'plotAxes', ko: '축 범위와 눈금…', en: 'Axes and scales…', tipKo: '가로·세로 범위(자동 또는 최소·최대)와 로그 눈금을 정합니다.', tipEn: 'Sets the X and Y ranges (automatic or minimum and maximum) and logarithmic scales.',
  enabled: (app) => Boolean(activeChart(app)),
  run: async (app, context = {}) => {
    const name = activeChart(app); const doc = app.doc(); const p = doc.get(name).props;
    const v = context.autoX != null ? context : await app.form({ ko: '축 범위와 눈금', en: 'Axes and scales', icon: 'plotAxes', fields: [
      { key: 'autoX', kind: 'bool', ko: '가로 범위 자동', en: 'Automatic X range', value: p.AutoX !== false },
      { key: 'xMin', kind: 'float', ko: '가로 최소', en: 'X minimum', value: p.XMin },
      { key: 'xMax', kind: 'float', ko: '가로 최대', en: 'X maximum', value: p.XMax },
      { key: 'xLog', kind: 'bool', ko: '가로 로그 눈금', en: 'Logarithmic X', value: Boolean(p.XLog) },
      { key: 'autoY', kind: 'bool', ko: '세로 범위 자동', en: 'Automatic Y range', value: p.AutoY !== false },
      { key: 'yMin', kind: 'float', ko: '세로 최소', en: 'Y minimum', value: p.YMin },
      { key: 'yMax', kind: 'float', ko: '세로 최대', en: 'Y maximum', value: p.YMax },
      { key: 'yLog', kind: 'bool', ko: '세로 로그 눈금', en: 'Logarithmic Y', value: Boolean(p.YLog) },
    ] });
    if (!v) return null;
    app.transact(T(app, '축 범위', 'Axes'), () => {
      for (const [k, key] of [['autoX', 'AutoX'], ['xMin', 'XMin'], ['xMax', 'XMax'], ['xLog', 'XLog'], ['autoY', 'AutoY'], ['yMin', 'YMin'], ['yMax', 'YMax'], ['yLog', 'YLog']]) if (v[k] != null) doc.setProp(name, key, v[k]);
    });
    return recomputeShow(app, name, { open: false });
  },
});

const toggle = (key) => async (app) => {
  const name = activeChart(app); const doc = app.doc();
  app.transact(key, () => doc.setProp(name, key, doc.get(name).props[key] === false));
  await app.recompute?.();
  return doc.get(name).props[key];
};
defineCommand('plot.grid', {
  icon: 'plotGrid', ko: '격자 켜기/끄기', en: 'Toggle grid', tipKo: '그래프의 격자선을 켜거나 끕니다.', tipEn: 'Shows or hides the chart’s grid lines.',
  enabled: (app) => Boolean(activeChart(app)), checked: (app) => { const n = activeChart(app); return Boolean(n && app.doc().get(n).props.Grid !== false); },
  run: toggle('Grid'),
});
defineCommand('plot.legend', {
  icon: 'plotLegend', ko: '범례 켜기/끄기', en: 'Toggle legend', tipKo: '그래프의 범례를 켜거나 끕니다(위치는 속성에서).', tipEn: 'Shows or hides the chart’s legend (its position is a property).',
  enabled: (app) => Boolean(activeChart(app)), checked: (app) => { const n = activeChart(app); return Boolean(n && app.doc().get(n).props.Legend !== false); },
  run: toggle('Legend'),
});

/** The SVG of a chart (recomputed first). */
export async function chartSvgText(app, name) {
  await app.recompute?.();
  const r = app.doc().results.get(name);
  return r?.chart ? chartSvg(r.chart) : null;
}

defineCommand('plot.save', {
  icon: 'plotSave', ko: '그래프 저장…', en: 'Save chart…', tipKo: '그래프를 PNG 그림이나 SVG 벡터 파일로 저장합니다.', tipEn: 'Saves the chart as a PNG picture or an SVG vector file.',
  enabled: (app) => Boolean(activeChart(app)),
  run: async (app, context = {}) => {
    const name = activeChart(app);
    let format = context.format ?? null;
    if (!format) {
      const v = await app.form({ ko: '그래프 저장', en: 'Save chart', icon: 'plotSave', fields: [{ key: 'format', kind: 'enum', ko: '형식', en: 'Format', value: 'png', options: [{ value: 'png', ko: 'PNG 그림', en: 'PNG picture' }, { value: 'svg', ko: 'SVG 벡터', en: 'SVG vector' }] }] });
      if (!v) return null;
      format = v.format;
    }
    const svg = await chartSvgText(app, name);
    if (!svg) return null;
    const label = app.doc().get(name).label || 'Chart';
    if (format === 'svg') return app.saveFile(`${label}.svg`, svg, 'image/svg+xml', 'svg');
    const png = await svgToPng(svg);
    return app.saveFile(`${label}.png`, png, 'image/png', 'png');
  },
});

defineCommand('plot.print', {
  icon: 'plotPrint', ko: '그래프 인쇄', en: 'Print chart', tipKo: '그래프를 프로그램의 인쇄 창에서 미리 보고 인쇄합니다.', tipEn: 'Previews and prints the chart in the program’s print window.',
  enabled: (app) => Boolean(activeChart(app)),
  run: async (app) => {
    const name = activeChart(app);
    const svg = await chartSvgText(app, name);
    if (!svg) return null;
    const r = app.doc().results.get(name).chart;
    const png = await svgToPng(svg, 2);
    const image = `data:image/png;base64,${toB64(png)}`;
    return app.popups?.open('print', { title: app.doc().get(name).label, image, imageWidth: r.width * 2, imageHeight: r.height * 2, setup: {} });
  },
});

function toB64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); }

// ───────────────────────── workbench

defineWorkbench('plot', {
  icon: 'plotWorkbench', ko: '그래프', en: 'Plot', order: 98,
  toolbars: [
    { id: 'plot.make', ko: '그래프 만들기', en: 'Make charts', items: ['plot.chart', 'plot.series', 'plot.fromSheet', 'plot.show'] },
    { id: 'plot.style', ko: '그래프 모양', en: 'Chart style', items: ['plot.labels', 'plot.axes', 'plot.grid', 'plot.legend'] },
    { id: 'plot.output', ko: '내보내기', en: 'Output', items: ['plot.save', 'plot.print'] },
  ],
  menus: [
    { id: 'plot', ko: '그래프', en: 'Plot', items: ['plot.chart', 'plot.series', 'plot.fromSheet', 'plot.show', '-', 'plot.labels', 'plot.axes', 'plot.grid', 'plot.legend', '-', 'plot.save', 'plot.print'] },
  ],
});

// ───────────────────────── app.plot(…) for JavaScript scripts and macros

/**
 * app.plot(x, y, { name, kind, color, style, marker, chart }) → the series' name (draws into the last chart, made
 * when there is none), and app.plot.figure(title), .title / .xlabel / .ylabel / .grid / .legend / .xlim / .ylim /
 * .xscale / .yscale, .svg(), .save(format), .show().
 */
export function makePlotApi(app) {
  const doc = () => { const d = app.doc?.(); if (!d) throw new Error('no document'); return d; };
  const after = async (out) => { await app.recompute?.(); return out; };
  const call = (method, args) => app.transact(`plot.${method}`, () => plotCall(doc(), method, args));
  const plot = (x, y, opts = {}) => after(call('plot', { ...opts, x, y: y ?? null, chart: opts.chart ?? null }));
  plot.figure = (title = '') => after(call('figure', { title }));
  for (const k of ['title', 'xlabel', 'ylabel', 'grid', 'legend']) plot[k] = (value, chart = null) => after(call('set', { key: k, value: value ?? (k === 'grid' || k === 'legend' ? true : ''), chart }));
  plot.xlim = (min = null, max = null, chart = null) => after(call('limits', { axis: 'x', min, max, chart }));
  plot.ylim = (min = null, max = null, chart = null) => after(call('limits', { axis: 'y', min, max, chart }));
  plot.xscale = (value, chart = null) => after(call('scale', { axis: 'x', value, chart }));
  plot.yscale = (value, chart = null) => after(call('scale', { axis: 'y', value, chart }));
  plot.charts = () => plotCall(doc(), 'list');
  plot.svg = async (chart = null) => chartSvgText(app, chart ?? plotCall(doc(), 'list').at(-1));
  plot.show = (chart = null) => { const n = chart ?? plotCall(doc(), 'list').at(-1); if (n) app.openSheet?.(n); return n; };
  plot.save = (format = 'png', chart = null) => { if (chart) app.select?.([chart]); return app.run?.('plot.save', { format }); };
  return plot;
}

export const PLOT_LOADED = true;
