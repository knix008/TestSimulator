//! Rooms as spaces: heat they lose and gain, the air they need, the terminals that bring it, and
//! the areas a building may have on its site.
use crate::energy;
use crate::geom::*;
use crate::mep;
use crate::model::*;
use crate::schedule::Table;
use serde::Serialize;
use serde_json::{json, Value};

#[derive(Clone, Debug, Default, Serialize)]
pub struct Space {
    pub id: Id,
    pub name: String,
    pub level: Id,
    /// m²
    pub area: f64,
    pub people: f64,
    /// W
    pub heating: f64,
    pub cooling: f64,
    /// Fresh air and air to carry the cooling, l/s
    pub fresh: f64,
    pub air: f64,
}

/// People for each m², lights and machines in W/m², fresh air for each person in l/s, by the name of a room.
fn usage(name: &str) -> (f64, f64, f64) {
    let has = |l: &[&str]| l.iter().any(|w| name.to_lowercase().contains(w));
    if has(&["회의", "meeting", "강의", "교실", "class", "강당", "audi", "객석"]) {
        (0.5, 18., 8.)
    } else if has(&["사무", "office", "연구", "lab", "실험"]) {
        (0.1, 25., 10.)
    } else if has(&["상점", "매장", "shop", "카페", "cafe", "식당", "dining"]) {
        (0.25, 25., 9.)
    } else if has(&["복도", "corridor", "계단", "stair", "창고", "stor", "주차", "park", "기계", "plant", "화장", "욕실", "bath", "wc", "toilet", "shaft"]) {
        (0.0, 5., 0.)
    } else {
        (0.05, 10., 8.)
    }
}

/// Peak loads of every room: the coldest night against 20 °C, and the hottest afternoon with sun,
/// people, lights and machines against 26 °C.
pub fn loads(d: &Doc) -> Vec<Space> {
    let num = |k: &str, v: f64| d.info.get(k).and_then(Value::as_f64).unwrap_or(v);
    let place = energy::place(d);
    let cold = place.6.iter().copied().fold(f64::MAX, f64::min) - 9.0;
    let hot = place.6.iter().copied().fold(f64::MIN, f64::max) + 6.0;
    let (down, up) = (num("heatTo", 20.0) - cold, (hot - num("coolTo", 26.0)).max(0.0));
    let (uw, gw, north) = (num("windowU", 1.4), num("windowG", 0.45), num("north", 0.0));
    let walls: Vec<&Elem> = d.elems.values().filter(|e| matches!(e.cat.as_str(), "wall" | "curtain") && e.path.len() > 1).collect();
    let low = d.elems.values().filter(|e| e.cat == "floor").map(|e| d.base(e)).fold(f64::MAX, f64::min);
    let mut out = vec![];
    for r in d.elems.values().filter(|e| e.cat == "room" && e.path.len() > 2) {
        let a = crate::rooms::net_area(d, r.level, &r.path) / 1e6;
        let name = d.text(r, "name").to_string();
        let (dense, machines, each) = usage(&name);
        let people = r.p.get("people").and_then(Value::as_f64).unwrap_or(a * dense);
        let (mut skin, mut sun) = (0.0, 0.0_f64);
        let v = ccw(&r.path);
        for i in 0..v.len() {
            let (p, q) = (v[i], v[(i + 1) % v.len()]);
            let l = p.dist(q);
            let out_way = (q - p).unit().left() * -1.0;
            for w in walls.iter().filter(|w| w.level == r.level && (w.cat == "curtain" || d.flag(w, "exterior"))) {
                // The share of this wall that runs along the edge.
                let t = d.track(w);
                let (sp, sq) = (t.nearest(p), t.nearest(q));
                if sp.0.dist(p).min(sq.0.dist(q)) > 150.0 || t.nearest(p.lerp(q, 0.5)).0.dist(p.lerp(q, 0.5)) > 150.0 {
                    continue;
                }
                let (s0, s1) = (sp.1.min(sq.1), sp.1.max(sq.1));
                if s1 - s0 < 100.0 || l < 100.0 {
                    continue;
                }
                let az = (out_way.x.atan2(out_way.y).to_degrees() - north).rem_euclid(360.0);
                // Highest sun on glass over a summer day, W/m²: west and east most, north least.
                let peak = if (45.0..135.0).contains(&az) || (225.0..315.0).contains(&az) { 520.0 } else if (135.0..225.0).contains(&az) { 380.0 } else { 140.0 };
                let gross = (s1 - s0) * d.num(w, "height") / 1e6;
                if w.cat == "curtain" {
                    skin += gross * uw * 1.15;
                    sun += gross * 0.85 * gw * peak;
                    continue;
                }
                let mut open = 0.0;
                for o in d.hosted(w.id).filter(|o| matches!(o.cat.as_str(), "door" | "window") && (s0..s1).contains(&d.num(o, "at"))) {
                    let k = d.num(o, "width") * d.num(o, "height") / 1e6;
                    open += k;
                    skin += k * if o.cat == "window" { uw } else { 1.8 };
                    if o.cat == "window" {
                        sun += k * 0.8 * gw * peak;
                    }
                }
                skin += (gross - open).max(0.0) * d.ty(&w.ty).map_or(0.5, |t| energy::u_of(d, t));
            }
        }
        // A roof above the room, the ground below the lowest one.
        let c = centroid(&r.path);
        let (z0, z1) = (d.level_z(r.level), d.level_z(r.level) + 7000.0);
        let covered = |cat: &str| d.elems.values().find(|e| e.cat == cat && e.path.len() > 2 && d.base(e) > z0 + 1500.0 && d.base(e) < z1 && contains(&e.path, c));
        if let (Some(k), None) = (covered("roof"), covered("floor")) {
            skin += a * d.ty(&k.ty).map_or(0.3, |t| energy::u_of(d, t));
            sun += a * 6.0;
        }
        let ground = if z0 < low + 100.0 { a * 0.25 } else { 0.0 };
        let fresh = (people * each).max(a * 0.3);
        // 1.2 kJ/m³K; three quarters of the heat of the outgoing air come back.
        let blow = |dt: f64| fresh * 1.2 * dt * 0.25;
        let heating = skin * down + ground * 12.0 + a * d.num(r, "height") / 1000.0 * 0.33 * 0.2 * down + blow(down);
        let cooling = skin * up + sun + people * 130.0 + a * machines + blow(up) * 1.6;
        // Air 10 K colder than the room carries the cooling.
        out.push(Space { id: r.id, name, level: r.level, area: a, people, heating, cooling, fresh, air: (cooling * 0.8 / 12.0).max(fresh) });
    }
    out
}

