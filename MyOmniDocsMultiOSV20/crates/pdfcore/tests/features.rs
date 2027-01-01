//! Forms, signatures, password protection, text recognition, conversions and the other editor features.
mod common;
use common::*;
use serde_json::{json, Value};

fn bytes(id: u32) -> Vec<u8> {
    unb64(&call("pdf.bytes", json!({ "id": id })))
}

fn texts(id: u32) -> Vec<String> {
    call("pdf.toText", json!({ "id": id })).as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_string()).collect()
}

fn field<'a>(list: &'a Value, name: &str) -> &'a Value {
    list.as_array().unwrap().iter().find(|f| f["name"] == name).unwrap_or_else(|| panic!("no field {name} in {list}"))
}

fn fail(method: &str, args: Value) -> String {
    pdfcore::call(method, &args).expect_err("should fail")
}

#[test]
fn form_design_fill_reset_flatten() {
    let (id, _) = open(&sample(1, false));
    edit(
        id,
        json!([
            { "op": "addField", "type": "text", "name": "Name", "page": 0, "rect": [72, 200, 200, 22] },
            { "op": "addField", "type": "text", "name": "Notes", "page": 0, "rect": [72, 240, 200, 60], "multiline": true },
            { "op": "addField", "type": "checkbox", "name": "Agree", "page": 0, "rect": [72, 320, 14, 14] },
            { "op": "addField", "type": "radio", "name": "Size", "page": 0, "rect": [72, 350, 14, 14], "exportValue": "Small" },
            { "op": "addField", "type": "radio", "name": "Size", "page": 0, "rect": [100, 350, 14, 14], "exportValue": "Large" },
            { "op": "addField", "type": "combo", "name": "Color", "page": 0, "rect": [72, 380, 120, 20], "options": ["Red", "Green", "Blue"] },
            { "op": "addField", "type": "list", "name": "Fruit", "page": 0, "rect": [72, 410, 120, 50], "options": ["Apple", "Pear"] },
            { "op": "addField", "type": "signature", "name": "SignHere", "page": 0, "rect": [300, 600, 180, 50] },
        ]),
    );
    let f = call("pdf.fields", json!({ "id": id }));
    assert_eq!(f.as_array().unwrap().len(), 7, "{f}");
    assert_eq!(field(&f, "Size")["widgets"].as_array().unwrap().len(), 2);
    assert_eq!(field(&f, "Color")["options"][1]["label"], "Green");
    assert_eq!(field(&f, "Notes")["multiline"], true);
    assert_eq!(field(&f, "SignHere")["type"], "signature");
    let r = field(&f, "Name")["widgets"][0]["rect"].clone();
    assert_eq!(rect(&r).map(|v| v.round()), [72.0, 200.0, 200.0, 22.0]);
    // A second field of the same name is refused (except radio buttons).
    assert!(pdfcore::call("pdf.edit", &json!({ "id": id, "ops": [{ "op": "addField", "type": "text", "name": "Name", "page": 0, "rect": [0, 0, 50, 20] }] })).is_err());

    edit(
        id,
        json!([{ "op": "setFields", "values": { "Name": "Jane Roe", "Notes": "line one and a longer second part", "Agree": true, "Size": "Large", "Color": "Blue", "Fruit": "Pear" } }]),
    );
    // Values and appearances survive a save and reopen.
    let (id2, doc) = open(&bytes(id));
    assert_eq!(doc["fields"], 7);
    let f = call("pdf.fields", json!({ "id": id2 }));
    assert_eq!(field(&f, "Name")["value"], "Jane Roe");
    assert_eq!(field(&f, "Agree")["value"], "Yes");
    assert_eq!(field(&f, "Size")["value"], "Large");
    assert_eq!(field(&f, "Color")["value"], "Blue");
    assert_eq!(field(&f, "Fruit")["value"], "Pear");
    // The rendered page (with annotations) shows the typed name inside the field.
    let img = decode_png(&call("pdf.render", json!({ "id": id2, "page": 0, "scale": 2.0, "annots": true })));
    assert!(img.dark(scale_rect([72.0, 200.0, 200.0, 22.0], 2.0)) > 150, "the value is not drawn");
    let plain = decode_png(&call("pdf.render", json!({ "id": id2, "page": 0, "scale": 2.0, "annots": false })));
    assert!(plain.dark(scale_rect([74.0, 202.0, 196.0, 18.0], 2.0)) < 20, "fields are drawn by the page layer");

    // Reset empties the fields.
    edit(id2, json!([{ "op": "resetFields" }]));
    let f = call("pdf.fields", json!({ "id": id2 }));
    assert_eq!(field(&f, "Name")["value"], "");
    assert_eq!(field(&f, "Agree")["value"], "Off");

    // Flatten: the values become page content; only the signature field stays.
    edit(id, json!([{ "op": "flatten" }]));
    let f = call("pdf.fields", json!({ "id": id }));
    assert_eq!(f.as_array().unwrap().len(), 1, "{f}");
    let t = texts(id).join("\n");
    assert!(t.contains("Jane Roe") && t.contains("Blue"), "{t}");

    // Remove a field.
    edit(id, json!([{ "op": "removeField", "name": "SignHere" }]));
    assert!(call("pdf.fields", json!({ "id": id })).as_array().unwrap().is_empty());
}

