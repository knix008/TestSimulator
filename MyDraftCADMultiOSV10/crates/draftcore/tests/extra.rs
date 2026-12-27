//! The tools of extra.rs, places from two others, own coordinates, named looks of dimensions, JWW.
use draftcore::api::App;
use draftcore::geom::*;
use draftcore::model::*;
use draftcore::session::Session;
use serde_json::{json, Value};
use std::f64::consts::PI;

fn drawn(script: &str) -> Session {
    let mut s = Session::default();
    s.script(script).unwrap_or_else(|e| panic!("{script}\nline {}: {}", e.0, e.1 .1));
    s
}
fn all(script: &str) -> Vec<Shape> {
    drawn(script).doc.entities.iter().map(|e| e.shape.clone()).collect()
}
fn last(script: &str) -> Shape {
    all(script).pop().unwrap_or_else(|| panic!("nothing: {script}"))
}
fn on(s: &Shape, p: P) -> bool {
    s.curves().iter().map(|c| c.distance(p)).fold(f64::INFINITY, f64::min) < 1e-5
}
fn length(s: &Shape) -> f64 {
    s.curves().iter().map(Curve::length).sum()
}
fn app(script: &str) -> App {
    let mut a = App::default();
    a.ask(json!({ "do": "script", "text": script })).unwrap();
    a
}
fn ask(a: &mut App, q: Value) -> Value {
    a.ask(q.clone()).unwrap_or_else(|e| panic!("{q}: {e}"))
}

