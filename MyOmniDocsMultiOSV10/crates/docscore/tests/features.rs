//! Mail merge fields, password-encrypted files, editing restrictions and document compare through
//! the file formats.

use docscore::model::*;
use docscore::{export, import, import_with_password};

fn letter() -> Document {
    let mut doc = Document::new();
    let if_field = docscore::merge::IfField { field: "City".into(), op: "=".into(), value: "Seoul".into(), then: "Hi".into(), otherwise: "Hello".into() }.code();
    doc.blocks = vec![Block::Paragraph(Paragraph::styled(
        "p",
        vec![Inline::Field { field: if_field }, Inline::text(" "), Inline::Field { field: "merge:Name".into() }, Inline::text(", record "), Inline::Field { field: "mergerec".into() }, Inline::Field { field: "mergenext".into() }],
    ))];
    doc.mail_merge = Some(MailMerge {
        kind: "letters".into(),
        fields: vec!["Name".into(), "City".into()],
        records: vec![vec!["Kim".into(), "Seoul".into()], vec!["Lee".into(), "Busan".into()]],
        ..Default::default()
    });
    doc
}

fn fields(doc: &Document) -> Vec<String> {
    doc.paragraphs().iter().flat_map(|p| p.inlines.iter()).filter_map(|i| if let Inline::Field { field } = i { Some(field.clone()) } else { None }).collect()
}

#[test]
fn merge_fields_survive_every_format() {
    let doc = letter();
    let want = fields(&doc);
    for (format, file) in [("docx", "a.docx"), ("odt", "a.odt"), ("doc", "a.doc"), ("odocx", "a.odocx")] {
        let bytes = export(&doc, format).unwrap_or_else(|e| panic!("{format}: {e}"));
        let back = import(file, &bytes).unwrap_or_else(|e| panic!("{format} back: {e}"));
        let got = fields(&back);
        // The record number and next-record fields come back where the format has them.
        for f in &want {
            if format == "odt" || format == "docx" || format == "doc" || format == "odocx" {
                assert!(got.contains(f), "{format}: {f} missing in {got:?}");
            }
        }
    }
    // The app's own format keeps the data source too.
    let back = import("a.odocx", &export(&doc, "odocx").unwrap()).unwrap();
    assert_eq!(back.mail_merge.as_ref().map(|m| m.records.len()), Some(2));
}

#[test]
fn merging_fills_each_record() {
    let mut doc = letter();
    // Without the next-record field, one copy per record.
    if let Some(Block::Paragraph(p)) = doc.blocks.first_mut() {
        p.inlines.retain(|i| !matches!(i, Inline::Field { field } if field == "mergenext"));
    }
    let merged = docscore::merge::merge(&doc).unwrap();
    let text = merged.plain_text();
    assert!(text.contains("Hi Kim, record 1"), "{text}");
    assert!(text.contains("Hello Lee, record 2"), "{text}");
    // With it, the second record goes into the first copy.
    let text = docscore::merge::merge(&letter()).unwrap().plain_text();
    assert!(text.contains("Hi Kim, record 1") && !text.contains("Lee"), "{text}");
    assert!(!fields(&merged).iter().any(|f| docscore::merge::is_merge_field(f)), "merge fields are filled in");
}

#[test]
fn encrypted_files_need_their_password() {
    let mut doc = letter();
    doc.blocks.push(Block::para("p", "Secret paragraph"));
    doc.password = "열려라 sesame".into();
    for (format, file) in [("docx", "s.docx"), ("odocx", "s.odocx")] {
        let bytes = export(&doc, format).unwrap();
        assert!(docscore::crypt::is_encrypted(&bytes), "{format}: not encrypted");
        assert!(!bytes.windows(6).any(|w| w == b"Secret"), "{format}: plain text visible");
        assert_eq!(import(file, &bytes).unwrap_err(), docscore::crypt::NEED_PASSWORD);
        assert_eq!(import_with_password(file, &bytes, "wrong").unwrap_err(), docscore::crypt::WRONG_PASSWORD);
        let back = import_with_password(file, &bytes, "열려라 sesame").unwrap();
        assert!(back.plain_text().contains("Secret paragraph"), "{format}");
        assert_eq!(back.password, "열려라 sesame", "{format}: saving again keeps the password");
    }
}

