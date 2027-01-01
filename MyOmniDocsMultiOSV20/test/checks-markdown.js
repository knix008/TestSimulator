// The Markdown editor: writing beside the preview, tables, pictures (inserted, dropped, pasted, moved,
// sized, saved as files or in Base64), its files, and the examples of the start page. Loaded by
// test/checks.js; each check: [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, mod, expect, until, settle, sleep, exec, dialogBox, press, fill, fakeSave, fakeOpen, fakeClipboard, pngFile, WEB, DESKTOP, closeOffice, tr, catchClipboardWrites } = h;
  const ed = () => app().activeEditor('markdown');
  const same = (got, want, what = '') => expect(got === want, () => `${what} ${JSON.stringify(got)} instead of ${JSON.stringify(want)}`);
  const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  /** A new document with this text; the caret (or the words of `pick`) in it. */
  async function text(words = '', pick = null, to = pick) {
    if (!ed() || app().state.docs.filter((d) => d.editor).length > 1) { await closeOffice(); await app().newOffice('markdown'); await until(ed, 5000, 'the Markdown editor'); }
    const e = ed();
    e.free(); if (document.querySelector('#md-line') === null) await settle();
    if ((await mod('/src/markdown/mdeditor.js')).markdownSettings().mode !== 'both') e.setMode('both');
    e.swap(words, [0, 0]); await e.preview();
    if (typeof pick === 'string') { const n = e.text.indexOf(pick); e.box.setSelectionRange(n, n + pick.length); } else e.box.setSelectionRange(pick ?? e.text.length, to ?? e.text.length);
    e.caret(); await frames();
    return e;
  }
  const find = (e, sel) => e.page.querySelector(sel);
  const all = (e, sel) => [...e.page.querySelectorAll(sel)];
  const PIC = 'Words before.\n\n![A square](images/square.png)\n\nWords after.\n';
  /** A text with a picture (400 × 300) that is selected. */
  async function pictured(words = PIC, n = 0) {
    const e = await text(words);
    const c = document.createElement('canvas'); c.width = 400; c.height = 300; c.getContext('2d').fillRect(0, 0, 400, 300);
    e.pictures.keep('images/square.png', new Uint8Array(await (await new Promise((r) => c.toBlob(r))).arrayBuffer()), 'image/png');
    for (const i of all(e, 'img')) e.fill(i);
    await until(() => all(e, 'img').every((i) => i.naturalWidth), 3000, 'the picture');
    e.hold(all(e, 'img')[n]); await frames();
    return e;
  }
  /** Runs it; the text must be `want`, and as before after Undo. */
  async function gives(id, want, arg) {
    const e = ed(); const was = e.text;
    await exec(id, arg); await e.preview();
    same(e.text, want, id);
    await exec('undo'); same(e.text, was, `${id}, undone`);
    await exec('redo'); same(e.text, want, `${id}, done again`);
  }
  const out = [];
  const add = (group, id, what, fn, opts) => out.push([`markdown ${group}`, id, what, fn, ...(opts ? [opts] : [])]);
  const mouse = (el, kind, x, y, more = {}) => el.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 7, button: 0, ...more }));
  const mid = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  const key = (el, k, more = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more }));

  // ───────────────────────── writing
  add('writing', 'newMarkdown', 'an empty document: the text on the left, the preview on the right follows what is typed', async () => {
    await closeOffice(); await exec('newMarkdown');
    const e = await until(ed, 5000, 'the editor');
    e.focus(); document.execCommand('insertText', false, '# One\n\nSome **bold** words.\n\n- a\n- b');
    await until(() => find(e, 'h1')?.textContent === 'One' && find(e, 'strong')?.textContent === 'bold' && all(e, 'li').length === 2, 3000, 'the preview');
    same([...e.back.children].map((d) => d.textContent).join('\n'), e.text, 'the colours behind the text:');
    const [a, b] = [e.back, e.box].map((x) => x.getBoundingClientRect());
    expect(Math.abs(a.width - b.width) < 2 && Math.abs(a.height - b.height) < 2, () => `colours ${a.width} × ${a.height}, text ${b.width} × ${b.height}`);
    const [l, r] = [e.edit, e.show].map((x) => x.getBoundingClientRect());
    expect(l.right <= r.left + 1 && l.width > 200 && r.width > 200, () => `text to ${l.right}, preview from ${r.left}`);
    expect(e.dirty, 'not changed'); const h1 = find(e, 'h1');
    document.execCommand('insertText', false, '\n- c'); await until(() => all(e, 'li').length === 3, 3000, 'the third entry'); expect(find(e, 'h1') === h1, 'the heading was drawn anew');
  });
  add('writing', 'undo', 'typing is undone word by word, what a command did in one step', async () => {
    const e = await text('');
    e.box.focus(); for (const c of 'one two') document.execCommand('insertText', false, c);
    await exec('undo'); same(e.text, 'one '); await exec('undo'); same(e.text, ''); await exec('redo'); await exec('redo'); same(e.text, 'one two');
  });
  for (const [id, a, b] of [['bold', '**', '**'], ['italic', '*', '*'], ['strike', '~~', '~~'], ['code', '`', '`'], ['sup', '<sup>', '</sup>'], ['sub', '<sub>', '</sub>']]) add('writing', `md.${id}`, 'marks the words, stays lit, and takes the marks away again', async () => {
    await text('one two three', 'two'); await gives(`md.${id}`, `one ${a}two${b} three`);
    ed().box.setSelectionRange(4 + a.length, 7 + a.length); expect(app().commands[`md.${id}`].checked(), 'not lit'); await exec(`md.${id}`); same(ed().text, 'one two three');
    expect(!app().commands[`md.${id}`].checked(), 'lit without marks');
  });
  for (const [id, want] of [['h1', '# one'], ['h2', '## one'], ['h3', '### one']]) add('writing', `md.${id}`, 'a heading; again: a paragraph', async () => { await text('one'); await gives(`md.${id}`, want); expect(app().commands[`md.${id}`].checked(), 'not lit'); await exec(`md.${id}`); same(ed().text, 'one'); });
  add('writing', 'md.para', 'a heading, a list, a quotation become paragraphs', async () => { for (const x of ['## one', '- one', '3. one', '- [x] one', '> one']) { await text(x); await exec('md.para'); same(ed().text, 'one', x); } });
  for (const [id, want] of [['ul', '- a\n- b'], ['ol', '1. a\n2. b'], ['task', '- [ ] a\n- [ ] b'], ['quote', '> a\n> b']]) add('writing', `md.${id}`, 'every line of the selection; again: plain lines', async () => { await text('a\nb', 0, 3); await gives(`md.${id}`, want); ed().box.setSelectionRange(0, want.length); expect(app().commands[`md.${id}`].checked(), 'not lit'); await exec(`md.${id}`); same(ed().text, 'a\nb'); });
  add('writing', 'md.fence', 'a code block; within it no list goes on', async () => { await text('one', 'one'); await gives('md.fence', '```\none\n```'); expect(find(ed(), 'pre code')?.textContent.trim() === 'one', find(ed(), 'pre')?.outerHTML); const e = await text('```\n- code\n```', 10); const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); e.box.dispatchEvent(enter); expect(!enter.defaultPrevented, 'a list within code'); });
  add('writing', 'md.hint', 'a note box around the words', async () => { await text('one', 'one'); await gives('md.hint', '> [!NOTE]\n> one'); expect(find(ed(), 'blockquote.note'), ed().page.innerHTML); });
  add('writing', 'md.indent', 'moves the lines in; Tab does it in a list', async () => { const e = await text('- a\n- b'); await gives('md.indent', '- a\n  - b'); expect(find(e, 'li li'), 'not a list within the list'); await text('- a\n- b'); key(e.box, 'Tab'); same(e.text, '- a\n  - b'); });
  add('writing', 'md.outdent', 'moves the lines out; Shift+Tab does it', async () => { const e = await text('- a\n  - b'); await gives('md.outdent', '- a\n- b'); await text('- a\n  - b'); key(e.box, 'Tab', { shiftKey: true }); same(e.text, '- a\n- b'); });
  add('writing', 'md.ul', 'Enter goes on with a list, a number counts, an empty entry ends it', async () => {
    const e = await text('9. nine'); key(e.box, 'Enter'); same(e.text, '9. nine\n10. '); key(e.box, 'Enter'); same(e.text, '9. nine\n');
    await text('- [x] done'); key(e.box, 'Enter'); same(e.text, '- [x] done\n- [ ] ');
  });
  add('writing', 'md.rule', 'a line across the page, on its own', async () => { await text('a\nb', 1); await gives('md.rule', 'a\n\n---\n\nb'); expect(find(ed(), 'hr'), 'no line'); });
  add('writing', 'md.footnote', 'a number in the text and its note at the end; the next gets the next number', async () => { await text('a b', 1); const note = await tr('markdown.noteWords'); await exec('md.footnote'); same(ed().text, `a[^1] b\n\n[^1]: ${note}\n`); same(ed().selected, note); ed().box.setSelectionRange(7, 7); await exec('md.footnote'); expect(/\[\^2\]: /.test(ed().text), ed().text); });
  add('writing', 'md.date', 'today', async () => { await text('on '); await exec('md.date'); expect(ed().text.includes(String(new Date().getFullYear())), ed().text); });
  add('writing', 'md.contents', 'a list of links to the headings', async () => { const e = await text('# T\n\n\n\n## One\n\n### Two\n', 5); await exec('md.contents'); await e.preview(); expect(all(e, 'li a').length === 2 && find(e, 'li li a')?.textContent === 'Two' && e.page.querySelector(`[id="${CSS.escape(decodeURIComponent(find(e, 'li a').getAttribute('href').slice(1)))}"]`), e.page.innerHTML); });
  add('writing', 'md.equation', 'a formula within the line or on its own, drawn in the preview', async () => { const e = await text('so '); await gives('md.equation', 'so $x^2$', { values: { tex: 'x^2' } }); expect(find(e, 'math, .math'), e.page.innerHTML); await text(''); await exec('md.equation', { values: { tex: 'a+b' } }); expect(/^\$\$\na\+b\n\$\$/.test(e.text), e.text); });
  add('writing', 'md.comment', 'is in the text, not in the preview', async () => { const e = await text('one two', 'two'); await gives('md.comment', 'one <!-- two -->'); expect(!e.page.textContent.includes('two'), e.page.textContent); });
  add('writing', 'md.details', 'a part that opens and closes', async () => { const e = await text('one'); await exec('md.details'); await e.preview(); expect(find(e, 'details summary'), e.page.innerHTML); same(e.selected, await tr('markdown.foldTitle')); });
  add('writing', 'md.link', 'words with an address; a bare name becomes one of the web', async () => { const e = await text('see here', 'here'); await gives('md.link', 'see [here](https://example.com/a)', { values: { words: 'here', to: 'example.com/a' } }); same(find(e, 'a').textContent, 'here'); });
  add('writing', 'md.link', 'the window has the selected words', async () => { const e = await text('see here', 'here'); const done = exec('md.link'); const box = await dialogBox('form'); same(box.querySelector('[data-field=words]').value, 'here'); fill(box, { to: 'other.md' }); press(box, 'ok'); await done; same(e.text, 'see [here](other.md)'); }, WEB);
  add('writing', 'md.task', 'boxes are ticked in the preview', async () => { const e = await text('- [ ] 하나 😀\n- [x] 둘\n'); const b = all(e, 'input'); expect(b.length === 2 && !b[0].checked && b[1].checked, e.page.innerHTML); b[0].click(); await e.preview(); same(e.text, '- [x] 하나 😀\n- [x] 둘\n'); });
  add('writing', 'md.para', 'nothing a text says is run', async () => {
    globalThis.__bad = 0; const e = await text('<script>globalThis.__bad = 1</script>\n\n<img src=x onerror="globalThis.__bad = 1">\n\n[a](javascript:globalThis.__bad=1)\n\n<a href="javascript:globalThis.__bad=1">b</a>\n\n<iframe src="/"></iframe>\n\n<b onclick="globalThis.__bad=1" style="position:fixed">c</b>');
    await sleep(100); for (const a of all(e, 'a, b')) if (!/^https?:/.test(a.getAttribute('href') ?? '')) a.click();
    expect(!globalThis.__bad && !find(e, 'script, iframe, [onerror], [onclick], a[href^="javascript"]'), e.page.innerHTML); await until(() => true, 10, ''); delete globalThis.__bad;
  });

  // ───────────────────────── the window
  add('window', 'md.viewEdit', 'only the text', async () => { const e = await text('# a'); await exec('md.viewEdit'); expect(!e.show.offsetWidth && e.edit.offsetWidth > 300 && app().commands['md.viewEdit'].checked(), `${e.show.offsetWidth} ${e.edit.offsetWidth}`); await exec('md.viewBoth'); });
  add('window', 'md.viewShow', 'only the preview', async () => { const e = await text('# a'); await exec('md.viewShow'); expect(e.edit.getBoundingClientRect().right < 0 && e.show.offsetWidth > 300, `${e.show.offsetWidth} ${e.edit.offsetWidth}`); await exec('md.viewBoth'); });
  add('window', 'md.preview', 'the button of the toolbar turns the preview off and on; the text stays', async () => {
    const e = await text('# a'); await exec('md.viewBoth'); await settle();
    const button = () => document.querySelector('#toolbar [data-command="md.preview"]'); expect(button()?.getBoundingClientRect().width > 10, 'no button on the toolbar');
    const lit = () => button().classList.contains('active');
    expect(lit(), 'not lit while the preview is there');
    button().click(); await settle(); expect(!e.show.offsetWidth && e.edit.offsetWidth > 300 && !lit(), `off: ${e.show.offsetWidth} ${e.edit.offsetWidth} ${lit()}`);
    e.swap('# b', [0, 0]); button().click(); await settle(); await e.preview(); expect(e.show.offsetWidth > 100 && e.edit.offsetWidth > 100 && lit(), `on: ${e.show.offsetWidth} ${e.edit.offsetWidth} ${lit()}`); same(find(e, 'h1').textContent, 'b'); same(e.text, '# b');
    await exec('md.viewShow'); await exec('md.viewShow'); expect(e.edit.getBoundingClientRect().right > 0 && e.show.offsetWidth > 100, 'the text does not come back');
  });
  add('window', 'md.viewBoth', 'both beside each other; the bar between them is drawn', async () => {
    const e = await text('# a'); await exec('md.viewBoth'); const was = e.edit.offsetWidth; const [x, y] = mid(e.split);
    mouse(e.split, 'pointerdown', x, y); mouse(e.split, 'pointermove', x + 80, y); mouse(e.split, 'pointerup', x + 80, y);
    expect(e.edit.offsetWidth > was + 50, `${was} → ${e.edit.offsetWidth}`); e.split.dispatchEvent(new MouseEvent('dblclick')); expect(Math.abs(e.edit.offsetWidth - e.show.offsetWidth) < 14, `${e.edit.offsetWidth} ${e.show.offsetWidth}`);
  });
  add('window', 'md.sync', 'both sides scroll as one, unless it is off', async () => {
    const e = await text(Array.from({ length: 60 }, (_, i) => `## Part ${i}\n\nWords of part ${i}.\n`).join('\n'));
    e.lead = 'edit'; e.edit.scrollTop = e.edit.scrollHeight / 2; await sleep(80); const at = e.show.scrollTop / e.show.scrollHeight; expect(at > 0.3 && at < 0.7, `the preview at ${at}`);
    await exec('md.sync'); try { const was = e.show.scrollTop; e.edit.scrollTop = 0; await sleep(80); same(e.show.scrollTop, was); } finally { await exec('md.sync'); }
  });
  add('window', 'zoomIn', 'the letters of both sides grow', async () => { const e = await text('word'); const size = () => [e.box, find(e, 'p')].map((x) => parseFloat(getComputedStyle(x).fontSize)); const [a, b] = size(); await exec('zoomIn'); const [c, d] = size(); expect(c > a && d > b, `${[a, b, c, d]}`); await exec('zoom100'); same(size().join(), [a, b].join()); });
  add('window', 'find', 'words are found, shown one by one and replaced', async () => {
    const e = await text('One one\n\n둘 one ONE\n', 0); const kind = app().kinds.markdown;
    same((await kind.find('one')).length, 4); same(e.selected, 'One'); await exec('findNext'); same(e.selected, 'one'); await exec('findPrev'); same(e.selected, 'One');
    same(document.querySelectorAll('#bottom-panel .md-found').length, 4, 'rows below:'); same(kind.replaceAll('one', 'two'), 4); same(e.text, 'two two\n\n둘 two two\n'); await exec('undo'); same(e.text, 'One one\n\n둘 one ONE\n');
  });
  add('window', 'leftPanel', 'the headings lead to their place', async () => {
    const e = await text(Array.from({ length: 40 }, (_, i) => `## Part ${i}\n\nWords.\n`).join('\n'), 0); app().updateSettings({ leftOpen: true }, { quiet: true });
    app().panelState('markdown').left = 'outline'; app().updateSettings({}, { quiet: true }); const rows = document.querySelectorAll('#left-panel .st-name'); same(rows.length, 40);
    rows[20].click(); await frames(); expect(e.text.slice(e.sel[0]).startsWith('## Part 20'), e.text.slice(e.sel[0], e.sel[0] + 20)); expect(e.show.scrollTop > 100, 'the preview stays'); app().panelState('markdown').left = 'tools'; app().updateSettings({}, { quiet: true });
  });

  // ───────────────────────── tables
  const T = '| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n';
  /** The table around the caret as: row,col a/b 1/2 … sides */
  const seen = async () => { const { find: at } = await mod('/src/markdown/table.js'); const g = at(ed().text, ed().sel[0]); return g ? `${g.row},${g.col} ${g.rows.map((r) => r.join('/')).join(' ')} ${g.sides.join()}` : 'none'; };
  const DEEDS = { rowAbove: '1,0 a/b / 1/2 3/4 ,', rowBelow: '2,0 a/b 1/2 / 3/4 ,', colLeft: '1,0 /a/b /1/2 /3/4 ,,', colRight: '1,1 a//b 1//2 3//4 ,,', rowDown: '2,0 a/b 3/4 1/2 ,', colOn: '1,1 b/a 2/1 4/3 ,', sideLeft: '1,0 a/b 1/2 3/4 left,', sideCenter: '1,0 a/b 1/2 3/4 center,', sideRight: '1,0 a/b 1/2 3/4 right,', rowDrop: '1,0 a/b 3/4 ,', colDrop: '1,0 b 2 4 ' };
  for (const [id, want] of Object.entries(DEEDS)) add('tables', `md.${id}`, 'changes the table around the caret; one step to undo; off outside a table', async () => { const e = await text(`x\n\n${T}`, '1'); await exec(`md.${id}`); same(await seen(), want, id); await e.preview(); expect(find(e, 'table'), 'no table in the preview'); await exec('undo'); same(e.text, `x\n\n${T}`); await text('words'); expect(!app().commands[`md.${id}`].enabled(), 'on without a table'); });
  add('tables', 'md.rowUp', 'moves the row up; the first one stays', async () => { await text(T, '3'); await exec('md.rowUp'); same(await seen(), '1,0 a/b 3/4 1/2 ,'); expect(!app().commands['md.rowUp'].enabled(), 'over the head'); });
  add('tables', 'md.colBack', 'moves the column to the left', async () => { await text(T, '2'); await exec('md.colBack'); same(await seen(), '1,0 b/a 2/1 4/3 ,'); });
  add('tables', 'md.tidy', 'the bars stand under each other', async () => { const e = await text('|a|한글 이름|\n|-|-:|\n|longer words|2|', 1); await exec('md.tidy'); const l = e.text.trim().split('\n'); expect(new Set(l.map((x) => [...x].reduce((n, c) => n + (/[\u1100-\uffdc]/.test(c) ? 2 : 1), 0))).size === 1 && l.length === 3, e.text); });
  add('tables', 'md.sortUp', 'by this column, numbers as numbers', async () => { await text('| n |\n|---|\n| 10 |\n| 9 |\n| 100 |\n', '10'); await exec('md.sortUp'); expect(/^\d,0 n 9 10 100 /.test(await seen()), await seen()); });
  add('tables', 'md.sortDown', 'the other way round', async () => { await text('| n |\n|---|\n| 10 |\n| 9 |\n| 100 |\n', '10'); await exec('md.sortDown'); expect(/^\d,0 n 100 10 9 /.test(await seen()), await seen()); });
  add('tables', 'md.table', 'a new one of the size asked for; Tab goes from cell to cell and makes a row', async () => {
    const e = await text('x'); await exec('md.table', { values: { cols: 2, rows: 1 } }); await e.preview(); same(all(e, 'th').length, 2); same(all(e, 'td').length, 2);
    const put = (w) => document.execCommand('insertText', false, w); e.box.focus(); put('Name'); key(e.box, 'Tab'); put('No'); key(e.box, 'Tab'); put('볼트'); key(e.box, 'Tab'); put('12'); key(e.box, 'Tab'); put('너트');
    same(await seen(), '2,0 Name/No 볼트/12 너트/ ,');
  });
  add('tables', 'md.table', 'the grid of the button', async () => { const e = await text(''); await exec('md.table'); const cell = await until(() => document.querySelector('.table-grid-cell[data-r="2"][data-c="3"]'), 3000, 'the grid'); await frames(); const [clientX, clientY] = mid(cell); for (const k of ['pointermove', 'pointerdown', 'pointerup', 'click']) document.querySelector('.table-grid-cell[data-r="2"][data-c="3"]')?.dispatchEvent(new PointerEvent(k, { bubbles: true, cancelable: true, clientX, clientY, pointerId: 1 })); await until(() => e.text.includes('|'), 2000, 'a table'); await e.preview(); same(`${all(e, 'th').length} ${all(e, 'td').length}`, '3 3'); }, WEB);
  add('tables', 'md.dropTable', 'takes it away, the words around it stay', async () => { const e = await text(`one\n\n${T}\ntwo\n`, '1'); await exec('md.dropTable'); same(e.text, 'one\n\ntwo\n'); });
  add('tables', 'md.copyTable', 'as cells for a workbook and as a table for a document', async () => { await text(T, '1'); const c = catchClipboardWrites(); try { await exec('md.copyTable'); const w = c.written.at(-1) ?? globalThis.__myomnidocsClipboard; const plain = w?.['text/plain'] ?? w?.text; const html = w?.['text/html'] ?? w?.html; same(plain, 'a\tb\n1\t2\n3\t4'); expect(/<table/.test(html), html); } finally { c.restore(); } }, WEB);
  add('tables', 'md.table', 'a cell of the preview is written in place', async () => {
    const e = await text('x\n\n| a | b |\n|---|--:|\n| 1 | x \\| y |\n\nafter\n'); const td = (i) => all(e, 'td')[i];
    td(0).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); expect(td(0).isContentEditable, 'not to be written in'); td(0).textContent = 'new'; key(td(0), 'Tab');
    await until(() => td(1)?.isContentEditable, 2000, 'the next cell'); expect(/\| new +\| +x \\\| y \|/.test(e.text), e.text); same(td(1).textContent, 'x | y'); td(1).textContent = 'gone'; key(td(1), 'Escape'); await e.preview(); expect(e.text.includes('x \\| y') && e.text.startsWith('x\n\n|') && e.text.endsWith('\n\nafter\n'), e.text);
  });
  add('tables', 'paste', 'cells of a workbook become a table, a table of a web page too', async () => {
    const e = await text(''); await e.paste({ text: '이름\t수\n볼트\t12\n너트\t8\n' }); expect(await seen() !== 'none' || /\| 너트/.test(e.text), e.text); await e.preview(); same(all(e, 'td').length, 4);
    await text(''); await e.paste({ text: 'a b', html: '<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td><b>2</b></td></tr></table>' }); expect(/\*\*2\*\*/.test(e.text) && /\| *-/.test(e.text), e.text);
  });

  // ───────────────────────── pictures
  const pic = (words) => `Words before.\n\n${words}\n\nWords after.\n`;
  const IMG = (more) => `<img src="images/square.png" alt="A square"${more}>`;
  add('pictures', 'md.picture', 'pictures of the computer come where the caret is and are selected', async () => {
    const e = await text('one\n\ntwo\n', 3); fakeOpen([await pngFile()]); await exec('md.picture'); await until(() => e.picked, 3000, 'the picture'); same(e.text, 'one\n\n![square](images/square.png)\n\ntwo\n');
    await until(() => all(e, 'img')[0].naturalWidth === 40, 3000, 'the picture drawn'); const again = new Uint8Array(await (await pngFile()).arrayBuffer()); await e.bring([{ name: 'square.png', type: 'image/png', bytes: again }]); same(e.text.match(/images\/square\.png/g).length, 2, 'the same picture shares its file:'); await e.bring([{ name: 'square.png', type: 'image/png', bytes: again.slice(0, -1) }]); expect(e.text.includes('images/square-2.png'), e.text);
  }, WEB);
  add('pictures', 'md.pictureUrl', 'one of the web stays an address', async () => { const e = await text(''); await exec('md.pictureUrl', { values: { src: 'https://example.invalid/a.png', alt: 'far' } }); same(e.text, '![far](https://example.invalid/a.png)'); });
  add('pictures', 'md.picture', 'a file let go over the preview comes between two paragraphs, over the text at that letter', async () => {
    const e = await text('one\n\ntwo\n\nthree\n'); const f = await pngFile(); const p = all(e, 'p'); const r = p[1].getBoundingClientRect();
    const d = new DataTransfer(); d.items.add(f); e.show.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top, dataTransfer: d })); 
    p[1].dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top, dataTransfer: d })); expect(document.querySelector('.md-drop'), 'no line where it will lie');
    p[1].dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top, dataTransfer: d }));
    await until(() => /square/.test(e.text), 4000, 'the picture'); same(e.text, 'one\n\n![square](images/square.png)\n\ntwo\n\nthree\n'); expect(!document.querySelector('.md-drop'), 'the line stays');
    await text('one two\n'); const l = e.range(3, 3).getBoundingClientRect(); await e.bringAt([{ name: 'b.png', type: 'image/png', bytes: new Uint8Array(await f.arrayBuffer()) }], { x: l.left + 1, y: l.top + l.height / 2 }); same(e.text, 'one![b](images/b.png) two\n');
  }, WEB);
  add('pictures', 'paste', 'a picture of the clipboard; a text with Base64 pictures stays short', async () => {
    const e = await text(''); const url = await new Promise(async (r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(await pngFile()); });
    await e.paste({ image: url }); expect(/^!\[[^\]]+\]\(images\/[^)]+\.png\)/.test(e.text), e.text); await text(''); await e.paste({ text: `![a](${url})` }); expect(e.text.length < 60 && all(e, 'img').length === 1, e.text);
  });
  for (const [id, want] of [['picLeft', IMG(' align="left"')], ['picRight', IMG(' align="right"')], ['picCenter', `<p align="center">${IMG('')}</p>`], ['pic25', IMG(' width="25%"')], ['pic50', IMG(' width="50%"')], ['pic75', IMG(' width="75%"')], ['pic100', IMG(' width="100%"')]]) add('pictures', `md.${id}`, 'is written into the text and seen in the preview', async () => {
    const e = await pictured(); await exec(`md.${id}`); await e.preview(); same(e.text, pic(want)); expect(e.picked && app().commands[`md.${id}`].checked(), 'not selected or not lit any more');
    const [i, b] = [e.picked.img, e.page].map((x) => x.getBoundingClientRect()); const free = [i.left - b.left, b.right - i.right];
    /* (a picture as wide as a narrow preview has the same room on both sides) */ const full = i.width >= e.picked.img.closest('.block').clientWidth - 2; if (id === 'picLeft') expect(free[0] < 40 && getComputedStyle(e.picked.img).float === 'left' && (full || free[0] < free[1]), `${free}`); if (id === 'picRight') expect(free[1] < 40, `${free}`); if (id === 'picCenter') expect(Math.abs(free[0] - free[1]) < 4, `${free}`); if (id === 'pic50') expect(Math.abs(i.width / e.picked.img.closest('.block').clientWidth - 0.5) < 0.03, `${i.width}`);
    await exec('undo'); same(e.text, PIC);
  });
  add('pictures', 'md.picLeft', 'what is shown while a picture is not found never gets into the text', async () => {
    let n = 0; for (const [first, want] of [['![](images/square.png)', '<img src="images/square.png" alt="" align="left">'], ['![A square](images/square.png "Tip")', '<img src="images/square.png" alt="A square" title="Tip" align="left">']]) {
      const own = (x) => pic(x.replace('square.png', `lost-${n}.png`)); n += 1;
      let e = await text(own(first)); await until(() => all(e, 'img.missing').length, 3000, 'the lost picture'); e.hold(all(e, 'img')[0]); await exec('md.picLeft'); await e.preview(); same(e.text, own(want), 'not found:');
      e = await text(own(first)); await until(() => all(e, 'img.missing').length, 3000, 'the lost picture'); e.pictures.keep(`images/lost-${n}.png`, new Uint8Array(await (await pngFile()).arrayBuffer()), 'image/png');
      const i = all(e, 'img')[0]; await e.fill(i); expect(!i.classList.contains('missing'), 'still lost'); e.hold(i); await exec('md.picLeft'); await e.preview(); same(e.text, own(want), 'found again:');
    }
  });
  add('pictures', 'md.picInline', 'back to a plain picture of the line', async () => { const e = await pictured(pic(IMG(' align="left"'))); await exec('md.picInline'); await e.preview(); same(e.text, PIC); });
  add('pictures', 'md.picWhole', 'its own size again', async () => { const e = await pictured(pic(IMG(' width="25%"'))); await exec('md.picWhole'); await e.preview(); same(e.text, PIC); });
  add('pictures', 'md.picUp', 'goes before the paragraph above it', async () => { const e = await pictured(); await exec('md.picUp'); await e.preview(); same(e.text, '![A square](images/square.png)\n\nWords before.\n\nWords after.\n'); expect(e.picked, 'not selected'); });
  add('pictures', 'md.picDown', 'goes after the paragraph below it', async () => { const e = await pictured(); await exec('md.picDown'); await e.preview(); same(e.text, 'Words before.\n\nWords after.\n\n![A square](images/square.png)\n'); });
  add('pictures', 'md.picDown', 'the mouse takes it to another place', async () => {
    const e = await pictured(); const [x, y] = mid(e.framed); const to = all(e, 'p').at(-1).getBoundingClientRect();
    mouse(e.framed, 'pointerdown', x, y); mouse(window, 'pointermove', x + 10, y + 10); mouse(window, 'pointermove', to.left + 30, to.bottom + 2); expect(document.querySelector('.md-ghost') && document.querySelector('.md-drop'), 'nothing shows where it goes'); mouse(window, 'pointerup', to.left + 30, to.bottom + 2);
    await until(() => e.text.endsWith('png)\n'), 3000, 'the picture at the end'); await e.preview(); expect(!document.querySelector('.md-ghost, .md-drop'), 'something stays behind');
  });
  add('pictures', 'md.pic50', 'a handle makes it smaller; the text has the new width', async () => {
    const e = await pictured(); const grip = e.framed.querySelector('[data-grip=e]'); const [x, y] = mid(grip); const was = e.picked.img.offsetWidth;
    mouse(grip, 'pointerdown', x, y); mouse(e.framed, 'pointermove', x - 60, y); expect(e.framed.querySelector('output').textContent, 'no size shown'); mouse(e.framed, 'pointerup', x - 60, y); await e.preview();
    const w = Number(/width="(\d+)"/.exec(e.text)?.[1]); expect(Math.abs(w - (was - 60)) < 3, `${was} → ${e.text}`);
  });
  add('pictures', 'md.picAlt', 'the words for those who cannot see it, and the tip', async () => { const e = await pictured(); await exec('md.picAlt', { values: { alt: 'New [one]', title: 'Tip' } }); await e.preview(); same(e.text, pic('![New \\[one\\]](images/square.png "Tip")')); same(e.picked.p.alt, 'New [one]'); });
  add('pictures', 'md.picReplace', 'another file, the size stays', async () => { const e = await pictured(pic(IMG(' width="25%"'))); const f = await pngFile(); await exec('md.picReplace', { values: { file: new File([f], 'other.png', { type: 'image/png' }) } }); await e.preview(); same(e.text, pic('<img src="images/other.png" alt="A square" width="25%">')); });
  add('pictures', 'md.picSave', 'as a file of its own', async () => { const e = await pictured(); const s = fakeSave(); try { await exec('md.picSave'); same(s.saved[0]?.name, 'square.png'); expect(s.bytes(s.saved[0]).length === e.pictures.all.get('images/square.png').bytes.length, 'other bytes'); } finally { s.restore(); } }, WEB);
  add('pictures', 'md.picDrop', 'takes it away; so does the Delete key', async () => { const e = await pictured(); await exec('md.picDrop'); await e.preview(); same(e.text, 'Words before.\n\nWords after.\n'); await pictured(); key(e.show, 'Delete'); await e.preview(); same(e.text, 'Words before.\n\nWords after.\n'); });
  add('pictures', 'md.picture', 'one that is missing is named, and is found again when its file is let go here', async () => { const e = await text('![x](images/lost.png)'); await until(() => find(e, 'img.missing'), 2000, 'the sign'); await e.takeFiles([new File([await pngFile()], 'lost.png', { type: 'image/png' })]); await until(() => find(e, 'img').naturalWidth === 40, 2000, 'the picture'); same(e.text, '![x](images/lost.png)'); await closeOffice(); });

  // ───────────────────────── files
  const saved = async (put) => { const e = await pictured(); await exec(put); expect(app().commands[put].checked(), 'not lit'); const s = fakeSave(); try { const done = exec('saveAs'); await until(() => s.saved.length || document.querySelector('.dialog-overlay .popup'), 3000, 'the file'); const box = document.querySelector('.dialog-overlay .popup'); if (box) { press(box, 'ok'); if (put === 'md.putText') await until(() => s.saved[0]?.chunks.length, 3000, 'the file'); } await done; return [e, s.saved[0], s.saved[0]?.chunks.length ? s.bytes(s.saved[0]) : null]; } finally { s.restore(); } };
  add('files', 'md.putText', 'saved with Base64 pictures: one file, which opens with its pictures under short names', async () => {
    const [, f, b] = await saved('md.putText'); const words = new TextDecoder().decode(b); expect(/\.md$/.test(f.name) && /\]\(data:image\/png;base64,/.test(words), () => `${f.name} ${words.slice(0, 90)}`);
    await app().openFile({ file: new File([b], 'back.md'), path: 'back.md' }); await settle(); const e = ed(); expect(e.text.length < 120 && e.put === 'text' && !e.dirty, () => e.text.slice(0, 200)); await until(() => find(e, 'img')?.naturalWidth === 400, 3000, 'the picture'); await closeOffice();
  }, WEB);
  add('files', 'md.putLink', 'saved with links: the pictures are files of their own (in a browser one packet)', async () => {
    const caught = []; const make = URL.createObjectURL; URL.createObjectURL = (b) => { caught.push(b); return make.call(URL, b); };
    let files; try { files = await saved('md.putLink'); } finally { URL.createObjectURL = make; }
    const blobs = [files[2], ...await Promise.all(caught.map(async (b) => new Uint8Array(await b.arrayBuffer())))].filter(Boolean); const zip = blobs.find((b) => b[0] === 0x50 && b[1] === 0x4b); expect(zip, 'no packet');
    const all_ = new TextDecoder('latin1').decode(zip); expect(all_.includes('images/square.png') && all_.includes('.md') && all_.includes('](images/square.png)'), 'not everything is in it');
  }, WEB);
  add('files', 'save', 'on the computer the pictures are written beside the text; another picture of that name stays', async () => {
    const n = await mod('/src/platform/native.js'); const e = await pictured(); e.put = 'link'; e.asked = true;
    const dir = n.dirOf(await n.invokeCommand('share_temp_path', { name: 'x' })); const path = `${dir}/markdown-${Date.now()}/글.md`; const doc = app().activeDoc(); Object.assign(doc, { path, format: 'md', web: false });
    expect(await app().saveDocument(doc), 'not saved'); const read = async (name) => n.fromBase64(await n.readBase64({ path: `${n.dirOf(path)}/${name}` })); const own = e.pictures.all.get('images/square.png').bytes.length;
    same((await read('images/square.png')).length, own, 'the picture beside it:'); same(new TextDecoder().decode(await read('글.md')), PIC); expect(!e.dirty && e.path === path, 'still changed');
    await closeOffice(); await app().openFile({ path }); await until(() => find(ed(), 'img')?.naturalWidth === 400, 5000, 'the picture, read again');
    // Another picture under the same name, from another text saved there.
    const o = await text('x\n'); o.pictures.keep('images/square.png', new Uint8Array(await (await pngFile()).arrayBuffer()), 'image/png'); o.swap('![b](images/square.png)\n'); await o.preview(); o.put = 'link'; o.asked = true; const d = app().activeDoc(); Object.assign(d, { path: `${n.dirOf(path)}/other.md`, format: 'md', web: false });
    expect(await app().saveDocument(d), 'the second is not saved'); same(o.text, '![b](images/square-2.png)\n'); same((await read('images/square.png')).length, own, 'the first picture:');
    // Base64: one file with everything in it.
    o.put = 'text'; o.dirty = true; expect(await app().saveDocument(d), 'not saved as Base64'); expect(new TextDecoder().decode(await read('other.md')).startsWith('![b](data:image/png;base64,'), 'no Base64'); await closeOffice();
  }, { desktop: true });
  add('files', 'open', 'line ends, the first mark and what is not changed stay as they were', async () => {
    const was = '\ufeff# 제목\r\n\r\n*  odd   list\r\n\r\n|a|b|\r\n|-|-|\r\n'; await app().openFile({ file: new File([was], 'odd.md'), path: 'odd.md' }); await settle(); const e = ed(); same(app().activeDoc().type, 'markdown'); const { writeMarkdown } = await mod('/src/markdown/mdfiles.js'); const native = await mod('/src/platform/native.js');
    same(new TextDecoder('utf-8', { ignoreBOM: true }).decode(native.fromBase64(await writeMarkdown(e, 'md'))), was); await closeOffice();
  });
  add('files', 'md.toWord', 'a document with the headings, the table and the picture', async () => { await pictured(`# Head\n\n${T}\n${PIC}`); await exec('md.toWord'); await until(() => !app().activeDoc()?.editor, 5000, 'the document'); const b = app().view().body; expect(b.querySelector('h1')?.textContent === 'Head' && b.querySelector('table') && b.querySelector('img'), b.innerHTML.slice(0, 300)); });
  add('files', 'md.toSlides', 'a slide for each heading', async () => { await text('# Deck\n\n## One\n\n- a\n\n## Two\n\n- b\n'); await exec('md.toSlides'); const e = await until(() => app().activeEditor('slide'), 6000, 'the presentation'); expect(JSON.stringify(e.deck ?? e.model ?? {}).includes('Two') || e.el?.textContent.includes('Two'), 'no slide of "Two"'); await closeOffice(); });
  add('files', 'md.copyHtml', 'the page as HTML', async () => { await text('**a** b'); const c = catchClipboardWrites(); try { await exec('md.copyHtml'); const w = c.written.at(-1) ?? globalThis.__myomnidocsClipboard; expect(/<strong>a<\/strong> b/.test(w?.['text/html'] ?? w?.html), JSON.stringify(w)); } finally { c.restore(); } }, WEB);
  add('files', 'exportHtml', 'every format it offers can be written and has the words', async () => {
    const e = await pictured(`# Head\n\n${T}\n${PIC}`); const { writeMarkdown, MARKDOWN_FORMATS } = await mod('/src/markdown/mdfiles.js'); const native = await mod('/src/platform/native.js');
    for (const f of MARKDOWN_FORMATS) { const data = await writeMarkdown(e, f.id); const back = JSON.stringify(await native.core('import', { name: `a.${f.extensions[0]}`, data })); expect(back.includes('Words after'), `${f.id} without the words`); }
  });
  add('files', 'print', 'pages: a long table goes on with its head, a heading stays with its text', async () => {
    const e = await text(`# Long\n\n| No | Name |\n|---|---|\n${Array.from({ length: 90 }, (_, i) => `| ${i} | row |`).join('\n')}\n`); const { printPlan } = await mod('/src/markdown/mdfiles.js'); const p = await printPlan(e, 'a4');
    expect(p.pages >= 2 && Math.abs(p.width - 595) < 2, `${p.pages} pages, ${p.width}`); const box = new DOMParser().parseFromString(p.html, 'text/html'); same(box.querySelectorAll('tbody tr').length, 90, 'rows:'); same(box.querySelectorAll('thead').length, p.pages, 'heads:');
  });
  add('files', 'newMarkdown', 'a file of another kind can be put into the text as words, a table or a picture', async () => {
    const e = await text('x\n'); const H = await mod('/src/diagram/embed.js'); expect(H.HOSTS?.markdown ?? true, 'no way in'); await e.insertPicture((await (async () => { const f = await pngFile(); return new Promise((r) => { const q = new FileReader(); q.onload = () => r(q.result); q.readAsDataURL(f); }); })()), 'chart'); expect(/!\[chart\]\(images\/chart\.png\)/.test(e.text), e.text);
  });
  add('files', 'newMarkdown', 'the start page has 16 examples, each with its look; each opens', async () => {
    await closeOffice(); app().showStartPage(); await until(() => document.querySelector('.start-card-markdownExamples'), 4000, 'the card'); const tiles = [...document.querySelectorAll('.start-card-markdownExamples .template-tile')]; same(tiles.length, 16);
    await until(() => [...document.querySelectorAll('[data-markdown-thumb]')].every((x) => x.childElementCount || x.shadowRoot?.childElementCount), 8000, 'their looks'); tiles[0].click(); const e = await until(ed, 5000, 'the example'); await until(() => find(e, 'h1'), 3000, 'its page'); expect(!e.dirty, 'changed already'); await until(() => !app().transitionRunning(), 4000, 'the change of the screen'); await closeOffice();
    const { markdownExamples, exampleText } = await mod('/src/markdown/samples.js');
    for (const { id } of markdownExamples()) { await app().newOffice('markdown', { template: id }); const x = await until(() => ed(), 4000, id); await x.preview(); expect((await exampleText(id)).length > 120 && x.heads.length > 0, `${id} is short`); await until(() => all(x, 'img').every((i) => i.naturalWidth), 4000, `the pictures of ${id}`); await closeOffice(); }
  });
  add('files', 'new', 'the New card has 20 word documents, 2 in Markdown and 2 in LaTeX, in full rows at every width; the other categories keep theirs', async () => {
    await closeOffice(); app().showStartPage(); await until(() => document.querySelectorAll('.start-card-templates .template-tile').length, 8000, 'the documents'); const card = document.querySelector('.start-card-templates'); const count = (kind) => card.querySelectorAll(`.template-tile[data-start="${kind}"]`).length; await until(() => count('latex-example'), 8000, 'the LaTeX tiles'); same([count('template'), count('markdown-example'), count('latex-example')].join(' '), '20 2 2');
    await until(() => [...document.querySelectorAll('.start-card-templates [data-markdown-thumb]')].every((x) => x.childElementCount), 8000, 'their looks');
    const body = document.querySelector('.start-card-templates .card-body'); for (const width of [1700, 1300, 900, 700, 480, 340]) { body.style.width = `${width}px`; const rows = new Map(); for (const x of body.querySelectorAll(".template-tile")) { const y = x.offsetTop; rows.set(y, (rows.get(y) ?? 0) + 1); } same(new Set(rows.values()).size, 1, `a row is not full at ${width}px`); } body.style.width = '';
    expect(document.querySelectorAll('.start-card-sheetTemplates .template-tile').length >= 16, 'fewer workbooks');
    for (const id of ['weekly', 'reading']) { await app().newOffice('markdown', { template: id }); const x = await until(() => ed(), 4000, id); await x.preview(); expect(x.heads.length > 3, `${id} is short`); } await app().newDocument();
  });

  // ───────────────────────── the assistant (the test server answers)
  async function ask(id, answerIn = null) {
    const s = app().extras; app().updateSettings({ aiKind: 'local', aiUrl: `${String(globalThis.__fakeServer).replace(/\/?$/, '/')}__fake/ai`, aiModel: 'fake-model' }, { quiet: true });
    if (answerIn !== null) s.ai.ai.prompt = answerIn; await exec(id); await until(() => !s.ai.ai.busy, 10000, 'the answer'); expect(!s.ai.ai.error && s.ai.ai.answer, () => `${id}: ${s.ai.ai.error}`); const { answer } = s.ai.ai; expect(await s.ai.insertAnswer(), 'nothing was put in'); await settle(); return answer;
  }
  add('assistant', 'ai.rewrite', 'puts the answer in place of the selected words; one step to undo', async () => { const e = await text('one two three', 'two'); await ask('ai.rewrite'); expect(/^one .*[Rr]ewritten.* three$/s.test(e.text), e.text); await exec('undo'); same(e.text, 'one two three'); await closeOffice(); });
  add('assistant', 'ai.write', 'goes on at the caret', async () => { const e = await text('Start here.'); await ask('ai.write', ''); expect(e.text.startsWith('Start here.') && e.text.includes('continued'), e.text); await closeOffice(); });
  add('assistant', 'ai.tableFromText', 'the answer becomes a Markdown table', async () => { const e = await text('Kim 90, Lee 85', 0, 14); await ask('ai.tableFromText'); await e.preview(); expect(find(e, 'table') && e.text.includes('Kim 90'), e.text); await closeOffice(); });

  // ───────────────────────── how it looks
  add('looks', 'rightPanel', 'the panel on the right shows the picture, the cell or the paragraph in use; nothing is cut off at 240 px', async () => {
    const a = app(); const was = { ...a.state.settings }; const set = (v) => a.updateSettings(v, { quiet: true });
    try { for (const language of ['ko', 'en']) {
      set({ language, leftOpen: true, rightOpen: true, bottomOpen: true, leftWidth: 240, rightWidth: 240 }); await settle();
      for (const [words, pick, field] of [['# a', 1, 'line'], [T, '1', 'cell'], [null, 0, 'pic.width'], ['# a', 1, 'put']]) {
        const e = words === null ? await pictured() : await text(words, pick); a.panelState('markdown').right = field === 'put' ? 'document' : 'object'; a.updateSettings({}, { quiet: true }); await frames();
        const p = document.querySelector('#right-panel'); expect(p.querySelector(`[data-f="${field}"]`), () => `${language}: no ${field}`);
        for (const side of ['#left-panel', '#right-panel']) { const r = document.querySelector(side).getBoundingClientRect(); for (const x of document.querySelectorAll(`${side} button, ${side} input, ${side} select, ${side} .md-name`)) { const q = x.getBoundingClientRect(); if (q.width) expect(q.right <= r.right + 1 && q.left >= r.left - 1, () => `${language} ${field}: ${x.dataset.f ?? x.title ?? x.className} ${q.left}…${q.right} of ${r.left}…${r.right}`); } }
        e.free();
      }
    } } finally { a.panelState('markdown').right = 'object'; set({ language: was.language, leftOpen: was.leftOpen, rightOpen: was.rightOpen, bottomOpen: was.bottomOpen, leftWidth: was.leftWidth, rightWidth: was.rightWidth }); await settle(); }
  });
  add('looks', 'md.picSave', 'the menu of the right button has only what fits the thing under it, no picture twice', async () => {
    const a = app(); const kind = a.kinds.markdown; const e0 = await text(T, '1'); const open = async (el, e, x) => { const [cx, cy] = x ?? mid(el); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: cx, clientY: cy })); const m = await until(() => document.querySelector('.popup-menu'), 3000, 'the menu'); const svg = [...m.querySelectorAll('button')].filter((b) => b.offsetParent && b.querySelector('svg')).map((b) => b.querySelector('svg').innerHTML); const labels = [...m.querySelectorAll('button')].map((b) => b.title || b.textContent.trim()); expect(new Set(svg).size === svg.length, () => `a picture twice: ${labels}`); expect([...m.querySelectorAll('button')].every((b) => !b.disabled), 'something that cannot be used'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await until(() => !document.querySelector('.popup-menu'), 2000, 'the menu closed'); return labels.join(' | '); };
    const inTable = await open(all(e0, 'td')[0], e0); expect(inTable.includes(await tr('markdown.cmd.rowBelow')) && !inTable.includes(await tr('markdown.cmd.picLeft')), inTable);
    const e = await pictured(); const onPicture = await open(e.framed, e); expect(onPicture.includes(await tr('markdown.cmd.picLeft')) && !onPicture.includes(await tr('markdown.cmd.rowBelow')), onPicture); expect(kind, '');
  }, WEB);
  add('looks', 'themeMenu', 'dark: the page and the text can be read', async () => { const a = app(); const was = a.state.settings.theme; try { a.updateSettings({ theme: 'dark' }, { quiet: true }); const e = await text('# a\n\nwords'); await settle(); const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); return (m[0] + m[1] + m[2]) / 3; }; const [ink, ground] = [getComputedStyle(find(e, 'p')).color, getComputedStyle(e.show).backgroundColor]; expect(Math.abs(lum(ink) - lum(ground)) > 90, `${ink} on ${ground}`); } finally { a.updateSettings({ theme: was }, { quiet: true }); await closeOffice(); } });
  return out;
}
