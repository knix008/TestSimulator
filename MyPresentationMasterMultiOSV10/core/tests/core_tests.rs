//! Integration tests: bundle, .myspeech pack/unpack, PPTX export / import.

use myspeech_core::bundle::{self, Bundle, MediaEntry};
use myspeech_core::{export_pptx, import_pptx, pack_document, unpack_document};
use quick_xml::events::Event;
use quick_xml::name::ResolveResult;
use quick_xml::NsReader;
use serde_json::{json, Value};

fn png() -> Vec<u8> {
    let mut px = vec![0u8; 8 * 8 * 3];
    for (i, p) in px.iter_mut().enumerate() {
        *p = (i * 7 % 255) as u8;
    }
    myspeech_core::png::encode_rgb(8, 8, &px)
}

fn tb(text: &str, size: impl Into<f64>) -> Value {
    let size: f64 = size.into();
    json!({
        "paragraphs": [{ "align": "left", "level": 0, "bullet": null, "lineHeight": 1.15, "spaceBefore": 0, "spaceAfter": 0,
                         "runs": [{ "text": text, "size": size }] }],
        "vAlign": "top", "inset": { "l": 10, "t": 6, "r": 10, "b": 6 }, "autofit": "none", "wrap": true, "columns": 1
    })
}

fn el(id: &str, ty: &str, x: impl Into<f64>, y: impl Into<f64>, w: impl Into<f64>, h: impl Into<f64>) -> Value {
    let (x, y, w, h): (f64, f64, f64, f64) = (x.into(), y.into(), w.into(), h.into());
    json!({ "id": id, "type": ty, "name": "", "x": x, "y": y, "w": w, "h": h, "rot": 0, "flipH": false, "flipV": false,
            "opacity": 1, "locked": false, "hidden": false })
}

fn merge(mut a: Value, b: Value) -> Value {
    if let (Some(ao), Value::Object(bo)) = (a.as_object_mut(), b) {
        for (k, v) in bo {
            ao.insert(k, v);
        }
    }
    a
}

