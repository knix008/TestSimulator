use bimcore::{build, edit, geom::*, mep, merge, model::*, notes, rooms, seen, seen::Look, sheet, views};
use serde_json::{json, Value};

fn el(cat: &str, ty: &str, path: &[(f64, f64)], p: Value) -> Elem {
    Elem { cat: cat.into(), ty: ty.into(), level: 1, path: path.iter().map(|q| p2(q.0, q.1)).collect(), p: p.as_object().cloned().unwrap(), ..Default::default() }
}
const O: [(f64, f64); 4] = [(0., 0.), (10000., 0.), (10000., 6000.), (0., 6000.)];
fn house() -> (Doc, Vec<Id>) {
    let mut d = Doc { name: "House".into(), ..Default::default() };
    let mut ids: Vec<Id> = (0..4).map(|i| d.add(el("wall", "w-ext", &[O[i], O[(i + 1) % 4]], json!({"height": 3000})))).collect();
    ids.push(d.add(el("wall", "w-part", &[(4000., 0.), (4000., 6000.)], json!({"height": 3000}))));
    let mut w = el("window", "n-fixed", &[], json!({"at": 2000}));
    w.host = Some(ids[0]);
    ids.push(d.add(w));
    (d, ids)
}

#[test]
fn dimensions_follow_the_walls() {
    let (mut d, ids) = house();
    assert_eq!(notes::dimension(&mut d, 1).len(), 3, "a chain and the whole across, one line up");
    let texts = |d: &Doc| notes::shapes(d, "", 1).into_iter().filter(|s| s.kind == "dim").map(|s| s.text).collect::<Vec<_>>();
    assert_eq!(texts(&d), ["4000", "6000", "10000", "6000"]);
    edit::shift(&mut d, &[ids[4]], p2(500., 0.));
    assert_eq!(texts(&d), ["4500", "5500", "10000", "6000"]);
    // A dimension drawn by hand ties itself to the ends it touches.
    let mut e = el("note", "", &[(0., 0.), (10000., 0.)], json!({"kind": "dim", "off": -900}));
    notes::anchor(&d, &mut e);
    d.add(e);
    edit::shift(&mut d, &[ids[1]], p2(1000., 0.));
    assert_eq!(texts(&d).last().unwrap(), "11000");
}

#[test]
fn tags_texts_and_details() {
    let (mut d, _) = house();
    rooms::fill(&mut d, 1);
    assert_eq!(notes::tag_all(&mut d, 1, "window").len(), 1);
    assert!(notes::tag_all(&mut d, 1, "window").is_empty(), "once is enough");
    assert!(notes::shapes(&d, "", 1).iter().any(|s| s.kind == "tag" && s.text == "W 1500×1500"));
    for p in [json!({"kind": "text", "text": "hello", "view": "v1"}), json!({"kind": "region", "view": "v1"}), json!({"kind": "cloud", "view": "v1"}), json!({"kind": "line", "view": "v1"})] {
        d.add(el("note", "", &O, p));
    }
    // A drafting view holds only its own.
    let v = sheet::drawing(&d, &json!({"kind": "draft", "id": "v1"}), &Look::default());
    assert_eq!(v.iter().map(|s| s.kind).collect::<Vec<_>>(), ["leader", "text", "region", "cloud", "line"]);
    // A detail is a part of a plan at its own scale.
    let part = sheet::drawing(&d, &json!({"kind": "callout", "level": 1, "crop": [[-500, -500], [3000, 2000]]}), &Look::default());
    assert!(!part.is_empty() && part.iter().flat_map(|s| &s.pts).all(|p| p.x <= 3000.1 && p.y <= 2000.1));
}

#[test]
fn templates_and_filters_dress_a_view() {
    let (mut d, ids) = house();
    let plan = |d: &Doc, look: Value| sheet::drawing(d, &json!({"kind": "plan", "level": 1, "look": look}), &Look::default());
    assert!(plan(&d, json!({"fine": true})).iter().any(|s| s.kind == "layer"));
    assert!(plan(&d, json!({"hide": ["window"]})).iter().all(|s| s.cat != "window"));
    let red = plan(&d, json!({"filters": [{"cat": "wall", "key": "fire", "op": ">", "value": 100, "color": "#ff0000"}]}));
    assert!(red.iter().all(|s| (s.color == "#ff0000") == (s.cat == "wall" && s.id != ids[4])));
    d.views.push(json!({"kind": "template", "id": "t1", "look": {"hide": ["wall"]}}));
    assert!(sheet::drawing(&d, &json!({"kind": "plan", "level": 1, "template": "t1"}), &Look::default()).iter().all(|s| s.cat != "wall"));
}

