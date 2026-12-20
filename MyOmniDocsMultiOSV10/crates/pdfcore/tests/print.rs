//! Files for a printing house (PDF/X): written, checked, and still looking the same.
mod common;
use common::*;
use serde_json::{json, Value};

const CONTENT: &str = "0.2 0.5 0.3 rg 20 320 80 60 re f\n\
 BT /F1 18 Tf 0 0 0 rg 20 290 Td (Printed words) Tj ET\n\
 0.8 0.2 0.2 rg 120 320 80 60 re f\n\
 q /Half gs 0.2 0.3 0.6 rg 160 300 80 50 re f Q\n\
 q 60 0 0 60 260 320 cm /Soft Do Q\n\
 q 60 0 0 60 330 320 cm /Hard Do Q\n\
 q 20 220 100 50 re W n /Blend sh Q\n\
 /Spot cs 1 scn 140 220 50 50 re f 0.4 scn 190 220 30 50 re f\n\
 /Lab cs 60 40 20 sc 240 220 50 50 re f\n\
 q 60 0 0 50 310 220 cm /Table Do Q\n\
 /Pattern cs /Tiles scn 20 150 100 50 re f\n\
 /Pattern cs /Fade scn 140 150 100 50 re f\n\
 q 60 0 0 50 260 150 cm BI /W 2 /H 1 /BPC 8 /CS /RGB ID \x7f\x33\x33\x33\x66\u{99} EI Q\n\
 /DeviceCMYK CS 0 0.2 0.9 0 SC 6 w 330 150 m 390 200 l S\n\
 /OC /Off BDC 1 0 0 rg 20 20 100 100 re f EMC\n\
 q 1 0 0 1 150 30 cm /Fm Do Q\n";

/// A page with every kind of colour, see-through things, a layer that is off, notes and actions.
fn page() -> Vec<u8> {
    let f = "/FunctionType 2 /Domain [0 1] /C0 [0.9 0.6 0.2] /C1 [0.2 0.3 0.5] /N 1";
    let rgb: Vec<u8> = (0..64).flat_map(|i| [(90 + i * 2) as u8, 120, (200 - i * 2) as u8]).collect();
    let soft: Vec<u8> = (0..64).map(|i| (i * 4) as u8).collect();
    let hard: Vec<u8> = (0..64).map(|i| if i % 8 < 4 { 255 } else { 0 }).collect();
    let im = "/Type /XObject /Subtype /Image /Width 8 /Height 8 /BitsPerComponent 8";
    assemble(
        &[
            b"<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /JavaScript /JS (1) >> /OCProperties << /OCGs [20 0 R] /D << /OFF [20 0 R] /Order [20 0 R] >> >> /Outlines 21 0 R >>".to_vec(),
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Contents 4 0 R /Annots [18 0 R 19 0 R] /Group << /S /Transparency /CS /DeviceRGB >> /Resources << \
              /Font << /F1 5 0 R >> /ExtGState << /Half << /Type /ExtGState /ca 0.5 /TR /Identity >> >> /XObject << /Soft 6 0 R /Hard 8 0 R /Table 12 0 R /Fm 16 0 R >> \
              /Shading << /Blend 10 0 R >> /ColorSpace << /Spot [/Separation /Gold /DeviceRGB 11 0 R] /Lab [/Lab << /WhitePoint [0.9642 1 0.8249] /Range [-100 100 -100 100] >>] >> \
              /Pattern << /Tiles 14 0 R /Fade 15 0 R >> /Properties << /Off 20 0 R >> >> >>"
                .to_vec(),
            stream("", CONTENT.chars().map(|c| c as u8).collect::<Vec<u8>>().as_slice()),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_vec(),
            stream(&format!("{im} /ColorSpace /DeviceRGB /SMask 7 0 R"), &rgb),
            stream(&format!("{im} /ColorSpace /DeviceGray"), &soft),
            stream(&format!("{im} /ColorSpace /DeviceRGB /SMask 9 0 R"), &rgb),
            stream(&format!("{im} /ColorSpace /DeviceGray"), &hard),
            format!("<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [20 0 120 0] /Function << {f} >> /Extend [true true] >>").into_bytes(),
            b"<< /FunctionType 2 /Domain [0 1] /C0 [1 1 1] /C1 [0.7 0.55 0.2] /N 1 >>".to_vec(),
            stream(&format!("{im} /ColorSpace [/Indexed /DeviceRGB 3 13 0 R]"), &(0..64).map(|i| (i % 4) as u8).collect::<Vec<u8>>()),
            stream("", &[200, 80, 80, 80, 140, 80, 60, 80, 140, 90, 90, 90]),
            stream("/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 /Resources << >>", b"0.8 0.5 0.4 rg 0 0 10 10 re f 0.3 0.4 0.6 rg 2 2 5 5 re f"),
            format!("<< /Type /Pattern /PatternType 2 /Shading << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [140 0 240 0] /Function << {f} >> /Extend [true true] >> >>").into_bytes(),
            stream("/Type /XObject /Subtype /Form /BBox [0 0 100 100] /Group << /S /Transparency >> /Resources << /ExtGState << /M 17 0 R >> >>", b"0.7 0.7 0.3 rg 0 0 60 60 re f /M gs 0.5 0.7 0.8 rg 30 30 60 60 re f"),
            b"<< /Type /ExtGState /BM /Multiply >>".to_vec(),
            b"<< /Type /Annot /Subtype /Link /Rect [20 280 120 310] /A << /S /URI /URI (https://example.org/) >> >>".to_vec(),
            b"<< /Type /Annot /Subtype /Square /Rect [280 40 380 100] /F 4 /C [0 0 1] /AP << /N 22 0 R >> >>".to_vec(),
            b"<< /Type /OCG /Name (Draft) >>".to_vec(),
            b"<< /Type /Outlines /First 23 0 R /Last 23 0 R /Count 1 >>".to_vec(),
            stream("/Type /XObject /Subtype /Form /BBox [0 0 100 60]", b"0.3 0.5 0.7 RG 4 w 4 4 92 52 re S"),
            b"<< /Title (Start) /Parent 21 0 R /A << /S /GoTo /D [3 0 R /Fit] >> >>".to_vec(),
        ],
        "",
    )
}

