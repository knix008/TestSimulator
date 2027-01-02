//! Measuring on the land: lengths, profiles, areas, volumes, and what can be seen from a place.
use crate::geo::{self, A};
use crate::raster::Grid;
use serde_json::{json, Value};

/// The way through `pts` (longitude, latitude) cut into about `n` even steps.
fn even(pts: &[[f64; 2]], n: usize) -> (Vec<[f64; 2]>, Vec<f64>) {
    let legs: Vec<f64> = pts.windows(2).map(|p| geo::distance(p[0], p[1]).0).collect();
    let all: f64 = legs.iter().sum();
    let (mut out, mut at, mut gone) = (vec![pts[0]], vec![0.0], 0.0);
    for (p, l) in pts.windows(2).zip(&legs) {
        let k = ((l / all.max(1e-9) * n as f64).ceil() as usize).max(1);
        let mut d = p[1][0] - p[0][0];
        d -= (d / 360.0).round() * 360.0;
        for i in 1..=k {
            let t = i as f64 / k as f64;
            out.push([p[0][0] + d * t, p[0][1] + (p[1][1] - p[0][1]) * t]);
            at.push(gone + l * t);
        }
        gone += l;
    }
    (out, at)
}

/// A profile: numbers in fours (metres on the way, height, longitude, latitude) and what it says.
pub fn profile(g: &Grid, pts: &[[f64; 2]], n: usize, eye: f64) -> (Value, Vec<f32>, Vec<[f64; 2]>) {
    let (way, at) = even(pts, n.max(2));
    let z: Vec<f64> = way.iter().map(|p| { let [x, y] = g.region.to_xy(p[0], p[1]); g.at(x, y) }).collect();
    let (mut up, mut down, mut surface, mut steep) = (0.0, 0.0, 0.0, 0.0f64);
    for i in 1..z.len() {
        let (d, h) = (at[i] - at[i - 1], z[i] - z[i - 1]);
        if h > 0.0 { up += h } else { down -= h }
        surface += d.hypot(h);
        if d > 0.0 {
            steep = steep.max((h / d).abs());
        }
    }
    let best = |f: &dyn Fn(f64, f64) -> bool| (0..z.len()).fold(0, |b, i| if f(z[i], z[b]) { i } else { b });
    let (hi, lo) = (best(&|a, b| a > b), best(&|a, b| a < b));
    let length = *at.last().unwrap_or(&0.0);
    // Can the two ends see each other, over the round earth and through the air that bends light?
    let (a, b) = (z[0] + eye, z[z.len() - 1] + eye);
    let blocked = (1..z.len() - 1).find(|i| {
        let t = at[*i] / length.max(1e-9);
        a + (b - a) * t - at[*i] * (length - at[*i]) * (1.0 - 0.13) / (2.0 * A) < z[*i]
    });
    let (_, bearing) = geo::distance(pts[0], pts[pts.len() - 1]);
    let v = json!({
        "length": length, "surface": surface, "up": up, "down": down, "steep": steep.atan().to_degrees(), "bearing": bearing,
        "high": [z[hi], at[hi]], "low": [z[lo], at[lo]], "start": z[0], "end": z[z.len() - 1],
        "sees": blocked.is_none(), "blocked": blocked.map(|i| json!([at[i], way[i][0], way[i][1]])), "count": z.len(),
    });
    let data = z.iter().zip(&at).flat_map(|(z, a)| [*a as f32, *z as f32]).collect();
    (v, data, way)
}

/// Area on the map and on the ground, and the volume above and below `level` inside a ring.
pub fn field(g: &Grid, ring: &[[f64; 2]], level: Option<f64>) -> Value {
    let p: Vec<[f64; 2]> = ring.iter().map(|q| g.region.to_xy(q[0], q[1])).collect();
    let (flat, round) = (geo::area(ring), (0..ring.len()).map(|i| geo::distance(ring[i], ring[(i + 1) % ring.len()]).0).sum::<f64>());
    let (mut s, mut n, mut hi, mut lo, mut slope) = (0.0, 0.0, f64::MIN, f64::MAX, 0.0);
    let mut heights = vec![];
    // Sixteen hundred points at least, however small the ring.
    let (mut a, mut b) = ([f64::MAX; 2], [f64::MIN; 2]);
    for q in &p {
        for k in 0..2 {
            a[k] = a[k].min(q[k]);
            b[k] = b[k].max(q[k]);
        }
    }
    let [cx, cy] = g.cell();
    let (kx, ky) = (((b[0] - a[0]) / cx).ceil().clamp(40.0, 1500.0), ((b[1] - a[1]) / cy).ceil().clamp(40.0, 1500.0));
    for j in 0..ky as usize {
        let y = a[1] + (b[1] - a[1]) * (j as f64 + 0.5) / ky;
        for i in 0..kx as usize {
            let x = a[0] + (b[0] - a[0]) * (i as f64 + 0.5) / kx;
            if !within(&p, x, y) {
                continue;
            }
            let z = g.at(x, y);
            let (gx, gy) = ((g.at(x + cx / 2.0, y) - g.at(x - cx / 2.0, y)) / cx, (g.at(x, y + cy / 2.0) - g.at(x, y - cy / 2.0)) / cy);
            s += (1.0 + gx * gx + gy * gy).sqrt();
            slope += gx.hypot(gy).atan().to_degrees();
            n += 1.0;
            hi = hi.max(z);
            lo = lo.min(z);
            heights.push(z);
        }
    }
    if n == 0.0 {
        return json!({ "area": flat, "round": round });
    }
    let mean = heights.iter().sum::<f64>() / n;
    let level = level.unwrap_or(mean);
    let one = flat / n;
    json!({
        "area": flat, "round": round, "surface": flat * s / n, "high": hi, "low": lo, "mean": mean, "slope": slope / n, "level": level,
        "cut": heights.iter().map(|z| (z - level).max(0.0)).sum::<f64>() * one, "fill": heights.iter().map(|z| (level - z).max(0.0)).sum::<f64>() * one,
    })
}
pub fn within(p: &[[f64; 2]], x: f64, y: f64) -> bool {
    let mut r = false;
    for i in 0..p.len() {
        let (a, b) = (p[i], p[(i + 1) % p.len()]);
        if (a[1] > y) != (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0] {
            r = !r;
        }
    }
    r
}

