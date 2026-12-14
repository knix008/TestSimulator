// Package macros: BASIC tokenizer / parser / interpreter on a corpus of typical presentation BASIC macros,
// the object model, JavaScript macros (callable collections, stepping, sandbox), errors with line
// numbers, the Record Macro diff, code pages, doc.macros normalisation and the macro-enabled
// round trip through the wasm core (incl. a vbaProject.bin saved by another presentation program — standard project compression).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tokenize, parseModule, listProcedures, BasicSyntaxError } from '../../src/js/macros/basicParser.js';
import { BasicVM } from '../../src/js/macros/basicInterp.js';
import { basicFormat, bankRound, likeToRegExp } from '../../src/js/macros/basicLib.js';
import { createObjectModel, CONSTANTS, hexToRgbLong, rgbLongToHex } from '../../src/js/macros/objectModel.js';
import { runMacro, listMacros } from '../../src/js/macros/macroRuntime.js';
import { scanJs, instrumentJs, listJsMacros } from '../../src/js/macros/jsMacro.js';
import { normalizeMacrosDoc, encodeCodepage, decodeCodepage, macrosForFormat, removeProcedure, splitAttributes, fullModuleText } from '../../src/js/macros/macroModel.js';
import { macroNames } from '../../src/js/macros/macroList.js';
import { diffDocs } from '../../src/js/macros/macroRecorder.js';
import { newDoc, normalizeDoc, plainText, makeElement } from '../../src/js/core/model.js';
import { loadCore } from '../../src/js/io/coreWasm.js';
import { encodeBundle, decodeBundle } from '../../src/js/io/bundle.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m || 'not equal'}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };

const deck = () => normalizeDoc(newDoc({ title: 'Macro deck' }));

/** Runs BASIC source against a fresh deck (or `doc`); returns { doc, out, msgs }. */
async function basic(source, entry = 'Main', { doc = deck(), answers = [], inputs = [] } = {}) {
  const out = [], msgs = [];
  const host = { print: (t, nl = true) => out.push(nl ? t : `${t}…`), msgBox: async (p, b, t) => { msgs.push({ p, b, t }); return answers.shift() ?? 1; }, inputBox: async (p) => { msgs.push({ p, input: true }); return inputs.shift() ?? ''; } };
  const r = await runMacro({ doc, modules: [{ name: 'Module1', lang: 'basic', source }], entry, host });
  return { doc: r.doc, out, msgs };
}
async function expectError(fn, re, line) {
  let e = null;
  try { await fn(); } catch (x) { e = x; }
  assert(e, `expected an error ${re}`);
  assert(re.test(e.message), `message: ${e.message}`);
  if (line !== undefined) assert(e.line === line, `line ${e.line} (wanted ${line}) — ${e.message}`);
  return e;
}

// ── a corpus of typical presentation BASIC macros ──
const CORPUS = {
  // the classic "change every font in the presentation"
  changeFonts: `Sub ChangeAllFonts()
    Dim sld As Slide
    Dim shp As Shape
    For Each sld In ActivePresentation.Slides
        For Each shp In sld.Shapes
            If shp.HasTextFrame Then
                If shp.TextFrame.HasText Then
                    shp.TextFrame.TextRange.Font.Name = "Arial"
                    shp.TextFrame.TextRange.Font.Size = 20
                End If
            End If
        Next shp
    Next sld
End Sub`,
  // add numbered slides with titles and bullet text
  addSlides: `Sub AddAgenda()
    Dim i As Integer
    Dim items As Variant
    items = Array("Intro", "Market", "Plan", "Q&A")
    For i = LBound(items) To UBound(items)
        With ActivePresentation.Slides.Add(ActivePresentation.Slides.Count + 1, ppLayoutText)
            .Shapes(1).TextFrame.TextRange.Text = (i + 1) & ". " & items(i)
            .Shapes(2).TextFrame.TextRange.Text = "Point A" & vbCr & "Point B"
        End With
    Next i
End Sub`,
  // shapes with colours, a Select Case and string functions
  shapes: `Option Explicit
Sub DrawBoxes()
    Dim sld As Slide, shp As Shape, n As Long, c As Long
    Set sld = ActivePresentation.Slides(1)
    For n = 1 To 5
        Set shp = sld.Shapes.AddShape(msoShapeRoundedRectangle, 20 + (n - 1) * 110, 300, 100, 60)
        Select Case n
            Case 1, 2: c = RGB(255, 0, 0)
            Case 3 To 4: c = RGB(0, 176, 80)
            Case Else: c = RGB(0, 112, 192)
        End Select
        shp.Fill.ForeColor.RGB = c
        shp.Line.Visible = msoFalse
        shp.Name = "Box" & Format(n, "00")
        shp.TextFrame.TextRange.Text = UCase(Left("step", 1)) & Mid("step", 2) & " " & n
    Next
End Sub`,
  // count words in every text frame (string functions, Do loop, InStr, Trim, Split)
  wordCount: `Function CountWords(s As String) As Long
    Dim parts As Variant, w As Variant, n As Long
    parts = Split(Trim(Replace(s, vbCr, " ")), " ")
    For Each w In parts
        If Len(w) > 0 Then n = n + 1
    Next
    CountWords = n
End Function

Sub Main()
    Dim total As Long, sld As Slide, shp As Shape
    For Each sld In ActivePresentation.Slides
        For Each shp In sld.Shapes
            If shp.HasTextFrame Then total = total + CountWords(shp.TextFrame.TextRange.Text)
        Next
    Next
    Debug.Print "Words:"; total
    MsgBox "This presentation has " & total & " words.", vbInformation, "Word Count"
End Sub`,
  // speaker notes, Do While, InputBox, IIf, Now/Format
  notes: `Sub StampNotes()
    Dim i As Integer, who As String
    who = InputBox("Your name?", "Stamp", "anon")
    If who = "" Then Exit Sub
    i = 1
    Do While i <= ActivePresentation.Slides.Count
        ActivePresentation.Slides(i).NotesPage.Shapes.Placeholders(2).TextFrame.TextRange.Text = _
            "Reviewed by " & who & IIf(i = 1, " (first)", "")
        i = i + 1
    Loop
End Sub`,
  // On Error Resume Next and Err
  errors: `Sub SafeDelete()
    On Error Resume Next
    ActivePresentation.Slides(99).Delete
    If Err.Number <> 0 Then
        Debug.Print "skipped: "; Err.Number
        Err.Clear
    End If
    On Error GoTo 0
    Debug.Print "done"
End Sub`,
  // error handler with GoTo / Resume Next
  handler: `Sub WithHandler()
    On Error GoTo Oops
    Dim x As Integer
    x = 10 / 0
    Debug.Print "resumed"
    Exit Sub
Oops:
    Debug.Print "error " & Err.Number & ": " & Err.Description
    Resume Next
End Sub`,
  // replace text everywhere (Find / Replace of TextRange)
  replaceText: `Sub ReplaceEverywhere()
    Dim sld As Slide, shp As Shape, rng As TextRange
    For Each sld In ActivePresentation.Slides
        For Each shp In sld.Shapes
            If shp.HasTextFrame Then
                Set rng = shp.TextFrame.TextRange.Replace("Macro", "Automation")
                Do While Not rng Is Nothing
                    Set rng = shp.TextFrame.TextRange.Replace("Macro", "Automation")
                Loop
            End If
        Next
    Next
End Sub`,
  // hide slides, transitions, Exit For, Static, Const
  hide: `Const MAX_SLIDES = 2
Sub HideExtra()
    Static runs As Integer
    Dim s As Slide
    runs = runs + 1
    For Each s In ActivePresentation.Slides
        If s.SlideIndex > MAX_SLIDES Then
            s.SlideShowTransition.Hidden = msoTrue
            Exit For
        End If
    Next
    Debug.Print "runs"; runs
End Sub`,
  // collections, dictionary, arrays with ReDim Preserve, While/Wend, Like
  data: `Sub DataTypes()
    Dim names() As String, i As Integer
    ReDim names(0)
    names(0) = "alpha"
    ReDim Preserve names(2)
    names(1) = "beta": names(2) = "gamma"
    Dim d As Object
    Set d = CreateObject("Scripting.Dictionary")
    For i = 0 To UBound(names)
        d(names(i)) = Len(names(i))
    Next
    Dim c As New Collection
    c.Add 1: c.Add 2, "two"
    i = 0
    While i < 3
        i = i + 1
    Wend
    Debug.Print Join(names, ","); d("gamma"); c("two"); i; ("beta" Like "b*a"); Format(0.25, "0%")
End Sub`,
  // ByRef / ByVal, Optional, recursion, ParamArray
  procs: `Sub Bump(ByRef n As Integer, Optional ByVal by As Integer = 1)
    n = n + by
End Sub
Function Sum(ParamArray xs()) As Double
    Dim v
    For Each v In xs
        Sum = Sum + v
    Next
End Function
Function Fib(n)
    If n < 2 Then Fib = n Else Fib = Fib(n - 1) + Fib(n - 2)
End Function
Sub Main()
    Dim k As Integer
    k = 1
    Bump k
    Bump k, 10
    Call Bump(k)
    Debug.Print k; Sum(1, 2, 3.5); Fib(10)
End Sub`,
};

