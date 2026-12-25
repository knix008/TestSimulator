//! The 8760 hours of a year: read from an EPW file, or made from the long-term means of a place.
use crate::energy::{sun, PLACES};
use crate::model::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const HOURS: usize = 8760;
pub const DAYS: [usize; 12] = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/// Measured hours a project carries with it. Whole numbers keep the file small.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct File {
    pub name: String,
    pub lat: f64,
    pub lon: f64,
    pub zone: f64,
    /// Tenths of °C: air and dew point
    pub air: Vec<i16>,
    pub dew: Vec<i16>,
    /// W/m²: from the sun at right angles, from the sky on level ground
    pub direct: Vec<i16>,
    pub diffuse: Vec<i16>,
}

#[derive(Clone, Debug, Default)]
pub struct Hour {
    pub t: f64,
    /// kg of water in a kg of dry air
    pub w: f64,
    pub direct: f64,
    pub diffuse: f64,
    /// Height of the sun and its direction from north, radians
    pub up: f64,
    pub az: f64,
}

pub struct Site {
    pub name: (String, String),
    pub lat: f64,
    pub lon: f64,
    pub zone: f64,
}

pub fn site(d: &Doc) -> Site {
    match &d.weather {
        Some(f) => Site { name: (f.name.clone(), f.name.clone()), lat: f.lat, lon: f.lon, zone: f.zone },
        None => {
            let p = crate::energy::place(d);
            Site { name: (p.1.into(), p.2.into()), lat: p.3, lon: p.4, zone: p.5 }
        }
    }
}

/// kg/kg of air whose dew point is `t`, at sea level (Magnus).
pub fn wet(t: f64) -> f64 {
    let p = 610.94 * (17.625 * t / (t + 243.04)).exp();
    0.622 * p / (101_325.0 - p)
}
/// The dew point of air with `w` kg/kg.
pub fn dew(w: f64) -> f64 {
    let x = (101_325.0 * w / (0.622 + w) / 610.94).max(1e-6).ln();
    243.04 * x / (17.625 - x)
}

/// Reads an EPW file. Hours it marks as missing take the value of the hour before.
pub fn epw(text: &str) -> Result<File, String> {
    let bad = || "not an EPW weather file".to_string();
    let head: Vec<&str> = text.lines().next().ok_or_else(bad)?.split(',').collect();
    if !head[0].trim().trim_start_matches('\u{feff}').eq_ignore_ascii_case("LOCATION") || head.len() < 9 {
        return Err(bad());
    }
    let n = |s: &str| s.trim().parse::<f64>().ok().filter(|v| v.is_finite());
    let mut f = File { name: head[1].trim().chars().take(60).collect(), lat: n(head[6]).ok_or_else(bad)?, lon: n(head[7]).ok_or_else(bad)?, zone: n(head[8]).ok_or_else(bad)?, ..Default::default() };
    if f.lat.abs() > 90.0 || f.lon.abs() > 180.0 || f.zone.abs() > 14.0 {
        return Err(bad());
    }
    let mut last = [10.0, 5.0, 0.0, 0.0];
    for l in text.lines().skip(1) {
        let c: Vec<&str> = l.split(',').collect();
        // Lines of hours start with the year, month and day.
        if c.len() < 16 || n(c[0]).is_none() || c[1].trim() == "2" && c[2].trim() == "29" {
            continue;
        }
        for (k, (col, lo, hi)) in [(6, -70.0, 70.0), (7, -70.0, 70.0), (14, 0.0, 1500.0), (15, 0.0, 1200.0)].into_iter().enumerate() {
            if let Some(v) = n(c[col]).filter(|v| (lo..=hi).contains(v)) {
                last[k] = v;
            }
        }
        f.air.push((last[0] * 10.0).round() as i16);
        f.dew.push((last[1].min(last[0]) * 10.0).round() as i16);
        f.direct.push(last[2].round() as i16);
        f.diffuse.push(last[3].round() as i16);
    }
    if f.air.len() != HOURS {
        return Err(format!("the weather file has {} hours, not {HOURS}", f.air.len()));
    }
    Ok(f)
}

