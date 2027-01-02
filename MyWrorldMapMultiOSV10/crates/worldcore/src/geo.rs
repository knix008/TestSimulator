//! Places on the earth (WGS 84), the web map's square, and the block of land the 3D view shows.
use std::f64::consts::PI;

pub const A: f64 = 6_378_137.0;
pub const F: f64 = 1.0 / 298.257_223_563;
pub const E2: f64 = F * (2.0 - F);
/// Beyond this the web map has no tiles.
pub const MOST_LAT: f64 = 85.051_128;

/// Longitude and latitude in degrees → the map's square, 0…1 to the east and to the south.
pub fn to_map(lon: f64, lat: f64) -> [f64; 2] {
    let s = lat.clamp(-MOST_LAT, MOST_LAT).to_radians().sin();
    [lon / 360.0 + 0.5, 0.5 - ((1.0 + s) / (1.0 - s)).ln() / (4.0 * PI)]
}
pub fn from_map(x: f64, y: f64) -> [f64; 2] {
    [(x - 0.5) * 360.0, ((0.5 - y) * 2.0 * PI).sinh().atan().to_degrees()]
}

/// Radii of curvature along the meridian and across it.
pub fn radii(lat: f64) -> (f64, f64) {
    let w = 1.0 - E2 * lat.to_radians().sin().powi(2);
    (A * (1.0 - E2) / w.powf(1.5), A / w.sqrt())
}

/// A rectangle of land: its middle and its size in metres. Metres on the ground are taken at the
/// middle, so east and north come out true there; the rows and columns follow the web map.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Region {
    pub lon: f64,
    pub lat: f64,
    pub w: f64,
    pub h: f64,
}

impl Region {
    /// Metres on the ground for the whole width and height of the map's square.
    pub fn scale(&self) -> [f64; 2] {
        let (m, n) = radii(self.lat);
        let c = self.lat.to_radians().cos() * 2.0 * PI;
        [n * c, m * c]
    }
    /// West, north, east, south in the map's square.
    pub fn bounds(&self) -> [f64; 4] {
        let ([x, y], [sx, sy]) = (to_map(self.lon, self.lat), self.scale());
        let (dx, dy) = (self.w / sx / 2.0, self.h / sy / 2.0);
        [x - dx, y - dy, x + dx, y + dy]
    }
    /// Metres east and north of the middle.
    pub fn to_xy(&self, lon: f64, lat: f64) -> [f64; 2] {
        let ([x, y], [a, b], [sx, sy]) = (to_map(lon, lat), to_map(self.lon, self.lat), self.scale());
        // The short way around the date line.
        let dx = (x - a) - (x - a).round();
        [dx * sx, (b - y) * sy]
    }
    pub fn to_lonlat(&self, x: f64, y: f64) -> [f64; 2] {
        let ([a, b], [sx, sy]) = (to_map(self.lon, self.lat), self.scale());
        let [lon, lat] = from_map(a + x / sx, b - y / sy);
        [(lon + 540.0).rem_euclid(360.0) - 180.0, lat]
    }
}

/// The distance along the ellipsoid in metres and the direction at the start in degrees (Vincenty).
pub fn distance(a: [f64; 2], b: [f64; 2]) -> (f64, f64) {
    let bb = A * (1.0 - F);
    let l = (b[0] - a[0]).to_radians();
    let (u1, u2) = (((1.0 - F) * a[1].to_radians().tan()).atan(), ((1.0 - F) * b[1].to_radians().tan()).atan());
    let ((s1, c1), (s2, c2)) = (u1.sin_cos(), u2.sin_cos());
    let mut lam = l;
    for _ in 0..100 {
        let (sl, cl) = lam.sin_cos();
        let ss = ((c2 * sl).powi(2) + (c1 * s2 - s1 * c2 * cl).powi(2)).sqrt();
        if ss == 0.0 {
            return (0.0, 0.0);
        }
        let cs = s1 * s2 + c1 * c2 * cl;
        let sig = ss.atan2(cs);
        let sa = c1 * c2 * sl / ss;
        let c2a = 1.0 - sa * sa;
        let cm = if c2a == 0.0 { 0.0 } else { cs - 2.0 * s1 * s2 / c2a };
        let c = F / 16.0 * c2a * (4.0 + F * (4.0 - 3.0 * c2a));
        let was = lam;
        lam = l + (1.0 - c) * F * sa * (sig + c * ss * (cm + c * cs * (2.0 * cm * cm - 1.0)));
        if (lam - was).abs() < 1e-12 {
            let us = c2a * (A * A - bb * bb) / (bb * bb);
            let ka = 1.0 + us / 16384.0 * (4096.0 + us * (-768.0 + us * (320.0 - 175.0 * us)));
            let kb = us / 1024.0 * (256.0 + us * (-128.0 + us * (74.0 - 47.0 * us)));
            let ds = kb * ss * (cm + kb / 4.0 * (cs * (2.0 * cm * cm - 1.0) - kb / 6.0 * cm * (4.0 * ss * ss - 3.0) * (4.0 * cm * cm - 3.0)));
            let az = (c2 * sl).atan2(c1 * s2 - s1 * c2 * cl).to_degrees();
            return (bb * ka * (sig - ds), az.rem_euclid(360.0));
        }
    }
    // Nearly opposite points: the sphere will do.
    let (p, q) = (a[1].to_radians(), b[1].to_radians());
    let h = ((q - p) / 2.0).sin().powi(2) + p.cos() * q.cos() * (l / 2.0).sin().powi(2);
    (2.0 * 6_371_008.8 * h.sqrt().min(1.0).asin(), (l.sin() * q.cos()).atan2(p.cos() * q.sin() - p.sin() * q.cos() * l.cos()).to_degrees().rem_euclid(360.0))
}

