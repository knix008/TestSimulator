// The spreadsheet's extended charts: their command checks (loaded by test/checks.js, which passes its
// helpers). Each check: [group, command id, what it shows, async fn, opts?]. The dialogs here are in-page
// dialogs, so every check runs on the desktop as well.
export default function checks(h) {
  const { app, expect, until, settle, exec, dialogBox, press, closeOffice } = h;

  const ed = () => app().activeEditor('sheet');
  const DATA = [['Month', 'Sales', 'Cost', 'Units'], ['Jan', '10', '6', '3'], ['Feb', '14', '7', '5'], ['Mar', '9', '8', '2'], ['Apr', '18', '9', '6'], ['May', '21', '10', '7']];
  const put = (rows) => ed().apply('test', [{ op: 'setMany', sheet: ed().sheetIndex, r: 0, c: 0, rows }]);
  const chart = () => ed()?.sheet.charts?.[0];
  const svg = () => ed().el.querySelector('.sheet-chart svg');

  async function sheetFresh(rows = DATA) {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => ed(), 6000, 'the sheet editor');
    if (rows) await put(rows);
    e.select(0, 0);
    await settle();
    return e;
  }
  /** A sheet with one selected chart of `type` over A1:D6. */
  async function withChart(type = 'column', extra = {}) {
    const e = chart() ? ed() : await sheetFresh();
    const id = chart()?.id ?? 'cx1';
    const { categories, series, computed, ...base } = chart() ?? {};
    void categories; void series; void computed;
    const keep = Object.fromEntries(Object.entries(base).filter(([k]) => ['id', 'x', 'y', 'w', 'h'].includes(k)));
    await e.apply('test', [{ op: 'chart', sheet: 0, id, chart: { id, type, title: 'Sales', data: 'A1:D6', headers: true, legend: 'right', x: 300, y: 10, w: 420, h: 260, ...keep, ...extra } }]);
    e.selectObject({ kind: 'chart', id });
    await settle();
    return e;
  }
  async function withDialog(id, answer, button = 'ok') {
    const done = exec(id);
    const box = await dialogBox();
    await answer(box);
    press(box, button);
    await done;
    await settle();
  }
  const setField = (box, sel, value) => {
    const el = box.querySelector(sel);
    expect(el, `no field ${sel}`);
    if (el.type === 'checkbox') el.checked = Boolean(value); else el.value = String(value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', { bubbles: true }));
  };
  const drawn = (test, what) => until(() => { const s = svg(); return s && test(s) ? s : null; }, 4000, what);

  return [
    ['sheet', 'sh.chartPoints', 'the line of a series and the colour of one point', async () => {
      await withChart('line');
      await withDialog('sh.chartPoints', (box) => {
        setField(box, '[data-chx-p="width"]', 5); setField(box, '[data-chx-p="dash"]', 'dash');
        setField(box, '[data-chx-p="series"]', '1');
        setField(box, '[data-chx-p="color"][data-i="2"]', '#ff0000');
      });
      const o = chart().seriesOptions;
      expect(o[0].width === 5 && o[0].dash === 'dash' && JSON.stringify(o[1].points) === '{"2":"#ff0000"}', () => JSON.stringify(o));
      await drawn((s) => s.querySelector('path[stroke-dasharray="8 4"][stroke-width="5.0"]'), 'the broken line');
      await withChart('column', { seriesOptions: [{ points: { 2: '#ff0000' } }] });
      await drawn((s) => s.querySelectorAll('rect[fill="#ff0000"]').length === 1, 'the red column');
    }],
    ['sheet', 'sh.chartData', 'each series from cells of its own or values', async () => {
      await withChart('column');
      const n = chart().series.length;
      await withDialog('sh.chartData', (box) => {
        box.querySelector('[data-chx-d="add"]').click();
        setField(box, `[data-chx-d="name"][data-i="${n}"]`, 'Plan');
        setField(box, `[data-chx-d="values"][data-i="${n}"]`, '5, 6, 7, 8, 9');
        box.querySelector('[data-chx-d="remove"][data-i="0"]').click();
      });
      const c = chart();
      expect(c.series.length === n && c.series.at(-1).name === 'Plan' && c.series.at(-1).values[4] === 9 && c.seriesRefs.length === n, () => JSON.stringify(c.series));
    }],
    ['sheet', 'sh.chartSwap', 'makes the rows the series', async () => {
      await withChart('column');
      await exec('sh.chartSwap');
      await until(() => chart().seriesInRows && chart().series.length === 5 && chart().series[0].name === 'Jan', 3000, () => 'the rows as series');
    }],
    ['sheet', 'sh.chartColors', 'gives the series the colours of a palette', async () => {
      await withChart('column');
      await exec('sh.chartColors');
      const item = await until(() => [...document.querySelectorAll('.popup-menu .menu-item')].at(-1), 3000, 'the palettes');
      item.click();
      await drawn((s) => s.querySelector('rect[fill="#0072b2"]'), 'the colour');
      expect(chart().colors[1] === '#e69f00', () => JSON.stringify(chart().colors));
    }, { inPage: true }],
    ['sheet', 'sh.chartMove', 'takes the chart to a sheet of its own; its data stay where they are', async () => {
      const e = await withChart('column');
      await withDialog('sh.chartMove', () => {});
      await until(() => e.book.sheets.length === 2 && e.sheetIndex === 1 && chart()?.series?.length === 3, 4000, 'the chart on the new sheet');
      expect(!e.book.sheets[0].charts.length && chart().data.includes('!') && chart().series[0].values[1] === 14, () => JSON.stringify(chart()));
      await closeOffice('sheet');
    }],
    ['sheet', 'sh.chartOptions', 'a table below the plot, deep columns, gaps, drop and high-low lines, up/down bars', async () => {
      await withChart('column');
      await withDialog('sh.chartOptions', (box) => { for (const k of ['dataTable', 'depth']) setField(box, `[data-chx-o="${k}"]`, true); setField(box, '[data-chx-o="gapWidth"]', 20); setField(box, '[data-chx-o="overlap"]', 50); });
      await drawn((s) => s.querySelector('.chart-table') && s.querySelectorAll('.chart-depth').length === 15, 'the table and the deep columns');
      expect(svg().querySelector('.chart-table').textContent.includes('Units') && chart().gapWidth === 20, () => svg().querySelector('.chart-table').textContent);
      await withChart('line', { dropLines: true, hiLowLines: true, upDownBars: true });
      await drawn((s) => ['drop', 'hilow', 'updown'].every((k) => s.querySelectorAll(`.chart-${k}`).length === 5), 'the lines');
      await withChart('pie', { depth: true });
      await drawn((s) => s.querySelector('.chart-depth path'), 'the deep pie');
    }],
    ['sheet', 'sh.chartSeries', 'puts a series on the secondary axis as a line: a combo chart with two value axes', async () => {
      const e = await sheetFresh();
      await withChart('column');
      await withDialog('sh.chartSeries', (box) => {
        const row = box.querySelector('[data-chx-ser="2"]');
        expect(row, 'no row for the third series');
        setField(row, '[data-chx-s="type"]', 'line');
        setField(row, '[data-chx-s="secondary"]', true);
        setField(row, '[data-chx-s="smooth"]', true);
      });
      const c = chart();
      expect(c.type === 'combo' && c.seriesOptions?.[0]?.type === 'column' && c.seriesOptions?.[2]?.type === 'line' && c.seriesOptions[2].secondary && c.seriesOptions[2].smooth, () => JSON.stringify(c.seriesOptions));
      // Two columns, a smooth line and labels on the right-hand axis.
      const s = await drawn((x) => x.querySelectorAll('rect').length > 10 && /C[\d.]/.test(x.innerHTML), 'the combo drawn');
      const right = [...s.querySelectorAll('text[text-anchor="start"]')].filter((t) => Number(t.getAttribute('x')) > 200 && /^-?[\d.,]+[KMB%]?$/.test(t.textContent));
      expect(right.length >= 3, () => `secondary axis labels: ${right.length}`);
      void e;
    }],
    ['sheet', 'sh.chartTrendline', 'adds a polynomial trendline with its equation and R²', async () => {
      await withChart('scatter');
      await withDialog('sh.chartTrendline', (box) => {
        setField(box, '[data-chx-t="series"]', '0');
        setField(box, '[data-chx-t="type"]', 'polynomial');
        setField(box, '[data-chx-t="order"]', '2');
        setField(box, '[data-chx-t="eq"]', true);
        setField(box, '[data-chx-t="r2"]', true);
      });
      const t = chart().seriesOptions?.[0]?.trendline;
      expect(t?.type === 'polynomial' && t.order === 2 && t.showEquation && t.showR2 && !chart().seriesOptions?.[1]?.trendline, () => JSON.stringify(chart().seriesOptions));
      await drawn((x) => x.querySelector('path.trendline') && x.textContent.includes('R² = ') && /y = .*x\^2/.test(x.textContent), 'the trendline with its labels');
    }],
    ['sheet', 'sh.chartErrorBars', 'adds percentage error bars to every series', async () => {
      await withChart('column');
      await withDialog('sh.chartErrorBars', (box) => {
        setField(box, '[data-chx-e="series"]', 'all');
        setField(box, '[data-chx-e="type"]', 'percent');
        setField(box, '[data-chx-e="value"]', '10');
      });
      const so = chart().seriesOptions ?? [];
      expect(so.length === 3 && so.every((o) => o.errorBars?.type === 'percent' && o.errorBars.value === 10), () => JSON.stringify(so));
      await drawn((x) => x.querySelectorAll('path.error-bar').length === 15, 'fifteen error bars');
    }],
    ['sheet', 'sh.chartDataLabels', 'shows values and category names on the points', async () => {
      await withChart('line');
      expect(!app().commands['sh.chartDataLabels'].checked(), 'checked before');
      await withDialog('sh.chartDataLabels', (box) => {
        setField(box, '[data-chx-l="on"]', true);
        setField(box, '[data-chx-l="category"]', true);
        setField(box, '[data-chx-l="position"]', 'above');
      });
      const l = chart().dataLabels;
      expect(l?.value && l.category && l.position === 'above', () => JSON.stringify(l));
      expect(app().commands['sh.chartDataLabels'].checked(), 'not checked after');
      await drawn((x) => x.textContent.includes('Apr, 18'), 'the labels');
    }],
    ['sheet', 'sh.chartAxes', 'sets the value axis bounds, unit, format and titles', async () => {
      await withChart('column');
      await withDialog('sh.chartAxes', (box) => {
        setField(box, '[data-chx-a="value.min"]', '0');
        setField(box, '[data-chx-a="value.max"]', '40');
        setField(box, '[data-chx-a="value.major"]', '8');
        setField(box, '[data-chx-a="value.numFmt"]', '0.0');
        setField(box, '[data-chx-a="value.title"]', 'Amount');
        setField(box, '[data-chx-a="category.title"]', 'Month');
        setField(box, '[data-chx-a="value.gridlines"]', false);
      });
      const a = chart().axes;
      expect(a?.value?.min === 0 && a.value.max === 40 && a.value.major === 8 && a.value.numFmt === '0.0' && a.value.title === 'Amount' && a.value.gridlines === false && a.category?.title === 'Month', () => JSON.stringify(a));
      await drawn((x) => ['0.0', '8.0', '16.0', '24.0', '32.0', '40.0', 'Amount', 'Month'].every((s) => x.textContent.includes(s)), 'the axis');
    }],
    ['sheet', 'sh.chartOptions', 'sets histogram bins and the chart fill', async () => {
      await withChart('histogram');
      await withDialog('sh.chartOptions', (box) => {
        setField(box, '[data-chx-o="binMode"]', 'count');
        setField(box, '[data-chx-o="binCount"]', '4');
        setField(box, '[data-chx-o="fillOn"]', true);
        setField(box, '[data-chx-o="fill"]', '#fff2cc');
        setField(box, '[data-chx-o="legend"]', 'none');
      });
      const c = chart();
      expect(c.binning?.mode === 'count' && c.binning.count === 4 && c.fill === '#fff2cc' && c.legend === 'none', () => JSON.stringify({ binning: c.binning, fill: c.fill, legend: c.legend }));
      await drawn((x) => x.querySelector('rect[fill="#fff2cc"]') && x.querySelectorAll('rect[fill="#4472c4"]').length === 4, 'four bins on the fill');
    }],
    ['sheet', 'sh.pivotChart', 'charts a pivot table and follows its field changes', async () => {
      const e = await sheetFresh([['Region', 'Item', 'Sales'], ['East', 'Pen', '10'], ['East', 'Ink', '7'], ['West', 'Pen', '5'], ['West', 'Ink', '3']]);
      await e.apply('test', [{ op: 'pivot', sheet: 0, id: '', pivot: { source: 'A1:C5', r: 0, c: 5, rows: ['Region'], values: [{ field: 'Sales', func: 'sum' }] } }]);
      e.select(1, 5);
      await settle();
      expect(app().commands['sh.pivotChart'].enabled(), 'not enabled in the pivot table');
      await exec('sh.pivotChart');
      const c = await until(() => chart(), 3000, 'the pivot chart');
      expect(c.pivot === e.sheet.pivots[0].id && JSON.stringify(c.categories) === '["East","West"]' && c.series[0].values.join() === '17,8', () => JSON.stringify({ data: c.data, cats: c.categories, series: c.series }));
      // A second row field: the chart takes the inner items and leaves the subtotals out.
      const p = e.sheet.pivots[0];
      await e.apply('test', [{ op: 'pivot', sheet: 0, id: p.id, pivot: { ...p, rows: ['Region', 'Item'] } }]);
      await until(() => chart().series[0].values.join() === '7,10,3,5', 3000, `the chart following the pivot (${JSON.stringify(chart().series?.[0]?.values)})`);
      await drawn((x) => x.textContent.includes('Ink'), 'the new categories drawn');
    }],
    ['sheet', 'sh.chart', 'offers every chart kind, each drawn with its own picture', async () => {
      await sheetFresh();
      await withChart('column');
      const kinds = ['columnPercent', 'barPercent', 'lineStacked', 'linePercent', 'areaPercent', 'combo', 'stockHLC', 'stockOHLC', 'histogram', 'pareto', 'boxWhisker', 'waterfall', 'funnel', 'treemap', 'sunburst', 'bubble', 'radarFilled', 'heatmap', 'pieExploded', 'surface', 'surfaceWire', 'contour', 'contourWire'];
      await withDialog('sh.editChart', async (box) => {
        for (const k of kinds) expect(box.querySelector(`[data-ch-kind="${k}"] svg`), `no button for ${k}`);
        const glyphs = new Set(kinds.map((k) => box.querySelector(`[data-ch-kind="${k}"] svg`).innerHTML));
        expect(glyphs.size === kinds.length, `${kinds.length - glyphs.size} kinds share a picture`);
        box.querySelector('[data-ch-kind="waterfall"]').click();
        await until(() => box.querySelector('.chart-preview svg'), 2000, 'the preview');
      }, 'cancel');
      for (const k of kinds) {
        await withChart(k, k === 'waterfall' ? { totals: [4] } : {});
        await drawn((x) => x.querySelectorAll('rect, path, circle, polygon, line').length > 4, `the ${k} chart`);
      }
    }],
  ];
}
