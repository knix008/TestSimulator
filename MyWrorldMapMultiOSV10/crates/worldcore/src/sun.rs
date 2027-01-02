//! Where the sun stands (the low-accuracy formulas of Meeus that NOAA uses: about 0.01°),
//! and its day at a place: dawn, rise, noon, set, dusk.

/// Time is milliseconds since 1970 UTC everywhere.
pub const DAY: f64 = 86_400_000.0;
/// The upper edge of the sun on the horizon, through the air.
pub const RISE: f64 = -0.833;

#[derive(Clone, Copy, Debug)]
pub struct Sun {
    /// Degrees from north, clockwise.
    pub azimuth: f64,
    /// Degrees above the horizon without air, and as seen through it.
    pub altitude: f64,
    pub seen: f64,
    pub declination: f64,
    /// The equation of time in minutes.
    pub equation: f64,
    /// Astronomical units.
    pub distance: f64,
}

pub fn sun(ms: f64, lon: f64, lat: f64) -> Sun {
    let jd = ms / DAY + 2_440_587.5;
    // Dynamical time runs about 70 s ahead; the sun moves 0.0008° in it.
    let t = (jd + 70.0 / 86400.0 - 2_451_545.0) / 36525.0;
    let l0 = (280.46646 + t * (36000.76983 + t * 0.000_303_2)).rem_euclid(360.0);
    let m = (357.52911 + t * (35999.05029 - 0.000_153_7 * t)).to_radians();
    let e = 0.016_708_634 - t * (0.000_042_037 + 0.000_000_126_7 * t);
    let c = m.sin() * (1.914602 - t * (0.004817 + 0.000014 * t)) + (2.0 * m).sin() * (0.019993 - 0.000101 * t) + (3.0 * m).sin() * 0.000289;
    let om = (125.04 - 1934.136 * t).to_radians();
    let lam = (l0 + c - 0.00569 - 0.00478 * om.sin()).to_radians();
    let eps = (23.0 + (26.0 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60.0) / 60.0 + 0.00256 * om.cos()).to_radians();
    let dec = (eps.sin() * lam.sin()).asin();
    let y = (eps / 2.0).tan().powi(2);
    let l = l0.to_radians();
    let eq = 4.0 * (y * (2.0 * l).sin() - 2.0 * e * m.sin() + 4.0 * e * y * m.sin() * (2.0 * l).cos() - 0.5 * y * y * (4.0 * l).sin() - 1.25 * e * e * (2.0 * m).sin()).to_degrees();
    let minutes = (ms.rem_euclid(DAY)) / 60000.0;
    let ha = ((minutes + eq + 4.0 * lon).rem_euclid(1440.0) / 4.0 - 180.0).to_radians();
    let p = lat.to_radians();
    let alt = (p.sin() * dec.sin() + p.cos() * dec.cos() * ha.cos()).clamp(-1.0, 1.0).asin();
    let az = ha.sin().atan2(ha.cos() * p.sin() - dec.tan() * p.cos()).to_degrees() + 180.0;
    let alt = alt.to_degrees();
    Sun { azimuth: az.rem_euclid(360.0), altitude: alt, seen: alt + refraction(alt), declination: dec.to_degrees(), equation: eq, distance: 1.000001018 * (1.0 - e * e) / (1.0 + e * (m + c.to_radians()).cos()) }
}

/// How much the air lifts the sun, in degrees.
pub fn refraction(h: f64) -> f64 {
    let t = h.to_radians().tan();
    (if h > 85.0 {
        0.0
    } else if h > 5.0 {
        58.1 / t - 0.07 / t.powi(3) + 0.000086 / t.powi(5)
    } else if h > -0.575 {
        1735.0 + h * (-518.2 + h * (103.4 + h * (-12.79 + h * 0.711)))
    } else {
        -20.772 / t
    }) / 3600.0
}

/// The day that begins at `from` and is `long` ms long: when the sun passes `level` degrees on the
/// way up and on the way down.
pub fn passes(from: f64, long: f64, lon: f64, lat: f64, level: f64) -> [Option<f64>; 2] {
    let h = |t: f64| sun(t, lon, lat).altitude - level;
    let step = 600_000.0;
    let mut out = [None, None];
    let mut t = from;
    let mut a = h(t);
    while t < from + long {
        let u = (t + step).min(from + long);
        let b = h(u);
        if (a < 0.0) != (b < 0.0) {
            let (mut p, mut q) = (t, u);
            for _ in 0..24 {
                let m = (p + q) / 2.0;
                if (h(m) < 0.0) == (a < 0.0) { p = m } else { q = m }
            }
            let side = usize::from(a >= 0.0);
            out[side].get_or_insert(q);
        }
        (t, a) = (u, b);
    }
    out
}

