//! Package draw: ink objects round-trip through PPTX as native OOXML ink (p14:contentPart +
//! InkML part, picture fallback). The native path is checked with the fidelity stash stripped; the
//! file is written to target/test-out/ink.pptx for a manual check in another program.

use myspeech_core::bundle::{self, Bundle};
use myspeech_core::{export_document, open_document};
use serde_json::{json, Value};

fn ink_el(id: &str, x: f64, y: f64, strokes: Value) -> Value {
    json!({ "id": id, "type": "ink", "name": id, "x": x, "y": y, "w": 300, "h": 160, "rot": 0, "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false,
        "view": { "w": 300, "h": 160 }, "strokes": strokes })
}

fn doc() -> Value {
    let wave: Vec<Value> = (0..40).map(|i| { let r = |v: f64| (v * 100.0).round() / 100.0; json!([r(4.0 + i as f64 * 7.3), r(80.0 + (i as f64 / 4.0).sin() * 60.0), r(0.3 + (i as f64 / 40.0) * 0.6), i * 15]) }).collect();
    let line: Vec<Value> = (0..10).map(|i| json!([10.0 + i as f64 * 28.0, 140.0, 0.5, 700 + i * 20])).collect();
    let hl: Vec<Value> = (0..10).map(|i| json!([12.0 + i as f64 * 27.0, 20.0, 0.5, i * 10])).collect();
    let pencil: Vec<Value> = (0..12).map(|i| json!([20.0 + i as f64 * 20.0, 60.0 + (i % 2) as f64 * 30.0, 0.5, i * 30])).collect();
    let els = vec![
        ink_el("inkA", 100.0, 100.0, json!([{ "tool": "pen", "color": "#e71224", "width": 4, "opacity": 1, "effect": "none", "pts": wave }, { "tool": "pen", "color": "theme:accent1", "width": 3, "opacity": 1, "effect": "galaxy", "pts": line }])),
        ink_el("inkB", 500.0, 300.0, json!([{ "tool": "highlighter", "color": "#ffff00", "width": 18, "opacity": 0.5, "effect": "none", "pts": hl }, { "tool": "pencil", "color": "#404040", "width": 2, "opacity": 1, "effect": "none", "pts": pencil }])),
    ];
    json!({
        "format": "myspeech", "version": 1, "id": "d", "title": "Ink", "author": "", "created": "2026-12-01T00:00:00.000Z", "modified": "2026-12-01T00:00:00.000Z",
        "size": { "w": 1280, "h": 720, "preset": "16:9" },
        "theme": { "id": "t", "name": "T", "colors": { "bg": "#ffffff", "text": "#111111", "title": "#222222", "accent1": "#4472c4", "accent2": "#ed7d31", "accent3": "#a5a5a5", "accent4": "#ffc000", "accent5": "#5b9bd5", "accent6": "#70ad47", "link": "#0563c1" }, "fonts": { "heading": "Arial", "body": "Arial" }, "background": { "type": "solid", "color": "#ffffff" } },
        "master": { "background": null, "elements": [] }, "sections": [],
        "slides": [{ "id": "s1", "layout": "blank", "background": null, "hidden": false, "hideMaster": false, "elements": els, "notes": "",
            "transition": { "effect": "none", "duration": 0.7, "direction": "left", "advance": { "onClick": true, "after": null } },
            "animations": [{ "id": "a1", "target": "inkA", "kind": "entrance", "effect": "replay", "start": "click", "duration": 1.5, "delay": 0, "repeat": 1 }], "comments": [] }],
        "media": {}, "settings": { "loop": false, "kiosk": false, "showNotesFont": 18, "usePresenter": true }
    })
}

fn strip(pptx: &[u8]) -> Vec<u8> {
    let z = myspeech_core::zip::read(pptx).unwrap();
    let mut w = myspeech_core::zip::ZipWriter::new();
    for (n, d) in &z.entries {
        if n.ends_with(".xml") {
            let mut s = String::from_utf8(d.clone()).unwrap();
            while let Some(i) = s.find("<p:ext uri=\"{6F7A1B52-3D9C-4E21-9A55-4D5953504545}\">") {
                let j = s[i..].find("</p:ext>").unwrap() + i + 8;
                s.replace_range(i..j, "");
            }
            w.add(n, s.replace("<p:extLst></p:extLst>", "").as_bytes(), true).unwrap();
        } else {
            w.add(n, d, false).unwrap();
        }
    }
    w.finish().unwrap()
}

fn els_of(pptx: &[u8]) -> Vec<Value> {
    let b = bundle::decode(&open_document(pptx, None).unwrap()).unwrap();
    let d: Value = serde_json::from_str(&b.json).unwrap();
    d["slides"][0]["elements"].as_array().unwrap().clone()
}

