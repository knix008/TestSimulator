//! The sun over the building, the hours it shines on the windows, and the energy a year takes.
use crate::build;
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use serde::Serialize;
use serde_json::{json, Value};

/// id, Korean, English, latitude, longitude, hours from UTC, mean temperature of each month (°C),
/// sun on level ground of each month (kWh/m² a day). Rounded long-term means, good for comparing designs.
type Place = (&'static str, &'static str, &'static str, f64, f64, f64, [f64; 12], [f64; 12]);
pub const PLACES: &[Place] = &[
    ("seoul", "서울", "Seoul", 37.57, 126.98, 9., [-2., 0.7, 6.1, 12.6, 18.2, 22.7, 25.3, 26.1, 21.6, 15., 7.5, 0.2], [2.1, 2.9, 3.9, 4.8, 5.3, 5., 3.9, 4.1, 3.8, 3.2, 2.2, 1.8]),
    ("busan", "부산", "Busan", 35.18, 129.08, 9., [3.6, 5.4, 9.1, 13.8, 17.9, 21., 24.4, 26.1, 22.6, 17.9, 11.9, 5.8], [2.5, 3.2, 4., 4.9, 5.3, 4.8, 4.4, 4.7, 3.8, 3.5, 2.6, 2.3]),
    ("jeju", "제주", "Jeju", 33.5, 126.53, 9., [6.1, 6.8, 9.8, 14.2, 18.3, 21.7, 26.2, 27.2, 23.3, 18.6, 13.3, 8.4], [1.5, 2.4, 3.6, 4.8, 5.4, 4.8, 5., 4.8, 3.8, 3.3, 2.2, 1.5]),
    ("tokyo", "도쿄", "Tokyo", 35.68, 139.77, 9., [5.4, 6.1, 9.4, 14.3, 18.8, 21.9, 25.7, 26.9, 23.3, 18., 12.5, 7.7], [2.5, 3.1, 3.7, 4.5, 4.9, 4.2, 4.4, 4.6, 3.4, 2.9, 2.4, 2.2]),
    ("newyork", "뉴욕", "New York", 40.71, -74.01, -5., [0.9, 2.2, 5.9, 11.9, 17.4, 22.7, 26., 25.2, 21.3, 15.1, 9.1, 3.9], [1.8, 2.6, 3.7, 4.7, 5.6, 6., 6., 5.3, 4.3, 3., 1.9, 1.5]),
    ("london", "런던", "London", 51.51, -0.13, 0., [5.7, 6., 8., 10.5, 13.7, 16.8, 19., 18.7, 16., 12.4, 8.6, 6.1], [0.7, 1.3, 2.4, 3.8, 4.7, 5., 4.9, 4.2, 3., 1.7, 0.9, 0.6]),
    ("singapore", "싱가포르", "Singapore", 1.35, 103.82, 8., [26.8, 27.3, 27.8, 28.2, 28.6, 28.5, 28.2, 28.1, 28., 27.9, 27.2, 26.8], [4.4, 5.1, 5., 4.9, 4.6, 4.5, 4.5, 4.5, 4.5, 4.5, 4., 3.9]),
];

pub fn place(d: &Doc) -> &'static Place {
    let id = d.info.get("place").and_then(Value::as_str).unwrap_or("seoul");
    PLACES.iter().find(|p| p.0 == id).unwrap_or(&PLACES[0])
}

/// Height over the horizon and direction (from north, clockwise) of the sun in degrees.
pub fn sun(lat: f64, lon: f64, zone: f64, day: f64, hour: f64) -> (f64, f64) {
    let g = std::f64::consts::TAU / 365.0 * (day - 1.0 + (hour - 12.0) / 24.0);
    let eq = 229.18 * (0.000075 + 0.001868 * g.cos() - 0.032077 * g.sin() - 0.014615 * (2. * g).cos() - 0.040849 * (2. * g).sin());
    let de = 0.006918 - 0.399912 * g.cos() + 0.070257 * g.sin() - 0.006758 * (2. * g).cos() + 0.000907 * (2. * g).sin() - 0.002697 * (3. * g).cos() + 0.00148 * (3. * g).sin();
    let h = ((hour * 60.0 + eq + 4.0 * lon - 60.0 * zone) / 4.0 - 180.0).to_radians();
    let la = lat.to_radians();
    let up = (la.sin() * de.sin() + la.cos() * de.cos() * h.cos()).clamp(-1., 1.).asin();
    let az = (-de.cos() * h.sin()).atan2(de.sin() * la.cos() - de.cos() * la.sin() * h.cos());
    (up.to_degrees(), az.to_degrees().rem_euclid(360.0))
}

