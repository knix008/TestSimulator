// The presentation's charts: every kind, series types and the second axis, trendlines, error bars, labels, axes,
// options, colours, quick layouts, rows swapped with columns (loaded by test/checks.js, which passes its helpers).
import { kit } from './checks-slide-plus.js';

export default function checks(h) {
  const { expect } = h;
  const { deck, run, sel, same, field, inDialog } = kit(h);
  const G = 'slide charts';
  const made = async (kind = 'column', more = {}) => {
    const e = await deck();
    e.insert({ type: 'chart', x: 60, y: 60, w: 560, h: 340, chart: { kind, title: 'T', legend: 'bottom', stacked: false, categories: ['A', 'B', 'C', 'D'], series: [{ name: 'S1', values: [4, 2, 3, 5] }, { name: 'S2', values: [40, 70, 10, 30] }, { name: 'S3', values: [1, 2, 2, 1] }], ...more } });
    return e;
  };
  const c = () => sel().chart;
  const svg = (e) => e.canvas.querySelector(`.sp-el[data-id="${sel().id}"] svg`);
  const set = (box, q, v) => { const x = box.querySelector(q); if (x.type === 'checkbox') x.checked = v; else x.value = String(v); x.dispatchEvent(new Event('input', { bubbles: true })); x.dispatchEvent(new Event('change', { bubbles: true })); };

  return [
    [G, 'sl.chartType', 'draws every kind and keeps it in every file', async () => {
      const e = await made();
      const { SHEET_CHART_KINDS } = await import(new URL('./office/chartx.js', document.querySelector('script[type="module"]').src).href);
      const { chartKind } = await import(new URL('./slide/chartdata.js', document.querySelector('script[type="module"]').src).href);
      expect(SHEET_CHART_KINDS.length >= 31, 'kinds');
      const { id: _id, ...own } = sel(); const base = JSON.stringify(own);
      const looks = new Set();
      for (const kind of SHEET_CHART_KINDS) {
        if (kind !== SHEET_CHART_KINDS[0]) e.insert(JSON.parse(base));
        await run('sl.chartType', { values: { kind } });
        expect(chartKind(c()) === kind, () => `${kind}: ${JSON.stringify(c())}`);
        const drawn = svg(e)?.innerHTML ?? '';
        expect(drawn.length > 300 && !drawn.includes('NaN'), () => `${kind} is not drawn: ${drawn.slice(0, 300)}`);
        looks.add(drawn);
      }
      expect(looks.size === SHEET_CHART_KINDS.length, () => `${SHEET_CHART_KINDS.length - looks.size} kinds look like another`);
      await same((p) => { const got = p.slides[0].elements.map((x) => chartKind(x.chart)).join(); return got === SHEET_CHART_KINDS.join() || got; }, 'the kinds');
    }],
    [G, 'sl.chartSeries', 'a series becomes a line on a second axis', async () => {
      const e = await made();
      await inDialog('sl.chartSeries', (box) => { set(box, '[data-chx-ser="1"] [data-chx-s="type"]', 'line'); set(box, '[data-chx-ser="1"] [data-chx-s="secondary"]', true); set(box, '[data-chx-ser="1"] [data-chx-s="smooth"]', true); });
      expect(c().kind === 'combo' && c().seriesOptions[1].type === 'line' && c().seriesOptions[1].secondary, () => JSON.stringify(c()));
      expect([...svg(e).querySelectorAll('path')].some((p) => p.getAttribute('d').includes('C')), 'no smooth line');
      await same((p) => { const o = p.slides[0].elements[0].chart; return (o.kind === 'combo' && o.seriesOptions[1].secondary && o.seriesOptions[1].smooth) || o; }, 'the second axis');
    }],
    [G, 'sl.chartTrendline', 'adds a trendline with its equation', async () => {
      const e = await made();
      const before = svg(e).innerHTML.length;
      await inDialog('sl.chartTrendline', (box) => { set(box, '[data-chx-t="series"]', '0'); set(box, '[data-chx-t="type"]', 'linear'); set(box, '[data-chx-t="eq"]', true); });
      expect(c().seriesOptions[0].trendline?.showEquation && svg(e).innerHTML.length > before && svg(e).textContent.includes('y ='), () => svg(e).textContent);
      await same((p) => { const o = p.slides[0].elements[0].chart.seriesOptions?.[0]?.trendline; return (o?.type === 'linear' && o.showEquation) || o; }, 'the trendline');
    }],
    [G, 'sl.chartErrorBars', 'error bars, also with amounts of their own for each point', async () => {
      const e = await made();
      const lines = svg(e).querySelectorAll('line').length;
      await inDialog('sl.chartErrorBars', (box) => { set(box, '[data-chx-e="series"]', '0'); set(box, '[data-chx-e="type"]', 'custom'); set(box, '[data-chx-e="plus"]', '1, 2, 1, 2'); set(box, '[data-chx-e="minus"]', '1'); });
      expect(c().seriesOptions[0].errorBars?.plus === '1, 2, 1, 2' && svg(e).querySelectorAll('line,path').length > lines, () => JSON.stringify(c().seriesOptions));
      await same((p) => { const o = p.slides[0].elements[0].chart.seriesOptions?.[0]?.errorBars; return o?.plus === '1, 2, 1, 2' || o; }, 'the error bars');
    }],
    [G, 'sl.chartDataLabels', 'labels with value and category in the middle', async () => {
      const e = await made();
      await inDialog('sl.chartDataLabels', (box) => { set(box, '[data-chx-l="on"]', true); set(box, '[data-chx-l="category"]', true); set(box, '[data-chx-l="position"]', 'center'); set(box, '[data-chx-l="numFmt"]', '0.00'); });
      expect(c().dataLabels === true && c().labels.position === 'center' && /A, 4\.00|4\.00/.test(svg(e).textContent), () => svg(e).textContent);
      await same((p) => { const o = p.slides[0].elements[0].chart; return (o.dataLabels && o.labels?.numFmt === '0.00' && o.labels.category) || o; }, 'the labels');
    }],
    [G, 'sl.chartAxes', 'ends, steps, log scale, titles and a turned axis', async () => {
      await made();
      await inDialog('sl.chartAxes', (box) => { set(box, '[data-chx-a="value.min"]', 1); set(box, '[data-chx-a="value.max"]', 1000); set(box, '[data-chx-a="value.log"]', 10); set(box, '[data-chx-a="value.title"]', 'Up'); set(box, '[data-chx-a="category.title"]', 'Across'); set(box, '[data-chx-a="category.reverse"]', true); });
      expect(c().yMin === 1 && c().yMax === 1000 && c().yTitle === 'Up' && c().xTitle === 'Across' && c().axes.value.log === 10 && c().axes.category.reverse, () => JSON.stringify(c()));
      await same((p) => { const o = p.slides[0].elements[0].chart; return (o.yMax === 1000 && o.axes?.value?.log === 10 && o.axes.category.reverse && o.xTitle === 'Across') || o; }, 'the axes');
    }],
    [G, 'sl.chartOptions', 'fills of the chart and its plot; totals of a waterfall', async () => {
      const e = await made('waterfall');
      await inDialog('sl.chartOptions', (box) => { set(box, '[data-chx-o="fill"]', '#ffeecc'); set(box, '[data-chx-o="fillOn"]', true); set(box, '[data-chx-o="totals"]', '4'); });
      expect(c().fill === '#ffeecc' && c().totals.join() === '3' && svg(e).innerHTML.includes('#ffeecc'), () => JSON.stringify(c()));
      await same((p) => { const o = p.slides[0].elements[0].chart; return (o.fill === '#ffeecc' && o.totals?.join() === '3') || o; }, 'the options');
    }],
    [G, 'sl.chartColors', 'colour sets: shades of an accent, and the theme again', async () => {
      const e = await made();
      await run('sl.chartColors', { values: { set: 'accent2' } });
      const own = c().series.map((s) => s.color);
      expect(new Set(own).size === 3 && svg(e).innerHTML.includes(own[1]), () => own.join());
      await run('sl.chartColors', { values: { set: 'theme' } });
      expect(c().series.every((s) => !s.color), 'the theme colours did not come back');
      await run('sl.chartType', { values: { kind: 'pie' } }); await run('sl.chartColors', { values: { set: 'gray' } });
      expect(svg(e).innerHTML.includes('#6b6b6b'), 'the slices keep their colours');
    }],
    [G, 'sl.chartLayout', 'a quick layout sets legend, labels and titles', async () => {
      await made();
      await run('sl.chartLayout', { values: { layout: 'full' } });
      expect(c().legend === 'top' && c().dataLabels && c().xTitle && c().yTitle, () => JSON.stringify(c()));
      await run('sl.chartLayout', { values: { layout: 'bare' } });
      expect(c().legend === 'none' && c().noGrid && !c().dataLabels && !c().xTitle, () => JSON.stringify(c()));
    }],
    [G, 'sl.chartSwap', 'series become categories', async () => {
      await made(); await run('sl.chartSwap');
      expect(c().categories.join() === 'S1,S2,S3' && c().series.map((s) => s.name).join() === 'A,B,C,D' && c().series[0].values.join() === '4,40,1', () => JSON.stringify(c()));
    }],
    [G, 'sl.chart', 'the format panel sets kind, trendline and gridlines', async () => {
      await made();
      h.app().showPanel?.('right'); document.querySelector('[data-panel-tab="right:format"]')?.click();
      await field('chartType', 'barStacked');
      expect(c().kind === 'bar' && c().stacked, () => JSON.stringify(c()));
      await field('chxGrid', false);
      expect(c().noGrid === true, () => JSON.stringify(c()));
    }],
    [G, 'sl.chart', 'x values of a scatter chart are edited as the first row', async () => {
      const e = await deck();
      await inDialog('sl.chart', (box) => { box.querySelector('[data-kind="scatter"]').click(); set(box, '[data-c="data"]', '\t1\t5\t20\nP\t3\t4\t5'); });
      expect(e.canvas.querySelectorAll(`.sp-el[data-id="${sel().id}"] circle`).length === 3, 'points');
      await same((p) => { const o = p.slides[0].elements[0].chart; return (o.series[0].xValues ?? o.categories.map(Number)).join() === '1,5,20' || o; }, 'the x values');
    }],
  ];
}
