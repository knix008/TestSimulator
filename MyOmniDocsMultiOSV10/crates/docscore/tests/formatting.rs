//! The finer formatting (fmtx.rs, pagex.rs, objx.rs) through every file format that can hold it.

use docscore::fmtx::{CharX, ParaX};
use docscore::model::*;
use docscore::objx::{CellX, ImageX, TableX};
use docscore::pagex::*;

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

fn run(text: &str, x: CharX) -> Inline {
    Inline::Text(TextRun { text: text.into(), marks: Marks { x, ..Default::default() } })
}

/// What other programs read: the words of the format alone.
fn others(doc: &Document, format: &str) -> Document {
    docscore::import(&format!("a.{format}"), &docscore::export_words(doc, format).unwrap()).unwrap()
}

fn back(doc: &Document, format: &str) -> Document {
    let bytes = docscore::export(doc, format).unwrap_or_else(|e| panic!("{format}: {e}"));
    let out = docscore::import(&format!("a.{format}"), &bytes).unwrap_or_else(|e| panic!("{format}: {e}"));
    if format.starts_with("hwp") { korean(out) } else { out }
}

/// Back from an .odt that another program saved: without the attributes only this one writes.
fn odt_of_others(doc: &Document) -> Document {
    let bytes = docscore::export_words(doc, "odt").unwrap();
    let mut zip = docscore::util::ZipIn::open(&bytes).unwrap();
    let mut out = docscore::util::ZipOut::new();
    for name in zip.names() {
        if name.ends_with(".xml") {
            let text = zip.text(&name).unwrap().replace(docscore::graphics::NS_OMD, "urn:gone");
            let mut kept = String::new();
            let mut rest = text.as_str();
            while let Some(at) = rest.find(" omd:") {
                kept.push_str(&rest[..at]);
                let value = &rest[at + rest[at..].find("=\"").unwrap() + 2..];
                rest = &value[value.find('"').unwrap() + 1..];
            }
            kept.push_str(rest);
            assert!(!kept.contains(" omd:"));
            out.add_text(&name, &kept).unwrap();
        } else {
            let bytes = zip.bytes(&name).unwrap();
            out.add(&name, &bytes, name == "mimetype").unwrap();
        }
    }
    docscore::import("a.odt", &out.finish().unwrap()).unwrap()
}

/// Lines as thick as the 16 widths of the Korean formats allow, named by the nearest half point.
fn half_points(line: &mut String) {
    let Some((w, rest)) = line.split_once("pt ") else { return };
    *line = format!("{}pt {rest}", ((w.parse::<f32>().unwrap() * 2.0).round() / 2.0).max(0.5));
}

fn korean(mut doc: Document) -> Document {
    half_points(&mut doc.look.page_border);
    doc.page.x.borders.iter_mut().for_each(half_points);
    for b in &mut doc.blocks {
        match b {
            Block::Paragraph(p) => {
                half_points(&mut p.border);
                p.x.borders.iter_mut().for_each(half_points);
                for i in &mut p.inlines {
                    if let Inline::Text(r) = i {
                        half_points(&mut r.marks.x.border);
                    }
                }
            }
            Block::Table(t) => t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| half_points(&mut c.x.diagonal_down)),
            _ => {}
        }
    }
    doc
}

fn letters() -> Vec<(&'static str, Marks)> {
    let x = |x: CharX| Marks { x, ..Default::default() };
    vec![
        ("narrow", x(CharX { scale: 80.0, ..Default::default() })),
        ("raised", x(CharX { rise: 3.0, ..Default::default() })),
        ("lowered", x(CharX { rise: -2.0, ..Default::default() })),
        ("dotted", x(CharX { emphasis: "dot".into(), ..Default::default() })),
        ("circled", x(CharX { emphasis: "circle".into(), ..Default::default() })),
        ("framed", x(CharX { border: "0.5pt solid #ff0000".into(), ..Default::default() })),
        ("unseen", x(CharX { hidden: true, ..Default::default() })),
        ("twice", Marks { strike: true, x: CharX { double_strike: true, ..Default::default() }, ..Default::default() }),
        ("redline", Marks { underline: "double".into(), x: CharX { line_color: "#ff0000".into(), ..Default::default() }, ..Default::default() }),
        ("두글꼴two", Marks { font: "Arial".into(), x: CharX { asian_font: "Batang".into(), ..Default::default() }, ..Default::default() }),
        ("unchecked", x(CharX { lang: "zxx".into(), ..Default::default() })),
    ]
}

