//! Around the pages: bookmarks, labels, attachments, layers, artifacts, sheets, sanitising, undo, fields of merged files.
mod common;
use common::*;
use serde_json::{json, Value};

fn doc(id: u32) -> Value {
    call("pdf.info", json!({ "id": id }))
}
fn texts(id: u32) -> Vec<String> {
    call("pdf.toText", json!({ "id": id })).as_array().unwrap().iter().map(|t| t.as_str().unwrap().to_string()).collect()
}
fn reopened(id: u32) -> (u32, Value) {
    open(&unb64(&call("pdf.save", json!({ "id": id }))))
}

#[test]
fn bookmarks_are_written_and_read_back() {
    let (id, d) = open(&sample(3, false));
    assert_eq!(d["outline"].as_array().unwrap().len(), 3);
    let first = d["outline"][0].clone();
    edit(id, json!([{ "op": "setOutline", "items": [
        first,
        { "title": "나누기", "page": 1, "y": 200.0, "bold": true, "color": "#ff0000", "open": false, "children": [{ "title": "Inner", "page": 2, "italic": true, "children": [] }] },
        { "title": "Web", "uri": "https://example.org/", "children": [] }
    ] }]));
    let (_, d) = reopened(id);
    let o = &d["outline"];
    assert_eq!((&o[0]["title"], &o[0]["page"]), (&json!("Chapter 1"), &json!(0)));
    assert_eq!((&o[1]["title"], &o[1]["page"], &o[1]["y"], &o[1]["bold"], &o[1]["open"]), (&json!("나누기"), &json!(1), &json!(200.0), &json!(true), &json!(false)));
    assert_eq!((&o[1]["children"][0]["title"], &o[1]["children"][0]["italic"]), (&json!("Inner"), &json!(true)));
    assert_eq!(o[2]["uri"], "https://example.org/");
    edit(id, json!([{ "op": "setOutline", "items": [] }]));
    assert_eq!(reopened(id).1["outline"], json!([]));
}

#[test]
fn page_labels_stay_with_their_pages() {
    let (id, d) = open(&sample(5, false));
    assert_eq!(d["labels"], json!([]));
    let d = edit(id, json!([{ "op": "setLabels", "ranges": [{ "page": 0, "style": "r" }, { "page": 2, "style": "D", "prefix": "A-", "start": 5 }] }]));
    assert_eq!(d["labels"], json!(["i", "ii", "A-5", "A-6", "A-7"]));
    let d = edit(id, json!([{ "op": "delete", "pages": [0] }]));
    assert_eq!(d["labels"], json!(["ii", "A-5", "A-6", "A-7"]));
    let d = edit(id, json!([{ "op": "reorder", "order": [3, 0, 1, 2] }]));
    assert_eq!(d["labels"], json!(["A-7", "ii", "A-5", "A-6"]));
    assert_eq!(reopened(id).1["labels"], json!(["A-7", "ii", "A-5", "A-6"]));
}

#[test]
fn files_inside_the_document() {
    let (id, _) = open(&sample(1, false));
    let data = "이름,값\r\n가,1".as_bytes();
    edit(id, json!([
        { "op": "attachFile", "name": "표.csv", "data": b64(data), "description": "figures", "modified": "2026-12-18T09:30:00+09:00" },
        { "op": "attachFile", "name": "note.txt", "data": b64(b"pinned"), "annot": { "page": 0, "rect": [100, 100, 20, 20], "author": "Me" } }
    ]));
    let (id, d) = reopened(id);
    assert_eq!(d["attachments"], 2);
    let l = call("pdf.attachments", json!({ "id": id }));
    assert_eq!((&l[0]["name"], &l[0]["size"], &l[0]["description"], &l[0]["kind"], &l[0]["page"]), (&json!("표.csv"), &json!(data.len()), &json!("figures"), &json!("text/csv"), &Value::Null));
    assert_eq!((&l[1]["name"], &l[1]["page"]), (&json!("note.txt"), &json!(0)));
    assert_eq!(unb64(&call("pdf.attachment", json!({ "id": id, "index": 0 }))["data"]), data);
    assert_eq!(call("pdf.annots", json!({ "id": id }))[0]["file"], "note.txt");
    edit(id, json!([{ "op": "removeAttachment", "index": 1 }, { "op": "removeAttachment", "index": 0 }]));
    assert_eq!(call("pdf.attachments", json!({ "id": id })), json!([]));
}

