//! package limits: Keynote transitions → the closest PowerPoint transition (and PowerPoint's own
//! transition XML → the app's transitions), SmartArt assistants as `asst` points with the
//! Organization Chart layout, and embedded presentations (Paste Options › Embed) as PowerPoint's
//! embedded `PowerPoint.Show.12` package objects — this app's own files (stash) and what PowerPoint
//! sees (stash removed).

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
fn tr(effect: &str, dir: &str) -> Value {
    json!({ "effect": effect, "duration": 1.0, "direction": dir, "advance": { "onClick": true, "after": null } })
}
fn slide(id: &str, t: Value, els: Value) -> Value {
    json!({ "id": id, "layout": "blank", "background": null, "hidden": false, "hideMaster": false, "notes": "", "animations": [], "comments": [], "transition": t, "elements": els })
}
fn shape(id: &str, text: &str, item: u32) -> Value {
    base(id, "shape", json!({ "w": 150, "h": 80, "shape": "roundRect", "adj": null, "saItem": item, "fill": { "type": "solid", "color": "theme:accent1" }, "line": { "color": "#ffffff", "width": 1, "dash": "solid", "head": "none", "tail": "none" },
        "text": { "paragraphs": [{ "align": "center", "level": 0, "bullet": null, "lineHeight": 1.15, "spaceBefore": 0, "spaceAfter": 0, "runs": [{ "text": text, "size": 18 }] }], "vAlign": "middle", "inset": { "l": 8, "t": 4, "r": 8, "b": 4 }, "autofit": "shrink", "wrap": true, "columns": 1 } }))
}
fn deck(slides: Value, media: Vec<MediaEntry>, meta: Value) -> Vec<u8> {
    let doc = json!({
        "format": "myspeech", "version": 1, "id": "d1", "title": "limits", "author": "", "size": { "w": 1280, "h": 720, "preset": "16:9" },
        "theme": { "id": "t", "name": "t", "colors": { "bg": "#ffffff", "text": "#000000", "title": "#000000", "accent1": "#4472c4", "accent2": "#ed7d31", "accent3": "#a5a5a5", "accent4": "#ffc000", "accent5": "#5b9bd5", "accent6": "#70ad47", "link": "#0563c1" }, "fonts": { "heading": "Arial", "body": "Arial" }, "background": { "type": "solid", "color": "#ffffff" } },
        "master": { "background": null, "elements": [] }, "sections": [], "slides": slides, "media": meta,
        "settings": { "loop": false, "kiosk": false, "showNotesFont": 18, "usePresenter": true }
    });
    bundle::encode(&Bundle { json: serde_json::to_string(&doc).unwrap(), media })
}
/// The PPTX without this app's fidelity stash (what another reader understands natively).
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
fn doc_of(bytes: &[u8]) -> Value {
    serde_json::from_str(&bundle::decode(bytes).unwrap().json).unwrap()
}
fn part(pptx: &[u8], name: &str) -> String {
    let z = myspeech_core::zip::read(pptx).unwrap();
    String::from_utf8(z.get(name).unwrap_or_else(|| panic!("no {name}")).to_vec()).unwrap()
}

#[test]
fn limits_showcase_transitions_become_the_closest_powerpoint_transition_and_stay_exact_here() {
    let cases = [("anagram", "left", "<p159:morph option=\"byChar\"/>"), ("iris", "out", "<p:circle/>"), ("pivot", "downLeft", "<p:wedge/>"), ("objectCube", "left", "isContent=\"1\""), ("pageFlip", "right", "prst=\"pageCurlSingle\" invX=\"1\""), ("droplet", "left", "<p14:ripple/>"), ("reflection", "right", "<p14:gallery dir=\"r\"/>"), ("doorway", "left", "<p14:doors dir=\"vert\"/>"), ("fall", "left", "prst=\"fallOver\""), ("clothesline", "right", "<p14:conveyor dir=\"r\"/>")];
    let slides: Vec<Value> = cases.iter().enumerate().map(|(i, (e, d, _))| slide(&format!("s{i}"), tr(e, d), json!([]))).collect();
    let pptx = export_document(&deck(json!(slides), vec![], json!({})), "pptx", None, b"").unwrap();
    for (i, (e, _, want)) in cases.iter().enumerate() {
        let s = part(&pptx, &format!("ppt/slides/slide{}.xml", i + 1));
        let choice = &s[s.find("<mc:Choice").unwrap()..s.find("</mc:Choice>").unwrap()];
        assert!(choice.contains(want), "{e}: {choice}");
        assert!(!choice.contains("<p:fade/></p:transition></mc:Choice>"), "{e} is not a plain fade");
    }
    // this app reads the exact Keynote transition back (stash)
    let d = doc_of(&open_document(&pptx, None).unwrap());
    for (i, (e, _, _)) in cases.iter().enumerate() {
        assert_eq!(d["slides"][i]["transition"]["effect"], *e);
    }
}