/// When the sun stands highest in that day.
pub fn noon(from: f64, long: f64, lon: f64, lat: f64) -> f64 {
    let n = 144;
    let best = (0..=n).map(|i| from + long * f64::from(i) / f64::from(n)).max_by(|a, b| sun(*a, lon, lat).altitude.total_cmp(&sun(*b, lon, lat).altitude)).unwrap_or(from);
    let (mut a, mut b) = ((best - long / f64::from(n)).max(from), (best + long / f64::from(n)).min(from + long));
    for _ in 0..40 {
        let (p, q) = (a + (b - a) / 3.0, b - (b - a) / 3.0);
        if sun(p, lon, lat).altitude < sun(q, lon, lat).altitude { a = p } else { b = q }
    }
    (a + b) / 2.0
}

/// Direct light on a surface that faces the sun, W/m², on a clear day; thinner air higher up.
pub fn clear_sky(seen: f64, height: f64) -> f64 {
    if seen <= 0.0 {
        return 0.0;
    }
    let air = 1.0 / (seen.to_radians().sin() + 0.50572 * (seen + 6.07995).powf(-1.6364));
    let a = 0.14 * (height / 1000.0).clamp(0.0, 6.0);
    1353.0 * ((1.0 - a) * 0.7f64.powf(air.powf(0.678)) + a)
}

#[cfg(test)]
mod tests {
    use super::*;
    /// 2026-06-21 00:00 in Seoul.
    const SUMMER: f64 = 1_781_967_600_000.0;

    #[test]
    fn a_published_example() {
        // Meeus 25.a: 1992 October 13, 0h TD: declination −7.785°.
        let ms = (2_448_908.5 - 2_440_587.5) * DAY - 70_000.0;
        let s = sun(ms, 0.0, 51.5);
        assert!((s.declination + 7.785).abs() < 0.002, "{}", s.declination);
        assert!((s.distance - 0.99766).abs() < 1e-4, "{}", s.distance);
        assert!((s.equation - 13.71).abs() < 0.05, "{}", s.equation);
    }
    #[test]
    fn the_longest_day_in_seoul() {
        let (lon, lat) = (126.978, 37.5665);
        let [up, down] = passes(SUMMER, DAY, lon, lat, RISE);
        let clock = |t: f64| (t - SUMMER) / 60000.0;
        // The observatory says 05:11 and 19:57, noon at 12:34.
        assert!((clock(up.unwrap()) - 311.0).abs() < 1.5, "{}", clock(up.unwrap()));
        assert!((clock(down.unwrap()) - 1197.0).abs() < 1.5, "{}", clock(down.unwrap()));
        let n = noon(SUMMER, DAY, lon, lat);
        assert!((clock(n) - 754.0).abs() < 1.5, "{}", clock(n));
        let s = sun(n, lon, lat);
        assert!((s.altitude - (90.0 - 37.5665 + 23.436)).abs() < 0.02, "{}", s.altitude);
        assert!((s.azimuth - 180.0).abs() < 0.5);
    }
    #[test]
    fn the_south_and_the_far_north() {
        let n = noon(SUMMER - 9.0 * 3.6e6, DAY, 151.2, -33.87);
        let s = sun(n, 151.2, -33.87);
        assert!(s.azimuth < 1.0 || s.azimuth > 359.0, "the noon sun of Sydney stands in the north: {}", s.azimuth);
        assert_eq!(passes(SUMMER, DAY, 25.78, 71.17, RISE), [None, None], "no sunset at the North Cape");
        assert!(sun(SUMMER, 25.78, 71.17).altitude > 0.0);
    }
    #[test]
    fn mornings_in_the_east() {
        let (lon, lat) = (126.978, 37.5665);
        let [up, down] = passes(SUMMER, DAY, lon, lat, RISE);
        assert!((sun(up.unwrap(), lon, lat).azimuth - 60.0).abs() < 2.0);
        assert!((sun(down.unwrap(), lon, lat).azimuth - 300.0).abs() < 2.0);
        assert!((refraction(0.0) - 0.48).abs() < 0.02);
        assert!(clear_sky(60.0, 0.0) > 850.0 && clear_sky(60.0, 0.0) < 1000.0 && clear_sky(-1.0, 0.0) == 0.0);
    }
}