fn letters_doc() -> Document {
    let mut doc = Document::new();
    doc.blocks = letters()
        .into_iter()
        .map(|(text, marks)| Block::Paragraph(Paragraph { style: "p".into(), inlines: vec![Inline::text("a "), Inline::Text(TextRun { text: text.into(), marks }), Inline::text(" z")], ..Default::default() }))
        .collect();
    doc
}

/// The marks of the run that holds `text`.
fn marks_of(doc: &Document, text: &str) -> Option<Marks> {
    doc.paragraphs().iter().flat_map(|p| &p.inlines).find_map(|i| if let Inline::Text(r) = i { r.text.contains(text).then(|| r.marks.clone()) } else { None })
}

fn check_letters(format: &str, but: &[&str]) {
    same_letters(format, back(&letters_doc(), format), but);
}

fn same_letters(format: &str, out: Document, but: &[&str]) {
    let mut wrong = Vec::new();
    for (text, want) in letters().into_iter().filter(|(t, _)| !but.contains(t)) {
        let got = marks_of(&out, text);
        // (A file may name the document's own font and size on every run.)
        let same = got.as_ref().is_some_and(|g| g.x == want.x && g.underline == want.underline && g.strike == want.strike);
        if !same {
            wrong.push(format!("{text}: {:?}", got.map(|g| (g.x, g.underline, g.strike, g.font))));
        }
    }
    assert!(wrong.is_empty(), "{format}:\n{}", wrong.join("\n"));
}

fn paragraphs() -> Vec<(&'static str, Paragraph)> {
    let p = |x: ParaX| Paragraph { x, ..Default::default() };
    let line = "1pt solid #ff0000".to_string();
    vec![
        ("exact", p(ParaX { line_rule: "exact".into(), line_pt: 20.0, ..Default::default() })),
        ("least", p(ParaX { line_rule: "atLeast".into(), line_pt: 24.0, ..Default::default() })),
        ("sides", p(ParaX { borders: vec![line.clone(), String::new(), "1.5pt double #0000ff".into(), String::new()], ..Default::default() })),
        ("around", Paragraph { border: "1pt dashed #008000".into(), ..Default::default() }),
        ("level", p(ParaX { outline: 2, ..Default::default() })),
        ("alone", p(ParaX { widows: true, ..Default::default() })),
        ("uncounted", p(ParaX { no_line_numbers: true, ..Default::default() })),
        ("whole", p(ParaX { no_hyphens: true, ..Default::default() })),
        ("close", p(ParaX { contextual: true, ..Default::default() })),
        ("letters", p(ParaX { breaks: "letter".into(), ..Default::default() })),
        ("middle", p(ParaX { valign: "center".into(), ..Default::default() })),
        ("spread", Paragraph { align: "distribute".into(), ..Default::default() }),
    ]
}

fn paragraphs_doc() -> Document {
    let mut doc = Document::new();
    doc.blocks = paragraphs().into_iter().map(|(text, p)| Block::Paragraph(Paragraph { style: "p".into(), inlines: vec![Inline::text(text)], ..p })).collect();
    doc
}

fn check_paragraphs(format: &str, but: &[&str]) {
    same_paragraphs(format, back(&paragraphs_doc(), format), but);
}

fn same_paragraphs(format: &str, out: Document, but: &[&str]) {
    let list = out.paragraphs();
    let mut wrong = Vec::new();
    for (text, want) in paragraphs().into_iter().filter(|(t, _)| !but.contains(t)) {
        let Some(got) = list.iter().find(|p| p.plain() == text) else {
            wrong.push(format!("{text}: gone"));
            continue;
        };
        if got.x != want.x || got.border != want.border || got.align != want.align {
            wrong.push(format!("{text}: {:?} {} {}", got.x, got.border, got.align));
        }
    }
    assert!(wrong.is_empty(), "{format}:\n{}", wrong.join("\n"));
}