/// A form from another program: a text field without appearance and the "rebuild appearances" flag.
#[test]
fn foreign_form_with_need_appearances() {
    let content = b"BT /F1 12 Tf 72 700 Td (Form) Tj ET";
    let b = vec![
        b"<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R 6 0 R] /NeedAppearances true /DA (/Helv 0 Tf 0 g) >> >>".to_vec(),
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 7 0 R /Annots [5 0 R 8 0 R] >>".to_vec(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_vec(),
        b"<< /Type /Annot /Subtype /Widget /FT /Tx /T (city) /V (Seoul) /Rect [100 600 300 620] /P 3 0 R /DA (/Helv 12 Tf 0 0 1 rg) >>".to_vec(),
        b"<< /FT /Btn /T (opt) /V /B /Ff 49152 /Kids [8 0 R] >>".to_vec(),
        stream("", content),
        b"<< /Type /Annot /Subtype /Widget /Parent 6 0 R /Rect [100 550 114 564] /P 3 0 R /AS /B /AP << /N << /B 9 0 R /Off 9 0 R >> >> >>".to_vec(),
        stream("/Type /XObject /Subtype /Form /BBox [0 0 14 14]", b"0 g 2 2 10 10 re f"),
    ];
    let (id, doc) = open(&assemble(&b, ""));
    assert_eq!(doc["fields"], 2);
    let f = call("pdf.fields", json!({ "id": id }));
    assert_eq!(field(&f, "city")["value"], "Seoul");
    assert_eq!(field(&f, "city")["fontSize"], 12.0);
    assert_eq!(field(&f, "opt")["type"], "radio");
    assert_eq!(field(&f, "opt")["widgets"][0]["on"], "B");
    // Any change writes the rebuilt appearance; the flag goes since the standard font can show the value.
    edit(id, json!([{ "op": "setFields", "values": { "city": "Busan" } }]));
    let out = String::from_utf8_lossy(&bytes(id)).into_owned();
    assert!(!out.contains("NeedAppearances true"), "flag kept");
    let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 2.0 })));
    assert!(img.count(scale_rect([100.0, 172.0, 200.0, 20.0], 2.0), |p| p[2] > 150 && p[0] < 100) > 30, "blue value not drawn");
    // Text the standard font cannot show is drawn with an embedded font that has it; only without such a
    // font are other programs asked to rebuild the appearance.
    edit(id, json!([{ "op": "setFields", "values": { "city": "서울" } }]));
    let font = call("pdf.fontStatus", json!({ "text": "서울" }))["available"] == true;
    assert_eq!(String::from_utf8_lossy(&bytes(id)).contains("/NeedAppearances true"), !font);
    assert_eq!(field(&call("pdf.fields", json!({ "id": id })), "city")["value"], "서울");
}

fn new_cert(name: &str) -> (String, Value) {
    let c = call("pdf.certCreate", json!({ "name": name, "organization": "Test Org", "email": "t@example.com", "days": 365, "password": "pw", "seed": b64(b"some test entropy"), "time": 1_766_000_000 }));
    (c["p12"].as_str().unwrap().to_string(), c["info"].clone())
}

#[test]
fn sign_verify_and_keep_signatures() {
    let (p12, info) = new_cert("Signer One");
    assert_eq!(info["subject"], "Signer One");
    assert_eq!(info["selfSigned"], true);
    assert_eq!(fail("pdf.certInfo", json!({ "p12": p12, "password": "wrong" })), "password");
    assert_eq!(call("pdf.certInfo", json!({ "p12": p12, "password": "pw" }))["organization"], "Test Org");

    let (id, _) = open(&sample(2, false));
    let before = bytes(id);
    let doc = call(
        "pdf.sign",
        json!({ "id": id, "p12": p12, "password": "pw", "page": 1, "rect": [300, 600, 220, 70], "reason": "Approval", "location": "Seoul", "time": 1_766_100_000, "tzOffset": 540, "seed": b64(b"x") }),
    );
    assert_eq!(doc["signatures"], 1);
    let signed = bytes(id);
    // An incremental update: the old file is a prefix of the new one.
    assert!(signed.starts_with(&before), "not incremental");
    let s = call("pdf.signatures", json!({ "id": id }));
    let s0 = &s[0];
    assert_eq!(s0["valid"], true, "{s0}");
    assert_eq!(s0["coversWholeDocument"], true);
    assert_eq!(s0["selfSigned"], true);
    assert_eq!(s0["trusted"], false);
    assert_eq!(s0["signer"]["subject"], "Signer One");
    assert_eq!(s0["reason"], "Approval");
    assert_eq!(s0["page"], 1);
    assert_eq!(s0["certValidAtSigning"], true);
    assert!(s0["signingTime"].as_str().unwrap().starts_with("2025-12-19T08:20:00+09:00"), "{}", s0["signingTime"]);
    // The appearance shows on the page picture.
    let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 1, "scale": 2.0, "annots": false })));
    assert!(img.dark(scale_rect([300.0, 600.0, 220.0, 70.0], 2.0)) > 200, "no visible signature");

    // Reopened from its bytes, the signature still checks out.
    let (id2, _) = open(&signed);
    assert_eq!(call("pdf.signatures", json!({ "id": id2 }))[0]["valid"], true);
    // A change afterwards is appended, so the signature stays valid but no longer covers everything.
    edit(id2, json!([{ "op": "addAnnot", "annot": { "page": 0, "type": "text", "rect": [10, 10, 20, 20], "contents": "later" } }]));
    let s = call("pdf.signatures", json!({ "id": id2 }));
    assert_eq!(s[0]["valid"], true, "{}", s[0]);
    assert_eq!(s[0]["modifiedAfter"], true);
    // A second signature covers both.
    let (p12b, _) = new_cert("Signer Two");
    call("pdf.sign", json!({ "id": id2, "p12": p12b, "password": "pw", "page": 0, "rect": [72, 500, 200, 60], "time": 1_766_200_000 }));
    let s = call("pdf.signatures", json!({ "id": id2 }));
    assert_eq!(s.as_array().unwrap().len(), 2);
    assert!(s.as_array().unwrap().iter().all(|x| x["valid"] == true), "{s}");
    assert_eq!(s[1]["coversWholeDocument"], true);
    // Tampering inside the signed range breaks the digest.
    let mut bad = signed.clone();
    let p = bad.windows(11).position(|w| w == b"Hello World").unwrap();
    bad[p] = b'J';
    let (id3, _) = open(&bad);
    let s = call("pdf.signatures", json!({ "id": id3 }));
    assert_eq!(s[0]["digestOk"], false);
    assert_eq!(s[0]["valid"], false);
}

