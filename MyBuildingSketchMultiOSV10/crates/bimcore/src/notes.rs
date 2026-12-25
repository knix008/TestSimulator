//! Annotations: dimensions that follow the model, tags, texts, detail lines, regions and clouds.
use crate::geom::*;
use crate::model::*;
use crate::views::Shape;
use serde_json::{json, Value};

/// Where the points of a note are now: anchored ones follow their elements.
/// `anchors`: [[element, number of the point, share of the way to the next point] or null, …]
pub fn points(d: &Doc, e: &Elem) -> Vec<P2> {
    let anchors = e.p.get("anchors").and_then(Value::as_array);
    e.path
        .iter()
        .enumerate()
        .map(|(i, p)| anchors.and_then(|a| a.get(i)).and_then(|a| anchored(d, a)).map_or(*p, |a| a.2))
        .collect()
}

/// The element an anchor holds on to, the number of its point, and where that is now.
pub fn anchored(d: &Doc, a: &Value) -> Option<(Id, usize, P2)> {
    let (id, k, t) = (a[0].as_u64()? as Id, a[1].as_u64()? as usize, a[2].as_f64().unwrap_or(0.0));
    let path = &d.elems.get(&id)?.path;
    let p = *path.get(k)?;
    Some((id, k, if t > 0.0 { p + (path[(k + 1) % path.len()] - p) * t } else { p }))
}

/// Ties the points of a dimension to the elements they lie on: their ends first, else a place on their line.
pub fn anchor(d: &Doc, e: &mut Elem) {
    if e.p.get("kind").and_then(Value::as_str) != Some("dim") || e.p.contains_key("anchors") {
        return;
    }
    let a: Vec<Value> = e
        .path
        .iter()
        .map(|p| {
            let near = || d.elems.values().filter(|o| o.level == e.level && !matches!(o.cat.as_str(), "note" | "room" | "image" | "area"));
            let on_line = |o: &Elem| {
                let n = o.path.len();
                let straight = d.num(o, "bulge") == 0.0;
                (0..if n > 2 && !matches!(o.cat.as_str(), "wall" | "curtain" | "beam" | "strip" | "duct" | "pipe" | "tray" | "railing" | "divider" | "stair" | "ramp") { n } else { n.saturating_sub(1) }).filter(|_| straight).find_map(|k| {
                    let (a, u) = (o.path[k], o.path[(k + 1) % n] - o.path[k]);
                    let t = (*p - a).dot(u) / u.dot(u).max(1.0);
                    ((0.0..1.0).contains(&t) && (a + u * t).dist(*p) < 2.0).then(|| json!([o.id, k, (t * 1e6).round() / 1e6]))
                })
            };
            near().find_map(|o| o.path.iter().position(|q| q.dist(*p) < 2.0).map(|k| json!([o.id, k]))).or_else(|| near().find_map(on_line)).unwrap_or(Value::Null)
        })
        .collect();
    e.p.insert("anchors".into(), a.into());
}

pub fn label(d: &Doc, o: &Elem) -> String {
    let own = d.text(o, "mark");
    if !own.is_empty() {
        return own.into();
    }
    match o.cat.as_str() {
        "room" => format!("{}\n{}", d.text(o, "name"), d.text(o, "number")),
        "door" | "window" => format!("{}{:.0}×{:.0}", if o.cat == "door" { "D " } else { "W " }, d.num(o, "width"), d.num(o, "height")),
        "duct" | "tray" => format!("{:.0}×{:.0}", d.num(o, "width"), d.num(o, "depth")),
        "pipe" => format!("DN{:.0}", d.num(o, "width")),
        _ => d.ty(&o.ty).map_or(o.ty.clone(), |t| t.name.clone()),
    }
}

