//! package dnd: attached files → OLE Package objects (and back), converted pictures exported as their
//! EMF / WMF / TIFF original, "Link to file" media as external links. Also checks the native mapping
//! with the fidelity stash removed (what PowerPoint itself sees).

use myspeech_core::bundle::{self, Bundle, MediaEntry};
use myspeech_core::{export_document, open_document};
use serde_json::{json, Value};

fn base(id: &str, ty: &str, extra: Value) -> Value {
    let mut v = json!({ "id": id, "type": ty, "name": id, "x": 100, "y": 80, "w": 240, "h": 200, "rot": 0, "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false });
    if let (Some(o), Value::Object(e)) = (v.as_object_mut(), extra) {
        o.extend(e);
    }
    v
}
fn png() -> Vec<u8> {
    // 1 × 1 PNG
    vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1F, 0x15, 0xC4, 0x89, 0, 0, 0, 13, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0xF8, 0xCF, 0xC0, 0xF0, 0x1F, 0, 5, 0, 1, 0xFF, 0x89, 0x99, 0x3D, 0x1D, 0, 0, 0, 0, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82]
}
fn emf() -> Vec<u8> {
    let mut v = vec![0u8; 108];
    v[0] = 1;
    v[4] = 108;
    v[40..44].copy_from_slice(b" EMF");
    v
}

fn deck() -> (Vec<u8>, Vec<u8>) {
    let pdf: Vec<u8> = b"%PDF-1.4\n% attached\n".iter().copied().chain((0..3000u32).map(|i| (i % 200) as u8)).collect();
    let mp4 = vec![0, 0, 0, 24, b'f', b't', b'y', b'p', b'i', b's', b'o', b'm', 0, 0, 2, 0, b'i', b's', b'o', b'm', b'm', b'p', b'4', b'1'];
    let doc = json!({
        "format": "myspeech", "version": 1, "id": "d1", "title": "dnd", "author": "", "size": { "w": 1280, "h": 720, "preset": "16:9" },
        "theme": { "id": "t", "name": "t", "colors": { "bg": "#ffffff", "text": "#000000", "title": "#000000", "accent1": "#4472c4", "accent2": "#ed7d31", "accent3": "#a5a5a5", "accent4": "#ffc000", "accent5": "#5b9bd5", "accent6": "#70ad47", "link": "#0563c1" }, "fonts": { "heading": "Arial", "body": "Arial" }, "background": { "type": "solid", "color": "#ffffff" } },
        "master": { "background": null, "elements": [] }, "sections": [],
        "slides": [{ "id": "s1", "layout": "blank", "background": null, "hidden": false, "hideMaster": false, "notes": "", "animations": [], "comments": [],
            "transition": { "effect": "none", "duration": 0.7, "direction": "left", "advance": { "onClick": true, "after": null } },
            "elements": [
                base("att", "attachment", json!({ "media": "mF", "preview": "mP", "fileName": "보고서.pdf", "fileSize": pdf.len(), "fileMime": "application/pdf", "display": "preview", "linkPath": null })),
                base("pic", "image", json!({ "media": "mD", "original": "mE", "crop": { "l": 0, "t": 0, "r": 0, "b": 0 }, "filters": {} })),
                base("vid", "media", json!({ "media": "mV", "kind": "video", "linkPath": "C:\\Clips\\my clip.mp4" })),
            ] }],
        "media": { "mF": { "mime": "application/pdf", "name": "보고서.pdf" }, "mP": { "mime": "image/png", "name": "p.png" }, "mD": { "mime": "image/png", "name": "d.png" }, "mE": { "mime": "image/x-emf", "name": "e.emf" }, "mV": { "mime": "video/mp4", "name": "v.mp4" } },
        "settings": { "loop": false, "kiosk": false, "showNotesFont": 18, "usePresenter": true }
    });
    let b = bundle::encode(&Bundle {
        json: serde_json::to_string(&doc).unwrap(),
        media: vec![
            MediaEntry { id: "mF".into(), mime: "application/pdf".into(), data: pdf.clone() },
            MediaEntry { id: "mP".into(), mime: "image/png".into(), data: png() },
            MediaEntry { id: "mD".into(), mime: "image/png".into(), data: png() },
            MediaEntry { id: "mE".into(), mime: "image/x-emf".into(), data: emf() },
            MediaEntry { id: "mV".into(), mime: "video/mp4".into(), data: mp4 },
        ],
    });
    (b, pdf)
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

fn els(bundle: &[u8]) -> (Value, Bundle) {
    let b = bundle::decode(bundle).unwrap();
    let doc: Value = serde_json::from_str(&b.json).unwrap();
    (doc["slides"][0]["elements"].clone(), b)
}

#[test]
fn dnd_attachment_exports_as_ole_package_and_comes_back() {
    let (b, pdf) = deck();
    let pptx = export_document(&b, "pptx", None, b"").unwrap();
    let d = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("test-out");
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(d.join("dnd-ole.pptx"), &pptx).unwrap();
    let z = myspeech_core::zip::read(&pptx).unwrap();
    let s1 = String::from_utf8(z.get("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
    assert!(s1.contains("uri=\"http://schemas.openxmlformats.org/presentationml/2006/ole\"") && s1.contains("progId=\"Package\"") && s1.contains("showAsIcon=\"1\""), "{s1}");
    let rels = String::from_utf8(z.get("ppt/slides/_rels/slide1.xml.rels").unwrap().to_vec()).unwrap();
    assert!(rels.contains("relationships/oleObject\" Target=\"../embeddings/oleObject1.bin\""), "{rels}");
    assert!(rels.contains("Target=\"file:///C:/Clips/my%20clip.mp4\" TargetMode=\"External\""), "linked video: {rels}");
    let ct = String::from_utf8(z.get("[Content_Types].xml").unwrap().to_vec()).unwrap();
    assert!(ct.contains("/ppt/embeddings/oleObject1.bin\" ContentType=\"application/vnd.openxmlformats-officedocument.oleObject\""));
    let bin = z.get("ppt/embeddings/oleObject1.bin").unwrap();
    let (name, data) = myspeech_core::ole::package_payload(bin).unwrap();
    assert_eq!(name, "보고서.pdf");
    assert_eq!(data, pdf);
    // the converted picture goes out as its EMF original
    assert!(z.entries.iter().any(|(n, d)| n.ends_with(".emf") && d.starts_with(&[1, 0, 0, 0])), "EMF original written");
    // this app's own file: exactly back (ids, preview, file bytes)
    let (e, bb) = els(&open_document(&pptx, None).unwrap());
    let a = e.as_array().unwrap().iter().find(|x| x["id"] == "att").unwrap();
    assert_eq!(a["type"], "attachment");
    assert_eq!(bb.media(a["media"].as_str().unwrap()).unwrap().data, pdf);
    assert!(bb.media(a["preview"].as_str().unwrap()).is_some());
    // PowerPoint's view (no stash): an attachment from the OLE object itself
    let (e, bb) = els(&open_document(&strip(&pptx), None).unwrap());
    let a = e.as_array().unwrap().iter().find(|x| x["type"] == "attachment").expect("attachment read natively");
    assert_eq!(a["fileName"], "보고서.pdf");
    assert_eq!(bb.media(a["media"].as_str().unwrap()).unwrap().data, pdf);
    assert!(a["preview"].is_string());
    let pic = e.as_array().unwrap().iter().find(|x| x["type"] == "image").unwrap();
    assert_eq!(bb.media(pic["media"].as_str().unwrap()).unwrap().mime, "image/x-emf");
}
