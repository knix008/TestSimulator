//! Macros as they are written in the language's documentation and in everyday workbooks, run against a
//! workbook of the app.

use serde_json::{json, Value as Json};
use std::rc::Rc;
use vba::lang::compiler::{compile, Source};
use vba::project::ModuleKind;
use vba::run::value::Value;
use vba::run::vm::{Machine, Status};
use vbahost::sheet::{udf, SheetHost};

struct Bench {
    host: SheetHost,
    machine: Option<Machine>,
    answers: Vec<Json>,
    asked: Vec<Json>,
}

impl Bench {
    fn new() -> Bench {
        vba::run::set_lang("en");
        let mut host = SheetHost::new();
        host.modules = vec![("ThisWorkbook".into(), true), ("Sheet1".into(), false), ("Sheet2".into(), false)];
        host.sync();
        host.set_selection(&json!({ "sheet": 0, "ranges": [], "r": 0, "c": 0 }));
        Bench { host, machine: None, answers: vec![], asked: vec![] }
    }

    fn load(&mut self, modules: &[(&str, ModuleKind, &str)]) {
        let sources: Vec<Source> = modules.iter().map(|(n, k, s)| Source { name: n.to_string(), kind: *k, source: s.to_string() }).collect();
        let program = compile(&sources, 1252, &self.host);
        assert!(program.errors.is_empty(), "{:?}", program.errors);
        self.host.handlers = program.modules.iter().flat_map(|m| m.procs.iter()).filter_map(|p| p.name.split_once('_').map(|x| x.1.to_lowercase())).collect();
        self.machine = Some(Machine::new(Rc::new(program)));
    }

    fn go(&mut self, proc: &str) -> Result<Value, String> {
        let mut m = self.machine.take().expect("loaded");
        if let Err(f) = m.start(&mut self.host, proc, vec![]) {
            return Err(format!("{} {} (line {})", f.number, f.message, f.line));
        }
        let r = loop {
            match m.run(&mut self.host, 100_000) {
                Status::Done(v) => break Ok(v),
                Status::More => assert!(m.steps < 50_000_000, "endless"),
                Status::Ask(q) => {
                    self.asked.push(q);
                    let a = if self.answers.is_empty() { Json::Null } else { self.answers.remove(0) };
                    m.answer(&mut self.host, a);
                }
                Status::Paused { .. } => {}
                Status::Failed(f) => break Err(format!("{} {} (line {})", f.number, f.message, f.line)),
            }
        };
        self.host.end_run();
        self.machine = Some(m);
        r
    }

    fn run(&mut self, code: &str) {
        self.load(&[("Module1", ModuleKind::Module, code)]);
        self.go("Test").unwrap_or_else(|e| panic!("{e}\n{code}"));
    }
    fn fails(&mut self, code: &str) -> String {
        self.load(&[("Module1", ModuleKind::Module, code)]);
        self.go("Test").expect_err("an error")
    }
    fn at(&self, a1: &str) -> String {
        let (s, a) = a1.split_once('!').map_or((0, a1), |(s, a)| (self.host.wb.doc.sheet_index(s).expect("sheet"), a));
        let (r, c) = sheetcore::addr::parse_cell(a).expect("cell");
        self.host.wb.display(s, r, c)
    }
    fn input(&self, a1: &str) -> String {
        let (r, c) = sheetcore::addr::parse_cell(a1).expect("cell");
        self.host.wb.doc.sheets[0].get(r, c).map_or(String::new(), |x| x.input.clone())
    }
    fn output(&mut self, code: &str) -> String {
        self.run(code);
        self.machine.as_ref().map(|m| m.output.clone()).unwrap_or_default().replace("\r\n", "\n")
    }
}

fn sub(body: &str) -> String {
    format!("Sub Test()\n{body}\nEnd Sub")
}

const TABLE: &str = r#"
    Range("A1:C1").Value = Array("Region", "Item", "Amount")
    Range("A2:C2").Value = Array("West", "Pen", 30)
    Range("A3:C3").Value = Array("East", "Ink", 10)
    Range("A4:C4").Value = Array("West", "Ink", 25)
    Range("A5:C5").Value = Array("North", "Pen", 5)
    Range("A6:C6").Value = Array("East", "Pen", 40)
