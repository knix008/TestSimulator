//! Form objects (buttons, check boxes, radio buttons in groups, combo and list boxes, edit boxes) in the HWP
//! formats and in the other files, and older form fields (text, check box, drop-down with their form data)
//! in DOCX files: what they were is what they are.

use docscore::drawx::*;
use docscore::import::hwp_form;
use docscore::model::*;
use docscore::objx::ImageX;
use docscore::{export, import};
use serde_json::json;

fn again(doc: &Document, format: &str) -> Document {
    let bytes = export(doc, format).unwrap_or_else(|e| panic!("{format}: {e}"));
    import(&format!("a.{format}"), &bytes).unwrap_or_else(|e| panic!("{format}: {e}"))
}

fn form_shape(form: FormX, w: f64, h: f64) -> Inline {
    Inline::Shape(hwp_form::shape(form, (w, h), ImageX::default(), ObjX::default()))
}

/// The form objects of a document, in order.
fn forms(doc: &Document) -> Vec<FormX> {
    let mut out = Vec::new();
    doc.clone().for_each_inline_mut(&mut |i| {
        if let Inline::Shape(s) = i {
            if let Some(f) = s.fx.obj.as_ref().and_then(|o| o.form.clone()) {
                out.push(f);
            }
        }
    });
    out
}

fn group(name: &str) -> serde_json::Value {
    json!({ "ButtonSet": { "RadioGroupName": name } })
}

fn sample() -> Document {
    let radio = |label: &str, on: bool| FormX { kind: "radio".into(), name: format!("r{label}"), label: label.into(), on, more: group("size"), ..Default::default() };
    let inlines = vec![
        form_shape(FormX { kind: "button".into(), name: "Go".into(), label: "Go".into(), more: json!({ "CommonSet": { "Command": "Greet" } }), ..Default::default() }, 60.0, 20.0),
        form_shape(FormX { kind: "check".into(), name: "agree".into(), label: "I agree".into(), on: true, ..Default::default() }, 80.0, 16.0),
        form_shape(radio("small", false), 60.0, 16.0),
        form_shape(radio("large", true), 60.0, 16.0),
        form_shape(FormX { kind: "combo".into(), name: "city".into(), text: "Busan".into(), items: vec!["Seoul".into(), "Busan".into()], ..Default::default() }, 90.0, 18.0),
        form_shape(FormX { kind: "list".into(), name: "fruit".into(), text: "pear".into(), items: vec!["apple".into(), "pear".into(), "plum".into()], ..Default::default() }, 90.0, 50.0),
        form_shape(FormX { kind: "edit".into(), name: "who".into(), text: "Kim".into(), ink: "#ff0000".into(), paper: "#ffffcc".into(), ..Default::default() }, 90.0, 18.0),
    ];
    Document { blocks: vec![Block::Paragraph(Paragraph { style: "p".into(), inlines, ..Default::default() })], ..Default::default() }
}

