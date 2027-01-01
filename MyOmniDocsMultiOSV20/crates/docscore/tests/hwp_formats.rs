//! HWPX and HWP: documents written by the writers and read back, hand-made HWPX XML and a
//! binary HWP 5.0 file assembled here record by record.

use docscore::model::*;
use docscore::{detect, export, import, Kind};

fn sample() -> Document {
    let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
    let html = format!(
        r#"<p class="title">Sample Title</p>
<h1>Chapter One</h1>
<p>Plain <b>bold</b> <i>italic</i> <u>under</u> <s>strike</s> x<sup>2</sup> H<sub>2</sub>O <span style="color:#c00000">red</span> <span style="font-family:Batang;font-size:14pt">big</span> 한글 텍스트<sup class="fn-ref" data-note="1">1</sup></p>
<h2>Lists</h2>
<ul><li>apple</li><li>banana<ul><li>nested</li></ul></li></ul>
<ol><li>first</li><li>second</li></ol>
<p class="quote">A quotation.</p>
<p style="text-align:center">Centered line</p>
<table data-borders="grid"><tr><th>Name</th><th>Value</th></tr><tr><td colspan="2">merged cell</td></tr><tr><td>a</td><td style="background:#ffff00">1</td></tr></table>
<p style="text-align:center"><img src="{png}" alt="dot" style="width:20pt;height:20pt"></p>
<hr class="page-break">
<h1>Chapter Two</h1>
<p>Page <span class="field" data-field="page">1</span> and a tab<span data-tab="1" class="tab">	</span>here<br>next line</p>
<div data-note-body="1"><p>The footnote text.</p></div>"#
    );
    let mut doc = docscore::from_html(&html);
    doc.meta.title = "Round Trip".into();
    doc.meta.author = "Tester".into();
    doc.header = vec![Block::para("p", "Header text")];
    doc.footer = vec![Block::para("p", "Footer text")];
    doc.page.margin_left = 30.0;
    doc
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

fn styles(doc: &Document) -> Vec<String> {
    doc.paragraphs().iter().map(|p| p.style.clone()).collect()
}

/// What a writer's output must keep, read back.
fn check_rich(name: &str, doc: &Document) {
    let all = doc.plain_text();
    for needle in ["Sample Title", "Chapter One", "bold", "한글 텍스트", "apple", "nested", "second", "merged cell", "Chapter Two", "A quotation."] {
        assert!(all.contains(needle), "{name}: {needle:?} missing in\n{all}");
    }
    let st = styles(doc);
    for style in ["title", "h1", "h2", "quote"] {
        assert!(st.contains(&style.to_string()), "{name}: no {style} in {st:?}");
    }
    let p = find(doc, "Plain");
    assert!(run_with(p, "bold").marks.bold, "{name}: bold");
    assert!(!run_with(p, "bold").marks.italic, "{name}: bold only");
    assert!(run_with(p, "italic").marks.italic, "{name}: italic");
    assert_eq!(run_with(p, "under").marks.underline, "single", "{name}: underline");
    assert!(run_with(p, "strike").marks.strike, "{name}: strike");
    assert!(run_with(p, "2").marks.sup, "{name}: superscript");
    assert!(p.inlines.iter().any(|i| matches!(i, Inline::Text(r) if r.text == "2" && r.marks.sub)), "{name}: subscript");
    assert_eq!(run_with(p, "red").marks.color, "#c00000", "{name}: colour");
    assert_eq!(run_with(p, "big").marks.size, 14.0, "{name}: size");
    assert_eq!(run_with(p, "big").marks.font, "Batang", "{name}: font");
    assert_eq!(run_with(p, "Plain").marks, Marks::default(), "{name}: plain text has no marks");
    assert_eq!(find(doc, "Centered").align, "center", "{name}: alignment");
    let apple = find(doc, "apple");
    assert!(apple.list.as_ref().is_some_and(|l| !l.ordered), "{name}: bullet list {:?}", apple.list);
    assert_eq!(find(doc, "nested").list.as_ref().map(|l| l.level), Some(1), "{name}: nested level");
    assert!(find(doc, "second").list.as_ref().is_some_and(|l| l.ordered), "{name}: ordered list");
    let t = first_table(doc);
    assert_eq!(t.rows.len(), 3, "{name}: table rows");
    assert_eq!(t.rows[1].cells[0].colspan, 2, "{name}: colspan");
    assert_eq!(t.rows[2].cells[1].shading, "#ffff00", "{name}: cell shading");
    assert_eq!(t.borders, "grid", "{name}: borders");
    assert_eq!(doc.footnotes.len(), 1, "{name}: footnotes");
    assert!(doc.footnotes[0].blocks.iter().any(|b| matches!(b, Block::Paragraph(p) if p.plain() == "The footnote text.")), "{name}: footnote body {:?}", doc.footnotes);
    let note_ref = find(doc, "한글");
    assert!(note_ref.inlines.iter().any(|i| matches!(i, Inline::Note { endnote: false, .. })), "{name}: footnote reference");
    assert!(doc.blocks.iter().any(|b| matches!(b, Block::PageBreak)), "{name}: page break");
    let image = doc.paragraphs().iter().flat_map(|p| p.inlines.iter()).find_map(|i| if let Inline::Image(img) = i { Some(img.clone()) } else { None }).expect("picture");
    assert!(image.src.starts_with("data:image/png"), "{name}: picture type");
    assert_eq!((image.width, image.height), (20.0, 20.0), "{name}: picture size");
    let page = find(doc, "Page");
    assert!(page.inlines.iter().any(|i| matches!(i, Inline::Field { field } if field == "page")), "{name}: page field {:?}", page.inlines);
    assert!(page.inlines.iter().any(|i| matches!(i, Inline::Tab)), "{name}: tab");
    assert!(page.inlines.iter().any(|i| matches!(i, Inline::Break)), "{name}: line break");
    assert!(doc.header.iter().any(|b| matches!(b, Block::Paragraph(p) if p.plain() == "Header text")), "{name}: header {:?}", doc.header);
    assert!(doc.footer.iter().any(|b| matches!(b, Block::Paragraph(p) if p.plain() == "Footer text")), "{name}: footer");
    assert!((doc.page.margin_left - 30.0).abs() < 0.05, "{name}: left margin {}", doc.page.margin_left);
    assert!((doc.page.width - 210.0).abs() < 0.05 && (doc.page.height - 297.0).abs() < 0.05, "{name}: paper {}x{}", doc.page.width, doc.page.height);
    assert!((doc.page.margin_top - 25.4).abs() < 0.05, "{name}: top margin {}", doc.page.margin_top);
    assert!((doc.page.header_distance - 12.7).abs() < 0.05, "{name}: header distance {}", doc.page.header_distance);
}

#[test]
fn hwpx_round_trip() {
    let doc = sample();
    let bytes = export(&doc, "hwpx").unwrap();
    if let Ok(dir) = std::env::var("HWP_SAMPLE_DIR") {
        std::fs::write(format!("{dir}/sample.hwpx"), &bytes).unwrap();
    }
    assert_eq!(detect("x.bin", &bytes), Kind::Hwpx);
    let back = import("a.hwpx", &bytes).unwrap();
    check_rich("hwpx", &back);
    assert_eq!(back.meta.title, "Round Trip");
    assert_eq!(back.meta.author, "Tester");
    // The look of the body text and the styles comes back as the document's style changes.
    let p_style = back.styles.iter().find(|s| s.id == "p").expect("body style");
    // (1.15 of the font's lines, as the format has it: times the letter size.)
    assert_eq!((p_style.line_height, p_style.line_rule.as_str()), (Some(1.99), "em"));
    assert_eq!(p_style.space_after, Some(8.0));
    let h1 = back.styles.iter().find(|s| s.id == "h1").expect("h1 style");
    assert_eq!(h1.size, 20.0);
    // A second round trip changes nothing.
    let again = import("a.hwpx", &export(&back, "hwpx").unwrap()).unwrap();
    assert_eq!(again.blocks, back.blocks);
    assert_eq!(again.styles, back.styles);
}

/// A binary HWP written by another HWP implementation from this crate's HWPX output.
#[test]
fn hwp_from_another_writer() {
    let bytes = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/hwp-sample.hwp")).unwrap();
    assert_eq!(detect("x.bin", &bytes), Kind::Hwp);
    let doc = import("hwp-sample.hwp", &bytes).unwrap();
    check_rich("hwp fixture", &doc);
}

#[test]
fn hwp_round_trip() {
    let doc = sample();
    let bytes = export(&doc, "hwp").unwrap();
    if let Ok(dir) = std::env::var("HWP_SAMPLE_DIR") {
        std::fs::write(format!("{dir}/written.hwp"), &bytes).unwrap();
    }
    assert_eq!(detect("x.bin", &bytes), Kind::Hwp);
    let back = import("a.hwp", &bytes).unwrap();
    let all = back.plain_text();
    for needle in ["Sample Title", "Chapter One", "한글 텍스트", "apple", "nested", "first", "second", "merged cell", "Chapter Two", "A quotation."] {
        assert!(all.contains(needle), "hwp: {needle:?} missing in\n{all}");
    }
    let list = |text: &str| find(&back, text).list.as_ref().map(|l| (l.ordered, l.level, l.format.clone()));
    assert_eq!(list("apple"), Some((false, 0, "disc".into())));
    assert_eq!(list("nested"), Some((false, 1, "circle".into())));
    assert_eq!(list("second"), Some((true, 0, "decimal".into())));
    let st = styles(&back);
    for style in ["title", "h1", "h2", "quote"] {
        assert!(st.contains(&style.to_string()), "hwp: no {style} in {st:?}");
    }
    let p = find(&back, "Plain");
    assert!(run_with(p, "bold").marks.bold);
    assert!(run_with(p, "italic").marks.italic);
    assert_eq!(run_with(p, "under").marks.underline, "single");
    assert!(run_with(p, "strike").marks.strike);
    assert_eq!(run_with(p, "red").marks.color, "#c00000");
    assert_eq!(run_with(p, "big").marks.size, 14.0);
    assert_eq!(run_with(p, "Plain").marks, Marks::default());
    assert_eq!(find(&back, "Centered").align, "center");
    let t = first_table(&back);
    assert_eq!(t.rows.len(), 3);
    assert_eq!(t.rows[1].cells[0].colspan, 2);
    assert_eq!(t.rows[2].cells[1].shading, "#ffff00");
    assert_eq!(back.footnotes.len(), 1);
    assert_eq!(back.footnotes[0].blocks.iter().map(|b| if let Block::Paragraph(p) = b { p.plain() } else { String::new() }).collect::<String>(), "The footnote text.");
    assert!(back.blocks.iter().any(|b| matches!(b, Block::PageBreak)));
    let image = back.paragraphs().iter().flat_map(|p| p.inlines.iter()).find_map(|i| if let Inline::Image(img) = i { Some(img.clone()) } else { None }).expect("picture");
    assert!(image.src.starts_with("data:image/png"));
    assert_eq!((image.width, image.height), (20.0, 20.0));
    let page = find(&back, "Page");
    assert!(page.inlines.iter().any(|i| matches!(i, Inline::Field { field } if field == "page")));
    assert!(page.inlines.iter().any(|i| matches!(i, Inline::Tab)));
    assert!(page.inlines.iter().any(|i| matches!(i, Inline::Break)));
    assert_eq!(back.header.len(), 1);
    assert_eq!(back.footer.len(), 1);
    assert!((back.page.margin_left - 30.0).abs() < 0.05);
    assert!((back.page.margin_top - 25.4).abs() < 0.05);
    assert_eq!(back.meta.title, "a");
}

// ───────────────────────── a binary HWP assembled record by record

const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";

fn rec(out: &mut Vec<u8>, tag: u16, level: u16, data: &[u8]) {
    let size = data.len() as u32;
    let head = u32::from(tag) | (u32::from(level) << 10) | (size.min(0xFFF) << 20);
    out.extend_from_slice(&head.to_le_bytes());
    if size >= 0xFFF {
        out.extend_from_slice(&size.to_le_bytes());
    }
    out.extend_from_slice(data);
}

fn wstr(text: &str) -> Vec<u8> {
    let units: Vec<u16> = text.encode_utf16().collect();
    let mut out = (units.len() as u16).to_le_bytes().to_vec();
    out.extend(units.iter().flat_map(|u| u.to_le_bytes()));
    out
}

fn le(values: &[u32]) -> Vec<u8> {
    values.iter().flat_map(|v| v.to_le_bytes()).collect()
}

fn deflate(data: &[u8]) -> Vec<u8> {
    use std::io::Write;
    let mut e = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
    e.write_all(data).unwrap();
    e.finish().unwrap()
}

fn ctrl(code: u16, id: &[u8; 4]) -> Vec<u16> {
    let v = u32::from_be_bytes(*id);
    vec![code, (v & 0xFFFF) as u16, (v >> 16) as u16, 0, 0, 0, 0, code]
}

fn char_shape(height: i32, prop: u32, color: u32) -> Vec<u8> {
    let mut d = Vec::new();
    for _ in 0..7 {
        d.extend_from_slice(&0u16.to_le_bytes());
    }
    d.extend_from_slice(&[100; 7]);
    d.extend_from_slice(&[0; 7]);
    d.extend_from_slice(&[100; 7]);
    d.extend_from_slice(&[0; 7]);
    d.extend_from_slice(&height.to_le_bytes());
    d.extend_from_slice(&prop.to_le_bytes());
    d.extend_from_slice(&[0, 0]);
    d.extend(le(&[color, 0, 0xFFFF_FFFF, 0]));
    d.extend_from_slice(&0u16.to_le_bytes());
    d.extend(le(&[0]));
    d
}

fn para_shape(prop: u32, left: i32, indent: i32, prev: i32, line: u32) -> Vec<u8> {
    let mut d = le(&[prop, left as u32, 0, indent as u32, prev as u32, 0, line]);
    d.extend_from_slice(&[0; 6]);
    d.extend_from_slice(&[0; 8]);
    d.extend(le(&[0, 0, line]));
    d
}

fn para_header(nchars: u32, mask: u32, para: u16, style: u8, shapes: u16) -> Vec<u8> {
    let mut d = le(&[nchars, mask]);
    d.extend_from_slice(&para.to_le_bytes());
    d.extend_from_slice(&[style, 0]);
    d.extend_from_slice(&shapes.to_le_bytes());
    d.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0, 0]);
    d
}

