// The macro language of the data editor: the language itself (procedures, classes, types, arrays, error handling),
// the workbook objects (sheets, ranges, formats, names, comments), events, cell functions and the limits of a run.
// Each case runs a small module against a workbook of plain cells and checks the cells and what Debug.Print wrote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runMacro, eventHandler, procedureCount, userFunctions, parseProgram, MacroError, macroNames } from '../../src/domain/data/macro.js';
import { cellKey } from '../../src/domain/data/sheet.js';

/** Sheet1 (a small table) and Data, a log of what the run showed, and the answers of MsgBox / InputBox. */
function bookOf({ answers = {}, input = '7' } = {}) {
  const log = [];
  const env = {
    pages: [{ name: 'Sheet1', cells: [['name', 'qty', 'price'], ['b', 2, 10], ['a', 5, 3], ['c', 1, 7]], sheet: null }, { name: 'Data', cells: [['a'], [1], [2], [3]], sheet: null }],
    active: 0,
    ui: { message: (text, buttons) => { log.push(`msg:${text}`); return answers[buttons] ?? 1; }, input: () => input, command: (id) => log.push(`cmd:${id}`), log: (text) => log.push(text) },
  };
  return { env, log, sheet: (i = 0) => env.pages[i], cell: (r, c, i = 0) => env.pages[i].cells[r]?.[c] ?? null };
}
const run = (src, name = 'M', opts = {}, runOpts = {}) => { const b = bookOf(opts); runMacro(src, name, b.env, runOpts); return b; };

test('Macro language: variables, loops, conditions, Select Case, strings and numbers', () => {
  const b = run(`Sub M()
  Dim i As Long, s As String, x
  For i = 10 To 1 Step -3
    s = s & i & ","
  Next i
  Debug.Print s
  x = 0
  Do
    x = x + 1
  Loop Until x >= 10
  While x > 5
    x = x - 2
  Wend
  Debug.Print x
  Select Case 5
    Case 1 To 3: Debug.Print "low"
    Case Is > 4: Debug.Print "high"
  End Select
  If x = 1 Then Debug.Print "one" Else Debug.Print "not one"
  Debug.Print Left("hello", 2) & Mid("hello", 2, 3) & UCase("x") & InStr("abc", "c") & Len("four") & Replace("a-b", "-", "+")
  Debug.Print 7 \\ 2, 7 Mod 3, 2 ^ 10, &HFF, "x" Like "[a-z]", "abc" Like "a*"
  Debug.Print Format(1234.5, "#,##0.00"), Format(0.25, "0%"), Round(2.5), CInt("12") + 1, Val("3.5kg")
  Debug.Print Join(Split("a,b,c", ","), "-"), StrReverse("abc"), Trim("  t  "), Space(2) & "|"
End Sub`);
  assert.deepEqual(b.log, ['10,7,4,1,', '4', 'high', 'not one', 'heellX34a+b', '3 1 1024 255 True True', '1,234.50 25% 2 13 3.5', 'a-b-c cba t   |']);
});

test('Macro language: arrays, Collection, Dictionary, With and For Each', () => {
  const b = run(`Sub M()
  Dim a() As Integer, d As Object, c As New Collection, k, t
  ReDim a(1 To 3)
  a(1) = 5: a(3) = 7
  ReDim Preserve a(1 To 4)
  a(4) = 9
  Debug.Print LBound(a), UBound(a), a(1) + a(3) + a(4)
  Dim m(2, 1)
  m(2, 1) = "z"
  Debug.Print UBound(m, 1), UBound(m, 2), m(2, 1)
  Set d = CreateObject("Scripting.Dictionary")
  d("x") = 1: d.Add "y", 2
  For Each k In d.Keys
    t = t & k & d(k)
  Next
  Debug.Print t, d.Count, d.Exists("y"), d.Exists("q")
  c.Add "p": c.Add "q", "key"
  Debug.Print c.Count, c(1), c("key")
  For Each k In Array(1, 2, 3)
    t = t & k
  Next
  Debug.Print t
  With Range("A6")
    .Value = "w"
    .Font.Bold = True
  End With
End Sub`);
  assert.deepEqual(b.log, ['1 4 21', '2 1 z', 'x1y2 2 True False', '2 p q', 'x1y2123']);
  assert.equal(b.cell(5, 0), 'w');
  assert.equal(b.sheet().sheet.formats[cellKey(5, 0)].b, true);
});