"#;

#[test]
fn values_and_formulas() {
    let mut b = Bench::new();
    b.run(&sub(
        r#"
    Dim i As Integer
    For i = 1 To 5
        Cells(i, 1).Value = i * 10
    Next i
    Range("B1").Formula = "=SUM(A1:A5)"
    Range("B2:B5").FormulaR1C1 = "=RC[-1]*2"
    [C1] = "Total " & Range("B1").Value
    Range("C2") = Range("A1:A5").Count
    ActiveSheet.Range("D1").Value = Application.WorksheetFunction.Max(Range("A1:A5"))
    Range("D2").Value = DateSerial(2024, 2, 29)
    Range("D2").NumberFormat = "yyyy-mm-dd"
    Range("E1:E3").Value = Application.Transpose(Array(1, 2, 3))
    "#,
    ));
    assert_eq!(b.at("B1"), "150");
    assert_eq!(b.input("B3"), "=A3*2");
    assert_eq!((b.at("B5"), b.at("C1"), b.at("C2"), b.at("D1"), b.at("D2")), ("100".into(), "Total 150".into(), "5".into(), "50".into(), "2024-02-29".into()));
    assert_eq!((b.at("E1"), b.at("E3")), ("1".into(), "3".into()));
}

#[test]
fn moving_around() {
    let mut b = Bench::new();
    let out = b.output(&sub(&format!(
        r#"{TABLE}
    Dim last As Long
    last = Cells(Rows.Count, 1).End(xlUp).Row
    Debug.Print last, Cells(1, Columns.Count).End(xlToLeft).Column
    Debug.Print Range("A1").CurrentRegion.Address
    Debug.Print ActiveSheet.UsedRange.Address(False, False)
    Debug.Print Range("B2").Offset(1, 1).Value; Range("A1").Resize(2, 3).Address
    Range("B3").Select
    Debug.Print ActiveCell.Address; Selection.Row; ActiveCell.Value
    ActiveCell.Offset(1, 0).Activate
    Debug.Print ActiveCell.Address
    Debug.Print Intersect(Range("A1:C3"), Range("B2:D9")).Address
    Debug.Print Union(Range("A1"), Range("C1:C2")).Address
    Debug.Print Range("C2:C6").Cells(2).Value
    Dim c As Range, t As Double
    For Each c In Range("C2:C6")
        t = t + c.Value
    Next
    Debug.Print t
    Dim r As Range
    For Each r In Range("A2:C6").Rows
        If r.Cells(1).Value = "East" Then Debug.Print r.Address(0, 0);
    Next
    Debug.Print
    Debug.Print Range("A1:C6").Rows.Count & "x" & Range("A1:C6").Columns.Count
    Dim v As Variant
    v = Range("A2:C6").Value
    Debug.Print UBound(v, 1); UBound(v, 2); v(5, 3)
    Debug.Print TypeName(Range("A1")), TypeName(ActiveSheet), TypeName(Range("C2").Value), TypeName(Range("Z99").Value)
    "#
    )));
    assert_eq!(
        out,
        " 6             3 \n$A$1:$C$6\nA1:C6\n 10 $A$1:$C$2\n$B$3 3 Ink\n$B$4\n$B$2:$C$3\n$A$1,$C$1:$C$2\n 10 \n 110 \nA3:C3A6:C6\n6x3\n 5  3  40 \nRange         Worksheet     Double        Empty\n"
    );
}