#[test]
fn parabolas_by_points_and_by_directrix() {
    // y = x²/10, and the same turned: every other point of it has to lie on what is drawn.
    for turn in [0.0, 0.4, 2.0] {
        let t = Map::turn(P(3.0, 4.0), turn);
        let at = |x: f64| t.at(P(x, x * x / 10.0));
        let q: Vec<String> = [-20.0, -5.0, 8.0, 20.0].iter().map(|x| { let p = at(*x); format!("{},{}", p.0, p.1) }).collect();
        let s = last(&format!("pb4;{}", q.join(";")));
        for x in [-15.0, 0.0, 3.0, 19.0] { assert!(on(&s, at(x)), "turned {turn}, at {x}") }
    }
    assert!(Session::default().script("pb4;0,0;10,0;5,8;5,3").is_err(), "a point inside the triangle of the others");
    // Focus 0,5 and directrix y = -5: y = x²/20.
    let s = last("li;-50,-5;50,-5;;k;pbfd;0,5;0,-5;-20,0;10,0");
    for x in [-20.0f64, -7.0, 0.0, 10.0] { assert!(on(&s, P(x, x * x / 20.0)), "{x}") }
    assert!(!on(&s, P(12.0, 7.2)));
    assert!(Session::default().script("li;-50,0;50,0;;k;pbfd;0,0;0,0;1,1;2,2").is_err());
}
#[test]
fn splines_change_point_by_point() {
    let points = |s: &Shape| match s { Shape::Fit { points, .. } | Shape::Spline { points, .. } => points.clone(), _ => panic!("{s:?}") };
    let fit = "stp;0,0;10,10;20,0;;k;";
    let s = last(&format!("{fit}spa;15,7;16,9"));
    assert_eq!(points(&s), [P(0.0, 0.0), P(10.0, 10.0), P(16.0, 9.0), P(20.0, 0.0)]);
    assert!(on(&s, P(16.0, 9.0)));
    assert_eq!(points(&last(&format!("{fit}spd;10,10"))), [P(0.0, 0.0), P(20.0, 0.0)]);
    assert_eq!(points(&last(&format!("{fit}spp;20,0;30,5;40,0;"))).len(), 5);
    assert_eq!(points(&last(&format!("{fit}spp;0,0;-10,5;")))[0], P(-10.0, 5.0), "at the beginning too");
    let s = last("spl;0,0;10,10;20,0;30,10;;k;spa;5,5;5,20");
    assert_eq!(points(&s)[1], P(5.0, 20.0));
    assert!(Session::default().script("spl;0,0;10,10;20,0;30,10;;k;spd;0,0").is_err(), "a cubic needs four");
    assert!(Session::default().script("li;0,0;9,9;;k;spd;0,0").is_err());
}
#[test]
fn segments_become_arcs_and_lines() {
    let s = last("pl;0,0;20,0;20,20;;k;psa;10,0;10,-10");
    assert!(on(&s, P(10.0, -10.0)) && (length(&s) - (10.0 * PI + 20.0)).abs() < 1e-6, "a half circle and a line");
    let t = last("pl;0,0;20,0;20,20;;k;psa;10,0;10,-10;k;psl;10,-10");
    assert!((length(&t) - 40.0).abs() < 1e-9);
    let s = last("pl;0,0;20,0;20,20;;k;psa;10,0;10,-10;k;sa;pal;reach=0.01;");
    let Shape::Poly { nodes, .. } = &s else { panic!() };
    assert!(nodes.len() > 20 && nodes.iter().all(|n| n.bulge == 0.0));
    let l = length(&s);
    assert!(l < 10.0 * PI + 20.0 && l > 10.0 * PI + 19.9, "{l}");
}
#[test]
fn gaps_boxes_stairs_and_whole_circles() {
    let v = all("li;0,0;50,0;;k;gap;size=10;20,0");
    let ends: Vec<f64> = v.iter().flat_map(|s| s.curves()).flat_map(|c| [c.start().0, c.end().0]).collect();
    assert!(ends.len() == 4 && ends.iter().zip([0.0, 15.0, 25.0, 50.0]).all(|(a, b)| (a - b).abs() < 1e-9), "{v:?}");
    let v = all("ci;0,0;10,0;k;gap;size=5;0,10");
    assert!(v.len() == 1 && (length(&v[0]) - (20.0 * PI - 5.0)).abs() < 1e-6 && !on(&v[0], P(0.0, 10.0)) && on(&v[0], P(0.0, -10.0)));
    let v = all("rec;0,0;50,30;k;gap;size=10;25,0");
    assert!((v.iter().map(length).sum::<f64>() - 150.0).abs() < 1e-6, "{v:?}");
    assert!(Session::default().script("li;0,0;5,0;;k;gap;size=10;2,0").is_err());
    let s = last("steps;0,0;10,5;30,20;");
    let Shape::Poly { nodes, .. } = &s else { panic!() };
    assert_eq!(nodes.iter().map(|n| n.p).collect::<Vec<_>>(), [P(0.0, 0.0), P(10.0, 0.0), P(10.0, 20.0)]);
    assert_eq!(all("steps;poly=0;first=v;0,0;0,5;30,20;").len(), 2);
    assert_eq!(last("ar;0,0;10,10;20,0;k;arccircle;more=2;10,10"), Shape::Circle { c: P(10.0, 0.0), r: 12.0 });
    let b = last("ci;0,0;10,0;k;sa;bbox;over=5;").bounds(&Doc::default());
    assert!(b.min.dist(P(-15.0, -15.0)) < 1e-9 && b.max.dist(P(15.0, 15.0)) < 1e-9);
}
#[test]
fn copies_go_beside_and_onto_points() {
    let v = all("ci;0,0;5,0;k;sa;dup;dx=20;dy=10;copies=2;");
    assert_eq!(v[1..], [Shape::Circle { c: P(20.0, 10.0), r: 5.0 }, Shape::Circle { c: P(40.0, 20.0), r: 5.0 }]);
    let mut s = drawn("ci;0,0;5,0;k;sa;cb;0,0;k;tn;po;100,0;200,50;k");
    s.select("points", None);
    assert_eq!(s.selection.len(), 2);
    s.script("ptm;scale=2;").unwrap();
    let c: Vec<P> = s.doc.entities.iter().filter_map(|e| if let Shape::Circle { c, r } = e.shape { (r == 10.0).then_some(c) } else { None }).collect();
    assert_eq!(c, [P(100.0, 0.0), P(200.0, 50.0)]);
    assert!(s.undo() && s.doc.entities.len() == 3, "one step");
}
#[test]
fn an_area_takes_out_what_lies_in_it() {
    let base = "ci;0,0;5,0;k;li;0,0;50,0;;k;po;2,2;k;ci;100,0;5;k;";
    assert_eq!(all(&format!("{base}era;-10,-10;10,-10;10,10;-10,10;")).len(), 2, "the line only begins in it");
    let left = all(&format!("{base}era;touch=1;-10,-10;10,-10;10,10;-10,10;"));
    assert_eq!(left, [Shape::Circle { c: P(100.0, 0.0), r: 5.0 }]);
    assert!(Session::default().script("ci;0,0;5;k;era;50,50;60,50;60,60;").is_err());
}
#[test]
fn a_pen_is_taken_from_an_entity() {
    let mut s = Session::default();
    s.design(&["layer Walls color=#ff0000 width=0.5".into(), "pen color=#00ff00".into(), "line; 0,0; 50,0".into()]).unwrap();
    s.script("takepen;25,0;k").unwrap();
    assert_eq!((s.doc.pen.color.as_deref(), s.doc.pen.width, s.doc.current.as_str()), (Some("#00ff00"), None, "Walls"));
    s.script("takepen;real=1;layer=0;25,0;k").unwrap();
    assert_eq!((s.doc.pen.width, s.doc.pen.line.as_deref()), (Some(0.5), Some("continuous")));
}
#[test]
fn a_point_is_inside_or_not() {
    let told = |p: &str| drawn(&format!("rec;0,0;50,30;k;ci;25,15;5;k;sa;inside;{p}")).told[0].2.clone();
    assert!(told("5,5").contains("inside") && told("25,15").contains("outside") && told("60,5").contains("outside") && told("0,10").contains("on the line"));
}
#[test]
fn places_come_from_two_others() {
    assert_eq!(last("cc;radius=3;m2p;0,0;10,20"), Shape::Circle { c: P(5.0, 10.0), r: 3.0 });
    // The two lines would meet at 20,20.
    let two = "li;0,0;10,10;;k;li;40,0;30,10;;k;";
    let Shape::Circle { c, .. } = last(&format!("{two}cc;xx;5,5;35,5")) else { panic!() };
    assert!(c.dist(P(20.0, 20.0)) < 1e-9, "{c:?}");
    let mut s = drawn("li;0,0;10,0;;k;li;0,5;10,5;;k;cc;xx;5,0");
    assert!(s.state()["run"]["aid"] == "cross" && s.script("5,5").is_err(), "parallel");
    s.cancel();
    assert!(s.state()["run"]["aid"].is_null() && s.tool().is_some(), "first the aid is given up, then the tool");
    let mut s = Session::default();
    assert!(s.script("m2p").is_err(), "nothing asks for a point");
    s.script("cc;m2p;0,0").unwrap();
    assert!(s.preview(P(10.0, 0.0), 1.0)[0].shape == Shape::Circle { c: P(5.0, 0.0), r: 10.0 });
    s.undo();
    s.script("2,0;4,0").unwrap();
    assert!(matches!(s.doc.entities[0].shape, Shape::Circle { c, .. } if c == P(3.0, 0.0)));
}
#[test]
fn doubles_are_selected() {
    let mut s = drawn("li;0,0;50,0;;k;li;50,0;0,0;;k;ci;0,0;5;k;ci;0,0;5;k;ci;0,0;5;k;ci;1,0;5;k;po;3,3;3,3;k");
    let n = s.doc.entities.len();
    s.select("double", None);
    assert_eq!(s.selection[..3], [2, 4, 5], "all but the first of each");
    assert!(s.selection.len() == 3 + n - 7, "{:?}", s.selection);
}
#[test]
fn own_coordinates_are_used_everywhere() {
    let mut s = drawn("ucs;name=A;100,50;100,60;k;li;0,0;10,0;@0,5;;k");
    let near = |a: P, b: P| assert!(a.dist(b) < 1e-9, "{a:?} is not {b:?}");
    let c: Vec<Curve> = s.doc.entities.iter().flat_map(|e| e.shape.curves()).collect();
    near(c[0].start(), P(100.0, 50.0));
    near(c[0].end(), P(100.0, 60.0));
    near(c[1].end(), P(95.0, 60.0));
    s.script("id;100,50").unwrap();
    s.script("hor;length=20;0,0;k").unwrap();
    near(s.doc.entities.last().unwrap().shape.curves()[0].end(), P(100.0, 70.0));
    s.script("rectsize;width=30;height=10;0,0;k").unwrap();
    let b = s.doc.entities.last().unwrap().shape.bounds(&s.doc);
    near(b.min, P(90.0, 50.0));
    near(b.max, P(100.0, 80.0));
    s.script("id;7,3").unwrap();
    assert!(s.told[0].2.starts_with('7') && s.told[1].2.starts_with('3'), "{:?}", s.told);
    assert!(s.script("dor;0,0;5,5").is_err());
    s.stop();
    // The grid and a held direction follow.
    s.snap = draftcore::session::Snap { grid: true, end: false, middle: false, center: false, cross: false, ..Default::default() };
    s.start("line").unwrap();
    near(s.snapped(P(91.0, 69.0), 0.1).0, P(90.0, 70.0));
    s.snap.grid = false;
    s.snap.hold = "h".into();
    s.script("0,0").unwrap();
    near(s.snapped(P(103.0, 77.0), 0.1).0, P(100.0, 77.0));
    s.script("k;wcs;po;1,2").unwrap();
    assert_eq!(s.doc.entities.last().unwrap().shape, Shape::Point { p: P(1.0, 2.0) });
    // A design is written in the coordinates of the drawing, and leaves the others in use.
    s.use_frame("A").unwrap();
    s.design(&["ci; 0,0; 5".into()]).unwrap();
    assert!(s.doc.frame == "A" && s.doc.entities.last().unwrap().shape == Shape::Circle { c: P(0.0, 0.0), r: 5.0 });
    assert!(s.use_frame("B").is_err());
    let mut a = App::default();
    let text = serde_json::to_string(&s.doc).unwrap();
    ask(&mut a, json!({ "do": "open", "text": text }));
    assert_eq!(ask(&mut a, json!({ "do": "state" }))["frame"], "A");
    ask(&mut a, json!({ "do": "set_doc", "unit": "cm", "convert": true }));
    assert_eq!(ask(&mut a, json!({ "do": "doc" }))["frames"]["A"][0], 10.0);
    assert_eq!(ask(&mut a, json!({ "do": "frame", "drop": "A" }))["frame"], "");
}
#[test]
fn dimensions_have_looks_by_name() {
    let mut a = app("dh;0,0;50,0;25,10;k");
    let d = ask(&mut a, json!({ "do": "doc" }));
    let mut small = d["dims"].clone();
    small["decimals"] = json!(3);
    small["trim_zeros"] = json!(false);
    small["text"] = json!(1.8);
    assert!(a.ask(json!({ "do": "set_doc", "styles": { "Standard": small } })).is_err());
    ask(&mut a, json!({ "do": "set_doc", "styles": { "small": small }, "style": "small" }));
    ask(&mut a, json!({ "do": "script", "text": "dh;0,0;50,0;25,20;k" }));
    let label = |a: &mut App, id: u32| { ask(a, json!({ "do": "choose", "ids": [id] })); ask(a, json!({ "do": "props" }))["entities"][0]["label"].clone() };
    assert_eq!((label(&mut a, 1), label(&mut a, 2)), (json!("50"), json!("50.000")));
    ask(&mut a, json!({ "do": "set_doc", "styles": { "fine": small }, "style": "fine", "renamed": [["small", "fine"]] }));
    assert_eq!(label(&mut a, 2), "50.000", "its look was only renamed");
    let f = ask(&mut a, json!({ "do": "save", "kind": "dxf" }));
    ask(&mut a, json!({ "do": "open", "text": f }));
    assert_eq!((label(&mut a, 1), label(&mut a, 2)), (json!("50"), json!("50.000")), "by way of DXF");
    let d = ask(&mut a, json!({ "do": "doc" }));
    assert!(d["style"] == "fine" && d["styles"]["fine"]["text"] == 1.8);
    ask(&mut a, json!({ "do": "set_doc", "styles": {} }));
    assert_eq!(label(&mut a, 2), "50");
}
#[test]
fn a_part_of_a_drawing_becomes_a_file() {
    let mut a = app("ci;0,0;5;k");
    ask(&mut a, json!({ "do": "layer_add", "layer": { "name": "B", "color": "#ff0000", "width": 0.5, "line": "dash" } }));
    ask(&mut a, json!({ "do": "script", "text": "li;0,0;50,0;;k;li;0,9;50,9;;k" }));
    let count = |a: &mut App, q: Value| -> (usize, usize) { let t = ask(a, q); let d: Doc = serde_json::from_str(t.as_str().unwrap()).unwrap(); (d.entities.len(), d.layers.len()) };
    assert_eq!(count(&mut a, json!({ "do": "save_part", "what": "layers", "layers": ["B"] })), (2, 1));
    ask(&mut a, json!({ "do": "choose", "ids": [1] }));
    assert_eq!(count(&mut a, json!({ "do": "save_part", "what": "selected" })), (1, 1));
    ask(&mut a, json!({ "do": "layer_set", "name": "B", "layer": { "name": "B", "color": "#ff0000", "width": 0.5, "line": "dash", "shown": false } }));
    assert_eq!(count(&mut a, json!({ "do": "save_part", "what": "shown" })), (1, 1));
    ask(&mut a, json!({ "do": "choose", "ids": [] }));
    assert!(a.ask(json!({ "do": "save_part", "what": "selected" })).is_err());
}
#[test]
fn points_leave_and_come_back() {
    let mut a = app("po;1.25,-3;0.1,1e-7;k;li;5,5;9,9;;k");
    let t = ask(&mut a, json!({ "do": "points_out" }));
    assert_eq!(t.as_str().unwrap().lines().count(), 2);
    assert_eq!(ask(&mut a, json!({ "do": "points_out", "nodes": true })).as_str().unwrap().lines().count(), 4);
    let mut b = App::default();
    assert_eq!(ask(&mut b, json!({ "do": "points", "text": t })), 2);
    assert_eq!(ask(&mut b, json!({ "do": "points_out" })), t, "not a digit is lost");
}