test('Macro language: procedures with ByRef, Optional, ParamArray, Static, constants, Enum and Type', () => {
  const b = run(`Option Explicit
Private Type Pt
  X As Double
  Y As Double
End Type
Enum Colors
  Red = 1
  Blue
End Enum
Const TWO_PI = 6.28
Dim counter As Long
Sub Inc(ByRef n As Long, Optional ByVal stp As Long = 1)
  n = n + stp
End Sub
Function SumAll(ParamArray xs())
  Dim v, t
  For Each v In xs
    t = t + v
  Next
  SumAll = t
End Function
Function Calls()
  Static k
  k = k + 1
  Calls = k
End Function
Sub M()
  Dim n As Long, p As Pt
  n = 1
  Inc n
  Inc n, 5
  p.X = 2: p.Y = 3
  Call Calls: Call Calls
  Debug.Print n, p.X * p.Y, Blue, TWO_PI, SumAll(1, 2, 3), Calls()
End Sub`);
  assert.deepEqual(b.log, ['7 6 2 6.28 6 3']);
  assert.throws(() => run('Option Explicit\nSub M()\n  y = 1\nEnd Sub'), (e) => e instanceof MacroError && /notDefined/.test(e.message));
});

test('Macro language: classes with properties, Me, events and initialization', () => {
  const b = run(`Class Account
  Private bal As Double
  Public Owner As String
  Event Changed(amount)
  Private Sub Class_Initialize()
    bal = 100
  End Sub
  Property Get Balance() As Double
    Balance = bal
  End Property
  Property Let Balance(v As Double)
    bal = v
    RaiseEvent Changed(v)
  End Property
  Function Deposit(n)
    bal = bal + n
    Deposit = Me.Balance
  End Function
End Class
Class Watcher
  Public WithEvents Acc As Account
  Public Seen
  Private Sub Acc_Changed(amount)
    Seen = Seen & "[" & amount & "]"
  End Sub
End Class
Sub M()
  Dim a As New Account, w As New Watcher
  Set w.Acc = a
  a.Owner = "kim"
  Debug.Print a.Deposit(50), a.Owner, TypeName(a), TypeOf a Is Account
  a.Balance = 7
  Debug.Print a.Balance, w.Seen
End Sub`);
  assert.deepEqual(b.log, ['150 kim Account True', '7 [7]']);
});

test('Macro language: On Error, Err.Raise, Resume and End', () => {
  const b = run(`Sub M()
  On Error Resume Next
  Dim x: x = 1 / 0
  Debug.Print Err.Number, Err.Description
  Err.Clear
  On Error GoTo bad
  Err.Raise 1004, , "boom"
  Debug.Print "after"
  Exit Sub
bad:
  Debug.Print Err.Number & ":" & Err.Description
  Resume Next
End Sub
Sub Stopper()
  Debug.Print "a"
  End
  Debug.Print "b"
End Sub`);
  assert.deepEqual(b.log, ['11 Division by zero', '1004:boom', 'after']);
  const s = run(`Sub Stopper()\n  Debug.Print "a"\n  End\n  Debug.Print "b"\nEnd Sub`, 'Stopper');
  assert.deepEqual(s.log, ['a']);
  assert.throws(() => run('Sub M()\n  Dim y\n  y = 1 / 0\nEnd Sub'), (e) => e instanceof MacroError && e.number === 11 && e.line === 3);
  assert.throws(() => parseProgram('Sub X()\n  If 1 Then\nEnd Sub'), (e) => e instanceof MacroError && e.line === 2);
  assert.throws(() => run('Sub M()\n  Do While True\n  Loop\nEnd Sub', 'M', {}, { maxSteps: 1000 }), (e) => e.message === 'tooLong');
});