#[test]
fn ink_round_trip_native_and_stash() {
    let b = bundle::encode(&Bundle { json: serde_json::to_string(&doc()).unwrap(), media: vec![] });
    let full = export_document(&b, "pptx", None, b"").unwrap();
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("test-out");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("ink.pptx"), &full).unwrap();
    std::fs::write(dir.join("ink-native.pptx"), strip(&full)).unwrap();
    let z = myspeech_core::zip::read(&full).unwrap();
    // parts, content types, relationships
    for p in ["ppt/ink/ink1.xml", "ppt/ink/ink2.xml"] {
        let x = String::from_utf8(z.get(p).unwrap_or_else(|| panic!("{p}")).to_vec()).unwrap();
        assert!(x.contains("<inkml:ink xmlns:inkml=\"http://www.w3.org/2003/InkML\">") && x.contains("<inkml:trace"), "{p} is InkML");
    }
    let ct = String::from_utf8(z.get("[Content_Types].xml").unwrap().to_vec()).unwrap();
    assert!(ct.contains("PartName=\"/ppt/ink/ink1.xml\" ContentType=\"application/inkml+xml\""), "content type");
    let rels = String::from_utf8(z.get("ppt/slides/_rels/slide1.xml.rels").unwrap().to_vec()).unwrap();
    assert!(rels.contains("relationships/customXml\" Target=\"../ink/ink1.xml\""), "ink relationship: {rels}");
    let s1 = String::from_utf8(z.get("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
    assert_eq!(s1.matches("<p:contentPart p14:bwMode=\"auto\" r:id=").count(), 2, "two content parts");
    assert!(s1.contains("Requires=\"p14\"") && s1.contains("<mc:Fallback><p:pic>"), "picture fallback");
    let ink1 = String::from_utf8(z.get("ppt/ink/ink1.xml").unwrap().to_vec()).unwrap();
    assert!(ink1.contains("value=\"#4472C4\"") || ink1.contains("value=\"#4472c4\""), "theme colour resolved");
    assert!(ink1.contains("name=\"inkEffects\" value=\"galaxy\""));
    let ink2 = String::from_utf8(z.get("ppt/ink/ink2.xml").unwrap().to_vec()).unwrap();
    assert!(ink2.contains("value=\"maskPen\"") && !ink2.contains("value=\"pencil\""), "highlighter brush; the pencil as a pen (some programs close on a guessed pencil brush)");
    // fallback PNG
    let png_rel = rels.split("Target=\"../media/").nth(1).unwrap().split('"').next().unwrap();
    assert!(z.get(&format!("ppt/media/{png_rel}")).unwrap().starts_with(&[0x89, b'P', b'N', b'G']));

    // with the stash: exactly the original element
    let back = els_of(&full);
    let orig = doc()["slides"][0]["elements"].clone();
    assert_eq!(back.len(), 2);
    assert_eq!(back[0]["strokes"], orig[0]["strokes"], "stash round trip is exact");
    assert_eq!(back[0]["type"], "ink");

    // native only (as another program would leave it): ink with the same strokes, places and timing
    let nat = els_of(&strip(&full));
    assert_eq!(nat.len(), 2, "both ink objects read back natively: {nat:?}");
    let a = &nat[0];
    assert_eq!(a["type"], "ink");
    // the frame is the strokes' own bounds (points ± half the drawn width)
    let slide_x = |e: &Value, s: usize, i: usize| e["x"].as_f64().unwrap() + e["strokes"][s]["pts"][i][0].as_f64().unwrap() * e["w"].as_f64().unwrap() / e["view"]["w"].as_f64().unwrap();
    let slide_y = |e: &Value, s: usize, i: usize| e["y"].as_f64().unwrap() + e["strokes"][s]["pts"][i][1].as_f64().unwrap() * e["h"].as_f64().unwrap() / e["view"]["h"].as_f64().unwrap();
    for (s, i) in [(0, 0), (0, 20), (0, 39), (1, 5)] {
        let (ox, oy) = (100.0 + orig[0]["strokes"][s]["pts"][i][0].as_f64().unwrap(), 100.0 + orig[0]["strokes"][s]["pts"][i][1].as_f64().unwrap());
        assert!((slide_x(a, s, i) - ox).abs() < 0.2 && (slide_y(a, s, i) - oy).abs() < 0.2, "point {s}/{i} at ({}, {}) not ({ox}, {oy})", slide_x(a, s, i), slide_y(a, s, i));
    }
    let st = a["strokes"].as_array().unwrap();
    assert_eq!(st.len(), 2);
    assert_eq!(st[0]["color"], "#e71224");
    assert_eq!(st[1]["effect"], "galaxy");
    let p0 = &st[0]["pts"];
    assert_eq!(p0.as_array().unwrap().len(), 40);
    assert!((p0[39][3].as_f64().unwrap() - 585.0).abs() < 1.0, "times kept");
    assert!((p0[0][2].as_f64().unwrap() - 0.3).abs() < 0.01 && (p0[39][2].as_f64().unwrap() - 0.89).abs() < 0.01, "pressure kept");
    assert!((st[0]["width"].as_f64().unwrap() - 4.0).abs() < 0.1, "width {}", st[0]["width"]);
    assert!((st[1]["pts"][0][3].as_f64().unwrap() - 700.0).abs() < 1.0, "the second stroke starts later");
    let b2 = nat[1]["strokes"].as_array().unwrap();
    assert_eq!(b2[0]["tool"], "highlighter");
    assert_eq!(b2[1]["tool"], "pen", "natively a pencil comes back as a pen");
}

/// Ink written by other programs uses difference-encoded traces (', ") without separators.
#[test]
fn standard_inkml_imports() {
    let b = bundle::encode(&Bundle { json: serde_json::to_string(&doc()).unwrap(), media: vec![] });
    let full = strip(&export_document(&b, "pptx", None, b"").unwrap());
    let z = myspeech_core::zip::read(&full).unwrap();
    let mut w = myspeech_core::zip::ZipWriter::new();
    let ppt = "<inkml:ink xmlns:inkml=\"http://www.w3.org/2003/InkML\"><inkml:definitions><inkml:context xml:id=\"ctx0\"><inkml:inkSource xml:id=\"inkSrc0\"><inkml:traceFormat><inkml:channel name=\"X\" type=\"integer\" max=\"32767\" units=\"cm\"/><inkml:channel name=\"Y\" type=\"integer\" max=\"32767\" units=\"cm\"/><inkml:channel name=\"F\" type=\"integer\" max=\"32767\" units=\"dev\"/><inkml:channel name=\"T\" type=\"integer\" max=\"2.14748E9\" units=\"dev\"/></inkml:traceFormat><inkml:channelProperties><inkml:channelProperty channel=\"X\" name=\"resolution\" value=\"1000\" units=\"1/cm\"/><inkml:channelProperty channel=\"Y\" name=\"resolution\" value=\"1000\" units=\"1/cm\"/><inkml:channelProperty channel=\"F\" name=\"resolution\" value=\"0\" units=\"1/dev\"/><inkml:channelProperty channel=\"T\" name=\"resolution\" value=\"1\" units=\"1/dev\"/></inkml:channelProperties></inkml:inkSource><inkml:timestamp xml:id=\"ts0\" timeString=\"2026-12-01T10:00:00.000\"/></inkml:context><inkml:brush xml:id=\"br0\"><inkml:brushProperty name=\"width\" value=\"0.05\" units=\"cm\"/><inkml:brushProperty name=\"height\" value=\"0.05\" units=\"cm\"/><inkml:brushProperty name=\"color\" value=\"#00B050\"/></inkml:brush></inkml:definitions><inkml:trace contextRef=\"#ctx0\" brushRef=\"#br0\">1000 2000 16000 0,'500'0'0'16,'500'0'0'16,'500'100'0'16,\"0\"0\"0\"0</inkml:trace></inkml:ink>";
    for (n, d) in &z.entries {
        if n == "ppt/ink/ink1.xml" {
            w.add(n, ppt.as_bytes(), true).unwrap();
        } else {
            w.add(n, d, n.ends_with(".xml")).unwrap();
        }
    }
    let els = els_of(&w.finish().unwrap());
    let st = els[0]["strokes"].as_array().unwrap();
    assert_eq!(st.len(), 1);
    assert_eq!(st[0]["color"], "#00b050");
    let pts = st[0]["pts"].as_array().unwrap();
    assert_eq!(pts.len(), 5);
    assert_eq!(pts[4][3].as_f64().unwrap(), 64.0, "second differences continue the time");
    assert!(pts[4][0].as_f64().unwrap() > pts[0][0].as_f64().unwrap(), "x grows");
}

/// OpenDocument has no ink: each stroke goes out as a path in the pen colour (a group per ink object).
#[test]
fn ink_exports_to_odp_as_paths() {
    let b = bundle::encode(&Bundle { json: serde_json::to_string(&doc()).unwrap(), media: vec![] });
    let odp = export_document(&b, "odp", None, b"").unwrap();
    let z = myspeech_core::zip::read(&odp).unwrap();
    let c = String::from_utf8(z.get("content.xml").unwrap().to_vec()).unwrap();
    assert!(c.contains("<draw:g draw:name=\"inkA\">") && c.contains("<draw:g draw:name=\"inkB\">"), "groups");
    assert_eq!(c.matches("svg:viewBox=\"0 0 300 160\" svg:d=\"M").count(), 4, "one path per stroke");
    let back = els_of(&odp);
    assert!(back.iter().any(|e| e["type"] == "group" || e["type"] == "freeform" || e["type"] == "ink"), "reads back");
}
