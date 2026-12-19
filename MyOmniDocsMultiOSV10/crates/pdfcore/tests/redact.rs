//! Redaction: what is under the marks is gone from the file, not only covered.
mod common;
use common::*;
use serde_json::{json, Value};

fn bytes(id: u32) -> Vec<u8> {
    unb64(&call("pdf.bytes", json!({ "id": id })))
}

/// Every stream of the file unpacked, so nothing can hide in a compressed one.
fn opened(data: &[u8]) -> Vec<u8> {
    use std::io::Read as _;
    let mut out = data.to_vec();
    let mut i = 0;
    while let Some(p) = data[i..].windows(6).position(|w| w == b"stream") {
        let s = i + p + 6;
        let s = s + data[s..].iter().take_while(|c| matches!(c, b'\r' | b'\n')).count();
        let mut v = Vec::new();
        let _ = flate2::read::ZlibDecoder::new(&data[s..]).read_to_end(&mut v);
        out.extend_from_slice(&v);
        i = s;
    }
    out
}

fn has(data: &[u8], s: &str) -> bool {
    data.windows(s.len()).any(|w| w == s.as_bytes())
}

fn text_of(id: u32, page: usize) -> String {
    let t = call("pdf.toText", json!({ "id": id }));
    t[page].as_str().unwrap().to_string()
}

fn word_rect(id: u32, page: usize, word: &str) -> Value {
    let hits = call("pdf.search", json!({ "id": id, "query": word }));
    hits.as_array().unwrap().iter().find(|h| h["page"] == page).expect(word)["rects"].clone()
}

#[test]
fn only_the_words_under_the_box_go() {
    let (id, _) = open(&sample(2, false));
    let r = word_rect(id, 0, "Target");
    let before = word_rect(id, 0, "word.");
    edit(id, json!([{ "op": "redact", "page": 0, "rects": r }]));
    let t = text_of(id, 0);
    assert!(!t.contains("Target"), "{t}");
    assert!(t.contains("Second line with") && t.contains("word.") && t.contains("Hello World"), "{t}");
    assert!(text_of(id, 1).contains("Target"));
    // The box is drawn, and the words beside it stand where they stood.
    let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 2.0 })));
    let box_ = scale_rect(rect(&r[0]), 2.0);
    assert!(img.dark(box_) as f64 > box_[2] * box_[3] * 0.9);
    let after = word_rect(id, 0, "word.");
    assert!((rect(&after[0])[0] - rect(&before[0])[0]).abs() < 0.1);
}

#[test]
fn the_old_words_are_not_in_the_file() {
    let (id, _) = open(&sample(1, false));
    let r = word_rect(id, 0, "Hello");
    edit(id, json!([{ "op": "redact", "page": 0, "rects": r, "label": "gone", "fill": "#336699" }]));
    let b = opened(&bytes(id));
    assert!(!has(&b, "Hello") && has(&b, "World"));
    assert!(text_of(id, 0).contains("gone"));
}

fn page_with(content: &str, res: &str, more: &[Vec<u8>], page_extra: &str) -> Vec<u8> {
    let mut b = vec![
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        b"<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>".to_vec(),
        format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] {page_extra} /Contents 4 0 R /Resources << /Font << /F1 6 0 R >> {res} >> >>").into_bytes(),
        stream("", content.as_bytes()),
        format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 6 0 R >> {res} >> >>").into_bytes(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_vec(),
    ];
    b.extend_from_slice(more);
    assemble(&b, "")
}

#[test]
fn a_shared_form_is_cleaned_for_one_page_only() {
    let form = stream("/Type /XObject /Subtype /Form /BBox [0 0 400 100] /Resources << /Font << /F1 6 0 R >> >>", b"BT /F1 20 Tf 10 40 Td (Account 12345 shared) Tj ET");
    let data = page_with("q 1 0 0 1 100 500 cm /Fm Do Q", "/XObject << /Fm 7 0 R >>", &[form], "");
    let (id, _) = open(&data);
    let r = word_rect(id, 0, "12345");
    edit(id, json!([{ "op": "redact", "page": 0, "rects": r }]));
    assert!(!text_of(id, 0).contains("12345"));
    assert!(text_of(id, 0).contains("Account") && text_of(id, 0).contains("shared"));
    assert!(text_of(id, 1).contains("12345"));
}

