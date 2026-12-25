//! The sun over the building, the hours it shines on the windows, and the energy a year takes
//! (`thermal` works the hours out, `weather` brings them).
use crate::check::Issue;
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use crate::shade::Shade;
use crate::thermal::{self, Flow, ZoneYear};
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
    let p = crate::weather::site(d);
    let (up, az) = sun(p.lat, p.lon, p.zone, day, hour);
    let north = d.info.get("north").and_then(Value::as_f64).unwrap_or(0.0);
    let (a, u) = ((az + north).to_radians(), up.to_radians());
    (up, az, [a.sin() * u.cos(), a.cos() * u.cos(), u.sin()])
}

/// Hours of direct sun on each window on a day: (window, hours).
pub fn sunlight(d: &Doc, day: f64) -> Vec<(Id, f64)> {
    let shade = Shade::new(d);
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
        let hours = sky.iter().filter(|s| s[0] * n.x + s[1] * n.y > 0.02 && !shade.blocked(from, **s, w.id)).count() as f64 * 0.5;
        out.push((e.id, hours));
    }
    for e in d.elems.values().filter(|e| matches!(e.cat.as_str(), "skylight" | "dormer")) {
        let Some((p, up, slope, top)) = crate::roofs::seat(d, e) else { continue };
        let (n, from) = if e.cat == "dormer" { ([-up.x, -up.y, 0.0], at(p - up * 60.0, top + d.num(e, "height") / 2.0)) } else { ([-up.x * slope, -up.y * slope, 1.0], at(p, top + d.num(e, "curb") + 120.0)) };
        out.push((e.id, sky.iter().filter(|s| dot(**s, n) > 0.02 && !shade.blocked(from, **s, e.id)).count() as f64 * 0.5));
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
    /// The part of the cooling that takes water out of the air
    pub drying: f64,
    pub light: f64,
    /// kWh/m² a year
    pub each: f64,
    /// Where the heat of the rooms comes from and goes to in a year, kWh
    pub flow: Flow,
    pub zones: Vec<ZoneYear>,
    pub issues: Vec<Issue>,
    /// The weather it was worked out with
    pub weather: Value,
}

/// The year hour by hour, every room by itself, with the shadows of the building and its neighbours.
pub fn year(d: &Doc) -> Result<Energy, String> {
    let house = thermal::house(d, false)?;
    let mut r = total(d, &house, true);
    r.issues = issues(d, &house, &r);
    r.weather = crate::weather::about(d);
    Ok(r)
}

/// The same hours with one zone for each storey and use, and without shadows: for comparing many buildings.
pub fn rough(d: &Doc) -> Result<Energy, String> {
    Ok(total(d, &thermal::house(d, true)?, false))
}

fn total(d: &Doc, house: &thermal::House, sized: bool) -> Energy {
    let y = house.run(d, sized);
    let l = house.steady;
    let all = y.heating.iter().sum::<f64>() + y.cooling.iter().sum::<f64>() + y.lights;
    Energy { area: house.area, volume: house.volume(), losses: [l[0], l[1], l[2], l[3], house.breathes()], heating: y.heating.to_vec(), cooling: y.cooling.to_vec(), drying: y.drying, light: y.lights, each: all / house.area, flow: y.flow, zones: y.zones, issues: vec![], weather: Value::Null }
}

/// The most heat a part may let through where the project stands, W/m²K: wall, roof, floor on the
/// ground, window; for homes and for the rest (energy saving standard for buildings, Korea).
fn limits(d: &Doc) -> Option<[(f64, f64); 4]> {
    if d.weather.is_some() {
        return None;
    }
    Some(match place(d).0 {
        "seoul" => [(0.17, 0.24), (0.15, 0.15), (0.17, 0.17), (1.0, 1.5)],
        "busan" => [(0.22, 0.32), (0.18, 0.18), (0.22, 0.22), (1.2, 1.8)],
        "jeju" => [(0.29, 0.41), (0.25, 0.25), (0.29, 0.29), (1.6, 2.2)],
        _ => return None,
    })
}

/// Are most of its rooms lived in?
fn is_home(d: &Doc) -> bool {
    let area = |home: bool| d.elems.values().filter(|e| e.cat == "room" && (thermal::usage(d.text(e, "name")).0 == thermal::Use::Home) == home).map(|e| crate::geom::area(&e.path)).sum::<f64>();
    area(true) > area(false)
}

