//! Macros on a document, in the style of the well-known examples.

use docscore::model::{Block, Document, Inline};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde_json::{json, Value as Json};
use std::collections::VecDeque;
use std::rc::Rc;
use vba::lang::compiler::{compile, Source};
use vba::project::ModuleKind;
use vba::run::vm::{Machine, Status};
use vbahost::word::WordHost;

struct Bench {
    host: WordHost,
    answers: VecDeque<Json>,
    asked: Vec<Json>,
    output: String,
}

impl Bench {
    fn new(paras: &[&str]) -> Bench {
        vba::run::set_lang("en");
        let mut host = WordHost::new();
        host.user = "Kim".into();
        host.load(Document { blocks: paras.iter().map(|p| Block::para("p", p)).collect(), ..Default::default() });
        Bench { host, answers: VecDeque::new(), asked: Vec::new(), output: String::new() }
    }
    fn go(&mut self, body: &str) -> Result<(), String> {
        let code = format!("Sub Test()\n{body}\nEnd Sub\n");
        let program = compile(&[Source { name: "Module1".into(), kind: ModuleKind::Module, source: code }], 1252, &self.host);
        assert!(program.errors.is_empty(), "{:?}", program.errors);
        let mut m = Machine::new(Rc::new(program));
        m.start(&mut self.host, "Test", Vec::new()).map_err(|e| e.message)?;
        loop {
            match m.run(&mut self.host, 1_000_000) {
                Status::Done(_) => break,
                Status::More => {}
                Status::Ask(q) => {
                    self.asked.push(q);
                    let a = self.answers.pop_front().unwrap_or(Json::Null);
                    m.answer(&mut self.host, a);
                }
                Status::Failed(f) => return Err(format!("{} (line {})", f.message, f.line)),
                Status::Paused { .. } => unreachable!(),
            }
        }
        self.output = m.output.replace("\r\n", "\n");
        Ok(())
    }
    fn run(&mut self, body: &str) -> Document {
        self.go(body).unwrap_or_else(|e| panic!("{e}\n{body}"));
        self.host.document()
    }
    fn out(&mut self, body: &str) -> Vec<String> {
        self.run(body);
        self.output.trim_end().split('\n').map(String::from).collect()
    }
}

fn lines(d: &Document) -> Vec<String> {
    fn walk(b: &[Block], out: &mut Vec<String>) {
        for b in b {
            match b {
                Block::Paragraph(p) => out.push(p.plain()),
                Block::Table(t) => t.rows.iter().for_each(|r| out.push(format!("|{}|", r.cells.iter().map(|c| { let mut o = Vec::new(); walk(&c.blocks, &mut o); o.join("/") }).collect::<Vec<_>>().join("|")))),
                Block::PageBreak => out.push("---".into()),
                Block::SectionBreak { .. } => out.push("===".into()),
                _ => out.push("?".into()),
            }
        }
    }
    let mut out = Vec::new();
    walk(&d.blocks, &mut out);
    out
}
fn para(d: &Document, i: usize) -> &docscore::model::Paragraph {
    d.paragraphs()[i]
}

#[test]
fn typing_with_the_selection() {
    let mut b = Bench::new(&[""]);
    let d = b.run(
        r#"
    Selection.Style = ActiveDocument.Styles("Heading 1")
    Selection.TypeText Text:="Report"
    Selection.TypeParagraph
    Selection.Font.Bold = True
    Selection.TypeText "Bold"
    Selection.Font.Bold = False
    Selection.TypeText " plain"
    Selection.TypeParagraph
    Selection.ParagraphFormat.Alignment = wdAlignParagraphCenter
    Selection.Font.Size = 14
    Selection.TypeText "Centered"
    Selection.HomeKey Unit:=wdStory
    Selection.MoveDown Unit:=wdLine, Count:=1
    Selection.EndKey Unit:=wdLine, Extend:=wdExtend
    Debug.Print Selection.Text
    Selection.Collapse wdCollapseEnd
    Selection.TypeBackspace"#,
    );
    assert_eq!(b.output, "Bold plain\n");
    assert_eq!(lines(&d), ["Report", "Bold plai", "Centered"]);
    assert_eq!((para(&d, 0).style.as_str(), para(&d, 1).style.as_str()), ("h1", "p"));
    let runs: Vec<(String, bool)> = para(&d, 1).inlines.iter().map(|i| if let Inline::Text(r) = i { (r.text.clone(), r.marks.bold) } else { panic!() }).collect();
    assert_eq!(runs, [("Bold".into(), true), (" plai".into(), false)]);
    assert_eq!(para(&d, 2).align, "center");
    assert!(matches!(&para(&d, 2).inlines[0], Inline::Text(r) if r.marks.size == 14.0));
}

