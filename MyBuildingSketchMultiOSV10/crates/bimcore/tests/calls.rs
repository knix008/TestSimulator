use bimcore::api::{Answer, App};
use serde_json::{json, Value};

fn ask(a: &mut App, q: Value) -> Result<Value, String> {
    a.call(&q).map(|r| match r {
        Answer::Json(v) => v,
        Answer::Bytes(b) => json!(b.len()),
    })
}

#[test]
fn a_page_can_draw_a_house() {
    let mut a = App::default();
    let w = |x: [f64; 2], y: [f64; 2]| json!({"do": "add", "elem": {"cat": "wall", "ty": "w-ext", "level": 1, "path": [x, y]}});
    let id = ask(&mut a, w([0., 0.], [6000., 0.])).unwrap();
    for (p, q) in [([6000., 0.], [6000., 5000.]), ([6000., 5000.], [0., 5000.]), ([0., 5000.], [0., 0.])] {
        ask(&mut a, w(p, q)).unwrap();
    }
    // A door by a click near the end of the wall is pushed inside it.
    let door = ask(&mut a, json!({"do": "add", "elem": {"cat": "door", "ty": "d-single", "host": id, "path": [[5990, 100]]}})).unwrap();
    let got = ask(&mut a, json!({"do": "get", "ids": [door]})).unwrap();
    assert_eq!(got[0]["values"]["at"], 5550.);
    assert_eq!(ask(&mut a, json!({"do": "rooms", "level": 1})).unwrap().as_array().unwrap().len(), 1);
    assert_eq!(ask(&mut a, json!({"do": "check"})).unwrap(), json!([]));
    ask(&mut a, json!({"do": "move", "ids": [id], "by": [0, -1000]})).unwrap();
    let m = ask(&mut a, json!({"do": "mirror", "ids": [id], "a": [8000, 0], "b": [8000, 1]})).unwrap();
    let g = ask(&mut a, json!({"do": "get", "ids": m})).unwrap();
    assert_eq!(g[0]["elem"]["path"], json!([[16000., -1000.], [10000., -1000.]]));
    for bad in [json!({"do": "nothing"}), json!({}), w([0., 0.], [0., 0.]), json!({"do": "add", "elem": {"cat": "door", "ty": "d-single", "host": 9999}}), json!({"do": "add", "elem": {"cat": "wall", "ty": "sofa3", "level": 1, "path": [[0, 0], [9, 999]]}}), json!({"do": "open", "text": "{}"}), json!({"do": "move", "ids": [id], "by": "x"})] {
        assert!(ask(&mut a, bad.clone()).is_err(), "{bad}");
    }
}

#[test]
fn saving_and_opening_keeps_everything() {
    let mut a = App::default();
    ask(&mut a, json!({"do": "sample", "id": "02"})).unwrap();
    let Answer::Bytes(b) = a.call(&json!({"do": "save"})).unwrap() else { panic!() };
    let before = a.s.doc.clone();
    ask(&mut a, json!({"do": "open", "text": String::from_utf8(b).unwrap()})).unwrap();
    assert_eq!(a.s.doc, before);
}

