//! Forms in full: properties, buttons, formats, calculation, order, copies, detection, data files;
//! notes as data files; paragraphs set anew; pictures taken out; damaged files put together.
mod common;
use common::*;
use serde_json::{json, Value};

fn field(id: u32, name: &str) -> Value {
    let f = call("pdf.fields", json!({ "id": id }));
    f.as_array().unwrap().iter().find(|f| f["name"] == name).unwrap_or_else(|| panic!("no field {name} in {f}")).clone()
}
fn reopened(id: u32) -> u32 {
    open(&unb64(&call("pdf.save", json!({ "id": id })))).0
}
fn call_err(m: &str, a: Value) -> String {
    pdfcore::call(m, &a).expect_err("an error")
}
fn text(id: u32, page: usize) -> String {
    call("pdf.toText", json!({ "id": id }))[page].as_str().unwrap().to_string()
}

#[test]
fn every_property_is_kept() {
    let (id, _) = open(&sample(1, false));
    edit(id, json!([
        { "op": "addField", "type": "text", "name": "t", "page": 0, "rect": [50, 50, 200, 24], "tooltip": "도움말", "border": "#ff0000", "fill": "#ffffcc",
          "borderWidth": 2, "borderStyle": "dashed", "color": "#0000ff", "align": 1, "fontSize": 9, "visibility": "screen", "maxLen": 8, "comb": true, "value": "AB12", "defaultValue": "X" },
        { "op": "addField", "type": "checkbox", "name": "c", "page": 0, "rect": [50, 90, 16, 16], "mark": "star", "value": true },
        { "op": "addField", "type": "combo", "name": "d", "page": 0, "rect": [50, 120, 100, 20], "options": [{ "value": "2", "label": "Two" }, { "value": "1", "label": "One" }], "sort": true, "editable": true, "value": "1" }
    ]));
    let id = reopened(id);
    let t = field(id, "t");
    for (k, v) in [("tooltip", json!("도움말")), ("border", json!("#ff0000")), ("fill", json!("#ffffcc")), ("borderWidth", json!(2.0)), ("borderStyle", json!("dashed")),
        ("color", json!("#0000ff")), ("align", json!(1)), ("fontSize", json!(9.0)), ("visibility", json!("screen")), ("maxLen", json!(8)), ("comb", json!(true)), ("value", json!("AB12")), ("defaultValue", json!("X"))] {
        assert_eq!(t[k], v, "{k} of {t}");
    }
    let c = field(id, "c");
    assert_eq!((&c["mark"], &c["value"]), (&json!("star"), &json!("Yes")));
    let d = field(id, "d");
    assert_eq!((&d["options"][0]["label"], &d["editable"], &d["sort"], &d["value"]), (&json!("One"), &json!(true), &json!(true), &json!("1")));
    edit(id, json!([{ "op": "updateField", "name": "t", "comb": false, "multiline": true, "border": null, "tooltip": "", "visibility": "visible" }]));
    let t = field(id, "t");
    assert_eq!((&t["comb"], &t["multiline"], &t["border"], &t["tooltip"], &t["visibility"]), (&json!(false), &json!(true), &Value::Null, &Value::Null, &json!("visible")));
    assert!(call_err("pdf.edit", json!({ "id": id, "ops": [{ "op": "addField", "type": "text", "page": 0, "rect": [10, 10, 50, 20], "comb": true }] })).contains("longest length"));
}

