//! package extras: online video (videoFile link + poster), hyperlinks (ScreenTip, custom show,
//! file, e-mail) and diagram graphic levels (data model tree) through PPTX — both this app's own files
//! (fidelity stash) and the native mapping other programs see (stash removed).

use myspeech_core::bundle::{self, Bundle, MediaEntry};
use myspeech_core::{export_document, open_document};
use serde_json::{json, Value};

fn base(id: &str, ty: &str, extra: Value) -> Value {
    let mut v = json!({ "id": id, "type": ty, "name": id, "x": 100, "y": 80, "w": 320, "h": 180, "rot": 0, "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false });
    if let (Some(o), Value::Object(e)) = (v.as_object_mut(), extra) {
        o.extend(e);
    }
    v
}
fn png() -> Vec<u8> {
    vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1F, 0x15, 0xC4, 0x89, 0, 0, 0, 13, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0xF8, 0xCF, 0xC0, 0xF0, 0x1F, 0, 5, 0, 1, 0xFF, 0x89, 0x99, 0x3D, 0x1D, 0, 0, 0, 0, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82]
}
fn para(text: &str, level: u32) -> Value {
    json!({ "align": "left", "level": level, "bullet": null, "lineHeight": 1.15, "spaceBefore": 0, "spaceAfter": 0, "runs": [{ "text": text, "size": 18 }] })
}
fn shape(id: &str, x: i32, text: &str, extra: Value) -> Value {
    let mut s = base(id, "shape", json!({ "x": x, "y": 200, "w": 150, "h": 80, "shape": "roundRect", "adj": null, "fill": { "type": "solid", "color": "theme:accent1" }, "line": { "color": "#ffffff", "width": 1, "dash": "solid", "head": "none", "tail": "none" },
        "text": { "paragraphs": [para(text, 0)], "vAlign": "middle", "inset": { "l": 8, "t": 4, "r": 8, "b": 4 }, "autofit": "shrink", "wrap": true, "columns": 1 } }));
    if let (Some(o), Value::Object(e)) = (s.as_object_mut(), extra) {
        o.extend(e);
    }
    s
}

fn deck() -> Vec<u8> {
    let tb = |runs: Value| json!({ "paragraphs": [{ "align": "left", "level": 0, "bullet": null, "lineHeight": 1.15, "spaceBefore": 0, "spaceAfter": 0, "runs": runs }], "vAlign": "top", "inset": { "l": 8, "t": 4, "r": 8, "b": 4 }, "autofit": "none", "wrap": true, "columns": 1 });
    let doc = json!({
        "format": "myspeech", "version": 1, "id": "d1", "title": "extras", "author": "", "size": { "w": 1280, "h": 720, "preset": "16:9" },
        "theme": { "id": "t", "name": "t", "colors": { "bg": "#ffffff", "text": "#000000", "title": "#000000", "accent1": "#4472c4", "accent2": "#ed7d31", "accent3": "#a5a5a5", "accent4": "#ffc000", "accent5": "#5b9bd5", "accent6": "#70ad47", "link": "#0563c1", "folLink": "#954f72" }, "fonts": { "heading": "Arial", "body": "Arial" }, "background": { "type": "solid", "color": "#ffffff" } },
        "master": { "background": null, "elements": [] }, "sections": [],
        "customShows": [{ "id": "c1", "name": "Short", "slides": ["s2"] }],
        "slides": [
            { "id": "s1", "layout": "blank", "background": null, "hidden": false, "hideMaster": false, "notes": "", "animations": [], "comments": [],
              "transition": { "effect": "none", "duration": 0.7, "direction": "left", "advance": { "onClick": true, "after": null } },
              "elements": [
                base("ov", "onlineVideo", json!({ "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "embed": "https://www.youtube.com/embed/dQw4w9WgXcQ", "provider": "youtube", "videoId": "dQw4w9WgXcQ", "title": "Clip title", "poster": "mP", "start": 12, "end": 40, "startMode": "click", "loop": false, "muted": false })),
                base("t1", "text", json!({ "fill": { "type": "none" }, "text": tb(json!([
                    { "text": "mail", "link": { "kind": "url", "url": "mailto:a@b.co?subject=Hi%20there", "tip": "Write to us" } },
                    { "text": " web", "link": "https://example.com/" },
                    { "text": " file", "link": { "kind": "file", "path": "C:\\Docs\\Plan Deck.spch" } }
                ])) })),
                base("b1", "shape", json!({ "shape": "rect", "adj": null, "fill": { "type": "solid", "color": "#cccccc" }, "line": { "color": "#000000", "width": 0, "dash": "solid", "head": "none", "tail": "none" }, "text": null,
                    "link": { "kind": "customShow", "show": "c1", "returnAfter": true, "tip": "Jump to the short show" } })),
                base("sa", "group", json!({ "x": 100, "y": 200, "w": 650, "h": 300, "name": "Diagram hierarchy",
                    "diagram": { "kind": "hierarchy", "variant": "orgChart", "items": ["CEO", "CTO", "Dev", "CFO"], "levels": [0, 1, 2, 1], "layout": "urn:microsoft.com/office/officeart/2005/8/layout/hierarchy1" },
                    "children": [shape("n0", 100, "CEO", json!({ "saItem": 0 })), shape("n1", 300, "CTO", json!({ "saItem": 1 })), shape("n2", 450, "Dev", json!({ "saItem": 2 })), shape("n3", 600, "CFO", json!({ "saItem": 3 }))] })),
              ] },
            { "id": "s2", "layout": "blank", "background": null, "hidden": false, "hideMaster": false, "notes": "", "animations": [], "comments": [],
              "transition": { "effect": "none", "duration": 0.7, "direction": "left", "advance": { "onClick": true, "after": null } }, "elements": [] },
        ],
        "media": { "mP": { "mime": "image/png", "name": "poster.png" } },
        "settings": { "loop": false, "kiosk": false, "showNotesFont": 18, "usePresenter": true }
    });
    bundle::encode(&Bundle { json: serde_json::to_string(&doc).unwrap(), media: vec![MediaEntry { id: "mP".into(), mime: "image/png".into(), data: png() }] })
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

fn doc_of(bundle_bytes: &[u8]) -> (Value, Bundle) {
    let b = bundle::decode(bundle_bytes).unwrap();
    (serde_json::from_str(&b.json).unwrap(), b)
}
fn find<'a>(els: &'a Value, ty: &str) -> &'a Value {
    els.as_array().unwrap().iter().find(|e| e["type"] == ty).unwrap_or_else(|| panic!("no {ty} in {els}"))
}

#[test]
fn extras_online_video_exports_as_standard_online_media_and_imports_back() {
    let pptx = export_document(&deck(), "pptx", None, b"").unwrap();
    let z = myspeech_core::zip::read(&pptx).unwrap();
    let s1 = String::from_utf8(z.get("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
    assert!(s1.contains("<a:videoFile r:link=") && s1.contains("title=\"Clip title\"") && s1.contains("<p14:trim st=\"12000\" end=\"40000\"/>"), "{s1}");
    let rels = String::from_utf8(z.get("ppt/slides/_rels/slide1.xml.rels").unwrap().to_vec()).unwrap();
    assert!(rels.contains("relationships/video\" Target=\"https://www.youtube.com/embed/dQw4w9WgXcQ\" TargetMode=\"External\""), "{rels}");
    // own file: exactly back through the stash
    let (d, _) = doc_of(&open_document(&pptx, None).unwrap());
    let ov = find(&d["slides"][0]["elements"], "onlineVideo");
    assert_eq!(ov["id"], "ov");
    assert_eq!(ov["start"], 12);
    // the native view: read natively from a:videoFile + the poster
    let (d, b) = doc_of(&open_document(&strip(&pptx), None).unwrap());
    let ov = find(&d["slides"][0]["elements"], "onlineVideo");
    assert_eq!(ov["provider"], "youtube");
    assert_eq!(ov["videoId"], "dQw4w9WgXcQ");
    assert_eq!(ov["embed"], "https://www.youtube.com/embed/dQw4w9WgXcQ");
    assert_eq!(ov["url"], "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    assert_eq!(ov["title"], "Clip title");
    assert_eq!(ov["start"], 12.0);
    assert_eq!(ov["end"], 40.0);
    assert_eq!(b.media(ov["poster"].as_str().unwrap()).unwrap().mime, "image/png");
}

#[test]
fn extras_hyperlinks_keep_screentips_custom_shows_files_and_email() {
    let pptx = export_document(&deck(), "pptx", None, b"").unwrap();
    let z = myspeech_core::zip::read(&pptx).unwrap();
    let s1 = String::from_utf8(z.get("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
    assert!(s1.contains("tooltip=\"Write to us\""), "ScreenTip");
    assert!(s1.contains("action=\"ppaction://customshow?id=0&amp;return=true\" tooltip=\"Jump to the short show\""), "custom show: {s1}");
    let rels = String::from_utf8(z.get("ppt/slides/_rels/slide1.xml.rels").unwrap().to_vec()).unwrap();
    assert!(rels.contains("Target=\"mailto:a@b.co?subject=Hi%20there\" TargetMode=\"External\""), "{rels}");
    assert!(rels.contains("Target=\"file:///C:/Docs/Plan%20Deck.spch\" TargetMode=\"External\""), "{rels}");
    let (d, _) = doc_of(&open_document(&strip(&pptx), None).unwrap());
    let els = &d["slides"][0]["elements"];
    let runs = &find(els, "text")["text"]["paragraphs"][0]["runs"];
    let link = |i: usize| runs.as_array().unwrap().iter().filter(|r| r.get("link").is_some()).nth(i).map(|r| r["link"].clone()).unwrap();
    assert_eq!(link(0), json!({ "kind": "url", "url": "mailto:a@b.co?subject=Hi%20there", "tip": "Write to us" }));
    assert_eq!(link(1), json!("https://example.com/"));
    assert_eq!(link(2), json!({ "kind": "file", "path": "C:\\Docs\\Plan Deck.spch" }));
    let box_ = els.as_array().unwrap().iter().find(|e| e["link"]["kind"] == "customShow").expect("custom show link");
    let shows = d["customShows"].as_array().unwrap();
    assert_eq!(box_["link"]["show"], shows[0]["id"]);
    assert_eq!(box_["link"]["returnAfter"], true);
    assert_eq!(box_["link"]["tip"], "Jump to the short show");
    assert_eq!(d["theme"]["colors"]["folLink"], "#954f72");
}

#[test]
fn extras_diagram_levels_make_the_data_model_tree() {
    let pptx = export_document(&deck(), "pptx", None, b"").unwrap();
    let z = myspeech_core::zip::read(&pptx).unwrap();
    let data = String::from_utf8(z.get("ppt/diagrams/data1.xml").unwrap().to_vec()).unwrap();
    // Dev (level 2) hangs under CTO, CFO under CEO
    let id_of = |text: &str| {
        let i = data.find(&format!("<a:t>{text}</a:t>")).unwrap();
        let j = data[..i].rfind("<dgm:pt modelId=\"").unwrap() + 17;
        data[j..j + data[j..].find('"').unwrap()].to_string()
    };
    let parent_of = |id: &str| {
        let i = data.find(&format!("destId=\"{id}\"")).unwrap();
        let j = data[..i].rfind("srcId=\"").unwrap() + 7;
        data[j..j + data[j..].find('"').unwrap()].to_string()
    };
    assert_eq!(parent_of(&id_of("Dev")), id_of("CTO"));
    assert_eq!(parent_of(&id_of("CFO")), id_of("CEO"));
    assert_eq!(parent_of(&id_of("CTO")), id_of("CEO"));
    let (d, _) = doc_of(&open_document(&strip(&pptx), None).unwrap());
    let g = find(&d["slides"][0]["elements"], "group");
    assert_eq!(g["diagram"]["items"], json!(["CEO", "CTO", "Dev", "CFO"]));
    assert_eq!(g["diagram"]["levels"], json!([0, 1, 2, 1]));
}