#[test]
fn scenes_are_laid_out_as_told() {
    let mut a = App::default();
    ask(&mut a, json!({"do": "sample", "id": "01"})).unwrap();
    let raw = a.answer(br#"{"do":"scene","hide":["site"]}"#);
    assert_eq!(raw[0], 0);
    let n = u32::from_le_bytes(raw[1..5].try_into().unwrap()) as usize;
    assert_eq!((n + 5) % 4, 0);
    let h: Value = serde_json::from_slice(&raw[5..5 + n]).unwrap();
    let data = &raw[5 + n..];
    let last = h["pieces"].as_array().unwrap().last().unwrap();
    assert_eq!(last["places"]["at"].as_u64().unwrap() as usize + last["places"]["n"].as_u64().unwrap() as usize * 20, data.len());
    let p = &h["main"]["parts"][0];
    let at = p["at"].as_u64().unwrap() as usize + p["n"].as_u64().unwrap() as usize * 36;
    let id = u32::from_le_bytes(data[at..at + 4].try_into().unwrap());
    assert!(a.s.doc.elems.contains_key(&id));
}

#[test]
fn a_wish_becomes_a_building_and_can_be_undone() {
    let mut a = App::default();
    let s = ask(&mut a, json!({"do": "aiOffline", "wish": "3층 목조 도서관"})).unwrap();
    let st = ask(&mut a, json!({"do": "generate", "scheme": s})).unwrap();
    assert!(st["count"]["wall"].as_u64().unwrap() > 8);
    assert_eq!(ask(&mut a, json!({"do": "undo"})).unwrap(), true);
    assert!(a.s.doc.elems.is_empty());
}

/// Everything the page can ask for beyond drawing and editing, asked the way the page does it.
#[test]
fn the_wider_calls_answer() {
    let mut a = App::default();
    let mut raw = |q: Value| -> Value {
        let out = a.answer(q.to_string().as_bytes());
        if out[0] == 0 { json!({ "ok": out.len() }) } else { serde_json::from_slice(&out).unwrap() }
    };
    let mut ok = |q: Value| { let r = raw(q.clone()); assert!(r["error"].is_null(), "{q}: {r}"); r["ok"].clone() };
    ok(json!({"do": "sample", "id": "03"}));
    for q in [json!({"do": "dimension", "level": 1}), json!({"do": "analysis"}), json!({"do": "energy"}), json!({"do": "sun", "day": 172, "hour": 12}), json!({"do": "circuits", "level": 1}), json!({"do": "schedule", "cat": "circuit"}), json!({"do": "schedule", "cat": "rebar"}), json!({"do": "schedule", "cat": "fitting"}), json!({"do": "scene", "look": {"filters": [{"cat": "wall", "color": "#ff0000"}]}, "tint": {"5": "#00ff00"}})] {
        ok(q);
    }
    ok(json!({"do": "new"}));
    let level = ok(json!({"do": "state"}))["levels"][0]["id"].clone();
    let m = ok(json!({"do": "add", "elem": {"cat": "mass", "ty": "m-mass", "level": level, "path": [[0, 0], [12000, 0], [12000, 9000], [0, 9000]], "p": {"height": 7200}}}));
    ok(json!({"do": "fromMass", "ids": [m], "storey": 3600, "skin": "cw-glass"}));
    let c = json!({"id": "c-box", "name": "Box", "params": [["w", "600"], ["h", "w*2"]], "solids": [{"shape": "box", "w": "w", "d": "w", "h": "h"}]});
    ok(json!({"do": "component", "component": c}));
    ok(json!({"do": "previewComponent", "component": c}));
    let e = ok(json!({"do": "add", "elem": {"cat": "asset", "ty": "c-box", "level": level, "path": [[3000, 3000]]}}));
    assert_eq!(ok(json!({"do": "get", "ids": [e]}))[0]["component"]["h"], 1200.0);
    let round = ok(json!({"do": "polar", "ids": [e], "center": [5000, 5000], "angle": 90, "times": 3}));
    assert_eq!(round.as_array().unwrap().len(), 3);
    ok(json!({"do": "group", "ids": round}));
    assert_eq!(ok(json!({"do": "mates", "ids": [round[0]]})).as_array().unwrap().len(), 3);
    ok(json!({"do": "route", "elem": {"cat": "duct", "ty": "du-supply", "level": level, "path": [[1000, 1000], [9000, 7000]]}}));
    let mut other = App::default();
    other.call(&json!({"do": "sample", "id": "01"})).ok().unwrap();
    let text = other.s.doc.to_json();
    let l = ok(json!({"do": "link", "text": text}));
    ok(json!({"do": "moveLink", "id": l, "x": 40000}));
    assert_eq!(ok(json!({"do": "state"}))["links"][0]["x"], 40000.0);
    ok(json!({"do": "unlink", "id": l}));
    let ifc = bimcore::export::ifc(&other.s.doc);
    ok(json!({"do": "import", "format": "ifc", "text": ifc}));
    assert!(ok(json!({"do": "state"}))["count"]["solid"].as_u64().unwrap() > 20);
    assert!(ask(&mut a, json!({"do": "link", "text": "{}"})).is_err());
}

/// Four walls with a floor on them, made the way the page makes them.
fn hut(a: &mut App) {
    let l = [[0, 0], [9000, 0], [9000, 7000], [0, 7000]];
    for i in 0..4 {
        ask(a, json!({"do": "add", "elem": {"cat": "wall", "ty": "w-ext", "level": 1, "path": [l[i], l[(i + 1) % 4]]}})).unwrap();
    }
    ask(a, json!({"do": "add", "elem": {"cat": "floor", "ty": "f-conc", "level": 1, "path": l}})).unwrap();
}
fn found(a: &mut App, of: &str) -> Vec<String> {
    ask(a, json!({"do": "review", "of": of})).unwrap()["problems"].as_array().unwrap().iter().map(|p| p["rule"].as_str().unwrap().to_string()).collect()
}

#[test]
fn the_review_finds_and_mends() {
    let mut a = App::default();
    // Nothing built, nothing wrong; only the parts there are can be asked for.
    for of in bimcore::review::PARTS {
        assert!(found(&mut a, of).is_empty(), "{of}");
    }
    assert!(ask(&mut a, json!({"do": "review", "of": "luck"})).is_err());
    hut(&mut a);
    // Without rooms the walls are judged all the same.
    assert_eq!(found(&mut a, "energy"), ["thin-insulation"]);
    ask(&mut a, json!({"do": "rooms", "level": 1})).unwrap();
    assert_eq!(found(&mut a, "exits"), ["no-exit"]);
    assert_eq!(found(&mut a, "energy"), ["open-top", "thin-insulation"]);
    assert_eq!(ask(&mut a, json!({"do": "insulate"})).unwrap(), 1);
    assert_eq!(found(&mut a, "energy"), ["open-top"]);
    assert_eq!(ask(&mut a, json!({"do": "insulate"})).unwrap(), 0);
    assert_eq!(found(&mut a, "structure"), ["no-footing"]);
    // The members are sized on a copy, which then takes the place of the building in one step.
    let mut b = App::default();
    ask(&mut b, json!({"do": "open", "text": a.s.doc.to_json()})).unwrap();
    assert_eq!(ask(&mut b, json!({"do": "strengthen"})).unwrap()["added"], 4);
    ask(&mut a, json!({"do": "adopt", "text": b.s.doc.to_json()})).unwrap();
    assert!(found(&mut a, "structure").is_empty());
    assert_eq!(a.s.doc.elems.values().filter(|e| e.cat == "strip").count(), 4);
    ask(&mut a, json!({"do": "undo"})).unwrap();
    assert_eq!(found(&mut a, "structure"), ["no-footing"]);
    assert!(ask(&mut a, json!({"do": "adopt", "text": "{}"})).is_err());
}

#[test]
fn what_it_is_designed_for_follows_the_place() {
    let mut a = App::default();
    let seoul = ask(&mut a, json!({"do": "basis"})).unwrap();
    ask(&mut a, json!({"do": "info", "info": {"place": "jeju", "live": 4}})).unwrap();
    let jeju = ask(&mut a, json!({"do": "basis"})).unwrap();
    assert!(jeju["wind"].as_f64() > seoul["wind"].as_f64() && jeju["live"] == 4.0 && seoul["live"] == 2.5);
    ask(&mut a, json!({"do": "info", "info": {"windSpeed": 50}})).unwrap();
    assert_eq!(ask(&mut a, json!({"do": "basis"})).unwrap()["wind"], 50.0);
}
