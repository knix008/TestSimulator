//! Every tool, driven the way a user drives it: by the command line and by pointing.
use draftcore::geom::*;
use draftcore::model::*;
use draftcore::session::Session;
use draftcore::table::TOOLS;
use serde_json::json;
use std::f64::consts::{PI, TAU};

fn drawn(script: &str) -> Session {
    let mut s = Session::default();
    s.script(script).unwrap_or_else(|e| panic!("{script}\nline {}: {}", e.0, e.1 .1));
    s
}
fn shapes(s: &Session) -> Vec<&Shape> {
    s.doc.entities.iter().map(|e| &e.shape).collect()
}
fn length(s: &Shape) -> f64 {
    s.curves().iter().map(Curve::length).sum()
}
fn total(s: &Session) -> f64 {
    shapes(s).into_iter().map(length).sum()
}
fn near(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-6, "{a} is not {b}");
}
fn circle(s: &Session, i: usize) -> (P, f64) {
    match shapes(s)[i] { Shape::Circle { c, r } => (*c, *r), x => panic!("{x:?}") }
}
fn told(s: &Session, name: &str) -> String {
    s.told.iter().find(|t| t.1 == name).unwrap_or_else(|| panic!("no {name} in {:?}", s.told)).2.clone()
}

#[test]
fn lines() {
    let s = drawn("li;0,0;@10,0;@0,10;@-10,0;c;k");
    assert_eq!(s.doc.entities.len(), 4);
    near(total(&s), 40.0);
    near(total(&drawn("la;angle=30;length=20;5,5")), 20.0);
    assert_eq!(shapes(&drawn("hor;length=20;from=middle;0,0"))[0], &line(P(-10.0, 0.0), P(10.0, 0.0)));
    assert_eq!(shapes(&drawn("ver;length=20;0,0"))[0].curves()[0].end().1.round(), 20.0);
    near(total(&drawn("rec;0,0;30,20")), 100.0);
    near(total(&drawn("rec;corner=round;size=5;0,0;30,20")), 60.0 + 5.0 * TAU);
    near(total(&drawn("rectsize;width=30;height=20;0,0")), 100.0);
    let s = drawn("li;0,0;100,0;;k;o;distance=10;count=3;50,1");
    assert_eq!(shapes(&s)[3], &line(P(0.0, 30.0), P(100.0, 30.0)));
    assert_eq!(shapes(&drawn("li;0,0;100,0;;k;pp;50,0;20,-7"))[1], &line(P(0.0, -7.0), P(100.0, -7.0)));
    let s = drawn("li;0,0;100,0;;0,0;0,100;;k;bi;length=10;50,0;0,50");
    assert!(shapes(&s)[2].curves()[0].end().dist(P::polar(10.0, PI / 4.0)) < 1e-9);
    let s = drawn("ci;0,0;5,0;k;tanpc;13,0;1,5");
    near(length(shapes(&s)[1]), 12.0);
    let s = drawn("ci;0,0;5,0;30,0;35,0;k;tancc;0,5;30,5");
    assert_eq!(shapes(&s)[2], &line(P(0.0, 5.0), P(30.0, 5.0)));
    let s = drawn("li;0,-20;40,-20;;k;ci;10,0;15,0;k;tanortho;length=9;5,-20;15,0");
    assert!(shapes(&s)[2].curves()[0].start().dist(P(15.0, 0.0)) < 1e-9);
    let s = drawn("li;0,0;100,0;;k;perp;length=10;50,0;50,20;k;drop;30,40;50,0");
    assert_eq!(shapes(&s)[2], &line(P(30.0, 40.0), P(30.0, 0.0)));
    near(length(shapes(&s)[1]), 10.0);
    near(total(&drawn("li;0,0;100,0;;k;relangle;angle=45;length=10;50,0;50,20")), 110.0);
    near(total(&drawn("poly;sides=6;0,0;10,0")), 60.0);
    near(total(&drawn("polyct;sides=4;0,0;10,0")), 80.0);
    near(total(&drawn("poly2;sides=5;0,0;10,0")), 50.0);
    assert_eq!(shapes(&drawn("star;sides=5;0,0;0,10"))[0].grips().len(), 10);
    near(total(&drawn("fhl;0,0;1,1;2,1;;")), 2f64.sqrt() + 1.0);
    assert_eq!(drawn("ci;0,0;5,0;k;cross;5,0").doc.entities.len(), 3);
}