#[test]
fn ranges_and_paragraphs() {
    let mut b = Bench::new(&["First line here.", "Second one. It has two sentences.", "Third"]);
    let out = b.out(
        r#"
    Dim p As Paragraph, r As Range, n As Integer
    Debug.Print ActiveDocument.Paragraphs.Count, ActiveDocument.Words.Count, ActiveDocument.Sentences.Count
    For Each p In ActiveDocument.Paragraphs
        n = n + Len(p.Range.Text)
    Next
    Debug.Print n; ActiveDocument.Content.End
    Set r = ActiveDocument.Paragraphs(2).Range
    r.MoveEnd wdCharacter, -1
    r.Font.Italic = True
    r.InsertAfter " Added."
    Debug.Print r.Text
    Set r = ActiveDocument.Range(Start:=0, End:=5)
    r.Text = "1st"
    Debug.Print r.Start & "-" & r.End, ActiveDocument.Paragraphs(1).Range.Text = "1st line here." & vbCr
    ActiveDocument.Paragraphs(1).Range.InsertParagraphAfter
    ActiveDocument.Paragraphs(2).Range.InsertBefore "New"
    ActiveDocument.Content.InsertAfter vbCr & "Last"
    ActiveDocument.Paragraphs(1).Range.Words(1).Bold = True
    Debug.Print ActiveDocument.Paragraphs(3).Range.Words(2).Text & "|"
    Debug.Print ActiveDocument.Paragraphs.Last.Range.Text"#,
    );
    assert_eq!(out[0].split_whitespace().collect::<Vec<_>>(), ["3", "16", "4"]);
    assert_eq!(out[1].split_whitespace().collect::<Vec<_>>(), ["57", "57"]);
    assert_eq!(out[2], "Second one. It has two sentences. Added.");
    assert!(out[3].starts_with("0-3") && out[3].ends_with("True"), "{}", out[3]);
    assert_eq!(out[4], "one|");
    assert_eq!(out[5].trim_end(), "Last");
    assert_eq!(lines(&b.host.document()), ["1st line here.", "New", "Second one. It has two sentences. Added.", "Third", "Last"]);
}

#[test]
fn finding_and_replacing() {
    let mut b = Bench::new(&["The cat sat. A cat ran.", "Date: 2024-01-05 and 2023-12-31", "CAT Cat cat"]);
    let d = b.run(
        r#"
    Dim n As Integer
    With ActiveDocument.Content.Find
        .ClearFormatting
        .Text = "cat"
        .Replacement.ClearFormatting
        .Replacement.Text = "dog"
        .Replacement.Font.Bold = True
        .MatchCase = True
        .Wrap = wdFindContinue
        .Execute Replace:=wdReplaceAll
    End With
    With ActiveDocument.Content.Find
        .Text = "([0-9]{4})-([0-9]{2})-([0-9]{2})"
        .Replacement.Text = "\3.\2.\1"
        .MatchWildcards = True
        .Execute Replace:=wdReplaceAll
    End With
    Selection.HomeKey wdStory
    With Selection.Find
        .Text = "dog"
        Do While .Execute
            n = n + 1
            Selection.Range.HighlightColorIndex = wdYellow
            If n > 20 Then Exit Do
        Loop
    End With
    Debug.Print n
    Dim r As Range
    Set r = ActiveDocument.Content
    r.Find.Execute FindText:="CAT", ReplaceWith:="pig", Replace:=wdReplaceOne
    Debug.Print r.Find.Found, r.Text
    Debug.Print ActiveDocument.Content.Find.Execute("zebra")"#,
    );
    assert_eq!(lines(&d), ["The dog sat. A dog ran.", "Date: 05.01.2024 and 31.12.2023", "PIG Cat dog"]);
    assert_eq!(b.output.lines().next(), Some(" 3 "));
    assert!(b.output.contains("False"));
    assert!(matches!(&para(&d, 0).inlines[1], Inline::Text(r) if r.marks.bold && r.marks.highlight == "#ffff00" && r.text == "dog"));
}

#[test]
fn tables() {
    let mut b = Bench::new(&["Before", "After"]);
    let d = b.run(
        r#"
    Dim t As Table, i As Integer, j As Integer, c As Cell
    Dim r As Range
    Set r = ActiveDocument.Paragraphs(2).Range
    r.Collapse wdCollapseStart
    Set t = ActiveDocument.Tables.Add(Range:=r, NumRows:=3, NumColumns:=3)
    For i = 1 To 3
        For j = 1 To 3
            t.Cell(i, j).Range.Text = i & "," & j
        Next j
    Next i
    t.Borders.Enable = True
    t.Rows(1).Range.Font.Bold = True
    t.Rows(1).Shading.BackgroundPatternColor = RGB(200, 220, 255)
    t.Rows(1).HeadingFormat = True
    t.Columns(1).Width = 60
    t.Rows.Add
    t.Cell(4, 1).Range.Text = "new"
    t.Columns.Add
    t.Cell(1, 4).Range.InsertAfter "col"
    Debug.Print t.Rows.Count; t.Columns.Count; ActiveDocument.Tables.Count
    Debug.Print Left(t.Cell(2, 2).Range.Text, Len(t.Cell(2, 2).Range.Text) - 2)
    t.Cell(3, 1).Merge t.Cell(3, 2)
    t.Rows(2).Delete
    For Each c In t.Range.Cells
        i = i + 1
    Next
    Debug.Print i
    Debug.Print t.Range.Information(wdWithInTable); ActiveDocument.Paragraphs(1).Range.Information(wdWithInTable)"#,
    );
    assert_eq!(lines(&d), ["Before", "|1,1|1,2|1,3|col|", "|3,1/3,2|3,3||", "|new||||", "After"]);
    assert_eq!(b.output.lines().collect::<Vec<_>>(), [" 4  4  1 ", "2,2", " 15 ", "TrueFalse"]);
    let Block::Table(t) = &d.blocks[1] else { panic!() };
    assert_eq!((t.borders.as_str(), t.header_rows, t.rows[0].cells[0].shading.as_str(), t.rows[1].cells[0].colspan), ("grid", 1, "#c8dcff", 2));
    assert!(matches!(&para(&d, 1).inlines[0], Inline::Text(r) if r.marks.bold));
}

