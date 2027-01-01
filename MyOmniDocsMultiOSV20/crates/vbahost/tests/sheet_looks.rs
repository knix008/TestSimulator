//! Charts, drawn objects, letters, colours and icons as macros use them.

mod bench;
use bench::{sub, Bench};
use serde_json::json;

const DATA: &str = r#"
    Range("A1:C1").Value = Array("Region", "North", "South")
    Range("A2:C2").Value = Array("Q1", 30, 12)
    Range("A3:C3").Value = Array("Q2", 10, 18)
    Range("A4:C4").Value = Array("Q3", 25, 7)
"#;

#[test]
fn charts_from_cells_of_other_sheets_and_from_lists() {
    let mut b = Bench::new();
    let out = b.output(&sub(&format!(
        "{DATA}{}",
        r#"
    If Worksheets.Count < 2 Then Worksheets.Add After:=Worksheets(1)
    Dim other As Worksheet: Set other = Worksheets(2)
    other.Range("A1").Value = "Plan": other.Range("A2").Value = 5: other.Range("A3").Value = 6: other.Range("A4").Value = 8
    Worksheets(1).Activate
    Dim co As ChartObject
    Set co = ActiveSheet.ChartObjects.Add(10, 10, 300, 200)
    co.Chart.SetSourceData Range("A1:C4")
    With co.Chart.SeriesCollection.NewSeries
        .Name = other.Range("A1")
        .Values = other.Range("A2:A4")
        .XValues = Range("A2:A4")
    End With
    With co.Chart.SeriesCollection.NewSeries
        .Name = "Typed"
        .Values = Array(1, 2, 3)
    End With
    Debug.Print co.Chart.SeriesCollection.Count
    Debug.Print co.Chart.SeriesCollection(3).Name
    Debug.Print Join2(co.Chart.SeriesCollection(3).Values)
    Debug.Print Join2(co.Chart.SeriesCollection(4).Values)
    Debug.Print co.Chart.SeriesCollection(4).Formula
    co.Chart.SeriesCollection(4).Formula = "=SERIES(""Again"",Sheet1!$A$2:$A$4,{7,8,9},4)"
    Debug.Print co.Chart.SeriesCollection(4).Name & " " & Join2(co.Chart.SeriesCollection(4).Values)
End Sub
Function Join2(v) As String
    Dim x
    For Each x In v
        Join2 = Join2 & x & ";"
    Next"#
    )).trim_end_matches("End Sub").to_string().add("End Function"));
    assert_eq!(out, " 4 \nPlan\n5;6;8;\n1;2;3;\n=SERIES(\"Typed\",,{1,2,3},4)\nAgain 7;8;9;\n");
}

use std::ops::Add;

#[test]
fn chart_letters_axes_and_place() {
    let mut b = Bench::new();
    let out = b.output(&sub(&format!(
        "{DATA}{}",
        r#"
    Dim c As Chart
    Set c = ActiveSheet.Shapes.AddChart2(201, xlColumnClustered, 10, 10, 300, 200).Chart
    c.SetSourceData Range("A1:C4")
    c.HasTitle = True
    c.ChartTitle.Text = "Sales"
    c.ChartTitle.Font.Size = 20
    c.ChartTitle.Font.Bold = True
    c.ChartTitle.Format.TextFrame2.TextRange.Font.Fill.ForeColor.RGB = RGB(255, 0, 0)
    c.Axes(xlValue).TickLabels.Font.Size = 8
    c.Axes(xlValue).MajorGridlines.Format.Line.ForeColor.RGB = RGB(0, 128, 0)
    c.HasAxis(xlCategory) = False
    Debug.Print c.ChartTitle.Font.Size; c.ChartTitle.Font.Bold; c.ChartTitle.Font.Color
    Debug.Print c.Axes(xlValue).TickLabels.Font.Size; c.HasAxis(xlCategory); c.HasAxis(xlValue)
    c.Parent.Name = "Mine"
    If Worksheets.Count < 2 Then Worksheets.Add After:=Worksheets(1)
    Debug.Print ActiveSheet.Name
    Worksheets(1).ChartObjects("Mine").Chart.Location xlLocationAsObject, Worksheets(2).Name
    Debug.Print Worksheets(1).ChartObjects.Count; Worksheets(2).ChartObjects.Count"#
    )));
    let lines: Vec<&str> = out.lines().collect();
    assert_eq!(lines[0], " 20 True 255 ", "{out}");
    assert_eq!(lines[1], " 8 FalseTrue", "{out}");
    assert_eq!(lines[3], " 0  1 ", "{out}");
    let c = &b.host.wb.doc.sheets[1].charts[0];
    assert_eq!(c.extra["fonts"]["title"]["size"], json!(20));
    assert_eq!(c.extra["axes"]["category"]["hidden"], json!(true), "{:?}", c.extra);
}

