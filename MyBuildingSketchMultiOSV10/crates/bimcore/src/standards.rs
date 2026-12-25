//! What an office keeps: key schedules, whose rows give their values to many elements, and standards
//! that go from one project to another.
use crate::model::*;
use serde_json::{Map, Value};

/// Gives elements the values of the row they name. `info.keyed` = {category: {key: {param: value}}};
/// an element names its row in `style`.
pub fn settle(d: &mut Doc) {
    let Some(all) = d.info.get("keyed").and_then(Value::as_object).cloned() else { return };
    for e in d.elems.values_mut() {
        let Some(row) = all.get(&e.cat).and_then(|c| c.get(e.p.get("style")?.as_str()?)).and_then(Value::as_object) else { continue };
        for (k, v) in row {
            if k != "style" && e.p.get(k) != Some(v) {
                if v.is_null() || v == "" { e.p.remove(k); } else { e.p.insert(k.clone(), v.clone()); }
            }
        }
    }
}

/// What can be taken over.
pub const PARTS: &[&str] = &["types", "materials", "templates", "keynotes", "keyed", "params", "globals", "components", "tables"];

/// Takes standards out of another project. What is there under the same name is replaced only if `over`.
/// Returns how many of each came.
pub fn transfer(d: &mut Doc, from: &Doc, what: &[&str], over: bool) -> Vec<(String, usize)> {
    let mut out = vec![];
    let list = |v: Option<&Value>| v.and_then(Value::as_array).cloned().unwrap_or_default();
    for part in PARTS.iter().filter(|p| what.contains(p)) {
        let mut n = 0;
        match *part {
            "types" => {
                for t in &from.types {
                    match d.types.iter_mut().find(|o| o.id == t.id) {
                        Some(o) if over && serde_json::to_value(&*o).ok() != serde_json::to_value(t).ok() => { *o = t.clone(); n += 1; }
                        Some(_) => {}
                        None => { d.types.push(t.clone()); n += 1; }
                    }
                }
            }
            "components" => {
                for c in &from.components {
                    match d.components.iter_mut().find(|o| o.id == c.id) {
                        Some(o) if over => { *o = c.clone(); n += 1; }
                        Some(_) => {}
                        None => { d.components.push(c.clone()); n += 1; }
                    }
                }
            }
            "templates" | "tables" => {
                let kind = if *part == "templates" { "template" } else { "table" };
                for v in from.views.iter().filter(|v| v["kind"] == kind) {
                    match d.views.iter_mut().find(|o| o["kind"] == kind && o["name"] == v["name"]) {
                        Some(o) if over => { let id = o["id"].clone(); *o = v.clone(); o["id"] = id; n += 1; }
                        Some(_) => {}
                        None => {
                            let mut v = v.clone();
                            if d.views.iter().any(|o| o["id"] == v["id"]) {
                                v["id"] = format!("{}-{}", v["id"].as_str().unwrap_or("v"), d.views.len()).into();
                            }
                            d.views.push(v);
                            n += 1;
                        }
                    }
                }
            }
            // Maps: by their keys.
            "keyed" => {
                let theirs = from.info.get(*part).and_then(Value::as_object).cloned().unwrap_or_default();
                let mut mine: Map<String, Value> = d.info.get(*part).and_then(Value::as_object).cloned().unwrap_or_default();
                for (k, v) in theirs {
                    // Rows of a key schedule come one by one.
                    if let (Some(a), Some(b), true) = (mine.get_mut(&k).and_then(Value::as_object_mut), v.as_object(), *part == "keyed") {
                        for (r, v) in b {
                            if over || !a.contains_key(r) { a.insert(r.clone(), v.clone()); n += 1; }
                        }
                    } else if over || !mine.contains_key(&k) {
                        mine.insert(k, v);
                        n += 1;
                    }
                }
                if n > 0 { d.info.insert(part.to_string(), mine.into()); }
            }
            // Lists: by the name of their rows.
            _ => {
                let name = |v: &Value| if v.is_array() { v[0].clone() } else if v.get("key").is_some() { v["key"].clone() } else { v["id"].clone() };
                let mut mine = list(d.info.get(*part));
                for v in list(from.info.get(*part)) {
                    match mine.iter_mut().find(|o| name(o) == name(&v)) {
                        Some(o) if over => { *o = v; n += 1; }
                        Some(_) => {}
                        None => { mine.push(v); n += 1; }
                    }
                }
                if n > 0 { d.info.insert(part.to_string(), mine.into()); }
            }
        }
        out.push((part.to_string(), n));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::*;
    use serde_json::json;

    #[test]
    fn rows_of_a_key_schedule_fill_their_rooms() {
        let mut s = crate::edit::Session::open(Doc::default());
        let id = s.change(|d| {
            d.info.insert("keyed".into(), json!({"room": {"사무실": {"floorFinish": "카펫", "load": 3}}}));
            Ok(d.add(Elem { cat: "room".into(), level: 1, path: rect(p2(0., 0.), 5000., 4000., 0.), p: json!({"style": "사무실"}).as_object().cloned().unwrap(), ..Default::default() }))
        }).unwrap();
        assert_eq!(s.doc.elems[&id].p["floorFinish"], "카펫");
        // The row changes, the room follows.
        s.change(|d| { d.info["keyed"]["room"]["사무실"]["floorFinish"] = json!("타일"); Ok(()) }).unwrap();
        assert_eq!((&s.doc.elems[&id].p["floorFinish"], &s.doc.elems[&id].p["load"]), (&json!("타일"), &json!(3)));
    }

    #[test]
    fn standards_come_from_another_project() {
        let (mut a, mut b) = (Doc::default(), Doc::default());
        let mut t = b.ty("w-part").unwrap().clone();
        (t.id, t.name) = ("w-office".into(), "사무실 벽".into());
        b.types.push(t);
        b.types.iter_mut().find(|t| t.id == "w-ext").unwrap().name = "새 외벽".into();
        b.info.insert("keynotes".into(), json!([["A1", "벽돌"], ["A2", "석재"]]));
        a.info.insert("keynotes".into(), json!([["A1", "점토 벽돌"]]));
        b.views.push(json!({"id": "v1", "kind": "template", "name": "구조", "look": {}}));
        let was = a.types.len();
        let n = transfer(&mut a, &b, &["types", "keynotes", "templates"], false);
        assert_eq!(n, [("types".to_string(), 1), ("templates".into(), 1), ("keynotes".into(), 1)]);
        assert!(a.types.len() == was + 1 && a.ty("w-ext").unwrap().name != "새 외벽" && a.info["keynotes"][0][1] == "점토 벽돌");
        transfer(&mut a, &b, &["types", "keynotes"], true);
        assert!(a.ty("w-ext").unwrap().name == "새 외벽" && a.info["keynotes"][0][1] == "벽돌");
    }
}
