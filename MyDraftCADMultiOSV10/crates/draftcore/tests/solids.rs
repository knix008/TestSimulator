//! What drawings look like in space: the heights they carry, views put together, profiles about an axis.
use draftcore::model::Doc;
use draftcore::session::Session;
use draftcore::solids::{make, ways, Piece};
use serde_json::{json, Value};

fn sample(id: &str) -> Doc {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("../../samples/{id}.en.mdc"));
    serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
}
/// The commands of one way, without the sketches: [id, params].
fn steps(d: &Doc, how: &str) -> Vec<(String, Value)> {
    let (s, lost) = make(d, &[], how, false).unwrap_or_else(|| panic!("nothing by {how}"));
    assert!(lost.is_empty(), "{lost:?}");
    s.0.into_iter().map(|s| (s[0].as_str().unwrap().to_string(), s[1].clone())).filter(|s| !s.0.starts_with("sketch.") && s.0 != "paint").collect()
}
/// Layers for hidden lines and centre lines, then what is typed.
fn draw(lines: &[(&str, &str)]) -> Doc {
    let mut s = Session::default();
    s.change(|d| for (n, l) in [("hidden", "dash"), ("centre", "center")] { let mut layer = draftcore::model::Layer::new(n); layer.line = l.into(); d.layers.push(layer) });
    for (layer, text) in lines { s.doc.current = layer.to_string(); s.script(text).unwrap(); }
    s.doc
}