/// (month, hour of the day) of an hour of the year.
pub fn when(h: usize) -> (usize, usize) {
    let mut day = h / 24;
    for (m, n) in DAYS.iter().enumerate() {
        if day < *n {
            return (m, h % 24);
        }
        day -= n;
    }
    (11, h % 24)
}

/// The year of the project.
pub fn year(d: &Doc) -> Vec<Hour> {
    let s = site(d);
    let at = |h: usize| {
        let (up, az) = sun(s.lat, s.lon, s.zone, (h / 24 + 1) as f64, (h % 24) as f64 + 0.5);
        (up.to_radians(), az.to_radians())
    };
    if let Some(f) = d.weather.as_ref().filter(|f| [&f.air, &f.dew, &f.direct, &f.diffuse].iter().all(|v| v.len() == HOURS)) {
        return (0..HOURS)
            .map(|h| {
                let (up, az) = at(h);
                Hour { t: f.air[h] as f64 / 10.0, w: wet(f.dew[h] as f64 / 10.0), direct: if up > 0.01 { f.direct[h].max(0) as f64 } else { 0.0 }, diffuse: f.diffuse[h].max(0) as f64, up, az }
            })
            .collect();
    }
    let p = crate::energy::place(d);
    made(&p.6, &p.7, &at)
}

/// Even numbers from 0 to 1, the same every time.
struct Dice(u32);
impl Dice {
    fn roll(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (self.0 >> 8) as f64 / 16_777_216.0
    }
    fn bell(&mut self) -> f64 {
        (0..12).map(|_| self.roll()).sum::<f64>() - 6.0
    }
}

/// Hours made from monthly means: spells of clear and dull days that follow each other as they do in
/// nature, with the monthly temperature and sun kept. Sky light after Erbs.
fn made(mean: &[f64; 12], sun_day: &[f64; 12], at: &dyn Fn(usize) -> (f64, f64)) -> Vec<Hour> {
    let mut out: Vec<Hour> = (0..HOURS).map(|h| { let (up, az) = at(h); Hour { up, az, ..Default::default() } }).collect();
    let mut dice = Dice(20_260_101);
    let swing = (mean.iter().copied().fold(f64::MIN, f64::max) - mean.iter().copied().fold(f64::MAX, f64::min)) / 28.0;
    // The day in the middle of each month, and a smooth line through the means.
    let mut starts = [0usize; 13];
    for m in 0..12 {
        starts[m + 1] = starts[m] + DAYS[m];
    }
    let mut knots = *mean;
    let line = |k: &[f64; 12], day: f64| {
        let mid = |m: usize| (starts[m] + starts[m + 1]) as f64 / 2.0;
        let m = (0..12).rfind(|m| mid(*m) <= day).map_or(11, |m| m);
        let (a, b) = (mid(m), mid((m + 1) % 12));
        let gap = (b - a).rem_euclid(365.0);
        let f = ((day - a).rem_euclid(365.0) / gap).clamp(0.0, 1.0);
        let f = (1.0 - (std::f64::consts::PI * f).cos()) / 2.0;
        k[m] * (1.0 - f) + k[(m + 1) % 12] * f
    };
    for _ in 0..6 {
        for m in 0..12 {
            let is = (starts[m]..starts[m + 1]).map(|x| line(&knots, x as f64 + 0.5)).sum::<f64>() / DAYS[m] as f64;
            knots[m] += mean[m] - is;
        }
    }
    let (mut warm, mut clear) = (0.0, 0.0);
    for m in 0..12 {
        // Above the air, Wh/m² of each day.
        let above: Vec<f64> = (starts[m]..starts[m + 1]).map(|x| (0..24).map(|h| 1361.0 * (1.0 + 0.033 * (std::f64::consts::TAU * x as f64 / 365.0).cos()) * out[x * 24 + h].up.sin().max(0.0)).sum()).collect();
        let want = sun_day[m] * 1000.0;
        let k = want / (above.iter().sum::<f64>() / above.len() as f64).max(1.0);
        let mut days: Vec<(f64, f64)> = above
            .iter()
            .map(|_| {
                clear = 0.3 * clear + 0.954 * dice.bell();
                warm = 0.6 * warm + 0.8 * dice.bell();
                (k + 0.17 * clear * (1.0 - (2.0 * k - 1.0).abs()).max(0.3), warm)
            })
            .collect();
        // The means of the month are kept.
        for _ in 0..20 {
            let have: f64 = days.iter().zip(&above).map(|(d, a)| d.0 * a).sum::<f64>() / days.len() as f64;
            days.iter_mut().for_each(|d| d.0 = (d.0 * want / have.max(1.0)).clamp(0.06, 0.78));
        }
        let off = days.iter().map(|d| d.1).sum::<f64>() / days.len() as f64;
        for (i, (kt, dev)) in days.iter().enumerate() {
            let x = starts[m] + i;
            let mid = line(&knots, x as f64 + 0.5) + (dev - off) * swing * 3.0 * if (4..9).contains(&m) { 0.55 } else { 1.0 };
            let range = 3.5 + 9.0 * kt;
            let low = mid - range / 2.0;
            let dp = low - ((20.0 - mid) * 0.2).clamp(0.0, 5.0);
            let noon = (0..24).map(|h| out[x * 24 + h].up.sin()).fold(0.01, f64::max);
            let share: Vec<f64> = (0..24).map(|h| { let s = out[x * 24 + h].up.sin().max(0.0); s * (0.72 + 0.28 * s / noon) }).collect();
            let sum: f64 = share.iter().sum::<f64>().max(1e-9);
            for h in 0..24 {
                let o = &mut out[x * 24 + h];
                o.t = mid + range / 2.0 * (std::f64::consts::TAU * (h as f64 + 0.5 - 15.0) / 24.0).cos();
                o.w = wet(dp.min(o.t));
                let g = above[i] * kt * share[h] / sum;
                let s = o.up.sin();
                if g < 1.0 || s <= 0.0 {
                    continue;
                }
                let c = (g / (1361.0 * s)).clamp(0.0, 1.0);
                let sky = if c <= 0.22 { 1.0 - 0.09 * c } else if c <= 0.8 { 0.9511 - 0.1604 * c + 4.388 * c * c - 16.638 * c.powi(3) + 12.336 * c.powi(4) } else { 0.165 };
                let sky = if s < 0.05 { 1.0 } else { sky };
                o.diffuse = g * sky;
                o.direct = (g * (1.0 - sky) / s.max(0.05)).min(1050.0);
            }
        }
    }
    out
}

