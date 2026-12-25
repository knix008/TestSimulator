//! The later calls, asked the way the page asks them.
use bimcore::api::{Answer, App};
use serde_json::{json, Value};

fn ask(a: &mut App, q: Value) -> Result<Value, String> {
    a.call(&q).map(|r| match r {
        Answer::Json(v) => v,
        Answer::Bytes(b) => json!(String::from_utf8_lossy(&b)),
    })
}
fn ok(a: &mut App, q: Value) -> Value {
    ask(a, q.clone()).unwrap_or_else(|e| panic!("{q}: {e}"))
}
fn add(a: &mut App, cat: &str, ty: &str, path: Value, p: Value) -> Value {
    ok(a, json!({"do": "add", "elem": {"cat": cat, "ty": ty, "level": 1, "path": path, "p": p}}))
}
fn elem(a: &mut App, id: &Value) -> Value {
    ok(a, json!({"do": "get", "ids": [id]}))[0].clone()
}
/// Four walls 12 × 8 m with a floor.
fn house(a: &mut App) -> Vec<Value> {
    let c = [[0, 0], [12000, 0], [12000, 8000], [0, 8000]];
    let w = (0..4).map(|i| add(a, "wall", "w-ext", json!([c[i], c[(i + 1) % 4]]), json!({}))).collect();
    add(a, "floor", "f-conc", json!(c), json!({}));
    w
}

#[test]
fn a_shaft_opens_every_floor() {
    let mut a = App::default();
    house(&mut a);
    let before = ok(&mut a, json!({"do": "of", "cat": "floor"}))[0]["id"].clone();
    let v = |a: &mut App, i: &Value| elem(a, i)["volume"].as_f64().unwrap();
    let was = v(&mut a, &before);
    let up = ok(&mut a, json!({"do": "copy", "ids": [before], "by": [0, 0], "level": 2}))[0].clone();
    add(&mut a, "shaft", "", json!([[2000, 2000], [4000, 2000], [4000, 4000], [2000, 4000]]), json!({"height": 9000}));
    for i in [before, up] {
        assert!((v(&mut a, &i) / was - (96. - 4.) / 96.).abs() < 1e-6);
    }
}

#[test]
fn forms_are_added_and_cut_out() {
    let mut a = App::default();
    let f = add(&mut a, "form", "fm-form", json!([[0, 0], [4000, 0], [4000, 4000], [0, 4000]]), json!({"form": "blend", "scale": 0.5, "height": 3000}));
    let was = elem(&mut a, &f)["volume"].as_f64().unwrap();
    assert!((was / 1e9 - 28.).abs() < 1e-3, "{was}");
    add(&mut a, "form", "fm-void", json!([[1500, -500], [2500, -500], [2500, 4500], [1500, 4500]]), json!({"height": 1000}));
    let now = elem(&mut a, &f)["volume"].as_f64().unwrap();
    assert!(now < was - 3e9, "{was} {now}");
    add(&mut a, "form", "fm-form", json!([[0, 9000], [5000, 9000]]), json!({"form": "sweep", "width": 200, "depth": 100}));
    let s = ok(&mut a, json!({"do": "add", "elem": {"cat": "skin", "ty": "sk-glass", "host": f}}));
    assert!(elem(&mut a, &s)["volume"].as_f64().unwrap() > 0.);
}

#[test]
fn floors_have_edges_and_points() {
    let mut a = App::default();
    house(&mut a);
    let f = ok(&mut a, json!({"do": "of", "cat": "floor"}))[0]["id"].clone();
    let was = elem(&mut a, &f);
    ok(&mut a, json!({"do": "set", "ids": [f], "key": "edge", "value": 400}));
    let edged = elem(&mut a, &f);
    assert!(edged["volume"].as_f64() > was["volume"].as_f64());
    ok(&mut a, json!({"do": "set", "ids": [f], "key": "points", "value": [[0, 0, -150]]}));
    assert!(elem(&mut a, &f)["bounds"][0][2].as_f64() < was["bounds"][0][2].as_f64());
}

