//! What differs between two versions of a building, and watching copies of a linked building.
use crate::geom::*;
use crate::model::*;
use serde::Serialize;
use serde_json::{json, Value};

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Change {
    pub id: Id,
    pub cat: String,
    /// added, removed, moved, changed
    pub kind: &'static str,
    /// (what, before, after)
    pub what: Vec<(String, String, String)>,
}

fn show(v: Option<&Value>) -> String {
    match v {
        None => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(v) => v.to_string().chars().take(60).collect(),
    }
}

/// From `a` to `b`.
pub fn compare(a: &Doc, b: &Doc) -> Vec<Change> {
    let mut out = vec![];
    for (id, e) in &b.elems {
        let Some(o) = a.elems.get(id) else {
            out.push(Change { id: *id, cat: e.cat.clone(), kind: "added", what: vec![] });
            continue;
        };
        if o == e {
            continue;
        }
        let mut what = vec![];
        if o.ty != e.ty {
            what.push(("type".to_string(), o.ty.clone(), e.ty.clone()));
        }
        if o.level != e.level {
            let n = |d: &Doc, l: Id| d.level(l).map_or(String::new(), |l| l.name.clone());
            what.push(("level".into(), n(a, o.level), n(b, e.level)));
        }
        let mut keys: Vec<&String> = o.p.keys().chain(e.p.keys()).collect();
        keys.sort();
        keys.dedup();
        what.extend(keys.into_iter().filter(|k| o.p.get(*k) != e.p.get(*k)).map(|k| (k.clone(), show(o.p.get(k)), show(e.p.get(k)))));
        let moved = o.path != e.path || o.holes != e.holes || o.host != e.host;
        if moved {
            let c = |e: &Elem| e.path.first().map_or(String::new(), |p| format!("{:.0}, {:.0}", p.x, p.y));
            what.push(("place".into(), c(o), c(e)));
        }
        out.push(Change { id: *id, cat: e.cat.clone(), kind: if moved && what.len() == 1 { "moved" } else { "changed" }, what });
    }
    out.extend(a.elems.values().filter(|e| !b.elems.contains_key(&e.id)).map(|e| Change { id: e.id, cat: e.cat.clone(), kind: "removed", what: vec![] }));
    for l in &b.levels {
        match a.level(l.id) {
            None => out.push(Change { id: l.id, cat: "level".into(), kind: "added", what: vec![(l.name.clone(), String::new(), format!("{:.0}", l.z))] }),
            Some(o) if o != l => out.push(Change { id: l.id, cat: "level".into(), kind: "changed", what: vec![(l.name.clone(), format!("{} {:.0}", o.name, o.z), format!("{} {:.0}", l.name, l.z))] }),
            _ => {}
        }
    }
    out.extend(a.levels.iter().filter(|l| b.level(l.id).is_none()).map(|l| Change { id: l.id, cat: "level".into(), kind: "removed", what: vec![(l.name.clone(), format!("{:.0}", l.z), String::new())] }));
    for t in &b.types {
        if a.ty(&t.id).is_some_and(|o| o != t) {
            out.push(Change { id: 0, cat: "type".into(), kind: "changed", what: vec![(t.name.clone(), String::new(), String::new())] });
        }
    }
    out
}

/// An element of a linked building as it stands in this one.
fn placed(d: &Doc, l: &Link, e: &Elem) -> Elem {
    let at = |p: &P2| l.at + p.rotated(l.rot.to_radians());
    let mut o = Elem { id: 0, path: e.path.iter().map(at).collect(), holes: e.holes.iter().map(|h| h.iter().map(at).collect()).collect(), host: None, ..e.clone() };
    let z = l.doc.level_z(e.level) + l.z;
    let near = d.levels.iter().min_by(|a, b| (a.z - z).abs().total_cmp(&(b.z - z).abs()));
    if let Some(n) = near {
        o.level = n.id;
        let off = l.doc.num(e, "offset") + z - n.z;
        if off.abs() > 0.5 || e.p.contains_key("offset") {
            o.p.insert("offset".into(), off.into());
        }
    }
    if l.rot != 0.0 && category(&e.cat).is_some_and(|c| c.3 == "point") {
        o.p.insert("rot".into(), (l.doc.num(e, "rot") + l.rot).into());
    }
    o.p.remove("group");
    o
}