fn layered() -> Vec<u8> {
    let c = b"/OC /A BDC BT /F1 20 Tf 100 700 Td (Plan) Tj ET EMC /OC /B BDC 0 0 1 rg 100 500 100 100 re f EMC BT /F1 20 Tf 100 300 Td (Always) Tj ET";
    assemble(
        &[
            b"<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [6 0 R 7 0 R] /D << /Order [6 0 R [7 0 R]] /OFF [7 0 R] >> >> >>".to_vec(),
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> /Properties << /A 6 0 R /B 7 0 R >> >> >>".to_vec(),
            stream("", c),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_vec(),
            b"<< /Type /OCG /Name (Text) >>".to_vec(),
            b"<< /Type /OCG /Name (Boxes) >>".to_vec(),
        ],
        "",
    )
}

#[test]
fn layers_switch_change_and_flatten() {
    let blue = |id: u32| decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0, "annots": false }))).count([100.0, 200.0, 100.0, 100.0], |p| p[2] > 200 && p[0] < 60);
    let (id, d) = open(&layered());
    assert_eq!(d["layers"], 2);
    let l = call("pdf.layers", json!({ "id": id }));
    assert_eq!((&l[0]["name"], &l[0]["visible"], &l[1]["name"], &l[1]["visible"], &l[1]["level"]), (&json!("Text"), &json!(true), &json!("Boxes"), &json!(false), &json!(1)));
    assert_eq!(blue(id), 0);
    let boxes = l[1]["id"].as_u64().unwrap();
    // Looking only: the file stays.
    call("pdf.layersShow", json!({ "id": id, "show": { boxes.to_string(): true } }));
    assert!(blue(id) > 9000);
    let (other, _) = reopened(id);
    assert_eq!(blue(other), 0);
    call("pdf.layersShow", json!({ "id": id }));
    edit(id, json!([{ "op": "setLayer", "layer": boxes, "visible": true, "name": "상자", "locked": true }]));
    let (other, _) = reopened(id);
    assert!(blue(other) > 9000);
    let l = call("pdf.layers", json!({ "id": other }));
    assert_eq!((&l[1]["name"], &l[1]["locked"]), (&json!("상자"), &json!(true)));
    // Hidden ones go, the others stay for good.
    edit(id, json!([{ "op": "setLayer", "layer": l[0]["id"], "visible": false }, { "op": "flattenLayers" }]));
    let (id, d) = reopened(id);
    assert_eq!(d["layers"], 0);
    assert!(blue(id) > 9000);
    assert!(!texts(id)[0].contains("Plan") && texts(id)[0].contains("Always"));
    // One layer taken out.
    let (id, _) = open(&layered());
    let d = edit(id, json!([{ "op": "removeLayer", "layer": boxes }, { "op": "addLayer", "name": "New" }]));
    assert_eq!(d["layers"], 2);
    assert!(texts(id)[0].contains("Plan"));
}

#[test]
fn what_was_put_over_the_pages_can_be_taken_out() {
    let (id, _) = open(&sample(2, false));
    let png = {
        let mut v = Vec::new();
        let mut e = png::Encoder::new(&mut v, 2, 2);
        e.set_color(png::ColorType::Rgb);
        e.write_header().unwrap().write_image_data(&[255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0]).unwrap();
        b64(&v)
    };
    edit(id, json!([
        { "op": "watermark", "text": "DRAFT\nsecond", "position": "topRight", "angle": 0 },
        { "op": "watermark", "data": png, "scale": 0.2, "opacity": 1, "under": true },
        { "op": "background", "color": "#ddeeff", "pages": [0] },
        { "op": "headerFooter", "header": ["L", "", "R"], "footer": ["", "{n}/{total}", ""] }
    ]));
    let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0 })));
    assert_eq!(img.px(5, 5), [0xdd, 0xee, 0xff, 255]);
    assert_eq!(img.px(306, 396)[..3], [255, 0, 0]);
    assert_eq!(call("pdf.artifacts", json!({ "id": id })), json!({ "watermark": 2, "background": 1, "header": 2, "footer": 2 }));
    assert!(texts(id)[1].contains("2/2") && texts(id)[1].contains("DRAFT"));
    edit(id, json!([{ "op": "removeArtifacts", "kinds": ["watermark", "background"] }]));
    assert_eq!(call("pdf.artifacts", json!({ "id": id })), json!({ "watermark": 0, "background": 0, "header": 2, "footer": 2 }));
    let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0 })));
    assert_eq!(img.px(5, 5), [255; 4]);
    assert_eq!(img.px(306, 396), [255; 4]);
    assert!(!texts(id)[0].contains("DRAFT") && texts(id)[0].contains("Hello World"));
}