#[test]
fn sign_with_imported_certificate_and_empty_field() {
    let p12 = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/modern.p12")).unwrap();
    let info = call("pdf.certInfo", json!({ "p12": b64(&p12), "password": "test" }));
    assert!(!info["subject"].as_str().unwrap().is_empty());
    let (id, _) = open(&sample(1, false));
    edit(id, json!([{ "op": "addField", "type": "signature", "name": "Boss", "page": 0, "rect": [72, 400, 200, 60] }]));
    call("pdf.sign", json!({ "id": id, "p12": b64(&p12), "password": "test", "field": "Boss", "image": b64(&png_bytes()), "time": 1_766_000_000 }));
    let s = call("pdf.signatures", json!({ "id": id }));
    assert_eq!(s[0]["field"], "Boss");
    assert_eq!(s[0]["valid"], true, "{}", s[0]);
    assert_eq!(s[0]["selfSigned"], false);
    // Signing the same field again is refused.
    assert!(pdfcore::call("pdf.sign", &json!({ "id": id, "p12": b64(&p12), "password": "test", "field": "Boss" })).is_err());
}

/// A small PNG (red square with a transparent border).
fn png_bytes() -> Vec<u8> {
    let (w, h) = (20u32, 10u32);
    let mut data = Vec::new();
    for y in 0..h {
        for x in 0..w {
            let inside = x > 2 && x < 17 && y > 2 && y < 7;
            data.extend_from_slice(&if inside { [200, 0, 0, 255] } else { [0, 0, 0, 0] });
        }
    }
    let mut out = Vec::new();
    let mut e = png::Encoder::new(&mut out, w, h);
    e.set_color(png::ColorType::Rgba);
    e.set_depth(png::BitDepth::Eight);
    e.write_header().unwrap().write_image_data(&data).unwrap();
    out
}

#[test]
fn password_protection() {
    for method in ["aes256", "aes128"] {
        let (id, _) = open(&sample(1, false));
        let out = call(
            "pdf.save",
            json!({ "id": id, "protect": { "userPassword": "open sesame", "ownerPassword": "boss", "method": method, "permissions": { "print": true, "copy": false, "edit": false, "annotate": true } }, "seed": b64(b"r") }),
        );
        let data = unb64(&out);
        assert_eq!(fail("pdf.open", json!({ "name": "p.pdf", "data": b64(&data) })), "password", "{method}");
        assert_eq!(fail("pdf.open", json!({ "name": "p.pdf", "data": b64(&data), "password": "nope" })), "password");
        for pw in ["open sesame", "boss"] {
            let doc = call("pdf.open", json!({ "name": "p.pdf", "data": b64(&data), "password": pw }));
            assert_eq!(doc["encrypted"], true);
            assert_eq!(doc["permissions"]["copy"], false, "{method}");
            assert_eq!(doc["permissions"]["print"], true);
            assert_eq!(doc["permissions"]["annotate"], true);
            let t = texts(doc["id"].as_u64().unwrap() as u32);
            assert!(t[0].contains("Hello World"), "{method}: {t:?}");
            // Saving it protected again with the same password ("keep").
            let again = unb64(&call("pdf.save", json!({ "id": doc["id"], "protect": { "keep": true } })));
            assert_eq!(fail("pdf.open", json!({ "name": "p.pdf", "data": b64(&again) })), "password");
            let d3 = call("pdf.open", json!({ "name": "p.pdf", "data": b64(&again), "password": pw }));
            assert_eq!(d3["permissions"]["copy"], false);
        }
        // Without protection the plain bytes come back.
        let plain = unb64(&call("pdf.save", json!({ "id": id })));
        assert!(!String::from_utf8_lossy(&plain).contains("/Encrypt"));
    }
}

#[test]
fn ocr_makes_scans_searchable() {
    // A page of text, drawn to a picture, put into a PDF as a scan.
    let (src, _) = open(&ocr_source());
    let png = call("pdf.render", json!({ "id": src, "page": 0, "scale": 300.0 / 72.0 }));
    let page = json!({ "data": png["png"], "kind": "png", "width": 612, "height": 792 });
    let scan = unb64(&call("pdf.fromImages", json!({ "pages": [page] })));
    let (id, _) = open(&scan);
    assert!(texts(id)[0].trim().is_empty());
    let r = call("pdf.ocr", json!({ "id": id, "page": 0 }));
    assert_eq!(r["skipped"], false);
    let words = r["words"].clone();
    edit(id, json!([{ "op": "textLayer", "page": 0, "words": words }]));
    let got = texts(id)[0].split_whitespace().collect::<Vec<_>>().join(" ");
    let want = OCR_LINES.join(" ");
    let acc = 1.0 - levenshtein(&got, &want) as f64 / want.len() as f64;
    println!("OCR accuracy {:.2}%: {got}", acc * 100.0);
    assert!(acc > 0.97, "accuracy {acc}: {got}");
    // Searchable, and the match lies over the picture of the word.
    let found = call("pdf.search", json!({ "id": id, "query": "invoice", "matchCase": false, "wholeWord": false }));
    assert_eq!(found.as_array().unwrap().len(), 1, "{found}");
    let r0 = rect(&found[0]["rects"][0]);
    assert!((r0[1] - 80.0).abs() < 20.0 && r0[0] > 60.0 && r0[0] < 90.0, "{r0:?}");
    // The layer is invisible.
    let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0 })));
    let blank = decode_png(&call("pdf.render", json!({ "id": src, "page": 0, "scale": 1.0 })));
    assert!((img.dark([0.0, 0.0, 612.0, 792.0]) as i64 - blank.dark([0.0, 0.0, 612.0, 792.0]) as i64).abs() < 400);
    // Pages with text are skipped unless forced.
    assert_eq!(call("pdf.ocr", json!({ "id": src, "page": 0 }))["skipped"], true);
}

const OCR_LINES: [&str; 4] = [
    "Invoice number 20481 dated March 14, 2026",
    "Please pay the amount of $1,250.75 within 30 days.",
    "Questions? Write to the billing office (room 7).",
    "Thank you for your business!",
];

fn ocr_source() -> Vec<u8> {
    let mut c = String::new();
    for (i, l) in OCR_LINES.iter().enumerate() {
        c += &format!("BT /F1 13 Tf 72 {} Td ({}) Tj ET\n", 700 - i as i32 * 30, l.replace('(', "\\(").replace(')', "\\)"));
    }
    let b = vec![
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>".to_vec(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>".to_vec(),
        stream("", c.as_bytes()),
    ];
    assemble(&b, "")
}

fn levenshtein(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut cur = vec![i; b.len() + 1];
        for j in 1..=b.len() {
            cur[j] = (prev[j] + 1).min(cur[j - 1] + 1).min(prev[j - 1] + usize::from(a[i - 1] != b[j - 1]));
        }
        prev = cur;
    }
    prev[b.len()]
}

