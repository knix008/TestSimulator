//! The built-in objects of the language: Object, Function, Array, String, Number, Boolean, Math, JSON,
//! RegExp, Date and the errors.

use super::{num_str, Ctl, Interp, Kind, Slot, O, V};
use std::rc::Rc;

type R<T> = Result<T, Ctl>;

const OBJECT: [&str; 11] = [
    "Object.keys", "Object.values", "Object.entries", "Object.assign", "Object.create", "Object.freeze", "Object.seal", "Object.defineProperty", "Object.getPrototypeOf", "Object.isFrozen",
    "Object.getOwnPropertyNames",
];
const OBJECT_P: [&str; 6] = ["Object.p.hasOwnProperty", "Object.p.toString", "Object.p.valueOf", "Object.p.isPrototypeOf", "Object.p.toLocaleString", "Object.p.propertyIsEnumerable"];
const FUNCTION_P: [&str; 4] = ["Function.p.call", "Function.p.apply", "Function.p.bind", "Function.p.toString"];
const ARRAY: [&str; 3] = ["Array.isArray", "Array.from", "Array.of"];
const ARRAY_P: [&str; 32] = [
    "Array.p.push", "Array.p.pop", "Array.p.shift", "Array.p.unshift", "Array.p.slice", "Array.p.splice", "Array.p.concat", "Array.p.join", "Array.p.reverse", "Array.p.indexOf",
    "Array.p.lastIndexOf", "Array.p.includes", "Array.p.sort", "Array.p.map", "Array.p.filter", "Array.p.forEach", "Array.p.reduce", "Array.p.reduceRight", "Array.p.some", "Array.p.every",
    "Array.p.find", "Array.p.findIndex", "Array.p.fill", "Array.p.toString", "Array.p.flat", "Array.p.keys", "Array.p.findLast", "Array.p.findLastIndex", "Array.p.at", "Array.p.entries",
    "Array.p.toLocaleString", "Array.p.values",
];
const STRING: [&str; 2] = ["String.fromCharCode", "String.fromCodePoint"];
const STRING_P: [&str; 32] = [
    "String.p.charAt", "String.p.charCodeAt", "String.p.codePointAt", "String.p.indexOf", "String.p.lastIndexOf", "String.p.includes", "String.p.startsWith", "String.p.endsWith",
    "String.p.slice", "String.p.substring", "String.p.substr", "String.p.toUpperCase", "String.p.toLowerCase", "String.p.toLocaleUpperCase", "String.p.toLocaleLowerCase", "String.p.trim",
    "String.p.trimStart", "String.p.trimEnd", "String.p.padStart", "String.p.padEnd", "String.p.repeat", "String.p.split", "String.p.replace", "String.p.replaceAll", "String.p.match",
    "String.p.search", "String.p.concat", "String.p.localeCompare", "String.p.toString", "String.p.valueOf", "String.p.at", "String.p.normalize",
];
const NUMBER: [&str; 4] = ["Number.isNaN", "Number.isFinite", "Number.isInteger", "Number.isSafeInteger"];
const NUMBER_P: [&str; 6] = ["Number.p.toFixed", "Number.p.toPrecision", "Number.p.toString", "Number.p.valueOf", "Number.p.toLocaleString", "Number.p.toExponential"];
const MATH: [&str; 27] = [
    "Math.abs", "Math.acos", "Math.asin", "Math.atan", "Math.atan2", "Math.ceil", "Math.cos", "Math.exp", "Math.floor", "Math.log", "Math.log10", "Math.log2", "Math.max", "Math.min",
    "Math.pow", "Math.random", "Math.round", "Math.sign", "Math.sin", "Math.sqrt", "Math.tan", "Math.trunc", "Math.cbrt", "Math.hypot", "Math.sinh", "Math.cosh", "Math.tanh",
];
const DATE: [&str; 3] = ["Date.now", "Date.parse", "Date.UTC"];
const DATE_P: [&str; 44] = [
    "Date.p.getTime", "Date.p.valueOf", "Date.p.getFullYear", "Date.p.getYear", "Date.p.getMonth", "Date.p.getDate", "Date.p.getDay", "Date.p.getHours", "Date.p.getMinutes",
    "Date.p.getSeconds", "Date.p.getMilliseconds", "Date.p.getTimezoneOffset", "Date.p.getUTCFullYear", "Date.p.getUTCMonth", "Date.p.getUTCDate", "Date.p.getUTCDay", "Date.p.getUTCHours",
    "Date.p.getUTCMinutes", "Date.p.getUTCSeconds", "Date.p.getUTCMilliseconds", "Date.p.setTime", "Date.p.setFullYear", "Date.p.setMonth", "Date.p.setDate", "Date.p.setHours",
    "Date.p.setMinutes", "Date.p.setSeconds", "Date.p.setMilliseconds", "Date.p.setUTCFullYear", "Date.p.setUTCMonth", "Date.p.setUTCDate", "Date.p.setUTCHours", "Date.p.setUTCMinutes",
    "Date.p.setUTCSeconds", "Date.p.toString", "Date.p.toDateString", "Date.p.toTimeString", "Date.p.toLocaleDateString", "Date.p.toLocaleTimeString", "Date.p.toLocaleString",
    "Date.p.toISOString", "Date.p.toJSON", "Date.p.toUTCString", "Date.p.setYear",
];
const GLOBALS: [&str; 10] = ["parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "decodeURIComponent", "encodeURI", "decodeURI", "escape", "unescape"];
const CTORS: [&str; 13] = ["Object", "Function", "Array", "String", "Number", "Boolean", "RegExp", "Date", "Error", "TypeError", "RangeError", "SyntaxError", "ReferenceError"];

pub fn install(it: &mut Interp) {
    let g = it.global.clone();
    let protos = [
        ("Object", it.p.object.clone()),
        ("Function", it.p.function.clone()),
        ("Array", it.p.array.clone()),
        ("String", it.p.string.clone()),
        ("Number", it.p.number.clone()),
        ("Boolean", it.p.boolean.clone()),
        ("RegExp", it.p.regexp.clone()),
        ("Date", it.p.date.clone()),
        ("Error", it.p.error.clone()),
    ];
    for name in CTORS {
        let f = it.native(name, V::Undef);
        let proto = match protos.iter().find(|p| p.0 == name) {
            Some(p) => p.1.clone(),
            None => {
                // TypeError and the others share the error's methods.
                let p = it.new_obj("Error", Some(it.p.error.clone()), Kind::Plain);
                p.borrow_mut().set_own("name", V::str(name));
                p
            }
        };
        proto.borrow_mut().set_own("constructor", f.clone());
        if let V::Obj(o) = &f {
            o.borrow_mut().set_own("prototype", V::Obj(proto));
        }
        g.borrow_mut().set_own(name, f);
    }
    let ctor = |it: &mut Interp, n: &str| it.global.borrow().own(n).and_then(|s| if let Slot::Val(V::Obj(o)) = s { Some(o.clone()) } else { None }).expect("constructor");
    let (o, a, s, n, d) = (ctor(it, "Object"), ctor(it, "Array"), ctor(it, "String"), ctor(it, "Number"), ctor(it, "Date"));
    it.methods(&o, &OBJECT, "Object.");
    it.methods(&a, &ARRAY, "Array.");
    it.methods(&s, &STRING, "String.");
    it.methods(&n, &NUMBER, "Number.");
    it.methods(&d, &DATE, "Date.");
    let (po, pf, pa, ps, pn, pd) = (it.p.object.clone(), it.p.function.clone(), it.p.array.clone(), it.p.string.clone(), it.p.number.clone(), it.p.date.clone());
    it.methods(&po, &OBJECT_P, "Object.p.");
    it.methods(&pf, &FUNCTION_P, "Function.p.");
    it.methods(&pa, &ARRAY_P, "Array.p.");
    it.methods(&ps, &STRING_P, "String.p.");
    it.methods(&pn, &NUMBER_P, "Number.p.");
    it.methods(&pd, &DATE_P, "Date.p.");
    let (pb, pr, pe) = (it.p.boolean.clone(), it.p.regexp.clone(), it.p.error.clone());
    it.methods(&pb, &["Boolean.p.toString", "Boolean.p.valueOf"], "Boolean.p.");
    it.methods(&pr, &["RegExp.p.test", "RegExp.p.exec", "RegExp.p.toString"], "RegExp.p.");
    it.methods(&pe, &["Error.p.toString"], "Error.p.");
    pe.borrow_mut().set_own("name", V::str("Error"));
    pe.borrow_mut().set_own("message", V::str(""));
    for (k, v) in [
        ("MAX_VALUE", f64::MAX),
        ("MIN_VALUE", 5e-324),
        ("EPSILON", f64::EPSILON),
        ("MAX_SAFE_INTEGER", 9007199254740991.0),
        ("MIN_SAFE_INTEGER", -9007199254740991.0),
        ("NaN", f64::NAN),
        ("POSITIVE_INFINITY", f64::INFINITY),
        ("NEGATIVE_INFINITY", f64::NEG_INFINITY),
    ] {
        n.borrow_mut().set_own(k, V::Num(v));
    }
    for k in ["parseFloat", "parseInt"] {
        let f = it.native(if k == "parseFloat" { "parseFloat" } else { "parseInt" }, V::Undef);
        n.borrow_mut().set_own(k, f);
    }
    let math = it.plain();
    it.methods(&math, &MATH, "Math.");
    for (k, v) in [
        ("PI", std::f64::consts::PI),
        ("E", std::f64::consts::E),
        ("LN2", std::f64::consts::LN_2),
        ("LN10", std::f64::consts::LN_10),
        ("LOG2E", std::f64::consts::LOG2_E),
        ("LOG10E", std::f64::consts::LOG10_E),
        ("SQRT2", std::f64::consts::SQRT_2),
        ("SQRT1_2", std::f64::consts::FRAC_1_SQRT_2),
    ] {
        math.borrow_mut().set_own(k, V::Num(v));
    }
    g.borrow_mut().set_own("Math", V::Obj(math));
    let json = it.plain();
    it.methods(&json, &["JSON.stringify", "JSON.parse"], "JSON.");
    g.borrow_mut().set_own("JSON", V::Obj(json));
    it.methods(&g, &GLOBALS, "");
    g.borrow_mut().set_own("NaN", V::Num(f64::NAN));
    g.borrow_mut().set_own("Infinity", V::Num(f64::INFINITY));
    g.borrow_mut().set_own("undefined", V::Undef);
    g.borrow_mut().set_own("globalThis", V::Obj(g.clone()));
}

/// A pattern of the language as the regular expressions of the core read it.
pub fn regex_source(src: &str) -> String {
    let mut out = String::new();
    let c: Vec<char> = src.chars().collect();
    let mut i = 0;
    let mut class = false;
    while i < c.len() {
        match c[i] {
            '\\' if i + 1 < c.len() => {
                let n = c[i + 1];
                match n {
                    '/' => out.push('/'),
                    'd' | 'D' | 'w' | 'W' | 's' | 'S' | 'b' | 'B' | 'n' | 't' | 'r' | 'f' | 'v' | '\\' | '.' | '*' | '+' | '?' | '(' | ')' | '[' | ']' | '{' | '}' | '|' | '^' | '$' | '-' => {
                        out.push('\\');
                        out.push(n);
                    }
                    'u' if i + 5 < c.len() => {
                        let h: String = c[i + 2..i + 6].iter().collect();
                        out += &format!("\\x{{{h}}}");
                        i += 6;
                        continue;
                    }
                    'x' if i + 3 < c.len() => {
                        let h: String = c[i + 2..i + 4].iter().collect();
                        out += &format!("\\x{h}");
                        i += 4;
                        continue;
                    }
                    '0' => out += "\\x00",
                    n if n.is_ascii_digit() => {
                        out.push('\\');
                        out.push(n);
                    }
                    n if n.is_alphanumeric() => out.push(n),
                    n => {
                        out.push('\\');
                        out.push(n);
                    }
                }
                i += 2;
                continue;
            }
            '[' if !class => {
                // `[^]` is any character.
                if c.get(i + 1) == Some(&'^') && c.get(i + 2) == Some(&']') {
                    out += "[\\s\\S]";
                    i += 3;
                    continue;
                }
                class = true;
                out.push('[');
            }
            ']' if class => {
                class = false;
                out.push(']');
            }
            x => out.push(x),
        }
        i += 1;
    }
    out
}

pub fn regexp(it: &mut Interp, src: &str, flags: &str) -> R<V> {
    let re = regex_lite::RegexBuilder::new(&regex_source(src))
        .case_insensitive(flags.contains('i'))
        .multi_line(flags.contains('m'))
        .dot_matches_new_line(flags.contains('s'))
        .build()
        .map_err(|e| it.error("SyntaxError", &format!("invalid pattern /{src}/: {e}")))?;
    let p = it.p.regexp.clone();
    let o = it.new_obj("RegExp", Some(p), Kind::Re(Rc::new(re), src.into(), flags.into()));
    o.borrow_mut().set_own("lastIndex", V::Num(0.0));
    Ok(V::Obj(o))
}

fn arg(args: &[V], i: usize) -> V {
    args.get(i).cloned().unwrap_or(V::Undef)
}

/// Byte offset of the `n`-th character.
fn byte_at(s: &str, n: usize) -> usize {
    s.char_indices().nth(n).map_or(s.len(), |(b, _)| b)
}
fn char_at_byte(s: &str, b: usize) -> usize {
    s[..b.min(s.len())].chars().count()
}

/// A position argument against a length: negatives from the end (`rel`), clamped.
fn rel(n: f64, len: usize, from_end: bool) -> usize {
    if n.is_nan() {
        return 0;
    }
    if n < 0.0 && from_end {
        return (len as f64 + n).max(0.0) as usize;
    }
    n.max(0.0).min(len as f64) as usize
}

fn array_of(v: &V) -> Option<O> {
    match v {
        V::Obj(o) if matches!(o.borrow().kind, Kind::Array(_)) => Some(o.clone()),
        _ => None,
    }
}

fn with_array<T>(it: &mut Interp, this: &V, f: impl FnOnce(&mut Vec<V>) -> T) -> R<T> {
    match array_of(this) {
        Some(o) => {
            let mut b = o.borrow_mut();
            let Kind::Array(a) = &mut b.kind else { unreachable!() };
            Ok(f(a))
        }
        None => Err(it.type_err("not an array")),
    }
}

fn this_str(it: &mut Interp, this: &V) -> R<Rc<str>> {
    match this {
        V::Undef | V::Null => Err(it.type_err("a string method called on nothing")),
        V::Obj(o) if matches!(o.borrow().kind, Kind::Boxed(V::Str(_))) => {
            let Kind::Boxed(V::Str(s)) = &o.borrow().kind else { unreachable!() };
            Ok(s.clone())
        }
        v => it.to_str(v),
    }
}

fn this_num(it: &mut Interp, this: &V) -> R<f64> {
    match this {
        V::Num(n) => Ok(*n),
        V::Obj(o) => match &o.borrow().kind {
            Kind::Boxed(V::Num(n)) => Ok(*n),
            _ => Err(it.type_err("not a number")),
        },
        _ => Err(it.type_err("not a number")),
    }
}

fn this_date(it: &mut Interp, this: &V) -> R<(O, f64)> {
    match this {
        V::Obj(o) => match &o.borrow().kind {
            Kind::Date(t) => Ok((o.clone(), *t)),
            _ => Err(it.type_err("not a date")),
        },
        _ => Err(it.type_err("not a date")),
    }
}

// ───────────────────────── dates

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

/// Milliseconds since 1970 of a date and time; months from 0, and too large parts carry over.
pub fn make_time(y: f64, mo: f64, d: f64, h: f64, mi: f64, s: f64, ms: f64) -> f64 {
    if ![y, mo, d, h, mi, s, ms].iter().all(|x| x.is_finite()) {
        return f64::NAN;
    }
    let ym = y + (mo / 12.0).floor();
    let mn = mo.rem_euclid(12.0);
    let days = days_from_civil(ym as i64, mn as i64 + 1, 1) as f64 + d - 1.0;
    days * 86_400_000.0 + h * 3_600_000.0 + mi * 60_000.0 + s * 1000.0 + ms
}

/// Year, month (0-11), day, hours, minutes, seconds, milliseconds, weekday of a time.
pub fn parts(t: f64) -> [i64; 8] {
    let days = (t / 86_400_000.0).floor() as i64;
    let rest = t as i64 - days * 86_400_000;
    let (y, m, d) = civil_from_days(days);
    [y, m - 1, d, rest / 3_600_000, rest / 60_000 % 60, rest / 1000 % 60, rest % 1000, (days + 4).rem_euclid(7)]
}

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/// A date written as text: ISO 8601, `mm/dd/yyyy`, or `Mon dd yyyy hh:mm:ss`.
pub fn parse_date(s: &str, tz: f64) -> f64 {
    let s = s.trim();
    let nums: Vec<f64> = s.split(|c: char| !c.is_ascii_digit()).filter(|p| !p.is_empty()).filter_map(|p| p.parse().ok()).collect();
    let month = MONTHS.iter().position(|m| s.to_lowercase().contains(&m.to_lowercase()));
    let local = |y: f64, mo: f64, d: f64, h: f64, mi: f64, se: f64| make_time(y, mo, d, h, mi, se, 0.0) - tz * 60_000.0;
    let g = |i: usize| nums.get(i).copied().unwrap_or(0.0);
    if s.len() >= 10 && s.as_bytes()[4] == b'-' && s.as_bytes()[7] == b'-' {
        let base = make_time(g(0), g(1) - 1.0, g(2), g(3), g(4), g(5), 0.0);
        // A zone written after the time; a date alone counts as UTC, a time without zone as local.
        let rest = &s[10..];
        if rest.ends_with('Z') || nums.len() <= 3 {
            return base;
        }
        if let Some(p) = rest.rfind(['+', '-']).filter(|p| *p > 3) {
            let z: Vec<f64> = rest[p + 1..].split(':').filter_map(|x| x.parse().ok()).collect();
            let off = z.first().copied().unwrap_or(0.0) * 60.0 + z.get(1).copied().unwrap_or(0.0);
            return base - if &rest[p..p + 1] == "-" { -off } else { off } * 60_000.0;
        }
        return base - tz * 60_000.0;
    }
    match month {
        Some(mo) if nums.len() >= 2 => {
            let (d, y) = if g(0) > 31.0 { (g(1), g(0)) } else { (g(0), g(1)) };
            local(y, mo as f64, d, g(2), g(3), g(4))
        }
        None if nums.len() >= 3 && s.contains('/') => {
            let y = if g(2) < 100.0 { g(2) + 1900.0 } else { g(2) };
            local(y, g(0) - 1.0, g(1), g(3), g(4), g(5))
        }
        _ => f64::NAN,
    }
}

fn date_string(t: f64, tz: f64, what: &str) -> String {
    if t.is_nan() {
        return "Invalid Date".into();
    }
    let p = parts(t + tz * 60_000.0);
    let zone = format!("GMT{}{:02}{:02}", if tz < 0.0 { '-' } else { '+' }, (tz.abs() / 60.0) as i64, (tz.abs() % 60.0) as i64);
    let date = format!("{} {} {:02} {}", DAYS[p[7] as usize], MONTHS[p[1] as usize], p[2], p[0]);
    let time = format!("{:02}:{:02}:{:02}", p[3], p[4], p[5]);
    match what {
        "date" => date,
        "time" => format!("{time} {zone}"),
        "localeDate" => format!("{}/{}/{}", p[1] + 1, p[2], p[0]),
        "localeTime" => format!("{}:{:02}:{:02} {}", (p[3] + 11) % 12 + 1, p[4], p[5], if p[3] < 12 { "AM" } else { "PM" }),
        "locale" => format!("{}/{}/{}, {}:{:02}:{:02} {}", p[1] + 1, p[2], p[0], (p[3] + 11) % 12 + 1, p[4], p[5], if p[3] < 12 { "AM" } else { "PM" }),
        "iso" => {
            let u = parts(t);
            format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z", u[0], u[1] + 1, u[2], u[3], u[4], u[5], u[6])
        }
        "utc" => {
            let u = parts(t);
            format!("{}, {:02} {} {} {:02}:{:02}:{:02} GMT", DAYS[u[7] as usize], u[2], MONTHS[u[1] as usize], u[0], u[3], u[4], u[5])
        }
        _ => format!("{date} {time} {zone}"),
    }
}

/// The number with a fixed count of decimals, as `toFixed` writes it.
pub fn fixed(n: f64, d: usize) -> String {
    if !n.is_finite() {
        return num_str(n);
    }
    if n.abs() >= 1e21 {
        return num_str(n);
    }
    // Rounded half away from zero on the decimal the number is written as.
    let s = format!("{:.*}", d, n);
    // A tie only when the exact value ends in a 5 right after the last decimal (the printer rounds ties to even).
    let exact = format!("{:.*}", d + 1100, n.abs());
    let tail = &exact[exact.find('.').map_or(exact.len(), |p| p + 1 + d)..];
    if tail.starts_with('5') && tail[1..].bytes().all(|c| c == b'0') {
        let back: f64 = s.parse().unwrap_or(n);
        if back.abs() < n.abs() {
            return format!("{:.*}", d, back + 10f64.powi(-(d as i32)) * n.signum());
        }
    }
    if s.starts_with('-') && s[1..].chars().all(|c| c == '0' || c == '.') {
        return s[1..].to_string();
    }
    s
}

fn radix_str(mut n: f64, radix: u32) -> String {
    if radix == 10 || !n.is_finite() {
        return num_str(n);
    }
    let neg = n < 0.0;
    n = n.abs();
    let mut int = n.trunc();
    let mut frac = n - int;
    let mut digits = Vec::new();
    if int == 0.0 {
        digits.push('0');
    }
    while int > 0.0 && digits.len() < 1100 {
        let d = (int % radix as f64) as u32;
        digits.push(std::char::from_digit(d, radix).unwrap_or('0'));
        int = (int / radix as f64).floor();
    }
    digits.reverse();
    let mut s: String = digits.into_iter().collect();
    if frac > 0.0 {
        s.push('.');
        for _ in 0..20 {
            frac *= radix as f64;
            let d = frac.trunc() as u32;
            s.push(std::char::from_digit(d, radix).unwrap_or('0'));
            frac -= d as f64;
            if frac <= 0.0 {
                break;
            }
        }
    }
    if neg {
        format!("-{s}")
    } else {
        s
    }
}

fn uri_encode(s: &str, keep: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        let c = *b as char;
        if c.is_ascii_alphanumeric() || keep.contains(c) {
            out.push(c);
        } else {
            out += &format!("%{b:02X}");
        }
    }
    out
}