fn sample_doc() -> Value {
    let line = json!({ "color": "theme:accent2", "width": 3, "dash": "dash", "head": "none", "tail": "triangle" });
    let rich_text = json!({
        "paragraphs": [
            { "align": "center", "level": 0, "bullet": null, "lineHeight": 1.2, "spaceBefore": 6, "spaceAfter": 0,
              "runs": [
                { "text": "Bold ", "b": true, "size": 32, "color": "theme:title", "font": "theme:heading" },
                { "text": "italic & <special>", "i": true, "u": true, "size": 32, "color": "#ff000080" },
                { "text": " link", "size": 32, "link": "https://example.com/?a=1&b=2" }
              ] },
            { "align": "left", "level": 1, "bullet": { "type": "char", "char": "•" }, "lineHeight": 1.2, "spaceBefore": 0, "spaceAfter": 4,
              "runs": [{ "text": "Bullet 한글", "size": 20, "s": true, "highlight": "#ffff00", "baseline": "super" }] },
            { "align": "right", "level": 0, "bullet": { "type": "num", "style": "a.", "start": 3 }, "lineHeight": 1.2, "spaceBefore": 0, "spaceAfter": 0,
              "runs": [{ "text": "Numbered\nwith break", "size": 20 }] }
        ],
        "vAlign": "middle", "inset": { "l": 12, "t": 6, "r": 12, "b": 6 }, "autofit": "shrink", "wrap": true, "columns": 1
    });
    let table = merge(el("t1", "table", 100, 300, 400, 120), json!({
        "cols": [100, 150, 150],
        "rows": [
            { "h": 40, "cells": [
                { "text": tb("H1", 14), "fill": { "type": "solid", "color": "theme:accent1" }, "rowSpan": 1, "colSpan": 2, "merged": false },
                { "text": tb("", 14), "fill": null, "rowSpan": 1, "colSpan": 1, "merged": true },
                { "text": tb("H3", 14), "fill": null, "rowSpan": 2, "colSpan": 1, "merged": false } ] },
            { "h": 40, "cells": [
                { "text": tb("a", 14), "fill": null, "rowSpan": 1, "colSpan": 1, "merged": false },
                { "text": tb("b", 14), "fill": { "type": "solid", "color": "#eeeeee" }, "rowSpan": 1, "colSpan": 1, "merged": false },
                { "text": tb("", 14), "fill": null, "rowSpan": 1, "colSpan": 1, "merged": true } ] },
            { "h": 40, "cells": [
                { "text": tb("c", 14), "fill": null, "rowSpan": 1, "colSpan": 1, "merged": false },
                { "text": tb("d", 14), "fill": null, "rowSpan": 1, "colSpan": 1, "merged": false },
                { "text": tb("e", 14), "fill": null, "rowSpan": 1, "colSpan": 1, "merged": false } ] }
        ],
        "style": { "header": true, "banded": true, "firstCol": false, "borderColor": "#bfc5cc", "borderWidth": 1 }
    }));
    let chart = |id: &str, kind: &str, x: f64| merge(el(id, "chart", x, 450, 300, 200), json!({ "chart": {
        "kind": kind, "categories": ["Q1", "Q2", "Q3"],
        "series": [{ "name": "Sales", "values": [1, 2.5, 3] }, { "name": "Cost", "values": [2, 1, 4], "color": "#00aa00" }],
        "title": format!("{kind} chart"), "legend": "right", "labels": true, "stacked": kind == "area", "gridlines": true } }));
    let slide1 = json!({
        "id": "s1", "layout": "title", "background": { "type": "gradient", "kind": "linear", "angle": 180,
            "stops": [{ "pos": 0, "color": "#112233" }, { "pos": 1, "color": "theme:accent1" }] },
        "hidden": false, "hideMaster": false,
        "elements": [
            merge(el("title1", "text", 100, 200, 1080, 160), json!({ "placeholder": "title", "fill": { "type": "none" }, "text": tb("Hello title", 54) })),
            merge(el("sh1", "shape", 50, 50, 200, 120), json!({ "shape": "roundRect", "adj": [0.25],
                "fill": { "type": "solid", "color": "theme:accent1" }, "line": line, "text": rich_text, "rot": 30, "flipH": true,
                "shadow": { "color": "#00000080", "blur": 8, "dx": 3, "dy": 4 }, "link": { "kind": "slide", "slide": "s2" } })),
            merge(el("sh2", "shape", 300, 50, 150, 150), json!({ "shape": "star5", "adj": null,
                "fill": { "type": "gradient", "kind": "radial", "angle": 0, "stops": [{ "pos": 0, "color": "#ffffff" }, { "pos": 1, "color": "#ff8800" }] },
                "line": { "color": "#000000", "width": 0, "dash": "solid", "head": "none", "tail": "none" }, "text": null, "opacity": 0.5 })),
            merge(el("ln1", "line", 500, 60, 200, 0), json!({ "line": { "color": "#333333", "width": 2, "dash": "solid", "head": "oval", "tail": "arrow" },
                "connector": { "from": { "id": "sh1", "site": 3 }, "to": { "id": "sh2", "site": 1 }, "kind": "elbow" } })),
            merge(el("img1", "image", 800, 50, 160, 120), json!({ "media": "img", "crop": { "l": 0.1, "t": 0, "r": 0.05, "b": 0.2 },
                "filters": { "grayscale": 1 }, "radius": 12, "line": { "color": "#000000", "width": 0, "dash": "solid" }, "mask": null })),
            merge(el("ff1", "freeform", 1000, 50, 200, 150), json!({ "path": "M0 0 L1000 0 Q 500 500 1000 1000 C 600 900 400 900 0 1000 Z",
                "closed": true, "fill": { "type": "solid", "color": "#00ff0080" }, "line": { "color": "#000000", "width": 1, "dash": "dot", "head": "none", "tail": "none" } })),
            merge(el("grp1", "group", 100, 500, 300, 150), json!({ "children": [
                merge(el("gc1", "shape", 100, 500, 100, 100), json!({ "shape": "ellipse", "fill": { "type": "solid", "color": "#ff0000" }, "line": null, "text": null })),
                merge(el("gc2", "text", 250, 550, 150, 100), json!({ "fill": { "type": "none" }, "text": tb("in group", 18) }))
            ] })),
            merge(el("ic1", "icon", 600, 600, 64, 64), json!({ "icon": "star", "color": "theme:accent3" })),
            merge(el("vid1", "media", 700, 300, 320, 180), json!({ "media": "vid", "kind": "video", "autoplay": false, "loop": false, "muted": false }))
        ],
        "notes": "First note line\nSecond line & more",
        "transition": { "effect": "push", "duration": 1.2, "direction": "up", "advance": { "onClick": true, "after": 5 } },
        "animations": [
            { "id": "a1", "target": "sh1", "kind": "entrance", "effect": "fade", "start": "click", "duration": 0.5, "delay": 0, "repeat": 1, "byParagraph": false },
            { "id": "a2", "target": "sh2", "kind": "entrance", "effect": "fly", "start": "with", "duration": 0.75, "delay": 0.25, "direction": "bottom", "repeat": 1, "byParagraph": false },
            { "id": "a3", "target": "img1", "kind": "emphasis", "effect": "spin", "start": "after", "duration": 1, "delay": 0, "repeat": 2, "byParagraph": false },
            { "id": "a4", "target": "ff1", "kind": "path", "effect": "custom", "start": "click", "duration": 2, "delay": 0, "path": "M0 0 L200 100", "repeat": 1, "byParagraph": false },
            { "id": "a5", "target": "title1", "kind": "exit", "effect": "wipe", "start": "click", "duration": 0.5, "delay": 0, "direction": "left", "repeat": 1, "byParagraph": false },
            { "id": "a6", "target": "missing", "kind": "entrance", "effect": "fade", "start": "click", "duration": 0.5, "delay": 0, "repeat": 1, "byParagraph": false }
        ],
        "comments": []
    });
    let slide2 = json!({
        "id": "s2", "layout": "title-content", "background": { "type": "image", "media": "img", "mode": "stretch" },
        "hidden": true, "hideMaster": true,
        "elements": [table, chart("c1", "column", 520.0), chart("c2", "line", 830.0)],
        "notes": "",
        "transition": { "effect": "transform", "duration": 2, "direction": "left", "advance": { "onClick": true, "after": null } },
        "animations": [], "comments": []
    });
    let chart_els: Vec<Value> = ["pie", "doughnut", "bar", "area", "scatter", "radar"].iter().enumerate()
        .map(|(i, k)| chart(&format!("ch{i}"), k, 10.0 + i as f64 * 200.0)).collect();
    let slide3 = json!({
        "id": "s3", "layout": "blank", "background": null, "hidden": false, "hideMaster": false,
        "elements": chart_els,
        "notes": "Charts", "transition": { "effect": "fade", "duration": 0.5, "direction": "left", "advance": { "onClick": false, "after": 3 } },
        "animations": [], "comments": []
    });
    json!({
        "format": "myspeech", "version": 1, "id": "d1", "title": "Sample & <test>", "author": "Tester",
        "created": "2026-11-30T10:00:00.000Z", "modified": "2026-12-01T10:00:00.000Z",
        "size": { "w": 1280, "h": 720, "preset": "16:9" },
        "theme": { "id": "t", "name": "Test Theme",
            "colors": { "bg": "#ffffff", "text": "#222222", "title": "#123456", "accent1": "#4472c4", "accent2": "#ed7d31",
                        "accent3": "#a5a5a5", "accent4": "#ffc000", "accent5": "#5b9bd5", "accent6": "#70ad47", "link": "#0563c1" },
            "fonts": { "heading": "Georgia, serif", "body": "Segoe UI" }, "background": { "type": "solid", "color": "#ffffff" } },
        "master": { "background": null, "elements": [
            merge(el("m1", "shape", 0, 700, 1280, 20), json!({ "shape": "rect", "fill": { "type": "solid", "color": "theme:accent1" }, "line": null, "text": null, "locked": true }))
        ] },
        "sections": [{ "id": "sec1", "name": "Intro", "start": "s1" }, { "id": "sec2", "name": "Data", "start": "s2" }],
        "slides": [slide1, slide2, slide3],
        "media": { "img": { "mime": "image/png", "name": "a.png" }, "vid": { "mime": "video/mp4", "name": "v.mp4" } },
        "settings": { "loop": true, "kiosk": false, "showNotesFont": 18, "usePresenter": true }
    })
}

