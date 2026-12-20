//! Pictures, drawn shapes, groups, captions, equations, form fields and embedded objects written into
//! HWP and HWPX files (and the editor's markup) and read back: what they were is what they are.

use docscore::drawx::*;
use docscore::model::*;
use docscore::objx::ImageX;
use docscore::{export, import};

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";

fn para(inlines: Vec<Inline>) -> Block {
    Block::Paragraph(Paragraph { style: "p".into(), inlines, ..Default::default() })
}
fn caption(text: &str) -> Block {
    Block::para("caption", text)
}
fn document(blocks: Vec<Block>) -> Document {
    Document { blocks, ..Default::default() }
}
fn picture(w: f32, h: f32, fx: ImageX) -> Image {
    Image { src: PNG.into(), width: w, height: h, alt: "two dots".into(), fx, ..Default::default() }
}
fn with(obj: ObjX) -> ImageX {
    ImageX { obj: Some(Box::new(obj)), ..Default::default() }
}
fn shape(kind: &str, w: f32, h: f32, obj: ObjX) -> Shape {
    Shape { kind: kind.into(), width: w, height: h, fill: "#ffeecc".into(), stroke: "#113355".into(), stroke_width: 1.5, fx: with(obj), ..Default::default() }
}
fn objects(blocks: &[Block]) -> Vec<Inline> {
    let mut out = Vec::new();
    for b in blocks {
        match b {
            Block::Paragraph(p) => out.extend(p.inlines.iter().filter(|i| matches!(i, Inline::Image(_) | Inline::Shape(_) | Inline::Equation { .. })).cloned()),
            Block::Table(t) => t.rows.iter().flat_map(|r| &r.cells).for_each(|c| out.extend(objects(&c.blocks))),
            _ => {}
        }
    }
    out
}
/// The document written as `format` and read again.
fn again(doc: &Document, format: &str) -> Document {
    let bytes = export(doc, format).unwrap_or_else(|e| panic!("{format}: {e}"));
    import(&format!("a.{format}"), &bytes).unwrap_or_else(|e| panic!("{format}: {e}"))
}
/// The document as the editor holds it (its markup) and read again.
fn edited(doc: &Document) -> Document {
    docscore::from_html(&docscore::to_html(doc))
}
fn each(doc: &Document, check: &dyn Fn(&str, &Document)) {
    check("editor", &edited(doc));
    for format in ["hwp", "hwpx", "odocx", "docx", "odt", "rtf", "doc"] {
        check(format, &again(doc, format));
        check(&format!("editor, {format}"), &again(&edited(doc), format));
    }
}
fn near(name: &str, a: f64, b: f64, by: f64) {
    assert!((a - b).abs() <= by, "{name}: {a} is not {b}");
}
fn image(doc: &Document, n: usize) -> Image {
    match objects(&doc.blocks).get(n) {
        Some(Inline::Image(i)) => i.clone(),
        other => panic!("no picture {n}: {other:?}"),
    }
}
fn drawn(doc: &Document, n: usize) -> Shape {
    match objects(&doc.blocks).get(n) {
        Some(Inline::Shape(s)) => s.clone(),
        other => panic!("no shape {n}: {other:?}"),
    }
}

#[test]
fn a_pictures_look_comes_back() {
    let obj = ObjX { pad: vec![1.0, 2.0, 3.0, 4.0], margins: vec![5.0, 6.0, 7.0, 8.0], keep_size: true, href: "https://example.org/".into(), ..Default::default() };
    let fx = ImageX { crop: vec![10.0, 5.0, 20.0, 15.0], rotate: 30.0, flip_h: true, brightness: 20.0, contrast: -10.0, transparency: 40.0, tone: "gray".into(), border: "2pt solid #ff0000".into(), shadow: "#808080".into(), shadow_dist: 4.0, glow: "#00ff00".into(), glow_size: 5.0, reflection: 50.0, ..with(obj) };
    let doc = document(vec![para(vec![Inline::Image(picture(120.0, 80.0, fx.clone()))])]);
    each(&doc, &|name, d| {
        let i = image(d, 0);
        near(name, i.width.into(), 120.0, 0.2);
        near(name, i.height.into(), 80.0, 0.2);
        assert_eq!(i.alt, "two dots", "{name}");
        for (a, b) in i.fx.crop.iter().zip(&fx.crop) {
            near(&format!("{name} crop"), f64::from(*a), f64::from(*b), 0.2);
        }
        near(name, i.fx.rotate.into(), 30.0, 0.5);
        assert!(i.fx.flip_h && !i.fx.flip_v, "{name}");
        assert_eq!((i.fx.brightness, i.fx.contrast, i.fx.tone.as_str()), (20.0, -10.0, "gray"), "{name}");
        near(name, i.fx.transparency.into(), 40.0, 0.5);
        assert_eq!(i.fx.border, "2pt solid #ff0000", "{name}");
        assert_eq!((i.fx.shadow.as_str(), i.fx.glow.as_str()), ("#808080", "#00ff00"), "{name}");
        near(name, i.fx.glow_size.into(), 5.0, 0.2);
        near(name, i.fx.reflection.into(), 50.0, 1.0);
        let o = i.fx.obj.clone().unwrap_or_default();
        assert_eq!((o.pad, o.margins), (vec![1.0, 2.0, 3.0, 4.0], vec![5.0, 6.0, 7.0, 8.0]), "{name}");
        assert!(o.keep_size, "{name}");
        assert_eq!(o.href, "https://example.org/", "{name}");
    });
}

