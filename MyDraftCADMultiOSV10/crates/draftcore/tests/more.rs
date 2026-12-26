//! The tools of more.rs, by the command line, against numbers worked out by hand.
use draftcore::geom::*;
use draftcore::model::*;
use draftcore::session::Session;
use std::f64::consts::{PI, TAU};

fn drawn(script: &str) -> Session {
    let mut s = Session::default();
    s.script(script).unwrap_or_else(|e| panic!("{script}\nline {}: {}", e.0, e.1 .1));
    s
}
fn all(script: &str) -> Vec<Shape> {
    drawn(script).doc.entities.iter().map(|e| e.shape.clone()).collect()
}
/// The last one made.
fn last(script: &str) -> Shape {
    all(script).pop().unwrap_or_else(|| panic!("nothing: {script}"))
}
fn length(s: &Shape) -> f64 {
    s.curves().iter().map(Curve::length).sum()
}
fn area(s: &Shape) -> f64 {
    s.curves().iter().map(Curve::swept).sum::<f64>().abs()
}
fn near(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-5 * b.abs().max(1.0), "{a} is not {b}");
}
fn told(s: &Session, name: &str) -> f64 {
    s.told.iter().find(|t| t.1 == name).unwrap_or_else(|| panic!("no {name} in {:?}", s.told)).2.split_whitespace().next().unwrap().parse().unwrap()
}
fn texts(l: &[Shape]) -> Vec<String> {
    l.iter().filter_map(|s| match s { Shape::Text(t) => Some(t.text.clone()), Shape::Leader { text, .. } => Some(text.clone()), _ => None }).collect()
}