fn uri_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            out.push(u8::from_str_radix(s.get(i + 1..i + 3)?, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn json_quote(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_default()
}

fn stringify(it: &mut Interp, v: &V, indent: &str, cur: &str, depth: u32) -> R<Option<String>> {
    if depth > 64 {
        return Err(it.type_err("JSON: too deep or circular"));
    }
    let v = if let V::Obj(_) = v {
        let tj = it.get(v, "toJSON")?;
        if it.callable(&tj) {
            it.call(&tj, v.clone(), vec![])?
        } else {
            v.clone()
        }
    } else {
        v.clone()
    };
    Ok(Some(match &v {
        V::Undef => return Ok(None),
        V::Null => "null".into(),
        V::Bool(b) => b.to_string(),
        V::Num(n) => {
            if n.is_finite() {
                num_str(*n)
            } else {
                "null".into()
            }
        }
        V::Str(s) => json_quote(s),
        V::Obj(o) => {
            if it.callable(&v) {
                return Ok(None);
            }
            if let Kind::Boxed(b) = &o.borrow().kind {
                let b = b.clone();
                return stringify(it, &b, indent, cur, depth + 1);
            }
            let inner = format!("{cur}{indent}");
            let (open, close, nl, sep) = if indent.is_empty() { ("", "", "", ":") } else { ("\n", "\n", "\n", ": ") };
            let is_arr = array_of(&v).is_some();
            let mut parts = Vec::new();
            if is_arr {
                for x in it.items(&v)? {
                    parts.push(format!("{inner}{}", stringify(it, &x, indent, &inner, depth + 1)?.unwrap_or_else(|| "null".into())));
                }
            } else {
                for k in it.keys(&v) {
                    let x = it.get(&v, &k)?;
                    if let Some(s) = stringify(it, &x, indent, &inner, depth + 1)? {
                        parts.push(format!("{inner}{}{sep}{s}", json_quote(&k)));
                    }
                }
            }
            let (a, b) = if is_arr { ("[", "]") } else { ("{", "}") };
            if parts.is_empty() {
                format!("{a}{b}")
            } else {
                format!("{a}{open}{}{close}{cur}{b}", parts.join(&format!(",{nl}")))
            }
        }
    }))
}

fn sort_items(it: &mut Interp, items: &mut [V], cmp: &V) -> R<()> {
    // Insertion sort with the script's comparison (merge sort for long lists): stable, and errors pass.
    let n = items.len();
    if n < 2 {
        return Ok(());
    }
    let less = |it: &mut Interp, a: &V, b: &V| -> R<bool> {
        if matches!(a, V::Undef) {
            return Ok(false);
        }
        if matches!(b, V::Undef) {
            return Ok(true);
        }
        if it.callable(cmp) {
            let r = it.call(cmp, V::Undef, vec![a.clone(), b.clone()])?;
            Ok(it.to_num(&r)? < 0.0)
        } else {
            let (x, y) = (it.to_str(a)?, it.to_str(b)?);
            Ok(x.encode_utf16().lt(y.encode_utf16()))
        }
    };
    let mut buf: Vec<V> = items.to_vec();
    let mut width = 1;
    while width < n {
        let mut i = 0;
        while i < n {
            let mid = (i + width).min(n);
            let end = (i + 2 * width).min(n);
            let (mut a, mut b, mut k) = (i, mid, i);
            while a < mid && b < end {
                if less(it, &items[b], &items[a])? {
                    buf[k] = items[b].clone();
                    b += 1;
                } else {
                    buf[k] = items[a].clone();
                    a += 1;
                }
                k += 1;
            }
            while a < mid {
                buf[k] = items[a].clone();
                a += 1;
                k += 1;
            }
            while b < end {
                buf[k] = items[b].clone();
                b += 1;
                k += 1;
            }
            i += 2 * width;
        }
        items.clone_from_slice(&buf);
        width *= 2;
    }
    Ok(())
}

/// The match of a pattern from character `from`: the groups (as values) and where it starts.
fn re_match(it: &mut Interp, re: &regex_lite::Regex, s: &str, from: usize) -> Option<(Vec<V>, usize, usize)> {
    let b = byte_at(s, from);
    let caps = re.captures_at(s, b)?;
    let m = caps.get(0)?;
    let groups = (0..caps.len()).map(|i| caps.get(i).map(|g| V::str(g.as_str())).unwrap_or(V::Undef)).collect();
    let _ = it;
    Some((groups, char_at_byte(s, m.start()), char_at_byte(s, m.end())))
}

fn regex_of(v: &V) -> Option<(Rc<regex_lite::Regex>, Rc<str>)> {
    match v {
        V::Obj(o) => match &o.borrow().kind {
            Kind::Re(r, _, f) => Some((r.clone(), f.clone())),
            _ => None,
        },
        _ => None,
    }
}

/// A replacement text with `$&`, `$1`, `` $` ``, `$'`, `$$` filled in.
fn expand(rep: &str, groups: &[V], s: &str, at: usize, end: usize) -> String {
    let mut out = String::new();
    let c: Vec<char> = rep.chars().collect();
    let mut i = 0;
    let g = |k: usize| match groups.get(k) {
        Some(V::Str(x)) => x.to_string(),
        _ => String::new(),
    };
    while i < c.len() {
        if c[i] == '$' && i + 1 < c.len() {
            match c[i + 1] {
                '$' => {
                    out.push('$');
                    i += 2;
                    continue;
                }
                '&' => {
                    out += &g(0);
                    i += 2;
                    continue;
                }
                '`' => {
                    out += &s.chars().take(at).collect::<String>();
                    i += 2;
                    continue;
                }
                '\'' => {
                    out += &s.chars().skip(end).collect::<String>();
                    i += 2;
                    continue;
                }
                d if d.is_ascii_digit() => {
                    let two = c.get(i + 2).filter(|x| x.is_ascii_digit()).map(|x| (d as usize - 48) * 10 + (*x as usize - 48));
                    if let Some(n) = two.filter(|n| *n > 0 && *n < groups.len()) {
                        out += &g(n);
                        i += 3;
                        continue;
                    }
                    let n = d as usize - 48;
                    if n > 0 && n < groups.len() {
                        out += &g(n);
                        i += 2;
                        continue;
                    }
                }
                _ => {}
            }
        }
        out.push(c[i]);
        i += 1;
    }
    out
}

fn replace(it: &mut Interp, s: &str, pat: &V, rep: &V, all: bool) -> R<V> {
    let mut out = String::new();
    let mut last = 0; // in characters
    let chars = s.chars().count();
    let fun = it.callable(rep);
    let rep_s = if fun { "".into() } else { it.to_str(rep)? };
    let mut found: Vec<(Vec<V>, usize, usize)> = Vec::new();
    if let Some((re, flags)) = regex_of(pat) {
        let global = all || flags.contains('g');
        let mut from = 0;
        while from <= chars {
            let Some((g, a, b)) = re_match(it, &re, s, from) else { break };
            found.push((g, a, b));
            if !global {
                break;
            }
            from = if b == a { b + 1 } else { b };
            it.tick_light()?;
        }
    } else {
        let p = it.to_str(pat)?;
        let pc = p.chars().count();
        let mut from = 0;
        while let Some(b) = s.get(byte_at(s, from)..).and_then(|r| r.find(&*p)) {
            let a = from + char_at_byte(&s[byte_at(s, from)..], b);
            found.push((vec![V::Str(p.clone())], a, a + pc));
            if !all {
                break;
            }
            from = a + pc.max(1);
            if from > chars {
                break;
            }
        }
    }
    for (g, a, b) in found {
        out += &s.chars().skip(last).take(a - last).collect::<String>();
        if fun {
            let mut args = g.clone();
            args.push(V::Num(a as f64));
            args.push(V::str(s));
            let r = it.call(rep, V::Undef, args)?;
            out += &it.to_str(&r)?;
        } else {
            out += &expand(&rep_s, &g, s, a, b);
        }
        last = b;
    }
    out += &s.chars().skip(last).collect::<String>();
    Ok(V::Str(out.into()))
}

impl Interp<'_> {
    fn tick_light(&mut self) -> R<()> {
        self.steps += 1;
        if self.steps > self.limit {
            return Err(self.error("RangeError", "the script ran too long"));
        }
        Ok(())
    }
}

fn locale_num(n: f64, min_dec: usize, max_dec: usize) -> String {
    let s = fixed(n.abs(), max_dec);
    let (int, frac) = s.split_once('.').unwrap_or((&s, ""));
    let mut frac = frac.trim_end_matches('0').to_string();
    while frac.len() < min_dec {
        frac.push('0');
    }
    let mut g = String::new();
    for (i, c) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            g.push(',');
        }
        g.push(c);
    }
    format!("{}{g}{}{frac}", if n < 0.0 { "-" } else { "" }, if frac.is_empty() { "" } else { "." })
}