#[test]
fn places_come_back() {
    let mut blocks = Vec::new();
    let spots = [("square", "left"), ("square", "right"), ("topBottom", "center"), ("behind", ""), ("front", "")];
    for (wrap, align) in spots {
        let mut i = picture(40.0, 30.0, Default::default());
        i.set_placement(wrap, align);
        if align.is_empty() {
            (i.x, i.y) = (33.0, 12.0);
        }
        blocks.push(para(vec![Inline::Image(i), Inline::text("around it")]));
    }
    let by_page = ImageX { rel_h: "page".into(), rel_v: "margin".into(), rel_x: 100.0, align_v: "bottom".into(), order: 3, ..Default::default() };
    let mut i = picture(40.0, 30.0, by_page);
    i.set_placement("front", "");
    blocks.push(para(vec![Inline::Image(i), Inline::text("by the page")]));
    each(&document(blocks), &|name, d| {
        for (n, (wrap, align)) in spots.iter().enumerate() {
            let i = image(d, n);
            assert_eq!(i.placement().0, *wrap, "{name} {n}");
            if align.is_empty() {
                near(&format!("{name} {n} x"), i.x.into(), 33.0, 0.2);
                near(&format!("{name} {n} y"), i.y.into(), 12.0, 0.2);
            } else {
                assert_eq!(i.placement().1, *align, "{name} {n}");
            }
        }
        let i = image(d, spots.len());
        assert_eq!((i.fx.rel_h.as_str(), i.fx.rel_v.as_str(), i.fx.align_v.as_str()), ("page", "margin", "bottom"), "{name}");
        near(name, i.fx.rel_x.into(), 100.0, 0.2);
    });
}

#[test]
fn lines_fills_and_outlines_come_back() {
    let gradient = |kind: &str| FillX { kind: kind.into(), angle: 45.0, cx: 30.0, cy: 70.0, steps: 50, colors: vec!["#ff0000".into(), "#0000ff".into()], ..Default::default() };
    let mut list: Vec<Shape> = Vec::new();
    for kind in ["linear", "radial", "conical", "square"] {
        list.push(shape("rect", 60.0, 40.0, ObjX { fill: Some(gradient(kind)), geo: Some(GeoX { kind: "rect".into(), round: 20, ..Default::default() }), ..Default::default() }));
    }
    list.push(shape("rect", 60.0, 40.0, ObjX { fill: Some(FillX { kind: "picture".into(), src: PNG.into(), mode: "fit".into(), ..Default::default() }), ..Default::default() }));
    for kind in ["dash", "dot", "dashDot", "dashDotDot", "longDash", "circle", "double", "thinThick", "thickThin", "triple"] {
        let line = LineX { kind: kind.into(), head: "arrow".into(), tail: "diamond".into(), head_size: 4, tail_size: 8, ..Default::default() };
        list.push(shape("line", 80.0, 20.0, ObjX { line: Some(line), geo: Some(GeoX { kind: "line".into(), size: vec![80.0, 20.0], d: "M 0 0 L 80 20".into(), pts: vec![[0.0, 0.0], [80.0, 20.0]], ..Default::default() }), ..Default::default() }));
    }
    let poly = GeoX { kind: "poly".into(), size: vec![60.0, 40.0], d: "M 0 0 L 60 0 L 30 40 L 0 0 Z".into(), pts: vec![[0.0, 0.0], [60.0, 0.0], [30.0, 40.0], [0.0, 0.0]], ..Default::default() };
    list.push(shape("poly", 60.0, 40.0, ObjX { geo: Some(poly.clone()), cast: Some(CastX { kind: 4, color: "#999999".into(), dx: 3.0, dy: 4.0, alpha: 0.0 }), ..Default::default() }));
    let doc = document(list.iter().map(|s| para(vec![Inline::Shape(s.clone())])).collect());
    each(&doc, &|name, d| {
        for (n, was) in list.iter().enumerate() {
            let s = drawn(d, n);
            let name = format!("{name}, {n}");
            near(&name, s.width.into(), was.width.into(), 0.2);
            near(&name, s.height.into(), was.height.into(), 0.2);
            assert_eq!(s.stroke, was.stroke, "{name}");
            near(&name, s.stroke_width.into(), 1.5, 0.1);
            let (o, w) = (s.fx.obj.clone().unwrap_or_default(), was.fx.obj.clone().unwrap_or_default());
            match (&o.fill, &w.fill) {
                (Some(a), Some(b)) => {
                    assert_eq!((&a.kind, &a.colors, &a.mode), (&b.kind, &b.colors, &b.mode), "{name}");
                    if b.kind != "picture" {
                        assert_eq!((a.angle, a.cx, a.cy, a.steps), (b.angle, b.cx, b.cy, b.steps), "{name}");
                    } else {
                        assert!(a.src.starts_with("data:image/png"), "{name}");
                    }
                }
                (a, None) => assert!(a.as_ref().is_none_or(|f| f.kind.is_empty()), "{name}: {a:?}"),
                (a, b) => panic!("{name}: {a:?} {b:?}"),
            }
            if let Some(line) = &w.line {
                let l = o.line.clone().unwrap_or_default();
                assert_eq!((&l.kind, &l.head, &l.tail, l.head_size, l.tail_size), (&line.kind, &line.head, &line.tail, line.head_size, line.tail_size), "{name}");
            }
            let round = |o: &ObjX| o.geo.as_ref().map_or(0, |g| g.round);
            assert_eq!(round(&o), round(&w), "{name}");
        }
        let o = drawn(d, list.len() - 1).fx.obj.unwrap_or_default();
        assert_eq!(o.geo.as_ref().map(|g| g.kind.as_str()), Some("poly"), "{name}");
        assert!(o.geo.as_ref().is_some_and(|g| g.pts.len() >= 3), "{name}: {:?}", o.geo);
        let c = o.cast.unwrap_or_default();
        assert_eq!((c.kind, c.color.as_str(), c.dx, c.dy), (4, "#999999", 3.0, 4.0), "{name}");
    });
}

