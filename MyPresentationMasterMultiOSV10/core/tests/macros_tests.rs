#![recursion_limit = "256"]
//! package macros: macro-enabled presentations (.pptm / .ppsm / .potm) — vbaProject.bin as a binary
//! part on the round trip, content types and relationships, BASIC module sources (standard project compression), JavaScript
//! macros in the app's stash, and macro-free saves dropping the project.

use myspeech_core::bundle::{self, Bundle, MediaEntry};
use myspeech_core::{export_document, open_document, basic_project, zip};
use serde_json::{json, Value};

fn tb(text: &str) -> Value {
    json!({ "paragraphs": [{ "align": "left", "level": 0, "bullet": null, "lineHeight": 1.2, "spaceBefore": 0, "spaceAfter": 0, "runs": [{ "text": text, "size": 20 }] }],
            "vAlign": "top", "inset": { "l": 10, "t": 6, "r": 10, "b": 6 }, "autofit": "none", "wrap": true, "columns": 1 })
}

const BASIC_SRC: &str = "Sub SetTitle()\r\n    ActivePresentation.Slides(1).Shapes(1).TextFrame.TextRange.Text = \"Set by BASIC\"\r\nEnd Sub\r\n\r\nFunction Twice(x)\r\n    Twice = x * 2\r\nEnd Function\r\n";
const JS_SRC: &str = "async function Hello() {\n  await MsgBox('Hello from JavaScript');\n}\n";

fn doc(modules: Value) -> Value {
    json!({
        "format": "myspeech", "version": 1, "id": "d1", "title": "Macros", "author": "Tester",
        "created": "2026-12-01T00:00:00.000Z", "modified": "2026-12-01T00:00:00.000Z",
        "size": { "w": 1280, "h": 720, "preset": "16:9" },
        "theme": { "id": "t", "name": "T", "colors": { "bg": "#ffffff", "text": "#111111", "title": "#222222", "accent1": "#4472c4", "accent2": "#ed7d31", "accent3": "#a5a5a5", "accent4": "#ffc000", "accent5": "#5b9bd5", "accent6": "#70ad47", "link": "#0563c1" },
                   "fonts": { "heading": "Arial", "body": "Arial" }, "background": { "type": "solid", "color": "#ffffff" } },
        "master": { "background": null, "elements": [] },
        "sections": [], "customShows": [],
        "slides": [{ "id": "s1", "layout": "title", "background": null, "hidden": false, "hideMaster": false,
            "elements": [{ "id": "t1", "type": "text", "name": "Title 1", "x": 100, "y": 100, "w": 1000, "h": 120, "rot": 0, "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false,
                "placeholder": "title", "fill": { "type": "none" }, "text": tb("Original"),
                "actions": { "click": { "kind": "macro", "macro": "Module1.SetTitle", "highlight": false }, "hover": null } }],
            "notes": "", "transition": { "effect": "none", "duration": 0.7, "direction": "left", "advance": { "onClick": true, "after": null } }, "animations": [], "comments": [] }],
        "media": {},
        "settings": { "loop": false, "kiosk": false, "showNotesFont": 18, "usePresenter": true },
        "macros": { "projectName": "VBAProject", "codepage": 1252, "modules": modules }
    })
}

fn bundle_of(d: &Value, media: Vec<MediaEntry>) -> Vec<u8> {
    bundle::encode(&Bundle { json: d.to_string(), media })
}

fn reopen(bytes: &[u8]) -> (Value, Bundle) {
    let b = bundle::decode(&open_document(bytes, None).unwrap()).unwrap();
    (serde_json::from_str(&b.json).unwrap(), b)
}

fn part<'a>(z: &'a zip::Zip, name: &str) -> String {
    String::from_utf8_lossy(z.get(name).unwrap_or_else(|| panic!("missing {name}"))).into_owned()
}

