//! The time of day here, and dates.
use std::time::{SystemTime, UNIX_EPOCH};

/// Seconds since 1970 in local time.
pub fn local_now() -> u64 {
    let utc = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64);
    (utc + offset()).max(0) as u64
}

#[cfg(windows)]
fn offset() -> i64 {
    #[repr(C)]
    #[derive(Default)]
    struct SystemTimeParts([u16; 8]);
    #[link(name = "kernel32")]
    extern "system" {
        fn GetLocalTime(t: *mut SystemTimeParts);
        fn GetSystemTime(t: *mut SystemTimeParts);
    }
    let (mut l, mut u) = (SystemTimeParts::default(), SystemTimeParts::default());
    // SAFETY: both only fill the structure given to them.
    unsafe {
        GetSystemTime(&mut u);
        GetLocalTime(&mut l);
    }
    let secs = |t: &SystemTimeParts| days(t.0[0] as i64, t.0[1] as i64, t.0[3] as i64) * 86400 + t.0[4] as i64 * 3600 + t.0[5] as i64 * 60 + t.0[6] as i64;
    // Offsets are whole quarters of an hour.
    ((secs(&l) - secs(&u)) as f64 / 900.0).round() as i64 * 900
}
#[cfg(not(windows))]
fn offset() -> i64 {
    /// The C library's `struct tm`, the same on Linux and macOS (64 bits).
    #[repr(C)]
    struct Tm {
        parts: [i32; 9],
        gmtoff: std::ffi::c_long,
        zone: *const std::ffi::c_char,
    }
    extern "C" {
        fn time(t: *mut i64) -> i64;
        fn localtime_r(t: *const i64, tm: *mut Tm) -> *mut Tm;
    }
    let mut tm = Tm { parts: [0; 9], gmtoff: 0, zone: std::ptr::null() };
    // SAFETY: both only read the time and fill the structure given to them.
    unsafe {
        let t = time(std::ptr::null_mut());
        localtime_r(&t, &mut tm);
    }
    let _ = (tm.parts, tm.zone);
    tm.gmtoff as i64
}

/// Days since 1970-01-01.
pub fn days(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let (era, yoe) = (y.div_euclid(400), y.rem_euclid(400));
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468
}

pub fn date(day: i64) -> (i64, i64, i64) {
    let z = day + 719468;
    let (era, doe) = (z.div_euclid(146097), z.rem_euclid(146097));
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, doy - (153 * mp + 2) / 5 + 1)
}

/// 0 is Sunday.
pub fn weekday(day: i64) -> usize {
    (day + 4).rem_euclid(7) as usize
}

/// A number that differs from start to start, for games.
pub fn seed() -> u32 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(1, |d| d.subsec_nanos() ^ d.as_secs() as u32) | 1
}
pub fn random(s: &mut u32) -> u32 {
    *s ^= *s << 13;
    *s ^= *s >> 17;
    *s ^= *s << 5;
    *s
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dates_go_both_ways() {
        assert_eq!(days(1970, 1, 1), 0);
        assert_eq!(date(days(2028, 2, 29)), (2028, 2, 29));
        assert_eq!(weekday(days(2026, 12, 16)), 3);
        assert!(offset().abs() <= 14 * 3600);
    }
}