#[test]
fn a_chart_is_exported_and_copied_as_a_picture_by_the_page() {
    let mut b = Bench::new();
    b.answers = vec![json!(true), json!({ "src": "data:image/png;base64,AA==", "width": 100, "height": 50 }), json!({ "src": "data:image/png;base64,AA==", "width": 60, "height": 20 })];
    let out = b.output(&sub(&format!(
        "{DATA}{}",
        r#"
    Dim co As ChartObject
    Set co = ActiveSheet.ChartObjects.Add(10, 10, 300, 200)
    co.Chart.SetSourceData Range("A1:C4")
    Debug.Print co.Chart.Export("C:\pics\sales.png", "PNG")
    co.CopyPicture
    Range("F2").Select
    ActiveSheet.Paste
    Debug.Print ActiveSheet.Pictures.Count
    Range("A1:B2").CopyPicture xlScreen, xlPicture
    ActiveSheet.Paste Range("F10")
    Debug.Print ActiveSheet.Shapes.Count"#
    )));
    assert_eq!(out, "True\n 1 \n 3 \n");
    assert_eq!(b.asked[0]["kind"], "exportChart");
    assert_eq!(b.asked[0]["path"], "C:\\pics\\sales.png");
    assert_eq!(b.asked[1]["kind"], "copyPicture");
    assert!(b.asked[1]["id"].is_string());
    assert_eq!(b.asked[2]["range"], json!({ "r1": 0, "c1": 0, "r2": 1, "c2": 1 }));
    assert_eq!(b.host.wb.doc.sheets[0].images.len(), 2);
}