/// Copies levels, grids and elements of some categories out of a link; the copies remember where they came from.
pub fn copy_watched(d: &mut Doc, link: Id, cats: &[&str]) -> Result<usize, String> {
    let l = d.links.iter().find(|l| l.id == link).cloned().ok_or("no such link")?;
    let mut n = 0;
    let mut marks: Vec<Value> = d.info.get("watched").and_then(Value::as_array).cloned().unwrap_or_default();
    let known = |marks: &[Value], kind: &str, id: Id| marks.iter().any(|m| m["link"] == link && m["kind"] == kind && m["from"] == id);
    if cats.contains(&"level") {
        for s in &l.doc.levels {
            if known(&marks, "level", s.id) {
                continue;
            }
            // A level at the same height is taken as it is.
            let own = match d.levels.iter().find(|o| (o.z - s.z - l.z).abs() < 1.0) {
                Some(o) => o.id,
                None => {
                    let id = d.fresh();
                    let name = if d.levels.iter().any(|o| o.name == s.name) { format!("{} ({})", s.name, l.name) } else { s.name.clone() };
                    d.levels.push(Level { id, name, z: s.z + l.z });
                    n += 1;
                    id
                }
            };
            marks.push(json!({"link": link, "kind": "level", "from": s.id, "own": own}));
        }
        d.sort_levels();
    }
    if cats.contains(&"grid") {
        for g in l.doc.grids.iter().filter(|g| !known(&marks, "grid", g.id)).collect::<Vec<_>>() {
            let id = d.fresh();
            let at = |p: P2| l.at + p.rotated(l.rot.to_radians());
            d.grids.push(Grid { id, name: g.name.clone(), a: at(g.a), b: at(g.b) });
            marks.push(json!({"link": link, "kind": "grid", "from": g.id, "own": id}));
            n += 1;
        }
    }
    d.info.insert("watched".into(), marks.into());
    let mut new: Vec<(Id, Id)> = vec![];
    for e in l.doc.elems.values().filter(|e| cats.contains(&e.cat.as_str())) {
        if d.elems.values().any(|o| o.p.get("watch") == Some(&json!([link, e.id]))) {
            continue;
        }
        if let Some(t) = l.doc.ty(&e.ty).filter(|t| d.ty(&t.id).is_none()) {
            d.types.push(t.clone());
        }
        let mut o = placed(d, &l, e);
        o.p.insert("watch".into(), json!([link, e.id]));
        o.host = e.host.and_then(|h| new.iter().find(|n| n.0 == h)).map(|n| n.1);
        if e.host.is_some() && o.host.is_none() {
            continue;
        }
        new.push((e.id, d.add(o)));
        n += 1;
    }
    Ok(n)
}