#[test]
fn text_to_table_and_sorting() {
    let mut b = Bench::new(&["Pen\t30", "Ink\t4", "Cap\t12"]);
    let d = b.run(
        r#"
    Dim t As Table
    Set t = ActiveDocument.Content.ConvertToTable(Separator:=wdSeparateByTabs)
    t.Sort ExcludeHeader:=False, FieldNumber:=2, SortFieldType:=wdSortFieldNumeric, SortOrder:=wdSortOrderDescending
    Debug.Print t.Cell(1, 1).Range.Text
    t.Cell(1, 1).Split NumRows:=1, NumColumns:=2
    t.Cell(2, 1).Split 2, 1
    Debug.Print t.Rows.Count; t.Columns.Count"#,
    );
    assert_eq!(lines(&d)[..4], ["|Pen||30|", "|Cap|12|", "||", "|Ink|4|"]);
    assert!(b.output.ends_with(" 4  3 \n"), "{:?}", b.output);
    let d = b.run("ActiveDocument.Tables(1).Delete\nActiveDocument.Content.Text = \"b\" & vbCr & \"C\" & vbCr & \"a\"\nActiveDocument.Content.Sort");
    assert_eq!(lines(&d), ["a", "b", "C"]);
}

#[test]
fn bookmarks_headers_and_pages() {
    let mut b = Bench::new(&["Dear , welcome.", "Body"]);
    let d = b.run(
        r#"
    ActiveDocument.Bookmarks.Add Name:="who", Range:=ActiveDocument.Range(5, 5)
    Dim r As Range
    Set r = ActiveDocument.Bookmarks("who").Range
    r.Text = "Ms Lee"
    ActiveDocument.Bookmarks.Add "who", r
    ActiveDocument.Range(0, 0).InsertBefore "* "
    Debug.Print ActiveDocument.Bookmarks("who").Range.Text; ActiveDocument.Bookmarks.Exists("nobody")
    With ActiveDocument.PageSetup
        .TopMargin = InchesToPoints(1)
        .Orientation = wdOrientLandscape
    End With
    ActiveDocument.Sections(1).Headers(wdHeaderFooterPrimary).Range.Text = "Title line"
    ActiveDocument.Sections(1).Footers(wdHeaderFooterPrimary).PageNumbers.Add wdAlignPageNumberCenter
    Selection.EndKey wdStory
    Selection.InsertBreak Type:=wdPageBreak
    Selection.TypeText "Next page"
    Selection.InsertBreak wdSectionBreakNextPage
    Selection.TypeText "Section two"
    Debug.Print ActiveDocument.Sections.Count
    ActiveDocument.Sections(2).PageSetup.Orientation = wdOrientPortrait
    ActiveDocument.Footnotes.Add ActiveDocument.Paragraphs(1).Range, , "A note"
    Debug.Print ActiveDocument.Footnotes(1).Range.Text
    ActiveDocument.Comments.Add ActiveDocument.Range(2, 6), "Check"
    ActiveDocument.Hyperlinks.Add Anchor:=ActiveDocument.Paragraphs(2).Range, Address:="https://example.com", TextToDisplay:="Link"
    Debug.Print ActiveDocument.Hyperlinks(1).Address"#,
    );
    assert_eq!(b.output, "Ms LeeFalse\n 2 \nA note\nhttps://example.com\n");
    assert_eq!(lines(&d), ["* Dear Ms Lee, welcome.", "Link", "---", "Next page", "===", "Section two"]);
    let Block::SectionBreak { page } = &d.blocks[4] else { panic!() };
    assert!(page.landscape() && !d.page.landscape());
    let fields: Vec<String> = para(&d, 0).inlines.iter().filter_map(|i| if let Inline::Field { field } = i { Some(field.clone()) } else { None }).collect();
    assert_eq!(fields, ["bm:who", "bme:who"]);
    assert_eq!((d.footnotes.len(), d.comments[0].text.as_str(), d.comments[0].author.as_str()), (1, "Check", "Kim"));
    assert!(matches!(&d.footer[0], Block::Paragraph(p) if p.align == "center" && matches!(&p.inlines[0], Inline::Field { field } if field == "page")));
    assert!(matches!(&d.header[0], Block::Paragraph(p) if p.plain() == "Title line"));
    // A second run finds the bookmark again in the file's form.
    b.host.load(d);
    b.run("ActiveDocument.Bookmarks(\"who\").Select\nSelection.TypeText \"Mr Park\"");
    assert_eq!(lines(&b.host.document())[0], "* Dear Mr Park, welcome.");
}

