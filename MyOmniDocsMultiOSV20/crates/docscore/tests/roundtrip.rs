//! Every writer's output read back by the matching reader: what was written must come back.

use docscore::model::*;
use docscore::{export, import};

/// A document with one of most things: headings, styles, marks, lists, a task list, a table
/// with merged cells, a picture, a footnote, a comment, a tracked change, fields, a page break.
fn sample() -> Document {
    let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
    let html = format!(
        r#"<p class="title">Sample Title</p>
<h1>Chapter One</h1>
<p>Plain <b>bold</b> <i>italic</i> <u>under</u> <s>strike</s> x<sup>2</sup> H<sub>2</sub>O <span style="color:#c00000">red</span> <a href="https://example.com/">link</a> 한글 텍스트<sup class="fn-ref" data-note="1">1</sup></p>
<h2>Lists</h2>
<ul><li>apple</li><li>banana<ul><li>nested</li></ul></li></ul>
<ol><li>first</li><li>second</li></ol>
<ul class="task-list"><li data-checked="true">done task</li><li data-checked="false">open task</li></ul>
<p class="quote">A quotation.</p>
<table data-borders="grid"><tr><th>Name</th><th>Value</th></tr><tr><td colspan="2">merged cell</td></tr><tr><td>a</td><td>1</td></tr></table>
<p style="text-align:center"><img src="{png}" alt="dot" style="width:20pt;height:20pt"></p>
<hr class="page-break">
<h1>Chapter Two</h1>
<p>Page <span class="field" data-field="page">1</span> with <span data-comment="c1" data-comment-text="Check this" data-comment-author="Kim">commented text</span> and <ins data-author="Lee" data-date="2024-01-01T00:00:00Z">inserted</ins> words.</p>
<pre>let x = 1;</pre>
<div data-note-body="1"><p>The footnote text.</p></div>"#
    );
    let mut doc = docscore::from_html(&html);
    doc.meta.title = "Round Trip".into();
    doc.meta.author = "Tester".into();
    doc
}

fn texts(doc: &Document) -> String {
    doc.plain_text()
}

fn styles(doc: &Document) -> Vec<String> {
    doc.paragraphs().iter().map(|p| p.style.clone()).collect()
}

fn find<'a>(doc: &'a Document, text: &str) -> &'a Paragraph {
    doc.paragraphs().into_iter().find(|p| p.plain().contains(text)).unwrap_or_else(|| panic!("no paragraph with {text:?} in:\n{}", doc.plain_text()))
}

fn run_with<'a>(p: &'a Paragraph, text: &str) -> &'a TextRun {
    p.inlines
        .iter()
        .find_map(|i| match i {
            Inline::Text(r) if r.text.contains(text) => Some(r),
            _ => None,
        })
        .unwrap_or_else(|| panic!("no run {text:?} in {:?}", p.inlines))
}

fn first_table(doc: &Document) -> &Table {
    doc.blocks.iter().find_map(|b| if let Block::Table(t) = b { Some(t) } else { None }).expect("a table")
}

#[test]
fn sample_parses() {
    let doc = sample();
    assert!(styles(&doc).contains(&"h1".to_string()));
    assert_eq!(doc.footnotes.len(), 1);
    assert!(doc.comments.len() == 1, "comments: {:?}", doc.comments);
    let p = find(&doc, "Plain");
    assert!(run_with(p, "bold").marks.bold);
    assert_eq!(run_with(p, "red").marks.color, "#c00000");
}

fn check_common(name: &str, doc: &Document, rich: bool) {
    let all = texts(doc);
    for needle in ["Sample Title", "Chapter One", "bold", "한글 텍스트", "apple", "nested", "second", "merged cell", "Chapter Two", "let x = 1;"] {
        assert!(all.contains(needle), "{name}: {needle:?} missing in\n{all}");
    }
    let st = styles(doc);
    assert!(st.contains(&"h1".to_string()), "{name}: no h1 in {st:?}");
    assert!(st.contains(&"h2".to_string()), "{name}: no h2 in {st:?}");
    let t = first_table(doc);
    assert!(t.rows.len() >= 3, "{name}: table rows {}", t.rows.len());
    if !rich {
        return;
    }
    assert!(st.contains(&"title".to_string()), "{name}: no title style in {st:?}");
    assert!(st.contains(&"quote".to_string()), "{name}: no quote style in {st:?}");
    let p = find(doc, "Plain");
    assert!(run_with(p, "bold").marks.bold, "{name}: bold");
    assert!(run_with(p, "italic").marks.italic, "{name}: italic");
    assert!(!run_with(p, "under").marks.underline.is_empty(), "{name}: underline");
    assert!(run_with(p, "strike").marks.strike, "{name}: strike");
    assert!(run_with(p, "2").marks.sup, "{name}: superscript");
    assert_eq!(run_with(p, "red").marks.color, "#c00000", "{name}: colour");
    assert_eq!(run_with(p, "link").marks.link, "https://example.com/", "{name}: link");
    let apple = find(doc, "apple");
    assert!(apple.list.as_ref().is_some_and(|l| !l.ordered), "{name}: bullet list {:?}", apple.list);
    let nested = find(doc, "nested");
    assert_eq!(nested.list.as_ref().map(|l| l.level), Some(1), "{name}: nested level");
    let second = find(doc, "second");
    assert!(second.list.as_ref().is_some_and(|l| l.ordered), "{name}: ordered list");
    assert_eq!(first_table(doc).rows[1].cells[0].colspan, 2, "{name}: colspan");
    assert_eq!(doc.footnotes.len(), 1, "{name}: footnotes");
    assert!(doc.footnotes[0].blocks.iter().any(|b| matches!(b, Block::Paragraph(p) if p.plain().contains("footnote text"))), "{name}: footnote body");
    assert!(doc.blocks.iter().any(|b| matches!(b, Block::PageBreak | Block::SectionBreak { .. })) || doc.paragraphs().iter().any(|p| p.page_break_before), "{name}: page break");
    let has_image = doc.paragraphs().iter().any(|p| p.inlines.iter().any(|i| matches!(i, Inline::Image(img) if img.src.starts_with("data:image/png"))));
    assert!(has_image, "{name}: picture");
    let page = find(doc, "Page");
    assert!(page.inlines.iter().any(|i| matches!(i, Inline::Field { field } if field == "page")), "{name}: page field {:?}", page.inlines);
}

fn round(format: &str, file: &str) -> Document {
    let doc = sample();
    let bytes = export(&doc, format).unwrap_or_else(|e| panic!("{format}: {e}"));
    import(file, &bytes).unwrap_or_else(|e| panic!("{format} read back: {e}"))
}

#[test]
fn docx_round_trip() {
    let back = round("docx", "a.docx");
    check_common("docx", &back, true);
    assert_eq!(back.meta.title, "Round Trip");
    assert_eq!(back.meta.author, "Tester");
    assert_eq!(back.comments.len(), 1, "docx comments");
    assert_eq!(back.comments[0].author, "Kim");
    let p = find(&back, "inserted");
    assert!(run_with(p, "inserted").marks.ins.is_some(), "docx tracked insert");
    let done = find(&back, "done task");
    assert_eq!(done.list.as_ref().and_then(|l| l.checked), Some(true), "docx task");
}

#[test]
fn docx_twice_is_stable() {
    let once = round("docx", "a.docx");
    let bytes = export(&once, "docx").unwrap();
    let twice = import("a.docx", &bytes).unwrap();
    assert_eq!(once.blocks.len(), twice.blocks.len(), "block count changes on a second round trip");
    assert_eq!(once.plain_text(), twice.plain_text());
}

#[test]
fn odt_round_trip() {
    let back = round("odt", "a.odt");
    check_common("odt", &back, true);
    assert_eq!(back.meta.title, "Round Trip");
    assert_eq!(back.comments.len(), 1, "odt comments");
    let p = find(&back, "commented");
    assert!(!run_with(p, "commented").marks.comment.is_empty(), "odt comment range");
    let p = find(&back, "inserted");
    assert_eq!(run_with(p, "inserted").marks.ins.as_ref().map(|c| c.author.as_str()), Some("Lee"), "odt tracked insert");
    let done = find(&back, "done task");
    assert_eq!(done.list.as_ref().and_then(|l| l.checked), Some(true), "odt task");
}

#[test]
fn odt_twice_is_stable() {
    let once = round("odt", "a.odt");
    let twice = import("a.odt", &export(&once, "odt").unwrap()).unwrap();
    assert_eq!(once.blocks.len(), twice.blocks.len());
    assert_eq!(once.plain_text(), twice.plain_text());
}

#[test]
fn rtf_round_trip() {
    let back = round("rtf", "a.rtf");
    check_common("rtf", &back, true);
    assert_eq!(back.meta.title, "Round Trip");
    assert_eq!(back.comments.len(), 1, "rtf comments");
    assert_eq!(back.comments[0].author, "Kim");
    assert_eq!(back.comments[0].text, "Check this");
    let p = find(&back, "commented");
    assert!(!run_with(p, "commented").marks.comment.is_empty(), "rtf comment range");
    let p = find(&back, "inserted");
    assert_eq!(run_with(p, "inserted").marks.ins.as_ref().map(|c| c.author.as_str()), Some("Lee"), "rtf tracked insert");
    let done = find(&back, "done task");
    assert_eq!(done.list.as_ref().and_then(|l| l.checked), Some(true), "rtf task");
}

