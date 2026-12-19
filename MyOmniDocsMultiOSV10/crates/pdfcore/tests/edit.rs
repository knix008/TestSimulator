mod common;
use common::*;
use serde_json::{json, Value};

fn reopen(id: u32) -> (u32, Value) {
    open(&unb64(&call("pdf.bytes", json!({ "id": id }))))
}

fn page_texts(id: u32) -> Vec<String> {
    call("pdf.toText", json!({ "id": id })).as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_string()).collect()
}

fn last_line(s: &str) -> &str {
    s.lines().last().unwrap()
}

#[test]
fn rotate_keeps_text_and_pixels_aligned() {
    for angle in [90, 180, 270] {
        let (id, _) = open(&sample(2, false));
        let doc = edit(id, json!([{ "op": "rotate", "pages": [0], "angle": angle }]));
        let p = &doc["pages"][0];
        assert_eq!(p["rotation"], angle);
        let (w, h) = if angle == 180 { (612.0, 792.0) } else { (792.0, 612.0) };
        assert_eq!(p["width"], w);
        assert_eq!(p["height"], h);
        assert_eq!(doc["pages"][1]["rotation"], 0);
        let items = call("pdf.text", json!({ "id": id, "page": 0 }));
        let hello = find_item(&items, "Hello World").unwrap();
        let r = item_rect(hello);
        let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0 })));
        assert_eq!((img.w as f64, img.h as f64), (w, h));
        let inside = img.dark(r);
        assert!(inside > 150, "angle {angle}: {inside} dark pixels in {r:?}");
        // Vertical runs on 90/270 pages.
        if angle != 180 {
            assert!(r[3] > r[2], "rotated box should be tall: {r:?}");
        }
        // Rotation accumulates and survives save + reopen.
        let doc = edit(id, json!([{ "op": "rotate", "pages": [0], "angle": 90 }]));
        let (_, d2) = reopen(id);
        assert_eq!(d2["pages"][0]["rotation"], doc["pages"][0]["rotation"]);
        assert_eq!(doc["pages"][0]["rotation"], (angle + 90) % 360);
    }
}

#[test]
fn delete_reorder_duplicate_blank() {
    let (id, _) = open(&sample(4, false));
    let doc = edit(id, json!([{ "op": "delete", "pages": [1] }]));
    assert_eq!(doc["pages"].as_array().unwrap().len(), 3);
    let t = page_texts(id);
    assert_eq!(t.iter().map(|s| last_line(s)).collect::<Vec<_>>(), ["Page 1", "Page 3", "Page 4"]);
    // The outline entry of the deleted page goes with it.
    let o = call("pdf.outline", json!({ "id": id }));
    assert_eq!((&o[1]["title"], &o[1]["page"]), (&json!("Chapter 3"), &json!(1)));
    assert_eq!(o.as_array().unwrap().len(), 3);

    edit(id, json!([{ "op": "reorder", "order": [2, 0, 1] }]));
    let t = page_texts(id);
    assert_eq!(t.iter().map(|s| last_line(s)).collect::<Vec<_>>(), ["Page 4", "Page 1", "Page 3"]);
    assert!(pdfcore::call("pdf.edit", &json!({ "id": id, "ops": [{ "op": "reorder", "order": [0, 0, 1] }] })).is_err());

    let doc = edit(id, json!([{ "op": "duplicate", "page": 1 }, { "op": "insertBlank", "at": 0, "width": 300, "height": 400 }]));
    let pages = doc["pages"].as_array().unwrap();
    assert_eq!(pages.len(), 5);
    assert_eq!((pages[0]["width"].as_f64(), pages[0]["height"].as_f64()), (Some(300.0), Some(400.0)));
    let t = page_texts(id);
    assert_eq!(t[0], "");
    assert_eq!(t[1..].iter().map(|s| last_line(s)).collect::<Vec<_>>(), ["Page 4", "Page 1", "Page 1", "Page 3"]);

    // Everything survives a save and reopen.
    let (id2, d2) = reopen(id);
    assert_eq!(d2["pages"].as_array().unwrap().len(), 5);
    assert_eq!(page_texts(id2), t);

    // Deleting every page is refused and leaves the document untouched.
    assert!(pdfcore::call("pdf.edit", &json!({ "id": id, "ops": [{ "op": "delete", "pages": [0, 1, 2, 3, 4] }] })).is_err());
    assert_eq!(call("pdf.info", json!({ "id": id }))["pages"].as_array().unwrap().len(), 5);
}

