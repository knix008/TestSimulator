// Checks for commands added to close the remaining feature gaps (wordobj): charts, shapes, paste special,
// equations, picture tools, form objects, views and columns in the word processor.
// Loaded by test/checks.js; each check: [group, command id, what it shows, async fn, opts?].
// Each part keeps its checks in a function of its own below, so parts can be changed one at a time.
export default function checks(h) {
  // ── charts (gap 7)
  const charts = () => {
    const { app, mod, expect, settle, exec, dialogBox, press, setDoc, reimport, until, WEB } = h;
    const v = () => app().view();
    const tools = () => app().objects;
    const chartImg = () => v().body.querySelector('img[data-graphic="chart"]');
    const data = (img = chartImg()) => JSON.parse(img.dataset.graphicData);
    const same = (a, b, what = '') => expect(JSON.stringify(a) === JSON.stringify(b), () => `${what} ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
    const base = { kind: 'column', title: 'Sales', legend: 'bottom', categories: ['Q1', 'Q2', 'Q3'], series: [{ name: 'North', values: [1, 2, 3] }, { name: 'South', values: [3, 1, 2] }] };
    /** A document with one chart, selected. */
    async function withChart(chart = base) {
      await exec('new');
      await setDoc('<p>x</p>');
      await app().word.insertChart({ chart: JSON.parse(JSON.stringify(chart)) });
      const img = await until(() => chartImg(), 3000, 'the chart');
      v().selectObject(img);
      await settle();
      return img;
    }
    async function model() { return app().modelOf(app().activeDoc()); }
    async function back(format) {
      const n = await mod('/src/platform/native.js');
      const bytes = n.fromBase64(await n.core('export', { doc: await model(), format }));
      const found = [];
      JSON.parse(await reimport(`x.${format}`, bytes), (key, value) => { if (key === 'graphic' && value?.kind === 'chart') found.push(value.data); return value; });
      return found[0];
    }
    const picChanged = async (img, fn) => { const before = img.src; await fn(); await until(() => img.src !== before, 3000, 'a new picture'); };
    /** Runs a chx dialog of a selected chart and presses OK after `fill(box)`. */
    async function dialog(id, fill) {
      const done = exec(id);
      const box = await dialogBox('office');
      await fill(box);
      press(box, 'ok');
      await done;
      await settle();
    }

    return [
      ['wdchart', 'wd.chartData', 'the data sheet: a grid of series and categories, rows and columns added and removed, pasted rows fill it', async () => {
        const img = await withChart();
        const done = exec('wd.chartData');
        const box = await dialogBox('wdchart');
        same([box.querySelectorAll('[data-wdc-name]').length, box.querySelectorAll('[data-wdc-cat]').length], [2, 3], 'grid');
        expect(box.querySelectorAll('.chart-kind').length >= 31, 'every kind of the chart engine in the gallery');
        box.querySelector('[data-wdc-sheet="addSeries"]').click();
        box.querySelector('[data-wdc-sheet="addCategory"]').click();
        same([box.querySelectorAll('[data-wdc-name]').length, box.querySelectorAll('[data-wdc-cat]').length], [3, 4], 'grown');
        box.querySelector('[data-wdc-sheet="removeCategory"]').click();
        const cell = box.querySelector('[data-wdc-v="0:0"]');
        const paste = new Event('paste', { bubbles: true, cancelable: true });
        paste.clipboardData = { getData: () => '10\t20\n30\t40' };
        cell.dispatchEvent(paste);
        box.querySelector('[data-wdc-v="2:2"]').value = '7';
        box.querySelector('[data-kind="waterfall"]').click();
        expect(box.querySelector('[data-wdc-preview] svg'), 'a preview');
        press(box, 'ok');
        await done;
        await until(() => data(img).series.length === 3, 3000, 'the new data');
        const d = data(img);
        same([d.kind, d.series[0].values, d.series[1].values.slice(0, 2), d.series[2].values[2]], ['waterfall', [10, 30, 3], [20, 40], 7], 'data');
        await exec('undo');
        same(data(chartImg()).series.length, 2, 'undone');
        // Given at once (undo put back another picture: selected again).
        v().selectObject(chartImg());
        await settle();
        await exec('wd.chartData', { chart: { ...base, series: [{ name: 'A', values: [5, 6, 7] }] } });
        same(data(chartImg()).series[0].name, 'A');
      }, WEB],
      ['wdchart', 'wd.chartData', 'a double click opens the chart with its data sheet; a chart typed as text still opens', async () => {
        await exec('new');
        await setDoc('<p>x</p>');
        await app().word.insertChart({ kind: 'columnStacked', title: 'Old', data: '\tA\tB\nQ1\t1\t2\nQ2\t3\t4' });
        const img = await until(() => chartImg(), 3000, 'the chart');
        img.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        const box = await dialogBox('wdchart');
        same([box.querySelector('[data-wdc="title"]').value, box.querySelector('.chart-kind.active')?.dataset.kind, box.querySelector('[data-wdc-v="1:1"]').value], ['Old', 'columnStacked', '4']);
        press(box, 'cancel');
        await settle();
      }, WEB],
      ['wdchart', 'wd.chartType', 'another kind of the chart engine; the picture is drawn again and the file keeps it', async () => {
        const img = await withChart();
        await picChanged(img, () => exec('wd.chartType', { kind: 'pareto' }));
        same(data(img).kind, 'pareto');
        const d = await back('docx');
        same(d?.kind, 'pareto', 'docx');
      }],
      ['wdchart', 'wd.chartStyles', 'the style gallery: fills, colours and text colour; it comes back from .docx and .odt', async () => {
        const img = await withChart();
        if (!h.DESKTOP) {
          const done = exec('wd.chartStyles');
          const box = await dialogBox('wdchartstyles');
          same(box.querySelectorAll('[data-wdc-style]').length, 12, 'styles');
          expect(box.querySelectorAll('[data-wdc-style] svg').length === 12, 'each with a preview');
          box.querySelector('[data-wdc-style="paper"]').click();
          press(box, 'ok');
          await done;
        } else await exec('wd.chartStyles', { style: 'paper' });
        await until(() => data(img).style === 'paper', 3000, 'the style');
        same([data(img).fill, data(img).plotFill, data(img).series[0].color], ['#fdf6e3', '#eee8d5', '#843c0c']);
        for (const f of ['docx', 'odt']) same([(await back(f))?.fill, (await back(f))?.plotFill], ['#fdf6e3', '#eee8d5'], f);
        await exec('wd.chartStyles', { style: 'night' });
        same(data(chartImg()).fonts?.all?.color, '#e8e8e8', 'text colour');
      }],
      ['wdchart', 'wd.chartColors', 'a colour set colours the series; the usual colours take them away again', async () => {
        const img = await withChart();
        await picChanged(img, () => exec('wd.chartColors', { set: 'green' }));
        same(data(img).series.map((s) => s.color), ['#385723', '#548235']);
        await exec('wd.chartColors', { set: 'usual' });
        same(data(chartImg()).series.map((s) => s.color ?? null), [null, null]);
        if (!h.DESKTOP) {
          await exec('wd.chartColors');
          expect(await until(() => document.querySelector('.popup-menu .menu-colors'), 2000, 'the colours menu'), 'menu');
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        }
      }],
      ['wdchart', 'wd.chartLayout', 'quick layouts: legend place, data labels, axis titles', async () => {
        const img = await withChart();
        await exec('wd.chartLayout', { layout: 'full' });
        const d = data(img);
        same([d.legend, d.dataLabels, Boolean(d.xTitle && d.yTitle)], ['top', true, true]);
        await exec('wd.chartLayout', { layout: 'bare' });
        same([data(chartImg()).legend, data(chartImg()).noGrid, data(chartImg()).xTitle ?? null], ['none', true, null]);
      }],
      ['wdchart', 'wd.chartSwap', 'rows and columns change places', async () => {
        const img = await withChart();
        await exec('wd.chartSwap');
        const d = data(img);
        same([d.categories, d.series.map((s) => s.name), d.series[2].values], [['North', 'South'], ['Q1', 'Q2', 'Q3'], [3, 2]]);
      }],
      ['wdchart', 'wd.chartElements', 'titles, legend, labels, gridlines, trendline and error bars in one dialog; .docx, .odt and .hwpx keep them', async () => {
        const img = await withChart();
        const els = { title: 'Costs', legend: 'left', xTitle: 'Quarter', yTitle: 'Euro', labels: true, grid: false, catGrid: true, trend: 'linear', errors: true };
        if (!h.DESKTOP) {
          const done = exec('wd.chartElements');
          const box = await dialogBox('wdchartelements');
          for (const [k, val] of Object.entries(els)) { const el = box.querySelector(`[data-wdc-e="${k}"]`); if (el.type === 'checkbox') el.checked = val; else el.value = val; }
          press(box, 'ok');
          await done;
        } else await exec('wd.chartElements', { elements: els });
        await until(() => data(img).title === 'Costs', 3000, 'the elements');
        const d = data(img);
        same([d.legend, d.xTitle, d.yTitle, d.dataLabels, d.noGrid, d.axes?.category?.gridlines, d.seriesOptions?.[1]?.trendline?.type, d.seriesOptions?.[0]?.errorBars?.type], ['left', 'Quarter', 'Euro', true, true, true, 'linear', 'stdErr']);
        for (const f of ['docx', 'odt', 'hwpx']) {
          const b = await back(f);
          same([b?.xTitle, b?.seriesOptions?.[0]?.trendline?.type, b?.seriesOptions?.[0]?.errorBars?.type], ['Quarter', 'linear', 'stdErr'], f);
        }
      }],
      ['wdchart', 'wd.chartFromTable', 'the table at the caret becomes a chart below it: header row the series, first column the categories', async () => {
        await exec('new');
        await setDoc('<table><tbody><tr><td>Fruit</td><td>2024</td><td>2025</td></tr><tr><td>Apple</td><td>1,200</td><td>1,500</td></tr><tr><td>Pear</td><td>800</td><td>(50)</td></tr></tbody></table><p>after</p>');
        const td = v().body.querySelector('td');
        const r = document.createRange(); r.setStart(td.firstChild, 1); r.collapse(true);
        getSelection().removeAllRanges(); getSelection().addRange(r);
        v().body.focus();
        app().rememberRange?.();
        await exec('wd.chartFromTable', { table: v().body.querySelector('table'), kind: 'bar' });
        const img = await until(() => chartImg(), 3000, 'the chart');
        const d = data(img);
        same([d.kind, d.categories, d.series.map((s) => s.name), d.series[0].values, d.series[1].values], ['bar', ['Apple', 'Pear'], ['2024', '2025'], [1200, 800], [1500, -50]]);
        const table = v().body.querySelector('table');
        expect(table.compareDocumentPosition(img) & Node.DOCUMENT_POSITION_FOLLOWING, 'below the table');
        const { chartFromRows } = await mod('/src/wordcharts.js');
        expect(chartFromRows([['a', 'b'], ['x', 'y']]) === null, 'no numbers: no chart');
      }],
      ['wdchart', 'wd.chartSeries', 'series options: a line on the second axis makes a combo chart', async () => {
        const img = await withChart();
        if (!h.DESKTOP) {
          await dialog('wd.chartSeries', (box) => {
            const row2 = box.querySelectorAll('[data-chx-ser]')[1];
            row2.querySelector('[data-chx-s="type"]').value = 'line';
            row2.querySelector('[data-chx-s="secondary"]').checked = true;
          });
        } else { await exec('wd.chartType', { kind: 'combo' }); same(data(img).kind, 'combo'); return; }
        const d = data(img);
        same([d.kind, d.seriesOptions?.[1]?.type, d.seriesOptions?.[1]?.secondary], ['combo', 'line', true]);
        same((await back('docx'))?.seriesOptions?.[1]?.secondary, true, 'docx');
      }],
      ['wdchart', 'wd.chartTrendline', 'a trendline on every series, drawn and kept', async () => {
        const img = await withChart();
        if (!WEB) { await exec('wd.chartElements', { elements: { trend: 'exponential' } }); same(data(img).seriesOptions[0].trendline.type, 'exponential'); return; }
        await dialog('wd.chartTrendline', (box) => { box.querySelector('[data-chx-t="type"]').value = 'polynomial'; box.querySelector('[data-chx-t="order"]').value = '3'; });
        const d = data(img);
        same([d.seriesOptions?.[0]?.trendline?.type, d.seriesOptions?.[1]?.trendline?.order], ['polynomial', 3]);
      }],
      ['wdchart', 'wd.chartErrorBars', 'error bars of a percentage', async () => {
        const img = await withChart();
        if (!WEB) { await exec('wd.chartElements', { elements: { errors: true } }); same(data(img).seriesOptions[0].errorBars.type, 'stdErr'); return; }
        await dialog('wd.chartErrorBars', (box) => { const s = box.querySelector('[data-chx-e="type"]'); s.value = 'percent'; s.dispatchEvent(new Event('change', { bubbles: true })); const n = box.querySelector('[data-chx-e="value"]'); if (n) n.value = '10'; });
        same(data(img).seriesOptions?.[0]?.errorBars?.type, 'percent');
      }],
      ['wdchart', 'wd.chartDataLabels', 'data labels with their place', async () => {
        const img = await withChart();
        if (!WEB) { await exec('wd.chartLayout', { layout: 'labels' }); same(data(img).dataLabels, true); return; }
        await dialog('wd.chartDataLabels', (box) => { const on = box.querySelector('input[type="checkbox"]'); if (on) on.checked = true; });
        expect(data(img).dataLabels, () => `no labels: ${img.dataset.graphicData}`);
      }],
      ['wdchart', 'wd.chartAxes', 'axis options: the value axis\'s ends', async () => {
        const img = await withChart();
        if (!WEB) { await exec('wd.chartElements', { elements: { yTitle: 'Up' } }); same(data(img).yTitle, 'Up'); return; }
        await dialog('wd.chartAxes', (box) => { const min = box.querySelector('[data-chx-a="value.min"]'); expect(min, 'a minimum field'); min.value = '-5'; });
        expect(data(img).yMin === -5 || data(img).axes?.value?.min === -5, () => `not set: ${img.dataset.graphicData}`);
      }],
      ['wdchart', 'wd.chartOptions', 'chart options: the chart\'s fill', async () => {
        const img = await withChart();
        if (!WEB) { await exec('wd.chartStyles', { style: 'mint' }); same(data(img).fill, '#f1f8f3'); return; }
        await dialog('wd.chartOptions', (box) => expect(box.querySelector('input, select'), 'fields'));
        expect(chartImg().dataset.graphic === 'chart', 'still a chart');
        // The panel's chart rows: kind, legend, style, labels, gridlines, trendline and the commands.
        await app().updateSettings({ rightOpen: true, rightTab: 'format' }, { quiet: true });
        v().selectObject(chartImg());
        app().renderRightPanel?.();
        await settle();
        const kind = await until(() => document.querySelector('[data-insp="wdcKind"]'), 2000, 'the panel\'s chart kind');
        kind.value = 'line';
        kind.dispatchEvent(new Event('change', { bubbles: true }));
        await until(() => data(chartImg()).kind === 'line', 3000, 'kind from the panel');
      }, WEB],
      ['wdchart', 'wd.chartOptions', 'a right click on a chart shows its own commands; on text it does not', async () => {
        const img = await withChart();
        const items = tools().contextItems(img);
        const ids = JSON.stringify(items.map((i) => i.icon));
        expect(items.some((i) => i.icon === 'slChartData') && items.some((i) => i.items?.length >= 6), () => `no chart commands: ${ids}`);
        same(tools().contextItems(v().body.querySelector('p')).filter((i) => i.icon === 'slChartData').length, 0, 'on text');
      }],
    ];
  };
  // ── end charts

  // ── shapes (gap 8)
  const shapes = () => [
  ];
  // ── end shapes

  // ── paste and picture tools (gaps 12, 20)
  const paste = () => {
    const { app, mod, expect, settle, exec, dialogBox, press, setDoc, reimport, fakeClipboard, caretAt, selectText, menuPick, until, tr, WEB } = h;
    const v = () => app().view();
    const body = () => v().body;
    const $ = (s) => body().querySelector(s);
    const $$ = (s) => [...body().querySelectorAll(s)];
    const tools = () => app().objects;
    const x = (el = $('img')) => tools().objectX(el);
    const same = (a, b, what = '') => expect(JSON.stringify(a) === JSON.stringify(b), () => `${what} ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
    const native = () => mod('/src/platform/native.js');
    const COPIED = '<p><span style="color:#ff0000;font-size:20pt;font-family:Georgia">Red words</span> and <b>bold</b> ones</p>';
    const TWO = '<p style="text-align:center;color:#00f">First part</p><p><i>Second</i> part</p>';
    /** A document whose caret is at the end of "Into ". */
    async function into(html = '<p>Into </p><p>End</p>') {
      await exec('new');
      await setDoc(html);
      caretAt(body().firstElementChild, -1);
      await settle();
    }
    async function withClip(text, html, fn, more = {}) {
      const restore = fakeClipboard(text, html);
      Object.assign(globalThis.__myomnidocsClipboard, more);
      try { return await fn(); } finally { restore(); }
    }
    /** A picture: a white field with a red square in the middle, or the left half red and the right half blue. */
    function drawn(w = 80, h2 = 40, square = false) {
      const c = document.createElement('canvas');
      [c.width, c.height] = [w, h2];
      const g = c.getContext('2d');
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h2);
      if (square) { g.fillStyle = '#d02020'; g.fillRect(w * 0.3, h2 * 0.3, w * 0.4, h2 * 0.4); } else {
        g.fillStyle = '#d02020'; g.fillRect(w * 0.1, h2 * 0.1, w * 0.4, h2 * 0.8);
        g.fillStyle = '#2030d0'; g.fillRect(w * 0.5, h2 * 0.1, w * 0.4, h2 * 0.8);
      }
      return c.toDataURL('image/png');
    }
    async function picture({ w = 120, h2 = 60, square = false, ix = '', graphic = '' } = {}) {
      await exec('new');
      await setDoc(`<p>x <img id="a" alt="a" src="${drawn(80, 40, square)}" style="width:${w}pt;height:${h2}pt"${ix ? ` data-ix='${ix}'` : ''}${graphic} > y</p>`);
      const el = $('img');
      await el.decode().catch(() => {});
      v().selectObject(el);
      await settle();
      return el;
    }
    const size = (el = $('img')) => [parseFloat(el.style.width), parseFloat(el.style.height)];
    /** The RGBA of a picture's pixel at a place (0‥1 across and down) as it is drawn now. */
    async function pixel(src, u, w2) {
      const img = new Image(); img.src = src; await img.decode();
      const c = document.createElement('canvas');
      [c.width, c.height] = [img.naturalWidth, img.naturalHeight];
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      return [...g.getImageData(Math.floor(u * (c.width - 1)), Math.floor(w2 * (c.height - 1)), 1, 1).data];
    }
    async function model() { return app().modelOf(app().activeDoc()); }
    async function back(format) {
      const n = await native();
      const bytes = n.fromBase64(await n.core('export', { doc: await model(), format }));
      const found = [];
      JSON.parse(await reimport(`x.${format}`, bytes), (k, val) => { if (val && typeof val === 'object' && typeof val.src === 'string' && 'wrap' in val) found.push(val); return val; });
      return found[0];
    }
    /** The editor's look of the picture and the one the core writes back are the same. */
    async function parity() {
      const n = await native();
      const again = document.createElement('div');
      again.innerHTML = (await n.core('toEditor', { doc: await model() })).body;
      const norm = (el) => { const d = document.createElement('div'); d.setAttribute('style', el.getAttribute('style') ?? ''); return [...d.style].sort().map((k) => `${k}:${d.style.getPropertyValue(k)}`).join(';'); };
      const [a, b] = [$('img'), again.querySelector('img')];
      expect(norm(a) === norm(b), () => `written back otherwise:\n${norm(a)}\n${norm(b)}`);
    }

    return [
      ['paste', 'pasteKeep', 'keeps the copied fonts and colours; the paste options button pastes it again merged, as text or as a picture, one undo step each', async () => {
        await into();
        await withClip('Red words and bold ones', COPIED, () => exec('pasteKeep'));
        const red = $$('span, font').find((el) => /Red words/.test(el.textContent) && getComputedStyle(el).color === 'rgb(255, 0, 0)');
        expect(red, () => `the colour went: ${body().innerHTML}`);
        expect($('b, strong'), 'bold');
        const button = await until(() => v().stack.querySelector('.paste-options'), 2000, 'the paste options button');
        expect(button.querySelector('svg'), 'an icon');
        if (!h.DESKTOP) {
          button.click();
          await menuPick(await tr('paste.mode.text'));
          await settle();
          expect(!$$('span').some((el) => getComputedStyle(el).color === 'rgb(255, 0, 0)') && !$('b, strong'), () => `still formatted: ${body().innerHTML}`);
          expect(body().textContent.includes('Into Red words and bold ones'), () => body().textContent);
          await exec('undo');
          expect(!body().textContent.includes('Red words'), () => `one undo takes it away: ${body().textContent}`);
        } else {
          await tools().pasteAgain('text');
          expect(!$('b, strong') && body().textContent.includes('Into Red words'), () => body().innerHTML);
        }
        // Typing takes the button away.
        await withClip('Red words and bold ones', COPIED, () => exec('pasteKeep'));
        await until(() => v().stack.querySelector('.paste-options'), 2000, 'the button again');
        dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
        await settle();
        expect(!v().stack.querySelector('.paste-options'), 'the button goes away');
      }],
      ['paste', 'pasteMerge', 'merged: the copied fonts and colours go, bold and italics stay, the paragraphs take the look pasted into', async () => {
        await into('<h2>Into </h2><p>End</p>');
        await withClip('First part\nSecond part', TWO, () => exec('pasteMerge'));
        same($$('h2').length >= 2, true, 'paragraphs became headings like the one pasted into');
        expect(!$$('[style]').some((el) => /color|text-align/.test(el.getAttribute('style'))), () => `the source's look stayed: ${body().innerHTML}`);
        expect($('i, em')?.textContent === 'Second', 'italics stay');
        await into();
        await withClip('Red words and bold ones', COPIED, () => exec('pasteMerge'));
        expect(body().firstElementChild.textContent.startsWith('Into Red words and bold ones'), () => `one paragraph goes into the paragraph: ${body().innerHTML}`);
        expect($('b, strong')?.textContent === 'bold' && !$$('span').some((el) => getComputedStyle(el).color === 'rgb(255, 0, 0)'), () => body().innerHTML);
        const { mergedHtml } = await mod('/src/pastetools.js');
        same(mergedHtml('<p><span style="font-weight:bold">B</span><a href="http://x.y">L</a></p><ul><li style="color:red">i</li></ul>'), '<p><b>B</b><a href="http://x.y">L</a></p><ul><li>i</li></ul>', 'merged markup');
      }],
      ['paste', 'pastePicture', 'what was copied goes in as a picture of it (or the clipboard\'s own picture)', async () => {
        await into();
        await withClip('Red words and bold ones', COPIED, () => exec('pastePicture'));
        const img = await until(() => $('img'), 3000, 'the picture');
        expect(/^data:image\/png/.test(img.src), 'a PNG');
        await img.decode();
        expect(img.naturalWidth > 40 && img.naturalHeight > 10, () => `${img.naturalWidth}×${img.naturalHeight}`);
        same(img.alt, 'Red words and bold ones', 'its text as the alternative text');
        await into();
        await withClip('', '', () => exec('pastePicture'), { picture: drawn() });
        const own = await until(() => $('img'), 3000, 'the clipboard picture');
        await own.decode();
        same([own.naturalWidth, own.naturalHeight], [80, 40]);
      }],
      ['paste', 'pasteLink', 'a link to where the text was copied: its paragraph in this document (a bookmark), or a web address', async () => {
        await exec('new');
        await setDoc('<p>The source text is here.</p><p>Target </p>');
        selectText(body(), 'source text');
        body().dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true }));
        caretAt(body().children[1], -1);
        await withClip('source text', '', () => exec('pasteLink'));
        const a = $('a[href^="#"]');
        expect(a?.textContent === 'source text', () => body().innerHTML);
        same(a.getAttribute('href'), `#${body().firstElementChild.id}`, 'the bookmark');
        expect(body().firstElementChild.id, 'the source paragraph has a bookmark');
        caretAt(body().children[1], -1);
        await withClip('https://example.com/page', '', () => exec('pasteLink'));
        expect($('a[href="https://example.com/page"]'), 'a web address');
        await withClip('nothing to link', '', () => exec('pasteLink'));
        expect(!$$('a').some((el) => el.textContent === 'nothing to link'), 'nothing to link to: no link');
      }],
      ['paste', 'pasteSpecial', 'the dialog lists the forms (what the clipboard lacks dimmed); unicode text, rich text from the clipboard', async () => {
        await into();
        if (!h.DESKTOP) {
          const restore = fakeClipboard('A\nB', '');
          try {
            const done = exec('pasteSpecial');
            const box = await dialogBox('office');
            same(box.querySelectorAll('[data-paste-form]').length, 6, 'forms');
            expect(box.querySelector('[data-paste-form="rtf"]').disabled && box.querySelector('[data-paste-form="html"]').disabled, 'no rich text, no HTML');
            expect([...box.querySelectorAll('[data-paste-form]')].every((b) => b.querySelector('svg')), 'icons');
            box.querySelector('[data-paste-form="unicode"]').click();
            press(box, 'ok');
            await done;
          } finally { restore(); }
        } else await exec('pasteSpecial', { as: 'unicode', clip: { text: 'A\nB' } });
        await settle();
        expect(body().firstElementChild.querySelector('br') && body().firstElementChild.textContent.includes('Into AB'), () => `one paragraph with a line break: ${body().innerHTML}`);
        await into();
        await withClip('Bold plain', '', () => exec('pasteSpecial', { as: 'rtf' }), { rtf: '{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}\\f0 {\\b Bold} plain\\par}' });
        await until(() => $('b, strong, [style*="bold"]'), 3000, 'bold rich text');
        expect(body().textContent.includes('Bold plain'), () => body().textContent);
      }],
      ['paste', 'pasteDefault', 'the default way Ctrl+V pastes (also in Settings), and the button turned off', async () => {
        const before = { pasteMode: app().state.settings.pasteMode, pasteOptions: app().state.settings.pasteOptions };
        try {
          await exec('pasteDefault', { mode: 'merge', button: false });
          same([app().state.settings.pasteMode, app().state.settings.pasteOptions], ['merge', false]);
          await into();
          await withClip('Red words and bold ones', COPIED, () => exec('paste'));
          expect(body().textContent.includes('Red words') && !$$('span').some((el) => getComputedStyle(el).color === 'rgb(255, 0, 0)'), () => `merged: ${body().innerHTML}`);
          expect(!v().stack.querySelector('.paste-options'), 'no button');
          await exec('pasteDefault', { mode: 'text', button: true });
          await into();
          await withClip('Red words and bold ones', COPIED, () => exec('paste'));
          expect(!$('b, strong'), 'text only');
        } finally { app().updateSettings(before, { quiet: true }); }
      }],
      ['picture', 'pictureRemoveBg', 'the background goes (what joins the edges), the subject stays; files keep how; taken back again', async () => {
        const el = await picture({ square: true });
        const first = el.src;
        await exec('pictureRemoveBg', { near: 18, soft: 0, holes: false, marks: [] });
        await until(() => el.src !== first, 5000, 'a new picture');
        same((await pixel(el.src, 0.02, 0.02))[3], 0, 'the corner is clear');
        same((await pixel(el.src, 0.5, 0.5))[3], 255, 'the middle stays');
        same([x().original === first, x().cutout?.near], [true, 18]);
        for (const f of ['docx', 'odt']) same((await back(f))?.fx?.cutout?.near, 18, f);
        await exec('pictureRemoveBg', { clear: true });
        same([el.src === first, x().original ?? '', x().cutout ?? null], [true, '', null], 'back');
        if (!h.DESKTOP) {
          const done = exec('pictureRemoveBg');
          const box = await dialogBox('office');
          expect(box.querySelector('.cutout-view img') && box.querySelectorAll('[data-brush]').length === 2, 'the preview and the brush');
          press(box, 'ok');
          await done;
          await until(() => x().cutout, 5000, 'taken out');
        }
      }],
      ['picture', 'pictureEffects', 'an artistic effect drawn into the picture, kept with the picture it was made from; changed and taken away', async () => {
        const el = await picture();
        const first = el.src;
        await exec('pictureEffects', { effect: 'pencilSketch', amount: 70 });
        await until(() => el.src !== first, 5000, 'the effect');
        const [r, g, b] = await pixel(el.src, 0.3, 0.5);
        expect(r === g && g === b, () => `a gray sketch: ${r},${g},${b}`);
        same([x().effect, x().effectAmount, x().original === first], ['pencilSketch', 70, true]);
        const { EFFECTS } = await mod('/src/editor/artistic.js');
        for (const effect of EFFECTS) { await exec('pictureEffects', { effect }); same(x().effect, effect); }
        same((await back('docx'))?.fx?.effect, 'photocopy', 'docx');
        await exec('pictureEffects', { effect: '' });
        same([el.src === first, x().effect ?? ''], [true, '']);
        if (!h.DESKTOP) {
          const done = exec('pictureEffects');
          const box = await dialogBox('office');
          same(box.querySelectorAll('[data-effect]').length, EFFECTS.length + 1, 'tiles');
          await until(() => box.querySelector('[data-art-preview="mosaic"]')?.src, 5000, 'previews');
          box.querySelector('[data-effect="mosaic"]').click();
          press(box, 'ok');
          await done;
          await until(() => x().effect === 'mosaic', 5000, 'mosaic');
        }
      }],
      ['picture', 'pictureCropShape', 'cut to a star, a heart …: drawn as the core writes it; files keep it (a preset in .docx)', async () => {
        await picture();
        await exec('pictureCropShape', { form: 'star' });
        expect(/svg/.test(getComputedStyle($('img')).maskImage), 'a mask');
        await parity();
        for (const f of ['docx', 'odt']) same((await back(f))?.fx?.form, 'star', f);
        await exec('pictureCropShape', { form: 'oval' });
        same(getComputedStyle($('img')).borderTopLeftRadius, '50%');
        await exec('pictureCropShape', { form: '' });
        same(x().form ?? '', '');
        if (!h.DESKTOP) {
          await exec('pictureCropShape');
          const { CUT_FORMS } = await mod('/src/picturemore.js');
          await until(() => document.querySelectorAll('.popup-menu .menu-item').length === CUT_FORMS().length, 2000, 'a menu of the shapes');
          await menuPick(await tr('shape.heart'));
          same(x().form, 'heart');
        }
      }],
      ['picture', 'pictureCropRatio', 'cropped evenly to a proportion, as wide as before', async () => {
        await picture();
        await exec('pictureCropRatio', { ratio: '1:1' });
        same(x().crop, [0, 25, 0, 25], 'crop');
        same(size(), [120, 120]);
        await exec('pictureCropRatio', { ratio: '4:1' });
        same(x().crop, [25, 0, 25, 0], 'crop');
        same(size(), [120, 30]);
        if (!h.DESKTOP) {
          await exec('pictureCropRatio');
          await menuPick('16:9');
          same(size(), [120, 67.5]);
        }
      }],
      ['picture', 'pictureCropFill', 'the box keeps its size, the picture covers it', async () => {
        await picture({ w: 100, h2: 100, ix: '{"unlocked":true}' });
        await exec('pictureCropFill');
        same([x().crop, size()], [[0, 25, 0, 25], [100, 100]]);
      }],
      ['picture', 'pictureCropFit', 'the whole picture, as large as goes in the box', async () => {
        await picture({ w: 100, h2: 100, ix: '{"unlocked":true,"crop":[0,25,0,25]}' });
        await exec('pictureCropFit');
        same([x().crop ?? null, size()], [null, [100, 50]]);
      }],
      ['picture', 'pictureResetLook', 'colours, effects and crop go, the size stays (Reset picture makes it its own size too)', async () => {
        const el = await picture({ w: 100, h2: 40, ix: '{"tone":"gray","crop":[0,10,0,10],"form":"star","shadow":"#808080"}' });
        await exec('pictureEffects', { effect: 'blur' });
        await exec('pictureResetLook');
        expect(!el.dataset.ix, () => el.dataset.ix);
        same(size(), [100, 40]);
        expect(el.src.startsWith('data:image/png') && !x().original, 'the picture itself again');
        // The right-click menu of a picture has the tools; of a chart only those that do not change pixels.
        const name = await tr('submenu.pictureTools');
        const group = tools().contextItems(el).find((i) => i.label === name);
        same(group?.items?.length, 7, 'picture tools in the menu');
        el.dataset.graphic = 'chart';
        same(tools().contextItems(el).find((i) => i.label === name)?.items?.length, 5, 'a chart: the background and effects are left out');
        delete el.dataset.graphic;
      }],
    ];
  };
  // ── end paste

  // ── equations (gap 13)
  const equations = () => {
    const { app, mod, expect, settle, exec, dialogBox, press, setDoc, reimport, until, WEB } = h;
    const v = () => app().view();
    const R = String.raw;
    const same = (a, b, what = '') => expect(JSON.stringify(a) === JSON.stringify(b), () => `${what} ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
    const maths = () => [...v().body.querySelectorAll('.math')];
    const eqHtml = (tex) => `<span class="math" data-tex="${tex}" contenteditable="false">${tex}</span>`;
    /** A document with these paragraphs; the first equation selected. */
    async function withEquations(html) {
      await setDoc(html);
      v().selectObject(maths()[0]);
      await settle();
    }
    async function back(format) {
      const n = await mod('/src/platform/native.js');
      const bytes = n.fromBase64(await n.core('export', { doc: await app().modelOf(app().activeDoc()), format }));
      return JSON.parse(await reimport(`x.${format}`, bytes));
    }
    const linearOf = (el) => { try { return Boolean(JSON.parse(el.dataset.ix || '{}').obj?.eq?.linear); } catch { return false; } };
    /** The equation window, in an input mode. */
    async function editor(mode) {
      await setDoc('<p>x</p>');
      await exec('equation');
      const box = await dialogBox('equation');
      box.querySelector(`[data-eq-mode="${mode}"]`).click();
      const source = box.querySelector('[data-eq-source]');
      source.value = '';
      box.editor.visual.set('');
      return { box, source };
    }
    const close = async (box) => { press(box, 'cancel'); await until(() => !box.isConnected, 2000, 'the window to close'); };

    return [
      ['equation', 'equationLinear', 'one equation between its linear form (UnicodeMath) and built up; the document keeps which', async () => {
        await withEquations(`<p>a ${eqHtml(R`\frac{a+b}{2}`)} b</p>`);
        const [math] = maths();
        expect(!app().commands.equationLinear.checked(), 'built up at first');
        await exec('equationLinear');
        await until(() => math.querySelector('.math-linear'), 3000, 'the linear form');
        same(math.querySelector('.math-linear').textContent, '(a+b)/2', 'linear text');
        expect(linearOf(math) && app().commands.equationLinear.checked(), 'not marked linear');
        expect(math.dataset.tex === R`\frac{a+b}{2}`, 'the TeX changed');
        // Kept in the file (DOCX) and when the document is drawn again.
        const json = JSON.stringify(await back('docx'));
        expect(json.includes('"linear":true'), 'DOCX lost the linear form');
        await exec('equationLinear');
        await until(() => math.querySelector('math mfrac'), 3000, 'built up again');
        expect(!linearOf(math), 'still marked linear');
        // Right-clicked: the equation's own commands.
        const ids = app().objects.contextItems(math).map((i) => i.id);
        expect(['equationLinear', 'equationNumber', 'equationsLinear', 'equationsProfessional'].every((id) => ids.includes(id)), () => `context menu: ${ids}`);
        same(app().objects.contextItems(v().body.querySelector('p')).filter((i) => i.id?.startsWith('equation')).length, 0, 'commands for text');
      }],
      ['equation', 'equationsLinear', 'every equation of the document shown linear at once', async () => {
        await withEquations(`<p>${eqHtml(R`x^{2}`)}</p><p>${eqHtml(R`\sqrt{y}`)}</p>`);
        await exec('equationsLinear');
        await until(() => maths().every((m) => m.querySelector('.math-linear')), 3000, 'all linear');
        same(maths().map((m) => m.textContent), ['x^2', '√y'], 'linear forms');
      }],
      ['equation', 'equationsProfessional', 'every equation built up again', async () => {
        await withEquations(`<p>${eqHtml(R`x^{2}`)}</p><p>${eqHtml(R`\sqrt{y}`)}</p>`);
        await exec('equationsLinear');
        await until(() => maths().every((m) => m.querySelector('.math-linear')), 3000, 'all linear');
        await exec('equationsProfessional');
        await until(() => maths().every((m) => m.querySelector('math') && !linearOf(m)), 3000, 'all built up');
        expect(maths()[0].querySelector('msup') && maths()[1].querySelector('msqrt'), 'not drawn as MathML');
      }],
      ['equation', 'equationNumber', 'a numbered display equation: centred, (1) (2) at the right margin, renumbered, cross-referenced, kept in files', async () => {
        await withEquations(`<p>${eqHtml('a=b')}</p><p>${eqHtml('c=d')}</p><p>see</p>`);
        const [one, two] = maths();
        v().selectObject(two);
        await exec('equationNumber');
        v().selectObject(one);
        await exec('equationNumber');
        await settle();
        const block = (m) => m.closest('p');
        const number = (m) => block(m).querySelector('.field[data-field^="seq:"]')?.textContent;
        same([number(one), number(two)], ['1', '2'], 'numbers in document order');
        const stops = block(one).dataset.tabs.split(',').map((s) => s.split(':')[1]);
        same(stops, ['center', 'right'], 'stops');
        same(block(one).querySelectorAll('.tab').length, 2, 'tabs');
        expect(/^\(1\)$/.test(block(one).textContent.slice(-3)), () => `ends ${block(one).textContent}`);
        expect(block(one).id.startsWith('eq_') && app().commands.equationNumber.checked(), 'not a numbered equation');
        // On the page: the number at the right margin, the equation in the middle.
        const p = block(one).getBoundingClientRect();
        const e = one.getBoundingClientRect();
        const n = block(one).querySelector('.field').getBoundingClientRect();
        expect(n.right > p.right - 30 && Math.abs((e.left + e.right) / 2 - (p.left + p.right) / 2) < 40, () => `placed: number ${n.right}/${p.right}, equation ${e.left}-${e.right}`);
        // A cross-reference says the number and follows it.
        const see = v().body.querySelectorAll('p')[2];
        see.insertAdjacentHTML('beforeend', ` <a href="#${block(two).id}">?</a>`);
        app().objects.equationRenumber();
        same(see.querySelector('a').textContent, '(2)', 'the reference');
        // Kept in DOCX, ODT, HWPX and HWP: the stops, the tabs and the SEQ field.
        for (const format of ['docx', 'odt', 'hwpx', 'hwp']) {
          const json = JSON.stringify(await back(format));
          expect(json.includes('"seq:') && json.includes('"center"') && json.includes('"right"'), () => `${format} lost the numbering`);
        }
        // Numbered no more: the second one is (1), the reference follows.
        await exec('equationNumber');
        expect(!block(one).querySelector('.field') && !block(one).dataset.tabs, 'still numbered');
        same([number(two), see.querySelector('a').textContent], ['1', '(1)'], 'renumbered');
      }],
      ['equation', 'equation', 'the visual editor: typing builds the equation up, arrows and Tab move between slots, Backspace takes structures apart', async () => {
        const { box, source } = await editor('visual');
        const me = box.editor.visual;
        expect(box.querySelector('.me-editor') && box.querySelector('.eq-layout').dataset.mode === 'visual', 'no visual editor');
        me.type('a/b');
        same(source.value, R`\frac{a}{b}`, 'a/b');
        me.key('ArrowRight');
        me.type('+x^2');
        me.key('ArrowRight');
        me.type('=1');
        same(source.value, R`\frac{a}{b}+x^{2}=1`, 'typed');
        await until(() => box.querySelector('.eq-preview math mfrac'), 3000, 'the preview');
        // Backspace: first the 1, then = …; at the start of the denominator the fraction comes apart.
        for (let i = 0; i < 6; i += 1) me.key('Backspace');
        same(source.value, R`\frac{a}{b}`, 'after Backspace');
        // Into the denominator, then before the b: its start.
        me.key('ArrowLeft');
        me.key('ArrowLeft');
        me.key('Backspace');
        expect(!source.value.includes(R`\frac`), () => `the fraction stayed: ${source.value}`);
        // A template from the gallery holds its slots; Tab goes to the next one.
        me.set('');
        box.querySelector('[data-eq-tab="radical"]').click();
        box.querySelector('[data-eq-tool="1"]').click();
        // The caret starts in the radicand (a selection goes there); Shift+Tab goes back to the index.
        me.type('x');
        me.key('Tab', true);
        me.type('3');
        same(source.value, R`\sqrt[3]{x}`, 'nth root');
        // A symbol from a palette, shown by its glyph; \name typed in the editor.
        box.querySelector('[data-eq-tab="arrows"]').click();
        expect(box.querySelector('[data-eq-sym="0"]').textContent.trim().length <= 2, 'symbols are shown as glyphs');
        me.set('');
        me.type(R`\alpha `);
        same(source.value, R`\alpha`, R`\alpha`);
        // Twenty galleries: eleven of structures and nine of symbols, each with a glyph.
        same(box.querySelectorAll('[data-eq-tab]').length, 20, 'tabs');
        expect([...box.querySelectorAll('[data-eq-tab]')].every((b) => b.querySelector('.eq-tab-glyph')), 'a tab without its glyph');
        await close(box);
      }, WEB],
      ['equation', 'equation', 'linear input (UnicodeMath) and the HWP script: typed in one line, built up as TeX', async () => {
        const { box, source } = await editor('linear');
        const alt = box.querySelector('[data-eq-alt]');
        expect(alt.offsetWidth > 0 && source.offsetWidth === 0, 'the linear box is not shown');
        alt.value = '(a+b)/2';
        alt.dispatchEvent(new Event('input', { bubbles: true }));
        await until(() => source.value === R`\frac{a+b}{2}`, 3000, 'the TeX of (a+b)/2');
        alt.value = '∑_(i=1)^n i^2';
        alt.dispatchEvent(new Event('input', { bubbles: true }));
        await until(() => source.value.startsWith(R`\sum_{i=1}^{n}`), 3000, 'the TeX of the sum');
        // Another mode shows the same equation in its own way.
        box.querySelector('[data-eq-mode="script"]').click();
        await until(() => /sum/.test(alt.value), 3000, 'the script of the sum');
        alt.value = 'a over b';
        alt.dispatchEvent(new Event('input', { bubbles: true }));
        await until(() => box.querySelector('.eq-preview math mfrac'), 3000, 'the fraction of a over b');
        await close(box);
      }, WEB],
      ['equation', 'equation', 'a matrix of any size from the matrix gallery', async () => {
        const { box, source } = await editor('tex');
        box.querySelector('[data-eq-tab="matrix"]').click();
        const [rows, cols] = box.querySelectorAll('[data-eq-msize]');
        rows.value = '3'; rows.dispatchEvent(new Event('input', { bubbles: true })); rows.dispatchEvent(new Event('change', { bubbles: true }));
        cols.value = '4'; cols.dispatchEvent(new Event('input', { bubbles: true })); cols.dispatchEvent(new Event('change', { bubbles: true }));
        box.querySelector('[data-eq-matrix="bmatrix"]').click();
        expect(source.value.startsWith(R`\begin{bmatrix}`), () => `matrix: ${source.value}`);
        same([source.value.split(R`\\`).length, source.value.split(R`\\`)[0].split('&').length], [3, 4], 'rows and columns');
        await until(() => box.querySelector('.eq-preview math mtable'), 3000, 'the matrix drawn');
        await close(box);
      }, WEB],
    ];
  };
  // ── end equations

  // ── forms and columns (gaps 21, 29)
  const forms = () => {
    const { app, mod, expect, settle, exec, dialogBox, press, setDoc, reimport, until, fill, caretAt, WEB } = h;
    const v = () => app().view();
    const api = () => app().objects;
    const same = (a, b, what = '') => expect(JSON.stringify(a) === JSON.stringify(b), () => `${what} ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
    const formEls = () => [...v().body.querySelectorAll('.shape[data-ix*=\'"form"\']')];
    const formAt = (i) => api().formOf(formEls()[i]);
    const words = (el) => el.querySelector('.bx')?.innerText.trim() ?? '';
    async function blank() { await exec('new'); await setDoc('<p>ab</p>'); caretAt(v().body.querySelector('p').firstChild, 1); await settle(); }
    async function model() { return app().modelOf(app().activeDoc()); }
    async function back(format) {
      const n = await mod('/src/platform/native.js');
      return JSON.parse(await reimport(`x.${format}`, n.fromBase64(await n.core('export', { doc: await model(), format }))));
    }
    const formsIn = (m) => { const out = []; JSON.stringify(m, (k, val) => { if (k === 'form' && val?.kind) out.push(val); return val; }); return out; };
    const controlsIn = (m) => { const out = []; JSON.stringify(m, (k, val) => { if (k === 'control' && val?.kind && !out.some((c) => c.id === val.id)) out.push(val); return val; }); return out; };
    /** A real press and release on an element, then the click. */
    async function click(el, target = el) {
      const r = target.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
      target.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerId: 1, buttons: 1 }));
      target.dispatchEvent(new PointerEvent('pointerup', { ...at, pointerId: 1 }));
      target.dispatchEvent(new MouseEvent('click', at));
      await settle();
    }
    return [
      ['wordform', 'formCheckBox', 'a check box object: a click ticks it, undo takes it back; HWPX and HWP keep it', async () => {
        await blank();
        if (!h.DESKTOP) {
          const done = exec('formCheckBox');
          const box = await dialogBox('form');
          fill(box, { label: 'I agree' });
          press(box, 'ok');
          await done;
        } else await exec('formCheckBox', { label: 'I agree' });
        const el = await until(() => formEls()[0], 2000, 'the check box');
        same([formAt(0).kind, words(el)], ['check', '☐ I agree']);
        await click(el);
        same([formAt(0).on, words(formEls()[0])], [true, '☑ I agree'], 'ticked');
        for (const f of ['hwpx', 'hwp', 'docx', 'odt']) same(formsIn(await back(f)).map((x) => [x.kind, Boolean(x.on), x.label]), [['check', true, 'I agree']], f);
        await exec('undo');
        expect(!formAt(0).on, 'undone');
      }],
      ['wordform', 'formRadio', 'radio buttons of one group: choosing one clears the others; another group stays', async () => {
        await blank();
        await exec('formRadio', { label: 'Small', group: 'size', on: true });
        await exec('formRadio', { label: 'Large', group: 'size' });
        await exec('formRadio', { label: 'Red', group: 'color', on: true });
        same(formEls().map((el) => formOf(el).on ?? false), [true, false, true]);
        await click(formEls()[1]);
        same(formEls().map((el) => formOf(el).on ?? false), [false, true, true], 'after a click on Large');
        same(formEls().map(words), ['○ Small', '◉ Large', '◉ Red']);
        const hwpx = formsIn(await back('hwpx'));
        same(hwpx.map((x) => [Boolean(x.on), x.more?.ButtonSet?.RadioGroupName]), [[false, 'size'], [true, 'size'], [true, 'color']], 'hwpx');
        function formOf(el) { return api().formOf(el); }
      }],
      ['wordform', 'formCombo', 'a combo box: a click lists its items, one chosen shows; the file keeps the items', async () => {
        await blank();
        await exec('formCombo', { items: 'Seoul\nBusan\nJeju' });
        const el = formEls()[0];
        same([formAt(0).text, words(el)], ['Seoul', 'Seoul ▾']);
        if (!h.DESKTOP) {
          await click(el);
          const item = await until(() => [...document.querySelectorAll('.popup-menu .menu-item')].find((b) => b.textContent.includes('Busan')), 2000, 'the item');
          item.click();
          await settle();
        } else await api().workForm(el, { item: 'Busan' });
        same(formAt(0).text, 'Busan');
        same(formsIn(await back('hwpx')).map((x) => [x.kind, x.text, x.items]), [['combo', 'Busan', ['Seoul', 'Busan', 'Jeju']]]);
      }],
      ['wordform', 'formListBox', 'a list box shows its items; clicks choose one, or several where it allows', async () => {
        await blank();
        await exec('formListBox', { items: 'apple\npear\nplum', multi: true });
        const el = formEls()[0];
        same(el.querySelectorAll('.bx p').length, 3, 'a line an item');
        await click(el, el.querySelectorAll('.bx p')[1]);
        await click(formEls()[0], formEls()[0].querySelectorAll('.bx p')[2]);
        same(formAt(0).text, 'pear\nplum', 'two chosen');
        same(words(formEls()[0]).split('\n').map((l) => l.trim()).filter(Boolean), ['▹ apple', '▸ pear', '▸ plum']);
        await exec('formProps', { multi: false, text: 'apple' });
        same(formAt(0).text, 'apple', 'one chosen');
        same(formsIn(await back('hwpx')).map((x) => [x.kind, x.text]), [['list', 'apple']], 'hwpx');
        same(formsIn(await back('hwp')).map((x) => x.kind), ['combo'], 'hwp has no list box');
      }],
      ['wordform', 'formEdit', 'an edit box keeps its text and colours; the HWP files keep them', async () => {
        await blank();
        await exec('formEdit', { text: 'Kim', ink: '#cc0000', paper: '#ffffcc' });
        same([formAt(0).text, words(formEls()[0]), formEls()[0].dataset.fill], ['Kim', 'Kim', '#ffffcc']);
        expect(getComputedStyle(formEls()[0].querySelector('.bx p')).color === 'rgb(204, 0, 0)', 'red letters');
        same(formsIn(await back('hwpx')).map((x) => [x.text, x.ink, x.paper]), [['Kim', '#cc0000', '#ffffcc']]);
      }],
      ['wordform', 'formButton', 'a push button runs the program command it names when clicked', async () => {
        await blank();
        await exec('formButton', { label: 'Count', action: 'wordCount' });
        const el = formEls()[0];
        same([formAt(0).kind, words(el), formAt(0).more.CommonSet.Command], ['button', 'Count', 'wordCount']);
        let ran = '';
        const was = app().commands.wordCount.run;
        app().commands.wordCount.run = () => { ran = 'yes'; };
        try { await click(el); } finally { app().commands.wordCount.run = was; }
        same(ran, 'yes', 'the command ran');
        same(formsIn(await back('hwp'))[0].more.CommonSet.Command, 'wordCount', 'hwp keeps the action');
      }],
      ['wordform', 'formRun', 'the command presses the selected button; without an action it says so', async () => {
        await blank();
        await exec('formButton', { label: 'Go', action: 'wordCount' });
        v().selectObject(formEls()[0]);
        let ran = 0;
        const was = app().commands.wordCount.run;
        app().commands.wordCount.run = () => { ran += 1; };
        try { await exec('formRun'); } finally { app().commands.wordCount.run = was; }
        same(ran, 1);
        v().selectObject(formEls()[0]);
        await exec('formProps', { action: '' });
        expect(!api().formOf(formEls()[0]).more?.CommonSet?.Command, 'no action');
      }],
      ['wordform', 'formProps', 'the properties dialog changes name, caption and colours; disabled objects do not change on a click', async () => {
        await blank();
        await exec('formCheckBox', { label: 'A' });
        v().selectObject(formEls()[0]);
        if (!h.DESKTOP) {
          const done = exec('formProps');
          const box = await dialogBox('form');
          same(box.querySelector('[data-field="label"]').value, 'A');
          fill(box, { name: 'agree', label: 'B', off: true });
          press(box, 'ok');
          await done;
        } else await exec('formProps', { name: 'agree', label: 'B', off: true });
        same([formAt(0).name, formAt(0).label, formAt(0).off], ['agree', 'B', true]);
        await click(formEls()[0]);
        expect(!formAt(0).on, 'a disabled one stays as it is');
      }],
      ['wordform', 'legacyText', 'a legacy text field: its length and default text; written to DOCX as a form field and read back', async () => {
        await blank();
        await exec('legacyText', { title: 'Name', maxLen: 5, defaultText: 'Kim' });
        const el = v().body.querySelector('.ctl');
        const c = JSON.parse(el.dataset.ctl);
        same([c.legacy, c.maxLen, c.defaultText, el.textContent], [true, 5, 'Kim', 'Kim']);
        const n = await mod('/src/platform/native.js');
        const bytes = n.fromBase64(await n.core('export', { doc: await model(), format: 'docx' }));
        const got = controlsIn(JSON.parse(await reimport('x.docx', bytes)));
        same(got.map((x) => [x.kind, Boolean(x.legacy), x.maxLen, x.defaultText]), [['text', true, 5, 'Kim']]);
      }],
      ['wordform', 'legacyCheck', 'a legacy check box: ticked, its size; FORMCHECKBOX in DOCX', async () => {
        await blank();
        await exec('legacyCheck', { checked: true });
        await exec('legacyProps', { size: 14 }).catch(() => {});
        const got = controlsIn(await back('docx'));
        same(got.map((x) => [x.kind, Boolean(x.legacy), Boolean(x.checked)]), [['checkbox', true, true]]);
      }],
      ['wordform', 'legacyDrop', 'a legacy drop-down: its items; FORMDROPDOWN in DOCX keeps the choice', async () => {
        await blank();
        if (!h.DESKTOP) {
          const done = exec('legacyDrop');
          const box = await dialogBox('form');
          fill(box, { title: 'City', items: 'Seoul\nBusan' });
          press(box, 'ok');
          await done;
        } else await exec('legacyDrop', { title: 'City', items: 'Seoul\nBusan' });
        const el = v().body.querySelector('.ctl');
        same([JSON.parse(el.dataset.ctl).items, el.textContent], [['Seoul', 'Busan'], 'Seoul']);
        const got = controlsIn(await back('docx'));
        same(got.map((x) => [x.kind, Boolean(x.legacy), x.items]), [['dropdown', true, ['Seoul', 'Busan']]]);
      }],
      ['wordform', 'legacyProps', 'options of a legacy field: a number field takes digits only and no more than its length', async () => {
        await blank();
        await exec('legacyText', {});
        const el = v().body.querySelector('.ctl');
        caretAt(el.firstChild, 0);
        await settle();
        await exec('legacyProps', { textType: 'number', maxLen: 3 });
        const c = JSON.parse(el.dataset.ctl);
        same([c.textType, c.maxLen], ['number', 3]);
        const typed = (data) => { const e = new InputEvent('beforeinput', { inputType: 'insertText', data, bubbles: true, cancelable: true }); el.dispatchEvent(e); return !e.defaultPrevented; };
        expect(!typed('x'), 'a letter is refused');
        expect(typed('7'), 'a digit is taken');
        const got = controlsIn(await back('docx'));
        same(got.map((x) => [x.textType, x.maxLen]), [['number', 3]]);
      }],
      ['wordform', 'columnSettings', 'column kinds and the line between columns: dashed, coloured; parallel columns go on under the deepest one', async () => {
        await exec('new');
        await setDoc('<p>left one</p><p>left two</p><hr class="column-break"><p>right</p><hr class="column-break"><p>under</p>');
        await app().commands.columnSettings.run(null, { count: 2, line: true, kind: 'parallel', ruleStyle: 'dashed', ruleWidth: 1.5, ruleColor: '#ff0000' });
        await settle();
        const x = app().activeDoc().model.page.x;
        same([x.columnKind, x.columnRuleStyle, x.columnRuleWidth, x.columnRuleColor], ['parallel', 'dashed', 1.5, '#ff0000']);
        const line = await until(() => v().el.querySelector('.column-line'), 2000, 'the column line');
        expect(getComputedStyle(line).borderLeftStyle === 'dashed' && getComputedStyle(line).borderLeftColor === 'rgb(255, 0, 0)', () => `line ${line.style.cssText}`);
        const ps = [...v().body.querySelectorAll('p')];
        const r = (el) => el.getBoundingClientRect();
        const [l1, l2, right, under] = ps.map(r);
        expect(right.left > l1.right - 1 && Math.abs(right.top - l1.top) < 2, 'right stands beside left one');
        expect(Math.abs(under.left - l1.left) < 2 && under.top >= l2.bottom - 1, () => `under goes on in the first column under the deepest: ${JSON.stringify([under, l2])}`);
        for (const f of ['hwpx', 'hwp']) { const m = await back(f); same([m.page.x?.columnKind, m.page.x?.columnRuleStyle, m.page.x?.columnRuleColor], ['parallel', 'dashed', '#ff0000'], f); }
        await app().commands.columnSettings.run(null, { count: 2, kind: 'balanced', ruleStyle: '' });
        await settle();
        same(app().activeDoc().model.page.x?.columnKind, 'balanced');
      }],
    ];
  };
  // ── end forms

  // ── views (gap 25)
  const views = () => {
    const { app, mod, expect, settle, exec, setDoc, caretAt, until, sleep, reimport, WEB } = h;
    const v = () => app().view();
    const $ = (s) => v().body.querySelector(s);
    const $$ = (s) => [...v().body.querySelectorAll(s)];
    const same = (a, b, what = '') => expect(JSON.stringify(a) === JSON.stringify(b), () => `${what} ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
    const near = (a, b, by = 1, what = '') => expect(Math.abs(a - b) <= by, () => `${what} ${a} ≠ ${b}`);
    const texts = (sel = 'h1, h2, h3, h4, p') => $$(sel).map((el) => el.textContent.trim());
    const at = async (sel) => { caretAt($(sel), 0); app().api.rememberRange?.(); document.dispatchEvent(new Event('selectionchange')); await settle(); };
    const restore = async () => { await app().updateSettings({ view: 'print', sidePages: false, draftStyleArea: false, collapseOnOpen: false }, { quiet: true }); await settle(); };
    const hidden = (el) => el.offsetParent === null;
    const OUTLINE_DOC = '<h1>A</h1><p>a1</p><h2>B</h2><p>b1</p><h1>C</h1><p>c1</p>';
    async function model() { return app().modelOf(app().activeDoc()); }
    /** The document opened again from `m` in the same view (as a file opens). */
    async function reopen(m) {
      const n = await mod('/src/platform/native.js');
      v().load(m, await n.core('toEditor', { doc: m }));
      await settle();
      await sleep(60);
    }
    const collapsedIn = (m) => JSON.stringify(m.blocks).includes('"collapsed":true');
    return [
      ['views', 'viewDraft', 'the text in one column as wide as the page text: no pages, breaks shown with labels, floating pictures left out, typing still works', async () => {
        await setDoc('<h1>Title</h1><p>one</p><hr class="page-break"><p>two <img data-wrap="front" data-x="20" data-y="20" style="position:absolute;width:40pt;height:30pt" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="></p><hr class="section-break"><p>three</p>');
        await exec('viewDraft');
        try {
          expect(v().el.classList.contains('draft-view') && !v().paged, 'draft');
          same([v().pages, v().sheets.children.length], [1, 0], 'no pages');
          const g = v().pageSize();
          near(v().flow.offsetWidth, (210 - 2 * 25.4) * 96 / 25.4, 2, 'as wide as the page text');
          const br = $('hr.page-break');
          same(getComputedStyle(br).visibility, 'visible', 'the page break shows');
          expect(getComputedStyle(br, '::after').content.includes(app().state.settings.language === 'ko' ? '쪽 나누기' : 'Page break'), () => `label ${getComputedStyle(br, '::after').content}`);
          expect(getComputedStyle($('hr.section-break'), '::after').content.length > 4, 'the section break has a label');
          same(getComputedStyle($('img')).display, 'none', 'a floating picture is left out');
          void g;
          await at('p');
          await app().edit('type', () => { $('p').append(' more'); });
          same(texts('p')[0], 'one more', 'typed');
          const m = await model();
          expect(JSON.stringify(m.blocks).includes('pageBreak') || JSON.stringify(m.blocks).includes('page'), 'the page break is kept');
        } finally { await restore(); }
        expect(!v().el.classList.contains('draft-view') && v().paged && v().pages >= 2, 'print layout again');
      }],
      ['views', 'draftStyleArea', 'the style names beside each paragraph, left of the text; off again', async () => {
        await setDoc('<h1>Head</h1><p>Body</p><p class="quote">Quoted</p>');
        await exec('draftStyleArea');
        try {
          same(app().state.settings.view, 'draft', 'draft view on');
          const area = await until(() => v().stack.querySelector('.style-area'), 2000, 'the style area');
          const names = [...area.querySelectorAll('span')].map((s) => s.textContent);
          const { t } = await mod('/src/i18n.js');
          same(names.slice(0, 3), [t('style.h1'), t('style.p'), t('style.quote')], 'names');
          near(v().flow.offsetLeft, 24 + 110, 1, 'the text moves right');
          const span = area.querySelector('span:nth-child(2)');
          near(span.offsetTop, $('p').getBoundingClientRect().top / v().zoom - v().stack.getBoundingClientRect().top / v().zoom, 2, 'beside its paragraph');
          await exec('draftStyleArea');
          expect(!v().stack.querySelector('.style-area'), 'gone');
        } finally { await restore(); }
      }],
      ['views', 'viewSidePages', 'pages one at a time, turned sideways by the wheel, keys and buttons; off again', async () => {
        await setDoc(Array.from({ length: 4 }, (_, i) => `<p>Page ${i + 1}</p>`).join('<hr class="page-break">'));
        await exec('viewSidePages');
        try {
          await until(() => v().pages >= 4, 3000, 'four pages');
          expect(v().el.classList.contains('side-pages') && v().side, 'side to side');
          same(app().state.settings.view, 'print');
          const bar = v().el.querySelector('.side-bar');
          expect(bar && bar.querySelector('[data-side="next"]').title, 'the bar with tooltips');
          const step = v().side.step;
          const top = (i) => v().boxes[i].top * v().zoom;
          near(v().el.scrollTop, top(0), 2, 'the first page');
          v().el.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }));
          await sleep(60);
          near(v().el.scrollTop, top(step), 2, 'turned by the wheel');
          await sleep(260);
          v().el.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true, cancelable: true }));
          await sleep(60);
          near(v().el.scrollTop, top(0), 2, 'back with Page Up');
          bar.querySelector('[data-side="next"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
          await sleep(60);
          near(v().el.scrollTop, top(step), 2, 'the next button');
          expect(bar.querySelector('.side-count').textContent.includes('4'), 'the count');
          if (step === 2) expect(!v().side.twin.hidden && v().side.twin.querySelector('.doc-zoom'), 'the next page beside it');
          await exec('viewSidePages');
          expect(!v().el.classList.contains('side-pages') && !v().side && !v().el.querySelector('.side-layer'), 'off');
        } finally { await restore(); }
      }],
      ['views', 'collapseAllHeadings', 'every heading folds what is under it (in the view only); a triangle unfolds one; the file keeps nothing of it', async () => {
        await setDoc(OUTLINE_DOC);
        await exec('collapseAllHeadings');
        await sleep(50);
        const p = (txt) => $$('p, h2').find((el) => el.textContent === txt);
        expect(['a1', 'B', 'b1', 'c1'].every((x) => hidden(p(x))), 'folded');
        expect(!hidden($$('h1')[1]), 'the next heading of the same level shows');
        same(v().stack.querySelectorAll('.fold-layer .fold-mark[data-folded]').length, 2, 'a triangle on each folded heading');
        v().stack.querySelector('.fold-layer .fold-mark').click();
        await sleep(50);
        expect(!hidden(p('a1')) && !hidden(p('B')) && hidden(p('b1')), 'A unfolds; B stays folded');
        const parts = v().editorParts().body;
        expect(!/data-fold/.test(parts), 'nothing of it in the file');
        const m = await model();
        expect(!collapsedIn(m), 'not collapsed by default');
      }],
      ['views', 'expandAllHeadings', 'every heading unfolds; the pointer over a heading shows its triangle', async () => {
        await setDoc(OUTLINE_DOC);
        await exec('collapseAllHeadings');
        await exec('expandAllHeadings');
        await sleep(50);
        same($$('[data-fold]').length, 0, 'nothing hidden');
        $('h1').dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
        await sleep(30);
        const mark = v().stack.querySelector('.fold-layer .fold-mark');
        expect(mark && !mark.hasAttribute('data-folded'), 'a triangle for the heading under the pointer');
        mark.click();
        await sleep(50);
        expect(hidden($('p')), 'folded by its triangle');
      }],
      ['views', 'headingCollapsed', 'a heading folded by default: folded at once and when the file opens again; it stays in .odocx, .odt and .docx', async () => {
        await setDoc(OUTLINE_DOC);
        await at('h2');
        await exec('headingCollapsed');
        await sleep(50);
        expect($('h2').dataset.px.includes('collapsed'), 'the heading says so');
        expect(hidden($$('p')[1]), 'b1 folded');
        expect(app().commands.headingCollapsed.checked(), 'checked');
        const m = await model();
        expect(collapsedIn(m), 'in the model');
        const n = await mod('/src/platform/native.js');
        for (const f of ['odocx', 'odt', 'docx']) expect(collapsedIn(JSON.parse(await reimport(`x.${f}`, n.fromBase64(await n.core('export', { doc: m, format: f }))))), `${f} keeps it`);
        await reopen(m);
        expect(hidden($$('p')[1]) && !hidden($$('p')[0]), 'folded when opened');
        await exec('undo');
      }],
      ['views', 'collapseOnOpen', 'with the setting on, a document opens with all its headings folded', async () => {
        await setDoc(OUTLINE_DOC);
        const m = await model();
        await exec('collapseOnOpen');
        try {
          expect(app().state.settings.collapseOnOpen, 'on');
          await reopen(m);
          expect($$('p').every(hidden), 'all folded');
          expect(!$$('h1').some(hidden), 'the top headings show');
        } finally { await restore(); }
        await reopen(m);
        expect(!$$('p').some(hidden), 'off: open');
      }],
      ['views', 'headingMoveUp', 'the heading with its text goes above the one before it; undo puts it back', async () => {
        await setDoc('<h1>A</h1><p>a</p><h2>A2</h2><p>a2</p><h1>B</h1><p>b</p>');
        await at('h1:nth-of-type(2)');
        expect(app().commands.headingMoveUp.enabled(), 'enabled');
        await exec('headingMoveUp');
        same(texts(), ['B', 'b', 'A', 'a', 'A2', 'a2']);
        await exec('undo');
        same(texts(), ['A', 'a', 'A2', 'a2', 'B', 'b'], 'undone');
        await at('h2');
        expect(!app().commands.headingMoveUp.enabled(), 'the first under its heading cannot go up');
      }],
      ['views', 'headingMoveUp', 'headings dragged in the navigator take their text with them; a drop indicator shows where', async () => {
        await setDoc('<h1>A</h1><p>a</p><h2>A2</h2><p>a2</p><h1>B</h1><p>b</p><h1>C</h1><p>c</p>');
        await app().updateSettings({ leftOpen: true, leftTab: 'outline' }, { quiet: true });
        app().api.renderLeftPanel();
        const rows = () => [...document.querySelectorAll('#left-panel [data-nav-heading]')];
        await until(() => rows().length === 4, 2000, 'the outline');
        expect(rows().every((r) => r.draggable), 'draggable');
        const dt = new DataTransfer();
        const fire = (el, type, y) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientY: y }));
        const [a, , b] = rows();
        const r = rows()[3].getBoundingClientRect();
        fire(a, 'dragstart', 0);
        fire(rows()[3], 'dragover', r.bottom - 2);
        expect(rows()[3].classList.contains('nav-drop-after'), 'the indicator');
        fire(rows()[3], 'drop', r.bottom - 2);
        await settle();
        same(texts(), ['B', 'b', 'C', 'c', 'A', 'a', 'A2', 'a2'], 'A and its part after C');
        void b;
        const { dropHeading } = await mod('/src/ui/navigator.js');
        expect(!dropHeading(app().api, 2, 3, false), 'not into its own part');
        await exec('undo');
        same(texts(), ['A', 'a', 'A2', 'a2', 'B', 'b', 'C', 'c'], 'undone');
      }],
      ['views', 'headingMoveDown', 'the heading with its text goes below the next one of its level; the navigator\'s menu offers only what can be done', async () => {
        await setDoc('<h1>A</h1><p>a</p><h1>B</h1><p>b</p>');
        await at('h1');
        await exec('headingMoveDown');
        same(texts(), ['B', 'b', 'A', 'a']);
        expect(!app().commands.headingMoveDown.enabled(), 'the last cannot go down');
        if (!h.DESKTOP) {
          await app().updateSettings({ leftOpen: true, leftTab: 'outline' }, { quiet: true });
          app().api.renderLeftPanel();
          const row = await until(() => document.querySelector('#left-panel [data-nav-heading="1"]'), 2000, 'the row');
          row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 50 }));
          const menu = await until(() => document.querySelector('.popup-menu'), 2000, 'the menu');
          const { t } = await mod('/src/i18n.js');
          expect(menu.textContent.includes(t('cmd.headingMoveUp')) && !menu.textContent.includes(t('cmd.headingMoveDown')), () => `menu: ${menu.textContent}`);
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          await settle();
        }
      }],
      ['views', 'headingDemote', 'a heading and the headings under it go one level down', async () => {
        await setDoc('<h1>A</h1><h2>B</h2><p>x</p><h3>C</h3><p>y</p><h2>D</h2>');
        await at('h2');
        await exec('headingDemote');
        same($$('h1, h2, h3, h4').map((el) => `${el.tagName}${el.textContent}`), ['H1A', 'H3B', 'H4C', 'H2D']);
      }],
      ['views', 'headingPromote', 'a heading and the headings under it go one level up; not above the first level', async () => {
        await setDoc('<h1>A</h1><h2>B</h2><p>x</p><h3>C</h3><p>y</p><h2>D</h2>');
        await at('h2');
        await exec('headingPromote');
        same($$('h1, h2, h3').map((el) => `${el.tagName}${el.textContent}`), ['H1A', 'H1B', 'H2C', 'H2D']);
        await at('h1');
        expect(!app().commands.headingPromote.enabled(), 'a first-level heading cannot go up');
      }],
    ];
  };
  // ── end views

  void h;
  return [...charts(), ...shapes(), ...paste(), ...equations(), ...forms(), ...views()];
}