/// Towards the sun in the axes of the model. `info.north`: how far north is turned from up (degrees, clockwise).
pub fn towards(d: &Doc, day: f64, hour: f64) -> (f64, f64, V3) {
    let p = place(d);
    let (up, az) = sun(p.3, p.4, p.5, day, hour);
    let north = d.info.get("north").and_then(Value::as_f64).unwrap_or(0.0);
    let (a, u) = ((az + north).to_radians(), up.to_radians());
    (up, az, [a.sin() * u.cos(), a.cos() * u.cos(), u.sin()])
}

/// Hours of direct sun on each window on a day: (window, hours).
pub fn sunlight(d: &Doc, day: f64) -> Vec<(Id, f64)> {
    let solids: Vec<_> = build::all(d).into_iter().filter(|(i, _)| !matches!(d.elems[i].cat.as_str(), "window" | "door" | "room" | "note" | "asset" | "duct" | "pipe" | "tray" | "ceiling" | "rebar" | "railing")).filter_map(|(i, m)| m.bounds().map(|b| (i, m.all().copied().collect::<Vec<_>>(), b))).collect();
    let sky: Vec<V3> = (0..48).map(|i| towards(d, day, i as f64 * 0.5 + 0.25)).filter(|s| s.0 > 2.0).map(|s| s.2).collect();
    let floors: Vec<&Elem> = d.elems.values().filter(|e| e.cat == "floor").collect();
    let mut out = vec![];
    for e in d.elems.values().filter(|e| e.cat == "window") {
        let Some(w) = e.host.and_then(|h| d.elems.get(&h)).filter(|w| w.path.len() > 1) else { continue };
        let (p, u) = d.track(w).at(d.num(e, "at"));
        // Outside is where there is no floor.
        let reach = d.thickness(w) / 2.0 + 60.0;
        let inside = |q: P2| floors.iter().any(|f| f.level == w.level && contains(&f.path, q));
        let n = if inside(p + u.left() * (reach + 300.0)) { u.left() * -1.0 } else { u.left() };
        let from = at(p + n * reach, d.base(w) + d.num(e, "sill") + d.num(e, "height") / 2.0);
        let mut hours = 0.0;
        for s in sky.iter().filter(|s| s[0] * n.x + s[1] * n.y > 0.02) {
            let hit = solids.iter().filter(|(i, ..)| *i != w.id).any(|(_, tris, (lo, hi))| {
                // First the box, then its triangles.
                let (mut t0, mut t1) = (0.0_f64, f64::MAX);
                for k in 0..3 {
                    if s[k].abs() < 1e-9 {
                        if from[k] < lo[k] || from[k] > hi[k] { return false; }
                        continue;
                    }
                    let (a, b) = ((lo[k] - from[k]) / s[k], (hi[k] - from[k]) / s[k]);
                    (t0, t1) = (t0.max(a.min(b)), t1.min(a.max(b)));
                }
                t0 <= t1 && tris.iter().any(|t| {
                    let (e1, e2) = (sub(t[1], t[0]), sub(t[2], t[0]));
                    let q = cross(*s, e2);
                    let det = dot(e1, q);
                    if det.abs() < 1e-9 { return false; }
                    let v = sub(from, t[0]);
                    let a = dot(v, q) / det;
                    let r = cross(v, e1);
                    let b = dot(*s, r) / det;
                    a >= 0.0 && b >= 0.0 && a + b <= 1.0 && dot(e2, r) / det > 1.0
                })
            });
            hours += if hit { 0.0 } else { 0.5 };
        }
        out.push((e.id, hours));
    }
    out
}