export const tests = [
  {
    name: '[F:MAC-005] tokenizer: comments, Rem, line continuation, strings with "", dates, hex, type suffixes and ":" separators',
    run: async () => {
      const t = tokenize('Dim s$: s = "a ""b"" c" \' note\nRem whole line\nx = &HFF + 1.5E2 _\n  + #1/2/2024#');
      const vals = t.filter((x) => x.t !== 'nl' && x.t !== 'eof').map((x) => x.v);
      eq(vals, ['Dim', 's', 's', '=', 'a "b" c', 'x', '=', 255, '+', 150, '+', '1/2/2024'], 'tokens');
      assert(t.find((x) => x.v === '1/2/2024').t === 'date', 'date literal');
      assert(t.find((x) => x.v === 'x').line === 3 && t.find((x) => x.v === '1/2/2024').line === 4, 'line numbers survive the continuation');
    },
  },
  {
    name: '[F:MAC-005] parser: Sub / Function / params, block and single-line If, loops, Select Case, With, labels',
    run: async () => {
      const m = parseModule(Object.values(CORPUS).join('\n\n').replace(/^Option Explicit$/m, '').replace(/^Const MAX_SLIDES = 2$/m, ''), 'Corpus');
      assert(m.procs.length >= 13, `procedures ${m.procs.length}`);
      const p = m.procs.find((x) => x.name === 'Bump');
      eq(p.params.map((x) => [x.name, x.byval, x.optional]), [['n', false, false], ['by', true, true]], 'params');
      eq(listProcedures(CORPUS.procs).map((x) => [x.name, x.runnable]), [['Bump', false], ['Sum', false], ['Fib', false], ['Main', true]], 'runnable macros');
    },
  },
  {
    name: '[F:MAC-005] parser: unsupported and unsafe statements are compile errors with their line',
    run: async () => {
      for (const [src, re, line] of [
        ['Sub A()\n  x = 1\n  Open "c:\\a.txt" For Input As #1\nEnd Sub', /Open.*sandbox/, 3],
        ['Declare PtrSafe Function GetTickCount Lib "kernel32" () As Long', /Declare.*sandbox/, 1],
        ['Sub A()\n  Kill "x"\nEnd Sub', /Kill/, 2],
        ['Sub A()\n  If x Then\n    y = 1\nEnd Sub', /End If/, 4],
        ['Sub A()\n  For i = 1 To 3\nEnd Sub', /Next/, 3],
        ['Type Point\n  X As Long\nEnd Sub', /End Type/, 3],
        ['Sub A()\n  Implements IFoo\nEnd Sub', /Implements/, 2],
        ['Sub A()\n  x = (1 + \nEnd Sub', /expression/, 2],
      ]) {
        let e = null;
        try { parseModule(src, 'M'); } catch (x) { e = x; }
        assert(e instanceof BasicSyntaxError, `no error for ${src}`);
        assert(re.test(e.message), `${e.message}`);
        assert(e.line === line, `line ${e.line} for ${src}`);
      }
    },
  },
  {
    name: '[F:MAC-005] interpreter: the macro corpus runs against the object model (fonts, agenda slides, shapes, notes)',
    run: async () => {
      const doc = deck();
      doc.slides[0].elements[0].text.paragraphs[0].runs[0].text = 'Macro demo';
      let r = await basic(CORPUS.addSlides, 'AddAgenda', { doc });
      eq(r.doc.slides.length, 5, 'four slides added');
      eq(plainText(r.doc.slides[2].elements[0].text), '2. Market', 'title text');
      eq(plainText(r.doc.slides[1].elements[1].text), 'Point A\nPoint B', 'two paragraphs (vbCr)');
      r = await basic(CORPUS.changeFonts, 'ChangeAllFonts', { doc: r.doc });
      const runs = r.doc.slides.flatMap((s) => s.elements).filter((e) => e.text && plainText(e.text)).flatMap((e) => e.text.paragraphs.flatMap((p) => p.runs));
      assert(runs.length > 5 && runs.every((x) => x.font === 'Arial' && x.size === 20), 'every run is Arial 20');
      r = await basic(CORPUS.shapes, 'DrawBoxes', { doc: r.doc });
      const boxes = r.doc.slides[0].elements.filter((e) => /^Box\d\d$/.test(e.name));
      eq(boxes.map((b) => b.fill.color), ['#ff0000', '#ff0000', '#00b050', '#00b050', '#0070c0'], 'Select Case colours');
      eq(boxes[0].x, 20 / 0.75, 'points → px');
      eq(plainText(boxes[4].text), 'Step 5', 'string functions');
      r = await basic(CORPUS.notes, 'StampNotes', { doc: r.doc, inputs: ['Kim'] });
      eq(r.doc.slides[0].notes, 'Reviewed by Kim (first)', 'notes of slide 1');
      eq(r.doc.slides[4].notes, 'Reviewed by Kim', 'notes of slide 5');
      assert(r.msgs[0].input && r.msgs[0].p === 'Your name?', 'InputBox asked');
    },
  },
  {
    name: '[F:MAC-005] interpreter: functions, MsgBox buttons/answers, error handling, statics, arrays, collections, dictionary',
    run: async () => {
      const doc = deck();
      doc.slides[0].elements[0].text.paragraphs[0].runs[0].text = 'One two  three';
      let r = await basic(CORPUS.wordCount, 'Main', { doc });
      eq(r.out, ['Words: 3 '], 'Debug.Print');
      eq(r.msgs[0], { p: 'This presentation has 3 words.', b: 64, t: 'Word Count' }, 'MsgBox');
      r = await basic(CORPUS.errors, 'SafeDelete');
      eq(r.out, ['skipped:  9 ', 'done'], 'On Error Resume Next + Err');
      r = await basic(CORPUS.handler, 'WithHandler');
      eq(r.out, ['error 11: Division by zero', 'resumed'], 'GoTo handler + Resume Next');
      r = await basic(CORPUS.data, 'DataTypes');
      eq(r.out, ['alpha,beta,gamma 5  2  3 True25%'], 'data types');
      r = await basic(CORPUS.procs, 'Main');
      eq(r.out, [' 13  6.5  55 '], 'ByRef, Optional, ParamArray, recursion');
      const d2 = deck(); d2.slides.push(...deck().slides, ...deck().slides);
      r = await basic(CORPUS.hide, 'HideExtra', { doc: d2 });
      eq(r.doc.slides.map((s) => s.hidden), [false, false, true], 'Hidden + Exit For');
      const d3 = deck(); d3.slides[0].elements[0].text.paragraphs[0].runs[0].text = 'Macro and Macro';
      r = await basic(CORPUS.replaceText, 'ReplaceEverywhere', { doc: d3 });
      eq(plainText(r.doc.slides[0].elements[0].text), 'Automation and Automation', 'Replace loop until Nothing');
      r = await basic('Sub A()\n  Dim r\n  r = MsgBox("Continue?", vbYesNo + vbQuestion)\n  If r = vbYes Then Debug.Print "yes" Else Debug.Print "no"\nEnd Sub', 'A', { answers: [7] });
      eq(r.out, ['no'], 'vbYesNo answer');
    },
  },
  {
    name: '[F:MAC-005] BASIC built-ins: Format, InStr/InStrRev, Mid, CInt banker rounding, dates, Like, Hex',
    run: async () => {
      const r = await basic(`Sub Main()
    Debug.Print Format(1234.567, "#,##0.00"); "|"; Format(5, "000"); "|"; Format(0.5, "Percent"); "|"; Format(DateSerial(2024, 3, 5), "yyyy-mm-dd ddd")
    Debug.Print InStr("hello", "l"); InStr(4, "hello", "l"); InStrRev("hello", "l"); Mid("abcdef", 2, 3); Right("abc", 2); Len(Space(3))
    Debug.Print CInt(2.5); CInt(3.5); CLng("12"); CDbl("1.5") * 2; Int(-1.5); Fix(-1.5); 7 \\ 2; -7 Mod 3; Hex(255); Oct(8)
    Debug.Print Year(DateAdd("m", 1, #1/31/2024#)); DateDiff("d", #1/1/2024#, #3/1/2024#); WeekdayName(1); MonthName(12, True)
    Debug.Print StrReverse("abc"); LCase("ABC"); StrComp("a", "B", vbTextCompare); IsNumeric("12.5"); IsNumeric("x"); TypeName(1.5); TypeName("s")
End Sub`);
      eq(r.out, ['1,234.57|005|50.00%|2024-03-05 Tue', ' 3  4  4 bcdbc 3 ', ' 2  4  12  3 -2 -1  3 -1 FF10', ' 2024  60 SundayDec', 'cbaabc-1 TrueFalseDoubleString'], 'built-ins');
      eq(basicFormat(3.14159, '0.00'), '3.14', 'Format');
      eq(bankRound(0.125, 2), 0.12, 'banker');
      assert(likeToRegExp('[A-C]#?').test('B7x') && !likeToRegExp('[!A-C]*').test('Abc'), 'Like');
    },
  },
  {
    name: '[F:MAC-005] BASIC run-time errors name the module and line; Option Explicit; unsupported objects',
    run: async () => {
      await expectError(() => basic('Sub Main()\n  Dim x\n  x = ActivePresentation.Slides(9).Name\nEnd Sub'), /Run-time error '9'/, 3);
      await expectError(() => basic('Option Explicit\nSub Main()\n  y = 1\nEnd Sub'), /Variable not defined: y/, 3);
      await expectError(() => basic('Sub Main()\n  Dim fso\n  Set fso = CreateObject("Scripting.FileSystemObject")\nEnd Sub'), /sandbox/, 3);
      await expectError(() => basic('Sub Main()\n  Call Nope\nEnd Sub'), /Sub or Function not defined/, 2);
      await expectError(() => basic('Sub Main()\n  Dim a(1 To 2)\n  a(3) = 1\nEnd Sub'), /Subscript out of range/, 3);
      await expectError(() => basic('Sub Main()\n  Dim s As Shape\n  s.Left = 1\nEnd Sub'), /Object variable/, 3);
    },
  },
  {
    name: '[F:MAC-006] object model: Shapes.AddTextbox/AddLine/AddTable/AddPicture, ranges, fonts by character, z-order, groups, units',
    run: async () => {
      const doc = deck();
      const om = createObjectModel({ getDoc: () => doc, host: { addMedia: () => 'px1' } });
      const sld = om.app.ActivePresentation.Slides.Item(1);
      const tb = sld.Shapes.AddTextbox(1, 72, 72, 288, 36);
      tb.TextFrame.TextRange.Text = 'Hello World\rSecond';
      tb.TextFrame.TextRange.Paragraphs(1).Characters(7, 5).Font.Bold = -1;
      tb.TextFrame.TextRange.Paragraphs(2).ParagraphFormat.Alignment = CONSTANTS.ppAlignCenter;
      const el = doc.slides[0].elements.at(-1);
      eq(el.text.paragraphs[0].runs.map((r) => [r.text, !!r.b]), [['Hello ', false], ['World', true]], 'Characters().Font.Bold splits runs');
      eq(el.text.paragraphs.map((p) => p.align), ['left', 'center'], 'paragraph alignment');
      eq([el.x, el.y, el.w, el.h], [96, 96, 384, 48], 'points → px');
      eq(tb.Left, 72, 'px → points');
      tb.TextFrame.TextRange.InsertAfter(' tail');
      eq(tb.TextFrame.TextRange.Text, 'Hello World\rSecond tail', 'InsertAfter');
      eq(tb.TextFrame.TextRange.Words(2).Text, 'World\r', 'Words');
      const ln = sld.Shapes.AddLine(10, 10, 110, 60);
      eq(ln.Type, CONSTANTS.msoLine, 'line type');
      const tbl = sld.Shapes.AddTable(2, 3, 50, 300, 300, 80);
      tbl.Table.Cell(2, 3).Shape.TextFrame.TextRange.Text = 'C23';
      tbl.Table.Columns.Add();
      eq(doc.slides[0].elements.at(-1).rows[1].cells[2].text.paragraphs[0].runs[0].text, 'C23', 'table cell');
      eq(doc.slides[0].elements.at(-1).cols.length, 4, 'column added');
      const pic = sld.Shapes.AddPicture('data:image/png;base64,iVBORw0KGgo=', 0, -1, 10, 10);
      assert(doc.slides[0].elements.find((e) => e.type === 'image').media === 'px1' && pic.Type === CONSTANTS.msoPicture, 'AddPicture with a data: URL');
      let err = null; try { sld.Shapes.AddPicture('C:\\secret\\a.png'); } catch (e) { err = e; }
      assert(err && /cannot read files/.test(err.message), 'no file access');
      const a = sld.Shapes.AddShape(1, 0, 0, 10, 10), b = sld.Shapes.AddShape(9, 20, 0, 10, 10);
      const g = sld.Shapes.Range([a.Name, b.Name]).Group();
      eq(g.Type, CONSTANTS.msoGroup, 'group');
      eq(g.GroupItems.Count, 2, 'group items');
      g.ZOrder(CONSTANTS.msoSendToBack);
      eq(doc.slides[0].elements[0].type, 'group', 'send to back');
      sld.Shapes.Title.Fill.ForeColor.RGB = 0x00FF00;
      eq(doc.slides[0].elements.find((e) => e.placeholder === 'title').fill.color, '#00ff00', 'RGB long → #hex');
      eq(hexToRgbLong('#0000ff'), 0xff0000, 'BGR long');
      eq(rgbLongToHex(255), '#ff0000', 'RGB(255,0,0)');
      sld.Shapes.Title.ActionSettings(1).Run = 'Module1.Next';
      eq(doc.slides[0].elements.find((e) => e.placeholder === 'title').actions.click, { kind: 'macro', macro: 'Module1.Next' }, 'ActionSettings.Run');
      eq(om.app.ActivePresentation.SlideWidth, 960, 'slide width in points');
      const s2 = om.app.ActivePresentation.Slides.Add(2, CONSTANTS.ppLayoutBlank);
      s2.MoveTo(1);
      eq(doc.slides[0].id, s2._id, 'MoveTo');
      const dup = s2.Duplicate();
      eq(dup.Count, 1, 'Duplicate → SlideRange');
      eq(doc.slides.length, 3, 'three slides');
    },
  },
  {
    name: '[F:MAC-006] object model: SlideShowWindows view commands go to the host; ActiveWindow selection and GotoSlide',
    run: async () => {
      const doc = deck();
      doc.slides.push(...deck().slides);
      const cmds = [], ui = [];
      const st = { running: true, index: 0, order: [0, 1] };
      const om = createObjectModel({ getDoc: () => doc, host: { showState: () => st, showCommand: (c) => cmds.push(c), gotoSlide: (id) => ui.push(['goto', id]), select: (s, ids) => ui.push(['select', ids.length]), currentSlide: () => doc.slides[1].id, selection: () => ({ slide: doc.slides[0].id, ids: [doc.slides[0].elements[0].id] }) } });
      eq(om.app.SlideShowWindows.Count, 1, 'one show window');
      const v = om.app.SlideShowWindows.Item(1).View;
      v.Next(); v.GotoSlide(2); v.Exit();
      eq(cmds, [{ cmd: 'next' }, { cmd: 'goto', index: 1 }, { cmd: 'end' }], 'show commands');
      eq(v.CurrentShowPosition, 1, 'position');
      om.app.ActiveWindow.View.GotoSlide(2);
      eq(om.app.ActiveWindow.View.Slide.SlideIndex, 2, 'current slide');
      eq(om.app.ActiveWindow.Selection.ShapeRange.Count, 1, 'selection');
      om.app.ActiveWindow.Selection.ShapeRange.Item(1).Select();
      eq(ui, [['goto', doc.slides[1].id], ['select', 1]], 'ui requests');
    },
  },
  {
    name: '[F:MAC-007] JavaScript macros: callable collections, await MsgBox, for…of, helpers, constants',
    run: async () => {
      const doc = deck();
      const out = [];
      const src = `async function Build() {
  const sld = ActivePresentation.Slides(1);
  for (let i = 0; i < 3; i++) {
    const s = sld.Shapes.AddShape(msoShapeOval, 50 + i * 100, 300, 80, 80);
    s.Fill.ForeColor.RGB = RGB(0, 128, 255);
    s.TextFrame.TextRange.Text = 'n' + i;
  }
  const answer = await MsgBox('Made ' + sld.Shapes.Count, vbYesNo);
  for (const sh of sld.Shapes) Debug.Print(sh.Name);
  console.log('answer', answer, helper(2));
}
function helper(x) { return x * 21; }`;
      eq(listJsMacros(src).map((m) => [m.name, m.runnable]), [['Build', true], ['helper', false]], 'top-level functions');
      const r = await runMacro({ doc, modules: [{ name: 'Js', lang: 'js', source: src }], entry: 'Build', host: { print: (t) => out.push(t), msgBox: async () => 6 } });
      eq(r.doc.slides[0].elements.filter((e) => e.shape === 'ellipse').map((e) => e.fill.color), ['#0080ff', '#0080ff', '#0080ff'], 'shapes');
      eq(out.at(-1), 'answer 6 42', 'MsgBox answer + helper');
      assert(out.includes('Oval 3'), `names ${out}`);
    },
  },
  {
    name: '[F:MAC-008] sandbox: JavaScript macros cannot reach the network, files, the page or code loading',
    run: async () => {
      const doc = deck();
      const tryJs = (body) => runMacro({ doc, modules: [{ name: 'M', lang: 'js', source: `async function A() {\n${body}\n}` }], entry: 'A', host: {} });
      await expectError(() => tryJs('await fetch("http://example.com")'), /fetch is not a function/, 2);
      await expectError(() => tryJs('new XMLHttpRequest()'), /not a constructor|XMLHttpRequest/, 2);
      await expectError(() => tryJs('document.body.innerHTML = ""'), /document|undefined/, 2);
      await expectError(() => tryJs('await import("http://example.com/x.js")'), /not available/, 2);
      await expectError(() => tryJs('globalThis.process.exit()'), /undefined/, 2);
      await expectError(() => tryJs('localStorage.clear()'), /undefined|localStorage/, 2);
    },
  },
  {
    name: '[F:MAC-009] debugger: breakpoints and stepping in BASIC and JavaScript; Immediate window; locals',
    run: async () => {
      const doc = deck();
      const seen = [];
      const dbg = { breakpoints: new Set(['M:3']), mode: 'run', pause: async (i) => { seen.push([i.line, (i.locals || []).map((l) => `${l.name}=${l.value}`).join(',')]); return seen.length < 3 ? 'step' : 'continue'; } };
      await runMacro({ doc, modules: [{ name: 'M', lang: 'basic', source: 'Sub A()\n  Dim i As Integer\n  i = 5\n  i = i + 1\n  Debug.Print i\nEnd Sub' }], entry: 'A', host: { print: () => {} }, debug: dbg });
      eq(seen, [[3, 'i=0'], [4, 'i=5'], [5, 'i=6']], 'BASIC breakpoint then steps with locals');
      const js = [];
      await runMacro({ doc, modules: [{ name: 'J', lang: 'js', source: 'async function A() {\n  let a = 1;\n  a++;\n  Debug.Print(a);\n}' }], entry: 'A', host: { print: () => {} }, debug: { breakpoints: new Set(), mode: 'step', pause: async (i) => { js.push(i.line); return 'step'; } } });
      eq(js, [2, 3, 4], 'JavaScript stepping');
      const out = [];
      await runMacro({ doc, modules: [{ name: 'M', lang: 'basic', source: 'Function Twice(x)\n  Twice = x * 2\nEnd Function' }], immediate: '? Twice(21); ActivePresentation.Slides.Count', host: { print: (t) => out.push(t) }, lang: 'basic' });
      eq(out, [' 42  1 '], 'Immediate window');
      const stopDbg = { breakpoints: new Set(['M:2']), mode: 'run', pause: async () => 'stop' };
      const r = await runMacro({ doc, modules: [{ name: 'M', lang: 'basic', source: 'Sub A()\n  Debug.Print 1\nEnd Sub' }], entry: 'A', host: { print: () => { throw new Error('ran'); } }, debug: stopDbg });
      assert(r.stopped, 'Stop from the debugger');
      const lines = scanJs('const o = {\n  a: 1,\n};\nif (x)\n  y();\nfoo()\n  .bar();').lines.filter((l) => l.ok).map((l) => l.line);
      eq(lines, [1, 4, 6], 'statement starts only (object literal, braceless if, chained call skipped)');
      assert(instrumentJs('async function A() {\n  x();\n}', 0).includes('await __D(0,2);'), 'instrumented');
    },
  },
  {
    name: '[F:MAC-010] Record Macro: edits become BASIC / JavaScript code that replays the same changes',
    run: async () => {
      const before = deck();
      const after = JSON.parse(JSON.stringify(before));
      after.slides[0].elements[0].text.paragraphs[0].runs[0].text = 'Recorded title';
      after.slides[0].elements.push(makeElement('shape', { shape: 'ellipse', name: 'Sun', x: 100, y: 100, w: 200, h: 120, fill: { type: 'solid', color: '#ff8800' } }));
      after.slides[0].hidden = true;
      const basicLines = diffDocs(before, after, 'basic');
      assert(basicLines.some((l) => /AddShape\(msoShapeOval, 75, 75, 150, 90\)/.test(l)), basicLines.join('\n'));
      const replay = await basic(`Sub Main()\n${basicLines.join('\n')}\nEnd Sub`, 'Main', { doc: JSON.parse(JSON.stringify(before)) });
      const s = replay.doc.slides[0];
      eq(plainText(s.elements[0].text), 'Recorded title', 'title replayed');
      eq(s.elements.find((e) => e.name === 'Sun')?.fill.color, '#ff8800', 'shape replayed');
      eq(s.hidden, true, 'hidden replayed');
      const jsLines = diffDocs(before, after, 'js');
      const r = await runMacro({ doc: JSON.parse(JSON.stringify(before)), modules: [{ name: 'J', lang: 'js', source: `async function Rec() {\n${jsLines.join('\n')}\n}` }], entry: 'Rec', host: {} });
      eq(r.doc.slides[0].elements.find((e) => e.name === 'Sun')?.w, 200, 'JavaScript replay');
      const moved = JSON.parse(JSON.stringify(after));
      moved.slides[0].elements.at(-1).x = 400;
      eq(diffDocs(after, moved, 'basic'), ['ActivePresentation.Slides(1).Shapes("Sun").Left = 300'], 'a move');
      const animated = JSON.parse(JSON.stringify(after));
      animated.slides[0].animations.push({ id: 'a1', target: 'x', kind: 'entrance', effect: 'fade' });
      eq(diffDocs(after, animated, 'basic'), null, 'not expressible → RunCommand / note');
    },
  },
  {
    name: '[F:MAC-014] doc.macros: normalisation, code pages (cp949 / 1252 round trip), Attribute lines, macro-free copies',
    run: async () => {
      const ko = 'MsgBox "안녕하세요"';
      const bytes = encodeCodepage(ko, 949);
      eq(decodeCodepage(bytes, 949), ko, 'cp949');
      eq(decodeCodepage(encodeCodepage('café', 1252), 1252), 'café', 'cp1252');
      const raw = Buffer.from(encodeCodepage('Attribute VB_Name = "Module1"\r\nSub Hi()\r\n    MsgBox "한글"\r\nEnd Sub\r\n', 949)).toString('base64');
      const d = { macros: { codepage: 949, modules: [{ name: 'Module1', lang: 'basic', kind: 'standard', source: '?', raw, codepage: 949 }] } };
      normalizeMacrosDoc(d);
      eq(d.macros.modules[0].attrs, ['Attribute VB_Name = "Module1"'], 'attributes split off');
      assert(d.macros.modules[0].source.startsWith('Sub Hi()\n    MsgBox "한글"'), d.macros.modules[0].source);
      eq(fullModuleText({ name: 'Module1', source: 'Sub A()\nEnd Sub\n' }), 'Attribute VB_Name = "Module1"\r\nSub A()\r\nEnd Sub\r\n', 'full text');
      eq(splitAttributes('Attribute VB_Name = "X"\nSub A()').attrs.length, 1, 'split');
      const doc = { title: 'x', macros: d.macros };
      assert(!('macros' in macrosForFormat(doc, 'pptx')), 'pptx drops macros');
      assert(macrosForFormat(doc, 'pptm').macros.modules[0].encoded, 'pptm carries the encoded text');
      eq(removeProcedure('Sub A()\nEnd Sub\n\nSub B()\n  x\nEnd Sub\n', 'basic', 'A').trim(), 'Sub B()\n  x\nEnd Sub', 'delete a Sub');
      eq(removeProcedure('async function A() {\n  if (x) { y(); }\n}\nfunction B() {}\n', 'js', 'A').trim(), 'function B() {}', 'delete a function');
      const nd = normalizeDoc({ ...deck(), macros: { modules: [{ name: 'M', lang: 'js', source: 'function Go() {}\nfunction need(a) {}' }, { name: 'V', lang: 'basic', source: 'Sub Hello()\nEnd Sub\nPrivate Sub Hidden()\nEnd Sub' }] } });
      eq(macroNames(nd), ['M.Go', 'V.Hello'], 'runnable macro names');
      eq((await listMacros(nd.macros.modules)).length, 3, 'listMacros (private excluded)');
    },
  },
  {
    name: '[F:MAC-012] .pptm round trip through the wasm core keeps BASIC (from vbaProject.bin) and JavaScript (stash) macros',
    run: async () => {
      const core = await loadCore(fs.readFileSync(path.join(root, 'src/wasm/myspeech_core.wasm')));
      const doc = deck();
      doc.macros = { modules: [{ name: 'Module1', lang: 'basic', kind: 'standard', source: 'Sub Hi()\n    MsgBox "Hi"\nEnd Sub\n' }, { name: 'Js', lang: 'js', kind: 'standard', source: 'function Go() {}\n' }], vbaProject: null, projectName: 'VBAProject', codepage: 1252 };
      const exp = macrosForFormat(doc, 'pptm');
      const bytes = core.exportAs(encodeBundle({ json: JSON.stringify(exp), media: [] }), { format: 'pptm' });
      const b = decodeBundle(core.open(bytes, {}));
      const back = normalizeDoc(JSON.parse(b.json));
      eq(back.macros.modules.map((m) => [m.name, m.lang]), [['Module1', 'basic'], ['Js', 'js']], 'modules');
      assert(back.macros.modules[0].source.includes('MsgBox "Hi"'), back.macros.modules[0].source);
      assert(b.media.some((m) => m.id === 'vbaProject' && m.mime === 'application/vnd.ms-office.vbaProject'), 'the bin is a media part');
      const plain = core.exportAs(encodeBundle({ json: JSON.stringify(macrosForFormat(back, 'pptx')), media: b.media }), { format: 'pptx' });
      assert(!JSON.parse(decodeBundle(core.open(plain, {})).json).macros, 'pptx has no macros');
      // a project saved by another presentation program (core/tests/fixtures/macros): standard project decompression
      const fx = path.join(root, 'core/tests/fixtures/macros/sample-macros.pptm');
      if (fs.existsSync(fx)) {
        const pp = normalizeDoc(JSON.parse(decodeBundle(core.open(new Uint8Array(fs.readFileSync(fx)), {})).json));
        const all = pp.macros.modules.map((m) => m.source).join('\n');
        assert(/Sub MakeTitle\(\)/.test(all) && /Function Hello\(\)/.test(all), all);
        assert(pp.macros.modules.every((m) => m.attrs?.some((a) => /VB_Name/.test(a))), 'Attribute lines split off');
        const r = await runMacro({ doc: pp, modules: pp.macros.modules, entry: 'Tools.Hello', host: {} });
        eq(r.value, 'generated by MySpeechMaster', 'the module saved by another program runs in the BASIC interpreter');
      }
    },
  },
];