#[test]
fn circles_and_arcs() {
    assert_eq!(circle(&drawn("ci;1,1;4,5"), 0), (P(1.0, 1.0), 5.0));
    assert_eq!(circle(&drawn("ci;1,1;7"), 0).1, 7.0, "a number gives the radius");
    assert_eq!(circle(&drawn("cc;radius=3;2,2"), 0), (P(2.0, 2.0), 3.0));
    assert_eq!(circle(&drawn("c2;0,0;10,0"), 0), (P(5.0, 0.0), 5.0));
    assert!(circle(&drawn("c2pr;radius=5;0,0;6,0;3,9"), 0).0.dist(P(3.0, 4.0)) < 1e-9);
    assert!(circle(&drawn("c3;5,0;0,5;-5,0"), 0).0.dist(P(0.0, 0.0)) < 1e-9);
    assert_eq!(circle(&drawn("ci;0,0;5,0;k;cco;5,0;0,8"), 1).1, 8.0);
    let corner = "li;0,0;100,0;;0,0;0,100;;k;";
    assert_eq!(circle(&drawn(&format!("{corner}ctr;radius=10;20,0;0,20")), 2), (P(10.0, 10.0), 10.0));
    let c = circle(&drawn(&format!("{corner}li;100,0;0,100;;k;tan3;40,0;0,40;50,50")), 3);
    near(c.1, 100.0 / (2.0 + 2f64.sqrt()));
    let c = circle(&drawn("li;0,0;100,0;;k;ct2p;50,0;40,20;60,20"), 1);
    near(c.0 .1, c.1);
    let c = circle(&drawn(&format!("{corner}tan2;20,0;0,20;30,30")), 2);
    near(c.0.dist(P(30.0, 30.0)), c.1);
    let c = circle(&drawn("rec;0,0;30,20;k;ic;15,0"), 1);
    near(c.1, 10.0);
    near(total(&drawn("arcc;0,0;10,0;0,5")), 5.0 * PI);
    near(total(&drawn("arcc;reverse;0,0;10,0;0,5")), 15.0 * PI);
    near(total(&drawn("arc;10,0;0,10;-10,0")), 10.0 * PI);
    near(total(&drawn("a2r;radius=5;0,0;10,0")), 5.0 * PI);
    near(total(&drawn("a2a;angle=180;0,0;10,0")), 5.0 * PI);
    near(total(&drawn("a2l;length=12;0,0;10,0")), 12.0);
    near(total(&drawn("a2h;height=5;0,0;10,0")), 5.0 * PI);
    near(length(shapes(&drawn("arc;10,0;0,10;-10,0;k;aco;distance=2;0,10.01"))[1]), 12.0 * PI);
    let s = drawn("li;0,0;10,0;;k;at;9,0;20,10");
    assert_eq!(shapes(&s)[1].curves()[0].tangent(0.0).unit().0.round(), 1.0);
    let s = drawn("li;0,0;10,0;;k;at;by=radius;radius=5;9,0;15,5");
    near(length(shapes(&s)[1]), 2.5 * PI);
}

#[test]
fn curves_and_ellipses() {
    let on = |s: &Session, i: usize, p: P| assert!(shapes(s)[i].distance(&s.doc, p) < 1e-4, "{p:?} is not on {:?}", shapes(s)[i]);
    assert_eq!(drawn("spl;0,0;10,10;20,0;30,10;;").doc.entities.len(), 1);
    let s = drawn("stp;0,0;10,10;20,0;c");
    on(&s, 0, P(10.0, 10.0));
    let s = drawn("el;0,0;10,0;0,4");
    on(&s, 0, P(0.0, 4.0));
    let s = drawn("ea;0,0;10,0;0,5;10,0;0,5");
    near(shapes(&s)[0].curves()[0].end().dist(P(0.0, 5.0)), 0.0);
    on(&drawn("ef;-3,0;3,0;0,4"), 0, P(5.0, 0.0));
    on(&drawn("e4;5,0;0,3;-5,0;3,-2.4"), 0, P(0.0, -3.0));
    on(&drawn("ec3;0,0;4,1;0,3;-3,2"), 0, P(-4.0, -1.0));
    let s = drawn("rec;0,0;30,20;k;ei;15,0;30,10;15,20;0,10");
    on(&s, 1, P(30.0, 10.0));
    let s = drawn("plot;x=t;y=t^2/10;first=0;last=10;steps=20;0,0");
    on(&s, 0, P(10.0, 10.0));
    assert_eq!(drawn("gear;teeth=12;0,0").doc.entities.len(), 2);
}

