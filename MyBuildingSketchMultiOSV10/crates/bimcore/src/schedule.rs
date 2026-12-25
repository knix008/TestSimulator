//! Schedules: tables counted from the model, so they are always right.
use crate::build::{self, Joins};
use crate::geom::*;
use crate::model::*;
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Serialize)]
pub struct Table {
    /// Column ids; the page has their names.
    pub columns: Vec<&'static str>,
    pub rows: Vec<Vec<String>>,
}

fn n0(v: f64) -> String {
    format!("{v:.0}")
}
fn n2(v: f64) -> String {
    format!("{v:.2}")
}

/// Any table by its name: a category, materials, circuits, bars by their size, or fittings.
pub fn of(d: &Doc, cat: &str) -> Table {
    match cat {
        "materials" => materials(d),
        "space" => crate::spaces::table(d),
        "part" => crate::parts::table(d),
        "assembly" => crate::parts::assemblies(d),
        "keynote" => crate::notes::keynotes(d),
        "arearatio" => {
            let r = crate::spaces::ratios(d);
            let mut rows: Vec<Vec<String>> = r.levels.iter().map(|(l, u, a)| vec![l.clone(), u.clone(), n2(*a)]).collect();
            rows.extend([("site", r.site), ("footprint", r.footprint), ("gross", r.gross), ("counted", r.counted), ("coverage", r.coverage), ("ratio", r.floor_ratio)].map(|(k, v)| vec![String::new(), k.into(), n2(v)]));
            Table { columns: vec!["level", "use", "area"], rows }
        }
        "circuit" => crate::mep::board(d),
        "bending" => crate::bending::schedule(d),
        "fabric" => crate::bending::fabrics(d),
        "sheetlist" | "viewlist" => crate::views::listed(d, cat == "sheetlist"),
        "parking" => {
            let mut by: BTreeMap<Vec<String>, [usize; 2]> = BTreeMap::new();
            for e in d.elems.values().filter(|e| e.cat == "parking") {
                let s = crate::parking::stalls(d, e);
                let k = by.entry(vec![type_name(d, e), d.level(e.level).map_or(String::new(), |l| l.name.clone())]).or_default();
                *k = [k[0] + s.len(), k[1] + s.iter().filter(|s| s.1).count()];
            }
            Table { columns: vec!["type", "level", "count", "accessible"], rows: by.into_iter().map(|(k, n)| [k, n.map(|n| n.to_string()).to_vec()].concat()).collect() }
        }
        "rebar" => {
            let mut by: BTreeMap<(String, u32), [f64; 2]> = BTreeMap::new();
            for e in d.elems.values().filter(|e| e.cat == "rebar") {
                let host = e.host.and_then(|h| d.elems.get(&h)).map_or("", |h| h.cat.as_str());
                for (a, b, dia) in build::bars(d, e) {
                    let l = (0..3).map(|k| (a[k] - b[k]).powi(2)).sum::<f64>().sqrt() / 1000.0;
                    let s = by.entry((host.into(), dia as u32)).or_default();
                    *s = [s[0] + 1.0, s[1] + l];
                }
            }
            // 7850 kg/m³
            let rows = by.into_iter().map(|((h, dia), [n, l])| vec![h, format!("D{dia}"), n0(n), n2(l), n0(l * std::f64::consts::PI * (dia as f64 / 2000.0).powi(2) * 7850.0)]).collect();
            Table { columns: vec!["host", "bar", "count", "length", "weight"], rows }
        }
        "fitting" => {
            let mut by: BTreeMap<Vec<String>, usize> = BTreeMap::new();
            for e in d.elems.values().filter(|e| matches!(e.cat.as_str(), "duct" | "pipe" | "tray" | "conduit")) {
                let size = if matches!(e.cat.as_str(), "pipe" | "conduit") { format!("DN{:.0}", d.num(e, "width")) } else { format!("{:.0}×{:.0}", d.num(e, "width"), d.num(e, "depth")) };
                for (_, kind) in build::fittings(d, e) {
                    *by.entry(vec![d.ty(&e.ty).map_or(e.ty.clone(), |t| t.name.clone()), kind.into(), size.clone()]).or_default() += 1;
                }
            }
            Table { columns: vec!["type", "fitting", "size", "count"], rows: by.into_iter().map(|(k, n)| [k, vec![n.to_string()]].concat()).collect() }
        }
        _ => table(d, cat),
    }
}

