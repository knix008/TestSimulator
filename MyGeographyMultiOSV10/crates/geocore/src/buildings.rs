//! Houses from vector tiles: outlines raised to their height on the land, and the same houses
//! printed onto the grid that throws the shadows. And the names of places and peaks.
use crate::geo::from_map;
use crate::mvt::{self, Feature};
use crate::raster::Grid;
use crate::R;
use serde_json::{json, Value};

pub struct House {
    /// The outer ring first, then yards; metres from the middle.
    pub rings: Vec<Vec<[f64; 2]>>,
    pub height: f64,
    pub from: f64,
    pub colour: Option<[f32; 3]>,
}

/// Seven numbers for a corner: east, north, the ground below, height above it, and where the
/// wall looks (east, north; 0, 0 on a roof), and the colour packed into one.
pub const WIDE: usize = 7;

fn cut(ring: &[[f64; 2]]) -> Vec<[f64; 2]> {
    // Each tile holds a little of its neighbours: keep what is inside.
    let mut p = ring.to_vec();
    for side in 0..4 {
        let axis = side / 2;
        let (limit, sign) = if side % 2 == 0 { (0.0, 1.0) } else { (1.0, -1.0) };
        let d = |q: &[f64; 2]| (q[axis] - limit) * sign;
        let mut out = vec![];
        for i in 0..p.len() {
            let (a, b) = (p[i], p[(i + 1) % p.len()]);
            let (da, db) = (d(&a), d(&b));
            if da >= 0.0 {
                out.push(a);
            }
            if (da > 0.0 && db < 0.0) || (da < 0.0 && db > 0.0) {
                let t = da / (da - db);
                out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            }
        }
        p = out;
    }
    p
}
fn twice_area(r: &[[f64; 2]]) -> f64 {
    (0..r.len()).map(|i| { let (a, b) = (r[i], r[(i + 1) % r.len()]); a[0] * b[1] - b[0] * a[1] }).sum()
}
fn colour(t: &str) -> Option<[f32; 3]> {
    let h = t.strip_prefix('#')?;
    let long = if h.len() == 3 { h.chars().flat_map(|c| [c, c]).collect() } else { h.to_string() };
    let v = u32::from_str_radix(&long, 16).ok().filter(|_| long.len() == 6)?;
    Some([(v >> 16 & 255) as f32 / 255.0, (v >> 8 & 255) as f32 / 255.0, (v & 255) as f32 / 255.0])
}

/// The houses of one tile that stand on the grid.
pub fn houses(g: &Grid, z: u32, x: i64, y: i64, bytes: &[u8]) -> R<Vec<House>> {
    let n = f64::from(1u32 << z);
    let mut out = vec![];
    for (_, f) in mvt::read(bytes, &["building"])? {
        if f.kind != 3 || f.yes("hide_3d") {
            continue;
        }
        let (height, from) = (f.number("render_height").unwrap_or(5.0).clamp(1.0, 1000.0), f.number("render_min_height").unwrap_or(0.0).max(0.0));
        let tint = f.text("colour").and_then(colour);
        // Outer rings turn one way, yards the other.
        let mut now: Option<House> = None;
        for part in &f.parts {
            let sign = twice_area(part);
            let p = cut(part);
            if p.len() < 3 {
                if sign > 0.0 { out.extend(now.take()) }
                continue;
            }
            let ring: Vec<[f64; 2]> = p.iter().map(|q| { let [lon, lat] = from_map((x as f64 + q[0]) / n, (y as f64 + q[1]) / n); g.region.to_xy(lon, lat) }).collect();
            if sign > 0.0 {
                out.extend(now.take());
                now = ring.iter().all(|q| g.inside(q[0], q[1])).then(|| House { rings: vec![ring], height, from: from.min(height), colour: tint });
            } else if let Some(h) = &mut now {
                h.rings.push(ring);
            }
        }
        out.extend(now);
    }
    Ok(out)
}