#[test]
fn sheets_carry_views_and_revisions() {
    let (mut d, _) = house();
    d.info.insert("client".into(), json!("A & B"));
    d.views.push(json!({"id": "s1", "kind": "section", "name": "Section 1", "a": [-1000, 3000], "b": [11000, 3000], "depth": 9000}));
    let s = sheet::svg(&d, &json!({"number": "A-101", "name": "Plans", "size": "A1", "places": [{"view": {"kind": "plan", "level": 1}, "x": 200, "y": 200, "scale": 50}, {"view": "s1", "x": 200, "y": 420, "scale": 50}, {"view": {"kind": "schedule", "cat": "window", "name": "Windows"}, "x": 420, "y": 60}], "revisions": [{"no": "1", "date": "2026-12-25", "text": "First"}]}), &Look::default()).unwrap();
    for want in ["A-101", "841mm", "Section 1   1:50", "A &amp; B", "First", "Windows"] {
        assert!(s.contains(want), "{want}");
    }
    // At 1:50 ten metres are 200 mm on paper.
    let xs: Vec<f64> = s.split("stroke-width=\".7\"").flat_map(|p| p.rsplit("<path d=\"").next().unwrap().split(['M', 'L', 'Z']).filter_map(|q| q.split(' ').next()?.parse().ok()).collect::<Vec<f64>>()).filter(|x| *x < 400.).collect();
    let (lo, hi) = xs.iter().fold((f64::MAX, 0f64), |r, x| (r.0.min(*x), r.1.max(*x)));
    assert!((hi - lo - 207.).abs() < 0.1, "{lo} {hi}");
    assert!(sheet::svg(&d, &json!({"places": [{"view": "gone"}]}), &Look::default()).is_err());
}

#[test]
fn phases_show_their_time() {
    let (mut d, ids) = house();
    d.elems.get_mut(&ids[4]).unwrap().p.insert("gone".into(), json!(1));
    let new = d.add(el("wall", "w-part", &[(6000., 0.), (6000., 6000.)], json!({"phase": 1})));
    let at = |n: u64| { let l = Look { phase: Some(n), ..Default::default() }; let v = seen::seen(&d, &l); (v.elems.contains_key(&ids[4]), v.elems.contains_key(&new), seen::color(&d, &d.elems[&ids[4]], &l)) };
    assert_eq!(at(0), (true, false, None));
    assert_eq!(at(1), (true, true, Some("#d2463c".into())));
    assert_eq!(at(2), (false, true, None));
}

#[test]
fn options_and_worksets() {
    let (mut d, ids) = house();
    d.info.insert("options".into(), json!([{"set": "front", "names": ["a", "b"], "now": "a"}]));
    d.elems.get_mut(&ids[0]).unwrap().p.insert("option".into(), json!("front/a"));
    let b = d.add(el("curtain", "cw-glass", &[O[0], O[1]], json!({"option": "front/b", "workset": "skin"})));
    let has = |d: &Doc, id: Id, l: &Look| seen::seen(d, l).elems.contains_key(&id);
    let l = Look::default();
    assert!(has(&d, ids[0], &l) && !has(&d, b, &l));
    d.info["options"][0]["now"] = json!("b");
    assert!(!has(&d, ids[0], &l) && has(&d, b, &l) && !has(&d, ids[5], &l), "the window goes with its wall");
    assert!(!has(&d, b, &Look { worksets_off: vec!["skin".into()], ..Default::default() }));
    assert_eq!(seen::accept(&mut d, "front"), Ok(2));
    assert!(!d.elems.contains_key(&ids[0]) && !d.elems[&b].p.contains_key("option"));
}

