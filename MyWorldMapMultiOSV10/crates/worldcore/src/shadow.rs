//! Shadows of the land on itself. For every point the height is found up to which it lies in
//! shadow; houses and roofs are then judged by their own height against the same number.
//!
//! The land is cut into lines that run with the light. Along each line the highest ray so far is
//! carried on, so a shadow keeps its length and edge however far it falls, and the work is the
//! same for every direction: one visit for each point.
use crate::raster::Grid;
use crate::sun;

/// For each point: height of the shadow's top above `ground` (below zero: in the light).
/// `tops` holds what throws shadows: the ground with the houses on it.
pub fn depth(g: &Grid, tops: &[f32], azimuth: f64, altitude: f64) -> Vec<f32> {
    let (nx, ny) = (g.nx, g.ny);
    if altitude <= 0.0 {
        return vec![1e4; nx * ny];
    }
    let [cx, cy] = g.cell();
    let (s, c) = azimuth.to_radians().sin_cos();
    // The way of the light in cells: away from the sun. Rows grow to the south.
    let (du, dv) = (-s / cx, c / cy);
    // Walk along the axis the light crosses faster; `k` is the sideways step for each of its steps.
    let along_x = du.abs() >= dv.abs();
    let (major, minor, fwd, k) = if along_x { (nx, ny, du > 0.0, dv / du.abs()) } else { (ny, nx, dv > 0.0, du / dv.abs()) };
    let step = if along_x { 1.0 / du.abs() } else { 1.0 / dv.abs() };
    let drop = (step * altitude.to_radians().tan()) as f32;
    // Lines start before the edge or end after it: enough of them to cover every point.
    let lean = k * (major - 1) as f64;
    let low = (-lean.max(0.0)).floor() as i64 - 1;
    let lines = minor + lean.abs().ceil() as usize + 3;
    let none = -1e6f32;
    let mut ray = vec![none; lines];
    let mut out = vec![0.0f32; nx * ny];
    let index = |a: usize, b: usize| if along_x { b * nx + a } else { a * nx + b };
    for n in 0..major {
        let a = if fwd { n } else { major - 1 - n };
        // Line l lies at l + low + shift in this column.
        let shift = low as f64 + k * n as f64;
        let whole = shift.floor();
        let f = (shift - whole) as f32;
        let whole = whole as i64;
        // What the rays say at the points of this column: between the two lines beside each.
        for b in 0..minor {
            let l = (b as i64 - whole) as usize;
            // Point b lies between line l − 1 and l, at distance f from … the line above it.
            let (p, q) = (ray[l.wrapping_sub(1).min(lines - 1)], ray[l.min(lines - 1)]);
            let top = if p <= none || q <= none { p.max(q) } else { p * f + q * (1.0 - f) };
            let at = index(a, b);
            out[at] = (top - g.z[at]).clamp(-1e4, 1e4);
        }
        // Then the land here lifts the rays, and they fall on to the next column.
        for (l, r) in ray.iter_mut().enumerate() {
            let b = l as i64 + whole;
            let h = match (b >= 0 && b < minor as i64, b + 1 >= 0 && b + 1 < minor as i64) {
                (true, true) => tops[index(a, b as usize)] * (1.0 - f) + tops[index(a, (b + 1) as usize)] * f,
                (true, false) if f < 1e-4 => tops[index(a, b as usize)],
                _ => none,
            };
            *r = r.max(h) - drop;
            if *r < none {
                *r = none;
            }
        }
    }
    out
}

/// How much of the sky each point sees, 0…255: valleys and yards are darker than ridges.
pub fn sky(g: &Grid, tops: &[f32]) -> (usize, usize, Vec<u8>) {
    // Half as fine is plenty for soft light.
    let k = (g.nx.max(g.ny) / 512).max(1);
    let (w, h) = ((g.nx - 1) / k + 1, (g.ny - 1) / k + 1);
    let [cx, cy] = g.cell();
    let ways: Vec<(f64, f64)> = (0..12).map(|i| (f64::from(i) * 30.0f64).to_radians().sin_cos()).collect();
    let reach = [1.0, 2.0, 3.5, 6.0, 10.0, 17.0, 29.0, 50.0];
    let steps: Vec<Vec<(i64, i64, f32)>> = ways.iter().map(|(s, c)| reach.iter().map(|r| {
        let m = r * k as f64 * cx.max(cy);
        ((m * s / cx).round() as i64, (-m * c / cy).round() as i64, (1.0 / m) as f32)
    }).collect()).collect();
    let mut out = Vec::with_capacity(w * h);
    for j in 0..h {
        crate::tell::tell(j, h);
        for i in 0..w {
            let (x, y) = ((i * k) as i64, (j * k) as i64);
            let z = g.z[y as usize * g.nx + x as usize];
            let mut sum = 0.0;
            for way in &steps {
                let mut t = 0.0f32;
                for (dx, dy, per) in way {
                    let (a, b) = (x + dx, y + dy);
                    if a < 0 || b < 0 || a >= g.nx as i64 || b >= g.ny as i64 {
                        break;
                    }
                    t = t.max((tops[b as usize * g.nx + a as usize] - z) * per);
                }
                // 1 − sin² of the horizon: the share of a flat surface's light from that side.
                sum += 1.0 / (1.0 + t * t);
            }
            out.push((sum / steps.len() as f32 * 255.0) as u8);
        }
    }
    (w, h, out)
}

