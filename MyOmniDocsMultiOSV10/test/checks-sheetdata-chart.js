// Checks for the chart gaps: true 3-D charts, pie of pie and bar of pie, stock with volume, filled maps, the chart
// style gallery, quick layouts, chart templates (.crtx) and copying a chart as a picture, in the spreadsheet and
// on slides (loaded by test/checks.js, which passes its helpers). Each check: [group, command id, what it shows,
// async fn, opts?]. The dialogs are in-page dialogs, so the checks run on the desktop too, except those that need
// the browser's file pickers (WEB).
export default function checks(h) {
  const { app, expect, until, settle, exec, dialogBox, press, closeOffice, fakeSave, fakeOpen, catchClipboardWrites, WEB } = h;

  const ed = () => app().activeEditor('sheet');
  const DATA = [['Month', 'Sales', 'Cost', 'Units'], ['Jan', '10', '6', '3'], ['Feb', '14', '7', '5'], ['Mar', '9', '8', '2'], ['Apr', '18', '9', '6'], ['May', '21', '10', '7']];
  const chart = () => ed()?.sheet.charts?.[0];
  const svg = () => ed().el.querySelector('.sheet-chart svg');
  const TEMPLATES = 'myomnidocs.chartTemplates';

  async function sheetFresh(rows = DATA) {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => ed(), 6000, 'the sheet editor');
    await e.apply('test', [{ op: 'setMany', sheet: 0, r: 0, c: 0, rows }]);
    e.select(0, 0);
    await settle();
    return e;
  }
  /** A new sheet with one selected chart of `type` over A1:D6. */
  async function withChart(type = 'column', extra = {}, rows = DATA) {
    const e = await sheetFresh(rows);
    const data = `A1:${String.fromCharCode(64 + rows[0].length)}${rows.length}`;
    await e.apply('test', [{ op: 'chart', sheet: 0, id: 'cx1', chart: { id: 'cx1', type, title: 'Sales', data, headers: true, legend: 'right', x: 300, y: 10, w: 420, h: 260, ...extra } }]);
    e.selectObject({ kind: 'chart', id: 'cx1' });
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
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const drawn = (test, what) => until(() => { const s = svg(); return s && test(s) ? s : null; }, 4000, what);
  async function reopen(format) {
    const e = ed();
    return e.ctx.core('sheet.open', { name: `check.${format}`, data: await e.bytes(format) });
  }
  /** `fn(chart read back)` is true for each format. */
  async function kept(fn, what, formats = ['xlsx', 'ods']) {
    for (const f of formats) {
      const c = (await reopen(f)).sheets[0].charts?.[0];
      expect(c && fn(c), () => `${what} is lost in .${f}: ${JSON.stringify(c)}`);
    }
  }
  const pick = (box, n) => { const b = box.querySelector(`[data-chx-g="${n}"]`); expect(b, `no gallery item ${n}`); b.click(); };

  // ── slides
  let slideKit = null;
  const slides = async () => (slideKit ??= (await import(h.partUrl('checks-slide-plus.js'))).kit(h));
  async function slideChart(kind = 'column', more = {}) {
    const k = await slides();
    const e = await k.deck();
    e.insert({ type: 'chart', x: 60, y: 60, w: 560, h: 340, chart: { kind, title: 'T', legend: 'bottom', stacked: false, categories: ['A', 'B', 'C', 'D'], series: [{ name: 'S1', values: [4, 2, 3, 5] }, { name: 'S2', values: [40, 70, 10, 30] }], ...more } });
    await settle();
    return k;
  }
  const slideSvg = (k) => app().activeEditor('slide').canvas.querySelector(`.sp-el[data-id="${k.sel().id}"] svg`);

  return [
    ['sheet', 'sh.chart3D', 'turns a chart into true 3-D cylinders, drawn and kept in xlsx and ods', async () => {
      await withChart('column');
      await withDialog('sh.chart3D', (box) => {
        setField(box, '[data-chx-3="kind"]', 'column3D');
        setField(box, '[data-chx-3="rotX"]', 25);
        setField(box, '[data-chx-3="rotY"]', 40);
        setField(box, '[data-chx-3="shape"]', 'cylinder');
        expect(box.querySelector('[data-chx-3p] svg .chart-3d'), 'no preview');
      });
      const c = chart();
      expect(c.type === 'column3D' && c.view3d?.rotX === 25 && c.view3d?.rotY === 40 && c.shape === 'cylinder', () => JSON.stringify(c));
      await drawn((s) => s.querySelector('.chart-3d') && s.querySelector('.chart-walls'), 'the 3-D columns');
      await kept((x) => x.type === 'column3D' && x.shape === 'cylinder' && x.view3d?.rotY === 40, 'the 3-D view');
      for (const kind of ['bar3D', 'line3D', 'area3D', 'pie3D']) {
        await withDialog('sh.chart3D', (box) => setField(box, '[data-chx-3="kind"]', kind));
        expect(chart().type === kind, () => `${kind}: ${chart().type}`);
        await drawn((s) => s.querySelector('.chart-3d path'), `the ${kind} chart`);
      }
    }],
    ['sheet', 'sh.chartOptions', 'pie of pie splits small slices off; a filled map colours countries and provinces', async () => {
      await withChart('pieOfPie', {}, [['Item', 'Share'], ['A', '40'], ['B', '30'], ['C', '15'], ['D', '8'], ['E', '7']]);
      await withDialog('sh.chartOptions', (box) => { setField(box, '[data-chx-o="split"]', 'percent'); setField(box, '[data-chx-o="splitValue"]', 16); setField(box, '[data-chx-o="second"]', 60); });
      const op = chart().ofPie ?? {};
      expect(op.split === 'percent' && op.value === 16 && op.second === 60, () => JSON.stringify(op));
      await drawn((s) => s.querySelector('.chart-series-lines') && s.querySelectorAll('[data-point]').length === 5, 'both plots');
      await kept((x) => x.type === 'pieOfPie' && x.ofPie?.split === 'percent', 'the split');
      await withChart('barOfPie', {}, [['Item', 'Share'], ['A', '40'], ['B', '30'], ['C', '15'], ['D', '8'], ['E', '7']]);
      await drawn((s) => s.querySelectorAll('rect[data-point]').length === 2, 'the bar of the small slices');
      await withChart('filledMap', {}, [['Country', 'People'], ['France', '67'], ['Germany', '83'], ['Spain', '47']]);
      await drawn((s) => s.querySelectorAll('.chart-map [data-region]').length === 3 && s.querySelector('.chart-map-scale'), 'three countries');
      await withChart('filledMap', {}, [['Province', 'People'], ['서울', '9.4'], ['경기도', '13.6'], ['Busan', '3.3'], ['강원특별자치도', '1.5']]);
      await withDialog('sh.chartOptions', (box) => { setField(box, '[data-chx-o="mapArea"]', 'korea'); setField(box, '[data-chx-o="mapHigh"]', '#c00000'); });
      expect(chart().map?.area === 'korea' && chart().map?.high === '#c00000', () => JSON.stringify(chart().map));
      await drawn((s) => s.querySelectorAll('.chart-map [data-region]').length === 4 && s.querySelector('.chart-map path[fill="#c00000"]'), 'four provinces, the largest in red');
      await kept((x) => x.type === 'filledMap' && x.map?.area === 'korea', 'the map');
      // Stock with volume: the volume in columns, the prices on a second axis.
      await withChart('stockVHLC', {}, [['Day', 'Volume', 'High', 'Low', 'Close'], ['1', '1000', '12', '9', '11'], ['2', '1500', '13', '10', '12'], ['3', '800', '14', '11', '13']]);
      await drawn((s) => s.querySelectorAll('.chart-volume').length === 3, 'the volume columns');
      await kept((x) => x.type === 'stockVHLC', 'stock with volume');
    }],
    ['sheet', 'sh.chartStyles', 'a style from the gallery: dark fill, white text and its own colours', async () => {
      await withChart('column');
      await withDialog('sh.chartStyles', (box) => {
        expect(box.querySelectorAll('[data-chx-g] svg').length === 12, 'not 12 styles');
        pick(box, '7');
      });
      const c = chart();
      expect(c.style === 7 && c.fill === '#404040' && c.fonts?.all?.color === '#ffffff' && c.colors?.[0] === '#5b9bd5', () => JSON.stringify(c));
      await drawn((s) => s.querySelector('rect[fill="#404040"]') && s.querySelector('rect[fill="#5b9bd5"]'), 'the dark style');
      await withDialog('sh.chartStyles', (box) => pick(box, '1'));
      expect(!chart().style && !chart().fill && !chart().colors, () => JSON.stringify(chart()));
    }],
    ['sheet', 'sh.chartQuickLayout', 'a quick layout: title, axis titles and the legend in one go', async () => {
      await withChart('column', { title: '', legend: 'right' });
      await withDialog('sh.chartQuickLayout', (box) => { expect(box.querySelectorAll('[data-chx-g] svg').length === 11, 'not 11 layouts'); pick(box, '9'); });
      let c = chart();
      expect(c.title && c.axes?.value?.title && c.axes?.category?.title && c.legend === 'right', () => JSON.stringify(c));
      await withDialog('sh.chartQuickLayout', (box) => pick(box, '5'));
      c = chart();
      expect(c.dataTable === true && c.legend === 'none' && !c.axes?.category?.title, () => JSON.stringify(c));
      await drawn((s) => s.querySelector('.chart-table'), 'the data table');
    }],
    ['sheet', 'sh.chartSaveTemplate', 'saves the look as a .crtx file and keeps it on this computer', async () => {
      await withChart('column3D', { colors: ['#112233', '#445566', '#778899'], shape: 'cone' });
      localStorage.removeItem(TEMPLATES);
      const fake = fakeSave();
      try {
        await withDialog('sh.chartSaveTemplate', (box) => setField(box, '[data-chx-t="name"]', 'Cones'));
        const file = await until(() => fake.saved.find((f) => f.name === 'Cones.crtx' && f.chunks.length), 4000, 'the saved template');
        const back = await ed().ctx.core('sheet.readChartTemplate', { data: btoa(String.fromCharCode(...fake.bytes(file))) });
        expect(back.look.type === 'column3D' && back.look.shape === 'cone' && back.look.colors?.[1] === '#445566' && !back.look.data, () => JSON.stringify(back));
      } finally { fake.restore(); }
      const kept2 = JSON.parse(localStorage.getItem(TEMPLATES) ?? '[]');
      expect(kept2.length === 1 && kept2[0].name === 'Cones' && kept2[0].look.shape === 'cone', () => JSON.stringify(kept2));
    }, WEB],
    ['sheet', 'sh.chartApplyTemplate', 'gives a chart the look of a saved template and of a .crtx file', async () => {
      localStorage.setItem(TEMPLATES, JSON.stringify([{ name: 'Wide', look: { type: 'bar', legend: 'top', colors: ['#aa0000', '#00aa00', '#0000aa'], gapWidth: 40 } }]));
      await withChart('column', { axes: { value: { title: 'Money' } } });
      await withDialog('sh.chartApplyTemplate', (box) => { expect(box.querySelector('[data-chx-tp="0"] svg'), 'no saved template'); box.querySelector('[data-chx-tp="0"]').click(); });
      const c = chart();
      expect(c.type === 'bar' && c.legend === 'top' && c.colors?.[0] === '#aa0000' && c.gapWidth === 40 && c.axes?.value?.title === 'Money' && c.data === 'A1:D6', () => JSON.stringify(c));
      if (!WEB) return;
      // A template file (made by the core as another program's would be read).
      const data = await ed().ctx.core('sheet.chartTemplate', { look: { type: 'pieOfPie', ofPie: { split: 'val', value: 9 } }, title: 'X', categories: ['A', 'B'], series: [{ name: 'S', values: [1, 2] }] });
      const bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
      fakeOpen([new File([bytes], 'Split.crtx')]);
      await withDialog('sh.chartApplyTemplate', async (box) => {
        box.querySelector('[data-chx-tb]').click();
        await until(() => box.querySelector('[data-chx-tp="file"].active'), 4000, 'the template file');
      });
      expect(chart().type === 'pieOfPie' && chart().ofPie?.value === 9 && !chart().colors, () => JSON.stringify(chart()));
      localStorage.removeItem(TEMPLATES);
    }, WEB],
    ['sheet', 'sh.chartCopyPicture', 'puts the chart on the clipboard as a picture (bitmap and vector)', async () => {
      await withChart('pie3D');
      const caught = catchClipboardWrites();
      try {
        await withDialog('sh.chartCopyPicture', (box) => setField(box, '[data-chx-p="format"]', 'svg'));
        await until(() => caught.written.length, 4000, 'the clipboard write');
      } finally { caught.restore(); }
      const item = caught.written[0];
      expect(item['image/png'] > 1000 && String(item['text/html']).includes('<img'), () => JSON.stringify(Object.keys(item)));
    }],
    ['slide charts', 'sl.chart3D', 'a slide chart in true 3-D, kept in the presentation files', async () => {
      const k = await slideChart();
      await k.inDialog('sl.chart3D', (box) => { setField(box, '[data-chx-3="kind"]', 'bar3D'); setField(box, '[data-chx-3="shape"]', 'pyramid'); });
      const c = k.sel().chart;
      expect(c.kind === 'bar3D' && c.shape === 'pyramid', () => JSON.stringify(c));
      await until(() => slideSvg(k)?.querySelector('.chart-3d'), 4000, 'the 3-D bars');
      await k.same((p) => { const x = p.slides[0].elements[0].chart; return (x.kind === 'bar3D' && x.shape === 'pyramid') || JSON.stringify(x); }, 'the 3-D view', ['pptx', 'odp']);
    }],
    ['slide charts', 'sl.chartStyles', 'a style from the gallery on a slide chart', async () => {
      const k = await slideChart();
      await k.inDialog('sl.chartStyles', (box) => pick(box, '8'));
      const c = k.sel().chart;
      expect(c.style === 8 && c.fill === '#1f3864', () => JSON.stringify(c));
      await until(() => slideSvg(k)?.querySelector('rect[fill="#1f3864"]'), 4000, 'the navy style');
    }],
    ['slide charts', 'sl.chartSaveTemplate', 'saves a slide chart\'s look as a template', async () => {
      await slideChart('pieOfPie');
      localStorage.removeItem(TEMPLATES);
      const fake = fakeSave();
      try {
        const k = await slides();
        await k.inDialog('sl.chartSaveTemplate', (box) => setField(box, '[data-chx-t="name"]', 'Slide pie'));
        await until(() => fake.saved.find((f) => f.name === 'Slide pie.crtx' && f.chunks.length), 4000, 'the saved template');
      } finally { fake.restore(); }
      expect(JSON.parse(localStorage.getItem(TEMPLATES) ?? '[]')[0]?.look?.type === 'pieOfPie', () => localStorage.getItem(TEMPLATES));
      localStorage.removeItem(TEMPLATES);
    }, WEB],
    ['slide charts', 'sl.chartApplyTemplate', 'applies a saved template to a slide chart', async () => {
      localStorage.setItem(TEMPLATES, JSON.stringify([{ name: 'Map', look: { type: 'filledMap', map: { area: 'world' } } }]));
      const k = await slideChart();
      await k.inDialog('sl.chartApplyTemplate', (box) => box.querySelector('[data-chx-tp="0"]').click());
      expect(k.sel().chart.kind === 'filledMap' && k.sel().chart.map?.area === 'world', () => JSON.stringify(k.sel().chart));
      await until(() => slideSvg(k)?.querySelector('.chart-map'), 4000, 'the map');
      localStorage.removeItem(TEMPLATES);
    }],
    ['slide charts', 'sl.chartCopyPicture', 'copies a slide chart as a picture', async () => {
      const k = await slideChart('column3D');
      const caught = catchClipboardWrites();
      try {
        await k.inDialog('sl.chartCopyPicture', () => {});
        await until(() => caught.written.length, 4000, 'the clipboard write');
      } finally { caught.restore(); }
      expect(caught.written[0]['image/png'] > 1000, () => JSON.stringify(caught.written[0]));
    }],
  ];
}
