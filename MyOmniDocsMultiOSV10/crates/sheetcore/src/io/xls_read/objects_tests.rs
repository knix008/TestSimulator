//! Shapes, controls and linked pictures written and read by the records alone, and read from records of other programs.

use crate::io::{ods, xls_read, xls_tests::check_structure, xls_write};
use crate::misc::{Camera, Control};
use crate::model::Sheet;
use crate::shapes::{tests as kinds, Shape};
use crate::Workbook;
use serde_json::{json, Value as Json};

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

fn book(shapes: Json) -> Workbook {
    let mut wb = Workbook::new("en");
    wb.set_input(0, 0, 0, "10").unwrap();
    crate::ops::apply(&mut wb, &[json!({ "op": "shapes", "sheet": 0, "set": shapes })]).unwrap();
    wb
}

/// The first sheet as the records say it.
fn plain(wb: &Workbook) -> Sheet {
    let bytes = xls_write::write(wb).unwrap();
    check_structure(&bytes);
    Sheet::clone(&xls_read::read_plain(&bytes).unwrap().doc.sheets[0])
}

fn near(a: &Shape, b: &Shape) -> bool {
    [(a.el.x, b.el.x), (a.el.y, b.el.y), (a.el.w, b.el.w), (a.el.h, b.el.h)].iter().all(|(p, q)| (p - q).abs() < 0.6)
}

#[test]
fn every_kind_of_shape_is_a_drawing_shape() {
    let mut wb = book(json!([]));
    kinds::add_all(&mut wb);
    let s = plain(&wb);
    let was = &wb.doc.sheets[0].shapes;
    let kinds: Vec<&str> = s.shapes.iter().map(|s| s.el.kind.as_str()).collect();
    assert_eq!(kinds, ["shape", "shape", "line", "text", "group", "text", "wordart", "group"]);
    for (a, b) in was.iter().zip(&s.shapes) {
        assert!(near(a, b), "{:?}\n{:?}", a.el, b.el);
        assert_eq!((&a.el.name, &a.el.alt, &a.anchor, &a.text_link), (&b.el.name, &b.el.alt, &b.anchor, &b.text_link));
        assert_eq!((a.no_print, a.unlocked, a.el.rot, a.el.flip_h), (b.no_print, b.unlocked, b.el.rot, b.el.flip_h));
    }
    let (a, b) = (&was[0].el, &s.shapes[0].el);
    assert_eq!((&a.fill, &a.line, &a.shadow, &a.shape, &a.adj), (&b.fill, &b.line, &b.shadow, &b.shape, &b.adj));
    let (x, y) = (a.text.as_ref().unwrap(), b.text.as_ref().unwrap());
    assert_eq!((&x.v_align, &x.insets, &x.paragraphs[0].align), (&y.v_align, &y.insets, &y.paragraphs[0].align));
    assert_eq!(x.paragraphs[0].runs, y.paragraphs[0].runs);
    // The connector holds on to the same sides of the two shapes.
    let c = s.shapes[2].el.conn.as_ref().unwrap();
    let (from, to) = (c.start.as_ref().unwrap(), c.end.as_ref().unwrap());
    assert_eq!((&from.id, from.site, &to.id, to.site), (&s.shapes[0].el.id, 3, &s.shapes[1].el.id, 1));
    // What is in a group keeps its place in it.
    for (a, b) in was[4].el.children.iter().zip(&s.shapes[4].el.children) {
        assert!((a.x - b.x).abs() < 0.6 && (a.w - b.w).abs() < 0.6 && a.shape == b.shape && a.fill == b.fill, "{a:?}\n{b:?}");
    }
    let art = s.shapes[6].el.art.as_ref().unwrap();
    assert_eq!((&art["text"], &art["font"], &art["bold"], &art["fill"]["color"]), (&json!("Sale"), &json!("Arial"), &json!(true), &json!("#c00000")));
    // The picture with its looks.
    let (a, b) = (&wb.doc.sheets[0].images[0], &s.images[0]);
    assert_eq!(s.images.len(), 1);
    for k in ["crop", "rot", "bright", "contrast", "line", "alt"] {
        assert_eq!(a.extra.get(k), b.extra.get(k), "{k}");
    }
    assert!((a.x - b.x).abs() < 1.0 && (a.h - b.h).abs() < 1.0 && a.src == b.src);
    // Saving what was read gives the same again.
    let mut again = Workbook::from_doc(wb.doc.clone(), wb.styles.clone(), "en");
    (again.doc.sheet_mut(0).shapes, again.doc.sheet_mut(0).images) = (s.shapes.clone(), s.images.clone());
    let t = plain(&again);
    assert_eq!(t.shapes.len(), s.shapes.len());
    for (a, b) in s.shapes.iter().zip(&t.shapes) {
        assert!(near(a, b), "{:?}\n{:?}", a.el, b.el);
        assert_eq!((&a.el.text, &a.el.conn, &a.el.art, &a.el.fill, &a.el.line), (&b.el.text, &b.el.conn, &b.el.art, &b.el.fill, &b.el.line));
    }
}