#[test]
fn editing_restrictions_survive_word_files() {
    let mut doc = letter();
    doc.protection = docscore::crypt::protect(&Protection::default(), "trackedChanges", "pw").unwrap();
    let back = import("p.docx", &export(&doc, "docx").unwrap()).unwrap();
    assert_eq!(back.protection.mode, "trackedChanges");
    assert!(docscore::crypt::check_protection(&back.protection, "pw"));
    assert!(!docscore::crypt::check_protection(&back.protection, "nope"));
    let back = import("p.odocx", &export(&doc, "odocx").unwrap()).unwrap();
    assert_eq!(back.protection, doc.protection);
    let lifted = docscore::crypt::protect(&back.protection, "", "pw").unwrap();
    assert!(lifted.is_off());
}

#[test]
fn compare_marks_changes_as_revisions() {
    let original = docscore::from_html("<p>The quick fox jumps.</p><p>Same line.</p>");
    let revised = docscore::from_html("<p>The slow fox jumps here.</p><p>Same line.</p><p>New line.</p>");
    let diff = docscore::compare::compare(&original, &revised, "Reviewer", "2026-01-02T03:04:05Z");
    let runs: Vec<&TextRun> = diff.paragraphs().into_iter().flat_map(|p| p.inlines.iter()).filter_map(|i| if let Inline::Text(r) = i { Some(r) } else { None }).collect();
    assert!(runs.iter().any(|r| r.text.contains("quick") && r.marks.del.is_some()));
    assert!(runs.iter().any(|r| r.text.contains("slow") && r.marks.ins.is_some()));
    assert!(runs.iter().any(|r| r.text.contains("New line") && r.marks.ins.as_ref().is_some_and(|c| c.author == "Reviewer")));
    // Written to DOCX files, the revisions stay revisions.
    for (format, file) in [("docx", "c.docx"), ("doc", "c.doc")] {
        let back = import(file, &export(&diff, format).unwrap()).unwrap();
        let has = |del: bool| back.paragraphs().into_iter().flat_map(|p| p.inlines.iter()).any(|i| matches!(i, Inline::Text(r) if if del { r.marks.del.is_some() } else { r.marks.ins.is_some() }));
        assert!(has(true) && has(false), "{format}: revisions lost");
    }
}

#[test]
fn column_breaks_and_authorities_survive_the_formats() {
    let mut doc = Document::new();
    doc.blocks = vec![
        Block::Toc { levels: 2, label: ":authorities".into(), x: Default::default() },
        Block::Paragraph(Paragraph::styled("p", vec![Inline::text("As held in Smith"), Inline::Field { field: "ta:1:Smith v. Jones, 1 U.S. 1 (1990)".into() }])),
        Block::ColumnBreak,
        Block::Paragraph(Paragraph::styled("p", vec![Inline::text("Under the act"), Inline::Field { field: "ta:2:Clean Air Act".into() }])),
    ];
    let entries: Vec<String> = docscore::export::toc_entries(&doc, 2, ":authorities").into_iter().map(|(level, text, _)| format!("{level}:{text}")).collect();
    assert_eq!(entries, vec!["1:Cases", "2:Smith v. Jones, 1 U.S. 1 (1990)", "1:Statutes", "2:Clean Air Act"]);
    for (format, file) in [("docx", "a.docx"), ("doc", "a.doc"), ("odt", "a.odt"), ("rtf", "a.rtf"), ("html", "a.html"), ("odocx", "a.odocx")] {
        let back = import(file, &export(&doc, format).unwrap()).unwrap();
        assert!(back.blocks.iter().any(|b| matches!(b, Block::ColumnBreak)), "{format}: column break lost: {:?}", back.blocks);
        if matches!(format, "docx" | "doc" | "odocx") {
            assert!(back.blocks.iter().any(|b| matches!(b, Block::Toc { label, .. } if label == ":authorities")), "{format}: table of authorities lost");
            assert!(fields(&back).iter().any(|f| f == "ta:2:Clean Air Act"), "{format}: citation lost: {:?}", fields(&back));
        }
    }
}

fn linked_boxes() -> Document {
    let mut doc = Document::new();
    let tb = |name: &str, next: &str, text: &str| Inline::Shape(Shape { kind: "textbox".into(), width: 120.0, height: 40.0, stroke: "#000000".into(), stroke_width: 1.0, text: text.into(), name: name.into(), next: next.into(), ..Default::default() });
    doc.blocks = vec![
        Block::Paragraph(Paragraph::styled("p", vec![Inline::text("Boxes: "), tb("Story1", "Story2", "The first part of the story"), Inline::text(" and "), tb("Story2", "Story3", "goes on here"), tb("Story3", "", "and ends here.")])),
        Block::Paragraph(Paragraph::styled("p", vec![tb("", "", "A box of its own")])),
    ];
    doc
}