fn codes(v: &Value) -> Vec<&str> {
    v.as_array().unwrap().iter().map(|i| i["code"].as_str().unwrap()).collect()
}

fn shot(id: u32) -> Img {
    decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1 })))
}

#[test]
fn a_document_is_written_for_print_at_every_level() {
    let (id, _) = open(&page());
    let before = shot(id);
    for level in ["x1a", "x3", "x4"] {
        let found = call("pdf.archiveCheck", json!({ "id": id, "level": level }));
        let found = codes(&found);
        let mut want = vec!["xVersion", "xIntent", "trapped", "xInfo", "boxes", "xNotes", "xAction", "fontNotEmbedded", "transfer", "rgb", "transparency", "xLayers"];
        if level != "x1a" {
            want[9] = "rgbNoProfile";
        }
        if level == "x4" {
            want.truncate(10);
        }
        for w in &want {
            assert!(found.contains(w), "{level}: {w} is not in {found:?}");
        }
        assert_eq!(call("pdf.archiveCheck", json!({ "id": id, "level": level, "converted": true, "time": 1_798_675_200 })), json!([]), "{level}");
        let file = unb64(&call("pdf.save", json!({ "id": id, "pdfa": level, "compact": true, "time": 1_798_675_200 })));
        assert!(file.starts_with(if level == "x4" { b"%PDF-1.6" } else { b"%PDF-1.4" }));
        let (new, doc) = open(&file);
        assert_eq!(call("pdf.archiveCheck", json!({ "id": new, "level": level })), json!([]), "{level} after reading it again");
        assert_eq!(doc["meta"]["modified"], "2026-12-31T00:00:00Z");
        assert!(call("pdf.annots", json!({ "id": new, "page": 0 })).as_array().unwrap().is_empty());
        let outline = call("pdf.outline", json!({ "id": new }));
        assert_eq!((&outline[0]["title"], &outline[0]["page"]), (&json!("Start"), &json!(0)));
        let words = call("pdf.text", json!({ "id": new, "page": 0 })).to_string();
        assert!(words.contains("Printed words"), "{words}");
        // The page looks as before, as far as inks can show it.
        let after = shot(new);
        let (mut far, mut sum) = (Vec::new(), 0u64);
        for y in (2..400).step_by(4) {
            for x in (2..400).step_by(4) {
                let (a, b) = (before.px(x, y), after.px(x, y));
                let d = (0..3).map(|i| u64::from(a[i].abs_diff(b[i]))).max().unwrap();
                sum += d;
                if d > 45 {
                    far.push((x, y, a, b));
                }
            }
        }
        assert!(far.len() < 70 && sum / 10_000 < 6, "{level}: {} spots differ, {sum}: {:?}", far.len(), &far[..far.len().min(30)]);
    }
}

#[test]
fn the_parts_of_a_print_file() {
    let (id, _) = open(&page());
    let file = unb64(&call("pdf.save", json!({ "id": id, "pdfa": "x1a", "time": 1_798_675_200 })));
    let s = String::from_utf8_lossy(&file);
    for part in ["/GTS_PDFXVersion", "/OutputConditionIdentifier (CGATS TR 001)", "/Trapped /False", "/TrimBox", "/S /GTS_PDFX"] {
        assert!(s.contains(part), "{part}");
    }
    for part in ["/DeviceRGB", "/SMask", "/Group", "/Annots", "/JavaScript", "/OCProperties", "/URI"] {
        assert!(!s.contains(part), "{part} is still in the file");
    }
    // The special ink is kept, and told in process inks.
    assert!(s.contains("/Separation /Gold /DeviceCMYK"));
    let e = pdfcore::call("pdf.save", &json!({ "id": id, "pdfa": "x4", "protect": { "userPassword": "a" } })).unwrap_err();
    assert!(e.contains("password"), "{e}");
}

