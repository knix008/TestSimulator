//! Drawings survive the way into a file and back.
use draftcore::geom::P;
use draftcore::model::*;
use draftcore::session::Session;
use draftcore::{dxf, paint};

/// One of everything.
fn everything() -> Doc {
    let mut s = Session::default();
    s.change(|d| { d.unit = "cm".into(); let mut l = Layer::new("벽 W"); l.color = "#ff0000".into(); l.width = 0.5; l.line = "dashdot".into(); d.layers.push(l); let mut c = Layer::new("guide"); c.construction = true; c.print = false; c.locked = true; d.layers.push(c); d.current = "벽 W".into(); });
    s.script("point;1,1;k;li;0,0;30,10;;k;ci;50,0;8;k;arc;10,0;0,10;-10,0;k;arcc;reverse;70,0;80,0;70,10;k;el;100,0;115,5;100,6;k;ea;140,0;155,0;140,6;155,0;140,6;k").unwrap();
    s.script("pl;0,50;20,50;seg=angle;angle=120;20,70;seg=line;0,70;c;k;spl;40,50;50,70;60,50;70,70;;k;stp;80,50;90,70;100,50;c;k").unwrap();
    s.script("text;text=⌀20 ±0.1 한글;height=3;angle=30;along=center;up=middle;0,100;k;mtext;text=one {a}\\ntwo\\\\x;width=40;along=right;50,100;k;solid;100,100;110,100;115,110;100,110;;k;ld;text=Note;130,100;140,110;150,110;;k").unwrap();
    s.script("da;0,150;30,190;0,190;k;dh;0,150;30,190;0,200;k;ci;80,150;10;k;dimradial;90,150;100,160;k;dimdiameter;90,150;60,160;k;li;120,150;160,150;;120,150;120,190;;k;dimangular;140,150;120,170;130,160;k;dor;160,150;165,170;k;dimarc;90,150;105,150;k").unwrap();
    s.script("rec;0,250;40,280;k;ci;20,265;5;k;hatch;pattern=brick;2,252;k;hatch;pattern=solid;20,265;k;el;80,265;100,265;80,275;k;hatch;pattern=dots;80,265;k").unwrap();
    let last = s.doc.entities.len() as u32;
    s.selection = vec![last - 1, last - 2];
    s.script("block;name=틀;0,250;insert;block=틀;x=2;y=-1;angle=20;cols=2;dx=60;200,250;k").unwrap();
    s.set_option("image", "data", serde_json::json!("data:image/png;base64,AAAA"));
    s.script("image;width=30;angle=15;300,0;k").unwrap();
    s.doc
}
fn same(a: &Doc, b: &Doc) {
    let count = |d: &Doc| { let mut m = std::collections::BTreeMap::new(); d.entities.iter().for_each(|e| *m.entry(match e.shape.name() { "fit" => "spline", n => n }).or_insert(0) += 1); m };
    let (ca, mut cb) = (count(a), count(b));
    // Other programs know no words on a leader, and fill triangles only: these arrive in parts.
    *cb.get_mut("text").unwrap() -= 1;
    *cb.get_mut("solid").unwrap() -= 1;
    assert_eq!(ca, cb);
    let (x, y) = (a.bounds(), b.bounds());
    assert!(x.min.dist(y.min) < 0.5 && x.max.dist(y.max) < 0.5, "{x:?} {y:?}");
}