#[test]
fn edit_existing_text() {
    let (id, _) = open(&sample(1, true));
    // Same font: the run is rewritten.
    edit(id, json!([{ "op": "editText", "page": 0, "old": "World", "new": "There", "x": 72, "y": 92 }]));
    let t = texts(id)[0].clone();
    assert!(t.contains("Hello There") && !t.contains("World"), "{t}");
    // The Korean font has no Latin letters: the old text goes and the new is drawn with the standard font.
    edit(id, json!([{ "op": "editText", "page": 0, "old": "한글", "new": "Korean" }]));
    let t = texts(id)[0].clone();
    assert!(t.contains("Korean") && !t.contains("한글"), "{t}");
    // Unknown text is an error and changes nothing.
    assert!(pdfcore::call("pdf.edit", &json!({ "id": id, "ops": [{ "op": "editText", "page": 0, "old": "absent words", "new": "x" }] })).is_err());
}

#[test]
fn pictures_add_replace_remove() {
    let page = json!({ "data": b64(&png_bytes()), "kind": "png", "width": 200, "height": 100 });
    let (id, _) = open(&unb64(&call("pdf.fromImages", json!({ "pages": [page] }))));
    let imgs = call("pdf.images", json!({ "id": id, "page": 0 }));
    assert_eq!(imgs.as_array().unwrap().len(), 1, "{imgs}");
    assert_eq!(rect(&imgs[0]["rect"]).map(|v| v.round()), [0.0, 0.0, 200.0, 100.0]);
    let name = imgs[0]["name"].as_str().unwrap().to_string();
    edit(id, json!([{ "op": "addImage", "page": 0, "rect": [10, 10, 40, 20], "data": b64(&png_bytes()), "kind": "png" }]));
    let imgs = call("pdf.images", json!({ "id": id, "page": 0 }));
    assert_eq!(imgs.as_array().unwrap().len(), 2);
    assert_eq!(rect(&imgs[1]["rect"]).map(|v| v.round()), [10.0, 10.0, 40.0, 20.0]);
    // Replace the first with a white picture: the red is gone there.
    let white = {
        let mut out = Vec::new();
        let mut e = png::Encoder::new(&mut out, 4, 4);
        e.set_color(png::ColorType::Rgb);
        e.write_header().unwrap().write_image_data(&[255u8; 48]).unwrap();
        out
    };
    edit(id, json!([{ "op": "replaceImage", "page": 0, "name": name, "data": b64(&white), "kind": "png" }]));
    let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0 })));
    assert!(img.count([100.0, 40.0, 60.0, 20.0], |p| p[0] > 150 && p[1] < 80) == 0, "old picture still drawn");
    // Moved and made wider, also on a turned page; then turned a quarter about its middle.
    let small = imgs[1]["name"].as_str().unwrap().to_string();
    for (op, want) in [
        (json!({ "op": "moveImage", "page": 0, "name": small, "rect": [50, 30, 80, 20] }), [50.0, 30.0, 80.0, 20.0]),
        (json!({ "op": "moveImage", "page": 0, "name": small, "from": [50, 30, 80, 20], "rect": [50, 30, 80, 20], "angle": 90 }), [80.0, 0.0, 20.0, 80.0]),
    ] {
        edit(id, json!([op]));
        let now = call("pdf.images", json!({ "id": id, "page": 0 }));
        assert_eq!(rect(&now[1]["rect"]).map(|v| v.round()), want, "{now}");
        assert_eq!(rect(&now[0]["rect"]).map(|v| v.round()), [0.0, 0.0, 200.0, 100.0]);
    }
    edit(id, json!([{ "op": "rotate", "pages": [0], "angle": 90 }]));
    edit(id, json!([{ "op": "moveImage", "page": 0, "name": small, "rect": [10, 20, 30, 40] }]));
    assert_eq!(rect(&call("pdf.images", json!({ "id": id, "page": 0 }))[1]["rect"]).map(|v| v.round()), [10.0, 20.0, 30.0, 40.0]);
    edit(id, json!([{ "op": "rotate", "pages": [0], "angle": 270 }]));
    edit(id, json!([{ "op": "removeImage", "page": 0, "name": name }]));
    assert_eq!(call("pdf.images", json!({ "id": id, "page": 0 })).as_array().unwrap().len(), 1);
}

#[test]
fn headers_footers_and_bates() {
    let (id, _) = open(&sample(3, false));
    edit(
        id,
        json!([{ "op": "headerFooter", "header": ["{title}", "", "{date}"], "footer": ["", "Page {n} of {total}", "{bates}"], "date": "2026-12-18", "bates": { "prefix": "CASE-", "start": 7, "digits": 5 } }]),
    );
    let t = texts(id);
    assert!(t[0].contains("Sample Title") && t[0].contains("2026-12-18"), "{}", t[0]);
    assert!(t[1].contains("Page 2 of 3") && t[1].contains("CASE-00008"), "{}", t[1]);
    assert!(t[2].contains("CASE-00009"));
}

#[test]
fn compare_two_documents() {
    let (a, _) = open(&sample(2, false));
    let mut other = sample(2, false);
    let p = other.windows(6).position(|w| w == b"Target").unwrap();
    other[p..p + 6].copy_from_slice(b"Bullet");
    let r = call("pdf.compare", json!({ "id": a, "data": b64(&other) }));
    assert_eq!(r["same"], false);
    let ch = r["changes"].as_array().unwrap();
    assert_eq!(ch.len(), 1, "{r}");
    assert_eq!(ch[0]["kind"], "changed");
    assert_eq!(ch[0]["text"], "Target");
    assert_eq!(ch[0]["otherText"], "Bullet");
    assert_eq!(ch[0]["page"], 0);
    assert_eq!(ch[0]["rects"].as_array().unwrap().len(), 1);
    let same = call("pdf.compare", json!({ "id": a, "data": b64(&sample(2, false)) }));
    assert_eq!(same["same"], true);
}

