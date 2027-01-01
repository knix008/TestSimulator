//! Sounds, films and models on the pages; two documents compared by how they look; looks of stamps in
//! note files; structure made step by step.
mod common;
use common::*;
use serde_json::json;

fn one_page(annots: &str, rest: &[Vec<u8>]) -> Vec<u8> {
    let mut v = vec![
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
        format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Annots [{annots}] >>").into_bytes(),
    ];
    v.extend_from_slice(rest);
    assemble(&v, "")
}

#[test]
fn sounds_films_and_models() {
    let mp4 = [&[0u8, 0, 0, 24][..], b"ftypisom0000"].concat();
    let f = one_page(
        "<< /Type /Annot /Subtype /Sound /Rect [10 350 30 370] /Sound 4 0 R >> \
         << /Type /Annot /Subtype /Screen /Rect [100 200 300 300] /A << /S /Rendition /R << /S /MR /C << /S /MCD /CT (video/mp4) /D << /Type /Filespec /F (clip.mp4) /EF << /F 5 0 R >> >> >> >> >> >> \
         << /Type /Annot /Subtype /Movie /Rect [10 10 50 50] /Movie << /F (C:\\\\films\\\\old.avi) >> >> \
         << /Type /Annot /Subtype /3D /Rect [200 10 300 100] /3DD 6 0 R >> \
         << /Type /Annot /Subtype /RichMedia /Rect [60 10 90 40] /RichMediaContent << /Assets << /Names [(player.swf) << /F (player.swf) /EF << /F 5 0 R >> >> (song.mp3) << /F (song.mp3) /EF << /F 5 0 R >> >>] >> >> >>",
        &[stream("/Type /Sound /R 8000 /C 1 /B 16 /E /Signed", &[0x01, 0x02, 0xff, 0xfe]), stream("", &mp4), stream("/Type /3D /Subtype /U3D", b"U3D\0model")],
    );
    let (id, _) = open(&f);
    let l = call("pdf.media", json!({ "id": id }));
    let got: Vec<(&str, &str, &str)> = l.as_array().unwrap().iter().map(|x| (x["kind"].as_str().unwrap(), x["name"].as_str().unwrap(), x["mime"].as_str().unwrap())).collect();
    assert_eq!(got, [("sound", "sound-1.wav", "audio/wav"), ("film", "clip.mp4", "video/mp4"), ("film", "old.avi", "video/x-msvideo"), ("model", "model-4.u3d", "model/u3d"), ("sound", "song.mp3", "audio/mpeg")]);
    assert_eq!(l[1]["rect"], json!([100.0, 100.0, 200.0, 100.0]));
    assert!(l[2]["outside"].as_str().unwrap().ends_with("old.avi"));
    let file = |i: usize| call("pdf.mediaFile", json!({ "id": id, "index": i }));
    let w = unb64(&file(0)["data"]);
    assert_eq!((&w[..4], &w[24..28], &w[44..]), (&b"RIFF"[..], &8000u32.to_le_bytes()[..], &[0x02, 0x01, 0xfe, 0xff][..]));
    assert_eq!(unb64(&file(1)["data"]), mp4);
    assert!(pdfcore::call("pdf.mediaFile", &json!({ "id": id, "index": 2 })).is_err(), "a file outside is not read");
    assert!(unb64(&file(3)["data"]).starts_with(b"U3D"));
}

/// Damaged or circular descriptions end quietly.
#[test]
fn broken_media() {
    let f = one_page(
        "<< /Type /Annot /Subtype /Screen /Rect [0 0 9 9] /A 4 0 R >> << /Type /Annot /Subtype /RichMedia /Rect [0 0 9 9] /RichMediaContent << /Assets 5 0 R >> >> << /Type /Annot /Subtype /3D /3DD 4 0 R >> << /Type /Annot /Subtype /Sound /Rect [0 0 9 9] /Sound 5 0 R >>",
        &[b"<< /S /Rendition /R 6 0 R /Next 4 0 R >>".to_vec(), b"<< /Kids [5 0 R] /Names [(a)] >>".to_vec(), b"<< /S /SR /R [6 0 R] >>".to_vec()],
    );
    let (id, _) = open(&f);
    assert_eq!(call("pdf.media", json!({ "id": id })), json!([]));
}

