//! What the project itself defines: named values and formulas, locked dimensions, parameters of
//! its own, materials, and what is no longer used.
use crate::component::{eval, Values};
use crate::edit;
use crate::geom::*;
use crate::model::*;
use serde_json::{json, Value};

/// The named values of the project: `info.globals` = [[name, formula], …]; later ones may use earlier ones.
pub fn globals(d: &Doc) -> Result<Values, String> {
    let mut v = Values::new();
    for g in d.info.get("globals").and_then(Value::as_array).into_iter().flatten() {
        let (name, f) = (g[0].as_str().unwrap_or(""), g[1].as_str().map_or_else(|| g[1].to_string(), String::from));
        if !name.chars().next().is_some_and(char::is_alphabetic) || !name.chars().all(|c| c.is_alphanumeric() || c == '_') {
            return Err(format!("{name}: a name starts with a letter and has letters and digits"));
        }
        v.insert(name.into(), eval(&f, &v).map_err(|e| format!("{name}: {e}"))?);
    }
    Ok(v)
}

/// Brings everything that follows a rule to where the rule wants it: heights of levels
/// (`info.levels` = {level: formula}), values of elements (`=` = {key: formula}), locked and equal
/// dimensions. `before` tells which side of a dimension was moved just now, so that the other follows.
pub fn settle(d: &mut Doc, before: Option<&Doc>) -> Result<(), String> {
    let vars = globals(d)?;
    if let Some(l) = d.info.get("levels").and_then(Value::as_object).cloned() {
        for (id, f) in l {
            let z = eval(f.as_str().unwrap_or("0"), &vars).map_err(|e| format!("level: {e}"))?;
            if let Some(l) = d.levels.iter_mut().find(|l| l.id.to_string() == id) {
                l.z = z;
            }
        }
        d.sort_levels();
    }
    for e in d.elems.values_mut() {
        let Some(own) = e.p.get("=").and_then(Value::as_object).cloned() else { continue };
        for (k, f) in own {
            let v = eval(f.as_str().unwrap_or("0"), &vars).map_err(|m| format!("{k}: {m}"))?;
            if e.p.get(&k).and_then(Value::as_f64) != Some(v) {
                e.p.insert(k, v.into());
            }
        }
    }
    let held: Vec<Elem> = d.elems.values().filter(|e| e.cat == "note" && (e.p.contains_key("lock") || e.p.get("eq") == Some(&json!(true)))).cloned().collect();
    if held.is_empty() {
        return Ok(());
    }
    // Twice, for chains where one move undoes another.
    for _ in 0..2 {
        for n in &held {
            hold(d, n, &vars, before)?;
        }
    }
    Ok(())
}

fn hold(d: &mut Doc, n: &Elem, vars: &Values, before: Option<&Doc>) -> Result<(), String> {
    let anchors: Vec<Value> = n.p.get("anchors").and_then(Value::as_array).cloned().unwrap_or_default();
    let find = |d: &Doc, i: usize| crate::notes::anchored(d, anchors.get(i)?);
    let count = n.path.len();
    let (Some(first), Some(last)) = (find(d, 0), find(d, count.saturating_sub(1))) else { return Ok(()) };
    let u = match n.p.get("dir").and_then(|v| serde_json::from_value::<P2>(v.clone()).ok()) {
        Some(u) => u.unit(),
        None => match n.p.get("along").and_then(Value::as_str) { Some("x") => p2(1., 0.), Some("y") => p2(0., 1.), _ => (last.2 - first.2).unit() },
    };
    let want: Vec<f64> = if n.p.get("eq") == Some(&json!(true)) {
        let step = (last.2 - first.2).dot(u) / (count - 1) as f64;
        vec![step; count - 1]
    } else {
        let v = match &n.p["lock"] {
            Value::String(f) => eval(f, vars).map_err(|e| format!("dimension: {e}"))?,
            v => v.as_f64().ok_or("dimension: no number")?,
        };
        vec![v; count - 1]
    };
    let moved = |id: Id| before.is_some_and(|b| b.elems.get(&id).is_some_and(|o| Some(&o.path) != d.elems.get(&id).map(|e| &e.path)));
    // The one that was moved by hand leads.
    let lead_last = count == 2 && moved(last.0) && !moved(first.0);
    for i in 1..count {
        let (Some(a), Some(b)) = (find(d, i - 1), find(d, i)) else { continue };
        let now = (b.2 - a.2).dot(u);
        let to = want[i - 1] * if now < 0.0 { -1.0 } else { 1.0 };
        let by = to - now;
        if by.abs() < 0.01 {
            continue;
        }
        if a.0 == b.0 {
            // Both ends of one element: it gets longer or shorter. A place on its line cannot be held.
            if anchors[i].get(2).is_some() {
                continue;
            }
            d.elems.get_mut(&b.0).unwrap().path[b.1] = b.2 + u * by;
        } else if lead_last {
            edit::shift(d, &[a.0], u * -by);
        } else {
            edit::shift(d, &[b.0], u * by);
        }
    }
    Ok(())
}