#[test]
fn walls_come_apart_and_go_into_assemblies() {
    let mut a = App::default();
    let w = house(&mut a);
    ok(&mut a, json!({"do": "divide", "ids": [w[0]], "width": 3000, "height": 1500}));
    let p = ok(&mut a, json!({"do": "pieces", "ids": [w[0]]}));
    assert!(p.as_array().unwrap().len() >= 20);
    let raw = |a: &mut App, look: Value| match a.call(&json!({"do": "scene", "look": look, "apart": 100})).unwrap() { Answer::Bytes(b) => b.len(), _ => 0 };
    assert!(raw(&mut a, json!({"parts": true})) > raw(&mut a, json!({})));
    ok(&mut a, json!({"do": "set", "ids": [w[1], w[2]], "key": "assembly", "value": "A-1"}));
    assert_eq!(ok(&mut a, json!({"do": "schedule", "cat": "assembly"}))["rows"][0][0], "A-1");
    ok(&mut a, json!({"do": "undivide", "ids": [w[0]]}));
    assert_eq!(ok(&mut a, json!({"do": "schedule", "cat": "part"}))["rows"], json!([]));
}

#[test]
fn values_follow_formulas() {
    let mut a = App::default();
    let w = house(&mut a);
    ok(&mut a, json!({"do": "info", "info": {"globals": [["storey", "3000+300"]]}}));
    ok(&mut a, json!({"do": "formula", "ids": [w[0]], "key": "height", "formula": "storey*2"}));
    assert_eq!(elem(&mut a, &w[0])["values"]["height"], 6600.);
    assert!(ask(&mut a, json!({"do": "formula", "ids": [w[0]], "key": "height", "formula": "nothing"})).is_err());
    ok(&mut a, json!({"do": "info", "info": {"globals": [["storey", "3000"]]}}));
    assert_eq!(elem(&mut a, &w[0])["values"]["height"], 6000.);
    ok(&mut a, json!({"do": "formula", "ids": [w[0]], "key": "height", "formula": ""}));
    ok(&mut a, json!({"do": "info", "info": {"globals": []}}));
    assert_eq!(elem(&mut a, &w[0])["values"]["height"], 6000.);
}

#[test]
fn editing_tools_answer() {
    let mut a = App::default();
    let x = add(&mut a, "wall", "w-core", json!([[0, 0], [5000, 0]]), json!({}));
    let y = add(&mut a, "wall", "w-core", json!([[3000, 1000], [3000, 6000]]), json!({}));
    ok(&mut a, json!({"do": "corner", "a": x, "b": y, "pa": [1000, 0], "pb": [3000, 4000]}));
    assert_eq!((elem(&mut a, &x)["elem"]["path"][1].clone(), elem(&mut a, &y)["elem"]["path"][0].clone()), (json!([3000., 0.]), json!([3000., 0.])));
    let z = ok(&mut a, json!({"do": "split", "id": y, "at": [3000, 3000]}));
    assert_eq!(ok(&mut a, json!({"do": "join", "ids": [y, z]})), y);
    let o = ok(&mut a, json!({"do": "offset", "ids": [x], "by": 1000, "copy": true}));
    ok(&mut a, json!({"do": "extend", "to": y, "id": o[0], "at": [2900, 1000]}));
    ok(&mut a, json!({"do": "round", "a": x, "b": y, "pa": [500, 0], "pb": [3000, 4000], "r": 600}));
    ok(&mut a, json!({"do": "set", "ids": [x], "key": "ty", "value": "w-part"}));
    assert_eq!(ok(&mut a, json!({"do": "match", "from": x, "ids": [y]})), 1);
    assert!(ok(&mut a, json!({"do": "similar", "id": x})).as_array().unwrap().len() >= 2);
    ok(&mut a, json!({"do": "align", "to": x, "at": [100, 0], "ids": o, "lock": true}));
}

#[test]
fn materials_and_leftovers() {
    let mut a = App::default();
    ok(&mut a, json!({"do": "info", "info": {"materials": [{"id": "cork", "ko": "코르크", "en": "Cork", "color": 0xb08050, "rough": 0.9, "metal": 0, "opacity": 1}]}}));
    assert!(ok(&mut a, json!({"do": "materials"})).as_array().unwrap().iter().any(|m| m["id"] == "cork"));
    let n = ok(&mut a, json!({"do": "unused"})).as_array().unwrap().len();
    assert!(n > 10);
    ok(&mut a, json!({"do": "unused", "drop": true}));
    assert_eq!(ok(&mut a, json!({"do": "unused"})), json!([]));
    assert_eq!(ok(&mut a, json!({"do": "undo"})), true);
    assert_eq!(ok(&mut a, json!({"do": "unused"})).as_array().unwrap().len(), n);
}

#[test]
fn loads_and_combinations_answer() {
    let mut a = App::default();
    ok(&mut a, json!({"do": "sample", "id": "02"}));
    let r = ok(&mut a, json!({"do": "analysis", "live": 2.5}));
    assert_eq!(r["combos"].as_array().unwrap().len(), 7);
    ok(&mut a, json!({"do": "info", "info": {"combos": [{"name": "D+L", "f": {"dead": 1, "live": 1}}]}}));
    assert_eq!(ok(&mut a, json!({"do": "analysis", "live": 2.5}))["combos"][0][0], "D+L");
}