#[test]
fn form_objects_go_through_the_hwp_formats() {
    let doc = sample();
    for format in ["hwpx", "hwp", "odocx", "docx", "odt"] {
        let got = forms(&again(&doc, format));
        assert_eq!(got.len(), 7, "{format}");
        let kinds: Vec<&str> = got.iter().map(|f| f.kind.as_str()).collect();
        // (The binary HWP format has no list box: it comes back as a combo box.)
        let list = if format == "hwp" { "combo" } else { "list" };
        assert_eq!(kinds, ["button", "check", "radio", "radio", "combo", list, "edit"], "{format}");
        assert_eq!(got[0].more["CommonSet"]["Command"], "Greet", "{format}: the button's macro");
        assert!(got[1].on && got[1].label == "I agree", "{format}: {:?}", got[1]);
        assert_eq!((got[2].on, got[3].on), (false, true), "{format}: radio buttons");
        assert_eq!(got[3].more["ButtonSet"]["RadioGroupName"], "size", "{format}: the radio group");
        assert_eq!((got[4].text.as_str(), got[4].items.len()), ("Busan", 2), "{format}");
        assert_eq!(got[5].text, "pear", "{format}: the list box's choice");
        assert_eq!(got[5].items, ["apple", "pear", "plum"], "{format}");
        assert_eq!((got[6].text.as_str(), got[6].ink.as_str(), got[6].paper.as_str()), ("Kim", "#ff0000", "#ffffcc"), "{format}");
    }
    let hwpx = export(&doc, "hwpx").unwrap();
    let section = docscore::util::ZipIn::open(&hwpx).unwrap().text("Contents/section0.xml").unwrap();
    assert!(section.contains("<hp:listBox ") && section.contains(r#"<hp:listItem displayText="plum""#), "a list box in the package");
}

#[test]
fn a_list_box_shows_its_items_and_marks_the_chosen() {
    let f = FormX { kind: "list".into(), text: "b\nc".into(), multi: true, items: vec!["a".into(), "b".into(), "c".into()], ..Default::default() };
    assert_eq!(hwp_form::words(&f), "▹ a\n▸ b\n▸ c");
}

fn run(text: &str, c: &Control) -> Inline {
    Inline::Text(TextRun { text: text.into(), marks: Marks { control: Some(Box::new(c.clone())), ..Default::default() } })
}

#[test]
fn older_form_fields_go_through_docx_with_their_form_data() {
    let text = Control { id: "1".into(), kind: "text".into(), title: "Name".into(), prompt: "Type a name".into(), legacy: true, max_len: 12, default_text: "Kim".into(), ..Default::default() };
    let number = Control { id: "2".into(), kind: "text".into(), title: "Age".into(), legacy: true, text_type: "number".into(), format: "0".into(), ..Default::default() };
    let check = Control { id: "3".into(), kind: "checkbox".into(), title: "Yes".into(), legacy: true, checked: true, size: 12.0, ..Default::default() };
    let drop = Control { id: "4".into(), kind: "dropdown".into(), title: "City".into(), legacy: true, items: vec!["Seoul".into(), "Busan".into(), "Jeju".into()], ..Default::default() };
    let empty = Control { id: "5".into(), kind: "text".into(), title: "Note".into(), prompt: "□□□□".into(), legacy: true, empty: true, ..Default::default() };
    let p = Paragraph {
        style: "p".into(),
        inlines: vec![run("Lee", &text), Inline::Text(TextRun { text: " ".into(), ..Default::default() }), run("42", &number), run("☒", &check), run("Busan", &drop), run("□□□□", &empty)],
        ..Default::default()
    };
    let doc = Document { blocks: vec![Block::Paragraph(p)], ..Default::default() };
    let bytes = export(&doc, "docx").unwrap();
    let xml = docscore::util::ZipIn::open(&bytes).unwrap().text("word/document.xml").unwrap();
    for want in [" FORMTEXT ", " FORMCHECKBOX ", " FORMDROPDOWN ", r#"<w:maxLength w:val="12"/>"#, r#"<w:type w:val="number"/>"#, r#"<w:size w:val="24"/>"#, r#"<w:result w:val="1"/>"#, r#"<w:default w:val="Kim"/>"#] {
        assert!(xml.contains(want), "{want} in {xml}");
    }
    assert!(!xml.contains("<w:sdt>"), "no content controls");
    let back = import("a.docx", &bytes).unwrap();
    let Some(Block::Paragraph(p)) = back.blocks.first() else { panic!() };
    let mut got: Vec<(Control, String)> = Vec::new();
    for i in &p.inlines {
        if let Inline::Text(t) = i {
            if let Some(c) = &t.marks.control {
                match got.last_mut() {
                    Some((last, text)) if last.id == c.id => text.push_str(&t.text),
                    _ => got.push((c.as_ref().clone(), t.text.clone())),
                }
            }
        }
    }
    assert_eq!(got.len(), 5, "{got:?}");
    let (a, at) = &got[0];
    assert!(a.legacy && a.kind == "text" && a.max_len == 12 && a.default_text == "Kim" && a.title == "Name" && a.prompt == "Type a name", "{a:?}");
    assert_eq!(at, "Lee");
    assert_eq!((got[1].0.text_type.as_str(), got[1].0.format.as_str(), got[1].1.as_str()), ("number", "0", "42"));
    assert!(got[2].0.checked && got[2].0.kind == "checkbox" && (got[2].0.size - 12.0).abs() < 0.01, "{:?}", got[2].0);
    assert_eq!((got[3].0.kind.as_str(), got[3].0.items.len(), got[3].1.as_str()), ("dropdown", 3, "Busan"));
    assert!(got[4].0.empty, "an empty field stays empty: {:?}", got[4]);
}