pub fn table(d: &Doc) -> Table {
    let n = |v: f64| format!("{v:.0}");
    let mut rows: Vec<Vec<String>> = loads(d).iter().map(|s| vec![d.text(&d.elems[&s.id], "number").into(), s.name.clone(), d.level(s.level).map_or(String::new(), |l| l.name.clone()), format!("{:.1}", s.area), format!("{:.1}", s.people), n(s.heating), n(s.cooling), n(s.fresh), n(s.air)]).collect();
    rows.sort();
    Table { columns: vec!["number", "name", "level", "area", "people", "heating", "cooling", "fresh", "air"], rows }
}

/// Air outlets for the rooms of a level, as many as its air needs, under the ceiling. Each carries its flow.
pub fn outlets(d: &mut Doc, level: Id) -> Vec<Id> {
    let mut made = vec![];
    for s in loads(d).into_iter().filter(|s| s.level == level && s.area > 4.0) {
        let path = d.elems[&s.id].path.clone();
        if d.elems.values().any(|e| e.ty == "diffuser" && e.level == level && e.path.first().is_some_and(|p| contains(&path, *p))) {
            continue;
        }
        let n = (s.air / 150.0).ceil().clamp(1.0, 60.0) as usize;
        let Some((lo, hi)) = bounds(path.iter().copied()) else { continue };
        let (w, h) = (hi.x - lo.x, hi.y - lo.y);
        let nx = ((n as f64 * w / h).sqrt().round() as usize).clamp(1, n);
        let ny = n.div_ceil(nx);
        let mut spots: Vec<P2> = (0..nx * ny).map(|k| lo + p2(w * ((k % nx) as f64 + 0.5) / nx as f64, h * ((k / nx) as f64 + 0.5) / ny as f64)).filter(|p| contains(&path, *p)).collect();
        if spots.is_empty() {
            spots.push(centroid(&path));
        }
        let each = s.air / spots.len() as f64;
        for p in spots {
            made.push(d.add(Elem { cat: "asset".into(), ty: "diffuser".into(), level, path: vec![p], p: json!({"flow": each.round()}).as_object().unwrap().clone(), ..Default::default() }));
        }
    }
    made
}

