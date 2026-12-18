//! Files written by the real Office apps (made by scripts/make-office-fixtures.ps1, kept in git).
//! The Word files are Word's own Save As of tests/fixtures/word-source.rtf (an RTF MyOmniDocs wrote).

use docscore::model::*;
use docscore::import;

fn open(file: &str) -> Document {
    let path = format!("{}/tests/fixtures/{file}", env!("CARGO_MANIFEST_DIR"));
    let bytes = std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
    import(file, &bytes).unwrap_or_else(|e| panic!("{file}: {e}"))
}

fn has_all(file: &str, doc: &Document, needles: &[&str]) {
    let all = doc.plain_text();
    for n in needles {
        assert!(all.contains(n), "{file}: {n:?} missing in\n{all}");
    }
}

fn tables(doc: &Document) -> Vec<&Table> {
    doc.blocks.iter().filter_map(|b| if let Block::Table(t) = b { Some(t) } else { None }).collect()
}

fn styles(doc: &Document) -> Vec<String> {
    doc.paragraphs().iter().map(|p| p.style.clone()).collect()
}

const WORD_TEXT: &[&str] = &["Sample Title", "Chapter One", "bold", "한글 텍스트", "apple", "nested", "second", "merged cell", "Chapter Two", "let x = 1;"];

fn check_word(file: &str, rich: bool) {
    let doc = open(file);
    has_all(file, &doc, WORD_TEXT);
    assert!(!tables(&doc).is_empty(), "{file}: no table");
    // The sample's table has borders on its cells (not on the table): they must survive.
    assert_ne!(tables(&doc)[0].borders, "none", "{file}: the table lost its borders");
    if rich {
        let st = styles(&doc);
        assert!(st.contains(&"h1".to_string()), "{file}: no h1 in {st:?}");
        assert!(st.contains(&"h2".to_string()), "{file}: no h2 in {st:?}");
        let p = doc.paragraphs().into_iter().find(|p| p.plain().contains("Plain")).expect("Plain paragraph");
        let bold = p.inlines.iter().any(|i| matches!(i, Inline::Text(r) if r.text.contains("bold") && r.marks.bold));
        assert!(bold, "{file}: bold run in {:?}", p.inlines);
        assert!(!doc.footnotes.is_empty(), "{file}: footnote");
    }
}

#[test]
fn word_docx() {
    check_word("word.docx", true);
}

#[test]
fn word_doc() {
    check_word("word.doc", false);
}

#[test]
fn word_rtf() {
    check_word("word.rtf", true);
}

#[test]
fn word_odt() {
    check_word("word.odt", true);
}

fn check_excel(file: &str) {
    let doc = open(file);
    has_all(file, &doc, &["Region", "North", "서울", "South", "Total", "Second sheet"]);
    let t = tables(&doc);
    assert!(t.len() >= 2, "{file}: one table per sheet, got {}", t.len());
    assert!(t[0].rows.len() >= 7, "{file}: rows {}", t[0].rows.len());
    let all = doc.plain_text();
    assert!(all.contains("25%"), "{file}: percent format in\n{all}");
    assert!(all.contains("4,780.50"), "{file}: formula result with its number format in\n{all}");
    assert!(all.contains("2024-03-15"), "{file}: date in\n{all}");
    let header = &t[0].rows[0].cells[0];
    let bold = header.blocks.iter().any(|b| matches!(b, Block::Paragraph(p) if p.inlines.iter().any(|i| matches!(i, Inline::Text(r) if r.marks.bold))));
    assert!(bold, "{file}: bold header");
    let total = t[0].rows.iter().flat_map(|r| &r.cells).find(|c| c.blocks.iter().any(|b| matches!(b, Block::Paragraph(p) if p.plain() == "Total"))).expect("Total cell");
    assert_eq!(total.colspan, 2, "{file}: merged Total cell");
}

#[test]
fn excel_xlsx() {
    check_excel("excel.xlsx");
}

#[test]
fn excel_xls() {
    check_excel("excel.xls");
}

#[test]
fn excel_ods() {
    check_excel("excel.ods");
}

fn check_powerpoint(file: &str) {
    let doc = open(file);
    has_all(file, &doc, &["Deck Title", "A subtitle line", "Agenda", "First point", "Second point", "한글 point", "Numbers"]);
    let all = doc.plain_text();
    let table = tables(&doc).iter().any(|t| t.rows.len() == 2) || (all.contains("alpha") && all.contains("42"));
    assert!(table, "{file}: slide table in\n{all}");
}

#[test]
fn powerpoint_pptx() {
    check_powerpoint("powerpoint.pptx");
    assert!(open("powerpoint.pptx").plain_text().contains("Speaker notes here"), "pptx: speaker notes");
}

#[test]
fn powerpoint_ppt() {
    check_powerpoint("powerpoint.ppt");
}

#[test]
fn powerpoint_odp() {
    check_powerpoint("powerpoint.odp");
}
