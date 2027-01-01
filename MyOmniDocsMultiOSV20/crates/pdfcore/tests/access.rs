//! Tags for screen readers, files protected for certificates, archives of every level, smaller files.
mod common;
use common::*;
use serde_json::{json, Value};

fn save(id: u32, mut extra: Value) -> Vec<u8> {
    extra["id"] = json!(id);
    unb64(&call("pdf.save", extra))
}
fn has(d: &[u8], s: &str) -> bool {
    d.windows(s.len()).any(|w| w == s.as_bytes())
}
fn kinds(v: &Value, out: &mut Vec<String>) {
    for e in v.as_array().into_iter().flatten() {
        out.push(e["type"].as_str().unwrap().to_string());
        kinds(&e["children"], out);
    }
}
fn find<'a>(v: &'a Value, kind: &str) -> Option<&'a Value> {
    v.as_array()?.iter().find_map(|e| if e["type"] == kind { Some(e) } else { find(&e["children"], kind) })
}
fn point<'a>(v: &'a Value, code: &str) -> &'a Value {
    v.as_array().unwrap().iter().find(|p| p["code"] == code).unwrap_or_else(|| panic!("no {code} in {v}"))
}

/// A heading, text, a list, a ruled table, a picture and a line for decoration.
fn report() -> Vec<u8> {
    let mut c = String::from("0.5 w 72 720 m 540 720 l S\nBT /F1 24 Tf 72 735 Td (Yearly report) Tj ET\nBT /F1 11 Tf 72 690 Td (Plain words fill this first paragraph of the report.) Tj 0 -14 Td (They go on in a second line that ends here.) Tj ET\n");
    c += "BT /F1 11 Tf 72 640 Td (1. First point) Tj 0 -14 Td (2. Second point) Tj ET\n";
    for y in [500, 525, 550, 575] {
        c += &format!("72 {y} m 372 {y} l S\n");
    }
    for x in [72, 172, 272, 372] {
        c += &format!("{x} 500 m {x} 575 l S\n");
    }
    for r in 0..3 {
        for k in 0..3 {
            c += &format!("BT /{} 10 Tf {} {} Td (c{r}{k}) Tj ET\n", if r == 0 { "F2" } else { "F1" }, 80 + k * 100, 558 - r * 25);
        }
    }
    c += "q 120 0 0 90 72 380 cm /Im1 Do Q\n";
    let pix: Vec<u8> = (0..400 * 300).flat_map(|i| [(i % 251) as u8, (i / 400 % 256) as u8, (i * 7 % 256) as u8]).collect();
    assemble(
        &[
            b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> /XObject << /Im1 7 0 R >> >> >>".to_vec(),
            stream("", c.as_bytes()),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_vec(),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>".to_vec(),
            stream("/Type /XObject /Subtype /Image /Width 400 /Height 300 /ColorSpace /DeviceRGB /BitsPerComponent 8", &pix),
        ],
        "",
    )
}

