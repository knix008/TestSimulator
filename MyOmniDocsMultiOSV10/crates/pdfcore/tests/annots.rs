mod common;
use common::*;
use serde_json::{json, Value};

fn annots(id: u32, page: usize) -> Vec<Value> {
    call("pdf.annots", json!({ "id": id, "page": page })).as_array().unwrap().clone()
}

fn by_id<'a>(list: &'a [Value], id: &str) -> &'a Value {
    list.iter().find(|a| a["id"] == id).unwrap_or_else(|| panic!("no annotation {id} in {list:?}"))
}

fn close(a: &Value, b: [f64; 4], tol: f64) -> bool {
    let r = rect(a);
    (0..4).all(|i| (r[i] - b[i]).abs() <= tol)
}

fn all_types() -> Vec<Value> {
    vec![
        json!({ "id": "h1", "page": 0, "type": "highlight", "quads": [[72, 72.8, 124, 24]], "color": "#ffff00", "contents": "note on hello", "author": "Kim" }),
        json!({ "id": "u1", "page": 0, "type": "underline", "quads": [[72, 140, 200, 12]], "color": "#0000ff" }),
        json!({ "id": "s1", "page": 0, "type": "strikeout", "quads": [[72, 160, 200, 12]] }),
        json!({ "id": "q1", "page": 0, "type": "squiggly", "quads": [[72, 180, 120, 12]] }),
        json!({ "id": "t1", "page": 0, "type": "text", "rect": [500, 40, 24, 24], "contents": "sticky 메모" }),
        json!({ "id": "f1", "page": 0, "type": "freeText", "rect": [300, 300, 200, 60], "contents": "Free text box", "fontSize": 14, "color": "#008000" }),
        json!({ "id": "i1", "page": 0, "type": "ink", "points": [[[100, 400], [150, 450], [200, 400]], [[100, 470], [200, 470]]], "width": 3, "color": "#ff0000" }),
        json!({ "id": "sq1", "page": 0, "type": "square", "rect": [100, 500, 100, 50], "width": 2 }),
        json!({ "id": "c1", "page": 0, "type": "circle", "rect": [250, 500, 100, 50], "width": 2 }),
        json!({ "id": "l1", "page": 0, "type": "line", "points": [[[100, 600], [300, 600]]], "width": 2 }),
        json!({ "id": "a1", "page": 0, "type": "arrow", "points": [[[100, 650], [300, 700]]], "width": 2 }),
        json!({ "id": "st1", "page": 0, "type": "stamp", "rect": [380, 600, 150, 50], "contents": "Approved", "color": "#cc0000" }),
        json!({ "id": "k1", "page": 0, "type": "link", "rect": [72, 620, 100, 20], "uri": "https://example.org/x" }),
        json!({ "id": "k2", "page": 0, "type": "link", "rect": [72, 650, 100, 20], "dest": 1 }),
    ]
}

#[test]
fn every_type_round_trips() {
    let (id, _) = open(&sample(2, false));
    let ops: Vec<Value> = all_types().into_iter().map(|a| json!({ "op": "addAnnot", "annot": a })).collect();
    edit(id, json!(ops));
    let bytes = unb64(&call("pdf.bytes", json!({ "id": id })));
    // Real annotation dictionaries with appearance streams.
    let s = String::from_utf8_lossy(&bytes);
    for sub in ["Highlight", "Underline", "StrikeOut", "Squiggly", "Text", "FreeText", "Ink", "Square", "Circle", "Line", "Stamp", "Link"] {
        assert!(s.contains(&format!("/Subtype /{sub}")), "missing {sub}");
    }
    assert_eq!(s.matches("/AP <<").count(), 12, "every annotation but links has an appearance");

    let (id2, _) = open(&bytes);
    let list = annots(id2, 0);
    assert_eq!(list.len(), 14);
    let h = by_id(&list, "h1");
    assert_eq!(h["type"], "highlight");
    assert_eq!(h["color"], "#ffff00");
    assert_eq!(h["contents"], "note on hello");
    assert_eq!(h["author"], "Kim");
    assert!(close(&h["quads"][0], [72.0, 72.8, 124.0, 24.0], 0.02));
    assert!(close(&h["rect"], [72.0, 72.8, 124.0, 24.0], 0.02));
    assert_eq!(by_id(&list, "u1")["color"], "#0000ff");
    assert_eq!(by_id(&list, "s1")["type"], "strikeout");
    assert_eq!(by_id(&list, "q1")["type"], "squiggly");
    let t = by_id(&list, "t1");
    assert_eq!(t["contents"], "sticky 메모");
    assert!(close(&t["rect"], [500.0, 40.0, 24.0, 24.0], 0.02));
    let f = by_id(&list, "f1");
    assert_eq!(f["type"], "freeText");
    assert_eq!(f["fontSize"], 14.0);
    assert_eq!(f["color"], "#008000");
    let i = by_id(&list, "i1");
    assert_eq!(i["points"].as_array().unwrap().len(), 2);
    assert_eq!(i["points"][0][1], json!([150.0, 450.0]));
    assert_eq!(i["width"], 3.0);
    assert_eq!(by_id(&list, "sq1")["type"], "square");
    assert!(close(&by_id(&list, "c1")["rect"], [250.0, 500.0, 100.0, 50.0], 0.02));
    assert_eq!(by_id(&list, "l1")["type"], "line");
    let a = by_id(&list, "a1");
    assert_eq!(a["type"], "arrow");
    assert_eq!(a["points"], json!([[[100.0, 650.0], [300.0, 700.0]]]));
    assert_eq!(by_id(&list, "st1")["contents"], "Approved");
    assert_eq!(by_id(&list, "k1")["uri"], "https://example.org/x");
    assert_eq!(by_id(&list, "k2")["dest"], 1);
    // pdf.annots without a page lists all of them.
    assert_eq!(call("pdf.annots", json!({ "id": id2 })).as_array().unwrap().len(), 14);
}