#[test]
fn styles_lists_and_formats() {
    let mut b = Bench::new(&["One", "Two", "Three", "Four"]);
    let d = b.run(
        r#"
    Dim p As Paragraph
    ActiveDocument.Styles("Normal").Font.Name = "Arial"
    ActiveDocument.Styles(wdStyleHeading1).Font.Color = wdColorRed
    ActiveDocument.Paragraphs(1).Style = wdStyleHeading1
    Debug.Print ActiveDocument.Paragraphs(1).Style, ActiveDocument.Paragraphs(1).OutlineLevel, ActiveDocument.Paragraphs(1).Range.Font.Color = vbRed
    ActiveDocument.Range(ActiveDocument.Paragraphs(2).Range.Start, ActiveDocument.Paragraphs(3).Range.End).ListFormat.ApplyNumberDefault
    Debug.Print ActiveDocument.Paragraphs(3).Range.ListFormat.ListString
    With ActiveDocument.Paragraphs(4)
        .SpaceBefore = 6
        .LineSpacingRule = wdLineSpaceDouble
        .LeftIndent = CentimetersToPoints(1)
        .TabStops.Add Position:=100, Alignment:=wdAlignTabRight, Leader:=wdTabLeaderDots
        .Shading.BackgroundPatternColor = wdColorYellow
        .Borders.Enable = True
    End With
    Dim s As Style
    Set s = ActiveDocument.Styles.Add("My Look", wdStyleTypeParagraph)
    s.Font.Size = 20
    s.ParagraphFormat.Alignment = wdAlignParagraphRight
    ActiveDocument.Paragraphs(2).Range.ListFormat.RemoveNumbers
    ActiveDocument.Paragraphs(2).Style = "My Look"
    Debug.Print ActiveDocument.Content.Font.Size"#,
    );
    let out: Vec<&str> = b.output.lines().collect();
    assert_eq!(out[0].split_whitespace().collect::<Vec<_>>(), ["Heading", "1", "1", "True"]);
    assert_eq!((out[1], out[2].trim()), ("2.", "9999999"));
    assert_eq!(d.styles.len(), 3);
    let own = d.styles.iter().find(|s| s.id == "u-my-look").unwrap();
    assert_eq!((own.name.as_str(), own.size, own.align.as_str()), ("My Look", 20.0, "right"));
    let p = para(&d, 3);
    assert_eq!((p.space_before, p.line_height, p.tabs[0].leader.as_str(), p.shading.as_str(), p.border.is_empty()), (Some(6.0), Some(2.0), "dot", "#ffff00", false));
    assert!(para(&d, 2).list.as_ref().is_some_and(|l| l.ordered));
    assert_eq!((para(&d, 1).style.as_str(), para(&d, 1).list.is_none()), ("u-my-look", true));
    let d = b.run(
        r#"
    With ActiveDocument.Paragraphs(1)
        .LineSpacingRule = wdLineSpaceExactly
        .LineSpacing = 18
        Debug.Print .LineSpacing; .LineSpacingRule; .Style
        .Borders(wdBorderBottom).LineStyle = wdLineStyleSingle
    End With
    ActiveDocument.Paragraphs(1).Range.Font.Hidden = False
    ActiveDocument.Paragraphs(1).Range.Font.Position = 3
    ActiveDocument.CustomDocumentProperties.Add Name:="Client", LinkToContent:=False, Type:=msoPropertyTypeString, Value:="ACME"
    Debug.Print ActiveDocument.CustomDocumentProperties("client").Value; ActiveDocument.Paragraphs(2).Alignment
    ActiveDocument.Styles("My Look").Delete
    Debug.Print wdNoSuchThing"#.replace("\n    Debug.Print wdNoSuchThing", "").as_str(),
    );
    assert_eq!(b.output, " 18  4 Heading 1\nACME 2 \n");
    let p = para(&d, 0);
    assert_eq!((p.x.line(), p.x.borders.iter().map(String::is_empty).collect::<Vec<_>>()), (Some((true, 18.0)), vec![true, true, false, true]));
    assert_eq!((para(&d, 1).style.as_str(), d.meta.custom[0][1].as_str()), ("p", "ACME"));
    assert!(b.go("Debug.Print wdNoSuchThing").unwrap_err().contains("wdNoSuchThing"));
}