#[test]
fn dxf_there_and_back() {
    let a = everything();
    let bytes = dxf::write(&a, &|_, _| "picture.png".into());
    assert!(bytes.is_ascii());
    let r = dxf::read(&bytes).unwrap();
    assert!(r.lost.is_empty(), "{:?}", r.lost);
    let b = r.doc;
    same(&a, &b);
    assert_eq!(b.unit, "cm");
    assert_eq!(b.current, "벽 W");
    let l = b.layer("벽 W").unwrap();
    assert!(l.color == "#ff0000" && l.width == 0.5 && l.line == "dashdot");
    assert!(b.layer("guide").is_some_and(|g| g.construction && g.locked && !g.print));
    // Lengths of all lines, and what every dimension says, are as before.
    let len = |d: &Doc| d.entities.iter().filter(|e| !matches!(e.shape, Shape::Solid { .. } | Shape::Leader { .. })).flat_map(|e| e.shape.curves()).map(|c| c.length()).sum::<f64>();
    assert!((len(&a) - len(&b)).abs() < 1e-3, "{} {}", len(&a), len(&b));
    let says = |d: &Doc| d.entities.iter().filter_map(|e| if let Shape::Dim(m) = &e.shape { Some(m.label(&d.dims)) } else { None }).collect::<Vec<_>>();
    assert_eq!(says(&a), says(&b));
    let texts = |d: &Doc| d.entities.iter().filter_map(|e| if let Shape::Text(t) = &e.shape { Some(t.text.clone()) } else { None }).collect::<Vec<_>>();
    assert_eq!(texts(&a), texts(&b)[..2]);
    // Every place of the block, and the mirrored one, is where it was.
    let ins = |d: &Doc| d.entities.iter().filter(|e| matches!(e.shape, Shape::Insert { .. })).map(|e| e.shape.bounds(d)).collect::<Vec<_>>();
    for (x, y) in ins(&a).iter().zip(ins(&b)) { assert!(x.min.dist(y.min) < 1e-6 && x.max.dist(y.max) < 1e-6) }
    let again = dxf::read(&dxf::write(&b, &|_, _| "picture.png".into())).unwrap().doc;
    assert_eq!(b.entities.len(), again.entities.len());
}

#[test]
fn own_files_keep_everything() {
    let a = everything();
    let b: Doc = serde_json::from_str(&serde_json::to_string(&a).unwrap()).unwrap();
    assert_eq!(a, b);
}

#[test]
fn svg_shows_everything() {
    let a = everything();
    let s = paint::svg(&a, None, 1.0, false, None);
    for w in ["<path", "stroke-dasharray", "<text", "한글", "<image", "evenodd", "#ff0000"] { assert!(s.contains(w), "{w}") }
    assert!(!s.contains("NaN") && !s.contains("inf"));
    assert!(!paint::svg(&a, None, 1.0, true, None).contains("#ff0000"));
}

