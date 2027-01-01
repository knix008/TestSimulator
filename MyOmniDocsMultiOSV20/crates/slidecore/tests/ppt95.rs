//! The 1995 binary format: a small file put together here, as the format lays its records out.

use slidecore::model::Fill;
use std::io::{Cursor, Write};

fn rec(kind: u16, container: bool, inst: u32, data: &[u8]) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend(kind.to_le_bytes());
    b.extend([0, 0]);
    b.extend(if container { [0xFF, 0xFF, 0, 0] } else { [0; 4] });
    b.extend((data.len() as u32).to_le_bytes());
    b.extend(inst.to_le_bytes());
    b.extend(data);
    b
}
fn ints(v: &[i32]) -> Vec<u8> {
    v.iter().flat_map(|n| n.to_le_bytes()).collect()
}
fn place(b: [i32; 4]) -> Vec<u8> {
    rec(3009, false, 0, &[ints(&[-3, 0, 0]), ints(&b), ints(&[0, -3, 1])].concat())
}
/// No line and no fill, or a line of scheme colour 1 and a fill.
fn look(fill: Option<[u8; 4]>) -> Vec<u8> {
    let mut d = [0u8; 56];
    d[4..8].copy_from_slice(&[0, 0, 0, 1]);
    match fill {
        Some(c) => d[20..24].copy_from_slice(&c),
        None => (d[0], d[12]) = (1, 1),
    }
    rec(3005, false, 0, &d)
}
fn runs(inst: u32, kind: u32, list: &[(u32, Vec<u8>)]) -> Vec<u8> {
    let d: Vec<u8> = list.iter().flat_map(|(n, look)| [ints(&[*n as i32, kind as i32, 0, look.len() as i32, inst as i32]), look.clone()].concat()).collect();
    rec(2028, true, inst, &rec(2030, false, inst, &d))
}
fn letters(font: u16, size: u16, style: u8, color: [u8; 4]) -> Vec<u8> {
    let mut d = vec![0u8; 24];
    d[0..2].copy_from_slice(&font.to_le_bytes());
    d[4..6].copy_from_slice(&size.to_le_bytes());
    d[8] = style;
    d[10..14].copy_from_slice(&color);
    d
}
fn para(bullet: bool, level: u8, align: u8) -> Vec<u8> {
    let mut d = vec![0u8; 52];
    d[0] = u8::from(bullet);
    d[2..6].copy_from_slice(&[0, 0, 0, 1]);
    d[6] = b'n';
    d[8] = 1;
    d[12] = 100;
    (d[24], d[28], d[32]) = (level, align, 100);
    d
}
fn text(t: &[u8], letters: &[(u32, Vec<u8>)], paras: &[(u32, Vec<u8>)]) -> Vec<u8> {
    let parts = [rec(2030, false, 53, t), runs(47, 4066, letters), runs(48, 4067, paras)].concat();
    rec(4001, true, 30, &rec(4002, true, 0, &rec(4064, true, 0, &parts)))
}

/// The record stream and the words beside it as a file.
fn file(doc: &[u8], words: &[u8]) -> Vec<u8> {
    let mut cfb = cfb::CompoundFile::create(Cursor::new(Vec::new())).unwrap();
    for (name, data) in [("/PowerPoint Document", doc), ("/Text_Content", words)] {
        cfb.create_stream(name).unwrap().write_all(data).unwrap();
    }
    cfb.flush().unwrap();
    cfb.into_inner().into_inner()
}

/// A drawing of QuickDraw: a box.
fn pict() -> Vec<u8> {
    let words = |v: &[u16]| v.iter().flat_map(|n| n.to_be_bytes()).collect::<Vec<u8>>();
    [words(&[0, 0, 0, 40, 60]), vec![0x11, 1, 0x31], words(&[5, 5, 20, 30]), vec![0xFF]].concat()
}