#[test]
fn part_of_a_picture_is_painted_over_in_its_pixels() {
    // 4×4 grey picture, all mid-grey, drawn 200×200 at (100, 300).
    let im = stream("/Type /XObject /Subtype /Image /Width 40 /Height 40 /ColorSpace /DeviceGray /BitsPerComponent 8", &vec![200u8; 1600]);
    let data = page_with("q 200 0 0 200 100 300 cm /Im Do Q", "/XObject << /Im 7 0 R >>", &[im], "");
    let (id, _) = open(&data);
    // The top left quarter (view space: y from the top, page 800 high).
    edit(id, json!([{ "op": "redact", "page": 0, "rects": [[100, 300, 100, 100]], "fill": "none" }]));
    let images = call("pdf.images", json!({ "id": id, "page": 0 }));
    assert_eq!(images.as_array().unwrap().len(), 1);
    let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0 })));
    assert_eq!(img.px(150, 350)[0], 255, "cleared");
    assert!(img.px(250, 450)[0] < 220, "kept");
}

#[test]
fn turned_pages() {
    for rot in [90, 180, 270] {
        let data = page_with("BT /F1 20 Tf 100 400 Td (Name Secretword end) Tj ET", "", &[], &format!("/Rotate {rot}"));
        let (id, _) = open(&data);
        let r = word_rect(id, 0, "Secretword");
        edit(id, json!([{ "op": "redact", "page": 0, "rects": r }]));
        let t = text_of(id, 0);
        assert!(!t.contains("Secret") && t.contains("Name") && t.contains("end"), "{rot}: {t}");
    }
}

#[test]
fn marks_are_notes_until_they_are_applied() {
    let (id, _) = open(&sample(2, false));
    let r = word_rect(id, 0, "Target");
    edit(id, json!([{ "op": "addAnnot", "annot": { "type": "redact", "page": 0, "quads": r, "fill": "#000000", "label": "X", "labelColor": "#ffffff", "contents": "" } }]));
    let a = call("pdf.annots", json!({ "id": id }));
    assert_eq!(a[0]["type"], "redact");
    assert_eq!((&a[0]["fill"], &a[0]["label"]), (&json!("#000000"), &json!("X")));
    assert!(text_of(id, 0).contains("Target"));
    edit(id, json!([{ "op": "applyRedactions" }]));
    assert!(!text_of(id, 0).contains("Target"));
    assert_eq!(call("pdf.annots", json!({ "id": id })), json!([]));
    assert!(pdfcore::call("pdf.edit", &json!({ "id": id, "ops": [{ "op": "applyRedactions" }] })).is_err());
}

#[test]
fn an_undone_redaction_comes_back_and_the_redacted_file_has_no_trace() {
    let (id, _) = open(&sample(1, false));
    let s = call("pdf.snapshot", json!({ "id": id }))["snapshot"].clone();
    edit(id, json!([{ "op": "redact", "page": 0, "rects": word_rect(id, 0, "Target") }]));
    assert!(!has(&opened(&bytes(id)), "Target"));
    let back = call("pdf.restore", json!({ "id": id, "snapshot": s }));
    assert_eq!(back["samePages"], false);
    assert!(text_of(id, 0).contains("Target"));
}

#[test]
fn hidden_text_goes_with_sanitize() {
    let data = page_with("BT /F1 20 Tf 100 400 Td (Seen) Tj ET BT 3 Tr /F1 20 Tf 100 300 Td (Unseen) Tj ET", "", &[], "");
    let (id, _) = open(&data);
    let scan = call("pdf.sanitizeScan", json!({ "id": id }));
    assert!(scan["hiddenText"].as_u64().unwrap() > 0, "{scan}");
    edit(id, json!([{ "op": "sanitize", "hiddenText": true }]));
    let t = text_of(id, 0);
    assert!(t.contains("Seen") && !t.contains("Unseen"), "{t}");
}