#[test]
fn looks() {
    let mut b = Bench::new();
    b.run(&sub(
        r#"
    With Range("A1:B2")
        .Value = "x"
        .Font.Bold = True
        .Font.Size = 14
        .Font.Color = RGB(255, 0, 0)
        .Interior.Color = vbYellow
        .HorizontalAlignment = xlCenter
        .Borders.LineStyle = xlContinuous
        .Borders(xlEdgeBottom).Weight = xlThick
        .WrapText = True
    End With
    Range("C1").Interior.ColorIndex = 6
    Columns("A").ColumnWidth = 20
    Rows(1).RowHeight = 30
    If Range("A1").Font.Color <> 255 Then Err.Raise 5
    If Not IsNull(Range("A1:C1").Font.Bold) Then Err.Raise 6
    Range("A4").Value = 0.256
    Range("A4").NumberFormat = "0.0%"
    "#,
    ));
    let wb = &b.host.wb;
    let s = wb.styles.get(wb.doc.sheets[0].get(1, 1).expect("cell").style);
    assert_eq!((s.bold, s.size, s.color.as_deref(), s.fill.as_deref(), s.h_align.as_deref()), (Some(true), Some(14.0), Some("#ff0000"), Some("#ffff00"), Some("center")));
    assert_eq!(s.border.as_ref().and_then(|x| x.bottom.as_ref()).map(|x| x.style.as_str()), Some("thick"));
    assert_eq!(b.at("A4"), "25.6%");
    assert_eq!(wb.doc.sheets[0].row_height(0), 40.0);
}

#[test]
fn copy_insert_delete() {
    let mut b = Bench::new();
    b.run(&sub(&format!(
        r#"{TABLE}
    Range("A1:C6").Copy Destination:=Range("F1")
    Range("C2:C6").Copy
    Range("J2").PasteSpecial xlPasteValues
    Application.CutCopyMode = False
    Rows(3).Delete
    Rows(2).Insert
    Range("A2").Value = "New"
    Columns(2).Delete
    "#
    )));
    assert_eq!((b.at("A2"), b.at("A3"), b.at("A4")), ("New".into(), "West".into(), "West".into()));
    assert_eq!((b.at("B3"), b.at("I4")), ("30".into(), "25".into()));
}

#[test]
fn sort_filter_find() {
    let mut b = Bench::new();
    let out = b.output(&sub(&format!(
        r#"{TABLE}
    Range("A1:C6").Sort Key1:=Range("A1"), Order1:=xlAscending, Key2:=Range("C1"), Order2:=xlDescending, Header:=xlYes
    Debug.Print Range("A2").Value; Range("C2").Value; Range("A6").Value
    With ActiveSheet.Sort
        .SortFields.Clear
        .SortFields.Add Key:=Range("C2:C6"), SortOn:=xlSortOnValues, Order:=xlAscending
        .SetRange Range("A1:C6")
        .Header = xlYes
        .Apply
    End With
    Debug.Print Range("C2").Value; Range("C6").Value
    Dim f As Range, first As String
    Set f = Range("A1:C6").Find("Ink", LookIn:=xlValues, LookAt:=xlWhole)
    If Not f Is Nothing Then
        first = f.Address
        Do
            Debug.Print f.Address(0, 0);
            Set f = Range("A1:C6").FindNext(f)
        Loop While f.Address <> first
    End If
    Debug.Print
    Range("A1").AutoFilter Field:=1, Criteria1:="West"
    Debug.Print Range("A1:A6").SpecialCells(xlCellTypeVisible).Count
    Debug.Print ActiveSheet.AutoFilterMode; ActiveSheet.AutoFilter.Filters(1).Criteria1
    Range("A1").AutoFilter Field:=1
    Range("A1").AutoFilter Field:=3, Criteria1:=">=10", Operator:=xlAnd, Criteria2:="<40"
    Debug.Print Range("C2:C6").SpecialCells(xlCellTypeVisible).Count
    ActiveSheet.AutoFilterMode = False
    Range("A1:C6").Replace "Ink", "Toner"
    Debug.Print Application.WorksheetFunction.CountIf(Range("B:B"), "Toner")
    "#
    )));
    assert_eq!(out, "East 40 West\n 5  40 \nB3B4\n 3 \nTrue=West\n 3 \n 2 \n");
}

#[test]
fn sort_left_to_right() {
    let mut b = Bench::new();
    b.run(&sub(
        r#"
    Range("A1:D1").Value = Array(3, 1, 4, 2)
    Range("A2:D2").Value = Array("c", "a", "d", "b")
    Range("A1:D2").Sort Key1:=Range("A1"), Order1:=xlAscending, Header:=xlNo, Orientation:=xlLeftToRight
    "#,
    ));
    assert_eq!((b.at("A2"), b.at("B2"), b.at("C2"), b.at("D2")), ("a".into(), "b".into(), "c".into(), "d".into()));
    assert_eq!(b.host.wb.doc.sheets.len(), 1);
}

