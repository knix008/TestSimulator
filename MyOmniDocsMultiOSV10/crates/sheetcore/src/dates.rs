//! Date serial numbers (1900 system, with the fictitious 1900-02-29 = serial 60).

/// Days since 1970-01-01 of a proleptic Gregorian date.
pub fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

pub fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

const EPOCH_1899_12_30: i64 = -25569;

/// DATE(y, m, d) with month / day overflow. `None` before serial 0.
pub fn serial(y: i64, m: i64, d: i64) -> Option<f64> {
    let y = y + (m - 1).div_euclid(12);
    let m = (m - 1).rem_euclid(12) + 1;
    let days = days_from_civil(y, m, 1) + d - 1;
    let mut s = days - EPOCH_1899_12_30;
    if s < 61 {
        // Before 1900-03-01 the serial counts from 1899-12-31.
        s -= 1;
    }
    if s < 0 {
        None
    } else {
        Some(s as f64)
    }
}

/// (year, month, day) of a serial; serial 60 is 1900-02-29, serial 0 is 1900-01-00.
pub fn ymd(serial: f64) -> (i64, i64, i64) {
    let s = serial.floor() as i64;
    if s == 60 {
        return (1900, 2, 29);
    }
    if s == 0 {
        return (1900, 1, 0);
    }
    let days = if s < 60 { s + 1 } else { s } + EPOCH_1899_12_30;
    civil_from_days(days)
}

/// (hour, minute, second, millisecond) of the time part.
pub fn hms(serial: f64) -> (i64, i64, i64, i64) {
    let frac = serial - serial.floor();
    let ms = (frac * 86_400_000.0).round() as i64;
    let ms = ms.min(86_399_999);
    (ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60, ms % 1000)
}

/// 1 = Sunday … 7 = Saturday (serial 1 is a Sunday in this system).
pub fn weekday(serial: f64) -> i64 {
    let s = serial.floor() as i64;
    (s + 6).rem_euclid(7) + 1
}

pub fn is_leap(y: i64) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}

pub fn days_in_month(y: i64, m: i64) -> i64 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        _ => {
            if is_leap(y) {
                29
            } else {
                28
            }
        }
    }
}

/// Unix milliseconds (+ local offset minutes) → serial.
pub fn from_unix_ms(ms: f64, tz_minutes: f64) -> f64 {
    (ms + tz_minutes * 60_000.0) / 86_400_000.0 + 25569.0
}

pub fn time(h: f64, m: f64, s: f64) -> f64 {
    (h * 3600.0 + m * 60.0 + s) / 86400.0
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn serials() {
        assert_eq!(serial(1900, 1, 1), Some(1.0));
        assert_eq!(serial(1900, 2, 28), Some(59.0));
        assert_eq!(serial(1900, 3, 1), Some(61.0));
        assert_eq!(serial(2026, 12, 18), Some(46374.0));
        assert_eq!(serial(2024, 13, 1), serial(2025, 1, 1));
        assert_eq!(ymd(46374.0), (2026, 12, 18));
        assert_eq!(ymd(60.0), (1900, 2, 29));
        assert_eq!(ymd(59.0), (1900, 2, 28));
        assert_eq!(ymd(1.0), (1900, 1, 1));
        // 2026-12-18 is a Friday.
        assert_eq!(weekday(46374.0), 6);
        assert_eq!(weekday(1.0), 1);
        assert_eq!(hms(0.5), (12, 0, 0, 0));
    }
}