pub fn type_name(d: &Doc, e: &Elem) -> String {
    d.ty(&e.ty).map(|t| t.name.clone()).or_else(|| crate::assets::find(&e.ty).map(|a| a.ko.to_string())).or_else(|| d.components.iter().find(|c| c.id == e.ty).map(|c| c.name.clone())).unwrap_or_else(|| e.ty.clone())
}

/// The elements of a category, equal ones counted together (rooms one by one).
pub fn table(d: &Doc, cat: &str) -> Table {
    let level = |e: &Elem| {
        let id = e.host.and_then(|h| d.elems.get(&h)).map_or(e.level, |h| h.level);
        d.level(id).map_or(String::new(), |l| l.name.clone())
    };
    let name = |e: &Elem| type_name(d, e);
    let items = d.elems.values().filter(|e| e.cat == cat);
    if cat == "room" {
        let mut rows: Vec<Vec<String>> = items
            .map(|e| {
                let a = crate::rooms::net_area(d, e.level, &e.path) / 1e6;
                vec![d.text(e, "number").into(), d.text(e, "name").into(), level(e), n2(a), n2(perimeter(&e.path) / 1000.0), n2(a * d.num(e, "height") / 1000.0)]
            })
            .collect();
        rows.sort();
        return Table { columns: vec!["number", "name", "level", "area", "perimeter", "volume"], rows };
    }
    let kind = match category(cat).map_or("", |c| c.3) { "roof" => "hosted", k => k };
    let columns = match kind {
        "hosted" => vec!["type", "level", "width", "height", "count"],
        "line" => vec!["type", "level", "count", "length", "volume"],
        "area" => vec!["type", "level", "count", "area", "volume"],
        _ => vec!["type", "level", "count", "volume"],
    };
    let joins = Joins::new(d);
    let mut sums: BTreeMap<Vec<String>, [f64; 3]> = BTreeMap::new();
    for e in items {
        let mut k = vec![name(e), level(e)];
        let size = match kind {
            "hosted" => {
                k.extend([n0(d.num(e, "width")), n0(d.num(e, "height"))]);
                0.0
            }
            "line" => (e.path.windows(2).map(|s| s[0].dist(s[1])).sum::<f64>() + d.track(e).len() - d.track(e).a.dist(d.track(e).b)) / 1000.0,
            "area" => (area(&e.path) - build::holes(d, e).iter().map(|h| area(h)).sum::<f64>()) / 1e6,
            _ => 0.0,
        };
        let v = if kind == "hosted" { 0.0 } else { build::element(d, e, &joins).volume() / 1e9 };
        let s = sums.entry(k).or_default();
        *s = [s[0] + 1.0, s[1] + size, s[2] + v];
    }
    let rows = sums
        .into_iter()
        .map(|(mut k, [n, size, v])| {
            k.push(n0(n));
            match kind {
                "hosted" => {}
                "line" | "area" => k.extend([n2(size), n2(v)]),
                _ => k.push(n2(v)),
            }
            k
        })
        .collect();
    Table { columns, rows }
}

/// Every material with its volume (m³), and its area (m²) where it lies in layers.
pub fn materials(d: &Doc) -> Table {
    let joins = Joins::new(d);
    let mut sums: BTreeMap<String, [f64; 2]> = BTreeMap::new();
    for e in d.elems.values() {
        let layers = d.ty(&e.ty).map(|t| &t.layers).filter(|l| !l.is_empty());
        let v = if matches!(e.cat.as_str(), "room" | "mass" | "opening" | "asset" | "load" | "lot" | "area" | "shaft" | "image" | "decal" | "parking" | "wire" | "mline") { continue } else { build::element(d, e, &joins).volume() / 1e9 };
        match layers {
            Some(layers) => {
                let t: f64 = layers.iter().map(|l| l.t).sum();
                for l in layers {
                    let s = sums.entry(l.material.clone()).or_default();
                    s[0] += v * l.t / t;
                    s[1] += v / t * 1000.0;
                }
            }
            None => {
                for (m, tris) in build::element(d, e, &joins).tris {
                    let mut one = crate::mesh::Mesh::default();
                    one.tris.insert(m.clone(), tris);
                    sums.entry(m).or_default()[0] += one.volume().abs() / 1e9;
                }
            }
        }
    }
    Table { columns: vec!["material", "volume", "area"], rows: sums.into_iter().map(|(m, s)| vec![m, n2(s[0]), n2(s[1])]).collect() }
}