test('Workbook: ranges, values, formulas, R1C1, names and worksheet functions', () => {
  const b = run(`Sub M()
  Range("D2").Formula = "=B2*C2"
  Range("D3").FormulaR1C1 = "=RC[-2]*RC[-1]"
  Debug.Print Range("D2").Value, Range("D3").Formula, Range("D3").Value, Range("D2").HasFormula
  ActiveWorkbook.Names.Add Name:="Qty", RefersTo:="=Sheet1!$B$2:$B$4"
  Range("E2").Formula = "=SUM(Qty)"
  Debug.Print Range("E2").Value, WorksheetFunction.Sum(Range("B2:B4")), Application.Max(Range("B2:B4"))
  Debug.Print WorksheetFunction.VLookup("c", Range("A2:C4"), 3, False), Evaluate("=1+2"), [B3]
  Debug.Print Range("A1").CurrentRegion.Address, Range("A1").End(xlDown).Row, ActiveSheet.UsedRange.Address
  Debug.Print Range("B2").Offset(1, 1).Value, Range("A2").Resize(2, 3).Address(False, False), Range("A2:C4").Rows.Count, Cells(3, 2).Value
  Dim arr
  arr = Range("A2:C3").Value
  Debug.Print UBound(arr, 1), UBound(arr, 2), arr(2, 1)
  Range("H2:I3").Value = arr
  Range("F2").Value = True
  Debug.Print TypeName(Range("F2").Value)
End Sub`);
  assert.deepEqual(b.log, ['20 =B3*C3 15 True', '8 8 5', '7 3 5', '$A$1:$E$4 4 $A$1:$E$4', '3 A2:C3 3 5', '2 3 a', 'Boolean']);
  assert.equal(b.sheet().sheet.formulas[cellKey(1, 3)], '=B2*C2');
  assert.deepEqual([b.cell(1, 7), b.cell(1, 8), b.cell(2, 7), b.cell(2, 8)], ['b', 2, 'a', 5]);
  assert.equal(b.cell(1, 5), 'TRUE', 'a Boolean goes into a cell as TRUE');
});

test('Workbook: sort, find, replace, copy, insert, delete, merge and formats', () => {
  const b = run(`Sub M()
  Range("A1:C4").Sort Key1:=Range("A1"), Order1:=xlAscending, Header:=xlYes
  Debug.Print Range("A2").Value & Range("A3").Value & Range("A4").Value
  Debug.Print Range("A:A").Find("c").Address
  Range("B2:B4").Replace "5", "50"
  Range("A2:C2").Copy Range("E2")
  Rows(2).Insert
  Debug.Print Range("A3").Value, Range("A2").Value = ""
  Range("A2").EntireRow.Delete
  Range("A6:B6").Merge
  Range("E5").Value = 3
  Range("E5").NumberFormat = "0.00%"
  Debug.Print Range("E5").Text
  Range("A2").Font.Color = vbRed
  Range("A2").HorizontalAlignment = xlCenter
  Range("B3").Interior.ColorIndex = 6
  Range("A2:C4").Borders.LineStyle = xlContinuous
  Columns("C").ColumnWidth = 20
  Rows(3).Hidden = True
  Range("B2").AddComment "hi"
  Debug.Print Range("B2").Comment.Text
  Range("A11").Value = #2024-01-31#
  Debug.Print Year(Range("A11").Value), TypeName(Range("A11").Value), Range("A11").Text
End Sub`);
  assert.deepEqual(b.log, ['abc', '$A$4', 'a True', '300.00%', 'hi', '2024 Date 2024-01-31']);
  const sh = b.sheet().sheet;
  assert.equal(b.cell(1, 1), 50);
  assert.deepEqual([b.cell(1, 4), b.cell(1, 5)], ['a', 50]);
  assert.deepEqual(sh.merges, [{ r0: 5, c0: 0, r1: 5, c1: 1 }]);
  assert.equal(sh.formats[cellKey(1, 0)].color, '#ff0000');
  assert.equal(sh.formats[cellKey(1, 0)].align, 'center');
  assert.equal(sh.formats[cellKey(2, 1)].fill, '#ffff00');
  assert.equal(sh.formats[cellKey(3, 2)].bd, 'tblr');
  assert.ok(sh.widths[2] > 100);
  assert.equal(sh.hiddenRows[2], true);
  assert.equal(sh.notes[cellKey(1, 1)], 'hi');
  assert.equal(sh.formats[cellKey(10, 0)].fmt, 'custom');
});