#[test]
fn rooms_areas_and_ways_out() {
    let mut a = App::default();
    let w = house(&mut a);
    ok(&mut a, json!({"do": "add", "elem": {"cat": "door", "ty": "d-single", "host": w[0], "path": [[10000, 0]]}}));
    let line = add(&mut a, "divider", "", json!([[6000, 0], [6000, 8000]]), json!({}));
    assert_eq!(ok(&mut a, json!({"do": "rooms", "level": 1})).as_array().unwrap().len(), 2);
    assert_eq!(elem(&mut a, &line)["volume"], 0.);
    assert_eq!(ok(&mut a, json!({"do": "spaces"})).as_array().unwrap().len(), 2);
    let ways = ok(&mut a, json!({"do": "ways", "level": 1}));
    assert!(ways[0]["length"].as_f64().unwrap() > 9000., "{ways}");
    let one = ok(&mut a, json!({"do": "way", "level": 1, "at": [1000, 7000]}));
    assert!(one["length"].as_f64().unwrap() > 9000. && one["path"].as_array().unwrap().len() >= 2);
    assert!(!ok(&mut a, json!({"do": "outlets", "level": 1})).as_array().unwrap().is_empty());
    add(&mut a, "lot", "", json!([[-4000, -4000], [16000, -4000], [16000, 12000], [-4000, 12000]]), json!({"maxCoverage": 60, "maxRatio": 200}));
    ok(&mut a, json!({"do": "areas", "level": 1}));
    assert_eq!(ok(&mut a, json!({"do": "ratios"}))["coverage"], 30.);
}

#[test]
fn views_from_a_camera_and_from_below() {
    let mut a = App::default();
    ok(&mut a, json!({"do": "sample", "id": "01"}));
    let n = |a: &mut App, v: Value| ok(a, json!({"do": "drawing", "view": v})).as_array().unwrap().len();
    assert!(n(&mut a, json!({"kind": "camera", "eye": [-30000, -30000, 25000], "look": [0, 0, 3000], "fov": 45})) > 50);
    assert!(n(&mut a, json!({"kind": "camera"})) > 50);
    assert!(n(&mut a, json!({"kind": "legend", "of": "materials"})) > 5);
    let l: Vec<Value> = ok(&mut a, json!({"do": "state"}))["levels"].as_array().unwrap().iter().map(|l| l["id"].clone()).collect();
    assert!(n(&mut a, json!({"kind": "plan", "level": l[1], "under": l[0]})) > n(&mut a, json!({"kind": "plan", "level": l[1]})));
    let size = |a: &mut App, q: Value| match a.call(&q).unwrap() { Answer::Bytes(b) => b.len(), _ => 0 };
    let whole = size(&mut a, json!({"do": "scene"}));
    assert!(size(&mut a, json!({"do": "scene", "box": [[-1000, -1000, 0], [1000, 1000, 1000]]})) < whole / 2);
    assert_eq!(size(&mut a, json!({"do": "scene", "explode": 5000})), whole);
}

#[test]
fn tables_go_out_and_come_back() {
    let mut a = App::default();
    ok(&mut a, json!({"do": "sample", "id": "01"}));
    let spec = json!({"cat": "door", "columns": [{"id": "type"}, {"id": "width"}, {"id": "count"}, {"id": "both", "name": "합", "formula": "count*width"}], "sort": ["-width"]});
    let t = ok(&mut a, json!({"do": "table", "spec": spec}));
    let r = &t["rows"][0];
    ok(&mut a, json!({"do": "cell", "ids": r["ids"], "key": "width", "text": "1234"}));
    let csv = ok(&mut a, json!({"do": "tableOut", "spec": spec}));
    assert!(csv.as_str().unwrap().contains("1234"));
    assert_eq!(ok(&mut a, json!({"do": "tableIn", "text": csv.as_str().unwrap().replace("1234", "1111")})), r["ids"].as_array().unwrap().len());
}

