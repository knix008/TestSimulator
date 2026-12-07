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
fn html_round_trip() {
    let back = round("html", "a.html");
    check_common("html", &back, true);
    assert_eq!(back.comments.len(), 1);
}

#[test]
fn table_sizes_survive_the_editor() {
    // Column widths and row heights dragged with the mouse go through the editor HTML and Word.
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
    // (An equation made in Word, with no TeX alongside, is read from its OMML: math.rs's own tests.)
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
    // The settings in the order Word's schema asks for.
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
        assert_eq!(p.tabs, sorted, "{how}: tab stops");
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
    // A document whose styles are as MyDocs makes them reads back with no changes.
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
    // Word's schema order inside the changed style.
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
    doc.blocks.push(Block::Toc { levels: 3, label: "Figure".into() });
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
    doc.blocks.push(Block::Toc { levels: 2, label: ":index".into() });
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
    doc.blocks.push(Block::Toc { levels: 1, label: ":bibliography".into() });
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
    // HTML keeps the sources in the model only through .mdoc; the citations and the list are there.
    let html = String::from_utf8(export(&doc, "html").unwrap()).unwrap();
    assert!(html.contains("(Smith and Doe 12)") && html.contains("class=\"bib\""), "html");
    let mdoc = import("a.mdoc", &export(&doc, "mdoc").unwrap()).unwrap();
    check(&mdoc, "mdoc");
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
fn mdoc_round_trip_is_exact() {
    let mut doc = sample();
    // The same picture twice is stored once.
    let again = doc.blocks.iter().find(|b| matches!(b, Block::Paragraph(p) if p.inlines.iter().any(|i| matches!(i, Inline::Image(_))))).cloned().unwrap();
    doc.blocks.push(again);
    let bytes = export(&doc, "mdoc").unwrap();
    assert_eq!(docscore::detect("renamed.bin", &bytes), docscore::Kind::Mdoc);
    let mut zip = docscore::util::ZipIn::open(&bytes).unwrap();
    let names = zip.names();
    assert_eq!(names[0], "mimetype", "mimetype comes first");
    assert_eq!(names.iter().filter(|n| n.starts_with("media/")).count(), 1, "{names:?}");
    assert!(!zip.text("document.json").unwrap().contains("data:image"), "pictures are files, not inline data");
    let back = import("doc.mdoc", &bytes).unwrap();
    assert_eq!(back, doc);
}

#[test]
fn mdoc_from_a_newer_version_is_refused() {
    let mut zip = docscore::util::ZipOut::new();
    zip.add("mimetype", docscore::mdoc::MIME.as_bytes(), true).unwrap();
    zip.add_text("manifest.json", r#"{"app":"MyDocs","format":99}"#).unwrap();
    zip.add_text("document.json", "{}").unwrap();
    let err = import("new.mdoc", &zip.finish().unwrap()).unwrap_err();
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
    // An in-line object writes no placement at all (older files stay as they were).
    assert!(!docscore::editor::to_editor(&Document { blocks: vec![Block::Paragraph(Paragraph { inlines: vec![Inline::Equation { tex: "b".into(), place: Place::default() }], ..Default::default() })], ..Default::default() }).body.contains("data-wrap"));
}

#[test]
fn floating_equations_survive_word() {
    // Square, behind and in front of the text: in a text box of their own; on their own lines: a display equation.
    for (wrap, align) in [("square", "right"), ("behind", ""), ("front", ""), ("topBottom", "left"), ("topBottom", "center")] {
        let place = Place::new(wrap, align, if wrap == "behind" || wrap == "front" { 30.0 } else { 0.0 }, if wrap == "behind" || wrap == "front" { 6.0 } else { 0.0 }, 6.0);
        let equation = Inline::Equation { tex: r"rac{a}{b}".into(), place };
        let doc = Document { blocks: vec![Block::Paragraph(Paragraph { inlines: vec![Inline::Text(TextRun { text: "before".into(), ..Default::default() }), equation.clone(), Inline::Text(TextRun { text: "after".into(), ..Default::default() })], ..Default::default() })], ..Default::default() };
        let bytes = export(&doc, "docx").unwrap();
        let back = import("a.docx", &bytes).unwrap();
        let Block::Paragraph(p) = &back.blocks[0] else { panic!("no paragraph") };
        assert!(p.inlines.contains(&equation), "{wrap} {align}: {:?}", p.inlines);
        assert!(p.plain().contains("after"), "{wrap}: the text after it is lost");
        // No line breaks added around it (Word's display equation needs them; reading drops them).
        assert!(!p.inlines.iter().any(|i| matches!(i, Inline::Break)), "{wrap}: extra line breaks {:?}", p.inlines);
        // Saved again, the same.
        assert_eq!(import("b.docx", &export(&back, "docx").unwrap()).unwrap().blocks[0], back.blocks[0], "{wrap}: not stable");
    }
    // A display equation from Word itself (no MyDocs comment) is read as an equation on its own lines.
    let mut doc = Document::default();
    doc.blocks.push(Block::Paragraph(Paragraph { inlines: vec![Inline::Equation { tex: "x".into(), place: Place::new("topBottom", "center", 0.0, 0.0, 0.0) }], ..Default::default() }));
    let xml = String::from_utf8(docscore::util::ZipIn::open(&export(&doc, "docx").unwrap()).unwrap().bytes("word/document.xml").unwrap()).unwrap();
    assert!(xml.contains("<m:oMathPara>") && xml.contains(r#"<m:jc m:val="center"/>"#), "no display equation in the Word file");
}
