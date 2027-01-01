// The spreadsheet's formatted tables and slicers: their command checks (loaded by test/checks.js,
// which passes its helpers). Each check: [group, command id, what it shows, async fn, opts?].
// Every check also runs on the desktop: form and confirm dialogs are answered in their own windows there.
export default function checks(h) {
  const { app, expect, until, settle, exec, officeExec, dialogBox, press, closeOffice, DESKTOP } = h;

  const ed = () => app().activeEditor('sheet');
  const DATA = [['Name', 'Qty', 'Price'], ['Apple', '3', '1.5'], ['Banana', '5', '0.5'], ['Cherry', '2', '4']];
  const rg = (ref) => {
    const [a, b = a] = ref.split(':');
    const one = (s) => { const m = /^([A-Z]+)(\d+)$/.exec(s); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return { r: Number(m[2]) - 1, c: c - 1 }; };
    const p = one(a); const q = one(b);
    return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
  };
  const cell = (ref) => { const { r1, c1 } = rg(ref); return ed().cell(r1, c1); };
  const d = (ref) => cell(ref)?.d ?? '';
  const inp = (ref) => cell(ref)?.i ?? '';
  const pick = (ref) => { const e = ed(); const r = rg(ref); e.select(r.r1, r.c1); if (r.r2 > r.r1 || r.c2 > r.c1) { e.sel.ranges = [r]; e.draw(); } return e; };
  const put = (at, rows) => { const { r1, c1 } = rg(at); return ed().apply('test', [{ op: 'setMany', sheet: ed().sheetIndex, r: r1, c: c1, rows }]); };
  const tb = () => ed().sheet.tables?.[0];
  const sl = () => ed().sheet.slicers?.[0];
  const norm = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x);
  const same = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));

  async function sheetFresh(rows = DATA) {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => ed(), 6000, 'the sheet editor');
    if (rows) await put('A1', rows);
    e.select(0, 0);
    await settle();
    return e;
  }
  /** A workbook with the fruit table (Table1 over A1:C4) when there is none. */
  async function withTable(fresh = false) {
    if (tb() && !fresh) return ed();
    const e = await sheetFresh();
    await e.apply('test', [{ op: 'tableCreate', sheet: 0, range: rg('A1:C4'), headers: true }]);
    e.select(1, 0);
    await settle();
    return e;
  }
  /** Desktop: the dialog of `kind` in its own window is answered with `result` and closed. */
  async function answerWindow(kind, result) {
    const tauri = globalThis.__TAURI__;
    const win = await until(async () => (await tauri.webviewWindow.getAllWebviewWindows()).find((w) => w.label.startsWith(`dlg-${kind}-`)), 6000, `the ${kind} window`);
    const id = win.label.slice(`dlg-${kind}-`.length);
    await tauri.event.emitTo('main', 'dialog-result', { id, result });
    await win.destroy().catch(() => {});
    await until(async () => !(await tauri.webviewWindow.getAllWebviewWindows()).some((w) => w.label === win.label), 4000, `the ${kind} window closed`);
  }
  async function runWindow(id, kind, result) {
    const command = app().commands[id];
    expect(command && (!command.enabled || command.enabled()), `${id} is disabled`);
    const done = Promise.resolve(command.run());
    await answerWindow(kind, result);
    await done;
    await settle();
  }
  /** A command whose form dialog gets `values`. */
  const formAnswer = (id, values) => (DESKTOP ? runWindow(id, 'form', values) : officeExec(id, { values }));
  /** A command that asks first: answered "yes". */
  const confirmYes = (id) => (DESKTOP ? runWindow(id, 'confirm', 'yes') : officeExec(id, { values: true }));
  /** A command with an in-page dialog (in the page on the desktop too). */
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
  const toggleCheck = (id, key) => async () => {
    const e = await withTable();
    pick('A2');
    const before = Boolean(tb()[key]);
    await exec(id);
    await until(() => Boolean(tb()[key]) === !before, 3000, `${key} switched`);
    expect(app().commands[id].checked() === !before, 'the menu check does not follow');
    if (key === 'bandedRows') {
      // The page paints from the look: the second data row's band shows up or goes.
      const look = tb().look;
      expect(look && (look.band || look.headerFill), () => JSON.stringify(look));
    }
    await exec(id);
    await until(() => Boolean(tb()[key]) === before, 3000, `${key} back`);
    void e;
  };

  return [
    ['sheet', 'sh.tableCreate', 'makes a formatted table of the data (Ctrl+T)', async () => {
      const e = await sheetFresh();
      pick('B2');
      expect(app().commands['sh.tableCreate'].key === 'Ctrl+T', 'no Ctrl+T');
      await formAnswer('sh.tableCreate', { range: 'A1:C4', headers: true });
      await until(() => tb(), 3000, 'the table');
      expect(/^(Table|표)1$/.test(tb().name) && same(tb().range, rg('A1:C4')) && tb().columns.map((c) => c.name).join() === 'Name,Qty,Price', () => JSON.stringify(tb()));
      expect(tb().look?.headerFill === '#4472c4', () => JSON.stringify(tb().look));
      // Structured references work right away, and a formula in the next column fills it.
      await put('E1', [[`=SUM(${tb().name}[Qty])`]]);
      expect(d('E1') === '10', () => `E1 ${d('E1')}`);
      await e.apply('typing', [{ op: 'set', sheet: 0, r: 0, c: 3, input: 'Total' }]);
      await e.apply('typing', [{ op: 'set', sheet: 0, r: 1, c: 3, input: '=[@Qty]*[@Price]' }]);
      expect(same(tb().range, rg('A1:D4')) && d('D3') === '2.5' && d('D4') === '8', () => `${JSON.stringify(tb().range)} D3 ${d('D3')} D4 ${d('D4')}`);
      await e.apply('typing', [{ op: 'set', sheet: 0, r: 4, c: 0, input: 'Fig' }]);
      expect(tb().range.r2 === 4 && inp('D5') === '=[@Qty]*[@Price]', () => `${JSON.stringify(tb().range)} D5 ${inp('D5')}`);
    }],
    ['sheet', 'sh.tableStyle', 'picks a style from the gallery', async () => {
      await withTable();
      pick('A2');
      await withDialog('sh.tableStyle', (box) => { const b = box.querySelector('[data-tbl-style="TableStyleLight9"]'); expect(b, 'no swatch'); b.click(); });
      await until(() => tb().style === 'TableStyleLight9', 3000, 'the new style');
      expect(tb().look?.headerFill === '#4472c4' && tb().look?.headerColor === '#ffffff', () => JSON.stringify(tb().look));
    }],
    ['sheet', 'sh.tableRename', 'renames the table and the formulas that use it', async () => {
      const e = await withTable();
      await put('F1', [[`=SUM(${tb().name}[Qty])`]]);
      pick('A2');
      await formAnswer('sh.tableRename', { name: 'Fruit' });
      await until(() => tb().name === 'Fruit', 3000, 'the new name');
      expect(inp('F1') === '=SUM(Fruit[Qty])' && d('F1') === '10', () => `F1 ${inp('F1')} = ${d('F1')}`);
      void e;
    }],
    ['sheet', 'sh.tableResize', 'takes in another column', async () => {
      await withTable(true);
      pick('A2');
      const r = tb().range;
      const target = `A1:${String.fromCharCode(65 + r.c2 + 1)}${r.r2 + 1}`;
      await formAnswer('sh.tableResize', { range: target });
      await until(() => tb().range.c2 === r.c2 + 1, 3000, 'the wider table');
      expect(tb().columns.length === r.c2 - r.c1 + 2 && /^Column\d+$/.test(tb().columns[tb().columns.length - 1].name), () => JSON.stringify(tb().columns));
    }],
    ['sheet', 'sh.tableHeader', 'turns the header row off and on', toggleCheck('sh.tableHeader', 'header')],
    ['sheet', 'sh.tableTotals', 'adds the total row and takes it away', async () => {
      await withTable();
      pick('A2');
      if (tb().totals) await exec('sh.tableTotals');
      await exec('sh.tableTotals');
      await until(() => tb().totals, 3000, 'the total row');
      const r = tb().range.r2;
      const last = tb().range.c2;
      expect(/^=SUBTOTAL\(109,/.test(ed().cell(r, last)?.i ?? '') && Boolean(ed().cell(r, 0)?.d), () => `${ed().cell(r, last)?.i} / ${ed().cell(r, 0)?.d}`);
      expect(app().commands['sh.tableTotals'].checked(), 'not checked');
    }],
    ['sheet', 'sh.tableTotalFn', 'chooses the total of a column', async () => {
      await withTable();
      if (!tb().totals) { pick('A2'); await exec('sh.tableTotals'); }
      pick('B2');
      await withDialog('sh.tableTotalFn', (box) => setField(box, '[data-tt="total"]', 'average'));
      const r = tb().range.r2;
      await until(() => ed().cell(r, 1)?.i === '=SUBTOTAL(101,[Qty])', 3000, 'the average');
      expect(Math.abs(Number(ed().cell(r, 1)?.v) - 10 / 3) < 1e-9, () => `${JSON.stringify(ed().cell(r, 1))}`);
      pick('A2');
      await exec('sh.tableTotals');
      await until(() => !tb().totals, 3000, 'the total row gone');
    }],
    ['sheet', 'sh.tableBandedRows', 'switches the row bands', toggleCheck('sh.tableBandedRows', 'bandedRows')],
    ['sheet', 'sh.tableBandedCols', 'switches the column bands', toggleCheck('sh.tableBandedCols', 'bandedCols')],
    ['sheet', 'sh.tableFirstCol', 'emphasizes the first column', toggleCheck('sh.tableFirstCol', 'firstCol')],
    ['sheet', 'sh.tableLastCol', 'emphasizes the last column', toggleCheck('sh.tableLastCol', 'lastCol')],
    ['sheet', 'sh.tableFilterButton', 'hides and shows the filter buttons; a button filters the table', async () => {
      await toggleCheck('sh.tableFilterButton', 'filterButton')();
      const e = ed();
      const name = tb().name;
      const done = e.ctx.filterMenu(e, 0, { left: 10, top: 10 }, name);
      const box = await dialogBox();
      const apple = box.querySelector('[data-fl-value="Apple"]');
      expect(apple, 'no value Apple in the filter');
      apple.checked = false;
      press(box, 'ok');
      await done;
      await until(() => (e.sheet.filteredRows ?? []).includes(1), 3000, 'the Apple row hidden');
      await e.apply('test', [{ op: 'tableFilter', sheet: 0, table: name, col: 0, criteria: null }]);
      expect(!(e.sheet.filteredRows ?? []).length, 'still filtered');
    }],
    ['sheet', 'sh.tableRowInsert', 'inserts a row inside the table only', async () => {
      const e = await withTable();
      await put('H3', [['outside']]);
      const r2 = tb().range.r2;
      pick('A3');
      await exec('sh.tableRowInsert');
      await until(() => tb().range.r2 === r2 + 1, 3000, 'the longer table');
      expect(!d('A3') && d('A4') === 'Banana' && d('H3') === 'outside', () => `A3 ${d('A3')} A4 ${d('A4')} H3 ${d('H3')}`);
      void e;
    }],
    ['sheet', 'sh.tableRowDelete', 'deletes the table row', async () => {
      await withTable();
      const r2 = tb().range.r2;
      pick('A3');
      await exec('sh.tableRowDelete');
      await until(() => tb().range.r2 === r2 - 1, 3000, 'the shorter table');
      expect(d('A3') === 'Banana' || d('A3') === 'Cherry', () => `A3 ${d('A3')}`);
    }],
    ['sheet', 'sh.slicer', 'adds a slicer whose buttons filter the table', async () => {
      const e = await sheetFresh();
      await e.apply('test', [{ op: 'tableCreate', sheet: 0, range: rg('A1:C4'), headers: true }]);
      pick('A2');
      await withDialog('sh.slicer', (box) => { const f = box.querySelector('[data-sl-field="0"]'); expect(f?.checked, 'the first field is not picked'); });
      await until(() => sl(), 3000, 'the slicer');
      const el = await until(() => e.el.querySelector('.sheet-slicer'), 3000, 'the slicer on the sheet');
      const items = [...el.querySelectorAll('[data-slicer-item]')].map((b) => b.dataset.slicerItem);
      expect(items.join() === 'Apple,Banana,Cherry', () => items.join());
      el.querySelector('[data-slicer-item="Banana"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      await until(() => (e.sheet.filteredRows ?? []).length === 2, 3000, 'two rows filtered');
      expect(same(e.sheet.filteredRows, [1, 3]), () => JSON.stringify(e.sheet.filteredRows));
      await until(() => e.el.querySelector('.sheet-slicer [data-slicer-item="Banana"].on'), 3000, 'Banana chosen');
    }],
    ['sheet', 'sh.slicerMulti', 'lets clicks add items', async () => {
      const e = ed();
      e.selectObject({ kind: 'slicer', id: sl().id });
      await exec('sh.slicerMulti');
      await until(() => sl().multi, 3000, 'multi-select on');
      e.el.querySelector('.sheet-slicer [data-slicer-item="Cherry"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      await until(() => same(e.sheet.filteredRows, [1]), 3000, 'Banana and Cherry shown');
    }],
    ['sheet', 'sh.slicerClear', 'clears the slicer filter', async () => {
      const e = ed();
      e.selectObject({ kind: 'slicer', id: sl().id });
      await exec('sh.slicerClear');
      await until(() => !(e.sheet.filteredRows ?? []).length, 3000, 'nothing filtered');
      expect((sl().items ?? []).every((it) => it.selected), () => JSON.stringify(sl().items));
    }],
    ['sheet', 'sh.slicerDelete', 'deletes the slicer', async () => {
      const e = ed();
      e.selectObject({ kind: 'slicer', id: sl().id });
      await exec('sh.slicerDelete');
      await until(() => !(e.sheet.slicers ?? []).length, 3000, 'the slicer gone');
      expect(!e.el.querySelector('.sheet-slicer'), 'still on the sheet');
    }],
    ['sheet', 'sh.tableConvert', 'turns the table into a plain range, keeping its look', async () => {
      const e = await withTable(true);
      await put('F1', [[`=SUM(${tb().name}[Qty])`]]);
      pick('A2');
      await confirmYes('sh.tableConvert');
      await until(() => !(e.sheet.tables ?? []).length, 3000, 'no table');
      expect(inp('F1') === '=SUM($B$2:$B$4)' && d('F1') === '10', () => `F1 ${inp('F1')} = ${d('F1')}`);
      expect(e.style(cell('A1')).fill === '#4472c4', () => JSON.stringify(e.style(cell('A1'))));
    }],
    ['sheet', 'sh.tableDelete', 'deletes the table with its cells', async () => {
      const e = await sheetFresh();
      await e.apply('test', [{ op: 'tableCreate', sheet: 0, range: rg('A1:C4'), headers: true }]);
      pick('B3');
      await confirmYes('sh.tableDelete');
      await until(() => !(e.sheet.tables ?? []).length, 3000, 'no table');
      expect(!d('A1') && !d('B3'), () => `A1 ${d('A1')} B3 ${d('B3')}`);
    }],
  ];
}