test('Workbook: sheets are added, renamed, moved, hidden, coloured, deleted and read across', () => {
  const b = run(`Sub M()
  Dim ws As Worksheet
  Set ws = Worksheets.Add(After:=Sheets(Sheets.Count))
  ws.Name = "Report"
  ws.Range("A1").Value = "Total"
  ws.Range("A2").Formula = "=SUM(Sheet1!B2:B4)"
  Sheets("Data").Range("B2").Value = Sheets("Data").Range("A2").Value + 10
  Sheets("Data").Visible = False
  Sheets("Sheet1").Tab.Color = RGB(0, 128, 255)
  Sheets("Report").Move Before:=Sheets(1)
  Debug.Print Sheets.Count, Sheets(1).Name, ws.Range("A2").Value, ActiveSheet.Name
  Dim s, names
  For Each s In Worksheets
    names = names & s.Name & ";"
  Next
  Debug.Print names
  Sheets("Sheet1").Activate
End Sub`);
  assert.deepEqual(b.log, ['3 Report 8 Report', 'Report;Sheet1;Data;']);
  assert.deepEqual(b.env.pages.map((p) => p.name), ['Report', 'Sheet1', 'Data']);
  assert.deepEqual(b.env.pages.map((p) => p.from ?? null), [null, null, null], 'a run does not number the pages (the window does)');
  assert.equal(b.env.active, 1);
  assert.ok(b.env.structure);
  assert.equal(b.env.pages[2].hidden, true);
  assert.equal(b.env.pages[1].color, '#0080ff');
  assert.equal(b.env.pages[2].cells[1][1], 11);
  const del = run('Sub M()\n  Application.DisplayAlerts = False\n  Sheets("Data").Delete\nEnd Sub');
  assert.deepEqual(del.env.pages.map((p) => p.name), ['Sheet1']);
  assert.throws(() => run('Sub M()\n  Sheets("Sheet1").Delete\n  Sheets("Data").Delete\nEnd Sub'), (e) => /lastSheet/.test(e.message));
  assert.throws(() => run('Sub M()\n  Sheets("Nope").Range("A1").Value = 1\nEnd Sub'), (e) => /noSheet/.test(e.message) && e.number === 9);
});

test('Workbook: protection, MsgBox, InputBox, RunCommand, selection and the status bar', () => {
  const b = run(`Sub M()
  If MsgBox("go?", vbYesNo) = vbYes Then Range("A6").Value = "yes"
  Range("B6").Value = InputBox("n") * 2
  RunCommand "bold"
  Range("C2:C3").Select
  Debug.Print Selection.Address, ActiveCell.Address
  ActiveWorkbook.Protect
  Debug.Print ActiveWorkbook.ProtectStructure
End Sub`, 'M', { answers: { 4: 6 } });
  assert.deepEqual(b.log, ['msg:go?', 'cmd:bold', '$C$2:$C$3 $C$2', 'True']);
  assert.equal(b.cell(5, 0), 'yes');
  assert.equal(b.cell(5, 1), 14);
  assert.deepEqual(b.env.selection.box, { r0: 1, c0: 2, r1: 2, c1: 2 });
  assert.equal(b.env.protectStructure, true);
  assert.throws(() => run('Sub M()\n  ActiveWorkbook.Protect\n  Worksheets.Add\nEnd Sub'), (e) => /protected/.test(e.message));
  const locked = bookOf();
  locked.env.pages[0].sheet = { protect: { on: true }, formats: { [cellKey(1, 1)]: { unlocked: true } } };
  runMacro('Sub M()\n  Range("B2").Value = 9\nEnd Sub', 'M', locked.env);
  assert.equal(locked.cell(1, 1), 9, 'an unlocked cell of a protected sheet takes a value');
  assert.throws(() => runMacro('Sub M()\n  Range("A2").Value = 9\nEnd Sub', 'M', locked.env), (e) => /protected/.test(e.message));
});

