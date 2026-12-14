//! package fillline: fills, lines, colour transforms and the formula-engine preset shapes through
//! PPTX — natively (the app's fidelity stash removed, i.e. what the PPTX format itself carries).

use myspeech_core::bundle::{self, Bundle, MediaEntry};
use myspeech_core::{export_document, open_document};
use serde_json::{json, Value};

fn shape(id: &str, i: usize, extra: Value) -> Value {
    let mut e = json!({ "id": id, "type": "shape", "shape": "rect", "adj": null, "name": id, "x": 20 + (i % 6) * 200, "y": 20 + (i / 6) * 150, "w": 180, "h": 120,
        "rot": 0, "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false,
        "fill": { "type": "solid", "color": "#4472c4" }, "line": { "color": "#000000", "width": 0, "dash": "solid", "head": "none", "tail": "none" } });
    if let (Some(o), Value::Object(x)) = (e.as_object_mut(), extra) {
        o.extend(x);
    }
    e
}

fn deck(els: Vec<Value>) -> Vec<u8> {
    let doc = json!({
        "format": "myspeech", "version": 1, "id": "d1", "title": "fillline", "author": "", "size": { "w": 1280, "h": 720, "preset": "16:9" },
        "theme": { "id": "t", "name": "t", "colors": { "bg": "#ffffff", "text": "#000000", "title": "#000000", "accent1": "#4472c4", "accent2": "#ed7d31", "accent3": "#a5a5a5", "accent4": "#ffc000", "accent5": "#5b9bd5", "accent6": "#70ad47", "link": "#0563c1" }, "fonts": { "heading": "Arial", "body": "Arial" }, "background": { "type": "solid", "color": "#ffffff" } },
        "master": { "background": null, "elements": [] }, "sections": [],
        "slides": [{ "id": "s1", "layout": "blank", "background": { "type": "pattern", "pattern": "smGrid", "fg": "theme:accent1;lumMod=0.2;lumOff=0.8", "bg": "#ffffff" }, "hidden": false, "hideMaster": false, "notes": "", "animations": [], "comments": [],
            "transition": { "effect": "none", "duration": 0.7, "direction": "left", "advance": { "onClick": true, "after": null } }, "elements": els }],
        "media": { "img1": { "mime": "image/png", "name": "t.png" } }, "settings": { "loop": false, "kiosk": false, "showNotesFont": 18, "usePresenter": true }
    });
    bundle::encode(&Bundle { json: serde_json::to_string(&doc).unwrap(), media: vec![MediaEntry { id: "img1".into(), mime: "image/png".into(), data: myspeech_core::png::poster(false) }] })
}

/// Removes the app's fidelity stash: what other programs see.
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
fn native(els: Vec<Value>) -> (Value, String) {
    let pptx = export_document(&deck(els), "pptx", None, b"").unwrap();
    let z = myspeech_core::zip::read(&pptx).unwrap();
    let slide = String::from_utf8(z.get("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
    let b = bundle::decode(&open_document(&strip(&pptx), None).unwrap()).unwrap();
    (serde_json::from_str::<Value>(&b.json).unwrap()["slides"][0].clone(), slide)
}
fn by_name<'a>(s: &'a Value, n: &str) -> &'a Value {
    s["elements"].as_array().unwrap().iter().find(|e| e["name"] == n).unwrap_or_else(|| panic!("no {n}"))
}