#[test]
fn pages_get_another_size() {
    let (id, _) = open(&sample(2, false));
    edit(id, json!([{ "op": "addAnnot", "annot": { "type": "square", "page": 0, "rect": [100, 100, 100, 50] } }]));
    let d = edit(id, json!([{ "op": "resizePages", "width": 306, "height": 396, "pages": [0] }]));
    assert_eq!((&d["pages"][0]["width"], &d["pages"][0]["height"], &d["pages"][1]["width"]), (&json!(306.0), &json!(396.0), &json!(612.0)));
    let items = call("pdf.text", json!({ "id": id, "page": 0 }));
    assert!((item_rect(find_item(&items, "Hello").unwrap())[0] - 36.0).abs() < 1.0);
    let r = rect(&call("pdf.annots", json!({ "id": id, "page": 0 }))[0]["rect"]);
    assert!((r[0] - 50.0).abs() < 0.1 && (r[2] - 50.0).abs() < 0.1, "{r:?}");
}

#[test]
fn sheets_booklets_and_posters() {
    let (id, _) = open(&sample(5, false));
    let made = |a: Value| {
        let mut a = a;
        a["id"] = json!(id);
        open(&unb64(&call("pdf.impose", a)))
    };
    let (two, d) = made(json!({ "mode": "nup", "cols": 2, "rows": 1, "width": 792, "height": 612, "border": true }));
    assert_eq!(d["pages"].as_array().unwrap().len(), 3);
    assert!(texts(two)[0].contains("Page 1") && texts(two)[0].contains("Page 2") && texts(two)[2].contains("Page 5"));
    let (b, d) = made(json!({ "mode": "booklet" }));
    let t = texts(b);
    assert_eq!(d["pages"].as_array().unwrap().len(), 4);
    assert!(t[0].contains("Page 1") && !t[0].contains("Page 2"));
    assert!(t[1].contains("Page 2") && t[3].contains("Page 4") && t[3].contains("Page 5"), "{t:?}");
    let (_, d) = made(json!({ "mode": "poster", "pages": [0], "scale": 2, "width": 612, "height": 792, "margin": 18, "overlap": 18 }));
    assert_eq!(d["pages"].as_array().unwrap().len(), 9);
}

#[test]
fn where_to_split() {
    let (id, _) = open(&sample(5, false));
    let plan = |a: Value| {
        let mut a = a;
        a["id"] = json!(id);
        call("pdf.splitPlan", a)
    };
    assert_eq!(plan(json!({ "by": "pages", "every": 2 }))[2], json!({ "from": 4, "to": 4, "name": "" }));
    let o = plan(json!({ "by": "outline" }));
    assert_eq!((o.as_array().unwrap().len(), &o[1]), (5, &json!({ "from": 1, "to": 1, "name": "Chapter 2" })));
    let parts = plan(json!({ "by": "size", "bytes": 2400 }));
    assert!(parts.as_array().unwrap().len() > 1);
    for p in parts.as_array().unwrap() {
        let b = unb64(&call("pdf.split", json!({ "id": id, "ranges": [[p["from"], p["to"]]] }))[0]);
        assert!(b.len() <= 2400 || p["from"] == p["to"], "{} bytes: {parts}\n{}", b.len(), String::from_utf8_lossy(&b));
    }
}

#[test]
fn the_content_of_a_page_is_replaced_under_its_notes() {
    let (id, _) = open(&sample(2, false));
    let other = sample(3, true);
    edit(id, json!([{ "op": "addAnnot", "annot": { "type": "square", "page": 0, "rect": [10, 10, 50, 50], "id": "n1" } }]));
    edit(id, json!([{ "op": "replacePages", "pages": [0], "from": [2], "data": b64(&other) }]));
    assert!(texts(id)[0].contains("Page 3") && texts(id)[1].contains("Page 2"));
    assert_eq!(call("pdf.annots", json!({ "id": id, "page": 0 }))[0]["id"], "n1");
    assert_eq!(doc(id)["outline"][0]["page"], 0);
}