#[test]
fn a_text_boxs_text_keeps_its_looks() {
    let bold = Inline::Text(TextRun { text: "bold words".into(), marks: Marks { bold: true, color: "#c00000".into(), ..Default::default() } });
    let mut s = shape("rect", 200.0, 90.0, ObjX { pad: vec![4.0, 5.0, 6.0, 7.0], valign: "middle".into(), ..Default::default() });
    s.blocks = vec![Block::Paragraph(Paragraph { align: "center".into(), ..Paragraph::styled("p", vec![bold]) }), para(vec![Inline::Image(picture(20.0, 20.0, Default::default()))]), Block::para("p", "끝줄")];
    s.text = "bold words\n\n끝줄".into();
    each(&document(vec![para(vec![Inline::Shape(s)])]), &|name, d| {
        let s = drawn(d, 0);
        let o = s.fx.obj.clone().unwrap_or_default();
        assert_eq!((o.pad, o.valign.as_str()), (vec![4.0, 5.0, 6.0, 7.0], "middle"), "{name}");
        assert_eq!(s.blocks.len(), 3, "{name}: {:?}", s.blocks);
        let Block::Paragraph(p) = &s.blocks[0] else { panic!("{name}") };
        assert_eq!(p.align, "center", "{name}");
        assert!(matches!(&p.inlines[0], Inline::Text(t) if t.text == "bold words" && t.marks.bold && t.marks.color == "#c00000"), "{name}: {p:?}");
        assert_eq!(objects(&s.blocks).len(), 1, "{name}");
        assert!(matches!(&s.blocks[2], Block::Paragraph(p) if p.plain() == "끝줄"), "{name}");
    });
}

fn part(x: f32, y: f32, one: Inline) -> Inline {
    match one {
        Inline::Shape(s) => Inline::Shape(Shape { place: Place::new("front", "", x, y, 0.0), ..s }),
        Inline::Image(mut i) => {
            i.set_placement("front", "");
            (i.x, i.y) = (x, y);
            Inline::Image(i)
        }
        other => other,
    }
}

#[test]
fn groups_in_groups_come_back() {
    let inner = Shape { kind: "group".into(), width: 60.0, height: 40.0, parts: vec![part(0.0, 0.0, Inline::Shape(shape("ellipse", 30.0, 40.0, Default::default()))), part(40.0, 10.0, Inline::Image(picture(20.0, 20.0, Default::default())))], ..Default::default() };
    let mut words = shape("rect", 50.0, 30.0, Default::default());
    words.blocks = vec![Block::para("p", "in it")];
    words.text = "in it".into();
    let outer = Shape { kind: "group".into(), width: 150.0, height: 80.0, place: Place::new("front", "", 20.0, 10.0, 0.0), parts: vec![part(0.0, 0.0, Inline::Shape(words)), part(90.0, 40.0, Inline::Shape(inner))], ..Default::default() };
    each(&document(vec![para(vec![Inline::Shape(outer)])]), &|name, d| {
        let g = drawn(d, 0);
        assert_eq!((g.kind.as_str(), g.parts.len()), ("group", 2), "{name}");
        near(name, g.place.x.into(), 20.0, 0.2);
        near(name, g.width.into(), 150.0, 0.3);
        let Inline::Shape(words) = &g.parts[0] else { panic!("{name}") };
        assert_eq!(words.text, "in it", "{name}");
        let Inline::Shape(inner) = &g.parts[1] else { panic!("{name}") };
        assert_eq!((inner.kind.as_str(), inner.parts.len()), ("group", 2), "{name}");
        near(name, inner.place.x.into(), 90.0, 0.3);
        near(name, inner.place.y.into(), 40.0, 0.3);
        assert!(matches!(&inner.parts[1], Inline::Image(i) if (i.x - 40.0).abs() < 0.3 && (i.y - 10.0).abs() < 0.3), "{name}: {:?}", inner.parts[1]);
    });
}

