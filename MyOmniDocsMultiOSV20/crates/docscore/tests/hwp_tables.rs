//! Tables of .hwp and .hwpx documents: everything a table and its cells have goes into both and comes back,
//! from one into the other, through our own package and .docx; what the editor writes is read as it is.

use docscore::model::*;
use docscore::objx::{CellX, TableX};
use docscore::tablefx::{CellPicture, Gradient, TablePlace, Zone};
use docscore::{export, import};

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";

fn cell(text: &str) -> Cell {
    Cell { blocks: vec![Block::para("p", text)], valign: "top".into(), ..Default::default() }
}
fn table(doc: &Document) -> &Table {
    doc.blocks.iter().find_map(|b| if let Block::Table(t) = b { Some(t) } else { None }).expect("a table")
}
fn doc_of(t: Table) -> Document {
    Document { blocks: vec![Block::para("p", "before"), Block::Table(t), Block::para("p", "after")], ..Default::default() }
}
fn through(doc: &Document, format: &str) -> Document {
    import(&format!("a.{format}"), &export(doc, format).unwrap_or_else(|e| panic!("{format}: {e}"))).unwrap_or_else(|e| panic!("{format}: {e}"))
}
fn near(a: &[f32], b: &[f32]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(x, y)| (x - y).abs() < 0.06)
}

/// A table with one of everything.
fn rich() -> Table {
    let mut rows: Vec<Row> = (0..3).map(|r| Row { cells: (0..3).map(|c| cell(&format!("{r}{c}"))).collect(), height: 30.0, ..Default::default() }).collect();
    let edge = |css: &str| vec![css.to_string(); 4];
    rows[0].cells[0].borders = edge("3pt double #008000");
    rows[0].cells[0].x = CellX { kinds: vec!["thick-thin".into(), "thick-thin".into(), "thick-thin".into(), "thick-thin".into(), String::new()], name: "first".into(), protect: true, squeeze: true, ..Default::default() };
    rows[0].cells[1].x = CellX { gradient: Some(Gradient { kind: "radial".into(), cx: 50.0, cy: 50.0, colors: vec!["#ffffff".into(), "#3366cc".into()], ..Default::default() }), ..Default::default() };
    rows[0].cells[2].x = CellX { pattern: "down".into(), pattern_color: "#ff0000".into(), ..Default::default() };
    rows[0].cells[2].shading = "#ffffcc".into();
    rows[1].cells[0].x = CellX { diagonal_down: "0.5pt solid #0000ff".into(), diagonal_up: "0.5pt solid #0000ff".into(), margins: vec![2.0, 8.0, 4.0, 6.0], ..Default::default() };
    rows[1].cells[1].x = CellX { picture: Some(CellPicture { src: PNG.into(), mode: "center".into(), ..Default::default() }), in_form: true, ..Default::default() };
    rows[1].cells[2].x = CellX { direction: "vertical".into(), ..Default::default() };
    rows[1].cells[2].valign = "bottom".into();
    // (A heading cell under the heading rows.)
    rows[2].cells = vec![Cell { colspan: 2, ..cell("wide") }, cell("22")];
    rows[2].cells[1].x.heading = true;
    Table {
        rows,
        widths: vec![100.0, 80.0, 120.0],
        borders: "grid".into(),
        header_rows: 1,
        caption: "Its caption".into(),
        x: TableX {
            margins: vec![4.0, 6.0, 3.0, 6.0],
            caption_side: "left".into(),
            caption_gap: 4.0,
            caption_width: 70.0,
            caption_valign: "middle".into(),
            outer: vec![5.0, 1.0, 10.0, 2.0],
            keep_rows: true,
            locked: true,
            fixed: true,
            alt: "What it tells".into(),
            place: TablePlace { rel_h: "paper".into(), rel_v: "page".into(), align_v: "bottom".into(), align_h: "center".into(), x: 12.0, y: 20.0, z: 3, overlap: true, ..Default::default() },
            zones: vec![Zone { at: [1, 0, 2, 1], borders: vec!["1pt solid #ff0000".into(); 4], color: "#eeeeee".into(), ..Default::default() }],
            ..Default::default()
        },
        ..Default::default()
    }
}