/// Hours of direct sun and its energy (kWh/m² on a clear day) at each point through the day that
/// begins at `from`. `minutes` is the step.
pub fn hours(g: &Grid, tops: &[f32], from: f64, long: f64, minutes: f64) -> (Vec<f32>, Vec<f32>) {
    let n = g.nx * g.ny;
    let (mut h, mut e) = (vec![0.0f32; n], vec![0.0f32; n]);
    let slopes: Vec<[f32; 3]> = (0..n).map(|k| {
        let [a, b] = g.slope(k % g.nx, k / g.nx);
        let l = (a * a + b * b + 1.0).sqrt();
        [-a / l, -b / l, 1.0 / l]
    }).collect();
    let mean = g.z.iter().map(|z| f64::from(*z)).sum::<f64>() / n as f64;
    let step = minutes * 60000.0;
    let mut t = from + step / 2.0;
    while t < from + long {
        crate::tell::tell(((t - from) / step) as usize, (long / step).ceil() as usize);
        let s = sun::sun(t, g.region.lon, g.region.lat);
        if s.seen > 0.0 {
            let d = depth(g, tops, s.azimuth, s.seen);
            let (sa, ca) = s.azimuth.to_radians().sin_cos();
            let (sh, ch) = s.seen.to_radians().sin_cos();
            let to = [(sa * ch) as f32, (ca * ch) as f32, sh as f32];
            let (dh, w) = ((minutes / 60.0) as f32, (sun::clear_sky(s.seen, mean) * minutes / 60_000.0) as f32);
            for k in 0..n {
                let m = slopes[k];
                let f = m[0] * to[0] + m[1] * to[1] + m[2] * to[2];
                if d[k] < 0.05 && f > 0.0 {
                    h[k] += dh;
                    e[k] += w * f;
                }
            }
        }
        t += step;
    }
    (h, e)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geo::Region;

    fn flat(n: usize, cell: f64) -> Grid {
        let w = cell * (n - 1) as f64;
        Grid { region: Region { lon: 127.0, lat: 37.5, w, h: w }, nx: n, ny: n, z: vec![0.0; n * n] }
    }
    /// A tower of 100 m in the middle: its shadow has the length and the direction geometry says.
    #[test]
    fn a_tower_throws_a_true_shadow() {
        let g = flat(201, 5.0);
        let mut tops = g.z.clone();
        for j in 97..=103 {
            for i in 97..=103 {
                tops[j * 201 + i] = 100.0;
            }
        }
        for (az, alt) in [(180.0, 45.0), (90.0, 30.0), (135.0, 30.0), (225.0, 20.0), (213.0, 27.0), (10.0, 35.0), (300.0, 40.0), (0.0, 25.0)] {
            let d = depth(&g, &tops, az, alt);
            let long = 100.0 / f64::to_radians(alt).tan();
            let (s, c) = f64::to_radians(az).sin_cos();
            // From the middle, away from the sun.
            let at = |m: f64| { let [u, v] = g.place(-s * m, -c * m); crate::raster::sample(&d, 201, 201, u, v) };
            for m in [40.0, long * 0.5, long * 0.9] {
                let want = 100.0 - m * f64::to_radians(alt).tan();
                assert!(at(m) > 0.0, "sun {az}/{alt}: {m} m should be dark");
                assert!(at(m) - want > -1.0 && at(m) - want < 22.0, "{az}/{alt} at {m}: {} {want}", at(m));
            }
            assert!(at(long + 35.0) < 0.0, "sun {az}/{alt}: light after {long} m, got {}", at(long + 35.0));
            assert!(at(-40.0) < 0.0, "the side to the sun is light");
        }
    }
    #[test]
    fn a_far_wall_keeps_its_height() {
        // 1 m of error in 2 km at most: nothing is smeared on the way.
        let mut g = flat(401, 10.0);
        for j in 0..401 {
            g.z[j * 401 + 20] = 300.0;
        }
        let d = depth(&g, &g.z, 270.0, 8.0);
        let want = 300.0 - 1900.0 * f64::to_radians(8.0).tan();
        assert!((f64::from(d[200 * 401 + 210]) - want).abs() < 1.0);
    }
    #[test]
    fn night_is_dark_and_sky_is_open() {
        let g = flat(33, 10.0);
        assert!(depth(&g, &g.z, 0.0, -3.0).iter().all(|d| *d > 0.0));
        let (_, _, s) = sky(&g, &g.z);
        assert!(s.iter().all(|v| *v == 255));
        let mut pit = g.clone();
        for k in 0..33 * 33 {
            if k % 33 == 0 || k % 33 == 32 { pit.z[k] = 400.0 }
        }
        let (w, _, s) = sky(&pit, &pit.z);
        assert!(s[16 * w + 16] < 200 || s[16 * w + 2] < 200);
    }
    #[test]
    fn hours_of_a_summer_day() {
        let g = flat(17, 20.0);
        let (h, e) = hours(&g, &g.z, 1_781_967_600_000.0, sun::DAY, 10.0);
        assert!((h[8 * 17 + 8] - 14.7).abs() < 0.3, "{}", h[8 * 17 + 8]);
        assert!(e[8 * 17 + 8] > 6.0 && e[8 * 17 + 8] < 9.0, "{}", e[8 * 17 + 8]);
    }
}