#[test]
fn polylines() {
    let base = "pl;0,0;10,0;10,10;0,10;;k;";
    near(total(&drawn(base)), 30.0);
    near(total(&drawn("pl;0,0;10,0;10,10;0,10;c")), 40.0);
    near(total(&drawn("pl;0,0;seg=angle;angle=180;10,0;;")), 5.0 * PI);
    near(total(&drawn("pl;0,0;10,0;seg=tangent;10,10;;")), 10.0 + 5.0 * PI);
    near(total(&drawn("pl;0,0;seg=radius;radius=5;10,0;;")), 5.0 * PI);
    let one = |x: &str| { let s = drawn(&format!("{base}{x}")); (shapes(&s)[0].grips().len(), length(shapes(&s)[0])) };
    assert_eq!(one("pna;5,0;5,0"), (5, 30.0));
    assert_eq!(one("pne;0,10;0,0;;"), (5, 40.0));
    assert_eq!(one("pne;0,0;-5,0;;"), (5, 35.0));
    assert_eq!(one("pnd;10,0").0, 3);
    assert_eq!(one("pnb;0,0;0,10"), (2, 10.0));
    assert_eq!(drawn("pl;0,0;10,0;12,5;20,8;20,20;;k;pst;5,0;20,15").doc.entities[0].shape.grips(), vec![P(0.0, 0.0), P(20.0, 0.0), P(20.0, 20.0)]);
    assert_eq!(drawn(&format!("{base}ppa;count=2;distance=1;5,0.01")).doc.entities.len(), 3);
    let s = drawn("li;0,0;10,0;;10,10;10,0;;k;a2a;angle=90;10,10;0,10;k;sa;join;;");
    assert_eq!(s.doc.entities.len(), 1);
    near(total(&s), 20.0 + 10.0 / 2f64.sqrt() * PI / 2.0);
}

#[test]
fn writing_filling_measuring() {
    let s = drawn("point;3,4;k;text;text=Hello;height=3;along=center;0,0;k;mtext;text=one\\ntwo;0,0");
    assert_eq!(s.doc.entities.len(), 3);
    assert!(matches!(shapes(&s)[2], Shape::Text(t) if t.lines().len() == 2));
    let s = drawn("rec;0,0;30,20;k;ci;15,10;5;k;hatch;pattern=brick;2,2");
    assert!(matches!(shapes(&s)[2], Shape::Hatch { loops, pattern, .. } if loops.len() == 2 && pattern == "brick"));
    assert!(matches!(shapes(&drawn("rec;0,0;30,20;k;sa;hs;;"))[1], Shape::Hatch { .. }));
    assert!(matches!(shapes(&drawn("solid;0,0;5,0;5,5;;"))[0], Shape::Solid { .. }));
    let label = |x: &str| { let s = drawn(x); let Shape::Dim(d) = &s.doc.entities[s.doc.entities.len() - 1].shape else { panic!() }; d.label(&s.doc.dims) };
    for (t, l) in [("da;0,0;30,40;0,50", "50"), ("dh;0,0;30,40;0,50", "30"), ("dv;0,0;30,40;0,50", "40"), ("dr;angle=90;0,0;30,40;0,50", "40"), ("ci;0,0;5;k;dimradial;5,0;9,9", "R5"), ("ci;0,0;5;k;dimdiameter;5,0;9,9", "⌀10"), ("li;0,0;50,0;;0,0;0,50;;k;dimangular;20,0;0,20;5,5", "90°"), ("li;0,0;50,0;;0,0;0,50;;k;dimangular;20,0;0,20;-5,-5", "90°"), ("arc;10,0;0,10;-10,0;k;dimarc;0,10;0,15", "⌒31.42"), ("dor;7,3;7,20", "7"), ("dh;label=A <>;0,0;30,40;0,50", "A 30")] {
        assert_eq!(label(t), l, "{t}");
    }
    let s = drawn("dh;0,0;10,0;0,5;k;dco;10,5;25,0;40,0;;k;dbl;10,5;60,0;;");
    let v: Vec<String> = s.doc.entities.iter().map(|e| match &e.shape { Shape::Dim(d) => d.label(&s.doc.dims), _ => panic!() }).collect();
    assert_eq!(v[..3], ["10", "15", "15"]);
    assert_eq!(drawn("ld;text=Note;0,0;10,10;20,10;;").doc.entities.len(), 1);
    assert_eq!(told(&drawn("id;3,4"), "From the origin"), "5");
    assert_eq!(told(&drawn("dist;0,0;3,4"), "Distance"), "5");
    assert_eq!(told(&drawn("li;0,0;10,0;;k;dpe;5,0;5,7"), "Distance"), "7");
    assert_eq!(told(&drawn("li;0,0;10,0;;0,0;10,10;;k;ang;5,0;5,5"), "Angle"), "45°");
    assert_eq!(told(&drawn("ang3;0,0;5,0;0,5"), "Angle"), "90°");
    assert_eq!(told(&drawn("rec;0,0;30,20;k;sa;totallength;;"), "Total length"), "100");
    assert_eq!(told(&drawn("area;0,0;10,0;10,10;0,10;;"), "Area"), "100");
    assert_eq!(told(&drawn("rec;0,0;30,20;k;sa;as;;"), "Area"), "600");
    assert!(!drawn("rec;0,0;30,20;k;sa;list;;").told.is_empty());
}

