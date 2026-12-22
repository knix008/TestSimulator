// The extras: macros (recorder, editor, sandbox, storage in documents, security, keys and buttons),
// co-editing (sessions, participants, named versions), the AI assistant (every action of every
// editor, against the stand-in model server of the test run), cloud drives (against the stand-in
// WebDAV drive) and sharing. Loaded by test/checks.js, which passes its helpers. Each check:
// [group, command id, what it shows, async fn, opts?]. A check that answers an in-page dialog is WEB
// (on the desktop that dialog is a window of its own); its twin calls the same code with the answers.
export default function checks(h) {
  const { app, mod, expect, until, settle, exec, dialogBox, press, fill, closeOffice, tr, WEB, DESKTOP, caretAt, selectText, textPdf } = h;
  /** A word-processor document with `html` (a spreadsheet, presentation or PDF a check before left open is closed first). */
  const setDoc = async (html) => { if (app().activeDoc()?.editor) await closeOffice(); return h.setDoc(html); };
  const ex = () => app().extras;
  const v = () => app().view();
  const fake = () => {
    expect(globalThis.__fakeServer, 'the test run gives no stand-in server (globalThis.__fakeServer)');
    return String(globalThis.__fakeServer).replace(/\/?$/, '/');
  };
  const quietly = async (fn) => { globalThis.__myomnidocsQuiet = true; try { return await fn(); } finally { delete globalThis.__myomnidocsQuiet; } };
  const enabled = (id) => { const c = app().commands[id]; return !c.enabled || c.enabled(); };
  const b64 = (text) => { const bytes = new TextEncoder().encode(text); let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };

  // ───────────────────────── macros

  /** Removes the user's macros a check made (the store is this test profile's). */
  const clearMacros = () => { for (const m of ex().macros.appMacros()) ex().macros.removeMacro(m.id, null, { quiet: true }); };
  const runCode = (code, opts) => ex().macros.runMacro({ id: '', name: 'check', code, scope: 'app' }, opts);

  /** A new word document with macros of its own, saved as .docm and opened again (macros off). */
  async function docmWithMacro(code = 'await doc.addParagraph("from the document macro");') {
    await setDoc('<p>Has a macro</p>');
    const doc = app().activeDoc();
    doc.macros = [];
    ex().macros.saveMacro({ name: 'DocMacro', code, scope: 'document' }, doc);
    const data = await ex().docBytes(doc, 'docm');
    const opened = await ex().openBytes('macro.docm', data);
    return { data, opened };
  }

  // ───────────────────────── the AI assistant

  function aiOn(kind = 'local') {
    app().updateSettings({ aiKind: kind, aiUrl: `${fake()}__fake/ai${kind === 'compatible' ? '/v1' : ''}`, aiModel: kind === 'local' ? 'fake-model' : 'fake-compatible' }, { quiet: true });
  }
  async function aiRun(id, prompt) {
    aiOn();
    if (prompt !== undefined) ex().ai.ai.prompt = prompt;
    await exec(id);
    const state = ex().ai.ai;
    await until(() => !state.busy, 10000, 'the answer');
    expect(!state.error, () => `${id}: ${state.error}`);
    expect(state.answer, `${id}: no answer`);
    expect(document.querySelector('#right-panel [data-assist-answer]'), `${id}: the answer is not previewed in the panel`);
    return state.answer;
  }
  const aiInsert = async () => { expect(await ex().ai.insertAnswer(), 'nothing was inserted'); await settle(); };
  const wordWith = async (html, pick) => { const view = await setDoc(html); if (pick) selectText(view.body, pick); else caretAt(view.body.lastElementChild, -1); return view; };

  async function sheet() {
    await closeOffice('sheet');
    await exec('newSheet');
    const e = await until(() => app().activeEditor('sheet'), 5000, 'the spreadsheet');
    return e;
  }
  const setCells = (e, cells) => e.apply('check', cells.map(([r, c, input]) => ({ op: 'set', sheet: e.sheetIndex, r, c, input })));

  async function slides() {
    await closeOffice('slide');
    await exec('newSlide');
    return until(() => app().activeEditor('slide'), 5000, 'the presentation');
  }
  async function pdf() {
    await closeOffice('pdf');
    await app().openOfficeBytes('ai.pdf', textPdf(['Alpha page text about apples', 'Beta page text']));
    return until(() => app().activeEditor('pdf'), 5000, 'the PDF');
  }
  const replaceCheck = (id, reply) => ['ai', id, `replaces the selection with the answer (${reply}); Undo takes it back`, async () => {
    const view = await wordWith('<p>Alpha beta gamma.</p>', 'beta gamma');
    await aiRun(id);
    await aiInsert();
    expect(view.body.textContent.includes(reply) && !view.body.textContent.includes('beta gamma'), () => `text: ${view.body.textContent}`);
    app().undo();
    await settle();
    expect(view.body.textContent.includes('beta gamma'), 'Undo did not bring the text back');
  }];

  // ───────────────────────── cloud drives

  const DRIVE = { id: 'fakedav', kind: 'webdav', name: 'Fake drive', user: 'u' };
  /** Someone else changes the file on the stand-in drive (its version moves on). On the desktop the page is of another origin: the answer cannot be read, the change is made all the same. */
  const bump = (path) => fetch(`${fake()}__fake/dav${path}`, { method: 'POST', mode: 'no-cors' }).catch(() => null);
  async function driveOn() {
    const drive = { ...DRIVE, url: `${fake()}__fake/dav` };
    app().updateSettings({ cloudDrives: [drive] }, { quiet: true });
    await ex().cloud.setPassword(drive.id, 'p');
    return ex().cloud.drives().find((d) => d.id === drive.id);
  }
  /** A small document written to the drive: { drive, path }. */
  async function onDrive(name = 'cloud-check.odocx', text = 'Cloud text 구름') {
    const drive = await driveOn();
    await setDoc(`<p>${text}</p>`);
    const data = await ex().docBytes(app().activeDoc(), 'odocx');
    const path = `/Docs/${name}`;
    await ex().cloud.write(drive, path, data, '');
    return { drive, path, name };
  }

  return [
    // ── macros
    ['macros', 'macro.record', 'records typed text and commands; the recorded macro does it again', async () => {
      clearMacros();
      const view = await setDoc('<p>Start</p>');
      caretAt(view.body.firstElementChild, -1);
      await exec('macro.record');
      expect(ex().macros.isRecording(), 'not recording');
      view.body.focus();
      document.execCommand('insertText', false, ' recorded words');
      await settle();
      app().run('alignCenter');
      await settle();
      const macro = await ex().macros.stopRecording({ name: 'Recorded check', scope: 'app' });
      expect(macro && /insertText\(" recorded words"\)/.test(macro.code) && /app\.run\("alignCenter"\)/.test(macro.code), () => `code: ${macro?.code}`);
      const again = await setDoc('<p>Again</p>');
      caretAt(again.body.firstElementChild, -1);
      const result = await ex().macros.runMacro(ex().macros.findMacro(macro.id));
      expect(result.ok, () => `run: ${result.error} (line ${result.line})`);
      expect(again.body.textContent.includes('recorded words'), () => `text: ${again.body.textContent}`);
      clearMacros();
    }],
    ['macros', 'macro.record', 'records cells set in a spreadsheet as sheet.setValue / setFormula', async () => {
      const e = await sheet();
      await exec('macro.record');
      await setCells(e, [[0, 0, '5'], [1, 0, '=A1*2']]);
      const macro = await ex().macros.stopRecording({ name: 'Cells', scope: 'app' });
      expect(/sheet\.setValue\("A1", "5"\)/.test(macro.code) && /sheet\.setFormula\("A2", "=A1\*2"\)/.test(macro.code), () => macro.code);
      clearMacros();
      await closeOffice('sheet');
    }],
    ['macros', 'macro.record', 'stopping asks for a name and where to keep the macro', async () => {
      clearMacros();
      const view = await setDoc('<p>Start</p>');
      caretAt(view.body.firstElementChild, -1);
      await exec('macro.record');
      view.body.focus();
      document.execCommand('insertText', false, 'x');
      await settle();
      const done = exec('macro.record');
      const box = await dialogBox('form');
      fill(box, { name: 'Asked name', scope: 'document' });
      press(box, 'ok');
      await done;
      expect(app().activeDoc().macros?.some((m) => m.name === 'Asked name'), 'the macro is not kept in the document');
    }, WEB],
    ['macros', 'macro.run', 'runs a macro in the sandbox against the word processor\'s object model', async () => {
      const view = await setDoc('<p>One</p><p>Two</p>');
      const result = await runCode('const n = await doc.paragraphCount();\nawait doc.addParagraph("Count " + n, "h2");\nawait doc.setParagraph(0, "First");\nprint(await doc.getParagraph(0), await app.editorType());');
      expect(result.ok, () => `${result.error} (line ${result.line})`);
      expect(view.body.querySelector('h2')?.textContent === 'Count 2' && view.body.firstElementChild.textContent === 'First', () => view.body.innerHTML);
      expect(result.output.join('|') === 'First word', () => `output: ${result.output}`);
      app().undo(); await settle();
      expect(!view.body.querySelector('h2') || view.body.firstElementChild.textContent !== 'First', 'each change is an undo step');
    }],
    ['macros', 'macro.run', 'runs against the spreadsheet, the presentation and the PDF object models', async () => {
      const e = await sheet();
      let r = await runCode('await sheet.setValues("A1:B2", [[1, 2], [3, 4]]);\nawait sheet.setFormula("C1", "=SUM(A1:B2)");\nprint(await sheet.getValue("C1"), (await sheet.getValues("A1:B1")).join(","));');
      expect(r.ok && r.output[0] === '10 1,2', () => `sheet: ${r.error ?? r.output}`);
      expect(e.cell(0, 2)?.i === '=SUM(A1:B2)', 'the formula is not in C1');
      await closeOffice('sheet');
      const s = await slides();
      r = await runCode('const before = await slides.count();\nawait slides.add();\nawait slides.setTitle(before, "Macro slide");\nawait slides.setNotes(before, "notes");\nprint(await slides.count() - before, await slides.getTitle(before));');
      expect(r.ok && r.output[0] === '1 Macro slide', () => `slides: ${r.error ?? r.output}`);
      expect(s.pres.slides.at(-1).notes === 'notes', 'no notes');
      await closeOffice('slide');
      const p = await pdf();
      r = await runCode('print(await pdf.pageCount());\nawait pdf.addNote(0, 100, 700, "From a macro");\nprint((await pdf.annotations(0)).length);\nprint((await pdf.pageText(0)).includes("Alpha"));');
      expect(r.ok && r.output.join('|') === '2|1|true', () => `pdf: ${r.error ?? r.output}`);
      expect(p, 'no PDF');
      await closeOffice('pdf');
    }],
    ['macros', 'macro.run', 'the Run macro dialog lists the macros and runs the one picked', async () => {
      clearMacros();
      const m = ex().macros.saveMacro({ name: 'Dialog run', code: 'await doc.addParagraph("ran from dialog");', scope: 'app' });
      const view = await setDoc('<p>x</p>');
      const done = exec('macro.run');
      const box = await dialogBox('form');
      fill(box, { id: m.id });
      press(box, 'ok');
      await done;
      await until(() => view.body.textContent.includes('ran from dialog'), 4000, 'the macro to run');
      clearMacros();
    }, WEB],
    ['macros', 'macro.run', 'a spreadsheet form button runs the macro named in it', async () => {
      clearMacros();
      ex().macros.saveMacro({ name: 'ButtonMacro', code: 'await sheet.setValue("A1", "pressed");', scope: 'app' });
      const e = await sheet();
      e.select(2, 2);
      await exec('sh.ctlButton');
      const ctl = (e.sheet.controls ?? []).at(-1);
      expect(ctl?.kind === 'button', 'no button');
      await e.apply('check', [{ op: 'control', sheet: e.sheetIndex, id: ctl.id, control: { ...ctl, macro: 'ButtonMacro' } }]);
      const button = await until(() => e.objects.querySelector(`[data-obj="control:${ctl.id}"] button.misc-button`), 3000, 'the button on the sheet');
      button.click();
      await until(() => e.cell(0, 0)?.v === 'pressed', 4000, 'the macro to set A1');
      clearMacros();
      await closeOffice('sheet');
    }],
    ['macros', 'macro.editor', 'the sandbox has no network, files or storage; an error names its line; Step pauses at each call', async () => {
      await setDoc('<p>x</p>');
      let r = await runCode('print(typeof fetch, typeof XMLHttpRequest, typeof indexedDB, typeof WebSocket, typeof importScripts);');
      expect(r.ok && r.output[0] === 'undefined undefined undefined undefined undefined', () => `reachable: ${r.output} ${r.error ?? ''}`);
      r = await runCode('const a = 1;\nawait doc.getParagraph(99);');
      expect(!r.ok && r.line === 2, () => `error line ${r.line}: ${r.error}`);
      r = await runCode('const a = 1;\nconst b = 2;\nnotDefined();');
      expect(!r.ok && r.line === 3, () => `error line ${r.line}: ${r.error}`);
      const m = ex().macros;
      const run = runCode('await doc.addParagraph("s1");\nawait doc.addParagraph("s2");', { step: true });
      await until(() => m.runState().paused && m.runState().line === 1, 4000, 'a pause before line 1');
      m.stepMacro();
      await until(() => m.runState().paused && m.runState().line === 2, 4000, 'a pause before line 2');
      expect(v().body.textContent.includes('s1') && !v().body.textContent.includes('s2'), 'Step did not run one call');
      m.continueMacro();
      expect((await run).ok, 'did not finish');
      const stopping = runCode('await app.wait(5000);\nawait doc.addParagraph("never");');
      await until(() => m.runState().running, 3000, 'the macro to start');
      m.stopMacro();
      expect((await stopping).stopped && !v().body.textContent.includes('never'), 'Stop did not stop it');
      // The editor colours the code.
      const { highlight } = await mod('/src/extras/macroeditor.js');
      const html = highlight('// note\nconst s = "text"; await sheet.setValue("A1", 2);');
      expect(html.includes('tk-comment') && html.includes('tk-string') && html.includes('tk-keyword') && html.includes('tk-model') && html.includes('tk-number'), () => html);
    }],
    ['macros', 'macro.editor', 'the macro editor writes, saves, runs and shows the output and the error line', async () => {
      clearMacros();
      await setDoc('<p>x</p>');
      const done = exec('macro.editor');
      const box = await until(() => document.querySelector('.dialog-overlay [data-dialog="macroEditor"]'), 4000, 'the macro editor');
      box.querySelector('[data-me="new"]').click();
      await settle();
      const name = box.querySelector('[data-mf="name"]');
      name.value = 'Editor macro'; name.dispatchEvent(new Event('input', { bubbles: true }));
      const code = box.querySelector('[data-mf="code"]');
      code.value = 'print("hello from the editor");\nawait doc.addParagraph("added");'; code.dispatchEvent(new Event('input', { bubbles: true }));
      expect(box.querySelectorAll('.macro-gutter .gl').length >= 2 && box.querySelector('.macro-highlight .tk-model'), 'no line numbers or colours');
      box.querySelector('[data-me="save"]').click();
      await until(() => ex().macros.appMacros().some((m) => m.name === 'Editor macro'), 4000, 'the macro saved');
      box.querySelector('[data-me="run"]').click();
      await until(() => box.querySelector('.macro-output')?.textContent.includes('hello from the editor'), 5000, 'the output');
      code.value = 'const a = 1;\nawait doc.getParagraph(42);'; code.dispatchEvent(new Event('input', { bubbles: true }));
      box.querySelector('[data-me="run"]').click();
      await until(() => box.querySelector('.macro-gutter .gl-error')?.textContent === '2', 5000, 'line 2 marked');
      press(box, 'close');
      const confirm = await until(() => document.querySelector('.dialog-overlay .popup[data-dialog="confirm"]') ?? (box.isConnected ? null : true), 3000, 'the editor to close');
      if (confirm !== true) press(confirm, 'yes');
      await done;
      clearMacros();
    }, WEB],
    ['macros', 'macro.enable', 'macros in an opened .docm stay off (message bar) until enabled; the document keeps them', async () => {
      app().updateSettings({ macroTrust: 'ask' }, { quiet: true });
      const { opened } = await docmWithMacro();
      const doc = app().activeDoc();
      expect(doc === opened && doc.macros?.length === 1 && doc.macrosEnabled === false, () => `macros ${doc.macros?.length}, enabled ${doc.macrosEnabled}`);
      expect(doc.format === 'docm', () => `format ${doc.format}`);
      await until(() => !document.querySelector('#message-bar').hidden && document.querySelector('#message-bar [data-message-act="enable"]'), 3000, 'the message bar');
      const blocked = await ex().macros.runMacro(ex().macros.findMacro('DocMacro'));
      expect(!blocked.ok && !v().body.textContent.includes('from the document macro'), 'a disabled macro ran');
      await exec('macro.enable');
      expect(doc.macrosEnabled === true && document.querySelector('#message-bar').hidden, 'not enabled');
      const ran = await ex().macros.runMacro(ex().macros.findMacro('DocMacro'));
      expect(ran.ok && v().body.textContent.includes('from the document macro'), () => `run: ${ran.error}`);
      // "Disable all": the bar offers no Enable, and Enable refuses.
      app().updateSettings({ macroTrust: 'disable' }, { quiet: true });
      await docmWithMacro();
      expect(!enabled('macro.enable') || !ex().macros.enableMacros(), 'Enable worked with every macro disabled');
      app().updateSettings({ macroTrust: 'ask' }, { quiet: true });
    }],
    ['macros', 'macro.security', 'a VBA project is kept when saved macro-enabled (and dropped from .docx), even one that cannot be read; the bar asks first', async () => {
      const native = await mod('/src/platform/native.js');
      await setDoc('<p>With VBA</p>');
      const plain = await native.core('export', { doc: await app().modelOf(app().activeDoc()), format: 'docx' });
      const vba = { dir: 'word', files: { 'word/vbaProject.bin': b64('fake vba project'), 'word/vbaData.xml': b64('<wne:vbaSuppData xmlns:wne="http://schemas.microsoft.com/office/word/2006/wordml"/>') } };
      const docm = await native.core('pkg.embed', { data: plain, macros: [], vba, macroEnabled: true });
      const doc = await ex().openBytes('vba.docm', docm);
      expect(doc.vba?.files?.['word/vbaProject.bin'], 'the VBA project was not read');
      await until(() => document.querySelector('#message-bar [data-message="macros"]')?.textContent.includes('VBA'), 3000, 'the VBA notice');
      expect(doc.macrosEnabled === false, 'allowed without asking');
      const again = await native.core('pkg.extras', { data: await ex().docBytes(doc, 'docm') });
      expect(again.vba?.files?.['word/vbaProject.bin'] === vba.files['word/vbaProject.bin'], 'the VBA project was not kept in the .docm');
      const asDocx = await native.core('pkg.extras', { data: await ex().docBytes(doc, 'docx') });
      expect(!asDocx.vba, 'a .docx must not carry the VBA project');
      // Macros of the app's own format and of a workbook and a presentation are kept in their packages too.
      ex().macros.saveMacro({ name: 'Kept', code: 'print(1);', scope: 'document' }, doc);
      const own = await native.core('pkg.extras', { data: await ex().docBytes(doc, 'odocx') });
      expect(own.macros?.[0]?.name === 'Kept', 'not kept in .odocx');
      const e = await sheet();
      const book = app().activeDoc();
      ex().macros.saveMacro({ name: 'BookMacro', code: 'print(2);', scope: 'document' }, book);
      const xlsm = await native.core('pkg.extras', { data: await ex().docBytes(book, 'xlsm') });
      expect(xlsm.macros?.[0]?.name === 'BookMacro' && e, 'not kept in .xlsm');
      await closeOffice('sheet');
      await slides();
      const deck = app().activeDoc();
      ex().macros.saveMacro({ name: 'DeckMacro', code: 'print(3);', scope: 'document' }, deck);
      const pptx = await native.core('pkg.extras', { data: await ex().docBytes(deck, 'pptx') });
      expect(pptx.macros?.[0]?.name === 'DeckMacro', 'not kept in .pptx');
      await closeOffice('slide');
    }],
    ['macros', 'macro.security', 'Trust: folders listed as trusted run their documents\' macros without asking', async () => {
      const m = ex().macros;
      const doc = { path: 'C:\\Trusted\\Plans\\a.docm', macros: [] };
      app().updateSettings({ macroTrust: 'trusted', macroTrustedFolders: 'C:\\Trusted\\Plans' }, { quiet: true });
      m.adoptExtras(doc, { macros: [{ name: 'T', code: 'print(1)' }], vba: null });
      expect(doc.macrosEnabled === true, 'a trusted folder did not count');
      const other = { path: 'C:\\Elsewhere\\b.docm' };
      m.adoptExtras(other, { macros: [{ name: 'T', code: 'print(1)' }], vba: null });
      expect(other.macrosEnabled === false, 'another folder counted as trusted');
      app().updateSettings({ macroTrust: 'ask', macroTrustedFolders: '' }, { quiet: true });
    }],
    ['macros', 'macro.security', 'opens Settings at the Macros tab', async () => {
      const done = exec('macro.security');
      const box = await dialogBox('settings');
      await until(() => box.querySelector('[data-settings-tab="macros"].active'), 2000, 'the Macros tab');
      expect(box.querySelector('[data-setting="macroTrust"]') && box.querySelector('[data-setting="macroTrustedFolders"]'), 'no trust settings');
      press(box, 'close');
      await done;
    }, WEB],
    ['macros', 'macro.assign', 'a macro runs from its shortcut key and its quick-access button', async () => {
      clearMacros();
      const m = ex().macros.saveMacro({ name: 'Keyed', code: 'await doc.addParagraph("by key");', scope: 'app', key: 'Ctrl+Shift+Y', qat: true });
      const view = await setDoc('<p>x</p>');
      view.body.focus();
      view.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Y', code: 'KeyY', ctrlKey: true, shiftKey: true, bubbles: true }));
      await until(() => view.body.textContent.includes('by key'), 4000, 'the macro to run from its key');
      ex().renderToolbar();
      const button = await until(() => document.querySelector(`#toolbar [data-macro-run="${m.id}"]`), 3000, 'the quick-access button');
      button.click();
      await until(() => (view.body.textContent.match(/by key/g) ?? []).length === 2, 4000, 'the macro to run from its button');
      // A key a command already has cannot be given to a macro.
      const { normalizeKey } = await mod('/src/extras/macroeditor.js');
      expect(normalizeKey('shift+ctrl+y') === 'Ctrl+Shift+Y', () => normalizeKey('shift+ctrl+y'));
      clearMacros();
    }],
    ['macros', 'macro.assign', 'the Assign dialog gives a key and a quick-access button; a taken key is refused', async () => {
      clearMacros();
      const m = ex().macros.saveMacro({ name: 'To assign', code: 'print(1);', scope: 'app' });
      await setDoc('<p>x</p>');
      let done = exec('macro.assign');
      let box = await dialogBox('form');
      fill(box, { id: m.id, key: 'Ctrl+B', qat: false });
      press(box, 'ok');
      await done;
      expect(!ex().macros.findMacro(m.id).key, 'a taken key was given');
      done = exec('macro.assign');
      box = await dialogBox('form');
      fill(box, { id: m.id, key: 'ctrl+alt+shift+j', qat: true });
      press(box, 'ok');
      await done;
      const after = ex().macros.findMacro(m.id);
      expect(after.key === 'Ctrl+Shift+Alt+J' && after.qat, () => JSON.stringify(after));
      clearMacros();
    }, WEB],
    ['macros', 'macro.reference', 'opens the user\'s guide at its Macro reference', async () => {
      let url = '';
      const original = globalThis.open;
      globalThis.open = (u) => { url = String(u); return { focus() {} }; };
      try { await exec('macro.reference'); } finally { globalThis.open = original; }
      expect(url.includes('view=guide'), () => `opened ${url}`);
      // The guide window goes to the Macro reference section (it reads the headings the app left for it).
      expect(localStorage.getItem('myomnidocs.guideJump')?.includes('Macro reference'), 'no section asked for');
      localStorage.removeItem('myomnidocs.guideJump');
    }, WEB],
    ['macros', 'macro.reference', 'both guides have a Macro reference that names every call of the object model', async () => {
      const { API } = await mod('/src/extras/macros.js');
      for (const file of ['doc/UsersGuide.md', 'doc/UsersGuide.en.md']) {
        const text = await (await fetch(new URL(`/${file}`, location.origin))).text();
        expect(/^##+ .*(Macro reference|매크로 참조)/m.test(text), `${file}: no Macro reference section`);
        const missing = Object.keys(API).filter((name) => !text.includes(name));
        expect(!missing.length, () => `${file} does not name: ${missing.join(', ')}`);
      }
    }],

    // ── co-editing
    ['collab', 'collab.start', 'in the browser, hosting says the desktop app hosts sessions', async () => {
      await setDoc('<p>x</p>');
      const done = exec('collab.start');
      const box = await dialogBox();
      expect(box.textContent.includes(await tr('collab.hostDesktopOnly')), 'not explained');
      press(box, 'ok');
      await done;
    }, WEB],
    ['collab', 'collab.start', 'a session starts on this computer with a code, lists its owner, and stops when it ends', async () => {
      await setDoc('<p>Shared text</p>');
      // In the browser a page cannot listen: the WEB check shows the message.
      if (!DESKTOP) { expect(!ex().collab.S.session, 'a session without a host'); return; }
      const native = await mod('/src/platform/native.js');
      const session = await ex().collab.startSession({ ask: false });
      try {
        expect(session && ex().collab.S.status === 'on' && session.owner, 'no session');
        expect(/^127\.0\.0\.1:\d+$/.test(session.address), () => `listens on ${session.address}`);
        expect(session.link.includes(`?join=${encodeURIComponent(session.code)}`), () => session.link);
        const status = await native.invokeCommand('collab_status');
        expect(status?.running && status.peers?.length >= 1 && status.peers[0].owner, () => JSON.stringify(status));
        // Without the code nobody gets in.
        const denied = await new Promise((resolve) => {
          const ws = new WebSocket(`ws://${session.address}/collab`);
          ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', code: 'WRONG', name: 'x' }));
          ws.onmessage = (e) => { resolve(JSON.parse(e.data)); ws.close(); };
          ws.onerror = () => resolve({ t: 'error' });
        });
        expect(denied.t === 'denied', () => JSON.stringify(denied));
      } finally { await ex().collab.leaveSession(); }
      const after = await native.invokeCommand('collab_status');
      expect(!after?.running, 'the server still listens after the session ended');
    }],
    ['collab', 'collab.join', 'joining an address where nothing listens fails with a message', async () => {
      let error = '';
      try { await ex().collab.joinSession({ address: '127.0.0.1:9', code: 'ABCD' }); } catch (e) { error = String(e?.message ?? e); }
      expect(error.includes('127.0.0.1:9') && !ex().collab.S.session, () => `error: ${error}`);
    }],
    ['collab', 'collab.join', 'the Join dialog asks for the address, the code and the name', async () => {
      const done = exec('collab.join');
      const box = await dialogBox('form');
      expect(box.querySelector('[data-field="address"]') && box.querySelector('[data-field="code"]') && box.querySelector('[data-field="name"]'), 'fields missing');
      press(box, 'cancel');
      await done;
    }, WEB],
    ['collab', 'collab.leave', 'is only offered in a session; leaving ends it', async () => {
      await setDoc('<p>x</p>');
      if (!DESKTOP) { expect(!enabled('collab.leave'), 'Leave is offered without a session'); return; }
      await ex().collab.startSession({ ask: false });
      expect(enabled('collab.leave'), 'Leave is not offered in a session');
      await exec('collab.leave');
      expect(!ex().collab.S.session && !enabled('collab.leave'), 'the session did not end');
    }],
    ['collab', 'collab.panel', 'shows participants and chat (or how to start a session)', async () => {
      await setDoc('<p>x</p>');
      await exec('collab.panel');
      const panel = await until(() => document.querySelector('#right-panel [data-assist-host]') && document.querySelector('#right-panel'), 3000, 'the panel');
      expect(panel.querySelector('[data-assist-tab="people"].active'), 'not the people tab');
      expect(panel.textContent.includes(await tr('collab.none')), 'no hint without a session');
      if (DESKTOP) {
        await ex().collab.startSession({ ask: false });
        try {
          await until(() => panel.querySelector('[data-chat-form]') && panel.querySelector('.peer'), 3000, 'participants and chat');
          const input = panel.querySelector('[data-chat-input]');
          input.value = 'hello team';
          panel.querySelector('[data-chat-form]').requestSubmit();
          await until(() => panel.querySelector('.chat-list')?.textContent.includes('hello team'), 3000, 'the chat line');
        } finally { await ex().collab.leaveSession(); }
      }
      await exec('collab.panel');
      expect(!document.querySelector('[data-assist-host], [data-assist-tab]:not([data-assist-tab="ai"])'), 'did not close');
    }],
    ['collab', 'collab.saveVersion', 'keeps a named version; restoring it brings the text back as one undo step', async () => {
      const view = await setDoc('<p>Version one text</p>');
      const doc = app().activeDoc();
      const saved = await ex().versions.saveVersion(doc, 'First draft');
      const list = await ex().versions.listVersions(doc);
      expect(list.some((x) => x.id === saved.id && x.name === 'First draft'), () => JSON.stringify(list));
      await setDoc('<p>Changed afterwards</p>');
      await ex().versions.restoreVersion(doc, saved);
      await settle();
      expect(view.body.textContent.includes('Version one text'), () => `text: ${view.body.textContent}`);
      app().undo(); await settle();
      expect(view.body.textContent.includes('Changed afterwards'), 'the restore is not one undo step');
      await ex().versions.deleteVersion(doc, saved.id);
      expect(!(await ex().versions.listVersions(doc)).some((x) => x.id === saved.id), 'not deleted');
    }],
    ['collab', 'collab.saveVersion', 'asks for the version\'s name', async () => {
      await setDoc('<p>Named</p>');
      const done = exec('collab.saveVersion');
      const box = await dialogBox('form');
      fill(box, { name: 'Asked version' });
      press(box, 'ok');
      await done;
      expect((await ex().versions.listVersions(app().activeDoc())).some((x) => x.name === 'Asked version'), 'not kept');
    }, WEB],
    ['collab', 'collab.versions', 'the panel lists the named versions of a spreadsheet; Restore puts one back', async () => {
      const e = await sheet();
      const doc = app().activeDoc();
      await setCells(e, [[0, 0, 'kept value']]);
      await ex().versions.saveVersion(doc, 'Sheet version');
      await setCells(e, [[0, 0, 'later value']]);
      await exec('collab.versions');
      const panel = await until(() => document.querySelector('#right-panel [data-assist-tab="versions"].active') && document.querySelector('#right-panel'), 3000, 'the versions panel');
      const button = await until(() => panel.querySelector('[data-version-restore]'), 4000, 'a version to restore');
      button.click();
      const confirm = await until(() => document.querySelector('.dialog-overlay .popup[data-dialog="confirm"]') ?? (DESKTOP ? true : null), 3000, 'the question');
      if (confirm !== true) press(confirm, 'yes');
      await until(() => app().activeEditor('sheet')?.cell(0, 0)?.v === 'kept value', 5000, 'the restored value');
      await exec('collab.versions');
      await closeOffice('sheet');
    }, WEB],
    ['collab', 'collab.versions', 'versions of a presentation and a PDF are kept and restored', async () => {
      const s = await slides();
      const deck = app().activeDoc();
      const count = s.pres.slides.length;
      const saved = await ex().versions.saveVersion(deck, 'Deck');
      await s.addSlide('titleContent');
      await ex().versions.restoreVersion(deck, saved);
      expect(app().activeEditor('slide').pres.slides.length === count, 'the slide count did not come back');
      await closeOffice('slide');
      const p = await pdf();
      const file = app().activeDoc();
      const kept = await ex().versions.saveVersion(file, 'PDF');
      await p.addAnnot({ id: 'version-note', type: 'text', page: 0, rect: [100, 700, 24, 24], contents: 'later note' });
      const native = await mod('/src/platform/native.js');
      const notes = async () => (await native.core('pdf.annots', { id: app().activeEditor('pdf').doc.id, page: 0 })).length;
      expect(await notes() === 1, 'the note was not added');
      await ex().versions.restoreVersion(file, kept);
      expect(await notes() === 0 && app().activeEditor('pdf').pageCount === 2, 'the PDF did not come back');
      await closeOffice('pdf');
    }],

    // ── the AI assistant
    ['ai', 'ai.panel', 'opens and closes the assistant panel (Ctrl+Alt+A); without a server it offers the settings', async () => {
      await setDoc('<p>x</p>');
      app().updateSettings({ aiModel: '' }, { quiet: true });
      await exec('ai.panel');
      const panel = await until(() => document.querySelector('#right-panel [data-assist-host]') && document.querySelector('#right-panel'), 3000, 'the panel');
      expect(panel.querySelector('[data-assist="ai-settings"]'), 'no way to the settings');
      aiOn();
      ex().renderAssist();
      expect(panel.querySelectorAll('[data-ai-action]').length >= 9, 'the word processor\'s actions are not offered');
      await exec('ai.panel');
      expect(!document.querySelector('[data-assist-host], [data-assist-tab]:not([data-assist-tab="ai"])'), 'did not close');
      expect(app().commands['ai.panel'].key === 'Ctrl+Alt+A', 'no shortcut');
      const same = Object.entries(app().commands).filter(([id, c]) => id !== 'ai.panel' && c.key === 'Ctrl+Alt+A').map(([id]) => id);
      expect(!same.length, () => `the shortcut is also that of ${same}`);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, altKey: true, bubbles: true, cancelable: true }));
      await settle();
      expect(document.querySelector('[data-assist-host]'), 'the shortcut does not open it');
      await exec('ai.panel');
    }],
    ['ai', 'ai.panel', 'is a tab of the right panel in every editor: the document keeps its width, the panel its other tabs', async () => {
      const a = app();
      const { rightOpen } = a.state.settings;
      const row = () => document.querySelector('#right-panel .panel-tabs');
      const width = () => Math.round(document.querySelector('#doc-host').getBoundingClientRect().width);
      const each = async (kind) => {
        a.updateSettings({ rightOpen: true }, { quiet: true });
        await settle();
        const before = width();
        const own = row().children.length;
        expect(row().querySelector('[data-assist-tab="ai"]:not(.active)'), `${kind}: the AI tab is not always there`);
        await exec('ai.panel');
        await settle();
        expect(width() === before, () => `${kind}: the document is ${width()} px wide, not ${before}`);
        expect(row().children.length === own && row().querySelectorAll('.active').length === 1 && row().querySelector('[data-assist-tab="ai"].active'), `${kind}: no tab of its own`);
        expect(document.querySelector('#right-panel .side-title').title === row().querySelector('.active').title && document.querySelector('#right-panel .side-title > .icon').dataset.icon === row().querySelector('.active .icon').dataset.icon, `${kind}: the title is another tab's`);
        // Another tab of the panel and back; the words in the box stay.
        const box = document.querySelector('[data-assist-prompt]');
        if (box) { box.value = 'keep me'; box.dispatchEvent(new Event('input', { bubbles: true })); }
        row().querySelector('.panel-tab:not([data-assist-tab])').click();
        await settle();
        expect(!document.querySelector('[data-assist-host]') && row().querySelector('[data-assist-tab="ai"]:not(.active)'), `${kind}: the panel's own tab did not come`);
        row().querySelector('[data-assist-tab="ai"]').click();
        await settle();
        if (box) expect(document.querySelector('[data-assist-prompt]').value === 'keep me', `${kind}: the words were lost`);
        // Folded and unfolded, it is still on top; the command again brings the panel's own tab back, the AI one stays.
        a.updateSettings({ rightOpen: false }, { quiet: true });
        await settle();
        expect(document.querySelector('#right-panel .panel-rail-thin [data-assist-tab="ai"]'), `${kind}: not on the folded panel`);
        document.querySelector('#right-panel .panel-fold').click();
        await settle();
        expect(document.querySelector('[data-assist-host]'), `${kind}: unfolding lost the tab`);
        expect(!document.querySelector('#right-panel [data-assist="close"]'), `${kind}: a tab that stays has a Close button`);
        await exec('ai.panel');
        await settle();
        expect(row().children.length === own && row().querySelector('.panel-tab.active:not([data-assist-tab])') && row().querySelector('[data-assist-tab="ai"]'), `${kind}: the panel's own tab did not come back`);
        // Opened from the folded panel, closing folds it again.
        a.updateSettings({ rightOpen: false }, { quiet: true });
        await exec('ai.panel');
        expect(document.querySelector('[data-assist-host]'), `${kind}: the folded panel did not open`);
        await exec('ai.panel');
        expect(!a.state.settings.rightOpen, `${kind}: the panel did not fold again`);
      };
      try {
        aiOn();
        await setDoc('<p>x</p>');
        await each('word');
        await sheet(); await each('sheet'); await closeOffice('sheet');
        await slides(); await each('slide'); await closeOffice('slide');
        await pdf(); await each('pdf'); await closeOffice('pdf');
      } finally { ex().ai.ai.prompt = ''; ex().openAssist(null); a.updateSettings({ rightOpen }, { quiet: true }); }
    }],
    ['ai', 'ai.settings', 'the AI connection tab loads the models of the server and tests it', async () => {
      aiOn();
      app().updateSettings({ aiModel: '' }, { quiet: true });
      const done = exec('ai.settings');
      const box = await dialogBox('settings');
      await until(() => box.querySelector('[data-settings-tab="ai"].active'), 2000, 'the AI tab');
      box.querySelector('[data-ai="test"]').click();
      await until(() => box.querySelector('[data-ai-status].ok'), 6000, 'the test result');
      await until(() => [...box.querySelectorAll('[data-setting="aiModel"] option')].some((o) => o.value === 'fake-model'), 3000, 'the models');
      expect(app().state.settings.aiModel === 'fake-model', 'the first model is not chosen');
      press(box, 'close');
      await done;
    }, WEB],
    ['ai', 'ai.settings', 'both server kinds list their models (the local one and the chat-completions one)', async () => {
      const { listModels } = ex().ai;
      const local = await listModels({ kind: 'local', url: `${fake()}__fake/ai`, model: '' });
      const compatible = await listModels({ kind: 'compatible', url: `${fake()}__fake/ai/v1`, model: '' });
      expect(local.includes('fake-model') && compatible.includes('fake-compatible'), () => `${local} / ${compatible}`);
      let error = '';
      try { await listModels({ kind: 'local', url: 'http://127.0.0.1:9', model: '' }); } catch (e) { error = String(e?.message ?? e); }
      expect(error, 'no error for a server that is not there');
    }],
    ['ai', 'ai.write', 'continues the text at the caret (streamed); Undo takes it out', async () => {
      const view = await wordWith('<p>Start here.</p>');
      const answer = await aiRun('ai.write', '');
      expect(answer.includes('Fake continued text'), answer);
      await aiInsert();
      expect(view.body.textContent.includes('Start here. Fake continued text.'), () => view.body.textContent);
      app().undo(); await settle();
      expect(!view.body.textContent.includes('Fake continued'), 'Undo did not take it out');
      // The chat-completions server works the same.
      aiOn('compatible');
      ex().ai.ai.prompt = '';
      await ex().ai.runAction('ai.write');
      expect(ex().ai.ai.answer.includes('Fake continued text'), () => `compatible: ${ex().ai.ai.answer} ${ex().ai.ai.error}`);
      ex().ai.discard();
    }],
    replaceCheck('ai.rewrite', 'Fake rewritten text.'),
    replaceCheck('ai.shorten', 'Fake rewritten text.'),
    replaceCheck('ai.expand', 'Fake rewritten text.'),
    replaceCheck('ai.tone', 'Fake rewritten text.'),
    replaceCheck('ai.fixGrammar', 'Fake rewritten text.'),
    replaceCheck('ai.translate', 'Translated text.'),
    ['ai', 'ai.summarize', 'inserts a summary of the document', async () => {
      const view = await wordWith('<p>Long text.</p><p>More text.</p>');
      await aiRun('ai.summarize');
      await aiInsert();
      expect(view.body.textContent.includes('A fake summary.'), () => view.body.textContent);
    }],
    ['ai', 'ai.tableFromText', 'turns the selected text into a table', async () => {
      const view = await wordWith('<p>alpha 1, beta 2</p>', 'alpha 1, beta 2');
      await aiRun('ai.tableFromText');
      await aiInsert();
      const table = view.body.querySelector('table');
      expect(table && table.rows.length === 3 && table.textContent.includes('alpha') && table.querySelector('th')?.textContent === 'Name', () => view.body.innerHTML);
    }],
    ['ai', 'ai.generateDoc', 'writes a new document from a request', async () => {
      await wordWith('<p>x</p>');
      const before = app().state.docs.length;
      await aiRun('ai.generateDoc', 'A report about tests');
      await aiInsert();
      expect(app().state.docs.length === before + 1 && v().body.querySelector('h1')?.textContent === 'Fake document' && v().body.querySelector('li'), () => v()?.body.innerHTML);
    }],
    ['ai', 'ai.explainFormula', 'explains the formula of the active cell', async () => {
      const e = await sheet();
      await setCells(e, [[0, 0, '1'], [1, 0, '2'], [2, 0, '3'], [3, 0, '=SUM(A1:A3)']]);
      e.select(3, 0);
      const answer = await aiRun('ai.explainFormula');
      expect(answer.includes('adds') && ex().ai.ai.input.formula === '=SUM(A1:A3)', () => `${answer} / ${ex().ai.ai.input.formula}`);
      ex().ai.discard();
      await closeOffice('sheet');
    }],
    ['ai', 'ai.writeFormula', 'puts the formula it writes into the active cell (one undo step)', async () => {
      const e = await sheet();
      await setCells(e, [[0, 0, '1'], [1, 0, '2'], [2, 0, '3']]);
      e.select(3, 0);
      await aiRun('ai.writeFormula', 'add the numbers above');
      await aiInsert();
      expect(e.cell(3, 0)?.i === '=SUM(A1:A3)' && Number(e.cell(3, 0)?.v) === 6, () => JSON.stringify(e.cell(3, 0)));
      await closeOffice('sheet');
    }],
    ['ai', 'ai.analyzeRange', 'analyses the selected range and suggests a chart', async () => {
      const e = await sheet();
      await setCells(e, [[0, 0, 'Month'], [0, 1, 'Sales'], [1, 0, 'Jan'], [1, 1, '10'], [2, 0, 'Feb'], [2, 1, '20']]);
      e.select(0, 0);
      e.sel.ranges = [{ r1: 0, c1: 0, r2: 2, c2: 1 }];
      const answer = await aiRun('ai.analyzeRange');
      expect(answer.includes('chart') && ex().ai.ai.input.name === 'A1:B3' && ex().ai.ai.input.text.includes('Sales'), () => `${answer} / ${ex().ai.ai.input.name}`);
      ex().ai.discard();
      await closeOffice('sheet');
    }],
    ['ai', 'ai.fillByExample', 'fills the empty cells of the last column following the examples', async () => {
      const e = await sheet();
      await setCells(e, [[0, 0, 'a'], [1, 0, 'b'], [2, 0, 'c'], [3, 0, 'd'], [0, 1, 'x a']]);
      e.select(0, 0);
      e.sel.ranges = [{ r1: 0, c1: 0, r2: 3, c2: 1 }];
      await aiRun('ai.fillByExample');
      expect(ex().ai.ai.input.missing === 3, () => `missing ${ex().ai.ai.input.missing}`);
      await aiInsert();
      expect(e.cell(1, 1)?.v === 'filled 1' && e.cell(3, 1)?.v === 'filled 3' && e.cell(0, 1)?.v === 'x a', () => JSON.stringify([e.cell(1, 1), e.cell(3, 1)]));
      await closeOffice('sheet');
    }],
    ['ai', 'ai.slidesFromTopic', 'adds slides with titles and points from a topic', async () => {
      const e = await slides();
      const before = e.pres.slides.length;
      await aiRun('ai.slidesFromTopic', 'testing');
      await aiInsert();
      const added = e.pres.slides.slice(before);
      const { plainText } = await mod('/src/slide/render.js');
      const texts = added.map((s) => s.elements.map((el) => (el.text ? plainText(el.text) : '')).join(' '));
      expect(added.length === 2 && texts[0].includes('Fake slide one') && texts[0].includes('point a'), () => JSON.stringify(texts));
      await closeOffice('slide');
    }],
    ['ai', 'ai.slidesFromDoc', 'makes slides from the outline of the open document', async () => {
      await setDoc('<h1>Chapter</h1><p>Body</p>');
      const e = await slides();
      const before = e.pres.slides.length;
      await aiRun('ai.slidesFromDoc');
      expect(ex().ai.ai.input.outline.includes('# Chapter'), () => ex().ai.ai.input.outline);
      await aiInsert();
      expect(e.pres.slides.length === before + 2, 'no slides added');
      await closeOffice('slide');
    }],
    ['ai', 'ai.rewriteSlide', 'rewrites the text of the slide\'s text boxes', async () => {
      const e = await slides();
      const { plainText } = await mod('/src/slide/render.js');
      const slide = e.slide;
      const title = slide.elements.find((el) => el.placeholder === 'title' || el.text);
      expect(title, 'the slide has no text box');
      e.change('check', () => { for (const el of slide.elements) if (el !== title) delete el.text; title.text = { paragraphs: [{ runs: [{ text: 'Old title' }] }] }; });
      await aiRun('ai.rewriteSlide');
      await aiInsert();
      const now = app().activeEditor('slide').slide.elements.find((el) => el.id === title.id);
      expect(plainText(now.text).includes('Rewritten slide text'), () => plainText(now.text));
      await closeOffice('slide');
    }],
    ['ai', 'ai.speakerNotes', 'writes the slide\'s speaker notes', async () => {
      const e = await slides();
      await aiRun('ai.speakerNotes');
      await aiInsert();
      expect(e.slide.notes === 'Fake speaker notes.', () => `notes: ${e.slide.notes}`);
      await closeOffice('slide');
    }],
    ['ai', 'ai.pdfSummarize', 'summarizes the PDF (its text with page marks) into a new document', async () => {
      await pdf();
      await aiRun('ai.pdfSummarize');
      expect(ex().ai.ai.input.text.includes('[p. 1]') && ex().ai.ai.input.text.includes('Alpha page'), () => ex().ai.ai.input.text);
      await aiInsert();
      expect(v()?.body.textContent.includes('A fake summary.'), 'no summary document');
      await closeOffice('pdf');
    }],
    ['ai', 'ai.pdfAsk', 'answers from the PDF\'s pages with page citations that go to the page', async () => {
      const e = await pdf();
      await aiRun('ai.pdfAsk', 'apples?');
      const input = ex().ai.ai.input;
      expect(input.chunks.length && input.chunks[0].page === 1 && input.chunks[0].text.includes('apples'), () => JSON.stringify(input.chunks));
      const cite = await until(() => document.querySelector('#right-panel [data-ai-page]'), 3000, 'a page citation');
      expect(cite.dataset.aiPage === '0', 'the citation is not the first page');
      cite.click();
      await settle();
      expect(e.page === 0, () => `page ${e.page}`);
      ex().ai.discard();
      await closeOffice('pdf');
    }],
    ['ai', 'ai.pdfTranslate', 'translates the current page', async () => {
      await pdf();
      await aiRun('ai.pdfTranslate');
      expect(ex().ai.ai.input.text.includes('Alpha page') && ex().ai.ai.answer.includes('Translated'), 'not the page\'s text');
      ex().ai.discard();
      await closeOffice('pdf');
    }],

    // ── cloud drives
    ['cloud', 'cloud.drives', 'the drive answers the test; a wrong password is refused', async () => {
      const drive = await driveOn();
      expect(await ex().cloud.test(drive) >= 1, 'the drive lists nothing');
      await ex().cloud.setPassword(drive.id, 'wrong');
      let error = '';
      try { await ex().cloud.test(ex().cloud.drives().find((d) => d.id === drive.id)); } catch (e) { error = String(e?.message ?? e); }
      expect(/401/.test(error), () => `error: ${error}`);
      await ex().cloud.setPassword(drive.id, 'p');
    }],
    ['cloud', 'cloud.drives', 'services with a sign-in and S3 storage keep their settings, show their address, and a browser says it cannot use them', async () => {
      const list = [{ id: 'g', kind: 'graph', name: 'Work', client: 'abc', port: 47831 }, { id: 's', kind: 's3', name: 'Store', url: 'https://s3.example.org/', user: 'K', bucket: 'b1', region: 'eu-1', inHost: true }, { id: 'x', kind: 'other', name: 'No' }];
      app().updateSettings({ cloudDrives: list }, { quiet: true });
      const { addressOf } = await mod('/src/extras/cloud.js');
      const kept = ex().cloud.drives();
      expect(kept.length === 2 && kept[0].client === 'abc' && kept[1].bucket === 'b1' && kept[1].inHost === true, () => JSON.stringify(kept));
      expect(kept.map(addressOf).join() === 'graph.microsoft.com,https://s3.example.org/b1', () => kept.map(addressOf).join());
      let error = '';
      try { await ex().cloud.test(kept[1]); } catch (e) { error = String(e?.message ?? e); }
      expect(error === await tr('cloud.err.desktopOnly'), () => error);
      app().updateSettings({ cloudDrives: [] }, { quiet: true });
    }, WEB],
    ['cloud', 'cloud.drives', 'opens Settings at the Cloud tab with the drives', async () => {
      await driveOn();
      const done = exec('cloud.drives');
      const box = await dialogBox('settings');
      await until(() => box.querySelector('[data-settings-tab="cloud"].active') && box.querySelector('[data-cloud-test="fakedav"]'), 2000, 'the drive listed');
      box.querySelector('[data-cloud-test="fakedav"]').click();
      await settle();
      press(box, 'close');
      await done;
    }, WEB],
    ['cloud', 'cloud.open', 'opens a file of the drive; the tab remembers the drive, the path and the version (ETag)', async () => {
      const { drive, path, name } = await onDrive();
      const doc = await ex().cloud.openFromCloud({ driveId: drive.id, path, name });
      expect(doc && doc.cloud?.driveId === drive.id && doc.cloud.path === path && doc.cloud.etag, () => JSON.stringify(doc?.cloud));
      expect(v().body.textContent.includes('Cloud text 구름') && doc.format === 'odocx', 'not the file\'s text');
      expect((app().state.settings.cloudRecent ?? []).some((r) => r.path === path), 'not remembered on the start page');
    }],
    ['cloud', 'cloud.open', 'the cloud browser lists folders and files and opens the one picked', async () => {
      const { name } = await onDrive('browse.odocx', 'Browsed');
      const done = exec('cloud.open');
      const box = await until(() => document.querySelector('.dialog-overlay [data-dialog="cloud"]'), 4000, 'the cloud browser');
      const folder = await until(() => [...box.querySelectorAll('[data-cloud-item]')].find((b) => b.textContent.includes('Docs')), 5000, 'the Docs folder');
      folder.click();
      const file = await until(() => [...box.querySelectorAll('[data-cloud-item]')].find((b) => b.textContent.includes(name)), 5000, 'the file');
      file.click();
      press(box, 'ok');
      await done;
      await until(() => v()?.body.textContent.includes('Browsed'), 5000, 'the file opened');
    }, WEB],
    ['cloud', 'cloud.save', 'Save goes back to the drive; a change made there meanwhile is caught (ETag)', async () => {
      const { drive, path, name } = await onDrive('save.odocx', 'Before');
      const doc = await ex().cloud.openFromCloud({ driveId: drive.id, path, name });
      const first = doc.cloud.etag;
      await setDoc('<p>After save</p>');
      expect(await app().saveDocument(doc), 'Save failed');
      expect(doc.cloud.etag && doc.cloud.etag !== first, 'the version did not change');
      const back = await ex().cloud.read(drive, path);
      const native = await mod('/src/platform/native.js');
      const text = JSON.stringify(await native.core('import', { name, data: back.data }));
      expect(text.includes('After save'), 'the drive does not have the new text');
      // Someone else changes the file: writing with the old version is refused.
      await bump(path);
      let error = '';
      try { await ex().cloud.write(drive, path, back.data, doc.cloud.etag); } catch (e) { error = String(e?.message ?? e); }
      expect(error === ex().cloud.CONFLICT, () => `error: ${error}`);
    }],
    ['cloud', 'cloud.save', 'Save to cloud picks a folder and a name; a conflict offers Overwrite / Save a copy', async () => {
      await driveOn();
      await setDoc('<p>Saved via browser</p>');
      const done = exec('cloud.save');
      const box = await until(() => document.querySelector('.dialog-overlay [data-dialog="cloud"]'), 4000, 'the cloud browser');
      const input = await until(() => box.querySelector('[data-cloud-name]'), 3000, 'the name field');
      input.value = 'picked.odocx';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      press(box, 'ok');
      await done;
      const doc = app().activeDoc();
      expect(doc.cloud?.path?.endsWith('picked.odocx') && doc.name === 'picked.odocx', () => JSON.stringify(doc.cloud));
      await bump(doc.cloud.path);
      const saving = app().saveDocument(doc);
      const ask = await until(() => document.querySelector('.dialog-overlay .popup[data-dialog="confirm"]'), 4000, 'the conflict question');
      press(ask, 'extra');
      expect(await saving, 'Save a copy failed');
      expect(doc.cloud.path.includes(await tr('cloud.copySuffix')), () => doc.cloud.path);
    }, WEB],

    // ── sharing
    ['share', 'share.link', 'in the browser, a link needs a session the desktop app hosts', async () => {
      await setDoc('<p>x</p>');
      const done = exec('share.link');
      const box = await dialogBox();
      expect(box.textContent.includes(await tr('share.linkNeedsHost')), 'not explained');
      press(box, 'ok');
      await done;
    }, WEB],
    ['share', 'share.link', 'the link of a session holds its address and code', async () => {
      await setDoc('<p>x</p>');
      if (!DESKTOP) { expect(enabled('share.link'), 'not offered'); return; }
      await ex().collab.startSession({ ask: false });
      try {
        const link = await quietly(() => ex().share.shareLink());
        expect(link === ex().collab.S.session.link && /^http:\/\/127\.0\.0\.1:\d+\/\?join=/.test(link), () => link);
      } finally { await ex().collab.leaveSession(); }
    }],
    ['share', 'share.email', 'hands the document to the mail program as an attachment (or saves it to attach)', async () => {
      await setDoc('<p>Mail me</p>');
      if (!DESKTOP) {
        const native = await mod('/src/platform/native.js');
        const original = native.download;
        let got = null;
        // The browser downloads the file: the download is caught here.
        const anchors = [];
        const click = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function caught() { anchors.push(this.download); };
        try { got = await ex().share.shareEmail(); } finally { HTMLAnchorElement.prototype.click = click; }
        expect(got?.via === 'download' && anchors[0]?.endsWith('.odocx') && original, () => JSON.stringify(got));
        return;
      }
      const result = await ex().share.shareEmail();
      expect(result?.via === 'test' && result.path?.endsWith('.odocx'), () => JSON.stringify(result));
      const native = await mod('/src/platform/native.js');
      const data = await native.readBase64({ path: result.path });
      expect(data.length > 100, 'the attachment is empty');
    }],
    ['share', 'share.pdf', 'makes a PDF of the document for the e-mail', async () => {
      await setDoc('<p>As PDF</p>');
      if (!DESKTOP) {
        const done = exec('share.pdf');
        const box = await dialogBox('print');
        press(box, 'cancel');
        await done;
        return;
      }
      const result = await ex().share.sharePdf();
      expect(result?.via === 'test' && result.path?.endsWith('.pdf'), () => JSON.stringify(result));
      const native = await mod('/src/platform/native.js');
      const bytes = native.fromBase64(await native.readBase64({ path: result.path }));
      expect(String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-', 'not a PDF');
    }],
  ];
}