#[test]
fn sheets_and_books() {
    let mut b = Bench::new();
    let out = b.output(&sub(
        r#"
    Dim ws As Worksheet, n As Integer
    Worksheets(1).Name = "Data"
    Set ws = Worksheets.Add(After:=Worksheets(Worksheets.Count))
    ws.Name = "Report"
    ws.Range("A1").Value = "Hello"
    Sheets("Data").Range("B2").Value = "=Report!A1&""!"""
    Debug.Print Sheets.Count; ActiveSheet.Name; Sheets("Data").Range("B2").Value
    ws.Copy After:=ws
    ActiveSheet.Name = "Copy"
    For Each ws In ThisWorkbook.Worksheets
        Debug.Print ws.Name; ws.Index;
    Next
    Debug.Print
    Sheets("Copy").Move Before:=Sheets(1)
    Debug.Print Sheets(1).Name
    Application.DisplayAlerts = False
    Sheets("Copy").Delete
    Debug.Print Sheets.Count
    Sheets("Report").Visible = False
    Debug.Print Sheets("Report").Visible = xlSheetVisible
    ActiveWorkbook.Names.Add Name:="Rate", RefersTo:="=Data!$D$1"
    Range("Rate").Value = 7
    Debug.Print Sheets("Data").Range("D1").Value; [Rate].Value * 2
    Sheets("Data").Activate
    ActiveSheet.Protect "pw"
    On Error Resume Next
    Range("A1").Value = 1
    Debug.Print Err.Number
    Err.Clear
    ActiveSheet.Unprotect "pw"
    Range("A1").Value = 1
    Debug.Print Err.Number
    "#,
    ));
    assert_eq!(out, " 2 ReportHello!\nData 1 Report 2 Copy 3 \nCopy\n 2 \nFalse\n 7  14 \n 1004 \n 0 \n");
}

#[test]
fn events_run_handlers() {
    let mut b = Bench::new();
    b.load(&[
        ("ThisWorkbook", ModuleKind::Document, "Private Sub Workbook_SheetChange(ByVal Sh As Object, ByVal Target As Range)\nDebug.Print \"book \" & Sh.Name & Target.Address\nEnd Sub"),
        (
            "Sheet1",
            ModuleKind::Document,
            "Private Sub Worksheet_Change(ByVal Target As Range)\nIf Intersect(Target, Me.Range(\"A1:A10\")) Is Nothing Then Exit Sub\nApplication.EnableEvents = False\nTarget.Offset(0, 1).Value = Target.Value * 2\nApplication.EnableEvents = True\nEnd Sub",
        ),
        ("Module1", ModuleKind::Module, "Sub Test()\nRange(\"A1\").Value = 21\nRange(\"C1\").Value = 1\nEnd Sub"),
    ]);
    b.go("Test").expect("runs");
    assert_eq!(b.at("B1"), "42");
    assert!(b.machine.as_ref().is_some_and(|m| m.output.contains("book Sheet1$A$1")), "{:?}", b.machine.as_ref().map(|m| &m.output));
}

#[test]
fn functions_in_cells() {
    let mut b = Bench::new();
    let code = "Function Area(w As Double, h As Double) As Double\nArea = w * h\nEnd Function\nFunction SumPositive(r As Range) As Double\nDim c As Range\nFor Each c In r\nIf c.Value > 0 Then SumPositive = SumPositive + c.Value\nNext\nEnd Function\nFunction Twice(v)\nTwice = Application.Transpose(Array(v, v * 2))\nEnd Function\nFunction Bad()\nRange(\"A1\").Value = 1\nEnd Function\nFunction Where()\nWhere = Application.Caller.Address\nEnd Function";
    let sources = [Source { name: "Module1".into(), kind: ModuleKind::Module, source: code.into() }];
    b.host.wb.id = 777;
    let mut names = udf::register(777, &sources, 1252, &[]);
    names.sort();
    assert_eq!(names, ["AREA", "BAD", "SUMPOSITIVE", "TWICE", "WHERE"]);
    b.run(&sub(
        r#"
    Range("A1").Value = 3
    Range("A2").Value = -4
    Range("A3").Value = 5
    Range("B1").Formula = "=Area(A1, 2)+1"
    Range("B2").Formula = "=SumPositive(A1:A3)"
    Range("B3").Formula = "=Bad()"
    Range("B4").Formula = "=Where()"
    Range("C1").Formula = "=Twice(A1)"
    Range("A1").Value = 10
    "#,
    ));
    assert_eq!((b.at("B1"), b.at("B2"), b.at("B3"), b.at("B4")), ("21".into(), "15".into(), "#VALUE!".into(), "$B$4".into()));
    assert_eq!((b.at("C1"), b.at("C2")), ("10".into(), "20".into()));
    udf::forget(777);
    b.host.wb.recalc_all();
    assert_eq!(b.at("B1"), "#NAME?");
}