/// The coldest day a plant is made for: °C and kg/kg, no sun.
pub fn coldest(d: &Doc) -> (f64, f64) {
    let t = match &d.weather {
        Some(f) => share(&f.air, 0.004),
        None => crate::energy::place(d).6.iter().copied().fold(f64::MAX, f64::min) - 9.0,
    };
    (t, wet(t - 4.0))
}
fn share(v: &[i16], at: f64) -> f64 {
    let mut v = v.to_vec();
    v.sort_unstable();
    v.get(((v.len() as f64 * at) as usize).min(v.len().saturating_sub(1))).map_or(0.0, |t| *t as f64 / 10.0)
}

/// Clear days of the hot season: (month, its 24 hours). Four, for the sun is high in one and low in the last.
pub fn hottest(d: &Doc) -> Vec<(usize, Vec<Hour>)> {
    let s = site(d);
    let months: [f64; 12] = match &d.weather {
        Some(f) => {
            let mut from = 0;
            std::array::from_fn(|m| { let v = &f.air[from..(from + DAYS[m] * 24).min(f.air.len())]; from += DAYS[m] * 24; share(v, 0.985) - 1.0 })
        }
        None => crate::energy::place(d).6.map(|t| t + 5.0),
    };
    let top = (0..12).max_by(|a, b| months[*a].total_cmp(&months[*b])).unwrap_or(7);
    let flip = if s.lat < 0.0 { 6 } else { 0 };
    // Sun through a clear sky by month (ASHRAE): strength, what the air takes, what comes from the sky.
    const SKY: [[f64; 3]; 12] = [[1230., 0.142, 0.058], [1215., 0.144, 0.06], [1186., 0.156, 0.071], [1136., 0.18, 0.097], [1104., 0.196, 0.121], [1088., 0.205, 0.134], [1085., 0.207, 0.136], [1107., 0.201, 0.122], [1151., 0.177, 0.092], [1192., 0.16, 0.073], [1221., 0.149, 0.063], [1233., 0.142, 0.057]];
    (0..4)
        .map(|k| {
            let m = (top + 11 + k) % 12;
            let day = DAYS[..m].iter().sum::<usize>() as f64 + 21.0;
            let c = SKY[(m + flip) % 12];
            let list = (0..24)
                .map(|h| {
                    let (up, az) = sun(s.lat, s.lon, s.zone, day, h as f64 + 0.5);
                    let (up, az) = (up.to_radians(), az.to_radians());
                    let direct = if up > 0.02 { c[0] * (-c[1] / up.sin()).exp() } else { 0.0 };
                    let t = months[m] + 1.0 - 4.0 + 4.0 * (std::f64::consts::TAU * (h as f64 + 0.5 - 15.0) / 24.0).cos();
                    Hour { t, w: wet((months[m] - 7.0).min(24.5)), direct, diffuse: direct * c[2], up, az }
                })
                .collect();
            (m, list)
        })
        .collect()
}