fn sample_bundle() -> Bundle {
    Bundle {
        json: serde_json::to_string(&sample_doc()).unwrap(),
        media: vec![
            MediaEntry { id: "img".into(), mime: "image/png".into(), data: png() },
            MediaEntry { id: "vid".into(), mime: "video/mp4".into(), data: vec![0, 0, 0, 24, b'f', b't', b'y', b'p', 1, 2, 3, 4] },
            MediaEntry { id: "__thumb".into(), mime: "image/png".into(), data: png() },
        ],
    }
}

/// Parses with quick-xml (well-formedness, matching end tags, declared prefixes).
fn check_xml(name: &str, data: &[u8]) {
    let mut r = NsReader::from_reader(data);
    r.config_mut().check_end_names = true;
    let mut buf = Vec::new();
    let mut depth = 0i32;
    loop {
        let (res, ev) = r.read_resolved_event_into(&mut buf).unwrap_or_else(|e| panic!("{name}: {e}"));
        if let ResolveResult::Unknown(p) = &res {
            panic!("{name}: undeclared prefix {p:?}");
        }
        match ev {
            Event::Start(ref e) | Event::Empty(ref e) => {
                for a in e.attributes() {
                    let a = a.unwrap_or_else(|err| panic!("{name}: bad attribute {err}"));
                    let key = a.key;
                    if key.as_ref().starts_with("xmlns") {
                        continue;
                    }
                    let (ar, _) = r.resolver().resolve_attribute(key);
                    if let ResolveResult::Unknown(p) = ar {
                        panic!("{name}: undeclared attribute prefix {}", p);
                    }
                }
                if matches!(ev, Event::Start(_)) {
                    depth += 1;
                }
            }
            Event::End(_) => depth -= 1,
            Event::Eof => break,
            _ => {}
        }
        buf.clear();
    }
    assert_eq!(depth, 0, "{name}: unbalanced");
}

