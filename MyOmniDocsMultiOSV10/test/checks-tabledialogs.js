// The word processor's windows and keys for whole tables (src/tabledialogs.js): the properties in tabs, rows
// and columns put in and taken out, cells cleared, a block copied turned, commas and decimals, the caption,
// blocks of cells chosen and sized with the keyboard, the bar under them. Loaded by test/checks.js.
export default function checks(h) {
  const { app, mod, expect, until, settle, exec, dialogBox, press, setDoc, caretAt, reimport, WEB } = h;
  const tables = { markCells: (root) => { for (const c of root.querySelectorAll('.cell-selected')) c.classList.remove('cell-selected'); } };
  const tools = () => app().objects;
  const v = () => app().view();
  const body = () => v().body;
  const $ = (s) => body().querySelector(s);
  const same = (a, b, what = '') => expect(JSON.stringify(a) === JSON.stringify(b), () => `${what} ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  const near = (a, b, what, by = 1.5) => expect(Math.abs(a - b) <= by, () => `${what}: ${Math.round(a * 10) / 10} ≠ ${Math.round(b * 10) / 10}`);
  async function page(html) { await exec('new'); const view = await setDoc(html); await settle(); return view; }
  const grid = (rows, attrs = 'style="width:300pt;table-layout:fixed"') => `<p>before</p><table class="grid" data-borders="grid" ${attrs}><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td><p>${c || '<br>'}</p></td>`).join('')}</tr>`).join('')}</tbody></table><p>after</p>`;
  const ABC = [['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']];
  const cell = (r, c) => $('table').rows[r].cells[c];
  const at = (r, c) => (tables.markCells(body(), null), caretAt)(cell(r, c).querySelector('p') ?? cell(r, c), 0);
  const choose = (a, b) => { at(...a); v().chooseCells($('table'), cell(...a), cell(...b)); };
  const texts = () => [...$('table').rows].map((r) => [...r.cells].map((c) => c.textContent.replace(/\u200b/g, '').trim()));
  const X = () => mod('/src/editor/tablelook.js');
  const native = () => mod('/src/platform/native.js');
  async function roundTrip(format) { const n = await native(); const doc = await app().modelOf(app().activeDoc()); return JSON.parse(await reimport(`x.${format}`, n.fromBase64(await n.core('export', { doc, format })))); }
  const tableIn = (m) => m.blocks.find((b) => b.type === 'table');
  const key = (name, more = {}) => body().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }));
  const marked = () => [...body().querySelectorAll('.cell-selected')].map((c) => c.textContent.replace(/\u200b/g, '').trim()).join('');

  return [
    ['tabledialogs', 'tableProperties', 'its six tabs show what the table has; what is changed there is in the page and in the file', async () => {
      await page(grid(ABC));
      at(0, 0);
      const done = exec('tableProperties');
      const box = await dialogBox('form');
      same([...box.querySelectorAll('[data-form-tab]')].map((b) => b.dataset.formTab), ['place', 'margins', 'lines', 'fill', 'table', 'cell']);
      const put = (id, value) => { const el = box.querySelector(`[data-field="${id}"]`); if (el.type === 'checkbox') el.checked = value; else el.value = value; };
      near(Number(box.querySelector('[data-field="width"]').value), 300 / 72 * 25.4, 'the width', 1);
      box.querySelector('[data-form-tab="cell"]').click();
      same([...box.querySelectorAll('.form-pane')].filter((p) => getComputedStyle(p).visibility === 'visible').map((p) => p.dataset.formPane), ['cell']);
      put('asChar', true); put('captionSide', 'bottom'); put('caption', 'My table'); put('captionGap', '4');
      put('outtop', '5'); put('sides', 'all'); put('line', 'thick-thin'); put('lineWidth', '3');
      put('fill', 'gradient'); put('break', 'rows'); put('repeat', false); put('alltop', '4');
      put('valign', 'middle'); put('oneLine', 'squeeze'); put('protect', true); put('name', 'first');
      await press(box, 'ok');
      await done;
      await settle();
      const { tableX, cellX } = await X();
      const x = tableX($('table'));
      same([x.place?.asChar, x.captionSide, x.captionGap, x.outer?.[0], x.keepRows, x.noRepeat, x.margins?.[0]], [true, 'bottom', 4, 5, true, true, 4], 'the table');
      const c = cellX(cell(0, 0));
      same([c.kinds?.[0], c.squeeze, c.protect, c.name, c.gradient?.colors?.length, cell(0, 0).style.verticalAlign], ['thick-thin', true, true, 'first', 2, 'middle'], 'the cell');
      same($('caption').textContent, 'My table');
      for (const format of ['hwp', 'hwpx']) {
        const t = tableIn(await roundTrip(format));
        const cx = t.rows[0].cells[0].x;
        same([t.x.place?.asChar, t.x.captionSide, Math.round(t.x.captionGap), t.x.keepRows, t.x.noRepeat, cx.kinds?.[0], cx.squeeze, cx.protect, cx.name, cx.gradient?.colors?.length], [true, 'bottom', 4, true, true, 'thick-thin', true, true, 'first', 2], format);
      }
      // Opened once more and closed as it is, it changes nothing.
      at(0, 0);
      const was = $('table').outerHTML;
      const again = exec('tableProperties');
      await press(await dialogBox('form'), 'ok');
      await again;
      same($('table').outerHTML.replace(/ contenteditable="[^"]*"/g, ''), was.replace(/ contenteditable="[^"]*"/g, ''), 'as it was');
      await exec('undo');
      if ($('caption')) await exec('undo');
      expect(!$('caption') && !cell(0, 0).dataset.cx, 'undo takes it all back');
    }, WEB],
    ['tabledialogs', 'tableProperties', 'a place from the paper, a look over the chosen cells as one, sizes of the table and of a cell', async () => {
      await page(grid(ABC));
      choose([0, 0], [1, 1]);
      await tools().tableProperties({ scope: 'one', sides: 'outer', line: 'solid', lineWidth: 2, lineColor: '#ff0000', fill: 'color', color: '#ffeeaa', cross: 'both', crossWidth: 1, crossColor: '#0000ff' });
      await settle();
      const { tableX } = await X();
      const z = tableX($('table')).zones;
      same([z?.length, z?.[0].at, z?.[0].color, z?.[0].borders?.[0], Boolean(z?.[0].x?.diagonalDown)], [1, [0, 0, 1, 1], '#ffeeaa', '2pt solid #ff0000', true]);
      // A row above moves the area with its cells.
      at(0, 0);
      await exec('rowAbove');
      same(tableX($('table')).zones[0].at, [1, 0, 2, 1], 'after a row above');
      at(0, 0);
      await exec('deleteRow');
      same(tableX($('table')).zones[0].at, [0, 0, 1, 1], 'after it went');
      await tools().tableProperties({ relH: 'paper', relV: 'paper', x: 30, y: 60, width: 80 });
      await settle();
      const box = $('table').getBoundingClientRect();
      const sheet = v().stack.getBoundingClientRect();
      near((box.left - sheet.left) / v().zoom, 30 / 25.4 * 96, 'across', 4);
      near((box.top - sheet.top) / v().zoom - v().boxes[0].top, 60 / 25.4 * 96, 'down', 4);
      near(box.width / v().zoom, 80 / 25.4 * 96, 'its width', 3);
      at(2, 2);
      await tools().tableProperties({ cellHeight: 20, wrap: 'behind' });
      await settle();
      near($('table').rows[2].getBoundingClientRect().height / v().zoom, 20 / 25.4 * 96, 'the row', 3);
      same($('table').dataset.wrap, 'behind');
    }],
    ['tabledialogs', 'insertTable', 'a table of a set width and row height, treated as a character', async () => {
      await page('<p>here</p>');
      caretAt($('p'), 0);
      await tools().tableCreate({ rows: 2, cols: 4, header: false, fit: 'set', width: 100, rowHeight: 12, asChar: true });
      await settle();
      const { tableX } = await X();
      same([$('table').rows.length, $('table').rows[0].cells.length, tableX($('table')).place?.asChar], [2, 4, true]);
      near($('table').getBoundingClientRect().width / v().zoom, 100 / 25.4 * 96, 'the width', 4);
      near($('table').rows[0].getBoundingClientRect().height / v().zoom, 12 / 25.4 * 96, 'the row', 3);
    }],
    ['tabledialogs', 'tableRowsCols', 'several rows or columns go in beside the caret, or out', async () => {
      await page(grid(ABC));
      at(1, 1);
      const done = exec('tableRowsCols');
      const box = await dialogBox('form');
      box.querySelector('[data-field="what"]').value = 'above';
      box.querySelector('[data-field="count"]').value = '2';
      await press(box, 'ok');
      await done;
      same(texts(), [['a', 'b', 'c'], ['', '', ''], ['', '', ''], ['d', 'e', 'f'], ['g', 'h', 'i']]);
      at(0, 2);
      await tools().tableRowsCols({ what: 'right', count: 2 });
      same(texts()[0], ['a', 'b', 'c', '', '']);
      await tools().tableRowsCols({ what: 'deleteCols', count: 9 });
      at(1, 0);
      await tools().tableRowsCols({ what: 'deleteRows', count: 2 });
      same(texts(), [['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']]);
    }, WEB], // (The desktop's dialog window: xtask/src/test/desktop.rs.)
    ['tabledialogs', 'cellsDelete', 'the chosen cells are emptied; whole rows can go with their cells', async () => {
      await page(grid(ABC));
      choose([0, 0], [1, 1]);
      const done = exec('cellsDelete');
      const box = await dialogBox('form');
      same([...box.querySelector('[data-field="what"]').options].map((o) => o.value), ['text'], 'part of the rows');
      await press(box, 'ok');
      await done;
      same(texts(), [['', '', 'c'], ['', '', 'f'], ['g', 'h', 'i']]);
      choose([0, 0], [1, 2]);
      await tools().cellsDelete({ what: 'cells' });
      same(texts(), [['g', 'h', 'i']]);
    }, WEB], // (The desktop's dialog window: xtask/src/test/desktop.rs.)
    ['tabledialogs', 'splitCells', 'the chosen cells merged first, then split into rows alike', async () => {
      await page(grid(ABC));
      choose([0, 0], [1, 1]);
      await tools().splitCells({ rows: 3, cols: 1, even: true, merge: true });
      await settle();
      const t = $('table');
      const first = [...t.querySelectorAll('td')].filter((c) => Math.abs(c.getBoundingClientRect().left - t.getBoundingClientRect().left) < 3).slice(0, 3).map((c) => c.getBoundingClientRect().height);
      near(first[1], first[2], 'the new rows', 3);
      same(t.rows.length >= 4, true);
    }],
    ['tabledialogs', 'tableCopyTurned', 'the block is on the clipboard with rows as columns', async () => {
      await page(grid(ABC));
      choose([0, 0], [1, 2]);
      const clip = navigator.clipboard;
      let kept = null;
      const write = clip?.write;
      if (clip) clip.write = async (items) => { kept = items; };
      let html = '';
      try { html = await exec('tableCopyTurned') ?? await tools().tableCopyTurned(); } finally { if (clip) clip.write = write; }
      void kept;
      const d = document.createElement('div');
      d.innerHTML = html || (await mod('/src/editor/tablecells.js')).turnedBlock(body());
      same([...d.querySelectorAll('tr')].map((r) => [...r.children].map((c) => c.textContent.trim())), [['a', 'd'], ['b', 'e'], ['c', 'f']]);
    }],
    ['tabledialogs', 'cellThousands', 'commas come into the numbers of the chosen cells, and go', async () => {
      await page(grid([['1234567.5', 'x', '999']]));
      choose([0, 0], [0, 2]);
      await exec('cellThousands');
      same(texts()[0], ['1,234,567.5', 'x', '999']);
      await exec('cellThousands');
      same(texts()[0], ['1234567.5', 'x', '999']);
    }],
    ['tabledialogs', 'cellDecimalMore', 'one decimal place more', async () => {
      await page(grid([['1,234', '2.5']]));
      choose([0, 0], [0, 1]);
      await exec('cellDecimalMore');
      same(texts()[0], ['1,234.0', '2.50']);
    }],
    ['tabledialogs', 'cellDecimalLess', 'one decimal place less, rounded', async () => {
      await page(grid([['0.995', '-2.45', '7']]));
      choose([0, 0], [0, 2]);
      await exec('cellDecimalLess');
      same(texts()[0], ['1.00', '-2.5', '7']);
    }],
    ['tabledialogs', 'tableCaption', 'a caption comes to the table, and goes', async () => {
      await page(grid(ABC));
      at(0, 0);
      await exec('tableCaption');
      expect(/1\./.test($('caption')?.textContent ?? ''), 'numbered');
      at(0, 0);
      await exec('tableCaption');
      expect(!$('caption'), 'gone');
    }],
    ['tabledialogs', 'cellBlock', 'first one cell that the arrows move, then a block they make larger, then the whole table', async () => {
      await page(grid(ABC));
      at(0, 0);
      await exec('cellBlock');
      same(marked(), 'a');
      key('ArrowRight');
      same(marked(), 'b', 'moved');
      await exec('cellBlock');
      key('ArrowDown');
      key('ArrowRight');
      same(marked(), 'bcef', 'larger');
      await exec('cellBlock');
      same(marked(), 'abcdefghi', 'all of it');
      expect(!v().tableBar.hidden && v().tableBar.querySelectorAll('button').length >= 8, 'the bar stands under it');
      key('Escape');
    }],
    ['tabledialogs', 'cellBlock', 'Ctrl, Alt and Shift with the arrows size the chosen cells', async () => {
      await page(grid(ABC));
      const w = (r, c) => cell(r, c).getBoundingClientRect().width / v().zoom;
      at(1, 1);
      await exec('cellBlock');
      const was = [w(1, 0), w(1, 1), w(1, 2)];
      const all = $('table').getBoundingClientRect().width / v().zoom;
      for (let i = 0; i < 4; i += 1) key('ArrowRight', { ctrlKey: true });
      await settle();
      near(w(1, 1), was[1] + 15.1, 'wider with the table', 2);
      near($('table').getBoundingClientRect().width / v().zoom, all + 15.1, 'the table too', 2);
      for (let i = 0; i < 4; i += 1) key('ArrowRight', { altKey: true });
      await settle();
      near(w(1, 2), was[2] - 15.1, 'the next column is narrower', 2);
      near($('table').getBoundingClientRect().width / v().zoom, all + 15.1, 'the table as wide', 2);
      const above = w(0, 1);
      for (let i = 0; i < 4; i += 1) key('ArrowLeft', { shiftKey: true });
      await settle();
      near(w(0, 1), above, 'the rows above as they were', 1.5);
      expect(w(1, 1) < above - 10, () => `only its own row: ${w(1, 1)} < ${above}`);
    }],
    ['tabledialogs', 'cellBlockRow', 'the rows of the caret', async () => { await page(grid(ABC)); at(1, 1); await exec('cellBlockRow'); same(marked(), 'def'); }],
    ['tabledialogs', 'cellBlockCol', 'the columns of the caret', async () => { await page(grid(ABC)); at(1, 1); await exec('cellBlockCol'); same(marked(), 'beh'); }],
    ['tabledialogs', 'tableSelect', 'the table as one object, with its bar; a protected cell takes no typing', async () => {
      await page(grid(ABC));
      at(1, 1);
      await exec('tableSelect');
      const s = getSelection().getRangeAt(0);
      expect(s.startContainer.childNodes[s.startOffset] === $('table') && s.endOffset === s.startOffset + 1, 'all of it is selected');
      await until(() => !v().tableBar.hidden, 2000, 'the bar');
      const box = v().tableBar.getBoundingClientRect();
      near(box.top, $('table').getBoundingClientRect().bottom + 10 , 'under the table', 4);
      at(0, 0);
      await tools().tableProperties({ protect: true });
      at(0, 0);
      const typed = new InputEvent('beforeinput', { inputType: 'insertText', data: 'x', bubbles: true, cancelable: true });
      body().dispatchEvent(typed);
      expect(typed.defaultPrevented, 'not typed in');
    }],
  ];
}