#[test]
fn looks_of_shapes_come_back() {
    let stops = json!([{ "pos": 0.0, "color": "#ff0000", "alpha": 1.0 }, { "pos": 1.0, "color": "#0000ff", "alpha": 1.0 }]);
    let three = json!([{ "pos": 0.0, "color": "#ff0000", "alpha": 1.0 }, { "pos": 0.3, "color": "#00ff00", "alpha": 1.0 }, { "pos": 1.0, "color": "#0000ff", "alpha": 1.0 }]);
    let fills = [
        json!({ "type": "none" }),
        json!({ "type": "solid", "color": "#123456", "alpha": 0.5 }),
        json!({ "type": "gradient", "stops": stops, "angle": 45.0, "radial": false }),
        json!({ "type": "gradient", "stops": stops, "angle": 0.0, "radial": false }),
        json!({ "type": "gradient", "stops": three, "angle": 90.0, "radial": false }),
        json!({ "type": "gradient", "stops": stops, "angle": 90.0, "radial": true }),
        json!({ "type": "image", "src": PNG }),
        json!({ "type": "image", "src": PNG, "fit": "tile" }),
    ];
    let dashes = ["solid", "dash", "dot", "dashDot", "longDash", "longDashDot"];
    let list: Vec<Json> = (0..8)
        .map(|i| {
            json!({ "id": format!("s{i}"), "type": "shape", "shape": "rect", "x": 20.0 + i as f64 * 60.0, "y": 20.0, "w": 40.0, "h": 30.0, "rot": ([0.0, 30.0, 90.0, 200.0][i % 4]), "flipV": i % 3 == 1, "fill": fills[i], "line": { "color": "#336699", "width": 0.5 + i as f64, "dash": dashes[i % 6] },
                "link": (["https://example.com/a?b=1", "#Sheet1!B2", "", "mailto:a@b.c"][i % 4]),
                "text": { "vAlign": (["top", "middle", "bottom"][i % 3]), "insets": [1.0, 2.0, 3.0, 4.0], "wrap": i % 2 == 0, "vertical": i == 5, "autofit": if i == 3 { "resize" } else { "none" },
                    "paragraphs": [{ "align": (["left", "center", "right", "justify"][i % 4]), "runs": [{ "text": "굵게 ", "size": 12.0, "font": "Arial", "bold": true, "color": "#ff0000" }, { "text": "plain", "size": 9.0, "font": "Arial", "color": "#000000" }] }, { "align": (["left", "center", "right", "justify"][i % 4]), "runs": [{ "text": "둘째 줄", "size": 9.0, "font": "Arial", "italic": true, "underline": true, "color": "#000000" }] }] } })
        })
        .collect();
    let wb = book(Json::Array(list));
    let s = plain(&wb);
    for (a, b) in wb.doc.sheets[0].shapes.iter().zip(&s.shapes) {
        assert!(near(a, b), "{:?}\n{:?}", a.el, b.el);
        assert_eq!((&a.el.fill, &a.el.line), (&b.el.fill, &b.el.line), "{}", a.el.id);
        assert_eq!((a.el.rot, a.el.flip_v), (b.el.rot, b.el.flip_v), "{}", a.el.id);
        assert_eq!(a.el.link.as_deref().filter(|l| !l.is_empty()), b.el.link.as_deref());
        assert_eq!(a.el.text, b.el.text, "{}", a.el.id);
    }
}