fn alike(name: &str, t: &Table) {
    let want = rich();
    let (x, y) = (&t.x, &want.x);
    assert!(near(&t.widths, &want.widths), "{name}: {:?}", t.widths);
    assert!(near(&x.margins, &y.margins) && near(&x.outer, &y.outer), "{name}: {:?} {:?}", x.margins, x.outer);
    assert_eq!((t.caption.as_str(), &x.caption_side, x.caption_gap.round(), x.caption_width.round(), &x.caption_valign), ("Its caption", &y.caption_side, 4.0, 70.0, &y.caption_valign), "{name}");
    assert_eq!((x.keep_rows, x.locked, x.fixed, x.alt.as_str(), x.no_repeat, t.header_rows), (true, true, true, "What it tells", false, 1), "{name}");
    let (p, q) = (&x.place, &y.place);
    assert_eq!((&p.rel_h, &p.rel_v, &p.align_h, &p.align_v, p.x.round(), p.y.round(), p.z, p.overlap), (&q.rel_h, &q.rel_v, &q.align_h, &q.align_v, 12.0, 20.0, 3, true), "{name}");
    assert_eq!((x.zones.len(), x.zones[0].at, x.zones[0].color.as_str()), (1, [1, 0, 2, 1], "#eeeeee"), "{name}");
    let at = |r: usize, c: usize| &t.rows[r].cells[c];
    let a = at(0, 0);
    assert_eq!(a.x.kinds.iter().take(4).filter(|k| *k == "thick-thin").count(), 4, "{name}: {:?} {:?}", a.x.kinds, a.borders);
    assert!(a.borders.iter().all(|b| b.contains("double") && b.contains("#008000")), "{name}: {:?}", a.borders);
    assert_eq!((a.x.name.as_str(), a.x.protect, a.x.squeeze, at(2, 1).x.heading), ("first", true, true, true), "{name}");
    let g = at(0, 1).x.gradient.clone().unwrap_or_else(|| panic!("{name}: no gradient"));
    assert_eq!((g.kind.as_str(), g.cx, g.colors), ("radial", 50.0, vec!["#ffffff".to_string(), "#3366cc".to_string()]), "{name}");
    assert_eq!((at(0, 2).x.pattern.as_str(), at(0, 2).x.pattern_color.as_str(), at(0, 2).shading.as_str()), ("down", "#ff0000", "#ffffcc"), "{name}");
    let d = &at(1, 0).x;
    assert!(d.diagonal_down.contains("#0000ff") && d.diagonal_up.contains("#0000ff") && near(&d.margins, &[2.0, 8.0, 4.0, 6.0]), "{name}: {d:?}");
    let pic = at(1, 1).x.picture.clone().unwrap_or_else(|| panic!("{name}: no picture"));
    assert!(pic.src.starts_with("data:image/") && pic.mode == "center" && at(1, 1).x.in_form, "{name}: {}", pic.mode);
    assert_eq!((at(1, 2).x.direction.as_str(), at(1, 2).valign.as_str()), ("vertical", "bottom"), "{name}");
    assert_eq!(at(2, 0).colspan, 2, "{name}");
    assert!(t.rows.iter().all(|r| (r.height - 30.0).abs() < 0.1), "{name}: {:?}", t.rows.iter().map(|r| r.height).collect::<Vec<_>>());
}

#[test]
fn everything_comes_back() {
    let doc = doc_of(rich());
    for way in [&["hwp"][..], &["hwpx"], &["hwp", "hwpx"], &["hwpx", "hwp"], &["odocx", "hwp"], &["hwp", "odocx", "hwpx"]] {
        let back = way.iter().fold(doc.clone(), |d, f| through(&d, f));
        alike(&way.join(" → "), table(&back));
    }
}

/// The editor's page: the table as HTML and read again.
#[test]
fn the_editor_keeps_everything() {
    let html = docscore::to_html(&doc_of(rich()));
    alike("html", table(&docscore::from_html(&html)));
}