#[test]
fn two_files_by_their_look() {
    let page = |c: &str, w: i32| assemble(&[b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(), b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(), format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {w} 400] /Contents 4 0 R >>").into_bytes(), stream("", c.as_bytes())], "");
    let a = open(&page("0 0 1 rg 50 300 60 40 re f 200 100 40 40 re f", 400)).0;
    let look = |b: u32| call("pdf.compareLook", json!({ "id": a, "other": b, "page": 0 }));
    assert_eq!(look(open(&page("0 0 1 rg 50 300 60 40 re f 200 100 40 40 re f", 400)).0), json!({ "rects": [], "share": 0.0 }));
    // Moved by a third of a point only: the same to the eye.
    assert_eq!(look(open(&page("0 0 1 rg 50.3 300 60 40 re f 200 100 40 40 re f", 400)).0)["rects"], json!([]));
    let d = look(open(&page("0 0 1 rg 50 300 60 40 re f 0.8 0 0 rg 200 100 40 40 re f", 400)).0);
    assert_eq!(d["rects"].as_array().unwrap().len(), 1, "{d}");
    let r = rect(&d["rects"][0]);
    assert!((r[0] - 200.0).abs() < 7.0 && (r[1] - 260.0).abs() < 7.0 && (r[2] - 40.0).abs() < 12.0, "{r:?}");
    let s = look(open(&page("0 0 1 rg 50 300 60 40 re f 200 100 40 40 re f 490 10 5 300 re f", 500)).0);
    assert!(s["sizes"].is_array() && !s["rects"].as_array().unwrap().is_empty(), "{s}");
    assert!(pdfcore::call("pdf.compareLook", &json!({ "id": a, "other": a, "page": 3 })).is_err());
}

/// A picture stamp keeps its picture on the way through a note file.
#[test]
fn stamps_keep_their_look() {
    let blank = one_page("", &[]);
    let (id, _) = open(&blank);
    let png = picture();
    edit(id, json!([{ "op": "addAnnot", "annot": { "type": "image", "page": 0, "rect": [100, 100, 80, 40], "image": png } }]));
    let x = unb64(&call("pdf.dataExport", json!({ "id": id, "what": "notes", "format": "xfdf" })));
    assert!(String::from_utf8_lossy(&x).contains("<appearance>"));
    let shot = |id: u32| decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0, "annots": false })));
    let mine = shot(id);
    let (other, _) = open(&blank);
    edit(other, json!([{ "op": "importData", "data": b64(&x) }]));
    let theirs = shot(other);
    let ink = |i: &Img| i.count([100.0, 100.0, 180.0, 140.0], |p| p[0] < 200 || p[1] < 200 || p[2] < 200);
    assert!(ink(&mine) > 2000 && ink(&mine) == ink(&theirs), "{} {}", ink(&mine), ink(&theirs));
    // The picture itself in the file, as some programs write it.
    let x = format!("<xfdf><annots><stamp page=\"0\" rect=\"100,260,180,300\" name=\"s1\"><imagedata>data:image/png;base64,{png}</imagedata></stamp></annots></xfdf>");
    let (third, _) = open(&blank);
    edit(third, json!([{ "op": "importData", "data": b64(x.as_bytes()) }]));
    assert!(ink(&shot(third)) > 2000);
    // Nonsense instead of a look: the note comes with a plain one.
    let x = "<xfdf><annots><stamp page=\"0\" rect=\"100,260,180,300\" name=\"s1\"><appearance>PERJQ1Q+PEE=</appearance><contents>Seen</contents></stamp></annots></xfdf>";
    edit(open(&blank).0, json!([{ "op": "importData", "data": b64(x.as_bytes()) }]));
}

/// A red and a blue point.
fn picture() -> String {
    let mut out = Vec::new();
    let mut e = png::Encoder::new(&mut out, 2, 1);
    e.set_color(png::ColorType::Rgb);
    e.write_header().unwrap().write_image_data(&[255, 0, 0, 0, 0, 255]).unwrap();
    b64(&out)
}

#[test]
fn structure_step_by_step() {
    let f = sample(5, false);
    let (id, _) = open(&f);
    let job = call("pdf.tagStart", json!({ "id": id }));
    assert_eq!(job["total"], 10);
    let mut seen = Vec::new();
    loop {
        let s = call("pdf.tagStep", json!({ "job": job["job"], "count": 2 }));
        seen.push(s["done"].as_u64().unwrap());
        if s["ready"] == true {
            break;
        }
        assert!(seen.len() < 20);
    }
    assert!(seen.windows(2).all(|w| w[1] > w[0]) && seen.last() == Some(&10), "{seen:?}");
    assert!(call("pdf.tags", json!({ "id": id }))["tags"].is_null(), "nothing changes before the edit");
    edit(id, json!([{ "op": "fixAccess", "job": job["job"], "lang": "en-US", "title": "T" }]));
    let (whole, _) = open(&f);
    edit(whole, json!([{ "op": "fixAccess", "lang": "en-US", "title": "T" }]));
    let tags = |id: u32| call("pdf.tags", json!({ "id": id }));
    assert!(!tags(id)["tags"].is_null());
    assert_eq!(tags(id), tags(whole));
    // A job of a document that was changed meanwhile, or one that was dropped, is refused.
    let j = call("pdf.tagStart", json!({ "id": id }))["job"].clone();
    while call("pdf.tagStep", json!({ "job": j, "count": 9 }))["ready"] != true {}
    edit(id, json!([{ "op": "rotate", "pages": [0], "angle": 90 }]));
    assert!(pdfcore::call("pdf.edit", &json!({ "id": id, "ops": [{ "op": "autoTag", "job": j }] })).is_err());
    let j = call("pdf.tagStart", json!({ "id": id }))["job"].clone();
    call("pdf.tagDrop", json!({ "job": j }));
    assert!(pdfcore::call("pdf.tagStep", &json!({ "job": j })).is_err());
    // The check, with its slow part asked for page by page.
    let scans = call("pdf.accessScan", json!({ "id": id, "pages": [0, 1, 2, 3, 4] }));
    assert_eq!(call("pdf.accessCheck", json!({ "id": id, "scans": scans })), call("pdf.accessCheck", json!({ "id": id })));
}