#[test]
fn versions_are_compared_and_links_watched() {
    let mut a = App::default();
    let w = house(&mut a);
    let old = ok(&mut a, json!({"do": "save"}));
    ok(&mut a, json!({"do": "set", "ids": [w[0]], "key": "height", "value": 5000}));
    let c = ok(&mut a, json!({"do": "compare", "text": old}));
    assert_eq!((c.as_array().unwrap().len(), &c[0]["id"]), (1, &w[0]));
    let new = ok(&mut a, json!({"do": "save"}));
    let mut b = App::default();
    let l = ok(&mut b, json!({"do": "link", "text": old, "name": "구조"}));
    assert_eq!(ok(&mut b, json!({"do": "copyWatched", "link": l, "cats": ["wall"]})), 4);
    assert_eq!(ok(&mut b, json!({"do": "watched"})), json!([]));
    ok(&mut b, json!({"do": "relink", "link": l, "text": new}));
    assert_eq!(ok(&mut b, json!({"do": "watched"})).as_array().unwrap().len(), 1);
    ok(&mut b, json!({"do": "watched", "follow": true}));
    assert_eq!(ok(&mut b, json!({"do": "watched"})), json!([]));
}

#[test]
fn scans_and_issues_come_in() {
    let mut a = App::default();
    let w = house(&mut a);
    let text: String = (0..2000).map(|i| format!("{} {} 1.2 200 200 200\n", (i % 50) as f64 * 0.2, (i / 50) as f64 * 0.2)).collect();
    let r = ok(&mut a, json!({"do": "scan", "name": "a.xyz", "data": bimcore::cloud::base64(text.as_bytes())}));
    assert_eq!(r["points"], 2000);
    let Answer::Bytes(b) = a.call(&json!({"do": "scanPoints", "id": r["id"]})).unwrap() else { panic!() };
    assert_eq!(b.len(), 2000 * 16);
    let d = ok(&mut a, json!({"do": "drawing", "view": {"kind": "plan", "level": 1}}));
    assert!(d.as_array().unwrap().iter().any(|s| s["kind"] == "points"));
    ok(&mut a, json!({"do": "moveScan", "id": r["id"], "x": 500}));
    // Kept with the project.
    let kept = ok(&mut a, json!({"do": "save"}));
    ok(&mut a, json!({"do": "open", "text": kept}));
    assert_eq!(ok(&mut a, json!({"do": "state"}))["clouds"][0]["points"], 2000);
    ok(&mut a, json!({"do": "dropScan", "id": r["id"]}));
    ok(&mut a, json!({"do": "setIssues", "issues": [{"title": "벽", "ids": [w[0]]}]}));
    let Answer::Bytes(z) = a.call(&json!({"do": "bcfOut"})).unwrap() else { panic!() };
    ok(&mut a, json!({"do": "setIssues", "issues": []}));
    let data = bimcore::cloud::base64(&z);
    assert_eq!(ok(&mut a, json!({"do": "bcfIn", "data": data})), 1);
    ok(&mut a, json!({"do": "bcfIn", "data": data}));
    let l = ok(&mut a, json!({"do": "issues"}));
    assert_eq!((l.as_array().unwrap().len(), &l[0]["ids"][0]), (1, &w[0]));
}

#[test]
fn alternatives_can_be_built() {
    let mut a = App::default();
    let f = ok(&mut a, json!({"do": "search", "wish": {"use": "office", "area": 2500, "count": 10}}));
    assert!(f.as_array().unwrap().len() >= 5 && f.as_array().unwrap().iter().any(|x| x["best"] == true));
    assert!(!f[0]["outline"][0].as_array().unwrap().is_empty());
    ok(&mut a, json!({"do": "generate", "scheme": f[0]["scheme"]}));
}

#[test]
fn undo_leaves_the_work_of_others() {
    let mut a = App::default();
    let w = house(&mut a);
    let height = |a: &mut App, i: usize| elem(a, &w[i])["values"]["height"].as_f64().unwrap();
    ok(&mut a, json!({"do": "share", "on": true}));
    let base = ok(&mut a, json!({"do": "save"}));
    // Somebody else changes one wall, this one another.
    let mut b = App::default();
    ok(&mut b, json!({"do": "open", "text": base}));
    ok(&mut b, json!({"do": "set", "ids": [w[1]], "key": "height", "value": 5000}));
    let theirs = ok(&mut b, json!({"do": "save"}));
    ok(&mut a, json!({"do": "set", "ids": [w[0]], "key": "height", "value": 4000}));
    ok(&mut a, json!({"do": "absorb", "base": base, "theirs": theirs}));
    assert_eq!((height(&mut a, 0), height(&mut a, 1)), (4000., 5000.));
    ok(&mut a, json!({"do": "undo"}));
    assert_eq!((height(&mut a, 0), height(&mut a, 1)), (3000., 5000.));
    ok(&mut a, json!({"do": "redo"}));
    assert_eq!((height(&mut a, 0), height(&mut a, 1)), (4000., 5000.));
}