pub fn call(it: &mut Interp, name: &'static str, data: &V, this: V, args: Vec<V>, new: bool) -> R<V> {
    let a0 = arg(&args, 0);
    let a1 = arg(&args, 1);
    let num = |it: &mut Interp, i: usize| -> R<f64> { it.to_num(&arg(&args, i)) };
    match name {
        // ── the host's methods
        "@host" => {
            let items = it.items(data)?;
            let obj = items.first().cloned().unwrap_or(V::Undef);
            let m = match items.get(1) {
                Some(V::Str(m)) => m.to_string(),
                _ => return Err(it.type_err("a method of the document lost its name")),
            };
            let (kind, key) = match &obj {
                V::Obj(o) => match &o.borrow().kind {
                    Kind::Host(k, key) => (k.clone(), key.clone()),
                    _ => return Ok(V::Undef),
                },
                _ => return Ok(V::Undef),
            };
            let js: Vec<serde_json::Value> = args.iter().map(|x| it.to_json(x, 0)).collect::<R<Vec<_>>>()?;
            match it.host.call(&kind, &key, &m, &js) {
                Ok(h) => Ok(it.from_hv(h, &obj, &m)),
                Err(e) => {
                    if e.starts_with('\u{0}') {
                        // The script waits for the person: it stops where it is, beyond any catch.
                        it.halt();
                    }
                    Err(it.error("Error", &e))
                }
            }
        }
        // ── constructors and conversions
        "Object" => Ok(match a0 {
            V::Obj(_) => a0,
            V::Undef | V::Null => V::Obj(it.plain()),
            v => {
                let p = match &v {
                    V::Str(_) => it.p.string.clone(),
                    V::Num(_) => it.p.number.clone(),
                    _ => it.p.boolean.clone(),
                };
                V::Obj(it.new_obj("Object", Some(p), Kind::Boxed(v)))
            }
        }),
        "Function" => Err(it.error("EvalError", "making functions from text is not allowed")),
        "Array" => {
            if args.len() == 1 {
                if let V::Num(n) = a0 {
                    if n < 0.0 || n.fract() != 0.0 || n > 1e7 {
                        return Err(it.error("RangeError", "invalid array length"));
                    }
                    return Ok(it.array(vec![V::Undef; n as usize]));
                }
            }
            Ok(it.array(args))
        }
        "String" => {
            let s = if args.is_empty() { "".into() } else { it.to_str(&a0)? };
            if new {
                let p = it.p.string.clone();
                return Ok(V::Obj(it.new_obj("String", Some(p), Kind::Boxed(V::Str(s)))));
            }
            Ok(V::Str(s))
        }
        "Number" => {
            let n = if args.is_empty() { 0.0 } else { it.to_num(&a0)? };
            if new {
                let p = it.p.number.clone();
                return Ok(V::Obj(it.new_obj("Number", Some(p), Kind::Boxed(V::Num(n)))));
            }
            Ok(V::Num(n))
        }
        "Boolean" => {
            let b = Interp::truthy(&a0);
            if new {
                let p = it.p.boolean.clone();
                return Ok(V::Obj(it.new_obj("Boolean", Some(p), Kind::Boxed(V::Bool(b)))));
            }
            Ok(V::Bool(b))
        }
        "RegExp" => {
            if let Some((_, f)) = regex_of(&a0) {
                let src = it.get(&a0, "source")?;
                let src = it.to_str(&src)?;
                let flags = if matches!(a1, V::Undef) { f } else { it.to_str(&a1)? };
                return regexp(it, &src, &flags);
            }
            let src = if matches!(a0, V::Undef) { "(?:)".into() } else { it.to_str(&a0)? };
            let flags = if matches!(a1, V::Undef) { "".into() } else { it.to_str(&a1)? };
            regexp(it, &src, &flags)
        }
        "Date" => {
            if !new {
                return Ok(V::Str(date_string(it.now, it.tz, "").into()));
            }
            let t = match args.len() {
                0 => it.now,
                1 => match &a0 {
                    V::Str(s) => parse_date(s, it.tz),
                    V::Obj(o) if matches!(o.borrow().kind, Kind::Date(_)) => {
                        let Kind::Date(t) = o.borrow().kind else { unreachable!() };
                        t
                    }
                    v => it.to_num(v)?,
                },
                _ => {
                    let mut p = [0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0];
                    for (i, x) in args.iter().take(7).enumerate() {
                        p[i] = it.to_num(x)?;
                    }
                    if (0.0..100.0).contains(&p[0]) {
                        p[0] += 1900.0;
                    }
                    make_time(p[0], p[1], p[2], p[3], p[4], p[5], p[6]) - it.tz * 60_000.0
                }
            };
            Ok(it.date(t))
        }
        "Error" | "TypeError" | "RangeError" | "SyntaxError" | "ReferenceError" => {
            let ctor = it.global.borrow().own(name).cloned();
            let proto = match ctor {
                Some(Slot::Val(f)) => it.get(&f, "prototype")?.obj().cloned(),
                _ => None,
            };
            let e = it.new_obj("Error", proto.or_else(|| Some(it.p.error.clone())), Kind::Plain);
            if !matches!(a0, V::Undef) {
                let m = it.to_str(&a0)?;
                e.borrow_mut().set_own("message", V::Str(m));
            }
            Ok(V::Obj(e))
        }
        // ── Object
        "Object.keys" | "Object.getOwnPropertyNames" => {
            let ks = it.keys(&a0).into_iter().map(V::Str).collect();
            Ok(it.array(ks))
        }
        "Object.values" | "Object.entries" => {
            let mut out = Vec::new();
            for k in it.keys(&a0) {
                let v = it.get(&a0, &k)?;
                out.push(if name == "Object.values" { v } else { it.array(vec![V::Str(k), v]) });
            }
            Ok(it.array(out))
        }
        "Object.assign" => {
            for src in args.iter().skip(1) {
                for k in it.keys(src) {
                    let v = it.get(src, &k)?;
                    it.put(&a0, &k, v)?;
                }
            }
            Ok(a0)
        }
        "Object.create" => {
            let o = it.new_obj("Object", a0.obj().cloned(), Kind::Plain);
            Ok(V::Obj(o))
        }
        "Object.freeze" | "Object.seal" => Ok(a0),
        "Object.isFrozen" => Ok(V::Bool(false)),
        "Object.getPrototypeOf" => Ok(match &a0 {
            V::Obj(o) => o.borrow().proto.clone().map(V::Obj).unwrap_or(V::Null),
            V::Str(_) => V::Obj(it.p.string.clone()),
            V::Num(_) => V::Obj(it.p.number.clone()),
            _ => V::Null,
        }),
        "Object.defineProperty" => {
            let k = it.key(&a1)?;
            let d = arg(&args, 2);
            let (g, s, v) = (it.get(&d, "get")?, it.get(&d, "set")?, it.get(&d, "value")?);
            if let V::Obj(o) = &a0 {
                if it.callable(&g) || it.callable(&s) {
                    let slot = Slot::Acc(it.callable(&g).then_some(g), it.callable(&s).then_some(s));
                    let mut b = o.borrow_mut();
                    match b.props.iter_mut().find(|p| p.0 == k) {
                        Some(p) => p.1 = slot,
                        None => b.props.push((k, slot)),
                    }
                } else {
                    it.put(&a0, &k, v)?;
                }
            }
            Ok(a0)
        }
        "Object.p.hasOwnProperty" | "Object.p.propertyIsEnumerable" => {
            let k = it.key(&a0)?;
            Ok(V::Bool(match &this {
                V::Obj(o) => {
                    let b = o.borrow();
                    b.own(&k).is_some() || matches!(&b.kind, Kind::Array(a) if k.parse::<usize>().is_ok_and(|i| i < a.len()))
                }
                V::Str(s) => k.parse::<usize>().is_ok_and(|i| i < s.chars().count()),
                _ => false,
            }))
        }
        "Object.p.isPrototypeOf" => {
            let (V::Obj(p), V::Obj(o)) = (&this, &a0) else { return Ok(V::Bool(false)) };
            let mut cur = o.borrow().proto.clone();
            while let Some(c) = cur {
                if Rc::ptr_eq(&c, p) {
                    return Ok(V::Bool(true));
                }
                cur = c.borrow().proto.clone();
            }
            Ok(V::Bool(false))
        }
        "Object.p.toString" | "Object.p.toLocaleString" => Ok(V::Str(match &this {
            V::Undef => "[object Undefined]".into(),
            V::Null => "[object Null]".into(),
            V::Obj(o) => format!("[object {}]", if o.borrow().class == "global" { "Object" } else { o.borrow().class }).into(),
            v => it.to_str(v)?,
        })),
        "Object.p.valueOf" => Ok(this),
        // ── Function
        "Function.p.call" => {
            let mut rest = args.clone();
            let t = if rest.is_empty() { V::Undef } else { rest.remove(0) };
            it.call(&this, t, rest)
        }
        "Function.p.apply" => {
            let list = if a1.is_nullish() { Vec::new() } else { it.items(&a1)? };
            it.call(&this, a0, list)
        }
        "Function.p.bind" => {
            let p = it.p.function.clone();
            Ok(V::Obj(it.new_obj("Function", Some(p), Kind::Bound(this, a0, args.into_iter().skip(1).collect()))))
        }
        "Function.p.toString" => Ok(V::str("function () { [code] }")),
        // ── Array
        "Array.isArray" => Ok(V::Bool(array_of(&a0).is_some())),
        "Array.from" => {
            let items = if a0.is_nullish() { Vec::new() } else { it.items(&a0)? };
            if it.callable(&a1) {
                let mut out = Vec::new();
                for (i, x) in items.into_iter().enumerate() {
                    out.push(it.call(&a1, V::Undef, vec![x, V::Num(i as f64)])?);
                }
                return Ok(it.array(out));
            }
            Ok(it.array(items))
        }
        "Array.of" => Ok(it.array(args)),
        "Array.p.push" => {
            let n = with_array(it, &this, |a| {
                a.extend(args.iter().cloned());
                a.len()
            })?;
            Ok(V::Num(n as f64))
        }
        "Array.p.pop" => with_array(it, &this, |a| a.pop().unwrap_or(V::Undef)),
        "Array.p.shift" => with_array(it, &this, |a| if a.is_empty() { V::Undef } else { a.remove(0) }),
        "Array.p.unshift" => {
            let n = with_array(it, &this, |a| {
                for (i, x) in args.iter().enumerate() {
                    a.insert(i, x.clone());
                }
                a.len()
            })?;
            Ok(V::Num(n as f64))
        }
        "Array.p.slice" => {
            let items = it.items(&this)?;
            let len = items.len();
            let s = if matches!(a0, V::Undef) { 0 } else { rel(it.to_int(&a0)?, len, true) };
            let e = if matches!(a1, V::Undef) { len } else { rel(it.to_int(&a1)?, len, true) };
            Ok(it.array(if s < e { items[s..e].to_vec() } else { Vec::new() }))
        }
        "Array.p.splice" => {
            let len = it.items(&this)?.len();
            let s = rel(it.to_int(&a0)?, len, true);
            let del = if args.len() < 2 { len - s } else { (it.to_int(&a1)?.max(0.0) as usize).min(len - s) };
            let gone = with_array(it, &this, |a| a.splice(s..s + del, args.iter().skip(2).cloned()).collect::<Vec<_>>())?;
            Ok(it.array(gone))
        }
        "Array.p.concat" => {
            let mut out = it.items(&this)?;
            for x in &args {
                if array_of(x).is_some() {
                    out.extend(it.items(x)?);
                } else {
                    out.push(x.clone());
                }
            }
            Ok(it.array(out))
        }
        "Array.p.join" | "Array.p.toString" | "Array.p.toLocaleString" => {
            let sep = if name == "Array.p.join" && !matches!(a0, V::Undef) { it.to_str(&a0)? } else { ",".into() };
            let items = it.items(&this)?;
            let mut parts = Vec::with_capacity(items.len());
            for x in &items {
                parts.push(if x.is_nullish() { String::new() } else { it.to_str(x)?.to_string() });
            }
            Ok(V::Str(parts.join(&sep).into()))
        }
        "Array.p.reverse" => {
            with_array(it, &this, |a| a.reverse())?;
            Ok(this)
        }
        "Array.p.indexOf" | "Array.p.lastIndexOf" | "Array.p.includes" => {
            let items = it.items(&this)?;
            let pos = if name == "Array.p.lastIndexOf" {
                items.iter().rposition(|x| Interp::strict_eq(x, &a0))
            } else {
                let from = if matches!(a1, V::Undef) { 0 } else { rel(it.to_int(&a1)?, items.len(), true) };
                items.iter().skip(from).position(|x| Interp::strict_eq(x, &a0) || (name == "Array.p.includes" && matches!((x, &a0), (V::Num(p), V::Num(q)) if p.is_nan() && q.is_nan()))).map(|p| p + from)
            };
            Ok(if name == "Array.p.includes" { V::Bool(pos.is_some()) } else { V::Num(pos.map_or(-1.0, |p| p as f64)) })
        }
        "Array.p.sort" => {
            let mut items = it.items(&this)?;
            sort_items(it, &mut items, &a0)?;
            with_array(it, &this, |a| *a = items)?;
            Ok(this)
        }
        "Array.p.map" | "Array.p.filter" | "Array.p.forEach" | "Array.p.some" | "Array.p.every" | "Array.p.find" | "Array.p.findIndex" | "Array.p.findLast" | "Array.p.findLastIndex" => {
            if !it.callable(&a0) {
                return Err(it.type_err("a function is needed"));
            }
            let items = it.items(&this)?;
            let mut out = Vec::new();
            let order: Vec<usize> = if name.starts_with("Array.p.findLast") { (0..items.len()).rev().collect() } else { (0..items.len()).collect() };
            for i in order {
                let x = items[i].clone();
                let r = it.call(&a0, a1.clone(), vec![x.clone(), V::Num(i as f64), this.clone()])?;
                let t = Interp::truthy(&r);
                match name {
                    "Array.p.map" => out.push(r),
                    "Array.p.filter" if t => out.push(x),
                    "Array.p.some" if t => return Ok(V::Bool(true)),
                    "Array.p.every" if !t => return Ok(V::Bool(false)),
                    "Array.p.find" | "Array.p.findLast" if t => return Ok(x),
                    "Array.p.findIndex" | "Array.p.findLastIndex" if t => return Ok(V::Num(i as f64)),
                    _ => {}
                }
            }
            Ok(match name {
                "Array.p.map" | "Array.p.filter" => it.array(out),
                "Array.p.some" => V::Bool(false),
                "Array.p.every" => V::Bool(true),
                "Array.p.findIndex" | "Array.p.findLastIndex" => V::Num(-1.0),
                _ => V::Undef,
            })
        }
        "Array.p.reduce" | "Array.p.reduceRight" => {
            let mut items = it.items(&this)?;
            let mut idx: Vec<usize> = (0..items.len()).collect();
            if name == "Array.p.reduceRight" {
                items.reverse();
                idx.reverse();
            }
            let mut k = 0;
            let mut acc = if args.len() > 1 {
                a1
            } else {
                k = 1;
                items.first().cloned().ok_or_else(|| it.type_err("reduce of an empty array with no first value"))?
            };
            while k < items.len() {
                acc = it.call(&a0, V::Undef, vec![acc, items[k].clone(), V::Num(idx[k] as f64), this.clone()])?;
                k += 1;
            }
            Ok(acc)
        }
        "Array.p.fill" => {
            let len = it.items(&this)?.len();
            let s = if matches!(a1, V::Undef) { 0 } else { rel(it.to_int(&a1)?, len, true) };
            let e = if args.len() < 3 { len } else { rel(num(it, 2)?.trunc(), len, true) };
            with_array(it, &this, |a| {
                for x in a.iter_mut().take(e).skip(s) {
                    *x = a0.clone();
                }
            })?;
            Ok(this)
        }
        "Array.p.flat" => {
            let mut out = Vec::new();
            for x in it.items(&this)? {
                if array_of(&x).is_some() {
                    out.extend(it.items(&x)?);
                } else {
                    out.push(x);
                }
            }
            Ok(it.array(out))
        }
        "Array.p.keys" => {
            let n = it.items(&this)?.len();
            Ok(it.array((0..n).map(|i| V::Num(i as f64)).collect()))
        }
        "Array.p.values" => {
            let items = it.items(&this)?;
            Ok(it.array(items))
        }
        "Array.p.entries" => {
            let items = it.items(&this)?;
            let pairs = items.into_iter().enumerate().map(|(i, x)| it.array(vec![V::Num(i as f64), x])).collect();
            Ok(it.array(pairs))
        }
        "Array.p.at" => {
            let items = it.items(&this)?;
            let i = it.to_int(&a0)?;
            let i = if i < 0.0 { items.len() as f64 + i } else { i };
            Ok(if i >= 0.0 { items.get(i as usize).cloned().unwrap_or(V::Undef) } else { V::Undef })
        }
        // ── String
        "String.fromCharCode" | "String.fromCodePoint" => {
            let mut units = Vec::new();
            for x in &args {
                let n = it.to_num(x)?;
                if name == "String.fromCodePoint" {
                    let c = char::from_u32(n as u32).ok_or_else(|| it.error("RangeError", "invalid code point"))?;
                    let mut b = [0u16; 2];
                    units.extend_from_slice(c.encode_utf16(&mut b));
                } else {
                    units.push((n as i64).rem_euclid(65536) as u16);
                }
            }
            Ok(V::Str(String::from_utf16_lossy(&units).into()))
        }
        n if n.starts_with("String.p.") => string_method(it, n, this, &args),
        // ── Number
        "Number.isNaN" => Ok(V::Bool(matches!(a0, V::Num(n) if n.is_nan()))),
        "Number.isFinite" => Ok(V::Bool(matches!(a0, V::Num(n) if n.is_finite()))),
        "Number.isInteger" => Ok(V::Bool(matches!(a0, V::Num(n) if n.is_finite() && n.fract() == 0.0))),
        "Number.isSafeInteger" => Ok(V::Bool(matches!(a0, V::Num(n) if n.is_finite() && n.fract() == 0.0 && n.abs() <= 9007199254740991.0))),
        "Number.p.toFixed" => {
            let n = this_num(it, &this)?;
            let d = it.to_int(&a0)?;
            if !(0.0..=100.0).contains(&d) {
                return Err(it.error("RangeError", "toFixed() digits out of range"));
            }
            Ok(V::Str(fixed(n, d as usize).into()))
        }
        "Number.p.toPrecision" => {
            let n = this_num(it, &this)?;
            if matches!(a0, V::Undef) {
                return Ok(V::Str(num_str(n).into()));
            }
            let p = it.to_int(&a0)?.clamp(1.0, 100.0) as i32;
            if n == 0.0 {
                return Ok(V::Str(fixed(0.0, (p - 1) as usize).into()));
            }
            let e = n.abs().log10().floor() as i32;
            if e < -6 || e >= p {
                let s = format!("{:.*e}", (p - 1) as usize, n);
                let (m, x) = s.split_once('e').unwrap_or((&s, "0"));
                let x: i32 = x.parse().unwrap_or(0);
                return Ok(V::Str(format!("{m}e{}{}", if x < 0 { '-' } else { '+' }, x.abs()).into()));
            }
            Ok(V::Str(fixed(n, (p - 1 - e).max(0) as usize).into()))
        }
        "Number.p.toExponential" => {
            let n = this_num(it, &this)?;
            let d = if matches!(a0, V::Undef) { 6 } else { it.to_int(&a0)?.clamp(0.0, 100.0) as usize };
            let s = format!("{:.*e}", d, n);
            let (m, x) = s.split_once('e').unwrap_or((&s, "0"));
            let x: i32 = x.parse().unwrap_or(0);
            Ok(V::Str(format!("{m}e{}{}", if x < 0 { '-' } else { '+' }, x.abs()).into()))
        }
        "Number.p.toString" => {
            let n = this_num(it, &this)?;
            let r = if matches!(a0, V::Undef) { 10.0 } else { it.to_int(&a0)? };
            if !(2.0..=36.0).contains(&r) {
                return Err(it.error("RangeError", "radix must be between 2 and 36"));
            }
            Ok(V::Str(radix_str(n, r as u32).into()))
        }
        "Number.p.toLocaleString" => {
            let n = this_num(it, &this)?;
            let opt = a1;
            let (mut lo, mut hi) = (0usize, 3usize);
            if let V::Obj(_) = opt {
                let mn = it.get(&opt, "minimumFractionDigits")?;
                let mx = it.get(&opt, "maximumFractionDigits")?;
                if !matches!(mn, V::Undef) {
                    lo = it.to_int(&mn)?.clamp(0.0, 20.0) as usize;
                    hi = hi.max(lo);
                }
                if !matches!(mx, V::Undef) {
                    hi = it.to_int(&mx)?.clamp(0.0, 20.0) as usize;
                }
            }
            Ok(V::Str(locale_num(n, lo, hi.max(lo)).into()))
        }
        "Number.p.valueOf" => Ok(V::Num(this_num(it, &this)?)),
        "Boolean.p.toString" | "Boolean.p.valueOf" => {
            let b = match &this {
                V::Bool(b) => *b,
                V::Obj(o) => matches!(o.borrow().kind, Kind::Boxed(V::Bool(true))),
                _ => false,
            };
            Ok(if name.ends_with("toString") { V::str(if b { "true" } else { "false" }) } else { V::Bool(b) })
        }
        "Error.p.toString" => {
            let n = it.get(&this, "name")?;
            let m = it.get(&this, "message")?;
            let (n, m) = (it.to_str(&n)?, it.to_str(&m)?);
            Ok(V::Str(if m.is_empty() { n } else { format!("{n}: {m}").into() }))
        }
        // ── Math
        "Math.max" | "Math.min" => {
            let mut v = if name == "Math.max" { f64::NEG_INFINITY } else { f64::INFINITY };
            for x in &args {
                let n = it.to_num(x)?;
                if n.is_nan() {
                    return Ok(V::Num(f64::NAN));
                }
                v = if name == "Math.max" { v.max(n) } else { v.min(n) };
            }
            Ok(V::Num(v))
        }
        "Math.random" => {
            // A fixed sequence: scripts get no randomness from outside.
            let x = it.steps.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            Ok(V::Num((x >> 11) as f64 / (1u64 << 53) as f64))
        }
        "Math.hypot" => {
            let mut s = 0.0;
            for x in &args {
                let n = it.to_num(x)?;
                s += n * n;
            }
            Ok(V::Num(s.sqrt()))
        }
        "Math.atan2" | "Math.pow" => {
            let (x, y) = (num(it, 0)?, num(it, 1)?);
            Ok(V::Num(if name == "Math.pow" { x.powf(y) } else { x.atan2(y) }))
        }
        n if n.starts_with("Math.") => {
            let x = num(it, 0)?;
            Ok(V::Num(match n {
                "Math.abs" => x.abs(),
                "Math.acos" => x.acos(),
                "Math.asin" => x.asin(),
                "Math.atan" => x.atan(),
                "Math.ceil" => x.ceil(),
                "Math.cos" => x.cos(),
                "Math.exp" => x.exp(),
                "Math.floor" => x.floor(),
                "Math.log" => x.ln(),
                "Math.log10" => x.log10(),
                "Math.log2" => x.log2(),
                "Math.round" => (x + 0.5).floor(),
                "Math.sign" => {
                    if x == 0.0 || x.is_nan() {
                        x
                    } else {
                        x.signum()
                    }
                }
                "Math.sin" => x.sin(),
                "Math.sqrt" => x.sqrt(),
                "Math.tan" => x.tan(),
                "Math.trunc" => x.trunc(),
                "Math.cbrt" => x.cbrt(),
                "Math.sinh" => x.sinh(),
                "Math.cosh" => x.cosh(),
                _ => x.tanh(),
            }))
        }
        // ── JSON
        "JSON.stringify" => {
            let indent = match &arg(&args, 2) {
                V::Num(n) => " ".repeat(n.clamp(0.0, 10.0) as usize),
                V::Str(s) => s.chars().take(10).collect(),
                _ => String::new(),
            };
            Ok(stringify(it, &a0, &indent, "", 0)?.map(|s| V::Str(s.into())).unwrap_or(V::Undef))
        }
        "JSON.parse" => {
            let s = it.to_str(&a0)?;
            match serde_json::from_str::<serde_json::Value>(&s) {
                Ok(j) => Ok(it.from_json(&j)),
                Err(e) => Err(it.error("SyntaxError", &format!("JSON: {e}"))),
            }
        }
        // ── RegExp
        "RegExp.p.test" | "RegExp.p.exec" => {
            let (re, flags) = regex_of(&this).ok_or_else(|| it.type_err("not a pattern"))?;
            let s = it.to_str(&a0)?;
            let global = flags.contains('g') || flags.contains('y');
            let from = if global {
                let li = it.get(&this, "lastIndex")?;
                it.to_int(&li)?.max(0.0) as usize
            } else {
                0
            };
            let m = if from > s.chars().count() { None } else { re_match(it, &re, &s, from) };
            if global {
                let li = m.as_ref().map_or(0.0, |m| m.2 as f64);
                it.put(&this, "lastIndex", V::Num(li))?;
            }
            if name == "RegExp.p.test" {
                return Ok(V::Bool(m.is_some()));
            }
            match m {
                None => Ok(V::Null),
                Some((groups, at, _)) => {
                    let arr = it.array(groups);
                    if let V::Obj(o) = &arr {
                        o.borrow_mut().set_own("index", V::Num(at as f64));
                        o.borrow_mut().set_own("input", V::Str(s));
                    }
                    Ok(arr)
                }
            }
        }
        "RegExp.p.toString" => {
            let src = it.get(&this, "source")?;
            let fl = it.get(&this, "flags")?;
            let (src, fl) = (it.to_str(&src)?, it.to_str(&fl)?);
            Ok(V::Str(format!("/{src}/{fl}").into()))
        }
        // ── Date
        "Date.now" => Ok(V::Num(it.now)),
        "Date.parse" => {
            let s = it.to_str(&a0)?;
            Ok(V::Num(parse_date(&s, it.tz)))
        }
        "Date.UTC" => {
            let mut p = [0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0];
            for (i, x) in args.iter().take(7).enumerate() {
                p[i] = it.to_num(x)?;
            }
            Ok(V::Num(make_time(p[0], p[1], p[2], p[3], p[4], p[5], p[6])))
        }
        n if n.starts_with("Date.p.") => date_method(it, n, this, &args),
        // ── global functions
        "parseInt" => {
            let s = it.to_str(&a0)?;
            let t = s.trim_start();
            let (neg, t) = match t.strip_prefix('-') {
                Some(r) => (true, r),
                None => (false, t.strip_prefix('+').unwrap_or(t)),
            };
            let mut radix = if matches!(a1, V::Undef) { 0 } else { it.to_int(&a1)? as u32 };
            let mut t = t;
            if (radix == 0 || radix == 16) && (t.starts_with("0x") || t.starts_with("0X")) {
                t = &t[2..];
                radix = 16;
            }
            if radix == 0 {
                radix = 10;
            }
            if !(2..=36).contains(&radix) {
                return Ok(V::Num(f64::NAN));
            }
            let digits: String = t.chars().take_while(|c| c.is_digit(radix)).collect();
            if digits.is_empty() {
                return Ok(V::Num(f64::NAN));
            }
            let mut v = 0.0;
            for c in digits.chars() {
                v = v * radix as f64 + c.to_digit(radix).unwrap_or(0) as f64;
            }
            Ok(V::Num(if neg { -v } else { v }))
        }
        "parseFloat" => {
            let s = it.to_str(&a0)?;
            let t = s.trim_start();
            if t.starts_with("Infinity") || t.starts_with("+Infinity") {
                return Ok(V::Num(f64::INFINITY));
            }
            if t.starts_with("-Infinity") {
                return Ok(V::Num(f64::NEG_INFINITY));
            }
            let mut end = 0;
            let b = t.as_bytes();
            let mut seen_dot = false;
            let mut seen_e = false;
            while end < b.len() {
                let c = b[end] as char;
                let ok = c.is_ascii_digit()
                    || ((c == '+' || c == '-') && (end == 0 || matches!(b[end - 1], b'e' | b'E')))
                    || (c == '.' && !seen_dot && !seen_e)
                    || ((c == 'e' || c == 'E') && !seen_e && end > 0 && b[..end].iter().any(|x| x.is_ascii_digit()));
                if !ok {
                    break;
                }
                seen_dot |= c == '.';
                seen_e |= c == 'e' || c == 'E';
                end += 1;
            }
            let mut slice = &t[..end];
            while !slice.is_empty() && slice.parse::<f64>().is_err() {
                slice = &slice[..slice.len() - 1];
            }
            Ok(V::Num(slice.parse().unwrap_or(f64::NAN)))
        }
        "isNaN" => Ok(V::Bool(it.to_num(&a0)?.is_nan())),
        "isFinite" => Ok(V::Bool(it.to_num(&a0)?.is_finite())),
        "encodeURIComponent" | "escape" => {
            let s = it.to_str(&a0)?;
            Ok(V::Str(uri_encode(&s, if name == "escape" { "@*_+-./" } else { "-_.!~*'()" }).into()))
        }
        "encodeURI" => {
            let s = it.to_str(&a0)?;
            Ok(V::Str(uri_encode(&s, "-_.!~*'();/?:@&=+$,#").into()))
        }
        "decodeURIComponent" | "decodeURI" | "unescape" => {
            let s = it.to_str(&a0)?;
            match uri_decode(&s) {
                Some(d) => Ok(V::Str(d.into())),
                None => Err(it.error("URIError", "malformed address")),
            }
        }
        other => Err(it.error("TypeError", &format!("{other} is not available"))),
    }
}