#[test]
fn changing() {
    let l = "li;0,0;10,0;;k;sa;";
    let end = |x: &str| { let s = drawn(&format!("{l}{x}")); let c = s.doc.entities[s.doc.entities.len() - 1].shape.curves()[0].clone(); (s.doc.entities.len(), P((c.end().0 * 1e6).round() / 1e6 + 0.0, (c.end().1 * 1e6).round() / 1e6 + 0.0)) };
    assert_eq!(end("mv;0,0;5,5"), (1, P(15.0, 5.0)));
    assert_eq!(end("mv;keep;copies=3;0,0;5,5"), (4, P(25.0, 15.0)));
    assert_eq!(end("ro;angle=90;0,0"), (1, P(0.0, 10.0)));
    assert_eq!(end("rp;0,0;5,0;0,5"), (1, P(0.0, 10.0)));
    assert_eq!(end("sz;x=2;y=2;0,0"), (1, P(20.0, 0.0)));
    assert_eq!(end("mi;0,0;0,5"), (2, P(-10.0, 0.0)));
    assert_eq!(end("mr;angle=90;0,0;5,5"), (1, P(5.0, 15.0)));
    assert_eq!(end("r2;angle=90;spin=0;0,0;10,0"), (1, P(0.0, 10.0)));
    assert_eq!(end("arr;cols=3;rows=2;dx=20;dy=5;;"), (6, P(50.0, 5.0)));
    assert_eq!(end("arp;copies=4;0,0"), (4, P(0.0, -10.0)));
    assert_eq!(end("al;scale;0,0;5,5;10,0;5,25"), (1, P(5.0, 25.0)));
    assert_eq!(end("revert"), (1, P(0.0, 0.0)));
    assert_eq!(end("of;distance=4;5,-1"), (2, P(10.0, -4.0)));
    assert_eq!(end("ss;8,-1;12,1;0,0;5,0"), (1, P(15.0, 0.0)));
    let x = "li;0,0;10,0;;5,-5;5,5;;k;";
    near(total(&drawn(&format!("{x}trim;5,2;2,0"))), 15.0);
    near(total(&drawn(&format!("{x}tm2;2,0;5,2"))), 10.0);
    near(total(&drawn(&format!("{x}bo;2,0"))), 15.0);
    near(total(&drawn(&format!("{x}le;amount=5;9,0"))), 25.0);
    let v = "li;0,0;10,0;;0,0;0,10;;k;";
    near(total(&drawn(&format!("{v}fillet;radius=2;5,0;0,5"))), 16.0 + PI);
    near(total(&drawn(&format!("{v}bevel;a=3;b=4;5,0;0,5"))), 18.0);
    assert_eq!(drawn("li;0,0;10,0;;k;di;5,0;4,0").doc.entities.len(), 2);
    assert_eq!(drawn("ci;0,0;5;k;dive;count=5;5,0").doc.entities.len(), 5);
    assert_eq!(drawn("li;0,0;10,0;;k;dive;count=4;as=points;5,0").doc.entities.len(), 6);
    assert_eq!(drawn("rec;0,0;9,9;k;sa;explode").doc.entities.len(), 4);
    assert_eq!(drawn("text;text=a b;0,0;k;sa;xt").doc.entities.len(), 2);
    assert!(drawn(&format!("{l}delete")).doc.entities.is_empty());
}

