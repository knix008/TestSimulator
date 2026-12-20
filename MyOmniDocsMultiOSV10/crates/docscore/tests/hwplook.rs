//! What the two Korean word processor formats keep of letters, paragraphs, lists, styles and pages:
//! written, read back, and written again.

use docscore::fmtx::{CharX, ParaX};
use docscore::model::*;
use docscore::pagex::{NoteLook, PageX, SectionParts};

const FORMATS: [&str; 2] = ["hwpx", "hwp"];

/// The document read back from a file of `format`, and from one written from that again.
fn twice(doc: &Document, format: &str) -> [Document; 2] {
    let once = |d: &Document| docscore::import(&format!("a.{format}"), &docscore::export(d, format).unwrap()).unwrap();
    let a = once(doc);
    let b = once(&a);
    [a, b]
}

fn para(x: ParaX, text: &str) -> Block {
    Block::Paragraph(Paragraph { x, ..Paragraph::text("p", text) })
}

fn find<'d>(doc: &'d Document, text: &str) -> &'d Paragraph {
    doc.paragraphs().into_iter().find(|p| p.plain().contains(text)).unwrap_or_else(|| panic!("{text}: {:?}", doc.blocks))
}

#[test]
fn tabs_lines_over_letters_and_breaks_survive() {
    let mut doc = Document::new();
    let tabs = vec![TabStop { pos: 90.0, kind: "center".into(), leader: String::new() }, TabStop { pos: 300.5, kind: "right".into(), leader: "dot".into() }];
    let over = Marks { x: CharX { overline: true, ..Default::default() }, ..Default::default() };
    doc.blocks = vec![
        Block::Paragraph(Paragraph { tabs: tabs.clone(), ..Paragraph::text("p", "stops") }),
        Block::Paragraph(Paragraph { inlines: vec![Inline::Text(TextRun { text: "above".into(), marks: over })], ..Paragraph::text("p", "") }),
        para(ParaX { breaks: "letter".into(), ..Default::default() }, "letters"),
        para(ParaX { breaks: "word".into(), ..Default::default() }, "words"),
        para(ParaX { tight: 20, one_line: true, ..Default::default() }, "tightly"),
        para(ParaX::default(), "usual"),
    ];
    for format in FORMATS {
        for out in twice(&doc, format) {
            assert_eq!(find(&out, "stops").tabs, tabs, "{format}");
            assert!(find(&out, "usual").tabs.is_empty());
            let x = &find(&out, "tightly").x;
            assert_eq!((x.tight, x.one_line), (20, true), "{format}");
            let Inline::Text(run) = &find(&out, "above").inlines[0] else { panic!() };
            assert!(run.marks.x.overline && run.marks.underline.is_empty(), "{format}: {:?}", run.marks);
            for (text, breaks) in [("letters", "letter"), ("words", "word"), ("usual", "")] {
                assert_eq!(find(&out, text).x.breaks, breaks, "{format}: {text}");
            }
        }
    }
}

/// The markers of a document's lists, as its page shows them.
fn markers(doc: &Document) -> Vec<String> {
    docscore::to_html(doc).split("data-marker=\"").skip(1).map(|s| s.split('"').next().unwrap_or("").to_string()).collect()
}

