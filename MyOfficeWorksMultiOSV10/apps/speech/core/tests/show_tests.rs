//! Native PPTX timing (Extension: show): every build / emphasis effect, triggers, text and
//! chart builds, media calls, narration, repeat / rewind / smoothing / after-effects. The
//! fidelity stash is stripped first so the native `p:timing` mapping is what is checked.

use myspeech_core::bundle::{self, Bundle, MediaEntry};
use myspeech_core::{export_document, open_document};
use serde_json::{json, Value};

fn el(id: &str, ty: &str, x: f64, y: f64, extra: Value) -> Value {
    let mut v = json!({ "id": id, "type": ty, "name": id, "x": x, "y": y, "w": 60, "h": 40, "rot": 0, "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false });
    if let (Some(o), Value::Object(e)) = (v.as_object_mut(), extra) {
        o.extend(e);
    }
    v
}

fn para(t: &str, level: u32) -> Value {
    json!({ "align": "left", "level": level, "bullet": null, "lineHeight": 1.2, "spaceBefore": 0, "spaceAfter": 0, "runs": [{ "text": t, "size": 18 }] })
}

const ENTR: [&str; 40] = ["appear", "fly", "blinds", "box", "checkerboard", "circle", "diamond", "dissolve", "fade", "peek", "plus", "randomBars", "spiral", "split", "stretch", "strips", "basicSwivel", "wedge", "wheel", "wipe",
    "basicZoom", "grow", "boomerang", "bounce", "typewriter", "credits", "float", "growTurn", "pinwheel", "rise", "swish", "thread", "whip", "centerRevolve", "swivel", "drop", "spinner", "compress", "curveUp", "zoom"];
const EMPH: [&str; 10] = ["fillColor", "fontColor", "grow", "lineColor", "spin", "transparency", "teeter", "pulse", "darken", "underline"];

fn doc() -> Value {
    let shape = |id: &str, i: usize| el(id, "shape", (i % 20) as f64 * 62.0, (i / 20) as f64 * 45.0, json!({ "shape": "rect", "adj": null, "fill": { "type": "solid", "color": "#4472c4" }, "line": null, "text": { "paragraphs": [para("x", 0)], "vAlign": "middle", "inset": { "l": 2, "t": 2, "r": 2, "b": 2 }, "autofit": "none", "wrap": true, "columns": 1 } }));
    let mut els = Vec::new();
    let mut anims = Vec::new();
    for (i, e) in ENTR.iter().enumerate() {
        let id = format!("n{i}");
        els.push(shape(&id, i));
        anims.push(json!({ "id": format!("an{i}"), "target": id, "kind": "entrance", "effect": e, "start": if i == 0 { "click" } else { "after" }, "duration": 0.5, "delay": 0, "repeat": 1, "direction": "left" }));
    }
    for (i, e) in EMPH.iter().enumerate() {
        let id = format!("m{i}");
        els.push(shape(&id, 40 + i));
        anims.push(json!({ "id": format!("am{i}"), "target": id, "kind": "emphasis", "effect": e, "start": "click", "duration": 1, "delay": 0, "repeat": 1, "amount": 200, "color": "#ff0000" }));
    }
    els.push(shape("x1", 60));
    anims.push(json!({ "id": "ax", "target": "x1", "kind": "exit", "effect": "fly", "start": "click", "duration": 0.75, "delay": 0.25, "repeat": 2, "direction": "right", "rewind": true, "smoothStart": 0.25, "smoothEnd": 0.25 }));
    els.push(shape("p1", 61));
    anims.push(json!({ "id": "ap", "target": "p1", "kind": "path", "effect": "custom", "start": "click", "duration": 2, "delay": 0, "repeat": "click", "path": "M0 0 L200 100", "pathLocked": true }));
    els.push(el("tx", "text", 100.0, 400.0, json!({ "fill": { "type": "none" }, "line": null, "text": { "paragraphs": [para("one", 0), para("one.a", 1), para("two", 0)], "vAlign": "top", "inset": { "l": 2, "t": 2, "r": 2, "b": 2 }, "autofit": "none", "wrap": true, "columns": 1 } })));
    anims.push(json!({ "id": "at", "target": "tx", "kind": "entrance", "effect": "fade", "start": "click", "duration": 0.5, "delay": 0, "repeat": 1, "textLevel": 1, "textBy": "word", "textDelay": 20, "after": { "kind": "dim", "color": "#808080" } }));
    els.push(el("ch", "chart", 400.0, 400.0, json!({ "chart": { "kind": "column", "categories": ["A", "B"], "series": [{ "name": "S", "values": [1, 2] }], "title": "", "legend": "none", "labels": false, "stacked": false, "gridlines": true } })));
    anims.push(json!({ "id": "ac", "target": "ch", "kind": "entrance", "effect": "wipe", "start": "click", "duration": 0.5, "delay": 0, "repeat": 1, "direction": "down", "chartBy": "series" }));
    els.push(el("trg", "shape", 700.0, 400.0, json!({ "shape": "ellipse", "adj": null, "fill": { "type": "solid", "color": "#ff0000" }, "line": null, "text": null })));
    els.push(shape("tg", 62));
    anims.push(json!({ "id": "atr", "target": "tg", "kind": "emphasis", "effect": "spin", "start": "click", "duration": 1, "delay": 0, "repeat": 1, "amount": 360, "trigger": { "kind": "click", "element": "trg" } }));
    els.push(el("vid", "media", 800.0, 400.0, json!({ "media": "mv", "kind": "video", "volume": 0.5, "muted": false, "loop": true, "startMode": "click", "bookmarks": [{ "id": "bm1", "time": 1, "name": "Intro" }] })));
    els.push(shape("bk", 63));
    anims.push(json!({ "id": "abk", "target": "bk", "kind": "entrance", "effect": "fade", "start": "click", "duration": 0.5, "delay": 0, "repeat": 1, "trigger": { "kind": "bookmark", "element": "vid", "bookmark": "bm1" } }));
    anims.push(json!({ "id": "av", "target": "vid", "kind": "media", "effect": "play", "start": "click", "duration": 0, "delay": 0 }));
    anims.push(json!({ "id": "av2", "target": "vid", "kind": "media", "effect": "pause", "start": "click", "duration": 0, "delay": 0 }));
    json!({
        "format": "myspeech", "version": 1, "id": "d", "title": "Show", "author": "", "created": "2026-12-01T00:00:00.000Z", "modified": "2026-12-01T00:00:00.000Z",
        "size": { "w": 1280, "h": 720, "preset": "16:9" },
        "theme": { "id": "t", "name": "T", "colors": { "bg": "#ffffff", "text": "#111111", "title": "#222222", "accent1": "#4472c4", "accent2": "#ed7d31", "accent3": "#a5a5a5", "accent4": "#ffc000", "accent5": "#5b9bd5", "accent6": "#70ad47", "link": "#0563c1" }, "fonts": { "heading": "Arial", "body": "Arial" }, "background": { "type": "solid", "color": "#ffffff" } },
        "master": { "background": null, "elements": [] }, "sections": [],
        "slides": [{ "id": "s1", "layout": "blank", "background": null, "hidden": false, "hideMaster": false, "elements": els, "notes": "",
            "transition": { "effect": "none", "duration": 0.7, "direction": "left", "advance": { "onClick": true, "after": null } }, "animations": anims,
            "comments": [{ "id": "k1", "author": "Kim", "text": "On the circle", "time": "2026-12-01T00:00:00.000Z", "x": 700, "y": 400, "target": "trg", "resolved": true, "mentions": [], "replies": [] }],
            "recording": { "media": "nar", "video": null, "duration": 12, "steps": [], "ink": [], "camera": null } }],
        "media": { "mv": { "mime": "video/mp4", "name": "v.mp4" }, "nar": { "mime": "audio/mpeg", "name": "n.mp3" } },
        "settings": { "loop": false, "kiosk": false, "showNotesFont": 18, "usePresenter": true }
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

#[test]
fn native_timing_round_trip() {
    let mp4 = vec![0, 0, 0, 24, b'f', b't', b'y', b'p', b'i', b's', b'o', b'm', 0, 0, 2, 0, b'i', b's', b'o', b'm', b'm', b'p', b'4', b'1'];
    let mp3 = vec![0xFF, 0xFB, 0x90, 0x64, 0, 0, 0, 0];
    let b = bundle::encode(&Bundle { json: serde_json::to_string(&doc()).unwrap(), media: vec![MediaEntry { id: "mv".into(), mime: "video/mp4".into(), data: mp4 }, MediaEntry { id: "nar".into(), mime: "audio/mpeg".into(), data: mp3 }] });
    let full = export_document(&b, "pptx", None, b"").unwrap();
    let pptx = strip(&full);
    let d = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("test-out");
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(d.join("show-native.pptx"), &pptx).unwrap();
    let z = myspeech_core::zip::read(&pptx).unwrap();
    let s1 = String::from_utf8(z.get("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
    for frag in ["nodeType=\"interactiveSeq\"", "evt=\"onClick\"", "presetClass=\"mediacall\"", "cmd=\"playFrom(0.0)\"", "cmd=\"togglePause\"", "<p:video><p:cMediaNode vol=\"50000\"", "<p:audio><p:cMediaNode",
        "<p:iterate type=\"wd\"><p:tmPct val=\"20000\"/>", "build=\"p\"", "<p:txEl><p:pRg st=\"2\" end=\"2\"/>", "<a:bldChart bld=\"series\"", "pathEditMode=\"fixed\"", "repeatCount=\"indefinite\"", "fill=\"remove\"",
        "accel=\"33333\"", "filter=\"checkerboard(across)\"", "filter=\"wheel(1)\"", "<p:animClr", "advTm=\"12000\"", "a:audioFile"] {
        assert!(s1.contains(frag), "slide lacks {frag}");
    }
    let bun = bundle::decode(&open_document(&pptx, None).unwrap()).unwrap();
    let doc: Value = serde_json::from_str(&bun.json).unwrap();
    let anims = doc["slides"][0]["animations"].as_array().unwrap();
    let by_target = |name: &str| -> Vec<Value> {
        let el = doc["slides"][0]["elements"].as_array().unwrap().iter().find(|e| e["name"] == name).unwrap_or_else(|| panic!("element {name}")).clone();
        anims.iter().filter(|a| a["target"] == el["id"]).cloned().collect()
    };
    for (i, e) in ENTR.iter().enumerate() {
        let a = &by_target(&format!("n{i}"))[0];
        assert_eq!(a["kind"], "entrance");
        let want = match *e { "grow" => "basicZoom", "spin" => "spinner", "pop" => "zoom", o => o };
        assert_eq!(a["effect"], want, "entrance {e}");
    }
    for (i, e) in EMPH.iter().enumerate() {
        assert_eq!(by_target(&format!("m{i}"))[0]["effect"], *e, "emphasis {e}");
    }
    let x = &by_target("x1")[0];
    assert_eq!((x["kind"].as_str().unwrap(), x["effect"].as_str().unwrap(), x["direction"].as_str().unwrap()), ("exit", "fly", "right"));
    assert_eq!(x["rewind"], true);
    assert_eq!(x["repeat"], 2.0);
    assert!((x["smoothStart"].as_f64().unwrap() - 0.25).abs() < 0.01);
    let p = &by_target("p1")[0];
    assert_eq!(p["pathLocked"], true);
    assert_eq!(p["repeat"], "click");
    let t = &by_target("tx")[0];
    assert_eq!(t["textLevel"], 1);
    assert_eq!(t["textBy"], "word");
    assert_eq!(t["after"]["kind"], "dim");
    assert_eq!(by_target("tx").len(), 1, "text units fold into one animation");
    assert_eq!(by_target("ch")[0]["chartBy"], "series");
    let tr = &by_target("tg")[0];
    let trg_id = doc["slides"][0]["elements"].as_array().unwrap().iter().find(|e| e["name"] == "trg").unwrap()["id"].clone();
    assert_eq!(tr["trigger"]["element"], trg_id);
    let bk = &by_target("bk")[0];
    let vid_el = doc["slides"][0]["elements"].as_array().unwrap().iter().find(|e| e["name"] == "vid").unwrap().clone();
    assert_eq!(bk["trigger"]["kind"], "bookmark");
    assert_eq!(bk["trigger"]["element"], vid_el["id"]);
    assert_eq!(bk["trigger"]["bookmark"], vid_el["bookmarks"][0]["id"]);
    assert!(s1.contains("<p:tgtEl><p14:bmkTgt") && s1.contains("evt=\"onMediaBookmark\""));
    let cm = &doc["slides"][0]["comments"][0];
    assert_eq!(cm["target"], trg_id, "comment anchored to the shape");
    assert_eq!(cm["resolved"], true);
    let v = by_target("vid");
    assert_eq!(v.iter().map(|a| a["effect"].as_str().unwrap()).collect::<Vec<_>>(), vec!["play", "pause"]);
}

/// Zoom (slide + section), a 3-D model and native diagram graphic kinds; written to target/test-out for
/// a manual check in another program. The model is a real glTF sample when the sibling project has one.
#[test]
fn objects_round_trip() {
    let glb = std::fs::read(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../My3DObjectsMultiOSV10/samples/models/robot.glb"))
        .unwrap_or_else(|_| b"glTF\x02\x00\x00\x00\x0c\x00\x00\x00".to_vec());
    let png = myspeech_core::png::encode_rgb(4, 4, &[180u8; 48]);
    let shape = |id: &str, x: f64, t: &str| el(id, "shape", x, 300.0, json!({ "w": 150, "h": 80, "shape": "roundRect", "adj": null, "fill": { "type": "solid", "color": "theme:accent1" }, "line": null, "text": { "paragraphs": [para(t, 0)], "vAlign": "middle", "inset": { "l": 2, "t": 2, "r": 2, "b": 2 }, "autofit": "none", "wrap": true, "columns": 1 } }));
    let sa = |id: &str, kind: &str, y: f64| el(id, "group", 100.0, y, json!({ "name": format!("Diagram {kind}"), "w": 500, "h": 80, "diagram": { "kind": kind, "items": ["A", "B", "C"] }, "children": [shape(&format!("{id}a"), 100.0, "A"), shape(&format!("{id}b"), 280.0, "B"), shape(&format!("{id}c"), 460.0, "C")] }));
    let mut d = doc();
    d["slides"][0]["animations"] = json!([]);
    d["slides"][0]["recording"] = Value::Null;
    d["slides"][0]["elements"] = json!([
        el("z1", "zoom", 100.0, 100.0, json!({ "w": 320, "h": 180, "target": { "kind": "slide", "id": "s2" }, "returnToZoom": true, "zoomTransition": true, "duration": 1, "useBackground": false, "image": "pic", "line": null })),
        el("z2", "zoom", 500.0, 100.0, json!({ "w": 320, "h": 180, "target": { "kind": "section", "id": "sec2" }, "returnToZoom": false, "zoomTransition": true, "duration": 2, "useBackground": false, "image": null, "line": null })),
        el("ic", "icon", 600.0, 400.0, json!({ "w": 96, "h": 96, "rot": 30, "flipH": true, "icon": "star", "color": "#ff0000",
            "_iconSvg": "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#ff0000\" stroke-width=\"2\"><path d=\"M12 2l3 7h7l-6 4 2 7-6-4-6 4 2-7-6-4h7z\"/></svg>",
            "_iconPng": myspeech_core::offcrypto::b64_encode(&myspeech_core::png::encode_rgb(8, 8, &[200u8; 192])) })),
        el("m3", "model3d", 900.0, 100.0, json!({ "w": 200, "h": 200, "media": "glb", "format": "glb", "orbit": { "x": 30, "y": 10, "z": 0 }, "zoom": 1, "pan": { "x": 0, "y": 0 }, "view": "custom", "poster": "pic" }))
    ]);
    let mk = |id: &str, els: Value| json!({ "id": id, "layout": "blank", "background": null, "hidden": false, "hideMaster": false, "elements": els, "notes": "", "transition": { "effect": "none", "duration": 0.7, "direction": "left", "advance": { "onClick": true, "after": null } }, "animations": [], "comments": [] });
    d["slides"].as_array_mut().unwrap().push(mk("s2", json!([sa("g1", "list", 50.0), sa("g2", "process", 200.0)])));
    d["slides"].as_array_mut().unwrap().push(mk("s3", json!([sa("g3", "cycle", 50.0), sa("g4", "hierarchy", 200.0)])));
    d["sections"] = json!([{ "id": "sec1", "name": "One", "start": "s1" }, { "id": "sec2", "name": "Two", "start": "s3" }]);
    d["media"]["glb"] = json!({ "mime": "model/gltf-binary", "name": "robot.glb" });
    d["media"]["pic"] = json!({ "mime": "image/png", "name": "p.png" });
    let mp4 = vec![0, 0, 0, 24, b'f', b't', b'y', b'p', b'i', b's', b'o', b'm', 0, 0, 2, 0, b'i', b's', b'o', b'm', b'm', b'p', b'4', b'1'];
    let b = bundle::encode(&Bundle { json: serde_json::to_string(&d).unwrap(), media: vec![
        MediaEntry { id: "mv".into(), mime: "video/mp4".into(), data: mp4 },
        MediaEntry { id: "glb".into(), mime: "model/gltf-binary".into(), data: glb },
        MediaEntry { id: "pic".into(), mime: "image/png".into(), data: png },
    ] });
    let full = export_document(&b, "pptx", None, b"").unwrap();
    let pptx = strip(&full);
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("test-out");
    std::fs::write(dir.join("objects-native.pptx"), &pptx).unwrap();
    let z = myspeech_core::zip::read(&pptx).unwrap();
    let s1 = String::from_utf8(z.get("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
    for frag in ["pslz:sldZm", "psez:sectionZm", "am3d:model3d", "ppaction://hlinksldjump"] {
        assert!(s1.contains(frag), "slide1 lacks {frag}");
    }
    for i in 1..=4 {
        assert!(z.get(&format!("ppt/diagrams/data{i}.xml")).is_some(), "diagram {i}");
    }
    let bun = bundle::decode(&open_document(&pptx, None).unwrap()).unwrap();
    let doc: Value = serde_json::from_str(&bun.json).unwrap();
    let els = doc["slides"][0]["elements"].as_array().unwrap();
    let zs: Vec<&Value> = els.iter().filter(|e| e["type"] == "zoom").collect();
    assert_eq!(zs.len(), 2);
    assert_eq!(zs[0]["target"]["id"], doc["slides"][1]["id"]);
    assert_eq!(zs[0]["returnToZoom"], true);
    assert_eq!(zs[1]["target"]["kind"], "section");
    assert_eq!(zs[1]["target"]["id"], doc["sections"][1]["id"]);
    assert!(s1.contains("asvg:svgBlip") && s1.contains("descr=\"myspeech:icon:star:#ff0000\""), "icon picture");
    let ic = els.iter().find(|e| e["type"] == "icon").expect("icon back");
    assert_eq!((ic["icon"].as_str(), ic["color"].as_str()), (Some("star"), Some("#ff0000")));
    assert!((ic["rot"].as_f64().unwrap() - 30.0).abs() < 0.01 && ic["flipH"] == true && (ic["w"].as_f64().unwrap() - 96.0).abs() < 0.01);
    let m = els.iter().find(|e| e["type"] == "model3d").expect("model3d");
    assert!((m["orbit"]["x"].as_f64().unwrap() - 30.0).abs() < 0.01);
    assert!(m["media"].is_string() && m["poster"].is_string());
    let sas: Vec<String> = doc["slides"][1]["elements"].as_array().unwrap().iter().chain(doc["slides"][2]["elements"].as_array().unwrap()).filter_map(|e| e["diagram"]["kind"].as_str().map(|s| s.to_string())).collect();
    assert_eq!(sas, vec!["list", "process", "cycle", "hierarchy"]);
}

/// A bookmark trigger authored in another program (target/test-out/reference2.pptx, made by another presentation program
/// through COM when available) imports as trigger { kind: 'bookmark' } with the bookmark id.
#[test]
fn bookmark_trigger_imports() {
    let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("test-out").join("reference2.pptx");
    let Ok(data) = std::fs::read(&p) else { return };
    let bun = bundle::decode(&open_document(&data, None).unwrap()).unwrap();
    let doc: Value = serde_json::from_str(&bun.json).unwrap();
    let s = &doc["slides"][0];
    let media = s["elements"].as_array().unwrap().iter().find(|e| e["type"] == "media").unwrap();
    let a = s["animations"].as_array().unwrap().iter().find(|a| a["trigger"]["kind"] == "bookmark").expect("bookmark trigger");
    assert_eq!(a["trigger"]["element"], media["id"]);
    assert_eq!(a["trigger"]["bookmark"], media["bookmarks"][0]["id"]);
}
