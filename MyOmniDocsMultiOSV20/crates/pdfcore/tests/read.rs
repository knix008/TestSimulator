mod common;
use common::*;
use serde_json::json;

#[test]
fn open_info_meta_outline() {
    let (id, doc) = open(&sample(3, false));
    assert_eq!(doc["pages"].as_array().unwrap().len(), 3);
    assert_eq!(doc["pages"][0]["width"], 612.0);
    assert_eq!(doc["pages"][0]["height"], 792.0);
    assert_eq!(doc["pages"][0]["rotation"], 0);
    assert_eq!(doc["meta"]["title"], "Sample Title");
    assert_eq!(doc["meta"]["author"], "Tester");
    assert_eq!(doc["meta"]["created"], "2024-01-02T03:04:05+09:00");
    assert_eq!(doc["encrypted"], false);
    assert_eq!(doc["version"], "1.7");
    let outline = call("pdf.outline", json!({ "id": id }));
    let o = outline.as_array().unwrap();
    assert_eq!(o.len(), 3);
    assert_eq!(o[1]["title"], "Chapter 2");
    assert_eq!(o[1]["page"], 1);
    assert_eq!(doc["outline"], outline);
    let info = call("pdf.info", json!({ "id": id }));
    assert_eq!(info["id"], id);
    assert_eq!(call("pdf.close", json!({ "id": id })), json!(null));
    assert!(pdfcore::call("pdf.info", &json!({ "id": id })).is_err());
}

#[test]
fn bad_input_errors() {
    assert_eq!(pdfcore::call("pdf.open", &json!({ "data": b64(b"not a pdf at all") })).unwrap_err(), "invalid PDF");
    assert!(pdfcore::call("pdf.nope", &json!({})).unwrap_err().contains("unknown method"));
    let (id, _) = open(&sample(1, false));
    assert!(pdfcore::call("pdf.render", &json!({ "id": id, "page": 5, "scale": 1 })).is_err());
}

#[test]
fn render_has_text_pixels() {
    let (id, _) = open(&sample(1, false));
    let r = call("pdf.render", json!({ "id": id, "page": 0, "scale": 2.0, "annots": true }));
    assert_eq!(r["width"], 1224);
    assert_eq!(r["height"], 1584);
    let img = decode_png(&r);
    // "Hello World" baseline at y=700 (92 from the top), 24pt.
    let text = scale_rect([72.0, 70.0, 130.0, 26.0], 2.0);
    assert!(img.dark(text) > 300, "text pixels: {}", img.dark(text));
    // Blank margin stays white.
    assert_eq!(img.dark(scale_rect([300.0, 300.0, 200.0, 100.0], 2.0)), 0);
    assert_eq!(img.px(5, 5), [255, 255, 255, 255]);
    let t = call("pdf.thumb", json!({ "id": id, "page": 0, "width": 120 }));
    assert_eq!(t["width"], 120);
    assert!(t["height"].as_u64().unwrap() >= 154 && t["height"].as_u64().unwrap() <= 156);
}

#[test]
fn text_positions() {
    let (id, _) = open(&sample(2, false));
    let items = call("pdf.text", json!({ "id": id, "page": 0 }));
    let hello = find_item(&items, "Hello World").expect("hello item");
    assert_eq!(hello["str"], "Hello World");
    assert_eq!(hello["dir"], "ltr");
    assert!((hello["size"].as_f64().unwrap() - 24.0).abs() < 0.01);
    let r = item_rect(hello);
    assert!((r[0] - 72.0).abs() < 0.5, "x {r:?}");
    // Box spans 0.8 em above to 0.2 em below the baseline (92 from the top).
    assert!((r[1] - (92.0 - 19.2)).abs() < 0.5, "y {r:?}");
    assert!((r[3] - 24.0).abs() < 0.5, "h {r:?}");
    // Width from the standard metrics: "Hello World" = 5167 units.
    assert!((r[2] - 5.167 * 24.0).abs() < 2.0, "w {r:?}");
    let all: Vec<&str> = items["items"].as_array().unwrap().iter().map(|i| i["str"].as_str().unwrap()).collect();
    assert_eq!(all, ["Hello World", "The quick brown fox jumps over the lazy dog.", "Second line with Target word.", "Page 1"]);
    let pages = call("pdf.toText", json!({ "id": id }));
    assert_eq!(pages.as_array().unwrap().len(), 2);
    assert_eq!(
        pages[1],
        "Hello World\nThe quick brown fox jumps over the lazy dog.\nSecond line with Target word.\nPage 2"
    );
}

