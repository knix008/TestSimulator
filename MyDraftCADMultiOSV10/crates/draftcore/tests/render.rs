//! Pictures of products, measured at their pixels.
use draftcore::render::{Look, Render};
use serde_json::{json, Value};

/// A box as 12 triangles with flat faces.
fn block(low: [f32; 3], high: [f32; 3], c: [f32; 3]) -> Vec<f32> {
    let mut out = vec![];
    for k in 0..3 {
        for up in [false, true] {
            let (u, v) = ((k + 1) % 3, (k + 2) % 3);
            let at = |a: bool, b: bool| {
                let mut p = [0.0; 3];
                p[k] = if up { high[k] } else { low[k] };
                p[u] = if a { high[u] } else { low[u] };
                p[v] = if b { high[v] } else { low[v] };
                p
            };
            let mut n = [0.0; 3];
            n[k] = if up { 1.0 } else { -1.0 };
            let q = [at(false, false), at(true, false), at(true, true), at(false, true)];
            for t in [[0, 1, 2], [0, 2, 3]] {
                t.iter().for_each(|&i| out.extend(q[i]));
                (0..3).for_each(|_| out.extend(n));
                out.extend(c);
            }
        }
    }
    out
}
fn look(more: Value) -> Look {
    let mut l = json!({ "w": 60, "h": 60, "eye": [0, -200, 10], "x": [1, 0, 0], "y": [0, 0, 1], "z": [0, -1, 0], "half": 0.2, "floor": 0.0, "lamp": [-60, 45],
        "back": [[0.9, 0.9, 0.9], [0.9, 0.9, 0.9]], "stuff": [{ "count": 12, "rough": 0.5 }] });
    for (k, v) in more.as_object().unwrap() {
        l[k] = v.clone();
    }
    serde_json::from_value(l).unwrap()
}
/// The mean of a square of the picture after some rounds.
fn mean(r: &Render, at: [usize; 2], half: usize, rounds: u32) -> [f32; 4] {
    let w = r.size().0;
    let mut sum = [0.0; 4];
    let mut n = 0.0;
    for k in 0..rounds {
        let row = r.rows(at[1] - half, at[1] + half + 1, k);
        for j in 0..2 * half + 1 {
            for i in at[0] - half..=at[0] + half {
                (0..4).for_each(|c| sum[c] += row[(j * w + i) * 4 + c]);
                n += 1.0;
            }
        }
    }
    sum.map(|v| v / n)
}
const RED: [f32; 3] = [0.8, 0.1, 0.1];
fn cube() -> Vec<f32> {
    block([-10.0, -10.0, 0.0], [10.0, 10.0, 20.0], RED)
}

