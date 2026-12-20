//! More of the objects of HWP and HWPX files: linked text boxes, films, bullets that are pictures, the
//! way text goes along an outline, what a form field says of itself, headers that begin within a
//! section, an equation that says nothing yet, and what stays together in formats without captions.

use docscore::drawx::*;
use docscore::model::*;
use docscore::objx::ImageX;
use docscore::{export, import};

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";

fn para(inlines: Vec<Inline>) -> Block {
    Block::Paragraph(Paragraph { style: "p".into(), inlines, ..Default::default() })
}
fn with(obj: ObjX) -> ImageX {
    ImageX { obj: Some(Box::new(obj)), ..Default::default() }
}
fn picture(fx: ImageX) -> Image {
    Image { src: PNG.into(), width: 60.0, height: 40.0, fx, ..Default::default() }
}
fn again(doc: &Document, format: &str) -> Document {
    let bytes = export(doc, format).unwrap_or_else(|e| panic!("{format}: {e}"));
    import(&format!("a.{format}"), &bytes).unwrap_or_else(|e| panic!("{format}: {e}"))
}
fn edited(doc: &Document) -> Document {
    docscore::from_html(&docscore::to_html(doc))
}
fn inlines(doc: &Document) -> Vec<Inline> {
    let mut out = Vec::new();
    doc.clone().for_each_inline_mut(&mut |i| out.push(i.clone()));
    out
}
fn shapes(doc: &Document) -> Vec<Shape> {
    inlines(doc).into_iter().filter_map(|i| if let Inline::Shape(s) = i { Some(s) } else { None }).collect()
}

#[test]
fn linked_text_boxes_keep_their_chain() {
    let one = |name: &str, next: &str, text: &str| {
        let blocks = if text.is_empty() { vec![Block::para("p", "")] } else { text.split('/').map(|t| para(vec![Inline::Text(TextRun { text: t.into(), marks: Marks { bold: true, ..Default::default() } })])).collect() };
        Inline::Shape(Shape { kind: "textbox".into(), width: 100.0, height: 50.0, stroke: "#000000".into(), stroke_width: 1.0, name: name.into(), next: next.into(), text: text.replace('/', "\n"), blocks, fx: with(ObjX { pad: vec![3.0; 4], ..Default::default() }), ..Default::default() })
    };
    let doc = Document { blocks: vec![para(vec![one("TextBox1", "TextBox2", "first words/second words")]), para(vec![one("TextBox2", "TextBox3", "")]), para(vec![one("TextBox3", "", "")]), para(vec![one("", "", "alone")])], ..Default::default() };
    for format in ["hwp", "hwpx", "docx", "odocx", "odt"] {
        for (how, d) in [("once", again(&doc, format)), ("edited", again(&edited(&again(&doc, format)), format))] {
            let name = format!("{format} {how}");
            let chains = d.text_box_chains();
            assert_eq!(chains.len(), 1, "{name}: {chains:?}");
            assert_eq!(chains[0].len(), 3, "{name}: {chains:?}");
            let list = shapes(&d);
            let texts: Vec<String> = list.iter().map(|s| docscore::drawx::plain(&s.blocks).trim().to_string()).collect();
            assert_eq!(texts, ["first words\nsecond words", "", "", "alone"], "{name}");
            assert!(docscore::to_html(&d).contains("<strong>first words") || docscore::to_html(&d).contains("<b>first words"), "{name}: the letters' look is lost");
        }
    }
}

#[test]
fn films_come_back() {
    let film = "data:video/mp4;base64,AAAAGGZ0eXBtcDQyAAAAAG1wNDJpc29tAAAACGZyZWU=";
    let own = VideoX { src: film.into(), name: "film.mp4".into(), ..Default::default() };
    let web = VideoX { src: "https://example.org/e".into(), web: true, code: "<iframe src=\"https://example.org/e\"></iframe>".into(), ..Default::default() };
    for format in ["hwp", "hwpx"] {
        for v in [&own, &web] {
            let doc = Document { blocks: vec![para(vec![Inline::Image(picture(with(ObjX { video: Some(v.clone()), ..Default::default() })))])], ..Default::default() };
            for d in [again(&doc, format), again(&edited(&doc), format)] {
                let Some(Inline::Image(i)) = inlines(&d).into_iter().find(|i| matches!(i, Inline::Image(_))) else { panic!("{format}: no picture") };
                let got = i.fx.obj.and_then(|o| o.video).unwrap_or_else(|| panic!("{format}: no film"));
                assert_eq!(got.web, v.web, "{format}");
                if v.web {
                    assert_eq!((&got.code, &got.src), (&v.code, &v.src), "{format}");
                } else {
                    assert_eq!(docscore::util::parse_data_url(&got.src).map(|f| f.1), docscore::util::parse_data_url(film).map(|f| f.1), "{format}");
                    assert!(got.name.ends_with(".mp4"), "{format}: {}", got.name);
                }
                assert!(i.src.starts_with("data:image/"), "{format}: no preview");
                assert!((i.width - 60.0).abs() < 0.2 && (i.height - 40.0).abs() < 0.2, "{format}");
            }
        }
    }
}