/// The notes of a view (its id), or those of a level when `view` is empty.
pub fn shapes(d: &Doc, view: &str, level: Id) -> Vec<Shape> {
    let mut out = vec![];
    for e in d.elems.values().filter(|e| e.cat == "note") {
        let of = d.text(e, "view");
        if of != view || view.is_empty() && e.level != level {
            continue;
        }
        let pts = points(d, e);
        if let Some(list) = crate::drafting::symbol(d, e, &pts) {
            out.extend(list.into_iter().map(|(kind, pts, closed, text, mat)| Shape { id: e.id, cat: "note".into(), kind, pts, closed, text, fill: mat.into(), color: d.text(e, "color").into() }));
            continue;
        }
        let mut put = |kind: &'static str, pts: Vec<P2>, closed: bool, text: String| out.push(Shape { id: e.id, cat: "note".into(), kind, pts, closed, text, fill: d.text(e, "material").into(), color: d.text(e, "color").into() });
        match d.text(e, "kind") {
            "dim" if pts.len() > 1 && matches!(d.text(e, "mode"), "base" | "ord") => {
                let u = match d.text(e, "along") { "x" => p2(1., 0.), "y" => p2(0., 1.), _ => (pts[1] - pts[0]).unit() };
                crate::drafting::from_origin(d, e, &pts, u).into_iter().for_each(|(k, p, t)| put(k, p, false, t));
            }
            "dim" if pts.len() > 1 => {
                // `off`: how far the line lies beside the points, `along`: x or y for straight chains.
                let off = d.num(e, "off");
                let u = match d.text(e, "along") { "x" => p2(1., 0.), "y" => p2(0., 1.), _ => (pts[1] - pts[0]).unit() };
                let n = u.left();
                let base = pts[0].dot(n) + off;
                let foot = |p: P2| u * p.dot(u) + n * base;
                for w in pts.windows(2) {
                    let (a, b) = (foot(w[0]), foot(w[1]));
                    if a.dist(b) > 1.0 {
                        // Equal pieces say so; a locked one carries a dot.
                        let t = if d.flag(e, "eq") { "EQ".into() } else { format!("{}{}{}{}", d.text(e, "prefix"), crate::drafting::length(d, a.dist(b)), d.text(e, "suffix"), if e.p.contains_key("lock") { " •" } else { "" }) };
                        put("dim", vec![a, b], false, t);
                    }
                }
                for p in &pts {
                    let f = foot(*p);
                    if f.dist(*p) > 1.0 {
                        put("ext", vec![*p, f], false, String::new());
                    }
                }
            }
            "tag" => {
                let Some(o) = e.host.and_then(|h| d.elems.get(&h)) else { continue };
                let at = match o.host.and_then(|h| d.elems.get(&h)) {
                    Some(w) => d.track(w).at(d.num(o, "at")).0,
                    None if o.path.len() > 2 => centroid(&o.path),
                    None if o.path.len() == 2 => o.path[0].lerp(o.path[1], 0.5),
                    None => o.path.first().copied().unwrap_or_default(),
                };
                let to = pts.first().copied().unwrap_or(at + p2(400., 400.));
                put("ext", vec![at, to], false, String::new());
                put("tag", vec![to], false, label(d, o));
            }
            "text" if !pts.is_empty() => {
                if pts.len() > 1 {
                    put("leader", vec![pts[0], pts[1]], false, String::new());
                }
                put("text", vec![pts[0]], false, d.text(e, "text").into());
            }
            "region" if pts.len() > 2 => put("region", pts, true, String::new()),
            "cloud" if pts.len() > 2 => {
                // Bows along the outline.
                let v = ccw(&pts);
                let mut bow = vec![];
                for i in 0..v.len() {
                    let (a, b) = (v[i], v[(i + 1) % v.len()]);
                    let n = (a.dist(b) / 700.0).ceil().max(1.0) as usize;
                    for k in 0..n {
                        let t = Track { a: a.lerp(b, k as f64 / n as f64), b: a.lerp(b, (k + 1) as f64 / n as f64), bulge: -a.dist(b) / n as f64 * 0.3 };
                        bow.extend(t.points().into_iter().skip(1));
                    }
                }
                put("cloud", bow, true, d.text(e, "text").into());
            }
            // The angle at the first point between the other two.
            "angle" if pts.len() > 2 => {
                let (c, a, b) = (pts[0], (pts[1] - pts[0]).unit(), (pts[2] - pts[0]).unit());
                let r = Some(d.num(e, "off")).filter(|r| *r > 1.0).unwrap_or(pts[0].dist(pts[1]).min(pts[0].dist(pts[2])) * 0.6);
                let turn = a.cross(b).atan2(a.dot(b));
                put("line", vec![c, pts[1]], false, String::new());
                put("line", vec![c, pts[2]], false, String::new());
                let arc: Vec<P2> = (0..=16).map(|i| c + a.rotated(turn * i as f64 / 16.0) * r).collect();
                put("leader", vec![arc[8], arc[16]], false, String::new());
                put("line", arc, false, String::new());
                put("text", vec![c + a.rotated(turn / 2.0) * (r * 1.25)], false, format!("{:.1}°", turn.abs().to_degrees()));
            }
            // Radius, or length of the arc, of the curved wall it belongs to.
            "radius" | "arclength" => {
                let Some(w) = e.host.and_then(|h| d.elems.get(&h)).filter(|w| w.path.len() > 1) else { continue };
                let t = d.track(w);
                let (chord, h) = (t.a.dist(t.b), t.bulge.abs());
                if h < 1.0 {
                    continue;
                }
                let r = (chord * chord / 4.0 + h * h) / (2.0 * h);
                let (p, u) = t.at(pts.first().map_or(t.len() / 2.0, |p| t.nearest(*p).1));
                let to = pts.first().copied().filter(|q| q.dist(p) > 50.0).unwrap_or(p + u.left() * 800.0);
                put("leader", vec![to, p], false, String::new());
                put("text", vec![to], false, if d.text(e, "kind") == "radius" { format!("R{}", crate::drafting::length(d, r)) } else { format!("⌒{}", crate::drafting::length(d, t.len())) });
            }
            // The height of what is there: in plan the floor or ground, in a section the point itself.
            "height" if !pts.is_empty() => {
                let z = if view.is_empty() || d.views.iter().any(|v| v["id"] == view && v["kind"] == "callout") { surface(d, level, pts[0]) } else { pts[0].y };
                // Over the sea, where the note asks for it.
                let z = z + if d.text(e, "datum") == "sea" { crate::drafting::datum(d) * 1000.0 } else { 0.0 };
                let to = pts.get(1).copied().unwrap_or(pts[0] + p2(600., 600.));
                put("leader", vec![to, pts[0]], false, String::new());
                put("text", vec![to], false, format!("{}{:.3}", if z >= -0.4 { "+" } else { "−" }, z.abs() / 1000.0));
            }
            // The slope of the floor, roof or ramp under the point, with an arrow downwards.
            "slope" if !pts.is_empty() => {
                let Some((g, text)) = grade(d, level, pts[0]) else { continue };
                put("leader", vec![pts[0] + g * 500.0, pts[0] - g * 500.0], false, String::new());
                put("text", vec![pts[0] + g.left() * 260.0], false, text);
            }
            "keynote" if !pts.is_empty() => {
                let key = Some(d.text(e, "text")).filter(|t| !t.is_empty()).or_else(|| e.host.and_then(|h| d.elems.get(&h)).map(|o| d.text(o, "keynote"))).unwrap_or("?").to_string();
                if pts.len() > 1 {
                    put("leader", vec![pts[1], pts[0]], false, String::new());
                }
                put("tag", vec![pts[pts.len() - 1]], false, key);
            }
            "lock" => {}
            _ if pts.len() > 1 => put("line", pts, false, String::new()),
            _ => {}
        }
    }
    // What hides the model lies under everything else.
    out.sort_by_key(|s| s.kind != "mask" || d.elems.get(&s.id).is_some_and(|e| d.text(e, "kind") != "mask"));
    out
}

