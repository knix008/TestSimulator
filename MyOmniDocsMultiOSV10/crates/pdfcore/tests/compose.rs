//! Pages laid out by the word processor, written as a PDF with real text (`pdf.compose`).
use base64::Engine as _;
use serde_json::{json, Value};

fn call(method: &str, args: Value) -> Value {
    pdfcore::call(method, &args).unwrap_or_else(|e| panic!("{method}: {e}"))
}
fn open(pdf: &str) -> (u64, Value) {
    let doc = call("pdf.open", json!({ "name": "a.pdf", "data": pdf }));
    (doc["id"].as_u64().unwrap(), doc)
}
fn texts(id: u64) -> Vec<String> {
    call("pdf.toText", json!({ "id": id })).as_array().unwrap().iter().map(|t| t.as_str().unwrap().to_string()).collect()
}
fn raw(pdf: &str) -> Vec<u8> {
    base64::engine::general_purpose::STANDARD.decode(pdf).unwrap()
}

/// A font file of this computer with Hangul, added as the browser adds one; None: there is none.
fn font() -> Option<String> {
    let files = ["C:/Windows/Fonts/malgun.ttf", "/System/Library/Fonts/Supplemental/AppleGothic.ttf", "/usr/share/fonts/truetype/nanum/NanumGothic.ttf", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"];
    let data = files.iter().find_map(|f| std::fs::read(f).ok())?;
    let faces = call("pdf.fontAdd", json!({ "data": base64::engine::general_purpose::STANDARD.encode(data), "text": "가" }));
    faces["faces"][0].as_str().map(String::from)
}

#[test]
fn words_are_text_with_the_fonts_embedded() {
    let Some(face) = font() else {
        eprintln!("no font with Hangul here: skipped");
        return;
    };
    assert_eq!(call("pdf.fontCover", json!({ "faces": [face], "text": "Ab 가나\u{10FFFD}" }))["missing"], "\u{10FFFD}");
    let line = |y: f64, words: Value, font: usize| json!({ "op": "text", "font": font, "size": 12, "color": "#203040", "y": y, "words": words });
    let pdf = call(
        "pdf.compose",
        json!({
            "fonts": [{ "faces": [face] }, { "faces": [face], "bold": true, "italic": true }],
            "pages": [
                { "width": 595, "height": 842, "ops": [
                    line(100.0, json!([["Dear", 72, 26], ["홍길동", 110, 36], ["님,", 160, 18]]), 0),
                    line(130.0, json!([["Bold", 72, 30], ["기울임", 120, 35]]), 1),
                ] },
                { "width": 420, "height": 595, "ops": [line(80.0, json!([["둘째", 40, 24], ["쪽", 70, 12]]), 0)] },
            ],
            "meta": { "title": "편지" }, "lang": "ko",
        }),
    );
    let pdf = pdf.as_str().unwrap();
    let (id, doc) = open(pdf);
    assert_eq!(doc["pages"].as_array().unwrap().len(), 2);
    let t = texts(id);
    assert!(t[0].contains("Dear 홍길동 님,") && t[0].contains("Bold 기울임"), "{t:?}");
    assert!(t[1].contains("둘째 쪽"), "{t:?}");
    let bytes = raw(pdf);
    let has = |s: &str| bytes.windows(s.len()).any(|w| w == s.as_bytes());
    assert!(has("/FontFile2") || has("/FontFile3"), "the font is not embedded");
    assert!(bytes.len() < 400_000, "only the glyphs used are embedded: {} bytes", bytes.len());
    // A word stands where the layout put it.
    let items = call("pdf.text", json!({ "id": id, "page": 0 }));
    let second = &items["items"][1];
    assert_eq!(second["str"], "Bold 기울임", "{items}");
    let end = second["x"].as_f64().unwrap() + second["w"].as_f64().unwrap();
    assert!((second["x"].as_f64().unwrap() - 72.0).abs() < 0.1 && (end - 155.0).abs() < 4.0, "{items}");
    assert_eq!(items["items"].as_array().unwrap().len(), 2, "letters made bolder are one text: {items}");
}

#[test]
fn hidden_text_links_bookmarks_and_pictures() {
    let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    let pdf = call(
        "pdf.compose",
        json!({
            "images": [{ "data": png, "kind": "png" }],
            "pages": [
                { "width": 595, "height": 842, "ops": [
                    { "op": "rect", "x": 10, "y": 10, "w": 100, "h": 50, "fill": "#ff0000", "alpha": 0.5 },
                    { "op": "rect", "x": 10, "y": 80, "w": 100, "h": 50, "stroke": "#0000ff", "line": 1, "round": 6 },
                    { "op": "ellipse", "x": 10, "y": 150, "w": 6, "h": 6, "fill": "#000000" },
                    { "op": "line", "x1": 0, "y1": 200, "x2": 100, "y2": 200, "w": 1, "color": "#333333", "dash": "dotted" },
                    { "op": "image", "image": 0, "x": 72, "y": 300, "w": 100, "h": 80 },
                    { "op": "text", "hidden": true, "size": 14, "y": 320, "words": [["그림", 72, 30], ["속", 110, 14], ["글자", 130, 28]] },
                ], "links": [{ "x": 72, "y": 300, "w": 100, "h": 80, "uri": "https://example.com/a?b=1" }, { "x": 72, "y": 400, "w": 50, "h": 20, "page": 1, "top": 100 }] },
                { "width": 595, "height": 842, "ops": [] },
            ],
            "outline": [{ "title": "첫째", "level": 1, "page": 0, "top": 10 }, { "title": "안쪽", "level": 2, "page": 1, "top": 20 }, { "title": "둘째", "level": 1, "page": 1, "top": 30 }],
        }),
    );
    let (id, _) = open(pdf.as_str().unwrap());
    assert!(texts(id)[0].contains("그림 속 글자"), "{:?}", texts(id));
    let outline = call("pdf.outline", json!({ "id": id }));
    assert_eq!(outline[0]["title"], "첫째");
    assert_eq!(outline[0]["children"][0]["title"], "안쪽");
    assert_eq!(outline[0]["children"][0]["page"], 1);
    assert_eq!(outline[1]["title"], "둘째");
    let links = call("pdf.annots", json!({ "id": id })).to_string();
    assert!(links.contains("https://example.com/a?b=1"), "{links}");
    assert!(!call("pdf.images", json!({ "id": id, "page": 0 })).as_array().unwrap().is_empty());
}

#[test]
fn mistakes_are_told() {
    assert!(pdfcore::call("pdf.compose", &json!({})).is_err());
    assert!(pdfcore::call("pdf.compose", &json!({ "pages": [{ "width": 10, "height": 10, "ops": [{ "op": "image", "image": 3 }] }] })).is_err());
    assert!(pdfcore::call("pdf.compose", &json!({ "pages": [{ "width": 10, "height": 10, "ops": [{ "op": "spiral" }] }] })).is_err());
}
