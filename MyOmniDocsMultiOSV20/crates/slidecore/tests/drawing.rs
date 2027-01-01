//! Newer drawing features through pptx and odp: glued connectors, picture adjustments, ink,
//! decorative text, letter effects, clip trimming and subtitles, locks.

use serde_json::json;
use slidecore::model::*;

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

fn el(v: serde_json::Value) -> El {
    serde_json::from_value(v).unwrap()
}

fn deck() -> Pres {
    let mut pres = Pres { theme: slidecore::themes::default_theme(), ..Default::default() };
    let run = json!({ "text": "Glow", "font": "Arial", "size": 24, "color": "#102030", "effect": "outline:#c00000:0.75;shadow:#808080:1:1:2;glow:#ffc000:4" });
    let elements = vec![
        el(json!({ "id": "a", "type": "shape", "shape": "rect", "x": 50, "y": 50, "w": 100, "h": 60, "locked": true, "fill": { "type": "solid", "color": "#4472c4" }, "text": { "paragraphs": [{ "runs": [run] }] } })),
        el(json!({ "id": "b", "type": "shape", "shape": "ellipse", "x": 300, "y": 200, "w": 100, "h": 60, "fill": { "type": "solid", "color": "#70ad47" } })),
        el(json!({ "id": "c", "type": "line", "shape": "bentConnector3", "x": 150, "y": 80, "w": 150, "h": 150, "line": { "color": "#000000", "width": 1.5 }, "arrow": { "head": "triangle", "tail": "none" }, "conn": { "start": { "id": "a", "site": 3 }, "end": { "id": "b", "site": 1 } } })),
        el(json!({ "id": "d", "type": "image", "src": PNG, "x": 450, "y": 50, "w": 120, "h": 90, "rot": 30, "flipH": true, "bright": 0.2, "contrast": -0.3, "opacity": 0.6, "line": { "color": "#ff0000", "width": 2 } })),
        el(json!({ "id": "e", "type": "ink", "x": 100, "y": 300, "w": 200, "h": 100, "ink": { "box": [0, 0, 100, 50], "strokes": [
            { "tool": "pen", "color": "#c00000", "width": 2, "points": [{ "x": 5, "y": 5, "p": 0.5 }, { "x": 50, "y": 40, "p": 0.7 }, { "x": 95, "y": 10, "p": 0.2 }] },
            { "tool": "highlighter", "color": "#ffe600", "width": 12, "points": [{ "x": 10, "y": 30 }, { "x": 90, "y": 30 }] }
        ] } })),
        el(json!({ "id": "f", "type": "wordart", "x": 400, "y": 300, "w": 300, "h": 100, "art": { "text": "큰 글자", "font": "Arial", "size": 48, "bold": true, "italic": false, "align": "center", "spacing": 0,
            "fill": { "kind": "gradient", "color": "#4fc3f7", "color2": "#0d47a1", "angle": 90 }, "outline": { "color": "#0b3c91", "width": 0.75 }, "shadow": { "color": "#000000", "opacity": 0.35, "dx": 2, "dy": 2, "blur": 3 }, "warp": "archUp", "bend": 0.5 } })),
        el(json!({ "id": "g", "type": "media", "src": "data:video/mp4;base64,AAAAGGZ0eXA=", "x": 600, "y": 400, "w": 160, "h": 90, "locked": true, "media": { "kind": "video", "mime": "video/mp4", "trimStart": 1.5, "trimEnd": 8, "duration": 10, "captions": [{ "label": "한국어", "lang": "ko", "vtt": "WEBVTT\n\n00:00.000 --> 00:02.000\n안녕 <b>하세요</b> & \"끝\"\n" }] } })),
    ];
    pres.slides = vec![Slide { id: "one".into(), layout: "blank".into(), ..Default::default() }, Slide { id: "two".into(), layout: "blank".into(), elements, ..Default::default() }];
    pres
}

