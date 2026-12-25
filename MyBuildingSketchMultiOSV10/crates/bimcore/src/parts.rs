//! Parts: an element taken apart into its layers and along cuts, for building it piece by piece;
//! and assemblies, sets of elements made and delivered as one.
use crate::build::{self, Joins};
use crate::csg;
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use crate::schedule::Table;
use serde_json::Value;
use std::collections::BTreeMap;

pub struct Piece {
    pub name: String,
    pub material: String,
    pub mesh: Mesh,
}

/// The pieces of an element with `parts` = {layers: true, cuts: [{a, b} | {z}], off: [number, …]}.
/// {a, b} cuts upright along a line in plan, {z} level at a height above the element's level.
pub fn of(d: &Doc, e: &Elem, joins: &Joins) -> Vec<Piece> {
    let Some(p) = e.p.get("parts") else { return vec![] };
    let layers = d.ty(&e.ty).map(|t| t.layers.clone()).unwrap_or_default();
    let mut out: Vec<Piece> = vec![];
    if p["layers"] == true && layers.len() > 1 && matches!(e.cat.as_str(), "wall" | "floor" | "roof" | "ceiling") {
        let mut from = 0.0;
        for (i, l) in layers.iter().enumerate() {
            let mesh = build::slice(d, e, joins, from, from + l.t, &l.material);
            from += l.t;
            if mesh.count() > 0 {
                out.push(Piece { name: format!("{}", i + 1), material: l.material.clone(), mesh });
            }
        }
    } else {
        let mesh = build::element(d, e, joins);
        out.push(Piece { name: "1".into(), material: mesh.tris.iter().max_by_key(|t| t.1.len()).map_or(String::new(), |t| t.0.clone()), mesh });
    }
    for c in p["cuts"].as_array().into_iter().flatten() {
        let point = |k: &str| serde_json::from_value::<P2>(c[k].clone()).ok();
        let (n, w) = match (point("a"), point("b"), c["z"].as_f64()) {
            (Some(a), Some(b), _) if a.dist(b) > 1.0 => { let n = (b - a).unit().left(); ([n.x, n.y, 0.], n.dot(a)) }
            (_, _, Some(z)) => ([0., 0., 1.], d.level_z(e.level) + z),
            _ => continue,
        };
        out = out
            .into_iter()
            .flat_map(|p| {
                let (a, b) = (csg::half(&p.mesh, n, w, None), csg::half(&p.mesh, n.map(|v| -v), -w, None));
                if a.count() == 0 || b.count() == 0 {
                    return vec![p];
                }
                let name = |k: &str| format!("{}{k}", p.name);
                vec![Piece { name: name("a"), material: p.material.clone(), mesh: a }, Piece { name: name("b"), material: p.material.clone(), mesh: b }]
            })
            .collect();
    }
    let off: Vec<&str> = p["off"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    out.retain(|p| !off.contains(&p.name.as_str()));
    out
}

/// One solid of all pieces, drawn apart by `gap` along the thickness and away from the middle.
pub fn apart(d: &Doc, e: &Elem, joins: &Joins, gap: f64) -> Mesh {
    let list = of(d, e, joins);
    let mid = |m: &Mesh| m.bounds().map(|(a, b)| [0, 1, 2].map(|k| (a[k] + b[k]) / 2.0));
    let mut all = Mesh::default();
    let whole = list.iter().filter_map(|p| p.mesh.bounds()).reduce(|x, y| ([0, 1, 2].map(|k| x.0[k].min(y.0[k])), [0, 1, 2].map(|k| x.1[k].max(y.1[k]))));
    let Some((lo, hi)) = whole else { return all };
    let c = [0, 1, 2].map(|k| (lo[k] + hi[k]) / 2.0);
    for mut p in list {
        if let (Some(m), true) = (mid(&p.mesh), gap > 0.0) {
            let v = norm(sub(m, c));
            p.mesh.map(|q| [0, 1, 2].map(|k| q[k] + v[k] * gap));
        }
        all.add(p.mesh);
    }
    all
}

/// Cuts elements every `width` along their first line and every `height` upwards.
pub fn divide(d: &mut Doc, ids: &[Id], width: f64, height: f64, layers: bool) -> Result<usize, String> {
    let joins = Joins::new(d);
    let mut n = 0;
    for id in ids {
        let Some(e) = d.elems.get(id).filter(|e| !e.path.is_empty() && e.host.is_none()) else { continue };
        let (a, b) = (e.path[0], *e.path.get(1).unwrap_or(&(e.path[0] + p2(1000., 0.))));
        let Some((lo, hi)) = build::element(d, e, &joins).bounds() else { continue };
        let u = (b - a).unit();
        let mut cuts = vec![];
        if width >= 100.0 {
            let far: Vec<f64> = if e.path.len() == 2 { vec![0.0, a.dist(b)] } else { e.path.iter().map(|p| (*p - a).dot(u)).collect() };
            let (s0, s1) = (far.iter().copied().fold(f64::MAX, f64::min), far.iter().copied().fold(f64::MIN, f64::max));
            for i in 1..((s1 - s0) / width).ceil().min(200.0) as usize {
                let p = a + u * (s0 + width * i as f64);
                let q = p + u.left() * 1000.0;
                cuts.push(serde_json::json!({"a": [p.x, p.y], "b": [q.x, q.y]}));
            }
        }
        if height >= 100.0 {
            let z = d.level_z(e.level);
            for i in 1..((hi[2] - lo[2]) / height).ceil().min(200.0) as usize {
                cuts.push(serde_json::json!({ "z": lo[2] - z + height * i as f64 }));
            }
        }
        d.elems.get_mut(id).unwrap().p.insert("parts".into(), serde_json::json!({ "layers": layers, "cuts": cuts }));
        n += 1;
    }
    if n == 0 { Err("choose walls, floors or other solids".into()) } else { Ok(n) }
}

pub fn table(d: &Doc) -> Table {
    let joins = Joins::new(d);
    let mut rows = vec![];
    for e in d.elems.values().filter(|e| e.p.contains_key("parts")) {
        for p in of(d, e, &joins) {
            let v = p.mesh.volume().abs() / 1e9;
            let kg = v * crate::rules::materials(d).iter().find(|m| m["id"] == p.material.as_str()).and_then(|m| m["density"].as_f64()).unwrap_or(0.0);
            rows.push(vec![format!("{}-{}", e.id, p.name), d.ty(&e.ty).map_or(e.ty.clone(), |t| t.name.clone()), p.material, format!("{v:.3}"), format!("{kg:.0}")]);
        }
    }
    Table { columns: vec!["mark", "type", "material", "volume", "weight"], rows }
}

/// What every assembly is made of.
pub fn assemblies(d: &Doc) -> Table {
    let joins = Joins::new(d);
    let mut by: BTreeMap<(String, String), (usize, f64)> = BTreeMap::new();
    for e in d.elems.values() {
        if let Some(a) = e.p.get("assembly").and_then(Value::as_str) {
            let r = by.entry((a.into(), crate::schedule::type_name(d, e))).or_default();
            *r = (r.0 + 1, r.1 + build::element(d, e, &joins).volume().abs() / 1e9);
        }
    }
    Table { columns: vec!["assembly", "type", "count", "volume"], rows: by.into_iter().map(|((a, t), (n, v))| vec![a, t, n.to_string(), format!("{v:.3}")]).collect() }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn elements_come_apart() {
        let mut d = Doc::default();
        let c = [p2(0., 0.), p2(6000., 0.), p2(6000., 4000.), p2(0., 4000.)];
        let w: Vec<Id> = (0..4).map(|i| d.add(Elem { cat: "wall".into(), ty: "w-ext".into(), level: 1, path: vec![c[i], c[(i + 1) % 4]], p: json!({"height": 3000, "flip": true}).as_object().unwrap().clone(), ..Default::default() })).collect();
        d.add(Elem { cat: "window".into(), ty: "n-fixed".into(), level: 1, host: Some(w[0]), p: json!({"at": 1500}).as_object().unwrap().clone(), ..Default::default() });
        let f = d.add(Elem { cat: "roof".into(), ty: "r-gable".into(), level: 1, path: c.to_vec(), ..Default::default() });
        let j = Joins::new(&d);
        let whole: Vec<f64> = [w[0], f].iter().map(|i| build::element(&d, &d.elems[i], &j).volume()).collect();
        divide(&mut d, &[w[0], f], 2000., 1500., true).unwrap();
        for (i, want) in [w[0], f].iter().zip(whole) {
            let p = of(&d, &d.elems[i], &j);
            let sum: f64 = p.iter().map(|p| p.mesh.volume()).sum();
            assert!((sum / want - 1.).abs() < 1e-6, "{sum} {want}");
            assert!(p.len() >= 9 && p.iter().any(|p| p.material == "insulation"), "{}", p.len());
        }
        assert!(table(&d).rows.len() > 30);
        d.elems.get_mut(&w[1]).unwrap().p.insert("assembly".into(), "A-1".into());
        assert_eq!(assemblies(&d).rows[0][..2], ["A-1".to_string(), "외벽 벽돌 350".to_string()]);
    }
}
