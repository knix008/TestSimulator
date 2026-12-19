// The sheet editor's command checks (loaded by test/checks.js, which passes its helpers).
// Each check: [group, command id, what it shows, async fn, opts?] like checks.js's command table.
export default function checks(h) {
  const { app, sleep, expect, until, settle, exec, officeExec, dialogBox, press, fakeOpen, fakeSave, pngFile, closeOffice, WEB, DESKTOP } = h;

  const ed = () => app().activeEditor('sheet');
  const DATA = [['Name', 'Qty', 'Price'], ['Apple', '3', '1.5'], ['Banana', '5', '0.5'], ['Cherry', '2', '4']];
  /** "B3" / "B3:D7" → a range (row and column from 0). */
  const rg = (ref) => {
    const [a, b = a] = ref.split(':');
    const one = (s) => { const m = /^([A-Z]+)(\d+)$/.exec(s); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return { r: Number(m[2]) - 1, c: c - 1 }; };
    const p = one(a); const q = one(b);
    return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
  };
  const cell = (ref) => { const { r1, c1 } = rg(ref); return ed().cell(r1, c1); };
  const d = (ref) => cell(ref)?.d ?? '';
  const st = (ref) => ed().style(cell(ref));
  const col = (letter) => d(`${letter}1`) + '|' + d(`${letter}2`) + '|' + d(`${letter}3`) + '|' + d(`${letter}4`);
  /** Selects `ref` (a cell or a block) as a click and a drag would. */
  function pick(ref) {
    const e = ed();
    const range = rg(ref);
    e.select(range.r1, range.c1);
    if (range.r2 > range.r1 || range.c2 > range.c1) { e.sel.ranges = [e.expandMerges(range)]; e.draw(); }
    return e;
  }
  /** Sets cells from `at` on (rows of inputs) through the core, as typing would. */
  const put = (at, rows) => { const { r1, c1 } = rg(at); return ed().apply('test', [{ op: 'setMany', sheet: ed().sheetIndex, r: r1, c: c1, rows }]); };
  /** A new workbook in a tab of its own with `rows` from A1 (the other workbooks closed). */
  async function sheetFresh(rows = DATA) {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => ed(), 6000, 'the sheet editor');
    if (rows) await put('A1', rows);
    e.select(0, 0);
    await settle();
    return e;
  }
  const snapshot = async () => (await h.mod('/src/platform/native.js')).core('sheet.snapshot', { id: ed().id });
  /** Runs a command that opens a menu, then a dialog: the menu item `menu` (index), the dialog answered by `answer(box)`. */
  async function menuThenDialog(id, menu, answer) {
    const done = exec(id);
    const list = await until(() => document.querySelector('.popup-menu'), 3000, `the menu of ${id}`);
    [...list.querySelectorAll('.menu-item:not([disabled])')][menu].click();
    const box = await dialogBox();
    await answer(box);
    press(box, 'ok');
    await done;
    await until(() => !document.querySelector('.dialog-overlay'), 3000, 'the dialog closed');
    await settle();
  }
  /** Runs a command that opens a menu and picks its item `menu` (index or label); the item runs a moment later: waits for `ready`. */
  async function menuCmd(id, menu, ready) {
    const done = exec(id);
    const list = await until(() => document.querySelector('.popup-menu'), 3000, `the menu of ${id}`);
    const items = [...list.querySelectorAll('.menu-item:not([disabled])')];
    const item = typeof menu === 'string' ? items.find((b) => b.textContent.includes(menu)) : items[menu];
    expect(item, `${id}: no menu item ${menu}`);
    const picked = item.textContent.trim();
    item.click();
    await done;
    await until(ready, 3000, `what ${id} does`).catch(() => { throw new Error(`${id}: "${picked}" did nothing`); });
    await settle();
  }
  /** Runs a command that opens a dialog of the office kind and answers it. */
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
  /**
   * Desktop: a dialog of `kind` opens in a window of its own; it is answered as its OK button would
   * (the "dialog-result" event to this window) and closed. The browser answers the in-page dialog.
   */
  async function answerWindow(kind, result) {
    const tauri = globalThis.__TAURI__;
    const win = await until(async () => (await tauri.webviewWindow.getAllWebviewWindows()).find((w) => w.label.startsWith(`dlg-${kind}-`)), 6000, `the ${kind} window`);
    const id = win.label.slice(`dlg-${kind}-`.length);
    await tauri.event.emitTo('main', 'dialog-result', { id, result });
    await win.destroy().catch(() => {});
    await until(async () => !(await tauri.webviewWindow.getAllWebviewWindows()).some((w) => w.label === win.label), 4000, `the ${kind} window closed`);
  }
  /** Runs a command whose form dialog gets `values` (in the page in the browser, a window of its own on the desktop). */
  async function formAnswer(id, values) {
    if (!DESKTOP) { await officeExec(id, { values }); return; }
    const command = app().commands[id];
    expect(command && (!command.enabled || command.enabled()), `${id} is disabled`);
    const done = Promise.resolve(command.run());
    await answerWindow('form', values);
    await done;
    await settle();
  }
  const localDate = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; };

  return [
    // ───────────── new
    ['sheet', 'newSheet', 'opens an empty workbook in a new tab', async () => {
      await closeOffice('sheet');
      const before = app().state.docs.length;
      await exec('newSheet');
      const e = await until(() => ed(), 6000, 'the sheet editor');
      expect(app().state.docs.length === before + 1 || before === 0, 'no new tab');
      expect(e.book.sheets.length === 1 && !e.sheet.rows && e.el.querySelector('canvas'), () => `${e.book.sheets.length} sheets, ${e.sheet.rows} rows`);
      expect(app().activeDoc()?.editor === e, 'the workbook is not the active tab');
    }],

    // ───────────── edit
    ['sheet', 'sh.pasteSpecial', 'pastes the copied values turned on their side', async () => {
      const e = await sheetFresh();
      e.clip = { sheet: 0, range: rg('A1:C2'), cut: false, text: '' };
      pick('E1');
      await withDialog('sh.pasteSpecial', (box) => { setField(box, '[data-ps="what"]', 'values'); setField(box, '[data-ps="transpose"]', true); });
      expect(col('E') === 'Name|Qty|Price|' && d('F1') === 'Apple' && d('F3') === '1.5', () => `E: ${col('E')} F1: ${d('F1')}`);
    }, WEB],
    ['sheet', 'sh.fillDown', 'copies the top cell down the selection', async () => {
      await sheetFresh();
      await put('D2', [['=B2*C2']]);
      pick('D2:D4');
      await exec('sh.fillDown');
      expect(cell('D3')?.i === '=B3*C3' && d('D3') === '2.5' && d('D4') === '8', () => `D3 ${cell('D3')?.i}=${d('D3')} D4 ${d('D4')}`);
      pick('B2:B4');
      await exec('sh.fillDown');
      expect(d('B3') === '3' && d('B4') === '3', () => `B3 ${d('B3')} B4 ${d('B4')} (Ctrl+D copies, it does not count on)`);
    }],
    ['sheet', 'sh.fillRight', 'copies the left cell to the right', async () => {
      await sheetFresh();
      await put('E1', [['x', '', '']]);
      pick('E1:G1');
      await exec('sh.fillRight');
      expect(d('F1') === 'x' && d('G1') === 'x', () => `F1 ${d('F1')} G1 ${d('G1')}`);
      await put('E2', [['7']]);
      pick('E2:G2');
      await exec('sh.fillRight');
      expect(d('F2') === '7' && d('G2') === '7', () => `F2 ${d('F2')} G2 ${d('G2')}`);
    }],
    ['sheet', 'sh.clearAll', 'empties the cell and drops its format', async () => {
      const e = await sheetFresh();
      pick('A1');
      await e.styleSelection('bold', { bold: true });
      await exec('sh.clearAll');
      expect(!cell('A1') || (!cell('A1').d && !st('A1').bold), () => JSON.stringify(cell('A1')));
    }],
    ['sheet', 'sh.clearContents', 'empties the cell but keeps its format', async () => {
      const e = ed();
      pick('A2');
      await e.styleSelection('bold', { bold: true });
      await exec('sh.clearContents');
      expect(!d('A2') && st('A2').bold, () => JSON.stringify(cell('A2')));
    }],
    ['sheet', 'sh.clearFormats', 'drops the format but keeps the value', async () => {
      const e = ed();
      pick('A3');
      await e.styleSelection('fill', { bold: true, fill: '#ffff00' });
      await exec('sh.clearFormats');
      expect(d('A3') === 'Banana' && !st('A3').bold && !st('A3').fill, () => JSON.stringify([cell('A3'), st('A3')]));
    }],
    ['sheet', 'sh.clearComments', 'removes the comment, keeps the value', async () => {
      const e = ed();
      await e.apply('comment', [{ op: 'comment', sheet: 0, r: 3, c: 0, note: { author: 'Checker', text: 'a note' } }]);
      expect(cell('A4')?.note?.text === 'a note', 'no note to clear');
      pick('A4');
      await exec('sh.clearComments');
      expect(!cell('A4')?.note && d('A4') === 'Cherry', () => JSON.stringify(cell('A4')));
    }],
    ['sheet', 'sh.insertCells', 'pushes the cells down', async () => {
      await sheetFresh();
      pick('A2');
      await officeExec('sh.insertCells', { values: { shift: 'down' } });
      expect(col('A') === 'Name||Apple|Banana' && d('B2') === '3', () => `A: ${col('A')} B2 ${d('B2')}`);
    }, WEB],
    ['sheet', 'sh.deleteCells', 'pulls the cells up', async () => {
      pick('A2');
      await officeExec('sh.deleteCells', { values: { shift: 'up' } });
      expect(col('A') === 'Name|Apple|Banana|Cherry', () => `A: ${col('A')}`);
      pick('A1');
      await officeExec('sh.deleteCells', { values: { shift: 'left' } });
      expect(d('A1') === 'Qty' && d('B1') === 'Price' && d('A2') === 'Apple', () => `A1 ${d('A1')} B1 ${d('B1')}`);
    }, WEB],
    ['sheet', 'sh.goTo', 'selects the cell typed', async () => {
      const e = await sheetFresh();
      await officeExec('sh.goTo', { values: { ref: 'C3' } });
      expect(e.sel.active.r === 2 && e.sel.active.c === 2, () => JSON.stringify(e.sel.active));
      await officeExec('sh.goTo', { values: { ref: 'B2:C4' } });
      const r = e.sel.ranges[0];
      expect(r.r1 === 1 && r.c1 === 1 && r.r2 === 3 && r.c2 === 2, () => JSON.stringify(r));
    }, WEB],

    // ───────────── rows, columns, sheets
    ['sheet', 'sh.insertRowAbove', 'adds a row above the selection', async () => {
      const e = await sheetFresh();
      pick('A2');
      await exec('sh.insertRowAbove');
      expect(col('A') === 'Name||Apple|Banana' && e.sheet.rows === 5, () => `A: ${col('A')} rows ${e.sheet.rows}`);
    }],
    ['sheet', 'sh.insertRowBelow', 'adds a row below the selection', async () => {
      await sheetFresh();
      await put('D2', [['=B2+B3']]);
      pick('A2:A3');
      await exec('sh.insertRowBelow');
      expect(col('A') === 'Name|Apple|Banana|' && d('A6') === 'Cherry', () => `A: ${col('A')} A6 ${d('A6')}`);
      expect(cell('D2')?.i === '=B2+B3', () => `D2 ${cell('D2')?.i}`);
    }],
    ['sheet', 'sh.insertColLeft', 'adds a column left of the selection', async () => {
      await sheetFresh();
      await put('D2', [['=C2*2']]);
      pick('B1');
      await exec('sh.insertColLeft');
      expect(d('A1') === 'Name' && !d('B1') && d('C1') === 'Qty' && cell('E2')?.i === '=D2*2' && d('E2') === '3', () => `B1 ${d('B1')} C1 ${d('C1')} E2 ${cell('E2')?.i}`);
    }],
    ['sheet', 'sh.insertColRight', 'adds a column right of the selection', async () => {
      await sheetFresh();
      pick('B1');
      await exec('sh.insertColRight');
      expect(d('B1') === 'Qty' && !d('C1') && d('D1') === 'Price', () => `B1 ${d('B1')} C1 ${d('C1')} D1 ${d('D1')}`);
    }],
    ['sheet', 'sh.deleteRows', 'removes the selected rows', async () => {
      const e = await sheetFresh();
      pick('A2:B3');
      await exec('sh.deleteRows');
      expect(col('A') === 'Name|Cherry||' && e.sheet.rows === 2, () => `A: ${col('A')} rows ${e.sheet.rows}`);
    }],
    ['sheet', 'sh.deleteCols', 'removes the selected columns', async () => {
      await sheetFresh();
      await put('D1', [['=SUM(C2:C4)']]);
      pick('B2');
      await exec('sh.deleteCols');
      expect(d('B1') === 'Price' && cell('C1')?.i === '=SUM(B2:B4)' && d('C1') === '6', () => `B1 ${d('B1')} C1 ${cell('C1')?.i}=${d('C1')}`);
    }],
    ['sheet', 'sh.rowHeight', 'sets the height of the selected rows', async () => {
      const e = await sheetFresh();
      pick('A2:A3');
      await officeExec('sh.rowHeight', { values: { size: 40 } });
      expect(e.sheet.rowHeights?.[1] === 40 && e.sheet.rowHeights?.[2] === 40 && e.geo.h(1) === 40, () => JSON.stringify(e.sheet.rowHeights));
    }, WEB],
    ['sheet', 'sh.colWidth', 'sets the width of the selected columns', async () => {
      const e = ed();
      pick('B1');
      await officeExec('sh.colWidth', { values: { size: 130 } });
      expect(e.sheet.colWidths?.[1] === 130 && e.geo.w(1) === 130, () => JSON.stringify(e.sheet.colWidths));
    }, WEB],
    ['sheet', 'sh.autoFitCols', 'widens the column to its longest text', async () => {
      const e = await sheetFresh();
      await put('A5', [['A much longer piece of text than the column holds']]);
      pick('A1');
      await exec('sh.autoFitCols');
      const w = e.sheet.colWidths?.[0];
      expect(w > 200, () => `width ${w}`);
    }],
    ['sheet', 'sh.autoFitRows', 'sets the row back to the height of its text', async () => {
      const e = ed();
      await e.apply('rowHeight', [{ op: 'rowHeight', sheet: 0, rows: [1], height: 90 }]);
      pick('A2');
      await exec('sh.autoFitRows');
      const hgt = e.sheet.rowHeights?.[1] ?? e.sheet.defaultRowHeight ?? 22;
      expect(hgt < 40 && hgt >= 14, () => `height ${hgt}`);
    }],
    ['sheet', 'sh.hideRows', 'hides the selected rows', async () => {
      const e = await sheetFresh();
      pick('A2:A3');
      await exec('sh.hideRows');
      expect(JSON.stringify(e.sheet.hiddenRows) === '[1,2]' && e.geo.h(1) === 0, () => JSON.stringify(e.sheet.hiddenRows));
    }],
    ['sheet', 'sh.unhideRows', 'shows the hidden rows in the selection again', async () => {
      const e = ed();
      pick('A1:A4');
      await exec('sh.unhideRows');
      expect(!(e.sheet.hiddenRows ?? []).length && e.geo.h(1) > 0, () => JSON.stringify(e.sheet.hiddenRows));
    }],
    ['sheet', 'sh.hideCols', 'hides the selected columns', async () => {
      const e = ed();
      pick('B1');
      await exec('sh.hideCols');
      expect(JSON.stringify(e.sheet.hiddenCols) === '[1]' && e.geo.w(1) === 0, () => JSON.stringify(e.sheet.hiddenCols));
    }],
    ['sheet', 'sh.unhideCols', 'shows the hidden column next to the selection', async () => {
      const e = ed();
      pick('A1:C1');
      await exec('sh.unhideCols');
      expect(!(e.sheet.hiddenCols ?? []).length && e.geo.w(1) > 0, () => JSON.stringify(e.sheet.hiddenCols));
    }],
    ['sheet', 'sh.insertSheet', 'adds a sheet after this one and shows it', async () => {
      const e = await sheetFresh();
      await exec('sh.insertSheet');
      expect(e.book.sheets.length === 2 && e.sheetIndex === 1 && !e.sheet.rows, () => `${e.book.sheets.length} sheets, at ${e.sheetIndex}`);
      expect(e.el.querySelectorAll('.sheet-tab').length === 2 && e.el.querySelector('.sheet-tab.active')?.dataset.sheetTab === '1', 'no active tab for the new sheet');
    }],
    ['sheet', 'sh.renameSheet', 'renames the sheet', async () => {
      const e = ed();
      await officeExec('sh.renameSheet', { values: { name: 'Data' } });
      expect(e.sheet.name === 'Data' && e.el.querySelector('.sheet-tab.active')?.textContent === 'Data', () => e.sheet.name);
    }, WEB],
    ['sheet', 'sh.duplicateSheet', 'copies the sheet after it', async () => {
      const e = ed();
      await put('A1', [['copied']]);
      await exec('sh.duplicateSheet');
      expect(e.book.sheets.length === 3 && e.sheetIndex === 2 && d('A1') === 'copied' && e.sheet.name !== 'Data', () => `${e.book.sheets.map((s) => s.name)} at ${e.sheetIndex}`);
    }],
    ['sheet', 'sh.moveSheetLeft', 'moves the sheet one place left', async () => {
      const e = ed();
      const name = e.sheet.name;
      const neighbour = e.book.sheets[e.sheetIndex - 1].name; // the rename check (browser only) may not have run
      await exec('sh.moveSheetLeft');
      expect(e.sheetIndex === 1 && e.book.sheets[1].name === name && e.book.sheets[2].name === neighbour, () => `${e.book.sheets.map((s) => s.name)} at ${e.sheetIndex}`);
    }],
    ['sheet', 'sh.moveSheetRight', 'moves the sheet one place right', async () => {
      const e = ed();
      const name = e.sheet.name;
      const neighbour = e.book.sheets[e.sheetIndex + 1].name; // the rename check (browser only) may not have run
      await exec('sh.moveSheetRight');
      expect(e.sheetIndex === 2 && e.book.sheets[2].name === name && e.book.sheets[1].name === neighbour, () => `${e.book.sheets.map((s) => s.name)} at ${e.sheetIndex}`);
    }],
    ['sheet', 'sh.tabColor', 'colours the sheet tab', async () => {
      const e = ed();
      await menuCmd('sh.tabColor', 1, () => e.sheet.color);
      expect(/^#[0-9a-f]{6}$/i.test(e.sheet.color ?? '') && e.el.querySelector('.sheet-tab.active')?.style.getPropertyValue('--tab-color') === e.sheet.color, () => `colour ${e.sheet.color}`);
    }, WEB],
    ['sheet', 'sh.hideSheet', 'hides the sheet and shows another', async () => {
      const e = ed();
      const at = e.sheetIndex;
      await exec('sh.hideSheet');
      expect(e.book.sheets[at].hidden && e.sheetIndex !== at && !e.sheet.hidden, () => `hidden ${e.book.sheets[at].hidden}, at ${e.sheetIndex}`);
    }],
    ['sheet', 'sh.unhideSheet', 'shows a hidden sheet again', async () => {
      const e = ed();
      const hidden = e.book.sheets.findIndex((s) => s.hidden);
      expect(hidden >= 0, 'no hidden sheet');
      await menuCmd('sh.unhideSheet', e.book.sheets[hidden].name, () => !e.book.sheets[hidden].hidden && e.sheetIndex === hidden);
      expect(!e.book.sheets[hidden].hidden && e.sheetIndex === hidden, () => `hidden ${e.book.sheets[hidden].hidden}, at ${e.sheetIndex}`);
    }, WEB],
    ['sheet', 'sh.deleteSheet', 'removes the sheet after asking', async () => {
      const e = ed();
      const name = e.sheet.name;
      await officeExec('sh.deleteSheet', { values: true });
      expect(e.book.sheets.length === 2 && !e.book.sheets.some((s) => s.name === name), () => e.book.sheets.map((s) => s.name).join(','));
    }, WEB],

    // ───────────── insert
    ['sheet', 'sh.chart', 'draws a chart of the selected data', async () => {
      const e = await sheetFresh();
      pick('A1:C4');
      await withDialog('sh.chart', (box) => { box.querySelector('[data-ch-kind="bar"]').click(); setField(box, '[data-ch="title"]', 'Fruit'); });
      const chart = e.sheet.charts?.[0];
      expect(chart?.type === 'bar' && chart.title === 'Fruit' && chart.data.endsWith('A1:C4'), () => JSON.stringify(chart && { ...chart, series: undefined }));
      expect(JSON.stringify(chart.categories) === '["Apple","Banana","Cherry"]' && chart.series.length === 2 && chart.series[0].values[1] === 5, () => JSON.stringify([chart.categories, chart.series]));
      const el = await until(() => e.el.querySelector('.sheet-chart svg'), 3000, 'the chart drawn');
      expect(el.textContent.includes('Fruit'), 'the title is not drawn');
      expect(e.selectedObject?.id === chart.id, 'the new chart is not selected');
    }, WEB],
    ['sheet', 'sh.editChart', 'changes the selected chart', async () => {
      const e = ed();
      const id = e.sheet.charts[0].id;
      e.selectObject({ kind: 'chart', id });
      await withDialog('sh.editChart', (box) => { box.querySelector('[data-ch-kind="line"]').click(); setField(box, '[data-ch="title"]', 'Fruit prices'); setField(box, '[data-ch="data"]', 'A1:A4'); });
      const chart = e.sheet.charts[0];
      expect(e.sheet.charts.length === 1 && chart.type === 'line' && chart.title === 'Fruit prices' && chart.id === id, () => JSON.stringify({ ...chart, series: undefined }));
      await put('C2', [['9']]);
      expect(e.sheet.charts[0].series.length >= 1, 'series lost');
      await until(() => e.el.querySelector('.sheet-chart svg')?.textContent.includes('Fruit prices'), 3000, 'the new title drawn');
    }, WEB],
    ['sheet', 'sh.picture', 'puts a picture over the cells', async () => {
      const e = await sheetFresh();
      pick('B2');
      fakeOpen([await pngFile()]);
      await exec('sh.picture');
      const image = await until(() => e.sheet.images?.[0], 4000, 'the picture');
      expect(image.w === 40 && image.h === 30 && image.src.startsWith('data:image/png'), () => JSON.stringify({ ...image, src: image.src.slice(0, 30) }));
      expect(Math.abs(image.x - e.geo.x(1)) < 2 && Math.abs(image.y - e.geo.y(1)) < 2, () => `at ${image.x},${image.y}`);
      await until(() => e.el.querySelector('.sp-image img'), 3000, 'the picture shown');
      // A picture pasted from the clipboard goes in the same way.
      pick('D6');
      const data = new DataTransfer();
      data.items.add(await pngFile());
      e.input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      await until(() => e.sheet.images?.length === 2, 4000, 'the pasted picture');
    }, WEB],
    ['sheet', 'sh.comment', 'adds a comment to the cell', async () => {
      await sheetFresh();
      pick('B3');
      await officeExec('sh.comment', { values: { text: 'Check this' } });
      expect(cell('B3')?.note?.text === 'Check this' && d('B3') === '5', () => JSON.stringify(cell('B3')));
    }, WEB],
    ['sheet', 'sh.link', 'turns the cell into a link', async () => {
      await sheetFresh();
      pick('E1');
      await officeExec('sh.link', { values: { url: 'https://example.com/', text: 'Site' } });
      expect(cell('E1')?.link === 'https://example.com/' && d('E1') === 'Site', () => JSON.stringify(cell('E1')));
    }, WEB],
    ['sheet', 'sh.insertFunction', 'starts the picked function in the cell', async () => {
      const e = await sheetFresh();
      pick('B5');
      await withDialog('sh.insertFunction', async (box) => {
        setField(box, '[data-fn="q"]', 'AVERAGE');
        const item = await until(() => box.querySelector('[data-fn-pick="AVERAGE"]'), 3000, 'AVERAGE in the list');
        item.click();
        await until(() => box.querySelector('.fn-info code'), 2000, 'the syntax shown');
        // The form of the arguments follows.
        setTimeout(async () => {
          const form = await until(() => document.querySelector('.dialog .fa-dialog')?.closest('.dialog'), 4000, 'the arguments');
          setField(form, '[data-fa="0"]', 'B2:B4');
          await until(() => /^= 3\.33/.test(form.querySelector('[data-fa="result"]').textContent), 3000, 'the result shown');
          press(form, 'ok');
        }, 0);
      });
      await until(() => cell('B5')?.i, 4000, 'the formula');
      expect(e.mode === 'ready', e.mode);
      expect(cell('B5')?.i === '=AVERAGE(B2:B4)' && Math.abs(cell('B5').v - 10 / 3) < 1e-9, () => JSON.stringify(cell('B5')));
    }, WEB],
    ['sheet', 'sh.autoSum', 'sums the numbers above', async () => {
      const e = await sheetFresh();
      pick('B5');
      await exec('sh.autoSum');
      expect(e.mode === 'edit' && e.input.value === '=SUM(B2:B4)', () => `${e.mode}: ${e.input.value}`);
      await e.commitEdit(1, 0);
      expect(d('B5') === '10', () => `B5 ${d('B5')}`);
    }],
    ['sheet', 'sh.autoAverage', 'averages each selected column under it', async () => {
      await sheetFresh();
      pick('B2:C4');
      await exec('sh.autoAverage');
      expect(cell('B5')?.i === '=AVERAGE(B2:B4)' && Math.abs(cell('B5').v - 10 / 3) < 1e-9 && cell('C5')?.v === 2, () => JSON.stringify([cell('B5'), cell('C5')]));
    }],
    ['sheet', 'sh.autoCount', 'counts the numbers in each column', async () => {
      await sheetFresh();
      pick('A2:B4');
      await exec('sh.autoCount');
      expect(cell('A5')?.v === 0 && cell('B5')?.v === 3, () => JSON.stringify([cell('A5'), cell('B5')]));
    }],
    ['sheet', 'sh.autoMax', 'finds the largest number', async () => {
      await sheetFresh();
      pick('B2:C4');
      await exec('sh.autoMax');
      expect(cell('B5')?.v === 5 && cell('C5')?.v === 4, () => JSON.stringify([cell('B5'), cell('C5')]));
    }],
    ['sheet', 'sh.autoMin', 'finds the smallest number', async () => {
      const e = await sheetFresh();
      pick('C4');
      pick('C5');
      await exec('sh.autoMin');
      expect(e.input.value === '=MIN(C2:C4)', () => e.input.value);
      await e.commitEdit(1, 0);
      expect(cell('C5')?.v === 0.5, () => JSON.stringify(cell('C5')));
    }],
    ['sheet', 'sh.insertDate', 'puts today\'s date in the cell', async () => {
      await sheetFresh();
      pick('E2');
      await exec('sh.insertDate');
      expect(cell('E2')?.k === 'n' && d('E2') === localDate(), () => `E2 ${JSON.stringify(cell('E2'))} today ${localDate()}`);
    }],
    ['sheet', 'sh.insertTime', 'puts the time in the cell', async () => {
      pick('E3');
      const now = new Date();
      await exec('sh.insertTime');
      const v = cell('E3')?.v;
      const minutes = (v % 1) * 24 * 60;
      expect(cell('E3')?.k === 'n' && Math.abs(minutes - (now.getHours() * 60 + now.getMinutes())) < 2, () => `E3 ${JSON.stringify(cell('E3'))}`);
    }],

    // ───────────── format
    ['sheet', 'sh.formatCells', 'sets the number format, font and fill', async () => {
      await sheetFresh();
      pick('B2:B4');
      await withDialog('sh.formatCells', async (box) => {
        setField(box, '[data-fc="code"]', '0.00');
        await until(() => box.querySelector('[data-fc="sample"]').textContent.includes('.'), 2000, 'the sample');
        setField(box, '[data-fc="bold"]', true);
        setField(box, '[data-fc="hasFill"]', true);
        setField(box, '[data-fc="fill"]', '#c6efce');
        setField(box, '[data-fc="hAlign"]', 'center');
        setField(box, '[data-fc="border"]', 'outside');
      });
      const s = st('B3');
      expect(d('B2') === '3.00' && d('B4') === '2.00' && s.bold && s.fill === '#c6efce' && s.hAlign === 'center', () => `${d('B2')} ${JSON.stringify(s)}`);
      expect(st('B2').border?.top && st('B4').border?.bottom && !st('B3').border?.top, () => JSON.stringify([st('B2').border, st('B3').border]));
    }, WEB],
    ['sheet', 'sh.formatCells', 'sets underlines, raised text, shrinking, patterns, gradients and all line styles', async () => {
      await sheetFresh();
      pick('A2');
      await withDialog('sh.formatCells', async (box) => {
        setField(box, '[data-fc="underlineKind"]', 'doubleAccounting'); setField(box, '[data-fc="vert"]', 'super'); setField(box, '[data-fc="shrink"]', true);
        setField(box, '[data-fc="pattern"]', 'darkUp'); setField(box, '[data-fc="patternColor"]', '#ff0000');
        setField(box, '[data-fc="border"]', 'diagDown'); setField(box, '[data-fc="borderStyle"]', 'mediumDashDot');
      });
      const a = st('A2');
      expect(a.underline && a.underlineKind === 'doubleAccounting' && a.vert === 'super' && a.shrink && a.pattern?.kind === 'darkUp' && a.pattern.color === '#ff0000' && a.border?.diagDown?.style === 'mediumDashDot', () => JSON.stringify(a));
      pick('B3');
      await withDialog('sh.formatCells', async (box) => {
        setField(box, '[data-fc="pattern"]', 'gradient'); setField(box, '[data-fc="way"]', 'diagonalUp'); setField(box, '[data-fc="patternColor"]', '#0000ff'); setField(box, '[data-fc="stacked"]', true); setField(box, '[data-fc="hAlign"]', 'distributed');
      });
      const b = st('B3');
      expect(b.gradient?.angle === 315 && b.gradient.stops[1][1] === '#0000ff' && b.rotate === 255 && b.hAlign === 'distributed' && !b.pattern, () => JSON.stringify(b));
    }, WEB],
    ...['bold', 'italic', 'underline', 'strike'].map((key) => ['sheet', `sh.${key}`, `turns ${key} on and off`, async () => {
      if (!ed() || ed().book.sheets.length !== 1) await sheetFresh();
      pick('A2:A3');
      if (st('A2')[key]) await exec(`sh.${key}`);
      await exec(`sh.${key}`);
      expect(st('A2')[key] && st('A3')[key] && app().commands[`sh.${key}`].checked(), () => JSON.stringify(st('A2')));
      await exec(`sh.${key}`);
      expect(!st('A2')[key] && !app().commands[`sh.${key}`].checked(), () => JSON.stringify(st('A2')));
    }]),
    ['sheet', 'sh.fontGrow', 'makes the text a point larger', async () => {
      pick('A2');
      await exec('sh.fontGrow');
      expect(st('A2').size === 12, () => `size ${st('A2').size}`);
      await exec('sh.fontGrow');
      expect(st('A2').size === 13 && document.querySelector('#sh-size')?.value === '13', () => `size ${st('A2').size} bar ${document.querySelector('#sh-size')?.value}`);
    }],
    ['sheet', 'sh.fontShrink', 'makes the text a point smaller', async () => {
      pick('A2');
      await exec('sh.fontShrink');
      expect(st('A2').size === 12, () => `size ${st('A2').size}`);
    }],
    ['sheet', 'sh.textColor', 'colours the text', async () => {
      pick('A2');
      // The menu: theme colours, automatic, then the swatches.
      await menuCmd('sh.textColor', 2, () => st('A2').color);
      expect(/^#[0-9a-f]{6}$/i.test(st('A2').color ?? ''), () => `colour ${st('A2').color}`);
      await menuCmd('sh.textColor', 1, () => !st('A2').color);
      expect(!st('A2').color, () => `automatic left ${st('A2').color}`);
    }, WEB],
    ['sheet', 'sh.fillColor', 'fills the cell', async () => {
      pick('A2');
      await menuCmd('sh.fillColor', 2, () => st('A2').fill);
      expect(/^#[0-9a-f]{6}$/i.test(st('A2').fill ?? ''), () => `fill ${st('A2').fill}`);
    }, WEB],
    ['sheet', 'sh.borders', 'draws lines around every cell', async () => {
      await sheetFresh();
      pick('A1:B2');
      await menuCmd('sh.borders', 0, () => st('B2').border?.top);
      const b = st('B2').border ?? {};
      expect(b.top && b.bottom && b.left && b.right && st('A1').border?.right, () => JSON.stringify(b));
    }, WEB],
    ...[['alignLeft', 'hAlign', 'left'], ['alignCenter', 'hAlign', 'center'], ['alignRight', 'hAlign', 'right'], ['alignTop', 'vAlign', 'top'], ['alignMiddle', 'vAlign', 'middle']].map(([id, key, value]) => ['sheet', `sh.${id}`, `puts the text ${value}`, async () => {
      pick('A3');
      await exec(`sh.${id}`);
      expect(st('A3')[key] === value && app().commands[`sh.${id}`].checked(), () => JSON.stringify(st('A3')));
    }]),
    ['sheet', 'sh.alignBottom', 'puts the text at the bottom', async () => {
      pick('A3');
      await exec('sh.alignBottom');
      expect((st('A3').vAlign ?? 'bottom') === 'bottom' && app().commands['sh.alignBottom'].checked() && !app().commands['sh.alignMiddle'].checked(), () => JSON.stringify(st('A3')));
    }],
    ['sheet', 'sh.wrap', 'wraps long text', async () => {
      pick('A3');
      await exec('sh.wrap');
      expect(st('A3').wrap && app().commands['sh.wrap'].checked(), () => JSON.stringify(st('A3')));
    }],
    ['sheet', 'sh.indentMore', 'indents the text', async () => {
      pick('A4');
      await exec('sh.indentMore');
      await exec('sh.indentMore');
      expect(st('A4').indent === 2, () => `indent ${st('A4').indent}`);
    }],
    ['sheet', 'sh.indentLess', 'indents the text less', async () => {
      pick('A4');
      await exec('sh.indentLess');
      expect(st('A4').indent === 1, () => `indent ${st('A4').indent}`);
      await exec('sh.indentLess');
      expect(!st('A4').indent, () => `indent ${st('A4').indent}`);
    }],
    ['sheet', 'sh.mergeCenter', 'joins the cells and centres the text', async () => {
      const e = await sheetFresh();
      await put('A6', [['Title']]);
      pick('A6:C6');
      await exec('sh.mergeCenter');
      expect((e.sheet.merges ?? []).some((m) => m.r1 === 5 && m.c1 === 0 && m.r2 === 5 && m.c2 === 2) && st('A6').hAlign === 'center', () => JSON.stringify([e.sheet.merges, st('A6')]));
      pick('B6');
      expect(e.sel.active.c === 0 && e.range.c2 === 2 && app().commands['sh.mergeCenter'].checked(), 'a click inside does not select the merged cell');
    }],
    ['sheet', 'sh.unmerge', 'splits the merged cell', async () => {
      const e = ed();
      pick('A6');
      await exec('sh.unmerge');
      expect(!(e.sheet.merges ?? []).length && d('A6') === 'Title', () => JSON.stringify(e.sheet.merges));
    }],
    ['sheet', 'sh.mergeMenu', 'joins each row of the selection', async () => {
      const e = ed();
      pick('A7:C8');
      await menuCmd('sh.mergeMenu', 1, () => (e.sheet.merges ?? []).length === 2);
      const m = (e.sheet.merges ?? []).map((x) => `${x.r1}${x.c1}${x.r2}${x.c2}`).sort().join(' ');
      expect(m === '6062 7072', () => JSON.stringify(e.sheet.merges));
    }, WEB],
    ['sheet', 'sh.percent', 'shows the number as a percentage', async () => {
      await sheetFresh();
      pick('C2');
      await exec('sh.percent');
      expect(d('C2') === '150%', () => `C2 ${d('C2')}`);
    }],
    ['sheet', 'sh.decInc', 'shows one more decimal', async () => {
      pick('C2');
      await exec('sh.decInc');
      expect(d('C2') === '150.0%' && st('C2').numFmt === '0.0%', () => `C2 ${d('C2')} ${st('C2').numFmt}`);
      pick('B2');
      await exec('sh.decInc');
      expect(d('B2') === '3.0', () => `B2 ${d('B2')} ${st('B2').numFmt}`);
    }],
    ['sheet', 'sh.decDec', 'shows one decimal less', async () => {
      pick('C2');
      await exec('sh.decDec');
      expect(d('C2') === '150%', () => `C2 ${d('C2')} ${st('C2').numFmt}`);
    }],
    ['sheet', 'sh.comma', 'groups the thousands', async () => {
      await put('D2', [['1234567.8']]);
      pick('D2');
      await exec('sh.comma');
      expect(d('D2') === '1,234,568', () => `D2 ${d('D2')}`);
    }],
    ['sheet', 'sh.currency', 'shows money', async () => {
      pick('D2');
      await exec('sh.currency');
      expect(/[$₩]/.test(d('D2')) && d('D2').includes('1,234,56'), () => `D2 ${d('D2')}`);
    }],
    ['sheet', 'sh.numFmtMenu', 'picks a number format from the list', async () => {
      pick('C3');
      await menuCmd('sh.numFmtMenu', 7, () => st('C3').numFmt);
      expect(st('C3').numFmt === '0.00%' && d('C3') === '50.00%', () => `C3 ${d('C3')} ${st('C3').numFmt}`);
      pick('C3');
      await menuCmd('sh.numFmtMenu', 0, () => !st('C3').numFmt);
      expect(!st('C3').numFmt && d('C3') === '0.5', () => `C3 ${d('C3')} ${st('C3').numFmt}`);
    }, WEB],
    ['sheet', 'sh.conditional', 'marks the cells greater than a value', async () => {
      const e = await sheetFresh();
      pick('B2:B4');
      await menuThenDialog('sh.conditional', 0, (box) => { setField(box, '[data-cf="v1"]', '2.5'); setField(box, '[data-cf="preset"]', 'green'); });
      const rule = e.sheet.conditional?.[0];
      expect(rule?.type === 'cellIs' && rule.op === 'greater' && rule.values[0] === '2.5' && rule.style.fill === '#c6efce', () => JSON.stringify(rule));
      expect(cell('B2')?.cf !== undefined && cell('B3')?.cf !== undefined && cell('B4')?.cf === undefined, () => JSON.stringify([cell('B2'), cell('B4')]));
      expect(e.book.styles[cell('B3').cf]?.fill === '#c6efce', 'the rule\'s fill is not the cell\'s');
      // The data bar of the same menu: computed into the cells.
      await menuCmd('sh.conditional', 10, () => e.sheet.conditional.length === 2);
      expect(e.sheet.conditional.length === 2 && e.sheet.conditional[1].type === 'dataBar' && cell('B3')?.bar?.to === 1, () => JSON.stringify(e.sheet.conditional[1]));
    }, WEB],
    ['sheet', 'sh.formatPainter', 'copies the format to the next cells picked', async () => {
      const e = await sheetFresh();
      pick('B2');
      await e.styleSelection('fill', { bold: true, fill: '#ffeb9c', numFmt: '0.00' });
      await sleep(250);
      await exec('sh.formatPainter');
      expect(e.painter && app().commands['sh.formatPainter'].checked(), 'the painter is not on');
      pick('C3:C4');
      await until(() => st('C3').bold && st('C4').fill === '#ffeb9c', 3000, 'the format painted');
      expect(!e.painter && d('C3') === '0.50' && d('C3') && !st('A3').bold, () => `C3 ${d('C3')}`);
    }],

    // ───────────── data
    ['sheet', 'sh.sortAsc', 'sorts the table by the active column, A to Z', async () => {
      await sheetFresh();
      pick('C3');
      await exec('sh.sortAsc');
      expect(col('A') === 'Name|Banana|Apple|Cherry' && col('C') === 'Price|0.5|1.5|4', () => `A: ${col('A')} C: ${col('C')}`);
    }],
    ['sheet', 'sh.sortDesc', 'sorts the table by the active column, Z to A', async () => {
      pick('A2');
      await exec('sh.sortDesc');
      expect(col('A') === 'Name|Cherry|Banana|Apple' && col('B') === 'Qty|2|5|3', () => `A: ${col('A')} B: ${col('B')}`);
    }],
    ['sheet', 'sh.sortCustom', 'sorts by the column chosen', async () => {
      await sheetFresh();
      pick('A1');
      await withDialog('sh.sortCustom', (box) => {
        expect(box.querySelector('[data-sort="header"]').checked, 'the header row is not seen');
        setField(box, '[data-sort-col="0"]', '1');
        setField(box, '[data-sort-dir="0"]', 'desc');
      });
      expect(col('A') === 'Name|Banana|Apple|Cherry', () => `A: ${col('A')}`);
    }, WEB],
    ['sheet', 'sh.filter', 'puts filter buttons on the table', async () => {
      const e = await sheetFresh();
      pick('B2');
      await exec('sh.filter');
      const f = e.sheet.filter;
      expect(f && f.range.r1 === 0 && f.range.c1 === 0 && f.range.c2 === 2 && f.range.r2 >= 3 && app().commands['sh.filter'].checked(), () => JSON.stringify(f));
      await e.apply('filter', [{ op: 'filterColumn', sheet: 0, col: 0, criteria: { values: ['Apple'] } }]);
      expect(JSON.stringify(e.sheet.filteredRows) === '[2,3]' && e.geo.h(2) === 0, () => JSON.stringify(e.sheet.filteredRows));
    }],
    ['sheet', 'sh.clearFilter', 'shows every row again', async () => {
      const e = ed();
      await exec('sh.clearFilter');
      expect(e.sheet.filter && !(e.sheet.filteredRows ?? []).length && e.geo.h(2) > 0, () => JSON.stringify(e.sheet.filter));
      expect(!app().commands['sh.clearFilter'].enabled(), 'still enabled');
      await exec('sh.filter');
      expect(!e.sheet.filter, 'the filter stays');
    }],
    ['sheet', 'sh.removeDuplicates', 'removes repeated rows', async () => {
      const e = await sheetFresh([...DATA, ['Apple', '3', '1.5'], ['Banana', '5', '0.5'], ['Apple', '4', '1.5']]);
      pick('A2');
      await withDialog('sh.removeDuplicates', (box) => expect(box.querySelectorAll('[data-dd-col]:checked').length === 3, 'not every column checked'));
      expect(e.sheet.rows === 5 && col('A') === 'Name|Apple|Banana|Cherry' && d('A5') === 'Apple' && d('B5') === '4', () => `rows ${e.sheet.rows} A: ${col('A')} A5 ${d('A5')}`);
    }, WEB],
    ['sheet', 'sh.textToColumns', 'splits the text at the commas', async () => {
      await sheetFresh([['a,b,c'], ['1,2,3']]);
      pick('A1:A2');
      await withDialog('sh.textToColumns', () => {});
      expect(d('A1') === 'a' && d('C1') === 'c' && cell('B2')?.v === 2, () => `A1 ${d('A1')} C1 ${d('C1')} B2 ${JSON.stringify(cell('B2'))}`);
    }, WEB],
    ['sheet', 'sh.validation', 'allows only the listed values', async () => {
      const e = await sheetFresh();
      pick('D2:D4');
      await withDialog('sh.validation', (box) => { setField(box, '[data-dv="type"]', 'list'); setField(box, '[data-dv="values"]', 'Yes, No'); setField(box, '[data-dv="error"]', 'Yes or No'); });
      const rule = e.sheet.validation?.[0];
      expect(rule?.type === 'list' && JSON.stringify(rule.list) === '["Yes","No"]' && rule.range.r2 === 3, () => JSON.stringify(rule));
      const native = await h.mod('/src/platform/native.js');
      const refused = await native.core('sheet.apply', { id: e.id, label: 'typing', ops: [{ op: 'set', sheet: 0, r: 1, c: 3, input: 'Maybe' }] }).then(() => false, (err) => String(err?.message ?? err).includes('invalid'));
      expect(refused, 'a value off the list was taken');
      await e.apply('typing', [{ op: 'set', sheet: 0, r: 1, c: 3, input: 'Yes' }]);
      expect(d('D2') === 'Yes', () => `D2 ${d('D2')}`);
    }, WEB],
    ['sheet', 'sh.clearValidation', 'removes the rule from the selection', async () => {
      const e = ed();
      pick('D3');
      await exec('sh.clearValidation');
      expect(!(e.sheet.validation ?? []).length, () => JSON.stringify(e.sheet.validation));
    }],
    ['sheet', 'sh.defineName', 'names the selection', async () => {
      const e = await sheetFresh();
      pick('B2:B4');
      await officeExec('sh.defineName', { values: { name: 'Qty' } });
      const name = (e.book.names ?? []).find((n) => n.name === 'Qty');
      expect(name && name.ref.endsWith('!$B$2:$B$4'), () => JSON.stringify(e.book.names));
      await put('E1', [['=SUM(Qty)']]);
      expect(d('E1') === '10', () => `E1 ${d('E1')}`);
    }, WEB],
    ['sheet', 'sh.names', 'lists the names and deletes one', async () => {
      const e = ed();
      await withDialog('sh.names', async (box) => {
        const del = box.querySelector('[data-name-del="Qty"]');
        expect(del, 'the name is not listed');
        del.click();
        await until(() => !(e.book.names ?? []).length, 3000, 'the name deleted');
      });
      expect(!(e.book.names ?? []).length, () => JSON.stringify(e.book.names));
    }, WEB],

    // ───────────── pivot tables
    ['sheet', 'sh.pivot', 'summarizes the table in a pivot table', async () => {
      const e = await sheetFresh([...DATA, ['Apple', '4', '1.5']]);
      pick('A1');
      await withDialog('sh.pivot', async (box) => {
        await until(() => box.querySelector('[data-pv-role="1"]'), 3000, 'the field list');
        setField(box, '[data-pv="place"]', 'here');
        setField(box, '[data-pv="at"]', 'F1');
        setField(box, '[data-pv-role="0"]', 'rows');
        setField(box, '[data-pv-role="1"]', 'values');
      });
      const p = e.sheet.pivots?.[0];
      expect(p && p.rows[0] === 'Name' && p.values[0].field === 'Qty', () => JSON.stringify(e.sheet.pivots));
      expect(d('F2') === 'Apple' && cell('G2')?.v === 7 && cell('G4')?.v === 2 && cell('G5')?.v === 14, () => `F2 ${d('F2')} G2 ${d('G2')} G5 ${d('G5')}`);
    }],
    ['sheet', 'sh.pivotEdit', 'changes how the pivot table sums up', async () => {
      const e = ed();
      pick('F3');
      expect(app().commands['sh.pivotEdit'].enabled(), 'not enabled in the pivot table');
      await withDialog('sh.pivotEdit', (box) => setField(box, '[data-pv-func="0"]', 'max'));
      expect(e.sheet.pivots[0].values[0].func === 'max' && cell('G2')?.v === 4 && cell('G5')?.v === 5, () => `G2 ${d('G2')} G5 ${d('G5')}`);
    }],
    ['sheet', 'sh.pivotRefresh', 'reads the changed source again', async () => {
      const e = ed()?.sheet.pivots?.length ? ed() : await sheetFresh();
      if (!e.sheet.pivots?.length) await e.apply('pivot', [{ op: 'pivot', sheet: 0, id: '', pivot: { source: 'A1:C4', r: 0, c: 5, rows: ['Name'], values: [{ field: 'Qty', func: 'sum' }] } }]);
      await put('B3', [['50']]);
      pick('F2');
      await exec('sh.pivotRefresh');
      await settle();
      const total = e.sheet.pivots[0].range.r2;
      expect(e.cell(total, 6)?.v >= 50, () => `total ${JSON.stringify(e.cell(total, 6))}`);
    }],
    ['sheet', 'sh.pivotRefreshAll', 'refreshes every pivot table of the workbook', async () => {
      const e = ed();
      await put('B3', [['60']]);
      pick('A1');
      await exec('sh.pivotRefreshAll');
      await settle();
      const total = e.sheet.pivots[0].range.r2;
      expect(e.cell(total, 6)?.v >= 60, () => `total ${JSON.stringify(e.cell(total, 6))}`);
    }],
    ['sheet', 'sh.pivotDelete', 'deletes the pivot table and its cells', async () => {
      const e = ed();
      pick('F2');
      await exec('sh.pivotDelete');
      await settle();
      expect(!(e.sheet.pivots ?? []).length && !d('F1') && !d('G2'), () => `pivots ${JSON.stringify(e.sheet.pivots)} F1 ${d('F1')}`);
    }],

    // ───────────── sparklines
    ['sheet', 'sh.sparkLine', 'draws a line in a cell for each row', async () => {
      const e = await sheetFresh([['1', '3', '2'], ['4', '-1', '5']]);
      pick('A1:C2');
      if (DESKTOP) await formAnswer('sh.sparkLine', { data: 'A1:C2', location: 'D1:D2' });
      else await withDialog('sh.sparkLine', (box) => expect(box.querySelector('[data-field="location"]').value === 'D1:D2', 'the location is not beside the data'), 'ok');
      const g = e.sheet.sparklines?.[0];
      expect(g?.type === 'line' && g.items.length === 2 && g.items[1].data === 'A2:C2', () => JSON.stringify(e.sheet.sparklines));
      expect(JSON.stringify(e.sheet.sparkValues?.[0]?.[0]) === '[1,3,2]', () => JSON.stringify(e.sheet.sparkValues));
      await put('B1', [['9']]);
      expect(e.sheet.sparkValues[0][0][1] === 9, () => JSON.stringify(e.sheet.sparkValues));
    }],
    ['sheet', 'sh.sparkColumn', 'puts column sparklines in a cell', async () => {
      const e = ed();
      pick('A1:C1');
      await formAnswer('sh.sparkColumn', { data: 'A1:C1', location: 'E1' });
      expect(e.sheet.sparklines.some((g) => g.type === 'column' && g.items[0].c === 4), () => JSON.stringify(e.sheet.sparklines));
    }],
    ['sheet', 'sh.sparkWinLoss', 'puts win/loss sparklines in a cell', async () => {
      const e = ed();
      await formAnswer('sh.sparkWinLoss', { data: 'A2:C2', location: 'E2' });
      expect(e.sheet.sparklines.some((g) => g.type === 'winLoss' && g.items[0].r === 1 && g.items[0].c === 4), () => JSON.stringify(e.sheet.sparklines));
    }],
    ['sheet', 'sh.sparkClear', 'removes the sparklines of the selection', async () => {
      const e = ed()?.sheet.sparklines?.length ? ed() : await sheetFresh([['1', '3', '2']]);
      if (!e.sheet.sparklines?.length) await e.apply('sparkline', [{ op: 'sparkline', sheet: 0, group: { type: 'line', items: [{ r: 0, c: 4, data: 'A1:C1' }] } }]);
      pick('D1:E2');
      expect(app().commands['sh.sparkClear'].enabled(), 'not enabled');
      await exec('sh.sparkClear');
      await settle();
      expect(!(e.sheet.sparklines ?? []).length, () => JSON.stringify(e.sheet.sparklines));
    }],

    // ───────────── what-if analysis
    ['sheet', 'sh.goalSeek', 'finds the input that gives the wanted result', async () => {
      const e = await sheetFresh([['2', '=A1*5+1']]);
      pick('B1');
      await formAnswer('sh.goalSeek', { set: 'B1', to: '41', change: 'A1' });
      expect(Math.abs(cell('A1')?.v - 8) < 1e-9 && Math.abs(cell('B1')?.v - 41) < 1e-9, () => `A1 ${d('A1')} B1 ${d('B1')}`);
      expect(e.undoState.canUndo, 'not undoable');
    }],
    ['sheet', 'sh.scenarios', 'lists the scenarios and shows one', async () => {
      const e = await sheetFresh([['10', '=A1*2']]);
      await e.apply('scenario', [{ op: 'scenario', sheet: 0, scenario: { name: 'Low', cells: [{ r: 0, c: 0 }], values: ['1'] } }, { op: 'scenario', sheet: 0, scenario: { name: 'High', cells: [{ r: 0, c: 0 }], values: ['50'] } }]);
      const done = exec('sh.scenarios');
      const box = await dialogBox();
      expect(box.querySelectorAll('[data-sc^="show:"]').length === 2, 'the scenarios are not listed');
      box.querySelector('[data-sc="show:1"]').click();
      await until(() => cell('B1')?.v === 100, 3000, 'the scenario shown');
      await until(() => !box.isConnected, 3000, 'the list closed');
      const again = await dialogBox();
      press(again, 'ok');
      await done;
      await settle();
      expect(d('A1') === '50' && cell('B1')?.v === 100, () => `A1 ${d('A1')} B1 ${d('B1')}`);
    }],
    ['sheet', 'sh.dataTable', 'fills a table of results for each input value', async () => {
      const e = await sheetFresh([['', '=E1*2'], ['1'], ['2'], ['3']]);
      await put('E1', [['1']]);
      pick('A1:B4');
      await formAnswer('sh.dataTable', { rowInput: '', colInput: 'E1' });
      expect(cell('B2')?.v === 2 && cell('B4')?.v === 6 && (cell('B3')?.i ?? '').startsWith('=TABLE('), () => `B2 ${d('B2')} B4 ${d('B4')} B3 ${JSON.stringify(cell('B3'))}`);
      expect(e.sheet.dataTables?.length === 1 && d('E1') === '1', () => JSON.stringify(e.sheet.dataTables));
    }],

    // ───────────── outline
    ['sheet', 'sh.group', 'groups the selected rows and draws the outline bar', async () => {
      const e = await sheetFresh();
      e.select(1, 0);
      e.sel.ranges = [{ r1: 1, c1: 0, r2: 2, c2: 16383 }];
      await exec('sh.group');
      await settle();
      expect(e.sheet.rowLevels?.['1'] === 1 && e.sheet.rowLevels?.['2'] === 1 && e.hw > 46, () => `${JSON.stringify(e.sheet.rowLevels)} header ${e.hw}`);
    }],
    ['sheet', 'sh.hideDetail', 'hides the rows of the group', async () => {
      const e = ed();
      pick('A2');
      await exec('sh.hideDetail');
      await settle();
      expect(JSON.stringify(e.sheet.hiddenRows) === '[1,2]' && JSON.stringify(e.sheet.collapsedRows) === '[3]' && e.geo.h(1) === 0, () => `${JSON.stringify(e.sheet.hiddenRows)} ${JSON.stringify(e.sheet.collapsedRows)}`);
    }],
    ['sheet', 'sh.showDetail', 'shows the rows of the group again (also by the outline buttons)', async () => {
      const e = ed();
      pick('A4');
      await exec('sh.showDetail');
      await settle();
      expect(!(e.sheet.hiddenRows ?? []).length && e.geo.h(1) > 0, () => JSON.stringify(e.sheet.hiddenRows));
      // The level button "1" hides the group, "2" shows it.
      e.paint();
      const one = (e.outlineHits ?? []).find((b) => b.level === 1 && b.axis === 'rows');
      expect(one, () => `no level button: ${JSON.stringify(e.outlineHits)}`);
      e.outlineClick({ x: one.x + 2, y: one.y + 2 });
      await until(() => (e.sheet.hiddenRows ?? []).length === 2, 3000, 'level 1 shown');
      e.paint();
      const plus = e.outlineHits.find((b) => b.at === 3);
      expect(plus && plus.collapsed === false, () => JSON.stringify(e.outlineHits));
      e.outlineClick({ x: plus.x + 2, y: plus.y + 2 });
      await until(() => !(e.sheet.hiddenRows ?? []).length, 3000, 'the group shown');
    }],
    ['sheet', 'sh.ungroup', 'ungroups the selected rows', async () => {
      const e = ed();
      e.select(1, 0);
      e.sel.ranges = [{ r1: 1, c1: 0, r2: 2, c2: 16383 }];
      await exec('sh.ungroup');
      await settle();
      expect(!Object.keys(e.sheet.rowLevels ?? {}).length && e.hw === 46, () => JSON.stringify(e.sheet.rowLevels));
    }],
    ['sheet', 'sh.clearOutline', 'removes every group of the sheet', async () => {
      const e = ed();
      await e.apply('group', [{ op: 'group', sheet: 0, axis: 'cols', from: 1, to: 2 }, { op: 'group', sheet: 0, axis: 'rows', from: 1, to: 3 }]);
      expect(e.hh > 24 && app().commands['sh.clearOutline'].enabled(), 'no column outline');
      await exec('sh.clearOutline');
      await settle();
      expect(!Object.keys(e.sheet.rowLevels ?? {}).length && !Object.keys(e.sheet.colLevels ?? {}).length, () => JSON.stringify([e.sheet.rowLevels, e.sheet.colLevels]));
    }],
    ['sheet', 'sh.subtotal', 'adds a total under each group and an outline', async () => {
      const e = await sheetFresh([['Region', 'Sales'], ['East', '10'], ['East', '20'], ['West', '5']]);
      pick('A1');
      await withDialog('sh.subtotal', (box) => {
        setField(box, '[data-st="by"]', '0');
        expect(box.querySelector('[data-st-col="1"]').checked, 'the number column is not picked');
      });
      expect((cell('B4')?.i ?? '').toUpperCase().startsWith('=SUBTOTAL(9,') && cell('B4')?.v === 30 && cell('B7')?.v === 35, () => `B4 ${JSON.stringify(cell('B4'))} B7 ${d('B7')}`);
      expect(e.sheet.rowLevels?.['1'] === 2 && e.sheet.rowLevels?.['3'] === 1, () => JSON.stringify(e.sheet.rowLevels));
    }],
    ['sheet', 'sh.removeSubtotals', 'removes the total rows again', async () => {
      const e = ed()?.sheet.rowLevels && Object.keys(ed().sheet.rowLevels).length ? ed() : await sheetFresh([['Region', 'Sales'], ['East', '10'], ['East', '20'], ['West', '5']]);
      if (!Object.keys(e.sheet.rowLevels ?? {}).length) await e.apply('subtotal', [{ op: 'subtotal', sheet: 0, range: { r1: 0, c1: 0, r2: 3, c2: 1 }, groupBy: 0, func: 'sum', cols: [1] }]);
      pick('A1');
      await exec('sh.removeSubtotals');
      await settle();
      expect(d('A4') === 'West' && !d('A5') && !Object.keys(e.sheet.rowLevels ?? {}).length, () => `A4 ${d('A4')} A5 ${d('A5')}`);
    }],

    // ───────────── protection
    ['sheet', 'sh.lockCells', 'unlocks the selected cells (they stay editable on a protected sheet)', async () => {
      const e = await sheetFresh();
      pick('B2:B4');
      expect(app().commands['sh.lockCells'].checked(), 'cells start unlocked');
      await exec('sh.lockCells');
      await settle();
      expect(st('B2').locked === false && st('B4').locked === false && !app().commands['sh.lockCells'].checked(), () => JSON.stringify(st('B2')));
      await e.apply('protect', [{ op: 'protectSheet', sheet: 0 }]);
      expect(e.lockedAt(0, 0) === 'cell' && e.lockedAt(1, 1) === null, 'the locks do not apply');
      expect(!(await e.apply('typing', [{ op: 'set', sheet: 0, r: 0, c: 0, input: 'x' }])) && d('A1') === 'Name', 'a locked cell changed');
      expect(await e.apply('typing', [{ op: 'set', sheet: 0, r: 1, c: 1, input: '9' }]), 'an unlocked cell refused');
      await e.apply('unprotect', [{ op: 'unprotectSheet', sheet: 0 }]);
    }],
    ['sheet', 'sh.protectSheet', 'protects the sheet with a password and unprotects it', async () => {
      const e = await sheetFresh();
      await withDialog('sh.protectSheet', (box) => { box.querySelector('[data-pr="password"]').value = 'pw'; box.querySelector('[data-pr="confirm"]').value = 'pw'; setField(box, '[data-pr-allow="formatColumns"]', true); });
      expect(e.sheet.protection?.formatColumns === true && e.sheet.protection.password?.hash && app().commands['sh.protectSheet'].checked(), () => JSON.stringify(e.sheet.protection));
      e.select(0, 0);
      expect(e.beginEdit('edit', 'x') === false && e.mode === 'ready', 'a locked cell opened for typing');
      expect(!(await e.apply('rows', [{ op: 'insertRows', sheet: 0, at: 1 }])), 'a row was inserted');
      await formAnswer('sh.protectSheet', { password: 'pw' });
      expect(!e.sheet.protection && !app().commands['sh.protectSheet'].checked(), () => JSON.stringify(e.sheet.protection));
    }],
    ['sheet', 'sh.protectBook', 'keeps the sheets from being added, removed or renamed', async () => {
      const e = await sheetFresh();
      await formAnswer('sh.protectBook', { password: '', confirm: '' });
      expect(e.book.protection?.structure && app().commands['sh.protectBook'].checked(), () => JSON.stringify(e.book.protection));
      expect(!(await e.apply('addSheet', [{ op: 'addSheet' }])) && e.book.sheets.length === 1, 'a sheet was added');
      await exec('sh.protectBook');
      await settle();
      expect(!e.book.protection && (await e.apply('addSheet', [{ op: 'addSheet' }])) && e.book.sheets.length === 2, () => JSON.stringify(e.book.protection));
    }],

    // ───────────── files
    ['sheet', 'save', 'saves an opened .xls workbook as .xls again', async () => {
      const e = await sheetFresh([['Name', 'Qty'], ['Apple', '3'], ['Sum', '=SUM(B2:B2)']]);
      const native = await h.mod('/src/platform/native.js');
      const data = await e.bytes('xls');
      const xls = native.fromBase64(data);
      await closeOffice('sheet');
      const a = app();
      let doc;
      let read;
      let save = null;
      if (DESKTOP) {
        // A real file in the temp folder: Save writes it in place, with no dialog.
        const dir = (await globalThis.__TAURI__.path.tempDir()).replace(/[\\/]$/, '');
        const path = `${dir}${dir.includes('\\') ? '\\' : '/'}myomnidocs-check-${Date.now()}.xls`;
        await native.writeBase64({ path }, data, 'xls');
        doc = await a.openFile({ path });
        read = async () => native.readBase64({ path });
      } else {
        doc = await a.openFile({ file: new File([xls], 'book.xls'), path: 'book.xls' });
        save = fakeSave();
        read = async () => native.toBase64(save.bytes(save.saved[0]));
      }
      try {
        await settle();
        expect(doc?.type === 'sheet' && doc.format === 'xls', () => `opened as ${doc?.type} in ${doc?.format}`);
        const e2 = ed();
        await e2.apply('test', [{ op: 'set', sheet: 0, r: 1, c: 1, input: '7' }]);
        await a.saveDocument(doc);
        if (save) expect(save.saved.length === 1 && save.saved[0].name.endsWith('.xls'), () => `written as ${save.saved.map((f) => f.name).join(', ')}`);
        expect(doc.format === 'xls' && doc.name.endsWith('.xls') && !e2.dirty, () => `${doc.name} ${doc.format} dirty ${e2.dirty}`);
        const back = await native.core('sheet.open', { name: 'back.xls', data: await read() });
        const cells = back.sheets[0].cells;
        const at = (r, c) => cells.find((x) => x.r === r && x.c === c);
        // The formula comes back as a formula and recalculates.
        expect(at(1, 1)?.v === 7 && at(2, 1)?.v === 7 && at(2, 1)?.i === '=SUM(B2:B2)', () => `B2 ${JSON.stringify(at(1, 1))} B3 ${JSON.stringify(at(2, 1))}`);
        await native.core('sheet.close', { id: back.id });
      } finally {
        save?.restore();
        await closeOffice('sheet');
      }
    }],

    ['sheet', 'save', 'keeps shapes, form controls and linked pictures in .xls and .ods', async () => {
      const e = await sheetFresh([['Fruit', 'Qty'], ['Apple', '3'], ['Pear', '5']]);
      await e.apply('test', [
        { op: 'shapes', sheet: 0, set: [
          { id: 's1', type: 'shape', shape: 'roundRect', x: 200, y: 20, w: 90, h: 40, fill: { type: 'solid', color: '#4472c4' }, text: { paragraphs: [{ runs: [{ text: 'Box', size: 11 }] }] } },
          { id: 's2', type: 'shape', shape: 'ellipse', x: 360, y: 20, w: 60, h: 40, fill: { type: 'solid', color: '#ed7d31' } },
          { id: 's3', type: 'line', shape: 'straightConnector1', x: 290, y: 40, w: 70, h: 0, line: { color: '#333333', width: 1.5 }, conn: { start: { id: 's1', site: 3 }, end: { id: 's2', site: 1 } } },
        ] },
        { op: 'control', sheet: 0, id: 'k1', control: { id: 'k1', kind: 'checkbox', x: 20, y: 120, w: 90, h: 20, caption: 'Done', link: '$D$1' } },
        { op: 'camera', sheet: 0, id: 'm1', camera: { id: 'm1', source: 'Sheet1!A1:B3', x: 300, y: 120, w: 140, h: 60 } },
      ]);
      const native = await h.mod('/src/platform/native.js');
      try {
        for (const format of ['xls', 'ods']) {
          const back = await native.core('sheet.open', { name: `back.${format}`, data: await e.bytes(format) });
          const s = back.sheets[0];
          const got = [s.shapes?.map((x) => x.shape).join(), s.controls?.map((x) => x.caption).join(), s.cameras?.map((x) => x.source.replace('Sheet1!', '')).join(), s.images?.length ?? 0].join(' ');
          await native.core('sheet.close', { id: back.id });
          expect(got === 'roundRect,ellipse,straightConnector1 Done A1:B3 0', () => `${format}: ${got}`);
        }
      } finally {
        await closeOffice('sheet');
      }
    }],

    ['sheet', 'save', 'keeps notes, links, rules, validation and charts in .xls', async () => {
      const e = await sheetFresh([['Fruit', 'Qty'], ['Apple', '3'], ['Pear', '5']]);
      await e.apply('test', [
        { op: 'comment', sheet: 0, r: 1, c: 0, note: { author: 'Kim', text: '메모' } },
        { op: 'link', sheet: 0, r: 2, c: 0, url: 'https://example.com/' },
        { op: 'conditional', sheet: 0, index: null, rule: { range: { r1: 1, c1: 1, r2: 2, c2: 1 }, type: 'cellIs', op: 'greater', values: ['4'], style: { fill: '#ffc7ce' } } },
        { op: 'validation', sheet: 0, index: null, rule: { range: { r1: 1, c1: 0, r2: 5, c2: 0 }, type: 'list', list: ['Apple', 'Pear'], allowBlank: true } },
        { op: 'chart', sheet: 0, id: 'c1', chart: { id: 'c1', type: 'column', title: 'Qty', data: 'A1:B3', headers: true, x: 200, y: 20, w: 320, h: 200 } },
        { op: 'chart', sheet: 0, id: 'c2', chart: { id: 'c2', type: 'funnel', title: 'Steps', data: 'A1:B3', headers: true, x: 200, y: 240, w: 320, h: 200 } },
        { op: 'conditional', sheet: 0, index: null, rule: { range: { r1: 1, c1: 1, r2: 2, c2: 1 }, type: 'dataBar', color: '#638ec6' } },
      ]);
      const native = await h.mod('/src/platform/native.js');
      const back = await native.core('sheet.open', { name: 'back.xls', data: await e.bytes('xls') });
      try {
        const s = back.sheets[0];
        const at = (r, c) => s.cells.find((x) => x.r === r && x.c === c);
        expect(at(1, 0)?.note?.text === '메모' && at(2, 0)?.link === 'https://example.com/', () => `${JSON.stringify(at(1, 0))} ${JSON.stringify(at(2, 0))}`);
        expect(s.conditional?.map((x) => x.type).sort().join() === 'cellIs,dataBar' && s.validation?.[0]?.list?.join() === 'Apple,Pear', () => `${JSON.stringify(s.conditional)} ${JSON.stringify(s.validation)}`);
        const charts = (s.charts ?? []).map((c) => [c.type ?? c.kind, c.title, c.data, Math.round(c.w)].join());
        expect(charts.sort().join(' ') === 'column,Qty,A1:B3,320 funnel,Steps,A1:B3,320' && !s.images?.length, () => `${charts.join(' ')} images ${s.images?.length}`);
      } finally {
        await native.core('sheet.close', { id: back.id });
        await closeOffice('sheet');
      }
    }],

    // ───────────── view
    ['sheet', 'sh.freeze', 'freezes the rows above and the columns left of the cell', async () => {
      const e = await sheetFresh();
      pick('B3');
      await exec('sh.freeze');
      expect(e.sheet.freeze?.rows === 2 && e.sheet.freeze?.cols === 1 && app().commands['sh.freeze'].checked(), () => JSON.stringify(e.sheet.freeze));
    }],
    ['sheet', 'sh.freezeRow', 'freezes the top row', async () => {
      const e = ed();
      await exec('sh.freezeRow');
      expect(e.sheet.freeze?.rows === 1 && !e.sheet.freeze?.cols, () => JSON.stringify(e.sheet.freeze));
    }],
    ['sheet', 'sh.freezeCol', 'freezes the first column', async () => {
      const e = ed();
      await exec('sh.freezeCol');
      expect(!e.sheet.freeze?.rows && e.sheet.freeze?.cols === 1, () => JSON.stringify(e.sheet.freeze));
    }],
    ['sheet', 'sh.unfreeze', 'unfreezes', async () => {
      const e = ed();
      await exec('sh.unfreeze');
      expect(!e.sheet.freeze?.rows && !e.sheet.freeze?.cols && !app().commands['sh.unfreeze'].enabled(), () => JSON.stringify(e.sheet.freeze));
    }],
    ['sheet', 'sh.gridlines', 'hides and shows the grid lines', async () => {
      const e = ed();
      await exec('sh.gridlines');
      expect(e.sheet.gridlines === false && !app().commands['sh.gridlines'].checked(), () => `gridlines ${e.sheet.gridlines}`);
      await exec('sh.gridlines');
      expect(e.sheet.gridlines !== false, 'grid lines stay hidden');
      const book = await snapshot();
      expect(book.sheets[0].gridlines !== false, 'the core kept them hidden');
      await closeOffice('sheet');
      await sleep(50);
    }],
  ];
}
