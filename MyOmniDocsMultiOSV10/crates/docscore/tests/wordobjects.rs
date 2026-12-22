//! Comments, tables and pictures of the word processor through the file formats.

use docscore::model::*;

fn reply(author: &str, text: &str) -> Comment {
    Comment { author: author.into(), text: text.into(), date: "2026-05-04T10:00:00".into(), ..Default::default() }
}

fn commented() -> Document {
    let marks = |id: &str| Marks { comment: id.into(), ..Default::default() };
    let run = |text: &str, id: &str| Inline::Text(TextRun { text: text.into(), marks: marks(id) });
    let para = |inlines: Vec<Inline>| {
        let mut b = Block::para("p", "");
        if let Block::Paragraph(p) = &mut b {
            p.inlines = inlines;
        }
        b
    };
    Document {
        blocks: vec![
            para(vec![run("Start ", ""), run("first part", "c1")]),
            para(vec![run("goes on", "c1"), run(" and ", ""), run("word", "c2"), run(".", "")]),
        ],
        comments: vec![
            Comment { id: "c1".into(), author: "Kim".into(), date: "2026-05-04T09:00:00".into(), text: "Check\nboth".into(), done: true, replies: vec![reply("Lee", "Done"), reply("Kim", "Thanks")], ..Default::default() },
            Comment { id: "c2".into(), author: "Lee".into(), date: "2026-05-04T09:30:00".into(), text: "apart".into(), sign: "space".into(), ..Default::default() },
        ],
        ..Document::new()
    }
}

/// The text under each comment.
fn covered(doc: &Document, id: &str) -> String {
    doc.blocks
        .iter()
        .filter_map(|b| if let Block::Paragraph(p) = b { Some(p) } else { None })
        .flat_map(|p| &p.inlines)
        .filter_map(|i| if let Inline::Text(r) = i { (r.marks.comment == id).then_some(r.text.as_str()) } else { None })
        .collect::<Vec<_>>()
        .join("|")
}

#[test]
fn comment_threads_round_trip() {
    let doc = commented();
    for format in ["docx", "odt", "rtf", "doc"] {
        let bytes = docscore::export(&doc, format).unwrap();
        let back = docscore::import(&format!("a.{format}"), &bytes).unwrap();
        assert_eq!(back.comments.len(), 2, "{format}: {:?}", back.comments);
        let (a, b) = (&back.comments[0], &back.comments[1]);
        assert_eq!(a.text, "Check\nboth", "{format}");
        assert_eq!(a.replies.iter().map(|r| (r.author.as_str(), r.text.as_str())).collect::<Vec<_>>(), [("Lee", "Done"), ("Kim", "Thanks")], "{format}");
        assert_eq!((b.sign.as_str(), b.text.as_str()), ("space", "apart"), "{format}");
        assert_eq!(covered(&back, &a.id), "first part|goes on", "{format}");
        assert_eq!(covered(&back, &b.id), "word", "{format}");
        if matches!(format, "docx" | "odt") {
            assert!(a.done && !b.done, "{format}");
            assert!(a.replies[0].date.starts_with("2026-05-04T10:00:00"), "{format}");
        }
    }
}

/// The parts of a .docx are the ones the format has for threads.
#[test]
fn docx_threads_are_native() {
    let bytes = docscore::export(&commented(), "docx").unwrap();
    let mut zip = docscore::util::ZipIn::open(&bytes).unwrap();
    let ex = zip.text("word/commentsExtended.xml").unwrap();
    assert_eq!(ex.matches("<w15:commentEx ").count(), 4);
    assert_eq!(ex.matches("paraIdParent").count(), 2);
    assert_eq!(ex.matches("w15:done=\"1\"").count(), 3);
    let body = zip.text("word/document.xml").unwrap();
    for n in 0..4 {
        for tag in ["commentRangeStart", "commentRangeEnd", "commentReference"] {
            assert_eq!(body.matches(&format!("<w:{tag} w:id=\"{n}\"/>")).count(), 1, "{tag} {n}");
        }
    }
    assert!(zip.text("[Content_Types].xml").unwrap().contains("commentsExtended+xml"));
}

fn first_table(doc: &Document) -> &Table {
    doc.blocks.iter().find_map(|b| if let Block::Table(t) = b { Some(t) } else { None }).expect("a table")
}

fn first_image(doc: &Document) -> &Image {
    doc.blocks
        .iter()
        .find_map(|b| match b {
            Block::Paragraph(p) => p.inlines.iter().find_map(|i| if let Inline::Image(i) = i { Some(i) } else { None }),
            _ => None,
        })
        .expect("a picture")
}

fn through(doc: &Document, format: &str) -> Document {
    docscore::import(&format!("a.{format}"), &docscore::export(doc, format).unwrap()).unwrap()
}