test('Events: handlers by sheet, Target as a range, ByRef Cancel and EnableEvents', () => {
  const src = `Sub Workbook_Open()
  Range("A6").Value = "opened"
End Sub
Sub Workbook_BeforeSave(ByVal SaveAsUI As Boolean, Cancel As Boolean)
  Cancel = Range("A2").Value = "b"
End Sub
Sub Workbook_SheetChange(ByVal Sh As Object, ByVal Target As Range)
  Sh.Range("H1").Value = Sh.Name & " " & Target.Address
End Sub
Sheet "Sheet1"
  Private Sub Worksheet_Change(ByVal Target As Range)
    Application.EnableEvents = False
    Target.Offset(0, 1).Value = "changed " & Target.Address(False, False)
  End Sub
End Sheet`;
  assert.deepEqual(eventHandler(src, 'Worksheet_Change', 'Sheet1'), { name: 'Worksheet_Change', sheet: 'Sheet1' });
  assert.equal(eventHandler(src, 'Worksheet_Change', 'Data'), null);
  assert.deepEqual(eventHandler(src, 'Workbook_Open'), { name: 'Workbook_Open', sheet: null });
  assert.equal(procedureCount(src), 4);
  assert.deepEqual(macroNames(src), ['Workbook_Open'], 'event procedures with parameters are not offered in the Macros list');
  const b = bookOf();
  runMacro(src, 'Worksheet_Change', b.env, { sheet: 'Sheet1', args: [{ range: { sheet: 'Sheet1', box: { r0: 2, c0: 0, r1: 2, c1: 0 } } }] });
  assert.equal(b.cell(2, 1), 'changed A3');
  assert.equal(b.env.enableEvents, false, 'EnableEvents = False stays for the window');
  runMacro(src, 'Workbook_SheetChange', b.env, { args: [{ worksheet: 'Data' }, { range: { sheet: 'Data', box: { r0: 1, c0: 0, r1: 1, c1: 0 } } }] });
  assert.equal(b.cell(0, 7, 1), 'Data $A$2');
  const cancel = { value: false };
  runMacro(src, 'Workbook_BeforeSave', b.env, { args: [false, { ref: cancel }] });
  assert.equal(cancel.value, true);
});

test('Cell functions: the module\'s Functions read the workbook and change nothing', () => {
  const src = `Function Hyp(a, b)
  Hyp = Sqr(a ^ 2 + b ^ 2)
End Function
Function FromData()
  FromData = Sheets("Data").Range("A3").Value * 10
End Function
Function Tag(x)
  Tag = IIf(x, "on", "off")
End Function
Function Sneaky()
  Range("A1").Value = "x"
End Function
Private Function Hidden()
End Function`;
  const b = bookOf();
  const fns = userFunctions(src, () => b.env);
  assert.deepEqual(Object.keys(fns).sort(), ['FROMDATA', 'HYP', 'SNEAKY', 'TAG']);
  assert.equal(fns.HYP([3, 4]), 5);
  assert.equal(fns.FROMDATA([]), 20);
  assert.equal(fns.TAG(['TRUE']), 'on');
  assert.throws(() => fns.SNEAKY([]), (e) => /readOnly/.test(e.message));
  assert.equal(b.cell(0, 0), 'name');
});

test('Macros are sandboxed: no files, programs or network', () => {
  for (const code of ['Shell "cmd.exe"', 'Kill "C:\\\\x.txt"', 'Set o = CreateObject("WScript.Shell")', 'Open "x.txt" For Output As #1']) {
    assert.throws(() => run(`Sub M()\n  ${code}\nEnd Sub`), MacroError, code);
  }
});

test('The file takes what a macro left: sheets in their new order, new ones, renamed, hidden, one undo step', async () => {
  const { ChartDoc } = await import('../../src/domain/chart/doc.js');
  const { createTable } = await import('../../src/domain/data/table.js');
  const doc = new ChartDoc({ table: createTable(['a', 'b'], [[1, 2]]) });
  doc.addPage({ name: 'Two', table: createTable(['x'], [[5]]) });
  doc.selectPage(0);
  const two = doc.pages[1];
  assert.ok(doc.setPages([
    { name: 'New', from: null, table: createTable(['n'], [[9]]), sheet: null },
    { name: 'Sheet1', from: 0, table: createTable(['a', 'b'], [[3, 4]]), sheet: null, color: '#ff0000' },
    { name: 'Second', from: 1, sheet: undefined, hidden: true },
  ], 1));
  assert.deepEqual(doc.sheetNames(), ['New', 'Sheet1', 'Second']);
  assert.equal(doc.activePage, 1);
  assert.deepEqual(doc.table.rows, [[3, 4]]);
  assert.equal(doc.pages[1].color, '#ff0000');
  assert.equal(doc.pages[2].hidden, true);
  assert.equal(doc.pages[2].table, two.table, 'a sheet the macro did not change keeps its table');
  assert.equal(doc.pages[0].chart.type, 'column');
  assert.ok(doc.canUndo());
  doc.undo();
  assert.deepEqual(doc.table.rows, [[1, 2]], 'undo gives the shown sheet back');
});

// ───────────────────────── macro-enabled workbooks (.xlsm)