/// The height of the ground or of the highest floor of a level at a point.
fn surface(d: &Doc, level: Id, p: P2) -> f64 {
    let on = |e: &&Elem| e.level == level && e.path.len() > 2 && contains(&e.path, p);
    let floor = d.elems.values().filter(on).filter(|e| e.cat == "floor").map(|e| d.base(e) + crate::build::floor_rise(d, e, p)).reduce(f64::max);
    let ground = || d.elems.values().filter(|e| e.cat == "terrain" && e.path.len() > 2 && contains(&e.path, p)).map(|e| d.base(e) + crate::terrain::Ground::new(d, e, true).height(p)).reduce(f64::max);
    floor.or_else(ground).unwrap_or_else(|| d.level_z(level))
}

/// The way up and the slope in percent at a point.
fn grade(d: &Doc, level: Id, p: P2) -> Option<(P2, String)> {
    for e in d.elems.values().filter(|e| e.level == level && e.path.len() > 1) {
        let g = match e.cat.as_str() {
            "ramp" => { let u = e.path[1] - e.path[0]; if project(e.path[0], e.path[1], p).0.dist(p) > d.num(e, "width") / 2.0 { continue } u * (d.num(e, "height") / u.dot(u).max(1.0)) }
            "floor" if d.num(e, "slope") != 0.0 && contains(&e.path, p) => p2(1., 0.).rotated(d.num(e, "dir").to_radians()) * (d.num(e, "slope") / 100.0),
            "roof" => match crate::build::roof_planes(d, e).into_iter().find(|k| contains(&k.0, p) && k.1.len() > 1e-6) { Some(k) => k.1, None => continue },
            _ => continue,
        };
        let s = g.len();
        return Some((g.unit(), if e.cat == "roof" { format!("{:.0}°", s.atan().to_degrees()) } else { format!("{:.1}%", s * 100.0) }));
    }
    None
}