/// Heat a material lets through, W/mK.
pub fn conduct(m: &str) -> f64 {
    match m {
        "insulation" => 0.034, "air" => 0.25, "wood" => 0.14, "board" | "plaster" => 0.25, "brick" => 0.7, "block" => 0.5, "stone" => 2.5, "screed" => 1.2, "glass" => 1.0,
        "carpet" => 0.06, "acoustic" => 0.06, "membrane" => 0.2, "rooftile" | "tile" => 1.0, "grass" => 1.0, "steel" => 50.0, "zinc" | "aluminium" => 110.0, _ => 1.8,
    }
}
/// With the materials the project changed.
pub fn u_of(d: &Doc, t: &EType) -> f64 {
    1.0 / (0.17 + t.layers.iter().map(|l| l.t / 1000.0 / crate::rules::of_material(d, &l.material, "conduct").unwrap_or_else(|| conduct(&l.material)).max(0.001)).sum::<f64>())
}
/// W/m²K of the layers of a type.
pub fn u_value(t: &EType) -> f64 {
    1.0 / (0.17 + t.layers.iter().map(|l| l.t / 1000.0 / conduct(&l.material)).sum::<f64>())
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Energy {
    pub area: f64,
    pub volume: f64,
    /// Watts for each degree: walls, windows, roof, ground, air
    pub losses: [f64; 5],
    /// kWh of each month
    pub heating: Vec<f64>,
    pub cooling: Vec<f64>,
    pub light: f64,
    /// kWh/m² a year
    pub each: f64,
}

/// A month by month balance in the manner of ISO 13790: heat through the skin and by air against
/// sun and people, with the share of the gains that is of use.
pub fn year(d: &Doc) -> Result<Energy, String> {
    let num = |k: &str, v: f64| d.info.get(k).and_then(Value::as_f64).unwrap_or(v);
    let mut r = Energy::default();
    let floors: Vec<&Elem> = d.elems.values().filter(|e| e.cat == "floor").collect();
    let flat = |e: &Elem| (area(&e.path) - build::holes(d, e).iter().map(|h| area(h)).sum::<f64>()) / 1e6;
    let low = floors.iter().map(|e| d.base(e)).fold(f64::MAX, f64::min);
    for e in &floors {
        r.area += flat(e);
        if d.base(e) < low + 100.0 {
            r.losses[3] += flat(e) * d.ty(&e.ty).map_or(0.5, |t| u_of(d, t)).min(1.0) * 0.5;
        }
    }
    if r.area < 1.0 {
        return Err("there are no floors".into());
    }
    let heights: Vec<f64> = d.elems.values().filter(|e| e.cat == "wall").map(|e| d.num(e, "height")).collect();
    r.volume = r.area * (heights.iter().sum::<f64>() / heights.len().max(1) as f64 / 1000.0).clamp(2.4, 8.0);
    let north = num("north", 0.0);
    // Glass by the direction it looks: south, east or west, north.
    let mut glass = [0.0; 3];
    let look = |n: P2| {
        let a = (n.x.atan2(n.y).to_degrees() - north).rem_euclid(360.0);
        if (135.0..225.0).contains(&a) { 0 } else if !(45.0..315.0).contains(&a) { 2 } else { 1 }
    };
    let (uw, gw) = (num("windowU", 1.4), num("windowG", 0.45));
    for e in d.elems.values().filter(|e| e.path.len() > 1) {
        let t = d.track(e);
        let whole = t.len() * d.num(e, "height") / 1e6;
        let u = t.at(t.len() / 2.0).1;
        let mid = t.at(t.len() / 2.0).0;
        let inside = |q: P2| floors.iter().any(|f| f.level == e.level && contains(&f.path, q));
        let n = if inside(mid + u.left() * 900.0) { u.left() * -1.0 } else { u.left() };
        match e.cat.as_str() {
            "wall" if d.flag(e, "exterior") => {
                let mut open = 0.0;
                for o in d.hosted(e.id) {
                    let a = d.num(o, "width") * d.num(o, "height") / 1e6;
                    open += a;
                    if o.cat != "rebar" {
                        r.losses[1] += a * if o.cat == "window" { uw } else { 1.8 };
                    }
                    if o.cat == "window" {
                        glass[look(n)] += a * 0.8;
                    }
                }
                r.losses[0] += (whole - open).max(0.0) * d.ty(&e.ty).map_or(0.5, |t| u_of(d, t));
            }
            "curtain" => {
                r.losses[1] += whole * uw * 1.15;
                glass[look(n)] += whole * 0.85;
            }
            "roof" => r.losses[2] += flat(e) * d.ty(&e.ty).map_or(0.3, |t| u_of(d, t)),
            _ => {}
        }
    }
    r.losses[4] = 0.33 * num("airChange", 0.5) * r.volume;
    let loss: f64 = r.losses.iter().sum();
    let (warm, cool, people) = (num("heatTo", 20.0), num("coolTo", 26.0), num("gains", 5.0));
    let p = place(d);
    // Hours the building keeps its heat: 165 kJ/m²K, a medium weight.
    let keep = 165_000.0 * r.area / 3600.0 / loss.max(1.0);
    let k = 1.0 + keep / 15.0;
    let used = |g: f64| if (g - 1.0).abs() < 1e-6 { k / (k + 1.0) } else { (1.0 - g.powf(k)) / (1.0 - g.powf(k + 1.0)) };
    for m in 0..12 {
        let days = [31., 28., 31., 30., 31., 30., 31., 31., 30., 31., 30., 31.][m];
        let season = (std::f64::consts::TAU * m as f64 / 12.0).cos() * if p.3 < 0.0 { -1.0 } else { 1.0 } * (p.3.abs() / 45.0).min(1.0);
        // A wall sees less than the ground, a south wall more in winter.
        let share = [0.62 + 0.3 * season, 0.52, 0.32 - 0.06 * season];
        let sun: f64 = (0..3).map(|i| glass[i] * share[i]).sum::<f64>() * gw * 0.75 * p.7[m] * days;
        let gain = sun + people * r.area * days * 24.0 / 1000.0;
        let out = |to: f64| loss * (to - p.6[m]) * days * 24.0 / 1000.0;
        let (h, c) = (out(warm), out(cool));
        r.heating.push(if h <= 0.0 { 0.0 } else { (h - used(gain / h) * gain).max(0.0) });
        r.cooling.push(if c <= 0.0 { gain - c } else { (gain - used(c / gain.max(1.0)) * c).max(0.0) });
    }
    r.light = r.area * num("lightHours", 1800.0) * num("lightPower", 6.0) / 1000.0;
    r.each = (r.heating.iter().sum::<f64>() + r.cooling.iter().sum::<f64>() + r.light) / r.area;
    Ok(r)
}

pub fn places() -> Value {
    PLACES.iter().map(|p| json!({"id": p.0, "ko": p.1, "en": p.2, "lat": p.3, "lon": p.4})).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sun_stands_where_it_should() {
        // Seoul at noon by the sun: 90 - 37.57 ± 23.44.
        for (day, want) in [(172., 75.87), (355., 28.99)] {
            let best = (0..240).map(|i| sun(37.57, 126.98, 9., day, i as f64 / 10.)).max_by(|a, b| a.0.total_cmp(&b.0)).unwrap();
            assert!((best.0 - want).abs() < 0.3 && (best.1 - 180.).abs() < 3.0, "{best:?}");
        }
        let (up, az) = sun(37.57, 126.98, 9., 80., 9.);
        assert!(up > 20. && az > 100. && az < 140., "{up} {az}");
    }

    #[test]
    fn energy_and_sun_on_windows() {
        let mut d = Doc::default();
        let c = [(0., 0.), (10000., 0.), (10000., 8000.), (0., 8000.)].map(|p| p2(p.0, p.1));
        let mut put = |cat: &str, ty: &str, path: Vec<P2>, host: Option<Id>, p: Value| d.add(Elem { cat: cat.into(), ty: ty.into(), level: 1, path, host, p: p.as_object().cloned().unwrap(), ..Default::default() });
        put("floor", "f-conc", c.to_vec(), None, json!({}));
        put("roof", "r-flat", c.to_vec(), None, json!({"offset": 3000}));
        let w: Vec<Id> = (0..4).map(|i| put("wall", "w-ext", vec![c[i], c[(i + 1) % 4]], None, json!({"flip": true}))).collect();
        let south = put("window", "n-tall", vec![], Some(w[0]), json!({"at": 5000}));
        let north = put("window", "n-tall", vec![], Some(w[2]), json!({"at": 5000}));
        let cold = year(&d).unwrap();
        assert!((cold.area - 80.).abs() < 1e-9);
        assert!(cold.heating[0] > cold.heating[3] && cold.heating[6] == 0. && cold.cooling[7] > cold.cooling[0]);
        assert!(cold.each > 20. && cold.each < 300., "{cold:?}");
        let hours = |d: &Doc| sunlight(d, 355.).into_iter().collect::<std::collections::BTreeMap<_, _>>();
        let h = hours(&d);
        assert!(h[&south] > 8. && h[&north] == 0., "{h:?}");
        // A tall building close by to the south takes the winter sun.
        d.add(Elem { cat: "mass".into(), ty: "m-mass".into(), level: 1, path: rect(p2(5000., -8000.), 60000., 4000., 0.), p: json!({"height": 40000}).as_object().unwrap().clone(), ..Default::default() });
        assert!(hours(&d)[&south] < 1.);
        d.info.insert("place".into(), json!("singapore"));
        let hot = year(&d).unwrap();
        assert!(hot.heating.iter().sum::<f64>() < 1. && hot.cooling.iter().sum::<f64>() > cold.cooling.iter().sum::<f64>());
        assert!((u_value(d.ty("w-ext").unwrap()) - 0.41).abs() < 0.05);
    }
}
