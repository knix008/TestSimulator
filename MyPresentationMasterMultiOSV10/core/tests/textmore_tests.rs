//! package textmore: formatted speaker notes (slide.notesBody), text fields (a:fld datetime / slidenum)
//! and inline equations (a14:m inside a paragraph) through PPTX — the native mapping other programs see
//! (fidelity stash removed) and this app's own round trip.
#![recursion_limit = "256"]

use myspeech_core::bundle::{self, Bundle};
use myspeech_core::{export_document, open_document};
use serde_json::{json, Value};

fn tb(runs: Value) -> Value {
    json!({ "paragraphs": [{ "align": "left", "level": 0, "bullet": null, "lineHeight": 1.15, "spaceBefore": 0, "spaceAfter": 0, "runs": runs }], "vAlign": "top", "inset": { "l": 8, "t": 4, "r": 8, "b": 4 }, "autofit": "none", "wrap": true, "columns": 1 })
}
const OMML: &str = "<m:oMathPara xmlns:m=\"http://schemas.openxmlformats.org/officeDocument/2006/math\"><m:oMath><m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:oMath></m:oMathPara>";

fn deck() -> Vec<u8> {
    let notes_body = json!({ "paragraphs": [
        { "align": "left", "level": 0, "bullet": null, "lineHeight": 1.2, "spaceBefore": 0, "spaceAfter": 0, "runs": [{ "text": "Say " }, { "text": "this", "b": true }, { "text": " loudly", "i": true, "u": true, "color": "#c00000" }] },
        { "align": "left", "level": 1, "bullet": { "type": "char", "char": "•" }, "lineHeight": 1.2, "spaceBefore": 0, "spaceAfter": 0, "runs": [{ "text": "point", "size": 20 }] },
        { "align": "left", "level": 0, "bullet": { "type": "num", "style": "1.", "start": 1 }, "lineHeight": 1.2, "spaceBefore": 0, "spaceAfter": 0, "runs": [{ "text": "site", "link": "https://example.com/" }] }
    ], "vAlign": "top", "inset": { "l": 0, "t": 0, "r": 0, "b": 0 }, "autofit": "none", "wrap": true, "columns": 1 });
    let doc = json!({
        "format": "myspeech", "version": 1, "id": "d1", "title": "textmore", "author": "", "size": { "w": 1280, "h": 720, "preset": "16:9" },
        "theme": { "id": "t", "name": "t", "colors": { "bg": "#ffffff", "text": "#000000", "title": "#000000", "accent1": "#4472c4", "accent2": "#ed7d31", "accent3": "#a5a5a5", "accent4": "#ffc000", "accent5": "#5b9bd5", "accent6": "#70ad47", "link": "#0563c1" }, "fonts": { "heading": "Arial", "body": "Arial" }, "background": { "type": "solid", "color": "#ffffff" } },
        "master": { "background": null, "elements": [] }, "sections": [],
        "slides": [{ "id": "s1", "layout": "blank", "background": null, "hidden": false, "hideMaster": false, "animations": [], "comments": [],
            "notes": "Say this loudly\npoint\nsite", "notesBody": notes_body,
            "transition": { "effect": "none", "duration": 0.7, "direction": "left", "advance": { "onClick": true, "after": null } },
            "elements": [{ "id": "t1", "type": "text", "name": "t1", "x": 100, "y": 100, "w": 600, "h": 80, "rot": 0, "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false, "fill": { "type": "none" },
                "text": tb(json!([
                    { "text": "Today " },
                    { "text": "12/2/2026", "field": { "kind": "datetime", "format": "datetime4", "lang": "en-US" } },
                    { "text": " slide " },
                    { "text": "1", "field": { "kind": "slidenum" } },
                    { "text": " area " },
                    { "text": "x^2", "math": { "latex": "x^{2}", "omml": OMML } },
                    { "text": " end" }
                ])) }] }],
        "media": {},
        "settings": { "loop": false, "kiosk": false, "showNotesFont": 18, "usePresenter": true }
    });
    bundle::encode(&Bundle { json: serde_json::to_string(&doc).unwrap(), media: vec![] })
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
fn doc_of(b: &[u8]) -> Value { serde_json::from_str(&bundle::decode(b).unwrap().json).unwrap() }
fn part(pptx: &[u8], name: &str) -> String {
    let z = myspeech_core::zip::read(pptx).unwrap();
    String::from_utf8(z.get(name).unwrap_or_else(|| panic!("no {name}")).to_vec()).unwrap()
}

#[test]
fn textmore_notes_keep_their_formatting_in_pptx() {
    // [F:TXM-050]
    let pptx = export_document(&deck(), "pptx", None, b"").unwrap();
    let notes = part(&pptx, "ppt/notesSlides/notesSlide1.xml");
    assert!(notes.contains(" b=\"1\"") && notes.contains(" i=\"1\"") && notes.contains(" u=\"sng\""), "run formatting: {notes}");
    assert!(notes.contains("<a:buChar char=\"•\"/>") && notes.contains("lvl=\"1\"") && notes.contains("<a:buAutoNum type=\"arabicPeriod\""), "bullets: {notes}");
    assert!(notes.contains("<a:hlinkClick r:id="), "link: {notes}");
    let rels = part(&pptx, "ppt/notesSlides/_rels/notesSlide1.xml.rels");
    assert!(rels.contains("https://example.com/") && rels.contains("notesMaster") && rels.contains("slides/slide1.xml"), "{rels}");
    // the native view (no stash): the body comes back with its runs
    let d = doc_of(&open_document(&strip(&pptx), None).unwrap());
    let s = &d["slides"][0];
    assert_eq!(s["notes"], "Say this loudly\npoint\nsite");
    let nb = &s["notesBody"]["paragraphs"];
    assert_eq!(nb[0]["runs"][1]["text"], "this");
    assert_eq!(nb[0]["runs"][1]["b"], true);
    assert_eq!(nb[0]["runs"][2]["i"], true);
    assert_eq!(nb[0]["runs"][2]["color"].as_str().unwrap().to_lowercase(), "#c00000");
    assert_eq!(nb[1]["level"], 1);
    assert_eq!(nb[1]["bullet"]["type"], "char");
    assert_eq!(nb[1]["runs"][0]["size"], 20.0);
    assert_eq!(nb[2]["bullet"]["type"], "num");
    assert_eq!(nb[2]["runs"][0]["link"], "https://example.com/");
}

#[test]
fn textmore_fields_and_inline_equations_map_to_ooxml() {
    // [F:TXM-052]
    let pptx = export_document(&deck(), "pptx", None, b"").unwrap();
    let s1 = part(&pptx, "ppt/slides/slide1.xml");
    assert!(s1.contains("type=\"datetime4\"") && s1.contains("type=\"slidenum\""), "fields: {s1}");
    assert!(s1.contains("<a14:m><m:oMath xmlns:m=") && s1.contains("<mc:Fallback><a:r>"), "inline math: {s1}");
    let d = doc_of(&open_document(&strip(&pptx), None).unwrap());
    let runs = d["slides"][0]["elements"][0]["text"]["paragraphs"][0]["runs"].as_array().unwrap().clone();
    let date = runs.iter().find(|r| r.get("field").map(|f| f["kind"] == "datetime").unwrap_or(false)).expect("date field");
    assert_eq!(date["field"]["format"], "datetime4");
    assert_eq!(date["field"]["lang"], "en-US");
    let num = runs.iter().find(|r| r.get("field").map(|f| f["kind"] == "slidenum").unwrap_or(false)).expect("slide number field");
    assert_eq!(num["text"], "1");
    let math = runs.iter().find(|r| r.get("math").is_some()).expect("inline equation");
    assert!(math["math"]["latex"].as_str().unwrap().replace(['{', '}'], "") == "x^2", "{math}");
    assert_eq!(math["text"], "x^2");
    // own file: exact round trip through the stash
    let d = doc_of(&open_document(&pptx, None).unwrap());
    assert_eq!(d["slides"][0]["notesBody"]["paragraphs"][0]["runs"][1]["b"], true);
    assert!(d["slides"][0]["elements"][0]["text"]["paragraphs"][0]["runs"].as_array().unwrap().iter().any(|r| r["field"]["kind"] == "datetime"));
}