/// The keys used in notes and on elements, with their texts from `info.keynotes` = [[key, text], …].
pub fn keynotes(d: &Doc) -> crate::schedule::Table {
    let text = |k: &str| d.info.get("keynotes").and_then(Value::as_array).into_iter().flatten().find(|n| n[0] == k).and_then(|n| n[1].as_str()).unwrap_or("").to_string();
    let mut by: std::collections::BTreeMap<String, usize> = Default::default();
    for e in d.elems.values() {
        let k = if e.cat == "note" { if d.text(e, "kind") == "keynote" { d.text(e, "text") } else { "" } } else { d.text(e, "keynote") };
        if !k.is_empty() {
            *by.entry(k.into()).or_default() += 1;
        }
    }
    crate::schedule::Table { columns: vec!["keynote", "text", "count"], rows: by.into_iter().map(|(k, n)| vec![k.clone(), text(&k), n.to_string()]).collect() }
}

/// A legend as a drawing: the materials, or the types of a category, or the keynotes in use.
pub fn legend(d: &Doc, of: &str) -> Vec<Shape> {
    let mut rows: Vec<(String, Vec<Shape>)> = vec![];
    let s = |kind: &'static str, pts: Vec<P2>, closed: bool| Shape { id: 0, cat: "legend".into(), kind, pts, closed, text: String::new(), fill: String::new(), color: String::new() };
    match of {
        "keynotes" => rows.extend(keynotes(d).rows.into_iter().map(|r| (format!("{}   {}", r[0], r[1]), vec![]))),
        "" | "materials" => {
            let used: std::collections::BTreeSet<String> = crate::build::all(d).into_iter().flat_map(|(_, m)| m.tris.into_keys()).chain(d.elems.values().filter_map(|e| d.ty(&e.ty)).flat_map(|t| t.layers.iter().map(|l| l.material.clone()))).collect();
            for m in crate::rules::materials(d).iter().filter(|m| m["id"].as_str().is_some_and(|i| used.contains(i))) {
                let mut k = s("swatch", rect(p2(600., 0.), 1200., 500., 0.), true);
                k.fill = m["id"].as_str().unwrap_or("").into();
                k.color = format!("#{:06x}", crate::export::look(d, &k.fill).0);
                rows.push((m["ko"].as_str().unwrap_or("").to_string(), vec![k]));
            }
        }
        cat => {
            for t in d.types.iter().filter(|t| t.cat == cat && d.elems.values().any(|e| e.ty == t.id)) {
                let e = Elem { cat: cat.into(), ty: t.id.clone(), ..Default::default() };
                let (w, h) = (d.num(&e, "width"), d.num(&e, "height"));
                let mut list = vec![];
                match cat {
                    "door" | "window" => {
                        let k = 700.0 / h.max(1.0);
                        list.push(s("see", rect(p2(600., 0.), w * k, 700., 0.), true));
                        let leaves = d.num(&e, "leaves").max(d.num(&e, "sashes")).max(1.0) as usize;
                        list.extend((1..leaves).map(|i| { let x = 600. - w * k / 2. + w * k * i as f64 / leaves as f64; s("see", vec![p2(x, -350.), p2(x, 350.)], false) }));
                    }
                    _ if !t.layers.is_empty() => {
                        let k = 1200.0 / t.thickness().max(1.0);
                        let mut x = 0.0;
                        for l in &t.layers {
                            let mut q = s("swatch", rect(p2(x + l.t * k / 2., 0.), l.t * k, 500., 0.), true);
                            q.fill = l.material.clone();
                            q.color = format!("#{:06x}", crate::export::look(d, &l.material).0);
                            list.push(q);
                            x += l.t * k;
                        }
                    }
                    _ => list.push(s("see", rect(p2(600., 0.), 1200., 100., 0.), true)),
                }
                rows.push((t.name.clone(), list));
            }
        }
    }
    let mut out = vec![];
    for (i, (name, list)) in rows.into_iter().enumerate() {
        let y = -(i as f64) * 900.0;
        for mut k in list {
            k.pts.iter_mut().for_each(|p| p.y += y);
            out.push(k);
        }
        let mut t = s("words", vec![p2(if of == "keynotes" { 0. } else { 1500. }, y)], false);
        t.text = name;
        out.push(t);
    }
    out
}