#[test]
fn a_product_stands_before_its_backdrop() {
    for place in ["studio", "day", "soft"] {
        let r = Render::new(look(json!({ "place": place })), &cube()).unwrap();
        let body = mean(&r, [30, 30], 5, 24);
        assert!(body[0] > body[1] * 2.5 && body[0] > 0.05 && body[0] < 1.5, "{place}: {body:?}");
        // 0.9 as it is seen is 0.787 of the light.
        let back = mean(&r, [30, 2], 2, 4);
        assert!((back[1] - 0.787).abs() < 0.005, "{place}: {back:?}");
    }
}
#[test]
fn an_empty_floor_goes_over_into_the_backdrop() {
    for place in ["studio", "day", "soft"] {
        let l = json!({ "place": place, "eye": [500, -200, 60], "stuff": [{ "count": 12 }] });
        let r = Render::new(look(l), &cube()).unwrap();
        let floor = mean(&r, [30, 55], 4, 200);
        assert!(floor[..3].iter().all(|v| (v - 0.787).abs() < 0.03), "{place}: {floor:?}");
    }
}
#[test]
fn a_product_throws_a_shadow() {
    // Seen from above, the lamp to the right: the floor left of the box is dark.
    let top = json!({ "place": "day", "flat": true, "half": 60, "eye": [0, 0, 300], "x": [1, 0, 0], "y": [0, 1, 0], "z": [0, 0, 1], "lamp": [0, 45] });
    let r = Render::new(look(top.clone()), &cube()).unwrap();
    let (dark, lit) = (mean(&r, [21, 30], 1, 60)[1], mean(&r, [45, 30], 1, 60)[1]);
    assert!(dark < lit * 0.6, "{dark} {lit}");
    // Without a backdrop the shadow is what covers, and the rest is empty.
    let mut l = top;
    l["empty"] = json!(true);
    let r = Render::new(look(l), &cube()).unwrap();
    let (dark, lit, body) = (mean(&r, [21, 30], 1, 60), mean(&r, [57, 57], 2, 200), mean(&r, [30, 30], 2, 8));
    assert!(dark[3] > 0.4 && dark[0] == 0.0 && lit[3].abs() < 0.06 && body[3] == 1.0, "{dark:?} {lit:?} {body:?}");
}
#[test]
fn metal_mirrors_and_glass_lets_through() {
    let two = |stuff: Value| {
        let mut n = block([-10.0, -10.0, 0.0], [10.0, 10.0, 20.0], [0.95, 0.95, 0.95]);
        n.extend(block([-30.0, 40.0, 0.0], [30.0, 42.0, 60.0], [0.05, 0.8, 0.05]));
        Render::new(look(json!({ "stuff": [stuff, { "count": 12, "rough": 0.9 }] })), &n).unwrap()
    };
    let green = |r: &Render| {
        let c = mean(r, [30, 30], 4, 60);
        c[1] / c[0]
    };
    let (solid, glass) = (green(&two(json!({ "count": 12, "rough": 0.5 }))), green(&two(json!({ "count": 12, "clear": 1.0 }))));
    assert!(solid < 1.5 && glass > 3.0, "{solid} {glass}");
    // A mirror below a red board shows it; a dull face does not.
    let sees = |rough: f32| {
        let mut n = block([-50.0, -50.0, -2.0], [50.0, 50.0, 0.0], [0.9, 0.9, 0.9]);
        n.extend(block([-50.0, 50.0, 0.0], [50.0, 52.0, 100.0], RED));
        let l = json!({ "floor": null, "eye": [0, -100, 60], "z": [0, -0.857, 0.514], "y": [0, 0.514, 0.857], "stuff": [{ "count": 12, "metal": 1, "rough": rough }, { "count": 12, "rough": 1 }] });
        let c = mean(&Render::new(look(l), &n).unwrap(), [30, 30], 3, 60);
        c[0] / c[1]
    };
    assert!(sees(0.05) > 3.0 && sees(1.0) < sees(0.05) * 0.6, "{} {}", sees(0.05), sees(1.0));
}
#[test]
fn nothing_shines_more_than_it_receives() {
    // White bodies in even light must not look brighter than that light.
    for (metal, rough) in [(0.0, 0.2), (0.0, 1.0), (1.0, 0.05), (1.0, 0.4)] {
        let n = block([-10.0, -10.0, 0.0], [10.0, 10.0, 20.0], [1.0, 1.0, 1.0]);
        let r = Render::new(look(json!({ "place": "soft", "power": 0.0, "floor": null, "stuff": [{ "count": 12, "metal": metal, "rough": rough }] })), &n).unwrap();
        let c = mean(&r, [30, 30], 6, 60)[1];
        assert!(c < 0.92 && c > 0.72, "{metal} {rough}: {c}");
    }
}
#[test]
fn the_same_round_is_the_same_and_rows_fit_together() {
    let r = Render::new(look(json!({ "open": 2.0, "focus": 190.0 })), &cube()).unwrap();
    let all = r.rows(0, 60, 7);
    let mut parts = r.rows(0, 25, 7);
    parts.extend(r.rows(25, 60, 7));
    assert_eq!(all, parts);
    assert!(all != r.rows(0, 60, 8) && all.iter().all(|v| v.is_finite()));
}
#[test]
fn uneven_models_are_split_up() {
    // Two crowds with nothing between them, as rounded edges on a large box.
    let mut n = cube();
    for i in 0..400 {
        let x = i as f32 * 0.01 + if i % 2 == 0 { 0.0 } else { 500.0 };
        n.extend(block([x, 0.0, 0.0], [x + 0.01, 1.0, 1.0], RED));
    }
    let r = Render::new(look(json!({ "stuff": [{ "count": 401 * 12 }] })), &n).unwrap();
    assert!(r.most() <= 16, "{} triangles in one place", r.most());
}
#[test]
fn odd_models_do_no_harm() {
    let empty = Render::new(look(json!({ "stuff": [] })), &[]).unwrap();
    assert!(mean(&empty, [30, 30], 5, 3)[0] > 0.5);
    assert!(Render::new(look(json!({})), &[1.0; 20]).is_err());
    let mut n = cube();
    n[4] = f32::NAN;
    n[21..30].fill(0.0);
    let r = Render::new(look(json!({})), &n).unwrap();
    assert!(r.rows(0, 60, 0).iter().all(|v| v.is_finite()));
    // Many triangles in one place cannot be halved.
    let same: Vec<f32> = (0..50).flat_map(|_| cube()).collect();
    let r = Render::new(look(json!({ "stuff": [{ "count": 0 }, { "count": 600 }] })), &same).unwrap();
    assert!(r.rows(20, 30, 0).iter().all(|v| v.is_finite()));
    assert!(draftcore::render::read(&[9, 0, 0, 0, 1]).is_err());
}