// ── class modules, properties, Types, GoSub, Mid / LSet / RSet ──
async function basicMods(mods, entry, doc = deck()) {
  const out = [];
  const r = await runMacro({ doc, modules: mods.map((m) => ({ lang: 'basic', kind: 'standard', ...m })), entry, host: { print: (t) => out.push(t), msgBox: async () => 1 } });
  return { out, doc: r.doc, value: r.value };
}
const PERSON = `Option Explicit
Private mName As String
Private mAge As Integer
Public Tag As String

Private Sub Class_Initialize()
    mName = "(none)"
    Debug.Print "init"
End Sub

Private Sub Class_Terminate()
    Debug.Print "bye " & mName
End Sub

Public Property Get Name() As String
    Name = mName
End Property

Public Property Let Name(ByVal v As String)
    If Len(v) = 0 Then Err.Raise 5, "Person", "empty name"
    mName = v
End Property

Public Property Get Age() As Integer
    Age = mAge
End Property

Public Property Let Age(ByVal v As Integer)
    mAge = v
End Property

Public Function Greet(Optional ByVal other As String = "you") As String
    Greet = "Hi " & other & ", I am " & Me.Name & " (" & Describe() & ")"
End Function

Private Function Describe() As String
    Describe = IIf(mAge >= 18, "adult", "minor")
End Function

Public Sub Birthday()
    Me.Age = Me.Age + 1
End Sub`;
const SLIDESTATS = `Private mCount As Long
Private mWords As Long

Public Sub Scan(pres As Object)
    Dim s As Object, sh As Object
    For Each s In pres.Slides
        mCount = mCount + 1
        For Each sh In s.Shapes
            If sh.HasTextFrame Then mWords = mWords + UBound(Split(Trim(sh.TextFrame.TextRange.Text & " x"), " "))
        Next
    Next
End Sub

Public Property Get Count() As Long
    Count = mCount
End Property

Public Property Get Report() As String
    Report = mCount & " slides, " & mWords & " words"
End Property`;