#[test]
fn rtf_twice_is_stable() {
    let once = round("rtf", "a.rtf");
    let twice = import("a.rtf", &export(&once, "rtf").unwrap()).unwrap();
    assert_eq!(once.blocks.len(), twice.blocks.len());
    assert_eq!(once.plain_text(), twice.plain_text());
}

#[test]
fn doc_round_trip() {
    let back = round("doc", "a.doc");
    check_common("doc", &back, true);
    assert_eq!(back.meta.title, "Round Trip");
    assert_eq!(back.meta.author, "Tester");
    let p = find(&back, "inserted");
    assert_eq!(run_with(p, "inserted").marks.ins.as_ref().map(|c| (c.author.as_str(), c.date.as_str())), Some(("Lee", "2024-01-01T00:00:00Z")), "doc tracked insert");
    let done = find(&back, "done task");
    assert_eq!(done.list.as_ref().and_then(|l| l.checked), Some(true), "doc task");
}

#[test]
fn doc_twice_is_stable() {
    let once = round("doc", "a.doc");
    let twice = import("a.doc", &export(&once, "doc").unwrap()).unwrap();
    assert_eq!(once.blocks.len(), twice.blocks.len());
    assert_eq!(once.plain_text(), twice.plain_text());
}

#[test]
fn html_round_trip() {
    let back = round("html", "a.html");
    check_common("html", &back, true);
    assert_eq!(back.comments.len(), 1);
}

#[test]
fn table_sizes_survive_the_editor() {
    // Column widths and row heights dragged with the mouse go through the editor HTML and the DOCX layout.
    let html = r#"<table><colgroup><col style="width:120pt"><col style="width:60pt"></colgroup><tr style="height:40pt"><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>"#;
    let doc = docscore::from_html(html);
    let t = first_table(&doc);
    assert_eq!(t.widths, vec![120.0, 60.0]);
    assert_eq!(t.rows[0].height, 40.0);
    assert_eq!(t.rows[1].height, 0.0);
    let parts = docscore::editor::to_editor(&doc);
    let back = docscore::editor::from_editor(docscore::Document::default(), &parts);
    let t = first_table(&back);
    assert_eq!(t.widths, vec![120.0, 60.0]);
    assert_eq!(t.rows[0].height, 40.0);
}

/// A small PNG (1×1) as a data: URL.
const PIXEL: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

fn pictures(doc: &Document) -> Vec<&Image> {
    doc.blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p) } else { None }).flat_map(|p| p.inlines.iter()).filter_map(|i| if let Inline::Image(img) = i { Some(img) } else { None }).collect()
}

#[test]
fn picture_placement_survives_the_editor_and_word() {
    let mut doc = Document::default();
    let cases = [("inline", ""), ("square", "right"), ("topBottom", "center"), ("behind", ""), ("front", "")];
    for (wrap, align) in cases {
        let mut image = Image { src: PIXEL.into(), width: 40.0, height: 30.0, x: 36.0, y: 12.0, dist: 9.0, ..Default::default() };
        image.set_placement(wrap, align);
        doc.blocks.push(Block::Paragraph(Paragraph { inlines: vec![Inline::Text(TextRun { text: format!("{wrap} "), ..Default::default() }), Inline::Image(image)], ..Default::default() }));
    }
    let check = |back: &Document, how: &str| {
        let list = pictures(back);
        assert_eq!(list.len(), cases.len(), "{how}: pictures");
        for ((wrap, align), image) in cases.iter().zip(list) {
            let (w, a) = image.placement();
            assert_eq!(w, *wrap, "{how}: wrap");
            if !align.is_empty() {
                assert_eq!(a, *align, "{how}: align of {wrap}");
            }
            if *wrap == "behind" || *wrap == "front" {
                assert!((image.x - 36.0).abs() < 0.1 && (image.y - 12.0).abs() < 0.1, "{how}: offset of {wrap}: {} {}", image.x, image.y);
            }
            if *wrap != "inline" {
                assert!((image.dist - 9.0).abs() < 0.1, "{how}: distance of {wrap}: {}", image.dist);
            }
        }
    };
    let parts = docscore::editor::to_editor(&doc);
    check(&docscore::editor::from_editor(Document::default(), &parts), "editor");
    let bytes = export(&doc, "docx").unwrap();
    check(&import("a.docx", &bytes).unwrap(), "docx");
    let html = String::from_utf8(export(&doc, "html").unwrap()).unwrap();
    check(&docscore::from_html(&html), "html");
}

#[test]
fn equations_survive_the_editor_and_word() {
    let texes = [r"x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}", r"\sum_{k=1}^{n} k", r"A = \begin{pmatrix} a & b \\ c & d \end{pmatrix}"];
    let mut doc = Document::default();
    for tex in texes {
        doc.blocks.push(Block::Paragraph(Paragraph { inlines: vec![Inline::Text(TextRun { text: "Here ".into(), ..Default::default() }), Inline::Equation { tex: tex.into(), place: Place::default() }], ..Default::default() }));
    }
    let equations = |back: &Document| -> Vec<String> {
        back.blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p) } else { None }).flat_map(|p| p.inlines.iter()).filter_map(|i| if let Inline::Equation { tex, .. } = i { Some(tex.clone()) } else { None }).collect()
    };
    // The editor draws MathML and keeps the TeX.
    let parts = docscore::editor::to_editor(&doc);
    assert!(parts.body.contains("<math") && parts.body.contains("<mfrac>"), "no MathML in the editor");
    assert_eq!(equations(&docscore::editor::from_editor(Document::default(), &parts)), texes, "editor");
    // Word: a real equation (OMML), read back as the same TeX.
    let bytes = export(&doc, "docx").unwrap();
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    let mut xml = String::new();
    std::io::Read::read_to_string(&mut archive.by_name("word/document.xml").unwrap(), &mut xml).unwrap();
    assert!(xml.contains("<m:f>") && xml.contains("<m:rad>") && xml.contains("<m:nary>") && xml.contains("<m:m>"), "no OMML structures");
    assert_eq!(equations(&import("a.docx", &bytes).unwrap()), texes, "docx");
    // (An equation made in the DOCX layout, with no TeX alongside, is read from its OMML: math.rs's own tests.)
    let html = String::from_utf8(export(&doc, "html").unwrap()).unwrap();
    assert_eq!(equations(&docscore::from_html(&html)), texes, "html");
}

#[test]
fn drop_caps_keeps_and_hyphenation_survive_the_editor_and_word() {
    let mut doc = Document::default();
    doc.look.hyphenate = true;
    let para = |text: &str, f: &dyn Fn(&mut Paragraph)| {
        let mut p = Paragraph { inlines: vec![Inline::Text(TextRun { text: text.into(), ..Default::default() })], ..Default::default() };
        f(&mut p);
        Block::Paragraph(p)
    };
    doc.blocks.push(para("Once upon a time there was a drop cap.", &|p| p.drop_cap = 3));
    doc.blocks.push(para("Kept with the next one.", &|p| p.keep_with_next = true));
    doc.blocks.push(para("All lines together.", &|p| p.keep_lines = true));
    let check = |back: &Document, how: &str| {
        let ps: Vec<&Paragraph> = back.blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p) } else { None }).collect();
        assert_eq!(ps.len(), 3, "{how}: paragraphs");
        assert_eq!(ps[0].drop_cap, 3, "{how}: drop cap");
        let text: String = ps[0].inlines.iter().filter_map(|i| if let Inline::Text(r) = i { Some(r.text.as_str()) } else { None }).collect();
        assert_eq!(text, "Once upon a time there was a drop cap.", "{how}: the drop cap's letter");
        assert!(ps[1].keep_with_next && !ps[0].keep_with_next, "{how}: keep with next");
        assert!(ps[2].keep_lines, "{how}: keep lines");
    };
    let parts = docscore::editor::to_editor(&doc);
    check(&docscore::editor::from_editor(doc.clone(), &parts), "editor");
    let back = import("a.docx", &export(&doc, "docx").unwrap()).unwrap();
    check(&back, "docx");
    assert!(back.look.hyphenate, "docx: hyphenation");
    let html = String::from_utf8(export(&doc, "html").unwrap()).unwrap();
    check(&docscore::from_html(&html), "html");
}

#[test]
fn odd_and_even_headers_survive_the_editor_and_word() {
    let mut doc = Document::default();
    doc.blocks.push(Block::para("p", "Body"));
    doc.different_odd_even = true;
    doc.header = vec![Block::para("p", "Odd header")];
    doc.even_header = vec![Block::para("p", "Even header")];
    doc.even_footer = vec![Block::para("p", "Even footer")];
    let text = |blocks: &[Block]| blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p) } else { None }).flat_map(|p| p.inlines.iter()).filter_map(|i| if let Inline::Text(r) = i { Some(r.text.clone()) } else { None }).collect::<String>();
    let check = |back: &Document, how: &str| {
        assert!(back.different_odd_even, "{how}: odd and even");
        assert_eq!(text(&back.header), "Odd header", "{how}: odd header");
        assert_eq!(text(&back.even_header), "Even header", "{how}: even header");
        assert_eq!(text(&back.even_footer), "Even footer", "{how}: even footer");
    };
    let parts = docscore::editor::to_editor(&doc);
    check(&docscore::editor::from_editor(doc.clone(), &parts), "editor");
    let bytes = export(&doc, "docx").unwrap();
    check(&import("a.docx", &bytes).unwrap(), "docx");
    // The settings in the order the DOCX layout's schema asks for.
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    let mut settings = String::new();
    std::io::Read::read_to_string(&mut archive.by_name("word/settings.xml").unwrap(), &mut settings).unwrap();
    let at = |tag: &str| settings.find(tag).unwrap_or_else(|| panic!("no {tag}"));
    assert!(at("<w:zoom") < at("<w:defaultTabStop") && at("<w:defaultTabStop") < at("<w:evenAndOddHeaders") && at("<w:evenAndOddHeaders") < at("<w:characterSpacingControl"), "settings order: {settings}");
}