#[test]
fn cid_font_with_to_unicode() {
    let (id, _) = open(&sample(1, true));
    let items = call("pdf.text", json!({ "id": id, "page": 0 }));
    let k = find_item(&items, "한글").unwrap_or_else(|| panic!("no Korean run in {items}"));
    assert_eq!(k["str"], "한글");
    let r = item_rect(k);
    assert!((r[0] - 72.0).abs() < 0.5);
    // Baseline 560 -> 232 from the top; 20pt.
    assert!((r[1] - (232.0 - 16.0)).abs() < 0.5, "{r:?}");
    let s = call("pdf.search", json!({ "id": id, "query": "글", "matchCase": false, "wholeWord": false }));
    assert_eq!(s.as_array().unwrap().len(), 1);
    let rr = rect(&s[0]["rects"][0]);
    assert!(rr[0] > 80.0 && rr[0] < 100.0, "{rr:?}");
}

#[test]
fn search_options() {
    let (id, _) = open(&sample(3, false));
    let q = |query: &str, mc: bool, ww: bool| {
        call("pdf.search", json!({ "id": id, "query": query, "matchCase": mc, "wholeWord": ww }))
    };
    let r = q("target", false, false);
    assert_eq!(r.as_array().unwrap().len(), 3);
    assert_eq!(r[2]["page"], 2);
    assert!(r[0]["snippet"].as_str().unwrap().contains("Target word"));
    let rr = rect(&r[0]["rects"][0]);
    // "Second line with " precedes the match on the line at baseline 630 (162 from the top).
    assert!(rr[0] > 150.0 && rr[0] < 175.0, "{rr:?}");
    assert!((rr[1] - (162.0 - 9.6)).abs() < 0.5, "{rr:?}");
    // With a pattern: the same place, several letters at once, ends of lines, and a pattern that is wrong.
    let re = |query: &str, ww: bool| pdfcore::call("pdf.search", &json!({ "id": id, "query": query, "regex": true, "wholeWord": ww }));
    let p = re(r"t\w+et", false).unwrap();
    assert_eq!(p.as_array().unwrap().len(), 3);
    assert_eq!((&p[0]["rects"], &p[0]["snippet"]), (&r[0]["rects"], &r[0]["snippet"]));
    assert_eq!(re("^second", false).unwrap().as_array().unwrap().len(), 3);
    assert_eq!(re("targe", true).unwrap().as_array().unwrap().len(), 0);
    assert!(re("(", false).is_err());
    assert_eq!(q("target", true, false).as_array().unwrap().len(), 0);
    assert_eq!(q("Target", true, false).as_array().unwrap().len(), 3);
    assert_eq!(q("arg", false, false).as_array().unwrap().len(), 3);
    assert_eq!(q("arg", false, true).as_array().unwrap().len(), 0);
    assert_eq!(q("fox   jumps", false, true).as_array().unwrap().len(), 3);
    assert_eq!(q("Page 2", false, true).as_array().unwrap().len(), 1);
    // A match that crosses lines yields one rect per line.
    let cross = q("dog. Second", false, false);
    assert_eq!(cross.as_array().unwrap().len(), 3);
    assert_eq!(cross[0]["rects"].as_array().unwrap().len(), 2);
}

#[test]
fn encrypted_open() {
    let data = encrypted("user");
    assert_eq!(pdfcore::call("pdf.open", &json!({ "data": b64(&data) })).unwrap_err(), "password");
    assert_eq!(
        pdfcore::call("pdf.open", &json!({ "data": b64(&data), "password": "wrong" })).unwrap_err(),
        "password"
    );
    for pw in ["user", "owner"] {
        let doc = call("pdf.open", json!({ "data": b64(&data), "password": pw }));
        let id = doc["id"].as_u64().unwrap();
        assert_eq!(doc["encrypted"], true);
        assert_eq!(doc["meta"]["title"], "Locked Title");
        let items = call("pdf.text", json!({ "id": id, "page": 0 }));
        assert!(find_item(&items, "Secret Text").is_some(), "{items}");
        // The saved bytes are decrypted and open without a password.
        let bytes = unb64(&call("pdf.bytes", json!({ "id": id })));
        let (id2, d2) = open(&bytes);
        assert_eq!(d2["encrypted"], false);
        assert_eq!(d2["meta"]["title"], "Locked Title");
        assert!(find_item(&call("pdf.text", json!({ "id": id2, "page": 0 })), "Secret").is_some());
    }
    // A file with only an owner password opens without one.
    let open_file = encrypted("");
    let doc = call("pdf.open", json!({ "data": b64(&open_file) }));
    assert_eq!(doc["encrypted"], true);
}
