// The spreadsheet's cell styles, themes, form controls, threaded comments, linked pictures, external
// data, accessibility checker, workbook inspector and document properties: their command checks
// (loaded by test/checks.js, which passes its helpers). Each check: [group, command id, what it shows, async fn].
// All of these commands use in-page dialogs, so every check runs the same way on the desktop.
export default function checks(h) {
  const { app, expect, until, settle, exec, dialogBox, press, closeOffice } = h;

  const ed = () => app().activeEditor('sheet');
  const rg = (ref) => {
    const [a, b = a] = ref.split(':');
    const one = (s) => { const m = /^([A-Z]+)(\d+)$/.exec(s); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return { r: Number(m[2]) - 1, c: c - 1 }; };
    const p = one(a); const q = one(b);
    return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
  };
  const cell = (ref) => { const { r1, c1 } = rg(ref); return ed().cell(r1, c1); };
  const d = (ref) => cell(ref)?.d ?? '';
  const styleOf = (ref) => ed().style(cell(ref));
  const pick = (ref) => { const e = ed(); const r = rg(ref); e.select(r.r1, r.c1); if (r.r2 > r.r1 || r.c2 > r.c1) { e.sel.ranges = [r]; e.draw(); } return e; };
  const put = (at, rows) => { const { r1, c1 } = rg(at); return ed().apply('test', [{ op: 'setMany', sheet: ed().sheetIndex, r: r1, c: c1, rows }]); };
  const book = () => ed().book.sheets[0].bookMisc ?? {};
  const b64 = (text) => btoa(unescape(encodeURIComponent(text)));

  async function sheetFresh(rows = [['Name', 'Qty'], ['Apple', '3'], ['Banana', '5']]) {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => ed(), 6000, 'the sheet editor');
    if (rows) await put('A1', rows);
    e.select(0, 0);
    await settle();
    return e;
  }
  /** A command with an in-page dialog (in the page on the desktop too). */
  async function withDialog(id, answer, button = 'ok') {
    const done = exec(id);
    const box = await dialogBox();
    await answer(box);
    press(box, button);
    await done;
    await settle();
  }
  const setField = (box, key, value) => {
    const el = box.querySelector(`[data-mf="${key}"]`);
    expect(el, `no field ${key}`);
    if (el.type === 'checkbox' || el.type === 'radio') el.checked = Boolean(value); else el.value = String(value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' || el.type === 'checkbox' || el.type === 'radio' ? 'change' : 'input', { bubbles: true }));
  };
  const objEl = (kind, id) => ed().objects.querySelector(`[data-obj="${kind}:${id}"]`);
  async function insertControl(id, kind) {
    const e = await sheetFresh([['Red'], ['Green'], ['Blue']]);
    pick(kind === 'dropdown' || kind === 'listbox' ? 'A1:A3' : 'A1');
    await exec(id);
    const ctl = await until(() => (e.sheet.controls ?? []).find((x) => x.kind === kind), 3000, `the ${kind}`);
    await until(() => objEl('control', ctl.id), 3000, 'the control on the sheet');
    return ctl;
  }
  const linked = (ctl) => { const m = /\$?([A-Z]+)\$?(\d+)/.exec(ctl.link); return d(`${m[1]}${m[2]}`); };
  async function withThread(text = 'First') {
    const e = await sheetFresh();
    pick('B2');
    await withDialog('sh.newThread', (box) => setField(box, 'text', text));
    await until(() => (e.sheet.threads ?? []).length === 1, 3000, 'the comment');
    return e;
  }
  const thread = () => ed().sheet.threads?.[0];
  async function importCsv(text) {
    globalThis.__miscFiles = [{ name: 'fruit.csv', data: b64(text) }];
    await withDialog('sh.importText', async (box) => {
      await until(() => box.querySelector('.misc-table'), 3000, 'the preview');
      setField(box, 'd:comma', false);
      setField(box, 'd:semicolon', true);
      setField(box, 'dest', 'D1');
      await until(() => box.querySelectorAll('.misc-table th').length === 2, 3000, 'two columns in the preview');
    });
  }

  return [
    // ── cell styles
    ['sheet-misc', 'sh.cellStyles', 'applies a built-in style from the gallery; the cell remembers it', async () => {
      await sheetFresh();
      pick('A1');
      await withDialog('sh.cellStyles', async (box) => {
        const b = await until(() => box.querySelector('[data-style-name="Good"]'), 3000, 'the Good style');
        expect(box.querySelector('[data-style-name="Heading 1"]') && box.querySelector('[data-style-name="40% - Accent1"]') && box.querySelector('[data-style-name="Currency"]'), 'the gallery misses styles');
        b.click();
      });
      await until(() => styleOf('A1').styleName === 'Good', 3000, 'the Good style on A1');
      expect(styleOf('A1').fill === '#c6efce' && styleOf('A1').color === '#006100', () => JSON.stringify(styleOf('A1')));
    }],
    ['sheet-misc', 'sh.newCellStyle', 'makes a named style from the active cell', async () => {
      const e = await sheetFresh();
      pick('A1');
      await e.styleSelection('fill', { fill: '#ffcc00' });
      await withDialog('sh.newCellStyle', (box) => setField(box, 'name', 'Mine'));
      await until(() => styleOf('A1').styleName === 'Mine', 3000, 'Mine on A1');
      const list = (await e.ctx.core('sheet.cellStyles', { id: e.id })).styles;
      expect(list.some((s) => s.name === 'Mine' && s.style.fill === '#ffcc00'), () => JSON.stringify(list.filter((s) => !s.builtin && s.builtin !== 0)));
    }],
    ['sheet-misc', 'sh.modifyCellStyle', 'changes a style and every cell that uses it', async () => {
      const e = await sheetFresh();
      await e.apply('test', [{ op: 'defineCellStyle', name: 'Mine', style: { name: 'Mine', style: { fill: '#ffcc00' } } }, { op: 'cellStyle', sheet: 0, ranges: [rg('A1:B1')], name: 'Mine' }]);
      pick('A1');
      await e.styleSelection('fill', { fill: '#00aa00' });
      await withDialog('sh.modifyCellStyle', (box) => { setField(box, 'style', 'Mine'); setField(box, 'fromCell', true); });
      await until(() => styleOf('B1').fill === '#00aa00', 3000, 'B1 recoloured');
      expect(styleOf('B1').styleName === 'Mine', () => JSON.stringify(styleOf('B1')));
    }],
    ['sheet-misc', 'sh.deleteCellStyle', 'deletes a custom style; its cells go back to Normal', async () => {
      const e = await sheetFresh();
      await e.apply('test', [{ op: 'defineCellStyle', name: 'Mine', style: { name: 'Mine', style: { fill: '#ffcc00' } } }, { op: 'cellStyle', sheet: 0, ranges: [rg('A1')], name: 'Mine' }]);
      await withDialog('sh.deleteCellStyle', (box) => setField(box, 'style', 'Mine'));
      await until(() => !styleOf('A1').styleName && !styleOf('A1').fill, 3000, 'A1 back to Normal');
    }],
    // ── themes
    ['sheet-misc', 'sh.themes', 'changes the theme; theme colours in cells follow', async () => {
      const e = await sheetFresh();
      pick('A1');
      await e.styleSelection('fill', { fill: '#4472c4', fillTheme: '4' });
      await withDialog('sh.themes', (box) => { const b = box.querySelector('[data-theme="Ocean"]'); expect(b, 'no Ocean theme'); b.click(); });
      await until(() => book().theme?.name === 'Ocean', 3000, 'the Ocean theme');
      expect(styleOf('A1').fill === '#0f6fc6' && styleOf('A1').fillTheme === '4', () => JSON.stringify(styleOf('A1')));
      // The colour menus offer the theme colours.
      expect(app().commands['sh.fillColor'], 'no fill colour command');
    }],
    ['sheet-misc', 'sh.themeColors', 'edits the twelve theme colours', async () => {
      const e = await sheetFresh();
      pick('A1');
      await e.styleSelection('color', { color: '#ed7d31', colorTheme: '5' });
      await withDialog('sh.themeColors', (box) => { setField(box, 'c5', '#123456'); setField(box, 'name', 'Mine'); });
      await until(() => book().theme?.colors?.[5] === '#123456', 3000, 'the new accent 2');
      expect(styleOf('A1').color === '#123456', () => JSON.stringify(styleOf('A1')));
    }],
    ['sheet-misc', 'sh.themeFonts', 'sets the heading and body fonts', async () => {
      await sheetFresh();
      await withDialog('sh.themeFonts', (box) => { setField(box, 'major', 'Georgia'); setField(box, 'minor', 'Verdana'); });
      await until(() => book().theme?.major === 'Georgia' && book().theme?.minor === 'Verdana', 3000, 'the theme fonts');
    }],
    // ── form controls
    ['sheet-misc', 'sh.ctlCheckbox', 'adds a check box linked to a cell; ticking it writes TRUE', async () => {
      const ctl = await insertControl('sh.ctlCheckbox', 'checkbox');
      const box = objEl('control', ctl.id).querySelector('input[type="checkbox"]');
      box.checked = true;
      box.dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => linked(ctl) === 'TRUE', 3000, 'TRUE in the linked cell');
    }],
    ['sheet-misc', 'sh.ctlOption', 'adds option buttons; picking one writes its number', async () => {
      const first = await insertControl('sh.ctlOption', 'option');
      pick('A4');
      await exec('sh.ctlOption');
      const second = await until(() => (ed().sheet.controls ?? []).filter((x) => x.kind === 'option')[1], 3000, 'the second option');
      const radio = await until(() => objEl('control', second.id)?.querySelector('input'), 3000, 'the second option on the sheet');
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => linked(first) === '2', 3000, '2 in the linked cell');
    }],
    ['sheet-misc', 'sh.ctlDropdown', 'adds a drop-down from a range; picking writes the index', async () => {
      const ctl = await insertControl('sh.ctlDropdown', 'dropdown');
      expect(ctl.range === '$A$1:$A$3', () => ctl.range);
      const sel = objEl('control', ctl.id).querySelector('select');
      expect(sel.options.length === 4 && sel.options[2].textContent === 'Green', () => sel.innerHTML);
      sel.value = '2';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => linked(ctl) === '2', 3000, '2 in the linked cell');
    }],
    ['sheet-misc', 'sh.ctlListbox', 'adds a list box from a range', async () => {
      const ctl = await insertControl('sh.ctlListbox', 'listbox');
      const sel = objEl('control', ctl.id).querySelector('select');
      expect(sel.options.length === 3, () => sel.innerHTML);
      sel.value = '3';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => linked(ctl) === '3', 3000, '3 in the linked cell');
    }],
    ['sheet-misc', 'sh.ctlSpin', 'adds a spin button; up counts by its step', async () => {
      const ctl = await insertControl('sh.ctlSpin', 'spin');
      objEl('control', ctl.id).querySelector('[data-ctl="up"]').click();
      await until(() => linked(ctl) === '1', 3000, '1 in the linked cell');
      await until(() => objEl('control', ctl.id).querySelector('output')?.textContent === '1', 3000, 'the spin shows 1');
      objEl('control', ctl.id).querySelector('[data-ctl="up"]').click();
      await until(() => linked(ctl) === '2', 3000, '2 in the linked cell');
    }],
    ['sheet-misc', 'sh.ctlScroll', 'adds a scroll bar; moving it writes the value', async () => {
      const ctl = await insertControl('sh.ctlScroll', 'scroll');
      const bar = objEl('control', ctl.id).querySelector('input[type="range"]');
      bar.value = '40';
      bar.dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => linked(ctl) === '40', 3000, '40 in the linked cell');
    }],
    ['sheet-misc', 'sh.ctlButton', 'adds a button with a caption and a macro field', async () => {
      const ctl = await insertControl('sh.ctlButton', 'button');
      expect(!ctl.link && ctl.caption, () => JSON.stringify(ctl));
      expect(objEl('control', ctl.id).querySelector('button.misc-button'), 'no button on the sheet');
    }],
    ['sheet-misc', 'sh.formatControl', 'edits the link, range and limits of a control', async () => {
      const ctl = await insertControl('sh.ctlSpin', 'spin');
      ed().selectObject({ kind: 'control', id: ctl.id });
      await withDialog('sh.formatControl', (box) => { setField(box, 'link', '$E$5'); setField(box, 'max', '7'); setField(box, 'alt', 'Count'); });
      const next = await until(() => (ed().sheet.controls ?? []).find((x) => x.id === ctl.id && x.link === '$E$5'), 3000, 'the new link');
      expect(next.max === 7 && next.alt === 'Count', () => JSON.stringify(next));
    }],
    // ── threaded comments
    ['sheet-misc', 'sh.newThread', 'adds a threaded comment with author and time', async () => {
      await withThread('Check the totals');
      const th = thread();
      expect(th.r === 1 && th.c === 1 && th.text === 'Check the totals' && th.time && !th.resolved, () => JSON.stringify(th));
      expect(app().commands['sh.newThread'].key === 'Ctrl+Alt+M', 'no shortcut');
    }],
    ['sheet-misc', 'sh.replyThread', 'replies to a comment', async () => {
      await withThread();
      await withDialog('sh.replyThread', (box) => setField(box, 'text', 'Done'));
      await until(() => thread().replies?.[0]?.text === 'Done', 3000, 'the reply');
    }],
    ['sheet-misc', 'sh.editThread', 'edits the comment text', async () => {
      await withThread();
      await withDialog('sh.editThread', (box) => setField(box, 'text', 'Edited'));
      await until(() => thread().text === 'Edited', 3000, 'the edited text');
    }],
    ['sheet-misc', 'sh.resolveThread', 'resolves and reopens a comment', async () => {
      await withThread();
      await exec('sh.resolveThread');
      await until(() => thread().resolved, 3000, 'resolved');
      expect(app().commands['sh.resolveThread'].checked(), 'not checked');
      await exec('sh.resolveThread');
      await until(() => !thread().resolved, 3000, 'reopened');
    }],
    ['sheet-misc', 'sh.deleteThread', 'deletes the comment', async () => {
      const e = await withThread();
      await exec('sh.deleteThread');
      await until(() => !(e.sheet.threads ?? []).length, 3000, 'no comment');
    }],
    ['sheet-misc', 'sh.showComments', 'shows the comments in the Review panel', async () => {
      await withThread('In the panel');
      await exec('sh.showComments');
      const card = await until(() => document.querySelector('.misc-thread'), 3000, 'the comment card');
      expect(card.textContent.includes('In the panel'), () => card.textContent);
    }],
    ['sheet-misc', 'sh.notesToThreads', 'turns the notes into threaded comments', async () => {
      const e = await sheetFresh();
      await e.apply('test', [{ op: 'comment', sheet: 0, r: 0, c: 0, note: { author: 'Kim', text: 'old note' } }]);
      await exec('sh.notesToThreads');
      await until(() => (e.sheet.threads ?? []).length === 1, 3000, 'the comment');
      expect(thread().text === 'old note' && thread().author === 'Kim' && !cell('A1')?.note, () => JSON.stringify(thread()));
    }],
    // ── linked pictures
    ['sheet-misc', 'sh.camera', 'puts a live picture of the range that follows its cells', async () => {
      const e = await sheetFresh();
      pick('A1:B3');
      await exec('sh.camera');
      const cam = await until(() => e.sheet.cameras?.[0], 3000, 'the linked picture');
      expect(/A1:B3$/.test(cam.source), () => cam.source);
      await until(() => objEl('camera', cam.id)?.querySelector('canvas'), 3000, 'the picture on the sheet');
      const sig = objEl('camera', cam.id).dataset.sig;
      await put('A2', [['Cherry']]);
      await until(() => objEl('camera', cam.id).dataset.sig !== sig, 3000, 'the picture redrawn');
    }],
    ['sheet-misc', 'sh.pasteLinkedPicture', 'pastes the copied range as a linked picture', async () => {
      const e = await sheetFresh();
      e.clip = { sheet: 0, range: rg('A1:B2'), cut: false, text: '' };
      pick('E2');
      await exec('sh.pasteLinkedPicture');
      const cam = await until(() => e.sheet.cameras?.[0], 3000, 'the linked picture');
      expect(/A1:B2$/.test(cam.source), () => cam.source);
    }],
    // ── external data
    ['sheet-misc', 'sh.importText', 'imports a text file with the wizard and keeps the query', async () => {
      const e = await sheetFresh(null);
      await importCsv('Name;Qty\nApple;3\nBanana;5\n');
      await until(() => d('D1') === 'Name' && d('E3') === '5', 3000, 'the imported rows');
      expect((e.sheet.queries ?? []).length === 1 && e.sheet.queries[0].kind === 'text', () => JSON.stringify(e.sheet.queries));
    }],
    ['sheet-misc', 'sh.importWorkbook', 'imports a range from another workbook', async () => {
      const src = await sheetFresh([['x', 'y'], ['1', '2']]);
      const data = await src.bytes('xlsx');
      const e = await sheetFresh(null);
      globalThis.__miscFiles = [{ name: 'other.xlsx', data }];
      await withDialog('sh.importWorkbook', (box) => { setField(box, 'range', 'A1:B2'); setField(box, 'link', true); setField(box, 'dest', 'C3'); });
      await until(() => d('C3') === 'x' && d('D4') === '2', 3000, 'the imported range');
      expect(e.sheet.queries?.[0]?.kind === 'workbook', () => JSON.stringify(e.sheet.queries));
    }],
    ['sheet-misc', 'sh.importFiles', 'puts several files under each other, columns matched by their names', async () => {
      await sheetFresh(null);
      globalThis.__miscFiles = [{ name: 'a.csv', data: b64('Name,Qty\nApple,3\n') }, { name: 'b.csv', data: b64('Qty,Name,Note\n5,Fig,ripe\n') }];
      await withDialog('sh.importFiles', (box) => { setField(box, 'dest', 'B2'); });
      await until(() => d('C4') === 'Fig', 3000, 'the second file');
      expect(['C2', 'D2', 'E2', 'B3', 'C3', 'D3', 'B4', 'D4', 'E4'].map(d).join('|') === 'Name|Qty|Note|a.csv|Apple|3|b.csv|5|ripe', () => ['B2', 'C2', 'D2', 'E2', 'B3', 'C3', 'D3', 'B4', 'C4', 'D4', 'E4'].map(d).join('|'));
    }],
    ['sheet-misc', 'sh.importWeb', 'imports a table of a web page', async () => {
      const e = await sheetFresh(null);
      globalThis.__miscWeb = '<html><body><table><tr><th>City</th><th>Temp</th></tr><tr><td>Seoul</td><td>21</td></tr></table></body></html>';
      try {
        await withDialog('sh.importWeb', async (box) => {
          setField(box, 'url', 'https://example.com/weather');
          box.querySelector('[data-mf-load]').click();
          await until(() => box.querySelector('[data-mf="table:0"]'), 3000, 'the table list');
        });
      } finally { delete globalThis.__miscWeb; }
      await until(() => d('A1') === 'City' && d('B2') === '21', 3000, 'the web table');
      expect(e.sheet.queries?.[0]?.kind === 'web', () => JSON.stringify(e.sheet.queries));
    }],
    ['sheet-misc', 'sh.refreshData', 'refreshes the query under the cursor', async () => {
      await sheetFresh(null);
      await importCsv('Name;Qty\nApple;3\n');
      await until(() => d('E2') === '3', 3000, 'the first import');
      globalThis.__miscFiles = [{ name: 'fruit.csv', data: b64('Name;Qty\nApple;9\nFig;1\n') }];
      pick('D2');
      await exec('sh.refreshData');
      await until(() => d('E2') === '9' && d('D3') === 'Fig', 3000, 'the refreshed rows');
    }],
    ['sheet-misc', 'sh.refreshAllData', 'refreshes every query of the workbook', async () => {
      await sheetFresh(null);
      await importCsv('Name;Qty\nApple;3\n');
      globalThis.__miscFiles = [{ name: 'fruit.csv', data: b64('Name;Qty\nPear;4\n') }];
      await exec('sh.refreshAllData');
      await until(() => d('D2') === 'Pear', 3000, 'the refreshed rows');
    }],
    ['sheet-misc', 'sh.queries', 'lists the queries in the Review panel', async () => {
      await sheetFresh(null);
      await importCsv('Name;Qty\nApple;3\n');
      await exec('sh.queries');
      await until(() => document.querySelector('[data-act^="mQRefresh:"]'), 3000, 'the query row');
    }],
    // ── review
    ['sheet-misc', 'sh.checkAccessibility', 'lists accessibility issues with fix hints', async () => {
      const e = await sheetFresh();
      await e.apply('test', [{ op: 'merge', sheet: 0, range: rg('A1:B1') }]);
      await exec('sh.checkAccessibility');
      const list = await until(() => document.querySelectorAll('.misc-issue').length >= 2 && document.querySelectorAll('.misc-issue'), 3000, 'the issues');
      expect([...list].some((x) => x.dataset.act && x.textContent.length), 'no issues listed');
    }],
    ['sheet-misc', 'sh.altText', 'sets the alternative text of an object', async () => {
      const e = await sheetFresh();
      pick('A1:B2');
      await exec('sh.camera');
      const cam = await until(() => e.sheet.cameras?.[0], 3000, 'the linked picture');
      e.selectObject({ kind: 'camera', id: cam.id });
      await withDialog('sh.altText', (box) => setField(box, 'alt', 'Fruit summary'));
      await until(() => e.sheet.cameras?.[0]?.alt === 'Fruit summary', 3000, 'the alt text');
    }],
    ['sheet-misc', 'sh.inspect', 'reports hidden content and removes what is checked', async () => {
      const e = await withThread();
      await e.apply('test', [{ op: 'hide', sheet: 0, rows: [4], hidden: true }]);
      await withDialog('sh.inspect', (box) => {
        const comments = box.querySelector('[data-mf="rm:comments"]');
        expect(comments && !comments.disabled, 'comments not found');
        expect(!box.querySelector('[data-mf="rm:hiddenRowsCols"]').disabled, 'hidden rows not found');
        setField(box, 'rm:comments', true);
      });
      await until(() => !(e.sheet.threads ?? []).length, 3000, 'the comments removed');
    }],
    ['sheet-misc', 'sh.docProps', 'edits the document properties', async () => {
      const e = await sheetFresh();
      await withDialog('sh.docProps', (box) => { setField(box, 'p:title', 'Budget'); setField(box, 'p:subject', 'Fruit'); setField(box, 'p:company', 'Home'); });
      await until(() => e.book.props?.title === 'Budget' && book().props?.subject === 'Fruit' && book().props?.company === 'Home', 3000, 'the properties');
    }],
  ];
}