#[test]
fn charts() {
    let mut b = Bench::new();
    let out = b.output(&sub(&format!(
        r#"{TABLE}
    Dim co As ChartObject
    Set co = ActiveSheet.ChartObjects.Add(Left:=200, Width:=375, Top:=75, Height:=225)
    With co.Chart
        .ChartType = xlLineMarkers
        .SetSourceData Source:=Range("B1:C6")
        .HasTitle = True
        .ChartTitle.Text = "Sales"
        .Axes(xlValue).HasTitle = True
        .Axes(xlValue).AxisTitle.Text = "Won"
        .Axes(xlValue).MinimumScale = 0
        .SeriesCollection(1).Format.Fill.ForeColor.RGB = RGB(0, 128, 0)
        .Legend.Position = xlLegendPositionBottom
    End With
    Debug.Print ActiveSheet.ChartObjects.Count; co.Name; co.Chart.SeriesCollection.Count; co.Chart.SeriesCollection(1).Name
    With co.Chart.SeriesCollection.NewSeries
        .Name = "Twice"
        .Values = Range("C2:C6")
        .XValues = Range("B2:B6")
    End With
    Debug.Print co.Chart.SeriesCollection.Count; co.Chart.SeriesCollection(2).Name; co.Chart.SeriesCollection(2).Values(1)
    Dim s As Shape
    Set s = ActiveSheet.Shapes.AddChart2(201, xlColumnClustered, 10, 10, 200, 100)
    s.Chart.SetSourceData Range("A1:A6,C1:C6")
    Debug.Print s.Chart.SeriesCollection(1).Formula
    "#
    )));
    assert_eq!(out, " 1 Chart 1 1 Amount\n 2 Twice 30 \n=SERIES(Sheet1!$C$1,Sheet1!$A$2:$A$6,Sheet1!$C$2:$C$6,1)\n");
    let c = &b.host.wb.doc.sheets[0].charts[0];
    assert_eq!((c.kind.as_str(), c.title.as_str(), c.legend.as_str(), c.x, c.w), ("lineMarkers", "Sales", "bottom", 200.0 / 0.75, 500.0));
    assert_eq!(c.extra["axes"]["value"], json!({ "title": "Won", "min": 0 }));
}

#[test]
fn shapes_and_buttons() {
    let mut b = Bench::new();
    let out = b.output(&sub(
        r#"
    Dim s As Shape
    Set s = ActiveSheet.Shapes.AddShape(msoShapeRoundedRectangle, 10, 20, 100, 50)
    s.Name = "Box"
    s.TextFrame2.TextRange.Text = "Hello"
    s.TextFrame.Characters.Font.Bold = True
    s.Fill.ForeColor.RGB = vbRed
    s.Line.Weight = 3
    s.Left = 30
    Debug.Print ActiveSheet.Shapes.Count; ActiveSheet.Shapes("Box").TextFrame.Characters.Text; s.Left; s.TopLeftCell.Address
    With ActiveSheet.Buttons.Add(10, 100, 80, 20)
        .Caption = "Run"
        .OnAction = "Module1.Test"
    End With
    For Each s In ActiveSheet.Shapes
        Debug.Print s.Name; s.Type;
    Next
    Debug.Print
    ActiveSheet.Shapes("Box").Delete
    Debug.Print ActiveSheet.Shapes.Count
    "#,
    ));
    assert_eq!(out, " 1 Hello 30 $A$2\nBox 1 Button 1 8 \n 1 \n");
    let k = &b.host.wb.doc.sheets[0].misc.controls[0];
    assert_eq!((k.caption.as_str(), k.macro_name.as_deref()), ("Run", Some("Module1.Test")));
}