/// Thicker insulation in the types of outside walls and roofs that let more heat through than they
/// may, and better glass. Returns how many changed; there is nothing to do where no limits are known.
pub fn insulate(d: &mut Doc) -> usize {
    let Some(l) = limits(d) else { return 0 };
    let home = is_home(d);
    let used: std::collections::BTreeSet<String> = d.elems.values().filter(|e| matches!(e.cat.as_str(), "wall" | "roof")).map(|e| e.ty.clone()).collect();
    let mut done = 0;
    for i in 0..d.types.len() {
        let t = &d.types[i];
        let k = match t.cat.as_str() { "wall" if t.p.get("exterior") == Some(&json!(true)) => 0, "roof" => 1, _ => continue };
        let Some(j) = t.layers.iter().position(|l| l.material == "insulation").filter(|_| used.contains(&t.id)) else { continue };
        let (u, most) = (u_of(d, t), if home { l[k].0 } else { l[k].1 });
        if u > most {
            let own = crate::rules::of_material(d, "insulation", "conduct").unwrap_or_else(|| conduct("insulation"));
            let thick = ((t.layers[j].t + (1.0 / most - 1.0 / u) * own * 1000.0) / 10.0).ceil() * 10.0;
            crate::size::layer(&mut d.types[i], j, thick);
            done += 1;
        }
    }
    // Better glass, when there is any.
    let most = if home { l[3].0 } else { l[3].1 };
    if d.info.get("windowU").and_then(Value::as_f64).unwrap_or(1.4) > most && d.elems.values().any(|e| matches!(e.cat.as_str(), "window" | "curtain")) {
        d.info.insert("windowU".into(), json!(most));
        done += 1;
    }
    done
}

fn issues(d: &Doc, house: &thermal::House, r: &Energy) -> Vec<Issue> {
    let mut out: Vec<Issue> = vec![];
    let mut say = |level, rule, ids: Vec<Id>, value: f64| out.push(Issue { level, rule, ids, value });
    house.bare.iter().for_each(|i| say("warning", "open-top", vec![*i], 0.0));
    for z in r.zones.iter().filter(|z| z.id.is_some()) {
        let id = vec![z.id.unwrap()];
        if z.hot > 150.0 {
            say("warning", "too-hot", id.clone(), z.hot);
        }
        if z.cold > 150.0 {
            say("warning", "too-cold", id.clone(), z.cold);
        }
        if z.wet > 100.0 {
            say("warning", "wet-glass", id.clone(), z.wet);
        }
        if z.cool_peak > z.area * 300.0 && z.area > 4.0 {
            say("hint", "much-sun", id, z.cool_peak / z.area);
        }
    }
    out.extend(envelope(d));
    out
}

/// Types of outside walls and roofs, and windows, that let more heat through than they may.
pub fn envelope(d: &Doc) -> Vec<Issue> {
    let mut out: Vec<Issue> = vec![];
    let mut say = |level, rule, ids: Vec<Id>, value: f64| out.push(Issue { level, rule, ids, value });
    if let Some(l) = limits(d) {
        let home = is_home(d);
        let most = |p: (f64, f64)| if home { p.0 } else { p.1 };
        for t in &d.types {
            let k = match t.cat.as_str() { "wall" if t.p.get("exterior") == Some(&json!(true)) && !t.layers.is_empty() => 0, "roof" => 1, _ => continue };
            let u = u_of(d, t);
            if u > most(l[k]) * 1.02 {
                let ids: Vec<Id> = d.elems.values().filter(|e| e.ty == t.id && (k == 1 || d.flag(e, "exterior"))).map(|e| e.id).collect();
                if !ids.is_empty() {
                    say("hint", "thin-insulation", ids, u);
                }
            }
        }
        let u = d.info.get("windowU").and_then(Value::as_f64).unwrap_or(1.4);
        let glass: Vec<Id> = d.elems.values().filter(|e| matches!(e.cat.as_str(), "window" | "curtain" | "skylight")).map(|e| e.id).collect();
        if u > most(l[3]) * 1.02 && !glass.is_empty() {
            say("hint", "window-u", glass, u);
        }
    }
    out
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
        assert!(cold.issues.iter().any(|i| i.rule == "thin-insulation"));
        // The quick way stays near the full one.
        assert!((rough(&d).unwrap().each / cold.each - 1.).abs() < 0.25);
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