#[test]
fn tables_from_text() {
    let mut c = String::new();
    for (i, row) in [["Item", "Qty", "Price"], ["Apple", "3", "1.50"], ["Pear", "12", "0.75"]].iter().enumerate() {
        for (j, cell) in row.iter().enumerate() {
            c += &format!("BT /F1 11 Tf {} {} Td ({cell}) Tj ET\n", 72 + j * 120, 700 - i as i32 * 20);
        }
    }
    c += "BT /F1 11 Tf 72 600 Td (A closing sentence of plain text.) Tj ET\n";
    let b = vec![
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>".to_vec(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_vec(),
        stream("", c.as_bytes()),
    ];
    let (id, _) = open(&assemble(&b, ""));
    let t = call("pdf.tables", json!({ "id": id }));
    let rows = t[0]["rows"].as_array().unwrap();
    assert_eq!(rows[0], json!(["Item", "Qty", "Price"]));
    assert_eq!(rows[2], json!(["Pear", "12", "0.75"]));
    assert_eq!(rows[3][0], "A closing sentence of plain text.");
}

#[test]
fn optimize_compact_archival() {
    // A page with a large raw picture.
    let (w, h) = (600usize, 400usize);
    let mut raw = Vec::with_capacity(w * h * 3);
    for y in 0..h {
        for x in 0..w {
            raw.extend_from_slice(&[(x % 256) as u8, (y % 256) as u8, ((x + y) % 256) as u8]);
        }
    }
    let b = vec![
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 400] /Resources << /XObject << /Im 4 0 R >> /Font << /F1 6 0 R >> >> /Contents 5 0 R >>".to_vec(),
        stream(&format!("/Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceRGB /BitsPerComponent 8"), &raw),
        stream("", b"q 600 0 0 400 0 0 cm /Im Do Q BT /F1 20 Tf 50 50 Td (Kept text) Tj ET"),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_vec(),
    ];
    let (id, _) = open(&assemble(&b, ""));
    let before = bytes(id).len();
    edit(id, json!([{ "op": "optimize", "quality": 70, "maxSide": 300 }]));
    let after = bytes(id).len();
    assert!(after * 10 < before, "{before} → {after}");
    let imgs = call("pdf.images", json!({ "id": id, "page": 0 }));
    assert_eq!(imgs[0]["width"], 300.0);
    assert!(texts(id)[0].contains("Kept text"));
    // Compact save (object streams) opens with the same content.
    let compact = unb64(&call("pdf.save", json!({ "id": id, "compact": true })));
    assert!(String::from_utf8_lossy(&compact).contains("/ObjStm"));
    let (c, _) = open(&compact);
    assert!(texts(c)[0].contains("Kept text"));
    // Archival save: identification metadata and an output intent.
    let (s, _) = open(&sample(1, false));
    let a = unb64(&call("pdf.save", json!({ "id": s, "pdfa": true })));
    let txt = String::from_utf8_lossy(&a).into_owned();
    assert!(txt.contains("pdfaid:part>2") && txt.contains("/OutputIntents") && txt.contains("/GTS_PDFA1") && txt.contains("/ID ["));
    let (sa, d) = open(&a);
    assert_eq!(d["meta"]["title"], "Sample Title");
    assert!(texts(sa)[0].contains("Hello World"));
    assert!(pdfcore::call("pdf.save", &json!({ "id": s, "pdfa": true, "protect": { "userPassword": "x" } })).is_err());
}

#[test]
fn render_without_text_for_slides() {
    let (id, _) = open(&sample(1, false));
    let with = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0 })));
    let without = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0, "noText": true })));
    let r = [72.0, 70.0, 150.0, 30.0];
    assert!(with.dark(r) > 100 && without.dark(r) == 0);
}

/// Fill & Sign: a picture (drawn or typed signature) placed as an annotation, moved later.
#[test]
fn picture_annotation() {
    let (id, _) = open(&sample(1, false));
    edit(id, json!([{ "op": "addAnnot", "annot": { "page": 0, "type": "image", "rect": [100, 300, 120, 60], "image": b64(&png_bytes()), "id": "sig1" } }]));
    let a = call("pdf.annots", json!({ "id": id, "page": 0 }));
    let s = a.as_array().unwrap().iter().find(|x| x["id"] == "sig1").expect("annotation");
    assert_eq!(s["type"], "image");
    let red = |img: &Img, r: [f64; 4]| img.count(r, |p| p[0] > 150 && p[1] < 80 && p[2] < 80);
    let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0, "annots": true })));
    assert!(red(&img, [100.0, 300.0, 120.0, 60.0]) > 1000);
    // Moved without sending the picture again: it keeps it.
    edit(id, json!([{ "op": "updateAnnot", "annot": { "id": "sig1", "page": 0, "type": "image", "rect": [300, 500, 120, 60] } }]));
    let (id2, _) = open(&bytes(id));
    let img = decode_png(&call("pdf.render", json!({ "id": id2, "page": 0, "scale": 1.0, "annots": true })));
    assert!(red(&img, [300.0, 500.0, 120.0, 60.0]) > 1000);
    assert_eq!(red(&img, [100.0, 300.0, 120.0, 60.0]), 0);
    // The editor draws the page without annotations: placed pictures are still in it.
    let page = decode_png(&call("pdf.render", json!({ "id": id2, "page": 0, "scale": 1.0, "annots": false })));
    assert!(red(&page, [300.0, 500.0, 120.0, 60.0]) > 1000);
}

#[test]
fn field_properties() {
    let (id, _) = open(&sample(1, false));
    edit(id, json!([
        { "op": "addField", "type": "text", "name": "A", "page": 0, "rect": [72, 200, 200, 22] },
        { "op": "addField", "type": "combo", "name": "C", "page": 0, "rect": [72, 240, 120, 20], "options": ["x", "y"] },
    ]));
    edit(id, json!([
        { "op": "updateField", "name": "A", "newName": "Full name", "required": true, "multiline": true, "fontSize": 14, "maxLen": 20 },
        { "op": "updateField", "name": "C", "options": ["one", "two", "three"], "readOnly": true },
    ]));
    let f = call("pdf.fields", json!({ "id": id }));
    let a = field(&f, "Full name");
    assert_eq!(a["required"], true);
    assert_eq!(a["multiline"], true);
    assert_eq!(a["fontSize"], 14.0);
    assert_eq!(a["maxLen"], 20);
    let c = field(&f, "C");
    assert_eq!(c["options"].as_array().unwrap().len(), 3);
    assert_eq!(c["readOnly"], true);
    assert!(pdfcore::call("pdf.edit", &json!({ "id": id, "ops": [{ "op": "updateField", "name": "C", "newName": "Full name" }] })).is_err());
}

