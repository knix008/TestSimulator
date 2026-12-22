//! The DOC (97–2003) writer read back by the .doc reader: formatting, lists, tables,
//! pictures, headers and footers, notes, fields, sections and page setup come back.

use docscore::model::*;
use docscore::{export, import};

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";

fn run(text: &str, marks: Marks) -> Inline {
    Inline::Text(TextRun { text: text.into(), marks })
}

fn para(text: &str) -> Paragraph {
    Paragraph::text("p", text)
}

fn back(doc: &Document) -> Document {
    let bytes = export(doc, "doc").expect("write .doc");
    // A compound file whose WordDocument stream starts with the Word magic number.
    assert_eq!(&bytes[..8], &[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
    import("check.doc", &bytes).expect("read .doc")
}

fn find<'a>(doc: &'a Document, text: &str) -> &'a Paragraph {
    fn walk<'a>(blocks: &'a [Block], text: &str) -> Option<&'a Paragraph> {
        for b in blocks {
            match b {
                Block::Paragraph(p) if p.plain().contains(text) => return Some(p),
                Block::Table(t) => {
                    for row in &t.rows {
                        for cell in &row.cells {
                            if let Some(p) = walk(&cell.blocks, text) {
                                return Some(p);
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        None
    }
    walk(&doc.blocks, text).unwrap_or_else(|| panic!("{text:?} not found in {:#?}", doc.blocks))
}

fn run_with<'a>(p: &'a Paragraph, text: &str) -> &'a TextRun {
    p.inlines.iter().find_map(|i| if let Inline::Text(r) = i { r.text.contains(text).then_some(r) } else { None }).unwrap_or_else(|| panic!("run {text:?} in {:?}", p.inlines))
}

fn tables(doc: &Document) -> Vec<&Table> {
    doc.blocks.iter().filter_map(|b| if let Block::Table(t) = b { Some(t) } else { None }).collect()
}

#[test]
fn character_formatting() {
    let mut doc = Document::new();
    let p = Paragraph::styled(
        "p",
        vec![
            run("Big ", Marks { size: 18.0, font: "Arial".into(), ..Default::default() }),
            run("blue ", Marks { color: "#1f4e79".into(), bold: true, italic: true, ..Default::default() }),
            run("marked ", Marks { highlight: "#00ff00".into(), ..Default::default() }),
            run("double ", Marks { underline: "double".into(), ..Default::default() }),
            run("caps ", Marks { small_caps: true, ..Default::default() }),
            run("wide ", Marks { spacing: 2.0, ..Default::default() }),
            run("code", Marks { code: true, ..Default::default() }),
            run(" 바탕", Marks { font: "바탕".into(), ..Default::default() }),
        ],
    );
    doc.blocks = vec![Block::Paragraph(p)];
    let doc = back(&doc);
    let p = find(&doc, "Big");
    let big = run_with(p, "Big");
    assert_eq!((big.marks.size, big.marks.font.as_str()), (18.0, "Arial"));
    let blue = run_with(p, "blue");
    assert!(blue.marks.bold && blue.marks.italic);
    assert_eq!(blue.marks.color, "#1f4e79");
    assert_eq!(run_with(p, "marked").marks.highlight, "#00ff00");
    assert_eq!(run_with(p, "double").marks.underline, "double");
    assert!(run_with(p, "caps").marks.small_caps);
    assert_eq!(run_with(p, "wide").marks.spacing, 2.0);
    assert!(run_with(p, "code").marks.code);
    assert_eq!(run_with(p, "바탕").marks.font, "바탕");
}

#[test]
fn paragraph_formatting() {
    let mut doc = Document::new();
    let mut a = para("Centred and indented");
    a.align = "center".into();
    a.indent_left = 36.0;
    a.indent_right = 18.0;
    a.indent_first = 12.0;
    a.space_before = Some(6.0);
    a.space_after = Some(12.0);
    a.line_height = Some(1.5);
    a.keep_with_next = true;
    a.keep_lines = true;
    let mut b = para("Boxed");
    b.border = "1pt solid #000000".into();
    b.shading = "#ffff00".into();
    b.page_break_before = true;
    b.align = "justify".into();
    let mut c = para("Heading two");
    c.style = "h2".into();
    doc.blocks = vec![Block::Paragraph(a), Block::Rule, Block::Paragraph(b), Block::Paragraph(c)];
    let doc = back(&doc);
    let a = find(&doc, "Centred");
    assert_eq!(a.align, "center");
    assert_eq!((a.indent_left, a.indent_right, a.indent_first), (36.0, 18.0, 12.0));
    assert_eq!((a.space_before, a.space_after, a.line_height), (Some(6.0), Some(12.0), Some(1.5)));
    assert!(a.keep_with_next && a.keep_lines);
    assert!(doc.blocks.iter().any(|b| matches!(b, Block::Rule)), "horizontal rule");
    let b = find(&doc, "Boxed");
    assert_eq!(b.align, "justify");
    assert!(b.page_break_before);
    assert!(b.border.contains("solid"), "border {:?}", b.border);
    assert_eq!(b.shading, "#ffff00");
    assert_eq!(find(&doc, "Heading two").style, "h2");
}

#[test]
fn lists() {
    let mut doc = Document::new();
    let item = |text: &str, ordered: bool, level: u8, format: &str, start: u32| {
        let mut p = para(text);
        p.list = Some(ListInfo { ordered, level, format: format.into(), start, checked: None });
        Block::Paragraph(p)
    };
    doc.blocks = vec![
        item("three", true, 0, "decimal", 3),
        item("four", true, 0, "decimal", 0),
        item("roman", true, 1, "lower-roman", 0),
        item("letter", true, 1, "upper-alpha", 0),
        item("square", false, 0, "square", 0),
        Block::Paragraph(para("after")),
    ];
    let doc = back(&doc);
    let three = find(&doc, "three").list.clone().expect("list");
    assert!(three.ordered && three.start == 3 && three.format == "decimal", "{three:?}");
    assert!(find(&doc, "three").plain() == "three", "marker removed");
    assert_eq!(find(&doc, "four").list.as_ref().map(|l| l.start), Some(0));
    let roman = find(&doc, "roman").list.clone().expect("list");
    assert_eq!((roman.level, roman.format.as_str()), (1, "lower-roman"));
    let letter = find(&doc, "letter").list.clone().expect("list");
    assert_eq!((letter.level, letter.format.as_str()), (1, "upper-alpha"));
    let square = find(&doc, "square").list.clone().expect("list");
    assert!(!square.ordered && square.format == "square");
    assert!(find(&doc, "after").list.is_none());
    assert_eq!(find(&doc, "four").indent_left, 0.0);
}

#[test]
fn tables_with_merges_widths_and_shading() {
    let cell = |text: &str| Cell { blocks: vec![Block::para("p", text)], colspan: 1, rowspan: 1, ..Default::default() };
    let mut tall = cell("tall");
    tall.rowspan = 2;
    tall.valign = "middle".into();
    let mut wide = cell("wide");
    wide.colspan = 2;
    wide.shading = "#ff0000".into();
    let table = Table {
        rows: vec![
            Row { cells: vec![cell("H1"), cell("H2"), cell("H3")], height: 0.0 },
            Row { cells: vec![tall, wide], height: 30.0 },
            Row { cells: vec![cell("b"), cell("c")], height: 0.0 },
        ],
        widths: vec![100.0, 150.0, 200.0],
        borders: "grid".into(),
        header_rows: 1,
        ..Default::default()
    };
    let plain = Table { rows: vec![Row { cells: vec![cell("x"), cell("y")], height: 0.0 }], borders: "none".into(), ..Default::default() };
    let lines = Table { rows: vec![Row { cells: vec![cell("p"), cell("q")], height: 0.0 }], borders: "horizontal".into(), ..Default::default() };
    let mut doc = Document::new();
    doc.blocks = vec![Block::Table(table), Block::para("p", "between"), Block::Table(plain), Block::para("p", "and"), Block::Table(lines)];
    let doc = back(&doc);
    let t = tables(&doc);
    assert_eq!(t.len(), 3);
    assert_eq!(t[0].widths, vec![100.0, 150.0, 200.0]);
    assert_eq!(t[0].header_rows, 1);
    assert_eq!(t[0].rows.len(), 3);
    let r1 = &t[0].rows[1];
    assert_eq!(r1.height, 30.0);
    assert_eq!((r1.cells[0].rowspan, r1.cells[0].valign.as_str()), (2, "middle"));
    assert_eq!((r1.cells[1].colspan, r1.cells[1].shading.as_str()), (2, "#ff0000"));
    assert_eq!(t[0].rows[2].cells.len(), 2, "the covered slot is not a cell");
    assert_eq!(t[0].borders, "grid");
    assert_eq!(t[1].borders, "none");
    assert_eq!(t[2].borders, "horizontal");
    assert!(find(&doc, "between").list.is_none());
}

#[test]
fn pictures_keep_their_size() {
    let mut doc = Document::new();
    let image = Image { src: PNG.into(), width: 72.0, height: 36.0, ..Default::default() };
    doc.blocks = vec![Block::Paragraph(Paragraph::styled("p", vec![Inline::text("before "), Inline::Image(image), Inline::text(" after")]))];
    let doc = back(&doc);
    let p = find(&doc, "before");
    let img = p.inlines.iter().find_map(|i| if let Inline::Image(img) = i { Some(img) } else { None }).expect("picture");
    assert_eq!((img.width, img.height), (72.0, 36.0));
    let (mime, bytes) = docscore::util::parse_data_url(&img.src).expect("data url");
    let (_, original) = docscore::util::parse_data_url(PNG).unwrap();
    assert_eq!(mime, "image/png");
    assert_eq!(bytes, original);
}

#[test]
fn headers_footers_and_notes() {
    let mut doc = Document::new();
    doc.header = vec![Block::para("p", "Odd header")];
    doc.footer = vec![Block::Paragraph(Paragraph::styled("p", vec![Inline::text("Page "), Inline::Field { field: "page".into() }]))];
    doc.first_header = vec![Block::para("p", "First header")];
    doc.different_first = true;
    doc.even_header = vec![Block::para("p", "Even header")];
    doc.different_odd_even = true;
    doc.blocks = vec![Block::Paragraph(Paragraph::styled(
        "p",
        vec![Inline::text("Body"), Inline::Note { id: "a".into(), endnote: false }, Inline::text(" more"), Inline::Note { id: "b".into(), endnote: true }],
    ))];
    doc.footnotes = vec![Note { id: "a".into(), blocks: vec![Block::para("p", "Foot text")] }];
    doc.endnotes = vec![Note { id: "b".into(), blocks: vec![Block::para("p", "End text")] }];
    let doc = back(&doc);
    let plain = |blocks: &[Block]| blocks.iter().map(|b| if let Block::Paragraph(p) = b { p.plain() } else { String::new() }).collect::<Vec<_>>().join("|");
    assert_eq!(plain(&doc.header), "Odd header");
    assert_eq!(plain(&doc.first_header), "First header");
    assert_eq!(plain(&doc.even_header), "Even header");
    assert!(doc.different_first && doc.different_odd_even);
    let footer = match &doc.footer[0] {
        Block::Paragraph(p) => p,
        other => panic!("{other:?}"),
    };
    assert!(footer.inlines.iter().any(|i| matches!(i, Inline::Field { field } if field == "page")), "{:?}", footer.inlines);
    assert_eq!(doc.footnotes.len(), 1);
    assert_eq!(plain(&doc.footnotes[0].blocks), "Foot text");
    assert_eq!(doc.endnotes.len(), 1);
    assert_eq!(plain(&doc.endnotes[0].blocks), "End text");
    let body = find(&doc, "Body");
    let notes: Vec<(String, bool)> = body.inlines.iter().filter_map(|i| if let Inline::Note { id, endnote } = i { Some((id.clone(), *endnote)) } else { None }).collect();
    assert_eq!(notes, vec![(doc.footnotes[0].id.clone(), false), (doc.endnotes[0].id.clone(), true)]);
}

#[test]
fn sections_and_page_setup() {
    let mut doc = Document::new();
    let first = PageSetup { width: 297.0, height: 210.0, margin_left: 20.0, margin_right: 15.0, margin_top: 30.0, margin_bottom: 10.0, columns: 2, column_gap: 10.0, start_number: 5, ..PageSetup::a4() };
    doc.page = PageSetup { width: 215.9, height: 279.4, ..PageSetup::a4() };
    doc.blocks = vec![Block::para("p", "Landscape part"), Block::SectionBreak { page: first.clone() }, Block::para("p", "Letter part")];
    let doc = back(&doc);
    let section = doc.blocks.iter().find_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).expect("section break");
    assert_eq!((section.width, section.height), (297.0, 210.0));
    assert_eq!((section.margin_left, section.margin_right, section.margin_top, section.margin_bottom), (20.0, 15.0, 30.0, 10.0));
    assert_eq!((section.columns, section.column_gap, section.start_number), (2, 10.0, 5));
    assert_eq!((doc.page.width, doc.page.height), (215.9, 279.4));
    assert_eq!(doc.blocks.iter().filter(|b| matches!(b, Block::Paragraph(_))).count(), 2);
}

#[test]
fn fields_links_and_contents() {
    let mut doc = Document::new();
    let mut h = para("Intro");
    h.style = "h1".into();
    let if_field = docscore::merge::IfField { field: "City".into(), op: "=".into(), value: "Seoul".into(), then: "Hi".into(), otherwise: "Hello".into() }.code();
    doc.blocks = vec![
        Block::Toc { levels: 2, label: String::new(), x: Default::default() },
        Block::Paragraph(h),
        Block::Paragraph(Paragraph::styled(
            "p",
            vec![
                Inline::text("Dear "),
                Inline::Field { field: "merge:Name".into() },
                Inline::text(", "),
                Inline::Field { field: if_field.clone() },
                Inline::Field { field: "mergenext".into() },
                Inline::text(" see "),
                run("site", Marks { link: "https://example.com/a".into(), ..Default::default() }),
                Inline::text(" and "),
                run("intro", Marks { link: "#intro".into(), ..Default::default() }),
                Inline::Field { field: "date".into() },
            ],
        )),
    ];
    let doc = back(&doc);
    assert!(matches!(doc.blocks.first(), Some(Block::Toc { levels: 2, .. })), "{:?}", doc.blocks.first());
    let p = find(&doc, "Dear");
    let fields: Vec<&str> = p.inlines.iter().filter_map(|i| if let Inline::Field { field } = i { Some(field.as_str()) } else { None }).collect();
    assert_eq!(fields, vec!["merge:Name", if_field.as_str(), "mergenext", "date"]);
    assert_eq!(run_with(p, "site").marks.link, "https://example.com/a");
    assert_eq!(run_with(p, "intro").marks.link, "#intro");
    assert!(!p.plain().contains("MERGEFIELD"), "no field code shown: {}", p.plain());
}

#[test]
fn written_twice_is_the_same() {
    let mut doc = Document::new();
    doc.blocks = vec![Block::para("h1", "Title"), Block::para("p", "Text")];
    doc.meta.title = "Twice".into();
    let once = back(&doc);
    let twice = back(&once);
    assert_eq!(once.blocks, twice.blocks);
    assert_eq!(twice.meta.title, "Twice");
}

#[test]
fn comments_come_back_with_their_text_author_and_range() {
    let mut doc = Document::new();
    let commented = Marks { comment: "c1".into(), ..Default::default() };
    let other = Marks { comment: "c2".into(), ..Default::default() };
    doc.blocks = vec![
        Block::Paragraph(Paragraph { style: "p".into(), inlines: vec![run("Before ", Marks::default()), run("the commented words", commented), run(" after.", Marks::default())], ..Default::default() }),
        Block::Paragraph(Paragraph { style: "p".into(), inlines: vec![run("Second ", Marks::default()), run("note here", other)], ..Default::default() }),
    ];
    doc.comments = vec![
        Comment { id: "c1".into(), author: "Alex Kim".into(), text: "Check this".into(), ..Default::default() },
        Comment { id: "c2".into(), author: "김민수".into(), text: "두 번째 메모".into(), ..Default::default() },
    ];
    let back = back(&doc);
    assert_eq!(back.comments.len(), 2, "{:?}", back.comments);
    assert_eq!(back.comments[0].author, "Alex Kim");
    assert_eq!(back.comments[0].text, "Check this");
    assert_eq!(back.comments[1].author, "김민수");
    assert_eq!(back.comments[1].text, "두 번째 메모");
    let marked = |id: &str| -> String {
        back.paragraphs().iter().flat_map(|p| p.inlines.iter()).filter_map(|i| if let Inline::Text(r) = i { (r.marks.comment == id).then(|| r.text.clone()) } else { None }).collect()
    };
    assert_eq!(marked(&back.comments[0].id), "the commented words");
    assert_eq!(marked(&back.comments[1].id), "note here");
    assert!(find(&back, "Before").plain().contains("Before the commented words after."));
}