#[test]
fn construction_and_double_lines() {
    assert_eq!(last("linemid;10,10;20,10"), line(P(0.0, 10.0), P(20.0, 10.0)));
    let x = last("xl;50,50;60,60").curves()[0].clone();
    assert!(x.start().0 < -100.0 && x.end().1 > 250.0 && x.distance(P(0.0, 0.0)) < 1e-9);
    assert_eq!(last("ray;5,5;6,5").curves()[0].start(), P(5.0, 5.0));
    let s = drawn("li;0,0;100,0;;100,20;0,20;;k;centerline;over=5;50,0;50,20");
    assert_eq!(s.doc.entities[2].shape, line(P(-5.0, 10.0), P(105.0, 10.0)));
    assert_eq!(s.doc.entities[2].pen.line.as_deref(), Some("center"));
    near(area(&last("wall;width=10;0,0;100,0;100,50;;")), 1500.0);
    near(area(&last("wall;width=10;from=left;0,0;100,0;100,50;;")), 1600.0);
    let l = all("wall;width=10;closed=on;0,0;100,0;100,50;0,50;;");
    near(l.iter().map(area).fold(0.0, |a, b| (a - b).abs()), 110.0 * 60.0 - 90.0 * 40.0);
    assert_eq!(all("wall;width=10;ends=off;0,0;100,0;;").len(), 2);
    let b = last("breakline;size=6;0,0;60,0");
    assert_eq!((b.grips().len(), b.curves()[0].start(), b.curves()[4].end()), (6, P(0.0, 0.0), P(60.0, 0.0)));
}
#[test]
fn closed_shapes() {
    near(area(&last("rectcenter;50,50;70,60")), 800.0);
    near(area(&last("rect3;0,0;30,40;-8,6")), 500.0);
    near(area(&last("slot;width=10;0,0;40,0")), 400.0 + 25.0 * PI);
    let a = last("slotarc;width=10;0,0;50,0;0,50");
    near(area(&a), PI / 4.0 * (55.0f64.powi(2) - 45.0f64.powi(2)) + 25.0 * PI);
    near(area(&last("sector;0,0;10,0;0,10")), 25.0 * PI);
    near(area(&last("sector;shape=cap;0,0;10,0;0,10")), 25.0 * PI - 50.0);
    near(area(&last("sector;reverse=on;0,0;10,0;0,10")), 75.0 * PI);
    let c = last("cloud;size=10;0,0;60,40");
    assert!(area(&c) > 2400.0 && c.grips().len() == 20, "the arcs bulge outwards");
    let Shape::Hatch { loops, pattern, .. } = last("donut;inner=6;outer=10;5,5") else { panic!() };
    assert_eq!((loops.len(), pattern.as_str()), (2, "solid"));
}
#[test]
fn conics_and_spirals() {
    // y = x²/40 up to 10: from x = −20 to 20.
    let p = last("parabola;0,0;0,10;5,10").curves()[0].clone();
    near(p.start().dist(p.end()), 40.0);
    for t in [0.1, 0.3, 0.5, 0.8] { let q = p.at(t); near(q.1, q.0 * q.0 / 40.0) }
    // Foci ±5, a = 3, b = 4: x²/9 − y²/16 = 1.
    let y = 4.0 * (25.0f64 / 9.0 - 1.0).sqrt();
    let h = last(&format!("hyperbola;-5,0;5,0;5,{y}")).curves()[0].clone();
    for t in [0.0, 0.2, 0.5, 0.7, 1.0] { let q = h.at(t); near(q.0 * q.0 / 9.0 - q.1 * q.1 / 16.0, 1.0); assert!(q.0 > 2.9) }
    let s = last("spiral;turns=2;0,0;20,0").curves();
    assert!(s[0].start().len() < 1e-9 && s[s.len() - 1].end().dist(P(20.0, 0.0)) < 1e-9);
    let Shape::Ellipse { major, ratio, .. } = last("isocircle;radius=10;0,0") else { panic!() };
    // The edges of the cube are true lengths: the ellipse passes 10 along each of them.
    let on = P::polar(10.0, PI / 6.0);
    near((on.0 / major.len()).powi(2) + (on.1 / (major.len() * ratio)).powi(2), 1.0);
}
#[test]
fn polylines_as_a_whole() {
    let sq = "pl;0,0;40,0;40,40;0,40;;k;sa;";
    near(length(&last(&format!("{sq}pcl"))), 160.0);
    near(area(&last("rec;0,0;40,40;k;sa;pfi;radius=5;;")), 1600.0 - (4.0 - PI) * 25.0);
    near(area(&last("rec;0,0;40,40;k;sa;pch;a=5;b=5;;")), 1550.0);
    let o = last("rec;0,0;40,40;k;sa;pcl");
    assert!(matches!(&o, Shape::Poly { nodes, closed: false } if nodes.len() == 5));
    assert_eq!(last("pl;0,0;10,0.01;20,0;30,0.02;40,0;40,40;;k;sa;psi;reach=0.1;;").grips().len(), 3);
    assert!(matches!(last(&format!("{sq}psm")), Shape::Fit { .. }));
    near(area(&last("li;0,0;40,0;40,30;0,30;0,0;;k;bo2;5,5")), 1200.0);
    assert_eq!(all("rec;0,0;40,40;k;ci;20,20;25,20;k;bo2;holes=on;5,5").len(), 4);
}
#[test]
fn tables_texts_and_symbols() {
    let l = all("table;cols=2;rows=2;width=20;height=10;cells=a | b / c | 1/2 / e;0,0");
    assert_eq!(texts(&l), ["a", "b", "c", "1/2", "e"]);
    near(area(&l[0]), 1200.0);
    assert_eq!(all("pog;cols=3;rows=4;0,0;20,30").len(), 12);
    let l = all("ci;0,0;50,0;k;textarc;text=AB C;height=5;0,50");
    assert_eq!(texts(&l), ["A", "B", "C"]);
    for s in &l[1..] { if let Shape::Text(t) = s { near(t.p.len(), 51.5) } }
    let s = drawn("text;text=Bolt M6;0,0;text;text=Nut M6;0,10;k;find;find=M6;with=M8;;");
    assert_eq!(texts(&s.doc.entities.iter().map(|e| e.shape.clone()).collect::<Vec<_>>()), ["Bolt M8", "Nut M8"]);
    assert_eq!(texts(&all("balloon;text=7;0,0;30,30")), ["7"]);
    assert_eq!(texts(&all("datum;text=B;0,0;0,10")), ["B"]);
    for k in ["flat", "straight", "round", "cylinder", "line", "surface", "parallel", "square", "angle", "place", "concentric", "symmetry", "runout", "runout_all"] {
        assert_eq!(texts(&all(&format!("tol;kind={k};value=0.05;round=on;datums=A,B;0,0"))), ["⌀0.05", "A", "B"], "{k}");
    }
    for k in ["cut", "any", "raw"] { assert_eq!(texts(&all(&format!("rough;kind={k};text=Ra 1.6;0,0"))), ["Ra 1.6"]) }
    let n: Vec<usize> = ["arrow", "other", "both"].iter().map(|s| all(&format!("weld;side={s};0,0;10,10")).len()).collect();
    assert_eq!((n[0], n[1], n[2]), (4, 4, 5));
    assert_eq!(texts(&all("secmark;text=A;0,0;100,0;0,-10")), ["A", "A"]);
}
#[test]
fn many_dimensions_at_once() {
    let base = "rec;0,0;100,40;k;ci;30,20;35,20;k;sa;qdim;";
    let across: Vec<f64> = all(&format!("{base}50,-20"))[2..].iter().map(|s| match s { Shape::Dim(d) => d.measure.value().0, _ => panic!() }).collect();
    assert_eq!(across, [30.0, 70.0, 100.0]);
    let up: Vec<f64> = all(&format!("{base}as=stacked;-20,20"))[2..].iter().map(|s| match s { Shape::Dim(d) => d.measure.value().0, _ => panic!() }).collect();
    assert!(up.len() == 2 && up.iter().zip([20.0, 40.0]).all(|(a, b)| (a - b).abs() < 1e-9), "{up:?}");
    assert_eq!(all(&format!("{base}as=ordinate;50,-20")).len(), 5);
    assert_eq!(texts(&all("li;0,0;5,5;;k;dimchamfer;2,2;20,20")), ["C5"]);
    assert_eq!(texts(&all("li;0,0;10,2;;k;dimchamfer;5,1;20,20")), ["2 × 11.3°"]);
    assert_eq!(texts(&all("ci;0,0;200,0;k;djo;200,0;150,0")), ["R200"]);
}
#[test]
fn joining_breaking_and_cleaning() {
    let j = all("li;0,0;10,0;;12,0;30,0;;k;sa;jo;reach=2;;");
    assert_eq!(j, [line(P(0.0, 0.0), P(30.0, 0.0))]);
    let two = "arcc;0,0;10,0;0,10;k;arcc;0,0;0,10;10,0;k;sa;jo;;";
    assert!(matches!(&all(two)[..], [Shape::Circle { r, .. }] if (r - 10.0).abs() < 1e-9));
    let d = drawn("li;0,0;10,0;;10,0;0,0;;5,0;20,0;;0,5;9,5;;k;ci;0,0;4,0;0,0;4,0;k;overkill");
    assert_eq!((d.doc.entities.len(), length(&d.doc.entities[0].shape)), (3, 20.0));
    assert_eq!(all("li;0,0;30,0;;k;br;15,0;10,0;20,0"), [line(P(0.0, 0.0), P(10.0, 0.0)), line(P(20.0, 0.0), P(30.0, 0.0))]);
    near(all("ci;0,0;10,0;k;br;10,0;10,0;0,10").iter().map(length).sum(), 15.0 * PI);
    near(all("pl;0,0;30,0;30,30;;k;br;15,0;10,0;30,20").iter().map(length).sum(), 20.0);
    near(all("rec;0,0;30,30;k;br;15,0;10,0;20,0").iter().map(length).sum(), 110.0);
}
#[test]
fn along_a_path_and_many_at_a_time() {
    let p = all("li;0,0;35,0;;k;me;distance=10;1,0");
    assert_eq!(p[1..], [10.0, 20.0, 30.0].map(|x| Shape::Point { p: P(x, 0.0) }));
    assert_eq!(all("li;0,0;35,0;;k;me;distance=10;34,0")[1], Shape::Point { p: P(25.0, 0.0) });
    assert_eq!(all("li;0,0;35,0;;k;me;distance=10;as=pieces;1,0").len(), 4);
    let s = drawn("ci;0,0;50,0;k;po;0,0;k;arpa;copies=8;0,0;;0,0;50,0");
    assert_eq!(s.doc.entities.len(), 10);
    for e in &s.doc.entities[2..] { if let Shape::Point { p } = e.shape { near(p.len(), 50.0) } }
    let l = all("pl;0,0;30,0;30,30;;k;po;0,0;k;arpa;copies=4;0,0;;0,0;15,0");
    assert_eq!(l[2..], [P(20.0, 0.0), P(30.0, 10.0), P(30.0, 30.0)].map(|p| Shape::Point { p }));
    near(length(&last("li;0,0;10,0;;k;sa;sr;0,0;10,0;25,0")), 25.0);
    let t = all("li;50,-10;50,90;;0,0;10,0;;0,10;80,10;;0,20;90,20;;k;extend;50,5;5,0;5,10;5,20;;");
    assert!(t[1..].iter().all(|s| (length(s) - 50.0).abs() < 1e-9), "{t:?}");
}
#[test]
fn a_section_and_its_moments() {
    // b·h³/12 of the plate less the hole.
    let s = drawn("rec;10,10;50,70;k;sa;ma");
    near(told(&s, "Area"), 2400.0);
    near(told(&s, "Centroid X"), 30.0);
    near(told(&s, "Second moment Ix"), 40.0 * 60f64.powi(3) / 12.0);
    near(told(&s, "Second moment Iy"), 60.0 * 40f64.powi(3) / 12.0);
    let s = drawn("rec;0,0;60,60;k;ci;30,30;40,30;k;sa;ma");
    assert!((told(&s, "Second moment Ix") - (60f64.powi(4) / 12.0 - PI * 10f64.powi(4) / 4.0)).abs() < 5.0);
    assert!(TAU > 6.0);
}