#[test]
fn order_pens_blocks_clipboard() {
    let mut s = drawn("point;1,0;2,0;3,0;k");
    let ids = |s: &Session| s.doc.entities.iter().map(|e| e.id).collect::<Vec<_>>();
    for (word, want) in [("top", [2, 3, 1]), ("bot", [1, 2, 3])] {
        s.selection = vec![1];
        s.type_in(word).unwrap();
        assert_eq!(ids(&s), want);
    }
    s.selection = vec![1];
    s.script("raise;2,0").unwrap();
    assert_eq!(ids(&s), [2, 1, 3]);
    s.selection = vec![3];
    s.script("lower;2,0").unwrap();
    assert_eq!(ids(&s), [3, 2, 1]);
    s.change(|d| d.layers.push(Layer::new("b")));
    s.doc.current = "b".into();
    s.doc.pen.color = Some("#ff0000".into());
    s.script("k;point;9,9;k").unwrap();
    s.selection = vec![1];
    s.script("sp;9,9").unwrap();
    assert!(s.doc.get(1).unwrap().layer == "b" && s.doc.get(1).unwrap().pen.color.is_some());
    s.selection = vec![2];
    s.script("cp;;").unwrap();
    assert_eq!(s.doc.get(2).unwrap().layer, "b");

    let mut s = drawn("rec;0,0;10,10;k;sa;block;name=box;0,0");
    assert!(s.doc.blocks.contains_key("box") && matches!(shapes(&s)[0], Shape::Insert { .. }));
    s.script("insert;block=box;cols=3;dx=20;50,0;k").unwrap();
    assert_eq!(s.doc.bounds().max.0, 100.0);
    s.script("sa;explode").unwrap();
    assert_eq!(s.doc.entities.len(), 4);
    s.script("sa;cx;0,0").unwrap();
    assert!(s.doc.entities.is_empty() && s.clip.len() == 4);
    s.script("paste;scale=2;100,0;k").unwrap();
    assert_eq!(s.doc.bounds().min.0, 100.0);
    s.script("sa;cb;0,0").unwrap();
    assert_eq!(s.clip.len(), 4);
    for i in 0..9 { assert!(s.undo(), "step {i}"); if s.doc.entities.is_empty() && s.doc.blocks.is_empty() { break } }
    while s.undo() {}
    assert!(s.doc.entities.is_empty() && s.doc.blocks.is_empty());
    while s.redo() {}
    assert_eq!(s.doc.entities.len(), 4);
}

#[test]
fn pictures_need_data() {
    let mut s = Session::default();
    assert!(s.script("image;0,0").is_err());
    s.set_option("image", "data", json!("data:image/png;base64,AA"));
    s.set_option("image", "ratio", json!(0.5));
    s.script("k;image;width=40;0,0").unwrap();
    assert_eq!(s.doc.bounds().size(), P(40.0, 20.0));
}

#[test]
fn selecting() {
    let mut s = drawn("li;0,0;10,0;;10,0;10,10;;50,0;60,0;;k;ci;5,5;1;k");
    let n = |s: &Session| s.selection.len();
    s.window(P(-1.0, -1.0), P(11.0, 1.0), false);
    assert_eq!(n(&s), 1, "to the right: only what is inside");
    s.window(P(11.0, 1.0), P(-1.0, -1.0), false);
    assert_eq!(n(&s), 2, "to the left: what is touched as well");
    s.select("invert", None);
    assert_eq!(n(&s), 2);
    s.select("none", None);
    s.select("contour", Some(1));
    assert_eq!(n(&s), 2);
    s.select("contour", Some(1));
    assert_eq!(n(&s), 0);
    s.crossed(P(5.0, -5.0), P(5.0, 20.0), false);
    assert_eq!(n(&s), 2);
    s.select("layer", Some(3));
    assert_eq!(n(&s), 4);
    s.change(|d| d.layers[0].locked = true);
    assert_eq!(n(&s), 0, "locked entities cannot be selected");
}