#[test]
fn two_people_work_on_one_building() {
    let (base, ids) = house();
    let (mut a, mut b) = (base.clone(), base.clone());
    edit::shift(&mut a, &[ids[4]], p2(300., 0.));
    let mine = a.add(el("column", "k-rc", &[(1000., 1000.)], json!({})));
    a.elems.get_mut(&ids[0]).unwrap().p.insert("height".into(), json!(3100));
    b.elems.get_mut(&ids[4]).unwrap().ty = "w-glass".into();
    let theirs = b.add(el("asset", "sofa3", &[(2000., 2000.)], json!({})));
    b.elems.get_mut(&ids[0]).unwrap().p.insert("height".into(), json!(3200));
    b.remove(&[ids[2]]);
    assert_eq!(mine, theirs, "both used the same number");
    let (m, both) = merge::merge(&base, &a, &b).unwrap();
    assert_eq!(m.elems[&ids[4]].path[0].x, 4300.);
    assert_eq!(m.elems[&ids[4]].ty, "w-glass");
    assert_eq!(m.elems.values().filter(|e| e.cat == "column" || e.cat == "asset").count(), 2);
    assert!(!m.elems.contains_key(&ids[2]));
    assert_eq!(both, [format!("elems/{}/p/height", ids[0])]);
    assert_eq!(m.elems[&ids[0]].p["height"], json!(3100));
    assert_eq!(merge::merge(&base, &base, &b).unwrap().0.elems, b.elems);
}

#[test]
fn linked_buildings_show() {
    let (d, _) = house();
    let mut site = Doc::default();
    let id = site.fresh();
    site.links.push(Link { id, name: "House".into(), doc: d.into(), at: p2(20000., 0.), z: 0., rot: 90. });
    let plan = views::plan(&site, 1);
    assert!(plan.iter().any(|s| s.id == id && s.kind == "cut"));
    assert!(plan.iter().flat_map(|s| &s.pts).all(|p| p.x > 13000. && p.x < 21000. && p.y > -1000. && p.y < 11000.));
    let solids = build::with_links(&site);
    assert_eq!(solids.len(), 6);
    assert_eq!(Doc::parse(&site.to_json()).unwrap(), site);
}

#[test]
fn groups_change_together() {
    let mut d = Doc::default();
    let ids = vec![d.add(el("asset", "table4", &[(0., 0.)], json!({}))), d.add(el("asset", "chair", &[(0., 900.)], json!({})))];
    let g = edit::group(&mut d, &ids).unwrap();
    let c = p2(5000., 0.);
    let far = edit::copy(&mut d, &ids, None, 90., |p| c + (p - c).rotated(std::f64::consts::FRAC_PI_2));
    edit::copy(&mut d, &ids, Some(2), 0., |p| p + p2(3000., 0.));
    assert_eq!(edit::mates(&d, &far[..1]).len(), 2);
    let new = d.add(el("asset", "chair", &[(0., -900.)], json!({"group": g, "rot": 180})));
    assert_eq!(edit::sync(&mut d, g), Ok(2));
    let chairs: Vec<&Elem> = d.elems.values().filter(|e| e.ty == "chair").collect();
    assert_eq!(chairs.len(), 6);
    let want = c + (p2(0., -900.) - c).rotated(std::f64::consts::FRAC_PI_2);
    assert!(chairs.iter().any(|e| e.path[0].dist(want) < 1e-6 && d.num(e, "rot") == 270.));
    assert_eq!(chairs.iter().filter(|e| e.level == 2).count(), 2);
    edit::ungroup(&mut d, &[new]);
    assert!(d.groups.len() == 2 && !d.elems[&new].p.contains_key("group"));
}

#[test]
fn a_mass_becomes_a_building() {
    let mut d = Doc::default();
    let m = d.add(el("mass", "m-mass", &O, json!({"height": 13200})));
    assert_eq!(edit::from_mass(&mut d, m, 3300., "cw-glass"), Ok(4 * 5 + 1));
    assert_eq!(d.levels.iter().map(|l| l.z).collect::<Vec<_>>(), [0., 3300., 6600., 9900.]);
    let top = d.elems.values().find(|e| e.cat == "roof").unwrap();
    assert!((d.base(top) - 13200.).abs() < 1e-6 && !d.elems.contains_key(&m));
}

