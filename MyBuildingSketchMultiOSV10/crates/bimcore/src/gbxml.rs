//! The building for energy programs (Green Building XML 6.01): rooms with their volumes, and the
//! surfaces around them with windows and doors.
use crate::build;
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use std::collections::BTreeSet;
use std::fmt::Write;

fn esc(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn ring(pts: &[V3]) -> String {
    let p: String = pts.iter().map(|p| format!("<CartesianPoint><Coordinate>{:.4}</Coordinate><Coordinate>{:.4}</Coordinate><Coordinate>{:.4}</Coordinate></CartesianPoint>", p[0] / 1000.0, p[1] / 1000.0, p[2] / 1000.0)).collect();
    format!("<PlanarGeometry><PolyLoop>{p}</PolyLoop></PlanarGeometry>")
}

/// What a face is called, from what lies on its other side.
struct Face {
    kind: &'static str,
    ty: String,
    spaces: Vec<Id>,
    pts: Vec<V3>,
    open: Vec<(&'static str, Id, Vec<V3>)>,
}

pub fn write(d: &Doc) -> Result<String, String> {
    let rooms: Vec<(&Elem, Vec<P2>, f64, f64)> = d.elems.values().filter(|e| e.cat == "room" && e.path.len() > 2).map(|e| (e, ccw(&clean(&e.path)), d.base(e), d.base(e) + d.num(e, "height").max(500.0))).collect();
    if rooms.is_empty() {
        return Err("there are no rooms".into());
    }
    let find = |but: Id, p: P2, z: f64| rooms.iter().find(|r| r.0.id != but && z > r.2 - 1.0 && z < r.3 + 1.0 && contains(&r.1, p)).map(|r| r.0.id);
    let walls: Vec<&Elem> = d.elems.values().filter(|e| matches!(e.cat.as_str(), "wall" | "curtain") && e.path.len() > 1).collect();
    let mut faces: Vec<Face> = vec![];
    let mut used: BTreeSet<String> = BTreeSet::new();
    let ground = d.levels.iter().map(|l| l.z).filter(|z| z.abs() < 1000.0).fold(f64::MAX, f64::min).min(0.0);
    for (e, path, z0, z1) in &rooms {
        for i in 0..path.len() {
            let (a, b) = (path[i], path[(i + 1) % path.len()]);
            if a.dist(b) < 20.0 {
                continue;
            }
            let u = (b - a).unit();
            let out = u.left() * -1.0;
            let mid = a.lerp(b, 0.5);
            let zm = (z0 + z1) / 2.0;
            let w = walls.iter().filter(|w| d.base(w) < zm && d.base(w) + d.num(w, "height") > *z0 + 300.0).map(|w| (d.track(w).nearest(mid).0.dist(mid), *w)).min_by(|x, y| x.0.total_cmp(&y.0)).filter(|w| w.0 < 400.0).map(|w| w.1);
            let thick = w.map_or(0.0, |w| d.thickness(w));
            let next = find(e.id, mid + out * (thick / 2.0 + 200.0), zm);
            // A face between two rooms is told once, by the first of them.
            if next.is_some_and(|n| n < e.id && rooms.iter().find(|r| r.0.id == n).is_some_and(|r| (0..r.1.len()).any(|k| project(r.1[k], r.1[(k + 1) % r.1.len()], mid).0.dist(mid) < thick + 60.0))) {
                continue;
            }
            let mut open = vec![];
            if let Some(w) = w {
                used.insert(w.ty.clone());
                let t = d.track(w);
                if w.cat == "curtain" {
                    let q = |p: P2, z: f64| at(p, z);
                    open.push(("FixedWindow", w.id, vec![q(a + u * 30.0, z0 + 30.0), q(b - u * 30.0, z0 + 30.0), q(b - u * 30.0, z1 - 30.0), q(a + u * 30.0, z1 - 30.0)]));
                }
                for o in d.hosted(w.id).filter(|o| matches!(o.cat.as_str(), "door" | "window" | "opening")) {
                    let h = build::hole(d, o);
                    // Its place on this side of the room, cut to it.
                    let along = |s: f64| (t.at(s.clamp(0.0, t.len())).0 - a).dot(u).clamp(10.0, a.dist(b) - 10.0);
                    let (x0, x1) = (along(h[0]).min(along(h[1])), along(h[0]).max(along(h[1])));
                    let (y0, y1) = ((d.base(w) + h[2]).max(z0 + 5.0), (d.base(w) + h[3]).min(z1 - 5.0));
                    if x1 - x0 > 100.0 && y1 - y0 > 100.0 {
                        let kind = match o.cat.as_str() { "window" => if d.num(o, "sashes") > 1.0 { "OperableWindow" } else { "FixedWindow" }, "door" if build::operation(d, o) == "slide" => "SlidingDoor", "door" => "NonSlidingDoor", _ => "Air" };
                        open.push((kind, o.id, vec![at(a + u * x0, y0), at(a + u * x1, y0), at(a + u * x1, y1), at(a + u * x0, y1)]));
                    }
                }
            }
            let kind = if w.is_none() { "Air" } else if next.is_some() { "InteriorWall" } else if *z1 < ground + 300.0 { "UndergroundWall" } else { "ExteriorWall" };
            if kind == "Air" && next.is_none() {
                continue;
            }
            faces.push(Face { kind, ty: w.map_or(String::new(), |w| w.ty.clone()), spaces: std::iter::once(e.id).chain(next).collect(), pts: vec![at(a, *z0), at(b, *z0), at(b, *z1), at(a, *z1)], open });
        }
        let c = centroid(path);
        let c = if contains(path, c) { c } else { path[0].lerp(path[2], 0.5) };
        let slab = |z: f64, cats: &[&str]| d.elems.values().filter(|s| cats.contains(&s.cat.as_str()) && s.path.len() > 2 && contains(&s.path, c)).min_by(|x, y| (d.base(x) - z).abs().total_cmp(&(d.base(y) - z).abs())).map_or(String::new(), |s| s.ty.clone());
        let below = rooms.iter().filter(|r| r.3 < z0 + 1000.0 && contains(&r.1, c)).max_by(|x, y| x.2.total_cmp(&y.2)).map(|r| r.0.id);
        let above = rooms.iter().any(|r| r.2 > z1 - 1000.0 && contains(&r.1, c));
        let ty = slab(*z0, &["floor", "mat"]);
        used.insert(ty.clone());
        // Floors face down: their outline runs the other way.
        faces.push(Face { kind: if below.is_some() { "InteriorFloor" } else if *z0 < ground + 1000.0 { "SlabOnGrade" } else { "RaisedFloor" }, ty, spaces: std::iter::once(e.id).chain(below).collect(), pts: path.iter().rev().map(|p| at(*p, *z0)).collect(), open: vec![] });
        if !above {
            let ty = slab(*z1, &["roof", "floor"]);
            used.insert(ty.clone());
            let lights = d.elems.values().filter(|s| s.cat == "skylight").filter_map(|s| Some((s.id, crate::roofs::cut(d, s)?))).filter(|s| s.1.iter().all(|p| contains(path, *p))).map(|(i, r)| ("FixedSkylight", i, r.iter().map(|p| at(*p, *z1)).collect())).collect();
            faces.push(Face { kind: "Roof", ty, spaces: vec![e.id], pts: path.iter().map(|p| at(*p, *z1)).collect(), open: lights });
        }
    }
    let site = crate::weather::site(d);
    let all: f64 = rooms.iter().map(|r| area(&r.1) / 1e6).sum();
    let mut s = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gbXML xmlns=\"http://www.gbxml.org/schema\" version=\"6.01\" temperatureUnit=\"C\" lengthUnit=\"Meters\" areaUnit=\"SquareMeters\" volumeUnit=\"CubicMeters\" useSIUnitsForResults=\"true\">\n");
    let north = d.info.get("north").and_then(|v| v.as_f64()).unwrap_or(0.0).rem_euclid(360.0);
    let _ = write!(s, "<Campus id=\"campus\"><Location><Name>{}</Name><Latitude>{:.4}</Latitude><Longitude>{:.4}</Longitude><CADModelAzimuth>{north:.2}</CADModelAzimuth></Location>\n<Building id=\"building\" buildingType=\"Unknown\"><Name>{}</Name><Area>{all:.3}</Area>\n", esc(d.info.get("address").and_then(|v| v.as_str()).unwrap_or("")), site.lat, site.lon, esc(&d.name));
    for l in &d.levels {
        let _ = writeln!(s, "<BuildingStorey id=\"level-{}\"><Name>{}</Name><Level>{:.3}</Level></BuildingStorey>", l.id, esc(&l.name), l.z / 1000.0);
    }
    for (e, path, z0, z1) in &rooms {
        let a = crate::rooms::net_area(d, e.level, &e.path) / 1e6;
        let _ = write!(s, "<Space id=\"space-{}\" buildingStoreyIdRef=\"level-{}\"><Name>{} {}</Name><Area>{a:.3}</Area><Volume>{:.3}</Volume>", e.id, e.level, esc(d.text(e, "number")), esc(d.text(e, "name")), a * (z1 - z0) / 1000.0);
        // The closed shell of the room.
        s += "<ShellGeometry unit=\"Meters\"><ClosedShell>";
        let loop_ = |p: Vec<V3>| ring(&p).replace("<PlanarGeometry>", "").replace("</PlanarGeometry>", "");
        s += &loop_(path.iter().rev().map(|p| at(*p, *z0)).collect());
        s += &loop_(path.iter().map(|p| at(*p, *z1)).collect());
        for i in 0..path.len() {
            let (p, q) = (path[i], path[(i + 1) % path.len()]);
            s += &loop_(vec![at(p, *z0), at(q, *z0), at(q, *z1), at(p, *z1)]);
        }
        s += "</ClosedShell></ShellGeometry></Space>\n";
    }
    s += "</Building>\n";
    for (i, f) in faces.iter().enumerate() {
        let con = if f.ty.is_empty() || f.kind == "Air" { String::new() } else { format!(" constructionIdRef=\"con-{}\"", key(&f.ty)) };
        let _ = write!(s, "<Surface id=\"surface-{i}\" surfaceType=\"{}\"{con}>", f.kind);
        for a in &f.spaces {
            let _ = write!(s, "<AdjacentSpaceId spaceIdRef=\"space-{a}\"/>");
        }
        s += &ring(&f.pts);
        for (k, id, p) in &f.open {
            let _ = write!(s, "<Opening id=\"opening-{i}-{id}\" openingType=\"{k}\">{}</Opening>", ring(p));
        }
        s += "</Surface>\n";
    }
    s += "</Campus>\n";
    // What walls, floors and roofs are made of.
    let mut mats: BTreeSet<(String, i64)> = BTreeSet::new();
    for t in d.types.iter().filter(|t| used.contains(&t.id) && t.cat != "curtain") {
        let _ = write!(s, "<Construction id=\"con-{0}\"><U-value unit=\"WPerSquareMeterK\">{1:.3}</U-value><LayerId layerIdRef=\"layer-{0}\"/><Name>{2}</Name></Construction>\n<Layer id=\"layer-{0}\">", key(&t.id), crate::energy::u_of(d, t), esc(&t.name));
        for l in &t.layers {
            mats.insert((l.material.clone(), (l.t * 10.0) as i64));
            let _ = write!(s, "<MaterialId materialIdRef=\"mat-{}-{}\"/>", key(&l.material), (l.t * 10.0) as i64);
        }
        s += "</Layer>\n";
    }
    for t in d.types.iter().filter(|t| used.contains(&t.id) && t.cat == "curtain") {
        let _ = writeln!(s, "<Construction id=\"con-{}\"><Name>{}</Name></Construction>", key(&t.id), esc(&t.name));
    }
    for (m, t) in mats {
        let own = |k: &str, v: f64| crate::rules::of_material(d, &m, k).unwrap_or(v);
        let c = own("conduct", crate::energy::conduct(&m)).max(0.001);
        let thick = t as f64 / 1e4;
        let _ = writeln!(s, "<Material id=\"mat-{}-{t}\"><Name>{}</Name><R-value unit=\"SquareMeterKPerW\">{:.4}</R-value><Thickness unit=\"Meters\">{thick:.4}</Thickness><Conductivity unit=\"WPerMeterK\">{c:.4}</Conductivity><Density unit=\"KgPerCubicM\">{:.1}</Density></Material>", key(&m), esc(&m), thick / c, own("density", crate::rules::density(&m)));
    }
    Ok(s + "</gbXML>\n")
}

/// Ids in XML hold letters, digits, dots and dashes only.
fn key(t: &str) -> String {
    t.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '.' { c } else { '_' }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn rooms_and_their_faces_go_out() {
        let mut d = Doc::default();
        assert!(write(&d).is_err());
        let c = [(0., 0.), (8000., 0.), (8000., 5000.), (0., 5000.)].map(|p| p2(p.0, p.1));
        let mut put = |cat: &str, ty: &str, path: Vec<P2>, host: Option<Id>, p: serde_json::Value| d.add(Elem { cat: cat.into(), ty: ty.into(), level: 1, path, host, p: p.as_object().cloned().unwrap(), ..Default::default() });
        let w: Vec<Id> = (0..4).map(|i| put("wall", "w-ext", vec![c[i], c[(i + 1) % 4]], None, json!({"flip": true}))).collect();
        put("wall", "w-part", vec![p2(4000., 0.), p2(4000., 5000.)], None, json!({}));
        put("floor", "f-conc", c.to_vec(), None, json!({}));
        put("window", "n-double", vec![], Some(w[0]), json!({"at": 2000}));
        for (n, a, b) in [("거실", 0., 4000.), ("침실", 4000., 8000.)] {
            put("room", "", vec![p2(a, 0.), p2(b, 0.), p2(b, 5000.), p2(a, 5000.)], None, json!({"name": n}));
        }
        let s = write(&d).unwrap();
        let n = |t: &str| s.matches(t).count();
        assert_eq!((n("<Space "), n("\"InteriorWall\""), n("\"ExteriorWall\""), n("\"OperableWindow\""), n("\"SlabOnGrade\""), n("\"Roof\"")), (2, 1, 6, 1, 2, 2), "{s}");
        // Every reference has its aim.
        for r in s.split("IdRef=\"").skip(1).map(|r| r.split('"').next().unwrap()) {
            assert!(s.contains(&format!(" id=\"{r}\"")), "{r}");
        }
    }
}