test('xlsm: the macro project format compresses, and a project written is read back module by module', async () => {
  const { compress, decompress, writeVbaProject, readVbaProject, sourceToModules, modulesToSource, readCompound, writeCompound } = await import('../../src/domain/data/vba.js');
  // The format's own example, and text and noise of several chunks.
  const example = new TextEncoder().encode('#aaabcdefaaaaghijaaaaaklaaamnopqaaaaaaaaaaaarstuvwxyzaaa');
  assert.deepEqual([...decompress(compress(example))], [...example]);
  assert.equal(new TextDecoder().decode(decompress(Uint8Array.from([0x01, 0x2f, 0xb0, 0x00, 0x23, 0x61, 0x61, 0x61, 0x62, 0x63, 0x64, 0x65, 0x82, 0x66, 0x00, 0x70, 0x61, 0x67, 0x68, 0x69, 0x6a, 0x01, 0x38, 0x08, 0x61, 0x6b, 0x6c, 0x00, 0x30, 0x6d, 0x6e, 0x6f, 0x70, 0x06, 0x71, 0x02, 0x70, 0x04, 0x10, 0x72, 0x73, 0x74, 0x75, 0x76, 0x10, 0x77, 0x78, 0x79, 0x7a, 0x00, 0x3c]))), '#aaabcdefaaaaghijaaaaaklaaamnopqaaaaaaaaaaaarstuvwxyzaaa');
  const text = new TextEncoder().encode(Array.from({ length: 2000 }, (_, i) => `Line ${i}: x = ${i * 7}`).join('\r\n'));
  assert.deepEqual([...decompress(compress(text))], [...text]);
  assert.ok(compress(text).length < text.length / 2);
  let seed = 7;
  const noise = Uint8Array.from({ length: 9000 }, () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed & 0xff; });
  assert.deepEqual([...decompress(compress(noise))], [...noise]);
  // A compound file of storages and streams, small (mini stream) and large.
  const big = new Uint8Array(5000).map((_, i) => i & 0xff);
  const cfb = readCompound(writeCompound(new Map([['A/b', Uint8Array.of(1, 2, 3)], ['A/Big', big], ['C', new Uint8Array(0)]])));
  assert.deepEqual([...cfb.get('A/b')], [1, 2, 3]);
  assert.deepEqual([...cfb.get('A/Big')], [...big]);
  assert.equal(cfb.get('C').length, 0);
  // The module split: workbook events, sheet modules (by code name), the standard module and classes.
  const src = 'Option Explicit\nDim n\nSub Fill()\n    Range("A2").Value = "한글"\nEnd Sub\nSub Workbook_Open()\nEnd Sub\nClass Acc\n    Public X\nEnd Class\nSheet "Sales Data"\n    Private Sub Worksheet_Change(ByVal Target As Range)\n    End Sub\nEnd Sheet\n';
  const modules = sourceToModules(src, (name) => (name === 'Sales Data' ? 'Sheet1' : null));
  assert.deepEqual(modules.map((m) => [m.name, m.kind]), [['ThisWorkbook', 'document'], ['Sheet1', 'document'], ['Module1', 'module'], ['Acc', 'class']]);
  const project = readVbaProject(writeVbaProject(modules));
  assert.equal(project.codepage, 949, 'Korean text is kept in the Korean code page');
  assert.deepEqual(project.modules.map((m) => [m.name, m.kind]), [['ThisWorkbook', 'document'], ['Sheet1', 'document'], ['Module1', 'module'], ['Acc', 'class']]);
  assert.match(project.modules[2].code, /Range\("A2"\)\.Value = "한글"/);
  assert.ok(!/Attribute VB_/.test(project.modules.map((m) => m.code).join('\n')));
  const back = modulesToSource(project.modules, (code) => (code === 'Sheet1' ? 'Sales Data' : null));
  assert.equal(procedureCountOf(back), 3);
  assert.match(back, /^Option Explicit/);
  assert.match(back, /Sheet "Sales Data"\n {4}Private Sub Worksheet_Change/);
  assert.match(back, /Class Acc\n {4}Public X\nEnd Class/);
});
const procedureCountOf = (src) => (src.match(/^\s*(?:Private\s+|Public\s+)?Sub\s/gim) ?? []).length;

