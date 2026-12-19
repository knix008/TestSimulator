//! The page's own text set anew: spacing of letters, what stands below going along, tables in tables.
mod common;
use common::*;
use serde_json::{json, Value};

fn file(content: &str) -> Vec<u8> {
    assemble(
        &[
            b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>".to_vec(),
            stream("", content.as_bytes()),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_vec(),
        ],
        "",
    )
}

fn paras(id: u32) -> Vec<Value> {
    call("pdf.paragraphs", json!({ "id": id, "page": 0 })).as_array().unwrap().clone()
}

fn text(p: &Value) -> String {
    p["runs"].as_array().unwrap().iter().map(|r| r["text"].as_str().unwrap()).collect()
}

fn with<'a>(l: &'a [Value], t: &str) -> &'a Value {
    l.iter().find(|p| text(p).contains(t)).unwrap_or_else(|| panic!("no {t}: {l:?}"))
}

#[test]
fn letter_spacing_is_written_and_read() {
    let (id, _) = open(&file("BT /F1 12 Tf 60 700 Td (Plain text with no added space between its letters) Tj ET\nBT /F1 12 Tf 2 Tc 60 600 Td (Widely set words here) Tj 0 Tc ET"));
    let l = paras(id);
    let (a, b) = (with(&l, "Plain"), with(&l, "Widely"));
    assert_eq!(a["runs"][0]["spacing"], 0.0, "{a}");
    assert!((b["runs"][0]["spacing"].as_f64().unwrap() - 2.0).abs() < 0.1, "{b}");
    assert_eq!(text(b), "Widely set words here");
    // Set anew with other spacing: as wide as the letters and the spaces between them.
    let set = |p: &Value, gap: f64| edit(id, json!([{ "op": "setText", "page": 0, "rect": [60, p["rect"][1], 500], "baseline": p["baseline"], "erase": p["lines"], "runs": [{ "text": text(p), "font": "", "size": 12, "spacing": gap }] }]));
    set(a, 1.5);
    set(b, 0.0);
    let l = paras(id);
    assert!((with(&l, "Plain")["runs"][0]["spacing"].as_f64().unwrap() - 1.5).abs() < 0.1, "{l:?}");
    assert_eq!(with(&l, "Widely")["runs"][0]["spacing"], 0.0);
    assert_eq!(text(with(&l, "Plain")), "Plain text with no added space between its letters");
    // Closer letters too.
    let l2 = paras(id);
    set(with(&l2, "Plain"), -0.6);
    let l = paras(id);
    assert!((with(&l, "Plain")["runs"][0]["spacing"].as_f64().unwrap() + 0.6).abs() < 0.1, "{l:?}");
}

/// Two columns, a drawing and a wide heading below; the left column is one text object in the file.
const COLUMNS: &str = "BT /F1 10 Tf 12 TL 50 740 Td (The first paragraph is one that will be edited) Tj T* (and has a second line of words to it.) Tj 0 -30 Td (Another paragraph stands right below that) Tj T* (one and has two lines of its own text.) Tj ET\n\
 1 0 0 rg 50 620 100 40 re f 0 g\n\
 BT /F1 10 Tf 12 TL 50 600 Td (Text after the red box, also in the left) ' (column of the page, over two lines.) ' ET\n\
 BT /F1 10 Tf 12 TL 320 740 Td (The right column has nothing to do with it) Tj T* (and has to stay at its own place always.) Tj 0 -30 Td (Its next paragraph stays too, both of) Tj T* (its lines, whatever happens on the left.) Tj ET\n\
 BT /F1 16 Tf 50 400 Td (A wide heading over both of the columns of this page stays) Tj ET\n\
 BT /F1 8 Tf 290 20 Td (- 7 -) Tj ET";

#[test]
fn what_is_below_goes_along() {
    for cropped in [false, true] {
        let (id, _) = open(&file(COLUMNS));
        if cropped {
            edit(id, json!([{ "op": "crop", "pages": [0], "box": [10, 10, 580, 780] }]));
        }
        let l = paras(id);
        let p = with(&l, "first paragraph");
        assert_eq!(p["lines"].as_array().unwrap().len(), 2, "{l:?}");
        let last = p["baseline"].as_f64().unwrap() + p["pitch"].as_f64().unwrap();
        let before = |t: &str| with(&l, t)["baseline"].as_f64().unwrap();
        let red = |id: u32| {
            let m = decode_png(&call("pdf.render", json!({ "id": id, "page": 0, "scale": 1 })));
            (0..m.h).find(|y| { let p = m.px(80, *y); p[0] > 200 && p[1] < 60 }).unwrap() as f64
        };
        let r0 = red(id);
        let words = "The first paragraph is one that will be edited and has got many more words than it had, so that it now needs four lines in place of the two that it took up before.";
        let r = edit(id, json!([{ "op": "setText", "page": 0, "rect": p["rect"], "baseline": p["baseline"], "pitch": p["pitch"], "erase": p["lines"], "runs": [{ "text": words, "font": "", "size": 10 }], "flow": { "last": last, "col": p["col"] } }]));
        let note = &r["notes"][0];
        assert!(note["moved"].as_u64().unwrap() >= 5 && note["over"] == 0.0, "{note}");
        let l = paras(id);
        let n = with(&l, "first paragraph");
        let dy = (n["lines"].as_array().unwrap().len() as f64 - 2.0) * 12.0;
        assert!(dy > 10.0, "{n}");
        for (t, d) in [("Another", dy), ("red box", dy), ("right column", 0.0), ("Its next", 0.0), ("wide heading", 0.0), ("- 7 -", 0.0)] {
            let now = with(&l, t)["baseline"].as_f64().unwrap();
            assert!((now - before(t) - d).abs() < 0.6, "{t}: {} -> {now}, {d}", before(t));
        }
        assert!((red(id) - r0 - dy).abs() < 1.1);
        assert_eq!(text(with(&l, "Another")), "Another paragraph stands right below that one and has two lines of its own text.");
        // And back when it gets shorter.
        let last = n["baseline"].as_f64().unwrap() + 12.0 + dy;
        edit(id, json!([{ "op": "setText", "page": 0, "rect": n["rect"], "baseline": n["baseline"], "pitch": 12, "erase": n["lines"], "runs": [{ "text": "Short.", "font": "", "size": 10 }], "flow": { "last": last, "col": p["col"] } }]));
        let l = paras(id);
        assert!((with(&l, "Another")["baseline"].as_f64().unwrap() - before("Another") + 12.0).abs() < 0.6, "{l:?}");
        assert!((with(&l, "red box")["baseline"].as_f64().unwrap() - before("red box") + 12.0).abs() < 0.6);
        assert!((red(id) - r0 + 12.0).abs() < 1.1);
    }
}