#[test]
fn insert_pdf_merge_split_extract() {
    let a = sample(2, false);
    let b = sample(3, true);
    let (id, _) = open(&a);
    let doc = edit(id, json!([{ "op": "insertPdf", "at": 1, "data": b64(&b), "pages": [2, 0] }]));
    assert_eq!(doc["pages"].as_array().unwrap().len(), 4);
    let t = page_texts(id);
    assert_eq!(t.iter().map(|s| last_line(s)).collect::<Vec<_>>(), ["Page 1", "Page 3", "한글", "Page 2"]);

    let merged = unb64(&call("pdf.merge", json!({ "files": [b64(&a), b64(&b), b64(&a)] })));
    let (mid, md) = open(&merged);
    assert_eq!(md["pages"].as_array().unwrap().len(), 7);
    assert_eq!(last_line(&page_texts(mid)[6]), "Page 2");

    let parts = call("pdf.split", json!({ "id": mid, "ranges": [[0, 1], [2, 4], [5, 6]] }));
    let counts: Vec<usize> = parts
        .as_array()
        .unwrap()
        .iter()
        .map(|p| open(&unb64(p)).1["pages"].as_array().unwrap().len())
        .collect();
    assert_eq!(counts, [2, 3, 2]);
    assert!(pdfcore::call("pdf.split", &json!({ "id": mid, "ranges": [[3, 9]] })).is_err());

    let ex = unb64(&call("pdf.extract", json!({ "id": mid, "pages": [4, 0] })));
    let (eid, ed) = open(&ex);
    assert_eq!(ed["pages"].as_array().unwrap().len(), 2);
    let t = page_texts(eid);
    assert_eq!(last_line(&t[0]), "Page 3");
    assert_eq!(last_line(&t[1]), "Page 1");
    // Extracted files carry only what they need.
    assert!(ex.len() < merged.len());
}

#[test]
fn crop_meta_watermark_numbers_redact() {
    let (id, _) = open(&sample(3, false));
    let doc = edit(
        id,
        json!([
            { "op": "crop", "pages": [0], "box": [50, 50, 400, 300] },
            { "op": "setMeta", "meta": { "title": "새 제목", "author": "", "subject": "Subj", "modified": "2026-12-18T09:30:00+09:00" } },
        ]),
    );
    assert_eq!(doc["pages"][0]["width"], 400.0);
    assert_eq!(doc["pages"][0]["height"], 300.0);
    assert_eq!(doc["meta"]["title"], "새 제목");
    assert_eq!(doc["meta"]["author"], "");
    assert_eq!(doc["meta"]["subject"], "Subj");
    assert_eq!(doc["meta"]["modified"], "2026-12-18T09:30:00+09:00");
    // Text positions follow the crop box: "Hello World" was at x=72, top 72.8.
    let hello = item_rect(find_item(&call("pdf.text", json!({ "id": id, "page": 0 })), "Hello").unwrap());
    assert!((hello[0] - 22.0).abs() < 0.5 && (hello[1] - 22.8).abs() < 0.5, "{hello:?}");

    edit(
        id,
        json!([
            { "op": "watermark", "text": "DRAFT", "size": 72, "color": "#ff0000", "opacity": 0.5, "angle": 45, "pages": [1, 2] },
            { "op": "pageNumbers", "format": "{n} / {total}", "position": "bottomRight", "size": 10, "start": 1 },
            { "op": "redact", "page": 2, "rects": [[72, 60, 200, 40]] },
        ]),
    );
    let t = page_texts(id);
    assert!(!t[0].contains("DRAFT"));
    assert!(t[1].contains("DRAFT") && t[2].contains("DRAFT"));
    assert!(t[0].contains("1 / 3") && t[2].contains("3 / 3"), "{t:?}");
    let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 1, "scale": 1.0 })));
    // Semi-transparent red over the page centre.
    let reddish = img.count([256.0, 346.0, 100.0, 100.0], |p| p[0] > 200 && p[1] < 190 && p[2] < 190);
    assert!(reddish > 200, "watermark pixels: {reddish}");
    // Page number at the bottom right.
    assert!(img.dark([500.0, 760.0, 112.0, 32.0]) > 20);
    // The redaction box is solid black.
    let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 2, "scale": 1.0 })));
    let black = img.count([75.0, 63.0, 194.0, 34.0], |p| p[0] < 10 && p[1] < 10 && p[2] < 10);
    assert_eq!(black, 194 * 34);
    let (id2, d2) = reopen(id);
    assert_eq!(d2["meta"]["title"], "새 제목");
    assert_eq!(page_texts(id2), t);
}