#[test]
fn letters_survive() {
    check_letters("odocx", &[]);
    check_letters("html", &[]);
    check_letters("docx", &[]);
    check_letters("odt", &[]);
    // (The Korean formats have no hidden letters, no circles over them and no "do not check".)
    check_letters("rtf", &[]);
    check_letters("doc", &[]);
    for format in ["hwpx", "hwp"] {
        check_letters(format, &["unseen", "unchecked", "circled"]);
    }
    same_letters("odt of others", odt_of_others(&letters_doc()), &[]);
}

#[test]
fn paragraphs_survive() {
    check_paragraphs("odocx", &[]);
    check_paragraphs("html", &[]);
    check_paragraphs("docx", &[]);
    check_paragraphs("odt", &[]);
    check_paragraphs("rtf", &["letters"]);
    check_paragraphs("doc", &["letters"]);
    // (Their "at least" measures by the letters: tests/hwplook.rs.)
    check_paragraphs("hwpx", &["whole", "close", "least"]);
    check_paragraphs("hwp", &["whole", "close", "uncounted", "least"]);
    // (OpenDocument has no place for where Korean breaks, nor for the level of a plain paragraph.)
    same_paragraphs("odt of others", odt_of_others(&paragraphs_doc()), &["letters", "whole", "level"]);
}

fn sections_doc() -> Document {
    let mut doc = Document::new();
    doc.header = vec![Block::para("p", "First head")];
    doc.footer = vec![Block::para("p", "Foot")];
    let mut one = PageSetup::a4();
    one.x = PageX { gutter: 10.0, valign: "center".into(), number_format: "lower-roman".into(), ..Default::default() };
    let mut two = PageSetup { columns: 2, start_number: 5, ..PageSetup::a4() };
    two.x = PageX {
        restart: true,
        starts_on: "odd".into(),
        columns: vec![[100.0, 10.0], [50.0, 0.0]],
        borders: vec!["1pt solid #ff0000".into(), String::new(), "1pt solid #ff0000".into(), String::new()],
        border_pages: "first".into(),
        lines: Some(LineNumbers { step: 5, start: 11, restart: "section".into(), distance: 12.0 }),
        own: Some(Box::new(SectionParts { header: Some(vec![Block::para("p", "Second head")]), ..Default::default() })),
        ..Default::default()
    };
    doc.page = two;
    doc.blocks = vec![Block::para("p", "one"), Block::SectionBreak { page: one }, Block::para("p", "two")];
    doc
}

#[test]
fn sections_survive_word_and_the_editor() {
    let doc = sections_doc();
    for format in ["odocx", "docx", "odt", "rtf", "doc"] {
        let out = back(&doc, format);
        assert_eq!(out.header, doc.header, "{format}");
        assert_eq!(out.footer, doc.footer, "{format}");
        let (Block::SectionBreak { page: got }, Block::SectionBreak { page: want }) = (&out.blocks[1], &doc.blocks[1]) else { panic!("{format}: {:?}", out.blocks) };
        assert_eq!(got.x, want.x, "{format}");
        let mut x = out.page.x.clone();
        for (a, b) in x.columns.iter_mut().flatten().zip([100.0, 10.0, 50.0, 0.0]) {
            assert!((*a - b).abs() < 0.1, "{format}: {a}");
            *a = b;
        }
        assert_eq!(x, doc.page.x, "{format}");
        assert_eq!(out.page.start_number, 5);
    }
    // The Korean formats: no vertical place of the text, no borders on the first page only.
    let mut numbered = doc.clone();
    numbered.footer = vec![Block::Paragraph(Paragraph { inlines: vec![Inline::Field { field: "page".into() }], ..Paragraph::text("p", "") })];
    for format in ["hwpx", "hwp"] {
        let out = back(&numbered, format);
        assert_eq!((out.page.x.number_format.as_str(), &out.page.x.own.as_ref().unwrap().footer), ("", &None), "{format}");
        assert_eq!((out.header.len(), out.footer.len()), (1, 1), "{format}");
        assert_eq!((out.paragraphs()[0].plain(), docscore::to_html(&out).contains("First head")), ("one".to_string(), false), "{format}");
        let Block::SectionBreak { page } = &out.blocks[1] else { panic!("{format}: {:?}", out.blocks) };
        assert_eq!((page.x.gutter, page.x.number_format.as_str(), page.columns), (10.0, "lower-roman", 1), "{format}");
        let x = &out.page.x;
        assert_eq!((out.page.start_number, x.restart, x.starts_on.as_str(), &x.borders), (5, true, "odd", &doc.page.x.borders), "{format}");
        assert!((x.columns[0][0] - 100.0).abs() < 0.2 && (x.columns[1][0] - 50.0).abs() < 0.2, "{format}: {:?}", x.columns);
        let Some(Block::Paragraph(head)) = x.own.as_ref().and_then(|o| o.header.as_ref()).map(|h| &h[0]) else { panic!("{format}: {:?}", x.own) };
        assert_eq!(head.plain(), "Second head");
        if format == "hwpx" {
            assert_eq!(x.lines, doc.page.x.lines);
        }
    }
    // What OpenDocument says itself.
    let out = odt_of_others(&doc);
    assert_eq!((&out.header, &out.page.x.own, out.page.start_number, out.page.x.restart), (&doc.header, &doc.page.x.own, 5, true));
    assert!((out.page.x.columns[0][0] - 100.0).abs() < 1.0, "{:?}", out.page.x.columns);
    assert_eq!(out.page.x.borders, doc.page.x.borders);
    let Block::SectionBreak { page } = &out.blocks[1] else { panic!("{:?}", out.blocks) };
    assert_eq!((page.x.gutter, page.x.number_format.as_str()), (10.0, "lower-roman"));
    let parts = docscore::editor::to_editor(&doc);
    assert!(parts.own["header"].contains("Second head"));
    assert_eq!(docscore::editor::from_editor(doc.clone(), &parts), doc);
}