#[test]
fn every_preset_and_free_outlines_come_back() {
    let mut list = Vec::new();
    for (i, (_, name)) in slidecore::ppt::SHAPE_TYPES.iter().enumerate() {
        list.push(json!({ "id": format!("s{i}"), "type": "shape", "shape": name, "x": 10.0 + (i % 20) as f64 * 45.0, "y": 10.0 + (i / 20) as f64 * 45.0, "w": 40.0, "h": 30.0 }));
    }
    list.push(json!({ "id": "free", "type": "shape", "x": 10.0, "y": 400.0, "w": 100.0, "h": 50.0, "custom": { "w": 100.0, "h": 50.0, "path": "M 0 0 L 100 0 C 100 20 80 50 50 50 Q 0 50 0 25 Z" } }));
    // A preset that is newer than the records.
    list.push(json!({ "id": "new", "type": "shape", "shape": "gear6", "x": 200.0, "y": 400.0, "w": 60.0, "h": 60.0 }));
    for k in ["line", "straightConnector1", "bentConnector2", "bentConnector3", "bentConnector5", "curvedConnector3", "curvedConnector4"] {
        list.push(json!({ "id": k, "type": "line", "shape": k, "x": 300.0, "y": 400.0, "w": 60.0, "h": 20.0, "flipH": true, "arrow": { "head": "triangle", "tail": "oval" } }));
    }
    let wb = book(Json::Array(list));
    let s = plain(&wb);
    assert_eq!(s.shapes.len(), wb.doc.sheets[0].shapes.len());
    for (a, b) in wb.doc.sheets[0].shapes.iter().zip(&s.shapes) {
        assert!(near(a, b), "{:?}\n{:?}", a.el, b.el);
        match a.el.id.as_str() {
            "free" | "new" => {
                let c = b.el.custom.as_ref().expect("an outline");
                assert!(c.path.starts_with('M') && c.path.ends_with('Z'), "{c:?}");
                if a.el.id == "free" {
                    assert!(c.path.contains("C 21600 8640 17280 21600 10800 21600"), "{c:?}");
                }
            }
            _ if a.el.shape.as_deref() == Some("trapezoid") => assert!(b.el.custom.is_some() || b.el.shape == a.el.shape),
            _ => assert_eq!((&a.el.kind, &a.el.shape, &a.el.adj, &a.el.custom, a.el.flip_h, &a.el.arrow), (&b.el.kind, &b.el.shape, &b.el.adj, &b.el.custom, b.el.flip_h, &b.el.arrow)),
        }
    }
}