#[test]
fn buttons_and_what_they_do() {
    let (id, _) = open(&sample(3, false));
    let acts = [json!({ "kind": "url", "url": "https://example.org/a" }), json!({ "kind": "page", "page": 2 }), json!({ "kind": "next" }), json!({ "kind": "print" }),
        json!({ "kind": "reset", "fields": ["a"], "except": false }), json!({ "kind": "submit", "url": "mailto:x@example.org", "format": "xfdf" })];
    for (i, a) in acts.iter().enumerate() {
        edit(id, json!([{ "op": "addField", "type": "push", "name": format!("b{i}"), "page": 0, "rect": [50, 50 + i * 30, 100, 22], "caption": "누르기", "action": a }]));
    }
    let id = reopened(id);
    for (i, a) in acts.iter().enumerate() {
        let f = field(id, &format!("b{i}"));
        assert_eq!((&f["type"], &f["caption"]), (&json!("push"), &json!("누르기")));
        for (k, v) in a.as_object().unwrap() {
            assert_eq!(&f["action"][k], v, "{k} of {}", f["action"]);
        }
    }
    edit(id, json!([{ "op": "updateField", "name": "b0", "action": { "kind": "none" } }]));
    assert_eq!(field(id, "b0")["action"], Value::Null);
}

#[test]
fn values_are_worked_out_and_shown_in_their_format() {
    let (id, _) = open(&sample(1, false));
    let won = json!({ "kind": "number", "decimals": 0, "separators": 0, "negative": 0, "currency": "₩", "before": true });
    edit(id, json!([
        { "op": "addField", "type": "text", "name": "count", "page": 0, "rect": [50, 50, 100, 20], "validate": { "min": 0, "max": 100 } },
        { "op": "addField", "type": "text", "name": "price", "page": 0, "rect": [50, 80, 100, 20], "format": won },
        { "op": "addField", "type": "text", "name": "sum", "page": 0, "rect": [50, 110, 100, 20], "format": won, "calculate": { "kind": "product", "fields": ["count", "price"] } },
        { "op": "addField", "type": "text", "name": "vat", "page": 0, "rect": [50, 140, 100, 20], "calculate": { "kind": "formula", "formula": "sum * 0.1 + 1" } },
        { "op": "setFields", "values": { "count": "3", "price": "12000" } }
    ]));
    let id = reopened(id);
    assert_eq!((&field(id, "sum")["value"], &field(id, "sum")["shown"]), (&json!("36000"), &json!("₩36,000")));
    assert_eq!(field(id, "vat")["value"], "3601");
    let check = |n: &str, v: &str| call("pdf.fieldCheck", json!({ "id": id, "name": n, "value": v }));
    assert_eq!(check("count", "101")["error"], "range");
    assert_eq!(check("price", "abc")["error"], "number");
    assert_eq!((&check("price", "12,500")["value"], &check("price", "12,500")["shown"]), (&json!("12500"), &json!("₩12,500")));
    edit(id, json!([{ "op": "setFields", "values": { "count": "4" } }]));
    assert_eq!(field(id, "vat")["value"], "4801");
    edit(id, json!([{ "op": "flatten" }]));
    assert!(text(id, 0).contains("48,000"), "{}", text(id, 0));
}

#[test]
fn fields_move_copy_and_take_turns() {
    let (id, _) = open(&sample(3, false));
    edit(id, json!([
        { "op": "addField", "type": "text", "name": "a", "page": 0, "rect": [300, 50, 100, 20] },
        { "op": "addField", "type": "text", "name": "b", "page": 0, "rect": [50, 200, 100, 20] },
        { "op": "addField", "type": "text", "name": "c", "page": 0, "rect": [50, 52, 100, 20] },
        { "op": "tabOrder", "by": "row" }
    ]));
    let tabs = |id: u32| ["a", "b", "c"].map(|n| field(id, n)["widgets"][0]["tab"].as_u64().unwrap());
    assert_eq!(tabs(id), [1, 2, 0]);
    edit(id, json!([{ "op": "tabOrder", "by": "column" }]));
    assert_eq!(tabs(id), [2, 1, 0]);
    edit(id, json!([{ "op": "tabOrder", "by": "list", "names": ["b", "a", "c"] }]));
    assert_eq!(tabs(reopened(id)), [1, 0, 2]);
    edit(id, json!([{ "op": "moveField", "name": "a", "rect": [10, 20, 60, 30], "page": 1 }]));
    let a = field(id, "a");
    assert_eq!((&a["widgets"][0]["page"], &a["widgets"][0]["rect"]), (&json!(1), &json!([10.0, 20.0, 60.0, 30.0])));
    edit(id, json!([{ "op": "copyField", "name": "b", "pages": [1, 2] }, { "op": "copyField", "name": "c", "rows": 2, "cols": 2, "dx": 120, "dy": 30 }]));
    let all = call("pdf.fields", json!({ "id": id }));
    assert_eq!(all.as_array().unwrap().len(), 3 + 2 + 3);
    assert_eq!(field(id, "c_2")["widgets"][0]["rect"][0], 170.0);
}

