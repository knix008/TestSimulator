//! `Format(value, pattern)`: named formats and patterns for numbers, dates and text.

use super::dates::{self, parts, DAYS, KO_DAYS, MONTHS};
use super::error::Run;
use super::korean_lang;
use super::value::{round_even, Value};

/// Digits of |x| with `decimals` places, halves away from zero (as shown numbers are rounded).
pub fn fixed(x: f64, decimals: usize) -> String {
    let a = x.abs();
    if a >= 1e15 {
        return format!("{a:.decimals$}");
    }
    // What the shortest text of the number says decides a half (2.675 → 2.68).
    let text = super::value::double_text(a, 15);
    if text.contains('E') {
        return format!("{a:.decimals$}");
    }
    let (whole, frac) = text.split_once('.').unwrap_or((&text, ""));
    if frac.len() <= decimals {
        return if decimals == 0 { whole.to_string() } else { format!("{whole}.{frac:0<decimals$}") };
    }
    let mut digits: Vec<u8> = whole.bytes().chain(frac.bytes().take(decimals)).collect();
    if frac.as_bytes()[decimals] >= b'5' {
        let mut i = digits.len();
        loop {
            if i == 0 {
                digits.insert(0, b'1');
                break;
            }
            i -= 1;
            if digits[i] == b'9' {
                digits[i] = b'0';
            } else {
                digits[i] += 1;
                break;
            }
        }
    }
    let s = String::from_utf8(digits).unwrap_or_default();
    let at = s.len() - decimals;
    if decimals == 0 {
        s
    } else {
        format!("{}.{}", &s[..at], &s[at..])
    }
}

pub fn group(whole: &str) -> String {
    let mut out = String::new();
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

fn with_groups(x: f64, decimals: usize) -> String {
    let s = fixed(x, decimals);
    let (w, f) = s.split_once('.').unwrap_or((&s, ""));
    let sign = if x < 0.0 && s.chars().any(|c| c.is_ascii_digit() && c != '0') { "-" } else { "" };
    if f.is_empty() {
        format!("{sign}{}", group(w))
    } else {
        format!("{sign}{}.{f}", group(w))
    }
}

/// `Format(value, pattern, first_day, first_week)`.
pub fn format(value: &Value, pattern: &str, lang: &str, first_day: i64, first_week: i64) -> Run<String> {
    if matches!(value, Value::Null) {
        return Ok(String::new());
    }
    if pattern.is_empty() {
        return Ok(value.to_text()?.to_string());
    }
    let ko = korean_lang(lang);
    let number = match value {
        Value::Str(s) => super::value::parse_number(s),
        Value::Empty => None,
        v => v.to_f64().ok(),
    };
    let as_date = || match value {
        Value::Str(_) => value.to_date().ok(),
        Value::Empty => None,
        v => v.to_f64().ok(),
    };
    let currency = if ko { "₩" } else { "$" };
    // The named formats.
    let named = match pattern.to_ascii_lowercase().as_str() {
        "general number" => Some(number.map(|n| super::value::double_text(n, 15))),
        "currency" => Some(number.map(|n| {
            let s = with_groups(n.abs(), if ko { 0 } else { 2 });
            if n < 0.0 { if ko { format!("-{currency}{s}") } else { format!("({currency}{s})") } } else { format!("{currency}{s}") }
        })),
        "fixed" => Some(number.map(|n| format!("{}{}", if n < 0.0 { "-" } else { "" }, fixed(n, 2)))),
        "standard" => Some(number.map(|n| with_groups(n, 2))),
        "percent" => Some(number.map(|n| format!("{}{}%", if n < 0.0 { "-" } else { "" }, fixed(n * 100.0, 2)))),
        "scientific" => Some(number.map(|n| number_pattern(n, "0.00E+00", currency))),
        "yes/no" => Some(number.map(|n| if n != 0.0 { if ko { "예" } else { "Yes" } } else if ko { "아니요" } else { "No" }.to_string())),
        "true/false" => Some(number.map(|n| if n != 0.0 { "True" } else { "False" }.to_string())),
        "on/off" => Some(number.map(|n| if n != 0.0 { "On" } else { "Off" }.to_string())),
        "general date" => Some(as_date().map(|d| dates::general(d, lang))),
        "long date" => Some(as_date().map(|d| dates::long_date(d, lang))),
        "medium date" => Some(as_date().map(|d| date_pattern(d, "dd-mmm-yy", lang, first_day, first_week))),
        "short date" => Some(as_date().map(|d| dates::short_date(d, lang))),
        "long time" => Some(as_date().map(|d| dates::long_time(d, lang))),
        "medium time" => Some(as_date().map(|d| date_pattern(d, "hh:nn AM/PM", lang, first_day, first_week))),
        "short time" => Some(as_date().map(|d| date_pattern(d, "hh:nn", lang, first_day, first_week))),
        _ => None,
    };
    if let Some(text) = named {
        return Ok(match text {
            Some(t) => t,
            None => value.to_text()?.to_string(),
        });
    }
    let sections = split_sections(pattern);
    let first = sections[0];
    let bare = outside_quotes(first);
    if bare.contains(['@', '&', '<', '>', '!']) {
        let text = value.to_text()?;
        let p = if text.is_empty() && sections.len() > 1 { sections[1] } else { first };
        return Ok(text_pattern(&text, p));
    }
    let lower = bare.to_ascii_lowercase();
    let numeric = bare.contains(['0', '#']);
    if !numeric && lower.contains(['y', 'm', 'd', 'h', 'n', 's', 'q', 'w', 'c', 'a', 't', '/', ':']) {
        return Ok(match as_date() {
            Some(d) => date_pattern(d, pattern, lang, first_day, first_week),
            None => value.to_text()?.to_string(),
        });
    }
    let Some(n) = number else { return Ok(if matches!(value, Value::Empty) { String::new() } else { value.to_text()?.to_string() }) };
    let (p, n) = match sections.len() {
        1 => (first, n),
        _ if n < 0.0 && !sections[1].is_empty() => (sections[1], -n),
        _ if n == 0.0 && sections.len() > 2 && !sections[2].is_empty() => (sections[2], n),
        _ => (first, n),
    };
    Ok(number_pattern(n, p, currency))
}

/// The parts between `;`, not counting quoted ones.
fn split_sections(p: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut quoted = false;
    let mut escaped = false;
    let mut from = 0;
    for (i, c) in p.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        match c {
            '\\' => escaped = true,
            '"' => quoted = !quoted,
            ';' if !quoted => {
                out.push(&p[from..i]);
                from = i + 1;
            }
            _ => {}
        }
    }
    out.push(&p[from..]);
    out
}

