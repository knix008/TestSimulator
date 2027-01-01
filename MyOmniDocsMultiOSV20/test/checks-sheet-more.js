// The spreadsheet's later commands (src/sheet/more.js, rules.js, editing.js, richedit.js): their checks (loaded by
// test/checks.js, which passes its helpers). Each check: [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, sleep, expect, until, settle, exec, officeExec, dialogBox, press, fakeOpen, closeOffice, WEB } = h;

  const ed = () => app().activeEditor('sheet');
  const core = async (method, args) => (await h.mod('/src/platform/native.js')).core(method, args);
  const rg = (ref) => {
    const [a, b = a] = ref.split(':');
    const one = (s) => { const m = /^([A-Z]+)(\d+)$/.exec(s); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return { r: Number(m[2]) - 1, c: c - 1 }; };
    const p = one(a); const q = one(b);
    return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
  };
  const name = (g) => { const one = (r, c) => `${String.fromCharCode(65 + c)}${r + 1}`; return g.r1 === g.r2 && g.c1 === g.c2 ? one(g.r1, g.c1) : `${one(g.r1, g.c1)}:${one(g.r2, g.c2)}`; };
  const cell = (ref) => { const { r1, c1 } = rg(ref); return ed().cell(r1, c1); };
  const d = (ref) => cell(ref)?.d ?? '';
  const st = (ref) => ed().style(cell(ref));
  const picked = () => ed().sel.ranges.map(name).join(',');
  const pick = (ref) => { const e = ed(); const r = rg(ref); e.select(r.r1, r.c1); if (r.r2 > r.r1 || r.c2 > r.c1) { e.sel.ranges = [r]; e.draw(); } return e; };
  const put = (at, rows) => { const { r1, c1 } = rg(at); return ed().apply('test', [{ op: 'setMany', sheet: ed().sheetIndex, r: r1, c: c1, rows }]); };
  const DATA = [['Name', 'Qty', 'Price'], ['Apple', '3', '1.5'], ['Banana', '5', '0.5'], ['Cherry', '2', '4']];
  async function fresh(rows = DATA) {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => ed(), 6000, 'the sheet editor');
    if (rows) await put('A1', rows);
    e.select(0, 0);
    await settle();
    return e;
  }
  /** The workbook written to a file of `format` and read back. */
  async function reread(format) {
    const file = await core('sheet.save', { id: ed().id, format });
    const book = await core('sheet.open', { name: `x.${format}`, data: file });
    await core('sheet.close', { id: book.id });
    return book;
  }
  async function withDialog(id, answer, button = 'ok') {
    const done = typeof id === 'function' ? id() : exec(id);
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
    el.dispatchEvent(new Event(el.tagName === 'SELECT' || ['checkbox', 'color'].includes(el.type) ? 'change' : 'input', { bubbles: true }));
  };
  const form = (id, values) => officeExec(id, { values });
  const menu = () => until(() => document.querySelector('.popup-menu'), 3000, 'a menu');
  const closeMenu = async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await settle(); };
  const key = (k, more = {}) => ed().input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more }));
  const typeIn = (text) => { const e = ed(); e.beginEdit('edit', text); e.input.focus(); return e; };
  /** Presses at `from`, moves over `to`, lets go (viewport pixels of the grid). */
  async function drag(from, to, more = {}) {
    const e = ed();
    const box = e.scroller.getBoundingClientRect();
    const ev = (type, p) => new PointerEvent(type, { bubbles: true, cancelable: true, clientX: box.left + p.x, clientY: box.top + p.y, button: more.button ?? 0, buttons: 1, pointerId: 1, ...more });
    e.scroller.dispatchEvent(ev('pointerdown', from));
    dispatchEvent(ev('pointermove', { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }));
    dispatchEvent(ev('pointermove', to));
    dispatchEvent(ev('pointerup', to));
    await settle();
    await sleep(150);
  }
  const handle = (ref) => { const b = ed().boxOf(rg(ref)); return { x: b.x + b.w - 1, y: b.y + b.h - 1 }; };
  const middle = (ref) => { const b = ed().boxOf(rg(ref)); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; };

  return [
    // ───────────────────────── a text being typed
    ['sheet text', 'sh.superscript', 'the selected part of a typed text gets a look of its own, kept in .xlsx, .xls and .ods', async () => {
      const e = await fresh([['E=mc2 ok']]);
      pick('A1');
      e.beginEdit('edit');
      e.input.focus(); e.input.setSelectionRange(4, 5);
      await exec('sh.superscript');
      e.input.setSelectionRange(6, 8);
      await exec('sh.bold');
      expect(!document.querySelector('.sheet-rich-view').hidden && e.mode !== 'ready', 'the looks are not shown while typing');
      await e.commitEdit(1, 0);
      const runs = () => (cell('A1').rich ?? []).map((x) => `${x.at}${x.vert ?? ''}${x.bold ? 'b' : ''}`).join();
      expect(runs() === '4super,5,6b' && d('A1') === 'E=mc2 ok' && !st('A1').bold, () => JSON.stringify(cell('A1')));
      for (const f of ['xlsx', 'xls', 'ods']) { const c = (await reread(f)).sheets[0].cells[0]; expect(c.rich?.some((x) => x.vert === 'super') && c.rich.some((x) => x.bold), () => `${f}: ${JSON.stringify(c)}`); }
    }, WEB],
    ['sheet text', 'sh.subscript', 'a whole cell becomes subscript and back', async () => {
      await fresh([['H2O']]);
      pick('A1');
      await exec('sh.subscript');
      await until(() => st('A1').vert === 'sub', 3000, 'the subscript');
      await exec('sh.subscript');
      await until(() => !st('A1').vert, 3000, 'the plain text');
    }, WEB],
    ['sheet text', 'sh.absoluteRef', 'the context menu of a formula has a strip with the reference switch, in the cell and in the formula bar', async () => {
      const e = await fresh();
      pick('E1');
      for (const field of [e.input, e.bar]) {
        typeIn('=B2*2');
        field.focus(); field.setSelectionRange(1, 3);
        const r = field.getBoundingClientRect();
        field.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 8, button: 2 }));
        const box = await menu();
        const strip = box.querySelector('.menu-tools');
        expect(strip && box.firstElementChild === strip && strip.children.length >= 5, () => `no strip: ${box.textContent}`);
        const tops = new Set([...strip.children].map((b) => Math.round(b.getBoundingClientRect().top)));
        expect(tops.size <= 2, () => `${tops.size} rows`);
        [...strip.children].find((b) => /절대|absolute/i.test(b.getAttribute('aria-label')))?.click();
        await until(() => e.input.value === '=$B$2*2' && e.bar.value === '=$B$2*2', 3000, `the switched reference (${e.input.value})`);
        e.cancelEdit();
        await settle();
      }
    }, WEB],
    ['sheet text', 'sh.evaluatePart', 'the selected part of a formula becomes its value; a text in a cell has the text strip', async () => {
      const e = await fresh();
      pick('E1');
      typeIn('=SUM(B2:B4)+1');
      e.input.setSelectionRange(1, 11);
      await exec('sh.evaluatePart');
      await until(() => e.input.value === '=10+1', 3000, `the value (${e.input.value})`);
      e.cancelEdit();
      pick('A2');
      e.beginEdit('edit'); e.input.focus(); e.input.setSelectionRange(0, 3);
      const r = e.input.getBoundingClientRect();
      e.input.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5, button: 2 }));
      const box = await menu();
      const strip = box.querySelector('.menu-tools');
      const tops = new Set([...strip.children].map((b) => Math.round(b.getBoundingClientRect().top)));
      expect(strip.children.length >= 6 && tops.size === 1 && box.querySelectorAll('.menu-item:not(.menu-tool, .menu-combo)').length >= 3, () => `${strip.children.length} buttons in ${tops.size} rows`);
      // The size of the selected part: stepped with the menu open, the text still being typed.
      expect(box.querySelector('.menu-size-value').value === '11', () => `shown ${box.querySelector('.menu-size-value').value}`);
      box.querySelectorAll('.menu-step')[1].click();
      await until(() => e.rich.looks?.[0]?.size === 12 && !e.rich.looks?.[4]?.size, 3000, () => `12 for the part: ${JSON.stringify(e.rich.looks)}`);
      expect(e.mode !== 'ready' && box.isConnected, 'the editing or the menu ended');
      [...strip.children].find((b) => /^(굵게|Bold)/.test(b.getAttribute('aria-label'))).click();
      await until(() => e.rich.looks?.[0]?.bold, 3000, 'the bold part');
      expect(e.mode !== 'ready' && e.input.value === 'Apple', () => `${e.mode} ${e.input.value}`);
      await e.commitEdit(1, 0);
      expect(cell('A2').rich?.[0]?.bold && cell('A2').rich[1]?.at === 3, () => JSON.stringify(cell('A2')));
    }, WEB],

    ['sheet text', 'sh.functionArgs', 'the arguments of the function at the caret in a form, with values and more fields as they fill', async () => {
      const e = await fresh();
      pick('E1');
      typeIn('=1+SUM(B2:B3,IF(B2>2,"a,b",9))*2');
      e.input.setSelectionRange(8, 8);
      await withDialog('sh.functionArgs', async (box) => {
        const rows = () => [...box.querySelectorAll('[data-fa]')].filter((x) => x.tagName === 'INPUT');
        expect(rows().map((x) => x.value).join('|').startsWith('B2:B3|IF(B2>2,"a,b",9)'), () => rows().map((x) => x.value).join('|'));
        setField(box, '[data-fa="1"]', 'B4');
        await until(() => box.querySelector('[data-fa="result"]').textContent === '= 10', 3000, 'the result');
        const n = rows().length;
        setField(box, `[data-fa="${n - 1}"]`, '1');
        expect(rows().length === n + 1, 'no room for another argument');
        setField(box, `[data-fa="${n - 1}"]`, '');
        const left = new Set(rows().map((x) => Math.round(x.getBoundingClientRect().left)));
        expect(left.size === 1, 'the fields are not in a column');
      });
      expect(e.input.value === '=1+SUM(B2:B3,B4)*2' && e.mode !== 'ready', e.input.value);
      await e.commitEdit(0, 0, { stay: true });
      expect(d('E1') === '21', d('E1'));
    }, WEB],

    // ───────────────────────── recorded changes
    ['sheet data', 'sh.trackChanges', 'typed cells and new rows are noted with who and when', async () => {
      const e = await fresh();
      await exec('sh.trackChanges');
      await until(() => app().commands['sh.trackChanges'].checked(), 3000, 'the recording');
      pick('B2'); typeIn('30'); await e.commitEdit(1, 0);
      await e.apply('rows', [{ op: 'insertRows', sheet: 0, at: 0, count: 1 }]);
      const l = () => e.book.sheets[0].bookMisc.changes.list;
      expect(l().length === 2 && l()[0].old === '3' && l()[0].new === '30' && l()[0].r === 2 && l()[0].time > 1e12 && l()[1].kind === 'insertRows', () => JSON.stringify(l()));
      for (const f of ['xlsx', 'xls', 'ods']) expect((await reread(f)).sheets[0].bookMisc.changes.list.length === 2, f);
    }, WEB],
    ['sheet data', 'sh.changeList', 'a change is accepted, another rejected', async () => {
      const e = await fresh();
      await exec('sh.trackChanges');
      pick('B2'); typeIn('30'); await e.commitEdit(1, 0);
      pick('B3'); typeIn('50'); await e.commitEdit(1, 0);
      const done = exec('sh.changeList');
      const box = await dialogBox();
      expect(box.querySelectorAll('.tc-row').length === 2, 'two changes');
      const lefts = new Set([...box.querySelectorAll('[data-tc^="reject:"]')].map((b) => Math.round(b.getBoundingClientRect().left)));
      expect(lefts.size === 1, 'the buttons are not in a column');
      box.querySelector('[data-tc="reject:1"]').click();
      await until(() => d('B2') === '3', 3000, 'the old value');
      (await until(() => box.querySelector('[data-tc="accept:2"]'), 3000, 'the other one')).click();
      await until(() => box.querySelectorAll('.tc-row').length === 0, 3000, 'the empty list');
      press(box, 'ok');
      await done;
      expect(d('B3') === '50', d('B3'));
    }, WEB],

    // ───────────────────────── names
    ['sheet names', 'sh.namesFrom', 'names from the labels around the block', async () => {
      const e = await fresh();
      pick('A1:C4');
      await form('sh.namesFrom', { top: true, left: true, bottom: false, right: false });
      const n = Object.fromEntries(e.book.names.map((x) => [x.name, x.ref]));
      expect(n.Qty?.endsWith('!$B$2:$B$4') && n.Banana?.endsWith('!$B$3:$C$3') && e.book.names.length === 5, () => JSON.stringify(n));
    }, WEB],
    ['sheet names', 'sh.pasteName', 'puts a name into the formula typed, and names complete it', async () => {
      const e = await fresh();
      await e.apply('name', [{ op: 'name', name: 'Quantity', ref: 'Sheet1!$B$2:$B$4'.replace('Sheet1', e.quotedSheet()) }]);
      pick('E1');
      typeIn('=SUM(');
      e.input.setSelectionRange(5, 5);
      await exec('sh.pasteName');
      (await menu()).querySelector('.menu-item').click();
      await until(() => e.input.value === '=SUM(Quantity', 3000, `the name (${e.input.value})`);
      e.input.value = '=SUM(quan'; e.input.setSelectionRange(9, 9);
      e.input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'n' }));
      expect(e.completion?.items[0]?.name === 'Quantity', () => JSON.stringify(e.completion?.items));
      e.acceptCompletion(0);
      await e.commitEdit(1, 0);
      expect(d('E1') === '10', () => JSON.stringify(cell('E1')));
    }, WEB],
    ['sheet names', 'sh.applyNames', 'references in formulas become names', async () => {
      const e = await fresh();
      await e.apply('name', [{ op: 'name', name: 'Amounts', ref: `${e.quotedSheet()}!$B$2:$B$4` }]);
      await put('E1', [['=SUM($B$2:$B$4)*C2']]);
      await exec('sh.applyNames');
      await until(() => cell('E1').i === '=SUM(Amounts)*C2', 3000, `the name (${cell('E1').i})`);
      expect(d('E1') === '15', d('E1'));
    }, WEB],

    // ───────────────────────── calculation
    ['sheet calc', 'sh.calcOptions', 'manual calculation waits for F9; iteration resolves a circle; both are kept in a file', async () => {
      const e = await fresh([['1', '=A1*2']]);
      await form('sh.calcOptions', { mode: 'manual', iterate: false, maxIter: 100, maxChange: 0.001, asShown: false });
      await put('A1', [['5']]);
      expect(d('B1') === '2' && e.stale, () => `B1 is ${d('B1')} stale ${e.stale}`);
      await exec('sh.calculate');
      await until(() => d('B1') === '10' && !e.stale, 3000, 'the new value');
      await form('sh.calcOptions', { mode: 'auto', iterate: true, maxIter: 50, maxChange: 0.0001, asShown: false });
      await put('D1', [['=D1/2+1']]);
      expect(Math.abs(cell('D1').v - 2) < 0.01, () => JSON.stringify(cell('D1')));
      for (const f of ['xlsx', 'ods', 'xls']) { const c = (await reread(f)).sheets[0].bookMisc?.calc; expect(c?.iterate && c.maxIter === 50, () => `${f}: ${JSON.stringify(c)}`); }
    }, WEB],
    ['sheet calc', 'sh.calculate', 'a formula that reads a web address asks first, then gets its answer', async () => {
      const e = await fresh([['=WEBSERVICE("https://example.com/rate")']]);
      globalThis.__miscWeb = '42.5';
      try {
        const box = await dialogBox();
        expect(box.textContent.includes('https://example.com/rate'), () => box.textContent);
        press(box, 'yes');
        await until(() => d('A1') === '42.5', 4000, `the answer (${d('A1')})`);
      } finally { delete globalThis.__miscWeb; }
      expect(e.webAllowed === true, 'the yes is not remembered');
    }, WEB],
    ['sheet calc', 'sh.toValues', 'formulas become the values they show', async () => {
      await fresh([['2', '=A1*3', '=SEQUENCE(2)']]);
      pick('A1:C2');
      await exec('sh.toValues');
      await until(() => !cell('B1').i.startsWith('='), 3000, 'the value');
      expect(d('B1') === '6' && d('C2') === '2' && cell('C1').i === '1', () => JSON.stringify([cell('B1'), cell('C1'), cell('C2')]));
    }, WEB],

    // ───────────────────────── choosing cells
    ['sheet select', 'sh.selectRegion', 'the block around the active cell', async () => { await fresh(); pick('B3'); await exec('sh.selectRegion'); await until(() => picked() === 'A1:C4', 3000, `the block (${picked()})`); }, WEB],
    ['sheet select', 'sh.selectVisible', 'leaves hidden rows out, and the copy of them too', async () => {
      const e = await fresh();
      await e.apply('hide', [{ op: 'hide', sheet: 0, rows: [2], hidden: true }]);
      pick('A1:C4');
      await exec('sh.selectVisible');
      await until(() => picked() === 'A1:C2,A4:C4', 3000, `the visible cells (${picked()})`);
      await e.copy();
      pick('E1');
      await e.pasteText(e.clip.text);
      expect(d('E2') === 'Apple' && d('E3') === 'Cherry' && d('E4') === '', () => [d('E1'), d('E2'), d('E3'), d('E4')].join());
    }, WEB],
    ['sheet select', 'sh.selectPrecedents', 'the cells a formula reads', async () => { await fresh(); await put('E1', [['=B2+C3']]); pick('E1'); await exec('sh.selectPrecedents'); await until(() => picked() === 'B2,C3', 3000, `the cells (${picked()})`); }, WEB],
    ['sheet select', 'sh.selectDependents', 'the formulas that read a cell', async () => { await fresh(); await put('E1', [['=B2+C3'], ['=B2']]); pick('B2'); await exec('sh.selectDependents'); await until(() => /^(E1:E2|E1,E2)$/.test(picked()), 3000, `the cells (${picked()})`); }, WEB],
    ['sheet select', 'sh.selectRowDiffs', 'cells unlike the first of their row', async () => { await fresh([['1', '1', '2'], ['3', '4', '3']]); pick('A1:C2'); await exec('sh.selectRowDiffs'); await until(() => picked() === 'C1,B2', 3000, `the cells (${picked()})`); }, WEB],
    ['sheet select', 'sh.selectColDiffs', 'cells unlike the first of their column', async () => { await fresh([['1', '1', '2'], ['3', '1', '3']]); pick('A1:C2'); await exec('sh.selectColDiffs'); await until(() => picked() === 'A2,C2', 3000, `the cells (${picked()})`); }, WEB],
    ['sheet select', 'sh.pickList', 'offers the texts of the column, and the items of a list from cells', async () => {
      const e = await fresh();
      pick('A5');
      await exec('sh.pickList');
      let box = await menu();
      expect([...box.querySelectorAll('.menu-label')].map((x) => x.textContent).join() === 'Apple,Banana,Cherry,Name', () => box.textContent);
      box.querySelectorAll('.menu-item')[1].click();
      await until(() => d('A5') === 'Banana', 3000, 'the text');
      await e.apply('validation', [{ op: 'validation', sheet: 0, index: null, rule: { range: rg('E1:E5'), type: 'list', values: ['=$A$2:$A$4'], list: [], allowBlank: true, prompt: '', error: '' } }]);
      pick('E2');
      await settle();
      expect(e.listButton, 'no list button beside the cell');
      await exec('sh.pickList');
      box = await menu();
      expect(box.querySelectorAll('.menu-item').length === 3, () => box.textContent);
      box.querySelectorAll('.menu-item')[2].click();
      await until(() => d('E2') === 'Cherry', 3000, 'the item');
    }, WEB],

    // ───────────────────────── filling, moving, pasting
    ['sheet fill', 'sh.fillUp', 'the last cell goes up', async () => { await fresh([[''], [''], ['7']]); pick('A1:A3'); await exec('sh.fillUp'); await until(() => d('A1') === '7' && d('A2') === '7', 3000, 'the copies'); }, WEB],
    ['sheet fill', 'sh.fillLeft', 'the last cell goes left', async () => { await fresh([['', '', '7']]); pick('A1:C1'); await exec('sh.fillLeft'); await until(() => d('A1') === '7' && d('B1') === '7', 3000, 'the copies'); }, WEB],
    ['sheet fill', 'sh.fillSheets', 'grouped sheets get the cells, and typing goes into all of them', async () => {
      const e = await fresh();
      await e.apply('addSheet', [{ op: 'addSheet', at: 1 }]);
      e.showSheet(0);
      const tabs = () => [...e.el.querySelectorAll('[data-sheet-tab]')];
      tabs()[1].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
      await settle();
      expect(e.group?.size === 2 && tabs().every((x) => x.classList.contains('grouped')), () => `the group: ${[...(e.group ?? [])]} sheet ${e.sheetIndex} of ${e.book.sheets.length}, ${tabs().map((x) => x.className)}`);
      e.showSheet(0, { group: e.group });
      pick('A1:C4');
      await form('sh.fillSheets', { what: 'all' });
      expect(e.book.sheets.length === 2 && e.cell(3, 2, 1)?.d === '4', () => JSON.stringify(e.cell(3, 2, 1)));
      pick('E1');
      typeIn('both');
      await e.commitEdit(1, 0);
      expect(e.cell(0, 4, 0)?.d === 'both' && e.cell(0, 4, 1)?.d === 'both', 'the text is not on both sheets');
      tabs()[0].click();
      await settle();
      tabs()[1].click();
      await settle();
    }, WEB],
    ['sheet fill', 'sh.fillJustify', 'a long text is spread over the rows', async () => {
      const e = await fresh([['one two three four five six seven eight nine ten eleven twelve']]);
      pick('A1:B8');
      await exec('sh.fillJustify');
      await until(() => d('A2'), 3000, 'the second line');
      expect(d('A1').startsWith('one two') && Array.from({ length: 8 }, (_, i) => e.cell(i, 0)?.d ?? '').join(' ').trim() === 'one two three four five six seven eight nine ten eleven twelve', () => `${d('A1')} / ${d('A2')}`);
    }, WEB],
    ['sheet fill', 'sh.fillDown', 'dragging the handle fills a series, and the button after it does it another way', async () => {
      const e = await fresh([['1'], ['2']]);
      pick('A1:A2');
      await settle();
      await drag(handle('A1:A2'), middle('A5'));
      await until(() => d('A5') === '5', 3000, `the series (${d('A5')})`);
      const smart = e.body.querySelector('.sheet-smart');
      expect(smart, 'no button after the fill');
      smart.click();
      const box = await menu();
      [...box.querySelectorAll('.menu-item')][1].click();
      await until(() => d('A5') === '1', 3000, `the copies (${d('A5')})`);
      await e.undo();
      expect(d('A5') === '' && d('A2') === '2', () => `after undo: ${d('A5')}`);
    }, WEB],
    ['sheet fill', 'sh.insertCopied', 'makes room for copied cells; dragging the edge moves a block', async () => {
      const e = await fresh();
      pick('A2:C2');
      await e.copy();
      pick('A4');
      await form('sh.insertCopied', { shift: 'down' });
      await until(() => d('A5') === 'Cherry', 3000, 'the room');
      expect(d('A4') === 'Apple' && d('C4') === '1.5', () => d('A4'));
      pick('A1:C1');
      await settle();
      const b = e.boxOf(rg('A1:C1'));
      await drag({ x: b.x + 20, y: b.y + b.h }, { x: e.boxOf(rg('E7:E7')).x + 20, y: e.boxOf(rg('E7:E7')).y + 5 });
      await until(() => d('E7') === 'Name' && !d('A1'), 3000, `the moved block (${d('E7')})`);
      expect(picked() === 'E7:G7', picked);
    }, WEB],
    ['sheet fill', 'sh.pasteValues', 'pastes what the cells show, not the formulas', async () => {
      const e = await fresh([['2', '=A1*3']]);
      const text = await core('sheet.text', { id: e.id, sheet: 0, range: rg('B1') });
      pick('B1');
      await e.copy();
      const old = app().settings;
      void old;
      pick('D1');
      await e.pasteText(text, '', 'values', false);
      expect(d('D1') === '6' && cell('D1').i === '6', () => JSON.stringify(cell('D1')));
      expect(app().commands['sh.pasteValues'].enabled(), 'the command is off');
    }, WEB],
    ['sheet fill', 'sh.pasteSpecial', 'adds the copied numbers to those there, and links', async () => {
      const e = await fresh([['1', '2'], ['10', '20']]);
      pick('A1:B1');
      await e.copy();
      pick('A2');
      await withDialog('sh.pasteSpecial', (box) => { setField(box, '[data-ps="what"]', 'values'); setField(box, '[data-ps="math"]', 'add'); });
      await until(() => d('A2') === '11' && d('B2') === '22', 3000, `the sums (${d('A2')})`);
      pick('D1');
      const done = exec('sh.pasteSpecial');
      press(await dialogBox(), 'link');
      await done;
      await until(() => cell('D1')?.i === '=A1', 3000, `the link (${cell('D1')?.i})`);
    }, WEB],

    // ───────────────────────── what is shown
    ['sheet view', 'sh.headings', 'the headings go and come back; kept in all three formats', async () => {
      const e = await fresh();
      expect(e.hw > 20 && e.hh > 10, 'no headings');
      await exec('sh.headings');
      await until(() => e.hw === 0 && e.hh === 0, 3000, 'the grid without headings');
      for (const f of ['xlsx', 'xls', 'ods']) { const b = await reread(f); expect(b.sheets[0].view?.headings === false, () => `${f}: ${JSON.stringify(b.sheets[0].view)}`); }
      await exec('sh.headings');
      await until(() => e.hw > 20, 3000, 'the headings');
    }, WEB],
    ['sheet view', 'sh.zeros', 'zeros are hidden', async () => { const e = await fresh([['0']]); await exec('sh.zeros'); await until(() => e.sheet.view?.zeros === false, 3000, 'the setting'); expect(d('A1') === '0', d('A1')); await exec('sh.zeros'); await until(() => e.sheet.view?.zeros !== false, 3000, 'zeros again'); }, WEB],
    ['sheet view', 'sh.r1c1', 'references are shown and typed as R1C1', async () => {
      const e = await fresh();
      await put('E2', [['=B2*C2']]);
      await exec('sh.r1c1');
      pick('E2');
      await until(() => e.bar.value === '=RC[-3]*RC[-2]', 3000, `the formula (${e.bar.value})`);
      expect(e.nameBox.value === 'R2C5', e.nameBox.value);
      pick('E3');
      typeIn('=RC[-3]*R2C3');
      await e.commitEdit(1, 0);
      expect(cell('E3').i === '=B3*$C$2' && d('E3') === '7.5', () => JSON.stringify(cell('E3')));
      await exec('sh.r1c1');
    }, WEB],
    ['sheet view', 'sh.formulaBar', 'the formula bar can be hidden', async () => { const e = await fresh(); const bar = e.el.querySelector('.sheet-formula'); await exec('sh.formulaBar'); expect(getComputedStyle(bar).display === 'none', 'still there'); await exec('sh.formulaBar'); expect(getComputedStyle(bar).display !== 'none', 'gone'); }, WEB],
    ['sheet view', 'sh.namedViews', 'a saved view brings hidden rows back as they were', async () => {
      const e = await fresh();
      await e.apply('hide', [{ op: 'hide', sheet: 0, rows: [2], hidden: true }]);
      const done = exec('sh.namedViews');
      (await dialogBox()).querySelector('[data-vw="add"]').click();
      const box = await until(() => document.querySelector('.dialog [data-field="name"]')?.closest('.dialog'), 3000, 'the name');
      setField(box, '[data-field="name"]', 'Short');
      press(box, 'ok');
      await done;
      await e.apply('unhide', [{ op: 'hide', sheet: 0, rows: [2], hidden: false }]);
      const again = exec('sh.namedViews');
      (await dialogBox()).querySelector('[data-vw="show:0"]').click();
      await again;
      await until(() => e.sheet.hiddenRows?.includes(2), 3000, 'the hidden row');
    }, WEB],
    ['sheet view', 'sh.zoomSelection', 'the selection fills the window', async () => { const e = await fresh(); pick('A1:B3'); await exec('sh.zoomSelection'); expect(e.zoom > 1.5, () => `zoom ${e.zoom}`); e.setZoom(1); }, WEB],
    ['sheet view', 'sh.background', 'a picture behind the cells, kept in .xlsx', async () => {
      const e = await fresh();
      const c = document.createElement('canvas'); c.width = c.height = 8; c.getContext('2d').fillRect(0, 0, 4, 4);
      const src = c.toDataURL();
      expect(app().commands['sh.background'].enabled() && !app().commands['sh.background'].checked(), 'the command is off');
      await e.apply('view', [{ op: 'view', sheet: 0, background: src }]);
      await until(() => e.backdrop?.img.complete, 3000, 'the picture');
      expect((await reread('xlsx')).sheets[0].view?.background?.startsWith('data:image/png'), 'it is not in the file');
      await exec('sh.background');
      await until(() => !e.sheet.view?.background, 3000, 'the picture gone');
    }, WEB],
    ['sheet view', 'sh.defaultSize', 'all columns and rows without a size of their own', async () => { const e = await fresh(); await form('sh.defaultSize', { colWidth: 100, rowHeight: 30 }); await until(() => e.sheet.defaultColWidth === 100 && e.geo.x(1) === 100 && e.geo.y(1) === 30, 3000, 'the size'); }, WEB],
    ['sheet view', 'sh.statistics', 'counts cells and formulas', async () => { await fresh(); await put('E1', [['=1+1']]); await withDialog('sh.statistics', (box) => { const n = (k) => box.querySelector(`[data-stat="${k}"] td`).textContent; expect(n('cells') === '13' && n('formulas') === '1', () => `${n('cells')} ${n('formulas')}`); }); }, WEB],

    // ───────────────────────── protection, outline, links, data
    ['sheet data', 'sh.openRanges', 'a range with a password stays open on the protected sheet', async () => {
      const e = await fresh();
      pick('B2:B4');
      const done = exec('sh.openRanges');
      (await dialogBox()).querySelector('[data-or="new"]').click();
      let box = await until(() => document.querySelector('.dialog [data-field="ranges"]')?.closest('.dialog'), 3000, 'the range form');
      setField(box, '[data-field="name"]', 'Numbers'); setField(box, '[data-field="password"]', 'pw');
      press(box, 'ok');
      box = await until(() => document.querySelector('.dialog [data-or="edit:0"]')?.closest('.dialog'), 3000, 'the list');
      press(box, 'ok');
      await done;
      await e.apply('protectSheet', [{ op: 'protectSheet', sheet: 0, password: '', allow: {} }]);
      pick('A1');
      expect(e.beginEdit('edit') === false, 'a locked cell can be edited');
      pick('B2');
      e.beginEdit('edit');
      box = await until(() => document.querySelector('.dialog [data-field="password"]')?.closest('.dialog'), 3000, 'the password');
      setField(box, '[data-field="password"]', 'pw');
      press(box, 'ok');
      await until(() => e.mode === 'edit', 3000, 'the edit');
      e.input.value = '9';
      await e.commitEdit(1, 0);
      expect(d('B2') === '9', d('B2'));
    }, WEB],
    ['sheet data', 'sh.autoOutline', 'rows that a formula sums up are grouped', async () => { const e = await fresh([['1'], ['2'], ['=SUM(A1:A2)']]); await exec('sh.autoOutline'); await until(() => Number(e.sheet.rowLevels?.[0]) === 1 && Number(e.sheet.rowLevels?.[1]) === 1, 3000, 'the group'); }, WEB],
    ['sheet data', 'sh.bookLinks', 'lists the linked workbooks, updates and breaks them', async () => {
      const other = await core('sheet.new', { lang: 'en' });
      await core('sheet.apply', { id: other.id, ops: [{ op: 'set', sheet: 0, r: 0, c: 0, input: '77' }], now: Date.now(), tz: 0 });
      const file = await core('sheet.save', { id: other.id, format: 'xlsx' });
      const sheetName = other.sheets[0].name;
      await core('sheet.close', { id: other.id });
      const e = await fresh([[`='[source.xlsx]${sheetName}'!A1+1`]]);
      fakeOpen([new File([(await h.mod('/src/platform/native.js')).fromBase64(file)], 'source.xlsx')]);
      {
        const done = exec('sh.bookLinks');
        let box = await dialogBox();
        expect(box.textContent.includes('source.xlsx'), () => box.textContent);
        box.querySelector('[data-lk="update:0"]').click();
        await until(() => d('A1') === '78', 5000, `the value (${d('A1')})`);
        box = await until(() => document.querySelector('.dialog [data-lk="break:0"]')?.closest('.dialog'), 3000, 'the list again');
        box.querySelector('[data-lk="break:0"]').click();
        box = await until(() => document.querySelector('.dialog .confirm-message')?.closest('.dialog'), 3000, 'the question');
        press(box, 'yes');
        await until(() => !String(cell('A1').i ?? '').includes('['), 3000, 'the broken link');
        box = await until(() => document.querySelector('.dialog .names-list')?.closest('.dialog'), 3000, 'the empty list');
        press(box, 'ok');
        await done;
      }
      void e;
    }, WEB],
    ['sheet data', 'sh.dataForm', 'walks the records, changes one, adds one and finds one', async () => {
      const e = await fresh();
      await put('D1', [['Sum'], ['=B2*C2'], ['=B3*C3'], ['=B4*C4']]);
      pick('A2');
      await withDialog('sh.dataForm', async (box) => {
        const f = (c) => box.querySelector(`[data-df-col="${c}"]`);
        const go = async (id) => { box.querySelector(`[data-df="${id}"]`).click(); await settle(); await sleep(120); };
        expect(f(0).value === 'Apple' && f(3).readOnly, () => f(0).value);
        f(1).value = '4';
        await go('next');
        expect(d('B2') === '4' && f(0).value === 'Banana', () => `${d('B2')} ${f(0).value}`);
        await go('new');
        f(0).value = 'Date'; f(1).value = '6'; f(2).value = '2';
        await go('prev');
        expect(d('A5') === 'Date' && d('D5') === '12', () => `${d('A5')} ${d('D5')}`);
        await go('find');
        f(1).value = '>5';
        await go('find');
        expect(f(0).value === 'Date', () => f(0).value);
      });
      void e;
    }, WEB],
    ['sheet data', 'sh.forecast', 'a new sheet with the forecast, its limits and a chart', async () => {
      const rows = [['Month', 'Sales']];
      for (let i = 0; i < 12; i += 1) rows.push([`2025-${String(i + 1).padStart(2, '0')}-01`, String(100 + i * 10 + [0, 3, -2, 4, 1, -3, 2, 0, -4, 3, 1, -1][i])]);
      const e = await fresh(rows);
      pick('A2');
      await form('sh.forecast', { steps: 3, level: 95, season: 1, chart: 'line' });
      await until(() => e.sheetIndex === 1 && e.sheet.charts?.length === 1, 4000, 'the forecast sheet');
      expect(d('A14') === '2026-01-01' && Math.abs(cell('C14').v - 220) < 5 && cell('D14').v < cell('C14').v && cell('E14').v > cell('C14').v, () => JSON.stringify([cell('A14'), cell('C14'), cell('D14')]));
    }, WEB],
    ['sheet data', 'sh.compareSheets', 'lists the cells that differ', async () => {
      const e = await fresh();
      await e.apply('copySheet', [{ op: 'copySheet', sheet: 0, at: 1 }]);
      await e.apply('test', [{ op: 'set', sheet: 1, r: 2, c: 1, input: '50' }]);
      e.showSheet(0);
      await form('sh.compareSheets', { with: '1', what: 'values', how: 'list' });
      await until(() => e.book.sheets.length === 3 && d('A2') === 'B3', 4000, 'the list');
      expect(d('B2') === '5' && d('C2') === '50' && d('A3') === '', () => `${d('B2')} ${d('C2')}`);
    }, WEB],
    ['sheet data', 'sh.textToColumns', 'cuts at fixed positions and gives each column its format', async () => {
      await fresh([['AB 001 2025'], ['CD 002 2026']]);
      pick('A1:A2');
      await withDialog('sh.textToColumns', async (box) => {
        setField(box, '[data-tc="how"]', 'width');
        await until(() => box.querySelector('[data-tc-type="2"]'), 3000, 'three columns');
        setField(box, '[data-tc-type="1"]', 'text');
      });
      await until(() => d('C2') === '2026', 3000, 'the columns');
      expect(d('A1') === 'AB' && d('B1') === '001' && cell('C1').k === 'n', () => `${d('A1')} ${d('B1')} ${cell('C1').k}`);
    }, WEB],

    // ───────────────────────── rules, filters, sorting
    ['sheet rules', 'sh.cfNew', 'icon sets with own limits and no values, a formula, text that does not contain', async () => {
      const e = await fresh([['1'], ['50'], ['99']]);
      pick('A1:A3');
      await withDialog('sh.cfNew', (box) => {
        setField(box, '[data-rk="kind"]', 'iconSet');
        setField(box, '[data-rk="iconSet"]', '3Flags');
        setField(box, '[data-rk="pt2"]', 'num'); setField(box, '[data-rk="pv2"]', '90');
        setField(box, '[data-rk="only"]', true);
      });
      await until(() => cell('A3')?.icon, 3000, 'the icons');
      expect(cell('A3').icon[1] === 2 && cell('A1').icon[1] === 0 && cell('A2').icon[1] === 1 && cell('A1').cfHide, () => JSON.stringify([cell('A1'), cell('A2'), cell('A3')]));
      await withDialog('sh.cfNew', (box) => { setField(box, '[data-rk="kind"]', 'expression'); setField(box, '[data-rk="v1"]', '=A1>40'); setField(box, '[data-rk="fill"]', '#00ff00'); });
      await until(() => e.sheet.conditional.length === 2 && cell('A2').cf !== undefined, 3000, 'the formula rule');
      expect(cell('A1').cf === undefined && e.book.styles[cell('A2').cf].fill === '#00ff00', () => JSON.stringify(cell('A1')));
      for (const f of ['xlsx', 'ods', 'xls']) { const c = (await reread(f)).sheets[0].conditional; expect(c?.length === 2 && c.some((x) => x.iconSet === '3Flags' && x.only), () => `${f}: ${JSON.stringify(c)}`); }
    }, WEB],
    ['sheet rules', 'sh.cfManage', 'orders, edits and deletes rules', async () => {
      const e = await fresh([['1'], ['5']]);
      const rule = (v, fill) => ({ op: 'conditional', sheet: 0, index: null, rule: { range: rg('A1:A2'), type: 'cellIs', op: 'greater', values: [v], style: { fill } } });
      await e.apply('conditional', [rule('0', '#ff0000'), rule('3', '#0000ff')]);
      const fill = (ref) => e.book.styles[[].concat(cell(ref).cf ?? [])[0]]?.fill;
      expect(fill('A2') === '#ff0000', fill('A2'));
      const done = exec('sh.cfManage');
      (await dialogBox()).querySelector('[data-rm="down:0"]').click();
      await until(() => fill('A2') === '#0000ff', 3000, 'the other rule first');
      let box = await until(() => document.querySelector('.dialog [data-rm="delete:1"]')?.closest('.dialog'), 3000, 'the list again');
      const acts = [...box.querySelectorAll('.rule-row')].map((r) => Math.round(r.querySelector('.rule-acts').getBoundingClientRect().left));
      expect(new Set(acts).size === 1, () => `the buttons are not in columns: ${acts}`);
      box.querySelector('[data-rm="delete:1"]').click();
      await until(() => e.sheet.conditional.length === 1, 3000, 'one rule');
      box = await until(() => document.querySelector('.dialog .rule-list')?.closest('.dialog'), 3000, 'the list');
      press(box, 'ok');
      await done;
    }, WEB],
    ['sheet rules', 'sh.circleInvalid', 'rings around values that break their rule; a warning can be overruled', async () => {
      const e = await fresh([['5'], ['50']]);
      await e.apply('validation', [{ op: 'validation', sheet: 0, index: null, rule: { range: rg('A1:A5'), type: 'whole', op: 'between', values: ['1', '10'], list: [], allowBlank: true, prompt: 'One to ten', promptTitle: 'Hint', error: 'Too big', errorStyle: 'warning' } }]);
      await exec('sh.circleInvalid');
      expect(e.invalid?.length === 1 && e.invalid[0].r === 1, () => JSON.stringify(e.invalid));
      await exec('sh.circleInvalid');
      expect(!e.invalid, 'the rings stay');
      pick('A3');
      await settle();
      expect(!e.tip.hidden && e.tip.textContent.includes('One to ten'), 'no input message');
      typeIn('99');
      const done = e.commitEdit(1, 0);
      const box = await dialogBox();
      expect(box.textContent.includes('Too big'), () => box.textContent);
      press(box, 'yes');
      await done;
      expect(d('A3') === '99', d('A3'));
    }, WEB],
    ['sheet rules', 'sh.reapplyFilter', 'filters by colour, by the largest, and once more after a change', async () => {
      const e = await fresh();
      await e.apply('test', [{ op: 'style', sheet: 0, ranges: [rg('A3')], patch: { fill: '#ffff00' } }, { op: 'filter', sheet: 0, range: rg('A1:C4') }]);
      const open = (col) => e.ctx.filterMenu(e, col, null);
      await withDialog(() => open(0), (box) => { setField(box, '[data-fl="way"]', 'look'); const x = [...box.querySelectorAll('[data-fl-look]')].find((r) => r.closest('label').querySelector('.filter-tone')); x.checked = true; });
      const rows = () => [1, 2, 3].filter((r) => !(e.sheet.hiddenRows ?? []).includes(r) && !(e.sheet.filteredRows ?? []).includes(r)).join();
      await until(() => rows() === '2', 3000, `the yellow row (${rows()})`);
      await withDialog(() => open(0), () => {}, 'clear');
      await withDialog(() => open(1), (box) => { setField(box, '[data-fl="way"]', 'top'); setField(box, '[data-fl="count"]', '1'); });
      await until(() => rows() === '2', 3000, `the largest (${rows()})`);
      await e.apply('test', [{ op: 'set', sheet: 0, r: 3, c: 1, input: '500' }]);
      await exec('sh.reapplyFilter');
      await until(() => rows() === '3', 3000, `the new largest (${rows()})`);
    }, WEB],
    ['sheet rules', 'sh.sortCustom', 'sorts columns from left to right, and a colour to the top', async () => {
      const e = await fresh([['3', '1', '2'], ['c', 'a', 'b']]);
      pick('A1:C2');
      await withDialog('sh.sortCustom', (box) => { setField(box, '[data-sort="across"]', true); setField(box, '[data-sort-col="0"]', '0'); });
      await until(() => d('A2') === 'a' && d('C2') === 'c', 3000, `the order (${d('A2')})`);
      await put('E1', [['x'], ['y'], ['z']]);
      await e.apply('test', [{ op: 'style', sheet: 0, ranges: [rg('E3')], patch: { fill: '#00ff00' } }]);
      pick('E1:E3');
      await withDialog('sh.sortCustom', async (box) => {
        setField(box, '[data-sort="header"]', false);
        setField(box, '[data-sort-on="0"]', 'fill');
        const look = await until(() => box.querySelector('[data-sort-look="0"]'), 3000, 'the colours');
        setField(box, '[data-sort-look="0"]', [...look.options].find((o) => o.textContent === '#00ff00').value);
      });
      await until(() => d('E1') === 'z', 3000, `the colour on top (${d('E1')})`);
    }, WEB],

    // ───────────────────────── files
    ['sheet files', 'sh.printSelection', 'prints only the selected cells, with their looks', async () => {
      await fresh();
      await ed().apply('test', [{ op: 'conditional', sheet: 0, index: null, rule: { range: rg('B2:B4'), type: 'cellIs', op: 'greater', values: ['4'], style: { fill: '#ff0000' } } }]);
      pick('A2:B3');
      const done = exec('sh.printSelection');
      const box = await dialogBox('print');
      const page = await until(() => [...box.querySelectorAll('iframe.pw-page')].find((f) => f.contentDocument?.body?.textContent.includes('Banana')), 6000, 'the printed page');
      const doc = page.contentDocument;
      const text = doc.body.textContent;
      const red = [...doc.querySelectorAll('.sp-cells *')].some((x) => /#ff0000/i.test(x.getAttribute('fill') ?? ''));
      press(box, 'cancel');
      await done;
      expect(text.includes('Apple') && !text.includes('Cherry') && !text.includes('Price'), () => text);
      expect(red, 'the conditional format is not printed');
    }, WEB],
    ['sheet files', 'sh.printBook', 'prints every sheet that is not hidden', async () => {
      await fresh();
      await ed().apply('test', [{ op: 'addSheet', at: 1 }, { op: 'set', sheet: 1, r: 0, c: 0, input: 'Second' }, { op: 'addSheet', at: 2 }, { op: 'set', sheet: 2, r: 0, c: 0, input: 'Third' }, { op: 'hideSheet', sheet: 2, hidden: true }]);
      const done = exec('sh.printBook');
      const box = await dialogBox('print');
      const doc = await until(() => [...box.querySelectorAll('iframe')].map((f) => f.contentDocument).find((x) => x?.body?.textContent.includes('Second')), 6000, 'the second sheet');
      const text = doc.body.textContent;
      press(box, 'cancel');
      await done;
      expect(text.includes('Banana') && !text.includes('Third'), () => text);
    }, WEB],
    ['sheet files', 'sh.headerFooter', 'puts a picture into the header; it prints and stays in the file', async () => {
      await fresh();
      const pickFile = fakeOpen([await h.pngFile()]);
      try {
        await withDialog('sh.headerFooter', async (box) => {
          box.querySelector('[data-hf="oddHeader:0"]').focus();
          box.querySelector('[data-hf-code="&G"]').click();
          const tall = await until(() => box.querySelector('[data-hf-tall="LH"]'), 4000, 'the picture of the header');
          tall.value = '2';
          tall.dispatchEvent(new Event('change', { bubbles: true }));
        });
      } finally { pickFile?.(); }
      const pic = await until(() => ed().sheet.view?.headerPics?.LH, 3000, 'the kept picture');
      expect(Math.abs(pic.h - 56.69) < 0.1 && ed().sheet.page.headerFooter.oddHeader === '&L&G', () => `${pic.h} ${JSON.stringify(ed().sheet.page.headerFooter)}`);
      const back = await reread('xlsx');
      expect(back.sheets[0].view.headerPics.LH.src === pic.src, 'not in the .xlsx file');
      const { withObjects } = await h.mod('/src/sheet/printobjects.js');
      const p = await withObjects(ed(), { sheet: 0, sheets: [0], file: 'x' });
      expect(new DOMParser().parseFromString(p.html, 'text/html').querySelector('.sp-head img')?.getAttribute('src') === pic.src, 'not on the printed page');
      // Without its &G the picture goes.
      await withDialog('sh.headerFooter', (box) => { const i = box.querySelector('[data-hf="oddHeader:0"]'); i.value = 'Logo'; i.dispatchEvent(new Event('change', { bubbles: true })); });
      await until(() => !ed().sheet.view?.headerPics?.LH, 3000, 'the picture gone');
    }, WEB],
    ['sheet files', 'sh.saveText', 'writes the sheet as text with the separator, the encoding and the content asked for', async () => {
      await fresh([['이름', 'a;b'], ['x', '=1/4']]);
      const save = h.fakeSave();
      try {
        await withDialog('sh.saveText', (box) => {
          setField(box, '[data-tx="sep"]', 'own'); setField(box, '[data-tx="own"]', ';');
          setField(box, '[data-tx="encoding"]', 'euc-kr'); setField(box, '[data-tx="content"]', 'formulas'); setField(box, '[data-tx="lf"]', true);
        });
        const file = await until(() => save.saved.find((f) => f.chunks.length), 3000, 'the file');
        const text = new TextDecoder('euc-kr').decode(save.bytes(file));
        expect(file.name.endsWith('.txt') && text === '이름;"a;b"\nx;=1/4\n', () => `${file.name} ${JSON.stringify(text)}`);
      } finally { save.restore(); }
      // Every format of the Export menu reads back.
      const errors = [];
      for (const format of ['xltx', 'fods', 'xml', 'prn', 'dif', 'slk', 'dbf']) {
        const book = await reread(format);
        const c = book.sheets[0].cells.find((x) => x.r === 1 && x.c === 1);
        if (Number(c?.v) !== 0.25) errors.push(`${format}: ${JSON.stringify(c)}`);
      }
      expect(!errors.length, errors.join('; '));
    }, WEB],
    ['sheet files', 'sh.encryptBook', 'saves the workbook with a password and asks for it when it opens', async () => {
      await fresh([['secret']]);
      await form('sh.encryptBook', { password: 'a1', confirm: 'a1' });
      const save = h.fakeSave();
      let bytes;
      try {
        await exec('save');
        const file = await until(() => save.saved.find((f) => f.chunks.length), 8000, 'the file');
        bytes = save.bytes(file);
      } finally { save.restore(); }
      expect(bytes[0] === 0xd0 && bytes[1] === 0xcf, () => `starts with ${bytes[0]} ${bytes[1]}`);
      await closeOffice('sheet');
      fakeOpen([new File([bytes], 'locked.xlsx')]);
      const done = exec('open');
      const ask = async (password) => { const box = await dialogBox(); setField(box, 'input[type="password"]', password); press(box, 'ok'); await until(() => !box.isConnected, 3000, 'the closed question'); };
      await ask('wrong');
      await ask('a1');
      await done;
      await until(() => ed() && d('A1') === 'secret', 8000, 'the opened workbook');
      expect(app().activeDoc().password === 'a1', 'the password is not kept for the next save');
    }, WEB],

    ['sheet files', 'sh.encryptBook', 'opens an .ods workbook with a password', async () => {
      await fresh([['hidden']]);
      const plain = await core('sheet.save', { id: ed().id, format: 'ods' });
      const locked = (await core('pkg.lock', { data: plain, password: 'b2', name: 'x.ods' }));
      const bytes = (await h.mod('/src/platform/native.js')).fromBase64(locked.data ?? locked);
      await closeOffice('sheet');
      fakeOpen([new File([bytes], 'locked.ods')]);
      const done = exec('open');
      const box = await dialogBox();
      setField(box, 'input[type="password"]', 'b2');
      press(box, 'ok');
      await done;
      await until(() => ed() && d('A1') === 'hidden', 8000, 'the opened workbook');
    }, WEB],
    ['sheet files', 'sh.sparkLine', 'the panel sets weight, axes, empty cells and hidden data; the file keeps them', async () => {
      const e = await fresh([['1', '', '3', '9']]);
      await e.apply('test', [{ op: 'sparkline', sheet: 0, index: null, group: { type: 'line', color: '#376092', items: [{ r: 0, c: 5, data: 'A1:D1' }] } }]);
      pick('F1');
      app().updateSettings({ rightOpen: true }, { quiet: true });
      await settle();
      document.querySelector('#right-panel [data-panel-tab$=":analysis"]').click();
      const set = async (key, value) => {
        const el = await until(() => document.querySelector(`#right-panel [data-f="sq:${key}"]`), 3000, `the field ${key}`);
        if (el.type === 'checkbox') el.checked = value; else el.value = String(value);
        el.dispatchEvent(new Event('change', { bubbles: true }));
        await settle();
      };
      await set('weight', 2.25);
      await set('maxType', 'custom');
      await set('max', 20);
      await set('empty', 'span');
      await set('axis', true);
      await e.apply('test', [{ op: 'hide', sheet: 0, cols: [3], hidden: true }]);
      expect(JSON.stringify(e.sheet.sparkValues[0][0]) === '[1,null,3]', () => JSON.stringify(e.sheet.sparkValues));
      await set('hiddenData', true);
      await until(() => e.sheet.sparkValues[0][0].length === 4, 3000, 'the hidden value');
      for (const f of ['xlsx', 'ods']) {
        const g = (await reread(f)).sheets[0].sparklines[0];
        expect(g.weight === 2.25 && g.maxType === 'custom' && g.max === 20 && g.empty === 'span' && g.axis && g.hiddenData, () => `${f}: ${JSON.stringify(g)}`);
      }
    }],

    // ───────────────────────── objects over frozen panes
    ['sheet view', 'sh.freeze', 'a chart in the frozen rows stays while the rest scrolls', async () => {
      const e = await fresh();
      const chart = (id, y) => ({ op: 'chart', sheet: 0, id, chart: { id, type: 'column', title: id, data: 'A1:C4', headers: true, x: 260, y, w: 160, h: 60 } });
      await e.apply('test', [chart('top', 4), chart('low', 300), { op: 'freeze', sheet: 0, rows: 4, cols: 0 }]);
      await settle();
      const top = (id) => { const all = [...e.body.querySelectorAll(`[data-obj$=":${id}"]`)].map((x) => x.getBoundingClientRect()).filter((r) => r.width > 0); return all.map((r) => Math.round(r.top)); };
      const before = [top('top'), top('low')];
      e.scroller.scrollTop = 80;
      e.scroller.dispatchEvent(new Event('scroll'));
      await settle();
      await sleep(120);
      const after = [top('top'), top('low')];
      expect(before[0].length && after[0].includes(Math.min(...before[0])) && e.body.querySelector('[data-pane="top"] [data-obj$=":top"]') && Math.min(...after[1]) === Math.min(...before[1]) - 80, () => `before ${JSON.stringify(before)}, after ${JSON.stringify(after)}`);
    }, WEB],
    ['sheet keys', 'sh.goTo', 'keys: F8 extends, Ctrl+; writes the date, Ctrl+Shift+: the time, Ctrl+Enter fills the selection', async () => {
      const e = await fresh();
      pick('A1');
      e.input.focus();
      key('F8');
      key('ArrowRight'); key('ArrowDown');
      expect(picked() === 'A1:B2', picked);
      key('F8');
      pick('E1');
      key(';', { ctrlKey: true, code: 'Semicolon' });
      const n = new Date();
      expect(e.input.value === `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`, e.input.value);
      e.cancelEdit();
      pick('F1:F3');
      typeIn('7');
      key('Enter', { ctrlKey: true });
      await until(() => d('F3') === '7', 3000, 'the filled cells');
      pick('A5');
      e.beginEdit('enter', 'Ba'); e.input.focus(); e.input.setSelectionRange(2, 2);
      e.input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'a' }));
      expect(e.input.value === 'Banana' && e.input.selectionStart === 2, () => e.input.value);
      e.cancelEdit();
      await closeMenu();
    }, WEB],
  ];
}