fn jww(name: &str) -> (Doc, Value) {
    let f = format!("{}/tests/data/jww/{name}.jww", env!("CARGO_MANIFEST_DIR"));
    draftcore::api::open(&std::fs::read(&f).unwrap()).unwrap_or_else(|e| panic!("{name}: {}", e.1))
}
#[test]
fn jww_drawings_are_read() {
    let kinds = |d: &Doc| { let mut m = std::collections::BTreeMap::new(); for e in &d.entities { *m.entry(e.shape.name()).or_insert(0) += 1 } m };
    let (d, _) = jww("geometry");
    let k = kinds(&d);
    assert_eq!((k["arc"], k["circle"], k["ellipse"], k["line"], k["point"], k["text"], k["hatch"] + k["solid"]), (1, 1, 1, 3, 1, 1, 2), "{k:?}");
    let (d, _) = jww("blocks");
    assert_eq!((d.blocks.len(), kinds(&d)["insert"], kinds(&d)["line"]), (2, 2, 2));
    let (d, _) = jww("unicode");
    assert!(d.entities.iter().any(|e| matches!(&e.shape, Shape::Text(t) if t.text.contains("日本語"))));
    // Layer groups have scales of their own; everything arrives at its real size.
    let (d, _) = jww("scales");
    assert!((d.bounds().size().0 - 6000.0).abs() < 1e-6 && (d.bounds().size().1 - 4000.0).abs() < 1e-6, "{:?}", d.bounds());
    let (d, _) = jww("plan");
    assert!(d.layers.iter().any(|l| l.name.contains("壁")) && d.paper.name == "A3" && d.paper.scale == 50.0, "{:?} {:?}", d.layers, d.paper);
    let (d, lost) = jww("full");
    assert!(lost["IMAGE"] == 1 && d.entities.iter().any(|e| matches!(&e.shape, Shape::Text(t) if (t.angle - PI / 4.0).abs() < 1e-6)));
    let (d, _) = jww("dims");
    assert!(d.bounds().size().1 < 10_000.0 && kinds(&d)["text"] > 10, "settings kept as texts are left out");
    assert!(d.entities.iter().any(|e| matches!(&e.shape, Shape::Text(t) if t.text == "1,000")));
}
#[test]
fn broken_jww_files_are_refused() {
    let data = std::fs::read(format!("{}/tests/data/jww/full.jww", env!("CARGO_MANIFEST_DIR"))).unwrap();
    assert!(draftcore::api::open(b"JwwData.").is_err());
    // Cut anywhere, or with wrong bytes in it: an error or a drawing, never a crash.
    for n in (0..data.len()).step_by(97) { let _ = draftcore::api::open(&data[..n.max(8)]); }
    let from = data.windows(5).position(|w| w == b"CData").unwrap();
    assert!(draftcore::api::open(&data[..from + 200]).is_err());
    for i in (from..data.len()).step_by(3) { let mut d = data.clone(); d[i] ^= 0xff; let _ = draftcore::api::open(&d); }
}