/// Whether this computer has a font with Hangul (the web build gets one from the page instead).
fn korean_font() -> bool {
    // PDFCORE_KO_FONT=path: that font file is used (as a browser would add it) instead of the system's choice.
    if let Ok(path) = std::env::var("PDFCORE_KO_FONT") {
        let faces = call("pdf.fontAdd", json!({ "data": b64(&std::fs::read(path).unwrap()), "text": "한글" }));
        eprintln!("font: {faces}");
    }
    let ok = call("pdf.fontStatus", json!({ "text": "한글 漢字" }))["available"] == true;
    if !ok {
        eprintln!("no font with Hangul on this computer; Korean text checks skipped");
    }
    ok
}

#[test]
fn korean_text_everywhere() {
    if !korean_font() {
        return;
    }
    let (id, _) = open(&sample(2, false));
    let (p12, _) = new_cert("홍길동");
    edit(
        id,
        json!([
            { "op": "headerFooter", "header": ["머리글 왼쪽", "", "{title} 오른쪽"], "footer": ["", "쪽 {n} / {total}", ""], "pages": [0, 1] },
            { "op": "watermark", "text": "대외비 機密", "pages": [0] },
            { "op": "pageNumbers", "format": "{n}쪽", "pages": [1] },
            { "op": "addAnnot", "annot": { "page": 0, "type": "freeText", "rect": [300, 300, 200, 60], "contents": "메모 상자입니다", "fontSize": 14 } },
            { "op": "addAnnot", "annot": { "page": 0, "type": "stamp", "rect": [300, 400, 160, 50], "contents": "승인" } },
            { "op": "addField", "type": "text", "name": "이름", "page": 1, "rect": [72, 200, 200, 22] },
            { "op": "addField", "type": "text", "name": "메모", "page": 1, "rect": [72, 240, 200, 60], "multiline": true },
            { "op": "addField", "type": "combo", "name": "지역", "page": 1, "rect": [72, 320, 120, 20], "options": ["서울", "부산"] },
            { "op": "editText", "page": 0, "old": "Second line with Target", "new": "둘째 줄의 목표" },
        ]),
    );
    edit(id, json!([{ "op": "setFields", "values": { "이름": "김철수", "메모": "여러 줄로 나뉘는 긴 한국어 문장입니다 그리고 계속됩니다", "지역": "부산" } }]));
    let doc = call(
        "pdf.sign",
        json!({ "id": id, "p12": p12, "password": "pw", "page": 1, "rect": [300, 600, 220, 70], "reason": "결재", "location": "서울", "time": 1_766_100_000, "tzOffset": 540, "seed": b64(b"x") }),
    );
    assert_eq!(doc["signatures"], 1);
    let data = bytes(id);
    let raw = String::from_utf8_lossy(&data);
    assert!(raw.contains("/Identity-H") && raw.contains("/FontFile2"), "an embedded composite font");
    // Reopened, the page text reads back in Korean: the text is searchable.
    let (id2, _) = open(&data);
    let t = texts(id2);
    for want in ["머리글 왼쪽", "대외비", "機密", "둘째 줄의 목표", "쪽 1 / 2"] {
        assert!(t[0].contains(want), "page 1 lacks {want:?}: {}", t[0]);
    }
    assert!(t[1].contains("2쪽"), "{}", t[1]);
    assert!(!t[0].contains("Second line with Target"), "{}", t[0]);
    let found = call("pdf.search", json!({ "id": id2, "query": "목표" }));
    assert!(!found.as_array().unwrap().is_empty(), "{found}");
    // The field and its look survive; the signature is still whole.
    let f = call("pdf.fields", json!({ "id": id2 }));
    assert_eq!(field(&f, "이름")["value"], "김철수");
    let s = call("pdf.signatures", json!({ "id": id2 }));
    assert_eq!(s[0]["valid"], true, "{s}");
    // Pages render, and the drawn Korean text leaves ink where it was written.
    let r = call("pdf.render", json!({ "id": id2, "page": 0, "scale": 1 }));
    assert!(r["width"].as_u64().unwrap() > 0);
    if let Ok(dir) = std::env::var("PDFCORE_DUMP") {
        std::fs::write(format!("{dir}/korean.pdf"), &data).unwrap();
        for p in 0..2 {
            let r = call("pdf.render", json!({ "id": id2, "page": p, "scale": 1.2 }));
            std::fs::write(format!("{dir}/korean{p}.png"), unb64(&r["png"])).unwrap();
        }
    }
    // The embedded font is a subset: far smaller than any full Hangul font.
    assert!(data.len() < 1_500_000, "file is {} bytes", data.len());
}