#[test]
fn services_find_their_way() {
    let (mut d, _) = house();
    d.add(el("column", "k-rc", &[(6000., 3000.)], json!({"height": 3000})));
    let (a, b) = (p2(4500., 3000.), p2(9030., 3010.));
    let path = mep::route(&d, 1, a, b, 400.).unwrap();
    assert_eq!((path[0], *path.last().unwrap()), (a, b));
    assert!(path.windows(2).all(|s| (s[0].x - s[1].x).abs() < 1e-6 || (s[0].y - s[1].y).abs() < 1e-6), "{path:?}");
    let block = rect(p2(6000., 3000.), 900., 900., 0.);
    assert!(path.windows(2).all(|s| (0..=50).all(|k| !contains(&block, s[0].lerp(s[1], k as f64 / 50.)))), "{path:?}");
    let id = d.add(Elem { cat: "duct".into(), ty: "du-supply".into(), level: 1, path: path.clone(), ..Default::default() });
    let f = build::fittings(&d, &d.elems[&id]);
    assert_eq!(f.iter().filter(|f| f.1 == "elbow").count(), path.len() - 2);
}

#[test]
fn sizes_come_from_the_flow() {
    let mut d = Doc::default();
    let main = d.add(el("duct", "du-supply", &[(0., 0.), (12000., 0.)], json!({"depth": 300})));
    let kids: Vec<Id> = (1..=3).map(|i| d.add(el("duct", "du-supply", &[(i as f64 * 3000., 0.), (i as f64 * 3000., 4000.)], json!({"depth": 200, "flow": 300})))).collect();
    let other = d.add(el("duct", "du-return", &[(6000., 0.), (6000., -4000.)], json!({"flow": 900})));
    let r = mep::size(&mut d, main).unwrap();
    assert_eq!(r.runs.len(), 4);
    assert_eq!(r.runs[0], (main, 900.));
    // 0.9 m³/s with 1 Pa lost in each metre: a duct of 550 × 300 and branches of 350 × 200, as the usual slide rules say.
    assert_eq!((d.num(&d.elems[&main], "width"), d.num(&d.elems[&kids[0]], "width")), (550., 350.));
    // A round duct of 315 mm with 0.3 m³/s loses about 0.55 Pa/m; copper of 20 mm with
    // 0.3 l/s of water at 10 °C (Re 14 600, f 0.028) about 640 Pa/m.
    assert!((mep::friction(0.3, 0.315, 0.0, true, 0.09e-3).1 - 0.55).abs() < 0.05);
    assert!((mep::friction(0.0003, 0.02, 0.0, false, 0.0015e-3).1 - 640.).abs() < 25.);
    assert!(r.way == vec![main, kids[2]] || r.way.len() == 2);
    assert!(r.drop > 35. && r.drop < 90. && r.speed < 7.5, "{r:?}");
    assert!(!d.elems[&other].p.contains_key("width"));
    assert_eq!(build::fittings(&d, &d.elems[&main]).iter().filter(|f| f.1 == "tee").count(), 3);
    let p = d.add(el("pipe", "pi-cold", &[(0., 9000.), (5000., 9000.)], json!({"flow": 3})));
    mep::size(&mut d, p).unwrap();
    // Taps of 3 l/s together are never all open: about 1 l/s flows (DIN 1988-300), less than 400 Pa/m in 40 mm.
    assert_eq!(d.num(&d.elems[&p], "width"), 40.);
    let t = d.add(el("pipe", "pi-drain", &[(0., 12000.), (5000., 12000.)], json!({"flow": 40})));
    mep::size(&mut d, t).unwrap();
    assert!(mep::drains(d.num(&d.elems[&t], "width") / 1000., 10.) >= 0.00316);
    assert!(mep::check(&d).is_empty());
    d.elems.get_mut(&t).unwrap().p.insert("width".into(), 50.into());
    assert_eq!(mep::check(&d)[0].rule, "small-drain");
}

#[test]
fn circuits_are_filled_and_listed() {
    let mut d = Doc::default();
    for i in 0..100 {
        d.add(el("asset", "panel", &[((i % 10) as f64 * 2000., (i / 10) as f64 * 2000.)], json!({})));
    }
    d.add(el("asset", "chiller", &[(0., 0.)], json!({})));
    assert_eq!(mep::circuits(&mut d, 1), 3);
    let t = mep::board(&d);
    assert_eq!(t.rows.iter().map(|r| r[3].parse::<f64>().unwrap()).sum::<f64>(), 64000.);
    assert!(t.rows.iter().all(|r| r[4].parse::<f64>().unwrap() <= r[5].parse::<f64>().unwrap() * 0.8 + 0.1), "{:?}", t.rows);
}