#[test]
fn sections_keep_their_own_page_setup() {
    let mut doc = Document::default();
    let mut landscape = PageSetup::a4();
    std::mem::swap(&mut landscape.width, &mut landscape.height);
    landscape.margin_left = 15.0;
    doc.blocks.push(Block::para("p", "Portrait section"));
    doc.blocks.push(Block::SectionBreak { page: PageSetup::a4() });
    doc.blocks.push(Block::para("p", "Landscape section"));
    doc.page = landscape.clone();
    let check = |back: &Document, how: &str| {
        let sections: Vec<&PageSetup> = back.blocks.iter().filter_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).collect();
        assert_eq!(sections.len(), 1, "{how}: section breaks");
        assert!(sections[0].height > sections[0].width, "{how}: first section portrait");
        assert!(back.page.width > back.page.height, "{how}: last section landscape");
        assert!((back.page.margin_left - 15.0).abs() < 0.2, "{how}: last section margin");
    };
    let parts = docscore::editor::to_editor(&doc);
    assert!(parts.body.contains("data-section"), "editor markup");
    check(&docscore::editor::from_editor(doc.clone(), &parts), "editor");
    check(&import("a.docx", &export(&doc, "docx").unwrap()).unwrap(), "docx");
    // Printed from HTML: each section on its own paper (named pages).
    let html = String::from_utf8(export(&doc, "html").unwrap()).unwrap();
    assert!(html.contains("@page s1 { size: 297mm 210mm") && html.contains("#section-1 ~ * { page: s1; }") && html.contains("id=\"section-1\""), "named pages");
    check(&docscore::from_html(&html), "html");
}

#[test]
fn tab_stops_survive_the_editor_and_word() {
    let mut doc = Document::default();
    let tabs = vec![
        TabStop { pos: 72.0, kind: "left".into(), leader: String::new() },
        TabStop { pos: 216.5, kind: "center".into(), leader: String::new() },
        TabStop { pos: 432.0, kind: "right".into(), leader: "dot".into() },
        TabStop { pos: 300.0, kind: "decimal".into(), leader: "hyphen".into() },
    ];
    doc.blocks.push(Block::Paragraph(Paragraph {
        tabs: tabs.clone(),
        inlines: vec![Inline::Text(TextRun { text: "Name".into(), ..Default::default() }), Inline::Tab, Inline::Text(TextRun { text: "12.5".into(), ..Default::default() })],
        ..Default::default()
    }));
    let mut sorted = tabs.clone();
    sorted.sort_by(|a, b| a.pos.total_cmp(&b.pos));
    let check = |back: &Document, how: &str| {
        let Some(Block::Paragraph(p)) = back.blocks.first() else { panic!("{how}: no paragraph") };
        let mut got = p.tabs.clone();
        got.sort_by(|a, b| a.pos.total_cmp(&b.pos));
        assert_eq!(got, sorted, "{how}: tab stops");
        assert!(p.inlines.iter().any(|i| matches!(i, Inline::Tab)), "{how}: the tab");
    };
    let parts = docscore::editor::to_editor(&doc);
    check(&docscore::editor::from_editor(doc.clone(), &parts), "editor");
    check(&import("a.docx", &export(&doc, "docx").unwrap()).unwrap(), "docx");
    let html = String::from_utf8(export(&doc, "html").unwrap()).unwrap();
    check(&docscore::from_html(&html), "html");
}

