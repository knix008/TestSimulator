// "Structure" is the tab the left panel of every editor opens with: the first tab, chosen when the program
// starts, showing what the document is made of. Each check: [name, async fn].
export default function checks(h) {
  const { app, until, settle, expect, exec, closeOffice, textPdf } = h;
  const panel = () => document.querySelector('#left-panel');
  const all = (q) => [...panel().querySelectorAll(q)];
  const names = () => all('.st-name > span').map((x) => x.textContent);
  const row = (text) => all('.st-name').find((b) => b.querySelector('span').textContent.includes(text));
  const click = async (text) => { const b = await until(() => row(text), 3000, `the row "${text}" of ${names().join(' | ')}`); b.click(); await settle(); };
  const has = (...texts) => until(() => texts.every((x) => row(x)), 4000, `${texts.join(', ')}`).catch(() => { throw new Error(`rows: ${names().join(' | ')}; wanted ${texts.join(', ')}`); });
  /** The tab as it is for a type that was not used yet. */
  async function open(kind, bytes) {
    await closeOffice();
    app().updateSettings({ leftOpen: true }, { quiet: true });
    if (bytes) await app().openOfficeBytes('structure.pdf', bytes); else await app().newOffice(kind);
    const e = await until(() => app().activeEditor(kind), 8000, kind);
    await settle();
    const first = panel().querySelector('[data-panel-tab]');
    first.click(); await settle();
    const title = (await h.mod('/src/i18n.js')).t('panel.structure');
    expect(first.title === title && panel().querySelector('.side-title').title === first.title, `the first tab is ${first.title}`);
    return e;
  }

  return [
    ['structure › every editor starts with its structure in the left panel', async () => {
      const read = async (file) => (await fetch(new URL(file, location.href))).text();
      const tabs = { 'src/sheet/sheetui.js': 'structure', 'src/slide/slideui.js': 'outline', 'src/pdf/pdfui.js': 'structure', 'src/diagram/diagramui.js': 'structure', 'src/markdown/mdui.js': 'outline', 'src/latex/desk.js': 'outline' };
      for (const [file, tab] of Object.entries(tabs)) expect(new RegExp(`panelState\\('\\w+', \\{ left: '${tab}'`).test(await read(file)), `${file} starts with another tab`);
      expect(/loadSettings\(store\), leftTab: 'outline'/.test(await read('src/app.js')), 'the word processor starts with the tab of last time');
    }, { inPage: true }],
    ['structure › a text: headings, tables and pictures; a click goes there; a group folds', async () => {
      await closeOffice();
      const a = app();
      await a.newDocument();
      const v = await until(() => a.view(), 5000, 'the editor');
      a.updateSettings({ leftOpen: true, leftTab: 'outline' }, { quiet: true });
      a.edit('test', () => { v.body.innerHTML = '<p>Only words</p>'; });
      await settle();
      await has('Only words');
      a.edit('test', () => { v.body.innerHTML = '<h1>Chapter A</h1><p>Words</p><table><tbody><tr><td>First cell</td><td>b</td></tr></tbody></table><h2>Part B</h2><p><img alt="A lamp" width="20" height="20" src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'20\' height=\'20\'/%3E"></p>'; });
      await settle();
      await has('First cell', 'A lamp');
      expect(all('[data-nav-heading]').length === 2 && !row('Words'), names().join(' | '));
      await click('First cell');
      expect(getSelection().anchorNode?.parentElement?.closest('td') || getSelection().anchorNode?.closest?.('td'), 'the caret is not in the table');
      await click('A lamp');
      expect(a.view().object?.alt === 'A lamp', 'the picture is not selected');
      const group = panel().querySelector('.insert-group');
      group.click();
      expect(group.getAttribute('aria-expanded') === 'false' && !panel().querySelector('.nav-outline').offsetHeight, 'the group stays open');
      a.renderPanels?.('left');
      a.updateSettings({ leftOpen: true }, { quiet: true });
      expect(!panel().querySelector('.nav-outline').offsetHeight, 'drawn again it is open');
      panel().querySelector('.insert-group').click();
      expect(panel().querySelector('.nav-outline').offsetHeight > 0, 'it does not unfold');
    }],
    ['structure › a workbook: its sheets with their charts, and the names', async () => {
      const e = await open('sheet');
      await e.apply('test', [{ op: 'setMany', sheet: 0, r: 0, c: 0, rows: [['Item', 'Qty'], ['Pen', '3'], ['Ink', '5']] }, { op: 'name', name: 'Stock', ref: "'" + e.book.sheets[0].name + "'!$A$2:$B$3" }, { op: 'chart', sheet: 0, id: 'c1', chart: { id: 'c1', type: 'column', title: 'Sales', data: 'A1:B3', headers: true, x: 200, y: 10, w: 200, h: 140 } }]);
      await e.apply('addSheet', [{ op: 'addSheet', at: 1 }]);
      e.showSheet(1);
      await settle();
      await has(e.book.sheets[0].name, e.book.sheets[1].name, 'Sales', 'Stock');
      await click('Sales');
      expect(e.sheetIndex === 0 && e.selectedObject?.id === 'c1', 'the chart is not selected');
      await until(() => row('Sales').closest('.st-row').classList.contains('current'), 2000, 'the row of the chart lit');
      e.showSheet(1); await settle();
      await click('Stock');
      expect(e.sheetIndex === 0 && e.sel.ranges[0].r1 === 1 && e.sel.ranges[0].r2 === 2, JSON.stringify(e.sel.ranges));
      await click(e.book.sheets[1].name);
      expect(e.sheetIndex === 1, 'the sheet is not shown');
    }],
    ['structure › a presentation: the slides with their texts and objects', async () => {
      const e = await open('slide');
      if (e.pres.slides.length < 2) { await e.addSlide(); await until(() => e.pres.slides.length > 1, 4000, 'a second slide'); }
      e.change('test', () => {
        const s = e.pres.slides[1];
        const words = (text) => ({ paragraphs: text.split('\n').map((x) => ({ runs: [{ text: x }] })) });
        s.elements = [{ id: 't1', type: 'text', placeholder: 'title', x: 40, y: 20, w: 600, h: 60, text: words('Plans') }, { id: 'b1', type: 'text', placeholder: 'body', x: 40, y: 100, w: 600, h: 200, text: words('First point\nSecond point') }, { id: 's1', type: 'shape', shape: 'rect', name: 'Blue box', x: 40, y: 320, w: 80, h: 40 }];
      });
      e.go(0);
      await settle();
      await has('Plans', 'First point', 'Second point', 'Blue box');
      expect(all('.st-name').filter((b) => b.textContent.includes('First point')).length === 1, 'a line is listed twice');
      await click('Blue box');
      expect(e.index === 1 && e.selection.includes('s1'), `${e.index} ${e.selection}`);
      e.change('test', () => { e.pres.sections = [{ name: 'Opening', start: 0 }, { name: 'Middle', start: 1 }]; });
      await settle();
      await has('Opening', 'Middle');
      await exec('sl.foldSections'); await settle();
      expect(!row('Plans').offsetHeight, 'the folded section shows its slide');
      row('Middle').parentElement.querySelector('.st-fold').click(); await settle();
      expect(row('Plans').offsetHeight > 0, 'the arrow does not unfold the section');
    }],
    ['structure › a PDF: its bookmarks or headings, and the pages', async () => {
      const e = await open('pdf', textPdf(['Page one', 'Page two', 'Page three']));
      await until(() => all('[data-act^="page:"]').length === 3, 4000, 'the pages');
      all('[data-act="page:2"]')[0].click();
      await settle();
      expect(e.page === 2, `page ${e.page}`);
      await until(() => all('[data-act="page:2"]')[0].closest('.st-row').classList.contains('current'), 2000, 'the page lit');
      await e.edit('outline', [{ op: 'setOutline', items: [{ title: 'Start', page: 0, y: 0, children: [{ title: 'Inside', page: 1, y: 0, children: [] }] }] }]);
      await has('Start', 'Inside'); await click('Inside'); expect(e.page === 1, `page ${e.page}`);
    }],
    ['structure › a diagram: the pages with their shapes and what the lines join', async () => {
      const e = await open('diagram');
      const m = await h.mod('/src/diagram/makers.js');
      app().kinds.diagram.addDrawing(e, m.makeDiagram('flow', 'Begin\nFinish', { language: 'en' }));
      await settle();
      await has('Begin', 'Finish', '→');
      e.select([]); await settle();
      await click('Finish');
      expect(e.shapes.length === 1 && e.shapes[0].text.includes('Finish'), 'the shape is not selected');
      await until(() => row('Finish').closest('.st-row').classList.contains('current'), 2000, 'its row lit');
    }],
    ['structure › Markdown: headings as a tree, tables, pictures and code', async () => {
      const e = await open('markdown');
      const text = '# Top\n\n## Under\n\n| Name | Age |\n|---|---|\n| a | 1 |\n\n![A cat](cat.png)\n\n```js\n# not a heading\n```\n';
      e.box.focus(); e.box.select(); document.execCommand('insertText', false, text);
      await has('Top', 'Under', 'Name · Age', 'A cat', 'js');
      expect(!row('not a heading') && row('Under').closest('.st-kids .st-kids'), names().join(' | '));
      await click('Name · Age');
      expect(e.text.slice(e.sel[0]).startsWith('| Name'), e.text.slice(e.sel[0], e.sel[0] + 20));
    }],
    ['structure › LaTeX: the first tab is the structure too', async () => {
      await open('latex');
      expect(panel().querySelector('[data-panel-tab="left:outline"].active'), 'another tab');
    }],
  ];
}