#[test]
fn headers_of_sections() {
    let mut b = Bench::new(&["One", "Two"]);
    let d = b.run(
        r#"
    ActiveDocument.Sections(1).Headers(1).Range.Text = "First"
    ActiveDocument.Paragraphs(2).Range.InsertBreak wdSectionBreakNextPage
    With ActiveDocument.Sections(2).Headers(wdHeaderFooterPrimary)
        Debug.Print .LinkToPrevious; .Range.Text
        .LinkToPrevious = False
        .Range.Text = "Second"
        .PageNumbers.RestartNumberingAtSection = True
        .PageNumbers.StartingNumber = 5
    End With
    Debug.Print ActiveDocument.Sections(1).Headers(1).Range.Text; ActiveDocument.Sections(2).Headers(1).LinkToPrevious"#,
    );
    assert_eq!(b.output, "TrueFirst\nFirst\rFalse\n");
    let own = d.page.x.own.as_ref().unwrap().header.as_ref().unwrap();
    assert!(matches!(&own[0], Block::Paragraph(p) if p.plain() == "Second"));
    assert!(matches!(&d.header[0], Block::Paragraph(p) if p.plain() == "First") && d.page.x.restart && d.page.start_number == 5);
}

#[test]
fn errors_and_questions() {
    let mut b = Bench::new(&["x"]);
    assert!(b.go("ActiveDocument.Tables(1).Delete").unwrap_err().contains("line 2"));
    assert!(b.go("Documents.Open \"c:\\a.docx\"").is_err());
    b.answers.push_back(Json::from("typed"));
    let d = b.run("ActiveDocument.Content.InsertAfter InputBox(\"Name?\")\nActiveDocument.Save\nActiveDocument.Protect wdAllowOnlyReading");
    assert_eq!(lines(&d), ["xtyped"]);
    assert_eq!(b.asked[1]["kind"], "saveBook");
    assert!(b.go("ActiveDocument.Content.Text = \"no\"").unwrap_err().contains("protected"));
    b.run("ActiveDocument.Unprotect\nActiveDocument.TrackRevisions = True\nActiveDocument.Range(0, 1).Delete\nActiveDocument.Content.InsertAfter \"!\"");
    let d = b.host.document();
    assert_eq!(lines(&d), ["typed!"]);
    assert!(para(&d, 0).inlines.iter().any(|i| matches!(i, Inline::Text(r) if r.marks.del.is_some())));
    assert_eq!(lines(&b.run("ActiveDocument.AcceptAllRevisions")), ["typed!"]);
}

#[test]
fn form_fields_and_shapes() {
    let mut b = Bench::new(&["Name: ", "End"]);
    let d = b.run(
        r#"
    Dim cc As ContentControl
    Set cc = ActiveDocument.ContentControls.Add(wdContentControlText, ActiveDocument.Range(6, 6))
    cc.Tag = "name"
    Debug.Print cc.ShowingPlaceholderText
    ActiveDocument.SelectContentControlsByTag("name")(1).Range.Text = "Ann"
    Debug.Print ActiveDocument.ContentControls(1).Range.Text; ActiveDocument.ContentControls(1).ShowingPlaceholderText
    Dim s As Shape
    Set s = ActiveDocument.Shapes.AddTextbox(msoTextOrientationHorizontal, 100, 120, 200, 50)
    s.TextFrame.TextRange.Text = "Box"
    s.Fill.ForeColor.RGB = RGB(255, 0, 0)
    Debug.Print ActiveDocument.Shapes.Count; s.Left
    ActiveDocument.Fields.Add ActiveDocument.Paragraphs(2).Range.Characters(1), wdFieldPage
    Debug.Print ActiveDocument.Fields.Count"#,
    );
    assert_eq!(b.output, "True\nAnnFalse\n 1  100 \n 1 \n");
    assert!(d.paragraphs().iter().flat_map(|p| &p.inlines).any(|i| matches!(i, Inline::Shape(s) if s.text == "Box" && s.fill == "#ff0000")));
}

#[test]
fn lists_of_the_document() {
    let mut b = Bench::new(&["a", "b", "c", "d"]);
    let out = b.out(
        r#"
    Dim n&
    Dim p As Paragraph
    ActiveDocument.Range(0, 4).ListFormat.ApplyBulletDefault
    ActiveDocument.Paragraphs(4).Range.ListFormat.ApplyNumberDefault
    For Each p In ActiveDocument.ListParagraphs: n = n + 1: Next
    Debug.Print n; ActiveDocument.Lists.Count; ActiveDocument.Lists(1).Paragraphs.Count; ActiveDocument.Lists(2).ListParagraphs(1).Range.ListFormat.ListType
    "#,
    );
    assert_eq!(out, [" 3  2  2  3"]);
}

#[test]
fn steps_back() {
    let mut b = Bench::new(&["one", "two"]);
    b.host.watch_undo = true;
    let out = b.out(
        "ActiveDocument.Paragraphs(1).Range.InsertBefore \"a \"\n\
         ActiveDocument.Paragraphs(2).Range.Bold = True\n\
         Debug.Print ActiveDocument.Undo(1), ActiveDocument.Paragraphs(2).Range.Bold, ActiveDocument.Paragraphs(1).Range.Text\n\
         ActiveDocument.Undo\n\
         Debug.Print ActiveDocument.Paragraphs(1).Range.Text\n\
         ActiveDocument.Redo 2\n\
         Debug.Print ActiveDocument.Paragraphs(1).Range.Text; ActiveDocument.Paragraphs(2).Range.Bold\n\
         Application.UndoRecord.StartCustomRecord \"Both\"\n\
         Selection.TypeText \"x\"\n\
         Selection.TypeText \"y\"\n\
         Application.UndoRecord.EndCustomRecord\n\
         ActiveDocument.Undo 1",
    );
    assert_eq!(out[0].split_whitespace().collect::<Vec<_>>(), ["True", "0", "a", "one"]);
    assert!(out.iter().any(|l| l == "one"), "{out:?}");
    assert_eq!(lines(&b.host.document()), ["a one", "two"]);
}