fn boxes(doc: &Document) -> Vec<Shape> {
    let mut out = Vec::new();
    doc.clone().for_each_inline_mut(&mut |i| {
        if let Inline::Shape(s) = i {
            out.push(s.clone());
        }
    });
    out
}

#[test]
fn linked_text_boxes_keep_their_chain() {
    let doc = linked_boxes();
    assert_eq!(doc.text_box_chains(), vec![vec!["Story1".to_string(), "Story2".into(), "Story3".into()]]);
    for format in ["docx", "odt", "odocx", "html"] {
        let bytes = export(&doc, format).unwrap();
        let back = import(&format!("x.{format}"), &bytes).unwrap();
        let shapes = boxes(&back);
        assert_eq!(shapes.len(), 4, "{format}: {shapes:?}");
        let chains = back.text_box_chains();
        assert_eq!(chains.len(), 1, "{format}: {shapes:?}");
        assert_eq!(chains[0].len(), 3, "{format}");
        // All of the chain's text is there (the first box holds it in the word-processing formats).
        let text: String = shapes[..3].iter().map(|s| s.text.clone()).collect::<Vec<_>>().join(" ");
        for part in ["The first part of the story", "goes on here", "and ends here."] {
            assert!(text.contains(part), "{format}: {text}");
        }
        assert_eq!(shapes[3].text, "A box of its own", "{format}");
        assert!(shapes[3].next.is_empty() && shapes[3].name.is_empty(), "{format}: {:?}", shapes[3]);
    }
    let xml = part(&export(&doc, "docx").unwrap(), "word/document.xml");
    assert!(xml.contains(r#"<wps:linkedTxbx id="1" seq="1"/>"#) && xml.contains(r#"<wps:linkedTxbx id="1" seq="2"/>"#) && xml.contains(r#"<wps:txbx id="1">"#), "{xml}");
}

fn part(bytes: &[u8], name: &str) -> String {
    use std::io::Read;
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut text = String::new();
    archive.by_name(name).unwrap().read_to_string(&mut text).unwrap();
    text
}

fn drawing_doc() -> Document {
    let data = serde_json::json!({
        "box": [0.0, 0.0, 200.0, 120.0],
        "strokes": [
            { "tool": "pen", "color": "#c00000", "width": 3.0, "points": [{ "x": 10.0, "y": 10.0 }, { "x": 40.0, "y": 30.0 }, { "x": 70.0, "y": 15.0 }] },
            { "tool": "rect", "color": "#0070c0", "width": 2.0, "points": [{ "x": 100.0, "y": 20.0 }, { "x": 180.0, "y": 90.0 }] },
            { "tool": "ellipse", "color": "#00b050", "width": 2.0, "points": [{ "x": 20.0, "y": 60.0 }, { "x": 90.0, "y": 110.0 }] },
            { "tool": "arrow", "color": "#000000", "width": 2.0, "points": [{ "x": 120.0, "y": 110.0 }, { "x": 190.0, "y": 100.0 }] }
        ]
    });
    let graphic = Graphic { kind: "drawing".into(), data };
    let src = docscore::graphics::picture_for(&graphic);
    let mut doc = Document::new();
    doc.blocks = vec![Block::Paragraph(Paragraph::styled("p", vec![Inline::text("A drawing: "), Inline::Image(Image { src, width: 200.0, height: 120.0, alt: "Sketch".into(), graphic: Some(graphic), ..Default::default() })]))];
    doc
}

fn graphics_of(doc: &Document) -> Vec<Image> {
    doc.paragraphs().iter().flat_map(|p| p.inlines.iter()).filter_map(|i| if let Inline::Image(img) = i { Some(img.clone()) } else { None }).collect()
}

#[test]
fn drawings_stay_shapes_in_every_format() {
    let doc = drawing_doc();
    let want = docscore::graphics::strokes(&graphics_of(&doc)[0].graphic.as_ref().unwrap().data).0;
    for format in ["docx", "odt", "odocx", "html"] {
        let bytes = export(&doc, format).unwrap();
        let back = import(&format!("x.{format}"), &bytes).unwrap();
        let images = graphics_of(&back);
        assert_eq!(images.len(), 1, "{format}");
        let g = images[0].graphic.as_ref().unwrap_or_else(|| panic!("{format}: no drawing"));
        assert_eq!(g.kind, "drawing", "{format}");
        let got = docscore::graphics::strokes(&g.data).0;
        assert_eq!(got.len(), 4, "{format}");
        for (a, b) in want.iter().zip(&got) {
            assert_eq!(a.tool, b.tool, "{format}");
            assert_eq!(a.color, b.color, "{format}");
            assert_eq!(a.points.len(), b.points.len(), "{format}");
            for (p, q) in a.points.iter().zip(&b.points) {
                assert!((p.0 - q.0).abs() < 0.5 && (p.1 - q.1).abs() < 0.5, "{format}: {p:?} vs {q:?}");
            }
        }
        assert!(!images[0].src.is_empty(), "{format}: a picture too");
        assert!((images[0].width - 200.0).abs() < 1.0, "{format}: {}", images[0].width);
    }
    // In .docx a group of shapes (with the picture as the fallback), in .odt a drawing group.
    let xml = part(&export(&doc, "docx").unwrap(), "word/document.xml");
    assert!(xml.contains("<wpg:wgp>") && xml.contains(r#"<mc:Choice Requires="wpg">"#) && xml.contains("<mc:Fallback>") && xml.contains(r#"<a:tailEnd type="triangle""#), "{xml}");
    let xml = part(&export(&doc, "odt").unwrap(), "content.xml");
    assert!(xml.contains("<draw:g ") && xml.contains("<draw:path ") && xml.contains("<draw:rect ") && xml.contains("<draw:ellipse ") && xml.contains("<draw:line "), "{xml}");
}

#[test]
fn a_group_of_lines_from_another_program_reads_as_a_drawing() {
    // A .docx group of plain shapes, as other programs write it (no data of MyOmniDocs's own).
    let doc = drawing_doc();
    let bytes = export(&doc, "docx").unwrap();
    let back = import("x.docx", &bytes).unwrap();
    let images = graphics_of(&back);
    let data = &images[0].graphic.as_ref().unwrap().data;
    assert_eq!(data["box"], serde_json::json!([0.0, 0.0, 200.0, 120.0]));
}

#[test]
fn columns_and_continuous_sections_survive_and_print_in_columns() {
    let mut doc = Document::new();
    let two = PageSetup { columns: 2, column_gap: 8.0, ..PageSetup::a4() };
    doc.blocks = vec![
        Block::Paragraph(Paragraph::styled("p", vec![Inline::text("Title across the page")])),
        Block::SectionBreak { page: PageSetup::a4() },
        Block::Paragraph(Paragraph::styled("p", vec![Inline::text("Left column text")])),
        Block::ColumnBreak,
        Block::Paragraph(Paragraph::styled("p", vec![Inline::text("Right column text")])),
        Block::SectionBreak { page: PageSetup { continuous: true, ..two.clone() } },
        Block::Paragraph(Paragraph::styled("p", vec![Inline::text("After the columns")])),
    ];
    doc.page = PageSetup { continuous: true, ..PageSetup::a4() };
    for format in ["docx", "odocx", "html"] {
        let back = import(&format!("x.{format}"), &export(&doc, format).unwrap()).unwrap();
        let pages: Vec<&PageSetup> = back.blocks.iter().filter_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).collect();
        assert_eq!(pages.len(), 2, "{format}");
        assert_eq!(pages[1].columns, 2, "{format}");
        // (An HTML page keeps the last section's setup only as its paper.)
        assert!(pages[1].continuous && !pages[0].continuous && (format == "html" || back.page.continuous), "{format}: {pages:?} {:?}", back.page);
        assert!(back.blocks.iter().any(|b| matches!(b, Block::ColumnBreak)), "{format}");
    }
    let xml = part(&export(&doc, "docx").unwrap(), "word/document.xml");
    assert_eq!(xml.matches(r#"<w:type w:val="continuous"/>"#).count(), 2, "{xml}");
    let html = String::from_utf8(export(&doc, "html").unwrap()).unwrap();
    assert!(html.contains(r#"<div class="columns" style="column-count:2;column-gap:8mm">"#), "{html}");
    assert!(html.contains(r#"<hr id="section-2" class="section-break""#), "{html}");
}