#[test]
fn limits_powerpoint_transitions_read_as_the_apps_own() {
    let cases = [("rotate", "up"), ("box", "right"), ("orbit", "down"), ("ferrisWheel", "right"), ("flyThrough", "outBounce"), ("zoom", "zoomRotate"), ("cut", "throughBlack"), ("randomBars", "vertical"), ("comb", "vertical"), ("clock", "counterclockwise"), ("vortex", "up"), ("switch", "right"), ("shape", "diamond"), ("wipe", "downRight"), ("pageCurl", "singleRight")];
    let slides: Vec<Value> = cases.iter().enumerate().map(|(i, (e, d))| slide(&format!("s{i}"), tr(e, d), json!([]))).collect();
    let pptx = export_document(&deck(json!(slides), vec![], json!({})), "pptx", None, b"").unwrap();
    let d = doc_of(&open_document(&strip(&pptx), None).unwrap());
    for (i, (e, o)) in cases.iter().enumerate() {
        assert_eq!((d["slides"][i]["transition"]["effect"].as_str().unwrap(), d["slides"][i]["transition"]["direction"].as_str().unwrap()), (*e, *o), "slide {i}");
    }
}

#[test]
fn limits_diagram_assistant_is_an_asst_point_of_an_organization_chart() {
    let sa = base("sa", "group", json!({ "x": 100, "y": 100, "w": 700, "h": 400, "name": "Diagram hierarchy",
        "diagram": { "kind": "hierarchy", "variant": "orgChart", "items": ["Root", "Helper", "A", "B"], "levels": [0, 1, 1, 1], "assist": [1], "layout": "urn:microsoft.com/office/officeart/2005/8/layout/hierarchy1" },
        "children": [shape("n0", "Root", 0), shape("n1", "Helper", 1), shape("n2", "A", 2), shape("n3", "B", 3)] }));
    let pptx = export_document(&deck(json!([slide("s1", tr("none", "left"), json!([sa]))]), vec![], json!({})), "pptx", None, b"").unwrap();
    let data = part(&pptx, "ppt/diagrams/data1.xml");
    assert_eq!(data.matches("type=\"asst\"").count(), 1, "{data}");
    assert!(data.contains("layout/orgChart1"), "Organization Chart layout id");
    let layout = part(&pptx, "ppt/diagrams/layout1.xml");
    assert!(layout.contains("ptType=\"asst\"") && layout.contains("ptType=\"nonAsst\""), "the layout has an assistant branch");
    assert!(layout.contains("uniqueId=\"urn:microsoft.com/office/officeart/2005/8/layout/orgChart1\""));
    // PowerPoint's view (no stash): the assistant index comes back from the data model
    let d = doc_of(&open_document(&strip(&pptx), None).unwrap());
    let g = d["slides"][0]["elements"].as_array().unwrap().iter().find(|e| e["type"] == "group").unwrap();
    assert_eq!(g["diagram"]["kind"], "hierarchy");
    assert_eq!(g["diagram"]["assist"], json!([1]));
    assert_eq!(g["diagram"]["items"], json!(["Root", "Helper", "A", "B"]));
    // a hierarchy without assistants keeps the plain hierarchy layout
    let mut plain = sa_without_assist();
    plain["id"] = json!("sb");
    let pptx2 = export_document(&deck(json!([slide("s1", tr("none", "left"), json!([plain]))]), vec![], json!({})), "pptx", None, b"").unwrap();
    assert!(part(&pptx2, "ppt/diagrams/data1.xml").contains("layout/hierarchy1") && !part(&pptx2, "ppt/diagrams/data1.xml").contains("type=\"asst\""));
}
fn sa_without_assist() -> Value {
    base("sa", "group", json!({ "x": 100, "y": 100, "w": 700, "h": 400, "name": "Diagram hierarchy",
        "diagram": { "kind": "hierarchy", "variant": "orgChart", "items": ["Root", "A"], "levels": [0, 1], "layout": "urn:microsoft.com/office/officeart/2005/8/layout/hierarchy1" },
        "children": [shape("n0", "Root", 0), shape("n2", "A", 1)] }))
}

