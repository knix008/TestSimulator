// Plot workbench: tick values (linear and log), histogram bins, the SVG of a chart (axes, ticks, one path per
// series), formulas of x, spreadsheet ranges and the chart objects built in a document.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { COMMANDS } from '../../src/wb/registry.js';
import { niceTicks, logTicks, histogram, chartSvg, chartScales, formatTick, SERIES_COLORS } from '../../src/ui/chart.js';
import { compileFormula, sampleFormula, rangeCells, rangeValues, seriesData, chartSvgOf, plotCall } from '../../src/wb/plot-lib.js';
import { SAMPLES, buildSample } from '../../src/samples/index.js';

before(async () => { await loadKernel(); });

const count = (svg, re) => (svg.match(re) ?? []).length;

test('linear ticks are round steps that cover the range', () => {
  assert.deepEqual(niceTicks(0, 10, 5), [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(niceTicks(0.3, 9.6, 5), [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(niceTicks(-1, 1, 4), [-1, -0.5, 0, 0.5, 1]);
  const t = niceTicks(0, 700, 6);
  assert.equal(t[0], 0); assert.ok(t.at(-1) >= 700); assert.ok(t.length >= 4 && t.length <= 9);
  assert.deepEqual(niceTicks(5, 5).length > 1, true, 'a flat range still gets ticks');
  assert.equal(formatTick(2500000), '2.5e6');
  assert.equal(formatTick(0.25), '0.25');
});

test('log ticks are powers of ten from the decade below to the decade above', () => {
  assert.deepEqual(logTicks(3, 4500), [1, 10, 100, 1000, 10000]);
  assert.deepEqual(logTicks(0.02, 0.5), [0.01, 0.1, 1]);
  assert.deepEqual(logTicks(10, 10), [10, 100]);
});

test('histogram bins count every value once', () => {
  const values = [1, 2, 2, 3, 3, 3, 4, 4, 4, 4];
  const h = histogram(values, 4);
  assert.deepEqual(h.edges, [1, 1.75, 2.5, 3.25, 4]);
  assert.deepEqual(h.counts, [1, 2, 3, 4]);
  assert.equal(h.counts.reduce((a, b) => a + b, 0), values.length);
});

test('a chart SVG has axes, ticks, a path per series and a legend', () => {
  const spec = {
    title: 'Two lines', xLabel: 'x', yLabel: 'y', grid: true, legend: true, width: 600, height: 400, background: '#ffffff',
    x: {}, y: {},
    series: [
      { name: 'a', kind: 'line', x: [0, 1, 2, 3], y: [0, 1, 4, 9], color: SERIES_COLORS[0], marker: 'circle' },
      { name: 'b', kind: 'line', x: [0, 1, 2, 3], y: [9, 4, 1, 0], color: SERIES_COLORS[1], lineStyle: 'dashed' },
      { name: 'c', kind: 'bar', x: [0, 1, 2, 3], y: [2, 3, 2, 3], color: SERIES_COLORS[2] },
    ],
  };
  const svg = chartSvg(spec);
  assert.match(svg, /^<svg [^>]*class="plot-chart"/);
  assert.equal(count(svg, /class="plot-series"/g), 2, 'one path for each line');
  assert.equal(count(svg, /class="plot-bars"/g), 1, 'one group of bars');
  assert.equal(count(svg, /class="plot-axes"/g), 1);
  assert.ok(count(svg, /class="tick-x"/g) >= 3);
  assert.ok(count(svg, /class="tick-y"/g) >= 3);
  assert.match(svg, /class="plot-legend"[^>]*data-count="3"/);
  assert.match(svg, /stroke-dasharray/);
  assert.match(svg, /class="plot-title"[^>]*>Two lines</);
  // Clip paths have their own ids, so two charts on one page do not share one.
  const ids = [chartSvg(spec), chartSvg(spec)].map((s) => /clipPath id="([^"]+)"/.exec(s)?.[1]);
  assert.notEqual(ids[0], ids[1]);
});

test('a log axis puts decade ticks and leaves out values that are not above zero', () => {
  const spec = { x: {}, y: { log: true }, series: [{ name: 'e', kind: 'line', x: [0, 1, 2, 3, 4], y: [0, 10, 100, 1000, 10000] }] };
  const s = chartScales(spec);
  assert.equal(s.y.log, true);
  assert.deepEqual(s.y.ticks, [10, 100, 1000, 10000]);
  const svg = chartSvg(spec);
  const labels = [...svg.matchAll(/class="tick-y"[^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(labels, ['10', '100', '1000', '10000']);
});

test('formulas of x are worked out safely', () => {
  const f = compileFormula('2*x^2 + sin(pi/2) - sqrt(16)');
  assert.equal(f(3), 15);
  assert.equal(compileFormula('-x + abs(-3)')(1), 2);
  assert.throws(() => compileFormula('alert(1)'));
  assert.throws(() => compileFormula('x +'));
  const s = sampleFormula('x*x', 0, 4, 5);
  assert.deepEqual(s.x, [0, 1, 2, 3, 4]);
  assert.deepEqual(s.y, [0, 1, 4, 9, 16]);
});

test('spreadsheet ranges become series values', () => {
  assert.deepEqual(rangeCells('A2:A4'), ['A2', 'A3', 'A4']);
  assert.deepEqual(rangeCells('$B$2:$C$3'), rangeCells('B2:C3'));
  const values = { A2: 1, A3: '2', A4: { value: 3, unit: 'mm' }, B2: 'red', B3: 'green', B4: 'blue', C2: 5, C3: '', C4: 7 };
  assert.deepEqual(rangeValues(values, 'A2:A4').numbers, [1, 2, 3]);
  assert.deepEqual(rangeValues(values, 'C2:C4').numbers, [5, null, 7]);
  const bars = seriesData({ Source: 'sheet', XRange: 'B2:B4', YRange: 'C2:C4', Kind: 'bar' }, values);
  assert.deepEqual(bars.labels, ['red', 'green', 'blue']);
  assert.deepEqual(bars.x, [0, 1, 2]);
  const line = seriesData({ Source: 'sheet', XRange: 'A2:A4', YRange: 'C2:C4' }, values);
  assert.deepEqual(line, { x: [1, 2, 3], y: [5, null, 7], labels: null });
  assert.deepEqual(seriesData({ Source: 'values', YValues: [4, 5] }).x, [1, 2]);
});

test('a chart from a spreadsheet range recomputes when a cell changes', async () => {
  const sample = SAMPLES.find((s) => s.id === 'plot-measurements');
  const doc = new CadDocument({ name: 'Plot' }); doc.kernel = rep; doc.language = 'en';
  await buildSample(sample, doc, { R: rep(), language: 'en' });
  await doc.recompute();
  const chart = doc.list().find((o) => o.type === 'plot.chart');
  let svg = chartSvgOf(doc, chart.name);
  assert.equal(count(svg, /class="plot-series"/g), 2, 'measured and theory');
  assert.match(svg, /class="plot-xlabel"[^>]*>Load \(N\)</);
  const measured = doc.results.get(chart.name).chart.series[0];
  assert.deepEqual(measured.x, [0, 100, 200, 300, 400, 500, 600, 700]);
  assert.equal(measured.y[7], 8.9);
  const sheet = doc.list().find((o) => o.type === 'spreadsheet.sheet');
  const { setCells } = await import('../../src/wb/spreadsheet.js');
  setCells(doc, sheet.name, { B9: '9.5' });
  await doc.recompute();
  assert.equal(doc.results.get(chart.name).chart.series[0].y[7], 9.5);
  svg = chartSvgOf(doc, chart.name);
  assert.ok(svg.includes('Measured'));
});

test('script calls make a chart, add series and set labels, limits and scales', async () => {
  const doc = new CadDocument({ name: 'Calls' }); doc.kernel = rep; doc.language = 'en';
  const c = plotCall(doc, 'figure', { title: 'Calls' });
  plotCall(doc, 'plot', { chart: c, x: [1, 2, 3], y: [10, 100, 1000], name: 'p' });
  plotCall(doc, 'plot', { chart: c, y: [1, 2, 2, 3, 3, 3], kind: 'histogram', bins: 3, name: 'h' });
  plotCall(doc, 'set', { chart: c, key: 'xlabel', value: 'n' });
  plotCall(doc, 'limits', { chart: c, axis: 'x', min: 0, max: 5 });
  plotCall(doc, 'scale', { chart: c, axis: 'y', value: 'log' });
  await doc.recompute();
  const info = plotCall(doc, 'info', { chart: c });
  assert.equal(info.series, 2); assert.equal(info.error, null);
  const r = doc.results.get(c).chart;
  assert.equal(r.xLabel, 'n'); assert.equal(r.y.log, true); assert.equal(r.x.min, 0); assert.equal(r.x.max, 5);
  assert.deepEqual(r.series[1].y, [1, 2, 3], 'histogram counts');
  assert.deepEqual(plotCall(doc, 'list'), [c]);
  plotCall(doc, 'clear', { chart: c });
  assert.equal(doc.list().filter((o) => o.type === 'plot.series').length, 0);
});

test('the Plot workbench commands are there', () => {
  for (const id of ['plot.chart', 'plot.series', 'plot.fromSheet', 'plot.show', 'plot.labels', 'plot.axes', 'plot.grid', 'plot.legend', 'plot.save', 'plot.print']) assert.ok(COMMANDS.get(id), id);
});
