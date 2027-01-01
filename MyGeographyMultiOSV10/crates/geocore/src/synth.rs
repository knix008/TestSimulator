//! Lands that are nowhere: for the start page, and for trying things without the internet.
use crate::geo::Region;
use crate::raster::Grid;

pub fn hash(x: i64, y: i64, s: u64) -> f64 {
    let mut h = (x as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ (y as u64).wrapping_mul(0xC2B2_AE3D_27D4_EB4F) ^ s.wrapping_mul(0x1656_67B1_9E37_79F9);
    h ^= h >> 29;
    h = h.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    h ^= h >> 32;
    (h & 0xFFFF_FFFF) as f64 / 4_294_967_295.0
}
/// Smooth noise, −1…1.
fn noise(x: f64, y: f64, s: u64) -> f64 {
    let (i, j) = (x.floor(), y.floor());
    let f = |t: f64| t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
    let (u, v) = (x - i, y - j);
    let g = |di: f64, dj: f64| {
        let a = hash((i + di) as i64, (j + dj) as i64, s) * std::f64::consts::TAU;
        (u - di) * a.cos() + (v - dj) * a.sin()
    };
    let (a, b) = (f(u), f(v));
    ((g(0.0, 0.0) * (1.0 - a) + g(1.0, 0.0) * a) * (1.0 - b) + (g(0.0, 1.0) * (1.0 - a) + g(1.0, 1.0) * a) * b) * 1.5
}
pub fn hills(x: f64, y: f64, n: u32, s: u64) -> f64 {
    (0..n).map(|k| { let f = f64::from(1u32 << k); noise(x * f, y * f, s + u64::from(k)) / f }).sum()
}
/// Sharp ridges with quiet valleys, 0…about 1.
fn ridges(x: f64, y: f64, n: u32, s: u64) -> f64 {
    let (mut sum, mut a, mut was) = (0.0, 0.5, 1.0);
    for k in 0..n {
        let f = f64::from(1u32 << k);
        let r = (1.0 - noise(x * f, y * f, s + u64::from(k)).abs()).powi(2);
        sum += r * a * was;
        was = (r * 1.6).min(1.0);
        a *= 0.5;
    }
    sum
}
fn bump(x: f64, y: f64, r: f64) -> f64 {
    (-(x * x + y * y) / (r * r)).exp()
}
pub fn smooth(a: f64, b: f64, v: f64) -> f64 {
    let t = ((v - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

pub const KINDS: [&str; 20] = ["alps", "volcano", "islands", "canyon", "dunes", "fjord", "crater", "terraces", "delta", "karst", "glacier", "mesa", "coast", "valley", "badlands", "atoll", "twins", "moon", "plateau", "ridge"];

/// Height in metres at −1…1 east and north; the sea is at 0.
fn height(kind: &str, x: f64, y: f64, s: u64) -> f64 {
    let (u, v) = (x * 1.6 + 7.3, y * 1.6 - 2.1);
    let d = x.hypot(y);
    let fine = hills(u * 6.0, v * 6.0, 4, s + 50);
    match kind {
        "volcano" => {
            let c = (1.0 - d * 1.15).max(0.0);
            let hole = smooth(0.15, 0.05, d) * 420.0;
            c.powf(1.8) * 3200.0 - hole + ridges(u * 2.0, v * 2.0, 5, s) * 500.0 * (1.0 - c * 0.7) + fine * 30.0 - 60.0
        }
        "islands" => hills(u * 1.5, v * 1.5, 7, s) * 900.0 - 130.0 + ridges(u * 2.0, v * 2.0, 5, s + 9) * 260.0 - d * 120.0,
        "canyon" => {
            let w = y - 0.28 * (x * 3.2 + noise(x * 2.0, 0.0, s)).sin();
            let cut = 1.0 - smooth(0.03, 0.42, w.abs() + hills(u * 2.5, v * 2.5, 5, s) * 0.13);
            let z = 1900.0 + hills(u, v, 4, s + 3) * 120.0 - cut * 1500.0;
            let t = z / 150.0;
            (t.floor() + smooth(0.55, 1.0, t.fract())) * 150.0 + fine * 12.0
        }
        "dunes" => {
            let w = x * 9.0 + hills(u * 1.2, v * 1.2, 3, s) * 3.5;
            let t = (w / std::f64::consts::TAU).rem_euclid(1.0);
            let wave = if t < 0.7 { smooth(0.0, 0.7, t) } else { 1.0 - smooth(0.7, 1.0, t) };
            120.0 + wave * 130.0 * (0.6 + 0.5 * noise(u, v, s + 4)) + hills(u * 14.0, v * 14.0, 2, s) * 3.0
        }
        "fjord" => {
            let w = (x + 0.22 * (y * 3.6).sin()).abs();
            let side = ((x * 0.6 + y * 0.8) - 0.15).abs();
            let trough = smooth(0.06, 0.30, w.min(side + 0.02));
            trough * (700.0 + ridges(u * 1.5, v * 1.5, 7, s) * 1300.0) - 260.0 * (1.0 - trough) + fine * 20.0 * trough
        }
        "crater" => {
            let rim = (-((d - 0.5) / 0.12).powi(2)).exp();
            500.0 + rim * 420.0 - smooth(0.5, 0.36, d) * 330.0 + bump(x, y, 0.1) * 240.0 + hills(u * 2.0, v * 2.0, 6, s) * 110.0
        }
        "terraces" => {
            let z = (1.0 + hills(u * 1.1, v * 1.1, 4, s)) * 360.0 + d * 260.0;
            let t = z / 26.0;
            (t.floor() + smooth(0.78, 1.0, t.fract())) * 26.0
        }
        "delta" => {
            let arms = (0..5).map(|k| { let k = f64::from(k) - 2.0; (x - k * 0.24 * (1.0 - y) * 0.6 + 0.05 * (y * 7.0 + k).sin()).abs() }).fold(1.0, f64::min);
            (y + 0.55) * 42.0 + hills(u * 3.0, v * 3.0, 5, s) * 20.0 - smooth(0.05, 0.0, arms) * 32.0 + smooth(0.5, 1.0, y) * ridges(u * 2.0, v * 2.0, 6, s) * 700.0
        }
        "karst" => {
            let n = (noise(u * 6.0, v * 6.0, s) * 1.3).max(0.0);
            30.0 + smooth(0.18, 0.55, n) * 320.0 * (0.7 + 0.5 * noise(u * 2.0, v * 2.0, s + 2)) + hills(u * 12.0, v * 12.0, 3, s) * 14.0 - smooth(0.07, 0.0, (x - 0.2 * (y * 4.0).sin()).abs()) * 42.0
        }
        "glacier" => {
            let w = (x - 0.18 * (y * 2.4).sin()).abs();
            let wall = smooth(0.1, 0.42, w);
            1700.0 - y * 300.0 + wall * (ridges(u * 1.7, v * 1.7, 7, s) * 1500.0 + 250.0) + (1.0 - wall) * ((y * 60.0 - w * 30.0).sin() * 5.0 - w * 200.0)
        }
        "mesa" => {
            let n = hills(u * 1.7, v * 1.7, 5, s);
            1250.0 + smooth(0.12, 0.2, n) * 310.0 + smooth(0.34, 0.39, n) * 170.0 + smooth(0.0, 0.16, n) * 80.0 + fine * 10.0
        }
        "coast" => {
            let c = x * 0.8 + y * 0.5 + hills(u * 1.5, v * 1.5, 6, s) * 0.35;
            if c < 0.0 { c * 260.0 } else { smooth(0.0, 0.05, c) * 70.0 + c * 380.0 + ridges(u * 2.0, v * 2.0, 6, s) * 400.0 * c }
        }
        "valley" => {
            let w = (y - 0.16 * (x * 4.0).sin()).abs();
            150.0 + smooth(0.06, 0.8, w) * 800.0 + ridges(u * 1.6, v * 1.6, 7, s) * 700.0 * smooth(0.08, 0.5, w) + fine * 6.0 - smooth(0.025, 0.0, w) * 14.0
        }
        "badlands" => 420.0 + ridges(u * 3.2, v * 3.2, 7, s) * 330.0 + hills(u, v, 3, s + 7) * 90.0,
        "atoll" => {
            let r = d + hills(u * 2.0, v * 2.0, 4, s) * 0.09;
            (-((r - 0.62) / 0.06).powi(2)).exp() * 46.0 * (0.72 + 0.6 * noise(u * 3.0, v * 3.0, s)) - 24.0 - smooth(0.68, 1.1, r) * 260.0
        }
        "twins" => bump(x + 0.38, y - 0.2, 0.36) * 2300.0 + bump(x - 0.4, y + 0.22, 0.3) * 1900.0 + ridges(u * 1.8, v * 1.8, 7, s) * 700.0 + 100.0,
        "moon" => {
            let mut z = 800.0 + hills(u * 1.5, v * 1.5, 6, s) * 130.0;
            for k in 0..46 {
                let h = |n: i64| hash(k, n, s);
                let (a, b, r) = (h(1) * 2.2 - 1.1, h(2) * 2.2 - 1.1, 0.03 + h(3).powi(4) * 0.3);
                let q = (x - a).hypot(y - b) / r;
                if q < 2.0 {
                    z += r * 1500.0 * ((-((q - 1.0) / 0.25).powi(2)).exp() * 0.45 - smooth(1.0, 0.5, q) * 0.8);
                }
            }
            z
        }
        "plateau" => 1000.0 + smooth(-0.1, 0.12, hills(u, v, 5, s) + 0.1 - d * 0.1) * 900.0 + fine * 22.0 + ridges(u * 3.0, v * 3.0, 5, s) * 120.0,
        "ridge" => {
            let w = (x * 0.5 - y * 0.87 + 0.1 * (x * 5.0).sin()).abs();
            900.0 * (1.0 - w).max(0.0).powf(1.5) + ridges(u * 1.9, v * 1.9, 8, s) * 1100.0 * (1.0 - w * 0.6).max(0.1)
        }
        _ => 500.0 + ridges(u * 1.3, v * 1.3, 8, s) * 2700.0 * (1.15 - d * 0.45) + fine * 15.0,
    }
}

pub fn land(kind: &str, n: usize, region: Region, seed: u64) -> Grid {
    let (nx, ny) = crate::dem::sides(&region, n);
    let (a, b) = (region.w / region.w.max(region.h), region.h / region.w.max(region.h));
    let z = (0..nx * ny).map(|k| height(kind, ((k % nx) as f64 / (nx - 1) as f64 * 2.0 - 1.0) * a, (1.0 - (k / nx) as f64 / (ny - 1) as f64 * 2.0) * b, seed) as f32).collect();
    Grid { region, nx, ny, z }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_kind_is_a_land_of_its_own() {
        let r = Region { lon: 0.0, lat: 0.0, w: 10_000.0, h: 10_000.0 };
        let mut seen = vec![];
        for k in KINDS {
            let g = land(k, 65, r, 3);
            let [a, b] = g.range();
            assert!(g.z.iter().all(|z| z.is_finite()) && b - a > 40.0 && b < 6000.0 && a > -1500.0, "{k}: {a} {b}");
            assert!(!seen.contains(&(a.to_bits(), b.to_bits())), "{k} looks like another");
            seen.push((a.to_bits(), b.to_bits()));
        }
    }
}