#[test]
fn places_to_fill_in_are_found() {
    let page = json!({ "width": 400, "height": 300, "ops": [
        { "op": "line", "x1": 80, "y1": 52, "x2": 260, "y2": 52, "w": 0.7, "color": "#000" },
        { "op": "rect", "x": 30, "y": 80, "w": 11, "h": 11, "stroke": "#000", "line": 0.8 },
        { "op": "line", "x1": 30, "y1": 120, "x2": 330, "y2": 120, "w": 0.7, "color": "#000" },
        { "op": "line", "x1": 30, "y1": 145, "x2": 330, "y2": 145, "w": 0.7, "color": "#000" },
        { "op": "line", "x1": 30, "y1": 120, "x2": 30, "y2": 145, "w": 0.7, "color": "#000" },
        { "op": "line", "x1": 130, "y1": 120, "x2": 130, "y2": 145, "w": 0.7, "color": "#000" },
        { "op": "line", "x1": 330, "y1": 120, "x2": 330, "y2": 145, "w": 0.7, "color": "#000" }
    ] });
    let pdf = unb64(&call("pdf.compose", json!({ "pages": [page], "fonts": [{ "faces": [] }], "images": [] })));
    let (id, _) = open(&pdf);
    edit(id, json!([("Name:", 30, 50), ("I agree", 46, 90), ("Address", 36, 137)].iter().map(|w| json!({ "op": "setText", "page": 0, "rect": [w.1, 10, 120], "baseline": w.2, "text": w.0, "size": 12 })).collect::<Vec<_>>()));
    let seen = text(id, 0);
    let found = call("pdf.detectFields", json!({ "id": id }));
    let of = |t: &str| found.as_array().unwrap().iter().filter(|f| f["type"] == t).count();
    assert_eq!((of("text"), of("checkbox")), (2, 1), "{found} on {seen}");
    let names: Vec<&str> = found.as_array().unwrap().iter().map(|f| f["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["Name", "I agree", "Address"], "{found}");
    let ops: Vec<Value> = found.as_array().unwrap().iter().map(|f| { let mut f = f.clone(); f["op"] = json!("addField"); f }).collect();
    edit(id, json!(ops));
    assert_eq!(call("pdf.detectFields", json!({ "id": id })), json!([]), "places with a field are left out");
}

#[test]
fn data_goes_out_and_comes_in() {
    let make = || {
        let (id, _) = open(&sample(1, false));
        edit(id, json!([
            { "op": "addField", "type": "text", "name": "이름", "page": 0, "rect": [50, 50, 100, 20], "multiline": true },
            { "op": "addField", "type": "checkbox", "name": "ok", "page": 0, "rect": [50, 80, 16, 16] },
            { "op": "addField", "type": "list", "name": "l", "page": 0, "rect": [50, 110, 100, 60], "options": ["a", "b", "c"], "multiSelect": true }
        ]));
        id
    };
    let from = make();
    let vals = json!({ "이름": "홍, \"길동\"\n<&>", "ok": true, "l": ["a", "c"] });
    edit(from, json!([{ "op": "setFields", "values": vals }]));
    for f in ["fdf", "xfdf", "json", "csv"] {
        let data = call("pdf.dataExport", json!({ "id": from, "what": "fields", "format": f }));
        let to = make();
        let p = call("pdf.dataRead", json!({ "id": to, "data": data }));
        assert_eq!((p["values"].as_object().unwrap().len(), &p["unknown"]), (3, &json!([])), "{f}: {p}");
        edit(to, json!([{ "op": "importData", "data": data }]));
        for k in ["이름", "ok", "l"] {
            assert_eq!(field(to, k)["value"], field(from, k)["value"], "{f} {k}");
        }
    }
    let data = |f: &str| call("pdf.dataExport", json!({ "id": from, "what": "fields", "format": f }));
    let t = call("pdf.dataCollect", json!({ "files": [{ "name": "1.fdf", "data": data("fdf") }, { "name": "2.pdf", "data": call("pdf.save", json!({ "id": from })) }] }));
    assert_eq!((&t["rows"], &t["fields"]), (&json!(2), &json!(3)));
    assert!(t["csv"].as_str().unwrap().contains("2.pdf"));
}

#[test]
fn notes_go_out_and_come_in() {
    let (from, _) = open(&sample(2, false));
    edit(from, json!([
        { "op": "addAnnot", "annot": { "id": "h1", "page": 0, "type": "highlight", "quads": [[60, 60, 100, 14]], "rect": [60, 60, 100, 14], "color": "#ffee00", "contents": "중요", "author": "A" } },
        { "op": "addAnnot", "annot": { "id": "r1", "page": 0, "type": "text", "rect": [60, 60, 18, 18], "replyTo": "h1", "contents": "answer", "author": "B" } },
        { "op": "addAnnot", "annot": { "id": "i1", "page": 1, "type": "ink", "points": [[[10, 10], [50, 60], [90, 20]]], "color": "#0000ff", "width": 3 } },
        { "op": "addAnnot", "annot": { "id": "p1", "page": 1, "type": "polygon", "points": [[[100, 100], [150, 100], [120, 160]]], "color": "#00aa00", "fill": "#ddffdd" } },
        { "op": "addAnnot", "annot": { "id": "s1", "page": 1, "type": "line", "points": [[[10, 200], [90, 220]]], "color": "#ff0000" } },
        { "op": "addAnnot", "annot": { "id": "f1", "page": 1, "type": "freeText", "rect": [200, 200, 150, 40], "contents": "words", "color": "#112233", "fontSize": 14 } }
    ]));
    let list = |id: u32| call("pdf.annots", json!({ "id": id }));
    for f in ["fdf", "xfdf"] {
        let data = call("pdf.dataExport", json!({ "id": from, "what": "notes", "format": f }));
        let (to, _) = open(&sample(2, false));
        assert_eq!(call("pdf.dataRead", json!({ "id": to, "data": data }))["notes"], 6);
        // Twice: the same notes are not doubled.
        edit(to, json!([{ "op": "importData", "data": data }, { "op": "importData", "data": data }]));
        let (a, b) = (list(from), list(to));
        assert_eq!(b.as_array().unwrap().len(), 6, "{f}: {b}");
        for x in a.as_array().unwrap() {
            let y = b.as_array().unwrap().iter().find(|y| y["id"] == x["id"]).unwrap_or_else(|| panic!("{f}: {} is lost", x["id"]));
            for k in ["type", "page", "color", "fill", "contents", "author", "replyTo", "points", "quads"] {
                assert_eq!(x[k], y[k], "{f}: {k} of {}", x["id"]);
            }
        }
    }
    let csv = String::from_utf8(unb64(&call("pdf.dataExport", json!({ "id": from, "what": "notes", "format": "csv" })))).unwrap();
    assert!(csv.contains("중요") && csv.lines().count() == 7);
}

#[test]
fn a_paragraph_is_set_anew() {
    let (id, _) = open(&sample(2, false));
    edit(id, json!([{ "op": "setText", "page": 0, "rect": [60, 300, 200], "align": "justify", "runs": [
        { "text": "The brisk brown fox ", "size": 12 }, { "text": "jumps over", "size": 12, "bold": true, "color": "#ff0000" }, { "text": " the lazy dog and runs away into the forest.", "size": 12 }] }]));
    let mine = |id: u32| call("pdf.paragraphs", json!({ "id": id, "page": 0 })).as_array().unwrap().iter().find(|p| p["runs"].to_string().contains("brisk") || p["runs"].to_string().contains("slow")).cloned().expect("the paragraph");
    let p = mine(id);
    assert!(p["lines"].as_array().unwrap().len() >= 3, "{p}");
    assert_eq!(p["align"], "justify");
    let bold = p["runs"].as_array().unwrap().iter().find(|r| r["color"] == "#ff0000").expect("the red run");
    assert_eq!((bold["bold"].as_bool(), bold["text"].as_str().unwrap().trim()), (Some(true), "jumps over"));
    let others = text(id, 0).replace(char::is_whitespace, "").len();
    edit(id, json!([{ "op": "setText", "page": 0, "rect": p["rect"], "baseline": p["baseline"], "pitch": p["pitch"], "erase": p["lines"], "runs": [{ "text": "The slow fox", "size": 12 }] }]));
    let t = text(id, 0);
    assert!(t.contains("The slow fox") && !t.contains("brisk") && !t.contains("forest"), "{t}");
    assert!(t.replace(char::is_whitespace, "").len() < others);
    assert_eq!(mine(id)["baseline"], p["baseline"]);
}

#[test]
fn pictures_come_out_as_files() {
    let png = unb64(&json!("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=="));
    let (id, _) = open(&sample(2, false));
    edit(id, json!([{ "op": "addImage", "page": 1, "rect": [50, 50, 80, 80], "data": b64(&png), "kind": "png" }]));
    let l = call("pdf.pictures", json!({ "id": id }));
    let mine = l.as_array().unwrap().iter().find(|p| p["page"] == 1).expect("the picture");
    let f = call("pdf.picture", json!({ "id": id, "page": 1, "name": mine["name"] }));
    assert_eq!(f["kind"], "png");
    assert_eq!(&unb64(&f["data"])[1..4], b"PNG");
}

#[test]
fn a_file_without_structure_is_put_together() {
    let mut b = sample(2, false);
    let at = b.windows(4).rposition(|w| w == b"xref").unwrap();
    b.truncate(at);
    // An object number inside a string must not fool it.
    b.extend_from_slice(b"\n900 0 obj (998 0 obj <</Type /Catalog>> endobj) endobj\n");
    let (id, d) = open(&b);
    assert_eq!(d["pages"].as_array().unwrap().len(), 2);
    assert!(!text(id, 0).trim().is_empty());
}

/// A form with a second description of its values (XFA): opening keeps it, filling a field takes the old values out.
#[test]
fn the_second_form_goes_when_a_field_is_filled() {
    let pdf = b"%PDF-1.7
1 0 obj <</Type /Catalog /Pages 2 0 R /AcroForm 4 0 R>> endobj
2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj
3 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Annots [5 0 R]>> endobj
4 0 obj <</Fields [5 0 R] /DA (/Helv 0 Tf 0 g) /XFA (<xdp>old value</xdp>)>> endobj
5 0 obj <</Type /Annot /Subtype /Widget /FT /Tx /T (who) /V (old) /Rect [20 20 200 40] /P 3 0 R>> endobj
trailer <</Root 1 0 R /Size 6>>
%%EOF
";
    let (id, _) = open(pdf);
    let holds = |id: u32, w: &str| String::from_utf8_lossy(&unb64(&call("pdf.save", json!({ "id": id })))).contains(w);
    assert!(holds(id, "/XFA"));
    edit(id, json!([{ "op": "setFields", "values": { "who": "new" } }]));
    assert!(!holds(id, "/XFA"));
    assert_eq!(field(reopened(id), "who")["value"], "new");
}