#[test]
fn bullets_can_be_pictures() {
    let item = |text: &str, level: u8| Block::Paragraph(Paragraph { style: "p".into(), inlines: vec![Inline::text(text)], list: Some(ListInfo { ordered: false, level, format: format!("bullet:{PNG}"), start: 1, checked: None }), ..Default::default() });
    let plain = Block::Paragraph(Paragraph { style: "p".into(), inlines: vec![Inline::text("star")], list: Some(ListInfo { ordered: false, level: 0, format: "bullet:★".into(), start: 1, checked: None }), ..Default::default() });
    let doc = Document { blocks: vec![item("one", 0), item("two", 0), Block::para("p", "between"), plain], ..Default::default() };
    let formats = |d: &Document| -> Vec<String> { d.blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { p.list.as_ref().map(|l| l.format.clone()) } else { None }).collect() };
    assert_eq!(formats(&edited(&doc)), formats(&doc));
    assert!(docscore::to_html(&doc).contains("list-style-image:url("));
    for format in ["hwp", "hwpx", "docx", "odt"] {
        assert_eq!(formats(&again(&edited(&doc), format)), formats(&doc), "{format}");
    }
    // Formats without them: a dot, not the address of the picture.
    for format in ["rtf", "doc", "txt", "md"] {
        let text = String::from_utf8_lossy(&export(&doc, format).unwrap()).to_string();
        assert!(!text.contains("data:image") && !text.contains("image/png"), "{format}");
    }
}

#[test]
fn text_along_an_outline_stays_so() {
    for contour in ["tight", "through"] {
        let mut i = picture(with(ObjX { contour: contour.into(), ..Default::default() }));
        i.set_placement("square", "left");
        let doc = Document { blocks: vec![para(vec![Inline::Image(i), Inline::text("words")])], ..Default::default() };
        for format in ["hwp", "hwpx"] {
            let Some(Inline::Image(i)) = inlines(&again(&doc, format)).into_iter().find(|i| matches!(i, Inline::Image(_))) else { panic!() };
            assert_eq!((i.placement().0, i.fx.obj.clone().unwrap_or_default().contour.as_str()), ("square", contour), "{format}");
        }
    }
}

#[test]
fn a_form_field_says_the_same_in_both_formats() {
    let letters = Marks { bold: true, size: 14.0, ..Default::default() };
    let form = FormX { kind: "check".into(), name: "agree".into(), label: "I agree".into(), on: true, ink: "#0000ff".into(), letters: Some(letters), more: serde_json::json!({"CommonSet": {"TabOrder": 3, "GroupName": "g1", "Editable": 0, "Printable": 0}, "ButtonSet": {"TriState": 1, "BackStyle": 1}}), ..Default::default() };
    let shape = Shape { kind: "rect".into(), width: 90.0, height: 22.0, fx: with(ObjX { form: Some(form), ..Default::default() }), ..Default::default() };
    let doc = Document { blocks: vec![para(vec![Inline::Shape(shape)])], ..Default::default() };
    let of = |d: &Document| shapes(d)[0].fx.obj.clone().and_then(|o| o.form).expect("a field");
    let first = of(&again(&doc, "hwp"));
    for way in [["hwpx", "hwp"], ["hwp", "hwpx"]] {
        let mut d = doc.clone();
        for format in way {
            d = again(&edited(&d), format);
            let f = of(&d);
            let name = format!("{way:?} {format}");
            assert_eq!((f.name.as_str(), f.label.as_str(), f.on), ("agree", "I agree", true), "{name}");
            let l = f.letters.clone().unwrap_or_else(|| panic!("{name}: no letters"));
            assert!(l.bold && (l.size - 14.0).abs() < 0.1 && f.ink == "#0000ff", "{name}: {} {l:?}", f.ink);
            for (set, key) in [("CommonSet", "TabOrder"), ("CommonSet", "GroupName"), ("CommonSet", "Printable"), ("ButtonSet", "TriState"), ("ButtonSet", "BackStyle")] {
                assert_eq!(f.more[set][key].to_string().replace("false", "0").replace("true", "1"), first.more[set][key].to_string().replace("false", "0").replace("true", "1"), "{name}: {set}.{key} of {}", f.more);
            }
        }
    }
}