/// Dimension chains along the south and west side: every wall line, and the whole.
pub fn dimension(d: &mut Doc, level: Id) -> Vec<Id> {
    let walls: Vec<&Elem> = d.elems.values().filter(|e| e.level == level && matches!(e.cat.as_str(), "wall" | "curtain") && e.path.len() > 1).collect();
    let Some((lo, _)) = bounds(walls.iter().flat_map(|e| e.path.iter().copied())) else { return vec![] };
    let mut made = vec![];
    for (along, k) in [("x", 0), ("y", 1)] {
        let get = |p: P2| if k == 0 { p.x } else { p.y };
        // Ends of walls, one for every line.
        let mut pts: Vec<(P2, Id, usize)> = walls.iter().flat_map(|e| e.path.iter().take(2).enumerate().map(|(i, p)| (*p, e.id, i)).collect::<Vec<_>>()).collect();
        pts.sort_by(|a, b| get(a.0).total_cmp(&get(b.0)).then((a.0.x + a.0.y).total_cmp(&(b.0.x + b.0.y))));
        pts.dedup_by(|b, a| get(b.0) - get(a.0) < 150.0);
        if pts.len() < 2 {
            continue;
        }
        let single = pts.len() == 2;
        let ends = vec![pts[0], pts[pts.len() - 1]];
        for (list, off) in [(pts, 1500.0), (ends, 2400.0)] {
            // The whole again would say the same as a chain of one piece.
            if off > 2000.0 && single {
                continue;
            }
            let n = if k == 0 { p2(0., 1.) } else { p2(-1., 0.) };
            let edge = if k == 0 { lo.y - off } else { -(lo.x - off) };
            made.push(Elem {
                cat: "note".into(),
                level,
                path: list.iter().map(|p| p.0).collect(),
                p: json!({"kind": "dim", "along": along, "off": edge - list[0].0.dot(n), "anchors": list.iter().map(|p| json!([p.1, p.2])).collect::<Vec<_>>()}).as_object().unwrap().clone(),
                ..Default::default()
            });
        }
    }
    made.into_iter().map(|e| d.add(e)).collect()
}