#[test]
fn a_column_without_room_tells_by_how_much() {
    let (id, _) = open(&file("BT /F1 10 Tf 12 TL 50 440 Td (Top line of the paragraph) Tj ET BT /F1 10 Tf 50 412 Td (Squeezed in) Tj ET BT /F1 16 Tf 50 394 Td (A heading over the whole width of this page, really all of it here) Tj ET"));
    let l = paras(id);
    let p = with(&l, "Top line");
    let r = edit(id, json!([{ "op": "setText", "page": 0, "rect": [50, p["rect"][1], 120], "baseline": p["baseline"], "pitch": 12, "erase": p["lines"], "runs": [{ "text": "Top line of the paragraph that is now quite a bit longer than it was", "font": "", "size": 10 }], "flow": { "last": p["baseline"], "col": [50, 170] } }]));
    assert!(r["notes"][0]["over"].as_f64().unwrap() > 5.0, "{r}");
}

#[test]
fn tables_in_tables_are_kept_in_their_cells() {
    // An outer table of 2 x 2, the lower right cell holds a table of 2 x 2.
    let mut c = String::from("1 w ");
    let grid = |x: &[i32], y: &[i32]| {
        let mut s = String::new();
        for v in x {
            s += &format!("{v} {} m {v} {} l S ", y[0], y[y.len() - 1]);
        }
        for v in y {
            s += &format!("{} {v} m {} {v} l S ", x[0], x[x.len() - 1]);
        }
        s
    };
    c += &grid(&[50, 250, 550], &[700, 660, 500]);
    c += &grid(&[270, 390, 530], &[620, 590, 560]);
    for (x, y, t) in [(60, 675, "Name"), (260, 675, "Values"), (60, 640, "Left"), (260, 640, "Before"), (280, 600, "a1"), (400, 600, "b1"), (280, 570, "a2"), (400, 570, "b2"), (260, 530, "After")] {
        c += &format!("BT /F1 11 Tf {x} {y} Td ({t}) Tj ET ");
    }
    let (id, _) = open(&file(&c));
    let p = call("pdf.pieces", json!({ "id": id, "pages": [0], "pictures": false, "nested": true }));
    let t: Vec<&Value> = p[0]["blocks"].as_array().unwrap().iter().filter(|b| b["type"] == "table").collect();
    assert_eq!(t.len(), 1, "{p}");
    let cell = t[0]["cells"].as_array().unwrap().iter().find(|c| c["r"] == 1 && c["c"] == 1).unwrap();
    let q = &cell["tables"][0];
    assert_eq!((q["rows"].as_u64(), q["cells"].as_array().map(Vec::len), q["above"].as_u64()), (Some(2), Some(4), Some(1)), "{cell}");
    // The web page has it in its cell, between the texts; the text of every cell is there once.
    let h = call("pdf.toHtml", json!({ "id": id })).to_string();
    let at = |s: &str| h.find(s).unwrap_or_else(|| panic!("{s}: {h}"));
    assert_eq!(h.matches("<table").count(), 2);
    assert!(at("Before") < at("a1") && at("b2") < at("After") && at("After") < h.rfind("</table>").unwrap());
    for s in ["a1", "b1", "a2", "b2", "After"] {
        assert_eq!(h.matches(s).count(), 1, "{s}");
    }
    // Paragraphs of inner tables can be edited, and the tags have the inner table in the outer cell.
    assert!(paras(id).iter().any(|p| text(p) == "b2" && p["cell"] == true));
    edit(id, json!([{ "op": "autoTag" }]));
    let tags = call("pdf.tags", json!({ "id": id }));
    fn depth(v: &Value, d: usize) -> usize {
        let me = (v["type"] == "Table") as usize + d;
        v["children"].as_array().map(|k| k.iter().map(|x| depth(x, me)).max().unwrap_or(me)).unwrap_or(me)
    }
    let top = json!({ "children": tags["tags"] });
    assert_eq!(depth(&top, 0), 2, "{top}");
}
