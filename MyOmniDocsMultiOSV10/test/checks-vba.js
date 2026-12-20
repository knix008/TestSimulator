// VBA macros of files from other office programs: shown, edited and run (src/extras/vba*.js, crates/vba,
// crates/vbahost). The projects are made here with the app's own writer; the one with a user form is a
// fixture. Loaded by test/checks.js, which passes its helpers.
export default function checks(h) {
  const { app, mod, expect, until, settle, exec, press, closeOffice, tr, WEB } = h;
  const ex = () => app().extras;
  const core = async (method, args) => (await mod('/src/platform/native.js')).core(method, args);
  const HOSTS = { word: 'word', sheet: 'xl', slide: 'ppt' };
  const DOCUMENTS = { word: ['ThisDocument'], sheet: ['ThisWorkbook', 'Sheet1'], slide: [] };

  /** A project with `modules` ({ name: code }; names of document modules fill those). */
  async function project(type, modules) {
    const { data } = await core('vba.create', { host: HOSTS[type], documents: DOCUMENTS[type], codePage: 949 });
    const there = (await core('vba.read', { data })).modules.map((m) => ({ name: m.name, was: m.name, kind: m.kind, code: modules[m.name] ?? '' }));
    const added = Object.entries(modules).filter(([name]) => !DOCUMENTS[type].includes(name)).map(([name, code]) => ({ name, was: '', kind: name.startsWith('Class') ? 'class' : 'module', code }));
    return (await core('vba.write', { data, modules: [...there, ...added] })).data;
  }
  /** A file of the kind with the project in it, opened (its macros off). */
  async function opened(type, modules, { bin = null, prepare = null } = {}) {
    app().updateSettings({ macroTrust: 'ask' }, { quiet: true });
    await closeOffice();
    const made = bin ?? await project(type, modules);
    let doc;
    if (type === 'word') { await h.setDoc(prepare ?? '<p>First line</p><p>Second line</p>'); doc = app().activeDoc(); } else {
      await exec(type === 'sheet' ? 'newSheet' : 'newSlide');
      await until(() => app().activeEditor(type), 5000, 'the editor');
      doc = app().activeDoc();
      if (prepare) await prepare(doc.editor);
    }
    const dir = HOSTS[type];
    const saved = { macros: doc.macros, vba: doc.vba, hadExtras: doc.hadExtras };
    Object.assign(doc, { macros: [], vba: { dir, files: { [`${dir}/vbaProject.bin`]: made } } });
    const ext = { word: 'docm', sheet: 'xlsm', slide: 'pptm' }[type];
    const data = await ex().docBytes(doc, ext);
    Object.assign(doc, saved);
    if (type !== 'word') await closeOffice(type);
    const result = await ex().openBytes(`vba.${ext}`, data);
    expect(result.vba && result.macrosEnabled === false, 'the project was not found, or runs without being allowed');
    return result;
  }
  const allow = async () => { await exec('macro.enable'); await settle(); await until(() => !ex().vba.running(), 5000, 'the opening event to end'); };
  const run = async (name, options) => { const r = await ex().macros.runVba(app().activeDoc(), name, options); await settle(); return r; };
  const value = (e, r, c, s) => e.cell(r, c, s)?.v;
  const boxes = (id) => until(() => document.querySelector(`.dialog-overlay .popup[data-dialog="${id}"]`), 5000, `the ${id} box`);
  const idle = () => until(() => !ex().vba.running(), 5000, 'the macro to end');

  return [
    ['macros', 'macro.run', 'VBA changes a sheet (values, formulas, formats, a new sheet) as one undo step; its functions work in cells', async () => {
      await opened('sheet', { Module1: `Option Explicit
Sub Report()
    Dim i As Long, ws As Worksheet
    For i = 1 To 5
        Cells(i, 1).Value = i * 10
    Next i
    Range("A6").Formula = "=SUM(A1:A5)"
    With Range("A1:A6")
        .Font.Bold = True
        .Interior.Color = RGB(255, 255, 0)
        .NumberFormat = "#,##0.00"
    End With
    Set ws = Worksheets.Add(After:=Worksheets(Worksheets.Count))
    ws.Name = "Made"
    ws.Range("B2").Value = "한글"
    Worksheets(1).Activate
    Range("A6").Select
    Debug.Print "sum "; Range("A6").Value
End Sub
Function Twice(x)
    Twice = x * 2
End Function` });
      const e = app().activeEditor('sheet');
      const before = await ex().macros.runVba(app().activeDoc(), 'Report');
      expect(!before.ok && value(e, 0, 0) === undefined, 'a macro ran before it was allowed');
      await allow();
      const r = await run('Report');
      expect(r.ok && r.output[0] === 'sum  150 ', () => JSON.stringify(r));
      expect(value(e, 5, 0) === 150 && e.book.sheets.map((s) => s.name).includes('Made'), () => `A6 ${JSON.stringify(e.cell(5, 0))}; ${e.book.sheets.map((s) => s.name)}`);
      expect(e.book.sheets[e.sheetIndex].name !== 'Made' && e.sel.active.r === 5 && e.sel.active.c === 0, () => JSON.stringify(e.sel));
      await e.apply('set', [{ op: 'set', sheet: e.sheetIndex, r: 0, c: 3, input: '=Twice(A6)' }]);
      expect(value(e, 0, 3) === 300, () => `=Twice(A6) gives ${JSON.stringify(e.cell(0, 3))}`);
      await e.undo();
      await e.undo();
      expect(e.book.sheets.length === 1 && value(e, 0, 0) === undefined, 'one undo did not take the whole macro back');
    }],
    ['macros', 'macro.run', 'sheet events: Workbook_Open when allowed, Worksheet_Change with its Target, SelectionChange', async () => {
      await opened('sheet', {
        ThisWorkbook: 'Private Sub Workbook_Open()\n    Worksheets(1).Range("D1").Value = "opened"\nEnd Sub',
        Sheet1: `Private Sub Worksheet_Change(ByVal Target As Range)
    If Intersect(Target, Range("A:A")) Is Nothing Then Exit Sub
    Application.EnableEvents = False
    Target.Offset(0, 1).Value = UCase(Target.Value)
    Application.EnableEvents = True
End Sub
Private Sub Worksheet_SelectionChange(ByVal Target As Range)
    Range("E1").Value = Target.Address
End Sub`,
      });
      const e = app().activeEditor('sheet');
      expect(value(e, 0, 3) === undefined, 'Workbook_Open ran without being allowed');
      await allow();
      await until(() => value(e, 0, 3) === 'opened', 4000, 'Workbook_Open');
      await e.apply('set', [{ op: 'set', sheet: 0, r: 2, c: 0, input: 'abc' }]);
      await until(() => value(e, 2, 1) === 'ABC', 4000, 'Worksheet_Change');
      await idle();
      e.select(6, 2);
      await until(() => value(e, 0, 4) === '$C$7', 4000, 'Worksheet_SelectionChange');
      await idle();
    }],
    ['macros', 'macro.run', 'VBA changes a text: found and replaced, a table, styles, the selection, one undo step', async () => {
      const doc = await opened('word', { Module1: `Sub Edit()
    Dim t As Table
    With ActiveDocument.Content.Find
        .Execute FindText:="line", ReplaceWith:="row", Replace:=wdReplaceAll
    End With
    ActiveDocument.Paragraphs(1).Range.Font.Bold = True
    Selection.EndKey Unit:=wdStory
    Selection.TypeParagraph
    Selection.TypeText "Typed by a macro"
    Set t = ActiveDocument.Tables.Add(ActiveDocument.Paragraphs.Add.Range, 2, 2)
    t.Cell(1, 1).Range.Text = "cell"
    ActiveDocument.Paragraphs(2).Range.Select
End Sub` });
      await allow();
      const steps = doc.history.steps.length;
      const r = await run('Edit');
      const body = doc.view.body;
      expect(r.ok, () => r.error);
      expect(/First row/.test(body.textContent) && /Second row/.test(body.textContent) && body.textContent.includes('Typed by a macro'), () => body.textContent);
      expect(body.querySelector('table td')?.textContent.trim() === 'cell', () => body.innerHTML.slice(0, 600));
      expect(getSelection().toString().includes('Second row') && !body.querySelector('[data-field*="_macro_selection"]'), () => `selected "${getSelection()}"`);
      expect(doc.history.steps.length === steps + 1, () => `${doc.history.steps.length - steps} undo steps`);
      await exec('undo');
      expect(body.textContent.includes('First line') && !body.querySelector('table'), 'undo did not take it back');
    }],
    ['macros', 'macro.run', 'VBA changes a presentation: a slide, a shape with text, as one undo step', async () => {
      await opened('slide', { Module1: `Sub Build()
    Dim s As Slide, b As Shape
    Set s = ActivePresentation.Slides.Add(ActivePresentation.Slides.Count + 1, ppLayoutBlank)
    Set b = s.Shapes.AddShape(msoShapeRectangle, 100, 120, 300, 80)
    b.Name = "Box"
    b.Fill.ForeColor.RGB = RGB(200, 30, 30)
    With b.TextFrame.TextRange
        .Text = "Made by VBA"
        .Font.Size = 28
    End With
End Sub` });
      const e = app().activeEditor('slide');
      await allow();
      const n = e.pres.slides.length;
      const r = await run('Build');
      expect(r.ok, () => r.error);
      const box = e.pres.slides[n]?.elements.find((x) => x.name === 'Box');
      expect(e.pres.slides.length === n + 1 && box?.x === 100 && box.text.paragraphs[0].runs[0].text === 'Made by VBA', () => JSON.stringify(e.pres.slides[n]).slice(0, 500));
      e.undo();
      expect(e.pres.slides.length === n, 'one undo did not take it back');
    }],
    ['macros', 'macro.run', 'a shape with a macro runs it in the slide show, which goes on with what changed', async () => {
      await opened('slide', { Module1: 'Sub Hit()\n    ActivePresentation.Slides(1).Shapes("Target").TextFrame.TextRange.Text = "Hit"\nEnd Sub' }, { prepare: async (e) => {
        e.change('test', () => { e.pres.slides[0].elements = [{ id: 'tgt', name: 'Target', kind: 'shape', type: 'shape', shape: 'rect', x: 100, y: 100, w: 300, h: 100, rot: 0, link: '#macro=Hit', text: { paragraphs: [{ runs: [{ text: 'Click' }] }] } }]; });
      } });
      const e = app().activeEditor('slide');
      expect(e.pres.slides[0].elements[0].link === '#macro=Hit', () => `the link came back as ${e.pres.slides[0].elements[0].link}`);
      await allow();
      app().run('sl.showCurrent');
      const el = await until(() => document.querySelector('.slideshow .show-slide .sp-el[data-id]'), 5000, 'the slide show');
      (el.querySelector('.sp-link') ?? el).click();
      await until(() => document.querySelector('.slideshow .show-slide')?.textContent.includes('Hit'), 5000, 'the changed shape in the show');
      document.querySelector('.slideshow [data-show="end"]').click();
      await until(() => !document.querySelector('.slideshow'), 3000, 'the end of the show');
    }],
    ['macros', 'macro.run', 'an endless loop runs in slices and stops; errors name module and line; no shell, no programs', async () => {
      await opened('sheet', { Module1: `Sub Forever()
    Do
        Range("A1").Value = Range("A1").Value + 1
    Loop
End Sub
Sub Wrong()
    Dim x As Long
    x = 1
    x = x / (x - 1)
End Sub
Sub Bad1()
    Shell "calc.exe"
End Sub
Sub Bad2()
    Dim o As Object
    Set o = CreateObject("Shell.Application")
End Sub
Sub Good()
    Dim d As Object
    Set d = CreateObject("Scripting.Dictionary")
    d("a") = 1
    Debug.Print d.Count
End Sub` });
      await allow();
      const going = ex().macros.runVba(app().activeDoc(), 'Forever');
      await until(() => document.querySelector('.macro-shield.slow .macro-running-bar'), 5000, 'the bar of a long macro');
      const button = document.querySelector('[data-shield="stop"]');
      expect(button.getBoundingClientRect().width > 0, 'Stop is not to be seen');
      button.click();
      const stopped = await going;
      expect(stopped.stopped && !document.querySelector('.macro-shield'), () => JSON.stringify(stopped));
      await settle();
      const wrong = await run('Wrong');
      expect(!wrong.ok && wrong.module === 'Module1' && wrong.line === 9 && wrong.number === 11, () => JSON.stringify(wrong));
      for (const name of ['Bad1', 'Bad2']) { const r = await run(name); expect(!r.ok && r.line > 0, () => `${name}: ${JSON.stringify(r)}`); }
      const good = await run('Good');
      expect(good.ok && good.output[0].trim() === '1', () => JSON.stringify(good));
    }],
    ['macros', 'macro.run', 'MsgBox and InputBox ask and give the answer', async () => {
      await opened('sheet', { Module1: `Sub Ask()
    Dim s As String
    s = InputBox("Your name?", "Who", "nobody")
    If MsgBox("Write " & s & "?", vbYesNo + vbQuestion, "Sure") = vbYes Then Range("A1").Value = s
End Sub
Sub Again()
    Do
        MsgBox "again"
    Loop
End Sub` });
      await allow();
      const e = app().activeEditor('sheet');
      const going = ex().macros.runVba(app().activeDoc(), 'Ask');
      const input = await boxes('vbaInput');
      const field = input.querySelector('[data-vba-input]');
      expect(field.value === 'nobody' && input.textContent.includes('Your name?'), 'the input box');
      field.value = 'Kim';
      press(input, 'ok');
      const box = await boxes('vbaMessage');
      expect(box.textContent.includes('Write Kim?') && box.querySelectorAll('.popup-foot [data-dialog-button]').length === 2, () => box.textContent);
      press(box, '6');
      const r = await going;
      expect(r.ok && value(e, 0, 0) === 'Kim', () => JSON.stringify(r));
      // A macro that asks without end is ended from its box; Stop ends a waiting one too.
      const endless = ex().macros.runVba(app().activeDoc(), 'Again');
      for (let i = 0; i < 3; i += 1) { const b = await boxes('vbaMessage'); expect(!b.querySelector('[data-dialog-button="stop"]'), 'Stop at once'); press(b, '1'); await until(() => !b.isConnected, 3000, 'the next box'); }
      press(await until(() => document.querySelector('[data-dialog="vbaMessage"]:has([data-dialog-button="stop"])'), 3000, 'a box with Stop'), 'stop');
      const ended = await endless;
      expect(ended.stopped && !document.querySelector('[data-dialog="vbaMessage"]'), () => JSON.stringify(ended));
      const waiting = ex().macros.runVba(app().activeDoc(), 'Again');
      await boxes('vbaMessage');
      ex().vba.stop();
      expect((await waiting).stopped, 'Stop during a question');
    }, WEB],
    ['macros', 'macro.run', 'a user form is shown as designed, filled in, and its button\'s code runs', async () => {
      await opened('sheet', {}, { bin: globalThis.__myomnidocsFixtures['userform.bin'] });
      await allow();
      const e = app().activeEditor('sheet');
      const going = ex().macros.runVba(app().activeDoc(), 'AskName');
      const form = await until(() => document.querySelector('.vba-form[data-vba-form="UserForm1"]'), 5000, 'the form');
      expect(form.querySelector('.vba-form-title').textContent === 'Name', 'its caption');
      const field = form.querySelector('[data-name="txtName"] input');
      const r1 = field.getBoundingClientRect();
      expect(Math.abs(r1.width - 192) < 3, () => `the box is ${r1.width} wide`);
      const [whole, head, inside] = [form, form.querySelector('.popup-head'), form.querySelector('.vba-form-body')].map((x) => x.getBoundingClientRect().height);
      expect(Math.abs(whole - head - inside) < 4, () => `the window is ${whole} high, its parts ${head} + ${inside}`);
      field.focus();
      field.value = 'Lee'; field.dispatchEvent(new Event('input', { bubbles: true }));
      form.querySelector('[data-name="cmdOK"] button').click();
      const r = await going;
      expect(r.ok && !document.querySelector('.vba-form'), () => JSON.stringify(r));
      expect(value(e, 0, 0) === 'Lee' && value(e, 1, 0) === 'after', () => `${value(e, 0, 0)} ${value(e, 1, 0)}`);
    }],
    ['macros', 'macro.editor', 'shows the VBA project (modules, procedures, colours), edits it, marks errors, pauses at a breakpoint with the variables', async () => {
      const doc = await opened('sheet', { Module1: 'Sub First()\n    Dim n As Long\n    n = 41\n    n = n + 1\n    Range("A1").Value = n\nEnd Sub' });
      await allow();
      const done = exec('macro.editor');
      const box = await until(() => document.querySelector('.dialog-overlay [data-dialog="macroEditor"]'), 4000, 'the macro editor');
      const names = await until(() => { const l = [...box.querySelectorAll('[data-vba-module]')].map((b) => b.textContent.trim()); return l.length ? l : null; }, 3000, 'the modules');
      expect(names.join() === 'ThisWorkbook,Sheet1,Module1', () => names.join());
      box.querySelectorAll('[data-vba-module]')[2].click();
      const text = box.querySelector('.macro-text');
      await until(() => text.value.startsWith('Sub First()'), 2000, 'the code');
      expect(box.querySelector('.macro-highlight .tk-keyword') && box.querySelector('[data-vba-line]')?.textContent.trim() === 'First' && box.querySelectorAll('.macro-gutter .gl').length === 6, 'no colours, procedure or numbers');
      // A breakpoint: the run waits there and shows the variables.
      text.setSelectionRange(5, 5);
      box.querySelectorAll('.macro-gutter .gl')[3].click();
      box.querySelector('[data-me="run"]').click();
      await until(() => box.querySelector('.macro-gutter .gl-run')?.textContent === '4', 5000, 'the stop at line 4');
      expect(/n\s*Long\s*41/.test(box.querySelector('.macro-locals').textContent), () => box.querySelector('.macro-locals').textContent);
      const { alignmentProblems } = await import(h.partUrl('align.js'));
      await settle();
      const crooked = alignmentProblems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] });
      expect(!crooked.length, () => crooked.join(' | '));
      box.querySelector('[data-me="step"]').click();
      await until(() => box.querySelector('.macro-gutter .gl-run')?.textContent === '5', 5000, 'the next line');
      box.querySelector('[data-me="continue"]').click();
      const e = app().activeEditor('sheet');
      await until(() => value(e, 0, 0) === 42, 5000, 'the end of the macro');
      await idle();
      box.querySelectorAll('.macro-gutter .gl')[3].click();
      // A mistake in the text is marked when it is saved; a right one is in the file.
      text.value = 'Sub First()\n    If True\nEnd Sub'; text.dispatchEvent(new Event('input', { bubbles: true }));
      box.querySelector('[data-me="save"]').click();
      await until(() => box.querySelector('.macro-gutter .gl-error'), 5000, 'the marked error');
      text.value = 'Sub First()\n    Range("B1").Value = "edited 편집"\nEnd Sub'; text.dispatchEvent(new Event('input', { bubbles: true }));
      box.querySelector('[data-me="save"]').click();
      await until(() => !box.querySelector('.macro-gutter .gl-error') && ex().vba.macrosOf(doc).length === 1, 5000, 'the saved module');
      box.querySelector('[data-me="vbaModule"]').click();
      await until(() => box.querySelectorAll('[data-vba-module]').length === 4, 5000, 'the new module');
      press(box, 'close');
      await done;
      const data = await ex().docBytes(doc, 'xlsm');
      await closeOffice('sheet');
      await ex().openBytes('again.xlsm', data);
      await allow();
      const r = await run('First');
      expect(r.ok && value(app().activeEditor('sheet'), 0, 1) === 'edited 편집', () => JSON.stringify(r));
    }, WEB],
    ['macros', 'macro.editor', 'a VBA project is made in a document that has none; the binary formats keep it, others say they cannot', async () => {
      for (const [type, ext, command] of [['word', 'doc', null], ['sheet', 'xls', 'newSheet'], ['slide', 'ppt', 'newSlide']]) {
        await closeOffice();
        if (command) await exec(command); else { await app().newDocument(); await h.setDoc('<p>Text</p>'); }
        const doc = app().activeDoc();
        expect(await ex().vba.create(doc), `${ext}: no project`);
        const info = await ex().vba.info(doc);
        await ex().vba.saveModules(doc, [...info.modules.map((m) => ({ ...m, was: m.name })), { name: 'Module1', was: '', kind: 'module', code: 'Sub Hello()\n    Debug.Print "안녕"\nEnd Sub' }]);
        const data = await ex().docBytes(doc, ext);
        if (command) await closeOffice(type);
        const again = await ex().openBytes(`again.${ext}`, data);
        expect(again.vba && again.macrosEnabled === false, `${ext}: the project is not in the file`);
        await allow();
        const r = await run('Module1.Hello');
        expect(r.ok && r.output[0] === '안녕', () => `${ext}: ${JSON.stringify(r)}`);
        const plain = await core('pkg.extras', { data: await ex().docBytes(again, { word: 'docx', sheet: 'xlsx', slide: 'pptx' }[type]) });
        expect(!plain.vba, `${ext}: a plain format carries the project`);
      }
      await closeOffice();
      expect((await tr('macro.vba.notKept')).includes('{ext}'), 'no notice text');
    }],
    ['macros', 'macro.assign', 'a VBA macro gets a key and a quick-access button, kept in the file', async () => {
      const doc = await opened('sheet', { Module1: 'Sub Plus()\n    Range("A1").Value = Range("A1").Value + 1\nEnd Sub' });
      await allow();
      const macro = ex().vba.macrosOf(doc)[0];
      ex().macros.saveMacro({ ...macro, key: 'Ctrl+Shift+Y', qat: true });
      const button = await until(() => document.querySelector(`#toolbar [data-macro-run="${macro.id}"]`), 3000, 'the button');
      button.click();
      const e = app().activeEditor('sheet');
      await until(() => value(e, 0, 0) === 1, 4000, 'the macro from its button');
      await idle();
      const back = await core('pkg.extras', { data: await ex().docBytes(doc, 'xlsm') });
      expect(back.macros?.[0]?.vba === 'Module1.Plus' && back.macros[0].key === 'Ctrl+Shift+Y', () => JSON.stringify(back.macros));
      // A button of a form made elsewhere names its macro with the file.
      expect(ex().vba.findByName(doc, "'My Book.xlsm'!Module1.Plus")?.id === macro.id, 'not found by its full name');
    }],
    ['macros', 'macro.run', 'a macro opens, fills, saves and closes other workbooks, reads folders and writes files, each allowed by the user', async () => {
      const home = await opened('sheet', { Module1: `Sub Collect()
    Dim wb As Workbook, f, n, fso, t
    f = Dir("C:\\data\\*.csv")
    Do While f <> ""
        Set wb = Workbooks.Open("C:\\data\\" & f)
        n = n + 1
        ThisWorkbook.Sheets(1).Cells(n, 1).Value = wb.Sheets(1).Range("A1").Value
        wb.Sheets(1).Range("A1:B1").Copy ThisWorkbook.Sheets(1).Cells(n, 2)
        wb.Close SaveChanges:=False
        f = Dir
    Loop
    Set wb = Workbooks.Add
    wb.Sheets(1).Range("B2").Value = "made"
    wb.SaveAs "C:\\data\\out.xlsx"
    Debug.Print wb.Name; Workbooks.Count
    wb.Close
    Set fso = CreateObject("Scripting.FileSystemObject")
    Set t = fso.CreateTextFile("C:\\data\\log.txt")
    t.WriteLine "done"
    t.Close
    Debug.Print fso.FileExists("C:\\data\\log.txt")
End Sub
Sub Evil()
    Open "C:\\data\\run.bat" For Output As #1
    Print #1, "format"
    Close #1
End Sub` });
      await allow();
      const disk = ex().vba.pickers;
      const old = { ...disk };
      const native = await mod('/src/platform/native.js');
      const there = new Map([['C:\\data\\a.csv', 'one,1'], ['C:\\data\\b.csv', 'two,2']]);
      const bytes = (text) => native.toBase64(new TextEncoder().encode(text));
      const asked = [];
      Object.assign(disk, {
        on: true,
        files: async (what, path) => (what === 'dir' ? { names: ['a.csv', 'b.csv'] } : there.has(path) ? { path, folder: false, size: there.get(path).length, ms: 0 } : null),
        read: async (path) => bytes(there.get(path)),
        write: async (path, data) => { there.set(path, new TextDecoder().decode(native.fromBase64(data))); },
        open: async (path) => { const doc = await ex().openBytes(path.split('\\').pop(), bytes(there.get(path))); doc.path = path; return doc; },
        saveDoc: async (doc, { path }) => { there.set(path, 'saved'); doc.name = path.split('\\').pop(); doc.path = path; doc.web = false; doc.editor.dirty = false; return true; },
      });
      let stop = false;
      const answer = (async () => {
        while (!stop) {
          const box = document.querySelector('.dialog-overlay .popup[data-dialog="confirm"]');
          if (box && !box.dataset.answered) { box.dataset.answered = '1'; asked.push(box.textContent); (box.querySelector('[data-dialog-button="extra"]') ?? box.querySelector('[data-dialog-button="yes"]')).click(); }
          await new Promise((r) => { setTimeout(r, 20); });
        }
      })();
      try {
        const r = await run('Collect');
        const e = home.editor;
        expect(r.ok, () => JSON.stringify(r));
        expect([value(e, 0, 0), value(e, 0, 2), value(e, 1, 1)].join() === 'one,1,two', () => JSON.stringify(e.book.sheets[0].cells).slice(0, 400));
        expect(r.output.join('|') === 'out.xlsx 2 |True', () => r.output.join('|'));
        expect(there.get('C:\\data\\log.txt') === 'done\r\n' && there.get('C:\\data\\out.xlsx') === 'saved', () => JSON.stringify([...there]));
        expect(app().state.docs.filter((d) => d.editor).length === 1 && app().activeDoc() === home, () => app().state.docs.map((d) => d.name).join());
        expect(asked.length === 2, () => `${asked.length} questions: ${asked.join(' / ')}`);
        const bad = await run('Evil');
        expect(!bad.ok && bad.number === 70 && !there.has('C:\\data\\run.bat'), () => JSON.stringify(bad));
      } finally { stop = true; await answer; Object.assign(disk, old); }
    }, WEB],
    ['macros', 'macro.run', 'programs, deleting and moving are refused by default and in a browser; allowed, the program gets full paths and answers', async () => {
      const home = await opened('sheet', { Module1: `Sub Act()
    On Error Resume Next
    Shell "cmd /c exit"
    Debug.Print Err.Number; Len(Err.Description) > 10
End Sub
Sub Tidy()
    Dim fso, sh
    ChDir "C:\\work"
    Kill "old.txt"
    Name "a.txt" As "sub\\b.txt"
    Set fso = CreateObject("Scripting.FileSystemObject")
    fso.MoveFile "C:\\work\\*.log", "C:\\logs\\"
    Set sh = CreateObject("WScript.Shell")
    Debug.Print sh.Run("cmd /c exit 3", 0, True); Environ("PATH"); CurDir
    On Error Resume Next
    fso.DeleteFolder "C:\\Windows"
    Debug.Print Err.Number; Err.Description
End Sub` });
      await allow();
      const disk = ex().vba.pickers;
      const old = { ...disk };
      const asked = [];
      const ended = [];
      try {
        let r = await run('Act');
        expect(r.ok && r.output[0].trim() === '70 True', () => `in a browser: ${JSON.stringify(r)}`);
        Object.assign(disk, { on: true, actEnd: (id) => ended.push(id), act: async (q) => { asked.push(q); if (q.what === 'shell') return { id: 7, code: 3 }; if (q.what === 'environ') return { text: 'C:\\bin' }; return q.what === 'deletefolder' ? { error: 'never this one', number: 70 } : true; } });
        r = await run('Act');
        expect(r.output[0].trim() === '70 True' && !asked.length, () => `without the setting: ${JSON.stringify(r)}`);
        app().updateSettings({ macroActions: 'ask' }, { quiet: true });
        r = await run('Tidy');
        expect(r.ok && r.output.join('|') === ' 3 C:\\binC:\\work| 70 never this one', () => JSON.stringify(r));
        expect(asked.map((q) => `${q.what} ${q.path}>${q.to}`).slice(0, 3).join('|') === 'deletefile C:\\work\\old.txt>|name C:\\work\\a.txt>C:\\work\\sub\\b.txt|movefile C:\\work\\*.log>C:\\logs\\', () => JSON.stringify(asked));
        expect(asked.every((q) => q.run === asked[0].run && q.name === 'Tidy' && q.document === home.name) && ended.includes(asked[0].run), () => JSON.stringify([asked[0], ended]));
        home.macrosEnabled = false;
        expect(!(await run('Tidy')).ok, 'a document without permission reached the program');
      } finally { Object.assign(disk, old); app().updateSettings({ macroActions: 'off' }, { quiet: true }); }
    }, WEB],
    ['macros', 'macro.run', 'the permission window names the macro, the action and every file; Enter, Esc and closing it refuse', async () => {
      const { renderPermit } = await mod('/src/extras/permitwindow.js');
      const q = { what: 'delete', macro: 'Tidy', document: 'a<b>.xlsm', lines: [], files: ['C:\\work\\one.txt', 'C:\\work\\two.txt'], more: 3, run: true };
      const ask = async (params, act) => {
        const answer = renderPermit(params);
        const box = await boxes('permit');
        await act(box);
        return answer;
      };
      const click = (id) => (box) => box.querySelector(`[data-dialog-button="${id}"]`).click();
      const text = await tr('permit.delete');
      expect(await ask(q, async (box) => {
        expect(box.textContent.includes(text) && box.textContent.includes('Tidy') && box.textContent.includes('a<b>.xlsm') && box.querySelectorAll('.permit-files li').length === 3, () => box.textContent);
        await until(() => document.activeElement === box.querySelector('[data-dialog-button="refuse"]'), 2000, 'Refuse in front');
        click('once')(box);
      }) === 'once', 'Allow once');
      expect(await ask(q, click('run')) === 'run', 'Allow for this run');
      expect(await ask(q, (box) => box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))) === 'refuse', 'Esc');
      expect(await ask(q, (box) => box.querySelector('.popup-body').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))) === 'refuse', 'Enter');
      const mail = { what: 'mail', document: 'b', lines: [['count', '3'], ['window', 'x']], files: ['a@example.org'], more: 0, run: false };
      expect(await ask(mail, (box) => { expect(!box.querySelector('[data-dialog-button="run"]'), 'messages are allowed once only'); click('refuse')(box); }) === 'refuse', 'Refuse');
    }],
    ['macros', 'macro.editor', 'VBProject: closed to macros by default; with the setting a macro adds and changes modules, in the project after the run', async () => {
      const doc = await opened('sheet', { Module1: `Sub Build()
    Dim c
    Set c = ThisWorkbook.VBProject.VBComponents.Add(1)
    c.Name = "Made"
    c.CodeModule.AddFromString "Sub Hello()" & vbCrLf & "    Range(""A1"").Value = ""made""" & vbCrLf & "End Sub"
    Debug.Print ThisWorkbook.VBProject.VBComponents.Count
End Sub` });
      await allow();
      expect(!(await run('Build')).ok, 'the project is open without the setting');
      app().updateSettings({ macroProject: true }, { quiet: true });
      try {
        const r = await run('Build');
        expect(r.ok && r.output[0].trim() === '4', () => JSON.stringify(r));
        const i = await ex().vba.info(doc);
        expect(i.modules.map((m) => m.name).join() === 'ThisWorkbook,Sheet1,Module1,Made', () => i.modules.map((m) => m.name).join());
        expect((await run('Hello')).ok && value(doc.editor, 0, 0) === 'made', 'the new macro does not run');
      } finally { app().updateSettings({ macroProject: false }, { quiet: true }); }
    }],
    ['macros', 'macro.run', 'SaveSetting and GetSetting keep values between runs', async () => {
      await opened('sheet', { Module1: `Sub Keep()
    SaveSetting "Check", "Main", "Width", 120
    Debug.Print GetSetting("check", "main", "WIDTH", "0"); GetSetting("Check", "Main", "None", "-")
End Sub
Sub Drop()
    Debug.Print GetSetting("Check", "Main", "Width", "0")
    DeleteSetting "Check", "Main"
    Debug.Print GetSetting("Check", "Main", "Width", "gone")
End Sub` });
      await allow();
      const a = await run('Keep');
      const b = await run('Drop');
      expect(a.output[0] === '120-' && b.output.join('|') === '120|gone', () => JSON.stringify([a, b]));
    }],
    ['macros', 'macro.run', 'binary and random files: bytes and records are written and read back', async () => {
      await opened('sheet', { Module1: `Sub Bytes()
    Dim b(2) As Byte, n As Integer, s As String * 4
    b(0) = 1: b(1) = 0: b(2) = 255
    Open "C:\\data\\x.bin" For Binary As #1
    Put #1, , b
    Put #1, 10, 513
    Close #1
    Open "C:\\data\\x.bin" For Binary As #1
    Get #1, 10, n
    Debug.Print LOF(1); n
    Close #1
End Sub` });
      await allow();
      const disk = ex().vba.pickers;
      const old = { ...disk };
      const there = new Map();
      Object.assign(disk, { on: true, files: async (what, path) => (there.has(path) ? { path, folder: false, size: 1, ms: 0 } : null), read: async (path) => there.get(path), write: async (path, data) => { there.set(path, data); } });
      let stop = false;
      const answer = (async () => { while (!stop) { document.querySelector('.dialog-overlay .popup[data-dialog="confirm"] [data-dialog-button="extra"]')?.click(); await new Promise((r) => { setTimeout(r, 20); }); } })();
      try {
        const r = await run('Bytes');
        expect(r.ok && r.output[0].replace(/ +/g, ' ').trim() === '11 513', () => JSON.stringify(r));
        const bytes = (await mod('/src/platform/native.js')).fromBase64(there.get('C:\\data\\x.bin'));
        expect([...bytes].join() === '1,0,255,0,0,0,0,0,0,1,2', () => [...bytes].join());
      } finally { stop = true; await answer; Object.assign(disk, old); }
    }, WEB],
    ['macros', 'macro.run', 'Workbook.SendMail hands the workbook on as a message; a refusal is an error the macro sees', async () => {
      const doc = await opened('sheet', { Module1: `Sub Mail()
    On Error Resume Next
    ThisWorkbook.SendMail Array("a@example.org", "b@example.org"), "Report"
    Debug.Print Err.Number
End Sub` });
      await allow();
      const { post } = await mod('/src/extras/mailsend.js');
      const disk = ex().vba.pickers;
      const old = [{ ...post }, disk.on];
      const sent = [];
      let answer = { via: 'program', sent: 1, errors: [] };
      Object.assign(post, { on: true, send: async (x) => { sent.push(x); return answer; } });
      disk.on = true;
      try {
        expect((await run('Mail')).output[0].trim() === '0', 'SendMail failed');
        const [{ messages: [m], server, name }] = sent;
        expect(m.to.join() === 'a@example.org,b@example.org' && m.subject === 'Report' && m.attachments[0].name === doc.name.replace(/(\.xlsm)?$/, '.xlsm') && m.attachments[0].data.length > 1000 && server === null && name === 'Mail', () => JSON.stringify(sent[0]).slice(0, 300));
        answer = { refused: true };
        expect((await run('Mail')).output[0].trim() === '70', 'a refusal was not told');
      } finally { Object.assign(post, old[0]); [, disk.on] = old; }
    }, WEB],
    ['macros', 'macro.run', 'a macro starts at a time, with a key and by a timer while its document is open', async () => {
      const doc = await opened('sheet', { Module1: `Private Declare PtrSafe Function SetTimer Lib "user32" (ByVal h As LongPtr, ByVal id As LongPtr, ByVal ms As Long, ByVal f As LongPtr) As LongPtr
Private Declare PtrSafe Function KillTimer Lib "user32" (ByVal h As LongPtr, ByVal id As LongPtr) As Long
Dim id As LongPtr, n As Long
Sub Plan()
    Application.OnTime Now, "Later"
    Application.OnKey "^+{F7}", "Keyed"
    id = SetTimer(0, 0, 50, AddressOf Tick)
End Sub
Sub Later()
    Range("A1").Value = "later"
End Sub
Sub Keyed()
    Range("A2").Value = "key"
    Application.OnKey "^+{F7}"
End Sub
Sub Tick()
    n = n + 1
    Range("A3").Value = n
    If n = 3 Then KillTimer 0, id
End Sub` });
      await allow();
      const e = app().activeEditor('sheet');
      const r = await run('Plan');
      expect(r.ok, () => JSON.stringify(r));
      await until(() => value(e, 0, 0) === 'later', 4000, 'OnTime');
      await until(() => value(e, 2, 0) === 3, 4000, 'the timer');
      await new Promise((done) => { setTimeout(done, 200); });
      expect(value(e, 2, 0) === 3, 'KillTimer did not end it');
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'F7', code: 'F7', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
      await until(() => value(e, 1, 0) === 'key', 4000, 'OnKey');
      await idle();
      expect(!ex().vba.waiting(doc).keys.length, 'the key was not given back');
    }, { inPage: true }],
    ['macros', 'sh.assignMacro', 'a shape, a chart and a check box run their macro when clicked; Ctrl+click selects; hidden ones are not shown', async () => {
      const doc = await opened('sheet', { Module1: `Sub Build()
    Dim c As ChartObject
    Range("A1:B1").Value = Array("Q1", 3)
    Range("A2:B2").Value = Array("Q2", 5)
    ActiveSheet.Shapes.AddShape(msoShapeRectangle, 200, 20, 90, 40).Name = "Box"
    ActiveSheet.Shapes.AddShape(msoShapeOval, 200, 80, 90, 40).Name = "Other"
    Set c = ActiveSheet.ChartObjects.Add(320, 20, 200, 120)
    c.Chart.SetSourceData Range("A1:B2")
    c.OnAction = "Hello"
End Sub
Sub Hello()
    Range("D1").Value = Range("D1").Value + 1
End Sub
Sub Hide()
    ActiveSheet.Shapes("Other").Visible = msoFalse
    ActiveSheet.ChartObjects(1).Visible = False
End Sub` });
      await allow();
      const e = app().activeEditor('sheet');
      expect((await run('Build')).ok, 'Build failed');
      const box = e.sheet.shapes.find((s) => s.name === 'Box');
      e.selectObject({ kind: 'shape', id: box.id });
      exec('sh.assignMacro'); // (it ends with its dialog)
      const dialog = await until(() => document.querySelector('.dialog-overlay [data-mf="macro"]'), 4000, 'the dialog');
      expect([...document.querySelectorAll('#sheet-macro-names option')].some((o) => /Hello$/.test(o.value)), 'the macros are not offered');
      dialog.value = 'Hello';
      dialog.closest('.popup').querySelector('.primary').click();
      await until(() => e.sheet.shapes.find((s) => s.name === 'Box').link === '#macro=Hello', 4000, 'the macro of the shape');
      e.shapes.select([]);
      const click = async (el, more = {}) => {
        const r = el.getBoundingClientRect();
        const at = { bubbles: true, cancelable: true, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerId: 1, ...more };
        el.dispatchEvent(new PointerEvent('pointerdown', at));
        el.dispatchEvent(new PointerEvent('pointerup', at));
        await settle();
      };
      const shapeEl = () => document.querySelector(`.sheet-objects [data-el="${box.id}"], .sheet-objects [data-id="${box.id}"]`);
      await until(shapeEl, 4000, 'the shape on the page');
      await click(shapeEl());
      await until(() => value(e, 0, 3) === 1, 4000, 'the macro of the shape to run');
      await idle();
      expect(!e.shapes.selection.length, 'the click selected the shape too');
      await click(shapeEl(), { ctrlKey: true });
      expect(value(e, 0, 3) === 1 && e.shapes.selection.length === 1, 'Ctrl+click did not only select');
      e.shapes.select([]);
      const chart = () => document.querySelector('.sheet-object.sheet-chart');
      expect(chart().classList.contains('has-macro'), 'the chart does not say that it can be clicked');
      await click(chart());
      await until(() => value(e, 0, 3) === 2, 4000, 'the macro of the chart to run');
      await idle();
      expect((await run('Hide')).ok, 'Hide failed');
      await until(() => !chart(), 4000, 'the hidden chart to go');
      const other = e.sheet.shapes.find((s) => s.name === 'Other');
      expect(other.invisible && !document.querySelector(`.sheet-objects [data-el="${other.id}"], .sheet-objects [data-id="${other.id}"]`), 'the hidden shape is drawn');
      // In the file too.
      const again = await ex().openBytes('again.xlsm', await ex().docBytes(doc, 'xlsm'));
      const s = again.editor.sheet;
      expect(s.shapes.find((x) => x.name === 'Box').link === '#macro=Hello' && s.charts[0].macro === 'Hello' && s.charts[0].invisible === true, () => JSON.stringify([s.shapes.map((x) => [x.name, x.link, x.invisible]), s.charts[0].macro, s.charts[0].invisible]));
    }],
    ['macros', 'macro.run', 'a document: lines and pages as they are shown, a chart, decorative text, merging to a new document', async () => {
      const doc = await opened('word', { Module1: `Sub Go()
    Dim i
    For i = 1 To 60
        Selection.TypeText "Line " & i
        Selection.TypeParagraph
    Next
    ActiveDocument.Range(0, 0).InsertBefore String(30, "word ") & String(30, "more ")
    ActiveDocument.Range(0, 0).InsertBefore "A long beginning " & String(200, "x") & " that takes more than one line of the page, as anyone can see. "
    Dim lines
    lines = ActiveDocument.Paragraphs(1).Range.ComputeStatistics(wdStatisticLines)
    Selection.HomeKey wdStory
    Selection.MoveDown wdLine, lines
    Debug.Print lines > 1; Selection.Paragraphs(1).Range.Text;
    Selection.EndKey wdStory
    Debug.Print Selection.Information(wdActiveEndPageNumber) = ActiveDocument.ComputeStatistics(wdStatisticPages)
    Debug.Print ActiveDocument.Paragraphs(1).Range.Information(5) & "/" & ActiveDocument.Paragraphs(1).Range.Information(6)
    Selection.GoTo wdGoToPage, wdGoToAbsolute, 2
    Debug.Print Selection.Information(wdFirstCharacterLineNumber); Selection.Information(wdActiveEndPageNumber)
    ActiveDocument.Shapes.AddTextEffect 0, "Wow", "Arial", 36, False, False, 100, 100
    ActiveDocument.InlineShapes.AddChart2 201, xlColumnClustered, ActiveDocument.Range(0, 0)
    ActiveDocument.InlineShapes(1).Chart.HasTitle = True
    ActiveDocument.InlineShapes(1).Chart.ChartTitle.Text = "Sales"
End Sub
Sub Merge()
    Dim n: n = Documents.Count
    With ActiveDocument.MailMerge
        .OpenDataSource "C:\\work\\people.csv"
        .Fields.Add ActiveDocument.Range(0, 0), "Name"
        .Destination = wdSendToNewDocument
        .Execute
    End With
    Debug.Print ActiveDocument.Name <> ThisDocument.Name; Documents.Count > n
End Sub` });
      await allow();
      const r = await run('Go');
      expect(r.ok, () => JSON.stringify(r));
      expect(/^True.*Line 2/.test(r.output[0]), () => JSON.stringify(r.output));
      expect(r.output[1] === 'True', () => JSON.stringify(r.output));
      const p = doc.model.page;
      const [x, y] = r.output[2].split('/').map(Number);
      expect(Math.abs(x - (p.marginLeft / 25.4) * 72) < 3 && y >= (p.marginTop / 25.4) * 72 - 1 && y < (p.marginTop / 25.4) * 72 + 30, () => `${r.output[2]} with margins ${p.marginLeft}, ${p.marginTop}`);
      expect(/^ 1\s+2 $/.test(r.output[3]), () => JSON.stringify(r.output));
      const pictures = [...doc.view.body.querySelectorAll('img[data-graphic]')];
      expect(pictures.length === 2 && pictures.every((i) => /^data:image.{300}/.test(i.src)), () => pictures.map((i) => `${i.dataset.graphic.slice(0, 60)} ${i.src.length}`).join());
      expect(!doc.view.body.innerHTML.includes('_macro_'), 'bookmarks of the macro are left in the text');
      const { disk } = await mod('/src/extras/vbadocs.js');
      const was = { ...disk };
      Object.assign(disk, { on: true, files: async (what, path) => ({ path, folder: false, size: 1, ms: 0 }), read: async () => btoa('Name,City\nAnn,Seoul\nBob,Busan\n') });
      try {
        const going = run('Merge');
        const asked = await until(() => document.querySelector('.dialog-overlay .popup[data-dialog="confirm"]'), 5000, 'the question about the file');
        asked.querySelector('[data-dialog-button="yes"]').click();
        const m = await going;
        expect(m.ok && /True.*True/.test(m.output[0]), () => JSON.stringify(m));
        const text = app().state.docs.at(-1).view.body.textContent;
        expect(text.includes('Ann') && text.includes('Bob'), () => text.slice(0, 200));
      } finally { Object.assign(disk, was); }
    }, { inPage: true }],
    ['macros', 'macro.run', 'a chart is written as a picture file, cells and charts are copied as pictures, a picture comes from a path', async () => {
      await opened('sheet', { Module1: `Sub Go()
    Dim c As ChartObject
    Range("A1:B1").Value = Array("Q1", 3)
    Range("A2:B2").Value = Array("Q2", 5)
    Set c = ActiveSheet.ChartObjects.Add(200, 20, 200, 120)
    c.Chart.SetSourceData Range("A1:B2")
    Debug.Print c.Chart.Export("C:\\work\\sales.png")
    c.Chart.Export "C:\\work\\sales.gif", "GIF"
    c.CopyPicture
    ActiveSheet.Paste Range("A10")
    Range("A1:B2").CopyPicture
    ActiveSheet.Paste Range("A20")
    ActiveSheet.Shapes.AddPicture("C:\\work\\sales.png", msoFalse, msoTrue, 10, 400, -1, -1).Name = "Back"
    Debug.Print ActiveSheet.Pictures.Count; ActiveSheet.Shapes("Back").Width
End Sub` });
      await allow();
      const native = await mod('/src/platform/native.js');
      const { disk } = await mod('/src/extras/vbadocs.js');
      const was = { ...disk };
      const files = new Map();
      Object.assign(disk, { on: true, files: async (what, path) => (what === 'stat' && files.has(path) ? { path, folder: false, size: 1, ms: 0 } : null), read: async (path) => files.get(path), write: async (path, data) => { files.set(path, data); } });
      try {
        const going = run('Go');
        const asked = await until(() => document.querySelector('.dialog-overlay .popup[data-dialog="confirm"]'), 5000, 'the question about the folder');
        expect(asked.textContent.includes('sales.png'), () => asked.textContent);
        asked.querySelector('[data-dialog-button="extra"]').click();
        const r = await going;
        expect(r.ok && r.output[0] === 'True', () => JSON.stringify(r));
        expect(/^ 3 /.test(r.output[1]), () => r.output[1]);
        const head = (path) => native.fromBase64(files.get(path)).slice(0, 4).join();
        expect(head('C:\\work\\sales.png') === '137,80,78,71' && head('C:\\work\\sales.gif') === '71,73,70,56', () => [...files.keys()].join());
        const e = app().activeEditor('sheet');
        expect(e.sheet.images.length === 3 && e.sheet.images.every((i) => /^data:image/.test(i.src)), () => JSON.stringify(e.sheet.images.map((i) => [i.w, i.h, String(i.src).slice(0, 40), Object.keys(i)])));
      } finally { Object.assign(disk, was); }
    }, { inPage: true }],
    ['macros', 'macro.run', 'a presentation macro changes a layout, adds effects on a click, draws a diagram, exports slides and a film', async () => {
      await opened('slide', { Module1: `Sub Go()
    Dim p, s, a, b, q, d
    Set p = ActivePresentation
    With p.SlideMaster.CustomLayouts(2)
        .Shapes(1).Left = 77
        .Shapes.AddShape(msoShapeRectangle, 0, 0, p.PageSetup.SlideWidth, 12).Name = "Band"
    End With
    Set s = p.Slides.AddSlide(p.Slides.Count + 1, p.SlideMaster.CustomLayouts(2))
    s.Shapes(1).TextFrame.TextRange.Text = "From the layout"
    Set a = s.Shapes.AddShape(msoShapeOval, 100, 300, 80, 80)
    Set b = s.Shapes.AddShape(msoShapeRectangle, 300, 300, 80, 80)
    s.TimeLine.MainSequence.AddEffect a, msoAnimEffectFly
    Set q = s.TimeLine.InteractiveSequences.Add
    q.AddEffect(a, msoAnimEffectSpin, , msoAnimTriggerOnShapeClick).Timing.TriggerShape = b
    b.ActionSettings(ppMouseOver).Action = ppActionFirstSlide
    Set d = s.Shapes.AddSmartArt(Application.SmartArtLayouts(1), 400, 100, 300, 200)
    Debug.Print d.HasSmartArt; s.Shapes(1).Left
    s.Export "C:\\work\\one.png", "PNG", 320, 180
    p.Slides(1).SlideShowTransition.AdvanceOnTime = True: p.Slides(1).SlideShowTransition.AdvanceTime = 1
    p.CreateVideo "C:\\work\\show.mp4", True, 1, 120, 10
End Sub` });
      await allow();
      const native = await mod('/src/platform/native.js');
      const { disk } = await mod('/src/extras/vbadocs.js');
      const was = { ...disk };
      const files = new Map();
      Object.assign(disk, { on: true, files: async (what, path) => (what === 'stat' && files.has(path) ? { path, folder: false, size: 1, ms: 0 } : null), read: async (path) => files.get(path), write: async (path, data) => { files.set(path, data); } });
      try {
        const going = run('Go');
        (await until(() => document.querySelector('.dialog-overlay .popup[data-dialog="confirm"]'), 5000, 'the question about the folder')).querySelector('[data-dialog-button="extra"]').click();
        const r = await going;
        expect(r.ok && /^-1\s+77/.test(r.output[0]), () => JSON.stringify(r));
        const e = app().activeEditor('slide');
        const s = e.pres.slides.at(-1);
        expect(e.pres.layouts.some((l) => l.elements.some((x) => x.name === 'Band')), 'the band is not on the layout');
        expect(s.elements.reduce((n, x) => n + (x.anim?.length ?? 0), 0) === 2 && s.elements.some((x) => x.anim?.some((a) => a.onClick)) && s.elements.some((x) => x.hover) && s.elements.some((x) => x.diagram), () => JSON.stringify(s).slice(0, 900));
        expect(native.fromBase64(files.get('C:\\work\\one.png')).slice(0, 4).join() === '137,80,78,71', () => [...files.keys()].join());
        const film = [...files.keys()].find((k) => /show\.(mp4|webm)$/.test(k));
        expect(film && native.fromBase64(files.get(film)).length > 1000, () => [...files.keys()].join());
      } finally { Object.assign(disk, was); }
    }, { inPage: true }],
    ['macros', 'macro.editor', 'a form is designed: controls put, moved and sized, properties, a handler behind a button, shown and kept in the file', async () => {
      await opened('sheet', { Module1: 'Sub Nothing_()\nEnd Sub' });
      const doc = app().activeDoc();
      const e = app().activeEditor('sheet');
      await allow();
      const done = exec('macro.editor');
      const box = await until(() => document.querySelector('.dialog-overlay [data-dialog="macroEditor"]'), 4000, 'the macro editor');
      const d = () => box.designer;
      const fire = (el, type, x, y, more = {}) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: x, clientY: y, ...more }));
      const drag = async (el, x, y, dx, dy) => { fire(el, 'pointerdown', x, y); fire(document.body, 'pointermove', x + dx, y + dy); fire(document.body, 'pointerup', x + dx, y + dy); await settle(); };
      const put = async (kind, x, y, w, h) => {
        box.querySelector(`[data-vd="tool:${kind}"]`).click();
        const n = d().design.length;
        const r = d().body.getBoundingClientRect();
        await drag(document.elementFromPoint(r.left + x, r.top + y), r.left + x, r.top + y, w, h);
        await until(() => d().design.length > n && d().drawing.controls.size >= d().design.length - 1, 3000, `the new ${kind}`);
        return d().main;
      };
      const type = async (key, text) => { const i = box.querySelector(`[data-vp="${key}"]`); i.value = text; i.dispatchEvent(new Event('change', { bubbles: true })); await settle(); await until(() => d().past.length, 2000, 'the change'); };
      try {
        await until(() => box.vba.info, 4000, 'the project');
        box.querySelector('[data-me="vbaForm"]').click();
        await until(() => d()?.design.length && !box.querySelector('.vba-design').hidden && box.vba.now?.was === 'UserForm1', 5000, 'the designer');
        // Everything in rows and columns: the tools, the properties.
        const at = (sel) => [...box.querySelectorAll(sel)].map((el) => el.getBoundingClientRect());
        expect(new Set(at('.vd-tools > button').map((r) => Math.round(r.left))).size === 2 && new Set(at('.vd-grid > *').map((r) => Math.round(r.left))).size <= 2, 'the tools or the properties are not in columns');
        const b = await put('CommandButton', 16, 16, 96, 24);
        expect(b.name === 'CommandButton1' && b.props.left === 12 && b.props.width === 72 && b.props.height === 18, () => JSON.stringify(b));
        // Moved by the mouse, sized by its handle, taken back.
        const r = d().element(b.id).getBoundingClientRect();
        await drag(d().element(b.id), r.left + 9, r.top + 9, 40, 24);
        await until(() => d().one(b.id).props.left === 42, 2000, 'the move');
        const h = box.querySelector('[data-vd-handle="se"]').getBoundingClientRect();
        await drag(box.querySelector('[data-vd-handle="se"]'), h.left + 3, h.top + 3, 16, 8);
        await until(() => d().one(b.id).props.width === 84, 2000, 'the size');
        await d().undo();
        expect(d().one(b.id).props.width === 72 && d().one(b.id).props.left === 42, 'Undo takes back one step');
        await type('caption', 'Say');
        await type('(name)', 'cmdSay');
        expect(d().element(b.id).textContent.includes('Say'), 'the caption is not drawn');
        const f = await put('Frame', 16, 80, 160, 80);
        await put('TextBox', 30, 100, 96, 24);
        expect(d().main.parent === f.id, 'a control put on a frame lies in it');
        await put('MultiPage', 190, 80, 110, 90);
        expect(d().pages(d().main.id).length === 2, 'two pages');
        // Copied, lined up, deleted.
        d().select(b.id);
        d().copy();
        await d().paste();
        d().select(b.id, true);
        await d().arrange('left');
        expect(d().design.filter((c) => c.kind === 'CommandButton').every((c) => c.props.left === d().one(b.id).props.left), 'the left edges');
        d().select(d().design.at(-1).id);
        await d().remove();
        // The code behind.
        d().element(b.id).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        await until(() => !box.querySelector('.macro-code').hidden, 3000, 'the code');
        const text = box.querySelector('.macro-text');
        expect(text.value.includes('Private Sub cmdSay_Click()'), () => text.value);
        text.value = text.value.replace('cmdSay_Click()\n', 'cmdSay_Click()\n    Range("A1").Value = TextBox1.Text & "!"\n    Unload Me');
        text.dispatchEvent(new Event('input', { bubbles: true }));
        box.querySelector('[data-me="design"]').click();
        await until(() => !box.querySelector('.vba-design').hidden, 3000, 'the form again');
        box.querySelector('[data-me="run"]').click();
        const form = await until(() => document.querySelector('body > .vba-form[data-vba-form="UserForm1"], .vba-form[data-vba-form="UserForm1"]'), 8000, 'the form shown');
        const field = form.querySelector('[data-name="TextBox1"] input');
        field.focus();
        field.value = 'Hi'; field.dispatchEvent(new Event('input', { bubbles: true }));
        form.querySelector('[data-name="cmdSay"] button').click();
        await until(() => value(e, 0, 0) === 'Hi!', 6000, 'what the button does');
        await idle();
        const info = await ex().vba.info(doc);
        const design = info.forms.UserForm1.design;
        expect(design.length === 7 && design.find((c) => c.name === 'cmdSay').props.caption === 'Say', () => JSON.stringify(design.map((c) => c.name)));
      } finally {
        if (document.querySelector('.vba-form[data-vba-form="UserForm1"]')) ex().macros.stopMacro();
        press(box, 'close');
        await done;
      }
    }, { inPage: true }],
  ];
}
