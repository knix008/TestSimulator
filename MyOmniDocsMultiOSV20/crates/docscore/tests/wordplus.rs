//! Notes over words, overlapped letters, text effects, fields to fill in, decorative text, ink,
//! drawn table borders, vertical writing and manuscript paper in the files that keep them.

use docscore::model::*;

fn run(text: &str, marks: Marks) -> Inline {
    Inline::Text(TextRun { text: text.into(), marks })
}

fn para(inlines: Vec<Inline>) -> Block {
    Block::Paragraph(Paragraph { style: "p".into(), inlines, ..Default::default() })
}

fn control(id: &str, kind: &str) -> Control {
    Control { id: id.into(), kind: kind.into(), title: format!("title {id}"), ..Default::default() }
}

fn field(c: Control, text: &str) -> Inline {
    run(text, Marks { control: Some(Box::new(c)), ..Default::default() })
}

fn controls() -> Vec<Control> {
    vec![
        Control { prompt: "이름 입력".into(), empty: true, ..control("c1", "text") },
        Control { tag: "dept".into(), items: vec!["개발".into(), "영업".into()], ..control("c2", "dropdown") },
        Control { format: "yyyy-MM-dd".into(), ..control("c3", "date") },
        Control { checked: true, ..control("c4", "checkbox") },
        Control { lock_edit: true, lock_delete: true, ..control("c5", "text") },
    ]
}

fn sample() -> Document {
    let mut doc = Document::new();
    let c = controls();
    let marks = Marks::default;
    let mut table = Table::default();
    for r in 0..2 {
        let mut row = Row::default();
        for k in 0..2 {
            let mut cell = Cell { blocks: vec![Block::para("p", &format!("r{r}c{k}"))], ..Default::default() };
            if r == 0 && k == 0 {
                cell.borders = vec!["none".into(), String::new(), "2pt double #ff0000".into(), "none".into()];
            }
            row.cells.push(cell);
        }
        table.rows.push(row);
    }
    doc.blocks = vec![
        para(vec![
            run("before ", marks()),
            run("漢字", Marks { ruby: "한자".into(), ..marks() }),
            run(" mid ", marks()),
            run("base", Marks { ruby: "note".into(), ruby_under: true, ..marks() }),
            run(" after", marks()),
        ]),
        para(vec![
            run("a ", marks()),
            run("가", Marks { enclose: "circle".into(), ..marks() }),
            run(" b ", marks()),
            run("12", Marks { enclose: "squareFill".into(), ..marks() }),
            run(" c ", marks()),
            run("AX", Marks { stack: true, ..marks() }),
            run(" d", marks()),
        ]),
        para(vec![
            run("plain ", marks()),
            run("shadowed", Marks { effect: "shadow:#808080:2:2:2".into(), ..marks() }),
            run(" x ", marks()),
            run("hollow", Marks { effect: "outline:#1f4e79:1".into(), ..marks() }),
            run(" y ", marks()),
            run("glowing", Marks { effect: "glow:#ffc000:5".into(), ..marks() }),
        ]),
        para(vec![
            run("Name: ", marks()),
            field(c[0].clone(), "이름 입력"),
            run(" Dept: ", marks()),
            field(c[1].clone(), "영업"),
            run(" Date: ", marks()),
            field(c[2].clone(), "2026-12-19"),
            run(" ok ", marks()),
            field(c[3].clone(), "☒"),
            run(" fixed ", marks()),
            field(c[4].clone(), "locked text"),
        ]),
        Block::Table(table),
        Block::para("p", "end"),
    ];
    doc
}

fn round(doc: &Document, ext: &str) -> Document {
    let bytes = docscore::export(doc, ext).unwrap_or_else(|e| panic!("{ext}: {e}"));
    keep(ext, &bytes);
    docscore::import(&format!("t.{ext}"), &bytes).unwrap_or_else(|e| panic!("{ext}: {e}"))
}

fn runs(blocks: &[Block]) -> Vec<TextRun> {
    blocks
        .iter()
        .filter_map(|b| if let Block::Paragraph(p) = b { Some(p) } else { None })
        .flat_map(|p| &p.inlines)
        .filter_map(|i| if let Inline::Text(r) = i { Some(r.clone()) } else { None })
        .collect()
}