tests.push(
  {
    name: '[F:MAC-017] class modules: New, Class_Initialize / Terminate, Property Get / Let, Me, private members, collections of objects',
    run: async () => {
      const r = await basicMods([{ name: 'Person', kind: 'class', source: PERSON }, { name: 'Module1', source: `Sub Main()
    Dim p As Person, q As New Person, people As New Collection, x
    Set p = New Person
    p.Name = "Kim": p.Age = 17
    p.Birthday
    Debug.Print p.Greet("Lee"); "|"; p.Age; "|"; TypeName(p); "|"; (TypeOf p Is Person)
    q.Name = "Park"
    q.Tag = "t1"
    people.Add p: people.Add q
    For Each x In people
        Debug.Print x.Name & ":" & x.Tag
    Next
    On Error Resume Next
    p.Name = ""
    Debug.Print "err "; Err.Number; Err.Description
    On Error GoTo 0
    Set p = Nothing
    Debug.Print "end"
End Sub` }], 'Main');
      // Dim … As New creates the object on first use; Set p = Nothing keeps it while the collection holds it
      eq(r.out, ['init', 'Hi Lee, I am Kim (adult)| 18 |Person|True', 'init', 'Kim:', 'Park:t1', 'err  5 empty name', 'end', 'bye Park', 'bye Kim'], 'class run');
      const r2 = await basicMods([{ name: 'Person', kind: 'class', source: PERSON }, { name: 'Module1', source: 'Sub Main()\n  Dim p As Person\n  Set p = New Person\n  p.Name = "Solo"\n  Set p = Nothing\n  Debug.Print "after"\nEnd Sub' }], 'Main');
      eq(r2.out, ['init', 'bye Solo', 'after'], 'the last reference released → Class_Terminate');
      await expectError(() => basicMods([{ name: 'Person', kind: 'class', source: PERSON }, { name: 'Module1', source: 'Sub Main()\n  Dim p As New Person\n  Debug.Print p.Describe()\nEnd Sub' }], 'Main'), /doesn't support|Describe/, 3);
      await expectError(() => basicMods([{ name: 'Module1', source: 'Sub Main()\n  Debug.Print Me.Name\nEnd Sub' }], 'Main'), /Me keyword/, 2);
    },
  },
  {
    name: '[F:MAC-017] a class that walks the presentation (typical "stats" macro) and Property Get / Let in a standard module',
    run: async () => {
      const doc = deck();
      doc.slides[0].elements[0].text.paragraphs[0].runs[0].text = 'one two three';
      const r = await basicMods([{ name: 'SlideStats', kind: 'class', source: SLIDESTATS }, { name: 'Module1', source: `Private mLimit As Integer
Property Get Limit() As Integer
    Limit = mLimit
End Property
Property Let Limit(v As Integer)
    mLimit = v * 2
End Property
Sub Main()
    Dim st As SlideStats
    Set st = New SlideStats
    st.Scan ActivePresentation
    Limit = 5
    Debug.Print st.Report; "|"; st.Count; "|"; Limit
End Sub` }], 'Main', doc);
      eq(r.out, ['1 slides, 3 words| 1 | 10 '], 'stats + module properties');
    },
  },
  {
    name: '[F:MAC-018] user-defined Types: fields, nested Types, arrays of Types, ReDim Preserve, value copies, ByVal',
    run: async () => {
      const r = await basicMods([{ name: 'Module1', source: `Type Point
    X As Double
    Y As Double
End Type
Type Box
    Name As String
    Corner(1) As Point
    Tags() As String
End Type
Sub Shift(ByVal p As Point)
    p.X = 999
End Sub
Function Area(b As Box) As Double
    Area = (b.Corner(1).X - b.Corner(0).X) * (b.Corner(1).Y - b.Corner(0).Y)
End Function
Sub Main()
    Dim boxes() As Box, b As Box, c As Box, i As Integer
    ReDim boxes(1)
    b.Name = "first"
    b.Corner(1).X = 4: b.Corner(1).Y = 3
    ReDim b.Tags(1)
    b.Tags(0) = "a"
    boxes(0) = b
    c = b
    c.Name = "copy"
    c.Corner(1).X = 10
    Shift c.Corner(0)
    boxes(1) = c
    ReDim Preserve boxes(2)
    boxes(2).Name = "third"
    For i = 0 To UBound(boxes)
        Debug.Print boxes(i).Name; "="; Area(boxes(i))
    Next
    Debug.Print b.Name; b.Corner(1).X; c.Corner(0).X; TypeName(b); b.Tags(0)
End Sub` }], 'Main');
      eq(r.out, ['first= 12 ', 'copy= 30 ', 'third= 0 ', 'first 4  0 Boxa'], 'types');
    },
  },
  {
    name: '[F:MAC-018] GoSub / Return, the Mid statement, LSet / RSet',
    run: async () => {
      const r = await basicMods([{ name: 'Module1', source: `Sub Main()
    Dim s As String, n As Integer, pad As String
    n = 1
    GoSub Twice
    GoSub Twice
    Debug.Print "n="; n
    s = "Hello World"
    Mid(s, 7, 5) = "There"
    Mid(s, 1) = "J"
    Debug.Print s
    pad = "12345"
    LSet pad = "ab"
    Debug.Print "[" & pad & "]";
    RSet pad = "cd"
    Debug.Print "[" & pad & "]";
    LSet pad = "abcdefgh"
    Debug.Print "[" & pad & "]"
    Exit Sub
Twice:
    n = n * 2
    Return
End Sub` }], 'Main');
      eq(r.out, ['n= 4 ', 'Jello There', '[ab   ]', '[   cd]', '[abcde]'], 'statements');
      await expectError(() => basicMods([{ name: 'Module1', source: 'Sub Main()\n  Return\nEnd Sub' }], 'Main'), /Return without GoSub/, 2);
    },
  },
);

tests.push({
  name: '[F:MAC-019] JavaScript debugging: Locals and the Immediate window see the paused function, Step Over / Step Out follow the call depth',
  run: async () => {
    const src = 'async function A() {\n  let a = 1;\n  await B(a);\n  a++;\n  Debug.Print("a", a);\n}\nasync function B(x) {\n  let y = x * 2;\n  Debug.Print("y", y);\n}\n';
    const out = [], seen = [];
    const steps = ['over', 'continue', 'out', 'continue'];
    const dbg = { breakpoints: new Set(['J:3']), mode: 'run', pause: async (i) => {
      seen.push([i.line, i.locals.map((l) => `${l.name}=${l.value}`).join(',')]);
      if (seen.length === 1) await dbg.evalImmediate('? a * 10');
      if (seen.length === 2) dbg.breakpoints = new Set(['J:8']);
      return steps.shift() || 'continue';
    } };
    await runMacro({ doc: deck(), modules: [{ name: 'J', lang: 'js', source: src }], entry: 'A', host: { print: (t) => out.push(t) }, debug: dbg });
    eq(seen.map((x) => x[0]), [3, 4], 'Step Over runs B without stopping in it');
    eq(seen[0][1], 'a=1', 'locals at line 3');
    eq(out.slice(0, 2), ['10', 'y 2'], 'Immediate window read the local a');
    // Step Out from inside B returns to A
    const seen2 = [];
    const dbg2 = { breakpoints: new Set(['J:8']), mode: 'run', pause: async (i) => { seen2.push([i.line, i.locals.map((l) => l.name).join(',')]); return seen2.length === 1 ? 'out' : 'continue'; } };
    await runMacro({ doc: deck(), modules: [{ name: 'J', lang: 'js', source: src }], entry: 'A', host: { print: () => {} }, debug: dbg2 });
    eq(seen2, [[8, 'x'], [4, 'a']], 'Step Out lands on the caller\'s next line');
  },
});

// ── the in-page fallback stops every loop form at the time limit ──
tests.push({
  name: '[F:MAC-008] in-page fallback: the time limit stops every BASIC loop form (empty bodies, GoTo, On Error Resume Next)',
  run: async () => {
    const { deadlineTick } = await import('../../src/js/macros/macroRuntime.js');
    const forms = {
      'Do: Loop': 'Do\nLoop',
      'Do While True': 'Do While True\nLoop',
      'Do Until False': 'Do Until False\nLoop',
      'Do … Loop While': 'Do\nLoop While 1 = 1',
      'While 1 / Wend': 'While 1\nWend',
      'For with no body': 'Dim i As Double\nFor i = 1 To 1E+300\nNext',
      'For Step 0': 'Dim i\nFor i = 1 To 2 Step 0\nNext',
      'For Each in a loop': 'Dim a, v\na = Array(1, 2)\nDo\n  For Each v In a\n  Next\nLoop',
      'GoTo loop': 'Again:\nGoTo Again',
      'On Error Resume Next': 'On Error Resume Next\nDo\n  x = 1 / 0\nLoop',
      'nested empty loops': 'Do\n  Do While 1\n  Loop\nLoop',
    };
    for (const [name, body] of Object.entries(forms)) {
      const t0 = Date.now();
      const tick = deadlineTick(() => Date.now() - t0, () => 300);
      let e = null;
      try { await runMacro({ doc: deck(), modules: [{ name: 'M', lang: 'basic', kind: 'standard', source: `Sub Spin()\n${body}\nEnd Sub` }], entry: 'Spin', host: {}, tick }); } catch (x) { e = x; }
      assert(e && e.kind === 'timeout', `${name}: ${e ? e.message : 'not stopped'}`);
      assert(Date.now() - t0 < 5000, `${name}: stopped late (${Date.now() - t0} ms)`);
    }
  },
});
tests.push({
  name: '[F:MAC-008] in-page fallback: the time limit stops every JavaScript loop form (while, for(;;), do…while, for…of, inside try/catch)',
  run: async () => {
    const { deadlineTick } = await import('../../src/js/macros/macroRuntime.js');
    const forms = {
      'while (true) {}': 'while (true) {}',
      'while (1);': 'while (1);',
      'for (;;);': 'for (;;);',
      'for (let i = 0; ; i++) {}': 'for (let i = 0; ; i++) {}',
      'for with a condition': 'for (let i = 0; i >= 0; i++) {}',
      'do {} while (true)': 'do {} while (true);',
      'for…of an endless generator': 'function* g() { let i = 0; while (true) yield i++; }\n  for (const v of g()) {}',
      'for…in in a loop': 'const o = { a: 1 };\n  while (true) { for (const k in o) {} }',
      'loop inside try/catch': 'while (true) { try { JSON.parse("x"); } catch {} }',
      'sync helper function': 'spin();\n  function spin() { for (;;) {} }',
    };
    for (const [name, body] of Object.entries(forms)) {
      const t0 = Date.now();
      const tick = deadlineTick(() => Date.now() - t0, () => 300);
      let e = null;
      try { await runMacro({ doc: deck(), modules: [{ name: 'J', lang: 'js', source: `async function Spin() {\n  ${body}\n}\n` }], entry: 'Spin', host: {}, tick }); } catch (x) { e = x; }
      assert(e && e.kind === 'timeout', `${name}: ${e ? e.message : 'not stopped'}`);
      assert(Date.now() - t0 < 5000, `${name}: stopped late (${Date.now() - t0} ms)`);
    }
    // a normal loop still finishes and gives its result
    const out = [];
    await runMacro({ doc: deck(), modules: [{ name: 'J', lang: 'js', source: 'async function Sum() {\n  let s = 0;\n  for (let i = 1; i <= 100; i++) s += i;\n  let j = 0;\n  while (j < 3) j++;\n  for (const c of "ab") s += c.length;\n  Debug.Print(s, j);\n}\n' }], entry: 'Sum', host: { print: (t) => out.push(t) }, tick: deadlineTick(() => 0, () => 300) });
    eq(out, ['5052 3'], 'guards do not change results');
  },
});