/// What a person at a place sees, `eye` metres above the ground: 255 seen, 0 not. And the share.
pub fn view(g: &Grid, tops: &[f32], lon: f64, lat: f64, eye: f64, reach: f64) -> (Vec<u8>, f64) {
    let [x, y] = g.region.to_xy(lon, lat);
    let [u, v] = g.place(x, y);
    let (nx, ny) = (g.nx as i64, g.ny as i64);
    let mut out = vec![0u8; g.z.len()];
    let [cx, cy] = g.cell();
    let from = g.at(x, y) + eye;
    let mut rim = vec![];
    for i in 0..nx {
        rim.extend([[i, 0], [i, ny - 1]]);
    }
    for j in 0..ny {
        rim.extend([[0, j], [nx - 1, j]]);
    }
    let all = rim.len();
    for (i, [a, b]) in rim.into_iter().enumerate() {
        crate::tell::tell(i, all);
        let (du, dv) = (a as f64 - u, b as f64 - v);
        let n = du.abs().max(dv.abs()).ceil().max(1.0);
        let (su, sv) = (du / n, dv / n);
        let one = (su * cx).hypot(sv * cy);
        let mut best = f64::MIN;
        for k in 1..=n as usize {
            let d = one * k as f64;
            if d > reach {
                break;
            }
            let (p, q) = (u + su * k as f64, v + sv * k as f64);
            let at = (q.round() as i64).clamp(0, ny - 1) as usize * g.nx + (p.round() as i64).clamp(0, nx - 1) as usize;
            // The round earth drops away; the air bends a seventh of that back.
            let fall = d * d * (1.0 - 0.13) / (2.0 * A);
            let t = (f64::from(tops[at]) - fall - from) / d;
            if (crate::raster::sample(&g.z, g.nx, g.ny, p, q).max(f64::from(tops[at])) - fall - from) / d >= best - 1e-9 {
                out[at] = 255;
            }
            best = best.max(t);
        }
    }
    let own = (v.round() as i64).clamp(0, ny - 1) as usize * g.nx + (u.round() as i64).clamp(0, nx - 1) as usize;
    out[own] = 255;
    let share = out.iter().filter(|v| **v > 0).count() as f64 / out.len() as f64;
    (out, share)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geo::Region;

    fn land(f: impl Fn(f64, f64) -> f64) -> Grid {
        let n = 201;
        let mut g = Grid { region: Region { lon: 127.0, lat: 37.0, w: 2000.0, h: 2000.0 }, nx: n, ny: n, z: vec![0.0; n * n] };
        for k in 0..n * n {
            let [x, y] = g.xy(k % n, k / n);
            g.z[k] = f(x, y) as f32;
        }
        g
    }
    #[test]
    fn a_slope_is_measured() {
        let g = land(|x, _| x * 0.5 + 1000.0);
        let (a, b) = (g.region.to_lonlat(-500.0, 0.0), g.region.to_lonlat(500.0, 0.0));
        let (v, data, _) = profile(&g, &[a, b], 200, 1.7);
        let n = |k: &str| v[k].as_f64().unwrap();
        assert!((n("length") - 1000.0).abs() < 1.0);
        assert!((n("up") - 500.0).abs() < 0.5 && n("down") < 0.01);
        assert!((n("surface") - 1118.0).abs() < 1.5);
        assert!((n("steep") - 26.565).abs() < 0.1);
        assert!((n("bearing") - 90.0).abs() < 0.1);
        assert!(v["sees"] == true && data.len() == 2 * v["count"].as_u64().unwrap() as usize);
    }
    #[test]
    fn a_hill_between_hides() {
        let g = land(|x, _| if x.abs() < 50.0 { 80.0 } else { 0.0 });
        let (a, b) = (g.region.to_lonlat(-500.0, 0.0), g.region.to_lonlat(500.0, 0.0));
        let (v, ..) = profile(&g, &[a, b], 200, 1.7);
        assert_eq!(v["sees"], false);
        assert!((v["blocked"][0].as_f64().unwrap() - 450.0).abs() < 15.0);
        let (see, share) = view(&g, &g.z, a[0], a[1], 1.7, 1e9);
        assert!(see[100 * 201 + 80] == 255 && see[100 * 201 + 150] == 0);
        assert!(share > 0.4 && share < 0.55, "{share}");
    }
    #[test]
    fn areas_and_volumes() {
        let g = land(|_, _| 10.0);
        let ring = [[-300.0, -300.0], [300.0, -300.0], [300.0, 300.0], [-300.0, 300.0]].map(|p| g.region.to_lonlat(p[0], p[1]));
        let v = field(&g, &ring, Some(4.0));
        let n = |k: &str| v[k].as_f64().unwrap();
        assert!((n("area") - 360_000.0).abs() < 200.0, "{}", n("area"));
        assert!((n("cut") - 2_160_000.0).abs() < 2000.0 && n("fill") == 0.0);
        assert!((n("surface") - n("area")).abs() < 1.0 && (n("round") - 2400.0).abs() < 2.0);
        let g = land(|x, _| x);
        assert!((field(&g, &ring, None)["slope"].as_f64().unwrap() - 45.0).abs() < 0.2);
    }
}