fn find(doc: &Document, text: &str) -> TextRun {
    runs(&doc.blocks).into_iter().find(|r| r.text == text).unwrap_or_else(|| panic!("no run {text:?} in {:?}", runs(&doc.blocks).iter().map(|r| r.text.clone()).collect::<Vec<_>>()))
}

/// The formats that keep them (WORDPLUS=odt tries one).
fn rich() -> Vec<&'static str> {
    let only = std::env::var("WORDPLUS").unwrap_or_default();
    ["html", "docx", "odt", "hwpx", "hwp"].into_iter().filter(|e| only.is_empty() || only == *e).collect()
}

/// With WORDPLUS_OUT=folder the files are kept there.
fn keep(ext: &str, bytes: &[u8]) {
    if let Ok(folder) = std::env::var("WORDPLUS_OUT") {
        let _ = std::fs::write(format!("{folder}/wordplus.{ext}"), bytes);
    }
}

#[test]
fn notes_over_words_come_back() {
    for ext in rich() {
        let back = round(&sample(), ext);
        let a = find(&back, "漢字");
        assert_eq!((a.marks.ruby.as_str(), a.marks.ruby_under), ("한자", false), "{ext}");
        let b = find(&back, "base");
        assert_eq!((b.marks.ruby.as_str(), b.marks.ruby_under), ("note", true), "{ext}");
    }
}

#[test]
fn overlapped_letters_come_back() {
    for ext in rich() {
        let back = round(&sample(), ext);
        assert_eq!(find(&back, "가").marks.enclose, "circle", "{ext}");
        assert_eq!(find(&back, "AX").marks.stack, true, "{ext}");
        let square = find(&back, "12").marks.enclose;
        assert!(square == "squareFill", "{ext}: {square}");
    }
}

#[test]
fn text_effects_come_back() {
    for ext in rich() {
        let back = round(&sample(), ext);
        assert!(find(&back, "shadowed").marks.effect.contains("shadow:"), "{ext}: {:?}", find(&back, "shadowed").marks.effect);
        assert!(find(&back, "hollow").marks.effect.contains("outline:"), "{ext}: {:?}", find(&back, "hollow").marks.effect);
        if !ext.starts_with("hwp") {
            assert_eq!(find(&back, "glowing").marks.effect, "glow:#ffc000:5", "{ext}");
        }
        assert_eq!(runs(&back.blocks).iter().find(|r| r.text.starts_with("plain")).unwrap().marks.effect, "", "{ext}");
    }
}

#[test]
fn fields_to_fill_in_come_back() {
    for ext in rich() {
        let back = round(&sample(), ext);
        let mut seen: Vec<(Control, String)> = Vec::new();
        for r in runs(&back.blocks) {
            if let Some(c) = r.marks.control {
                match seen.last_mut().filter(|(l, _)| l.id == c.id) {
                    Some((_, t)) => t.push_str(&r.text),
                    None => seen.push((*c, r.text)),
                }
            }
        }
        let want = controls();
        assert_eq!(seen.len(), want.len(), "{ext}: {seen:?}");
        for ((got, text), want) in seen.iter().zip(&want) {
            assert_eq!(got.title, want.title, "{ext}");
            assert_eq!(got.prompt, want.prompt, "{ext}");
            assert_eq!(got.empty, want.empty, "{ext} {}", want.id);
            assert_eq!(got.items, want.items, "{ext}");
            assert_eq!(got.kind, want.kind, "{ext}");
            assert_eq!(got.checked, want.checked, "{ext} {}", want.id);
            assert_eq!(got.lock_edit, want.lock_edit, "{ext} {}", want.id);
            if !ext.starts_with("hwp") {
                assert_eq!(got.lock_delete, want.lock_delete, "{ext} {}", want.id);
                assert_eq!(got.tag, want.tag, "{ext}");
            }
            assert!(!text.is_empty(), "{ext}");
        }
        assert_eq!(seen[1].1, "영업", "{ext}");
        assert_eq!(seen[2].1, "2026-12-19", "{ext}");
    }
}

