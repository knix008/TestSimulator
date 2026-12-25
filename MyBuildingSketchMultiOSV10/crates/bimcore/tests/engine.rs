use bimcore::{build, check, edit, geom::*, model::*, rooms, schedule, views};
use serde_json::{json, Value};

fn el(cat: &str, ty: &str, path: &[(f64, f64)], p: Value) -> Elem {
    Elem { cat: cat.into(), ty: ty.into(), level: 1, path: path.iter().map(|q| p2(q.0, q.1)).collect(), p: p.as_object().cloned().unwrap(), ..Default::default() }
}

/// Two rooms of 5 × 4 m with a door between them and a window.
fn house() -> (Doc, Vec<Id>) {
    let mut d = Doc::default();
    let w = |a, b| el("wall", "w-core", &[a, b], json!({"height": 3000}));
    let ids = [w((0., 0.), (10000., 0.)), w((10000., 0.), (10000., 4000.)), w((10000., 4000.), (0., 4000.)), w((0., 4000.), (0., 0.)), w((5000., 0.), (5000., 4000.))].map(|e| d.add(e)).to_vec();
    for (h, cat, ty, at) in [(4, "door", "d-single", 2000.), (0, "window", "n-fixed", 2500.)] {
        let mut e = el(cat, ty, &[], json!({ "at": at }));
        e.host = Some(ids[h]);
        d.add(e);
    }
    (d, ids)
}

#[test]
fn rooms_are_found() {
    let (mut d, _) = house();
    let r = rooms::fill(&mut d, 1);
    assert_eq!(r.len(), 2);
    for id in &r {
        let a = rooms::net_area(&d, 1, &d.elems[id].path);
        assert!((a / 1e6 - 4.8 * 3.8).abs() < 0.05, "{a}");
    }
    assert!(rooms::fill(&mut d, 1).is_empty(), "a second run adds nothing");
}

#[test]
fn plan_section_elevation() {
    let (mut d, ids) = house();
    d.add(el("floor", "f-conc", &[(0., 0.), (10000., 0.), (10000., 4000.), (0., 4000.)], json!({})));
    let plan = views::plan(&d, 1);
    // The wall with the door is cut in two, the one with the window as well.
    for w in [ids[4], ids[0]] {
        assert_eq!(plan.iter().filter(|s| s.id == w && s.kind == "cut").count(), 2);
    }
    let cut: f64 = plan.iter().filter(|s| s.id == ids[4]).map(|s| area(&s.pts)).sum();
    assert!((cut - 2900. * 200.).abs() < 1., "{cut}");

    // A section along the building at y = 2000 cuts three walls (the middle one above its door) and the floor.
    let s = views::section(&d, p2(-1000., 2000.), p2(11000., 2000.), 5000.);
    let cut = |id: Id| s.iter().filter(|x| x.kind == "cut" && x.id == id).map(|x| area(&x.pts)).sum::<f64>();
    assert!((cut(ids[1]) - 200. * 3000.).abs() < 1., "{}", cut(ids[1]));
    assert!((cut(ids[4]) - 200. * 900.).abs() < 1., "{}", cut(ids[4]));
    let floor = *d.elems.keys().last().unwrap();
    assert!((cut(floor) - 10000. * 200.).abs() < 1.);

    // From the south the window shows; from the north the wall hides it.
    let win = d.elems.values().find(|e| e.cat == "window").unwrap().id;
    assert!(views::elevation(&d, "south").iter().any(|x| x.id == win));
    assert!(!views::elevation(&d, "north").iter().any(|x| x.id == win));
}

#[test]
fn schedules_count() {
    let (mut d, _) = house();
    rooms::fill(&mut d, 1);
    let t = schedule::table(&d, "door");
    assert_eq!(t.rows, vec![vec!["외여닫이문 900", "1F", "900", "2100", "1"]]);
    assert_eq!(schedule::table(&d, "room").rows.len(), 2);
    let wall = schedule::table(&d, "wall");
    assert_eq!((wall.rows[0][2].as_str(), wall.rows[0][3].as_str()), ("5", "32.00"));
    let m = schedule::materials(&d);
    assert!(m.rows.iter().any(|r| r[0] == "concrete" && r[1] == wall.rows[0][4]));
}

#[test]
fn checks_find_problems() {
    let (mut d, ids) = house();
    assert_eq!(check::model(&d), vec![]);
    let mut e = el("window", "n-fixed", &[], json!({"at": 9800}));
    e.host = Some(ids[0]);
    d.add(e);
    let mut e = el("door", "d-single", &[], json!({"at": 2300}));
    e.host = Some(ids[0]);
    d.add(e);
    d.add(el("floor", "f-conc", &[(0., 0.), (5000., 4000.), (5000., 0.), (0., 4000.)], json!({})));
    let rules: Vec<_> = check::model(&d).iter().map(|i| i.rule).collect();
    for r in ["outside-wall", "openings-overlap"] {
        assert!(rules.contains(&r), "{r} {rules:?}");
    }
    assert!(rules.contains(&"no-area") || rules.contains(&"crossing-outline"), "{rules:?}");

    let (mut d, ids) = house();
    let through = d.add(el("duct", "du-supply", &[(4000., 1000.), (6000., 1000.)], json!({"offset": 2500})));
    d.add(el("duct", "du-supply", &[(1000., 1000.), (3000., 1000.)], json!({"offset": 2500})));
    let c = check::clashes(&d, &["duct"], &["wall"]);
    assert_eq!(c.iter().map(|i| i.ids.clone()).collect::<Vec<_>>(), vec![vec![through, ids[4]]]);
}

#[test]
fn stairs_follow_the_rules() {
    let mut d = Doc::default();
    for shape in ["straight", "u"] {
        let id = d.add(el("stair", "s-conc", &[(0., 0.), (5000., 0.)], json!({"height": 3300, "shape": shape})));
        let (n, riser, _) = build::steps(&d, &d.elems[&id]);
        assert_eq!(n, 19);
        assert!((riser * n as f64 - 3300.).abs() < 1e-6);
        let (_, hi) = build::element(&d, &d.elems[&id], &build::Joins::new(&d)).bounds().unwrap();
        assert!((hi[2] - 3300.).abs() < 1e-6, "{shape} arrives at {}", hi[2]);
    }
}

#[test]
fn edits_undo() {
    let (d, ids) = house();
    let mut s = edit::Session::open(d.clone());
    s.change(|d| Ok(edit::shift(d, &[ids[1]], p2(1000., 0.)))).unwrap();
    // The walls that end at the moved one follow.
    assert_eq!(s.doc.elems[&ids[0]].path[1], p2(11000., 0.));
    let made = s.change(|d| Ok(edit::copy(d, &ids, Some(2), 0.0, |p| p))).unwrap();
    assert_eq!(made.len(), 7, "doors and windows come along");
    assert!(s.change(|d| edit::set(d, &ids, "ty", &json!("n-fixed"))).is_err());
    assert_eq!(s.steps(), (2, 0));
    assert!(s.undo() && s.undo() && !s.undo());
    assert_eq!(s.doc, d);
    assert!(s.redo() && s.redo() && !s.redo());
    assert_eq!(s.doc.elems.len(), 14);
}