#[test]
fn lists_keep_their_numbers() {
    let item = |ordered: bool, level: u8, format: &str, start: u32, text: &str| Block::Paragraph(Paragraph { list: Some(ListInfo { ordered, level, format: format.into(), start, checked: None }), ..Paragraph::text("p", text) });
    let mut doc = Document::new();
    doc.blocks = vec![
        item(true, 0, "decimal:(%1)", 1, "a"),
        item(true, 0, "decimal:(%1)", 1, "b"),
        item(true, 1, "hangul:%2)", 1, "b1"),
        item(true, 1, "hangul:%2)", 1, "b2"),
        item(true, 0, "decimal:(%1)", 1, "c"),
        Block::para("p", "between"),
        // A list of its own, and one that goes on.
        item(true, 0, "decimal:(%1)", 1, "d"),
        Block::para("p", "between"),
        item(true, 0, "decimal:(%1)", 4, "e"),
        item(true, 0, "decimal:(%1)", 4, "f"),
        item(false, 0, "bullet:★", 0, "goods"),
        Block::Paragraph(Paragraph { list: Some(ListInfo { checked: Some(true), ..Default::default() }), ..Paragraph::text("p", "done") }),
        Block::Paragraph(Paragraph { list: Some(ListInfo { checked: Some(false), ..Default::default() }), ..Paragraph::text("p", "open") }),
    ];
    let want = ["(1)", "(2)", "가)", "나)", "(3)", "(1)", "(4)", "(5)"];
    assert_eq!(markers(&doc).iter().take(want.len()).collect::<Vec<_>>(), want, "{}", docscore::to_html(&doc));
    for format in FORMATS {
        for out in twice(&doc, format) {
            assert_eq!(markers(&out).iter().take(want.len()).collect::<Vec<_>>(), want, "{format}");
            assert_eq!(find(&out, "goods").list.as_ref().unwrap().format, "bullet:★", "{format}");
            let checks: Vec<_> = ["done", "open"].iter().map(|t| find(&out, t).list.as_ref().unwrap().checked).collect();
            assert_eq!(checks, [Some(true), Some(false)], "{format}");
            assert_eq!(find(&out, "done").plain(), "done", "{format}");
        }
    }
}

#[test]
fn the_documents_own_styles_survive() {
    let mut doc = Document::new();
    doc.styles = vec![
        StyleSpec { id: "u-비고".into(), name: "비고".into(), base: "p".into(), next: "p".into(), size: 9.0, color: "#336699".into(), bold: Some(true), align: "right".into(), space_before: Some(6.0), indent_left: Some(18.0), indent_first: Some(-9.0), ..Default::default() },
        StyleSpec { id: "u-더-작게".into(), name: "더 작게".into(), base: "u-비고".into(), size: 7.0, ..Default::default() },
        StyleSpec { id: "u-term".into(), name: "Term".into(), kind: "char".into(), italic: Some(true), ..Default::default() },
    ];
    let term = Marks { x: CharX { style: "u-term".into(), ..Default::default() }, ..Default::default() };
    doc.blocks = vec![
        Block::para("u-비고", "styled"),
        Block::para("u-더-작게", "smaller"),
        Block::Paragraph(Paragraph { inlines: vec![Inline::text("a "), Inline::Text(TextRun { text: "word".into(), marks: term })], ..Paragraph::text("p", "") }),
    ];
    for format in FORMATS {
        for out in twice(&doc, format) {
            let p = find(&out, "styled");
            let s = out.styles.iter().find(|s| s.id == p.style).unwrap_or_else(|| panic!("{format}: {} {:?}", p.style, out.styles));
            assert_eq!((s.name.as_str(), s.next.as_str(), s.size, s.color.as_str(), s.bold), ("비고", "p", 9.0, "#336699", Some(true)), "{format}");
            assert_eq!((s.align.as_str(), s.space_before, s.indent_left, s.indent_first), ("right", Some(6.0), Some(18.0), Some(-9.0)), "{format}");
            let Inline::Text(run) = &p.inlines[0] else { panic!() };
            assert_eq!((run.marks.bold, run.marks.size, run.marks.color.as_str()), (false, 0.0, ""), "{format}: the style says it");
            let small = out.styles.iter().find(|s| s.name == "더 작게").unwrap();
            assert_eq!((small.size, small.color.as_str(), small.bold), (7.0, "#336699", Some(true)), "{format}");
            let word = find(&out, "word").inlines.iter().find_map(|i| if let Inline::Text(r) = i { (r.text == "word").then_some(&r.marks) } else { None }).unwrap();
            assert!(word.italic, "{format}");
        }
    }
}