/// The materials, with those the project changed or added: {id, ko, en, color, rough, metal, opacity,
/// hatch, conduct (W/mK), density (kg/m³), price (for each m³)}.
pub fn materials(d: &Doc) -> Vec<Value> {
    let mut out: Vec<Value> = crate::export::MATERIALS.iter().map(|m| json!({"id": m.0, "ko": m.1, "en": m.2, "color": m.3, "rough": m.4, "metal": m.5, "opacity": m.6, "conduct": crate::energy::conduct(m.0), "density": density(m.0)})).collect();
    for m in d.info.get("materials").and_then(Value::as_array).into_iter().flatten() {
        match out.iter_mut().find(|o| o["id"] == m["id"]) {
            Some(o) => o.as_object_mut().unwrap().extend(m.as_object().cloned().unwrap_or_default()),
            None => out.push(m.clone()),
        }
    }
    out
}

/// kg/m³, usual values.
pub fn density(m: &str) -> f64 {
    match m {
        "concrete" => 2400., "brick" => 1900., "stone" => 2600., "wood" => 550., "white" | "plaster" => 1300., "board" => 800., "block" => 1400., "insulation" => 30., "air" => 1.2, "tile" => 2200., "screed" => 2000.,
        "carpet" => 300., "acoustic" => 400., "membrane" => 1100., "rooftile" | "terracotta" | "ceramic" => 2000., "oak" | "walnut" | "darkwood" | "ash" | "whitewood" | "blackwood" => 700., "pine" | "rattan" => 500., "chrome" | "blackmetal" | "whitemetal" | "greymetal" | "corten" => 7850., "brass" | "copper" => 8600., "marble" | "blackmarble" | "granite" => 2700., "travertine" => 2400., "zinc" => 7100., "glass" => 2500., "aluminium" => 2700., "steel" | "galvanized" | "rebar" => 7850., "water" => 1000., "grass" => 1500., "asphalt" => 2300., _ => 1000.,
    }
}

/// A value the project gives a material.
pub fn of_material(d: &Doc, id: &str, key: &str) -> Option<f64> {
    d.info.get("materials")?.as_array()?.iter().find(|m| m["id"] == id)?.get(key)?.as_f64()
}

