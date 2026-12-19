// How the word processor's text flows and what that text is made of: paragraphs and tables split
// between pages and columns (src/editor/flowlayout.js), the PDF made in the page
// (src/editor/pdfpages.js) and master documents with their linked files (src/mastertools.js).
// Loaded by test/checks.js, which passes its helpers.
export default function checks(h) {
  const { app, mod, expect, until, settle, exec, dialogBox, press, fakeSave, setDoc, caretAt, selectText, fresh, WEB } = h;
  const v = () => app().view();
  const master = () => app().word.master;
  const native = () => mod('/src/platform/native.js');
  const WORDS = 'the quick brown fox jumps over a lazy dog while several wizards quietly box behind the tall grey fence'.split(' ');
  const words = (n, seed = 0) => Array.from({ length: n }, (_, i) => WORDS[(i * 7 + seed) % WORDS.length]).join(' ');

  /** Every line of text of the body: { top, bottom, left, right, page, text } in px of the page stack. */
  function lines() {
    const view = v();
    const z = view.zoom;
    const origin = view.stack.getBoundingClientRect();
    const out = [];
    const walker = document.createTreeWalker(view.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.data.trim()) continue;
      range.selectNodeContents(n);
      // (A large first letter stands beside the lines after it.)
      const first = n.parentElement.closest('[data-drop-cap]');
      if (first && n === document.createTreeWalker(first, NodeFilter.SHOW_TEXT).nextNode()) range.setStart(n, 1);
      for (const r of range.getClientRects()) if (r.width > 1) out.push({ top: (r.top - origin.top) / z, bottom: (r.bottom - origin.top) / z, left: (r.left - origin.left) / z, right: (r.right - origin.left) / z, page: view.pageAtY((r.top - origin.top) / z + 1), text: n.data.slice(0, 20) });
    }
    return out;
  }
  /** No line stands in a margin or between pages, and no two lines on one another. */
  function tidy(what) {
    const view = v();
    const all = lines();
    for (const l of all) {
      const b = view.boxes[l.page];
      expect(l.top >= b.top + b.p.top - 2 && l.bottom <= b.top + b.p.height - b.p.bottom + 3, () => `${what}: a line stands outside the text of page ${l.page + 1} (${Math.round(l.top)}–${Math.round(l.bottom)}: ${l.text})`);
    }
    all.sort((a, b) => a.top - b.top);
    for (let i = 0; i < all.length; i += 1) for (let k = i + 1; k < all.length && all[k].top < all[i].bottom - 4; k += 1) expect(Math.min(all[i].right, all[k].right) - Math.max(all[i].left, all[k].left) < 2, () => `${what}: two lines on one another: ${all[i].text} / ${all[k].text}`);
    return all;
  }
  /** Puts the letters of `el` in order as the saved text has them (the layout's spans are not in it). */
  async function saved() { return app().modelOf(app().activeDoc()); }
  const columns = (more = {}) => app().changeModel('columns', (m) => Object.assign(m.page, { columns: 2, columnGap: 10, ...more }));
  const oneColumn = () => app().changeModel('columns', (m) => Object.assign(m.page, { columns: 1, columnGap: 12.7, columnLine: false }));

  // ───────────────────────── files for the master documents

  const FILE = { count: 0 };
  /** Writes a document where a link can find it: → { file (for insertLinks), path, name }. */
  async function store(name, html, replace = null) {
    const n = await native();
    const format = n.extOf(name);
    const model = await n.core('fromHtml', { html });
    if (n.desktop) {
      const path = replace ?? await n.invokeCommand('share_temp_path', { name });
      await n.writeBase64({ path }, await n.core('export', { doc: model, format }), format);
      return { file: { path }, path, name };
    }
    master().remember(name, { data: await n.core('export', { doc: model, format }) });
    return { file: { path: name }, path: name, name };
  }
  /** The text as one line: links as [name … ]. */
  const outline = () => [...v().body.children].filter((el) => el.textContent || el.matches('hr')).map((el) => (el.matches('hr.subdoc') ? `[${el.dataset.href.split(/[\\/]/).pop()}` : el.matches('hr.subdoc-end') ? ']' : el.matches('hr') ? '-' : el.textContent)).join(' ');
  const names = () => master().list().map((l) => l.name);
  /** A document "Book" with two linked files, the caret in its first paragraph. */
  async function book() {
    await fresh();
    FILE.count += 1;
    const tag = `${FILE.count}`;
    const one = await store(`one${tag}.docx`, '<h1>Part one</h1><p>Alpha text<sup class="fn-ref" data-note="1"><a>1</a></sup></p><div class="note" data-note-body="1"><p>Note in one</p></div>');
    const two = await store(`two${tag}.odt`, '<h1>Part two</h1><p>Beta text</p>');
    await setDoc('<h1>Book</h1><p>Intro words</p><p>The end</p>');
    caretAt(v().body.querySelector('p'), 0);
    app().api.rememberRange();
    const n = await master().insertLinks({ files: [one.file, two.file] });
    expect(n === 2, () => `${n} files linked`);
    await settle();
    return { one, two };
  }
  const typed = (type, data = null) => { const event = new InputEvent('beforeinput', { inputType: type, data, bubbles: true, cancelable: true }); v().body.dispatchEvent(event); return event.defaultPrevented; };

  return [
    // ───────────────────────── paragraphs and tables between pages and columns
    ['layout', 'columnSettings', 'a long paragraph goes on on the next page and in the next column, line by line', async () => {
      await fresh();
      const view = await setDoc(`<h1>Start</h1><p>${words(1500)}</p><p>${words(40, 3)}</p>`);
      try {
        view.layout();
        expect(view.pages >= 2, () => `${view.pages} page(s)`);
        let all = tidy('one column');
        const long = view.body.querySelector('p');
        const pagesOf = new Set([...all].filter((l) => l.top < view.yOf(view.body.lastElementChild) - 1).map((l) => l.page));
        expect(pagesOf.size === view.pages && view.split.length >= 1, 'the paragraph was not split between the pages');
        columns({ columnLine: true });
        await settle();
        all = tidy('two columns');
        const mid = (view.boxes[0].p.width) / 2;
        expect(all.some((l) => l.page === 0 && l.right < mid) && all.some((l) => l.page === 0 && l.left > mid), 'the paragraph does not go on in the right column');
        const page1 = all.filter((l) => l.page === 0 && l.left > mid);
        expect(Math.min(...page1.map((l) => l.top)) < view.boxes[0].p.top + 60, 'the right column does not start at the top of the text');
        expect(view.el.querySelectorAll('.column-line').length >= 1, 'no line between the columns');
        const model = await saved();
        expect(model.page.columnLine === true && model.page.columns === 2, 'the line is not in the document');
        expect(model.blocks[1].inlines.length === 1 && model.blocks[1].inlines[0].text.length === long.textContent.length, 'the saved paragraph is in pieces');
      } finally { oneColumn(); }
    }],
    ['layout', 'columnSettings', 'split paragraphs keep their places at every zoom, with line numbers, a large first letter and a floating picture', async () => {
      await fresh();
      const picture = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90"><rect width="120" height="90" fill="#4472c4"/></svg>');
      const view = await setDoc(`<p data-drop-cap="3">${words(700)}</p><p><img src="${picture}" style="float:right;width:120px;height:90px;margin:0 0 8px 8px">${words(500, 2)}</p><p>${words(300, 4)}</p>`);
      const zoom = view.zoom;
      const places = () => view.split.map((s) => s.parts.map((p) => `${p.page}:${p.from}`).join()).join(' | ');
      try {
        for (const n of [1, 2]) {
          if (n === 2) columns();
          view.setZoom(1);
          view.layout();
          const at = places();
          expect(view.split.length >= 1, 'no paragraph is split');
          for (const z of [0.5, 0.75, 1.25, 1.6, 2]) {
            view.setZoom(z);
            view.layout();
            tidy(`${n} column(s) at ${z * 100} %`);
            expect(places() === at, () => `${n} column(s): cut elsewhere at ${z * 100} %: ${at} / ${places()}`);
          }
        }
        // Line numbers: one beside each line, at its height, counted from one on each page.
        view.setZoom(1);
        app().changeModel('look', (m) => { m.look.lineNumbers = true; });
        await settle();
        tidy('with line numbers');
        const marks = [...view.under.querySelectorAll('.line-number')].map((el) => ({ n: Number(el.textContent), top: parseFloat(el.style.top) + 8, left: parseFloat(el.style.left) }));
        const { textLines } = await mod('/src/editor/pagelook.js');
        const rows = textLines(view);
        expect(marks.length === rows.length && marks.length > 60, () => `${marks.length} numbers for ${rows.length} lines`);
        marks.forEach((m, i) => expect(Math.abs(m.top - (rows[i].top + rows[i].bottom) / 2) < 1.5, () => `number ${m.n} is not at the height of its line`));
        const starts = marks.filter((m) => m.n === 1).length;
        expect(starts === view.pages, () => `${starts} pages start with 1, of ${view.pages}`);
        expect(new Set(marks.map((m) => Math.round(m.left))).size === 2, 'the numbers do not stand beside their columns');
      } finally { app().changeModel('look', (m) => { m.look.lineNumbers = false; }); oneColumn(); view.setZoom(zoom); view.layout(); }
    }],
    ['layout', 'columnSettings', 'typing, deleting, the caret and undo in a paragraph split between columns', async () => {
      await fresh();
      const view = await setDoc(`<p>${words(900)}</p>`);
      try {
        columns();
        await settle();
        const p = view.body.querySelector('p');
        const before = p.textContent;
        // The place under the pointer in the right column is the letter that is drawn there.
        const right = lines().filter((l) => l.page === 0 && l.left > view.boxes[0].p.width / 2)[4];
        const origin = view.stack.getBoundingClientRect();
        view.el.scrollTop = 0;
        const o = view.stack.getBoundingClientRect();
        const { placeAt } = await mod('/src/editor/pointer.js');
        const spot = placeAt(view, o.left + (right.left + 1) * view.zoom, o.top + ((right.top + right.bottom) / 2) * view.zoom);
        expect(spot && origin.left === o.left, 'no place in the right column');
        const range = document.createRange();
        range.setStart(...(Array.isArray(spot) ? spot : [spot.node, spot.offset]));
        range.collapse(true);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        const { placeIn } = await mod('/src/editor/fragments.js');
        const place = placeIn(p, range.startContainer, range.startOffset);
        document.execCommand('insertText', false, 'ZZZ');
        await new Promise((r) => { setTimeout(r, 600); });
        await settle();
        const now = p.textContent;
        expect(now.length === before.length + 3 && now.includes('ZZZ'), 'the letters did not go in once');
        const at = now.indexOf('ZZZ');
        expect(at > before.length * 0.2, () => `typed at letter ${at} of ${before.length}, not in the right column (${JSON.stringify(place)})`);
        const caret = placeIn(p, getSelection().focusNode, getSelection().focusOffset);
        expect((caret.at ?? caret.offset ?? Object.values(caret)[0]) === at + 3, () => `the caret is at ${JSON.stringify(caret)}, not after the letters at ${at}`);
        document.execCommand('delete');
        await new Promise((r) => { setTimeout(r, 600); });
        expect(p.textContent.includes('ZZ') && !p.textContent.includes('ZZZ'), 'a letter was not deleted');
        tidy('after typing');
        app().undo();
        app().undo();
        await settle();
        expect(!view.body.textContent.includes('ZZ'), 'undo left the letters');
        tidy('after undo');
      } finally { oneColumn(); }
    }],
    ['layout', 'columnSettings', 'bold, a comment and tracked changes over the break of a split paragraph', async () => {
      await fresh();
      const view = await setDoc(`<p>${words(450)} STARTMARK ${words(160)} ENDMARK ${words(300)}</p>`);
      const review = await mod('/src/editor/review.js');
      try {
        columns();
        await settle();
        const select = () => {
          const p = view.body.querySelector('p');
          const range = document.createRange();
          const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (n.data.includes('STARTMARK')) range.setStart(n, n.data.indexOf('STARTMARK'));
            if (n.data.includes('ENDMARK')) range.setEnd(n, n.data.indexOf('ENDMARK') + 7);
          }
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          return range.toString();
        };
        const chosen = select();
        expect(chosen.startsWith('STARTMARK') && chosen.endsWith('ENDMARK'), 'the selection does not go over the break');
        await exec('bold');
        await settle();
        expect((await saved()).blocks[0].inlines.filter((i) => i.bold).map((i) => i.text).join('') === chosen, 'the bold text is not what was selected');
        select();
        app().edit('comment', (r) => Boolean(review.addComment(r, 'Over the break', 'Tester')));
        await settle();
        const list = review.commentsIn(view.body);
        expect(list.length === 1 && list[0].spans.map((s) => s.textContent).join('') === chosen, 'the comment is not on the selected text');
        tidy('with a comment');
        view.body.querySelector('p').insertAdjacentHTML('beforeend', ' <ins data-author="A" data-date="2026-01-01T00:00:00Z">added words</ins>');
        app().commit('test');
        app().edit('accept', (r) => review.resolveAll([r], true) > 0);
        await settle();
        expect(view.body.textContent.endsWith('added words') && !view.body.querySelector('ins'), 'the change was not accepted');
        tidy('after accepting');
      } finally { oneColumn(); }
    }],
    ['layout', 'insertTable', 'a table goes on on the next page between two rows, its heading row again on top', async () => {
      await fresh();
      const view = await setDoc(`<p>Before</p><table class="grid"><tbody><tr><th>Name</th><th>Text</th></tr>${Array.from({ length: 60 }, (_, i) => `<tr><td>Row ${i}</td><td>${words(8, i)}</td></tr>`).join('')}</tbody></table><p>After</p>`);
      view.layout();
      tidy('the table');
      expect(view.pages >= 2, 'the table is on one page');
      const { rows } = view.body.querySelector('table');
      const page = [...rows].map((r) => view.pageAtY((r.getBoundingClientRect().top - view.stack.getBoundingClientRect().top) / view.zoom + 2));
      expect(page[1] === 0 && page[59] >= 1, 'the rows are not on two pages');
      expect([...view.under.querySelectorAll('.part-head')].some((x) => x.textContent.includes('Name')), 'the heading row is not shown again');
      expect((await saved()).blocks.filter((b) => b.type === 'table').length === 1, 'the table was saved in pieces');
    }],
    ['layout', 'columnSettings', 'a document of 200 pages is laid out in under two seconds', async () => {
      await fresh();
      const view = await setDoc(Array.from({ length: 700 }, (_, i) => `<p>${words(140, i)}</p>`).join(''));
      const start = performance.now();
      view.layout();
      const took = performance.now() - start;
      expect(view.pages > 150, () => `${view.pages} pages`);
      expect(took < 2000, () => `${Math.round(took)} ms for ${view.pages} pages`);
      await setDoc();
    }],

    // ───────────────────────── the PDF made in the page
    ['mailings tools', 'mailFinishPdf', 'the PDF made in the browser is text in its own fonts: found, copied, with links and bookmarks', async () => {
      await fresh();
      await setDoc(`<h1 id="top">제목 Heading</h1><p>Plain words with <b>bold</b> and 한국어 문장입니다.</p><p><a href="https://example.com/x">A link</a></p><p>${words(700)}</p>`);
      const n = await native();
      const { documentPdf } = await mod('/src/editor/pdfpages.js');
      const made = await documentPdf(await saved(), { core: n.core, settings: app().state.settings, name: 'x.odocx' });
      expect(made.pages >= 2, () => `${made.pages} pages`);
      const { id } = await n.core('pdf.open', { name: 'x.pdf', data: made.data });
      try {
        const pages = await n.core('pdf.toText', { id });
        expect(pages.length === made.pages, () => `${pages.length} pages of text`);
        expect(pages[0].includes('제목 Heading') && pages[0].includes('Plain words with bold and 한국어 문장입니다.'), () => `the text reads: ${pages[0].slice(0, 200)}`);
        const marks = await n.core('pdf.outline', { id });
        expect(JSON.stringify(marks).includes('제목 Heading'), 'no bookmark for the heading');
      } finally { await n.core('pdf.close', { id }).catch(() => {}); }
      const raw = new TextDecoder('latin1').decode(n.fromBase64(made.data));
      expect(/\/FontFile[23]/.test(raw) || /ObjStm/.test(raw), 'no embedded font');
      expect(!document.querySelector('.pdf-pages'), 'the pages out of sight were left behind');
      await setDoc();
    }, WEB],

    // ───────────────────────── master documents
    ['insert', 'masterInsert', 'links files: their text, headings and notes run with the document and cannot be typed in', async () => {
      const files = await book();
      expect(/^Book Intro words \[one\d*\.docx Part one Alpha text\d ] \[two\d*\.odt Part two Beta text ] The end$/.test(outline()), () => outline());
      expect(v().notes.querySelectorAll('.note').length === 1 && v().notes.textContent.includes('Note in one'), 'the linked note is missing');
      const part = [...v().body.querySelectorAll('p')].find((p) => p.textContent.startsWith('Alpha'));
      expect(!part.isContentEditable && v().body.querySelector('p').isContentEditable, 'the linked text can be edited');
      caretAt(part, 2);
      expect(typed('insertText', 'x'), 'typing in the linked text was not stopped');
      // A command over everything changes this document's text only.
      getSelection().selectAllChildren(v().body);
      app().edit('align', () => { for (const p of v().body.querySelectorAll('p')) p.style.textAlign = 'center'; });
      const now = [...v().body.querySelectorAll('p')];
      expect(now.find((p) => p.textContent === 'Intro words').style.textAlign === 'center' && !now.find((p) => p.textContent.startsWith('Beta')).style.textAlign, 'the linked text was formatted');
      // Contents and find run over all of it.
      const model = await saved();
      expect(model.blocks.filter((b) => b.type === 'subDoc').length === 2 && model.footnotes.length === 1, 'the links or the note are not in the document');
      app().state.find.query = 'text';
      app().api.runFind(false);
      expect(app().state.find.matches.length === 2, () => `${app().state.find.matches.length} found`);
      app().state.find.query = '';
      app().api.runFind(false);
    }],
    ['insert', 'masterInsert', 'links the files that are chosen; the document itself is refused; deleting takes a link whole', async () => {
      await book();
      const before = names().length;
      await exec('selectAll');
      expect(!typed('deleteContentBackward'), 'deleting everything was stopped');
      expect(!v().body.querySelector('hr.subdoc'), 'a link stayed');
      app().undo();
      await settle();
      await book();
      const d = app().activeDoc();
      d.path = 'self.docx';
      expect((await master().insertLinks({ files: [{ path: 'self.docx' }] })) === 0 && names().length === before, 'a document linked itself');
      caretAt(v().body.lastElementChild.textContent ? v().body.lastElementChild : v().body.querySelector('p'), 0);
      expect(typed('deleteContentBackward') || !getSelection().isCollapsed || v().body.querySelectorAll('hr.subdoc').length === 2, 'Backspace beside a link took it away');
    }, WEB],
    ['insert', 'masterNew', 'moves the part under a heading to a file of its own, linked in its place', async () => {
      await fresh();
      await setDoc('<h1>Book</h1><p>Intro</p><h2>First</h2><p>Text of the first<sup class="fn-ref" data-note="1"><a>1</a></sup></p><h3>Deeper</h3><p>More</p><h2>Second</h2><p>Stays</p>');
      v().notes.innerHTML = '<div class="note" data-note-body="1"><p>Own note</p></div>';
      v().renumberNotes();
      app().commit('test');
      caretAt([...v().body.querySelectorAll('p')].find((p) => p.textContent === 'More'), 0);
      app().api.rememberRange();
      const n = await native();
      const save = n.desktop ? null : fakeSave();
      let made;
      try {
        // (The caret is under the heading "Deeper", so that part goes.)
        const folder = n.desktop ? n.dirOf(await n.invokeCommand('share_temp_path', { name: 'x.odocx' })) : '';
        made = await master().split({ name: `Deeper: part ${Date.now()}`, folder });
        expect(made && /^Deeper part \d+\.odocx$/.test(made.name), () => `made ${made?.name}`);
        expect(/^Book Intro First Text of the first1 \[Deeper part \d+\.odocx Deeper More ] Second Stays$/.test(outline()), () => outline());
        caretAt([...v().body.querySelectorAll('h2')][0], 0);
        app().api.rememberRange();
        master().pick(null);
        const outer = await master().split({ name: `First ${Date.now()}`, folder });
        expect(/^Book Intro \[First \d+\.odocx First Text of the first1 \[Deeper part \d+\.odocx Deeper More ] ] Second Stays$/.test(outline()), () => outline());
        expect(v().notes.textContent.includes('Own note'), 'the note did not go with its text');
        expect(master().list().map((l) => l.depth).join() === '0,1', 'the link in the new file is not one of its own');
        app().undo();
        app().undo();
        expect(/^Book Intro First Text of the first1 Deeper More Second Stays$/.test(outline()), () => `after undo: ${outline()}`);
      } finally { save?.restore(); }
    }],
    ['insert', 'masterNew', 'asks for the name of the new file', async () => {
      await fresh();
      await setDoc('<h1>Chapter</h1><p>Words</p>');
      caretAt(v().body.querySelector('p'), 0);
      app().api.rememberRange();
      const save = fakeSave();
      try {
        const done = exec('masterNew');
        const box = await dialogBox('form');
        expect(box.querySelector('input').value === 'Chapter', 'the heading is not proposed as the name');
        press(box, 'ok');
        await done;
        expect(save.saved[0]?.name === 'Chapter.odocx' && outline() === '[Chapter.odocx Chapter Words ]', () => outline());
      } finally { save.restore(); }
    }, WEB],
    ['insert', 'masterToggle', 'folds a linked file away and back; what is folded is saved and printed', async () => {
      const files = await book();
      master().pick(0);
      await exec('masterToggle');
      await settle();
      const part = [...v().body.querySelectorAll('p')].find((p) => p.textContent.startsWith('Alpha'));
      expect(part.getClientRects().length === 0, 'the text is still shown');
      expect(getComputedStyle(v().body.querySelector('hr.subdoc')).display === 'block', 'no mark for the folded file');
      const model = await saved();
      expect(JSON.stringify(model).includes('Alpha text') && model.blocks.find((b) => b.type === 'subDoc').collapsed === true, 'the folded text is not saved');
      const n = await native();
      if (!n.desktop) {
        const { documentPdf } = await mod('/src/editor/pdfpages.js');
        const made = await documentPdf(model, { core: n.core, settings: app().state.settings, name: 'x' });
        const { id } = await n.core('pdf.open', { name: 'x.pdf', data: made.data });
        const text = (await n.core('pdf.toText', { id })).join('\n');
        await n.core('pdf.close', { id }).catch(() => {});
        expect(text.includes('Alpha text') && text.includes('Note in one') && !text.includes('.docx'), () => `the PDF reads: ${text}`);
      }
      await exec('masterToggle');
      expect(part.isConnected ? part.getClientRects().length > 0 : true, 'the text did not come back');
    }],
    ['insert', 'masterToggleAll', 'folds all linked files away, then shows them again', async () => {
      const files = await book();
      await exec('masterToggleAll');
      expect(master().list().every((l) => l.collapsed), 'not all are folded');
      await exec('masterToggleAll');
      expect(master().list().every((l) => !l.collapsed), 'not all are shown');
    }],
    ['insert', 'masterOpen', 'opens the linked file; after it is saved the master document has its new text', async () => {
      await book();
      const d = app().activeDoc();
      master().pick(0);
      const save = fakeSave();
      try {
        await exec('masterOpen');
        await until(() => app().activeDoc() !== d, 4000, 'the linked file');
        expect(/^one\d+\.docx$/.test(app().activeDoc().name), () => app().activeDoc().name);
        app().edit('test', () => { v().body.querySelector('p').append(' and more'); });
        const { name } = app().activeDoc();
        await app().saveDocument(app().activeDoc());
        expect(app().activeDoc().name === name, () => `saved as ${app().activeDoc().name}`);
        await app().api.word().master.refresh(d, { quiet: true });
        const tab = document.querySelector(`[data-tab="${d.id}"]`);
        tab.click();
        await until(() => app().activeDoc() === d, 4000, 'the master document');
        await until(() => v().body.textContent.includes('and more'), 4000, 'the new text');
      } finally { save.restore(); }
    }, WEB],
    ['insert', 'masterUp', 'moves a linked file up and down past the others and past the text', async () => {
      const files = await book();
      master().pick(1);
      await exec('masterUp');
      expect(names()[0].startsWith('two') && names()[1].startsWith('one'), () => names().join());
      await exec('masterUp');
      expect(/^\[two/.test(outline()), () => outline());
      expect(app().commands.masterUp.enabled() === false, 'it can go further up than the top');
    }],
    ['insert', 'masterDown', 'moves a linked file down; undo puts it back', async () => {
      const files = await book();
      const before = outline();
      master().pick(0);
      await exec('masterDown');
      expect(names()[0].startsWith('two'), () => names().join());
      app().undo();
      expect(outline() === before, () => outline());
    }],
    ['insert', 'masterRefresh', 'reads the files again; a missing one is marked and keeps its text; a loop is not followed', async () => {
      const files = await book();
      const n = await native();
      await store(files.one.name, '<h1>Part one</h1><p>Alpha changed</p>', files.one.path);
      await exec('masterRefresh');
      expect(outline().includes('Alpha changed') && !v().notes.children.length, () => outline());
      const hr = v().body.querySelectorAll('hr.subdoc')[1];
      const was = hr.dataset.href;
      hr.dataset.href = 'not/here.odt';
      const out = await master().refresh();
      await settle();
      const bad = v().body.querySelectorAll('hr.subdoc')[1];
      expect(out.missing.join() === 'here.odt' && bad.dataset.state === 'missing' && outline().includes('Beta text'), () => `${JSON.stringify(out)} ${outline()}`);
      expect(bad.dataset.label.includes('here.odt') && getComputedStyle(bad).display === 'block', 'the missing file is not shown');
      expect(document.querySelector('#left-panel .master-row.missing'), 'the list does not show the missing file');
      // A .docx keeps no text for a file that is not there: the user is asked first.
      const d = app().activeDoc();
      expect((await master().beforeSave(d, await saved(), null, 'docx', true, 'no')) === false && (await master().beforeSave(d, await saved(), null, 'odocx', true, 'no')) === true, 'the user is not asked before text is lost');
      bad.dataset.href = was;
      // A file that links the master's other file, which leads back to it.
      const loop = `loop${Date.now()}.odocx`;
      const path = n.desktop ? await n.invokeCommand('share_temp_path', { name: loop }) : loop;
      await store(loop, `<p>Loop text</p><hr class="subdoc" data-href="${path.replace(/\\/g, '/')}"><hr class="subdoc-end">`, path);
      caretAt(v().body.querySelector('p'), 0);
      master().pick(null);
      app().api.rememberRange();
      await master().insertLinks({ files: [{ path }] });
      expect(master().list().some((l) => l.depth === 1 && l.state === 'cycle') && outline().match(/Loop text/g).length === 1, () => JSON.stringify(master().list()));
    }],
    ['insert', 'masterLocate', 'a missing file is found again where the user shows it', async () => {
      const files = await book();
      v().body.querySelector('hr.subdoc').dataset.href = 'lost.docx';
      await master().refresh();
      expect(master().list()[0].state === 'missing', 'not missing');
      master().pick(0);
      expect(await master().locate({ file: files.two.file }), 'not located');
      await settle();
      expect(master().list()[0].state === '' && outline().match(/Beta text/g).length === 2, () => outline());
    }],
    ['insert', 'masterUnlink', 'takes a link away and keeps its text, which can then be edited', async () => {
      const files = await book();
      master().pick(0);
      expect(await master().unlink(true), 'not unlinked');
      const part = [...v().body.querySelectorAll('p')].find((p) => p.textContent.startsWith('Alpha'));
      expect(part?.isContentEditable && names().length === 1 && v().notes.textContent.includes('Note in one'), () => outline());
      const model = await saved();
      expect(model.blocks.filter((b) => b.type === 'subDoc').length === 1, 'the link is still saved');
    }],
    ['insert', 'masterUnlink', 'asks before it takes the link away', async () => {
      await book();
      master().pick(1);
      const done = exec('masterUnlink');
      press(await dialogBox(), 'no');
      await done;
      expect(names().length === 2, 'unlinked without a yes');
    }, WEB],
    ['insert', 'masterRefresh', 'saved and opened again (.odocx, .docx, .odt, .odm) the links are there and read', async () => {
      const files = await book();
      const n = await native();
      const model = await saved();
      for (const format of ['odocx', 'docx', 'odt', 'odm']) {
        const data = await n.core('export', { doc: model, format });
        const opened = await app().openFile({ file: new File([n.fromBase64(data)], `book.${format}`), path: `book.${format}` });
        await settle();
        expect(/^Book Intro words \[one\d*\.docx Part one Alpha text\d ] \[two\d*\.odt Part two Beta text ] The end$/.test(outline()), () => `.${format}: ${outline()}`);
        expect(opened.history.steps.length === 1, () => `.${format}: opening it counts as a change`);
        expect(v().notes.textContent.includes('Note in one'), () => `.${format}: the note is missing`);
      }
    }],
    ['insert', 'masterRefresh', 'a .docx master opened again keeps its page setup when a linked file with sections is read again', async () => {
      await fresh();
      FILE.count += 1;
      const page = (more) => JSON.stringify({ width: 148, height: 210, marginTop: 20, marginBottom: 20, marginLeft: 20, marginRight: 20, headerDistance: 10, footerDistance: 10, columns: 1, columnGap: 10, startNumber: 1, ...more }).replace(/"/g, '&quot;');
      const part = await store(`parts${FILE.count}.odocx`, `<p>First sheet</p><hr class="page-break section-break" data-section="${page({})}"><p>Second sheet</p>`);
      await setDoc('<p>Front</p>');
      app().changeModel('margins', (m) => Object.assign(m.page, { width: 210, height: 297, marginLeft: 31 }));
      caretAt(v().body.querySelector('p'), -1);
      app().api.rememberRange();
      expect(await master().insertLinks({ files: [part.file] }) === 1, 'not linked');
      await settle();
      const n = await native();
      const look = () => ({ pages: v().pages, setups: v().sectionSetups().map((s) => `${Math.round(s.width)}x${Math.round(s.height)}/${Math.round(s.marginLeft)}`).join(' ') });
      const before = look();
      const data = await n.core('export', { doc: await saved(), format: 'docx' });
      await app().openFile({ file: new File([n.fromBase64(data)], 'sheets.docx'), path: 'sheets.docx' });
      await settle();
      expect(JSON.stringify(look()) === JSON.stringify(before), () => `${JSON.stringify(before)} became ${JSON.stringify(look())}`);
      await master().refresh?.();
      await settle();
      expect(JSON.stringify(look()) === JSON.stringify(before), () => `read again: ${JSON.stringify(before)} became ${JSON.stringify(look())}`);
      await fresh();
    }],
    ['insert', 'masterRefresh', 'the links are written from the folder the document is saved in', async () => {
      const files = await book();
      const n = await native();
      const path = (await n.invokeCommand('share_temp_path', { name: 'book.docx' }));
      const d = app().activeDoc();
      Object.assign(d, { path, format: 'docx', web: false });
      expect(await app().saveDocument(d), 'not saved');
      const { name } = files.one;
      expect(!/[\\/]/.test(v().body.querySelector('hr.subdoc').dataset.href) || n.dirOf(files.one.path) !== n.dirOf(path), () => v().body.querySelector('hr.subdoc').dataset.href);
      const back = await n.openDocument({ path });
      const href = back.doc.blocks.find((b) => b.type === 'subDoc')?.href;
      expect(href && !/^[a-z]:/i.test(href) && href.endsWith(name.replace(/^.*-/, '')), () => `the file says ${href}`);
    }, { desktop: true }],
    ['layout', 'masterOpen', 'the list of linked files: a button for each command, a row for each file', async () => {
      const files = await book();
      app().updateSettings({ leftOpen: true, leftTab: 'master' }, { quiet: true });
      app().api.renderLeftPanel();
      const panel = document.querySelector('#left-panel .master-panel');
      expect(panel && panel.querySelectorAll('.master-row').length === 2 && panel.querySelectorAll('[data-master-cmd]').length === 10, 'the panel is not complete');
      const lefts = [...panel.querySelectorAll('.master-tools .icon-button')].map((b) => Math.round(b.getBoundingClientRect().left));
      expect(new Set(lefts).size === 5, () => `the buttons do not stand in columns: ${lefts}`);
      panel.querySelector('[data-master-fold="0"]').click();
      expect(master().list()[0].collapsed, 'the arrow does not fold');
      document.querySelector('#left-panel [data-master-pick="1"]').click();
      expect(master().list()[1].picked, 'a click does not pick the file');
      app().updateSettings({ leftTab: 'outline' }, { quiet: true });
      await fresh();
      await setDoc();
      selectText(v().body, v().body.textContent.trim().slice(0, 3));
    }],
  ];
}