#[test]
fn a_header_begins_where_it_stands() {
    let mark = |kind: &str, pages: &str, text: &str| Inline::Field { field: format!("part:{kind}:{pages}:<p>{text}</p>") };
    let doc = Document {
        header: vec![Block::para("p", "from the start")],
        blocks: vec![Block::para("p", "one"), Block::PageBreak, para(vec![mark("header", "both", "later one"), Inline::text("two")]), Block::PageBreak, para(vec![mark("footer", "odd", "odd foot"), Inline::text("three")])],
        ..Default::default()
    };
    for format in ["hwp", "hwpx"] {
        let d = again(&doc, format);
        let html = docscore::to_html(&d);
        let head = docscore::drawx::plain(&d.header);
        assert_eq!(head.trim(), "from the start", "{format}");
        let marks: Vec<String> = inlines(&d).into_iter().filter_map(|i| if let Inline::Field { field } = i { Some(field) } else { None }).filter(|f| f.starts_with("part:")).collect();
        assert_eq!(marks.len(), 2, "{format}: {html}");
        assert!(marks[0].starts_with("part:header:both:") && marks[0].contains("later one"), "{format}: {marks:?}");
        assert!(marks[1].starts_with("part:footer:odd:") && marks[1].contains("odd foot"), "{format}: {marks:?}");
        let two = html.find("two").unwrap();
        assert!(html.find("later one").unwrap() < two && html.find("one</p>").unwrap() < two, "{format}");
    }
    // A format that has headers by section only: the same pages have the same headers.
    for format in ["docx", "odt", "rtf", "doc"] {
        assert_eq!(again(&doc, format).blocks, doc.blocks, "{format}: ours reads the same marks");
        let d = import(&format!("a.{format}"), &docscore::export_words(&doc, format).unwrap()).unwrap();
        let sections = d.sections();
        assert!(sections.len() >= 2, "{format}: {} sections", sections.len());
        assert_eq!(docscore::drawx::plain(&d.header).trim(), "from the start", "{format}");
        assert!(docscore::to_html(&d).contains("later one") || format!("{d:?}").contains("later one"), "{format}");
    }
}

#[test]
fn an_empty_equation_stays() {
    let doc = Document { blocks: vec![para(vec![Inline::text("a"), Inline::Equation { tex: String::new(), place: Default::default() }, Inline::text("b")])], ..Default::default() };
    for format in ["hwp", "hwpx"] {
        let d = again(&doc, format);
        assert!(inlines(&d).iter().any(|i| matches!(i, Inline::Equation { .. })), "{format}");
        assert!(inlines(&again(&edited(&d), format)).iter().any(|i| matches!(i, Inline::Equation { .. })), "{format} after editing");
    }
}

#[test]
fn groups_in_a_text_box_and_frames_of_captions_stay_in_a_word_document() {
    let spot = |x: f32| Place::new("front", "", x, 4.0, 0.0);
    let small = |x: f32| Inline::Shape(Shape { kind: "ellipse".into(), width: 20.0, height: 12.0, fill: "#ffcc00".into(), place: spot(x), ..Default::default() });
    let mut inside = picture(Default::default());
    inside.set_placement("front", "");
    let group = Shape { kind: "group".into(), width: 80.0, height: 40.0, parts: vec![small(0.0), small(40.0), Inline::Image(inside)], ..Default::default() };
    let holder = Shape { kind: "textbox".into(), width: 200.0, height: 100.0, stroke: "#000000".into(), stroke_width: 1.0, blocks: vec![Block::para("p", "words above"), para(vec![Inline::Shape(group.clone())])], ..Default::default() };
    let framed = Shape { place: Place::new("square", "left", 10.0, 5.0, 6.0), fx: with(ObjX { cap: Some(CapX { gap: 6.0, ..Default::default() }), ..Default::default() }), ..group };
    let doc = Document { blocks: vec![para(vec![Inline::Shape(holder)]), para(vec![Inline::Shape(framed), Inline::text("beside")]), Block::para("caption", "under the group"), Block::para("p", "after")], ..Default::default() };
    // (As a Hangul file has it: the group and its caption in one frame.)
    let doc = again(&doc, "hwp");
    let tree = |d: &Document| -> Vec<(String, usize, usize, bool)> { shapes(d).into_iter().map(|s| (s.kind.clone(), s.parts.len(), s.blocks.len(), s.fx.obj.as_ref().is_some_and(|o| o.frame))).collect() };
    for format in ["docx", "odocx", "odt"] {
        let d = again(&edited(&doc), format);
        assert_eq!(tree(&d), tree(&doc), "{format}: {}", docscore::to_html(&d));
        assert_eq!(docscore::drawx::plain(&d.blocks).matches("under the group").count(), 1, "{format}");
        for (a, b) in shapes(&d).iter().zip(shapes(&doc)) {
            assert!((a.place.x - b.place.x).abs() < 0.3 && (a.place.y - b.place.y).abs() < 0.3, "{format}: {:?} {:?}", a.place, b.place);
        }
        let src = inlines(&d).into_iter().filter(|i| matches!(i, Inline::Image(i) if i.src.starts_with("data:image/png"))).count();
        assert_eq!(src, 2, "{format}: a picture of a group is lost");
    }
}

#[test]
fn the_background_can_be_on_the_first_page_only() {
    let mut doc = Document { blocks: vec![Block::para("p", "one")], ..Default::default() };
    doc.look.x.picture = PNG.into();
    doc.look.x.background_pages = "first".into();
    for format in ["hwp", "hwpx", "odocx"] {
        let d = again(&doc, format);
        assert!(d.look.x.picture.starts_with("data:image/"), "{format}");
        assert_eq!(d.look.x.background_pages, "first", "{format}");
    }
}