/// The area inside a ring in m², on the sphere that has the area of the ellipsoid.
pub fn area(ring: &[[f64; 2]]) -> f64 {
    let e = E2.sqrt();
    let q = |s: f64| (1.0 - E2) * (s / (1.0 - E2 * s * s) - ((1.0 - e * s) / (1.0 + e * s)).ln() / (2.0 * e));
    let qp = q(1.0);
    let r2 = A * A * qp / 2.0;
    let s = |p: &[f64; 2]| q(p[1].to_radians().sin()) / qp;
    let mut sum = 0.0;
    for (i, a) in ring.iter().enumerate() {
        let b = &ring[(i + 1) % ring.len()];
        let d = b[0] - a[0];
        sum += (d - (d / 360.0).round() * 360.0).to_radians() * (s(a) + s(b));
    }
    (sum * r2 / 2.0).abs()
}

/// Transverse Mercator with the numbers of a map series; only forwards, for reading files.
#[derive(Clone, Copy, Debug)]
pub struct Tm {
    pub lon0: f64,
    pub lat0: f64,
    pub k: f64,
    pub fe: f64,
    pub fn_: f64,
}
impl Tm {
    pub fn to_xy(&self, lon: f64, lat: f64) -> [f64; 2] {
        let arc = |p: f64| {
            let (e2, e4, e6) = (E2, E2 * E2, E2 * E2 * E2);
            A * ((1.0 - e2 / 4.0 - 3.0 * e4 / 64.0 - 5.0 * e6 / 256.0) * p - (3.0 * e2 / 8.0 + 3.0 * e4 / 32.0 + 45.0 * e6 / 1024.0) * (2.0 * p).sin() + (15.0 * e4 / 256.0 + 45.0 * e6 / 1024.0) * (4.0 * p).sin() - 35.0 * e6 / 3072.0 * (6.0 * p).sin())
        };
        let (p, ep) = (lat.to_radians(), E2 / (1.0 - E2));
        let (s, c) = p.sin_cos();
        let n = A / (1.0 - E2 * s * s).sqrt();
        let (t, cc, a) = ((s / c).powi(2), ep * c * c, (lon - self.lon0).to_radians() * c);
        let x = n * (a + (1.0 - t + cc) * a.powi(3) / 6.0 + (5.0 - 18.0 * t + t * t + 72.0 * cc - 58.0 * ep) * a.powi(5) / 120.0);
        let y = arc(p) - arc(self.lat0.to_radians()) + n * s / c * (a * a / 2.0 + (5.0 - t + 9.0 * cc + 4.0 * cc * cc) * a.powi(4) / 24.0 + (61.0 - 58.0 * t + t * t + 600.0 * cc - 330.0 * ep) * a.powi(6) / 720.0);
        [self.fe + self.k * x, self.fn_ + self.k * y]
    }
}