test('xlsm: saved with the macro project, sheet code names, structure protection and custom views; read back from either', async () => {
  const { toXlsxBook } = await import('../../src/domain/data/exporters.js');
  const { importData } = await import('../../src/domain/data/importers.js');
  const { readZip, writeZip } = await import('../../src/domain/data/zip.js');
  const { createTable } = await import('../../src/domain/data/table.js');
  const src = 'Sub Fill()\n    Range("A2").Value = 5\nEnd Sub\nSheet "Data"\n    Private Sub Worksheet_Change(ByVal Target As Range)\n    End Sub\nEnd Sheet\n';
  const bytes = await toXlsxBook([
    { name: 'Main', table: createTable(['a'], [[1]]), sheet: { views: [{ name: 'Wide', zoom: 1.5, gridlines: false, freeze: { rows: 1, cols: 0 }, hiddenRows: { 3: true } }] } },
    { name: 'Data', table: createTable(['b'], [[2]]), sheet: null },
  ], { book: { macros: src, protect: { structure: true } }, macros: true });
  const files = await readZip(bytes);
  const text = (name) => new TextDecoder().decode(files.get(name));
  assert.ok(files.has('xl/vbaProject.bin'));
  assert.match(text('[Content_Types].xml'), /sheet\.macroEnabled\.main\+xml/);
  assert.match(text('[Content_Types].xml'), /Extension="bin" ContentType="application\/vnd\.ms-office\.vbaProject"/);
  assert.match(text('xl/_rels/workbook.xml.rels'), /relationships\/vbaProject" Target="vbaProject\.bin"/);
  assert.match(text('xl/workbook.xml'), /<workbookPr codeName="ThisWorkbook"\/><workbookProtection lockStructure="1"\/>/);
  assert.match(text('xl/workbook.xml'), /<customWorkbookView name="Wide" guid="\{[0-9A-F-]{36}\}"/);
  assert.match(text('xl/worksheets/sheet2.xml'), /<sheetPr codeName="Sheet2"/);
  assert.match(text('xl/worksheets/sheet1.xml'), /<customSheetView guid="\{[0-9A-F-]{36}\}" scale="150" showGridLines="0" hiddenRows="1"/);
  // Read back with this program's own part: everything as it was.
  const own = await importData(bytes, 'book.xlsm', {});
  assert.equal(own.book.macros, src);
  assert.deepEqual(own.extras.views[0].hiddenRows, { 3: true });
  // Without it (another program saved the file): the macro project, protection and views of the file format.
  const bare = await writeZip([...files].filter(([n]) => !n.startsWith('customXml')).map(([name, data]) => ({ name, data })));
  const other = await importData(bare, 'book.xlsm', {});
  assert.match(other.book.macros, /Sub Fill\(\)/);
  assert.match(other.book.macros, /Sheet "Data"\n {4}Private Sub Worksheet_Change/);
  assert.deepEqual(other.book.protect, { structure: true });
  assert.deepEqual(other.extras.views, [{ name: 'Wide', zoom: 1.5, gridlines: false, freeze: { rows: 1, cols: 0 } }]);
  // A plain xlsx has no macro project.
  const plain = await readZip(await toXlsxBook([{ name: 'Main', table: createTable(['a'], [[1]]) }], { book: { macros: src } }));
  assert.ok(!plain.has('xl/vbaProject.bin'));
});

test('xlsm: a file a spreadsheet program saved (its own compiled macro project) opens with its macros, which run here', async () => {
  const { readFileSync } = await import('node:fs');
  const { importData } = await import('../../src/domain/data/importers.js');
  const bytes = new Uint8Array(readFileSync(new URL('./fixtures/macro-book-saved.xlsm', import.meta.url)));
  const out = await importData(bytes, 'macro-book-saved.xlsm', {});
  assert.deepEqual(out.sheets, ['Main', 'Data']);
  assert.deepEqual(out.book.protect, { structure: true });
  assert.equal(out.extras.views[0].name, 'Wide');
  assert.deepEqual(macroNames(out.book.macros), ['Workbook_Open', 'Fill']);
  assert.match(out.book.macros, /Class Acc/);
  const env = { pages: [{ name: 'Main', cells: [['a'], [1]], sheet: null }, { name: 'Data', cells: [['b']], sheet: null }], active: 0 };
  runMacro(out.book.macros, 'Fill', env);
  assert.equal(env.pages[0].cells[1][0], 5);
});