#[test]
fn boxes_of_the_sheet_are_kept() {
    let (id, _) = open(&page());
    edit(id, json!([{ "op": "crop", "pages": [0], "box": [20, 20, 360, 360] }]));
    let (new, _) = open(&unb64(&call("pdf.save", json!({ "id": id, "pdfa": "x3", "time": 1 }))));
    let file = unb64(&call("pdf.bytes", json!({ "id": new })));
    let s = String::from_utf8_lossy(&file);
    assert!(s.contains("/TrimBox [20 20 380 380]"), "{}", s.split("/TrimBox").nth(1).map(|x| &x[..40]).unwrap_or(""));
}

#[test]
fn symbols_are_embedded_for_an_archive_and_for_print() {
    let file = assemble(
        &[
            b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Contents 4 0 R /Resources << /Font << /S 5 0 R /Z 6 0 R >> >> >>".to_vec(),
            stream("", b"BT /S 60 Tf 20 280 Td (abW) Tj /Z 60 Tf 0 -120 Td (4Hn\\251) Tj ET"),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>".to_vec(),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /ZapfDingbats /Encoding << /Differences [52 /a19] >> >>".to_vec(),
        ],
        "",
    );
    let (id, _) = open(&file);
    let before = shot(id);
    for level in ["2b", "x3"] {
        assert!(codes(&call("pdf.archiveCheck", json!({ "id": id, "level": level }))).contains(&"fontNotEmbedded"));
        assert_eq!(call("pdf.archiveCheck", json!({ "id": id, "level": level, "converted": true, "time": 1 })), json!([]), "{level}");
        let (new, _) = open(&unb64(&call("pdf.save", json!({ "id": id, "pdfa": level, "time": 1 }))));
        let after = shot(new);
        let (mut ink, mut far) = (0, 0);
        for y in 0..400 {
            for x in 0..400 {
                let (a, b) = (before.px(x, y)[0], after.px(x, y)[0]);
                ink += usize::from(a < 100);
                far += usize::from(a.abs_diff(b) > 90);
            }
        }
        assert!(ink > 2000 && far < 60, "{level}: {far} of {ink} spots differ");
    }
}

/// The profile a printing house hands out takes the place of the usual print condition.
#[test]
fn a_print_condition_of_ones_own() {
    let (id, _) = open(&page());
    // The own profile, under another name and with its cyan and black the other way round.
    let file = unb64(&call("pdf.save", json!({ "id": id, "pdfa": "x4", "time": 1 })));
    let profile = call("pdf.ownPress", json!({}));
    let mut data = unb64(&profile);
    let at = data.windows(17).position(|w| w == b"Coated paper, web").unwrap();
    data[at..at + 39].copy_from_slice(b"Uncoated FOGRA47 of the printing house ");
    let b64 = common::b64(&data);
    let said = call("pdf.pressProfile", json!({ "data": b64 }));
    assert_eq!((&said["condition"], &said["version"]), (&json!("FOGRA47"), &json!(2)), "{said}");
    assert!(said["name"].as_str().unwrap().starts_with("Uncoated FOGRA47"));
    for level in ["x1a", "x4"] {
        let new = unb64(&call("pdf.save", json!({ "id": id, "pdfa": level, "press": b64, "time": 1 })));
        let s = String::from_utf8_lossy(&new);
        assert!(s.contains("/OutputConditionIdentifier (FOGRA47)") && !s.contains("CGATS TR 001"), "{level}");
        let (new, _) = open(&new);
        assert_eq!(call("pdf.archiveCheck", json!({ "id": new, "level": level })), json!([]), "{level}");
    }
    // The next file is for the usual condition again.
    let again = unb64(&call("pdf.save", json!({ "id": id, "pdfa": "x4", "time": 1 })));
    assert!(again == file);
    // A version 4 profile is too new for the older levels, and what is no profile is refused.
    data[8] = 4;
    let e = pdfcore::call("pdf.save", &json!({ "id": id, "pdfa": "x3", "press": common::b64(&data) })).unwrap_err();
    assert!(e.contains("version 4"), "{e}");
    assert!(pdfcore::call("pdf.pressProfile", &json!({ "data": common::b64(b"no profile at all") })).is_err());
    if let Ok(real) = std::fs::read("C:/Windows/System32/spool/drivers/color/RSWOP.icm") {
        let said = call("pdf.pressProfile", json!({ "data": common::b64(&real) }));
        let new = unb64(&call("pdf.save", json!({ "id": id, "pdfa": "x1a", "press": common::b64(&real), "time": 1 })));
        let (new, _) = open(&new);
        assert_eq!(call("pdf.archiveCheck", json!({ "id": new, "level": "x1a" })), json!([]), "{said}");
        println!("{said}");
    }
}
