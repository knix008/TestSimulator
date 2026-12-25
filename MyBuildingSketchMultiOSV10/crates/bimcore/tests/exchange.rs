use bimcore::{ai, analysis, build, export, geom::*, import, model::*, samples, script, views};
use serde_json::json;

fn el(cat: &str, ty: &str, path: &[(f64, f64)], p: serde_json::Value) -> Elem {
    Elem { cat: cat.into(), ty: ty.into(), level: 1, path: path.iter().map(|q| p2(q.0, q.1)).collect(), p: p.as_object().cloned().unwrap(), ..Default::default() }
}

#[test]
fn our_ifc_comes_back() {
    let d = samples::open("01").unwrap();
    let back = import::ifc(&export::ifc(&d)).unwrap();
    assert_eq!(back.name, d.name);
    assert_eq!(back.levels.iter().map(|l| (l.name.clone(), l.z)).collect::<Vec<_>>(), d.levels.iter().map(|l| (l.name.clone(), l.z)).collect::<Vec<_>>());
    let vol = |d: &Doc| build::all(d).iter().filter(|(i, _)| !matches!(d.elems[i].cat.as_str(), "room" | "door" | "window") && d.elems[i].p.get("of").is_none_or(|o| o != "door" && o != "window")).map(|m| m.1.volume()).sum::<f64>();
    let (a, b) = (vol(&d), vol(&back));
    assert!((a / b - 1.).abs() < 1e-3, "{a} {b}");
    let rooms = |d: &Doc| d.elems.values().filter(|e| e.cat == "room").count();
    assert_eq!(rooms(&d), rooms(&back));
    // Straight walls stay walls with their doors and windows in place.
    let count = |d: &Doc, c: &str| d.elems.values().filter(|e| e.cat == c).count();
    let holes = |d: &Doc| { let mut h: Vec<_> = d.elems.values().filter(|e| matches!(e.cat.as_str(), "door" | "window")).filter_map(|e| { let w = d.elems.get(&e.host?)?; if w.cat != "wall" { return None; } let t = d.track(w).at(d.num(e, "at")).0; Some((t.x.round() as i64, t.y.round() as i64, (d.base(w) + d.num(e, "sill")).round() as i64, d.num(e, "width").round() as i64)) }).collect(); h.sort(); h };
    // Gable walls come back as shapes.
    let gables = d.elems.values().filter(|e| e.cat == "wall" && e.p.contains_key("peak")).count();
    assert_eq!(count(&d, "wall") - gables, count(&back, "wall"));
    assert!(!holes(&d).is_empty());
    assert_eq!(holes(&d), holes(&back));
    // A wall without openings stays a wall, with its layers and its line, corners included.
    let mut d = Doc::default();
    for l in [[(0., 0.), (6000., 0.)], [(6000., 0.), (6000., 4000.)]] {
        d.add(el("wall", "w-ext", &l, json!({"height": 2800})));
    }
    let back = import::ifc(&export::ifc(&d)).unwrap();
    let walls: Vec<&Elem> = back.elems.values().filter(|e| e.cat == "wall").collect();
    assert_eq!(walls.len(), 2, "{:?}", back.elems);
    assert!(walls.iter().any(|w| w.path.iter().any(|p| p.dist(p2(0., 0.)) < 1.) && w.path.iter().any(|p| p.dist(p2(6000., 0.)) < 1.)), "{:?}", walls);
    let t = &back.ty(&walls[0].ty).unwrap().layers;
    assert_eq!(t.iter().map(|l| (l.material.clone(), l.t)).collect::<Vec<_>>(), d.ty("w-ext").unwrap().layers.iter().map(|l| (l.material.clone(), l.t)).collect::<Vec<_>>());
}