/// A browser writes four borders that are alike together.
#[test]
fn borders_said_together() {
    for style in ["border:2pt dashed rgb(255, 0, 0)", "border-width:2pt;border-style:dashed;border-color:rgb(255, 0, 0)", "border-width: 2pt 2pt; border-style: dashed dashed dashed; border-color: rgb(255, 0, 0) rgb(255, 0, 0) rgb(255, 0, 0) rgb(255, 0, 0)"] {
        let doc = docscore::from_html(&format!(r#"<table data-borders="grid"><tr><td data-cell-borders="1" style="{style}"><p>a</p></td></tr></table>"#));
        assert_eq!(table(&doc).rows[0].cells[0].borders, vec!["2pt dashed #ff0000"; 4], "{style}");
    }
}

#[test]
fn a_table_in_a_line_keeps_its_caption_and_its_room() {
    let mut t = rich();
    t.x.caption_side = "bottom".into();
    t.x.place = TablePlace { as_char: true, ..Default::default() };
    t.align = "center".into();
    for format in ["hwp", "hwpx"] {
        let back = through(&doc_of(t.clone()), format);
        let b = table(&back);
        assert_eq!((b.x.place.as_char, b.x.caption_side.as_str(), b.x.caption_gap.round(), b.align.as_str()), (true, "bottom", 4.0, "center"), "{format}");
    }
}

/// The older formats: patterns, each side's line, the room in cells, the text's direction, heights, headings.
#[test]
fn word_processors_files_keep_the_looks_of_cells() {
    let mut t = rich();
    t.x = TableX { margins: vec![4.0, 6.0, 3.0, 6.0], ..Default::default() };
    t.caption.clear();
    t.rows[0].cells[0].borders = vec!["2pt solid #ff0000".into(), "1pt dashed #0000ff".into(), "none".into(), "1.5pt double #008000".into()];
    t.rows[0].cells[0].x = CellX::default();
    t.rows[1].cells[0].borders = vec!["none".into(), String::new(), String::new(), String::new()];
    let names = ["horizontal", "vertical", "down", "up", "cross", "diagonal", "p10", "p25", "p50"];
    for (k, name) in names.iter().enumerate() {
        t.rows.push(Row { cells: vec![Cell { x: CellX { pattern: (*name).into(), pattern_color: "#ff0000".into(), ..Default::default() }, shading: if k % 2 == 0 { "#ffff00".into() } else { String::new() }, ..cell("x") }, cell("y"), cell("z")], ..Default::default() });
    }
    for format in ["doc", "rtf", "docx", "odt"] {
        let back = through(&doc_of(t.clone()), format);
        let b = table(&back);
        for (k, name) in names.iter().enumerate() {
            let c = &b.rows[3 + k].cells[0];
            assert_eq!((c.x.pattern.as_str(), c.x.pattern_color.as_str(), c.shading.as_str()), (*name, "#ff0000", if k % 2 == 0 { "#ffff00" } else { "" }), "{format} {name}");
        }
        let a = &b.rows[0].cells[0];
        assert!(a.borders[0].contains("solid #ff0000") && a.borders[1].contains("dashed #0000ff") && a.borders[2] == "none" && a.borders[3].contains("double #008000"), "{format}: {:?}", a.borders);
        assert!(b.rows[0].cells[2].borders.iter().all(String::is_empty), "{format}: {:?}", b.rows[0].cells[2].borders);
        assert_eq!((b.rows[1].cells[2].x.direction.as_str(), b.rows[1].cells[2].valign.as_str()), ("vertical", "bottom"), "{format}");
        assert!(near(&b.rows[1].cells[0].x.margins, &[2.0, 8.0, 4.0, 6.0]), "{format}: {:?}", b.rows[1].cells[0].x.margins);
        assert!((b.rows[0].height - 30.0).abs() < 0.1 && b.header_rows == 1 && b.rows[2].cells[0].colspan == 2, "{format}: {} {}", b.rows[0].height, b.header_rows);
    }
    // (.hwp and .hwpx have no dots of their own: a small picture of them side by side.)
    for format in ["hwp", "hwpx"] {
        let back = through(&doc_of(t.clone()), format);
        for (k, name) in names.iter().enumerate() {
            let c = &table(&back).rows[3 + k].cells[0];
            assert_eq!((c.x.pattern.as_str(), c.x.pattern_color.as_str(), c.shading.as_str(), c.x.picture.is_none()), (*name, "#ff0000", if k % 2 == 0 { "#ffff00" } else { "" }, true), "{format} {name}");
        }
    }
    // The .odt has a picture of the pattern for the programs that only know those.
    let odt = export(&doc_of(t), "odt").unwrap();
    assert!(odt.windows(20).any(|w| w.starts_with(b"Pictures/image")), "no picture of a pattern in the .odt");
}

/// The section of an .hwpx changed as text, the rest of the package as it was.
fn with_section(bytes: &[u8], change: impl Fn(String) -> String) -> Vec<u8> {
    use std::io::{Read, Write};
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut out = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).unwrap();
        let mut data = Vec::new();
        f.read_to_end(&mut data).unwrap();
        if f.name() == "Contents/section0.xml" {
            data = change(String::from_utf8(data).unwrap()).into_bytes();
        }
        out.start_file(f.name().to_string(), zip::write::SimpleFileOptions::default()).unwrap();
        out.write_all(&data).unwrap();
    }
    out.finish().unwrap().into_inner()
}