#[test]
fn fillline_fills_round_trip() {
    let stops = json!([{ "pos": 0, "color": "#ff0000" }, { "pos": 0.4, "color": "theme:accent1;lumMod=0.75" }, { "pos": 1, "color": "#00ff00" }]);
    let els = vec![
        shape("lin", 0, json!({ "fill": { "type": "gradient", "kind": "linear", "angle": 135, "rotWithShape": false, "stops": stops } })),
        shape("rad", 1, json!({ "fill": { "type": "gradient", "kind": "radial", "angle": 0, "focus": { "x": 0, "y": 1 }, "stops": stops } })),
        shape("rct", 2, json!({ "fill": { "type": "gradient", "kind": "rect", "angle": 0, "focus": { "x": 0.5, "y": 0.5 }, "stops": stops } })),
        shape("pth", 3, json!({ "shape": "star5", "fill": { "type": "gradient", "kind": "path", "angle": 0, "focus": { "x": 0.5, "y": 0.5 }, "stops": stops } })),
        shape("pat", 4, json!({ "fill": { "type": "pattern", "pattern": "dkDnDiag", "fg": "#c00000", "bg": "theme:bg" } })),
        shape("tile", 5, json!({ "fill": { "type": "image", "media": "img1", "mode": "tile", "transparency": 0.3, "tile": { "ox": 10, "oy": -5, "sx": 0.5, "sy": 0.75, "algn": "ctr", "mirror": "xy" } } })),
        shape("str", 6, json!({ "fill": { "type": "image", "media": "img1", "mode": "stretch", "stretch": { "l": 0.1, "t": -0.2, "r": 0.05, "b": 0 } } })),
        shape("bgf", 7, json!({ "fill": { "type": "slideBg" } })),
    ];
    let (s, xml) = native(els);
    assert!(xml.contains("useBgFill=\"1\""), "slide background fill");
    assert!(xml.contains("<a:pattFill prst=\"dkDnDiag\">"), "pattern");
    assert!(xml.contains("<a:path path=\"shape\">") && xml.contains("<a:path path=\"rect\">"), "path gradients");
    let lin = &by_name(&s, "lin")["fill"];
    assert_eq!(lin["kind"], "linear");
    assert_eq!(lin["angle"].as_f64(), Some(135.0));
    assert_eq!(lin["rotWithShape"], false);
    assert_eq!(lin["stops"].as_array().unwrap().len(), 3);
    assert_eq!(lin["stops"][1]["color"], "theme:accent1;lumMod=0.75", "theme colour with lumMod kept");
    let rad = &by_name(&s, "rad")["fill"];
    assert_eq!((rad["kind"].as_str(), rad["focus"]["x"].as_f64(), rad["focus"]["y"].as_f64()), (Some("radial"), Some(0.0), Some(1.0)));
    assert_eq!(by_name(&s, "rct")["fill"]["kind"], "rect");
    assert_eq!(by_name(&s, "pth")["fill"]["kind"], "path");
    let pat = &by_name(&s, "pat")["fill"];
    assert_eq!((pat["type"].as_str(), pat["pattern"].as_str(), pat["fg"].as_str(), pat["bg"].as_str()), (Some("pattern"), Some("dkDnDiag"), Some("#c00000"), Some("theme:bg")));
    let tile = &by_name(&s, "tile")["fill"];
    assert_eq!(tile["mode"], "tile");
    assert_eq!(tile["tile"], json!({ "ox": 10.0, "oy": -5.0, "sx": 0.5, "sy": 0.75, "algn": "ctr", "mirror": "xy" }));
    assert_eq!(tile["transparency"].as_f64(), Some(0.3));
    assert!(tile["imgW"].as_u64().unwrap_or(0) > 0, "natural size read from the PNG");
    assert_eq!(by_name(&s, "str")["fill"]["stretch"], json!({ "l": 0.1, "t": -0.2, "r": 0.05, "b": 0.0 }));
    assert_eq!(by_name(&s, "bgf")["fill"]["type"], "slideBg");
    assert_eq!(s["background"]["type"], "pattern", "slide background pattern");
    assert_eq!(s["background"]["fg"], "theme:accent1;lumMod=0.2;lumOff=0.8");
}

