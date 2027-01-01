// Checks for commands added to close the remaining feature gaps (wordgap).
// Loaded by test/checks.js; each check: [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, mod, expect, exec, setDoc, caretAt, reimport, until, settle, dialogBox, press, fakeSave, catchClipboardWrites, WEB } = h;
  const chartImg = () => app().view().body.querySelector('img[data-graphic="chart"]');
  const chartData = () => JSON.parse(chartImg().dataset.graphicData);
  const BASE = { kind: 'column', title: 'Sales', legend: 'bottom', categories: ['Q1', 'Q2', 'Q3'], series: [{ name: 'North', values: [1, 2, 3] }, { name: 'South', values: [3, 1, 2] }] };
  /** A document with one chart, selected. */
  async function withChart(chart = BASE) {
    await exec('new');
    await setDoc('<p>x</p>');
    await app().word.insertChart({ chart: JSON.parse(JSON.stringify(chart)) });
    const img = await until(() => chartImg(), 3000, 'the chart');
    app().view().selectObject(img);
    await settle();
    return img;
  }
  async function withDialog(id, answer) {
    const done = exec(id);
    const box = await dialogBox();
    await answer(box);
    press(box, 'ok');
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
  const TEMPLATES = 'myomnidocs.chartTemplates';
  const run = (id, values) => app().commands[id].run(null, values);
  const native = () => mod('/src/platform/native.js');
  return [
    ['wdchart', 'wd.chart3D', 'a chart of the document in true 3-D: kind, turn and shape; the picture is drawn again', async () => {
      const img = await withChart();
      const before = img.src;
      await withDialog('wd.chart3D', (box) => {
        setField(box, '[data-chx-3="kind"]', 'column3D');
        setField(box, '[data-chx-3="rotY"]', 40);
        setField(box, '[data-chx-3="shape"]', 'cylinder');
      });
      const c = chartData();
      expect(c.kind === 'column3D' && c.shape === 'cylinder' && c.view3d?.rotY === 40, () => JSON.stringify(c));
      await until(() => chartImg().src !== before, 3000, 'a new picture');
    }],
    ['wdchart', 'wd.chartSaveTemplate', 'saves the chart\'s look as a .crtx file and keeps it on this computer', async () => {
      await withChart({ ...BASE, kind: 'bar', colors: ['#112233', '#445566'] });
      localStorage.removeItem(TEMPLATES);
      const fake = fakeSave();
      try {
        await withDialog('wd.chartSaveTemplate', (box) => setField(box, '[data-chx-t="name"]', 'Bars'));
        await until(() => fake.saved.find((f) => f.name === 'Bars.crtx' && f.chunks.length), 4000, 'the saved template');
      } finally { fake.restore(); }
      const kept = JSON.parse(localStorage.getItem(TEMPLATES) ?? '[]');
      expect(kept.length === 1 && kept[0].name === 'Bars' && kept[0].look.colors?.[1] === '#445566', () => JSON.stringify(kept));
    }, WEB],
    ['wdchart', 'wd.chartApplyTemplate', 'gives the chart the look of a saved template; its data stays', async () => {
      localStorage.setItem(TEMPLATES, JSON.stringify([{ name: 'Wide', look: { type: 'bar', legend: 'top', colors: ['#aa0000', '#00aa00'] } }]));
      await withChart();
      await withDialog('wd.chartApplyTemplate', (box) => { expect(box.querySelector('[data-chx-tp="0"]'), 'no saved template'); box.querySelector('[data-chx-tp="0"]').click(); });
      const c = chartData();
      expect(c.kind === 'bar' && c.legend === 'top' && c.colors?.[0] === '#aa0000' && c.series[0].values.join() === '1,2,3', () => JSON.stringify(c));
      localStorage.removeItem(TEMPLATES);
    }],
    ['wdchart', 'wd.chartCopyPicture', 'puts the chart on the clipboard as a picture', async () => {
      await withChart();
      const caught = catchClipboardWrites();
      try {
        await withDialog('wd.chartCopyPicture', (box) => setField(box, '[data-chx-p="format"]', 'png'));
        await until(() => caught.written.length, 4000, 'the clipboard write');
      } finally { caught.restore(); }
      expect(caught.written[0]['image/png'] > 1000, () => JSON.stringify(Object.keys(caught.written[0])));
    }],
    ['insert', 'tocCustom', 'custom contents: levels from 2, no page numbers, no links, a style and marked entries; .docx keeps the options', async () => {
      const v = await setDoc('<p>Top</p><h1>Chapter A</h1><h2>Part B</h2><h3>Deep C</h3><p data-style="quote">Quoted D</p><p>Body <span class="field tc-field" data-field="fld:TC &quot;Marked E&quot; \\l 2"></span></p>');
      caretAt(v.body.firstElementChild, 0);
      expect(await run('tocCustom', { from: 2, levels: 3, pages: false, right: true, leader: 'dashes', links: false, outline: true, tc: true, styles: 'quote,2' }), 'the command did not run');
      const toc = v.body.querySelector('.toc[data-toc]');
      const text = toc?.textContent ?? '';
      expect(!text.includes('Chapter A') && text.includes('Part B') && text.includes('Deep C'), `the levels are not 2 to 3: ${text}`);
      expect(text.includes('Quoted D') && text.includes('Marked E'), `the style or the marked entry is missing: ${text}`);
      expect(!toc.querySelector('.toc-page') && !toc.querySelector('a') && toc.querySelector('.toc-text'), 'page numbers or links are still there');
      expect(toc.dataset.leader === 'dashes' && toc.dataset.from === '2', 'the options are not kept on the block');
      const n = await native();
      const doc = JSON.parse(await reimport('x.docx', n.fromBase64(await n.core('export', { doc: await app().modelOf(app().activeDoc()), format: 'docx' }))));
      const block = JSON.stringify(doc);
      expect(/"noPages":true/.test(block) && /"noLinks":true/.test(block) && /"from":2/.test(block), `.docx lost the options: ${block.slice(block.indexOf('oc'), 300)}`);
    }],
    ['insert', 'tocMark', 'marks an entry (a TC field) that a contents with marked entries lists', async () => {
      const v = await setDoc('<p>Top</p><h1>Chapter A</h1><p>Words here</p>');
      caretAt(v.body.lastElementChild, -1);
      expect(await run('tocMark', { text: 'My entry', level: 1 }), 'the command did not run');
      const field = v.body.querySelector('[data-field^="fld:TC"]');
      expect(field && /\\l 1/.test(field.dataset.field) && getComputedStyle(field).display === 'none', 'no hidden TC field');
      caretAt(v.body.firstElementChild, 0);
      await run('tocCustom', { from: 1, levels: 3, pages: true, right: true, leader: '', links: true, outline: true, tc: true, styles: '' });
      expect(v.body.querySelector('.toc').textContent.includes('My entry'), 'the marked entry is not listed');
    }],
  ];
}
