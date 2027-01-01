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
    /// The roof against the foot: 1 straight, near 0 a point.
    pub taper: f64,
    /// For buildings that were put there: their middle, where the ground is taken and to which they narrow.
    pub middle: Option<[f64; 2]>,
    /// Of one colour and without windows: roofs of tiles, trees, bridges.
    pub plain: bool,
}

/// Eleven numbers for a corner: east, north, the ground below, height above it, where the wall
/// looks (east, north; 0, 0 on a roof), the colour packed into one, and for the picture of the
/// wall: metres along it, its length, the height of the roof, and the kind of house with a
/// share of its own (0…1) behind the point; 10 more where the map knows the colour, 20 for a building that was put there.
pub const WIDE: usize = 11;

/// What the walls look like. The map has outlines and heights only: this is a guess from them.
/// 0 small house, 1 town house or shop, 2 flats, 3 offices, 4 glass tower, 5 hall (6: plain).
fn kind(area: f64, height: f64, own: f64) -> f64 {
    match height {
        h if h < 18.0 && area > 2500.0 => 5.0,
        h if h < 9.0 && area < 400.0 => 0.0,
        h if h < 24.0 => 1.0,
        h if h < 70.0 => if own < 0.6 { 2.0 } else if own < 0.88 { 3.0 } else { 4.0 },
        h if h < 160.0 => if own < 0.45 { 2.0 } else if own < 0.65 { 3.0 } else { 4.0 },
        _ => 4.0,
    }
}
/// A number of its own for each house, the same every time the land is made.
fn own(p: [f64; 2]) -> f64 {
    let k = (p[0] * 10.0).round() as i64 as u64 ^ ((p[1] * 10.0).round() as i64 as u64).rotate_left(32);
    let k = (k ^ k >> 31).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    ((k ^ k >> 29) >> 40) as f64 / (1u64 << 24) as f64
}