#[test]
fn objects_grouped_by_name_become_one_group_object() {
    let one = |x: f32, y: f32| {
        let mut i = picture(40.0, 30.0, ImageX { group: "g1".into(), ..Default::default() });
        i.set_placement("front", "");
        (i.x, i.y) = (x, y);
        Inline::Image(i)
    };
    let mut line = shape("rect", 20.0, 20.0, Default::default());
    line.place = Place::new("front", "", 100.0, 5.0, 0.0);
    line.fx.group = "g1".into();
    let doc = document(vec![para(vec![one(50.0, 30.0), Inline::text("words"), one(10.0, 60.0), Inline::Shape(line)])]);
    for format in ["hwp", "hwpx"] {
        let g = drawn(&again(&doc, format), 0);
        assert_eq!((g.kind.as_str(), g.parts.len()), ("group", 3), "{format}");
        near(format, g.place.x.into(), 10.0, 0.2);
        near(format, g.place.y.into(), 5.0, 0.2);
        near(format, g.width.into(), 110.0, 0.2);
        near(format, g.height.into(), 85.0, 0.2);
        assert!(matches!(&g.parts[0], Inline::Image(i) if (i.x - 40.0).abs() < 0.2 && (i.y - 25.0).abs() < 0.2), "{format}: {:?}", g.parts[0]);
    }
}

#[test]
fn captions_keep_their_side() {
    let mut blocks = Vec::new();
    for side in ["top", "", "left", "right"] {
        let cap = CapX { side: side.into(), width: if matches!(side, "left" | "right") { 80.0 } else { 0.0 }, gap: 6.0, ..Default::default() };
        let p = picture(100.0, 60.0, with(ObjX { cap: Some(cap), ..Default::default() }));
        let words = caption(&format!("caption {side}"));
        if side == "top" {
            blocks.push(words.clone());
        }
        blocks.push(para(vec![Inline::Image(p)]));
        if side != "top" {
            blocks.push(words);
        }
        blocks.push(Block::para("p", "between"));
    }
    // (Twice: what was read is written as it was read.)
    let doc = document(blocks);
    for format in ["hwp", "hwpx", "docx", "odt"] {
        let once = again(&doc, format);
        for (name, d) in [("once", once.clone()), ("twice", again(&edited(&once), format))] {
            let name = format!("{format} {name}");
            let mut sides = Vec::new();
            for one in objects(&d.blocks) {
                let fx = match &one {
                    Inline::Image(i) => i.fx.clone(),
                    Inline::Shape(s) => s.fx.clone(),
                    _ => continue,
                };
                let cap = fx.obj.and_then(|o| o.cap).unwrap_or_else(|| panic!("{name}: no caption: {one:?}"));
                near(&name, cap.gap, 6.0, 0.2);
                sides.push(cap.side);
            }
            assert_eq!(sides, ["top", "", "left", "right"], "{name}");
            let mut words = 0;
            let html = docscore::to_html(&d);
            for side in ["top", "", "left", "right"] {
                words += usize::from(html.contains(&format!("caption {side}")));
            }
            assert_eq!(words, 4, "{name}: {html}");
        }
    }
}

#[test]
fn equations_fields_and_embedded_objects_come_back() {
    let eq = EqX { script: "x over y".into(), size: 14.0, color: "#0000ff".into(), ..Default::default() };
    let place = Place { fx: Some(Box::new(with(ObjX { eq: Some(eq), ..Default::default() }))), ..Default::default() };
    let field = |kind: &str| {
        let form = FormX { kind: kind.into(), name: format!("{kind}1"), label: "Say".into(), text: "two".into(), on: kind == "check", items: if kind == "combo" { vec!["one".into(), "two".into()] } else { Vec::new() }, ..Default::default() };
        Inline::Shape(Shape { kind: "rect".into(), width: 80.0, height: 20.0, fx: with(ObjX { form: Some(form), ..Default::default() }), ..Default::default() })
    };
    let kinds = ["button", "check", "radio", "combo", "edit"];
    let mut blocks = vec![para(vec![Inline::text("say "), Inline::Equation { tex: "\\frac{x}{y}".into(), place }])];
    blocks.extend(kinds.iter().map(|k| para(vec![field(k)])));
    each(&document(blocks), &|name, d| {
        let list = objects(&d.blocks);
        let Inline::Equation { tex, place } = &list[0] else { panic!("{name}: {:?}", list[0]) };
        assert!(tex.contains("\\frac"), "{name}: {tex}");
        let eq = place.fx.as_ref().and_then(|f| f.obj.as_ref()).and_then(|o| o.eq.clone()).unwrap_or_else(|| panic!("{name}"));
        assert_eq!((eq.script.trim(), eq.size, eq.color.as_str()), ("x over y", 14.0, "#0000ff"), "{name}");
        for (n, kind) in kinds.iter().enumerate() {
            let f = drawn(d, n + 1).fx.obj.and_then(|o| o.form).unwrap_or_else(|| panic!("{name} {kind}"));
            assert_eq!((f.kind.as_str(), f.name.as_str(), f.on), (*kind, format!("{kind}1").as_str(), *kind == "check"), "{name}");
            if *kind == "combo" {
                assert_eq!((f.items.join(","), f.text.as_str()), ("one,two".to_string(), "two"), "{name}");
            }
        }
    });
}