/// The time zone of a place: the one whose city is nearest. Near a border that can be the
/// neighbour's, so the page lets the user choose another.
pub fn zone(lon: f64, lat: f64) -> &'static str {
    let number = |t: &str, d: usize| {
        let sign = if t.starts_with('-') { -1.0 } else { 1.0 };
        let t = &t[1..];
        let part = |a: usize, b: usize| t.get(a..b).and_then(|x| x.parse::<f64>().ok()).unwrap_or(0.0);
        sign * (part(0, d) + part(d, d + 2) / 60.0 + part(d + 2, d + 4) / 3600.0)
    };
    let (sp, cp) = lat.to_radians().sin_cos();
    include_str!("../data/zones.tsv")
        .lines()
        .filter_map(|l| {
            let (at, name) = l.trim().split_once('\t')?;
            let cut = at[1..].find(['+', '-'])? + 1;
            let (a, o) = (number(&at[..cut], 2).to_radians(), number(&at[cut..], 3));
            let near = sp * a.sin() + cp * a.cos() * (o - lon).to_radians().cos();
            Some((near, name))
        })
        .max_by(|a, b| a.0.total_cmp(&b.0))
        .map_or("UTC", |z| z.1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn map_and_back() {
        for (lon, lat) in [(127.0, 37.5), (-122.4, -45.0), (179.9, 84.0)] {
            let [x, y] = to_map(lon, lat);
            let [a, b] = from_map(x, y);
            assert!((a - lon).abs() < 1e-9 && (b - lat).abs() < 1e-9);
        }
        assert_eq!(to_map(0.0, 0.0), [0.5, 0.5]);
    }
    #[test]
    fn metres_of_a_region_agree_with_the_ellipsoid() {
        let r = Region { lon: 128.4656, lat: 38.1194, w: 20_000.0, h: 12_000.0 };
        let (e, n) = (r.to_lonlat(5000.0, 0.0), r.to_lonlat(0.0, 5000.0));
        assert!((distance([r.lon, r.lat], e).0 - 5000.0).abs() < 1.0);
        assert!((distance([r.lon, r.lat], n).0 - 5000.0).abs() < 3.0);
        let p = r.to_xy(e[0], e[1]);
        assert!((p[0] - 5000.0).abs() < 1e-3 && p[1].abs() < 1e-3);
    }
    #[test]
    fn over_the_date_line() {
        let r = Region { lon: 179.99, lat: 0.0, w: 10_000.0, h: 10_000.0 };
        let [lon, _] = r.to_lonlat(3000.0, 0.0);
        assert!(lon < 0.0);
        assert!((r.to_xy(lon, 0.0)[0] - 3000.0).abs() < 1e-3);
    }
    #[test]
    fn known_distances_and_areas() {
        // Flinders Peak – Buninyong, the textbook line (on WGS 84 54 972.3 m).
        let (d, az) = distance([144.424_867_89, -37.951_033_42], [143.926_495_53, -37.652_821_14]);
        assert!((d - 54_972.27).abs() < 0.5, "{d}");
        assert!((az - 306.868).abs() < 0.01, "{az}");
        // A degree square on the equator: 12 308.8 km².
        let a = area(&[[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]]);
        assert!((a / 1e6 - 12_308.8).abs() < 1.0, "{a}");
    }
    #[test]
    fn transverse_mercator() {
        // Seoul City Hall in UTM 52N.
        let [x, y] = Tm { lon0: 129.0, lat0: 0.0, k: 0.9996, fe: 500_000.0, fn_: 0.0 }.to_xy(126.9779, 37.5663);
        assert!((x - 321_400.0).abs() < 200.0 && (y - 4_159_500.0).abs() < 1500.0, "{x} {y}");
        // On the middle line the scale is k.
        let t = Tm { lon0: 127.0, lat0: 38.0, k: 1.0, fe: 200_000.0, fn_: 600_000.0 };
        let (a, b) = (t.to_xy(127.0, 38.0), t.to_xy(127.0, 38.1));
        assert!((a[0] - 200_000.0).abs() < 1e-6 && (a[1] - 600_000.0).abs() < 1e-6);
        assert!((b[1] - a[1] - distance([127.0, 38.0], [127.0, 38.1]).0).abs() < 0.01);
    }
    #[test]
    fn zones() {
        for (lon, lat, z) in [(126.98, 37.57, "Asia/Seoul"), (128.46, 38.1, "Asia/Seoul"), (126.5, 33.4, "Asia/Seoul"), (139.7, 35.7, "Asia/Tokyo"), (-74.0, 40.7, "America/New_York"), (7.66, 45.97, "Europe/Zurich"), (-43.2, -22.9, "America/Sao_Paulo")] {
            assert_eq!(zone(lon, lat), z, "{lon} {lat}");
        }
    }
}