#[test]
fn revisions_one_by_one() {
    let mut b = Bench::new(&["The quick fox", "jumps"]);
    let out = b.out(
        "ActiveDocument.TrackRevisions = True\n\
         ActiveDocument.Range(4, 9).Text = \"slow\"\n\
         ActiveDocument.Paragraphs(2).Range.InsertBefore \"still \"\n\
         ActiveDocument.TrackRevisions = False\n\
         Dim r\n\
         For Each r In ActiveDocument.Revisions\n\
         Debug.Print r.Type & \" \" & r.Author & \" \" & r.Range.Text\n\
         Next\n\
         Debug.Print ActiveDocument.Paragraphs(2).Range.Revisions.Count\n\
         ActiveDocument.Paragraphs(2).Range.Revisions(1).Reject\n\
         Debug.Print ActiveDocument.Revisions.Count\n\
         Do While ActiveDocument.Revisions.Count > 0\n\
         ActiveDocument.Revisions(1).Accept\n\
         Loop",
    );
    let mut first: Vec<&str> = out[..3].iter().map(|s| s.as_str()).collect();
    first.sort_unstable();
    assert_eq!(first, ["1 Kim slow", "1 Kim still ", "2 Kim quick"]);
    assert_eq!(out[3..].iter().map(|s| s.trim()).collect::<Vec<_>>(), ["1", "2"]);
    assert_eq!(lines(&b.host.document()), ["The slow fox", "jumps"]);
}

#[test]
fn variables_are_kept() {
    let mut b = Bench::new(&["x"]);
    let d = b.run("ActiveDocument.Variables.Add \"Client\", \"Lee\"\nActiveDocument.Variables(\"Count\").Value = 3\nActiveDocument.Variables(\"Count\").Value = ActiveDocument.Variables(\"Count\").Value + 1");
    assert_eq!(d.meta.variables, [["Client".to_string(), "Lee".into()], ["Count".into(), "4".into()]]);
    let d = b.run("ActiveDocument.Variables(\"Client\").Delete\nSelection.Fields.Add Selection.Range, 64, \"Count\"");
    assert_eq!(d.meta.variables.len(), 1);
    assert!(serde_json::to_string(&d).unwrap().contains("var:Count"), "{d:?}");
}

#[test]
fn contents() {
    let mut b = Bench::new(&["", "One", "text", "Two"]);
    let d = b.run(
        "ActiveDocument.Paragraphs(2).Style = \"Heading 1\"\n\
         ActiveDocument.Paragraphs(4).Style = \"Heading 2\"\n\
         ActiveDocument.TablesOfContents.Add ActiveDocument.Paragraphs(1).Range, True, 1, 3\n\
         ActiveDocument.TablesOfContents(1).LowerHeadingLevel = 2\n\
         ActiveDocument.TablesOfContents(1).Update\n\
         Debug.Print ActiveDocument.TablesOfContents.Count; ActiveDocument.TablesOfContents(1).UpperHeadingLevel",
    );
    assert!(d.blocks.iter().any(|x| matches!(x, Block::Toc { levels: 2, .. })), "{:?}", d.blocks);
    assert_eq!(b.output.split_whitespace().collect::<Vec<_>>(), ["1", "1"]);
    let d = b.run("ActiveDocument.TablesOfContents(1).Delete");
    assert!(!d.blocks.iter().any(|x| matches!(x, Block::Toc { .. })));
}

#[test]
fn lines_and_pages_as_laid_out() {
    let mut b = Bench::new(&["first words here", "second", "third"]);
    b.host.live = true;
    // The first paragraph takes two lines; the third begins page 2.
    let layout = json!({ "pages": 2, "lines": [[0, 0, 1, 72.0], [0, 6, 1, 90.0], [1, 0, 1, 108.0], [2, 0, 2, 72.0]] });
    b.answers.push_back(layout);
    let out = b.out(
        "Debug.Print ActiveDocument.ComputeStatistics(1) & \" \" & ActiveDocument.ComputeStatistics(2)\n\
         Debug.Print ActiveDocument.Paragraphs(2).Range.Information(10) & \" \" & ActiveDocument.Paragraphs(3).Range.Information(3) & \" \" & ActiveDocument.Paragraphs(3).Range.Information(10)\n\
         Selection.HomeKey 6\n\
         Selection.EndKey 5, 1\n\
         Debug.Print \"[\" & Selection.Text & \"]\"\n\
         Selection.MoveDown 5, 1\n\
         Debug.Print \"[\" & Selection.Text & \"]\"\n\
         Selection.GoTo 1, 1, 2\n\
         Debug.Print Selection.Start\n\
         Debug.Print ActiveDocument.Bookmarks(\"\\page\").Range.Text",
    );
    assert_eq!(b.asked.len(), 1, "{:?}", b.asked);
    assert_eq!(b.asked[0]["kind"], "layout");
    assert_eq!(&out[..3], ["4 2", "3 2 1", "[first ]"]);
    assert_eq!(out[4].trim(), "24");
    assert_eq!(out[5], "third");
    // A change asks again.
    b.answers.push_back(json!({ "pages": 1, "lines": [[0, 0, 1, 72.0]] }));
    b.answers.push_back(json!({ "x": 80.5, "y": 72.0, "left": 8.5, "top": 0.0 }));
    let out = b.out("ActiveDocument.Range(0, 24).Delete\nDebug.Print ActiveDocument.ComputeStatistics(2)\nDebug.Print ActiveDocument.Paragraphs(1).Range.Information(5)");
    assert_eq!(out.iter().map(|s| s.trim()).collect::<Vec<_>>(), ["1", "80.5"]);
}