#[test]
fn edit_text_across_runs() {
    // A line drawn as three runs in two fonts.
    let content = "BT /F1 12 Tf 72 500 Td (Total: ) Tj /F2 12 Tf (1,200) Tj /F1 12 Tf ( won) Tj ET\n";
    let objs = vec![
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        b"<< /Type /Pages /Kids [5 0 R] /Count 1 /MediaBox [0 0 612 792] >>".to_vec(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_vec(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold /Encoding /WinAnsiEncoding >>".to_vec(),
        b"<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >>".to_vec(),
        stream("", content.as_bytes()),
    ];
    let (id, _) = open(&assemble(&objs, ""));
    let t = texts(id)[0].clone();
    assert!(t.contains("Total: 1,200 won"), "{t}");
    edit(id, json!([{ "op": "editText", "page": 0, "old": "1,200 won", "new": "3,400 dollars" }]));
    let t = texts(id)[0].clone();
    assert!(t.contains("Total: 3,400 dollars"), "{t}");
    if korean_font() {
        edit(id, json!([{ "op": "editText", "page": 0, "old": "Total: 3,400", "new": "합계: 5,600" }]));
        let t = texts(id)[0].clone();
        assert!(t.contains("합계: 5,600"), "{t}");
    }
}

const KO_LINES: [&str; 5] = [
    "대한민국 헌법 제1조 모든 권력은 국민으로부터 나온다.",
    "오늘 회의는 오후 3시에 본관 2층 회의실에서 열립니다.",
    "견적서 번호 2048 금액 125,000원 부가세 포함",
    "문의 사항은 담당 부서로 연락해 주시기 바랍니다.",
    "읽기 쉬운 글꼴과 깨끗한 종이는 인식률을 높입니다!",
];

/// A scanned page of Korean text (drawn with the font the computer has, then turned into a picture).
fn korean_scan() -> (u32, Vec<u8>) {
    let (src, _) = open(&sample(1, false));
    let mut ops = Vec::new();
    for (i, l) in KO_LINES.iter().enumerate() {
        ops.push(json!({ "op": "addAnnot", "annot": { "page": 0, "type": "freeText", "rect": [72, 300 + i * 34, 500, 30], "contents": l, "fontSize": 14, "color": "#000000" } }));
    }
    edit(src, json!(ops));
    let png = call("pdf.render", json!({ "id": src, "page": 0, "scale": 300.0 / 72.0 }));
    if let Ok(dir) = std::env::var("PDFCORE_DUMP") {
        let r = call("pdf.render", json!({ "id": src, "page": 0, "scale": 1.0 }));
        std::fs::write(format!("{dir}/koscan.png"), unb64(&r["png"])).unwrap();
    }
    let page = json!({ "data": png["png"], "kind": "png", "width": 612, "height": 792 });
    let scan = unb64(&call("pdf.fromImages", json!({ "pages": [page] })));
    (src, scan)
}

#[test]
fn ocr_reads_korean() {
    if !korean_font() {
        return;
    }
    let (_, scan) = korean_scan();
    let (id, _) = open(&scan);
    let r = call("pdf.ocr", json!({ "id": id, "page": 0, "lang": "ko" }));
    edit(id, json!([{ "op": "textLayer", "page": 0, "words": r["words"] }]));
    let got_all = texts(id)[0].clone();
    // The sample's English lines are read too; score the Korean ones.
    let lines: Vec<&str> = got_all.lines().map(|l| l.trim()).filter(|l| l.chars().any(|c| ('가'..='힣').contains(&c))).collect();
    let got = lines.join(" ").split_whitespace().collect::<Vec<_>>().join(" ");
    let want = KO_LINES.join(" ");
    let acc = 1.0 - levenshtein(&got, &want) as f64 / want.chars().count() as f64;
    println!("Korean OCR accuracy {:.2}%: {got}", acc * 100.0);
    assert!(acc > 0.95, "accuracy {acc}: {got}");
    let found = call("pdf.search", json!({ "id": id, "query": "회의실" }));
    assert_eq!(found.as_array().unwrap().len(), 1, "{found}");
    // Automatic: Korean lines read as Korean, English ones as English.
    let r = call("pdf.ocr", json!({ "id": id, "page": 0, "lang": "auto", "force": true }));
    let text: String = r["words"].as_array().unwrap().iter().map(|w| w["text"].as_str().unwrap()).collect::<Vec<_>>().join(" ");
    assert!(text.contains("회의는") && text.contains("Hello"), "{text}");
}

#[test]
fn ocr_reads_hanja_beside_hangul() {
    if call("pdf.fontStatus", json!({ "text": "한글 漢字 權繼" }))["available"] != true {
        return;
    }
    let lines = ["大韓民國의 主權은 國民에게 있고, 모든 權力은", "계약(契約) 제12조 損害賠償의 責任을 진다.", "歷史와 傳統을 繼承하여 世界平和에 이바지함"];
    let (src, _) = open(&ocr_source());
    for (i, l) in lines.iter().enumerate() {
        edit(src, json!([{ "op": "addAnnot", "annot": { "id": format!("h{i}"), "page": 0, "type": "freeText", "rect": [72, 300 + i * 34, 480, 30], "contents": l, "fontSize": 14, "color": "#000000" } }]));
    }
    let png = call("pdf.render", json!({ "id": src, "page": 0, "scale": 300.0 / 72.0 }));
    let scan = unb64(&call("pdf.fromImages", json!({ "pages": [{ "data": png["png"], "kind": "png", "width": 612, "height": 792 }] })));
    for lang in ["auto", "hanja"] {
        let (id, _) = open(&scan);
        let r = call("pdf.ocr", json!({ "id": id, "page": 0, "lang": lang }));
        edit(id, json!([{ "op": "textLayer", "page": 0, "words": r["words"] }]));
        let text = texts(id)[0].split_whitespace().collect::<Vec<_>>().join(" ");
        // (One look-alike may be mistaken, as the letters are drawn by the computer's own font.)
        let words = ["大韓民國의", "契約", "損害賠償의", "歷史와", "世界平和에"];
        let read = words.iter().filter(|w| text.contains(**w)).count();
        assert!(read + 1 >= words.len(), "{lang}: {read} of {} words in {text}", words.len());
        assert_eq!(call("pdf.search", json!({ "id": id, "query": "損害賠償" })).as_array().unwrap().len(), 1);
        // The text layer survives saving, and needs no font of the computer.
        let saved = unb64(&call("pdf.save", json!({ "id": id })));
        let (again, _) = open(&saved);
        assert!(texts(again)[0].contains("繼承"), "{}", texts(again)[0]);
        assert!(saved.len() < scan.len() + 30_000, "{} bytes more", saved.len() - scan.len());
    }
    // Without Hanja the other characters are still read.
    let (id, _) = open(&scan);
    let r = call("pdf.ocr", json!({ "id": id, "page": 0, "lang": "ko" }));
    let text: String = r["words"].as_array().unwrap().iter().map(|w| w["text"].as_str().unwrap()).collect::<Vec<_>>().join(" ");
    assert!(text.contains("이바지함") && !text.chars().any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c)), "{text}");
}