/// What the page says about the weather it works with.
pub fn about(d: &Doc) -> Value {
    let s = site(d);
    let y = year(d);
    let sum: f64 = y.iter().map(|h| h.direct * h.up.sin().max(0.0) + h.diffuse).sum::<f64>() / 1000.0;
    serde_json::json!({"ko": s.name.0, "en": s.name.1, "lat": s.lat, "lon": s.lon, "measured": d.weather.is_some(), "mean": y.iter().map(|h| h.t).sum::<f64>() / HOURS as f64, "low": y.iter().map(|h| h.t).fold(f64::MAX, f64::min), "high": y.iter().map(|h| h.t).fold(f64::MIN, f64::max), "sun": sum, "places": PLACES.len()})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn made_hours_keep_the_means_of_the_place() {
        for id in ["seoul", "singapore", "london"] {
            let mut d = Doc::default();
            d.info.insert("place".into(), id.into());
            let p = crate::energy::place(&d);
            let y = year(&d);
            let mut from = 0;
            for m in 0..12 {
                let v = &y[from * 24..(from + DAYS[m]) * 24];
                from += DAYS[m];
                let t = v.iter().map(|h| h.t).sum::<f64>() / v.len() as f64;
                let g = v.iter().map(|h| h.direct * h.up.sin().max(0.0) + h.diffuse).sum::<f64>() / 1000.0 / DAYS[m] as f64;
                assert!((t - p.6[m]).abs() < 0.3, "{id} {m}: {t} {}", p.6[m]);
                assert!((g / p.7[m] - 1.0).abs() < 0.08, "{id} {m}: {g} {}", p.7[m]);
            }
            assert!(y.iter().all(|h| h.w > 0.0 && h.direct >= 0.0 && h.direct < 1100.0));
        }
        assert!((dew(wet(12.0)) - 12.0).abs() < 1e-9 && (wet(20.0) - 0.0147).abs() < 0.0002);
    }

    #[test]
    fn epw_files_are_read() {
        let mut t = String::from("LOCATION,Test Town,-,KOR,X,1,37.5,127.0,9.0,30\nDESIGN CONDITIONS,0\n");
        for h in 0..HOURS {
            let (m, hour) = when(h);
            t += &format!("2020,{},{},{},0,?,{},5.0,50,101000,0,0,300,0,{},{},0,0,0,0,180,2.0\n", m + 1, 1, hour + 1, if h == 5 { 99.9 } else { 12.34 }, 400, 100);
        }
        let f = epw(&t).unwrap();
        assert_eq!((f.name.as_str(), f.air[5], f.dew[0], f.direct[9], f.diffuse[9]), ("Test Town", 123, 50, 400, 100));
        assert!(epw("hello").is_err() && epw("LOCATION,a,b,c,d,e,37,127,9,0\n").is_err());
        let mut d = Doc { weather: Some(std::sync::Arc::new(f)), ..Default::default() };
        assert_eq!(year(&d)[100].t, 12.3);
        d = Doc::parse(&d.to_json()).unwrap();
        assert!(d.weather.is_some());
    }
}