/// The records of a presentation with one slide of everything.
fn sample() -> Vec<u8> {
    let font = |name: &str, charset: u8| {
        let mut d = vec![0u8; 60];
        d[23] = charset;
        d[28..28 + name.len()].copy_from_slice(name.as_bytes());
        rec(4022, true, 9, &rec(4023, false, 0, &d))
    };
    let scheme = rec(1012, true, 0, &rec(2031, false, 0, &[ints(&[8]), vec![255, 255, 240, 0, 1, 2, 3, 0, 0, 0, 0, 0, 10, 20, 30, 0, 0, 200, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]].concat()));
    let title = [rec(3011, false, 0, &[12, 0, 0, 0, 0, 0, 0, 0]), place([-1824, -1668, 2688, -948]), look(None), text(b"Caf\xe9", &[(5, letters(0, 40, 1, [0, 0, 0, 3]))], &[(5, para(false, 0, 1))])].concat();
    let body = [place([0, 0, 800, 800]), look(Some([0, 0, 0, 4])), text(b"One\r\xb0\xa1", &[(4, letters(0, 24, 0, [255, 0, 0, 0xFE])), (3, letters(2, 24, 2, [0, 0, 0, 1]))], &[(4, para(true, 0, 0)), (3, para(false, 2, 0))])].concat();
    let line = [rec(3007, false, 0, &[0, 4]), rec(3015, false, 0, &ints(&[800, 0, 0, 400])), look(None).iter().copied().enumerate().map(|(i, b)| if i == 16 { 0 } else { b }).collect()].concat();
    let points: Vec<u8> = [3u16.to_le_bytes().to_vec(), ints(&[0, 0, 80, 0, 0, 0])].concat();
    let outline = [rec(3017, false, 0, &ints(&[0, 0, 80, 80, 0, 0, 80, 80, 3, 0])), look(Some([1, 2, 3, 0xFE])), rec(3035, false, 0, &points)].concat();
    let group = [rec(3002, false, 0, &ints(&[2])), rec(2000, true, 15, &[rec(3008, true, 19, &[place([80, 80, 160, 160]), look(Some([9, 9, 9, 0xFE]))].concat()), rec(3008, true, 19, &[place([160, 160, 240, 400]), look(Some([9, 9, 9, 0xFE]))].concat())].concat())].concat();
    let picture = [rec(3009, false, 0, &[ints(&[1, 0, 0]), ints(&[0, 0, 400, 400]), ints(&[0, -3, 1])].concat()), look(None)].concat();
    let drawing = rec(3000, true, 20, &[rec(3010, true, 19, &title), rec(3008, true, 19, &body), rec(3014, true, 19, &line), rec(3016, true, 19, &outline), rec(3001, true, 19, &group), rec(3008, true, 19, &picture)].concat());
    let back = rec(3008, true, 28, &[place([-2880, -2160, 2880, 2160]), look(Some([0, 0, 0, 0]))].concat());
    let slide = rec(1006, true, 16, &[rec(1007, false, 0, &ints(&[256, 4])), scheme, back, drawing].concat());
    // Notes that stand apart: the place for them, and a number.
    let said = [rec(3011, false, 0, &[14, 0, 0, 0, 1, 0, 0, 0]), place([0, 0, 800, 800]), look(None), text(b"Say this", &[], &[])].concat();
    let number = [rec(3011, false, 0, &[8, 0, 0, 0, 1, 0, 0, 0]), place([0, 0, 80, 80]), look(None), text(b"7", &[], &[])].concat();
    let notes = rec(1008, true, 37, &[rec(1009, false, 0, &ints(&[256])), rec(3000, true, 20, &[rec(3010, true, 19, &number), rec(3010, true, 19, &said)].concat())].concat());
    let store = rec(2006, true, 23, &[rec(4028, true, 9, &rec(4099, false, 0, b"nothing")), rec(4028, true, 9, &rec(4037, true, 9, &rec(4034, false, 0, &pict())))].concat());
    let parts = [rec(1001, false, 0, &ints(&[5760, 4320])), font("Arial", 0), font("Monotype Sorts", 2), font("Batang", 129), store, rec(2000, true, 12, &notes), rec(2000, true, 10, &[rec(2001, false, 0, &ints(&[1])), slide].concat())].concat();
    rec(3, true, 0, &rec(1000, true, 0, &parts))
}