#[test]
fn watermark_on_rotated_page_is_centered() {
    let (id, _) = open(&sample(1, false));
    edit(
        id,
        json!([
            { "op": "rotate", "pages": [0], "angle": 90 },
            { "op": "watermark", "text": "MID", "size": 40, "color": "#000000", "opacity": 1, "angle": 0 },
        ]),
    );
    let items = call("pdf.text", json!({ "id": id, "page": 0 }));
    let r = item_rect(find_item(&items, "MID").unwrap());
    // Horizontal in the view, centred on the 792x612 page.
    assert!(r[2] > r[3], "{r:?}");
    assert!(((r[0] + r[2] / 2.0) - 396.0).abs() < 2.0 && ((r[1] + r[3] / 2.0) - 306.0).abs() < 6.0, "{r:?}");
}

#[test]
fn from_images() {
    // PNG with alpha: left half opaque blue, right half transparent.
    let (w, h) = (40u32, 20u32);
    let mut rgba = Vec::new();
    for _y in 0..h {
        for x in 0..w {
            rgba.extend_from_slice(if x < w / 2 { &[0, 0, 255, 255] } else { &[255, 0, 0, 0] });
        }
    }
    let mut png_bytes = Vec::new();
    {
        let mut e = png::Encoder::new(&mut png_bytes, w, h);
        e.set_color(png::ColorType::Rgba);
        e.set_depth(png::BitDepth::Eight);
        e.write_header().unwrap().write_image_data(&rgba).unwrap();
    }
    // JPEG: solid green.
    let mut jpg = Vec::new();
    let rgb: Vec<u8> = (0..32 * 16).flat_map(|_| [0u8, 200, 0]).collect();
    jpeg_encoder::Encoder::new(&mut jpg, 90).encode(&rgb, 32, 16, jpeg_encoder::ColorType::Rgb).unwrap();

    let pdf = unb64(&call(
        "pdf.fromImages",
        json!({ "pages": [
            { "data": b64(&png_bytes), "kind": "png", "width": 400, "height": 200 },
            { "data": b64(&jpg), "kind": "jpeg", "width": 320, "height": 160 },
        ] }),
    ));
    // The JPEG is embedded as is.
    assert!(pdf.windows(jpg.len()).any(|win| win == jpg.as_slice()));
    let (id, doc) = open(&pdf);
    assert_eq!(doc["pages"].as_array().unwrap().len(), 2);
    assert_eq!(doc["pages"][0]["width"], 400.0);
    assert_eq!(doc["pages"][1]["height"], 160.0);
    let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0 })));
    assert_eq!(img.px(100, 100)[..3], [0, 0, 255]);
    // The transparent half shows the white page.
    assert_eq!(img.px(300, 100)[..3], [255, 255, 255]);
    let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 1, "scale": 1.0 })));
    let p = img.px(160, 80);
    assert!(p[0] < 40 && p[1] > 160 && p[2] < 40, "{p:?}");
    assert!(pdfcore::call("pdf.fromImages", &json!({ "pages": [{ "data": b64(b"nope"), "kind": "jpeg" }] })).is_err());
}

#[test]
fn edit_is_atomic() {
    let (id, _) = open(&sample(2, false));
    let before = call("pdf.bytes", json!({ "id": id }));
    let err = pdfcore::call(
        "pdf.edit",
        &json!({ "id": id, "ops": [{ "op": "rotate", "pages": [0], "angle": 90 }, { "op": "bogus" }] }),
    )
    .unwrap_err();
    assert!(err.contains("op 1"), "{err}");
    assert_eq!(call("pdf.bytes", json!({ "id": id })), before);
    assert_eq!(call("pdf.info", json!({ "id": id }))["pages"][0]["rotation"], 0);
}