#[test]
fn pptm_writes_a_basic_project_part_with_content_type_and_relationship() {
    let d = doc(json!([{ "name": "Module1", "lang": "basic", "kind": "standard", "source": BASIC_SRC }, { "name": "JsTools", "lang": "js", "kind": "standard", "source": JS_SRC }]));
    let bytes = export_document(&bundle_of(&d, vec![]), "pptm", None, &[]).unwrap();
    let z = zip::read(&bytes).unwrap();
    let ct = part(&z, "[Content_Types].xml");
    assert!(ct.contains("application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml"), "{ct}");
    assert!(ct.contains("PartName=\"/ppt/vbaProject.bin\" ContentType=\"application/vnd.ms-office.vbaProject\""), "{ct}");
    let rels = part(&z, "ppt/_rels/presentation.xml.rels");
    assert!(rels.contains("http://schemas.microsoft.com/office/2006/relationships/vbaProject") && rels.contains("Target=\"vbaProject.bin\""), "{rels}");
    let bin = z.get("ppt/vbaProject.bin").unwrap();
    let p = basic_project::read_project(bin).unwrap();
    assert_eq!(p.modules.len(), 1, "only BASIC modules go into the project");
    let src = String::from_utf8_lossy(&p.modules[0].source);
    assert!(src.starts_with("Attribute VB_Name = \"Module1\""), "{src}");
    assert!(src.contains("Set by BASIC"));
    // reopened: the BASIC module from the part, the JavaScript module from the stash, the bin kept as media
    let (back, b) = reopen(&bytes);
    let mods = back["macros"]["modules"].as_array().unwrap();
    assert_eq!(mods.len(), 2);
    assert_eq!(mods[0]["name"], "Module1");
    assert_eq!(mods[0]["lang"], "basic");
    assert!(mods[0]["source"].as_str().unwrap().contains("Function Twice(x)"));
    assert_eq!(mods[1]["lang"], "js");
    assert_eq!(mods[1]["source"], JS_SRC);
    assert_eq!(back["macros"]["vbaProject"], "vbaProject");
    assert!(b.media("vbaProject").is_some_and(|m| m.mime == "application/vnd.ms-office.vbaProject" && m.data == bin));
    // the action setting "Run macro" survives
    assert_eq!(back["slides"][0]["elements"][0]["actions"]["click"]["macro"], "Module1.SetTitle");
    let src_note: Value = serde_json::from_str(&open_document_json(&bytes)).unwrap();
    assert_eq!(src_note["_source"]["format"], "pptm");
}

fn open_document_json(bytes: &[u8]) -> String {
    bundle::decode(&open_document(bytes, None).unwrap()).unwrap().json
}

#[test]
fn an_unchanged_project_is_written_back_byte_for_byte() {
    let d = doc(json!([{ "name": "Module1", "lang": "basic", "kind": "standard", "source": BASIC_SRC }]));
    let first = export_document(&bundle_of(&d, vec![]), "pptm", None, &[]).unwrap();
    let bin1 = zip::read(&first).unwrap().get("ppt/vbaProject.bin").unwrap().to_vec();
    let (back, b) = reopen(&first);
    // the page sends `encoded` (full text in the code page) — here the same bytes as the original module
    let mut again = back.clone();
    let raw = back["macros"]["modules"][0]["raw"].as_str().unwrap().to_string();
    again["macros"]["modules"][0]["encoded"] = json!(raw);
    let second = export_document(&bundle_of(&again, b.media.clone()), "pptm", None, &[]).unwrap();
    let bin2 = zip::read(&second).unwrap().get("ppt/vbaProject.bin").unwrap().to_vec();
    assert_eq!(bin1, bin2, "the original vbaProject.bin is kept");
    // an edited module: a new project with the new source
    let mut edited = again.clone();
    edited["macros"]["modules"][0].as_object_mut().unwrap().remove("encoded");
    edited["macros"]["modules"][0]["source"] = json!("Sub Other()\r\nEnd Sub\r\n");
    let third = export_document(&bundle_of(&edited, b.media.clone()), "pptm", None, &[]).unwrap();
    let bin3 = zip::read(&third).unwrap().get("ppt/vbaProject.bin").unwrap().to_vec();
    assert_ne!(bin1, bin3);
    let p = basic_project::read_project(&bin3).unwrap();
    assert!(String::from_utf8_lossy(&p.modules[0].source).contains("Sub Other()"));
}

#[test]
fn macro_free_formats_drop_the_project_and_the_macros() {
    let d = doc(json!([{ "name": "Module1", "lang": "basic", "kind": "standard", "source": BASIC_SRC }, { "name": "JsTools", "lang": "js", "kind": "standard", "source": JS_SRC }]));
    for fmt in ["pptx", "ppsx", "potx"] {
        let bytes = export_document(&bundle_of(&d, vec![]), fmt, None, &[]).unwrap();
        let z = zip::read(&bytes).unwrap();
        assert!(z.get("ppt/vbaProject.bin").is_none(), "{fmt}");
        assert!(!part(&z, "[Content_Types].xml").contains("macroEnabled"), "{fmt}");
        let (back, _) = reopen(&bytes);
        assert!(back.get("macros").is_none(), "{fmt}: macros removed");
    }
}