/// The lines a fixture needs: (category, type, height of its end above the level).
pub fn needs(ty: &str) -> &'static [(&'static str, &'static str, f64)] {
    match ty {
        "sink" | "basin" | "washer" | "tub" | "shower" => &[("pipe", "pi-cold", 500.), ("pipe", "pi-hot", 500.), ("pipe", "pi-drain", 250.)],
        "toilet" | "cubicle" | "urinal" => &[("pipe", "pi-cold", 700.), ("pipe", "pi-drain", 150.)],
        "sprinkler" => &[("pipe", "pi-fire", 2700.)],
        "diffuser" => &[("duct", "du-supply", 2700.)],
        "returngrille" => &[("duct", "du-return", 2700.)],
        _ => &[],
    }
}

/// Connects fixtures to the nearest line of each kind they need on their level; the way is found
/// around columns and stairs. Without such a line one is started at a shaft or the first fixture.
pub fn connect(d: &mut Doc, ids: &[Id]) -> Result<Vec<Id>, String> {
    let mut made = vec![];
    let mut some = false;
    for id in ids {
        let Some(e) = d.elems.get(id).filter(|e| e.cat == "asset" && !e.path.is_empty()).cloned() else { continue };
        for (cat, ty, _) in needs(&e.ty) {
            some = true;
            let at = e.path[0];
            // Hot, cold and drain lie side by side.
            let at = at + match *ty { "pi-hot" => p2(150., 0.), "pi-drain" => p2(-150., 0.), _ => p2(0., 0.) };
            let run = d.elems.values().filter(|l| l.cat == *cat && l.ty == *ty && l.level == e.level && l.path.len() > 1).flat_map(|l| l.path.windows(2).map(|s| project(s[0], s[1], at).0).collect::<Vec<_>>()).min_by(|a, b| a.dist(at).total_cmp(&b.dist(at)));
            let to = run.or_else(|| d.elems.values().filter(|s| s.cat == "shaft" && s.path.len() > 2 || s.ty == "ps" || s.ty == "ahu").map(|s| if s.path.len() > 2 { centroid(&s.path) } else { s.path[0] }).min_by(|a, b| a.dist(at).total_cmp(&b.dist(at))));
            let Some(to) = to else { return Err("draw a line or a shaft to connect to first".into()) };
            if to.dist(at) < 60.0 {
                continue;
            }
            let width = d.ty(ty).and_then(|t| t.p.get("width")).and_then(Value::as_f64).unwrap_or(fallback(cat, "width"));
            let mut path = mep::route(d, e.level, at, to, width)?;
            if d.flag(&e, "source") {
                path.reverse();
            }
            let mut p = json!({ "from": id });
            // It rises to (or drops from) the run at the fixture.
            let z = d.num(&Elem { cat: cat.to_string(), ty: ty.to_string(), ..Default::default() }, "offset");
            let end = needs(&e.ty).iter().find(|n| n.1 == *ty).map_or(z, |n| n.2);
            p["rise"] = (end - z).into();
            if *cat == "pipe" {
                p["width"] = (if *ty == "pi-drain" { if matches!(e.ty.as_str(), "toilet" | "cubicle") { 100. } else { 50. } } else if *ty == "pi-fire" { 25. } else { 15. }).into();
            } else if let Some(f) = e.p.get("flow") {
                p["flow"] = f.clone();
                (p["width"], p["depth"]) = (200.into(), 200.into());
            }
            made.push(d.add(Elem { cat: cat.to_string(), ty: ty.to_string(), level: e.level, path, p: p.as_object().unwrap().clone(), ..Default::default() }));
        }
    }
    if !some {
        return Err("choose taps, sinks, toilets, sprinklers or air outlets".into());
    }
    Ok(made)
}

