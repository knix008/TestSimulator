// Numbered display equations and the linear (UnicodeMath) form: kept through every format.
use docscore::model::*;
use docscore::{export, import};

/// A numbered display equation as the editor writes it: a centre stop in the middle, a right stop
/// at the margin, the equation between two tabs and "(n)" as a SEQ field.
fn numbered(tex: &str, id: &str) -> Block {
    Block::Paragraph(Paragraph {
        bookmark: id.into(),
        tabs: vec![TabStop { pos: 234.0, kind: "center".into(), leader: String::new() }, TabStop { pos: 468.0, kind: "right".into(), leader: String::new() }],
        inlines: vec![
            Inline::Tab,
            Inline::Equation { tex: tex.into(), place: Place::default() },
            Inline::Tab,
            Inline::Text(TextRun { text: "(".into(), ..Default::default() }),
            Inline::Field { field: "seq:Equation".into() },
            Inline::Text(TextRun { text: ")".into(), ..Default::default() }),
        ],
        ..Default::default()
    })
}

fn sample() -> Document {
    let mut doc = Document::default();
    doc.blocks.push(Block::Paragraph(Paragraph { inlines: vec![Inline::Text(TextRun { text: "Two numbered equations:".into(), ..Default::default() })], ..Default::default() }));
    doc.blocks.push(numbered(r"E=mc^{2}", "eq_one"));
    doc.blocks.push(numbered(r"\frac{a}{b}+\sqrt{x}", "eq_two"));
    doc
}

/// What makes a paragraph a numbered equation: the stops, the equation, the tabs and the field.
fn shape_of(p: &Paragraph) -> Option<(Vec<String>, String, usize, String)> {
    let tex = p.inlines.iter().find_map(|i| if let Inline::Equation { tex, .. } = i { Some(tex.clone()) } else { None })?;
    let field = p.inlines.iter().find_map(|i| if let Inline::Field { field } = i { Some(field.clone()) } else { None })?;
    let tabs = p.inlines.iter().filter(|i| matches!(i, Inline::Tab)).count();
    Some((p.tabs.iter().map(|t| t.kind.clone()).collect(), tex.replace(' ', ""), tabs, field))
}

fn check(back: &Document, how: &str) {
    let got: Vec<_> = back.blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { shape_of(p) } else { None }).collect();
    assert_eq!(got.len(), 2, "{how}: two numbered equations in {:?}", back.blocks);
    for ((kinds, tex, tabs, field), want) in got.iter().zip([r"E=mc^{2}", r"\frac{a}{b}+\sqrt{x}"]) {
        assert_eq!(kinds, &vec!["center".to_string(), "right".to_string()], "{how}: stops");
        assert_eq!(tex, &want.replace(' ', ""), "{how}: equation");
        assert_eq!(*tabs, 2, "{how}: tabs");
        assert!(field.starts_with("seq:Equation"), "{how}: number field {field}");
    }
}

#[test]
fn numbered_equations_survive_every_format() {
    let doc = sample();
    let parts = docscore::editor::to_editor(&doc);
    assert!(parts.body.contains(r#"data-field="seq:Equation"#) && parts.body.contains("data-tabs="), "editor: {}", parts.body);
    check(&docscore::editor::from_editor(doc.clone(), &parts), "editor");
    for format in ["docx", "odt", "hwpx", "hwp"] {
        let bytes = export(&doc, format).unwrap();
        let back = import(&format!("a.{format}"), &bytes).unwrap();
        check(&back, format);
        // Twice: nothing more is lost.
        check(&import(&format!("a.{format}"), &export(&back, format).unwrap()).unwrap(), &format!("{format} twice"));
    }
    // DOCX: a real SEQ field, so the other word processors number it too.
    let bytes = export(&doc, "docx").unwrap();
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    let mut xml = String::new();
    std::io::Read::read_to_string(&mut archive.by_name("word/document.xml").unwrap(), &mut xml).unwrap();
    assert!(xml.contains("SEQ Equation"), "no SEQ field");
    assert!(xml.contains(r#"w:val="center""#) && xml.contains(r#"w:val="right""#), "no tab stops");
    // HTML keeps it too.
    check(&docscore::from_html(&docscore::to_html(&doc)), "html");
}

#[test]
fn the_linear_form_is_kept_and_shown() {
    let mut place = Place::default();
    let mut fx = docscore::objx::ImageX::default();
    fx.obj = Some(Box::new(docscore::drawx::ObjX { eq: Some(docscore::drawx::EqX { linear: true, ..Default::default() }), ..Default::default() }));
    place.fx = Some(Box::new(fx));
    let mut doc = Document::default();
    doc.blocks.push(Block::Paragraph(Paragraph { inlines: vec![Inline::Equation { tex: r"\frac{a}{b}".into(), place }], ..Default::default() }));
    let linear = |d: &Document| d.blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p) } else { None }).flat_map(|p| p.inlines.iter()).any(|i| matches!(i, Inline::Equation { place, .. } if place.fx.as_ref().and_then(|f| f.obj.as_ref()).and_then(|o| o.eq.as_ref()).is_some_and(|e| e.linear)));
    // The editor shows it as UnicodeMath text and gives the flag back.
    let parts = docscore::editor::to_editor(&doc);
    assert!(parts.body.contains(r#"<span class="math-linear">a/b</span>"#), "editor: {}", parts.body);
    assert!(linear(&docscore::editor::from_editor(doc.clone(), &parts)), "editor");
    let back = import("a.docx", &export(&doc, "docx").unwrap()).unwrap();
    assert!(linear(&back), "docx");
}

#[test]
fn unicode_math_through_the_api() {
    let call = |method: &str, args: serde_json::Value| docscore::api::call(method, &args).unwrap();
    let tex = call("equationLinear", serde_json::json!({ "linear": "(a+b)/2" }));
    assert_eq!(tex["tex"], r"\frac{a+b}{2}");
    let lin = call("equationLinear", serde_json::json!({ "tex": r"\sqrt{x^{2}+1}" }));
    assert_eq!(lin["linear"], "√(x^2+1)");
}