#[test]
fn ppsm_and_potm_keep_their_kind() {
    let d = doc(json!([{ "name": "Module1", "lang": "basic", "kind": "standard", "source": BASIC_SRC }]));
    for (fmt, ct, show, tpl) in [("ppsm", "slideshow.macroEnabled.main", true, false), ("potm", "template.macroEnabled.main", false, true)] {
        let bytes = export_document(&bundle_of(&d, vec![]), fmt, None, &[]).unwrap();
        let z = zip::read(&bytes).unwrap();
        assert!(part(&z, "[Content_Types].xml").contains(ct), "{fmt}");
        assert!(z.get("ppt/vbaProject.bin").is_some());
        let v: Value = serde_json::from_str(&open_document_json(&bytes)).unwrap();
        assert_eq!(v["_source"]["format"], fmt);
        assert_eq!(v["_source"]["slideshow"], show);
        assert_eq!(v["_source"]["template"], tpl);
    }
}

#[test]
fn a_password_protected_pptm_round_trips() {
    let d = doc(json!([{ "name": "Module1", "lang": "basic", "kind": "standard", "source": BASIC_SRC }]));
    let bytes = export_document(&bundle_of(&d, vec![]), "pptm", Some("pw"), &[7; 16]).unwrap();
    assert!(open_document(&bytes, None).is_err());
    let v: Value = serde_json::from_str(&bundle::decode(&open_document(&bytes, Some("pw")).unwrap()).unwrap().json).unwrap();
    assert_eq!(v["_source"]["format"], "pptm");
    assert!(v["macros"]["modules"][0]["source"].as_str().unwrap().contains("SetTitle"));
}

/// A vbaProject.bin saved by another presentation program (tests/fixtures/macros/):
/// the module sources decompress (MS-OVBA) and the part survives an export unchanged.
#[test]
fn foreign_basic_project_decompresses() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/macros");
    let pptm = dir.join("sample-macros.pptm");
    let Ok(bytes) = std::fs::read(&pptm) else {
        eprintln!("(no {} — skipped)", pptm.display());
        return;
    };
    let z = zip::read(&bytes).unwrap();
    let bin = z.get("ppt/vbaProject.bin").expect("vbaProject.bin").to_vec();
    let p = basic_project::read_project(&bin).unwrap();
    let all: String = p.modules.iter().map(|m| String::from_utf8_lossy(&m.source).into_owned()).collect();
    assert!(all.contains("Attribute VB_Name"), "{all}");
    assert!(all.contains("Sub MakeTitle"), "{all}");
    let (back, b) = reopen(&bytes);
    let mut again = back.clone();
    for m in again["macros"]["modules"].as_array_mut().unwrap() {
        let raw = m["raw"].clone();
        m["encoded"] = raw;
    }
    let out = export_document(&bundle_of(&again, b.media.clone()), "pptm", None, &[]).unwrap();
    assert_eq!(zip::read(&out).unwrap().get("ppt/vbaProject.bin").unwrap(), &bin[..], "the foreign project is written back unchanged");
}

/// Writes a sample .pptm for checking the generated project in another presentation program (MSM_BASIC_OUT=<path>).
#[test]
fn write_sample_pptm_for_external_check() {
    let Ok(out) = std::env::var("MSM_BASIC_OUT") else { return };
    let d = doc(json!([{ "name": "Module1", "lang": "basic", "kind": "standard", "source": BASIC_SRC }, { "name": "Tools", "lang": "basic", "kind": "standard", "source": "Function Hello()\r\n    Hello = \"generated by MySpeechMaster\"\r\nEnd Function\r\n\r\nSub MakeTitle()\r\n    ActivePresentation.Slides(1).Shapes(1).TextFrame.TextRange.Text = \"Made by MakeTitle\"\r\nEnd Sub\r\n" }]));
    let bytes = export_document(&bundle_of(&d, vec![]), "pptm", None, &[]).unwrap();
    std::fs::write(out, bytes).unwrap();
}