/// The area covered by any of the outlines, m². Exact: the length covered is linear between corners.
pub fn cover(list: &[Vec<P2>]) -> f64 {
    let mut xs: Vec<f64> = list.iter().flatten().map(|p| p.x).collect();
    let edges: Vec<(P2, P2)> = list.iter().flat_map(|l| (0..l.len()).map(|i| (l[i], l[(i + 1) % l.len()])).collect::<Vec<_>>()).collect();
    for (i, a) in edges.iter().enumerate() {
        for b in &edges[i + 1..] {
            if let Some((t, s)) = line_hit(a.0, a.1 - a.0, b.0, b.1 - b.0) {
                if (0.0..=1.0).contains(&t) && (0.0..=1.0).contains(&s) {
                    xs.push(a.0.lerp(a.1, t).x);
                }
            }
        }
    }
    xs.sort_by(f64::total_cmp);
    xs.dedup_by(|a, b| (*a - *b).abs() < 1e-6);
    let mut sum = 0.0;
    for w in xs.windows(2) {
        let x = (w[0] + w[1]) / 2.0;
        let mut spans: Vec<(f64, f64)> = vec![];
        for l in list {
            let mut y: Vec<f64> = (0..l.len()).map(|i| (l[i], l[(i + 1) % l.len()])).filter(|(a, b)| (a.x > x) != (b.x > x)).map(|(a, b)| a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x)).collect();
            y.sort_by(f64::total_cmp);
            spans.extend(y.chunks(2).filter(|c| c.len() == 2).map(|c| (c[0], c[1])));
        }
        spans.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut top = f64::MIN;
        for (a, b) in spans {
            sum += (b - a.max(top)).max(0.0) * (w[1] - w[0]);
            top = top.max(b);
        }
    }
    sum / 1e6
}