#[test]
fn foreign_ifc_becomes_elements() {
    // Metres, extrusions in moved places, the way other programs write them.
    let t = "ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);\n#2=IFCPROJECT('a',$,'\\X2\\C9D1\\X0\\',$,$,$,$,$,$);\n#3=IFCBUILDINGSTOREY('b',$,'L1',$,$,$,$,$,.ELEMENT.,3.5);\n\
#10=IFCCARTESIANPOINT((2.,1.,3.5));\n#11=IFCDIRECTION((0.,0.,1.));\n#12=IFCDIRECTION((0.,1.,0.));\n#13=IFCAXIS2PLACEMENT3D(#10,#11,#12);\n#14=IFCLOCALPLACEMENT($,#13);\n\
#20=IFCCARTESIANPOINT((2.5,0.));\n#21=IFCAXIS2PLACEMENT2D(#20,$);\n#22=IFCRECTANGLEPROFILEDEF(.AREA.,$,#21,5.,0.2);\n#23=IFCEXTRUDEDAREASOLID(#22,$,#11,3.);\n#24=IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#23));\n#25=IFCPRODUCTDEFINITIONSHAPE($,$,(#24));\n\
#30=IFCWALLSTANDARDCASE('w',$,'Wall ''A''',$,$,#14,#25,$);\n#31=IFCRELCONTAINEDINSPATIALSTRUCTURE('r',$,$,$,(#30,#46),#3);\n\
#40=IFCCARTESIANPOINT((0.,0.));\n#41=IFCCARTESIANPOINT((4.,0.));\n#42=IFCCARTESIANPOINT((4.,3.));\n#43=IFCPOLYLINE((#40,#41,#42,#40));\n#44=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#43);\n#45=IFCEXTRUDEDAREASOLID(#44,$,#11,0.25);\n#47=IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#45));\n#48=IFCPRODUCTDEFINITIONSHAPE($,$,(#47));\n#46=IFCSLAB('s',$,'Slab',$,$,#14,#48,$,.FLOOR.);\nENDSEC;\nEND-ISO-10303-21;\n";
    let d = import::ifc(t).unwrap();
    assert_eq!((d.name.as_str(), d.levels[0].z), ("집", 3500.));
    let w = d.elems.values().find(|e| e.cat == "wall").unwrap();
    assert!(w.path[0].dist(p2(2000., 1000.)) < 1e-6 && w.path[1].dist(p2(2000., 6000.)) < 1e-6, "{:?}", w.path);
    assert_eq!((d.thickness(w), d.num(w, "height"), d.base(w), d.text(w, "mark")), (200., 3000., 3500., "Wall 'A'"));
    let s = d.elems.values().find(|e| e.cat == "floor").unwrap();
    assert!((area(&s.path) - 6e6).abs() < 1. && (d.base(s) - 3750.).abs() < 1e-6);
    for bad in ["", "DATA;\n#1=IFCWALL((((", "DATA;\n#1=IFCLOCALPLACEMENT(#1,#1);\nENDSEC;", "DATA;\n#x=;"] {
        assert!(import::ifc(bad).is_err(), "{bad}");
    }
}

#[test]
fn drawings_come_in() {
    let mut d = Doc::default();
    d.add(el("wall", "w-core", &[(0., 0.), (5000., 0.)], json!({})));
    let text = export::dxf(&views::plan(&d, 1));
    let ids = import::dxf(&mut d, &text, 2, 0., "").unwrap();
    assert_eq!(ids.len(), 4);
    let t = "0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n6\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\nWALLS\n70\n1\n10\n0\n20\n0\n10\n4\n20\n0\n10\n4\n20\n3\n0\nARC\n8\nX\n10\n0\n20\n0\n40\n1\n50\n0\n51\n90\n0\nTEXT\n8\nX\n10\n1\n20\n1\n1\n\\U+C9D1 A\n0\nENDSEC\n0\nEOF\n";
    let ids = import::dxf(&mut d, t, 1, 0., "walls").unwrap();
    let made: Vec<&Elem> = ids.iter().map(|i| &d.elems[i]).collect();
    assert_eq!(made.iter().filter(|e| e.cat == "wall").count(), 3);
    assert_eq!(made[0].path[1], p2(4000., 0.));
    assert!(made.iter().any(|e| d.text(e, "text") == "집 A"));
    assert!(import::dxf(&mut d, "hello", 1, 0., "").is_err());
}