#[test]
fn changed_styles_survive_word_and_html() {
    // A document whose styles are as MyOmniDocs makes them reads back with no changes.
    let plain = import("a.docx", &export(&sample(), "docx").unwrap()).unwrap();
    assert!(plain.styles.is_empty(), "changes out of nothing: {:?}", plain.styles);
    let mut doc = Document::default();
    doc.blocks.push(Block::para("h1", "Heading"));
    doc.blocks.push(Block::para("p", "Body"));
    let h1 = StyleSpec { id: "h1".into(), size: 24.0, color: "#c00000".into(), italic: Some(true), align: "center".into(), space_before: Some(6.0), ..Default::default() };
    let normal = StyleSpec { id: "p".into(), font: "Georgia".into(), bold: Some(true), line_height: Some(1.5), ..Default::default() };
    doc.styles = vec![normal.clone(), h1.clone()];
    let bytes = export(&doc, "docx").unwrap();
    let back = import("a.docx", &bytes).unwrap();
    let find = |id: &str| back.styles.iter().find(|s| s.id == id).cloned().unwrap_or_else(|| panic!("no {id} in {:?}", back.styles));
    let got = find("h1");
    assert_eq!((got.size, got.color.to_lowercase(), got.italic, got.align.as_str(), got.space_before), (24.0, "#c00000".to_string(), Some(true), "center", Some(6.0)), "h1: {got:?}");
    let got = find("p");
    assert_eq!((got.font.as_str(), got.bold, got.line_height), ("Georgia", Some(true), Some(1.5)), "normal: {got:?}");
    // The DOCX layout's schema order inside the changed style.
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    let mut styles = String::new();
    std::io::Read::read_to_string(&mut archive.by_name("word/styles.xml").unwrap(), &mut styles).unwrap();
    let heading = &styles[styles.find(r#"w:styleId="Heading1""#).unwrap()..];
    let heading = &heading[..heading.find("</w:style>").unwrap()];
    let at = |tag: &str| heading.find(tag).unwrap_or_else(|| panic!("no {tag} in {heading}"));
    assert!(at("<w:keepNext") < at("<w:spacing") && at("<w:spacing") < at("<w:jc") && at("<w:jc") < at("<w:outlineLvl"), "pPr order: {heading}");
    assert!(at("<w:i/>") < at("<w:color") && at("<w:color") < at("<w:sz "), "rPr order: {heading}");
    // HTML: the styles as CSS.
    let html = String::from_utf8(export(&doc, "html").unwrap()).unwrap();
    assert!(html.contains("h1 { font-size: 24pt; color: #c00000;") && html.contains("p:not([class]), li { font-family: 'Georgia'"), "css");
}

#[test]
fn captions_and_the_table_of_figures_survive_word_and_html() {
    let caption = |label: &str, text: &str| {
        Block::Paragraph(Paragraph {
            style: "caption".into(),
            inlines: vec![
                Inline::Text(TextRun { text: format!("{label} "), ..Default::default() }),
                Inline::Field { field: format!("seq:{label}") },
                Inline::Text(TextRun { text: format!(": {text}"), ..Default::default() }),
            ],
            ..Default::default()
        })
    };
    let mut doc = Document::default();
    doc.blocks.push(Block::Toc { levels: 3, label: "Figure".into(), x: Default::default() });
    doc.blocks.push(caption("Figure", "A cat"));
    doc.blocks.push(caption("Table", "Prices"));
    doc.blocks.push(caption("Figure", "A dog"));
    let check = |back: &Document, how: &str| {
        let toc = back.blocks.iter().find_map(|b| if let Block::Toc { label, .. } = b { Some(label.clone()) } else { None });
        assert_eq!(toc.as_deref(), Some("Figure"), "{how}: table of figures");
        let labels: Vec<Option<String>> = back.blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p.caption_label().map(String::from)) } else { None }).filter(Option::is_some).collect();
        assert_eq!(labels, vec![Some("Figure".into()), Some("Table".into()), Some("Figure".into())], "{how}: caption fields");
    };
    // The entries: the Figure captions, numbered 1 and 2 (the Table caption is counted on its own).
    let numbered = docscore::export::number_captions(&doc);
    let entries: Vec<String> = docscore::export::toc_entries(&numbered, 3, "Figure").into_iter().map(|(_, text, _)| text).collect();
    assert_eq!(entries, vec!["Figure 1: A cat", "Figure 2: A dog"]);
    let parts = docscore::editor::to_editor(&doc);
    assert!(parts.body.contains("Figure 2: A dog</a>") && parts.body.contains(r#"data-label="Figure""#), "editor table of figures: {}", parts.body);
    check(&docscore::editor::from_editor(doc.clone(), &parts), "editor");
    let bytes = export(&doc, "docx").unwrap();
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    let mut xml = String::new();
    std::io::Read::read_to_string(&mut archive.by_name("word/document.xml").unwrap(), &mut xml).unwrap();
    assert!(xml.contains(r#"TOC \h \z \c &quot;Figure&quot;"#) || xml.contains(r#"TOC \h \z \c "Figure""#), "no table of figures field");
    assert!(xml.contains("SEQ Figure"), "no SEQ field");
    check(&import("a.docx", &bytes).unwrap(), "docx");
    let html = String::from_utf8(export(&doc, "html").unwrap()).unwrap();
    check(&docscore::from_html(&html), "html");
}

#[test]
fn index_entries_and_the_index_survive_word_and_html() {
    let marked = |text: &str, entries: &[&str]| {
        let mut inlines = vec![Inline::Text(TextRun { text: text.into(), ..Default::default() })];
        inlines.extend(entries.iter().map(|e| Inline::Field { field: format!("xe:{e}") }));
        Block::Paragraph(Paragraph { inlines, ..Default::default() })
    };
    let mut doc = Document::default();
    doc.blocks.push(marked("Pears are sweet.", &["Pear"]));
    doc.blocks.push(marked("Apples are red or green.", &["Apple", "Fruit:Apple"]));
    doc.blocks.push(marked("More apples.", &["apple"]));
    doc.blocks.push(Block::Toc { levels: 2, label: ":index".into(), x: Default::default() });
    let entries: Vec<(u8, String)> = docscore::export::toc_entries(&doc, 2, ":index").into_iter().map(|(l, t, _)| (l, t)).collect();
    assert_eq!(entries, vec![(1, "Apple".into()), (1, "Fruit".into()), (2, "Apple".into()), (1, "Pear".into())]);
    let fields = |back: &Document| -> Vec<String> {
        back.blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p) } else { None }).flat_map(|p| p.inlines.iter()).filter_map(|i| if let Inline::Field { field } = i { Some(field.clone()) } else { None }).collect()
    };
    let check = |back: &Document, how: &str| {
        assert_eq!(fields(back), vec!["xe:Pear", "xe:Apple", "xe:Fruit:Apple", "xe:apple"], "{how}: entries");
        assert!(back.blocks.iter().any(|b| matches!(b, Block::Toc { label, .. } if label == ":index")), "{how}: the index");
        assert!(!back.plain_text().contains("Fruit"), "{how}: an entry shows as text");
    };
    let parts = docscore::editor::to_editor(&doc);
    check(&docscore::editor::from_editor(doc.clone(), &parts), "editor");
    let bytes = export(&doc, "docx").unwrap();
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    let mut xml = String::new();
    std::io::Read::read_to_string(&mut archive.by_name("word/document.xml").unwrap(), &mut xml).unwrap();
    assert!(xml.contains(r#"XE &quot;Fruit:Apple&quot;"#) || xml.contains(r#"XE "Fruit:Apple""#), "no XE field");
    assert!(xml.contains("INDEX "), "no INDEX field");
    check(&import("a.docx", &bytes).unwrap(), "docx");
    let html = String::from_utf8(export(&doc, "html").unwrap()).unwrap();
    check(&docscore::from_html(&html), "html");
}

#[test]
fn sources_citations_and_the_bibliography_survive_word_and_html() {
    let mut doc = Document::default();
    doc.citation_style = "mla".into();
    doc.sources = vec![
        Source { tag: "Smi20".into(), kind: "book".into(), author: "Smith, John; Doe, Jane".into(), title: "Writing Well".into(), year: "2020".into(), publisher: "Acme".into(), city: "Boston".into(), ..Default::default() },
        Source { tag: "Lee19".into(), kind: "article".into(), author: "Lee, Min".into(), title: "On Words".into(), year: "2019".into(), journal: "Language".into(), volume: "12".into(), issue: "3".into(), pages: "45-67".into(), url: "https://example.com/words".into(), ..Default::default() },
    ];
    doc.blocks.push(Block::Paragraph(Paragraph {
        inlines: vec![
            Inline::Text(TextRun { text: "As shown ".into(), ..Default::default() }),
            Inline::Field { field: "cite:Smi20:12".into() },
            Inline::Text(TextRun { text: " and ".into(), ..Default::default() }),
            Inline::Field { field: "cite:Lee19".into() },
        ],
        ..Default::default()
    }));
    doc.blocks.push(Block::Toc { levels: 1, label: ":bibliography".into(), x: Default::default() });
    let check = |back: &Document, how: &str| {
        assert_eq!(back.sources, doc.sources, "{how}: sources");
        assert_eq!(back.citation_style, "mla", "{how}: style");
        let fields: Vec<String> = back.blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p) } else { None }).flat_map(|p| p.inlines.iter()).filter_map(|i| if let Inline::Field { field } = i { Some(field.clone()) } else { None }).collect();
        assert_eq!(fields, vec!["cite:Smi20:12", "cite:Lee19"], "{how}: citations");
        assert!(back.blocks.iter().any(|b| matches!(b, Block::Toc { label, .. } if label == ":bibliography")), "{how}: bibliography");
    };
    let parts = docscore::editor::to_editor(&doc);
    assert!(parts.body.contains("(Smith and Doe 12)") && parts.body.contains("Lee, Min."), "editor text: {}", parts.body);
    check(&docscore::editor::from_editor(doc.clone(), &parts), "editor");
    let bytes = export(&doc, "docx").unwrap();
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    let mut sources = String::new();
    std::io::Read::read_to_string(&mut archive.by_name("customXml/item1.xml").unwrap(), &mut sources).unwrap();
    assert!(sources.contains("<b:Tag>Lee19</b:Tag>") && sources.contains("StyleName=\"MLA\""), "customXml sources");
    let back = import("a.docx", &bytes).unwrap();
    check(&back, "docx");
    let text = back.plain_text();
    assert!(!text.contains("CITATION"), "docx: field code as text");
    // HTML keeps the sources in the model only through .odocx; the citations and the list are there.
    let html = String::from_utf8(export(&doc, "html").unwrap()).unwrap();
    assert!(html.contains("(Smith and Doe 12)") && html.contains("class=\"bib\""), "html");
    let odocx = import("a.odocx", &export(&doc, "odocx").unwrap()).unwrap();
    check(&odocx, "odocx");
}

#[test]
fn markdown_round_trip() {
    let back = round("md", "a.md");
    check_common("md", &back, false);
    let p = find(&back, "Plain");
    assert!(run_with(p, "bold").marks.bold);
    assert!(run_with(p, "italic").marks.italic);
    assert_eq!(run_with(p, "link").marks.link, "https://example.com/");
    assert_eq!(back.footnotes.len(), 1);
    let done = find(&back, "done task");
    assert_eq!(done.list.as_ref().and_then(|l| l.checked), Some(true));
}

#[test]
fn text_and_csv() {
    let back = round("txt", "a.txt");
    assert!(back.plain_text().contains("Chapter Two"));
    let csv = String::from_utf8(export(&sample(), "csv").unwrap()).unwrap();
    assert!(csv.starts_with("Name,Value"), "{csv}");
    let doc = import("t.csv", "a,b\n1,\"x, y\"\n".as_bytes()).unwrap();
    let t = first_table(&doc);
    assert_eq!(t.rows[1].cells[1].blocks.len(), 1);
    assert!(doc.plain_text().contains("x, y"));
}

#[test]
fn epub_round_trip() {
    let back = round("epub", "a.epub");
    for needle in ["Chapter One", "Chapter Two", "merged cell", "한글 텍스트"] {
        assert!(back.plain_text().contains(needle), "epub: {needle}");
    }
    assert!(back.paragraphs().iter().any(|p| p.inlines.iter().any(|i| matches!(i, Inline::Image(img) if img.src.starts_with("data:image/png")))), "epub picture");
}

#[test]
fn json_round_trip() {
    let doc = sample();
    let back: Document = serde_json::from_slice(&export(&doc, "json").unwrap()).unwrap();
    assert_eq!(back, doc);
}

#[test]
fn odocx_round_trip_is_exact() {
    let mut doc = sample();
    // The same picture twice is stored once.
    let again = doc.blocks.iter().find(|b| matches!(b, Block::Paragraph(p) if p.inlines.iter().any(|i| matches!(i, Inline::Image(_))))).cloned().unwrap();
    doc.blocks.push(again);
    let bytes = export(&doc, "odocx").unwrap();
    assert_eq!(docscore::detect("renamed.bin", &bytes), docscore::Kind::Odocx);
    let mut zip = docscore::util::ZipIn::open(&bytes).unwrap();
    let names = zip.names();
    assert_eq!(names[0], "mimetype", "mimetype comes first");
    assert_eq!(names.iter().filter(|n| n.starts_with("media/")).count(), 1, "{names:?}");
    assert!(!zip.text("document.json").unwrap().contains("data:image"), "pictures are files, not inline data");
    let back = import("doc.odocx", &bytes).unwrap();
    assert_eq!(back, doc);
    // Files saved before the extension became .odocx still open, by name and by contents.
    assert_eq!(docscore::detect("old.mdoc", b"not a zip"), docscore::Kind::Odocx);
    assert_eq!(import("old.mdoc", &bytes).unwrap(), doc);
}