impl House {
    /// Where a corner of the foot comes to at the roof.
    fn up(&self, p: [f64; 2]) -> [f64; 2] {
        let Some(m) = self.middle.filter(|_| self.taper != 1.0) else { return p };
        [m[0] + (p[0] - m[0]) * self.taper, m[1] + (p[1] - m[1]) * self.taper]
    }
    /// How far below the roof the sloping walls are at a place: 0 under the roof, 1 at the foot.
    fn low(&self, p: [f64; 2]) -> f64 {
        let (Some(m), r) = (self.middle, &self.rings[0]) else { return 0.0 };
        // The share of the way from the middle to the outline, along the walls next to it.
        let way = (0..r.len()).map(|i| {
            let (a, b) = (r[i], r[(i + 1) % r.len()]);
            let n = [a[1] - b[1], b[0] - a[0]];
            let all = n[0] * (a[0] - m[0]) + n[1] * (a[1] - m[1]);
            if all.abs() < 1e-9 { 0.0 } else { (n[0] * (p[0] - m[0]) + n[1] * (p[1] - m[1])) / all }
        }).fold(0.0, f64::max);
        ((way - self.taper) / (1.0 - self.taper)).clamp(0.0, 1.0)
    }
}
/// The height of the ground a house stands on.
fn stands(g: &Grid, h: &House) -> f64 {
    match h.middle {
        Some(m) => g.at(m[0], m[1]),
        None => h.rings[0].iter().map(|p| g.at(p[0], p[1])).sum::<f64>() / h.rings[0].len() as f64,
    }
}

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
                now = ring.iter().all(|q| g.inside(q[0], q[1])).then(|| House { rings: vec![ring], height, from: from.min(height), colour: tint, taper: 1.0, middle: None, plain: false });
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
        let mean = stands(g, h);
        // The roof is level; the walls reach into the slope.
        let (base, top) = (low, mean - low + h.height);
        let foot = if h.from > 0.0 { mean - low + h.from } else { -0.5 };
        let c = h.colour.unwrap_or([0.86, 0.85, 0.83]);
        let packed = (c[0] * 255.0).round() * 65536.0 + (c[1] * 255.0).round() * 256.0 + (c[2] * 255.0).round();
        let share = own(h.rings[0][0]);
        let skin = if h.plain { 6.0 } else { kind(twice_area(&h.rings[0]).abs() / 2.0, h.height, share) } + share * 0.99 + if h.middle.is_some() { 20.0 } else if h.colour.is_some() { 10.0 } else { 0.0 };
        let mut next = (v.len() / WIDE) as u32;
        let mut put = |p: [f64; 2], a: f64, n: [f64; 2], u: f64, l: f64| { v.extend([p[0] as f32, p[1] as f32, base as f32, a as f32, n[0] as f32, n[1] as f32, packed, u as f32, l as f32, top as f32, skin as f32]); };
        for r in &h.rings {
            for i in 0..r.len() {
                let (a, b) = (r[i], r[(i + 1) % r.len()]);
                let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
                let l = dx.hypot(dy);
                if l < 1e-3 {
                    continue;
                }
                // Rings come clockwise as seen with north up: the outside is on the left.
                let mut n = [-dy / l, dx / l];
                // A roof looks upward too: what its side is short of 1 points to the sky.
                if h.plain && h.taper < 1.0 {
                    let (p, q) = (h.up(a), top - foot);
                    let run = ((a[0] - p[0]) * n[0] + (a[1] - p[1]) * n[1]).max(0.0);
                    n = n.map(|v| v * q / q.hypot(run).max(1e-9));
                }
                for (p, z, u) in [(a, foot, 0.0), (b, foot, l), (h.up(b), top, l), (h.up(a), top, 0.0)] {
                    put(p, z, n, u, l);
                }
                t.extend([0, 1, 2, 0, 2, 3].map(|k| next + k));
                next += 4;
            }
        }
        let flat: Vec<f64> = h.rings.iter().flatten().flatten().copied().collect();
        let holes: Vec<usize> = h.rings.iter().scan(0, |s, r| { *s += r.len(); Some(*s) }).take(h.rings.len() - 1).collect();
        if let Ok(roof) = earcutr::earcut(&flat, &holes, 2) {
            for r in h.rings.iter().flatten() {
                put(h.up(*r), top, [0.0, 0.0], 0.0, 0.0);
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
        let mean = stands(g, h);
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
                    let top = if h.taper < 1.0 { let [x, y] = g.xy(i, j); top - (h.low([x, y]) * (h.height - h.from)) as f32 } else { top };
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
        // Every wall knows its length and how high its roof is: 40 m each, a block of flats or offices.
        for c in v.chunks(WIDE).filter(|c| c[4] != 0.0 || c[5] != 0.0) {
            assert!((c[8] - 40.0).abs() < 1.0 && (c[7] == 0.0 || c[7] == c[8]) && c[9] > 50.0 && (12.0..15.0).contains(&c[10]), "{c:?}");
        }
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
    fn houses_differ_and_stay_as_they_are() {
        let l: Vec<f64> = (0..200).map(|i| own([f64::from(i) * 13.7 - 900.0, f64::from(i % 17) * 21.3])).collect();
        assert!(l.iter().all(|v| (0.0..1.0).contains(v)) && own([13.7, 21.3]) == own([13.7, 21.3]));
        for part in 0..4 {
            let n = l.iter().filter(|v| (**v * 4.0) as i32 == part).count();
            assert!((25..=80).contains(&n), "{n} of 200 in quarter {part}");
        }
        assert_eq!([kind(100.0, 5.0, 0.5), kind(300.0, 15.0, 0.5), kind(900.0, 50.0, 0.1), kind(900.0, 50.0, 0.7), kind(900.0, 300.0, 0.1), kind(9000.0, 12.0, 0.5)], [0.0, 1.0, 2.0, 3.0, 4.0, 5.0]);
    }
    #[test]
    fn neighbours_are_cut_off() {
        let p = cut(&[[-0.1, 0.4], [0.1, 0.4], [0.1, 0.6], [-0.1, 0.6]]);
        assert!(p.len() == 4 && p.iter().all(|q| q[0] >= 0.0));
        assert!(cut(&[[1.1, 0.4], [1.2, 0.4], [1.2, 0.6]]).is_empty());
    }
}