fn controls() -> Json {
    json!([
        { "id": "k1", "kind": "button", "x": 10, "y": 10, "w": 90, "h": 24, "caption": "Run 실행", "alt": "starts" },
        { "id": "k2", "kind": "checkbox", "x": 10, "y": 40, "w": 90, "h": 20, "caption": "Check", "link": "$B$1" },
        { "id": "k3", "kind": "option", "x": 10, "y": 70, "w": 90, "h": 20, "caption": "One", "link": "$B$2", "group": "a" },
        { "id": "k4", "kind": "option", "x": 10, "y": 90, "w": 90, "h": 20, "caption": "Two", "link": "$B$2", "group": "a" },
        { "id": "k5", "kind": "dropdown", "x": 10, "y": 120, "w": 90, "h": 22, "link": "$B$3", "range": "Sheet1!$D$1:$D$4", "lines": 5 },
        { "id": "k6", "kind": "listbox", "x": 10, "y": 150, "w": 90, "h": 60, "link": "$B$4", "range": "$D$1:$D$4" },
        { "id": "k7", "kind": "spin", "x": 120, "y": 10, "w": 20, "h": 40, "link": "$B$5", "min": 1, "max": 50, "step": 2 },
        { "id": "k8", "kind": "scroll", "x": 150, "y": 10, "w": 120, "h": 20, "link": "$B$6", "min": 0, "max": 200, "step": 1, "page": 20, "horizontal": true },
        { "id": "k9", "kind": "group", "x": 5, "y": 60, "w": 110, "h": 55, "caption": "Choice" },
        { "id": "k10", "kind": "label", "x": 300, "y": 10, "w": 90, "h": 20, "caption": "Label" }
    ])
}

fn control_book() -> Workbook {
    let mut wb = Workbook::new("en");
    for (r, c, v) in [(0, 1, "TRUE"), (1, 1, "2"), (2, 1, "3"), (3, 1, "1"), (4, 1, "7"), (5, 1, "40"), (0, 3, "a"), (1, 3, "b"), (2, 3, "c"), (3, 3, "d")] {
        wb.set_input(0, r, c, v).unwrap();
    }
    for c in controls().as_array().unwrap() {
        crate::ops::apply(&mut wb, &[json!({ "op": "control", "sheet": 0, "id": c["id"], "control": c })]).unwrap();
    }
    wb
}

#[test]
fn form_controls_come_back_from_the_records() {
    let wb = control_book();
    let s = plain(&wb);
    let (was, now) = (&wb.doc.sheets[0].misc.controls, &s.misc.controls);
    assert_eq!(was.len(), now.len());
    let value = [None, Some(1.0), Some(0.0), Some(1.0), Some(3.0), Some(1.0), Some(7.0), Some(40.0), None, None];
    for ((a, b), v) in was.iter().zip(now).zip(value) {
        assert!((a.x - b.x).abs() < 1.0 && (a.y - b.y).abs() < 1.0 && (a.w - b.w).abs() < 1.0 && (a.h - b.h).abs() < 1.0, "{a:?}\n{b:?}");
        let same = |c: &Control| (c.kind.clone(), c.caption.clone(), c.link.clone(), c.range.clone().map(|r| r.replace("Sheet1!", "")), c.min, c.max, c.step, c.page, c.horizontal.unwrap_or(false), c.alt.clone());
        assert_eq!(same(a), same(b));
        assert_eq!((b.value, b.lines), (v, if b.kind == "dropdown" { a.lines } else { None }), "{b:?}");
    }
    assert!(now[2].group.is_some() && now[2].group == now[3].group);
    assert!(s.shapes.is_empty() && s.images.is_empty());
}