/// Everything nothing uses: types beyond the usual ones, components, materials, groups, marks of
/// views that are gone. `drop`: takes them away.
pub fn unused(d: &mut Doc, drop: bool) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = vec![];
    // What elements use, and what those types are stacked from.
    let mut need: std::collections::BTreeSet<String> = d.elems.values().map(|e| e.ty.clone()).collect();
    loop {
        let more: Vec<String> = d.types.iter().filter(|t| need.contains(&t.id)).filter_map(|t| t.p.get("stack")?.as_array()).flatten().filter_map(|s| s["ty"].as_str()).filter(|s| !need.contains(*s)).map(String::from).collect();
        if more.is_empty() {
            break;
        }
        need.extend(more);
    }
    out.extend(d.types.iter().filter(|t| !need.contains(&t.id)).map(|t| ("type".to_string(), t.id.clone())));
    out.extend(d.components.iter().filter(|c| !need.contains(&c.id)).map(|c| ("component".to_string(), c.id.clone())));
    let text = serde_json::to_string(&(&d.types, &d.elems, &d.components)).unwrap_or_default();
    out.extend(d.info.get("materials").and_then(Value::as_array).into_iter().flatten().filter_map(|m| m["id"].as_str()).filter(|m| crate::export::MATERIALS.iter().all(|k| k.0 != *m) && !text.contains(&format!("\"{m}\""))).map(|m| ("material".to_string(), m.to_string())));
    out.extend(d.groups.keys().filter(|g| !d.elems.values().any(|e| e.p.get("group").and_then(Value::as_u64) == Some(**g as u64))).map(|g| ("group".to_string(), g.to_string())));
    let views: Vec<&str> = d.views.iter().filter_map(|v| v["id"].as_str()).collect();
    out.extend(d.elems.values().filter(|e| e.cat == "note" && e.p.get("view").and_then(Value::as_str).is_some_and(|v| !v.is_empty() && !views.contains(&v))).map(|e| ("note".to_string(), e.id.to_string())));
    if drop {
        let gone = |k: &str, id: &str| out.iter().any(|o| o.0 == k && o.1 == id);
        d.types.retain(|t| !gone("type", &t.id));
        d.components.retain(|c| !gone("component", &c.id));
        d.groups.retain(|g, _| !gone("group", &g.to_string()));
        d.elems.retain(|i, e| e.cat != "note" || !gone("note", &i.to_string()));
        if let Some(Value::Array(m)) = d.info.get_mut("materials") {
            m.retain(|m| !gone("material", m["id"].as_str().unwrap_or("")));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::edit::Session;

    #[test]
    fn rules_hold_the_model() {
        let mut s = Session::open(Doc::default());
        let wall = |d: &mut Doc, y: f64| d.add(Elem { cat: "wall".into(), ty: "w-core".into(), level: 1, path: vec![p2(0., y), p2(5000., y)], ..Default::default() });
        let w: Vec<Id> = [0., 1000., 4000.].iter().map(|y| s.change(|d| Ok(wall(d, *y))).unwrap()).collect();
        let dim = |a: &[(Id, usize)], more: Value| { let mut p = json!({"kind": "dim", "along": "y", "anchors": a}); p.as_object_mut().unwrap().extend(more.as_object().unwrap().clone()); Elem { cat: "note".into(), level: 1, path: vec![P2::default(); a.len()], p: p.as_object().unwrap().clone(), ..Default::default() } };
        s.change(|d| { d.info.insert("globals".into(), json!([["bay", "2400"], ["storey", "bay*1.5"]])); d.info.insert("levels".into(), json!({"2": "storey"})); Ok(()) }).unwrap();
        assert_eq!(s.doc.level_z(2), 3600.);
        let lock = s.change(|d| Ok(d.add(dim(&[(w[0], 0), (w[1], 0)], json!({"lock": "bay"}))))).unwrap();
        let y = |s: &Session, i: usize| s.doc.elems[&w[i]].path[0].y;
        assert_eq!(y(&s, 1), 2400.);
        // Whichever is moved, the other follows.
        s.change(|d| Ok(edit::shift(d, &[w[0]], p2(0., 100.)))).unwrap();
        assert_eq!((y(&s, 0), y(&s, 1)), (100., 2500.));
        s.change(|d| Ok(edit::shift(d, &[w[1]], p2(0., -100.)))).unwrap();
        assert_eq!((y(&s, 0), y(&s, 1)), (0., 2400.));
        // The value goes, the rule changes, a height follows it.
        s.change(|d| { d.info.insert("globals".into(), json!([["bay", "3000"], ["storey", "bay+300"]])); d.elems.get_mut(&w[2]).unwrap().p.insert("=".into(), json!({"height": "storey-200"})); Ok(()) }).unwrap();
        assert_eq!((y(&s, 1), s.doc.num(&s.doc.elems[&w[2]], "height"), s.doc.level_z(2)), (3000., 3100., 3300.));
        s.change(|d| Ok(d.remove(&[lock]))).unwrap();
        s.change(|d| Ok(d.add(dim(&[(w[0], 0), (w[1], 0), (w[2], 0)], json!({"eq": true}))))).unwrap();
        assert_eq!(y(&s, 1), 2000.);
        // A formula that cannot be worked out leaves everything as it was.
        assert!(s.change(|d| { d.info.insert("globals".into(), json!([["bay", "nothing*2"]])); Ok(()) }).is_err());
        assert_eq!(s.doc.level_z(2), 3300.);
    }

    #[test]
    fn unused_things_go() {
        let mut d = Doc::default();
        d.add(Elem { cat: "wall".into(), ty: "w-core".into(), level: 1, path: vec![p2(0., 0.), p2(1., 0.)], ..Default::default() });
        d.info.insert("materials".into(), json!([{"id": "cork", "ko": "코르크", "en": "Cork", "color": 0xb08050}, {"id": "brick", "conduct": 0.5}]));
        assert_eq!(materials(&d).iter().find(|m| m["id"] == "brick").unwrap()["conduct"], 0.5);
        assert!(materials(&d).iter().any(|m| m["id"] == "cork"));
        let n = d.types.len();
        let u = unused(&mut d, false);
        assert!(u.contains(&("material".into(), "cork".into())) && !u.iter().any(|x| x.1 == "brick" || x.1 == "w-core"));
        assert_eq!(d.types.len(), n);
        unused(&mut d, true);
        assert_eq!(d.types.len(), 1);
    }
}