#[test]
fn columns_told_in_a_cell_leave_the_page_alone() {
    let mut doc = doc_of(Table { rows: vec![Row { cells: vec![cell("inner")], ..Default::default() }], widths: vec![200.0], ..Default::default() });
    doc.page.columns = 2;
    let told = with_section(&export(&doc, "hwpx").unwrap(), |xml| {
        let at = xml.find("inner").expect("the cell");
        let run = xml[..at].rfind("<hp:t>").expect("its text");
        format!("{}<hp:ctrl><hp:colPr id=\"\" type=\"NEWSPAPER\" layout=\"LEFT\" colCount=\"1\" sameSz=\"1\" sameGap=\"0\"/></hp:ctrl>{}", &xml[..run], &xml[run..])
    });
    let back = import("a.hwpx", &told).unwrap();
    assert_eq!(back.page.columns, 2);
    assert!(!back.blocks.iter().any(|b| matches!(b, Block::SectionBreak { .. })), "one section");
}

#[test]
fn cell_rooms_below_nothing_are_none() {
    let mut t = Table { rows: vec![Row { cells: vec![cell("a")], ..Default::default() }], widths: vec![200.0], ..Default::default() };
    t.rows[0].cells[0].x.margins = vec![3.0, 4.0, 3.0, 4.0];
    t.rows[0].cells[0].x.pattern = "down".into();
    let told = with_section(&export(&doc_of(t), "hwpx").unwrap(), |xml| {
        assert!(xml.contains("top=\"300\" bottom=\"300\""), "{xml}");
        xml.replace("top=\"300\" bottom=\"300\"", "top=\"4294967295\" bottom=\"4294967295\"")
    });
    let back = import("a.hwpx", &told).unwrap();
    let x = &table(&back).rows[0].cells[0].x;
    assert!(near(&x.margins, &[0.0, 4.0, 0.0, 4.0]), "{:?}", x.margins);
    assert_eq!(x.pattern, "down");
}

#[test]
fn a_line_through_the_middle_stays_the_one_it_is() {
    let line = || "1.13pt solid #0000ff".to_string();
    for (h, v) in [(line(), String::new()), (String::new(), line()), (line(), line())] {
        let mut t = Table { rows: vec![Row { cells: vec![cell("a")], ..Default::default() }], widths: vec![200.0], ..Default::default() };
        (t.rows[0].cells[0].x.middle_h, t.rows[0].cells[0].x.middle_v) = (h.clone(), v.clone());
        for format in ["hwp", "hwpx"] {
            let back = through(&doc_of(t.clone()), format);
            let x = &table(&back).rows[0].cells[0].x;
            assert_eq!((x.middle_h.is_empty(), x.middle_v.is_empty()), (h.is_empty(), v.is_empty()), "{format}: {x:?}");
        }
    }
}

#[test]
fn a_table_between_the_letters_of_a_line_stays_there() {
    let mut t = Table { rows: vec![Row { cells: vec![cell("a")], height: 40.0, ..Default::default() }], widths: vec![60.0], ..Default::default() };
    t.x.place = TablePlace { as_char: true, beside: true, followed: true, ..Default::default() };
    for format in ["hwp", "hwpx"] {
        let back = through(&doc_of(t.clone()), format);
        let p = &table(&back).x.place;
        assert!(p.as_char && p.beside && p.followed, "{format}: {p:?}");
        assert_eq!(back.paragraphs().iter().filter(|p| !p.plain().trim().is_empty()).map(|p| p.plain().trim().to_string()).collect::<Vec<_>>(), ["before", "a", "after"], "{format}");
    }
    // Spaces alone before it: how far it stands from the margin.
    t.x.place = TablePlace { as_char: true, lead: 25.0, ..Default::default() };
    for format in ["hwp", "hwpx"] {
        let back = through(&doc_of(t.clone()), format);
        let p = &table(&back).x.place;
        assert!(p.as_char && !p.beside && (p.lead - 25.0).abs() <= 2.6, "{format}: {p:?}");
    }
}