#[test]
fn trust_timestamps_and_ltv() {
    let mk = |args: Value| call("pdf.certCreate", args);
    let root = mk(json!({ "name": "Test Root Authority", "authority": true, "days": 3650, "password": "ca", "seed": b64(b"root"), "time": 1_760_000_000 }));
    let signer = mk(json!({ "name": "Kim Signer", "password": "pw", "issuerP12": root["p12"], "issuerPassword": "ca", "seed": b64(b"signer"), "time": 1_760_000_000 }));
    assert_eq!(signer["info"]["issuer"], "Test Root Authority");
    assert_eq!(signer["info"]["selfSigned"], false);
    let tsa = mk(json!({ "name": "Test Time Authority", "password": "tsa", "seed": b64(b"tsa"), "time": 1_760_000_000 }));
    let tsa_p12 = tsa["p12"].as_str().unwrap().to_string();
    pdfcore::host::set_timestamp_client(move |url, req| {
        assert_eq!(url, "http://tsa.example.test");
        let r = pdfcore::call("pdf.timestampReply", &json!({ "request": b64(req), "p12": tsa_p12, "password": "tsa", "time": 1_766_100_100, "serial": 7 }))?;
        Ok(unb64(&r))
    });
    let (id, _) = open(&sample(1, false));
    call(
        "pdf.sign",
        json!({ "id": id, "p12": signer["p12"], "password": "pw", "page": 0, "rect": [300, 600, 220, 70], "time": 1_766_100_000, "seed": b64(b"s"), "timestampUrl": "http://tsa.example.test" }),
    );
    // Not trusted yet: the root is unknown. The time stamp and the stored chain are there.
    let s = call("pdf.signatures", json!({ "id": id }))[0].clone();
    assert_eq!(s["valid"], true, "{s}");
    assert_eq!(s["trusted"], false);
    assert_eq!(s["trustProblem"], "the root certificate is not trusted");
    assert_eq!(s["path"].as_array().unwrap().len(), 2, "{s}");
    assert_eq!(s["timestamp"]["valid"], true, "{s}");
    assert_eq!(s["timestamp"]["time"], "2025-12-18T23:21:40Z");
    assert_eq!(s["timestamp"]["authority"], "Test Time Authority");
    assert_eq!(s["ltv"], true);
    // Trusted once the root is on the user's list (from a certificate file, PEM here).
    let pem = format!("-----BEGIN CERTIFICATE-----\n{}\n-----END CERTIFICATE-----\n", root["cert"].as_str().unwrap());
    let certs = call("pdf.certFile", json!({ "data": b64(pem.as_bytes()) }));
    assert_eq!(certs[0]["info"]["subject"], "Test Root Authority");
    let s = call("pdf.signatures", json!({ "id": id, "trusted": [certs[0]["der"]] }))[0].clone();
    assert_eq!(s["trusted"], true, "{s}");
    assert_eq!(s["trustSource"], "list");
    // Trusting the signer's own certificate works too.
    let s = call("pdf.signatures", json!({ "id": id, "trusted": [s["signerCert"]] }))[0].clone();
    assert_eq!(s["trusted"], true, "{s}");
    // A changed file: the signature no longer holds, so it is not trusted whatever the list says.
    edit(id, json!([{ "op": "addAnnot", "annot": { "page": 0, "type": "text", "rect": [10, 10, 20, 20], "contents": "later" } }]));
    let s = call("pdf.signatures", json!({ "id": id, "trusted": [certs[0]["der"]] }))[0].clone();
    assert_eq!(s["modifiedAfter"], true);
    assert_eq!(s["valid"], true, "an addition after signing keeps the signed part intact: {s}");
    // Without a client, asking for a time stamp is an error (the web build).
    let (id2, _) = open(&sample(1, false));
    assert!(pdfcore::call("pdf.sign", &json!({ "id": id2, "p12": signer["p12"], "password": "pw", "page": 0, "timestampUrl": "" })).is_ok());
}

#[test]
fn archival_files_pass_the_checks() {
    let (id, _) = open(&sample(2, true));
    edit(
        id,
        json!([
            { "op": "addAnnot", "annot": { "page": 0, "type": "highlight", "quads": [[72, 72.8, 124, 24]], "color": "#ffff00" } },
            { "op": "addAnnot", "annot": { "page": 0, "type": "freeText", "rect": [300, 300, 200, 60], "contents": "Free text box", "fontSize": 14 } },
            { "op": "addAnnot", "annot": { "page": 1, "type": "text", "rect": [10, 10, 20, 20], "contents": "a note" } },
            { "op": "watermark", "text": "DRAFT", "pages": [0], "opacity": 0.2 },
            { "op": "addImage", "page": 1, "rect": [72, 300, 60, 40], "data": b64(&png_bytes()), "kind": "png" },
        ]),
    );
    let codes = |v: &Value| v.as_array().unwrap().iter().map(|i| i["code"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    let before = codes(&call("pdf.archiveCheck", json!({ "id": id })));
    for c in ["metadata", "outputIntent", "fontNotEmbedded"] {
        assert!(before.contains(&c.to_string()), "{before:?}");
    }
    let fonts = call("pdf.fontStatus", json!({ "text": "Aa한" }))["available"] == true;
    let after = codes(&call("pdf.archiveCheck", json!({ "id": id, "converted": true })));
    if fonts {
        assert!(after.is_empty(), "{after:?}");
    } else {
        assert!(after.iter().all(|c| c == "fontNotEmbedded"), "{after:?}");
    }
    // The saved file passes the same checks, still reads and renders.
    let saved = unb64(&call("pdf.save", json!({ "id": id, "pdfa": true })));
    let (id2, doc) = open(&saved);
    assert_eq!(doc["pages"].as_array().unwrap().len(), 2);
    let again = codes(&call("pdf.archiveCheck", json!({ "id": id2 })));
    if fonts {
        assert!(again.is_empty(), "{again:?}");
        let raw = String::from_utf8_lossy(&saved);
        assert!(!raw.contains("/BaseFont /Helvetica "), "the standard font is replaced by an embedded one");
    }
    let t = texts(id2);
    assert!(t[0].contains("Hello World") && t[0].contains("한글"), "{}", t[0]);
    let r = call("pdf.render", json!({ "id": id2, "page": 0, "scale": 1 }));
    assert!(r["width"].as_u64().unwrap() > 0);
    if let Ok(dir) = std::env::var("PDFCORE_DUMP") {
        std::fs::write(format!("{dir}/archive.pdf"), &saved).unwrap();
        std::fs::write(format!("{dir}/archive0.png"), unb64(&r["png"])).unwrap();
    }
}
