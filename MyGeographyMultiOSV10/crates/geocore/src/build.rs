//! What people (or an AI) put on the land themselves: buildings of a few plain shapes that can be
//! stacked, and hills, craters and hollows that change the heights.
use crate::buildings::House;
use crate::raster::Grid;
use crate::synth::hills;
use serde_json::{json, Value};
use std::f64::consts::{PI, TAU};

pub const SHAPES: [&str; 9] = ["box", "round", "hexagon", "octagon", "triangle", "l", "u", "cross", "ring"];
pub const RELIEF: [&str; 7] = ["hill", "cone", "crater", "ridge", "plateau", "basin", "level"];
pub const MOST_HOUSES: usize = 600;
pub const MOST_RELIEF: usize = 80;

/// The outline of a shape one metre wide and deep, clockwise with north up, then its yards.
fn outline(shape: &str) -> Vec<Vec<[f64; 2]>> {
    let even = |n: usize, r: f64, turn: f64| (0..n).map(|i| { let a = turn - i as f64 * TAU / n as f64; [r * a.cos(), r * a.sin()] }).collect::<Vec<_>>();
    match shape {
        "round" => vec![even(32, 0.5, 0.0)],
        "hexagon" => vec![even(6, 0.5, 0.0)],
        "octagon" => vec![even(8, 0.5 / (PI / 8.0).cos(), PI / 8.0)],
        "triangle" => vec![vec![[-0.5, -0.5], [0.0, 0.5], [0.5, -0.5]]],
        "l" => vec![vec![[-0.5, -0.5], [-0.5, 0.5], [-0.1, 0.5], [-0.1, -0.1], [0.5, -0.1], [0.5, -0.5]]],
        "u" => vec![vec![[-0.5, -0.5], [-0.5, 0.5], [-0.17, 0.5], [-0.17, -0.1], [0.17, -0.1], [0.17, 0.5], [0.5, 0.5], [0.5, -0.5]]],
        "cross" => vec![vec![[-0.18, -0.5], [-0.18, -0.18], [-0.5, -0.18], [-0.5, 0.18], [-0.18, 0.18], [-0.18, 0.5], [0.18, 0.5], [0.18, 0.18], [0.5, 0.18], [0.5, -0.18], [0.18, -0.18], [0.18, -0.5]]],
        "ring" => vec![even(40, 0.5, 0.0), even(40, 0.32, 0.0).into_iter().rev().collect()],
        _ => vec![vec![[-0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [0.5, -0.5]]],
    }
}

fn n(v: &Value, k: &str, usual: f64, lo: f64, hi: f64) -> f64 {
    v[k].as_f64().filter(|x| x.is_finite()).unwrap_or(usual).clamp(lo, hi)
}
/// "#rrggbb" → 0…1 each.
pub fn colour(t: &str) -> Option<[f32; 3]> {
    let v = t.strip_prefix('#').filter(|h| h.len() == 6).and_then(|h| u32::from_str_radix(h, 16).ok())?;
    Some([16, 8, 0].map(|s| (v >> s & 255) as f32 / 255.0))
}

/// The buildings that stand on the grid. Each: lon, lat, w, d, h, from, turn (clockwise), shape,
/// taper (the roof against the foot), color.
pub fn houses(g: &Grid, list: &Value) -> Vec<House> {
    let mut out = vec![];
    for b in list.as_array().into_iter().flatten().take(MOST_HOUSES) {
        let (Some(lon), Some(lat)) = (b["lon"].as_f64(), b["lat"].as_f64()) else { continue };
        let at = g.region.to_xy(lon, lat);
        let (w, d, h) = (n(b, "w", 30.0, 1.0, 5000.0), n(b, "d", 30.0, 1.0, 5000.0), n(b, "h", 20.0, 1.0, 3000.0));
        let (s, c) = n(b, "turn", 0.0, -3600.0, 3600.0).to_radians().sin_cos();
        let rings: Vec<Vec<[f64; 2]>> = outline(b["shape"].as_str().unwrap_or("box")).into_iter().map(|r| r.into_iter().map(|p| { let (x, y) = (p[0] * w, p[1] * d); [at[0] + x * c + y * s, at[1] - x * s + y * c] }).collect()).collect();
        if !rings[0].iter().all(|p| g.inside(p[0], p[1])) {
            continue;
        }
        let from = n(b, "from", 0.0, 0.0, 3000.0);
        out.push(House { rings, height: from + h, from, colour: b["color"].as_str().and_then(colour), taper: n(b, "taper", 1.0, 0.02, 2.0), middle: Some(at), plain: false, ..House::default() });
    }
    out
}

pub fn within(r: &[[f64; 2]], p: [f64; 2]) -> bool {
    (0..r.len()).filter(|i| { let (a, b) = (r[*i], r[(i + 1) % r.len()]); (a[1] > p[1]) != (b[1] > p[1]) && p[0] < a[0] + (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) }).count() % 2 == 1
}
/// Houses of the map make room for the new ones.
pub fn clear(list: &mut Vec<House>) {
    let (own, mut real): (Vec<House>, Vec<House>) = std::mem::take(list).into_iter().partition(|h| h.middle.is_some());
    let meets = |h: &House| {
        let r = &h.rings[0];
        let m = r.iter().fold([0.0, 0.0], |a, p| [a[0] + p[0] / r.len() as f64, a[1] + p[1] / r.len() as f64]);
        own.iter().filter(|o| o.from < 1.0).any(|o| within(&o.rings[0], m) || o.middle.is_some_and(|c| within(r, c)) || r.iter().any(|p| within(&o.rings[0], *p)))
    };
    // A building goes with all its parts.
    let gone: std::collections::HashSet<u64> = real.iter().filter(|h| h.group != 0 && meets(h)).map(|h| h.group).collect();
    real.retain(|h| !gone.contains(&h.group) && !meets(h));
    real.extend(own);
    *list = real;
}

/// Changes the heights. Each: kind, lon, lat, r (to where it ends), h, length and turn (drawn out
/// along a line), rough (0…1).
pub fn relief(g: &mut Grid, list: &Value) {
    for (k, f) in list.as_array().into_iter().flatten().take(MOST_RELIEF).enumerate() {
        let (Some(lon), Some(lat)) = (f["lon"].as_f64(), f["lat"].as_f64()) else { continue };
        let kind = f["kind"].as_str().unwrap_or("hill");
        let [cx, cy] = g.region.to_xy(lon, lat);
        let (r, h) = (n(f, "r", 500.0, 5.0, 300_000.0), n(f, "h", 100.0, 0.0, 9000.0));
        let half = n(f, "length", 0.0, 0.0, 600_000.0) / 2.0;
        let rough = n(f, "rough", 0.35, 0.0, 1.0);
        let (s, c) = n(f, "turn", 0.0, -3600.0, 3600.0).to_radians().sin_cos();
        let base = g.at(cx, cy);
        for j in 0..g.ny {
            for i in 0..g.nx {
                let [x, y] = g.xy(i, j);
                let (x, y) = (x - cx, y - cy);
                // Along the line and across it; the line points north and turns clockwise.
                let (along, across) = (x * s + y * c, x * c - y * s);
                let d = (along.abs() - half).max(0.0).hypot(across);
                if d >= r * 1.3 {
                    continue;
                }
                let (u, v) = (x / r * 2.2 + 11.0 * k as f64, y / r * 2.2 - 7.0);
                // Nature draws no circles: the edge wanders and the slopes are broken.
                let t = (d / r * (1.0 + 0.45 * rough * hills(u * 0.7, v * 0.7, 3, 31 + k as u64))).max(0.0);
                let fine = rough * hills(u * 2.0, v * 2.0, 5, 77 + k as u64);
                if t >= 1.0 {
                    continue;
                }
                let z = &mut g.z[j * g.nx + i];
                let was = f64::from(*z);
                let soft = |a: f64, b: f64| { let q = ((t - a) / (b - a)).clamp(0.0, 1.0); q * q * (3.0 - 2.0 * q) };
                let bell = 0.5 + 0.5 * (PI * t).cos();
                *z = match kind {
                    "cone" => was + h * ((1.0 - t) + fine * 0.35 * (1.0 - t)),
                    "ridge" => was + h * ((1.0 - t).powf(1.25) * (1.0 + fine * 0.7)),
                    "crater" => {
                        let rim = 0.24;
                        let out = ((1.0 - t) / (1.0 - rim)).clamp(0.0, 1.0).powf(1.35);
                        let hole = if t < rim { 0.45 * (1.0 - (t / rim).powi(2)) } else { 0.0 };
                        was + h * (out.min(1.0) - hole + fine * 0.25 * out)
                    }
                    "plateau" => was + h * (1.0 - soft(0.72, 1.0)) * (1.0 + fine * 0.06),
                    "basin" => was - h * bell * (1.0 + fine * 0.2),
                    "level" => { let k = 1.0 - soft(0.85, 1.0); was * (1.0 - k) + (base + h) * k }
                    _ => was + h * bell * (1.0 + fine * 0.45),
                } as f32;
            }
        }
    }
}

/// Land without the heights of a service: level ground, or the floor of a sea whose water is at 0.
pub fn blank(region: crate::geo::Region, nx: usize, ny: usize, ground: &str) -> Grid {
    let sea = ground == "sea";
    let z = (0..nx * ny).map(|k| if sea { let (x, y) = ((k % nx) as f64 / nx as f64 * 6.0, (k / nx) as f64 / ny as f64 * 6.0); (-40.0 + 12.0 * hills(x, y, 3, 5)) as f32 } else { 2.0 }).collect();
    Grid { region, nx, ny, z }
}
/// The lists for the page.
pub fn kinds() -> Value {
    json!({ "shapes": SHAPES, "relief": RELIEF })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::buildings::{mesh, tops, WIDE};
    use crate::geo::Region;

    fn flat() -> Grid {
        blank(Region { lon: 127.0, lat: 37.5, w: 2000.0, h: 2000.0 }, 201, 201, "flat")
    }
    #[test]
    fn every_shape_closes_and_looks_outward() {
        let g = flat();
        for s in SHAPES {
            let l = houses(&g, &json!([{ "lon": 127.0, "lat": 37.5, "w": 100, "d": 60, "h": 80, "turn": 30, "shape": s, "color": "#ff0000" }]));
            assert_eq!(l.len(), 1, "{s}");
            let (v, t) = mesh(&g, &l);
            // The middle of each wall moved outward leaves the outline.
            for w in v.chunks(WIDE * 4).filter(|w| w.len() == WIDE * 4 && (w[4] != 0.0 || w[5] != 0.0)) {
                let p = [f64::from(w[0] + w[WIDE]) / 2.0 + f64::from(w[4]) * 0.2, f64::from(w[1] + w[WIDE + 1]) / 2.0 + f64::from(w[5]) * 0.2];
                let inside = within(&l[0].rings[0], p) && !l[0].rings.get(1).is_some_and(|r| within(r, p));
                assert!(!inside, "{s}: a wall looks inward");
            }
            assert!(t.len() > 20 && v.chunks(WIDE).map(|c| c[2] + c[3]).fold(0.0, f32::max) == 82.0, "{s}");
        }
    }
    #[test]
    fn towers_stack_and_taper_on_a_slope() {
        let mut g = flat();
        for k in 0..g.z.len() { g.z[k] = (k % 201) as f32; }
        let l = houses(&g, &json!([{ "lon": 127.0, "lat": 37.5, "w": 100, "d": 100, "h": 50 }, { "lon": 127.0, "lat": 37.5, "w": 40, "d": 40, "h": 100, "from": 50, "taper": 0.1 }]));
        let (v, _) = mesh(&g, &l);
        let top = v.chunks(WIDE).map(|c| c[2] + c[3]).fold(0.0, f32::max);
        assert!((top - 250.0).abs() < 0.5, "{top}");
        // The upper part begins where the lower one ends.
        let foot = v.chunks(WIDE).filter(|c| c[0].abs() < 21.0 && c[1].abs() < 21.0).map(|c| c[2] + c[3]).fold(f32::MAX, f32::min);
        assert!((foot - 150.0).abs() < 0.5, "{foot}");
        let (t, _) = tops(&g, &l);
        let (mid, side) = (t[100 * 201 + 100], t[100 * 201 + 101]);
        assert!(mid > 240.0 && side < mid - 20.0, "{mid} {side}");
    }
    #[test]
    fn what_stood_there_gives_way() {
        let g = flat();
        let mut l = houses(&g, &json!([{ "lon": 127.0, "lat": 37.5, "w": 100, "d": 100, "h": 50 }]));
        let real = |x: f64| House { rings: vec![vec![[x, 0.0], [x, 10.0], [x + 10.0, 10.0], [x + 10.0, 0.0]]], height: 9.0, from: 0.0, colour: None, taper: 1.0, middle: None, plain: false, ..House::default() };
        l.extend([real(20.0), real(45.0), real(70.0)]);
        clear(&mut l);
        assert_eq!(l.len(), 2);
    }
    #[test]
    fn land_is_raised_and_dug() {
        for (kind, lo, hi) in [("hill", 250.0, 400.0), ("cone", 250.0, 400.0), ("crater", 180.0, 360.0), ("plateau", 280.0, 320.0), ("ridge", 220.0, 420.0), ("basin", -360.0, -240.0), ("level", 299.0, 303.0)] {
            let mut g = flat();
            relief(&mut g, &json!([{ "kind": kind, "lon": 127.0, "lat": 37.5, "r": 600, "h": 300 }]));
            let r = g.range();
            let v = f64::from(if kind == "basin" { r[0] } else { r[1] });
            assert!(v > lo && v < hi, "{kind}: {v}");
            assert!((g.at(-950.0, 950.0) - 2.0).abs() < 0.01, "{kind} reaches too far");
        }
        let mut g = flat();
        relief(&mut g, &json!([{ "kind": "crater", "lon": 127.0, "lat": 37.5, "r": 900, "h": 300, "rough": 0 }]));
        assert!(g.at(0.0, 0.0) + 80.0 < g.at(216.0, 0.0), "no hole");
        let mut g = flat();
        relief(&mut g, &json!([{ "kind": "ridge", "lon": 127.0, "lat": 37.5, "r": 200, "h": 300, "length": 1200, "turn": 90, "rough": 0 }]));
        assert!(g.at(500.0, 0.0) > 290.0 && g.at(0.0, 500.0) < 3.0, "it runs the wrong way");
        assert!(blank(Region { lon: 0.0, lat: 0.0, w: 1000.0, h: 1000.0 }, 50, 50, "sea").range()[1] < 0.0);
    }
}