#[test]
fn drawn_borders_come_back() {
    for ext in rich() {
        let back = round(&sample(), ext);
        let table = back.blocks.iter().find_map(|b| if let Block::Table(t) = b { Some(t) } else { None }).unwrap();
        let sides = &table.rows[0].cells[0].borders;
        assert_eq!(sides.len(), 4, "{ext}: {sides:?}");
        assert_eq!((sides[0].as_str(), sides[3].as_str()), ("none", "none"), "{ext}");
        assert!(sides[2].contains("double") && sides[2].contains("#ff0000"), "{ext}: {sides:?}");
        // (In .hwp and .hwpx every cell names its lines: the plain ones.)
        let plain = |b: &String| b.is_empty() || (ext.starts_with("hwp") && b.ends_with("solid #000000"));
        assert!(table.rows[1].cells[1].borders.iter().all(plain), "{ext}: {:?}", table.rows[1].cells[1].borders);
    }
}

#[test]
fn vertical_writing_and_manuscript_paper_come_back() {
    for ext in rich() {
        let mut doc = sample();
        doc.page.vertical = true;
        let back = round(&doc, ext);
        assert!(back.page.vertical, "{ext}");
        assert!(back.page.manuscript.is_none(), "{ext}");

        doc.page.vertical = false;
        doc.page.manuscript = Some(Manuscript { cols: 20, rows: 10, color: "#d05050".into() });
        let back = round(&doc, ext);
        assert_eq!(back.page.manuscript, doc.page.manuscript, "{ext}");
        assert!(!back.page.vertical, "{ext}");
        // The boxes are the page's, not a picture left in the header.
        assert!(back.header.iter().all(|b| !matches!(b, Block::Paragraph(p) if p.inlines.iter().any(|i| matches!(i, Inline::Image(_))))), "{ext}");
    }
}

#[test]
fn plain_formats_keep_the_words() {
    for ext in ["txt", "md", "rtf", "doc", "epub"] {
        let bytes = docscore::export_words(&sample(), ext).unwrap_or_else(|e| panic!("{ext}: {e}"));
        if ext == "epub" {
            assert!(bytes.len() > 500);
            continue;
        }
        let back = docscore::import(&format!("t.{ext}"), &bytes).unwrap_or_else(|e| panic!("{ext}: {e}"));
        let text: String = runs(&back.blocks).iter().map(|r| r.text.as_str()).collect::<Vec<_>>().join("");
        for word in ["漢字", "한자", "note", "㉮", "shadowed", "영업", "2026-12-19", "locked text"] {
            assert!(text.contains(word), "{ext}: {word} in {text}");
        }
    }
}

#[test]
fn decorative_text_and_ink_come_back() {
    let art = r##"{"text":"Hello","warp":"archUp","font":"Arial","size":36}"##;
    let ink = r##"{"ink":true,"box":[0,0,100,40],"strokes":[{"tool":"pen","points":[{"x":5,"y":5,"p":0.5},{"x":50,"y":30,"p":0.7},{"x":95,"y":5,"p":0.5}],"color":"#ff0000","width":2}]}"##;
    let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    let picture = |kind: &str, data: &str| Inline::Image(Image { src: png.into(), width: 100.0, height: 40.0, graphic: Some(Graphic { kind: kind.into(), data: serde_json::from_str(data).unwrap() }), ..Default::default() });
    let mut doc = Document::new();
    doc.blocks = vec![para(vec![picture("wordart", art)]), para(vec![picture("drawing", ink)])];
    for ext in ["html", "docx", "odt"] {
        let back = round(&doc, ext);
        let graphics: Vec<Graphic> = back
            .blocks
            .iter()
            .filter_map(|b| if let Block::Paragraph(p) = b { Some(p) } else { None })
            .flat_map(|p| &p.inlines)
            .filter_map(|i| if let Inline::Image(i) = i { i.graphic.clone() } else { None })
            .collect();
        assert_eq!(graphics.len(), 2, "{ext}: {graphics:?}");
        assert_eq!(graphics[0].kind, "wordart", "{ext}");
        assert_eq!(graphics[0].data["text"], "Hello", "{ext}");
        assert_eq!(graphics[0].data["warp"], "archUp", "{ext}");
        assert_eq!(graphics[1].kind, "drawing", "{ext}");
        assert_eq!(graphics[1].data["ink"], true, "{ext}: {}", graphics[1].data);
        assert_eq!(graphics[1].data["strokes"].as_array().map(Vec::len), Some(1), "{ext}");
    }
}