#[test]
fn linked_pictures_are_seen_elsewhere_and_come_back_once() {
    let mut wb = book(json!([]));
    let cam = json!({ "id": "m1", "source": "Sheet1!A1:C2", "x": 200, "y": 40, "w": 120, "h": 40, "alt": "Totals" });
    let im = json!({ "id": "i1", "x": 10, "y": 300, "w": 30, "h": 30, "src": PNG });
    for op in [json!({ "op": "camera", "sheet": 0, "id": "m1", "camera": cam }), json!({ "op": "image", "sheet": 0, "id": "i1", "image": im })] {
        crate::ops::apply(&mut wb, &[op]).unwrap();
    }
    let pics = json!([{ "sheet": 0, "id": "m1", "src": PNG }]);
    let same = |c: &Camera| (c.source == "Sheet1!A1:C2" || c.source == "A1:C2") && c.alt.as_deref() == Some("Totals") && (c.x - 200.0).abs() < 1.0 && (c.w - 120.0).abs() < 1.0;
    let check = |s: &Sheet| {
        assert_eq!((s.misc.cameras.len(), s.images.len()), (1, 1), "{:?}", s.misc.cameras);
        assert!(same(&s.misc.cameras[0]), "{:?}", s.misc.cameras);
    };
    let args = json!({ "cameraPictures": pics });
    let xls = xls_write::write_drawn(&wb, &[], &crate::misc::api::camera_pictures(&args), &[]).unwrap();
    check_structure(&xls);
    check(&xls_read::read_plain(&xls).unwrap().doc.sheets[0]);
    check(&xls_read::read(&xls).unwrap().doc.sheets[0]);
    let ods_file = crate::misc::api::ods_with_cameras(&wb, &args).unwrap();
    check(&ods::read(&ods_file).unwrap().doc.sheets[0]);
    let mut zip = crate::util::ZipIn::open(&ods_file).unwrap();
    let text = zip.text("content.xml").unwrap();
    assert_eq!(text.matches("<draw:image").count(), 2, "both pictures are there for other programs");
    // As another program saves it, without our own attributes: still one linked picture.
    let mut bare = String::new();
    let mut rest = text.as_str();
    while let Some(i) = rest.find(" omni:") {
        let Some(q) = rest[i..].find("=\"") else { break };
        bare.push_str(&rest[..i]);
        let from = i + q + 2;
        rest = &rest[from + rest[from..].find('"').unwrap() + 1..];
    }
    bare.push_str(rest);
    let mut out = crate::util::ZipOut::new();
    for name in zip.names() {
        let data = if name == "content.xml" { bare.clone().into_bytes() } else { zip.bytes(&name).unwrap() };
        out.add(&name, &data, false).unwrap();
    }
    check(&ods::read(&out.finish().unwrap()).unwrap().doc.sheets[0]);
}

/// Some programs write what follows a text box in the drawing as if it were more of the text.
#[test]
fn a_drawing_that_goes_on_after_a_text_is_read() {
    let label = |id: &str, x: f64| json!({ "id": id, "type": "text", "x": x, "y": 10.0, "w": 60.0, "h": 30.0, "text": { "paragraphs": [{ "runs": [{ "text": id, "size": 11.0 }] }] } });
    let mut bytes = xls_write::write(&book(json!([label("one", 10.0), label("two", 100.0), label("three", 200.0)]))).unwrap();
    let stream = crate::io::xls_lite::cfb_stream(&bytes, &["Workbook"]).unwrap();
    let start = bytes.windows(64).position(|w| w == &stream[..64]).unwrap();
    assert_eq!(&bytes[start..start + stream.len()], stream);
    let recs = crate::io::xls_lite::records(&stream);
    let mut changed = 0;
    for pair in recs.windows(2).filter(|p| p[0].1 == 0x003C && p[1].1 == 0x00EC) {
        bytes[start + pair[1].0] = 0x3C;
        changed += 1;
    }
    assert_eq!(changed, 2);
    let s = &xls_read::read_plain(&bytes).unwrap().doc.sheets[0];
    let texts: Vec<String> = s.shapes.iter().map(|s| s.el.plain_text()).collect();
    assert_eq!(texts, ["one", "two", "three"]);
    assert!(s.shapes.iter().all(|s| s.el.text.as_ref().unwrap().paragraphs[0].runs.len() == 1));
}

#[test]
fn writes_samples_of_objects() {
    // With XLS_OUT set, the files an independent reader is tried on.
    let Ok(dir) = std::env::var("XLS_OUT") else { return };
    let mut wb = control_book();
    kinds::add_all(&mut wb);
    std::fs::write(format!("{dir}/objects.xls"), xls_write::write(&wb).unwrap()).unwrap();
}