/// Where a copy no longer agrees with what it was copied from. `follow`: takes over the new state.
pub fn watched(d: &mut Doc, follow: bool) -> Vec<Change> {
    let mut out = vec![];
    let mut gone = vec![];
    for id in d.elems.keys().copied().collect::<Vec<_>>() {
        let e = &d.elems[&id];
        let Some((link, from)) = e.p.get("watch").and_then(|w| Some((w[0].as_u64()? as Id, w[1].as_u64()? as Id))) else { continue };
        let Some(l) = d.links.iter().find(|l| l.id == link).cloned() else { continue };
        let Some(src) = l.doc.elems.get(&from) else {
            out.push(Change { id, cat: e.cat.clone(), kind: "removed", what: vec![] });
            gone.push(id);
            continue;
        };
        let mut want = placed(d, &l, src);
        want.p.insert("watch".into(), json!([link, from]));
        (want.id, want.host) = (id, e.host);
        let far = want.path.len() != e.path.len() || want.path.iter().zip(&e.path).any(|(a, b)| a.dist(*b) > 0.5);
        let what: Vec<(String, String, String)> = want.p.iter().filter(|(k, v)| e.p.get(*k) != Some(v)).map(|(k, v)| (k.clone(), show(e.p.get(k)), show(Some(v)))).collect();
        if far || !what.is_empty() || want.ty != e.ty {
            out.push(Change { id, cat: e.cat.clone(), kind: if far { "moved" } else { "changed" }, what });
            if follow {
                let mut p = e.p.clone();
                p.extend(want.p.clone());
                want.p = p;
                d.elems.insert(id, want);
            }
        }
    }
    let marks = d.info.get("watched").and_then(Value::as_array).cloned().unwrap_or_default();
    for m in marks.iter().filter(|m| m["kind"] == "level" || m["kind"] == "grid") {
        let Some(l) = d.links.iter().find(|l| m["link"] == l.id).cloned() else { continue };
        let own = m["own"].as_u64().unwrap_or(0) as Id;
        if m["kind"] == "level" {
            if let (Some(s), Some(o)) = (l.doc.levels.iter().find(|s| m["from"] == s.id), d.levels.iter_mut().find(|o| o.id == own)) {
                if (s.z + l.z - o.z).abs() > 0.5 {
                    out.push(Change { id: own, cat: "level".into(), kind: "moved", what: vec![(o.name.clone(), format!("{:.0}", o.z), format!("{:.0}", s.z + l.z))] });
                    if follow {
                        o.z = s.z + l.z;
                    }
                }
            }
        } else if let (Some(s), Some(o)) = (l.doc.grids.iter().find(|s| m["from"] == s.id), d.grids.iter_mut().find(|o| o.id == own)) {
            let at = |p: P2| l.at + p.rotated(l.rot.to_radians());
            if at(s.a).dist(o.a) > 0.5 || at(s.b).dist(o.b) > 0.5 {
                out.push(Change { id: own, cat: "grid".into(), kind: "moved", what: vec![(o.name.clone(), String::new(), String::new())] });
                if follow {
                    (o.a, o.b) = (at(s.a), at(s.b));
                }
            }
        }
    }
    if follow {
        d.remove(&gone);
        d.sort_levels();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wall(d: &mut Doc, y: f64) -> Id {
        d.add(Elem { cat: "wall".into(), ty: "w-core".into(), level: 1, path: vec![p2(0., y), p2(5000., y)], ..Default::default() })
    }

    #[test]
    fn versions_are_compared() {
        let mut a = Doc::default();
        let w = [0., 1000., 2000., 3000.].map(|y| wall(&mut a, y));
        let mut b = a.clone();
        b.remove(&[w[0]]);
        b.elems.get_mut(&w[1]).unwrap().path[1] = p2(6000., 1000.);
        b.elems.get_mut(&w[2]).unwrap().p.insert("height".into(), 2500.into());
        let n = wall(&mut b, 9000.);
        b.levels[1].z = 3600.;
        let c = compare(&a, &b);
        let kind = |id: Id| c.iter().find(|c| c.id == id && c.cat == "wall").map(|c| c.kind);
        assert_eq!([w[0], w[1], w[2], w[3], n].map(kind), [Some("removed"), Some("moved"), Some("changed"), None, Some("added")]);
        assert!(c.iter().any(|c| c.cat == "level" && c.kind == "changed") && c.len() == 5);
    }

    #[test]
    fn copies_of_a_link_are_watched() {
        let mut other = Doc::default();
        let w = wall(&mut other, 0.);
        other.add(Elem { cat: "door".into(), ty: "d-single".into(), level: 1, host: Some(w), p: json!({"at": 2000}).as_object().unwrap().clone(), ..Default::default() });
        other.levels.push(Level { id: 900, name: "3F".into(), z: 7000. });
        other.grids.push(Grid { id: 901, name: "A".into(), a: p2(0., 0.), b: p2(0., 9000.) });
        let mut d = Doc::default();
        d.links.push(Link { id: 77, name: "structure".into(), doc: std::sync::Arc::new(other.clone()), at: p2(10000., 0.), z: 0., rot: 90. });
        assert_eq!(copy_watched(&mut d, 77, &["wall", "door", "level", "grid"]), Ok(4));
        assert_eq!(copy_watched(&mut d, 77, &["wall", "door", "level", "grid"]), Ok(0));
        let own = d.elems.values().find(|e| e.cat == "wall").unwrap().clone();
        assert!(own.path[1].dist(p2(10000., 5000.)) < 1e-6);
        assert!(watched(&mut d, false).is_empty());
        other.elems.get_mut(&w).unwrap().path[1] = p2(7000., 0.);
        other.levels.iter_mut().find(|l| l.id == 900).unwrap().z = 7500.;
        d.links[0].doc = std::sync::Arc::new(other);
        assert_eq!(watched(&mut d, false).len(), 2);
        assert_eq!(watched(&mut d, true).len(), 2);
        assert!(watched(&mut d, false).is_empty());
        assert!(d.elems[&own.id].path[1].dist(p2(10000., 7000.)) < 1e-6);
    }
}