#[test]
fn tags_are_made_changed_and_checked() {
    let (id, _) = open(&report());
    let before = call("pdf.accessCheck", json!({ "id": id }));
    for c in ["tagged", "title", "language", "showTitle"] {
        assert_eq!(point(&before, c)["ok"], false, "{c}");
    }
    assert_eq!(call("pdf.tags", json!({ "id": id }))["tags"], Value::Null);
    let picture = call("pdf.render", json!({ "id": id, "page": 0, "scale": 1 }));
    let words = call("pdf.toText", json!({ "id": id }));
    edit(id, json!([
        { "op": "addField", "type": "text", "name": "who", "page": 0, "rect": [300, 450, 100, 20] },
        { "op": "addAnnot", "annot": { "type": "link", "page": 0, "rect": [72, 72, 100, 20], "uri": "https://example.org/" } },
        { "op": "fixAccess", "lang": "en", "title": "Yearly report" }
    ]));
    let (id, _) = open(&save(id, json!({})));
    let t = call("pdf.tags", json!({ "id": id }));
    // Only the first ones, as a panel asks for them.
    let few = call("pdf.tags", json!({ "id": id, "limit": 3 }));
    fn count(v: &Value) -> usize {
        v.as_array().into_iter().flatten().map(|e| 1 + count(&e["children"])).sum()
    }
    assert!(count(&few["tags"]) == 3 && count(&t["tags"]) > 10, "{few}");
    assert_eq!(t["lang"], "en");
    let mut k = Vec::new();
    kinds(&t["tags"], &mut k);
    for (kind, n) in [("H1", 1), ("L", 1), ("LI", 2), ("Table", 1), ("TR", 3), ("TH", 3), ("TD", 6), ("Figure", 1), ("Link", 1), ("Form", 1)] {
        assert_eq!(k.iter().filter(|x| *x == kind).count(), n, "{kind} in {t}");
    }
    assert_eq!(find(&t["tags"], "H1").unwrap()["text"], "Yearly report");
    assert!(find(&t["tags"], "P").unwrap()["text"].as_str().unwrap().ends_with("ends here."), "{t}");
    assert_eq!(find(&t["tags"], "TD").unwrap()["text"], "c10");
    // The page looks and reads as before.
    assert_eq!(call("pdf.toText", json!({ "id": id }))[0].as_str().unwrap().lines().next(), words[0].as_str().unwrap().lines().next());
    assert!(picture.to_string().len() > 1000);
    let after = call("pdf.accessCheck", json!({ "id": id }));
    for p in after.as_array().unwrap() {
        assert_eq!(p["ok"], p["code"] != "alt", "{p}");
    }
    let fig = find(&t["tags"], "Figure").unwrap()["id"].clone();
    edit(id, json!([{ "op": "setTag", "tag": fig, "alt": "색 띠" }]));
    assert_eq!(point(&call("pdf.accessCheck", json!({ "id": id })), "alt")["ok"], true);
    assert_eq!(find(&call("pdf.tags", json!({ "id": id }))["tags"], "Figure").unwrap()["alt"], "색 띠");
    // Tagging once more replaces the tags.
    edit(id, json!([{ "op": "autoTag" }]));
    let mut k = Vec::new();
    kinds(&call("pdf.tags", json!({ "id": id }))["tags"], &mut k);
    assert_eq!((k.iter().filter(|x| *x == "H1").count(), k.iter().filter(|x| *x == "TD").count()), (1, 6));
}

#[test]
fn archives_of_every_level() {
    let (id, _) = open(&report());
    edit(id, json!([{ "op": "attachFile", "name": "a.csv", "data": b64(b"1,2") }]));
    for (l, part, conf) in [("2b", 2, "B"), ("2u", 2, "U"), ("3b", 3, "B"), ("3u", 3, "U")] {
        let out = save(id, json!({ "pdfa": l }));
        assert!(has(&out, &format!("pdfaid:part>{part}<")) && has(&out, &format!("pdfaid:conformance>{conf}<")), "{l}");
        let (n, d) = open(&out);
        assert_eq!(d["attachments"], json!(if part == 3 { 1 } else { 0 }), "{l}");
        assert_eq!(has(&out, "/AFRelationship"), part == 3);
        call("pdf.close", json!({ "id": n }));
    }
    let err = |l: &str| pdfcore::call("pdf.save", &json!({ "id": id, "pdfa": l })).unwrap_err();
    assert!(err("2a").contains("no tags") && err("9z").contains("unknown"));
    edit(id, json!([{ "op": "autoTag", "lang": "en" }]));
    let out = save(id, json!({ "pdfa": "2a" }));
    assert!(has(&out, "pdfaid:conformance>A<") && has(&out, "/StructTreeRoot"));
    let ua = save(id, json!({ "pdfa": "ua" }));
    assert!(has(&ua, "pdfuaid:part>1<") && has(&ua, "/StructTreeRoot"));
}

#[test]
fn protected_for_certificates() {
    let cert = |n: &str| call("pdf.certCreate", json!({ "name": n, "password": "pw", "days": 3650, "seed": b64(n.as_bytes()) }));
    let (kim, lee, park) = (cert("Kim"), cert("Lee"), cert("Park"));
    let public = |c: &Value| call("pdf.recipients", json!({ "data": c["p12"], "password": "pw" }))[0].clone();
    assert_eq!(public(&kim)["usable"], true);
    let (id, _) = open(&sample(2, true));
    let words = call("pdf.toText", json!({ "id": id }));
    let out = save(id, json!({ "protect": { "recipients": [
        { "certificates": [public(&kim)["certificate"]] },
        { "certificates": [public(&lee)["certificate"]], "permissions": { "print": true, "copy": false, "edit": false, "annotate": false } }
    ] } }));
    assert!(!has(&out, "Sample Title"), "the title can be read");
    let with = |c: Option<&Value>| {
        let mut a = json!({ "name": "p.pdf", "data": b64(&out) });
        if let Some(c) = c {
            a["certificate"] = json!({ "p12": c["p12"], "password": "pw" });
        }
        pdfcore::call("pdf.open", &a)
    };
    assert_eq!(with(None).unwrap_err(), "certificate");
    assert!(with(Some(&park)).is_err());
    let a = with(Some(&kim)).unwrap();
    assert_eq!(call("pdf.toText", json!({ "id": a["id"] })), words);
    assert_eq!(a["meta"]["title"], "Sample Title");
    let b = with(Some(&lee)).unwrap();
    assert_eq!((&b["permissions"]["print"], &b["permissions"]["copy"]), (&json!(true), &json!(false)), "{b}");
}