#[test]
fn limits_embedded_presentation_is_a_powerpoint_show_package_object() {
    // the embedded .pptx: any PPTX made by the core
    let inner = export_document(&deck(json!([slide("s1", tr("none", "left"), json!([]))]), vec![], json!({})), "pptx", None, b"").unwrap();
    let el = base("emb", "attachment", json!({ "media": "mE", "preview": "mP", "fileName": "Embedded.pptx", "fileSize": inner.len(), "fileMime": "application/vnd.openxmlformats-officedocument.presentationml.presentation", "display": "preview", "embedKind": "presentation", "linkPath": null }));
    let media = vec![MediaEntry { id: "mE".into(), mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation".into(), data: inner.clone() }, MediaEntry { id: "mP".into(), mime: "image/png".into(), data: png() }];
    let meta = json!({ "mE": { "mime": "application/vnd.openxmlformats-officedocument.presentationml.presentation", "name": "Embedded.pptx" }, "mP": { "mime": "image/png", "name": "p.png" } });
    let pptx = export_document(&deck(json!([slide("s1", tr("none", "left"), json!([el]))]), media, meta), "pptx", None, b"").unwrap();
    let s = part(&pptx, "ppt/slides/slide1.xml");
    assert!(s.contains("progId=\"PowerPoint.Show.12\"") && !s.contains("showAsIcon"), "{s}");
    let rels = part(&pptx, "ppt/slides/_rels/slide1.xml.rels");
    assert!(rels.contains("relationships/package\" Target=\"../embeddings/Microsoft_PowerPoint_Presentation1.pptx\""), "{rels}");
    let ct = part(&pptx, "[Content_Types].xml");
    assert!(ct.contains("/ppt/embeddings/Microsoft_PowerPoint_Presentation1.pptx\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.presentation\""), "{ct}");
    let z = myspeech_core::zip::read(&pptx).unwrap();
    assert_eq!(z.get("ppt/embeddings/Microsoft_PowerPoint_Presentation1.pptx").unwrap(), &inner[..], "the package part is the .pptx itself");
    // PowerPoint's view: an embedded presentation again
    let b = bundle::decode(&open_document(&strip(&pptx), None).unwrap()).unwrap();
    let d: Value = serde_json::from_str(&b.json).unwrap();
    let a = d["slides"][0]["elements"].as_array().unwrap().iter().find(|e| e["type"] == "attachment").unwrap();
    assert_eq!(a["embedKind"], "presentation");
    assert_eq!(b.media(a["media"].as_str().unwrap()).unwrap().data, inner);
}

// ───────────────────────── PowerPoint 97-2003 (.ppt): transitions and animations

fn anim(id: &str, target: &str, kind: &str, effect: &str, start: &str, delay: f64, dur: f64, extra: Value) -> Value {
    let mut a = json!({ "id": id, "target": target, "kind": kind, "effect": effect, "start": start, "delay": delay, "duration": dur, "repeat": 1, "byParagraph": false });
    if let (Some(o), Value::Object(e)) = (a.as_object_mut(), extra) {
        o.extend(e);
    }
    a
}
fn summary(d: &Value) -> Vec<String> {
    let mut out = Vec::new();
    for s in d["slides"].as_array().unwrap() {
        // an element by its name, else by its place on the slide (the .ppt writer keeps no names)
        let names: std::collections::HashMap<String, String> = s["elements"].as_array().unwrap().iter().enumerate().map(|(i, e)| (e["id"].as_str().unwrap_or("").to_string(), e["name"].as_str().filter(|n| !n.is_empty()).map(|n| n.to_string()).unwrap_or_else(|| ["A", "B", "T"].get(i).copied().unwrap_or("?").to_string()))).collect();
        let t = &s["transition"];
        out.push(format!("T {} {} after={}", t["effect"], t["direction"], t["advance"]["after"]));
        for a in s["animations"].as_array().unwrap() {
            let n = |k: &Value| names.get(k.as_str().unwrap_or("")).cloned().unwrap_or_default();
            out.push(format!("A {} {} {} delay={} dur={} on={} trig={}", a["kind"], a["effect"], a["start"], a["delay"], a["duration"], n(&a["target"]), n(&a["trigger"]["element"])));
        }
    }
    out
}

#[test]
fn limits_ppt_writes_and_reads_transitions_and_animations() {
    let sh = |id: &str| base(id, "shape", json!({ "shape": "rect", "adj": null, "fill": { "type": "solid", "color": "#4472c4" }, "line": null, "text": null }));
    let els = json!([sh("A"), sh("B"), sh("T")]);
    let anims = json!([
        anim("1", "A", "entrance", "fade", "click", 0.0, 0.5, json!({})),
        anim("2", "B", "entrance", "fly", "with", 0.5, 1.5, json!({ "direction": "left" })),
        anim("3", "A", "exit", "fade", "click", 0.0, 0.5, json!({})),
        anim("4", "B", "emphasis", "spin", "after", 0.0, 2.0, json!({})),
        anim("5", "B", "entrance", "wipe", "click", 0.0, 1.0, json!({ "direction": "down", "trigger": { "kind": "click", "element": "T" } })),
    ]);
    let mut s1 = slide("s1", tr("fade", "smoothly"), els);
    s1["animations"] = anims;
    let doc = deck(json!([s1, slide("s2", json!({ "effect": "push", "duration": 1.0, "direction": "down", "advance": { "onClick": true, "after": 4 } }), json!([])), slide("s3", tr("split", "verticalIn"), json!([]))]), vec![], json!({}));
    let ppt = export_document(&doc, "ppt", None, b"").unwrap();
    let back = doc_of(&open_document(&ppt, None).unwrap());
    let sum = summary(&back);
    let want = [
        "T \"fade\" \"smoothly\" after=null",
        "A \"entrance\" \"fade\" \"click\" delay=0.0 dur=0.5 on=A trig=",
        "A \"entrance\" \"fly\" \"with\" delay=0.5 dur=1.5 on=B trig=",
        "A \"exit\" \"fade\" \"click\" delay=0.0 dur=0.5 on=A trig=",
        "A \"emphasis\" \"spin\" \"after\" delay=0.0 dur=2.0 on=B trig=",
        "A \"entrance\" \"wipe\" \"click\" delay=0.0 dur=1.0 on=B trig=T",
        "T \"push\" \"down\" after=4.0",
        "T \"split\" \"verticalIn\" after=null",
    ];
    assert_eq!(sum, want, "{sum:#?}");
}

#[test]
fn limits_ppt_from_other_program_reads_like_its_pptx() {
    // tests/fixtures/ppt-anim-ref.ppt: a deck built and saved by another presentation program (entrance / emphasis /
    // exit effects, a trigger, transitions); the animations read exactly as from its .pptx twin
    let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/ppt-anim-ref.ppt");
    let Ok(data) = std::fs::read(&p) else { return };
    let d = doc_of(&open_document(&data, None).unwrap());
    let sum = summary(&d);
    assert!(sum.contains(&"A \"entrance\" \"fly\" \"with\" delay=0.5 dur=1.5 on=B trig=".to_string()), "{sum:#?}");
    assert!(sum.contains(&"A \"exit\" \"fade\" \"click\" delay=0.0 dur=0.5 on=A trig=".to_string()), "{sum:#?}");
    assert!(sum.iter().any(|x| x.starts_with("A \"emphasis\"") && x.contains("on=B")), "{sum:#?}");
    assert!(sum.iter().any(|x| x.ends_with("trig=Trig")), "trigger: {sum:#?}");
    assert_eq!(sum.iter().filter(|x| x.starts_with("A ")).count(), 6);
    assert!(sum.contains(&"T \"push\" \"down\" after=4.0".to_string()), "{sum:#?}");
    assert!(sum.contains(&"T \"fadeBlack\" \"left\" after=null".to_string()), "{sum:#?}");
}