fn string_method(it: &mut Interp, name: &str, this: V, args: &[V]) -> R<V> {
    let s = this_str(it, &this)?;
    let a0 = arg(args, 0);
    let a1 = arg(args, 1);
    let len = s.chars().count();
    let chars = || s.chars();
    Ok(match name {
        "String.p.charAt" => {
            let i = it.to_int(&a0)?;
            V::Str(if i < 0.0 { String::new() } else { chars().nth(i as usize).map(String::from).unwrap_or_default() }.into())
        }
        "String.p.charCodeAt" | "String.p.codePointAt" => {
            let i = it.to_int(&a0)?;
            if i < 0.0 {
                return Ok(V::Num(f64::NAN));
            }
            match chars().nth(i as usize) {
                Some(c) => V::Num(if name.ends_with("charCodeAt") { c.encode_utf16(&mut [0u16; 2])[0] as f64 } else { c as u32 as f64 }),
                None => if name.ends_with("charCodeAt") { V::Num(f64::NAN) } else { V::Undef },
            }
        }
        "String.p.at" => {
            let i = it.to_int(&a0)?;
            let i = if i < 0.0 { len as f64 + i } else { i };
            if i < 0.0 {
                V::Undef
            } else {
                chars().nth(i as usize).map(|c| V::Str(c.to_string().into())).unwrap_or(V::Undef)
            }
        }
        "String.p.indexOf" | "String.p.includes" => {
            let p = it.to_str(&a0)?;
            let from = if matches!(a1, V::Undef) { 0 } else { rel(it.to_int(&a1)?, len, false) };
            let pos = s[byte_at(&s, from)..].find(&*p).map(|b| from + char_at_byte(&s[byte_at(&s, from)..], b));
            if name.ends_with("includes") {
                V::Bool(pos.is_some())
            } else {
                V::Num(pos.map_or(-1.0, |p| p as f64))
            }
        }
        "String.p.lastIndexOf" => {
            let p = it.to_str(&a0)?;
            V::Num(s.rfind(&*p).map_or(-1.0, |b| char_at_byte(&s, b) as f64))
        }
        "String.p.startsWith" | "String.p.endsWith" => {
            let p = it.to_str(&a0)?;
            V::Bool(if name.ends_with("startsWith") {
                let from = if matches!(a1, V::Undef) { 0 } else { rel(it.to_int(&a1)?, len, false) };
                s[byte_at(&s, from)..].starts_with(&*p)
            } else {
                let end = if matches!(a1, V::Undef) { len } else { rel(it.to_int(&a1)?, len, false) };
                s[..byte_at(&s, end)].ends_with(&*p)
            })
        }
        "String.p.slice" | "String.p.substring" | "String.p.substr" => {
            let (from, to) = match name {
                "String.p.slice" => {
                    let a = if matches!(a0, V::Undef) { 0 } else { rel(it.to_int(&a0)?, len, true) };
                    let b = if matches!(a1, V::Undef) { len } else { rel(it.to_int(&a1)?, len, true) };
                    (a, b.max(a))
                }
                "String.p.substring" => {
                    let a = if matches!(a0, V::Undef) { 0 } else { rel(it.to_int(&a0)?, len, false) };
                    let b = if matches!(a1, V::Undef) { len } else { rel(it.to_int(&a1)?, len, false) };
                    (a.min(b), a.max(b))
                }
                _ => {
                    let a = if matches!(a0, V::Undef) { 0 } else { rel(it.to_int(&a0)?, len, true) };
                    let n = if matches!(a1, V::Undef) { len } else { it.to_int(&a1)?.max(0.0) as usize };
                    (a, (a + n).min(len))
                }
            };
            V::Str(chars().skip(from).take(to - from).collect::<String>().into())
        }
        "String.p.toUpperCase" | "String.p.toLocaleUpperCase" => V::Str(s.to_uppercase().into()),
        "String.p.toLowerCase" | "String.p.toLocaleLowerCase" => V::Str(s.to_lowercase().into()),
        "String.p.trim" => V::Str(s.trim().into()),
        "String.p.trimStart" => V::Str(s.trim_start().into()),
        "String.p.trimEnd" => V::Str(s.trim_end().into()),
        "String.p.padStart" | "String.p.padEnd" => {
            let n = it.to_int(&a0)?.min(1e6) as usize;
            let fill = if matches!(a1, V::Undef) { " ".into() } else { it.to_str(&a1)? };
            if n <= len || fill.is_empty() {
                return Ok(V::Str(s));
            }
            let pad: String = fill.chars().cycle().take(n - len).collect();
            V::Str(if name.ends_with("padStart") { format!("{pad}{s}") } else { format!("{s}{pad}") }.into())
        }
        "String.p.repeat" => {
            let n = it.to_int(&a0)?;
            if n < 0.0 || n * len as f64 > 1e7 {
                return Err(it.error("RangeError", "invalid count"));
            }
            V::Str(s.repeat(n as usize).into())
        }
        "String.p.split" => {
            let limit = if matches!(a1, V::Undef) { usize::MAX } else { it.to_int(&a1)? as usize };
            let parts: Vec<V> = if matches!(a0, V::Undef) {
                vec![V::Str(s.clone())]
            } else if let Some((re, _)) = regex_of(&a0) {
                let mut out = Vec::new();
                let mut last = 0;
                for m in re.captures_iter(&s) {
                    let g = m.get(0).expect("match");
                    if g.start() == g.end() && (g.start() == 0 || g.start() == s.len()) {
                        continue;
                    }
                    out.push(V::str(&s[last..g.start()]));
                    for k in 1..m.len() {
                        out.push(m.get(k).map(|x| V::str(x.as_str())).unwrap_or(V::Undef));
                    }
                    last = g.end();
                }
                out.push(V::str(&s[last..]));
                out
            } else {
                let sep = it.to_str(&a0)?;
                if sep.is_empty() {
                    chars().map(|c| V::Str(c.to_string().into())).collect()
                } else {
                    s.split(&*sep).map(V::str).collect()
                }
            };
            let parts = parts.into_iter().take(limit).collect();
            it.array(parts)
        }
        "String.p.replace" | "String.p.replaceAll" => replace(it, &s, &a0, &a1, name.ends_with("All"))?,
        "String.p.match" => {
            let (re, flags) = match regex_of(&a0) {
                Some(r) => r,
                None => {
                    let src = it.to_str(&a0)?;
                    let r = regexp(it, &src, "")?;
                    regex_of(&r).expect("pattern")
                }
            };
            if flags.contains('g') {
                let all: Vec<V> = re.find_iter(&s).map(|m| V::str(m.as_str())).collect();
                if all.is_empty() {
                    V::Null
                } else {
                    it.array(all)
                }
            } else {
                match re_match(it, &re, &s, 0) {
                    None => V::Null,
                    Some((g, at, _)) => {
                        let arr = it.array(g);
                        if let V::Obj(o) = &arr {
                            o.borrow_mut().set_own("index", V::Num(at as f64));
                            o.borrow_mut().set_own("input", V::Str(s.clone()));
                        }
                        arr
                    }
                }
            }
        }
        "String.p.search" => {
            let re = match regex_of(&a0) {
                Some(r) => r.0,
                None => {
                    let src = it.to_str(&a0)?;
                    let r = regexp(it, &src, "")?;
                    regex_of(&r).expect("pattern").0
                }
            };
            V::Num(re.find(&s).map_or(-1.0, |m| char_at_byte(&s, m.start()) as f64))
        }
        "String.p.concat" => {
            let mut out = s.to_string();
            for x in args {
                out += &it.to_str(x)?;
            }
            V::Str(out.into())
        }
        "String.p.localeCompare" => {
            let o = it.to_str(&a0)?;
            let (x, y) = (s.to_lowercase(), o.to_lowercase());
            V::Num(match x.cmp(&y).then(s.cmp(&o)) {
                std::cmp::Ordering::Less => -1.0,
                std::cmp::Ordering::Equal => 0.0,
                std::cmp::Ordering::Greater => 1.0,
            })
        }
        "String.p.normalize" => V::Str(s),
        _ => V::Str(s),
    })
}