fn cell(blocks: Vec<Block>) -> Cell {
    Cell { blocks, ..Default::default() }
}

fn formula(shown: &str, format: &str, formula: &str) -> Block {
    let mut b = Block::para("p", "");
    if let Block::Paragraph(p) = &mut b {
        p.inlines = vec![Inline::Field { field: format!("calc:{shown}|{format}|{formula}") }];
    }
    b
}

#[test]
fn cell_patterns_diagonals_and_borders_round_trip() {
    let mut a = cell(vec![Block::para("p", "a")]);
    a.shading = "#ffffcc".into();
    a.borders = vec!["1.5pt dashed #c00000".into(), String::new(), String::new(), String::new()];
    a.x.pattern = "up".into();
    a.x.pattern_color = "#2f6fb7".into();
    a.x.diagonal_down = "1pt solid #008000".into();
    let doc = Document { blocks: vec![Block::Table(Table { rows: vec![Row { cells: vec![a, cell(vec![Block::para("p", "b")])], ..Default::default() }], borders: "grid".into(), ..Default::default() })], ..Document::new() };
    for format in ["docx", "odt", "hwpx", "hwp"] {
        let back = through(&doc, format);
        let c = &first_table(&back).rows[0].cells[0];
        assert!(c.x.diagonal_down.contains("#008000") && c.x.diagonal_up.is_empty(), "{format}: {:?}", c.x);
        assert!(c.borders.first().is_some_and(|b| b.contains("dashed #c00000")), "{format}: {:?}", c.borders);
        if format != "odt" {
            assert_eq!((c.x.pattern.as_str(), c.x.pattern_color.as_str(), c.shading.as_str()), ("up", "#2f6fb7", "#ffffcc"), "{format}");
        }
    }
}

#[test]
fn table_styles_and_captions_round_trip() {
    let rows = |n: usize| (0..n).map(|r| Row { cells: (0..3).map(|c| cell(vec![Block::para("p", &format!("{r}{c}"))])).collect(), ..Default::default() }).collect::<Vec<_>>();
    let mut t = Table { rows: rows(4), borders: "grid".into(), style: "band-green".into(), header_rows: 1, caption: "Sales".into(), ..Default::default() };
    t.x.look = "hbt".into();
    t.x.caption_side = "bottom".into();
    let doc = Document { blocks: vec![Block::para("p", "x"), Block::Table(t), Block::para("p", "y")], ..Document::new() };
    for format in ["docx", "odt"] {
        let back = through(&doc, format);
        let t = first_table(&back);
        assert_eq!((t.style.as_str(), t.caption.as_str(), t.x.caption_side.as_str()), ("band-green", "Sales", "bottom"), "{format}");
        let mut look: Vec<char> = t.x.look.chars().collect();
        look.sort_unstable();
        assert_eq!(look.iter().collect::<String>(), "bht", "{format}");
        assert!(t.rows[0].cells[0].shading.is_empty(), "{format}: the style colours the cell, not the cell itself");
    }
    for format in ["hwpx", "hwp", "rtf", "doc"] {
        let back = docscore::import(&format!("a.{format}"), &docscore::export_words(&doc, format).unwrap()).unwrap();
        let t = first_table(&back);
        assert_eq!(t.rows[0].cells[0].shading, "#4c8c34", "{format}: the look is in the cells");
        assert_eq!(t.caption, "Sales", "{format}");
    }
}

#[test]
fn cell_formulas_round_trip() {
    let text = |s: &str| cell(vec![Block::para("p", s)]);
    let rows = vec![
        Row { cells: vec![text("3"), text("1200")], ..Default::default() },
        Row { cells: vec![text("2"), text("8500")], ..Default::default() },
        Row { cells: vec![text("Total"), cell(vec![formula("9,700", "#,##0", "=SUM(ABOVE)")])], ..Default::default() },
    ];
    let doc = Document { blocks: vec![Block::Table(Table { rows, borders: "grid".into(), ..Default::default() })], ..Document::new() };
    for format in ["docx", "odt", "hwpx", "hwp", "rtf"] {
        let back = through(&doc, format);
        let c = &first_table(&back).rows[2].cells[1];
        let field = c.blocks.iter().find_map(|b| if let Block::Paragraph(p) = b { p.inlines.iter().find_map(|i| if let Inline::Field { field } = i { Some(field.clone()) } else { None }) } else { None });
        let field = field.unwrap_or_else(|| panic!("{format}: {:?}", c.blocks));
        assert!(field.starts_with("calc:9,700") && (field.contains("SUM(ABOVE)") || field.contains("B1:B2")), "{format}: {field}");
    }
}

const DOT: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