/// Corners and triangles of all houses.
pub fn mesh(g: &Grid, list: &[House]) -> (Vec<f32>, Vec<u32>) {
    let (mut v, mut t) = (Vec::new(), Vec::new());
    for h in list {
        let ground: Vec<f64> = h.rings[0].iter().map(|p| g.at(p[0], p[1])).collect();
        let low = ground.iter().copied().fold(f64::MAX, f64::min);
        let mean = ground.iter().sum::<f64>() / ground.len() as f64;
        // The roof is level; the walls reach into the slope.
        let (base, top) = (low, mean - low + h.height);
        let foot = if h.from > 0.0 { mean - low + h.from } else { -0.5 };
        let c = h.colour.unwrap_or([0.86, 0.85, 0.83]);
        let packed = (c[0] * 255.0).round() * 65536.0 + (c[1] * 255.0).round() * 256.0 + (c[2] * 255.0).round();
        let mut next = (v.len() / WIDE) as u32;
        let mut put = |p: [f64; 2], a: f64, n: [f64; 2]| { v.extend([p[0] as f32, p[1] as f32, base as f32, a as f32, n[0] as f32, n[1] as f32, packed]); };
        for r in &h.rings {
            for i in 0..r.len() {
                let (a, b) = (r[i], r[(i + 1) % r.len()]);
                let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
                let l = dx.hypot(dy);
                if l < 1e-3 {
                    continue;
                }
                // Rings come clockwise as seen with north up: the outside is on the left.
                let n = [-dy / l, dx / l];
                for (p, z) in [(a, foot), (b, foot), (b, top), (a, top)] {
                    put(p, z, n);
                }
                t.extend([0, 1, 2, 0, 2, 3].map(|k| next + k));
                next += 4;
            }
        }
        let flat: Vec<f64> = h.rings.iter().flatten().flatten().copied().collect();
        let holes: Vec<usize> = h.rings.iter().scan(0, |s, r| { *s += r.len(); Some(*s) }).take(h.rings.len() - 1).collect();
        if let Ok(roof) = earcutr::earcut(&flat, &holes, 2) {
            for r in h.rings.iter().flatten() {
                put(*r, top, [0.0, 0.0]);
            }
            t.extend(roof.iter().map(|k| next + *k as u32));
        }
    }
    (v, t)
}

/// The land with the houses on it.
pub fn tops(g: &Grid, list: &[House]) -> Vec<f32> {
    let mut out = g.z.clone();
    for h in list {
        let pts: Vec<Vec<[f64; 2]>> = h.rings.iter().map(|r| r.iter().map(|p| g.place(p[0], p[1])).collect()).collect();
        let (mut y0, mut y1) = (f64::MAX, f64::MIN);
        for p in &pts[0] {
            y0 = y0.min(p[1]);
            y1 = y1.max(p[1]);
        }
        let mean = h.rings[0].iter().map(|p| g.at(p[0], p[1])).sum::<f64>() / h.rings[0].len() as f64;
        let top = (mean + h.height) as f32;
        for j in y0.ceil().max(0.0) as usize..=(y1.floor().max(0.0) as usize).min(g.ny - 1) {
            let y = j as f64;
            let mut xs: Vec<f64> = vec![];
            for r in &pts {
                for i in 0..r.len() {
                    let (a, b) = (r[i], r[(i + 1) % r.len()]);
                    if (a[1] <= y) != (b[1] <= y) {
                        xs.push(a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]));
                    }
                }
            }
            xs.sort_by(f64::total_cmp);
            for s in xs.chunks_exact(2) {
                for i in s[0].ceil().max(0.0) as usize..=(s[1].floor().max(-1.0) as isize).min(g.nx as isize - 1).max(-1) as usize {
                    if i >= g.nx {
                        break;
                    }
                    let k = j * g.nx + i;
                    out[k] = out[k].max(top);
                }
            }
        }
    }
    out
}