/// For checking with other programs: `cargo test --test files -- --ignored`.
#[test]
#[ignore]
fn write_a_sample() {
    let dir = std::env::var("SAMPLE_DIR").unwrap();
    std::fs::write(format!("{dir}/everything.dxf"), dxf::write(&everything(), &|_, _| "picture.png".into())).unwrap();
    std::fs::write(format!("{dir}/everything.svg"), paint::svg(&everything(), None, 1.0, false, Some("#ffffff"))).unwrap();
}
#[test]
fn every_release_keeps_the_drawing() {
    use draftcore::api::{open, save};
    let d = everything();
    let kinds = |d: &Doc| { let mut m = std::collections::BTreeMap::new(); for e in &d.entities { let k = match e.shape.name() { "fit" => "spline", k => k }; *m.entry(k).or_insert(0) += 1 } m.remove("solid"); m };
    let want = kinds(&open(&save(&d, "dxf").unwrap()).unwrap().0);
    for form in ["dwg", "dxf"] {
        for r in ["r13", "r14", "2000", "2004", "2007", "2010", "2013", "2018"] {
            let kind = format!("{form}-{r}");
            let b = save(&d, &kind).unwrap_or_else(|e| panic!("{kind}: {e:?}"));
            let (n, lost) = open(&b).unwrap_or_else(|e| panic!("{kind}: {e:?}"));
            assert_eq!(kinds(&n), want, "{kind} {lost}");
            assert_eq!(n.layers.iter().map(|l| &l.name).collect::<std::collections::BTreeSet<_>>(), d.layers.iter().map(|l| &l.name).collect(), "{kind}");
        }
    }
    assert!(save(&d, "dwg-1999").is_err() && save(&d, "zip").is_err() && open(b"AC1032 nothing more").is_err());
}
#[test]
fn the_oldest_release_holds_simple_things() {
    let d = everything();
    let b = draftcore::api::save(&d, "dxf-r12").unwrap();
    assert!(b.is_ascii());
    let t = String::from_utf8(b.clone()).unwrap();
    assert!(t.contains("AC1009") && !t.contains("SPLINE") && !t.contains("HATCH") && !t.contains("LWPOLYLINE"));
    let (n, lost) = draftcore::api::open(&b).unwrap();
    let (a, b) = (d.bounds(), n.bounds());
    assert!(lost.as_object().unwrap().is_empty() && n.entities.len() > d.entities.len());
    assert!(a.min.dist(b.min) < 3.0 && a.max.dist(b.max) < 3.0, "{a:?} {b:?}");
}
#[test]
fn pictures_in_words_are_read() {
    let t = ".PS\nbox wid 2 ht 1 at 0,0 \"Start\" \"here\"\narrow right 1\ncircle rad 0.5 at 2.5,0; line from 0,-0.5 to 0,-2 to 3,-2 # down\narc from 0,0 to 1,1 rad 1\n\"word\" at 5,5\nwarp 3\n.PE\n";
    let (d, lost) = draftcore::api::open(t.as_bytes()).unwrap();
    let count = |k: &str| d.entities.iter().filter(|e| e.shape.name() == k).count();
    assert_eq!((count("poly"), count("leader"), count("circle"), count("arc"), count("text")), (2, 1, 1, 1, 3));
    assert_eq!((d.unit.as_str(), lost["warp"].as_u64()), ("in", Some(1)));
}

#[test]
fn outlines_leave_out_what_is_no_outline() {
    let mut s = Session::default();
    s.change(|d| { d.unit = "cm".into(); let mut l = Layer::new("centre"); l.line = "center".into(); d.layers.push(l); d.layers.push(Layer::new("frame")) });
    s.script("rec;10,10;20,16;k;ci;15,13;2;k;text;text=A;0,0;k;dh;10,10;20,10;15,5;k").unwrap();
    s.doc.current = "centre".into();
    s.script("li;0,13;30,13;;k").unwrap();
    s.doc.current = "frame".into();
    s.script("rec;-50,-50;50,50;k").unwrap();
    let o = draftcore::convert::outline(&s.doc, &[]).unwrap();
    let b = o.bounds();
    assert_eq!(o.entities.len(), 2, "the rectangle and the circle");
    assert!(b.min.dist(P(0.0, 0.0)) < 1e-9 && b.max.dist(P(100.0, 60.0)) < 1e-6, "{b:?}");
    // What was chosen counts, also on the frame.
    let id = s.doc.entities.last().unwrap().id;
    assert!((draftcore::convert::outline(&s.doc, &[id]).unwrap().bounds().max.0 - 1000.0).abs() < 1e-6);
    assert!(draftcore::convert::outline(&Doc::default(), &[]).is_none());
}