fn outside_quotes(p: &str) -> String {
    let mut out = String::new();
    let mut quoted = false;
    let mut it = p.chars();
    while let Some(c) = it.next() {
        match c {
            '\\' => {
                it.next();
            }
            '"' => quoted = !quoted,
            _ if !quoted => out.push(c),
            _ => {}
        }
    }
    out
}

fn text_pattern(text: &str, p: &str) -> String {
    let bare = outside_quotes(p);
    let text = if bare.contains('<') {
        text.to_lowercase()
    } else if bare.contains('>') {
        text.to_uppercase()
    } else {
        text.to_string()
    };
    let places = bare.chars().filter(|c| matches!(c, '@' | '&')).count();
    let chars: Vec<char> = text.chars().collect();
    if places == 0 {
        return text;
    }
    let left = bare.contains('!');
    // Filled from the right: spare places come first.
    let mut pad = if left { 0 } else { places.saturating_sub(chars.len()) };
    let mut at = 0;
    let mut out = String::new();
    let mut seen = 0;
    let mut quoted = false;
    let mut it = p.chars();
    while let Some(c) = it.next() {
        match c {
            '\\' => out.extend(it.next()),
            '"' => quoted = !quoted,
            _ if quoted => out.push(c),
            '<' | '>' | '!' => {}
            '@' | '&' => {
                seen += 1;
                if pad > 0 {
                    pad -= 1;
                    if c == '@' {
                        out.push(' ');
                    }
                } else if at < chars.len() {
                    out.push(chars[at]);
                    at += 1;
                    if seen == places {
                        out.extend(&chars[at..]);
                        at = chars.len();
                    }
                } else if c == '@' {
                    out.push(' ');
                }
            }
            c => out.push(c),
        }
    }
    out
}