/// The package without the MySpeechMaster fidelity stashes: what another program (or a file re-saved
/// by it) gives, so these tests check the native OOXML mapping.
fn strip_stash(pptx: &[u8]) -> Vec<u8> {
    let z = myspeech_core::zip::read(pptx).expect("zip");
    let mut w = myspeech_core::zip::ZipWriter::new();
    for (n, d) in &z.entries {
        if n.ends_with(".xml") {
            let mut s = String::from_utf8(d.clone()).unwrap();
            while let Some(i) = s.find("<p:ext uri=\"{6F7A1B52-3D9C-4E21-9A55-4D5953504545}\">") {
                let j = s[i..].find("</p:ext>").unwrap() + i + "</p:ext>".len();
                s.replace_range(i..j, "");
            }
            s = s.replace("<p:extLst></p:extLst>", "");
            w.add(n, s.as_bytes(), true).unwrap();
        } else {
            w.add(n, d, false).unwrap();
        }
    }
    w.finish().unwrap()
}

fn zip_of(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut w = myspeech_core::zip::ZipWriter::new();
    for (n, d) in files {
        w.add(n, d, true).unwrap();
    }
    w.finish().unwrap()
}

fn read_zip(data: &[u8]) -> Vec<(String, Vec<u8>)> {
    myspeech_core::zip::read(data).expect("zip").entries
}

fn decode_doc(b: &[u8]) -> (Value, Bundle) {
    let bun = bundle::decode(b).expect("bundle");
    (serde_json::from_str(&bun.json).expect("json"), bun)
}

fn out_dir() -> std::path::PathBuf {
    let d = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("test-out");
    std::fs::create_dir_all(&d).unwrap();
    d
}

#[test]
fn bundle_round_trip() {
    let b = sample_bundle();
    let enc = bundle::encode(&b);
    assert_eq!(&enc[0..4], b"MSPB");
    assert_eq!(bundle::decode(&enc).unwrap(), b);
    assert!(bundle::decode(&enc[..enc.len() - 1]).is_err());
    assert!(bundle::decode(b"XXXX").is_err());
    let empty = Bundle { json: "{}".into(), media: vec![] };
    assert_eq!(bundle::decode(&bundle::encode(&empty)).unwrap(), empty);
}

#[test]
fn pack_unpack_round_trip() {
    let mut b = sample_bundle();
    b.media.push(MediaEntry { id: "odd/id 1".into(), mime: "text/plain".into(), data: b"hello hello hello hello hello hello hello hello hello hello hello".to_vec() });
    let z = pack_document(&bundle::encode(&b)).unwrap();
    // mimetype first and stored
    assert_eq!(&z[0..4], &[0x50, 0x4b, 3, 4]);
    assert_eq!(u16::from_le_bytes([z[8], z[9]]), 0, "mimetype must be stored");
    assert_eq!(&z[30..38], b"mimetype");
    assert_eq!(&z[38..60], b"application/x-myspeech");
    let names: Vec<String> = read_zip(&z).into_iter().map(|e| e.0).collect();
    assert!(names.contains(&"document.json".to_string()));
    assert!(names.contains(&"thumbnail.png".to_string()));
    assert!(names.contains(&"media/img".to_string()));
    let back = bundle::decode(&unpack_document(&z).unwrap()).unwrap();
    assert_eq!(back.json, b.json);
    for m in &b.media {
        let got = back.media.iter().find(|x| x.id == m.id).unwrap_or_else(|| panic!("media {}", m.id));
        assert_eq!(got.data, m.data);
        if m.id == "img" || m.id == "__thumb" {
            assert_eq!(got.mime, "image/png");
        }
    }
    assert!(unpack_document(b"not a zip").is_err());
    assert!(pack_document(&bundle::encode(&Bundle { json: "{bad".into(), media: vec![] })).is_err());
}