#[test]
fn lines_told_in_the_document() {
    let mut b = Bench::new(&["one two", "three"]);
    b.host.live = true;
    let mut d = b.host.document();
    let mark = |n: usize| Inline::Field { field: format!("bm:_macro_line_{n}") };
    d.blocks = vec![Block::para("p", ""), Block::para("p", "three")];
    if let Block::Paragraph(p) = &mut d.blocks[0] {
        p.inlines = vec![mark(0), Inline::text("one "), mark(1), Inline::text("two")];
    }
    if let Block::Paragraph(p) = &mut d.blocks[1] {
        p.inlines.insert(0, mark(2));
    }
    b.answers.push_back(json!({ "pages": 1, "marks": [[1, 72.0], [1, 90.0], [1, 108.0]], "model": d }));
    let out = b.out("Selection.HomeKey 6\nSelection.MoveDown 5, 1\nSelection.EndKey 5, 1\nDebug.Print Selection.Text\nDebug.Print Selection.Information(10)\nDebug.Print ActiveDocument.Bookmarks.Count");
    assert_eq!(out.iter().map(|s| s.trim()).collect::<Vec<_>>(), ["two", "2", "0"]);
}

#[test]
fn mail_merge() {
    let mut b = Bench::new(&["Dear "]);
    b.answers.push_back(json!({ "name": "people.csv", "path": "C:\\people.csv", "data": B64.encode("Name,City\nAnn,Seoul\nBob,Busan\nCho,Seoul\n") }));
    b.answers.push_back(json!({ "key": "t2", "name": "Letters1", "path": "" }));
    let out = b.out(
        "With ActiveDocument.MailMerge\n\
         .OpenDataSource \"C:\\people.csv\"\n\
         .Fields.Add ActiveDocument.Range(5, 5), \"Name\"\n\
         Debug.Print .DataSource.RecordCount & \" \" & .DataSource.DataFields(2).Name & \" \" & .DataSource.DataFields(\"City\").Value\n\
         .DataSource.ActiveRecord = 2\n\
         Debug.Print .DataSource.DataFields(1).Value\n\
         .DataSource.QueryString = \"SELECT * FROM `people` WHERE `City` = 'Seoul'\"\n\
         .Destination = 0\n\
         .Execute\n\
         End With",
    );
    assert_eq!(out, ["3 City Seoul", "Bob"]);
    let q = b.asked.last().unwrap();
    assert_eq!(q["kind"], "newDoc");
    let merged: Document = serde_json::from_value(q["model"].clone()).unwrap();
    let l: Vec<String> = lines(&merged).into_iter().filter(|l| l.starts_with("Dear")).collect();
    assert_eq!(l, ["Dear Ann", "Dear Cho"]);
}

#[test]
fn text_and_looks_of_shapes() {
    let mut b = Bench::new(&["text"]);
    b.answers.push_back(json!({ "src": "data:image/png;base64,iVBORw0KGgo=", "width": 40, "height": 20 }));
    let out = b.out(
        "Dim s\n\
         Set s = ActiveDocument.Shapes.AddShape(1, 20, 30, 100, 50)\n\
         s.TextFrame.TextRange.Text = \"Hello box\"\n\
         s.TextFrame.TextRange.Words(1).Bold = True\n\
         s.TextFrame.TextRange.Paragraphs(1).Alignment = 1\n\
         s.TextFrame.TextRange.Font.Size = 14\n\
         s.Rotation = 30\n\
         s.Shadow.Visible = True\n\
         Debug.Print s.TextFrame.TextRange.Text & \"|\" & s.Rotation & \"|\" & s.TextFrame.TextRange.Words(1).Bold & \"|\" & s.Left\n\
         ActiveDocument.Sections(1).Headers(1).Shapes.AddShape 9, 0, 0, 40, 40\n\
         Debug.Print ActiveDocument.Sections(1).Headers(1).Shapes.Count & ActiveDocument.Shapes.Count\n\
         ActiveDocument.Shapes.AddTextEffect 0, \"Wow\", \"Arial\", 36, False, False, 10, 10\n\
         ActiveDocument.InlineShapes.AddChart2 201, 51\n\
         With ActiveDocument.InlineShapes(1).Chart\n\
         .HasTitle = True\n\
         .ChartTitle.Text = \"Sales\"\n\
         .ChartType = 5\n\
         End With",
    );
    assert_eq!(out[0], "Hello box\r|30|-1|20");
    assert_eq!(out[1], "11");
    assert_eq!(b.asked[0]["kind"], "drawArt");
    let d = b.host.document();
    let t = serde_json::to_string(&d).unwrap();
    assert!(t.contains("\"Sales\"") && t.contains("\"pie\""), "{t}");
    let mut found = 0;
    let mut d = d;
    d.for_each_inline_mut(&mut |x| {
        if let docscore::model::Inline::Shape(s) = x {
            if s.text.contains("Hello") {
                found += 1;
                let Block::Paragraph(p) = &s.blocks[0] else { panic!() };
                assert!(matches!(&p.inlines[0], Inline::Text(t) if t.text.starts_with("Hello") && t.marks.bold), "{p:?}");
            }
        }
    });
    assert_eq!(found, 1);
}