#[test]
fn snapping() {
    let mut s = drawn("li;0,0;100,0;;50,-50;50,50;;k;ci;200,0;10;k");
    let mut at = |x: f64, y: f64, f: &dyn Fn(&mut Session)| { s.snap = Default::default(); f(&mut s); s.snapped(P(x, y), 3.0) };
    assert_eq!(at(1.0, 1.0, &|_| {}), (P(0.0, 0.0), "end"));
    assert_eq!(at(51.0, 1.0, &|_| {}), (P(50.0, 0.0), "cross"));
    assert_eq!(at(201.0, 1.0, &|_| {}), (P(200.0, 0.0), "center"));
    assert_eq!(at(34.0, 1.0, &|s| { s.snap.parts = 2 }).1, "middle");
    assert_eq!(at(21.0, 1.0, &|s| { s.snap.entity = true }), (P(21.0, 0.0), "entity"));
    assert_eq!(at(21.0, 19.0, &|s| { s.snap.grid = true }), (P(20.0, 20.0), "grid"));
    assert_eq!(at(5.5, 1.0, &|s| { s.snap.distance = true }), (P(5.0, 0.0), "distance"));
    assert_eq!(at(20.0, 9.0, &|s| { s.snap.hold = "both".into(); s.zero = P(0.0, 0.0) }), (P(20.0, 0.0), "hold"));
}

#[test]
fn the_command_line() {
    // Words kept under a name, names within names, comments, a calculator.
    let mut s = drawn("a=ci;0,0;10\nb=ci;10,0;10\nc=\\a;\\b;kill\n# a comment\n\\c");
    assert_eq!(s.doc.entities.len(), 2);
    assert_eq!(s.type_in("cal").unwrap(), None);
    assert_eq!(s.type_in("sqrt(3^2+4^2)").unwrap().unwrap(), "sqrt(3^2+4^2) = 5");
    s.type_in("cal").unwrap();
    s.type_in("w=12").unwrap();
    s.script("li;0,0;w,w/2;;k").unwrap();
    assert_eq!(s.doc.bounds().max.0, 20.0);
    s.type_in("x=\\x").unwrap();
    assert!(s.type_in("\\x").is_err(), "a name that calls itself stops");
    assert!(s.type_in("nonsense").is_err());
    let e = Session::default().script("li\n0,0\nfoo").unwrap_err();
    assert_eq!(e.0, 3);
}

#[test]
fn nothing_breaks_on_strange_input() {
    // Every tool with the same point again and again, and with values that make no sense.
    for t in TOOLS {
        for (p, v) in [("0,0", "0"), ("5,0", "-7"), ("5,0", "1e7"), ("0.0000001,0", "0.5")] {
            let mut s = drawn("li;0,0;10,0;;k;ci;0,0;5;k;pl;0,0;5,0;9,9;;k;dh;0,0;5,0;0,5;k");
            if t.sel { s.select("all", None) }
            let _ = s.start(t.id);
            for o in t.opts { let _ = s.type_in(&format!("{}={v}", o.k)); }
            for _ in 0..6 { let _ = s.type_in(p); s.preview(P(5.0, 0.0), 1.0); }
            let _ = s.type_in("");
            assert!(s.doc.entities.iter().all(|e| e.shape.sound()), "{} leaves something broken", t.id);
        }
    }
}

#[test]
fn a_tool_waits_until_the_selection_is_settled() {
    let mut s = Session::default();
    s.script("li;0,0;10,0;;k;li;0,5;10,5;;k").unwrap();
    s.start("move").unwrap();
    s.pick(P(5.0, 0.0), 1.0).unwrap();
    s.pick(P(5.0, 5.0), 1.0).unwrap();
    assert_eq!(s.selection.len(), 2);
    s.finish().unwrap();
    s.pick(P(0.0, 0.0), 1.0).unwrap();
    s.pick(P(0.0, 100.0), 1.0).unwrap();
    assert_eq!(s.doc.bounds().min.1, 100.0);
    // Enter with nothing chosen ends it.
    s.select("none", None);
    s.start("move").unwrap();
    s.finish().unwrap();
    assert!(s.tool().is_none());
}