fn number_pattern(n: f64, p: &str, currency: &str) -> String {
    #[derive(PartialEq)]
    enum T {
        Digit(char),
        Point,
        Lit(String),
    }
    let mut toks: Vec<T> = Vec::new();
    let (mut percent, mut scale, mut grouped) = (0, 0, false);
    let mut exp: Option<(bool, usize, char)> = None;
    let chars: Vec<char> = p.chars().collect();
    let mut i = 0;
    let mut point = false;
    while i < chars.len() {
        match chars[i] {
            '0' | '#' => toks.push(T::Digit(chars[i])),
            '.' if !point => {
                point = true;
                toks.push(T::Point);
            }
            ',' => {
                // Between digits: thousands groups; right before the point or the end: divide by 1000.
                let before = toks.iter().any(|t| matches!(t, T::Digit(_)));
                let after = chars[i + 1..].iter().take_while(|c| matches!(c, '0' | '#' | ',')).any(|c| *c != ',');
                if before && after && !point {
                    grouped = true;
                } else if before && !after {
                    scale += 1;
                }
            }
            '%' => {
                percent += 1;
                toks.push(T::Lit("%".into()));
            }
            '"' => {
                let end = (i + 1..chars.len()).find(|&k| chars[k] == '"').unwrap_or(chars.len());
                toks.push(T::Lit(chars[i + 1..end].iter().collect()));
                i = end;
            }
            '\\' => {
                i += 1;
                if let Some(c) = chars.get(i) {
                    toks.push(T::Lit(c.to_string()));
                }
            }
            'E' | 'e' if matches!(chars.get(i + 1), Some('+' | '-')) && exp.is_none() => {
                let zeros = chars[i + 2..].iter().take_while(|c| **c == '0' || **c == '#').count();
                exp = Some((chars[i + 1] == '+', zeros, chars[i]));
                toks.push(T::Lit("\0".into()));
                i += 1 + zeros;
            }
            '¤' => toks.push(T::Lit(currency.into())),
            '*' | '_' => i += 1,
            c => toks.push(T::Lit(c.to_string())),
        }
        i += 1;
    }
    if !toks.iter().any(|t| matches!(t, T::Digit(_))) {
        // Only text: shown as it is.
        return toks.iter().map(|t| match t { T::Lit(s) => s.clone(), _ => ".".into() }).collect();
    }
    let mut x = n;
    for _ in 0..percent {
        x *= 100.0;
    }
    for _ in 0..scale {
        x /= 1000.0;
    }
    let at_point = toks.iter().position(|t| *t == T::Point).unwrap_or(toks.len());
    let int_digits = toks[..at_point].iter().filter(|t| matches!(t, T::Digit(_))).count();
    let decimals = toks[at_point..].iter().filter(|t| matches!(t, T::Digit(_))).count();
    let mut exponent = 0i32;
    if exp.is_some() && x != 0.0 {
        exponent = x.abs().log10().floor() as i32 - (int_digits.max(1) as i32 - 1);
        x /= 10f64.powi(exponent);
        if fixed(x, decimals).split('.').next().map_or(0, str::len) > int_digits.max(1) {
            exponent += 1;
            x /= 10.0;
        }
    }
    let shown = fixed(x, decimals);
    let (whole, frac) = shown.split_once('.').unwrap_or((&shown, ""));
    let whole = if whole == "0" { "" } else { whole };
    let negative = n < 0.0 && shown.chars().any(|c| c.is_ascii_digit() && c != '0');
    let mut out = String::new();
    if negative {
        out.push('-');
    }
    // The whole part: filled from the right into the places; more digits go to the first place.
    let first_zero = toks[..at_point].iter().position(|t| *t == T::Digit('0'));
    let min = match first_zero {
        Some(z) => toks[z..at_point].iter().filter(|t| matches!(t, T::Digit(_))).count(),
        None => 0,
    };
    let digits: Vec<char> = format!("{whole:0>min$}").chars().collect();
    let total = digits.len();
    let mut used = 0;
    let mut place = 0;
    let put = |out: &mut String, used: &mut usize, count: usize| {
        for _ in 0..count {
            out.push(digits[*used]);
            *used += 1;
            let left = total - *used;
            if grouped && left > 0 && left % 3 == 0 {
                out.push(',');
            }
        }
    };
    for t in &toks[..at_point] {
        match t {
            T::Digit(_) => {
                place += 1;
                let left_places = int_digits - place;
                let have = total - used;
                if have > left_places {
                    put(&mut out, &mut used, have - left_places);
                }
            }
            T::Lit(s) if s == "\0" => push_exp(&mut out, exp, exponent),
            T::Lit(s) => out.push_str(s),
            T::Point => {}
        }
    }
    // The fraction: trailing # places vanish with their zeros.
    let frac: Vec<char> = frac.chars().collect();
    let places: Vec<char> = toks[at_point..].iter().filter_map(|t| if let T::Digit(c) = t { Some(*c) } else { None }).collect();
    let mut keep = frac.len();
    while keep > 0 && frac[keep - 1] == '0' && places[keep - 1] == '#' {
        keep -= 1;
    }
    let mut k = 0;
    for t in toks.iter().skip(at_point) {
        match t {
            T::Point => out.push('.'),
            T::Digit(_) => {
                if k < keep {
                    out.push(frac[k]);
                }
                k += 1;
            }
            T::Lit(s) if s == "\0" => push_exp(&mut out, exp, exponent),
            T::Lit(s) => out.push_str(s),
        }
    }
    out
}

