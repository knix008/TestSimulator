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