#[test]
fn annotations_render_only_when_asked() {
    let (id, _) = open(&sample(1, false));
    edit(
        id,
        json!([
            { "op": "addAnnot", "annot": { "page": 0, "type": "square", "rect": [300, 300, 100, 100], "color": "#ff0000", "width": 4 } },
            { "op": "addAnnot", "annot": { "page": 0, "type": "highlight", "quads": [[72, 72.8, 124, 24]], "color": "#ffff00" } },
        ]),
    );
    let red = |p: [u8; 4]| p[0] > 200 && p[1] < 60 && p[2] < 60;
    let on = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0, "annots": true })));
    let off = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0, "annots": false })));
    assert!(on.count([298.0, 298.0, 8.0, 104.0], red) > 300);
    assert_eq!(off.count([298.0, 298.0, 8.0, 104.0], red), 0);
    // The highlight multiplies: yellow paper, text stays dark.
    let yellow = |p: [u8; 4]| p[0] > 230 && p[1] > 230 && p[2] < 40;
    assert!(on.count([72.0, 73.0, 124.0, 23.0], yellow) > 1000);
    assert!(on.dark([72.0, 73.0, 124.0, 23.0]) > 200);
    assert_eq!(off.count([72.0, 73.0, 124.0, 23.0], yellow), 0);
}

#[test]
fn update_and_remove() {
    let (id, _) = open(&sample(2, false));
    edit(
        id,
        json!([
            { "op": "addAnnot", "annot": { "id": "n1", "page": 0, "type": "text", "rect": [10, 10, 20, 20], "contents": "first" } },
            { "op": "addAnnot", "annot": { "page": 0, "type": "square", "rect": [100, 100, 50, 50] } },
        ]),
    );
    let list = annots(id, 0);
    assert_eq!(list.len(), 2);
    // An id is generated when none is given.
    let generated = list.iter().find(|a| a["type"] == "square").unwrap()["id"].as_str().unwrap().to_string();
    assert!(!generated.is_empty());
    // A clashing id is replaced.
    edit(id, json!([{ "op": "addAnnot", "annot": { "id": "n1", "page": 0, "type": "circle", "rect": [1, 1, 5, 5] } }]));
    let list = annots(id, 0);
    assert_eq!(list.iter().filter(|a| a["id"] == "n1").count(), 1);

    edit(
        id,
        json!([{ "op": "updateAnnot", "annot": { "id": "n1", "page": 1, "type": "text", "rect": [40, 40, 20, 20], "contents": "moved", "color": "#00ff00" } }]),
    );
    assert!(annots(id, 0).iter().all(|a| a["id"] != "n1"));
    let p1 = annots(id, 1);
    let n1 = by_id(&p1, "n1");
    assert_eq!(n1["contents"], "moved");
    assert_eq!(n1["color"], "#00ff00");
    assert!(close(&n1["rect"], [40.0, 40.0, 20.0, 20.0], 0.02));

    edit(id, json!([{ "op": "removeAnnot", "id": generated }]));
    assert!(annots(id, 0).iter().all(|a| a["id"] != json!(generated)));
    assert!(pdfcore::call("pdf.edit", &json!({ "id": id, "ops": [{ "op": "removeAnnot", "id": "nope" }] })).is_err());

    // Ids survive save and reopen.
    let (id2, _) = open(&unb64(&call("pdf.bytes", json!({ "id": id }))));
    assert_eq!(by_id(&annots(id2, 1), "n1")["contents"], "moved");
    // Duplicated pages get their own annotation objects.
    let doc = edit(id2, json!([{ "op": "duplicate", "page": 1 }]));
    assert_eq!(doc["pages"].as_array().unwrap().len(), 3);
    let copy = annots(id2, 2);
    assert_eq!(copy.len(), 1);
    assert_ne!(copy[0]["id"], "n1");
    edit(id2, json!([{ "op": "removeAnnot", "id": "n1" }]));
    assert_eq!(annots(id2, 1).len(), 0);
    assert_eq!(annots(id2, 2).len(), 1);
}