#[test]
fn views_of_a_model_keep_their_size_and_line_up() {
    let part = |t: &str| { let mut s = Session::default(); s.script(t).unwrap(); dxf::write(&s.doc, &|_, _| String::new()) };
    let views = [("front", "rec;0,0;900,300;k"), ("top", "rec;0,0;900,500;k;ci;300,250;50;k"), ("right", "rec;0,0;500,300;k"), ("iso", "rec;-400,-300;400,300;k")].map(|(n, t)| (n.to_string(), part(t)));
    for first in [false, true] {
        let (d, places) = draftcore::convert::sheet(&views, first).unwrap();
        let at = |n: &str| places.iter().find(|p| p.0 == n).unwrap().1;
        let (f, t, r, i) = (at("front"), at("top"), at("right"), at("iso"));
        assert!((f.max.0 - f.min.0 - 900.0).abs() < 1e-6 && (t.min.0 - f.min.0).abs() < 1e-6 && (r.min.1 - f.min.1).abs() < 1e-6);
        assert_eq!((t.min.1 > f.max.1, r.min.0 > f.max.0), (!first, !first));
        assert!(i.min.0 > f.max.0 || i.max.0 < f.min.0);
        // All of it stands inside the frame, above the title block.
        let (p, b) = (&d.paper, d.bounds());
        assert!(d.dims.scale == p.scale && p.scale == 10.0, "{}", p.scale);
        let on = |q: P| (q - p.origin) * (1.0 / p.scale);
        assert!(on(b.min).0 > 10.0 && on(b.min).1 > 42.0 && on(b.max).0 < 410.0 && on(b.max).1 < 287.0, "{:?} {:?}", on(b.min), on(b.max));
        let c: Vec<_> = d.entities.iter().filter(|e| e.layer == "centre").map(|e| &e.shape).collect();
        assert_eq!(c.len(), 2, "{c:?}");
    }
}

#[test]
fn the_old_name_of_dashed_lines_still_has_gaps() {
    let mut s = Session::default();
    s.change(|d| { let mut l = Layer::new("hidden"); l.line = "dashed".into(); d.layers.push(l); d.current = "hidden".into() });
    s.script("li;0,0;30,0;;k").unwrap();
    s.doc.tidy();
    assert!(!dashes(&s.doc.layer("hidden").unwrap().line).is_empty());
}

#[test]
fn a_line_that_comes_back_to_its_start_keeps_its_last_piece() {
    let mut d = Doc::default();
    let nodes = [(0.0, 0.0), (40.0, 0.0), (40.0, 30.0), (0.0, 30.0), (0.0, 0.0)].map(|(x, y)| Node { p: P(x, y), bulge: 0.0 }).to_vec();
    d.add(Entity { id: 0, layer: "0".into(), pen: Pen::default(), shape: Shape::Poly { nodes, closed: false } });
    let far: f64 = paint::items(&d, &paint::Look { tol: 0.01, draft: false, paper: false }).iter().filter_map(|m| if let paint::Mark::Stroke(l) = &m.mark { Some(l) } else { None }).flatten().flat_map(|l| l.windows(2)).map(|w| w[0].dist(w[1])).sum();
    assert!((far - 140.0).abs() < 1e-6, "{far} drawn of 140");
}
#[test]
fn a_filled_shape_with_a_corner_inwards_keeps_its_shape() {
    use draftcore::geom::triangles;
    let area = |l: &[P]| (0..l.len()).map(|i| { let (a, b) = (l[i], l[(i + 1) % l.len()]); a.0 * b.1 - a.1 * b.0 }).sum::<f64>().abs() / 2.0;
    for l in [vec![P(0.0, 0.0), P(-6.0, 2.2), P(-4.4, 0.0), P(-6.0, -2.2)], vec![P(0.0, 0.0), P(9.0, 0.0), P(9.0, 9.0), P(6.0, 9.0), P(6.0, 3.0), P(3.0, 3.0), P(3.0, 9.0), P(0.0, 9.0)], (0..40).map(|i| P::polar(5.0, f64::from(i) * 0.157_079_632_679)).collect()] {
        let cut: f64 = triangles(&l).iter().map(|t| area(t)).sum();
        assert!((cut - area(&l)).abs() < 1e-6 && triangles(&l).len() == l.len() - 2, "{cut} of {}", area(&l));
    }
    let mut d = Doc::default();
    d.add(Entity { id: 0, layer: "0".into(), pen: Pen::default(), shape: Shape::Ellipse { c: P(0.0, 0.0), major: P(9.0, 0.0), ratio: 0.5, from: 0.0, sweep: std::f64::consts::TAU } });
    let back = draftcore::api::open(&draftcore::api::save(&d, "dxf-r12").unwrap()).unwrap().0;
    assert!(matches!(&back.entities[0].shape, Shape::Poly { closed: true, .. }), "an ellipse comes back open");
}