#[test]
fn every_example_knows_how_it_stands() {
    let index: Value = serde_json::from_slice(&std::fs::read(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../samples/index.json")).unwrap()).unwrap();
    for s in index["samples"].as_array().unwrap() {
        let id = s["id"].as_str().unwrap();
        let d = sample(id);
        let best = if id == "bracket" { "views" } else { "parts" };
        assert_eq!(ways(&d, &[])["best"], best, "{id}");
        assert!(!steps(&d, best).is_empty(), "{id}");
    }
}

#[test]
fn heights_follow_the_unit_and_the_lines() {
    let mut s = Session::default();
    s.doc = sample("chair");
    let at = |d: &Doc| steps(d, "parts").iter().map(|s| s.1["distance"].as_f64().unwrap()).collect::<Vec<_>>();
    let was = at(&s.doc);
    // The same drawing in centimetres is as large as before.
    s.change(|d| { let k = d.unit_mm() / 10.0; d.unit = "cm".into(); let m = draftcore::geom::Map::scale(draftcore::geom::P(0.0, 0.0), k, k); for e in &mut d.entities { let n = e.shape.moved(&m); std::rc::Rc::make_mut(e).shape = n } d.pieces = std::mem::take(&mut d.pieces).into_iter().map(|p| p.scaled(k)).collect() });
    assert!(at(&s.doc).iter().zip(&was).all(|(a, b)| (a - b).abs() < 1e-9), "{:?} {was:?}", at(&s.doc));
    // What was deleted is missing in the model, and is told.
    s.change(|d| d.entities.retain(|e| e.layer != "visible"));
    assert!(make(&s.doc, &[], "parts", false).is_none());
    // Unknown words in a piece are no silent mistake.
    assert!(serde_json::from_value::<Piece>(json!({ "name": "a", "hight": 3 })).is_err());
}

#[test]
fn views_are_found_and_put_together() {
    // A plate 80 × 50 × 20 with a pin of 20 on it, 15 high, and a hole of 10 beside it, 12 deep from above.
    let front = "rec;0,0;80,20;k;li;15,20;15,35;35,35;35,20;;k";
    let top = "rec;0,100;80,150;k;ci;25,125;10;k;ci;60,125;5;k";
    let side = "rec;130,0;180,20;k;li;145,20;145,35;165,35;165,20;;k";
    let hidden = "li;55,20;55,8;;k;li;65,20;65,8;;k;li;150,20;150,8;;k;li;160,20;160,8;;k";
    let d = draw(&[("0", front), ("0", top), ("0", side), ("hidden", hidden)]);
    assert_eq!(ways(&d, &[])["best"], "views");
    let l = steps(&d, "views");
    let told: Vec<(&str, f64, f64)> = l.iter().map(|s| (s.1["operation"].as_str().unwrap(), s.1["start_offset"].as_f64().unwrap(), s.1["distance"].as_f64().unwrap())).collect();
    assert_eq!(told, [("new", 0.0, 20.0), ("join", 0.0, 35.0), ("cut", 8.0, 12.0)], "from above alone: {l:?}");
    // First angle: the top view below, what is seen from the left at the right.
    let d = draw(&[("0", "rec;0,0;60,40;k"), ("0", "rec;0,-80;60,-50;k"), ("0", "li;100,0;130,0;130,40;120,40;120,10;100,10;100,0;;k")]);
    let (s, _) = make(&d, &[], "views", false).unwrap();
    let text = s.0.iter().rev().find(|s| s[0] == "sketch.insert_dxf").unwrap()[1]["text"].as_str().unwrap().to_string();
    let lines: Vec<&str> = text[text.find("ENTITIES").unwrap()..].lines().map(str::trim).collect();
    let corners: Vec<(f64, f64)> = lines.windows(4).filter(|w| w[0] == "10" && w[2] == "20").map(|w| (w[1].parse().unwrap(), w[3].parse().unwrap())).collect();
    // At the right of the sheet is the front: the high part stands there.
    assert!(corners.iter().any(|c| (c.0 - 10.0).abs() < 1e-6 && (c.1 - 40.0).abs() < 1e-6) && !corners.iter().any(|c| c.0 > 10.1 && c.1 > 10.1), "{corners:?}");
    // A round top is as high as it is drawn, not as its corners when it is made of short lines.
    assert!(steps(&sample("bracket"), "views").iter().any(|s| s.1["distance"] == 84.0));
    // Two shapes that merely lie side by side are no views of one part.
    let d = draw(&[("0", "rec;0,0;60,40;k;rec;100,10;130,45;k")]);
    assert_eq!(ways(&d, &[])["ways"], json!([]));
}

#[test]
fn a_part_round_in_one_view_is_turned() {
    let l = steps(&sample("flange"), "views");
    assert_eq!(l[0].0, "solid.revolve", "{l:?}");
    let cuts: Vec<f64> = l[1..].iter().map(|s| { assert_eq!(s.1["operation"], "cut"); s.1["distance"].as_f64().unwrap() }).collect();
    // The bore through all, and the eight holes through the disc.
    assert!(cuts.iter().filter(|d| (**d - 18.0).abs() < 1e-6).count() == 8 && cuts.iter().filter(|d| (**d - 50.0).abs() < 1e-6).count() == 1 && cuts.len() == 9, "{cuts:?}");
}

#[test]
fn a_profile_on_both_sides_of_a_centre_line_is_turned() {
    let body = "rec;0,-10;40,10;k;rec;40,-20;70,20;k";
    let d = draw(&[("0", body), ("centre", "li;-5,0;75,0;;k"), ("hidden", "li;0,5;30,5;;k;li;0,-5;30,-5;;k")]);
    assert_eq!((ways(&d, &[])["best"].clone(), ways(&d, &[])["ways"].clone()), (json!("axis"), json!(["axis"])));
    let l = steps(&d, "axis");
    assert!(l.len() == 2 && l.iter().all(|s| s.0 == "solid.revolve") && l[1].1["operation"] == "cut", "the body and its bore: {l:?}");
    assert_eq!(l[0].1["axis"], json!({ "origin": [0.0, 20.0, 0.0], "dir": [1, 0, 0] }));
    // Not alike on both sides, or with a second centre line across: no turned part.
    assert_eq!(ways(&draw(&[("0", "rec;0,-10;40,10;k;rec;40,-20;70,10;k"), ("centre", "li;-5,-5;75,-5;;k")]), &[])["ways"], json!([]));
    assert_eq!(ways(&draw(&[("0", "rec;0,-10;40,10;k"), ("centre", "li;-5,0;45,0;;k;li;20,-15;20,15;;k")]), &[])["ways"], json!([]));
}

#[test]
fn a_plain_outline_gets_a_thickness_that_suits_it() {
    let high = |t: &str| ways(&draw(&[("0", t)]), &[])["high"].as_f64().unwrap();
    assert_eq!((high("rec;0,0;100,60;k"), high("rec;0,0;1000,600;k"), high("rec;0,0;4,3;k")), (8.0, 80.0, 0.4));
    assert_eq!(ways(&draw(&[("0", "li;0,0;50,0;50,30;;k")]), &[])["best"], "walls");
}