#[test]
fn a_presentation_of_the_1995_format_opens() {
    let p = slidecore::import("old.ppt", &file(&sample(), b"")).expect("reads");
    assert_eq!((p.width, p.height, p.slides.len()), (720.0, 540.0, 1));
    let s = &p.slides[0];
    assert!(matches!(&s.background, Some(Fill::Solid { color, .. }) if color == "#fffff0"), "{:?}", s.background);
    assert_eq!(s.elements.iter().map(|e| e.kind.as_str()).collect::<Vec<_>>(), ["text", "shape", "line", "shape", "group", "image"]);
    assert_eq!(s.notes, "Say this");
    assert_eq!(slidecore::util::picture_file(s.elements[5].src.as_deref().unwrap()).unwrap(), ("image/x-pict".to_string(), pict()));
    assert_eq!(s.elements[2].arrow.as_ref().map(|a| (a.head.as_str(), a.tail.as_str())), Some(("triangle", "none")));
    let t = s.elements[0].text.as_ref().unwrap();
    let r = &t.paragraphs[0].runs[0];
    assert_eq!((s.elements[0].placeholder.as_deref(), r.text.as_str(), r.font.as_str(), r.size, r.bold, r.color.as_str()), (Some("title"), "Café", "Arial", 40.0, true, "#0a141e"));
    assert_eq!((s.elements[0].x, s.elements[0].y, t.paragraphs[0].align.as_str()), (132.0, 61.5, "center"));
    let t = s.elements[1].text.as_ref().unwrap();
    assert_eq!(t.paragraphs.iter().map(|p| (p.plain(), p.level)).collect::<Vec<_>>(), [("One".to_string(), 0), ("가".to_string(), 2)]);
    assert_eq!(t.paragraphs[0].bullet.as_ref().map(|b| b.char.as_str()), Some("■"));
    assert!(matches!(&s.elements[1].fill, Some(Fill::Solid { color, .. }) if color == "#00c800"));
    assert!(s.elements[2].flip_h && !s.elements[2].flip_v);
    assert!(s.elements[3].custom.as_ref().is_some_and(|c| c.path == "M0 0 L80 0 L0 0 Z"), "{:?}", s.elements[3].custom);
    assert_eq!(s.elements[4].children.len(), 2);
    assert_eq!((s.elements[4].w, s.elements[4].h), (20.0, 40.0));
}

/// Damaged files: whatever is read is whole in itself, and nothing stops the program.
#[test]
fn damaged_files_of_the_1995_format_do_no_harm() {
    let doc = sample();
    // Cut short: the slide is there as far as the file goes.
    let mut slides = 0;
    for end in (40..doc.len()).step_by(61) {
        if let Ok(p) = slidecore::import("old.ppt", &file(&doc[..end], b"")) {
            slides += p.slides.len();
        }
    }
    assert!(slides > 30, "{slides}");
    let mut seed = 5u32;
    let mut dice = |n: usize| {
        seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345);
        (seed >> 8) as usize % n
    };
    for _ in 0..1500 {
        let mut bad = doc.clone();
        for _ in 0..1 + dice(4) {
            let at = dice(bad.len());
            bad[at] = [0, 0xFF, 0x7F, 0x80, 1, dice(256) as u8][dice(6)];
        }
        let _ = slidecore::import("old.ppt", &file(&bad, b""));
    }
    // Nothing but the words is left.
    let empty = rec(3, true, 0, &rec(1000, true, 0, &rec(1001, false, 0, &ints(&[5760, 4320]))));
    let p = slidecore::import("old.ppt", &file(&empty, b"First\rSecond")).expect("the words");
    assert_eq!(p.slides[0].elements[0].plain_text(), "First\nSecond");
}

/// A public file (the path in PPT95_FILE), looked at whole.
#[test]
#[ignore]
fn a_public_file_opens() {
    let path = std::env::var("PPT95_FILE").expect("PPT95_FILE");
    let p = slidecore::import("old.ppt", &std::fs::read(path).unwrap()).expect("reads");
    if let Ok(out) = std::env::var("PPT95_OUT") {
        std::fs::write(out, serde_json::to_vec(&p).unwrap()).unwrap();
    }
    println!("{} slides, {} elements", p.slides.len(), p.slides.iter().map(|s| s.elements.len()).sum::<usize>());
    assert!(!p.slides.is_empty());
}