fn units_bytes(units: &[u16]) -> Vec<u8> {
    units.iter().flat_map(|u| u.to_le_bytes()).collect()
}

/// A paragraph of plain text at `level` (text, char shape changes).
fn text_para(out: &mut Vec<u8>, level: u16, text: &str, para: u16, style: u8, shapes: &[(u32, u32)]) {
    let mut units: Vec<u16> = text.encode_utf16().collect();
    units.push(13);
    rec(out, 66, level, &para_header(units.len() as u32, 0, para, style, shapes.len() as u16));
    rec(out, 67, level + 1, &units_bytes(&units));
    rec(out, 68, level + 1, &le(&shapes.iter().flat_map(|(p, c)| [*p, *c]).collect::<Vec<_>>()));
}

fn table_cell(out: &mut Vec<u8>, col: u16, row: u16, colspan: u16, rowspan: u16, fill: u16, text: &str) {
    let mut d = vec![1, 0, 0, 0];
    // In the middle; the first row is a heading.
    d.extend(le(&[0x20 | if row == 0 { 1 << 18 } else { 0 }]));
    for v in [col, row, colspan, rowspan] {
        d.extend_from_slice(&v.to_le_bytes());
    }
    d.extend(le(&[14000, 1000]));
    for v in [510u16, 510, 141, 141, fill] {
        d.extend_from_slice(&v.to_le_bytes());
    }
    rec(out, 72, 2, &d);
    text_para(out, 2, text, 0, 0, &[(0, 0)]);
}