#[test]
fn linked_and_missing_pictures_stay_so() {
    let link = picture(50.0, 40.0, with(ObjX { link: "C:\\pictures\\far.png".into(), ..Default::default() }));
    let lost = picture(50.0, 40.0, with(ObjX { missing: true, ..Default::default() }));
    let doc = document(vec![para(vec![Inline::Image(link)]), para(vec![Inline::Image(lost)])]);
    for format in ["hwp", "hwpx"] {
        let i = image(&again(&doc, format), 0);
        let o = i.fx.obj.unwrap_or_default();
        assert!(!o.missing && o.link.ends_with("far.png"), "{format}: {} {}", o.missing, o.link);
        assert!(i.src.starts_with("data:image/svg+xml"), "{format}");
        assert!(image(&again(&doc, format), 1).fx.obj.is_some_and(|o| o.missing && o.link.is_empty()), "{format}");
        near(format, i.width.into(), 50.0, 0.2);
    }
}

#[test]
fn objects_in_cells_and_headers_come_back() {
    let one = || Inline::Image(picture(30.0, 20.0, Default::default()));
    let table = Table { rows: vec![Row { cells: vec![Cell { blocks: vec![para(vec![one(), Inline::Shape(shape("ellipse", 20.0, 20.0, Default::default()))])], ..Default::default() }], ..Default::default() }], ..Default::default() };
    let mut doc = document(vec![Block::Table(table)]);
    doc.header = vec![para(vec![one()])];
    for format in ["hwp", "hwpx"] {
        let d = again(&doc, format);
        assert_eq!(objects(&d.blocks).len(), 2, "{format}");
        assert_eq!(objects(&d.header).len(), 1, "{format}");
    }
}

#[test]
fn a_word_document_has_the_group_and_gives_the_objects_back() {
    let one = |x: f32, y: f32| {
        let mut i = picture(40.0, 30.0, ImageX { group: "g1".into(), ..Default::default() });
        i.set_placement("front", "");
        (i.x, i.y) = (x, y);
        Inline::Image(i)
    };
    let doc = document(vec![para(vec![one(50.0, 30.0), Inline::text("words"), one(10.0, 60.0)])]);
    let bytes = export(&doc, "docx").unwrap();
    let mut zip = docscore::util::ZipIn::open(&bytes).unwrap();
    assert!(zip.text("word/document.xml").unwrap().contains("<wpg:wgp>"));
    let d = again(&doc, "docx");
    for (n, (x, y)) in [(50.0, 30.0), (10.0, 60.0)].into_iter().enumerate() {
        let i = image(&d, n);
        assert_eq!((i.fx.group.as_str(), i.x, i.y, i.placement().0), ("g1", x, y, "front"));
    }
}

/// A shape another program wrote: its own outline, changing colour, arrow and words with a picture in them.
#[test]
fn a_shape_of_another_program_is_read_whole() {
    let mut s = shape("rect", 100.0, 60.0, ObjX { geo: Some(GeoX { kind: "poly".into(), size: vec![100.0, 60.0], d: "M 0 0 L 100 0 L 50 60 Z".into(), ..Default::default() }), fill: Some(FillX { kind: "linear".into(), angle: 180.0, cy: 0.0, cx: 50.0, colors: vec!["#ff0000".into(), "#00ff00".into()], ..Default::default() }), ..Default::default() });
    s.blocks = vec![para(vec![Inline::text("see "), Inline::Image(picture(10.0, 10.0, Default::default()))])];
    let bytes = export(&document(vec![para(vec![Inline::Shape(s)])]), "docx").unwrap();
    // (Without what is ours in it.)
    let mut zip = docscore::util::ZipIn::open(&bytes).unwrap();
    let mut out = docscore::util::ZipOut::new();
    for name in zip.names() {
        let data = zip.bytes(&name).unwrap();
        let data = if name == "word/document.xml" { String::from_utf8(data).unwrap().replace("omd:object", "omd:other").into_bytes() } else { data };
        out.add(&name, &data, false).unwrap();
    }
    let d = import("a.docx", &out.finish().unwrap()).unwrap();
    let s = drawn(&d, 0);
    let o = s.fx.obj.clone().unwrap_or_default();
    let g = o.geo.unwrap();
    assert!(g.kind == "poly" && g.d.ends_with('Z') && g.d.matches('L').count() == 2, "{g:?}");
    let f = o.fill.unwrap();
    assert_eq!((f.kind.as_str(), f.colors.join(" "), f.angle), ("linear", "#ff0000 #00ff00".to_string(), 180.0));
    assert_eq!(objects(&s.blocks).len(), 1);
    assert!(s.text.contains("see"));
}