fn push_exp(out: &mut String, exp: Option<(bool, usize, char)>, n: i32) {
    if let Some((plus, zeros, e)) = exp {
        out.push(e);
        if n < 0 {
            out.push('-');
        } else if plus {
            out.push('+');
        }
        out.push_str(&format!("{:0>1$}", n.abs(), zeros));
    }
}

fn date_pattern(d: f64, pattern: &str, lang: &str, first_day: i64, first_week: i64) -> String {
    let p = parts(d);
    let ko = korean_lang(lang);
    let chars: Vec<char> = pattern.chars().collect();
    let lower: String = pattern.to_lowercase();
    let half = lower.contains("am/pm") || lower.contains("a/p") || lower.contains("ampm");
    let hour = if half { if p.h % 12 == 0 { 12 } else { p.h % 12 } } else { p.h };
    let mut out = String::new();
    let mut i = 0;
    // `m` right after an hour or before seconds means minutes.
    let mut after_hour = false;
    while i < chars.len() {
        let c = chars[i].to_ascii_lowercase();
        let rest: String = chars[i..].iter().take(5).collect::<String>().to_lowercase();
        if rest == "am/pm" {
            let up = chars[i] == 'A';
            let t = if p.h < 12 { "AM" } else { "PM" };
            out.push_str(&if up { t.to_string() } else { t.to_lowercase() });
            i += 5;
            continue;
        }
        if rest.starts_with("a/p") {
            let t = if p.h < 12 { "A" } else { "P" };
            out.push_str(&if chars[i] == 'A' { t.to_string() } else { t.to_lowercase() });
            i += 3;
            continue;
        }
        if rest.starts_with("ampm") {
            out.push_str(match (ko, p.h < 12) {
                (true, true) => "오전",
                (true, false) => "오후",
                (false, true) => "AM",
                _ => "PM",
            });
            i += 4;
            continue;
        }
        let run = chars[i..].iter().take_while(|x| x.to_ascii_lowercase() == c).count();
        let two = |n: i64, wide: bool| if wide { format!("{n:02}") } else { n.to_string() };
        let mut used = run;
        match c {
            'y' => match run {
                1 => out.push_str(&p.yday.to_string()),
                2 => out.push_str(&format!("{:02}", p.y % 100)),
                _ => {
                    out.push_str(&format!("{:04}", p.y));
                    used = run.min(4);
                }
            },
            'm' => {
                let next = chars[i + run..].iter().find(|x| x.is_ascii_alphabetic()).map(|x| x.to_ascii_lowercase());
                if run <= 2 && (after_hour || next == Some('s') && chars.get(i + run) == Some(&':')) {
                    out.push_str(&two(p.min, run == 2));
                } else {
                    match run {
                        1 | 2 => out.push_str(&two(p.m, run == 2)),
                        3 => out.push_str(&if ko { p.m.to_string() } else { MONTHS[p.m as usize - 1][..3].to_string() }),
                        _ => out.push_str(&if ko { format!("{}월", p.m) } else { MONTHS[p.m as usize - 1].to_string() }),
                    }
                }
            }
            'd' => {
                let w = p.weekday as usize - 1;
                match run {
                    1 | 2 => out.push_str(&two(p.d, run == 2)),
                    3 => out.push_str(if ko { KO_DAYS[w] } else { &DAYS[w][..3] }),
                    4 => out.push_str(&if ko { format!("{}요일", KO_DAYS[w]) } else { DAYS[w].to_string() }),
                    5 => out.push_str(&dates::short_date(d, lang)),
                    _ => out.push_str(&dates::long_date(d, lang)),
                }
            }
            'a' if run >= 3 => {
                let w = p.weekday as usize - 1;
                out.push_str(&if run == 3 { KO_DAYS[w].to_string() } else { format!("{}요일", KO_DAYS[w]) });
            }
            'w' => out.push_str(&if run == 1 { (p.weekday - first_day).rem_euclid(7) + 1 } else { dates::week_of(d, first_day, first_week) }.to_string()),
            'q' => out.push_str(&((p.m - 1) / 3 + 1).to_string()),
            'h' => out.push_str(&two(hour, run >= 2)),
            'n' => out.push_str(&two(p.min, run >= 2)),
            's' => out.push_str(&two(p.s, run >= 2)),
            't' if run >= 5 => out.push_str(&dates::long_time(d, lang)),
            'c' => {
                out.push_str(&dates::general(d, lang));
                used = 1;
            }
            '"' => {
                let end = (i + 1..chars.len()).find(|&k| chars[k] == '"').unwrap_or(chars.len());
                out.extend(&chars[i + 1..end]);
                i = end + 1;
                continue;
            }
            '\\' => {
                out.extend(chars.get(i + 1));
                i += 2;
                continue;
            }
            _ => {
                out.push(chars[i]);
                used = 1;
            }
        }
        if c.is_ascii_alphabetic() {
            after_hour = c == 'h';
        }
        i += used;
    }
    out
}