/// A small but complete HWP 5.0 document; `flags` is the FileHeader property word.
fn hand_made_hwp(flags: u32) -> Vec<u8> {
    use base64::Engine as _;
    use std::io::Write;
    let png = base64::engine::general_purpose::STANDARD.decode(PNG).unwrap();

    let mut info = Vec::new();
    rec(&mut info, 16, 0, &[1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    // bin data 1, fonts: Hangul 1, Latin 1, others none; 2 border fills, 2 char shapes, 1 tab def,
    // 0 numberings, 0 bullets, 2 para shapes, 2 styles.
    rec(&mut info, 17, 0, &le(&[1, 1, 1, 0, 0, 0, 0, 0, 2, 2, 1, 0, 0, 2, 2, 0, 0, 0]));
    let mut bin = vec![0x01, 0x00, 0x01, 0x00];
    bin.extend(wstr("png"));
    rec(&mut info, 18, 1, &bin);
    for name in ["바탕", "Arial"] {
        let mut d = vec![0];
        d.extend(wstr(name));
        rec(&mut info, 19, 1, &d);
    }
    // Border fill 1: no lines; 2: solid lines and a yellow fill.
    let mut none = vec![0, 0];
    for _ in 0..5 {
        none.extend_from_slice(&[0, 0, 0, 0, 0, 0]);
    }
    none.extend(le(&[0, 0]));
    rec(&mut info, 20, 1, &none);
    let mut grid = vec![0, 0];
    for _ in 0..4 {
        grid.extend_from_slice(&[1, 1, 0, 0, 0, 0]);
    }
    grid.extend_from_slice(&[0, 0, 0, 0, 0, 0]);
    grid.extend(le(&[1, 0x0000_FFFF, 0x0099_9999, 0xFFFF_FFFF, 0]));
    rec(&mut info, 20, 1, &grid);
    // Char shape 0: 10 pt; 1: 12 pt bold italic underlined red.
    rec(&mut info, 21, 1, &char_shape(1000, 0, 0));
    rec(&mut info, 21, 1, &char_shape(1200, 0x1 | 0x2 | (1 << 2), 0x0000_00C0));
    rec(&mut info, 22, 1, &[0; 8]);
    // Para shape 0: justified 160 %; 1: centred, 20 pt left margin, 10 pt hanging, 6 pt before.
    rec(&mut info, 25, 1, &para_shape(0, 0, 0, 0, 160));
    rec(&mut info, 25, 1, &para_shape(3 << 2, 4000, -2000, 1200, 160));
    for (name, eng) in [("바탕글", "Normal"), ("개요 1", "Outline 1")] {
        let mut d = wstr(name);
        d.extend(wstr(eng));
        d.extend_from_slice(&[0, 0, 0x12, 0x04, 0, 0, 0, 0]);
        rec(&mut info, 26, 1, &d);
    }

    let mut body = Vec::new();
    // 1: section definition (landscape A4) and the text "Hello 굵게<tab>end" with 굵게 bold.
    let mut units = ctrl(2, b"secd");
    units.extend("Hello ".encode_utf16());
    let bold_at = units.len() as u32;
    units.extend("굵게".encode_utf16());
    let plain_at = units.len() as u32;
    units.extend_from_slice(&[9, 4000, 0, 0, 0, 0, 0, 9]);
    units.extend("end".encode_utf16());
    units.push(13);
    rec(&mut body, 66, 0, &para_header(units.len() as u32, 1 << 2 | 1 << 9, 1, 0, 3));
    rec(&mut body, 67, 1, &units_bytes(&units));
    rec(&mut body, 68, 1, &le(&[0, 0, bold_at, 1, plain_at, 0]));
    rec(&mut body, 71, 1, &le(&[u32::from_be_bytes(*b"secd"), 0]));
    rec(&mut body, 73, 2, &le(&[59528, 84188, 8504, 8504, 5668, 4252, 4252, 4252, 0, 1]));
    // 2: a heading.
    text_para(&mut body, 0, "Heading", 0, 1, &[(0, 0)]);
    // 3: a 2×2 table, the first row one merged cell with a yellow fill.
    let units = [ctrl(11, b"tbl "), vec![13]].concat();
    rec(&mut body, 66, 0, &para_header(units.len() as u32, 1 << 11, 0, 0, 1));
    rec(&mut body, 67, 1, &units_bytes(&units));
    rec(&mut body, 68, 1, &le(&[0, 0]));
    let mut obj = le(&[u32::from_be_bytes(*b"tbl "), 0x082A_2210, 0, 0, 28000, 2000, 0]);
    obj.extend_from_slice(&[0; 8]);
    obj.extend(le(&[1, 0]));
    rec(&mut body, 71, 1, &obj);
    // The caption's list comes before the TABLE record.
    rec(&mut body, 72, 2, &[1, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0]);
    text_para(&mut body, 2, "Table 1", 0, 0, &[(0, 0)]);
    let mut t = le(&[0x6]);
    for v in [2u16, 2, 0, 510, 510, 141, 141, 1, 2, 2] {
        t.extend_from_slice(&v.to_le_bytes());
    }
    rec(&mut body, 77, 2, &t);
    table_cell(&mut body, 0, 0, 2, 1, 2, "merged");
    table_cell(&mut body, 0, 1, 1, 1, 2, "left");
    table_cell(&mut body, 1, 1, 1, 1, 2, "right");
    // 4: a picture (bin data 1), 30 × 15 pt, in line with the text.
    let units = [ctrl(11, b"gso "), vec![13]].concat();
    rec(&mut body, 66, 0, &para_header(units.len() as u32, 1 << 11, 0, 0, 1));
    rec(&mut body, 67, 1, &units_bytes(&units));
    rec(&mut body, 68, 1, &le(&[0, 0]));
    let mut obj = le(&[u32::from_be_bytes(*b"gso "), 0x1, 0, 0, 3000, 1500, 0]);
    obj.extend_from_slice(&[0; 8]);
    obj.extend(le(&[2, 0]));
    obj.extend(wstr("a dot"));
    rec(&mut body, 71, 1, &obj);
    let pic = u32::from_be_bytes(*b"$pic");
    let mut shape = le(&[pic, pic, 0, 0]);
    shape.extend_from_slice(&[0, 0, 1, 0]);
    shape.extend(le(&[3000, 1500, 3000, 1500, 0]));
    rec(&mut body, 76, 2, &shape);
    let mut picture = vec![0; 71];
    picture.extend_from_slice(&1u16.to_le_bytes());
    picture.extend_from_slice(&[0; 9]);
    rec(&mut body, 85, 3, &picture);
    // 5: an unknown record between paragraphs is skipped.
    rec(&mut body, 0x3FF, 0, &[1, 2, 3]);
    text_para(&mut body, 0, "The end", 0, 0, &[(0, 0)]);

    let mut header = b"HWP Document File".to_vec();
    header.resize(32, 0);
    header.extend(le(&[0x0500_0300, flags]));
    header.resize(256, 0);
    let mut cfb = cfb::CompoundFile::create(std::io::Cursor::new(Vec::new())).unwrap();
    cfb.create_stream("/FileHeader").unwrap().write_all(&header).unwrap();
    cfb.create_stream("/DocInfo").unwrap().write_all(&deflate(&info)).unwrap();
    cfb.create_storage("/BodyText").unwrap();
    cfb.create_stream("/BodyText/Section0").unwrap().write_all(&deflate(&body)).unwrap();
    cfb.create_storage("/BinData").unwrap();
    cfb.create_stream("/BinData/BIN0001.png").unwrap().write_all(&deflate(&png)).unwrap();
    cfb.flush().unwrap();
    cfb.into_inner().into_inner()
}

#[test]
fn hwp_hand_made() {
    let bytes = hand_made_hwp(0x1);
    assert_eq!(detect("unnamed", &bytes), Kind::Hwp);
    let doc = import("hand.hwp", &bytes).unwrap();
    // Page: landscape A4, margins from HWPUNIT (top = top + header area).
    assert!((doc.page.width - 297.0).abs() < 0.1 && (doc.page.height - 210.0).abs() < 0.1, "{:?}", doc.page);
    assert!((doc.page.margin_left - 30.0).abs() < 0.05);
    assert!((doc.page.margin_top - 35.0).abs() < 0.05, "top {}", doc.page.margin_top);
    assert!((doc.page.header_distance - 20.0).abs() < 0.05);
    // Body font from the Normal style's Hangul face.
    assert_eq!(doc.look.font, "바탕");
    assert_eq!(doc.look.font_size, 10.0);

    let Block::Paragraph(first) = &doc.blocks[0] else { panic!("{:?}", doc.blocks[0]) };
    assert_eq!(first.plain(), "Hello 굵게\tend");
    assert_eq!(first.align, "center");
    assert_eq!((first.indent_left, first.indent_first), (30.0, -10.0));
    assert_eq!(first.space_before, Some(6.0));
    let hello = run_with(first, "Hello");
    // Latin text is set in the Latin face, which differs from the body's Hangul face.
    assert_eq!(hello.marks.font, "Arial");
    let bold = run_with(first, "굵게");
    assert!(bold.marks.bold && bold.marks.italic);
    assert_eq!(bold.marks.underline, "single");
    assert_eq!(bold.marks.color, "#c00000");
    assert_eq!(bold.marks.size, 12.0);
    assert!(bold.marks.font.is_empty(), "Hangul in the body font: {:?}", bold.marks);
    assert!(first.inlines.iter().any(|i| matches!(i, Inline::Tab)));

    let Block::Paragraph(heading) = &doc.blocks[1] else { panic!() };
    assert_eq!((heading.style.as_str(), heading.plain().as_str()), ("h1", "Heading"));

    let Block::Table(table) = &doc.blocks[2] else { panic!("{:?}", doc.blocks[2]) };
    assert_eq!(table.rows.len(), 2);
    assert_eq!(table.rows[0].cells.len(), 1);
    assert_eq!(table.rows[0].cells[0].colspan, 2);
    assert_eq!(table.rows[0].cells[0].shading, "#ffff00");
    assert_eq!(table.rows[0].cells[0].valign, "middle");
    assert_eq!(table.borders, "grid");
    assert_eq!(table.header_rows, 1);
    assert_eq!(table.caption, "Table 1");
    let cell_text: Vec<String> = table.rows.iter().flat_map(|r| r.cells.iter()).map(|c| if let Block::Paragraph(p) = &c.blocks[0] { p.plain() } else { String::new() }).collect();
    assert_eq!(cell_text, ["merged", "left", "right"]);

    // (The paragraph the table belongs to stays under it.)
    let Block::Paragraph(picture) = &doc.blocks[4] else { panic!() };
    let Some(Inline::Image(image)) = picture.inlines.first() else { panic!("{:?}", picture.inlines) };
    assert!(image.src.starts_with("data:image/png;base64,"));
    assert_eq!((image.width, image.height, image.alt.as_str()), (30.0, 15.0, "a dot"));
    assert_eq!(image.placement().0, "inline");

    let Block::Paragraph(last) = doc.blocks.last().unwrap() else { panic!() };
    assert_eq!(last.plain(), "The end");
    assert_eq!(doc.blocks.len(), 6);
}

#[test]
fn hwp_protected_documents_are_refused() {
    let encrypted = import("a.hwp", &hand_made_hwp(0x1 | 0x2)).unwrap_err();
    assert!(encrypted.contains("password"), "{encrypted}");
    // (One made for distribution opens: import/hwp_lock.rs. This one has no such text.)
    let rights = import("a.hwp", &hand_made_hwp(0x1 | 0x10)).unwrap_err();
    assert!(rights.contains("protected"), "{rights}");
}

#[test]
fn hwp_damaged_streams_are_not_fatal() {
    // A cut-off record list: what was read stays, the rest is dropped.
    let records = docscore::import::hwp::records(&[0x42, 0x00, 0x50, 0x01, 1, 2]);
    assert_eq!(records.len(), 1);
    assert_eq!(records[0].data, vec![1, 2]);
    assert!(import("a.hwp", b"\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1garbage").is_err());
}

// ───────────────────────── a hand-written HWPX package

const HEAD_NS: &str = r#"xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section""#;

fn hand_made_hwpx(with_mimetype: bool) -> Vec<u8> {
    use base64::Engine as _;
    use std::io::Write;
    let header = format!(
        r##"<?xml version="1.0" encoding="UTF-8"?><hh:head {HEAD_NS} version="1.4" secCnt="1"><hh:refList>
<hh:fontfaces itemCnt="2"><hh:fontface lang="HANGUL" fontCnt="2"><hh:font id="0" face="함초롬바탕" type="TTF"/><hh:font id="1" face="돋움" type="TTF"/></hh:fontface>
<hh:fontface lang="LATIN" fontCnt="1"><hh:font id="0" face="Times New Roman" type="TTF"/></hh:fontface></hh:fontfaces>
<hh:borderFills itemCnt="2"><hh:borderFill id="1"><hh:leftBorder type="NONE" width="0.1 mm" color="#000000"/></hh:borderFill>
<hh:borderFill id="2"><hh:leftBorder type="SOLID" width="0.12 mm" color="#000000"/><hc:fillBrush><hc:winBrush faceColor="#D9E2F3" hatchColor="#999999" alpha="0"/></hc:fillBrush></hh:borderFill></hh:borderFills>
<hh:charProperties itemCnt="3">
<hh:charPr id="0" height="1000" textColor="#000000" shadeColor="none"><hh:fontRef hangul="0" latin="0"/><hh:relSz hangul="100" latin="100"/><hh:underline type="NONE" shape="SOLID"/><hh:strikeout shape="NONE"/></hh:charPr>
<hh:charPr id="1" height="1600" textColor="#2E74B5" shadeColor="none"><hh:fontRef hangul="1" latin="0"/><hh:bold/></hh:charPr>
<hh:charPr id="2" height="1000" textColor="#000000" shadeColor="#FFFF00"><hh:fontRef hangul="0" latin="0"/><hh:italic/><hh:underline type="BOTTOM" shape="WAVE"/><hh:strikeout shape="SOLID"/><hh:supscript/></hh:charPr>
</hh:charProperties>
<hh:paraProperties itemCnt="2">
<hh:paraPr id="0"><hh:align horizontal="JUSTIFY"/><hh:heading type="NONE" idRef="0" level="0"/><hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar"><hh:margin><hc:intent value="0" unit="HWPUNIT"/><hc:left value="0" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="0" unit="HWPUNIT"/><hc:next value="0" unit="HWPUNIT"/></hh:margin><hh:lineSpacing type="PERCENT" value="160" unit="HWPUNIT"/></hp:case><hp:default><hh:margin><hc:intent value="0" unit="HWPUNIT"/><hc:left value="0" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="0" unit="HWPUNIT"/><hc:next value="0" unit="HWPUNIT"/></hh:margin><hh:lineSpacing type="PERCENT" value="160" unit="HWPUNIT"/></hp:default></hp:switch></hh:paraPr>
<hh:paraPr id="1"><hh:align horizontal="RIGHT"/><hh:heading type="BULLET" idRef="1" level="1"/><hh:breakSetting keepWithNext="1" keepLines="0" pageBreakBefore="0"/><hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar"><hh:margin><hc:intent value="-1000" unit="HWPUNIT"/><hc:left value="2000" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="600" unit="HWPUNIT"/><hc:next value="0" unit="HWPUNIT"/></hh:margin><hh:lineSpacing type="PERCENT" value="200" unit="HWPUNIT"/></hp:case></hp:switch></hh:paraPr>
</hh:paraProperties>
<hh:styles itemCnt="2"><hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0"/><hh:style id="1" type="PARA" name="개요 2" engName="Outline 2" paraPrIDRef="0" charPrIDRef="1" nextStyleIDRef="0"/></hh:styles>
</hh:refList></hh:head>"##
    );
    let section = format!(
        r##"<?xml version="1.0" encoding="UTF-8"?><hs:sec {HEAD_NS}>
<hp:p id="1" paraPrIDRef="0" styleIDRef="0" pageBreak="0"><hp:run charPrIDRef="0"><hp:secPr><hp:pagePr landscape="NARROWLY" width="59528" height="84188" gutterType="LEFT_ONLY"><hp:margin header="4252" footer="4252" gutter="0" left="8504" right="8504" top="5668" bottom="4252"/></hp:pagePr></hp:secPr><hp:ctrl><hp:colPr type="NEWSPAPER" colCount="2" sameGap="2268"/></hp:ctrl><hp:ctrl><hp:header id="1" applyPageType="BOTH"><hp:subList><hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:t>머리말 </hp:t><hp:ctrl><hp:autoNum num="1" numType="PAGE"/></hp:ctrl></hp:run></hp:p></hp:subList></hp:header></hp:ctrl><hp:ctrl><hp:footer id="2" applyPageType="EVEN"><hp:subList><hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:t>even footer</hp:t></hp:run></hp:p></hp:subList></hp:footer></hp:ctrl></hp:run><hp:run charPrIDRef="1"><hp:t>제목입니다</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0"/></hp:linesegarray></hp:p>
<hp:p id="2" paraPrIDRef="0" styleIDRef="1"><hp:run charPrIDRef="1"><hp:t>Second level</hp:t></hp:run></hp:p>
<hp:p id="3" paraPrIDRef="1" styleIDRef="0" pageBreak="1"><hp:run charPrIDRef="0"><hp:t>plain <hp:tab width="4000" leader="0" type="1"/>after tab<hp:lineBreak/>line two</hp:t></hp:run><hp:run charPrIDRef="2"><hp:t>marked</hp:t></hp:run><hp:run charPrIDRef="0"><hp:ctrl><hp:fieldBegin id="9" type="HYPERLINK"><hp:parameters cnt="2"><hp:stringParam name="Command">https\://example.com/a;1;0;0;</hp:stringParam></hp:parameters></hp:fieldBegin></hp:ctrl><hp:t>a link</hp:t><hp:ctrl><hp:fieldEnd beginIDRef="9"/></hp:ctrl><hp:t> note</hp:t><hp:ctrl><hp:footNote number="1"><hp:subList><hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:ctrl><hp:autoNum num="1" numType="FOOTNOTE"/></hp:ctrl><hp:t> 각주 내용</hp:t></hp:run></hp:p></hp:subList></hp:footNote></hp:ctrl></hp:run></hp:p>
<hp:p id="4" paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:tbl rowCnt="2" colCnt="2" borderFillIDRef="1" repeatHeader="1"><hp:sz width="20000" height="2000"/><hp:pos treatAsChar="0" horzAlign="CENTER"/><hp:caption side="BOTTOM"><hp:subList><hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:t>표 1. 예시</hp:t></hp:run></hp:p></hp:subList></hp:caption>
<hp:tr><hp:tc header="1" borderFillIDRef="2"><hp:subList vertAlign="BOTTOM"><hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:t>A1</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="0" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="2"/><hp:cellSz width="8000" height="2000"/></hp:tc><hp:tc header="1" borderFillIDRef="1"><hp:subList><hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:t>B1</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="1" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="12000" height="1000"/></hp:tc></hp:tr>
<hp:tr><hp:tc borderFillIDRef="1"><hp:subList><hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:t>B2</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="1" rowAddr="1"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="12000" height="1000"/></hp:tc></hp:tr></hp:tbl><hp:t/></hp:run></hp:p>
<hp:p id="5" paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:pic id="7" textWrap="SQUARE"><hp:curSz width="4000" height="2000"/><hc:img binaryItemIDRef="image7"/><hp:sz width="4000" height="2000"/><hp:pos treatAsChar="0" horzAlign="RIGHT"/><hp:shapeComment>그림 설명</hp:shapeComment></hp:pic><hp:t>beside</hp:t></hp:run></hp:p>
</hs:sec>"##
    );
    let hpf = r#"<?xml version="1.0" encoding="UTF-8"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf/"><opf:metadata><opf:title>손으로 쓴 문서</opf:title><opf:meta name="creator" content="text">홍길동</opf:meta></opf:metadata><opf:manifest><opf:item id="header" href="Contents/header.xml" media-type="application/xml"/><opf:item id="image7" href="BinData/image7.png" media-type="image/png" isEmbeded="1"/><opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/></opf:manifest><opf:spine><opf:itemref idref="header"/><opf:itemref idref="section0"/></opf:spine></opf:package>"#;
    let png = base64::engine::general_purpose::STANDARD.decode(PNG).unwrap();
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let deflated = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    if with_mimetype {
        zip.start_file("mimetype", stored).unwrap();
        zip.write_all(b"application/hwp+zip").unwrap();
    }
    for (name, data) in [("Contents/content.hpf", hpf.as_bytes()), ("Contents/header.xml", header.as_bytes()), ("Contents/section0.xml", section.as_bytes()), ("BinData/image7.png", &png)] {
        zip.start_file(name, deflated).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

#[test]
fn hwpx_hand_made() {
    let bytes = hand_made_hwpx(true);
    assert_eq!(detect("x.zip", &bytes), Kind::Hwpx);
    // Without the mimetype entry, Contents/header.xml still tells.
    assert_eq!(detect("x.zip", &hand_made_hwpx(false)), Kind::Hwpx);
    let doc = import("x.hwpx", &bytes).unwrap();
    assert_eq!(doc.meta.title, "손으로 쓴 문서");
    assert_eq!(doc.meta.author, "홍길동");
    assert!((doc.page.width - 297.0).abs() < 0.1, "landscape: {:?}", doc.page);
    assert_eq!(doc.page.columns, 2);
    assert!((doc.page.column_gap - 8.0).abs() < 0.05);
    assert_eq!(doc.look.font, "함초롬바탕");

    // A header with a page number and an even-page footer.
    let Block::Paragraph(h) = &doc.header[0] else { panic!() };
    assert_eq!(h.plain(), "머리말 ");
    assert!(h.inlines.iter().any(|i| matches!(i, Inline::Field { field } if field == "page")));
    assert!(doc.different_odd_even);
    assert!(matches!(&doc.even_footer[0], Block::Paragraph(p) if p.plain() == "even footer"));

    let Block::Paragraph(first) = &doc.blocks[0] else { panic!() };
    let title = run_with(first, "제목입니다");
    assert!(title.marks.bold);
    assert_eq!((title.marks.size, title.marks.color.as_str(), title.marks.font.as_str()), (16.0, "#2e74b5", "돋움"));
    let Block::Paragraph(second) = &doc.blocks[1] else { panic!() };
    assert_eq!(second.style, "h2");
    // Style h2's look carries the character shape: the run keeps only its Latin face.
    assert_eq!(run_with(second, "Second").marks, Marks { font: "Times New Roman".into(), ..Default::default() });
    let h2 = doc.styles.iter().find(|s| s.id == "h2").unwrap();
    assert_eq!((h2.size, h2.bold, h2.font.as_str()), (16.0, Some(true), "돋움"));

    assert!(matches!(doc.blocks[2], Block::PageBreak));
    let Block::Paragraph(third) = &doc.blocks[3] else { panic!("{:?}", doc.blocks[3]) };
    assert_eq!(third.align, "right");
    assert!(third.keep_with_next);
    // The unit-aware branch holds HWPUNIT (100 per point): left 20 pt, hanging 10 pt, 6 pt before.
    assert_eq!((third.indent_left, third.indent_first), (30.0, -10.0));
    assert_eq!(third.space_before, Some(6.0));
    assert!(third.line_height.is_some());
    assert_eq!(third.list.as_ref().map(|l| (l.ordered, l.level)), Some((false, 1)));
    assert_eq!(third.plain(), "plain \tafter tab\nline twomarkeda link note");
    let marked = run_with(third, "marked");
    assert!(marked.marks.italic && marked.marks.strike && marked.marks.sup);
    assert_eq!((marked.marks.underline.as_str(), marked.marks.highlight.as_str()), ("wavy", "#ffff00"));
    assert_eq!(run_with(third, "a link").marks.link, "https://example.com/a");
    assert!(run_with(third, " note").marks.link.is_empty());
    assert!(third.inlines.iter().any(|i| matches!(i, Inline::Note { endnote: false, .. })));
    assert!(matches!(&doc.footnotes[0].blocks[0], Block::Paragraph(p) if p.plain() == "각주 내용"));

    let Block::Table(table) = &doc.blocks[4] else { panic!("{:?}", doc.blocks[4]) };
    assert_eq!(table.align, "center");
    assert_eq!(table.caption, "표 1. 예시");
    assert_eq!(table.header_rows, 1);
    assert_eq!(table.widths, vec![80.0, 120.0]);
    assert_eq!(table.rows[0].cells[0].rowspan, 2);
    assert_eq!(table.rows[0].cells[0].shading, "#d9e2f3");
    assert_eq!(table.rows[0].cells[0].valign, "bottom");
    assert_eq!(table.rows[1].cells.len(), 1);
    assert_eq!(table.borders, "grid");
    let grid = table.grid();
    assert!(grid[1][0].is_none() && grid[1][1].is_some());

    let Block::Paragraph(pic) = &doc.blocks[6] else { panic!() };
    let Some(Inline::Image(image)) = pic.inlines.first() else { panic!("{:?}", pic.inlines) };
    assert_eq!((image.width, image.height, image.alt.as_str()), (40.0, 20.0, "그림 설명"));
    assert_eq!(image.placement(), ("square", "right"));
    assert_eq!(pic.plain(), "beside");
}
