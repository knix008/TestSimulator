//! Sections (columns, the line between them, continuous and next-page breaks) and master documents
//! in the files that keep them.

use docscore::model::*;
use docscore::util::ZipIn;
use docscore::{export, import};

fn text(line: &str) -> Block {
    Block::para("p", line)
}

fn section(columns: u8, gap: f32, line: bool, continuous: bool) -> PageSetup {
    PageSetup { columns, column_gap: gap, column_line: line, continuous, ..PageSetup::a4() }
}

/// What a document's sections are: their text and setup.
fn sections(doc: &Document) -> Vec<(String, PageSetup)> {
    let mut out = vec![(String::new(), PageSetup::default())];
    for block in &doc.blocks {
        match block {
            Block::SectionBreak { page } => {
                out.last_mut().unwrap().1 = page.clone();
                out.push((String::new(), PageSetup::default()));
            }
            Block::Paragraph(p) => {
                let last = &mut out.last_mut().unwrap().0;
                if !last.is_empty() {
                    last.push('/');
                }
                last.push_str(&p.plain());
            }
            Block::Table(_) => out.last_mut().unwrap().0.push('T'),
            Block::PageBreak => out.last_mut().unwrap().0.push('|'),
            _ => {}
        }
    }
    out.last_mut().unwrap().1 = doc.page.clone();
    out
}

fn part(bytes: &[u8], name: &str) -> String {
    ZipIn::open(bytes).unwrap().text(name).unwrap()
}

/// One column, two with a line, one again, three, then a landscape page.
fn mixed() -> Document {
    let mut doc = Document::new();
    doc.blocks = vec![
        text("title"),
        Block::SectionBreak { page: section(1, 12.7, false, false) },
        text("two a"),
        Block::ColumnBreak,
        text("two b"),
        Block::SectionBreak { page: section(2, 8.0, true, true) },
        text("middle"),
        Block::SectionBreak { page: section(1, 8.0, false, true) },
        text("three"),
        Block::SectionBreak { page: section(3, 5.0, false, true) },
        text("wide"),
    ];
    doc.page = PageSetup { width: 297.0, height: 210.0, margin_left: 15.0, ..section(2, 20.0, false, false) };
    doc.header = vec![text("Head")];
    doc
}

