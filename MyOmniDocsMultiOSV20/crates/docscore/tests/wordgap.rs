//! Fields kept whole, tracked format changes and moves, restricted formatting and editable ranges,
//! and the options of a table of contents: through every format that keeps them.

use docscore::model::*;

fn t(s: &str) -> Inline {
    Inline::text(s)
}

fn field(f: &str) -> Inline {
    Inline::Field { field: f.into() }
}

fn para(inlines: Vec<Inline>) -> Block {
    Block::Paragraph(Paragraph { style: "p".into(), inlines, ..Default::default() })
}

fn back(doc: &Document, format: &str) -> Document {
    let bytes = docscore::export(doc, format).unwrap_or_else(|e| panic!("{format}: {e}"));
    docscore::import(&format!("x.{format}"), &bytes).unwrap_or_else(|e| panic!("{format}: {e}"))
}

fn fields(doc: &Document) -> Vec<String> {
    doc.paragraphs().iter().flat_map(|p| p.inlines.iter()).filter_map(|i| if let Inline::Field { field } = i { Some(field.clone()) } else { None }).collect()
}

#[test]
fn kept_fields_keep_their_code_and_result() {
    use docscore::fieldcode::make;
    let mut doc = Document::new();
    let mut target = Paragraph::text("h1", "Introduction");
    target.bookmark = "_Ref1".into();
    let codes = [make(r#"REF _Ref1 \h"#, "Introduction"), make(r#"PAGEREF _Ref1 \h"#, "3"), make(r#"DOCPROPERTY Client \* Upper"#, "ACME"), make(r#"FILLIN "Name?" \d "Kim""#, "Kim"), make("NUMWORDS", "12"), make(r#"PAGE \* roman"#, "iv"), make("IF \u{2}REF who\u{3} = \"Lee\" \"yes\" \"no\"", "yes")];
    doc.blocks = vec![Block::Paragraph(target), para(codes.iter().flat_map(|c| [field(c), t(" ")]).collect())];
    for format in ["docx", "odt", "html", "rtf", "doc"] {
        let got: Vec<String> = fields(&back(&doc, format)).into_iter().filter(|f| docscore::fieldcode::is_code(f)).collect();
        assert_eq!(got, codes.to_vec(), "{format}");
    }
}

#[test]
fn format_changes_and_moves_survive() {
    let mut doc = Document::new();
    let was = docscore::fmtx::FormatWas { author: "Kim".into(), date: "2026-12-21T10:00:00Z".into(), marks: Marks { italic: true, ..Default::default() } };
    let changed = Inline::Text(TextRun { text: "bold now".into(), marks: Marks { bold: true, x: docscore::fmtx::CharX { was: Some(Box::new(was)), ..Default::default() }, ..Default::default() } });
    let mv = |ins: bool| {
        let c = Change { author: "Lee".into(), date: "2026-12-21T11:00:00Z".into(), moved: "move1".into() };
        let marks = if ins { Marks { ins: Some(c), ..Default::default() } } else { Marks { del: Some(c), ..Default::default() } };
        Inline::Text(TextRun { text: if ins { "moved".into() } else { "moved".into() }, marks })
    };
    let mut p = Paragraph { style: "p".into(), align: "center".into(), inlines: vec![changed, t(" "), mv(false), t(" end "), mv(true)], ..Default::default() };
    p.x.was = Some(Box::new(docscore::fmtx::ParaWas { author: "Kim".into(), date: "2026-12-21T10:00:00Z".into(), style: "p".into(), ..Default::default() }));
    doc.blocks = vec![Block::Paragraph(p)];
    for format in ["docx", "odt", "html"] {
        let d = back(&doc, format);
        let p = &d.paragraphs()[0];
        let run = p.inlines.iter().find_map(|i| if let Inline::Text(r) = i { r.marks.x.was.as_ref().map(|w| (r.marks.bold, w.marks.italic, w.author.clone())) } else { None });
        assert_eq!(run, Some((true, true, "Kim".to_string())), "{format}: format change");
        let moves: Vec<(bool, String)> = p.inlines.iter().filter_map(|i| if let Inline::Text(r) = i { r.marks.ins.as_ref().map(|c| (true, c.moved.clone())).or_else(|| r.marks.del.as_ref().map(|c| (false, c.moved.clone()))) } else { None }).collect();
        assert!(moves.iter().all(|(_, m)| !m.is_empty()) && moves.len() == 2, "{format}: moves {moves:?}");
        if format != "odt" {
            assert_eq!(p.x.was.as_ref().map(|w| w.style.as_str()), Some("p"), "{format}: paragraph change");
        }
    }
}

#[test]
fn restricted_formatting_and_editable_ranges_survive() {
    let mut doc = Document::new();
    doc.protection = Protection { mode: "readOnly".into(), formatting: true, styles: vec!["p".into(), "h1".into()], ..Default::default() };
    doc.blocks = vec![para(vec![t("Locked "), field("perm:7:everyone"), t("free"), field("perme:7"), t(" "), field("perm:8:kim@example.com"), t("hers"), field("perme:8")])];
    for format in ["docx", "odt", "html"] {
        let d = back(&doc, format);
        let ranges: Vec<String> = fields(&d).into_iter().filter(|f| f.starts_with("perm")).collect();
        assert_eq!(ranges, vec!["perm:7:everyone", "perme:7", "perm:8:kim@example.com", "perme:8"], "{format}");
        if format != "html" {
            assert!(d.protection.formatting, "{format}");
            assert_eq!(d.protection.mode, "readOnly", "{format}");
            assert!(d.protection.styles.contains(&"p".to_string()) && d.protection.styles.contains(&"h1".to_string()), "{format}: {:?}", d.protection.styles);
        }
    }
}

#[test]
fn table_of_contents_options_survive() {
    let mut doc = Document::new();
    let x = docscore::tocx::TocX { no_pages: true, no_links: true, from: 2, tc: true, leader: "dashes".into(), ..Default::default() };
    doc.blocks = vec![
        Block::Toc { levels: 4, label: String::new(), x: x.clone() },
        Block::Paragraph(Paragraph::text("h1", "Top")),
        Block::Paragraph(Paragraph::text("h2", "Second")),
        para(vec![t("Body"), field(&docscore::fieldcode::make(r#"TC "Marked" \l 3"#, ""))]),
    ];
    let entries = docscore::tocx::entries(&doc, 4, &x);
    assert_eq!(entries.iter().map(|e| (e.0, e.1.as_str())).collect::<Vec<_>>(), vec![(2, "Second"), (3, "Marked")]);
    for format in ["docx", "odt", "html"] {
        let d = back(&doc, format);
        let found = d.blocks.iter().find_map(|b| if let Block::Toc { levels, x, .. } = b { Some((*levels, x.clone())) } else { None });
        let (levels, got) = found.unwrap_or_else(|| panic!("{format}: no contents"));
        assert_eq!(levels, 4, "{format}");
        assert!(got.no_pages && got.no_links && got.from == 2 && got.tc, "{format}: {got:?}");
    }
}