#[test]
fn the_look_of_the_pages_survives_word() {
    let mut doc = Document::new();
    doc.blocks = vec![Block::para("h1", "Head"), Block::para("h2", "Sub"), Block::para("p", "text")];
    doc.look.page_color = "#ffeecc".into();
    doc.look.page_border = "1.5pt double #008000".into();
    doc.look.line_numbers = true;
    doc.look.watermark = "초안".into();
    doc.look.x.watermark = Some(Watermark { color: "#ff0000".into(), size: 90.0, angle: 0.0, strength: 25 });
    doc.look.x.outline = vec![NumLevel { format: "upper-roman".into(), text: "제%1장".into(), start: 0 }, NumLevel { format: "decimal".into(), text: "%1.%2".into(), start: 3 }];
    doc.look.x.master.insert("all".into(), "<p>under</p>".into());
    doc.page.x.facing = true;
    doc.meta.company = "Firm".into();
    doc.meta.category = "Kind".into();
    doc.meta.custom = vec![["Number".into(), "A-1".into()]];
    doc.look.x.page_color2 = "#ffffff".into();
    doc.look.x.picture = PNG.into();
    doc.look.x.notes = Some(NoteLook { foot_format: "circled".into(), foot_start: 3, rule_length: 50.0, ..Default::default() });
    let out = odt_of_others(&doc);
    assert_eq!((&out.look.x.outline, &out.look.x.page_color2, &out.look.watermark, &out.look.x.watermark), (&doc.look.x.outline, &doc.look.x.page_color2, &doc.look.watermark, &doc.look.x.watermark));
    assert_eq!((&out.look.page_border, out.look.line_numbers, &out.look.x.picture), (&doc.look.page_border, true, &doc.look.x.picture));
    assert_eq!(out.look.x.notes.unwrap().foot_format, "circled");
    for format in ["hwpx", "hwp"] {
        let out = back(&doc, format);
        assert_eq!((&out.look.x.outline, &out.look.page_color, &out.look.page_border, out.page.x.facing), (&doc.look.x.outline, &doc.look.page_color, &doc.look.page_border, true), "{format}");
        assert_eq!(heading_numbers(&out), ["제I장", "I.3", ""], "{format}");
    }
    // (These formats have no numbers for headings: they are in the text.)
    for format in ["md", "txt"] {
        let out = back(&doc, format);
        assert!(out.paragraphs()[0].plain().contains("제I장 Head"), "{format}: {:?}", out.paragraphs()[0].plain());
    }
    // These have: the list of the heading styles, which other programs see too.
    let rtf = String::from_utf8(docscore::export_words(&doc, "rtf").unwrap()).unwrap();
    let h1 = rtf.split("heading 1;").next().unwrap().rsplit("{\\s1").next().unwrap().to_string();
    assert!(rtf.contains("{\\*\\listtable") && rtf.contains("{\\*\\listoverridetable") && h1.contains("\\ls1"), "{h1}");
    for format in ["rtf", "doc"] {
        let out = docscore::import(&format!("a.{format}"), &docscore::export_words(&doc, format).unwrap()).unwrap();
        assert_eq!(out.paragraphs()[0].plain(), "Head", "{format}");
        assert_eq!(heading_numbers(&out), ["제I장", "I.3", ""], "{format}");
        assert_eq!((&out.look.page_border, out.look.line_numbers), (&doc.look.page_border, true), "{format}");
    }
    for format in ["docx", "odt"] {
    let out = back(&doc, format);
    assert_eq!(out.look.x, doc.look.x, "{format}");
    assert_eq!((&out.look.page_color, &out.look.page_border, out.look.line_numbers, &out.look.watermark), (&doc.look.page_color, &doc.look.page_border, true, &doc.look.watermark));
    assert_eq!((out.page.x.facing, &out.meta.company, &out.meta.category, &out.meta.custom), (true, &doc.meta.company, &doc.meta.category, &doc.meta.custom));
    assert!(out.paragraphs().iter().all(|p| p.list.is_none()), "{:?}", out.blocks);
    assert!(out.header.is_empty(), "{:?}", out.header);
    assert_eq!(heading_numbers(&out), ["제I장", "I.3", ""]);
    }
}