#[test]
fn a_mail_merge_to_messages() {
    let run = |more: &str| {
        let mut b = Bench::new(&["Dear "]);
        b.answers.push_back(json!({ "name": "people.csv", "path": "C:\\people.csv", "data": B64.encode("Name,Mail\nAnn,ann@example.org\nBob,\nCho,cho@example.org; c2@example.org\n") }));
        b.answers.push_back(json!({ "sent": 2 }));
        b.out(&format!("With ActiveDocument.MailMerge\n.OpenDataSource \"C:\\people.csv\"\n.Fields.Add ActiveDocument.Range(5, 5), \"Name\"\n.Destination = wdSendToEmail\n.MailSubject = \"Hello\"\n.MailAddressFieldName = \"mail\"\n{more}\n.Execute\nEnd With"));
        b.asked.last().unwrap().clone()
    };
    let q = run("");
    let m = q["messages"].as_array().unwrap();
    // (A record without an address gets no message.)
    assert_eq!((q["kind"].as_str(), m.len()), (Some("mail"), 2));
    assert_eq!((&m[0]["to"], &m[1]["to"], &m[0]["subject"]), (&json!(["ann@example.org"]), &json!(["cho@example.org", "c2@example.org"]), &json!("Hello")));
    assert!(m[1]["text"].as_str().unwrap().contains("Dear Cho") && m[1]["html"].as_str().unwrap().contains("Dear Cho") && !m[0]["text"].as_str().unwrap().contains("Cho"));
    assert!(run(".MailFormat = 0")["messages"][0]["html"].is_null());
    let q = run(".MailAsAttachment = True");
    assert_eq!(q["messages"][0]["attachments"][0]["name"], "Hello.docx");
    let file = B64.decode(q["messages"][1]["attachments"][0]["data"].as_str().unwrap()).unwrap();
    assert!(lines(&docscore::import("a.docx", &file).unwrap())[0].contains("Dear Cho"));
}

#[test]
fn files_as_objects() {
    let mut b = Bench::new(&["one", "two"]);
    b.answers = VecDeque::from([json!({ "name": "notes.txt", "data": B64.encode("hello") }), json!({ "name": "list.txt", "data": B64.encode("more") })]);
    let out = b.out(
        r#"
    Dim o, s
    Set o = ActiveDocument.InlineShapes.AddOLEObject(FileName:="C:\a\notes.txt", DisplayAsIcon:=True, IconLabel:="Notes", Range:=ActiveDocument.Paragraphs(1).Range)
    Debug.Print o.Type = wdInlineShapeEmbeddedOLEObject; o.OLEFormat.ProgID; o.OLEFormat.DisplayAsIcon; o.OLEFormat.IconLabel; TypeName(o.OLEFormat)
    Set s = ActiveDocument.Shapes.AddOLEObject(FileName:="C:\a\list.txt", Left:=100, Top:=100, Width:=50, Height:=40)
    Debug.Print s.Type = msoEmbeddedOLEObject; s.Width; s.Height; s.OLEFormat.DisplayAsIcon; ActiveDocument.InlineShapes.Count"#,
    );
    assert_eq!(out, ["TruePackageTrueNotesOLEFormat", "True 50  40 False 1"]);
    assert_eq!((b.asked[0]["kind"].as_str(), b.asked[0]["path"].as_str()), (Some("bytes"), Some(r"C:\a\notes.txt")));
    // In the file it is a real object, with its file.
    let back = docscore::import("a.docx", &docscore::export(&b.host.document(), "docx").unwrap()).unwrap();
    let mut files = Vec::new();
    let mut back = back;
    back.for_each_inline_mut(&mut |i| if let Inline::Image(i) = i { files.extend(docscore::embedded::of(i).and_then(|e| e.file)) });
    files.sort();
    assert_eq!(files, [("list.txt".to_string(), b"more".to_vec()), ("notes.txt".to_string(), b"hello".to_vec())]);
    let mut b = Bench::new(&[""]);
    assert!(b.go(r#"ActiveDocument.InlineShapes.AddOLEObject ClassType:="Some.Program""#).unwrap_err().contains("file name"));
}