#[test]
fn fields_come_along_with_their_pages() {
    let (id, _) = open(&sample(2, false));
    edit(id, json!([
        { "op": "addField", "type": "text", "name": "who", "page": 0, "rect": [100, 200, 120, 20], "value": "Kim" },
        { "op": "addField", "type": "radio", "name": "pick", "page": 0, "rect": [100, 240, 14, 14], "exportValue": "a" },
        { "op": "addField", "type": "radio", "name": "pick", "page": 1, "rect": [100, 240, 14, 14], "exportValue": "b" }
    ]));
    let file = unb64(&call("pdf.bytes", json!({ "id": id })));
    // Merged with itself: both sets work, under names of their own.
    let (m, _) = open(&unb64(&call("pdf.merge", json!({ "files": [b64(&file), b64(&file)], "titles": ["One", "Two"] }))));
    let f = call("pdf.fields", json!({ "id": m }));
    let names: Vec<&str> = f.as_array().unwrap().iter().map(|f| f["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["who", "pick", "who_2", "pick_2"]);
    assert_eq!((&f[2]["value"], &f[2]["widgets"][0]["page"], f[3]["widgets"].as_array().unwrap().len()), (&json!("Kim"), &json!(2), 2));
    edit(m, json!([{ "op": "setFields", "values": { "who_2": "Lee" } }]));
    assert_eq!(call("pdf.fields", json!({ "id": m }))[0]["value"], "Kim");
    let o = doc(m)["outline"].clone();
    assert_eq!((&o[1]["title"], &o[1]["page"], &o[1]["children"][0]["page"]), (&json!("Two"), &json!(2), &json!(2)));
    // A page taken out takes its fields along; a copied page has fields of its own.
    edit(id, json!([{ "op": "delete", "pages": [1] }]));
    let f = call("pdf.fields", json!({ "id": id }));
    assert_eq!(f[1]["widgets"].as_array().unwrap().len(), 1);
    edit(id, json!([{ "op": "duplicate", "page": 0 }]));
    assert_eq!(call("pdf.fields", json!({ "id": id })).as_array().unwrap().len(), 4);
}

#[test]
fn what_is_besides_the_pages_is_taken_out() {
    let (id, _) = open(&sample(1, false));
    edit(id, json!([
        { "op": "attachFile", "name": "a.txt", "data": b64(b"x") },
        { "op": "addAnnot", "annot": { "type": "text", "page": 0, "rect": [10, 10, 20, 20], "contents": "private note" } }
    ]));
    let s = call("pdf.sanitizeScan", json!({ "id": id }));
    assert_eq!((&s["attachments"], &s["comments"], &s["bookmarks"]), (&json!(1), &json!(1), &json!(1)));
    assert!(s["metadata"].as_u64().unwrap() > 0);
    edit(id, json!([{ "op": "sanitize", "metadata": true, "attachments": true, "comments": true, "bookmarks": true, "scripts": true, "private": true, "thumbnails": true }]));
    let (id, d) = reopened(id);
    assert_eq!((&d["meta"]["title"], &d["attachments"], &d["outline"]), (&json!(""), &json!(0), &json!([])));
    let s = call("pdf.sanitizeScan", json!({ "id": id }));
    assert!(s.as_object().unwrap().values().all(|v| v == 0), "{s}");
}

#[test]
fn edits_wait_to_be_written_and_come_back() {
    let (id, _) = open(&sample(2, false));
    let a = call("pdf.snapshot", json!({ "id": id }))["snapshot"].clone();
    edit(id, json!([{ "op": "addAnnot", "annot": { "type": "square", "page": 1, "rect": [100, 100, 80, 80], "color": "#ff0000", "width": 6 } }]));
    // Seen in a drawing with the notes, and in the file.
    let red = |v: &Value| decode_png(v).count([0.0, 0.0, 2000.0, 2000.0], |p| p[0] > 200 && p[1] < 90);
    assert!(red(&call("pdf.render", json!({ "id": id, "page": 1, "scale": 1.0 }))) > 500);
    assert_eq!(call("pdf.annots", json!({ "id": reopened(id).0 })).as_array().unwrap().len(), 1);
    let b = call("pdf.snapshot", json!({ "id": id }))["snapshot"].clone();
    call("pdf.restore", json!({ "id": id, "snapshot": a }));
    assert_eq!(call("pdf.annots", json!({ "id": id })), json!([]));
    assert_eq!(red(&call("pdf.render", json!({ "id": id, "page": 1, "scale": 1.0 }))), 0);
    call("pdf.restore", json!({ "id": id, "snapshot": b }));
    assert_eq!(call("pdf.annots", json!({ "id": id })).as_array().unwrap().len(), 1);
    call("pdf.snapshotDrop", json!({ "id": id, "snapshots": [a] }));
    assert!(pdfcore::call("pdf.restore", &json!({ "id": id, "snapshot": a })).is_err());
}

#[test]
fn notes_of_other_programs_keep_their_look() {
    let mut b = vec![
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Annots [4 0 R 6 0 R] >>".to_vec(),
        b"<< /Type /Annot /Subtype /Square /Rect [100 600 200 700] /NM (sq) /C [1 0 0] /RC (<p>x</p>) /Contents (x) /AP << /N 5 0 R >> >>".to_vec(),
    ];
    b.push(stream("/Type /XObject /Subtype /Form /BBox [0 0 100 100]", b"0 1 0 rg 0 0 100 100 re f"));
    b.push(b"<< /Type /Annot /Subtype /Polygon /Rect [300 300 400 400] /Vertices [300 300 400 300 350 400] /C [0 0 1] /NM (pg) /IRT 4 0 R /RT /R >>".to_vec());
    let (id, _) = open(&assemble(&b, ""));
    let a = call("pdf.annots", json!({ "id": id }));
    assert_eq!((&a[0]["drawn"], &a[1]["type"], &a[1]["replyTo"]), (&json!(true), &json!("polygon"), &json!("sq")));
    let green = |id: u32, r: [f64; 4]| decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0, "annots": false }))).count(r, |p| p[1] > 200 && p[0] < 60);
    assert!(green(id, [100.0, 100.0, 100.0, 100.0]) > 9000);
    // Moved with another text: the look stays.
    let mut v = a[0].clone();
    v["rect"] = json!([200, 200, 50, 50]);
    v["contents"] = json!("new");
    edit(id, json!([{ "op": "updateAnnot", "annot": v }]));
    assert!(green(id, [200.0, 200.0, 50.0, 50.0]) > 2300);
    let n = call("pdf.annots", json!({ "id": id }))[0].clone();
    assert_eq!((&n["contents"], &n["drawn"]), (&json!("new"), &json!(true)));
    // Another colour: drawn anew.
    let mut v = n.clone();
    v["color"] = json!("#0000ff");
    edit(id, json!([{ "op": "updateAnnot", "annot": v }]));
    assert_eq!(call("pdf.annots", json!({ "id": id }))[0].get("drawn"), None);
    // Taking it out takes the answer to it out too.
    edit(id, json!([{ "op": "removeAnnot", "id": "sq" }]));
    assert_eq!(call("pdf.annots", json!({ "id": id })), json!([]));
}

#[test]
fn another_file_takes_the_place_and_undo_brings_the_first_back() {
    let blank = |n: usize| {
        let page = json!({ "width": 300.0, "height": 200.0, "ops": [], "links": [] });
        call("pdf.compose", json!({ "fonts": [{ "faces": [], "bold": false, "italic": false }], "images": [], "pages": vec![page; n], "outline": [], "meta": {}, "lang": "en" }))
    };
    let doc = call("pdf.open", json!({ "name": "a.pdf", "data": blank(1) }));
    let id = doc["id"].clone();
    let kept = call("pdf.snapshot", json!({ "id": id }))["snapshot"].clone();
    let now = call("pdf.replace", json!({ "id": id, "data": blank(3) }));
    assert_eq!((now["id"].clone(), now["pages"].as_array().unwrap().len()), (id.clone(), 3));
    let back = call("pdf.restore", json!({ "id": id, "snapshot": kept }));
    assert_eq!(back["pages"].as_array().unwrap().len(), 1);
    assert!(pdfcore::call("pdf.replace", &json!({ "id": id, "data": "bm90IGEgcGRm" })).is_err());
}