#[test]
fn numbers_and_bullets_of_ones_own_survive() {
    let item = |format: &str, ordered: bool, text: &str| Block::Paragraph(Paragraph { style: "p".into(), list: Some(ListInfo { ordered, format: format.into(), start: 1, ..Default::default() }), inlines: vec![Inline::text(text)], ..Default::default() });
    let mut doc = Document::new();
    doc.blocks = vec![item("hangul-jamo:(%1)", true, "a"), item("hangul-jamo:(%1)", true, "b"), Block::para("p", "-"), item("bullet:★", false, "c"), Block::para("p", "-"), item("hanja", true, "d")];
    for format in ["odocx", "html", "docx", "odt", "odt of others"] {
        let out = if format == "odt of others" { odt_of_others(&doc) } else { back(&doc, format) };
        let got: Vec<String> = out.paragraphs().iter().filter_map(|p| p.list.as_ref().map(|l| l.format.clone())).collect();
        assert_eq!(got, ["hangul-jamo:(%1)", "hangul-jamo:(%1)", "bullet:★", "hanja"], "{format}");
    }
    assert!(docscore::to_html(&doc).contains("data-marker=\"(ㄴ)\""));
}

#[test]
fn styles_of_ones_own_survive_word() {
    let mut doc = Document::new();
    let note = StyleSpec { id: "u-note".into(), name: "Note".into(), base: "p".into(), size: 9.0, color: "#336699".into(), bold: Some(true), space_before: Some(6.0), indent_left: Some(18.0), shading: "#eeeeee".into(), ..Default::default() };
    let term = StyleSpec { id: "u-term".into(), name: "Term".into(), kind: "char".into(), italic: Some(true), color: "#990000".into(), ..Default::default() };
    doc.styles = vec![note, term];
    doc.blocks = vec![Block::para("u-note", "styled"), Block::Paragraph(Paragraph { style: "p".into(), inlines: vec![Inline::text("a "), run("word", CharX { style: "u-term".into(), ..Default::default() })], ..Default::default() })];
    let out = back(&doc, "docx");
    assert_eq!(out.blocks, doc.blocks);
    for want in &doc.styles {
        let got = out.styles.iter().find(|s| s.id == want.id).unwrap();
        assert_eq!((&got.name, got.size, &got.color, got.bold, got.italic, got.indent_left, &got.shading), (&want.name, want.size, &want.color, want.bold, want.italic, want.indent_left, &want.shading));
    }
    // A format without styles of its own: the look is on the text.
    let rtf = others(&doc, "rtf");
    let m = marks_of(&rtf, "styled").unwrap();
    assert!(m.bold && m.color == "#336699" && (m.size == 9.0 || rtf.look.font_size == 9.0), "{m:?}");
}