/// What our own writer keeps beside the objects is taken out: as after another program saved the file.
fn as_others_read_it(rtf: &str) -> String {
    let mut out = String::new();
    let mut rest = rtf;
    while let Some(at) = rest.find("{\\*\\omdobj ") {
        out.push_str(&rest[..at]);
        let (mut deep, mut end, mut skip) = (0, at, false);
        for (i, c) in rest[at..].char_indices() {
            match c {
                _ if skip => skip = false,
                '\\' => skip = true,
                '{' => deep += 1,
                '}' => deep -= 1,
                _ => {}
            }
            if deep == 0 {
                end = at + i + 1;
                break;
            }
        }
        rest = &rest[end..];
    }
    out.push_str(rest);
    out.replace("\\omdold ", "")
}

#[test]
fn other_programs_see_the_objects_of_a_text_file() {
    let fx = ImageX { crop: vec![10.0, 5.0, 20.0, 15.0], rotate: 30.0, flip_h: true, brightness: 20.0, contrast: -10.0, tone: "gray".into(), border: "2pt dashed #ff0000".into(), shadow: "#808080".into(), shadow_dist: 4.0, ..Default::default() };
    let mut far = picture(60.0, 40.0, ImageX { rel_h: "page".into(), rel_v: "margin".into(), rel_x: 100.0, align_v: "bottom".into(), ..Default::default() });
    far.set_placement("behind", "");
    let mut beside = picture(60.0, 40.0, with(ObjX { contour: "tight".into(), side: "left".into(), margins: vec![1.0, 2.0, 3.0, 4.0], at: vec![12.0, 6.0], ..Default::default() }));
    beside.set_placement("square", "left");
    let geo = GeoX { kind: "curve".into(), size: vec![80.0, 40.0], d: "M 0 40 C 10 0 70 0 80 40 L 40 20 Z".into(), ..Default::default() };
    let fill = FillX { kind: "linear".into(), angle: 90.0, cx: 0.0, cy: 50.0, colors: vec!["#ff0000".into(), "#00ff00".into(), "#0000ff".into()], stops: vec![0.0, 40.0, 100.0], ..Default::default() };
    let line = LineX { kind: "dash".into(), head: "circle".into(), tail: "arrow".into(), head_size: 4, tail_size: 8, ..Default::default() };
    let mut free = shape("curve", 80.0, 40.0, ObjX { geo: Some(geo.clone()), fill: Some(fill.clone()), line: Some(line.clone()), ..Default::default() });
    free.place = Place::new("front", "", 30.0, 15.0, 0.0);
    let mut text = shape("textbox", 120.0, 50.0, ObjX { pad: vec![1.0, 2.0, 3.0, 4.0], valign: "bottom".into(), ..Default::default() });
    text.blocks = vec![Block::para("p", "Said in a box")];
    text.place = Place::new("topBottom", "center", 0.0, 0.0, 5.0);
    let mut inner = picture(20.0, 10.0, ImageX { rotate: 90.0, ..Default::default() });
    inner.set_placement("front", "");
    (inner.x, inner.y) = (40.0, 25.0);
    let mut group = Shape { kind: "group".into(), width: 100.0, height: 60.0, parts: vec![Inline::Image(inner), Inline::Shape(Shape { place: Place::new("front", "", 5.0, 6.0, 0.0), ..shape("ellipse", 30.0, 20.0, ObjX::default()) })], ..Default::default() };
    group.place = Place::new("front", "", 10.0, 20.0, 0.0);
    let doc = document(vec![
        para(vec![Inline::text("one "), Inline::Image(picture(120.0, 80.0, fx))]),
        para(vec![Inline::Image(far), Inline::Image(beside), Inline::text("two")]),
        para(vec![Inline::Shape(free), Inline::Shape(text)]),
        para(vec![Inline::Shape(group)]),
    ]);
    let rtf = String::from_utf8(docscore::export_words(&doc, "rtf").unwrap()).unwrap();
    let plain = as_others_read_it(&rtf);
    assert!(!plain.contains("omd"), "taken out");
    let d = import("a.rtf", plain.as_bytes()).unwrap();
    check_others(&d, &fill, &line);
    // The same from the binary format, without the stream only ours read.
    let mut file = cfb::CompoundFile::open(std::io::Cursor::new(docscore::export_words(&doc, "doc").unwrap())).unwrap();
    file.remove_stream(docscore::export::doc::OWN).unwrap();
    file.flush().unwrap();
    let d = import("a.doc", &file.into_inner().into_inner()).unwrap();
    check_others(&d, &fill, &line);
}