#[test]
fn list_objects() {
    let mut b = Bench::new();
    let out = b.output(&sub(&format!(
        r#"{TABLE}
    Dim t As ListObject
    Set t = ActiveSheet.ListObjects.Add(xlSrcRange, Range("A1:C6"), , xlYes)
    t.Name = "Sales"
    t.TableStyle = "TableStyleLight9"
    Debug.Print t.Name; t.ListRows.Count; t.ListColumns.Count; t.DataBodyRange.Address
    t.ListColumns("Amount").DataBodyRange.Font.Bold = True
    Dim r As ListRow
    Set r = t.ListRows.Add
    r.Range(1, 1).Value = "South"
    r.Range(1, 3).Value = 100
    Debug.Print t.ListRows.Count; t.Range.Address; Application.Sum(t.ListColumns(3).DataBodyRange)
    t.ShowTotals = True
    t.ListColumns(3).TotalsCalculation = xlTotalsCalculationSum
    Debug.Print t.TotalsRowRange.Cells(1, 3).Value
    t.ListRows(1).Delete
    t.ListColumns.Add.Name = "Note"
    Debug.Print t.HeaderRowRange.Cells(1, 4).Value; Range("Sales[Amount]").Count
    t.Range.AutoFilter Field:=1, Criteria1:="East"
    Debug.Print t.DataBodyRange.Columns(1).SpecialCells(xlCellTypeVisible).Count
    "#
    )));
    assert_eq!(out, "Sales 5  3 $A$2:$C$6\n 6 $A$1:$C$7 210 \n 210 \nNote 5 \n 2 \n");
}

#[test]
fn pivot_tables() {
    let mut b = Bench::new();
    let out = b.output(&sub(&format!(
        r#"{TABLE}
    Dim pc As PivotCache, pt As PivotTable
    Set pc = ActiveWorkbook.PivotCaches.Create(SourceType:=xlDatabase, SourceData:=Range("A1:C6"))
    Set pt = pc.CreatePivotTable(TableDestination:=Range("F1"), TableName:="P1")
    With pt.PivotFields("Region")
        .Orientation = xlRowField
        .Position = 1
    End With
    pt.AddDataField pt.PivotFields("Amount"), "Total", xlSum
    Debug.Print pt.TableRange1.Address; ActiveSheet.PivotTables.Count
    "#
    )));
    assert!(out.contains(" 1 "), "{out}");
    assert_eq!((b.at("F2"), b.at("G2")), ("East".into(), "50".into()), "{out}");
}

#[test]
fn conditional_formats_and_validation() {
    let mut b = Bench::new();
    let out = b.output(&sub(&format!(
        r#"{TABLE}
    With Range("C2:C6").FormatConditions.Add(Type:=xlCellValue, Operator:=xlGreater, Formula1:="=20")
        .Font.Color = vbRed
        .Interior.Color = RGB(255, 255, 0)
    End With
    Range("C2:C6").FormatConditions.AddColorScale ColorScaleType:=3
    Debug.Print Range("C2").FormatConditions.Count; Range("C2").FormatConditions(1).Formula1
    Range("C2").FormatConditions.Delete
    Debug.Print Range("C2").FormatConditions.Count; Range("C3").FormatConditions.Count
    With Range("B2:B6").Validation
        .Delete
        .Add Type:=xlValidateList, AlertStyle:=xlValidAlertStop, Formula1:="Pen,Ink"
        .ErrorMessage = "Pen or Ink"
    End With
    Debug.Print Range("B3").Validation.Type; Range("B3").Validation.Formula1
    Range("A2").AddComment "Look"
    Debug.Print Range("A2").Comment.Text; ActiveSheet.Comments.Count
    ActiveSheet.Hyperlinks.Add Anchor:=Range("E1"), Address:="https://example.com", TextToDisplay:="Site"
    Debug.Print Range("E1").Value; Range("E1").Hyperlinks(1).Address
    With ActiveSheet.PageSetup
        .Orientation = xlLandscape
        .PrintArea = "$A$1:$C$6"
        .PrintTitleRows = "$1:$1"
        .CenterHeader = "Report &D"
        .LeftMargin = Application.InchesToPoints(0.5)
        .Zoom = False
        .FitToPagesWide = 1
    End With
    Debug.Print ActiveSheet.PageSetup.PrintArea; ActiveSheet.PageSetup.LeftMargin; ActiveSheet.PageSetup.CenterHeader
    "#
    )));
    assert_eq!(out, " 2 =20\n 0  2 \n 3 Pen,Ink\nLook 1 \nSitehttps://example.com\n$A$1:$C$6 36 Report &D\n");
    let p = &b.host.wb.doc.sheets[0].page;
    assert!(p.landscape && p.fit && p.title_rows == Some((0, 0)));
}