#[test]
fn annotations_on_rotated_page() {
    for angle in [90, 180, 270] {
        let (id, _) = open(&sample(1, false));
        edit(id, json!([{ "op": "rotate", "pages": [0], "angle": angle }]));
        let hello = item_rect(find_item(&call("pdf.text", json!({ "id": id, "page": 0 })), "Hello World").unwrap());
        edit(
            id,
            json!([
                { "op": "addAnnot", "annot": { "id": "h", "page": 0, "type": "highlight", "quads": [hello], "color": "#ffff00" } },
                { "op": "addAnnot", "annot": { "id": "f", "page": 0, "type": "freeText", "rect": [100, 100, 220, 40], "contents": "UPRIGHT", "fontSize": 20 } },
            ]),
        );
        let list = annots(id, 0);
        assert!(close(&by_id(&list, "h")["quads"][0], hello, 0.02), "{angle}: {:?}", list);
        assert!(close(&by_id(&list, "f")["rect"], [100.0, 100.0, 220.0, 40.0], 0.02));
        let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0 })));
        let yellow = |p: [u8; 4]| p[0] > 230 && p[1] > 230 && p[2] < 40;
        let area = hello[2] * hello[3];
        assert!(img.count(hello, yellow) as f64 > area * 0.5, "{angle}: highlight not over the text");
        // The free text reads left to right in the view: its run is wider than tall.
        let items = call("pdf.text", json!({ "id": id, "page": 0 }));
        assert!(find_item(&items, "UPRIGHT").is_none(), "annotation text is not page text");
        assert!(img.dark([100.0, 100.0, 220.0, 40.0]) > 100, "{angle}: free text not drawn");
        let (mut x0, mut y0, mut x1, mut y1) = (usize::MAX, usize::MAX, 0, 0);
        for y in 100..140 {
            for x in 100..320 {
                let p = img.px(x, y);
                if (p[0] as u32 + p[1] as u32 + p[2] as u32) < 300 {
                    (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
                }
            }
        }
        assert!(x0 < 110 && y0 < 112, "{angle}: text starts at the top left ({x0}, {y0})");
        assert!(x1 - x0 > 3 * (y1 - y0), "{angle}: text runs left to right ({x0},{y0})-({x1},{y1})");
    }
}

/// Writes sample renders for manual inspection when PDFCORE_DUMP names a folder.
#[test]
fn dump_samples() {
    let Ok(dir) = std::env::var("PDFCORE_DUMP") else { return };
    for angle in [0, 90] {
        let (id, _) = open(&sample(2, true));
        let ops: Vec<Value> = all_types().into_iter().map(|a| json!({ "op": "addAnnot", "annot": a })).collect();
        edit(id, json!([{ "op": "rotate", "pages": [0], "angle": angle }]));
        edit(id, json!(ops));
        edit(id, json!([{ "op": "watermark", "text": "DRAFT", "size": 60, "color": "#ff0000", "opacity": 0.3, "angle": 45 },
                        { "op": "pageNumbers", "format": "{n} / {total}", "position": "bottomCenter", "size": 10 }]));
        let r = call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.5 }));
        std::fs::write(format!("{dir}/page_{angle}.png"), unb64(&r["png"])).unwrap();
        std::fs::write(format!("{dir}/doc_{angle}.pdf"), unb64(&call("pdf.bytes", json!({ "id": id })))).unwrap();
    }
}

/// A file whose annotations were written by some other tool: no ids, one direct dictionary, a named destination.
fn foreign_annots() -> Vec<u8> {
    let ap = stream("/Type /XObject /Subtype /Form /BBox [0 0 100 20] /Resources << >>", b"0 0 1 rg 0 0 100 20 re f");
    let b = vec![
        b"<< /Type /Catalog /Pages 2 0 R /Names << /Dests << /Names [(target) [4 0 R /Fit]] >> >> >>".to_vec(),
        b"<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 612 792] >>".to_vec(),
        b"<< /Type /Page /Parent 2 0 R /Annots [5 0 R << /Type /Annot /Subtype /Link /Rect [72 600 172 620] /A << /S /URI /URI (https://example.org) >> >> 6 0 R 7 0 R 8 0 R] >>".to_vec(),
        b"<< /Type /Page /Parent 2 0 R /Rotate 90 >>".to_vec(),
        // Highlight with a UTF-16 comment and an author, quads in the usual corner order.
        b"<< /Type /Annot /Subtype /Highlight /Rect [72 700 172 720] /QuadPoints [72 720 172 720 72 700 172 700] /C [1 0.5 0] /CA 0.6 /T (Lee) /Contents <FEFFD55CAE00> /AP << /N 9 0 R >> >>".to_vec(),
        b"<< /Type /Annot /Subtype /FreeText /Rect [300 500 400 540] /DA (/Helv 16 Tf 0 0 1 rg) /Contents (boxed) >>".to_vec(),
        b"<< /Type /Annot /Subtype /Link /Rect [72 560 172 580] /Dest (target) >>".to_vec(),
        b"<< /Type /Annot /Subtype /Popup /Rect [0 0 10 10] >>".to_vec(),
        ap,
    ];
    assemble(&b, "")
}