#[test]
fn odt_keeps_columns_and_section_breaks() {
    let doc = mixed();
    let bytes = export(&doc, "odt").unwrap();
    let content = part(&bytes, "content.xml");
    assert_eq!(content.matches("<text:section ").count(), 3, "{content}");
    assert!(content.contains(r#"<style:columns fo:column-count="2" fo:column-gap="8mm"><style:column-sep "#), "{content}");
    assert!(content.contains(r#"text:dont-balance-text-columns="false""#), "columns above a continuous section end even");
    let back = import("a.odt", &bytes).unwrap();
    let got = sections(&back);
    let want = sections(&doc);
    assert_eq!(got.iter().map(|s| s.0.as_str()).collect::<Vec<_>>(), ["title", "two a/two b", "middle", "three", "wide"]);
    for (i, (got, want)) in got.iter().zip(&want).enumerate() {
        let (g, w) = (&got.1, &want.1);
        assert_eq!((g.columns, g.continuous, g.column_line), (w.columns, w.continuous, w.column_line), "section {i}: {g:?}");
        if w.columns > 1 {
            assert!((g.column_gap - w.column_gap).abs() < 0.1, "section {i}: gap {}", g.column_gap);
        }
        assert!((g.width - w.width).abs() < 0.2 && (g.margin_left - w.margin_left).abs() < 0.2 && (g.margin_top - w.margin_top).abs() < 0.2, "section {i}: {g:?}");
    }
    assert!(back.blocks.iter().any(|b| matches!(b, Block::ColumnBreak)));
    assert_eq!(back.header.len(), 1, "the header comes back");
    // And nothing grows or drifts when it is saved again.
    let twice = import("a.odt", &export(&back, "odt").unwrap()).unwrap();
    assert_eq!(twice.blocks, back.blocks);
    assert_eq!(twice.page, back.page);
}

#[test]
fn odt_sections_that_start_with_a_table_or_have_one_column() {
    let mut doc = Document::new();
    let table = docscore::from_html("<table><tr><td>a</td></tr></table>").blocks.remove(0);
    doc.blocks = vec![
        text("one"),
        Block::SectionBreak { page: section(1, 12.7, false, false) },
        table,
        Block::SectionBreak { page: section(2, 10.0, true, false) },
        text("single"),
        Block::SectionBreak { page: section(1, 10.0, false, false) },
        text("same page"),
    ];
    doc.page = section(1, 12.7, false, true);
    let back = import("a.odt", &export(&doc, "odt").unwrap()).unwrap();
    let got: Vec<(String, u8, bool)> = sections(&back).into_iter().map(|(t, p)| (t, p.columns, p.continuous)).collect();
    assert_eq!(got, [("one".into(), 1, false), ("T".into(), 2, false), ("single".into(), 1, false), ("same page".into(), 1, true)]);
}

#[test]
fn odt_whole_document_in_columns() {
    let mut doc = Document::new();
    doc.blocks = vec![text("a"), text("b")];
    doc.page = section(2, 9.0, true, false);
    let bytes = export(&doc, "odt").unwrap();
    assert!(!part(&bytes, "content.xml").contains("<text:section "), "the page's own columns");
    let back = import("a.odt", &bytes).unwrap();
    assert_eq!((back.page.columns, back.page.column_line), (2, true));
    assert!((back.page.column_gap - 9.0).abs() < 0.1);
    assert_eq!(back.blocks, doc.blocks);
}

#[test]
fn odt_sections_as_another_program_writes_them() {
    let doc = mixed();
    let bytes = export(&doc, "odt").unwrap();
    // No gap on the columns element, each column's own margins; a plain section round the first lines.
    let mut zip = ZipIn::open(&bytes).unwrap();
    let mut out = docscore::util::ZipOut::new();
    for name in zip.names() {
        let data = zip.bytes(&name).unwrap();
        let data = if name == "content.xml" {
            let xml = String::from_utf8(data).unwrap();
            let xml = xml
                .replace(r#"fo:column-count="2" fo:column-gap="8mm">"#, r#"fo:column-count="2">"#)
                .replace(r#"style:style="solid"/></style:columns>"#, r#"style:style="solid"/><style:column style:rel-width="1*" fo:start-indent="0cm" fo:end-indent="0.4cm"/><style:column style:rel-width="1*" fo:start-indent="0.4cm" fo:end-indent="0cm"/></style:columns>"#)
                .replace(r#" omd:section="1""#, "")
                .replace("<office:text>", r#"<office:text><text:section text:name="Notes">"#)
                .replacen("</text:p>", "</text:p></text:section>", 1);
            xml.into_bytes()
        } else {
            data
        };
        out.add(&name, &data, name == "mimetype").unwrap();
    }
    let back = import("a.odt", &out.finish().unwrap()).unwrap();
    let got = sections(&back);
    assert_eq!(got.iter().map(|s| (s.0.as_str(), s.1.columns)).collect::<Vec<_>>(), [("title", 1), ("two a/two b", 2), ("middle", 1), ("three", 3), ("wide", 2)]);
    assert!((got[1].1.column_gap - 8.0).abs() < 0.1, "{:?}", got[1].1);
    assert!(got[1].1.column_line);
}

#[test]
fn the_line_between_columns_in_word_files_and_pages() {
    let doc = mixed();
    for format in ["docx", "doc", "odocx"] {
        let back = import(&format!("a.{format}"), &export(&doc, format).unwrap()).unwrap();
        let lines: Vec<(u8, bool)> = sections(&back).iter().map(|s| (s.1.columns, s.1.column_line)).collect();
        assert_eq!(lines, [(1, false), (2, true), (1, false), (3, false), (2, false)], "{format}");
    }
    let html = String::from_utf8(export(&doc, "html").unwrap()).unwrap();
    assert!(html.contains("column-gap:8mm;column-rule:"), "{html}");
    let back = docscore::editor::from_editor(doc.clone(), &docscore::editor::to_editor(&doc));
    assert_eq!(back.blocks, doc.blocks);
}

// ───────────────────────── master documents

fn master() -> Document {
    let mut doc = docscore::from_html(r#"<h1>Book</h1><p>Start<sup class="fn-ref" data-note="1">1</sup></p><div data-note-body="1"><p>Own</p></div>"#);
    let sub = docscore::from_html(r#"<h1>Chapter one</h1><p>Text<sup class="fn-ref" data-note="1">1</sup></p><div data-note-body="1"><p>Of the chapter</p></div>"#);
    let ready = docscore::master::part(sub, &docscore::master::Taken { notes: vec!["1".into()], ..Default::default() }, Some(&doc.page), false);
    doc.blocks.push(Block::SubDoc(SubDoc::new("chapters/one & two.docx")));
    doc.blocks.extend(ready.blocks);
    doc.blocks.push(Block::SubDocEnd);
    doc.blocks.push(Block::SubDoc(SubDoc { href: "C:/books/나.odt".into(), collapsed: true, ..Default::default() }));
    doc.blocks.push(Block::SubDocEnd);
    doc.blocks.push(text("The end"));
    doc.footnotes.extend(ready.footnotes);
    doc
}

fn hrefs(doc: &Document) -> Vec<(String, usize)> {
    docscore::master::links(doc).into_iter().map(|l| (l.href, l.blocks)).collect()
}

#[test]
fn odocx_keeps_links_and_their_text() {
    let doc = master();
    let back = import("m.odocx", &export(&doc, "odocx").unwrap()).unwrap();
    assert_eq!(back.blocks, doc.blocks);
    assert_eq!(back.footnotes.len(), 2);
}

#[test]
fn docx_keeps_the_links() {
    let doc = master();
    let bytes = export(&doc, "docx").unwrap();
    let body = part(&bytes, "word/document.xml");
    assert_eq!(body.matches("<w:subDoc r:id=").count(), 2, "{body}");
    assert!(!body.contains("Chapter one"), "the linked file's text stays in its file");
    let rels = part(&bytes, "word/_rels/document.xml.rels");
    assert!(rels.contains(r#"relationships/subDocument" Target="chapters/one%20%26%20two.docx" TargetMode="External""#), "{rels}");
    assert!(rels.contains(r#"Target="file:///C:/books/%EB%82%98.odt""#), "{rels}");
    assert!(!part(&bytes, "word/footnotes.xml").contains("Of the chapter"));
    let back = import("m.docx", &bytes).unwrap();
    assert_eq!(hrefs(&back), [("chapters/one & two.docx".to_string(), 0), ("C:/books/나.odt".to_string(), 0)]);
    assert_eq!(back.footnotes.len(), 1);
    assert_eq!(back.blocks.len(), 7);
}

#[test]
fn odt_and_odm_keep_links_and_text() {
    let doc = master();
    for (format, kind) in [("odt", "application/vnd.oasis.opendocument.text"), ("odm", "application/vnd.oasis.opendocument.text-master")] {
        let bytes = export(&doc, format).unwrap();
        assert_eq!(part(&bytes, "mimetype"), kind);
        assert!(part(&bytes, "META-INF/manifest.xml").contains(kind), "{format}: the manifest names the same kind");
        let content = part(&bytes, "content.xml");
        assert!(content.contains(r#"<text:section-source xlink:type="simple" xlink:show="embed" xlink:href="../chapters/one%20%26%20two.docx"/>"#), "{content}");
        assert!(content.contains(r#"xlink:href="file:///C:/books/%EB%82%98.odt""#), "{content}");
        assert_eq!(docscore::detect("x.bin", &bytes), docscore::Kind::Odt);
        let back = import(&format!("m.{format}"), &bytes).unwrap();
        assert_eq!(hrefs(&back), [("chapters/one & two.docx".to_string(), 2), ("C:/books/나.odt".to_string(), 0)], "{format}");
        assert!(docscore::master::links(&back)[1].collapsed);
        assert_eq!(back.footnotes.len(), 2, "{format}: the notes of the text come along");
        assert!(matches!(back.blocks.last(), Some(Block::Paragraph(p)) if p.plain() == "The end"));
    }
}

#[test]
fn other_formats_get_the_complete_text() {
    let doc = master();
    for format in ["rtf", "doc", "html", "md", "txt", "epub", "hwpx"] {
        let back = import(&format!("m.{format}"), &export(&doc, format).unwrap()).unwrap();
        let all = back.plain_text();
        let chapter = all.find("Chapter one").unwrap_or_else(|| panic!("{format}: {all}"));
        assert!(chapter > all.find("Start").unwrap() && chapter < all.find("The end").unwrap(), "{format}: in its place");
    }
}

#[test]
fn headings_of_linked_documents_are_in_the_contents() {
    let mut doc = master();
    doc.blocks.insert(0, Block::Toc { levels: 3, label: String::new(), x: Default::default() });
    let html = String::from_utf8(export(&doc, "html").unwrap()).unwrap();
    let toc = &html[html.find("data-toc").unwrap()..];
    assert!(toc[..toc.find("</div>").unwrap()].contains("Chapter one"), "{toc}");
}

/// Column kinds (parallel, balanced), the line's kind, width and colour, and column breaks in the HWP
/// formats and the OpenDocument file (where they have words for them).
#[test]
fn column_kinds_and_lines_go_through_the_files() {
    let mut first = PageSetup { columns: 2, column_gap: 8.0, column_line: true, ..PageSetup::a4() };
    first.x.column_kind = "parallel".into();
    first.x.column_rule_style = "dashed".into();
    first.x.column_rule_width = 1.42;
    first.x.column_rule_color = "#ff0000".into();
    let mut last = PageSetup { columns: 3, column_gap: 5.0, column_line: true, continuous: true, ..PageSetup::a4() };
    last.x.column_kind = "balanced".into();
    last.x.column_rule_style = "double".into();
    let mut doc = Document::new();
    doc.blocks = vec![text("left"), Block::ColumnBreak, text("right"), Block::SectionBreak { page: first.clone() }, text("one"), Block::ColumnBreak, text("two")];
    doc.page = last.clone();
    for format in ["hwp", "hwpx"] {
        let bytes = export(&doc, format).unwrap();
        let back = import(&format!("a.{format}"), &bytes).unwrap();
        let got = sections(&back);
        assert_eq!(got.len(), 2, "{format}: {got:?}");
        for (g, w) in got.iter().map(|s| &s.1).zip([&first, &last]) {
            assert_eq!((g.columns, g.column_line), (w.columns, w.column_line), "{format}");
            assert_eq!(g.x.column_kind, w.x.column_kind, "{format}");
            assert_eq!(g.x.column_rule_style, w.x.column_rule_style, "{format}");
            assert_eq!(g.x.column_rule_color, w.x.column_rule_color, "{format}");
            assert!((g.x.column_rule_width - w.x.column_rule_width).abs() < 0.05, "{format}: {}", g.x.column_rule_width);
        }
        assert_eq!(back.blocks.iter().filter(|b| matches!(b, Block::ColumnBreak)).count(), 2, "{format}: column breaks");
    }
    let content = part(&export(&doc, "odt").unwrap(), "content.xml");
    assert!(content.contains(r##"style:width="1.42pt" style:color="#ff0000" style:height="100%" style:style="dashed""##), "{content}");
    let back = import("a.odt", &export(&doc, "odt").unwrap()).unwrap();
    let got = sections(&back);
    assert_eq!((got[0].1.x.column_rule_style.as_str(), got[0].1.x.column_rule_color.as_str()), ("dashed", "#ff0000"));
    assert_eq!(got[0].1.x.column_kind, "parallel", "kept for the OpenDocument file");
    let back = import("a.docx", &export(&doc, "docx").unwrap()).unwrap();
    let got = sections(&back);
    assert_eq!((got[0].1.x.column_kind.as_str(), got[1].1.x.column_kind.as_str()), ("parallel", "balanced"), "kept for the DOCX file");
    assert_eq!(got[1].1.x.column_rule_style, "double");
}