fn check_others(d: &Document, fill: &FillX, line: &LineX) {
    let i = image(d, 0);
    near("width", i.width.into(), 120.0, 0.2);
    near("height", i.height.into(), 80.0, 0.2);
    for (a, b) in i.fx.crop.iter().zip([10.0, 5.0, 20.0, 15.0]) {
        near("crop", f64::from(*a), b, 0.2);
    }
    near("turn", i.fx.rotate.into(), 30.0, 0.1);
    near("brightness", i.fx.brightness.into(), 20.0, 0.1);
    near("contrast", i.fx.contrast.into(), -10.0, 0.1);
    assert_eq!((i.fx.flip_h, i.fx.tone.as_str(), i.fx.border.as_str(), i.fx.shadow.as_str(), i.fx.shadow_dist), (true, "gray", "2pt dashed #ff0000", "#808080", 4.0));
    let far = image(d, 1);
    assert_eq!((far.placement().0, far.fx.rel_h.as_str(), far.fx.rel_v.as_str(), far.fx.rel_x, far.fx.align_v.as_str()), ("behind", "page", "margin", 100.0, "bottom"));
    let beside = image(d, 2);
    let obj = beside.fx.obj.as_deref().unwrap();
    assert_eq!((beside.placement().0, obj.contour.as_str(), obj.side.as_str(), &obj.margins, &obj.at), ("square", "tight", "left", &vec![1.0, 2.0, 3.0, 4.0], &vec![12.0, 6.0]));
    let free = drawn(d, 3);
    let obj = free.fx.obj.as_deref().unwrap();
    assert_eq!(obj.geo.as_ref().unwrap().d, "M 0 40 C 10 0 70 0 80 40 L 40 20 Z");
    let f = obj.fill.as_ref().unwrap();
    assert_eq!((f.kind.as_str(), f.angle, &f.colors), ("linear", fill.angle, &fill.colors));
    assert_eq!(obj.line.as_ref().unwrap(), line);
    assert_eq!((free.place.wrap.as_str(), free.place.x, free.place.y, free.stroke.as_str(), free.stroke_width), ("front", 30.0, 15.0, "#113355", 1.5));
    let text = drawn(d, 4);
    let obj = text.fx.obj.as_deref().unwrap();
    assert_eq!((text.kind.as_str(), text.text.trim(), text.place.wrap.as_str(), text.place.align.as_str()), ("textbox", "Said in a box", "topBottom", "center"));
    assert_eq!((&obj.pad, obj.valign.as_str(), text.fill.as_str()), (&vec![1.0, 2.0, 3.0, 4.0], "bottom", "#ffeecc"));
    let group = drawn(d, 5);
    assert_eq!((group.kind.as_str(), group.width, group.height, group.place.x, group.place.y, group.parts.len()), ("group", 100.0, 60.0, 10.0, 20.0, 2));
    let Inline::Image(i) = &group.parts[0] else { panic!("a picture in the group") };
    assert_eq!((i.width, i.height, i.x, i.y, i.fx.rotate), (20.0, 10.0, 40.0, 25.0, 90.0));
    let Inline::Shape(s) = &group.parts[1] else { panic!("a shape in the group") };
    assert_eq!((s.kind.as_str(), s.width, s.place.x, s.place.y), ("ellipse", 30.0, 5.0, 6.0));
}

#[test]
fn a_picture_lies_behind_the_pages() {
    let mut doc = document(vec![Block::para("p", "text")]);
    doc.look.page_color = "#ffeedd".into();
    doc.look.x.picture = PNG.into();
    (doc.look.x.picture_fit, doc.look.x.picture_strength) = ("tile".into(), 30);
    for format in ["hwp", "hwpx"] {
        let look = again(&doc, format).look;
        assert_eq!((look.page_color.as_str(), look.x.picture.as_str(), look.x.picture_fit.as_str(), look.x.picture_strength), ("#ffeedd", PNG, "tile", 30), "{format}");
    }
    doc.look.x = Default::default();
    doc.look.x.page_color2 = "#112233".into();
    for format in ["hwp", "hwpx"] {
        let look = again(&doc, format).look;
        assert_eq!((look.page_color.as_str(), look.x.page_color2.as_str()), ("#ffeedd", "#112233"), "{format}");
    }
}