#[test]
fn notes_master_pages_and_new_numbers_survive() {
    let mut doc = Document::new();
    doc.look.x.notes = Some(NoteLook { foot_format: "circled".into(), end_format: "hangul".into(), foot_text: "%1)".into(), end_text: "문%1)".into(), foot_start: 3, foot_restart: "page".into(), rule_length: 50.0, above: 12.0, ..Default::default() });
    doc.look.x.master.insert("all".into(), "<p>under all</p>".into());
    doc.look.x.master.insert("last".into(), "<p>under the last</p>".into());
    let one = PageSetup::a4();
    let mut two = PageSetup::a4();
    two.x = PageX { own: Some(Box::new(SectionParts::default())), master: Some([("odd".to_string(), "<p>under odd ones</p>".to_string())].into()), ..Default::default() };
    doc.page = two;
    let field = |f: &str| Inline::Field { field: f.into() };
    let note = |id: &str, endnote: bool| Inline::Note { id: id.into(), endnote };
    doc.footnotes = vec![Note { id: "1".into(), blocks: vec![Block::para("p", "foot")] }];
    doc.endnotes = vec![Note { id: "e1".into(), blocks: vec![Block::para("p", "end")] }];
    doc.blocks = vec![
        Block::Paragraph(Paragraph { inlines: vec![Inline::text("one"), field("newnum:footnote:7"), note("1", false), note("e1", true), field("pages")], ..Paragraph::text("p", "") }),
        Block::SectionBreak { page: one },
        Block::Paragraph(Paragraph { inlines: vec![field("newnum:table:5"), Inline::text("two")], ..Paragraph::text("p", "") }),
    ];
    for format in FORMATS {
        for out in twice(&doc, format) {
            assert_eq!(out.look.x.notes, doc.look.x.notes, "{format}");
            let text = |m: &std::collections::BTreeMap<String, String>| m.iter().map(|(k, v)| format!("{k}:{}", v.split('>').find_map(|p| p.split('<').next().filter(|t| !t.is_empty())).unwrap_or(""))).collect::<Vec<_>>();
            assert_eq!(text(&out.look.x.master), ["all:under all", "last:under the last"], "{format}");
            assert_eq!(text(out.page.x.master.as_ref().unwrap()), ["odd:under odd ones"], "{format}");
            let fields: Vec<String> = out.paragraphs().iter().flat_map(|p| &p.inlines).filter_map(|i| if let Inline::Field { field } = i { Some(field.clone()) } else { None }).collect();
            assert_eq!(fields, ["newnum:footnote:7", "pages", "newnum:table:5"], "{format}");
            let notes: Vec<String> = out.footnotes.iter().chain(&out.endnotes).map(|n| if let Block::Paragraph(p) = &n.blocks[0] { p.plain() } else { String::new() }).collect();
            assert_eq!(notes, ["foot", "end"], "{format}");
        }
    }
}

#[test]
fn columns_change_within_a_page() {
    let mut doc = Document::new();
    let of = |columns: u8| PageSetup { columns, column_gap: 8.0, continuous: true, ..PageSetup::a4() };
    doc.blocks = vec![
        Block::para("p", "one"),
        Block::SectionBreak { page: PageSetup { column_gap: 8.0, ..PageSetup::a4() } },
        Block::para("p", "left"),
        Block::ColumnBreak,
        Block::para("p", "right"),
        Block::SectionBreak { page: of(2) },
        Block::para("p", "whole"),
        Block::SectionBreak { page: of(1) },
        Block::para("p", "two again"),
    ];
    doc.page = of(2);
    for format in FORMATS {
        for out in twice(&doc, format) {
            let pages: Vec<(u8, bool)> = out.blocks.iter().filter_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).chain([&out.page]).map(|p| (p.columns, p.continuous)).collect();
            assert_eq!(pages, [(1, false), (2, true), (1, true), (2, true)], "{format}");
            let at = out.blocks.iter().position(|b| matches!(b, Block::ColumnBreak));
            assert_eq!(at, Some(3), "{format}: {:?}", out.blocks);
        }
    }
}