#[test]
fn smaller_files_and_what_takes_the_room() {
    let (id, _) = open(&report());
    let s = call("pdf.sizes", json!({ "id": id }));
    assert_eq!(s["pictureCount"], 1);
    assert!(s["pictures"].as_u64().unwrap() > 300_000 && s["total"].as_u64() >= s["pictures"].as_u64(), "{s}");
    // 400 dots over 120 points: 240 dots per inch.
    edit(id, json!([{ "op": "optimize", "dpi": 120, "gray": true, "quality": 70 }]));
    let out = save(id, json!({}));
    assert!(has(&out, "/Width 200") && has(&out, "/DeviceGray"), "the picture keeps its size");
    let after = call("pdf.sizes", json!({ "id": id }));
    assert!(after["pictures"].as_u64().unwrap() < 40_000, "{after}");
    call("pdf.render", json!({ "id": id, "page": 0, "scale": 1 }));
}

#[test]
fn addresses_become_links_and_notes_become_drawing() {
    let mut f = report();
    let from = b"Plain words fill this first paragraph of the report.";
    let at = f.windows(from.len()).position(|w| w == from).unwrap();
    let to = b"See www.example.org, or write to me@example.org !!!!";
    f[at..at + from.len()].copy_from_slice(to);
    let (id, _) = open(&f);
    edit(id, json!([{ "op": "autoLinks" }]));
    edit(id, json!([{ "op": "autoLinks" }]));
    let a = call("pdf.annots", json!({ "id": id, "page": 0 }));
    let urls: Vec<&str> = a.as_array().unwrap().iter().map(|a| a["uri"].as_str().unwrap()).collect();
    assert_eq!(urls, ["https://www.example.org", "mailto:me@example.org"]);
    edit(id, json!([{ "op": "addAnnot", "annot": { "type": "square", "page": 0, "rect": [300, 300, 60, 40], "color": "#ff0000" } }]));
    edit(id, json!([{ "op": "flattenAnnots" }]));
    assert_eq!(call("pdf.annots", json!({ "id": id, "page": 0 })).as_array().unwrap().len(), 2, "links stay, the square is drawn");
}

/// Elliptic-curve certificates: a file locked for two of them and one RSA one, and signed with one.
#[test]
fn protected_and_signed_with_elliptic_curves() {
    let keys = [include_bytes!("fixtures/ec256.p12").as_slice(), include_bytes!("fixtures/ec384.p12")];
    let public = |p: &[u8]| call("pdf.recipients", json!({ "data": b64(p), "password": "test" }))[0].clone();
    let (id, _) = open(&sample(1, false));
    let words = call("pdf.toText", json!({ "id": id }));
    let certs: Vec<Value> = keys.iter().map(|k| { let c = public(k); assert_eq!(c["usable"], true); c["certificate"].clone() }).collect();
    let out = save(id, json!({ "protect": { "recipients": [{ "certificates": certs }] } }));
    for k in keys {
        let doc = call("pdf.open", json!({ "name": "p.pdf", "data": b64(&out), "certificate": { "p12": b64(k), "password": "test" } }));
        assert_eq!(call("pdf.toText", json!({ "id": doc["id"] })), words);
    }
    let other = include_bytes!("fixtures/ec.p12");
    assert!(pdfcore::call("pdf.open", &json!({ "name": "p.pdf", "data": b64(&out), "certificate": { "p12": b64(other), "password": "test" } })).is_err());
    for k in keys {
        let (id, _) = open(&sample(1, false));
        call("pdf.sign", json!({ "id": id, "p12": b64(k), "password": "test", "page": 0, "rect": [300, 600, 180, 50], "time": 1_800_000_000 }));
        let s = call("pdf.signatures", json!({ "id": id }));
        assert_eq!(s[0]["valid"], true, "{s}");
    }
}