#[test]
fn named_styles_survive_opendocument() {
    let mut doc = Document::new();
    (doc.look.font, doc.look.font_size) = ("Batang".into(), 10.0);
    let normal = StyleSpec { id: "p".into(), align: "justify".into(), space_after: Some(0.0), line_height: Some(1.6), ..Default::default() };
    let head = StyleSpec { id: "h1".into(), size: 24.0, color: "#aa0000".into(), bold: Some(false), space_before: Some(20.0), ..Default::default() };
    let note = StyleSpec { id: "u-note".into(), name: "Note".into(), base: "p".into(), size: 9.0, color: "#336699".into(), bold: Some(true), space_before: Some(6.0), indent_left: Some(18.0), shading: "#eeeeee".into(), ..Default::default() };
    let small = StyleSpec { id: "u-small".into(), name: "Small".into(), base: "u-note".into(), next: "u-note".into(), size: 7.0, ..Default::default() };
    let term = StyleSpec { id: "u-term".into(), name: "Term".into(), kind: "char".into(), italic: Some(true), color: "#990000".into(), ..Default::default() };
    doc.styles = vec![head, normal, note, small, term];
    doc.blocks = vec![
        Block::para("h1", "head"),
        Block::para("u-note", "styled"),
        Block::Paragraph(Paragraph { style: "u-small".into(), align: "center".into(), space_after: Some(5.0), space_before: Some(6.0 - 6.0), inlines: vec![Inline::text("small")], ..Default::default() }),
        Block::Paragraph(Paragraph { style: "p".into(), space_after: Some(8.0), space_before: None, inlines: vec![Inline::text("a "), run("word", CharX { style: "u-term".into(), ..Default::default() })], ..Default::default() }),
        Block::para("p", "plain"),
    ];
    let out = back(&doc, "odt");
    assert_eq!(out.blocks, doc.blocks);
    assert_eq!(out.styles, doc.styles);
    assert_eq!((out.look.font.as_str(), out.look.font_size), ("Batang", 10.0));
    let out = odt_of_others(&doc);
    for (got, want) in out.blocks.iter().zip(&doc.blocks) {
        let short = |b: &Block| serde_json::to_string(b).unwrap().replace("null", "-");
        assert_eq!(short(got), short(want));
    }
    for want in &doc.styles {
        let got = out.styles.iter().find(|s| s.id == want.id).unwrap_or_else(|| panic!("{} of {:?}", want.id, out.styles));
        // (OpenDocument says the space above and below together.)
        let look = |s: &StyleSpec| StyleSpec { space_before: None, space_after: None, name: if s.is_own() { s.name.clone() } else { String::new() }, ..s.clone() };
        assert_eq!(look(got), look(want));
        assert_eq!(got.space_before.unwrap_or(0.0), want.space_before.unwrap_or(0.0), "{}", want.id);
    }
    assert_eq!(out.styles.len(), doc.styles.len(), "{:?}", out.styles);
    // A format with fixed styles has the changes on the text.
    assert_eq!(back(&doc, "rtf").styles, doc.styles);
    let out = others(&doc, "rtf");
    let Block::Paragraph(head) = &out.blocks[0] else { panic!() };
    let Block::Paragraph(last) = out.blocks.iter().rfind(|b| matches!(b, Block::Paragraph(_))).unwrap() else { panic!() };
    let m = marks_of(&out, "head").unwrap();
    assert_eq!((head.style.as_str(), m.size, m.color.as_str(), last.align.as_str(), last.line_height), ("h1", 24.0, "#aa0000", "justify", Some(1.6)));
}

fn objects_doc() -> Document {
    let fx = ImageX { crop: vec![10.0, 5.0, 0.0, 20.0], rotate: 30.0, flip_h: true, brightness: 20.0, contrast: -10.0, transparency: 40.0, border: "2pt dashed #0000ff".into(), shadow: "#808080".into(), shadow_dist: 3.0, form: "round".into(), ..Default::default() };
    let image = Image { src: PNG.into(), width: 90.0, height: 60.0, fx, ..Default::default() };
    let shape = Shape { kind: "rect".into(), width: 80.0, height: 40.0, fill: "#ffff00".into(), stroke: "#000000".into(), stroke_width: 1.0, text: "box".into(), fx: ImageX { rotate: 45.0, ..Default::default() }, ..Default::default() };
    let cell = |text: &str, x: CellX| Cell { blocks: vec![Block::para("p", text)], x, ..Default::default() };
    let table = Table {
        borders: "grid".into(),
        widths: vec![100.0, 100.0],
        x: TableX { margins: vec![2.0, 8.0, 2.0, 8.0], keep_rows: true, ..Default::default() },
        rows: vec![Row { cells: vec![cell("a", CellX { diagonal_down: "1pt solid #ff0000".into(), ..Default::default() }), cell("b", CellX { direction: "down".into(), margins: vec![1.0, 1.0, 1.0, 1.0], ..Default::default() })], height: 0.0 }],
        ..Default::default()
    };
    let mut doc = Document::new();
    let field = |f: &str| Inline::Field { field: f.into() };
    doc.blocks = vec![
        Block::Paragraph(Paragraph { style: "p".into(), inlines: vec![Inline::Image(image), Inline::Shape(shape)], ..Default::default() }),
        Block::Table(table),
        Block::Paragraph(Paragraph { style: "p".into(), inlines: vec![Inline::text("sum "), field("calc:1,234|#,##0|=SUM(ABOVE)"), field("hide:header,border"), field("newnum:page:7")], ..Default::default() }),
    ];
    doc
}