fn date_method(it: &mut Interp, name: &str, this: V, args: &[V]) -> R<V> {
    let (o, t) = this_date(it, &this)?;
    let tz = it.tz;
    let local = name.contains("UTC").then_some(0.0).unwrap_or(tz);
    let p = parts(t + local * 60_000.0);
    let get = |i: usize| V::Num(if t.is_nan() { f64::NAN } else { p[i] as f64 });
    let set = |it: &mut Interp, t: f64| {
        let t = if t.is_finite() && t.abs() <= 8.64e15 { t } else { f64::NAN };
        o.borrow_mut().kind = Kind::Date(t);
        let _ = it;
        Ok(V::Num(t))
    };
    let mut nums = Vec::new();
    for x in args {
        nums.push(it.to_num(x)?);
    }
    let n = |i: usize, def: f64| nums.get(i).copied().unwrap_or(def);
    let pf: Vec<f64> = p.iter().map(|x| *x as f64).collect();
    let rebuild = |y: f64, mo: f64, d: f64, h: f64, mi: f64, s: f64, ms: f64| make_time(y, mo, d, h, mi, s, ms) - local * 60_000.0;
    match name {
        "Date.p.getTime" | "Date.p.valueOf" => Ok(V::Num(t)),
        "Date.p.getFullYear" | "Date.p.getUTCFullYear" => Ok(get(0)),
        "Date.p.getYear" => Ok(V::Num(p[0] as f64 - 1900.0)),
        "Date.p.getMonth" | "Date.p.getUTCMonth" => Ok(get(1)),
        "Date.p.getDate" | "Date.p.getUTCDate" => Ok(get(2)),
        "Date.p.getHours" | "Date.p.getUTCHours" => Ok(get(3)),
        "Date.p.getMinutes" | "Date.p.getUTCMinutes" => Ok(get(4)),
        "Date.p.getSeconds" | "Date.p.getUTCSeconds" => Ok(get(5)),
        "Date.p.getMilliseconds" | "Date.p.getUTCMilliseconds" => Ok(get(6)),
        "Date.p.getDay" | "Date.p.getUTCDay" => Ok(get(7)),
        "Date.p.getTimezoneOffset" => Ok(V::Num(-tz)),
        "Date.p.setTime" => set(it, n(0, f64::NAN)),
        "Date.p.setFullYear" | "Date.p.setUTCFullYear" => set(it, rebuild(n(0, pf[0]), n(1, pf[1]), n(2, pf[2]), pf[3], pf[4], pf[5], pf[6])),
        "Date.p.setYear" => {
            let y = n(0, pf[0]);
            set(it, rebuild(if (0.0..100.0).contains(&y) { y + 1900.0 } else { y }, pf[1], pf[2], pf[3], pf[4], pf[5], pf[6]))
        }
        "Date.p.setMonth" | "Date.p.setUTCMonth" => set(it, rebuild(pf[0], n(0, pf[1]), n(1, pf[2]), pf[3], pf[4], pf[5], pf[6])),
        "Date.p.setDate" | "Date.p.setUTCDate" => set(it, rebuild(pf[0], pf[1], n(0, pf[2]), pf[3], pf[4], pf[5], pf[6])),
        "Date.p.setHours" | "Date.p.setUTCHours" => set(it, rebuild(pf[0], pf[1], pf[2], n(0, pf[3]), n(1, pf[4]), n(2, pf[5]), n(3, pf[6]))),
        "Date.p.setMinutes" | "Date.p.setUTCMinutes" => set(it, rebuild(pf[0], pf[1], pf[2], pf[3], n(0, pf[4]), n(1, pf[5]), n(2, pf[6]))),
        "Date.p.setSeconds" | "Date.p.setUTCSeconds" => set(it, rebuild(pf[0], pf[1], pf[2], pf[3], pf[4], n(0, pf[5]), n(1, pf[6]))),
        "Date.p.setMilliseconds" => set(it, rebuild(pf[0], pf[1], pf[2], pf[3], pf[4], pf[5], n(0, pf[6]))),
        "Date.p.toDateString" => Ok(V::Str(date_string(t, tz, "date").into())),
        "Date.p.toTimeString" => Ok(V::Str(date_string(t, tz, "time").into())),
        "Date.p.toLocaleDateString" => Ok(V::Str(date_string(t, tz, "localeDate").into())),
        "Date.p.toLocaleTimeString" => Ok(V::Str(date_string(t, tz, "localeTime").into())),
        "Date.p.toLocaleString" => Ok(V::Str(date_string(t, tz, "locale").into())),
        "Date.p.toISOString" | "Date.p.toJSON" => {
            if t.is_nan() {
                return Err(it.error("RangeError", "invalid date"));
            }
            Ok(V::Str(date_string(t, tz, "iso").into()))
        }
        "Date.p.toUTCString" => Ok(V::Str(date_string(t, tz, "utc").into())),
        _ => Ok(V::Str(date_string(t, tz, "").into())),
    }
}