#[test]
fn shapes_together() {
    let mut b = Bench::new();
    let out = b.output(&sub(r#"
    Dim s As Shape, g As Shape
    ActiveSheet.Shapes.AddShape(msoShapeRectangle, 10, 10, 50, 20).Name = "A"
    ActiveSheet.Shapes.AddShape(msoShapeOval, 100, 40, 30, 30).Name = "B"
    ActiveSheet.Shapes.AddShape(msoShapeHexagon, 200, 90, 30, 30).Name = "C"
    ActiveSheet.Shapes.Range(Array("A", "B", "C")).Align msoAlignLefts, msoFalse
    Debug.Print ActiveSheet.Shapes("B").Left; ActiveSheet.Shapes("C").Left
    With ActiveSheet.Shapes.Range(Array("A", "B"))
        .Fill.ForeColor.RGB = RGB(0, 0, 255)
        .Line.Weight = 3
        Debug.Print .Count
    End With
    Debug.Print ActiveSheet.Shapes("A").Fill.ForeColor.RGB; ActiveSheet.Shapes("B").Line.Weight
    Set g = ActiveSheet.Shapes.Range(Array("A", "B")).Group
    g.Name = "Both"
    Debug.Print ActiveSheet.Shapes.Count; g.GroupItems.Count; g.GroupItems("B").Name; g.Type = msoGroup
    g.GroupItems("B").Fill.ForeColor.RGB = RGB(1, 2, 3)
    g.Ungroup
    Debug.Print ActiveSheet.Shapes.Count; ActiveSheet.Shapes("B").Fill.ForeColor.RGB
    ActiveSheet.Shapes("C").Visible = msoFalse
    Debug.Print ActiveSheet.Shapes("C").Visible; ActiveSheet.Shapes("A").Visible
    ActiveSheet.Shapes("A").OnAction = "Hello"
    Debug.Print ActiveSheet.Shapes("A").OnAction
    ActiveSheet.Shapes("A").Copy
    Range("D5").Select
    ActiveSheet.Paste
    Debug.Print ActiveSheet.Shapes.Count; ActiveSheet.Shapes(4).Left = Range("D5").Left
"#));
    assert_eq!(out, " 10  10 \n 2 \n 16711680  3 \n 2  2 True\n 3  197121 \n 0 -1 \nHello\n 4 True\n");
}

#[test]
fn freeforms_lines_and_word_art() {
    let mut b = Bench::new();
    let out = b.output(&sub(r#"
    With ActiveSheet.Shapes.BuildFreeform(msoEditingAuto, 10, 10)
        .AddNodes msoSegmentLine, msoEditingAuto, 110, 10
        .AddNodes msoSegmentLine, msoEditingAuto, 60, 80
        .AddNodes msoSegmentLine, msoEditingAuto, 10, 10
        .ConvertToShape.Name = "Tri"
    End With
    Debug.Print ActiveSheet.Shapes("Tri").Left; ActiveSheet.Shapes("Tri").Width; ActiveSheet.Shapes("Tri").Height
    Dim p(1 To 3, 1 To 2) As Single
    p(1, 1) = 0: p(1, 2) = 0: p(2, 1) = 40: p(2, 2) = 60: p(3, 1) = 80: p(3, 2) = 0
    ActiveSheet.Shapes.AddPolyline(p).Name = "Line"
    Debug.Print ActiveSheet.Shapes("Line").Width
    ActiveSheet.Shapes.AddTextEffect(msoTextEffect1, "Hi", "Arial", 24, msoFalse, msoFalse, 10, 200).Name = "Art"
    ActiveSheet.Shapes("Art").TextEffect.FontSize = 30
    ActiveSheet.Shapes("Art").TextFrame2.TextRange.Font.Bold = msoTrue
    Debug.Print ActiveSheet.Shapes("Art").TextFrame2.TextRange.Text; ActiveSheet.Shapes("Art").TextEffect.FontSize; ActiveSheet.Shapes("Art").TextEffect.FontBold
    With ActiveSheet.Shapes.AddShape(msoShapeRoundedRectangle, 10, 10, 50, 20)
        .Adjustments(1) = 0.4
        Debug.Print .Adjustments.Count; .Adjustments(1)
        .Glow.Radius = 6
        .SoftEdge.Radius = 3
        Debug.Print .Glow.Radius; .SoftEdge.Radius
    End With
"#));
    assert_eq!(out, " 10  100  70 \n 80 \nHi 30 -1 \n 1  0.4 \n 6  3 \n");
}

#[test]
fn pictures_by_path_go_through_the_page() {
    let mut b = Bench::new();
    b.answers = vec![json!({ "src": "data:image/png;base64,AA==", "width": 200, "height": 100 }), json!({ "error": "refused" })];
    let out = b.output(&sub(r#"
    Dim p As Shape
    Set p = ActiveSheet.Shapes.AddPicture("C:\pics\logo.png", msoFalse, msoTrue, 10, 20, 100, -1)
    Debug.Print p.Width; p.Height; p.Type = msoPicture
    p.PictureFormat.Brightness = 0.7
    p.PictureFormat.CropLeft = 10
    Debug.Print p.PictureFormat.Brightness; p.PictureFormat.CropLeft
    On Error Resume Next
    ActiveSheet.Pictures.Insert "C:\secret.png"
    Debug.Print Err.Number <> 0
"#));
    let l: Vec<&str> = out.lines().collect();
    assert_eq!(l[0], " 100  50 True", "{out}");
    assert_eq!(l[1], " 0.7  10 ", "{out}");
    assert_eq!(l[2], "True", "{out}");
    assert_eq!(b.asked[0]["path"], "C:\\pics\\logo.png");
}

#[test]
fn files_as_objects() {
    let mut b = Bench::new();
    b.answers = vec![json!({ "name": "notes.txt", "data": "aGk=" }), json!({ "name": "book.xlsx", "data": "UEsDBA==" }), json!(null)];
    let out = b.output(&sub(r#"
    Dim p As Object
    Set p = ActiveSheet.Shapes.AddOLEObject(Filename:="C:\a\notes.txt", Link:=False, DisplayAsIcon:=True, Left:=10, Top:=20, Width:=80, Height:=70)
    Debug.Print p.Type = msoEmbeddedOLEObject; p.Left; p.Width; p.OLEFormat.ProgID
    ActiveSheet.OLEObjects.Add Filename:="C:\a\book.xlsx"
    Debug.Print ActiveSheet.OLEObjects.Count; ActiveSheet.OLEObjects(2).progID
    On Error Resume Next
    ActiveSheet.OLEObjects.Add Filename:="C:\secret"
    Debug.Print Err.Number
    Err.Clear
    ActiveSheet.OLEObjects.Add ClassType:="Excel.Sheet"
    Debug.Print Err.Number
    ActiveSheet.OLEObjects(1).Delete
    Debug.Print ActiveSheet.OLEObjects.Count
"#));
    assert_eq!(out, "True 10  80 Package\n 2 Excel.Sheet.12\n 53 \n 445 \n 1 \n");
    assert_eq!(b.asked[0]["path"], "C:\\a\\notes.txt");
}

#[test]
fn letters_of_a_cell() {
    let mut b = Bench::new();
    let out = b.output(&sub(r#"
    Range("A1").Value = "Water H2O"
    With Range("A1").Characters(Start:=8, Length:=1).Font
        .Subscript = True
        .Color = RGB(255, 0, 0)
    End With
    Range("A1").Characters(1, 5).Font.Bold = True
    Debug.Print Range("A1").Characters(1, 5).Font.Bold; Range("A1").Characters(7, 1).Font.Bold
    Debug.Print Range("A1").Characters(8, 1).Font.Subscript; Range("A1").Characters(8, 1).Font.Color
    Debug.Print IsNull(Range("A1").Font.Bold)
    Debug.Print Range("A1").Characters(1, 5).Text
"#));
    assert_eq!(out, "TrueFalse\nTrue 255 \nTrue\nWater\n");
    assert_eq!(b.at("A1"), "Water H2O");
    assert!(b.host.wb.doc.sheets[0].get(0, 0).is_some_and(|c| c.rich.is_some()));
}

#[test]
fn filter_and_sort_by_colour_and_icon() {
    let mut b = Bench::new();
    let out = b.output(&sub(r#"
    Dim i As Long
    Range("A1").Value = "n"
    For i = 1 To 6: Cells(i + 1, 1).Value = i: Next
    Range("A3").Interior.Color = RGB(255, 255, 0)
    Range("A6").Interior.Color = RGB(255, 255, 0)
    Range("A1:A7").AutoFilter Field:=1, Criteria1:=RGB(255, 255, 0), Operator:=xlFilterCellColor
    Debug.Print Range("A1:A7").SpecialCells(xlCellTypeVisible).Count
    ActiveSheet.AutoFilterMode = False
    With ActiveSheet.Sort
        .SortFields.Clear
        .SortFields.Add(Range("A2:A7"), xlSortOnCellColor, xlAscending).SortOnValue.Color = RGB(255, 255, 0)
        .SetRange Range("A1:A7")
        .Header = xlYes
        .Apply
    End With
    Debug.Print Range("A2").Value; Range("A3").Value; Range("A4").Value
    Range("A2:A7").FormatConditions.Delete
    With Range("A2:A7").FormatConditions.AddIconSetCondition
        .IconSet = ActiveWorkbook.IconSets(xl3TrafficLights1)
        .ReverseOrder = True
        .ShowIconOnly = True
        .IconCriteria(2).Type = xlConditionValueNumber
        .IconCriteria(2).Value = 3
        Debug.Print .IconCriteria(2).Value; .ShowIconOnly; .IconCriteria.Count
    End With
    With Range("A2:A7").FormatConditions.AddDatabar
        .BarFillType = xlDataBarFillSolid
        .MinPoint.Modify xlConditionValueNumber, 0
        .MaxPoint.Modify xlConditionValueNumber, 10
        Debug.Print .MaxPoint.Value
    End With
"#));
    assert_eq!(out, " 3 \n 2  5  1 \n 3 True 3 \n 10 \n");
}
