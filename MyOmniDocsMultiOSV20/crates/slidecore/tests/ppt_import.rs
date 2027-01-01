//! A legacy binary presentation built record by record, then imported.
use slidecore::model::*;
use std::io::Write;

fn rec(ver: u16, inst: u16, kind: u16, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&(ver | (inst << 4)).to_le_bytes());
    out.extend_from_slice(&kind.to_le_bytes());
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(data);
    out
}
fn container(kind: u16, inst: u16, parts: &[Vec<u8>]) -> Vec<u8> {
    rec(0x0F, inst, kind, &parts.concat())
}
fn u32s(v: &[u32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}
fn utf16(s: &str) -> Vec<u8> {
    s.encode_utf16().flat_map(|u| u.to_le_bytes()).collect()
}
fn text_header(kind: u32) -> Vec<u8> {
    rec(0, 0, 0x0F9F, &u32s(&[kind]))
}
fn chars(s: &str) -> Vec<u8> {
    rec(0, 0, 0x0FA0, &utf16(s))
}
/// Master units (1/576 inch) from points.
fn m(v: i32) -> u32 {
    (v * 8) as u32
}
fn anchor(x: i32, y: i32, w: i32, h: i32) -> Vec<u8> {
    // Top, left, right, bottom.
    rec(0, 0, 0xF010, &u32s(&[m(y), m(x), m(x + w), m(y + h)]))
}
fn fsp(spt: u16, flags: u32) -> Vec<u8> {
    rec(2, spt, 0xF00A, &u32s(&[1024, flags | 0x0A00]))
}
fn opt(props: &[(u16, u32)]) -> Vec<u8> {
    let data: Vec<u8> = props.iter().flat_map(|(id, v)| id.to_le_bytes().into_iter().chain(v.to_le_bytes())).collect();
    rec(3, props.len() as u16, 0xF00B, &data)
}
fn placeholder(kind: u8) -> Vec<u8> {
    container(0xF011, 0, &[rec(0, 0, 0x0BC3, &[0, 0, 0, 0, kind, 0, 0, 0])])
}

fn build() -> Vec<u8> {
    let png = [
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1F, 0x15, 0xC4, 0x89, 0, 0, 0, 0x0D, 0x49, 0x44, 0x41, 0x54, 0x78, 0xDA, 0x63, 0xFC, 0xCF, 0xC0, 0xF0, 0x1F, 0, 0x05, 0x05, 0x02, 0, 0x5F, 0xC8, 0xF1, 0xD2, 0, 0, 0, 0,
        0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
    ];
    // The pictures stream: one PNG blip (16-byte uid + tag byte + data).
    let mut blip = vec![0u8; 17];
    blip.extend_from_slice(&png);
    let pictures = rec(0, 0x6E0, 0xF01E, &blip);
    let mut fbse = vec![6u8, 6];
    fbse.extend_from_slice(&[0; 16]);
    fbse.extend_from_slice(&[0, 0]);
    fbse.extend_from_slice(&u32s(&[pictures.len() as u32, 1, 0]));
    fbse.extend_from_slice(&[0, 0, 0, 0]);
    let drawing_group = container(0x040B, 0, &[container(0xF000, 0, &[container(0xF001, 1, &[rec(2, 6, 0xF007, &fbse)])])]);

    let mut font = utf16("Arial");
    font.resize(68, 0);
    let environment = container(0x03F2, 0, &[container(0x07D5, 0, &[rec(0, 0, 0x0FB7, &font)])]);
    // Body style: paragraph 1 level 0, paragraph 2 level 1; "One" bold, the rest 20 pt.
    let mut style = Vec::new();
    style.extend_from_slice(&u32s(&[4]));
    style.extend_from_slice(&0u16.to_le_bytes());
    style.extend_from_slice(&u32s(&[0]));
    style.extend_from_slice(&u32s(&[4]));
    style.extend_from_slice(&1u16.to_le_bytes());
    style.extend_from_slice(&u32s(&[0]));
    style.extend_from_slice(&u32s(&[3, 0x1]));
    style.extend_from_slice(&1u16.to_le_bytes());
    style.extend_from_slice(&u32s(&[5, 0x20000]));
    style.extend_from_slice(&20u16.to_le_bytes());
    let slide_list = container(
        0x0FF0,
        0,
        &[rec(0, 0, 0x03F3, &u32s(&[2, 0, 2, 256, 0])), text_header(0), chars("Hello"), text_header(1), chars("One\rTwo"), rec(0, 0, 0x0FA1, &style)],
    );
    let notes_list = container(0x0FF0, 2, &[rec(0, 0, 0x03F3, &u32s(&[3, 0, 0, 256, 0]))]);
    let document = container(0x03E8, 0, &[rec(1, 0, 0x03E9, &u32s(&[m(960), m(540), 0, 0, 0, 0, 0, 0, 0, 0])), environment, drawing_group, slide_list, notes_list]);

    let shapes = [
        container(0xF004, 0, &[fsp(0, 0x05)]),
        container(0xF004, 0, &[fsp(1, 0), anchor(60, 30, 840, 90), placeholder(13), container(0xF00D, 0, &[rec(0, 0, 0x0F9E, &u32s(&[0]))])]),
        container(0xF004, 0, &[fsp(1, 0), anchor(60, 140, 840, 300), placeholder(14), container(0xF00D, 0, &[rec(0, 0, 0x0F9E, &u32s(&[1]))])]),
        container(0xF004, 0, &[fsp(3, 0x40), opt(&[(0x0004, 30 << 16), (0x0181, 0x0000FF), (0x01BF, 0x100010), (0x01FF, 0x80000)]), anchor(700, 400, 100, 80)]),
        container(0xF004, 0, &[fsp(20, 0), opt(&[(0x01C0, 0x00FF00), (0x01CB, 38100), (0x01D1, 1), (0x01FF, 0x80008)]), anchor(100, 460, 300, 0)]),
        container(0xF004, 0, &[fsp(75, 0), opt(&[(0x0104, 1)]), anchor(500, 400, 64, 64)]),
        container(0xF004, 0, &[fsp(202, 0), anchor(100, 480, 300, 30), container(0xF00D, 0, &[text_header(4), chars("A note box")])]),
    ];
    let drawing = container(0x040C, 0, &[container(0xF002, 0, &[container(0xF003, 0, &shapes)])]);
    let slide = container(0x03EE, 0, &[rec(2, 0, 0x03EF, &u32s(&[1, 0, 0, 0])), drawing]);
    let notes_drawing = container(
        0x040C,
        0,
        &[container(0xF002, 0, &[container(0xF003, 0, &[container(0xF004, 0, &[fsp(1, 0), anchor(10, 10, 100, 100), container(0xF00D, 0, &[text_header(2), chars("Speak slowly")])])])])],
    );
    let notes = container(0x03F0, 0, &[notes_drawing]);

    let mut stream = Vec::new();
    let doc_at = stream.len() as u32;
    stream.extend(document);
    let slide_at = stream.len() as u32;
    stream.extend(slide);
    let notes_at = stream.len() as u32;
    stream.extend(notes);
    let dir_at = stream.len() as u32;
    stream.extend(rec(0, 0, 0x1772, &u32s(&[1 | (3 << 20), doc_at, slide_at, notes_at])));
    let edit_at = stream.len() as u32;
    stream.extend(rec(0, 0, 0x0FF5, &u32s(&[256, 0x0300_0000, 0, dir_at, 1, 4, 0])));
    let mut current = rec(0, 0, 0x0FF6, &u32s(&[20, 0xE391C05F, edit_at, 0, 0]));
    current.truncate(28);

    let mut file = cfb::CompoundFile::create(std::io::Cursor::new(Vec::new())).unwrap();
    file.create_stream("/Presentation Document").unwrap().write_all(&stream).unwrap();
    file.create_stream("/Current User").unwrap().write_all(&current).unwrap();
    file.create_stream("/Pictures").unwrap().write_all(&pictures).unwrap();
    file.flush().unwrap();
    file.into_inner().into_inner()
}

#[test]
fn legacy_binary_slides_import() {
    let p = slidecore::import("old.ppt", &build()).unwrap();
    assert_eq!((p.width, p.height), (960.0, 540.0));
    assert_eq!(p.slides.len(), 1);
    let s = &p.slides[0];
    assert_eq!(s.layout, "titleContent");
    assert_eq!(s.notes, "Speak slowly");
    let title = s.elements.iter().find(|e| e.placeholder.as_deref() == Some("title")).unwrap();
    assert_eq!(title.plain_text(), "Hello");
    assert_eq!((title.x, title.y, title.w, title.h), (60.0, 30.0, 840.0, 90.0));
    let body = s.elements.iter().find(|e| e.placeholder.as_deref() == Some("body")).unwrap();
    let paras = &body.text.as_ref().unwrap().paragraphs;
    assert_eq!(paras.len(), 2);
    assert_eq!((paras[0].plain(), paras[1].plain()), ("One".into(), "Two".into()));
    assert_eq!(paras[1].level, 1);
    assert!(paras[0].bullet.is_some());
    assert!(paras[0].runs[0].bold);
    assert_eq!(paras[1].runs[0].size, 20.0);
    let ellipse = s.elements.iter().find(|e| e.shape.as_deref() == Some("ellipse")).unwrap();
    // Stored as 30 with one flip: the binary format turns the angle the other way.
    assert_eq!(ellipse.rot, 330.0);
    assert!(ellipse.flip_h);
    assert_eq!(ellipse.fill, Some(Fill::solid("#ff0000")));
    let line = s.elements.iter().find(|e| e.kind == "line").unwrap();
    assert_eq!(line.line.as_ref().unwrap().color, "#00ff00");
    assert_eq!(line.line.as_ref().unwrap().width, 3.0);
    assert_eq!(line.arrow.as_ref().unwrap().head, "triangle");
    let img = s.elements.iter().find(|e| e.kind == "image").unwrap();
    assert!(img.src.as_ref().unwrap().starts_with("data:image/png;base64,"));
    let note = s.elements.iter().find(|e| e.plain_text() == "A note box").unwrap();
    assert_eq!(note.kind, "text");
    // And it converts onwards.
    let back = slidecore::import("new.pptx", &slidecore::export(&p, "pptx").unwrap()).unwrap();
    assert_eq!(back.slides[0].elements.len(), s.elements.len());
}

#[test]
fn broken_legacy_files_fail_cleanly() {
    let mut bytes = build();
    bytes.truncate(1200);
    assert!(slidecore::import("bad.ppt", &bytes).is_err());
    assert!(slidecore::import("bad.ppt", &[0xD0, 0xCF, 0x11, 0xE0, 0, 0]).is_err());
}