fn check(back: &Pres, format: &str) {
    let want = &deck().slides[1].elements;
    let got = &back.slides[1].elements;
    assert_eq!(got.iter().map(|e| e.kind.as_str()).collect::<Vec<_>>(), want.iter().map(|e| e.kind.as_str()).collect::<Vec<_>>(), "{format}");
    for (w, g) in want.iter().zip(got) {
        assert_eq!(w.locked, g.locked, "{format} {} lock", w.id);
        for (a, b) in [(w.x, g.x), (w.y, g.y), (w.w, g.w), (w.h, g.h), (w.rot, g.rot)] {
            assert!((a - b).abs() < 0.2, "{format} {}: {a} {b}", w.id);
        }
    }
    let c = got[2].conn.as_ref().unwrap_or_else(|| panic!("{format}: no glue"));
    assert_eq!(c.start, Some(Glue { id: got[0].id.clone(), site: 3 }), "{format}");
    assert_eq!(c.end, Some(Glue { id: got[1].id.clone(), site: 1 }), "{format}");
    assert_eq!(got[2].shape.as_deref(), Some("bentConnector3"));
    assert_eq!(got[0].text.as_ref().unwrap().paragraphs[0].runs[0].effect.split(';').count(), 3, "{format}");
    assert!(got[0].text.as_ref().unwrap().paragraphs[0].runs[0].effect.starts_with("outline:#c00000:0.75;shadow:#808080:"), "{format}");
    let d = &got[3];
    assert_eq!((d.bright, d.contrast, d.opacity, d.flip_h), (0.2, -0.3, 0.6, true), "{format}");
    assert_eq!(d.line.as_ref().map(|l| l.color.as_str()), Some("#ff0000"));
    assert_eq!(got[4].ink, want[4].ink, "{format}");
    assert_eq!(got[5].art, want[5].art, "{format}");
    let (m, n) = (got[6].media.as_ref().unwrap(), want[6].media.as_ref().unwrap());
    assert_eq!((m.trim_start, m.trim_end, &m.captions), (n.trim_start, n.trim_end, &n.captions), "{format}");
}

#[test]
fn pptx_and_odp_keep_the_drawing() {
    for format in ["pptx", "odp"] {
        let bytes = slidecore::export(&deck(), format).unwrap();
        if let Ok(dir) = std::env::var("DRAWING_OUT") {
            std::fs::write(format!("{dir}/drawing.{format}"), &bytes).unwrap();
        }
        let back = slidecore::import(&format!("a.{format}"), &bytes).unwrap();
        check(&back, format);
        let again = slidecore::import(&format!("a.{format}"), &slidecore::export(&back, format).unwrap()).unwrap();
        check(&again, format);
    }
}

#[test]
fn warped_text_of_another_program() {
    // The same file without our own data: the look comes from the text itself.
    let bytes = slidecore::export(&deck(), "pptx").unwrap();
    let mut zip = slidecore::util::ZipIn::open(&bytes).unwrap();
    let mut out = slidecore::util::ZipOut::new();
    for name in zip.names() {
        let mut data = zip.bytes(&name).unwrap();
        if name == "ppt/slides/slide2.xml" {
            let mut t = String::from_utf8(data).unwrap();
            while let Some(a) = t.find("<a:extLst>") {
                let b = t.find("</a:extLst>").unwrap() + "</a:extLst>".len();
                t.replace_range(a..b, "");
            }
            data = t.into_bytes();
        }
        out.add(&name, &data, false).unwrap();
    }
    let back = slidecore::import("a.pptx", &out.finish().unwrap()).unwrap();
    let e = &back.slides[1].elements[5];
    assert_eq!(e.kind, "wordart");
    let (a, b) = (e.art.as_ref().unwrap(), deck().slides[1].elements[5].art.clone().unwrap());
    for k in ["text", "font", "size", "bold", "align", "fill", "outline", "warp"] {
        if k == "fill" {
            assert_eq!((&a[k]["color"], &a[k]["color2"]), (&b[k]["color"], &b[k]["color2"]));
            continue;
        }
        assert!(a[k] == b[k] || a[k].as_f64().is_some_and(|v| Some(v) == b[k].as_f64()) || (k == "outline" && a[k]["color"] == b[k]["color"]), "{k}: {} {}", a[k], b[k]);
    }
    // Ink without our data is a group of lines.
    assert_eq!((back.slides[1].elements[4].kind.as_str(), back.slides[1].elements[4].children.len()), ("group", 2));
}

#[test]
fn spreadsheet_drawing_pieces() {
    let d = slidecore::pptx::write_drawing(&deck().slides[1].elements[..6], &deck().theme, "2x", 10);
    assert_eq!(d.xml.len(), 6);
    assert!(d.xml.iter().all(|x| !x.contains("p:") || !x.contains("<p:")), "only xdr names");
    assert!(d.xml[2].contains("stCxn id=\"11\"") && d.xml[2].contains("endCxn id=\"12\""), "{}", d.xml[2]);
    assert!(d.rels.iter().any(|r| r.0.starts_with("rIdS") && r.2.contains("image2x1.png")));
    assert!(d.last_id > 15);
}