/// Names on the grid: what, name (local, Latin), place, height where it is known, and a rank (small first).
pub fn names(g: &Grid, z: u32, x: i64, y: i64, bytes: &[u8]) -> R<Vec<Value>> {
    let n = f64::from(1u32 << z);
    let mut out = vec![];
    for (layer, f) in mvt::read(bytes, &["place", "mountain_peak", "water_name", "aerodrome_label"])? {
        let Some(p) = f.parts.first().and_then(|p| p.get(p.len() / 2)) else { continue };
        if !(0.0..1.0).contains(&p[0]) || !(0.0..1.0).contains(&p[1]) {
            continue;
        }
        let [lon, lat] = from_map((x as f64 + p[0]) / n, (y as f64 + p[1]) / n);
        let [a, b] = g.region.to_xy(lon, lat);
        let Some(name) = f.text("name") else { continue };
        if !g.inside(a, b) {
            continue;
        }
        let what = match layer.as_str() { "place" => f.text("class").unwrap_or("place"), "mountain_peak" => "peak", "water_name" => "water", _ => "airport" };
        out.push(json!({ "what": what, "name": name, "ko": f.text("name:ko"), "en": f.text("name:en").or(f.text("name_en")).or(f.text("name:latin")), "lon": lon, "lat": lat, "x": a, "y": b, "z": g.at(a, b), "ele": f.number("ele"), "rank": rank(what, &f) }));
    }
    Ok(out)
}
fn rank(what: &str, f: &Feature) -> f64 {
    let class = match what {
        "continent" | "country" => 0.0,
        "state" | "province" => 1.0,
        "city" => 2.0,
        "peak" => 3.0,
        "town" | "airport" | "island" => 4.0,
        "water" | "village" => 6.0,
        "suburb" | "quarter" | "borough" => 8.0,
        _ => 10.0,
    };
    class + f.number("rank").unwrap_or(10.0).min(30.0) / 10.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geo::{to_map, Region};
    use crate::mvt::V;

    /// A square house of about 40 m in the middle of Seoul, and one cut by the edge of the tile.
    #[test]
    fn a_house_stands_on_its_ground() {
        let (lon, lat) = (126.978, 37.566);
        let n = f64::from(1 << 14);
        let [mx, my] = to_map(lon, lat).map(|v| v * n);
        let (x, y) = (mx.floor(), my.floor());
        let (u, v) = (mx - x, my - y);
        let d = 20.0 / (40_075_016.0 * f64::to_radians(lat).cos() / n);
        let ring = vec![[u - d, v - d], [u + d, v - d], [u + d, v + d], [u - d, v + d]];
        let b = mvt::write(&[("building", 3, vec![("render_height", V::Number(50.0)), ("colour", V::Text("#ff0000".into()))], vec![ring]), ("mountain_peak", 1, vec![("name", V::Text("남산".into())), ("ele", V::Number(262.0))], vec![vec![[u, v]]])]);
        let g = Grid { region: Region { lon, lat, w: 1000.0, h: 1000.0 }, nx: 201, ny: 201, z: (0..201 * 201).map(|k| (k % 201) as f32 * 0.5).collect() };
        let h = houses(&g, 14, x as i64, y as i64, &b).unwrap();
        assert_eq!(h.len(), 1);
        assert_eq!(h[0].colour, Some([1.0, 0.0, 0.0]));
        let (v, t) = mesh(&g, &h);
        assert_eq!(t.len(), 4 * 6 + 6);
        assert!(t.iter().all(|i| (*i as usize) < v.len() / WIDE));
        let roof = v.chunks(WIDE).map(|c| c[2] + c[3]).fold(f32::MIN, f32::max);
        assert!((roof - (50.0 + 50.0)).abs() < 1.0, "{roof}");
        // Walls look away from the middle of the house.
        for c in v.chunks(WIDE).filter(|c| c[4] != 0.0 || c[5] != 0.0) {
            assert!(c[0] * c[4] + c[1] * c[5] > 0.0);
        }
        let t = tops(&g, &h);
        let raised = (0..t.len()).filter(|k| t[*k] > g.z[*k] + 20.0).count();
        assert!((raised as i32 - 64).abs() <= 17, "{raised} cells of 25 m² for 1600 m²");
        let l = names(&g, 14, x as i64, y as i64, &b).unwrap();
        assert!(l.len() == 1 && l[0]["ele"] == 262.0 && l[0]["what"] == "peak");
    }
    #[test]
    fn neighbours_are_cut_off() {
        let p = cut(&[[-0.1, 0.4], [0.1, 0.4], [0.1, 0.6], [-0.1, 0.6]]);
        assert!(p.len() == 4 && p.iter().all(|q| q[0] >= 0.0));
        assert!(cut(&[[1.1, 0.4], [1.2, 0.4], [1.2, 0.6]]).is_empty());
    }
}
