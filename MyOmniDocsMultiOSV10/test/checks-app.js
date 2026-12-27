// Everything around the editors (src/suite): the command search, shortcut keys and tool bar buttons of
// the user's own, conversion of one and of many files, printing many, comparing, translating (against
// the stand-in model server), repairing, templates, folders and pins, marking as final, a presentation's
// password, pictures from outside, the clipboard history, tabs, versions and recovery, the keyboard's
// way round the window, names for screen readers, narrow windows, update checks. Loaded by
// test/checks.js, which passes its helpers: [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, mod, sleep, expect, until, settle, exec, dialogBox, press, fill, withForm, fakeSave, fakeClipboard, catchClipboardWrites, pngFile, closeOffice, tr, WEB, DESKTOP, caretAt, selectText, textPdf } = h;
  const suite = () => app().suite;
  const b64 = (text) => { const bytes = new TextEncoder().encode(text); let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
  const core = async (method, args) => (await mod('/src/platform/native.js')).core(method, args);
  const setDoc = async (html) => { if (app().activeDoc()?.editor) await closeOffice(); return h.setDoc(html); };
  const key = (target, name, more = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }));
  const typeIn = (el, text) => { el.value = text; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const quietly = async (fn) => { globalThis.__myomnidocsQuiet = true; try { return await fn(); } finally { delete globalThis.__myomnidocsQuiet; } };
  const csv = (rows) => b64(`${rows.map((r) => r.join(',')).join('\r\n')}\r\n`);
  const deck = async (text, ext = 'pptx') => core('slide.export', { pres: await core('slide.fromOutline', { text, lang: 'en' }), format: ext });
  const docx = async (html) => core('export', { doc: await core('fromHtml', { html }), format: 'docx' });
  const open = async (name, data) => { const doc = await app().openOfficeBytes(name, data); await settle(); return doc; };
  const done = async (doc) => { if (!doc || !app().state.docs.includes(doc)) return; if (doc.editor) doc.editor.dirty = false; else { doc.savedSerial = doc.history.at; doc.typingDirty = false; } await app().closeDocument(doc); await settle(); };
  const settings = async (patch, fn) => { const s = app().state.settings; const was = Object.fromEntries(Object.keys(patch).map((k) => [k, structuredClone(s[k])])); app().updateSettings(patch, { quiet: true }); try { return await fn(); } finally { app().updateSettings(was, { quiet: true }); } };
  const home = async () => { app().showStartPage(); await until(() => !app().transitionRunning() && !document.querySelector('#start-page').hidden, 4000, 'the start page'); };
  const stream = (width = 320, height = 200) => {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d');
    const timer = setInterval(() => { g.fillStyle = '#2f5496'; g.fillRect(0, 0, width, height); g.fillStyle = `hsl(${Date.now() % 360} 80% 60%)`; g.fillRect(10, 10, 60, 40); }, 30);
    const made = canvas.captureStream(30);
    made.getTracks()[0].addEventListener('ended', () => clearInterval(timer));
    return { made, over: () => clearInterval(timer) };
  };
  const START = { pdf: '%PDF', zip: 'PK', ole: '\u00d0\u00cf', rtf: '{\\rtf' };

  return [
    // ───────────────────────── search
    ['app', 'app.search', 'finds commands, settings and themes in Korean and in English, and runs the one chosen', async () => {
      await setDoc('<p>Find me</p>');
      await exec('app.search');
      const box = document.querySelector('.cmd-search');
      const input = box.querySelector('input');
      expect(document.activeElement === input, 'the field has not the focus');
      const first = () => box.querySelector('.cmd-search-list li.active .cmd-search-name')?.textContent;
      for (const words of ['머리글', 'header', '다크', 'dark', 'autosave']) { typeIn(input, words); expect(box.querySelectorAll('[data-found]').length, () => `nothing for ${words}`); }
      typeIn(input, 'zzqqxx');
      expect(!box.querySelector('[data-found]') && box.querySelector('.cmd-search-none'), 'something was found for no word');
      typeIn(input, await tr('cmd.focusMode'));
      expect(first() === (await tr('cmd.focusMode')).replace('…', ''), () => `first: ${first()}`);
      key(input, 'Enter');
      await until(() => app().state.focusMode, 2000, 'the command that was chosen');
      expect(!document.querySelector('.cmd-search'), 'the field stayed open');
      await exec('focusMode');
    }],
    ['app', 'app.search', 'Escape closes it and gives the focus back; only this editor\'s commands are offered', async () => {
      await setDoc('<p>One</p>');
      const ids = suite().palette.entries().map((e) => e.id);
      expect(ids.includes('bold') && !ids.some((id) => /^(sh|sl|pdf)\./.test(id)), 'another editor\'s commands are offered');
      const button = document.querySelector('#toolbar [data-command="save"]');
      button.focus();
      await exec('app.search');
      key(document.querySelector('.cmd-search input'), 'Escape');
      expect(!document.querySelector('.cmd-search') && document.activeElement === button, 'the focus did not go back');
    }],

    // ───────────────────────── keys and buttons
    ['app', 'app.keys', 'a key given to a command works, is taken from the one that had it, and goes back', async () => {
      await setDoc('<p>Keys</p>');
      const { customize } = suite();
      const had = app().commands.bold.key;
      customize.setShortcut('italic', had);
      try {
        expect(app().commands.italic.key === had && !app().commands.bold.key, () => `${app().commands.italic.key} · ${app().commands.bold.key}`);
        selectText(app().view().body, 'Keys');
        key(app().view().body, 'b', { code: 'KeyB', ctrlKey: true });
        await settle();
        expect(/<(i|em)\b|italic/.test(app().view().body.innerHTML), () => app().view().body.innerHTML);
        const { loadSettings } = await mod('/src/domain/settings.js');
        expect(loadSettings(localStorage).shortcuts.italic === had, 'the key is not kept');
      } finally { customize.resetShortcuts(); }
      expect(app().commands.bold.key === had && app().commands.italic.key !== had, 'the usual keys are not back');
    }],
    ['app', 'app.keys', 'the window: pick a command, press the keys, assign', async () => {
      await setDoc('<p>Keys</p>');
      const over = exec('app.keys');
      const box = await dialogBox('keys');
      typeIn(box.querySelector('[data-keys-find]'), 'app.compare');
      box.querySelector('.customize-row').click();
      const field = box.querySelector('[data-keys-catch]');
      key(field, 'a', { code: 'KeyA' });
      expect(field.value === '', 'a letter alone was taken');
      key(field, 'K', { code: 'KeyK', ctrlKey: true, shiftKey: true, altKey: true });
      expect(field.value.includes('Ctrl'), () => `the field shows ${field.value}`);
      box.querySelector('[data-keys="set"]').click();
      await until(() => app().commands['app.compare'].key === 'Ctrl+Shift+Alt+K', 2000, 'the new key');
      press(box, 'reset');
      await until(() => !app().commands['app.compare'].key, 2000, 'the keys as they were');
      press(box, 'close');
      await over;
    }, WEB],
    ['app', 'app.bar', 'commands become buttons of the tool bar, in order, at most twelve', async () => {
      await setDoc('<p>Bar</p>');
      const { customize } = suite();
      try {
        expect(customize.setButtons(['wordCount', 'bold', 'nothing.such', 'bold']).join() === 'wordCount,bold', 'the list is not cleaned');
        await settle();
        const own = [...document.querySelectorAll('#toolbar .own-group button')];
        expect(own.map((b) => b.dataset.command).join() === 'wordCount,bold' && own.every((b) => b.title && b.getAttribute('aria-label')), () => own.map((b) => b.outerHTML).join());
        selectText(app().view().body, 'Bar');
        own[1].click();
        await settle();
        expect(/<(b|strong)\b|font-weight/.test(app().view().body.innerHTML), 'the button did nothing');
        expect(customize.setButtons(Object.keys(app().commands)).length === 12, 'more than twelve');
      } finally { customize.setButtons([]); }
    }],
    ['app', 'app.bar', 'the window: add, move and remove a button', async () => {
      await setDoc('<p>Bar</p>');
      const over = exec('app.bar');
      const box = await dialogBox('bar');
      for (const id of ['bold', 'italic']) {
        typeIn(box.querySelector('[data-bar-find]'), id);
        box.querySelector(`[data-list="all"] [data-row="${id}"]`).click();
        box.querySelector('[data-bar="add"]').click();
        await until(() => app().state.settings.quickAccess.includes(id), 2000, `${id} in the list`);
      }
      box.querySelector('[data-bar="up"]').click();
      await until(() => app().state.settings.quickAccess.join() === 'italic,bold', 2000, 'the new order');
      box.querySelector('[data-bar="remove"]').click();
      await until(() => app().state.settings.quickAccess.join() === 'bold', 2000, 'one button less');
      press(box, 'reset');
      await until(() => !app().state.settings.quickAccess.length, 2000, 'no buttons');
      press(box, 'close');
      await over;
    }, WEB],

    // ───────────────────────── conversion
    ['app', 'app.convert', 'every kind of document goes into every format offered for it', async () => {
      const { convertBytes, TARGETS } = suite().convert;
      const png = await new Promise(async (resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result.split(',')[1]); r.readAsDataURL(await pngFile()); });
      const sources = {
        word: ['a.docx', await docx('<h1>Plan</h1><p>Intro text.</p><ul><li>First point</li><li>Second point</li></ul><table><tr><td>Item</td><td>Price</td></tr><tr><td>Pen</td><td>3</td></tr></table>')],
        sheet: ['a.csv', csv([['Item', 'Price'], ['Pen', '3'], ['Ink', '8']])],
        slide: ['a.pptx', await deck('Plan\n\tFirst point\nNext\n\tSecond point')],
        pdf: ['a.pdf', textPdf(['Plan of the year', 'Second page'])],
        picture: ['a.png', png],
      };
      const begins = { pdf: START.pdf, doc: START.ole, xls: START.ole, ppt: START.ole, hwp: START.ole, rtf: START.rtf };
      for (const ext of ['docx', 'odocx', 'odt', 'hwpx', 'epub', 'xlsx', 'ods', 'pptx', 'odp', 'potx', 'ppsx']) begins[ext] = START.zip;
      const wrong = [];
      for (const [kind, [name, data]] of Object.entries(sources)) {
        for (const ext of TARGETS[kind]) {
          try {
            const made = atob(await convertBytes(name, data, ext));
            if (made.length < 4 || (begins[ext] && !made.startsWith(begins[ext]))) wrong.push(`${name}→${ext}: ${made.length} bytes, ${JSON.stringify(made.slice(0, 5))}`);
            else if (['md', 'txt', 'html', 'csv', 'tsv'].includes(ext) && !/Pen|Plan/.test(made)) wrong.push(`${name}→${ext}: the text is not there`);
          } catch (error) { wrong.push(`${name}→${ext}: ${String(error?.message ?? error).slice(0, 80)}`); }
        }
      }
      expect(!wrong.length, () => `${wrong.length}: ${wrong.join(' · ')}`);
    }],
    ['app', 'app.convert', 'a text document\'s tables become sheets, its headings slides', async () => {
      const { convertBytes } = suite().convert;
      const source = await docx('<h1>Plan</h1><p>Intro</p><h1>Costs</h1><ul><li>Pens</li></ul><table><tr><td>Item</td><td>Price</td></tr><tr><td>Pen</td><td>3</td></tr></table>');
      const book = await core('sheet.open', { name: 'a.xlsx', data: await convertBytes('a.docx', source, 'xlsx') });
      const text = JSON.stringify(book.sheets[0].cells);
      core('sheet.close', { id: book.id });
      expect(text.includes('Pen') && !text.includes('Intro'), () => text.slice(0, 200));
      const pres = await core('slide.import', { name: 'a.pptx', data: await convertBytes('a.docx', source, 'pptx') });
      expect(pres.slides.length === 2 && JSON.stringify(pres.slides[1]).includes('Pens'), () => `${pres.slides.length} slides`);
    }],
    ['app', 'app.convert', 'the document in front opens in the new format', async () => {
      await setDoc('<h1>Converted</h1><p>Text</p>');
      const made = await suite().convert.convertDocument('pptx');
      expect(made?.type === 'slide' && app().activeDoc() === made, 'no presentation in front');
      await done(made);
    }],
    ['app', 'app.batchConvert', 'many files in one go; one that cannot be read is named and the rest go on', async () => {
      const files = [new File([Uint8Array.from(atob(csv([['a', '1']])), (c) => c.charCodeAt(0))], 'one.csv'), new File(['# Two\n\ntext'], 'two.md'), new File(['nothing'], 'three.docx')].map((file) => ({ file, path: file.name }));
      const r = await suite().convert.batchConvert({ files, formats: { sheet: 'xlsx', word: 'pdf', markdown: 'pdf' } });
      expect(r.done.map((d) => d.name).join() === 'one.xlsx,two.pdf' && r.failed.length === 1 && r.failed[0].from === 'three.docx', () => JSON.stringify({ d: r.done.map((d) => d.name), f: r.failed }));
      expect(atob(r.done[1].data).startsWith('%PDF'), 'no PDF');
    }],
    ['app', 'app.batchPrint', 'the pages of many files become one print job', async () => {
      const files = [new File([Uint8Array.from(atob(textPdf(['One', 'Two'])), (c) => c.charCodeAt(0))], 'one.pdf'), new File(['# Three\n\ntext'], 'two.md')].map((file) => ({ file, path: file.name }));
      const r = await suite().convert.batchPrint({ files, job: true });
      expect(r.files === 2 && r.pages === 3, () => `${r.files} files, ${r.pages} pages`);
      expect((r.job.html.match(/<section>/g) ?? []).length === 3 && r.job.page.width > 100, () => JSON.stringify(r.job.page));
    }],

    // ───────────────────────── repair, templates, folders
    ['app', 'app.repair', 'a document cut off in the middle opens with what is left; the file stays', async () => {
      const whole = atob(await docx(`<h1>Kept heading</h1>${Array.from({ length: 400 }, (_, i) => `<p>Line ${i} ${Math.sin(i)}</p>`).join('')}`));
      const { doc, notes } = await suite().repair.mend('broken.docx', btoa(whole.slice(0, Math.floor(whole.length * 0.9))));
      await settle();
      expect(doc && app().view().body.textContent.includes('Kept heading'), 'the heading is not there');
      expect(notes.length, 'nothing is said about what was done');
      expect(!doc.path, 'the copy would be written over the file');
      await done(doc);
    }],
    ['app', 'app.repair', 'a .hwp file whose inner tables do not agree opens, and is recovered', async () => {
      await exec('new'); await setDoc('<p>Kept in the container</p>');
      const n = await mod('/src/platform/native.js');
      const bytes = Uint8Array.from(n.fromBase64(await n.core('export', { doc: await app().modelOf(app().activeDoc()), format: 'hwp' })));
      // Two free places of the sector table lead into the middle of another chain.
      const view = new DataView(bytes.buffer);
      const size = 1 << view.getUint16(30, true);
      const table = (view.getUint32(76, true) + 1) * size;
      let free = size / 4 - 1;
      while (free > 1 && (view.getUint32(table + free * 4, true) !== 0xffffffff || view.getUint32(table + free * 4 - 4, true) !== 0xffffffff)) free -= 1;
      const bad = new Uint8Array(Math.max(bytes.length, (free + 2) * size));
      bad.set(bytes);
      for (const k of [free, free - 1]) new DataView(bad.buffer).setUint32(table + k * 4, 1, true);
      await app().openFile({ file: new File([bad], 'bad.hwp'), path: 'bad.hwp', web: true });
      await settle();
      expect(app().view().body.textContent.includes('Kept in the container'), 'not opened');
      const { doc, notes } = await suite().repair.mend('bad.hwp', n.toBase64(bad));
      await settle();
      expect(app().view().body.textContent.includes('Kept in the container') && notes.length === 1, () => JSON.stringify(notes));
      await done(doc);
    }],
    ['app', 'app.repair', 'a file that does not open offers the repair', async () => {
      const whole = atob(await docx('<p>Offered text</p>'));
      const bytes = Uint8Array.from(whole.slice(0, whole.length - 40), (c) => c.charCodeAt(0));
      const over = app().openFile({ file: new File([bytes], 'cut.docx'), path: 'cut.docx', web: true });
      const ask = await until(() => document.querySelector('.dialog-overlay .popup [data-dialog-button="yes"]'), 6000, 'the offer');
      ask.click();
      const told = await until(() => document.querySelector('.dialog-overlay .popup [data-dialog-button="ok"]'), 6000, 'what was done');
      told.click();
      const doc = await over;
      expect(app().view().body.textContent.includes('Offered text'), 'the text is not there');
      await done(doc);
    }, WEB],
    ['app', 'app.saveTemplate', 'a document is kept as a template; new documents start from it when it is the usual one', async () => {
      await setDoc('<h1>My letterhead</h1>');
      const { start } = suite();
      const id = await start.saveTemplate({ name: 'Check letterhead', usual: true });
      try {
        expect(app().state.settings.usualTemplates.word === id, 'not the usual one');
        await exec('new');
        await until(() => app().view()?.body.textContent.includes('My letterhead'), 4000, 'the new document with the template');
        const made = app().activeDoc();
        expect(!made.path && made.name !== 'Check letterhead', () => made.name);
        await done(made);
        await home();
        expect(document.querySelector('[data-card="ownTemplates"]')?.textContent.includes('Check letterhead'), 'not on the start page');
        document.querySelector(`[data-start="template-usual"][data-value="${id}"]`).click();
        await until(() => !app().state.settings.usualTemplates.word, 2000, 'no usual template');
      } finally {
        await (await mod('/src/suite/store.js')).kv('templates').remove(id);
        await start.loadTemplates();
        app().updateSettings({ usualTemplates: {} }, { quiet: true });
        await app().showEditor();
      }
    }],
    ['app', 'app.saveTemplate', 'spreadsheets and presentations too', async () => {
      const { start } = suite();
      const made = [];
      for (const [name, data, type] of [['t.csv', csv([['Budget', '1']]), 'sheet'], ['t.pptx', await deck('Deck'), 'slide']]) {
        const doc = await open(name, data);
        const id = await start.saveTemplate({ name: `Check ${type}` });
        await done(doc);
        const used = await start.useTemplate(id);
        made.push(used?.type);
        await done(used);
        await (await mod('/src/suite/store.js')).kv('templates').remove(id);
      }
      await start.loadTemplates();
      expect(made.join() === 'sheet,slide', () => made.join());
    }],
    ['app', 'app.openFolder', 'a folder on the start page lists its documents; one opens; it goes again', async () => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('check-folder', { create: true });
      for (const [name, text] of [['note.md', '# From the folder'], ['skip.xyz', 'no']]) { const f = await (await dir.getFileHandle(name, { create: true })).createWritable(); await f.write(text); await f.close(); }
      const was = globalThis.showDirectoryPicker;
      globalThis.showDirectoryPicker = async () => dir;
      try {
        await home();
        await exec('app.openFolder');
        const rows = await until(() => { const r = [...document.querySelectorAll('[data-start="folder-file"]')]; return r.length ? r : null; }, 4000, 'the files of the folder');
        expect(rows.length === 1 && rows[0].textContent.includes('note.md'), () => rows.map((r) => r.textContent).join());
        rows[0].click();
        await until(() => !app().transitionRunning() && app().activeEditor('markdown')?.text.includes('From the folder'), 6000, 'the document');
        await done(app().activeDoc());
      } finally {
        globalThis.showDirectoryPicker = was;
        app().updateSettings({ folders: [] }, { quiet: true });
        await suite().start.action('folder-list');
        await root.removeEntry('check-folder', { recursive: true });
        await app().showEditor().catch(() => {});
      }
    }, WEB],
    ['app', 'app.openFolder', 'recent files are pinned first, and the field of the start page filters every card', async () => {
      const { start } = suite();
      await settings({ pinned: [] }, async () => {
        start.pin('C:/Docs/kept.docx');
        const order = start.recentOrder([{ path: 'C:/a.docx' }, { path: 'C:\\Docs\\kept.docx' }], 1);
        expect(order.length === 1 && start.isPinned(order[0].path), () => JSON.stringify(order));
        start.pin('C:/Docs/kept.docx');
        expect(!start.isPinned('C:/Docs/kept.docx'), 'still pinned');
      });
      await home();
      const field = document.querySelector('[data-start-search]');
      field.value = (await tr('template.report.name')).includes('.') ? 'a' : await tr('template.report.name');
      field.dispatchEvent(new Event('input', { bubbles: true }));
      const shown = [...document.querySelectorAll('.template-tile:not(.filtered)')].length;
      expect(shown < document.querySelectorAll('.template-tile').length, 'nothing is filtered');
      typeIn(field, '');
      expect(!document.querySelector('#start-page .filtered'), 'the cards did not come back');
      await app().showEditor().catch(() => {});
    }],

    // ───────────────────────── final, password
    ['app', 'app.markFinal', 'the mark refuses changes until "Edit anyway" and is kept in .docx, .xlsx and .pptx', async () => {
      const v = await setDoc('<p>Final words</p>');
      const doc = app().activeDoc();
      await exec('app.markFinal');
      try {
        expect(document.querySelector('#final-bar') && doc.final, 'no bar');
        selectText(v.body, 'Final');
        app().run('bold');
        await settle();
        expect(!/<(b|strong)\b|font-weight/.test(v.body.innerHTML), 'a command changed it');
        const event = new InputEvent('beforeinput', { inputType: 'insertText', data: 'x', bubbles: true, cancelable: true });
        v.body.dispatchEvent(event);
        expect(event.defaultPrevented, 'typing goes in');
        document.querySelector('[data-final="edit"]').click();
        await settle();
        expect(!document.querySelector('#final-bar'), 'the bar stayed');
        app().run('bold');
        await settle();
        expect(/<(b|strong)\b|font-weight/.test(v.body.innerHTML), 'it cannot be edited');
      } finally { doc.final = undefined; doc.finalOpen = false; suite().protect.bar(); }
      for (const [name, data] of [['f.docx', await docx('<p>x</p>')], ['f.xlsx', await suite().convert.convertBytes('a.csv', csv([['1']]), 'xlsx')], ['f.pptx', await deck('One')]]) {
        const marked = await core('pkg.final', { data, final: true });
        const opened = await app().openFile({ file: new File([Uint8Array.from(atob(marked), (c) => c.charCodeAt(0))], name), path: name, web: true });
        await settle();
        expect(opened.final === true, () => `${name}: the mark is not read`);
        const plain = await core('pkg.final', { data: await suite().protect.stamp({ final: false }, marked, name.split('.')[1]) });
        expect(!plain, () => `${name}: the mark stays`);
        await done(opened);
      }
    }],
    ['app', 'app.password', 'a presentation is written locked and opens with its password only', async () => {
      const doc = await open('p.pptx', await deck('Secret plan'));
      await suite().protect.password({ password: 'p', again: 'x' });
      expect(!doc.password, 'two different passwords were taken');
      await suite().protect.password({ password: 'p', again: 'p' });
      expect(doc.password === 'p', 'no password');
      const data = await core('pkg.lock', { data: await doc.editor.bytes('pptx'), password: 'p' });
      await done(doc);
      expect(!atob(data).startsWith('PK'), 'the file is not locked');
      const back = await core('pkg.unlock', { data, password: 'p' });
      expect(JSON.stringify(await core('slide.import', { name: 'p.pptx', data: back })).includes('Secret plan'), 'it does not open');
      let refused = false;
      try { await core('pkg.unlock', { data, password: 'q' }); } catch { refused = true; }
      expect(refused, 'another password opens it');
    }],
    ['app', 'app.password', 'an older presentation is locked too; saving it says that the lock is weaker', async () => {
      const pres = await core('slide.import', { name: 'p.pptx', data: await deck('Old plan') });
      const doc = await open('p.ppt', await core('slide.export', { pres, format: 'ppt' }));
      doc.format = 'ppt'; // as a file opened from the disk has it
      await suite().protect.password({ password: 'p', again: 'p' });
      const save = fakeSave();
      try {
        await exec('save');
        expect(save.saved[0]?.name.endsWith('.ppt'), () => JSON.stringify(save.saved.map((f) => f.name)));
        expect(app().state.notice?.kind === 'warning' && app().state.notice.text.includes('p.ppt') && app().state.notice.text.includes('.pptx'), () => JSON.stringify(app().state.notice));
        const bytes = save.saved[0].data ?? btoa(String.fromCharCode(...save.bytes(save.saved[0])));
        let refused = false;
        try { await core('pkg.unlock', { data: bytes, password: 'q' }); } catch { refused = true; }
        expect(refused, 'another password opens it');
        expect(JSON.stringify(await core('slide.import', { name: 'p.ppt', data: await core('pkg.unlock', { data: bytes, password: 'p' }) })).includes('Old plan'), 'it does not open');
      } finally { save.restore(); }
      await done(doc);
    }, WEB],

    // ───────────────────────── compare, translate
    ['app', 'app.compare', 'two workbooks: changed cells, new and lost rows and sheets, in a report', async () => {
      const doc = await open('new.csv', csv([['Item', 'Price'], ['Pen', '4'], ['Ink', '8'], ['Cap', '2']]));
      const { changes, doc: report } = await suite().compare.compareFiles({ name: 'old.csv', data: csv([['Item', 'Price'], ['Pen', '3'], ['Ink', '8']]) });
      const kinds = changes.map((c) => `${c.kind} ${c.cell}`);
      expect(kinds.includes('changed B2') && kinds.includes('rowAdded 4'), () => kinds.join());
      expect(app().view().body.querySelectorAll('tr').length === changes.length + 1, 'the report has not a row each');
      await done(report);
      const same = await (app().state.docs.includes(doc) ? suite().compare.compareFiles({ name: 'same.csv', data: csv([['Item', 'Price'], ['Pen', '4'], ['Ink', '8'], ['Cap', '2']]) }) : { changes: [] });
      expect(!same.changes.length, () => JSON.stringify(same.changes));
      await done(doc);
    }],
    ['app', 'app.compare', 'two presentations: changed text, new and lost slides', async () => {
      const doc = await open('new.pptx', await deck('Plan\n\tPoint two\nAdded\n\tx'));
      const { changes, doc: report } = await suite().compare.compareFiles({ name: 'old.pptx', data: await deck('Plan\n\tPoint one') });
      const kinds = changes.map((c) => `${c.kind} ${c.slide}`);
      expect(kinds.includes('slideAdded 2') && kinds.some((k) => k === 'changed 1'), () => kinds.join());
      await done(report);
      await done(doc);
    }],
    ['app', 'app.translate', 'the whole document through the connected server, into a copy that keeps its look', async () => {
      expect(globalThis.__fakeServer, 'the test run gives no stand-in server');
      const url = `${String(globalThis.__fakeServer).replace(/\/?$/, '/')}__fake/ai`;
      await settings({ aiKind: 'local', aiUrl: url, aiModel: 'fake-model' }, async () => {
        const v = await setDoc('<h1>Title here</h1><p>Plain <b>bold</b> tail</p><table><tbody><tr><td>Cell text</td><td>42</td></tr></tbody></table>');
        const source = app().activeDoc();
        const made = await suite().translate.translateDocument({ target: 'en' });
        await settle();
        const body = app().view().body;
        expect(made !== source && body.querySelector('h1').textContent === 'EN Title here', () => body.innerHTML.slice(0, 300));
        expect(body.querySelector('b, strong')?.textContent === 'bold' && body.querySelector('td').textContent.trim() === 'EN Cell text', () => body.innerHTML.slice(0, 500));
        expect(!body.textContent.includes('EN 42'), 'a number was sent');
        expect(v.body.textContent.includes('Title here'), 'the document itself changed');
        await done(made);
        const book = await open('t.csv', csv([['Name', '5'], ['Name', '6']]));
        const copy = await suite().translate.translateDocument({ target: 'en' });
        const texts = await core('sheet.texts', { id: copy.editor.id });
        expect(texts.filter((c) => c.text === 'EN Name').length === 2, () => JSON.stringify(texts));
        await done(copy); await done(book);
        const slides = await open('t.pptx', await deck('Plan\n\tPoint'));
        const two = await suite().translate.translateDocument({ target: 'en' });
        expect(JSON.stringify(two.editor.pres).includes('EN Plan') && JSON.stringify(two.editor.pres).includes('EN Point'), 'the slides are not translated');
        await done(two); await done(slides);
      });
    }],

    // ───────────────────────── pictures from outside, the clipboard
    ['app', 'app.screenshot', 'a part of the shared screen goes into the document; refusing changes nothing', async () => {
      const media = navigator.mediaDevices;
      const v = await setDoc('<p>Screen</p>');
      media.getDisplayMedia = async () => { throw new DOMException('no', 'NotAllowedError'); };
      try {
        expect(await suite().capture.screenshot() === null && !v.body.querySelector('img'), 'a refusal was no refusal');
        const { made, over } = stream(400, 200);
        media.getDisplayMedia = async () => made;
        const run = suite().capture.screenshot();
        const box = await dialogBox('capture');
        const picture = box.querySelector('canvas');
        await sleep(60);
        const r = picture.getBoundingClientRect();
        const point = (type, x, y) => (type === 'pointerdown' ? box.querySelector('.capture-picture') : window).dispatchEvent(new PointerEvent(type, { clientX: r.left + x, clientY: r.top + y, bubbles: true, button: 0 }));
        point('pointerdown', 0, 0); point('pointermove', r.width / 2, r.height / 2); point('pointerup', r.width / 2, r.height / 2);
        press(box, 'ok');
        await run;
        over();
        await settle();
        const img = await until(() => app().view().body.querySelector('img'), 4000, 'the picture');
        await img.decode().catch(() => {});
        expect(Math.abs(img.naturalWidth - 200) <= 3 && Math.abs(img.naturalHeight - 100) <= 3, () => `${img.naturalWidth}×${img.naturalHeight}`);
        expect(made.getTracks().every((x) => x.readyState === 'ended'), 'the screen is still being shared');
      } finally { delete media.getDisplayMedia; }
    }, WEB],
    ['app', 'app.camera', 'the picture the camera shows; the camera goes off; without one it is said', async () => {
      const media = navigator.mediaDevices;
      await setDoc('<p>Camera</p>');
      const { made, over } = stream();
      media.getUserMedia = async () => made;
      try {
        const run = suite().capture.camera();
        const box = await dialogBox('camera');
        await until(() => box.querySelector('video').videoWidth, 4000, 'the live picture');
        press(box, 'ok');
        await run;
        over();
        await settle();
        expect(app().view().body.querySelector('img'), 'no picture');
        expect(made.getTracks().every((x) => x.readyState === 'ended'), 'the camera stays on');
        media.getUserMedia = async () => { throw new DOMException('none', 'NotFoundError'); };
        const none = suite().capture.camera();
        press(await until(() => document.querySelector('.dialog-overlay .popup'), 3000, 'the message'), 'ok');
        expect(await none === null, 'something was inserted');
      } finally { delete media.getUserMedia; }
    }, WEB],
    ['app', 'app.scan', 'a scanned page goes into a document, a sheet and a slide; with nothing open it is a PDF', async () => {
      const url = await new Promise(async (resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(await pngFile()); });
      const data = url.split(',')[1];
      await setDoc('<p>Scan</p>');
      await suite().capture.scan({ data });
      await settle();
      expect(app().view().body.querySelector('img'), 'not in the document');
      const book = await open('s.csv', csv([['1']]));
      await suite().capture.scan({ data });
      await settle();
      const snap = await core('sheet.snapshot', { id: book.editor.id });
      expect(/image|picture/i.test(JSON.stringify(snap.sheets[0]).replace(/"(images|pictures)":\[\]/g, '')), 'not in the sheet');
      await done(book);
      const slides = await open('s.pptx', await deck('One'));
      const count = slides.editor.pres.slides[0].elements.length;
      await suite().capture.scan({ data });
      await settle();
      expect(slides.editor.pres.slides[0].elements.length === count + 1, 'not on the slide');
      await done(slides);
    }],
    ['app', 'app.clipboard', 'what was copied lately is listed and pastes again; a password is never kept', async () => {
      const v = await setDoc('<p>Copy one and copy two.</p><p>End</p>');
      const { clips } = suite();
      clips.clear();
      const caught = catchClipboardWrites();
      try {
        for (const part of ['copy two', 'Copy one']) { selectText(v.body, part); await exec('copy'); }
        expect(clips.list().map((i) => i.text).join('|') === 'Copy one|copy two', () => JSON.stringify(clips.list()));
        const secret = document.createElement('input');
        secret.type = 'password'; secret.value = 'hush';
        document.body.append(secret);
        secret.select();
        secret.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, clipboardData: new DataTransfer() }));
        secret.remove();
        expect(!clips.list().some((i) => i.text === 'hush'), 'a password is in the list');
        caretAt(v.body.lastElementChild, -1);
        const restore = fakeClipboard('copy two');
        try { await clips.open({ index: 1 }); await settle(); } finally { restore(); }
        expect(v.body.textContent.includes('Endcopy two'), () => v.body.textContent);
      } finally { caught.restore(); clips.clear(); }
      await settings({ clipboardHistory: false }, () => { clips.keep('not kept'); expect(!clips.list().length, 'kept though it is off'); });
    }],
    ['app', 'app.clipboard', 'the window: arrow keys, Delete, Clear', async () => {
      await setDoc('<p>x</p>');
      const { clips } = suite();
      clips.clear();
      for (const text of ['three', 'two', 'one']) clips.keep(text);
      const run = exec('app.clipboard');
      const box = await dialogBox('clips');
      await until(() => document.activeElement.closest?.('[data-clip]'), 2000, 'the focus in the list');
      key(document.activeElement, 'ArrowDown');
      expect(document.activeElement.textContent.includes('two'), () => document.activeElement.textContent);
      key(document.activeElement, 'Delete');
      expect(clips.list().map((i) => i.text).join() === 'one,three', () => clips.list().map((i) => i.text).join());
      press(box, 'clear');
      await run;
      expect(!clips.list().length, 'the list is not empty');
    }, WEB],

    // ───────────────────────── tabs and windows
    ['app', 'app.closeOthers', 'closes every other document; tabs move to another place', async () => {
      await closeOffice();
      await setDoc('<p>Stay</p>');
      const stay = app().activeDoc();
      const b = await open('b.csv', csv([['1']]));
      const c = await open('c.csv', csv([['1']]));
      const docs = app().state.docs;
      suite().tabs.moveTab(c.id, b.id);
      expect(docs.indexOf(c) === docs.indexOf(b) - 1, 'the tab did not move');
      const order = [...document.querySelectorAll('#tabs [data-tab]')].map((el) => Number(el.dataset.tab));
      expect(order.join() === docs.map((d) => d.id).join(), 'the strip shows another order');
      for (const d of docs) if (d !== stay) { if (d.editor) d.editor.dirty = false; else { d.savedSerial = d.history.at; d.typingDirty = false; } }
      await suite().tabs.closeOthers(stay);
      expect(app().state.docs.length === 1 && app().state.docs[0] === stay, () => `${app().state.docs.length} left`);
    }],
    ['app', 'app.closeRight', 'closes the documents to the right of this one', async () => {
      await closeOffice();
      await setDoc('<p>Left</p>');
      const left = app().activeDoc();
      const before = app().state.docs.indexOf(left);
      await open('b.csv', csv([['1']]));
      await suite().tabs.closeRight(left);
      expect(app().state.docs.length === before + 1 && app().activeDoc() === left, () => `${app().state.docs.length} open`);
    }],
    ['app', 'app.reveal', 'offered for a document that is a file of this computer', async () => {
      await setDoc('<p>x</p>');
      expect(!app().commands['app.reveal'].enabled(), 'offered without a file');
      const items = suite().tabs.items(app().activeDoc()).filter((i) => i !== 'sep');
      expect(items.length === (DESKTOP ? 5 : 2) && items.every((i) => i.icon && i.label), () => JSON.stringify(items));
    }],
    ['app', 'app.copyPath', 'the path goes to the clipboard', async () => {
      await setDoc('<p>x</p>');
      const doc = app().activeDoc();
      const was = doc.path;
      const caught = catchClipboardWrites();
      const c = navigator.clipboard;
      const texts = [];
      c.writeText = async (text) => { texts.push(text); };
      try { doc.path = 'C:/Docs/a.docx'; await suite().tabs.copyPath(doc); } finally { doc.path = was; caught.restore(); delete c.writeText; }
      expect(JSON.stringify([caught.written, texts]).includes('C:/Docs/a.docx'), () => JSON.stringify([caught.written, texts]));
    }, WEB],
    ['app', 'app.newWindow', 'another window of the program', async () => {
      const was = globalThis.open;
      let asked = null;
      globalThis.open = (url) => { asked = url; return {}; };
      try { expect(await suite().tabs.newWindow() && asked === location.pathname, () => String(asked)); } finally { globalThis.open = was; }
    }, WEB],
    ['app', 'app.tabToWindow', 'offered only for a saved document', async () => {
      await setDoc('<p>x</p>');
      expect(!app().commands['app.tabToWindow'].enabled(), 'offered for a document without a file');
    }],

    // ───────────────────────── the keyboard, names, narrow windows
    ['app', 'app.nextRegion', 'F6 goes round every part of the window and comes back', async () => {
      await setDoc('<p>Round</p>');
      await settings({ leftOpen: true, rightOpen: true, bottomOpen: true }, async () => {
        await settle();
        document.querySelector('#menubar button').focus();
        const seen = [];
        for (let i = 0; i < 12; i += 1) { seen.push(suite().a11y.nextRegion(1)); if (seen.at(-1) === 'menubar') break; }
        for (const id of ['toolbar', 'formatbar', 'left-panel', 'tabs', 'doc-host', 'right-panel', 'bottom-panel', 'statusbar', 'menubar']) expect(seen.includes(id), () => `${id} is not reached: ${seen.join(' ')}`);
      });
    }],
    ['app', 'app.nextRegion', 'the arrow keys move in a bar; every control has a name', async () => {
      await setDoc('<p>Names</p>');
      const first = document.querySelector('#toolbar button:not([disabled])');
      first.focus();
      key(first, 'ArrowRight');
      expect(document.activeElement !== first && document.activeElement.closest('#toolbar'), 'the focus did not move');
      key(document.activeElement, 'ArrowLeft');
      expect(document.activeElement === first, 'nor back');
      const bare = [];
      for (const [name, data] of [[null], ['a.csv', csv([['1']])], ['a.pptx', await deck('One')], ['a.pdf', textPdf(['x'])]]) {
        const doc = name ? await open(name, data) : null;
        await sleep(250);
        bare.push(...suite().a11y.unnamed().map((el) => `${name ?? 'word'}: ${el.outerHTML.slice(0, 110)}`));
        await done(doc);
      }
      await home();
      await sleep(250);
      bare.push(...suite().a11y.unnamed().map((el) => `start: ${el.outerHTML.slice(0, 110)}`));
      await app().showEditor().catch(() => {});
      expect(!bare.length, () => `${bare.length} without a name: ${bare.slice(0, 6).join(' · ')}`);
    }],
    ['app', 'app.nextRegion', 'in a window of 1280, 800 and 390 pixels no button is cut off; there one side panel opens at a time', async () => {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:0;top:0;height:800px;z-index:9999;border:0;background:#fff;';
      const wrong = [];
      const kept = localStorage.getItem('myomnidocs.settings');
      try {
        frame.style.width = '1280px';
        frame.src = '/index.html';
        document.body.append(frame);
        const win = frame.contentWindow;
        await until(() => win.__myomnidocsBooted, 20000, 'the app in a narrow window');
        const a = win.__myomnidocs;
        const look = async (what) => {
          for (const width of what.includes('desktop') ? [1280, 1100, 900, 768] : [1280, 800, 390]) {
            frame.style.width = `${width}px`;
            await sleep(120);
            const d = win.document;
            if (d.documentElement.scrollWidth > width) wrong.push(`${what} ${width}: the page is ${d.documentElement.scrollWidth} wide`);
            for (const b of d.querySelectorAll('#menubar button, #toolbar button, #formatbar button, #formatbar input, #start-page .start-tools > *')) { const r = b.getBoundingClientRect(); if (r.width && r.right > width + 0.5) wrong.push(`${what} ${width}: ${b.dataset.command ?? b.dataset.menu ?? b.className}`); }
          }
        };
        await look('start');
        // (With the styles of the desktop app too: there the bars were wider than a small window.)
        win.document.documentElement.classList.remove('is-web'); await look('start, desktop'); win.document.documentElement.classList.add('is-web');
        await a.newDocument();
        await until(() => !a.transitionRunning(), 4000, 'the editor');
        await look('document');
        win.document.documentElement.classList.remove('is-web'); await look('document, desktop'); win.document.documentElement.classList.add('is-web');
        a.updateSettings({ leftOpen: false, rightOpen: false }, { quiet: true });
        await sleep(60);
        a.run('leftPanel'); await sleep(60);
        a.run('rightPanel'); await sleep(60);
        if (a.state.settings.leftOpen || !a.state.settings.rightOpen) wrong.push('both side panels are open');
      } finally { frame.remove(); if (kept) localStorage.setItem('myomnidocs.settings', kept); }
      expect(!wrong.length, () => `${wrong.length}: ${wrong.slice(0, 8).join(' · ')}`);
    }, WEB],
    ['app', 'app.prevRegion', 'Shift+F6 goes the other way', async () => {
      await setDoc('<p>Back</p>');
      document.querySelector('#toolbar button:not([disabled])').focus();
      expect(suite().a11y.nextRegion(-1) === 'menubar', 'not the menu bar');
    }],
    ['app', 'app.saveTemplate', 'a dialog that closes leaves the caret where it was, and the bars show the document\'s font meanwhile', async () => {
      const v = await setDoc('<p>Caret stays</p>');
      caretAt(v.body.firstElementChild, 5);
      await sleep(160);
      const shown = () => document.querySelector('#fb-font').value + document.querySelector('#fb-size').value;
      const before = shown();
      const run = exec('app.saveTemplate');
      const box = await dialogBox('form');
      await sleep(200);
      app().run('statusBar'); app().run('statusBar');
      await sleep(60);
      expect(shown() === before, () => `${before} → ${shown()}`);
      press(box, 'cancel');
      await run;
      document.execCommand('insertText', false, '!');
      expect(v.body.textContent.startsWith('Caret!'), () => v.body.textContent);
    }, WEB],
    ['app', 'save', 'in a document that takes long to lay out, the pages wait for a pause in the typing', async () => {
      const v = await setDoc('<p>Long</p>');
      await sleep(300);
      const { layout } = v;
      let n = 0;
      try {
        v.layout = (...args) => { n += 1; return layout.apply(v, args); };
        caretAt(v.body.firstElementChild, 0);
        v.layoutCost = 1000;
        for (let i = 0; i < 6; i += 1) { document.execCommand('insertText', false, 'x'); await sleep(60); }
        expect(n === 0, () => `${n} layouts while typing`);
        await until(() => n > 0, 3000, 'the layout after the pause');
        // A command does not wait.
        n = 0; v.layoutCost = 1000; v.typedAt = 0; v.queueLayout();
        await until(() => n > 0, 1000, 'the layout at once');
      } finally { v.layout = layout; v.layoutCost = 0; }
    }],
    ['app', 'app.prevRegion', 'Tab stays inside a dialog', async () => {
      await setDoc('<p>Trap</p>');
      const run = exec('app.keys');
      const box = await dialogBox('keys');
      const list = [...box.querySelectorAll('button:not([disabled]), input')].filter((el) => el.offsetParent && el.tabIndex >= 0);
      list.at(-1).focus();
      key(list.at(-1), 'Tab');
      expect(box.contains(document.activeElement) && document.activeElement !== list.at(-1), 'the focus left the dialog');
      press(box, 'close');
      await run;
    }, WEB],
    ['app', 'app.search', 'a right click in a field shows its commands as one strip of icons', async () => {
      await setDoc('<p>Field</p>');
      await exec('find');
      const field = await until(() => [...document.querySelectorAll('#left-panel input[type="text"], #left-panel input[type="search"], #left-panel input:not([type])')].find((el) => el.offsetParent), 3000, 'the find field');
      typeIn(field, 'word');
      field.focus(); field.select();
      field.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 200 }));
      const menu = await until(() => document.querySelector('.popup-menu'), 2000, 'the menu');
      const buttons = [...menu.querySelectorAll('button')];
      expect(buttons.length >= 6 && new Set(buttons.map((b) => Math.round(b.getBoundingClientRect().top))).size === 1, () => `${buttons.length} buttons in ${new Set(buttons.map((b) => Math.round(b.getBoundingClientRect().top))).size} rows`);
      key(document.activeElement, 'Escape');
      document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    }, WEB],

    // ───────────────────────── versions, recovery, autosave, updates
    ['app', 'app.checkUpdate', 'asks only the address that was set; says what is newer', async () => {
      const { compareVersions } = suite().update;
      expect(compareVersions('1.10.0', '1.9.2') === 1 && compareVersions('v1.0.0', '1.0') === 0 && compareVersions('0.9', '1.0.0') === -1, 'the numbers are compared wrongly');
      const was = globalThis.fetch;
      const asked = [];
      globalThis.fetch = async (url, o) => { asked.push([String(url), o?.credentials]); return new Response(JSON.stringify({ version: '99.1.0', url: 'https://example.com/', notes: 'News' })); };
      try {
        await settings({ updateUrl: '' }, async () => { const run = suite().update.check(); press(await until(() => document.querySelector('.dialog-overlay .popup'), 3000, 'the message'), 'no'); await run; });
        expect(!asked.length, 'something was asked without an address');
        await settings({ updateUrl: 'https://example.com/version.json' }, async () => {
          const run = suite().update.check();
          const box = await until(() => document.querySelector('.dialog-overlay .popup [data-dialog-button="no"]')?.closest('.popup'), 3000, 'the answer');
          expect(box.textContent.includes('99.1.0'), () => box.textContent);
          press(box, 'no');
          expect((await run).newer, 'not newer');
        });
        expect(asked.length === 1 && asked[0][1] === 'omit', () => JSON.stringify(asked));
      } finally { globalThis.fetch = was; }
    }, WEB],
    ['app', 'versions', 'a version of a PDF takes the place of what is open, and Undo brings that back', async () => {
      const versions = await mod('/src/extras/versions.js');
      const doc = await open('v.pdf', textPdf(['First', 'Second']));
      const kept = await versions.saveVersion(doc, 'two pages');
      const e = doc.editor;
      await e.edit('insert', [{ op: 'insertBlank', at: 2, width: 300, height: 300 }]);
      expect(e.pageCount === 3, () => `pages: ${e.pageCount}`);
      await versions.restoreVersion(doc, kept);
      expect(e.pageCount === 2, () => `restored: ${e.pageCount}`);
      await e.undo();
      expect(e.pageCount === 3, () => `undone: ${e.pageCount}`);
      await versions.deleteVersion(doc, kept.id);
      await closeOffice();
    }],
    ['app', 'recoverDocs', 'a changed spreadsheet and presentation are kept aside and come back after a crash', async () => {
      const { session } = suite();
      const { kv } = await mod('/src/suite/store.js');
      const store = kv('recovery-office');
      const book = await open('r.csv', csv([['Kept']]));
      book.editor.dirty = true;
      session.touched(book);
      await session.keepOffice();
      const mine = (await store.entries()).filter(([, v]) => v.name === book.name);
      expect(mine.length === 1, () => `${mine.length} kept`);
      // What another run of the program, gone now, would have left.
      await store.set('gone-session:1', { ...mine[0][1], at: Date.now() });
      await store.set('gone-session:2', { at: Date.now(), name: 'r.pptx', path: '', type: 'slide', ext: 'pptx', data: await deck('Kept slide') });
      await done(book);
      const opened = await session.recover({ keys: ['gone-session:1', 'gone-session:2'] });
      expect(opened.map((d) => d.type).sort().join() === 'sheet,slide' && opened.every((d) => d.editor.dirty && !d.path), () => opened.map((d) => d.name).join());
      expect(!(await store.keys()).some((k) => String(k).startsWith('gone-session')), 'still kept after it was opened');
      for (const d of opened) await done(d);
    }],
    ['app', 'save', 'saving a spreadsheet keeps a version, and the automatic saving writes what has a place', async () => {
      const book = await open('v.csv', csv([['One']]));
      const save = fakeSave();
      try {
        book.handle = { name: 'v.xlsx', createWritable: async () => ({ write: async (c) => { save.saved.push(c); }, close: async () => {} }), getFile: async () => new File([], 'v.xlsx') };
        book.web = true; book.format = 'xlsx'; book.name = 'v.xlsx';
        book.editor.dirty = true;
        expect(await suite().session.autoSave((d) => d === book, true) === 1, 'nothing was saved');
        expect(!book.editor.dirty, 'still changed');
        const { listVersions, deleteVersion } = app().extras.versions;
        const kept = await until(async () => { const l = await listVersions(book); return l.length ? l : null; }, 4000, 'the version');
        for (const v of kept) await deleteVersion(book, v.id);
      } finally { save.restore(); await done(book); }
    }, WEB],
    ['app', 'open', 'a file opened with the browser\'s own window is written back and is in the recent list', async () => {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle('picked.md', { create: true });
      const w = await handle.createWritable(); await w.write('# Picked'); await w.close();
      globalThis.showOpenFilePicker = async () => [handle];
      try {
        await exec('open');
        const e = await until(() => { const x = app().activeEditor('markdown'); return x?.text.includes('Picked') && x; }, 5000, 'the document');
        const doc = app().activeDoc();
        expect(doc.handle === handle, 'it has no handle');
        e.box.focus(); e.box.setSelectionRange(8, 8);
        document.execCommand('insertText', false, ' again');
        await settle();
        await exec('save');
        expect((await (await handle.getFile()).text()).includes('Picked again'), 'the file was not written');
        await until(() => app().state.recent.some((r) => r.path === 'web:picked.md'), 2000, 'the recent list');
        await done(doc);
        await suite().webfiles.openRecent('web:picked.md');
        expect(app().activeEditor('markdown').text.includes('Picked again'), 'it does not open again');
        await done(app().activeDoc());
      } finally { delete globalThis.showOpenFilePicker; app().state.recent = app().state.recent.filter((r) => r.path !== 'web:picked.md'); await root.removeEntry('picked.md').catch(() => {}); }
    }, WEB],
    ['app', 'settings', 'the suite\'s settings are read back as they were set, and broken ones become the usual', async () => {
      const { normalizeSettings } = await mod('/src/domain/settings.js');
      const set = { keepVersions: false, clipboardHistory: false, offlineApp: false, updateUrl: 'https://example.com/v.json', quickAccess: ['bold'], shortcuts: { bold: 'Ctrl+Shift+B' }, pinned: ['C:/a.docx'], folders: ['C:/Docs'], usualTemplates: { word: 't1' } };
      const back = normalizeSettings(JSON.parse(JSON.stringify(normalizeSettings(set))));
      for (const [k, v] of Object.entries(set)) expect(JSON.stringify(back[k]) === JSON.stringify(v), () => `${k}: ${JSON.stringify(back[k])}`);
      const mended = normalizeSettings({ quickAccess: 'x', shortcuts: 3, pinned: {}, folders: null, updateUrl: 5 });
      expect(Array.isArray(mended.quickAccess) && Array.isArray(mended.pinned) && Array.isArray(mended.folders) && typeof mended.shortcuts === 'object' && typeof mended.updateUrl === 'string', () => JSON.stringify(mended).slice(0, 200));
    }],
    // ───────────────────────── the interface's size, high contrast, large files
    ['app', 'settings', 'the interface at 100, 125, 150 and 200 %: nothing cut off, all level, documents keep their size', async () => {
      const { alignmentProblems } = await import('/test/align.js');
      const frame = document.createElement('iframe');
      frame.id = 'ui-frame';
      const size = (z) => { frame.style.cssText = `position:fixed;left:0;top:0;z-index:9999;border:0;background:#fff;width:${1920 / z}px;height:${1040 / z}px;zoom:${z};`; };
      const kept = localStorage.getItem('myomnidocs.settings');
      const wrong = [];
      globalThis.__myomnidocsFrame = size;
      try {
        size(1);
        frame.src = '/index.html';
        document.body.append(frame);
        const win = frame.contentWindow;
        await until(() => win.__myomnidocsBooted, 20000, 'the app in a frame');
        const a = win.__myomnidocs;
        a.updateSettings({ uiZoom: 100, zoom: 1 }, { quiet: true });
        await a.newDocument();
        await until(() => !a.transitionRunning(), 4000, 'the editor');
        const d = win.document;
        // Screen pixels: those of the page inside times the frame's zoom.
        const paper = (z) => d.querySelector('.page-stack .sheet').getBoundingClientRect().width * z;
        const bar = (z) => d.querySelector('#toolbar [data-command="save"]').getBoundingClientRect().width * z;
        const usual = { paper: paper(1), bar: bar(1) };
        for (const percent of [100, 125, 150, 200]) {
          const z = percent / 100;
          a.updateSettings({ uiZoom: percent }, { quiet: true });
          await sleep(350);
          const width = win.innerWidth;
          if (Math.abs(width - 1920 / z) > 1.5) wrong.push(`${percent} %: the page is ${width} wide inside`);
          if (Math.abs(paper(z) - usual.paper) > 2) wrong.push(`${percent} %: the paper is ${Math.round(paper(z))} and not ${Math.round(usual.paper)} wide`);
          if (Math.abs(bar(z) / usual.bar - z) > 0.06) wrong.push(`${percent} %: a tool bar button is ${bar(z) / usual.bar} times as wide`);
          if (d.querySelector('[data-status-zoom]')?.textContent !== '100%') wrong.push(`${percent} %: the document's zoom says ${d.querySelector('[data-status-zoom]')?.textContent}`);
          const cut = (what, sel) => { for (const b of d.querySelectorAll(sel)) { const r = b.getBoundingClientRect(); if (r.width && (r.right > width + 0.5 || r.left < -0.5 || r.bottom > win.innerHeight + 0.5)) wrong.push(`${percent} % ${what}: ${b.dataset.command ?? b.dataset.menu ?? b.className}`); } };
          cut('bars', '#menubar button, #toolbar button, #formatbar button, #formatbar input, #statusbar button');
          wrong.push(...alignmentProblems('#toolbar, #formatbar', { doc: d, bars: ['#menubar', '#statusbar'] }).map((p) => `${percent} %: ${p}`));
          // A menu, and the strip of the text commands.
          d.querySelector('#menubar [data-menu]').click();
          await sleep(120);
          if (!d.querySelector('.popup-menu')) wrong.push(`${percent} %: no menu`);
          cut('menu', '.popup-menu');
          d.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          const p = a.view().body.querySelector('p');
          p.textContent = 'some words';
          win.getSelection().selectAllChildren(p);
          const at = p.getBoundingClientRect();
          p.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: at.left + 20, clientY: at.top + 5 }));
          await sleep(120);
          const menu = d.querySelector('.popup-menu');
          if (!menu) wrong.push(`${percent} %: no strip`); else { cut('strip', '.popup-menu, .popup-menu button'); wrong.push(...alignmentProblems('.popup-menu', { doc: d }).map((x) => `${percent} %: ${x}`)); }
          d.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          await sleep(60);
          a.run('settings');
          await sleep(300);
          if (!d.querySelector('[data-settings-tab]')) wrong.push(`${percent} %: no settings window`);
          cut('settings', '.popup-foot button, [data-settings-tab]');
          wrong.push(...alignmentProblems('.settings-page', { doc: d }).map((x) => `${percent} %: ${x}`));
          d.activeElement.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          await sleep(150);
        }
        expect(!wrong.length, () => `${wrong.length}: ${wrong.slice(0, 8).join(' · ')}`);
      } finally {
        delete globalThis.__myomnidocsFrame;
        frame.remove();
        if (kept === null) localStorage.removeItem('myomnidocs.settings'); else localStorage.setItem('myomnidocs.settings', kept);
      }
    }, WEB],
    ['app', 'themeMenu', 'the two high-contrast themes: text, lines and buttons stand out by 7 to 1 or more', async () => {
      const { CONTRAST_THEMES, THEMES, contrast } = await mod('/src/themes.js');
      expect(CONTRAST_THEMES.length === 2 && CONTRAST_THEMES.some((x) => x.dark) && CONTRAST_THEMES.some((x) => !x.dark) && CONTRAST_THEMES.every((x) => THEMES.includes(x)), 'not one dark and one light');
      for (const { id, colors: c } of CONTRAST_THEMES) {
        for (const ground of [c.bg, c.surface]) for (const k of ['text', 'muted', 'accent', 'border']) expect(contrast(c[k], ground) >= (k === 'text' ? 15 : 7), () => `${id}: ${k} ${c[k]} on ${ground} is ${contrast(c[k], ground).toFixed(1)}`);
      }
    }],
    ['app', 'open', 'opening a file can be cancelled; the window with the button goes away', async () => {
      await setDoc('<p>Stays</p>');
      const { Cancelled, openProgress } = await mod('/src/ui/progress.js');
      const progress = openProgress({ title: 'Opening', detail: 'big.xlsx' });
      let late = null;
      let end;
      const job = progress.run(() => new Promise((r) => { end = r; }), (r) => { late = r; }).then(() => null, (e) => e);
      await sleep(20);
      document.querySelector('.progress-cancel').click();
      expect((await job) instanceof Cancelled, 'not cancelled');
      end('too late');
      await sleep(20);
      expect(late === 'too late', 'the late result was not handed back');
      progress.close();
      const docs = app().state.docs.length;
      const opening = app().openFile({ file: new File([new Uint8Array(1_200_000).fill(49)], 'long.csv'), path: 'long.csv' });
      await until(() => document.querySelector('.progress-cancel'), 1000, 'the window');
      document.querySelector('.progress-cancel').click();
      expect((await opening) === null && app().state.docs.length === docs && !document.querySelector('.progress-layer'), 'it was opened all the same, or the window stayed');
    }, WEB],
    ['app', 'open', 'the cells of a big sheet, sent as one text, are those sent one by one', async () => {
      const name = 'cells.csv';
      const data = csv([['Name', 'Value', 'Day', 'Share', 'Sum'], ['가나다', '1234.5', '2026-01-02', '12%', '=B2*2'], ['"a ""b"""', '-0.1', '', 'TRUE', '=1/0'], ['007x', '1e300', '10:30', '0', '="t"&A2']]);
      const book = await core('sheet.open', { name, data });
      const { core: plain } = await mod('/src/platform/core.js').then((m) => ({ core: m.wasmCall }));
      const other = await plain('sheet.open', { name, data });
      const same = (x) => JSON.stringify(x.sheets[0].cells.map((c) => Object.fromEntries(Object.entries(c).sort())));
      expect(other.sheets[0].cells.length >= 17 && same(book) === same(other), () => `${same(book)}\n${same(other)}`);
    }, WEB],
    ['app', 'open', 'a long document: the pages are laid out once, and typed letters stand where they belong meanwhile', async () => {
      await setDoc(Array.from({ length: 1600 }, (_, i) => `<p>${i} one two three four five six seven eight nine ten</p>`).join(''));
      const v = app().view();
      await settle();
      let laid = 0;
      const was = v.layoutPages;
      v.layoutPages = function count() { laid += 1; return was.call(this); };
      try {
        v.layoutIfNeeded();
        expect(laid === 0, 'laid out again for nothing');
        const p = v.body.children[700];
        caretAt(p, -1);
        for (const letter of 'typed') {
          document.execCommand('insertText', false, letter);
          const range = document.createRange();
          const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
          let last = null;
          for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.data.length) last = n;
          range.setStart(last, last.length - 1); range.setEnd(last, last.length);
          const r = range.getBoundingClientRect();
          const q = p.getBoundingClientRect();
          expect(r.width > 0 && r.top >= q.top - 2 && r.bottom <= q.bottom + 2, () => `"${letter}" stands at ${r.top}–${r.bottom}, its paragraph at ${q.top}–${q.bottom}`);
          await sleep(30);
        }
        expect(p.textContent.endsWith('tentyped'), p.textContent);
        v.layoutIfNeeded();
        expect(laid > 0, 'not laid out after typing');
        await until(() => /\d/.test(document.querySelector('#statusbar [data-command="wordCount"]')?.textContent ?? ''), 4000, 'the number of words');
      } finally { delete v.layoutPages; }
    }],
  ];
}