#[test]
fn reads_and_edits_foreign_annotations() {
    let (id, _) = open(&foreign_annots());
    let list = annots(id, 0);
    assert_eq!(list.len(), 4, "popups are skipped: {list:?}");
    let h = &list[0];
    assert_eq!(h["type"], "highlight");
    assert_eq!(h["contents"], "한글");
    assert_eq!(h["author"], "Lee");
    assert_eq!(h["color"], "#ff8000");
    assert_eq!(h["opacity"], 0.6);
    assert!(close(&h["quads"][0], [72.0, 72.0, 100.0, 20.0], 0.01));
    assert_eq!(list[1]["uri"], "https://example.org");
    assert_eq!(list[2]["type"], "freeText");
    assert_eq!(list[2]["fontSize"], 16.0);
    assert_eq!(list[2]["color"], "#0000ff");
    assert_eq!(list[3]["dest"], 1);
    // The file's own appearance is drawn.
    let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0 })));
    assert!(img.count([75.0, 75.0, 90.0, 14.0], |p| p[2] > 200 && p[0] < 60) > 1000);
    // Ids without /NM still work for update and remove, and stay valid after saving.
    let link_id = list[1]["id"].as_str().unwrap().to_string();
    let hl_id = h["id"].as_str().unwrap().to_string();
    edit(id, json!([{ "op": "removeAnnot", "id": link_id }]));
    let mut changed = h.clone();
    changed["contents"] = json!("edited");
    edit(id, json!([{ "op": "updateAnnot", "annot": changed }]));
    let (id2, _) = open(&unb64(&call("pdf.bytes", json!({ "id": id }))));
    let list = annots(id2, 0);
    assert_eq!(list.len(), 3);
    let h2 = by_id(&list, &hl_id);
    assert_eq!(h2["contents"], "edited");
    assert_eq!(h2["author"], "Lee");
}

#[test]
fn annotations_on_cropped_rotated_page() {
    let (id, _) = open(&sample(1, false));
    let doc = edit(id, json!([{ "op": "crop", "pages": [0], "box": [40, 30, 500, 600] }, { "op": "rotate", "pages": [0], "angle": 270 }]));
    assert_eq!((doc["pages"][0]["width"].as_f64(), doc["pages"][0]["height"].as_f64()), (Some(600.0), Some(500.0)));
    let hello = item_rect(find_item(&call("pdf.text", json!({ "id": id, "page": 0 })), "Hello World").unwrap());
    edit(id, json!([{ "op": "addAnnot", "annot": { "id": "h", "page": 0, "type": "highlight", "quads": [hello] } }]));
    assert!(close(&by_id(&annots(id, 0), "h")["quads"][0], hello, 0.02));
    let img = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0 })));
    let yellow = |p: [u8; 4]| p[0] > 230 && p[1] > 200 && p[2] < 120;
    assert!(img.count(hello, yellow) as f64 > hello[2] * hello[3] * 0.5);
    assert!(img.dark(hello) > 150);
}

#[test]
fn text_box_styles_are_kept_and_written_out() {
    let (id, _) = open(&sample(1, false));
    let a = json!({ "id": "fx", "page": 0, "type": "freeText", "rect": [100, 100, 220, 60], "contents": "Styled <box>", "fontSize": 16,
        "color": "#123456", "fill": "#ffeecc", "width": 2, "borderColor": "#ff0000", "bold": true, "italic": true, "align": 1, "font": "serif" });
    edit(id, json!([{ "op": "addAnnot", "annot": a }]));
    let bytes = unb64(&call("pdf.bytes", json!({ "id": id })));
    let (id2, _) = open(&bytes);
    let f = by_id(&annots(id2, 0), "fx").clone();
    for (k, v) in [("font", json!("serif")), ("bold", json!(true)), ("italic", json!(true)), ("align", json!(1)), ("borderColor", json!("#ff0000")), ("fill", json!("#ffeecc")), ("color", json!("#123456"))] {
        assert_eq!(f[k], v, "{k}");
    }
}