fn table_of(doc: &Document) -> &Table {
    doc.blocks.iter().find_map(|b| if let Block::Table(t) = b { Some(t) } else { None }).expect("a table")
}

fn objects_of(doc: &Document) -> (ImageX, ImageX, Vec<String>) {
    let (mut image, mut shape, mut fields) = (ImageX::default(), ImageX::default(), Vec::new());
    for i in doc.paragraphs().iter().flat_map(|p| &p.inlines) {
        match i {
            Inline::Image(i) => image = i.fx.clone(),
            Inline::Shape(s) => shape = s.fx.clone(),
            Inline::Field { field } => fields.push(field.clone()),
            _ => {}
        }
    }
    (image, shape, fields)
}

#[test]
fn pictures_tables_and_fields_survive() {
    let doc = objects_doc();
    let other = odt_of_others(&doc);
    let (image, shape, _) = objects_of(&other);
    let (want, ..) = objects_of(&doc);
    assert_eq!((image.rotate, image.flip_h, image.brightness, image.contrast, image.transparency, &image.border, &image.shadow, shape.rotate), (30.0, true, 20.0, -10.0, 40.0, &want.border, &want.shadow, 45.0));
    assert!(image.crop.iter().zip(&want.crop).all(|(a, b)| (a - b).abs() < 2.0), "{:?}", image.crop);
    let t = table_of(&other);
    assert!(t.x.keep_rows && t.rows[0].cells[1].x.direction == "down" && t.rows[0].cells[0].x.diagonal_down == "1pt solid #ff0000");
    for format in ["hwpx", "hwp"] {
        let out = back(&doc, format);
        let (image, _, fields) = objects_of(&out);
        assert_eq!((image.rotate, image.flip_h, image.brightness, image.contrast, image.transparency), (30.0, true, 20.0, -10.0, 40.0), "{format}");
        assert!(image.crop.iter().zip(&want.crop).all(|(a, b)| (a - b).abs() < 0.2), "{format}: {:?}", image.crop);
        assert_eq!(fields[fields.len() - 2..], ["hide:header,border", "newnum:page:7"], "{format}");
        let t = table_of(&out);
        assert_eq!((&t.x.margins, t.x.keep_rows), (&vec![2.0, 8.0, 2.0, 8.0], true), "{format}");
        let cells = &t.rows[0].cells;
        assert_eq!((cells[0].x.diagonal_down.as_str(), cells[1].x.direction.as_str(), &cells[1].x.margins), ("1pt solid #ff0000", "down", &vec![1.0; 4]), "{format}");
    }
    for format in ["odocx", "html", "docx", "odt"] {
        let out = back(&doc, format);
        assert_eq!(objects_of(&out), objects_of(&doc), "{format}");
        let (got, want) = (table_of(&out), table_of(&doc));
        assert_eq!(got.x, want.x, "{format}");
        for (g, w) in got.rows[0].cells.iter().zip(&want.rows[0].cells) {
            assert_eq!(g.x, w.x, "{format}");
        }
    }
}