/// Fills a level with an area for its floors, where there is none yet. `use`: gross, net, common, parking, none.
pub fn areas(d: &mut Doc, level: Id) -> Vec<Id> {
    if d.elems.values().any(|e| e.cat == "area" && e.level == level) {
        return vec![];
    }
    let under = d.level_z(level) < -500.0;
    let floors: Vec<Vec<P2>> = d.elems.values().filter(|e| e.cat == "floor" && e.level == level && e.path.len() > 2).map(|e| e.path.clone()).collect();
    floors.into_iter().map(|path| d.add(Elem { cat: "area".into(), level, path, p: json!({"use": if under { "parking" } else { "gross" }}).as_object().unwrap().clone(), ..Default::default() })).collect()
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Ratios {
    /// m²
    pub site: f64,
    pub footprint: f64,
    pub gross: f64,
    /// What counts for the floor area ratio: above ground, no parking.
    pub counted: f64,
    /// %
    pub coverage: f64,
    pub floor_ratio: f64,
    /// What the site allows, % (0: not said)
    pub max_coverage: f64,
    pub max_ratio: f64,
    /// (level, use, m²)
    pub levels: Vec<(String, String, f64)>,
}

/// Coverage and floor area ratio from the site line (`lot`) and the areas, or the floors without them.
pub fn ratios(d: &Doc) -> Ratios {
    let lots: Vec<&Elem> = d.elems.values().filter(|e| e.cat == "lot" && e.path.len() > 2).collect();
    let mut r = Ratios { site: cover(&lots.iter().map(|e| e.path.clone()).collect::<Vec<_>>()), ..Default::default() };
    if r.site == 0.0 {
        r.site = d.info.get("siteArea").and_then(Value::as_f64).unwrap_or(0.0);
    }
    let limit = |k: &str| lots.iter().map(|e| d.num(e, k)).fold(0.0, f64::max);
    (r.max_coverage, r.max_ratio) = (limit("maxCoverage"), limit("maxRatio"));
    let drawn = d.elems.values().any(|e| e.cat == "area");
    for l in &d.levels {
        let mut by: std::collections::BTreeMap<String, Vec<Vec<P2>>> = Default::default();
        for e in d.elems.values().filter(|e| e.level == l.id && e.path.len() > 2 && e.cat == if drawn { "area" } else { "floor" }) {
            let kind = if drawn { Some(d.text(e, "use")).filter(|u| !u.is_empty()).unwrap_or("gross") } else { "gross" };
            by.entry(kind.into()).or_default().push(e.path.clone());
        }
        for (k, list) in by {
            let a = cover(&list);
            r.levels.push((l.name.clone(), k.clone(), a));
            if matches!(k.as_str(), "gross" | "common" | "net" | "parking") {
                r.gross += a;
                if k != "parking" && l.z > -500.0 {
                    r.counted += a;
                }
            }
        }
    }
    r.footprint = cover(&d.elems.values().filter(|e| e.cat == "floor" && e.path.len() > 2 && d.base(e) > -500.0).map(|e| e.path.clone()).collect::<Vec<_>>());
    if r.site > 0.0 {
        (r.coverage, r.floor_ratio) = (r.footprint / r.site * 100.0, r.counted / r.site * 100.0);
    }
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(d: &mut Doc, cat: &str, ty: &str, level: Id, path: &[(f64, f64)], p: Value) -> Id {
        d.add(Elem { cat: cat.into(), ty: ty.into(), level, path: path.iter().map(|p| p2(p.0, p.1)).collect(), p: p.as_object().unwrap().clone(), ..Default::default() })
    }

    #[test]
    fn areas_and_ratios() {
        let sq = |x: f64, y: f64, s: f64| vec![p2(x, y), p2(x + s, y), p2(x + s, y + s), p2(x, y + s)];
        assert!((cover(&[sq(0., 0., 2000.), sq(1000., 1000., 2000.)]) - 7.).abs() < 1e-9);
        assert!((cover(&[circle(p2(0., 0.), 1000., 64), sq(-100., -100., 200.)]) - area(&circle(p2(0., 0.), 1000., 64)) / 1e6).abs() < 1e-9);
        let mut d = Doc::default();
        put(&mut d, "lot", "", 1, &[(0., 0.), (20000., 0.), (20000., 20000.), (0., 20000.)], json!({"maxCoverage": 60, "maxRatio": 200}));
        for l in [1, 2] {
            put(&mut d, "floor", "f-conc", l, &[(0., 0.), (10000., 0.), (10000., 10000.), (0., 10000.)], json!({}));
        }
        let r = ratios(&d);
        assert_eq!((r.site, r.footprint, r.coverage, r.floor_ratio, r.max_ratio), (400., 100., 25., 50., 200.));
        let a = areas(&mut d, 1);
        d.elems.get_mut(&a[0]).unwrap().p.insert("use".into(), "parking".into());
        areas(&mut d, 2);
        assert_eq!((ratios(&d).gross, ratios(&d).floor_ratio), (200., 25.));
    }

    #[test]
    fn rooms_have_their_loads_and_get_air() {
        let mut d = Doc::default();
        let c = [(0., 0.), (8000., 0.), (8000., 6000.), (0., 6000.)];
        let w: Vec<Id> = (0..4).map(|i| put(&mut d, "wall", "w-ext", 1, &[c[i], c[(i + 1) % 4]], json!({}))).collect();
        put(&mut d, "floor", "f-conc", 1, &c, json!({}));
        put(&mut d, "roof", "r-flat", 1, &c, json!({"offset": 3000}));
        let r = crate::rooms::fill(&mut d, 1)[0];
        d.elems.get_mut(&r).unwrap().p.insert("name".into(), "사무실".into());
        let a = loads(&d)[0].clone();
        assert!(a.heating > 800. && a.heating < 6000. && a.cooling > 1000. && a.cooling < 8000., "{a:?}");
        // A big window to the west brings sun.
        d.add(Elem { cat: "window".into(), ty: "n-tall".into(), level: 1, host: Some(w[3]), p: json!({"at": 3000, "width": 4000}).as_object().unwrap().clone(), ..Default::default() });
        let b = loads(&d)[0].clone();
        assert!(b.cooling > a.cooling + 1000. && b.air > a.air);
        let o = outlets(&mut d, 1);
        assert!(!o.is_empty() && outlets(&mut d, 1).is_empty());
        let sum: f64 = o.iter().map(|i| d.num(&d.elems[i], "flow")).sum();
        assert!((sum - b.air).abs() < o.len() as f64);
        // The outlets and a sink find their lines.
        assert!(connect(&mut d, &o).is_err());
        put(&mut d, "duct", "du-supply", 1, &[(500., 5500.), (7500., 5500.)], json!({}));
        for t in ["pi-cold", "pi-hot", "pi-drain"] {
            put(&mut d, "pipe", t, 1, &[(500., 200.), (7500., 200.)], json!({}));
        }
        let k = connect(&mut d, &o).unwrap();
        assert_eq!(k.len(), o.len());
        assert!(d.elems[&k[0]].path.last().unwrap().y > 5000.);
        let s = put(&mut d, "asset", "basin", 1, &[(4000., 3000.)], json!({}));
        assert_eq!(connect(&mut d, &[s]).unwrap().len(), 3);
        // Return air has its own duct.
        put(&mut d, "duct", "du-return", 1, &[(500., 800.), (7500., 800.)], json!({}));
        let g = put(&mut d, "asset", "returngrille", 1, &[(2000., 3000.)], json!({}));
        let k = connect(&mut d, &[g]).unwrap();
        assert!(k.len() == 1 && d.elems[&k[0]].ty == "du-return");
    }
}
