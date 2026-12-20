//! Macros on a presentation, in the style of the well-known examples.

use serde_json::{json, Value as Json};
use slidecore::model::{Fill, Pres};
use std::collections::VecDeque;
use std::rc::Rc;
use vba::lang::compiler::{compile, Source};
use vba::project::ModuleKind;
use vba::run::vm::{Machine, Status};
use vbahost::slides::SlideHost;

struct Bench {
    host: SlideHost,
    answers: VecDeque<Json>,
    asked: Vec<Json>,
    output: String,
}

impl Bench {
    fn new() -> Bench {
        vba::run::set_lang("en");
        let mut host = SlideHost::new();
        host.user = "Kim".into();
        host.lang = "en".into();
        host.doc_name = "Deck.pptm".into();
        host.load(Pres::default());
        let mut b = Bench { host, answers: VecDeque::new(), asked: Vec::new(), output: String::new() };
        b.run("Do While ActivePresentation.Slides.Count > 0\nActivePresentation.Slides(1).Delete\nLoop");
        b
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
    fn run(&mut self, body: &str) -> Pres {
        self.go(body).unwrap_or_else(|e| panic!("{e}\n{body}"));
        self.host.pres.clone()
    }
    fn out(&mut self, body: &str) -> Vec<String> {
        self.run(body);
        self.output.trim_end().split('\n').map(String::from).collect()
    }
}

#[test]
fn slides_titles_and_body() {
    let mut b = Bench::new();
    let p = b.run(r#"
Dim s As Slide, i As Integer
Set s = ActivePresentation.Slides.Add(1, ppLayoutTitle)
s.Shapes.Title.TextFrame.TextRange.Text = "Yearly report"
s.Shapes(2).TextFrame.TextRange.Text = "Made by a macro"
For i = 2 To 4
    With ActivePresentation.Slides.Add(Index:=i, Layout:=ppLayoutText)
        .Shapes.Title.TextFrame.TextRange.Text = "Part " & i
        .Shapes.Placeholders(2).TextFrame.TextRange.Text = "One" & vbCr & "Two" & vbCr & "Three"
        .Shapes.Placeholders(2).TextFrame.TextRange.Paragraphs(2).IndentLevel = 2
        .NotesPage.Shapes.Placeholders(2).TextFrame.TextRange.Text = "Say it slowly"
    End With
Next"#);
    assert_eq!(p.slides.len(), 4);
    assert_eq!(p.slides[0].elements[0].plain_text(), "Yearly report");
    let body = &p.slides[2].elements[1].text.as_ref().unwrap().paragraphs;
    assert_eq!(body.len(), 3);
    assert_eq!(body[1].level, 1);
    assert_eq!(p.slides[3].notes, "Say it slowly");
    assert!(b.host.changed());
    assert_eq!(b.out("Dim s As Slide, sh\nFor Each s In ActivePresentation.Slides\nDebug.Print s.SlideIndex & \" \" & s.Shapes.Title.TextFrame.TextRange.Text\nNext"), ["1 Yearly report", "2 Part 2", "3 Part 3", "4 Part 4"]);
    let p = b.run("ActivePresentation.Slides(4).MoveTo 1\nActivePresentation.Slides(2).Duplicate\nActivePresentation.Slides(5).Delete");
    assert_eq!(p.slides.iter().map(|s| s.elements[0].plain_text()).collect::<Vec<_>>(), ["Part 4", "Yearly report", "Yearly report", "Part 2"]);
}

#[test]
fn shapes_fill_line_and_text() {
    let mut b = Bench::new();
    let p = b.run(r#"
Dim sld As Slide, shp As Shape
Set sld = ActivePresentation.Slides.Add(1, ppLayoutBlank)
Set shp = sld.Shapes.AddShape(msoShapeRoundedRectangle, 50, 60, 200, 100)
With shp
    .Name = "Box"
    .Fill.ForeColor.RGB = RGB(255, 0, 0)
    .Line.Weight = 3
    .Line.ForeColor.RGB = vbBlue
    With .TextFrame.TextRange
        .Text = "Hello shapes"
        .Font.Size = 28
        .Font.Bold = msoTrue
        .Font.Color.RGB = RGB(0, 0, 0)
        .ParagraphFormat.Alignment = ppAlignCenter
        .Words(1).Font.Italic = True
    End With
    .Rotation = 15
    .Left = .Left + 10
End With
sld.Shapes.AddTextbox(msoTextOrientationHorizontal, 10, 10, 300, 40).TextFrame.TextRange.Text = "Note"
sld.Shapes.AddLine 300, 200, 100, 250
sld.Shapes.AddShape(msoShapeOval, 400, 300, 80, 80).Fill.Visible = msoFalse"#);
    let e = &p.slides[0].elements;
    assert_eq!(e.len(), 4);
    assert_eq!((e[0].x, e[0].rot, e[0].shape.as_deref()), (60.0, 15.0, Some("roundRect")));
    assert!(matches!(&e[0].fill, Some(Fill::Solid { color, .. }) if color.eq_ignore_ascii_case("#FF0000")));
    assert_eq!(e[0].line.as_ref().unwrap().width, 3.0);
    let runs = &e[0].text.as_ref().unwrap().paragraphs[0].runs;
    assert!(runs[0].italic && runs[0].bold && runs[0].size == 28.0);
    assert!(!runs.last().unwrap().italic);
    assert!(e[2].flip_h && !e[2].flip_v);
    assert_eq!(b.out("Dim s\nFor Each s In ActivePresentation.Slides(1).Shapes\nDebug.Print s.Name, s.Type, s.HasTextFrame\nNext").len(), 4);
    assert_eq!(b.out("With ActivePresentation.Slides(1)\nDebug.Print .Shapes(\"Box\").AutoShapeType; .Shapes(\"Box\").Fill.ForeColor.RGB\n.Shapes(\"Box\").ZOrder msoBringToFront\nDebug.Print .Shapes(\"Box\").ZOrderPosition\nEnd With"), [" 5  255 ", " 4"]);
    let p = b.run("With ActivePresentation.Slides(1).Shapes\nFor i = .Count To 1 Step -1\nIf .Item(i).Name <> \"Box\" Then .Item(i).Delete\nNext\nEnd With");
    assert_eq!(p.slides[0].elements.len(), 1);
}

#[test]
fn groups_and_arranging() {
    let mut b = Bench::new();
    let p = b.run(r#"
Dim s As Slide, g As Shape
Set s = ActivePresentation.Slides.Add(1, ppLayoutBlank)
For i = 1 To 3
    s.Shapes.AddShape(msoShapeRectangle, i * 100, i * 30, 50, 20).Name = "B" & i
Next
s.Shapes.Range(Array("B1", "B2", "B3")).Align msoAlignTops, msoFalse
s.Shapes.Range.Distribute msoDistributeHorizontally, msoTrue
Set g = s.Shapes.Range(Array("B1", "B2")).Group
g.Name = "Pair"
g.Width = g.Width * 2
g.Top = 100"#);
    let e = &p.slides[0].elements;
    assert_eq!(e.len(), 2);
    let g = e.iter().find(|e| e.name == "Pair").unwrap();
    assert_eq!(g.children.len(), 2);
    assert_eq!((g.children[0].w, g.children[0].y), (100.0, 100.0));
    assert!(((g.children[1].x + g.children[1].w) - (g.x + g.w)).abs() < 0.01);
    assert_eq!(b.out("With ActivePresentation.Slides(1).Shapes(\"Pair\")\nDebug.Print .GroupItems.Count & .GroupItems(2).Name\n.Ungroup\nEnd With\nDebug.Print ActivePresentation.Slides(1).Shapes.Count"), ["2B2", " 3"]);
    let p = b.run(r#"
Dim c As Shape
With ActivePresentation.Slides(1).Shapes
Set c = .AddConnector(msoConnectorElbow, 0, 0, 10, 10)
c.ConnectorFormat.BeginConnect .Item("B1"), 4
c.ConnectorFormat.EndConnect .Item("B3"), 2
c.Line.EndArrowheadStyle = msoArrowheadTriangle
End With"#);
    let c = p.slides[0].elements.last().unwrap();
    let conn = c.conn.as_ref().unwrap();
    assert_eq!((conn.start.as_ref().unwrap().site, conn.end.as_ref().unwrap().site), (3, 1));
    assert_ne!(c.arrow.as_ref().unwrap().head, "");
}

#[test]
fn tables() {
    let mut b = Bench::new();
    let p = b.run(r#"
Dim t As Table, r As Integer, c As Integer
Set t = ActivePresentation.Slides.Add(1, ppLayoutBlank).Shapes.AddTable(3, 4, 40, 40, 600, 150).Table
For r = 1 To t.Rows.Count
    For c = 1 To t.Columns.Count
        With t.Cell(r, c).Shape
            .TextFrame.TextRange.Text = r & "-" & c
            If r = 1 Then .Fill.ForeColor.RGB = RGB(0, 112, 192)
        End With
    Next c
Next r
t.Columns(1).Width = 200
t.Rows.Add
t.Rows(4).Cells(1).Shape.TextFrame.TextRange.Text = "Total"
t.Cell(4, 1).Merge t.Cell(4, 3)
t.Columns(2).Delete
t.Cell(1, 1).Borders(ppBorderBottom).Weight = 2.5"#);
    let e = &p.slides[0].elements[0];
    let t = e.table.as_ref().unwrap();
    assert_eq!((t.rows.len(), t.col_widths.len(), t.col_widths[0]), (4, 3, 200.0));
    assert_eq!(t.rows[3][0].plain(), "Total");
    assert_eq!((t.rows[3][0].grid_span, t.rows[3][1].h_merge, t.rows[3][2].h_merge), (2, true, false));
    assert_eq!(t.rows[2][1].plain(), "3-3");
    assert!(t.rows[0][1].fill.is_some() && t.rows[1][1].fill.is_none());
    assert_eq!(t.rows[0][0].borders.as_ref().unwrap().b.as_ref().unwrap().width, 2.5);
    assert_eq!(t.rows[1][0].borders.as_ref().unwrap().t.as_ref().unwrap().width, 2.5);
    assert!((e.w - t.col_widths.iter().sum::<f64>()).abs() < 0.01);
}

#[test]
fn find_replace_everywhere() {
    let mut b = Bench::new();
    let p = b.run(r#"
Dim s As Slide, sh As Shape, f As TextRange
With ActivePresentation.Slides.Add(1, ppLayoutText)
.Shapes(1).TextFrame.TextRange.Text = "The old name"
.Shapes(2).TextFrame.TextRange.Text = "old one, old two"
End With
For Each s In ActivePresentation.Slides
    For Each sh In s.Shapes
        If sh.HasTextFrame Then
            If sh.TextFrame.HasText Then
                Set f = sh.TextFrame.TextRange.Replace("old", "new")
                Do While Not f Is Nothing
                    f.Font.Underline = True
                    Set f = sh.TextFrame.TextRange.Replace("old", "new", f.Start + f.Length)
                Loop
            End If
        End If
    Next
Next"#);
    let e = &p.slides[0].elements;
    assert_eq!((e[0].plain_text(), e[1].plain_text()), ("The new name".into(), "new one, new two".into()));
    assert!(e[1].text.as_ref().unwrap().paragraphs[0].runs[0].underline);
}

#[test]
fn show_settings_and_extras() {
    let mut b = Bench::new();
    let p = b.run(r#"
Dim s As Slide
For i = 1 To 3: ActivePresentation.Slides.Add i, ppLayoutTitleOnly: Next
For Each s In ActivePresentation.Slides
    With s.SlideShowTransition
        .EntryEffect = ppEffectFade
        .AdvanceOnTime = msoTrue
        .AdvanceTime = 5
    End With
    s.HeadersFooters.Footer.Visible = msoTrue
    s.HeadersFooters.Footer.Text = "Secret"
    s.HeadersFooters.SlideNumber.Visible = msoTrue
Next
ActivePresentation.SectionProperties.AddBeforeSlide 1, "Intro"
ActivePresentation.SectionProperties.AddBeforeSlide 3, "End"
ActivePresentation.Slides(2).SlideShowTransition.Hidden = msoTrue
ActivePresentation.Slides(1).FollowMasterBackground = msoFalse
ActivePresentation.Slides(1).Background.Fill.ForeColor.RGB = RGB(1, 2, 3)
ActivePresentation.Slides(1).Comments.Add 10, 10, "Kim", "K", "Check this"
ActivePresentation.BuiltInDocumentProperties("Title") = "My deck"
With ActivePresentation.Slides(1).Shapes(1)
    .ActionSettings(ppMouseClick).Action = ppActionNextSlide
    .AnimationSettings.Animate = msoTrue
    .AnimationSettings.EntryEffect = ppEffectFlyFromLeft
End With
With ActivePresentation.Slides(2).Shapes(1)
    .TextFrame.TextRange.Text = "Visit"
    .TextFrame.TextRange.ActionSettings(ppMouseClick).Hyperlink.Address = "https://example.com"
    ActivePresentation.Slides(2).TimeLine.MainSequence.AddEffect .Duplicate(1), msoAnimEffectFade, , msoAnimTriggerAfterPrevious
End With"#);
    let t = p.slides[0].transition.as_ref().unwrap();
    assert_eq!((t.kind.as_str(), t.advance_after), ("fade", Some(5.0)));
    assert!(p.slides[1].hidden);
    assert_eq!(p.sections.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["Intro", "End"]);
    assert!(matches!(&p.slides[0].background, Some(Fill::Solid { color, .. }) if color.eq_ignore_ascii_case("#010203")));
    assert_eq!(p.slides[0].comments[0].text, "Check this");
    assert_eq!(p.meta.title, "My deck");
    assert!(p.slides[2].elements.iter().any(|e| e.placeholder.as_deref() == Some("footer") && e.plain_text() == "Secret"));
    let e = &p.slides[0].elements[0];
    assert_eq!((e.link.as_deref(), e.anim[0].effect.as_str()), (Some("#next"), "fly"));
    let e = &p.slides[1].elements;
    assert_eq!(e[0].text.as_ref().unwrap().paragraphs[0].runs[0].link.as_deref(), Some("https://example.com"));
    assert!(e.iter().any(|e| e.anim.first().is_some_and(|a| a.effect == "fade" && a.trigger == "after")));
}

#[test]
fn selection_charts_and_pictures() {
    let mut b = Bench::new();
    b.run("ActivePresentation.Slides.Add 1, ppLayoutBlank\nWith ActivePresentation.Slides(1).Shapes\n.AddTextbox(1, 0, 0, 100, 30).TextFrame.TextRange = \"Pick me\"\n.Item(1).Select\nEnd With");
    assert_eq!(b.out("With ActiveWindow.Selection\nIf .Type = ppSelectionShapes Then Debug.Print .ShapeRange.Count & .ShapeRange(1).TextFrame.TextRange.Text\nEnd With\nActiveWindow.Selection.ShapeRange.Fill.ForeColor.RGB = vbYellow"), ["1Pick me"]);
    let p = b.run(r#"
With ActivePresentation.Slides(1).Shapes.AddChart2(-1, xlPie).Chart
    .HasTitle = True
    .ChartTitle.Text = "Share"
    .SeriesCollection(1).Values = Array(1, 2)
    .SeriesCollection(1).XValues = Array("a", "b")
    .HasLegend = False
End With"#);
    let c = p.slides[0].elements[1].chart.as_ref().unwrap();
    assert_eq!((c.kind.as_str(), c.title.as_str(), c.legend.as_str(), c.series[0].values.len(), c.categories.len()), ("pie", "Share", "none", 2, 2));
    b.answers.push_back(json!({ "src": "data:image/png;base64,AA==", "width": 400, "height": 200 }));
    let p = b.run("ActivePresentation.Slides(1).Shapes.AddPicture(\"C:\\logo.png\", False, True, 5, 6, 150).Name = \"Logo\"");
    assert_eq!(b.asked.last().unwrap()["kind"], "picture");
    let e = p.slides[0].elements.last().unwrap();
    assert_eq!((e.name.as_str(), e.w, e.h), ("Logo", 150.0, 75.0));
    let err = b.go("ActivePresentation.Slides(1).Shapes.AddMediaObject2 \"a.mp4\"").unwrap_err();
    assert!(err.contains("line 2"), "{err}");
    let err = b.go("ActivePresentation.Slides(9).Delete").unwrap_err();
    assert!(err.contains("line 2"), "{err}");
}

#[test]
fn a_see_through_gradient() {
    let mut b = Bench::new();
    let out = b.out("ActivePresentation.Slides.Add 1, ppLayoutBlank\nWith ActivePresentation.Slides(1).Shapes.AddShape(msoShapeOval, 10, 10, 50, 50).Fill\n.TwoColorGradient msoGradientHorizontal, 1\n.Transparency = 0.5\nDebug.Print .Transparency\nEnd With");
    assert_eq!(out, [" 0.5"]);
}

#[test]
fn masters_and_layouts() {
    let mut b = Bench::new();
    let p = b.run("ActivePresentation.Slides.Add 1, ppLayoutText\nActivePresentation.Slides.Add 2, ppLayoutText\nDebug.Print ActivePresentation.SlideMaster.CustomLayouts.Count; ActivePresentation.Designs.Count\nDebug.Print ActivePresentation.SlideMaster.Shapes.Count; ActivePresentation.SlideMaster.CustomLayouts(2).Shapes(1).Name");
    assert_eq!(b.output.trim(), "9  1 \n 5 Title");
    // Only looked at: nothing changed.
    assert_eq!(*b.host.page_pres(), Pres { slides: p.slides.clone(), ..b.host.page_pres().clone().into_owned() });
    assert!(b.host.page_pres().layouts.is_empty());
    // A title moved on the layout moves on the slides that use it; one moved by hand stays.
    let p = b.run(
        "ActivePresentation.Slides(2).Shapes(1).Left = 5
With ActivePresentation.SlideMaster.CustomLayouts(2)
  .Shapes(1).Left = 100
  .Shapes(1).TextFrame.TextRange.Font.Size = 50
  .Name = \"Mine\"
  .Shapes.AddShape msoShapeRectangle, 0, 0, 960, 10
  .Background.Fill.ForeColor.RGB = RGB(1, 2, 3)
End With
ActivePresentation.SlideMaster.TextStyles(ppBodyStyle).Levels(1).Font.Bold = True",
    );
    assert_eq!((p.slides[0].elements[0].x, p.slides[1].elements[0].x), (100.0, 5.0));
    assert_eq!(p.slides[1].elements[0].text.as_ref().unwrap().paragraphs[0].runs[0].size, 50.0);
    assert!(p.slides[0].elements[1].text.as_ref().unwrap().paragraphs[0].runs[0].bold);
    let l = p.layouts.iter().find(|l| l.name == "Mine").unwrap();
    assert_eq!(l.background, Some(Fill::solid("#010203")));
    assert!(l.elements.iter().any(|e| e.placeholder.is_none() && e.h == 10.0));
    assert_eq!(b.host.page_pres().layouts.len(), 9);
    // New ones.
    let out = b.out(
        "Dim l, d
Set l = ActivePresentation.SlideMaster.CustomLayouts(2).Duplicate
l.Name = \"Second\"
l.MoveTo 1
Debug.Print ActivePresentation.SlideMaster.CustomLayouts(1).Name; l.Index
ActivePresentation.Slides.AddSlide 3, l
Debug.Print ActivePresentation.Slides(3).CustomLayout.Name; ActivePresentation.Slides(3).Layout; ActivePresentation.Slides(3).Shapes(1).Left
On Error Resume Next
l.Delete
Debug.Print Err.Number <> 0
On Error GoTo 0
Set d = ActivePresentation.Designs.Add(\"Other\")
Debug.Print d.Name; d.SlideMaster.CustomLayouts.Count; ActivePresentation.Designs.Count
ActivePresentation.Slides(3).Design = d
Debug.Print ActivePresentation.Slides(3).Design.Name
d.SlideMaster.Theme.ThemeColorScheme(msoThemeAccent1).RGB = vbRed
Debug.Print ActivePresentation.SlideMaster.Theme.ThemeColorScheme(msoThemeAccent1).RGB = vbRed; d.SlideMaster.Theme.ThemeColorScheme(msoThemeAccent1).RGB = vbRed
ActivePresentation.Slides(1).Design.Name = \"First\"
Debug.Print ActivePresentation.SlideMaster.Name
ActivePresentation.NotesMaster.HeadersFooters.Header.Text = \"Top\"
ActivePresentation.HandoutMaster.HeadersFooters.SlideNumber.Visible = msoFalse",
    );
    assert_eq!(out, ["Second 1 ", "Second 2  100 ", "True", "Other 9  2 ", "Other", "FalseTrue", "First"]);
    let p = &b.host.pres;
    assert_eq!(p.notes_master.as_ref().unwrap().header, "Top");
    assert!(!p.handout_master.as_ref().unwrap().number);
}

#[test]
fn effects_and_clicks() {
    let mut b = Bench::new();
    let out = b.out(
        "Dim s, a, c, e, q, t
Set s = ActivePresentation.Slides.Add(1, ppLayoutBlank)
Set a = s.Shapes.AddShape(msoShapeRectangle, 10, 10, 50, 50)
Set c = s.Shapes.AddShape(msoShapeOval, 100, 10, 50, 50)
Set e = s.TimeLine.MainSequence.AddEffect(a, msoAnimEffectWheel)
e.EffectParameters.Amount = 4
Set e = s.TimeLine.MainSequence.AddEffect(a, msoAnimEffectFly, , msoAnimTriggerAfterPrevious)
e.EffectParameters.Direction = msoAnimDirectionLeft
e.Exit = msoTrue
e.Timing.RepeatCount = 3: e.Timing.AutoReverse = True: e.Timing.Accelerate = 0.25
Set e = s.TimeLine.MainSequence.AddEffect(c, msoAnimEffectSpin, , , 1)
e.EffectParameters.Amount = 180
Debug.Print e.Index; s.TimeLine.MainSequence(2).EffectType; s.TimeLine.MainSequence(3).EffectType; s.TimeLine.MainSequence(3).EffectParameters.Direction
Set q = s.TimeLine.InteractiveSequences.Add
Set t = q.AddEffect(c, msoAnimEffectPathDown, trigger:=msoAnimTriggerOnShapeClick)
t.Timing.TriggerShape = a
q.AddEffect c, msoAnimEffectFade, trigger:=msoAnimTriggerWithPrevious
Debug.Print q.Count; s.TimeLine.InteractiveSequences.Count; s.TimeLine.InteractiveSequences(1)(1).Timing.TriggerShape.Name = a.Name; s.TimeLine.MainSequence.Count
Debug.Print t.EffectType = msoAnimEffectPathDown; t.Behaviors(1).MotionEffect.Path
Set e = s.TimeLine.MainSequence.AddEffect(a, msoAnimEffectCustom)
e.Behaviors(1).MotionEffect.Path = \"M 0 0 L 0.5 0.25\"
a.ActionSettings(ppMouseOver).Action = ppActionNextSlide
a.ActionSettings(ppMouseClick).Hyperlink.Address = \"https://example.com\"
a.ActionSettings(ppMouseClick).Hyperlink.ScreenTip = \"Go\"
Debug.Print a.ActionSettings(2).Action; a.ActionSettings(1).Action; a.ActionSettings(1).Hyperlink.ScreenTip
s.SlideShowTransition.EntryEffect = ppEffectCoverRightDown
Debug.Print s.SlideShowTransition.EntryEffect = ppEffectCoverRightDown
Set e = s.TimeLine.MainSequence.ConvertToTextUnitEffect(s.TimeLine.MainSequence(2), msoAnimTextUnitEffectByWord)
Debug.Print e.EffectInformation.TextUnitEffect",
    );
    assert_eq!(out, [" 1  21  2  4 ", " 2  1 True 3 ", "TrueM 0 0 L 0 0.2963", " 1  7 Go", "True", " 2"]);
    let s = &b.host.pres.slides[0];
    let (a, c) = (&s.elements[0], &s.elements[1]);
    assert_eq!((a.anim[0].option.as_str(), a.anim[1].kind.as_str(), a.anim[1].dir.as_str(), a.anim[1].repeat, a.anim[1].reverse, a.anim[1].accel), ("4", "exit", "l", 3.0, true, 0.25));
    assert_eq!((a.anim[2].kind.as_str(), a.anim[2].path.as_str()), ("path", "M 0 0 L 480 135"));
    assert_eq!((c.anim[0].effect.as_str(), c.anim[0].amount), ("spin", 180.0));
    assert!(c.anim[1].on_click == a.id && c.anim[2].on_click == a.id);
    assert_eq!((a.hover.as_deref(), a.link.as_deref(), a.link_tip.as_str()), (Some("#next"), Some("https://example.com"), "Go"));
    assert_eq!((s.transition.as_ref().unwrap().kind.as_str(), s.transition.as_ref().unwrap().dir.as_str()), ("cover", "dr"));
}

#[test]
fn drawings_clips_and_diagrams() {
    let mut b = Bench::new();
    b.answers.push_back(json!({ "name": "song.mp3", "data": "SUQz" }));
    b.answers.push_back(json!({ "src": "data:image/png;base64,AA==", "width": 10, "height": 10 }));
    let out = b.out(
        "Dim s, f, g, m, d, n
Set s = ActivePresentation.Slides.Add(1, ppLayoutBlank)
With s.Shapes.BuildFreeform(msoEditingCorner, 10, 10)
  .AddNodes msoSegmentLine, msoEditingAuto, 110, 10
  .AddNodes msoSegmentLine, msoEditingAuto, 110, 60
  .AddNodes msoSegmentLine, msoEditingAuto, 10, 10
  Set f = .ConvertToShape
End With
Debug.Print f.Type = msoFreeform; f.Width; f.Height; f.Nodes.Count; f.Nodes(3).Points(1, 2)
f.Nodes.SetPosition 3, 210, 110
Debug.Print f.Width; f.Height
Set m = s.Shapes.AddMediaObject2(\"C:\\a\\song.mp3\", False, True, 5, 5)
m.MediaFormat.Volume = 0.5
m.AnimationSettings.PlaySettings.PlayOnEntry = True
Debug.Print m.MediaType = ppMediaTypeSound; m.Width
Set d = s.Shapes.AddSmartArt(Application.SmartArtLayouts(\"Basic Process\"), 0, 0, 400, 200)
Do While d.SmartArt.AllNodes.Count > 1: d.SmartArt.AllNodes(1).Delete: Loop
Set n = d.SmartArt.AllNodes(1)
n.TextFrame2.TextRange.Text = \"One\"
n.AddNode(msoSmartArtNodeAfter).TextFrame2.TextRange.Text = \"Two\"
n.AddNode(msoSmartArtNodeBelow).TextFrame2.TextRange.Text = \"Under\"
Debug.Print d.HasSmartArt; d.SmartArt.AllNodes.Count; d.SmartArt.Nodes.Count; d.SmartArt.AllNodes(2).Level; d.SmartArt.AllNodes(2).ParentNode.TextFrame2.TextRange.Text; d.SmartArt.Layout.Name
f.Fill.UserPicture \"C:\\a\\wood.png\"
Debug.Print f.Fill.Type = msoFillPicture
f.Fill.ForeColor.RGB = vbRed: f.Fill.BackColor.RGB = vbBlue: f.Fill.TwoColorGradient msoGradientVertical, 1
Debug.Print f.Fill.GradientStops.Count; f.Fill.ForeColor.RGB = vbRed; f.Fill.BackColor.RGB = vbBlue
f.Fill.GradientStops.Insert vbGreen, 0.5
Debug.Print f.Fill.GradientStops(2).Color.RGB = vbGreen
f.Fill.Patterned msoPatternDarkHorizontal
Debug.Print f.Fill.Pattern = msoPatternDarkHorizontal
f.ThreeD.BevelTopType = msoBevelAngle: f.ThreeD.RotationX = 20
f.Visible = msoFalse
Debug.Print f.ThreeD.BevelTopType = msoBevelAngle; f.ThreeD.RotationX; f.Visible",
    );
    assert_eq!(out, ["True 100  50  4  60 ", " 200  100 ", "True 64 ", "-1  3  2  2 OneBasic Process", "True", " 2 TrueTrue", "True", "True", "True 20  0"]);
    assert_eq!(b.asked[0]["kind"], "bytes");
    assert_eq!(b.asked[1]["path"], "C:\\a\\wood.png");
    let s = &b.host.pres.slides[0];
    assert_eq!(s.elements[1].media.as_ref().map(|m| (m.kind.as_str(), m.volume, m.autoplay)), Some(("audio", 0.5, true)));
    assert!(!s.elements[2].children.is_empty());
    assert!(s.elements[0].invisible && matches!(&s.elements[0].fill, Some(Fill::Pattern { pattern, .. }) if pattern == "dkHorz"));
}

#[test]
fn files_properties_and_shows() {
    let mut b = Bench::new();
    let other = slidecore::layouts::from_outline("One\n\tA\nTwo\n\tB\nThree\n\tC", "en", None);
    let bytes = slidecore::export(&other, "pptx").unwrap();
    let data = slidecore::util::b64_encode(&bytes);
    b.answers.extend([json!({ "name": "o.pptx", "data": data }), json!(true), json!(true), json!(true), json!(true), json!({ "name": "o.pptx", "data": data })]);
    let out = b.out(
        "Dim s
ActivePresentation.Slides.Add 1, ppLayoutTitle
Debug.Print ActivePresentation.Slides.InsertFromFile(\"C:\\a\\o.pptx\", 1, 2, 3)
Debug.Print ActivePresentation.Slides.Count; ActivePresentation.Slides(2).Shapes(1).TextFrame.TextRange.Text
Set s = ActivePresentation.Slides(2)
s.Export \"C:\\a\\s.png\", \"PNG\", 640, 360
ActivePresentation.Export \"C:\\a\\all\", \"JPG\"
s.Shapes(1).Export \"C:\\a\\shape.png\", ppShapeFormatPNG
ActivePresentation.CreateVideo \"C:\\a\\film.mp4\", , 2, 1080, 30
ActivePresentation.ApplyTemplate \"C:\\a\\o.pptx\"
ActivePresentation.CustomDocumentProperties.Add \"Client\", False, msoPropertyTypeString, \"Ann\"
ActivePresentation.CustomDocumentProperties.Add \"Count\", False, msoPropertyTypeNumber, 12
Debug.Print ActivePresentation.CustomDocumentProperties(\"client\").Value; ActivePresentation.CustomDocumentProperties(\"Count\").Value + 1
s.Tags.Add \"Kind\", \"x\": ActivePresentation.Tags.Add \"A\", \"1\": s.Shapes(1).Tags.Add \"B\", \"2\"
Debug.Print s.Tags(\"KIND\"); ActivePresentation.Tags.Name(1); s.Shapes(1).Tags.Value(1)
With ActivePresentation.SlideShowSettings
  .StartingSlide = 2: .EndingSlide = 3: .ShowType = ppShowTypeKiosk
  .NamedSlideShows.Add \"Short\", Array(s.SlideID)
  Debug.Print .RangeType; .NamedSlideShows(\"short\").Count
End With
ActivePresentation.Fonts.Replace ActivePresentation.Fonts(1).Name, \"Verdana\"
Debug.Print ActivePresentation.Fonts(1).Name
s.NotesPage.Shapes.Placeholders(2).TextFrame.TextRange.Text = \"Say it\"
s.NotesPage.Shapes.Placeholders(2).TextFrame.TextRange.Words(1).Font.Bold = True
s.Shapes(2).TextFrame2.Column.Number = 2
s.Shapes(2).TextFrame.Ruler.TabStops.Add ppTabStopRight, 100
Debug.Print s.Shapes(2).TextFrame2.Column.Number; s.Shapes(2).TextFrame.Ruler.TabStops(1).Position",
    );
    assert_eq!(out, [" 2 ", " 3 Two", "Ann 13 ", "xA2", " 2  1 ", "Verdana", " 2  100"]);
    let kinds: Vec<&str> = b.asked.iter().map(|a| a["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["bytes", "exportSlides", "exportSlides", "exportSlides", "video", "bytes"]);
    let p = &b.host.pres;
    assert_eq!((p.slides[1].tags[0][1].as_str(), p.tags[0][0].as_str()), ("x", "A"));
    assert_eq!(p.show.as_ref().map(|s| (s.from, s.to, s.kind.as_str())), Some((2, 3, "kiosk")));
    assert!(p.slides[1].notes == "Say it" && p.slides[1].notes_body.is_some());
}

#[test]
fn a_file_as_an_object() {
    let mut b = Bench::new();
    b.answers.push_back(json!({ "name": "notes.txt", "data": "aGk=" }));
    let p = b.run("ActivePresentation.Slides.Add 1, ppLayoutBlank\nActivePresentation.Slides(1).Shapes.AddOLEObject Left:=5, Top:=6, Width:=80, Height:=70, FileName:=\"C:\\a\\notes.txt\", Link:=msoFalse, DisplayAsIcon:=msoTrue");
    let e = p.slides[0].elements.last().unwrap();
    assert_eq!((e.kind.as_str(), e.file.as_str(), e.x, e.w), ("object", "notes.txt", 5.0, 80.0));
    assert!(b.go("ActivePresentation.Slides(1).Shapes.AddOLEObject 1, 1, 50, 50, \"Excel.Sheet\"").is_err());
}