#[test]
fn odocx_from_a_newer_version_is_refused() {
    let mut zip = docscore::util::ZipOut::new();
    zip.add("mimetype", docscore::odocx::MIME.as_bytes(), true).unwrap();
    zip.add_text("manifest.json", r#"{"app":"MyOmniDocs","format":99}"#).unwrap();
    zip.add_text("document.json", "{}").unwrap();
    let err = import("new.odocx", &zip.finish().unwrap()).unwrap_err();
    assert!(err.contains("newer"), "{err}");
}

#[test]
fn detect_kinds() {
    use docscore::{detect, Kind};
    let doc = sample();
    assert_eq!(detect("x.bin", &export(&doc, "docx").unwrap()), Kind::Docx);
    assert_eq!(detect("x.bin", &export(&doc, "odt").unwrap()), Kind::Odt);
    assert_eq!(detect("x.bin", &export(&doc, "epub").unwrap()), Kind::Epub);
    assert_eq!(detect("x.bin", &export(&doc, "rtf").unwrap()), Kind::Rtf);
    assert_eq!(detect("x", b"<!DOCTYPE html><html></html>"), Kind::Html);
    assert_eq!(detect("x.md", b"# hi"), Kind::Markdown);
    assert_eq!(detect("x.png", &[0x89, b'P', b'N', b'G', 13, 10, 26, 10]), Kind::Image);
}

#[test]
fn templates_export_everywhere() {
    for info in docscore::templates::list("en") {
        let doc = docscore::templates::template(info.id, "en").unwrap();
        for format in ["docx", "odt", "rtf", "html", "md", "txt", "epub"] {
            let bytes = export(&doc, format).unwrap_or_else(|e| panic!("{} → {format}: {e}", info.id));
            assert!(!bytes.is_empty() || matches!(format, "txt" | "md"), "{} → {format}: empty", info.id);
        }
        let back = import("t.docx", &export(&doc, "docx").unwrap()).unwrap();
        assert_eq!(back.page.columns, doc.page.columns, "{}: columns", info.id);
        assert_eq!(back.page.landscape(), doc.page.landscape(), "{}: orientation", info.id);
    }
}

#[test]
fn placement_of_shapes_equations_and_tables_survives_the_editor() {
    let shape = Shape { kind: "rect".into(), width: 80.0, height: 40.0, place: Place::new("square", "right", 0.0, 0.0, 8.0), ..Default::default() };
    let behind = Shape { kind: "ellipse".into(), width: 30.0, height: 30.0, place: Place::new("behind", "", 12.5, 4.0, 6.0), ..Default::default() };
    let equation = Inline::Equation { tex: "a^2".into(), place: Place::new("topBottom", "center", 0.0, 0.0, 6.0) };
    let mut doc = Document::default();
    doc.blocks.push(Block::Paragraph(Paragraph { inlines: vec![Inline::Shape(shape.clone()), Inline::Shape(behind.clone()), equation.clone(), Inline::Text(TextRun { text: "text".into(), ..Default::default() })], ..Default::default() }));
    let cell = || Cell { blocks: vec![Block::Paragraph(Paragraph::text("p", "x"))], colspan: 1, rowspan: 1, ..Default::default() };
    doc.blocks.push(Block::Table(Table { rows: vec![Row { cells: vec![cell(), cell()], height: 0.0 }], borders: "grid".into(), align: "right".into(), wrap: "square".into(), dist: 9.0, ..Default::default() }));
    let check = |back: &Document, how: &str| {
        let Block::Paragraph(p) = &back.blocks[0] else { panic!("{how}: no paragraph") };
        let shapes: Vec<&Shape> = p.inlines.iter().filter_map(|i| if let Inline::Shape(s) = i { Some(s) } else { None }).collect();
        assert_eq!(shapes.len(), 2, "{how}: shapes {:?}", p.inlines);
        assert_eq!((shapes[0].kind.as_str(), &shapes[0].place), ("rect", &shape.place), "{how}: square shape");
        assert_eq!((shapes[1].kind.as_str(), &shapes[1].place), ("ellipse", &behind.place), "{how}: shape behind the text");
        assert!(p.inlines.contains(&equation), "{how}: equation placement: {:?}", p.inlines);
        let table = back.blocks.iter().find_map(|b| if let Block::Table(t) = b { Some(t) } else { None }).expect("no table");
        assert_eq!((table.wrap.as_str(), table.align.as_str(), table.dist), ("square", "right", 9.0), "{how}: table placement");
    };
    let parts = docscore::editor::to_editor(&doc);
    check(&docscore::editor::from_editor(Document::default(), &parts), "editor");
    check(&import("a.docx", &export(&doc, "docx").unwrap()).unwrap(), "docx");
    check(&import("a.odt", &export(&doc, "odt").unwrap()).unwrap(), "odt");
    // An in-line object writes no placement at all (older files stay as they were).
    assert!(!docscore::editor::to_editor(&Document { blocks: vec![Block::Paragraph(Paragraph { inlines: vec![Inline::Equation { tex: "b".into(), place: Place::default() }], ..Default::default() })], ..Default::default() }).body.contains("data-wrap"));
}

#[test]
fn floating_equations_survive_word() {
    // Square, behind and in front of the text: in a text box of their own; on their own lines: a display equation.
    for (wrap, align) in [("square", "right"), ("behind", ""), ("front", ""), ("topBottom", "left"), ("topBottom", "center")] {
        let place = Place::new(wrap, align, if wrap == "behind" || wrap == "front" { 30.0 } else { 0.0 }, if wrap == "behind" || wrap == "front" { 6.0 } else { 0.0 }, 6.0);
        let equation = Inline::Equation { tex: r"\frac{a}{b}".into(), place };
        let doc = Document { blocks: vec![Block::Paragraph(Paragraph { inlines: vec![Inline::Text(TextRun { text: "before".into(), ..Default::default() }), equation.clone(), Inline::Text(TextRun { text: "after".into(), ..Default::default() })], ..Default::default() })], ..Default::default() };
        for format in ["docx", "odt"] {
            let bytes = export(&doc, format).unwrap();
            let back = import(&format!("a.{format}"), &bytes).unwrap();
            let Block::Paragraph(p) = &back.blocks[0] else { panic!("no paragraph") };
            assert!(p.inlines.contains(&equation), "{format} {wrap} {align}: {:?}", p.inlines);
            assert!(p.plain().contains("after"), "{format} {wrap}: the text after it is lost");
            // No line breaks added around it (a display equation needs them in the file; reading drops them).
            assert!(!p.inlines.iter().any(|i| matches!(i, Inline::Break)), "{format} {wrap}: extra line breaks {:?}", p.inlines);
            // Saved again, the same.
            assert_eq!(import(&format!("b.{format}"), &export(&back, format).unwrap()).unwrap().blocks[0], back.blocks[0], "{format} {wrap}: not stable");
        }
    }
    // A display equation from the DOCX layout itself (no MyOmniDocs comment) is read as an equation on its own lines.
    let mut doc = Document::default();
    doc.blocks.push(Block::Paragraph(Paragraph { inlines: vec![Inline::Equation { tex: "x".into(), place: Place::new("topBottom", "center", 0.0, 0.0, 0.0) }], ..Default::default() }));
    let xml = String::from_utf8(docscore::util::ZipIn::open(&export(&doc, "docx").unwrap()).unwrap().bytes("word/document.xml").unwrap()).unwrap();
    assert!(xml.contains("<m:oMathPara>") && xml.contains(r#"<m:jc m:val="center"/>"#), "no display equation in the .docx file");
}

#[test]
fn odt_equations_are_formula_objects() {
    let tex = r"\sum_{i=1}^{n} x_i";
    let doc = Document { blocks: vec![Block::Paragraph(Paragraph { inlines: vec![Inline::Text(TextRun { text: "sum ".into(), ..Default::default() }), Inline::Equation { tex: tex.into(), place: Place::default() }], ..Default::default() })], ..Default::default() };
    let bytes = export(&doc, "odt").unwrap();
    let mut zip = docscore::util::ZipIn::open(&bytes).unwrap();
    let content = zip.text("content.xml").unwrap();
    assert!(content.contains(r#"<draw:object xlink:href="./Object 1""#) && content.contains(r#"text:anchor-type="as-char""#), "no formula object: {content}");
    let math = zip.text("Object 1/content.xml").expect("no formula content");
    assert!(math.contains("<math xmlns=\"http://www.w3.org/1998/Math/MathML\"") && math.contains("<munderover>") && math.contains("∑"), "{math}");
    let manifest = zip.text("META-INF/manifest.xml").unwrap();
    assert!(manifest.contains(r#"manifest:full-path="Object 1/" manifest:version="1.3" manifest:media-type="application/vnd.oasis.opendocument.formula""#), "{manifest}");
    // Read back: the TeX as typed.
    let back = import("a.odt", &bytes).unwrap();
    let Block::Paragraph(p) = &back.blocks[0] else { panic!() };
    assert!(p.inlines.contains(&Inline::Equation { tex: tex.into(), place: Place::default() }), "{:?}", p.inlines);
    // A formula saved by another office suite (its own annotation, no TeX): the same equation from the MathML.
    let theirs = content.replace("./Object 1", "./Object 7");
    let their_math = r#"<?xml version="1.0" encoding="UTF-8"?><math:math xmlns:math="http://www.w3.org/1998/Math/MathML" display="block"><math:semantics><math:mrow><math:mfrac><math:mi>a</math:mi><math:mi>b</math:mi></math:mfrac></math:mrow><math:annotation math:encoding="StarMath 5.0">{a} over {b}</math:annotation></math:semantics></math:math>"#;
    let mut out = docscore::util::ZipOut::new();
    out.add("mimetype", b"application/vnd.oasis.opendocument.text", true).unwrap();
    out.add_text("content.xml", &theirs).unwrap();
    out.add_text("Object 7/content.xml", their_math).unwrap();
    let back = import("b.odt", &out.finish().unwrap()).unwrap();
    let Block::Paragraph(p) = &back.blocks[0] else { panic!() };
    assert!(p.inlines.iter().any(|i| matches!(i, Inline::Equation { tex, .. } if tex == r"\frac{a}{b}")), "{:?}", p.inlines);
}

#[test]
fn odt_keeps_shapes_pictures_and_tables_placed() {
    let png = format!("data:image/png;base64,{}", "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");
    let mut square = Image { src: png.clone(), width: 40.0, height: 30.0, dist: 7.0, ..Default::default() };
    square.set_placement("square", "right");
    let mut behind = Image { src: png.clone(), width: 20.0, height: 20.0, x: 15.0, y: 3.0, dist: 0.0, ..Default::default() };
    behind.set_placement("behind", "");
    let inline = Image { src: png, width: 10.0, height: 10.0, ..Default::default() };
    let shapes = [
        Shape { kind: "textbox".into(), width: 90.0, height: 30.0, fill: "#ffeecc".into(), stroke: "#336699".into(), stroke_width: 1.5, text: "box\nline two".into(), place: Place::new("square", "left", 0.0, 0.0, 6.0), ..Default::default() },
        Shape { kind: "star".into(), width: 40.0, height: 40.0, fill: "#ff0000".into(), stroke: String::new(), stroke_width: 0.0, text: "★".into(), place: Place::new("front", "", 50.0, 10.0, 0.0), ..Default::default() },
        Shape { kind: "line".into(), width: 100.0, height: 0.0, stroke: "#000000".into(), stroke_width: 2.0, ..Default::default() },
        Shape { kind: "arrow".into(), width: 60.0, height: 20.0, fill: "#00ff00".into(), stroke: "#000000".into(), stroke_width: 1.0, place: Place::new("topBottom", "center", 0.0, 0.0, 4.0), ..Default::default() },
    ];
    let mut inlines = vec![Inline::Image(square.clone()), Inline::Image(behind.clone()), Inline::Image(inline.clone())];
    inlines.extend(shapes.iter().cloned().map(Inline::Shape));
    inlines.push(Inline::text("text"));
    let cell = || Cell { blocks: vec![Block::Paragraph(Paragraph::text("p", "x"))], colspan: 1, rowspan: 1, ..Default::default() };
    let table = |align: &str, wrap: &str| Block::Table(Table { rows: vec![Row { cells: vec![cell(), cell()], height: 0.0 }], widths: vec![60.0, 60.0], borders: "grid".into(), align: align.into(), wrap: wrap.into(), dist: if wrap.is_empty() { 0.0 } else { 9.0 }, ..Default::default() });
    let doc = Document {
        blocks: vec![
            Block::Paragraph(Paragraph { inlines, ..Default::default() }),
            table("left", "square"),
            Block::Paragraph(Paragraph::text("p", "around the table")),
            table("center", ""),
            table("right", "square"),
        ],
        ..Default::default()
    };
    let bytes = export(&doc, "odt").unwrap();
    let back = import("a.odt", &bytes).unwrap();
    let Block::Paragraph(p) = &back.blocks[0] else { panic!("{:?}", back.blocks[0]) };
    let images: Vec<&Image> = p.inlines.iter().filter_map(|i| if let Inline::Image(m) = i { Some(m) } else { None }).collect();
    assert_eq!(images.len(), 3);
    assert_eq!((images[0].placement(), images[0].dist), (("square", "right"), 7.0));
    assert_eq!((images[1].placement(), images[1].x, images[1].y), (("behind", ""), 15.0, 3.0));
    assert_eq!(images[2].placement(), ("inline", ""));
    let got: Vec<&Shape> = p.inlines.iter().filter_map(|i| if let Inline::Shape(s) = i { Some(s) } else { None }).collect();
    assert_eq!(got.len(), shapes.len(), "{:?}", p.inlines);
    for (got, want) in got.iter().zip(&shapes) {
        assert_eq!(**got, *want, "shape {}", want.kind);
    }
    assert!(p.plain().contains("text"));
    // The tables: in the order they were, placed as they were, the paragraph between them kept.
    let kinds: Vec<String> = back.blocks.iter().map(|b| match b {
        Block::Table(t) => format!("table {} {} {}", t.align, t.wrap, t.dist),
        Block::Paragraph(p) => format!("p {}", p.plain()),
        _ => "other".into(),
    }).collect();
    assert_eq!(kinds[1..], ["table left square 9", "p around the table", "table center  0", "table right square 9"], "{kinds:?}");
    // Saved again, the same.
    assert_eq!(import("b.odt", &export(&back, "odt").unwrap()).unwrap().blocks, back.blocks);

    // What other office suites need to show it as MyOmniDocs does (each was seen to go wrong without it).
    let content = docscore::util::ZipIn::open(&bytes).unwrap().text("content.xml").unwrap();
    // A text frame (a text box, a table the text goes around) is a Frame: without it the ODF suite reads a
    // drawing and drops the table in it; a picture is a Graphics.
    for name in ["Text box", "Table frame"] {
        let at = content.find(&format!(r#"draw:name="{name}"#)).unwrap_or_else(|| panic!("no {name}"));
        let style = content[at..].split(r#"draw:style-name=""#).nth(1).unwrap().split('"').next().unwrap();
        assert!(content.contains(&format!(r#"style:name="{style}" style:family="graphic" style:parent-style-name="Frame""#)), "{name}: not a frame");
    }
    assert!(content.contains(r#"style:parent-style-name="Graphics""#));
    // A drawn shape keeps its size (the ODF suite shrinks it to its text) and carries its outline (the DOCX layout
    // reading OpenDocument draws a preset only from its outline).
    assert!(content.contains(r#"draw:auto-grow-height="false" draw:auto-grow-width="false""#));
    assert!(content.contains(r#"draw:type="star5""#) && content.contains("draw:enhanced-path=\"M 10797 0"), "no star outline");
    // Text in a table cell: no space after (as in a DOCX table).
    assert!(content.contains(r#"style:parent-style-name="Table_20_Contents""#) || content.contains(r#"<text:p text:style-name="Table_20_Contents">"#), "cells without the table text style");
}

#[test]
fn odt_equations_are_laid_out_as_word_does() {
    let display = Inline::Equation { tex: r"\frac{a}{b}".into(), place: Place::new("topBottom", "center", 0.0, 0.0, 6.0) };
    let doc = Document {
        look: Look { font_size: 11.0, ..Default::default() },
        blocks: vec![Block::Paragraph(Paragraph { inlines: vec![Inline::text("before"), display.clone(), Inline::text("after")], ..Default::default() })],
        ..Default::default()
    };
    let bytes = export(&doc, "odt").unwrap();
    let mut zip = docscore::util::ZipIn::open(&bytes).unwrap();
    let content = zip.text("content.xml").unwrap();
    // No size of its own: a size given stretches the formula to it; the formula is laid out at its size.
    let frame = &content[content.find(r#"draw:name="Equation 1"#).unwrap()..];
    let frame = &frame[..frame.find('>').unwrap()];
    assert!(!frame.contains("svg:width") && !frame.contains("svg:height"), "{frame}");
    // Alone on its line, as the DOCX layout makes a display equation: a paragraph of its own, aligned, with no
    // space around it; its name says the text before and after it is the same paragraph.
    assert!(frame.contains(r#"draw:name="Equation 1 (display, text before and after)""#) && frame.contains(r#"text:anchor-type="as-char""#), "{frame}");
    assert!(content.contains(r#"fo:text-align="center" fo:margin-top="0pt" fo:margin-bottom="0pt""#), "{content}");
    assert!(content.contains("before</text:p><text:p") && content.contains("</draw:frame></text:p><text:p"), "{content}");
    // Set in Cambria Math at the size of the text, as the DOCX layout sets equations.
    let math = zip.text("Object 1/content.xml").unwrap();
    assert!(math.contains(r#"<mstyle mathsize="11pt" fontfamily="Cambria Math">"#), "{math}");
    assert!(content.contains(r#"style:parent-style-name="Formula""#));
    // And it comes back as it was: one paragraph.
    let back = import("a.odt", &bytes).unwrap();
    assert_eq!(back.blocks.len(), 1);
    let Block::Paragraph(p) = &back.blocks[0] else { panic!() };
    assert_eq!(p.inlines, vec![Inline::text("before"), display, Inline::text("after")]);
}

/// An .odt with its parts changed as another office suite saving it would change them.
fn odt_changed(bytes: &[u8], change: impl Fn(&str, String) -> String) -> Vec<u8> {
    let mut zip = docscore::util::ZipIn::open(bytes).unwrap();
    let mut out = docscore::util::ZipOut::new();
    for name in zip.names() {
        let data = zip.bytes(&name).unwrap();
        if name.ends_with(".xml") {
            out.add_text(&name, &change(&name, String::from_utf8(data).unwrap())).unwrap();
        } else {
            out.add(&name, &data, name == "mimetype").unwrap();
        }
    }
    out.finish().unwrap()
}

#[test]
fn odt_display_equations_come_back_as_one_paragraph() {
    let eq = |tex: &str, align: &str, dist: f32| Inline::Equation { tex: tex.into(), place: Place::new("topBottom", align, 0.0, 0.0, dist) };
    let p = |inlines: Vec<Inline>| Paragraph { style: "p".into(), inlines, ..Default::default() };
    let cell = |blocks: Vec<Block>| Cell { blocks, colspan: 1, rowspan: 1, ..Default::default() };
    let doc = Document {
        look: Look { font_size: 11.0, ..Default::default() },
        blocks: vec![
            // Starting with an equation, indented and spaced: the paragraph keeps all of it.
            Block::Paragraph(Paragraph { align: "justify".into(), indent_first: 18.0, space_before: Some(12.0), space_after: Some(14.0), ..p(vec![eq(r"\int_0^1 x\,dx", "center", 6.0), Inline::text("after")]) }),
            // Two in a row, then text; another distance; aligned left and right.
            Block::Paragraph(p(vec![Inline::text("a"), eq("x", "left", 10.0), eq("y", "right", 6.0), Inline::text("b")])),
            // Only an equation, the paragraph aligned its own way.
            Block::Paragraph(Paragraph { align: "right".into(), ..p(vec![eq(r"\binom{n}{k}", "center", 6.0)]) }),
            // In a list and in a table cell.
            Block::Paragraph(Paragraph { list: Some(ListInfo { ordered: true, level: 0, format: "decimal".into(), start: 1, checked: None }), ..p(vec![Inline::text("item "), eq(r"\frac{1}{2}", "center", 6.0), Inline::text("more")]) }),
            Block::Table(Table { rows: vec![Row { cells: vec![cell(vec![Block::Paragraph(p(vec![Inline::text("c"), eq("z", "center", 6.0), Inline::text("d")]))])], height: 0.0 }], widths: vec![100.0], borders: "grid".into(), ..Default::default() }),
        ],
        ..Default::default()
    };
    let bytes = export(&doc, "odt").unwrap();
    let back = import("a.odt", &bytes).unwrap();
    assert_eq!(back.blocks, doc.blocks);
    // Saved by another office suite: lengths in cm, every paragraph style's spacing written out,
    // automatic styles named anew.
    let resaved = odt_changed(&bytes, |name, xml| {
        if name != "content.xml" {
            return xml;
        }
        xml.replace(r#"fo:margin-top="12pt""#, r#"fo:margin-top="0.423cm""#).replace(r#"fo:margin-bottom="0pt"/>"#, r#"fo:margin-bottom="0cm"/>"#)
    });
    assert_eq!(import("b.odt", &resaved).unwrap().blocks, doc.blocks);
}

#[test]
fn odt_equations_float_in_frames_and_keep_their_tex() {
    let eq = |tex: &str, wrap: &str| Inline::Equation { tex: tex.into(), place: Place::new(wrap, if wrap == "square" { "right" } else { "" }, if wrap == "square" { 0.0 } else { 20.0 }, 5.0, if wrap == "square" { 6.0 } else { 0.0 }) };
    let place = |wrap: &str| Place::new(wrap, if wrap == "square" { "right" } else { "" }, if wrap == "square" { 0.0 } else { 20.0 }, 5.0, if wrap == "square" { 6.0 } else { 0.0 });
    let doc = Document {
        look: Look { font_size: 11.0, ..Default::default() },
        blocks: vec![Block::Paragraph(Paragraph { style: "p".into(), inlines: vec![eq(r"\sum_{i=1}^{n} i", "square"), eq(r"\sqrt{2}", "behind"), eq(r"x\,y", "front"), Inline::text("text")], ..Default::default() })],
        ..Default::default()
    };
    let bytes = export(&doc, "odt").unwrap();
    let mut zip = docscore::util::ZipIn::open(&bytes).unwrap();
    let content = zip.text("content.xml").unwrap();
    // As the DOCX layout has it: a text frame of its own, the formula in its line.
    assert!(content.contains(r#"<draw:frame draw:name="Equation box 1""#) && content.contains(r#"<draw:text-box fo:min-height="1pt" fo:min-width="1pt">"#), "{content}");
    assert_eq!(content.matches(r#"text:anchor-type="as-char""#).count(), 3, "{content}");
    // The ODF suite takes formula fonts only from the formula's settings, with the ooo namespace declared.
    let settings = zip.text("Object 1/settings.xml").unwrap();
    assert!(settings.contains(r#"xmlns:ooo="http://openoffice.org/2004/office""#) && settings.contains(r#"config:name="FontNameVariables" config:type="string">Cambria Math"#) && settings.contains(r#"config:name="BaseFontHeight" config:type="short">11"#), "{settings}");
    assert!(zip.text("META-INF/manifest.xml").unwrap().contains(r#"manifest:full-path="Object 1/settings.xml""#));
    let want: Vec<(String, Place)> = vec![(r"\sum_{i=1}^{n} i".into(), place("square")), (r"\sqrt{2}".into(), place("behind")), (r"x\,y".into(), place("front"))];
    let got = |bytes: &[u8]| -> Vec<(String, Place)> {
        let back = import("a.odt", bytes).unwrap();
        let Block::Paragraph(p) = &back.blocks[0] else { panic!() };
        p.inlines.iter().filter_map(|i| if let Inline::Equation { tex, place } = i { Some((tex.clone(), place.clone())) } else { None }).collect()
    };
    assert_eq!(got(&bytes), want);
    // Another office suite writes its own MathML (no TeX annotation): the TeX in the description is
    // kept while the formula says the same…
    let theirs = |math: &str| {
        let math = math.to_string();
        odt_changed(&bytes, move |name, xml| if name == "Object 1/content.xml" { math.clone() } else { xml })
    };
    let same = r#"<?xml version="1.0" encoding="UTF-8"?><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><munderover><mo stretchy="false">∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></munderover><mi>i</mi></mrow><annotation encoding="StarMath 5.0">sum from{i=1} to{n} i</annotation></semantics></math>"#;
    assert_eq!(got(&theirs(same))[0].0, r"\sum_{i=1}^{n} i");
    // … and the formula as changed there once it says something else.
    let changed = same.replace("<mi>i</mi></mrow><annotation", "<mi>k</mi></mrow><annotation");
    assert_eq!(got(&theirs(&changed))[0].0, r"\sum _{i=1}^nk");
}

#[test]
fn odt_keeps_objects_in_order_names_and_widths() {
    let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==".to_string();
    let mut picture = Image { src: png.clone(), width: 20.0, height: 20.0, dist: 6.0, ..Default::default() };
    picture.set_placement("square", "left");
    let unnamed = Image { src: png, width: 10.0, height: 10.0, ..Default::default() };
    let shape = Shape { kind: "cloud".into(), width: 60.0, height: 40.0, fill: "#ffffff".into(), stroke: "#000000".into(), stroke_width: 1.0, text: "c".into(), place: Place::new("square", "left", 0.0, 0.0, 6.0), ..Default::default() };
    let text_box = Shape { kind: "textbox".into(), width: 60.0, height: 40.0, text: "t".into(), place: Place::new("square", "right", 0.0, 0.0, 6.0), ..Default::default() };
    let doc = Document {
        blocks: vec![
            Block::Paragraph(Paragraph { style: "p".into(), inlines: vec![Inline::text("before "), Inline::Shape(shape.clone()), Inline::Shape(text_box.clone()), Inline::text(" after "), Inline::Image(Image { alt: "a picture".into(), ..picture.clone() }), Inline::Image(unnamed.clone())], space_before: Some(10.0), ..Default::default() }),
            Block::Table(Table { rows: vec![Row { cells: vec![Cell { blocks: vec![Block::Paragraph(Paragraph::text("p", "x"))], colspan: 1, rowspan: 1, ..Default::default() }; 2], height: 0.0 }], widths: vec![70.0, 130.0], borders: "grid".into(), ..Default::default() }),
        ],
        ..Default::default()
    };
    let bytes = export(&doc, "odt").unwrap();
    let content = docscore::util::ZipIn::open(&bytes).unwrap().text("content.xml").unwrap();
    // Anchored at their place in the text; a cloud's outline written out; no distance on the column
    // edge's side; both margins given (the ODF suite otherwise takes the other one from the default style).
    assert!(!content.contains(r#"text:anchor-type="paragraph""#), "{content}");
    assert!(content.contains(r#"draw:type="cloud" draw:enhanced-path="M "#), "{content}");
    assert!(content.contains(r#"fo:margin-left="0pt" fo:margin-right="6pt""#), "{content}");
    assert!(content.contains(r#"fo:margin-top="10pt" fo:margin-bottom="8pt""#), "{content}");
    assert_eq!(import("a.odt", &bytes).unwrap().blocks, doc.blocks);
    // Another office suite writes text frames first at one place: the order comes back from the names.
    let swapped = odt_changed(&bytes, |name, xml| {
        if name != "content.xml" {
            return xml;
        }
        let start = xml.find("<draw:custom-shape").unwrap();
        let mid = xml.find("</draw:custom-shape>").unwrap() + "</draw:custom-shape>".len();
        let end = mid + xml[mid..].find("</draw:frame>").unwrap() + "</draw:frame>".len();
        format!("{}{}{}{}", &xml[..start], &xml[mid..end], &xml[start..mid], &xml[end..])
    });
    assert_eq!(import("b.odt", &swapped).unwrap().blocks, doc.blocks);
}

#[test]
fn shapes_keep_whole_words_in_other_suites() {
    // Word clips a shape's text to the preset's text area and breaks words at its own margins
    // ("diam", "hexago"): the narrow ones go as their own outline, the text without margins.
    // The ODF suite runs a long text out of a shape on one line unless told to wrap it.
    let kinds = ["star", "arrow", "hexagon", "heart", "cloud", "callout", "diamond", "triangle", "roundrect", "rect", "ellipse"];
    let shapes: Vec<Inline> = kinds
        .iter()
        .map(|kind| Inline::Shape(Shape { kind: kind.to_string(), width: 60.0, height: 40.0, fill: "#cce0ff".into(), stroke: "#1f3864".into(), stroke_width: 1.0, text: kind.to_string(), ..Default::default() }))
        .chain([Inline::Shape(Shape { kind: "textbox".into(), width: 90.0, height: 40.0, fill: String::new(), stroke: String::new(), stroke_width: 0.0, text: "text box\nline two".into(), place: Place::new("square", "right", 0.0, 0.0, 6.0), ..Default::default() })])
        .collect();
    let doc = Document { blocks: vec![Block::Paragraph(Paragraph { style: "p".into(), inlines: shapes, ..Default::default() })], ..Default::default() };
    let bytes = export(&doc, "docx").unwrap();
    let xml = String::from_utf8(docscore::util::ZipIn::open(&bytes).unwrap().bytes("word/document.xml").unwrap()).unwrap();
    for name in ["Diamond", "Triangle", "Star", "Hexagon", "Heart", "Cloud"] {
        assert!(xml.contains(&format!(r#"name="{name} "#)), "{name} drawn as its own outline");
    }
    assert_eq!(xml.matches("<a:custGeom>").count(), 6);
    assert_eq!(xml.matches(r#"<a:rect l="l" t="0" r="r" b="508000"/>"#).count(), 4, "diamond, hexagon, heart and cloud: the full box");
    assert!(!xml.contains(r#"wrap="none""#), "Word shrinks an in-line shape whose text does not wrap");
    assert!(xml.contains(r#"<wps:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr">"#));
    assert!(xml.contains(r#"<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="center"/>"#));
    let back = import("a.docx", &bytes).unwrap();
    assert_eq!(back.blocks, doc.blocks);
    // Lines 1.15 apart in the DOCX layout too, as in the editor and the OpenDocument file.
    let styles = String::from_utf8(docscore::util::ZipIn::open(&bytes).unwrap().bytes("word/styles.xml").unwrap()).unwrap();
    assert!(styles.contains(r#"<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/>"#));

    let bytes = export(&doc, "odt").unwrap();
    let mut zip = docscore::util::ZipIn::open(&bytes).unwrap();
    let content = String::from_utf8(zip.bytes("content.xml").unwrap()).unwrap();
    let shape_styles = content.matches(r#"draw:auto-grow-width="false""#).count();
    assert!(shape_styles > 0);
    assert_eq!(content.matches(r#"draw:auto-grow-width="false" fo:wrap-option="wrap" fo:padding-top="0pt" fo:padding-bottom="0pt" fo:padding-left="0pt" fo:padding-right="0pt""#).count(), shape_styles, "every drawn shape wraps its text");
    assert!(content.contains(r#"draw:type="diamond""#) && !content.contains("5400 5400 16200 16200"), "the diamond's text area is its full width");
    assert!(content.contains(r#"fo:padding-left="3pt" fo:padding-right="3pt" fo:padding-top="0pt" fo:padding-bottom="0pt""#), "a text box's two lines fit");
    // The DOCX layout's line heights and today's object positions in the ODF suite.
    let settings = String::from_utf8(zip.bytes("settings.xml").unwrap()).unwrap();
    assert!(settings.contains(r#"config:name="MsWordCompGridMetrics" config:type="boolean">true<"#));
    assert!(settings.contains(r#"config:name="UseFormerObjectPositioning" config:type="boolean">false<"#));
    assert!(String::from_utf8(zip.bytes("META-INF/manifest.xml").unwrap()).unwrap().contains(r#"full-path="settings.xml""#));
    assert_eq!(import("a.odt", &bytes).unwrap().blocks, doc.blocks);
}

#[test]
fn every_shape_kind_survives_word_and_opendocument_files() {
    // The shapes MyOmniDocs draws its own way go as their own outline, named so they come back as
    // themselves, in a DOCX file and an OpenDocument file alike (placed in front of the text too).
    let shapes: Vec<Inline> = docscore::shapes::PRESETS
        .iter()
        .enumerate()
        .map(|(i, (kind, _, _))| {
            let place = if i % 2 == 0 { Place::default() } else { Place::new("front", "", 10.0 + i as f32, 20.0, 0.0) };
            Inline::Shape(Shape { kind: kind.to_string(), width: 72.0, height: 48.0, fill: "#cce0ff".into(), stroke: "#1f3864".into(), stroke_width: 1.0, text: kind.to_string(), place, ..Default::default() })
        })
        .collect();
    assert!(docscore::shapes::PRESETS.iter().all(|(kind, _, _)| docscore::shapes::outline(kind).is_some()), "every preset has an outline");
    let doc = Document { blocks: vec![Block::Paragraph(Paragraph { style: "p".into(), inlines: shapes, ..Default::default() })], ..Default::default() };
    for (format, file) in [("docx", "a.docx"), ("odt", "a.odt")] {
        let bytes = export(&doc, format).unwrap();
        let back = import(file, &bytes).unwrap();
        assert_eq!(back.blocks, doc.blocks, "{format}");
    }
    let bytes = export(&doc, "docx").unwrap();
    let xml = String::from_utf8(docscore::util::ZipIn::open(&bytes).unwrap().bytes("word/document.xml").unwrap()).unwrap();
    assert_eq!(xml.matches("<a:custGeom>").count(), docscore::shapes::PRESETS.len());
    // A shape of that kind from another program's file (by its preset name).
    for (kind, odf, ooxml) in docscore::shapes::PRESETS {
        assert_eq!(docscore::shapes::kind_of_preset(odf), Some(*kind));
        assert_eq!(docscore::shapes::kind_of_preset(ooxml), Some(*kind));
    }
}

#[test]
fn html_lines_are_as_tall_as_words_in_their_fonts() {
    // The editor and the web page set a line as the DOCX layout does: line spacing × the font's single line.
    let run = |text: &str, font: &str| Inline::Text(TextRun { text: text.into(), marks: Marks { font: font.into(), ..Default::default() }, ..Default::default() });
    let para = |inlines: Vec<Inline>, line_height: Option<f32>| Block::Paragraph(Paragraph { style: "p".into(), inlines, line_height, ..Default::default() });
    let doc = Document {
        blocks: vec![
            para(vec![run("plain", "")], Some(1.5)),
            para(vec![run("all Calibri", "Calibri")], None),
            para(vec![run("plain and ", ""), run("Calibri", "Calibri")], None),
            para(vec![run("한글 in Calibri", "Calibri")], None),
            para(vec![run("Malgun ", "Malgun Gothic"), run("Arial", "Arial")], None),
            para(vec![run("한글 in Times", "Times New Roman")], None),
        ],
        ..Default::default()
    };
    let html = String::from_utf8(export(&doc, "html").unwrap()).unwrap();
    assert!(html.contains("body { --font-line: 1.73; }"), "the default font, Malgun Gothic");
    assert!(html.contains("--lines:1.5;line-height:calc(1.5 * var(--line, 1.15));"), "a paragraph's own spacing, also for its runs");
    // Each run in a font of its own has that font's line, so each line is as tall as its tallest
    // font (the DOCX layout sets each line); the paragraph's own line is its lowest font's, in that font.
    assert!(html.contains("[style*=\"--run-line\"] { line-height: var(--em, calc(var(--lines, 1.15) * var(--run-line))); }"));
    assert!(html.contains("--text-line:1.22;--text-font:'Calibri';"), "a paragraph all in Calibri has its lines in it");
    assert!(html.contains("font-family:'Calibri';--run-line:1.22;"), "a run in Calibri");
    assert!(html.contains("--text-line:1.3;--text-font:'Calibri';"), "Hangul in Calibri: the East Asian fallback");
    assert!(html.contains("--text-line:1.15;--text-font:'Arial';"), "two fonts: the paragraph at the lower one");
    assert!(html.contains("font-family:'Malgun Gothic';--run-line:1.73;"), "… and the taller run sets its own lines");
    assert!(html.contains("--text-line:1.73;--text-font:'Times New Roman';"), "Hangul in Times New Roman: Word falls back to Malgun Gothic");
    assert_eq!(html.matches("--text-line:").count(), 4, "text in the style's font keeps the style's line");
    assert_eq!(import("a.html", html.as_bytes()).unwrap().blocks, doc.blocks);
    // Another page's plain line-height: CSS 1.15 is single spacing.
    let other = import("b.html", br#"<p style="line-height:1.74">x</p>"#).unwrap();
    let Block::Paragraph(p) = &other.blocks[0] else { panic!() };
    assert_eq!(p.line_height, Some(1.51));
}
