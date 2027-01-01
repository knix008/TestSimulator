//! Dates as day numbers (0 = 30 December 1899; the fraction is the time), their parts and texts.

use super::{clock, korean_lang};

/// Days since 1970-01-01 of a civil date.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + (m <= 2) as i64, m, doy - (153 * mp + 2) / 5 + 1)
}

/// A date's day number; months and days outside their range carry over.
pub fn serial(y: i64, m: i64, d: i64) -> f64 {
    let m0 = y * 12 + m - 1;
    (days_from_civil(m0.div_euclid(12), m0.rem_euclid(12) + 1, 1) + d - 1 + 25569) as f64
}

/// A time of day as a fraction (hours and minutes may carry over).
pub fn time(h: i64, m: i64, s: i64) -> f64 {
    (h * 3600 + m * 60 + s) as f64 / 86400.0
}

/// Joins a day and a time of day (before 1899 the time still counts forwards).
pub fn join(day: f64, time: f64) -> f64 {
    if day < 0.0 {
        day - time
    } else {
        day + time
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Parts {
    pub y: i64,
    pub m: i64,
    pub d: i64,
    pub h: i64,
    pub min: i64,
    pub s: i64,
    /// 1 = Sunday.
    pub weekday: i64,
    /// 1 = 1 January.
    pub yday: i64,
}

pub fn parts(date: f64) -> Parts {
    let mut day = date.trunc();
    let mut secs = ((date - day).abs() * 86400.0).round() as i64;
    if secs >= 86400 {
        secs -= 86400;
        day += 1.0;
    }
    let z = day as i64 - 25569;
    let (y, m, d) = civil_from_days(z);
    Parts { y, m, d, h: secs / 3600, min: secs / 60 % 60, s: secs % 60, weekday: (z + 4).rem_euclid(7) + 1, yday: z - days_from_civil(y, 1, 1) + 1 }
}

pub fn days_in_month(y: i64, m: i64) -> i64 {
    (serial(y, m + 1, 1) - serial(y, m, 1)) as i64
}

/// Adds months, keeping the day when the month has it.
pub fn add_months(date: f64, n: i64) -> f64 {
    let p = parts(date);
    let total = p.y * 12 + p.m - 1 + n;
    let (y, m) = (total.div_euclid(12), total.rem_euclid(12) + 1);
    join(serial(y, m, p.d.min(days_in_month(y, m))), (date - date.trunc()).abs())
}

pub fn this_year() -> i64 {
    parts(clock()).y
}

pub const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
pub const DAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
pub const KO_DAYS: [&str; 7] = ["일", "월", "화", "수", "목", "금", "토"];

/// A two-digit year: 00–29 → 2000s, 30–99 → 1900s.
fn full_year(y: i64, digits: usize) -> i64 {
    if digits > 2 {
        y
    } else if y < 30 {
        y + 2000
    } else {
        y + 1900
    }
}

/// Reads a date, a time or both from text ("12/31/2025", "2025-12-31 3:04 PM", "31 Dec 2025", "2025년 12월 31일").
pub fn parse(text: &str, year: i64, lang: &str) -> Option<f64> {
    let t = text.trim();
    if t.is_empty() {
        return None;
    }
    // Words, numbers and separators.
    #[derive(PartialEq, Debug)]
    enum P {
        Num(i64, usize),
        Word(String),
        Sep(char),
    }
    let mut items = Vec::new();
    let chars: Vec<char> = t.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let from = i;
        if c.is_ascii_digit() {
            while i < chars.len() && chars[i].is_ascii_digit() {
                i += 1;
            }
            let s: String = chars[from..i].iter().collect();
            if s.len() > 8 {
                return None;
            }
            items.push(P::Num(s.parse().ok()?, s.len()));
        } else if c.is_alphabetic() {
            while i < chars.len() && chars[i].is_alphabetic() {
                i += 1;
            }
            items.push(P::Word(chars[from..i].iter().collect::<String>().to_lowercase()));
        } else {
            if !c.is_whitespace() {
                items.push(P::Sep(c));
            }
            i += 1;
        }
    }
    // The time: numbers joined by colons, and the half of the day.
    let mut half: Option<bool> = None;
    items.retain(|p| match p {
        P::Word(w) if matches!(w.as_str(), "am" | "오전" | "a") => {
            half = Some(false);
            false
        }
        P::Word(w) if matches!(w.as_str(), "pm" | "오후" | "p") => {
            half = Some(true);
            false
        }
        P::Word(w) => !DAYS.iter().any(|d| d.to_lowercase() == *w || d[..3].to_lowercase() == *w) && !KO_DAYS.iter().any(|d| format!("{d}요일") == *w),
        _ => true,
    });
    let mut clock: Vec<i64> = Vec::new();
    let mut rest: Vec<P> = Vec::new();
    let mut it = items.into_iter().peekable();
    while let Some(p) = it.next() {
        match (&p, it.peek()) {
            (P::Num(n, _), Some(P::Sep(':'))) => {
                clock.push(*n);
                it.next();
                if let Some(P::Num(m, _)) = it.peek() {
                    let m = *m;
                    if let Some(P::Num(..)) = it.peek() {
                        it.next();
                    }
                    if matches!(it.peek(), Some(P::Sep(':'))) {
                        clock.push(m);
                        it.next();
                        match it.next() {
                            Some(P::Num(s, _)) => clock.push(s),
                            _ => return None,
                        }
                    } else {
                        clock.push(m);
                    }
                } else {
                    return None;
                }
            }
            (P::Num(n, _), Some(P::Word(w))) if matches!(w.as_str(), "시" | "분" | "초") => {
                let at = match w.as_str() {
                    "시" => 0,
                    "분" => 1,
                    _ => 2,
                };
                while clock.len() < at {
                    clock.push(0);
                }
                clock.push(*n);
                it.next();
            }
            _ => rest.push(p),
        }
    }
    // "3 PM"
    if clock.is_empty() && half.is_some() {
        match rest.pop() {
            Some(P::Num(n, _)) => clock.push(n),
            _ => return None,
        }
    }
    let mut tod = None;
    if !clock.is_empty() {
        let (mut h, m, s) = (clock[0], clock.get(1).copied().unwrap_or(0), clock.get(2).copied().unwrap_or(0));
        if let Some(pm) = half {
            if !(1..=12).contains(&h) && !(pm && h < 24) {
                return None;
            }
            h = if h >= 12 { h - 12 } else { h } + if pm { 12 } else { 0 };
        }
        if h > 23 || m > 59 || s > 59 {
            return None;
        }
        tod = Some(time(h, m, s));
    }
    // The date.
    let month_of = |w: &str| MONTHS.iter().position(|m| m.to_lowercase() == w || w.len() >= 3 && m.to_lowercase().starts_with(w)).map(|i| i as i64 + 1);
    let mut nums: Vec<(i64, usize)> = Vec::new();
    let mut month = None;
    let mut korean = false;
    let mut sep = None;
    for (i, p) in rest.iter().enumerate() {
        match p {
            P::Num(n, d) => nums.push((*n, *d)),
            P::Word(w) if matches!(w.as_str(), "년" | "월" | "일") => korean = true,
            P::Word(w) => {
                if month.is_some() {
                    return None;
                }
                month = Some((month_of(w)?, nums.len()));
            }
            P::Sep(c) if matches!(c, '/' | '-' | '.' | ',') && i > 0 => {
                if *c != ',' {
                    sep = Some(*c);
                }
            }
            // What is left after a weekday's name.
            P::Sep(',') => {}
            P::Sep(_) => return None,
        }
    }
    let day = if nums.is_empty() && month.is_none() {
        None
    } else {
        let (y, m, d) = match (month, nums.as_slice()) {
            (Some((m, _)), [(a, da), (b, db)]) => {
                if *da > 2 {
                    (*a, m, *b)
                } else {
                    (full_year(*b, *db), m, *a)
                }
            }
            (Some((m, at)), [(a, da)]) => {
                if *da > 2 || *a > 31 {
                    (full_year(*a, *da), m, 1)
                } else {
                    let _ = at;
                    (year, m, *a)
                }
            }
            (None, [(a, da), (b, _), (c, dc)]) => {
                if *da > 2 || korean || korean_lang(lang) && *a > 12 {
                    (full_year(*a, *da), *b, *c)
                } else if korean_lang(lang) && *dc <= 2 && sep == Some('-') {
                    (full_year(*a, *da), *b, *c)
                } else if *a > 12 && *b <= 12 {
                    (full_year(*c, *dc), *b, *a)
                } else {
                    (full_year(*c, *dc), *a, *b)
                }
            }
            (None, [(a, da), (b, db)]) if sep.is_some() && (sep != Some('.') || korean) || korean && nums.len() == 2 => {
                let ((a, da), (b, db)) = ((*a, *da), (*b, *db));
                if da > 2 {
                    (a, b, 1)
                } else if db > 2 {
                    (b, a, 1)
                } else if a > 12 && b <= 12 {
                    (year, b, a)
                } else {
                    (year, a, b)
                }
            }
            _ => return None,
        };
        if !(1..=12).contains(&m) || d < 1 || !(100..=9999).contains(&y) || d > days_in_month(y, m) {
            return None;
        }
        Some(serial(y, m, d))
    };
    match (day, tod) {
        (None, None) => None,
        (d, t) => Some(join(d.unwrap_or(0.0), t.unwrap_or(0.0))),
    }
}

/// The time as a clock shows it.
pub fn long_time(date: f64, lang: &str) -> String {
    let p = parts(date);
    let h = if p.h % 12 == 0 { 12 } else { p.h % 12 };
    if korean_lang(lang) {
        format!("{} {h}:{:02}:{:02}", if p.h < 12 { "오전" } else { "오후" }, p.min, p.s)
    } else {
        format!("{h}:{:02}:{:02} {}", p.min, p.s, if p.h < 12 { "AM" } else { "PM" })
    }
}

pub fn short_date(date: f64, lang: &str) -> String {
    let p = parts(date);
    if korean_lang(lang) {
        format!("{:04}-{:02}-{:02}", p.y, p.m, p.d)
    } else {
        format!("{}/{}/{:04}", p.m, p.d, p.y)
    }
}

pub fn long_date(date: f64, lang: &str) -> String {
    let p = parts(date);
    if korean_lang(lang) {
        format!("{}년 {}월 {}일 {}요일", p.y, p.m, p.d, KO_DAYS[p.weekday as usize - 1])
    } else {
        format!("{}, {} {}, {}", DAYS[p.weekday as usize - 1], MONTHS[p.m as usize - 1], p.d, p.y)
    }
}

/// A date as CStr gives it: the date, the time, or both, whichever it has.
pub fn general(date: f64, lang: &str) -> String {
    let p = parts(date);
    let has_time = p.h != 0 || p.min != 0 || p.s != 0;
    if date.trunc() == 0.0 {
        return long_time(date, lang);
    }
    if has_time {
        format!("{} {}", short_date(date, lang), long_time(date, lang))
    } else {
        short_date(date, lang)
    }
}

/// The week of the year (first day of the week 1 = Sunday; `rule` 1: the week of 1 January, 2: the
/// first with four days, 3: the first full week).
pub fn week_of(date: f64, first_day: i64, rule: i64) -> i64 {
    let p = parts(date);
    let start_of = |y: i64| {
        let jan1 = serial(y, 1, 1);
        let shift = (parts(jan1).weekday - first_day).rem_euclid(7);
        let start = jan1 - shift as f64;
        match rule {
            2 if shift > 3 => start + 7.0,
            3 if shift > 0 => start + 7.0,
            _ => start,
        }
    };
    let day = date.floor();
    let mut start = start_of(p.y);
    if day < start {
        start = start_of(p.y - 1);
    } else if rule != 1 && day >= start_of(p.y + 1) {
        start = start_of(p.y + 1);
    }
    ((day - start) / 7.0) as i64 + 1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serials_and_parts() {
        assert_eq!(serial(1899, 12, 30), 0.0);
        assert_eq!(serial(2000, 1, 1), 36526.0);
        assert_eq!(serial(2025, 14, 1), serial(2026, 2, 1));
        assert_eq!(serial(2024, 3, 0), serial(2024, 2, 29));
        let p = parts(serial(2026, 12, 19) + time(13, 5, 9));
        assert_eq!((p.y, p.m, p.d, p.h, p.min, p.s, p.weekday, p.yday), (2026, 12, 19, 13, 5, 9, 7, 353));
        assert_eq!(add_months(serial(2025, 1, 31), 1), serial(2025, 2, 28));
        assert_eq!(week_of(serial(2026, 1, 1), 1, 1), 1);
        assert_eq!(week_of(serial(2026, 12, 31), 2, 2), 53);
    }

    #[test]
    fn texts() {
        let d = serial(2025, 12, 31);
        for t in ["12/31/2025", "2025-12-31", "31 Dec 2025", "December 31, 2025", "Dec 31, 2025", "2025/12/31", "2025년 12월 31일", "31/12/2025", "Wednesday, December 31, 2025"] {
            assert_eq!(parse(t, 2025, "en"), Some(d), "{t}");
        }
        assert_eq!(parse("12/31", 2025, "en"), Some(d));
        assert_eq!(parse("3:30 PM", 2025, "en"), Some(time(15, 30, 0)));
        assert_eq!(parse("2025-12-31 오후 3:30:05", 2025, "ko"), Some(d + time(15, 30, 5)));
        assert_eq!(parse("12 AM", 2025, "en"), Some(0.0));
        for t in ["hello", "13/45/2025", "1.5", "25:00", "2/30/2025", "12", ""] {
            assert_eq!(parse(t, 2025, "en"), None, "{t}");
        }
        assert_eq!(general(d + time(9, 5, 0), "en"), "12/31/2025 9:05:00 AM");
        assert_eq!(general(d, "ko"), "2025-12-31");
        assert_eq!(long_date(d, "ko"), "2025년 12월 31일 수요일");
    }
}