/// Korean words kept whole while Latin ones break anywhere: what .hwp files say, kept by them.
#[test]
fn latin_words_break_alone() {
    let doc = docscore::from_html(r#"<p data-px="latin" style="word-break:keep-all">whole words</p>"#);
    for kind in ["hwp", "hwpx", "odocx"] {
        let back = docscore::import(&format!("t.{kind}"), &docscore::export(&doc, kind).unwrap()).unwrap();
        let docscore::model::Block::Paragraph(p) = &back.blocks[0] else { panic!("{kind}") };
        assert_eq!((p.x.breaks.as_str(), p.x.latin_anywhere), ("word", true), "{kind}");
    }
}

/// Letters spread over the line and words spread over it are two alignments of the .hwp kind; the
/// others know the first.
#[test]
fn words_shared_out() {
    let html = r#"<p style="text-align:justify;text-align-last:justify">letters</p><p style="text-align: justify; text-align-last: justify; text-justify: inter-word;">two words</p>"#;
    let doc = docscore::from_html(html);
    let aligns = |doc: &docscore::model::Document| -> Vec<String> { doc.blocks.iter().filter_map(|b| if let docscore::model::Block::Paragraph(p) = b { Some(p.align.clone()) } else { None }).take(2).collect() };
    assert_eq!(aligns(&doc), ["distribute", "divide"]);
    assert_eq!(aligns(&docscore::from_html(&docscore::to_html(&doc))), ["distribute", "divide"]);
    for (kind, second) in [("hwp", "divide"), ("hwpx", "divide"), ("docx", "distribute"), ("odt", "distribute"), ("rtf", "distribute"), ("doc", "distribute")] {
        assert_eq!(aligns(&others(&doc, kind)), ["distribute", second], "{kind}");
        assert_eq!(aligns(&back(&doc, kind)), ["distribute", "divide"], "{kind}");
    }
}

/// A heading's word made thin again (and a word of a quote upright) stays so in every format, and the
/// headings are bold in the files as they are on the screen.
#[test]
fn a_heading_word_that_is_not_bold_stays_thin() {
    let html = r#"<h1>Plan <span style="font-weight: normal;">thin</span> end</h1><h4>Four <span style="font-style: normal;">upright</span></h4><p class="title">Big <b>dark</b></p><p>Text <span style="font-weight: normal;">plain</span></p>"#;
    let mut doc = docscore::model::Document::new();
    doc = docscore::editor::from_editor(doc, &docscore::editor::EditorParts { body: html.into(), ..Default::default() });
    let look = |doc: &docscore::model::Document| -> Vec<(String, bool, bool, bool)> {
        let mut out = Vec::new();
        for p in doc.paragraphs() {
            for i in &p.inlines {
                if let docscore::model::Inline::Text(r) = i {
                    out.push((r.text.trim().to_string(), r.marks.bold, r.marks.x.no_bold, r.marks.x.no_italic));
                }
            }
        }
        out
    };
    let want = look(&doc);
    assert!(want.contains(&("thin".into(), false, true, false)) && want.contains(&("upright".into(), false, false, true)) && want.contains(&("dark".into(), true, false, false)), "{want:?}");
    assert!(want.contains(&("Text plain".into(), false, false, false)), "{want:?}");
    for format in ["docx", "odt", "rtf", "doc", "odocx", "html"] {
        let bytes = docscore::export(&doc, format).unwrap();
        let back = docscore::import(&format!("a.{format}"), &bytes).unwrap();
        let got = look(&back);
        assert_eq!(got.iter().find(|r| r.0 == "thin").map(|r| (r.1, r.2)), Some((false, true)), "{format}: {got:?}");
        assert_eq!(got.iter().find(|r| r.0 == "upright").map(|r| r.3), Some(true), "{format}: {got:?}");
        assert!(got.iter().any(|r| r.0 == "dark" && r.1), "{format}: {got:?}");
        assert!(back.styles.iter().all(|s| s.bold.is_none() || s.id == "title"), "{format}: {:?}", back.styles);
    }
    // The .hwp kinds have the look of every run in the file: what shows is what counts.
    for format in ["hwp", "hwpx"] {
        let back = docscore::import(&format!("a.{format}"), &docscore::export(&doc, format).unwrap()).unwrap();
        let got = look(&back);
        let styled = back.styles.iter().find(|s| s.id == "h1").and_then(|s| s.bold).unwrap_or(true);
        let shown = |text: &str| got.iter().find(|r| r.0 == text).map(|r| r.1 || (styled && !r.2));
        assert_eq!((shown("Plan"), shown("thin"), shown("end")), (Some(true), Some(false), Some(true)), "{format}: {got:?} {styled}");
    }
}