#[test]
fn picture_looks_round_trip() {
    let mut image = Image { src: DOT.into(), width: 120.0, height: 80.0, alt: "A dot".into(), wrap: "square".into(), align: "left".into(), dist: 9.0, ..Default::default() };
    image.fx = docscore::objx::ImageX {
        crop: vec![10.0, 5.0, 20.0, 0.0],
        rotate: 30.0,
        flip_h: true,
        brightness: 20.0,
        contrast: -10.0,
        saturation: 40.0,
        transparency: 25.0,
        border: "2pt solid #c00000".into(),
        shadow: "#808080".into(),
        shadow_dist: 4.0,
        glow: "#ffcc00".into(),
        glow_size: 6.0,
        reflection: 40.0,
        form: "round".into(),
        radius: 12.0,
        ..Default::default()
    };
    let mut b = Block::para("p", "text");
    if let Block::Paragraph(p) = &mut b {
        p.inlines.insert(0, Inline::Image(image.clone()));
    }
    let doc = Document { blocks: vec![b], ..Document::new() };
    for format in ["docx", "odt"] {
        let back = through(&doc, format);
        let i = first_image(&back);
        assert_eq!(i.alt, "A dot", "{format}");
        assert_eq!((i.wrap.as_str(), i.align.as_str()), ("square", "left"), "{format}");
        let (a, b) = (&i.fx, &image.fx);
        let near = |x: f32, y: f32, what: &str| assert!((x - y).abs() < 1.5, "{format} {what}: {x} ≠ {y}");
        assert_eq!(a.crop.len(), 4, "{format}");
        for (x, y) in a.crop.iter().zip(&b.crop) {
            near(*x, *y, "crop");
        }
        near(i.width, 120.0, "width");
        near(i.height, 80.0, "height");
        near(a.rotate, b.rotate, "rotate");
        near(a.brightness, b.brightness, "brightness");
        near(a.contrast, b.contrast, "contrast");
        near(a.transparency, b.transparency, "transparency");
        near(a.saturation, b.saturation, "saturation");
        near(a.glow_size, b.glow_size, "glow");
        near(a.reflection, b.reflection, "reflection");
        near(a.radius, b.radius, "radius");
        assert!(a.flip_h && !a.flip_v, "{format}");
        assert!(a.border.contains("#c00000") && a.glow == b.glow && !a.shadow.is_empty(), "{format}: {a:?}");
    }
}

/// A picture cut to a shape: a preset of its own in `.docx` (read back without what is kept beside),
/// the same mask in the HTML as the editor draws; effects and a removed background ride along.
#[test]
fn picture_cut_to_a_shape_round_trips() {
    for (form, prst) in [("star", "star5"), ("heart", "heart"), ("hexagon", "hexagon"), ("chevron", "chevron"), ("cloud", "cloud")] {
        let image = Image { src: DOT.into(), width: 60.0, height: 40.0, fx: docscore::objx::ImageX { form: form.into(), ..Default::default() }, ..Default::default() };
        let doc = Document { blocks: vec![Block::Paragraph(Paragraph { inlines: vec![Inline::Image(image)], ..Default::default() })], ..Document::new() };
        let words = docscore::export_words(&doc, "docx").unwrap();
        let back = docscore::import("a.docx", &words).unwrap();
        assert_eq!(first_image(&back).fx.form, form, "docx without what is kept: {form}");
        assert_eq!(docscore::objx::form_preset(form), Some(prst));
        let html = docscore::to_html(&doc);
        assert!(html.contains("mask-image:url('data:image/svg+xml,%3Csvg"), "{form}: {html}");
        // (HWPX has no word for it: the picture goes as it is, uncut.)
        for format in ["odt", "odocx", "rtf", "doc"] {
            let back = docscore::import(&format!("a.{format}"), &docscore::export(&doc, format).unwrap()).unwrap();
            assert_eq!(first_image(&back).fx.form, form, "{format}");
        }
    }
    let mut fx = docscore::objx::ImageX { effect: "watercolor".into(), effect_amount: 70.0, original: DOT.into(), ..Default::default() };
    fx.cutout = serde_json::json!({ "near": 20.0, "soft": 0.5, "holes": false, "marks": [] });
    let image = Image { src: DOT.into(), width: 60.0, height: 40.0, fx: fx.clone(), ..Default::default() };
    let doc = Document { blocks: vec![Block::Paragraph(Paragraph { inlines: vec![Inline::Image(image)], ..Default::default() })], ..Document::new() };
    for format in ["docx", "odt", "odocx", "rtf", "doc"] {
        let back = docscore::import(&format!("a.{format}"), &docscore::export(&doc, format).unwrap()).unwrap();
        let a = &first_image(&back).fx;
        assert_eq!((a.effect.as_str(), a.effect_amount, &a.cutout), ("watercolor", 70.0, &fx.cutout), "{format}");
    }
}
