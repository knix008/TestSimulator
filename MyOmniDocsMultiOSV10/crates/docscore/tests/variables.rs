//! Variables of a document and the fields that show them, through the formats that keep them.

use docscore::model::{Block, Document, Inline, Paragraph};

fn sample() -> Document {
    let mut doc = Document::default();
    doc.meta.variables = vec![["Client".into(), "Lee & \"Sons\" <가나다>".into()], ["Count".into(), "12".into()], ["Text".into(), "two\nlines {a} \\ b".into()]];
    let mut p = Paragraph::default();
    p.inlines = vec![Inline::text("For "), Inline::Field { field: "var:Client".into() }, Inline::text(".")];
    doc.blocks = vec![Block::Paragraph(p), Block::para("p", "end")];
    doc
}

#[test]
fn variables_and_their_fields_survive() {
    for format in ["docx", "odt", "rtf", "doc"] {
        let doc = sample();
        let bytes = docscore::export(&doc, format).unwrap_or_else(|e| panic!("{format}: {e}"));
        let back = docscore::import(&format!("a.{format}"), &bytes).unwrap_or_else(|e| panic!("{format}: {e}"));
        assert_eq!(back.meta.variables, doc.meta.variables, "{format}");
        let mut fields = Vec::new();
        let mut back = back;
        back.for_each_inline_mut(&mut |x| {
            if let Inline::Field { field } = x {
                fields.push(field.clone());
            }
        });
        assert_eq!(fields, ["var:Client"], "{format}: {:?}", back.blocks);
    }
}