#[test]
fn export_has_parts_and_valid_xml() {
    let pptx = export_pptx(&bundle::encode(&sample_bundle())).unwrap();
    std::fs::write(out_dir().join("sample.pptx"), &pptx).unwrap();
    std::fs::write(out_dir().join("sample.bundle"), bundle::encode(&sample_bundle())).unwrap();
    let entries = read_zip(&pptx);
    assert_eq!(entries[0].0, "[Content_Types].xml");
    let names: Vec<&str> = entries.iter().map(|e| e.0.as_str()).collect();
    for p in [
        "_rels/.rels", "docProps/core.xml", "docProps/app.xml", "ppt/presentation.xml",
        "ppt/_rels/presentation.xml.rels", "ppt/presProps.xml", "ppt/viewProps.xml", "ppt/tableStyles.xml",
        "ppt/slideMasters/slideMaster1.xml", "ppt/slideMasters/_rels/slideMaster1.xml.rels",
        "ppt/slideLayouts/slideLayout1.xml", "ppt/slideLayouts/slideLayout5.xml", "ppt/theme/theme1.xml", "ppt/theme/theme2.xml",
        "ppt/notesMasters/notesMaster1.xml", "ppt/slides/slide1.xml", "ppt/slides/slide2.xml", "ppt/slides/slide3.xml",
        "ppt/slides/_rels/slide1.xml.rels", "ppt/notesSlides/notesSlide1.xml", "ppt/notesSlides/notesSlide3.xml",
        "ppt/charts/chart1.xml", "ppt/charts/chart8.xml",
    ] {
        assert!(names.contains(&p), "missing part {p}");
    }
    assert!(!names.contains(&"ppt/notesSlides/notesSlide2.xml"));
    assert!(names.iter().any(|n| n.starts_with("ppt/media/") && n.ends_with(".png")));
    assert!(names.iter().any(|n| n.starts_with("ppt/media/") && n.ends_with(".mp4")));
    let ct = String::from_utf8(entries[0].1.clone()).unwrap();
    // every part (except rels / media defaults) has an override
    for n in &names {
        if n.ends_with(".xml") && !n.starts_with('[') {
            assert!(ct.contains(&format!("PartName=\"/{n}\"")), "no content type for {n}");
        }
    }
    for e in ["png", "mp4", "rels", "xml"] {
        assert!(ct.contains(&format!("Extension=\"{e}\"")), "no default for {e}");
    }
    for (n, d) in &entries {
        if n.ends_with(".xml") || n.ends_with(".rels") {
            check_xml(n, d);
        }
    }
    // every internal relationship target exists
    for (n, d) in &entries {
        if !n.ends_with(".rels") {
            continue;
        }
        let root = myspeech_core::xml::parse(d).unwrap();
        let base = n.replace("_rels/", "").trim_end_matches(".rels").to_string();
        for r in root.children_named("Relationship") {
            if r.attr("TargetMode") == Some("External") {
                continue;
            }
            let t = r.attr("Target").unwrap();
            let mut parts: Vec<&str> = base.rsplit_once('/').map(|x| x.0).unwrap_or("").split('/').filter(|s| !s.is_empty()).collect();
            for seg in t.split('/') {
                if seg == ".." {
                    parts.pop();
                } else {
                    parts.push(seg);
                }
            }
            let full = parts.join("/");
            assert!(names.contains(&full.as_str()), "{n}: dangling target {t} ({full})");
        }
    }
    let s1 = String::from_utf8(entries.iter().find(|e| e.0 == "ppt/slides/slide1.xml").unwrap().1.clone()).unwrap();
    let s1 = String::from_utf8(read_zip(&strip_stash(&zip_of(&[("ppt/slides/slide1.xml", s1.as_bytes())]))).remove(0).1).unwrap();
    for frag in ["<p:timing>", "presetClass=\"entr\"", "presetClass=\"exit\"", "presetClass=\"emph\"", "presetClass=\"path\"", "<p:push dir=\"u\"/>",
        "p14:dur=\"1200\"", "advTm=\"5000\"", "<a:gradFill", "<p:cxnSp>", "<a:stCxn", "<p:pic>", "<a:videoFile", "p14:media", "<p:grpSp>", "<a:custGeom>",
        "<a:srcRect l=\"10000\" r=\"5000\" b=\"20000\"/>", "<a:grayscl/>", "<a:buAutoNum type=\"alphaLcPeriod\" startAt=\"3\"/>", "<a:br>",
        "<a:hlinkClick", "ppaction://hlinksldjump", "rot=\"1800000\"", "flipH=\"1\"", "<a:outerShdw", "<a:gd name=\"adj\" fmla=\"val 25000\"/>", "ctrTitle"] {
        assert!(s1.contains(frag), "slide1 lacks {frag}");
    }
    assert!(!s1.contains("missing"));
    let s2 = String::from_utf8(entries.iter().find(|e| e.0 == "ppt/slides/slide2.xml").unwrap().1.clone()).unwrap();
    for frag in ["show=\"0\"", "showMasterSp=\"0\"", "p159:morph", "<a:tbl>", "gridSpan=\"2\"", "hMerge=\"1\"", "rowSpan=\"2\"", "vMerge=\"1\"", "<c:chart", "<a:blipFill"] {
        assert!(s2.contains(frag), "slide2 lacks {frag}");
    }
    let pres = String::from_utf8(entries.iter().find(|e| e.0 == "ppt/presentation.xml").unwrap().1.clone()).unwrap();
    assert!(pres.contains("<p:sldSz cx=\"12192000\" cy=\"6858000\"/>"));
    assert!(pres.contains("p14:sectionLst"));
    let c1 = String::from_utf8(entries.iter().find(|e| e.0 == "ppt/charts/chart1.xml").unwrap().1.clone()).unwrap();
    assert!(c1.contains("<c:barChart>") && c1.contains("<c:numCache>") && c1.contains("<c:v>Q2</c:v>"));
}