#[test]
fn fillline_lines_round_trip() {
    let els = vec![
        shape("l1", 0, json!({ "line": { "color": "#ff0000", "width": 6, "dash": "longDashDotDot", "cap": "round", "join": "bevel", "compound": "thickThin", "align": "in", "head": "none", "tail": "none" } })),
        shape("l2", 1, json!({ "line": { "color": "#000000", "width": 3, "dash": "sysDashDot", "cap": "square", "join": "miter", "compound": "triple", "sketch": "scribble", "sketchSeed": 1234, "head": "none", "tail": "none" } })),
        shape("l3", 2, json!({ "line": { "color": "theme:accent2;alpha=0.5", "width": 4, "dash": "sparseDot", "head": "none", "tail": "none", "fill": { "type": "gradient", "kind": "linear", "angle": 90, "stops": [{ "pos": 0, "color": "#ff0000" }, { "pos": 1, "color": "#0000ff" }] } } })),
        json!({ "id": "ln", "type": "line", "name": "ln", "x": 100, "y": 500, "w": 300, "h": 100, "rot": 0, "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false, "connector": null,
            "line": { "color": "#00b050", "width": 3, "dash": "solid", "head": "stealth", "headW": "sm", "headLen": "lg", "tail": "oval", "tailW": "lg", "tailLen": "sm", "compound": "double", "sketch": "curved" } }),
    ];
    let (s, xml) = native(els);
    assert!(xml.contains("cmpd=\"thickThin\"") && xml.contains("algn=\"in\"") && xml.contains("cap=\"rnd\""), "a:ln attributes");
    assert!(xml.contains("lineSketchScribble") && xml.contains("sd=\"1234\""), "sketched style extension");
    let l1 = &by_name(&s, "l1")["line"];
    assert_eq!((l1["dash"].as_str(), l1["cap"].as_str(), l1["join"].as_str(), l1["compound"].as_str(), l1["align"].as_str()), (Some("longDashDotDot"), Some("round"), Some("bevel"), Some("thickThin"), Some("in")));
    assert_eq!(l1["width"].as_f64(), Some(6.0));
    let l2 = &by_name(&s, "l2")["line"];
    assert_eq!((l2["dash"].as_str(), l2["cap"].as_str(), l2["join"].as_str(), l2["compound"].as_str(), l2["sketch"].as_str(), l2["sketchSeed"].as_u64()), (Some("sysDashDot"), Some("square"), Some("miter"), Some("triple"), Some("scribble"), Some(1234)));
    let l3 = &by_name(&s, "l3")["line"];
    assert_eq!(l3["fill"]["type"], "gradient", "gradient line");
    assert_eq!(l3["dash"], "sparseDot");
    let ln = &by_name(&s, "ln")["line"];
    assert_eq!((ln["head"].as_str(), ln["headW"].as_str(), ln["headLen"].as_str()), (Some("stealth"), Some("sm"), Some("lg")));
    assert_eq!((ln["tail"].as_str(), ln["tailW"].as_str(), ln["tailLen"].as_str()), (Some("oval"), Some("lg"), Some("sm")));
    assert_eq!((ln["compound"].as_str(), ln["sketch"].as_str()), (Some("double"), Some("curved")));
}

#[test]
fn fillline_preset_adj_round_trip() {
    let els = vec![
        shape("g6", 0, json!({ "shape": "gear6", "adj": [0.3, 0.5] })),
        shape("c3", 1, json!({ "shape": "accentBorderCallout3", "adj": [0.4, 0.3, 0.5, 0.2, 0.6, 0.7, 0.8, 0.1] })),
        shape("rb", 2, json!({ "shape": "ribbon", "adj": [0.25, 0.6] })),
        shape("dflt", 3, json!({ "shape": "funnel" })),
    ];
    let (s, xml) = native(els);
    assert!(xml.contains("prst=\"gear6\"") && xml.contains("prst=\"accentBorderCallout3\""), "preset names");
    let near = |v: &Value, w: &[f64]| { let a = v.as_array().unwrap(); a.len() == w.len() && a.iter().zip(w).all(|(x, y)| (x.as_f64().unwrap() - y).abs() < 1e-4) };
    assert!(near(&by_name(&s, "g6")["adj"], &[0.3, 0.5]), "{}", by_name(&s, "g6")["adj"]);
    assert!(near(&by_name(&s, "c3")["adj"], &[0.4, 0.3, 0.5, 0.2, 0.6, 0.7, 0.8, 0.1]), "{}", by_name(&s, "c3")["adj"]);
    assert!(near(&by_name(&s, "rb")["adj"], &[0.25, 0.6]));
    assert_eq!(by_name(&s, "dflt")["shape"], "funnel");
}

#[test]
fn fillline_scheme_colors_with_transforms() {
    let els = vec![
        shape("c1", 0, json!({ "fill": { "type": "solid", "color": "theme:accent1;lumMod=0.4;lumOff=0.6;alpha=0.5" } })),
        shape("c2", 1, json!({ "fill": { "type": "solid", "color": "#ff0000;lumMod=0.5" } })),
        shape("c3", 2, json!({ "fill": { "type": "solid", "color": "theme:text;lumMod=0.75" }, "line": { "color": "theme:accent6;lumMod=0.5", "width": 2, "dash": "solid", "head": "none", "tail": "none" } })),
    ];
    let (s, xml) = native(els);
    assert!(xml.contains("<a:schemeClr val=\"accent1\"><a:lumMod val=\"40000\"/><a:lumOff val=\"60000\"/><a:alpha val=\"50000\"/></a:schemeClr>"), "scheme colour with transforms");
    assert_eq!(by_name(&s, "c1")["fill"]["color"], "theme:accent1;lumMod=0.4;lumOff=0.6;alpha=0.5");
    assert_eq!(by_name(&s, "c3")["fill"]["color"], "theme:text;lumMod=0.75");
    assert_eq!(by_name(&s, "c3")["line"]["color"], "theme:accent6;lumMod=0.5");
    // an sRGB colour with a transform comes back as its value
    assert_eq!(by_name(&s, "c2")["fill"]["color"], "#800000");
}
