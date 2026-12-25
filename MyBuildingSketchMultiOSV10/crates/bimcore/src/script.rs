//! Visual scripts: nodes with inputs and wires between them. Lists run through every node item by
//! item. The result is a set of new elements and changes, taken over as one step.
use crate::component::{eval, Values};
use crate::geom::*;
use crate::model::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Node {
    pub id: String,
    pub kind: String,
    /// Fixed inputs, used where no wire ends.
    pub p: Map<String, Value>,
    pub x: f64,
    pub y: f64,
}
/// From a node to an input of another.
pub type Wire = (String, String, String);
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Script {
    pub nodes: Vec<Node>,
    pub wires: Vec<Wire>,
}

/// kind, Korean, English, inputs (name = usual value).
pub const KINDS: &[(&str, &str, &str, &[(&str, &str)])] = &[
    ("number", "숫자", "Number", &[("value", "1000")]),
    ("series", "수열", "Series", &[("start", "0"), ("step", "1000"), ("count", "5")]),
    ("formula", "수식", "Formula", &[("f", "a*2"), ("a", "0"), ("b", "0"), ("c", "0")]),
    ("point", "점", "Point", &[("x", "0"), ("y", "0")]),
    ("net", "격자점", "Point grid", &[("nx", "4"), ("ny", "3"), ("dx", "6000"), ("dy", "6000")]),
    ("ring", "원 위의 점", "Points on a circle", &[("r", "8000"), ("count", "12"), ("x", "0"), ("y", "0")]),
    ("shift", "점 옮기기", "Move points", &[("points", ""), ("dx", "0"), ("dy", "0")]),
    ("line", "두 점 사이 부재", "Element between points", &[("cat", "wall"), ("type", "w-ext"), ("from", ""), ("to", ""), ("level", "1"), ("height", "3000"), ("offset", "0")]),
    ("chain", "점을 잇는 부재", "Elements along points", &[("cat", "wall"), ("type", "w-ext"), ("points", ""), ("closed", "1"), ("level", "1"), ("height", "3000"), ("offset", "0")]),
    ("place", "점에 놓기", "Place at points", &[("cat", "column"), ("type", "k-rc"), ("points", ""), ("level", "1"), ("height", "3300"), ("rot", "0"), ("offset", "0")]),
    ("area", "면 부재", "Element from an outline", &[("cat", "floor"), ("type", "f-conc"), ("points", ""), ("level", "1"), ("height", "3000"), ("offset", "0")]),
    ("pick", "부재 찾기", "Find elements", &[("cat", "wall"), ("level", "0")]),
    ("set", "값 바꾸기", "Set a value", &[("elements", ""), ("key", "height"), ("value", "3000")]),
];

fn nums(v: &Value) -> Vec<f64> {
    match v {
        Value::Array(a) if a.iter().all(Value::is_number) => a.iter().filter_map(Value::as_f64).collect(),
        Value::Array(a) => a.iter().flat_map(nums).collect(),
        Value::Number(n) => n.as_f64().into_iter().collect(),
        Value::String(s) => s.trim().parse().into_iter().collect(),
        _ => vec![],
    }
}
/// Points travel as {"p": [[x, y], …]}.
fn points(v: &Value) -> Vec<P2> {
    match v {
        Value::Object(o) => o.get("p").and_then(|p| serde_json::from_value(p.clone()).ok()).unwrap_or_default(),
        Value::Array(a) => a.iter().flat_map(points).collect(),
        _ => vec![],
    }
}
const MOST: usize = 5000;