#[test]
fn lines_by_the_letters_and_empty_lines_survive() {
    let mut doc = Document::new();
    doc.styles = vec![StyleSpec { id: "p".into(), line_height: Some(1.6), line_rule: "em".into(), ..Default::default() }];
    let em = Block::Paragraph(Paragraph { line_height: Some(1.3), ..Paragraph::text("p", "some") });
    let mut em = em;
    if let Block::Paragraph(p) = &mut em {
        p.x.line_rule = "em".into();
    }
    doc.blocks = vec![
        Block::para("p", "usual"),
        em,
        para(ParaX { line_rule: "gap".into(), line_pt: 6.0, ..Default::default() }, "between"),
        para(ParaX { line_rule: "emLeast".into(), line_pt: 14.0, ..Default::default() }, "least"),
        para(ParaX { line_rule: "exact".into(), line_pt: 20.0, ..Default::default() }, "fixed"),
        para(ParaX { mark_size: 3.0, mark_font: "Batang".into(), ..Default::default() }, ""),
        Block::para("p", "end"),
    ];
    if let Block::Paragraph(p) = &mut doc.blocks[5] {
        p.inlines.clear();
    }
    let check = |out: &Document, format: &str| {
        let s = out.styles.iter().find(|s| s.id == "p").unwrap();
        assert_eq!((s.line_height, s.line_rule.as_str()), (Some(1.6), "em"), "{format}");
        let line = |text: &str| {
            let p = find(out, text);
            (p.x.line_rule.clone(), p.line_height, p.x.line_pt)
        };
        assert_eq!(line("usual"), (String::new(), None, 0.0), "{format}");
        assert_eq!(line("some"), ("em".into(), Some(1.3), 0.0), "{format}");
        assert_eq!(line("between"), ("gap".into(), None, 6.0), "{format}");
        assert_eq!(line("least"), ("emLeast".into(), None, 14.0), "{format}");
        assert_eq!(line("fixed"), ("exact".into(), None, 20.0), "{format}");
        let Block::Paragraph(empty) = &out.blocks[5] else { panic!() };
        assert_eq!((empty.x.mark_size, empty.x.mark_font.as_str()), (3.0, "Batang"), "{format}");
    };
    for format in FORMATS {
        twice(&doc, format).iter().for_each(|out| check(out, format));
    }
    let parts = docscore::editor::to_editor(&doc);
    check(&docscore::editor::from_editor(doc.clone(), &parts), "the editor");
    // Text written into the empty line is as small as it.
    let mut typed = docscore::editor::to_editor(&doc);
    assert!(typed.body.contains("data-mk=\"3|Batang\""), "{}", typed.body);
    let at = typed.body.find("data-mk").unwrap();
    let end = at + typed.body[at..].find("</p>").unwrap();
    let open = at + typed.body[at..].find('>').unwrap() + 1;
    typed.body.replace_range(open..end, "typed");
    let out = docscore::editor::from_editor(doc.clone(), &typed);
    let Inline::Text(run) = &find(&out, "typed").inlines[0] else { panic!() };
    assert_eq!((run.marks.size, find(&out, "typed").x.mark_size), (3.0, 0.0));
    // In the DOCX layout's way: the nearest multiple of the font's line, and the paragraph mark's size.
    let word = docscore::import("a.docx", &docscore::export_words(&doc, "docx").unwrap()).unwrap();
    let s = word.styles.iter().find(|s| s.id == "p").unwrap();
    assert_eq!((s.line_height, s.line_rule.as_str()), (Some((1.6 / docscore::util::word_line(&doc.look.font) * 100.0).round() / 100.0), ""));
    let Block::Paragraph(empty) = &word.blocks[5] else { panic!() };
    assert_eq!((empty.x.mark_size, empty.x.mark_font.as_str()), (3.0, "Batang"));
}

#[test]
fn spaces_at_the_ends_half_spaces_and_link_colours_survive() {
    let mut doc = Document::new();
    doc.look.x.half_spaces = true;
    let link = Marks { link: "https://example.com/".into(), color: "#ff0000".into(), ..Default::default() };
    doc.blocks = vec![
        Block::Paragraph(Paragraph::text("p", "  two  before")),
        Block::Paragraph(Paragraph { inlines: vec![Inline::Text(TextRun { text: "red link".into(), marks: link })], ..Paragraph::text("p", "") }),
    ];
    for format in FORMATS {
        for out in twice(&doc, format) {
            assert!(out.look.x.half_spaces, "{format}");
            assert_eq!(find(&out, "before").plain(), "  two  before", "{format}");
            let Inline::Text(run) = &find(&out, "red link").inlines[0] else { panic!() };
            assert_eq!((run.marks.color.as_str(), run.marks.link.as_str()), ("#ff0000", "https://example.com/"), "{format}");
        }
    }
    // The page shows every space, and gives them back as spaces.
    let html = docscore::to_html(&doc);
    assert!(html.contains("\u{a0} two \u{a0}before"), "{html}");
}