#[test]
fn export_import_round_trip() {
    let src = sample_doc();
    let pptx = strip_stash(&export_pptx(&bundle::encode(&sample_bundle())).unwrap());
    let (doc, bun) = decode_doc(&import_pptx(&pptx).unwrap());
    std::fs::write(out_dir().join("sample-imported.json"), serde_json::to_string_pretty(&doc).unwrap()).unwrap();
    assert_eq!(doc["format"], "myspeech");
    assert_eq!(doc["title"], "Sample & <test>");
    assert_eq!(doc["size"]["w"], 1280.0);
    assert_eq!(doc["size"]["preset"], "16:9");
    assert_eq!(doc["theme"]["colors"]["accent2"], "#ed7d31");
    assert_eq!(doc["theme"]["fonts"]["heading"], "Georgia");
    assert_eq!(doc["settings"]["loop"], true);
    // package master: the master decoration is in masters[0] (next to its placeholders)
    assert_eq!(doc["masters"][0]["elements"].as_array().unwrap().iter().filter(|e| e.get("placeholder").is_none()).count(), 1);
    assert_eq!(doc["sections"].as_array().unwrap().len(), 2);
    let slides = doc["slides"].as_array().unwrap();
    assert_eq!(slides.len(), 3);
    assert_eq!(doc["sections"][1]["start"], slides[1]["id"]);

    // slide 1: element types and positions
    let s_src = src["slides"][0]["elements"].as_array().unwrap();
    let s_got = slides[0]["elements"].as_array().unwrap();
    assert_eq!(s_got.len(), s_src.len(), "element count");
    for (a, b) in s_src.iter().zip(s_got) {
        assert_eq!(a["type"], b["type"], "type of {}", a["id"]);
        for k in ["x", "y", "w", "h"] {
            let (x, y) = (a[k].as_f64().unwrap(), b[k].as_f64().unwrap());
            assert!((x - y).abs() <= 1.0, "{} {k}: {x} vs {y}", a["id"]);
        }
    }
    let sh1 = &s_got[1];
    assert_eq!(sh1["shape"], "roundRect");
    assert_eq!(sh1["adj"][0], 0.25);
    assert!((sh1["rot"].as_f64().unwrap() - 30.0).abs() < 0.01);
    assert_eq!(sh1["flipH"], true);
    assert_eq!(sh1["fill"]["color"], "theme:accent1");
    assert_eq!(sh1["line"]["tail"], "triangle");
    assert_eq!(sh1["line"]["dash"], "dash");
    assert_eq!(sh1["link"]["kind"], "slide");
    assert_eq!(sh1["link"]["slide"], slides[1]["id"]);
    assert!(sh1["shadow"].is_object());
    let p0 = &sh1["text"]["paragraphs"][0];
    assert_eq!(p0["align"], "center");
    let runs: Vec<&str> = p0["runs"].as_array().unwrap().iter().map(|r| r["text"].as_str().unwrap()).collect();
    assert_eq!(runs, vec!["Bold ", "italic & <special>", " link"]);
    assert_eq!(p0["runs"][0]["b"], true);
    assert_eq!(p0["runs"][0]["size"], 32.0);
    assert_eq!(p0["runs"][0]["font"], "theme:heading");
    assert_eq!(p0["runs"][1]["color"], "#ff000080");
    assert_eq!(p0["runs"][1]["u"], true);
    assert_eq!(p0["runs"][2]["link"], "https://example.com/?a=1&b=2");
    assert!((p0["lineHeight"].as_f64().unwrap() - 1.2).abs() < 0.01);
    let p1 = &sh1["text"]["paragraphs"][1];
    assert_eq!(p1["level"], 1);
    assert_eq!(p1["bullet"]["char"], "•");
    assert_eq!(p1["runs"][0]["text"], "Bullet 한글");
    assert_eq!(p1["runs"][0]["baseline"], "super");
    assert_eq!(p1["runs"][0]["highlight"], "#ffff00");
    let p2 = &sh1["text"]["paragraphs"][2];
    assert_eq!(p2["bullet"]["style"], "a.");
    assert_eq!(p2["bullet"]["start"], 3.0);
    assert_eq!(p2["runs"][0]["text"], "Numbered\nwith break");
    assert_eq!(sh1["text"]["vAlign"], "middle");
    assert_eq!(sh1["text"]["autofit"], "shrink");
    assert_eq!(s_got[0]["placeholder"], "title");
    assert_eq!(s_got[0]["text"]["paragraphs"][0]["runs"][0]["text"], "Hello title");
    assert_eq!(s_got[2]["fill"]["kind"], "radial");
    let ln = &s_got[3];
    assert_eq!(ln["connector"]["kind"], "elbow");
    assert_eq!(ln["connector"]["from"]["id"], sh1["id"]);
    assert_eq!(ln["connector"]["to"]["id"], s_got[2]["id"]);
    assert_eq!(ln["line"]["head"], "oval");
    let img = &s_got[4];
    assert!((img["crop"]["l"].as_f64().unwrap() - 0.1).abs() < 1e-6);
    assert_eq!(img["filters"]["grayscale"], 1);
    assert!((img["radius"].as_f64().unwrap() - 12.0).abs() < 0.5);
    let img_media = img["media"].as_str().unwrap();
    assert_eq!(bun.media.iter().find(|m| m.id == img_media).unwrap().data, png());
    assert_eq!(doc["media"][img_media]["mime"], "image/png");
    assert_eq!(s_got[5]["closed"], true);
    assert!(s_got[5]["path"].as_str().unwrap().starts_with("M0 0 L1000 0"));
    assert_eq!(s_got[6]["children"].as_array().unwrap().len(), 2);
    assert_eq!(s_got[6]["children"][1]["x"], 250.0);
    assert_eq!(s_got[7]["icon"], "star");
    assert_eq!(s_got[7]["color"], "theme:accent3");
    assert_eq!(s_got[8]["kind"], "video");
    let vid = s_got[8]["media"].as_str().unwrap();
    assert_eq!(bun.media.iter().find(|m| m.id == vid).unwrap().mime, "video/mp4");

    assert_eq!(slides[0]["notes"], "First note line\nSecond line & more");
    // package master: slides point at a layout of their master by id
    let lay = doc["masters"][0]["layouts"].as_array().unwrap().iter().find(|l| l["id"] == slides[0]["layout"]).unwrap();
    assert_eq!(lay["type"], "title");
    assert_eq!(slides[0]["master"], doc["masters"][0]["id"]);
    assert_eq!(slides[0]["background"]["type"], "gradient");
    assert!((slides[0]["background"]["angle"].as_f64().unwrap() - 180.0).abs() < 0.01);
    assert_eq!(slides[0]["transition"]["effect"], "push");
    assert_eq!(slides[0]["transition"]["direction"], "up");
    assert!((slides[0]["transition"]["duration"].as_f64().unwrap() - 1.2).abs() < 0.01);
    assert_eq!(slides[0]["transition"]["advance"]["after"], 5.0);
    let anims = slides[0]["animations"].as_array().unwrap();
    assert_eq!(anims.len(), 5);
    let kinds: Vec<(&str, &str, &str)> = anims.iter().map(|a| (a["kind"].as_str().unwrap(), a["effect"].as_str().unwrap(), a["start"].as_str().unwrap())).collect();
    assert_eq!(kinds, vec![("entrance", "fade", "click"), ("entrance", "fly", "with"), ("emphasis", "spin", "after"), ("path", "custom", "click"), ("exit", "wipe", "click")]);
    assert_eq!(anims[0]["target"], sh1["id"]);
    assert_eq!(anims[1]["direction"], "down"); // catalog option values (Extension: show)
    assert!((anims[1]["delay"].as_f64().unwrap() - 0.25).abs() < 1e-6);
    assert!((anims[1]["duration"].as_f64().unwrap() - 0.75).abs() < 1e-6);
    assert_eq!(anims[2]["repeat"], 2.0);
    assert_eq!(anims[3]["path"], "M 0 0 L 200 100");

    // slide 2: hidden, transform, table, charts
    assert_eq!(slides[1]["hidden"], true);
    assert_eq!(slides[1]["hideMaster"], true);
    assert_eq!(slides[1]["transition"]["effect"], "transform");
    assert_eq!(slides[1]["background"]["type"], "image");
    let t = &slides[1]["elements"][0];
    assert_eq!(t["type"], "table");
    assert_eq!(t["cols"], json!([100.0, 150.0, 150.0]));
    assert_eq!(t["rows"][0]["cells"][0]["colSpan"], 2.0);
    assert_eq!(t["rows"][0]["cells"][1]["merged"], true);
    assert_eq!(t["rows"][0]["cells"][2]["rowSpan"], 2.0);
    assert_eq!(t["rows"][1]["cells"][2]["merged"], true);
    assert_eq!(t["rows"][2]["cells"][2]["text"]["paragraphs"][0]["runs"][0]["text"], "e");
    assert_eq!(t["rows"][1]["cells"][1]["fill"]["color"], "#eeeeee");
    assert_eq!(t["style"]["header"], true);
    let c = &slides[1]["elements"][1]["chart"];
    assert_eq!(c["kind"], "column");
    assert_eq!(c["categories"], json!(["Q1", "Q2", "Q3"]));
    assert_eq!(c["series"][0]["name"], "Sales");
    assert_eq!(c["series"][0]["values"], json!([1.0, 2.5, 3.0]));
    assert_eq!(c["series"][1]["color"], "#00aa00");
    assert_eq!(c["title"], "column chart");
    assert_eq!(c["legend"], "right");
    assert_eq!(c["labels"], true);
    assert_eq!(slides[1]["elements"][2]["chart"]["kind"], "line");

    // slide 3: every chart kind
    let kinds: Vec<&str> = slides[2]["elements"].as_array().unwrap().iter().map(|e| e["chart"]["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds, vec!["pie", "doughnut", "bar", "area", "scatter", "radar"]);
    assert_eq!(slides[2]["elements"][3]["chart"]["stacked"], true);
    assert_eq!(slides[2]["elements"][4]["chart"]["series"][1]["values"], json!([2.0, 1.0, 4.0]));
    assert_eq!(slides[2]["transition"]["advance"]["onClick"], false);
    assert_eq!(slides[2]["transition"]["effect"], "fade");

    // ids are unique
    let mut ids = std::collections::HashSet::new();
    fn walk(v: &Value, ids: &mut std::collections::HashSet<String>) {
        for e in v.as_array().unwrap() {
            assert!(ids.insert(e["id"].as_str().unwrap().to_string()), "duplicate id");
            if let Some(c) = e.get("children") {
                walk(c, ids);
            }
        }
    }
    for s in slides {
        assert!(ids.insert(s["id"].as_str().unwrap().to_string()));
        walk(&s["elements"], &mut ids);
    }

    // a second export of the imported doc still works and keeps the slide count
    let again = export_pptx(&import_pptx(&pptx).unwrap()).unwrap();
    let (doc2, _) = decode_doc(&import_pptx(&again).unwrap());
    assert_eq!(doc2["slides"].as_array().unwrap().len(), 3);
}

#[test]
fn import_rejects_bad_input() {
    let e = import_pptx(b"hello").unwrap_err();
    assert!(e.contains("not a PPTX file"), "{e}");
    // a zip without a presentation
    let z = pack_document(&bundle::encode(&Bundle { json: "{}".into(), media: vec![] })).unwrap();
    let e = import_pptx(&z).unwrap_err();
    assert!(e.contains("presentation"), "{e}");
    // truncated pptx
    let pptx = export_pptx(&bundle::encode(&sample_bundle())).unwrap();
    assert!(import_pptx(&pptx[..pptx.len() / 2]).is_err());
    // garbage json
    assert!(export_pptx(&bundle::encode(&Bundle { json: "[1,2".into(), media: vec![] })).is_err());
}

#[test]
fn export_tolerates_sparse_documents() {
    for j in [
        json!({}),
        json!({ "slides": [{}] }),
        json!({ "slides": [{ "elements": [{ "type": "shape" }, { "id": "x", "type": "table" }, { "id": "y", "type": "chart" }, { "id": "z", "type": "image", "media": "nope" }, { "id": "w", "type": "unknown" }] }] }),
        json!({ "slides": [{ "elements": [{ "id": "t", "type": "text", "text": { "paragraphs": [{ "runs": [{ "text": "\u{0001}bad\u{000B}chars" }] }] } }],
                             "animations": [{ "target": "t", "kind": "entrance", "effect": "unknown", "start": "after" }] }] }),
    ] {
        let b = Bundle { json: j.to_string(), media: vec![] };
        let pptx = export_pptx(&bundle::encode(&b)).unwrap();
        for (n, d) in read_zip(&pptx) {
            if n.ends_with(".xml") || n.ends_with(".rels") {
                check_xml(&n, &d);
            }
        }
        let (doc, _) = decode_doc(&import_pptx(&pptx).unwrap());
        assert_eq!(doc["slides"].as_array().unwrap().len(), j.get("slides").map(|s| s.as_array().unwrap().len()).unwrap_or(0));
    }
}

#[test]
fn ms_call_abi() {
    let input = bundle::encode(&Bundle { json: "{}".into(), media: vec![] });
    unsafe {
        let p = myspeech_core::ms_alloc(input.len());
        std::ptr::copy_nonoverlapping(input.as_ptr(), p, input.len());
        let r = myspeech_core::ms_call(1, p, input.len());
        myspeech_core::ms_free(p, input.len());
        let hdr = std::slice::from_raw_parts(r, 8);
        let status = u32::from_le_bytes([hdr[0], hdr[1], hdr[2], hdr[3]]);
        let len = u32::from_le_bytes([hdr[4], hdr[5], hdr[6], hdr[7]]) as usize;
        assert_eq!(status, 0);
        let out = std::slice::from_raw_parts(r.add(8), len).to_vec();
        myspeech_core::ms_free(r, 8 + len);
        assert_eq!(&out[0..2], b"PK");
        let r = myspeech_core::ms_call(9, std::ptr::null(), 0);
        let hdr = std::slice::from_raw_parts(r, 8);
        assert_eq!(hdr[0], 1);
        let len = u32::from_le_bytes([hdr[4], hdr[5], hdr[6], hdr[7]]) as usize;
        myspeech_core::ms_free(r, 8 + len);
    }
}