#[test]
fn questions() {
    let mut b = Bench::new();
    b.answers = vec![json!("12"), json!("abc"), json!("5"), json!(6)];
    b.run(&sub(
        r#"
    Range("A1").Value = InputBox("How many?", "Title", "1")
    Range("A2").Value = Application.InputBox("A number", Type:=1)
    If MsgBox("Sure?", vbYesNo + vbQuestion) = vbYes Then Range("A3").Value = "yes"
    Application.StatusBar = "Busy"
    "#,
    ));
    assert_eq!((b.at("A1"), b.at("A2"), b.at("A3")), ("12".into(), "5".into(), "yes".into()));
    assert_eq!(b.asked.len(), 4);
    assert_eq!(b.host.status.as_deref(), Some("Busy"));
}

#[test]
fn errors_tell_the_line() {
    let mut b = Bench::new();
    let e = b.fails("Sub Test()\n\nRange(\"A1\").Value = 1\nSheets(\"None\").Select\nEnd Sub");
    assert!(e.starts_with("9 ") && e.ends_with("(line 4)"), "{e}");
    for (code, want) in [
        ("Shell \"calc.exe\"", "70"),
        ("CreateObject(\"WScript.Shell\").Run \"calc\"", "429"),
        ("Application.OnTime Now, \"Test\"", "445"),
        ("Application.Quit", "70"),
        ("Range(\"A1\").NoSuchThing", "438"),
        ("x = WorksheetFunction.VLookup(\"zz\", Range(\"A1:B2\"), 2, False)", "1004"),
    ] {
        let e = b.fails(&sub(code));
        println!("{code}: {e}");
        assert!(e.starts_with(want), "{code}: {e}");
    }
}

#[test]
fn constants_of_forms_and_the_window() {
    let mut b = Bench::new();
    b.run(&sub(
        r#"
    Range("A1").Value = fmTextAlignRight + MSForms.fmBorderStyleSingle
    Range("A2").Value = Application.Width > 100 And Application.Left = 0
    Range("A3").Value = ActiveWindow.UsableHeight > 100
    Dim c As stdole.OLE_COLOR
    c = vbRed
    Range("A4").Value = c
    "#,
    ));
    assert_eq!((b.at("A1"), b.at("A2"), b.at("A3"), b.at("A4")), ("4".into(), "TRUE".into(), "TRUE".into(), "255".into()));
}
#[test]
fn manual_calculation_and_goal_seek() {
    let mut b = Bench::new();
    b.run(&sub(
        r#"
    Range("A1:B1").Value = Array(3, 4)
    Application.Calculation = xlCalculationManual
    Range("C1").Formula = "=A1+B1"
    Debug.Print Range("C1").Value;
    Range("A1").Value = 10
    Debug.Print Range("C1").Value;
    Application.Calculate
    Debug.Print Range("C1").Value; Range("A1:B1").Value2(1, 2)
    Application.Calculation = xlCalculationAutomatic
    Debug.Print Range("C1").GoalSeek(Goal:=20, ChangingCell:=Range("B1")); Round(Range("B1").Value, 6)
    "#,
    ));
    assert_eq!(b.machine.as_ref().unwrap().output.replace("\r\n", "\n"), " 7  7  14  4 \nTrue 10 \n");
}