/// Runs a script on the model; answers what every node gave, for the page to show.
pub fn run(d: &mut Doc, s: &Script) -> Result<Map<String, Value>, String> {
    // Each node after the ones it needs.
    let mut order: Vec<&Node> = vec![];
    let mut left: Vec<&Node> = s.nodes.iter().collect();
    while !left.is_empty() {
        let n = left.len();
        let (ready, rest): (Vec<&Node>, Vec<&Node>) = left.iter().partition(|n| s.wires.iter().filter(|w| w.1 == n.id).all(|w| order.iter().any(|o| o.id == w.0) || !s.nodes.iter().any(|x| x.id == w.0)));
        order.extend(ready);
        left = rest;
        if left.len() == n {
            return Err("the wires run in a circle".into());
        }
    }
    let mut out: Map<String, Value> = Map::new();
    let mut made = 0;
    for n in order {
        let kind = KINDS.iter().find(|k| k.0 == n.kind).ok_or(format!("unknown node {}", n.kind))?;
        let fail = |e: String| format!("{}: {e}", n.id);
        let mut inp: HashMap<&str, Value> = HashMap::new();
        for (k, plain) in kind.3 {
            let wired: Vec<Value> = s.wires.iter().filter(|w| w.1 == n.id && w.2 == *k).filter_map(|w| out.get(&w.0).cloned()).collect();
            inp.insert(k, match wired.len() { 0 => n.p.get(*k).cloned().unwrap_or_else(|| (*plain).into()), 1 => wired[0].clone(), _ => wired.into() });
        }
        let list = |k: &str| nums(&inp[k]);
        let one = |k: &str| list(k).first().copied().unwrap_or(0.0);
        let text = |k: &str| inp[k].as_str().unwrap_or("").to_string();
        // The i-th of a list; a short list repeats its last.
        let nth = |v: &[f64], i: usize| v.get(i).or(v.last()).copied().unwrap_or(0.0);
        let level = |d: &Doc, i: usize, l: &[f64]| -> Result<Id, String> { let k = nth(l, i).round() as usize; d.levels.iter().filter(|l| l.z >= 0.0).nth(k.max(1) - 1).map(|l| l.id).ok_or(format!("there is no level {k}")) };
        let pts = |p: Vec<P2>| json!({ "p": p });
        let mut add = |d: &mut Doc, path: Vec<P2>, i: usize| -> Result<Value, String> {
            made += 1;
            if made > MOST {
                return Err(format!("more than {MOST} elements"));
            }
            let mut p = Map::new();
            for k in ["height", "offset", "rot"].into_iter().filter(|k| inp.contains_key(k)) {
                p.insert(k.into(), nth(&nums(&inp[k]), i).into());
            }
            let (cat, ty) = (text("cat"), text("type"));
            let fits = if cat == "asset" { crate::assets::find(&ty).is_some() || d.components.iter().any(|c| c.id == ty) } else { d.ty(&ty).is_some_and(|t| t.cat == cat) };
            if !fits {
                return Err(format!("type {ty} does not fit {cat}"));
            }
            Ok(d.add(Elem { cat, ty, level: level(d, i, &nums(&inp["level"]))?, path, p, ..Default::default() }).into())
        };
        let v: Value = match n.kind.as_str() {
            "number" => json!(list("value")),
            "series" => (0..(one("count").max(0.0) as usize).min(MOST)).map(|i| one("start") + one("step") * i as f64).collect::<Vec<_>>().into(),
            "formula" => {
                let v = ["a", "b", "c"].map(|k| (k, list(k)));
                let len = v.iter().map(|x| x.1.len()).max().unwrap_or(1).max(1);
                let f = text("f");
                (0..len).map(|i| eval(&f, &v.iter().map(|(k, l)| (k.to_string(), nth(l, i))).chain([("i".into(), i as f64)]).collect::<Values>())).collect::<Result<Vec<_>, _>>().map_err(fail)?.into()
            }
            "point" => {
                let (x, y) = (list("x"), list("y"));
                pts((0..x.len().max(y.len())).map(|i| p2(nth(&x, i), nth(&y, i))).collect())
            }
            "net" => {
                let (nx, ny) = ((one("nx") as usize).min(200), (one("ny") as usize).min(200));
                pts((0..ny).flat_map(|j| (0..nx).map(move |i| (i, j))).map(|(i, j)| p2(i as f64 * one("dx"), j as f64 * one("dy"))).collect())
            }
            "ring" => {
                let c = (one("count") as usize).clamp(3, 720);
                pts((0..c).map(|i| p2(one("x"), one("y")) + p2(nth(&list("r"), i), 0.).rotated(std::f64::consts::TAU * i as f64 / c as f64)).collect())
            }
            "shift" => {
                let (x, y) = (list("dx"), list("dy"));
                pts(points(&inp["points"]).into_iter().enumerate().map(|(i, p)| p + p2(nth(&x, i), nth(&y, i))).collect())
            }
            "line" => {
                let (a, b) = (points(&inp["from"]), points(&inp["to"]));
                (0..a.len().min(b.len())).filter(|i| a[*i].dist(b[*i]) > 10.).map(|i| add(d, vec![a[i], b[i]], i)).collect::<Result<Vec<_>, _>>().map_err(fail)?.into()
            }
            "chain" => {
                let mut p = points(&inp["points"]);
                if one("closed") != 0.0 && p.len() > 2 {
                    p.push(p[0]);
                }
                p.windows(2).enumerate().filter(|(_, s)| s[0].dist(s[1]) > 10.).map(|(i, s)| add(d, s.to_vec(), i)).collect::<Result<Vec<_>, _>>().map_err(fail)?.into()
            }
            "place" => points(&inp["points"]).into_iter().enumerate().map(|(i, p)| add(d, vec![p], i)).collect::<Result<Vec<_>, _>>().map_err(fail)?.into(),
            "area" => {
                let p = points(&inp["points"]);
                if p.len() < 3 {
                    return Err(fail("the outline is too small".into()));
                }
                // One for each level that comes in.
                (0..list("level").len().max(1)).map(|i| add(d, p.clone(), i)).collect::<Result<Vec<_>, _>>().map_err(fail)?.into()
            }
            "pick" => {
                let l = if one("level") > 0.0 { Some(level(d, 0, &list("level")).map_err(fail)?) } else { None };
                d.elems.values().filter(|e| e.cat == text("cat") && l.is_none_or(|l| l == e.level)).map(|e| e.id).collect::<Vec<_>>().into()
            }
            _ => {
                let v = list("value");
                let ids = nums(&inp["elements"]);
                for (i, id) in ids.iter().enumerate() {
                    let v = if v.is_empty() { inp["value"].clone() } else { nth(&v, i).into() };
                    crate::edit::set(d, &[*id as Id], &text("key"), &v).map_err(fail)?;
                }
                ids.into()
            }
        };
        out.insert(n.id.clone(), v);
    }
    Ok(out)
}