/// Round(x, n): halves to even.
pub fn round_to(x: f64, places: i32) -> f64 {
    let f = 10f64.powi(places);
    let y = x * f;
    // 2.675 * 100 is 267.49999…: what the number's text says decides.
    let t = super::value::double_text(y, 15).parse::<f64>().unwrap_or(y);
    let r = round_even(t) / f;
    if r.is_finite() {
        r
    } else {
        x
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn f(v: Value, p: &str) -> String {
        format(&v, p, "en", 1, 1).unwrap()
    }

    #[test]
    fn numbers() {
        for (x, p, want) in [
            (1234.567, "#,##0.00", "1,234.57"),
            (1234567.0, "#,##0", "1,234,567"),
            (0.5, "0%", "50%"),
            (5.0, "000", "005"),
            (0.0, "#,###", ""),
            (-5.0, "0.0", "-5.0"),
            (-5.0, "0;(0);zero", "(5)"),
            (0.0, "0;(0);\"zero\"", "zero"),
            (12345.0, "0.00E+00", "1.23E+04"),
            (3.14159, "0.###", "3.142"),
            (3.0, "0.###", "3."),
            (5551234567.0, "(000) 000-0000", "(555) 123-4567"),
            (2.675, "0.00", "2.68"),
            (1500000.0, "0.0,,\"M\"", "1.5M"),
            (7.0, "\"No. \"0", "No. 7"),
            (1234.5, "Standard", "1,234.50"),
            (1234.5, "Currency", "$1,234.50"),
            (0.256, "Percent", "25.60%"),
            (1.0, "Yes/No", "Yes"),
            (1234.0, "$#,##0", "$1,234"),
        ] {
            assert_eq!(f(Value::Double(x), p), want, "{x} {p}");
        }
        assert_eq!(f(Value::str("abc"), "0.00"), "abc");
        assert_eq!(f(Value::str("12"), "0.0"), "12.0");
    }

    #[test]
    fn dates_and_text() {
        let d = Value::Date(dates::serial(2026, 3, 9) + dates::time(15, 4, 5));
        for (p, want) in [
            ("yyyy-mm-dd", "2026-03-09"),
            ("hh:mm:ss", "15:04:05"),
            ("h:mm AM/PM", "3:04 PM"),
            ("dddd, mmmm d, yyyy", "Monday, March 9, 2026"),
            ("ddd mmm yy", "Mon Mar 26"),
            ("yyyymmdd_hhnnss", "20260309_150405"),
            ("q", "1"),
            ("ww", "11"),
            ("Short Date", "3/9/2026"),
            ("m/d/yyyy h:nn", "3/9/2026 15:04"),
        ] {
            assert_eq!(f(d.clone(), p), want, "{p}");
        }
        assert_eq!(format(&d, "yyyy\"년\" m\"월\" d\"일\" aaaa", "ko", 1, 1).unwrap(), "2026년 3월 9일 월요일");
        assert_eq!(f(Value::str("Hello"), ">"), "HELLO");
        assert_eq!(f(Value::str("ab"), "@@@@"), "  ab");
        assert_eq!(f(Value::str("ab"), "!@@@@"), "ab  ");
        assert_eq!(f(Value::str("12345"), "@@-@@@"), "12-345");
        assert_eq!(round_to(2.5, 0), 2.0);
        assert_eq!(round_to(1.005, 2), 1.0);
    }
}
