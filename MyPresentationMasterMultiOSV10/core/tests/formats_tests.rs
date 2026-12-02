//! Format tests: package validation, charts with embedded workbooks, comments, custom shows,
//! header/footer, .ppsx / .potx, password encryption, OpenDocument, SmartArt import, .ppt import.

use myspeech_core::bundle::{self, Bundle, MediaEntry};
use myspeech_core::{call, detect_format, export_document, open_document};
use serde_json::{json, Value};
use std::collections::HashSet;

fn png() -> Vec<u8> {
    let px = vec![200u8; 4 * 4 * 3];
    myspeech_core::png::encode_rgb(4, 4, &px)
}

fn tb(text: &str) -> Value {
    json!({ "paragraphs": [{ "align": "left", "level": 0, "bullet": null, "lineHeight": 1.2, "spaceBefore": 0, "spaceAfter": 0, "runs": [{ "text": text, "size": 20 }] }],
            "vAlign": "top", "inset": { "l": 10, "t": 6, "r": 10, "b": 6 }, "autofit": "none", "wrap": true, "columns": 1 })
}

fn el(id: &str, ty: &str, x: f64, y: f64, w: f64, h: f64, extra: Value) -> Value {
    let mut v = json!({ "id": id, "type": ty, "name": "", "x": x, "y": y, "w": w, "h": h, "rot": 0, "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false });
    if let (Some(o), Value::Object(e)) = (v.as_object_mut(), extra) {
        for (k, val) in e {
            o.insert(k, val);
        }
    }
    v
}

const KINDS: [&str; 8] = ["column", "bar", "line", "area", "pie", "doughnut", "scatter", "radar"];

fn doc() -> Value {
    let charts: Vec<Value> = KINDS
        .iter()
        .enumerate()
        .map(|(i, k)| {
            el(&format!("c{i}"), "chart", 20.0 + (i % 4) as f64 * 310.0, 20.0 + (i / 4) as f64 * 340.0, 300.0, 320.0, json!({ "chart": {
                "kind": k, "categories": if *k == "scatter" { json!(["1", "2", "3"]) } else { json!(["Q1", "Q2", "Q3"]) },
                "series": [{ "name": "Sales", "values": [1, 2.5, 3] }, { "name": "Cost", "values": [2, 1, 4], "color": "#00aa00" }],
                "title": format!("{k} chart"), "legend": if i % 2 == 0 { "right" } else { "bottom" }, "labels": i % 3 == 0, "stacked": *k == "area" || *k == "column", "gridlines": i % 2 == 0 } }))
        })
        .collect();
    let s1 = json!({ "id": "s1", "layout": "title", "background": null, "hidden": false, "hideMaster": false,
        "elements": [
            el("t1", "text", 100.0, 100.0, 1000.0, 120.0, json!({ "placeholder": "title", "fill": { "type": "none" }, "text": tb("Formats 한글") })),
            el("sh", "shape", 100.0, 300.0, 300.0, 150.0, json!({ "shape": "roundRect", "adj": [0.2], "fill": { "type": "solid", "color": "#336699" }, "line": { "color": "#000000", "width": 2, "dash": "dash", "head": "none", "tail": "none" }, "text": tb("Shape"), "rot": 30 })),
            el("im", "image", 500.0, 300.0, 200.0, 200.0, json!({ "media": "img", "crop": { "l": 0.1, "t": 0, "r": 0, "b": 0 }, "filters": {}, "radius": 0, "line": null, "mask": null })),
            el("num", "text", 1140.0, 670.0, 110.0, 34.0, json!({ "placeholder": "number", "fill": { "type": "none" }, "text": tb("1") })),
            el("tb1", "table", 800.0, 300.0, 300.0, 80.0, json!({ "cols": [150, 150], "rows": [
                { "h": 40, "cells": [{ "text": tb("A"), "fill": null, "rowSpan": 1, "colSpan": 1, "merged": false }, { "text": tb("B"), "fill": null, "rowSpan": 1, "colSpan": 1, "merged": false }] },
                { "h": 40, "cells": [{ "text": tb("1"), "fill": null, "rowSpan": 1, "colSpan": 1, "merged": false }, { "text": tb("2"), "fill": null, "rowSpan": 1, "colSpan": 1, "merged": false }] }],
                "style": { "header": true, "banded": false, "firstCol": false, "borderColor": "#bfc5cc", "borderWidth": 1 } })),
            el("ln", "line", 100.0, 600.0, 400.0, 0.0, json!({ "line": { "color": "#ff0000", "width": 3, "dash": "solid", "head": "none", "tail": "triangle" }, "connector": null })),
            el("ff", "freeform", 700.0, 520.0, 200.0, 150.0, json!({ "path": "M0 0 L1000 0 L500 1000 Z", "closed": true, "fill": { "type": "solid", "color": "#ffcc00" }, "line": { "color": "#000000", "width": 1, "dash": "solid" } }))
        ],
        "notes": "Speaker notes\nsecond line", "transition": { "effect": "push", "duration": 1.0, "direction": "right", "advance": { "onClick": true, "after": 3 } },
        "animations": [], "comments": [{ "id": "k1", "author": "Kim", "text": "Check & fix <this>", "time": "2026-11-30T10:00:00.000Z", "x": 120, "y": 80,
                                          "replies": [{ "id": "k2", "author": "Lee", "text": "Done", "time": "2026-11-30T11:00:00.000Z" }] }] });
    let s2 = json!({ "id": "s2", "layout": "blank", "background": { "type": "solid", "color": "#202020" }, "hidden": true, "hideMaster": false,
        "elements": charts, "notes": "", "transition": { "effect": "fade", "duration": 0.7, "direction": "left", "advance": { "onClick": true, "after": null } }, "animations": [], "comments": [] });
    let s3 = json!({ "id": "s3", "layout": "title-content", "background": null, "hidden": false, "hideMaster": false,
        "elements": [el("g1", "group", 100.0, 100.0, 600.0, 200.0, json!({ "name": "Diagram process", "children": [
            el("g1a", "shape", 100.0, 100.0, 250.0, 200.0, json!({ "shape": "roundRect", "adj": null, "fill": { "type": "solid", "color": "theme:accent1" }, "line": null, "text": tb("Step 1") })),
            el("g1b", "shape", 450.0, 100.0, 250.0, 200.0, json!({ "shape": "roundRect", "adj": null, "fill": { "type": "solid", "color": "theme:accent2" }, "line": null, "text": tb("Step 2") }))
        ] }))],
        "notes": "", "transition": { "effect": "none", "duration": 0.7, "direction": "left", "advance": { "onClick": true, "after": null } }, "animations": [], "comments": [] });
    json!({
        "format": "myspeech", "version": 1, "id": "d1", "title": "Formats", "author": "Tester",
        "created": "2026-12-01T00:00:00.000Z", "modified": "2026-12-01T00:00:00.000Z",
        "size": { "w": 1280, "h": 720, "preset": "16:9" },
        "theme": { "id": "t", "name": "T", "colors": { "bg": "#ffffff", "text": "#111111", "title": "#222222", "accent1": "#4472c4", "accent2": "#ed7d31", "accent3": "#a5a5a5", "accent4": "#ffc000", "accent5": "#5b9bd5", "accent6": "#70ad47", "link": "#0563c1" },
                   "fonts": { "heading": "Arial", "body": "Arial" }, "background": { "type": "solid", "color": "#ffffff" } },
        "master": { "background": null, "elements": [] },
        "sections": [{ "id": "a", "name": "Intro", "start": "s1" }, { "id": "b", "name": "Data", "start": "s2" }],
        "slides": [s1, s2, s3],
        "media": { "img": { "mime": "image/png", "name": "a.png" } },
        "settings": { "loop": false, "kiosk": false, "showNotesFont": 18, "usePresenter": true },
        "customShows": [{ "id": "cs1", "name": "Short", "slides": ["s3", "s1"] }],
        "headerFooter": { "slideNumber": true, "footer": false, "date": false, "header": false }
    })
}

fn bundle_bytes() -> Vec<u8> {
    bundle::encode(&Bundle { json: serde_json::to_string(&doc()).unwrap(), media: vec![MediaEntry { id: "img".into(), mime: "image/png".into(), data: png() }] })
}

fn out(name: &str, data: &[u8]) {
    let d = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("test-out");
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(d.join(name), data).unwrap();
}

/// Every part well-formed, every internal relationship resolves, every part has a content type.
fn validate_ooxml(data: &[u8]) {
    let z = myspeech_core::zip::read(data).expect("zip");
    let names: HashSet<String> = z.names().map(|s| s.to_string()).collect();
    let ct = myspeech_core::xml::parse(z.get("[Content_Types].xml").unwrap()).unwrap();
    let mut defaults = HashSet::new();
    let mut overrides = HashSet::new();
    for c in ct.elements() {
        if let Some(e) = c.attr("Extension") {
            defaults.insert(e.to_ascii_lowercase());
        }
        if let Some(p) = c.attr("PartName") {
            overrides.insert(p.trim_start_matches('/').to_string());
            assert!(names.contains(p.trim_start_matches('/')), "override for a missing part {p}");
        }
    }
    for n in &names {
        if n == "[Content_Types].xml" {
            continue;
        }
        let ext = n.rsplit('.').next().unwrap().to_ascii_lowercase();
        assert!(overrides.contains(n) || defaults.contains(&ext), "no content type for {n}");
        if n.ends_with(".xml") || n.ends_with(".rels") {
            myspeech_core::xml::parse(z.get(n).unwrap()).unwrap_or_else(|e| panic!("{n}: {e}"));
        }
        if n.ends_with(".rels") {
            let base = n.replace("_rels/", "").trim_end_matches(".rels").to_string();
            let dir = base.rsplit_once('/').map(|x| x.0).unwrap_or("");
            let rels = myspeech_core::xml::parse(z.get(n).unwrap()).unwrap();
            for r in rels.elements() {
                if r.attr("TargetMode") == Some("External") {
                    continue;
                }
                let t = r.attr("Target").unwrap();
                let mut parts: Vec<&str> = if t.starts_with('/') { vec![] } else { dir.split('/').filter(|s| !s.is_empty()).collect() };
                for seg in t.trim_start_matches('/').split('/') {
                    if seg == ".." {
                        parts.pop();
                    } else {
                        parts.push(seg);
                    }
                }
                let full = parts.join("/");
                assert!(names.contains(&full), "{n}: target {t} → {full} is missing");
            }
        }
    }
}

#[test]
fn pptx_package_is_valid_and_round_trips_extras() {
    let b = bundle_bytes();
    let pptx = export_document(&b, "pptx", None, b"").unwrap();
    out("formats.pptx", &pptx);
    validate_ooxml(&pptx);
    let z = myspeech_core::zip::read(&pptx).unwrap();
    for i in 1..=8 {
        assert!(z.get(&format!("ppt/embeddings/Microsoft_Excel_Worksheet{i}.xlsx")).is_some(), "workbook {i}");
        let c = String::from_utf8(z.get(&format!("ppt/charts/chart{i}.xml")).unwrap().to_vec()).unwrap();
        assert!(c.contains("<c:externalData"), "externalData {i}");
    }
    assert!(z.get("ppt/authors.xml").is_some() && z.names().any(|n| n.starts_with("ppt/comments/modernComment_")) && z.get("ppt/commentAuthors.xml").is_none());
    assert!(z.get("ppt/handoutMasters/handoutMaster1.xml").is_some());
    let pres = String::from_utf8(z.get("ppt/presentation.xml").unwrap().to_vec()).unwrap();
    assert!(pres.contains("<p:custShowLst>") && pres.contains("p14:sectionLst"));
    let s1 = String::from_utf8(z.get("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
    assert!(s1.contains("type=\"slidenum\""), "slide number field");

    // import
    assert_eq!(detect_format(&pptx), "pptx");
    let (d, _) = decode(&open_document(&pptx, None).unwrap());
    assert_eq!(d["_source"]["format"], "pptx");
    let slides = d["slides"].as_array().unwrap();
    assert_eq!(slides.len(), 3);
    assert_eq!(slides[0]["notes"], "Speaker notes\nsecond line");
    assert_eq!(slides[1]["hidden"], true);
    let cm = &slides[0]["comments"][0];
    assert_eq!(cm["author"], "Kim");
    assert_eq!(cm["text"], "Check & fix <this>");
    assert!((cm["x"].as_f64().unwrap() - 120.0).abs() < 1.0);
    assert_eq!(d["customShows"][0]["name"], "Short");
    assert_eq!(d["customShows"][0]["slides"].as_array().unwrap().len(), 2);
    assert_eq!(d["customShows"][0]["slides"][0], slides[2]["id"]);
    assert_eq!(d["headerFooter"]["slideNumber"], true);
    assert_eq!(d["sections"].as_array().unwrap().len(), 2);
    assert!(slides[0]["elements"].as_array().unwrap().iter().any(|e| e["placeholder"] == "number"));
    // charts: every kind + options
    let charts: Vec<&Value> = slides[1]["elements"].as_array().unwrap().iter().filter(|e| e["type"] == "chart").collect();
    assert_eq!(charts.len(), 8);
    for (i, c) in charts.iter().enumerate() {
        let ch = &c["chart"];
        assert_eq!(ch["kind"], KINDS[i], "kind {i}");
        assert_eq!(ch["series"].as_array().unwrap().len(), 2);
        assert_eq!(ch["series"][0]["values"][1].as_f64().unwrap(), 2.5);
        assert_eq!(ch["series"][1]["name"], "Cost");
        assert_eq!(ch["title"], format!("{} chart", KINDS[i]));
        assert_eq!(ch["legend"], if i % 2 == 0 { "right" } else { "bottom" });
        assert_eq!(ch["labels"], i % 3 == 0, "labels {i}");
        if matches!(KINDS[i], "area" | "column") {
            assert_eq!(ch["stacked"], true, "stacked {i}");
        }
        if !matches!(KINDS[i], "pie" | "doughnut") {
            assert_eq!(ch["gridlines"], i % 2 == 0, "gridlines {i}");
        }
    }
}

fn decode(b: &[u8]) -> (Value, Bundle) {
    let bun = bundle::decode(b).unwrap();
    (serde_json::from_str(&bun.json).unwrap(), bun)
}

#[test]
fn chart_values_come_from_the_workbook_when_caches_are_missing() {
    let b = bundle_bytes();
    let pptx = export_document(&b, "pptx", None, b"").unwrap();
    // strip the caches of chart1 and re-zip
    let z = myspeech_core::zip::read(&pptx).unwrap();
    let mut w = myspeech_core::zip::ZipWriter::new();
    for (n, d) in &z.entries {
        if n == "ppt/charts/chart1.xml" {
            let s = String::from_utf8(d.clone()).unwrap();
            let mut t = String::new();
            let mut rest = s.as_str();
            while let Some(i) = rest.find("<c:numCache>") {
                t.push_str(&rest[..i]);
                let j = rest[i..].find("</c:numCache>").unwrap() + i + "</c:numCache>".len();
                rest = &rest[j..];
            }
            t.push_str(rest);
            w.add(n, t.as_bytes(), true).unwrap();
        } else {
            w.add(n, d, true).unwrap();
        }
    }
    let stripped = w.finish().unwrap();
    let (d, _) = decode(&open_document(&stripped, None).unwrap());
    let ch = d["slides"][1]["elements"].as_array().unwrap().iter().find(|e| e["type"] == "chart").unwrap()["chart"].clone();
    assert_eq!(ch["series"][0]["values"][1].as_f64().unwrap(), 2.5);
    assert_eq!(ch["series"][1]["values"][2].as_f64().unwrap(), 4.0);
}

#[test]
fn ppsx_and_potx() {
    let b = bundle_bytes();
    for (kind, ct) in [("ppsx", "presentationml.slideshow.main+xml"), ("potx", "presentationml.template.main+xml")] {
        let x = export_document(&b, kind, None, b"").unwrap();
        out(&format!("formats.{kind}"), &x);
        validate_ooxml(&x);
        let z = myspeech_core::zip::read(&x).unwrap();
        assert!(String::from_utf8_lossy(z.get("[Content_Types].xml").unwrap()).contains(ct));
        let (d, _) = decode(&open_document(&x, None).unwrap());
        assert_eq!(d["_source"]["format"], kind);
        assert_eq!(d["_source"]["slideshow"], kind == "ppsx");
        assert_eq!(d["_source"]["template"], kind == "potx");
    }
}

#[test]
fn password_protected_pptx() {
    let b = bundle_bytes();
    let enc = export_document(&b, "pptx", Some("s3cret 비번"), b"0123456789abcdef").unwrap();
    out("formats-protected.pptx", &enc);
    assert_eq!(&enc[..8], &myspeech_core::cfb::SIGNATURE);
    assert_eq!(detect_format(&enc), "encrypted");
    let e = open_document(&enc, None).unwrap_err();
    assert!(e.starts_with("E_PASSWORD_REQUIRED"), "{e}");
    let e = open_document(&enc, Some("nope")).unwrap_err();
    assert!(e.starts_with("E_PASSWORD_WRONG"), "{e}");
    let (d, _) = decode(&open_document(&enc, Some("s3cret 비번")).unwrap());
    assert_eq!(d["_source"]["encrypted"], true);
    assert_eq!(d["slides"].as_array().unwrap().len(), 3);
    // wasm ABI op 5 / 6
    let opts = |o: Value| {
        let j = serde_json::to_vec(&o).unwrap();
        let mut v = (j.len() as u32).to_le_bytes().to_vec();
        v.extend(j);
        v
    };
    let mut inp = opts(json!({ "format": "pptx", "password": "pw", "seed": "a1b2c3" }));
    inp.extend(&b);
    let enc2 = call(6, &inp).unwrap();
    let mut inp = opts(json!({ "password": "pw" }));
    inp.extend(&enc2);
    assert!(call(5, &inp).is_ok());
    assert_eq!(call(7, &enc2).unwrap(), b"encrypted");
}

#[test]
fn opendocument_round_trip() {
    let b = bundle_bytes();
    let odp = export_document(&b, "odp", None, b"").unwrap();
    out("formats.odp", &odp);
    assert_eq!(detect_format(&odp), "odp");
    let z = myspeech_core::zip::read(&odp).unwrap();
    assert_eq!(z.entries[0].0, "mimetype");
    for n in ["content.xml", "styles.xml", "meta.xml", "META-INF/manifest.xml", "Object 1/content.xml"] {
        myspeech_core::xml::parse(z.get(n).unwrap_or_else(|| panic!("{n} missing"))).unwrap_or_else(|e| panic!("{n}: {e}"));
    }
    let (d, bun) = decode(&open_document(&odp, None).unwrap());
    assert_eq!(d["_source"]["format"], "odp");
    assert_eq!(d["title"], "Formats");
    assert_eq!(d["size"]["w"].as_f64().unwrap().round(), 1280.0);
    let slides = d["slides"].as_array().unwrap();
    assert_eq!(slides.len(), 3);
    assert_eq!(slides[0]["notes"], "Speaker notes\nsecond line");
    assert_eq!(slides[1]["hidden"], true);
    assert_eq!(slides[0]["transition"]["effect"], "push");
    assert_eq!(slides[0]["transition"]["advance"]["after"].as_f64().unwrap(), 3.0);
    let els = slides[0]["elements"].as_array().unwrap();
    let title = els.iter().find(|e| e["placeholder"] == "title").expect("title");
    assert_eq!(title["text"]["paragraphs"][0]["runs"][0]["text"], "Formats 한글");
    let shape = els.iter().find(|e| e["type"] == "shape").expect("shape");
    assert_eq!(shape["shape"], "roundRect");
    assert!((shape["rot"].as_f64().unwrap() - 30.0).abs() < 0.1, "rot {}", shape["rot"]);
    assert!((shape["x"].as_f64().unwrap() - 100.0).abs() < 0.5, "x {}", shape["x"]);
    assert_eq!(shape["fill"]["color"], "#336699");
    assert!(els.iter().any(|e| e["type"] == "image" && e["media"].is_string()));
    assert!(els.iter().any(|e| e["type"] == "table" && e["rows"].as_array().unwrap().len() == 2));
    assert!(els.iter().any(|e| e["type"] == "line"));
    assert!(els.iter().any(|e| e["type"] == "freeform"));
    assert_eq!(bun.media.len(), 1);
    let charts: Vec<&Value> = slides[1]["elements"].as_array().unwrap().iter().filter(|e| e["type"] == "chart").collect();
    assert_eq!(charts.len(), 8);
    for (i, c) in charts.iter().enumerate() {
        assert_eq!(c["chart"]["kind"], KINDS[i], "odp chart {i}");
        assert_eq!(c["chart"]["series"][0]["values"][1].as_f64().unwrap(), 2.5);
    }
    assert_eq!(d["customShows"][0]["slides"].as_array().unwrap().len(), 2);
}

#[test]
fn diagram_drawing_import() {
    // an exported deck + a SmartArt graphic frame whose drawing part holds two shapes
    let b = bundle_bytes();
    let pptx = export_document(&b, "pptx", None, b"").unwrap();
    let z = myspeech_core::zip::read(&pptx).unwrap();
    let mut w = myspeech_core::zip::ZipWriter::new();
    let frame = r#"<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="90" name="Diagram 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="952500" y="952500"/><a:ext cx="4762500" cy="1905000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rId90" r:lo="rId91" r:qs="rId92" r:cs="rId93"/></a:graphicData></a:graphic></p:graphicFrame>"#;
    let data = r#"<?xml version="1.0" encoding="UTF-8"?><dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dgm:ptLst><dgm:pt modelId="0" type="doc"><dgm:t><a:p><a:r><a:t></a:t></a:r></a:p></dgm:t></dgm:pt><dgm:pt modelId="1"><dgm:t><a:bodyPr/><a:p><a:r><a:t>Plan</a:t></a:r></a:p></dgm:t></dgm:pt><dgm:pt modelId="2"><dgm:t><a:bodyPr/><a:p><a:r><a:t>Do</a:t></a:r></a:p></dgm:t></dgm:pt></dgm:ptLst><dgm:extLst><a:ext uri="http://schemas.microsoft.com/office/drawing/2008/diagram"><dsp:dataModelExt xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" relId="rId94" minVer="http://schemas.openxmlformats.org/drawingml/2006/diagram"/></a:ext></dgm:extLst></dgm:dataModel>"#;
    let layout = r#"<?xml version="1.0" encoding="UTF-8"?><dgm:layoutDef xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" uniqueId="urn:microsoft.com/office/officeart/2005/8/layout/process1"/>"#;
    let sp = |id: u32, x: i64, t: &str| format!(r#"<dsp:sp modelId="{{{id}}}"><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr><a:xfrm><a:off x="{x}" y="0"/><a:ext cx="1905000" cy="1905000"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill></dsp:spPr><dsp:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="2000"/><a:t>{t}</a:t></a:r></a:p></dsp:txBody></dsp:sp>"#);
    let drawing = format!(r#"<?xml version="1.0" encoding="UTF-8"?><dsp:drawing xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dsp:spTree><dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr><dsp:grpSpPr/>{}{}</dsp:spTree></dsp:drawing>"#, sp(1, 0, "Plan"), sp(2, 2857500, "Do"));
    for (n, d) in &z.entries {
        let mut d = d.clone();
        if n == "ppt/slides/slide3.xml" {
            d = String::from_utf8(d).unwrap().replace("</p:spTree>", &format!("{frame}</p:spTree>")).into_bytes();
        }
        if n == "ppt/slides/_rels/slide3.xml.rels" {
            d = String::from_utf8(d).unwrap().replace("</Relationships>", r#"<Relationship Id="rId90" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramData" Target="../diagrams/data99.xml"/><Relationship Id="rId91" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramLayout" Target="../diagrams/layout99.xml"/><Relationship Id="rId94" Type="http://schemas.microsoft.com/office/2007/relationships/diagramDrawing" Target="../diagrams/drawing99.xml"/></Relationships>"#).into_bytes();
        }
        w.add(n, &d, true).unwrap();
    }
    w.add("ppt/diagrams/data99.xml", data.as_bytes(), true).unwrap();
    w.add("ppt/diagrams/layout99.xml", layout.as_bytes(), true).unwrap();
    w.add("ppt/diagrams/drawing99.xml", drawing.as_bytes(), true).unwrap();
    let x = w.finish().unwrap();
    let (d, _) = decode(&open_document(&x, None).unwrap());
    let own = d["slides"][2]["elements"].as_array().unwrap().iter().find(|e| e["name"] == "Diagram process").expect("the app's SmartArt, exported natively").clone();
    assert_eq!(own["type"], "group");
    assert_eq!(own["children"].as_array().unwrap().len(), 2);
    let z = myspeech_core::zip::read(&pptx).unwrap();
    assert!(z.get("ppt/diagrams/data1.xml").is_some() && z.get("ppt/diagrams/drawing1.xml").is_some(), "native diagram parts");
    let g = d["slides"][2]["elements"].as_array().unwrap().iter().find(|e| e["name"] == "Diagram 1").expect("smartart group").clone();
    assert_eq!(g["type"], "group");
    assert_eq!(g["diagram"]["kind"], "process");
    assert_eq!(g["diagram"]["items"], json!(["Plan", "Do"]));
    let kids = g["children"].as_array().unwrap();
    assert_eq!(kids.len(), 2);
    assert_eq!(kids[1]["text"]["paragraphs"][0]["runs"][0]["text"], "Do");
    assert!((kids[1]["x"].as_f64().unwrap() - 400.0).abs() < 0.5, "x {}", kids[1]["x"]);
    assert!((kids[0]["y"].as_f64().unwrap() - 100.0).abs() < 0.5);
}

/// A .ppt made by PowerPoint from formats.pptx (scripts write it to target/test-out when
/// PowerPoint is installed); skipped when absent.
#[test]
fn legacy_ppt_import_when_available() {
    let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("test-out").join("formats-by-powerpoint.ppt");
    let Ok(data) = std::fs::read(&p) else { return };
    assert_eq!(detect_format(&data), "ppt");
    let (d, bun) = decode(&open_document(&data, None).unwrap());
    let slides = d["slides"].as_array().unwrap();
    assert_eq!(slides.len(), 3);
    assert_eq!(slides[0]["notes"], "Speaker notes\nsecond line");
    let text: String = slides[0]["elements"].as_array().unwrap().iter().filter_map(|e| e.get("text")).filter_map(|t| t.get("paragraphs")).flat_map(|p| p.as_array().unwrap().clone()).flat_map(|p| p["runs"].as_array().unwrap().clone()).map(|r| r["text"].as_str().unwrap_or("").to_string()).collect();
    assert!(text.contains("Formats 한글"), "{text}");
    assert!(!bun.media.is_empty(), "pictures");
    assert!((d["size"]["w"].as_f64().unwrap() - 1280.0).abs() < 2.0);
}

fn ext_doc() -> Value {
    let mut d = doc();
    let run = json!({ "text": "Glow 한국어", "size": 24, "lang": "ko-KR", "noProof": true, "u": "dbl", "s": "dbl", "smallCaps": true, "glow": { "color": "#ff0000", "size": 4 }, "uColor": "#00ff00" });
    let text = json!({ "paragraphs": [{ "align": "left", "level": 0, "bullet": { "type": "char", "char": "•", "size": 80, "color": "#ff0000" }, "lineHeight": 1.2, "lineExact": 30, "marL": 40, "indent": -20,
        "tabs": [{ "pos": 96, "align": "ctr" }], "spaceBefore": 0, "spaceAfter": 0, "runs": [run] }],
        "vAlign": "top", "inset": { "l": 10, "t": 6, "r": 10, "b": 6 }, "autofit": "none", "wrap": true, "columns": 2, "colGap": 30, "dir": "vert", "warp": { "kind": "textArchUp", "amount": 0.7 } });
    let els = d["slides"][2]["elements"].as_array_mut().unwrap();
    els.push(el("fx", "shape", 800.0, 100.0, 200.0, 150.0, json!({ "shape": "ellipse", "adj": null, "fill": { "type": "solid", "color": "#336699" }, "line": null, "text": text,
        "glow": { "color": "#ffc000", "size": 10 }, "softEdge": 5, "shadow": { "kind": "inner", "color": "#00000080", "blur": 6, "dx": 3, "dy": 3 },
        "rot3d": { "preset": "perspectiveRight", "x": 20, "y": 10, "z": 0, "persp": 45 }, "format3d": { "bevel": { "kind": "circle", "w": 6, "h": 6 }, "bevelB": null, "depth": { "size": 10, "color": "#ff0000" }, "contour": null, "material": "metal", "lighting": "balanced", "lightAngle": 0 },
        "alt": { "text": "A blue ellipse", "decorative": false }, "designSuggest": "decor" })));
    els.push(el("pic2", "image", 100.0, 400.0, 200.0, 150.0, json!({ "media": "img", "crop": { "l": -0.1, "t": 0, "r": 0, "b": 0 }, "filters": {}, "radius": 0, "mask": "ellipse", "line": { "color": "#000000", "width": 4, "dash": "solid", "compound": "dbl" },
        "pic": { "brightness": 20, "contrast": -10, "saturation": 150, "temperature": 8000, "sharpen": 25, "recolor": { "kind": "bw", "level": 50 }, "transparency": 30, "artistic": { "effect": "pencilSketch", "amount": 40 } } })));
    els.push(el("eq", "equation", 400.0, 400.0, 300.0, 100.0, json!({ "latex": "\\frac{a}{b}", "fontSize": 28, "color": "theme:text", "display": true, "align": "center",
        "omml": "<m:oMathPara xmlns:m=\"http://schemas.openxmlformats.org/officeDocument/2006/math\"><m:oMath><m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>b</m:t></m:r></m:den></m:f></m:oMath></m:oMathPara>" })));
    els.push(el("cam", "camera", 900.0, 400.0, 200.0, 200.0, json!({ "deviceId": "", "mirror": true, "mask": "ellipse", "poster": "img" })));
    els.push(el("vid", "media", 700.0, 550.0, 160.0, 90.0, json!({ "media": "mv", "kind": "video", "start": 1.5, "end": 9, "fadeIn": 0.5, "fadeOut": 1, "bookmarks": [{ "id": "b1", "time": 2, "name": "Intro" }], "volume": 0.5, "startMode": "click" })));
    d["slides"][2]["transition"] = json!({ "effect": "vortex", "duration": 2, "direction": "left", "advance": { "onClick": true, "after": null } });
    d["slides"][1]["transition"] = json!({ "effect": "fracture", "duration": 1.5, "direction": "left", "advance": { "onClick": true, "after": null } });
    d["slides"][0]["transition"] = json!({ "effect": "honeycomb", "duration": 1.5, "direction": "left", "advance": { "onClick": true, "after": null } });
    d["slides"][2]["recording"] = json!({ "media": null, "video": null, "duration": 12, "steps": [1, 2], "ink": [], "cameo": null });
    d["slides"][2]["animations"] = json!([{ "id": "a1", "target": "fx", "kind": "entrance", "effect": "swivel", "start": "click", "duration": 1, "delay": 0, "repeat": 1, "byParagraph": true }]);
    d["soundtrack"] = json!({ "mode": "loop", "items": ["img"], "volume": 0.3 });
    d["proofLang"] = json!("ko-KR");
    d["media"]["mv"] = json!({ "mime": "video/mp4", "name": "v.mp4" });
    d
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

fn ext_bundle() -> Vec<u8> {
    bundle::encode(&Bundle { json: serde_json::to_string(&ext_doc()).unwrap(), media: vec![
        MediaEntry { id: "img".into(), mime: "image/png".into(), data: png() },
        MediaEntry { id: "mv".into(), mime: "video/mp4".into(), data: vec![0, 0, 0, 24, b'f', b't', b'y', b'p', b'i', b's', b'o', b'm', 0, 0, 2, 0, b'i', b's', b'o', b'm', b'm', b'p', b'4', b'1'] },
    ] })
}

#[test]
fn extension_fields_round_trip_exactly_through_the_stash() {
    let src = ext_doc();
    let pptx = export_document(&ext_bundle(), "pptx", None, b"").unwrap();
    out("extensions.pptx", &pptx);
    out("extensions-native.pptx", &strip(&pptx));
    validate_ooxml(&pptx);
    let (d, bun) = decode(&open_document(&pptx, None).unwrap());
    assert_eq!(bun.media[0].id, "img", "original media id");
    assert_eq!(d["soundtrack"], src["soundtrack"]);
    assert_eq!(d["proofLang"], "ko-KR");
    assert_eq!(d["theme"]["fonts"], src["theme"]["fonts"]);
    let s3 = &d["slides"][2];
    assert_eq!(s3["id"], "s3");
    assert_eq!(s3["transition"]["effect"], "vortex");
    assert_eq!(s3["recording"], src["slides"][2]["recording"]);
    assert_eq!(s3["animations"], src["slides"][2]["animations"]);
    let by_id = |id: &str| s3["elements"].as_array().unwrap().iter().find(|e| e["id"] == id).cloned().unwrap_or_else(|| panic!("{id}"));
    for id in ["fx", "pic2", "eq", "cam", "vid"] {
        let want = src["slides"][2]["elements"].as_array().unwrap().iter().find(|e| e["id"] == id).unwrap();
        assert_eq!(&by_id(id), want, "{id}");
    }
    assert_eq!(d["customShows"][0]["slides"][0], "s3");
    assert_eq!(d["sections"][1]["start"], "s2");
}

#[test]
fn extension_fields_map_to_native_ooxml() {
    let pptx = strip(&export_document(&ext_bundle(), "pptx", None, b"").unwrap());
    let z = myspeech_core::zip::read(&pptx).unwrap();
    let s3 = String::from_utf8(z.get("ppt/slides/slide3.xml").unwrap().to_vec()).unwrap();
    for frag in ["<a:glow rad=", "<a:softEdge", "<a:innerShdw", "<a:scene3d><a:camera prst=\"perspectiveRight\"", "<a:sp3d", "prstMaterial=\"metal\"", "descr=\"A blue ellipse\"",
        "lang=\"ko-KR\"", "noProof=\"1\"", "u=\"dbl\"", "strike=\"dblStrike\"", "cap=\"small\"", "<a:uFill>", "<a:tabLst><a:tab", "<a:spcPts val=\"3000\"", "<a:buSzPct val=\"80000\"",
        "vert=\"vert\"", "<a:prstTxWarp prst=\"textArchUp\"", "a14:imgProps", "a14:brightnessContrast", "a14:artisticPencilSketch", "a14:saturation", "<a:biLevel", "<a:alphaModFix amt=\"70000\"",
        "cmpd=\"dbl\"", "<a14:m>", "<m:f>", "<p14:trim st=\"1500\" end=\"9000\"/>", "<p14:fade in=\"500\" out=\"1000\"/>", "<p14:bmk name=\"Intro\" time=\"2000\"/>", "descr=\"myspeech:camera\""] {
        assert!(s3.contains(frag), "slide3 lacks {frag}");
    }
    let (d, _) = decode(&open_document(&pptx, None).unwrap());
    assert_eq!(d["slides"][1]["transition"]["effect"], "fracture");
    assert!(z.get("ppt/authors.xml").is_some(), "modern comment authors");
    assert!(z.names().any(|n| n.starts_with("ppt/comments/modernComment_")), "modern comments part");
    let cm = &d["slides"][0]["comments"];
    assert_eq!(cm.as_array().unwrap().len(), 1, "one comment thread");
    assert_eq!(cm[0]["replies"][0]["text"], "Done");
    assert_eq!(cm[0]["replies"][0]["author"], "Lee");
    assert_eq!(d["slides"][0]["transition"]["effect"], "honeycomb");
    let els = d["slides"][2]["elements"].as_array().unwrap();
    let fx = els.iter().find(|e| e["shape"] == "ellipse" && e["glow"].is_object()).expect("fx shape");
    assert_eq!(fx["shadow"]["kind"], "inner");
    assert_eq!(fx["rot3d"]["preset"], "perspectiveRight");
    assert_eq!(fx["format3d"]["material"], "metal");
    assert_eq!(fx["alt"]["text"], "A blue ellipse");
    assert!(fx["softEdge"].as_f64().unwrap() > 4.0);
    assert_eq!(fx["text"]["dir"], "vert");
    assert_eq!(fx["text"]["warp"]["kind"], "textArchUp");
    let p0 = &fx["text"]["paragraphs"][0];
    assert_eq!(p0["tabs"][0]["align"], "ctr");
    assert_eq!(p0["lineExact"], 30.0);
    let r0 = &p0["runs"][0];
    assert_eq!(r0["lang"], "ko-KR");
    assert_eq!(r0["noProof"], true);
    assert_eq!(r0["u"], "dbl");
    assert_eq!(r0["s"], "dbl");
    assert_eq!(r0["smallCaps"], true);
    let pic = els.iter().find(|e| e["pic"].is_object()).expect("picture with pic settings");
    assert_eq!(pic["pic"]["brightness"], 20.0);
    assert_eq!(pic["pic"]["saturation"], 150.0);
    assert_eq!(pic["pic"]["recolor"]["kind"], "bw");
    assert_eq!(pic["pic"]["artistic"]["effect"], "pencilSketch");
    assert_eq!(pic["line"]["compound"], "dbl");
    let eq = els.iter().find(|e| e["type"] == "equation").expect("equation");
    assert_eq!(eq["latex"], "\\frac{a}{b}");
    assert!(eq["omml"].as_str().unwrap().contains("m:f"));
    let v = els.iter().find(|e| e["type"] == "media").expect("media");
    assert_eq!(v["start"], 1.5);
    assert_eq!(v["fadeOut"], 1.0);
    assert_eq!(v["bookmarks"][0]["name"], "Intro");
}

#[test]
fn password_protected_odp() {
    let b = bundle_bytes();
    let enc = export_document(&b, "odp", Some("geheim 비밀"), b"seed").unwrap();
    out("formats-protected.odp", &enc);
    assert_eq!(detect_format(&enc), "odp");
    let z = myspeech_core::zip::read(&enc).unwrap();
    assert!(!String::from_utf8_lossy(z.get("content.xml").unwrap()).contains("office:document-content"), "content is encrypted");
    assert!(open_document(&enc, None).unwrap_err().starts_with("E_PASSWORD_REQUIRED"));
    assert!(open_document(&enc, Some("wrong")).unwrap_err().starts_with("E_PASSWORD_WRONG"));
    let (d, bun) = decode(&open_document(&enc, Some("geheim 비밀")).unwrap());
    assert_eq!(d["_source"]["encrypted"], true);
    assert_eq!(d["slides"].as_array().unwrap().len(), 3);
    assert_eq!(bun.media.len(), 1);
}