/// A tag for every element of a category that has none yet.
pub fn tag_all(d: &mut Doc, level: Id, cat: &str) -> Vec<Id> {
    let tagged: Vec<Id> = d.elems.values().filter(|e| e.cat == "note").filter_map(|e| e.host).collect();
    let list: Vec<(Id, P2)> = d
        .elems
        .values()
        .filter(|e| e.cat == cat && !tagged.contains(&e.id))
        .filter_map(|e| match e.host.and_then(|h| d.elems.get(&h)) {
            Some(w) if w.level == level => {
                let (p, u) = d.track(w).at(d.num(e, "at"));
                Some((e.id, p + u.left() * (d.thickness(w) / 2.0 + 700.0)))
            }
            None if e.level == level && !e.path.is_empty() => Some((e.id, (if e.path.len() > 2 { centroid(&e.path) } else { e.path.iter().fold(p2(0., 0.), |s, p| s + *p) * (1.0 / e.path.len() as f64) }) + p2(500., 500.))),
            _ => None,
        })
        .collect();
    list.into_iter().map(|(id, p)| d.add(Elem { cat: "note".into(), level, host: Some(id), path: vec![p], p: json!({"kind": "tag"}).as_object().unwrap().clone(), ..Default::default() })).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn more_dimensions_and_legends() {
        let mut d = Doc::default();
        let w = d.add(Elem { cat: "wall".into(), ty: "w-ext".into(), level: 1, path: vec![p2(0., 0.), p2(6000., 0.)], p: json!({"bulge": 3000, "keynote": "A1"}).as_object().unwrap().clone(), ..Default::default() });
        d.add(Elem { cat: "floor".into(), ty: "f-conc".into(), level: 1, path: rect(p2(0., 9000.), 4000., 4000., 0.), p: json!({"slope": 2, "offset": -100}).as_object().unwrap().clone(), ..Default::default() });
        let mut note = |kind: &str, path: Vec<P2>, host: Option<Id>| d.add(Elem { cat: "note".into(), level: 1, path, host, p: json!({ "kind": kind }).as_object().unwrap().clone(), ..Default::default() });
        note("angle", vec![p2(0., 0.), p2(1000., 0.), p2(1000., 1000.)], None);
        note("radius", vec![p2(3000., 5000.)], Some(w));
        note("arclength", vec![p2(3000., 5000.)], Some(w));
        note("height", vec![p2(-2000., 7000.)], None);
        note("slope", vec![p2(0., 9000.)], None);
        note("keynote", vec![p2(0., 0.), p2(900., 900.)], Some(w));
        let t: Vec<String> = shapes(&d, "", 1).into_iter().map(|s| s.text).filter(|t| !t.is_empty()).collect();
        for want in ["45.0°", "R3000", "⌒9425", "−0.100", "2.0%", "A1"] {
            assert!(t.iter().any(|x| x == want), "{want} {t:?}");
        }
        d.info.insert("keynotes".into(), json!([["A1", "점토 벽돌"]]));
        assert_eq!(keynotes(&d).rows, [["A1", "점토 벽돌", "1"]]);
        assert!(legend(&d, "materials").iter().filter(|s| s.kind == "swatch").count() >= 4);
        assert!(legend(&d, "wall").iter().any(|s| s.text == "외벽 벽돌 350"));
        assert!(legend(&d, "keynotes")[0].text.contains("점토"));
    }
}