#[test]
fn scripts_build_and_change() {
    let mut d = Doc::default();
    let s: script::Script = serde_json::from_value(json!({"nodes": [
        {"id": "n", "kind": "series", "p": {"start": 2500, "step": 250, "count": 8}},
        {"id": "r", "kind": "ring", "p": {"r": 9000, "count": 8}},
        {"id": "w", "kind": "chain", "p": {}},
        {"id": "g", "kind": "net", "p": {"nx": 3, "ny": 2}},
        {"id": "k", "kind": "place", "p": {}},
        {"id": "h", "kind": "formula", "p": {"f": "max(a, 3000) + i"}},
        {"id": "s", "kind": "set", "p": {"key": "height"}}],
        "wires": [["r", "w", "points"], ["g", "k", "points"], ["n", "h", "a"], ["w", "s", "elements"], ["h", "s", "value"]]})).unwrap();
    let out = script::run(&mut d, &s).unwrap();
    assert_eq!(out["w"].as_array().unwrap().len(), 8);
    let hs: Vec<f64> = d.elems.values().filter(|e| e.cat == "wall").map(|e| d.num(e, "height")).collect();
    assert_eq!(hs, [3000., 3001., 3002., 3253., 3504., 3755., 4006., 4257.]);
    assert_eq!(d.elems.values().filter(|e| e.cat == "column").count(), 6);
    let bad = |v| script::run(&mut Doc::default(), &serde_json::from_value(v).unwrap()).unwrap_err();
    assert!(bad(json!({"nodes": [{"id": "a", "kind": "formula"}, {"id": "b", "kind": "formula"}], "wires": [["a", "b", "a"], ["b", "a", "a"]]})).contains("circle"));
    assert!(bad(json!({"nodes": [{"id": "a", "kind": "net", "p": {"nx": 200, "ny": 200}}, {"id": "b", "kind": "place"}], "wires": [["a", "b", "points"]]})).contains("5000"));
}

#[test]
fn the_ai_changes_a_building() {
    let mut d = Doc::default();
    let w = d.add(el("wall", "w-ext", &[(0., 0.), (9000., 0.)], json!({"height": 3000})));
    let f = d.add(el("asset", "sofa3", &[(2000., 2000.)], json!({})));
    let q = ai::edit_question(&d, &[w], 1, true);
    assert!(q.contains("w-ext") && q.contains(&format!("\"id\":{w}")));
    let text = format!("Here:\n```json\n{{\"say\":\"done\",\"steps\":[{{\"do\":\"set\",\"ids\":[{w}],\"key\":\"height\",\"value\":3600}},{{\"do\":\"add\",\"elem\":{{\"cat\":\"window\",\"ty\":\"n-fixed\",\"host\":{w},\"p\":{{\"at\":4000}}}}}},{{\"do\":\"remove\",\"ids\":[{f}]}},{{\"do\":\"move\",\"ids\":[{w}],\"by\":[0,500]}}]}}\n```");
    let (say, n) = ai::edit_run(&mut d, &text).unwrap();
    assert_eq!((say.as_str(), n), ("done", 4));
    assert_eq!((d.num(&d.elems[&w], "height"), d.elems[&w].path[0].y, d.elems.contains_key(&f)), (3600., 500., false));
    assert_eq!(d.hosted(w).count(), 1);
    // Whatever does not fit stops everything; files and settings are out of reach.
    for bad in [json!({"do": "open", "text": ""}), json!({"do": "set", "ids": [9999], "key": "height", "value": 1}), json!({"do": "add", "elem": {"cat": "wall", "ty": "nothing", "level": 1, "path": [[0, 0], [1, 1]]}})] {
        assert!(ai::edit_run(&mut d.clone(), &json!({"steps": [bad]}).to_string()).is_err());
    }
}

#[test]
fn an_example_stands() {
    let d = samples::open("20").unwrap();
    let f = analysis::frame(&d, 2.5);
    let r = analysis::solve(&f).unwrap();
    assert!((r.load - r.reaction).abs() < r.load * 1e-3, "{} {}", r.load, r.reaction);
    assert!(r.lost < r.load * 0.35, "{} of {}", r.lost, r.load);
    println!("{} nodes, {:.0} kN, lost {:.0}, worst {:.2}", r.nodes, r.load, r.lost, r.forces.iter().map(|f| f.ratio).fold(0., f64::max));
}