#[test]
fn a_fill_of_the_whole_table_lies_under_its_cells() {
    let mut t = Table { rows: vec![Row { cells: vec![cell("a"), cell("b")], ..Default::default() }], widths: vec![60.0, 60.0], ..Default::default() };
    t.x.zones = vec![Zone { at: [0, 0, u16::MAX, u16::MAX], color: "#ffffff".into(), ..Default::default() }];
    for format in ["hwp", "hwpx"] {
        let back = through(&doc_of(t.clone()), format);
        let zones = &table(&back).x.zones;
        assert!(matches!(zones.as_slice(), [z] if z.at == [0, 0, u16::MAX, u16::MAX] && z.color == "#ffffff"), "{format}: {zones:?}");
        assert!(table(&back).rows[0].cells.iter().all(|c| c.shading.is_empty()), "{format}");
        // Once more, the same.
        assert_eq!(&table(&through(&back, format)).x.zones, zones, "{format}");
    }
}

#[test]
fn lines_of_no_height_and_letters_of_numbers_come_back() {
    let mut none = Paragraph::text("p", "over the next");
    (none.x.line_rule, none.line_height) = ("em".into(), Some(0.01));
    let mut item = Paragraph::text("p", "first");
    item.list = Some(ListInfo { ordered: true, level: 0, format: "decimal".into(), start: 1, checked: None });
    item.x.number = "14 700 #3366cc".into();
    let doc = Document { blocks: vec![Block::Paragraph(none), Block::Paragraph(item), Block::para("p", "after")], ..Default::default() };
    // (What the editor has is read as it is.)
    let html = docscore::to_html(&doc);
    assert!(html.contains("--nz:14pt;--nb:700;--nc:#3366cc;") && html.contains("--em:0.01;"), "{html}");
    let again = docscore::from_html(&html);
    assert_eq!((again.paragraphs()[0].line_height, again.paragraphs()[1].x.number.as_str()), (Some(0.01), "14 700 #3366cc"));
    for format in ["hwp", "hwpx"] {
        let back = through(&doc, format);
        let ps = back.paragraphs();
        assert_eq!((ps[0].line_height, ps[0].x.line_rule.as_str()), (Some(0.01), "em"), "{format}");
        assert_eq!(ps[1].x.number, "14 700 #3366cc", "{format}");
        assert!(back.look.x.lists_in_text, "{format}");
    }
}

#[test]
fn boxes_of_paragraphs_and_lines_drawn_together_come_back() {
    // Borders that go on over the next paragraph, and a paragraph with a box of its own.
    let boxed = |text: &str, apart: bool| {
        let mut p = Paragraph::text("p", text);
        p.x.borders = vec!["1pt solid #ff0000".to_string(); 4];
        p.x.apart = apart;
        p
    };
    let doc = Document { blocks: vec![Block::Paragraph(boxed("one", false)), Block::Paragraph(boxed("two", false)), Block::Paragraph(boxed("own", true))], ..Default::default() };
    let again = docscore::from_html(&docscore::to_html(&doc));
    for (name, back) in [("html", again), ("hwp", through(&doc, "hwp")), ("hwpx", through(&doc, "hwpx"))] {
        let seen: Vec<_> = back.paragraphs().iter().filter(|p| !p.plain().is_empty()).map(|p| (!p.border.is_empty() || p.x.has_borders(), p.x.apart)).collect();
        assert_eq!(seen, [(true, false), (true, false), (true, true)], "{name}");
    }
    // A table in its line whose line is lower than the table: what follows stands that much higher.
    let mut t = Table { rows: vec![Row { cells: vec![cell("a")], height: 40.0, ..Default::default() }], widths: vec![60.0], ..Default::default() };
    t.x.place = TablePlace { as_char: true, gap: -6.0, ..Default::default() };
    for format in ["hwp", "hwpx"] {
        let gap = table(&through(&doc_of(t.clone()), format)).x.place.gap;
        assert!((gap + 6.0).abs() < 0.1, "{format}: {gap}");
    }
}