#[test]
fn objects_stand_in_notes() {
    let mut doc = document(vec![para(vec![Inline::text("text"), Inline::Note { id: "n1".into(), endnote: false }])]);
    doc.footnotes = vec![Note { id: "n1".into(), blocks: vec![para(vec![Inline::text("a "), Inline::Image(picture(20.0, 10.0, ImageX { rotate: 45.0, ..Default::default() }))]), para(vec![Inline::Equation { tex: "x^{2}".into(), place: Default::default() }])] }];
    for format in ["hwp", "hwpx", "odocx", "docx", "odt", "rtf", "doc"] {
        let d = again(&doc, format);
        assert_eq!(d.footnotes.len(), 1, "{format}");
        let list = objects(&d.footnotes[0].blocks);
        assert!(matches!(&list[..], [Inline::Image(i), Inline::Equation { .. }] if (i.width, i.fx.rotate) == (20.0, 45.0)), "{format}: {list:?}");
    }
}

#[test]
fn objects_stand_in_tables_in_tables() {
    let one = |blocks: Vec<Block>| Table { rows: vec![Row { cells: vec![Cell { blocks, ..Default::default() }, Cell { blocks: vec![para(vec![Inline::text("beside")])], ..Default::default() }], ..Default::default() }], widths: vec![150.0, 80.0], borders: "grid".into(), ..Default::default() };
    let img = || para(vec![Inline::Image(picture(20.0, 10.0, ImageX { rotate: 45.0, ..Default::default() }))]);
    let deepest = one(vec![img()]);
    let inner = one(vec![para(vec![Inline::text("over")]), Block::Table(deepest), para(vec![Inline::text("under")])]);
    let outer = one(vec![img(), Block::Table(inner), img()]);
    let mut doc = document(vec![Block::Table(outer.clone()), para(vec![Inline::text("after")])]);
    doc.header = vec![Block::Table(outer)];
    for format in ["hwp", "hwpx", "odocx", "docx", "odt", "rtf", "doc"] {
        let d = again(&doc, format);
        for list in [&d.blocks, &d.header] {
            assert_eq!(objects(list).len(), 3, "{format}");
            let Some(Block::Table(t)) = list.first() else { panic!("{format}: no table") };
            assert_eq!((t.rows.len(), t.rows[0].cells.len()), (1, 2), "{format}");
            let Some(Block::Table(inner)) = t.rows[0].cells[0].blocks.iter().find(|b| matches!(b, Block::Table(_))) else { panic!("{format}: no table in the cell") };
            assert_eq!((inner.rows.len(), inner.rows[0].cells.len()), (1, 2), "{format}");
            assert!(inner.rows[0].cells[0].blocks.iter().any(|b| matches!(b, Block::Table(_))), "{format}: no table in that one");
        }
        assert_eq!(d.blocks.len(), 2, "{format}");
    }
}

#[test]
fn a_captioned_group_keeps_its_words() {
    let group = Shape { kind: "group".into(), width: 100.0, height: 60.0, parts: vec![part(0.0, 0.0, Inline::Shape(shape("ellipse", 30.0, 40.0, Default::default()))), part(40.0, 10.0, Inline::Image(picture(20.0, 20.0, Default::default())))], ..Default::default() };
    let group = Shape { fx: with(ObjX { cap: Some(CapX { gap: 6.0, ..Default::default() }), ..Default::default() }), ..group };
    let doc = document(vec![para(vec![Inline::Shape(group)]), caption("under the group"), Block::para("p", "after")]);
    for format in ["hwp", "hwpx", "odocx", "docx", "odt", "rtf", "doc"] {
        let d = again(&doc, format);
        let html = docscore::to_html(&d);
        assert!(html.contains("under the group") && html.contains("after"), "{format}: {html}");
        assert!(objects(&d.blocks).iter().any(|o| matches!(o, Inline::Shape(s) if s.parts.len() == 2)), "{format}: {html}");
    }
}

#[test]
fn an_object_above_its_paragraph_and_a_whole_picture_fill_stay() {
    let mut list = Vec::new();
    for wrap in ["square", "topBottom"] {
        let mut i = picture(40.0, 30.0, with(ObjX { at: vec![12.0, -50.0], ..Default::default() }));
        i.set_placement(wrap, "left");
        list.push(para(vec![Inline::Image(i), Inline::text("under it")]));
    }
    let fill = FillX { kind: "picture".into(), src: PNG.into(), mode: "zoom".into(), ..Default::default() };
    list.push(para(vec![Inline::Shape(shape("rect", 60.0, 40.0, ObjX { fill: Some(fill), ..Default::default() }))]));
    let doc = document(list);
    for format in ["hwp", "hwpx", "odocx", "docx", "odt", "rtf", "doc"] {
        let d = again(&doc, format);
        for n in 0..2 {
            let at = image(&d, n).fx.obj.map(|o| o.at).unwrap_or_default();
            assert!(at.len() == 2 && (at[0] - 12.0).abs() < 0.2 && (at[1] + 50.0).abs() < 0.2, "{format}: {at:?}");
        }
        let fill = drawn(&d, 2).fx.obj.and_then(|o| o.fill).unwrap_or_default();
        assert!(fill.mode == "zoom" && fill.src.starts_with("data:image/"), "{format}: {}", fill.mode);
    }
}
