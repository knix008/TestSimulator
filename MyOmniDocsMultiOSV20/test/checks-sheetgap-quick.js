// Checks of the spreadsheet's quick commands (sheetgap): Quick Analysis, recommended charts and pivot tables, the
// performance check and merging copies of a workbook. Loaded by test/checks.js; each check: [group, command id, what it
// shows, async fn, opts?].
export default function checks(h) {
  const { app, sleep, expect, until, settle, exec, dialogBox, press, closeOffice, fakeOpen } = h;

  const ed = () => app().activeEditor('sheet');
  const core = async (method, args) => (await h.mod('/src/platform/native.js')).core(method, args);
  const rg = (ref) => {
    const [a, b = a] = ref.split(':');
    const one = (s) => { const m = /^([A-Z]+)(\d+)$/.exec(s); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return { r: Number(m[2]) - 1, c: c - 1 }; };
    const p = one(a); const q = one(b);
    return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
  };
  const cell = (ref) => { const { r1, c1 } = rg(ref); return ed().cell(r1, c1); };
  const d = (ref) => cell(ref)?.d ?? '';
  const pick = (ref) => { const e = ed(); const r = rg(ref); e.select(r.r1, r.c1); e.sel.ranges = [r]; e.draw(); return e; };
  const put = (at, rows) => { const { r1, c1 } = rg(at); return ed().apply('test', [{ op: 'setMany', sheet: ed().sheetIndex, r: r1, c: c1, rows }]); };
  const DATA = [['Region', 'Item', 'Qty', 'Price'], ['East', 'Pen', '3', '1.5'], ['West', 'Pen', '5', '0.5'], ['East', 'Ink', '2', '40'], ['West', 'Ink', '7', '35'], ['East', 'Pen', '1', '1.5']];
  async function fresh(rows = DATA) {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => ed(), 6000, 'the sheet editor');
    if (rows) await put('A1', rows);
    e.select(0, 0);
    await settle();
    return e;
  }
  let problems = null;
  async function aligned(what) {
    problems ??= (await import(h.partUrl('align.js'))).alignmentProblems;
    await settle();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const list = problems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] });
    expect(!list.length, () => `${what}: ${list.join(' | ')}`);
  }
  async function bothLanguages(run) {
    const { language } = app().state.settings;
    try { for (const l of ['ko', 'en']) { app().updateSettings({ language: l }, { quiet: true }); await settle(); await run(l); } } finally { app().updateSettings({ language }, { quiet: true }); await settle(); }
  }
  const over = (el) => el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
  const leave = (el) => el.dispatchEvent(new PointerEvent('pointerleave', { bubbles: false }));
  /** Opens Quick Analysis on the selection and shows a tab. */
  async function quick(tab) {
    exec('sh.quickAnalysis');
    const box = await dialogBox('quickAnalysis');
    box.querySelector(`[data-qa-tab="${tab}"]`).click();
    await settle();
    return box;
  }
  const item = (box, label) => [...box.querySelectorAll('[data-qa-item]')].find((b) => b.textContent.trim() === label);

  return [
    ['sheet quick', 'sh.quickAnalysis', 'the button at the selection, choices that show on the sheet while pointed at and go in as one step', async () => {
      const e = await fresh();
      pick('A1:D6');
      await settle(); await sleep(100);
      const corner = await until(() => { const b = e.el.querySelector('.qa-corner'); return b && !b.hidden ? b : null; }, 3000, 'the button at the corner');
      const box6 = e.boxOf(rg('D6'));
      expect(Math.abs(parseFloat(corner.style.top) - (box6.y + box6.h + 2)) < 2, () => `the button stands at ${corner.style.top}, the selection ends at ${box6.y + box6.h}`);
      await bothLanguages(async (l) => {
        const box = await quick('formatting');
        await aligned(`${l} quick analysis`);
        expect(box.querySelectorAll('[data-qa-tab]').length === 5, 'five tabs');
        press(box, 'cancel'); await settle();
      });
      const undo = e.undoState.undoLabel;
      // Data bars while pointed at; nothing once the pointer leaves.
      let box = await quick('formatting');
      const bars = item(box, (await h.mod('/src/i18n.js')).t('sheet.qa.fmt.dataBar'));
      over(bars);
      await until(() => cell('C3')?.bar !== undefined, 3000, 'the bars on the sheet');
      expect(e.undoState.undoLabel === undo && e.previewing, 'the preview made an undo step');
      leave(box.querySelector('.qa-items'));
      await until(() => cell('C3')?.bar === undefined, 3000, 'the bars to go');
      // A chart shows while pointed at, and goes.
      box.querySelector('[data-qa-tab="charts"]').click(); await settle();
      over(box.querySelector('[data-qa-item="0"]'));
      await until(() => (e.sheet.charts ?? []).length === 1, 3000, 'the chart on the sheet');
      leave(box.querySelector('.qa-items'));
      await until(() => !(e.sheet.charts ?? []).length, 3000, 'the chart to go');
      // The bars chosen: one undo step.
      box.querySelector('[data-qa-tab="formatting"]').click(); await settle();
      item(box, (await h.mod('/src/i18n.js')).t('sheet.qa.fmt.dataBar')).click();
      await until(() => e.sheet.conditional?.length === 1 && cell('C3')?.bar !== undefined, 3000, 'the rule');
      expect(!document.querySelector('[data-dialog="quickAnalysis"]'), 'the choices stayed open');
      // A total under the numbers and a running total beside them.
      pick('A1:D6');
      box = await quick('totals');
      box.querySelector('[data-qa-item="0"]').click();
      await until(() => d('C7') === '18', 3000, 'the sum under Qty');
      expect(/Total|합계/.test(d('A7')), () => `the heading ${d('A7')}`);
      await e.undo();
      expect(!d('C7'), 'one undo did not take the totals away');
      // Sparklines beside each row; a table over the data.
      pick('A1:D6');
      box = await quick('sparklines');
      box.querySelector('[data-qa-item="0"]').click();
      await until(() => e.sheet.sparklines?.length === 1 && e.sheet.sparklines[0].items.length === 5, 3000, 'the sparklines');
      pick('A1:D6');
      box = await quick('tables');
      box.querySelector('[data-qa-item="0"]').click();
      await until(() => e.sheet.tables?.length === 1, 3000, 'the table');
      // Ctrl+Q opens it on a selection; one cell with data around it is read as the block.
      pick('B3');
      e.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', ctrlKey: true, bubbles: true, cancelable: true }));
      const again = await dialogBox('quickAnalysis');
      press(again, 'cancel');
    }],
    ['sheet quick', 'sh.recommendedCharts', 'charts that suit the data, drawn, with why; the chosen one goes in', async () => {
      const e = await fresh();
      pick('A1:D6');
      await bothLanguages(async (l) => {
        exec('sh.recommendedCharts');
        const box = await dialogBox('office');
        await aligned(`${l} recommended charts`);
        press(box, 'cancel'); await settle();
      });
      exec('sh.recommendedCharts');
      const box = await dialogBox('office');
      const items = box.querySelectorAll('[data-rec]');
      expect(items.length >= 3, () => `${items.length} charts`);
      expect([...items].every((b) => b.querySelector('svg:not(.icon) rect, svg:not(.icon) path, svg:not(.icon) polyline')), 'a chart is not drawn');
      items[1].click(); await settle();
      const big = box.querySelector('.qa-rec-big').innerHTML;
      items[0].click(); await settle();
      expect(box.querySelector('.qa-rec-big').innerHTML !== big, 'the large preview does not follow');
      expect(box.querySelector('.qa-rec-why').textContent.length > 10, 'no reason');
      items[1].click(); await settle();
      const kind = (await core('sheet.recommend', { id: e.id, sheet: 0, range: rg('A1:D6') })).charts[1].kind;
      press(box, 'ok');
      await until(() => (e.sheet.charts ?? []).length === 1, 3000, 'the chart');
      expect(e.sheet.charts[0].type === kind && e.sheet.charts[0].data === 'B1:D6', () => JSON.stringify(e.sheet.charts[0]).slice(0, 200));
    }],
    ['sheet quick', 'sh.recommendedPivots', 'pivot tables that suit the data with what they show; the chosen one on a new sheet', async () => {
      const e = await fresh();
      pick('B2');
      await bothLanguages(async (l) => {
        exec('sh.recommendedPivots');
        const box = await dialogBox('office');
        await aligned(`${l} recommended pivot tables`);
        press(box, 'cancel'); await settle();
      });
      exec('sh.recommendedPivots');
      const box = await dialogBox('office');
      const items = box.querySelectorAll('[data-rpv]');
      expect(items.length >= 3, () => `${items.length} pivot tables`);
      const table = box.querySelector('.qa-rec-big').textContent;
      expect(table.includes('East') && table.includes('West'), () => `the preview: ${table}`);
      press(box, 'ok');
      await until(() => e.book.sheets.length === 2 && e.sheetIndex === 1 && e.sheet.pivots?.length === 1, 4000, 'the pivot table on a new sheet');
      const text = [...e.cells[1].values()].map((c) => c.d).join(' ');
      expect(text.includes('East') && text.includes('6') && text.includes('12'), () => text);
    }],
    ['sheet quick', 'sh.checkPerformance', 'looks past the used cells are found per sheet and cleaned in one step', async () => {
      const e = await fresh([['a', '1'], ['b', '2']]);
      await e.apply('look', [{ op: 'style', sheet: 0, ranges: [rg('A1:F400')], patch: { fill: '#ffff00' } }]);
      await bothLanguages(async (l) => {
        exec('sh.checkPerformance');
        const box = await dialogBox('office');
        await aligned(`${l} check performance`);
        press(box, 'cancel'); await settle();
      });
      exec('sh.checkPerformance');
      const box = await dialogBox('office');
      expect(box.querySelector('[data-perf-sheet="0"]')?.textContent.includes('2,396') || box.textContent.includes('2396'), () => box.textContent.slice(0, 300));
      press(box, 'ok');
      await until(async () => (await core('sheet.excessFormats', { id: e.id })).total === 0, 3000, 'the clean sheet');
      // (The core is clean a moment before the editor has taken the new sizes in.)
      await until(() => e.sheet.rows === 2 && e.sheet.cols === 2, 3000, 'the editor shows the clean sheet');
      expect(e.sheet.rows === 2 && e.sheet.cols === 2 && e.book.styles[cell('A1').s]?.fill === '#ffff00', 'the used cells lost their look');
      await e.undo();
      expect((await core('sheet.excessFormats', { id: e.id })).total > 0, 'undo did not bring it back');
    }],
    ['sheet quick', 'sh.mergeWorkbooks', 'the changes a copy recorded come in; a cell changed here too is a conflict to choose', async () => {
      const e = await fresh([['a', '1'], ['b', '2'], ['c', '3']]);
      await e.apply('track', [{ op: 'changes', on: true }]);
      // A copy of the workbook, changed elsewhere.
      const start = await core('sheet.save', { id: e.id, format: 'xlsx' });
      const copy = await core('sheet.open', { name: 'copy.xlsx', data: start });
      await core('sheet.apply', { id: copy.id, label: 't', author: 'Kim', ops: [{ op: 'set', sheet: 0, r: 0, c: 1, input: '10' }, { op: 'set', sheet: 0, r: 1, c: 1, input: '20' }] });
      const bytes = await core('sheet.save', { id: copy.id, format: 'xlsx' });
      await core('sheet.close', { id: copy.id });
      await e.apply('here', [{ op: 'set', sheet: 0, r: 1, c: 1, input: '99' }]);
      const file = new File([Uint8Array.from(atob(bytes), (ch) => ch.charCodeAt(0))], 'copy.xlsx');
      fakeOpen([file]);
      exec('sh.mergeWorkbooks');
      const box = await dialogBox('office');
      await aligned('merge');
      const rows = box.querySelectorAll('tbody tr');
      expect(rows.length === 2 && box.querySelectorAll('tr.conflict').length === 1, () => box.querySelector('tbody').textContent);
      expect(box.querySelector('tr.conflict [data-mg]').checked === false, 'a conflict is taken without asking');
      press(box, 'ok');
      await until(() => d('B1') === '10', 3000, 'the change of the copy');
      expect(d('B2') === '99', 'the conflict took the copy');
    }, { web: true }],
  ];
}
